import assert from 'node:assert/strict';
import test from 'node:test';
import {
  detectImageMimeFromMagicBytes,
  MEETING_DECK_MAX_IMAGE_HEIGHT,
  MEETING_DECK_MAX_IMAGE_WIDTH,
  MEETING_DECK_MAX_SLIDES,
} from '../shared/meeting.js';
import {
  computePdfPageRenderDimensions,
  encodeCanvasForPdfSlide,
  hasPdfMagicBytes,
  rasterizePdfDeck,
} from '../src/pdf-deck-rasterizer.js';
import { VALID_JPEG_BYTES, VALID_PNG_BYTES, VALID_WEBP_BYTES } from './helpers/image-fixtures.js';

function makePdfFile(name = 'Q4_Roadmap.pdf', bytes = Buffer.from('%PDF-1.7\n%mock\n')) {
  return {
    name,
    type: 'application/pdf',
    size: bytes.byteLength,
    async arrayBuffer() {
      return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
    },
  };
}

function createFakeCanvas(width, height) {
  const fills = [];
  const draws = [];
  return {
    width,
    height,
    fills,
    draws,
    getContext(kind) {
      if (kind !== '2d') return null;
      return {
        fillStyle: '',
        fillRect(x, y, w, h) {
          fills.push({ x, y, w, h, fillStyle: this.fillStyle });
        },
        drawImage(src, x, y, w, h) {
          draws.push({ srcW: src.width, srcH: src.height, x, y, w, h });
        },
      };
    },
  };
}

function createFakePdfjs({
  numPages = 3,
  pageWidth = 720,
  pageHeight = 405,
  onRender = null,
  getDocumentError = null,
} = {}) {
  const state = {
    getDocumentCalls: 0,
    renderedPages: [],
    cleanedPages: [],
    cancelledRenders: 0,
    docDestroyed: false,
    taskDestroyed: false,
  };
  const pdfjs = {
    getDocument(opts) {
      state.getDocumentCalls += 1;
      state.lastOptions = opts;
      const promise = getDocumentError
        ? Promise.reject(getDocumentError)
        : Promise.resolve({
            numPages,
            async getPage(pageNum) {
              return {
                getViewport({ scale }) {
                  return { width: pageWidth * scale, height: pageHeight * scale };
                },
                render({ canvasContext, viewport }) {
                  state.renderedPages.push({
                    pageNum,
                    width: viewport.width,
                    height: viewport.height,
                    hasContext: Boolean(canvasContext),
                  });
                  let cancelled = false;
                  const renderPromise = Promise.resolve().then(async () => {
                    if (onRender) {
                      await onRender(pageNum, () => cancelled);
                    }
                    if (cancelled) {
                      const err = new Error('cancelled');
                      err.name = 'RenderingCancelledException';
                      throw err;
                    }
                  });
                  return {
                    promise: renderPromise,
                    cancel() {
                      cancelled = true;
                      state.cancelledRenders += 1;
                    },
                  };
                },
                cleanup() {
                  state.cleanedPages.push(pageNum);
                },
              };
            },
            async destroy() {
              state.docDestroyed = true;
            },
          });
      return {
        promise,
        async destroy() {
          state.taskDestroyed = true;
        },
      };
    },
  };
  return { pdfjs, state };
}

test('hasPdfMagicBytes validates %PDF- header bytes', () => {
  assert.equal(hasPdfMagicBytes(Buffer.from('%PDF-1.7\n')), true);
  assert.equal(hasPdfMagicBytes(Buffer.from('%PDF-2.0')), true);
  assert.equal(hasPdfMagicBytes(Buffer.from('')), false);
  assert.equal(hasPdfMagicBytes(Buffer.from('%PDF')), false);
  assert.equal(hasPdfMagicBytes(VALID_PNG_BYTES), false);
  assert.equal(hasPdfMagicBytes(Buffer.from('<svg></svg>')), false);
  assert.equal(hasPdfMagicBytes(null), false);
});

test('computePdfPageRenderDimensions fits pages within 1536x768 preserving aspect ratio', () => {
  // 16:9 Google Slides (720x405 pt) -> height-bound at 768
  const wide = computePdfPageRenderDimensions(720, 405);
  assert.equal(wide.width, 1365);
  assert.equal(wide.height, 768);
  assert.ok(wide.width <= MEETING_DECK_MAX_IMAGE_WIDTH);
  assert.ok(wide.height <= MEETING_DECK_MAX_IMAGE_HEIGHT);

  // Ultra-wide (3000x1000) -> width-bound at 1536
  const ultra = computePdfPageRenderDimensions(3000, 1000);
  assert.equal(ultra.width, 1536);
  assert.equal(ultra.height, 512);

  // Portrait letter (612x792) -> height-bound at 768
  const portrait = computePdfPageRenderDimensions(612, 792);
  assert.equal(portrait.height, 768);
  assert.equal(portrait.width, Math.round(612 * (768 / 792)));

  // Invalid dimensions
  assert.equal(computePdfPageRenderDimensions(0, 400), null);
  assert.equal(computePdfPageRenderDimensions(-10, 400), null);
  assert.equal(computePdfPageRenderDimensions(Number.NaN, 400), null);
});

test('encodeCanvasForPdfSlide prefers image/webp and falls back to image/jpeg when webp is unavailable', async () => {
  const webpCanvas = {
    async convertToBlob({ type }) {
      const bytes = type === 'image/webp' ? VALID_WEBP_BYTES : VALID_JPEG_BYTES;
      return {
        async arrayBuffer() {
          return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
        },
      };
    },
  };
  const webpResult = await encodeCanvasForPdfSlide(webpCanvas, { quality: 0.8 });
  assert.equal(webpResult.ok, true);
  assert.equal(webpResult.mimeType, 'image/webp');
  assert.equal(detectImageMimeFromMagicBytes(webpResult.bytes), 'image/webp');

  // Simulate a browser where toBlob('image/webp') silently falls back to PNG, so we must pick image/jpeg.
  const jpegFallbackCanvas = {
    toBlob(cb, type) {
      const bytes = type === 'image/webp' ? VALID_PNG_BYTES : VALID_JPEG_BYTES;
      cb({
        async arrayBuffer() {
          return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
        },
      });
    },
  };
  const jpegResult = await encodeCanvasForPdfSlide(jpegFallbackCanvas, { quality: 0.8 });
  assert.equal(jpegResult.ok, true);
  assert.equal(jpegResult.mimeType, 'image/jpeg');
  assert.equal(detectImageMimeFromMagicBytes(jpegResult.bytes), 'image/jpeg');
});

test('rasterizePdfDeck rejects empty or non-PDF magic bytes before loading pdfjs-dist', async () => {
  let loadCalled = false;
  const loadPdfjs = async () => {
    loadCalled = true;
    throw new Error('should not be called');
  };

  const emptyResult = await rasterizePdfDeck(makePdfFile('empty.pdf', Buffer.alloc(0)), {
    loadPdfjs,
  });
  assert.deepEqual(emptyResult, { ok: false, error: 'deck_empty' });
  assert.equal(loadCalled, false);

  const invalidResult = await rasterizePdfDeck(
    makePdfFile('fake.pdf', Buffer.from('not a real pdf')),
    { loadPdfjs },
  );
  assert.deepEqual(invalidResult, { ok: false, error: 'pdf_invalid' });
  assert.equal(loadCalled, false);
});

test('rasterizePdfDeck maps encrypted, corrupt, and zero-page PDFs to clean error codes', async () => {
  const passwordErr = new Error('No password given');
  passwordErr.name = 'PasswordException';
  passwordErr.code = 1;
  const encrypted = await rasterizePdfDeck(makePdfFile('secret.pdf'), {
    loadPdfjs: async () => createFakePdfjs({ getDocumentError: passwordErr }).pdfjs,
  });
  assert.deepEqual(encrypted, { ok: false, error: 'pdf_encrypted' });

  const corruptErr = new Error('Invalid PDF structure');
  corruptErr.name = 'InvalidPDFException';
  const corrupt = await rasterizePdfDeck(makePdfFile('corrupt.pdf'), {
    loadPdfjs: async () => createFakePdfjs({ getDocumentError: corruptErr }).pdfjs,
  });
  assert.deepEqual(corrupt, { ok: false, error: 'pdf_invalid' });

  const zeroPages = await rasterizePdfDeck(makePdfFile('zero.pdf'), {
    loadPdfjs: async () => createFakePdfjs({ numPages: 0 }).pdfjs,
  });
  assert.deepEqual(zeroPages, { ok: false, error: 'deck_empty' });
});

test('rasterizePdfDeck renders pages within bounds, reports progress, and steps down quality for byte budget', async () => {
  const { pdfjs, state } = createFakePdfjs({ numPages: 3, pageWidth: 960, pageHeight: 540 });
  const progressEvents = [];
  const qualityCalls = [];

  const result = await rasterizePdfDeck(makePdfFile('Q4_Roadmap.pdf'), {
    maxTotalBytes: 300, // Tight budget to force quality step-down
    loadPdfjs: async () => pdfjs,
    createCanvas: createFakeCanvas,
    encodeCanvas: async (_canvas, { quality }) => {
      qualityCalls.push(quality);
      // Higher quality produces a larger payload; lower quality fits the 100-byte per-page budget.
      const payloadSize = quality > 0.6 ? 180 : 80;
      const buf = Buffer.alloc(payloadSize, 0x00);
      VALID_WEBP_BYTES.copy(buf, 0);
      return { ok: true, bytes: new Uint8Array(buf), mimeType: 'image/webp' };
    },
    onProgress: (info) => progressEvents.push(info),
  });

  assert.equal(result.ok, true);
  assert.equal(result.payload.title, 'Q4 Roadmap');
  assert.equal(result.payload.slides.length, 3);
  assert.equal(result.truncated, false);
  assert.equal(state.lastOptions.isEvalSupported, false);
  assert.equal(state.docDestroyed, true);
  assert.deepEqual(state.cleanedPages, [1, 2, 3]);
  assert.ok(
    qualityCalls.some((q) => q < 0.6),
    'expected quality step-down when initial quality exceeded per-page byte budget',
  );
  assert.ok(progressEvents.length >= 3);
  assert.equal(progressEvents[0].currentPage, 1);
  assert.equal(progressEvents[0].totalPages, 3);
  for (const slide of result.payload.slides) {
    assert.equal(slide.kind, 'image');
    assert.equal(slide.mimeType, 'image/webp');
    assert.ok(slide.bytes instanceof Uint8Array);
    assert.equal(slide.data, undefined);
    assert.equal(detectImageMimeFromMagicBytes(slide.bytes), 'image/webp');
  }
});

test('rasterizePdfDeck handles >20-page PDFs via onPageCapExceeded confirmation and cancellation', async () => {
  const declinedDoc = createFakePdfjs({ numPages: 28 });
  const capEvents = [];
  const declined = await rasterizePdfDeck(makePdfFile('Long_Deck.pdf'), {
    loadPdfjs: async () => declinedDoc.pdfjs,
    createCanvas: createFakeCanvas,
    encodeCanvas: async () => ({ ok: true, bytes: VALID_WEBP_BYTES, mimeType: 'image/webp' }),
    onPageCapExceeded: async (info) => {
      capEvents.push(info);
      return false;
    },
  });
  assert.deepEqual(declined, { ok: false, error: 'pdf_cancelled' });
  assert.equal(capEvents.length, 1);
  assert.deepEqual(capEvents[0], {
    totalPages: 28,
    maxSlides: MEETING_DECK_MAX_SLIDES,
    fileName: 'Long_Deck.pdf',
  });
  assert.equal(declinedDoc.state.renderedPages.length, 0);
  assert.equal(declinedDoc.state.docDestroyed, true);

  const confirmedDoc = createFakePdfjs({ numPages: 28 });
  const confirmed = await rasterizePdfDeck(makePdfFile('Long_Deck.pdf'), {
    loadPdfjs: async () => confirmedDoc.pdfjs,
    createCanvas: createFakeCanvas,
    encodeCanvas: async () => ({ ok: true, bytes: VALID_WEBP_BYTES, mimeType: 'image/webp' }),
    onPageCapExceeded: async () => true,
  });
  assert.equal(confirmed.ok, true);
  assert.equal(confirmed.totalPages, 28);
  assert.equal(confirmed.importedPages, MEETING_DECK_MAX_SLIDES);
  assert.equal(confirmed.truncated, true);
  assert.equal(confirmed.payload.slides.length, MEETING_DECK_MAX_SLIDES);
  assert.equal(confirmedDoc.state.renderedPages.length, MEETING_DECK_MAX_SLIDES);
});

test('rasterizePdfDeck aborts immediately when AbortController cancels mid-render', async () => {
  const controller = new AbortController();
  const { pdfjs, state } = createFakePdfjs({
    numPages: 10,
    onRender: async (pageNum) => {
      if (pageNum === 2) {
        controller.abort();
      }
    },
  });

  const result = await rasterizePdfDeck(makePdfFile('Deck.pdf'), {
    signal: controller.signal,
    loadPdfjs: async () => pdfjs,
    createCanvas: createFakeCanvas,
    encodeCanvas: async () => ({ ok: true, bytes: VALID_WEBP_BYTES, mimeType: 'image/webp' }),
  });

  assert.deepEqual(result, { ok: false, error: 'pdf_cancelled' });
  assert.equal(state.renderedPages.length, 2);
  assert.equal(state.docDestroyed, true);
  assert.equal(state.taskDestroyed, true);
});
