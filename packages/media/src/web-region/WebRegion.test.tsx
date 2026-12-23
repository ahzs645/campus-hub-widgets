import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { WidgetComponentProps } from '@firstform/campus-hub-widget-sdk';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import WebRegion from './WebRegion';
import WebRegionOptions, { clampRegion, regionFromCorners, resizeRegion } from './WebRegionOptions';

const url = 'https://example.edu/charts';
const theme = {} as WidgetComponentProps['theme'];

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(600);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(300);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const frames = () => [...document.querySelectorAll('iframe')];

describe('Web Region', () => {
  it('opens the page at the chosen size and shows only the area', () => {
    render(
      <WebRegion
        theme={theme}
        config={{ url, pageW: 900, pageH: 1450, regionX: 20, regionY: 900, regionW: 600, regionH: 600, fit: 'contain' }}
      />,
    );
    expect(frames()[0].style.width).toBe('900px');
    expect(frames()[0].style.height).toBe('1450px');
    expect(frames()[0].style.transform).toBe('scale(0.5) translate(-20px, -900px)');
    // The rest of the page is cut off, also where the area leaves bars.
    const shown = screen.getByTestId('web-region-window');
    expect([shown.style.width, shown.style.height]).toEqual(['300px', '300px']);
    expect(shown.className).toContain('overflow-hidden');
  });

  it('keeps a saved region from before pages had a size', () => {
    render(<WebRegion theme={theme} config={{ url, regionW: 640, regionH: 320 }} />);
    expect(frames()[0].style.width).toBe('1280px');
    expect(frames()[0].style.height).toBe('800px');
  });

  it('refreshes behind the page on screen, and keeps it while the site is down', async () => {
    vi.useFakeTimers();
    const fetch = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue({});
    vi.stubGlobal('fetch', fetch);
    render(<WebRegion theme={theme} config={{ url, refreshInterval: 60 }} />);
    const first = frames()[0];

    await act(() => vi.advanceTimersByTimeAsync(60_000));
    expect(frames()).toEqual([first]);

    await act(() => vi.advanceTimersByTimeAsync(60_000));
    expect(frames()).toHaveLength(2);
    expect(frames()[0]).toBe(first);
    const second = frames()[1];
    expect(second.src).toContain('_ts=');
    fireEvent.load(second);
    expect(frames()).toEqual([second]);
  });
});

describe('choosing an area', () => {
  it('stays on the page', () => {
    expect(clampRegion({ x: 900, y: -5, w: 400, h: 5000 }, 1000, 800)).toEqual({ x: 600, y: 0, w: 400, h: 800 });
    expect(regionFromCorners(500, 400, 100, 900, 1000, 800)).toEqual({ x: 100, y: 400, w: 400, h: 400 });
  });

  it('keeps the opposite corner still while one is dragged', () => {
    const from = { x: 100, y: 100, w: 400, h: 200 };
    expect(resizeRegion(from, 'nw', 50, 50, false, 1000, 800)).toEqual({ x: 150, y: 150, w: 350, h: 150 });
    expect(resizeRegion(from, 'nw', 900, 900, false, 1000, 800)).toEqual({ x: 480, y: 280, w: 20, h: 20 });
    expect(resizeRegion(from, 'se', 5000, 0, true, 1000, 800)).toEqual({ x: 100, y: 100, w: 900, h: 450 });
  });

  const setup = (data = {}) => {
    const onChange = vi.fn();
    render(<WebRegionOptions data={{ url, ...data }} onChange={onChange} />);
    const area = screen.getByRole('group', { name: /Chosen area/ });
    return { onChange, area, overlay: area.parentElement as HTMLElement };
  };

  it('draws an area by dragging across the page', () => {
    // The preview is 600 wide, so a 1200 wide page shows at half size.
    const { onChange, overlay } = setup({ pageW: 1200, pageH: 1600 });
    fireEvent.pointerDown(overlay, { clientX: 50, clientY: 100 });
    fireEvent.pointerMove(overlay, { clientX: 250, clientY: 200 });
    fireEvent.pointerUp(overlay);
    expect(onChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ regionX: 100, regionY: 200, regionW: 400, regionH: 200 }),
    );
  });

  it('takes exact numbers once they are finished', () => {
    const { onChange } = setup({ regionX: 0, regionY: 0, regionW: 500, regionH: 500 });
    const width = screen.getByLabelText('Width');
    fireEvent.change(width, { target: { value: '3' } });
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.change(width, { target: { value: '315' } });
    fireEvent.blur(width);
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ regionW: 315, regionH: 500 }));
  });

  it('moves and resizes with the arrow keys', () => {
    const { onChange, area } = setup({ regionX: 100, regionY: 100, regionW: 300, regionH: 300 });
    fireEvent.keyDown(area, { key: 'ArrowRight' });
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ regionX: 110, regionW: 300 }));
    fireEvent.keyDown(area, { key: 'ArrowDown', shiftKey: true });
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ regionX: 110, regionH: 310 }));
  });

  it('keeps the whole page chosen when the page grows', () => {
    const { onChange } = setup();
    const height = screen.getByLabelText('Page height');
    fireEvent.change(height, { target: { value: '1450' } });
    fireEvent.keyDown(height, { key: 'Enter' });
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ pageH: 1450, regionH: 1450, regionW: 1280 }));
  });
});
