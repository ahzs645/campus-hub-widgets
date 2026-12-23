// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import StockQuotes from './StockQuotes';
import MacOSStocks from '../../../macos/src/stocks/MacOSStocks';

const theme = { primary: '#1d4ed8', accent: '#f59e0b', background: '#0b1220' };
const provider = { label: 'Data provided by', name: 'Twelve Data', url: 'https://twelvedata.com' };
// Made-up prices in the shape /api/stocks returns.
const apple = { symbol: 'AAPL', name: 'Apple Inc.', price: 342.68, change: 1.14, changePercent: 0.33, currency: 'USD', basis: 'live', asOf: Date.now() };
const royal = { symbol: 'RY.TO', name: 'Royal Bank of Canada', price: 202, change: -2, changePercent: -0.98, currency: 'CAD', basis: 'close', asOf: Date.parse('2026-12-22') };
const chart = [1, 2, 3].map((close) => ({ timestamp: close, close }));
const config = { apiUrl: '/api/stocks', symbols: ['AAPL', 'RY.TO'], chartSymbol: 'RY.TO' };
const answers = (...bodies: unknown[]) => {
  const fetch = vi.fn(async (_url: string) => new Response(JSON.stringify(bodies.length > 1 ? bodies.shift() : bodies[0])));
  vi.stubGlobal('fetch', fetch);
  return fetch;
};

let run = 0;
beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  localStorage.clear();
  // The request cache outlives a test, so each one asks its own route.
  run += 1;
  config.apiUrl = `/api/stocks-${run}`;
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); });

it('shows each price in its own currency, with its time and its credit', async () => {
  answers({ quotes: [apple, royal], chart, missing: [{ symbol: '^GSPC', reason: 'index' }], provider });
  const { container } = render(<StockQuotes config={config} theme={theme} />);
  await waitFor(() => expect(container.textContent).toContain('$202.00CAD'));
  expect(container.textContent).toContain('$342.68USD');
  expect(container.textContent).toMatch(/As of .+ · Canada: Dec 22 close/);
  expect(container.textContent).toContain('Data provided by Twelve Data');
  expect(screen.getByRole('link', { name: 'Twelve Data' }).getAttribute('href')).toBe('https://twelvedata.com');
  expect(container.textContent).toContain('^GSPCIndex not available');
  expect(container.textContent).not.toMatch(/Demo|Sample/);
});

it.each([['Stock Quotes', StockQuotes, { }], ['macOS Stocks', MacOSStocks, { symbols: 'AAPL' }]] as const)('%s says that prices are not included, and shows none', async (_name, Widget, extra) => {
  answers({ quotes: [], chart: [], missing: [], setupNeeded: true, error: 'Stock prices are not included. Add your own price source to show them.', provider });
  const { container } = render(<Widget config={{ ...config, ...extra }} theme={theme} />);
  await waitFor(() => expect(container.textContent).toContain('Stock prices are not included. Add your own price source to show them.'));
  expect(container.textContent).not.toMatch(/\$\d|Demo|Sample/);
});

it.each([['Stock Quotes', StockQuotes, { }], ['macOS Stocks', MacOSStocks, { symbols: 'AAPL' }]] as const)('%s asks again soon while prices are on their way', async (_name, Widget, extra) => {
  vi.useFakeTimers();
  const fetch = answers({ quotes: [], chart: [], pending: true, provider }, { quotes: [apple], chart, pending: false, provider });
  const { container } = render(<Widget config={{ ...config, ...extra }} theme={theme} />);
  await act(() => vi.advanceTimersByTimeAsync(1000));
  expect(container.textContent).toMatch(/Loading/);
  await act(() => vi.advanceTimersByTimeAsync(80_000));
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(container.textContent).toContain('342.68');
  await act(() => vi.advanceTimersByTimeAsync(80_000));
  expect(fetch).toHaveBeenCalledTimes(2);
});

it('says when the last good prices are no longer updating', async () => {
  answers({ quotes: [royal], chart, stale: true, provider });
  const { container } = render(<StockQuotes config={config} theme={theme} />);
  await waitFor(() => expect(container.textContent).toContain('Not updating · Dec 22 close'));
});

it('never draws one company’s chart under another company’s price', async () => {
  const fetch = answers({ quotes: [apple], chart, provider });
  render(<StockQuotes config={{ ...config, symbols: ['AAPL'], chartSymbol: 'NVDA' }} theme={theme} />);
  await waitFor(() => expect(fetch).toHaveBeenCalled());
  expect(new URL(fetch.mock.calls[0][0], 'https://hub.test').searchParams.get('chart')).toBe('AAPL');
});

it('still reads a source that gives neither a currency nor a provider', async () => {
  answers({ quotes: [{ symbol: 'AAPL', name: 'Apple', price: 1234.5, change: 1, changePercent: 0.1 }], chart: [] });
  const { container } = render(<StockQuotes config={{ ...config, symbols: ['AAPL'], chartSymbol: 'AAPL' }} theme={theme} />);
  await waitFor(() => expect(container.textContent).toContain('Live price snapshot'));
  expect(container.textContent).toMatch(/\$1,23[45]/);
});
