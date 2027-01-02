import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { sanitizeChatText } from '../server/room.js';
import { createAnnouncer } from '../src/announcer.js';
import {
  CHAT_CHAR_COUNTER_THRESHOLD,
  CHAT_CODE_BLOCK_COLLAPSE_LINES,
  CHAT_MAX_LENGTH,
  CHAT_MAX_LINES,
  findMentionQuery,
  populateChatLine,
  refreshChatLogLocale,
  renderChatTokens,
  syncAutoGrowTextarea,
  syncChatComposerBudget,
  tokenizeChatText,
} from '../src/chat-format.js';
import { getLocale, t as realT, setLocale } from '../src/i18n.js';
import { createChatFakeDom } from './helpers/chat-fake-dom.js';
import { joinRoomClient, startRoomServer } from './helpers/room-ws-harness.js';

function collectText(node) {
  if (!node) return '';
  if (node.nodeType === 3) return node.text;
  if (node.children?.length) {
    return node.children.map(collectText).join('');
  }
  return node.textContent || '';
}

test('constants expose 1,000-char cap, 800-char counter threshold, 12-line cap, and 8-line collapse', () => {
  assert.equal(CHAT_MAX_LENGTH, 1000);
  assert.equal(CHAT_CHAR_COUNTER_THRESHOLD, 800);
  assert.equal(CHAT_MAX_LINES, 12);
  assert.equal(CHAT_CODE_BLOCK_COLLAPSE_LINES, 8);
});

test('tokenizeChatText parses fenced code blocks with optional language tags before inline markdown', () => {
  const input =
    'Run this before deploying:\n```bash\nnpm run build:plaza\nnpx coco-cli verify --env prod\n```\nPing @Alex when **done**.';
  const result = tokenizeChatText(input, { selfName: 'Alex', activeNames: ['Mateo'] });
  assert.equal(result.hasMention, true);
  assert.equal(result.hasSelfMention, true);
  assert.deepEqual(result.tokens, [
    { type: 'text', value: 'Run this before deploying:' },
    {
      type: 'codeblock',
      lang: 'bash',
      value: 'npm run build:plaza\nnpx coco-cli verify --env prod',
    },
    { type: 'text', value: 'Ping ' },
    { type: 'mention', value: '@Alex', targetName: 'Alex', isSelf: true },
    { type: 'text', value: ' when ' },
    { type: 'strong', children: [{ type: 'text', value: 'done' }] },
    { type: 'text', value: '.' },
  ]);
});

test('tokenizeChatText keeps mentions, markdown, links, and raw HTML literal inside fenced code blocks', () => {
  const input =
    '```\nconst html = "<img src=x onerror=alert(1)>";\n// @Alex **bold** https://example.com\n```';
  const result = tokenizeChatText(input, { selfName: 'Alex' });
  assert.equal(result.hasMention, false);
  assert.equal(result.hasSelfMention, false);
  assert.equal(result.hasLink, false);
  assert.deepEqual(result.tokens, [
    {
      type: 'codeblock',
      lang: '',
      value: 'const html = "<img src=x onerror=alert(1)>";\n// @Alex **bold** https://example.com',
    },
  ]);
});

test('tokenizeChatText falls back cleanly for unclosed triple-backtick fences', () => {
  const input = 'Oops ```js\nconst x = 1;';
  const result = tokenizeChatText(input);
  assert.equal(
    result.tokens.some((tok) => tok.type === 'codeblock'),
    false,
  );
});

test('renderChatTokens renders newlines outside fenced code blocks as <br> while preserving inline formatting', () => {
  const doc = createChatFakeDom();
  const formatted = tokenizeChatText(
    '- Finished **lantern** pass\n- Syncing with @Mateo\n- Check `status`',
    {
      selfName: 'Alex',
      activeNames: ['Mateo'],
    },
  );
  const frag = renderChatTokens(formatted.tokens, doc, { t: realT });
  const brs = frag.children.filter((n) => n.tagName === 'br');
  assert.equal(brs.length, 2);
  assert.equal(
    frag.children.some((n) => n.tagName === 'strong' && n.className === 'chat-md-strong'),
    true,
  );
  assert.equal(
    frag.children.some((n) => n.tagName === 'span' && n.className === 'chat-mention'),
    true,
  );
  assert.equal(
    frag.children.some((n) => n.tagName === 'code' && n.className === 'chat-md-code'),
    true,
  );
});

test('renderChatTokens renders copyable fenced code block safely via text nodes and collapses >8 lines', async () => {
  const doc = createChatFakeDom();
  const lines = Array.from({ length: 10 }, (_, idx) => `echo "line ${idx + 1} <script>"`);
  const codeText = lines.join('\n');
  const formatted = tokenizeChatText(`\`\`\`bash\n${codeText}\n\`\`\``);

  let copiedValue = '';
  const announcements = [];
  const announcer = {
    announcePolite: (msg, opts) => announcements.push({ msg, opts }),
  };

  const frag = renderChatTokens(formatted.tokens, doc, {
    t: realT,
    announcer,
    writeClipboard: async (val) => {
      copiedValue = val;
    },
  });

  const block = frag.children[0];
  assert.equal(block.className.includes('chat-code-block'), true);
  assert.equal(block.className.includes('is-collapsed'), true);
  assert.equal(block.dataset.codeLang, 'bash');

  const langSpan = block.querySelectorAll('.chat-code-lang')[0];
  assert.equal(collectText(langSpan), 'bash');

  const pre = block.querySelectorAll('.chat-code-pre')[0];
  assert.equal(pre.getAttribute('tabindex'), '0');
  assert.equal(pre.getAttribute('role'), 'region');
  assert.equal(pre.getAttribute('aria-label'), 'bash code block');

  const plainFrag = renderChatTokens(tokenizeChatText('```\nplain line\n```').tokens, doc, {
    t: realT,
  });
  const plainBlock = plainFrag.children[0];
  const plainPre = plainBlock.querySelectorAll('.chat-code-pre')[0];
  assert.equal(plainPre.getAttribute('tabindex'), '0');
  assert.equal(plainPre.getAttribute('role'), 'region');
  assert.equal(plainPre.getAttribute('aria-label'), 'Code block');

  const previewSpan = block.querySelectorAll('.chat-code-preview')[0];
  const extraSpan = block.querySelectorAll('.chat-code-extra')[0];
  assert.equal(extraSpan.hidden, true);
  assert.equal(collectText(previewSpan), lines.slice(0, 8).join('\n'));
  assert.equal(collectText(extraSpan), `\n${lines.slice(8).join('\n')}`);

  const toggleBtn = block.querySelectorAll('.chat-code-toggle')[0];
  assert.equal(toggleBtn.getAttribute('aria-expanded'), 'false');
  assert.equal(collectText(toggleBtn), 'Show more (2 lines)');

  // Expand
  toggleBtn.listeners.click({ stopPropagation() {} });
  assert.equal(extraSpan.hidden, false);
  assert.equal(block.className.includes('is-collapsed'), false);
  assert.equal(toggleBtn.getAttribute('aria-expanded'), 'true');
  assert.equal(toggleBtn.textContent, 'Show less');

  // Collapse again
  toggleBtn.listeners.click({ stopPropagation() {} });
  assert.equal(extraSpan.hidden, true);
  assert.equal(block.className.includes('is-collapsed'), true);
  assert.equal(toggleBtn.getAttribute('aria-expanded'), 'false');

  // Copy copies exact full code text even while collapsed
  const copyBtn = block.querySelectorAll('.chat-code-copy')[0];
  copyBtn.listeners.click({ stopPropagation() {} });
  await delay(10);
  assert.equal(copiedValue, codeText);
  assert.equal(copyBtn.dataset.copied, 'true');
  assert.equal(copyBtn.textContent, 'Copied');
  assert.equal(announcements.length, 1);
  assert.equal(announcements[0].msg, 'Code copied to clipboard.');

  // Locale refresh updates code block controls and region labels
  const prevLocale = getLocale();
  try {
    setLocale('ko');
    const log = doc.createElement('ol');
    log.append(block, plainBlock);
    refreshChatLogLocale(log, { t: realT });
    assert.equal(toggleBtn.textContent, '더 보기 (2줄)');
    assert.equal(pre.getAttribute('aria-label'), 'bash 코드 블록');
    assert.equal(plainPre.getAttribute('aria-label'), '코드 블록');

    setLocale('en');
    refreshChatLogLocale(log, { t: realT });
    assert.equal(pre.getAttribute('aria-label'), 'bash code block');
    assert.equal(plainPre.getAttribute('aria-label'), 'Code block');
  } finally {
    setLocale(prevLocale);
  }
});

test('syncChatComposerBudget links aria-describedby and announces only on budget state transitions', () => {
  const doc = createChatFakeDom();
  const chatInput = doc.createElement('textarea');
  chatInput.setAttribute('maxlength', String(CHAT_MAX_LENGTH));
  const chatCharCount = doc.createElement('p');
  chatCharCount.id = 'chat-char-count';
  chatCharCount.hidden = true;

  const announcements = [];
  const politeEl = { textContent: '' };
  const baseAnnouncer = createAnnouncer({
    politeEl,
    scheduleFrame: (fn) => {
      fn();
      return 1;
    },
    cancelFrame: () => {},
  });
  const resetKeys = [];
  const announcer = {
    announcePolite: (msg, opts) => {
      const ok = baseAnnouncer.announcePolite(msg, opts);
      if (ok) announcements.push({ msg, opts });
      return ok;
    },
    resetKey: (key) => {
      resetKeys.push(key);
      baseAnnouncer.resetKey(key);
    },
  };

  let state = 'normal';

  // Below threshold: counter stays hidden, no aria-describedby, no announcement
  chatInput.value = 'a'.repeat(500);
  state = syncChatComposerBudget({
    chatInput,
    chatCharCount,
    t: realT,
    announcer,
    previousState: state,
    announce: true,
  });
  assert.equal(state, 'normal');
  assert.equal(chatCharCount.hidden, true);
  assert.equal(chatInput.getAttribute('aria-describedby'), null);
  assert.equal(announcements.length, 0);
  assert.deepEqual(resetKeys, ['chat-composer-budget']);

  // Enter counting state (>800 chars): aria-describedby linked, single polite announcement
  chatInput.value = 'a'.repeat(801);
  state = syncChatComposerBudget({
    chatInput,
    chatCharCount,
    t: realT,
    announcer,
    previousState: state,
    announce: true,
  });
  assert.equal(state, 'counting');
  assert.equal(chatCharCount.hidden, false);
  assert.equal(chatCharCount.textContent, '801 / 1000');
  assert.equal(chatInput.getAttribute('aria-describedby'), 'chat-char-count');
  assert.equal(announcements.length, 1);
  assert.equal(announcements[0].msg, '801 / 1000');
  assert.deepEqual(announcements[0].opts, { dedupeKey: 'chat-composer-budget' });

  // Additional typing within counting state stays quiet
  chatInput.value = 'a'.repeat(850);
  state = syncChatComposerBudget({
    chatInput,
    chatCharCount,
    t: realT,
    announcer,
    previousState: state,
    announce: true,
  });
  assert.equal(state, 'counting');
  assert.equal(chatCharCount.textContent, '850 / 1000');
  assert.equal(announcements.length, 1);

  // Enter near state (>=950 chars): announces once
  chatInput.value = 'a'.repeat(950);
  state = syncChatComposerBudget({
    chatInput,
    chatCharCount,
    t: realT,
    announcer,
    previousState: state,
    announce: true,
  });
  assert.equal(state, 'near');
  assert.equal(chatCharCount.classList.contains('is-near-limit'), true);
  assert.equal(announcements.length, 2);
  assert.equal(announcements[1].msg, '950 / 1000');

  // Enter over state (>1000 chars): sets aria-invalid and announces once
  chatInput.value = 'a'.repeat(1001);
  state = syncChatComposerBudget({
    chatInput,
    chatCharCount,
    t: realT,
    announcer,
    previousState: state,
    announce: true,
  });
  assert.equal(state, 'over');
  assert.equal(chatInput.getAttribute('aria-invalid'), 'true');
  assert.equal(chatCharCount.classList.contains('is-over-limit'), true);
  assert.equal(announcements.length, 3);
  assert.match(announcements[2].msg, /1000/);

  // Non-editing sync (e.g. locale switch or reset) stays silent
  const prevLocale = getLocale();
  try {
    setLocale('ko');
    state = syncChatComposerBudget({
      chatInput,
      chatCharCount,
      t: realT,
      announcer,
      previousState: state,
      announce: false,
    });
    assert.equal(state, 'over');
    assert.equal(chatCharCount.textContent, '1001 / 1000자');
    assert.equal(announcements.length, 3);
  } finally {
    setLocale(prevLocale);
  }

  // Clearing input on send hides counter, removes aria-describedby, resets dedupe key silently
  chatInput.value = '';
  state = syncChatComposerBudget({
    chatInput,
    chatCharCount,
    t: realT,
    announcer,
    previousState: state,
    announce: false,
  });
  assert.equal(state, 'normal');
  assert.equal(chatCharCount.hidden, true);
  assert.equal(chatInput.getAttribute('aria-describedby'), null);
  assert.equal(chatInput.getAttribute('aria-invalid'), null);
  assert.equal(announcements.length, 3);
  assert.equal(resetKeys.at(-1), 'chat-composer-budget');

  // Re-entering counting with the exact same count re-announces because key was reset
  chatInput.value = 'a'.repeat(801);
  state = syncChatComposerBudget({
    chatInput,
    chatCharCount,
    t: realT,
    announcer,
    previousState: state,
    announce: true,
  });
  assert.equal(state, 'counting');
  assert.equal(announcements.length, 4);
  assert.equal(announcements[3].msg, '801 / 1000');

  // Line-count thresholds also drive counting -> near -> over transitions
  chatInput.value = '';
  state = syncChatComposerBudget({
    chatInput,
    chatCharCount,
    t: realT,
    announcer,
    previousState: state,
    announce: false,
  });
  chatInput.value = Array.from({ length: 9 }, (_, i) => `L${i + 1}`).join('\n');
  state = syncChatComposerBudget({
    chatInput,
    chatCharCount,
    t: realT,
    announcer,
    previousState: state,
    announce: true,
  });
  assert.equal(state, 'counting');
  assert.equal(chatInput.getAttribute('aria-describedby'), 'chat-char-count');
  assert.equal(announcements.length, 5);
  assert.match(announcements[4].msg, /9 \/ 12 lines/);

  chatInput.value = Array.from({ length: 11 }, (_, i) => `L${i + 1}`).join('\n');
  state = syncChatComposerBudget({
    chatInput,
    chatCharCount,
    t: realT,
    announcer,
    previousState: state,
    announce: true,
  });
  assert.equal(state, 'near');
  assert.equal(announcements.length, 6);
  assert.match(announcements[5].msg, /11 \/ 12 lines/);

  chatInput.value = Array.from({ length: 13 }, (_, i) => `L${i + 1}`).join('\n');
  state = syncChatComposerBudget({
    chatInput,
    chatCharCount,
    t: realT,
    announcer,
    previousState: state,
    announce: true,
  });
  assert.equal(state, 'over');
  assert.equal(chatInput.getAttribute('aria-invalid'), 'true');
  assert.equal(announcements.length, 7);
  assert.match(announcements[6].msg, /12 lines/);
});

test('inline edit uses auto-growing textarea with Shift+Enter newline, Enter save, and Escape cancel', () => {
  const doc = createChatFakeDom();
  const line = doc.createElement('li');
  const original = 'Line one\nLine two';
  const edits = [];

  populateChatLine(
    line,
    {
      messageId: 'msg-multi-1',
      id: 'self-1',
      name: 'Alex',
      color: '#ffd166',
      text: original,
      timestamp: Date.now(),
      scope: 'room',
    },
    {
      doc,
      t: realT,
      formatChatTime: () => '14:22',
      selfId: 'self-1',
      selfName: 'Alex',
      others: new Map(),
      onEdit: (messageId, nextText) => {
        edits.push({ messageId, nextText });
        return true;
      },
    },
  );

  const editBtn = line.querySelectorAll('.chat-edit-btn')[0];
  assert.ok(editBtn, 'expected edit button');
  editBtn.listeners.click({ stopPropagation() {} });

  const editInput = line.querySelectorAll('.chat-edit-input')[0];
  assert.equal(editInput.tagName, 'textarea');
  assert.equal(editInput.rows, 1);
  assert.equal(editInput.maxLength, CHAT_MAX_LENGTH);
  assert.equal(editInput.value, original);

  // Shift+Enter does NOT preventDefault or submit
  let shiftPrevented = false;
  editInput.listeners.keydown({
    key: 'Enter',
    shiftKey: true,
    isComposing: false,
    preventDefault() {
      shiftPrevented = true;
    },
    stopPropagation() {},
  });
  assert.equal(shiftPrevented, false);
  assert.equal(edits.length, 0);

  // IME composing Enter does NOT submit
  let composingPrevented = false;
  editInput.listeners.keydown({
    key: 'Enter',
    shiftKey: false,
    isComposing: true,
    preventDefault() {
      composingPrevented = true;
    },
    stopPropagation() {},
  });
  assert.equal(composingPrevented, false);
  assert.equal(edits.length, 0);

  // Plain Enter submits updated multiline text
  editInput.value = 'Line one\nLine two\nLine three';
  let enterPrevented = false;
  editInput.listeners.keydown({
    key: 'Enter',
    shiftKey: false,
    isComposing: false,
    preventDefault() {
      enterPrevented = true;
    },
    stopPropagation() {},
  });
  assert.equal(enterPrevented, true);
  assert.deepEqual(edits, [
    { messageId: 'msg-multi-1', nextText: 'Line one\nLine two\nLine three' },
  ]);
});

test('syncAutoGrowTextarea grows up to 5 rows and resets when empty', () => {
  const textarea = {
    value: 'line1\nline2',
    scrollHeight: 60,
    style: { height: '', overflowY: '' },
  };
  syncAutoGrowTextarea(textarea, 5);
  assert.equal(textarea.style.height, '60px');
  assert.equal(textarea.style.overflowY, 'hidden');

  textarea.scrollHeight = 200;
  syncAutoGrowTextarea(textarea, 5);
  assert.equal(textarea.style.height, '104px');
  assert.equal(textarea.style.overflowY, 'auto');

  textarea.value = '';
  syncAutoGrowTextarea(textarea, 5);
  assert.equal(textarea.style.height, '');
  assert.equal(textarea.style.overflowY, 'hidden');
});

test('findMentionQuery resolves mentions on every line of a multiline draft', () => {
  const draft = '- Lantern pass\n- Syncing with @Mat';
  const query = findMentionQuery(draft, draft.length);
  assert.deepEqual(query, { start: 30, end: draft.length, query: 'Mat' });
});

test('sanitizeChatText normalizes CRLF, strips disallowed controls, preserves newlines, and enforces 1000-char / 12-line caps', () => {
  assert.equal(sanitizeChatText('Line 1\r\nLine 2\rLine 3'), 'Line 1\nLine 2\nLine 3');
  assert.equal(sanitizeChatText('Hi\u0000\u200B\n  indented\tcode'), 'Hi\n  indented  code');
  assert.equal(sanitizeChatText('a'.repeat(1000)).length, 1000);
  assert.equal(sanitizeChatText('a'.repeat(1001)), '');
  assert.equal(
    sanitizeChatText(Array.from({ length: 12 }, (_, i) => `L${i + 1}`).join('\n')).split('\n')
      .length,
    12,
  );
  assert.equal(sanitizeChatText(Array.from({ length: 13 }, (_, i) => `L${i + 1}`).join('\n')), '');
});

test('server: Room, Nearby, and DM chat + chat_edit preserve multiline code blocks up to 1000 chars and reject >1000 chars or >12 lines', async (t) => {
  const { origin } = await startRoomServer(t);
  const alice = await joinRoomClient(t, origin, 'Alice');
  const bob = await joinRoomClient(t, origin, 'Bob');
  t.after(() => {
    alice.ws.close();
    bob.ws.close();
  });

  const codeMsg = [
    'Deploy checklist:',
    '```bash',
    `# ${'x'.repeat(540)}`,
    '  npm run build:plaza',
    '  npx coco-cli verify --env prod',
    '```',
  ].join('\n');
  assert.ok(codeMsg.length > 580 && codeMsg.length < 1000);

  // Room chat
  alice.send({ type: 'chat', text: codeMsg });
  const roomAlice = await alice.nextPacket('chat');
  const roomBob = await bob.nextPacket('chat');
  assert.equal(roomAlice.text, codeMsg);
  assert.equal(roomBob.text, codeMsg);

  // Edit preserving newlines
  const editedMultiline = 'Updated checklist:\n- Step 1\n- Step 2';
  alice.send({ type: 'chat_edit', messageId: roomAlice.messageId, text: editedMultiline });
  const editBob = await bob.nextPacket('chat_edit');
  assert.equal(editBob.text, editedMultiline);

  // Nearby chat
  await delay(450);
  alice.send({ type: 'chat', scope: 'nearby', text: 'Nearby\nlist\n  indented' });
  await alice.nextPacket('chat');
  const nearbyBob = await bob.nextPacket('chat');
  assert.equal(nearbyBob.text, 'Nearby\nlist\n  indented');

  // DM chat
  await delay(450);
  alice.send({ type: 'chat', to: bob.welcome.self.id, text: 'DM line 1\nDM line 2' });
  await alice.nextPacket('chat');
  const dmBob = await bob.nextPacket('chat');
  assert.equal(dmBob.text, 'DM line 1\nDM line 2');

  // Reject > 1000 chars
  await delay(450);
  alice.send({ type: 'chat', text: 'z'.repeat(1001) });
  await bob.expectNone('chat', 120);

  // Reject > 12 lines
  alice.send({
    type: 'chat',
    text: Array.from({ length: 13 }, (_, i) => `row ${i + 1}`).join('\n'),
  });
  await bob.expectNone('chat', 120);
});
