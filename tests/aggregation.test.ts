import { describe, expect, it } from 'vitest';
import {
  aggregatePeriod,
  formatDuration,
  getPeriodRange,
} from '../src/aggregation';
import { createEmptyState, startSession } from '../src/timer';
import type { Session, TrackerState } from '../src/types';

const MIN = 60_000;
const HOUR = 60 * MIN;

function localMs(
  year: number,
  month: number, // 1-indexed for readability
  day: number,
  hour = 0,
  minute = 0,
  second = 0,
): number {
  return new Date(year, month - 1, day, hour, minute, second, 0).getTime();
}

function makeCompletedSession(
  id: string,
  tag: string,
  intervals: Array<[number, number]>,
): Session {
  const mapped = intervals.map(([start, end]) => ({ start, end }));
  const totalActiveMs = mapped.reduce((sum, i) => sum + (i.end - i.start), 0);
  return {
    id,
    tag,
    startedAt: mapped[0]!.start,
    endedAt: mapped[mapped.length - 1]!.end,
    intervals: mapped,
    totalActiveMs,
  };
}

describe('getPeriodRange', () => {
  it('computes today as local [00:00, next 00:00)', () => {
    const now = localMs(2027, 3, 10, 15, 30);
    const range = getPeriodRange('today', now);
    expect(range.start).toBe(localMs(2027, 3, 10, 0, 0));
    expect(range.end).toBe(localMs(2027, 3, 11, 0, 0));
  });

  it('starts weeks on Monday (including on Sunday)', () => {
    // 2027-03-08 is Monday, 2027-03-14 is Sunday
    const monday = localMs(2027, 3, 8, 9, 0);
    const wednesday = localMs(2027, 3, 10, 14, 0);
    const sunday = localMs(2027, 3, 14, 23, 59);

    const expectedStart = localMs(2027, 3, 8, 0, 0);
    const expectedEnd = localMs(2027, 3, 15, 0, 0);

    expect(getPeriodRange('week', monday)).toEqual({
      start: expectedStart,
      end: expectedEnd,
    });
    expect(getPeriodRange('week', wednesday)).toEqual({
      start: expectedStart,
      end: expectedEnd,
    });
    expect(getPeriodRange('week', sunday)).toEqual({
      start: expectedStart,
      end: expectedEnd,
    });
  });

  it('computes calendar month boundaries including leap years', () => {
    const febLeap = getPeriodRange('month', localMs(2028, 2, 20, 12, 0));
    expect(febLeap.start).toBe(localMs(2028, 2, 1, 0, 0));
    expect(febLeap.end).toBe(localMs(2028, 3, 1, 0, 0));

    const febNonLeap = getPeriodRange('month', localMs(2027, 2, 20, 12, 0));
    expect(febNonLeap.start).toBe(localMs(2027, 2, 1, 0, 0));
    expect(febNonLeap.end).toBe(localMs(2027, 3, 1, 0, 0));

    const dec = getPeriodRange('month', localMs(2027, 12, 31, 23, 59));
    expect(dec.start).toBe(localMs(2027, 12, 1, 0, 0));
    expect(dec.end).toBe(localMs(2028, 1, 1, 0, 0));
  });
});

describe('aggregatePeriod', () => {
  it('splits sessions crossing midnight correctly', () => {
    const session = makeCompletedSession('s1', 'Coding', [
      [localMs(2027, 3, 9, 23, 0), localMs(2027, 3, 10, 1, 30)],
    ]);
    const state: TrackerState = {
      activeSession: null,
      completedSessions: [session],
    };

    const yesterday = aggregatePeriod(state, 'today', localMs(2027, 3, 9, 23, 30));
    expect(yesterday.totalMs).toBe(1 * HOUR);

    const today = aggregatePeriod(state, 'today', localMs(2027, 3, 10, 12, 0));
    expect(today.totalMs).toBe(1 * HOUR + 30 * MIN);
  });

  it('splits sessions crossing Monday week boundaries correctly', () => {
    // 2027-03-07 is Sunday, 2027-03-08 is Monday
    const session = makeCompletedSession('s1', 'Study', [
      [localMs(2027, 3, 7, 22, 30), localMs(2027, 3, 8, 2, 0)],
    ]);
    const state: TrackerState = {
      activeSession: null,
      completedSessions: [session],
    };

    const prevWeek = aggregatePeriod(state, 'week', localMs(2027, 3, 7, 23, 0));
    expect(prevWeek.totalMs).toBe(90 * MIN);

    const thisWeek = aggregatePeriod(state, 'week', localMs(2027, 3, 8, 10, 0));
    expect(thisWeek.totalMs).toBe(2 * HOUR);
  });

  it('splits sessions crossing month boundaries correctly', () => {
    const session = makeCompletedSession('s1', 'Research', [
      [localMs(2027, 1, 31, 23, 15), localMs(2027, 2, 1, 0, 45)],
    ]);
    const state: TrackerState = {
      activeSession: null,
      completedSessions: [session],
    };

    const january = aggregatePeriod(state, 'month', localMs(2027, 1, 15));
    expect(january.totalMs).toBe(45 * MIN);

    const february = aggregatePeriod(state, 'month', localMs(2027, 2, 15));
    expect(february.totalMs).toBe(45 * MIN);
  });

  it('groups tags ignoring case and outer whitespace and sorts highest first', () => {
    const state: TrackerState = {
      activeSession: null,
      completedSessions: [
        makeCompletedSession('s1', '  study ', [
          [localMs(2027, 3, 10, 8, 0), localMs(2027, 3, 10, 9, 0)],
        ]),
        makeCompletedSession('s2', 'Coding', [
          [localMs(2027, 3, 10, 9, 0), localMs(2027, 3, 10, 12, 0)],
        ]),
        makeCompletedSession('s3', 'STUDY', [
          [localMs(2027, 3, 10, 12, 0), localMs(2027, 3, 10, 13, 30)],
        ]),
        makeCompletedSession('s4', 'Exercise', [
          [localMs(2027, 3, 10, 14, 0), localMs(2027, 3, 10, 14, 45)],
        ]),
      ],
    };

    const stats = aggregatePeriod(state, 'today', localMs(2027, 3, 10, 18, 0));
    expect(stats.totalMs).toBe(6 * HOUR + 15 * MIN);
    expect(stats.tags).toEqual([
      { key: 'coding', tag: 'Coding', totalMs: 3 * HOUR },
      { key: 'study', tag: 'STUDY', totalMs: 2 * HOUR + 30 * MIN },
      { key: 'exercise', tag: 'Exercise', totalMs: 45 * MIN },
    ]);
  });

  it('excludes paused intervals completely', () => {
    const session = makeCompletedSession('s1', 'Coding', [
      [localMs(2027, 3, 10, 9, 0), localMs(2027, 3, 10, 9, 30)],
      // 1 hour paused gap
      [localMs(2027, 3, 10, 10, 30), localMs(2027, 3, 10, 11, 15)],
    ]);
    const state: TrackerState = {
      activeSession: null,
      completedSessions: [session],
    };

    const stats = aggregatePeriod(state, 'today', localMs(2027, 3, 10, 15, 0));
    expect(stats.totalMs).toBe(75 * MIN);
  });

  it('includes the currently running active session', () => {
    const now = localMs(2027, 3, 10, 11, 0);
    let state = createEmptyState();
    state = {
      activeSession: null,
      completedSessions: [
        makeCompletedSession('s1', 'Coding', [
          [localMs(2027, 3, 10, 9, 0), localMs(2027, 3, 10, 10, 0)],
        ]),
      ],
    };
    state = startSession(state, 'coding', localMs(2027, 3, 10, 10, 30), 's2');

    const stats = aggregatePeriod(state, 'today', now);
    expect(stats.totalMs).toBe(90 * MIN);
    expect(stats.tags).toEqual([
      { key: 'coding', tag: 'coding', totalMs: 90 * MIN },
    ]);
  });

  it('handles DST transitions using local midnight timestamps and exact UTC overlap', () => {
    // Verify that getPeriodRange uses exact local calendar midnights and that
    // elapsed duration equals real UTC milliseconds elapsed even if the local
    // day length is 23h or 25h.
    const dayStart = localMs(2027, 3, 14, 0, 0);
    const nextDayStart = localMs(2027, 3, 15, 0, 0);
    const span = nextDayStart - dayStart;

    const session = makeCompletedSession('dst', 'Study', [
      [dayStart, nextDayStart],
    ]);
    const state: TrackerState = {
      activeSession: null,
      completedSessions: [session],
    };

    const stats = aggregatePeriod(state, 'today', dayStart + HOUR);
    expect(stats.totalMs).toBe(span);
  });
});

describe('formatDuration', () => {
  it('formats durations cleanly for statistics display', () => {
    expect(formatDuration(0)).toBe('0m');
    expect(formatDuration(15_000)).toBe('< 1m');
    expect(formatDuration(59_999)).toBe('< 1m');
    expect(formatDuration(60_000)).toBe('1m');
    expect(formatDuration(45 * MIN)).toBe('45m');
    expect(formatDuration(2 * HOUR)).toBe('2h');
    expect(formatDuration(3 * HOUR + 24 * MIN)).toBe('3h 24m');
  });
});

