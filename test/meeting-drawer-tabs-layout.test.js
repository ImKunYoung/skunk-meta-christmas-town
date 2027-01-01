import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createPrivateZoneHudController } from '../src/hud-meeting-runtime.js';

const MEETING_CSS = readFileSync(new URL('../src/hud-meeting-reader.css', import.meta.url), 'utf8');

function makeTabElement(id) {
  const attrs = new Map();
  const scrollCalls = [];
  return {
    id,
    hidden: false,
    tabIndex: -1,
    dataset: {},
    scrollCalls,
    setAttribute(name, value) {
      attrs.set(name, String(value));
    },
    getAttribute(name) {
      return attrs.get(name) ?? null;
    },
    scrollIntoView(opts) {
      scrollCalls.push(opts ?? null);
    },
  };
}

test('hud-meeting-reader.css makes .meeting-tools-bar horizontally scrollable with edge fades and non-shrinking tabs', () => {
  const barRule = MEETING_CSS.match(/(?:^|\n)\.meeting-tools-bar\s*\{([^}]+)\}/);
  assert.ok(barRule, 'expected .meeting-tools-bar rule in src/hud-meeting-reader.css');
  assert.match(barRule[1], /overflow-x:\s*auto\s*;/);
  assert.match(barRule[1], /scrollbar-width:\s*none\s*;/);
  assert.match(barRule[1], /max-width:\s*100%\s*;/);

  for (const state of ['right', 'left', 'both']) {
    const fadeRule = MEETING_CSS.match(
      new RegExp(`\\.meeting-tools-bar\\[data-overflow-fade="${state}"\\]\\s*\\{([^}]+)\\}`),
    );
    assert.ok(fadeRule, `expected .meeting-tools-bar[data-overflow-fade="${state}"] mask rule`);
    assert.match(fadeRule[1], /mask-image:\s*linear-gradient\(/);
  }

  const toggleRule = MEETING_CSS.match(/(?:^|\n)\.meeting-section-toggle\s*\{([^}]+)\}/);
  assert.ok(toggleRule, 'expected .meeting-section-toggle rule in src/hud-meeting-reader.css');
  assert.match(toggleRule[1], /flex:\s*1 0 auto\s*;/);
});

test('hud-meeting-reader.css protects board and screen stage heights and overrides coarse .hud-top caps', () => {
  const boardCss = readFileSync(
    new URL('../src/meeting-whiteboard-tool.css', import.meta.url),
    'utf8',
  );
  const screenCss = readFileSync(
    new URL('../src/meeting-screen-tool.css', import.meta.url),
    'utf8',
  );
  const boardStageRule = boardCss.match(/(?:^|\n)\.meeting-board-stage\s*\{([^}]+)\}/);
  assert.ok(boardStageRule, 'expected .meeting-board-stage rule');
  assert.match(boardStageRule[1], /flex-shrink:\s*0\s*;/);
  assert.match(boardStageRule[1], /min-height:\s*128px\s*;/);

  const screenStageRule = screenCss.match(/(?:^|\n)\.meeting-screen-stage\s*\{([^}]+)\}/);
  assert.ok(screenStageRule, 'expected .meeting-screen-stage rule');
  assert.match(screenStageRule[1], /flex-shrink:\s*0\s*;/);
  assert.match(screenStageRule[1], /min-height:\s*136px\s*;/);

  const lastReaderCapIdx = MEETING_CSS.lastIndexOf(
    '.hud-top:has(#meeting-slide-reader:not([hidden])) {',
  );
  const boardScreenExpansionIdx = MEETING_CSS.indexOf(
    '.hud-top:has(#meeting-slide-reader:not([hidden])):has(#meeting-board-body:not([hidden]))',
  );
  assert.ok(lastReaderCapIdx > 0, 'expected coarse/compact .hud-top reader cap rule');
  assert.ok(
    boardScreenExpansionIdx > lastReaderCapIdx,
    'expected board/screen .hud-top expansion rule to appear after all generic reader caps',
  );
});

test('meeting drawer tabs scroll active tab into view and update overflow fade state', () => {
  const drawerTabsEl = {
    id: 'meeting-drawer-tabs',
    dataset: {},
    scrollWidth: 380,
    clientWidth: 280,
    scrollLeft: 0,
  };
  const slideToggleEl = makeTabElement('meeting-slide-toggle');
  const screenToggleEl = makeTabElement('meeting-screen-toggle');
  const timerToggleEl = makeTabElement('meeting-timer-toggle');
  const pollToggleEl = makeTabElement('meeting-poll-toggle');
  const notesToggleEl = makeTabElement('meeting-notes-toggle');
  const boardToggleEl = makeTabElement('meeting-board-toggle');

  const slideBodyEl = makeTabElement('meeting-slide-body');
  const screenBodyEl = makeTabElement('meeting-screen-body');
  const timerBodyEl = makeTabElement('meeting-timer-body');
  const pollBodyEl = makeTabElement('meeting-poll-body');
  const notesBodyEl = makeTabElement('meeting-notes-body');
  const boardBodyEl = makeTabElement('meeting-board-body');

  const controller = createPrivateZoneHudController({
    drawerTabsEl,
    slideToggleEl,
    slideBodyEl,
    screenToggleEl,
    screenBodyEl,
    timerToggleEl,
    timerBodyEl,
    pollToggleEl,
    pollBodyEl,
    notesToggleEl,
    notesBodyEl,
    boardToggleEl,
    boardBodyEl,
  });

  // Initial overflow at scrollLeft = 0 -> right edge fade
  assert.equal(controller.syncDrawerTabsOverflow(), 'right');
  assert.equal(drawerTabsEl.dataset.overflowFade, 'right');

  // Middle scroll -> both edges fade
  drawerTabsEl.scrollLeft = 40;
  assert.equal(controller.syncDrawerTabsOverflow(), 'both');
  assert.equal(drawerTabsEl.dataset.overflowFade, 'both');

  // End scroll -> left edge fade
  drawerTabsEl.scrollLeft = 100;
  assert.equal(controller.syncDrawerTabsOverflow(), 'left');
  assert.equal(drawerTabsEl.dataset.overflowFade, 'left');

  // Desktop / no overflow -> none
  drawerTabsEl.scrollWidth = 280;
  drawerTabsEl.scrollLeft = 0;
  assert.equal(controller.syncDrawerTabsOverflow(), 'none');
  assert.equal(drawerTabsEl.dataset.overflowFade, 'none');

  // Switching tabs scrolls the newly activated tab into view with nearest alignment
  controller.setBoardExpanded(true);
  assert.deepEqual(boardToggleEl.scrollCalls, [{ block: 'nearest', inline: 'nearest' }]);

  controller.setScreenExpanded(true);
  assert.deepEqual(screenToggleEl.scrollCalls, [{ block: 'nearest', inline: 'nearest' }]);
});
