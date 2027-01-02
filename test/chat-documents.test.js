import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  CHAT_IMAGE_MAX_BYTES,
  formatContentDispositionAttachment,
  getChatAttachmentBadgeLabel,
  getChatAttachmentKind,
  isAllowedChatImageMime,
  resolveChatAttachmentMime,
  sanitizeChatAttachmentFilename,
} from '../shared/chat-attachments.js';
import { createChatImageController } from '../src/chat-images.js';
import { MESSAGES_EN_HUD } from '../src/i18n-en-hud.js';
import { MESSAGES_KO_HUD } from '../src/i18n-ko-hud.js';
import { VALID_PNG_BYTES } from './helpers/image-fixtures.js';
import { buildChatAssetFormData } from './helpers/multipart-fixtures.js';
import { joinRoomClient, startRoomServer } from './helpers/room-ws-harness.js';

const VALID_PDF_BYTES = Buffer.from('%PDF-1.7\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF\n');
const VALID_ZIP_BYTES = Buffer.from([
  0x50, 0x4b, 0x03, 0x04, 0x14, 0x00, 0x00, 0x00, 0x08, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
  0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
]);
const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const PPTX_MIME = 'application/vnd.openxmlformats-officedocument.presentationml.presentation';

async function uploadAsset(origin, roomId, sessionToken, body, extraHeaders = {}) {
  return fetch(`${origin}/api/rooms/${encodeURIComponent(roomId)}/chat-assets`, {
    method: 'POST',
    headers: {
      Origin: origin,
      ...(sessionToken ? { 'X-Coco-Session-Token': sessionToken } : {}),
      ...extraHeaders,
    },
    body: buildChatAssetFormData(body),
  });
}

test('shared chat-attachments contract validates document MIMEs, filenames, and Content-Disposition', () => {
  // Image allowlist remains strictly PNG/JPEG/WebP
  assert.equal(isAllowedChatImageMime('application/pdf'), false);
  for (const [mime, expected] of [
    ['application/pdf', 'application/pdf'],
    ['text/plain; charset=utf-8', 'text/plain'],
    ['text/markdown', 'text/markdown'],
    ['text/csv', 'text/csv'],
    ['application/json', 'application/json'],
    [DOCX_MIME, DOCX_MIME],
    [XLSX_MIME, XLSX_MIME],
    [PPTX_MIME, PPTX_MIME],
  ]) {
    assert.equal(resolveChatAttachmentMime(mime), expected);
    assert.equal(getChatAttachmentKind(mime), 'file');
  }

  // Disallowed active/executable formats
  for (const blocked of [
    'text/html',
    'image/svg+xml',
    'application/javascript',
    'text/javascript',
    'application/x-msdownload',
    'application/octet-stream',
  ]) {
    assert.equal(resolveChatAttachmentMime(blocked), '', `expected ${blocked} to be blocked`);
    assert.equal(getChatAttachmentKind(blocked), null, `expected ${blocked} to have no kind`);
  }

  assert.equal(getChatAttachmentKind('image/png'), 'image');
  assert.equal(getChatAttachmentKind('application/pdf'), 'file');
  assert.equal(getChatAttachmentKind('text/html'), null);

  // Extension fallback only for empty/octet-stream MIME and safe extensions
  assert.equal(resolveChatAttachmentMime('', 'notes.md'), 'text/markdown');
  assert.equal(resolveChatAttachmentMime('application/octet-stream', 'metrics.csv'), 'text/csv');
  assert.equal(resolveChatAttachmentMime('text/x-markdown', 'readme.md'), 'text/markdown');
  assert.equal(resolveChatAttachmentMime('', 'evil.html'), '');
  assert.equal(resolveChatAttachmentMime('', 'evil.svg'), '');
  assert.equal(resolveChatAttachmentMime('', 'run.exe'), '');
  assert.equal(resolveChatAttachmentMime('text/html', 'notes.txt'), '');

  assert.equal(getChatAttachmentBadgeLabel('application/pdf'), 'PDF');
  assert.equal(getChatAttachmentBadgeLabel('text/csv'), 'CSV');
  assert.equal(getChatAttachmentBadgeLabel(DOCX_MIME), 'DOCX');
  assert.equal(getChatAttachmentBadgeLabel(XLSX_MIME), 'XLSX');
  assert.equal(getChatAttachmentBadgeLabel(PPTX_MIME), 'PPTX');

  // Filename sanitization strips paths, control chars, quotes, and preserves extension on truncation
  assert.equal(
    sanitizeChatAttachmentFilename('../../secret/agenda "Q4";\r\n.pdf', 'application/pdf'),
    'agenda _Q4__.pdf',
  );
  assert.equal(sanitizeChatAttachmentFilename('', 'application/pdf'), 'attachment.pdf');
  assert.equal(sanitizeChatAttachmentFilename('...', 'text/csv'), 'attachment.csv');
  const longName = `${'a'.repeat(150)}.xlsx`;
  const truncated = sanitizeChatAttachmentFilename(longName, XLSX_MIME);
  assert.equal(truncated.length, 120);
  assert.equal(truncated.endsWith('.xlsx'), true);

  // Content-Disposition header formatting with Unicode RFC 5987 encoding
  const disposition = formatContentDispositionAttachment('회의록 2026.pdf', 'application/pdf');
  assert.match(disposition, /^attachment; filename="[^"]+"; filename\*=UTF-8''/);
  assert.ok(disposition.includes(encodeURIComponent('회의록 2026.pdf')));
});

test('POST /api/rooms/:roomId/chat-assets accepts safe documents (201) and rejects spoofed, disallowed, and oversized files (415/413)', async (t) => {
  const { origin } = await startRoomServer(t, {
    maxConnectionsPerIp: 10,
    deckUploadIpRateBurst: 30,
  });

  // Batch 1: valid PDF, TXT, MD
  const peer1 = await joinRoomClient(t, origin, 'Alice');
  const pdfRes = await uploadAsset(origin, 'main', peer1.welcome.resumeToken, {
    data: VALID_PDF_BYTES.toString('base64'),
    mimeType: 'application/pdf',
    filename: '../Q4-Meeting-Agenda.pdf',
  });
  assert.equal(pdfRes.status, 201);
  const pdfBody = await pdfRes.json();
  assert.equal(pdfBody.attachment.kind, 'file');
  assert.equal(pdfBody.attachment.mimeType, 'application/pdf');
  assert.equal(pdfBody.attachment.filename, 'Q4-Meeting-Agenda.pdf');
  assert.equal(pdfBody.attachment.bytes, VALID_PDF_BYTES.length);
  assert.equal(pdfBody.attachment.width, undefined);

  const txtRes = await uploadAsset(origin, 'main', peer1.welcome.resumeToken, {
    data: Buffer.from('Hello meeting notes\nLine 2\n', 'utf8').toString('base64'),
    mimeType: 'text/plain',
    filename: 'notes.txt',
  });
  assert.equal(txtRes.status, 201);

  const mdRes = await uploadAsset(origin, 'main', peer1.welcome.resumeToken, {
    data: Buffer.from('# Agenda\n- Item 1\n', 'utf8').toString('base64'),
    mimeType: 'text/markdown',
    filename: 'agenda.md',
  });
  assert.equal(mdRes.status, 201);
  await peer1.close();

  // Batch 2: valid CSV, JSON, DOCX
  const peer2 = await joinRoomClient(t, origin, 'Bob');
  const csvRes = await uploadAsset(origin, 'main', peer2.welcome.resumeToken, {
    data: Buffer.from('name,score\nElena,98\n', 'utf8').toString('base64'),
    mimeType: 'text/csv',
    filename: 'sprint-metrics.csv',
  });
  assert.equal(csvRes.status, 201);

  const jsonRes = await uploadAsset(origin, 'main', peer2.welcome.resumeToken, {
    data: Buffer.from(JSON.stringify({ ok: true, items: [1, 2] }), 'utf8').toString('base64'),
    mimeType: 'application/json',
    filename: 'export.json',
  });
  assert.equal(jsonRes.status, 201);

  const docxRes = await uploadAsset(origin, 'main', peer2.welcome.resumeToken, {
    data: VALID_ZIP_BYTES.toString('base64'),
    mimeType: DOCX_MIME,
    filename: 'brief.docx',
  });
  assert.equal(docxRes.status, 201);
  await peer2.close();

  // Batch 3: valid XLSX, PPTX
  const peer3 = await joinRoomClient(t, origin, 'Carla');
  const xlsxRes = await uploadAsset(origin, 'main', peer3.welcome.resumeToken, {
    data: VALID_ZIP_BYTES.toString('base64'),
    mimeType: XLSX_MIME,
    filename: 'budget.xlsx',
  });
  assert.equal(xlsxRes.status, 201);

  const pptxRes = await uploadAsset(origin, 'main', peer3.welcome.resumeToken, {
    data: VALID_ZIP_BYTES.toString('base64'),
    mimeType: PPTX_MIME,
    filename: 'deck.pptx',
  });
  assert.equal(pptxRes.status, 201);
  await peer3.close();

  // Batch 4: disallowed MIME types -> 415
  const peer4 = await joinRoomClient(t, origin, 'Diego');
  const htmlRes = await uploadAsset(origin, 'main', peer4.welcome.resumeToken, {
    data: Buffer.from('<!doctype html><script>alert(1)</script>').toString('base64'),
    mimeType: 'text/html',
    filename: 'evil.html',
  });
  assert.equal(htmlRes.status, 415);
  assert.equal((await htmlRes.json()).error, 'unsupported_media_type');

  const svgRes = await uploadAsset(origin, 'main', peer4.welcome.resumeToken, {
    data: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>').toString('base64'),
    mimeType: 'image/svg+xml',
    filename: 'evil.svg',
  });
  assert.equal(svgRes.status, 415);

  const jsRes = await uploadAsset(origin, 'main', peer4.welcome.resumeToken, {
    data: Buffer.from('alert(1)').toString('base64'),
    mimeType: 'application/javascript',
    filename: 'evil.js',
  });
  assert.equal(jsRes.status, 415);
  await peer4.close();

  // Batch 5: spoofed magic bytes -> 415; NUL bytes in text -> 422 invalid_utf8_encoding
  const peer5 = await joinRoomClient(t, origin, 'Elena');
  const spoofedPdfRes = await uploadAsset(origin, 'main', peer5.welcome.resumeToken, {
    data: Buffer.from('<html>not a pdf</html>').toString('base64'),
    mimeType: 'application/pdf',
    filename: 'fake.pdf',
  });
  assert.equal(spoofedPdfRes.status, 415);

  const spoofedDocxRes = await uploadAsset(origin, 'main', peer5.welcome.resumeToken, {
    data: Buffer.from('not a zip archive').toString('base64'),
    mimeType: DOCX_MIME,
    filename: 'fake.docx',
  });
  assert.equal(spoofedDocxRes.status, 415);

  const nulTextRes = await uploadAsset(origin, 'main', peer5.welcome.resumeToken, {
    data: Buffer.from([0x61, 0x62, 0x00, 0x63]).toString('base64'),
    mimeType: 'text/plain',
    filename: 'binary.txt',
  });
  assert.equal(nulTextRes.status, 422);
  assert.equal((await nulTextRes.json()).error, 'invalid_utf8_encoding');
  await peer5.close();

  // Batch 6: invalid UTF-8 -> 422 invalid_utf8_encoding, invalid JSON -> 422 invalid_json_syntax, oversized PDF -> 413
  const peer6 = await joinRoomClient(t, origin, 'Mateo');
  const badUtf8Res = await uploadAsset(origin, 'main', peer6.welcome.resumeToken, {
    data: Buffer.from([0xff, 0xfe, 0x80, 0x81]).toString('base64'),
    mimeType: 'text/markdown',
    filename: 'bad.md',
  });
  assert.equal(badUtf8Res.status, 422);
  assert.equal((await badUtf8Res.json()).error, 'invalid_utf8_encoding');

  const badJsonRes = await uploadAsset(origin, 'main', peer6.welcome.resumeToken, {
    data: Buffer.from('{not valid json').toString('base64'),
    mimeType: 'application/json',
    filename: 'bad.json',
  });
  assert.equal(badJsonRes.status, 422);
  assert.equal((await badJsonRes.json()).error, 'invalid_json_syntax');

  const oversizedPdf = Buffer.concat([VALID_PDF_BYTES, Buffer.alloc(CHAT_IMAGE_MAX_BYTES + 1024)]);
  const tooLargeRes = await uploadAsset(origin, 'main', peer6.welcome.resumeToken, {
    data: oversizedPdf.toString('base64'),
    mimeType: 'application/pdf',
    filename: 'huge.pdf',
  });
  assert.equal(tooLargeRes.status, 413);
  assert.equal((await tooLargeRes.json()).error, 'image_too_large');
  await peer6.close();

  // Batch 7: CP949-encoded CSV (invalid UTF-8) and invalid UTF-8 JSON -> 422 invalid_utf8_encoding
  const peer7 = await joinRoomClient(t, origin, 'Nora');
  const cp949CsvRes = await uploadAsset(origin, 'main', peer7.welcome.resumeToken, {
    // CP949-encoded Korean header ("이름,점수") which is invalid UTF-8
    data: Buffer.from([0xc0, 0xcc, 0xb8, 0xa7, 0x2c, 0xc1, 0xa1, 0xbc, 0xf6]).toString('base64'),
    mimeType: 'text/csv',
    filename: 'budget-cp949.csv',
  });
  assert.equal(cp949CsvRes.status, 422);
  assert.equal((await cp949CsvRes.json()).error, 'invalid_utf8_encoding');

  const badUtf8JsonRes = await uploadAsset(origin, 'main', peer7.welcome.resumeToken, {
    data: Buffer.from([0x7b, 0xff, 0xfe, 0x7d]).toString('base64'),
    mimeType: 'application/json',
    filename: 'bad-utf8.json',
  });
  assert.equal(badUtf8JsonRes.status, 422);
  assert.equal((await badUtf8JsonRes.json()).error, 'invalid_utf8_encoding');
  await peer7.close();
});

test('document downloads include Content-Disposition: attachment, enforce DM/Nearby audience 403, and purge on chat_delete', async (t) => {
  const { server, origin } = await startRoomServer(t);
  const alice = await joinRoomClient(t, origin, 'Alice');
  const bob = await joinRoomClient(t, origin, 'Bob');
  const charlie = await joinRoomClient(t, origin, 'Charlie');

  // 1. Room chat PDF with Content-Disposition: attachment + nosniff
  const pdfUpload = await uploadAsset(origin, 'main', alice.welcome.resumeToken, {
    data: VALID_PDF_BYTES.toString('base64'),
    mimeType: 'application/pdf',
    filename: 'Q4-Meeting-Agenda.pdf',
  });
  assert.equal(pdfUpload.status, 201);
  const { attachment: pdfAtt } = await pdfUpload.json();

  alice.send({
    type: 'chat',
    text: '',
    scope: 'room',
    attachment: { assetId: pdfAtt.assetId },
  });
  const roomMsg = await bob.nextPacket(
    (m) => m.type === 'chat' && m.attachment?.assetId === pdfAtt.assetId,
  );
  assert.equal(roomMsg.attachment.kind, 'file');
  assert.equal(roomMsg.attachment.filename, 'Q4-Meeting-Agenda.pdf');
  assert.equal(roomMsg.attachment.bytes, VALID_PDF_BYTES.length);

  const dlRes = await fetch(`${origin}${pdfAtt.url}`, {
    headers: { 'X-Coco-Session-Token': bob.welcome.resumeToken },
  });
  assert.equal(dlRes.status, 200);
  assert.equal(dlRes.headers.get('content-type'), 'application/pdf');
  assert.equal(dlRes.headers.get('x-content-type-options'), 'nosniff');
  assert.match(
    dlRes.headers.get('content-disposition') ?? '',
    /^attachment; filename="Q4-Meeting-Agenda\.pdf"/,
  );
  assert.deepEqual(Buffer.from(await dlRes.arrayBuffer()), VALID_PDF_BYTES);

  // 2. Image download does NOT force Content-Disposition: attachment
  const imgUpload = await uploadAsset(origin, 'main', alice.welcome.resumeToken, {
    data: VALID_PNG_BYTES.toString('base64'),
    mimeType: 'image/png',
    filename: 'plaza.png',
  });
  assert.equal(imgUpload.status, 201);
  const { attachment: imgAtt } = await imgUpload.json();
  const imgGet = await fetch(`${origin}${imgAtt.url}`, {
    headers: { 'X-Coco-Session-Token': alice.welcome.resumeToken },
  });
  assert.equal(imgGet.status, 200);
  assert.equal(imgGet.headers.get('content-disposition'), null);

  // 3. DM document enforces audienceIds -> 403 for non-audience Charlie
  const dmUpload = await uploadAsset(origin, 'main', bob.welcome.resumeToken, {
    data: Buffer.from('k,v\n1,2\n', 'utf8').toString('base64'),
    mimeType: 'text/csv',
    filename: 'private.csv',
  });
  assert.equal(dmUpload.status, 201);
  const { attachment: dmAtt } = await dmUpload.json();
  bob.send({
    type: 'chat',
    text: 'Private CSV',
    to: alice.welcome.self.id,
    attachment: { assetId: dmAtt.assetId },
  });
  await alice.nextPacket(
    (m) => m.type === 'chat' && m.dm && m.attachment?.assetId === dmAtt.assetId,
  );

  const dmAllowed = await fetch(`${origin}${dmAtt.url}`, {
    headers: { 'X-Coco-Session-Token': alice.welcome.resumeToken },
  });
  assert.equal(dmAllowed.status, 200);
  assert.match(
    dmAllowed.headers.get('content-disposition') ?? '',
    /^attachment; filename="private\.csv"/,
  );

  const dmForbidden = await fetch(`${origin}${dmAtt.url}`, {
    headers: { 'X-Coco-Session-Token': charlie.welcome.resumeToken },
  });
  assert.equal(dmForbidden.status, 403);
  assert.equal((await dmForbidden.json()).error, 'forbidden');

  // 4. Nearby document enforces audienceIds -> 403 for out-of-range Charlie
  // Teleport Charlie far away so Charlie is excluded from Bob's nearby audience.
  charlie.send({ type: 'teleport', targetType: 'spot', spotId: 'meeting-mirador' });
  await charlie.nextPacket((m) => m.type === 'teleport');
  await new Promise((r) => setTimeout(r, 450));
  const nearbyUpload = await uploadAsset(origin, 'main', bob.welcome.resumeToken, {
    data: Buffer.from('# Huddle notes\n', 'utf8').toString('base64'),
    mimeType: 'text/markdown',
    filename: 'huddle.md',
  });
  assert.equal(nearbyUpload.status, 201);
  const { attachment: nearbyAtt } = await nearbyUpload.json();
  bob.send({
    type: 'chat',
    text: 'Nearby notes',
    scope: 'nearby',
    attachment: { assetId: nearbyAtt.assetId },
  });
  await bob.nextPacket((m) => m.type === 'chat' && m.attachment?.assetId === nearbyAtt.assetId);

  const nearbyForbidden = await fetch(`${origin}${nearbyAtt.url}`, {
    headers: { 'X-Coco-Session-Token': charlie.welcome.resumeToken },
  });
  assert.equal(nearbyForbidden.status, 403);

  // 5. Deleting the room PDF message purges the asset (404) and reduces room memory
  const memBeforeDelete = server.getChatAssetMemoryBytes();
  alice.send({ type: 'chat_delete', messageId: roomMsg.messageId });
  await bob.nextPacket((m) => m.type === 'chat_delete' && m.messageId === roomMsg.messageId);
  assert.equal(server.getChatAssetMemoryBytes(), memBeforeDelete - VALID_PDF_BYTES.length);
  const afterDelete = await fetch(`${origin}${pdfAtt.url}`, {
    headers: { 'X-Coco-Session-Token': bob.welcome.resumeToken },
  });
  assert.equal(afterDelete.status, 404);
});

test('chat-images controller stages non-image files without broken thumbnails, renders download cards, and downloads with session token', async () => {
  const byId = new Map();
  let doc = null;
  const makeEl = (tag, id = '') => {
    const attrs = new Map();
    const listeners = new Map();
    let isDisabled = false;
    const el = {
      tagName: tag.toUpperCase(),
      id,
      className: '',
      hidden: false,
      get disabled() {
        return isDisabled;
      },
      set disabled(val) {
        isDisabled = Boolean(val);
        if (isDisabled && doc && doc.activeElement === el) {
          doc.activeElement = doc.body;
        }
      },
      focus() {
        if (!isDisabled && doc) {
          doc.activeElement = el;
        }
      },
      value: '',
      textContent: '',
      title: '',
      dataset: {},
      style: {},
      children: [],
      append(...nodes) {
        for (const n of nodes) {
          this.children.push(n);
          n.parentElement = this;
        }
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
        if (k === 'src') delete this.src;
      },
      addEventListener(type, fn) {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type).add(fn);
      },
      dispatch(type, event = {}) {
        for (const fn of listeners.get(type) ?? []) fn({ type, target: this, ...event });
      },
      querySelectorAll(cls) {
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
  makeEl('ol', 'chat-log');
  makeEl('form', 'chat-form');
  makeEl('textarea', 'chat-input');
  makeEl('input', 'chat-image-input');
  makeEl('button', 'chat-attach-btn');
  const stagedEl = makeEl('div', 'chat-staged-attachment');
  stagedEl.hidden = true;
  const stagedThumb = makeEl('img', 'chat-staged-thumb');
  const stagedFileIcon = makeEl('span', 'chat-staged-file-icon');
  stagedFileIcon.hidden = true;
  const stagedMeta = makeEl('span', 'chat-staged-meta');
  makeEl('button', 'chat-staged-remove');
  const stagedAltRow = makeEl('div', 'chat-staged-alt-row');
  makeEl('input', 'chat-staged-alt');
  const body = makeEl('body');
  const createdLinks = [];
  doc = {
    body,
    activeElement: body,
    getElementById: (id) => byId.get(id) ?? null,
    createElement: (tag) => {
      const el = makeEl(tag);
      if (tag === 'a') {
        el.clicked = false;
        el.click = () => {
          el.clicked = true;
        };
        createdLinks.push(el);
      }
      return el;
    },
    createElementNS: (_ns, tag) => makeEl(tag),
  };

  const origCreateObjUrl = URL.createObjectURL;
  const origRevokeObjUrl = URL.revokeObjectURL;
  let createObjectUrlCalls = 0;
  URL.createObjectURL = () => {
    createObjectUrlCalls += 1;
    return `blob:doc-${createObjectUrlCalls}`;
  };
  URL.revokeObjectURL = () => {};

  const statusMessages = [];
  const fetchCalls = [];
  let sessionToken = 'tok-doc';
  const pendingDownloadResolvers = [];
  let nextDownloadResult = () => ({
    ok: true,
    async blob() {
      return new Blob(['%PDF-1.7\n'], { type: 'application/pdf' });
    },
  });
  let deferDownloadFetch = false;
  try {
    const controller = createChatImageController({
      hud,
      getActiveRoomId: () => 'main',
      getSessionToken: () => sessionToken,
      showChatStatus: (msg) => statusMessages.push(msg),
      clearChatStatus: () => {},
      t: (key, params = {}) => {
        if (key === 'chat.fileDownload') return 'Download';
        if (key === 'chat.fileDownloading') return 'Downloading…';
        if (key === 'chat.fileDownloadAria') return `Download ${params.name} (${params.size})`;
        if (key === 'chat.fileCardAria') return `File attachment ${params.name} (${params.size})`;
        return key;
      },
      formatChatTime: () => '6:44 PM',
      doc,
      wireFocusTrap: null,
      IntersectionObserverCtor: null,
      fetchFn: async (url, opts) => {
        fetchCalls.push({ url, opts });
        if (opts?.method === 'POST') {
          const formData = opts.body;
          assert.ok(formData instanceof FormData);
          return {
            ok: true,
            async json() {
              return {
                attachment: {
                  assetId: 'csv-1',
                  url: '/api/rooms/main/chat-assets/csv-1',
                  mimeType: formData.get('mimeType'),
                  kind: 'file',
                  filename: formData.get('filename'),
                  bytes: 42,
                  alt: '',
                },
              };
            },
          };
        }
        if (deferDownloadFetch) {
          return new Promise((resolve) => {
            pendingDownloadResolvers.push(() => resolve(nextDownloadResult()));
          });
        }
        return nextDownloadResult();
      },
    });

    // Reject disallowed HTML file
    assert.equal(controller.stageFile({ name: 'evil.html', type: 'text/html', size: 120 }), false);
    assert.equal(statusMessages.at(-1), 'chat.imageUnsupportedType');

    // Reject oversized file > 2 MiB
    assert.equal(
      controller.stageFile({
        name: 'huge.pdf',
        type: 'application/pdf',
        size: CHAT_IMAGE_MAX_BYTES + 1,
      }),
      false,
    );
    assert.equal(statusMessages.at(-1), 'chat.imageTooLarge');

    // Stage valid CSV file (even with empty browser MIME type)
    const csvFile = new File([Buffer.alloc(42 * 1024, 0x61)], 'sprint-metrics.csv', { type: '' });
    assert.equal(controller.stageFile(csvFile), true);
    assert.equal(stagedEl.hidden, false);
    assert.equal(stagedEl.dataset.kind, 'file');
    assert.equal(stagedThumb.hidden, true);
    assert.equal(stagedThumb.src, undefined);
    assert.equal(stagedFileIcon.hidden, false);
    assert.equal(stagedFileIcon.dataset.badge, 'CSV');
    assert.equal(stagedAltRow.hidden, true);
    assert.equal(stagedMeta.textContent, 'sprint-metrics.csv (42 KB)');
    assert.equal(createObjectUrlCalls, 0);

    // Upload sends filename & resolved MIME via multipart FormData
    const uploaded = await controller.uploadStaged();
    assert.equal(uploaded.ok, true);
    const postForm = fetchCalls[0].opts.body;
    assert.ok(postForm instanceof FormData);
    assert.equal(postForm.get('mimeType'), 'text/csv');
    assert.equal(postForm.get('filename'), 'sprint-metrics.csv');
    assert.equal(postForm.get('width'), null);
    assert.equal(postForm.get('height'), null);
    assert.ok(postForm.get('file') instanceof Blob);

    // Render file card and trigger authenticated one-click download
    const li = makeEl('li');
    controller.renderAttachment(
      li,
      {
        name: 'Mateo',
        attachment: {
          assetId: 'pdf-1',
          url: '/api/rooms/main/chat-assets/pdf-1',
          mimeType: 'application/pdf',
          kind: 'file',
          filename: 'Q4-Meeting-Agenda.pdf',
          bytes: 248 * 1024,
        },
      },
      doc,
    );
    const cards = li.querySelectorAll('chat-file-card');
    assert.equal(cards.length, 1);
    assert.equal(li.querySelectorAll('chat-file-badge')[0].textContent, 'PDF');
    assert.equal(li.querySelectorAll('chat-file-name')[0].textContent, 'Q4-Meeting-Agenda.pdf');
    assert.equal(li.querySelectorAll('chat-file-size')[0].textContent, '248 KB');

    const dlBtn = li.querySelectorAll('chat-file-download')[0];
    const dlLabel = li.querySelectorAll('chat-file-download-label')[0];
    assert.equal(dlBtn.getAttribute('aria-label'), 'Download Q4-Meeting-Agenda.pdf (248 KB)');

    // Focus download button and verify aria-disabled + aria-busy preserve focus during fetch
    dlBtn.focus();
    assert.equal(doc.activeElement, dlBtn);
    deferDownloadFetch = true;
    dlBtn.dispatch('click');
    assert.equal(doc.activeElement, dlBtn, 'focus must stay on download button during fetch');
    assert.equal(dlBtn.disabled, false, 'native disabled must not be set during in-flight fetch');
    assert.equal(dlBtn.getAttribute('aria-disabled'), 'true');
    assert.equal(dlBtn.getAttribute('aria-busy'), 'true');
    assert.equal(dlBtn.dataset.downloading, 'true');
    assert.equal(dlLabel.textContent, 'Downloading…');
    assert.equal(fetchCalls.length, 2);

    // Duplicate click while fetch is in flight must be ignored
    dlBtn.dispatch('click');
    assert.equal(fetchCalls.length, 2, 'duplicate click during pending fetch must be ignored');
    assert.equal(doc.activeElement, dlBtn);

    // Complete successful fetch and verify ARIA attributes clear while focus stays on dlBtn
    pendingDownloadResolvers.shift()();
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(fetchCalls[1].url, '/api/rooms/main/chat-assets/pdf-1');
    assert.equal(fetchCalls[1].opts.headers['X-Coco-Session-Token'], 'tok-doc');
    assert.equal(createdLinks.length, 1);
    assert.equal(createdLinks[0].download, 'Q4-Meeting-Agenda.pdf');
    assert.equal(createdLinks[0].clicked, true);
    assert.equal(doc.activeElement, dlBtn, 'focus must stay on download button after success');
    assert.equal(dlBtn.disabled, false);
    assert.equal(dlBtn.getAttribute('aria-disabled'), null);
    assert.equal(dlBtn.getAttribute('aria-busy'), null);
    assert.equal(dlBtn.dataset.downloading, undefined);
    assert.equal(dlLabel.textContent, 'Download');

    // Failed fetch clears ARIA attributes, keeps focus on dlBtn, and allows retry
    nextDownloadResult = () => ({ ok: false, status: 500 });
    dlBtn.dispatch('click');
    assert.equal(doc.activeElement, dlBtn);
    assert.equal(dlBtn.getAttribute('aria-disabled'), 'true');
    assert.equal(dlBtn.getAttribute('aria-busy'), 'true');
    assert.equal(dlBtn.dataset.downloading, 'true');
    assert.equal(fetchCalls.length, 3);
    dlBtn.dispatch('click');
    assert.equal(fetchCalls.length, 3, 'duplicate click during failing fetch must be ignored');
    pendingDownloadResolvers.shift()();
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(doc.activeElement, dlBtn, 'focus must stay on download button after error');
    assert.equal(dlBtn.disabled, false);
    assert.equal(dlBtn.getAttribute('aria-disabled'), null);
    assert.equal(dlBtn.getAttribute('aria-busy'), null);
    assert.equal(dlBtn.dataset.downloading, undefined);
    assert.equal(dlLabel.textContent, 'Download');

    // Missing session token leaves dlBtn focused and ready for retry
    sessionToken = '';
    dlBtn.dispatch('click');
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(fetchCalls.length, 3);
    assert.equal(doc.activeElement, dlBtn);
    assert.equal(dlBtn.disabled, false);
    assert.equal(dlBtn.getAttribute('aria-disabled'), null);
    assert.equal(dlBtn.getAttribute('aria-busy'), null);
    assert.equal(dlBtn.dataset.downloading, undefined);

    // Retry after error and restored token succeeds with focus preserved
    sessionToken = 'tok-doc';
    deferDownloadFetch = false;
    nextDownloadResult = () => ({
      ok: true,
      async blob() {
        return new Blob(['%PDF-1.7\n'], { type: 'application/pdf' });
      },
    });
    dlBtn.dispatch('click');
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(fetchCalls.length, 4);
    assert.equal(createdLinks.length, 2);
    assert.equal(doc.activeElement, dlBtn);
    assert.equal(dlBtn.getAttribute('aria-disabled'), null);
    assert.equal(dlBtn.getAttribute('aria-busy'), null);
    assert.equal(dlBtn.dataset.downloading, undefined);

    // Regression: image attachment still renders thumbnail button, not file card
    const imgLi = makeEl('li');
    controller.renderAttachment(
      imgLi,
      {
        name: 'Elena',
        attachment: {
          assetId: 'img-1',
          url: '/api/rooms/main/chat-assets/img-1',
          mimeType: 'image/png',
          kind: 'image',
          filename: 'plaza.png',
          bytes: 1200,
        },
      },
      doc,
    );
    assert.equal(imgLi.querySelectorAll('chat-attachment-btn').length, 1);
    assert.equal(imgLi.querySelectorAll('chat-file-card').length, 0);
  } finally {
    URL.createObjectURL = origCreateObjUrl;
    URL.revokeObjectURL = origRevokeObjUrl;
  }

  // Verify EN and KO i18n parity for new document keys
  for (const key of [
    'chat.stagedFileAnnounce',
    'chat.fileAltFallback',
    'chat.fileInvalidUtf8',
    'chat.fileInvalidJson',
    'chat.fileCardAria',
    'chat.fileDownload',
    'chat.fileDownloading',
    'chat.fileDownloadAria',
    'chat.fileDownloadFailed',
    'chat.fileDownloadExpired',
    'chat.fileUnavailable',
    'chat.fileDownloadedAnnounce',
  ]) {
    assert.equal(typeof MESSAGES_EN_HUD[key], 'string', `missing EN key ${key}`);
    assert.equal(typeof MESSAGES_KO_HUD[key], 'string', `missing KO key ${key}`);
    assert.match(MESSAGES_KO_HUD[key], /[\uac00-\ud7a3]/, `KO key ${key} must contain Hangul`);
  }

  // Verify chat-images.css styles aria-disabled in-flight state without suppressing focus-visible
  const chatImagesCss = readFileSync(new URL('../src/chat-images.css', import.meta.url), 'utf8');
  assert.match(
    chatImagesCss,
    /\.chat-file-download:hover:not\(:disabled\):not\(\[aria-disabled="true"\]\),\s*\.chat-file-download:focus-visible/,
  );
  assert.match(
    chatImagesCss,
    /\.chat-file-download:disabled,\s*\.chat-file-download\[aria-disabled="true"\]\s*\{/,
  );
});
