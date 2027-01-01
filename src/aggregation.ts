import { normalizeTag, tagKey } from './timer';
import type {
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

/**
 * Returns the local calendar range [start, end) for the requested period.
 * Uses local year/month/day Date constructors so DST transitions are handled
 * accurately (23h spring-forward and 25h fall-back days).
 */
export function getPeriodRange(
  period: Period,
  now: number = Date.now(),
): DateRange {
  const date = new Date(now);
  const year = date.getFullYear();
  const month = date.getMonth();
  const day = date.getDate();

  switch (period) {
    case 'today': {
      return {
        start: new Date(year, month, day, 0, 0, 0, 0).getTime(),
        end: new Date(year, month, day + 1, 0, 0, 0, 0).getTime(),
      };
    }
    case 'week': {
      // JavaScript getDay(): Sun=0, Mon=1, ..., Sat=6
      // Offset from Monday: Mon=0, Tue=1, ..., Sun=6
      const daysSinceMonday = (date.getDay() + 6) % 7;
      return {
        start: new Date(year, month, day - daysSinceMonday, 0, 0, 0, 0).getTime(),
        end: new Date(
          year,
          month,
          day - daysSinceMonday + 7,
          0,
          0,
          0,
          0,
        ).getTime(),
      };
    }
    case 'month': {
      return {
        start: new Date(year, month, 1, 0, 0, 0, 0).getTime(),
        end: new Date(year, month + 1, 1, 0, 0, 0, 0).getTime(),
      };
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
 * Aggregates tracked time per tag for the specified period.
 * Includes both completed sessions and the current active session.
 */
export function aggregatePeriod(
  state: TrackerState,
  period: Period,
  now: number = Date.now(),
): PeriodStats {
  const { start: rangeStart, end: rangeEnd } = getPeriodRange(period, now);

  const sessions: Session[] = state.activeSession
    ? [...state.completedSessions, state.activeSession]
    : state.completedSessions;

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

/**
 * Formats a duration for statistics views:
 * - 0ms        -> "0m"
 * - 1..59s     -> "< 1m"
 * - 45m        -> "45m"
 * - 2h 0m      -> "2h"
 * - 3h 24m     -> "3h 24m"
 */
export function formatDuration(ms: number): string {
  const safeMs = Math.max(0, ms);
  if (safeMs === 0) return '0m';

  const totalMinutes = Math.floor(safeMs / 60_000);
  if (totalMinutes === 0) return '< 1m';

  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;

  if (hours === 0) return `${minutes}m`;
  if (minutes === 0) return `${hours}h`;
  return `${hours}h ${minutes}m`;
}

