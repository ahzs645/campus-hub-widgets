'use client';
import { useWidgetPreview } from '@firstform/campus-hub-widget-sdk';
import { useState, useEffect, useCallback } from 'react';
import { WidgetComponentProps, useLoopingAutoScroll } from '@firstform/campus-hub-widget-sdk';
import { AppIcon, ThemedContainer } from '@firstform/campus-hub-widget-sdk';
import { buildCacheKey, buildProxyUrl, fetchTextWithCache } from '@firstform/campus-hub-widget-sdk';
import { parseICal } from '@firstform/campus-hub-widget-sdk';
import { SourceUnavailable, layerOn, tintOn } from '@firstform/campus-hub-widgets-shared';

interface CalendarEvent {
  title: string;
  start: Date;
  end: Date;
  location?: string;
  allDay: boolean;
}

interface CalendarConfig {
  calendarUrl?: string;
  sourceFormat?: 'ical' | 'google-public';
  maxEvents?: number;
  refreshInterval?: number;
  showLocation?: boolean;
  daysAhead?: number;
  title?: string;
  useCorsProxy?: boolean;
  galleryDemo?: boolean;
}

const DEMO_EVENTS: CalendarEvent[] = [
  { title: 'Team Standup', start: new Date(new Date().setHours(9, 0)), end: new Date(new Date().setHours(9, 30)), location: 'Meeting Room A', allDay: false },
  { title: 'Workshop: Digital Signage 101', start: new Date(new Date().setHours(10, 0)), end: new Date(new Date().setHours(11, 30)), location: 'Training Lab', allDay: false },
  { title: 'Lunch & Learn', start: new Date(new Date().setHours(12, 0)), end: new Date(new Date().setHours(13, 0)), location: 'Cafeteria', allDay: false },
  { title: 'Q2 Planning', start: new Date(new Date().setHours(14, 0)), end: new Date(new Date().setHours(16, 0)), location: 'Board Room', allDay: false },
  { title: 'Holiday - Campus Closed', start: new Date(Date.now() + 86400000 * 2), end: new Date(Date.now() + 86400000 * 2), allDay: true, location: undefined },
];

function formatTime(date: Date): string {
  return date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

function formatDateHeader(date: Date): string {
  const today = new Date();
  const tomorrow = new Date(today);
  tomorrow.setDate(tomorrow.getDate() + 1);

  if (date.toDateString() === today.toDateString()) return 'Today';
  if (date.toDateString() === tomorrow.toDateString()) return 'Tomorrow';
  return date.toLocaleDateString([], { weekday: 'long', month: 'short', day: 'numeric' });
}

function eventProgress(event: CalendarEvent): number | null {
  if (event.allDay) return null;
  const now = Date.now();
  if (now < event.start.getTime()) return null;
  if (now > event.end.getTime()) return 1;
  return (now - event.start.getTime()) / (event.end.getTime() - event.start.getTime());
}

/**
 * Convert a Google Calendar public URL to an iCal export URL.
 * Input: https://calendar.google.com/calendar/u/0?cid=BASE64_ID
 * or: a plain calendar ID like abc@group.calendar.google.com
 */
function resolveCalendarUrl(url: string, format: string): string {
  if (format === 'google-public') {
    // If it's already an ics URL, use as-is
    if (url.includes('/ical/') || url.endsWith('.ics')) return url;

    // Extract calendar ID from Google Calendar URL
    try {
      const u = new URL(url);
      const src = u.searchParams.get('src');
      if (src) return `https://calendar.google.com/calendar/ical/${encodeURIComponent(src)}/public/basic.ics`;
      const cid = u.searchParams.get('cid');
      if (cid) {
        // cid is base64-encoded calendar ID
        const calId = atob(cid);
        return `https://calendar.google.com/calendar/ical/${encodeURIComponent(calId)}/public/basic.ics`;
      }
    } catch {
      // Not a URL — treat as a calendar ID directly
    }

    // Treat as plain calendar ID
    if (url.includes('@')) {
      return `https://calendar.google.com/calendar/ical/${encodeURIComponent(url)}/public/basic.ics`;
    }
  }

  return url;
}

export default function CalendarWidget({ config, theme }: WidgetComponentProps) {
  const c = config as CalendarConfig | undefined;
  const calendarUrl = c?.calendarUrl?.trim() || '';
  const sourceFormat = c?.sourceFormat ?? 'ical';
  const maxEvents = c?.maxEvents ?? 10;
  const refreshInterval = c?.refreshInterval ?? 15;
  const showLocation = c?.showLocation ?? true;
  const daysAhead = c?.daysAhead ?? 7;
  const customTitle = c?.title?.trim() || '';
  const useCorsProxy = c?.useCorsProxy ?? true;
  const galleryDemo = useWidgetPreview() || (c?.galleryDemo ?? false);

  const isDemo = !calendarUrl || galleryDemo;

  // Last-good live events, keyed by the source they came from, so a config
  // change never shows another source's events (or demo events) while refetching.
  const [live, setLive] = useState<{ key: string; events: CalendarEvent[] } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const fetchEvents = useCallback(async () => {
    if (isDemo) {
      setError(null);
      return;
    }
    try {
      setError(null);
      const resolvedUrl = resolveCalendarUrl(calendarUrl, sourceFormat);
      const fetchUrl = useCorsProxy ? buildProxyUrl(resolvedUrl) : resolvedUrl;

      const { text } = await fetchTextWithCache(fetchUrl, {
        cacheKey: buildCacheKey('calendar', calendarUrl),
        ttlMs: refreshInterval * 60 * 1000,
      });

      const parsed = parseICal(text);

      const now = new Date();
      const futureDate = new Date(now);
      futureDate.setDate(futureDate.getDate() + daysAhead);

      const mapped: CalendarEvent[] = parsed
        .filter((e) => e.start && e.start >= now && e.start <= futureDate)
        .map((e) => ({
          title: e.summary,
          start: e.start!,
          end: e.end ?? e.start!,
          location: e.location,
          allDay: e.startRaw?.trim().length === 8,
        }))
        .sort((a, b) => a.start.getTime() - b.start.getTime())
        .slice(0, maxEvents);

      setLive({ key: calendarUrl, events: mapped });
      setError(null);
    } catch (err) {
      console.warn('Failed to load calendar:', err);
      // Keep any last-good live events; never substitute demo events for a
      // configured source. The error is surfaced in the UI.
      setError(err instanceof Error ? err.message : 'Failed to load calendar');
    }
  }, [calendarUrl, isDemo, sourceFormat, refreshInterval, daysAhead, maxEvents, useCorsProxy]);

  useEffect(() => {
    fetchEvents();
    const interval = setInterval(fetchEvents, refreshInterval * 60 * 1000);
    return () => clearInterval(interval);
  }, [fetchEvents, refreshInterval]);

  // Tick for progress bars
  const [, setTick] = useState(0);
  useEffect(() => {
    const interval = setInterval(() => setTick((t) => t + 1), 60000);
    return () => clearInterval(interval);
  }, []);

  // demo → sample events (badged); live → last-good events from this source;
  // unavailable → the configured source failed with nothing good to show.
  const events: CalendarEvent[] | null = isDemo
    ? DEMO_EVENTS
    : live?.key === calendarUrl ? live.events : null;
  const isUnavailable = !isDemo && events === null && error !== null;
  const isLoading = !isDemo && events === null && error === null;

  // Group by date
  const grouped = new Map<string, CalendarEvent[]>();
  for (const event of events ?? []) {
    const key = event.start.toDateString();
    if (!grouped.has(key)) grouped.set(key, []);
    grouped.get(key)!.push(event);
  }
  const eventsRef = useLoopingAutoScroll<HTMLDivElement>([
    events,
    showLocation,
    customTitle,
  ]);

  const surface = layerOn(theme, theme.primary, '10');
  const accent = tintOn(surface, theme.accent);

  return (
    <ThemedContainer
      theme={theme}
      color="primary"
      opacity="10"
      className="flex min-h-0"
    >
      <div className="flex h-full min-h-0 w-full flex-col">
        {/* Header */}
        <div className="flex items-center gap-3 px-5 py-4 shrink-0" style={{ borderBottom: `1px solid ${theme.accent}20` }}>
          <span style={{ color: accent }}><AppIcon name="calendarRange" className="w-5 h-5" /></span>
          <span className="text-lg font-semibold text-white truncate">{customTitle || 'Calendar'}</span>
          {isDemo && (
            <span className="text-xs px-2 py-0.5 rounded-full bg-white/10 text-white/70 ml-auto">Demo</span>
          )}
        </div>

        {/* Refresh failed but last-good events are still shown */}
        {error && events && events.length > 0 && (
          <div className="px-5 py-3 text-sm shrink-0 truncate" style={{ color: tintOn(surface, '#f87171') }}>{error}</div>
        )}

        {/* Events */}
        <div
          ref={eventsRef}
          data-layout-diagnostic-ignore="true"
          className="flex-1 overflow-y-auto overscroll-none px-5 py-3 scrollbar-hide"
          style={{ maskImage: 'linear-gradient(to bottom, black calc(100% - 18px), transparent)' }}
        >
          {isUnavailable ? (
            <SourceUnavailable label="Calendar" detail={error} />
          ) : isLoading ? (
            <div className="flex h-full items-center justify-center text-center text-sm font-medium text-white/80">
              Loading events…
            </div>
          ) : events && events.length === 0 ? (
            <div className="flex h-full items-center justify-center text-center text-sm font-medium text-white/80">
              No events available
            </div>
          ) : Array.from(grouped.entries()).map(([dateKey, dayEvents]) => (
            <div key={dateKey} className="mb-4">
              <div className="text-xs font-semibold uppercase tracking-wider mb-2" style={{ color: accent }}>
                {formatDateHeader(dayEvents[0].start)}
              </div>
              {dayEvents.map((event, i) => {
                const progress = eventProgress(event);
                const isPast = progress === 1;
                const isActive = progress !== null && progress < 1;

                return (
                  <div
                    key={`${event.title}-${i}`}
                    className="mb-2 rounded-lg px-3 py-2.5 relative overflow-hidden"
                    style={{
                      backgroundColor: isActive ? `${theme.accent}20` : `${theme.accent}08`,
                      opacity: isPast ? 0.8 : 1,
                    }}
                  >
                    {isActive && (
                      <div
                        className="absolute top-0 left-0 h-full opacity-10"
                        style={{ width: `${(progress ?? 0) * 100}%`, backgroundColor: theme.accent }}
                      />
                    )}
                    <div className="relative z-10">
                      <div className="flex items-center gap-2">
                        {isActive && (
                          <div className="w-2 h-2 rounded-full shrink-0 animate-pulse" style={{ backgroundColor: theme.accent }} />
                        )}
                        <span className="text-sm font-medium text-white leading-snug">{event.title}</span>
                      </div>
                      <div className="flex items-center gap-3 mt-1 text-xs text-white/85">
                        {event.allDay ? <span>All day</span> : <span>{formatTime(event.start)} – {formatTime(event.end)}</span>}
                        {showLocation && event.location && <span className="truncate">{event.location}</span>}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          ))}
        </div>
      </div>
    </ThemedContainer>
  );
}

