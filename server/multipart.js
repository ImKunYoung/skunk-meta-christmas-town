const EMPTY_BUF = Buffer.alloc(0);
const HEADER_END = Buffer.from('\r\n\r\n');
const STATE_PREAMBLE = 0;
const STATE_AFTER_BOUNDARY = 1;
const STATE_HEADERS = 2;
const STATE_PART_BODY = 3;
const STATE_EPILOGUE = 4;

const DEFAULT_MAX_HEADER_BYTES = 8 * 1024;
const DEFAULT_MAX_PREAMBLE_BYTES = 4 * 1024;
const DEFAULT_MAX_EPILOGUE_BYTES = 4 * 1024;

export function isMultipartFormData(contentType) {
  if (typeof contentType !== 'string') return false;
  const semi = contentType.indexOf(';');
  const mediaType = (semi === -1 ? contentType : contentType.slice(0, semi)).trim().toLowerCase();
  return mediaType === 'multipart/form-data';
}

export function extractMultipartBoundary(contentType) {
  if (!isMultipartFormData(contentType)) return null;
  const parts = contentType.split(';');
  for (let i = 1; i < parts.length; i++) {
    const param = parts[i].trim();
    const eq = param.indexOf('=');
    if (eq === -1) continue;
    const key = param.slice(0, eq).trim().toLowerCase();
    if (key !== 'boundary') continue;
    let value = param.slice(eq + 1).trim();
    if (value.length >= 2 && value.startsWith('"') && value.endsWith('"')) {
      value = value.slice(1, -1);
    }
    if (
      value.length < 1 ||
      value.length > 70 ||
      value.includes('\r') ||
      value.includes('\n') ||
      value.includes('\0')
    ) {
      return null;
    }
    return value;
  }
  return null;
}

function unescapeQuotedParam(raw) {
  return raw.replace(/\\(["\\])/g, '$1');
}

function parseContentDisposition(headerValue) {
  if (typeof headerValue !== 'string') return null;
  const semi = headerValue.indexOf(';');
  const type = (semi === -1 ? headerValue : headerValue.slice(0, semi)).trim().toLowerCase();
  if (type !== 'form-data') return null;
  if (semi === -1) return null;

  let name = null;
  let filename = null;
  let hasFilename = false;
  const rest = headerValue.slice(semi + 1);
  const paramRe = /;\s*([A-Za-z0-9!#$%&'*+.^_`|~-]+)\s*=\s*(?:"((?:\\.|[^"\\])*)"|([^;\s]*))/g;
  const prefixed = `;${rest}`;
  let match = paramRe.exec(prefixed);
  while (match !== null) {
    const key = match[1].toLowerCase();
    const value = match[2] !== undefined ? unescapeQuotedParam(match[2]) : (match[3] ?? '');
    if (key === 'name') {
      name = value;
    } else if (key === 'filename') {
      filename = value;
      hasFilename = true;
    } else if (key === 'filename*' && !hasFilename) {
      const utf8Prefix = "utf-8''";
      const lower = value.toLowerCase();
      if (lower.startsWith(utf8Prefix)) {
        try {
          filename = decodeURIComponent(value.slice(utf8Prefix.length));
          hasFilename = true;
        } catch {
          // Ignore malformed RFC 5987 encoding and fall back to plain filename if present.
        }
      }
    }
    match = paramRe.exec(prefixed);
  }
  if (!name) return null;
  return { name, filename: filename ?? '', hasFilename };
}

function parsePartHeaders(headerText) {
  const lines = headerText.split('\r\n');
  let disposition = null;
  let mimeType = '';
  for (const line of lines) {
    const colon = line.indexOf(':');
    if (colon <= 0) continue;
    const key = line.slice(0, colon).trim().toLowerCase();
    const value = line.slice(colon + 1).trim();
    if (key === 'content-disposition') {
      disposition = parseContentDisposition(value);
    } else if (key === 'content-type') {
      mimeType = value;
    }
  }
  if (!disposition) return null;
  return {
    name: disposition.name,
    filename: disposition.filename,
    hasFilename: disposition.hasFilename,
    mimeType,
  };
}

function parseDeclaredContentLength(req) {
  const raw = req.headers?.['content-length'];
  if (typeof raw !== 'string' || !/^\d+$/.test(raw.trim())) return null;
  const parsed = Number.parseInt(raw.trim(), 10);
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : null;
}

export function parseMultipartRequest(req, options = {}) {
  const {
    maxFiles = 1,
    maxFileBytes = 2 * 1024 * 1024,
    maxTotalFileBytes = maxFileBytes,
    maxFields = 16,
    maxFieldBytes = 16 * 1024,
    maxTotalFieldBytes = 32 * 1024,
    maxHeaderBytes = DEFAULT_MAX_HEADER_BYTES,
    maxPreambleBytes = DEFAULT_MAX_PREAMBLE_BYTES,
    maxEpilogueBytes = DEFAULT_MAX_EPILOGUE_BYTES,
    maxBodyBytes = maxTotalFileBytes + maxTotalFieldBytes + (maxFiles + maxFields) * 2048 + 8192,
    fileFieldNames = null,
    tooLargeError = 'payload_too_large',
    invalidError = 'payload_invalid',
  } = options;

  function drainRequestStream() {
    if (req && !req.readableEnded && !req.destroyed && typeof req.resume === 'function') {
      req.resume();
    }
  }

  const boundary = extractMultipartBoundary(req.headers?.['content-type']);
  if (!boundary) {
    drainRequestStream();
    return Promise.resolve({ ok: false, status: 400, error: invalidError });
  }

  const declaredContentLength = parseDeclaredContentLength(req);
  if (declaredContentLength !== null && declaredContentLength > maxBodyBytes) {
    drainRequestStream();
    return Promise.resolve({ ok: false, status: 413, error: tooLargeError });
  }

  const openingBoundary = Buffer.from(`--${boundary}`, 'latin1');
  const partDelimiter = Buffer.from(`\r\n--${boundary}`, 'latin1');
  const delimiterLen = partDelimiter.length;

  return new Promise((resolve) => {
    const fields = Object.create(null);
    const files = [];
    let state = STATE_PREAMBLE;
    let pending = EMPTY_BUF;
    let carry = EMPTY_BUF;
    let epilogueBytes = 0;
    let fileCount = 0;
    let fieldCount = 0;
    let totalFileBytes = 0;
    let totalFieldBytes = 0;
    let currentPart = null;
    let partBytes = 0;
    let partStart = 0;
    let partChunks = null;
    let fileSlab = null;
    let slabOffset = 0;
    let settled = false;

    function releaseBuffers() {
      pending = EMPTY_BUF;
      carry = EMPTY_BUF;
      partChunks = null;
      fileSlab = null;
      currentPart = null;
      files.length = 0;
    }

    function cleanupListeners() {
      req.off('data', onData);
      req.off('end', onEnd);
      req.off('error', onError);
      req.off('aborted', onAborted);
    }

    function fail(status, error) {
      if (settled) return;
      settled = true;
      cleanupListeners();
      releaseBuffers();
      // Drain remaining request data without retaining any bytes so HTTP clients receive the error cleanly.
      if (!req.readableEnded && !req.destroyed) {
        req.resume();
      }
      resolve({ ok: false, status, error });
    }

    function succeed() {
      if (settled) return;
      settled = true;
      cleanupListeners();
      // If a pre-allocated slab has significant unused slack (> 64 KiB), compact files to avoid pinning excess memory.
      if (fileSlab && fileSlab.length - slabOffset > 65536) {
        for (let i = 0; i < files.length; i++) {
          if (files[i].buffer.length > 0) {
            files[i].buffer = Buffer.from(files[i].buffer);
          }
        }
      }
      pending = EMPTY_BUF;
      carry = EMPTY_BUF;
      partChunks = null;
      fileSlab = null;
      currentPart = null;
      resolve({ ok: true, fields, files });
    }

    function appendPartBytes(slice) {
      if (slice.length === 0) return true;
      if (currentPart.isFile) {
        const nextPartBytes = partBytes + slice.length;
        const nextTotalFileBytes = totalFileBytes + slice.length;
        if (nextPartBytes > maxFileBytes || nextTotalFileBytes > maxTotalFileBytes) {
          fail(413, tooLargeError);
          return false;
        }
        if (fileSlab && partChunks === null) {
          if (slabOffset + slice.length <= fileSlab.length) {
            slice.copy(fileSlab, slabOffset);
            slabOffset += slice.length;
          } else {
            partChunks = [
              partBytes > 0 ? Buffer.from(fileSlab.subarray(partStart, slabOffset)) : EMPTY_BUF,
              Buffer.from(slice),
            ];
            fileSlab = null;
          }
        } else {
          partChunks.push(slice);
        }
        partBytes = nextPartBytes;
        totalFileBytes = nextTotalFileBytes;
        return true;
      }

      const nextPartBytes = partBytes + slice.length;
      const nextTotalFieldBytes = totalFieldBytes + slice.length;
      if (nextPartBytes > maxFieldBytes || nextTotalFieldBytes > maxTotalFieldBytes) {
        fail(413, tooLargeError);
        return false;
      }
      partChunks.push(slice);
      partBytes = nextPartBytes;
      totalFieldBytes = nextTotalFieldBytes;
      return true;
    }

    function finalizeCurrentPart() {
      if (!currentPart) return;
      if (currentPart.isFile) {
        let buffer;
        if (fileSlab && partChunks === null) {
          buffer = partBytes === 0 ? EMPTY_BUF : fileSlab.subarray(partStart, slabOffset);
        } else if (partBytes === 0) {
          buffer = EMPTY_BUF;
        } else if (
          partChunks.length === 1 &&
          partChunks[0].byteOffset === 0 &&
          partChunks[0].byteLength === partChunks[0].buffer.byteLength
        ) {
          buffer = partChunks[0];
        } else {
          buffer = Buffer.concat(partChunks, partBytes);
        }
        partChunks = null;
        files.push({
          fieldName: currentPart.name,
          filename: currentPart.filename,
          mimeType: currentPart.mimeType,
          buffer,
        });
      } else {
        const value = partBytes === 0 ? '' : Buffer.concat(partChunks, partBytes).toString('utf8');
        partChunks = null;
        fields[currentPart.name] = value;
      }
      currentPart = null;
      partBytes = 0;
    }

    function startPartFromHeaders(headerText) {
      const parsed = parsePartHeaders(headerText);
      if (!parsed) {
        fail(400, invalidError);
        return false;
      }
      const isFile = Boolean(parsed.hasFilename || fileFieldNames?.has(parsed.name));
      if (isFile) {
        fileCount += 1;
        if (fileCount > maxFiles) {
          fail(413, tooLargeError);
          return false;
        }
        partBytes = 0;
        if (declaredContentLength !== null && declaredContentLength > 0) {
          if (fileSlab === null && fileCount === 1) {
            const capacity = Math.min(declaredContentLength, maxTotalFileBytes);
            fileSlab = Buffer.allocUnsafe(capacity);
            slabOffset = 0;
          }
          if (fileSlab !== null) {
            partStart = slabOffset;
            partChunks = null;
          } else {
            partChunks = [];
          }
        } else {
          partChunks = [];
        }
      } else {
        fieldCount += 1;
        if (fieldCount > maxFields) {
          fail(413, tooLargeError);
          return false;
        }
        partBytes = 0;
        partChunks = [];
      }
      currentPart = {
        name: parsed.name,
        filename: parsed.filename,
        mimeType: parsed.mimeType,
        isFile,
      };
      carry = EMPTY_BUF;
      state = STATE_PART_BODY;
      return true;
    }

    function processBuffer(input) {
      let buf = input;
      while (!settled && buf.length > 0) {
        if (state === STATE_PREAMBLE) {
          pending = pending.length === 0 ? buf : Buffer.concat([pending, buf]);
          buf = EMPTY_BUF;
          if (pending.length < openingBoundary.length) {
            if (pending.length > maxPreambleBytes) {
              fail(400, invalidError);
            }
            return;
          }
          if (pending.subarray(0, openingBoundary.length).equals(openingBoundary)) {
            buf = pending.subarray(openingBoundary.length);
            pending = EMPTY_BUF;
            state = STATE_AFTER_BOUNDARY;
            continue;
          }
          const delimIdx = pending.indexOf(partDelimiter);
          if (delimIdx !== -1) {
            if (delimIdx > maxPreambleBytes) {
              fail(400, invalidError);
              return;
            }
            buf = pending.subarray(delimIdx + delimiterLen);
            pending = EMPTY_BUF;
            state = STATE_AFTER_BOUNDARY;
            continue;
          }
          if (pending.length > maxPreambleBytes + delimiterLen) {
            fail(400, invalidError);
            return;
          }
          return;
        }

        if (state === STATE_AFTER_BOUNDARY) {
          pending = pending.length === 0 ? buf : Buffer.concat([pending, buf]);
          buf = EMPTY_BUF;
          if (pending.length < 2) return;
          if (pending[0] === 0x0d && pending[1] === 0x0a) {
            buf = pending.subarray(2);
            pending = EMPTY_BUF;
            state = STATE_HEADERS;
            continue;
          }
          if (pending[0] === 0x2d && pending[1] === 0x2d) {
            buf = pending.subarray(2);
            pending = EMPTY_BUF;
            state = STATE_EPILOGUE;
            continue;
          }
          fail(400, invalidError);
          return;
        }

        if (state === STATE_HEADERS) {
          pending = pending.length === 0 ? buf : Buffer.concat([pending, buf]);
          buf = EMPTY_BUF;
          const headerEndIdx = pending.indexOf(HEADER_END);
          if (headerEndIdx === -1) {
            if (pending.length > maxHeaderBytes) {
              fail(413, tooLargeError);
              return;
            }
            return;
          }
          if (headerEndIdx > maxHeaderBytes) {
            fail(413, tooLargeError);
            return;
          }
          const headerText = pending.subarray(0, headerEndIdx).toString('utf8');
          const remainder = pending.subarray(headerEndIdx + HEADER_END.length);
          pending = EMPTY_BUF;
          if (!startPartFromHeaders(headerText)) return;
          buf = remainder;
          continue;
        }

        if (state === STATE_PART_BODY) {
          if (carry.length > 0) {
            const bridgeTailLen = Math.min(buf.length, delimiterLen - 1);
            const bridge = Buffer.concat([carry, buf.subarray(0, bridgeTailLen)]);
            const bridgeIdx = bridge.indexOf(partDelimiter);
            if (bridgeIdx !== -1) {
              if (bridgeIdx > 0 && !appendPartBytes(carry.subarray(0, bridgeIdx))) return;
              finalizeCurrentPart();
              const consumedFromBuf = bridgeIdx + delimiterLen - carry.length;
              carry = EMPTY_BUF;
              buf = buf.subarray(consumedFromBuf);
              state = STATE_AFTER_BOUNDARY;
              continue;
            }
            if (carry.length + buf.length < delimiterLen) {
              carry = Buffer.concat([carry, buf]);
              return;
            }
            if (buf.length < delimiterLen - 1) {
              const safeLen = bridge.length - (delimiterLen - 1);
              if (safeLen > 0 && !appendPartBytes(bridge.subarray(0, safeLen))) return;
              carry = Buffer.from(bridge.subarray(safeLen));
              return;
            }
            if (!appendPartBytes(carry)) return;
            carry = EMPTY_BUF;
          }

          const idx = buf.indexOf(partDelimiter);
          if (idx !== -1) {
            if (idx > 0 && !appendPartBytes(buf.subarray(0, idx))) return;
            finalizeCurrentPart();
            buf = buf.subarray(idx + delimiterLen);
            state = STATE_AFTER_BOUNDARY;
            continue;
          }

          const keep = Math.min(buf.length, delimiterLen - 1);
          const safeLen = buf.length - keep;
          if (safeLen > 0 && !appendPartBytes(buf.subarray(0, safeLen))) return;
          carry = keep > 0 ? Buffer.from(buf.subarray(safeLen)) : EMPTY_BUF;
          return;
        }

        if (state === STATE_EPILOGUE) {
          epilogueBytes += buf.length;
          if (epilogueBytes > maxEpilogueBytes) {
            fail(400, invalidError);
            return;
          }
          return;
        }
      }
    }

    function onData(chunk) {
      if (settled) return;
      processBuffer(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }

    function onEnd() {
      if (settled) return;
      if (state !== STATE_EPILOGUE) {
        fail(400, invalidError);
        return;
      }
      succeed();
    }

    function onError() {
      fail(400, invalidError);
    }

    function onAborted() {
      fail(400, invalidError);
    }

    req.on('data', onData);
    req.on('end', onEnd);
    req.on('error', onError);
    req.on('aborted', onAborted);
  });
}

export function createMultipartBodyParserMiddleware(options = {}) {
  const { invalidError = 'payload_invalid' } = options;
  return function parseMultipartBody(req, res, next) {
    if (!isMultipartFormData(req.headers?.['content-type'])) {
      res.status(400).json({ error: invalidError });
      return;
    }
    parseMultipartRequest(req, options)
      .then((result) => {
        if (!result.ok) {
          if (!res.headersSent && !res.writableEnded) {
            res.status(result.status).json({ error: result.error });
          }
          return;
        }
        req.multipart = { fields: result.fields, files: result.files };
        next();
      })
      .catch(() => {
        if (!res.headersSent && !res.writableEnded) {
          res.status(400).json({ error: invalidError });
        }
      });
  };
}
