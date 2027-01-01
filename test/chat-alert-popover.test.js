import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import { createChatAlertPopoverController } from '../src/chat-alert-popover.js';
import { createChatChannelStore } from '../src/chat-channels.js';
import { createHudOverlayManager } from '../src/hud-controls.js';
import { createChatMuteUiController } from '../src/hud-deferred-ui.js';
import { MESSAGES, t } from '../src/i18n.js';

function createMockElement({ id = '', dataset = {}, classes = [] } = {}) {
  const attrs = new Map();
  const listeners = new Map();
  const classSet = new Set(classes);
  let focused = false;
  return {
    id,
    dataset: { ...dataset },
    hidden: false,
    disabled: false,
    textContent: '',
    style: {},
    classList: {
      toggle(name, force) {
        if (force === undefined) {
          if (classSet.has(name)) classSet.delete(name);
          else classSet.add(name);
        } else if (force) {
          classSet.add(name);
        } else {
          classSet.delete(name);
        }
      },
      contains(name) {
        return classSet.has(name);
      },
    },
    setAttribute(k, v) {
      attrs.set(k, String(v));
    },
    getAttribute(k) {
      return attrs.has(k) ? attrs.get(k) : null;
    },
    addEventListener(type, fn) {
      const list = listeners.get(type) ?? [];
      list.push(fn);
      listeners.set(type, list);
    },
    removeEventListener(type, fn) {
      const list = listeners.get(type);
      if (!list) return;
      const idx = list.indexOf(fn);
      if (idx !== -1) list.splice(idx, 1);
    },
    dispatchClick(target) {
      for (const fn of listeners.get('click') ?? []) {
        fn({
          target,
          stopPropagation() {},
        });
      }
    },
    closest(selector) {
      if (selector === '[data-alert-action]' && this.dataset.alertAction) return this;
      if (selector === '[data-alert-switch]' && this.dataset.alertSwitch) return this;
      return null;
    },
    focus() {
      focused = true;
    },
    wasFocused() {
      return focused;
    },
  };
}

function createMockPopover() {
  const root = createMockElement({ id: 'chat-alert-popover' });
  root.hidden = true;
  const badge = createMockElement({ id: 'chat-alert-popover-badge' });
  const title = createMockElement();
  const allSwitch = createMockElement({
    id: 'chat-alert-switch-all',
    dataset: { alertSwitch: 'all' },
  });
  const allLabel = createMockElement();
  const mutedDmsRow = createMockElement({ id: 'chat-alert-muted-dms' });
  mutedDmsRow.hidden = true;
  const mutedDmsCount = createMockElement({ id: 'chat-alert-muted-dms-count' });
  const unmuteDmsBtn = createMockElement({
    id: 'chat-alert-unmute-dms',
    dataset: { alertAction: 'unmute-dms' },
  });
  const channels = new Map();
  for (const id of ['room', 'nearby', 'dm']) {
    channels.set(id, {
      row: createMockElement(),
      label: createMockElement(),
      icon: createMockElement(),
      note: id === 'dm' ? null : createMockElement(),
      toggle: createMockElement({
        id: `chat-alert-switch-${id}`,
        dataset: { alertSwitch: id },
      }),
    });
  }

  root.querySelector = (selector) => {
    if (selector === '#chat-alert-popover-badge') return badge;
    if (selector === '.chat-alert-popover-title') return title;
    if (selector === '[data-alert-switch="all"]') return allSwitch;
    if (selector === '[data-alert-row="all"] .chat-alert-row-label') return allLabel;
    if (selector === '#chat-alert-muted-dms') return mutedDmsRow;
    if (selector === '#chat-alert-muted-dms-count') return mutedDmsCount;
    if (selector === '#chat-alert-unmute-dms') return unmuteDmsBtn;
    for (const [id, ch] of channels) {
      if (selector === `[data-alert-row="${id}"]`) return ch.row;
      if (selector === `[data-alert-row="${id}"] .chat-alert-row-label`) return ch.label;
      if (selector === `[data-alert-row="${id}"] .chat-alert-row-muted-icon`) return ch.icon;
      if (selector === `[data-alert-row="${id}"] .chat-alert-row-note`) return ch.note;
      if (selector === `[data-alert-switch="${id}"]`) return ch.toggle;
    }
    return null;
  };

  return {
    root,
    badge,
    allSwitch,
    mutedDmsRow,
    mutedDmsCount,
    unmuteDmsBtn,
    channels,
  };
}

test('chat-alert-popover renders localized muted DMs footer and Unmute all clears mutedDmPartners', () => {
  for (const locale of ['en', 'ko']) {
    assert.ok(MESSAGES[locale]['chat.alertMutedDmsCount']);
    assert.ok(MESSAGES[locale]['chat.alertUnmuteAllDms']);
    assert.ok(MESSAGES[locale]['chat.alertUnmuteAllDmsAnnounce']);

    const store = createChatChannelStore();
    const dom = createMockPopover();
    let clearCalls = 0;

    const ctrl = createChatAlertPopoverController({
      popover: dom.root,
      t: (key, vars) => t(key, vars, locale),
      getState: () => ({ enabled: true, ...store.getMuteState() }),
      onToggleGlobal: () => {},
      onToggleChannel: () => {},
      onClearMutedDms: () => {
        clearCalls += 1;
        store.clearMutedDmPartners();
      },
    });

    // Initially hidden when no DM partners are muted
    assert.equal(dom.mutedDmsRow.hidden, true);
    assert.equal(dom.badge.hidden, true);

    // Muting a DM partner reveals Partial mute badge and Muted DMs (1) footer
    store.setDmPartnerMuted('peer-elena', true);
    ctrl.sync();
    assert.equal(dom.badge.hidden, false);
    assert.equal(dom.badge.dataset.state, 'partial');
    assert.equal(dom.mutedDmsRow.hidden, false);
    assert.equal(dom.mutedDmsCount.textContent, t('chat.alertMutedDmsCount', { count: 1 }, locale));
    assert.equal(dom.unmuteDmsBtn.textContent, t('chat.alertUnmuteAllDms', null, locale));

    // Clicking Unmute all invokes callback, hides footer and Partial mute badge, and focuses All switch
    dom.root.dispatchClick(dom.unmuteDmsBtn);
    assert.equal(clearCalls, 1);
    assert.deepEqual(store.getMuteState().dmPartners, []);
    assert.equal(dom.mutedDmsRow.hidden, true);
    assert.equal(dom.badge.hidden, true);
    assert.equal(dom.allSwitch.wasFocused(), true);

    ctrl.destroy();
  }
});

test('createChatMuteUiController.clearMutedDmPartners resets bell state and announces politely', () => {
  const store = createChatChannelStore();
  const button = createMockElement({ id: 'chat-alert-toggle' });
  const announcements = [];
  let uiSyncs = 0;

  const ctrl = createChatMuteUiController({
    chatAlertToggle: button,
    chatChannels: store,
    announcer: {
      announcePolite: (msg) => announcements.push(msg),
    },
    t: (key, vars) => t(key, vars, 'en'),
    getChatTabLabel: (id) => id,
    getChatAlertsEnabled: () => true,
    setChatAlertsEnabled: () => {},
    persistMutes: () => {},
    onSyncUi: () => {
      uiSyncs += 1;
    },
  });

  ctrl.setDmPartnerMuted('peer-1', true, { name: 'Elena', announce: false });
  assert.equal(button.dataset.state, 'partial');

  const res = ctrl.clearMutedDmPartners({ announce: true });
  assert.equal(res.changed, true);
  assert.equal(res.clearedCount, 1);
  assert.equal(button.dataset.state, 'on');
  assert.ok(uiSyncs >= 2);
  assert.deepEqual(announcements, [t('chat.alertUnmuteAllDmsAnnounce', null, 'en')]);
});

test('overlayManager mutually dismisses chat-alert-popover and chat-recipient-popover in both directions', () => {
  const manager = createHudOverlayManager({ doc: null });
  let alertOpen = false;
  let recipientOpen = false;

  manager.register('chat-alert-popover', {
    isOpen: () => alertOpen,
    open: () => {
      alertOpen = true;
    },
    close: () => {
      alertOpen = false;
    },
  });

  manager.register('chat-recipient-popover', {
    isOpen: () => recipientOpen,
    open: () => {
      recipientOpen = true;
    },
    close: () => {
      recipientOpen = false;
    },
  });

  manager.open('chat-recipient-popover');
  assert.equal(recipientOpen, true);
  assert.equal(alertOpen, false);

  manager.open('chat-alert-popover');
  assert.equal(alertOpen, true);
  assert.equal(recipientOpen, false);

  manager.open('chat-recipient-popover');
  assert.equal(recipientOpen, true);
  assert.equal(alertOpen, false);
});

test('hud-session.js and chat-alert-popover.css wire session-only DM mutes, overlay registration, muted DM gating, and mobile clamping', () => {
  const hudSrc = fs.readFileSync(new URL('../src/hud-session.js', import.meta.url), 'utf8');
  const cssSrc = fs.readFileSync(new URL('../src/chat-alert-popover.css', import.meta.url), 'utf8');

  // Legacy dmPartners cleanup on load
  assert.match(hudSrc, /rawSavedChatMutes\?\.includes\('dmPartners'\)/);
  // Recipient picker registered in overlayManager
  assert.match(hudSrc, /overlayManager\.register\('chat-recipient-popover'/);
  assert.match(hudSrc, /overlayManager\.toggle\('chat-recipient-popover'/);
  // Peer disconnect prunes muted 1:1 DM partner
  assert.match(hudSrc, /if \(chatChannels\.isDmPartnerMuted\(packet\.id\)\)/);
  // Muted DM polite announcement & chime gating
  assert.match(hudSrc, /const allowMutedSelfMention = !isDmChannel && selfMention;/);
  assert.match(hudSrc, /\(!isMessageMuted \|\| allowMutedSelfMention\)/);

  // Viewport clamping & 44x44px touch targets on narrow mobile
  assert.match(cssSrc, /max-width:\s*calc\(100vw - 16px\)/);
  assert.match(cssSrc, /@media \(max-width: 640px\)/);
  assert.match(cssSrc, /@media \(max-width: 640px\), \(pointer: coarse\)/);
  assert.match(cssSrc, /\.chat-alert-unmute-dms\s*\{[\s\S]*min-width:\s*var\(--touch-min\)/);
});
