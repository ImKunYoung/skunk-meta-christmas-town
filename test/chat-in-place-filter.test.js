import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { resolveChatBubbleTarget } from '../src/chat-bubble.js';
import { CHAT_CHANNEL_BUFFER_LIMIT, createChatChannelStore } from '../src/chat-channels.js';
import {
  buildMentionNames,
  CHAT_SCROLL_BOTTOM_THRESHOLD,
  findAdjacentChatLineControl,
  findFocusableChatLineControl,
  isChatNearBottom,
  populateChatLine,
  renderChatHistoryFragment,
  shouldAutoScrollChat,
  tokenizeChatText,
} from '../src/chat-format.js';
import { preserveFocusAcrossUpdate } from '../src/focus.js';
import { createChatLogLiveRegionController } from '../src/hud-session.js';
import { createSearchFieldController, DEFAULT_SEARCH_DEBOUNCE_MS } from '../src/search-field.js';

const hudSrc = readFileSync(new URL('../src/hud-session.js', import.meta.url), 'utf8');

function extractFunction(name) {
  const re = new RegExp(`function ${name}\\([\\s\\S]*?\\n {2}\\}`);
  const match = hudSrc.match(re);
  assert.ok(match, `expected function ${name}() in src/hud-session.js`);
  return match[0];
}

function createInPlaceChatHarness({
  chatHidden = false,
  activeTab = 'all',
  selfName = 'Alex',
} = {}) {
  const counters = {
    createdElements: 0,
    createdElementsNS: 0,
    createdTextNodes: 0,
    addedListeners: 0,
    removedNodes: 0,
    replaceChildrenCalls: 0,
    renderChatDmThreadsCalls: 0,
    silentUpdates: 0,
    restoreNowCalls: 0,
    populateLineCalls: 0,
  };

  let activeElement = null;

  const makeElement = (tagName, { trackCreation = true } = {}) => {
    if (trackCreation && tagName !== '#fragment') counters.createdElements += 1;
    const listeners = new Map();
    const el = {
      nodeType: tagName === '#fragment' ? 11 : 1,
      tagName,
      children: [],
      parentNode: null,
      dataset: {},
      className: '',
      textContent: '',
      value: '',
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
        remove(...names) {
          const set = new Set(el.className.split(/\s+/).filter(Boolean));
          for (const n of names) set.delete(n);
          el.className = [...set].join(' ');
        },
        contains(name) {
          return el.className.split(/\s+/).filter(Boolean).includes(name);
        },
      },
      setAttribute(name, value) {
        el.attributes[name] = String(value);
      },
      getAttribute(name) {
        return el.attributes[name] ?? null;
      },
      removeAttribute(name) {
        delete el.attributes[name];
      },
      addEventListener(type, fn) {
        counters.addedListeners += 1;
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type).add(fn);
      },
      removeEventListener(type, fn) {
        listeners.get(type)?.delete(fn);
      },
      dispatchEvent(event) {
        const set = listeners.get(event.type);
        if (!set) return;
        for (const fn of [...set]) fn(event);
      },
      focus() {
        activeElement = el;
      },
      contains(target) {
        let cur = target;
        while (cur) {
          if (cur === el) return true;
          cur = cur.parentNode;
        }
        return false;
      },
      closest(selector) {
        let cur = el;
        while (cur) {
          if (selector === 'li' && cur.tagName === 'li') return cur;
          cur = cur.parentNode;
        }
        return null;
      },
      querySelector(selector) {
        return el.querySelectorAll(selector)[0] ?? null;
      },
      querySelectorAll(selector) {
        const results = [];
        const className = selector.startsWith('.') ? selector.slice(1) : null;
        const walk = (node) => {
          for (const child of node.children || []) {
            if (className && child.classList?.contains(className)) {
              results.push(child);
            }
            walk(child);
          }
        };
        walk(el);
        return results;
      },
      remove() {
        if (!el.parentNode) return;
        const idx = el.parentNode.children.indexOf(el);
        if (idx !== -1) el.parentNode.children.splice(idx, 1);
        el.parentNode = null;
        counters.removedNodes += 1;
      },
      append(...items) {
        for (const item of items) {
          if (typeof item === 'string') {
            el.children.push({ nodeType: 3, tagName: '#text', textContent: item, parentNode: el });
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
    get activeElement() {
      return activeElement;
    },
    createDocumentFragment: () => makeElement('#fragment', { trackCreation: false }),
    createElement: (tag) => makeElement(tag),
    createElementNS: (_ns, tag) => {
      counters.createdElementsNS += 1;
      return makeElement(tag, { trackCreation: false });
    },
    createTextNode: (val) => {
      counters.createdTextNodes += 1;
      return { nodeType: 3, tagName: '#text', textContent: String(val), parentNode: null };
    },
  };

  const chatLog = makeElement('ol', { trackCreation: false });
  const origReplaceChildren = chatLog.replaceChildren.bind(chatLog);
  chatLog.replaceChildren = (...items) => {
    counters.replaceChildrenCalls += 1;
    return origReplaceChildren(...items);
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
      return chatLog.children.filter((c) => !c.hidden).length * 24;
    },
  });
  chatLog.scrollTop = 0;
  chatLog.clientHeight = 200;

  const chatSearchInput = makeElement('input', { trackCreation: false });
  const chatSearchClear = makeElement('button', { trackCreation: false });
  const chatBody = { hidden: chatHidden };
  const chatEmpty = { hidden: false, textContent: '' };
  const chatChannels = createChatChannelStore();
  if (activeTab !== 'all') {
    chatChannels.setActiveTab(activeTab, { chatOpen: !chatHidden });
  }

  let liveFrameSeq = 0;
  const liveRegionBase = createChatLogLiveRegionController(chatLog, {
    scheduleFrame: () => ++liveFrameSeq,
    cancelFrame: () => {},
  });
  const chatLogLiveRegion = {
    runSilentUpdate(fn) {
      counters.silentUpdates += 1;
      return liveRegionBase.runSilentUpdate(fn);
    },
    restoreNow() {
      counters.restoreNowCalls += 1;
      return liveRegionBase.restoreNow();
    },
    destroy: () => liveRegionBase.destroy(),
  };

  const announcements = [];
  const pendingTimers = new Map();
  let timerSeq = 0;

  const extractedSrc = [
    'let scrolledUpUnreadCount = 0;',
    'let chatLogDirty = false;',
    'let chatScrollRafId = null;',
    'let chatQuery = "";',
    'let chatTarget = null;',
    'let deferDmChipSync = false;',
    'let chatReplyTarget = null;',
    'let localTypingActive = false;',
    'let cachedMentionNames = null;',
    'const renderedChatLinesByChannel = { room: [], nearby: [], dm: [] };',
    'const renderedChatLinesById = new Map();',
    'const renderedChatLinesBySeq = new Map();',
    'const renderedChatEntriesByLine = new WeakMap();',
    extractFunction('chatMessageKey'),
    extractFunction('getMentionNames'),
    extractFunction('getChatTabLabel'),
    extractFunction('updateChatEmptyState'),
    extractFunction('clearRenderedChatLines'),
    extractFunction('rebuildRenderedChatLines'),
    extractFunction('renderChatLogForActiveTab'),
    extractFunction('applyChatLogFilter'),
    extractFunction('applyChatTabSelection'),
    extractFunction('selectDmPartnerChip'),
    extractFunction('setChatTarget'),
    extractFunction('clearChatTarget'),
    extractFunction('findRenderedChatLineById'),
    extractFunction('applyChatLineMutationPacket'),
    extractFunction('applyChatEditPacket'),
    extractFunction('makeChatCtx'),
    extractFunction('say'),
    'function setChatQueryRaw(val) { chatQuery = val; }',
    'function getChatQuery() { return chatQuery; }',
  ].join('\n');

  const sandbox = {
    document,
    chatBody,
    chatLog,
    chatEmpty,
    chatChannels,
    chatLogLiveRegion,
    chatTabsController: { setActiveTab() {} },
    renderedChatKeys: new Set(),
    blockedPeers: new Set(),
    others: new Map([
      ['p1', { id: 'p1', name: 'Elena', color: '#4ad8c8' }],
      ['p2', { id: 'p2', name: 'Mateo', color: '#f5b841' }],
    ]),
    self: { id: 'self-1', name: selfName, color: '#ffffff' },
    chatAlertsEnabled: true,
    quietMode: false,
    cocoAudio: { playChatAlert() {} },
    backgroundAlerts: { recordBackgroundChat() {} },
    world: { showBubble() {}, showLocalBubble() {} },
    announcer: {
      announcePolite: (msg, opts) => {
        announcements.push({ msg, opts });
        return true;
      },
    },
    projectVisitorAvailability: () => ({ canMessage: true }),
    isChatComposerBlocked: () => false,
    stopLocalTyping: () => {},
    clearChatReplyTarget: () => {},
    renderChatTarget: () => {},
    renderChatReplyTarget: () => {},
    renderPinnedMessagesBar: () => {},
    refreshAffectedChatLines: () => {},
    setChatScope: () => {},
    updateUnread: () => {},
    updateChatJumpLatest: () => {},
    resetScrolledUpUnread: () => {
      sandbox.scrolledUpUnreadCount = 0;
    },
    scheduleChatScrollToBottom: () => {},
    isChatLogNearBottom: () => true,
    startDirectMessage: () => {},
    reportUnavailableDm: () => {},
    renderChatDmThreads: () => {
      counters.renderChatDmThreadsCalls += 1;
    },
    getLocale: () => 'en',
    t: (key, vars) => (vars ? `${key}:${JSON.stringify(vars)}` : key),
    formatChatTime: () => '12:00',
    CHAT_SCROLL_BOTTOM_THRESHOLD,
    buildMentionNames,
    isChatNearBottom,
    populateChatLine: (line, payload, ctx) => {
      counters.populateLineCalls += 1;
      return populateChatLine(line, payload, { ...ctx, doc: document });
    },
    renderChatHistoryFragment: (entries, ctx) =>
      renderChatHistoryFragment(entries, { ...ctx, doc: document }),
    resolveChatBubbleTarget,
    shouldAutoScrollChat,
    tokenizeChatText,
    preserveFocusAcrossUpdate,
    findFocusableChatLineControl,
    findAdjacentChatLineControl,
  };

  vm.runInNewContext(extractedSrc, sandbox);

  const chatSearchController = createSearchFieldController({
    input: chatSearchInput,
    clearBtn: chatSearchClear,
    announcer: sandbox.announcer,
    dedupeKey: 'chat-search',
    debounceMs: DEFAULT_SEARCH_DEBOUNCE_MS,
    onQueryChange: (nextValue) => {
      sandbox.setChatQueryRaw(nextValue);
      return sandbox.applyChatLogFilter();
    },
    formatStatus: ({ count, total, cleared }) =>
      cleared ? `cleared:${count}/${total}` : `results:${count}/${total}`,
    setTimer: (fn, ms) => {
      const id = ++timerSeq;
      pendingTimers.set(id, { fn, ms });
      return id;
    },
    clearTimer: (id) => {
      pendingTimers.delete(id);
    },
  });

  const resetCounters = () => {
    for (const key of Object.keys(counters)) counters[key] = 0;
  };

  const flushTimers = () => {
    const entries = [...pendingTimers.values()];
    pendingTimers.clear();
    for (const entry of entries) entry.fn();
  };

  return {
    sandbox,
    counters,
    resetCounters,
    chatLog,
    chatEmpty,
    chatChannels,
    chatSearchInput,
    chatSearchController,
    announcements,
    pendingTimers,
    flushTimers,
    document,
  };
}

test('createChatChannelStore.addMessage returns evictedEntries with messageId and _seq', () => {
  const store = createChatChannelStore({ limit: 3 });
  const first = store.addMessage({ messageId: 'm-1', id: 'p1', name: 'Elena', text: 'One', ts: 1 });
  store.addMessage({ messageId: 'm-2', id: 'p1', name: 'Elena', text: 'Two', ts: 2 });
  store.addMessage({ messageId: 'm-3', id: 'p1', name: 'Elena', text: 'Three', ts: 3 });
  assert.equal(first.evicted, false);
  assert.deepEqual(first.evictedEntries, []);

  const fourth = store.addMessage({
    messageId: 'm-4',
    id: 'p1',
    name: 'Elena',
    text: 'Four',
    ts: 4,
  });
  assert.equal(fourth.evicted, true);
  assert.equal(fourth.evictedEntries.length, 1);
  assert.equal(fourth.evictedEntries[0].messageId, 'm-1');
  assert.equal(fourth.evictedEntries[0]._seq, first.entry._seq);
});

test('typing 5 characters into chatSearchInput at 240-message capacity creates 0 DOM nodes, attaches 0 listeners, and never calls replaceChildren', () => {
  const h = createInPlaceChatHarness({ chatHidden: false, activeTab: 'all' });

  for (let i = 0; i < CHAT_CHANNEL_BUFFER_LIMIT; i += 1) {
    h.sandbox.say({
      messageId: `room-${i}`,
      id: 'p1',
      name: 'Elena',
      color: '#4ad8c8',
      text: i === 42 ? 'Meet at the plaza fountain' : `Room message ${i}`,
      ts: 1_000 + i * 10,
    });
    h.sandbox.say({
      messageId: `nearby-${i}`,
      id: 'p2',
      name: 'Mateo',
      color: '#f5b841',
      text: i === 15 ? 'Plazas look bright tonight' : `Nearby message ${i}`,
      scope: 'nearby',
      ts: 1_001 + i * 10,
    });
    h.sandbox.say({
      messageId: `dm-${i}`,
      id: 'p1',
      name: 'Elena',
      color: '#4ad8c8',
      text: i === 70 ? 'Secret plaza meetup' : `DM message ${i}`,
      dm: true,
      to: 'self-1',
      ts: 1_002 + i * 10,
    });
  }

  assert.equal(h.chatLog.children.length, 240);
  h.chatSearchInput.focus();
  h.resetCounters();
  h.announcements.length = 0;

  for (const typed of ['p', 'pl', 'pla', 'plaz', 'plaza']) {
    h.chatSearchInput.value = typed;
    h.chatSearchInput.dispatchEvent({ type: 'input' });
  }

  assert.equal(h.counters.createdElements, 0, '0 DOM elements should be created during search');
  assert.equal(h.counters.createdElementsNS, 0, '0 SVG elements should be created during search');
  assert.equal(h.counters.createdTextNodes, 0, '0 text nodes should be created during search');
  assert.equal(h.counters.removedNodes, 0, '0 DOM nodes should be removed during search');
  assert.equal(h.counters.addedListeners, 0, '0 listeners should be attached during search');
  assert.equal(
    h.counters.replaceChildrenCalls,
    0,
    'chatLog.replaceChildren must never be called during search',
  );
  assert.equal(
    h.counters.renderChatDmThreadsCalls,
    0,
    'renderChatDmThreads must be skipped during pure search updates',
  );
  assert.equal(h.counters.silentUpdates, 5, 'each keystroke filter toggle must run silently');
  assert.equal(h.document.activeElement, h.chatSearchInput, 'chatSearchInput must retain focus');

  const visibleLines = h.chatLog.children.filter((li) => !li.hidden);
  assert.equal(visibleLines.length, 3);
  assert.equal(h.chatEmpty.hidden, true);
  assert.equal(h.pendingTimers.size, 1);
  assert.equal([...h.pendingTimers.values()][0].ms, DEFAULT_SEARCH_DEBOUNCE_MS);
  h.flushTimers();
  assert.equal(h.announcements.at(-1)?.msg, 'results:3/240');

  // Typing a non-matching query shows chatEmpty without rebuilding DOM
  h.chatSearchInput.value = 'plazzzzz';
  h.chatSearchInput.dispatchEvent({ type: 'input' });
  assert.equal(h.counters.replaceChildrenCalls, 0);
  assert.equal(h.chatLog.children.filter((li) => !li.hidden).length, 0);
  assert.equal(h.chatEmpty.hidden, false);
  assert.equal(h.chatEmpty.textContent, 'chat.searchNoMatches');

  // Clearing search restores all 240 lines in place
  h.chatSearchController.clear({ focusInput: true, announce: true });
  assert.equal(h.counters.replaceChildrenCalls, 0);
  assert.equal(h.counters.createdElements, 0);
  assert.equal(h.chatLog.children.filter((li) => !li.hidden).length, 240);
  assert.equal(h.chatEmpty.hidden, true);
  assert.equal(h.announcements.at(-1)?.msg, 'cleared:240/240');
});

test('filtered eviction under chatQuery and activeDmPartnerId removes only 1 <li> with 0 replaceChildren calls', () => {
  const h = createInPlaceChatHarness({ chatHidden: false, activeTab: 'all' });

  for (let i = 0; i < CHAT_CHANNEL_BUFFER_LIMIT; i += 1) {
    h.sandbox.say({
      messageId: `room-${i}`,
      id: 'p1',
      name: 'Elena',
      text: i === 0 ? 'unique-needle-first' : `Regular room message ${i}`,
      ts: 1000 + i * 100,
    });
  }

  // Filter to only match the oldest room message (room-0)
  h.chatSearchController.setQuery('unique-needle-first');
  assert.equal(h.chatLog.children.filter((li) => !li.hidden).length, 1);
  assert.equal(h.chatEmpty.hidden, true);

  h.resetCounters();
  h.announcements.length = 0;

  // Incoming non-matching message evicts room-0 -> removes only room-0, appends 1 hidden <li>, updates chatEmpty
  h.sandbox.say({
    messageId: 'room-80',
    id: 'p1',
    name: 'Elena',
    text: 'New unrelated message with @Alex mention',
    ts: 99_999,
  });

  assert.equal(
    h.counters.replaceChildrenCalls,
    0,
    'filtered eviction must not call chatLog.replaceChildren',
  );
  assert.equal(h.counters.removedNodes, 1, 'filtered eviction must remove only 1 evicted <li>');
  assert.equal(
    h.counters.silentUpdates,
    1,
    'appending a hidden line must silence chatLogLiveRegion',
  );
  assert.equal(h.chatLog.children.length, CHAT_CHANNEL_BUFFER_LIMIT);
  assert.equal(
    h.chatLog.children.some((li) => li.dataset.messageId === 'room-0'),
    false,
    'evicted message room-0 should be removed',
  );
  const newest = h.chatLog.children.at(-1);
  assert.equal(newest.dataset.messageId, 'room-80');
  assert.equal(newest.hidden, true, 'non-matching incoming line should be mounted hidden');
  assert.equal(
    h.chatEmpty.hidden,
    false,
    'chatEmpty should appear when the last visible matching message is evicted',
  );
  assert.ok(
    h.announcements.some((a) => a.msg.startsWith('chat.mentionAnnounce')),
    'self-mention polite announcement must still fire for hidden incoming lines',
  );

  // Now verify DM partner filtered eviction on the dm tab
  h.chatSearchController.setQuery('');
  h.sandbox.applyChatTabSelection('dm');
  for (let i = 0; i < CHAT_CHANNEL_BUFFER_LIMIT; i += 1) {
    h.sandbox.say({
      messageId: `dm-${i}`,
      id: i % 2 === 0 ? 'p1' : 'p2',
      name: i % 2 === 0 ? 'Elena' : 'Mateo',
      text: `DM ${i}`,
      dm: true,
      to: 'self-1',
      ts: 100_000 + i * 100,
    });
  }
  h.sandbox.selectDmPartnerChip('p1');
  h.resetCounters();

  h.sandbox.say({
    messageId: 'dm-80',
    id: 'p2',
    name: 'Mateo',
    text: 'New DM from Mateo',
    dm: true,
    to: 'self-1',
    ts: 200_000,
  });

  assert.equal(
    h.counters.replaceChildrenCalls,
    0,
    'DM partner filtered eviction must not call chatLog.replaceChildren',
  );
  assert.equal(h.counters.removedNodes, 1, 'DM eviction must remove only 1 evicted <li>');
  assert.equal(h.chatLog.children.length, CHAT_CHANNEL_BUFFER_LIMIT);
  assert.equal(
    h.chatLog.children.some((li) => li.dataset.messageId === 'dm-0'),
    false,
    'oldest DM dm-0 should be evicted',
  );
  assert.equal(
    h.chatLog.children.at(-1).hidden,
    true,
    'DM from non-selected partner should mount hidden',
  );
});

test('remote chat_edit under active chatQuery updates only the edited <li>, toggles visibility, and updates chatEmpty.hidden', () => {
  const h = createInPlaceChatHarness({ chatHidden: false, activeTab: 'all' });

  h.sandbox.say({
    messageId: 'm-1',
    id: 'p1',
    name: 'Elena',
    text: 'Alpha plaza message',
    ts: 1000,
  });
  h.sandbox.say({
    messageId: 'm-2',
    id: 'p2',
    name: 'Mateo',
    text: 'Beta tower message',
    ts: 2000,
  });

  h.chatSearchController.setQuery('plaza');
  assert.equal(h.chatLog.children[0].hidden, false);
  assert.equal(h.chatLog.children[1].hidden, true);
  assert.equal(h.chatEmpty.hidden, true);

  const line1Ref = h.chatLog.children[0];
  const line2Ref = h.chatLog.children[1];
  h.resetCounters();

  // Edit m-1 so it stops matching "plaza" -> hides m-1, shows chatEmpty, 0 replaceChildren
  h.sandbox.applyChatEditPacket({
    type: 'chat_edit',
    messageId: 'm-1',
    text: 'Alpha bridge message',
    editedAt: 3000,
  });

  assert.equal(h.counters.replaceChildrenCalls, 0, 'filtered edit must not rebuild chatLog');
  assert.equal(h.counters.populateLineCalls, 1, 'only the single edited <li> should repopulate');
  assert.equal(h.chatLog.children[0], line1Ref, 'existing <li> node must be reused in place');
  assert.equal(line1Ref.hidden, true, 'edited line that stops matching must be hidden');
  assert.equal(h.chatEmpty.hidden, false, 'chatEmpty must show when no visible matches remain');

  h.resetCounters();

  // Edit hidden m-2 so it starts matching "plaza" -> unhides m-2, hides chatEmpty, 0 replaceChildren
  h.sandbox.applyChatEditPacket({
    type: 'chat_edit',
    messageId: 'm-2',
    text: 'Beta plaza message',
    editedAt: 4000,
  });

  assert.equal(h.counters.replaceChildrenCalls, 0, 'filtered edit must not rebuild chatLog');
  assert.equal(h.counters.populateLineCalls, 1, 'only the single edited <li> should repopulate');
  assert.equal(h.chatLog.children[1], line2Ref, 'existing <li> node must be reused in place');
  assert.equal(line2Ref.hidden, false, 'edited line that starts matching must become visible');
  assert.equal(h.chatEmpty.hidden, true, 'chatEmpty must hide once a match becomes visible');
});

test('tab switches and DM partner chip switches invoke renderChatDmThreads at most once and DM chip switches create 0 DOM nodes', () => {
  const h = createInPlaceChatHarness({ chatHidden: false, activeTab: 'all' });

  h.sandbox.say({
    messageId: 'dm-a',
    id: 'p1',
    name: 'Elena',
    text: 'Hi from Elena',
    dm: true,
    to: 'self-1',
    ts: 1000,
  });
  h.sandbox.say({
    messageId: 'dm-b',
    id: 'p2',
    name: 'Mateo',
    text: 'Hi from Mateo',
    dm: true,
    to: 'self-1',
    ts: 2000,
  });

  h.resetCounters();
  h.sandbox.applyChatTabSelection('dm');
  assert.equal(
    h.counters.renderChatDmThreadsCalls,
    1,
    'applyChatTabSelection must invoke renderChatDmThreads once',
  );
  assert.equal(h.chatLog.children.length, 2, 'all DM messages remain mounted on dm tab');

  // Switch to partner p1
  h.resetCounters();
  h.sandbox.selectDmPartnerChip('p1');
  assert.equal(
    h.counters.renderChatDmThreadsCalls,
    1,
    'selectDmPartnerChip(p1) must invoke renderChatDmThreads once',
  );
  assert.equal(h.counters.replaceChildrenCalls, 0, 'DM chip switch must not rebuild chatLog');
  assert.equal(h.counters.createdElements, 0, 'DM chip switch must create 0 DOM nodes');
  assert.equal(h.counters.addedListeners, 0, 'DM chip switch must attach 0 listeners');
  assert.equal(h.chatLog.children[0].hidden, false);
  assert.equal(h.chatLog.children[1].hidden, true);

  // Switch directly from partner p1 to partner p2 (when chatTarget was already p1)
  h.resetCounters();
  h.sandbox.selectDmPartnerChip('p2');
  assert.equal(
    h.counters.renderChatDmThreadsCalls,
    1,
    'switching from p1 to p2 must invoke renderChatDmThreads once',
  );
  assert.equal(h.counters.replaceChildrenCalls, 0);
  assert.equal(h.counters.createdElements, 0);
  assert.equal(h.chatLog.children[0].hidden, true);
  assert.equal(h.chatLog.children[1].hidden, false);

  // Switch back to All DMs (when chatTarget was p2)
  h.resetCounters();
  h.sandbox.selectDmPartnerChip('');
  assert.equal(
    h.counters.renderChatDmThreadsCalls,
    1,
    'switching back to All DMs must invoke renderChatDmThreads once',
  );
  assert.equal(h.counters.replaceChildrenCalls, 0);
  assert.equal(h.counters.createdElements, 0);
  assert.equal(h.chatLog.children[0].hidden, false);
  assert.equal(h.chatLog.children[1].hidden, false);
});
