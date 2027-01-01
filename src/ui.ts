import { aggregatePeriod, formatDuration } from './aggregation';
import {
  STORAGE_KEY,
  buildExportPayload,
  getExportFilename,
  loadState,
  mergeStates,
  parseImportJson,
  saveState,
  type ImportPreview,
} from './storage';
import {
  endSession,
  formatStopwatch,
  getElapsedMs,
  getSessionStatus,
  normalizeTag,
  pauseSession,
  resumeSession,
  startSession,
} from './timer';
import type { Period, TimerStatus, TrackerState } from './types';

const APP_TITLE = 'Time Tracker';
const TICK_INTERVAL_MS = 250;

const PERIOD_LABELS: Record<Period, string> = {
  today: 'Today',
  week: 'This week',
  month: 'This month',
};

const PERIOD_EMPTY_TEXT: Record<Period, string> = {
  today: 'No time tracked today.',
  week: 'No time tracked this week.',
  month: 'No time tracked this month.',
};

type ImportNoticeState =
  | { kind: 'none' }
  | { kind: 'error'; message: string }
  | { kind: 'preview'; preview: ImportPreview }
  | { kind: 'info'; message: string };

function createSvgIcon(pathData: string, viewBox = '0 0 16 16'): SVGSVGElement {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', viewBox);
  svg.setAttribute('fill', 'currentColor');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(ns, 'path');
  path.setAttribute('d', pathData);
  svg.appendChild(path);
  return svg;
}

function createStrokeIcon(pathData: string, viewBox = '0 0 16 16'): SVGSVGElement {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', viewBox);
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.5');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(ns, 'path');
  path.setAttribute('d', pathData);
  svg.appendChild(path);
  return svg;
}

export function mountApp(root: HTMLElement): () => void {
  let state: TrackerState = loadState();
  let selectedPeriod: Period = 'today';
  let isStatsOpen = false;
  let importNotice: ImportNoticeState = { kind: 'none' };
  let lastRenderedClock = '';
  let lastRenderedStatus: TimerStatus | null = null;
  let lastStatsMinuteKey = '';
  let tickTimer: number | null = null;
  let infoTimeout: number | null = null;

  // Build static shell
  const shell = document.createElement('div');
  shell.className = 'app-shell';
  shell.dataset.status = 'idle';

  // Top bar (only the subtle Statistics button)
  const topBar = document.createElement('header');
  topBar.className = 'top-bar';

  const statsButton = document.createElement('button');
  statsButton.type = 'button';
  statsButton.className = 'stats-trigger';
  statsButton.appendChild(
    createStrokeIcon('M3 13V8M8 13V3M13 13V6'),
  );
  const statsBtnLabel = document.createElement('span');
  statsBtnLabel.textContent = 'Statistics';
  statsButton.appendChild(statsBtnLabel);
  topBar.appendChild(statsButton);

  // Main centered timer stage
  const stage = document.createElement('main');
  stage.className = 'timer-stage';

  const tagRow = document.createElement('div');
  tagRow.className = 'tag-row';

  const statusIndicator = document.createElement('div');
  statusIndicator.className = 'status-indicator';
  statusIndicator.setAttribute('aria-live', 'polite');
  const statusDot = document.createElement('span');
  statusDot.className = 'status-dot';
  const statusText = document.createElement('span');
  statusText.textContent = 'Running';
  statusIndicator.append(statusDot, statusText);

  const tagLabel = document.createElement('label');
  tagLabel.className = 'sr-only';
  tagLabel.htmlFor = 'tag-input';
  tagLabel.textContent = 'Activity tag';

  const tagInput = document.createElement('input');
  tagInput.id = 'tag-input';
  tagInput.className = 'tag-input';
  tagInput.type = 'text';
  tagInput.placeholder = 'What are you working on?';
  tagInput.autocomplete = 'off';
  tagInput.spellcheck = false;
  tagInput.maxLength = 100;

  tagRow.append(statusIndicator, tagLabel, tagInput);

  const timerDisplay = document.createElement('div');
  timerDisplay.className = 'timer-display';
  timerDisplay.setAttribute('role', 'timer');
  timerDisplay.setAttribute('aria-live', 'off');
  timerDisplay.textContent = '00:00:00';

  const controls = document.createElement('div');
  controls.className = 'controls';

  const startBtn = document.createElement('button');
  startBtn.type = 'button';
  startBtn.className = 'btn btn-primary';
  startBtn.appendChild(createSvgIcon('M4 2.5l9 5.5-9 5.5V2.5z'));
  const startLabel = document.createElement('span');
  startLabel.textContent = 'Start';
  startBtn.appendChild(startLabel);

  const pauseBtn = document.createElement('button');
  pauseBtn.type = 'button';
  pauseBtn.className = 'btn';
  pauseBtn.appendChild(createSvgIcon('M3.5 2.5h3v11h-3v-11zm6 0h3v11h-3v-11z'));
  const pauseLabel = document.createElement('span');
  pauseLabel.textContent = 'Pause';
  pauseBtn.appendChild(pauseLabel);

  const resumeBtn = document.createElement('button');
  resumeBtn.type = 'button';
  resumeBtn.className = 'btn btn-primary';
  resumeBtn.appendChild(createSvgIcon('M4 2.5l9 5.5-9 5.5V2.5z'));
  const resumeLabel = document.createElement('span');
  resumeLabel.textContent = 'Resume';
  resumeBtn.appendChild(resumeLabel);

  const endBtn = document.createElement('button');
  endBtn.type = 'button';
  endBtn.className = 'btn btn-quiet';
  endBtn.appendChild(createSvgIcon('M3.5 3.5h9v9h-9v-9z'));
  const endLabel = document.createElement('span');
  endLabel.textContent = 'End';
  endBtn.appendChild(endLabel);

  stage.append(tagRow, timerDisplay, controls);

  // Statistics overlay panel
  const statsBackdrop = document.createElement('div');
  statsBackdrop.className = 'stats-backdrop';
  statsBackdrop.setAttribute('aria-hidden', 'true');

  const statsPanel = document.createElement('section');
  statsPanel.className = 'stats-panel';
  statsPanel.setAttribute('role', 'dialog');
  statsPanel.setAttribute('aria-modal', 'true');
  statsPanel.setAttribute('aria-labelledby', 'stats-dialog-title');

  const statsHeader = document.createElement('div');
  statsHeader.className = 'stats-header';

  const statsTitle = document.createElement('h2');
  statsTitle.id = 'stats-dialog-title';
  statsTitle.className = 'stats-title';
  statsTitle.textContent = 'Statistics';

  const closeStatsBtn = document.createElement('button');
  closeStatsBtn.type = 'button';
  closeStatsBtn.className = 'icon-btn';
  closeStatsBtn.setAttribute('aria-label', 'Close statistics');
  closeStatsBtn.appendChild(createStrokeIcon('M4 4l8 8M12 4l-8 8'));

  statsHeader.append(statsTitle, closeStatsBtn);

  const tabsBar = document.createElement('div');
  tabsBar.className = 'period-tabs';
  tabsBar.setAttribute('role', 'tablist');
  tabsBar.setAttribute('aria-label', 'Statistics period');

  const tabButtons = new Map<Period, HTMLButtonElement>();
  (['today', 'week', 'month'] as Period[]).forEach((period) => {
    const tab = document.createElement('button');
    tab.type = 'button';
    tab.className = 'period-tab';
    tab.setAttribute('role', 'tab');
    tab.dataset.period = period;
    tab.textContent = PERIOD_LABELS[period];
    tab.addEventListener('click', () => {
      selectedPeriod = period;
      lastStatsMinuteKey = '';
      renderStats();
    });
    tabButtons.set(period, tab);
    tabsBar.appendChild(tab);
  });

  const statsSummary = document.createElement('div');
  statsSummary.className = 'stats-summary';
  const summaryLabel = document.createElement('span');
  summaryLabel.className = 'stats-summary-label';
  summaryLabel.textContent = 'Total';
  const summaryTotal = document.createElement('span');
  summaryTotal.className = 'stats-summary-total';
  summaryTotal.textContent = '0m';
  statsSummary.append(summaryLabel, summaryTotal);

  const statsListWrap = document.createElement('div');
  statsListWrap.className = 'stats-list-wrap';

  const statsFooter = document.createElement('div');
  statsFooter.className = 'stats-footer';

  const importNoticeContainer = document.createElement('div');

  const backupActions = document.createElement('div');
  backupActions.className = 'backup-actions';

  const backupButtons = document.createElement('div');
  backupButtons.className = 'backup-buttons';

  const exportBtn = document.createElement('button');
  exportBtn.type = 'button';
  exportBtn.className = 'link-btn';
  exportBtn.textContent = 'Export JSON';

  const importBtn = document.createElement('button');
  importBtn.type = 'button';
  importBtn.className = 'link-btn';
  importBtn.textContent = 'Import JSON';

  const fileInput = document.createElement('input');
  fileInput.type = 'file';
  fileInput.accept = 'application/json,.json';
  fileInput.className = 'file-input-hidden';
  fileInput.tabIndex = -1;

  backupButtons.append(exportBtn, importBtn, fileInput);
  backupActions.appendChild(backupButtons);
  statsFooter.append(importNoticeContainer, backupActions);

  statsPanel.append(
    statsHeader,
    tabsBar,
    statsSummary,
    statsListWrap,
    statsFooter,
  );
  statsBackdrop.appendChild(statsPanel);

  shell.append(topBar, stage, statsBackdrop);
  root.replaceChildren(shell);

  function clearInfoTimeout(): void {
    if (infoTimeout !== null) {
      window.clearTimeout(infoTimeout);
      infoTimeout = null;
    }
  }

  function showInfo(message: string): void {
    clearInfoTimeout();
    importNotice = { kind: 'info', message };
    renderImportNotice();
    infoTimeout = window.setTimeout(() => {
      if (importNotice.kind === 'info') {
        importNotice = { kind: 'none' };
        renderImportNotice();
      }
    }, 3500);
  }

  function updateStartButtonState(): void {
    const hasTag = normalizeTag(tagInput.value).length > 0;
    startBtn.disabled = !hasTag;
  }

  function renderClockAndTitle(now: number = Date.now()): void {
    const status = getSessionStatus(state.activeSession);
    const elapsedMs = getElapsedMs(state.activeSession, now);
    const formatted = formatStopwatch(elapsedMs);

    if (formatted !== lastRenderedClock || status !== lastRenderedStatus) {
      timerDisplay.textContent = formatted;
      lastRenderedClock = formatted;

      if (status === 'running' && state.activeSession) {
        document.title = `${formatted} · ${state.activeSession.tag}`;
      } else if (status === 'paused' && state.activeSession) {
        document.title = `Paused · ${state.activeSession.tag}`;
      } else {
        document.title = APP_TITLE;
      }
    }
  }

  function renderMainControls(now: number = Date.now()): void {
    const status = getSessionStatus(state.activeSession);
    shell.dataset.status = status;

    if (status !== lastRenderedStatus) {
      lastRenderedStatus = status;

      if (status === 'idle') {
        statusText.textContent = '';
        tagInput.readOnly = false;
        controls.replaceChildren(startBtn);
        updateStartButtonState();
      } else if (status === 'running') {
        statusText.textContent = 'Running';
        tagInput.value = state.activeSession?.tag ?? '';
        tagInput.readOnly = true;
        controls.replaceChildren(pauseBtn, endBtn);
      } else {
        statusText.textContent = 'Paused';
        tagInput.value = state.activeSession?.tag ?? '';
        tagInput.readOnly = true;
        controls.replaceChildren(resumeBtn, endBtn);
      }
    }

    renderClockAndTitle(now);
  }

  function renderImportNotice(): void {
    if (importNotice.kind === 'none') {
      importNoticeContainer.replaceChildren();
      return;
    }

    const box = document.createElement('div');
    box.className = 'import-notice';
    box.dataset.kind = importNotice.kind;

    const text = document.createElement('p');
    text.className = 'import-notice-text';

    if (importNotice.kind === 'error') {
      text.textContent = importNotice.message;
      const actions = document.createElement('div');
      actions.className = 'import-notice-actions';
      const dismissBtn = document.createElement('button');
      dismissBtn.type = 'button';
      dismissBtn.className = 'action-link action-link-muted';
      dismissBtn.textContent = 'Dismiss';
      dismissBtn.addEventListener('click', () => {
        importNotice = { kind: 'none' };
        renderImportNotice();
      });
      actions.appendChild(dismissBtn);
      box.append(text, actions);
    } else if (importNotice.kind === 'info') {
      text.textContent = importNotice.message;
      box.appendChild(text);
    } else {
      const { preview } = importNotice;
      const parts: string[] = [
        `${preview.totalCompleted} ${preview.totalCompleted === 1 ? 'session' : 'sessions'} found`,
        `${preview.newCompleted} new`,
      ];
      if (preview.duplicateCompleted > 0) {
        parts.push(`${preview.duplicateCompleted} existing`);
      }
      if (preview.hasIncomingActive) {
        parts.push(
          preview.canImportActive
            ? 'includes active timer'
            : 'active timer skipped on merge',
        );
      }
      text.textContent = `${parts.join(' · ')}.`;

      const actions = document.createElement('div');
      actions.className = 'import-notice-actions';

      const mergeBtn = document.createElement('button');
      mergeBtn.type = 'button';
      mergeBtn.className = 'action-link';
      mergeBtn.textContent = 'Merge';
      mergeBtn.addEventListener('click', () => {
        const next = mergeStates(state, preview.state);
        state = next;
        saveState(state);
        if (!state.activeSession && lastRenderedStatus !== 'idle') {
          tagInput.value = '';
        }
        lastRenderedStatus = null;
        lastRenderedClock = '';
        lastStatsMinuteKey = '';
        renderMainControls();
        renderStats();
        showInfo('Backup merged.');
      });

      const replaceBtn = document.createElement('button');
      replaceBtn.type = 'button';
      replaceBtn.className = 'action-link action-link-danger';
      replaceBtn.textContent = 'Replace all';
      replaceBtn.addEventListener('click', () => {
        state = {
          activeSession: preview.state.activeSession,
          completedSessions: [...preview.state.completedSessions].sort(
            (a, b) => a.startedAt - b.startedAt,
          ),
        };
        saveState(state);
        if (!state.activeSession) {
          tagInput.value = '';
        }
        lastRenderedStatus = null;
        lastRenderedClock = '';
        lastStatsMinuteKey = '';
        renderMainControls();
        renderStats();
        showInfo('History replaced.');
      });

      const cancelBtn = document.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.className = 'action-link action-link-muted';
      cancelBtn.textContent = 'Cancel';
      cancelBtn.addEventListener('click', () => {
        importNotice = { kind: 'none' };
        renderImportNotice();
      });

      actions.append(mergeBtn, replaceBtn, cancelBtn);
      box.append(text, actions);
    }

    importNoticeContainer.replaceChildren(box);
  }

  function renderStats(now: number = Date.now()): void {
    tabButtons.forEach((button, period) => {
      button.setAttribute('aria-selected', String(period === selectedPeriod));
    });

    const stats = aggregatePeriod(state, selectedPeriod, now);
    const minuteKey = `${selectedPeriod}:${Math.floor(stats.totalMs / 60_000)}:${stats.tags
      .map((t) => `${t.key}=${Math.floor(t.totalMs / 60_000)}:${t.totalMs > 0 ? 1 : 0}`)
      .join(',')}`;

    if (minuteKey === lastStatsMinuteKey) return;
    lastStatsMinuteKey = minuteKey;

    summaryTotal.textContent = formatDuration(stats.totalMs);

    if (stats.tags.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'stats-empty';
      empty.textContent = PERIOD_EMPTY_TEXT[selectedPeriod];
      statsListWrap.replaceChildren(empty);
      return;
    }

    const list = document.createElement('ul');
    list.className = 'stats-list';

    for (const item of stats.tags) {
      const row = document.createElement('li');
      row.className = 'stats-row';

      const tagEl = document.createElement('span');
      tagEl.className = 'stats-tag';
      tagEl.textContent = item.tag;
      tagEl.title = item.tag;

      const timeEl = document.createElement('span');
      timeEl.className = 'stats-time';
      timeEl.textContent = formatDuration(item.totalMs);

      row.append(tagEl, timeEl);
      list.appendChild(row);
    }

    statsListWrap.replaceChildren(list);
  }

  function openStats(): void {
    isStatsOpen = true;
    lastStatsMinuteKey = '';
    statsBackdrop.classList.add('is-open');
    statsBackdrop.setAttribute('aria-hidden', 'false');
    renderStats();
    closeStatsBtn.focus();
  }

  function closeStats(): void {
    if (!isStatsOpen) return;
    isStatsOpen = false;
    statsBackdrop.classList.remove('is-open');
    statsBackdrop.setAttribute('aria-hidden', 'true');
    clearInfoTimeout();
    if (importNotice.kind === 'info' || importNotice.kind === 'error') {
      importNotice = { kind: 'none' };
      renderImportNotice();
    }
    statsButton.focus();
  }

  function handleStart(): void {
    if (state.activeSession !== null) return;
    const tag = normalizeTag(tagInput.value);
    if (!tag) return;

    const now = Date.now();
    state = startSession(state, tag, now);
    saveState(state);
    lastStatsMinuteKey = '';
    renderMainControls(now);
    if (isStatsOpen) renderStats(now);
  }

  function handlePause(): void {
    if (getSessionStatus(state.activeSession) !== 'running') return;
    const now = Date.now();
    state = pauseSession(state, now);
    saveState(state);
    lastStatsMinuteKey = '';
    renderMainControls(now);
    if (isStatsOpen) renderStats(now);
  }

  function handleResume(): void {
    if (getSessionStatus(state.activeSession) !== 'paused') return;
    const now = Date.now();
    state = resumeSession(state, now);
    saveState(state);
    lastStatsMinuteKey = '';
    renderMainControls(now);
    if (isStatsOpen) renderStats(now);
  }

  function handleEnd(): void {
    if (state.activeSession === null) return;
    const now = Date.now();
    state = endSession(state, now);
    saveState(state);
    tagInput.value = '';
    lastRenderedClock = '';
    lastStatsMinuteKey = '';
    renderMainControls(now);
    if (isStatsOpen) renderStats(now);
    if (window.matchMedia('(pointer: fine)').matches) {
      tagInput.focus();
    }
  }

  function handleExport(): void {
    const now = Date.now();
    const payload = buildExportPayload(state, now);
    const json = JSON.stringify(payload, null, 2);
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = getExportFilename(now);
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    showInfo('Backup downloaded.');
  }

  async function handleFileSelected(): Promise<void> {
    const file = fileInput.files?.[0];
    fileInput.value = '';
    if (!file) return;

    clearInfoTimeout();
    try {
      const text = await file.text();
      const result = parseImportJson(text, state);
      if (!result.ok) {
        importNotice = { kind: 'error', message: result.error };
      } else {
        importNotice = { kind: 'preview', preview: result.preview };
      }
      renderImportNotice();
    } catch {
      importNotice = { kind: 'error', message: 'Could not read the selected file.' };
      renderImportNotice();
    }
  }

  function syncFromClock(): void {
    const now = Date.now();
    if (getSessionStatus(state.activeSession) === 'running') {
      renderClockAndTitle(now);
      if (isStatsOpen) {
        renderStats(now);
      }
    }
  }

  function handleStorageEvent(event: StorageEvent): void {
    if (event.key !== STORAGE_KEY) return;
    state = loadState();
    if (!state.activeSession && lastRenderedStatus !== 'idle') {
      tagInput.value = '';
    }
    lastRenderedStatus = null;
    lastRenderedClock = '';
    lastStatsMinuteKey = '';
    renderMainControls();
    if (isStatsOpen) renderStats();
  }

  function handleVisibilityOrFocus(): void {
    const now = Date.now();
    renderClockAndTitle(now);
    if (isStatsOpen) {
      lastStatsMinuteKey = '';
      renderStats(now);
    }
  }

  function handleKeydown(event: KeyboardEvent): void {
    if (event.key === 'Escape' && isStatsOpen) {
      event.preventDefault();
      closeStats();
    }
  }

  // Event listeners
  tagInput.addEventListener('input', updateStartButtonState);
  tagInput.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && state.activeSession === null) {
      event.preventDefault();
      handleStart();
    }
  });

  startBtn.addEventListener('click', handleStart);
  pauseBtn.addEventListener('click', handlePause);
  resumeBtn.addEventListener('click', handleResume);
  endBtn.addEventListener('click', handleEnd);

  statsButton.addEventListener('click', openStats);
  closeStatsBtn.addEventListener('click', closeStats);
  statsBackdrop.addEventListener('click', (event) => {
    if (event.target === statsBackdrop) closeStats();
  });

  exportBtn.addEventListener('click', handleExport);
  importBtn.addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', () => {
    void handleFileSelected();
  });

  window.addEventListener('storage', handleStorageEvent);
  window.addEventListener('focus', handleVisibilityOrFocus);
  window.addEventListener('pageshow', handleVisibilityOrFocus);
  window.addEventListener('keydown', handleKeydown);
  document.addEventListener('visibilitychange', handleVisibilityOrFocus);

  // Initial render
  renderMainControls();
  renderImportNotice();

  // Visual refresh interval only — Date.now() is the source of truth
  tickTimer = window.setInterval(syncFromClock, TICK_INTERVAL_MS);

  return () => {
    if (tickTimer !== null) {
      window.clearInterval(tickTimer);
    }
    clearInfoTimeout();
    window.removeEventListener('storage', handleStorageEvent);
    window.removeEventListener('focus', handleVisibilityOrFocus);
    window.removeEventListener('pageshow', handleVisibilityOrFocus);
    window.removeEventListener('keydown', handleKeydown);
    document.removeEventListener('visibilitychange', handleVisibilityOrFocus);
  };
}

