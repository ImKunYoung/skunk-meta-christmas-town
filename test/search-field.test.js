import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import { createAnnouncer } from '../src/announcer.js';
import { getLocale, MESSAGES, setLocale, t } from '../src/i18n.js';
import { createSearchFieldController, DEFAULT_SEARCH_DEBOUNCE_MS } from '../src/search-field.js';

const indexHtml =
  fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8') +
  fs.readFileSync(new URL('../src/hud-shell.js', import.meta.url), 'utf8') +
  fs.readFileSync(new URL('../src/hud-room-switcher.js', import.meta.url), 'utf8');
const styleCss =
  fs.readFileSync(new URL('../src/style.css', import.meta.url), 'utf8') +
  '\n' +
  fs.readFileSync(new URL('../src/hud-shell.css', import.meta.url), 'utf8') +
  '\n' +
  fs.readFileSync(new URL('../src/hud-room-switcher.css', import.meta.url), 'utf8');
const hudSrc = fs.readFileSync(new URL('../src/hud-session.js', import.meta.url), 'utf8');
const rosterUiSrc = fs.readFileSync(new URL('../src/hud-roster-ui.js', import.meta.url), 'utf8');

function createTimerQueue() {
  let nextId = 1;
  const timers = new Map();
  return {
    setTimer(fn, ms) {
      const id = nextId++;
      timers.set(id, { fn, ms });
      return id;
    },
    clearTimer(id) {
      timers.delete(id);
    },
    pending() {
      return Array.from(timers.values());
    },
    flushAll() {
      const entries = Array.from(timers.entries());
      timers.clear();
      for (const [, entry] of entries) {
        entry.fn();
      }
    },
  };
}

function createFrameQueue() {
  let nextId = 1;
  const frames = new Map();
  return {
    scheduleFrame(fn) {
      const id = nextId++;
      frames.set(id, fn);
      return id;
    },
    cancelFrame(id) {
      frames.delete(id);
    },
    flushAll() {
      const entries = Array.from(frames.entries());
      frames.clear();
      for (const [, fn] of entries) fn();
    },
  };
}

function createMockControl() {
  const listeners = new Map();
  let focused = 0;
  return {
    value: '',
    hidden: true,
    get focusCount() {
      return focused;
    },
    focus() {
      focused += 1;
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    removeEventListener(type, fn) {
      const list = listeners.get(type);
      if (!list) return;
      const idx = list.indexOf(fn);
      if (idx !== -1) list.splice(idx, 1);
    },
    dispatch(type, event = {}) {
      let prevented = false;
      let stopped = false;
      const evt = {
        type,
        target: this,
        preventDefault() {
          prevented = true;
        },
        stopPropagation() {
          stopped = true;
        },
        ...event,
      };
      for (const fn of listeners.get(type) ?? []) fn(evt);
      return { prevented, stopped };
    },
  };
}

function hexToRgb(hex) {
  const clean = hex.replace('#', '');
  return [
    Number.parseInt(clean.slice(0, 2), 16),
    Number.parseInt(clean.slice(2, 4), 16),
    Number.parseInt(clean.slice(4, 6), 16),
  ];
}

function relativeLuminance(hex) {
  const [r, g, b] = hexToRgb(hex).map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrastRatio(hexA, hexB) {
  const l1 = relativeLuminance(hexA);
  const l2 = relativeLuminance(hexB);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

test('createSearchFieldController debounces polite announcements and cancels pending timers on clear and Escape', () => {
  const prevLocale = getLocale();
  setLocale('en');
  try {
    const input = createMockControl();
    const clearBtn = createMockControl();
    const politeEl = { textContent: '' };
    const frames = createFrameQueue();
    const timers = createTimerQueue();
    const announcer = createAnnouncer({
      politeEl,
      scheduleFrame: frames.scheduleFrame,
      cancelFrame: frames.cancelFrame,
    });

    const items = ['Marisol', 'Mateo', 'Elena'];
    let lastMatches = items.length;
    const controller = createSearchFieldController({
      input,
      clearBtn,
      announcer,
      dedupeKey: 'roster-search',
      setTimer: timers.setTimer,
      clearTimer: timers.clearTimer,
      onQueryChange: (_raw, { normalized }) => {
        const count = normalized
          ? items.filter((name) => name.toLowerCase().includes(normalized)).length
          : items.length;
        lastMatches = count;
        return { count, total: items.length };
      },
      formatStatus: ({ count, cleared }) => {
        if (cleared) {
          return count === 1
            ? t('roster.searchClearedSingular')
            : t('roster.searchClearedPlural', { count });
        }
        if (count === 0) return t('roster.noMatches');
        return count === 1
          ? t('roster.searchResultsSingular')
          : t('roster.searchResultsPlural', { count });
      },
    });

    assert.equal(clearBtn.hidden, true);

    // Typing "ma" schedules a 300ms debounce timer and updates clear button visibility immediately
    input.value = 'ma';
    input.dispatch('input');
    assert.equal(clearBtn.hidden, false);
    assert.equal(lastMatches, 2);
    assert.equal(timers.pending().length, 1);
    assert.equal(timers.pending()[0].ms, DEFAULT_SEARCH_DEBOUNCE_MS);
    assert.equal(politeEl.textContent, '');

    // Typing another character resets the debounce timer
    input.value = 'mar';
    input.dispatch('input');
    assert.equal(lastMatches, 1);
    assert.equal(timers.pending().length, 1);

    timers.flushAll();
    frames.flushAll();
    assert.equal(politeEl.textContent, '1 visitor matches your search.');

    // Zero-match state
    input.value = 'zzz';
    input.dispatch('input');
    timers.flushAll();
    frames.flushAll();
    assert.equal(politeEl.textContent, 'No visitors match your search.');

    // Clear button cancels pending debounce, clears input, focuses input, and announces reset immediately
    input.value = 'el';
    input.dispatch('input');
    assert.equal(timers.pending().length, 1);
    clearBtn.dispatch('click');
    assert.equal(timers.pending().length, 0, 'clear button must cancel pending debounce timer');
    assert.equal(input.value, '');
    assert.equal(clearBtn.hidden, true);
    assert.equal(input.focusCount, 1);
    frames.flushAll();
    assert.equal(politeEl.textContent, 'Visitor search cleared. Showing 3 visitors.');

    // Escape cancels pending debounce, prevents default, stops propagation, restores focus, and announces reset
    input.value = 'ma';
    input.dispatch('input');
    assert.equal(timers.pending().length, 1);
    const esc = input.dispatch('keydown', { key: 'Escape' });
    assert.equal(esc.prevented, true);
    assert.equal(esc.stopped, true);
    assert.equal(timers.pending().length, 0, 'Escape must cancel pending debounce timer');
    assert.equal(input.value, '');
    assert.equal(input.focusCount, 2);
    frames.flushAll();
    assert.equal(politeEl.textContent, 'Visitor search cleared. Showing 3 visitors.');

    // Programmatic setQuery without announce does not schedule or emit announcements
    politeEl.textContent = '';
    controller.setQuery('el', { announce: false });
    assert.equal(timers.pending().length, 0);
    frames.flushAll();
    assert.equal(politeEl.textContent, '');

    controller.destroy();
  } finally {
    setLocale(prevLocale);
  }
});

test('search status messages localize cleanly in EN and KO with zero Hangul in EN', () => {
  const keys = [
    'roster.searchResultsSingular',
    'roster.searchResultsPlural',
    'roster.searchClearedSingular',
    'roster.searchClearedPlural',
    'map.searchResultsSingular',
    'map.searchResultsPlural',
    'map.searchClearedSingular',
    'map.searchClearedPlural',
  ];
  const hangul = /[가-힣]/;
  for (const key of keys) {
    assert.ok(MESSAGES.en[key], `missing EN message for ${key}`);
    assert.ok(MESSAGES.ko[key], `missing KO message for ${key}`);
    assert.doesNotMatch(MESSAGES.en[key], hangul, `Hangul leaked in EN ${key}`);
    assert.match(MESSAGES.ko[key], hangul, `expected Korean text in KO ${key}`);
  }
});

test('CSS hardens .search-field-input border contrast and .search-field-clear target sizing on fine and coarse pointers', () => {
  const tokenMatch = styleCss.match(/--input-border:\s*(#[0-9a-fA-F]{6})/);
  assert.ok(tokenMatch, 'expected --input-border custom property in src/style.css');
  const borderHex = tokenMatch[1];

  // WCAG 2.2 SC 1.4.11 Non-text Contrast (>= 3:1 against input fill, roster popover, map sidebar)
  for (const bg of ['#17101f', '#1b1229', '#211929']) {
    const ratio = contrastRatio(borderHex, bg);
    assert.ok(
      ratio >= 3,
      `expected --input-border (${borderHex}) vs ${bg} >= 3:1, got ${ratio.toFixed(2)}:1`,
    );
  }

  const inputRule = styleCss.match(/\.search-field-input\s*\{([^}]+)\}/);
  assert.ok(inputRule, 'expected .search-field-input rule');
  assert.match(inputRule[1], /border:\s*1px solid var\(--input-border\)/);
  assert.match(inputRule[1], /padding:\s*7px 36px 7px 30px/);

  const rosterInputRule = styleCss.match(/\.roster-search \.search-field-input\s*\{([^}]+)\}/);
  assert.ok(rosterInputRule, 'expected .roster-search .search-field-input rule');
  assert.match(rosterInputRule[1], /padding:\s*6px 36px 6px 28px/);

  // Preserve focus indicator and custom clear button
  assert.match(styleCss, /\.search-field-input:focus\s*\{[^}]*border-color:/);
  assert.match(
    styleCss,
    /\.search-field-input::-webkit-search-cancel-button\s*\{[^}]*appearance:\s*none/,
  );

  // Fine pointer clear target >= 24x24px via min-width/min-height (WCAG Technique C42)
  const clearRule = styleCss.match(/\.search-field-clear\s*\{([^}]+)\}/);
  assert.ok(clearRule, 'expected .search-field-clear rule');
  assert.match(clearRule[1], /min-width:\s*24px/);
  assert.match(clearRule[1], /min-height:\s*24px/);

  // Coarse pointer clear target >= 44x44px and input min-height 44px + 48px right padding
  const coarseCss = [...styleCss.matchAll(/@media\s*\(pointer:\s*coarse\)\s*\{([\s\S]*?)\n\}/g)]
    .map((m) => m[1])
    .join('\n');
  assert.ok(coarseCss.length > 0, 'expected @media (pointer: coarse) block in src/style.css');
  assert.match(
    coarseCss,
    /\.search-field-input[\s\S]*?min-height:\s*44px[\s\S]*?padding-right:\s*48px/,
  );
  assert.match(coarseCss, /\.search-field-clear\s*\{[^}]*min-width:\s*44px[^}]*min-height:\s*44px/);

  // #roster-empty must not duplicate live-region announcements
  const rosterEmptyMatch = indexHtml.match(/<p\b[^>]*id="roster-empty"[^>]*>/);
  assert.ok(rosterEmptyMatch, 'expected #roster-empty in index.html');
  assert.doesNotMatch(rosterEmptyMatch[0], /\brole="status"/);
  assert.doesNotMatch(rosterEmptyMatch[0], /\baria-live=/);
});

test('refreshRosterAreas filters without emitting duplicate polite announcements', () => {
  const refreshMatch = rosterUiSrc.match(/function refreshAreas\([^)]*\)\s*\{([\s\S]*?)\n {2}\}/);
  assert.ok(refreshMatch, 'expected refreshAreas in src/hud-roster-ui.js');
  assert.match(refreshMatch[1], /syncRosterVoiceRangeSnapshot\(/);
  assert.doesNotMatch(refreshMatch[1], /announcePolite/);

  const syncSnapshotMatch = rosterUiSrc.match(
    /function syncRosterVoiceRangeSnapshot\([^)]*\)\s*\{([\s\S]*?)\n {2}\}/,
  );
  assert.ok(syncSnapshotMatch, 'expected syncRosterVoiceRangeSnapshot in src/hud-roster-ui.js');
  assert.match(syncSnapshotMatch[1], /applyRosterFilter\(\)/);
  assert.doesNotMatch(syncSnapshotMatch[1], /announcePolite/);

  const filterMatch = rosterUiSrc.match(/function applyRosterFilter\(\)\s*\{([\s\S]*?)\n {2}\}/);
  assert.ok(filterMatch, 'expected applyRosterFilter in src/hud-roster-ui.js');
  assert.doesNotMatch(filterMatch[1], /announcePolite/);
});

test('clearRosterSearch stays wired for presence overlay close and returnToLanding', () => {
  assert.match(
    rosterUiSrc,
    /function clearSearch\(\)\s*\{\s*rosterSearchController\.clear\(\{\s*focusInput:\s*false,\s*announce:\s*false\s*\}\);\s*\}/,
  );
  assert.match(hudSrc, /rosterUi\?\.clearSearch\(\);/);
  assert.match(hudSrc, /rosterUi\?\.reset\(\);/);
});
