import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import {
  CHAT_CHANNEL_BUFFER_LIMIT,
  CHAT_CHANNEL_TABS,
  createChatChannelStore,
  createChatTabsController,
  formatUnreadBadgeCount,
  parseSavedChatChannelMutes,
  resolveChatDraftKey,
  resolveDmPartner,
  resolveMessageChannel,
  serializeChatChannelMutes,
} from '../src/chat-channels.js';
import { populateChatLine } from '../src/chat-format.js';
import { renderChatDmThreadChips } from '../src/hud-deferred-ui.js';
import { createChatLogLiveRegionController } from '../src/hud-session.js';
import { MESSAGES } from '../src/i18n.js';
import { createChatFakeDom } from './helpers/chat-fake-dom.js';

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
  const doc = createChatFakeDom();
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
    'chat.searchPlaceholder',
    'chat.searchAria',
    'chat.searchClearAria',
    'chat.searchNoMatches',
    'chat.searchResultsSingular',
    'chat.searchResultsPlural',
    'chat.searchClearedSingular',
    'chat.searchClearedPlural',
    'chat.dmThreadsAria',
    'chat.dmThreadAll',
    'chat.dmThreadUnreadAria',
    'chat.dmThreadSelectedAnnounce',
    'chat.dmThreadAllAnnounce',
  ]) {
    assert.ok(MESSAGES.en[key], `Missing EN message for ${key}`);
    assert.ok(MESSAGES.ko[key], `Missing KO message for ${key}`);
    assert.ok(/[가-힣]/.test(MESSAGES.ko[key]), `Expected Hangul in KO message for ${key}`);
  }

  // Search input and DM threads chip strip sit between #chat-tabs and #chat-tabpanel
  assert.match(chatBodyMatch[1], /class="search-field chat-search"/);
  assert.match(
    chatBodyMatch[1],
    /id="chat-search"[^>]*data-i18n-placeholder="chat\.searchPlaceholder"/,
  );
  assert.match(
    chatBodyMatch[1],
    /id="chat-search-clear"[^>]*data-i18n-aria-label="chat\.searchClearAria"/,
  );
  assert.match(
    chatBodyMatch[1],
    /id="chat-dm-threads"[^>]*role="group"[^>]*data-i18n-aria-label="chat\.dmThreadsAria"[^>]*hidden/,
  );

  // CSS rules for chat search and DM chips including touch targets
  assert.match(hudShellCss, /\.chat-search\s*\{/);
  assert.match(hudShellCss, /\.chat-dm-threads\s*\{[^}]*overflow-x:\s*auto/);
  assert.match(hudShellCss, /\.chat-dm-chip\[aria-pressed="true"\]\s*\{/);
  assert.match(coarseBlock[1], /\.chat-dm-chip\s*\{[^}]*min-height:\s*var\(--touch-min\)/);
  assert.match(
    narrowCoarseBlock[1],
    /#hud\[data-chat-open="true"\]\s+\.chat-dm-chip\s*\{[^}]*min-height:\s*var\(--touch-min\)/,
  );
});

test('resolveDmPartner extracts remote participant for incoming and outgoing DMs', () => {
  assert.equal(
    resolveDmPartner({ id: 'p1', name: 'Elena', text: 'Hi', dm: false }, 'self-1'),
    null,
  );

  assert.deepEqual(
    resolveDmPartner(
      { id: 'p1', name: 'Elena', color: '#ff8800', text: 'Hi', dm: true, to: 'self-1' },
      'self-1',
    ),
    { id: 'p1', name: 'Elena', hasName: true, color: '#ff8800' },
  );

  assert.deepEqual(
    resolveDmPartner(
      {
        id: 'self-1',
        name: 'Alex',
        color: '#00aaff',
        text: 'Hey Elena',
        dm: true,
        to: 'p1',
        toName: 'Elena',
      },
      'self-1',
    ),
    { id: 'p1', name: 'Elena', hasName: true, color: '' },
  );

  assert.deepEqual(
    resolveDmPartner(
      { id: 'self-1', name: 'Alex', text: 'No toName', dm: true, to: 'p2' },
      'self-1',
    ),
    { id: 'p2', name: 'p2', hasName: false, color: '' },
  );
});

test('createChatChannelStore filters messages by keyword across tabs and fields (text, name, toName)', () => {
  const store = createChatChannelStore();
  store.addMessage(
    { id: 'p1', name: 'Elena', text: 'Meet by the fountain', timestamp: 100, scope: 'room' },
    { isRemoteLive: true, chatOpen: true, selfId: 'self-1' },
  );
  store.addMessage(
    { id: 'p2', name: 'Mateo', text: 'Hot cocoa here!', timestamp: 200, scope: 'nearby' },
    { isRemoteLive: true, chatOpen: true, selfId: 'self-1' },
  );
  store.addMessage(
    {
      id: 'self-1',
      name: 'Alex',
      to: 'p3',
      toName: 'Sofia',
      text: 'See you at the plaza',
      timestamp: 300,
      dm: true,
    },
    { isRemoteLive: false, chatOpen: true, selfId: 'self-1' },
  );

  assert.equal(store.getMessages('all', { query: '  FOUNTAIN  ' }).length, 1);
  assert.equal(store.getMessages('all', { query: 'fountain' })[0].id, 'p1');

  // Matches sender name
  assert.equal(store.getMessages('nearby', { query: 'mateo' }).length, 1);
  assert.equal(store.getMessages('room', { query: 'mateo' }).length, 0);

  // Matches DM recipient toName
  const dmByToName = store.getMessages('dm', { query: 'sofia', selfId: 'self-1' });
  assert.equal(dmByToName.length, 1);
  assert.equal(dmByToName[0].to, 'p3');

  // Blank query returns full tab messages
  assert.equal(store.getMessages('all', { query: '   ' }).length, 3);
});

test('createChatChannelStore groups DM partners by recency, tracks per-partner unreads, and clears selectively', () => {
  const store = createChatChannelStore();
  store.setActiveTab('room', { chatOpen: true });

  // Incoming DM from Elena (p1) at t=100
  const d1 = store.addMessage(
    { id: 'p1', name: 'Elena', color: '#f90', text: 'First ping', timestamp: 100, dm: true },
    { isRemoteLive: true, chatOpen: true, selfId: 'self-1' },
  );
  assert.equal(d1.partnerId, 'p1');
  assert.equal(d1.unreadIncremented, true);

  // Incoming DM from Mateo (p2) at t=200
  store.addMessage(
    { id: 'p2', name: 'Mateo', color: '#0cf', text: 'Second ping', timestamp: 200, dm: true },
    { isRemoteLive: true, chatOpen: true, selfId: 'self-1' },
  );

  // Second DM from Elena (p1) at t=300 moves Elena ahead of Mateo
  store.addMessage(
    { id: 'p1', name: 'Elena', color: '#f90', text: 'Latest from Elena', timestamp: 300, dm: true },
    { isRemoteLive: true, chatOpen: true, selfId: 'self-1' },
  );

  // Outgoing DM to Mateo (p2) at t=400 moves Mateo to the top without adding unread
  store.addMessage(
    {
      id: 'self-1',
      name: 'Alex',
      to: 'p2',
      toName: 'Mateo',
      text: 'Reply to Mateo',
      timestamp: 400,
      dm: true,
    },
    { isRemoteLive: false, chatOpen: true, selfId: 'self-1' },
  );

  assert.deepEqual(store.getUnreadCounts(), { room: 0, nearby: 0, dm: 3 });

  const partners = store.getDmPartners('self-1');
  assert.deepEqual(
    partners.map((p) => ({
      id: p.id,
      name: p.name,
      unreadCount: p.unreadCount,
      messageCount: p.messageCount,
    })),
    [
      { id: 'p2', name: 'Mateo', unreadCount: 1, messageCount: 2 },
      { id: 'p1', name: 'Elena', unreadCount: 2, messageCount: 2 },
    ],
  );

  // Selecting Elena on DM tab clears only Elena's unread count and filters DM log to Elena
  store.setActiveDmPartner('p1', { chatOpen: false });
  store.setActiveTab('dm', { chatOpen: true });
  assert.equal(store.getActiveDmPartnerId(), 'p1');
  assert.deepEqual(store.getUnreadCounts(), { room: 0, nearby: 0, dm: 1 });
  assert.deepEqual(
    store.getMessages('dm', { selfId: 'self-1' }).map((m) => m.text),
    ['First ping', 'Latest from Elena'],
  );

  // Combined partner + keyword filter
  assert.deepEqual(
    store.getMessages('dm', { query: 'latest', selfId: 'self-1' }).map((m) => m.text),
    ['Latest from Elena'],
  );

  // Live DM from Mateo while viewing Elena's chip is not visible and increments Mateo's unread only
  const d4 = store.addMessage(
    { id: 'p2', name: 'Mateo', text: 'Are you there?', timestamp: 500, dm: true },
    { isRemoteLive: true, chatOpen: true, selfId: 'self-1' },
  );
  assert.equal(d4.isVisibleInActiveTab, false);
  assert.equal(d4.unreadIncremented, true);
  assert.equal(store.getUnreadCounts().dm, 2);
  assert.equal(store.getDmPartners('self-1').find((p) => p.id === 'p2').unreadCount, 2);
  assert.equal(store.getDmPartners('self-1').find((p) => p.id === 'p1').unreadCount, 0);

  // Live DM from Elena while viewing Elena's chip is visible and does not increment unread
  const d5 = store.addMessage(
    { id: 'p1', name: 'Elena', text: 'Here now', timestamp: 600, dm: true },
    { isRemoteLive: true, chatOpen: true, selfId: 'self-1' },
  );
  assert.equal(d5.isVisibleInActiveTab, true);
  assert.equal(d5.unreadIncremented, false);
  assert.equal(store.getUnreadCounts().dm, 2);

  // Switching to All DMs (null) clears remaining DM unread counts
  store.setActiveDmPartner(null, { chatOpen: true });
  assert.equal(store.getActiveDmPartnerId(), null);
  assert.equal(store.getUnreadCounts().dm, 0);
  assert.equal(store.getMessages('dm', { selfId: 'self-1' }).length, 6);

  // clearAllUnread and reset clear partner state and per-partner unreads
  store.setActiveTab('room', { chatOpen: true });
  store.addMessage(
    { id: 'p1', name: 'Elena', text: 'Ping again', timestamp: 700, dm: true },
    { isRemoteLive: true, chatOpen: true, selfId: 'self-1' },
  );
  store.setActiveDmPartner('p1', { chatOpen: false });
  assert.equal(store.getUnreadCounts().dm, 1);
  store.clearAllUnread();
  assert.equal(store.getUnreadCounts().dm, 0);
  assert.equal(store.getDmPartners('self-1').find((p) => p.id === 'p1').unreadCount, 0);

  store.reset();
  assert.equal(store.getActiveDmPartnerId(), null);
  assert.deepEqual(store.getDmPartners('self-1'), []);
  assert.deepEqual(store.getUnreadCounts(), { room: 0, nearby: 0, dm: 0 });
});

test('parseSavedChatChannelMutes and serializeChatChannelMutes persist only channel mutes and drop legacy dmPartners', () => {
  assert.deepEqual(parseSavedChatChannelMutes(null), {
    room: false,
    nearby: false,
    dm: false,
  });
  assert.deepEqual(parseSavedChatChannelMutes('{not-valid-json'), {
    room: false,
    nearby: false,
    dm: false,
  });
  assert.deepEqual(parseSavedChatChannelMutes('123'), {
    room: false,
    nearby: false,
    dm: false,
  });

  const serialized = serializeChatChannelMutes({
    room: true,
    nearby: false,
    dm: true,
    dmPartners: ['p1', 'p2', 'p1', '', 42],
  });
  assert.deepEqual(JSON.parse(serialized), {
    room: true,
    nearby: false,
    dm: true,
  });
  assert.deepEqual(parseSavedChatChannelMutes(serialized), {
    room: true,
    nearby: false,
    dm: true,
  });
});

test('createChatChannelStore drops legacy dmPartners on load, tracks session DM mutes, supports clearMutedDmPartners, and clears on reset', () => {
  const store = createChatChannelStore({
    initialMutes: JSON.stringify({ room: true, nearby: false, dm: false, dmPartners: ['p-stale'] }),
  });

  assert.equal(store.isChannelMuted('room'), true);
  assert.equal(store.isChannelMuted('nearby'), false);
  assert.equal(store.isDmPartnerMuted('p-stale'), false);
  assert.deepEqual(store.getMuteState().dmPartners, []);

  // Mute an active DM partner in session memory
  store.setDmPartnerMuted('p-elena', true);
  assert.equal(store.isDmPartnerMuted('p-elena'), true);
  assert.equal(store.isDmPartnerMuted('p-mateo'), false);
  assert.equal(store.hasAnyMuted(), true);

  assert.equal(store.isMessageMuted({ channel: 'room' }), true);
  assert.equal(store.isMessageMuted({ channel: 'nearby' }), false);
  assert.equal(store.isMessageMuted({ channel: 'dm', partnerId: 'p-elena' }), true);
  assert.equal(store.isMessageMuted({ channel: 'dm', partnerId: 'p-mateo' }), false);

  // Collapsed chat receives messages across room (muted), nearby (unmuted), elena DM (muted), mateo DM (unmuted)
  store.addMessage(
    { id: 'p1', name: 'Sofia', text: 'Room chatter', timestamp: 10, scope: 'room' },
    { isRemoteLive: true, chatOpen: false, selfId: 'self-1' },
  );
  store.addMessage(
    { id: 'p2', name: 'Diego', text: 'Nearby hi', timestamp: 20, scope: 'nearby' },
    { isRemoteLive: true, chatOpen: false, selfId: 'self-1' },
  );
  store.addMessage(
    { id: 'p-elena', name: 'Elena', text: 'Muted DM', timestamp: 30, dm: true },
    { isRemoteLive: true, chatOpen: false, selfId: 'self-1' },
  );
  store.addMessage(
    { id: 'p-mateo', name: 'Mateo', text: 'Unmuted DM', timestamp: 40, dm: true },
    { isRemoteLive: true, chatOpen: false, selfId: 'self-1' },
  );

  // Raw unread total includes all 4, while unmuted total only counts Nearby (1) + Mateo DM (1) = 2
  assert.equal(store.getTotalUnread(), 4);
  assert.equal(store.getUnmutedUnreadTotal(), 2);

  // getDmPartners reflects muted flags
  const partners = store.getDmPartners('self-1');
  assert.equal(partners.find((p) => p.id === 'p-elena').muted, true);
  assert.equal(partners.find((p) => p.id === 'p-mateo').muted, false);

  // Muting the whole DM channel silences Mateo's DM too and drops unmuted total to 1 (Nearby only)
  store.setChannelMuted('dm', true);
  assert.equal(store.isMessageMuted({ channel: 'dm', partnerId: 'p-mateo' }), true);
  assert.equal(store.getUnmutedUnreadTotal(), 1);
  assert.equal(store.getDmPartners('self-1').find((p) => p.id === 'p-mateo').muted, true);

  // Unmuting Room and DM restores unmuted unread count (except muted partner Elena)
  store.setChannelMuted('room', false);
  store.setChannelMuted('dm', false);
  assert.equal(store.getUnmutedUnreadTotal(), 3);

  // Unmuting Elena restores all 4 and clears hasAnyMuted()
  store.setDmPartnerMuted('p-elena', false);
  assert.equal(store.getUnmutedUnreadTotal(), 4);
  assert.equal(store.hasAnyMuted(), false);

  // clearMutedDmPartners clears all session DM mutes at once
  store.setDmPartnerMuted('p-elena', true);
  store.setDmPartnerMuted('p-mateo', true);
  assert.deepEqual(store.getMuteState().dmPartners, ['p-elena', 'p-mateo']);
  const cleared = store.clearMutedDmPartners();
  assert.equal(cleared.changed, true);
  assert.equal(cleared.clearedCount, 2);
  assert.deepEqual(store.getMuteState().dmPartners, []);
  assert.equal(store.hasAnyMuted(), false);
  assert.equal(store.clearMutedDmPartners().changed, false);

  // reset() clears ephemeral mutedDmPartners while preserving durable channel mutes
  store.setChannelMuted('nearby', true);
  store.setDmPartnerMuted('p-elena', true);
  store.reset();
  assert.deepEqual(store.getMuteState().dmPartners, []);
  assert.equal(store.isChannelMuted('nearby'), true);
});

test('createChatTabsController dims muted tab badges and updates localized muted aria labels', () => {
  const allBtn = createMockTabButton('chat-tab-all');
  const roomBtn = createMockTabButton('chat-tab-room');
  const nearbyBtn = createMockTabButton('chat-tab-nearby');
  const dmBtn = createMockTabButton('chat-tab-dm');

  const makeBadge = () => {
    const attrs = new Map();
    return {
      textContent: '0',
      hidden: true,
      classList: createMockClassList(['chat-tab-badge']),
      setAttribute(k, v) {
        attrs.set(k, String(v));
      },
      getAttribute(k) {
        return attrs.get(k) ?? null;
      },
      removeAttribute(k) {
        attrs.delete(k);
      },
    };
  };
  const roomBadge = makeBadge();
  const nearbyBadge = makeBadge();
  const dmBadge = makeBadge();

  const controller = createChatTabsController({
    initialTab: 'dm',
    tabs: [
      { id: 'all', button: allBtn, badge: null },
      { id: 'room', button: roomBtn, badge: roomBadge },
      { id: 'nearby', button: nearbyBtn, badge: nearbyBadge },
      { id: 'dm', button: dmBtn, badge: dmBadge },
    ],
  });

  controller.syncBadges(
    { room: 12, nearby: 2, dm: 1 },
    {
      getTabLabel: (id) => ({ all: 'All', room: 'Room', nearby: 'Nearby', dm: 'DMs' })[id],
      formatUnreadAria: (tab, count) => `${tab}, ${count} unread`,
      mutedChannels: { room: true, nearby: false, dm: false },
      formatMutedAria: (tab) => `${tab} (muted)`,
      formatMutedUnreadAria: (tab, count) => `${tab}, ${count} unread (muted)`,
    },
  );

  assert.equal(roomBtn.classList.contains('is-muted'), true);
  assert.equal(roomBadge.classList.contains('is-muted'), true);
  assert.equal(roomBadge.textContent, '9+');
  assert.equal(roomBadge.hidden, false);
  assert.equal(roomBtn.getAttribute('aria-label'), 'Room, 12 unread (muted)');

  assert.equal(nearbyBtn.classList.contains('is-muted'), false);
  assert.equal(nearbyBadge.classList.contains('is-muted'), false);
  assert.equal(nearbyBtn.getAttribute('aria-label'), 'Nearby, 2 unread');
});

test('resolveChatDraftKey and createChatChannelStore isolate Room, Nearby, 1:1 DM, and group DM drafts', () => {
  assert.equal(resolveChatDraftKey({ target: null, scope: 'room', blocked: false }), 'room');
  assert.equal(resolveChatDraftKey({ target: null, scope: 'nearby', blocked: false }), 'nearby');
  assert.equal(
    resolveChatDraftKey({ target: { id: 'mina', threadKey: 'mina' }, scope: 'room' }),
    'dm:mina',
  );
  assert.equal(
    resolveChatDraftKey({
      target: { id: 'group:alex,sam', threadKey: 'group:alex,sam', isGroup: true },
      scope: 'room',
    }),
    'dm:group:alex,sam',
  );
  assert.equal(resolveChatDraftKey({ target: null, scope: 'room', blocked: true }), null);

  const store = createChatChannelStore();
  assert.equal(store.hasDraft('room'), false);
  assert.equal(store.hasAnyDmDraft(), false);

  const pdfAttachment = { kind: 'file', filename: 'schedule.pdf', size: 1024 };
  const reply = { messageId: 'm1', name: 'Mina', text: '3pm sync?', dm: true, partnerId: 'mina' };

  store.setDraft('room', { text: 'Public note', replyTarget: null, stagedAttachment: null });
  store.setDraft('nearby', { text: 'Whisper nearby', replyTarget: null, stagedAttachment: null });
  store.setDraft('dm:mina', {
    text: 'Can we move to 3:30?',
    replyTarget: reply,
    stagedAttachment: pdfAttachment,
  });
  store.setDraft('dm:group:alex,sam', {
    text: 'Group draft',
    replyTarget: null,
    stagedAttachment: null,
  });

  assert.equal(store.hasDraft('room'), true);
  assert.equal(store.hasDraft('nearby'), true);
  assert.equal(store.hasDraft('dm:mina'), true);
  assert.equal(store.hasDraft('dm:group:alex,sam'), true);
  assert.equal(store.hasAnyDmDraft(), true);
  assert.deepEqual(store.getDraft('dm:mina'), {
    text: 'Can we move to 3:30?',
    replyTarget: reply,
    stagedAttachment: pdfAttachment,
  });

  // Setting whitespace-only empty draft removes the key and returns previous draft
  const evicted = store.setDraft('room', {
    text: '   ',
    replyTarget: null,
    stagedAttachment: null,
  });
  assert.equal(evicted.text, 'Public note');
  assert.equal(store.hasDraft('room'), false);
  assert.equal(store.getDraft('room'), null);

  // Clearing one DM draft keeps other DM drafts active
  const clearedMina = store.clearDraft('dm:mina');
  assert.equal(clearedMina.stagedAttachment, pdfAttachment);
  assert.equal(store.hasDraft('dm:mina'), false);
  assert.equal(store.hasAnyDmDraft(), true);

  // reset() clears all stored drafts
  store.reset();
  assert.equal(store.hasDraft('nearby'), false);
  assert.equal(store.hasDraft('dm:group:alex,sam'), false);
  assert.equal(store.hasAnyDmDraft(), false);
  assert.deepEqual(store.getDraftKeys(), []);
});

test('createChatTabsController.syncBadges and renderChatDmThreadChips render Draft pills on inactive tabs and DM chips', () => {
  const allBtn = createMockTabButton('chat-tab-all');
  const roomBtn = createMockTabButton('chat-tab-room');
  const nearbyBtn = createMockTabButton('chat-tab-nearby');
  const dmBtn = createMockTabButton('chat-tab-dm');

  const makeEl = (cls, initialText = '') => {
    const attrs = new Map();
    return {
      textContent: initialText,
      hidden: true,
      classList: createMockClassList([cls]),
      setAttribute(k, v) {
        attrs.set(k, String(v));
      },
      getAttribute(k) {
        return attrs.get(k) ?? null;
      },
      removeAttribute(k) {
        attrs.delete(k);
      },
    };
  };

  const roomBadge = makeEl('chat-tab-badge', '0');
  const nearbyBadge = makeEl('chat-tab-badge', '0');
  const dmBadge = makeEl('chat-tab-badge', '0');
  const roomDraft = makeEl('chat-tab-draft', 'Draft');
  const nearbyDraft = makeEl('chat-tab-draft', 'Draft');
  const dmDraft = makeEl('chat-tab-draft', 'Draft');

  const controller = createChatTabsController({
    initialTab: 'dm',
    tabs: [
      { id: 'all', button: allBtn, badge: null, draftBadge: null },
      { id: 'room', button: roomBtn, badge: roomBadge, draftBadge: roomDraft },
      { id: 'nearby', button: nearbyBtn, badge: nearbyBadge, draftBadge: nearbyDraft },
      { id: 'dm', button: dmBtn, badge: dmBadge, draftBadge: dmDraft },
    ],
  });

  controller.syncBadges(
    { room: 0, nearby: 2, dm: 0 },
    {
      getTabLabel: (id) => ({ all: 'All', room: 'Room', nearby: 'Nearby', dm: 'DMs' })[id],
      formatUnreadAria: (tab, count) => `${tab}, ${count} unread`,
      draftTabs: { room: true, nearby: true, dm: true },
      draftLabel: 'Draft',
      formatDraftAria: (tab) => `${tab}, has unsent draft`,
      formatUnreadDraftAria: (tab, count) => `${tab}, ${count} unread, has unsent draft`,
    },
  );

  // Room (inactive, draft only) shows Draft badge
  assert.equal(roomDraft.hidden, false);
  assert.equal(roomDraft.textContent, 'Draft');
  assert.equal(roomBtn.classList.contains('has-draft'), true);
  assert.equal(roomBtn.getAttribute('aria-label'), 'Room, has unsent draft');

  // Nearby (inactive, unread + draft) shows both pills and combined aria-label
  assert.equal(nearbyDraft.hidden, false);
  assert.equal(nearbyBadge.hidden, false);
  assert.equal(nearbyBadge.textContent, '2');
  assert.equal(nearbyBtn.getAttribute('aria-label'), 'Nearby, 2 unread, has unsent draft');

  // DMs (active tab) hides Draft badge
  assert.equal(dmDraft.hidden, true);
  assert.equal(dmBtn.classList.contains('has-draft'), false);

  // DM thread chips: Mina is selected (no Draft pill), Alex & Sam group is inactive with draft (shows Draft pill)
  const store = createChatChannelStore();
  store.setActiveTab('dm', { chatOpen: true });
  store.addMessage(
    { id: 'mina', name: 'Mina', text: 'Hey Elena!', timestamp: 100, dm: true, to: 'self' },
    { isRemoteLive: true, chatOpen: true, selfId: 'self' },
  );
  store.addMessage(
    {
      id: 'alex',
      name: 'Alex',
      text: 'Group check-in',
      timestamp: 200,
      dm: true,
      toIds: ['alex', 'sam', 'self'],
      toNames: ['Alex', 'Sam', 'Elena'],
    },
    { isRemoteLive: true, chatOpen: true, selfId: 'self' },
  );
  const partners = store.getDmPartners('self');
  const groupPartner = partners.find((p) => p.isGroup);
  assert.ok(groupPartner, 'expected group DM partner');

  store.setActiveDmPartner('mina', { chatOpen: true });
  store.setDraft('dm:mina', { text: 'Active draft', replyTarget: null, stagedAttachment: null });
  store.setDraft(`dm:${groupPartner.id}`, {
    text: 'Saved group draft',
    replyTarget: null,
    stagedAttachment: null,
  });

  const fakeDoc = createChatFakeDom();
  const container = fakeDoc.createElement('div');
  const others = new Map([
    ['mina', { id: 'mina', name: 'Mina' }],
    ['alex', { id: 'alex', name: 'Alex' }],
    ['sam', { id: 'sam', name: 'Sam' }],
  ]);
  const tFn = (key, vars = {}) => {
    let msg = MESSAGES.en[key] ?? key;
    for (const [k, v] of Object.entries(vars)) {
      msg = msg.replaceAll(`{${k}}`, String(v));
    }
    return msg;
  };

  renderChatDmThreadChips({
    chatDmThreads: container,
    chatChannels: store,
    self: { id: 'self', name: 'Elena' },
    others,
    chatMuteUi: { createMutedChipIcon: () => fakeDoc.createElement('span') },
    t: tFn,
    doc: fakeDoc,
  });

  assert.equal(container.hidden, false);
  const chips = container.children;
  const minaChip = chips.find((c) => c.dataset.dmPartner === 'mina');
  const groupChip = chips.find((c) => c.dataset.dmPartner === groupPartner.id);
  assert.ok(minaChip && groupChip);
  assert.equal(minaChip.getAttribute('aria-pressed'), 'true');
  assert.equal(
    minaChip.children.some((c) => c.className === 'chat-dm-chip-draft'),
    false,
    'active DM chip must not show Draft pill',
  );
  assert.equal(groupChip.getAttribute('aria-pressed'), 'false');
  const groupDraftPill = groupChip.children.find((c) => c.className === 'chat-dm-chip-draft');
  assert.ok(groupDraftPill, 'inactive DM chip with saved draft must render Draft pill');
  assert.equal(groupDraftPill.textContent, 'Draft');
  assert.match(groupChip.getAttribute('aria-label') ?? '', /has unsent draft/);
});
