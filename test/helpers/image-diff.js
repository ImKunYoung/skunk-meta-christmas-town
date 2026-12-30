import { deflateSync } from 'node:zlib';
import { decodePng } from './photometrics.js';

const PNG_SIGNATURE = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) {
    c = CRC32_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makeChunk(type, data) {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length, false);
  for (let i = 0; i < 4; i += 1) {
    out[4 + i] = type.charCodeAt(i);
  }
  out.set(data, 8);
  const crc = crc32(out.subarray(4, 8 + data.length));
  view.setUint32(8 + data.length, crc, false);
  return out;
}

export function encodePngRgba(rgba, width, height) {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) {
    throw new Error(`Invalid PNG dimensions: ${width}x${height}`);
  }
  const stride = width * 4;
  if (!rgba || rgba.length < stride * height) {
    throw new Error(`RGBA buffer too short for ${width}x${height}`);
  }

  const raw = new Uint8Array((stride + 1) * height);
  for (let y = 0; y < height; y += 1) {
    const dst = y * (stride + 1);
    raw[dst] = 0; // filter type 0 (None)
    raw.set(rgba.subarray(y * stride, (y + 1) * stride), dst + 1);
  }

  const ihdr = new Uint8Array(13);
  const ihdrView = new DataView(ihdr.buffer);
  ihdrView.setUint32(0, width, false);
  ihdrView.setUint32(4, height, false);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0; // deflate
  ihdr[11] = 0; // adaptive filtering
  ihdr[12] = 0; // non-interlaced

  const idat = deflateSync(raw);
  const chunks = [
    PNG_SIGNATURE,
    makeChunk('IHDR', ihdr),
    makeChunk('IDAT', idat),
    makeChunk('IEND', new Uint8Array(0)),
  ];

  const totalLen = chunks.reduce((sum, c) => sum + c.length, 0);
  const png = new Uint8Array(totalLen);
  let offset = 0;
  for (const chunk of chunks) {
    png.set(chunk, offset);
    offset += chunk.length;
  }
  return png;
}

export function diffPngBuffers(
  currentPng,
  baselinePng,
  { channelTolerance = 2, emitDiffPng = true } = {},
) {
  const cur = decodePng(currentPng);
  const base = decodePng(baselinePng);
  if (cur.width !== base.width || cur.height !== base.height) {
    throw new Error(
      `PNG dimension mismatch: current ${cur.width}x${cur.height} vs baseline ${base.width}x${base.height}`,
    );
  }

  const { width, height } = cur;
  const totalPixels = width * height;
  const diffRgba = emitDiffPng ? new Uint8Array(totalPixels * 4) : null;
  let changedPixels = 0;
  let maxChannelDelta = 0;
  let totalAbsDelta = 0;

  for (let p = 0; p < totalPixels; p += 1) {
    const off = p * 4;
    const dr = Math.abs(cur.data[off] - base.data[off]);
    const dg = Math.abs(cur.data[off + 1] - base.data[off + 1]);
    const db = Math.abs(cur.data[off + 2] - base.data[off + 2]);
    const da = Math.abs(cur.data[off + 3] - base.data[off + 3]);
    const maxDelta = Math.max(dr, dg, db, da);
    if (maxDelta > maxChannelDelta) maxChannelDelta = maxDelta;
    totalAbsDelta += dr + dg + db;

    const changed = maxDelta > channelTolerance;
    if (changed) changedPixels += 1;

    if (diffRgba) {
      if (changed) {
        const boost = Math.min(255, 110 + maxDelta);
        diffRgba[off] = boost;
        diffRgba[off + 1] = 24;
        diffRgba[off + 2] = boost;
        diffRgba[off + 3] = 255;
      } else {
        const gray = Math.round(
          (0.2126 * cur.data[off] + 0.7152 * cur.data[off + 1] + 0.0722 * cur.data[off + 2]) * 0.35,
        );
        diffRgba[off] = gray;
        diffRgba[off + 1] = gray;
        diffRgba[off + 2] = gray;
        diffRgba[off + 3] = 255;
      }
    }
  }

  return {
    width,
    height,
    totalPixels,
    changedPixels,
    changedRatio: totalPixels > 0 ? changedPixels / totalPixels : 0,
    maxChannelDelta,
    meanAbsoluteError: totalPixels > 0 ? totalAbsDelta / (totalPixels * 3) : 0,
    diffPng: diffRgba ? encodePngRgba(diffRgba, width, height) : null,
  };
}
