'use client';
import { useWidgetPreview } from '@firstform/campus-hub-widget-sdk';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { WidgetComponentProps, PillIndicator, normalizeSourcePayload, resolveSourceAdapter, type ConfessionItem } from '@firstform/campus-hub-widget-sdk';
import { buildCacheKey, buildProxyUrl, fetchJsonWithCache, fetchTextWithCache } from '@firstform/campus-hub-widget-sdk';
import { SourceUnavailable, layerOn, tintOn } from '@firstform/campus-hub-widgets-shared';

interface ConfessionsConfig {
  apiUrl?: string;
  pageUrl?: string;
  sourceAdapter?: string;
  maxItems?: number;
  rotationSeconds?: number;
  cacheTtlSeconds?: number;
  batchRefreshMinutes?: number;
  useCorsProxy?: boolean;
  showByline?: boolean;
}

const DEMO_CONFESSIONS: ConfessionItem[] = [
  { id: 'demo-1', text: 'I accidentally walked into the wrong lecture hall and stayed for the entire seminar because I was too embarrassed to leave.', by: 'Anonymous' },
  { id: 'demo-2', text: 'Every time I go to the library I tell myself I\'ll study for hours but end up watching videos after 20 minutes.', by: 'Procrastinator' },
  { id: 'demo-3', text: 'I love the smell of fresh coffee in the commons first thing in the morning. It\'s the only reason I make it to my 8 AM class.', by: 'Coffee Addict' },
  { id: 'demo-4', text: 'I\'ve been using the same study room for three years straight. Pretty sure the staff thinks I live there.', by: 'Room Resident' },
  { id: 'demo-5', text: 'I once submitted an assignment at 11:59 PM and my internet cut out at 11:58. Longest two minutes of my life.', by: 'Close Call' },
];
const MIN_TEXT_SIZE = 14;
const MAX_TEXT_SIZE = 38;
const COMPACT_MIN_TEXT_SIZE = 11;
const COMPACT_MAX_TEXT_SIZE = 30;

const appendCacheBust = (url: string, token: number): string => {
  const separator = url.includes('?') ? '&' : '?';
  return `${url}${separator}_batch=${token}`;
};

export default function Confessions({ config, theme }: WidgetComponentProps) {
  const confConfig = config as ConfessionsConfig | undefined;
  const apiUrl = confConfig?.apiUrl?.trim() || '';
  const pageUrl = confConfig?.pageUrl?.trim() || '';
  const sourceAdapterId = confConfig?.sourceAdapter ?? 'unbc-confessions';
  const maxItems = Math.min(50, Math.max(1, Math.round(confConfig?.maxItems ?? 10)));
  const rotationSeconds = Math.min(120, Math.max(4, Math.round(confConfig?.rotationSeconds ?? 12)));
  const cacheTtlSeconds = Math.min(3600, Math.max(30, Math.round(confConfig?.cacheTtlSeconds ?? 300)));
  const batchRefreshMinutes = Math.min(24 * 60, Math.max(0, Number(confConfig?.batchRefreshMinutes ?? 15)));
  const useCorsProxy = confConfig?.useCorsProxy ?? false;
  const showByline = confConfig?.showByline ?? true;

  const isDemo = useWidgetPreview() || (!apiUrl && !pageUrl);
  const sourceKey = `${apiUrl}|${pageUrl}|${sourceAdapterId}|${maxItems}|${useCorsProxy ? 'proxy' : 'direct'}`;

  // Last-good live confessions, keyed by the source they came from. A
  // configured source starts empty (loading), never with the demo posts.
  const [live, setLive] = useState<{ key: string; items: ConfessionItem[] } | null>(null);
  const [activeIndex, setActiveIndex] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [textSizePx, setTextSizePx] = useState<number>(28);
  const [isCompact, setIsCompact] = useState(false);
  const frameRef = useRef<HTMLDivElement>(null);
  const textViewportRef = useRef<HTMLDivElement>(null);
  const textRef = useRef<HTMLParagraphElement>(null);

  const fetchConfessions = useCallback(async (forceFresh = false) => {
    if (isDemo) {
      setError(null);
      return;
    }

    const ttlMs = cacheTtlSeconds * 1000;
    const cacheBustToken = forceFresh ? Date.now() : null;
    let lastError: unknown = null;
    let fetchedEmpty = false;

    if (apiUrl) {
      try {
        const pageApiUrlBase = useCorsProxy ? buildProxyUrl(apiUrl) : apiUrl;
        const pageApiUrl = cacheBustToken ? appendCacheBust(pageApiUrlBase, cacheBustToken) : pageApiUrlBase;
        const { data } = await fetchJsonWithCache<unknown>(
          pageApiUrl,
          {
            cacheKey: buildCacheKey(
              cacheBustToken ? 'confessions-api-fresh' : 'confessions-api',
              cacheBustToken ? `${apiUrl}:${cacheBustToken}` : apiUrl,
            ),
            ttlMs,
          },
        );

        const normalized = normalizeSourcePayload({
          adapterId: sourceAdapterId,
          url: apiUrl,
          payload: data,
          options: { maxItems },
        });
        const parsed = (normalized?.data ?? []) as ConfessionItem[];

        if (parsed.length > 0) {
          setLive({ key: sourceKey, items: parsed });
          setActiveIndex(0);
          setError(null);
          return;
        }
        fetchedEmpty = true;
      } catch (err) {
        lastError = err;
        // Fall back to the page HTML below, if configured.
      }
    }

    if (pageUrl) {
      try {
        const pageHtmlUrlBase = useCorsProxy ? buildProxyUrl(pageUrl) : pageUrl;
        const pageHtmlUrl = cacheBustToken ? appendCacheBust(pageHtmlUrlBase, cacheBustToken) : pageHtmlUrlBase;
        const { text } = await fetchTextWithCache(pageHtmlUrl, {
          cacheKey: buildCacheKey(
            cacheBustToken ? 'confessions-page-fresh' : 'confessions-page',
            cacheBustToken ? `${pageUrl}:${cacheBustToken}` : pageUrl,
          ),
          ttlMs,
        });
        const normalized = normalizeSourcePayload({
          adapterId: sourceAdapterId,
          url: pageUrl,
          rawText: text,
          options: { maxItems },
        });
        const parsed = (normalized?.data ?? []) as ConfessionItem[];
        setLive({ key: sourceKey, items: parsed });
        setActiveIndex(0);
        setError(null);
        return;
      } catch (err) {
        lastError = err;
      }
    }

    if (fetchedEmpty && !lastError) {
      // The source answered but has nothing to show right now.
      setLive({ key: sourceKey, items: [] });
      setError(null);
      return;
    }

    // Keep any last-good live confessions; never substitute the demo posts.
    console.warn('Failed to load confessions:', lastError);
    setError(lastError instanceof Error ? lastError.message : 'Failed to load confessions');
  }, [apiUrl, pageUrl, isDemo, maxItems, cacheTtlSeconds, sourceAdapterId, sourceKey, useCorsProxy]);

  // demo → sample posts (badged); live → last-good posts from this source;
  // unavailable → the configured source failed with nothing good to show.
  const liveItems = !isDemo && live?.key === sourceKey ? live.items : null;
  const items: ConfessionItem[] = isDemo ? DEMO_CONFESSIONS : liveItems ?? [];
  const isUnavailable = !isDemo && liveItems === null && error !== null;
  const isLoading = !isDemo && liveItems === null && error === null;

  useEffect(() => {
    fetchConfessions(false);
    if (batchRefreshMinutes <= 0) return;
    const interval = setInterval(() => {
      fetchConfessions(true);
    }, batchRefreshMinutes * 60 * 1000);
    return () => clearInterval(interval);
  }, [fetchConfessions, batchRefreshMinutes]);

  useEffect(() => {
    setActiveIndex(0);
  }, [items.length]);

  useEffect(() => {
    if (items.length <= 1) return;
    const interval = setInterval(
      () => setActiveIndex((prev) => (prev + 1) % items.length),
      rotationSeconds * 1000,
    );
    return () => clearInterval(interval);
  }, [items.length, rotationSeconds]);

  const current = useMemo(
    () => (items.length > 0 ? items[activeIndex % items.length] : null),
    [items, activeIndex],
  );

  useLayoutEffect(() => {
    const frame = frameRef.current;
    if (!frame) return;

    const updateCompact = () => {
      const width = frame.clientWidth;
      const height = frame.clientHeight;
      const ratio = height > 0 ? width / height : 1;
      setIsCompact(ratio >= 1.35 && height <= 290);
    };

    updateCompact();
    const observer = new ResizeObserver(updateCompact);
    observer.observe(frame);
    return () => observer.disconnect();
  }, []);

  useLayoutEffect(() => {
    const viewport = textViewportRef.current;
    const paragraph = textRef.current;
    if (!viewport || !paragraph || !current?.text) return;

    const fitText = () => {
      if (!viewport || !paragraph) return;

      const fits = (sizePx: number): boolean => {
        paragraph.style.fontSize = `${sizePx}px`;
        paragraph.style.lineHeight = isCompact ? '1.3' : '1.35';
        return (
          paragraph.scrollHeight <= viewport.clientHeight + 1 &&
          paragraph.scrollWidth <= viewport.clientWidth + 1
        );
      };

      let low = isCompact ? COMPACT_MIN_TEXT_SIZE : MIN_TEXT_SIZE;
      let high = isCompact ? COMPACT_MAX_TEXT_SIZE : MAX_TEXT_SIZE;

      if (!fits(low)) {
        setTextSizePx(low);
        return;
      }

      while (high - low > 0.5) {
        const mid = (low + high) / 2;
        if (fits(mid)) {
          low = mid;
        } else {
          high = mid;
        }
      }

      // The search leaves the last size it tried on the element, and React only
      // rewrites the style when the state changes, so put the chosen size back.
      const next = Math.floor(low * 10) / 10;
      paragraph.style.fontSize = `${next}px`;
      setTextSizePx(next);
    };

    fitText();
    const observer = new ResizeObserver(fitText);
    observer.observe(viewport);
    return () => observer.disconnect();
  }, [current?.id, current?.text, isCompact]);

  if (isLoading) {
    return (
      <div className="h-full w-full flex items-center justify-center p-6" style={{ backgroundColor: `${theme.primary}20` }}>
        <div className="text-center">
          <div className="text-white/80 text-lg font-semibold">Loading confessions...</div>
          <div className="text-white/70 text-sm mt-1">Fetching from WordPress REST content</div>
        </div>
      </div>
    );
  }

  if (isUnavailable) {
    return (
      <div className="h-full w-full" style={{ backgroundColor: `${theme.primary}22` }}>
        <SourceUnavailable label="Confessions" detail={error} />
      </div>
    );
  }

  const surface = layerOn(theme, theme.primary, '2a');
  const accent = tintOn(surface, theme.accent);

  return (
    <div className={`relative h-full w-full overflow-hidden ${isCompact ? 'p-3' : 'p-6'}`}>
      <div
        ref={frameRef}
        className="h-full w-full rounded-2xl border flex flex-col"
        style={{
          borderColor: `${theme.accent}66`,
          backgroundColor: `${theme.primary}2a`,
        }}
      >
        <div
          className={`${isCompact ? 'px-4 py-2' : 'px-5 py-3'} border-b`}
          style={{ borderColor: `${theme.accent}33` }}
        >
          <div className="flex items-center justify-between gap-2">
            <div
              className={`${isCompact ? 'text-xs' : 'text-sm'} font-semibold tracking-wide uppercase`}
              style={{ color: accent }}
            >
              UNBC Confessions
            </div>
            {isDemo && (
              <span className="text-xs px-2 py-0.5 rounded-full bg-white/10 text-white/70">Demo</span>
            )}
            {!isDemo && error && (
              <span className="min-w-0 truncate text-xs" style={{ color: tintOn(surface, '#fca5a5') }} title={error}>Refresh failed</span>
            )}
          </div>
        </div>

        <div className={`flex-1 overflow-hidden flex flex-col ${isCompact ? 'p-4' : 'p-5 md:p-6'}`}>
          {current ? (
            <div ref={textViewportRef} className="flex-1 min-h-0 overflow-hidden">
              <p
                ref={textRef}
                className="text-white font-medium break-words whitespace-pre-wrap"
                style={{ fontSize: `${textSizePx}px`, lineHeight: isCompact ? 1.3 : 1.35 }}
              >
                {current.text}
              </p>
            </div>
          ) : (
            <div className="h-full w-full flex items-center justify-center text-white/80">
              No confessions available
            </div>
          )}
        </div>

        <div className={`${isCompact ? 'px-4 pb-3' : 'px-5 pb-4'} flex items-end justify-between gap-3`}>
          {items.length > 1 && (
            <PillIndicator
              theme={theme}
              count={items.length}
              active={activeIndex}
              onSelect={(index) => setActiveIndex(index)}
              activeWidth={26}
              inactiveWidth={10}
              inactiveColor={`${theme.accent}55`}
              className="min-w-0"
            />
          )}

          <div className="flex items-end gap-3 shrink-0">
            {showByline && current?.by && (
              <div
                className={`${isCompact ? 'text-xl' : 'text-sm md:text-base'} font-semibold leading-none`}
                style={{ color: accent }}
              >
                {current.by}
              </div>
            )}
            <div className="text-xs text-white/80 leading-none">
              {items.length > 0 ? `${activeIndex + 1} / ${items.length}` : '0 / 0'}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

