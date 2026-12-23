'use client';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { DarkContainer, buildCacheKey, fetchJsonWithCache, mixColors, type WidgetComponentProps, useFitScale, useLoopingAutoScroll, useWidgetPreview } from '@firstform/campus-hub-widget-sdk';
import { SourceUnavailable, inkOn, layerOn, tintOn } from '@firstform/campus-hub-widgets-shared';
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
  /** Absent from sources that do not say; those are shown in dollars. */
  currency?: string;
  /** `close` is the last closing price, not one from today's trading. */
  basis?: 'live' | 'close';
  asOf?: number;
}

type MissingReason = 'index' | 'plan' | 'unknown' | 'unavailable';

interface ChartPoint {
  timestamp: number;
  close: number;
}

interface StocksResponse {
  quotes?: Quote[];
  chart?: ChartPoint[];
  missing?: Array<{ symbol: string; reason: MissingReason }>;
  /** Some prices are still on their way. */
  pending?: boolean;
  /** The last good prices, after a failed refresh. */
  stale?: boolean;
  /** Who the prices must be credited to. */
  provider?: { label: string; name: string; url: string };
  setupNeeded?: boolean;
  error?: string;
}

const MISSING: Record<MissingReason, string> = {
  index: 'Index not available',
  plan: 'Not in the price plan',
  unknown: 'Symbol not found',
  unavailable: 'No price right now',
};

/** The host allows a limited number of price requests a minute. */
const RETRY_MS = 80_000;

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

function formatPrice(value: number, currency = 'USD'): string {
  const digits = value >= 1000 ? 0 : 2;
  try {
    return new Intl.NumberFormat('en-US', {
      style: 'currency', currency, currencyDisplay: 'narrowSymbol',
      minimumFractionDigits: digits, maximumFractionDigits: digits,
    }).format(value);
  } catch {
    // Not a currency code, such as the GBp of London prices.
    return value.toFixed(digits);
  }
}

/** When the prices are from. Closing prices are named apart, because they do not move all day. */
function priceTime(quotes: Quote[]): string {
  const oldest = (basis: Quote['basis']) =>
    Math.min(...quotes.filter((quote) => quote.basis === basis && quote.asOf).map((quote) => quote.asOf!));
  const parts: string[] = [];
  const live = oldest('live');
  const close = oldest('close');
  if (Number.isFinite(live)) {
    const date = new Date(live);
    const today = date.toDateString() === new Date().toDateString();
    parts.push(`As of ${date.toLocaleString('en-US', { ...(today ? {} : { month: 'short', day: 'numeric' }), hour: 'numeric', minute: '2-digit' })}`);
  }
  if (Number.isFinite(close)) {
    const day = new Date(close).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
    parts.push(parts.length ? `Canada: ${day} close` : `${day} close`);
  }
  return parts.join(' · ');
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
  // The chart sits under the lead price, so it must belong to one of the quotes.
  const savedChart = stockConfig?.chartSymbol?.trim().toUpperCase();
  const chartSymbol =
    (savedChart && symbols.includes(savedChart) ? savedChart : symbols[0]) ||
    DEMO_QUOTES[0].symbol;
  const requestKey = `${apiUrl}|${symbolsKey}|${chartSymbol}|${range}`;

  // Last-good live data keyed by the request it came from, so a config
  // change never shows another request's prices while refetching.
  const [live, setLive] = useState<(StocksResponse & { key: string; quotes: Quote[]; chart: ChartPoint[] }) | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [setupNeeded, setSetupNeeded] = useState(false);
  const [loading, setLoading] = useState(!isDemo);

  /** Resolves true when it is worth asking again before the next refresh. */
  const fetchStocks = useCallback(async (retry = false): Promise<boolean> => {
    // The host's own route shares its answers; other sources keep the refresh interval.
    const ownRoute = apiUrl.startsWith('/');
    if (isDemo) {
      setError(null);
      setLoading(false);
      return false;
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
      // A retry has its own cache entry: the first one still holds the unfinished answer.
      const { data, stale } = await fetchJsonWithCache<StocksResponse>(url, {
        cacheKey: buildCacheKey(retry ? 'stock-quotes-retry' : 'stock-quotes', url),
        ttlMs: retry ? RETRY_MS / 2 : refreshInterval * 60 * 1000,
      });

      setSetupNeeded(Boolean(data.setupNeeded));
      if (data.setupNeeded) {
        setLive(null);
        setError(data.error ?? 'Stock prices are not included. Add your own price source to show them.');
        return false;
      }
      if (!data.quotes || data.quotes.length === 0) {
        if (data.pending) return true;
        throw new Error(data.error ?? 'No quote data returned');
      }

      setLive({
        ...data,
        stale: data.stale || stale,
        key: requestKey,
        quotes: data.quotes,
        chart: data.chart && data.chart.length > 1 ? data.chart : [],
      });
      setError(null);
      return Boolean(data.pending);
    } catch (fetchError) {
      // Keep last-good quotes; never substitute sample prices.
      setError(fetchError instanceof Error ? fetchError.message : 'Unable to load quotes');
      return ownRoute;
    } finally {
      setLoading(false);
    }
  }, [apiUrl, chartSymbol, isDemo, range, refreshInterval, requestKey, symbolsKey]);

  useEffect(() => {
    let stopped = false;
    let retryTimer = 0;
    const run = async (retry: boolean) => {
      const again = await fetchStocks(retry);
      if (stopped || !again) return;
      window.clearTimeout(retryTimer);
      retryTimer = window.setTimeout(() => void run(true), RETRY_MS);
    };
    void run(false);
    const interval = window.setInterval(() => void run(false), refreshInterval * 60 * 1000);
    return () => {
      stopped = true;
      window.clearTimeout(retryTimer);
      window.clearInterval(interval);
    };
  }, [fetchStocks, refreshInterval]);

  const current = !isDemo && live?.key === requestKey ? live : null;
  const quotes: Quote[] = isDemo ? DEMO_QUOTES : current?.quotes ?? [];
  const chart = useMemo<ChartPoint[]>(
    () => (isDemo ? buildDemoChart() : current?.chart ?? []),
    [isDemo, current],
  );
  const isUnavailable = !isDemo && current === null && error !== null;
  const missing = current?.missing ?? [];
  const provider = current?.provider;
  const asOf = priceTime(quotes);
  const cannotRefresh = current?.stale || Boolean(current && error);
  const isLoading = !isDemo && current === null && error === null;

  const leadQuote = useMemo<Quote>(
    () =>
      quotes.find((quote) => quote.symbol === chartSymbol) ??
      quotes[0] ?? { symbol: chartSymbol, name: '', price: 0, change: 0, changePercent: 0 },
    [chartSymbol, quotes],
  );
  const quotesRef = useLoopingAutoScroll<HTMLDivElement>([
    quotes,
    missing.length,
    showChange,
    showNames,
  ]);

  const positive = leadQuote.changePercent >= 0;
  // Text sits on the page and on cards of up to this much primary; it must read on both.
  const surface = layerOn(theme, theme.primary, '40');
  const headlineColor = inkOn(theme.background, 0.96);
  const mutedColor = inkOn(theme.background, 0.72);
  const accentColor = tintOn(surface, theme.accent);
  const surfaceColor = `${theme.primary}2a`;
  const listSurface = `${theme.primary}22`;
  const negativeColor = tintOn(surface, mixColors('#ff5a5a', theme.background, 0.88));
  const trendColor = positive ? accentColor : negativeColor;
  const trendFill = `${trendColor}26`;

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
                color: accentColor,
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

          {isUnavailable && setupNeeded ? (
            <div role="status" className="flex min-h-0 flex-1 items-center justify-center px-6 text-center" style={{ fontSize: 15, fontWeight: 600, color: headlineColor }}>
              {error}
            </div>
          ) : isUnavailable ? (
            <div className="min-h-0 flex-1">
              <SourceUnavailable label="Stock quotes" detail={error} />
            </div>
          ) : isLoading ? (
            <div className="flex min-h-0 flex-1 items-center justify-center" style={{ fontSize: 12, color: mutedColor }}>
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
                    <div style={{ fontSize: 12, color: mutedColor, marginTop: 2 }}>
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
                {formatPrice(leadQuote.price, leadQuote.currency)}
                {leadQuote.currency && (
                  <span style={{ fontSize: 13, fontWeight: 700, letterSpacing: 0, color: mutedColor, marginLeft: 6 }}>{leadQuote.currency}</span>
                )}
              </div>

              <div className="mt-3 min-h-0 flex-1 overflow-hidden">
                {showChart ? (
                  <PriceChart values={chart.map((point) => point.close)} color={trendColor} fill={trendFill} />
                ) : (
                  <div
                    className="flex h-full items-center justify-center rounded-[16px]"
                    style={{ background: `${theme.primary}24`, color: mutedColor, fontSize: 12 }}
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
              {quotes.map((quote) => {
                const rowPositive = quote.changePercent >= 0;
                return (
                  <div
                    key={quote.symbol}
                    className="shrink-0 rounded-[18px]"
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
                          color: rowPositive ? accentColor : negativeColor,
                        }}
                      >
                        {formatSignedPercent(quote.changePercent)}
                      </div>
                    </div>
                    {showNames && (
                      <div style={{ fontSize: 10, color: mutedColor, marginTop: 2, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                        {quote.name}
                      </div>
                    )}
                    <div style={{ fontSize: 18, fontWeight: 700, color: headlineColor, marginTop: 4 }}>
                      {formatPrice(quote.price, quote.currency)}
                      {quote.currency && (
                        <span style={{ fontSize: 10, color: mutedColor, marginLeft: 4 }}>{quote.currency}</span>
                      )}
                    </div>
                  </div>
                );
              })}
              {missing.map(({ symbol, reason }) => (
                <div
                  key={symbol}
                  className="shrink-0 rounded-[18px]"
                  style={{ border: `1px solid ${theme.primary}30`, padding: '10px 12px' }}
                >
                  <div style={{ fontSize: 12, fontWeight: 700, color: headlineColor }}>{symbol}</div>
                  <div style={{ fontSize: 10, color: mutedColor, marginTop: 2 }}>{MISSING[reason] ?? MISSING.unavailable}</div>
                </div>
              ))}
            </div>
          </div>

          )}

          <div className="mt-3 flex shrink-0 items-center justify-between gap-2" style={{ fontSize: 11, color: mutedColor }}>
            {provider ? (
              <>
                <span className="shrink-0">
                  {provider.label}{' '}
                  {provider.url.startsWith('https://')
                    ? <a href={provider.url} target="_blank" rel="noreferrer" style={{ color: 'inherit' }}>{provider.name}</a>
                    : provider.name}
                </span>
                <span className="min-w-0 truncate">{cannotRefresh ? 'Not updating · ' : ''}{asOf}</span>
              </>
            ) : (
              <>
                <span className="min-w-0 truncate">{isDemo ? 'Sample prices' : isUnavailable ? '' : loading ? 'Refreshing quotes...' : error ? `Refresh failed • ${error}` : 'Live price snapshot'}</span>
                {!setupNeeded && <span className="shrink-0">Updates every {refreshInterval}m</span>}
              </>
            )}
          </div>
        </div>
      </div>
    </DarkContainer>
  );
}

