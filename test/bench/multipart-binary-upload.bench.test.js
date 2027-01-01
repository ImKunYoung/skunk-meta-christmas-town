import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { performance } from 'node:perf_hooks';
import { test } from 'node:test';
import { parseMultipartRequest } from '../../server/multipart.js';
import { CHAT_IMAGE_MAX_BYTES } from '../../shared/chat-attachments.js';
import {
  detectImageMimeFromMagicBytes,
  MEETING_DECK_MAX_SLIDES,
  MEETING_DECK_MAX_TOTAL_BYTES,
} from '../../shared/meeting.js';
import { VALID_PNG_BYTES } from '../helpers/image-fixtures.js';

const MIB = 1024 * 1024;
const NETWORK_CHUNK_BYTES = 64 * 1024;

function buildRawMultipartStreamBuffer(boundary, parts) {
  const chunks = [];
  for (const part of parts) {
    chunks.push(Buffer.from(`--${boundary}\r\n`, 'latin1'));
    const disp =
      part.filename !== undefined
        ? `Content-Disposition: form-data; name="${part.name}"; filename="${part.filename}"\r\n`
        : `Content-Disposition: form-data; name="${part.name}"\r\n`;
    chunks.push(Buffer.from(disp, 'utf8'));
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

async function runStreamingMultipartParse(rawWire, contentType, parserOptions, onParsed) {
  const req = new EventEmitter();
  req.headers = {
    'content-type': contentType,
    'content-length': String(rawWire.length),
  };
  req.resume = () => {};

  const abBefore = process.memoryUsage().arrayBuffers;
  const parsePromise = parseMultipartRequest(req, parserOptions);
  let maxChunkSyncMs = 0;
  for (let off = 0; off < rawWire.length; off += NETWORK_CHUNK_BYTES) {
    const end = Math.min(rawWire.length, off + NETWORK_CHUNK_BYTES);
    const t0 = performance.now();
    req.emit('data', rawWire.subarray(off, end));
    const dt = performance.now() - t0;
    if (dt > maxChunkSyncMs) maxChunkSyncMs = dt;
  }
  const tEnd0 = performance.now();
  req.emit('end');
  const parsed = await parsePromise;
  assert.equal(parsed.ok, true);
  onParsed(parsed);
  const endValidateSyncMs = performance.now() - tEnd0;
  const abDelta = Math.max(0, process.memoryUsage().arrayBuffers - abBefore);

  return {
    maxSyncStallMs: Math.max(maxChunkSyncMs, endValidateSyncMs),
    maxChunkSyncMs,
    endValidateSyncMs,
    abDelta,
  };
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

test('multipart binary uploads meet wire size, <2 ms median server sync CPU stall, and <1.5x peak transient memory budgets', async () => {
  const boundary = '----CocoBenchBoundary7f9a2b';
  const contentType = `multipart/form-data; boundary=${boundary}`;

  // 1. Construct 5.00 MiB 20-slide deck payload
  const slideBytes = Math.floor(MEETING_DECK_MAX_TOTAL_BYTES / MEETING_DECK_MAX_SLIDES);
  const slides = Array.from({ length: MEETING_DECK_MAX_SLIDES }, (_, i) => {
    const buf = Buffer.alloc(slideBytes, (i + 1) & 0xff);
    VALID_PNG_BYTES.copy(buf, 0);
    return buf;
  });
  const deckRawPayloadBytes = slides.reduce((sum, b) => sum + b.length, 0);
  const deckManifest = JSON.stringify({
    title: 'Benchmark 20-Slide Deck',
    slides: slides.map((_, i) => ({
      kind: 'image',
      title: `Slide ${i + 1}`,
      alt: '',
      mimeType: 'image/png',
    })),
  });
  const deckMultipartWire = buildRawMultipartStreamBuffer(boundary, [
    { name: 'manifest', body: deckManifest },
    ...slides.map((buf, i) => ({
      name: 'slides',
      filename: `slide-${i + 1}.png`,
      contentType: 'image/png',
      body: buf,
    })),
  ]);
  const deckBase64JsonWireBytes = Buffer.byteLength(
    JSON.stringify({
      title: 'Benchmark 20-Slide Deck',
      slides: slides.map((buf, i) => ({
        kind: 'image',
        title: `Slide ${i + 1}`,
        alt: '',
        mimeType: 'image/png',
        data: buf.toString('base64'),
      })),
    }),
    'utf8',
  );

  const deckWireReduction = 1 - deckMultipartWire.length / deckBase64JsonWireBytes;
  assert.ok(
    deckMultipartWire.length < 5.05 * MIB,
    `expected 5.00 MiB deck multipart wire size < 5.05 MiB, got ${(deckMultipartWire.length / MIB).toFixed(3)} MiB`,
  );
  assert.ok(
    deckWireReduction >= 0.24,
    `expected >= 24% wire size reduction for deck, got ${(deckWireReduction * 100).toFixed(2)}%`,
  );

  // 2. Construct 2.00 MiB chat attachment payload
  const chatPayload = Buffer.alloc(CHAT_IMAGE_MAX_BYTES, 0x5a);
  VALID_PNG_BYTES.copy(chatPayload, 0);
  const chatMultipartWire = buildRawMultipartStreamBuffer(boundary, [
    { name: 'file', filename: 'photo.png', contentType: 'image/png', body: chatPayload },
    { name: 'filename', body: 'photo.png' },
    { name: 'mimeType', body: 'image/png' },
    { name: 'width', body: '1920' },
    { name: 'height', body: '1080' },
    { name: 'alt', body: 'Benchmark attachment' },
  ]);
  const chatBase64JsonWireBytes = Buffer.byteLength(
    JSON.stringify({
      data: `data:image/png;base64,${chatPayload.toString('base64')}`,
      filename: 'photo.png',
      mimeType: 'image/png',
      width: 1920,
      height: 1080,
      alt: 'Benchmark attachment',
    }),
    'utf8',
  );

  const chatWireReduction = 1 - chatMultipartWire.length / chatBase64JsonWireBytes;
  assert.ok(
    chatMultipartWire.length < 2.02 * MIB,
    `expected 2.00 MiB chat multipart wire size < 2.02 MiB, got ${(chatMultipartWire.length / MIB).toFixed(3)} MiB`,
  );
  assert.ok(
    chatWireReduction >= 0.24,
    `expected >= 24% wire size reduction for chat, got ${(chatWireReduction * 100).toFixed(2)}%`,
  );

  const deckParserOptions = {
    maxFiles: MEETING_DECK_MAX_SLIDES,
    maxFileBytes: MEETING_DECK_MAX_TOTAL_BYTES,
    maxTotalFileBytes: MEETING_DECK_MAX_TOTAL_BYTES,
    maxFields: 8,
    maxFieldBytes: 64 * 1024,
    maxTotalFieldBytes: 64 * 1024,
    fileFieldNames: new Set(['slides', 'slide']),
    tooLargeError: 'deck_too_large',
    invalidError: 'deck_invalid',
  };
  const chatParserOptions = {
    maxFiles: 1,
    maxFileBytes: CHAT_IMAGE_MAX_BYTES,
    maxTotalFileBytes: CHAT_IMAGE_MAX_BYTES,
    maxFields: 16,
    maxFieldBytes: 16 * 1024,
    maxTotalFieldBytes: 32 * 1024,
    fileFieldNames: new Set(['file']),
    tooLargeError: 'image_too_large',
    invalidError: 'image_invalid',
  };

  // Warmup
  await runStreamingMultipartParse(deckMultipartWire, contentType, deckParserOptions, (parsed) => {
    const manifest = JSON.parse(parsed.fields.manifest);
    assert.equal(manifest.slides.length, MEETING_DECK_MAX_SLIDES);
    for (const file of parsed.files) {
      assert.equal(detectImageMimeFromMagicBytes(file.buffer), 'image/png');
    }
  });

  // 3. Measure 5.00 MiB 20-slide deck upload
  const runs = 9;
  const deckStalls = [];
  let deckMaxMemRatio = 0;
  for (let i = 0; i < runs; i++) {
    const sample = await runStreamingMultipartParse(
      deckMultipartWire,
      contentType,
      deckParserOptions,
      (parsed) => {
        const manifest = JSON.parse(parsed.fields.manifest);
        assert.equal(manifest.slides.length, MEETING_DECK_MAX_SLIDES);
        for (const file of parsed.files) {
          assert.equal(detectImageMimeFromMagicBytes(file.buffer), 'image/png');
        }
      },
    );
    deckStalls.push(sample.maxSyncStallMs);
    deckMaxMemRatio = Math.max(deckMaxMemRatio, sample.abDelta / deckRawPayloadBytes);
  }

  const medianDeckStallMs = median(deckStalls);
  assert.ok(
    medianDeckStallMs < 2.0,
    `expected median 5.00 MiB deck synchronous server stall < 2.0 ms, got ${medianDeckStallMs.toFixed(2)} ms`,
  );
  assert.ok(
    deckMaxMemRatio < 1.5,
    `expected 5.00 MiB deck peak transient memory < 1.5x payload size, got ${deckMaxMemRatio.toFixed(2)}x`,
  );

  // 4. Measure 2.00 MiB chat attachment upload
  const chatStalls = [];
  let chatMaxMemRatio = 0;
  for (let i = 0; i < runs; i++) {
    const sample = await runStreamingMultipartParse(
      chatMultipartWire,
      contentType,
      chatParserOptions,
      (parsed) => {
        assert.equal(parsed.files.length, 1);
        assert.equal(detectImageMimeFromMagicBytes(parsed.files[0].buffer), 'image/png');
      },
    );
    chatStalls.push(sample.maxSyncStallMs);
    chatMaxMemRatio = Math.max(chatMaxMemRatio, sample.abDelta / CHAT_IMAGE_MAX_BYTES);
  }

  const medianChatStallMs = median(chatStalls);
  assert.ok(
    medianChatStallMs < 2.0,
    `expected median 2.00 MiB chat synchronous server stall < 2.0 ms, got ${medianChatStallMs.toFixed(2)} ms`,
  );
  assert.ok(
    chatMaxMemRatio < 1.5,
    `expected 2.00 MiB chat peak transient memory < 1.5x payload size, got ${chatMaxMemRatio.toFixed(2)}x`,
  );
});
