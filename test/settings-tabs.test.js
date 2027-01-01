import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import { createSettingsTabsController } from '../src/hud-controls.js';
import { MESSAGES } from '../src/i18n.js';

import { readAllHudMarkup } from './helpers/hud-markup.js';

const indexHtml =
  fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8') + readAllHudMarkup();
const styleCss =
  fs.readFileSync(new URL('../src/style.css', import.meta.url), 'utf8') +
  '\n' +
  fs.readFileSync(new URL('../src/hud-shell.css', import.meta.url), 'utf8') +
  '\n' +
  fs.readFileSync(new URL('../src/hud-settings-popover.css', import.meta.url), 'utf8');

function createMockClassList(initial = []) {
  const set = new Set(initial);
  return {
    toggle(name, force) {
      if (force === undefined) {
        if (set.has(name)) {
          set.delete(name);
          return false;
        }
        set.add(name);
        return true;
      }
      if (force) set.add(name);
      else set.delete(name);
      return Boolean(force);
    },
    contains(name) {
      return set.has(name);
    },
  };
}

function createMockTabButton(id) {
  const listeners = new Map();
  const attrs = new Map();
  return {
    id,
    tabIndex: -1,
    focused: false,
    classList: createMockClassList(['settings-tab']),
    setAttribute(name, value) {
      attrs.set(name, String(value));
    },
    getAttribute(name) {
      return attrs.get(name) ?? null;
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      listeners.get(type)?.delete(fn);
    },
    focus() {
      this.focused = true;
    },
    dispatch(type, event = {}) {
      for (const fn of listeners.get(type) ?? []) {
        fn(event);
      }
    },
  };
}

test('Settings popover defines three ARIA tabs (General, Audio, Display) with grouped General sections and redistributed Audio/Display controls', () => {
  for (const removedId of [
    'photo-toggle',
    'quiet-toggle',
    'audio-toggle',
    'settings-room-toggle',
    'invite-copy',
  ]) {
    assert.doesNotMatch(
      indexHtml,
      new RegExp(`<button[^>]*id="${removedId}"`),
      `#${removedId} must be removed from HUD shell`,
    );
  }
  assert.match(
    indexHtml,
    /<button[^>]*id="camera-toggle"[^>]*data-i18n-title="hud\.webcam"/,
    '#camera-toggle in .audio-quick-group must be the webcam toggle',
  );
  for (const alwaysVisibleId of [
    'settings-audio-toggle',
    'settings-quiet-toggle',
    'settings-desktop-alerts-toggle',
    'settings-camera-toggle',
    'settings-photo-toggle',
  ]) {
    const match = indexHtml.match(new RegExp(`<button id="${alwaysVisibleId}"[^>]*>`));
    assert.ok(match, `Expected #${alwaysVisibleId} inside Settings`);
    assert.doesNotMatch(
      match[0],
      /settings-phone-action|settings-narrow-action/,
      `#${alwaysVisibleId} must remain always visible in Settings`,
    );
  }
  assert.doesNotMatch(
    indexHtml,
    /settings-narrow-action/,
    'settings-narrow-action duplicate controls must be removed',
  );

  // Tablist and three tab buttons
  assert.match(
    indexHtml,
    /<div class="settings-tabs" role="tablist" aria-label="Settings sections" data-i18n-aria-label="hud\.settingsTabsAria">/,
  );
  for (const [id, panelId, key, selected] of [
    ['settings-tab-general', 'settings-panel-general', 'hud.settingsTabGeneral', 'true'],
    ['settings-tab-audio', 'settings-panel-audio', 'hud.settingsTabAudio', 'false'],
    ['settings-tab-display', 'settings-panel-display', 'hud.settingsTabDisplay', 'false'],
  ]) {
    const re = new RegExp(
      `<button[^>]*id="${id}"[^>]*role="tab"[^>]*aria-selected="${selected}"[^>]*aria-controls="${panelId}"[^>]*data-i18n="${key}"`,
    );
    assert.match(indexHtml, re, `Expected tab button #${id} wired to #${panelId}`);
  }

  // Tabpanels place 6 grouped actions in General, audio/alerts + mixer in Audio, camera toggles + sensitivity + graphics in Display
  const generalPanel = indexHtml.match(
    /<div id="settings-panel-general"[^>]*role="tabpanel"[^>]*aria-labelledby="settings-tab-general"[^>]*>([\s\S]*?)<\/div>\s*<div id="settings-panel-audio"/,
  );
  assert.ok(generalPanel, 'Expected #settings-panel-general tabpanel');
  assert.match(generalPanel[1], /id="settings-actions"/);
  assert.match(generalPanel[1], /data-i18n="hud\.settingsSectionWorkspace"/);
  assert.match(generalPanel[1], /class="settings-divider"/);
  assert.match(generalPanel[1], /data-i18n="hud\.settingsSectionHelpRecovery"/);
  const generalButtons = generalPanel[1].match(/<button\b/g) ?? [];
  assert.equal(
    generalButtons.length,
    7,
    'Expected exactly 7 action buttons in #settings-panel-general',
  );
  assert.match(
    generalPanel[1],
    /id="settings-home-landmark"/,
    'Expected #settings-home-landmark in #settings-panel-general',
  );
  for (const id of [
    'hud-locale-toggle',
    'shortcuts-toggle',
    'nav-pad-toggle',
    'settings-go-home',
    'settings-respawn',
    'controls-help-toggle',
    'onboarding-replay-toggle',
  ]) {
    assert.match(
      generalPanel[1],
      new RegExp(`id="${id}"`),
      `Expected #${id} in #settings-panel-general`,
    );
  }

  const audioPanel = indexHtml.match(
    /<div id="settings-panel-audio"[^>]*role="tabpanel"[^>]*aria-labelledby="settings-tab-audio"[^>]*hidden[^>]*>([\s\S]*?)<\/div>\s*<div id="settings-panel-display"/,
  );
  assert.ok(audioPanel, 'Expected hidden #settings-panel-audio tabpanel');
  assert.match(audioPanel[1], /id="settings-audio-toggle"/);
  assert.match(audioPanel[1], /id="settings-quiet-toggle"/);
  assert.match(audioPanel[1], /id="settings-desktop-alerts-toggle"/);
  assert.match(audioPanel[1], /id="settings-desktop-alerts-status"/);
  assert.match(audioPanel[1], /class="settings-mixer"/);
  assert.match(audioPanel[1], /id="mic-mode"/);
  assert.match(audioPanel[1], /id="mic-device"/);
  assert.match(audioPanel[1], /class="settings-voice-processing"/);
  assert.match(
    audioPanel[1],
    /<label class="settings-checkbox" for="voice-echo-cancellation">[\s\S]*?<input id="voice-echo-cancellation"[^>]*type="checkbox"[^>]*checked/,
  );
  assert.match(
    audioPanel[1],
    /<label class="settings-checkbox" for="voice-noise-suppression">[\s\S]*?<input id="voice-noise-suppression"[^>]*type="checkbox"[^>]*checked/,
  );
  assert.match(
    audioPanel[1],
    /<label class="settings-checkbox" for="voice-auto-gain-control">[\s\S]*?<input id="voice-auto-gain-control"[^>]*type="checkbox"[^>]*checked/,
  );
  assert.match(audioPanel[1], /data-i18n="hud\.voiceProcessingHint"/);
  assert.match(audioPanel[1], /id="speaker-device"/);
  assert.match(audioPanel[1], /id="music-volume"/);
  assert.match(
    audioPanel[1],
    /<label class="settings-checkbox" for="music-ducking">[\s\S]*?<input id="music-ducking"[^>]*type="checkbox"[^>]*checked/,
  );
  assert.match(audioPanel[1], /id="sfx-volume"/);
  assert.match(audioPanel[1], /id="voice-volume"/);

  const displayPanel = indexHtml.match(
    /<div id="settings-panel-display"[^>]*role="tabpanel"[^>]*aria-labelledby="settings-tab-display"[^>]*hidden[^>]*>([\s\S]*?)<\/div>\s*<\/div>/,
  );
  assert.ok(displayPanel, 'Expected hidden #settings-panel-display tabpanel');
  assert.match(displayPanel[1], /class="settings-camera"/);
  assert.match(displayPanel[1], /id="settings-camera-toggle"/);
  assert.match(displayPanel[1], /id="settings-photo-toggle"/);
  assert.match(displayPanel[1], /class="settings-graphics"/);
  assert.match(displayPanel[1], /<label class="settings-checkbox" for="invert-y">/);
  assert.match(displayPanel[1], /<label class="settings-checkbox" for="graphics-bloom">/);

  // Unified checkbox & audio action button classes
  assert.doesNotMatch(
    indexHtml,
    /graphics-checkbox/,
    'graphics-checkbox must be unified into settings-checkbox',
  );
  assert.doesNotMatch(
    indexHtml,
    /audio-action-compact/,
    'audio-action-compact must be removed from #speaker-test',
  );

  // EN & KO localization keys
  for (const key of [
    'hud.settingsTabsAria',
    'hud.settingsTabGeneral',
    'hud.settingsTabAudio',
    'hud.settingsTabDisplay',
    'hud.settingsSectionWorkspace',
    'hud.settingsSectionHelpRecovery',
    'hud.roomPresenceTabsAria',
    'hud.roomPresenceTabVisitors',
    'hud.roomPresenceTabRooms',
    'hud.musicDucking',
    'hud.sfxVolume',
    'hud.voiceProcessing',
    'hud.echoCancellation',
    'hud.noiseSuppression',
    'hud.autoGainControl',
    'hud.voiceProcessingHint',
  ]) {
    assert.ok(MESSAGES.en[key], `Missing EN message for ${key}`);
    assert.ok(MESSAGES.ko[key], `Missing KO message for ${key}`);
  }
});

test('Settings CSS enforces 312px width cap, removes inconsistent classes, and sets 44px coarse pointer targets', () => {
  assert.match(
    styleCss,
    /\.audio-popover\s*\{[^}]*width:\s*min\(312px,\s*calc\(100vw - 20px\)\)/,
    '.audio-popover width must be bounded to min(312px, calc(100vw - 20px))',
  );
  assert.doesNotMatch(
    styleCss,
    /\.graphics-checkbox\b/,
    '.graphics-checkbox rule should be removed',
  );
  assert.doesNotMatch(
    styleCss,
    /\.audio-action-compact\b/,
    '.audio-action-compact rule should be removed',
  );

  const coarseCss = [...styleCss.matchAll(/@media \(pointer: coarse\)\s*\{([\s\S]*?)\n\}/g)]
    .map((m) => m[1])
    .join('\n');
  assert.ok(coarseCss.length > 0, 'Expected @media (pointer: coarse) block in src/style.css');
  for (const selector of [
    '.settings-tab',
    '.settings-actions > button',
    '#mic-mode',
    '#mic-device',
    '#speaker-device',
    '#graphics-preset',
    '.audio-popover .audio-action-btn',
    '.settings-checkbox',
    '.audio-popover input[type="range"]',
  ]) {
    assert.ok(
      coarseCss.includes(selector),
      `Expected ${selector} inside @media (pointer: coarse) 44px touch target rule`,
    );
  }
  assert.match(
    coarseCss,
    /\.audio-popover\s*\{[^}]*padding:\s*0\s+12px\s+14px/,
    'Coarse-pointer .audio-popover must keep 0 top padding so sticky .settings-tabs stays flush',
  );
});

test('Settings CSS clamps desktop popover height above bottom HUD, pins sticky tabs, and keeps mobile override', () => {
  const popoverRule = styleCss.match(/\.audio-popover\s*\{([^}]+)\}/);
  assert.ok(popoverRule, 'Expected base .audio-popover rule in src/style.css');
  const popoverBody = popoverRule[1];
  assert.match(
    popoverBody,
    /max-height:\s*clamp\(220px,\s*calc\(100dvh - 240px\),\s*520px\)/,
    '.audio-popover must clamp desktop height to clear the bottom HUD row while keeping a 220px floor',
  );
  assert.match(
    popoverBody,
    /overflow-y:\s*auto/,
    '.audio-popover must remain vertically scrollable',
  );
  assert.match(
    popoverBody,
    /overscroll-behavior:\s*contain/,
    '.audio-popover must contain scroll chaining',
  );
  assert.match(
    popoverBody,
    /scrollbar-gutter:\s*stable/,
    '.audio-popover must reserve a stable scrollbar gutter',
  );
  assert.match(
    popoverBody,
    /scroll-padding-top:\s*48px/,
    '.audio-popover must offset keyboard focus scrolling below sticky .settings-tabs',
  );
  assert.match(
    popoverBody,
    /padding:\s*0\s+12px\s+16px/,
    '.audio-popover must omit top padding for sticky tabs and keep 16px bottom clearance',
  );

  const tabsRule = styleCss.match(/\.settings-tabs\s*\{([^}]+)\}/);
  assert.ok(tabsRule, 'Expected .settings-tabs rule in src/style.css');
  const tabsBody = tabsRule[1];
  assert.match(tabsBody, /position:\s*sticky/, '.settings-tabs must be sticky');
  assert.match(tabsBody, /top:\s*0\b/, '.settings-tabs must pin flush to top: 0');
  assert.match(tabsBody, /z-index:\s*2\b/, '.settings-tabs must layer above scrolling controls');
  assert.match(
    tabsBody,
    /box-shadow:\s*[^;]+/,
    '.settings-tabs must provide a backdrop/shadow cover over scrolling content',
  );

  const audioFadeRule = styleCss.match(/#settings-panel-audio::after\s*\{([^}]+)\}/);
  assert.ok(audioFadeRule, 'Expected #settings-panel-audio::after scroll fade rule');
  assert.match(audioFadeRule[1], /position:\s*sticky/);
  assert.match(audioFadeRule[1], /bottom:\s*0\b/);
  assert.match(audioFadeRule[1], /pointer-events:\s*none/);

  const mobileBlocks = [...styleCss.matchAll(/@media \(max-width: 520px\)\s*\{([\s\S]*?)\n\}/g)]
    .map((m) => m[1])
    .join('\n');
  assert.ok(mobileBlocks.length > 0, 'Expected @media (max-width: 520px) block in HUD CSS');
  assert.match(
    mobileBlocks,
    /\.audio-popover\s*\{[^}]*max-height:\s*calc\(100dvh - 124px\)/,
    'Mobile @media (max-width: 520px) .audio-popover must keep calc(100dvh - 124px) max-height',
  );
});

test('createSettingsTabsController switches tabs on click and ArrowLeft/ArrowRight/Home/End keys and preserves active tab', () => {
  const generalBtn = createMockTabButton('settings-tab-general');
  const audioBtn = createMockTabButton('settings-tab-audio');
  const displayBtn = createMockTabButton('settings-tab-display');
  const generalPanel = { hidden: false };
  const audioPanel = { hidden: true };
  const displayPanel = { hidden: true };

  const controller = createSettingsTabsController({
    initialTab: 'general',
    tabs: [
      { id: 'general', button: generalBtn, panel: generalPanel },
      { id: 'audio', button: audioBtn, panel: audioPanel },
      { id: 'display', button: displayBtn, panel: displayPanel },
    ],
  });

  assert.equal(controller.getActiveTab(), 'general');
  assert.equal(generalBtn.getAttribute('aria-selected'), 'true');
  assert.equal(generalBtn.tabIndex, 0);
  assert.equal(generalPanel.hidden, false);
  assert.equal(audioBtn.getAttribute('aria-selected'), 'false');
  assert.equal(audioBtn.tabIndex, -1);
  assert.equal(audioPanel.hidden, true);

  // ArrowRight moves General -> Audio with focus
  let prevented = false;
  generalBtn.dispatch('keydown', {
    key: 'ArrowRight',
    preventDefault: () => {
      prevented = true;
    },
  });
  assert.equal(prevented, true);
  assert.equal(controller.getActiveTab(), 'audio');
  assert.equal(audioBtn.focused, true);
  assert.equal(audioBtn.getAttribute('aria-selected'), 'true');
  assert.equal(audioBtn.tabIndex, 0);
  assert.equal(audioPanel.hidden, false);
  assert.equal(generalPanel.hidden, true);

  // ArrowRight moves Audio -> Display
  audioBtn.dispatch('keydown', { key: 'ArrowRight', preventDefault: () => {} });
  assert.equal(controller.getActiveTab(), 'display');
  assert.equal(displayBtn.focused, true);
  assert.equal(displayPanel.hidden, false);

  // ArrowRight wraps Display -> General
  generalBtn.focused = false;
  displayBtn.dispatch('keydown', { key: 'ArrowRight', preventDefault: () => {} });
  assert.equal(controller.getActiveTab(), 'general');
  assert.equal(generalBtn.focused, true);

  // ArrowLeft wraps General -> Display
  displayBtn.focused = false;
  generalBtn.dispatch('keydown', { key: 'ArrowLeft', preventDefault: () => {} });
  assert.equal(controller.getActiveTab(), 'display');
  assert.equal(displayBtn.focused, true);

  // Home jumps to General, End jumps to Display
  displayBtn.dispatch('keydown', { key: 'Home', preventDefault: () => {} });
  assert.equal(controller.getActiveTab(), 'general');
  generalBtn.dispatch('keydown', { key: 'End', preventDefault: () => {} });
  assert.equal(controller.getActiveTab(), 'display');

  // Escape is ignored so overlayManager handles it
  let escapePrevented = false;
  displayBtn.dispatch('keydown', {
    key: 'Escape',
    preventDefault: () => {
      escapePrevented = true;
    },
  });
  assert.equal(escapePrevented, false);
  assert.equal(controller.getActiveTab(), 'display');

  // Click selects Audio
  audioBtn.dispatch('click');
  assert.equal(controller.getActiveTab(), 'audio');
  assert.equal(audioPanel.hidden, false);

  // Destroy cleans up listeners
  controller.destroy();
  generalBtn.dispatch('click');
  assert.equal(controller.getActiveTab(), 'audio');
});

test('Audio settings panel includes #ptt-key-field presets, custom capture button, and coarse-pointer hide rule', () => {
  assert.match(indexHtml, /<div id="ptt-key-field" class="audio-field ptt-key-field" hidden>/);
  for (const code of ['Space', 'KeyB', 'KeyT', 'CapsLock']) {
    assert.match(
      indexHtml,
      new RegExp(`<button[^>]*class="[^"]*ptt-key-preset[^"]*"[^>]*data-ptt-key="${code}"`),
      `Expected preset button for ${code}`,
    );
  }
  assert.match(indexHtml, /<button id="ptt-key-capture"[^>]*class="[^"]*ptt-key-capture[^"]*"/);
  assert.match(indexHtml, /<p id="ptt-key-status" class="audio-field-note ptt-key-status"><\/p>/);
  assert.match(
    styleCss,
    /@media\s*\(pointer:\s*coarse\)\s*\{[^}]*#ptt-key-field[^}]*display:\s*none/s,
    '#ptt-key-field must be hidden on coarse-pointer touch viewports',
  );
});

test('Minimap .route-map caps its SVG height so expanded district bounds keep #route-card clear of .audio-popover', () => {
  const routeMapRule = styleCss.match(/\.route-map\s*\{([^}]+)\}/);
  assert.ok(routeMapRule, 'Expected base .route-map rule in HUD CSS');
  const routeMapBody = routeMapRule[1];
  assert.match(
    routeMapBody,
    /display:\s*block/,
    '.route-map must use block layout without inline baseline gap',
  );
  assert.match(
    routeMapBody,
    /height:\s*auto/,
    '.route-map must size from aspect ratio up to its max-height cap',
  );
  const maxHeightMatch = routeMapBody.match(/max-height:\s*(\d+(?:\.\d+)?)px/);
  assert.ok(maxHeightMatch, '.route-map must declare a pixel max-height cap');
  assert.ok(
    Number(maxHeightMatch[1]) <= 120,
    `Expected .route-map max-height <= 120px to clear desktop .audio-popover at 1280x800, got ${maxHeightMatch[1]}px`,
  );
});
