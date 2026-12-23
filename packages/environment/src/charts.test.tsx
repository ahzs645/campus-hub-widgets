import { cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ComponentType } from 'react';
import type { WidgetComponentProps } from '@firstform/campus-hub-widget-sdk';
import AuroraForecast from './aurora-forecast/AuroraForecast';
import GroundwaterLevel from './groundwater-level/GroundwaterLevel';
import CryptoTracker from '../../info/src/crypto-tracker/CryptoTracker';
import StockQuotes from '../../info/src/stock-quotes/StockQuotes';
import MacOSStocks from '../../macos/src/stocks/MacOSStocks';

const theme = { primary: '#035642', accent: '#B79527', background: '#022b21' };
beforeEach(() =>
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  ),
);
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
const draw = (Widget: ComponentType<WidgetComponentProps>) =>
  render(<Widget config={{ galleryDemo: true, displayMode: 'history' }} theme={theme} />).container;

it('shows observed and forecast Kp on a labelled scale, with nothing to focus', () => {
  const el = draw(AuroraForecast);
  expect(el.querySelectorAll('[data-graphkit="bar"]')).toHaveLength(12);
  const fills = [...el.querySelectorAll('[data-series="kp"] [fill]')].map((bar) => bar.getAttribute('fill'));
  expect(fills.slice(0, 4).every((fill) => fill!.length === 7)).toBe(true);
  expect(fills.slice(4).every((fill) => fill!.length === 9)).toBe(true);
  expect([...el.querySelectorAll('[data-axis-tick="left"]')].map((t) => t.textContent)).toEqual(['0', '3']);
  expect(el.querySelector('[tabindex]')).toBeNull();
});
it.each([
  ['groundwater', GroundwaterLevel],
  ['crypto', CryptoTracker],
  ['stock quotes', StockQuotes],
  ['macOS stocks', MacOSStocks],
])('draws the %s sample with the shared sparkline', (_, Widget) => {
  const el = draw(Widget);
  const line = el.querySelector('[data-graphkit="sparkline"] [data-graphkit="line"]');
  expect(line?.getAttribute('d')).toMatch(/^M/);
  expect(el.innerHTML).not.toMatch(/NaN|Infinity/);
});
