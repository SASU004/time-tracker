import { describe, expect, it } from 'vitest';
import {
  capitalizeFirstLetter,
  createEmptyState,
  endSession,
  formatStopwatch,
  getElapsedMs,
  getSessionStatus,
  pauseSession,
  resumeSession,
  startSession,
} from '../src/timer';

const SEC = 1000;
const MIN = 60 * SEC;
const HOUR = 60 * MIN;

describe('timer session lifecycle', () => {
  it('starts a session with a trimmed tag and running status', () => {
    const t0 = 1_700_000_000_000;
    const state = startSession(createEmptyState(), '  Coding  ', t0, 's1');

    expect(getSessionStatus(state.activeSession)).toBe('running');
    expect(state.activeSession).toEqual({
      id: 's1',
      tag: 'Coding',
      startedAt: t0,
      endedAt: null,
      intervals: [{ start: t0, end: null }],
      totalActiveMs: 0,
    });
    expect(getElapsedMs(state.activeSession, t0 + 5 * MIN)).toBe(5 * MIN);
  });

  it('rejects starting with an empty or whitespace-only tag', () => {
    expect(() => startSession(createEmptyState(), '', 1000)).toThrow();
    expect(() => startSession(createEmptyState(), '   \t  ', 1000)).toThrow();
  });

  it('prevents starting a duplicate active session', () => {
    const s1 = startSession(createEmptyState(), 'Study', 1000, 's1');
    expect(() => startSession(s1, 'Coding', 2000, 's2')).toThrow();
  });

  it('tracks pause and resume accurately and excludes paused time', () => {
    const t0 = 1_700_000_000_000;
    let state = startSession(createEmptyState(), 'Study', t0, 's1');

    // Run 10m, then pause
    state = pauseSession(state, t0 + 10 * MIN);
    expect(getSessionStatus(state.activeSession)).toBe('paused');
    expect(state.activeSession?.intervals).toEqual([
      { start: t0, end: t0 + 10 * MIN },
    ]);
    expect(state.activeSession?.totalActiveMs).toBe(10 * MIN);

    // Wait 30m paused — elapsed must stay 10m
    expect(getElapsedMs(state.activeSession, t0 + 40 * MIN)).toBe(10 * MIN);

    // Resume after 30m pause
    state = resumeSession(state, t0 + 40 * MIN);
    expect(getSessionStatus(state.activeSession)).toBe('running');
    expect(state.activeSession?.intervals).toHaveLength(2);

    // Run 15m more (to t0 + 55m)
    expect(getElapsedMs(state.activeSession, t0 + 55 * MIN)).toBe(25 * MIN);

    // Pause again, wait 5m, resume, run 5m, then end
    state = pauseSession(state, t0 + 55 * MIN);
    state = resumeSession(state, t0 + 60 * MIN);
    state = endSession(state, t0 + 65 * MIN);

    expect(state.activeSession).toBeNull();
    expect(getSessionStatus(state.activeSession)).toBe('idle');
    expect(state.completedSessions).toHaveLength(1);

    const done = state.completedSessions[0]!;
    expect(done.id).toBe('s1');
    expect(done.startedAt).toBe(t0);
    expect(done.endedAt).toBe(t0 + 65 * MIN);
    expect(done.intervals).toEqual([
      { start: t0, end: t0 + 10 * MIN },
      { start: t0 + 40 * MIN, end: t0 + 55 * MIN },
      { start: t0 + 60 * MIN, end: t0 + 65 * MIN },
    ]);
    expect(done.totalActiveMs).toBe(30 * MIN);
  });

  it('ends a paused session without counting trailing paused time', () => {
    const t0 = 1_700_000_000_000;
    let state = startSession(createEmptyState(), 'Research', t0, 's1');
    state = pauseSession(state, t0 + 20 * MIN);
    state = endSession(state, t0 + 2 * HOUR);

    const done = state.completedSessions[0]!;
    expect(done.endedAt).toBe(t0 + 2 * HOUR);
    expect(done.totalActiveMs).toBe(20 * MIN);
    expect(done.intervals).toEqual([{ start: t0, end: t0 + 20 * MIN }]);
  });

  it('preserves historical sessions when starting a new session', () => {
    const t0 = 1_700_000_000_000;
    let state = startSession(createEmptyState(), 'Study', t0, 's1');
    state = endSession(state, t0 + HOUR);
    state = startSession(state, 'Coding', t0 + 2 * HOUR, 's2');

    expect(state.completedSessions).toHaveLength(1);
    expect(state.completedSessions[0]?.id).toBe('s1');
    expect(state.activeSession?.id).toBe('s2');
  });

  it('guards against invalid pause/resume/end transitions', () => {
    const empty = createEmptyState();
    expect(() => pauseSession(empty, 1000)).toThrow();
    expect(() => resumeSession(empty, 1000)).toThrow();
    expect(() => endSession(empty, 1000)).toThrow();

    const running = startSession(empty, 'Focus', 1000, 's1');
    expect(() => resumeSession(running, 2000)).toThrow();

    const paused = pauseSession(running, 2000);
    expect(() => pauseSession(paused, 3000)).toThrow();
  });

  it('continues counting elapsed time accurately across simulated sleep/tab inactivity', () => {
    const t0 = 1_700_000_000_000;
    const state = startSession(createEmptyState(), 'Deep Work', t0, 's1');
    const afterSleep = t0 + 3 * HOUR + 42 * MIN + 17 * SEC;
    expect(getElapsedMs(state.activeSession, afterSleep)).toBe(
      3 * HOUR + 42 * MIN + 17 * SEC,
    );
  });

  it('clamps backwards clock jumps safely', () => {
    const t0 = 1_700_000_000_000;
    let state = startSession(createEmptyState(), 'Reading', t0, 's1');
    state = pauseSession(state, t0 - 5000);
    expect(state.activeSession?.totalActiveMs).toBe(0);
    expect(state.activeSession?.intervals[0]?.end).toBe(t0);

    state = resumeSession(state, t0 - 2000);
    expect(state.activeSession?.intervals[1]?.start).toBe(t0);
  });
});

describe('formatStopwatch', () => {
  it('formats durations as HH:MM:SS including 100+ hours', () => {
    expect(formatStopwatch(0)).toBe('00:00:00');
    expect(formatStopwatch(-5000)).toBe('00:00:00');
    expect(formatStopwatch(950)).toBe('00:00:00');
    expect(formatStopwatch(1000)).toBe('00:00:01');
    expect(formatStopwatch(59 * SEC)).toBe('00:00:59');
    expect(formatStopwatch(MIN + 5 * SEC)).toBe('00:01:05');
    expect(formatStopwatch(3 * HOUR + 24 * MIN + 7 * SEC)).toBe('03:24:07');
    expect(formatStopwatch(125 * HOUR + 5 * MIN + 9 * SEC)).toBe('125:05:09');
  });
});

describe('capitalizeFirstLetter', () => {
  it('capitalizes only the first non-whitespace letter without Title Casing', () => {
    expect(capitalizeFirstLetter('')).toBe('');
    expect(capitalizeFirstLetter('gate')).toBe('Gate');
    expect(capitalizeFirstLetter('coding')).toBe('Coding');
    expect(capitalizeFirstLetter('research')).toBe('Research');
    expect(capitalizeFirstLetter('competitive programming')).toBe(
      'Competitive programming',
    );
    expect(capitalizeFirstLetter('cP')).toBe('CP');
    expect(capitalizeFirstLetter('GATE')).toBe('GATE');
    expect(capitalizeFirstLetter('  gate')).toBe('  Gate');
    expect(capitalizeFirstLetter('123abc')).toBe('123abc');
    expect(capitalizeFirstLetter('   ')).toBe('   ');
  });
});

