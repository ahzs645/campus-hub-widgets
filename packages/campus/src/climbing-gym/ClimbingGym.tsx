'use client';
import { useWidgetPreview } from '@firstform/campus-hub-widget-sdk';
import { useState, useEffect, useCallback } from 'react';
import { AppIcon, ThemedContainer, buildCacheKey, buildProxyUrl, fetchTextWithCache, normalizeSourcePayload, resolveSourceAdapter, useAdaptiveFitScale, type NormalizedOccupancy, type WidgetComponentProps } from '@firstform/campus-hub-widget-sdk';
import { SourceUnavailable, layerOn, tintOn } from '@firstform/campus-hub-widgets-shared';

interface OccupancyData {
  count: number;
  capacity: number;
  subLabel: string;
  lastUpdate: string;
}

interface ClimbingGymConfig {
  gymName?: string;
  portalUrl?: string;
  sourceAdapter?: string;
  refreshInterval?: number; // minutes
  showCapacityBar?: boolean;
  showHours?: boolean;
  useCorsProxy?: boolean;
  galleryDemo?: boolean;
  forceOpen?: boolean;
}

interface DaySchedule {
  open: string; // "HH:MM" 24h
  close: string;
  label: string;
}

// OVERhang regular climbing gym schedule
const SCHEDULE: Record<number, DaySchedule> = {
  1: { open: '16:30', close: '22:00', label: 'Mon–Fri: 4:30 PM – 10:00 PM' },
  2: { open: '16:30', close: '22:00', label: 'Mon–Fri: 4:30 PM – 10:00 PM' },
  3: { open: '16:30', close: '22:00', label: 'Mon–Fri: 4:30 PM – 10:00 PM' },
  4: { open: '16:30', close: '22:00', label: 'Mon–Fri: 4:30 PM – 10:00 PM' },
  5: { open: '16:30', close: '22:00', label: 'Mon–Fri: 4:30 PM – 10:00 PM' },
  6: { open: '12:00', close: '18:30', label: 'Sat: 12:00 PM – 6:30 PM' },
  0: { open: '14:00', close: '20:00', label: 'Sun: 2:00 PM – 8:00 PM' },
};

/** Check if the gym is currently open */
const getOpenStatus = (): { isOpen: boolean; todayLabel: string; closesOrOpensAt: string } => {
  const now = new Date();
  const day = now.getDay();
  const schedule = SCHEDULE[day];
  const hhmm = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;

  const isOpen = hhmm >= schedule.open && hhmm < schedule.close;

  if (isOpen) {
    // Format close time for display
    const [h, m] = schedule.close.split(':').map(Number);
    const closeFormatted = `${h > 12 ? h - 12 : h}:${String(m).padStart(2, '0')} PM`;
    return { isOpen: true, todayLabel: schedule.label, closesOrOpensAt: `Closes at ${closeFormatted}` };
  }

  // Find next opening
  if (hhmm < schedule.open) {
    // Opens later today
    const [h, m] = schedule.open.split(':').map(Number);
    const openFormatted = `${h > 12 ? h - 12 : h}:${String(m).padStart(2, '0')} PM`;
    return { isOpen: false, todayLabel: schedule.label, closesOrOpensAt: `Opens at ${openFormatted}` };
  }

  // Closed for the rest of today, show tomorrow's open
  const tmrw = (day + 1) % 7;
  const tmrwSchedule = SCHEDULE[tmrw];
  const [h, m] = tmrwSchedule.open.split(':').map(Number);
  const openFormatted = `${h > 12 ? h - 12 : h}:${String(m).padStart(2, '0')} PM`;
  return { isOpen: false, todayLabel: schedule.label, closesOrOpensAt: `Opens tomorrow at ${openFormatted}` };
};

const DEMO_OCCUPANCY: OccupancyData = {
  count: 9,
  capacity: 30,
  subLabel: 'Current Climber Count',
  lastUpdate: '',
};

/** Get occupancy level for color-coding */
const getOccupancyLevel = (count: number, capacity: number): 'low' | 'moderate' | 'high' => {
  if (capacity === 0) return 'low';
  const ratio = count / capacity;
  if (ratio < 0.5) return 'low';
  if (ratio < 0.8) return 'moderate';
  return 'high';
};

const LEVEL_COLORS = {
  low: '#22c55e',
  moderate: '#eab308',
  high: '#ef4444',
};

export default function ClimbingGym({ config, theme }: WidgetComponentProps) {
  const cfg = config as ClimbingGymConfig | undefined;
  const gymName = cfg?.gymName ?? 'OVERhang';
  const portalUrl = cfg?.portalUrl?.trim() || '';
  const refreshInterval = cfg?.refreshInterval ?? 5;
  const showCapacityBar = cfg?.showCapacityBar ?? true;
  const showHours = cfg?.showHours ?? true;
  const useCorsProxy = cfg?.useCorsProxy ?? true;
  const galleryDemo = useWidgetPreview() || (cfg?.galleryDemo ?? false);
  const forceOpen = cfg?.forceOpen ?? false;

  const isDemo = !portalUrl || galleryDemo;

  // Last-good live occupancy, keyed by the portal it came from. A configured
  // portal starts empty (loading), never with the demo count.
  const [live, setLive] = useState<{ key: string; data: OccupancyData } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refreshMs = refreshInterval * 60 * 1000;

  const fetchOccupancy = useCallback(async () => {
    if (isDemo) {
      setError(null);
      return;
    }
    try {
      setError(null);
      const fetchUrl = useCorsProxy ? buildProxyUrl(portalUrl) : portalUrl;
      const { text } = await fetchTextWithCache(fetchUrl, {
        cacheKey: buildCacheKey('climbing-gym', portalUrl),
        ttlMs: refreshMs,
      });
      const normalized = normalizeSourcePayload({
        adapterId: cfg?.sourceAdapter,
        url: portalUrl,
        rawText: text,
      });
      const occupancy = normalized?.data as NormalizedOccupancy | null | undefined;
      if (occupancy?.kind === 'occupancy') {
        setLive({
          key: portalUrl,
          data: {
            count: occupancy.count,
            capacity: occupancy.capacity,
            subLabel: occupancy.label,
            lastUpdate: occupancy.observedAt ?? '',
          },
        });
        setError(null);
      } else {
        // Keep last-good live data; never substitute the demo count.
        setError('Could not read an occupancy count from the portal');
      }
    } catch (err) {
      console.warn('Failed to load climbing gym occupancy:', err);
      setError(err instanceof Error ? err.message : 'Failed to load occupancy');
    }
  }, [cfg?.sourceAdapter, portalUrl, isDemo, refreshMs, useCorsProxy]);

  useEffect(() => {
    let isMounted = true;
    const doFetch = async () => {
      if (!isMounted) return;
      await fetchOccupancy();
    };
    doFetch();
    const interval = setInterval(doFetch, refreshMs);
    return () => {
      isMounted = false;
      clearInterval(interval);
    };
  }, [fetchOccupancy, refreshMs]);

  // Keep open/closed status current
  const [openStatus, setOpenStatus] = useState(getOpenStatus);
  useEffect(() => {
    const tick = setInterval(() => setOpenStatus(getOpenStatus()), 30_000);
    return () => clearInterval(tick);
  }, []);

  // demo → sample count (badged); live → last-good count from this portal;
  // unavailable → the configured portal failed with nothing good to show.
  const data: OccupancyData | null = isDemo
    ? DEMO_OCCUPANCY
    : live?.key === portalUrl ? live.data : null;
  const isUnavailable = !isDemo && data === null && error !== null;
  const isLoading = !isDemo && data === null && error === null;

  const count = data?.count ?? 0;
  const capacity = data?.capacity ?? 0;
  const level = getOccupancyLevel(count, capacity);
  const surface = layerOn(theme, theme.primary, '20');
  const levelColor = tintOn(surface, LEVEL_COLORS[level], 3);
  const pct = capacity > 0 ? Math.min((count / capacity) * 100, 100) : 0;

  const isOpen = forceOpen || openStatus.isOpen;
  const statusText = forceOpen ? 'Open now' : openStatus.closesOrOpensAt;

  const { containerRef, scale, designWidth: DESIGN_W, designHeight: DESIGN_H, isLandscape } = useAdaptiveFitScale({
    landscape: { w: 320, h: 240 },
    portrait: { w: 232, h: 340 },
  });

  return (
    <ThemedContainer
      ref={containerRef}
      theme={theme}
      color="primary"
      opacity="20"
      className="flex items-center justify-center"
    >
      <div
        style={{
          width: DESIGN_W,
          height: DESIGN_H,
          transform: `scale(${scale})`,
          transformOrigin: 'center center',
        }}
        className={`flex h-full w-full flex-col ${isLandscape ? 'justify-center' : 'items-center justify-center'} p-4`}
      >
        {/* Gym name */}
        <div className={`mb-1.5 flex items-center gap-2 ${!isLandscape ? 'justify-center' : ''}`}>
          <span className="text-xl font-medium" style={{ color: tintOn(surface, theme.accent) }}>{gymName}</span>
          {isDemo && (
            <span className="text-xs px-2 py-0.5 rounded-full bg-white/10 text-white/70">Demo</span>
          )}
        </div>

        {isOpen && isUnavailable ? (
          <div className="flex-1 min-h-0 w-full">
            <SourceUnavailable label="Climber count" detail={error} />
          </div>
        ) : isOpen && isLoading ? (
          <div className="flex-1 flex items-center justify-center text-sm text-white/70">Loading…</div>
        ) : isOpen ? (
          <>
            {/* Main count display */}
            <div className={`flex w-full ${isLandscape ? 'items-center gap-5' : 'flex-col items-center gap-2'}`}>
              <AppIcon name="mountain" className="w-[4.5rem] h-[4.5rem] text-white shrink-0" />
              <div className={isLandscape ? 'min-w-0 flex-1' : 'text-center'}>
                <div className="flex items-baseline gap-2">
                  <span className="text-7xl font-bold leading-tight" style={{ color: levelColor }}>
                    {count}
                  </span>
                  <span className="text-2xl text-white/70 font-medium">/ {capacity}</span>
                </div>
                <div className="text-[1.05rem] text-white/70 leading-tight">
                  {data?.subLabel ?? 'Current Climber Count'}
                </div>
              </div>
            </div>

            {/* Capacity bar */}
            {showCapacityBar && (
              <div className="mt-4 w-full">
                <div
                  className="w-full h-3 rounded-full overflow-hidden"
                  style={{ backgroundColor: `${theme.primary}40` }}
                >
                  <div
                    className="h-full rounded-full transition-all duration-700 ease-out"
                    style={{
                      width: `${pct}%`,
                      backgroundColor: levelColor,
                    }}
                  />
                </div>
                <div className="flex justify-between mt-1 text-xs text-white/70">
                  <span>{Math.round(pct)}% full</span>
                  <span>{level === 'low' ? 'Not busy' : level === 'moderate' ? 'Getting busy' : 'Very busy'}</span>
                </div>
              </div>
            )}

            {/* Open status + closes at */}
            {showHours && (
              <div className={`mt-3 flex items-center gap-2 text-sm ${!isLandscape ? 'justify-center' : ''}`}>
                <span className="inline-block w-2 h-2 rounded-full flex-shrink-0 bg-green-500" />
                <span className="font-medium" style={{ color: tintOn(surface, '#22c55e') }}>Open</span>
                <span className="text-white/70">{statusText}</span>
              </div>
            )}

            {/* Refresh failed but the last-good count is still shown */}
            {error && (
              <div className="mt-2 text-sm truncate" style={{ color: tintOn(surface, '#f87171') }}>{error}</div>
            )}

            {/* Observation time (doubles as the stale indicator after a failed refresh) */}
            {data?.lastUpdate && (
              <div className="mt-2 text-sm text-white/70">{data.lastUpdate}</div>
            )}
          </>
        ) : (
          /* ── Closed state ── */
          <div className="flex-1 flex flex-col items-center justify-center text-center gap-3">
            <AppIcon name="mountain" className="w-14 h-14 text-white" />
            <div className="text-3xl font-bold text-white">Closed</div>
            <div className="text-sm text-white/70">{statusText}</div>
            {showHours && (
              <div className="mt-1 text-xs text-white/70 space-y-0.5">
                <div>Mon–Fri: 4:30 – 10:00 PM</div>
                <div>Sat: 12:00 – 6:30 PM</div>
                <div>Sun: 2:00 – 8:00 PM</div>
              </div>
            )}
          </div>
        )}
      </div>
    </ThemedContainer>
  );
}

