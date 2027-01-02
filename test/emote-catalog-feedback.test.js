import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import vm from 'node:vm';
import {
  CHAT_REACTION_EMOJIS,
  EMOTE_PICKER_REACTIONS,
  getChatReactionLabelKey,
  getNamedEmoteForEmoji,
  isValidChatReactionEmoji,
  NAMED_EMOTE_EMOJIS,
} from '../shared/chat-reactions.js';
import { computeAvatarPose, resolveEmoteReaction, stepAvatarMotion } from '../src/character.js';
import { MESSAGES_EN_HUD } from '../src/i18n-en-hud.js';
import { MESSAGES_KO_HUD } from '../src/i18n-ko-hud.js';

const hudSessionSource = readFileSync(new URL('../src/hud-session.js', import.meta.url), 'utf8');
const styleCssSource = readFileSync(new URL('../src/style.css', import.meta.url), 'utf8');

function extractFunction(source, name) {
  const sig = `function ${name}(`;
  const start = source.indexOf(sig);
  assert.notEqual(start, -1, `Expected ${sig} in source`);
  let parenDepth = 0;
  let paramEnd = -1;
  for (let i = start + sig.length - 1; i < source.length; i += 1) {
    if (source[i] === '(') parenDepth += 1;
    else if (source[i] === ')') {
      parenDepth -= 1;
      if (parenDepth === 0) {
        paramEnd = i;
        break;
      }
    }
  }
  const bodyStart = source.indexOf('{', paramEnd);
  let depth = 0;
  for (let i = bodyStart; i < source.length; i += 1) {
    if (source[i] === '{') depth += 1;
    else if (source[i] === '}') {
      depth -= 1;
      if (depth === 0) return source.slice(start, i + 1);
    }
  }
  throw new Error(`Unbalanced braces for ${name}`);
}

function createFakeElement(tag = 'div', attrs = {}) {
  const el = {
    tagName: tag.toUpperCase(),
    className: attrs.className ?? '',
    id: attrs.id ?? '',
    type: attrs.type ?? '',
    dataset: { ...(attrs.dataset ?? {}) },
    attributes: new Map(),
    children: [],
    parentElement: null,
    textContent: '',
    title: '',
    hidden: false,
    get childElementCount() {
      return this.children.length;
    },
    setAttribute(key, value) {
      this.attributes.set(key, String(value));
    },
    getAttribute(key) {
      return this.attributes.has(key) ? this.attributes.get(key) : null;
    },
    removeAttribute(key) {
      this.attributes.delete(key);
    },
    append(...nodes) {
      for (const node of nodes) {
        if (node && typeof node === 'object') {
          node.parentElement = this;
          this.children.push(node);
        }
      }
    },
    matches(selector) {
      return selector.split(',').some((part) => {
        const s = part.trim();
        if (s.startsWith('#')) return this.id === s.slice(1);
        if (s === '[data-emote]') return Boolean(this.dataset.emote);
        if (s === '[data-emote-reaction]') return Boolean(this.dataset.emoteReaction);
        if (s === '[data-action="raise-hand"]') return this.dataset.action === 'raise-hand';
        return false;
      });
    },
    closest(selector) {
      let cur = this;
      while (cur) {
        if (cur.matches(selector)) return cur;
        cur = cur.parentElement;
      }
      return null;
    },
    querySelectorAll(selector) {
      const results = [];
      const walk = (node) => {
        for (const child of node.children) {
          if (child.matches(selector)) results.push(child);
          walk(child);
        }
      };
      walk(this);
      return results;
    },
  };
  return el;
}

test('shared/chat-reactions.js maps named emotes, keeps 12 chat reactions, and exports 8 picker reactions', () => {
  assert.deepEqual(NAMED_EMOTE_EMOJIS, {
    wave: '👋',
    clap: '👏',
    cheer: '🎉',
    heart: '❤️',
    dance: '💃',
    confetti: '🎊',
  });

  assert.equal(getNamedEmoteForEmoji('👋'), 'wave');
  assert.equal(getNamedEmoteForEmoji('👏'), 'clap');
  assert.equal(getNamedEmoteForEmoji('🎉'), 'cheer');
  assert.equal(getNamedEmoteForEmoji('❤️'), 'heart');
  assert.equal(getNamedEmoteForEmoji('💃'), 'dance');
  assert.equal(getNamedEmoteForEmoji('🎊'), 'confetti');
  assert.equal(getNamedEmoteForEmoji('🔥'), null);
  assert.equal(getNamedEmoteForEmoji('unknown'), null);
  assert.equal(getNamedEmoteForEmoji(null), null);

  assert.equal(CHAT_REACTION_EMOJIS.length, 12);
  assert.equal(EMOTE_PICKER_REACTIONS.length, 8);

  const barEmojis = new Set(Object.values(NAMED_EMOTE_EMOJIS));
  for (const item of EMOTE_PICKER_REACTIONS) {
    assert.equal(barEmojis.has(item.emoji), false, `Picker should exclude bar emoji ${item.emoji}`);
    assert.equal(isValidChatReactionEmoji(item.emoji), true);
  }
  assert.deepEqual(
    EMOTE_PICKER_REACTIONS.map((item) => item.emoji),
    ['😊', '😂', '🔥', '✨', '🎄', '🎸', '🌮', '☕'],
  );
});

test('resolveEmoteReaction resolves both named emote keys and matching raw emojis to namedEmote', () => {
  for (const [name, emoji] of Object.entries(NAMED_EMOTE_EMOJIS)) {
    assert.deepEqual(resolveEmoteReaction(name), { badge: emoji, namedEmote: name });
    assert.deepEqual(resolveEmoteReaction(emoji), { badge: emoji, namedEmote: name });
  }
  assert.deepEqual(resolveEmoteReaction('🔥'), { badge: '🔥', namedEmote: null });
  assert.deepEqual(resolveEmoteReaction('☕'), { badge: '☕', namedEmote: null });
  assert.equal(resolveEmoteReaction('invalid-emote'), null);
  assert.equal(resolveEmoteReaction(123), null);
});

test('EN and KO HUD locales include emote offline and cooldown feedback strings', () => {
  const keys = [
    'emote.offlineTitle',
    'emote.offlineDetail',
    'emote.cooldownTitle',
    'emote.cooldownDetail',
  ];
  for (const key of keys) {
    assert.equal(typeof MESSAGES_EN_HUD[key], 'string', `Missing EN key ${key}`);
    assert.ok(MESSAGES_EN_HUD[key].trim().length > 0, `Empty EN key ${key}`);
    assert.equal(typeof MESSAGES_KO_HUD[key], 'string', `Missing KO key ${key}`);
    assert.ok(/[가-힣]/.test(MESSAGES_KO_HUD[key]), `Expected Hangul in KO key ${key}`);
  }
});

test('src/style.css styles aria-disabled offline and cooldown states on #emote-bar controls', () => {
  assert.match(styleCssSource, /#emote-bar\s+\.emote-btn\[aria-disabled="true"\]/);
  assert.match(styleCssSource, /\.emote-picker-item\[aria-disabled="true"\]/);
  assert.match(styleCssSource, /#emote-bar\[data-cooldown="true"\]/);
});

test('hud-session emote picker renders 8 items, restores focus for keyboard selection, and surfaces deduplicated offline/cooldown feedback', () => {
  const emoteBar = createFakeElement('div', { id: 'emote-bar' });
  const barButtons = ['wave', 'clap', 'cheer', 'heart'].map((emote) =>
    createFakeElement('button', { className: 'emote-btn', dataset: { emote } }),
  );
  const emotePickerToggle = createFakeElement('button', {
    id: 'emote-picker-toggle',
    className: 'emote-btn emote-picker-toggle',
  });
  const emotePickerPopover = createFakeElement('div', {
    id: 'emote-picker-popover',
    className: 'emote-picker-popover',
  });
  emoteBar.append(...barButtons, emotePickerToggle, emotePickerPopover);

  let nowMs = 5000;
  const scheduledTimers = [];
  const sentPayloads = [];
  const toasts = [];
  const announcements = [];
  const overlayCalls = [];
  const releasedEvents = [];
  const socket = {
    readyState: 1,
    send(payload) {
      sentPayloads.push(JSON.parse(payload));
    },
  };

  const sandbox = {
    EMOTE_PICKER_REACTIONS,
    EMOTE_LABEL_KEYS: {
      wave: 'emote.waveBadge',
      clap: 'emote.clapBadge',
      cheer: 'emote.cheerBadge',
      heart: 'emote.heartBadge',
    },
    EMOTE_COOLDOWN: 1000,
    EMOTE_OFFLINE_FEEDBACK_DEDUPE_MS: 2500,
    WebSocket: { OPEN: 1, CLOSED: 3 },
    isValidChatReactionEmoji,
    getChatReactionLabelKey,
    getNamedEmoteForEmoji,
    document: {
      createElement: (tag) => createFakeElement(tag),
    },
    performance: {
      now: () => nowMs,
    },
    setTimeout: (fn, ms) => {
      const id = scheduledTimers.length + 1;
      scheduledTimers.push({ id, fn, ms, cleared: false });
      return id;
    },
    clearTimeout: (id) => {
      const timer = scheduledTimers.find((item) => item.id === id);
      if (timer) timer.cleared = true;
    },
    t: (key) => MESSAGES_EN_HUD[key] ?? key,
    self: { id: 'self-1' },
    socket,
    emoteBar,
    emotePickerToggle,
    emotePickerPopover,
    photoPoseGroup: null,
    lastEmote: -Infinity,
    emotesOnline: true,
    emoteCooldownActive: false,
    emoteCooldownTimer: null,
    emoteFeedbackToastActive: false,
    lastEmoteFeedbackReason: null,
    lastEmoteFeedbackAt: -Infinity,
    markLocalActivity: () => {},
    completeOnboardingStep: () => {},
    toggleRaiseHand: () => {},
    showToast: (title, detail, options) => {
      toasts.push({ title, detail, options });
      return true;
    },
    announcer: {
      announcePolite: (text, options) => {
        announcements.push({ text, options });
        return true;
      },
    },
    overlayManager: {
      toggle: (id, options) => overlayCalls.push({ action: 'toggle', id, options: { ...options } }),
      close: (id, options) => overlayCalls.push({ action: 'close', id, options: { ...options } }),
    },
    releaseHudFocus: (event) => {
      releasedEvents.push(event);
    },
  };

  const script = [
    extractFunction(hudSessionSource, 'isSupportedEmote'),
    extractFunction(hudSessionSource, 'ensureEmotePickerGrid'),
    extractFunction(hudSessionSource, 'syncEmoteControlsState'),
    extractFunction(hudSessionSource, 'clearEmoteCooldown'),
    extractFunction(hudSessionSource, 'startEmoteCooldown'),
    extractFunction(hudSessionSource, 'setEmotesEnabled'),
    extractFunction(hudSessionSource, 'showEmoteBlockedFeedback'),
    extractFunction(hudSessionSource, 'sendEmote'),
    extractFunction(hudSessionSource, 'handleEmoteActionClick'),
    'globalThis.__exports = { ensureEmotePickerGrid, setEmotesEnabled, sendEmote, handleEmoteActionClick };',
  ].join('\n');

  vm.runInNewContext(script, sandbox);
  const { ensureEmotePickerGrid, setEmotesEnabled, sendEmote, handleEmoteActionClick } =
    sandbox.__exports;

  // 1. Picker grid renders 8 non-duplicate emojis.
  ensureEmotePickerGrid();
  const pickerItems = emotePickerPopover.querySelectorAll('[data-emote-reaction]');
  assert.equal(pickerItems.length, 8);
  assert.deepEqual(
    pickerItems.map((btn) => btn.dataset.emoteReaction),
    ['😊', '😂', '🔥', '✨', '🎄', '🎸', '🌮', '☕'],
  );

  // 2. Keyboard selection restores focus to #emote-picker-toggle and does not call releaseHudFocus.
  handleEmoteActionClick({ target: pickerItems[0], detail: 0, stopPropagation() {} });
  assert.deepEqual(overlayCalls[0], {
    action: 'close',
    id: 'emote-picker-popover',
    options: { reason: 'keyboard', restoreFocus: true },
  });
  assert.equal(releasedEvents.length, 0);
  assert.deepEqual(sentPayloads, [{ type: 'emote', emote: '😊' }]);

  // 3. Cooldown sets aria-disabled="true" and data-cooldown="true", and rapid press shows deduplicated feedback.
  assert.equal(emoteBar.dataset.cooldown, 'true');
  assert.equal(barButtons[0].getAttribute('aria-disabled'), 'true');
  assert.equal(emotePickerToggle.getAttribute('aria-disabled'), 'true');
  assert.equal(pickerItems[0].getAttribute('aria-disabled'), 'true');

  nowMs = 5200;
  sendEmote('wave');
  nowMs = 5400;
  sendEmote('clap');
  assert.equal(sentPayloads.length, 1);
  assert.equal(toasts.length, 1);
  assert.equal(toasts[0].title, MESSAGES_EN_HUD['emote.cooldownTitle']);
  assert.equal(toasts[0].detail, MESSAGES_EN_HUD['emote.cooldownDetail']);
  assert.equal(toasts[0].options.announce, false);
  assert.equal(announcements.length, 1);
  assert.equal(announcements[0].text, MESSAGES_EN_HUD['emote.cooldownDetail']);
  assert.equal(announcements[0].options.dedupeKey, 'emote-cooldown');

  // 4. When cooldown expires, aria-disabled is cleared and pointer selection releases focus to world.
  const activeCooldownTimer = scheduledTimers.at(-1);
  activeCooldownTimer.fn();
  assert.equal(emoteBar.dataset.cooldown, undefined);
  assert.equal(barButtons[0].getAttribute('aria-disabled'), null);
  assert.equal(pickerItems[0].getAttribute('aria-disabled'), null);

  nowMs = 6200;
  const pointerEvent = { target: pickerItems[2], detail: 1, stopPropagation() {} };
  handleEmoteActionClick(pointerEvent);
  assert.deepEqual(overlayCalls[1], {
    action: 'close',
    id: 'emote-picker-popover',
    options: { reason: 'programmatic', restoreFocus: false },
  });
  assert.equal(releasedEvents.length, 1);
  assert.equal(releasedEvents[0], pointerEvent);
  assert.deepEqual(sentPayloads[1], { type: 'emote', emote: '🔥' });

  // 5. Offline state sets aria-disabled="true" and deduplicates offline toast + polite announcement.
  socket.readyState = 3;
  setEmotesEnabled(false);
  assert.equal(emoteBar.dataset.offline, 'true');
  assert.equal(barButtons[0].getAttribute('aria-disabled'), 'true');
  assert.equal(emotePickerToggle.getAttribute('aria-disabled'), 'true');
  assert.equal(pickerItems[0].getAttribute('aria-disabled'), 'true');

  nowMs = 7500;
  sendEmote('wave');
  nowMs = 7700;
  sendEmote('heart');
  assert.equal(sentPayloads.length, 2);
  assert.equal(toasts.length, 2);
  assert.equal(toasts[1].title, MESSAGES_EN_HUD['emote.offlineTitle']);
  assert.equal(toasts[1].detail, MESSAGES_EN_HUD['emote.offlineDetail']);
  assert.equal(announcements.length, 2);
  assert.equal(announcements[1].text, MESSAGES_EN_HUD['emote.offlineDetail']);
  assert.equal(announcements[1].options.dedupeKey, 'emote-offline');

  // Reconnecting restores controls.
  socket.readyState = 1;
  setEmotesEnabled(true);
  assert.equal(emoteBar.dataset.offline, undefined);
  assert.equal(barButtons[0].getAttribute('aria-disabled'), null);
});

test('continuous dance loops past EMOTE_DURATION, respects reducedMotion, and auto-cancels on walk or sitting change', () => {
  const createState = () => ({
    x: 0,
    y: 0,
    z: 0,
    targetX: 0,
    targetY: 0,
    targetZ: 0,
    rotY: 0,
    targetAngle: 0,
    pace: 0,
    stride: 0,
    riding: false,
    sitting: false,
    sitBlend: 0,
    activeEmote: 'dance',
    emoteStartAt: 1000,
    danceSitting: undefined,
  });

  const createPose = () => ({
    bodyBounce: 0,
    bodyTilt: 0,
    legX: [0, 0],
    kneeX: [0, 0],
    armX: [0, 0],
    armZ: [0, 0],
  });
  const scratch = { elapsed: 0, env: 0, reducedMotion: false };
  const pose = createPose();
  const state = createState();

  // At t = 6000ms (5.0s elapsed, well past EMOTE_DURATION = 2.0s), dance is still active
  stepAvatarMotion(state, 0.016, 6000, 1, 1, 1, 1, false, scratch);
  assert.equal(state.activeEmote, 'dance');
  assert.equal(scratch.elapsed, 5);
  assert.equal(scratch.env, 1);
  computeAvatarPose(state, scratch, pose);
  const fullBounce = Math.abs(pose.bodyBounce);
  const fullTilt = Math.abs(pose.bodyTilt);

  // Reduced motion produces a lower-amplitude sway than full motion
  const reducedScratch = { elapsed: 0, env: 0, reducedMotion: false };
  const reducedPose = createPose();
  const reducedState = createState();
  stepAvatarMotion(reducedState, 0.016, 1500, 1, 1, 1, 1, true, reducedScratch);
  assert.equal(reducedState.activeEmote, 'dance');
  assert.equal(reducedScratch.reducedMotion, true);
  computeAvatarPose(reducedState, reducedScratch, reducedPose);
  assert.ok(Math.abs(reducedPose.bodyBounce) <= 0.031, 'reducedMotion bounce stays gentle');
  assert.ok(Math.abs(reducedPose.bodyTilt) <= 0.041, 'reducedMotion tilt stays gentle');
  assert.ok(fullBounce > 0 || fullTilt > 0, 'full dance motion animates torso');

  // Walking cancels continuous dance
  state.targetX = 2.0;
  stepAvatarMotion(state, 0.1, 6100, 1, 1, 1, 1, false, scratch);
  assert.equal(state.activeEmote, null, 'movement must auto-cancel dance');

  // Sitting state change cancels continuous dance
  const sitState = createState();
  stepAvatarMotion(sitState, 0.016, 1500, 1, 1, 1, 1, false, scratch);
  assert.equal(sitState.activeEmote, 'dance');
  sitState.sitting = true;
  stepAvatarMotion(sitState, 0.016, 1550, 1, 1, 1, 1, false, scratch);
  assert.equal(sitState.activeEmote, null, 'sitting change must auto-cancel dance');

  // Confetti emote expires normally after EMOTE_DURATION and lifts both arms while active
  const confettiState = createState();
  confettiState.activeEmote = 'confetti';
  stepAvatarMotion(confettiState, 0.016, 1500, 1, 1, 1, 1, false, scratch);
  assert.equal(confettiState.activeEmote, 'confetti');
  computeAvatarPose(confettiState, scratch, pose);
  assert.ok(pose.armX[0] > 2.0 && pose.armX[1] > 2.0, 'confetti lifts both arms');
  stepAvatarMotion(confettiState, 0.016, 3500, 1, 1, 1, 1, false, scratch);
  assert.equal(confettiState.activeEmote, null, 'confetti expires after EMOTE_DURATION');
});

test('KeyZ tap toggles dance on/off while holding KeyZ >= 350ms stops dance on keyup, and picker surfaces dance & confetti', () => {
  const emotePickerPopover = createFakeElement('div', { id: 'emote-picker-popover' });
  const danceBtn = createFakeElement('button', { id: 'dance-btn', dataset: { emote: 'dance' } });
  const emoteSelfBadge = createFakeElement('div', { id: 'emote-self-badge' });
  const emoteBar = createFakeElement('div', { id: 'emote-bar' });
  emoteBar.append(danceBtn);

  let nowMs = 10000;
  const sentPayloads = [];
  const localTriggers = [];
  const localCancels = [];
  const announcements = [];

  const sandbox = {
    document: { createElement: (tag) => createFakeElement(tag) },
    performance: { now: () => nowMs },
    WebSocket: { OPEN: 1 },
    EMOTE_PICKER_REACTIONS,
    NAMED_EMOTE_EMOJIS,
    EMOTE_LABEL_KEYS: {
      wave: 'emote.waveBadge',
      clap: 'emote.clapBadge',
      cheer: 'emote.cheerBadge',
      heart: 'emote.heartBadge',
      dance: 'emote.danceBadge',
      confetti: 'emote.confettiBadge',
    },
    DANCE_HOLD_MS: 350,
    EMOTE_COOLDOWN: 900,
    EMOTE_COOLDOWN_MS: 900,
    emoteCooldownUntil: 0,
    lastEmote: 0,
    emotesEnabled: true,
    emoteSelfBadgeTimer: null,
    activeSelfEmote: null,
    danceKeyDownAt: null,
    socket: {
      readyState: 1,
      send(raw) {
        sentPayloads.push(JSON.parse(raw));
      },
    },
    send(payload) {
      if (sandbox.socket.readyState !== 1) return false;
      sentPayloads.push(payload);
      return true;
    },
    playNpcEmoteAudio() {},
    showEmoteSelfBadge() {},
    markLocalActivity() {},
    completeOnboardingStep() {},
    cocoAudio: { playEmote() {} },
    self: { x: 1, north: 2, floor: 0, dancing: false },
    emoteBar,
    danceBtn,
    emotePickerPopover,
    emotePickerToggle: null,
    emoteSelfBadge,
    photoController: { syncDanceUI() {} },
    world: {
      triggerLocalEmote(emote, origin) {
        localTriggers.push({ emote, origin });
      },
      cancelLocalEmote(emote) {
        localCancels.push(emote);
      },
    },
    announcer: {
      announcePolite(text, options) {
        announcements.push({ text, options });
      },
    },
    t: (key) => MESSAGES_EN_HUD[key] ?? key,
    getChatReactionLabelKey,
    isValidChatReactionEmoji,
    clearTimeout() {},
    setTimeout() {
      return 1;
    },
    showEmoteBlockedFeedback() {},
    syncEmoteControlsState() {},
    syncToggleButton(btn, { pressed, ariaLabel, title } = {}) {
      if (!btn) return;
      btn.setAttribute('aria-pressed', pressed ? 'true' : 'false');
      if (ariaLabel) btn.setAttribute('aria-label', ariaLabel);
      if (title) btn.title = title;
    },
    startEmoteCooldown() {
      sandbox.emoteCooldownUntil = nowMs + 900;
    },
  };

  const script = [
    extractFunction(hudSessionSource, 'isSupportedEmote'),
    extractFunction(hudSessionSource, 'ensureEmotePickerGrid'),
    extractFunction(hudSessionSource, 'syncEmoteSelfBadge'),
    extractFunction(hudSessionSource, 'updateDanceUI'),
    extractFunction(hudSessionSource, 'stopLocalDance'),
    extractFunction(hudSessionSource, 'sendEmote'),
    extractFunction(hudSessionSource, 'toggleDance'),
    extractFunction(hudSessionSource, 'handleDanceKeyDown'),
    extractFunction(hudSessionSource, 'handleDanceKeyUp'),
    'globalThis.__exports = { ensureEmotePickerGrid, handleDanceKeyDown, handleDanceKeyUp, stopLocalDance, toggleDance };',
  ].join('\n');

  vm.runInNewContext(script, sandbox);
  const { ensureEmotePickerGrid, handleDanceKeyDown, handleDanceKeyUp } = sandbox.__exports;

  // Picker surfaces dance & confetti action buttons alongside the 8 reaction emojis
  ensureEmotePickerGrid();
  const actionBtns = emotePickerPopover.querySelectorAll('[data-emote]');
  assert.deepEqual(
    actionBtns.map((b) => b.dataset.emote),
    ['dance', 'confetti'],
  );
  assert.equal(emotePickerPopover.querySelectorAll('[data-emote-reaction]').length, 8);

  // Quick tap (< 350ms) toggles dance ON and keeps it active on keyup
  handleDanceKeyDown();
  assert.equal(sandbox.self.dancing, true);
  assert.equal(danceBtn.getAttribute('aria-pressed'), 'true');
  assert.equal(emoteSelfBadge.dataset.dancing, 'true');
  assert.equal(emoteSelfBadge.hidden, false);
  assert.deepEqual(sentPayloads[0], { type: 'emote', emote: 'dance', active: true });
  nowMs += 120;
  handleDanceKeyUp();
  assert.equal(sandbox.self.dancing, true, 'quick tap should keep dance active on keyup');

  // Second tap toggles dance OFF immediately (even within cooldown)
  nowMs += 50;
  handleDanceKeyDown();
  assert.equal(sandbox.self.dancing, false);
  assert.equal(danceBtn.getAttribute('aria-pressed'), 'false');
  assert.equal(emoteSelfBadge.dataset.dancing, undefined);
  assert.equal(emoteSelfBadge.hidden, true);
  assert.deepEqual(sentPayloads[1], { type: 'emote', emote: 'dance', active: false });
  assert.deepEqual(localCancels, ['dance']);
  handleDanceKeyUp();

  // Hold-Z (>= 350ms) starts dance on keydown and stops it on keyup
  nowMs += 1200;
  handleDanceKeyDown();
  assert.equal(sandbox.self.dancing, true);
  nowMs += 400;
  handleDanceKeyUp();
  assert.equal(sandbox.self.dancing, false, 'holding KeyZ >= 350ms should stop dance on keyup');
  assert.deepEqual(sentPayloads.at(-1), { type: 'emote', emote: 'dance', active: false });
});

test('EN and KO HUD locales define all dance and confetti keys', () => {
  const keys = [
    'emote.danceAria',
    'emote.confettiAria',
    'emote.dance',
    'emote.confetti',
    'emote.dancingBadge',
    'emote.danceStartedAnnounce',
    'emote.danceStoppedAnnounce',
    'emote.danceBadge',
    'emote.confettiBadge',
    'controls.dance',
    'controls.confetti',
  ];
  for (const key of keys) {
    assert.equal(typeof MESSAGES_EN_HUD[key], 'string', `missing EN key ${key}`);
    assert.ok(MESSAGES_EN_HUD[key].length > 0, `empty EN key ${key}`);
    assert.equal(typeof MESSAGES_KO_HUD[key], 'string', `missing KO key ${key}`);
    assert.ok(MESSAGES_KO_HUD[key].length > 0, `empty KO key ${key}`);
  }
});
