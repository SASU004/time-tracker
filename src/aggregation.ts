import { getTagColor } from './colors';
import {
  computeIntervalsMs,
  getSessionStatus,
  normalizeTag,
  tagKey,
} from './timer';
import type {
  BucketSegment,
  ChartBucket,
  ChartData,
  HistoryDateGroup,
  HistoryEntry,
  Period,
  PeriodStats,
  Session,
  TagAggregate,
  TrackerState,
} from './types';

export interface DateRange {
  start: number;
  end: number;
}

const WEEKDAY_LONG = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
] as const;

const WEEKDAY_SHORT = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as const;

const MONTH_LONG = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
] as const;

const MONTH_SHORT = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
] as const;

function getAllSessions(state: TrackerState): Session[] {
  return state.activeSession
    ? [...state.completedSessions, state.activeSession]
    : state.completedSessions;
}

function localDateKey(timestamp: number): string {
  const d = new Date(timestamp);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function localMidnight(year: number, month: number, day: number): number {
  return new Date(year, month, day, 0, 0, 0, 0).getTime();
}

/**
 * Returns the local calendar range [start, end) for the requested period.
 * Uses local year/month/day Date constructors so DST transitions are handled
 * accurately (23h spring-forward and 25h fall-back days).
 */
export function getPeriodRange(
  period: Period,
  anchor: number = Date.now(),
): DateRange {
  const date = new Date(anchor);
  const year = date.getFullYear();
  const month = date.getMonth();
  const day = date.getDate();

  switch (period) {
    case 'day': {
      return {
        start: localMidnight(year, month, day),
        end: localMidnight(year, month, day + 1),
      };
    }
    case 'week': {
      // JavaScript getDay(): Sun=0, Mon=1, ..., Sat=6
      // Offset from Monday: Mon=0, Tue=1, ..., Sun=6
      const daysSinceMonday = (date.getDay() + 6) % 7;
      return {
        start: localMidnight(year, month, day - daysSinceMonday),
        end: localMidnight(year, month, day - daysSinceMonday + 7),
      };
    }
    case 'month': {
      return {
        start: localMidnight(year, month, 1),
        end: localMidnight(year, month + 1, 1),
      };
    }
    case 'year': {
      return {
        start: localMidnight(year, 0, 1),
        end: localMidnight(year + 1, 0, 1),
      };
    }
  }
}

/**
 * Moves the anchor timestamp backward or forward by `delta` periods.
 * Uses safe first-of-month/year anchors to prevent calendar overflow (e.g. Jan 31 -> Feb).
 */
export function shiftPeriodAnchor(
  period: Period,
  anchor: number,
  delta: number,
): number {
  const d = new Date(anchor);
  const year = d.getFullYear();
  const month = d.getMonth();
  const day = d.getDate();

  switch (period) {
    case 'day':
      return localMidnight(year, month, day + delta);
    case 'week': {
      const daysSinceMonday = (d.getDay() + 6) % 7;
      return localMidnight(year, month, day - daysSinceMonday + delta * 7);
    }
    case 'month':
      return localMidnight(year, month + delta, 1);
    case 'year':
      return localMidnight(year + delta, 0, 1);
  }
}

/**
 * Returns true if stepping forward one period from `anchor` does not enter a
 * future period relative to `now`.
 */
export function canNavigateForward(
  period: Period,
  anchor: number,
  now: number = Date.now(),
): boolean {
  const currentRange = getPeriodRange(period, anchor);
  const nowRange = getPeriodRange(period, now);
  return currentRange.start < nowRange.start;
}

/**
 * Formats the centered date range label shown under the period tabs.
 */
export function formatPeriodLabel(
  period: Period,
  anchor: number,
  now: number = Date.now(),
): string {
  const range = getPeriodRange(period, anchor);
  const startDate = new Date(range.start);
  const endDate = new Date(range.end - 1);
  const currentYear = new Date(now).getFullYear();

  switch (period) {
    case 'day': {
      const weekday = WEEKDAY_LONG[startDate.getDay()]!;
      const monthName = MONTH_LONG[startDate.getMonth()]!;
      return `${weekday}, ${startDate.getDate()} ${monthName} ${startDate.getFullYear()}`;
    }
    case 'week': {
      const startMonth = MONTH_LONG[startDate.getMonth()]!;
      const endMonth = MONTH_LONG[endDate.getMonth()]!;
      const sameYear = startDate.getFullYear() === endDate.getFullYear();
      const showYear =
        !sameYear || endDate.getFullYear() !== currentYear;

      if (!sameYear) {
        return `${startDate.getDate()} ${startMonth} ${startDate.getFullYear()} – ${endDate.getDate()} ${endMonth} ${endDate.getFullYear()}`;
      }
      const suffix = showYear ? ` ${endDate.getFullYear()}` : '';
      return `${startDate.getDate()} ${startMonth} – ${endDate.getDate()} ${endMonth}${suffix}`;
    }
    case 'month': {
      const monthName = MONTH_LONG[startDate.getMonth()]!;
      const showYear = startDate.getFullYear() !== currentYear;
      const suffix = showYear ? ` ${startDate.getFullYear()}` : '';
      return `1 ${monthName} – ${endDate.getDate()} ${monthName}${suffix}`;
    }
    case 'year': {
      return `1 January – 31 December ${startDate.getFullYear()}`;
    }
  }
}

/**
 * Computes active milliseconds of a session that overlap [rangeStart, rangeEnd).
 * Only counts active intervals (paused time is excluded).
 */
export function getSessionOverlapMs(
  session: Session,
  rangeStart: number,
  rangeEnd: number,
  now: number = Date.now(),
): number {
  let total = 0;

  for (const interval of session.intervals) {
    const intervalStart = interval.start;
    const intervalEnd = interval.end ?? now;

    if (intervalEnd <= intervalStart) continue;

    const overlapStart = Math.max(intervalStart, rangeStart);
    const overlapEnd = Math.min(intervalEnd, rangeEnd);

    if (overlapEnd > overlapStart) {
      total += overlapEnd - overlapStart;
    }
  }

  return total;
}

/**
 * Computes total all-time active tracked duration across completed and active sessions.
 */
export function computeAllTimeTotalMs(
  state: TrackerState,
  now: number = Date.now(),
): number {
  let total = 0;
  for (const session of getAllSessions(state)) {
    total += computeIntervalsMs(session.intervals, now);
  }
  return total;
}

/**
 * Builds the latest display label for each normalized tag key.
 */
function buildTagDisplayNames(sessions: readonly Session[]): Map<string, string> {
  const latest = new Map<string, { tag: string; startedAt: number }>();

  for (const session of sessions) {
    const key = tagKey(session.tag);
    if (!key) continue;

    const displayTag = normalizeTag(session.tag);
    const existing = latest.get(key);
    if (!existing || session.startedAt >= existing.startedAt) {
      latest.set(key, { tag: displayTag, startedAt: session.startedAt });
    }
  }

  const names = new Map<string, string>();
  for (const [key, value] of latest.entries()) {
    names.set(key, value.tag);
  }
  return names;
}

/**
 * Aggregates tracked time per tag for the specified period and anchor date.
 * Includes both completed sessions and the current active session.
 */
export function aggregatePeriod(
  state: TrackerState,
  period: Period,
  anchor: number = Date.now(),
  now: number = anchor,
): PeriodStats {
  const { start: rangeStart, end: rangeEnd } = getPeriodRange(period, anchor);
  const sessions = getAllSessions(state);
  const grouped = new Map<
    string,
    { tag: string; totalMs: number; latestStartedAt: number }
  >();

  let totalMs = 0;

  for (const session of sessions) {
    const overlapMs = getSessionOverlapMs(session, rangeStart, rangeEnd, now);
    if (overlapMs <= 0) continue;

    const key = tagKey(session.tag);
    if (key.length === 0) continue;

    const displayTag = normalizeTag(session.tag);
    const existing = grouped.get(key);

    if (existing) {
      existing.totalMs += overlapMs;
      if (session.startedAt >= existing.latestStartedAt) {
        existing.tag = displayTag;
        existing.latestStartedAt = session.startedAt;
      }
    } else {
      grouped.set(key, {
        tag: displayTag,
        totalMs: overlapMs,
        latestStartedAt: session.startedAt,
      });
    }

    totalMs += overlapMs;
  }

  const tags: TagAggregate[] = Array.from(grouped.entries())
    .map(([key, value]) => ({
      key,
      tag: value.tag,
      totalMs: value.totalMs,
    }))
    .sort((a, b) => {
      if (b.totalMs !== a.totalMs) return b.totalMs - a.totalMs;
      return a.tag.localeCompare(b.tag);
    });

  return {
    period,
    rangeStart,
    rangeEnd,
    totalMs,
    tags,
  };
}

function formatHourShort(hour: number): string {
  if (hour === 0) return '12 am';
  if (hour < 12) return `${hour} am`;
  if (hour === 12) return '12 pm';
  return `${hour - 12} pm`;
}

function createPeriodBuckets(period: Period, range: DateRange): ChartBucket[] {
  const startDate = new Date(range.start);
  const year = startDate.getFullYear();
  const month = startDate.getMonth();
  const day = startDate.getDate();
  const buckets: ChartBucket[] = [];

  if (period === 'day') {
    for (let hour = 0; hour < 24; hour++) {
      const start = new Date(year, month, day, hour, 0, 0, 0).getTime();
      const end = new Date(year, month, day, hour + 1, 0, 0, 0).getTime();
      const label = formatHourShort(hour);
      const nextLabel = formatHourShort((hour + 1) % 24);
      buckets.push({
        index: hour,
        label,
        fullLabel: `${label} – ${nextLabel}`,
        start,
        end,
        totalMs: 0,
        segments: [],
      });
    }
    return buckets;
  }

  if (period === 'week') {
    for (let i = 0; i < 7; i++) {
      const start = localMidnight(year, month, day + i);
      const end = localMidnight(year, month, day + i + 1);
      const d = new Date(start);
      const shortName = WEEKDAY_SHORT[i]!;
      const monthShort = MONTH_SHORT[d.getMonth()]!;
      buckets.push({
        index: i,
        label: shortName,
        fullLabel: `${shortName}, ${d.getDate()} ${monthShort}`,
        start,
        end,
        totalMs: 0,
        segments: [],
      });
    }
    return buckets;
  }

  if (period === 'month') {
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const monthLong = MONTH_LONG[month]!;
    for (let d = 1; d <= daysInMonth; d++) {
      const start = localMidnight(year, month, d);
      const end = localMidnight(year, month, d + 1);
      buckets.push({
        index: d - 1,
        label: String(d),
        fullLabel: `${d} ${monthLong}`,
        start,
        end,
        totalMs: 0,
        segments: [],
      });
    }
    return buckets;
  }

  // Year: 12 monthly buckets
  for (let m = 0; m < 12; m++) {
    const start = localMidnight(year, m, 1);
    const end = localMidnight(year, m + 1, 1);
    buckets.push({
      index: m,
      label: MONTH_SHORT[m]!,
      fullLabel: `${MONTH_LONG[m]!} ${year}`,
      start,
      end,
      totalMs: 0,
      segments: [],
    });
  }
  return buckets;
}

/**
 * Builds stacked bar chart data for the selected period.
 * Every active interval is split accurately across bucket boundaries so totals
 * always match `aggregatePeriod`.
 */
export function buildBucketChartData(
  state: TrackerState,
  period: Period,
  anchor: number,
  now: number,
  colorMap: ReadonlyMap<string, string>,
): ChartData {
  const range = getPeriodRange(period, anchor);
  const buckets = createPeriodBuckets(period, range);
  const sessions = getAllSessions(state);
  const displayNames = buildTagDisplayNames(sessions);

  const bucketTagMaps: Array<Map<string, number>> = buckets.map(() => new Map());

  for (const session of sessions) {
    const key = tagKey(session.tag);
    if (!key) continue;

    for (const interval of session.intervals) {
      const intStart = Math.max(interval.start, range.start);
      const intEnd = Math.min(interval.end ?? now, range.end);
      if (intEnd <= intStart) continue;

      for (let i = 0; i < buckets.length; i++) {
        const bucket = buckets[i]!;
        if (bucket.end <= intStart) continue;
        if (bucket.start >= intEnd) break;

        const overlapStart = Math.max(intStart, bucket.start);
        const overlapEnd = Math.min(intEnd, bucket.end);
        const overlapMs = overlapEnd - overlapStart;

        if (overlapMs > 0) {
          const map = bucketTagMaps[i]!;
          map.set(key, (map.get(key) ?? 0) + overlapMs);
        }
      }
    }
  }

  let totalMs = 0;
  let maxBucketMs = 0;
  let activeBucketCount = 0;

  for (let i = 0; i < buckets.length; i++) {
    const bucket = buckets[i]!;
    const tagMap = bucketTagMaps[i]!;
    const segments: BucketSegment[] = Array.from(tagMap.entries())
      .map(([key, ms]) => ({
        key,
        tag: displayNames.get(key) ?? key,
        color: getTagColor(colorMap, key),
        ms,
      }))
      // Place larger segment at the bottom for clean, balanced stacks
      .sort((a, b) => {
        if (b.ms !== a.ms) return b.ms - a.ms;
        return a.tag.localeCompare(b.tag);
      });

    const bucketTotal = segments.reduce((sum, s) => sum + s.ms, 0);
    bucket.segments = segments;
    bucket.totalMs = bucketTotal;

    totalMs += bucketTotal;
    if (bucketTotal > maxBucketMs) maxBucketMs = bucketTotal;
    if (bucketTotal > 0) activeBucketCount += 1;
  }

  const averageActiveMs =
    activeBucketCount > 0 ? totalMs / activeBucketCount : 0;

  return {
    period,
    buckets,
    totalMs,
    maxBucketMs,
    activeBucketCount,
    averageActiveMs,
  };
}

function formatClock12(timestamp: number): string {
  const d = new Date(timestamp);
  const hours = d.getHours();
  const minutes = String(d.getMinutes()).padStart(2, '0');
  const suffix = hours >= 12 ? 'PM' : 'AM';
  const hour12 = hours % 12 === 0 ? 12 : hours % 12;
  return `${hour12}:${minutes} ${suffix}`;
}

function formatHistoryDateHeading(timestamp: number): string {
  const d = new Date(timestamp);
  const day = d.getDate();
  const month = MONTH_SHORT[d.getMonth()]!;
  const year = String(d.getFullYear()).slice(-2);
  return `${day} ${month} ${year}`;
}

function formatSessionTimeRange(
  startedAt: number,
  endedAt: number | null,
  isActive: boolean,
): string {
  const startText = formatClock12(startedAt);
  if (isActive || endedAt === null) {
    return `${startText} – Now`;
  }

  const endText = formatClock12(endedAt);
  const sameDay = localDateKey(startedAt) === localDateKey(endedAt);
  if (sameDay) {
    return `${startText} – ${endText}`;
  }

  const endDate = new Date(endedAt);
  return `${startText} – ${endText} (${endDate.getDate()} ${MONTH_SHORT[endDate.getMonth()]!})`;
}

/**
 * Returns individual sessions overlapping the selected period, grouped by
 * local date (newest date and newest session first).
 */
export function buildHistoryGroups(
  state: TrackerState,
  period: Period,
  anchor: number,
  now: number,
  colorMap: ReadonlyMap<string, string>,
): HistoryDateGroup[] {
  const range = getPeriodRange(period, anchor);
  const sessions = getAllSessions(state);
  const groupMap = new Map<string, HistoryDateGroup>();

  for (const session of sessions) {
    const overlapMs = getSessionOverlapMs(session, range.start, range.end, now);
    if (overlapMs <= 0) continue;

    // Place session under its start date if within range, otherwise under the
    // first day it overlaps inside the selected period (e.g. a midnight-crossing
    // session when viewing the next day).
    const groupTimestamp =
      session.startedAt >= range.start && session.startedAt < range.end
        ? session.startedAt
        : range.start;

    const gDate = new Date(groupTimestamp);
    const dateKey = localDateKey(groupTimestamp);
    const sortKey = localMidnight(
      gDate.getFullYear(),
      gDate.getMonth(),
      gDate.getDate(),
    );

    const isActive = state.activeSession?.id === session.id;
    const isRunning = isActive && getSessionStatus(session) === 'running';
    const key = tagKey(session.tag);

    const entry: HistoryEntry = {
      id: session.id,
      key,
      tag: normalizeTag(session.tag),
      color: getTagColor(colorMap, key),
      startedAt: session.startedAt,
      endedAt: session.endedAt,
      isActive,
      isRunning,
      durationMs: computeIntervalsMs(session.intervals, now),
      timeRangeLabel: formatSessionTimeRange(
        session.startedAt,
        session.endedAt,
        isActive,
      ),
    };

    const existing = groupMap.get(dateKey);
    if (existing) {
      existing.entries.push(entry);
    } else {
      groupMap.set(dateKey, {
        dateKey,
        dateLabel: formatHistoryDateHeading(groupTimestamp),
        sortKey,
        entries: [entry],
      });
    }
  }

  const groups = Array.from(groupMap.values()).sort(
    (a, b) => b.sortKey - a.sortKey,
  );

  for (const group of groups) {
    group.entries.sort((a, b) => b.startedAt - a.startedAt);
  }

  return groups;
}

/**
 * Formats large metric numbers into structured parts so numbers can be rendered
 * larger than the uppercase H/M unit suffixes (e.g. "40 H 11 M").
 */
export function formatMetricParts(
  ms: number,
): Array<{ value: string; unit: 'H' | 'M' }> {
  const totalMinutes = Math.floor(Math.max(0, ms) / 60_000);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;

  if (hours === 0) {
    return [{ value: String(minutes), unit: 'M' }];
  }
  return [
    { value: String(hours), unit: 'H' },
    { value: String(minutes), unit: 'M' },
  ];
}

/**
 * Formats a compact duration for donut center and tooltips:
 * - 0ms      -> "0 m"
 * - 1..59s   -> "< 1 m"
 * - 45m      -> "45 m"
 * - 2h       -> "2 h"
 * - 1h 36m   -> "1 h 36 m"
 */
export function formatDuration(ms: number): string {
  const safeMs = Math.max(0, ms);
  if (safeMs === 0) return '0 m';

  const totalMinutes = Math.floor(safeMs / 60_000);
  if (totalMinutes === 0) return '< 1 m';

  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;

  if (hours === 0) return `${minutes} m`;
  if (minutes === 0) return `${hours} h`;
  return `${hours} h ${minutes} m`;
}

/**
 * Formats average active bucket duration with second precision when under 1h
 * (matching the reference style: "45 m 43 s", "48 m 7 s", "1 h 12 m").
 */
export function formatAverageDuration(ms: number): string {
  const totalSeconds = Math.floor(Math.max(0, ms) / 1000);
  if (totalSeconds === 0) return '0 s';

  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;

  if (hours > 0) {
    return minutes > 0 ? `${hours} h ${minutes} m` : `${hours} h`;
  }
  if (minutes > 0) {
    return seconds > 0 ? `${minutes} m ${seconds} s` : `${minutes} m`;
  }
  return `${seconds} s`;
}
