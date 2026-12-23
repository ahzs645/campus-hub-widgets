'use client';
import { useWidgetPreview, mixColors, themeTone } from '@firstform/campus-hub-widget-sdk';
import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { WidgetComponentProps, CAFETERIA_DAY_NAMES, hasCafeteriaMenuContent, loadCafeteriaSource, resolveSourceAdapter, type CafeteriaMealSection, type CafeteriaMenuItem, type CafeteriaMenuStatus, type ParsedCafeteriaMenu } from '@firstform/campus-hub-widget-sdk';
import { getCorsProxyUrl } from '@firstform/campus-hub-widget-sdk';
import { AppIcon } from '@firstform/campus-hub-widget-sdk';
import { SourceUnavailable, layerOn, tintOn } from '@firstform/campus-hub-widgets-shared';

/* ------------------------------------------------------------------ */
/*  Types                                                              */
/* ------------------------------------------------------------------ */

type MealPeriod = 'breakfast' | 'lunch' | 'dinner';
type ServicePeriod = MealPeriod | 'closed';

interface ServiceWindows {
  breakfastStart: string;
  breakfastEnd: string;
  lunchStart: string;
  lunchEnd: string;
  dinnerStart: string;
  dinnerEnd: string;
}

interface CafeteriaConfig {
  menuUrl?: string;
  sourceAdapter?: string;
  danaLocations?: string;    // comma-separated Dana Hospitality loc IDs e.g. "48784"
  refreshInterval?: number;  // minutes
  weekdayBreakfastStart?: string; // HH:MM
  weekdayBreakfastEnd?: string;   // HH:MM
  weekdayLunchStart?: string;     // HH:MM
  weekdayLunchEnd?: string;       // HH:MM
  weekdayDinnerStart?: string;    // HH:MM
  weekdayDinnerEnd?: string;      // HH:MM
  weekendBreakfastStart?: string; // HH:MM
  weekendBreakfastEnd?: string;   // HH:MM
  weekendLunchStart?: string;     // HH:MM
  weekendLunchEnd?: string;       // HH:MM
  weekendDinnerStart?: string;    // HH:MM
  weekendDinnerEnd?: string;      // HH:MM

  useCorsProxy?: boolean;

  // Backwards compatibility with older widget configs
  breakfastEnd?: string;     // HH:MM
  lunchEnd?: string;         // HH:MM
  dinnerEnd?: string;        // HH:MM
}

/* ------------------------------------------------------------------ */
/*  Time helpers                                                       */
/* ------------------------------------------------------------------ */

const timeToMinutes = (hhmm: string): number => {
  const [h, m] = hhmm.split(':').map(Number);
  return (h ?? 0) * 60 + (m ?? 0);
};

const DEFAULT_WEEKDAY_WINDOWS: ServiceWindows = {
  breakfastStart: '07:00',
  breakfastEnd: '10:45',
  lunchStart: '11:00',
  lunchEnd: '15:45',
  dinnerStart: '16:00',
  dinnerEnd: '23:00',
};

const DEFAULT_WEEKEND_WINDOWS: ServiceWindows = {
  breakfastStart: '08:00',
  breakfastEnd: '10:45',
  lunchStart: '11:00',
  lunchEnd: '15:45',
  dinnerStart: '16:00',
  dinnerEnd: '22:00',
};

const readTimeValue = (value: string | undefined, fallback: string): string => {
  const trimmed = value?.trim();
  return trimmed && /^\d{1,2}:\d{2}$/.test(trimmed) ? trimmed : fallback;
};

const getServiceWindows = (config: CafeteriaConfig, date = new Date()): ServiceWindows => {
  const isWeekend = date.getDay() === 0 || date.getDay() === 6;
  const defaults = isWeekend ? DEFAULT_WEEKEND_WINDOWS : DEFAULT_WEEKDAY_WINDOWS;

  if (isWeekend) {
    return {
      breakfastStart: readTimeValue(config.weekendBreakfastStart, defaults.breakfastStart),
      breakfastEnd: readTimeValue(config.weekendBreakfastEnd, defaults.breakfastEnd),
      lunchStart: readTimeValue(config.weekendLunchStart, defaults.lunchStart),
      lunchEnd: readTimeValue(config.weekendLunchEnd, defaults.lunchEnd),
      dinnerStart: readTimeValue(config.weekendDinnerStart, defaults.dinnerStart),
      dinnerEnd: readTimeValue(config.weekendDinnerEnd, defaults.dinnerEnd),
    };
  }

  return {
    breakfastStart: readTimeValue(config.weekdayBreakfastStart, defaults.breakfastStart),
    breakfastEnd: readTimeValue(config.weekdayBreakfastEnd, defaults.breakfastEnd),
    lunchStart: readTimeValue(config.weekdayLunchStart, defaults.lunchStart),
    lunchEnd: readTimeValue(config.weekdayLunchEnd, defaults.lunchEnd),
    dinnerStart: readTimeValue(config.weekdayDinnerStart, defaults.dinnerStart),
    dinnerEnd: readTimeValue(config.weekdayDinnerEnd, defaults.dinnerEnd),
  };
};

const getCurrentServicePeriod = (config: CafeteriaConfig): ServicePeriod => {
  const now = new Date();
  const mins = now.getHours() * 60 + now.getMinutes();
  const windows = getServiceWindows(config, now);

  const breakfastStart = timeToMinutes(windows.breakfastStart);
  const breakfastEnd = timeToMinutes(windows.breakfastEnd);
  const lunchStart = timeToMinutes(windows.lunchStart);
  const lunchEnd = timeToMinutes(windows.lunchEnd);
  const dinnerStart = timeToMinutes(windows.dinnerStart);
  const dinnerEnd = timeToMinutes(windows.dinnerEnd);

  if (mins >= breakfastStart && mins < breakfastEnd) return 'breakfast';
  if (mins >= lunchStart && mins < lunchEnd) return 'lunch';
  if (mins >= dinnerStart && mins < dinnerEnd) return 'dinner';
  return 'closed';
};

const MEAL_LABELS: Record<ServicePeriod, string> = {
  breakfast: 'Breakfast',
  lunch: 'Lunch',
  dinner: 'Dinner',
  closed: 'Closed',
};

const MENU_STATUS_MESSAGES: Record<Exclude<CafeteriaMenuStatus, 'ready'>, string> = {
  seasonClosed: 'Cafeteria is closed for the season.',
  unavailable: 'Cafeteria menu is temporarily unavailable.',
};

const WEEKDAY_PREFIX_PATTERN = /^(Sunday|Monday|Tuesday|Wednesday|Thursday|Friday|Saturday):\s*/i;

const filterSectionsToToday = (sections: CafeteriaMealSection[], date = new Date()): CafeteriaMealSection[] => {
  const todayLabel = CAFETERIA_DAY_NAMES[date.getDay()];

  return sections
    .map((section) => {
      const hasDayPrefixedItems = section.items.some((item) => WEEKDAY_PREFIX_PATTERN.test(item.name));
      if (!hasDayPrefixedItems) return section;

      const todayItems = section.items
        .filter((item) => item.name.toLowerCase().startsWith(`${todayLabel.toLowerCase()}:`))
        .map((item) => ({
          ...item,
          name: item.name.replace(WEEKDAY_PREFIX_PATTERN, '').trim(),
        }));

      return { ...section, items: todayItems };
    })
    .filter((section) => section.items.length > 0);
};

/* ------------------------------------------------------------------ */
/*  Demo data                                                          */
/* ------------------------------------------------------------------ */

const DEMO_MENU: ParsedCafeteriaMenu = {
  weekly: [
    {
      title: 'Weekly Specials',
      items: [
        { name: 'Born of Fire Lunch, Born of Fire Dinner, and Showtime rotate by day.' },
      ],
    },
  ],
  breakfast: [
    {
      title: 'Breakfast',
      items: [
        { name: 'Scrambled Eggs & Toast' },
        { name: 'Pancakes with Maple Syrup' },
        { name: 'Fresh Fruit & Yogurt' },
        { name: 'Breakfast Burrito' },
      ],
    },
  ],
  lunch: [
    {
      title: 'Born of Fire Lunch',
      items: [
        { name: 'Sunday: Chicken Fajitas • Seasoned Rice • Daily Vegetables' },
        { name: 'Monday: Fried Chicken • Seasoned Rice • Baked Beans • Daily Vegetables' },
        { name: 'Tuesday: Build your Own Fish Taco • Seasoned Rice • Taco Fixings' },
        { name: 'Wednesday: Daily Vegetables • Chicken Cordon Bleu Casserole • Roasted herb Potatoes' },
        { name: 'Thursday: Daily Vegetables • Chicken & Sausage Jambalaya • Roasted Sweet Potato • Garlic Toast' },
        { name: 'Friday: Daily Vegetables • Beef and Bean Chimichangas • Seasoned Rice • Daily Vegetables' },
        { name: 'Saturday: Tuscan Beef Ravioli • Seasoned Rice • Daily Vegetables • Garlic Toast' },
      ],
    },
  ],
  dinner: [
    {
      title: 'Born of Fire Dinner',
      items: [
        { name: 'Sunday: Daily Vegetables • Buffalo Chicken Macaroni and Cheese (HALAL) • Garlic Toast' },
        { name: 'Monday: Chipotle Chicken Pasta Cassarole (HALAL) • Roasted Yam and Potato • Garlic Toast • Daily Vegetables' },
        { name: 'Tuesday: Karage Chicken Stir Fry with Orange Ginger Sauce (HALAL) • Seasoned Rice • Daily Vegetables' },
        { name: 'Wednesday: Daily Vegetables • Red Thai Chicken Curry (HALAL)' },
        { name: 'Thursday: Chicken Fettuccine Alfredo (HALAL) • Seasoned Rice • Daily Vegetables • Garlic Toast' },
        { name: 'Friday: Daily Vegetables • Chicken Hunan Kung Pao (HALAL) • Seasoned Rice • Spring Roll' },
        { name: 'Saturday: Daily Vegetables • Baked Beef Lasagna (Halal) • Seasoned Rice • Garlic Toast' },
      ],
    },
  ],
  showtime: [
    {
      title: 'Showtime',
      items: [
        { name: 'Monday: Pizza Dogs' },
        { name: 'Tuesday: Greek Style Power Bowl' },
        { name: 'Wednesday: Custom Chicken or Falafel Pitas' },
        { name: 'Thursday: Quinoa Buddha Bowl' },
        { name: 'Friday: Buffalo Chicken Poutine' },
      ],
    },
  ],
};

const EMPTY_MENU: ParsedCafeteriaMenu = {
  weekly: [],
  breakfast: [],
  lunch: [],
  dinner: [],
  showtime: [],
};

/* ------------------------------------------------------------------ */
/*  Component                                                          */
/* ------------------------------------------------------------------ */

export default function CafeteriaMenu({
  config,
  theme,
}: WidgetComponentProps) {
  const cfg = config as CafeteriaConfig | undefined;
  const menuUrl = cfg?.menuUrl?.trim() || '';
  const danaLocations = cfg?.danaLocations?.trim() || '48784';
  const refreshInterval = cfg?.refreshInterval ?? 30;
  const useCorsProxy = cfg?.useCorsProxy ?? true;

  const isDemo = useWidgetPreview() || (!menuUrl);
  const sourceKey = `${menuUrl}|${danaLocations}|${useCorsProxy ? 'proxy' : 'direct'}`;

  // Last-good live menu, keyed by the source it came from. A configured source
  // starts empty (loading), never with the demo menu.
  const [live, setLive] = useState<{
    key: string;
    menu: ParsedCafeteriaMenu;
    status: CafeteriaMenuStatus;
    updatedAt: Date;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const [servicePeriod, setServicePeriod] = useState<ServicePeriod>(() =>
    getCurrentServicePeriod(cfg ?? {}),
  );

  const refreshMs = refreshInterval * 60 * 1000;

  // Update meal period every minute
  useEffect(() => {
    const tick = () => setServicePeriod(getCurrentServicePeriod(cfg ?? {}));
    tick();
    const id = setInterval(tick, 60_000);
    return () => clearInterval(id);
  }, [cfg]);

  // ---- Data fetching pipeline ----
  // Priority:
  //   1. Dana Hospitality direct (if loc IDs configured)
  //   2. WordPress REST API discovery → Dana iframe URLs
  //   3. Generic HTML parse of the menu page

  const fetchMenu = useCallback(async () => {
    if (isDemo) {
      setError(null);
      return;
    }
    if (useCorsProxy && !getCorsProxyUrl()) {
      // A configured menu must never fall back to the demo menu.
      setError('A CORS proxy must be configured to load the menu.');
      return;
    }

    try {
      const source = await loadCafeteriaSource({
        menuUrl,
        danaLocations,
        ttlMs: refreshMs,
        useCorsProxy,
      });

      // An empty "ready" menu is a real answer (nothing posted today), shown as
      // such — never replaced by the demo menu.
      setLive({
        key: sourceKey,
        menu: source.status === 'ready' && hasCafeteriaMenuContent(source.menu) ? source.menu : EMPTY_MENU,
        status: source.status,
        updatedAt: new Date(),
      });
      setError(null);
    } catch (err) {
      // Keep any last-good live menu; never substitute the demo menu.
      setError(err instanceof Error ? err.message : String(err));
    }
  }, [isDemo, menuUrl, danaLocations, refreshMs, sourceKey, useCorsProxy]);

  useEffect(() => {
    let mounted = true;
    const run = async () => {
      if (!mounted) return;
      await fetchMenu();
    };
    run();
    const id = setInterval(run, refreshMs);
    return () => {
      mounted = false;
      clearInterval(id);
    };
  }, [fetchMenu, refreshMs]);

  // ---- Display logic ----
  // demo → sample menu (badged); live → last-good menu from this source;
  // unavailable → the configured source failed with nothing good to show.
  const liveForSource = !isDemo && live?.key === sourceKey ? live : null;
  const menu: ParsedCafeteriaMenu = isDemo ? DEMO_MENU : liveForSource?.menu ?? EMPTY_MENU;
  const menuStatus: CafeteriaMenuStatus = liveForSource?.status ?? 'ready';
  const lastUpdated = liveForSource?.updatedAt ?? null;
  const isUnavailable = !isDemo && liveForSource === null && error !== null;
  const isLoading = !isDemo && liveForSource === null && error === null;

  const currentMealSections = useMemo<CafeteriaMealSection[]>(
    () => (servicePeriod === 'closed' ? [] : menu[servicePeriod]),
    [menu, servicePeriod],
  );
  const weeklySections = menu.weekly;
  const isOpen = servicePeriod !== 'closed';
  const statusMessage = menuStatus === 'ready' ? null : MENU_STATUS_MESSAGES[menuStatus];

  const displaySections = useMemo(() => {
    if (menuStatus !== 'ready') return [];

    const showtimeSections = servicePeriod === 'lunch' || servicePeriod === 'dinner'
      ? menu.showtime
      : [];
    const sections: { title: string; items: CafeteriaMenuItem[]; isSpecial: boolean }[] = [];

    const todaysWeekly = filterSectionsToToday(weeklySections);
    const todaysShowtime = filterSectionsToToday(showtimeSections);
    const todaysCurrentMeal = filterSectionsToToday(currentMealSections);

    for (const s of todaysWeekly) {
      sections.push({ title: s.title, items: s.items, isSpecial: true });
    }
    for (const s of todaysShowtime) {
      sections.push({ title: s.title, items: s.items, isSpecial: true });
    }
    for (const s of todaysCurrentMeal) {
      sections.push({ title: s.title, items: s.items, isSpecial: false });
    }

    return sections;
  }, [weeklySections, currentMealSections, menu, servicePeriod, menuStatus]);

  useEffect(() => {
    const container = contentRef.current;
    if (!container) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

    const START_DELAY_MS = 1500;
    const LOOP_PAUSE_MS = 2200;
    const TICK_MS = 32;
    const STEP_PX = 0.7;

    let tickInterval: number | null = null;
    let startTimeout: number | null = null;
    let loopTimeout: number | null = null;
    let waitingForReset = false;
    let stopped = false;

    const clearTimers = () => {
      if (tickInterval !== null) window.clearInterval(tickInterval);
      if (startTimeout !== null) window.clearTimeout(startTimeout);
      if (loopTimeout !== null) window.clearTimeout(loopTimeout);
      tickInterval = null;
      startTimeout = null;
      loopTimeout = null;
    };

    const tick = () => {
      if (stopped || waitingForReset) return;

      const maxScrollTop = container.scrollHeight - container.clientHeight;
      if (maxScrollTop <= 1) {
        container.scrollTop = 0;
        return;
      }

      if (container.scrollTop + STEP_PX >= maxScrollTop) {
        container.scrollTop = maxScrollTop;
        waitingForReset = true;
        loopTimeout = window.setTimeout(() => {
          if (stopped) return;
          container.scrollTop = 0;
          loopTimeout = window.setTimeout(() => {
            waitingForReset = false;
          }, START_DELAY_MS);
        }, LOOP_PAUSE_MS);
        return;
      }

      container.scrollTop += STEP_PX;
    };

    container.scrollTop = 0;
    startTimeout = window.setTimeout(() => {
      tickInterval = window.setInterval(tick, TICK_MS);
    }, START_DELAY_MS);

    return () => {
      stopped = true;
      clearTimers();
    };
  }, [displaySections, servicePeriod]);

  const dark = themeTone(theme) === 'dark';
  const surface = layerOn(theme, theme.primary, '20');
  const header = mixColors(theme.primary, surface, 0.25);
  const accent = tintOn(surface, theme.accent);
  const pill = isOpen
    ? { fill: `${theme.accent}30`, text: tintOn(mixColors(theme.accent, header, 0.19), theme.accent) }
    : { fill: 'rgba(239,68,68,0.2)', text: tintOn(mixColors('#ef4444', header, 0.2), '#f87171') };

  return (
    <div
      className="w-full h-full overflow-hidden flex flex-col"
      style={{ backgroundColor: `${theme.primary}20` }}
    >
      {/* Header */}
      <div
        className="flex items-center gap-2 px-4 py-3 shrink-0"
        style={{ backgroundColor: `${theme.primary}40` }}
      >
        <AppIcon name="utensils" className="w-5 h-5 text-white/80" />
        <span className="text-base font-semibold text-white">Cafeteria</span>
        {isDemo && (
          <span className="text-xs px-2 py-0.5 rounded-full bg-white/10 text-white/80">Demo</span>
        )}
        <span
          className="ml-auto text-sm font-medium px-2 py-0.5 rounded-full"
          style={{
            backgroundColor: pill.fill,
            color: pill.text,
          }}
        >
          {MEAL_LABELS[servicePeriod]}
        </span>
      </div>

      {/* Content */}
      <div
        ref={contentRef}
        data-layout-diagnostic-ignore="true"
        className="flex-1 overflow-y-auto scrollbar-hide px-4 py-3 space-y-4 min-h-0"
      >
        {isUnavailable ? (
          <SourceUnavailable label="Cafeteria menu" detail={error} />
        ) : isLoading ? (
          <div className="text-white/70 text-sm text-center mt-4">Loading menu…</div>
        ) : statusMessage ? (
          <div className="rounded-md border border-amber-300/30 bg-amber-400/10 px-3 py-3 text-sm font-medium" style={{ color: tintOn(mixColors('#fbbf24', surface, 0.1), dark ? '#fef3c7' : '#92400e') }}>
            {statusMessage}
          </div>
        ) : !isOpen && (
          <div className="rounded-md border border-red-400/30 bg-red-500/10 px-3 py-2 text-sm" style={{ color: tintOn(mixColors('#ef4444', surface, 0.1), dark ? '#fecaca' : '#991b1b') }}>
            Cafeteria is currently closed.
          </div>
        )}

        {displaySections.length === 0 && !isUnavailable && !isLoading && !statusMessage && (
          <div className="text-white/70 text-sm text-center mt-4">
            No menu available today
          </div>
        )}

        {displaySections.map((section, si) => (
          <div key={`${section.title}-${si}`}>
            <div className="flex items-center gap-2 mb-2">
              {section.isSpecial && (
                <span style={{ color: accent }}>
                  <AppIcon name="sparkles" className="w-4 h-4" />
                </span>
              )}
              <h3
                className="text-sm font-semibold uppercase tracking-wider"
                style={{
                  color: section.isSpecial ? accent : 'color-mix(in srgb, var(--widget-ink) 80%, transparent)',
                }}
              >
                {section.title}
              </h3>
            </div>

            <div className="space-y-1.5">
              {section.items.map((item, ii) => (
                <div
                  key={`${item.name}-${ii}`}
                  className="flex items-start gap-2 text-white"
                >
                  <span
                    className="mt-2 w-1.5 h-1.5 rounded-full shrink-0"
                    style={{
                      backgroundColor: section.isSpecial
                        ? accent
                        : 'color-mix(in srgb, var(--widget-ink) 30%, transparent)',
                    }}
                  />
                  <span className="text-sm leading-relaxed">
                    {item.name}
                    {item.description && (
                      <span className="text-white/70 ml-1">
                        — {item.description}
                      </span>
                    )}
                    {item.dietary && item.dietary.length > 0 && (
                      <span className="ml-1.5 text-[10px] text-white/70">
                        {item.dietary.join(' · ')}
                      </span>
                    )}
                  </span>
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>

      {/* Footer */}
      <div className="shrink-0 px-4 py-2 flex items-center justify-between text-[11px] text-white/70">
        {isDemo && (
          <span>Demo data – set a menu URL for the live menu</span>
        )}
        {!isDemo && error && !isUnavailable && (
          <span className="truncate max-w-[70%]" style={{ color: tintOn(surface, '#f87171') }}>{error}</span>
        )}
        {!isDemo && !error && !statusMessage && lastUpdated && (
          <span>
            Updated{' '}
            {lastUpdated.toLocaleTimeString([], {
              hour: '2-digit',
              minute: '2-digit',
            })}
          </span>
        )}
        <span className="ml-auto">
          {new Date().toLocaleDateString([], {
            weekday: 'short',
            month: 'short',
            day: 'numeric',
          })}
        </span>
      </div>
    </div>
  );
}

