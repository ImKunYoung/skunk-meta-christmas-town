import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import {
  CHAT_CHANNEL_BUFFER_LIMIT,
  CHAT_CHANNEL_TABS,
  createChatChannelStore,
  createChatTabsController,
  formatUnreadBadgeCount,
  resolveMessageChannel,
} from '../src/chat-channels.js';
import { populateChatLine } from '../src/chat-format.js';
import { createChatLogLiveRegionController } from '../src/hud-session.js';
import { MESSAGES } from '../src/i18n.js';

const hudShellJs = fs.readFileSync(new URL('../src/hud-shell.js', import.meta.url), 'utf8');
const hudShellCss = fs.readFileSync(new URL('../src/hud-shell.css', import.meta.url), 'utf8');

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
    classList: createMockClassList(['chat-tab']),
    setAttribute(name, value) {
      attrs.set(name, String(value));
    },
    getAttribute(name) {
      return attrs.get(name) ?? null;
    },
    removeAttribute(name) {
      attrs.delete(name);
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

function createFakeDom() {
  class FakeNode {
    constructor(nodeType, tagName = null) {
      this.nodeType = nodeType;
      this.tagName = tagName;
      this.children = [];
      this.parentNode = null;
      this.dataset = {};
      this.className = '';
      this.attributes = {};
      this.listeners = {};
      this.style = {
        props: {},
        setProperty(name, value) {
          this.props[name] = value;
        },
      };
      this.classList = {
        add: (...cls) => {
          const set = new Set(this.className.split(/\s+/).filter(Boolean));
          for (const c of cls) set.add(c);
          this.className = [...set].join(' ');
        },
      };
      this.textContent = '';
    }
    set innerHTML(_val) {
      throw new Error('innerHTML must never be used');
    }
    setAttribute(name, value) {
      this.attributes[name] = String(value);
    }
    addEventListener(type, fn) {
      this.listeners[type] = fn;
    }
    remove() {
      if (!this.parentNode) return;
      const idx = this.parentNode.children.indexOf(this);
      if (idx !== -1) this.parentNode.children.splice(idx, 1);
      this.parentNode = null;
    }
    replaceChildren(...items) {
      for (const child of this.children) child.parentNode = null;
      this.children = [];
      this.append(...items);
    }
    append(...items) {
      for (const item of items) {
        if (item.parentNode) item.remove();
        item.parentNode = this;
        this.children.push(item);
      }
    }
  }
  return {
    createDocumentFragment: () => new FakeNode(11, '#fragment'),
    createElement: (tag) => new FakeNode(1, tag.toLowerCase()),
    createTextNode: (value) => {
      const node = new FakeNode(3, '#text');
      node.text = String(value);
      return node;
    },
  };
}

test('resolveMessageChannel classifies DM, nearby, and room messages', () => {
  assert.equal(resolveMessageChannel({ dm: true, scope: 'room' }), 'dm');
  assert.equal(resolveMessageChannel({ dm: true, scope: 'nearby' }), 'dm');
  assert.equal(resolveMessageChannel({ dm: false, scope: 'nearby' }), 'nearby');
  assert.equal(resolveMessageChannel({ dm: false, scope: 'room' }), 'room');
  assert.equal(resolveMessageChannel({}), 'room');
});

test('createChatChannelStore isolates 80-item buffers so 90 room messages never evict DMs or nearby lines', () => {
  assert.equal(CHAT_CHANNEL_BUFFER_LIMIT, 80);
  assert.deepEqual(CHAT_CHANNEL_TABS, ['all', 'room', 'nearby', 'dm']);

  const store = createChatChannelStore();
  store.addMessage(
    { id: 'peer-2', name: 'Elena', text: 'Secret DM', timestamp: 1000, dm: true },
    { isRemoteLive: true, chatOpen: true },
  );
  store.addMessage(
    { id: 'peer-3', name: 'Mateo', text: 'Nearby hello', timestamp: 1001, scope: 'nearby' },
    { isRemoteLive: true, chatOpen: true },
  );

  for (let i = 1; i <= 90; i += 1) {
    store.addMessage(
      { id: 'peer-4', name: 'Sofia', text: `Room msg ${i}`, timestamp: 2000 + i, scope: 'room' },
      { isRemoteLive: true, chatOpen: true },
    );
  }

  assert.deepEqual(store.getBufferCounts(), { room: 80, nearby: 1, dm: 1 });
  const dmMessages = store.getMessages('dm');
  assert.equal(dmMessages.length, 1);
  assert.equal(dmMessages[0].text, 'Secret DM');

  const nearbyMessages = store.getMessages('nearby');
  assert.equal(nearbyMessages.length, 1);
  assert.equal(nearbyMessages[0].text, 'Nearby hello');

  const roomMessages = store.getMessages('room');
  assert.equal(roomMessages.length, 80);
  assert.equal(roomMessages[0].text, 'Room msg 11');
  assert.equal(roomMessages[79].text, 'Room msg 90');

  // All tab merges chronologically with DM and Nearby still intact
  const allMessages = store.getMessages('all');
  assert.equal(allMessages.length, 82);
  assert.equal(allMessages[0].text, 'Secret DM');
  assert.equal(allMessages[1].text, 'Nearby hello');
  assert.equal(allMessages[2].text, 'Room msg 11');
});

test('createChatChannelStore tracks per-tab unread counts when chat is collapsed or on another tab', () => {
  const store = createChatChannelStore();

  // Switch to Room tab while chat is open
  store.setActiveTab('room', { chatOpen: true });

  // Live room message while viewing Room tab -> visible, no unread increment
  const r1 = store.addMessage(
    { id: 'p1', text: 'In room', timestamp: 10, scope: 'room' },
    { isRemoteLive: true, chatOpen: true },
  );
  assert.equal(r1.isVisibleInActiveTab, true);
  assert.equal(r1.unreadIncremented, false);
  assert.deepEqual(store.getUnreadCounts(), { room: 0, nearby: 0, dm: 0 });

  // Live DM while viewing Room tab -> not visible, increments DM unread only
  const d1 = store.addMessage(
    { id: 'p2', text: 'Private ping', timestamp: 20, dm: true },
    { isRemoteLive: true, chatOpen: true },
  );
  assert.equal(d1.isVisibleInActiveTab, false);
  assert.equal(d1.unreadIncremented, true);
  assert.deepEqual(store.getUnreadCounts(), { room: 0, nearby: 0, dm: 1 });
  assert.equal(store.getTotalUnread(), 1);

  // Live nearby message while viewing Room tab -> increments Nearby unread only
  const n1 = store.addMessage(
    { id: 'p3', text: 'Over here', timestamp: 30, scope: 'nearby' },
    { isRemoteLive: true, chatOpen: true },
  );
  assert.equal(n1.isVisibleInActiveTab, false);
  assert.equal(n1.unreadIncremented, true);
  assert.deepEqual(store.getUnreadCounts(), { room: 0, nearby: 1, dm: 1 });
  assert.equal(store.getTotalUnread(), 2);

  // Live room message while chat is collapsed -> increments Room unread
  const r2 = store.addMessage(
    { id: 'p1', text: 'Collapsed room msg', timestamp: 40, scope: 'room' },
    { isRemoteLive: true, chatOpen: false },
  );
  assert.equal(r2.unreadIncremented, true);
  assert.deepEqual(store.getUnreadCounts(), { room: 1, nearby: 1, dm: 1 });
  assert.equal(store.getTotalUnread(), 3);

  // Self message never increments unread even when collapsed
  const selfDm = store.addMessage(
    { id: 'self', text: 'My DM', timestamp: 50, dm: true, to: 'p2' },
    { isRemoteLive: false, chatOpen: false },
  );
  assert.equal(selfDm.unreadIncremented, false);
  assert.equal(store.getTotalUnread(), 3);

  // Opening DMs tab clears DM unread and updates combined total
  store.setActiveTab('dm', { chatOpen: true });
  assert.deepEqual(store.getUnreadCounts(), { room: 1, nearby: 1, dm: 0 });
  assert.equal(store.getTotalUnread(), 2);

  // Switching to All clears all channel unread counts
  store.setActiveTab('all', { chatOpen: true });
  assert.deepEqual(store.getUnreadCounts(), { room: 0, nearby: 0, dm: 0 });
  assert.equal(store.getTotalUnread(), 0);
});

test('formatUnreadBadgeCount caps counts above 9 at 9+', () => {
  assert.equal(formatUnreadBadgeCount(0), '0');
  assert.equal(formatUnreadBadgeCount(1), '1');
  assert.equal(formatUnreadBadgeCount(9), '9');
  assert.equal(formatUnreadBadgeCount(10), '9+');
  assert.equal(formatUnreadBadgeCount(42), '9+');
});

test('createChatTabsController supports click, ArrowLeft/ArrowRight/Home/End navigation, and per-tab badge syncing', () => {
  const allBtn = createMockTabButton('chat-tab-all');
  const roomBtn = createMockTabButton('chat-tab-room');
  const nearbyBtn = createMockTabButton('chat-tab-nearby');
  const dmBtn = createMockTabButton('chat-tab-dm');

  const roomBadge = { textContent: '0', hidden: true };
  const nearbyBadge = { textContent: '0', hidden: true };
  const dmBadge = { textContent: '0', hidden: true };
  const panelAttrs = new Map();
  const panel = {
    setAttribute(name, value) {
      panelAttrs.set(name, String(value));
    },
    getAttribute(name) {
      return panelAttrs.get(name) ?? null;
    },
  };
  const selectedLog = [];

  const controller = createChatTabsController({
    initialTab: 'all',
    panel,
    tabs: [
      { id: 'all', button: allBtn, badge: null },
      { id: 'room', button: roomBtn, badge: roomBadge },
      { id: 'nearby', button: nearbyBtn, badge: nearbyBadge },
      { id: 'dm', button: dmBtn, badge: dmBadge },
    ],
    onSelect: (tab, meta) => selectedLog.push({ tab, ...meta }),
  });

  assert.equal(controller.getActiveTab(), 'all');
  assert.equal(panel.getAttribute('aria-labelledby'), 'chat-tab-all');
  assert.equal(allBtn.getAttribute('aria-selected'), 'true');
  assert.equal(allBtn.tabIndex, 0);
  assert.equal(roomBtn.getAttribute('aria-selected'), 'false');
  assert.equal(roomBtn.tabIndex, -1);

  // ArrowRight moves All -> Room with focus
  let prevented = false;
  let stopped = false;
  allBtn.dispatch('keydown', {
    key: 'ArrowRight',
    preventDefault: () => {
      prevented = true;
    },
    stopPropagation: () => {
      stopped = true;
    },
  });
  assert.equal(prevented, true);
  assert.equal(stopped, true);
  assert.equal(controller.getActiveTab(), 'room');
  assert.equal(panel.getAttribute('aria-labelledby'), 'chat-tab-room');
  assert.equal(roomBtn.focused, true);
  assert.equal(roomBtn.getAttribute('aria-selected'), 'true');
  assert.equal(roomBtn.tabIndex, 0);
  assert.equal(selectedLog.at(-1).tab, 'room');
  assert.equal(selectedLog.at(-1).viaKeyboard, true);

  // End jumps to DMs; ArrowRight wraps DMs -> All; ArrowLeft wraps All -> DMs; Home jumps to All
  roomBtn.dispatch('keydown', { key: 'End', preventDefault: () => {}, stopPropagation: () => {} });
  assert.equal(controller.getActiveTab(), 'dm');
  assert.equal(panel.getAttribute('aria-labelledby'), 'chat-tab-dm');
  assert.equal(dmBtn.focused, true);

  dmBtn.dispatch('keydown', {
    key: 'ArrowRight',
    preventDefault: () => {},
    stopPropagation: () => {},
  });
  assert.equal(controller.getActiveTab(), 'all');
  assert.equal(panel.getAttribute('aria-labelledby'), 'chat-tab-all');

  allBtn.dispatch('keydown', {
    key: 'ArrowLeft',
    preventDefault: () => {},
    stopPropagation: () => {},
  });
  assert.equal(controller.getActiveTab(), 'dm');
  assert.equal(panel.getAttribute('aria-labelledby'), 'chat-tab-dm');

  dmBtn.dispatch('keydown', { key: 'Home', preventDefault: () => {}, stopPropagation: () => {} });
  assert.equal(controller.getActiveTab(), 'all');
  assert.equal(panel.getAttribute('aria-labelledby'), 'chat-tab-all');

  // Click updates aria-labelledby to the clicked tab button ID
  nearbyBtn.dispatch('click', { detail: 1 });
  assert.equal(controller.getActiveTab(), 'nearby');
  assert.equal(panel.getAttribute('aria-labelledby'), 'chat-tab-nearby');

  // Badge syncing shows counts on inactive tabs and hides on active tab; programmatic setActiveTab keeps aria-labelledby synced
  controller.setActiveTab('room', { notify: false });
  assert.equal(panel.getAttribute('aria-labelledby'), 'chat-tab-room');
  controller.syncBadges(
    { room: 3, nearby: 2, dm: 12 },
    {
      getTabLabel: (id) => ({ all: 'All', room: 'Room', nearby: 'Nearby', dm: 'DMs' })[id],
      formatUnreadAria: (tab, count) => `${tab}, ${count} unread`,
    },
  );
  assert.equal(roomBadge.hidden, true, 'Active Room tab must not show unread badge');
  assert.equal(roomBtn.getAttribute('aria-label'), null);
  assert.equal(nearbyBadge.hidden, false);
  assert.equal(nearbyBadge.textContent, '2');
  assert.equal(nearbyBtn.getAttribute('aria-label'), 'Nearby, 2 unread');
  assert.equal(dmBadge.hidden, false);
  assert.equal(dmBadge.textContent, '9+');
  assert.equal(dmBtn.getAttribute('aria-label'), 'DMs, 12 unread');

  // Destroy cleans up listeners
  controller.destroy();
  allBtn.dispatch('click');
  assert.equal(controller.getActiveTab(), 'room');
});

test('populateChatLine carries full audience metadata including `to` on outgoing DMs without innerHTML', () => {
  const doc = createFakeDom();
  const line = doc.createElement('li');
  populateChatLine(
    line,
    {
      id: 'self-1',
      name: 'Alex',
      color: '#ff9900',
      text: 'Private note',
      timestamp: 1_700_000_000_000,
      dm: true,
      to: 'peer-2',
      toName: 'Elena',
    },
    {
      selfId: 'self-1',
      selfName: 'Alex',
      others: new Map(),
      blockedPeers: new Set(),
      t: (key, vars = {}) => (key === 'chat.dmBadgeTo' ? `DM → ${vars.name}` : key),
      formatChatTime: () => '1:00 PM',
      doc,
    },
  );

  assert.equal(line.dataset.dm, 'true');
  assert.equal(line.dataset.to, 'peer-2');
  assert.equal(line.dataset.channel, 'dm');
});

test('createChatLogLiveRegionController pauses aria-live during bulk renders, cancels stale frames on rapid switches, and restores immediately before live appends', () => {
  const attrs = new Map([['aria-live', 'polite']]);
  const chatLogEl = {
    setAttribute(name, value) {
      attrs.set(name, String(value));
    },
    getAttribute(name) {
      return attrs.get(name) ?? null;
    },
    removeAttribute(name) {
      attrs.delete(name);
    },
  };

  let nextFrameId = 1;
  const scheduled = new Map();
  const cancelled = [];
  const controller = createChatLogLiveRegionController(chatLogEl, {
    scheduleFrame(fn) {
      const id = nextFrameId++;
      scheduled.set(id, fn);
      return id;
    },
    cancelFrame(id) {
      cancelled.push(id);
      scheduled.delete(id);
    },
  });

  // 1. Bulk update sets aria-live="off" and aria-busy="true" during mutation, then restores on frame
  let attrsDuringMutate = null;
  controller.runSilentUpdate(() => {
    attrsDuringMutate = {
      live: chatLogEl.getAttribute('aria-live'),
      busy: chatLogEl.getAttribute('aria-busy'),
    };
  });
  assert.deepEqual(attrsDuringMutate, { live: 'off', busy: 'true' });
  assert.equal(chatLogEl.getAttribute('aria-live'), 'off');
  assert.equal(chatLogEl.getAttribute('aria-busy'), 'true');
  assert.equal(scheduled.size, 1);

  const [firstId, firstFn] = [...scheduled.entries()][0];
  scheduled.delete(firstId);
  firstFn();
  assert.equal(chatLogEl.getAttribute('aria-live'), 'polite');
  assert.equal(chatLogEl.getAttribute('aria-busy'), null);

  // 2. Rapid switches cancel the pending restore frame so #chat-log stays muted until switching stops
  controller.runSilentUpdate(() => {});
  const rapidFirstId = [...scheduled.keys()][0];
  controller.runSilentUpdate(() => {});
  assert.deepEqual(cancelled, [rapidFirstId]);
  assert.equal(scheduled.size, 1);
  assert.equal(chatLogEl.getAttribute('aria-live'), 'off');
  assert.equal(chatLogEl.getAttribute('aria-busy'), 'true');

  // 3. restoreNow() cancels any pending frame and restores aria-live="polite" immediately before a live append
  const rapidSecondId = [...scheduled.keys()][0];
  controller.restoreNow();
  assert.deepEqual(cancelled, [rapidFirstId, rapidSecondId]);
  assert.equal(scheduled.size, 0);
  assert.equal(chatLogEl.getAttribute('aria-live'), 'polite');
  assert.equal(chatLogEl.getAttribute('aria-busy'), null);

  // 4. Exceptions inside mutate still schedule restoration, and destroy() cancels pending timers cleanly
  assert.throws(() => {
    controller.runSilentUpdate(() => {
      throw new Error('render failure');
    });
  }, /render failure/);
  assert.equal(scheduled.size, 1);
  const errorFrameId = [...scheduled.keys()][0];
  controller.destroy();
  assert.equal(cancelled.at(-1), errorFrameId);
  assert.equal(scheduled.size, 0);
  assert.equal(chatLogEl.getAttribute('aria-live'), 'polite');
  assert.equal(chatLogEl.getAttribute('aria-busy'), null);
});

test('Plaza chat markup, CSS constraints, and EN/KO i18n keys satisfy channel tab requirements', () => {
  // Tablist sits inside #chat-body above .chat-log-wrap tabpanel
  const chatBodyMatch = hudShellJs.match(
    /<div id="chat-body">([\s\S]*?)<div id="chat-tabpanel" class="chat-log-wrap" role="tabpanel" aria-labelledby="chat-tab-all">/,
  );
  assert.ok(
    chatBodyMatch,
    'Expected #chat-body followed by #chat-tabpanel.chat-log-wrap[role="tabpanel"][aria-labelledby="chat-tab-all"] in src/hud-shell.js',
  );
  assert.match(chatBodyMatch[1], /id="chat-tabs"[^>]*role="tablist"/);
  for (const [id, tab] of [
    ['chat-tab-all', 'all'],
    ['chat-tab-room', 'room'],
    ['chat-tab-nearby', 'nearby'],
    ['chat-tab-dm', 'dm'],
  ]) {
    assert.match(
      chatBodyMatch[1],
      new RegExp(
        `<button[^>]*id="${id}"[^>]*role="tab"[^>]*aria-controls="chat-tabpanel"[^>]*data-chat-tab="${tab}"`,
      ),
      `Expected tab button #${id} with aria-controls="chat-tabpanel"`,
    );
  }
  assert.match(hudShellJs, /id="chat-dm-prompt"[^>]*data-i18n="chat\.dmPrompt"/);

  // Desktop .chat width preserved
  assert.match(hudShellCss, /\.chat\s*\{[^}]*width:\s*min\(302px,\s*30vw\)/);

  // Coarse pointer and <= 420px mobile touch target height >= --touch-min
  const coarseBlock = hudShellCss.match(/@media \(pointer: coarse\)\s*\{([\s\S]*?)\n\}/);
  assert.ok(coarseBlock, 'Expected @media (pointer: coarse) block in src/hud-shell.css');
  assert.match(coarseBlock[1], /\.chat-tab\s*\{[^}]*min-height:\s*var\(--touch-min\)/);

  const narrowCoarseBlock = hudShellCss.match(
    /@media \(pointer: coarse\) and \(max-width: 420px\)\s*\{([\s\S]*?)\n\}/,
  );
  assert.ok(narrowCoarseBlock, 'Expected narrow coarse <= 420px block in src/hud-shell.css');
  assert.match(
    narrowCoarseBlock[1],
    /#hud\[data-chat-open="true"\]\s+\.chat-tab\s*\{[^}]*min-height:\s*var\(--touch-min\)/,
  );

  // EN and KO i18n parity
  for (const key of [
    'chat.tabsAria',
    'chat.tabAll',
    'chat.tabRoom',
    'chat.tabNearby',
    'chat.tabDm',
    'chat.tabUnreadAria',
    'chat.tabSwitchedAnnounce',
    'chat.emptyRoom',
    'chat.emptyNearby',
    'chat.emptyDm',
    'chat.dmPrompt',
    'chat.dmSelectPlaceholder',
  ]) {
    assert.ok(MESSAGES.en[key], `Missing EN message for ${key}`);
    assert.ok(MESSAGES.ko[key], `Missing KO message for ${key}`);
    assert.ok(/[가-힣]/.test(MESSAGES.ko[key]), `Expected Hangul in KO message for ${key}`);
  }
});
