import { normalizeHistoricalTag } from './tags';
import { computeIntervalsMs, createEmptyState, normalizeTag } from './timer';
import type {
  ExportPayload,
  Session,
  TimeInterval,
  TrackerState,
} from './types';

export const STORAGE_KEY = 'time-tracker:state:v1';

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

function getDefaultStorage(): StorageLike | null {
  try {
    return typeof globalThis.localStorage !== 'undefined'
      ? globalThis.localStorage
      : null;
  } catch {
    return null;
  }
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function validateInterval(
  value: unknown,
  allowOpen: boolean,
  index: number,
  label: string,
): { ok: true; interval: TimeInterval } | { ok: false; error: string } {
  if (!isRecord(value)) {
    return { ok: false, error: `${label}: interval #${index + 1} must be an object.` };
  }

  if (!isFiniteNumber(value.start) || value.start < 0) {
    return {
      ok: false,
      error: `${label}: interval #${index + 1} has an invalid start timestamp.`,
    };
  }

  if (value.end === null) {
    if (!allowOpen) {
      return {
        ok: false,
        error: `${label}: interval #${index + 1} cannot be open.`,
      };
    }
    return { ok: true, interval: { start: value.start, end: null } };
  }

  if (!isFiniteNumber(value.end) || value.end < value.start) {
    return {
      ok: false,
      error: `${label}: interval #${index + 1} has an invalid end timestamp.`,
    };
  }

  return { ok: true, interval: { start: value.start, end: value.end } };
}

export function validateSession(
  value: unknown,
  allowActive: boolean,
  label: string = 'Session',
): { ok: true; session: Session } | { ok: false; error: string } {
  if (!isRecord(value)) {
    return { ok: false, error: `${label} must be an object.` };
  }

  if (typeof value.id !== 'string' || value.id.trim().length === 0) {
    return { ok: false, error: `${label} is missing a valid id.` };
  }

  if (typeof value.tag !== 'string' || normalizeTag(value.tag).length === 0) {
    return { ok: false, error: `${label} is missing a valid tag.` };
  }

  if (!isFiniteNumber(value.startedAt) || value.startedAt < 0) {
    return { ok: false, error: `${label} has an invalid startedAt timestamp.` };
  }

  if (allowActive) {
    if (value.endedAt !== null) {
      return { ok: false, error: `${label} must have endedAt set to null.` };
    }
  } else if (
    !isFiniteNumber(value.endedAt) ||
    value.endedAt < value.startedAt
  ) {
    return { ok: false, error: `${label} has an invalid endedAt timestamp.` };
  }

  if (!Array.isArray(value.intervals) || value.intervals.length === 0) {
    return {
      ok: false,
      error: `${label} must contain at least one time interval.`,
    };
  }

  const intervals: TimeInterval[] = [];
  let prevEnd = -Infinity;

  for (let i = 0; i < value.intervals.length; i++) {
    const isLast = i === value.intervals.length - 1;
    const result = validateInterval(
      value.intervals[i],
      allowActive && isLast,
      i,
      label,
    );
    if (!result.ok) return result;

    if (result.interval.start < prevEnd) {
      return {
        ok: false,
        error: `${label}: interval #${i + 1} overlaps the previous interval.`,
      };
    }

    if (result.interval.end !== null) {
      prevEnd = result.interval.end;
      if (!allowActive && result.interval.end > (value.endedAt as number)) {
        return {
          ok: false,
          error: `${label}: interval #${i + 1} ends after the session endedAt.`,
        };
      }
    }

    intervals.push(result.interval);
  }

  const firstInterval = intervals[0]!;
  if (value.startedAt > firstInterval.start) {
    return {
      ok: false,
      error: `${label}: startedAt cannot be after its first interval.`,
    };
  }

  if (
    value.totalActiveMs !== undefined &&
    (!isFiniteNumber(value.totalActiveMs) || value.totalActiveMs < 0)
  ) {
    return { ok: false, error: `${label} has an invalid totalActiveMs value.` };
  }

  const referenceEnd =
    value.endedAt === null
      ? (intervals[intervals.length - 1]?.end ?? value.startedAt)
      : (value.endedAt as number);

  // Recompute totalActiveMs from intervals for consistency.
  const closedIntervals = intervals.filter(
    (interval): interval is { start: number; end: number } =>
      interval.end !== null,
  );
  const totalActiveMs = computeIntervalsMs(closedIntervals, referenceEnd);

  return {
    ok: true,
    session: {
      id: value.id.trim(),
      tag: normalizeTag(value.tag),
      startedAt: value.startedAt,
      endedAt: allowActive ? null : (value.endedAt as number),
      intervals,
      totalActiveMs,
    },
  };
}

export function validateTrackerState(
  value: unknown,
): { ok: true; state: TrackerState } | { ok: false; error: string } {
  if (!isRecord(value)) {
    return { ok: false, error: 'Backup data must be a JSON object.' };
  }

  if (value.version !== undefined && value.version !== 1) {
    return {
      ok: false,
      error: `Unsupported backup version: ${String(value.version)}.`,
    };
  }

  if (!Array.isArray(value.completedSessions)) {
    return {
      ok: false,
      error: 'Backup is missing a valid completedSessions array.',
    };
  }

  const completedSessions: Session[] = [];
  const seenIds = new Set<string>();

  for (let i = 0; i < value.completedSessions.length; i++) {
    const result = validateSession(
      value.completedSessions[i],
      false,
      `Completed session #${i + 1}`,
    );
    if (!result.ok) return result;

    if (seenIds.has(result.session.id)) {
      return {
        ok: false,
        error: `Duplicate session id found: "${result.session.id}".`,
      };
    }

    seenIds.add(result.session.id);
    completedSessions.push(result.session);
  }

  let activeSession: Session | null = null;
  if (value.activeSession !== null && value.activeSession !== undefined) {
    const result = validateSession(
      value.activeSession,
      true,
      'Active session',
    );
    if (!result.ok) return result;

    if (seenIds.has(result.session.id)) {
      return {
        ok: false,
        error: 'Active session id duplicates a completed session.',
      };
    }

    activeSession = result.session;
  }

  return {
    ok: true,
    state: { activeSession, completedSessions },
  };
}

function normalizeSessionTag(session: Session): Session {
  const canonical = normalizeHistoricalTag(session.tag);
  if (canonical === session.tag) return session;
  return { ...session, tag: canonical };
}

export function normalizeStateTags(state: TrackerState): TrackerState {
  return {
    activeSession: state.activeSession
      ? normalizeSessionTag(state.activeSession)
      : null,
    completedSessions: state.completedSessions.map(normalizeSessionTag),
  };
}

export function loadState(
  storage: StorageLike | null = getDefaultStorage(),
): TrackerState {
  if (!storage) return createEmptyState();

  try {
    const raw = storage.getItem(STORAGE_KEY);
    if (!raw) return createEmptyState();

    const parsed: unknown = JSON.parse(raw);
    const validated = validateTrackerState(parsed);
    if (!validated.ok) return createEmptyState();

    return normalizeStateTags(validated.state);
  } catch {
    return createEmptyState();
  }
}

export function saveState(
  state: TrackerState,
  storage: StorageLike | null = getDefaultStorage(),
): boolean {
  if (!storage) return false;

  try {
    storage.setItem(STORAGE_KEY, JSON.stringify(state));
    return true;
  } catch {
    return false;
  }
}

export function buildExportPayload(
  state: TrackerState,
  now: number = Date.now(),
): ExportPayload {
  return {
    version: 1,
    exportedAt: new Date(now).toISOString(),
    activeSession: state.activeSession,
    completedSessions: state.completedSessions,
  };
}

export function getExportFilename(now: number = Date.now()): string {
  const date = new Date(now);
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `time-tracker-backup-${year}-${month}-${day}.json`;
}

export interface ImportPreview {
  state: TrackerState;
  totalCompleted: number;
  newCompleted: number;
  duplicateCompleted: number;
  hasIncomingActive: boolean;
  canImportActive: boolean;
}

export function parseImportJson(
  rawJson: string,
  existing: TrackerState,
): { ok: true; preview: ImportPreview } | { ok: false; error: string } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    return { ok: false, error: 'File is not valid JSON.' };
  }

  const validated = validateTrackerState(parsed);
  if (!validated.ok) return validated;

  const normalizedIncoming = normalizeStateTags(validated.state);

  const existingIds = new Set(existing.completedSessions.map((s) => s.id));
  if (existing.activeSession) {
    existingIds.add(existing.activeSession.id);
  }

  let newCompleted = 0;
  let duplicateCompleted = 0;

  for (const session of normalizedIncoming.completedSessions) {
    if (existingIds.has(session.id)) {
      duplicateCompleted += 1;
    } else {
      newCompleted += 1;
    }
  }

  const hasIncomingActive = normalizedIncoming.activeSession !== null;
  const canImportActive =
    hasIncomingActive &&
    existing.activeSession === null &&
    !existingIds.has(normalizedIncoming.activeSession!.id);

  return {
    ok: true,
    preview: {
      state: normalizedIncoming,
      totalCompleted: normalizedIncoming.completedSessions.length,
      newCompleted,
      duplicateCompleted,
      hasIncomingActive,
      canImportActive,
    },
  };
}

/**
 * Merges incoming sessions without overwriting any existing records.
 */
export function mergeStates(
  existing: TrackerState,
  incoming: TrackerState,
): TrackerState {
  const existingIds = new Set(existing.completedSessions.map((s) => s.id));
  if (existing.activeSession) {
    existingIds.add(existing.activeSession.id);
  }

  const additions = incoming.completedSessions.filter(
    (s) => !existingIds.has(s.id),
  );

  const completedSessions = [...existing.completedSessions, ...additions].sort(
    (a, b) => a.startedAt - b.startedAt,
  );

  let activeSession = existing.activeSession;
  if (
    !activeSession &&
    incoming.activeSession &&
    !existingIds.has(incoming.activeSession.id)
  ) {
    activeSession = incoming.activeSession;
  }

  return { activeSession, completedSessions };
}

