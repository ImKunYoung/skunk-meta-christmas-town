import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

const glbBuffer = readFileSync(new URL('../public/assets/ciudad.glb', import.meta.url));

export const GLB_BYTES = glbBuffer.byteLength;
export const GLB_HASH = createHash('sha256').update(glbBuffer).digest('hex').slice(0, 8);
export const GLB_URL = `/assets/ciudad.glb?v=${GLB_HASH}`;
export const GLB_MB_TEXT = `${(GLB_BYTES / (1024 * 1024)).toFixed(1)} MB`;

export default {
  url: GLB_URL,
  bytes: GLB_BYTES,
  hash: GLB_HASH,
  megabytesText: GLB_MB_TEXT,
};
