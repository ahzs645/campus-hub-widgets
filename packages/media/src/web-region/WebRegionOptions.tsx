'use client';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  AppIcon,
  FormInput,
  FormSelect,
  FormSwitch,
  getCorsProxyUrl,
  type WidgetOptionsProps,
} from '@firstform/campus-hub-widget-sdk';
import { VIEWPORT_H, VIEWPORT_W, resolveWebRegionFrameUrl } from './WebRegion';

interface WebRegionData {
  url: string;
  refreshInterval: number;
  pageW: number;
  pageH: number;
  regionX: number;
  regionY: number;
  regionW: number;
  regionH: number;
  fit: 'cover' | 'contain';
  useCorsProxy: boolean;
}

type Handle = 'nw' | 'ne' | 'sw' | 'se';
type Region = { x: number; y: number; w: number; h: number };
type Drag = { kind: 'move' | 'draw' | Handle; startX: number; startY: number; from: Region };

const MIN_REGION = 20;
const MIN_PAGE = 200;
const MAX_PAGE = 6000;

const between = (value: number, low: number, high: number) =>
  Math.min(Math.max(Math.round(value) || 0, low), high);

/** The nearest region that lies on the page. */
export function clampRegion({ x, y, w, h }: Region, pageW: number, pageH: number): Region {
  const width = between(w, MIN_REGION, pageW);
  const height = between(h, MIN_REGION, pageH);
  return {
    x: between(x, 0, pageW - width),
    y: between(y, 0, pageH - height),
    w: width,
    h: height,
  };
}

/** The region between two corners, whichever way it was drawn. */
export function regionFromCorners(x1: number, y1: number, x2: number, y2: number, pageW: number, pageH: number) {
  const left = between(Math.min(x1, x2), 0, pageW);
  const top = between(Math.min(y1, y2), 0, pageH);
  const right = between(Math.max(x1, x2), 0, pageW);
  const bottom = between(Math.max(y1, y2), 0, pageH);
  return clampRegion({ x: left, y: top, w: right - left, h: bottom - top }, pageW, pageH);
}

/** The region after one corner moved by dx, dy. The opposite corner stays. */
export function resizeRegion(from: Region, handle: Handle, dx: number, dy: number, keepShape: boolean, pageW: number, pageH: number) {
  const west = handle.includes('w');
  const north = handle.includes('n');
  const roomW = west ? from.x + from.w : pageW - from.x;
  const roomH = north ? from.y + from.h : pageH - from.y;
  let w = between(from.w + (west ? -dx : dx), MIN_REGION, roomW);
  let h = between(from.h + (north ? -dy : dy), MIN_REGION, roomH);
  if (keepShape) {
    const grow = Math.min(Math.max(w / from.w, h / from.h), roomW / from.w, roomH / from.h);
    w = Math.round(from.w * grow);
    h = Math.round(from.h * grow);
  }
  return {
    x: west ? from.x + from.w - w : from.x,
    y: north ? from.y + from.h - h : from.y,
    w,
    h,
  };
}

/** A number that takes effect when it is finished, not at each digit typed. */
function PixelField({ label, value, min, max, onCommit }: {
  label: string;
  value: number;
  min: number;
  max: number;
  onCommit: (value: number) => void;
}) {
  const [draft, setDraft] = useState<number | null>(null);
  const commit = () => {
    if (draft !== null && draft !== value) onCommit(draft);
    setDraft(null);
  };
  return (
    <FormInput
      label={label}
      aria-label={label}
      name={label}
      type="number"
      inputMode="numeric"
      value={draft ?? value}
      min={min}
      max={max}
      onChange={(_, next) => setDraft(Number(next))}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') commit();
      }}
    />
  );
}

const readData = (data: WidgetOptionsProps['data']): WebRegionData => {
  const pageW = (data?.pageW as number) || VIEWPORT_W;
  const pageH = (data?.pageH as number) || VIEWPORT_H;
  return {
    url: (data?.url as string) ?? '',
    refreshInterval: (data?.refreshInterval as number) ?? 0,
    pageW,
    pageH,
    regionX: (data?.regionX as number) ?? 0,
    regionY: (data?.regionY as number) ?? 0,
    regionW: (data?.regionW as number) || pageW,
    regionH: (data?.regionH as number) || pageH,
    fit: (data?.fit as 'cover' | 'contain') ?? 'cover',
    useCorsProxy: (data?.useCorsProxy as boolean) ?? false,
  };
};

export default function WebRegionOptions({ data, onChange }: WidgetOptionsProps) {
  const [state, setState] = useState<WebRegionData>(() => readData(data));
  const [committedUrl, setCommittedUrl] = useState(state.url);
  const [lockAspect, setLockAspect] = useState(false);

  const previewWrapRef = useRef<HTMLDivElement>(null);
  const [previewScale, setPreviewScale] = useState(0);
  const dragRef = useRef<Drag | null>(null);
  const { pageW, pageH } = state;
  const region: Region = { x: state.regionX, y: state.regionY, w: state.regionW, h: state.regionH };

  useEffect(() => {
    if (data) setState(readData(data));
  }, [data]);

  useLayoutEffect(() => {
    const el = previewWrapRef.current;
    if (!el) return;
    const update = () => {
      const w = el.clientWidth;
      if (w > 0) setPreviewScale(w / pageW);
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [pageW]);

  const update = (patch: Partial<WebRegionData>) => {
    const next = { ...state, ...patch };
    setState(next);
    onChange({ ...data, ...next });
  };

  const handleField = (name: string, value: string | number | boolean) => {
    update({ [name]: value } as Partial<WebRegionData>);
  };

  const setRegion = (next: Region) =>
    update({ regionX: next.x, regionY: next.y, regionW: next.w, regionH: next.h });

  const setRegionField = (name: keyof Region) => (value: number) =>
    setRegion(clampRegion({ ...region, [name]: value }, pageW, pageH));

  // A region that was the whole page stays the whole page.
  const setPageField = (name: 'pageW' | 'pageH') => (value: number) => {
    const size = between(value, MIN_PAGE, MAX_PAGE);
    const nextW = name === 'pageW' ? size : pageW;
    const nextH = name === 'pageH' ? size : pageH;
    const whole = region.w === pageW && region.h === pageH;
    const next = whole
      ? { x: 0, y: 0, w: nextW, h: nextH }
      : clampRegion(region, nextW, nextH);
    update({ pageW: nextW, pageH: nextH, regionX: next.x, regionY: next.y, regionW: next.w, regionH: next.h });
  };

  const commitUrl = () => setCommittedUrl(state.url);

  const resetRegion = () => setRegion({ x: 0, y: 0, w: pageW, h: pageH });

  const pagePoint = (e: React.PointerEvent) => {
    const box = previewWrapRef.current?.getBoundingClientRect();
    const scale = previewScale || 1;
    return { x: (e.clientX - (box?.left ?? 0)) / scale, y: (e.clientY - (box?.top ?? 0)) / scale };
  };

  const onOverlayPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement;
    const handle = target.dataset.handle as Handle | undefined;
    const whole = region.w === pageW && region.h === pageH;
    // Nothing can be moved while the whole page is chosen, so a drag there draws.
    const move = !whole && !!target.closest('[data-region="selection"]');
    const { x, y } = pagePoint(e);

    e.preventDefault();
    e.stopPropagation();
    e.currentTarget.setPointerCapture?.(e.pointerId);
    dragRef.current = { kind: handle ?? (move ? 'move' : 'draw'), startX: x, startY: y, from: region };
  };

  const onOverlayPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag) return;
    const { x, y } = pagePoint(e);
    const dx = x - drag.startX;
    const dy = y - drag.startY;

    if (drag.kind === 'move') {
      setRegion(clampRegion({ ...drag.from, x: drag.from.x + dx, y: drag.from.y + dy }, pageW, pageH));
    } else if (drag.kind === 'draw') {
      // A click is not a new region.
      if (Math.abs(dx) < MIN_REGION && Math.abs(dy) < MIN_REGION) return;
      setRegion(regionFromCorners(drag.startX, drag.startY, x, y, pageW, pageH));
    } else {
      setRegion(resizeRegion(drag.from, drag.kind, dx, dy, lockAspect, pageW, pageH));
    }
  };

  const onOverlayPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    e.currentTarget.releasePointerCapture?.(e.pointerId);
    dragRef.current = null;
  };

  const onSelectionKeyDown = (e: React.KeyboardEvent) => {
    const steps: Record<string, [number, number]> = {
      ArrowLeft: [-10, 0],
      ArrowRight: [10, 0],
      ArrowUp: [0, -10],
      ArrowDown: [0, 10],
    };
    const step = steps[e.key];
    if (!step) return;
    e.preventDefault();
    const [dx, dy] = step;
    setRegion(
      e.shiftKey
        ? resizeRegion(region, 'se', dx, dy, false, pageW, pageH)
        : clampRegion({ ...region, x: region.x + dx, y: region.y + dy }, pageW, pageH),
    );
  };

  const iframeSrc = committedUrl
    ? resolveWebRegionFrameUrl(committedUrl, state.useCorsProxy)
    : '';
  const hasCorsProxy = !!getCorsProxyUrl();

  return (
    <div className="space-y-6">
      <div className="space-y-4">
        <h3 className="font-semibold text-[var(--ui-text)]">Web Region Settings</h3>

        <div className="flex gap-2 items-end">
          <div className="flex-1">
            <FormInput
              label="URL"
              name="url"
              type="url"
              value={state.url}
              placeholder="https://example.com"
              onChange={handleField}
            />
          </div>
          <button
            type="button"
            onClick={commitUrl}
            className="px-4 py-2 rounded-lg text-sm font-medium bg-[var(--ui-input-bg)] text-[var(--ui-text)] border border-[var(--ui-input-border)] hover:opacity-90"
          >
            Load
          </button>
        </div>

        <FormInput
          label="Refresh Interval (seconds)"
          name="refreshInterval"
          type="number"
          value={state.refreshInterval}
          min={0}
          max={3600}
          onChange={handleField}
        />

        <div className="space-y-2">
          <FormSwitch
            label="Use CORS Proxy"
            name="useCorsProxy"
            checked={state.useCorsProxy}
            onChange={handleField}
          />
          <p className="text-xs text-[var(--ui-text-muted)]">
            Loads the page through the system proxy when direct iframe embedding is blocked.
            The target domain must be allowed by the proxy.
          </p>
          {state.useCorsProxy && !hasCorsProxy && (
            <p className="text-xs text-[var(--color-accent)]">
              No system CORS proxy is configured, so this will use the direct URL.
            </p>
          )}
        </div>

        <FormSelect
          label="Fit"
          name="fit"
          value={state.fit}
          options={[
            { value: 'cover', label: 'Fill the tile (may cut the edges)' },
            { value: 'contain', label: 'Show all of the area (may leave bars)' },
          ]}
          onChange={(name, value) =>
            update({ [name]: value as 'cover' | 'contain' } as Partial<WebRegionData>)
          }
        />
      </div>

      <div className="space-y-3">
        <h4 className="font-semibold text-[var(--ui-text)]">Page size</h4>
        <p className="text-xs text-[var(--ui-text-muted)]">
          In pixels. Make it taller to reach further down the page. Set it before the area, because
          many pages change their layout with the width.
        </p>
        <div className="grid grid-cols-2 gap-3">
          <PixelField label="Page width" value={pageW} min={MIN_PAGE} max={MAX_PAGE} onCommit={setPageField('pageW')} />
          <PixelField label="Page height" value={pageH} min={MIN_PAGE} max={MAX_PAGE} onCommit={setPageField('pageH')} />
        </div>
      </div>

      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <h4 className="font-semibold text-[var(--ui-text)]">Part of the page to show</h4>
          <div className="flex items-center gap-3">
            <label className="flex items-center gap-2 text-xs text-[var(--ui-text-muted)] cursor-pointer">
              <input
                type="checkbox"
                checked={lockAspect}
                onChange={(e) => setLockAspect(e.target.checked)}
              />
              Keep shape
            </label>
            <button
              type="button"
              onClick={resetRegion}
              className="text-xs px-2 py-1 rounded bg-[var(--ui-input-bg)] text-[var(--ui-text)] border border-[var(--ui-input-border)]"
            >
              Whole page
            </button>
          </div>
        </div>

        <p className="text-xs text-[var(--ui-text-muted)]">
          Drag across the page to choose an area. Drag the area to move it, or a corner to resize it.
        </p>

        <div
          ref={previewWrapRef}
          className="relative w-full rounded-lg overflow-hidden bg-[var(--ui-item-bg)] border border-[var(--ui-item-border)] select-none"
          style={{ aspectRatio: `${pageW} / ${pageH}` }}
        >
          {iframeSrc ? (
            <iframe
              src={iframeSrc}
              title="Web region preview"
              sandbox="allow-scripts allow-same-origin allow-forms"
              style={{
                position: 'absolute',
                top: 0,
                left: 0,
                width: pageW,
                height: pageH,
                maxWidth: 'none',
                border: 0,
                transformOrigin: '0 0',
                transform: `scale(${previewScale || 0.0001})`,
                pointerEvents: 'none',
              }}
            />
          ) : (
            <div className="absolute inset-0 flex items-center justify-center text-[var(--ui-text-muted)]">
              <div className="text-center">
                <AppIcon name="globe" className="w-9 h-9 mx-auto opacity-50" />
                <div className="text-xs mt-2">Enter a URL and click Load to preview</div>
              </div>
            </div>
          )}

          <div
            className="absolute inset-0 touch-none cursor-crosshair"
            onPointerDown={onOverlayPointerDown}
            onPointerMove={onOverlayPointerMove}
            onPointerUp={onOverlayPointerUp}
            onPointerCancel={onOverlayPointerUp}
          >
            <div
              data-region="selection"
              role="group"
              aria-label="Chosen area. Arrow keys move it, Shift and arrow keys resize it."
              tabIndex={0}
              onKeyDown={onSelectionKeyDown}
              className="absolute cursor-move"
              style={{
                left: `${(state.regionX / pageW) * 100}%`,
                top: `${(state.regionY / pageH) * 100}%`,
                width: `${(state.regionW / pageW) * 100}%`,
                height: `${(state.regionH / pageH) * 100}%`,
                boxShadow: '0 0 0 9999px rgba(0,0,0,0.45)',
                outline: '2px solid #10b981',
              }}
            >
              {(['nw', 'ne', 'sw', 'se'] as const).map((h) => (
                <div
                  key={h}
                  data-handle={h}
                  className="absolute w-4 h-4 bg-white border-2 border-emerald-500 rounded-sm after:absolute after:-inset-2.5 after:content-['']"
                  style={{
                    left: h.includes('w') ? -8 : undefined,
                    right: h.includes('e') ? -8 : undefined,
                    top: h.includes('n') ? -8 : undefined,
                    bottom: h.includes('s') ? -8 : undefined,
                    cursor: `${h}-resize`,
                  }}
                />
              ))}
            </div>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <PixelField label="Left" value={state.regionX} min={0} max={pageW} onCommit={setRegionField('x')} />
          <PixelField label="Top" value={state.regionY} min={0} max={pageH} onCommit={setRegionField('y')} />
          <PixelField label="Width" value={state.regionW} min={MIN_REGION} max={pageW} onCommit={setRegionField('w')} />
          <PixelField label="Height" value={state.regionH} min={MIN_REGION} max={pageH} onCommit={setRegionField('h')} />
        </div>
      </div>

      <div className="bg-[var(--ui-accent-soft)] border border-[var(--ui-accent-strong)] rounded-lg p-4">
        <div className="flex gap-2">
          <AppIcon name="warning" className="w-4 h-4 mt-0.5 flex-shrink-0" />
          <div className="text-sm text-[var(--color-accent)]">
            <strong>Note:</strong> Many sites block iframe embedding (X-Frame-Options / CSP).
            If the preview is blank, enable the CORS proxy option.
          </div>
        </div>
      </div>
    </div>
  );
}

