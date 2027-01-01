import { describe, expect, it, vi } from 'vitest';
import {
  applyVoiceTranscript,
  createVoiceInputController,
  getSpeechRecognitionErrorMessage,
  isEditableElement,
  shouldTriggerFocusShortcut,
  shouldTriggerVoiceShortcut,
  type SpeechRecognitionErrorEventLike,
  type SpeechRecognitionEventLike,
  type SpeechRecognitionLike,
} from '../src/voice';

class MockRecognition implements SpeechRecognitionLike {
  static latest: MockRecognition | null = null;
  lang = '';
  continuous = false;
  interimResults = false;
  maxAlternatives = 1;
  onstart: (() => void) | null = null;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null = null;
  onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null = null;
  onend: (() => void) | null = null;
  start = vi.fn(() => {
    this.onstart?.();
  });
  stop = vi.fn(() => {
    this.onend?.();
  });
  abort = vi.fn(() => {
    this.onend?.();
  });

  constructor() {
    MockRecognition.latest = this;
  }
}

describe('applyVoiceTranscript', () => {
  it('capitalizes first letter when input is empty without forcing Title Case', () => {
    expect(applyVoiceTranscript('', 'gate')).toBe('Gate');
    expect(applyVoiceTranscript('', 'competitive programming')).toBe(
      'Competitive programming',
    );
    expect(applyVoiceTranscript('   ', '  research  ')).toBe('Research');
  });

  it('appends without overwriting existing text', () => {
    expect(applyVoiceTranscript('Competitive', 'programming')).toBe(
      'Competitive programming',
    );
    expect(applyVoiceTranscript('study ', 'session')).toBe('Study session');
    expect(applyVoiceTranscript('Gate', '   ')).toBe('Gate');
  });
});

describe('createVoiceInputController', () => {
  it('handles unsupported browsers gracefully', () => {
    const onError = vi.fn();
    const onListeningChange = vi.fn();
    const onTranscript = vi.fn();

    const controller = createVoiceInputController(
      { onError, onListeningChange, onTranscript },
      {},
    );

    expect(controller.isSupported).toBe(false);
    expect(controller.start()).toBe(false);
    expect(onError).toHaveBeenCalledWith(
      'Voice input is unavailable in this browser.',
    );
    expect(onListeningChange).not.toHaveBeenCalled();
  });

  it('supports webkitSpeechRecognition, uses navigator.language, emits transcript, and stops automatically', () => {
    MockRecognition.latest = null;
    const listeningStates: boolean[] = [];
    const transcripts: string[] = [];
    const onError = vi.fn();

    const controller = createVoiceInputController(
      {
        onListeningChange: (val) => listeningStates.push(val),
        onTranscript: (text) => transcripts.push(text),
        onError,
      },
      {
        webkitSpeechRecognition: MockRecognition,
        navigator: { language: 'en-GB' },
      },
    );

    expect(controller.isSupported).toBe(true);
    expect(controller.start()).toBe(true);
    expect(controller.isListening).toBe(true);

    const instance = MockRecognition.latest!;
    expect(instance.lang).toBe('en-GB');
    expect(instance.continuous).toBe(false);
    expect(instance.interimResults).toBe(false);

    instance.onresult?.({
      resultIndex: 0,
      results: {
        length: 1,
        0: {
          length: 1,
          0: { transcript: 'competitive programming' },
        },
      },
    });

    expect(transcripts).toEqual(['competitive programming']);
    expect(instance.stop).toHaveBeenCalledTimes(1);
    expect(controller.isListening).toBe(false);
    expect(listeningStates).toEqual([true, false]);
    expect(onError).not.toHaveBeenCalled();
  });

  it('toggles listening off when called again', () => {
    MockRecognition.latest = null;
    const controller = createVoiceInputController(
      {
        onListeningChange: vi.fn(),
        onTranscript: vi.fn(),
        onError: vi.fn(),
      },
      { SpeechRecognition: MockRecognition },
    );

    controller.toggle();
    expect(controller.isListening).toBe(true);
    const instance = MockRecognition.latest!;

    controller.toggle();
    expect(instance.stop).toHaveBeenCalledTimes(1);
    expect(controller.isListening).toBe(false);
  });

  it('handles permission denial and other recognition errors cleanly', () => {
    MockRecognition.latest = null;
    const onError = vi.fn();

    const controller = createVoiceInputController(
      {
        onListeningChange: vi.fn(),
        onTranscript: vi.fn(),
        onError,
      },
      { SpeechRecognition: MockRecognition },
    );

    controller.start();
    const instance = MockRecognition.latest!;
    instance.onerror?.({ error: 'not-allowed' });
    instance.onend?.();

    expect(onError).toHaveBeenCalledWith('Microphone access denied.');
    expect(controller.isListening).toBe(false);

    expect(getSpeechRecognitionErrorMessage('service-not-allowed')).toBe(
      'Microphone access denied.',
    );
    expect(getSpeechRecognitionErrorMessage('aborted')).toBeNull();
    expect(getSpeechRecognitionErrorMessage('audio-capture')).toBe(
      'No microphone detected.',
    );
    expect(getSpeechRecognitionErrorMessage('no-speech')).toBe(
      'No speech detected.',
    );
    expect(getSpeechRecognitionErrorMessage('network')).toBe(
      'Voice input needs a connection.',
    );
  });

  it('recovers gracefully if recognition.start() throws', () => {
    class ThrowingRecognition extends MockRecognition {
      override start = vi.fn(() => {
        throw new Error('boom');
      });
    }

    const onError = vi.fn();
    const controller = createVoiceInputController(
      {
        onListeningChange: vi.fn(),
        onTranscript: vi.fn(),
        onError,
      },
      { SpeechRecognition: ThrowingRecognition },
    );

    expect(controller.start()).toBe(false);
    expect(controller.isListening).toBe(false);
    expect(onError).toHaveBeenCalledWith('Voice input could not start.');
  });

  it('aborts cleanly on dispose and ignores subsequent callbacks', () => {
    MockRecognition.latest = null;
    const onTranscript = vi.fn();
    const onListeningChange = vi.fn();

    const controller = createVoiceInputController(
      {
        onListeningChange,
        onTranscript,
        onError: vi.fn(),
      },
      { SpeechRecognition: MockRecognition },
    );

    controller.start();
    const instance = MockRecognition.latest!;
    controller.dispose();

    expect(instance.abort).toHaveBeenCalledTimes(1);
    expect(instance.onresult).toBeNull();
    expect(controller.isListening).toBe(false);
  });
});

describe('keyboard shortcuts', () => {
  it('identifies editable elements correctly', () => {
    expect(isEditableElement({ tagName: 'INPUT' } as unknown as EventTarget)).toBe(true);
    expect(isEditableElement({ tagName: 'TEXTAREA' } as unknown as EventTarget)).toBe(true);
    expect(isEditableElement({ tagName: 'SELECT' } as unknown as EventTarget)).toBe(true);
    expect(
      isEditableElement({ isContentEditable: true } as unknown as EventTarget),
    ).toBe(true);
    expect(
      isEditableElement({
        tagName: 'DIV',
        getAttribute: (name: string) => (name === 'contenteditable' ? '' : null),
      } as unknown as EventTarget),
    ).toBe(true);
    expect(isEditableElement({ tagName: 'DIV' } as unknown as EventTarget)).toBe(false);
    expect(isEditableElement(null)).toBe(false);
  });

  it('triggers / focus shortcut only from non-editable targets when idle and stats closed', () => {
    const base = {
      key: '/',
      ctrlKey: false,
      shiftKey: false,
      altKey: false,
      metaKey: false,
      target: { tagName: 'BODY' } as unknown as EventTarget,
    };

    expect(shouldTriggerFocusShortcut(base, false, false)).toBe(true);
    expect(shouldTriggerFocusShortcut(base, true, false)).toBe(false);
    expect(shouldTriggerFocusShortcut(base, false, true)).toBe(false);
    expect(
      shouldTriggerFocusShortcut({ ...base, ctrlKey: true }, false, false),
    ).toBe(false);
    expect(
      shouldTriggerFocusShortcut(
        { ...base, target: { tagName: 'INPUT' } as unknown as EventTarget },
        false,
        false,
      ),
    ).toBe(false);
    expect(
      shouldTriggerFocusShortcut(
        { ...base, target: { tagName: 'TEXTAREA' } as unknown as EventTarget },
        false,
        false,
      ),
    ).toBe(false);
    expect(
      shouldTriggerFocusShortcut(
        {
          ...base,
          target: { isContentEditable: true } as unknown as EventTarget,
        },
        false,
        false,
      ),
    ).toBe(false);
  });

  it('triggers Ctrl + Shift + D voice shortcut cleanly', () => {
    const base = {
      key: 'D',
      code: 'KeyD',
      ctrlKey: true,
      shiftKey: true,
      altKey: false,
      metaKey: false,
      repeat: false,
      target: { tagName: 'BODY' } as unknown as EventTarget,
    };

    expect(shouldTriggerVoiceShortcut(base, false, false)).toBe(true);
    expect(
      shouldTriggerVoiceShortcut({ ...base, key: 'd' }, false, false),
    ).toBe(true);
    expect(
      shouldTriggerVoiceShortcut({ ...base, repeat: true }, false, false),
    ).toBe(false);
    expect(
      shouldTriggerVoiceShortcut({ ...base, shiftKey: false }, false, false),
    ).toBe(false);
    expect(
      shouldTriggerVoiceShortcut({ ...base, altKey: true }, false, false),
    ).toBe(false);
    expect(shouldTriggerVoiceShortcut(base, true, false)).toBe(false);
    expect(shouldTriggerVoiceShortcut(base, false, true)).toBe(false);
  });
});
