'use client';
import { createDemoImage, DemoBadge } from '@firstform/campus-hub-widgets-shared';
import { useWidgetPreview } from '@firstform/campus-hub-widget-sdk';
import { useEffect, useState, type CSSProperties } from 'react';
import { buildProxyUrl, useFitScale, type WidgetComponentProps } from '@firstform/campus-hub-widget-sdk';
import { VIEWPORT_H, VIEWPORT_W } from './meta';
export { VIEWPORT_H, VIEWPORT_W };

export interface WebRegionConfig {
  url?: string;
  refreshInterval?: number;
  /** The browser window the page is laid out in. */
  pageW?: number;
  pageH?: number;
  regionX?: number;
  regionY?: number;
  regionW?: number;
  regionH?: number;
  fit?: 'cover' | 'contain';
  useCorsProxy?: boolean;
}

const APP_ROUTE_PREFIX_PATTERN =
  /(\/display(?:\/|$)|\/screen(?:\/|$)|\/login(?:\/|$)|\/logout(?:\/|$)|\/configs(?:\/|$)|\/tvs(?:\/|$)|\/groups(?:\/|$)|\/playlists(?:\/|$)|\/schedules(?:\/|$)|\/auth(?:\/|$)|\/api(?:\/|$))/;

export function resolveEmbedUrl(value: string) {
  if (typeof window === 'undefined' || !value) return value;
  try {
    return new URL(value).toString();
  } catch {
    const pathname = window.location.pathname;
    const routeMatch = pathname.match(APP_ROUTE_PREFIX_PATTERN);
    const mountPrefix = routeMatch
      ? pathname.slice(0, routeMatch.index)
      : pathname.endsWith('/')
        ? pathname.replace(/\/$/, '')
        : pathname.slice(0, pathname.lastIndexOf('/'));
    const normalizedPrefix =
      mountPrefix && mountPrefix !== '/' ? mountPrefix.replace(/\/$/, '') : '';
    const baseUrl = `${window.location.origin}${normalizedPrefix}/`;
    const normalizedValue =
      normalizedPrefix && value.startsWith('/') && !value.startsWith(`${normalizedPrefix}/`)
        ? value.slice(1)
        : value;
    return new URL(normalizedValue, baseUrl).toString();
  }
}

export function resolveWebRegionFrameUrl(value: string, useCorsProxy = false) {
  const resolvedUrl = resolveEmbedUrl(value);
  return useCorsProxy ? buildProxyUrl(resolvedUrl) : resolvedUrl;
}

function withTimestamp(frameUrl: string) {
  try {
    const next = new URL(frameUrl);
    next.searchParams.set('_ts', Date.now().toString());
    return next.toString();
  } catch {
    return `${frameUrl}${frameUrl.includes('?') ? '&' : '?'}_ts=${Date.now()}`;
  }
}

/**
 * One page. A refresh loads it in a second frame behind the one on screen and
 * swaps when it is ready, so the tile is never blank. While the site cannot be
 * reached the page on screen stays.
 */
function Page({ url, refreshInterval, style }: { url: string; refreshInterval: number; style: CSSProperties }) {
  const [frames, setFrames] = useState([url]);

  useEffect(() => {
    if (refreshInterval <= 0) return;
    let stopped = false;
    const interval = setInterval(async () => {
      const next = withTimestamp(url);
      try {
        // The answer cannot be read across sites, only that there was one.
        await fetch(next, { mode: 'no-cors' });
      } catch {
        return;
      }
      if (!stopped) setFrames((shown) => [shown[0], next]);
    }, refreshInterval * 1000);
    return () => {
      stopped = true;
      clearInterval(interval);
    };
  }, [url, refreshInterval]);

  return frames.map((src, index) => (
    <iframe
      key={src}
      src={src}
      title="Web region"
      aria-hidden={index > 0 || undefined}
      sandbox="allow-scripts allow-same-origin allow-forms"
      onLoad={() => setFrames((shown) => (shown[1] === src ? [src] : shown))}
      style={{ ...style, zIndex: index === 0 ? 1 : 0 }}
    />
  ));
}

export default function WebRegion({ config }: WidgetComponentProps) {
  const webConfig = config as WebRegionConfig | undefined;
  const preview = useWidgetPreview();
  const url = preview ? '' : webConfig?.url ?? '';
  const pageW = webConfig?.pageW || VIEWPORT_W;
  const pageH = webConfig?.pageH || VIEWPORT_H;
  const regionX = webConfig?.regionX ?? 0;
  const regionY = webConfig?.regionY ?? 0;
  const regionW = webConfig?.regionW || pageW;
  const regionH = webConfig?.regionH || pageH;
  const fit = webConfig?.fit ?? 'cover';

  const frameUrl = resolveWebRegionFrameUrl(url, webConfig?.useCorsProxy ?? false);
  const { containerRef, containerWidth, containerHeight } = useFitScale(regionW, regionH);

  if (!url) {
    return <div className="relative h-full w-full overflow-hidden rounded-lg"><img src={createDemoImage('Campus noticeboard', 2)} alt="Sample website region" className="h-full w-full object-cover" /><DemoBadge /></div>;
  }

  const across = containerWidth / regionW;
  const down = containerHeight / regionH;
  const scale = (fit === 'cover' ? Math.max(across, down) : Math.min(across, down)) || 1;

  return (
    <div ref={containerRef} className="relative h-full w-full overflow-hidden bg-black">
      <div
        data-testid="web-region-window"
        className="absolute left-1/2 top-1/2 overflow-hidden"
        style={{
          width: regionW * scale,
          height: regionH * scale,
          transform: 'translate(-50%, -50%)',
        }}
      >
        <Page
          key={frameUrl}
          url={frameUrl}
          refreshInterval={webConfig?.refreshInterval ?? 0}
          style={{
            position: 'absolute',
            left: 0,
            top: 0,
            width: pageW,
            height: pageH,
            maxWidth: 'none',
            border: 0,
            transformOrigin: '0 0',
            transform: `scale(${scale}) translate(${-regionX}px, ${-regionY}px)`,
            pointerEvents: 'none',
          }}
        />
      </div>
    </div>
  );
}
