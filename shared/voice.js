export const VOICE_RATE = 8_000;
export const VOICE_FRAME_MS = 40;
export const VOICE_SAMPLES = (VOICE_RATE * VOICE_FRAME_MS) / 1_000;
export const VOICE_ID_BYTES = 36; // Room UUID in ASCII.
export const VOICE_HEADER_BYTES = VOICE_ID_BYTES + 1;
export const VOICE_BACKLOG = 2_048;

export const FULL_VOLUME_METRES = 3;
export const SILENT_METRES = 12;

export function voiceVolume(a, b, heightDifference) {
  const distanceSquared = (a.x - b.x) ** 2 + (a.north - b.north) ** 2 + heightDifference ** 2;
  if (distanceSquared >= SILENT_METRES ** 2) return 0;
  if (distanceSquared <= FULL_VOLUME_METRES ** 2) return 255;
  return Math.round(
    (255 * (SILENT_METRES - Math.sqrt(distanceSquared))) / (SILENT_METRES - FULL_VOLUME_METRES),
  );
}

// G.711 µ-law: one byte per sample, about 8 KB/s per speaking visitor.
export function encodeSample(sample) {
  const pcm = sample * 32_768;
  const biased = Math.min(32_635, Math.abs(pcm)) + 132;
  const exponent = 24 - Math.clz32(biased);
  return ((pcm < 0 ? 128 : 0) | (exponent << 4) | ((biased >> (exponent + 3)) & 15)) ^ 255;
}

export function decodeSample(byte) {
  const code = byte ^ 255;
  const pcm = (((code & 15) * 8 + 132) << ((code >> 4) & 7)) - 132;
  return pcm / (code & 128 ? -32_768 : 32_768);
}
