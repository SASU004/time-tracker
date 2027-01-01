import { describe, expect, it } from 'vitest';
import { aggregatePeriod } from '../src/aggregation';
import { resolveEscapeAction, resolveGlobalShortcut } from '../src/shortcuts';
import {
  normalizeStateTags,
  loadState,
  parseImportJson,
  STORAGE_KEY,
  type StorageLike,
} from '../src/storage';
import {
  ADDITIONAL_TAGS,
  GATE_SUBJECTS,
  GATE_TAGS,
  PREDEFINED_TAGS,
  getTagSuggestions,
  isPredefinedTag,
  moveSuggestionHighlight,
  normalizeHistoricalTag,
  normalizeTagQuery,
  resolveExactCanonicalTag,
  resolveStartableTag,
} from '../src/tags';
import { applyVoiceTranscript } from '../src/voice';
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

function makeCompletedSession(
  id: string,
  tag: string,
  start: number,
  durationMs: number,
): Session {
  return {
    id,
    tag,
    startedAt: start,
    endedAt: start + durationMs,
    intervals: [{ start, end: start + durationMs }],
    totalActiveMs: durationMs,
  };
}

function makeActiveSession(id: string, tag: string, start: number): Session {
  return {
    id,
    tag,
    startedAt: start,
    endedAt: null,
    intervals: [{ start, end: null }],
    totalActiveMs: 0,
  };
}

describe('predefined tag catalog', () => {
  it('contains exactly 30 unique canonical tags including PYQs and additional tags', () => {
    expect(GATE_SUBJECTS).toHaveLength(12);
    expect(GATE_TAGS).toHaveLength(24);
    expect(ADDITIONAL_TAGS).toHaveLength(6);
    expect(PREDEFINED_TAGS).toHaveLength(30);
    expect(new Set(PREDEFINED_TAGS).size).toBe(30);

    for (const subject of GATE_SUBJECTS) {
      expect(PREDEFINED_TAGS).toContain(subject);
      expect(PREDEFINED_TAGS).toContain(`${subject} PYQs`);
    }
    for (const tag of ADDITIONAL_TAGS) {
      expect(PREDEFINED_TAGS).toContain(tag);
    }
  });

  it('resolves all 30 canonical tags exactly regardless of case and whitespace', () => {
    for (const tag of PREDEFINED_TAGS) {
      const noisy = `  ${tag.toUpperCase().replace(/\s+/g, '   ')}  `;
      expect(resolveExactCanonicalTag(tag)).toBe(tag);
      expect(resolveExactCanonicalTag(noisy)).toBe(tag);
      expect(normalizeHistoricalTag(noisy)).toBe(tag);
      expect(isPredefinedTag(tag)).toBe(true);
    }
  });

  it('normalizes aliases and PYQ variants unambiguously', () => {
    expect(resolveExactCanonicalTag('dbms')).toBe('DBMS');
    expect(resolveExactCanonicalTag('DBMS')).toBe('DBMS');
    expect(resolveExactCanonicalTag('database management systems')).toBe('DBMS');

    for (const raw of ['DBMS PYQ', 'dbms pyqs', 'DBMS   PYQS!!', 'database management systems pyq']) {
      expect(resolveExactCanonicalTag(raw)).toBe('DBMS PYQs');
    }

    expect(resolveExactCanonicalTag('programming and data structures')).toBe(
      'Programming & Data Structures',
    );
    expect(resolveExactCanonicalTag('Programming & Data Structures')).toBe(
      'Programming & Data Structures',
    );
    expect(resolveExactCanonicalTag('competitive programming')).toBe('CP');
    expect(resolveExactCanonicalTag('Competetive   Programming')).toBe('CP');
    expect(resolveExactCanonicalTag('computer networks pyqs')).toBe('CN PYQs');
  });

  it('normalizes query whitespace, punctuation and singular PYQ', () => {
    expect(normalizeTagQuery('  DBMS   PYQ!! ')).toBe('dbms pyqs');
    expect(normalizeTagQuery('Programming & Data Structures')).toBe(
      'programming and data structures',
    );
  });
});

describe('autocomplete matching', () => {
  it('prioritizes exact matches over PYQs and other partial matches', () => {
    expect(getTagSuggestions('dbms')[0]).toBe('DBMS');
    expect(getTagSuggestions('os')[0]).toBe('OS');
    expect(getTagSuggestions('os pyqs')[0]).toBe('OS PYQs');
    expect(getTagSuggestions('algorithm')[0]).toBe('Algorithms');
    expect(getTagSuggestions('digital')[0]).toBe('Digital Logic');
  });

  it('supports partial matching and spelling correction without crossing into PYQs', () => {
    expect(getTagSuggestions('algoritms')[0]).toBe('Algorithms');
    expect(getTagSuggestions('algoritms')).not.toContain('Algorithms PYQs');
    expect(getTagSuggestions('compiler desgin')[0]).toBe('Compiler Design');
    expect(getTagSuggestions('discrete mathemtics')[0]).toBe(
      'Discrete Mathematics',
    );
  });

  it('maps misspelled competitive programming and rejects unmapped phrases', () => {
    expect(getTagSuggestions('competetive programming')[0]).toBe('CP');
    expect(resolveStartableTag('competetive programming', getTagSuggestions('competetive programming'), -1)).toBe('CP');
    expect(getTagSuggestions('gate preparation')).toEqual([]);
    expect(resolveExactCanonicalTag('gate preparation')).toBeNull();
    expect(resolveStartableTag('gate preparation', [], -1)).toBeNull();
  });

  it('requires explicit selection for ambiguous matches', () => {
    const suggestions = getTagSuggestions('db');
    expect(suggestions.length).toBeGreaterThan(1);
    expect(suggestions).toContain('DBMS');
    expect(resolveStartableTag('db', suggestions, -1)).toBeNull();
    expect(resolveStartableTag('db', suggestions, 0)).toBe(suggestions[0]);
    expect(resolveStartableTag('db', suggestions, 1)).toBe(suggestions[1]);
  });

  it('starts directly on exact canonical/alias text and single confident suggestions', () => {
    const exactSuggestions = getTagSuggestions('dbms');
    expect(exactSuggestions.length).toBeGreaterThan(1);
    expect(resolveStartableTag('dbms', exactSuggestions, -1)).toBe('DBMS');

    const sole = getTagSuggestions('algoritms');
    expect(sole).toEqual(['Algorithms']);
    expect(resolveStartableTag('algoritms', sole, -1)).toBe('Algorithms');
  });
});

describe('keyboard and voice flows', () => {
  it('moves suggestion highlight with wrap-around and picks highlighted tags on Enter', () => {
    expect(moveSuggestionHighlight(-1, 3, 1)).toBe(0);
    expect(moveSuggestionHighlight(0, 3, 1)).toBe(1);
    expect(moveSuggestionHighlight(2, 3, 1)).toBe(0);
    expect(moveSuggestionHighlight(0, 3, -1)).toBe(2);
    expect(moveSuggestionHighlight(2, 3, 1)).toBe(0);
    expect(moveSuggestionHighlight(0, 0, 1)).toBe(-1);

    const suggestions = getTagSuggestions('dbms');
    const highlighted = suggestions[1]!;
    const startTag = resolveStartableTag('dbms', suggestions, 1);
    expect(startTag).toBe(highlighted);
    expect(startTag).not.toBe('DBMS');

    const event = {
      key: 'Enter',
      code: 'Enter',
      ctrlKey: false,
      shiftKey: false,
      altKey: false,
      metaKey: false,
      repeat: false,
      isComposing: false,
      target: { tagName: 'INPUT' } as unknown as EventTarget,
    };
    expect(
      resolveGlobalShortcut(event, {
        isStatsOpen: false,
        isShortcutsOpen: false,
        hasActiveSession: false,
        hasValidTag: startTag !== null,
        isTagInputTarget: true,
        isTagInputReadOnly: false,
      }),
    ).toBe('start');
  });

  it('preserves Escape blur behavior for the tag input', () => {
    expect(
      resolveEscapeAction({
        isTagInputFocused: true,
        isShortcutsOpen: false,
        isStatsOpen: false,
        isVoiceListening: false,
      }),
    ).toBe('blur-tag');
  });

  it('handles voice transcripts and combined voice text', () => {
    const exactTranscript = applyVoiceTranscript('', 'competetive programming');
    expect(resolveExactCanonicalTag(exactTranscript)).toBe('CP');

    const pyqTranscript = applyVoiceTranscript('', 'os pyqs');
    expect(resolveExactCanonicalTag(pyqTranscript)).toBe('OS PYQs');

    const partialTranscript = applyVoiceTranscript('', 'algoritms');
    expect(getTagSuggestions(partialTranscript)[0]).toBe('Algorithms');
    expect(
      resolveStartableTag(
        partialTranscript,
        getTagSuggestions(partialTranscript),
        -1,
      ),
    ).toBe('Algorithms');

    const noMatch = applyVoiceTranscript('', 'gate preparation');
    expect(resolveExactCanonicalTag(noMatch)).toBeNull();
    expect(getTagSuggestions(noMatch)).toEqual([]);
  });
});

describe('historical data normalization and statistics', () => {
  it('normalizes existing sessions without deleting or merging unrelated tags', () => {
    const timestamp = new Date(2027, 0, 15, 10, 0, 0).getTime();
    const state: TrackerState = {
      activeSession: makeActiveSession('active', 'os', timestamp),
      completedSessions: [
        makeCompletedSession('s1', 'dbms', timestamp, 1000),
        makeCompletedSession('s2', 'DBMS PYQ', timestamp, 2000),
        makeCompletedSession('s3', 'Coding', timestamp, 3000),
      ],
    };

    const normalized = normalizeStateTags(state);
    expect(normalized.activeSession?.tag).toBe('OS');
    expect(normalized.completedSessions.map((s) => s.id)).toEqual(['s1', 's2', 's3']);
    expect(normalized.completedSessions.map((s) => s.tag)).toEqual([
      'DBMS',
      'DBMS PYQs',
      'Coding',
    ]);
  });

  it('normalizes tags when loading storage and previewing imports', () => {
    const timestamp = new Date(2027, 0, 15, 10, 0, 0).getTime();
    const raw = {
      version: 1,
      activeSession: makeActiveSession('active', 'cn pyq', timestamp),
      completedSessions: [
        makeCompletedSession('s1', 'dbms', timestamp, 2000),
        makeCompletedSession('s2', 'Custom Work', timestamp, 3000),
      ],
    };

    const storage = createMemoryStorage();
    storage.setItem(STORAGE_KEY, JSON.stringify(raw));
    const loaded = loadState(storage);
    expect(loaded.activeSession?.tag).toBe('CN PYQs');
    expect(loaded.completedSessions).toHaveLength(2);
    expect(loaded.completedSessions.map((s) => s.tag)).toEqual([
      'DBMS',
      'Custom Work',
    ]);

    const incoming = JSON.stringify(raw);
    const parsed = parseImportJson(incoming, {
      activeSession: null,
      completedSessions: [],
    });
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.preview.state.activeSession?.tag).toBe('CN PYQs');
    expect(parsed.preview.state.completedSessions.map((s) => s.tag)).toEqual([
      'DBMS',
      'Custom Work',
    ]);
  });

  it('aggregates normalized historical tags in statistics', () => {
    const now = new Date(2027, 0, 15, 12, 0, 0).getTime();
    const morning = new Date(2027, 0, 15, 9, 0, 0).getTime();
    const state: TrackerState = {
      activeSession: null,
      completedSessions: [
        makeCompletedSession('s1', 'dbms', morning, 1000),
        makeCompletedSession('s2', 'DBMS', morning + 1000, 2000),
        makeCompletedSession('s3', 'Coding', morning + 2000, 4000),
      ],
    };

    const stats = aggregatePeriod(normalizeStateTags(state), 'day', now, now);
    const dbms = stats.tags.find((item) => item.key === 'dbms');
    expect(dbms?.tag).toBe('DBMS');
    expect(dbms?.totalMs).toBe(3000);
    expect(stats.tags.find((item) => item.tag === 'Coding')?.totalMs).toBe(4000);
    expect(stats.totalMs).toBe(7000);
  });
});
