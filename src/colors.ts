import { tagKey } from './timer';
import type { TrackerState } from './types';

/**
 * Restrained, muted pastel palette anchored by muted teal and soft blush pink
 * matching the dark charcoal statistics aesthetic.
 */
export const TAG_PALETTE: readonly string[] = [
  '#1f9d8a', // muted teal
  '#f4cdd2', // soft blush pink
  '#8aa4d6', // muted slate blue
  '#9bc2a0', // soft sage
  '#dfc393', // warm sand
  '#b89fd4', // dusty lavender
  '#dea096', // soft terracotta rose
  '#7cb2bf', // muted cyan
  '#c5c99a', // pale olive
  '#a6b1be', // cool silver-blue
];

export const FALLBACK_TAG_COLOR = '#6b7280';

/**
 * Assigns a stable color to every distinct normalized tag key based on
 * chronological first appearance. Adding new tags later never shifts existing
 * tags' colors, and the same tag keeps the same color across all views.
 */
export function assignTagColors(state: TrackerState): Map<string, string> {
  const firstSeen = new Map<string, number>();

  const sessions = state.activeSession
    ? [...state.completedSessions, state.activeSession]
    : state.completedSessions;

  for (const session of sessions) {
    const key = tagKey(session.tag);
    if (!key) continue;

    const existing = firstSeen.get(key);
    if (existing === undefined || session.startedAt < existing) {
      firstSeen.set(key, session.startedAt);
    }
  }

  const orderedKeys = Array.from(firstSeen.entries())
    .sort((a, b) => {
      if (a[1] !== b[1]) return a[1] - b[1];
      return a[0].localeCompare(b[0]);
    })
    .map(([key]) => key);

  const colorMap = new Map<string, string>();
  orderedKeys.forEach((key, index) => {
    const color = TAG_PALETTE[index % TAG_PALETTE.length] ?? FALLBACK_TAG_COLOR;
    colorMap.set(key, color);
  });

  return colorMap;
}

export function getTagColor(
  colorMap: ReadonlyMap<string, string>,
  rawTagOrKey: string,
): string {
  const key = tagKey(rawTagOrKey);
  return colorMap.get(key) ?? FALLBACK_TAG_COLOR;
}

