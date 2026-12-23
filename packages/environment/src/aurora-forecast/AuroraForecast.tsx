'use client';
import { useState, useEffect, useCallback, useMemo } from 'react';
import { WidgetComponentProps, useWidgetPreview, DARK_SURFACE } from '@firstform/campus-hub-widget-sdk';
import { buildCacheKey, fetchJsonWithCache, buildProxyUrl } from '@firstform/campus-hub-widget-sdk';
import { useAdaptiveFitScale } from '@firstform/campus-hub-widget-sdk';
import { SourceUnavailable, tintOn } from '@firstform/campus-hub-widgets-shared';
import { withFetchTimeout } from '../fetch-timeout';
import { Timeline } from '@ahzs645/graph-kit/interactive/Timeline';
import type { SeriesStyle, TimelineRow } from '@ahzs645/graph-kit/interactive/types';

interface AuroraConfig {
  apiUrl?: string;
  refreshInterval?: number;
  latitude?: number;
  useCorsProxy?: boolean;
  /** Gallery preview: show the labelled sample forecast instead of fetching. */
  galleryDemo?: boolean;
}

interface KpForecastRow {
  time: string;
  kp: number;
  observed: boolean;
}

interface AuroraData {
  currentKp: number;
  forecast: KpForecastRow[];
}

const KP_LEVELS: { max: number; label: string; color: string; glow: string }[] = [
  { max: 1, label: 'Quiet', color: '#6b7280', glow: '#6b728040' },
  { max: 2, label: 'Quiet', color: '#4b5563', glow: '#4b556340' },
  { max: 3, label: 'Unsettled', color: '#22c55e', glow: '#22c55e50' },
  { max: 4, label: 'Active', color: '#10b981', glow: '#10b98160' },
  { max: 5, label: 'Minor Storm', color: '#06b6d4', glow: '#06b6d460' },
  { max: 6, label: 'Moderate Storm', color: '#8b5cf6', glow: '#8b5cf660' },
  { max: 7, label: 'Strong Storm', color: '#a855f7', glow: '#a855f770' },
  { max: 8, label: 'Severe Storm', color: '#d946ef', glow: '#d946ef80' },
  { max: 9, label: 'Extreme Storm', color: '#ec4899', glow: '#ec489980' },
];

const kpLevel = (kp: number) => {
  const idx = Math.min(Math.floor(kp), 8);
  return KP_LEVELS[idx];
};

const auroraVisibility = (kp: number, latitude: number): { text: string; color: string } => {
  // Rough mapping: aurora oval reaches further south with higher Kp
  // Kp 3 → ~65°, Kp 5 → ~55°, Kp 7 → ~45°, Kp 9 → ~35°
  const visibleLat = 70 - kp * 4;
  if (latitude >= visibleLat + 8) return { text: 'Overhead', color: '#22c55e' };
  if (latitude >= visibleLat + 3) return { text: 'Clearly Visible', color: '#10b981' };
  if (latitude >= visibleLat) return { text: 'Visible on Horizon', color: '#06b6d4' };
  if (latitude >= visibleLat - 5) return { text: 'Possible', color: '#eab308' };
  return { text: 'Not Visible', color: '#6b7280' };
};

const parseKpForecast = (raw: unknown): AuroraData | null => {
  if (!Array.isArray(raw) || raw.length < 2) return null;

  const rows: KpForecastRow[] = [];
  // Skip header row (index 0)
  for (let i = 1; i < raw.length; i++) {
    const row = raw[i];
    if (!Array.isArray(row) || row.length < 3) continue;
    const kp = parseFloat(row[1]);
    if (isNaN(kp)) continue;
    rows.push({
      time: String(row[0]),
      kp,
      observed: String(row[2]) === 'observed',
    });
  }

  if (rows.length === 0) return null;

  // Current Kp is the latest observed value, or the first value
  const lastObserved = rows.filter((r) => r.observed).pop();
  const currentKp = lastObserved?.kp ?? rows[0].kp;

  return { currentKp, forecast: rows.slice(-12) }; // Last 12 entries (36 hours)
};

const MOCK_DATA: AuroraData = {
  currentKp: 4,
  forecast: [
    { time: '2024-01-01 00:00', kp: 2, observed: true },
    { time: '2024-01-01 03:00', kp: 3, observed: true },
    { time: '2024-01-01 06:00', kp: 3, observed: true },
    { time: '2024-01-01 09:00', kp: 4, observed: true },
    { time: '2024-01-01 12:00', kp: 4, observed: false },
    { time: '2024-01-01 15:00', kp: 5, observed: false },
    { time: '2024-01-01 18:00', kp: 4, observed: false },
    { time: '2024-01-01 21:00', kp: 3, observed: false },
    { time: '2024-01-02 00:00', kp: 3, observed: false },
    { time: '2024-01-02 03:00', kp: 2, observed: false },
    { time: '2024-01-02 06:00', kp: 2, observed: false },
    { time: '2024-01-02 09:00', kp: 1, observed: false },
  ],
};

// Aurora gradient colors for the background shimmer
const AURORA_GRADIENT = 'linear-gradient(135deg, #064e3b 0%, #0f172a 30%, #1e1b4b 60%, #0f172a 100%)';

/** Its lightest part, which text colours are measured against. */
const AURORA_NIGHT = '#1e1b4b';

const KP_AXIS = { ticks: [0, 3, 6, 9] };
const HOUR_AXIS = {
  time: true,
  format: (time: number) => new Date(time).toISOString().slice(11, 16),
};
const KP_INSETS = { left: 18, right: 4, top: 6, bottom: 18 };
const KP_TYPE = { fontSize: 11, stroke: 'rgb(255 255 255 / 0.6)' };
const KP_SERIES: SeriesStyle[] = [
  {
    id: 'kp',
    label: 'Kp',
    kind: 'bar',
    color: KP_LEVELS[0].color,
    // Forecast periods are lighter than observed ones.
    colorFor: (kp, row) => kpLevel(kp).color + (row.observed ? '' : '90'),
  },
];
/** NOAA times are UTC, written without a zone. */
const kpTimeline = (forecast: KpForecastRow[]): TimelineRow[] =>
  forecast
    .map((row) => ({
      x: Date.parse(`${row.time.slice(0, 16).replace(' ', 'T')}Z`),
      kp: row.kp,
      observed: row.observed ? 1 : 0,
    }))
    .filter((row) => Number.isFinite(row.x))
    .sort((a, b) => a.x - b.x);

export default function AuroraForecast({
  config,
  theme,
}: WidgetComponentProps) {
  const cfg = config as AuroraConfig | undefined;
  const preview = useWidgetPreview();
  const apiUrl = cfg?.apiUrl?.trim() || '';
  const refreshInterval = cfg?.refreshInterval ?? 15;
  const latitude = cfg?.latitude ?? 54; // Default: Prince George, BC
  const useCorsProxy = cfg?.useCorsProxy ?? true;
  const isDemo = preview || cfg?.galleryDemo === true || !apiUrl;

  // Last-good live forecast. Starts empty (loading), never with sample data.
  const [live, setLive] = useState<{ key: string; data: AuroraData; updatedAt: Date } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refreshMs = refreshInterval * 60 * 1000;

  const fetchData = useCallback(async () => {
    if (isDemo) {
      setError(null);
      return;
    }
    try {
      setError(null);
      const fetchUrl = useCorsProxy ? buildProxyUrl(apiUrl) : apiUrl;
      const { data: raw } = await fetchJsonWithCache<unknown>(fetchUrl, {
        cacheKey: buildCacheKey('aurora-kp', apiUrl),
        ttlMs: refreshMs,
        fetchInit: withFetchTimeout(),
      });
      const parsed = parseKpForecast(raw);
      if (parsed) {
        setLive({ key: apiUrl, data: parsed, updatedAt: new Date() });
      } else {
        setError('Failed to parse aurora data');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }, [apiUrl, isDemo, refreshMs, useCorsProxy]);

  useEffect(() => {
    let isMounted = true;
    const run = async () => {
      if (!isMounted) return;
      await fetchData();
    };
    run();
    const interval = setInterval(run, refreshMs);
    return () => {
      isMounted = false;
      clearInterval(interval);
    };
  }, [fetchData, refreshMs]);

  const {
    containerRef,
    scale,
    designWidth: BASE_W,
    designHeight: DH,
    isLandscape,
    containerWidth,
  } = useAdaptiveFitScale({
    landscape: { w: 380, h: 280 },
    portrait: { w: 260, h: 400 },
  });
  // Fill the full container width when stretched horizontally
  const DW = containerWidth > 0 ? Math.max(BASE_W, containerWidth / scale) : BASE_W;

  const current = live?.key === apiUrl ? live : null;
  const data: AuroraData | null = isDemo ? MOCK_DATA : current?.data ?? null;
  const lastUpdated = isDemo ? null : current?.updatedAt ?? null;

  const forecast = data?.forecast;
  const kpRows = useMemo(() => kpTimeline(forecast ?? []), [forecast]);

  if (!data) {
    return (
      <div
        ref={containerRef}
        className="flex h-full w-full items-center justify-center overflow-hidden"
        style={{ ...DARK_SURFACE, background: AURORA_GRADIENT }}
      >
        {error ? (
          <SourceUnavailable label="Aurora forecast" detail={error} />
        ) : (
          <div className="text-sm text-white/70">Loading aurora forecast…</div>
        )}
      </div>
    );
  }

  const level = kpLevel(data.currentKp);
  const visibility = auroraVisibility(data.currentKp, latitude);
  const maxForecastKp = Math.max(...data.forecast.map((r) => r.kp), 1);
  const barScale = Math.max(maxForecastKp, 5); // At least show scale to 5

  return (
    <div
      ref={containerRef}
      className="flex h-full w-full items-center justify-center overflow-hidden"
      style={{ ...DARK_SURFACE, background: AURORA_GRADIENT }}
    >
      <div
        style={{
          width: DW,
          height: DH,
          transform: `scale(${scale})`,
          transformOrigin: 'center center',
        }}
        className={`flex flex-col p-6 ${!isLandscape ? 'items-center' : ''}`}
      >
        {/* Header */}
        <div
          className={`mb-1 flex w-full items-baseline gap-3 ${
            isLandscape ? 'justify-between' : 'flex-col items-center gap-0'
          }`}
        >
          <div
            className="flex-shrink-0 text-sm font-medium opacity-70 tracking-wide uppercase"
            style={{ color: '#34d399' }}
          >
            Aurora Forecast
          </div>
          {isDemo ? (
            <span className="text-xs px-2 rounded-full bg-white/10 text-white/70">Demo</span>
          ) : error ? (
            <div className="min-w-0 truncate text-xs text-red-400">{error}</div>
          ) : lastUpdated ? (
            <div className="text-xs text-white/70">
              NOAA SWPC &bull;{' '}
              {lastUpdated.toLocaleTimeString([], {
                hour: '2-digit',
                minute: '2-digit',
              })}
            </div>
          ) : null}
        </div>

        {/* Main Kp display */}
        <div
          className={`flex ${
            isLandscape ? 'items-center gap-5' : 'flex-col items-center gap-3'
          } mb-4`}
        >
          {/* Kp circle */}
          <div
            className="w-20 h-20 rounded-2xl flex items-center justify-center flex-shrink-0 relative"
            style={{
              backgroundColor: `${level.color}20`,
              border: `2px solid ${level.color}`,
              boxShadow: `0 0 24px ${level.glow}, inset 0 0 16px ${level.glow}`,
            }}
          >
            <div>
              <div
                className="text-3xl font-bold text-center leading-none"
                style={{ color: tintOn(AURORA_NIGHT, level.color, 3) }}
              >
                {data.currentKp.toFixed(0)}
              </div>
              <div className="text-[10px] text-center text-white/70 uppercase tracking-wider">
                Kp
              </div>
            </div>
          </div>

          <div className={!isLandscape ? 'text-center' : ''}>
            <div className="text-xl font-bold text-white leading-tight">
              {level.label}
            </div>
            <div className="flex items-center gap-2 mt-1">
              <span
                className="w-2 h-2 rounded-full"
                style={{ backgroundColor: visibility.color }}
              />
              <span className="text-sm" style={{ color: tintOn(AURORA_NIGHT, visibility.color) }}>
                {visibility.text}
              </span>
            </div>
            <div className="text-xs text-white/70 mt-0.5">
              at {latitude}°N latitude
            </div>
          </div>
        </div>

        {/* Kp Scale */}
        <div className="mb-4">
          <div className="h-1.5 rounded-full overflow-hidden flex gap-px">
            {KP_LEVELS.map((l, i) => (
              <div
                key={i}
                className="flex-1 rounded-full"
                style={{
                  backgroundColor:
                    i <= Math.floor(data.currentKp)
                      ? l.color
                      : `${l.color}30`,
                }}
              />
            ))}
          </div>
        </div>

        {/* Forecast chart */}
        <div className="flex-1 min-h-0">
          <div className="text-xs text-white/70 mb-2">
            {isLandscape ? '36-Hour Kp Forecast · UTC' : 'Kp Forecast · UTC'}
          </div>
          <Timeline
            width={DW - 48}
            height={isLandscape ? 66 : 88}
            label={`Planetary K index, ${data.forecast.length} three-hour periods, highest ${maxForecastKp}`}
            rows={kpRows}
            series={KP_SERIES}
            yDomain={[0, barScale]}
            yAxis={KP_AXIS}
            xAxis={HOUR_AXIS}
            insets={KP_INSETS}
            axisStyle={KP_TYPE}
            interactive={false}
          />
        </div>
      </div>
    </div>
  );
}

