'use client';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { DarkContainer, buildCacheKey, fetchJsonWithCache, type WidgetComponentProps, useFitScale, useLoopingAutoScroll, useWidgetPreview } from '@firstform/campus-hub-widget-sdk';
import { SourceUnavailable } from '@firstform/campus-hub-widgets-shared';
import { DEFAULT_SYMBOLS } from './meta';
import { Sparkline } from '@ahzs645/graph-kit/react/Sparkline';

interface StockQuotesConfig {
  apiUrl?: string;
  title?: string;
  symbols?: string[];
  chartSymbol?: string;
  range?: '1mo' | '3mo' | '6mo' | '1y';
  refreshInterval?: number;
  showChart?: boolean;
  showChange?: boolean;
  showNames?: boolean;
}

interface Quote {
  symbol: string;
  name: string;
  price: number;
  change: number;
  changePercent: number;
}

interface ChartPoint {
  timestamp: number;
  close: number;
}

interface StocksResponse {
  quotes?: Quote[];
  chart?: ChartPoint[];
}

const DEMO_QUOTES: Quote[] = [
  { symbol: 'AAPL', name: 'Apple', price: 214.39, change: 2.11, changePercent: 0.99 },
  { symbol: 'MSFT', name: 'Microsoft', price: 428.62, change: -1.48, changePercent: -0.34 },
  { symbol: 'NVDA', name: 'NVIDIA', price: 912.75, change: 12.81, changePercent: 1.42 },
  { symbol: 'SPY', name: 'S&P 500 ETF', price: 521.18, change: 3.44, changePercent: 0.66 },
];

const buildDemoChart = (): ChartPoint[] => {
  const now = Date.now();
  const closes = [856, 861, 867, 872, 878, 884, 890, 899, 907, 912];
  return closes.map((close, index) => ({
    timestamp: now - (closes.length - index) * 24 * 60 * 60 * 1000,
    close,
  }));
};

function hexToRgb(hex: string): { r: number; g: number; b: number } | null {
  const normalized = hex.trim().replace('#', '');
  const expanded =
    normalized.length === 3
      ? normalized.split('').map((char) => char + char).join('')
      : normalized;

  if (!/^[0-9a-fA-F]{6}$/.test(expanded)) return null;

  const value = Number.parseInt(expanded, 16);
  return {
    r: (value >> 16) & 255,
    g: (value >> 8) & 255,
    b: value & 255,
  };
}

function mixColors(base: string, target: string, weight: number): string {
  const baseRgb = hexToRgb(base);
  const targetRgb = hexToRgb(target);
  if (!baseRgb || !targetRgb) return target;

  const clamp = Math.max(0, Math.min(1, weight));
  const mix = (start: number, end: number) =>
    Math.round(start + (end - start) * clamp);

  return `rgb(${mix(baseRgb.r, targetRgb.r)}, ${mix(baseRgb.g, targetRgb.g)}, ${mix(baseRgb.b, targetRgb.b)})`;
}

function formatPrice(value: number): string {
  if (value >= 1000) return `$${value.toLocaleString('en-US', { maximumFractionDigits: 0 })}`;
  if (value >= 100) return `$${value.toFixed(2)}`;
  return `$${value.toFixed(2)}`;
}

function formatSignedNumber(value: number): string {
  const abs = Math.abs(value);
  return `${value >= 0 ? '+' : '-'}${abs.toFixed(abs >= 10 ? 2 : 2)}`;
}

function formatSignedPercent(value: number): string {
  const abs = Math.abs(value);
  return `${value >= 0 ? '+' : '-'}${abs.toFixed(2)}%`;
}

function rangeLabel(range: StockQuotesConfig['range']): string {
  switch (range) {
    case '1mo':
      return '1M';
    case '3mo':
      return '3M';
    case '1y':
      return '1Y';
    case '6mo':
    default:
      return '6M';
  }
}

const DESIGN_W = 420;
const DESIGN_H = 320;

/** Draws at the size of its box, so the line reaches both edges of the card. */
function PriceChart({ values, color, fill }: { values: number[]; color: string; fill: string }) {
  const { containerRef, containerWidth, containerHeight } = useFitScale(220, 96);
  return (
    <div ref={containerRef} className="relative h-full w-full">
      <Sparkline
        values={values}
        width={containerWidth || 220}
        height={containerHeight || 96}
        color={color}
        fill={fill}
        strokeWidth={3}
        style={{ position: 'absolute', inset: 0 }}
      />
    </div>
  );
}

export default function StockQuotes({ config, theme }: WidgetComponentProps) {
  const stockConfig = config as StockQuotesConfig | undefined;
  const preview = useWidgetPreview();
  const legacySource = stockConfig?.apiUrl === undefined && Array.isArray(stockConfig?.symbols);
  const apiUrl = stockConfig?.apiUrl?.trim() || (legacySource ? '/api/stocks' : '');
  const title = stockConfig?.title?.trim() || 'Stock Quotes';
  const symbols =
    Array.isArray(stockConfig?.symbols) && stockConfig.symbols.length > 0
      ? stockConfig.symbols.map((symbol) => symbol.trim().toUpperCase()).filter(Boolean)
      : DEFAULT_SYMBOLS;
  const range = stockConfig?.range ?? '6mo';
  const refreshInterval = stockConfig?.refreshInterval ?? 10;
  const showChart = stockConfig?.showChart ?? true;
  const showChange = stockConfig?.showChange ?? true;
  const showNames = stockConfig?.showNames ?? true;

  const { containerRef, scale, containerWidth, containerHeight } = useFitScale(DESIGN_W, DESIGN_H);
  // The type scales to fit; the layout then takes the whole tile, whatever its shape.
  const layoutWidth = containerWidth ? containerWidth / scale : DESIGN_W;
  const layoutHeight = containerHeight ? containerHeight / scale : DESIGN_H;
  // Demo only when no usable symbol is configured; the quotes then come
  // from sample data with a visible badge. Configured symbols never fall
  // back to sample prices.
  const isDemo = preview || !apiUrl || symbols.length === 0;
  const symbolsKey = symbols.join(',');
  const chartSymbol =
    stockConfig?.chartSymbol?.trim().toUpperCase() ||
    symbols[0] ||
    DEMO_QUOTES[0].symbol;
  const requestKey = `${apiUrl}|${symbolsKey}|${chartSymbol}|${range}`;

  // Last-good live data keyed by the request it came from, so a config
  // change never shows another request's prices while refetching.
  const [live, setLive] = useState<{ key: string; quotes: Quote[]; chart: ChartPoint[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(!isDemo);

  const fetchStocks = useCallback(async () => {
    if (isDemo) {
      setError(null);
      setLoading(false);
      return;
    }

    try {
      setLoading(true);
      const params = new URLSearchParams({
        symbols: symbolsKey,
        chart: chartSymbol,
        range,
      });
      const endpoint = new URL(apiUrl, window.location.origin);
      for (const [key, value] of params) endpoint.searchParams.set(key, value);
      const url = apiUrl.startsWith('/') ? `${endpoint.pathname}${endpoint.search}` : endpoint.toString();
      const { data } = await fetchJsonWithCache<StocksResponse>(url, {
        cacheKey: buildCacheKey('stock-quotes', url),
        ttlMs: refreshInterval * 60 * 1000,
      });

      if (!data.quotes || data.quotes.length === 0) {
        throw new Error('No quote data returned');
      }

      setLive({
        key: requestKey,
        quotes: data.quotes,
        chart: data.chart && data.chart.length > 1 ? data.chart : [],
      });
      setError(null);
    } catch (fetchError) {
      // Keep last-good quotes; never substitute sample prices.
      setError(fetchError instanceof Error ? fetchError.message : 'Unable to load quotes');
    } finally {
      setLoading(false);
    }
  }, [apiUrl, chartSymbol, isDemo, range, refreshInterval, requestKey, symbolsKey]);

  useEffect(() => {
    fetchStocks();
    const interval = window.setInterval(fetchStocks, refreshInterval * 60 * 1000);
    return () => window.clearInterval(interval);
  }, [fetchStocks, refreshInterval]);

  const current = !isDemo && live?.key === requestKey ? live : null;
  const quotes: Quote[] = isDemo ? DEMO_QUOTES : current?.quotes ?? [];
  const chart = useMemo<ChartPoint[]>(
    () => (isDemo ? buildDemoChart() : current?.chart ?? []),
    [isDemo, current],
  );
  const isUnavailable = !isDemo && current === null && error !== null;
  const isLoading = !isDemo && current === null && error === null;

  const leadQuote = useMemo<Quote>(
    () =>
      quotes.find((quote) => quote.symbol === chartSymbol) ??
      quotes[0] ?? { symbol: chartSymbol, name: '', price: 0, change: 0, changePercent: 0 },
    [chartSymbol, quotes],
  );
  const quotesRef = useLoopingAutoScroll<HTMLDivElement>([
    quotes,
    showChange,
    showNames,
  ]);

  const positive = leadQuote.changePercent >= 0;
  const headlineColor = mixColors(theme.background, '#ffffff', 0.96);
  const mutedColor = mixColors(theme.background, '#ffffff', 0.64);
  const subtleColor = mixColors(theme.background, '#ffffff', 0.42);
  const surfaceColor = `${theme.primary}2a`;
  const listSurface = `${theme.primary}22`;
  const negativeColor = mixColors(theme.background, '#ff5a5a', 0.88);
  const trendColor = positive ? theme.accent : negativeColor;
  const trendFill = positive ? `${theme.accent}26` : `${negativeColor}26`;

  return (
    <DarkContainer ref={containerRef} bg={theme.background}>
      <div
        style={{
          width: layoutWidth,
          height: layoutHeight,
          transform: `scale(${scale})`,
          transformOrigin: 'top left',
          padding: 18,
        }}
      >
        <div className="flex h-full flex-col">
          <div className="mb-3 flex items-center justify-between">
            <div>
              <div
                style={{
                  fontSize: 19,
                  fontWeight: 700,
                  letterSpacing: '-0.02em',
                  color: headlineColor,
                }}
              >
                {title}
              </div>
              <div style={{ fontSize: 11, color: mutedColor }}>
                {symbols.join(' • ')}
              </div>
            </div>
            <div
              style={{
                border: `1px solid ${theme.accent}33`,
                color: theme.accent,
                background: `${theme.accent}10`,
                borderRadius: 999,
                padding: '4px 10px',
                fontSize: 11,
                fontWeight: 700,
              }}
            >
              {isDemo ? 'Demo' : rangeLabel(range)}
            </div>
          </div>

          {isUnavailable ? (
            <div className="min-h-0 flex-1">
              <SourceUnavailable label="Stock quotes" detail={error} />
            </div>
          ) : isLoading ? (
            <div className="flex min-h-0 flex-1 items-center justify-center" style={{ fontSize: 12, color: subtleColor }}>
              Loading quotes…
            </div>
          ) : (
          <div className="flex min-h-0 flex-1 gap-3 overflow-hidden">
            <div
              className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-[20px]"
              style={{
                background: surfaceColor,
                border: `1px solid ${theme.accent}18`,
                padding: 14,
              }}
            >
              <div className="flex items-start justify-between">
                <div>
                  <div style={{ fontSize: 12, color: mutedColor, textTransform: 'uppercase', letterSpacing: '0.12em' }}>
                    {leadQuote.symbol}
                  </div>
                  {showNames && (
                    <div style={{ fontSize: 12, color: subtleColor, marginTop: 2 }}>
                      {leadQuote.name}
                    </div>
                  )}
                </div>
                {showChange && (
                  <div
                    style={{
                      fontSize: 12,
                      fontWeight: 700,
                      color: trendColor,
                      textAlign: 'right',
                    }}
                  >
                    <div>{formatSignedNumber(leadQuote.change)}</div>
                    <div>{formatSignedPercent(leadQuote.changePercent)}</div>
                  </div>
                )}
              </div>

              <div style={{ fontSize: 34, fontWeight: 800, letterSpacing: '-0.04em', color: headlineColor, marginTop: 10 }}>
                {formatPrice(leadQuote.price)}
              </div>

              <div className="mt-3 min-h-0 flex-1 overflow-hidden">
                {showChart ? (
                  <PriceChart values={chart.map((point) => point.close)} color={trendColor} fill={trendFill} />
                ) : (
                  <div
                    className="flex h-full items-center justify-center rounded-[16px]"
                    style={{ background: `${theme.primary}24`, color: subtleColor, fontSize: 12 }}
                  >
                    Chart hidden
                  </div>
                )}
              </div>
            </div>

            <div
              ref={quotesRef}
              data-layout-diagnostic-ignore="true"
              className="flex min-h-0 w-[146px] flex-col gap-2 overflow-y-auto scrollbar-hide"
            >
              {quotes.slice(0, 4).map((quote) => {
                const rowPositive = quote.changePercent >= 0;
                return (
                  <div
                    key={quote.symbol}
                    className="rounded-[18px]"
                    style={{
                      background: listSurface,
                      border: `1px solid ${quote.symbol === leadQuote.symbol ? theme.accent : `${theme.primary}30`}`,
                      padding: '10px 12px',
                    }}
                  >
                    <div className="flex items-center justify-between">
                      <div style={{ fontSize: 12, fontWeight: 700, color: headlineColor }}>
                        {quote.symbol}
                      </div>
                      <div
                        style={{
                          fontSize: 11,
                          fontWeight: 700,
                          color: rowPositive ? theme.accent : negativeColor,
                        }}
                      >
                        {formatSignedPercent(quote.changePercent)}
                      </div>
                    </div>
                    {showNames && (
                      <div style={{ fontSize: 10, color: subtleColor, marginTop: 2, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                        {quote.name}
                      </div>
                    )}
                    <div style={{ fontSize: 18, fontWeight: 700, color: headlineColor, marginTop: 4 }}>
                      {formatPrice(quote.price)}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          )}

          <div className="mt-3 flex shrink-0 items-center justify-between gap-2" style={{ fontSize: 11, color: subtleColor }}>
            <span className="min-w-0 truncate">{isDemo ? 'Sample prices' : loading ? 'Refreshing quotes...' : error ? `Refresh failed • ${error}` : 'Live price snapshot'}</span>
            <span className="shrink-0">Updates every {refreshInterval}m</span>
          </div>
        </div>
      </div>
    </DarkContainer>
  );
}

