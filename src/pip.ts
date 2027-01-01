import type { TimerStatus } from './types';

export interface DocumentPiPWindowOptions {
  width?: number;
  height?: number;
  disallowReturnToOpener?: boolean;
}

export interface DocumentPictureInPictureLike {
  readonly window?: Window | null;
  requestWindow(options?: DocumentPiPWindowOptions): Promise<Window>;
}

export interface PiPHostWindow {
  documentPictureInPicture?: DocumentPictureInPictureLike;
}

export interface PiPSnapshot {
  clock: string;
  status: TimerStatus;
  tag: string;
  color: string;
}

export interface PiPCallbacks {
  onPause: () => void;
  onResume: () => void;
  onEnd: () => void;
  onReturnToApp: () => void;
  onKeydown: (event: KeyboardEvent, pipWindow: Window) => void;
  onOpenChange: (isOpen: boolean) => void;
  onOpenFailed?: () => void;
}

export interface PiPController {
  readonly isSupported: boolean;
  readonly isOpen: boolean;
  open(snapshot: PiPSnapshot): void;
  close(): void;
  sync(snapshot: PiPSnapshot): void;
  dispose(): void;
}

const PIP_WIDTH = 340;
const PIP_HEIGHT = 212;

const PIP_STYLES = `
:root {
  --bg: #0b0c0e;
  --surface: #18191d;
  --surface-hover: #212329;
  --border: #262930;
  --border-strong: #343842;
  --text: #eceef2;
  --text-secondary: #9a9ea8;
  --text-muted: #666b76;
  --accent: #1f9d8a;
  --accent-text: #5fd1be;
  --accent-dim: rgba(31, 157, 138, 0.16);
  --paused: #e5b84b;
  --font-sans: ui-sans-serif, -apple-system, BlinkMacSystemFont, "Segoe UI",
    "Inter", Roboto, "Helvetica Neue", Arial, sans-serif;
  --font-mono: ui-monospace, "JetBrains Mono", "SFMono-Regular", "Cascadia Code",
    "Fira Code", Menlo, Consolas, monospace;
}

*, *::before, *::after {
  box-sizing: border-box;
}

html, body {
  margin: 0;
  padding: 0;
  width: 100%;
  height: 100%;
  overflow: hidden;
  background-color: var(--bg);
  color: var(--text);
  font-family: var(--font-sans);
  -webkit-font-smoothing: antialiased;
  -moz-osx-font-smoothing: grayscale;
}

button {
  font: inherit;
  color: inherit;
  cursor: pointer;
  background: none;
  border: none;
  padding: 0;
}

:focus-visible {
  outline: 1.5px solid #7aa2f7;
  outline-offset: 2px;
}

.pip-shell {
  width: 100%;
  height: 100%;
  padding: 14px 18px 16px;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  gap: 10px;
}

.pip-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  min-width: 0;
}

.pip-meta {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  flex: 1;
}

.pip-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  flex-shrink: 0;
  background-color: var(--accent);
}

.pip-tag {
  font-size: 0.9rem;
  font-weight: 500;
  color: var(--text);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  min-width: 0;
}

.pip-state {
  font-size: 0.66rem;
  font-weight: 500;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: var(--accent-text);
  flex-shrink: 0;
}

.pip-shell[data-status="paused"] .pip-state {
  color: var(--paused);
}

.pip-shell[data-status="idle"] .pip-state {
  color: var(--text-muted);
}

.pip-return {
  width: 28px;
  height: 28px;
  border-radius: 7px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: var(--text-muted);
  flex-shrink: 0;
  transition: color 140ms ease, background-color 140ms ease;
}

.pip-return:hover {
  color: var(--text);
  background-color: var(--surface);
}

.pip-return svg {
  width: 14px;
  height: 14px;
}

.pip-clock {
  font-family: var(--font-mono);
  font-variant-numeric: tabular-nums;
  font-size: clamp(2.15rem, 15vw, 3.05rem);
  font-weight: 400;
  line-height: 1;
  letter-spacing: -0.025em;
  text-align: center;
  color: var(--text);
  user-select: none;
  margin: 2px 0;
  transition: color 140ms ease;
}

.pip-shell[data-status="paused"] .pip-clock {
  color: var(--text-secondary);
}

.pip-shell[data-status="idle"] .pip-clock {
  color: var(--text-muted);
}

.pip-controls {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 10px;
}

.pip-btn {
  flex: 1;
  height: 36px;
  padding: 0 14px;
  border-radius: 8px;
  border: 1px solid var(--border-strong);
  background-color: var(--surface);
  color: var(--text);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 7px;
  font-size: 0.78rem;
  font-weight: 500;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  transition: border-color 140ms ease, background-color 140ms ease, color 140ms ease;
}

.pip-btn svg {
  width: 12px;
  height: 12px;
  flex-shrink: 0;
}

.pip-btn:hover {
  background-color: var(--surface-hover);
  border-color: var(--accent);
}

.pip-btn-primary {
  border-color: rgba(31, 157, 138, 0.5);
  background-color: var(--accent-dim);
  color: var(--accent-text);
}

.pip-btn-primary:hover {
  border-color: var(--accent);
  background-color: rgba(31, 157, 138, 0.25);
  color: var(--text);
}

.pip-btn-quiet {
  border-color: var(--border);
  background-color: transparent;
  color: var(--text-secondary);
}

.pip-btn-quiet:hover {
  border-color: var(--border-strong);
  background-color: var(--surface);
  color: var(--text);
}
`;

function createPipIcon(
  doc: Document,
  pathData: string,
  stroked = false,
): SVGSVGElement {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = doc.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 16 16');
  svg.setAttribute('aria-hidden', 'true');
  if (stroked) {
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '1.5');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
  } else {
    svg.setAttribute('fill', 'currentColor');
  }
  const path = doc.createElementNS(ns, 'path');
  path.setAttribute('d', pathData);
  svg.appendChild(path);
  return svg;
}

export function isDocumentPiPSupported(
  win: PiPHostWindow = typeof window !== 'undefined'
    ? (window as unknown as PiPHostWindow)
    : {},
): boolean {
  return typeof win.documentPictureInPicture?.requestWindow === 'function';
}

export function createPiPController(
  callbacks: PiPCallbacks,
  host: PiPHostWindow = typeof window !== 'undefined'
    ? (window as unknown as PiPHostWindow)
    : {},
): PiPController {
  let pipWindow: Window | null = null;
  let isOpening = false;
  let disposed = false;
  let latestSnapshot: PiPSnapshot = {
    clock: '00:00:00',
    status: 'idle',
    tag: '',
    color: '#1f9d8a',
  };

  let shellEl: HTMLDivElement | null = null;
  let dotEl: HTMLSpanElement | null = null;
  let tagEl: HTMLSpanElement | null = null;
  let stateEl: HTMLSpanElement | null = null;
  let clockEl: HTMLDivElement | null = null;
  let controlsEl: HTMLDivElement | null = null;
  let pauseBtnEl: HTMLButtonElement | null = null;
  let resumeBtnEl: HTMLButtonElement | null = null;
  let endBtnEl: HTMLButtonElement | null = null;
  let returnBtnEl: HTMLButtonElement | null = null;
  let lastRenderedStatus: TimerStatus | null = null;
  let keydownHandler: ((event: KeyboardEvent) => void) | null = null;
  let pagehideHandler: (() => void) | null = null;

  function clearRefs(): void {
    shellEl = null;
    dotEl = null;
    tagEl = null;
    stateEl = null;
    clockEl = null;
    controlsEl = null;
    pauseBtnEl = null;
    resumeBtnEl = null;
    endBtnEl = null;
    returnBtnEl = null;
    lastRenderedStatus = null;
    keydownHandler = null;
    pagehideHandler = null;
  }

  function teardownWindow(notifyClosed: boolean): void {
    const win = pipWindow;
    if (win) {
      if (keydownHandler) {
        try {
          win.document.removeEventListener('keydown', keydownHandler);
        } catch {
          // Ignore teardown errors if document is already gone.
        }
      }
      if (pagehideHandler) {
        try {
          win.removeEventListener('pagehide', pagehideHandler);
        } catch {
          // Ignore teardown errors.
        }
      }
    }
    pipWindow = null;
    clearRefs();
    if (notifyClosed && !disposed) {
      callbacks.onOpenChange(false);
    }
  }

  function applySnapshot(snapshot: PiPSnapshot): void {
    latestSnapshot = snapshot;
    if (!pipWindow || pipWindow.closed || !shellEl || !clockEl || !tagEl || !dotEl || !stateEl || !controlsEl) {
      return;
    }

    shellEl.dataset.status = snapshot.status;
    dotEl.style.backgroundColor =
      snapshot.status === 'idle' ? '#666b76' : snapshot.color;
    tagEl.textContent = snapshot.tag || 'Time Tracker';
    tagEl.title = snapshot.tag || 'Time Tracker';

    if (snapshot.status === 'running') {
      stateEl.textContent = 'Running';
      pipWindow.document.title = `${snapshot.clock} · ${snapshot.tag}`;
    } else if (snapshot.status === 'paused') {
      stateEl.textContent = 'Paused';
      pipWindow.document.title = `Paused · ${snapshot.tag}`;
    } else {
      stateEl.textContent = 'Ready';
      pipWindow.document.title = 'Time Tracker';
    }

    clockEl.textContent = snapshot.clock;

    if (snapshot.status !== lastRenderedStatus) {
      lastRenderedStatus = snapshot.status;
      if (snapshot.status === 'running' && pauseBtnEl && endBtnEl) {
        controlsEl.replaceChildren(pauseBtnEl, endBtnEl);
      } else if (snapshot.status === 'paused' && resumeBtnEl && endBtnEl) {
        controlsEl.replaceChildren(resumeBtnEl, endBtnEl);
      } else if (returnBtnEl) {
        controlsEl.replaceChildren(returnBtnEl);
      }
    }
  }

  function mountPiPDom(win: Window): void {
    const doc = win.document;
    doc.title = 'Time Tracker';

    const style = doc.createElement('style');
    style.textContent = PIP_STYLES;
    doc.head.replaceChildren(style);

    const shell = doc.createElement('div');
    shell.className = 'pip-shell';
    shell.dataset.status = latestSnapshot.status;

    const header = doc.createElement('div');
    header.className = 'pip-header';

    const meta = doc.createElement('div');
    meta.className = 'pip-meta';

    const dot = doc.createElement('span');
    dot.className = 'pip-dot';

    const tag = doc.createElement('span');
    tag.className = 'pip-tag';

    const stateLabel = doc.createElement('span');
    stateLabel.className = 'pip-state';

    meta.append(dot, tag, stateLabel);

    const expandBackBtn = doc.createElement('button');
    expandBackBtn.type = 'button';
    expandBackBtn.className = 'pip-return';
    expandBackBtn.setAttribute('aria-label', 'Return to main app');
    expandBackBtn.title = 'Return to main app';
    expandBackBtn.appendChild(
      createPipIcon(doc, 'M10 3h3v3M6 13H3v-3M13 3L9 7M3 13l4-4', true),
    );
    expandBackBtn.addEventListener('click', () => {
      callbacks.onReturnToApp();
    });

    header.append(meta, expandBackBtn);

    const clock = doc.createElement('div');
    clock.className = 'pip-clock';
    clock.setAttribute('role', 'timer');
    clock.setAttribute('aria-live', 'off');

    const controls = doc.createElement('div');
    controls.className = 'pip-controls';

    const pauseBtn = doc.createElement('button');
    pauseBtn.type = 'button';
    pauseBtn.className = 'pip-btn';
    pauseBtn.appendChild(
      createPipIcon(doc, 'M3.5 2.5h3v11h-3v-11zm6 0h3v11h-3v-11z'),
    );
    const pauseText = doc.createElement('span');
    pauseText.textContent = 'Pause';
    pauseBtn.appendChild(pauseText);
    pauseBtn.addEventListener('click', () => callbacks.onPause());

    const resumeBtn = doc.createElement('button');
    resumeBtn.type = 'button';
    resumeBtn.className = 'pip-btn pip-btn-primary';
    resumeBtn.appendChild(createPipIcon(doc, 'M4 2.5l9 5.5-9 5.5V2.5z'));
    const resumeText = doc.createElement('span');
    resumeText.textContent = 'Resume';
    resumeBtn.appendChild(resumeText);
    resumeBtn.addEventListener('click', () => callbacks.onResume());

    const endBtn = doc.createElement('button');
    endBtn.type = 'button';
    endBtn.className = 'pip-btn pip-btn-quiet';
    endBtn.appendChild(createPipIcon(doc, 'M3.5 3.5h9v9h-9v-9z'));
    const endText = doc.createElement('span');
    endText.textContent = 'End';
    endBtn.appendChild(endText);
    endBtn.addEventListener('click', () => callbacks.onEnd());

    const returnBtn = doc.createElement('button');
    returnBtn.type = 'button';
    returnBtn.className = 'pip-btn pip-btn-quiet';
    returnBtn.textContent = 'Open tracker';
    returnBtn.addEventListener('click', () => callbacks.onReturnToApp());

    shell.append(header, clock, controls);
    doc.body.replaceChildren(shell);

    shellEl = shell;
    dotEl = dot;
    tagEl = tag;
    stateEl = stateLabel;
    clockEl = clock;
    controlsEl = controls;
    pauseBtnEl = pauseBtn;
    resumeBtnEl = resumeBtn;
    endBtnEl = endBtn;
    returnBtnEl = returnBtn;
    lastRenderedStatus = null;

    keydownHandler = (event: KeyboardEvent) => {
      callbacks.onKeydown(event, win);
    };
    doc.addEventListener('keydown', keydownHandler);

    pagehideHandler = () => {
      teardownWindow(true);
    };
    win.addEventListener('pagehide', pagehideHandler);

    applySnapshot(latestSnapshot);
  }

  /**
   * Must be called synchronously from a user activation handler (click / keydown)
   * so the browser allows Document Picture-in-Picture to open.
   */
  function open(snapshot: PiPSnapshot): void {
    latestSnapshot = snapshot;

    if (disposed) return;

    if (pipWindow && !pipWindow.closed) {
      applySnapshot(snapshot);
      return;
    }

    const api = host.documentPictureInPicture;
    if (!api || typeof api.requestWindow !== 'function') {
      callbacks.onOpenFailed?.();
      return;
    }

    if (isOpening) return;
    isOpening = true;

    let promise: Promise<Window>;
    try {
      promise = api.requestWindow({
        width: PIP_WIDTH,
        height: PIP_HEIGHT,
      });
    } catch {
      isOpening = false;
      callbacks.onOpenFailed?.();
      return;
    }

    promise.then(
      (win) => {
        isOpening = false;
        if (disposed || win.closed) {
          try {
            if (!win.closed) win.close();
          } catch {
            // Ignore close errors.
          }
          return;
        }
        // If session already ended before window finished opening, close cleanly.
        if (latestSnapshot.status === 'idle') {
          try {
            win.close();
          } catch {
            // Ignore close errors.
          }
          return;
        }
        pipWindow = win;
        mountPiPDom(win);
        callbacks.onOpenChange(true);
      },
      () => {
        isOpening = false;
        callbacks.onOpenFailed?.();
      },
    );
  }

  function close(): void {
    const win = pipWindow;
    teardownWindow(true);
    if (win && !win.closed) {
      try {
        win.close();
      } catch {
        // Ignore close errors.
      }
    }
  }

  function sync(snapshot: PiPSnapshot): void {
    latestSnapshot = snapshot;
    if (pipWindow && !pipWindow.closed) {
      applySnapshot(snapshot);
    }
  }

  function dispose(): void {
    disposed = true;
    const win = pipWindow;
    teardownWindow(false);
    if (win && !win.closed) {
      try {
        win.close();
      } catch {
        // Ignore close errors.
      }
    }
  }

  return {
    get isSupported() {
      return isDocumentPiPSupported(host);
    },
    get isOpen() {
      return pipWindow !== null && !pipWindow.closed;
    },
    open,
    close,
    sync,
    dispose,
  };
}
