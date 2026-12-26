import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import vm from 'node:vm';
import { WebSocket } from 'ws';
import { createCityServer } from '../server/index.js';
import {
  CHAT_REACTION_EMOJIS,
  isValidChatReactionEmoji,
  normalizeReactionsMap,
  QUICK_REACTION_EMOJIS,
  summarizeVisibleReactions,
} from '../shared/chat-reactions.js';
import { resolveChatBubbleTarget } from '../src/chat-bubble.js';
import { createChatChannelStore } from '../src/chat-channels.js';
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
import { getLocale, t as realT, setLocale } from '../src/i18n.js';

const hudShellJs = readFileSync(new URL('../src/hud-shell.js', import.meta.url), 'utf8');
const hudSessionJs = readFileSync(new URL('../src/hud-session.js', import.meta.url), 'utf8');

async function startServer(t) {
  const { http, stop } = createCityServer();
  http.listen(0, '127.0.0.1');
  await once(http, 'listening');
  t.after(() => {
    if (http.listening) return stop();
  });
  return { origin: `http://127.0.0.1:${http.address().port}` };
}

async function connectClient(origin, name, headers = {}) {
  const wsUrl = `${origin.replace('http:', 'ws:')}/room`;
  const wire = new WebSocket(wsUrl, { origin, ...headers });
  const inbox = [];
  wire.on('message', (data, binary) => {
    if (!binary) inbox.push(JSON.parse(data.toString()));
  });
  await once(wire, 'open');
  const send = (packet) => wire.send(JSON.stringify(packet));
  async function take(type, timeoutMs = 2_000) {
    const signal = AbortSignal.timeout(timeoutMs);
    for (;;) {
      const idx = inbox.findIndex((packet) => packet.type === type);
      if (idx >= 0) return inbox.splice(idx, 1)[0];
      await once(wire, 'message', { signal });
    }
  }
  send({ type: 'join', name });
  const welcome = await take('welcome');
  return { wire, inbox, send, take, welcome };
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
  const pickerEmojis = [
    ...hudShellJs.matchAll(/class="chat-emoji-item"\s+data-emoji="([^"]+)"/g),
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

  const normalized = normalizeReactionsMap({
    '❤️': ['p1', 'p2', 'p1', ''],
    '💩': ['p1'],
    '🔥': [],
  });
  assert.deepEqual(normalized, { '❤️': ['p1', 'p2'] });

  const visible = summarizeVisibleReactions(normalized, {
    selfId: 'p1',
    blockedPeers: new Set(['p2']),
  });
  assert.deepEqual(visible, [{ emoji: '❤️', count: 1, selfReacted: true }]);
});

test('server assigns unique messageId across room, nearby, and DM messages and replays room reactions in welcome.history', async (t) => {
  let fakeNow = 100_000;
  t.mock.method(performance, 'now', () => fakeNow);

  const { origin } = await startServer(t);
  const alma = await connectClient(origin, 'Alma');
  const beto = await connectClient(origin, 'Beto');

  // 1. Room message
  fakeNow += 500;
  alma.send({ type: 'chat', text: 'Hello plaza!' });
  const roomMsgA = await alma.take('chat');
  const roomMsgB = await beto.take('chat');
  assert.equal(typeof roomMsgA.messageId, 'string');
  assert.ok(roomMsgA.messageId.length > 0);
  assert.equal(roomMsgB.messageId, roomMsgA.messageId);

  // 2. Nearby message
  fakeNow += 500;
  alma.send({ type: 'chat', text: 'Hello nearby!', scope: 'nearby' });
  const nearbyMsgA = await alma.take('chat');
  const nearbyMsgB = await beto.take('chat');
  assert.equal(typeof nearbyMsgA.messageId, 'string');
  assert.equal(nearbyMsgB.messageId, nearbyMsgA.messageId);
  assert.notEqual(nearbyMsgA.messageId, roomMsgA.messageId);

  // 3. Direct message
  fakeNow += 500;
  alma.send({ type: 'chat', text: 'Secret DM', to: beto.welcome.self.id });
  const dmMsgA = await alma.take('chat');
  const dmMsgB = await beto.take('chat');
  assert.equal(typeof dmMsgA.messageId, 'string');
  assert.equal(dmMsgB.messageId, dmMsgA.messageId);
  assert.notEqual(dmMsgA.messageId, roomMsgA.messageId);
  assert.notEqual(dmMsgA.messageId, nearbyMsgA.messageId);

  // Toggle reactions on the room message
  fakeNow += 300;
  alma.send({ type: 'chat_react', messageId: roomMsgA.messageId, emoji: '❤️' });
  const react1A = await alma.take('chat_react');
  const react1B = await beto.take('chat_react');
  assert.equal(react1A.messageId, roomMsgA.messageId);
  assert.equal(react1A.active, true);
  assert.deepEqual(react1A.reactions, { '❤️': [alma.welcome.self.id] });
  assert.deepEqual(react1B.reactions, { '❤️': [alma.welcome.self.id] });

  fakeNow += 300;
  beto.send({ type: 'chat_react', messageId: roomMsgA.messageId, emoji: '❤️' });
  const react2A = await alma.take('chat_react');
  const react2B = await beto.take('chat_react');
  assert.deepEqual(react2A.reactions, {
    '❤️': [alma.welcome.self.id, beto.welcome.self.id],
  });
  assert.deepEqual(react2B.reactions, react2A.reactions);

  // Late joiner sees serialized reactions in welcome.history
  const carla = await connectClient(origin, 'Carla');
  assert.equal(carla.welcome.history.length, 1);
  assert.equal(carla.welcome.history[0].messageId, roomMsgA.messageId);
  assert.deepEqual(carla.welcome.history[0].reactions, {
    '❤️': [alma.welcome.self.id, beto.welcome.self.id],
  });

  // Toggling off removes sender and removes emoji key when count reaches zero
  fakeNow += 300;
  alma.send({ type: 'chat_react', messageId: roomMsgA.messageId, emoji: '❤️' });
  const react3 = await alma.take('chat_react');
  await beto.take('chat_react');
  assert.equal(react3.active, false);
  assert.deepEqual(react3.reactions, { '❤️': [beto.welcome.self.id] });

  fakeNow += 300;
  beto.send({ type: 'chat_react', messageId: roomMsgA.messageId, emoji: '❤️' });
  const react4 = await beto.take('chat_react');
  assert.equal(react4.active, false);
  assert.deepEqual(react4.reactions, {});
});

test('server enforces DM/nearby audience isolation, block rejection, emoji allowlist, rate limit, and history eviction cleanup', async (t) => {
  let fakeNow = 200_000;
  t.mock.method(performance, 'now', () => fakeNow);

  const { origin } = await startServer(t);
  const alma = await connectClient(origin, 'Alma');
  const beto = await connectClient(origin, 'Beto');
  const carla = await connectClient(origin, 'Carla');

  // DM reaction syncs only between Alma and Beto, never Carla
  fakeNow += 500;
  alma.send({ type: 'chat', text: 'DM for Beto', to: beto.welcome.self.id });
  const dm = await alma.take('chat');
  await beto.take('chat');

  // Carla cannot react to Alma/Beto's DM
  fakeNow += 300;
  carla.send({ type: 'chat_react', messageId: dm.messageId, emoji: '🎉' });
  // Invalid emoji from Alma is ignored
  alma.send({ type: 'chat_react', messageId: dm.messageId, emoji: '💩' });

  // Valid DM reaction from Beto reaches Alma and Beto only
  fakeNow += 300;
  beto.send({ type: 'chat_react', messageId: dm.messageId, emoji: '🎉' });
  const dmReactAlma = await alma.take('chat_react');
  const dmReactBeto = await beto.take('chat_react');
  assert.equal(dmReactAlma.messageId, dm.messageId);
  assert.deepEqual(dmReactAlma.reactions, { '🎉': [beto.welcome.self.id] });
  assert.deepEqual(dmReactBeto.reactions, { '🎉': [beto.welcome.self.id] });
  await delay(40);
  assert.equal(
    carla.inbox.some((p) => p.type === 'chat_react'),
    false,
    'third-party visitor must not receive DM chat_react',
  );

  // Blocking rejects DM reactions in both directions
  beto.send({ type: 'block_peer', targetId: alma.welcome.self.id, blocked: true });
  await beto.take('block_peer');
  fakeNow += 300;
  alma.send({ type: 'chat_react', messageId: dm.messageId, emoji: '🔥' });
  beto.send({ type: 'chat_react', messageId: dm.messageId, emoji: '🔥' });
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

  // Evicting past CHAT_HISTORY_LIMIT (30) cleans up server reaction state
  let firstMessageId = '';
  for (let i = 1; i <= 31; i += 1) {
    fakeNow += 500;
    carla.send({ type: 'chat', text: `Room #${i}` });
    const msg = await carla.take('chat');
    if (i === 1) firstMessageId = msg.messageId;
  }
  fakeNow += 500;
  carla.send({ type: 'chat_react', messageId: firstMessageId, emoji: '👏' });
  await delay(40);
  assert.equal(
    carla.inbox.some((p) => p.type === 'chat_react' && p.messageId === firstMessageId),
    false,
    'evicted room message must not accept reactions',
  );

  // Rate-limiting burst on chat_react
  fakeNow += 500;
  carla.send({ type: 'chat', text: 'Rate limit target' });
  const targetMsg = await carla.take('chat');
  const emojis = ['👋', '👏', '🎉', '❤️', '😊', '😂', '🔥', '✨'];
  for (const emoji of emojis) {
    carla.send({ type: 'chat_react', messageId: targetMsg.messageId, emoji });
  }
  await delay(60);
  const receivedReacts = carla.inbox.filter(
    (p) => p.type === 'chat_react' && p.messageId === targetMsg.messageId,
  );
  assert.equal(receivedReacts.length, 6, 'chat_react token bucket must cap burst at 6');
});

test('createChatChannelStore.applyReaction updates buffered messages in place without incrementing unread', () => {
  const store = createChatChannelStore({ limit: 3 });
  store.setActiveTab('dm', { chatOpen: false });

  store.addMessage(
    { messageId: 'm1', id: 'p1', name: 'Alma', text: 'Room line', timestamp: 100, scope: 'room' },
    { isRemoteLive: true, chatOpen: false },
  );
  assert.equal(store.getTotalUnread(), 1);

  const res = store.applyReaction('m1', { '❤️': ['p2', 'p3'] });
  assert.equal(res.updated, true);
  assert.equal(res.channel, 'room');
  assert.equal(res.isVisibleInActiveTab, false);
  assert.equal(store.getTotalUnread(), 1, 'applyReaction must never increment unread');
  assert.deepEqual(store.getMessageById('m1').reactions, { '❤️': ['p2', 'p3'] });

  // Evicting m1 removes it from messageId index
  store.addMessage({ messageId: 'm2', id: 'p1', text: '2', timestamp: 101, scope: 'room' });
  store.addMessage({ messageId: 'm3', id: 'p1', text: '3', timestamp: 102, scope: 'room' });
  store.addMessage({ messageId: 'm4', id: 'p1', text: '4', timestamp: 103, scope: 'room' });
  assert.equal(store.getMessageById('m1'), null);
  assert.equal(store.applyReaction('m1', { '🔥': ['p2'] }).updated, false);
});

test('populateChatLine and syncChatLineReactions render accessible controls, filter blocked peers, and refresh locale', () => {
  const prevLocale = getLocale();
  try {
    setLocale('en');
    const doc = createFakeDom();
    const chatLog = doc.createElement('ol');
    const line = doc.createElement('li');
    chatLog.append(line);
    const clicked = [];
    const blockedPeers = new Set(['peer-blocked']);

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
          '❤️': ['self-1', 'peer-2', 'peer-blocked'],
          '🔥': ['peer-blocked'],
        },
      },
      {
        selfId: 'self-1',
        selfName: 'Alex',
        others: new Map(),
        blockedPeers,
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

    // Only ❤️ pill is visible with count 2 (peer-blocked hidden), 🔥 pill is hidden completely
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
        selfId: 'self-1',
        blockedPeers,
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

  // Receive remote chat_react while open -> patches DOM in place, zero alerts
  const patched = sandbox.applyChatReactionPacket({
    type: 'chat_react',
    messageId: 'm-live-1',
    emoji: '🎉',
    id: 'p1',
    active: true,
    reactions: { '🎉': ['p1'] },
  });
  assert.equal(patched, true);
  assert.equal(chatLog.children.length, 1);
  assert.equal(chatLog.children[0].querySelectorAll('.chat-reaction-pill').length, 1);
  assert.equal(chatChannels.getTotalUnread(), initialUnread);
  assert.equal(sandbox.getState().scrolledUpUnreadCount, initialScrolledUp);
  assert.equal(audioAlerts.length, initialAudioCount);
  assert.equal(bgAlerts.length, initialBgCount);

  // Receive remote chat_react while chat is collapsed -> sets dirty, zero unread/audio
  chatBody.hidden = true;
  sandbox.applyChatReactionPacket({
    type: 'chat_react',
    messageId: 'm-live-1',
    emoji: '🎉',
    id: 'self-1',
    active: true,
    reactions: { '🎉': ['p1', 'self-1'] },
  });
  assert.equal(sandbox.getState().chatLogDirty, true);
  assert.equal(chatChannels.getTotalUnread(), initialUnread);
  assert.equal(audioAlerts.length, initialAudioCount);
  assert.equal(bgAlerts.length, initialBgCount);

  // Reconnect replayChatHistory updates reactions without duplicating lines
  chatBody.hidden = false;
  sandbox.replayChatHistory([
    {
      messageId: 'm-live-1',
      id: 'p1',
      name: 'Elena',
      color: '#ff9900',
      text: 'Hello!',
      ts: 1000,
      reactions: { '🎉': ['p1', 'self-1'], '🔥': ['p1'] },
    },
  ]);
  assert.equal(chatLog.children.length, 1, 'reconnect replay must not duplicate lines');
  assert.equal(chatLog.children[0].querySelectorAll('.chat-reaction-pill').length, 2);
});
