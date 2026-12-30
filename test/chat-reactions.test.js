import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import vm from 'node:vm';
import {
  applyReactionDelta,
  CHAT_REACTION_EMOJIS,
  CHAT_REACTION_RETENTION_LIMIT,
  computeReactionAudio,
  computeReactionPan,
  getNpcEmojiReactionProfile,
  isValidChatReactionEmoji,
  NPC_EMOJI_REACTION_PROFILES,
  normalizeReactionsMap,
  QUICK_REACTION_EMOJIS,
  summarizeVisibleReactions,
} from '../shared/chat-reactions.js';
import { resolveChatBubbleTarget } from '../src/chat-bubble.js';
import { CHAT_CHANNEL_BUFFER_LIMIT, createChatChannelStore } from '../src/chat-channels.js';
import {
  buildMentionNames,
  CHAT_SCROLL_BOTTOM_THRESHOLD,
  isChatNearBottom,
  populateChatLine,
  refreshChatLogLocale,
  renderChatHistoryFragment,
  shouldAutoScrollChat,
  syncChatLineReactions,
  tokenizeChatText,
} from '../src/chat-format.js';
import { restoreFocusBeforeHide } from '../src/focus.js';
import { getLocale, t as realT, setLocale } from '../src/i18n.js';
import { joinRoomClient, startRoomServer } from './helpers/room-ws-harness.js';

const hudShellCss = readFileSync(new URL('../src/hud-shell.css', import.meta.url), 'utf8');
const hudSessionJs = readFileSync(new URL('../src/hud-session.js', import.meta.url), 'utf8');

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
      this.hidden = false;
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
        remove: (...cls) => {
          const set = new Set(this.className.split(/\s+/).filter(Boolean));
          for (const c of cls) set.delete(c);
          this.className = [...set].join(' ');
        },
        contains: (c) => this.className.split(/\s+/).filter(Boolean).includes(c),
      };
      this.textContent = '';
    }
    set innerHTML(_val) {
      throw new Error('innerHTML must never be used');
    }
    setAttribute(name, value) {
      this.attributes[name] = String(value);
    }
    getAttribute(name) {
      return this.attributes[name] ?? null;
    }
    removeAttribute(name) {
      delete this.attributes[name];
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
        if (!item) continue;
        if (item.nodeType === 11) {
          for (const child of item.children) {
            child.parentNode = this;
            this.children.push(child);
          }
          item.children = [];
          continue;
        }
        if (item.parentNode) item.remove();
        item.parentNode = this;
        this.children.push(item);
      }
    }
    querySelectorAll(selector) {
      const results = [];
      const match = (node) => {
        const classes = (node.className || '').split(/\s+/).filter(Boolean);
        if (selector === '.chat-time[data-ts]') {
          return classes.includes('chat-time') && node.dataset.ts !== undefined;
        }
        return classes.includes(selector.slice(1));
      };
      const walk = (node) => {
        for (const child of node.children || []) {
          if (match(child)) results.push(child);
          walk(child);
        }
      };
      walk(this);
      return results;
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

test('shared/chat-reactions.js allowlist matches every emoji in the chat picker and rejects custom strings', () => {
  const chatEmojiPopoverJs = readFileSync(
    new URL('../src/chat-emoji-popover.js', import.meta.url),
    'utf8',
  );
  const pickerEmojis = [
    ...chatEmojiPopoverJs.matchAll(/class="chat-emoji-item"\s+data-emoji="([^"]+)"/g),
  ].map((m) => m[1]);
  assert.equal(pickerEmojis.length, 12);
  assert.deepEqual(
    CHAT_REACTION_EMOJIS.map((item) => item.emoji),
    pickerEmojis,
  );
  for (const emoji of QUICK_REACTION_EMOJIS) {
    assert.equal(isValidChatReactionEmoji(emoji), true);
  }
  assert.equal(isValidChatReactionEmoji('💩'), false);
  assert.equal(isValidChatReactionEmoji('custom'), false);
  assert.equal(isValidChatReactionEmoji(''), false);

  assert.equal(Object.keys(NPC_EMOJI_REACTION_PROFILES).length, CHAT_REACTION_EMOJIS.length);
  for (const { emoji } of CHAT_REACTION_EMOJIS) {
    const profile = getNpcEmojiReactionProfile(emoji);
    assert.ok(profile, `expected reaction profile for ${emoji}`);
    assert.equal(Object.isFrozen(profile), true);
    assert.ok(Number.isFinite(profile.duration) && profile.duration > 0);
    assert.ok(Number.isFinite(profile.wave) && profile.wave >= 0);
    assert.ok(Number.isFinite(profile.pulse) && profile.pulse > 0);
    assert.ok(Number.isFinite(profile.sparkPulse) && profile.sparkPulse > 0);
    assert.ok(Number.isFinite(profile.pitchBonus));
  }
  assert.equal(getNpcEmojiReactionProfile('💩'), null);
  assert.equal(getNpcEmojiReactionProfile('__proto__'), null);

  assert.equal(CHAT_REACTION_RETENTION_LIMIT, 80);
  assert.equal(CHAT_CHANNEL_BUFFER_LIMIT, CHAT_REACTION_RETENTION_LIMIT);

  const normalizedSummary = normalizeReactionsMap({
    '❤️': { count: 3, selfReacted: true, peerIds: ['p1', 'p2', 'p1', ''] },
    '👏': { count: 2 },
    '🔥': { count: 0 },
    '💩': { count: 5 },
    '👋': ['p1', 'p2'],
  });
  assert.deepEqual(normalizedSummary, {
    '❤️': { count: 3, selfReacted: true, peerIds: ['p1', 'p2'] },
    '👏': { count: 2, selfReacted: false },
  });
  assert.deepEqual(
    summarizeVisibleReactions(normalizedSummary, { blockedPeers: new Set(['p2']) }),
    [
      { emoji: '❤️', count: 3, selfReacted: true, peerIds: ['p1'] },
      { emoji: '👏', count: 2, selfReacted: false, peerIds: [] },
    ],
  );
  assert.deepEqual(summarizeVisibleReactions({ '👋': ['p1', 'p2'] }), []);

  const d1 = applyReactionDelta(
    {},
    { emoji: '🎉', id: 'p1', active: true },
    { selfId: 'p1', blockedPeers: new Set(['p-blocked']) },
  );
  assert.equal(d1.changed, true);
  assert.deepEqual(d1.reactions, { '🎉': { count: 1, selfReacted: true, peerIds: ['p1'] } });

  const dBlocked = applyReactionDelta(
    d1.reactions,
    { emoji: '🎉', id: 'p-blocked', active: true },
    { selfId: 'p1', blockedPeers: new Set(['p-blocked']) },
  );
  assert.equal(dBlocked.changed, false);

  const d2 = applyReactionDelta(
    d1.reactions,
    { emoji: '🎉', id: 'p2', active: true },
    { selfId: 'p1' },
  );
  assert.deepEqual(d2.reactions, { '🎉': { count: 2, selfReacted: true, peerIds: ['p1', 'p2'] } });

  const d3 = applyReactionDelta(
    d2.reactions,
    { emoji: '🎉', id: 'p1', active: false },
    { selfId: 'p1' },
  );
  assert.deepEqual(d3.reactions, { '🎉': { count: 1, selfReacted: false, peerIds: ['p2'] } });

  const d4 = applyReactionDelta(
    d3.reactions,
    { emoji: '🎉', id: 'p2', active: false },
    { selfId: 'p1' },
  );
  assert.deepEqual(d4.reactions, {});
});

test('server assigns unique messageId across room, nearby, and DM messages and replays room reactions in welcome.history', async (t) => {
  let fakeNow = 100_000;
  t.mock.method(performance, 'now', () => fakeNow);

  const { origin } = await startRoomServer(t);
  const alma = await joinRoomClient(t, origin, 'Alma');
  const beto = await joinRoomClient(t, origin, 'Beto');

  // 1. Room message
  fakeNow += 500;
  alma.send({ type: 'chat', text: 'Hello plaza!' });
  const roomMsgA = await alma.nextPacket('chat');
  const roomMsgB = await beto.nextPacket('chat');
  assert.equal(typeof roomMsgA.messageId, 'string');
  assert.ok(roomMsgA.messageId.length > 0);
  assert.equal(roomMsgB.messageId, roomMsgA.messageId);

  // 2. Nearby message
  fakeNow += 500;
  alma.send({ type: 'chat', text: 'Hello nearby!', scope: 'nearby' });
  const nearbyMsgA = await alma.nextPacket('chat');
  const nearbyMsgB = await beto.nextPacket('chat');
  assert.equal(typeof nearbyMsgA.messageId, 'string');
  assert.equal(nearbyMsgB.messageId, nearbyMsgA.messageId);
  assert.notEqual(nearbyMsgA.messageId, roomMsgA.messageId);

  // 3. Direct message
  fakeNow += 500;
  alma.send({ type: 'chat', text: 'Secret DM', to: beto.welcome.self.id });
  const dmMsgA = await alma.nextPacket('chat');
  const dmMsgB = await beto.nextPacket('chat');
  assert.equal(typeof dmMsgA.messageId, 'string');
  assert.equal(dmMsgB.messageId, dmMsgA.messageId);
  assert.notEqual(dmMsgA.messageId, roomMsgA.messageId);
  assert.notEqual(dmMsgA.messageId, nearbyMsgA.messageId);

  // Toggle reactions on the room message
  fakeNow += 300;
  alma.send({ type: 'chat_react', messageId: roomMsgA.messageId, emoji: '❤️' });
  const react1A = await alma.nextPacket('chat_react');
  const react1B = await beto.nextPacket('chat_react');
  assert.deepEqual(react1A, {
    type: 'chat_react',
    messageId: roomMsgA.messageId,
    emoji: '❤️',
    id: alma.welcome.self.id,
    active: true,
  });
  assert.deepEqual(react1B, react1A);
  assert.equal('reactions' in react1A, false, 'chat_react must broadcast delta only');

  fakeNow += 300;
  beto.send({ type: 'chat_react', messageId: roomMsgA.messageId, emoji: '❤️' });
  const react2A = await alma.nextPacket('chat_react');
  const react2B = await beto.nextPacket('chat_react');
  assert.deepEqual(react2A, {
    type: 'chat_react',
    messageId: roomMsgA.messageId,
    emoji: '❤️',
    id: beto.welcome.self.id,
    active: true,
  });
  assert.deepEqual(react2B, react2A);

  // Late joiner sees compact projected reaction summaries in welcome.history
  const carla = await joinRoomClient(t, origin, 'Carla');
  assert.equal(carla.welcome.history.length, 1);
  assert.equal(carla.welcome.history[0].messageId, roomMsgA.messageId);
  assert.deepEqual(carla.welcome.history[0].reactions, {
    '❤️': { count: 2 },
  });

  // Toggling off broadcasts active: false delta and removes emoji when count reaches zero
  fakeNow += 300;
  alma.send({ type: 'chat_react', messageId: roomMsgA.messageId, emoji: '❤️' });
  const react3 = await alma.nextPacket('chat_react');
  await beto.nextPacket('chat_react');
  assert.deepEqual(react3, {
    type: 'chat_react',
    messageId: roomMsgA.messageId,
    emoji: '❤️',
    id: alma.welcome.self.id,
    active: false,
  });

  fakeNow += 300;
  beto.send({ type: 'chat_react', messageId: roomMsgA.messageId, emoji: '❤️' });
  const react4 = await beto.nextPacket('chat_react');
  assert.deepEqual(react4, {
    type: 'chat_react',
    messageId: roomMsgA.messageId,
    emoji: '❤️',
    id: beto.welcome.self.id,
    active: false,
  });

  const diego = await joinRoomClient(t, origin, 'Diego');
  assert.deepEqual(diego.welcome.history[0].reactions, {});
});

test('server enforces DM/nearby audience isolation, block rejection, emoji allowlist, rate limit, and history eviction cleanup', async (t) => {
  let fakeNow = 200_000;
  t.mock.method(performance, 'now', () => fakeNow);

  const { origin } = await startRoomServer(t);
  const alma = await joinRoomClient(t, origin, 'Alma');
  const beto = await joinRoomClient(t, origin, 'Beto');
  const carla = await joinRoomClient(t, origin, 'Carla');

  // DM reaction syncs only between Alma and Beto, never Carla
  fakeNow += 500;
  alma.send({ type: 'chat', text: 'DM for Beto', to: beto.welcome.self.id });
  const dm = await alma.nextPacket('chat');
  await beto.nextPacket('chat');

  // Carla cannot react to Alma/Beto's DM
  fakeNow += 300;
  carla.send({ type: 'chat_react', messageId: dm.messageId, emoji: '🎉' });
  // Invalid emoji from Alma is ignored
  alma.send({ type: 'chat_react', messageId: dm.messageId, emoji: '💩' });

  // Valid DM reaction from Beto reaches Alma and Beto only
  fakeNow += 300;
  beto.send({ type: 'chat_react', messageId: dm.messageId, emoji: '🎉' });
  const dmReactAlma = await alma.nextPacket('chat_react');
  const dmReactBeto = await beto.nextPacket('chat_react');
  assert.deepEqual(dmReactAlma, {
    type: 'chat_react',
    messageId: dm.messageId,
    emoji: '🎉',
    id: beto.welcome.self.id,
    active: true,
  });
  assert.deepEqual(dmReactBeto, dmReactAlma);
  assert.equal('reactions' in dmReactAlma, false, 'DM chat_react must broadcast delta only');
  await delay(40);
  assert.equal(
    carla.inbox.some((p) => p.type === 'chat_react'),
    false,
    'third-party visitor must not receive DM chat_react',
  );

  // Blocking rejects DM reactions in both directions with chat_error: reaction_blocked
  beto.send({ type: 'block_peer', targetId: alma.welcome.self.id, blocked: true });
  await beto.nextPacket('block_peer');
  fakeNow += 300;
  alma.send({ type: 'chat_react', messageId: dm.messageId, emoji: '🔥' });
  beto.send({ type: 'chat_react', messageId: dm.messageId, emoji: '🔥' });
  const almaBlockErr = await alma.nextPacket('chat_error');
  const betoBlockErr = await beto.nextPacket('chat_error');
  assert.equal(almaBlockErr.code, 'reaction_blocked');
  assert.equal(betoBlockErr.code, 'reaction_blocked');
  await delay(40);
  assert.equal(
    alma.inbox.some((p) => p.type === 'chat_react'),
    false,
    'DM reaction must be rejected when recipient blocked sender',
  );
  assert.equal(
    beto.inbox.some((p) => p.type === 'chat_react'),
    false,
    'DM reaction must be rejected when sender blocked recipient',
  );

  // Room reaction tracking keeps 80 messages while welcome.history stays capped at 30
  let firstMessageId = '';
  let secondMessageId = '';
  for (let i = 1; i <= 80; i += 1) {
    fakeNow += 500;
    carla.send({ type: 'chat', text: `Room #${i}` });
    const msg = await carla.nextPacket('chat');
    if (i === 1) firstMessageId = msg.messageId;
    if (i === 2) secondMessageId = msg.messageId;
  }
  const historyWatcher = await joinRoomClient(t, origin, 'Watcher');
  assert.equal(
    historyWatcher.welcome.history.length,
    30,
    'welcome.history must remain capped at 30 messages',
  );
  historyWatcher.ws.close();

  // Message #1 is still reactable at 80 messages (even though evicted from 30-message welcome.history)
  fakeNow += 500;
  carla.send({ type: 'chat_react', messageId: firstMessageId, emoji: '👏' });
  const reactAt80 = await carla.nextPacket('chat_react');
  assert.equal(reactAt80.messageId, firstMessageId);
  assert.equal(reactAt80.active, true);

  // 81st room message evicts message #1 -> returns chat_error: reaction_expired; message #2 stays reactable
  fakeNow += 500;
  carla.send({ type: 'chat', text: 'Room #81' });
  await carla.nextPacket('chat');
  fakeNow += 500;
  carla.send({ type: 'chat_react', messageId: firstMessageId, emoji: '👏' });
  const expiredErr = await carla.nextPacket('chat_error');
  assert.equal(expiredErr.code, 'reaction_expired');
  fakeNow += 500;
  carla.send({ type: 'chat_react', messageId: secondMessageId, emoji: '🔥' });
  const secondReact = await carla.nextPacket('chat_react');
  assert.equal(secondReact.messageId, secondMessageId);

  // Rate-limiting burst on chat_react emits chat_error: reaction_rate_limited
  fakeNow += 2_000;
  carla.send({ type: 'chat', text: 'Rate limit target' });
  const targetMsg = await carla.nextPacket('chat');
  const emojis = ['👋', '👏', '🎉', '❤️', '😊', '😂', '🔥', '✨'];
  for (const emoji of emojis) {
    carla.send({ type: 'chat_react', messageId: targetMsg.messageId, emoji });
  }
  await delay(60);
  const receivedReacts = carla.inbox.filter(
    (p) => p.type === 'chat_react' && p.messageId === targetMsg.messageId,
  );
  const rateLimitErrors = carla.inbox.filter(
    (p) => p.type === 'chat_error' && p.code === 'reaction_rate_limited',
  );
  assert.equal(receivedReacts.length, 6, 'chat_react token bucket must cap burst at 6');
  assert.equal(rateLimitErrors.length, 2, 'rate-limited reactions must emit chat_error packets');
});

test('createChatChannelStore.applyReaction updates buffered messages in place without incrementing unread', () => {
  const store = createChatChannelStore({ limit: 3 });
  store.setActiveTab('dm', { chatOpen: false });

  store.addMessage(
    { messageId: 'm1', id: 'p1', name: 'Alma', text: 'Room line', timestamp: 100, scope: 'room' },
    { isRemoteLive: true, chatOpen: false },
  );
  assert.equal(store.getTotalUnread(), 1);

  const res = store.applyReaction('m1', { '❤️': { count: 2, selfReacted: false } });
  assert.equal(res.updated, true);
  assert.equal(res.channel, 'room');
  assert.equal(res.isVisibleInActiveTab, false);
  assert.equal(store.getTotalUnread(), 1, 'applyReaction must never increment unread');
  assert.deepEqual(store.getMessageById('m1').reactions, {
    '❤️': { count: 2, selfReacted: false },
  });

  // applyReactionDelta updates counts and selfReacted in place without incrementing unread
  const deltaAdd = store.applyReactionDelta(
    'm1',
    { emoji: '❤️', id: 'self-1', active: true },
    { selfId: 'self-1' },
  );
  assert.equal(deltaAdd.updated, true);
  assert.equal(store.getTotalUnread(), 1, 'applyReactionDelta must never increment unread');
  assert.deepEqual(store.getMessageById('m1').reactions, {
    '❤️': { count: 3, selfReacted: true, peerIds: ['self-1'] },
  });

  const deltaRemoveSelf = store.applyReactionDelta(
    'm1',
    { emoji: '❤️', id: 'self-1', active: false },
    { selfId: 'self-1' },
  );
  assert.equal(deltaRemoveSelf.updated, true);
  assert.deepEqual(store.getMessageById('m1').reactions, {
    '❤️': { count: 2, selfReacted: false },
  });

  // Evicting m1 removes it from messageId index
  store.addMessage({ messageId: 'm2', id: 'p1', text: '2', timestamp: 101, scope: 'room' });
  store.addMessage({ messageId: 'm3', id: 'p1', text: '3', timestamp: 102, scope: 'room' });
  store.addMessage({ messageId: 'm4', id: 'p1', text: '4', timestamp: 103, scope: 'room' });
  assert.equal(store.getMessageById('m1'), null);
  assert.equal(store.applyReaction('m1', { '🔥': { count: 1 } }).updated, false);
  assert.equal(
    store.applyReactionDelta('m1', { emoji: '🔥', id: 'p2', active: true }).updated,
    false,
  );
});

test('populateChatLine and syncChatLineReactions render accessible controls, omit zero counts, and refresh locale', () => {
  const prevLocale = getLocale();
  try {
    setLocale('en');
    const doc = createFakeDom();
    const chatLog = doc.createElement('ol');
    const line = doc.createElement('li');
    chatLog.append(line);
    const clicked = [];

    populateChatLine(
      line,
      {
        messageId: 'msg-42',
        id: 'peer-1',
        name: 'Elena',
        color: '#ff9900',
        text: 'Welcome!',
        timestamp: 1_700_000_000_000,
        reactions: {
          '❤️': { count: 2, selfReacted: true },
          '🔥': { count: 0 },
        },
      },
      {
        selfId: 'self-1',
        selfName: 'Alex',
        others: new Map(),
        t: realT,
        formatChatTime: () => '1:00 PM',
        onReact: (messageId, emoji) => clicked.push({ messageId, emoji }),
        doc,
      },
    );

    assert.equal(line.dataset.messageId, 'msg-42');
    const quickBtns = line.querySelectorAll('.chat-react-btn');
    assert.equal(quickBtns.length, QUICK_REACTION_EMOJIS.length);
    const heartQuick = quickBtns.find((btn) => btn.dataset.reactEmoji === '❤️');
    assert.equal(heartQuick.getAttribute('aria-pressed'), 'true');
    assert.match(heartQuick.className, /\btarget-min\b/);
    assert.match(heartQuick.getAttribute('aria-label'), /Remove Red heart reaction/);

    // Only ❤️ pill is visible with count 2; zero-count 🔥 pill is omitted
    const pills = line.querySelectorAll('.chat-reaction-pill');
    assert.equal(pills.length, 1);
    assert.equal(pills[0].dataset.reactEmoji, '❤️');
    assert.equal(pills[0].dataset.reactCount, '2');
    assert.equal(pills[0].getAttribute('aria-pressed'), 'true');
    assert.match(pills[0].className, /\bis-self\b/);
    assert.match(pills[0].className, /\btarget-min\b/);

    pills[0].listeners.click({ stopPropagation() {} });
    assert.deepEqual(clicked, [{ messageId: 'msg-42', emoji: '❤️' }]);

    // Locale switch updates aria-labels to Korean
    setLocale('ko');
    refreshChatLogLocale(chatLog, {
      t: realT,
      formatChatTime: () => '오후 1:00',
      locale: 'ko',
    });
    assert.match(heartQuick.getAttribute('aria-label'), /빨간 하트 반응 취소/);
    assert.match(pills[0].getAttribute('aria-label'), /빨간 하트, 반응 2개, 선택됨/);

    // Removing all reactions hides the pills container
    syncChatLineReactions(
      line,
      {},
      {
        t: realT,
        onReact: (messageId, emoji) => clicked.push({ messageId, emoji }),
        doc,
      },
    );
    assert.equal(line.querySelectorAll('.chat-reaction-pill').length, 0);
    assert.equal(line.querySelectorAll('.chat-reactions')[0].hidden, true);
  } finally {
    setLocale(prevLocale);
  }
});

test('hud-session chat_react patches DOM in place and never increments unread, scrolledUpUnreadCount, audio, or background alerts', () => {
  function extractFunction(name) {
    const re = new RegExp(`function ${name}\\([\\s\\S]*?\\n {2}\\}`);
    const match = hudSessionJs.match(re);
    assert.ok(match, `expected function ${name}() in src/hud-session.js`);
    return match[0];
  }

  const doc = createFakeDom();
  const chatLog = doc.createElement('ol');
  Object.defineProperty(chatLog, 'childElementCount', { get: () => chatLog.children.length });
  Object.defineProperty(chatLog, 'scrollHeight', { get: () => 400 });
  chatLog.scrollTop = 0;
  chatLog.clientHeight = 100;

  const chatBody = { hidden: false };
  const chatEmpty = { hidden: false, textContent: '' };
  const chatChannels = createChatChannelStore();
  const audioAlerts = [];
  const bgAlerts = [];
  let unreadUpdates = 0;

  const src = [
    'let scrolledUpUnreadCount = 0;',
    'let chatLogDirty = false;',
    'let chatScrollRafId = null;',
    'const renderedChatLinesByChannel = { room: [], nearby: [], dm: [] };',
    'const renderedChatLinesById = new Map();',
    extractFunction('chatMessageKey'),
    extractFunction('clearRenderedChatLines'),
    extractFunction('rebuildRenderedChatLines'),
    extractFunction('findRenderedChatLineById'),
    extractFunction('applyChatReactionPacket'),
    extractFunction('applyChatReactionUpdates'),
    extractFunction('makeChatCtx'),
    extractFunction('say'),
    extractFunction('replayChatHistory'),
    'function getState() { return { scrolledUpUnreadCount, chatLogDirty, unreadUpdates }; }',
  ].join('\n');

  const sandbox = {
    document: doc,
    chatLog,
    chatBody,
    chatEmpty,
    chatChannels,
    renderedChatKeys: new Set(),
    blockedPeers: new Set(),
    others: new Map([['p1', { id: 'p1', name: 'Elena' }]]),
    self: { id: 'self-1', name: 'Alex' },
    chatAlertsEnabled: true,
    quietMode: false,
    cocoAudio: { playChatAlert: (kind) => audioAlerts.push(kind) },
    backgroundAlerts: { recordBackgroundChat: (entry) => bgAlerts.push(entry) },
    world: { showBubble() {}, showLocalBubble() {} },
    announcer: { announcePolite() {} },
    t: realT,
    formatChatTime: () => '1:00 PM',
    getMentionNames: () => buildMentionNames('Alex', []),
    startDirectMessage() {},
    reportUnavailableDm() {},
    updateUnread: () => {
      unreadUpdates += 1;
    },
    updateChatJumpLatest() {},
    resetScrolledUpUnread() {},
    scheduleChatScrollToBottom() {},
    isChatLogNearBottom: () => isChatNearBottom(chatLog, CHAT_SCROLL_BOTTOM_THRESHOLD),
    renderChatLogForActiveTab() {},
    populateChatLine: (line, payload, ctx) => populateChatLine(line, payload, { ...ctx, doc }),
    renderChatHistoryFragment: (entries, ctx) =>
      renderChatHistoryFragment(entries, { ...ctx, doc }),
    syncChatLineReactions: (line, reactions, ctx) =>
      syncChatLineReactions(line, reactions, { ...ctx, doc }),
    shouldAutoScrollChat,
    tokenizeChatText,
    resolveChatBubbleTarget,
    get unreadUpdates() {
      return unreadUpdates;
    },
  };

  vm.runInNewContext(src, sandbox);

  // Add a room message while chat is open
  sandbox.say({
    messageId: 'm-live-1',
    id: 'p1',
    name: 'Elena',
    color: '#ff9900',
    text: 'Hello!',
    ts: 1000,
  });
  const initialUnread = chatChannels.getTotalUnread();
  const initialScrolledUp = sandbox.getState().scrolledUpUnreadCount;
  const initialAudioCount = audioAlerts.length;
  const initialBgCount = bgAlerts.length;

  // Receive remote chat_react delta while open -> patches DOM in place, zero alerts
  const patched = sandbox.applyChatReactionPacket({
    type: 'chat_react',
    messageId: 'm-live-1',
    emoji: '🎉',
    id: 'p1',
    active: true,
  });
  assert.equal(patched, true);
  assert.equal(chatLog.children.length, 1);
  const initialPills = chatLog.children[0].querySelectorAll('.chat-reaction-pill');
  assert.equal(initialPills.length, 1);
  assert.equal(initialPills[0].dataset.reactCount, '1');
  assert.equal(initialPills[0].getAttribute('aria-pressed'), 'false');
  assert.equal(chatChannels.getTotalUnread(), initialUnread);
  assert.equal(sandbox.getState().scrolledUpUnreadCount, initialScrolledUp);
  assert.equal(audioAlerts.length, initialAudioCount);
  assert.equal(bgAlerts.length, initialBgCount);

  // Receive self chat_react delta while chat is collapsed -> sets dirty, zero unread/audio
  chatBody.hidden = true;
  sandbox.applyChatReactionPacket({
    type: 'chat_react',
    messageId: 'm-live-1',
    emoji: '🎉',
    id: 'self-1',
    active: true,
  });
  assert.equal(sandbox.getState().chatLogDirty, true);
  assert.deepEqual(chatChannels.getMessageById('m-live-1').reactions, {
    '🎉': { count: 2, selfReacted: true, peerIds: ['p1', 'self-1'] },
  });
  assert.equal(chatChannels.getTotalUnread(), initialUnread);
  assert.equal(audioAlerts.length, initialAudioCount);
  assert.equal(bgAlerts.length, initialBgCount);

  // Reconnect replayChatHistory updates aggregated reactions without duplicating lines
  chatBody.hidden = false;
  sandbox.replayChatHistory([
    {
      messageId: 'm-live-1',
      id: 'p1',
      name: 'Elena',
      color: '#ff9900',
      text: 'Hello!',
      ts: 1000,
      reactions: { '🎉': { count: 2, selfReacted: true }, '🔥': { count: 1 } },
    },
  ]);
  assert.equal(chatLog.children.length, 1, 'reconnect replay must not duplicate lines');
  assert.equal(chatLog.children[0].querySelectorAll('.chat-reaction-pill').length, 2);

  // Applying block_peer reactionUpdates patches pills in place with zero unread/audio/bg alerts
  const blockUpdated = sandbox.applyChatReactionUpdates({
    'm-live-1': { '🎉': { count: 1, selfReacted: true } },
  });
  assert.equal(blockUpdated, 1);
  const pillsAfterBlock = chatLog.children[0].querySelectorAll('.chat-reaction-pill');
  assert.equal(pillsAfterBlock.length, 1);
  assert.equal(pillsAfterBlock[0].dataset.reactEmoji, '🎉');
  assert.equal(pillsAfterBlock[0].dataset.reactCount, '1');
  assert.equal(pillsAfterBlock[0].getAttribute('aria-pressed'), 'true');
  assert.equal(chatChannels.getTotalUnread(), initialUnread);
  assert.equal(sandbox.getState().scrolledUpUnreadCount, initialScrolledUp);
  assert.equal(audioAlerts.length, initialAudioCount);
  assert.equal(bgAlerts.length, initialBgCount);
});

test('welcome.history stays under 16 KiB and chat_react stays delta-only across 30 messages, 12 emojis, and 100 churned visitors', async (t) => {
  let fakeNow = 300_000;
  t.mock.method(performance, 'now', () => fakeNow);

  const { origin } = await startRoomServer(t);
  const anchor = await joinRoomClient(t, origin, 'Anchor');
  const emojis = CHAT_REACTION_EMOJIS.map((item) => item.emoji);
  const messageIds = [];
  for (let i = 0; i < 30; i += 1) {
    fakeNow += 500;
    anchor.send({ type: 'chat', text: `Plaza message #${i + 1}` });
    const msg = await anchor.nextPacket('chat');
    messageIds.push(msg.messageId);
  }

  let departedId = '';
  for (let v = 0; v < 100; v += 1) {
    const visitor = await joinRoomClient(t, origin, `Visitor${v}`);
    if (v === 0) departedId = visitor.welcome.self.id;
    for (const msgId of messageIds) {
      for (let offset = 0; offset < emojis.length; offset += 5) {
        fakeNow += 2_000;
        const chunk = emojis.slice(offset, offset + 5);
        for (const emoji of chunk) {
          visitor.send({ type: 'chat_react', messageId: msgId, emoji });
        }
        for (let e = 0; e < chunk.length; e += 1) {
          await visitor.nextPacket('chat_react');
        }
      }
    }
    visitor.send({ type: 'leave' });
    await once(visitor.ws, 'close');
    anchor.inbox.length = 0;
  }

  const lateJoiner = await joinRoomClient(t, origin, 'LateJoiner');
  const historyJson = JSON.stringify(lateJoiner.welcome.history);
  const historyBytes = Buffer.byteLength(historyJson, 'utf8');
  assert.ok(
    historyBytes < 16 * 1024,
    `welcome.history must stay below 16 KiB (got ${historyBytes} bytes)`,
  );
  assert.equal(lateJoiner.welcome.history.length, 30);
  for (const entry of lateJoiner.welcome.history) {
    for (const emoji of emojis) {
      assert.deepEqual(entry.reactions[emoji], { count: 100 });
    }
  }
  assert.equal(
    historyJson.includes(departedId),
    false,
    'welcome.history must not leak departed reactor UUIDs',
  );

  // Blocking a departed visitor does not retroactively subtract anonymous departed counts
  lateJoiner.send({ type: 'block_peer', targetId: departedId, blocked: true });
  const departedBlockAck = await lateJoiner.nextPacket('block_peer');
  assert.deepEqual(departedBlockAck, {
    type: 'block_peer',
    targetId: departedId,
    blocked: true,
  });

  // Live chat_react broadcast omits full reactions map and stays near ~145 bytes
  fakeNow += 2_000;
  lateJoiner.send({ type: 'chat_react', messageId: messageIds[0], emoji: '❤️' });
  const liveReact = await lateJoiner.nextPacket('chat_react');
  assert.deepEqual(liveReact, {
    type: 'chat_react',
    messageId: messageIds[0],
    emoji: '❤️',
    id: lateJoiner.welcome.self.id,
    active: true,
  });
  assert.equal('reactions' in liveReact, false);
  const reactBytes = Buffer.byteLength(JSON.stringify(liveReact), 'utf8');
  assert.ok(
    reactBytes < 200,
    `chat_react delta packet must stay compact (got ${reactBytes} bytes)`,
  );
});

test('block_peer returns projected reactionUpdates for room and eligible scoped messages and filters resumed welcome.history', async (t) => {
  let fakeNow = 400_000;
  t.mock.method(performance, 'now', () => fakeNow);

  const { origin } = await startRoomServer(t);
  const alma = await joinRoomClient(t, origin, 'Alma');
  const beto = await joinRoomClient(t, origin, 'Beto');
  const carla = await joinRoomClient(t, origin, 'Carla');

  // Alma posts a room message and a DM to Beto
  fakeNow += 500;
  alma.send({ type: 'chat', text: 'Shared plaza message' });
  const roomMsg = await alma.nextPacket('chat');
  await beto.nextPacket('chat');
  await carla.nextPacket('chat');

  fakeNow += 500;
  alma.send({ type: 'chat', text: 'Private DM', to: beto.welcome.self.id });
  const dmMsg = await alma.nextPacket('chat');
  await beto.nextPacket('chat');

  // Alma, Beto, and Carla react on roomMsg; Beto reacts on dmMsg
  fakeNow += 500;
  alma.send({ type: 'chat_react', messageId: roomMsg.messageId, emoji: '❤️' });
  await alma.nextPacket('chat_react');
  await beto.nextPacket('chat_react');
  await carla.nextPacket('chat_react');

  fakeNow += 500;
  beto.send({ type: 'chat_react', messageId: roomMsg.messageId, emoji: '❤️' });
  await alma.nextPacket('chat_react');
  await beto.nextPacket('chat_react');
  await carla.nextPacket('chat_react');

  fakeNow += 500;
  beto.send({ type: 'chat_react', messageId: roomMsg.messageId, emoji: '🔥' });
  await alma.nextPacket('chat_react');
  await beto.nextPacket('chat_react');
  await carla.nextPacket('chat_react');

  fakeNow += 500;
  carla.send({ type: 'chat_react', messageId: roomMsg.messageId, emoji: '❤️' });
  await alma.nextPacket('chat_react');
  await beto.nextPacket('chat_react');
  await carla.nextPacket('chat_react');

  fakeNow += 500;
  beto.send({ type: 'chat_react', messageId: dmMsg.messageId, emoji: '🎉' });
  await alma.nextPacket('chat_react');
  await beto.nextPacket('chat_react');

  // Alma blocks Beto -> receives projected updates for both roomMsg and dmMsg
  alma.send({ type: 'block_peer', targetId: beto.welcome.self.id, blocked: true });
  const almaBlockAck = await alma.nextPacket('block_peer');
  assert.equal(almaBlockAck.blocked, true);
  assert.deepEqual(almaBlockAck.reactionUpdates, {
    [roomMsg.messageId]: { '❤️': { count: 2, selfReacted: true } },
    [dmMsg.messageId]: {},
  });

  // Carla blocks Beto -> receives projected update for roomMsg ONLY, never Alma/Beto's DM
  carla.send({ type: 'block_peer', targetId: beto.welcome.self.id, blocked: true });
  const carlaBlockAck = await carla.nextPacket('block_peer');
  assert.equal(carlaBlockAck.blocked, true);
  assert.deepEqual(carlaBlockAck.reactionUpdates, {
    [roomMsg.messageId]: { '❤️': { count: 2, selfReacted: true } },
  });
  assert.equal(
    dmMsg.messageId in carlaBlockAck.reactionUpdates,
    false,
    'third-party block_peer must never leak DM messageId or reactions',
  );

  // Alma unblocks Beto -> restores Beto's reactions on both roomMsg and dmMsg
  fakeNow += 1_000;
  alma.send({ type: 'block_peer', targetId: beto.welcome.self.id, blocked: false });
  const almaUnblockAck = await alma.nextPacket('block_peer');
  assert.equal(almaUnblockAck.blocked, false);
  assert.deepEqual(almaUnblockAck.reactionUpdates, {
    [roomMsg.messageId]: {
      '❤️': { count: 3, selfReacted: true },
      '🔥': { count: 1 },
    },
    [dmMsg.messageId]: {
      '🎉': { count: 1 },
    },
  });

  // Carla reconnects with resumeToken while still blocking Beto -> welcome.history excludes Beto
  const carlaResume = carla.welcome.resumeToken;
  const closed = once(carla.ws, 'close');
  carla.ws.terminate();
  await closed;

  const resumed = await joinRoomClient(t, origin, 'Carla', { resumeToken: carlaResume });
  assert.equal(resumed.welcome.resumed, true);
  assert.deepEqual(resumed.welcome.history[0].reactions, {
    '❤️': { count: 2 },
  });
  await resumed.close();
});

test('populateChatLine renders inline action row with .chat-react-trigger beside .chat-reply-btn, auto-closes on click, and refreshes locale', () => {
  const prevLocale = getLocale();
  try {
    setLocale('en');
    const doc = createFakeDom();
    const chatLog = doc.createElement('ol');
    const dmLine = doc.createElement('li');
    chatLog.append(dmLine);
    const reacted = [];

    populateChatLine(
      dmLine,
      {
        messageId: 'dm-1',
        id: 'peer-2',
        name: 'Elena',
        color: '#ff9900',
        text: 'Meet at the fountain?',
        timestamp: 1_700_000_000_000,
        dm: true,
      },
      {
        selfId: 'self-1',
        selfName: 'Alex',
        others: new Map([['peer-2', { id: 'peer-2', name: 'Elena' }]]),
        t: realT,
        formatChatTime: () => '1:00 PM',
        onReact: (messageId, emoji) => reacted.push({ messageId, emoji }),
        doc,
      },
    );

    const body = dmLine.querySelectorAll('.chat-line-body')[0];
    const actions = dmLine.querySelectorAll('.chat-line-actions')[0];
    assert.ok(body, 'expected .chat-line-body on message row');
    assert.ok(actions, 'expected .chat-line-actions beside .chat-line-body');
    assert.equal(actions.children.length, 2);
    assert.match(actions.children[0].className, /\bchat-reply-btn\b/);
    assert.match(actions.children[1].className, /\bchat-react-trigger\b/);

    const trigger = actions.children[1];
    assert.match(trigger.className, /\btarget-min\b/);
    assert.equal(trigger.getAttribute('aria-expanded'), 'false');
    assert.equal(trigger.getAttribute('aria-label'), 'Add reaction');

    // Simulate opening the reaction picker and clicking a quick reaction button
    dmLine.classList.add('is-react-open');
    trigger.setAttribute('aria-expanded', 'true');
    const heartBtn = dmLine
      .querySelectorAll('.chat-react-btn')
      .find((btn) => btn.dataset.reactEmoji === '❤️');
    assert.ok(heartBtn, 'expected heart quick reaction button');
    let blurred = false;
    heartBtn.blur = () => {
      blurred = true;
    };
    heartBtn.listeners.click({ detail: 1, stopPropagation() {} });
    assert.deepEqual(reacted, [{ messageId: 'dm-1', emoji: '❤️' }]);
    assert.equal(blurred, true);
    assert.equal(dmLine.classList.contains('is-react-open'), false);
    assert.equal(trigger.getAttribute('aria-expanded'), 'false');

    // Locale refresh updates trigger aria-label and title to Korean
    setLocale('ko');
    refreshChatLogLocale(chatLog, {
      t: realT,
      formatChatTime: () => '오후 1:00',
      locale: 'ko',
    });
    assert.equal(trigger.getAttribute('aria-label'), '반응 추가');
    assert.equal(trigger.getAttribute('title'), '반응 추가');
  } finally {
    setLocale(prevLocale);
  }
});

test('applyChatReactionPacket scrolls #chat-log to bottom when near bottom and pills unhide, but never when scrolled up', () => {
  function extractFunction(name) {
    const re = new RegExp(`function ${name}\\([\\s\\S]*?\\n {2}\\}`);
    const match = hudSessionJs.match(re);
    assert.ok(match, `expected function ${name}() in src/hud-session.js`);
    return match[0];
  }

  const doc = createFakeDom();
  const chatLog = doc.createElement('ol');
  Object.defineProperty(chatLog, 'childElementCount', { get: () => chatLog.children.length });
  let fakeScrollHeight = 200;
  Object.defineProperty(chatLog, 'scrollHeight', { get: () => fakeScrollHeight });
  chatLog.clientHeight = 100;
  chatLog.scrollTop = 100; // pinned at bottom

  const chatBody = { hidden: false };
  const chatEmpty = { hidden: false, textContent: '' };
  const chatChannels = createChatChannelStore();
  let scrollCalls = 0;

  const src = [
    'let scrolledUpUnreadCount = 0;',
    'let chatLogDirty = false;',
    'let chatScrollRafId = null;',
    'const renderedChatLinesByChannel = { room: [], nearby: [], dm: [] };',
    'const renderedChatLinesById = new Map();',
    extractFunction('chatMessageKey'),
    extractFunction('clearRenderedChatLines'),
    extractFunction('rebuildRenderedChatLines'),
    extractFunction('findRenderedChatLineById'),
    extractFunction('applyChatReactionPacket'),
    extractFunction('makeChatCtx'),
    extractFunction('say'),
  ].join('\n');

  const sandbox = {
    document: doc,
    chatLog,
    chatBody,
    chatEmpty,
    chatChannels,
    renderedChatKeys: new Set(),
    blockedPeers: new Set(),
    others: new Map([['p1', { id: 'p1', name: 'Elena' }]]),
    self: { id: 'self-1', name: 'Alex' },
    chatAlertsEnabled: false,
    quietMode: false,
    cocoAudio: { playChatAlert() {} },
    backgroundAlerts: { recordBackgroundChat() {} },
    world: { showBubble() {}, showLocalBubble() {} },
    announcer: { announcePolite() {} },
    t: realT,
    formatChatTime: () => '1:00 PM',
    getMentionNames: () => buildMentionNames('Alex', []),
    startDirectMessage() {},
    reportUnavailableDm() {},
    updateUnread() {},
    updateChatJumpLatest() {},
    resetScrolledUpUnread() {},
    scheduleChatScrollToBottom: () => {
      scrollCalls += 1;
    },
    isChatLogNearBottom: () => isChatNearBottom(chatLog, CHAT_SCROLL_BOTTOM_THRESHOLD),
    renderChatLogForActiveTab() {},
    populateChatLine: (line, payload, ctx) => populateChatLine(line, payload, { ...ctx, doc }),
    syncChatLineReactions: (line, reactions, ctx) =>
      syncChatLineReactions(line, reactions, { ...ctx, doc }),
    shouldAutoScrollChat,
    tokenizeChatText,
    resolveChatBubbleTarget,
  };

  vm.runInNewContext(src, sandbox);

  sandbox.say({
    messageId: 'm-scroll-1',
    id: 'p1',
    name: 'Elena',
    color: '#ff9900',
    text: 'Latest message',
    ts: 1000,
  });
  scrollCalls = 0;

  // Near bottom: first reaction unhides .chat-reactions -> schedules scroll to bottom
  sandbox.applyChatReactionPacket({
    type: 'chat_react',
    messageId: 'm-scroll-1',
    emoji: '❤️',
    id: 'p1',
    active: true,
  });
  assert.equal(
    scrollCalls,
    1,
    'should scroll to bottom when first reaction unhides pills near bottom',
  );

  // Near bottom: second reaction changes scrollHeight -> schedules scroll to bottom
  fakeScrollHeight = 228;
  sandbox.applyChatReactionPacket({
    type: 'chat_react',
    messageId: 'm-scroll-1',
    emoji: '🔥',
    id: 'p1',
    active: true,
  });
  assert.equal(scrollCalls, 1, 'unchanged scrollHeight during sync does not re-scroll');

  // Simulate scrolled up (not near bottom): even unhiding pills must NOT auto-scroll
  sandbox.say({
    messageId: 'm-scroll-2',
    id: 'p1',
    name: 'Elena',
    color: '#ff9900',
    text: 'Another message',
    ts: 2000,
  });
  chatLog.scrollTop = 0; // scrolled far above bottom
  scrollCalls = 0;
  sandbox.applyChatReactionPacket({
    type: 'chat_react',
    messageId: 'm-scroll-2',
    emoji: '🎉',
    id: 'p1',
    active: true,
  });
  assert.equal(scrollCalls, 0, 'must not auto-scroll when user scrolled up');
});

test('hud-shell.css renders .chat-react-bar in normal flow without top: -14px clipping and exposes .chat-react-trigger', () => {
  assert.doesNotMatch(
    hudShellCss,
    /#chat-log li:first-child\s*\{[^}]*margin-top:\s*14px/,
    'first-child margin-top workaround should be removed',
  );
  const reactBarRule = hudShellCss.match(/(?:^|\n)\.chat-react-bar\s*\{([^}]+)\}/);
  assert.ok(reactBarRule, 'expected .chat-react-bar rule in src/hud-shell.css');
  assert.doesNotMatch(reactBarRule[1], /position:\s*absolute/);
  assert.doesNotMatch(reactBarRule[1], /top:\s*-14px/);
  assert.match(reactBarRule[1], /grid-column:\s*1 \/ -1/);
  assert.match(reactBarRule[1], /display:\s*none/);
  assert.match(
    hudShellCss,
    /#chat-log li\.is-react-open \.chat-react-bar\s*\{[^}]*display:\s*inline-flex/,
  );
  assert.match(
    hudShellCss,
    /#chat-log li:hover \.chat-react-trigger,\s*#chat-log li:focus-within \.chat-react-trigger,\s*#chat-log li\.is-react-open \.chat-react-trigger/,
  );
});

test('server tracks 80 nearby and 80 DM messages independently for reactions', async (t) => {
  let fakeNow = 500_000;
  t.mock.method(performance, 'now', () => fakeNow);

  const { origin } = await startRoomServer(t);
  const alma = await joinRoomClient(t, origin, 'Alma');
  const beto = await joinRoomClient(t, origin, 'Beto');

  let firstNearbyId = '';
  for (let i = 1; i <= 80; i += 1) {
    fakeNow += 500;
    alma.send({ type: 'chat', text: `Nearby #${i}`, scope: 'nearby' });
    const msg = await alma.nextPacket('chat');
    if (i === 1) firstNearbyId = msg.messageId;
  }

  let firstDmId = '';
  for (let i = 1; i <= 80; i += 1) {
    fakeNow += 500;
    alma.send({ type: 'chat', text: `DM #${i}`, to: beto.welcome.self.id });
    const msg = await alma.nextPacket('chat');
    if (i === 1) firstDmId = msg.messageId;
  }

  // 80 DMs must not evict nearby message #1, and DM #1 must remain reactable
  fakeNow += 1_000;
  alma.send({ type: 'chat_react', messageId: firstNearbyId, emoji: '👋' });
  const nearbyReact = await alma.nextPacket('chat_react');
  assert.equal(nearbyReact.messageId, firstNearbyId);

  fakeNow += 500;
  alma.send({ type: 'chat_react', messageId: firstDmId, emoji: '❤️' });
  const dmReact = await alma.nextPacket('chat_react');
  assert.equal(dmReact.messageId, firstDmId);

  // 81st nearby and 81st DM each evict their respective #1 message
  fakeNow += 500;
  alma.send({ type: 'chat', text: 'Nearby #81', scope: 'nearby' });
  await alma.nextPacket('chat');
  fakeNow += 500;
  alma.send({ type: 'chat_react', messageId: firstNearbyId, emoji: '👋' });
  const nearbyExpired = await alma.nextPacket('chat_error');
  assert.equal(nearbyExpired.code, 'reaction_expired');

  fakeNow += 500;
  alma.send({ type: 'chat', text: 'DM #81', to: beto.welcome.self.id });
  await alma.nextPacket('chat');
  fakeNow += 500;
  alma.send({ type: 'chat_react', messageId: firstDmId, emoji: '❤️' });
  const dmExpired = await alma.nextPacket('chat_error');
  assert.equal(dmExpired.code, 'reaction_expired');
});

test('reaction pills render singular ARIA copy and reactor-name tooltips with departed visitor fallback', () => {
  const prevLocale = getLocale();
  try {
    setLocale('en');
    const doc = createFakeDom();
    const chatLog = doc.createElement('ol');
    const line = doc.createElement('li');
    chatLog.append(line);

    populateChatLine(
      line,
      {
        messageId: 'msg-tooltip-1',
        id: 'peer-1',
        name: 'Elena',
        color: '#ff9900',
        text: 'Tooltip check!',
        timestamp: 1_700_000_000_000,
        reactions: {
          '❤️': { count: 1, selfReacted: true, peerIds: ['self-1'] },
          '🔥': { count: 1, selfReacted: false, peerIds: ['peer-1'] },
          '🎉': { count: 3, selfReacted: true, peerIds: ['self-1', 'peer-1', 'peer-departed'] },
        },
      },
      {
        selfId: 'self-1',
        selfName: 'Alex',
        others: new Map([['peer-1', { id: 'peer-1', name: 'Elena' }]]),
        t: realT,
        formatChatTime: () => '1:00 PM',
        doc,
      },
    );

    const pills = line.querySelectorAll('.chat-reaction-pill');
    assert.equal(pills.length, 3);

    const heartPill = pills.find((p) => p.dataset.reactEmoji === '❤️');
    assert.equal(heartPill.getAttribute('aria-label'), 'Red heart, 1 reaction, selected');
    assert.equal(heartPill.title, 'Alex');

    const firePill = pills.find((p) => p.dataset.reactEmoji === '🔥');
    assert.equal(firePill.getAttribute('aria-label'), 'Fire, 1 reaction');
    assert.equal(firePill.title, 'Elena');

    const partyPill = pills.find((p) => p.dataset.reactEmoji === '🎉');
    assert.equal(partyPill.getAttribute('aria-label'), 'Party popper, 3 reactions, selected');
    assert.equal(partyPill.title, 'Alex, Elena, Visitor');

    // Switching to Korean updates singular and plural pill ARIA labels cleanly
    setLocale('ko');
    refreshChatLogLocale(chatLog, {
      t: realT,
      formatChatTime: () => '오후 1:00',
      locale: 'ko',
    });
    assert.equal(heartPill.getAttribute('aria-label'), '빨간 하트, 반응 1개, 선택됨');
    assert.equal(firePill.getAttribute('aria-label'), '불꽃, 반응 1개');
    assert.equal(partyPill.getAttribute('aria-label'), '축하 폭죽, 반응 3개, 선택됨');

    // Syncing in Korean uses Korean generic visitor label for departed reactors
    syncChatLineReactions(
      line,
      {
        '🎉': { count: 2, selfReacted: false, peerIds: ['peer-1', 'peer-departed'] },
      },
      {
        selfId: 'self-1',
        selfName: 'Alex',
        others: new Map([['peer-1', { id: 'peer-1', name: 'Elena' }]]),
        t: realT,
        doc,
      },
    );
    const koPartyPill = line.querySelectorAll('.chat-reaction-pill')[0];
    assert.equal(koPartyPill.title, 'Elena, 방문자');
  } finally {
    setLocale(prevLocale);
  }
});

test('hud-session sendChatReaction shows offline status and chat_error maps reaction error codes', () => {
  const prevLocale = getLocale();
  try {
    setLocale('en');
    const sendFnMatch = hudSessionJs.match(/function sendChatReaction\([\s\S]*?\n {2}\}/);
    assert.ok(sendFnMatch, 'expected sendChatReaction() in src/hud-session.js');

    const statuses = [];
    const sent = [];
    const sandbox = {
      WebSocket: { OPEN: 1, CLOSED: 3 },
      socket: {
        readyState: 3,
        send(payload) {
          sent.push(payload);
        },
      },
      showChatStatus(msg) {
        statuses.push(msg);
      },
      t: realT,
    };

    vm.runInNewContext(sendFnMatch[0], sandbox);
    sandbox.sendChatReaction('msg-1', '❤️');
    assert.equal(sent.length, 0);
    assert.deepEqual(statuses, [realT('chat.reactionOffline')]);

    // When connected, sends chat_react without showing offline status
    sandbox.socket.readyState = 1;
    sandbox.sendChatReaction('msg-1', '❤️');
    assert.equal(sent.length, 1);
    assert.deepEqual(JSON.parse(sent[0]), { type: 'chat_react', messageId: 'msg-1', emoji: '❤️' });

    // Verify chat_error switch maps all three reaction error codes to localized status messages
    assert.match(
      hudSessionJs,
      /packet\.code === 'reaction_rate_limited'[\s\S]*?showChatStatus\(t\('chat\.reactionRateLimited'\)\)/,
    );
    assert.match(
      hudSessionJs,
      /packet\.code === 'reaction_expired'[\s\S]*?showChatStatus\(t\('chat\.reactionExpired'\)\)/,
    );
    assert.match(
      hudSessionJs,
      /packet\.code === 'reaction_blocked'[\s\S]*?showChatStatus\(t\('chat\.reactionBlocked'\)\)/,
    );
  } finally {
    setLocale(prevLocale);
  }
});

test('syncChatLineReactions reconciles pills in place, preserves focus, updates onReact handler, and falls back deterministically', () => {
  const prevLocale = getLocale();
  try {
    setLocale('en');

    // Fake DOM supporting childNodes, insertBefore, contains, focus, and doc.activeElement
    const doc = createFakeDom();
    doc.activeElement = null;
    const rawCreateElement = doc.createElement;
    const rawCreateTextNode = doc.createTextNode;
    function enhanceNode(node) {
      node.listenersList = {};
      Object.defineProperty(node, 'childNodes', {
        get() {
          return this.children;
        },
      });
      Object.defineProperty(node, 'parentElement', {
        get() {
          return this.parentNode;
        },
      });
      node.isConnected = true;
      node.addEventListener = function addEventListener(type, fn) {
        this.listeners[type] = fn;
        if (!this.listenersList[type]) this.listenersList[type] = [];
        this.listenersList[type].push(fn);
      };
      node.contains = function contains(target) {
        let cur = target;
        while (cur) {
          if (cur === this) return true;
          cur = cur.parentNode ?? null;
        }
        return false;
      };
      node.insertBefore = function insertBefore(child, referenceNode) {
        if (!child) return child;
        if (child.parentNode) child.remove();
        child.parentNode = this;
        const idx = referenceNode ? this.children.indexOf(referenceNode) : -1;
        if (idx === -1) this.children.push(child);
        else this.children.splice(idx, 0, child);
        return child;
      };
      node.removeChild = function removeChild(child) {
        const idx = this.children.indexOf(child);
        if (idx !== -1) this.children.splice(idx, 1);
        child.parentNode = null;
        return child;
      };
      node.focus = function focus() {
        doc.activeElement = this;
      };
      node.querySelector = function querySelector(selector) {
        return this.querySelectorAll(selector)[0] ?? null;
      };
      return node;
    }
    doc.createElement = (tag) => enhanceNode(rawCreateElement(tag));
    doc.createTextNode = (val) => enhanceNode(rawCreateTextNode(val));

    const chatLog = doc.createElement('ol');
    const line = doc.createElement('li');
    chatLog.append(line);

    const calls1 = [];
    const calls2 = [];
    populateChatLine(
      line,
      {
        messageId: 'msg-focus-1',
        id: 'peer-1',
        name: 'Elena',
        color: '#ff9900',
        text: 'Focus check',
        timestamp: 1_700_000_000_000,
        reactions: {
          '❤️': { count: 2, selfReacted: true, peerIds: ['self-1', 'peer-1'] },
          '🔥': { count: 1, selfReacted: false, peerIds: ['peer-1'] },
          '🎉': { count: 1, selfReacted: false, peerIds: ['peer-1'] },
        },
      },
      {
        selfId: 'self-1',
        selfName: 'Alex',
        others: new Map([['peer-1', { id: 'peer-1', name: 'Elena' }]]),
        t: realT,
        formatChatTime: () => '1:00 PM',
        onReact: (messageId, emoji) => calls1.push({ messageId, emoji }),
        doc,
      },
    );

    const initialPills = line.querySelectorAll('.chat-reaction-pill');
    assert.equal(initialPills.length, 3);
    const heartPill = initialPills.find((p) => p.dataset.reactEmoji === '❤️');
    const firePill = initialPills.find((p) => p.dataset.reactEmoji === '🔥');
    const partyPill = initialPills.find((p) => p.dataset.reactEmoji === '🎉');
    assert.ok(heartPill && firePill && partyPill);

    // Focus ❤️ pill, then update its count with a new onReact closure -> same DOM node, focus kept, latest handler called once
    heartPill.focus();
    assert.equal(doc.activeElement, heartPill);

    syncChatLineReactions(
      line,
      {
        '❤️': { count: 1, selfReacted: false, peerIds: ['peer-1'] },
        '🔥': { count: 1, selfReacted: false, peerIds: ['peer-1'] },
        '🎉': { count: 1, selfReacted: false, peerIds: ['peer-1'] },
      },
      {
        selfId: 'self-1',
        selfName: 'Alex',
        others: new Map([['peer-1', { id: 'peer-1', name: 'Elena' }]]),
        t: realT,
        onReact: (messageId, emoji) => calls2.push({ messageId, emoji }),
        doc,
      },
    );

    const updatedPills = line.querySelectorAll('.chat-reaction-pill');
    assert.equal(updatedPills[0], heartPill, 'existing pill node must be reused in place');
    assert.equal(doc.activeElement, heartPill, 'focus must stay on updated pill');
    assert.equal(heartPill.dataset.reactCount, '1');
    assert.equal(heartPill.getAttribute('aria-pressed'), 'false');
    assert.equal(
      heartPill.listenersList.click.length,
      1,
      'must not attach duplicate click listeners',
    );

    heartPill.listeners.click({ stopPropagation() {} });
    assert.equal(calls1.length, 0, 'stale onReact closure must not be invoked');
    assert.deepEqual(calls2, [{ messageId: 'msg-focus-1', emoji: '❤️' }]);

    // Focus middle pill 🔥, then remove 🔥 -> focus moves to next adjacent pill 🎉
    firePill.focus();
    syncChatLineReactions(
      line,
      {
        '❤️': { count: 1, selfReacted: false, peerIds: ['peer-1'] },
        '🎉': { count: 1, selfReacted: false, peerIds: ['peer-1'] },
      },
      {
        selfId: 'self-1',
        selfName: 'Alex',
        others: new Map([['peer-1', { id: 'peer-1', name: 'Elena' }]]),
        t: realT,
        onReact: (messageId, emoji) => calls2.push({ messageId, emoji }),
        doc,
      },
    );
    assert.equal(doc.activeElement, partyPill, 'focus must move to next adjacent pill');

    // Remove last pill 🎉 while focused -> focus falls back to previous pill ❤️
    syncChatLineReactions(
      line,
      {
        '❤️': { count: 1, selfReacted: false, peerIds: ['peer-1'] },
      },
      {
        selfId: 'self-1',
        selfName: 'Alex',
        others: new Map([['peer-1', { id: 'peer-1', name: 'Elena' }]]),
        t: realT,
        onReact: (messageId, emoji) => calls2.push({ messageId, emoji }),
        doc,
      },
    );
    assert.equal(doc.activeElement, heartPill, 'focus must fall back to previous adjacent pill');

    // Remove final remaining pill ❤️ while bar is closed -> focus falls back to .chat-react-trigger
    const trigger = line.querySelector('.chat-react-trigger');
    assert.ok(trigger);
    syncChatLineReactions(line, {}, { t: realT, doc });
    assert.equal(
      doc.activeElement,
      trigger,
      'focus must fall back to .chat-react-trigger when bar is closed',
    );

    // Re-add ❤️, open react bar, focus ❤️ pill, then remove ❤️ -> focus falls back to matching .chat-react-btn
    syncChatLineReactions(
      line,
      { '❤️': { count: 1, selfReacted: true, peerIds: ['self-1'] } },
      { selfId: 'self-1', selfName: 'Alex', t: realT, doc },
    );
    const readdedHeart = line.querySelector('.chat-reaction-pill');
    line.classList.add('is-react-open');
    readdedHeart.focus();
    syncChatLineReactions(line, {}, { t: realT, doc });
    const heartQuickBtn = line
      .querySelectorAll('.chat-react-btn')
      .find((btn) => btn.dataset.reactEmoji === '❤️');
    assert.equal(
      doc.activeElement,
      heartQuickBtn,
      'focus must fall back to matching .chat-react-btn when react bar is open',
    );
  } finally {
    setLocale(prevLocale);
  }
});

test('closeOpenChatReactBars restores focus before hiding and preserves unrelated focus on Escape', () => {
  const chatComposerPopoversJs = readFileSync(
    new URL('../src/chat-composer-popovers.js', import.meta.url),
    'utf8',
  );
  const closeMatch = chatComposerPopoversJs.match(
    /function closeOpenChatReactBars\([\s\S]*?\n {2}\}/,
  );
  const hasOpenMatch = chatComposerPopoversJs.match(
    /function hasOpenChatReactBar\([\s\S]*?\n {2}\}/,
  );
  assert.ok(closeMatch, 'expected closeOpenChatReactBars() in src/chat-composer-popovers.js');
  assert.ok(hasOpenMatch, 'expected hasOpenChatReactBar() in src/chat-composer-popovers.js');

  const doc = createFakeDom();
  doc.activeElement = null;
  function makeNode(tag) {
    const node = doc.createElement(tag);
    node.isConnected = true;
    Object.defineProperty(node, 'parentElement', {
      get() {
        return this.parentNode;
      },
    });
    node.contains = function contains(target) {
      let cur = target;
      while (cur) {
        if (cur === this) return true;
        cur = cur.parentNode ?? null;
      }
      return false;
    };
    node.querySelector = function querySelector(selector) {
      return this.querySelectorAll(selector)[0] ?? null;
    };
    node.focus = function focus() {
      doc.activeElement = this;
    };
    return node;
  }

  const chatLog = makeNode('ol');
  const line = makeNode('li');
  line.classList.add('is-react-open');
  const trigger = makeNode('button');
  trigger.className = 'chat-react-trigger';
  trigger.setAttribute('aria-expanded', 'true');
  const reactBar = makeNode('div');
  reactBar.className = 'chat-react-bar';
  const reactBtn = makeNode('button');
  reactBtn.className = 'chat-react-btn';
  reactBar.append(reactBtn);
  line.append(trigger, reactBar);
  chatLog.append(line);

  const chatInput = makeNode('input');

  const sandbox = {
    doc,
    document: doc,
    chatLog,
    restoreFocusBeforeHide,
  };
  vm.runInNewContext(`${hasOpenMatch[0]}\n${closeMatch[0]}`, sandbox);

  // Case 1: Focus inside .chat-react-bar -> Escape restores focus to .chat-react-trigger before hiding
  reactBtn.focus();
  let wasOpenWhenFocused = false;
  trigger.focus = () => {
    wasOpenWhenFocused = line.classList.contains('is-react-open');
    doc.activeElement = trigger;
  };
  assert.equal(sandbox.hasOpenChatReactBar(), true);
  assert.equal(sandbox.closeOpenChatReactBars({ restoreFocus: true }), true);
  assert.equal(wasOpenWhenFocused, true, 'focus must be restored before removing .is-react-open');
  assert.equal(doc.activeElement, trigger);
  assert.equal(line.classList.contains('is-react-open'), false);
  assert.equal(trigger.getAttribute('aria-expanded'), 'false');

  // Case 2: Unrelated focus on chatInput -> closing open react bar preserves chatInput focus
  line.classList.add('is-react-open');
  trigger.setAttribute('aria-expanded', 'true');
  chatInput.focus();
  assert.equal(sandbox.closeOpenChatReactBars({ restoreFocus: true }), true);
  assert.equal(doc.activeElement, chatInput, 'unrelated focus must not be stolen');
  assert.equal(line.classList.contains('is-react-open'), false);
  assert.equal(trigger.getAttribute('aria-expanded'), 'false');
});

test('hud-shell.css keeps .chat-react-trigger visible and focusable on coarse pointers without hiding it', () => {
  const coarseBlockMatch = hudShellCss.match(
    /@media \(pointer: coarse\)\s*\{[\s\S]*?\.chat-react-trigger\s*\{([^}]+)\}/,
  );
  assert.ok(coarseBlockMatch, 'expected .chat-react-trigger rule inside @media (pointer: coarse)');
  assert.match(coarseBlockMatch[1], /opacity:\s*1/);
  assert.match(coarseBlockMatch[1], /pointer-events:\s*auto/);
  assert.doesNotMatch(coarseBlockMatch[1], /display:\s*none/);
});

test('createChatChannelStore.applyReaction diffs incoming reaction maps and returns updated: false when unchanged', () => {
  const store = createChatChannelStore({ limit: 5 });
  store.addMessage({
    messageId: 'm-diff-1',
    id: 'p1',
    name: 'Alma',
    text: 'Diff test',
    timestamp: 100,
    scope: 'room',
  });

  // Empty map against empty map is a no-op
  const emptyRes = store.applyReaction('m-diff-1', {});
  assert.equal(emptyRes.updated, false);
  assert.equal(emptyRes.channel, 'room');
  assert.equal(emptyRes.entry, store.getMessageById('m-diff-1'));

  // Initial reaction map updates
  const firstRes = store.applyReaction('m-diff-1', {
    '❤️': { count: 2, selfReacted: false, peerIds: ['p1', 'p2'] },
  });
  assert.equal(firstRes.updated, true);

  // Identical or canonically equivalent map returns updated: false
  assert.equal(
    store.applyReaction('m-diff-1', {
      '❤️': { count: 2, selfReacted: false, peerIds: ['p1', 'p2'] },
    }).updated,
    false,
  );
  assert.equal(
    store.applyReaction('m-diff-1', {
      '❤️': { count: 2, peerIds: ['p1', 'p2', 'p1', ''] },
    }).updated,
    false,
  );

  // Changing selfReacted, peerIds, count, or emoji keys returns updated: true
  assert.equal(
    store.applyReaction('m-diff-1', {
      '❤️': { count: 2, selfReacted: true, peerIds: ['p1', 'p2'] },
    }).updated,
    true,
  );
  assert.equal(
    store.applyReaction('m-diff-1', {
      '❤️': { count: 2, selfReacted: true, peerIds: ['p1', 'p3'] },
    }).updated,
    true,
  );
  assert.equal(
    store.applyReaction('m-diff-1', {
      '❤️': { count: 3, selfReacted: true, peerIds: ['p1', 'p3'] },
    }).updated,
    true,
  );
  assert.equal(
    store.applyReaction('m-diff-1', {
      '❤️': { count: 3, selfReacted: true, peerIds: ['p1', 'p3'] },
      '🔥': { count: 1 },
    }).updated,
    true,
  );
});

test('syncChatLineReactions skips attribute writes on unchanged controls and avoids DOM node allocations', () => {
  const prevLocale = getLocale();
  try {
    setLocale('en');
    const doc = createFakeDom();
    let createElementCalls = 0;
    let createTextNodeCalls = 0;
    const rawCreateElement = doc.createElement;
    const rawCreateTextNode = doc.createTextNode;
    doc.createElement = (tag) => {
      createElementCalls += 1;
      return rawCreateElement(tag);
    };
    doc.createTextNode = (val) => {
      createTextNodeCalls += 1;
      return rawCreateTextNode(val);
    };

    const line = doc.createElement('li');
    const ctx = {
      selfId: 'self-1',
      selfName: 'Alex',
      others: new Map([['p1', { id: 'p1', name: 'Elena' }]]),
      t: realT,
      formatChatTime: () => '1:00 PM',
      doc,
    };
    populateChatLine(
      line,
      {
        messageId: 'm-dirty-1',
        id: 'p1',
        name: 'Elena',
        color: '#ff9900',
        text: 'Hello!',
        timestamp: 1_700_000_000_000,
        reactions: {
          '❤️': { count: 1, selfReacted: true, peerIds: ['self-1'] },
          '🔥': { count: 1, selfReacted: false, peerIds: ['p1'] },
        },
      },
      ctx,
    );

    const quickBtns = line.querySelectorAll('.chat-react-btn');
    const pills = line.querySelectorAll('.chat-reaction-pill');
    const heartPill = pills.find((p) => p.dataset.reactEmoji === '❤️');
    const firePill = pills.find((p) => p.dataset.reactEmoji === '🔥');
    assert.ok(heartPill && firePill);

    let quickSetAttrCalls = 0;
    for (const btn of quickBtns) {
      const orig = btn.setAttribute.bind(btn);
      btn.setAttribute = (name, val) => {
        quickSetAttrCalls += 1;
        return orig(name, val);
      };
    }
    let heartSetAttrCalls = 0;
    const origHeartSetAttr = heartPill.setAttribute.bind(heartPill);
    heartPill.setAttribute = (name, val) => {
      heartSetAttrCalls += 1;
      return origHeartSetAttr(name, val);
    };

    // Unchanged sync: zero node allocations and zero attribute writes
    createElementCalls = 0;
    createTextNodeCalls = 0;
    syncChatLineReactions(
      line,
      {
        '❤️': { count: 1, selfReacted: true, peerIds: ['self-1'] },
        '🔥': { count: 1, selfReacted: false, peerIds: ['p1'] },
      },
      ctx,
    );
    assert.equal(createElementCalls, 0);
    assert.equal(createTextNodeCalls, 0);
    assert.equal(quickSetAttrCalls, 0);
    assert.equal(heartSetAttrCalls, 0);

    // Updating only 🔥 count: zero node allocations, zero writes on quick buttons or ❤️ pill
    syncChatLineReactions(
      line,
      {
        '❤️': { count: 1, selfReacted: true, peerIds: ['self-1'] },
        '🔥': { count: 2, selfReacted: false, peerIds: ['p1', 'p2'] },
      },
      ctx,
    );
    assert.equal(createElementCalls, 0);
    assert.equal(createTextNodeCalls, 0);
    assert.equal(quickSetAttrCalls, 0);
    assert.equal(heartSetAttrCalls, 0);
    assert.equal(line.querySelectorAll('.chat-reaction-pill')[1], firePill);
    assert.equal(firePill.dataset.reactCount, '2');
  } finally {
    setLocale(prevLocale);
  }
});

test('applyChatReactionPacket and unchanged replayChatHistory skip getMentionNames and allocate zero DOM nodes', () => {
  const prevLocale = getLocale();
  try {
    setLocale('en');
    function extractFunction(name) {
      const re = new RegExp(`function ${name}\\([\\s\\S]*?\\n {2}\\}`);
      const match = hudSessionJs.match(re);
      assert.ok(match, `expected function ${name}() in src/hud-session.js`);
      return match[0];
    }

    const doc = createFakeDom();
    let createElementCalls = 0;
    let createTextNodeCalls = 0;
    const rawCreateElement = doc.createElement;
    const rawCreateTextNode = doc.createTextNode;
    doc.createElement = (tag) => {
      createElementCalls += 1;
      return rawCreateElement(tag);
    };
    doc.createTextNode = (val) => {
      createTextNodeCalls += 1;
      return rawCreateTextNode(val);
    };

    const chatLog = doc.createElement('ol');
    Object.defineProperty(chatLog, 'childElementCount', { get: () => chatLog.children.length });
    Object.defineProperty(chatLog, 'scrollHeight', { get: () => 400 });
    chatLog.scrollTop = 300;
    chatLog.clientHeight = 100;

    const chatChannels = createChatChannelStore();
    let mentionNameCalls = 0;

    const src = [
      'let scrolledUpUnreadCount = 0;',
      'let chatLogDirty = false;',
      'let chatScrollRafId = null;',
      'const renderedChatLinesByChannel = { room: [], nearby: [], dm: [] };',
      'const renderedChatLinesById = new Map();',
      extractFunction('chatMessageKey'),
      extractFunction('clearRenderedChatLines'),
      extractFunction('rebuildRenderedChatLines'),
      extractFunction('findRenderedChatLineById'),
      extractFunction('applyChatReactionPacket'),
      extractFunction('makeChatCtx'),
      extractFunction('replayChatHistory'),
    ].join('\n');

    const sandbox = {
      document: doc,
      chatLog,
      chatBody: { hidden: false },
      chatEmpty: { hidden: false, textContent: '' },
      chatChannels,
      renderedChatKeys: new Set(),
      blockedPeers: new Set(),
      others: new Map([
        ['p1', { id: 'p1', name: 'Elena' }],
        ['p2', { id: 'p2', name: 'Mateo' }],
      ]),
      self: { id: 'self-1', name: 'Alex' },
      t: realT,
      formatChatTime: () => '1:00 PM',
      getMentionNames: () => {
        mentionNameCalls += 1;
        return buildMentionNames('Alex', []);
      },
      startDirectMessage() {},
      reportUnavailableDm() {},
      scheduleChatScrollToBottom() {},
      isChatLogNearBottom: () => true,
      populateChatLine: (line, payload, ctx) => populateChatLine(line, payload, { ...ctx, doc }),
      renderChatHistoryFragment: (entries, ctx) =>
        renderChatHistoryFragment(entries, { ...ctx, doc }),
      syncChatLineReactions: (line, reactions, ctx) =>
        syncChatLineReactions(line, reactions, { ...ctx, doc }),
    };

    vm.runInNewContext(src, sandbox);

    const history = Array.from({ length: 30 }, (_, idx) => ({
      messageId: `m-hist-${idx}`,
      id: 'p1',
      name: 'Elena',
      color: '#ff9900',
      text: `History message ${idx}`,
      ts: 1000 + idx,
      reactions: {
        '❤️': { count: 2, selfReacted: false },
        '🎉': { count: 1, selfReacted: false },
      },
    }));

    // Initial history render
    sandbox.replayChatHistory(history);
    assert.equal(chatLog.children.length, 30);
    const firstHeartPill = chatLog.children[0].querySelectorAll('.chat-reaction-pill')[0];
    assert.ok(firstHeartPill);

    // Reconnect replay of identical 30 history entries -> 0 getMentionNames calls, 0 DOM allocations
    mentionNameCalls = 0;
    createElementCalls = 0;
    createTextNodeCalls = 0;
    sandbox.replayChatHistory(history);
    assert.equal(mentionNameCalls, 0, 'unchanged reconnect replay must not call getMentionNames()');
    assert.equal(createElementCalls, 0, 'unchanged reconnect replay must allocate 0 elements');
    assert.equal(createTextNodeCalls, 0, 'unchanged reconnect replay must allocate 0 text nodes');

    // Live chat_react delta updating existing pill -> 0 getMentionNames calls, 0 DOM allocations, same pill node
    const patched = sandbox.applyChatReactionPacket({
      type: 'chat_react',
      messageId: 'm-hist-0',
      emoji: '❤️',
      id: 'p2',
      active: true,
    });
    assert.equal(patched, true);
    assert.equal(mentionNameCalls, 0, 'applyChatReactionPacket must not call getMentionNames()');
    assert.equal(createElementCalls, 0, 'live pill count update must allocate 0 elements');
    assert.equal(createTextNodeCalls, 0, 'live pill count update must allocate 0 text nodes');
    const updatedHeartPill = chatLog.children[0].querySelectorAll('.chat-reaction-pill')[0];
    assert.equal(updatedHeartPill, firstHeartPill, 'existing pill node must be reused in place');
    assert.equal(updatedHeartPill.dataset.reactCount, '3');
    assert.equal(updatedHeartPill.title, 'Mateo and 2 others');
  } finally {
    setLocale(prevLocale);
  }
});

test('reaction updates defer scroll pinning to rAF with zero post-write scrollHeight reads across live, batched, and reconnect paths', () => {
  function extractFunction(name) {
    const re = new RegExp(`function ${name}\\([\\s\\S]*?\\n {2}\\}`);
    const match = hudSessionJs.match(re);
    assert.ok(match, `expected function ${name}() in src/hud-session.js`);
    return match[0];
  }

  function createReactionScrollHarness({ onSyncWrite = null } = {}) {
    const doc = createFakeDom();
    const chatLog = doc.createElement('ol');
    Object.defineProperty(chatLog, 'childElementCount', { get: () => chatLog.children.length });
    Object.defineProperty(chatLog, 'firstElementChild', { get: () => chatLog.children[0] ?? null });

    const counters = {
      scrollHeightReads: 0,
      postWriteScrollHeightReads: 0,
      scrollTopWrites: 0,
      rafScheduled: 0,
      syncCalls: 0,
    };

    let fakeScrollHeight = 400;
    let scrollTopValue = 300;
    let syncWriteStarted = false;
    chatLog.clientHeight = 100;

    Object.defineProperty(chatLog, 'scrollHeight', {
      get() {
        counters.scrollHeightReads += 1;
        if (syncWriteStarted) counters.postWriteScrollHeightReads += 1;
        return fakeScrollHeight;
      },
    });
    Object.defineProperty(chatLog, 'scrollTop', {
      get() {
        return scrollTopValue;
      },
      set(val) {
        counters.scrollTopWrites += 1;
        scrollTopValue = val;
      },
    });

    const rafQueue = new Map();
    let nextRafId = 1;
    const requestAnimationFrame = (cb) => {
      counters.rafScheduled += 1;
      const id = nextRafId;
      nextRafId += 1;
      rafQueue.set(id, cb);
      return id;
    };
    const cancelAnimationFrame = (id) => {
      rafQueue.delete(id);
    };
    const flushAnimationFrames = () => {
      syncWriteStarted = false;
      const entries = [...rafQueue.entries()];
      rafQueue.clear();
      for (const [, cb] of entries) cb();
    };

    const chatBody = { hidden: false };
    const chatEmpty = { hidden: false, textContent: '' };
    const chatChannels = createChatChannelStore();

    const src = [
      'let scrolledUpUnreadCount = 0;',
      'let chatLogDirty = false;',
      'let chatScrollRafId = null;',
      'const renderedChatLinesByChannel = { room: [], nearby: [], dm: [] };',
      'const renderedChatLinesById = new Map();',
      extractFunction('isChatLogNearBottom'),
      extractFunction('cancelScheduledChatScroll'),
      extractFunction('scheduleChatScrollToBottom'),
      extractFunction('chatMessageKey'),
      extractFunction('clearRenderedChatLines'),
      extractFunction('rebuildRenderedChatLines'),
      extractFunction('findRenderedChatLineById'),
      extractFunction('applyChatReactionPacket'),
      extractFunction('applyChatReactionUpdates'),
      extractFunction('makeChatCtx'),
      extractFunction('say'),
      extractFunction('replayChatHistory'),
      'function getState() { return { chatLogDirty, chatScrollRafId }; }',
    ].join('\n');

    const sandbox = {
      document: doc,
      requestAnimationFrame,
      cancelAnimationFrame,
      chatLog,
      chatBody,
      chatEmpty,
      chatChannels,
      renderedChatKeys: new Set(),
      blockedPeers: new Set(),
      others: new Map([
        ['p1', { id: 'p1', name: 'Elena' }],
        ['p2', { id: 'p2', name: 'Mateo' }],
      ]),
      self: { id: 'self-1', name: 'Alex' },
      chatAlertsEnabled: false,
      quietMode: false,
      cocoAudio: { playChatAlert() {} },
      backgroundAlerts: { recordBackgroundChat() {} },
      world: { showBubble() {}, showLocalBubble() {} },
      announcer: { announcePolite() {} },
      t: realT,
      formatChatTime: () => '1:00 PM',
      getMentionNames: () => buildMentionNames('Alex', []),
      startDirectMessage() {},
      reportUnavailableDm() {},
      updateUnread() {},
      updateChatJumpLatest() {},
      resetScrolledUpUnread() {},
      renderChatLogForActiveTab() {},
      CHAT_SCROLL_BOTTOM_THRESHOLD,
      isChatNearBottom,
      populateChatLine: (line, payload, ctx) => populateChatLine(line, payload, { ...ctx, doc }),
      renderChatHistoryFragment: (entries, ctx) =>
        renderChatHistoryFragment(entries, { ...ctx, doc }),
      syncChatLineReactions: (line, reactions, ctx) => {
        syncWriteStarted = true;
        counters.syncCalls += 1;
        syncChatLineReactions(line, reactions, { ...ctx, doc });
        if (onSyncWrite) onSyncWrite();
      },
      shouldAutoScrollChat,
      tokenizeChatText,
      resolveChatBubbleTarget,
    };

    vm.runInNewContext(src, sandbox);

    const resetCounters = () => {
      syncWriteStarted = false;
      counters.scrollHeightReads = 0;
      counters.postWriteScrollHeightReads = 0;
      counters.scrollTopWrites = 0;
      counters.rafScheduled = 0;
      counters.syncCalls = 0;
    };

    return {
      sandbox,
      chatLog,
      chatBody,
      chatChannels,
      counters,
      flushAnimationFrames,
      resetCounters,
      setScrollHeight(val) {
        fakeScrollHeight = val;
      },
      getScrollHeight() {
        return fakeScrollHeight;
      },
      setScrollTop(val) {
        scrollTopValue = val;
      },
      getScrollTop() {
        return scrollTopValue;
      },
    };
  }

  // 1. Single-packet applyChatReactionPacket: near-bottom (with pill wrap height growth) & scrolled-up
  {
    const h = createReactionScrollHarness({
      onSyncWrite: () => h.setScrollHeight(h.getScrollHeight() + 28),
    });
    h.sandbox.say({
      messageId: 'm-single-1',
      id: 'p1',
      name: 'Elena',
      color: '#ff9900',
      text: 'Wrapping pills check',
      ts: 1000,
    });
    h.flushAnimationFrames();
    h.resetCounters();

    // Near bottom: 1 pre-write scrollHeight read, 0 post-write reads, 1 coalesced rAF pins bottom
    h.sandbox.applyChatReactionPacket({
      type: 'chat_react',
      messageId: 'm-single-1',
      emoji: '❤️',
      id: 'p1',
      active: true,
    });
    assert.equal(h.counters.syncCalls, 1);
    assert.equal(h.counters.scrollHeightReads, 1, 'only 1 pre-write near-bottom read');
    assert.equal(h.counters.postWriteScrollHeightReads, 0, 'zero post-write scrollHeight reads');
    assert.equal(h.counters.rafScheduled, 1, 'defers scroll pinning to 1 rAF');
    assert.equal(h.counters.scrollTopWrites, 0, 'no synchronous scrollTop write');

    // Second reaction while rAF is already pending skips scrollHeight reads altogether
    h.sandbox.applyChatReactionPacket({
      type: 'chat_react',
      messageId: 'm-single-1',
      emoji: '🔥',
      id: 'p2',
      active: true,
    });
    assert.equal(h.counters.scrollHeightReads, 1, 'pending rAF skips extra near-bottom read');
    assert.equal(h.counters.postWriteScrollHeightReads, 0);
    assert.equal(h.counters.rafScheduled, 1, 'coalesces into the pending rAF');

    h.flushAnimationFrames();
    assert.equal(h.counters.scrollTopWrites, 1, 'pins scrollTop once in rAF');
    assert.equal(h.getScrollTop(), h.getScrollHeight(), 'pins to grown scrollHeight after wrap');

    // Scrolled up: 1 pre-write scrollHeight read, 0 post-write reads, never schedules scroll
    h.setScrollTop(0);
    h.resetCounters();
    h.sandbox.applyChatReactionPacket({
      type: 'chat_react',
      messageId: 'm-single-1',
      emoji: '🎉',
      id: 'p1',
      active: true,
    });
    assert.equal(h.counters.syncCalls, 1);
    assert.equal(h.counters.scrollHeightReads, 1);
    assert.equal(h.counters.postWriteScrollHeightReads, 0);
    assert.equal(h.counters.rafScheduled, 0, 'must not schedule scroll when scrolled up');
    assert.equal(h.counters.scrollTopWrites, 0);
    assert.equal(h.getScrollTop(), 0);
  }

  // 2. Batched applyChatReactionUpdates (80 updates): near-bottom, scrolled-up, hidden, inactive tab
  {
    const h = createReactionScrollHarness({
      onSyncWrite: () => h.setScrollHeight(h.getScrollHeight() + 2),
    });
    for (let i = 0; i < 80; i += 1) {
      h.sandbox.say({
        messageId: `m-batch-${i}`,
        id: 'p1',
        name: 'Elena',
        color: '#ff9900',
        text: `Batch message ${i}`,
        ts: 2000 + i * 100,
      });
    }
    h.flushAnimationFrames();
    h.setScrollHeight(2000);
    h.setScrollTop(1900); // pinned at bottom
    h.resetCounters();

    const makeBatch = (count) => {
      const updates = {};
      for (let i = 0; i < 80; i += 1) {
        updates[`m-batch-${i}`] = { '❤️': { count, selfReacted: false } };
      }
      return updates;
    };

    // Near bottom across 80 updates
    const updatedNear = h.sandbox.applyChatReactionUpdates(makeBatch(1));
    assert.equal(updatedNear, 80);
    assert.equal(h.counters.syncCalls, 80);
    assert.equal(h.counters.scrollHeightReads, 1, 'hoists near-bottom check to 1 pre-write read');
    assert.equal(
      h.counters.postWriteScrollHeightReads,
      0,
      'zero post-write scrollHeight reads across 80 updates',
    );
    assert.equal(h.counters.rafScheduled, 1, 'schedules 1 scroll rAF for entire 80-update batch');
    assert.equal(h.counters.scrollTopWrites, 0);

    h.flushAnimationFrames();
    assert.equal(h.counters.scrollTopWrites, 1);
    assert.equal(h.getScrollTop(), h.getScrollHeight());

    // Scrolled up across 80 updates
    h.setScrollTop(100);
    h.resetCounters();
    const updatedScrolledUp = h.sandbox.applyChatReactionUpdates(makeBatch(2));
    assert.equal(updatedScrolledUp, 80);
    assert.equal(h.counters.syncCalls, 80);
    assert.equal(h.counters.scrollHeightReads, 1);
    assert.equal(h.counters.postWriteScrollHeightReads, 0);
    assert.equal(h.counters.rafScheduled, 0, 'never schedules scroll when scrolled up');
    assert.equal(h.counters.scrollTopWrites, 0);
    assert.equal(h.getScrollTop(), 100);

    // Hidden chat drawer skips layout reads and scroll scheduling completely
    h.chatBody.hidden = true;
    h.resetCounters();
    const updatedHidden = h.sandbox.applyChatReactionUpdates(makeBatch(3));
    assert.equal(updatedHidden, 80);
    assert.equal(h.counters.syncCalls, 0);
    assert.equal(h.counters.scrollHeightReads, 0);
    assert.equal(h.counters.rafScheduled, 0);
    assert.equal(h.sandbox.getState().chatLogDirty, true);

    // Inactive-tab-only updates skip layout reads and scroll scheduling completely
    h.chatBody.hidden = false;
    h.chatChannels.setActiveTab('dm');
    h.resetCounters();
    const updatedInactive = h.sandbox.applyChatReactionUpdates(makeBatch(4));
    assert.equal(updatedInactive, 80);
    assert.equal(h.counters.syncCalls, 0);
    assert.equal(h.counters.scrollHeightReads, 0);
    assert.equal(h.counters.rafScheduled, 0);
  }

  // 3. Reconnect replayChatHistory (30 already-rendered entries): near-bottom & scrolled-up
  {
    const h = createReactionScrollHarness({
      onSyncWrite: () => h.setScrollHeight(h.getScrollHeight() + 4),
    });
    const makeHistory = (count) =>
      Array.from({ length: 30 }, (_, idx) => ({
        messageId: `m-replay-${idx}`,
        id: 'p1',
        name: 'Elena',
        color: '#ff9900',
        text: `Replay message ${idx}`,
        ts: 10_000 + idx * 100,
        reactions: { '🎉': { count, selfReacted: false } },
      }));

    // Initial render
    h.sandbox.replayChatHistory(makeHistory(1));
    h.flushAnimationFrames();
    h.setScrollHeight(900);
    h.setScrollTop(800); // pinned at bottom
    h.resetCounters();

    // Near bottom reconnect replay with updated reactions across 30 entries
    h.sandbox.replayChatHistory(makeHistory(2));
    assert.equal(h.counters.syncCalls, 30);
    assert.equal(h.counters.scrollHeightReads, 1, 'hoists near-bottom check to 1 pre-write read');
    assert.equal(
      h.counters.postWriteScrollHeightReads,
      0,
      'zero post-write scrollHeight reads across 30 replayed entries',
    );
    assert.equal(h.counters.rafScheduled, 1, 'schedules 1 scroll rAF for entire replay');
    assert.equal(h.counters.scrollTopWrites, 0);

    h.flushAnimationFrames();
    assert.equal(h.counters.scrollTopWrites, 1);
    assert.equal(h.getScrollTop(), h.getScrollHeight());

    // Scrolled up reconnect replay with updated reactions across 30 entries
    h.setScrollTop(50);
    h.resetCounters();
    h.sandbox.replayChatHistory(makeHistory(3));
    assert.equal(h.counters.syncCalls, 30);
    assert.equal(h.counters.scrollHeightReads, 1);
    assert.equal(h.counters.postWriteScrollHeightReads, 0);
    assert.equal(h.counters.rafScheduled, 0, 'never schedules scroll when scrolled up');
    assert.equal(h.counters.scrollTopWrites, 0);
    assert.equal(h.getScrollTop(), 50);
  }
});

test('computeReactionAudio rejects stacked cross-floor pairs, attenuates smoothly on the same floor, and falls back to 2D when floor is omitted', () => {
  // Real stacked district pairs with |delta floor| >= 3.0 m within 24 m horizontal range:
  // 1) npc-hector (floor 0) under Estación Puerta Sur (floor 19.2)
  assert.equal(
    computeReactionAudio({ x: -1.4, north: 18.5, floor: 19.2 }, { x: 1.8, north: 8, floor: 0 }, 0),
    null,
    'npc-hector under Estación Puerta Sur must be culled',
  );
  // 2) npc-mariachi-1 (floor 0.9) under Lantern Balcony (floor 9.0)
  assert.equal(
    computeReactionAudio(
      { x: -11.465, north: 67.1, floor: 9.0 },
      { x: -4.5, north: 73.5, floor: 0.9 },
      0,
    ),
    null,
    'npc-mariachi-1 under Lantern Balcony must be culled',
  );
  // 3) npc-customs (floor 0) above Gate Stair (floor -3.6)
  assert.equal(
    computeReactionAudio(
      { x: -14, north: 47.05, floor: -3.6 },
      { x: -3.5, north: 45, floor: 0 },
      0,
    ),
    null,
    'npc-customs above Gate Stair must be culled',
  );

  // Exact threshold |delta floor| === 3.0 is rejected; 2.5 m is still audible with verticalWeight=2.0
  assert.equal(
    computeReactionAudio({ x: 0, north: 0, floor: 3.0 }, { x: 2, north: 0, floor: 0 }, 0),
    null,
  );
  const nearStair = computeReactionAudio(
    { x: 0, north: 0, floor: 2.5 },
    { x: 2, north: 0, floor: 0 },
    0,
  );
  assert.ok(nearStair, 'expected |delta floor| < 3.0 m to remain audible');
  assert.ok(
    nearStair.gainScale > 0 && nearStair.gainScale < 1,
    `expected verticalWeight=2.0 to attenuate 2.5 m floor gap, got ${nearStair.gainScale}`,
  );
  assert.ok(Math.abs(nearStair.pan - 0.75) < 1e-6);

  // Same-floor smooth power-law attenuation across 0..24 m
  const at0 = computeReactionAudio({ x: 0, north: 0, floor: 0 }, { x: 0, north: 0, floor: 0 }, 0);
  const at4 = computeReactionAudio({ x: 0, north: 0, floor: 0 }, { x: 4, north: 0, floor: 0 }, 0);
  const at10 = computeReactionAudio({ x: 0, north: 0, floor: 0 }, { x: 10, north: 0, floor: 0 }, 0);
  const at14 = computeReactionAudio({ x: 0, north: 0, floor: 0 }, { x: 14, north: 0, floor: 0 }, 0);
  const at20 = computeReactionAudio({ x: 0, north: 0, floor: 0 }, { x: 20, north: 0, floor: 0 }, 0);
  const at24 = computeReactionAudio({ x: 0, north: 0, floor: 0 }, { x: 24, north: 0, floor: 0 }, 0);

  assert.equal(at0.gainScale, 1);
  assert.equal(at0.pan, 0);
  assert.equal(at4.gainScale, 1);
  assert.ok(at10.gainScale < at4.gainScale && at10.gainScale > at14.gainScale);
  assert.ok(at14.gainScale > 0.15 && at14.gainScale < 0.35);
  assert.ok(at20.gainScale >= 0.03 && at20.gainScale < at14.gainScale);
  assert.equal(at24, null, '24 m remote emote must be silent');

  // Safe 2D fallback when listener.floor or target.floor is omitted or non-finite
  const noListenerFloor = computeReactionAudio(
    { x: 0, north: 0 },
    { x: 14, north: 0, floor: 9.0 },
    0,
  );
  const noTargetFloor = computeReactionAudio(
    { x: 0, north: 0, floor: 19.2 },
    { x: 14, north: 0 },
    0,
  );
  assert.ok(noListenerFloor && Math.abs(noListenerFloor.gainScale - at14.gainScale) < 1e-6);
  assert.ok(noTargetFloor && Math.abs(noTargetFloor.gainScale - at14.gainScale) < 1e-6);

  // Backward-compatible computeReactionPan remains unchanged
  assert.ok(
    Math.abs(computeReactionPan({ x: 0, north: 0 }, { x: 8, north: 0 }, 0, 24) - 0.75) < 1e-6,
  );
  assert.equal(computeReactionPan({ x: 0, north: 0 }, { x: 25, north: 0 }, 0, 24), null);
});
