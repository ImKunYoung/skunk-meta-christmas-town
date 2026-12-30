import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { resolveChatBubbleTarget } from '../src/chat-bubble.js';
import { createChatChannelStore } from '../src/chat-channels.js';
import {
  buildMentionNames,
  CHAT_SCROLL_BOTTOM_THRESHOLD,
  isChatNearBottom,
  populateChatLine,
  renderChatHistoryFragment,
  shouldAutoScrollChat,
  tokenizeChatText,
} from '../src/chat-format.js';

const hudSrc = readFileSync(new URL('../src/hud-session.js', import.meta.url), 'utf8');

function extractFunction(name) {
  const re = new RegExp(`function ${name}\\([\\s\\S]*?\\n {2}\\}`);
  const match = hudSrc.match(re);
  assert.ok(match, `expected function ${name}() in src/hud-session.js`);
  return match[0];
}

function createChatHarness({ chatHidden = true, activeTab = 'all', selfName = 'Alex' } = {}) {
  const counters = {
    createdLi: 0,
    appendCalls: 0,
    replaceChildrenCalls: 0,
    querySelectorCalls: 0,
    scrollHeightReads: 0,
    scrollTopReads: 0,
    scrollTopWrites: 0,
    clientHeightReads: 0,
    refreshChatLogLocaleCalls: 0,
    rafScheduled: 0,
    rafCanceled: 0,
  };

  let rafSeq = 0;
  const pendingRafs = new Map();
  const requestAnimationFrame = (cb) => {
    counters.rafScheduled += 1;
    const id = ++rafSeq;
    pendingRafs.set(id, cb);
    return id;
  };
  const cancelAnimationFrame = (id) => {
    if (pendingRafs.delete(id)) {
      counters.rafCanceled += 1;
    }
  };
  const flushAnimationFrames = () => {
    const callbacks = [...pendingRafs.values()];
    pendingRafs.clear();
    for (const cb of callbacks) cb();
  };

  const makeElement = (tagName) => {
    if (tagName === 'li') counters.createdLi += 1;
    const el = {
      tagName,
      children: [],
      parentNode: null,
      dataset: {},
      className: '',
      textContent: '',
      hidden: false,
      attributes: {},
      style: {
        setProperty() {},
      },
      classList: {
        add(...names) {
          const set = new Set(el.className.split(/\s+/).filter(Boolean));
          for (const n of names) set.add(n);
          el.className = [...set].join(' ');
        },
      },
      setAttribute(name, value) {
        el.attributes[name] = String(value);
      },
      addEventListener() {},
      remove() {
        if (!el.parentNode) return;
        const idx = el.parentNode.children.indexOf(el);
        if (idx !== -1) el.parentNode.children.splice(idx, 1);
        el.parentNode = null;
      },
      append(...items) {
        for (const item of items) {
          if (typeof item === 'string') {
            el.children.push({ tagName: '#text', textContent: item, parentNode: el });
          } else if (item && item.tagName === '#fragment') {
            for (const child of item.children) {
              child.parentNode = el;
              el.children.push(child);
            }
            item.children = [];
          } else if (item) {
            item.parentNode = el;
            el.children.push(item);
          }
        }
      },
      replaceChildren(...items) {
        for (const child of el.children) child.parentNode = null;
        el.children = [];
        el.append(...items);
      },
    };
    return el;
  };

  const document = {
    hidden: false,
    createDocumentFragment: () => makeElement('#fragment'),
    createElement: (tag) => makeElement(tag),
    createTextNode: (val) => ({ tagName: '#text', textContent: String(val), parentNode: null }),
  };

  let scrollTopValue = 0;
  let clientHeightValue = 200;
  const chatLog = makeElement('ol');
  const origAppend = chatLog.append.bind(chatLog);
  const origReplaceChildren = chatLog.replaceChildren.bind(chatLog);
  chatLog.append = (...items) => {
    counters.appendCalls += 1;
    return origAppend(...items);
  };
  chatLog.replaceChildren = (...items) => {
    counters.replaceChildrenCalls += 1;
    return origReplaceChildren(...items);
  };
  chatLog.querySelector = () => {
    counters.querySelectorCalls += 1;
    return null;
  };
  Object.defineProperty(chatLog, 'childElementCount', {
    get() {
      return chatLog.children.length;
    },
  });
  Object.defineProperty(chatLog, 'firstElementChild', {
    get() {
      return chatLog.children[0] ?? null;
    },
  });
  Object.defineProperty(chatLog, 'scrollHeight', {
    get() {
      counters.scrollHeightReads += 1;
      return chatLog.children.length * 24;
    },
  });
  Object.defineProperty(chatLog, 'scrollTop', {
    get() {
      counters.scrollTopReads += 1;
      return scrollTopValue;
    },
    set(val) {
      counters.scrollTopWrites += 1;
      scrollTopValue = val;
    },
  });
  Object.defineProperty(chatLog, 'clientHeight', {
    get() {
      counters.clientHeightReads += 1;
      return clientHeightValue;
    },
    set(val) {
      clientHeightValue = val;
    },
  });

  const chatBody = { hidden: chatHidden };
  const chatEmpty = { hidden: false, textContent: '' };
  const hud = { dataset: {} };
  const chatToggle = {
    textContent: '+',
    attributes: {},
    setAttribute(k, v) {
      this.attributes[k] = String(v);
    },
  };

  const chatChannels = createChatChannelStore();
  if (activeTab !== 'all') {
    chatChannels.setActiveTab(activeTab, { chatOpen: !chatHidden });
  }

  const audioAlerts = [];
  const bgChats = [];
  const bubbles = [];
  const announcements = [];
  let currentLocale = 'en';

  const extractedSrc = [
    'let scrolledUpUnreadCount = 0;',
    'let chatLogDirty = false;',
    'let chatScrollRafId = null;',
    'const renderedChatLinesByChannel = { room: [], nearby: [], dm: [] };',
    'let cachedMentionNames = null;',
    'let chatTarget = null;',
    extractFunction('chatMessageKey'),
    extractFunction('invalidateMentionNamesCache'),
    extractFunction('getMentionNames'),
    extractFunction('getChatTabLabel'),
    extractFunction('updateChatEmptyState'),
    extractFunction('clearRenderedChatLines'),
    extractFunction('rebuildRenderedChatLines'),
    extractFunction('renderChatLogForActiveTab'),
    extractFunction('applyChatTabSelection'),
    extractFunction('refreshChatLocale'),
    extractFunction('isChatLogNearBottom'),
    extractFunction('resetScrolledUpUnread'),
    extractFunction('cancelScheduledChatScroll'),
    extractFunction('scheduleChatScrollToBottom'),
    extractFunction('scrollChatToLatest'),
    extractFunction('setChatOpen'),
    extractFunction('makeChatCtx'),
    extractFunction('say'),
    extractFunction('replayChatHistory'),
    'function getState() { return { chatLogDirty, chatScrollRafId, scrolledUpUnreadCount, queueLengths: { room: renderedChatLinesByChannel.room.length, nearby: renderedChatLinesByChannel.nearby.length, dm: renderedChatLinesByChannel.dm.length } }; }',
  ].join('\n');

  const sandbox = {
    document,
    window: { innerHeight: 1000 },
    coarsePointer: { matches: false },
    requestAnimationFrame,
    cancelAnimationFrame,
    hud,
    chatBody,
    chatToggle,
    chatLog,
    chatEmpty,
    chatChannels,
    renderedChatKeys: new Set(),
    blockedPeers: new Set(),
    others: new Map([
      ['p1', { id: 'p1', name: 'Elena' }],
      ['p2', { id: 'p2', name: 'Mateo' }],
    ]),
    self: { id: 'self-1', name: selfName },
    chatAlertsEnabled: true,
    quietMode: false,
    cocoAudio: {
      playChatAlert: (kind) => audioAlerts.push(kind),
    },
    backgroundAlerts: {
      recordBackgroundChat: (payload) => bgChats.push(payload),
    },
    world: {
      showBubble: (id, text, kind) => bubbles.push({ target: 'remote', id, text, kind }),
      showLocalBubble: (text, kind) => bubbles.push({ target: 'local', text, kind }),
    },
    announcer: {
      announcePolite: (msg) => announcements.push(msg),
    },
    overlayManager: { close: () => {} },
    releaseStick: () => {},
    updateUnread: () => {},
    renderChatScope: () => {},
    updateChatJumpLatest: () => {},
    closeMentionPopover: () => {},
    setEmojiPopoverOpen: () => {},
    clearChatTarget: () => {},
    setChatScope: () => {},
    renderChatTarget: () => {},
    updateChatAlertButton: () => {},
    syncChatTabBadges: () => {},
    renderChatTyping: () => {},
    startDirectMessage: () => {},
    reportUnavailableDm: () => {},
    getLocale: () => currentLocale,
    t: (key, vars) => (vars ? `${key}:${JSON.stringify(vars)}` : key),
    formatChatTime: (_ts, locale = currentLocale) => `${locale}-12:00`,
    refreshChatLogLocale: () => {
      counters.refreshChatLogLocaleCalls += 1;
    },
    CHAT_SCROLL_BOTTOM_THRESHOLD,
    buildMentionNames,
    isChatNearBottom,
    populateChatLine: (line, payload, ctx) =>
      populateChatLine(line, payload, { ...ctx, doc: document }),
    renderChatHistoryFragment: (entries, ctx) =>
      renderChatHistoryFragment(entries, { ...ctx, doc: document }),
    resolveChatBubbleTarget,
    shouldAutoScrollChat,
    tokenizeChatText,
  };

  vm.runInNewContext(extractedSrc, sandbox);

  return {
    sandbox,
    counters,
    chatLog,
    chatBody,
    chatChannels,
    document,
    audioAlerts,
    bgChats,
    bubbles,
    announcements,
    pendingRafs,
    flushAnimationFrames,
    setLocale: (loc) => {
      currentLocale = loc;
    },
    setScrollTopRaw: (val) => {
      scrollTopValue = val;
    },
  };
}

test('hidden chat drawer skips live DOM mutations, selector scans, and layout reads across 120 messages while keeping alerts and mentions', () => {
  const h = createChatHarness({ chatHidden: true });
  h.document.hidden = true;

  for (let i = 0; i < 120; i += 1) {
    h.sandbox.say({
      id: 'p1',
      name: 'Elena',
      color: '#4ad8c8',
      text: i === 50 ? 'Hey @Alex look here!' : `Room message ${i}`,
      ts: 1_700_000_000_000 + i * 1000,
    });
  }

  assert.equal(h.counters.createdLi, 0, 'should create 0 <li> elements while chat is hidden');
  assert.equal(h.counters.appendCalls, 0, 'should perform 0 chatLog.append() calls while hidden');
  assert.equal(h.counters.querySelectorCalls, 0, 'should perform 0 querySelector() calls');
  assert.equal(h.counters.scrollHeightReads, 0, 'should perform 0 scrollHeight reads while hidden');
  assert.equal(h.counters.scrollTopReads, 0, 'should perform 0 scrollTop reads while hidden');
  assert.equal(h.counters.scrollTopWrites, 0, 'should perform 0 scrollTop writes while hidden');
  assert.equal(h.counters.clientHeightReads, 0, 'should perform 0 clientHeight reads while hidden');
  assert.equal(h.counters.rafScheduled, 0, 'should schedule 0 rAF scroll callbacks while hidden');
  assert.equal(h.sandbox.getState().chatLogDirty, true);
  assert.equal(h.chatChannels.getTotalUnread(), 120);
  assert.equal(h.chatChannels.getMessages().length, 80);
  assert.equal(h.bubbles.length, 120);
  assert.equal(h.audioAlerts.length, 120);
  assert.equal(h.audioAlerts[50], 'mention', 'self-mention must still trigger mention audio alert');
  assert.equal(h.audioAlerts[0], 'public');
  assert.equal(h.bgChats.length, 120);
  assert.equal(
    h.bgChats[50].hasSelfMention,
    true,
    'backgroundAlerts must still record hasSelfMention',
  );

  // Opening chat renders all 80 buffered messages in one replaceChildren(frag) and schedules 1 rAF scroll
  h.sandbox.setChatOpen(true);
  assert.equal(h.sandbox.getState().chatLogDirty, false);
  assert.equal(h.counters.replaceChildrenCalls, 1);
  assert.equal(h.chatLog.childElementCount, 80);
  assert.equal(h.sandbox.getState().queueLengths.room, 80);
  assert.equal(h.counters.rafScheduled, 1);
  assert.equal(h.counters.scrollTopWrites, 0, 'scroll write should be deferred to rAF');

  h.flushAnimationFrames();
  assert.equal(h.counters.scrollHeightReads, 1);
  assert.equal(h.counters.scrollTopWrites, 1);

  // Re-opening while clean does not rebuild DOM
  h.sandbox.setChatOpen(true);
  assert.equal(h.counters.replaceChildrenCalls, 1);
});

test('open chat drawer coalesces 120-message burst into 1 scroll rAF and evicts in O(1) without querySelector', () => {
  const h = createChatHarness({ chatHidden: false });

  for (let i = 0; i < 120; i += 1) {
    h.sandbox.say({
      id: 'p1',
      name: 'Elena',
      color: '#4ad8c8',
      text: `Open message ${i}`,
      ts: 1_700_000_000_000 + i * 1000,
    });
  }

  assert.equal(h.chatLog.childElementCount, 80, 'should retain 80 messages after 40 evictions');
  assert.equal(h.sandbox.getState().queueLengths.room, 80);
  assert.equal(
    h.counters.querySelectorCalls,
    0,
    'must never call chatLog.querySelector() for eviction',
  );
  assert.equal(h.counters.rafScheduled, 1, 'should coalesce all 120 scroll writes into 1 rAF');
  assert.equal(
    h.counters.scrollHeightReads,
    1,
    'only the first message should read isChatLogNearBottom() while rAF is pending',
  );
  assert.equal(h.counters.scrollTopWrites, 0, 'no synchronous scrollTop writes during burst');

  h.flushAnimationFrames();
  assert.equal(
    h.counters.scrollHeightReads,
    2,
    '1 initial near-bottom read + 1 rAF scrollHeight read',
  );
  assert.equal(h.counters.scrollTopWrites, 1, 'exactly 1 scrollTop write for the entire frame');
});

test('per-channel FIFO queues evict only the overflowing channel on the all tab without querySelector', () => {
  const h = createChatHarness({ chatHidden: false, activeTab: 'all' });

  h.sandbox.say({ id: 'p2', name: 'Mateo', text: 'Nearby hello', scope: 'nearby', ts: 1000 });
  h.sandbox.say({ id: 'p2', name: 'Mateo', text: 'Secret DM', dm: true, to: 'self-1', ts: 2000 });

  for (let i = 0; i < 85; i += 1) {
    h.sandbox.say({
      id: 'p1',
      name: 'Elena',
      text: `Room ${i}`,
      ts: 3000 + i * 1000,
    });
  }

  assert.equal(h.counters.querySelectorCalls, 0);
  const channels = h.chatLog.children.map((li) => li.dataset.channel);
  assert.equal(channels.filter((c) => c === 'room').length, 80);
  assert.equal(channels.filter((c) => c === 'nearby').length, 1);
  assert.equal(channels.filter((c) => c === 'dm').length, 1);
  assert.deepEqual({ ...h.sandbox.getState().queueLengths }, { room: 80, nearby: 1, dm: 1 });
});

test('applyChatTabSelection, replayChatHistory, and refreshChatLocale defer DOM writes while hidden and render on open', () => {
  const h = createChatHarness({ chatHidden: true });

  h.sandbox.replayChatHistory([
    { id: 'p1', name: 'Elena', text: 'History 1', ts: 1000 },
    { id: 'p2', name: 'Mateo', text: 'History 2', ts: 2000 },
  ]);
  assert.equal(h.counters.appendCalls, 0);
  assert.equal(h.counters.createdLi, 0);
  assert.equal(h.sandbox.getState().chatLogDirty, true);

  h.sandbox.applyChatTabSelection('room');
  assert.equal(h.counters.replaceChildrenCalls, 0);
  assert.equal(h.sandbox.getState().chatLogDirty, true);

  h.setLocale('ko');
  h.sandbox.refreshChatLocale();
  assert.equal(h.counters.refreshChatLogLocaleCalls, 0);
  assert.equal(h.sandbox.getState().chatLogDirty, true);

  h.sandbox.setChatOpen(true);
  assert.equal(h.counters.replaceChildrenCalls, 1);
  assert.equal(h.chatLog.childElementCount, 2);
  assert.equal(h.sandbox.getState().chatLogDirty, false);
  const firstTimeEl = h.chatLog.children[0].children[0];
  assert.equal(
    firstTimeEl.textContent,
    'ko-12:00',
    'reopened messages should render in updated locale',
  );
});

test('closing chat cancels a pending scroll rAF so it never reads scrollHeight on a hidden list', () => {
  const h = createChatHarness({ chatHidden: false });

  h.sandbox.say({ id: 'p1', name: 'Elena', text: 'Hello', ts: 1000 });
  assert.equal(h.counters.rafScheduled, 1);
  assert.equal(h.pendingRafs.size, 1);
  const readsBeforeClose = h.counters.scrollHeightReads;

  h.sandbox.setChatOpen(false);
  assert.equal(h.counters.rafCanceled, 1);
  assert.equal(h.pendingRafs.size, 0);

  h.flushAnimationFrames();
  assert.equal(h.counters.scrollHeightReads, readsBeforeClose);
  assert.equal(h.counters.scrollTopWrites, 0);
});

test('scrolled-up user is not auto-scrolled on remote messages and still increments jump-to-latest count', () => {
  const h = createChatHarness({ chatHidden: false });

  for (let i = 0; i < 20; i += 1) {
    h.sandbox.say({ id: 'p1', name: 'Elena', text: `Msg ${i}`, ts: 1000 + i * 100 });
  }
  h.flushAnimationFrames();
  // User scrolls back to top
  h.setScrollTopRaw(0);
  const rafsBefore = h.counters.rafScheduled;

  h.sandbox.say({ id: 'p1', name: 'Elena', text: 'New remote msg', ts: 5000 });
  assert.equal(h.counters.rafScheduled, rafsBefore, 'should not auto-scroll while scrolled up');
  assert.equal(h.sandbox.getState().scrolledUpUnreadCount, 1);

  // Sending own message auto-scrolls and resets scrolledUpUnreadCount
  h.sandbox.say({ id: 'self-1', name: 'Alex', text: 'My reply', ts: 6000 });
  assert.equal(h.counters.rafScheduled, rafsBefore + 1);
  assert.equal(h.sandbox.getState().scrolledUpUnreadCount, 0);
});

test('room switch and session reset paths cancel scheduled scroll, clear dirty flag, and clear line queues', () => {
  const helperMatch = hudSrc.match(/function resetChatAndRosterState\([\s\S]*?\n {2}\}\n/);
  assert.ok(helperMatch, 'expected function resetChatAndRosterState() in src/hud-session.js');
  const helperSrc = helperMatch[0];
  assert.match(
    helperSrc,
    /cancelScheduledChatScroll\(\);\s*chatLogDirty = false;\s*chatLogLiveRegion\.runSilentUpdate\(\(\) => \{\s*chatLog\.replaceChildren\(\);\s*\}\);\s*clearRenderedChatLines\(\);/,
    'expected resetChatAndRosterState in src/hud-session.js to cancel scroll, clear chatLogDirty, and clear renderedChatLinesByChannel',
  );
  const arriveSrc = extractFunction('arrive');
  const returnToLandingSrc = extractFunction('returnToLanding');
  assert.match(
    arriveSrc,
    /if \(isRoomSwitch\) \{[\s\S]*?resetChatAndRosterState\(/,
    'expected arrive() room-switch cleanup to call resetChatAndRosterState()',
  );
  assert.match(
    returnToLandingSrc,
    /resetChatAndRosterState\(/,
    'expected returnToLanding() to call resetChatAndRosterState()',
  );
});

test('live group mentions trigger polite announcements, mention chimes, and background alerts while suppressing self, history, and mismatched channels', () => {
  const h = createChatHarness({ chatHidden: false });
  h.document.hidden = true;

  // Remote live @everyone in room chat
  h.sandbox.say({
    id: 'p1',
    name: 'Elena',
    color: '#4ad8c8',
    text: '@everyone Standup starts now!',
    scope: 'room',
    ts: 1_700_000_001_000,
  });
  assert.deepEqual(h.audioAlerts, ['mention']);
  assert.deepEqual(h.announcements, ['chat.groupMentionRoomAnnounce:{"name":"Elena"}']);
  assert.equal(h.bgChats.length, 1);
  assert.equal(h.bgChats[0].hasGroupMention, true);
  assert.equal(h.bgChats[0].groupMentionKind, 'everyone');

  // Remote live @nearby in nearby chat
  h.sandbox.say({
    id: 'p2',
    name: 'Mateo',
    color: '#f6ba70',
    text: '@nearby gather by the fountain',
    scope: 'nearby',
    ts: 1_700_000_002_000,
  });
  assert.deepEqual(h.audioAlerts, ['mention', 'mention']);
  assert.equal(h.announcements[1], 'chat.groupMentionNearbyAnnounce:{"name":"Mateo"}');
  assert.equal(h.bgChats[1].hasGroupMention, true);
  assert.equal(h.bgChats[1].groupMentionKind, 'nearby');

  // Mismatched channel (@nearby in room) does not trigger mention alert or announcement
  h.sandbox.say({
    id: 'p1',
    name: 'Elena',
    color: '#4ad8c8',
    text: '@nearby in room channel',
    scope: 'room',
    ts: 1_700_000_003_000,
  });
  assert.equal(h.audioAlerts.length, 2);
  assert.equal(h.announcements.length, 2);
  assert.equal(h.bgChats[2].hasGroupMention, false);
  assert.equal(h.bgChats[2].groupMentionKind, null);

  // Self outgoing message and replayed history never fire chimes, announcements, or background alerts
  h.sandbox.say({
    id: 'self-1',
    name: 'Alex',
    color: '#ffffff',
    text: '@everyone from self',
    scope: 'room',
    ts: 1_700_000_004_000,
  });
  h.sandbox.say(
    {
      id: 'p1',
      name: 'Elena',
      color: '#4ad8c8',
      text: '@everyone from history',
      scope: 'room',
      ts: 1_700_000_005_000,
    },
    { fromHistory: true },
  );
  assert.equal(h.audioAlerts.length, 2);
  assert.equal(h.announcements.length, 2);
  assert.equal(h.bgChats.length, 3);

  // Hidden chat fallback still triggers mention chime and records group mention metadata
  h.sandbox.setChatOpen(false);
  h.sandbox.say({
    id: 'p2',
    name: 'Mateo',
    color: '#f6ba70',
    text: '@here hidden drawer check',
    scope: 'room',
    ts: 1_700_000_006_000,
  });
  assert.equal(h.audioAlerts[2], 'mention');
  assert.equal(h.bgChats[3].hasGroupMention, true);
  assert.equal(h.bgChats[3].groupMentionKind, 'here');
});
