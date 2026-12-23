import assert from 'node:assert/strict';
import { test } from 'node:test';
import { renderChatTokens, tokenizeChatText } from '../src/chat-format.js';

function createFakeDocument() {
  class FakeNode {
    constructor(nodeType, tagName = null) {
      this.nodeType = nodeType;
      this.tagName = tagName;
      this.children = [];
      this.dataset = {};
      this.className = '';
      this.href = '';
      this.target = '';
      this.rel = '';
      this.text = '';
      this.innerHTMLUsed = false;
    }
    set innerHTML(_val) {
      this.innerHTMLUsed = true;
      throw new Error('innerHTML must never be used for chat rendering');
    }
    append(...items) {
      for (const item of items) this.children.push(item);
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
  const result = tokenizeChatText('안녕 @김민수님 아니고 @김민수, and @Elena Ruiz!', {
    selfName: '김민수',
    activeNames: ['Elena', 'Elena Ruiz'],
  });
  assert.equal(result.hasSelfMention, true);
  assert.deepEqual(result.tokens, [
    { type: 'text', value: '안녕 @김민수님 아니고 ' },
    { type: 'mention', value: '@김민수', targetName: '김민수', isSelf: true },
    { type: 'text', value: ', and ' },
    { type: 'mention', value: '@Elena Ruiz', targetName: 'Elena Ruiz', isSelf: false },
    { type: 'text', value: '!' },
  ]);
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
