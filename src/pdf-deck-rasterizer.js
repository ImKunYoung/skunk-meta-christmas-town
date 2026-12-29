import {
  detectImageMimeFromMagicBytes,
  MEETING_DECK_MAX_IMAGE_HEIGHT,
  MEETING_DECK_MAX_IMAGE_WIDTH,
  MEETING_DECK_MAX_SLIDES,
  MEETING_DECK_MAX_TOTAL_BYTES,
  MEETING_SLIDE_TITLE_MAX_LENGTH,
  normalizeMeetingDeckTitle,
  normalizeMeetingSlideText,
} from '../shared/meeting.js';

const PDF_MAGIC_BYTES = [0x25, 0x50, 0x44, 0x46, 0x2d]; // %PDF-
const PDF_PREFERRED_MIMES = Object.freeze(['image/webp', 'image/jpeg']);
const PDF_QUALITY_STEPS = Object.freeze([0.85, 0.72, 0.58, 0.45, 0.32]);
const PDF_DOWNSCALE_FACTORS = Object.freeze([0.75, 0.55]);

let pdfWorkerConfigured = false;

export function hasPdfMagicBytes(bytes) {
  if (!bytes || typeof bytes.length !== 'number' || bytes.length < PDF_MAGIC_BYTES.length) {
    return false;
  }
  for (let i = 0; i < PDF_MAGIC_BYTES.length; i++) {
    if (bytes[i] !== PDF_MAGIC_BYTES[i]) return false;
  }
  return true;
}

export function computePdfPageRenderDimensions(
  pageWidth,
  pageHeight,
  maxWidth = MEETING_DECK_MAX_IMAGE_WIDTH,
  maxHeight = MEETING_DECK_MAX_IMAGE_HEIGHT,
) {
  if (
    !Number.isFinite(pageWidth) ||
    !Number.isFinite(pageHeight) ||
    pageWidth <= 0 ||
    pageHeight <= 0 ||
    !Number.isFinite(maxWidth) ||
    !Number.isFinite(maxHeight) ||
    maxWidth <= 0 ||
    maxHeight <= 0
  ) {
    return null;
  }
  const scale = Math.min(maxWidth / pageWidth, maxHeight / pageHeight);
  const width = Math.max(1, Math.min(maxWidth, Math.round(pageWidth * scale)));
  const height = Math.max(1, Math.min(maxHeight, Math.round(pageHeight * scale)));
  return { width, height, scale };
}

function bytesToBase64(bytes) {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes).toString('base64');
  }
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function stripPdfExtension(filename) {
  return String(filename ?? '')
    .replace(/\.[^./\\]+$/, '')
    .replace(/[_-]+/g, ' ')
    .trim();
}

function createDefaultCanvas(width, height) {
  if (typeof OffscreenCanvas === 'function') {
    return new OffscreenCanvas(width, height);
  }
  if (typeof document !== 'undefined' && typeof document.createElement === 'function') {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    return canvas;
  }
  return null;
}

async function canvasToBlob(canvas, mimeType, quality) {
  if (typeof canvas.convertToBlob === 'function') {
    return canvas.convertToBlob({ type: mimeType, quality });
  }
  if (typeof canvas.toBlob === 'function') {
    return new Promise((resolve) => {
      canvas.toBlob((blob) => resolve(blob), mimeType, quality);
    });
  }
  return null;
}

export async function encodeCanvasForPdfSlide(
  canvas,
  { quality = PDF_QUALITY_STEPS[0], preferredMimes = PDF_PREFERRED_MIMES } = {},
) {
  for (const mimeType of preferredMimes) {
    try {
      const blob = await canvasToBlob(canvas, mimeType, quality);
      if (!blob) continue;
      const bytes = new Uint8Array(await blob.arrayBuffer());
      const detectedMime = detectImageMimeFromMagicBytes(bytes);
      if (detectedMime === mimeType) {
        return { ok: true, bytes, mimeType: detectedMime };
      }
    } catch {
      // Try next fallback MIME type.
    }
  }
  return { ok: false, error: 'pdf_invalid' };
}

function downscaleCanvas(sourceCanvas, factor, createCanvas) {
  const nextWidth = Math.max(1, Math.round(sourceCanvas.width * factor));
  const nextHeight = Math.max(1, Math.round(sourceCanvas.height * factor));
  const scaled = createCanvas(nextWidth, nextHeight);
  if (!scaled) return null;
  const ctx = scaled.getContext?.('2d');
  if (!ctx) return null;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, nextWidth, nextHeight);
  ctx.drawImage(sourceCanvas, 0, 0, nextWidth, nextHeight);
  return scaled;
}

async function encodePageWithinBudget(
  canvas,
  { perPageTarget, remainingBudget, encodeCanvas, createCanvas, signal },
) {
  let smallest = null;
  for (const quality of PDF_QUALITY_STEPS) {
    if (signal?.aborted) return { ok: false, error: 'pdf_cancelled' };
    const encoded = await encodeCanvas(canvas, { quality, preferredMimes: PDF_PREFERRED_MIMES });
    if (!encoded?.ok) continue;
    if (!smallest || encoded.bytes.byteLength < smallest.bytes.byteLength) {
      smallest = encoded;
    }
    if (encoded.bytes.byteLength <= perPageTarget) {
      return encoded;
    }
  }
  if (smallest && smallest.bytes.byteLength <= remainingBudget) {
    // Try downscaling if we are over the per-page target so later pages also fit comfortably.
    for (const factor of PDF_DOWNSCALE_FACTORS) {
      if (signal?.aborted) return { ok: false, error: 'pdf_cancelled' };
      const scaled = downscaleCanvas(canvas, factor, createCanvas);
      if (!scaled) break;
      try {
        for (const quality of [0.68, 0.48, 0.32]) {
          if (signal?.aborted) return { ok: false, error: 'pdf_cancelled' };
          const encoded = await encodeCanvas(scaled, {
            quality,
            preferredMimes: PDF_PREFERRED_MIMES,
          });
          if (!encoded?.ok) continue;
          if (!smallest || encoded.bytes.byteLength < smallest.bytes.byteLength) {
            smallest = encoded;
          }
          if (encoded.bytes.byteLength <= perPageTarget) {
            return encoded;
          }
        }
      } finally {
        scaled.width = 0;
        scaled.height = 0;
      }
    }
    return smallest;
  }
  if (smallest && smallest.bytes.byteLength > remainingBudget) {
    return { ok: false, error: 'deck_too_large' };
  }
  return { ok: false, error: 'pdf_invalid' };
}

function classifyPdfError(err) {
  const name = String(err?.name ?? '');
  const message = String(err?.message ?? '');
  if (name === 'AbortError' || name === 'RenderingCancelledException') {
    return 'pdf_cancelled';
  }
  if (
    name === 'PasswordException' ||
    /password/i.test(message) ||
    err?.code === 1 ||
    err?.code === 2
  ) {
    return 'pdf_encrypted';
  }
  return 'pdf_invalid';
}

async function loadDefaultPdfjs() {
  const pdfjs = await import('pdfjs-dist');
  if (!pdfWorkerConfigured && pdfjs?.GlobalWorkerOptions) {
    pdfjs.GlobalWorkerOptions.workerSrc = new URL(
      '../node_modules/pdfjs-dist/build/pdf.worker.min.mjs',
      import.meta.url,
    ).href;
    pdfWorkerConfigured = true;
  }
  return pdfjs;
}

export async function rasterizePdfDeck(
  file,
  {
    maxSlides = MEETING_DECK_MAX_SLIDES,
    maxTotalBytes = MEETING_DECK_MAX_TOTAL_BYTES,
    maxImageWidth = MEETING_DECK_MAX_IMAGE_WIDTH,
    maxImageHeight = MEETING_DECK_MAX_IMAGE_HEIGHT,
    signal = null,
    onProgress = null,
    onPageCapExceeded = null,
    allowTruncate = false,
    loadPdfjs = loadDefaultPdfjs,
    createCanvas = createDefaultCanvas,
    encodeCanvas = encodeCanvasForPdfSlide,
  } = {},
) {
  if (!file || typeof file.arrayBuffer !== 'function') {
    return { ok: false, error: 'pdf_invalid' };
  }
  if (signal?.aborted) {
    return { ok: false, error: 'pdf_cancelled' };
  }

  let rawBytes;
  try {
    rawBytes = new Uint8Array(await file.arrayBuffer());
  } catch {
    return { ok: false, error: 'pdf_invalid' };
  }

  if (signal?.aborted) {
    return { ok: false, error: 'pdf_cancelled' };
  }
  if (rawBytes.byteLength === 0) {
    return { ok: false, error: 'deck_empty' };
  }
  if (!hasPdfMagicBytes(rawBytes)) {
    return { ok: false, error: 'pdf_invalid' };
  }

  let loadingTask = null;
  let pdfDoc = null;
  let activeRenderTask = null;
  const onAbort = () => {
    try {
      activeRenderTask?.cancel?.();
    } catch {
      // Ignore cancel cleanup errors.
    }
    try {
      loadingTask?.destroy?.();
    } catch {
      // Ignore destroy cleanup errors.
    }
  };
  signal?.addEventListener?.('abort', onAbort, { once: true });

  try {
    const pdfjs = await loadPdfjs();
    if (signal?.aborted) {
      return { ok: false, error: 'pdf_cancelled' };
    }
    if (!pdfjs || typeof pdfjs.getDocument !== 'function') {
      return { ok: false, error: 'pdf_invalid' };
    }

    loadingTask = pdfjs.getDocument({
      data: rawBytes.slice(),
      isEvalSupported: false,
      useSystemFonts: true,
    });
    pdfDoc = await loadingTask.promise;
    if (signal?.aborted) {
      return { ok: false, error: 'pdf_cancelled' };
    }

    const sourcePages = Number(pdfDoc?.numPages ?? 0);
    if (!Number.isInteger(sourcePages) || sourcePages <= 0) {
      return { ok: false, error: 'deck_empty' };
    }

    let pagesToRender = sourcePages;
    let truncated = false;
    const fileName = String(file.name || 'presentation.pdf');

    if (sourcePages > maxSlides) {
      if (typeof onPageCapExceeded === 'function') {
        const confirmed = await onPageCapExceeded({
          totalPages: sourcePages,
          maxSlides,
          fileName,
        });
        if (!confirmed || signal?.aborted) {
          return { ok: false, error: 'pdf_cancelled' };
        }
        pagesToRender = maxSlides;
        truncated = true;
      } else if (allowTruncate) {
        pagesToRender = maxSlides;
        truncated = true;
      } else {
        return {
          ok: false,
          error: 'deck_too_many_slides',
          totalPages: sourcePages,
          maxSlides,
        };
      }
    }

    const deckTitle = normalizeMeetingDeckTitle(stripPdfExtension(fileName)) || 'PDF Deck';
    const slides = [];
    let totalBytes = 0;

    for (let pageNum = 1; pageNum <= pagesToRender; pageNum++) {
      if (signal?.aborted) {
        return { ok: false, error: 'pdf_cancelled' };
      }

      onProgress?.({
        currentPage: pageNum,
        totalPages: pagesToRender,
        sourcePages,
        totalBytes,
        maxBytes: maxTotalBytes,
        truncated,
        fileName,
      });

      const page = await pdfDoc.getPage(pageNum);
      let canvas = null;
      try {
        if (signal?.aborted) {
          return { ok: false, error: 'pdf_cancelled' };
        }
        const baseViewport = page.getViewport({ scale: 1 });
        const dims = computePdfPageRenderDimensions(
          baseViewport.width,
          baseViewport.height,
          maxImageWidth,
          maxImageHeight,
        );
        if (!dims) {
          return { ok: false, error: 'pdf_invalid' };
        }
        const renderViewport = page.getViewport({ scale: dims.scale });
        canvas = createCanvas(dims.width, dims.height);
        if (!canvas) {
          return { ok: false, error: 'pdf_invalid' };
        }
        const ctx = canvas.getContext?.('2d');
        if (!ctx) {
          return { ok: false, error: 'pdf_invalid' };
        }
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, dims.width, dims.height);

        activeRenderTask = page.render({
          canvasContext: ctx,
          viewport: renderViewport,
        });
        await activeRenderTask.promise;
        activeRenderTask = null;

        if (signal?.aborted) {
          return { ok: false, error: 'pdf_cancelled' };
        }

        const remainingPages = pagesToRender - pageNum + 1;
        const remainingBudget = maxTotalBytes - totalBytes;
        if (remainingBudget <= 0) {
          return { ok: false, error: 'deck_too_large' };
        }
        const perPageTarget = Math.max(1, Math.floor(remainingBudget / remainingPages));
        const encoded = await encodePageWithinBudget(canvas, {
          perPageTarget,
          remainingBudget,
          encodeCanvas,
          createCanvas,
          signal,
        });
        if (!encoded?.ok) {
          return { ok: false, error: encoded?.error || 'pdf_invalid' };
        }

        totalBytes += encoded.bytes.byteLength;
        if (totalBytes > maxTotalBytes) {
          return { ok: false, error: 'deck_too_large' };
        }

        const slideTitle =
          normalizeMeetingSlideText(
            `${deckTitle} (${pageNum}/${pagesToRender})`,
            MEETING_SLIDE_TITLE_MAX_LENGTH,
          ) || `Slide ${pageNum}`;

        slides.push({
          kind: 'image',
          title: slideTitle,
          alt: '',
          mimeType: encoded.mimeType,
          data: bytesToBase64(encoded.bytes),
        });

        onProgress?.({
          currentPage: pageNum,
          totalPages: pagesToRender,
          sourcePages,
          totalBytes,
          maxBytes: maxTotalBytes,
          truncated,
          fileName,
        });
      } finally {
        activeRenderTask = null;
        if (canvas) {
          canvas.width = 0;
          canvas.height = 0;
        }
        page?.cleanup?.();
      }
    }

    return {
      ok: true,
      payload: {
        title: deckTitle,
        slides,
      },
      totalPages: sourcePages,
      importedPages: pagesToRender,
      truncated,
      totalBytes,
    };
  } catch (err) {
    if (signal?.aborted) {
      return { ok: false, error: 'pdf_cancelled' };
    }
    return { ok: false, error: classifyPdfError(err) };
  } finally {
    signal?.removeEventListener?.('abort', onAbort);
    try {
      await pdfDoc?.destroy?.();
    } catch {
      // Ignore cleanup errors.
    }
    try {
      await loadingTask?.destroy?.();
    } catch {
      // Ignore cleanup errors.
    }
  }
}
