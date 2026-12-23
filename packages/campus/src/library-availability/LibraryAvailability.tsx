'use client';
import { useWidgetPreview, mixColors, themeTone } from '@firstform/campus-hub-widget-sdk';
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { buildProxyUrl, createLibCalAvailabilityFormData, getCorsProxyUrl, normalizeSourcePayload, resolveSourceAdapter, WidgetComponentProps, type LibCalGridResponse, type LibCalSlot } from '@firstform/campus-hub-widget-sdk';
import { SourceUnavailable, layerOn, tintOn } from '@firstform/campus-hub-widgets-shared';
import { ROOM_MAP, roomSortValue, type RoomInfo } from './libraryAvailabilityRooms';

type DisplayMode = 'grid' | 'calendar' | 'cards';
type RoomScope = 'all' | 'single';

interface LibraryAvailabilityConfig {
  title?: string;
  mode?: DisplayMode;
  roomScope?: RoomScope;
  selectedRoomId?: string | number;
  endpoint?: string;
  lid?: number;
  gid?: number;
  pageSize?: number;
  daysToShow?: number;
  rotationSeconds?: number;
  refreshSeconds?: number;
  openHour?: number;
  closeHour?: number;
  useCorsProxy?: boolean;
  sourceAdapter?: string;
}

interface TimeWindow {
  startIndex: number;
  endIndex: number;
}

interface RoomDayMetrics {
  slots: boolean[];
  openCount: number;
  windows: TimeWindow[];
  ratio: number;
}

interface DayMeta {
  key: string;
  date: Date;
  shortLabel: string;
  longLabel: string;
}

interface GridPage {
  kind: 'grid';
  dayIndex: number;
  slotStart: number;
  slotEnd: number;
  roomStart: number;
  roomEnd: number;
}

interface CalendarPage {
  kind: 'calendar';
  dayStart: number;
  dayEnd: number;
  roomStart: number;
  roomEnd: number;
}

interface CardsPage {
  kind: 'cards';
  dayIndex: number;
  roomStart: number;
  roomEnd: number;
  columns: number;
}

interface CompactPage {
  kind: 'compact';
  dayIndex: number;
  roomStart: number;
  roomEnd: number;
}

type WidgetPage = GridPage | CalendarPage | CardsPage | CompactPage;

const SLOT_MINUTES = 30;
const FETCH_TIMEOUT_MS = 15_000;

const HATCH_BG =
  'repeating-linear-gradient(-45deg, color-mix(in srgb, var(--widget-ink) 8%, transparent), color-mix(in srgb, var(--widget-ink) 8%, transparent) 2px, color-mix(in srgb, var(--widget-ink) 2%, transparent) 2px, color-mix(in srgb, var(--widget-ink) 2%, transparent) 6px)';

const DAY_SHORT_FORMAT = new Intl.DateTimeFormat('en-US', {
  weekday: 'short',
  month: 'short',
  day: 'numeric',
});

const DAY_LONG_FORMAT = new Intl.DateTimeFormat('en-US', {
  weekday: 'long',
  month: 'short',
  day: 'numeric',
});

const pad2 = (value: number): string => String(value).padStart(2, '0');

const clamp = (value: number, min: number, max: number): number =>
  Math.min(max, Math.max(min, value));

const startOfDay = (date: Date): Date =>
  new Date(date.getFullYear(), date.getMonth(), date.getDate());

const addDays = (date: Date, days: number): Date => {
  const out = new Date(date);
  out.setDate(out.getDate() + days);
  return out;
};

const formatDateKey = (date: Date): string =>
  `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;

const minutesSinceMidnight = (date: Date): number =>
  date.getHours() * 60 + date.getMinutes();

const parseLibCalDateTime = (value?: string): Date | null => {
  if (!value) return null;
  const match = value.match(
    /^(\d{4})-(\d{2})-(\d{2})\s+(\d{2}):(\d{2})(?::(\d{2}))?$/,
  );
  if (!match) return null;

  const year = Number(match[1]);
  const month = Number(match[2]) - 1;
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = Number(match[6] ?? '0');

  return new Date(year, month, day, hour, minute, second);
};

const formatClock = (totalMinutes: number): string => {
  const hours24 = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  const meridiem = hours24 >= 12 ? 'PM' : 'AM';
  const hours12 = hours24 % 12 || 12;
  return `${hours12}:${pad2(minutes)} ${meridiem}`;
};

const formatRange = (window: TimeWindow, openHour: number): string => {
  const start = openHour * 60 + window.startIndex * SLOT_MINUTES;
  const end = openHour * 60 + window.endIndex * SLOT_MINUTES;
  return `${formatClock(start)} - ${formatClock(end)}`;
};

const formatSlotHeader = (totalMinutes: number, compact: boolean): string => {
  if (!compact) return formatClock(totalMinutes).replace(':00', '');

  const hours24 = Math.floor(totalMinutes / 60) % 24;
  const hours12 = hours24 % 12 || 12;
  const suffix = hours24 >= 12 ? 'P' : 'A';
  return `${hours12}${suffix}`;
};

const metricKey = (roomId: number, dayKey: string): string => `${roomId}|${dayKey}`;

const buildMetrics = (slots: boolean[]): RoomDayMetrics => {
  const windows: TimeWindow[] = [];
  let openCount = 0;
  let openStart: number | null = null;

  slots.forEach((isOpen, index) => {
    if (isOpen) {
      openCount += 1;
      if (openStart === null) openStart = index;
      return;
    }

    if (openStart !== null) {
      windows.push({ startIndex: openStart, endIndex: index });
      openStart = null;
    }
  });

  if (openStart !== null) {
    windows.push({ startIndex: openStart, endIndex: slots.length });
  }

  return {
    slots,
    openCount,
    windows,
    ratio: slots.length > 0 ? openCount / slots.length : 0,
  };
};

const describeError = (err: unknown): string => {
  if (err instanceof Error) return err.message;
  return String(err);
};

const generateDemoResponse = (): LibCalGridResponse => {
  const slots: LibCalSlot[] = [];
  const today = new Date();

  for (let dayOffset = 0; dayOffset < 3; dayOffset++) {
    const date = new Date(today);
    date.setDate(date.getDate() + dayOffset);
    const dateStr = formatDateKey(date);

    for (let ri = 0; ri < ROOM_MAP.length; ri++) {
      const room = ROOM_MAP[ri];
      for (let si = 0; si < 30; si++) {
        const hour = 8 + Math.floor(si / 2);
        const min = (si % 2) * 30;
        const nextHour = min === 30 ? hour + 1 : hour;
        const nextMin = min === 30 ? 0 : 30;
        const seed = (ri * 97 + si * 31 + dayOffset * 17) % 100;
        slots.push({
          start: `${dateStr} ${pad2(hour)}:${pad2(min)}:00`,
          end: `${dateStr} ${pad2(nextHour)}:${pad2(nextMin)}:00`,
          itemId: room.id,
          className: seed > 35 ? 's-lc-eq-avail' : 's-lc-eq-checkout',
        });
      }
    }
  }

  return { slots, bookings: [] };
};

function getNextOpenWindow(
  metrics: RoomDayMetrics,
  dayIndex: number,
  openHour: number,
): TimeWindow | null {
  if (metrics.windows.length === 0) return null;
  if (dayIndex !== 0) return metrics.windows[0];

  const now = new Date();
  const nowSlot = Math.floor((minutesSinceMidnight(now) - openHour * 60) / SLOT_MINUTES);

  for (const window of metrics.windows) {
    if (window.endIndex <= nowSlot) continue;
    return {
      startIndex: Math.max(window.startIndex, nowSlot),
      endIndex: window.endIndex,
    };
  }

  return null;
}

function availabilityColor(ratio: number): string {
  if (ratio >= 0.66) return 'rgba(34, 197, 94, 0.22)';
  if (ratio >= 0.33) return 'rgba(245, 158, 11, 0.2)';
  if (ratio > 0) return 'rgba(234, 88, 12, 0.2)';
  return 'rgba(239, 68, 68, 0.2)';
}

function parseSelectedRoomId(value: string | number | undefined): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value !== 'string' || !value.trim()) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

export default function LibraryAvailability({
  config,
  theme,
}: WidgetComponentProps) {
  const widgetConfig = config as LibraryAvailabilityConfig | undefined;
  const title = widgetConfig?.title?.trim() || 'Library Study Room Availability';
  const mode = (widgetConfig?.mode ?? 'grid') as DisplayMode;
  const roomScope: RoomScope = widgetConfig?.roomScope === 'single' ? 'single' : 'all';
  const selectedRoomId = parseSelectedRoomId(widgetConfig?.selectedRoomId);
  const endpoint = widgetConfig?.endpoint?.trim() || '';
  const lid = String(widgetConfig?.lid ?? 1637);
  const gid = String(widgetConfig?.gid ?? 2928);
  const pageSize = clamp(Math.round(widgetConfig?.pageSize ?? 99), 1, 500);
  const daysToShow = clamp(Math.round(widgetConfig?.daysToShow ?? 3), 1, 22);
  const rotationSeconds = clamp(Number(widgetConfig?.rotationSeconds ?? 8), 2, 120);
  const refreshSeconds = clamp(Number(widgetConfig?.refreshSeconds ?? 120), 30, 3600);
  const openHour = clamp(Math.round(widgetConfig?.openHour ?? 8), 0, 23);
  const closeHourRaw = clamp(Math.round(widgetConfig?.closeHour ?? 23), 1, 24);
  const closeHour = closeHourRaw <= openHour ? openHour + 1 : closeHourRaw;
  const useCorsProxy = widgetConfig?.useCorsProxy ?? true;
  const sourceAdapterId = widgetConfig?.sourceAdapter ?? 'libcal-room-availability';
  const isDemo = useWidgetPreview() || (!endpoint);
  const sourceKey = `${endpoint}|${lid}|${gid}|${useCorsProxy ? 'proxy' : 'direct'}`;

  const [demoResponse, setDemoResponse] = useState<LibCalGridResponse>(() => generateDemoResponse());
  // Last-good live availability, keyed by the source it came from. A configured
  // endpoint starts empty (loading), never with the demo grid.
  const [live, setLive] = useState<{ key: string; response: LibCalGridResponse; updatedAt: Date } | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [pageIndex, setPageIndex] = useState(0);
  const [size, setSize] = useState({ width: 0, height: 0 });

  const containerRef = useRef<HTMLDivElement>(null);

  const dayMeta = useMemo<DayMeta[]>(() => {
    const today = startOfDay(new Date());
    return Array.from({ length: daysToShow }, (_, index) => {
      const date = addDays(today, index);
      return {
        key: formatDateKey(date),
        date,
        shortLabel: DAY_SHORT_FORMAT.format(date),
        longLabel: DAY_LONG_FORMAT.format(date),
      };
    });
  }, [daysToShow]);

  const slotCount = useMemo(
    () => Math.max(1, ((closeHour - openHour) * 60) / SLOT_MINUTES),
    [closeHour, openHour],
  );

  const emptyMetrics = useMemo(
    () => buildMetrics(Array.from({ length: slotCount }, () => false)),
    [slotCount],
  );

  useEffect(() => {
    const element = containerRef.current;
    if (!element) return;

    const measure = () => {
      setSize({ width: element.clientWidth, height: element.clientHeight });
    };

    measure();

    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const fetchAvailability = useCallback(
    async (signal?: AbortSignal) => {
      const firstDay = dayMeta[0]?.date;
      if (!firstDay) return;
      if (isDemo) {
        setDemoResponse(generateDemoResponse());
        setError(null);
        setRefreshing(false);
        return;
      }
      if (useCorsProxy && !getCorsProxyUrl()) {
        // A configured endpoint must never fall back to the demo grid.
        setError('A CORS proxy must be configured to reach LibCal.');
        setRefreshing(false);
        return;
      }

      const start = formatDateKey(firstDay);
      const end = formatDateKey(addDays(firstDay, dayMeta.length));
      const targetUrl = useCorsProxy ? buildProxyUrl(endpoint) : endpoint;

      const formData = createLibCalAvailabilityFormData({
        lid,
        gid,
        start,
        end,
        pageSize,
      });

      setRefreshing(true);

      // Bound each request so a hung upstream can't stall a 24/7 display.
      const timeoutController = new AbortController();
      const timeout = setTimeout(() => timeoutController.abort(), FETCH_TIMEOUT_MS);
      const onAbort = () => timeoutController.abort();
      signal?.addEventListener('abort', onAbort);

      try {
        const res = await fetch(targetUrl, {
          method: 'POST',
          body: formData,
          signal: timeoutController.signal,
        });

        if (!res.ok) {
          throw new Error(`LibCal request failed (${res.status})`);
        }

        const payload = await res.json() as unknown;
        if (signal?.aborted) return;

        const normalized = normalizeSourcePayload({
          adapterId: sourceAdapterId,
          url: endpoint,
          payload,
        });
        const nextResponse = normalized?.data as LibCalGridResponse | undefined;
        if (!nextResponse) throw new Error('LibCal response could not be normalized');
        setLive({ key: sourceKey, response: nextResponse, updatedAt: new Date() });
        setError(null);
      } catch (err) {
        if (signal?.aborted) return;
        // Keep any last-good live data; never substitute the demo grid.
        setError(
          timeoutController.signal.aborted
            ? 'LibCal request timed out'
            : describeError(err),
        );
      } finally {
        clearTimeout(timeout);
        signal?.removeEventListener('abort', onAbort);
        if (!signal?.aborted) {
          setRefreshing(false);
        }
      }
    },
    [dayMeta, endpoint, gid, isDemo, lid, pageSize, sourceAdapterId, sourceKey, useCorsProxy],
  );

  useEffect(() => {
    const controller = new AbortController();

    fetchAvailability(controller.signal);

    const interval = setInterval(() => {
      fetchAvailability();
    }, refreshSeconds * 1000);

    return () => {
      controller.abort();
      clearInterval(interval);
    };
  }, [fetchAvailability, refreshSeconds]);

  // demo → sample grid (badged); live → last-good grid from this source;
  // unavailable → the configured source failed with nothing good to show.
  const liveForSource = !isDemo && live?.key === sourceKey ? live : null;
  const response: LibCalGridResponse | null = isDemo ? demoResponse : liveForSource?.response ?? null;
  const lastUpdated = liveForSource?.updatedAt ?? null;
  const isUnavailable = !isDemo && response === null && error !== null;
  const loading = !isDemo && response === null && error === null;

  const processed = useMemo(() => {
    const dayKeys = dayMeta.map((day) => day.key);
    const dayKeySet = new Set(dayKeys);

    const roomById = new Map<number, RoomInfo>(
      ROOM_MAP.map((room) => [room.id, { ...room }]),
    );

    const buildDayMatrix = (fill: boolean): Map<string, boolean[]> => {
      const matrix = new Map<string, boolean[]>();
      dayKeys.forEach((key) => {
        matrix.set(
          key,
          Array.from({ length: slotCount }, () => fill),
        );
      });
      return matrix;
    };

    const availability = new Map<number, Map<string, boolean[]>>();
    roomById.forEach((_room, roomId) => {
      availability.set(roomId, buildDayMatrix(false));
    });

    const slots = Array.isArray(response?.slots) ? response.slots : [];

    // Each slot in the response is either bookable or booked.
    // "s-lc-eq-checkout" = booked/taken → unavailable
    // Anything else = open for booking → available
    // Slots NOT returned by the API = unbookable → stay false
    slots.forEach((slot) => {
      const start = parseLibCalDateTime(slot.start);
      if (!start) return;

      const end = parseLibCalDateTime(slot.end) ?? new Date(start.getTime() + SLOT_MINUTES * 60_000);
      const dayKey = formatDateKey(start);
      if (!dayKeySet.has(dayKey)) return;

      const roomId = Number(slot.itemId);
      if (!Number.isFinite(roomId)) return;

      if (!roomById.has(roomId)) {
        roomById.set(roomId, { id: roomId, name: `Room ${roomId}` });
      }

      if (!availability.has(roomId)) {
        availability.set(roomId, buildDayMatrix(false));
      }

      // Only mark as available if not booked
      const isAvailable = slot.className !== 's-lc-eq-checkout';

      const roomDays = availability.get(roomId);
      const daySlots = roomDays?.get(dayKey);
      if (!daySlots) return;

      const startIndex = Math.floor(
        (minutesSinceMidnight(start) - openHour * 60) / SLOT_MINUTES,
      );
      const endIndex = Math.ceil(
        (minutesSinceMidnight(end) - openHour * 60) / SLOT_MINUTES,
      );

      for (
        let slotIndex = Math.max(0, startIndex);
        slotIndex < Math.min(slotCount, endIndex);
        slotIndex += 1
      ) {
        if (isAvailable) {
          daySlots[slotIndex] = true;
        }
      }
    });

    // Mark past slots as unavailable for today (ceil so the in-progress slot counts as past)
    const todayKey = dayKeys[0];
    if (todayKey) {
      const now = new Date();
      const nowSlotIndex = Math.ceil(
        (minutesSinceMidnight(now) - openHour * 60) / SLOT_MINUTES,
      );
      if (nowSlotIndex > 0) {
        availability.forEach((roomDays) => {
          const todaySlots = roomDays.get(todayKey);
          if (!todaySlots) return;
          for (let i = 0; i < Math.min(nowSlotIndex, todaySlots.length); i++) {
            todaySlots[i] = false;
          }
        });
      }
    }

    const rooms = Array.from(roomById.values()).sort(
      (a, b) => roomSortValue(a) - roomSortValue(b),
    );

    const metricsByRoomDay = new Map<string, RoomDayMetrics>();

    rooms.forEach((room) => {
      const roomDays = availability.get(room.id) ?? buildDayMatrix(false);
      dayKeys.forEach((dayKey) => {
        const roomDaySlots = roomDays.get(dayKey) ?? Array.from({ length: slotCount }, () => false);
        metricsByRoomDay.set(metricKey(room.id, dayKey), buildMetrics(roomDaySlots));
      });
    });

    // Compute the past-slot cutoff for today (index of first non-past slot)
    const now = new Date();
    const pastSlotCutoff = Math.max(
      0,
      Math.ceil((minutesSinceMidnight(now) - openHour * 60) / SLOT_MINUTES),
    );

    return {
      rooms,
      metricsByRoomDay,
      pastSlotCutoff,
    };
  }, [dayMeta, openHour, response, slotCount]);

  const getMetrics = useCallback(
    (roomId: number, dayKey: string): RoomDayMetrics =>
      processed.metricsByRoomDay.get(metricKey(roomId, dayKey)) ?? emptyMetrics,
    [emptyMetrics, processed.metricsByRoomDay],
  );

  const visibleRooms = useMemo(() => {
    if (roomScope !== 'single') return processed.rooms;
    if (processed.rooms.length === 0) return processed.rooms;

    const selectedRoom = selectedRoomId === null
      ? null
      : processed.rooms.find((room) => room.id === selectedRoomId);

    return [selectedRoom ?? processed.rooms[0]];
  }, [processed.rooms, roomScope, selectedRoomId]);

  const selectedRoom = roomScope === 'single' ? visibleRooms[0] ?? null : null;
  const describeRoomRange = useCallback(
    (roomStart: number, roomEnd: number): string =>
      selectedRoom
        ? selectedRoom.name
        : `Rooms ${roomStart + 1}-${roomEnd} of ${visibleRooms.length}`,
    [selectedRoom, visibleRooms.length],
  );

  const viewportWidth = size.width || 960;
  const viewportHeight = size.height || 540;
  const compactMode = viewportWidth < 540 || viewportHeight < 360;
  const tinyMode = viewportWidth < 420 || viewportHeight < 300;

  const pages = useMemo<WidgetPage[]>(() => {
    const width = viewportWidth;
    const height = viewportHeight;
    const roomCount = visibleRooms.length;

    if (compactMode) {
      const compactChromeHeight = tinyMode ? 188 : 204;
      const compactRowHeight = tinyMode ? 82 : 94;
      const maxRoomsPerPage = Math.max(1, roomCount);
      const minRoomsPerPage = Math.min(2, maxRoomsPerPage);
      const roomsPerPage = clamp(
        Math.floor((height - compactChromeHeight) / compactRowHeight),
        minRoomsPerPage,
        maxRoomsPerPage,
      );

      const out: WidgetPage[] = [];

      dayMeta.forEach((_day, dayIndex) => {
        for (let roomStart = 0; roomStart < roomCount; roomStart += roomsPerPage) {
          out.push({
            kind: 'compact',
            dayIndex,
            roomStart,
            roomEnd: Math.min(roomCount, roomStart + roomsPerPage),
          });
        }
      });

      return out;
    }

    if (mode === 'grid') {
      const roomLabelWidth = 160;
      const slotCellWidth = 28;
      const columnGap = 2;
      const rowHeight = 30;
      const rowGap = 2;
      const legendHeight = 24;
      const headerRowHeight = 30;
      const chromeHeight = 144;

      const slotsPerPage = clamp(
        Math.floor((width - roomLabelWidth - 24 + columnGap) / (slotCellWidth + columnGap)),
        4,
        slotCount,
      );

      const rowsPerPage = clamp(
        Math.floor((height - chromeHeight - legendHeight - headerRowHeight + rowGap) / (rowHeight + rowGap)),
        1,
        Math.max(1, roomCount),
      );

      const out: WidgetPage[] = [];

      dayMeta.forEach((_day, dayIndex) => {
        for (let slotStart = 0; slotStart < slotCount; slotStart += slotsPerPage) {
          const slotEnd = Math.min(slotCount, slotStart + slotsPerPage);
          for (let roomStart = 0; roomStart < roomCount; roomStart += rowsPerPage) {
            out.push({
              kind: 'grid',
              dayIndex,
              slotStart,
              slotEnd,
              roomStart,
              roomEnd: Math.min(roomCount, roomStart + rowsPerPage),
            });
          }
        }
      });

      return out;
    }

    if (mode === 'calendar') {
      const roomLabelWidth = 166;
      const dayColumnWidth = 175;
      const rowHeight = 74;
      const chromeHeight = 138;

      const daysPerPage = clamp(
        Math.floor((width - roomLabelWidth - 24) / dayColumnWidth),
        1,
        dayMeta.length,
      );

      const rowsPerPage = clamp(
        Math.floor((height - chromeHeight) / rowHeight),
        1,
        Math.max(1, roomCount),
      );

      const out: WidgetPage[] = [];

      for (let dayStart = 0; dayStart < dayMeta.length; dayStart += daysPerPage) {
        const dayEnd = Math.min(dayMeta.length, dayStart + daysPerPage);
        for (let roomStart = 0; roomStart < roomCount; roomStart += rowsPerPage) {
          out.push({
            kind: 'calendar',
            dayStart,
            dayEnd,
            roomStart,
            roomEnd: Math.min(roomCount, roomStart + rowsPerPage),
          });
        }
      }

      return out;
    }

    const chromeHeight = 120;
    const cardMinWidth = 220;
    const cardHeight = 132;

    const columns = clamp(Math.floor((width - 16) / cardMinWidth), 1, 4);
    const rows = clamp(Math.floor((height - chromeHeight) / cardHeight), 1, 6);
    const cardsPerPage = Math.max(1, columns * rows);

    const out: WidgetPage[] = [];

    dayMeta.forEach((_day, dayIndex) => {
      for (let roomStart = 0; roomStart < roomCount; roomStart += cardsPerPage) {
        out.push({
          kind: 'cards',
          dayIndex,
          roomStart,
          roomEnd: Math.min(roomCount, roomStart + cardsPerPage),
          columns,
        });
      }
    });

    return out;
  }, [
    compactMode,
    dayMeta,
    mode,
    slotCount,
    tinyMode,
    visibleRooms.length,
    viewportHeight,
    viewportWidth,
  ]);

  useEffect(() => {
    setPageIndex(0);
  }, [mode, dayMeta.length, visibleRooms.length, size.height, size.width, slotCount]);

  useEffect(() => {
    if (pageIndex < pages.length) return;
    setPageIndex(0);
  }, [pageIndex, pages.length]);

  useEffect(() => {
    if (pages.length <= 1) return;

    const interval = setInterval(() => {
      setPageIndex((prev) => (prev + 1) % pages.length);
    }, rotationSeconds * 1000);

    return () => clearInterval(interval);
  }, [pages.length, rotationSeconds]);

  const activePage = pages[pageIndex] ?? null;

  const pageSummary = useMemo(() => {
    if (!activePage) return '';

    if (activePage.kind === 'grid') {
      const day = dayMeta[activePage.dayIndex];
      const startMinute = openHour * 60 + activePage.slotStart * SLOT_MINUTES;
      const endMinute = openHour * 60 + activePage.slotEnd * SLOT_MINUTES;
      return `${day?.shortLabel ?? ''} · ${formatClock(startMinute)} to ${formatClock(endMinute)}`;
    }

    if (activePage.kind === 'calendar') {
      const firstDay = dayMeta[activePage.dayStart];
      const lastDay = dayMeta[Math.max(activePage.dayStart, activePage.dayEnd - 1)];
      if (!firstDay || !lastDay) return '';
      return firstDay.key === lastDay.key
        ? firstDay.shortLabel
        : `${firstDay.shortLabel} to ${lastDay.shortLabel}`;
    }

    if (activePage.kind === 'compact') {
      const day = dayMeta[activePage.dayIndex];
      return day?.shortLabel ?? '';
    }

    const day = dayMeta[activePage.dayIndex];
    return day?.shortLabel ?? '';
  }, [activePage, dayMeta, openHour]);

  const pageCountText = pages.length > 0 ? `Page ${pageIndex + 1} / ${pages.length}` : 'Page 1 / 1';
  const updatedText = isDemo
    ? 'Sample data'
    : refreshing && response
    ? 'Refreshing…'
    : lastUpdated
      ? `Updated ${lastUpdated.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`
      : 'Waiting for live data';
  const compactTitleSize = clamp(viewportWidth * 0.055, 18, 28);
  const compactDescriptionSize = clamp(viewportWidth * 0.029, 11, 14);
  const compactMetaSize = clamp(viewportWidth * 0.027, 11, 13);
  const descriptionText = compactMode
    ? 'Booked slots count as unavailable.'
    : 'Booked slots shown as unavailable. Rooms not in the grid default to fully unavailable.';

  const dark = themeTone(theme) === 'dark';
  const surface = layerOn(theme, theme.primary, '30');
  const accent = tintOn(surface, theme.accent);
  // The panel sits back from the gradient: darker on a dark display, lighter on a light one.
  const panel = mixColors(dark ? '#000000' : '#ffffff', surface, dark ? 0.2 : 0.4);
  const openText = tintOn(mixColors('#22c55e', panel, 0.18), dark ? '#6ee7b7' : '#047857', 4.8);
  const fullText = tintOn(mixColors('#ef4444', panel, 0.2), dark ? '#fca5a5' : '#b91c1c', 4.8);

  return (
    <div
      ref={containerRef}
      className="w-full h-full p-4 flex flex-col gap-3 overflow-hidden"
      style={{
        background: `linear-gradient(160deg, ${theme.primary}30 0%, ${theme.background}55 100%)`,
      }}
    >
      <div className={compactMode ? 'flex flex-col gap-2' : 'flex items-start gap-3 justify-between'}>
        <div className="min-w-0">
          <h3
            className={`font-bold leading-tight ${compactMode ? 'line-clamp-2' : ''}`}
            style={{
              color: accent,
              fontSize: compactMode ? `${compactTitleSize}px` : undefined,
            }}
          >
            {title}
            {isDemo && (
              <span className="ml-2 inline-block rounded-full bg-white/10 px-2 py-0.5 align-middle text-xs font-normal text-white/70">
                Demo
              </span>
            )}
          </h3>
          <p
            className={`text-white/80 mt-1 ${compactMode ? 'line-clamp-2' : ''}`}
            style={{
              fontSize: compactMode ? `${compactDescriptionSize}px` : undefined,
            }}
          >
            {descriptionText}
          </p>
        </div>

        {compactMode ? (
          <div
            className="flex flex-wrap gap-x-3 gap-y-1 text-white/80"
            style={{ fontSize: `${compactMetaSize}px` }}
          >
            {pageSummary ? <span>{pageSummary}</span> : null}
            <span>{pageCountText}</span>
            <span>{updatedText}</span>
          </div>
        ) : (
          <div className="text-right text-[11px] md:text-xs text-white/80 whitespace-nowrap">
            <div>{pageSummary}</div>
            <div>{pageCountText}</div>
            <div>{updatedText}</div>
          </div>
        )}
      </div>

      {response?.windowEnd && (
        <div className="rounded-lg px-3 py-2 text-xs border" style={{ borderColor: `${theme.accent}66`, backgroundColor: `${theme.accent}1a`, color: tintOn(mixColors(theme.accent, surface, 0.1), theme.accent) }}>
          Requested range touches the LibCal booking window limit (`windowEnd: true`).
        </div>
      )}

      {loading && !response && (
        <div className={`flex-1 rounded-xl border border-white/15 ${dark ? 'bg-black/25' : 'bg-[#fff]/40'} flex items-center justify-center text-white/70 text-sm`}>
          Loading live room availability…
        </div>
      )}

      {isUnavailable && (
        <div className={`flex-1 min-h-0 rounded-xl border border-white/15 ${dark ? 'bg-black/25' : 'bg-[#fff]/40'}`}>
          <SourceUnavailable label="Room availability" detail={error} />
        </div>
      )}

      {response && activePage && (
        <div
          className={`flex-1 min-h-0 rounded-xl border border-white/15 ${dark ? 'bg-black/20' : 'bg-[#fff]/40'} p-2 md:p-3 overflow-hidden`}
          style={{ padding: compactMode ? '10px' : undefined }}
        >
          {activePage.kind === 'compact' && (
            <div className="h-full flex flex-col min-h-0">
              {(() => {
                const day = dayMeta[activePage.dayIndex];
                const roomCards = visibleRooms
                  .slice(activePage.roomStart, activePage.roomEnd)
                  .map((room) => {
                    const metrics = day ? getMetrics(room.id, day.key) : emptyMetrics;
                    return {
                      room,
                      metrics,
                      nextWindow:
                        day ? getNextOpenWindow(metrics, activePage.dayIndex, openHour) : null,
                    };
                  });

                const openingsCount = roomCards.filter(({ metrics }) => metrics.openCount > 0).length;
                const badgeTextSize = clamp(viewportWidth * 0.023, 10, 12);
                const cardTitleSize = clamp(viewportWidth * 0.035, 14, 18);
                const cardBodySize = clamp(viewportWidth * 0.029, 11, 14);
                const cardMetaSize = clamp(viewportWidth * 0.024, 10, 12);

                return (
                  <>
                    <div className="flex flex-wrap gap-1.5 mb-2">
                      <span
                        className="rounded-full px-2 py-1 text-white/80"
                        style={{
                          fontSize: `${badgeTextSize}px`,
                          backgroundColor: 'rgba(34, 197, 94, 0.18)',
                        }}
                      >
                        Green: available
                      </span>
                      <span
                        className="rounded-full px-2 py-1 text-white/80"
                        style={{
                          fontSize: `${badgeTextSize}px`,
                          backgroundColor: 'rgba(239, 68, 68, 0.16)',
                        }}
                      >
                        Red: booked
                      </span>
                      <span
                        className="rounded-full px-2 py-1 text-white/80"
                        style={{
                          fontSize: `${badgeTextSize}px`,
                          background: HATCH_BG,
                        }}
                      >
                        Hatched: past
                      </span>
                      <span
                        className="rounded-full px-2 py-1 text-white/70"
                        style={{
                          fontSize: `${badgeTextSize}px`,
                          backgroundColor: 'color-mix(in srgb, var(--widget-ink) 6%, transparent)',
                        }}
                      >
                        {day?.shortLabel ?? ''} · {describeRoomRange(activePage.roomStart, activePage.roomEnd)}
                      </span>
                    </div>

                    <div
                      className="rounded-lg px-3 py-2.5 mb-2"
                      style={{ backgroundColor: 'color-mix(in srgb, var(--widget-ink) 5%, transparent)' }}
                    >
                      <div
                        className="text-white/90 font-semibold"
                        style={{ fontSize: `${cardBodySize}px` }}
                      >
                        {openingsCount} of {roomCards.length} rooms currently have openings
                      </div>
                      <div
                        className="text-white/80 mt-1"
                        style={{ fontSize: `${cardMetaSize}px` }}
                      >
                        {day?.longLabel ?? ''} summary with next available window per room.
                      </div>
                    </div>

                    <div className="flex flex-col gap-2 flex-1 min-h-0">
                      {roomCards.map(({ room, metrics, nextWindow }) => (
                        <div
                          key={`compact-room-${room.id}`}
                          className="rounded-lg border border-white/12 p-3 flex flex-col gap-2"
                          style={{ backgroundColor: 'color-mix(in srgb, var(--widget-ink) 4%, transparent)' }}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <div
                                className="font-semibold text-white truncate"
                                style={{ fontSize: `${cardTitleSize}px` }}
                              >
                                {room.name}
                              </div>
                              <div
                                className="text-white/70"
                                style={{ fontSize: `${cardMetaSize}px` }}
                              >
                                {room.capacity ? `${room.capacity} seats` : 'Capacity n/a'}
                              </div>
                            </div>
                            <span
                              className="px-2 py-1 rounded-full whitespace-nowrap"
                              style={{
                                fontSize: `${badgeTextSize}px`,
                                backgroundColor:
                                  metrics.openCount > 0
                                    ? 'rgba(34,197,94,0.18)'
                                    : 'rgba(239,68,68,0.18)',
                                color:
                                  metrics.openCount > 0
                                    ? openText
                                    : fullText,
                              }}
                            >
                              {metrics.openCount > 0 ? `${Math.round(metrics.ratio * 100)}% free` : 'Full'}
                            </span>
                          </div>

                          <div
                            className="text-white/80"
                            style={{ fontSize: `${cardBodySize}px` }}
                          >
                            {nextWindow
                              ? `Next: ${formatRange(nextWindow, openHour)}`
                              : activePage.dayIndex === 0
                                ? 'No more openings today'
                                : 'No confirmed openings'}
                          </div>

                          <div
                            className="grid gap-[2px]"
                            style={{ gridTemplateColumns: `repeat(${slotCount}, minmax(0, 1fr))` }}
                          >
                            {metrics.slots.map((isOpen, index) => {
                              const isPast = activePage.dayIndex === 0 && index < processed.pastSlotCutoff;
                              return (
                                <div
                                  key={`${room.id}-compact-mini-${index}`}
                                  className="h-2 rounded-[2px]"
                                  style={{
                                    background: isPast
                                      ? HATCH_BG
                                      : isOpen
                                        ? 'rgba(34, 197, 94, 0.75)'
                                        : 'rgba(239, 68, 68, 0.35)',
                                  }}
                                />
                              );
                            })}
                          </div>
                        </div>
                      ))}
                    </div>
                  </>
                );
              })()}
            </div>
          )}

          {activePage.kind === 'grid' && (
            <div className="h-full flex flex-col min-h-0">
              <div className="flex items-center gap-3 mb-2 text-[11px] md:text-xs text-white/70">
                <span>Green: available</span>
                <span>Red: booked</span>
                <span style={{ background: HATCH_BG, padding: '0 4px', borderRadius: 2 }}>Hatched: past</span>
                <span>
                  {describeRoomRange(activePage.roomStart, activePage.roomEnd)}
                </span>
              </div>

              <div
                className="grid gap-[2px] flex-1 min-h-0"
                style={{
                  gridTemplateColumns: `160px repeat(${activePage.slotEnd - activePage.slotStart}, minmax(0, 1fr))`,
                  gridAutoRows: '30px',
                }}
              >
                <div className="px-2 flex items-center text-[11px] md:text-xs font-semibold text-white/80">
                  Room
                </div>

                {Array.from({ length: activePage.slotEnd - activePage.slotStart }, (_, idx) => {
                  const visibleSlots = activePage.slotEnd - activePage.slotStart;
                  const slotIndex = activePage.slotStart + idx;
                  const minute = openHour * 60 + slotIndex * SLOT_MINUTES;
                  const showLabel = idx % 2 === 0 || activePage.slotEnd - activePage.slotStart <= 10;
                  const useCompactLabels = visibleSlots > 12;
                  return (
                    <div
                      key={`head-${slotIndex}`}
                      className={`text-center text-white/70 px-0.5 whitespace-nowrap ${useCompactLabels ? 'text-[9px] md:text-[10px]' : 'text-[10px] md:text-[11px]'}`}
                    >
                      {showLabel ? formatSlotHeader(minute, useCompactLabels) : ''}
                    </div>
                  );
                })}

                {visibleRooms
                  .slice(activePage.roomStart, activePage.roomEnd)
                  .map((room) => {
                    const day = dayMeta[activePage.dayIndex];
                    const metrics = day ? getMetrics(room.id, day.key) : emptyMetrics;

                    return (
                      <Fragment key={`grid-room-${room.id}`}>
                        <div
                          className="px-2 text-[11px] md:text-xs text-white/80 flex items-center justify-between rounded-sm"
                          style={{ backgroundColor: 'color-mix(in srgb, var(--widget-ink) 4%, transparent)' }}
                        >
                          <span className="truncate">{room.name}</span>
                          <span className="text-white/70 text-[10px]">{room.capacity ? `(${room.capacity})` : ''}</span>
                        </div>

                        {Array.from({ length: activePage.slotEnd - activePage.slotStart }, (_, idx) => {
                          const slotIndex = activePage.slotStart + idx;
                          const isOpen = metrics.slots[slotIndex] ?? false;
                          const isPast = activePage.dayIndex === 0 && slotIndex < processed.pastSlotCutoff;
                          const label = isPast ? 'Past' : isOpen ? 'Available' : 'Booked';
                          return (
                            <div
                              key={`${room.id}-${slotIndex}`}
                              className="rounded-[2px] border border-white/10 overflow-hidden"
                              style={{
                                background: isPast
                                  ? HATCH_BG
                                  : isOpen
                                    ? 'rgba(34, 197, 94, 0.65)'
                                    : 'rgba(239, 68, 68, 0.30)',
                              }}
                              title={`${room.name} • ${formatClock(openHour * 60 + slotIndex * SLOT_MINUTES)} • ${label}`}
                            />
                          );
                        })}
                      </Fragment>
                    );
                  })}
              </div>
            </div>
          )}

          {activePage.kind === 'calendar' && (
            <div className="h-full flex flex-col min-h-0">
              <div className="mb-2 text-[11px] md:text-xs text-white/70">
                Daily summary by room. Cells show free-time percentage and next open window.
              </div>

              <div
                className="grid gap-2 flex-1 min-h-0"
                style={{
                  gridTemplateColumns: `166px repeat(${activePage.dayEnd - activePage.dayStart}, minmax(0, 1fr))`,
                  gridAutoRows: '72px',
                }}
              >
                <div className="px-2 text-xs text-white/80 font-semibold flex items-center">Room</div>

                {dayMeta.slice(activePage.dayStart, activePage.dayEnd).map((day) => (
                  <div key={`header-${day.key}`} className="text-xs text-white/80 font-semibold flex items-center justify-center text-center">
                    {day.shortLabel}
                  </div>
                ))}

                {visibleRooms.slice(activePage.roomStart, activePage.roomEnd).map((room) => (
                  <Fragment key={`calendar-room-${room.id}`}>
                    <div
                      className="rounded-md p-2 text-xs text-white/80"
                      style={{ backgroundColor: 'color-mix(in srgb, var(--widget-ink) 5%, transparent)' }}
                    >
                      <div className="font-semibold truncate">{room.name}</div>
                      <div className="text-white/70 mt-0.5">{room.capacity ? `${room.capacity} seats` : 'Capacity n/a'}</div>
                    </div>

                    {dayMeta.slice(activePage.dayStart, activePage.dayEnd).map((day, dayOffset) => {
                      const globalDayIndex = activePage.dayStart + dayOffset;
                      const metrics = getMetrics(room.id, day.key);
                      const nextWindow = getNextOpenWindow(metrics, globalDayIndex, openHour);
                      const freeHours = (metrics.openCount * SLOT_MINUTES) / 60;

                      return (
                        <div
                          key={`${room.id}-${day.key}`}
                          className="rounded-md p-2 border border-white/10"
                          style={{ backgroundColor: availabilityColor(metrics.ratio) }}
                        >
                          <div className="text-sm font-semibold text-white">
                            {Math.round(metrics.ratio * 100)}% free
                          </div>
                          <div className="text-[11px] text-white/70">{freeHours.toFixed(1)} open hrs</div>
                          <div className="text-[10px] text-white/70 mt-1 line-clamp-1">
                            {nextWindow ? formatRange(nextWindow, openHour) : 'No confirmed opening'}
                          </div>
                        </div>
                      );
                    })}
                  </Fragment>
                ))}
              </div>
            </div>
          )}

          {activePage.kind === 'cards' && (
            <div className="h-full flex flex-col min-h-0">
              <div className="mb-2 text-[11px] md:text-xs text-white/70">
                Room cards for {dayMeta[activePage.dayIndex]?.longLabel ?? ''}
              </div>

              <div
                className="grid gap-2 flex-1 min-h-0"
                style={{
                  gridTemplateColumns: `repeat(${activePage.columns}, minmax(0, 1fr))`,
                  gridAutoRows: '132px',
                }}
              >
                {visibleRooms
                  .slice(activePage.roomStart, activePage.roomEnd)
                  .map((room) => {
                    const day = dayMeta[activePage.dayIndex];
                    const metrics = day ? getMetrics(room.id, day.key) : emptyMetrics;
                    const nextWindow = getNextOpenWindow(metrics, activePage.dayIndex, openHour);
                    const freeHours = (metrics.openCount * SLOT_MINUTES) / 60;

                    return (
                      <div
                        key={`${room.id}-card`}
                        className="rounded-lg border border-white/15 p-2.5 flex flex-col"
                        style={{ backgroundColor: 'color-mix(in srgb, var(--widget-ink) 4%, transparent)' }}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="text-sm font-semibold text-white truncate">{room.name}</div>
                            <div className="text-[11px] text-white/80">{room.capacity ? `${room.capacity} seats` : 'Capacity n/a'}</div>
                          </div>
                          <span
                            className="text-[10px] px-2 py-1 rounded-full"
                            style={{
                              backgroundColor: metrics.openCount > 0 ? 'rgba(34,197,94,0.18)' : 'rgba(239,68,68,0.2)',
                              color: metrics.openCount > 0 ? openText : fullText,
                            }}
                          >
                            {metrics.openCount > 0 ? 'Openings' : 'Full'}
                          </span>
                        </div>

                        <div className="mt-2 text-xs text-white/80">
                          {Math.round(metrics.ratio * 100)}% free · {freeHours.toFixed(1)} hrs open
                        </div>
                        <div className="text-[11px] text-white/80 mt-1 line-clamp-1">
                          {nextWindow ? `Next: ${formatRange(nextWindow, openHour)}` : 'No confirmed opening today'}
                        </div>

                        <div
                          className="mt-auto grid gap-[1px]"
                          style={{ gridTemplateColumns: `repeat(${slotCount}, minmax(0, 1fr))` }}
                        >
                          {metrics.slots.map((isOpen, index) => {
                            const isPast = activePage.dayIndex === 0 && index < processed.pastSlotCutoff;
                            return (
                            <div
                              key={`${room.id}-mini-${index}`}
                              className="h-1 rounded-[1px]"
                              style={{
                                background: isPast
                                  ? HATCH_BG
                                  : isOpen
                                    ? 'rgba(34, 197, 94, 0.75)'
                                    : 'rgba(239, 68, 68, 0.35)',
                              }}
                            />
                            );
                          })}
                        </div>
                      </div>
                    );
                  })}
              </div>
            </div>
          )}
        </div>
      )}

      {error && response && (
        <div className="text-[11px] md:text-xs" style={{ color: tintOn(surface, dark ? '#fecaca' : '#b91c1c') }}>Last refresh error: {error}</div>
      )}
    </div>
  );
}

