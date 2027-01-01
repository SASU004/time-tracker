import type { Session, TimeInterval, TimerStatus, TrackerState } from './types';

function createSessionId(): string {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  const random = Math.random().toString(36).slice(2, 10);
  return `s_${Date.now().toString(36)}_${random}`;
}

export function normalizeTag(raw: string): string {
  return raw.trim();
}

export function tagKey(raw: string): string {
  return raw.trim().toLowerCase();
}

/**
 * Capitalizes only the first non-whitespace character if it is a letter,
 * preserving the rest of the input and string length for cursor stability.
 */
export function capitalizeFirstLetter(value: string): string {
  const index = value.search(/\S/);
  if (index === -1) return value;

  const char = value[index]!;
  const upper = char.toUpperCase();
  if (upper === char || upper.length !== char.length) return value;

  return value.slice(0, index) + upper + value.slice(index + 1);
}

export function createEmptyState(): TrackerState {
  return {
    activeSession: null,
    completedSessions: [],
  };
}

export function computeIntervalsMs(
  intervals: readonly TimeInterval[],
  now: number = Date.now(),
): number {
  let total = 0;
  for (const interval of intervals) {
    const end = interval.end ?? now;
    if (end > interval.start) {
      total += end - interval.start;
    }
  }
  return total;
}

export function getSessionStatus(session: Session | null): TimerStatus {
  if (!session) return 'idle';
  const last = session.intervals[session.intervals.length - 1];
  return last && last.end === null ? 'running' : 'paused';
}

export function getElapsedMs(
  session: Session | null,
  now: number = Date.now(),
): number {
  if (!session) return 0;
  return computeIntervalsMs(session.intervals, now);
}

export function startSession(
  state: TrackerState,
  rawTag: string,
  now: number = Date.now(),
  id: string = createSessionId(),
): TrackerState {
  if (state.activeSession !== null) {
    throw new Error('A session is already active.');
  }

  const tag = normalizeTag(rawTag);
  if (tag.length === 0) {
    throw new Error('Tag is required to start a session.');
  }

  const activeSession: Session = {
    id,
    tag,
    startedAt: now,
    endedAt: null,
    intervals: [{ start: now, end: null }],
    totalActiveMs: 0,
  };

  return {
    activeSession,
    completedSessions: state.completedSessions,
  };
}

export function pauseSession(
  state: TrackerState,
  now: number = Date.now(),
): TrackerState {
  const session = state.activeSession;
  if (!session || getSessionStatus(session) !== 'running') {
    throw new Error('No running session to pause.');
  }

  const lastIndex = session.intervals.length - 1;
  const openInterval = session.intervals[lastIndex]!;
  const safeEnd = Math.max(openInterval.start, now);

  const intervals: TimeInterval[] = [
    ...session.intervals.slice(0, lastIndex),
    { start: openInterval.start, end: safeEnd },
  ];

  const activeSession: Session = {
    ...session,
    intervals,
    totalActiveMs: computeIntervalsMs(intervals, safeEnd),
  };

  return {
    activeSession,
    completedSessions: state.completedSessions,
  };
}

export function resumeSession(
  state: TrackerState,
  now: number = Date.now(),
): TrackerState {
  const session = state.activeSession;
  if (!session || getSessionStatus(session) !== 'paused') {
    throw new Error('No paused session to resume.');
  }

  const lastInterval = session.intervals[session.intervals.length - 1];
  const minStart = lastInterval?.end ?? session.startedAt;
  const safeStart = Math.max(minStart, now);

  const intervals: TimeInterval[] = [
    ...session.intervals,
    { start: safeStart, end: null },
  ];

  const activeSession: Session = {
    ...session,
    intervals,
    totalActiveMs: computeIntervalsMs(intervals, safeStart),
  };

  return {
    activeSession,
    completedSessions: state.completedSessions,
  };
}

export function endSession(
  state: TrackerState,
  now: number = Date.now(),
): TrackerState {
  const session = state.activeSession;
  if (!session) {
    throw new Error('No active session to end.');
  }

  const lastIndex = session.intervals.length - 1;
  const lastInterval = session.intervals[lastIndex];

  let intervals: TimeInterval[];
  let endedAt: number;

  if (lastInterval && lastInterval.end === null) {
    const safeEnd = Math.max(lastInterval.start, now);
    intervals = [
      ...session.intervals.slice(0, lastIndex),
      { start: lastInterval.start, end: safeEnd },
    ];
    endedAt = safeEnd;
  } else {
    intervals = [...session.intervals];
    const minEnd = lastInterval?.end ?? session.startedAt;
    endedAt = Math.max(minEnd, now);
  }

  const completed: Session = {
    ...session,
    intervals,
    endedAt,
    totalActiveMs: computeIntervalsMs(intervals, endedAt),
  };

  return {
    activeSession: null,
    completedSessions: [...state.completedSessions, completed],
  };
}

export function formatStopwatch(ms: number): string {
  const totalSeconds = Math.floor(Math.max(0, ms) / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;

  const hh = String(hours).padStart(2, '0');
  const mm = String(minutes).padStart(2, '0');
  const ss = String(seconds).padStart(2, '0');

  return `${hh}:${mm}:${ss}`;
}

