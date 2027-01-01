/**
 * Locked predefined tag catalog:
 * - 12 GATE subjects + 12 corresponding PYQs tags (24 GATE-related tags)
 * - 6 additional tags
 * Total: exactly 30 canonical tags.
 */
export const GATE_SUBJECTS = [
  'Aptitude',
  'Engineering Mathematics',
  'Discrete Mathematics',
  'Digital Logic',
  'COA',
  'Programming & Data Structures',
  'Algorithms',
  'TOC',
  'Compiler Design',
  'OS',
  'DBMS',
  'CN',
] as const;

export const GATE_TAGS: readonly string[] = GATE_SUBJECTS.flatMap((subject) => [
  subject,
  `${subject} PYQs`,
]);

export const ADDITIONAL_TAGS = [
  'Harkirat',
  'CP',
  'Dev',
  'System Design',
  'Agentic AI',
  'Project',
] as const;

export const PREDEFINED_TAGS: readonly string[] = [
  ...GATE_TAGS,
  ...ADDITIONAL_TAGS,
];

export type CanonicalTag =
  | (typeof GATE_SUBJECTS)[number]
  | `${(typeof GATE_SUBJECTS)[number]} PYQs`
  | (typeof ADDITIONAL_TAGS)[number];

/**
 * Unambiguous aliases mapped to their canonical subject/tag names.
 * For GATE subjects, `<alias> pyqs` is automatically derived too.
 */
const BASE_ALIASES: Record<string, readonly string[]> = {
  Aptitude: ['apti', 'general aptitude', 'aptitude test'],
  'Engineering Mathematics': [
    'engineering math',
    'engineering maths',
    'eng math',
    'eng maths',
  ],
  'Discrete Mathematics': ['discrete math', 'discrete maths'],
  'Digital Logic': ['digital electronics', 'digital logic design'],
  COA: [
    'computer organization and architecture',
    'computer organisation and architecture',
    'computer organization',
    'computer organisation',
    'computer architecture',
  ],
  'Programming & Data Structures': [
    'programming and data structures',
    'programming data structures',
    'data structures',
    'pds',
  ],
  Algorithms: ['algorithm', 'algo', 'algos'],
  TOC: ['theory of computation', 'automata'],
  'Compiler Design': ['compiler', 'compilers'],
  OS: ['operating system', 'operating systems'],
  DBMS: [
    'database management system',
    'database management systems',
    'database',
    'databases',
  ],
  CN: ['computer network', 'computer networks'],
  CP: [
    'competitive programming',
    'competetive programming',
    'comp programming',
  ],
  Dev: ['development', 'web dev', 'software development'],
  'System Design': ['sys design', 'systems design'],
  'Agentic AI': ['agentic', 'ai agents', 'agentic artificial intelligence'],
  Project: ['projects'],
};

interface IndexedTag {
  canonical: string;
  normalized: string;
  isPyq: boolean;
  aliases: string[];
}

/**
 * Normalizes free text for tag matching:
 * - lowercases and trims
 * - converts `&` to `and`
 * - strips extra punctuation
 * - collapses repeated whitespace
 * - normalizes singular `pyq` to `pyqs`
 */
export function normalizeTagQuery(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/\bpyq\b/g, 'pyqs');
}

const INDEXED_TAGS: readonly IndexedTag[] = PREDEFINED_TAGS.map((canonical) => {
  const isPyq = canonical.endsWith(' PYQs');
  const base = isPyq ? canonical.slice(0, -5) : canonical;
  const baseAliases = BASE_ALIASES[base] ?? [];
  const aliases = isPyq
    ? baseAliases.map((a) => normalizeTagQuery(`${a} pyqs`))
    : baseAliases.map((a) => normalizeTagQuery(a));

  // Add spacing-stripped PYQ alias if base has spaces (already handled cleanly)
  const normalized = normalizeTagQuery(canonical);
  const uniqueAliases = Array.from(
    new Set(aliases.filter((a) => a.length > 0 && a !== normalized)),
  );

  return {
    canonical,
    normalized,
    isPyq,
    aliases: uniqueAliases,
  };
});

const EXACT_LOOKUP = new Map<string, string>();
for (const entry of INDEXED_TAGS) {
  EXACT_LOOKUP.set(entry.normalized, entry.canonical);
  for (const alias of entry.aliases) {
    if (!EXACT_LOOKUP.has(alias)) {
      EXACT_LOOKUP.set(alias, entry.canonical);
    }
  }
}

/**
 * Optimal string alignment (restricted Damerau-Levenshtein) distance.
 * Treats adjacent transpositions (e.g. `algrithm` / `hte`) as a single edit.
 */
function editDistance(a: string, b: string): number {
  const lenA = a.length;
  const lenB = b.length;
  if (lenA === 0) return lenB;
  if (lenB === 0) return lenA;

  const dp: number[][] = Array.from({ length: lenA + 1 }, () =>
    new Array<number>(lenB + 1).fill(0),
  );

  for (let i = 0; i <= lenA; i++) dp[i]![0] = i;
  for (let j = 0; j <= lenB; j++) dp[0]![j] = j;

  for (let i = 1; i <= lenA; i++) {
    for (let j = 1; j <= lenB; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let val = Math.min(
        dp[i - 1]![j]! + 1,
        dp[i]![j - 1]! + 1,
        dp[i - 1]![j - 1]! + cost,
      );

      if (
        i > 1 &&
        j > 1 &&
        a[i - 1] === b[j - 2] &&
        a[i - 2] === b[j - 1]
      ) {
        val = Math.min(val, dp[i - 2]![j - 2]! + 1);
      }

      dp[i]![j] = val;
    }
  }

  return dp[lenA]![lenB]!;
}

function maxFuzzyDistance(queryLen: number): number {
  if (queryLen < 4) return 0;
  if (queryLen <= 6) return 1;
  if (queryLen <= 11) return 2;
  return 3;
}

function hasWordBoundaryMatch(text: string, query: string): boolean {
  const escaped = query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(?:^|\\s)${escaped}`).test(text);
}

/**
 * Resolves an exact canonical tag or unambiguous alias match (case-,
 * whitespace-, punctuation-, and singular/plural PYQ-insensitive).
 * Returns null if no exact match exists.
 */
export function resolveExactCanonicalTag(raw: string): string | null {
  const norm = normalizeTagQuery(raw);
  if (!norm) return null;
  return EXACT_LOOKUP.get(norm) ?? null;
}

/**
 * Normalizes a historical session tag to its canonical predefined tag when
 * there is an unambiguous match. Returns the original trimmed tag otherwise
 * so unrelated historical data is never lost or silently merged.
 */
export function normalizeHistoricalTag(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return trimmed;
  return resolveExactCanonicalTag(trimmed) ?? trimmed;
}

function scoreEntry(entry: IndexedTag, query: string): number {
  const queryHasPyq = /\bpyqs\b/.test(query);

  // 1. Exact canonical match
  if (entry.normalized === query) {
    return 1000;
  }

  // 2. Exact alias match
  if (entry.aliases.includes(query)) {
    return 950;
  }

  // 3. Canonical prefix match (e.g., "dbms" -> "DBMS", "DBMS PYQs")
  if (entry.normalized.startsWith(query)) {
    // Prefer exact base tag before longer PYQs variant
    return 860 - Math.min(40, entry.normalized.length - query.length);
  }

  // 4. Word-boundary prefix match on canonical name (e.g., "math" -> "Discrete Mathematics")
  if (hasWordBoundaryMatch(entry.normalized, query)) {
    const pyqPenalty = !queryHasPyq && entry.isPyq ? 18 : 0;
    return 760 - pyqPenalty - Math.min(30, entry.normalized.length - query.length);
  }

  // 5. Prefix / word-boundary match on alias
  for (const alias of entry.aliases) {
    if (alias.startsWith(query)) {
      const pyqPenalty = !queryHasPyq && entry.isPyq ? 18 : 0;
      return 700 - pyqPenalty - Math.min(30, alias.length - query.length);
    }
    if (hasWordBoundaryMatch(alias, query)) {
      const pyqPenalty = !queryHasPyq && entry.isPyq ? 18 : 0;
      return 640 - pyqPenalty - Math.min(30, alias.length - query.length);
    }
  }

  // 6. Substring match on canonical name only for 4+ char queries (prevents noisy short matches)
  if (query.length >= 4 && entry.normalized.includes(query)) {
    const pyqPenalty = !queryHasPyq && entry.isPyq ? 18 : 0;
    return 560 - pyqPenalty;
  }

  // 7. Strict fuzzy match (never cross PYQ vs non-PYQ unless query explicitly mentions pyq)
  const limit = maxFuzzyDistance(query.length);
  if (limit === 0 || queryHasPyq !== entry.isPyq) {
    return 0;
  }

  let bestDist = Infinity;

  // Compare full query against canonical normalized string
  const canonicalDist = editDistance(query, entry.normalized);
  if (canonicalDist <= limit) {
    bestDist = Math.min(bestDist, canonicalDist);
  }

  // Compare full query against each alias (catches "competetive programming" -> CP)
  for (const alias of entry.aliases) {
    const dist = editDistance(query, alias);
    if (dist <= maxFuzzyDistance(Math.min(query.length, alias.length))) {
      bestDist = Math.min(bestDist, dist);
    }
  }

  // Compare single-word query against individual words inside canonical tag
  if (!query.includes(' ') && query.length >= 5) {
    const words = entry.normalized.split(' ');
    for (const word of words) {
      if (word.length < 4 || word === 'pyqs' || word === 'and') continue;
      const dist = editDistance(query, word);
      if (dist <= maxFuzzyDistance(Math.min(query.length, word.length))) {
        bestDist = Math.min(bestDist, dist);
      }
    }
  }

  if (bestDist === Infinity) return 0;
  return 400 - bestDist * 40;
}

/**
 * Returns ranked predefined canonical tag suggestions matching `rawQuery`.
 * Prioritizes exact matches, then prefix/word matches, then confident fuzzy matches.
 */
export function getTagSuggestions(
  rawQuery: string,
  limit = 8,
): string[] {
  const query = normalizeTagQuery(rawQuery);
  if (!query) return [];

  const scored: Array<{ canonical: string; score: number; index: number }> = [];

  for (let i = 0; i < INDEXED_TAGS.length; i++) {
    const entry = INDEXED_TAGS[i]!;
    const score = scoreEntry(entry, query);
    if (score > 0) {
      scored.push({ canonical: entry.canonical, score, index: i });
    }
  }

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return a.index - b.index;
  });

  return scored.slice(0, limit).map((item) => item.canonical);
}

/**
 * Resolves the canonical tag that can be started immediately without guessing:
 * 1. If a suggestion is explicitly highlighted via keyboard, use it.
 * 2. Else if the text is an exact canonical tag or alias match, use it.
 * 3. Else if there is exactly one confident suggestion, use it.
 * 4. Otherwise return null (ambiguous or no match).
 */
export function resolveStartableTag(
  rawQuery: string,
  suggestions: readonly string[],
  highlightedIndex: number,
): string | null {
  if (
    highlightedIndex >= 0 &&
    highlightedIndex < suggestions.length &&
    suggestions[highlightedIndex]
  ) {
    return suggestions[highlightedIndex]!;
  }

  const exact = resolveExactCanonicalTag(rawQuery);
  if (exact) return exact;

  if (suggestions.length === 1 && suggestions[0]) {
    return suggestions[0]!;
  }

  return null;
}

/**
 * Moves the highlighted suggestion index with wrap-around navigation.
 */
export function moveSuggestionHighlight(
  currentIndex: number,
  count: number,
  direction: 1 | -1,
): number {
  if (count <= 0) return -1;
  if (direction === 1) {
    return currentIndex < 0 ? 0 : (currentIndex + 1) % count;
  }
  return currentIndex <= 0 ? count - 1 : currentIndex - 1;
}

/**
 * Checks whether a tag is one of the 30 canonical predefined tags.
 */
export function isPredefinedTag(tag: string): tag is CanonicalTag {
  return (PREDEFINED_TAGS as readonly string[]).includes(tag);
}
