import {
  aggregatePeriod,
  buildBucketChartData,
  buildHistoryGroups,
  canNavigateForward,
  computeAllTimeTotalMs,
  formatMetricParts,
  formatPeriodLabel,
  getPeriodRange,
  shiftPeriodAnchor,
} from './aggregation';
import { renderBarChart, renderDonutChart } from './charts';
import { assignTagColors, getTagColor } from './colors';
import { createPiPController, type PiPSnapshot } from './pip';
import {
  SHORTCUT_REFERENCE,
  resolveEscapeAction,
  resolveGlobalShortcut,
} from './shortcuts';
import {
  PREDEFINED_TAGS,
  getTagSuggestions,
  moveSuggestionHighlight,
  resolveExactCanonicalTag,
  resolveStartableTag,
} from './tags';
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
  capitalizeFirstLetter,
  endSession,
  formatStopwatch,
  getElapsedMs,
  getSessionStatus,
  normalizeTag,
  pauseSession,
  resumeSession,
  startSession,
} from './timer';
import type { ChartData, Period, TimerStatus, TrackerState } from './types';
import {
  applyVoiceTranscript,
  createVoiceInputController,
  shouldTriggerFocusShortcut,
  shouldTriggerVoiceShortcut,
} from './voice';

const APP_TITLE = 'Time Tracker';
const TICK_INTERVAL_MS = 250;

const PERIODS: readonly Period[] = ['day', 'week', 'month', 'year'];

const PERIOD_LABELS: Record<Period, string> = {
  day: 'Day',
  week: 'Week',
  month: 'Month',
  year: 'Year',
};

const PERIOD_EMPTY_TEXT: Record<Period, string> = {
  day: 'No sessions recorded on this day.',
  week: 'No sessions recorded this week.',
  month: 'No sessions recorded this month.',
  year: 'No sessions recorded this year.',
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

function renderMetricValue(el: HTMLElement, ms: number): void {
  const parts = formatMetricParts(ms);
  const frag = document.createDocumentFragment();
  parts.forEach((part, index) => {
    if (index > 0) {
      frag.appendChild(document.createTextNode(' '));
    }
    const num = document.createElement('span');
    num.className = 'metric-num';
    num.textContent = part.value;

    const unit = document.createElement('span');
    unit.className = 'metric-unit';
    unit.textContent = part.unit;

    frag.append(num, unit);
  });
  el.replaceChildren(frag);
}

export function mountApp(root: HTMLElement): () => void {
  let state: TrackerState = loadState();
  let selectedPeriod: Period = 'day';
  let anchorMs = Date.now();
  let isStatsOpen = false;
  let isShortcutsOpen = false;
  let importNotice: ImportNoticeState = { kind: 'none' };
  let lastRenderedClock = '';
  let lastRenderedStatus: TimerStatus | null = null;
  let lastStatsKey = '';
  let lastChartData: ChartData | null = null;
  let lastChartWidth = 0;
  let cachedColorSessionId: string | null = null;
  let cachedActiveColor = '#1f9d8a';
  let isComposing = false;
  let suggestionsOpen = false;
  let currentSuggestions: string[] = [];
  let highlightedIndex = -1;
  let tickTimer: number | null = null;
  let infoTimeout: number | null = null;
  let voiceMessageTimeout: number | null = null;

  // Build main shell
  const shell = document.createElement('div');
  shell.className = 'app-shell';
  shell.dataset.status = 'idle';

  // Top bar (optional PiP trigger + shortcut help + Statistics trigger)
  const topBar = document.createElement('header');
  topBar.className = 'top-bar';

  const pipButton = document.createElement('button');
  pipButton.type = 'button';
  pipButton.className = 'stats-trigger pip-trigger';
  pipButton.setAttribute('aria-label', 'Open floating timer');
  pipButton.title = 'Open floating timer';
  pipButton.hidden = true;
  pipButton.appendChild(
    createStrokeIcon('M2.5 3.5h11v9h-11v-9zM8 7.5h4.5v3.5H8V7.5z'),
  );
  const pipBtnLabel = document.createElement('span');
  pipBtnLabel.textContent = 'Float';
  pipButton.appendChild(pipBtnLabel);

  const shortcutsButton = document.createElement('button');
  shortcutsButton.type = 'button';
  shortcutsButton.className = 'icon-btn help-trigger';
  shortcutsButton.setAttribute('aria-label', 'Keyboard shortcuts');
  shortcutsButton.title = 'Keyboard shortcuts';
  const helpGlyph = document.createElement('span');
  helpGlyph.textContent = '?';
  helpGlyph.setAttribute('aria-hidden', 'true');
  shortcutsButton.appendChild(helpGlyph);

  const statsButton = document.createElement('button');
  statsButton.type = 'button';
  statsButton.className = 'stats-trigger';
  statsButton.appendChild(createStrokeIcon('M3 13V8M8 13V3M13 13V6'));
  const statsBtnLabel = document.createElement('span');
  statsBtnLabel.textContent = 'Statistics';
  statsButton.appendChild(statsBtnLabel);
  topBar.append(pipButton, shortcutsButton, statsButton);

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

  const tagInputWrap = document.createElement('div');
  tagInputWrap.className = 'tag-input-wrap';

  const tagInput = document.createElement('input');
  tagInput.id = 'tag-input';
  tagInput.className = 'tag-input';
  tagInput.type = 'text';
  tagInput.placeholder = 'What are you working on?';
  tagInput.autocomplete = 'off';
  tagInput.autocapitalize = 'sentences';
  tagInput.spellcheck = false;
  tagInput.maxLength = 100;
  tagInput.setAttribute('role', 'combobox');
  tagInput.setAttribute('aria-autocomplete', 'list');
  tagInput.setAttribute('aria-expanded', 'false');
  tagInput.setAttribute('aria-controls', 'tag-suggestions-list');

  const suggestionsList = document.createElement('ul');
  suggestionsList.id = 'tag-suggestions-list';
  suggestionsList.className = 'tag-suggestions';
  suggestionsList.setAttribute('role', 'listbox');
  suggestionsList.setAttribute('aria-label', 'Predefined tags');
  suggestionsList.hidden = true;

  const micBtn = document.createElement('button');
  micBtn.type = 'button';
  micBtn.className = 'mic-btn';
  micBtn.setAttribute('aria-label', 'Voice input for tag');
  micBtn.setAttribute('aria-pressed', 'false');
  micBtn.title = 'Voice input (Ctrl+Shift+D)';
  micBtn.appendChild(
    createStrokeIcon(
      'M8 2.25a2 2 0 0 0-2 2v3.5a2 2 0 1 0 4 0v-3.5a2 2 0 0 0-2-2ZM4.25 7.5a3.75 3.75 0 0 0 7.5 0M8 11.25v2.5M6 13.75h4',
    ),
  );

  const voiceStatus = document.createElement('div');
  voiceStatus.className = 'voice-status';
  voiceStatus.setAttribute('aria-live', 'polite');

  tagInputWrap.append(tagInput, micBtn, suggestionsList);
  tagRow.append(statusIndicator, tagLabel, tagInputWrap, voiceStatus);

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

  // Statistics sheet / overlay panel
  const statsBackdrop = document.createElement('div');
  statsBackdrop.className = 'stats-backdrop';
  statsBackdrop.setAttribute('aria-hidden', 'true');

  const statsPanel = document.createElement('section');
  statsPanel.className = 'stats-panel';
  statsPanel.setAttribute('role', 'dialog');
  statsPanel.setAttribute('aria-modal', 'true');
  statsPanel.setAttribute('aria-label', 'Statistics');

  // Subtle top handle + close button bar
  const sheetChrome = document.createElement('div');
  sheetChrome.className = 'sheet-chrome';

  const dragHandle = document.createElement('div');
  dragHandle.className = 'sheet-handle';
  dragHandle.setAttribute('aria-hidden', 'true');

  const closeStatsBtn = document.createElement('button');
  closeStatsBtn.type = 'button';
  closeStatsBtn.className = 'icon-btn sheet-close-btn';
  closeStatsBtn.setAttribute('aria-label', 'Close statistics');
  closeStatsBtn.appendChild(createStrokeIcon('M4 4l8 8M12 4l-8 8'));

  sheetChrome.append(dragHandle, closeStatsBtn);

  // Sticky top controls: segmented period tabs + date nav
  const statsTop = document.createElement('div');
  statsTop.className = 'stats-top';

  const segmented = document.createElement('div');
  segmented.className = 'period-segmented';
  segmented.setAttribute('role', 'tablist');
  segmented.setAttribute('aria-label', 'Statistics period');

  const tabButtons = new Map<Period, HTMLButtonElement>();
  PERIODS.forEach((period, idx) => {
    const tab = document.createElement('button');
    tab.type = 'button';
    tab.className = 'period-tab';
    tab.setAttribute('role', 'tab');
    tab.dataset.period = period;
    tab.textContent = PERIOD_LABELS[period];
    tab.addEventListener('click', () => {
      if (selectedPeriod === period) return;
      selectedPeriod = period;
      const now = Date.now();
      const range = getPeriodRange(period, anchorMs);
      const nowRange = getPeriodRange(period, now);
      if (range.start > nowRange.start) {
        anchorMs = now;
      }
      lastStatsKey = '';
      updateTabDividers();
      renderStats(now);
    });
    tabButtons.set(period, tab);
    segmented.appendChild(tab);
    if (idx < PERIODS.length - 1) {
      const div = document.createElement('span');
      div.className = 'period-divider';
      div.dataset.after = period;
      div.setAttribute('aria-hidden', 'true');
      segmented.appendChild(div);
    }
  });

  const dateNav = document.createElement('div');
  dateNav.className = 'date-nav';

  const prevBtn = document.createElement('button');
  prevBtn.type = 'button';
  prevBtn.className = 'nav-arrow';
  prevBtn.setAttribute('aria-label', 'Previous period');
  prevBtn.appendChild(createSvgIcon('M10.5 3.5L5.5 8l5 4.5V3.5z'));

  const dateLabel = document.createElement('span');
  dateLabel.className = 'date-label';

  const nextBtn = document.createElement('button');
  nextBtn.type = 'button';
  nextBtn.className = 'nav-arrow';
  nextBtn.setAttribute('aria-label', 'Next period');
  nextBtn.appendChild(createSvgIcon('M5.5 3.5L10.5 8l-5 4.5V3.5z'));

  dateNav.append(prevBtn, dateLabel, nextBtn);
  statsTop.append(segmented, dateNav);

  // Scrollable content body
  const statsScroll = document.createElement('div');
  statsScroll.className = 'stats-scroll';

  // Summary metrics
  const metricsRow = document.createElement('div');
  metricsRow.className = 'metrics-row';

  const allTimeCol = document.createElement('div');
  allTimeCol.className = 'metric-col';
  const allTimeLabel = document.createElement('span');
  allTimeLabel.className = 'metric-label';
  allTimeLabel.textContent = 'Total duration';
  const allTimeValue = document.createElement('div');
  allTimeValue.className = 'metric-value';
  allTimeCol.append(allTimeLabel, allTimeValue);

  const periodCol = document.createElement('div');
  periodCol.className = 'metric-col';
  const periodLabel = document.createElement('span');
  periodLabel.className = 'metric-label';
  periodLabel.textContent = 'Duration';
  const periodValue = document.createElement('div');
  periodValue.className = 'metric-value';
  periodCol.append(periodLabel, periodValue);

  metricsRow.append(allTimeCol, periodCol);

  // Donut chart mount
  const donutContainer = document.createElement('div');
  donutContainer.className = 'donut-host';

  // Activity bar chart mount
  const barChartContainer = document.createElement('div');
  barChartContainer.className = 'bar-chart-host';

  // Session history mount
  const historyContainer = document.createElement('div');
  historyContainer.className = 'history-host';

  // Backup / Import footer inside scroll area at the bottom (clean separation)
  const statsFooter = document.createElement('div');
  statsFooter.className = 'stats-footer';

  const importNoticeContainer = document.createElement('div');

  const backupActions = document.createElement('div');
  backupActions.className = 'backup-actions';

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

  backupActions.append(exportBtn, importBtn, fileInput);
  statsFooter.append(importNoticeContainer, backupActions);

  statsScroll.append(
    metricsRow,
    donutContainer,
    barChartContainer,
    historyContainer,
    statsFooter,
  );

  statsPanel.append(sheetChrome, statsTop, statsScroll);
  statsBackdrop.appendChild(statsPanel);

  // Minimalist keyboard shortcuts reference overlay
  const shortcutsBackdrop = document.createElement('div');
  shortcutsBackdrop.className = 'shortcuts-backdrop';
  shortcutsBackdrop.setAttribute('aria-hidden', 'true');

  const shortcutsPanel = document.createElement('section');
  shortcutsPanel.className = 'shortcuts-panel';
  shortcutsPanel.setAttribute('role', 'dialog');
  shortcutsPanel.setAttribute('aria-modal', 'true');
  shortcutsPanel.setAttribute('aria-labelledby', 'shortcuts-dialog-title');

  const shortcutsHeader = document.createElement('div');
  shortcutsHeader.className = 'shortcuts-header';

  const shortcutsTitle = document.createElement('h2');
  shortcutsTitle.id = 'shortcuts-dialog-title';
  shortcutsTitle.className = 'shortcuts-title';
  shortcutsTitle.textContent = 'Keyboard shortcuts';

  const closeShortcutsBtn = document.createElement('button');
  closeShortcutsBtn.type = 'button';
  closeShortcutsBtn.className = 'icon-btn';
  closeShortcutsBtn.setAttribute('aria-label', 'Close keyboard shortcuts');
  closeShortcutsBtn.appendChild(createStrokeIcon('M4 4l8 8M12 4l-8 8'));

  shortcutsHeader.append(shortcutsTitle, closeShortcutsBtn);

  const shortcutsList = document.createElement('ul');
  shortcutsList.className = 'shortcuts-list';

  for (const item of SHORTCUT_REFERENCE) {
    const row = document.createElement('li');
    row.className = 'shortcuts-row';

    const desc = document.createElement('span');
    desc.className = 'shortcuts-desc';
    desc.textContent = item.description;

    const keysWrap = document.createElement('span');
    keysWrap.className = 'shortcuts-keys';
    item.keys.forEach((keyLabel, idx) => {
      if (idx > 0) {
        const plus = document.createElement('span');
        plus.className = 'shortcuts-plus';
        plus.textContent = '+';
        keysWrap.appendChild(plus);
      }
      const kbd = document.createElement('kbd');
      kbd.className = 'kbd';
      kbd.textContent = keyLabel;
      keysWrap.appendChild(kbd);
    });

    row.append(desc, keysWrap);
    shortcutsList.appendChild(row);
  }

  const shortcutsNote = document.createElement('p');
  shortcutsNote.className = 'shortcuts-note';
  shortcutsNote.textContent =
    'Some browsers reserve Ctrl + Shift + D for bookmarks; use the microphone button if intercepted.';

  shortcutsPanel.append(shortcutsHeader, shortcutsList, shortcutsNote);
  shortcutsBackdrop.appendChild(shortcutsPanel);

  shell.append(topBar, stage, statsBackdrop, shortcutsBackdrop);
  root.replaceChildren(shell);

  function updateTabDividers(): void {
    const activeIdx = PERIODS.indexOf(selectedPeriod);
    segmented.querySelectorAll<HTMLElement>('.period-divider').forEach((div) => {
      const afterPeriod = div.dataset.after as Period;
      const idx = PERIODS.indexOf(afterPeriod);
      const hide = idx === activeIdx || idx + 1 === activeIdx;
      div.style.opacity = hide ? '0' : '1';
    });
  }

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

  function clearVoiceMessageTimeout(): void {
    if (voiceMessageTimeout !== null) {
      window.clearTimeout(voiceMessageTimeout);
      voiceMessageTimeout = null;
    }
  }

  function setVoiceMessage(
    message: string,
    kind: 'idle' | 'listening' | 'error' = 'idle',
    autoClearMs = 0,
  ): void {
    clearVoiceMessageTimeout();
    voiceStatus.textContent = message;
    voiceStatus.dataset.kind = kind;
    if (autoClearMs > 0) {
      voiceMessageTimeout = window.setTimeout(() => {
        if (!voiceController.isListening && voiceStatus.dataset.kind === kind) {
          voiceStatus.textContent = '';
          voiceStatus.dataset.kind = 'idle';
        }
      }, autoClearMs);
    }
  }

  function focusTagInputAtEnd(): void {
    if (tagInput.readOnly) return;
    tagInput.focus();
    const len = tagInput.value.length;
    try {
      tagInput.setSelectionRange(len, len);
    } catch {
      // Ignore selection errors on unsupported input states.
    }
  }

  const voiceController = createVoiceInputController({
    onListeningChange(listening) {
      micBtn.classList.toggle('is-listening', listening);
      micBtn.setAttribute('aria-pressed', String(listening));
      micBtn.setAttribute(
        'aria-label',
        listening ? 'Stop voice input' : 'Voice input for tag',
      );
      if (listening) {
        setVoiceMessage('Listening…', 'listening');
      } else if (voiceStatus.dataset.kind === 'listening') {
        setVoiceMessage('', 'idle');
      }
    },
    onTranscript(transcript) {
      if (state.activeSession !== null || tagInput.readOnly) return;
      const combined = applyVoiceTranscript(tagInput.value, transcript);
      const exact = resolveExactCanonicalTag(combined);
      if (exact) {
        tagInput.value = exact;
        closeSuggestions();
      } else {
        tagInput.value = combined;
        refreshSuggestions(true);
      }
      updateStartButtonState();
      setVoiceMessage('', 'idle');
      focusTagInputAtEnd();
    },
    onError(message) {
      setVoiceMessage(message, 'error', 3800);
    },
  });

  if (!voiceController.isSupported) {
    micBtn.classList.add('is-unsupported');
    micBtn.title = 'Voice input is unavailable in this browser';
  }

  function toggleVoiceInput(): void {
    if (
      state.activeSession !== null ||
      tagInput.readOnly ||
      isStatsOpen ||
      isShortcutsOpen
    ) {
      return;
    }
    if (voiceStatus.dataset.kind === 'error') {
      setVoiceMessage('', 'idle');
    }
    voiceController.toggle();
  }

  function applyAutoCapitalization(): void {
    if (tagInput.readOnly || isComposing) return;
    const raw = tagInput.value;
    const next = capitalizeFirstLetter(raw);
    if (next === raw) return;

    const start = tagInput.selectionStart;
    const end = tagInput.selectionEnd;
    tagInput.value = next;
    if (start !== null && end !== null) {
      tagInput.setSelectionRange(start, end);
    }
  }

  function closeSuggestions(): void {
    suggestionsOpen = false;
    highlightedIndex = -1;
    suggestionsList.hidden = true;
    suggestionsList.replaceChildren();
    tagInput.setAttribute('aria-expanded', 'false');
    tagInput.removeAttribute('aria-activedescendant');
  }

  function renderSuggestions(): void {
    if (tagInput.readOnly || !suggestionsOpen) {
      closeSuggestions();
      return;
    }

    const trimmed = normalizeTag(tagInput.value);
    if (currentSuggestions.length === 0) {
      if (trimmed.length < 2) {
        closeSuggestions();
        return;
      }
      const empty = document.createElement('li');
      empty.className = 'tag-suggestion-empty';
      empty.textContent = 'No matching tag';
      suggestionsList.replaceChildren(empty);
      suggestionsList.hidden = false;
      tagInput.setAttribute('aria-expanded', 'true');
      tagInput.removeAttribute('aria-activedescendant');
      return;
    }

    const frag = document.createDocumentFragment();
    currentSuggestions.forEach((tag, idx) => {
      const li = document.createElement('li');
      li.id = `tag-option-${idx}`;
      li.className = 'tag-suggestion-item';
      li.setAttribute('role', 'option');
      const isSelected = idx === highlightedIndex;
      li.setAttribute('aria-selected', String(isSelected));
      if (isSelected) {
        li.classList.add('is-highlighted');
      }
      li.textContent = tag;

      li.addEventListener('pointerdown', (event) => {
        // Prevent input blur before applying selection
        event.preventDefault();
        selectSuggestion(tag);
      });
      li.addEventListener('pointerenter', () => {
        if (highlightedIndex !== idx) {
          highlightedIndex = idx;
          updateHighlightedSuggestion();
        }
      });

      frag.appendChild(li);
    });

    suggestionsList.replaceChildren(frag);
    suggestionsList.hidden = false;
    tagInput.setAttribute('aria-expanded', 'true');
    if (highlightedIndex >= 0 && highlightedIndex < currentSuggestions.length) {
      tagInput.setAttribute('aria-activedescendant', `tag-option-${highlightedIndex}`);
    } else {
      tagInput.removeAttribute('aria-activedescendant');
    }
  }

  function updateHighlightedSuggestion(): void {
    const items = suggestionsList.querySelectorAll<HTMLLIElement>('.tag-suggestion-item');
    items.forEach((item, idx) => {
      const isSelected = idx === highlightedIndex;
      item.setAttribute('aria-selected', String(isSelected));
      item.classList.toggle('is-highlighted', isSelected);
      if (isSelected && typeof item.scrollIntoView === 'function') {
        item.scrollIntoView({ block: 'nearest' });
      }
    });
    if (highlightedIndex >= 0 && highlightedIndex < currentSuggestions.length) {
      tagInput.setAttribute('aria-activedescendant', `tag-option-${highlightedIndex}`);
    } else {
      tagInput.removeAttribute('aria-activedescendant');
    }
    updateStartButtonState();
  }

  function refreshSuggestions(openIfQuery: boolean, showAllIfEmpty = false): void {
    if (tagInput.readOnly) {
      currentSuggestions = [];
      closeSuggestions();
      return;
    }

    const trimmed = normalizeTag(tagInput.value);
    if (!trimmed) {
      if (showAllIfEmpty) {
        currentSuggestions = [...PREDEFINED_TAGS];
        highlightedIndex = 0;
        suggestionsOpen = true;
        renderSuggestions();
      } else {
        currentSuggestions = [];
        closeSuggestions();
      }
      return;
    }

    currentSuggestions = getTagSuggestions(tagInput.value);
    highlightedIndex = -1;
    suggestionsOpen = openIfQuery;
    renderSuggestions();
  }

  function selectSuggestion(canonicalTag: string): void {
    tagInput.value = canonicalTag;
    currentSuggestions = [canonicalTag];
    closeSuggestions();
    updateStartButtonState();
    focusTagInputAtEnd();
  }

  function getActiveStartableTag(): string | null {
    const suggestions =
      currentSuggestions.length > 0
        ? currentSuggestions
        : getTagSuggestions(tagInput.value);
    return resolveStartableTag(tagInput.value, suggestions, highlightedIndex);
  }

  function updateStartButtonState(): void {
    startBtn.disabled = getActiveStartableTag() === null;
  }

  function getActiveTagColor(): string {
    const active = state.activeSession;
    if (!active) {
      cachedColorSessionId = null;
      cachedActiveColor = '#1f9d8a';
      return cachedActiveColor;
    }
    if (cachedColorSessionId !== active.id) {
      const colorMap = assignTagColors(state);
      cachedActiveColor = getTagColor(colorMap, active.tag);
      cachedColorSessionId = active.id;
    }
    return cachedActiveColor;
  }

  function buildPiPSnapshot(now: number = Date.now()): PiPSnapshot {
    const status = getSessionStatus(state.activeSession);
    const clock = formatStopwatch(getElapsedMs(state.activeSession, now));
    return {
      clock,
      status,
      tag: state.activeSession?.tag ?? '',
      color: getActiveTagColor(),
    };
  }

  function updatePiPButton(): void {
    pipButton.hidden =
      !pipController.isSupported ||
      state.activeSession === null ||
      pipController.isOpen;
  }

  function returnToMainWindow(): void {
    try {
      window.focus();
    } catch {
      // Ignore focus restriction errors.
    }
  }

  const pipController = createPiPController({
    onPause: () => handlePause(),
    onResume: () => handleResume(),
    onEnd: () => handleEnd(),
    onReturnToApp: () => returnToMainWindow(),
    onKeydown: (event) => {
      // Handle Escape inside PiP without ending the running session.
      if (event.key === 'Escape') {
        const escapeAction = resolveEscapeAction({
          isTagInputFocused: false,
          isShortcutsOpen,
          isStatsOpen,
          isVoiceListening: voiceController.isListening,
        });
        if (!escapeAction) return;
        event.preventDefault();
        if (escapeAction === 'close-shortcuts') closeShortcuts();
        else if (escapeAction === 'close-stats') closeStats();
        else if (escapeAction === 'stop-voice') voiceController.stop();
        return;
      }

      const isOverlayOpen = isStatsOpen || isShortcutsOpen;
      const isTagLocked = state.activeSession !== null || tagInput.readOnly;

      if (shouldTriggerFocusShortcut(event, isOverlayOpen, isTagLocked)) {
        event.preventDefault();
        returnToMainWindow();
        focusTagInputAtEnd();
        return;
      }

      if (shouldTriggerVoiceShortcut(event, isOverlayOpen, isTagLocked)) {
        event.preventDefault();
        returnToMainWindow();
        toggleVoiceInput();
        return;
      }

      const action = resolveGlobalShortcut(event, {
        isStatsOpen,
        isShortcutsOpen,
        hasActiveSession: state.activeSession !== null,
        hasValidTag: getActiveStartableTag() !== null,
        isTagInputTarget: false,
        isTagInputReadOnly: false,
      });

      if (!action) return;
      event.preventDefault();

      switch (action) {
        case 'start':
          handleStart();
          break;
        case 'toggle-pause': {
          const status = getSessionStatus(state.activeSession);
          if (status === 'running') handlePause();
          else if (status === 'paused') handleResume();
          break;
        }
        case 'end':
          handleEnd();
          break;
        case 'toggle-stats':
          returnToMainWindow();
          if (isStatsOpen) closeStats();
          else openStats();
          break;
      }
    },
    onOpenChange: () => {
      updatePiPButton();
      if (pipController.isOpen) {
        pipController.sync(buildPiPSnapshot());
      }
    },
    onOpenFailed: () => {
      updatePiPButton();
    },
  });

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

    if (pipController.isOpen) {
      pipController.sync({
        clock: formatted,
        status,
        tag: state.activeSession?.tag ?? '',
        color: getActiveTagColor(),
      });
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
        micBtn.hidden = false;
        controls.replaceChildren(startBtn);
        updateStartButtonState();
      } else if (status === 'running') {
        voiceController.stop();
        setVoiceMessage('', 'idle');
        closeSuggestions();
        statusText.textContent = 'Running';
        tagInput.value = state.activeSession?.tag ?? '';
        tagInput.readOnly = true;
        micBtn.hidden = true;
        controls.replaceChildren(pauseBtn, endBtn);
      } else {
        voiceController.stop();
        setVoiceMessage('', 'idle');
        closeSuggestions();
        statusText.textContent = 'Paused';
        tagInput.value = state.activeSession?.tag ?? '';
        tagInput.readOnly = true;
        micBtn.hidden = true;
        controls.replaceChildren(resumeBtn, endBtn);
      }
    }

    updatePiPButton();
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
        state = mergeStates(state, preview.state);
        saveState(state);
        if (!state.activeSession && lastRenderedStatus !== 'idle') {
          tagInput.value = '';
        }
        invalidateAndRender();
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
        invalidateAndRender();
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

  function renderHistory(
    groups: ReturnType<typeof buildHistoryGroups>,
  ): void {
    if (groups.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'history-empty';
      empty.textContent = PERIOD_EMPTY_TEXT[selectedPeriod];
      historyContainer.replaceChildren(empty);
      return;
    }

    const frag = document.createDocumentFragment();
    for (const group of groups) {
      const section = document.createElement('div');
      section.className = 'history-group';

      const heading = document.createElement('h3');
      heading.className = 'history-date';
      heading.textContent = group.dateLabel;

      const card = document.createElement('div');
      card.className = 'history-card';

      for (const entry of group.entries) {
        const row = document.createElement('div');
        row.className = 'history-entry';
        row.dataset.sessionId = entry.id;

        const topLine = document.createElement('div');
        topLine.className = 'history-entry-top';

        const tagWrap = document.createElement('span');
        tagWrap.className = 'history-tag-wrap';

        const dot = document.createElement('span');
        dot.className = 'history-dot';
        dot.style.backgroundColor = entry.color;

        const tagEl = document.createElement('span');
        tagEl.className = 'history-tag';
        tagEl.textContent = entry.tag;
        tagEl.title = entry.tag;

        tagWrap.append(dot, tagEl);

        const durationEl = document.createElement('span');
        durationEl.className = 'history-duration';
        durationEl.textContent = formatStopwatch(entry.durationMs);

        topLine.append(tagWrap, durationEl);

        const rangeEl = document.createElement('div');
        rangeEl.className = 'history-time-range';
        rangeEl.textContent = entry.isActive
          ? `${entry.timeRangeLabel}${entry.isRunning ? '' : ' (Paused)'}`
          : entry.timeRangeLabel;

        row.append(topLine, rangeEl);
        card.appendChild(row);
      }

      section.append(heading, card);
      frag.appendChild(section);
    }

    historyContainer.replaceChildren(frag);
  }

  function renderStats(now: number = Date.now(), force = false): void {
    tabButtons.forEach((button, period) => {
      button.setAttribute('aria-selected', String(period === selectedPeriod));
    });
    updateTabDividers();

    const canForward = canNavigateForward(selectedPeriod, anchorMs, now);
    nextBtn.disabled = !canForward;
    dateLabel.textContent = formatPeriodLabel(selectedPeriod, anchorMs, now);

    const periodRange = getPeriodRange(selectedPeriod, anchorMs);
    const activeRunning = getSessionStatus(state.activeSession) === 'running';
    const secondStamp = activeRunning ? Math.floor(now / 1000) : 0;
    const key = `${selectedPeriod}:${periodRange.start}:${state.completedSessions.length}:${state.activeSession?.id ?? ''}:${state.activeSession?.totalActiveMs ?? 0}:${secondStamp}`;

    if (!force && key === lastStatsKey) return;
    lastStatsKey = key;

    // For a running session, update the duration text in-place smoothly when only ticks advance
    const colorMap = assignTagColors(state);
    const allTimeMs = computeAllTimeTotalMs(state, now);
    const stats = aggregatePeriod(state, selectedPeriod, anchorMs, now);
    const chartData = buildBucketChartData(
      state,
      selectedPeriod,
      anchorMs,
      now,
      colorMap,
    );
    const historyGroups = buildHistoryGroups(
      state,
      selectedPeriod,
      anchorMs,
      now,
      colorMap,
    );

    renderMetricValue(allTimeValue, allTimeMs);
    renderMetricValue(periodValue, stats.totalMs);
    renderDonutChart(donutContainer, stats.tags, stats.totalMs, colorMap);

    lastChartData = chartData;
    lastChartWidth = barChartContainer.clientWidth;
    renderBarChart(barChartContainer, chartData, lastChartWidth || undefined);

    renderHistory(historyGroups);
  }

  function invalidateAndRender(): void {
    lastRenderedStatus = null;
    lastRenderedClock = '';
    lastStatsKey = '';
    const now = Date.now();
    renderMainControls(now);
    if (isStatsOpen) renderStats(now, true);
  }

  function openStats(): void {
    voiceController.stop();
    closeSuggestions();
    isStatsOpen = true;
    anchorMs = Date.now();
    lastStatsKey = '';
    statsBackdrop.classList.add('is-open');
    statsBackdrop.setAttribute('aria-hidden', 'false');
    // Render after the panel becomes measurable for exact SVG bar chart width
    renderStats(anchorMs, true);
    requestAnimationFrame(() => {
      if (isStatsOpen && lastChartData) {
        const w = barChartContainer.clientWidth;
        if (w > 0 && w !== lastChartWidth) {
          lastChartWidth = w;
          renderBarChart(barChartContainer, lastChartData, w);
        }
      }
    });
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

  function handleNavigate(delta: number): void {
    const now = Date.now();
    if (delta > 0 && !canNavigateForward(selectedPeriod, anchorMs, now)) {
      return;
    }
    anchorMs = shiftPeriodAnchor(selectedPeriod, anchorMs, delta);
    // Clamp so anchor never slips into a future period
    if (
      getPeriodRange(selectedPeriod, anchorMs).start >
      getPeriodRange(selectedPeriod, now).start
    ) {
      anchorMs = now;
    }
    lastStatsKey = '';
    renderStats(now, true);
  }

  function handleStart(): void {
    if (state.activeSession !== null) return;
    const tag = getActiveStartableTag();
    if (!tag) return;

    voiceController.stop();
    setVoiceMessage('', 'idle');
    closeSuggestions();
    tagInput.value = tag;

    const now = Date.now();
    state = startSession(state, tag, now);
    saveState(state);
    lastStatsKey = '';
    // Invoke Document PiP synchronously inside the click / Enter gesture
    // so transient user activation is never consumed before requestWindow().
    pipController.open(buildPiPSnapshot(now));
    renderMainControls(now);
    if (isStatsOpen) renderStats(now, true);
  }

  function handlePause(): void {
    if (getSessionStatus(state.activeSession) !== 'running') return;
    const now = Date.now();
    state = pauseSession(state, now);
    saveState(state);
    lastStatsKey = '';
    renderMainControls(now);
    if (isStatsOpen) renderStats(now, true);
  }

  function handleResume(): void {
    if (getSessionStatus(state.activeSession) !== 'paused') return;
    const now = Date.now();
    state = resumeSession(state, now);
    saveState(state);
    lastStatsKey = '';
    renderMainControls(now);
    if (isStatsOpen) renderStats(now, true);
  }

  function handleEnd(): void {
    if (state.activeSession === null) return;
    const now = Date.now();
    state = endSession(state, now);
    saveState(state);
    tagInput.value = '';
    currentSuggestions = [];
    closeSuggestions();
    lastRenderedClock = '';
    lastStatsKey = '';
    pipController.close();
    renderMainControls(now);
    if (isStatsOpen) renderStats(now, true);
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
      importNotice = {
        kind: 'error',
        message: 'Could not read the selected file.',
      };
      renderImportNotice();
    }
  }

  function syncFromClock(): void {
    const now = Date.now();
    if (getSessionStatus(state.activeSession) === 'running') {
      renderClockAndTitle(now);
      if (isStatsOpen) {
        // Update live history duration every second; re-render charts when minute rolls over
        const activeId = state.activeSession?.id;
        if (activeId) {
          const durEl = historyContainer.querySelector<HTMLElement>(
            `.history-entry[data-session-id="${CSS.escape(activeId)}"] .history-duration`,
          );
          if (durEl) {
            durEl.textContent = formatStopwatch(
              getElapsedMs(state.activeSession, now),
            );
          }
        }
        const elapsedMinute = Math.floor(
          getElapsedMs(state.activeSession, now) / 60_000,
        );
        const currentMinuteKey = `${Math.floor(now / 60_000)}:${elapsedMinute}`;
        if (!lastStatsKey.endsWith(`|m:${currentMinuteKey}`)) {
          renderStats(now, true);
          lastStatsKey = `${lastStatsKey}|m:${currentMinuteKey}`;
        }
      }
    }
  }

  function handleStorageEvent(event: StorageEvent): void {
    if (event.key !== STORAGE_KEY) return;
    state = loadState();
    cachedColorSessionId = null;
    if (!state.activeSession && lastRenderedStatus !== 'idle') {
      tagInput.value = '';
      pipController.close();
    }
    invalidateAndRender();
  }

  function handleVisibilityOrFocus(): void {
    if (document.visibilityState === 'hidden') {
      voiceController.stop();
    }
    const now = Date.now();
    renderClockAndTitle(now);
    if (isStatsOpen) {
      lastStatsKey = '';
      renderStats(now, true);
    }
  }

  function handlePageHide(): void {
    voiceController.stop();
    pipController.dispose();
  }

  function openShortcuts(): void {
    voiceController.stop();
    closeSuggestions();
    isShortcutsOpen = true;
    shortcutsBackdrop.classList.add('is-open');
    shortcutsBackdrop.setAttribute('aria-hidden', 'false');
    closeShortcutsBtn.focus();
  }

  function closeShortcuts(): void {
    if (!isShortcutsOpen) return;
    isShortcutsOpen = false;
    shortcutsBackdrop.classList.remove('is-open');
    shortcutsBackdrop.setAttribute('aria-hidden', 'true');
    shortcutsButton.focus();
  }

  function handleKeydown(event: KeyboardEvent): void {
    if (event.key === 'Escape') {
      const escapeAction = resolveEscapeAction({
        isTagInputFocused:
          document.activeElement === tagInput || event.target === tagInput,
        isShortcutsOpen,
        isStatsOpen,
        isVoiceListening: voiceController.isListening,
      });

      if (!escapeAction) return;
      event.preventDefault();

      switch (escapeAction) {
        case 'blur-tag':
          closeSuggestions();
          tagInput.blur();
          break;
        case 'close-shortcuts':
          closeShortcuts();
          break;
        case 'close-stats':
          closeStats();
          break;
        case 'stop-voice':
          voiceController.stop();
          break;
      }
      return;
    }

    // Autocomplete keyboard navigation while tag input is focused and editable
    if (
      event.target === tagInput &&
      !tagInput.readOnly &&
      !isStatsOpen &&
      !isShortcutsOpen &&
      !event.isComposing &&
      !event.ctrlKey &&
      !event.metaKey &&
      !event.altKey
    ) {
      if (event.key === 'ArrowDown') {
        event.preventDefault();
        if (!suggestionsOpen) {
          refreshSuggestions(true, true);
          if (currentSuggestions.length > 0 && highlightedIndex < 0) {
            highlightedIndex = moveSuggestionHighlight(
              highlightedIndex,
              currentSuggestions.length,
              1,
            );
            updateHighlightedSuggestion();
          }
          return;
        }
        if (currentSuggestions.length > 0) {
          highlightedIndex = moveSuggestionHighlight(
            highlightedIndex,
            currentSuggestions.length,
            1,
          );
          updateHighlightedSuggestion();
        }
        return;
      }

      if (event.key === 'ArrowUp') {
        if (!suggestionsOpen || currentSuggestions.length === 0) return;
        event.preventDefault();
        highlightedIndex = moveSuggestionHighlight(
          highlightedIndex,
          currentSuggestions.length,
          -1,
        );
        updateHighlightedSuggestion();
        return;
      }
    }

    const isOverlayOpen = isStatsOpen || isShortcutsOpen;
    const isTagLocked = state.activeSession !== null || tagInput.readOnly;

    if (shouldTriggerFocusShortcut(event, isOverlayOpen, isTagLocked)) {
      event.preventDefault();
      focusTagInputAtEnd();
      return;
    }

    if (shouldTriggerVoiceShortcut(event, isOverlayOpen, isTagLocked)) {
      event.preventDefault();
      toggleVoiceInput();
      return;
    }

    const action = resolveGlobalShortcut(event, {
      isStatsOpen,
      isShortcutsOpen,
      hasActiveSession: state.activeSession !== null,
      hasValidTag: getActiveStartableTag() !== null,
      isTagInputTarget: event.target === tagInput,
      isTagInputReadOnly: tagInput.readOnly,
    });

    if (!action) return;

    event.preventDefault();

    switch (action) {
      case 'start':
        handleStart();
        break;
      case 'toggle-pause': {
        const status = getSessionStatus(state.activeSession);
        if (status === 'running') handlePause();
        else if (status === 'paused') handleResume();
        break;
      }
      case 'end':
        handleEnd();
        break;
      case 'toggle-stats':
        if (isStatsOpen) closeStats();
        else openStats();
        break;
    }
  }

  // Responsive ResizeObserver for bar chart
  let resizeObserver: ResizeObserver | null = null;
  if (typeof ResizeObserver !== 'undefined') {
    resizeObserver = new ResizeObserver(() => {
      if (!isStatsOpen || !lastChartData) return;
      const w = barChartContainer.clientWidth;
      if (w > 0 && Math.abs(w - lastChartWidth) >= 2) {
        lastChartWidth = w;
        renderBarChart(barChartContainer, lastChartData, w);
      }
    });
    resizeObserver.observe(barChartContainer);
  }

  // Event listeners
  tagInput.addEventListener('compositionstart', () => {
    isComposing = true;
  });
  tagInput.addEventListener('compositionend', () => {
    isComposing = false;
    applyAutoCapitalization();
    refreshSuggestions(true);
    updateStartButtonState();
  });
  tagInput.addEventListener('input', () => {
    if (voiceStatus.dataset.kind === 'error') {
      setVoiceMessage('', 'idle');
    }
    applyAutoCapitalization();
    refreshSuggestions(true);
    updateStartButtonState();
  });
  tagInput.addEventListener('blur', () => {
    closeSuggestions();
  });
  tagInput.addEventListener('focus', () => {
    if (!tagInput.readOnly && normalizeTag(tagInput.value).length > 0) {
      refreshSuggestions(true);
    }
  });
  micBtn.addEventListener('click', toggleVoiceInput);

  startBtn.addEventListener('click', handleStart);
  pauseBtn.addEventListener('click', handlePause);
  resumeBtn.addEventListener('click', handleResume);
  endBtn.addEventListener('click', handleEnd);

  pipButton.addEventListener('click', () => {
    if (state.activeSession !== null) {
      pipController.open(buildPiPSnapshot());
    }
  });
  shortcutsButton.addEventListener('click', openShortcuts);
  closeShortcutsBtn.addEventListener('click', closeShortcuts);
  shortcutsBackdrop.addEventListener('click', (event) => {
    if (event.target === shortcutsBackdrop) closeShortcuts();
  });

  statsButton.addEventListener('click', openStats);
  closeStatsBtn.addEventListener('click', closeStats);
  statsBackdrop.addEventListener('click', (event) => {
    if (event.target === statsBackdrop) closeStats();
  });

  prevBtn.addEventListener('click', () => handleNavigate(-1));
  nextBtn.addEventListener('click', () => handleNavigate(1));

  exportBtn.addEventListener('click', handleExport);
  importBtn.addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', () => {
    void handleFileSelected();
  });

  window.addEventListener('storage', handleStorageEvent);
  window.addEventListener('focus', handleVisibilityOrFocus);
  window.addEventListener('pageshow', handleVisibilityOrFocus);
  window.addEventListener('pagehide', handlePageHide);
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
    clearVoiceMessageTimeout();
    voiceController.dispose();
    pipController.dispose();
    resizeObserver?.disconnect();
    window.removeEventListener('storage', handleStorageEvent);
    window.removeEventListener('focus', handleVisibilityOrFocus);
    window.removeEventListener('pageshow', handleVisibilityOrFocus);
    window.removeEventListener('pagehide', handlePageHide);
    window.removeEventListener('keydown', handleKeydown);
    document.removeEventListener('visibilitychange', handleVisibilityOrFocus);
  };
}
