import { capitalizeFirstLetter } from './timer';

export interface SpeechRecognitionAlternativeLike {
  readonly transcript: string;
}

export interface SpeechRecognitionResultLike {
  readonly isFinal?: boolean;
  readonly length: number;
  readonly [index: number]: SpeechRecognitionAlternativeLike | undefined;
}

export interface SpeechRecognitionResultListLike {
  readonly length: number;
  readonly [index: number]: SpeechRecognitionResultLike | undefined;
}

export interface SpeechRecognitionEventLike {
  readonly resultIndex?: number;
  readonly results: SpeechRecognitionResultListLike;
}

export interface SpeechRecognitionErrorEventLike {
  readonly error: string;
}

export interface SpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  onstart: (() => void) | null;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}

export type SpeechRecognitionConstructor = new () => SpeechRecognitionLike;

export interface VoiceHostWindow {
  SpeechRecognition?: SpeechRecognitionConstructor;
  webkitSpeechRecognition?: SpeechRecognitionConstructor;
  navigator?: { language?: string };
}

export interface VoiceControllerCallbacks {
  onListeningChange: (listening: boolean) => void;
  onTranscript: (transcript: string) => void;
  onError: (message: string) => void;
}

export interface VoiceInputController {
  readonly isSupported: boolean;
  readonly isListening: boolean;
  start(): boolean;
  stop(): void;
  toggle(): void;
  dispose(): void;
}

export function getSpeechRecognitionCtor(
  win: VoiceHostWindow = typeof window !== 'undefined'
    ? (window as unknown as VoiceHostWindow)
    : {},
): SpeechRecognitionConstructor | null {
  return win.SpeechRecognition ?? win.webkitSpeechRecognition ?? null;
}

/**
 * Combines recognized speech with the existing tag value without unexpectedly
 * overwriting what the user already typed. Always applies first-letter
 * capitalization via the existing timer helper.
 */
export function applyVoiceTranscript(
  existing: string,
  rawTranscript: string,
): string {
  const spoken = rawTranscript.trim();
  if (!spoken) return existing;

  const existingTrimmedEnd = existing.trimEnd();
  if (existingTrimmedEnd.trim().length === 0) {
    return capitalizeFirstLetter(spoken);
  }

  return capitalizeFirstLetter(`${existingTrimmedEnd} ${spoken}`);
}

export function getSpeechRecognitionErrorMessage(code: string): string | null {
  switch (code) {
    case 'aborted':
      return null;
    case 'not-allowed':
    case 'service-not-allowed':
      return 'Microphone access denied.';
    case 'audio-capture':
      return 'No microphone detected.';
    case 'no-speech':
      return 'No speech detected.';
    case 'network':
      return 'Voice input needs a connection.';
    default:
      return 'Voice input could not start.';
  }
}

export function isEditableElement(target: EventTarget | null): boolean {
  if (!target || typeof target !== 'object') return false;
  const el = target as {
    tagName?: unknown;
    isContentEditable?: unknown;
    getAttribute?: (name: string) => string | null;
  };
  if (typeof el.tagName === 'string') {
    const tag = el.tagName.toUpperCase();
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') {
      return true;
    }
  }
  if (el.isContentEditable === true) return true;
  if (typeof el.getAttribute === 'function') {
    const ce = el.getAttribute('contenteditable');
    if (ce === '' || ce === 'true' || ce === 'plaintext-only') {
      return true;
    }
  }
  return false;
}

export interface KeyEventLike {
  key: string;
  code?: string;
  ctrlKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
  metaKey: boolean;
  repeat?: boolean;
  isComposing?: boolean;
  target: EventTarget | null;
}

export function shouldTriggerFocusShortcut(
  event: KeyEventLike,
  isStatsOpen: boolean,
  isTagLocked: boolean,
): boolean {
  if (isStatsOpen || isTagLocked) return false;
  if (event.isComposing) return false;
  if (event.ctrlKey || event.metaKey || event.altKey) return false;
  if (event.key !== '/') return false;
  if (isEditableElement(event.target)) return false;
  return true;
}

export function shouldTriggerVoiceShortcut(
  event: KeyEventLike,
  isStatsOpen: boolean,
  isTagLocked: boolean,
): boolean {
  if (isStatsOpen || isTagLocked) return false;
  if (event.isComposing || event.repeat) return false;
  if (!event.ctrlKey || !event.shiftKey || event.altKey || event.metaKey) {
    return false;
  }
  const key = event.key.toLowerCase();
  return key === 'd' || event.code === 'KeyD';
}

export function createVoiceInputController(
  callbacks: VoiceControllerCallbacks,
  win: VoiceHostWindow = typeof window !== 'undefined'
    ? (window as unknown as VoiceHostWindow)
    : {},
): VoiceInputController {
  const Ctor = getSpeechRecognitionCtor(win);
  let recognition: SpeechRecognitionLike | null = null;
  let listening = false;
  let disposed = false;

  function setListening(next: boolean): void {
    if (listening === next) return;
    listening = next;
    if (!disposed) {
      callbacks.onListeningChange(next);
    }
  }

  function extractTranscript(event: SpeechRecognitionEventLike): string {
    const startIdx = event.resultIndex ?? 0;
    const parts: string[] = [];
    for (let i = startIdx; i < event.results.length; i++) {
      const result = event.results[i];
      const text = result?.[0]?.transcript;
      if (typeof text === 'string' && text.trim().length > 0) {
        parts.push(text.trim());
      }
    }
    return parts.join(' ').trim();
  }

  function start(): boolean {
    if (disposed) return false;

    if (!Ctor) {
      callbacks.onError('Voice input is unavailable in this browser.');
      return false;
    }

    if (listening || recognition) {
      return false;
    }

    try {
      const instance = new Ctor();
      instance.lang = win.navigator?.language || 'en-US';
      instance.continuous = false;
      instance.interimResults = false;
      instance.maxAlternatives = 1;

      recognition = instance;

      instance.onstart = () => {
        if (recognition !== instance) return;
        setListening(true);
      };

      instance.onresult = (event) => {
        if (recognition !== instance || disposed) return;
        const transcript = extractTranscript(event);
        if (transcript) {
          callbacks.onTranscript(transcript);
        }
        try {
          instance.stop();
        } catch {
          // Ignore stop errors if recognition already ended.
        }
      };

      instance.onerror = (event) => {
        if (recognition !== instance || disposed) return;
        const message = getSpeechRecognitionErrorMessage(event.error);
        if (message) {
          callbacks.onError(message);
        }
      };

      instance.onend = () => {
        if (recognition !== instance) return;
        recognition = null;
        setListening(false);
      };

      // Optimistically reflect starting state immediately while permission prompt shows
      setListening(true);
      instance.start();
      return true;
    } catch {
      recognition = null;
      setListening(false);
      callbacks.onError('Voice input could not start.');
      return false;
    }
  }

  function stop(): void {
    const active = recognition;
    if (!active) {
      setListening(false);
      return;
    }
    try {
      active.stop();
    } catch {
      recognition = null;
      setListening(false);
    }
  }

  function toggle(): void {
    if (listening || recognition) {
      stop();
    } else {
      start();
    }
  }

  function dispose(): void {
    disposed = true;
    const active = recognition;
    recognition = null;
    listening = false;
    if (active) {
      active.onstart = null;
      active.onresult = null;
      active.onerror = null;
      active.onend = null;
      try {
        active.abort();
      } catch {
        // Ignore abort errors during cleanup.
      }
    }
  }

  return {
    get isSupported() {
      return Ctor !== null;
    },
    get isListening() {
      return listening;
    },
    start,
    stop,
    toggle,
    dispose,
  };
}
