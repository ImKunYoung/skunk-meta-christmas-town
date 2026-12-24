import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import vm from 'node:vm';
import { projectVisitorAvailability } from '../shared/presence.js';
import { createAnnouncer } from '../src/announcer.js';
import {
  applyMentionSelection,
  CHAT_MAX_LENGTH,
  CHAT_SCROLL_BOTTOM_THRESHOLD,
  CURATED_EMOJIS,
  createTypingTracker,
  filterMentionCandidates,
  findMentionQuery,
  formatTypingIndicator,
  insertEmojiAtCursor,
  isChatNearBottom,
  populateChatLine,
  refreshChatLogLocale,
  renderChatTokens,
  renderMentionSuggestions,
  shouldAutoScrollChat,
  TYPING_EXPIRE_MS,
  tokenizeChatText,
} from '../src/chat-format.js';
import { getLocale, t as realT, setLocale } from '../src/i18n-core.js';

function createFakeDocument() {
  class FakeNode {
    constructor(nodeType, tagName = null) {
      this.nodeType = nodeType;
      this.tagName = tagName;
      this.children = [];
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
      this.href = '';
      this.target = '';
      this.rel = '';
      this.text = '';
      this.textContent = '';
      this.innerHTMLUsed = false;
    }
    set innerHTML(_val) {
      this.innerHTMLUsed = true;
      throw new Error('innerHTML must never be used for chat rendering');
    }
    setAttribute(name, value) {
      this.attributes[name] = String(value);
    }
    addEventListener(type, fn) {
      this.listeners[type] = fn;
    }
    replaceChildren(...items) {
      this.children = [];
      this.append(...items);
    }
    append(...items) {
      for (const item of items) this.children.push(item);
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
    createDocumentFragment() {
      return new FakeNode(11, '#fragment');
    },
    createElement(tag) {
      return new FakeNode(1, tag.toLowerCase());
    },
    createTextNode(value) {
      const node = new FakeNode(3, '#text');
      node.text = String(value);
      return node;
    },
  };
}

test('tokenizeChatText highlights @self and active visitor mentions with word boundaries', () => {
  const result = tokenizeChatText('On my way @Alex and @Mateo, ignoring @Unknown and @Alexander!', {
    selfName: 'Alex',
    activeNames: ['Mateo', 'Elena'],
  });
  assert.equal(result.hasSelfMention, true);
  assert.equal(result.hasMention, true);
  assert.equal(result.hasLink, false);
  assert.deepEqual(result.tokens, [
    { type: 'text', value: 'On my way ' },
    { type: 'mention', value: '@Alex', targetName: 'Alex', isSelf: true },
    { type: 'text', value: ' and ' },
    { type: 'mention', value: '@Mateo', targetName: 'Mateo', isSelf: false },
    { type: 'text', value: ', ignoring @Unknown and @Alexander!' },
  ]);
});

test('tokenizeChatText matches mentions case-insensitively and ignores email addresses', () => {
  const result = tokenizeChatText('Email foo@alex.com or ping @alex.', {
    selfName: 'Alex',
    activeNames: [],
  });
  assert.equal(result.hasSelfMention, true);
  assert.deepEqual(result.tokens, [
    { type: 'text', value: 'Email foo@alex.com or ping ' },
    { type: 'mention', value: '@alex', targetName: 'Alex', isSelf: true },
    { type: 'text', value: '.' },
  ]);
});

test('tokenizeChatText supports multi-word and Korean visitor names longest-first', () => {
  const result = tokenizeChatText('안녕 @김민수철 아니고 @김민수, and @Elena Ruiz!', {
    selfName: '김민수',
    activeNames: ['Elena', 'Elena Ruiz'],
  });
  assert.equal(result.hasSelfMention, true);
  assert.deepEqual(result.tokens, [
    { type: 'text', value: '안녕 @김민수철 아니고 ' },
    { type: 'mention', value: '@김민수', targetName: '김민수', isSelf: true },
    { type: 'text', value: ', and ' },
    { type: 'mention', value: '@Elena Ruiz', targetName: 'Elena Ruiz', isSelf: false },
    { type: 'text', value: '!' },
  ]);
});

test('tokenizeChatText matches Korean honorifics, particles, combined suffixes, and mixed-script names', () => {
  const result = tokenizeChatText(
    '안녕 @민수님, @지영야! @Marisol님 @김민수에게 @민수님께 @지민이가 인사해.',
    {
      selfName: '민수',
      activeNames: ['지영', 'Marisol', '김민수', '지민'],
    },
  );
  assert.equal(result.hasMention, true);
  assert.equal(result.hasSelfMention, true);
  assert.deepEqual(result.tokens, [
    { type: 'text', value: '안녕 ' },
    { type: 'mention', value: '@민수', targetName: '민수', isSelf: true },
    { type: 'text', value: '님, ' },
    { type: 'mention', value: '@지영', targetName: '지영', isSelf: false },
    { type: 'text', value: '야! ' },
    { type: 'mention', value: '@Marisol', targetName: 'Marisol', isSelf: false },
    { type: 'text', value: '님 ' },
    { type: 'mention', value: '@김민수', targetName: '김민수', isSelf: false },
    { type: 'text', value: '에게 ' },
    { type: 'mention', value: '@민수', targetName: '민수', isSelf: true },
    { type: 'text', value: '님께 ' },
    { type: 'mention', value: '@지민', targetName: '지민', isSelf: false },
    { type: 'text', value: '이가 인사해.' },
  ]);
});

test('tokenizeChatText preserves longest-first tie-breaking with Korean suffixes and rejects arbitrary trailing letters', () => {
  const tieBreak = tokenizeChatText('@김민수님 @김민수님께 @김민수철 @김민수님철', {
    selfName: '김민수님',
    activeNames: ['김민수'],
  });
  assert.equal(tieBreak.hasSelfMention, true);
  assert.deepEqual(tieBreak.tokens, [
    { type: 'mention', value: '@김민수님', targetName: '김민수님', isSelf: true },
    { type: 'text', value: ' ' },
    { type: 'mention', value: '@김민수님', targetName: '김민수님', isSelf: true },
    { type: 'text', value: '께 @김민수철 @김민수님철' },
  ]);

  const rejected = tokenizeChatText(
    'Hi @Alexander and @김민수철, foo@alex.com https://coco.plaza/@Alex',
    {
      selfName: 'Alex',
      activeNames: ['김민수'],
    },
  );
  assert.equal(rejected.hasMention, false);
  assert.equal(rejected.hasSelfMention, false);
  assert.equal(rejected.hasLink, true);
});

test('tokenizeChatText detects http/https URLs, trims trailing punctuation, and preserves balanced parens', () => {
  const result = tokenizeChatText(
    'See (https://coco.plaza/agenda), http://example.org/test! and https://en.wikipedia.org/wiki/Coco_(2017_film).',
  );
  assert.equal(result.hasLink, true);
  assert.deepEqual(result.tokens, [
    { type: 'text', value: 'See (' },
    { type: 'link', href: 'https://coco.plaza/agenda', label: 'https://coco.plaza/agenda' },
    { type: 'text', value: '), ' },
    { type: 'link', href: 'http://example.org/test', label: 'http://example.org/test' },
    { type: 'text', value: '! and ' },
    {
      type: 'link',
      href: 'https://en.wikipedia.org/wiki/Coco_(2017_film)',
      label: 'https://en.wikipedia.org/wiki/Coco_(2017_film)',
    },
    { type: 'text', value: '.' },
  ]);
});

test('tokenizeChatText rejects javascript: and data: schemes and does not split @mention inside a URL', () => {
  const result = tokenizeChatText(
    'Ignore javascript:alert(1) data:text/html,<b>x</b> but link https://coco.plaza/@Alex',
    { selfName: 'Alex' },
  );
  assert.equal(result.hasLink, true);
  assert.equal(result.hasSelfMention, false);
  assert.deepEqual(result.tokens, [
    {
      type: 'text',
      value: 'Ignore javascript:alert(1) data:text/html,<b>x</b> but link ',
    },
    {
      type: 'link',
      href: 'https://coco.plaza/@Alex',
      label: 'https://coco.plaza/@Alex',
    },
  ]);
});

test('renderChatTokens builds safe DOM nodes with no innerHTML and proper link/mention attributes', () => {
  const doc = createFakeDocument();
  const { tokens } = tokenizeChatText('<b>hi</b> @Alex check https://coco.plaza/agenda', {
    selfName: 'Alex',
  });
  const frag = renderChatTokens(tokens, doc);
  assert.equal(frag.children.length, 4);

  // Raw HTML stays as a plain text node
  assert.equal(frag.children[0].tagName, '#text');
  assert.equal(frag.children[0].text, '<b>hi</b> ');

  // Self mention chip
  assert.equal(frag.children[1].tagName, 'span');
  assert.equal(frag.children[1].className, 'chat-mention chat-mention-self');
  assert.equal(frag.children[1].dataset.mentionSelf, 'true');
  assert.equal(frag.children[1].children[0].text, '@Alex');

  // Text separator
  assert.equal(frag.children[2].tagName, '#text');
  assert.equal(frag.children[2].text, ' check ');

  // Safe new-tab link
  assert.equal(frag.children[3].tagName, 'a');
  assert.equal(frag.children[3].className, 'chat-link');
  assert.equal(frag.children[3].href, 'https://coco.plaza/agenda');
  assert.equal(frag.children[3].target, '_blank');
  assert.equal(frag.children[3].rel, 'noopener noreferrer');
  assert.equal(frag.children[3].children[0].text, 'https://coco.plaza/agenda');
});

test('populateChatLine renders incoming DM with clickable author, Reply button, and refreshChatLogLocale updates labels', () => {
  const doc = createFakeDocument();
  const chatLog = doc.createElement('ul');
  const line = doc.createElement('li');
  chatLog.append(line);

  const others = new Map([['peer-2', { id: 'peer-2', name: 'Elena' }]]);
  const blockedPeers = new Set();
  const replies = [];
  const feedbacks = [];

  const enDict = {
    'chat.dmBadgeFrom': 'DM',
    'chat.reply': 'Reply',
    'chat.replyAria': 'Reply to {name}',
  };
  const koDict = {
    'chat.dmBadgeFrom': '귓속말',
    'chat.reply': '답장',
    'chat.replyAria': '{name}에게 답장',
  };
  const makeT =
    (dict) =>
    (key, vars = {}) =>
      (dict[key] ?? key).replace('{name}', vars.name ?? '');

  populateChatLine(
    line,
    {
      id: 'peer-2',
      name: 'Elena',
      color: '#ff9900',
      text: 'Meet @Alex at https://coco.plaza',
      timestamp: 1_700_000_000_000,
      dm: true,
      isRemoteLive: true,
    },
    {
      selfId: 'self-1',
      selfName: 'Alex',
      others,
      blockedPeers,
      t: makeT(enDict),
      formatChatTime: (_ts, locale = 'en') => (locale === 'ko' ? '오후 1:00' : '1:00 PM'),
      onReply: (id) => replies.push(id),
      onFeedback: (hasSelfMention) => feedbacks.push(hasSelfMention),
      doc,
    },
  );

  assert.equal(line.dataset.dm, 'true');
  assert.match(line.className, /\bchat-dm\b/);
  assert.match(line.className, /\bchat-dm-in\b/);
  assert.deepEqual(feedbacks, [true]);

  const replyBtns = chatLog.querySelectorAll('.chat-reply-btn');
  const authorBtns = chatLog.querySelectorAll('.chat-author-btn');
  assert.equal(replyBtns.length, 1);
  assert.equal(authorBtns.length, 1);
  assert.equal(replyBtns[0].textContent, 'Reply');
  assert.equal(replyBtns[0].attributes['aria-label'], 'Reply to Elena');

  replyBtns[0].listeners.click();
  authorBtns[0].listeners.click();
  assert.deepEqual(replies, ['peer-2', 'peer-2']);

  // Blocked sender should not trigger reply
  blockedPeers.add('peer-2');
  replyBtns[0].listeners.click();
  assert.deepEqual(replies, ['peer-2', 'peer-2']);

  // Locale refresh updates time, DM badge, Reply button, and author aria-label
  refreshChatLogLocale(chatLog, {
    t: makeT(koDict),
    formatChatTime: (_ts, locale) => (locale === 'ko' ? '오후 1:00' : '1:00 PM'),
    locale: 'ko',
  });
  assert.equal(chatLog.querySelectorAll('.chat-time[data-ts]')[0].textContent, '오후 1:00');
  assert.equal(chatLog.querySelectorAll('.chat-dm-badge')[0].textContent, '귓속말');
  assert.equal(replyBtns[0].textContent, '답장');
  assert.equal(replyBtns[0].attributes['aria-label'], 'Elena에게 답장');
  assert.equal(authorBtns[0].attributes['aria-label'], 'Elena에게 답장');
});

test('populateChatLine invokes onReplyUnavailable for blocked and offline senders without calling onReply', () => {
  const doc = createFakeDocument();
  const chatLog = doc.createElement('ul');
  const line = doc.createElement('li');
  chatLog.append(line);

  const others = new Map([['peer-2', { id: 'peer-2', name: 'Elena' }]]);
  const blockedPeers = new Set();
  const replies = [];
  const unavailable = [];

  const t = (key, vars = {}) => `${key}:${vars.name ?? ''}`;

  populateChatLine(
    line,
    {
      id: 'peer-2',
      name: 'Elena',
      color: '#ff9900',
      text: 'Hello there',
      timestamp: 1_700_000_000_000,
      dm: true,
    },
    {
      selfId: 'self-1',
      selfName: 'Alex',
      others,
      blockedPeers,
      t,
      formatChatTime: () => '1:00 PM',
      onReply: (id) => replies.push(id),
      onReplyUnavailable: (reason, info) => unavailable.push({ reason, ...info }),
      doc,
    },
  );

  const replyBtn = chatLog.querySelectorAll('.chat-reply-btn')[0];
  const authorBtn = chatLog.querySelectorAll('.chat-author-btn')[0];

  // Blocked sender triggers onReplyUnavailable('blocked') for both controls and never calls onReply
  blockedPeers.add('peer-2');
  replyBtn.listeners.click();
  authorBtn.listeners.click();
  assert.deepEqual(replies, []);
  assert.deepEqual(unavailable, [
    { reason: 'blocked', id: 'peer-2', name: 'Elena' },
    { reason: 'blocked', id: 'peer-2', name: 'Elena' },
  ]);

  // Unblocked but departed sender triggers onReplyUnavailable('offline') without calling onReply
  blockedPeers.delete('peer-2');
  others.delete('peer-2');
  replyBtn.listeners.click();
  authorBtn.listeners.click();
  assert.deepEqual(replies, []);
  assert.deepEqual(unavailable, [
    { reason: 'blocked', id: 'peer-2', name: 'Elena' },
    { reason: 'blocked', id: 'peer-2', name: 'Elena' },
    { reason: 'offline', id: 'peer-2', name: 'Elena' },
    { reason: 'offline', id: 'peer-2', name: 'Elena' },
  ]);

  // Missing sender id also triggers onReplyUnavailable('offline')
  const missingIdLine = doc.createElement('li');
  chatLog.append(missingIdLine);
  populateChatLine(
    missingIdLine,
    {
      id: '',
      name: 'Ghost',
      color: '#ff9900',
      text: 'Boo',
      timestamp: 1_700_000_000_000,
      dm: true,
    },
    {
      selfId: 'self-1',
      selfName: 'Alex',
      others,
      blockedPeers,
      t,
      formatChatTime: () => '1:00 PM',
      onReply: (id) => replies.push(id),
      onReplyUnavailable: (reason, info) => unavailable.push({ reason, ...info }),
      doc,
    },
  );
  const ghostReplyBtn = missingIdLine.querySelectorAll('.chat-reply-btn')[0];
  ghostReplyBtn.listeners.click();
  assert.deepEqual(replies, []);
  assert.deepEqual(unavailable.at(-1), { reason: 'offline', id: '', name: 'Ghost' });
});

test('startDirectMessage displays localized #chat-status and announces politely for departed, blocked, and Quiet Mode peers', () => {
  const hudSrc = readFileSync(new URL('../src/hud-session.js', import.meta.url), 'utf8');

  const showStatusMatch = hudSrc.match(/function showChatStatus\([\s\S]*?\n {2}\}/);
  const getMsgMatch = hudSrc.match(/function getUnavailableDmMessage\([\s\S]*?\n {2}\}/);
  const reportMatch = hudSrc.match(/function reportUnavailableDm\([\s\S]*?\n {2}\}/);
  const startDmMatch = hudSrc.match(/function startDirectMessage\(id\) \{[\s\S]*?\n {2}\}/);
  const sayMatch = hudSrc.match(/function say\([\s\S]*?\n {2}\}/);

  assert.ok(showStatusMatch, 'Expected showChatStatus() in src/hud-session.js');
  assert.ok(getMsgMatch, 'Expected getUnavailableDmMessage() in src/hud-session.js');
  assert.ok(reportMatch, 'Expected reportUnavailableDm() in src/hud-session.js');
  assert.ok(startDmMatch, 'Expected startDirectMessage(id) in src/hud-session.js');
  assert.ok(sayMatch, 'Expected say() in src/hud-session.js');
  assert.match(
    sayMatch[0],
    /onReplyUnavailable:\s*\(reason,\s*info\)\s*=>\s*reportUnavailableDm\(reason,\s*info\?\.name \?\? name\)/,
    'Expected say() to forward onReplyUnavailable to reportUnavailableDm()',
  );

  const prevLocale = getLocale();
  try {
    for (const locale of ['en', 'ko']) {
      setLocale(locale);
      const chatStatus = { textContent: '' };
      const politeEl = { textContent: '' };
      const pendingFrames = [];
      let nextFrameId = 1;
      const realAnnouncer = createAnnouncer({
        politeEl,
        scheduleFrame: (fn) => {
          const id = nextFrameId++;
          pendingFrames.push({ id, fn });
          return id;
        },
        cancelFrame: (id) => {
          const idx = pendingFrames.findIndex((f) => f.id === id);
          if (idx !== -1) pendingFrames.splice(idx, 1);
        },
      });
      const flushFrames = () => {
        while (pendingFrames.length) pendingFrames.shift().fn();
      };

      const announceCalls = [];
      const announcer = {
        announcePolite(message, options) {
          announceCalls.push({ message, options });
          return realAnnouncer.announcePolite(message, options);
        },
      };

      const timers = [];
      let clearedTimerCount = 0;
      const others = new Map([
        ['peer-quiet', { id: 'peer-quiet', name: 'Elena', quietMode: true }],
        ['peer-blocked', { id: 'peer-blocked', name: 'Mateo', quietMode: false }],
        ['peer-ok', { id: 'peer-ok', name: 'Sofia', quietMode: false }],
      ]);
      const blockedPeers = new Set(['peer-blocked']);
      const targeted = [];
      let chatOpened = false;
      let inputFocused = false;

      const sandbox = {
        chatStatus,
        chatStatusTimer: undefined,
        others,
        blockedPeers,
        projectVisitorAvailability,
        t: realT,
        announcer,
        setChatTarget: (player) => targeted.push(player.id),
        setChatOpen: (open) => {
          chatOpened = open;
        },
        roster: { closest: () => null },
        chatInput: {
          focus() {
            inputFocused = true;
          },
        },
        setTimeout: (fn, ms) => {
          const id = timers.length + 1;
          timers.push({ id, fn, ms });
          return id;
        },
        clearTimeout: () => {
          clearedTimerCount += 1;
        },
      };

      vm.runInNewContext(
        `${showStatusMatch[0]}\n${getMsgMatch[0]}\n${reportMatch[0]}\n${startDmMatch[0]}`,
        sandbox,
      );

      // 1. Departed / offline peer
      sandbox.startDirectMessage('peer-gone');
      const expectedOffline = realT('chat.recipientOffline');
      assert.equal(chatStatus.textContent, expectedOffline);
      assert.equal(announceCalls.at(-1).message, expectedOffline);
      assert.equal(announceCalls.at(-1).options.dedupeKey, 'chat-reply-unavailable');
      assert.equal(announceCalls.at(-1).options.forceRepeat, true);
      flushFrames();
      assert.equal(politeEl.textContent, expectedOffline);
      assert.deepEqual(targeted, []);

      // Repeated click on the same departed peer re-announces and resets status timer
      const prevCleared = clearedTimerCount;
      sandbox.startDirectMessage('peer-gone');
      assert.equal(clearedTimerCount, prevCleared + 1);
      assert.equal(politeEl.textContent, '', 'repeat announcement clears live region first');
      flushFrames();
      assert.equal(politeEl.textContent, expectedOffline);

      // 2. Blocked peer
      sandbox.startDirectMessage('peer-blocked');
      const expectedBlocked = realT('chat.recipientBlocked', { name: 'Mateo' });
      assert.equal(chatStatus.textContent, expectedBlocked);
      assert.equal(announceCalls.at(-1).message, expectedBlocked);
      flushFrames();
      assert.equal(politeEl.textContent, expectedBlocked);
      assert.deepEqual(targeted, []);

      // 3. Quiet Mode peer
      sandbox.startDirectMessage('peer-quiet');
      const expectedQuiet = realT('quiet.unavailableTitle');
      assert.equal(chatStatus.textContent, expectedQuiet);
      assert.equal(announceCalls.at(-1).message, expectedQuiet);
      flushFrames();
      assert.equal(politeEl.textContent, expectedQuiet);
      assert.deepEqual(targeted, []);
      assert.equal(chatOpened, false);
      assert.equal(inputFocused, false);

      // 4. Active available peer still opens DM target normally
      sandbox.startDirectMessage('peer-ok');
      assert.deepEqual(targeted, ['peer-ok']);
      assert.equal(chatOpened, true);
      assert.equal(inputFocused, true);
    }
  } finally {
    setLocale(prevLocale);
  }
});

test('populateChatLine renders Nearby badge and row styling, and refreshChatLogLocale updates Nearby badge', () => {
  const doc = createFakeDocument();
  const chatLog = doc.createElement('ol');
  const line = doc.createElement('li');
  chatLog.append(line);

  const enDict = { 'chat.nearbyBadge': 'Nearby' };
  const koDict = { 'chat.nearbyBadge': '주변' };
  const makeT = (dict) => (key) => dict[key] ?? key;

  populateChatLine(
    line,
    {
      id: 'peer-2',
      name: 'Elena',
      color: '#4ad8c8',
      text: 'Check https://coco.plaza',
      timestamp: 1_700_000_000_000,
      scope: 'nearby',
      isRemoteLive: true,
    },
    {
      selfId: 'self-1',
      selfName: 'Alex',
      others: new Map(),
      blockedPeers: new Set(),
      t: makeT(enDict),
      formatChatTime: (_ts, locale = 'en') => (locale === 'ko' ? '오후 1:00' : '1:00 PM'),
      doc,
    },
  );

  assert.equal(line.dataset.scope, 'nearby');
  assert.equal(line.dataset.dm, undefined);
  assert.match(line.className, /\bchat-nearby\b/);
  const badges = chatLog.querySelectorAll('.chat-nearby-badge');
  assert.equal(badges.length, 1);
  assert.equal(badges[0].textContent, 'Nearby');

  refreshChatLogLocale(chatLog, {
    t: makeT(koDict),
    formatChatTime: (_ts, locale) => (locale === 'ko' ? '오후 1:00' : '1:00 PM'),
    locale: 'ko',
  });
  assert.equal(badges[0].textContent, '주변');
});

test('isChatNearBottom and shouldAutoScrollChat hold scroll position beyond 24px threshold', () => {
  assert.equal(CHAT_SCROLL_BOTTOM_THRESHOLD, 24);
  assert.equal(isChatNearBottom({ scrollHeight: 400, scrollTop: 300, clientHeight: 100 }), true);
  assert.equal(isChatNearBottom({ scrollHeight: 400, scrollTop: 276, clientHeight: 100 }), true);
  assert.equal(isChatNearBottom({ scrollHeight: 400, scrollTop: 275, clientHeight: 100 }), false);

  assert.equal(
    shouldAutoScrollChat({ isNearBottom: false, isSelf: false, fromHistory: false }),
    false,
  );
  assert.equal(
    shouldAutoScrollChat({ isNearBottom: true, isSelf: false, fromHistory: false }),
    true,
  );
  assert.equal(
    shouldAutoScrollChat({ isNearBottom: false, isSelf: true, fromHistory: false }),
    true,
  );
  assert.equal(
    shouldAutoScrollChat({ isNearBottom: false, isSelf: false, fromHistory: true }),
    true,
  );
});

test('insertEmojiAtCursor inserts curated emojis at selection and enforces 280-character limit', () => {
  assert.equal(CURATED_EMOJIS.length, 12);
  assert.equal(CHAT_MAX_LENGTH, 280);

  const mid = insertEmojiAtCursor('Hello plaza', '🎉', 5, 5);
  assert.equal(mid.inserted, true);
  assert.equal(mid.value, 'Hello🎉 plaza');
  assert.equal(mid.cursor, 5 + '🎉'.length);

  const replaced = insertEmojiAtCursor('Hello world', '👋', 6, 11);
  assert.equal(replaced.inserted, true);
  assert.equal(replaced.value, 'Hello 👋');
  assert.equal(replaced.cursor, 6 + '👋'.length);

  const atLimit = 'a'.repeat(279);
  const blocked = insertEmojiAtCursor(atLimit, '🎉', 279, 279, 280);
  assert.equal(blocked.inserted, false);
  assert.equal(blocked.value, atLimit);
  assert.equal(blocked.cursor, 279);

  const exactFit = insertEmojiAtCursor('a'.repeat(278), '🎉', 278, 278, 280);
  assert.equal(exactFit.inserted, true);
  assert.equal(exactFit.value.length, 280);
});

test('createTypingTracker expires entries after 4 seconds and formats room/DM indicators', () => {
  assert.equal(TYPING_EXPIRE_MS, 4000);
  let clock = 10_000;
  const tracker = createTypingTracker({ expireMs: TYPING_EXPIRE_MS, now: () => clock });
  const dict = {
    'chat.typingSingle': '{name} is typing…',
    'chat.typingSingleDm': '{name} is typing a DM…',
    'chat.typingTwo': '{first} and {second} are typing…',
    'chat.typingMany': '{first} and {count} others are typing…',
  };
  const t = (key, vars = {}) =>
    (dict[key] ?? key)
      .replace('{name}', vars.name ?? '')
      .replace('{first}', vars.first ?? '')
      .replace('{second}', vars.second ?? '')
      .replace('{count}', String(vars.count ?? ''));

  tracker.setTyping('p1', 'Elena');
  assert.equal(formatTypingIndicator(tracker.getActive(), t), 'Elena is typing…');

  tracker.setTyping('p1', 'Elena', { dm: true });
  assert.equal(formatTypingIndicator(tracker.getActive(), t), 'Elena is typing a DM…');

  clock += 1000;
  tracker.setTyping('p2', 'Mateo');
  assert.equal(formatTypingIndicator(tracker.getActive(), t), 'Elena and Mateo are typing…');

  tracker.setTyping('p3', 'Sofia');
  assert.equal(formatTypingIndicator(tracker.getActive(), t), 'Elena and 2 others are typing…');

  // After 3000ms more (total 4000ms for Elena), Elena expires while Mateo & Sofia remain
  clock += 3000;
  assert.equal(formatTypingIndicator(tracker.getActive(), t), 'Mateo and Sofia are typing…');

  // After 1000ms more, Mateo & Sofia also expire
  clock += 1000;
  assert.equal(formatTypingIndicator(tracker.getActive(), t), '');
});

test('findMentionQuery detects active @ tokens at start or after whitespace and ignores emails/leading space', () => {
  assert.deepEqual(findMentionQuery('@', 1), { start: 0, end: 1, query: '' });
  assert.deepEqual(findMentionQuery('@민', 2), { start: 0, end: 2, query: '민' });
  assert.deepEqual(findMentionQuery('안녕 @Elena R', 11), {
    start: 3,
    end: 11,
    query: 'Elena R',
  });
  assert.equal(findMentionQuery('foo@alex', 8), null);
  assert.equal(findMentionQuery('@ hello', 7), null);
  assert.equal(findMentionQuery('no mention here', 15), null);
});

test('filterMentionCandidates filters non-blocked visitors case-insensitively with prefix-first ordering', () => {
  const others = new Map([
    ['p1', { id: 'p1', name: 'Elena Ruiz', color: '#4ad8c8' }],
    ['p2', { id: 'p2', name: '민수', color: '#f6ba70' }],
    ['p3', { id: 'p3', name: 'Marisol', color: '#ff9900' }],
    ['p4', { id: 'p4', name: 'Helena', color: '#b89af5' }],
    ['p5', { id: 'p5', name: 'BlockedElena', color: '#ff0000' }],
  ]);
  const blockedPeers = new Set(['p5']);

  const elMatches = filterMentionCandidates(others, 'el', { blockedPeers, selfId: 'self-1' });
  assert.deepEqual(
    elMatches.map((c) => c.name),
    ['Elena Ruiz', 'Helena'],
  );

  const koMatches = filterMentionCandidates(others, '민', { blockedPeers, selfId: 'self-1' });
  assert.deepEqual(
    koMatches.map((c) => c.name),
    ['민수'],
  );

  const allMatches = filterMentionCandidates(others, '', { blockedPeers, selfId: 'p3' });
  assert.equal(
    allMatches.some((c) => c.id === 'p3' || c.id === 'p5'),
    false,
  );
});

test('applyMentionSelection inserts @<name> with trailing space and enforces maxLength', () => {
  const first = applyMentionSelection('@민', { start: 0, end: 2, query: '민' }, '민수');
  assert.deepEqual(first, { value: '@민수 ', cursor: 4, inserted: true });

  const mid = applyMentionSelection(
    'Hello @el world',
    { start: 6, end: 9, query: 'el' },
    'Elena Ruiz',
  );
  assert.deepEqual(mid, { value: 'Hello @Elena Ruiz world', cursor: 18, inserted: true });

  const tooLong = applyMentionSelection(
    `${'a'.repeat(275)} @el`,
    { start: 276, end: 279, query: 'el' },
    'Elena Ruiz',
    280,
  );
  assert.equal(tooLong.inserted, false);
});

test('renderMentionSuggestions builds accessible option nodes using text nodes only (no innerHTML)', () => {
  const doc = createFakeDocument();
  const popover = doc.createElement('div');
  const candidates = [
    { id: 'p1', name: '<b>민수</b>', color: '#f6ba70' },
    { id: 'p2', name: 'Elena Ruiz', color: '#4ad8c8' },
  ];
  const activeId = renderMentionSuggestions(popover, candidates, 1, doc);
  assert.equal(activeId, 'chat-mention-option-1');
  assert.equal(popover.children.length, 2);
  assert.equal(popover.children[0].attributes.role, 'option');
  assert.equal(popover.children[0].attributes['aria-selected'], 'false');
  assert.equal(popover.children[0].children[1].children[0].text, '<b>민수</b>');
  assert.equal(popover.children[1].attributes['aria-selected'], 'true');
  assert.equal(popover.children[1].children[2].tagName, 'kbd');
  assert.equal(popover.children[1].children[2].children[0].text, 'Enter');
});
