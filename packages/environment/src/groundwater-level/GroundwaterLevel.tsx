'use client';
import { useState, useEffect, useCallback } from 'react';
import { WidgetComponentProps, useWidgetPreview } from '@firstform/campus-hub-widget-sdk';
import { buildCacheKey, buildProxyUrl, fetchJsonWithCache } from '@firstform/campus-hub-widget-sdk';
import { useAdaptiveFitScale, ThemedContainer } from '@firstform/campus-hub-widget-sdk';
import { SourceUnavailable, layerOn, tintOn } from '@firstform/campus-hub-widgets-shared';
import { withFetchTimeout } from '../fetch-timeout';
import { Sparkline } from '@ahzs645/graph-kit/react/Sparkline';

interface GroundwaterConfig {
  apiUrl?: string;
  locationId?: string;
  datasetId?: string;
  /** Legacy key written by older options UIs; read only when datasetId is unset. */
  dataSet?: string;
  displayMode?: 'current' | 'history';
  refreshInterval?: number;
  useCorsProxy?: boolean;
  /** Gallery preview: show the labelled sample reading instead of fetching. */
  galleryDemo?: boolean;
}

/** Response shape from the WebPortal DatasetGrid endpoint. */
interface DatasetGridResponse {
  Data?: { TimeStamp: string; Value: number; DisplayValue?: string }[];
  Total?: number;
}

interface GwData {
  locationId: string;
  dataSetLabel: string;
  currentLevel: number | null;
  unit: string;
  timestamp: string | null;
  history: { time: string; value: number }[];
}

// Compatibility for older saved widgets with an explicit well/dataset ID.
const LEGACY_DATASET_URL = 'https://bcmoe-prod.aquaticinformatics.net/Data/DatasetGrid';

/** Known dataset IDs — maps locationId to the numeric DatasetGrid id. */
const KNOWN_DATASETS: Record<string, number> = {
  OW378: 11130,
};

/** Sample reading for the gallery preview, timed relative to now. */
const buildMockData = (locationId: string): GwData => {
  const now = Date.now();
  return {
    locationId,
    dataSetLabel: 'Groundwater Level (SGWL)',
    currentLevel: 35.105,
    unit: 'm',
    timestamp: new Date(now).toISOString(),
    history: Array.from({ length: 24 }, (_, i) => ({
      time: new Date(now - (23 - i) * (7 * 86_400_000 / 23)).toISOString(),
      value: 35.0 + Math.sin(i / 4) * 0.3 + ((i * 7) % 5) * 0.01,
    })),
  };
};

/**
 * Parse the WebPortal HTML page for the latest groundwater reading.
 * This is a fallback when the Publish API is not accessible.
 */

export default function GroundwaterLevel({
  config,
  theme,
}: WidgetComponentProps) {
  const cfg = config as GroundwaterConfig | undefined;
  const surface = layerOn(theme, theme.primary, '20');
  const accent = tintOn(surface, theme.accent);
  const preview = useWidgetPreview();
  const locationId = cfg?.locationId?.trim() || 'Observation well';
  const datasetId = String(cfg?.datasetId ?? cfg?.dataSet ?? '').trim();
  const legacySource = cfg?.apiUrl === undefined && Boolean(cfg?.locationId?.trim() || datasetId);
  const apiUrl = cfg?.apiUrl?.trim() || (legacySource ? LEGACY_DATASET_URL : '');
  const displayMode = cfg?.displayMode ?? 'history';
  const refreshInterval = cfg?.refreshInterval ?? 30;
  const useCorsProxy = cfg?.useCorsProxy ?? true;

  const isDemo = preview || cfg?.galleryDemo === true || !apiUrl;
  // Identifies the well/dataset a reading came from, so a config change never
  // shows another well's data while refetching.
  const sourceKey = `${apiUrl}:${locationId.toUpperCase()}:${datasetId}`;

  // Last-good live reading, keyed by source. Starts empty (loading), never
  // with the sample reading.
  const [live, setLive] = useState<{ key: string; data: GwData; updatedAt: Date } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refreshMs = refreshInterval * 60 * 1000;

  const fetchData = useCallback(async () => {
    if (isDemo) {
      setError(null);
      return;
    }
    try {
      setError(null);

      // Resolve the numeric dataset ID
      const endpoint = new URL(apiUrl);
      const configuredId = datasetId || endpoint.searchParams.get('dataset');
      const numericId = configuredId
        ? Number(configuredId)
        : KNOWN_DATASETS[locationId.toUpperCase()];

      if (!numericId || !Number.isInteger(numericId) || numericId <= 0) {
        setError(datasetId
          ? `Dataset ID must be a number (got "${datasetId}")`
          : `No built-in dataset for well ${locationId} — set its dataset ID`);
        return;
      }

      const today = new Date().toISOString().slice(0, 10);

      // Fetch latest reading (single row)
      const requestUrl = (pageSize: number) => {
        const url = new URL(endpoint);
        for (const [key, value] of Object.entries({ dataset: String(numericId), sort: 'TimeStamp-desc', page: '1', pageSize: String(pageSize), interval: 'Latest', timezone: '0', date: today, alldata: 'false' })) url.searchParams.set(key, value);
        return url.toString();
      };
      const latestUrl = requestUrl(1);

      const { data: latestResp } = await fetchJsonWithCache<DatasetGridResponse>(
        useCorsProxy ? buildProxyUrl(latestUrl) : latestUrl,
        { cacheKey: buildCacheKey('gw-latest', sourceKey), ttlMs: refreshMs, fetchInit: withFetchTimeout() },
      );

      const latestRow = latestResp?.Data?.[0];

      // Fetch recent history (last 168 points ≈ 7 days hourly)
      const histUrl = requestUrl(168);

      const { data: histResp } = await fetchJsonWithCache<DatasetGridResponse>(
        useCorsProxy ? buildProxyUrl(histUrl) : histUrl,
        { cacheKey: buildCacheKey('gw-hist', sourceKey), ttlMs: refreshMs, fetchInit: withFetchTimeout() },
      );

      const history = (histResp?.Data ?? [])
        .filter((r) => r.Value != null)
        .map((r) => ({ time: r.TimeStamp, value: r.Value }))
        .reverse(); // oldest first for sparkline

      setLive({
        key: sourceKey,
        updatedAt: new Date(),
        data: {
          locationId,
          dataSetLabel: 'Groundwater Level (SGWL)',
          currentLevel: latestRow?.Value ?? null,
          unit: 'm',
          timestamp: latestRow?.TimeStamp ?? null,
          history,
        },
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }, [apiUrl, locationId, datasetId, isDemo, refreshMs, sourceKey, useCorsProxy]);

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

  const { containerRef, scale, designWidth: DESIGN_W, designHeight: DESIGN_H, isLandscape } = useAdaptiveFitScale({
    landscape: { w: 340, h: 280 },
    portrait: { w: 240, h: 380 },
  });

  const data: GwData | null = isDemo
    ? buildMockData(locationId)
    : live?.key === sourceKey ? live.data : null;
  const lastUpdated = !isDemo && live?.key === sourceKey ? live.updatedAt : null;

  if (!data) {
    return (
      <ThemedContainer ref={containerRef} theme={theme} color="primary" opacity="20" className="flex items-center justify-center">
        {error ? (
          <SourceUnavailable label="Groundwater level" detail={error} />
        ) : (
          <div className="text-sm text-white/70">Loading groundwater level…</div>
        )}
      </ThemedContainer>
    );
  }

  const levelDisplay =
    data.currentLevel != null ? data.currentLevel.toFixed(3) : '—';

  const historyValues = data.history.map((h) => h.value);
  const trend =
    historyValues.length >= 2
      ? historyValues[historyValues.length - 1] - historyValues[historyValues.length - 2]
      : 0;
  const trendArrow = trend > 0.001 ? '\u2191' : trend < -0.001 ? '\u2193' : '\u2192';

  const showHistory = displayMode === 'history' && historyValues.length >= 2;

  // A level in metres has no natural full mark. The bar places it between the
  // lowest and highest recent readings, and is left out when there is no such range.
  const rangeValues = data.currentLevel != null ? [...historyValues, data.currentLevel] : [];
  const rangeLow = Math.min(...rangeValues);
  const rangeHigh = Math.max(...rangeValues);
  const levelPercent =
    data.currentLevel != null && rangeHigh > rangeLow
      ? ((data.currentLevel - rangeLow) / (rangeHigh - rangeLow)) * 100
      : null;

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
        className={`flex flex-col p-6 ${!isLandscape ? 'items-center' : ''}`}
      >
        {/* Header */}
        <div className={`flex items-center gap-2 text-sm font-medium mb-1 ${!isLandscape ? 'justify-center' : ''}`}>
          <span className="truncate" style={{ color: accent }}>
            {data.locationId} &mdash; Groundwater
          </span>
          {isDemo && (
            <span className="text-xs px-2 py-0.5 rounded-full bg-white/10 text-white/70">Demo</span>
          )}
        </div>

        {/* Main level display */}
        <div className={`flex ${isLandscape ? 'items-center gap-5' : 'flex-col items-center gap-3'} mb-3`}>
          <div
            className="w-20 h-20 rounded-2xl flex items-center justify-center flex-shrink-0"
            style={{ backgroundColor: `${theme.accent}30` }}
          >
            {/* Water drop SVG */}
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke={theme.accent}
              strokeWidth={2}
              strokeLinecap="round"
              strokeLinejoin="round"
              className="w-10 h-10"
            >
              <path d="M12 22a7 7 0 0 0 7-7c0-2-1-3.9-3-5.5s-3.5-4-4-6.5c-.5 2.5-2 4.9-4 6.5C6 11.1 5 13 5 15a7 7 0 0 0 7 7z" />
            </svg>
          </div>
          <div>
            <div className="flex items-baseline gap-2">
              <span className="text-3xl font-bold text-white leading-tight">
                {levelDisplay}
              </span>
              <span className="text-lg text-white/70">{data.unit}</span>
            </div>
            <div className="text-sm text-white/70 mt-0.5">
              {data.dataSetLabel}
              <span className="ml-2 text-white/70">{trendArrow}</span>
            </div>
          </div>
        </div>

        {/* History sparkline or level bar */}
        {showHistory ? (
          <div className="mb-3">
            <Sparkline
              values={historyValues}
              width={DESIGN_W - 48}
              height={60}
              color={theme.accent}
              fill={`${theme.accent}20`}
              endPoint
              label={`Level over the past 7 days, ${Math.min(...historyValues).toFixed(2)} to ${Math.max(...historyValues).toFixed(2)} ${data.unit}`}
            />
            <div className="flex justify-between text-[10px] text-white/70 mt-1">
              <span>7d ago</span>
              <span>Now</span>
            </div>
          </div>
        ) : levelPercent !== null ? (
          <div
            className="mb-3 w-full"
            role="img"
            aria-label={`${levelDisplay} ${data.unit}, between ${rangeLow.toFixed(2)} and ${rangeHigh.toFixed(2)} ${data.unit} in recent readings`}
          >
            <div className="h-2 rounded-full overflow-hidden bg-white/10">
              <div
                data-level-bar
                className="h-full rounded-full transition-all"
                style={{ width: `${levelPercent}%`, backgroundColor: theme.accent }}
              />
            </div>
            <div className="mt-1 flex justify-between text-[10px] text-white/70">
              <span>Recent low</span>
              <span>Recent high</span>
            </div>
          </div>
        ) : null}

        {/* Stats row */}
        {historyValues.length > 0 && (
          <div className={`flex gap-4 text-sm text-white/80 ${!isLandscape ? 'justify-center' : ''}`}>
            <div>
              <span className="text-white/70 mr-1">Min</span>
              {Math.min(...historyValues).toFixed(2)}
            </div>
            <div>
              <span className="text-white/70 mr-1">Max</span>
              {Math.max(...historyValues).toFixed(2)}
            </div>
            <div>
              <span className="text-white/70 mr-1">Avg</span>
              {(
                historyValues.reduce((a, b) => a + b, 0) / historyValues.length
              ).toFixed(2)}
            </div>
          </div>
        )}

        {/* Error */}
        {error && (
          <div className="mt-2 text-sm truncate" style={{ color: tintOn(surface, '#f87171') }}>{error}</div>
        )}

        {/* Last updated */}
        {lastUpdated && !error && (
          <div className="mt-auto text-sm text-white/70">
            Updated{' '}
            {lastUpdated.toLocaleTimeString([], {
              hour: '2-digit',
              minute: '2-digit',
            })}
          </div>
        )}
      </div>
    </ThemedContainer>
  );
}

