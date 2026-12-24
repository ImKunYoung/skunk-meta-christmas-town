import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import { createSettingsTabsController } from '../src/hud-controls.js';
import { MESSAGES } from '../src/i18n.js';

const indexHtml = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const styleCss = fs.readFileSync(new URL('../src/style.css', import.meta.url), 'utf8');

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

test('Settings popover defines three ARIA tabs (General, Audio, Display) with always-visible view toggles and narrow-viewport overflow actions', () => {
  for (const removedId of ['camera-toggle', 'photo-toggle', 'quiet-toggle']) {
    assert.doesNotMatch(
      indexHtml,
      new RegExp(`<button[^>]*id="${removedId}"`),
      `Top-bar #${removedId} must be removed from index.html`,
    );
  }
  for (const alwaysVisibleId of [
    'settings-quiet-toggle',
    'settings-camera-toggle',
    'settings-photo-toggle',
  ]) {
    const match = indexHtml.match(new RegExp(`<button id="${alwaysVisibleId}"[^>]*>`));
    assert.ok(match, `Expected #${alwaysVisibleId} inside Settings -> General`);
    assert.doesNotMatch(
      match[0],
      /settings-phone-action|settings-narrow-action/,
      `#${alwaysVisibleId} must remain always visible in Settings -> General`,
    );
  }
  for (const narrowId of ['settings-room-toggle', 'settings-audio-toggle', 'invite-copy']) {
    assert.match(
      indexHtml,
      new RegExp(`<button id="${narrowId}"[^>]*settings-narrow-action[^>]*>`),
      `#${narrowId} must be gated with settings-narrow-action for narrow viewports`,
    );
  }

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

  // Tabpanels place actions in General, mixer in Audio, camera + graphics in Display
  const generalPanel = indexHtml.match(
    /<div id="settings-panel-general"[^>]*role="tabpanel"[^>]*aria-labelledby="settings-tab-general"[^>]*>([\s\S]*?)<\/div>\s*<div id="settings-panel-audio"/,
  );
  assert.ok(generalPanel, 'Expected #settings-panel-general tabpanel');
  assert.match(generalPanel[1], /id="settings-actions"/);
  assert.match(generalPanel[1], /id="hud-locale-toggle"/);
  assert.match(generalPanel[1], /id="invite-copy"/);
  assert.match(generalPanel[1], /id="shortcuts-toggle"/);
  assert.match(generalPanel[1], /id="nav-pad-toggle"/);

  const audioPanel = indexHtml.match(
    /<div id="settings-panel-audio"[^>]*role="tabpanel"[^>]*aria-labelledby="settings-tab-audio"[^>]*hidden[^>]*>([\s\S]*?)<\/div>\s*<div id="settings-panel-display"/,
  );
  assert.ok(audioPanel, 'Expected hidden #settings-panel-audio tabpanel');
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
  assert.match(audioPanel[1], /id="sfx-volume"/);
  assert.match(audioPanel[1], /id="voice-volume"/);

  const displayPanel = indexHtml.match(
    /<div id="settings-panel-display"[^>]*role="tabpanel"[^>]*aria-labelledby="settings-tab-display"[^>]*hidden[^>]*>([\s\S]*?)<\/div>\s*<\/div>\s*<\/details>/,
  );
  assert.ok(displayPanel, 'Expected hidden #settings-panel-display tabpanel');
  assert.match(displayPanel[1], /class="settings-camera"/);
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

  const coarseBlock = styleCss.match(/@media \(pointer: coarse\)\s*\{([\s\S]*?)\n\}/);
  assert.ok(coarseBlock, 'Expected @media (pointer: coarse) block in src/style.css');
  const coarseCss = coarseBlock[1];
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
