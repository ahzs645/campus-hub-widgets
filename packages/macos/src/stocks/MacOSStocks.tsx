'use client';
import { DARK_SURFACE, useFitScale, useWidgetPreview } from '@firstform/campus-hub-widget-sdk';

import { useEffect, useMemo, useState } from 'react';
import { buildCacheKey, fetchJsonWithCache, type WidgetComponentProps } from '@firstform/campus-hub-widget-sdk';
import {
  EmptyState,
} from '../shared/ui';
import { Sparkline } from '@ahzs645/graph-kit/react/Sparkline';

interface StocksConfig {
  apiUrl?: string;
  symbols?: string;
  range?: '1mo' | '3mo' | '6mo' | '1y';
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
  quotes: Quote[];
  chart: ChartPoint[];
  missing?: Array<{ symbol: string }>;
  /** Some prices are still on their way. */
  pending?: boolean;
  /** Who the prices must be credited to. */
  provider?: { label: string; name: string; url: string };
  /** Why there are no prices, in words fit for a screen. */
  error?: string;
}

const SAMPLE_STOCKS: StocksResponse = {
  quotes: [{ symbol: 'DEMO', name: 'Example Company', price: 123.45, change: 2.1, changePercent: 1.73 }],
  chart: [103, 108, 107, 115, 112, 121, 123.45].map((close, i) => ({ timestamp: 1761955200 + i * 86400, close })),
};

const RANGE_OPTIONS = [
  { value: '1mo', label: '1M' },
  { value: '3mo', label: '3M' },
  { value: '6mo', label: '6M' },
  { value: '1y', label: '1Y' },
] as const;

function normalizeSymbols(value?: string) {
  return (value ?? 'AAPL,MSFT,NVDA,GOOG')
    .split(',')
    .map((symbol) => symbol.trim().toUpperCase())
    .filter(Boolean)
    .slice(0, 8);
}

/** Draws at the size of its box, so the line keeps its weight at every tile size. */
function PriceChart({ values }: { values: number[] }) {
  const { containerRef, containerWidth, containerHeight } = useFitScale(320, 120);
  return (
    <div ref={containerRef} className="relative h-full w-full">
      <Sparkline
        values={values}
        width={containerWidth || 320}
        height={containerHeight || 120}
        color="#FFFFFF"
        fill
        strokeWidth={2}
        style={{ position: 'absolute', inset: 0 }}
      />
    </div>
  );
}

export default function MacOSStocks({ config }: WidgetComponentProps) {
  const stocksConfig = (config ?? {}) as StocksConfig;
  const apiUrl = stocksConfig.apiUrl?.trim() || '';
  const isDemo = useWidgetPreview() || !apiUrl;
  const symbols = useMemo(() => normalizeSymbols(stocksConfig.symbols), [stocksConfig.symbols]);
  const [range, setRange] = useState<StocksConfig['range']>(stocksConfig.range ?? '6mo');
  const [selectedSymbol, setSelectedSymbol] = useState(symbols[0] ?? 'AAPL');
  const [live, setData] = useState<StocksResponse | null>(null);
  const data = isDemo ? SAMPLE_STOCKS : live;
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setSelectedSymbol((current) => (symbols.includes(current) ? current : symbols[0] ?? 'AAPL'));
  }, [symbols]);

  useEffect(() => {
    setData(null);
    setError(null);
    if (isDemo) return;
    let cancelled = false;
    let retryTimer = 0;

    const run = async (retry = false) => {
      try {
        const query = new URLSearchParams({
          symbols: symbols.join(','),
          chart: selectedSymbol,
          range: range ?? '6mo',
        });
        const { data: next } = await fetchJsonWithCache<StocksResponse>(
          `${apiUrl}${apiUrl.includes('?') ? '&' : '?'}${query.toString()}`,
          {
            cacheKey: buildCacheKey(
              retry ? 'macos-stocks-retry' : 'macos-stocks',
              `${apiUrl}:${symbols.join(',')}:${selectedSymbol}:${range}`,
            ),
            ttlMs: retry ? 40_000 : 5 * 60 * 1000,
          },
        );

        if (!Array.isArray(next?.quotes) || !Array.isArray(next?.chart)) throw new Error('The selected source does not contain stock quotes and chart data');
        if (next.pending && !cancelled) {
          window.clearTimeout(retryTimer);
          retryTimer = window.setTimeout(() => void run(true), 80_000);
        }
        if (!next.quotes.length) {
          if (next.pending) return;
          throw new Error(next.error ?? 'Market data unavailable');
        }
        if (!cancelled) {
          setData(next);
          setError(null);
        }
      } catch (nextError) {
        if (!cancelled) {
          setError(nextError instanceof Error ? nextError.message : 'Market data unavailable');
          setData(null);
        }
      }
    };

    if (symbols.length > 0) {
      void run();
    }

    const refresh = window.setInterval(() => void run(), 5 * 60 * 1000);
    return () => {
      cancelled = true;
      window.clearTimeout(retryTimer);
      window.clearInterval(refresh);
    };
  }, [apiUrl, isDemo, range, selectedSymbol, symbols]);

  if (!symbols.length) {
    return (
      <div
        className="flex h-full min-h-0 items-center justify-center rounded-[20px]"
        style={{
          ...DARK_SURFACE,
          background: 'linear-gradient(180deg, #1B3A5C 0%, #0F2844 40%, #0A1E36 100%)',
          boxShadow:
            '0 8px 24px rgba(0,0,0,0.28), inset 0 1px 0 rgba(255,255,255,0.14)',
        }}
      >
        <EmptyState
          title="Add some symbols"
          description="Enter comma-separated tickers in the widget settings."
        />
      </div>
    );
  }

  return (
    <div
      className="relative flex h-full w-full min-h-0 flex-col overflow-hidden rounded-[20px]"
      style={{
        ...DARK_SURFACE,
        fontFamily: '"Helvetica Neue", Helvetica, Arial, sans-serif',
        background: 'linear-gradient(180deg, #1B3A5C 0%, #0F2844 40%, #0A1E36 100%)',
        boxShadow:
          '0 8px 24px rgba(0,0,0,0.28), inset 0 1px 0 rgba(255,255,255,0.14)',
      }}
    >
      {error ? (
        <div className="flex h-full min-h-0 items-center justify-center px-4 text-center text-[12px] text-white/80">
          {error}
        </div>
      ) : (
        <>
          <div className="shrink-0 px-1 pt-1.5">
            {(data?.quotes ?? []).map((quote, index) => {
              const isFirst = index === 0;
              const isSelected = selectedSymbol === quote.symbol;
              return (
                <button
                  key={quote.symbol}
                  type="button"
                  className="flex w-full items-center px-2 text-left transition-colors"
                  style={{
                    height: isFirst ? 32 : 28,
                    background: isSelected ? 'rgba(255,255,255,0.08)' : 'transparent',
                    borderRadius: isSelected ? 6 : 0,
                    borderBottom:
                      !isSelected && index < (data?.quotes.length ?? 0) - 1
                        ? '1px solid rgba(255,255,255,0.06)'
                        : '1px solid transparent',
                  }}
                  onPointerDown={(event) => event.stopPropagation()}
                  onClick={() => setSelectedSymbol(quote.symbol)}
                >
                  <span
                    className="font-bold"
                    style={{
                      fontSize: isFirst ? 15 : 14,
                      color: 'rgba(255,255,255,0.9)',
                      width: 58,
                      letterSpacing: '0.02em',
                    }}
                  >
                    {quote.symbol.startsWith('^') ? quote.symbol.slice(1) : quote.symbol}
                  </span>
                  <span
                    className="flex-1 text-right font-medium"
                    style={{
                      fontSize: isFirst ? 15 : 14,
                      color: 'rgba(255,255,255,0.85)',
                      letterSpacing: '-0.01em',
                    }}
                  >
                    {quote.price.toFixed(2)}
                  </span>
                  <span
                    className="font-bold text-right"
                    style={{
                      fontSize: isFirst ? 13 : 12,
                      width: 56,
                      marginLeft: 6,
                      padding: '1px 5px',
                      borderRadius: 3,
                      color: '#FFF',
                      background:
                        quote.change >= 0
                          ? 'linear-gradient(180deg, #2F822F 0%, #256B25 100%)'
                          : 'linear-gradient(180deg, #CC3939 0%, #B52F2F 100%)',
                    }}
                  >
                    {quote.change >= 0 ? '+' : ''}
                    {quote.change.toFixed(2)}
                  </span>
                </button>
              );
            })}
          </div>

          <div className="flex min-h-0 flex-1 flex-col justify-end px-2 pt-1.5 pb-1.5">
            <div className="mb-1 flex items-center justify-center gap-1">
              {RANGE_OPTIONS.map((option) => (
                <button
                  key={option.value}
                  type="button"
                  onPointerDown={(event) => event.stopPropagation()}
                  onClick={() => setRange(option.value)}
                  style={{
                    fontSize: 11,
                    fontWeight: range === option.value ? 700 : 400,
                    color: range === option.value ? '#FFF' : 'rgba(255,255,255,0.75)',
                    background:
                      range === option.value ? 'rgba(255,255,255,0.15)' : 'transparent',
                    borderRadius: 9999,
                    padding: '2px 8px',
                    border: 'none',
                    cursor: 'pointer',
                    letterSpacing: '0.02em',
                  }}
                >
                  {option.label}
                </button>
              ))}
            </div>

            <div className="flex min-h-0 flex-1 items-end justify-center">
              {data && data.chart.length > 1 ? (
                <PriceChart values={data.chart.map((point) => point.close)} />
              ) : data ? (
                <div className="flex h-28 items-center justify-center text-sm text-white/75">
                  History unavailable
                </div>
              ) : (
                <div className="flex h-28 items-center justify-center text-sm text-white/75">
                  Loading chart…
                </div>
              )}
            </div>

            <div
              className="mt-1 text-center"
              style={{
                fontSize: 10,
                color: 'rgba(255,255,255,0.75)',
                letterSpacing: '0.02em',
              }}
            >
              {isDemo ? (
                <span className="rounded-full bg-white/10 px-2 py-0.5 text-white/80">Demo</span>
              ) : (
                <>
                  {data?.missing?.length ? `No price for ${data.missing.map(({ symbol }) => symbol).join(', ')} · ` : ''}
                  {data?.provider ? (
                    <>
                      {data.provider.label}{' '}
                      {data.provider.url.startsWith('https://')
                        ? <a href={data.provider.url} target="_blank" rel="noreferrer" style={{ color: 'inherit' }}>{data.provider.name}</a>
                        : data.provider.name}
                    </>
                  ) : 'Delayed'}
                </>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
}

