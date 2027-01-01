import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import test from 'node:test';
import {
  extractMultipartBoundary,
  isMultipartFormData,
  parseMultipartRequest,
} from '../server/multipart.js';
import { CHAT_IMAGE_MAX_BYTES } from '../shared/chat-attachments.js';
import { MEETING_DECK_MAX_SLIDES, MEETING_DECK_MAX_TOTAL_BYTES } from '../shared/meeting.js';
import { spots } from '../shared/navigation.js';
import {
  buildMeetingDeckUploadRequest,
  prepareCustomSlideDeckUpload,
} from '../src/hud-meeting-runtime.js';
import { VALID_JPEG_BYTES, VALID_PNG_BYTES, VALID_WEBP_BYTES } from './helpers/image-fixtures.js';
import { joinRoomClient, startRoomServer, teleportToSpot } from './helpers/room-ws-harness.js';

const CONSEJO = spots.find((s) => s.id === 'meeting-consejo');

function createChunkedRequest(rawBuffer, headers, chunkSize) {
  let offset = 0;
  const stream = new Readable({
    read() {
      if (offset >= rawBuffer.length) {
        this.push(null);
        return;
      }
      const end = Math.min(rawBuffer.length, offset + chunkSize);
      this.push(rawBuffer.subarray(offset, end));
      offset = end;
    },
  });
  stream.headers = headers;
  return stream;
}

function buildRawMultipart(boundary, parts) {
  const chunks = [];
  for (const part of parts) {
    chunks.push(Buffer.from(`--${boundary}\r\n`, 'latin1'));
    const disposition =
      part.filename !== undefined
        ? `Content-Disposition: form-data; name="${part.name}"; filename="${part.filename}"\r\n`
        : `Content-Disposition: form-data; name="${part.name}"\r\n`;
    chunks.push(Buffer.from(disposition, 'utf8'));
    if (part.contentType) {
      chunks.push(Buffer.from(`Content-Type: ${part.contentType}\r\n`, 'utf8'));
    }
    chunks.push(Buffer.from('\r\n', 'latin1'));
    chunks.push(Buffer.isBuffer(part.body) ? part.body : Buffer.from(part.body, 'utf8'));
    chunks.push(Buffer.from('\r\n', 'latin1'));
  }
  chunks.push(Buffer.from(`--${boundary}--\r\n`, 'latin1'));
  return Buffer.concat(chunks);
}

test('multipart boundary extraction handles quoted, unquoted, and invalid Content-Type headers', () => {
  assert.equal(isMultipartFormData('multipart/form-data; boundary=abc123'), true);
  assert.equal(isMultipartFormData('MULTIPART/FORM-DATA; charset=utf-8; boundary="q-1"'), true);
  assert.equal(isMultipartFormData('application/json'), false);
  assert.equal(isMultipartFormData(''), false);

  assert.equal(
    extractMultipartBoundary('multipart/form-data; boundary=----WebKit123'),
    '----WebKit123',
  );
  assert.equal(
    extractMultipartBoundary('multipart/form-data; charset=utf-8; boundary="quoted-boundary"'),
    'quoted-boundary',
  );
  assert.equal(extractMultipartBoundary('multipart/form-data'), null);
  assert.equal(extractMultipartBoundary(`multipart/form-data; boundary=${'a'.repeat(71)}`), null);
});

test('parseMultipartRequest parses binary files and text fields across 1-byte and boundary-spanning chunks', async () => {
  const boundary = 'CocoTestBoundary98765';
  const binaryPayload = Buffer.concat([
    VALID_PNG_BYTES,
    Buffer.from('\r\n--CocoTestBoundary9876', 'latin1'), // near-boundary bytes inside payload
    Buffer.from([0x00, 0xff, 0x0d, 0x0a, 0x2d, 0x2d]),
  ]);
  const raw = buildRawMultipart(boundary, [
    { name: 'filename', body: 'photo.png' },
    { name: 'alt', body: 'Lantern plaza' },
    { name: 'file', filename: 'photo\\"1.png', contentType: 'image/png', body: binaryPayload },
  ]);

  for (const chunkSize of [1, 7, 31, raw.length]) {
    const req = createChunkedRequest(
      raw,
      {
        'content-type': `multipart/form-data; boundary="${boundary}"`,
        'content-length': String(raw.length),
      },
      chunkSize,
    );
    const parsed = await parseMultipartRequest(req, {
      maxFiles: 1,
      maxFileBytes: 64 * 1024,
      maxFields: 8,
      tooLargeError: 'image_too_large',
      invalidError: 'image_invalid',
    });
    assert.equal(parsed.ok, true, `chunkSize=${chunkSize} should succeed`);
    assert.equal(parsed.fields.filename, 'photo.png');
    assert.equal(parsed.fields.alt, 'Lantern plaza');
    assert.equal(parsed.files.length, 1);
    assert.equal(parsed.files[0].filename, 'photo"1.png');
    assert.equal(parsed.files[0].mimeType, 'image/png');
    assert.deepEqual(parsed.files[0].buffer, binaryPayload);
  }
});

test('parseMultipartRequest aborts immediately with 413 on file size, file count, field count, and field size limits, and 400 on truncated streams', async () => {
  const boundary = 'LimitBoundary';

  // Exceeding maxFiles (2 files when maxFiles=1) -> 413
  const twoFilesRaw = buildRawMultipart(boundary, [
    { name: 'file', filename: 'a.png', contentType: 'image/png', body: VALID_PNG_BYTES },
    { name: 'file', filename: 'b.png', contentType: 'image/png', body: VALID_PNG_BYTES },
  ]);
  const tooManyFiles = await parseMultipartRequest(
    createChunkedRequest(
      twoFilesRaw,
      { 'content-type': `multipart/form-data; boundary=${boundary}` },
      16,
    ),
    {
      maxFiles: 1,
      maxFileBytes: 64 * 1024,
      tooLargeError: 'image_too_large',
      invalidError: 'image_invalid',
    },
  );
  assert.deepEqual(tooManyFiles, { ok: false, status: 413, error: 'image_too_large' });

  // Exceeding maxTotalFileBytes without Content-Length (streaming check) -> 413
  const bigFileRaw = buildRawMultipart(boundary, [
    { name: 'file', filename: 'big.bin', contentType: 'image/png', body: Buffer.alloc(4096, 0x42) },
  ]);
  const tooLargeStream = await parseMultipartRequest(
    createChunkedRequest(
      bigFileRaw,
      { 'content-type': `multipart/form-data; boundary=${boundary}` },
      128,
    ),
    {
      maxFiles: 1,
      maxFileBytes: 1024,
      maxTotalFileBytes: 1024,
      tooLargeError: 'image_too_large',
      invalidError: 'image_invalid',
    },
  );
  assert.deepEqual(tooLargeStream, { ok: false, status: 413, error: 'image_too_large' });

  // Exceeding maxFields -> 413
  const tooManyFieldsRaw = buildRawMultipart(boundary, [
    { name: 'a', body: '1' },
    { name: 'b', body: '2' },
    { name: 'c', body: '3' },
  ]);
  const tooManyFields = await parseMultipartRequest(
    createChunkedRequest(
      tooManyFieldsRaw,
      { 'content-type': `multipart/form-data; boundary=${boundary}` },
      32,
    ),
    { maxFiles: 1, maxFields: 2, tooLargeError: 'deck_too_large', invalidError: 'deck_invalid' },
  );
  assert.deepEqual(tooManyFields, { ok: false, status: 413, error: 'deck_too_large' });

  // Exceeding maxFieldBytes -> 413
  const hugeFieldRaw = buildRawMultipart(boundary, [{ name: 'manifest', body: 'x'.repeat(2048) }]);
  const hugeField = await parseMultipartRequest(
    createChunkedRequest(
      hugeFieldRaw,
      { 'content-type': `multipart/form-data; boundary=${boundary}` },
      64,
    ),
    {
      maxFiles: 1,
      maxFieldBytes: 512,
      tooLargeError: 'deck_too_large',
      invalidError: 'deck_invalid',
    },
  );
  assert.deepEqual(hugeField, { ok: false, status: 413, error: 'deck_too_large' });

  // Truncated multipart stream missing closing --boundary-- -> 400
  const truncatedRaw = twoFilesRaw.subarray(0, twoFilesRaw.length - 10);
  const truncated = await parseMultipartRequest(
    createChunkedRequest(
      truncatedRaw,
      { 'content-type': `multipart/form-data; boundary=${boundary}` },
      32,
    ),
    {
      maxFiles: 2,
      maxFileBytes: 64 * 1024,
      tooLargeError: 'deck_too_large',
      invalidError: 'deck_invalid',
    },
  );
  assert.deepEqual(truncated, { ok: false, status: 400, error: 'deck_invalid' });
});

test('end-to-end multipart binary upload supports 20-slide 5 MiB deck, 2 MiB chat attachment, and enforces strict limits', async (t) => {
  const { server, origin } = await startRoomServer(t, {
    deckUploadIpRateBurst: 32,
  });
  const presenter = await joinRoomClient(t, origin, 'Presenter');
  await teleportToSpot(presenter, CONSEJO.id, { matchSpotId: true });

  // 1. Build a 20-slide deck via prepareCustomSlideDeckUpload + buildMeetingDeckUploadRequest (~5.00 MiB total)
  const slideSize = Math.floor(MEETING_DECK_MAX_TOTAL_BYTES / MEETING_DECK_MAX_SLIDES);
  const slideBuffers = Array.from({ length: MEETING_DECK_MAX_SLIDES }, (_, i) => {
    const buf = Buffer.alloc(slideSize, (i + 1) & 0xff);
    const header =
      i % 3 === 0 ? VALID_PNG_BYTES : i % 3 === 1 ? VALID_JPEG_BYTES : VALID_WEBP_BYTES;
    header.copy(buf, 0);
    return buf;
  });
  const slideFiles = slideBuffers.map((buf, i) => {
    const mime = i % 3 === 0 ? 'image/png' : i % 3 === 1 ? 'image/jpeg' : 'image/webp';
    const ext = mime === 'image/jpeg' ? 'jpg' : mime === 'image/webp' ? 'webp' : 'png';
    return new File([buf], `Slide_${i + 1}.${ext}`, { type: mime });
  });

  const prepared = await prepareCustomSlideDeckUpload(slideFiles);
  assert.equal(prepared.ok, true);
  assert.equal(prepared.payload.slides.length, MEETING_DECK_MAX_SLIDES);
  assert.ok(prepared.payload.slides[0].bytes instanceof Uint8Array);
  assert.equal(prepared.payload.slides[0].data, undefined);

  const uploadReq = buildMeetingDeckUploadRequest(prepared.payload);
  assert.ok(uploadReq.body instanceof FormData);
  assert.equal(uploadReq.headers['Content-Type'], undefined);

  const deckRes = await fetch(`${origin}/api/rooms/main/meeting-spots/${CONSEJO.id}/deck`, {
    method: 'POST',
    headers: {
      ...uploadReq.headers,
      Origin: origin,
      'X-Coco-Session-Token': presenter.welcome.resumeToken,
    },
    body: uploadReq.body,
  });
  assert.equal(deckRes.status, 200);
  const { deck } = await deckRes.json();
  assert.equal(deck.slides.length, MEETING_DECK_MAX_SLIDES);
  assert.equal(server.getMeetingDeckMemoryBytes(), slideSize * MEETING_DECK_MAX_SLIDES);

  // Verify first and last slide bytes round-trip identically via GET asset endpoint
  for (const idx of [0, MEETING_DECK_MAX_SLIDES - 1]) {
    const assetRes = await fetch(`${origin}${deck.slides[idx].url}`, {
      headers: {
        Origin: origin,
        'X-Coco-Session-Token': presenter.welcome.resumeToken,
      },
    });
    assert.equal(assetRes.status, 200);
    assert.deepEqual(Buffer.from(await assetRes.arrayBuffer()), slideBuffers[idx]);
  }

  // 2. Reject 21-slide multipart upload immediately with 413 deck_too_large and preserve existing deck atomically
  const tooManyForm = new FormData();
  const manifest21 = {
    title: 'Too Many',
    slides: Array.from({ length: MEETING_DECK_MAX_SLIDES + 1 }, (_, i) => ({
      kind: 'image',
      title: `S${i + 1}`,
      alt: '',
      mimeType: 'image/png',
    })),
  };
  tooManyForm.append('manifest', JSON.stringify(manifest21));
  for (let i = 0; i < MEETING_DECK_MAX_SLIDES + 1; i++) {
    tooManyForm.append('slides', new Blob([VALID_PNG_BYTES], { type: 'image/png' }), `s${i}.png`);
  }
  const tooManyRes = await fetch(`${origin}/api/rooms/main/meeting-spots/${CONSEJO.id}/deck`, {
    method: 'POST',
    headers: {
      Origin: origin,
      'X-Coco-Session-Token': presenter.welcome.resumeToken,
    },
    body: tooManyForm,
  });
  assert.equal(tooManyRes.status, 413);
  assert.deepEqual(await tooManyRes.json(), { error: 'deck_too_large' });
  assert.equal(server.getMeetingDeckMemoryBytes(), slideSize * MEETING_DECK_MAX_SLIDES);

  // 3. Upload exact 2.00 MiB chat attachment over multipart/form-data
  const exact2MiB = Buffer.alloc(CHAT_IMAGE_MAX_BYTES, 0x33);
  VALID_PNG_BYTES.copy(exact2MiB, 0);
  const chatForm = new FormData();
  chatForm.append('file', new Blob([exact2MiB], { type: 'image/png' }), 'exact-2mb.png');
  chatForm.append('filename', 'exact-2mb.png');
  chatForm.append('mimeType', 'image/png');
  chatForm.append('width', '1280');
  chatForm.append('height', '720');
  chatForm.append('alt', 'Exact 2 MiB test image');

  const chatRes = await fetch(`${origin}/api/rooms/main/chat-assets`, {
    method: 'POST',
    headers: {
      Origin: origin,
      'X-Coco-Session-Token': presenter.welcome.resumeToken,
    },
    body: chatForm,
  });
  assert.equal(chatRes.status, 201);
  const chatBody = await chatRes.json();
  assert.equal(chatBody.attachment.bytes, CHAT_IMAGE_MAX_BYTES);
  assert.equal(chatBody.attachment.width, 1280);
  assert.equal(chatBody.attachment.height, 720);

  const chatDownload = await fetch(`${origin}${chatBody.attachment.url}`, {
    headers: {
      Origin: origin,
      'X-Coco-Session-Token': presenter.welcome.resumeToken,
    },
  });
  assert.equal(chatDownload.status, 200);
  assert.deepEqual(Buffer.from(await chatDownload.arrayBuffer()), exact2MiB);

  // 4. Reject 2-file chat multipart upload with 413 image_too_large
  const twoChatFiles = new FormData();
  twoChatFiles.append('file', new Blob([VALID_PNG_BYTES], { type: 'image/png' }), 'one.png');
  twoChatFiles.append('file', new Blob([VALID_PNG_BYTES], { type: 'image/png' }), 'two.png');
  const twoChatRes = await fetch(`${origin}/api/rooms/main/chat-assets`, {
    method: 'POST',
    headers: {
      Origin: origin,
      'X-Coco-Session-Token': presenter.welcome.resumeToken,
    },
    body: twoChatFiles,
  });
  assert.equal(twoChatRes.status, 413);
  assert.deepEqual(await twoChatRes.json(), { error: 'image_too_large' });
});
