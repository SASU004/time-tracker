import { describe, expect, it, vi } from 'vitest';
import {
  createPiPController,
  isDocumentPiPSupported,
  type PiPCallbacks,
  type PiPSnapshot,
} from '../src/pip';

interface FakeNode {
  tagName: string;
  className: string;
  textContent: string;
  title: string;
  type: string;
  dataset: Record<string, string>;
  style: Record<string, string>;
  children: FakeNode[];
  attrs: Map<string, string>;
  listeners: Map<string, Array<(event: unknown) => void>>;
  setAttribute(name: string, value: string): void;
  append(...nodes: FakeNode[]): void;
  appendChild(node: FakeNode): FakeNode;
  replaceChildren(...nodes: FakeNode[]): void;
  addEventListener(type: string, fn: (event: unknown) => void): void;
  removeEventListener(type: string, fn: (event: unknown) => void): void;
  dispatch(type: string, event?: unknown): void;
}

function makeFakeNode(tagName: string): FakeNode {
  const node: FakeNode = {
    tagName,
    className: '',
    textContent: '',
    title: '',
    type: '',
    dataset: {},
    style: {},
    children: [],
    attrs: new Map(),
    listeners: new Map(),
    setAttribute(name, value) {
      node.attrs.set(name, value);
    },
    append(...nodes) {
      node.children.push(...nodes);
    },
    appendChild(child) {
      node.children.push(child);
      return child;
    },
    replaceChildren(...nodes) {
      node.children = [...nodes];
    },
    addEventListener(type, fn) {
      const list = node.listeners.get(type) ?? [];
      list.push(fn);
      node.listeners.set(type, list);
    },
    removeEventListener(type, fn) {
      const list = node.listeners.get(type);
      if (!list) return;
      node.listeners.set(
        type,
        list.filter((entry) => entry !== fn),
      );
    },
    dispatch(type, event = {}) {
      for (const fn of [...(node.listeners.get(type) ?? [])]) {
        fn(event);
      }
    },
  };
  return node;
}

function makeFakePiPWindow() {
  const head = makeFakeNode('head');
  const body = makeFakeNode('body');
  const docListeners = new Map<string, Array<(event: unknown) => void>>();
  const winListeners = new Map<string, Array<(event: unknown) => void>>();

  const fakeDoc = {
    title: '',
    head,
    body,
    createElement: (tag: string) => makeFakeNode(tag),
    createElementNS: (_ns: string, tag: string) => makeFakeNode(tag),
    addEventListener: (type: string, fn: (event: unknown) => void) => {
      const list = docListeners.get(type) ?? [];
      list.push(fn);
      docListeners.set(type, list);
    },
    removeEventListener: (type: string, fn: (event: unknown) => void) => {
      const list = docListeners.get(type);
      if (!list) return;
      docListeners.set(
        type,
        list.filter((entry) => entry !== fn),
      );
    },
    dispatch: (type: string, event: unknown) => {
      for (const fn of [...(docListeners.get(type) ?? [])]) {
        fn(event);
      }
    },
  };

  const fakeWin = {
    closed: false,
    document: fakeDoc,
    close: vi.fn(() => {
      fakeWin.closed = true;
    }),
    addEventListener: (type: string, fn: (event: unknown) => void) => {
      const list = winListeners.get(type) ?? [];
      list.push(fn);
      winListeners.set(type, list);
    },
    removeEventListener: (type: string, fn: (event: unknown) => void) => {
      const list = winListeners.get(type);
      if (!list) return;
      winListeners.set(
        type,
        list.filter((entry) => entry !== fn),
      );
    },
    dispatch: (type: string, event: unknown = {}) => {
      for (const fn of [...(winListeners.get(type) ?? [])]) {
        fn(event);
      }
    },
    docListeners,
    winListeners,
  };

  return fakeWin;
}

function makeCallbacks(overrides: Partial<PiPCallbacks> = {}): PiPCallbacks {
  return {
    onPause: vi.fn(),
    onResume: vi.fn(),
    onEnd: vi.fn(),
    onReturnToApp: vi.fn(),
    onKeydown: vi.fn(),
    onOpenChange: vi.fn(),
    onOpenFailed: vi.fn(),
    ...overrides,
  };
}

const runningSnapshot: PiPSnapshot = {
  clock: '00:01:23',
  status: 'running',
  tag: 'Coding',
  color: '#1f9d8a',
};

describe('isDocumentPiPSupported', () => {
  it('detects support accurately', () => {
    expect(isDocumentPiPSupported({})).toBe(false);
    expect(
      isDocumentPiPSupported({
        documentPictureInPicture: { requestWindow: vi.fn() },
      }),
    ).toBe(true);
  });
});

describe('createPiPController', () => {
  it('fails gracefully when Document PiP is unsupported', () => {
    const callbacks = makeCallbacks();
    const controller = createPiPController(callbacks, {});

    expect(controller.isSupported).toBe(false);
    controller.open(runningSnapshot);
    expect(controller.isOpen).toBe(false);
    expect(callbacks.onOpenFailed).toHaveBeenCalledTimes(1);
    expect(callbacks.onOpenChange).not.toHaveBeenCalled();
  });

  it('opens a compact PiP window, syncs state, and prevents duplicate windows', async () => {
    const fakeWin = makeFakePiPWindow();
    const requestWindow = vi.fn(async () => fakeWin as unknown as Window);
    const callbacks = makeCallbacks();

    const controller = createPiPController(callbacks, {
      documentPictureInPicture: { requestWindow },
    });

    // Double-open while opening must only call requestWindow once
    controller.open(runningSnapshot);
    controller.open(runningSnapshot);
    expect(requestWindow).toHaveBeenCalledTimes(1);
    expect(requestWindow).toHaveBeenCalledWith({ width: 340, height: 212 });

    await Promise.resolve();
    await Promise.resolve();

    expect(controller.isOpen).toBe(true);
    expect(callbacks.onOpenChange).toHaveBeenCalledWith(true);
    expect(fakeWin.document.title).toBe('00:01:23 · Coding');

    // Opening again while open must reuse existing window
    controller.open({ ...runningSnapshot, clock: '00:01:25' });
    expect(requestWindow).toHaveBeenCalledTimes(1);
    expect(fakeWin.document.title).toBe('00:01:25 · Coding');

    // Sync paused state
    controller.sync({
      clock: '00:01:25',
      status: 'paused',
      tag: 'Coding',
      color: '#1f9d8a',
    });
    expect(fakeWin.document.title).toBe('Paused · Coding');
  });

  it('wires Pause/Resume/End/Return controls and forwards PiP keydown events', async () => {
    const fakeWin = makeFakePiPWindow();
    const requestWindow = vi.fn(async () => fakeWin as unknown as Window);
    const callbacks = makeCallbacks();

    const controller = createPiPController(callbacks, {
      documentPictureInPicture: { requestWindow },
    });

    controller.open(runningSnapshot);
    await Promise.resolve();
    await Promise.resolve();

    const shell = fakeWin.document.body.children[0]!;
    const header = shell.children[0]!;
    const returnBtn = header.children[1]!;
    const controls = shell.children[2]!;
    const pauseBtn = controls.children[0]!;
    const endBtn = controls.children[1]!;

    returnBtn.dispatch('click');
    pauseBtn.dispatch('click');
    endBtn.dispatch('click');

    expect(callbacks.onReturnToApp).toHaveBeenCalledTimes(1);
    expect(callbacks.onPause).toHaveBeenCalledTimes(1);
    expect(callbacks.onEnd).toHaveBeenCalledTimes(1);

    // Switch to paused and verify Resume button fires onResume
    controller.sync({ ...runningSnapshot, status: 'paused' });
    const resumeBtn = controls.children[0]!;
    resumeBtn.dispatch('click');
    expect(callbacks.onResume).toHaveBeenCalledTimes(1);

    // Keyboard event inside PiP document forwards cleanly
    const fakeKeyEvent = { key: ' ', code: 'Space' };
    fakeWin.document.dispatch('keydown', fakeKeyEvent);
    expect(callbacks.onKeydown).toHaveBeenCalledWith(fakeKeyEvent, fakeWin);
  });

  it('cleans up listeners on manual PiP close without ending the session', async () => {
    const fakeWin = makeFakePiPWindow();
    const requestWindow = vi.fn(async () => fakeWin as unknown as Window);
    const callbacks = makeCallbacks();

    const controller = createPiPController(callbacks, {
      documentPictureInPicture: { requestWindow },
    });

    controller.open(runningSnapshot);
    await Promise.resolve();
    await Promise.resolve();

    expect(fakeWin.docListeners.get('keydown')?.length).toBe(1);
    fakeWin.closed = true;
    fakeWin.dispatch('pagehide');

    expect(controller.isOpen).toBe(false);
    expect(callbacks.onOpenChange).toHaveBeenCalledWith(false);
    expect(callbacks.onEnd).not.toHaveBeenCalled();
    expect(callbacks.onPause).not.toHaveBeenCalled();
    expect(fakeWin.docListeners.get('keydown')?.length ?? 0).toBe(0);
  });

  it('closes immediately if the session ends before requestWindow resolves', async () => {
    let resolveWin!: (win: Window) => void;
    const requestWindow = vi.fn(
      () => new Promise<Window>((resolve) => { resolveWin = resolve; }),
    );
    const fakeWin = makeFakePiPWindow();
    const callbacks = makeCallbacks();

    const controller = createPiPController(callbacks, {
      documentPictureInPicture: { requestWindow },
    });

    controller.open(runningSnapshot);
    controller.sync({ ...runningSnapshot, status: 'idle', tag: '' });

    resolveWin(fakeWin as unknown as Window);
    await Promise.resolve();
    await Promise.resolve();

    expect(fakeWin.close).toHaveBeenCalledTimes(1);
    expect(controller.isOpen).toBe(false);
  });

  it('handles rejected or throwing requestWindow gracefully', async () => {
    const callbacks1 = makeCallbacks();
    const c1 = createPiPController(callbacks1, {
      documentPictureInPicture: {
        requestWindow: vi.fn(() => Promise.reject(new Error('blocked'))),
      },
    });
    c1.open(runningSnapshot);
    await Promise.resolve();
    await Promise.resolve();
    expect(c1.isOpen).toBe(false);
    expect(callbacks1.onOpenFailed).toHaveBeenCalledTimes(1);

    const callbacks2 = makeCallbacks();
    const c2 = createPiPController(callbacks2, {
      documentPictureInPicture: {
        requestWindow: vi.fn(() => {
          throw new Error('sync fail');
        }),
      },
    });
    c2.open(runningSnapshot);
    expect(c2.isOpen).toBe(false);
    expect(callbacks2.onOpenFailed).toHaveBeenCalledTimes(1);
  });

  it('closes cleanly on dispose without invoking onOpenChange', async () => {
    const fakeWin = makeFakePiPWindow();
    const callbacks = makeCallbacks();
    const controller = createPiPController(callbacks, {
      documentPictureInPicture: {
        requestWindow: vi.fn(async () => fakeWin as unknown as Window),
      },
    });

    controller.open(runningSnapshot);
    await Promise.resolve();
    await Promise.resolve();

    (callbacks.onOpenChange as ReturnType<typeof vi.fn>).mockClear();
    controller.dispose();

    expect(fakeWin.close).toHaveBeenCalledTimes(1);
    expect(controller.isOpen).toBe(false);
    expect(callbacks.onOpenChange).not.toHaveBeenCalled();
  });
});
