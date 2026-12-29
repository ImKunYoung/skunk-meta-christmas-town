import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

import { HUD_SHELL_HTML } from '../src/hud-shell.js';
import { MESSAGES_EN_HUD } from '../src/i18n-en-hud.js';
import { MESSAGES_KO_HUD } from '../src/i18n-ko-hud.js';
import {
  createOfflineChatOutboxController,
  MAX_OFFLINE_CHAT_OUTBOX,
  OFFLINE_CHAT_FLUSH_INTERVAL_MS,
} from '../src/offline-chat-outbox.js';

function createFakeElement(tagName, doc) {
  const attrs = new Map();
  const listeners = new Map();
  const el = {
    tagName: tagName.toUpperCase(),
    id: '',
    type: '',
    className: '',
    hidden: false,
    textContent: '',
    value: '',
    dataset: {},
    children: [],
    parentNode: null,
    append(...nodes) {
      for (const node of nodes) {
        node.parentNode = el;
        el.children.push(node);
      }
    },
    setAttribute(name, value) {
      attrs.set(name, String(value));
    },
    getAttribute(name) {
      return attrs.has(name) ? attrs.get(name) : null;
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    click() {
      for (const fn of listeners.get('click') ?? []) {
        fn({ target: el, currentTarget: el });
      }
    },
    focus() {
      doc.activeElement = el;
    },
    contains(target) {
      let cur = target;
      while (cur) {
        if (cur === el) return true;
        cur = cur.parentNode;
      }
      return false;
    },
    findById(id) {
      if (el.id === id) return el;
      for (const child of el.children) {
        const found = child.findById(id);
        if (found) return found;
      }
      return null;
    },
  };
  return el;
}

function createFakeDocument() {
  const doc = {
    activeElement: null,
    createElement(tag) {
      return createFakeElement(tag, doc);
    },
  };
  return doc;
}

function makeTranslator(dict = MESSAGES_EN_HUD) {
  return (key, vars = {}) => {
    const template = dict[key] ?? key;
    return template.replace(/\{(\w+)\}/g, (_, k) => String(vars[k] ?? `{${k}}`));
  };
}

function createHarness({
  dict = MESSAGES_EN_HUD,
  roomId = 'main',
  others = new Map(),
  blockedPeers = new Set(),
  socketOpen = false,
  sendImpl = null,
} = {}) {
  const doc = createFakeDocument();
  const outboxEl = doc.createElement('div');
  outboxEl.id = 'chat-outbox';
  outboxEl.hidden = true;
  const chatInput = doc.createElement('input');
  chatInput.id = 'chat-input';

  let activeRoomId = roomId;
  let isOpen = socketOpen;
  let clock = 10_000;
  let lastMessage = 0;
  const sentPayloads = [];
  const statusNotices = [];
  const announcements = [];
  const timers = new Map();
  let nextTimerId = 1;
  let onSentCount = 0;

  const controller = createOfflineChatOutboxController({
    outboxEl,
    chatInput,
    isSocketOpen: () => isOpen,
    sendPayload: (payload) => {
      if (sendImpl) {
        sendImpl(payload, sentPayloads);
      } else {
        sentPayloads.push(payload);
      }
    },
    getOthers: () => others,
    getBlockedPeers: () => blockedPeers,
    getActiveRoomId: () => activeRoomId,
    formatRoomName: (id) => (id === 'main' ? 'Main Plaza' : `Main Plaza (${id})`),
    getLastMessageTime: () => lastMessage,
    setLastMessageTime: (ts) => {
      lastMessage = ts;
    },
    now: () => clock,
    setTimer: (fn, ms) => {
      const id = nextTimerId++;
      timers.set(id, { fn, runAt: clock + ms });
      return id;
    },
    clearTimer: (id) => {
      timers.delete(id);
    },
    t: makeTranslator(dict),
    showChatStatus: (msg) => {
      statusNotices.push(msg);
    },
    announcer: {
      announcePolite(msg, opts) {
        announcements.push({ msg, opts });
      },
    },
    onSent: () => {
      onSentCount += 1;
    },
    doc,
  });

  function advanceTime(ms) {
    clock += ms;
    const due = [...timers.entries()].filter(([, t]) => t.runAt <= clock);
    for (const [id, t] of due) {
      timers.delete(id);
      t.fn();
    }
  }

  return {
    doc,
    outboxEl,
    chatInput,
    controller,
    sentPayloads,
    statusNotices,
    announcements,
    timers,
    get onSentCount() {
      return onSentCount;
    },
    setSocketOpen(next) {
      isOpen = next;
    },
    setActiveRoomId(next) {
      activeRoomId = next;
    },
    advanceTime,
  };
}

test('enqueue tags entries with roomId, to, targetLabel, payload and enforces MAX_OFFLINE_CHAT_OUTBOX', () => {
  const h = createHarness({ roomId: 'main', socketOpen: false });
  assert.equal(h.outboxEl.hidden, true);

  for (let i = 1; i <= MAX_OFFLINE_CHAT_OUTBOX; i += 1) {
    const res = h.controller.enqueue({
      roomId: 'main',
      to: i === 2 ? 'peer-lucia' : null,
      targetLabel: i === 2 ? 'Lucia' : 'Room',
      payload:
        i === 2
          ? { type: 'chat', text: `DM ${i}`, to: 'peer-lucia' }
          : { type: 'chat', text: `Msg ${i}`, scope: 'room' },
    });
    assert.equal(res.queued, true);
    assert.equal(res.count, i);
  }

  // 6th message is rejected
  const overflow = h.controller.enqueue({
    roomId: 'main',
    to: null,
    targetLabel: 'Room',
    payload: { type: 'chat', text: 'Overflow 6', scope: 'room' },
  });
  assert.equal(overflow.queued, false);
  assert.equal(h.controller.length, MAX_OFFLINE_CHAT_OUTBOX);

  // Entry metadata is preserved
  assert.deepEqual(h.controller.entries[0], {
    roomId: 'main',
    to: null,
    targetLabel: 'Room',
    payload: { type: 'chat', text: 'Msg 1', scope: 'room' },
  });
  assert.deepEqual(h.controller.entries[1], {
    roomId: 'main',
    to: 'peer-lucia',
    targetLabel: 'Lucia',
    payload: { type: 'chat', text: 'DM 2', to: 'peer-lucia' },
  });

  // Persistent outbox bar is visible with count and preview
  assert.equal(h.outboxEl.hidden, false);
  assert.equal(h.outboxEl.dataset.state, 'queued');
  assert.equal(h.outboxEl.findById('chat-outbox-count').textContent, 'Queued (5/5)');
  assert.equal(h.outboxEl.findById('chat-outbox-preview').textContent, 'Msg 1');
  assert.equal(h.outboxEl.findById('chat-outbox-send').hidden, true);
  assert.equal(h.outboxEl.findById('chat-outbox-clear').hidden, false);

  // Stays visible well past 2400 ms status timer
  h.advanceTime(5_000);
  assert.equal(h.outboxEl.hidden, false);
});

test('Clear button empties outbox, hides bar immediately, announces cleared state, and restores focus to #chat-input', () => {
  const h = createHarness({ roomId: 'main', socketOpen: false });
  h.controller.enqueue({
    roomId: 'main',
    to: null,
    targetLabel: 'Room',
    payload: { type: 'chat', text: 'Never mind', scope: 'room' },
  });
  assert.equal(h.outboxEl.hidden, false);

  const clearBtn = h.outboxEl.findById('chat-outbox-clear');
  clearBtn.focus();
  assert.equal(h.doc.activeElement, clearBtn);

  clearBtn.click();

  assert.equal(h.controller.length, 0);
  assert.equal(h.outboxEl.hidden, true);
  assert.equal(h.doc.activeElement, h.chatInput);
  assert.ok(
    h.announcements.some((a) => a.msg === MESSAGES_EN_HUD['chat.outboxCleared']),
    'Expected polite announcement when clearing outbox',
  );
});

test('reconnecting into a different overflow room pauses auto-flush until Send anyway or Clear', () => {
  const h = createHarness({ roomId: 'main', socketOpen: false });
  h.controller.enqueue({
    roomId: 'main',
    to: null,
    targetLabel: 'Room',
    payload: { type: 'chat', text: 'Meet by the fountain', scope: 'room' },
  });
  h.controller.enqueue({
    roomId: 'main',
    to: null,
    targetLabel: 'Room',
    payload: { type: 'chat', text: 'On my way', scope: 'room' },
  });

  // Reconnect into overflow room main-2
  h.setActiveRoomId('main-2');
  h.setSocketOpen(true);
  const outcome = h.controller.handleReconnect({
    previousRoomId: 'main',
    assignedRoomId: 'main-2',
  });

  assert.equal(outcome.action, 'paused-room-change');
  assert.equal(h.controller.isPausedForRoomChange, true);
  assert.equal(h.sentPayloads.length, 0, 'Must not auto-flush into overflow room');
  assert.equal(h.outboxEl.hidden, false);
  assert.equal(h.outboxEl.dataset.state, 'paused');
  assert.match(
    h.outboxEl.findById('chat-outbox-count').textContent,
    /Room changed to Main Plaza \(main-2\)/,
  );
  assert.equal(h.outboxEl.findById('chat-outbox-send').hidden, false);
  assert.ok(
    h.announcements.some((a) => a.opts?.dedupeKey === 'chat-outbox-room-changed'),
    'Expected room-changed pause announcement',
  );

  // Clicking Send anyway flushes remaining entries into the new room
  h.outboxEl.findById('chat-outbox-send').click();
  assert.equal(h.controller.isPausedForRoomChange, false);
  assert.equal(h.sentPayloads.length, 1);
  assert.equal(h.sentPayloads[0].text, 'Meet by the fountain');

  h.advanceTime(OFFLINE_CHAT_FLUSH_INTERVAL_MS);
  assert.equal(h.sentPayloads.length, 2);
  assert.equal(h.sentPayloads[1].text, 'On my way');
  assert.equal(h.controller.length, 0);
  assert.equal(h.outboxEl.hidden, true);
});

test('reconnecting after DM recipient departs or is blocked prunes only invalid DMs and announces reason', () => {
  const others = new Map([
    ['peer-stay', { id: 'peer-stay', name: 'Elena' }],
    ['peer-blocked', { id: 'peer-blocked', name: 'Rico' }],
  ]);
  const blockedPeers = new Set(['peer-blocked']);
  const h = createHarness({
    roomId: 'main',
    others,
    blockedPeers,
    socketOpen: false,
  });

  h.controller.enqueue({
    roomId: 'main',
    to: 'peer-left',
    targetLabel: 'Mateo',
    payload: { type: 'chat', text: 'Are you still here?', to: 'peer-left' },
  });
  h.controller.enqueue({
    roomId: 'main',
    to: 'peer-blocked',
    targetLabel: 'Rico',
    payload: { type: 'chat', text: 'Should be pruned', to: 'peer-blocked' },
  });
  h.controller.enqueue({
    roomId: 'main',
    to: 'peer-stay',
    targetLabel: 'Elena',
    payload: { type: 'chat', text: 'Still here!', to: 'peer-stay' },
  });
  h.controller.enqueue({
    roomId: 'main',
    to: null,
    targetLabel: 'Room',
    payload: { type: 'chat', text: 'Hello plaza!', scope: 'room' },
  });

  h.setSocketOpen(true);
  const outcome = h.controller.handleReconnect({
    previousRoomId: 'main',
    assignedRoomId: 'main',
    others,
    blockedPeers,
  });

  assert.equal(outcome.action, 'flushing');
  assert.equal(outcome.prunedCount, 2);
  assert.ok(
    h.statusNotices.some((n) => n.includes('Removed 2 queued direct messages')),
    'Expected plural DM pruned status notice',
  );
  assert.ok(
    h.announcements.some((a) => a.opts?.dedupeKey === 'chat-outbox-dm-pruned'),
    'Expected polite announcement for pruned DMs',
  );

  // First valid entry (DM to Elena) flushed immediately, second (Room) after interval
  assert.equal(h.sentPayloads.length, 1);
  assert.deepEqual(h.sentPayloads[0], { type: 'chat', text: 'Still here!', to: 'peer-stay' });

  h.advanceTime(OFFLINE_CHAT_FLUSH_INTERVAL_MS);
  assert.equal(h.sentPayloads.length, 2);
  assert.deepEqual(h.sentPayloads[1], { type: 'chat', text: 'Hello plaza!', scope: 'room' });
  assert.equal(h.controller.length, 0);
});

test('atomic flush keeps entry at index 0 when socket.send throws and flushes it on next reconnect', () => {
  let shouldThrow = true;
  const h = createHarness({
    roomId: 'main',
    socketOpen: false,
    sendImpl: (payload, sent) => {
      if (shouldThrow) {
        throw new Error('WebSocket CLOSING');
      }
      sent.push(payload);
    },
  });

  h.controller.enqueue({
    roomId: 'main',
    to: null,
    targetLabel: 'Room',
    payload: { type: 'chat', text: 'First message', scope: 'room' },
  });
  h.controller.enqueue({
    roomId: 'main',
    to: null,
    targetLabel: 'Room',
    payload: { type: 'chat', text: 'Second message', scope: 'room' },
  });

  // First reconnect fails inside socket.send
  h.setSocketOpen(true);
  h.controller.handleReconnect({ previousRoomId: 'main', assignedRoomId: 'main' });

  assert.equal(h.sentPayloads.length, 0);
  assert.equal(h.controller.length, 2);
  assert.equal(h.controller.entries[0].payload.text, 'First message');
  assert.equal(h.outboxEl.hidden, false);
  assert.equal(h.onSentCount, 0);

  // Next reconnect succeeds and delivers both in FIFO order
  shouldThrow = false;
  h.controller.handleReconnect({ previousRoomId: 'main', assignedRoomId: 'main' });
  assert.equal(h.sentPayloads.length, 1);
  assert.equal(h.sentPayloads[0].text, 'First message');

  h.advanceTime(OFFLINE_CHAT_FLUSH_INTERVAL_MS);
  assert.equal(h.sentPayloads.length, 2);
  assert.equal(h.sentPayloads[1].text, 'Second message');
  assert.equal(h.controller.length, 0);
  assert.equal(h.outboxEl.hidden, true);
});

test('chat_rate_limited re-queues last flushed entry at index 0 and retries; generic chat_error recovers draft', () => {
  const h = createHarness({ roomId: 'main', socketOpen: false });
  h.controller.enqueue({
    roomId: 'main',
    to: null,
    targetLabel: 'Room',
    payload: { type: 'chat', text: 'Retry me', scope: 'room' },
  });

  h.setSocketOpen(true);
  h.controller.handleReconnect({ previousRoomId: 'main', assignedRoomId: 'main' });
  assert.equal(h.sentPayloads.length, 1);
  assert.equal(h.controller.length, 0);

  // Server replies chat_rate_limited shortly after send -> re-queued at index 0 & retried
  const recoveredRateLimit = h.controller.handleServerChatError({ type: 'chat_rate_limited' });
  assert.equal(recoveredRateLimit, true);
  assert.equal(h.controller.length, 1);
  assert.equal(h.controller.entries[0].payload.text, 'Retry me');
  assert.equal(h.outboxEl.hidden, false);

  h.advanceTime(OFFLINE_CHAT_FLUSH_INTERVAL_MS * 2);
  assert.equal(h.sentPayloads.length, 2);
  assert.equal(h.controller.length, 0);

  // Generic chat_error on first retry puts entry back in outbox for user to retry/clear
  const recoveredGeneric1 = h.controller.handleServerChatError({
    type: 'chat_error',
    code: 'internal',
  });
  assert.equal(recoveredGeneric1, true);
  assert.equal(h.controller.length, 1);
  assert.equal(h.controller.entries[0].payload.text, 'Retry me');

  // Flush again and receive another generic chat_error -> restores into empty #chat-input
  h.advanceTime(OFFLINE_CHAT_FLUSH_INTERVAL_MS);
  h.controller.flush();
  assert.equal(h.controller.length, 0);
  const recoveredGeneric2 = h.controller.handleServerChatError({
    type: 'chat_error',
    code: 'internal',
  });
  assert.equal(recoveredGeneric2, true);
  assert.equal(h.chatInput.value, 'Retry me');
});

test('EN and KO HUD dictionaries define all offline outbox keys with matching placeholders and Hangul', () => {
  const keys = [
    'chat.outboxAria',
    'chat.outboxQueuedCount',
    'chat.outboxPreviewDm',
    'chat.outboxClear',
    'chat.outboxClearAria',
    'chat.outboxCleared',
    'chat.outboxRoomChanged',
    'chat.outboxRoomChangedAnnounce',
    'chat.outboxSendAnyway',
    'chat.outboxSendAnywayAria',
    'chat.outboxDmPrunedSingular',
    'chat.outboxDmPrunedPlural',
    'chat.outboxRetryQueued',
  ];

  for (const key of keys) {
    assert.equal(typeof MESSAGES_EN_HUD[key], 'string', `Missing EN key ${key}`);
    assert.equal(typeof MESSAGES_KO_HUD[key], 'string', `Missing KO key ${key}`);
    assert.match(MESSAGES_KO_HUD[key], /[가-힣]/, `Expected Hangul in KO key ${key}`);

    const enPlaceholders = [...MESSAGES_EN_HUD[key].matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
    const koPlaceholders = [...MESSAGES_KO_HUD[key].matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
    assert.deepEqual(koPlaceholders, enPlaceholders, `Placeholder mismatch for ${key}`);
  }
});

test('HUD_SHELL_HTML mounts #chat-outbox above #chat-form and hud-shell.css enforces 44px touch targets', () => {
  assert.match(
    HUD_SHELL_HTML,
    /<div id="chat-outbox" class="chat-outbox" role="region" aria-label="Offline outbox" data-i18n-aria-label="chat\.outboxAria" hidden><\/div>\s*<form id="chat-form"/,
  );

  const outboxCss = fs.readFileSync(
    new URL('../src/offline-chat-outbox.css', import.meta.url),
    'utf8',
  );
  const btnRule = outboxCss.match(/\.chat-outbox-btn\s*\{([^}]+)\}/);
  assert.ok(btnRule, 'Expected .chat-outbox-btn rule in src/offline-chat-outbox.css');
  assert.match(btnRule[1], /min-width:\s*var\(--touch-min\)\s*;/);
  assert.match(btnRule[1], /min-height:\s*var\(--touch-min\)\s*;/);
});

test('Send anyway, flush, and DM prune restore focus from hiding outbox controls without stealing outside focus', () => {
  const others = new Map([['peer-dm', { id: 'peer-dm', name: 'Lucia' }]]);
  const h = createHarness({ roomId: 'main', others, socketOpen: false });
  const outsideEl = h.doc.createElement('button');
  outsideEl.id = 'outside-btn';

  h.controller.enqueue({
    roomId: 'main',
    to: null,
    targetLabel: 'Room',
    payload: { type: 'chat', text: 'Queued 1', scope: 'room' },
  });
  h.controller.enqueue({
    roomId: 'main',
    to: null,
    targetLabel: 'Room',
    payload: { type: 'chat', text: 'Queued 2', scope: 'room' },
  });

  // Pause for room change so #chat-outbox-send is shown
  h.setActiveRoomId('main-2');
  h.setSocketOpen(true);
  h.controller.handleReconnect({ previousRoomId: 'main', assignedRoomId: 'main-2' });

  const sendBtn = h.outboxEl.findById('chat-outbox-send');
  const clearBtn = h.outboxEl.findById('chat-outbox-clear');
  assert.equal(sendBtn.hidden, false);

  // Focusing Send anyway and activating it moves focus to Clear before hiding Send anyway
  sendBtn.focus();
  assert.equal(h.doc.activeElement, sendBtn);
  sendBtn.click();
  assert.equal(sendBtn.hidden, true);
  assert.equal(h.outboxEl.hidden, false);
  assert.equal(h.doc.activeElement, clearBtn);

  // Automatic flush of the last entry moves focus from Clear to #chat-input before hiding outbox
  h.advanceTime(OFFLINE_CHAT_FLUSH_INTERVAL_MS);
  assert.equal(h.outboxEl.hidden, true);
  assert.equal(h.doc.activeElement, h.chatInput);

  // DM prune that empties the outbox while focused inside moves focus to #chat-input
  h.setSocketOpen(false);
  h.controller.enqueue({
    roomId: 'main-2',
    to: 'peer-dm',
    targetLabel: 'Lucia',
    payload: { type: 'chat', text: 'DM offline', to: 'peer-dm' },
  });
  clearBtn.focus();
  h.controller.pruneInvalidDirectMessages({ others: new Map(), blockedPeers: new Set() });
  assert.equal(h.outboxEl.hidden, true);
  assert.equal(h.doc.activeElement, h.chatInput);

  // Background flush never steals focus from an element outside #chat-outbox
  h.controller.enqueue({
    roomId: 'main-2',
    to: null,
    targetLabel: 'Room',
    payload: { type: 'chat', text: 'Background flush', scope: 'room' },
  });
  outsideEl.focus();
  h.setSocketOpen(true);
  h.advanceTime(OFFLINE_CHAT_FLUSH_INTERVAL_MS);
  h.controller.flush();
  assert.equal(h.outboxEl.hidden, true);
  assert.equal(h.doc.activeElement, outsideEl);
});
