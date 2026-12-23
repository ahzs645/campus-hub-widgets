'use client';
import { useState, useEffect, useRef, useCallback } from 'react';
import { WidgetComponentProps, mixColors, readableText } from '@firstform/campus-hub-widget-sdk';
import { useEventsState, useTransitionSettled, type CalendarEvent } from '@firstform/campus-hub-widget-sdk';
import { SourceUnavailable, layerOn, tintOn } from '@firstform/campus-hub-widgets-shared';
import {
  ThemedCard,
  Badge,
  ProgressBar,
  DotIndicator,
  SectionHeader,
  ScrollableList,
  MarqueeText,
} from '@firstform/campus-hub-widget-sdk';

type Event = CalendarEvent;

type DisplayMode = 'scroll' | 'ticker' | 'paginate';

interface EventsListConfig {
  apiUrl?: string;
  sourceType?: 'json' | 'ical' | 'rss';
  cacheTtlSeconds?: number;
  events?: Event[];
  maxItems?: number;
  title?: string;
  displayMode?: DisplayMode;
  rotationSeconds?: number;
  selectedCategories?: string[];
  useCorsProxy?: boolean;
  galleryPreview?: boolean;
}

const DEFAULT_EVENTS: Event[] = [
  { id: 1, title: 'Club Fair', date: 'Mar 10', time: '11:00 AM', location: 'Student Center' },
  { id: 2, title: 'Guest Lecture: AI Ethics', date: 'Mar 11', time: '2:00 PM', location: 'Hall B' },
  { id: 3, title: 'Open Mic Night', date: 'Mar 12', time: '7:00 PM', location: 'Coffee House' },
  { id: 4, title: 'Study Abroad Info Session', date: 'Mar 13', time: '3:30 PM', location: 'Room 204' },
  { id: 5, title: 'Yoga on the Lawn', date: 'Mar 14', time: '8:00 AM', location: 'West Lawn' },
];

// Approximate heights (px) used to compute how many cards fit.
// card = p-5 (40) + title (~28) + details (~32) + gap (12) ≈ 112px, rounded up
const CARD_HEIGHT = 120;
// padding (24+24) + header+mb (56+20) + progress+dots (4+12+10+16) = ~166px
const CHROME_HEIGHT = 170;

export default function EventsList({ config, theme }: WidgetComponentProps) {
  const eventsConfig = config as EventsListConfig | undefined;
  const apiUrl = eventsConfig?.apiUrl;
  const sourceType = eventsConfig?.sourceType ?? 'json';
  const cacheTtlSeconds = eventsConfig?.cacheTtlSeconds ?? 300;
  const maxItems = eventsConfig?.maxItems ?? 10;
  const title = eventsConfig?.title ?? 'Upcoming Events';
  const displayMode = eventsConfig?.displayMode ?? 'scroll';
  const rotationSeconds = eventsConfig?.rotationSeconds ?? 5;
  const selectedCategories = eventsConfig?.selectedCategories;
  const useCorsProxy = eventsConfig?.useCorsProxy ?? true;
  const galleryPreview = eventsConfig?.galleryPreview ?? false;

  // Events supplied in the config are the user's own data, not samples.
  const manualEvents = eventsConfig?.events && eventsConfig.events.length > 0
    ? eventsConfig.events
    : undefined;

  const {
    events,
    isDemo: usingDefaults,
    loading,
    error,
  } = useEventsState({
    apiUrl,
    sourceType,
    cacheTtlSeconds,
    maxItems,
    pollIntervalMs: 30_000,
    defaultEvents: manualEvents ?? DEFAULT_EVENTS,
    selectedCategories,
    useCorsProxy,
  });
  const isDemo = usingDefaults && !manualEvents;
  const isUnavailable = !!apiUrl && !!error && events.length === 0;
  const refreshFailed = !!apiUrl && !!error && events.length > 0;

  const [currentIndex, setCurrentIndex] = useState(0);
  const [itemsPerPage, setItemsPerPage] = useState(3);
  const containerRef = useRef<HTMLDivElement>(null);
  // Slides animate in from outside the widget (duration-500), so keep the
  // incoming slide out of layout diagnostics until it settles in place.
  const transitionSettled = useTransitionSettled(currentIndex);

  /* ---------- measure container & compute items per page ---------- */

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const measure = () => {
      const h = el.clientHeight;
      const available = h - CHROME_HEIGHT;
      const fits = Math.max(1, Math.floor(available / CARD_HEIGHT));
      setItemsPerPage(fits);
    };

    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  /* ---------- ticker / paginate logic ---------- */

  // Filter out events with blank titles
  const displayEvents = events.filter(e => e.title?.trim()).slice(0, maxItems);
  const totalEvents = displayEvents.length;

  const totalPages = displayMode === 'paginate'
    ? Math.max(1, Math.ceil(totalEvents / itemsPerPage))
    : totalEvents;

  const currentPage = displayMode === 'paginate'
    ? Math.floor(currentIndex / itemsPerPage)
    : currentIndex;

  // Reset index when events change, mode switches, or items-per-page changes
  useEffect(() => {
    setCurrentIndex(0);
  }, [displayMode, totalEvents, itemsPerPage]);

  // Auto-advance for ticker and paginate modes
  const advance = useCallback(() => {
    if (totalEvents === 0) return;
    setCurrentIndex(prev => {
      if (displayMode === 'paginate') {
        const nextPage = Math.floor(prev / itemsPerPage) + 1;
        const nextStart = nextPage * itemsPerPage;
        return nextStart >= totalEvents ? 0 : nextStart;
      }
      return (prev + 1) % totalEvents;
    });
  }, [displayMode, totalEvents, itemsPerPage]);

  useEffect(() => {
    if (displayMode === 'scroll' || totalEvents <= 1) return;
    if (displayMode === 'paginate' && totalPages <= 1) return;

    const interval = setInterval(advance, rotationSeconds * 1000);
    return () => clearInterval(interval);
  }, [displayMode, rotationSeconds, totalEvents, totalPages, advance]);

  /* ---------- shared renderers ---------- */

  const badge = mixColors(theme.accent, layerOn(theme, theme.primary, '50'), 0.125);

  const renderEventCard = (event: Event, index: number, grow = false) => (
    <ThemedCard
      key={event.id ?? index}
      theme={theme}
      accentBarColor={event.color ?? theme.accent}
      className={grow ? 'flex-1 min-h-0 flex flex-col justify-center' : ''}
    >
      <div className={`font-semibold text-white leading-snug line-clamp-2 ${grow ? 'text-2xl' : 'text-xl'}`}>
        {event.title}
      </div>
      <div className={`flex items-center gap-3 mt-2 flex-shrink-0 min-w-0 ${grow ? 'text-lg' : 'text-base'}`}>
        {event.date && (
          <Badge theme={theme} className={grow ? 'text-lg' : 'text-base'} style={{ color: tintOn(badge, theme.accent) }}>
            {event.date}
          </Badge>
        )}
        {event.time && <span className="text-white/70">{event.time}</span>}
        {event.location && (
          <span className="text-white/70 flex items-center gap-1.5 min-w-0 flex-1">
            <svg className={`${grow ? 'w-6 h-6' : 'w-5 h-5'} flex-shrink-0`} fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17.657 16.657L13.414 20.9a1.998 1.998 0 01-2.827 0l-4.244-4.243a8 8 0 1111.314 0z" />
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 11a3 3 0 11-6 0 3 3 0 016 0z" />
            </svg>
            <MarqueeText text={event.location} className="flex-1 min-w-0" />
          </span>
        )}
      </div>
    </ThemedCard>
  );

  const renderDots = (count: number, active: number) => (
    <DotIndicator
      theme={theme}
      count={count}
      active={active}
      onSelect={(i) => setCurrentIndex(displayMode === 'paginate' ? i * itemsPerPage : i)}
      className="mt-4"
    />
  );

  const renderProgressBar = () =>
    displayMode !== 'scroll' && totalEvents > 1 && (displayMode !== 'paginate' || totalPages > 1) ? (
      <ProgressBar theme={theme} durationSeconds={rotationSeconds} className="mt-3" />
    ) : null;

  const renderEmptyState = () => (
    <div className="flex flex-1 items-center justify-center text-center text-lg font-medium text-white/80">
      No events available
    </div>
  );

  /* ---------- render ---------- */

  return (
    <div
      ref={containerRef}
      data-layout-diagnostic-ignore={galleryPreview ? 'true' : undefined}
      className="w-full h-full overflow-hidden flex flex-col min-h-0 p-6"
    >
      {/* Header */}
      <SectionHeader
        theme={theme}
        title={title}
        className="mb-5"
        style={{ color: tintOn(theme.background, theme.accent) }}
        icon={
          <svg className="w-8 h-8" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth={2}
              d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z"
            />
          </svg>
        }
        trailing={
          isDemo || refreshFailed || (displayMode !== 'scroll' && totalEvents > 1) ? (
            <span className="flex items-center gap-2 whitespace-nowrap">
              {isDemo && (
                <span
                  className="px-2.5 py-0.5 rounded-full text-xs font-semibold"
                  style={{ backgroundColor: `${theme.primary}99`, color: readableText(layerOn(theme, theme.primary, '99'), '#ffffff', 4.5) }}
                >
                  Demo
                </span>
              )}
              {refreshFailed && (
                <span className="text-xs font-normal text-white/70" title={error ?? undefined}>
                  Refresh failed
                </span>
              )}
              {displayMode !== 'scroll' && totalEvents > 1 && (
                <span className="text-sm font-normal">
                  {displayMode === 'ticker'
                    ? `${currentIndex + 1} / ${totalEvents}`
                    : `Page ${currentPage + 1} / ${totalPages}`}
                </span>
              )}
            </span>
          ) : undefined
        }
      />

      {isUnavailable && <SourceUnavailable label="Events" detail={error} />}

      {!isUnavailable && loading && totalEvents === 0 && (
        <div className="flex flex-1 items-center justify-center text-center text-lg font-medium text-white/70">
          Loading events…
        </div>
      )}

      {!isUnavailable && !loading && totalEvents === 0 && renderEmptyState()}

      {/* Scroll mode – original scrollable list */}
      {totalEvents > 0 && displayMode === 'scroll' && (
        <ScrollableList>
          {displayEvents.map((event, index) => renderEventCard(event, index))}
        </ScrollableList>
      )}

      {/* Ticker mode – one event at a time, vertical slide */}
      {totalEvents > 0 && displayMode === 'ticker' && (
        <div className="flex-1 flex flex-col min-h-0">
          <div className="flex-1 relative overflow-hidden">
            {displayEvents.map((event, index) => (
              <div
                key={event.id ?? index}
                data-layout-diagnostic-ignore={index === currentIndex && transitionSettled ? undefined : 'true'}
                className="absolute inset-0 flex items-start transition-all duration-500 ease-in-out"
                style={{
                  opacity: index === currentIndex ? 1 : 0,
                  transform: index === currentIndex
                    ? 'translateY(0)'
                    : index < currentIndex
                      ? 'translateY(-100%)'
                      : 'translateY(100%)',
                  pointerEvents: index === currentIndex ? 'auto' : 'none',
                }}
              >
                <div className="w-full">{renderEventCard(event, index)}</div>
              </div>
            ))}
          </div>
          {renderProgressBar()}
          {totalEvents > 1 && renderDots(totalEvents, currentIndex)}
        </div>
      )}

      {/* Paginate mode – chunks slide horizontally, sized to fit */}
      {totalEvents > 0 && displayMode === 'paginate' && (
        <div className="flex-1 flex flex-col min-h-0">
          <div className="flex-1 relative overflow-hidden">
            {Array.from({ length: totalPages }).map((_, pageIdx) => {
              const pageStart = pageIdx * itemsPerPage;
              const pageEvents = displayEvents.slice(pageStart, pageStart + itemsPerPage);
              const isActive = pageIdx === currentPage;
              return (
                <div
                  key={pageIdx}
                  data-layout-diagnostic-ignore={isActive && transitionSettled ? undefined : 'true'}
                  className="absolute inset-0 transition-all duration-500 ease-in-out"
                  style={{
                    opacity: isActive ? 1 : 0,
                    transform: isActive
                      ? 'translateX(0)'
                      : pageIdx < currentPage
                        ? 'translateX(-100%)'
                        : 'translateX(100%)',
                    pointerEvents: isActive ? 'auto' : 'none',
                  }}
                >
                  <div className="h-full flex flex-col gap-3">
                    {pageEvents.map((event, i) => renderEventCard(event, pageStart + i, true))}
                  </div>
                </div>
              );
            })}
          </div>
          {renderProgressBar()}
          {totalPages > 1 && renderDots(totalPages, currentPage)}
        </div>
      )}
    </div>
  );
}
