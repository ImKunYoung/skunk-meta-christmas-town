import assert from 'node:assert/strict';
import test from 'node:test';
import { createChatChannelStore } from '../src/chat-channels.js';
import { createChatImageController, renderHighlightedFilename } from '../src/chat-images.js';
import { resolveChatReplyTargetPreview } from '../src/hud-session.js';
import { MESSAGES_EN_HUD } from '../src/i18n-en-hud.js';
import { MESSAGES_KO_HUD } from '../src/i18n-ko-hud.js';

function createFakeDom() {
  const byId = new Map();
  let textNodesCreated = 0;

  const makeEl = (tag, id = '') => {
    const attrs = new Map();
    const listeners = new Map();
    const el = {
      nodeType: 1,
      tagName: tag.toUpperCase(),
      id,
      className: '',
      hidden: false,
      disabled: false,
      value: '',
      title: '',
      dataset: {},
      style: {},
      children: [],
      _textContent: '',
      get textContent() {
        if (this.children.length > 0) {
          return this.children.map((c) => (typeof c === 'string' ? c : c.textContent)).join('');
        }
        return this._textContent;
      },
      set textContent(val) {
        this._textContent = String(val ?? '');
        this.children.length = 0;
      },
      append(...nodes) {
        for (const n of nodes) {
          if (typeof n === 'string') {
            this.children.push({ nodeType: 3, tagName: '#text', textContent: n });
          } else if (n) {
            this.children.push(n);
            n.parentElement = this;
          }
        }
      },
      replaceChildren(...nodes) {
        this._textContent = '';
        this.children.length = 0;
        this.append(...nodes);
      },
      insertBefore(node) {
        this.children.unshift(node);
        node.parentElement = this;
      },
      remove() {
        this.removed = true;
      },
      setAttribute(k, v) {
        attrs.set(k, String(v));
      },
      getAttribute(k) {
        return attrs.get(k) ?? null;
      },
      removeAttribute(k) {
        attrs.delete(k);
      },
      addEventListener(type, fn) {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type).add(fn);
      },
      dispatch(type, event = {}) {
        for (const fn of listeners.get(type) ?? []) fn({ type, target: this, ...event });
      },
      querySelectorAll(selector) {
        const cls = selector.startsWith('.') ? selector.slice(1) : selector;
        const out = [];
        const walk = (node) => {
          for (const child of node.children ?? []) {
            if (typeof child.className === 'string' && child.className.split(/\s+/).includes(cls)) {
              out.push(child);
            }
            walk(child);
          }
        };
        walk(this);
        return out;
      },
    };
    if (id) byId.set(id, el);
    return el;
  };

  const hud = makeEl('div', 'hud');
  makeEl('div', 'chat-body');
  const chatLog = makeEl('ol', 'chat-log');
  makeEl('form', 'chat-form');
  makeEl('textarea', 'chat-input');
  makeEl('input', 'chat-image-input');
  makeEl('button', 'chat-attach-btn');
  const stagedEl = makeEl('div', 'chat-staged-attachment');
  stagedEl.hidden = true;
  makeEl('img', 'chat-staged-thumb');
  const stagedFileIcon = makeEl('span', 'chat-staged-file-icon');
  stagedFileIcon.hidden = true;
  makeEl('span', 'chat-staged-meta');
  makeEl('button', 'chat-staged-remove');
  makeEl('div', 'chat-staged-alt-row');
  makeEl('input', 'chat-staged-alt');
  const body = makeEl('body');

  const doc = {
    body,
    getElementById: (id) => byId.get(id) ?? null,
    createElement: (tag) => makeEl(tag),
    createElementNS: (_ns, tag) => makeEl(tag),
    createTextNode: (val) => {
      textNodesCreated += 1;
      return { nodeType: 3, tagName: '#text', textContent: String(val) };
    },
  };

  return {
    hud,
    chatLog,
    doc,
    makeEl,
    getTextNodesCreated: () => textNodesCreated,
  };
}

function makeTranslator(dict) {
  return (key, params = {}) => {
    let text = dict[key] ?? key;
    for (const [k, v] of Object.entries(params)) {
      text = text.replaceAll(`{${k}}`, String(v));
    }
    return text;
  };
}

test('matchesMessage and getMessages index attachment filename, attachment alt, and link preview metadata across all tabs', () => {
  const store = createChatChannelStore();
  const roomFile = store.addMessage({
    messageId: 'm-room-csv',
    id: 'p1',
    name: 'Leo',
    text: '',
    scope: 'room',
    attachment: {
      assetId: 'a-csv',
      url: '/api/rooms/main/chat-assets/a-csv',
      kind: 'file',
      mimeType: 'text/csv',
      filename: 'budget-q1.csv',
      alt: '',
    },
  }).entry;

  const dmFile = store.addMessage(
    {
      messageId: 'm-dm-pdf',
      id: 'p2',
      to: 'self-1',
      name: 'Maya',
      text: '',
      dm: true,
      attachment: {
        assetId: 'a-pdf',
        url: '/api/rooms/main/chat-assets/a-pdf',
        kind: 'file',
        mimeType: 'application/pdf',
        filename: 'agenda-2026.pdf',
        alt: '',
      },
    },
    { selfId: 'self-1' },
  ).entry;

  const nearbyImg = store.addMessage({
    messageId: 'm-nearby-img',
    id: 'p3',
    name: 'Sora',
    text: '',
    scope: 'nearby',
    attachment: {
      assetId: 'a-img',
      url: '/api/rooms/main/chat-assets/a-img',
      kind: 'image',
      mimeType: 'image/png',
      filename: 'plaza.png',
      alt: 'Candlelight fountain view',
    },
  }).entry;

  const linkMsg = store.addMessage({
    messageId: 'm-link',
    id: 'p1',
    name: 'Leo',
    text: 'Check this out',
    scope: 'room',
    linkPreview: {
      url: 'https://docs.example.org/spec',
      domain: 'docs.example.org',
      title: 'Quarterly Roadmap Spec',
    },
  }).entry;

  // Filename match in both matchesMessage and getMessages across 'all' and 'room' tabs
  assert.equal(store.matchesMessage(roomFile, { tab: 'all', query: 'budget-q1.csv' }), true);
  assert.equal(store.matchesMessage(roomFile, { tab: 'room', query: 'BUDGET' }), true);
  assert.deepEqual(
    store.getMessages('all', { query: 'budget-q1.csv' }).map((e) => e.messageId),
    ['m-room-csv'],
  );
  assert.deepEqual(
    store.getMessages('room', { query: 'budget' }).map((e) => e.messageId),
    ['m-room-csv'],
  );

  // DM file-only message matches in 'all' and 'dm' tabs
  assert.equal(
    store.matchesMessage(dmFile, { tab: 'dm', query: 'agenda-2026', selfId: 'self-1' }),
    true,
  );
  assert.deepEqual(
    store.getMessages('dm', { query: 'agenda-2026', selfId: 'self-1' }).map((e) => e.messageId),
    ['m-dm-pdf'],
  );

  // Image alt matches in both matchesMessage and getMessages
  assert.equal(store.matchesMessage(nearbyImg, { tab: 'nearby', query: 'fountain' }), true);
  assert.deepEqual(
    store.getMessages('nearby', { query: 'fountain' }).map((e) => e.messageId),
    ['m-nearby-img'],
  );

  // Link preview title and domain match in both matchesMessage and getMessages
  assert.equal(store.matchesMessage(linkMsg, { tab: 'room', query: 'Roadmap' }), true);
  assert.equal(store.matchesMessage(linkMsg, { tab: 'room', query: 'docs.example.org' }), true);
  assert.deepEqual(
    store.getMessages('room', { query: 'Roadmap' }).map((e) => e.messageId),
    ['m-link'],
  );
  assert.deepEqual(
    store.getMessages('all', { query: 'docs.example.org' }).map((e) => e.messageId),
    ['m-link'],
  );
});

test('renderHighlightedFilename and syncFilenameHighlights render safe <mark> text nodes and clear on empty query', () => {
  const { hud, chatLog, doc, makeEl, getTextNodesCreated } = createFakeDom();
  let activeQuery = 'budget';
  const controller = createChatImageController({
    hud,
    getActiveRoomId: () => 'main',
    getSessionToken: () => 'tok',
    getChatQuery: () => activeQuery,
    showChatStatus: () => {},
    clearChatStatus: () => {},
    t: makeTranslator(MESSAGES_EN_HUD),
    formatChatTime: () => '10:00',
    doc,
    wireFocusTrap: null,
    IntersectionObserverCtor: null,
    fetchFn: async () => ({ ok: true, blob: async () => new Blob(['a']) }),
  });

  const li = makeEl('li');
  chatLog.append(li);
  controller.renderAttachment(
    li,
    {
      name: 'Leo',
      attachment: {
        assetId: 'csv-1',
        url: '/api/rooms/main/chat-assets/csv-1',
        kind: 'file',
        mimeType: 'text/csv',
        filename: 'Budget-Q1-budget.csv',
        bytes: 4096,
      },
    },
    doc,
  );

  const nameEl = li.querySelectorAll('.chat-file-name')[0];
  assert.equal(nameEl.textContent, 'Budget-Q1-budget.csv');
  const marks = nameEl.querySelectorAll('.chat-file-name-mark');
  assert.equal(marks.length, 2);
  assert.equal(marks[0].tagName, 'MARK');
  assert.equal(marks[0].textContent, 'Budget');
  assert.equal(marks[1].textContent, 'budget');
  assert.ok(getTextNodesCreated() > 0, 'must build highlights with safe DOM text nodes');

  // In-place query update switches highlight to '.csv'
  activeQuery = '.csv';
  controller.syncFilenameHighlights(chatLog, activeQuery, doc);
  const updatedMarks = nameEl.querySelectorAll('.chat-file-name-mark');
  assert.equal(updatedMarks.length, 1);
  assert.equal(updatedMarks[0].textContent, '.csv');

  // Clearing query removes <mark> nodes and restores plain text
  activeQuery = '';
  controller.syncFilenameHighlights(chatLog, activeQuery, doc);
  assert.equal(nameEl.querySelectorAll('.chat-file-name-mark').length, 0);
  assert.equal(nameEl.textContent, 'Budget-Q1-budget.csv');

  // Special HTML characters are never parsed as HTML
  const xssEl = makeEl('span');
  renderHighlightedFilename(xssEl, '<img src=x>.csv', 'src', doc);
  assert.equal(xssEl.textContent, '<img src=x>.csv');
  assert.equal(
    xssEl.children.filter((c) => c.tagName === 'IMG').length,
    0,
    'must never create arbitrary HTML elements',
  );
});

test('resolveChatReplyTargetPreview mirrors server fallback order and provides file-type pill metadata', () => {
  const tEn = makeTranslator(MESSAGES_EN_HUD);
  const tKo = makeTranslator(MESSAGES_KO_HUD);

  // 1. File-only message falls back to filename + PDF pill
  const pdfOnly = resolveChatReplyTargetPreview(
    {
      text: '',
      attachment: {
        kind: 'file',
        mimeType: 'application/pdf',
        filename: 'agenda.pdf',
        alt: '',
      },
    },
    tEn,
  );
  assert.equal(pdfOnly.text, 'agenda.pdf');
  assert.equal(pdfOnly.attachmentBadge, 'PDF');
  assert.equal(pdfOnly.fallbackKey, null);

  // 2. Text takes priority over attachment filename, while still showing file badge
  const textWithCsv = resolveChatReplyTargetPreview(
    {
      text: 'Latest numbers attached',
      attachment: {
        kind: 'file',
        mimeType: 'text/csv',
        filename: 'budget.csv',
        alt: '',
      },
    },
    tEn,
  );
  assert.equal(textWithCsv.text, 'Latest numbers attached');
  assert.equal(textWithCsv.attachmentBadge, 'CSV');
  assert.equal(textWithCsv.fallbackKey, null);

  // 3. Alt text takes priority over filename when message text is empty
  const imageWithAlt = resolveChatReplyTargetPreview(
    {
      text: '',
      attachment: {
        kind: 'image',
        mimeType: 'image/png',
        filename: 'plaza.png',
        alt: 'Plaza fountain at dusk',
      },
    },
    tEn,
  );
  assert.equal(imageWithAlt.text, 'Plaza fountain at dusk');
  assert.equal(imageWithAlt.attachmentBadge, '');
  assert.equal(imageWithAlt.fallbackKey, null);

  // 4. File without text, alt, or filename falls back to localized chat.fileAltFallback
  const unnamedFileEn = resolveChatReplyTargetPreview(
    {
      text: '',
      attachment: {
        kind: 'file',
        mimeType: 'application/pdf',
        filename: '',
        alt: '',
      },
    },
    tEn,
  );
  assert.equal(unnamedFileEn.text, MESSAGES_EN_HUD['chat.fileAltFallback']);
  assert.equal(unnamedFileEn.fallbackKey, 'chat.fileAltFallback');
  assert.equal(unnamedFileEn.attachmentBadge, 'PDF');

  const unnamedFileKo = resolveChatReplyTargetPreview(
    {
      text: '',
      attachment: {
        kind: 'file',
        mimeType: 'application/pdf',
        filename: '',
        alt: '',
      },
    },
    tKo,
  );
  assert.equal(unnamedFileKo.text, MESSAGES_KO_HUD['chat.fileAltFallback']);
  assert.equal(unnamedFileKo.fallbackKey, 'chat.fileAltFallback');

  // 5. Image without text, alt, or filename falls back to localized chat.imageAltFallback
  const unnamedImg = resolveChatReplyTargetPreview(
    {
      text: '',
      attachment: {
        kind: 'image',
        mimeType: 'image/png',
        filename: '',
        alt: '',
      },
    },
    tEn,
  );
  assert.equal(unnamedImg.text, MESSAGES_EN_HUD['chat.imageAltFallback']);
  assert.equal(unnamedImg.fallbackKey, 'chat.imageAltFallback');
  assert.equal(unnamedImg.attachmentBadge, '');
});

test('uploadStaged maps 422 invalid_utf8_encoding and invalid_json_syntax to localized EN and KO errors', async () => {
  for (const [localeDict, expectedUtf8, expectedJson] of [
    [
      MESSAGES_EN_HUD,
      MESSAGES_EN_HUD['chat.fileInvalidUtf8'],
      MESSAGES_EN_HUD['chat.fileInvalidJson'],
    ],
    [
      MESSAGES_KO_HUD,
      MESSAGES_KO_HUD['chat.fileInvalidUtf8'],
      MESSAGES_KO_HUD['chat.fileInvalidJson'],
    ],
  ]) {
    const { hud, doc } = createFakeDom();
    const statusMessages = [];
    const announced = [];
    let nextErrorCode = 'invalid_utf8_encoding';
    const controller = createChatImageController({
      hud,
      getActiveRoomId: () => 'main',
      getSessionToken: () => 'tok',
      showChatStatus: (msg) => statusMessages.push(msg),
      clearChatStatus: () => {},
      announcer: { announcePolite: (msg) => announced.push(msg) },
      t: makeTranslator(localeDict),
      formatChatTime: () => '10:00',
      doc,
      wireFocusTrap: null,
      IntersectionObserverCtor: null,
      fetchFn: async () => ({
        ok: false,
        status: 422,
        async json() {
          return { error: nextErrorCode };
        },
      }),
    });

    const csvFile = new File([new Uint8Array([0xc0, 0xcc])], 'cp949.csv', { type: 'text/csv' });
    assert.equal(controller.stageFile(csvFile), true);
    await controller.submitStaged({
      text: '',
      target: null,
      scope: 'room',
      replyToId: null,
      isSocketOpen: () => true,
      sendPayload: () => {},
    });
    assert.equal(statusMessages.at(-1), expectedUtf8);
    assert.equal(announced.at(-1), expectedUtf8);

    nextErrorCode = 'invalid_json_syntax';
    const jsonFile = new File(['{broken'], 'broken.json', { type: 'application/json' });
    assert.equal(controller.stageFile(jsonFile), true);
    await controller.submitStaged({
      text: '',
      target: null,
      scope: 'room',
      replyToId: null,
      isSocketOpen: () => true,
      sendPayload: () => {},
    });
    assert.equal(statusMessages.at(-1), expectedJson);
    assert.equal(announced.at(-1), expectedJson);
  }
});

test('downloadFileAttachment handles HTTP 404 evicted files with cache-expiry copy and permanently disabled Unavailable button', async () => {
  const { hud, doc, makeEl } = createFakeDom();
  const statusMessages = [];
  const announced = [];
  let fetchCount = 0;
  let nextStatus = 404;

  const controller = createChatImageController({
    hud,
    getActiveRoomId: () => 'main',
    getSessionToken: () => 'tok',
    showChatStatus: (msg) => statusMessages.push(msg),
    clearChatStatus: () => {},
    announcer: { announcePolite: (msg) => announced.push(msg) },
    t: makeTranslator(MESSAGES_EN_HUD),
    formatChatTime: () => '10:00',
    doc,
    wireFocusTrap: null,
    IntersectionObserverCtor: null,
    fetchFn: async () => {
      fetchCount += 1;
      return { ok: false, status: nextStatus };
    },
  });

  const evictedPayload = {
    name: 'Leo',
    attachment: {
      assetId: 'evicted-1',
      url: '/api/rooms/main/chat-assets/evicted-1',
      kind: 'file',
      mimeType: 'application/pdf',
      filename: 'old-report.pdf',
      bytes: 12000,
    },
  };

  const li = makeEl('li');
  controller.renderAttachment(li, evictedPayload, doc);
  const dlBtn = li.querySelectorAll('.chat-file-download')[0];
  const dlLabel = li.querySelectorAll('.chat-file-download-label')[0];
  assert.equal(dlBtn.disabled, false);
  assert.equal(dlLabel.textContent, 'Download');

  // First click hits 404 -> marks expired, disables button, updates label to Unavailable
  dlBtn.dispatch('click');
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(fetchCount, 1);
  assert.equal(dlBtn.disabled, true);
  assert.equal(dlBtn.dataset.expired, 'true');
  assert.equal(dlLabel.textContent, 'Unavailable');
  assert.equal(dlLabel.dataset.i18n, 'chat.fileUnavailable');
  assert.equal(
    statusMessages.at(-1),
    MESSAGES_EN_HUD['chat.fileDownloadExpired'].replace('{name}', 'old-report.pdf'),
  );
  assert.equal(announced.at(-1), statusMessages.at(-1));

  // Repeated click on disabled button does not trigger another fetch
  dlBtn.dispatch('click');
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(fetchCount, 1);

  // Re-rendering the same evicted attachment starts in disabled Unavailable state
  const li2 = makeEl('li');
  controller.renderAttachment(li2, evictedPayload, doc);
  const dlBtn2 = li2.querySelectorAll('.chat-file-download')[0];
  const dlLabel2 = li2.querySelectorAll('.chat-file-download-label')[0];
  assert.equal(dlBtn2.disabled, true);
  assert.equal(dlBtn2.dataset.expired, 'true');
  assert.equal(dlLabel2.textContent, 'Unavailable');

  // Regression: transient HTTP 500 still allows retry and shows chat.fileDownloadFailed
  nextStatus = 500;
  const li3 = makeEl('li');
  controller.renderAttachment(
    li3,
    {
      name: 'Leo',
      attachment: {
        assetId: 'retry-1',
        url: '/api/rooms/main/chat-assets/retry-1',
        kind: 'file',
        mimeType: 'text/csv',
        filename: 'retry.csv',
        bytes: 512,
      },
    },
    doc,
  );
  const dlBtn3 = li3.querySelectorAll('.chat-file-download')[0];
  const dlLabel3 = li3.querySelectorAll('.chat-file-download-label')[0];
  dlBtn3.dispatch('click');
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(dlBtn3.disabled, false);
  assert.equal(dlBtn3.dataset.expired, undefined);
  assert.equal(dlLabel3.textContent, 'Download');
  assert.equal(
    statusMessages.at(-1),
    MESSAGES_EN_HUD['chat.fileDownloadFailed'].replace('{name}', 'retry.csv'),
  );
});
