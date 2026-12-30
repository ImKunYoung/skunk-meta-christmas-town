import { writeFile } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const ENV_WIDTH = 256;
export const ENV_HEIGHT = 128;

function srgbChannelToLinear(c) {
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

function hexToLinear(hex) {
  const n = Number.parseInt(hex.replace('#', ''), 16);
  return [
    srgbChannelToLinear(((n >> 16) & 255) / 255),
    srgbChannelToLinear(((n >> 8) & 255) / 255),
    srgbChannelToLinear((n & 255) / 255),
  ];
}

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

function smoothstep(edge0, edge1, x) {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

function mix3(a, b, t) {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

function addScaled3(target, src, scale) {
  target[0] += src[0] * scale;
  target[1] += src[1] * scale;
  target[2] += src[2] * scale;
}

function normalize3(x, y, z) {
  const len = Math.hypot(x, y, z) || 1;
  return [x / len, y / len, z / len];
}

function dot3(a, b) {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

// Palette anchored to src/world.js:firmament() and createWorld() analytical lights.
const ZENITH = hexToLinear('#06041c');
const MID_SKY = hexToLinear('#1d1358');
const HORIZON = hexToLinear('#5a2d8c');
const HORIZON_GLOW = hexToLinear('#d4378e');
const NADIR = hexToLinear('#110a2e');
const AURORA_A = hexToLinear('#4af2f5');
const AURORA_B = hexToLinear('#ff48d0');
const LUNAR = hexToLinear('#ffefc2');
const MARIGOLD_WARM = hexToLinear('#ffb652');
const MARIGOLD_DEEP = hexToLinear('#ff8c2e');
const KEY_WARM = hexToLinear('#ffdba8');
const RIM_VIOLET = hexToLinear('#9e5eff');
const RIM_AQUA = hexToLinear('#35daf0');
const PLUM_BOUNCE = hexToLinear('#6b2c5e');

const MOON_DIR = normalize3(0.32, 0.36, -1.0);
const KEY_DIR = normalize3(-45, 78, 38);
const RIM_VIOLET_DIR = normalize3(58, 36, -85);
const RIM_AQUA_DIR = normalize3(-65, 24, -140);

/**
 * Evaluates art-directed linear HDR radiance for a unit sky direction (dx, dy, dz).
 */
export function sampleTwilightRadiance(dx, dy, dz) {
  const dir = [dx, dy, dz];
  const h = dy;
  const az = Math.atan2(dx, -dz);

  // Base layered Coco twilight sky gradient matching firmament()
  let col = mix3(HORIZON, MID_SKY, smoothstep(-0.04, 0.28, h));
  col = mix3(col, ZENITH, smoothstep(0.24, 0.78, h));
  col = mix3(col, NADIR, smoothstep(0.02, 0.48, -h));

  // Subtle ambient lift in the indigo zenith so upward-facing metals retain violet-indigo sheen
  addScaled3(col, MID_SKY, 0.32 * smoothstep(0.15, 0.9, h));

  // Dreamy orchid-magenta city bounce glow hugging the horizon mist
  const hBand = Math.exp(-Math.abs(h - 0.04) * 7.2);
  const glowVar = 0.65 + 0.35 * Math.sin(az * 2.0 + 0.6);
  addScaled3(col, HORIZON_GLOW, hBand * 0.78 * glowVar);

  // Warm marigold city-glow horizon bands (directional clusters along avenues & plazas)
  const marigoldBand = Math.exp(-Math.abs(h - 0.01) * 9.0);
  const avenuePulse =
    0.55 +
    0.28 * Math.cos(az * 3.0 - 0.4) +
    0.17 * Math.sin(az * 5.0 + 1.1) +
    0.15 * Math.max(0, Math.cos(az - 0.25));
  addScaled3(col, MARIGOLD_WARM, marigoldBand * 0.92 * avenuePulse);

  // Focused warm city-glow specular pockets near the horizon for crisp metallic reflections
  const cityPockets = [
    { dir: normalize3(0.18, 0.04, -0.98), color: MARIGOLD_WARM, power: 18, gain: 0.95 },
    { dir: normalize3(-0.78, 0.06, -0.62), color: MARIGOLD_DEEP, power: 14, gain: 0.85 },
    { dir: normalize3(0.84, 0.05, -0.54), color: HORIZON_GLOW, power: 14, gain: 0.8 },
    { dir: normalize3(-0.25, 0.03, 0.96), color: MARIGOLD_WARM, power: 16, gain: 0.78 },
  ];
  for (const pocket of cityPockets) {
    const ndl = Math.max(0, dot3(dir, pocket.dir));
    if (ndl > 0) {
      addScaled3(col, pocket.color, pocket.gain * ndl ** pocket.power);
    }
  }

  // Luminous violet-rose nebula cloud band at mid-elevation
  const cloudWave = 0.5 + 0.3 * Math.sin(az * 3.0 + h * 4.5) + 0.2 * Math.cos(az * 5.0 - h * 6.0);
  const cloudMask = smoothstep(0.32, 0.85, cloudWave) * Math.exp(-Math.abs(h - 0.2) * 4.2);
  addScaled3(col, mix3(RIM_VIOLET, HORIZON_GLOW, 0.45), cloudMask * 0.38);

  // Delicate shimmering cyan-magenta aurora ribbons high across the violet dome
  if (h > 0.1) {
    const wave = Math.sin(az * 3.0 + 0.8 * Math.sin(az * 2.0));
    const aur = Math.exp(-Math.abs(h - (0.38 + wave * 0.09)) * 14.0) * smoothstep(0.1, 0.34, h);
    const aurCol = mix3(AURORA_A, AURORA_B, 0.5 + 0.5 * Math.sin(az * 2.2));
    addScaled3(col, aurCol, aur * 0.55);
  }

  // Directional soft lobes matching createWorld() analytical lights for coherent IBL highlights
  const keyDot = Math.max(0, dot3(dir, KEY_DIR));
  addScaled3(col, KEY_WARM, 0.85 * keyDot ** 10 + 0.35 * keyDot ** 3);

  const rimVDot = Math.max(0, dot3(dir, RIM_VIOLET_DIR));
  addScaled3(col, RIM_VIOLET, 0.72 * rimVDot ** 8);

  const rimADot = Math.max(0, dot3(dir, RIM_AQUA_DIR));
  addScaled3(col, RIM_AQUA, 0.52 * rimADot ** 10);

  // Pearlescent full moon specular lobe (bounded peak to avoid blowing out bloom threshold 1.20)
  const moonDot = Math.max(0, dot3(dir, MOON_DIR));
  const moonHighlight = 1.65 * moonDot ** 64 + 0.48 * moonDot ** 12;
  addScaled3(col, LUNAR, moonHighlight);

  // Warm plum & marigold ground bounce in the lower hemisphere so undersides aren't silhouette-black
  if (h < 0.06) {
    const lowerMask = smoothstep(0.06, -0.35, h);
    const bounceMix = 0.5 + 0.5 * Math.cos(az * 2.0 + 0.3);
    addScaled3(col, PLUM_BOUNCE, lowerMask * 0.42);
    addScaled3(col, MARIGOLD_DEEP, lowerMask * (0.18 + 0.16 * bounceMix));
  }

  // Clamp peak radiance to keep metallic reflections crisp without triggering unintended bloom
  const maxPeak = 2.6;
  return [clamp(col[0], 0, maxPeak), clamp(col[1], 0, maxPeak), clamp(col[2], 0, maxPeak)];
}

function floatRgbToRgbe(r, g, b) {
  const maxVal = Math.max(r, g, b);
  if (maxVal < 1e-32) {
    return [0, 0, 0, 0];
  }
  const exp = Math.floor(Math.log2(maxVal)) + 1;
  const scale = 256 / 2 ** exp;
  return [
    clamp(Math.floor(r * scale), 0, 255),
    clamp(Math.floor(g * scale), 0, 255),
    clamp(Math.floor(b * scale), 0, 255),
    clamp(exp + 128, 0, 255),
  ];
}

function encodeRleChannel(channel, width, out) {
  let i = 0;
  while (i < width) {
    // Check for run of identical bytes (minimum run length 4 for RLE win)
    let runLen = 1;
    while (i + runLen < width && runLen < 127 && channel[i + runLen] === channel[i]) {
      runLen += 1;
    }
    if (runLen >= 4) {
      out.push(128 + runLen, channel[i]);
      i += runLen;
      continue;
    }
    // Literal run until next run of >= 4 identical bytes or max length 128
    const start = i;
    let litLen = 0;
    while (i < width && litLen < 128) {
      let nextRun = 1;
      while (i + nextRun < width && nextRun < 4 && channel[i + nextRun] === channel[i]) {
        nextRun += 1;
      }
      if (nextRun >= 4 && litLen > 0) break;
      i += 1;
      litLen += 1;
    }
    out.push(litLen);
    for (let k = start; k < start + litLen; k++) {
      out.push(channel[k]);
    }
  }
}

export function buildTwilightHdrBuffer(width = ENV_WIDTH, height = ENV_HEIGHT) {
  const header = Buffer.from(
    `#?RADIANCE\n# Land of the Dead twilight equirectangular environment map\nFORMAT=32-bit_rle_rgbe\nEXPOSURE=1.0\n\n-Y ${height} +X ${width}\n`,
    'ascii',
  );
  const body = [];
  const chR = new Uint8Array(width);
  const chG = new Uint8Array(width);
  const chB = new Uint8Array(width);
  const chE = new Uint8Array(width);

  for (let y = 0; y < height; y++) {
    // y = 0 is zenith (+PI/2), y = height - 1 is nadir (-PI/2)
    const v = 1 - (y + 0.5) / height;
    const theta = (v - 0.5) * Math.PI;
    const cosTheta = Math.cos(theta);
    const dy = Math.sin(theta);

    for (let x = 0; x < width; x++) {
      const u = (x + 0.5) / width;
      const phi = (u - 0.5) * Math.PI * 2;
      const dx = Math.sin(phi) * cosTheta;
      const dz = -Math.cos(phi) * cosTheta;

      const [r, g, b] = sampleTwilightRadiance(dx, dy, dz);
      const [er, eg, eb, ee] = floatRgbToRgbe(r, g, b);
      chR[x] = er;
      chG[x] = eg;
      chB[x] = eb;
      chE[x] = ee;
    }

    // Standard Radiance new-style RLE scanline header
    body.push(2, 2, (width >> 8) & 0xff, width & 0xff);
    encodeRleChannel(chR, width, body);
    encodeRleChannel(chG, width, body);
    encodeRleChannel(chB, width, body);
    encodeRleChannel(chE, width, body);
  }

  return Buffer.concat([header, Buffer.from(body)]);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const outPath = fileURLToPath(new URL('../public/assets/twilight-env.hdr', import.meta.url));
  const buffer = buildTwilightHdrBuffer();
  await writeFile(outPath, buffer);
  console.log(`Wrote ${outPath} (${buffer.byteLength} bytes, ${ENV_WIDTH}x${ENV_HEIGHT})`);
}
