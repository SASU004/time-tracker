export interface TimeInterval {
  /** Unix timestamp in milliseconds (UTC epoch). */
  start: number;
  /** Unix timestamp in milliseconds (UTC epoch), or null while running. */
  end: number | null;
}

export interface Session {
  /** Unique session identifier. */
  id: string;
  /** Trimmed display tag name. */
  tag: string;
  /** Timestamp when the session first started. */
  startedAt: number;
  /** Timestamp when the session ended, or null while active. */
  endedAt: number | null;
  /** Chronological active (non-paused) intervals. */
  intervals: TimeInterval[];
  /** Total active duration in milliseconds (excludes paused time). */
  totalActiveMs: number;
}

export interface TrackerState {
  activeSession: Session | null;
  completedSessions: Session[];
}

export type TimerStatus = 'idle' | 'running' | 'paused';

export type Period = 'today' | 'week' | 'month';

export interface TagAggregate {
  /** Case- and whitespace-insensitive grouping key. */
  key: string;
  /** Display label for the tag. */
  tag: string;
  /** Total active time in milliseconds within the period. */
  totalMs: number;
}

export interface PeriodStats {
  period: Period;
  /** Inclusive start timestamp (local midnight). */
  rangeStart: number;
  /** Exclusive end timestamp (local midnight). */
  rangeEnd: number;
  /** Total active time across all tags in the period. */
  totalMs: number;
  /** Aggregated tag totals sorted descending by totalMs. */
  tags: TagAggregate[];
}

export interface ExportPayload {
  version: 1;
  exportedAt: string;
  activeSession: Session | null;
  completedSessions: Session[];
}

