'use client';
import { useState, useEffect, useRef, useCallback } from 'react';
import { WidgetComponentProps, inkStyle, useWidgetPreview } from '@firstform/campus-hub-widget-sdk';
import { buildCacheKey, fetchJsonWithCache, fetchTextWithCache } from '@firstform/campus-hub-widget-sdk';
import { parseRss } from '@firstform/campus-hub-widget-sdk';
import { useEventsState, buildProxyUrl, type CalendarEvent } from '@firstform/campus-hub-widget-sdk';
import { SourceUnavailable, readableText, tintOn } from '@firstform/campus-hub-widgets-shared';
import { PulsingDot } from '@firstform/campus-hub-widget-sdk';

interface TickerItem {
  id: string | number;
  label: string;
  text: string;
}

type AnnouncementSourceType = 'json' | 'rss' | 'simcity-template';

interface NewsTickerConfig {
  apiUrl?: string;
  sourceType?: AnnouncementSourceType;
  cacheTtlSeconds?: number;
  items?: TickerItem[];
  speed?: number;
  scale?: number;
  label?: string;
  templateCityName?: string;
  templateMayorName?: string;
  templateRandomSimName?: string;
  templateRandomWorkplaceName?: string;
  templateSim?: string;
  templateSims?: string;
  simcityCategories?: string;
  simcityMaxItems?: number;
  dataSource?: 'announcements' | 'events';
  eventApiUrl?: string;
  eventSourceType?: 'json' | 'ical' | 'rss';
  eventCacheTtlSeconds?: number;
  eventMaxItems?: number;
  useCorsProxy?: boolean;
}

const DEFAULT_TICKER_ITEMS: TickerItem[] = [
  { id: 1, label: 'REMINDER', text: 'Library closes at 10PM tonight for maintenance' },
  { id: 2, label: 'WEATHER', text: 'Rain expected this afternoon — bring an umbrella!' },
  { id: 3, label: 'SPORTS', text: 'Basketball team advances to regional finals — Game Saturday 7PM' },
  { id: 4, label: 'ALERT', text: 'Parking Lot B closed tomorrow for resurfacing' },
  { id: 5, label: 'EVENT', text: 'Free pizza at Student Center — 12PM today while supplies last' },
];

const DEFAULT_TICKER_EVENTS: CalendarEvent[] = [
  { id: 1, title: 'Club Fair', date: 'Mar 10', time: '11:00 AM', location: 'Student Center' },
  { id: 2, title: 'Guest Lecture: AI Ethics', date: 'Mar 11', time: '2:00 PM', location: 'Hall B' },
  { id: 3, title: 'Open Mic Night', date: 'Mar 12', time: '7:00 PM', location: 'Coffee House' },
  { id: 4, title: 'Study Abroad Info Session', date: 'Mar 13', time: '3:30 PM', location: 'Room 204' },
  { id: 5, title: 'Yoga on the Lawn', date: 'Mar 14', time: '8:00 AM', location: 'West Lawn' },
];

const EVENT_DOT_COLORS = [
  '#6366f1', // blue
  '#f43f5e', // rose
  '#f59e0b', // amber
  '#10b981', // emerald
  '#06b6d4', // cyan
];

const DEFAULT_SIMCITY_API_URL = '/data/simcity_news_tickers.json';
const DEFAULT_SIMCITY_MAX_ITEMS = 40;
const DEFAULT_SIMCITY_TICKER_DATA = {
  items: [
    {
      id: 'city-council-1',
      label: 'CITY',
      text: '{{cityName}} council approves new plaza lighting after midnight foot traffic doubles.',
    },
    {
      id: 'mayor-briefing-1',
      label: 'MAYOR',
      text: '{{mayorName}} asks residents to report potholes before the spring resurfacing blitz.',
    },
  ],
  categories: {
    city_news: [
      'New bus shelters open across {{cityName}} as commuter demand grows.',
      '{{cityName}} parks department adds weekend cleanup crews after record picnic turnout.',
      'Downtown permit office extends Thursday hours for small business applicants.',
    ],
    traffic: [
      'Traffic alert: bridge inspections will narrow two lanes near the west interchange.',
      'Transit control reports five-minute delays on the blue line after signal maintenance.',
      "Parking meters in the arts district are free after 6 PM for tonight's gallery walk.",
    ],
    weather: [
      'Light rain expected this afternoon; road crews are monitoring low-lying intersections.',
      'Warm front moving in tomorrow with a high of 72 and clear evening skies.',
      'Harbor winds ease overnight, clearing the way for morning ferry service.',
    ],
    sims: [
      '{{randomSimName}} wins commuter of the week after taking the tram 42 days in a row.',
      '{{randomWorkplaceName}} adds a rooftop garden and invites {{sims}} to volunteer Saturday.',
      '{{sim}} advisory: keep umbrellas handy near City Hall until the clouds move east.',
    ],
    public_safety: [
      'Fire department reminds residents to test smoke alarms before the weekend.',
      'Emergency drill scheduled at Central Station at 10 AM; sirens are only a test.',
      'Neighborhood watch expands patrols around the library and student housing.',
    ],
  },
};
const HANDLEBARS_TOKEN = /\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g;
const LEGACY_TOKEN = /~([A-Za-z0-9_]+)~/g;
const SIM_CATEGORY_TOKEN = /(^|_)sims?(_|$)/i;
const TEMPLATE_TOKEN_ALIASES: Record<string, keyof TemplateValues> = {
  sim: 'sim',
  sims: 'sims',
  cityname: 'cityName',
  mayorname: 'mayorName',
  randomsimname: 'randomSimName',
  randomworkplacename: 'randomWorkplaceName',
};
const SIM_FIRST_NAMES = [
  'Alex',
  'Riley',
  'Jordan',
  'Morgan',
  'Taylor',
  'Casey',
  'Skyler',
  'Avery',
];
const SIM_LAST_NAMES = [
  'Mercer',
  'Stone',
  'Park',
  'Santos',
  'Nguyen',
  'Bennett',
  'Holloway',
  'Rivera',
];
const SIM_WORKPLACES = [
  'SimTech Labs',
  'Sunrise Diner',
  'Metro Transit Hub',
  'Riverfront Power Plant',
  'Northside Police Precinct',
  'Harbor Logistics Yard',
  'City Hall Annex',
  'Midtown Clinic',
];

interface TemplateValues {
  cityName: string;
  mayorName: string;
  randomSimName: string;
  randomWorkplaceName: string;
  sim: string;
  sims: string;
}

interface SimCityLine {
  category: string;
  text: string;
  id: string;
}

const pickRandom = (pool: string[]): string => pool[Math.floor(Math.random() * pool.length)] ?? '';

const randomSimName = () => `${pickRandom(SIM_FIRST_NAMES)} ${pickRandom(SIM_LAST_NAMES)}`;
const randomWorkplaceName = () => pickRandom(SIM_WORKPLACES);

const normalizeTokenKey = (token: string): string => token.replace(/\s+/g, '').toLowerCase();
const normalizeCategoryKey = (category: string): string =>
  category.trim().toLowerCase().replace(/[\s-]+/g, '_');

const formatCategoryLabel = (category: string, fallback: string): string => {
  const normalized = normalizeCategoryKey(category);
  if (SIM_CATEGORY_TOKEN.test(normalized)) {
    const fallbackLabel = fallback.trim() || 'NEWS';
    return fallbackLabel.toUpperCase();
  }
  const cleaned = category.trim().replace(/[_-]+/g, ' ');
  return (cleaned || fallback).toUpperCase();
};

const parseCategoryFilter = (raw: string | undefined): Set<string> =>
  new Set(
    (raw ?? '')
      .split(',')
      .map((part) => normalizeCategoryKey(part))
      .filter(Boolean),
  );

const clampSimCityMaxItems = (value: unknown): number => {
  if (typeof value !== 'number' || !Number.isFinite(value)) return DEFAULT_SIMCITY_MAX_ITEMS;
  return Math.min(200, Math.max(1, Math.round(value)));
};

const shuffle = <T,>(items: T[]): T[] => {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
};

const buildTemplateValues = (config: NewsTickerConfig | undefined): TemplateValues => ({
  cityName: config?.templateCityName?.trim() || 'SimCity',
  mayorName: config?.templateMayorName?.trim() || 'Mayor Sim',
  randomSimName: config?.templateRandomSimName?.trim() || '',
  randomWorkplaceName: config?.templateRandomWorkplaceName?.trim() || '',
  sim: config?.templateSim?.trim() || 'Sim',
  sims: config?.templateSims?.trim() || 'Sims',
});

const resolveTemplateToken = (token: string, values: TemplateValues): string | undefined => {
  const alias = TEMPLATE_TOKEN_ALIASES[normalizeTokenKey(token)];
  return alias ? values[alias] : undefined;
};

const applyTemplate = (template: string, values: TemplateValues): string => {
  const lineValues: TemplateValues = {
    ...values,
    randomSimName: values.randomSimName || randomSimName(),
    randomWorkplaceName: values.randomWorkplaceName || randomWorkplaceName(),
  };

  return template
    .replace(HANDLEBARS_TOKEN, (match, token) => resolveTemplateToken(token, lineValues) ?? match)
    .replace(LEGACY_TOKEN, (match, token) => resolveTemplateToken(token, lineValues) ?? match);
};

const toSimCityLines = (data: unknown): SimCityLine[] => {
  const lines: SimCityLine[] = [];

  if (Array.isArray(data)) {
    data.forEach((item, idx) => {
      if (typeof item === 'string' && item.trim()) {
        lines.push({ category: 'news', text: item, id: `root-${idx}` });
      }
    });
    return lines;
  }

  if (!data || typeof data !== 'object') return lines;
  const payload = data as Record<string, unknown>;

  if (Array.isArray(payload.items)) {
    payload.items.forEach((item, idx) => {
      if (typeof item === 'string' && item.trim()) {
        lines.push({ category: 'news', text: item, id: `items-${idx}` });
        return;
      }
      if (!item || typeof item !== 'object') return;
      const record = item as Record<string, unknown>;
      const text = typeof record.text === 'string' ? record.text : '';
      if (!text.trim()) return;
      const category = typeof record.label === 'string' ? record.label : 'news';
      const id = typeof record.id === 'string' || typeof record.id === 'number' ? String(record.id) : `items-${idx}`;
      lines.push({ category, text, id });
    });
  }

  if (!payload.categories || typeof payload.categories !== 'object' || Array.isArray(payload.categories)) {
    return lines;
  }

  Object.entries(payload.categories as Record<string, unknown>).forEach(([category, value]) => {
    if (!Array.isArray(value)) return;
    value.forEach((line, idx) => {
      if (typeof line !== 'string' || !line.trim()) return;
      lines.push({
        category,
        text: line,
        id: `${category}-${idx}`,
      });
    });
  });

  return lines;
};

const mapSimCityTickerItems = (
  data: unknown,
  {
    fallbackLabel,
    templateValues,
    categoryFilter,
    maxItems,
  }: {
    fallbackLabel: string;
    templateValues: TemplateValues;
    categoryFilter: Set<string>;
    maxItems: number;
  },
): TickerItem[] => {
  const parsed = toSimCityLines(data);
  if (parsed.length === 0) return [];

  const filtered =
    categoryFilter.size > 0
      ? parsed.filter((line) => categoryFilter.has(normalizeCategoryKey(line.category)))
      : parsed;

  const source = filtered.length > 0 ? filtered : parsed;
  return shuffle(source)
    .slice(0, maxItems)
    .map((line, idx) => ({
      id: `${line.id}-${idx}`,
      label: formatCategoryLabel(line.category, fallbackLabel || 'NEWS'),
      text: applyTemplate(line.text, templateValues),
    }));
};

const areTickerItemsEqual = (a: TickerItem[], b: TickerItem[]): boolean => {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i]?.label !== b[i]?.label || a[i]?.text !== b[i]?.text) return false;
  }
  return true;
};

export default function NewsTicker({ config, theme }: WidgetComponentProps) {
  const tickerConfig = config as NewsTickerConfig | undefined;
  const preview = useWidgetPreview();
  const rawApiUrl = preview ? undefined : tickerConfig?.apiUrl?.trim();
  const apiUrl = rawApiUrl && rawApiUrl.length > 0 ? rawApiUrl : undefined;
  const sourceType = tickerConfig?.sourceType ?? 'json';
  const announcementsApiUrl =
    sourceType === 'simcity-template' ? apiUrl || DEFAULT_SIMCITY_API_URL : apiUrl;
  const configuredItems = preview ? undefined : tickerConfig?.items;
  const simcityCategories = tickerConfig?.simcityCategories;
  const templateCityName = tickerConfig?.templateCityName;
  const templateMayorName = tickerConfig?.templateMayorName;
  const templateRandomSimName = tickerConfig?.templateRandomSimName;
  const templateRandomWorkplaceName = tickerConfig?.templateRandomWorkplaceName;
  const templateSim = tickerConfig?.templateSim;
  const templateSims = tickerConfig?.templateSims;
  const cacheTtlSeconds = tickerConfig?.cacheTtlSeconds ?? 120;
  const simcityMaxItems = clampSimCityMaxItems(tickerConfig?.simcityMaxItems);
  const speed = tickerConfig?.speed ?? 30;
  const configuredScale = tickerConfig?.scale;
  const userScale =
    typeof configuredScale === 'number' && Number.isFinite(configuredScale)
      ? Math.min(2, Math.max(0.5, configuredScale))
      : 1;
  const label = tickerConfig?.label ?? 'Breaking';
  const dataSource = tickerConfig?.dataSource ?? 'announcements';
  const useCorsProxy = tickerConfig?.useCorsProxy ?? true;
  const isLocalTemplate = sourceType === 'simcity-template' && announcementsApiUrl === DEFAULT_SIMCITY_API_URL;
  const announcementsDemo = preview || (!apiUrl && !configuredItems?.length) || isLocalTemplate;

  // Announcement items state
  const [items, setItems] = useState<TickerItem[]>(configuredItems ?? (announcementsDemo ? DEFAULT_TICKER_ITEMS : []));
  const [announcementsError, setAnnouncementsError] = useState<string | null>(null);
  const [loadedSource, setLoadedSource] = useState<string | undefined>(undefined);
  const itemsRef = useRef(items);
  const pendingItemsRef = useRef<TickerItem[] | null>(null);
  const hasAppliedRemoteItemsRef = useRef(false);

  useEffect(() => {
    itemsRef.current = items;
  }, [items]);

  const queueFetchedItems = useCallback((nextItems: TickerItem[]) => {
    if (!Array.isArray(nextItems) || nextItems.length === 0) return;
    if (areTickerItemsEqual(itemsRef.current, nextItems)) return;
    if (!hasAppliedRemoteItemsRef.current) {
      hasAppliedRemoteItemsRef.current = true;
      pendingItemsRef.current = null;
      setItems(nextItems);
      return;
    }
    pendingItemsRef.current = nextItems;
  }, []);

  const applyPendingItemsAtLoop = useCallback(() => {
    const pending = pendingItemsRef.current;
    if (!pending) return;
    pendingItemsRef.current = null;
    setItems((current) => (areTickerItemsEqual(current, pending) ? current : pending));
  }, []);

  useEffect(() => {
    pendingItemsRef.current = null;
    hasAppliedRemoteItemsRef.current = false;
    setAnnouncementsError(null);
    setLoadedSource(undefined);
    if (announcementsApiUrl && !isLocalTemplate) setItems([]);
  }, [dataSource, announcementsApiUrl, sourceType]);

  useEffect(() => {
    if (dataSource !== 'announcements' || announcementsApiUrl) return;
    pendingItemsRef.current = null;
    hasAppliedRemoteItemsRef.current = false;
    setItems(configuredItems ?? DEFAULT_TICKER_ITEMS);
  }, [dataSource, announcementsApiUrl, configuredItems]);

  useEffect(() => {
    if (dataSource !== 'announcements' || !announcementsApiUrl) return;
    let isMounted = true;

    const fetchTicker = async () => {
      try {
        setAnnouncementsError(null);
        const mapCurrentSimCityData = (data: unknown) =>
          mapSimCityTickerItems(data, {
            fallbackLabel: label,
            templateValues: buildTemplateValues({
              templateCityName,
              templateMayorName,
              templateRandomSimName,
              templateRandomWorkplaceName,
              templateSim,
              templateSims,
            }),
            categoryFilter: parseCategoryFilter(simcityCategories),
            maxItems: simcityMaxItems,
          });

        if (sourceType === 'simcity-template' && announcementsApiUrl === DEFAULT_SIMCITY_API_URL) {
          const mapped = mapCurrentSimCityData(DEFAULT_SIMCITY_TICKER_DATA);
          if (isMounted && mapped.length > 0) {
            queueFetchedItems(mapped);
          }
          return;
        }

        const fetchUrl = useCorsProxy ? buildProxyUrl(announcementsApiUrl) : announcementsApiUrl;
        if (sourceType === 'rss') {
          const { text } = await fetchTextWithCache(fetchUrl, {
            cacheKey: buildCacheKey('ticker-rss', fetchUrl),
            ttlMs: cacheTtlSeconds * 1000,
          });
          const parsed = parseRss(text);
          const mapped = parsed.map((item, index) => ({
            id: item.guid ?? item.link ?? `${item.title}-${index}`,
            label: item.categories?.[0] ?? label ?? 'NEWS',
            text: item.title,
          }));
          if (!mapped.length) throw new Error('No announcements returned');
          if (isMounted) { queueFetchedItems(mapped); setLoadedSource(announcementsApiUrl); }
          return;
        }

        if (sourceType === 'simcity-template') {
          const { data } = await fetchJsonWithCache<unknown>(fetchUrl, {
            cacheKey: buildCacheKey('ticker-simcity-json', fetchUrl),
            ttlMs: cacheTtlSeconds * 1000,
          });
          const mapped = mapCurrentSimCityData(data);
          if (!mapped.length) throw new Error('No announcements returned');
          if (isMounted) {
            queueFetchedItems(mapped);
            setLoadedSource(announcementsApiUrl);
          }
          return;
        }

        const { data } = await fetchJsonWithCache<TickerItem[]>(fetchUrl, {
          cacheKey: buildCacheKey('ticker-json', fetchUrl),
          ttlMs: cacheTtlSeconds * 1000,
        });
        if (!Array.isArray(data) || !data.length) throw new Error('No announcements returned');
        if (isMounted) {
          queueFetchedItems(data);
          setLoadedSource(announcementsApiUrl);
        }
      } catch (error) {
        if (isMounted) setAnnouncementsError(error instanceof Error ? error.message : 'Unable to load announcements');
      }
    };

    fetchTicker();
    const interval = setInterval(fetchTicker, 15000);
    return () => {
      isMounted = false;
      clearInterval(interval);
    };
  }, [
    dataSource,
    announcementsApiUrl,
    sourceType,
    cacheTtlSeconds,
    label,
    simcityMaxItems,
    simcityCategories,
    templateCityName,
    templateMayorName,
    templateRandomSimName,
    templateRandomWorkplaceName,
    templateSim,
    templateSims,
    useCorsProxy,
    queueFetchedItems,
  ]);

  // Events data via shared hook
  const eventApiUrl = !preview && dataSource === 'events' ? tickerConfig?.eventApiUrl?.trim() || undefined : undefined;
  const {
    events,
    isDemo: eventsDemo,
    loading: eventsLoading,
    error: eventsError,
  } = useEventsState({
    apiUrl: eventApiUrl,
    sourceType: tickerConfig?.eventSourceType ?? 'json',
    cacheTtlSeconds: tickerConfig?.eventCacheTtlSeconds ?? 300,
    maxItems: tickerConfig?.eventMaxItems ?? 10,
    pollIntervalMs: 30_000,
    defaultEvents: DEFAULT_TICKER_EVENTS,
  });

  const isEventsMode = dataSource === 'events';
  // Events mode: sample events only while no feed is configured (badged);
  // a configured feed that fails with nothing to show is reported, not faked.
  const showEventsDemo = isEventsMode && eventsDemo;
  const eventsUnavailable = isEventsMode && !!eventApiUrl && !!eventsError && events.length === 0;
  const eventsPending = isEventsMode && eventsLoading && events.length === 0;
  const showEventsStatus = eventsUnavailable || eventsPending;
  const announcementsPending = !isEventsMode && !announcementsDemo && !!announcementsApiUrl && loadedSource !== announcementsApiUrl;

  // Uniformly scale the ticker to fill its row height (designed at 70px),
  // then apply user scale from widget options.
  const containerRef = useRef<HTMLDivElement>(null);
  const [fitScale, setFitScale] = useState(1);

  const updateScale = useCallback(() => {
    const el = containerRef.current;
    if (!el) return;
    const nextScale = el.clientHeight / 70;
    setFitScale(nextScale > 0 ? nextScale : 1);
  }, []);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    updateScale();
    const ro = new ResizeObserver(updateScale);
    ro.observe(el);
    return () => ro.disconnect();
  }, [updateScale]);

  const renderScale = Math.max(0.01, fitScale * userScale);

  // Primary and accent are each other's text colour here; a theme may pick two that do not contrast.
  const onAccent = readableText(theme.accent, theme.primary);
  const onPrimary = readableText(theme.primary, theme.accent);
  // The chips are smaller than the label, so they need more contrast.
  const smallOnPrimary = tintOn(theme.primary, onPrimary);

  const renderAnnouncementSegment = (segment: 'primary' | 'duplicate') => (
    <div
      className="flex h-full shrink-0 items-center py-4 pl-48"
      aria-hidden={segment === 'duplicate'}
    >
      {items.map((item) => (
        <div key={`${segment}-${item.id}`} className="inline-flex items-center mx-10">
          <span
            className="px-4 py-1.5 rounded-full text-sm font-bold uppercase mr-4 tracking-wide"
            style={{ backgroundColor: theme.primary, color: smallOnPrimary }}
          >
            {item.label}
          </span>
          <span className="font-semibold text-xl" style={{ color: onAccent }}>
            {item.text}
          </span>
          <span className="mx-10 text-3xl" style={{ color: `${onAccent}50` }}>
            &bull;
          </span>
        </div>
      ))}
    </div>
  );

  const renderEventSegment = (segment: 'primary' | 'duplicate') => (
    <div
      className="flex h-full shrink-0 items-center py-4 pl-48"
      aria-hidden={segment === 'duplicate'}
    >
      {events.map((event, idx) => (
        <div key={`${segment}-${event.id}`} className="inline-flex items-center mx-6 gap-3">
          {event.time && (
            <span
              className="px-3 py-1.5 rounded-lg text-sm font-bold tracking-wide whitespace-nowrap"
              style={{
                backgroundColor: theme.primary,
                color: smallOnPrimary,
              }}
            >
              {event.time}
            </span>
          )}
          <span
            className="w-2.5 h-2.5 rounded-full flex-shrink-0"
            style={{
              backgroundColor: EVENT_DOT_COLORS[idx % EVENT_DOT_COLORS.length],
              boxShadow: `0 0 8px ${EVENT_DOT_COLORS[idx % EVENT_DOT_COLORS.length]}80`,
            }}
          />
          <span
            className="font-semibold text-xl whitespace-nowrap"
            style={{ color: onAccent }}
          >
            {event.title}
          </span>
          {event.date && (
            <span
              className="text-sm opacity-80 whitespace-nowrap"
              style={{ color: onAccent }}
            >
              {event.date}
            </span>
          )}
          <span className="mx-6 text-3xl" style={{ color: `${onAccent}50` }}>
            &bull;
          </span>
        </div>
      ))}
    </div>
  );

  return (
    <div
      ref={containerRef}
      className="relative overflow-hidden h-full"
      style={{ ...inkStyle(theme.accent), backgroundColor: theme.accent }}
    >
      <div
        style={{
          transform: `scale(${renderScale})`,
          transformOrigin: 'top left',
          width: `${100 / renderScale}%`,
          height: `${100 / renderScale}%`,
        }}
        className="relative"
      >
        {/* Label */}
        <div
          className="absolute left-0 top-0 bottom-0 z-10 flex items-center px-8 font-bold text-lg uppercase tracking-widest"
          style={{ backgroundColor: theme.primary, color: onPrimary }}
        >
          <PulsingDot theme={theme} className="mr-3" />
          {label}
        </div>

        {/* Scrolling Content */}
        {showEventsStatus || announcementsPending ? (
          <div className="absolute inset-0 flex items-center pl-48">
            {eventsUnavailable || announcementsError ? (
              <SourceUnavailable label={isEventsMode ? 'Events' : 'Announcements'} detail={isEventsMode ? eventsError : announcementsError} compact />
            ) : (
              <span className="font-semibold text-xl opacity-80" style={{ color: onAccent }}>
                {isEventsMode ? 'Loading events…' : 'Loading announcements…'}
              </span>
            )}
          </div>
        ) : (
          <div
            data-layout-diagnostic-ignore="true"
            className="absolute inset-0 flex whitespace-nowrap animate-ticker will-change-transform"
            style={{
              animationDuration: `${speed}s`,
            }}
            onAnimationIteration={applyPendingItemsAtLoop}
          >
            {isEventsMode ? renderEventSegment('primary') : renderAnnouncementSegment('primary')}
            {isEventsMode ? renderEventSegment('duplicate') : renderAnnouncementSegment('duplicate')}
          </div>
        )}

        {/* Sample events shown only while no events feed is configured. */}
        {(showEventsDemo || (!isEventsMode && announcementsDemo)) && (
          <div
            className="absolute right-3 top-1/2 -translate-y-1/2 z-10 px-3 py-1 rounded-full text-xs font-semibold"
            style={{ backgroundColor: theme.primary, color: smallOnPrimary }}
          >
            Demo
          </div>
        )}
      </div>
    </div>
  );
}

