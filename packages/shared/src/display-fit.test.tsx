import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ComponentType } from 'react';
import type { WidgetComponentProps } from '@firstform/campus-hub-widget-sdk';
import Clock from '../../time/src/clock/Clock';
import Confessions from '../../campus/src/confessions/Confessions';
import GroundwaterLevel from '../../environment/src/groundwater-level/GroundwaterLevel';
import groundwaterMeta from '../../environment/src/groundwater-level/meta';
import Kaomoji from '../../fun/src/kaomoji/Kaomoji';
import ISSTracker from '../../info/src/iss-tracker/ISSTracker';
import NewsTicker from '../../info/src/news-ticker/NewsTicker';
import StockQuotes from '../../info/src/stock-quotes/StockQuotes';
import MacOSStocks from '../../macos/src/stocks/MacOSStocks';
import PosterCarousel from '../../media/src/poster-carousel/PosterCarousel';

const dark = { primary: '#035642', accent: '#B79527', background: '#022b21' };
const light = { primary: '#065d67', accent: '#006e61', background: '#e1eaf2' };
let box = { width: 480, height: 270 };

/** jsdom has no layout: give every element the tile's size, and text a width that follows its font size. */
function stub(name: string, get: (this: HTMLElement) => number) {
  const original = Object.getOwnPropertyDescriptor(HTMLElement.prototype, name);
  Object.defineProperty(HTMLElement.prototype, name, { configurable: true, get });
  return () => {
    if (original) Object.defineProperty(HTMLElement.prototype, name, original);
    else delete (HTMLElement.prototype as unknown as Record<string, unknown>)[name];
  };
}
let restore: (() => void)[] = [];
beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  restore = [
    stub('clientWidth', () => box.width),
    stub('clientHeight', () => box.height),
    stub('offsetWidth', function () { return parseFloat(this.style.fontSize || '0') * (this.textContent?.length ?? 0); }),
  ];
});
afterEach(() => {
  cleanup();
  restore.forEach((undo) => undo());
  vi.unstubAllGlobals();
});
const draw = (Widget: ComponentType<WidgetComponentProps>, config: Record<string, unknown> = {}, theme = dark) =>
  render(<Widget config={config} theme={theme} />);

describe('widgets use the tile they are given', () => {
  it('scales the digital clock with its tile', () => {
    const size = (width: number, height: number) => {
      box = { width, height };
      const { container, unmount } = draw(Clock);
      const px = parseFloat(container.querySelector<HTMLElement>('.tabular-nums')!.style.fontSize);
      unmount();
      return px;
    };
    expect(size(1280, 540)).toBeGreaterThan(size(480, 135) * 2);
  });

  it('lays stock quotes out over the full width of a wide tile', () => {
    box = { width: 640, height: 320 };
    const { container } = draw(StockQuotes);
    const layout = container.querySelector<HTMLElement>('[style*="scale("]')!;
    expect(layout.style.width).toBe('640px');
    expect(layout.style.height).toBe('320px');
    expect(container.querySelector('[data-graphkit="sparkline"]')).toHaveProperty('viewBox.baseVal.width', 640);
  });

  it('draws the macOS stock chart at the size of its box', () => {
    box = { width: 900, height: 500 };
    const { container } = draw(MacOSStocks);
    expect(container.querySelector('[data-graphkit="sparkline"]')).toHaveProperty('viewBox.baseVal.width', 900);
    expect(screen.getByText('+2.10')).toBeTruthy();
    expect(screen.getByText('Demo').className).not.toContain('absolute');
  });

  it('sizes a kaomoji from its measured width', () => {
    box = { width: 480, height: 270 };
    const { container } = draw(Kaomoji);
    const face = container.querySelector('span')!;
    // Five glyphs, each as wide as the font size in this layout.
    expect(parseFloat(face.parentElement!.style.fontSize) * 5).toBeLessThanOrEqual(480);
    expect(face.style.fontSize).toBe('');
  });

  it('leaves a confession at the largest size that fits, not the last one tried', async () => {
    box = { width: 600, height: 200 };
    // The text overflows above 25.33px.
    restore.push(stub('scrollHeight', function () { return parseFloat(this.style.fontSize || '0') > 25.33 ? 999 : 10; }));
    restore.push(stub('scrollWidth', () => 10));
    const { container } = draw(Confessions);
    await waitFor(() => expect(container.querySelector('p')).toBeTruthy());
    const size = parseFloat(container.querySelector('p')!.style.fontSize);
    expect(size).toBeLessThanOrEqual(25.33);
    expect(size).toBeGreaterThan(24.5);
  });
});

describe('groundwater level', () => {
  it('shows the history unless the current level is asked for', () => {
    expect(groundwaterMeta.manifest.defaultProps?.displayMode).toBe('history');
    const { container } = draw(GroundwaterLevel);
    expect(container.querySelector('[data-graphkit="sparkline"]')).toBeTruthy();
    expect(container.querySelector('[data-level-bar]')).toBeNull();
  });
  it('places an explicit current level between the recent low and high', () => {
    const { container } = draw(GroundwaterLevel, { displayMode: 'current' });
    expect(container.querySelector('[data-graphkit="sparkline"]')).toBeNull();
    const width = parseFloat(container.querySelector<HTMLElement>('[data-level-bar]')!.style.width);
    expect(width).toBeGreaterThan(50);
    expect(width).toBeLessThan(75);
  });
  it('draws no bar when there is no history to compare with', async () => {
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const latest = decodeURIComponent(String(input)).includes('pageSize=1&');
      return new Response(JSON.stringify({ Data: latest ? [{ TimeStamp: '2026-12-23T00:00:00Z', Value: 35.1 }] : [] }));
    }));
    const { container } = draw(GroundwaterLevel, {
      apiUrl: 'https://wells.example/no-history?dataset=7', datasetId: '7', locationId: 'OW7', useCorsProxy: false,
    });
    await act(async () => {});
    await waitFor(() => expect(screen.getByText('35.100')).toBeTruthy());
    expect(container.querySelector('[data-level-bar]')).toBeNull();
    expect(container.querySelector('[data-graphkit="sparkline"]')).toBeNull();
  });
});

describe('theme contrast', () => {
  it('replaces ticker text the theme would hide, and keeps text it would not', () => {
    const label = (theme: typeof dark) => {
      const { unmount } = draw(NewsTicker, { label: 'Notice' }, theme);
      const color = screen.getByText('Notice').style.color;
      unmount();
      return color;
    };
    expect(label(light)).toBe('rgb(255, 255, 255)');
    expect(label(dark)).toBe('rgb(183, 149, 39)');
  });
  it('writes the ISS speed in a colour that shows on the background', async () => {
    draw(ISSTracker);
    const speed = await screen.findByText(/km\/h/);
    expect(speed.style.color).toMatch(/^rgba\(255, 255, 255/);
  });
});

it('accepts manual posters saved with imageUrl', () => {
  const { container } = draw(PosterCarousel, {
    posters: [{ imageUrl: 'https://img.example/a.png', title: 'Open day' }],
  });
  expect(container.querySelector('img')?.getAttribute('src')).toBe('https://img.example/a.png');
});
