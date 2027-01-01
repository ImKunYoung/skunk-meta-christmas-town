import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import {
  CHAT_CHAR_COUNTER_THRESHOLD,
  CHAT_LINE_COUNTER_THRESHOLD,
  CHAT_MAX_LENGTH,
  CHAT_MAX_LINES,
  normalizeChatText,
  sanitizeChatText,
  validateChatText,
} from '../shared/chat-validation.js';
import {
  formatChatValidationError,
  populateChatLine,
  refreshChatLogLocale,
} from '../src/chat-format.js';
import { getLocale, t as realT, setLocale } from '../src/i18n.js';
import { createChatFakeDom } from './helpers/chat-fake-dom.js';
import { VALID_PNG_BYTES } from './helpers/image-fixtures.js';
import { buildChatAssetFormData } from './helpers/multipart-fixtures.js';
import { joinRoomClient, startRoomServer } from './helpers/room-ws-harness.js';

test('shared validateChatText normalizes CRLF, expands tabs to 2 spaces, and enforces 1,000-char / 12-line limits', () => {
  assert.equal(CHAT_MAX_LENGTH, 1000);
  assert.equal(CHAT_CHAR_COUNTER_THRESHOLD, 800);
  assert.equal(CHAT_MAX_LINES, 12);
  assert.equal(CHAT_LINE_COUNTER_THRESHOLD, 9);

  assert.equal(normalizeChatText('a\r\nb\rc\td'), 'a\nb\nc  d');

  // 950 raw chars with 60 tabs expands to 1,010 normalized chars -> text_too_long
  const tabbed = `x${'\t'.repeat(60)}${'a'.repeat(889)}`;
  assert.equal(tabbed.length, 950);
  const tabbedRes = validateChatText(tabbed);
  assert.equal(tabbedRes.ok, false);
  assert.equal(tabbedRes.code, 'text_too_long');
  assert.equal(tabbedRes.charCount, 1010);
  assert.equal(tabbedRes.excessChars, 10);
  assert.equal(sanitizeChatText(tabbed), '');

  // Exactly 12 lines passes
  const twelveLines = Array.from({ length: 12 }, (_, idx) => `line ${idx + 1}`).join('\r\n');
  const twelveRes = validateChatText(twelveLines);
  assert.equal(twelveRes.ok, true);
  assert.equal(twelveRes.code, null);
  assert.equal(twelveRes.lineCount, 12);

  // 13 lines fails with too_many_lines
  const thirteenLines = Array.from({ length: 13 }, (_, idx) => `line ${idx + 1}`).join('\n');
  const thirteenRes = validateChatText(thirteenLines);
  assert.equal(thirteenRes.ok, false);
  assert.equal(thirteenRes.code, 'too_many_lines');
  assert.equal(thirteenRes.lineCount, 13);
  assert.equal(thirteenRes.excessLines, 1);

  // Empty / whitespace-only returns empty
  const emptyRes = validateChatText('  \r\n\t  ');
  assert.equal(emptyRes.ok, false);
  assert.equal(emptyRes.code, 'empty');

  // Oversized raw string short-circuits cleanly
  const hugeRes = validateChatText('a'.repeat(CHAT_MAX_LENGTH * 9));
  assert.equal(hugeRes.ok, false);
  assert.equal(hugeRes.code, 'text_too_long');
  assert.ok(hugeRes.excessChars > 0);
});

test('localized validation and composer budget strings render cleanly in EN and KO', () => {
  const prevLocale = getLocale();
  try {
    for (const locale of ['en', 'ko']) {
      setLocale(locale);
      const oneLineErr = formatChatValidationError(
        { ok: false, code: 'too_many_lines', maxLines: 12, excessLines: 1 },
        realT,
      );
      const multiLineErr = formatChatValidationError(
        { ok: false, code: 'too_many_lines', maxLines: 12, excessLines: 3 },
        realT,
      );
      const oneCharErr = formatChatValidationError(
        { ok: false, code: 'text_too_long', maxLength: 1000, excessChars: 1 },
        realT,
      );
      const multiCharErr = formatChatValidationError(
        { ok: false, code: 'text_too_long', maxLength: 1000, excessChars: 10 },
        realT,
      );
      const budget = realT('chat.composerBudget', {
        lines: 13,
        maxLines: 12,
        count: 642,
        max: 1000,
      });

      for (const str of [oneLineErr, multiLineErr, oneCharErr, multiCharErr, budget]) {
        assert.ok(str.length > 0, `expected non-empty string for locale ${locale}`);
        assert.doesNotMatch(str, /\{[a-zA-Z]+\}/, `unresolved placeholder in "${str}"`);
      }
      assert.match(budget, /13 \/ 12/);
      assert.match(budget, /642 \/ 1000/);
    }
  } finally {
    setLocale(prevLocale);
  }
});

test('server: over-limit chat, attachment caption, and chat_edit return structured chat_error instead of silent drop', async (t) => {
  const { origin } = await startRoomServer(t);
  const alice = await joinRoomClient(t, origin, 'Alice');
  const bob = await joinRoomClient(t, origin, 'Bob');
  t.after(() => {
    alice.ws.close();
    bob.ws.close();
  });

  // 1. Over-limit 13-line chat returns chat_error too_many_lines
  const thirteenLines = Array.from({ length: 13 }, (_, idx) => `row ${idx + 1}`).join('\n');
  alice.send({ type: 'chat', text: thirteenLines });
  const lineErr = await alice.nextPacket('chat_error');
  assert.equal(lineErr.code, 'too_many_lines');
  assert.equal(lineErr.maxLines, 12);
  assert.equal(lineErr.lineCount, 13);
  assert.equal(lineErr.excessLines, 1);
  await bob.expectNone('chat', 100);

  // 2. Tab-expanded > 1,000-char chat returns chat_error text_too_long
  const tabbed = `x${'\t'.repeat(60)}${'a'.repeat(889)}`;
  alice.send({ type: 'chat', text: tabbed });
  const lenErr = await alice.nextPacket('chat_error');
  assert.equal(lenErr.code, 'text_too_long');
  assert.equal(lenErr.maxLength, 1000);
  assert.equal(lenErr.charCount, 1010);
  assert.equal(lenErr.excessChars, 10);
  await bob.expectNone('chat', 100);

  // 3. Staged image with over-limit caption returns chat_error and preserves unattached asset for retry
  const uploadRes = await fetch(`${origin}/api/rooms/main/chat-assets`, {
    method: 'POST',
    headers: {
      Origin: origin,
      'X-Coco-Session-Token': alice.welcome.resumeToken,
    },
    body: buildChatAssetFormData({
      data: VALID_PNG_BYTES.toString('base64'),
      mimeType: 'image/png',
      alt: 'diagram.png',
    }),
  });
  assert.equal(uploadRes.status, 201);
  const { attachment } = await uploadRes.json();

  alice.send({
    type: 'chat',
    text: thirteenLines,
    attachment: { assetId: attachment.assetId, alt: 'diagram.png' },
  });
  const captionErr = await alice.nextPacket('chat_error');
  assert.equal(captionErr.code, 'too_many_lines');
  assert.equal(captionErr.excessLines, 1);
  await bob.expectNone('chat', 100);

  // Trimmed retry with the same assetId succeeds
  alice.send({
    type: 'chat',
    text: 'Trimmed caption',
    attachment: { assetId: attachment.assetId, alt: 'diagram.png' },
  });
  const sentWithImg = await alice.nextPacket(
    (p) => p.type === 'chat' && p.attachment?.assetId === attachment.assetId,
  );
  assert.equal(sentWithImg.text, 'Trimmed caption');
  await bob.nextPacket((p) => p.type === 'chat' && p.attachment?.assetId === attachment.assetId);

  // 4. Over-limit chat_edit returns chat_error with messageId and preserves original text
  await delay(450);
  alice.send({ type: 'chat', text: 'Original editable line' });
  const editableMsg = await alice.nextPacket(
    (p) => p.type === 'chat' && p.text === 'Original editable line',
  );
  await bob.nextPacket((p) => p.type === 'chat' && p.messageId === editableMsg.messageId);

  alice.send({ type: 'chat_edit', messageId: editableMsg.messageId, text: thirteenLines });
  const editLineErr = await alice.nextPacket('chat_error');
  assert.equal(editLineErr.code, 'too_many_lines');
  assert.equal(editLineErr.messageId, editableMsg.messageId);
  assert.equal(editLineErr.excessLines, 1);
  await bob.expectNone('chat_edit', 100);

  alice.send({ type: 'chat_edit', messageId: editableMsg.messageId, text: tabbed });
  const editLenErr = await alice.nextPacket('chat_error');
  assert.equal(editLenErr.code, 'text_too_long');
  assert.equal(editLenErr.messageId, editableMsg.messageId);
  assert.equal(editLenErr.excessChars, 10);
  await bob.expectNone('chat_edit', 100);
});

test('inline edit blocks over-limit drafts locally, preserves draft + dataset.editing, and re-translates on locale change', () => {
  const prevLocale = getLocale();
  setLocale('en');
  try {
    const doc = createChatFakeDom();
    const chatLog = doc.createElement('ol');
    const line = doc.createElement('li');
    chatLog.append(line);
    const edits = [];
    const ctx = {
      doc,
      t: realT,
      formatChatTime: () => '14:22',
      selfId: 'self-1',
      selfName: 'Alex',
      others: new Map(),
      now: 10_000,
      onEdit: (messageId, nextText) => {
        edits.push({ messageId, nextText });
        return true;
      },
    };

    populateChatLine(
      line,
      {
        messageId: 'msg-edit-val-1',
        id: 'self-1',
        name: 'Alex',
        color: '#ffd166',
        text: 'Short message',
        timestamp: 5_000,
        scope: 'room',
      },
      ctx,
    );

    line.querySelectorAll('.chat-edit-btn')[0].listeners.click({ stopPropagation() {} });
    const editInput = line.querySelectorAll('.chat-edit-input')[0];
    const editError = line.querySelectorAll('.chat-edit-error')[0];
    const editForm = line.querySelectorAll('.chat-edit-form')[0];

    // 13-line edit blocks locally
    const thirteenLines = Array.from({ length: 13 }, (_, idx) => `L${idx + 1}`).join('\n');
    editInput.value = thirteenLines;
    editForm.listeners.submit({ preventDefault() {}, stopPropagation() {} });
    assert.equal(edits.length, 0);
    assert.equal(line.dataset.editing, 'true');
    assert.equal(editInput.value, thirteenLines);
    assert.equal(editError.hidden, false);
    assert.equal(editInput.getAttribute('aria-invalid'), 'true');
    assert.equal(editInput.getAttribute('aria-describedby'), editError.id);
    assert.equal(editError.textContent, realT('chat.tooManyLinesSingle', { max: 12 }));

    // Locale switch re-translates parameterized .chat-edit-error
    setLocale('ko');
    refreshChatLogLocale(chatLog, { t: realT, formatChatTime: () => '14:22' });
    assert.equal(editError.textContent, realT('chat.tooManyLinesSingle', { max: 12 }));
    setLocale('en');

    // 950-char tabbed edit expanding past 1,000 chars blocks locally
    const tabbed = `x${'\t'.repeat(60)}${'a'.repeat(889)}`;
    editInput.value = tabbed;
    editForm.listeners.submit({ preventDefault() {}, stopPropagation() {} });
    assert.equal(edits.length, 0);
    assert.equal(editInput.value, tabbed);
    assert.equal(editError.hidden, false);
    assert.equal(editError.textContent, realT('chat.textTooLong', { max: 1000, excess: 10 }));

    // Valid edit calls onEdit with normalized text and keeps dataset.editing until server confirmation
    editInput.value = 'Valid\r\n\tindented';
    editForm.listeners.submit({ preventDefault() {}, stopPropagation() {} });
    assert.deepEqual(edits, [{ messageId: 'msg-edit-val-1', nextText: 'Valid\n  indented' }]);
    assert.equal(editError.hidden, true);
    assert.equal(line.dataset.editing, 'true');
  } finally {
    setLocale(prevLocale);
  }
});

test('.chat-code-copy enforces minimum desktop target height and coarse-pointer touch height', () => {
  const css = fs.readFileSync(new URL('../src/chat-rich-ui.css', import.meta.url), 'utf8');
  const baseCss = css.replace(/@media\s+[^{]+\{[\s\S]*?\n\}/g, '');
  const copyRule = baseCss.match(/(?:^|\n)\.chat-code-copy\s*\{([^}]+)\}/);
  assert.ok(copyRule, 'expected base .chat-code-copy rule in src/chat-rich-ui.css');
  assert.match(copyRule[1], /min-height:\s*var\(--target-min\)\s*;/);
  assert.match(copyRule[1], /min-width:\s*var\(--target-min\)\s*;/);

  const coarseMatch = css.match(/@media\s*\(pointer:\s*coarse\)\s*\{([\s\S]*?)\n\}/);
  assert.ok(coarseMatch, 'expected @media (pointer: coarse) block in src/chat-rich-ui.css');
  const coarseCopyRule = coarseMatch[1].match(/\.chat-code-copy\s*\{([^}]+)\}/);
  assert.ok(coarseCopyRule, 'expected .chat-code-copy rule under @media (pointer: coarse)');
  assert.match(coarseCopyRule[1], /min-height:\s*var\(--touch-min\)\s*;/);
  assert.match(coarseCopyRule[1], /min-width:\s*var\(--touch-min\)\s*;/);
});
