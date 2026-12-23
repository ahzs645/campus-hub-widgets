'use client';
import { useState, useEffect, useCallback, useRef, type Ref } from 'react';
import { mixColors, type WidgetComponentProps, useLoopingAutoScroll, useWidgetPreview } from '@firstform/campus-hub-widget-sdk';
import { createSignalingClient, type SignalingClient } from '@firstform/campus-hub-widget-sdk';
import { SourceUnavailable, fadedInk, layerOn, tintOn } from '@firstform/campus-hub-widgets-shared';

interface HAEntityState {
  entity_id: string;
  state: string;
  attributes: Record<string, unknown>;
  last_changed?: string;
  last_updated?: string;
}

const SIGNALING_TOKEN_STORAGE_KEY = 'campus-hub:signaling-token';

function readDisplaySignalingToken(): string {
  if (typeof window === 'undefined') return '';
  const fromQuery = new URLSearchParams(window.location.search).get('signalingToken');
  if (fromQuery) return fromQuery;
  try {
    return window.localStorage.getItem(SIGNALING_TOKEN_STORAGE_KEY) || '';
  } catch {
    return '';
  }
}

interface HAWidgetConfig {
  mode?: 'signaling' | 'http';
  signalUrl?: string;
  displayId?: string;
  /** Shared secret of the signaling server (sent as the handshake auth token). */
  signalToken?: string;
  httpUrl?: string;
  pollIntervalSeconds?: number;
  entityIds?: string[];
  layout?: 'auto' | 'list' | 'grid' | 'single';
  showEntityName?: boolean;
  showIcon?: boolean;
  showLastChanged?: boolean;
}

const HTTP_TIMEOUT_MS = 15_000;

function timeoutSignal(ms: number): AbortSignal | undefined {
  return typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
    ? AbortSignal.timeout(ms)
    : undefined;
}

type HALayout = NonNullable<HAWidgetConfig['layout']>;

type Theme = WidgetComponentProps['theme'];

/** The accent as text on an entity card. */
const cardAccent = (theme: Theme) => tintOn(layerOn(theme, theme.primary, '20'), theme.accent);

function DemoBadge({ theme }: { theme: Theme }) {
  return (
    <span
      className="pointer-events-none absolute right-2 top-2 z-10 rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide"
      style={{ backgroundColor: `${theme.accent}26`, color: tintOn(mixColors(theme.accent, layerOn(theme, theme.primary, '20'), 0.15), theme.accent) }}
    >
      Demo
    </span>
  );
}

/** Lay out entities per the `layout` option. `auto` fills for one entity, lists for more. */
function EntityLayout({
  entities,
  layout,
  theme,
  listRef,
}: {
  entities: HAEntityState[];
  layout: HALayout;
  theme: WidgetComponentProps['theme'];
  listRef: Ref<HTMLDivElement>;
}) {
  const effective: HALayout =
    layout === 'auto' ? (entities.length === 1 ? 'single' : 'list') : layout;

  if (effective === 'single') {
    return (
      <div className="h-full w-full flex flex-col justify-center p-2 overflow-hidden">
        <EntityRenderer entity={entities[0]} theme={theme} />
      </div>
    );
  }

  return (
    <div
      ref={listRef}
      data-layout-diagnostic-ignore="true"
      className={`h-full w-full overflow-y-auto p-2 scrollbar-hide ${
        effective === 'grid' ? 'grid grid-cols-2 content-start gap-2' : 'space-y-2'
      }`}
    >
      {entities.map((entity) => (
        <EntityRenderer key={entity.entity_id} entity={entity} theme={theme} />
      ))}
    </div>
  );
}

const DEMO_ENTITIES: HAEntityState[] = [
  {
    entity_id: 'sensor.temperature',
    state: '21.5',
    attributes: { friendly_name: 'Room Temperature', unit_of_measurement: '\u00b0C', device_class: 'temperature' },
  },
  {
    entity_id: 'sensor.humidity',
    state: '45',
    attributes: { friendly_name: 'Humidity', unit_of_measurement: '%', device_class: 'humidity' },
  },
  {
    entity_id: 'sensor.power',
    state: '342',
    attributes: { friendly_name: 'Power Usage', unit_of_measurement: 'W', device_class: 'power' },
  },
];

// --- Domain-specific renderers ---

function SensorEntity({ entity, theme }: { entity: HAEntityState; theme: WidgetComponentProps['theme'] }) {
  const name = (entity.attributes.friendly_name as string) || entity.entity_id;
  const unit = entity.attributes.unit_of_measurement as string || '';
  const deviceClass = entity.attributes.device_class as string || '';
  const icon = getIconForEntity(entity);

  return (
    <div className="flex items-center gap-3 p-3 rounded-lg" style={{ backgroundColor: `${theme.primary}20` }}>
      <div className="text-2xl shrink-0">{icon}</div>
      <div className="flex-1 min-w-0">
        <div className="text-xs text-white/70 truncate">{name}</div>
        <div className="text-xl font-bold" style={{ color: cardAccent(theme) }}>
          {entity.state}{unit ? ` ${unit}` : ''}
        </div>
        {deviceClass && (
          <div className="text-[10px] text-white/70 capitalize">{deviceClass}</div>
        )}
      </div>
    </div>
  );
}

function PrinterEntity({ entity, theme }: { entity: HAEntityState; theme: WidgetComponentProps['theme'] }) {
  const name = (entity.attributes.friendly_name as string) || entity.entity_id;
  const progress = parseFloat(entity.state) || 0;
  const filename = entity.attributes.filename as string
    || entity.attributes.current_print as string
    || entity.attributes.project_name as string
    || '';
  const timeRemaining = entity.attributes.time_remaining as string
    || entity.attributes.remaining as string
    || '';
  const state = entity.attributes.print_state as string || entity.state;

  const isPrinting = state.toLowerCase().includes('print');

  return (
    <div className="p-3 rounded-lg space-y-2" style={{ backgroundColor: `${theme.primary}20` }}>
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <span className="text-xl">🖨️</span>
          <span className="text-xs text-white/70 truncate">{name}</span>
        </div>
        <span
          className="text-[10px] px-2 py-0.5 rounded-full font-medium capitalize"
          style={{
            backgroundColor: isPrinting ? `${theme.accent}30` : fadedInk(10),
            color: isPrinting ? tintOn(mixColors(theme.accent, layerOn(theme, theme.primary, '20'), 0.19), theme.accent) : fadedInk(75),
          }}
        >
          {state}
        </span>
      </div>

      {filename && (
        <div className="text-sm text-white/70 truncate font-mono">{filename}</div>
      )}

      {isPrinting && (
        <>
          <div className="w-full h-2 rounded-full overflow-hidden" style={{ backgroundColor: `${theme.primary}40` }}>
            <div
              className="h-full rounded-full transition-all duration-1000"
              style={{ width: `${Math.min(100, progress)}%`, backgroundColor: theme.accent }}
            />
          </div>
          <div className="flex justify-between text-xs text-white/70">
            <span>{progress.toFixed(1)}%</span>
            {timeRemaining && <span>{timeRemaining} remaining</span>}
          </div>
        </>
      )}
    </div>
  );
}

function MediaPlayerEntity({ entity, theme }: { entity: HAEntityState; theme: WidgetComponentProps['theme'] }) {
  const name = (entity.attributes.friendly_name as string) || entity.entity_id;
  const mediaTitle = entity.attributes.media_title as string || '';
  const mediaArtist = entity.attributes.media_artist as string || '';
  const thumbnail = entity.attributes.entity_picture as string || '';
  const state = entity.state;

  return (
    <div className="p-3 rounded-lg space-y-2" style={{ backgroundColor: `${theme.primary}20` }}>
      <div className="flex items-center gap-3">
        {thumbnail ? (
          <img src={thumbnail} alt="" className="w-10 h-10 rounded object-cover shrink-0" />
        ) : (
          <div className="text-2xl shrink-0">🎵</div>
        )}
        <div className="flex-1 min-w-0">
          <div className="text-xs text-white/70 truncate">{name}</div>
          {mediaTitle ? (
            <>
              <div className="text-sm font-medium text-white/90 truncate">{mediaTitle}</div>
              {mediaArtist && <div className="text-xs text-white/70 truncate">{mediaArtist}</div>}
            </>
          ) : (
            <div className="text-sm text-white/70 capitalize">{state}</div>
          )}
        </div>
      </div>
    </div>
  );
}

function BinarySensorEntity({ entity, theme }: { entity: HAEntityState; theme: WidgetComponentProps['theme'] }) {
  const name = (entity.attributes.friendly_name as string) || entity.entity_id;
  const isOn = entity.state === 'on';
  const icon = getIconForEntity(entity);

  return (
    <div className="flex items-center gap-3 p-3 rounded-lg" style={{ backgroundColor: `${theme.primary}20` }}>
      <div className="text-2xl shrink-0">{icon}</div>
      <div className="flex-1 min-w-0">
        <div className="text-xs text-white/70 truncate">{name}</div>
        <div
          className="text-sm font-bold"
          style={{ color: isOn ? cardAccent(theme) : fadedInk(70) }}
        >
          {isOn ? 'On' : 'Off'}
        </div>
      </div>
      <div
        className="w-3 h-3 rounded-full shrink-0"
        style={{ backgroundColor: isOn ? theme.accent : fadedInk(15) }}
      />
    </div>
  );
}

function CameraEntity({ entity, theme }: { entity: HAEntityState; theme: WidgetComponentProps['theme'] }) {
  const name = (entity.attributes.friendly_name as string) || entity.entity_id;
  const entityPicture = entity.attributes.entity_picture as string || '';

  return (
    <div className="rounded-lg overflow-hidden" style={{ backgroundColor: `${theme.primary}20` }}>
      {entityPicture ? (
        <img
          src={entityPicture}
          alt={name}
          className="w-full aspect-video object-cover"
        />
      ) : (
        <div className="w-full aspect-video flex items-center justify-center text-white/20">
          <span className="text-4xl">📷</span>
        </div>
      )}
      <div className="px-3 py-2 text-xs text-white/70 truncate">{name}</div>
    </div>
  );
}

function GenericEntity({ entity, theme }: { entity: HAEntityState; theme: WidgetComponentProps['theme'] }) {
  const name = (entity.attributes.friendly_name as string) || entity.entity_id;
  const icon = getIconForEntity(entity);

  return (
    <div className="flex items-center gap-3 p-3 rounded-lg" style={{ backgroundColor: `${theme.primary}20` }}>
      <div className="text-2xl shrink-0">{icon}</div>
      <div className="flex-1 min-w-0">
        <div className="text-xs text-white/70 truncate">{name}</div>
        <div className="text-sm font-medium text-white/80 capitalize">{entity.state}</div>
      </div>
    </div>
  );
}

function getIconForEntity(entity: HAEntityState): string {
  const domain = entity.entity_id.split('.')[0];
  const deviceClass = entity.attributes.device_class as string || '';

  const iconMap: Record<string, string> = {
    temperature: '🌡️', humidity: '💧', pressure: '🌀', battery: '🔋',
    power: '⚡', energy: '⚡', voltage: '🔌', current: '🔌',
    illuminance: '☀️', motion: '🚶', door: '🚪', window: '🪟',
    sound: '🔊', vibration: '📳', co2: '💨', pm25: '💨',
  };

  if (iconMap[deviceClass]) return iconMap[deviceClass];

  const domainIcons: Record<string, string> = {
    sensor: '📊', binary_sensor: '🔘', switch: '🔀', light: '💡',
    climate: '🌡️', fan: '🌀', cover: '🪟', lock: '🔒',
    camera: '📷', media_player: '🎵', automation: '⚙️', script: '📜',
    person: '👤', zone: '📍', sun: '☀️', weather: '🌤️',
  };

  return domainIcons[domain] || '📦';
}

function EntityRenderer({ entity, theme }: { entity: HAEntityState; theme: WidgetComponentProps['theme'] }) {
  const domain = entity.entity_id.split('.')[0];
  const deviceClass = entity.attributes.device_class as string || '';

  // 3D printer detection — check domain or common entity ID patterns
  if (domain === 'sensor' && (
    deviceClass === 'printer' ||
    entity.entity_id.includes('3d_printer') ||
    entity.entity_id.includes('octoprint') ||
    entity.entity_id.includes('bambu') ||
    entity.entity_id.includes('klipper') ||
    entity.entity_id.includes('prusa') ||
    entity.entity_id.includes('print_progress')
  )) {
    return <PrinterEntity entity={entity} theme={theme} />;
  }

  switch (domain) {
    case 'sensor':
      return <SensorEntity entity={entity} theme={theme} />;
    case 'binary_sensor':
      return <BinarySensorEntity entity={entity} theme={theme} />;
    case 'media_player':
      return <MediaPlayerEntity entity={entity} theme={theme} />;
    case 'camera':
      return <CameraEntity entity={entity} theme={theme} />;
    default:
      return <GenericEntity entity={entity} theme={theme} />;
  }
}

// --- Main Widget ---

function resolveHttpStateUrl(configuredUrl: string): string {
  if (configuredUrl) return configuredUrl;
  if (typeof window === 'undefined') return '';

  return new URL('/api/ha/state', window.location.origin).toString();
}

function HomeAssistantWidget({ config, theme }: WidgetComponentProps) {
  const cfg = config as unknown as HAWidgetConfig;
  const preview = useWidgetPreview();
  const [entities, setEntities] = useState<Map<string, HAEntityState>>(new Map());
  const [connected, setConnected] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const clientRef = useRef<SignalingClient | null>(null);

  const mode = cfg?.mode === 'http' ? 'http' : 'signaling';
  // Read signal URL from widget config, falling back to URL params
  const signalUrl = cfg?.signalUrl || (typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get('signal') : null) || '';
  const displayId = cfg?.displayId || (typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get('displayId') : null) || '';
  // Same fallbacks as the display page: ?signalingToken= once, then the copy
  // it remembers in localStorage.
  const signalToken = cfg?.signalToken?.trim() || readDisplaySignalingToken();
  const httpUrl = cfg?.httpUrl === undefined && cfg?.mode === 'http' ? resolveHttpStateUrl('') : cfg?.httpUrl?.trim() || '';
  const pollIntervalMs = Math.max(5, Number(cfg?.pollIntervalSeconds) || 30) * 1000;
  const entityIds = cfg?.entityIds || [];
  const layout: HALayout =
    cfg?.layout === 'list' || cfg?.layout === 'grid' || cfg?.layout === 'single' ? cfg.layout : 'auto';
  const listRef = useLoopingAutoScroll<HTMLDivElement>([
    entities,
    entityIds.join(','),
    mode,
  ]);

  const handleState = useCallback((data: Record<string, unknown>) => {
    const entityId = data.entity_id as string;
    if (!entityId) return;
    setEntities((prev) => {
      const next = new Map(prev);
      next.set(entityId, data as unknown as HAEntityState);
      return next;
    });
  }, []);

  useEffect(() => {
    if (preview || mode !== 'signaling') return;
    if (!signalUrl || !displayId || entityIds.length === 0) return;

    let client: SignalingClient | null = null;
    // The client is created asynchronously; if the widget unmounts (or the
    // config changes) before it resolves, close it as soon as it arrives so
    // the socket never outlives the widget.
    let cancelled = false;
    setEntities(new Map());
    setConnected(false);
    setError(null);

    const setup = async () => {
      // Async because the SDK resolves the engine implementation lazily,
      // rather than re-exporting it and forcing the dependency on every
      // package that imports the SDK.
      const created = await createSignalingClient(signalUrl, 'display', displayId, {
        name: displayId,
        authToken: signalToken || undefined,
      });
      if (cancelled) {
        created.disconnect();
        return;
      }
      client = created;
      clientRef.current = created;

      created.on('connected', () => {
        if (cancelled) return;
        setConnected(true);
        setError(null);
        // Subscribe to HA entities once connected
        created.haSubscribe(entityIds);
      });

      created.on('disconnected', () => {
        if (!cancelled) setConnected(false);
      });
      created.on('ha-state', (data: Record<string, unknown>) => {
        if (!cancelled) handleState(data);
      });
      created.on('ha-error', (data: Record<string, unknown>) => {
        if (!cancelled) setError(String(data.message ?? 'Home Assistant error'));
      });

      await created.connect();
    };

    setup().catch((err: unknown) => {
      if (!cancelled) {
        setError(err instanceof Error ? err.message : 'Could not connect to the Home Assistant bridge');
      }
    });

    return () => {
      cancelled = true;
      client?.haUnsubscribe(entityIds);
      client?.disconnect();
      clientRef.current = null;
    };
  }, [preview, mode, signalUrl, displayId, signalToken, entityIds.join(','), handleState]);

  useEffect(() => {
    if (preview || mode !== 'http') return;
    if (!httpUrl || entityIds.length === 0) return;

    let cancelled = false;
    let intervalId: ReturnType<typeof setInterval> | null = null;

    setEntities(new Map());
    setConnected(false);
    setError(null);

    const fetchStates = async () => {
      try {
        const url = new URL(httpUrl, window.location.origin);
        url.search = '';
        for (const entityId of entityIds) {
          url.searchParams.append('entity_id', entityId);
        }

        const response = await fetch(url.toString(), {
          headers: { Accept: 'application/json' },
          cache: 'no-store',
          signal: timeoutSignal(HTTP_TIMEOUT_MS),
        });

        const payload = await response.json() as { error?: string; states?: HAEntityState[] };
        if (!response.ok) {
          throw new Error(payload.error || `HTTP ${response.status}`);
        }

        const next = new Map<string, HAEntityState>();
        for (const entity of payload.states || []) {
          next.set(entity.entity_id, entity);
        }

        if (!cancelled) {
          setEntities(next);
          setConnected(true);
          setError(null);
        }
      } catch (err) {
        if (!cancelled) {
          setConnected(false);
          setError(
            err instanceof Error && err.name === 'TimeoutError'
              ? 'Home Assistant request timed out'
              : err instanceof Error ? err.message : 'Failed to load Home Assistant state',
          );
        }
      }
    };

    void fetchStates();
    intervalId = setInterval(() => {
      void fetchStates();
    }, pollIntervalMs);

    return () => {
      cancelled = true;
      if (intervalId) clearInterval(intervalId);
    };
  }, [preview, mode, httpUrl, entityIds.join(','), pollIntervalMs]);

  // No config — show demo entities
  const isUnconfigured = preview || (mode === 'signaling' && (!signalUrl || !displayId || entityIds.length === 0))
    || (mode === 'http' && (!httpUrl || entityIds.length === 0));

  if (isUnconfigured) {
    return (
      <div className="relative h-full w-full">
        <DemoBadge theme={theme} />
        <EntityLayout entities={DEMO_ENTITIES} layout={layout} theme={theme} listRef={listRef} />
      </div>
    );
  }

  // Configured source failed with no last-good state: never show demo data.
  if (error && entities.size === 0) {
    return <SourceUnavailable label="Home Assistant" detail={error} />;
  }

  // Loading / connecting
  if (!connected && entities.size === 0) {
    return (
      <div className="h-full w-full flex items-center justify-center p-4">
        <div className="text-center space-y-2">
          <div className="text-2xl animate-pulse">🏠</div>
          <div className="text-xs text-white/70">
            {mode === 'http' ? 'Loading Home Assistant data...' : 'Connecting to Home Assistant...'}
          </div>
        </div>
      </div>
    );
  }

  const entityList = entityIds
    .map((id) => entities.get(id))
    .filter((e): e is HAEntityState => !!e);

  if (entityList.length === 0) {
    return (
      <div className="h-full w-full flex items-center justify-center p-4">
        <div className="text-center space-y-2">
          <div className="text-2xl">🏠</div>
          <div className="text-xs text-white/70">Waiting for entity data...</div>
        </div>
      </div>
    );
  }

  return <EntityLayout entities={entityList} layout={layout} theme={theme} listRef={listRef} />;
}

export default HomeAssistantWidget;

