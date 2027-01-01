import { describe, expect, it } from 'vitest';
import {
  aggregatePeriod,
  buildBucketChartData,
  buildHistoryGroups,
  canNavigateForward,
  computeAllTimeTotalMs,
  formatAverageDuration,
  formatDuration,
  formatMetricParts,
  formatPeriodLabel,
  getPeriodRange,
  shiftPeriodAnchor,
} from '../src/aggregation';
import { assignTagColors, getTagColor } from '../src/colors';
import { pauseSession, startSession } from '../src/timer';
import type { Session, TrackerState } from '../src/types';

const SEC = 1000;
const MIN = 60 * SEC;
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
  it('computes day as local [00:00, next 00:00)', () => {
    const now = localMs(2027, 3, 10, 15, 30);
    const range = getPeriodRange('day', now);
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

  it('computes calendar year boundaries', () => {
    const yearRange = getPeriodRange('year', localMs(2026, 11, 7, 12, 0));
    expect(yearRange.start).toBe(localMs(2026, 1, 1, 0, 0));
    expect(yearRange.end).toBe(localMs(2027, 1, 1, 0, 0));
  });
});

describe('period navigation', () => {
  it('shifts anchors safely across day, week, month (Jan 31 -> Feb), and year', () => {
    const jan31 = localMs(2027, 1, 31, 18, 0);
    const febAnchor = shiftPeriodAnchor('month', jan31, 1);
    expect(new Date(febAnchor).getFullYear()).toBe(2027);
    expect(new Date(febAnchor).getMonth()).toBe(1); // February, NOT March
    expect(new Date(febAnchor).getDate()).toBe(1);

    const prevDay = shiftPeriodAnchor('day', jan31, -1);
    expect(prevDay).toBe(localMs(2027, 1, 30, 0, 0));

    const prevWeek = shiftPeriodAnchor('week', localMs(2027, 3, 10, 12, 0), -1);
    expect(prevWeek).toBe(localMs(2027, 3, 1, 0, 0));

    const prevYear = shiftPeriodAnchor('year', localMs(2026, 11, 7, 12, 0), -1);
    expect(prevYear).toBe(localMs(2025, 1, 1, 0, 0));
  });

  it('disables forward navigation into future periods', () => {
    const now = localMs(2026, 11, 7, 15, 0);
    expect(canNavigateForward('day', now, now)).toBe(false);
    expect(canNavigateForward('day', localMs(2026, 11, 6, 23, 0), now)).toBe(true);
    expect(canNavigateForward('week', now, now)).toBe(false);
    expect(canNavigateForward('week', localMs(2026, 11, 1, 10, 0), now)).toBe(true);
    expect(canNavigateForward('month', now, now)).toBe(false);
    expect(canNavigateForward('month', localMs(2026, 10, 15, 10, 0), now)).toBe(true);
    expect(canNavigateForward('year', now, now)).toBe(false);
    expect(canNavigateForward('year', localMs(2025, 6, 1, 10, 0), now)).toBe(true);
  });

  it('formats date range labels cleanly', () => {
    const now = localMs(2026, 11, 7, 12, 0);
    expect(formatPeriodLabel('day', now, now)).toBe('Saturday, 7 November 2026');
    expect(formatPeriodLabel('week', now, now)).toBe('2 November – 8 November');
    expect(formatPeriodLabel('month', now, now)).toBe('1 November – 30 November');
    expect(formatPeriodLabel('year', now, now)).toBe(
      '1 January – 31 December 2026',
    );
  });
});

describe('aggregatePeriod & all-time totals', () => {
  it('splits sessions crossing midnight correctly', () => {
    const session = makeCompletedSession('s1', 'Coding', [
      [localMs(2027, 3, 9, 23, 0), localMs(2027, 3, 10, 1, 30)],
    ]);
    const state: TrackerState = {
      activeSession: null,
      completedSessions: [session],
    };

    const yesterday = aggregatePeriod(state, 'day', localMs(2027, 3, 9, 23, 30));
    expect(yesterday.totalMs).toBe(1 * HOUR);

    const today = aggregatePeriod(state, 'day', localMs(2027, 3, 10, 12, 0));
    expect(today.totalMs).toBe(1 * HOUR + 30 * MIN);
  });

  it('splits sessions crossing Monday week boundaries correctly', () => {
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

  it('splits sessions crossing month and year boundaries correctly', () => {
    const crossMonth = makeCompletedSession('s1', 'Research', [
      [localMs(2027, 1, 31, 23, 15), localMs(2027, 2, 1, 0, 45)],
    ]);
    const crossYear = makeCompletedSession('s2', 'Gate', [
      [localMs(2026, 12, 31, 23, 0), localMs(2027, 1, 1, 1, 30)],
    ]);
    const state: TrackerState = {
      activeSession: null,
      completedSessions: [crossMonth, crossYear],
    };

    expect(aggregatePeriod(state, 'month', localMs(2027, 1, 15)).totalMs).toBe(
      45 * MIN + 90 * MIN,
    );
    expect(aggregatePeriod(state, 'month', localMs(2027, 2, 15)).totalMs).toBe(
      45 * MIN,
    );
    expect(aggregatePeriod(state, 'year', localMs(2026, 6, 1)).totalMs).toBe(
      1 * HOUR,
    );
    expect(aggregatePeriod(state, 'year', localMs(2027, 6, 1)).totalMs).toBe(
      3 * HOUR,
    );
    expect(computeAllTimeTotalMs(state)).toBe(4 * HOUR);
  });

  it('groups tags ignoring case and outer whitespace and sorts highest first', () => {
    const state: TrackerState = {
      activeSession: null,
      completedSessions: [
        makeCompletedSession('s1', '  gate ', [
          [localMs(2027, 3, 10, 8, 0), localMs(2027, 3, 10, 9, 0)],
        ]),
        makeCompletedSession('s2', 'Coding', [
          [localMs(2027, 3, 10, 9, 0), localMs(2027, 3, 10, 12, 0)],
        ]),
        makeCompletedSession('s3', 'GATE', [
          [localMs(2027, 3, 10, 12, 0), localMs(2027, 3, 10, 13, 30)],
        ]),
        makeCompletedSession('s4', 'Exercise', [
          [localMs(2027, 3, 10, 14, 0), localMs(2027, 3, 10, 14, 45)],
        ]),
      ],
    };

    const stats = aggregatePeriod(state, 'day', localMs(2027, 3, 10, 18, 0));
    expect(stats.totalMs).toBe(6 * HOUR + 15 * MIN);
    expect(stats.tags).toEqual([
      { key: 'coding', tag: 'Coding', totalMs: 3 * HOUR },
      { key: 'gate', tag: 'GATE', totalMs: 2 * HOUR + 30 * MIN },
      { key: 'exercise', tag: 'Exercise', totalMs: 45 * MIN },
    ]);
  });

  it('excludes paused intervals and includes active session', () => {
    const now = localMs(2027, 3, 10, 12, 0);
    let state: TrackerState = {
      activeSession: null,
      completedSessions: [
        makeCompletedSession('s1', 'Coding', [
          [localMs(2027, 3, 10, 9, 0), localMs(2027, 3, 10, 9, 30)],
          [localMs(2027, 3, 10, 10, 30), localMs(2027, 3, 10, 11, 15)],
        ]),
      ],
    };
    state = startSession(state, 'coding', localMs(2027, 3, 10, 11, 30), 's2');

    const stats = aggregatePeriod(state, 'day', now, now);
    expect(stats.totalMs).toBe(105 * MIN);
  });

  it('handles DST transitions using local midnight timestamps and exact UTC overlap', () => {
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

    const stats = aggregatePeriod(state, 'day', dayStart + HOUR);
    expect(stats.totalMs).toBe(span);
  });
});

describe('buildBucketChartData & tag colors', () => {
  it('assigns deterministic colors independent of casing and new additions', () => {
    const state1: TrackerState = {
      activeSession: null,
      completedSessions: [
        makeCompletedSession('s1', 'gate', [
          [localMs(2026, 11, 1, 9, 0), localMs(2026, 11, 1, 10, 0)],
        ]),
        makeCompletedSession('s2', 'CP', [
          [localMs(2026, 11, 2, 9, 0), localMs(2026, 11, 2, 10, 0)],
        ]),
      ],
    };
    const colors1 = assignTagColors(state1);
    expect(getTagColor(colors1, 'GATE')).toBe(getTagColor(colors1, 'gate'));
    expect(getTagColor(colors1, 'gate')).not.toBe(getTagColor(colors1, 'cp'));

    const state2: TrackerState = {
      activeSession: null,
      completedSessions: [
        ...state1.completedSessions,
        makeCompletedSession('s3', 'Research', [
          [localMs(2026, 11, 3, 9, 0), localMs(2026, 11, 3, 10, 0)],
        ]),
      ],
    };
    const colors2 = assignTagColors(state2);
    expect(getTagColor(colors2, 'gate')).toBe(getTagColor(colors1, 'gate'));
    expect(getTagColor(colors2, 'cp')).toBe(getTagColor(colors1, 'cp'));
  });

  it('builds 24h day, 7d week, month-days, and 12m year buckets with stacked bars & active average', () => {
    const state: TrackerState = {
      activeSession: null,
      completedSessions: [
        // 5 Nov: CP 4m 49s
        makeCompletedSession('s1', 'CP', [
          [localMs(2026, 11, 5, 19, 12), localMs(2026, 11, 5, 19, 16, 49)],
        ]),
        // 7 Nov: CP 1h 0m (splits across 00:xx and 01:xx)
        makeCompletedSession('s2', 'CP', [
          [localMs(2026, 11, 7, 0, 28), localMs(2026, 11, 7, 1, 28)],
        ]),
        // 7 Nov: GATE 31m 26s at 23:03
        makeCompletedSession('s3', 'GATE', [
          [localMs(2026, 11, 7, 23, 3), localMs(2026, 11, 7, 23, 34, 26)],
        ]),
      ],
    };
    const colorMap = assignTagColors(state);
    const nov7 = localMs(2026, 11, 7, 23, 59);

    const dayChart = buildBucketChartData(state, 'day', nov7, nov7, colorMap);
    expect(dayChart.buckets).toHaveLength(24);
    expect(dayChart.buckets[0]!.totalMs).toBe(32 * MIN);
    expect(dayChart.buckets[1]!.totalMs).toBe(28 * MIN);
    expect(dayChart.buckets[23]!.totalMs).toBe(31 * MIN + 26 * SEC);
    expect(dayChart.totalMs).toBe(
      aggregatePeriod(state, 'day', nov7, nov7).totalMs,
    );
    expect(dayChart.activeBucketCount).toBe(3);

    const weekChart = buildBucketChartData(state, 'week', nov7, nov7, colorMap);
    expect(weekChart.buckets).toHaveLength(7);
    // 2 Nov 2026 is Monday -> index 3 is Thursday (5 Nov), index 5 is Saturday (7 Nov)
    expect(weekChart.buckets[3]!.totalMs).toBe(4 * MIN + 49 * SEC);
    expect(weekChart.buckets[5]!.totalMs).toBe(1 * HOUR + 31 * MIN + 26 * SEC);
    expect(weekChart.buckets[5]!.segments).toHaveLength(2);

    const monthChart = buildBucketChartData(state, 'month', nov7, nov7, colorMap);
    expect(monthChart.buckets).toHaveLength(30); // November has 30 days
    expect(monthChart.activeBucketCount).toBe(2);
    // Average of 4m49s and 1h31m26s = 48m7.5s -> floor formats to "48 m 7 s"
    expect(formatAverageDuration(monthChart.averageActiveMs)).toBe('48 m 7 s');
    expect(monthChart.totalMs).toBe(
      aggregatePeriod(state, 'month', nov7, nov7).totalMs,
    );

    const yearChart = buildBucketChartData(state, 'year', nov7, nov7, colorMap);
    expect(yearChart.buckets).toHaveLength(12);
    expect(yearChart.buckets[10]!.totalMs).toBe(monthChart.totalMs);
  });
});

describe('buildHistoryGroups', () => {
  it('groups newest dates and sessions first, includes paused active session, excludes paused time', () => {
    const nov7 = localMs(2026, 11, 7, 23, 50);
    let state: TrackerState = {
      activeSession: null,
      completedSessions: [
        makeCompletedSession('s1', 'CP', [
          [localMs(2026, 11, 5, 19, 12), localMs(2026, 11, 5, 19, 16, 49)],
        ]),
        makeCompletedSession('s2', 'CP', [
          [localMs(2026, 11, 7, 0, 28), localMs(2026, 11, 7, 1, 28)],
        ]),
      ],
    };
    state = startSession(state, 'Gate', localMs(2026, 11, 7, 23, 0), 'active-1');
    state = pauseSession(state, localMs(2026, 11, 7, 23, 30));

    const colorMap = assignTagColors(state);
    const groups = buildHistoryGroups(state, 'month', nov7, nov7, colorMap);

    expect(groups).toHaveLength(2);
    expect(groups[0]!.dateLabel).toBe('7 Nov 26');
    expect(groups[0]!.entries.map((e) => e.id)).toEqual(['active-1', 's2']);
    expect(groups[0]!.entries[0]!.durationMs).toBe(30 * MIN);
    expect(groups[0]!.entries[0]!.isActive).toBe(true);
    expect(groups[0]!.entries[0]!.isRunning).toBe(false);

    expect(groups[1]!.dateLabel).toBe('5 Nov 26');
    expect(groups[1]!.entries).toHaveLength(1);
  });

  it('includes a midnight-crossing session when viewing the second day', () => {
    const state: TrackerState = {
      activeSession: null,
      completedSessions: [
        makeCompletedSession('cross', 'Gate', [
          [localMs(2026, 11, 7, 23, 30), localMs(2026, 11, 8, 0, 45)],
        ]),
      ],
    };
    const colorMap = assignTagColors(state);
    const nov8 = localMs(2026, 11, 8, 12, 0);
    const groups = buildHistoryGroups(state, 'day', nov8, nov8, colorMap);

    expect(groups).toHaveLength(1);
    expect(groups[0]!.dateLabel).toBe('8 Nov 26');
    expect(groups[0]!.entries[0]!.id).toBe('cross');
    expect(groups[0]!.entries[0]!.timeRangeLabel).toBe('11:30 PM – 12:45 AM (8 Nov)');
  });
});

describe('formatters', () => {
  it('formats metric parts, compact durations, and average durations', () => {
    expect(formatMetricParts(0)).toEqual([{ value: '0', unit: 'M' }]);
    expect(formatMetricParts(45 * MIN)).toEqual([{ value: '45', unit: 'M' }]);
    expect(formatMetricParts(40 * HOUR + 11 * MIN)).toEqual([
      { value: '40', unit: 'H' },
      { value: '11', unit: 'M' },
    ]);

    expect(formatDuration(0)).toBe('0 m');
    expect(formatDuration(15_000)).toBe('< 1 m');
    expect(formatDuration(45 * MIN)).toBe('45 m');
    expect(formatDuration(2 * HOUR)).toBe('2 h');
    expect(formatDuration(1 * HOUR + 36 * MIN)).toBe('1 h 36 m');

    expect(formatAverageDuration(0)).toBe('0 s');
    expect(formatAverageDuration(35 * SEC)).toBe('35 s');
    expect(formatAverageDuration(45 * MIN + 43 * SEC)).toBe('45 m 43 s');
    expect(formatAverageDuration(48 * MIN + 7 * SEC)).toBe('48 m 7 s');
    expect(formatAverageDuration(1 * HOUR + 12 * MIN)).toBe('1 h 12 m');
  });
});
