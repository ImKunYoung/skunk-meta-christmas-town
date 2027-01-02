import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  CUSTOM_STATUS_EMOJIS,
  CUSTOM_STATUS_PRESETS,
  CUSTOM_STATUS_TEXT_MAX,
  computeStatusExpiresAt,
  formatCustomStatus,
  formatStatusRemaining,
  HIDDEN_AFK_MS,
  IDLE_AFK_MS,
  isStatusExpired,
  isValidCustomStatusEmoji,
  isValidPresenceStatus,
  MAX_STATUS_AUTO_CLEAR_MS,
  normalizeCustomStatusEmoji,
  normalizeCustomStatusText,
  normalizePresenceStatus,
  normalizeStatusExpiresAt,
  PRESENCE_STATUSES,
  resolveEffectivePresence,
  STATUS_AUTO_CLEAR_DURATIONS,
} from '../shared/presence.js';
import { VOICE_SAMPLES } from '../shared/voice.js';
import { createAnnouncer } from '../src/announcer.js';
import { applyPresenceDataset } from '../src/character.js';
import { createHudRoomPopoverController } from '../src/hud-room-switcher.js';
import { createHudToastController } from '../src/hud-toasts.js';
import { setLocale, t } from '../src/i18n.js';
import {
  applySinglePeerPresenceUpdate,
  createAfkTracker,
  createPresenceCountdownController,
  PRESENCE_ANNOUNCE_DEDUPE_KEY,
  PRESENCE_MIC_PROMPT_TOAST_KEY,
  resolveAfkReturnMicPrompt,
  resolveJoinMicAction,
  resolveOfflineReconnectPresence,
  resolveOfflineReconnectProfile,
  resolvePresenceAutoMute,
  syncPresenceBadge,
  syncPresenceSummary,
} from '../src/presence.js';
import { updateVisitorRowPresence } from '../src/visitor-card.js';
import { connectRoomClient, startRoomServer } from './helpers/room-ws-harness.js';

function createFakeClock() {
  let current = 0;
  let nextId = 1;
  const timers = new Map();

  return {
    now: () => current,
    setTimer(fn, ms) {
      const id = nextId++;
      timers.set(id, { fn, at: current + Math.max(0, ms) });
      return id;
    },
    clearTimer(id) {
      timers.delete(id);
    },
    advance(ms) {
      const target = current + ms;
      for (;;) {
        let earliestId = null;
        let earliest = null;
        for (const [id, entry] of timers) {
          if (entry.at <= target && (!earliest || entry.at < earliest.at)) {
            earliestId = id;
            earliest = entry;
          }
        }
        if (!earliest) break;
        timers.delete(earliestId);
        current = earliest.at;
        earliest.fn();
      }
      current = target;
    },
    pendingCount: () => timers.size,
  };
}

test('shared/presence validates, normalizes, and resolves effective presence precedence', () => {
  assert.deepEqual(PRESENCE_STATUSES, ['active', 'busy', 'away']);
  assert.equal(IDLE_AFK_MS, 180_000);
  assert.equal(HIDDEN_AFK_MS, 60_000);

  assert.equal(isValidPresenceStatus('active'), true);
  assert.equal(isValidPresenceStatus('busy'), true);
  assert.equal(isValidPresenceStatus('away'), true);
  assert.equal(isValidPresenceStatus('afk'), false);
  assert.equal(isValidPresenceStatus('invisible'), false);
  assert.equal(isValidPresenceStatus(null), false);

  assert.equal(normalizePresenceStatus('busy'), 'busy');
  assert.equal(normalizePresenceStatus('invalid'), 'active');
  assert.equal(normalizePresenceStatus(undefined), 'active');

  assert.equal(resolveEffectivePresence('active', false), 'active');
  assert.equal(resolveEffectivePresence('active', true), 'afk');
  assert.equal(resolveEffectivePresence('busy', false), 'busy');
  assert.equal(resolveEffectivePresence('busy', true), 'busy');
  assert.equal(resolveEffectivePresence('away', false), 'away');
  assert.equal(resolveEffectivePresence('away', true), 'away');
});

test('AFK tracker triggers after idle threshold and clears immediately on local activity', () => {
  const clock = createFakeClock();
  const events = [];
  const tracker = createAfkTracker({
    idleMs: 180_000,
    hiddenMs: 60_000,
    onAfkChange: (value) => events.push(value),
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
    now: clock.now,
    isHidden: () => false,
  });

  tracker.start();
  clock.advance(179_999);
  assert.equal(tracker.isAfk(), false);
  assert.deepEqual(events, []);

  clock.advance(1);
  assert.equal(tracker.isAfk(), true);
  assert.deepEqual(events, [true]);

  tracker.recordActivity();
  assert.equal(tracker.isAfk(), false);
  assert.deepEqual(events, [true, false]);

  clock.advance(100_000);
  tracker.recordActivity();
  clock.advance(100_000);
  assert.equal(tracker.isAfk(), false, 'activity resets the 3-minute idle timer');

  clock.advance(80_000);
  assert.equal(tracker.isAfk(), true);
  assert.deepEqual(events, [true, false, true]);

  tracker.stop();
  assert.equal(clock.pendingCount(), 0);
  assert.equal(tracker.isAfk(), false);
});

test('AFK tracker triggers after 60s in a hidden tab and cancels if visible before threshold', () => {
  const clock = createFakeClock();
  let hidden = false;
  const events = [];
  const tracker = createAfkTracker({
    idleMs: 180_000,
    hiddenMs: 60_000,
    onAfkChange: (value) => events.push(value),
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
    now: clock.now,
    isHidden: () => hidden,
  });

  tracker.start();
  clock.advance(10_000);
  hidden = true;
  tracker.handleVisibilityChange(true);

  clock.advance(30_000);
  assert.equal(tracker.isAfk(), false);

  hidden = false;
  tracker.handleVisibilityChange(false);
  clock.advance(40_000);
  assert.equal(tracker.isAfk(), false, 'returning before 60s cancels the hidden-tab AFK timer');

  hidden = true;
  tracker.handleVisibilityChange(true);
  clock.advance(60_000);
  assert.equal(tracker.isAfk(), true);
  assert.deepEqual(events, [true]);

  hidden = false;
  tracker.handleVisibilityChange(false);
  assert.equal(tracker.isAfk(), true, 'AFK stays active until the next local interaction');

  tracker.recordActivity();
  assert.equal(tracker.isAfk(), false);
  assert.deepEqual(events, [true, false]);
});

test('index.html collapsed presence summary marks decorative icons hidden and exposes status pill and sr-only text', () => {
  const html =
    readFileSync(new URL('../index.html', import.meta.url), 'utf8') +
    readFileSync(new URL('../src/hud-shell.js', import.meta.url), 'utf8');
  const summaryMatch = html.match(
    /<details[^>]*class="plaque hud-room-switcher presence-card"[^>]*>\s*<summary id="hud-room-trigger">([\s\S]*?)<\/summary>/,
  );
  assert.ok(summaryMatch, 'collapsed .presence-card > summary should exist in index.html');
  const summaryHtml = summaryMatch[1];

  assert.match(
    summaryHtml,
    /<span id="presence-dot" class="online-dot" data-presence="active" aria-hidden="true"><\/span>/,
    '#presence-dot should have aria-hidden="true"',
  );
  assert.match(
    summaryHtml,
    /<span id="presence-status-pill" class="presence-badge" aria-hidden="true" hidden><\/span>/,
    '#presence-status-pill should use .presence-badge, aria-hidden="true", and hidden by default',
  );
  assert.match(
    summaryHtml,
    /<span id="presence-status-sr" class="sr-only">[^<]+<\/span>/,
    '#presence-status-sr should have class="sr-only"',
  );
  assert.match(
    summaryHtml,
    /<svg class="hud-room-chevron"[^>]*aria-hidden="true">/,
    '.hud-room-chevron should have aria-hidden="true"',
  );
});

test('presence summary markup separates #presence-label, #presence-hand-sr, and #presence-status-sr with whitespace', () => {
  const hudShell = readFileSync(new URL('../src/hud-shell.js', import.meta.url), 'utf8');
  const summaryMatch = hudShell.match(
    /<details[^>]*class="plaque hud-room-switcher presence-card"[^>]*>\s*<summary id="hud-room-trigger">([\s\S]*?)<\/summary>/,
  );
  assert.ok(summaryMatch, 'expected .presence-card > summary markup in src/hud-shell.js');
  const summaryHtml = summaryMatch[1];

  // Whitespace must exist between #presence-label and #presence-hand-badge so browsers never
  // concatenate them into "1 visitor1 hand raised" when the badge is unhidden.
  assert.match(
    summaryHtml,
    /<span id="presence-label">[^<]*<\/span>[\s\S]*?\s+<span id="presence-hand-badge"/,
    'expected whitespace separator before #presence-hand-badge',
  );
  assert.match(
    summaryHtml,
    /<span id="presence-hand-sr" class="sr-only"><\/span><\/span>\s+<span id="presence-status-sr"/,
    'expected whitespace separator between #presence-hand-badge and #presence-status-sr',
  );

  // Simulate AccName text concatenation with aria-hidden elements stripped and whitespace collapsed.
  const computeAccessibleText = (handBadgeVisible) => {
    let html = summaryHtml
      .replace(/<svg[^>]*aria-hidden="true"[^>]*>[\s\S]*?<\/svg>/g, '')
      .replace(/<span[^>]*aria-hidden="true"[^>]*>[\s\S]*?<\/span>/g, '');
    if (handBadgeVisible) {
      html = html.replace(
        /<span id="presence-hand-sr" class="sr-only"><\/span>/,
        '<span id="presence-hand-sr" class="sr-only">1 hand raised</span>',
      );
    } else {
      html = html.replace(/<span id="presence-hand-badge"[\s\S]*?<\/span><\/span>/, '');
    }
    return html
      .replace(/<[^>]+>/g, '')
      .replace(/\s+/g, ' ')
      .trim();
  };

  assert.equal(computeAccessibleText(false), 'Main District 1 visitor Status: Active');
  assert.equal(computeAccessibleText(true), 'Main District 1 visitor 1 hand raised Status: Active');
});

test('src/style.css defines distinct non-color shapes for busy/away/afk and hides status pill below 520px', () => {
  const css =
    readFileSync(new URL('../src/style.css', import.meta.url), 'utf8') +
    '\n' +
    readFileSync(new URL('../src/hud-shell.css', import.meta.url), 'utf8');

  assert.match(
    css,
    /\.online-dot\[data-presence="busy"\]\s*\{[^}]*border-radius:\s*2\.5px;/,
    'busy state should use a rounded-square shape',
  );
  assert.match(
    css,
    /\.online-dot\[data-presence="busy"\]::after\s*\{[^}]*content:\s*['"]['"][^}]*width:\s*6px;[^}]*height:\s*2px;/,
    'busy state should render a centered horizontal bar',
  );
  assert.match(
    css,
    /\.online-dot\[data-presence="away"\],\s*\.online-dot\[data-presence="afk"\]\s*\{[^}]*background:\s*transparent;[^}]*border:\s*2px solid #a99b8c;/,
    'away and afk states should render as a hollow ring with transparent center and solid border',
  );

  const mobileMediaMatch = css.match(/@media\s*\(max-width:\s*520px\)\s*\{([\s\S]*?)\n\}/);
  assert.ok(mobileMediaMatch, '@media (max-width: 520px) block should exist in src/style.css');
  assert.match(
    mobileMediaMatch[1],
    /#presence-status-pill\s*\{\s*display:\s*none;\s*\}/,
    '#presence-status-pill should be hidden at max-width: 520px to preserve compact reflow',
  );
});

test('syncPresenceSummary updates dot, visible pill, and sr-only status text across English and Korean', () => {
  const dot = { dataset: {}, title: '' };
  const statusPill = { dataset: {}, hidden: true, textContent: '' };
  const statusSr = { textContent: '' };

  for (const locale of ['en', 'ko']) {
    for (const effective of ['active', 'busy', 'away', 'afk']) {
      const label = t(`presence.${effective}`, null, locale);
      const badgeAria = t('presence.badgeAria', { status: label }, locale);
      syncPresenceSummary(dot, statusPill, statusSr, effective, label, badgeAria);

      assert.equal(dot.dataset.presence, effective);
      assert.equal(dot.title, label);
      assert.equal(statusSr.textContent, badgeAria);

      if (effective === 'active') {
        assert.equal(statusPill.hidden, true);
        assert.equal(statusPill.textContent, '');
        assert.equal(statusPill.dataset.presence, undefined);
      } else {
        assert.equal(statusPill.hidden, false);
        assert.equal(statusPill.dataset.presence, effective);
        assert.equal(statusPill.textContent, label);
      }
    }
  }
});

test('AFK transitions announce politely only when effective presence changes and dedupe rapid transitions', () => {
  const clock = createFakeClock();
  const politeEl = { textContent: '' };
  const frames = [];
  const announcer = createAnnouncer({
    politeEl,
    scheduleFrame(fn) {
      frames.push(fn);
      return frames.length;
    },
    cancelFrame(id) {
      frames[id - 1] = null;
    },
    now: clock.now,
  });
  const flushFrames = () => {
    for (let i = 0; i < frames.length; i += 1) {
      const fn = frames[i];
      if (fn) {
        frames[i] = null;
        fn();
      }
    }
  };

  const self = { status: 'active', afk: false };
  const announced = [];
  const tracker = createAfkTracker({
    idleMs: 180_000,
    hiddenMs: 60_000,
    onAfkChange(nextAfk) {
      const prevEffective = resolveEffectivePresence(self.status, self.afk);
      self.afk = nextAfk;
      const nextEffective = resolveEffectivePresence(self.status, self.afk);
      const label = t(`presence.${nextEffective}`, null, 'en');
      const message = t('presence.announced', { status: label }, 'en');
      if (
        nextEffective !== prevEffective &&
        announcer.announcePolite(message, { dedupeKey: PRESENCE_ANNOUNCE_DEDUPE_KEY })
      ) {
        announced.push(message);
      }
    },
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
    now: clock.now,
    isHidden: () => false,
  });

  tracker.start();

  // Active -> AFK announces politely
  clock.advance(180_000);
  flushFrames();
  assert.equal(politeEl.textContent, 'Status set to AFK');
  assert.deepEqual(announced, ['Status set to AFK']);

  // Returning from AFK + immediate manual click on Active deduplicates via PRESENCE_ANNOUNCE_DEDUPE_KEY
  tracker.recordActivity();
  const duplicateSent = announcer.announcePolite(
    t('presence.announced', { status: t('presence.active', null, 'en') }, 'en'),
    { dedupeKey: PRESENCE_ANNOUNCE_DEDUPE_KEY },
  );
  assert.equal(duplicateSent, false, 'duplicate Active announcement should be suppressed');
  flushFrames();
  assert.equal(politeEl.textContent, 'Status set to Active');
  assert.deepEqual(announced, ['Status set to AFK', 'Status set to Active']);

  // Manual Busy or Away suppresses AFK announcements because effective presence does not change
  for (const manualStatus of ['busy', 'away']) {
    self.status = manualStatus;
    self.afk = false;
    clock.advance(180_000);
    assert.equal(self.afk, true);
    tracker.recordActivity();
    assert.equal(self.afk, false);
  }
  assert.deepEqual(
    announced,
    ['Status set to AFK', 'Status set to Active'],
    'busy/away users should not receive redundant AFK live-region announcements',
  );

  tracker.stop();
  announcer.destroy();
});

test('syncPresenceBadge renders aria-hidden visual text and .sr-only status without setting aria-label on bare spans', () => {
  function createMockSpan(doc) {
    const attrs = new Map();
    const el = {
      tagName: 'SPAN',
      ownerDocument: doc,
      className: '',
      dataset: {},
      hidden: false,
      childNodes: [],
      _textContent: '',
      get textContent() {
        if (this.childNodes.length === 0) return this._textContent;
        return this.childNodes.map((child) => child.textContent).join('');
      },
      set textContent(value) {
        this._textContent = String(value ?? '');
        this.childNodes = [];
      },
      setAttribute(name, value) {
        attrs.set(name, String(value));
      },
      getAttribute(name) {
        return attrs.has(name) ? attrs.get(name) : null;
      },
      removeAttribute(name) {
        attrs.delete(name);
      },
      replaceChildren(...nodes) {
        this._textContent = '';
        this.childNodes = [...nodes];
      },
      append(...nodes) {
        this.childNodes.push(...nodes);
      },
      querySelector(selector) {
        const cls = selector.startsWith('.') ? selector.slice(1) : selector;
        return (
          this.childNodes.find((child) =>
            String(child.className || '')
              .split(/\s+/)
              .includes(cls),
          ) ?? null
        );
      },
    };
    return el;
  }

  const doc = {
    createElement() {
      return createMockSpan(doc);
    },
  };
  const badge = createMockSpan(doc);
  badge.className = 'presence-badge';
  badge.setAttribute('aria-label', 'Stale prohibited label');

  for (const locale of ['en', 'ko']) {
    let firstVisualEl = null;
    let firstSrEl = null;
    for (const effective of ['busy', 'away', 'afk']) {
      const label = t(`presence.${effective}`, null, locale);
      const badgeAria = t('presence.badgeAria', { status: label }, locale);
      syncPresenceBadge(badge, effective, label, badgeAria);

      assert.equal(badge.hidden, false);
      assert.equal(badge.dataset.presence, effective);
      assert.equal(
        badge.getAttribute('aria-label'),
        null,
        'bare .presence-badge span must never carry aria-label',
      );
      assert.equal(badge.childNodes.length, 2);

      const visualEl = badge.querySelector('.presence-badge-text');
      const srEl = badge.querySelector('.sr-only');
      assert.ok(visualEl, 'expected .presence-badge-text child span');
      assert.ok(srEl, 'expected .sr-only child span');
      assert.equal(visualEl.getAttribute('aria-hidden'), 'true');
      assert.equal(visualEl.textContent, label);
      assert.equal(srEl.textContent, badgeAria);

      if (!firstVisualEl) {
        firstVisualEl = visualEl;
        firstSrEl = srEl;
      } else {
        assert.equal(visualEl, firstVisualEl, 'should reuse visual span across updates');
        assert.equal(srEl, firstSrEl, 'should reuse .sr-only span across updates');
      }
    }

    // Active status hides badge cleanly and clears child text/nodes without setting aria-label
    syncPresenceBadge(badge, 'active', '', '');
    assert.equal(badge.hidden, true);
    assert.equal(badge.dataset.presence, undefined);
    assert.equal(badge.getAttribute('aria-label'), null);
    assert.equal(badge.textContent, '');
    assert.equal(badge.childNodes.length, 0);
  }
});

test('shared/presence normalizes custom status text, strips control chars, bounds length, and validates emojis/presets', () => {
  assert.equal(CUSTOM_STATUS_TEXT_MAX, 60);
  assert.ok(CUSTOM_STATUS_EMOJIS.includes('📅'));
  assert.ok(CUSTOM_STATUS_EMOJIS.includes('🎯'));
  assert.ok(CUSTOM_STATUS_EMOJIS.includes('☕'));
  assert.ok(CUSTOM_STATUS_PRESETS.length >= 3);

  for (const preset of CUSTOM_STATUS_PRESETS) {
    assert.equal(isValidCustomStatusEmoji(preset.emoji), true);
    assert.equal(isValidPresenceStatus(preset.status), true);
    assert.ok(t(preset.labelKey, null, 'en').length > 0);
    assert.ok(t(preset.labelKey, null, 'ko').length > 0);
  }

  assert.equal(normalizeCustomStatusText('  In a meeting  '), 'In a meeting');
  assert.equal(normalizeCustomStatusText('Hello\u0000\u0007\n\tworld\u200B!'), 'Hello world !');
  assert.equal(normalizeCustomStatusText('   \n\r\t  '), '');
  assert.equal(normalizeCustomStatusText(null), '');
  assert.equal(normalizeCustomStatusText(42), '');

  const longText = 'x'.repeat(85);
  assert.equal(normalizeCustomStatusText(longText).length, CUSTOM_STATUS_TEXT_MAX);

  // Surrogate pair right at the 60-code-unit boundary must not produce a lone high surrogate
  const boundaryEmoji = `${'a'.repeat(59)}🎉`;
  const normalizedBoundary = normalizeCustomStatusText(boundaryEmoji);
  assert.equal(normalizedBoundary, 'a'.repeat(59));

  assert.equal(isValidCustomStatusEmoji('☕'), true);
  assert.equal(isValidCustomStatusEmoji(' ☕ '), true);
  assert.equal(isValidCustomStatusEmoji('🤖'), false);
  assert.equal(isValidCustomStatusEmoji(''), false);
  assert.equal(isValidCustomStatusEmoji(null), false);

  assert.equal(normalizeCustomStatusEmoji('☕'), '☕');
  assert.equal(normalizeCustomStatusEmoji('🤖'), '');
  assert.equal(normalizeCustomStatusEmoji(123), '');

  assert.equal(formatCustomStatus('☕', 'Coffee break'), '☕ Coffee break');
  assert.equal(formatCustomStatus('☕', ''), '☕');
  assert.equal(formatCustomStatus('', 'Focusing'), 'Focusing');
  assert.equal(formatCustomStatus('🤖', '  Deep work  '), 'Deep work');
  assert.equal(formatCustomStatus('', ''), '');
});

test('hud-room-switcher renders custom status emoji selector, 60-char input, clear button, and quick presets', () => {
  const html = readFileSync(new URL('../src/hud-room-switcher.js', import.meta.url), 'utf8');
  assert.match(html, /id="custom-status-emoji"/);
  assert.match(html, /id="custom-status-input"[^>]*maxlength="60"/);
  assert.match(html, /id="custom-status-clear"/);
  assert.match(html, /id="custom-status-presets"/);
  for (const preset of CUSTOM_STATUS_PRESETS) {
    assert.match(
      html,
      new RegExp(`data-preset-id="${preset.id}"`),
      `expected preset button for ${preset.id}`,
    );
  }
});

test('applyPresenceDataset updates .avatar-custom-status on 3D avatar nameplates and clears cleanly', () => {
  const tagEl = { textContent: '', hidden: true };
  const customEl = { textContent: '', title: '', hidden: true };
  const label = {
    dataset: {},
    querySelector(selector) {
      if (selector === '.avatar-presence-tag') return tagEl;
      if (selector === '.avatar-custom-status') return customEl;
      return null;
    },
  };

  applyPresenceDataset(label, {
    status: 'busy',
    afk: false,
    statusEmoji: '📅',
    statusText: '  In a\tmeeting  ',
  });
  assert.equal(label.dataset.presence, 'busy');
  assert.equal(label.dataset.customStatus, '📅 In a meeting');
  assert.equal(tagEl.hidden, false);
  assert.equal(customEl.hidden, false);
  assert.equal(customEl.textContent, '📅 In a meeting');
  assert.equal(customEl.title, '📅 In a meeting');

  // Clearing custom status hides .avatar-custom-status and removes dataset.customStatus
  applyPresenceDataset(label, {
    status: 'active',
    afk: false,
    statusEmoji: '',
    statusText: '',
  });
  assert.equal(label.dataset.presence, 'active');
  assert.equal(label.dataset.customStatus, undefined);
  assert.equal(tagEl.hidden, true);
  assert.equal(customEl.hidden, true);
  assert.equal(customEl.textContent, '');
  assert.equal(customEl.title, '');
});

test('shared/presence normalizes statusExpiresAt, computes durations with 24h cap, and formats remaining time', () => {
  const now = 1_700_000_000_000;
  assert.equal(MAX_STATUS_AUTO_CLEAR_MS, 24 * 60 * 60 * 1000);
  assert.deepEqual(
    STATUS_AUTO_CLEAR_DURATIONS.map((entry) => entry.id),
    ['none', '30m', '1h', '4h', 'today'],
  );
  for (const duration of STATUS_AUTO_CLEAR_DURATIONS) {
    assert.ok(t(duration.labelKey, null, 'en').length > 0);
    assert.ok(t(duration.labelKey, null, 'ko').length > 0);
  }

  const presetById = new Map(CUSTOM_STATUS_PRESETS.map((p) => [p.id, p]));
  assert.equal(presetById.get('meeting')?.defaultDuration, '1h');
  assert.equal(presetById.get('focusing')?.defaultDuration, '1h');
  assert.equal(presetById.get('coffee')?.defaultDuration, '30m');
  assert.equal(presetById.get('listening')?.defaultDuration, 'none');

  // normalizeStatusExpiresAt rejects non-numbers, past/equal timestamps, and clamps >24h
  assert.equal(normalizeStatusExpiresAt(null, { now }), null);
  assert.equal(normalizeStatusExpiresAt(undefined, { now }), null);
  assert.equal(normalizeStatusExpiresAt('1700003600000', { now }), null);
  assert.equal(normalizeStatusExpiresAt(NaN, { now }), null);
  assert.equal(normalizeStatusExpiresAt(now, { now }), null);
  assert.equal(normalizeStatusExpiresAt(now - 1000, { now }), null);
  assert.equal(normalizeStatusExpiresAt(now + 1234.9, { now }), now + 1234);
  assert.equal(
    normalizeStatusExpiresAt(now + MAX_STATUS_AUTO_CLEAR_MS + 60_000, { now }),
    now + MAX_STATUS_AUTO_CLEAR_MS,
  );

  // computeStatusExpiresAt
  assert.equal(computeStatusExpiresAt('none', { now }), null);
  assert.equal(computeStatusExpiresAt('invalid', { now }), null);
  assert.equal(computeStatusExpiresAt('30m', { now }), now + 30 * 60 * 1000);
  assert.equal(computeStatusExpiresAt('1h', { now }), now + 60 * 60 * 1000);
  assert.equal(computeStatusExpiresAt('4h', { now }), now + 4 * 60 * 60 * 1000);
  const todayExpiry = computeStatusExpiresAt('today', { now });
  assert.ok(todayExpiry > now && todayExpiry <= now + MAX_STATUS_AUTO_CLEAR_MS);

  // isStatusExpired
  assert.equal(isStatusExpired(null, { now }), false);
  assert.equal(isStatusExpired(now + 1, { now }), false);
  assert.equal(isStatusExpired(now, { now }), true);
  assert.equal(isStatusExpired(now - 5000, { now }), true);

  // formatStatusRemaining
  assert.equal(formatStatusRemaining(null, { now }), '');
  assert.equal(formatStatusRemaining(now, { now }), '');
  assert.equal(formatStatusRemaining(now + 30_000, { now }), '<1m');
  assert.equal(formatStatusRemaining(now + 58 * 60 * 1000, { now }), '58m');
  assert.equal(formatStatusRemaining(now + 60 * 60 * 1000, { now }), '1h');
  assert.equal(formatStatusRemaining(now + 90 * 60 * 1000, { now }), '1h 30m');
  assert.equal(formatStatusRemaining(now + 4 * 60 * 60 * 1000, { now }), '4h');
});

test('syncPresenceSummary renders remaining countdown in pillLabel and applySinglePeerPresenceUpdate syncs statusExpiresAt', () => {
  const dot = { dataset: {}, title: '' };
  const pill = { dataset: {}, hidden: true, textContent: '' };
  const sr = { textContent: '' };
  const label = t('presence.busy', null, 'en');
  const pillLabel = `${label} · 58m`;
  const badgeAria = t('presence.badgeAriaWithRemaining', { status: label, remaining: '58m' }, 'en');
  syncPresenceSummary(dot, pill, sr, 'busy', label, badgeAria, { pillLabel });
  assert.equal(pill.hidden, false);
  assert.equal(pill.textContent, 'Busy · 58m');
  assert.equal(dot.title, 'Busy · 58m');
  assert.equal(sr.textContent, 'Status: Busy, clears in 58m');

  const futureExpiry = Date.now() + 30 * 60 * 1000;
  const self = {
    id: 'self-1',
    status: 'active',
    afk: false,
    statusText: '',
    statusEmoji: '',
    statusExpiresAt: null,
  };
  const others = new Map();
  let pickerUpdates = 0;
  const changed = applySinglePeerPresenceUpdate({
    id: 'self-1',
    status: 'busy',
    afk: false,
    statusText: 'In a meeting',
    statusEmoji: '📅',
    statusExpiresAt: futureExpiry,
    self,
    others,
    updateStatusPickerUI: () => {
      pickerUpdates += 1;
    },
  });
  assert.equal(changed, true);
  assert.equal(self.statusExpiresAt, futureExpiry);
  assert.equal(pickerUpdates, 1);

  // Reverting to active with empty custom status clears statusExpiresAt
  const reverted = applySinglePeerPresenceUpdate({
    id: 'self-1',
    status: 'active',
    afk: false,
    statusText: '',
    statusEmoji: '',
    statusExpiresAt: futureExpiry,
    self,
    others,
    updateStatusPickerUI: () => {
      pickerUpdates += 1;
    },
  });
  assert.equal(reverted, true);
  assert.equal(self.statusExpiresAt, null);
  assert.equal(pickerUpdates, 2);
});

test('hud-room-switcher renders #status-auto-clear selector with duration options and #status-expiry-hint', () => {
  const html = readFileSync(new URL('../src/hud-room-switcher.js', import.meta.url), 'utf8');
  assert.match(
    html,
    /<label\b[^>]*\bfor="status-auto-clear"[^>]*\bdata-i18n="presence\.clearAfterLabel"[^>]*>/,
    'expected explicit <label for="status-auto-clear"> bound to presence.clearAfterLabel',
  );
  const selectMatch = html.match(/<select\b[^>]*\bid="status-auto-clear"[^>]*>/);
  assert.ok(selectMatch, 'expected <select id="status-auto-clear"> in hud-room-switcher.js');
  assert.ok(
    !/\baria-label=/.test(selectMatch[0]),
    '#status-auto-clear must not declare aria-label (Technique G211)',
  );
  assert.ok(
    !/\bdata-i18n-aria-label=/.test(selectMatch[0]),
    '#status-auto-clear must not declare data-i18n-aria-label (Technique G211)',
  );
  assert.match(html, /id="status-expiry-hint"/);
  for (const duration of STATUS_AUTO_CLEAR_DURATIONS) {
    assert.match(
      html,
      new RegExp(`<option value="${duration.id}"[^>]*data-i18n="${duration.labelKey}"`),
      `expected option for ${duration.id}`,
    );
  }
});

test('resolvePresenceAutoMute handles idle AFK, hidden-tab AFK, manual Away, Coffee break, PTT, Quiet Mode, and return', () => {
  // Idle AFK with open mic on -> mute open mic with afk reason
  assert.deepEqual(
    resolvePresenceAutoMute({
      prevStatus: 'active',
      prevAfk: false,
      nextStatus: 'active',
      nextAfk: true,
      micMode: 'toggle',
      micState: 'on',
      transmitting: true,
      quietMode: false,
    }),
    { releasePtt: true, muteOpenMic: true, reason: 'afk' },
  );

  // Pending open mic capture or transmitting flag also triggers auto-mute
  assert.deepEqual(
    resolvePresenceAutoMute({
      prevStatus: 'active',
      prevAfk: false,
      nextStatus: 'active',
      nextAfk: true,
      micMode: 'toggle',
      micState: 'pending',
      transmitting: false,
      quietMode: false,
    }),
    { releasePtt: true, muteOpenMic: true, reason: 'afk' },
  );
  assert.deepEqual(
    resolvePresenceAutoMute({
      prevStatus: 'active',
      prevAfk: false,
      nextStatus: 'away',
      nextAfk: false,
      micMode: 'toggle',
      micState: 'off',
      transmitting: true,
      quietMode: false,
    }),
    { releasePtt: true, muteOpenMic: true, reason: 'away' },
  );

  // Manual Away and Coffee break preset (status: 'away') mute open mic with away reason
  const coffeePreset = CUSTOM_STATUS_PRESETS.find((preset) => preset.id === 'coffee');
  assert.equal(coffeePreset?.status, 'away');
  assert.deepEqual(
    resolvePresenceAutoMute({
      prevStatus: 'active',
      prevAfk: false,
      nextStatus: coffeePreset.status,
      nextAfk: false,
      micMode: 'toggle',
      micState: 'on',
      transmitting: true,
      quietMode: false,
    }),
    { releasePtt: true, muteOpenMic: true, reason: 'away' },
  );

  // Busy status leaves open mic untouched
  assert.deepEqual(
    resolvePresenceAutoMute({
      prevStatus: 'active',
      prevAfk: false,
      nextStatus: 'busy',
      nextAfk: false,
      micMode: 'toggle',
      micState: 'on',
      transmitting: true,
      quietMode: false,
    }),
    { releasePtt: false, muteOpenMic: false, reason: null },
  );

  // Already off mic or Quiet Mode skips open-mic mute/toast while still releasing PTT holds
  assert.deepEqual(
    resolvePresenceAutoMute({
      prevStatus: 'active',
      prevAfk: false,
      nextStatus: 'away',
      nextAfk: false,
      micMode: 'toggle',
      micState: 'off',
      transmitting: false,
      quietMode: false,
    }),
    { releasePtt: true, muteOpenMic: false, reason: null },
  );
  assert.deepEqual(
    resolvePresenceAutoMute({
      prevStatus: 'active',
      prevAfk: false,
      nextStatus: 'away',
      nextAfk: false,
      micMode: 'toggle',
      micState: 'on',
      transmitting: true,
      quietMode: true,
    }),
    { releasePtt: true, muteOpenMic: false, reason: null },
  );

  // PTT mode releases active hold on AFK/Away without triggering open-mic toast
  assert.deepEqual(
    resolvePresenceAutoMute({
      prevStatus: 'active',
      prevAfk: false,
      nextStatus: 'away',
      nextAfk: false,
      micMode: 'ptt',
      micState: 'standby',
      transmitting: false,
      quietMode: false,
    }),
    { releasePtt: true, muteOpenMic: false, reason: null },
  );

  // Returning from AFK or Away does not auto-unmute or re-trigger mute
  assert.deepEqual(
    resolvePresenceAutoMute({
      prevStatus: 'active',
      prevAfk: true,
      nextStatus: 'active',
      nextAfk: false,
      micMode: 'toggle',
      micState: 'off',
      transmitting: false,
      quietMode: false,
    }),
    { releasePtt: false, muteOpenMic: false, reason: null },
  );
  assert.deepEqual(
    resolvePresenceAutoMute({
      prevStatus: 'away',
      prevAfk: false,
      nextStatus: 'active',
      nextAfk: false,
      micMode: 'toggle',
      micState: 'off',
      transmitting: false,
      quietMode: false,
    }),
    { releasePtt: false, muteOpenMic: false, reason: null },
  );

  // End-to-end with createAfkTracker (both idle and hidden-tab AFK) keeps mic muted on return
  const clock = createFakeClock();
  let hidden = false;
  let micState = 'on';
  const status = 'active';
  let afk = false;
  const mutedReasons = [];
  const tracker = createAfkTracker({
    idleMs: IDLE_AFK_MS,
    hiddenMs: HIDDEN_AFK_MS,
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
    now: clock.now,
    isHidden: () => hidden,
    onAfkChange(nextAfk) {
      const plan = resolvePresenceAutoMute({
        prevStatus: status,
        prevAfk: afk,
        nextStatus: status,
        nextAfk,
        micMode: 'toggle',
        micState,
        transmitting: micState === 'on',
        quietMode: false,
      });
      afk = nextAfk;
      if (plan.muteOpenMic) {
        micState = 'off';
        mutedReasons.push(plan.reason);
      }
    },
  });

  tracker.start();
  clock.advance(IDLE_AFK_MS);
  assert.equal(afk, true);
  assert.equal(micState, 'off');
  assert.deepEqual(mutedReasons, ['afk']);

  // Return from idle AFK keeps mic muted
  tracker.recordActivity();
  assert.equal(afk, false);
  assert.equal(micState, 'off');

  // Re-enable mic manually, then hide tab for HIDDEN_AFK_MS
  micState = 'on';
  hidden = true;
  tracker.handleVisibilityChange(true);
  clock.advance(HIDDEN_AFK_MS);
  assert.equal(afk, true);
  assert.equal(micState, 'off');
  assert.deepEqual(mutedReasons, ['afk', 'afk']);

  // Returning to visible tab and interacting keeps mic muted
  hidden = false;
  tracker.handleVisibilityChange(false);
  tracker.recordActivity();
  assert.equal(afk, false);
  assert.equal(micState, 'off');
  tracker.stop();

  // Verify English and Korean toast copy keys exist
  for (const key of [
    'presence.autoMuteAwayTitle',
    'presence.autoMuteAwayDetail',
    'presence.clearArmedHint',
  ]) {
    assert.ok(t(key, null, 'en').length > 0, `missing en key ${key}`);
    assert.ok(t(key, null, 'ko').length > 0, `missing ko key ${key}`);
  }
});

function createMiniElement(tag = 'div', id = '') {
  const listeners = new Map();
  const attrs = new Map();
  const classes = new Set();
  const el = {
    tagName: tag.toUpperCase(),
    id,
    hidden: false,
    disabled: false,
    value: '',
    textContent: '',
    title: '',
    dataset: {},
    children: [],
    style: { setProperty() {} },
    classList: {
      add: (c) => classes.add(c),
      remove: (c) => classes.delete(c),
      toggle: (c, force) => (force ? classes.add(c) : classes.delete(c)),
      contains: (c) => classes.has(c),
    },
    setAttribute: (k, v) => attrs.set(k, String(v)),
    getAttribute: (k) => attrs.get(k) ?? null,
    removeAttribute: (k) => attrs.delete(k),
    addEventListener(type, fn) {
      const list = listeners.get(type) ?? [];
      list.push(fn);
      listeners.set(type, list);
    },
    dispatchEvent(event) {
      const ev = typeof event === 'string' ? { type: event } : event;
      ev.target ??= el;
      ev.preventDefault ??= () => {};
      ev.stopPropagation ??= () => {};
      for (const fn of listeners.get(ev.type) ?? []) {
        fn(ev);
      }
    },
    querySelector: () => null,
    querySelectorAll: () => [],
    closest: () => null,
    append(...nodes) {
      el.children.push(...nodes);
    },
    replaceChildren(...nodes) {
      el.children = [...nodes];
    },
    focus() {},
    contains: () => false,
  };
  return el;
}

test('armed auto-clear duration displays inline armed hint, activates on custom status text or emoji edits, and resets only on explicit clear or plain Active', async () => {
  const elements = new Map();
  const make = (id, tag = 'div') => {
    const el = createMiniElement(tag, id);
    elements.set(id, el);
    return el;
  };
  const hudRoomSwitcher = make('hud-room-switcher', 'details');
  hudRoomSwitcher.querySelector = () => createMiniElement('div');
  const statusPicker = make('status-picker');
  const activeBtn = createMiniElement('button');
  activeBtn.dataset.status = 'active';
  const busyBtn = createMiniElement('button');
  busyBtn.dataset.status = 'busy';
  statusPicker.querySelectorAll = () => [activeBtn, busyBtn];

  const customStatusEmoji = make('custom-status-emoji', 'select');
  const customStatusInput = make('custom-status-input', 'input');
  const customStatusClear = make('custom-status-clear', 'button');
  const statusAutoClear = make('status-auto-clear', 'select');
  const statusExpiryHint = make('status-expiry-hint', 'span');
  statusExpiryHint.hidden = true;

  const doc = {
    activeElement: null,
    createElement: (tag) => createMiniElement(tag),
    getElementById: (id) => elements.get(id) ?? null,
  };
  const prevDocument = globalThis.document;
  globalThis.document = doc;

  let duration = 'none';
  const self = {
    id: 'self-1',
    status: 'active',
    afk: false,
    statusText: '',
    statusEmoji: '',
    statusExpiresAt: null,
  };
  const sent = [];
  const politeAnnouncements = [];
  const resetKeys = [];
  const announcer = {
    announcePolite(message, options) {
      politeAnnouncements.push({ message, options });
      return true;
    },
    resetKey(key) {
      resetKeys.push(key);
    },
  };

  let controller;
  try {
    controller = createHudRoomPopoverController({
      doc,
      get: (id) => elements.get(id) ?? null,
      hudRoomSwitcher,
      hudRoomSummary: make('hud-room-trigger', 'summary'),
      hudRoomLabel: make('hud-room-label', 'span'),
      presenceSummary: make('presence-summary', 'summary'),
      mapToggle: make('map-toggle', 'button'),
      connectionPoorBadge: null,
      applyStaticLocale: () => {},
      overlayManager: { attachTrigger() {}, open() {} },
      privateZoneHud: { setVoiceRangeHintEl() {} },
      handleInviteClick: () => {},
      focusWorld: () => {},
      onDismissCustomStatusFocus: () => {},
      clearInput: () => {},
      markLocalActivity: () => {},
      sendPresenceStatus(nextStatus, nextAfk, opts = {}) {
        const nextText =
          opts.statusText !== undefined
            ? normalizeCustomStatusText(opts.statusText)
            : self.statusText;
        const nextEmoji =
          opts.statusEmoji !== undefined
            ? normalizeCustomStatusEmoji(opts.statusEmoji)
            : self.statusEmoji;
        const rawExp =
          opts.statusExpiresAt !== undefined
            ? normalizeStatusExpiresAt(opts.statusExpiresAt)
            : self.statusExpiresAt;
        const nextExp = nextStatus === 'active' && !nextText && !nextEmoji ? null : rawExp;
        self.status = nextStatus;
        self.afk = Boolean(nextAfk);
        self.statusText = nextText;
        self.statusEmoji = nextEmoji;
        self.statusExpiresAt = nextExp;
        sent.push({
          status: nextStatus,
          statusText: nextText,
          statusEmoji: nextEmoji,
          statusExpiresAt: nextExp,
        });
        controller.updateStatusPickerControls({
          status: self.status,
          statusText: self.statusText,
          statusEmoji: self.statusEmoji,
          statusExpiresAt: self.statusExpiresAt,
          remaining: formatStatusRemaining(self.statusExpiresAt),
        });
      },
      announcePresenceStatus: () => {},
      announcer,
      getSelf: () => self,
      getQuietMode: () => false,
      getStatusDuration: () => duration,
      setStatusDuration: (value) => {
        duration = value || 'none';
      },
      rosterBridge: {
        getSelf: () => self,
        getOthers: () => new Map(),
        blockedPeers: new Set(),
        getVoice: () => null,
        getWayfinding: () => null,
        getMicState: () => 'off',
        t,
        getRosterLocaleKey: () => 'en:1:1',
        presenceLabelFor: (s) => t(`presence.${s}`),
        districtOf: () => '',
        localizeRegion: (r) => r,
        areaFor: () => '',
        createVoiceIcon: () => createMiniElement('span'),
        createVoiceIconGroup: () => createMiniElement('span'),
        isPlayerRoomHost: () => false,
        isHostInCustomRoom: () => false,
        focusWorld: () => {},
        clearInput: () => {},
        announcer: createAnnouncer({ politeEl: createMiniElement('div') }),
      },
      switcherBridge: {
        doc,
        get: () => null,
        getState: () => ({
          activeRoomId: 'main',
          roomSummary: null,
          roomFetchFailed: false,
          roomSettings: {},
          localOccupancy: 1,
        }),
        formatRoomName: (id) => id,
        getActiveRoomId: () => 'main',
        getSelf: () => self,
        getOthers: () => new Map(),
        getRoomSettings: () => ({}),
        getSessionName: () => 'Tester',
        connectRoom: () => {},
        onSwitchSuccess: () => {},
        onSwitchFailed: () => {},
        syncRoomUrl: () => {},
        showToast: () => {},
        announcer: createAnnouncer({ politeEl: createMiniElement('div') }),
        t,
        getLocale: () => 'en',
        focusWorld: () => {},
        clearInput: () => {},
        overlayManager: { close() {} },
      },
    });
    assert.equal(statusAutoClear.getAttribute('aria-describedby'), null);

    // 1. Selecting 30m while Active arms the duration, links aria-describedby, and announces the armed hint (EN + KO)
    statusAutoClear.value = '30m';
    statusAutoClear.dispatchEvent('change');
    assert.equal(duration, '30m');
    assert.equal(statusAutoClear.value, '30m');
    assert.equal(self.statusExpiresAt, null);
    assert.equal(statusExpiryHint.hidden, false);
    assert.equal(statusExpiryHint.dataset.state, 'armed');
    assert.equal(statusExpiryHint.textContent, 'Starts when you set a status');
    assert.equal(statusAutoClear.getAttribute('aria-describedby'), 'status-expiry-hint');
    assert.deepEqual(politeAnnouncements, [
      {
        message: 'Starts when you set a status',
        options: { dedupeKey: 'status-auto-clear', forceRepeat: true },
      },
    ]);

    setLocale('ko');
    controller.updateStatusPickerControls({
      status: self.status,
      statusText: self.statusText,
      statusEmoji: self.statusEmoji,
      statusExpiresAt: self.statusExpiresAt,
      remaining: '',
    });
    assert.equal(statusExpiryHint.textContent, '상태를 설정하면 시작됩니다');
    assert.equal(statusAutoClear.getAttribute('aria-describedby'), 'status-expiry-hint');
    assert.equal(
      politeAnnouncements.length,
      1,
      'direct updateStatusPickerControls should not fire polite announcements',
    );
    statusAutoClear.value = '1h';
    statusAutoClear.dispatchEvent('change');
    assert.deepEqual(politeAnnouncements.at(-1), {
      message: '상태를 설정하면 시작됩니다',
      options: { dedupeKey: 'status-auto-clear', forceRepeat: true },
    });
    setLocale('en');
    statusAutoClear.value = '30m';
    statusAutoClear.dispatchEvent('change');
    assert.equal(statusExpiryHint.textContent, 'Starts when you set a status');

    // 2. Picking an emoji activates the armed 30m expiry and transitions hint to Clears in 30m
    const announcementsBeforeEmoji = politeAnnouncements.length;
    customStatusEmoji.value = '☕';
    customStatusEmoji.dispatchEvent('change');
    assert.equal(duration, '30m');
    assert.equal(statusAutoClear.value, '30m');
    assert.ok(
      typeof self.statusExpiresAt === 'number' && self.statusExpiresAt > Date.now(),
      'emoji change should activate armed statusExpiresAt',
    );
    assert.equal(statusExpiryHint.hidden, false);
    assert.equal(statusExpiryHint.dataset.state, 'active');
    assert.equal(statusExpiryHint.textContent, 'Clears in 30m');
    assert.equal(statusAutoClear.getAttribute('aria-describedby'), 'status-expiry-hint');
    assert.equal(politeAnnouncements.length, announcementsBeforeEmoji);

    // 2b. Changing auto-clear while active announces the new active countdown, while periodic ticks stay silent
    statusAutoClear.value = '1h';
    statusAutoClear.dispatchEvent('change');
    assert.equal(statusExpiryHint.hidden, false);
    assert.equal(statusExpiryHint.dataset.state, 'active');
    assert.equal(statusExpiryHint.textContent, 'Clears in 1h');
    assert.equal(statusAutoClear.getAttribute('aria-describedby'), 'status-expiry-hint');
    assert.deepEqual(politeAnnouncements.at(-1), {
      message: 'Clears in 1h',
      options: { dedupeKey: 'status-auto-clear', forceRepeat: true },
    });

    const announcementsBeforeTick = politeAnnouncements.length;
    controller.updateStatusPickerControls({
      status: self.status,
      statusText: self.statusText,
      statusEmoji: self.statusEmoji,
      statusExpiresAt: self.statusExpiresAt,
      remaining: '59m',
    });
    assert.equal(statusExpiryHint.textContent, 'Clears in 59m');
    assert.equal(statusAutoClear.getAttribute('aria-describedby'), 'status-expiry-hint');
    assert.equal(
      politeAnnouncements.length,
      announcementsBeforeTick,
      'periodic countdown ticks must not spam polite announcements',
    );

    // 2c. Selecting none hides the hint, clears aria-describedby, and resets the dedupe key without announcing
    statusAutoClear.value = 'none';
    statusAutoClear.dispatchEvent('change');
    assert.equal(duration, 'none');
    assert.equal(self.statusExpiresAt, null);
    assert.equal(statusExpiryHint.hidden, true);
    assert.equal(statusExpiryHint.textContent, '');
    assert.equal(statusAutoClear.getAttribute('aria-describedby'), null);
    assert.equal(politeAnnouncements.length, announcementsBeforeTick);
    assert.deepEqual(resetKeys, ['status-auto-clear']);

    // Re-arm 30m so step 3 tests explicit customStatusClear reset
    statusAutoClear.value = '30m';
    statusAutoClear.dispatchEvent('change');
    assert.equal(statusAutoClear.getAttribute('aria-describedby'), 'status-expiry-hint');

    // 3. Explicitly clicking customStatusClear while Active resets duration to none, hides hint, and clears aria-describedby
    customStatusClear.dispatchEvent('click');
    assert.equal(duration, 'none');
    assert.equal(statusAutoClear.value, 'none');
    assert.equal(self.statusExpiresAt, null);
    assert.equal(statusExpiryHint.hidden, true);
    assert.equal(statusExpiryHint.textContent, '');
    assert.equal(statusAutoClear.getAttribute('aria-describedby'), null);

    // 4. Arm 30m again and commit custom text via blur -> activates expiry
    statusAutoClear.value = '30m';
    statusAutoClear.dispatchEvent('change');
    assert.equal(statusExpiryHint.dataset.state, 'armed');
    assert.equal(statusAutoClear.getAttribute('aria-describedby'), 'status-expiry-hint');
    customStatusInput.value = 'Reviewing PRs';
    customStatusInput.dispatchEvent('blur');
    const blurExpiresAt = self.statusExpiresAt;
    assert.ok(blurExpiresAt > Date.now(), 'blur commit should activate armed statusExpiresAt');
    assert.equal(statusExpiryHint.dataset.state, 'active');
    assert.equal(statusExpiryHint.textContent, 'Clears in 30m');
    assert.equal(statusAutoClear.getAttribute('aria-describedby'), 'status-expiry-hint');

    // 5. Editing text again via Enter preserves the already-active expiry timestamp
    customStatusInput.value = 'Reviewing PRs quickly';
    customStatusInput.dispatchEvent({ type: 'keydown', key: 'Enter' });
    assert.equal(self.statusExpiresAt, blurExpiresAt);

    // 6. Switching back to plain Active via statusPicker resets duration to none and clears aria-describedby
    statusPicker.dispatchEvent({
      type: 'click',
      target: { closest: () => activeBtn },
    });
    assert.equal(duration, 'none');
    assert.equal(self.statusExpiresAt, null);
    assert.equal(statusExpiryHint.hidden, true);
    assert.equal(statusAutoClear.getAttribute('aria-describedby'), null);

    // 7. Arm 1h and commit via debounced input
    customStatusInput.value = '';
    customStatusEmoji.value = '';
    self.statusText = '';
    self.statusEmoji = '';
    statusAutoClear.value = '1h';
    statusAutoClear.dispatchEvent('change');
    assert.equal(statusExpiryHint.dataset.state, 'armed');
    assert.equal(statusAutoClear.getAttribute('aria-describedby'), 'status-expiry-hint');
    customStatusInput.value = 'Deep work';
    customStatusInput.dispatchEvent('input');
    await new Promise((resolve) => setTimeout(resolve, 400));
    assert.ok(
      self.statusExpiresAt > Date.now(),
      'debounced input commit should activate armed statusExpiresAt',
    );
    assert.equal(statusExpiryHint.dataset.state, 'active');
    assert.equal(statusExpiryHint.textContent, 'Clears in 1h');
    assert.equal(statusAutoClear.getAttribute('aria-describedby'), 'status-expiry-hint');
  } finally {
    controller?.clearCustomStatusDebounce();
    setLocale('en');
    globalThis.document = prevDocument;
  }
});

test('createPresenceCountdownController ticks self and remote peers on one shared timer and updates visitor rows only on label change or expiry', () => {
  const clock = createFakeClock();
  const baseNow = 1_700_000_000_000;
  const now = () => baseNow + clock.now();

  const self = {
    id: 'self-1',
    status: 'busy',
    afk: false,
    statusExpiresAt: baseNow + 180_000, // 3m
  };
  const peerA = {
    id: 'peer-a',
    status: 'busy',
    afk: false,
    statusText: '',
    statusEmoji: '',
    statusExpiresAt: baseNow + 150_000, // 2m 30s -> '3m'
  };
  const peerB = {
    id: 'peer-b',
    status: 'away',
    afk: false,
    statusText: '',
    statusEmoji: '',
    statusExpiresAt: baseNow + 70_000, // 1m 10s -> '2m'
  };
  const peerC = {
    id: 'peer-c',
    status: 'active',
    afk: false,
    statusText: '',
    statusEmoji: '',
    statusExpiresAt: null,
  };
  const others = new Map([
    [peerA.id, peerA],
    [peerB.id, peerB],
    [peerC.id, peerC],
  ]);

  const makeRow = () => ({
    item: { dataset: {} },
    dot: { dataset: {} },
    presenceBadge: { dataset: {}, hidden: true, textContent: '', removeAttribute() {} },
  });
  const rows = new Map([
    [peerA.id, makeRow()],
    [peerB.id, makeRow()],
    [peerC.id, makeRow()],
  ]);
  const presenceLabelFor = (eff) => t(`presence.${eff}`, null, 'en');

  // Initial render
  for (const [id, peer] of others) {
    updateVisitorRowPresence(rows.get(id), peer, { presenceLabelFor, t, now: now() });
  }
  assert.equal(rows.get(peerA.id).presenceBadge.textContent, 'Status: Busy, clears in 3m');
  assert.equal(rows.get(peerB.id).presenceBadge.textContent, 'Status: Away, clears in 2m');

  const peerTicks = [];
  const selfTicks = [];
  let selfExpiredCount = 0;

  const controller = createPresenceCountdownController({
    getSelf: () => self,
    getOthers: () => others,
    onSelfExpired: () => {
      selfExpiredCount += 1;
      self.status = 'active';
      self.statusExpiresAt = null;
    },
    onSelfTick: (_player, remaining) => {
      selfTicks.push(remaining);
    },
    onPeerTick: (id, peer, remaining) => {
      peerTicks.push([id, remaining]);
      updateVisitorRowPresence(rows.get(id), peer, { presenceLabelFor, t, now: now() });
    },
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
    now,
  });

  controller.schedule();
  // At most 2 timers total: 1 self expiry timer + 1 shared countdown timer (never per-peer timers)
  assert.equal(clock.pendingCount(), 2);

  // Advance 10s -> peerB drops from 2m to 1m; peerA and peerC are NOT updated
  clock.advance(10_000);
  assert.deepEqual(peerTicks, [['peer-b', '1m']]);
  assert.equal(rows.get(peerB.id).presenceBadge.textContent, 'Status: Away, clears in 1m');
  assert.equal(clock.pendingCount(), 2);

  // Advance 1ms -> peerB drops from 1m to <1m
  clock.advance(1);
  assert.deepEqual(peerTicks, [
    ['peer-b', '1m'],
    ['peer-b', '<1m'],
  ]);
  assert.equal(rows.get(peerB.id).presenceBadge.textContent, 'Status: Away, clears in <1m');

  // Advance to 30s total -> peerA drops from 3m to 2m
  clock.advance(19_999);
  assert.deepEqual(peerTicks.at(-1), ['peer-a', '2m']);
  assert.equal(rows.get(peerA.id).presenceBadge.textContent, 'Status: Busy, clears in 2m');

  // Advance to 70s total -> self ticks to 2m at 60s, and peerB expires at 70s (drops suffix)
  clock.advance(40_000);
  assert.deepEqual(selfTicks, ['2m']);
  assert.deepEqual(peerTicks.at(-1), ['peer-b', '']);
  assert.equal(rows.get(peerB.id).presenceBadge.textContent, 'Status: Away');

  // Removing peerA stops tracking it
  others.delete(peerA.id);
  controller.forgetPeer(peerA.id);
  controller.schedule();
  const peerTicksBefore = peerTicks.length;

  // Advance to 180s total -> self expires
  clock.advance(110_000);
  assert.equal(selfExpiredCount, 1);
  assert.equal(peerTicks.length, peerTicksBefore);

  controller.clear();
  assert.equal(clock.pendingCount(), 0);
});

test('resolveOfflineReconnectPresence preserves offline edits and expiries on reconnect without overriding room switches', () => {
  const now = 1_700_000_000_000;
  const futureExp = now + 30 * 60 * 1000;

  // 1. Offline status edit preserved on reconnect (isReconnect: true, isRoomSwitch: false)
  assert.deepEqual(
    resolveOfflineReconnectPresence({
      isReconnect: true,
      isRoomSwitch: false,
      presenceDirtyOffline: true,
      self: {
        status: 'busy',
        afk: false,
        statusText: 'Heads down',
        statusEmoji: '🎯',
        statusExpiresAt: futureExp,
      },
      now,
    }),
    {
      status: 'busy',
      afk: false,
      statusText: 'Heads down',
      statusEmoji: '🎯',
      statusExpiresAt: futureExp,
      expired: false,
    },
  );

  // 2. Offline local timer expiry resolves to plain Active with null statusExpiresAt
  assert.deepEqual(
    resolveOfflineReconnectPresence({
      isReconnect: true,
      isRoomSwitch: false,
      presenceDirtyOffline: true,
      self: {
        status: 'away',
        afk: false,
        statusText: 'Coffee break',
        statusEmoji: '☕',
        statusExpiresAt: now - 5_000,
      },
      now,
    }),
    {
      status: 'active',
      afk: false,
      statusText: '',
      statusEmoji: '',
      statusExpiresAt: null,
      expired: true,
    },
  );

  // 3. Room switch never overrides server-driven room-switch handling
  assert.equal(
    resolveOfflineReconnectPresence({
      isReconnect: true,
      isRoomSwitch: true,
      presenceDirtyOffline: true,
      self: { status: 'busy', statusExpiresAt: futureExp },
      now,
    }),
    null,
  );

  // 4. Clean reconnect (no offline edits) returns null so server snapshot applies
  assert.equal(
    resolveOfflineReconnectPresence({
      isReconnect: true,
      isRoomSwitch: false,
      presenceDirtyOffline: false,
      self: { status: 'busy', statusExpiresAt: futureExp },
      now,
    }),
    null,
  );

  // 5. Verify hud-session.js tracks presenceDirtyOffline and re-sends status on reconnect
  const hudSessionSrc = readFileSync(new URL('../src/hud-session.js', import.meta.url), 'utf8');
  assert.match(hudSessionSrc, /let presenceDirtyOffline = false;/);
  assert.match(
    hudSessionSrc,
    /if \(changed && socket\?\.readyState === WebSocket\.OPEN\)\s*\{\s*presenceDirtyOffline = false;[\s\S]*?\}\s*else if \(changed\)\s*\{\s*presenceDirtyOffline = true;\s*\}/,
  );
  assert.match(
    hudSessionSrc,
    /if \(preservedOfflinePresence && socket\?\.readyState === WebSocket\.OPEN\)\s*\{\s*presenceDirtyOffline = false;\s*socket\.send\(/,
  );
});

test('resolveOfflineReconnectProfile preserves offline profile edits and explicit clears on reconnect without overriding room switches', () => {
  // 1. Offline profile edit preserved on reconnect
  assert.deepEqual(
    resolveOfflineReconnectProfile({
      isReconnect: true,
      isRoomSwitch: false,
      profileDirtyOffline: true,
      self: {
        profile: {
          role: 'Frontend Engineer',
          bio: 'Building spatial audio.',
          links: [{ label: 'Portfolio', url: 'https://marisol.dev' }],
        },
      },
    }),
    {
      role: 'Frontend Engineer',
      bio: 'Building spatial audio.',
      links: [{ label: 'Portfolio', url: 'https://marisol.dev/' }],
    },
  );

  // 2. Explicit clear to empty profile returns empty profile (not null) so reconnect pushes the clear
  assert.deepEqual(
    resolveOfflineReconnectProfile({
      isReconnect: true,
      isRoomSwitch: false,
      profileDirtyOffline: true,
      self: {
        profile: { role: '', bio: '', links: [] },
      },
    }),
    { role: '', bio: '', links: [] },
  );

  // 3. Room switch never overrides room-switch handling
  assert.equal(
    resolveOfflineReconnectProfile({
      isReconnect: true,
      isRoomSwitch: true,
      profileDirtyOffline: true,
      self: { profile: { role: 'Engineer', bio: '', links: [] } },
    }),
    null,
  );

  // 4. Clean reconnect (no offline edits) returns null so server snapshot applies
  assert.equal(
    resolveOfflineReconnectProfile({
      isReconnect: true,
      isRoomSwitch: false,
      profileDirtyOffline: false,
      self: { profile: { role: 'Engineer', bio: '', links: [] } },
    }),
    null,
  );

  // 5. Verify hud-session.js tracks profileDirtyOffline and re-sends profile on reconnect
  const hudSessionSrc = readFileSync(new URL('../src/hud-session.js', import.meta.url), 'utf8');
  assert.match(hudSessionSrc, /let profileDirtyOffline = false;/);
  assert.match(hudSessionSrc, /const preservedOfflineProfile = resolveOfflineReconnectProfile\(\{/);
  assert.match(
    hudSessionSrc,
    /if \(preservedOfflineProfile && socket\?\.readyState === WebSocket\.OPEN\)\s*\{\s*profileDirtyOffline = false;[\s\S]*?type: 'profile',/,
  );
});

test('resolveAfkReturnMicPrompt and resolveJoinMicAction govern AFK return and Away join prompts', () => {
  // Returning from AFK after AFK auto-mute shows afk-return prompt
  assert.deepEqual(
    resolveAfkReturnMicPrompt({
      nextAfk: false,
      autoMutedByAfk: true,
      status: 'active',
      micState: 'off',
      quietMode: false,
      micsLocked: false,
    }),
    { showPrompt: true, clearAutoMuted: false, promptKind: 'afk-return' },
  );

  // Returning from AFK while status is still Away offers away-join prompt
  assert.deepEqual(
    resolveAfkReturnMicPrompt({
      nextAfk: false,
      autoMutedByAfk: true,
      status: 'away',
      micState: 'off',
      quietMode: false,
      micsLocked: false,
    }),
    { showPrompt: true, clearAutoMuted: false, promptKind: 'away-join' },
  );

  // Going AFK (nextAfk: true) or not autoMutedByAfk does not prompt
  assert.deepEqual(
    resolveAfkReturnMicPrompt({
      nextAfk: true,
      autoMutedByAfk: true,
      status: 'active',
      micState: 'off',
    }),
    { showPrompt: false, clearAutoMuted: false, promptKind: null },
  );
  assert.deepEqual(
    resolveAfkReturnMicPrompt({
      nextAfk: false,
      autoMutedByAfk: false,
      status: 'active',
      micState: 'off',
    }),
    { showPrompt: false, clearAutoMuted: false, promptKind: null },
  );

  // Quiet Mode, locked mics, or already unmuted mic clears autoMutedByAfk without prompting
  for (const overrides of [
    { quietMode: true },
    { micsLocked: true },
    { micState: 'on' },
    { micState: 'pending' },
  ]) {
    assert.deepEqual(
      resolveAfkReturnMicPrompt({
        nextAfk: false,
        autoMutedByAfk: true,
        status: 'active',
        micState: 'off',
        quietMode: false,
        micsLocked: false,
        ...overrides,
      }),
      { showPrompt: false, clearAutoMuted: true, promptKind: null },
    );
  }

  // Fresh arrival with saved Away status and !savedJoinMuted keeps mic off and prompts Away join
  assert.deepEqual(
    resolveJoinMicAction({
      savedJoinMuted: false,
      status: 'away',
      quietMode: false,
      micsLocked: false,
    }),
    { action: 'prompt-away' },
  );

  // Fresh arrival with saved Away status in Quiet Mode or locked mics stays silent
  assert.deepEqual(
    resolveJoinMicAction({
      savedJoinMuted: false,
      status: 'away',
      quietMode: true,
      micsLocked: false,
    }),
    { action: 'none' },
  );
  assert.deepEqual(
    resolveJoinMicAction({
      savedJoinMuted: false,
      status: 'away',
      quietMode: false,
      micsLocked: true,
    }),
    { action: 'none' },
  );

  // Fresh arrival with savedJoinMuted: true does nothing regardless of status
  assert.deepEqual(resolveJoinMicAction({ savedJoinMuted: true, status: 'away' }), {
    action: 'none',
  });
  assert.deepEqual(resolveJoinMicAction({ savedJoinMuted: true, status: 'active' }), {
    action: 'none',
  });

  // Fresh arrival as Active or Busy with !savedJoinMuted unmutes
  assert.deepEqual(resolveJoinMicAction({ savedJoinMuted: false, status: 'active' }), {
    action: 'unmute',
  });
  assert.deepEqual(resolveJoinMicAction({ savedJoinMuted: false, status: 'busy' }), {
    action: 'unmute',
  });
});

test('AFK return and Away join interactive toasts persist, deduplicate in place, localize in EN/KO, and wire hud-session.js guards', () => {
  // Verify localized strings exist in both EN and KO
  for (const key of [
    'presence.afkReturnMicTitle',
    'presence.afkReturnMicDetail',
    'presence.afkReturnUnmuteAction',
    'presence.afkReturnUnmuteAria',
    'presence.awayJoinMicTitle',
    'presence.awayJoinMicDetail',
    'presence.awayJoinUnmuteAction',
    'presence.awayJoinUnmuteAria',
  ]) {
    assert.ok(t(key, null, 'en').length > 0, `missing en key ${key}`);
    assert.ok(t(key, null, 'ko').length > 0, `missing ko key ${key}`);
  }

  // Exercise persistent interactive toast lifecycle with createToastController
  const statusToast = createMiniElement('div', 'event-toast');
  statusToast.hidden = true;
  const interactiveToast = createMiniElement('div', 'interactive-toast');
  interactiveToast.hidden = true;
  const doc = {
    activeElement: null,
    createElement: (tag) => createMiniElement(tag),
    createTextNode: (text) => ({ nodeType: 3, textContent: String(text ?? '') }),
  };
  const clock = createFakeClock();
  const announcer = createAnnouncer({ politeEl: createMiniElement('div') });
  const toasts = createHudToastController({
    statusToast,
    interactiveToast,
    doc,
    t,
    announcer,
    segmentText: (text) => [{ text: String(text ?? '') }],
    buildLangNodes: (segments) => segments.map((s) => doc.createTextNode(s.text)),
    createVoiceIcon: (iconId, className) => {
      const span = createMiniElement('span');
      span.className = className;
      span.dataset.icon = iconId;
      return span;
    },
    setTimeoutFn: clock.setTimer,
    clearTimeoutFn: clock.clearTimer,
  });

  let unmuteClicks = 0;
  let dismissClicks = 0;
  toasts.showToast(
    t('presence.afkReturnMicTitle', null, 'en'),
    t('presence.afkReturnMicDetail', null, 'en'),
    {
      iconId: 'icon-mic-muted',
      actionLabel: t('presence.afkReturnUnmuteAction', null, 'en'),
      actionAriaLabel: t('presence.afkReturnUnmuteAria', null, 'en'),
      onAction: () => {
        unmuteClicks += 1;
      },
      onDismiss: () => {
        dismissClicks += 1;
      },
      key: PRESENCE_MIC_PROMPT_TOAST_KEY,
      scope: 'session',
    },
  );

  // Must persist past the 4800ms status toast timeout and survive room-scoped dismissals
  clock.advance(60_000);
  assert.equal(interactiveToast.hidden, false);
  assert.equal(toasts.hasActiveInteractive(), true);
  toasts.dismissByScope('room');
  assert.equal(toasts.hasActiveInteractive(), true);

  // Repeated AFK/Away prompt updates in place instead of stacking in the queue
  toasts.showToast(
    t('presence.awayJoinMicTitle', null, 'en'),
    t('presence.awayJoinMicDetail', null, 'en'),
    {
      iconId: 'icon-mic-muted',
      actionLabel: t('presence.awayJoinUnmuteAction', null, 'en'),
      actionAriaLabel: t('presence.awayJoinUnmuteAria', null, 'en'),
      onAction: () => {
        unmuteClicks += 1;
      },
      onDismiss: () => {
        dismissClicks += 1;
      },
      key: PRESENCE_MIC_PROMPT_TOAST_KEY,
      scope: 'session',
    },
  );
  assert.equal(toasts.getQueueLength(), 0);
  assert.equal(toasts.hasActiveInteractive(), true);

  // Manual unmute dismisses the prompt by key
  assert.equal(toasts.dismissByKey(PRESENCE_MIC_PROMPT_TOAST_KEY, { restoreFocus: false }), true);
  assert.equal(toasts.hasActiveInteractive(), false);
  assert.equal(interactiveToast.hidden, true);
  assert.equal(unmuteClicks, 0);
  assert.equal(dismissClicks, 0);

  // Verify hud-session.js wires autoMutedByAfk, AFK return toast, Away join guard, and mic_rejected
  const hudSessionSrc = readFileSync(new URL('../src/hud-session.js', import.meta.url), 'utf8');
  assert.match(hudSessionSrc, /let autoMutedByAfk = false;/);
  assert.match(hudSessionSrc, /autoMutedByAfk = true;/);
  assert.match(hudSessionSrc, /resolveAfkReturnMicPrompt\(\{/);
  assert.match(hudSessionSrc, /resolveJoinMicAction\(\{/);
  assert.match(hudSessionSrc, /key: PRESENCE_MIC_PROMPT_TOAST_KEY/);
  assert.match(hudSessionSrc, /case 'mic_rejected':/);
});

test('server rejects mic: true when peer is AFK or Away, broadcasts mic: false, sends mic_rejected, and allows unmute once active', async (t) => {
  const srv = await startRoomServer(t, {
    maxConnectionsPerIp: 32,
    maxPlayersPerIp: 32,
    joinRateBurst: 64,
    joinRateIntervalMs: 500,
  });

  const speaker = connectRoomClient(t, srv.origin, { roomId: 'afk-mic-guard' });
  const listener = connectRoomClient(t, srv.origin, { roomId: 'afk-mic-guard' });
  t.after(() => speaker.close(true));
  t.after(() => listener.close(true));

  await speaker.ready();
  speaker.send({ type: 'join', name: 'SpeakerMateo' });
  const speakerWelcome = await speaker.nextPacket((p) => p.type === 'welcome');
  const speakerId = speakerWelcome.self.id;

  await listener.ready();
  listener.send({ type: 'join', name: 'ListenerElena' });
  await listener.nextPacket((p) => p.type === 'welcome');

  // 1. Peer sets status to Away, then sends mic: true (simulating out-of-sync Away join)
  speaker.send({ type: 'status', status: 'away', afk: false });
  await listener.nextPacket(
    (p) => p.type === 'status' && p.id === speakerId && p.status === 'away',
  );

  speaker.send({ type: 'mic', enabled: true });
  const [awayVoiceSpeaker, awayVoiceListener, awayRejected] = await Promise.all([
    speaker.nextPacket((p) => p.type === 'voice' && p.id === speakerId && p.mic === false),
    listener.nextPacket((p) => p.type === 'voice' && p.id === speakerId && p.mic === false),
    speaker.nextPacket((p) => p.type === 'mic_rejected' && p.reason === 'away'),
  ]);
  assert.equal(awayVoiceSpeaker.speaking, false);
  assert.equal(awayVoiceListener.speaking, false);
  assert.equal(awayRejected.reason, 'away');

  // Binary voice frames sent while Away are still dropped
  const audioFrame = Buffer.alloc(VOICE_SAMPLES, 0x2a);
  speaker.sendBinary(audioFrame);
  await assert.rejects(() => listener.nextBinary(250), /Timed out waiting for binary/);

  // 2. Peer switches to Active + AFK, then sends mic: true
  speaker.send({ type: 'status', status: 'active', afk: true });
  await listener.nextPacket(
    (p) => p.type === 'status' && p.id === speakerId && p.status === 'active' && p.afk === true,
  );

  speaker.send({ type: 'mic', enabled: true });
  const [afkVoiceSpeaker, afkVoiceListener, afkRejected] = await Promise.all([
    speaker.nextPacket((p) => p.type === 'voice' && p.id === speakerId && p.mic === false),
    listener.nextPacket((p) => p.type === 'voice' && p.id === speakerId && p.mic === false),
    speaker.nextPacket((p) => p.type === 'mic_rejected' && p.reason === 'afk'),
  ]);
  assert.equal(afkVoiceSpeaker.speaking, false);
  assert.equal(afkVoiceListener.speaking, false);
  assert.equal(afkRejected.reason, 'afk');

  // 3. Peer returns Active (afk: false), now mic: true succeeds and voice relays
  speaker.send({ type: 'status', status: 'active', afk: false });
  await listener.nextPacket(
    (p) => p.type === 'status' && p.id === speakerId && p.status === 'active' && p.afk === false,
  );

  speaker.send({ type: 'mic', enabled: true });
  const activeVoice = await listener.nextPacket(
    (p) => p.type === 'voice' && p.id === speakerId && p.mic === true,
  );
  assert.equal(activeVoice.mic, true);

  speaker.sendBinary(audioFrame);
  const relayed = await listener.nextBinary(1000);
  assert.ok(relayed.length > VOICE_SAMPLES);
});

test('ensureActiveBeforeUnmute records local activity before unmuting the microphone', async () => {
  const { readFileSync } = await import('node:fs');
  const source = readFileSync(new URL('../src/hud-session.js', import.meta.url), 'utf8');
  const fnMatch = source.match(/function ensureActiveBeforeUnmute\(\)\s*\{([\s\S]*?)\n\s*\}/);
  assert.ok(fnMatch, 'expected ensureActiveBeforeUnmute() definition in src/hud-session.js');
  assert.match(
    fnMatch[1],
    /\bmarkLocalActivity\s*\(\s*\)/,
    'ensureActiveBeforeUnmute() should call markLocalActivity() so unmute clicks reset AFK state and idle timer',
  );
});

test('Away-join unmute aria-label satisfies WCAG 2.5.3 Label in Name in EN and KO, and clearPresenceMicPrompt restores focus only when focused inside #interactive-toast', async () => {
  const { restoreFocusBeforeHide } = await import('../src/focus.js');
  const { createSimpleMockElement } = await import('./helpers/simple-mock-dom.js');

  for (const locale of ['en', 'ko']) {
    const visible = t('presence.awayJoinUnmuteAction', null, locale);
    const aria = t('presence.awayJoinUnmuteAria', null, locale);
    assert.ok(
      aria.toLowerCase().includes(visible.toLowerCase()),
      `${locale} presence.awayJoinUnmuteAria ("${aria}") must contain visible label ("${visible}") (WCAG 2.5.3)`,
    );
  }

  // Verify clearPresenceMicPrompt in src/hud-session.js does not pass { restoreFocus: false }
  const hudSessionSrc = readFileSync(new URL('../src/hud-session.js', import.meta.url), 'utf8');
  const clearFnMatch = hudSessionSrc.match(
    /function clearPresenceMicPrompt\(\)\s*\{([\s\S]*?)\n {2}\}/,
  );
  assert.ok(clearFnMatch, 'expected clearPresenceMicPrompt() in src/hud-session.js');
  assert.match(clearFnMatch[1], /dismissToastByKey\(PRESENCE_MIC_PROMPT_TOAST_KEY\)/);
  assert.doesNotMatch(clearFnMatch[1], /restoreFocus:\s*false/);

  // Exercise focus restoration behavior on programmatic dismissByKey
  const makeFocusable = (tag, id = '') => {
    const el = createSimpleMockElement(tag);
    el.id = id;
    el.isConnected = true;
    el.disabled = false;
    el.inert = false;
    el.focus = () => {
      doc.activeElement = el;
    };
    return el;
  };
  const statusToast = makeFocusable('div', 'event-toast');
  statusToast.hidden = true;
  const interactiveToast = makeFocusable('div', 'interactive-toast');
  interactiveToast.hidden = true;
  const micBtn = makeFocusable('button', 'mic-btn');
  const otherBtn = makeFocusable('button', 'other-btn');
  const worldCanvas = makeFocusable('canvas', 'world');
  const doc = {
    body: { tagName: 'BODY' },
    documentElement: { tagName: 'HTML' },
    activeElement: micBtn,
    createElement: (tag) => makeFocusable(tag),
    createTextNode: (text) => ({ nodeType: 3, textContent: String(text ?? '') }),
    contains: (node) =>
      [statusToast, interactiveToast, micBtn, otherBtn, worldCanvas].some((root) =>
        root.contains(node),
      ),
  };

  const toasts = createHudToastController({
    statusToast,
    interactiveToast,
    doc,
    t,
    announcer: createAnnouncer({ politeEl: createMiniElement('div') }),
    segmentText: (text) => [{ text: String(text ?? '') }],
    buildLangNodes: (segments) => segments.map((s) => s.text),
    createVoiceIcon: () => createSimpleMockElement('span'),
    restoreFocusBeforeHide,
    isTrackableToastReturnFocus: (el) => el === micBtn || el === otherBtn,
    focusWorld: () => worldCanvas.focus(),
  });

  // 1. When focus is inside #interactive-toast, programmatic dismissByKey restores focus to prior trigger
  micBtn.focus();
  toasts.showToast(
    t('presence.awayJoinMicTitle', null, 'en'),
    t('presence.awayJoinMicDetail', null, 'en'),
    {
      actionLabel: t('presence.awayJoinUnmuteAction', null, 'en'),
      actionAriaLabel: t('presence.awayJoinUnmuteAria', null, 'en'),
      onAction: () => {},
      key: PRESENCE_MIC_PROMPT_TOAST_KEY,
      scope: 'session',
    },
  );
  const actionBtn = interactiveToast.querySelector('.event-toast-action');
  assert.ok(actionBtn);
  actionBtn.focus();
  assert.equal(doc.activeElement, actionBtn);

  assert.equal(toasts.dismissByKey(PRESENCE_MIC_PROMPT_TOAST_KEY), true);
  assert.equal(
    doc.activeElement,
    micBtn,
    'clearing presence mic prompt while focused must restore focus to prior trigger',
  );

  // 2. When focus is outside #interactive-toast, programmatic dismissByKey does NOT steal focus
  otherBtn.focus();
  toasts.showToast(
    t('presence.awayJoinMicTitle', null, 'en'),
    t('presence.awayJoinMicDetail', null, 'en'),
    {
      actionLabel: t('presence.awayJoinUnmuteAction', null, 'en'),
      actionAriaLabel: t('presence.awayJoinUnmuteAria', null, 'en'),
      onAction: () => {},
      key: PRESENCE_MIC_PROMPT_TOAST_KEY,
      scope: 'session',
    },
  );
  assert.equal(doc.activeElement, otherBtn);
  assert.equal(toasts.dismissByKey(PRESENCE_MIC_PROMPT_TOAST_KEY), true);
  assert.equal(
    doc.activeElement,
    otherBtn,
    'clearing presence mic prompt while focus is elsewhere must not steal focus',
  );
});
