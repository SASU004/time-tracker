import { describe, expect, it } from 'vitest';
import {
  STORAGE_KEY,
  buildExportPayload,
  getExportFilename,
  loadState,
  mergeStates,
  parseImportJson,
  saveState,
  type StorageLike,
} from '../src/storage';
import {
  createEmptyState,
  pauseSession,
  startSession,
} from '../src/timer';
import type { Session, TrackerState } from '../src/types';

function createMemoryStorage(): StorageLike {
  const map = new Map<string, string>();
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => {
      map.set(key, value);
    },
  };
}

const completedA: Session = {
  id: 'a',
  tag: 'Coding',
  startedAt: 1000,
  endedAt: 61_000,
  intervals: [{ start: 1000, end: 61_000 }],
  totalActiveMs: 60_000,
};

const completedB: Session = {
  id: 'b',
  tag: 'Study',
  startedAt: 100_000,
  endedAt: 220_000,
  intervals: [{ start: 100_000, end: 220_000 }],
  totalActiveMs: 120_000,
};

describe('storage persistence', () => {
  it('round-trips completed sessions and running/paused active sessions', () => {
    const storage = createMemoryStorage();
    let state: TrackerState = {
      activeSession: null,
      completedSessions: [completedA],
    };
    state = startSession(state, 'Research', 300_000, 'active-1');
    state = pauseSession(state, 360_000);

    expect(saveState(state, storage)).toBe(true);
    const loaded = loadState(storage);

    expect(loaded).toEqual(state);
  });

  it('recovers cleanly from corrupted JSON or invalid schemas', () => {
    const storage = createMemoryStorage();
    storage.setItem(STORAGE_KEY, '{not valid json');
    expect(loadState(storage)).toEqual(createEmptyState());

    storage.setItem(STORAGE_KEY, JSON.stringify({ completedSessions: 'nope' }));
    expect(loadState(storage)).toEqual(createEmptyState());
  });
});

describe('export and safe import', () => {
  it('validates imported JSON and rejects malformed records', () => {
    const existing = createEmptyState();

    expect(parseImportJson('not-json', existing).ok).toBe(false);
    expect(parseImportJson('{}', existing).ok).toBe(false);
    expect(
      parseImportJson(JSON.stringify({ version: 2, completedSessions: [] }), existing)
        .ok,
    ).toBe(false);

    // Overlapping intervals
    const overlapping = {
      version: 1,
      activeSession: null,
      completedSessions: [
        {
          id: 'bad',
          tag: 'Test',
          startedAt: 100,
          endedAt: 500,
          intervals: [
            { start: 100, end: 300 },
            { start: 250, end: 500 },
          ],
        },
      ],
    };
    expect(parseImportJson(JSON.stringify(overlapping), existing).ok).toBe(false);

    // Open interval inside completed session
    const openCompleted = {
      version: 1,
      activeSession: null,
      completedSessions: [
        {
          id: 'bad2',
          tag: 'Test',
          startedAt: 100,
          endedAt: 500,
          intervals: [{ start: 100, end: null }],
        },
      ],
    };
    expect(parseImportJson(JSON.stringify(openCompleted), existing).ok).toBe(
      false,
    );

    // Duplicate IDs inside backup
    const duplicate = {
      version: 1,
      activeSession: null,
      completedSessions: [completedA, completedA],
    };
    expect(parseImportJson(JSON.stringify(duplicate), existing).ok).toBe(false);
  });

  it('previews new vs existing sessions and merges without overwriting', () => {
    const existing: TrackerState = {
      activeSession: null,
      completedSessions: [completedA],
    };

    const incomingRaw = JSON.stringify(
      buildExportPayload({
        activeSession: {
          id: 'act',
          tag: 'Reading',
          startedAt: 500_000,
          endedAt: null,
          intervals: [{ start: 500_000, end: null }],
          totalActiveMs: 0,
        },
        completedSessions: [
          { ...completedA, tag: 'MODIFIED_SHOULD_NOT_WIN' },
          completedB,
        ],
      }),
    );

    const parsed = parseImportJson(incomingRaw, existing);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    expect(parsed.preview.totalCompleted).toBe(2);
    expect(parsed.preview.newCompleted).toBe(1);
    expect(parsed.preview.duplicateCompleted).toBe(1);
    expect(parsed.preview.hasIncomingActive).toBe(true);
    expect(parsed.preview.canImportActive).toBe(true);

    const merged = mergeStates(existing, parsed.preview.state);
    expect(merged.completedSessions).toHaveLength(2);
    expect(merged.completedSessions[0]?.tag).toBe('Coding');
    expect(merged.completedSessions[1]?.id).toBe('b');
    expect(merged.activeSession?.id).toBe('act');
  });

  it('does not overwrite an existing active session during merge', () => {
    const existing = startSession(createEmptyState(), 'Current', 400_000, 'cur');
    const incoming = startSession(createEmptyState(), 'Incoming', 500_000, 'inc');

    const merged = mergeStates(existing, incoming);
    expect(merged.activeSession?.id).toBe('cur');
  });

  it('formats export filename with local YYYY-MM-DD', () => {
    const ts = new Date(2027, 0, 5, 9, 30, 0).getTime();
    expect(getExportFilename(ts)).toBe('time-tracker-backup-2027-01-05.json');
  });
});

