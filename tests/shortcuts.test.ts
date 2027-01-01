import { describe, expect, it } from 'vitest';
import {
  SHORTCUT_REFERENCE,
  isInteractiveTarget,
  resolveEscapeAction,
  resolveGlobalShortcut,
  type ShortcutContext,
} from '../src/shortcuts';
import { shouldTriggerFocusShortcut, type KeyEventLike } from '../src/voice';

function makeEvent(overrides: Partial<KeyEventLike> = {}): KeyEventLike {
  return {
    key: '',
    code: '',
    ctrlKey: false,
    shiftKey: false,
    altKey: false,
    metaKey: false,
    repeat: false,
    isComposing: false,
    target: { tagName: 'BODY' } as unknown as EventTarget,
    ...overrides,
  };
}

function makeCtx(overrides: Partial<ShortcutContext> = {}): ShortcutContext {
  return {
    isStatsOpen: false,
    isShortcutsOpen: false,
    hasActiveSession: false,
    hasValidTag: true,
    isTagInputTarget: false,
    isTagInputReadOnly: false,
    ...overrides,
  };
}

describe('resolveGlobalShortcut', () => {
  it('starts timer on Enter when idle with a valid tag (including when tag input is focused)', () => {
    expect(resolveGlobalShortcut(makeEvent({ key: 'Enter' }), makeCtx())).toBe(
      'start',
    );
    expect(
      resolveGlobalShortcut(
        makeEvent({
          key: 'Enter',
          target: { tagName: 'INPUT' } as unknown as EventTarget,
        }),
        makeCtx({ isTagInputTarget: true }),
      ),
    ).toBe('start');

    // Empty tag or active session or open overlay -> no-op
    expect(
      resolveGlobalShortcut(
        makeEvent({ key: 'Enter' }),
        makeCtx({ hasValidTag: false }),
      ),
    ).toBeNull();
    expect(
      resolveGlobalShortcut(
        makeEvent({ key: 'Enter' }),
        makeCtx({ hasActiveSession: true }),
      ),
    ).toBeNull();
    expect(
      resolveGlobalShortcut(
        makeEvent({ key: 'Enter' }),
        makeCtx({ isStatsOpen: true }),
      ),
    ).toBeNull();

    // Unrelated input or button -> preserve native Enter
    expect(
      resolveGlobalShortcut(
        makeEvent({
          key: 'Enter',
          target: { tagName: 'BUTTON' } as unknown as EventTarget,
        }),
        makeCtx(),
      ),
    ).toBeNull();
    expect(
      resolveGlobalShortcut(
        makeEvent({
          key: 'Enter',
          target: { tagName: 'TEXTAREA' } as unknown as EventTarget,
        }),
        makeCtx(),
      ),
    ).toBeNull();
  });

  it('toggles pause/resume on Space when active (including on readonly tag input and inside Statistics)', () => {
    const activeCtx = makeCtx({ hasActiveSession: true });
    expect(
      resolveGlobalShortcut(makeEvent({ key: ' ', code: 'Space' }), activeCtx),
    ).toBe('toggle-pause');
    expect(
      resolveGlobalShortcut(
        makeEvent({ key: ' ', code: 'Space' }),
        makeCtx({ hasActiveSession: true, isStatsOpen: true }),
      ),
    ).toBe('toggle-pause');
    expect(
      resolveGlobalShortcut(
        makeEvent({
          key: ' ',
          code: 'Space',
          target: { tagName: 'INPUT' } as unknown as EventTarget,
        }),
        makeCtx({
          hasActiveSession: true,
          isTagInputTarget: true,
          isTagInputReadOnly: true,
        }),
      ),
    ).toBe('toggle-pause');

    // Idle -> no-op
    expect(
      resolveGlobalShortcut(makeEvent({ key: ' ', code: 'Space' }), makeCtx()),
    ).toBeNull();

    // Focused button/editable input -> preserve native Space
    expect(
      resolveGlobalShortcut(
        makeEvent({
          key: ' ',
          code: 'Space',
          target: { tagName: 'BUTTON' } as unknown as EventTarget,
        }),
        activeCtx,
      ),
    ).toBeNull();
    expect(
      resolveGlobalShortcut(
        makeEvent({
          key: ' ',
          code: 'Space',
          target: { tagName: 'INPUT' } as unknown as EventTarget,
        }),
        makeCtx({
          hasActiveSession: true,
          isTagInputTarget: true,
          isTagInputReadOnly: false,
        }),
      ),
    ).toBeNull();
  });

  it('ends session on E only when active and not typing', () => {
    expect(
      resolveGlobalShortcut(
        makeEvent({ key: 'e' }),
        makeCtx({ hasActiveSession: true }),
      ),
    ).toBe('end');
    expect(
      resolveGlobalShortcut(
        makeEvent({ key: 'E' }),
        makeCtx({ hasActiveSession: true, isStatsOpen: true }),
      ),
    ).toBe('end');
    expect(
      resolveGlobalShortcut(
        makeEvent({
          key: 'e',
          target: { tagName: 'INPUT' } as unknown as EventTarget,
        }),
        makeCtx({
          hasActiveSession: true,
          isTagInputTarget: true,
          isTagInputReadOnly: true,
        }),
      ),
    ).toBe('end');

    // Idle -> no-op
    expect(resolveGlobalShortcut(makeEvent({ key: 'e' }), makeCtx())).toBeNull();

    // Typing inside editable tag input -> must NOT trigger
    expect(
      resolveGlobalShortcut(
        makeEvent({
          key: 'e',
          target: { tagName: 'INPUT' } as unknown as EventTarget,
        }),
        makeCtx({
          hasActiveSession: true,
          isTagInputTarget: true,
          isTagInputReadOnly: false,
        }),
      ),
    ).toBeNull();
  });

  it('toggles Statistics on S from main screen or Statistics panel, but never while typing', () => {
    expect(resolveGlobalShortcut(makeEvent({ key: 's' }), makeCtx())).toBe(
      'toggle-stats',
    );
    expect(
      resolveGlobalShortcut(
        makeEvent({ key: 'S' }),
        makeCtx({ isStatsOpen: true }),
      ),
    ).toBe('toggle-stats');
    expect(
      resolveGlobalShortcut(
        makeEvent({
          key: 's',
          target: { tagName: 'INPUT' } as unknown as EventTarget,
        }),
        makeCtx({
          hasActiveSession: true,
          isTagInputTarget: true,
          isTagInputReadOnly: true,
        }),
      ),
    ).toBe('toggle-stats');

    // Typing inside editable input -> must NOT trigger
    expect(
      resolveGlobalShortcut(
        makeEvent({
          key: 's',
          target: { tagName: 'INPUT' } as unknown as EventTarget,
        }),
        makeCtx({ isTagInputTarget: true, isTagInputReadOnly: false }),
      ),
    ).toBeNull();
    expect(
      resolveGlobalShortcut(
        makeEvent({
          key: 's',
          target: { tagName: 'TEXTAREA' } as unknown as EventTarget,
        }),
        makeCtx(),
      ),
    ).toBeNull();
  });

  it('ignores modifiers, key repeats, IME composition, and shortcuts while help overlay is open', () => {
    const activeCtx = makeCtx({ hasActiveSession: true });
    expect(
      resolveGlobalShortcut(
        makeEvent({ key: 'e', ctrlKey: true }),
        activeCtx,
      ),
    ).toBeNull();
    expect(
      resolveGlobalShortcut(
        makeEvent({ key: 's', metaKey: true }),
        activeCtx,
      ),
    ).toBeNull();
    expect(
      resolveGlobalShortcut(
        makeEvent({ key: 's', altKey: true }),
        activeCtx,
      ),
    ).toBeNull();
    expect(
      resolveGlobalShortcut(
        makeEvent({ key: 'e', shiftKey: true }),
        activeCtx,
      ),
    ).toBeNull();
    expect(
      resolveGlobalShortcut(
        makeEvent({ key: ' ', code: 'Space', repeat: true }),
        activeCtx,
      ),
    ).toBeNull();
    expect(
      resolveGlobalShortcut(
        makeEvent({ key: 's', isComposing: true }),
        activeCtx,
      ),
    ).toBeNull();
    expect(
      resolveGlobalShortcut(
        makeEvent({ key: 's' }),
        makeCtx({ isShortcutsOpen: true }),
      ),
    ).toBeNull();
  });

  it('detects interactive controls correctly', () => {
    expect(
      isInteractiveTarget({ tagName: 'BUTTON' } as unknown as EventTarget),
    ).toBe(true);
    expect(isInteractiveTarget({ tagName: 'A' } as unknown as EventTarget)).toBe(
      true,
    );
    expect(
      isInteractiveTarget({
        tagName: 'DIV',
        getAttribute: (name: string) => (name === 'role' ? 'tab' : null),
      } as unknown as EventTarget),
    ).toBe(true);
    expect(
      isInteractiveTarget({ tagName: 'DIV' } as unknown as EventTarget),
    ).toBe(false);
  });

  it('includes all required shortcuts (including / and Ctrl+Shift+D) in the reference overlay', () => {
    const labels = SHORTCUT_REFERENCE.map((item) => item.keys.join('+'));
    expect(labels).toEqual([
      '/',
      'Enter',
      'Space',
      'E',
      'S',
      'Ctrl+Shift+D',
      'Esc',
    ]);
  });
});

describe('resolveEscapeAction', () => {
  it('follows strict priority: blur tag input -> close overlay -> stop voice -> no-op', () => {
    // 1. Tag input focused takes priority over overlays and voice
    expect(
      resolveEscapeAction({
        isTagInputFocused: true,
        isShortcutsOpen: true,
        isStatsOpen: true,
        isVoiceListening: true,
      }),
    ).toBe('blur-tag');

    // 2. Overlays close next (shortcuts reference before statistics)
    expect(
      resolveEscapeAction({
        isTagInputFocused: false,
        isShortcutsOpen: true,
        isStatsOpen: true,
        isVoiceListening: true,
      }),
    ).toBe('close-shortcuts');
    expect(
      resolveEscapeAction({
        isTagInputFocused: false,
        isShortcutsOpen: false,
        isStatsOpen: true,
        isVoiceListening: true,
      }),
    ).toBe('close-stats');

    // 3. Stop active voice recognition
    expect(
      resolveEscapeAction({
        isTagInputFocused: false,
        isShortcutsOpen: false,
        isStatsOpen: false,
        isVoiceListening: true,
      }),
    ).toBe('stop-voice');

    // 4. Otherwise do nothing
    expect(
      resolveEscapeAction({
        isTagInputFocused: false,
        isShortcutsOpen: false,
        isStatsOpen: false,
        isVoiceListening: false,
      }),
    ).toBeNull();
  });

  it('supports the / -> Escape -> S navigation sequence without losing text or triggering shortcuts while focused', () => {
    const bodyTarget = { tagName: 'BODY' } as unknown as EventTarget;
    const inputTarget = { tagName: 'INPUT' } as unknown as EventTarget;

    // Step 1: Press `/` from body -> focuses tag input
    expect(
      shouldTriggerFocusShortcut(
        makeEvent({ key: '/', target: bodyTarget }),
        false,
        false,
      ),
    ).toBe(true);

    // While focused in tag input, `S` must NOT open Statistics
    expect(
      resolveGlobalShortcut(
        makeEvent({ key: 's', target: inputTarget }),
        makeCtx({ isTagInputTarget: true, isTagInputReadOnly: false }),
      ),
    ).toBeNull();

    // Step 2: Press `Escape` while tag input is focused -> blurs it
    expect(
      resolveEscapeAction({
        isTagInputFocused: true,
        isShortcutsOpen: false,
        isStatsOpen: false,
        isVoiceListening: false,
      }),
    ).toBe('blur-tag');

    // Step 3: After blur (focus back on body), press `S` -> opens Statistics
    expect(
      resolveGlobalShortcut(
        makeEvent({ key: 's', target: bodyTarget }),
        makeCtx({ isTagInputTarget: false }),
      ),
    ).toBe('toggle-stats');

    // Pressing `/` again (with Statistics closed) focuses tag input as before
    expect(
      shouldTriggerFocusShortcut(
        makeEvent({ key: '/', target: bodyTarget }),
        false,
        false,
      ),
    ).toBe(true);
  });
});
