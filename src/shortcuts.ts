import { isEditableElement, type KeyEventLike } from './voice';

export type ShortcutAction =
  | 'start'
  | 'toggle-pause'
  | 'end'
  | 'toggle-stats';

export interface ShortcutContext {
  isStatsOpen: boolean;
  isShortcutsOpen: boolean;
  hasActiveSession: boolean;
  hasValidTag: boolean;
  isTagInputTarget: boolean;
  isTagInputReadOnly: boolean;
}

export function isInteractiveTarget(target: EventTarget | null): boolean {
  if (!target || typeof target !== 'object') return false;
  const el = target as { tagName?: unknown; getAttribute?: (name: string) => string | null };
  if (typeof el.tagName === 'string') {
    const tag = el.tagName.toUpperCase();
    if (tag === 'BUTTON' || tag === 'A' || tag === 'SUMMARY') {
      return true;
    }
  }
  if (typeof el.getAttribute === 'function') {
    const role = el.getAttribute('role');
    if (role === 'button' || role === 'tab' || role === 'link') {
      return true;
    }
  }
  return false;
}

function isActivelyEditable(
  target: EventTarget | null,
  ctx: ShortcutContext,
): boolean {
  if (ctx.isTagInputTarget) {
    return !ctx.isTagInputReadOnly;
  }
  return isEditableElement(target);
}

/**
 * Resolves global single-key timer & navigation shortcuts (`Enter`, `Space`, `E`, `S`).
 * Leaves `/`, `Ctrl + Shift + D`, and `Escape` to their dedicated handlers.
 */
export function resolveGlobalShortcut(
  event: KeyEventLike,
  ctx: ShortcutContext,
): ShortcutAction | null {
  if (ctx.isShortcutsOpen) return null;
  if (event.isComposing || event.repeat) return null;
  if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) {
    return null;
  }

  const key = event.key;
  const lower = key.toLowerCase();

  // Enter: Start timer (works when tag input is focused or on non-interactive main view)
  if (key === 'Enter') {
    if (ctx.isStatsOpen || ctx.hasActiveSession || !ctx.hasValidTag) {
      return null;
    }
    if (ctx.isTagInputTarget) {
      return 'start';
    }
    if (isEditableElement(event.target) || isInteractiveTarget(event.target)) {
      return null;
    }
    return 'start';
  }

  // Ignore remaining single-key shortcuts while typing or interacting with controls
  if (isActivelyEditable(event.target, ctx)) {
    return null;
  }

  // Space: Pause / Resume active session (skip buttons/links so native activation works once)
  if (key === ' ' || event.code === 'Space') {
    if (!ctx.hasActiveSession) return null;
    if (isInteractiveTarget(event.target)) return null;
    return 'toggle-pause';
  }

  // E: End and save current session
  if (lower === 'e') {
    if (!ctx.hasActiveSession) return null;
    return 'end';
  }

  // S: Toggle Statistics panel
  if (lower === 's') {
    return 'toggle-stats';
  }

  return null;
}

export interface ShortcutReferenceItem {
  keys: readonly string[];
  description: string;
}

export const SHORTCUT_REFERENCE: readonly ShortcutReferenceItem[] = [
  { keys: ['/'], description: 'Focus tag input' },
  { keys: ['Enter'], description: 'Start timer' },
  { keys: ['Space'], description: 'Pause / Resume timer' },
  { keys: ['E'], description: 'End and save session' },
  { keys: ['S'], description: 'Open / Close statistics' },
  { keys: ['Ctrl', 'Shift', 'D'], description: 'Toggle voice input' },
  { keys: ['Esc'], description: 'Close overlay / Stop voice' },
];
