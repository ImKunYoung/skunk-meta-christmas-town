import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import vm from 'node:vm';
import { projectVisitorAvailability } from '../shared/presence.js';
import { createAnnouncer } from '../src/announcer.js';
import {
  applyMentionSelection,
  buildMentionNames,
  CHAT_MAX_LENGTH,
  CHAT_SCROLL_BOTTOM_THRESHOLD,
  filterMentionCandidates,
  findMentionQuery,
  formatTypingIndicator,
  insertEmojiAtCursor,
  isChatNearBottom,
  populateChatLine,
  refreshChatLogLocale,
  renderChatHistoryFragment,
  renderChatTokens,
  renderMentionSuggestions,
  resolveChatLandmarkWarp,
  shouldAutoScrollChat,
  tokenizeChatText,
  updateMentionActiveOption,
} from '../src/chat-format.js';
import { getLocale, t as realT, setLocale } from '../src/i18n.js';

function createFakeDocument() {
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

test('tokenizeChatText and renderChatTokens parse and render bold, italic, inline code, and strikethrough safely', () => {
  const doc = createFakeDocument();
  const result = tokenizeChatText(
    "**Action item:** run `npm test` before *today's release* ~~draft build~~",
  );
  assert.equal(result.hasLink, false);
  assert.equal(result.hasMention, false);
  assert.equal(result.hasSelfMention, false);
  assert.deepEqual(result.tokens, [
    { type: 'strong', children: [{ type: 'text', value: 'Action item:' }] },
    { type: 'text', value: ' run ' },
    { type: 'code', value: 'npm test' },
    { type: 'text', value: ' before ' },
    { type: 'em', children: [{ type: 'text', value: "today's release" }] },
    { type: 'text', value: ' ' },
    { type: 'del', children: [{ type: 'text', value: 'draft build' }] },
  ]);

  const frag = renderChatTokens(result.tokens, doc);
  assert.equal(frag.children.length, 7);

  assert.equal(frag.children[0].tagName, 'strong');
  assert.equal(frag.children[0].className, 'chat-md-strong');
  assert.equal(frag.children[0].children[0].tagName, '#text');
  assert.equal(frag.children[0].children[0].text, 'Action item:');

  assert.equal(frag.children[2].tagName, 'code');
  assert.equal(frag.children[2].className, 'chat-md-code');
  assert.equal(frag.children[2].children[0].tagName, '#text');
  assert.equal(frag.children[2].children[0].text, 'npm test');

  assert.equal(frag.children[4].tagName, 'em');
  assert.equal(frag.children[4].className, 'chat-md-em');
  assert.equal(frag.children[4].children[0].tagName, '#text');
  assert.equal(frag.children[4].children[0].text, "today's release");

  assert.equal(frag.children[6].tagName, 'del');
  assert.equal(frag.children[6].className, 'chat-md-del');
  assert.equal(frag.children[6].children[0].tagName, '#text');
  assert.equal(frag.children[6].children[0].text, 'draft build');
});

test('tokenizeChatText prioritizes inline code over mentions, links, and emphasis markers', () => {
  const doc = createFakeDocument();
  const result = tokenizeChatText(
    'Keep `@Alex`, `https://coco.plaza/agenda`, and `**not bold**` literal.',
    { selfName: 'Alex', activeNames: ['Marisol'] },
  );
  assert.equal(result.hasSelfMention, false);
  assert.equal(result.hasMention, false);
  assert.equal(result.hasLink, false);
  assert.deepEqual(result.tokens, [
    { type: 'text', value: 'Keep ' },
    { type: 'code', value: '@Alex' },
    { type: 'text', value: ', ' },
    { type: 'code', value: 'https://coco.plaza/agenda' },
    { type: 'text', value: ', and ' },
    { type: 'code', value: '**not bold**' },
    { type: 'text', value: ' literal.' },
  ]);

  const frag = renderChatTokens(result.tokens, doc);
  const codes = frag.querySelectorAll('.chat-md-code');
  assert.equal(codes.length, 3);
  assert.equal(codes[0].children[0].text, '@Alex');
  assert.equal(codes[1].children[0].text, 'https://coco.plaza/agenda');
  assert.equal(codes[2].children[0].text, '**not bold**');
  assert.equal(frag.querySelectorAll('.chat-mention').length, 0);
  assert.equal(frag.querySelectorAll('.chat-link').length, 0);
});

test('tokenizeChatText and renderChatTokens support nested links, mentions, and inline code inside emphasis spans', () => {
  const doc = createFakeDocument();
  const result = tokenizeChatText(
    'Check **bold + @Alex** and *see https://coco.plaza/agenda* or ~~ping @Marisol with `a**b`~~',
    { selfName: 'Alex', activeNames: ['Marisol'] },
  );
  assert.equal(result.hasSelfMention, true);
  assert.equal(result.hasMention, true);
  assert.equal(result.hasLink, true);

  const frag = renderChatTokens(result.tokens, doc);
  const strongs = frag.querySelectorAll('.chat-md-strong');
  assert.equal(strongs.length, 1);
  assert.equal(strongs[0].children.length, 2);
  assert.equal(strongs[0].children[0].text, 'bold + ');
  assert.equal(strongs[0].children[1].tagName, 'span');
  assert.equal(strongs[0].children[1].className, 'chat-mention chat-mention-self');
  assert.equal(strongs[0].children[1].children[0].text, '@Alex');

  const ems = frag.querySelectorAll('.chat-md-em');
  assert.equal(ems.length, 1);
  assert.equal(ems[0].children[0].text, 'see ');
  assert.equal(ems[0].children[1].tagName, 'a');
  assert.equal(ems[0].children[1].className, 'chat-link');
  assert.equal(ems[0].children[1].href, 'https://coco.plaza/agenda');

  const dels = frag.querySelectorAll('.chat-md-del');
  assert.equal(dels.length, 1);
  assert.equal(dels[0].querySelectorAll('.chat-mention').length, 1);
  assert.equal(dels[0].querySelectorAll('.chat-md-code').length, 1);
  assert.equal(dels[0].querySelectorAll('.chat-md-code')[0].children[0].text, 'a**b');
});

test('tokenizeChatText leaves unmatched delimiters, empty markers, underscore identifiers, and raw HTML as plain text', () => {
  const doc = createFakeDocument();
  const plainCases = [
    '2 * 3 = 6',
    '2 * 3 * 4 = 24',
    '**unclosed bold and *unclosed italic',
    'empty `` **** ~~~~ markers',
    'snake_case_var and __dunder_name__ stay plain',
    '`unclosed backtick',
  ];
  for (const sample of plainCases) {
    const res = tokenizeChatText(sample);
    assert.deepEqual(
      res.tokens,
      [{ type: 'text', value: sample }],
      `Expected plain text for: ${sample}`,
    );
  }

  // Raw HTML inside inline Markdown must stay as escaped text nodes with zero innerHTML usage
  const htmlRes = tokenizeChatText('**<img src=x onerror=alert(1)>** `<script>x</script>`');
  const frag = renderChatTokens(htmlRes.tokens, doc);
  const strong = frag.querySelectorAll('.chat-md-strong')[0];
  const code = frag.querySelectorAll('.chat-md-code')[0];
  assert.equal(strong.children.length, 1);
  assert.equal(strong.children[0].tagName, '#text');
  assert.equal(strong.children[0].text, '<img src=x onerror=alert(1)>');
  assert.equal(code.children.length, 1);
  assert.equal(code.children[0].tagName, '#text');
  assert.equal(code.children[0].text, '<script>x</script>');
});

test('populateChatLine renders inline Markdown in room, nearby, and DM rows while keeping author strong separate', () => {
  const doc = createFakeDocument();
  const line = doc.createElement('li');
  const feedbacks = [];

  populateChatLine(
    line,
    {
      id: 'peer-2',
      name: 'Marisol',
      color: '#ff9900',
      text: '**Bold @Alex** `npm test` *italic* ~~old~~ `@Alex`',
      timestamp: 1_700_000_000_000,
      scope: 'room',
      isRemoteLive: true,
    },
    {
      selfId: 'self-1',
      selfName: 'Alex',
      others: new Map([['peer-2', { id: 'peer-2', name: 'Marisol' }]]),
      blockedPeers: new Set(),
      t: (key) => key,
      formatChatTime: () => '2:12 PM',
      onFeedback: (hasSelfMention) => feedbacks.push(hasSelfMention),
      doc,
    },
  );

  assert.deepEqual(feedbacks, [true]);
  const mdStrongs = line.querySelectorAll('.chat-md-strong');
  const mdCodes = line.querySelectorAll('.chat-md-code');
  const mdEms = line.querySelectorAll('.chat-md-em');
  const mdDels = line.querySelectorAll('.chat-md-del');
  const selfMentions = line.querySelectorAll('.chat-mention-self');

  assert.equal(mdStrongs.length, 1);
  assert.equal(mdCodes.length, 2);
  assert.equal(mdCodes[0].children[0].text, 'npm test');
  assert.equal(mdCodes[1].children[0].text, '@Alex');
  assert.equal(mdEms.length, 1);
  assert.equal(mdDels.length, 1);
  assert.equal(selfMentions.length, 1);
  assert.equal(selfMentions[0].children[0].text, '@Alex');

  // Author <strong> element stays distinct from .chat-md-strong
  const authorStrong = line.children.find(
    (node) => node.tagName === 'strong' && node.className === '',
  );
  assert.ok(authorStrong, 'Expected author <strong> without chat-md-strong class');
  assert.equal(authorStrong.textContent, 'Marisol');
  assert.equal(authorStrong.style.props['--avatar-color'], '#ff9900');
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
        roomPopoverController: null,
        hudRoomSwitcher: null,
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

test('formatTypingIndicator formats empty, single room/DM, two-peer, and multi-peer entries', () => {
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

  assert.equal(formatTypingIndicator(null, t), '');
  assert.equal(formatTypingIndicator([], t), '');
  assert.equal(
    formatTypingIndicator([{ id: 'p1', name: 'Elena', dm: false }], t),
    'Elena is typing…',
  );
  assert.equal(
    formatTypingIndicator([{ id: 'p1', name: 'Elena', dm: true }], t),
    'Elena is typing a DM…',
  );
  assert.equal(
    formatTypingIndicator(
      [
        { id: 'p1', name: 'Elena', dm: false },
        { id: 'p2', name: 'Mateo', dm: false },
      ],
      t,
    ),
    'Elena and Mateo are typing…',
  );
  assert.equal(
    formatTypingIndicator(
      [
        { id: 'p1', name: 'Elena', dm: false },
        { id: 'p2', name: 'Mateo', dm: false },
        { id: 'p3', name: 'Sofia', dm: false },
      ],
      t,
    ),
    'Elena and 2 others are typing…',
  );
  assert.equal(
    formatTypingIndicator(
      [
        { id: 'p1', name: 'Elena', dm: false },
        { id: 'p2', name: 'Mateo', dm: false },
        { id: 'p3', name: 'Sofia', dm: false },
        { id: 'p4', name: 'Diego', dm: false },
      ],
      t,
    ),
    'Elena and 3 others are typing…',
  );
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

test('buildMentionNames deduplicates case-insensitively, marks self, sorts longest-first, and accepts arrays or Map', () => {
  const fromArray = buildMentionNames(' Alex ', ['Mateo', 'alex', 'Elena Ruiz', 'Elena', '']);
  assert.deepEqual(fromArray, [
    { name: 'Elena Ruiz', lower: 'elena ruiz', isSelf: false },
    { name: 'Mateo', lower: 'mateo', isSelf: false },
    { name: 'Elena', lower: 'elena', isSelf: false },
    { name: 'Alex', lower: 'alex', isSelf: true },
  ]);

  const others = new Map([
    ['p1', { id: 'p1', name: 'Mateo' }],
    ['p2', { id: 'p2', name: 'alex' }],
    ['p3', { id: 'p3', name: 'Elena Ruiz' }],
    ['p4', { id: 'p4', name: 'Elena' }],
  ]);
  const fromMap = buildMentionNames('Alex', others);
  assert.deepEqual(fromMap, fromArray);
});

test('tokenizeChatText fast-paths no-@ messages, accepts prebuilt mentionNames, and reuses link/mention cursors', () => {
  // No-@ message skips mention building even if activeNames iterable would throw on iteration
  const throwingIterable = {
    [Symbol.iterator]() {
      throw new Error('activeNames should not be iterated when message has no @');
    },
  };
  const plain = tokenizeChatText('Hello plaza, see https://coco.plaza/events today!', {
    selfName: 'Alex',
    activeNames: throwingIterable,
  });
  assert.equal(plain.hasMention, false);
  assert.equal(plain.hasSelfMention, false);
  assert.equal(plain.hasLink, true);
  assert.deepEqual(plain.tokens, [
    { type: 'text', value: 'Hello plaza, see ' },
    { type: 'link', href: 'https://coco.plaza/events', label: 'https://coco.plaza/events' },
    { type: 'text', value: ' today!' },
  ]);

  // Prebuilt mentionNames produces identical tokens to selfName/activeNames, including interleaved links & mentions
  const message =
    'Hi @Elena Ruiz, check https://coco.plaza/@Alex then ping @Alex and https://example.org/x @Mateo!';
  const activeNames = ['Elena', 'Elena Ruiz', 'Mateo'];
  const mentionNames = buildMentionNames('Alex', activeNames);
  const viaPrebuilt = tokenizeChatText(message, { mentionNames });
  const viaRaw = tokenizeChatText(message, { selfName: 'Alex', activeNames });
  assert.deepEqual(viaPrebuilt, viaRaw);
  assert.equal(viaPrebuilt.hasLink, true);
  assert.equal(viaPrebuilt.hasMention, true);
  assert.equal(viaPrebuilt.hasSelfMention, true);
  assert.deepEqual(viaPrebuilt.tokens, [
    { type: 'text', value: 'Hi ' },
    { type: 'mention', value: '@Elena Ruiz', targetName: 'Elena Ruiz', isSelf: false },
    { type: 'text', value: ', check ' },
    { type: 'link', href: 'https://coco.plaza/@Alex', label: 'https://coco.plaza/@Alex' },
    { type: 'text', value: ' then ping ' },
    { type: 'mention', value: '@Alex', targetName: 'Alex', isSelf: true },
    { type: 'text', value: ' and ' },
    { type: 'link', href: 'https://example.org/x', label: 'https://example.org/x' },
    { type: 'text', value: ' ' },
    { type: 'mention', value: '@Mateo', targetName: 'Mateo', isSelf: false },
    { type: 'text', value: '!' },
  ]);
});

test('populateChatLine reuses prebuilt mentionNames without iterating others', () => {
  const doc = createFakeDocument();
  const line = doc.createElement('li');
  const mentionNames = buildMentionNames('Alex', ['Elena']);
  const throwingOthers = {
    values() {
      throw new Error('others.values() should not be called when mentionNames is provided');
    },
    has: () => true,
  };
  const formatted = populateChatLine(
    line,
    {
      id: 'p1',
      name: 'Elena',
      color: '#4ad8c8',
      text: 'Hey @Alex and @Elena!',
      timestamp: 1_700_000_000_000,
    },
    {
      selfId: 'self-1',
      selfName: 'Alex',
      others: throwingOthers,
      mentionNames,
      blockedPeers: new Set(),
      t: (k) => k,
      formatChatTime: () => '1:00 PM',
      doc,
    },
  );
  assert.equal(formatted.hasSelfMention, true);
  assert.equal(formatted.hasMention, true);
  const mentions = line.querySelectorAll('.chat-mention');
  assert.equal(mentions.length, 2);
  assert.equal(mentions[0].dataset.mentionSelf, 'true');
  assert.equal(mentions[1].dataset.mentionSelf, 'false');
});

test('src/hud-session.js caches sorted mention names and invalidates cache on self/others mutations', () => {
  const hudSrc = readFileSync(new URL('../src/hud-session.js', import.meta.url), 'utf8');
  const invalidateMatch = hudSrc.match(/function invalidateMentionNamesCache\([\s\S]*?\n {2}\}/);
  const getMatch = hudSrc.match(/function getMentionNames\([\s\S]*?\n {2}\}/);
  assert.ok(invalidateMatch, 'Expected invalidateMentionNamesCache() in src/hud-session.js');
  assert.ok(getMatch, 'Expected getMentionNames() in src/hud-session.js');

  // Verify all roster/self mutation sites invalidate the cache
  assert.match(hudSrc, /others\.clear\(\);\s*\n\s*invalidateMentionNamesCache\(\);/);
  assert.match(
    hudSrc,
    /others\.set\(joinedPlayer\.id, joinedPlayer\);\s*\n\s*invalidateMentionNamesCache\(\);/,
  );
  assert.match(hudSrc, /others\.delete\(packet\.id\);\s*\n\s*invalidateMentionNamesCache\(\);/);
  assert.match(hudSrc, /self = undefined;\s*\n\s*invalidateMentionNamesCache\(\);/);

  let buildCount = 0;
  const others = new Map([['p1', { id: 'p1', name: 'Elena' }]]);
  const sandbox = {
    cachedMentionNames: null,
    buildMentionNames(selfName, activeOthers) {
      buildCount += 1;
      return buildMentionNames(selfName, activeOthers);
    },
    self: { id: 's1', name: 'Alex' },
    others,
  };
  vm.runInNewContext(`${invalidateMatch[0]}\n${getMatch[0]}`, sandbox);

  const first = sandbox.getMentionNames();
  const second = sandbox.getMentionNames();
  assert.equal(first, second, 'Repeated calls should return the cached array instance');
  assert.equal(buildCount, 1);

  others.set('p2', { id: 'p2', name: 'Mateo' });
  sandbox.invalidateMentionNamesCache();
  const third = sandbox.getMentionNames();
  assert.notEqual(third, first);
  assert.equal(buildCount, 2);
  assert.deepEqual(
    third.map((e) => e.name),
    ['Elena', 'Mateo', 'Alex'],
  );
});

test('replayChatHistory synchronously batches 30 rows into one fragment append, one scrollHeight read, deduplicates, and trims to 80 rows', () => {
  const hudSrc = readFileSync(new URL('../src/hud-session.js', import.meta.url), 'utf8');
  const keyMatch = hudSrc.match(/function chatMessageKey\([\s\S]*?\n {2}\}/);
  const invalidateMatch = hudSrc.match(/function invalidateMentionNamesCache\([\s\S]*?\n {2}\}/);
  const getMatch = hudSrc.match(/function getMentionNames\([\s\S]*?\n {2}\}/);
  const ctxMatch = hudSrc.match(/function makeChatCtx\([\s\S]*?\n {2}\}/);
  const replayMatch = hudSrc.match(/function replayChatHistory\([\s\S]*?\n {2}\}/);
  assert.ok(keyMatch && invalidateMatch && getMatch && ctxMatch && replayMatch);
  const replaySrc = `${keyMatch[0]}\n${invalidateMatch[0]}\n${getMatch[0]}\n${ctxMatch[0]}\n${replayMatch[0]}`;

  function createTrackedChatDom() {
    const baseDoc = createFakeDocument();
    const counters = {
      liveAppends: 0,
      liveInsertBefores: 0,
      scrollHeightReads: 0,
      liveReplaceChildren: 0,
    };

    const makeElement = (tag) => {
      const el = baseDoc.createElement(tag);
      el.parentNode = null;
      el.isConnected = false;
      const origReplace = el.replaceChildren.bind(el);
      el.replaceChildren = (...items) => {
        if (el.isConnected) counters.liveReplaceChildren += 1;
        return origReplace(...items);
      };
      el.remove = () => {
        if (!el.parentNode) return;
        const idx = el.parentNode.children.indexOf(el);
        if (idx !== -1) el.parentNode.children.splice(idx, 1);
        el.parentNode = null;
        el.isConnected = false;
      };
      Object.defineProperty(el, 'nextSibling', {
        get() {
          if (!el.parentNode) return null;
          const idx = el.parentNode.children.indexOf(el);
          return idx >= 0 && idx + 1 < el.parentNode.children.length
            ? el.parentNode.children[idx + 1]
            : null;
        },
      });
      return el;
    };

    const chatLog = makeElement('ul');
    chatLog.isConnected = true;
    chatLog.scrollTop = 0;
    Object.defineProperty(chatLog, 'scrollHeight', {
      get() {
        counters.scrollHeightReads += 1;
        return chatLog.children.length * 24;
      },
    });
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
    Object.defineProperty(chatLog, 'firstChild', {
      get() {
        return chatLog.children[0] ?? null;
      },
    });
    Object.defineProperty(chatLog, 'lastElementChild', {
      get() {
        return chatLog.children.at(-1) ?? null;
      },
    });

    const attachNodes = (item, insertIdx) => {
      const nodes = item.tagName === '#fragment' ? [...item.children] : [item];
      if (item.tagName === '#fragment') item.children = [];
      for (let i = 0; i < nodes.length; i += 1) {
        const node = nodes[i];
        node.parentNode = chatLog;
        node.isConnected = true;
        chatLog.children.splice(insertIdx + i, 0, node);
      }
    };

    chatLog.append = (...items) => {
      counters.liveAppends += 1;
      for (const item of items) attachNodes(item, chatLog.children.length);
    };
    chatLog.insertBefore = (item, refNode) => {
      counters.liveInsertBefores += 1;
      const idx = refNode ? chatLog.children.indexOf(refNode) : chatLog.children.length;
      attachNodes(item, idx === -1 ? chatLog.children.length : idx);
    };

    const document = {
      createDocumentFragment: () => baseDoc.createDocumentFragment(),
      createElement: (tag) => makeElement(tag),
      createTextNode: (val) => baseDoc.createTextNode(val),
    };
    return { document, chatLog, counters };
  }

  const makeHistory = (count, startTs = 1_700_000_000_000) =>
    Array.from({ length: count }, (_, i) => ({
      id: `peer-${(i % 24) + 1}`,
      name: `Visitor ${(i % 24) + 1}`,
      color: '#4ad8c8',
      text: i % 5 === 0 ? `Hello @Alex message ${i}` : `Plain plaza message ${i}`,
      ts: startTs + i * 1000,
    }));

  // 1. Synchronous path: 30 entries (1 blocked, 1 duplicate) -> 29 formatted rows in 1 batched append,
  //    1 scrollHeight read, 0 live double-renders, and repeat replay is deduplicated to a no-op.
  {
    const { document, chatLog, counters } = createTrackedChatDom();
    const chatEmpty = { hidden: false };
    let resetUnreadCalls = 0;
    const renderedChatKeys = new Set();
    const blockedPeers = new Set(['peer-24']);
    const others = new Map(
      Array.from({ length: 24 }, (_, i) => [
        `peer-${i + 1}`,
        { id: `peer-${i + 1}`, name: `Visitor ${i + 1}` },
      ]),
    );
    const sandbox = {
      document,
      chatLog,
      chatEmpty,
      renderedChatKeys,
      blockedPeers,
      others,
      self: { id: 'self-1', name: 'Alex' },
      cachedMentionNames: null,
      scrolledUpUnreadCount: 2,
      resetScrolledUpUnread: () => {
        resetUnreadCalls += 1;
        sandbox.scrolledUpUnreadCount = 0;
      },
      t: (k) => k,
      formatChatTime: () => '1:00 PM',
      startDirectMessage: () => {},
      reportUnavailableDm: () => {},
      buildMentionNames,
      renderChatHistoryFragment: (entries, ctx) =>
        renderChatHistoryFragment(entries, { ...ctx, doc: document }),
    };
    vm.runInNewContext(replaySrc, sandbox);

    const history = makeHistory(30);
    // Add a duplicate entry to verify deduplication
    history.push({ ...history[0] });
    sandbox.replayChatHistory(history);

    // 30 entries minus 1 blocked peer-24 = 29 unique entries rendered synchronously
    assert.equal(renderedChatKeys.size, 29);
    assert.equal(chatLog.childElementCount, 29);
    assert.equal(counters.liveAppends, 1, 'Expected 1 batched append for history');
    assert.equal(counters.scrollHeightReads, 1, 'Expected 1 scrollHeight read for history');
    assert.equal(counters.liveReplaceChildren, 0, 'Expected 0 live DOM double-renders');
    assert.equal(chatEmpty.hidden, true);
    assert.equal(resetUnreadCalls, 1);

    // Replaying the same history again must be deduplicated without DOM writes or layout reads
    sandbox.replayChatHistory(history);
    assert.equal(chatLog.childElementCount, 29);
    assert.equal(counters.liveAppends, 1);
    assert.equal(counters.scrollHeightReads, 1);
  }

  // 2. Excess rows over 80 are trimmed synchronously while preserving formatted rows
  {
    const { document, chatLog, counters } = createTrackedChatDom();
    for (let i = 0; i < 60; i += 1) {
      const old = document.createElement('li');
      old.textContent = `Old ${i}`;
      chatLog.append(old);
    }
    counters.liveAppends = 0;

    const sandbox = {
      document,
      chatLog,
      chatEmpty: { hidden: false },
      renderedChatKeys: new Set(),
      blockedPeers: new Set(),
      others: new Map(),
      self: { id: 'self-1', name: 'Alex' },
      cachedMentionNames: null,
      scrolledUpUnreadCount: 0,
      resetScrolledUpUnread: () => {},
      t: (k) => k,
      formatChatTime: () => '1:00 PM',
      startDirectMessage: () => {},
      reportUnavailableDm: () => {},
      buildMentionNames,
      renderChatHistoryFragment: (entries, ctx) =>
        renderChatHistoryFragment(entries, { ...ctx, doc: document }),
    };
    vm.runInNewContext(replaySrc, sandbox);

    sandbox.replayChatHistory(makeHistory(30));

    assert.equal(chatLog.childElementCount, 80, 'History replay must trim excess rows over 80');
    assert.equal(counters.liveAppends, 1, 'Expected 1 batched append for 30 formatted rows');
    assert.equal(counters.scrollHeightReads, 1, 'Expected 1 scrollHeight read');
    assert.equal(chatLog.children[0].textContent, 'Old 10');
    const lastRow = chatLog.children.at(-1);
    assert.ok(
      lastRow.children.some((child) => child.className === 'chat-time'),
      'Replayed history rows must be formatted synchronously',
    );
    const collectText = (node) =>
      `${node.textContent || node.text || ''}${(node.children ?? []).map(collectText).join('')}`;
    const lastRowText = collectText(lastRow);
    assert.match(lastRowText, /Visitor 6/);
    assert.match(lastRowText, /Plain plaza message 29/);
  }
});

test('filterMentionCandidates preserves case-insensitive, prefix-first, and Korean sorting without calling localeCompare', () => {
  const others = new Map([
    ['p1', { id: 'p1', name: 'zoe', color: '#4ad8c8' }],
    ['p2', { id: 'p2', name: 'Elena', color: '#f6ba70' }],
    ['p3', { id: 'p3', name: 'elena-2', color: '#ff9900' }],
    ['p4', { id: 'p4', name: 'Helena', color: '#b89af5' }],
    ['p5', { id: 'p5', name: '민수', color: '#77dd77' }],
    ['p6', { id: 'p6', name: '가람', color: '#88aaff' }],
    ['p7', { id: 'p7', name: '다온', color: '#ffaa88' }],
    ['p8', { id: 'p8', name: 'alpha', color: '#cc99ff' }],
  ]);

  const origLocaleCompare = String.prototype.localeCompare;
  let localeCompareCalls = 0;
  String.prototype.localeCompare = function patchedLocaleCompare(...args) {
    localeCompareCalls += 1;
    return origLocaleCompare.apply(this, args);
  };
  try {
    const expectedAll = [...others.values()]
      .map((p) => p.name)
      .sort((a, b) => origLocaleCompare.call(a, b, undefined, { sensitivity: 'base' }));

    const allMatches = filterMentionCandidates(others, '');
    assert.deepEqual(
      allMatches.map((c) => c.name),
      expectedAll,
    );

    const elMatches = filterMentionCandidates(others, 'EL');
    assert.deepEqual(
      elMatches.map((c) => c.name),
      ['Elena', 'elena-2', 'Helena'],
    );

    const koExpected = ['민수', '가람', '다온'].sort((a, b) =>
      origLocaleCompare.call(a, b, undefined, { sensitivity: 'base' }),
    );
    const koOthers = new Map([
      ['k1', { id: 'k1', name: '민수', color: '#111' }],
      ['k2', { id: 'k2', name: '가람', color: '#222' }],
      ['k3', { id: 'k3', name: '다온', color: '#333' }],
    ]);
    assert.deepEqual(
      filterMentionCandidates(koOthers, '').map((c) => c.name),
      koExpected,
    );
    assert.equal(
      localeCompareCalls,
      0,
      'filterMentionCandidates must use cached Intl.Collator instead of String.prototype.localeCompare',
    );
  } finally {
    String.prototype.localeCompare = origLocaleCompare;
  }
});

test('updateMentionActiveOption toggles classes, aria-selected, and reuses the single kbd hint without allocating new options', () => {
  const doc = createFakeDocument();
  let createdElements = 0;
  let createdTextNodes = 0;
  const origCreateElement = doc.createElement.bind(doc);
  const origCreateTextNode = doc.createTextNode.bind(doc);
  doc.createElement = (tag) => {
    createdElements += 1;
    return origCreateElement(tag);
  };
  doc.createTextNode = (val) => {
    createdTextNodes += 1;
    return origCreateTextNode(val);
  };

  const popover = doc.createElement('div');
  const candidates = [
    { id: 'p1', name: 'Elena Ruiz', color: '#4ad8c8' },
    { id: 'p2', name: 'Mateo', color: '#f6ba70' },
    { id: 'p3', name: '민수', color: '#b89af5' },
  ];
  const initialId = renderMentionSuggestions(popover, candidates, 0, doc);
  assert.equal(initialId, 'chat-mention-option-0');

  const option0 = popover.children[0];
  const option1 = popover.children[1];
  const option2 = popover.children[2];
  const initialHint = option0.children[2];
  assert.equal(initialHint.tagName, 'kbd');

  createdElements = 0;
  createdTextNodes = 0;

  const movedId = updateMentionActiveOption(popover, 0, 2, doc);
  assert.equal(movedId, 'chat-mention-option-2');
  assert.equal(createdElements, 0, 'Arrow navigation must allocate zero new elements');
  assert.equal(createdTextNodes, 0, 'Arrow navigation must allocate zero new text nodes');
  assert.equal(popover.children[0], option0);
  assert.equal(popover.children[1], option1);
  assert.equal(popover.children[2], option2);
  assert.equal(option0.className, 'chat-mention-option');
  assert.equal(option0.attributes['aria-selected'], 'false');
  assert.equal(option0.children.length, 2, 'Previous option must detach its kbd hint');
  assert.equal(option2.className, 'chat-mention-option is-active');
  assert.equal(option2.attributes['aria-selected'], 'true');
  assert.equal(option2.children.length, 3);
  assert.equal(option2.children[2], initialHint, 'Active option must reuse the detached kbd node');

  // Same-index update stays a no-op with zero allocations
  const sameId = updateMentionActiveOption(popover, 2, 2, doc);
  assert.equal(sameId, 'chat-mention-option-2');
  assert.equal(createdElements, 0);
  assert.equal(option2.children[2], initialHint);

  // Out-of-bounds or empty popover returns '' so callers can fall back to full render
  assert.equal(updateMentionActiveOption(popover, 2, 99, doc), '');
  assert.equal(updateMentionActiveOption(popover, 2, -1, doc), '');
  const emptyPopover = origCreateElement('div');
  assert.equal(updateMentionActiveOption(emptyPopover, 0, 0, doc), '');
});

test('src/hud-session.js skips redundant mention rebuilds, patches active option in place, and coalesces/cancels rAF scrolling', () => {
  const hudSrc = readFileSync(new URL('../src/chat-composer-popovers.js', import.meta.url), 'utf8');
  const fnNames = [
    'isMentionPopoverOpen',
    'cancelMentionScroll',
    'scheduleMentionScroll',
    'syncMentionActiveDescendant',
    'mentionCandidatesEqual',
    'closeMentionPopover',
    'renderMentionPopover',
    'updateMentionSelectionInPlace',
    'updateMentionAutocomplete',
  ];
  const extracted = fnNames.map((name) => {
    const indent = name === 'mentionCandidatesEqual' ? '' : '  ';
    const match = hudSrc.match(new RegExp(`function ${name}\\([\\s\\S]*?\\n${indent}\\}`));
    assert.ok(match, `Expected ${name}() in src/chat-composer-popovers.js`);
    return match[0];
  });
  assert.match(
    hudSrc,
    /if \(event\.key === 'ArrowDown'\)[\s\S]*?updateMentionSelectionInPlace\(prevIndex, nextIndex\);/,
    'ArrowDown handler must use updateMentionSelectionInPlace',
  );
  assert.match(
    hudSrc,
    /if \(event\.key === 'ArrowUp'\)[\s\S]*?updateMentionSelectionInPlace\(prevIndex, nextIndex\);/,
    'ArrowUp handler must use updateMentionSelectionInPlace',
  );

  const doc = createFakeDocument();
  const scrollCalls = [];
  const chatMentionPopover = doc.createElement('div');
  chatMentionPopover.hidden = true;
  const chatInput = doc.createElement('input');
  chatInput.value = '@';
  chatInput.selectionStart = 1;
  chatInput.disabled = false;

  doc.getElementById = (id) => {
    const found = chatMentionPopover.children.find((el) => el.id === id) ?? null;
    if (found && !found.scrollIntoView) {
      found.scrollIntoView = (opts) => scrollCalls.push({ id: found.id, block: opts?.block });
    }
    return found;
  };

  let renderCalls = 0;
  let patchCalls = 0;

  let nextRafId = 1;
  const rafQueue = new Map();
  const cancelledRafIds = [];
  const others = new Map([
    ['p1', { id: 'p1', name: 'Elena', color: '#4ad8c8' }],
    ['p2', { id: 'p2', name: 'Mateo', color: '#f6ba70' }],
    ['p3', { id: 'p3', name: 'Sofia', color: '#b89af5' }],
  ]);

  const sandbox = {
    doc,
    document: doc,
    chatMentionPopover,
    chatInput,
    findMentionQuery,
    filterMentionCandidates,
    renderMentionSuggestions(...args) {
      renderCalls += 1;
      return renderMentionSuggestions(...args);
    },
    updateMentionActiveOption(...args) {
      patchCalls += 1;
      return updateMentionActiveOption(...args);
    },
    self: { id: 'self-1', name: 'Alex' },
    getSelf: () => sandbox.self,
    others,
    blockedPeers: new Set(),
    chatInputComposing: false,
    isChatInputComposing: () => sandbox.chatInputComposing,
    mentionCandidates: [],
    mentionRange: null,
    mentionActiveIndex: 0,
    mentionScrollRafId: null,
    pendingMentionScrollId: '',
    setEmojiPopoverOpen: () => {},
    requestAnimationFrame: (cb) => {
      const id = nextRafId;
      nextRafId += 1;
      rafQueue.set(id, cb);
      return id;
    },
    cancelAnimationFrame: (id) => {
      cancelledRafIds.push(id);
      rafQueue.delete(id);
    },
  };
  vm.runInNewContext(extracted.join('\n'), sandbox);

  // 1. Initial open renders once and defers scrollIntoView to rAF
  sandbox.updateMentionAutocomplete();
  assert.equal(renderCalls, 1);
  assert.equal(patchCalls, 0);
  assert.equal(chatInput.attributes['aria-activedescendant'], 'chat-mention-option-0');
  assert.equal(scrollCalls.length, 0, 'scrollIntoView must be deferred to rAF');
  assert.equal(rafQueue.size, 1);

  // 2. Unchanged candidate refresh skips both full render and patch
  sandbox.updateMentionAutocomplete();
  assert.equal(renderCalls, 1, 'Unchanged candidates must not rebuild popover');
  assert.equal(patchCalls, 0);

  // 3. Rapid arrow-key navigation patches in place, updates aria-activedescendant synchronously,
  //    and coalesces scrolling into the single pending rAF callback
  const origOptions = [...chatMentionPopover.children];
  sandbox.updateMentionSelectionInPlace(0, 1);
  assert.equal(chatInput.attributes['aria-activedescendant'], 'chat-mention-option-1');
  sandbox.updateMentionSelectionInPlace(1, 2);
  assert.equal(chatInput.attributes['aria-activedescendant'], 'chat-mention-option-2');
  assert.equal(renderCalls, 1, 'Arrow navigation must not call renderMentionSuggestions');
  assert.equal(patchCalls, 2);
  assert.deepEqual(chatMentionPopover.children, origOptions, 'Option nodes must be reused');
  assert.equal(rafQueue.size, 1, 'Multiple scroll requests must coalesce into one rAF');
  assert.equal(scrollCalls.length, 0);

  // Flush the single rAF and verify only the latest active option is scrolled
  const [[rafId, rafCb]] = [...rafQueue.entries()];
  rafQueue.delete(rafId);
  rafCb();
  assert.deepEqual(scrollCalls, [{ id: 'chat-mention-option-2', block: 'nearest' }]);

  // 4. Closing the popover cancels any pending rAF so detached nodes are never scrolled
  sandbox.updateMentionSelectionInPlace(2, 0);
  assert.equal(rafQueue.size, 1);
  const [pendingId] = [...rafQueue.keys()];
  sandbox.closeMentionPopover();
  assert.deepEqual(cancelledRafIds, [pendingId]);
  assert.equal(rafQueue.size, 0);
  assert.equal(scrollCalls.length, 1);

  // 5. Out-of-sync popover.children falls back to full renderMentionSuggestions
  sandbox.updateMentionAutocomplete();
  assert.equal(renderCalls, 2);
  chatMentionPopover.replaceChildren();
  sandbox.updateMentionSelectionInPlace(0, 1);
  assert.equal(renderCalls, 3, 'Empty/out-of-sync popover must fall back to full render');
  assert.equal(chatMentionPopover.children.length, 3);

  // 6. Without requestAnimationFrame, scrollIntoView runs directly
  sandbox.closeMentionPopover();
  delete sandbox.requestAnimationFrame;
  delete sandbox.cancelAnimationFrame;
  scrollCalls.length = 0;
  sandbox.updateMentionAutocomplete();
  assert.deepEqual(scrollCalls, [{ id: 'chat-mention-option-0', block: 'nearest' }]);
});

test('chat_rate_limited packet uses localized chat.rateLimited copy instead of server English fallback', () => {
  const hudSrc = readFileSync(new URL('../src/hud-session.js', import.meta.url), 'utf8');

  const showStatusMatch = hudSrc.match(/function showChatStatus\([\s\S]*?\n {2}\}/);
  const rateLimitedCaseMatch = hudSrc.match(/case 'chat_rate_limited':[\s\S]*?break;/);

  assert.ok(showStatusMatch, 'Expected showChatStatus() in src/hud-session.js');
  assert.ok(rateLimitedCaseMatch, "Expected case 'chat_rate_limited' in src/hud-session.js");

  const prevLocale = getLocale();
  try {
    const serverPacket = {
      type: 'chat_rate_limited',
      retryAfterMs: 420,
      message: 'Please wait a moment before sending another message.',
    };

    for (const [locale, expected] of [
      ['ko', '잠시 후에 다시 메시지를 보내 주세요.'],
      ['en', 'Please wait a moment before sending another message.'],
    ]) {
      setLocale(locale);
      const chatStatus = { textContent: '' };
      const timers = [];
      let clearedTimerCount = 0;

      const sandbox = {
        chatStatus,
        chatStatusTimer: undefined,
        t: realT,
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
        `${showStatusMatch[0]}\nfunction handlePacket(packet) {\n  switch (packet.type) {\n    ${rateLimitedCaseMatch[0]}\n  }\n}`,
        sandbox,
      );

      sandbox.handlePacket(serverPacket);
      assert.equal(chatStatus.textContent, expected);
      assert.equal(chatStatus.textContent, realT('chat.rateLimited'));
      assert.equal(timers.length, 1);
      assert.equal(timers[0].ms, 2400);
      assert.equal(clearedTimerCount, 1);
    }
  } finally {
    setLocale(prevLocale);
  }
});

test('unrecognized chat_error packet uses localized chat.errorGeneric copy instead of raw packet.message', () => {
  const hudSrc = readFileSync(new URL('../src/hud-session.js', import.meta.url), 'utf8');
  const showStatusMatch = hudSrc.match(/function showChatStatus\([\s\S]*?\n {2}\}/);
  const chatErrorCaseMatch = hudSrc.match(/case 'chat_error':[\s\S]*?break;/);

  assert.ok(showStatusMatch, 'Expected showChatStatus() in src/hud-session.js');
  assert.ok(chatErrorCaseMatch, "Expected case 'chat_error' in src/hud-session.js");

  const prevLocale = getLocale();
  try {
    const serverPacket = {
      type: 'chat_error',
      code: 'unexpected_server_code',
      message: 'Raw English server message that must not leak.',
    };

    for (const locale of ['ko', 'en']) {
      setLocale(locale);
      const chatStatus = { textContent: '' };
      const sandbox = {
        chatStatus,
        chatStatusTimer: undefined,
        clearChatTarget: () => {},
        t: realT,
        setTimeout: () => 1,
        clearTimeout: () => {},
      };

      vm.runInNewContext(
        `${showStatusMatch[0]}\nfunction handlePacket(packet) {\n  switch (packet.type) {\n    ${chatErrorCaseMatch[0]}\n  }\n}`,
        sandbox,
      );

      sandbox.handlePacket(serverPacket);
      assert.equal(chatStatus.textContent, realT('chat.errorGeneric'));
      assert.notEqual(chatStatus.textContent, serverPacket.message);
    }
  } finally {
    setLocale(prevLocale);
  }
});

test('error packet maps structured codes to localized startup/reconnect keys and falls back safely', () => {
  const hudSrc = readFileSync(new URL('../src/hud-session.js', import.meta.url), 'utf8');
  const joinMapMatch = hudSrc.match(/const JOIN_ERROR_KEYS = \{[\s\S]*?\};/);
  const resolveMatch = hudSrc.match(/function resolveErrorKey\([\s\S]*?\n {2}\}/);
  const errorCaseMatch = hudSrc.match(/case 'error':[\s\S]*?break;/);

  assert.ok(joinMapMatch, 'Expected JOIN_ERROR_KEYS in src/hud-session.js');
  assert.ok(resolveMatch, 'Expected resolveErrorKey() in src/hud-session.js');
  assert.ok(errorCaseMatch, "Expected case 'error' in src/hud-session.js");

  const landingCalls = [];
  const reconnectFailCalls = [];
  let voiceDisconnected = 0;

  const sandbox = {
    socket: {},
    self: undefined,
    connection: { close: () => {} },
    returnToLanding: (key) => landingCalls.push(key),
    getVoice: () => ({
      disconnect: () => {
        voiceDisconnected += 1;
      },
    }),
    reconnect: {
      fail: (key) => reconnectFailCalls.push(key),
    },
  };

  vm.runInNewContext(
    `${joinMapMatch[0]}\n${resolveMatch[0]}\nfunction handlePacket(packet) {\n  switch (packet.type) {\n    ${errorCaseMatch[0]}\n  }\n}`,
    sandbox,
  );

  const expectedByCode = [
    ['invalid_name', 'status.invalidName'],
    ['ip_connection_limit', 'status.ipConnectionLimit'],
    ['join_rate_limited', 'status.joinRateLimited'],
    ['room_full', 'status.roomFull'],
    ['district_full', 'status.districtFull'],
  ];

  // Pre-arrival (!self): maps each code to startup key, unknown/missing falls back to status.unreachable
  sandbox.self = undefined;
  for (const [code, expectedKey] of expectedByCode) {
    sandbox.handlePacket({ type: 'error', code, message: 'Raw English error' });
    assert.equal(landingCalls.at(-1), expectedKey);
  }
  sandbox.handlePacket({ type: 'error', code: 'unknown_code', message: 'Raw English error' });
  assert.equal(landingCalls.at(-1), 'status.unreachable');
  sandbox.handlePacket({ type: 'error', message: 'Raw English error' });
  assert.equal(landingCalls.at(-1), 'status.unreachable');

  // Post-arrival (self): maps each code to startup key, unknown/missing falls back to connection.error
  sandbox.self = { id: 'p1' };
  for (const [code, expectedKey] of expectedByCode) {
    sandbox.handlePacket({ type: 'error', code, message: 'Raw English error' });
    assert.equal(reconnectFailCalls.at(-1), expectedKey);
  }
  sandbox.handlePacket({ type: 'error', code: 'toString', message: 'Raw English error' });
  assert.equal(reconnectFailCalls.at(-1), 'connection.error');
  sandbox.handlePacket({ type: 'error', message: 'Raw English error' });
  assert.equal(reconnectFailCalls.at(-1), 'connection.error');
  assert.equal(voiceDisconnected, expectedByCode.length + 2);
});

test('resolveChatLandmarkWarp intercepts unmodified primary clicks on same-room landmark links only', () => {
  const validSpotIds = new Set(['starlight-summit', 'cafe-plaza-terrace']);
  const origin = 'https://coco.example.com';
  const makeLinkEvent = (href, overrides = {}) => {
    const link = {
      tagName: 'A',
      className: 'chat-link',
      href,
      getAttribute: (name) => (name === 'href' ? href : null),
      closest: (sel) => (sel === 'a.chat-link' ? link : null),
    };
    return {
      button: 0,
      defaultPrevented: false,
      metaKey: false,
      ctrlKey: false,
      shiftKey: false,
      altKey: false,
      target: link,
      ...overrides,
    };
  };

  // Same-room ?landmark= link intercepts and returns spotId
  assert.deepEqual(
    resolveChatLandmarkWarp(
      makeLinkEvent('https://coco.example.com/?room=party-1&landmark=starlight-summit'),
      { origin, pathname: '/', activeRoomId: 'party-1', validSpotIds },
    ),
    { spotId: 'starlight-summit' },
  );

  // Same-room ?spot= link (and implicit default main room) intercepts
  assert.deepEqual(
    resolveChatLandmarkWarp(makeLinkEvent('https://coco.example.com/?spot=cafe-plaza-terrace'), {
      origin,
      pathname: '/',
      activeRoomId: 'main',
      validSpotIds,
    }),
    { spotId: 'cafe-plaza-terrace' },
  );

  // Text node target inside anchor still resolves via parentElement
  const anchor = makeLinkEvent(
    'https://coco.example.com/?room=main&landmark=starlight-summit',
  ).target;
  assert.deepEqual(
    resolveChatLandmarkWarp(
      {
        button: 0,
        defaultPrevented: false,
        target: { nodeType: 3, parentElement: anchor },
      },
      { origin, pathname: '/', activeRoomId: 'main', validSpotIds },
    ),
    { spotId: 'starlight-summit' },
  );

  // Cross-room link does NOT intercept
  assert.equal(
    resolveChatLandmarkWarp(
      makeLinkEvent('https://coco.example.com/?room=party-2&landmark=starlight-summit'),
      { origin, pathname: '/', activeRoomId: 'party-1', validSpotIds },
    ),
    null,
  );

  // External origin or different pathname does NOT intercept
  assert.equal(
    resolveChatLandmarkWarp(
      makeLinkEvent('https://other.example.com/?room=main&landmark=starlight-summit'),
      { origin, pathname: '/', activeRoomId: 'main', validSpotIds },
    ),
    null,
  );
  assert.equal(
    resolveChatLandmarkWarp(
      makeLinkEvent('https://coco.example.com/other?room=main&landmark=starlight-summit'),
      { origin, pathname: '/', activeRoomId: 'main', validSpotIds },
    ),
    null,
  );

  // Unknown or malformed landmark ID does NOT intercept
  assert.equal(
    resolveChatLandmarkWarp(
      makeLinkEvent('https://coco.example.com/?room=main&landmark=nonexistent-spot'),
      { origin, pathname: '/', activeRoomId: 'main', validSpotIds },
    ),
    null,
  );
  assert.equal(
    resolveChatLandmarkWarp(
      makeLinkEvent('https://coco.example.com/?room=main&landmark=INVALID!'),
      { origin, pathname: '/', activeRoomId: 'main', validSpotIds },
    ),
    null,
  );

  // Modifier clicks and middle clicks keep default browser navigation
  for (const mod of [
    { ctrlKey: true },
    { metaKey: true },
    { shiftKey: true },
    { altKey: true },
    { button: 1 },
    { defaultPrevented: true },
  ]) {
    assert.equal(
      resolveChatLandmarkWarp(
        makeLinkEvent('https://coco.example.com/?room=main&landmark=starlight-summit', mod),
        { origin, pathname: '/', activeRoomId: 'main', validSpotIds },
      ),
      null,
      `expected modifier/non-primary click ${JSON.stringify(mod)} to bypass interception`,
    );
  }
});

test('tokenizeChatText matches @everyone and @here in room, @nearby in nearby, and falls back to plain text on mismatched channels', () => {
  const roomEveryone = tokenizeChatText('@everyone Standup starts in 2 minutes!', {
    selfName: 'Alex',
    activeNames: ['Elena'],
    channel: 'room',
  });
  assert.equal(roomEveryone.hasGroupMention, true);
  assert.equal(roomEveryone.groupMentionKind, 'everyone');
  assert.equal(roomEveryone.hasSelfMention, false);
  assert.equal(roomEveryone.tokens[0].type, 'mention');
  assert.equal(roomEveryone.tokens[0].isGroup, true);
  assert.equal(roomEveryone.tokens[0].groupKind, 'everyone');

  const roomHere = tokenizeChatText('Ping **@HERE** for coffee', {
    selfName: 'Alex',
    activeNames: ['Elena'],
    channel: 'room',
  });
  assert.equal(roomHere.hasGroupMention, true);
  assert.equal(roomHere.groupMentionKind, 'here');

  const roomNearby = tokenizeChatText('@nearby can you hear me?', {
    selfName: 'Alex',
    activeNames: ['Elena'],
    channel: 'room',
  });
  assert.equal(roomNearby.hasGroupMention, false);
  assert.equal(roomNearby.groupMentionKind, null);
  assert.equal(roomNearby.hasMention, false);

  const nearbyMatch = tokenizeChatText('Hey @nearby gather round!', {
    selfName: 'Alex',
    activeNames: ['Elena'],
    channel: 'nearby',
  });
  assert.equal(nearbyMatch.hasGroupMention, true);
  assert.equal(nearbyMatch.groupMentionKind, 'nearby');

  const nearbyMismatch = tokenizeChatText('@everyone and @here', {
    selfName: 'Alex',
    activeNames: ['Elena'],
    channel: 'nearby',
  });
  assert.equal(nearbyMismatch.hasGroupMention, false);
  assert.equal(nearbyMismatch.groupMentionKind, null);

  const dmMismatch = tokenizeChatText('@everyone @here @nearby', {
    selfName: 'Alex',
    activeNames: ['Elena'],
    channel: 'dm',
  });
  assert.equal(dmMismatch.hasGroupMention, false);
  assert.equal(dmMismatch.groupMentionKind, null);

  // Visitor named "everyone" matches group on room, and falls back to visitor on dm / nearby
  const roomCollision = tokenizeChatText('Hi @everyone!', {
    selfName: 'Alex',
    activeNames: ['everyone'],
    channel: 'room',
  });
  assert.equal(roomCollision.hasGroupMention, true);
  assert.equal(roomCollision.groupMentionKind, 'everyone');

  const dmCollision = tokenizeChatText('Hi @everyone!', {
    selfName: 'everyone',
    activeNames: ['Elena'],
    channel: 'dm',
  });
  assert.equal(dmCollision.hasGroupMention, false);
  assert.equal(dmCollision.hasSelfMention, true);

  const nearbyCollision = tokenizeChatText('Hi @everyone!', {
    selfName: 'everyone',
    activeNames: ['Elena'],
    channel: 'nearby',
  });
  assert.equal(nearbyCollision.hasGroupMention, false);
  assert.equal(nearbyCollision.hasSelfMention, true);
});

test('renderChatTokens and populateChatLine style group mention pills and forward group feedback metadata', () => {
  const doc = createFakeDocument();
  const line = doc.createElement('li');
  const feedbackCalls = [];

  const formatted = populateChatLine(
    line,
    {
      id: 'peer-2',
      name: 'Elena',
      color: '#4ad8c8',
      text: '@everyone Standup at the Plaza Stage!',
      timestamp: 1_700_000_000_000,
      scope: 'room',
      isRemoteLive: true,
    },
    {
      selfId: 'self-1',
      selfName: 'Alex',
      others: new Map([['peer-2', { id: 'peer-2', name: 'Elena' }]]),
      blockedPeers: new Set(),
      t: (key) => key,
      formatChatTime: () => '2:03 PM',
      onFeedback: (hasSelfMention, details) => feedbackCalls.push({ hasSelfMention, details }),
      doc,
    },
  );

  assert.equal(formatted.hasGroupMention, true);
  assert.equal(formatted.groupMentionKind, 'everyone');
  assert.deepEqual(feedbackCalls, [
    {
      hasSelfMention: false,
      details: {
        hasSelfMention: false,
        hasGroupMention: true,
        groupMentionKind: 'everyone',
      },
    },
  ]);

  const groupPills = line.querySelectorAll('.chat-mention-group');
  assert.equal(groupPills.length, 1);
  assert.equal(groupPills[0].className, 'chat-mention chat-mention-group');
  assert.equal(groupPills[0].dataset.mentionGroup, 'everyone');
  assert.equal(groupPills[0].dataset.mentionSelf, 'false');
  assert.equal(groupPills[0].children[0].text, '@everyone');

  // Nearby scope matches @nearby and ignores @everyone
  const nearbyLine = doc.createElement('li');
  const nearbyFormatted = populateChatLine(
    nearbyLine,
    {
      id: 'peer-2',
      name: 'Elena',
      color: '#4ad8c8',
      text: '@nearby and @everyone',
      timestamp: 1_700_000_000_000,
      scope: 'nearby',
      isRemoteLive: false,
    },
    {
      selfId: 'self-1',
      selfName: 'Alex',
      others: new Map([['peer-2', { id: 'peer-2', name: 'Elena' }]]),
      blockedPeers: new Set(),
      t: (key) => key,
      formatChatTime: () => '2:04 PM',
      doc,
    },
  );
  assert.equal(nearbyFormatted.hasGroupMention, true);
  assert.equal(nearbyFormatted.groupMentionKind, 'nearby');
  const nearbyPills = nearbyLine.querySelectorAll('.chat-mention-group');
  assert.equal(nearbyPills.length, 1);
  assert.equal(nearbyPills[0].dataset.mentionGroup, 'nearby');
  assert.equal(nearbyPills[0].children[0].text, '@nearby');
});

test('filterMentionCandidates, renderMentionSuggestions, and updateMentionActiveOption support scoped group suggestions', () => {
  const others = new Map([
    ['p1', { id: 'p1', name: 'Elena', color: '#4ad8c8' }],
    ['p2', { id: 'p2', name: 'Mateo', color: '#f6ba70' }],
  ]);
  const dict = {
    'chat.mentionEveryoneDesc': 'Notify everyone in room',
    'chat.mentionHereDesc': 'Notify active visitors in room',
    'chat.mentionNearbyDesc': 'Notify visitors nearby',
  };
  const t = (key) => dict[key] ?? key;

  const roomMatches = filterMentionCandidates(others, 'e', {
    selfId: 'self-1',
    channel: 'room',
    t,
  });
  assert.deepEqual(
    roomMatches.map((c) => ({
      name: c.name,
      kind: c.kind ?? 'visitor',
      desc: c.description ?? '',
    })),
    [
      { name: 'everyone', kind: 'group', desc: 'Notify everyone in room' },
      { name: 'here', kind: 'group', desc: 'Notify active visitors in room' },
      { name: 'Elena', kind: 'visitor', desc: '' },
      { name: 'Mateo', kind: 'visitor', desc: '' },
    ],
  );

  const nearbyMatches = filterMentionCandidates(others, '', {
    selfId: 'self-1',
    channel: 'nearby',
    t,
  });
  assert.deepEqual(
    nearbyMatches.map((c) => c.name),
    ['nearby', 'Elena', 'Mateo'],
  );
  assert.equal(nearbyMatches[0].description, 'Notify visitors nearby');

  const dmMatches = filterMentionCandidates(others, '', {
    selfId: 'self-1',
    channel: 'dm',
    t,
  });
  assert.deepEqual(
    dmMatches.map((c) => c.name),
    ['Elena', 'Mateo'],
  );

  // Solo room (no other visitors) still surfaces scoped group mentions
  const soloRoomMatches = filterMentionCandidates(new Map(), 'ev', {
    selfId: 'self-1',
    channel: 'room',
    t,
  });
  assert.deepEqual(
    soloRoomMatches.map((c) => c.name),
    ['everyone'],
  );

  const doc = createFakeDocument();
  const popover = doc.createElement('div');
  const activeId = renderMentionSuggestions(popover, roomMatches, 0, doc);
  assert.equal(activeId, 'chat-mention-option-0');
  assert.equal(
    popover.children[0].className,
    'chat-mention-option chat-mention-option-group is-active',
  );
  assert.equal(popover.children[0].dataset.mentionGroup, 'everyone');
  assert.equal(popover.children[0].children[1].children[0].text, '@everyone');
  assert.equal(popover.children[0].children[2].className, 'chat-mention-desc');
  assert.equal(popover.children[0].children[2].children[0].text, 'Notify everyone in room');
  assert.equal(popover.children[0].children[3].tagName, 'kbd');

  // Arrow navigation preserves chat-mention-option-group on both deactivated and newly active group rows
  updateMentionActiveOption(popover, 0, 1, doc);
  assert.equal(popover.children[0].className, 'chat-mention-option chat-mention-option-group');
  assert.equal(
    popover.children[1].className,
    'chat-mention-option chat-mention-option-group is-active',
  );
  updateMentionActiveOption(popover, 1, 2, doc);
  assert.equal(popover.children[1].className, 'chat-mention-option chat-mention-option-group');
  assert.equal(popover.children[2].className, 'chat-mention-option is-active');
});
