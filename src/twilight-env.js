import * as THREE from 'three';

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

const TWILIGHT_SLICE_BUDGET_MS = 8;

function nowMs() {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
}

function yieldMainThread() {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

function mix3Into(out, a, b, t) {
  out[0] = a[0] + (b[0] - a[0]) * t;
  out[1] = a[1] + (b[1] - a[1]) * t;
  out[2] = a[2] + (b[2] - a[2]) * t;
  return out;
}

function mix3(a, b, t) {
  return mix3Into([0, 0, 0], a, b, t);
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

function dot3(dx, dy, dz, v) {
  return dx * v[0] + dy * v[1] + dz * v[2];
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
const CLOUD_TINT = mix3(RIM_VIOLET, HORIZON_GLOW, 0.45);

const MOON_DIR = normalize3(0.32, 0.36, -1.0);
const KEY_DIR = normalize3(-45, 78, 38);
const RIM_VIOLET_DIR = normalize3(58, 36, -85);
const RIM_AQUA_DIR = normalize3(-65, 24, -140);

const CITY_POCKETS = [
  { dir: normalize3(0.18, 0.04, -0.98), color: MARIGOLD_WARM, power: 18, gain: 0.95 },
  { dir: normalize3(-0.78, 0.06, -0.62), color: MARIGOLD_DEEP, power: 14, gain: 0.85 },
  { dir: normalize3(0.84, 0.05, -0.54), color: HORIZON_GLOW, power: 14, gain: 0.8 },
  { dir: normalize3(-0.25, 0.03, 0.96), color: MARIGOLD_WARM, power: 16, gain: 0.78 },
];

/**
 * Evaluates art-directed linear HDR radiance for a unit sky direction (dx, dy, dz).
 * Writes into the provided `out` buffer (or allocates a new 3-element array if omitted).
 */
export function sampleTwilightRadiance(dx, dy, dz, out = [0, 0, 0]) {
  const h = dy;
  const az = Math.atan2(dx, -dz);

  // Base layered Coco twilight sky gradient matching firmament()
  mix3Into(out, HORIZON, MID_SKY, smoothstep(-0.04, 0.28, h));
  mix3Into(out, out, ZENITH, smoothstep(0.24, 0.78, h));
  mix3Into(out, out, NADIR, smoothstep(0.02, 0.48, -h));

  // Subtle ambient lift in the indigo zenith so upward-facing metals retain violet-indigo sheen
  addScaled3(out, MID_SKY, 0.32 * smoothstep(0.15, 0.9, h));

  // Dreamy orchid-magenta city bounce glow hugging the horizon mist
  const hBand = Math.exp(-Math.abs(h - 0.04) * 7.2);
  addScaled3(out, HORIZON_GLOW, hBand * 0.78 * (0.65 + 0.35 * Math.sin(az * 2.0 + 0.6)));

  // Warm marigold city-glow horizon bands (directional clusters along avenues & plazas)
  const marigoldBand = Math.exp(-Math.abs(h - 0.01) * 9.0);
  const avenuePulse =
    0.55 +
    0.28 * Math.cos(az * 3.0 - 0.4) +
    0.17 * Math.sin(az * 5.0 + 1.1) +
    0.15 * Math.max(0, Math.cos(az - 0.25));
  addScaled3(out, MARIGOLD_WARM, marigoldBand * 0.92 * avenuePulse);

  // Focused warm city-glow specular pockets near the horizon for crisp metallic reflections
  for (let i = 0; i < CITY_POCKETS.length; i++) {
    const pocket = CITY_POCKETS[i];
    const ndl = dot3(dx, dy, dz, pocket.dir);
    if (ndl > 0) {
      addScaled3(out, pocket.color, pocket.gain * ndl ** pocket.power);
    }
  }

  // Luminous violet-rose nebula cloud band at mid-elevation
  const cloudWave = 0.5 + 0.3 * Math.sin(az * 3.0 + h * 4.5) + 0.2 * Math.cos(az * 5.0 - h * 6.0);
  const cloudMask = smoothstep(0.32, 0.85, cloudWave) * Math.exp(-Math.abs(h - 0.2) * 4.2);
  addScaled3(out, CLOUD_TINT, cloudMask * 0.38);

  // Delicate shimmering cyan-magenta aurora ribbons high across the violet dome
  if (h > 0.1) {
    const wave = Math.sin(az * 3.0 + 0.8 * Math.sin(az * 2.0));
    const aur = Math.exp(-Math.abs(h - (0.38 + wave * 0.09)) * 14.0) * smoothstep(0.1, 0.34, h);
    const aurT = 0.5 + 0.5 * Math.sin(az * 2.2);
    const aurGain = aur * 0.55;
    out[0] += (AURORA_A[0] + (AURORA_B[0] - AURORA_A[0]) * aurT) * aurGain;
    out[1] += (AURORA_A[1] + (AURORA_B[1] - AURORA_A[1]) * aurT) * aurGain;
    out[2] += (AURORA_A[2] + (AURORA_B[2] - AURORA_A[2]) * aurT) * aurGain;
  }

  // Directional soft lobes matching createWorld() analytical lights for coherent IBL highlights
  const keyDot = Math.max(0, dot3(dx, dy, dz, KEY_DIR));
  addScaled3(out, KEY_WARM, 0.85 * keyDot ** 10 + 0.35 * keyDot ** 3);

  const rimVDot = Math.max(0, dot3(dx, dy, dz, RIM_VIOLET_DIR));
  addScaled3(out, RIM_VIOLET, 0.72 * rimVDot ** 8);

  const rimADot = Math.max(0, dot3(dx, dy, dz, RIM_AQUA_DIR));
  addScaled3(out, RIM_AQUA, 0.52 * rimADot ** 10);

  // Pearlescent full moon specular lobe (bounded peak to avoid blowing out bloom threshold 1.20)
  const moonDot = Math.max(0, dot3(dx, dy, dz, MOON_DIR));
  addScaled3(out, LUNAR, 1.65 * moonDot ** 64 + 0.48 * moonDot ** 12);

  // Warm plum & marigold ground bounce in the lower hemisphere so undersides aren't silhouette-black
  if (h < 0.06) {
    const lowerMask = smoothstep(0.06, -0.35, h);
    const bounceMix = 0.5 + 0.5 * Math.cos(az * 2.0 + 0.3);
    addScaled3(out, PLUM_BOUNCE, lowerMask * 0.42);
    addScaled3(out, MARIGOLD_DEEP, lowerMask * (0.18 + 0.16 * bounceMix));
  }

  // Clamp peak radiance to keep metallic reflections crisp without triggering unintended bloom
  const maxPeak = 2.6;
  out[0] = clamp(out[0], 0, maxPeak);
  out[1] = clamp(out[1], 0, maxPeak);
  out[2] = clamp(out[2], 0, maxPeak);
  return out;
}

function fillTwilightEnvRow(data, y, width, height, isFloat, one, rgb) {
  const v = (y + 0.5) / height;
  const theta = (v - 0.5) * Math.PI;
  const cosTheta = Math.cos(theta);
  const dy = Math.sin(theta);
  const rowOffset = y * width * 4;

  for (let x = 0; x < width; x++) {
    const u = (x + 0.5) / width;
    const phi = (u - 0.5) * Math.PI * 2;
    const dx = Math.sin(phi) * cosTheta;
    const dz = -Math.cos(phi) * cosTheta;
    sampleTwilightRadiance(dx, dy, dz, rgb);
    const idx = rowOffset + x * 4;
    if (isFloat) {
      data[idx] = rgb[0];
      data[idx + 1] = rgb[1];
      data[idx + 2] = rgb[2];
    } else {
      data[idx] = THREE.DataUtils.toHalfFloat(rgb[0]);
      data[idx + 1] = THREE.DataUtils.toHalfFloat(rgb[1]);
      data[idx + 2] = THREE.DataUtils.toHalfFloat(rgb[2]);
    }
    data[idx + 3] = one;
  }
}

function finalizeTwilightEnvTexture(data, width, height, type) {
  const texture = new THREE.DataTexture(data, width, height, THREE.RGBAFormat, type);
  texture.name = 'CocoTwilightEnvEquirect';
  texture.mapping = THREE.EquirectangularReflectionMapping;
  texture.colorSpace = THREE.LinearSRGBColorSpace;
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.generateMipmaps = false;
  texture.flipY = false;
  texture.needsUpdate = true;
  return texture;
}

/**
 * Synthesizes an in-memory equirectangular linear HDR DataTexture for twilight IBL.
 * Uses flipY = false so y = 0 is nadir (-PI/2) and y = height - 1 is zenith (+PI/2).
 */
export function createTwilightEnvDataTexture({
  width = ENV_WIDTH,
  height = ENV_HEIGHT,
  type = THREE.HalfFloatType,
} = {}) {
  const isFloat = type === THREE.FloatType;
  const data = isFloat ? new Float32Array(width * height * 4) : new Uint16Array(width * height * 4);
  const one = isFloat ? 1 : THREE.DataUtils.toHalfFloat(1);
  const rgb = new Float64Array(3);

  for (let y = 0; y < height; y++) {
    fillTwilightEnvRow(data, y, width, height, isFloat, one, rgb);
  }

  return finalizeTwilightEnvTexture(data, width, height, type);
}

/**
 * Asynchronously synthesizes an equirectangular linear HDR DataTexture in row-chunked
 * main-thread slices, yielding before row 0 by default so callers like createWorld()
 * are not blocked during startup.
 */
export async function createTwilightEnvDataTextureAsync({
  width = ENV_WIDTH,
  height = ENV_HEIGHT,
  type = THREE.HalfFloatType,
  sliceBudgetMs = TWILIGHT_SLICE_BUDGET_MS,
  yieldBeforeStart = true,
  isCancelled = () => false,
  yieldSlice = yieldMainThread,
} = {}) {
  if (isCancelled()) return null;
  if (yieldBeforeStart) {
    await yieldSlice();
    if (isCancelled()) return null;
  }

  const isFloat = type === THREE.FloatType;
  const data = isFloat ? new Float32Array(width * height * 4) : new Uint16Array(width * height * 4);
  const one = isFloat ? 1 : THREE.DataUtils.toHalfFloat(1);
  const rgb = new Float64Array(3);

  let sliceStart = nowMs();
  for (let y = 0; y < height; y++) {
    if (y > 0 && nowMs() - sliceStart >= sliceBudgetMs) {
      await yieldSlice();
      if (isCancelled()) return null;
      sliceStart = nowMs();
    }
    fillTwilightEnvRow(data, y, width, height, isFloat, one, rgb);
  }

  if (isCancelled()) return null;
  return finalizeTwilightEnvTexture(data, width, height, type);
}

function defaultCreatePmremGenerator(renderer) {
  return new THREE.PMREMGenerator(renderer);
}

/**
 * Synthesizes the equirectangular twilight HDR environment map in memory,
 * prefilters it once with THREE.PMREMGenerator, and manages GPU memory hygiene
 * across disposal, cancellation, and WebGL context restoration.
 */
export function createTwilightEnvironmentController({
  renderer,
  scene,
  isContextLost = () => false,
  createEnvTexture = createTwilightEnvDataTextureAsync,
  createPmremGenerator = defaultCreatePmremGenerator,
  sliceBudgetMs = TWILIGHT_SLICE_BUDGET_MS,
  yieldSlice = yieldMainThread,
  onWarn = (message, error) => console.warn(message, error),
}) {
  let renderTarget = null;
  let disposed = false;
  let generation = 0;

  function disposeRenderTarget() {
    if (!renderTarget) return;
    if (scene.environment === renderTarget.texture) {
      scene.environment = null;
    }
    renderTarget.dispose();
    renderTarget = null;
  }

  async function load() {
    if (disposed || isContextLost()) return null;
    const currentGen = ++generation;
    const isCancelled = () => disposed || currentGen !== generation || isContextLost();
    let rawTexture = null;
    let pmrem = null;
    try {
      rawTexture = await createEnvTexture({
        isCancelled,
        sliceBudgetMs,
        yieldSlice,
      });

      if (!rawTexture || isCancelled()) {
        rawTexture?.dispose?.();
        rawTexture = null;
        return null;
      }

      rawTexture.mapping = THREE.EquirectangularReflectionMapping;
      pmrem = createPmremGenerator(renderer);
      pmrem.compileEquirectangularShader?.();
      const nextTarget = pmrem.fromEquirectangular(rawTexture);

      if (isCancelled()) {
        nextTarget?.dispose?.();
        return null;
      }

      disposeRenderTarget();
      renderTarget = nextTarget;
      scene.environment = renderTarget.texture;
      return renderTarget;
    } catch (error) {
      if (!disposed && currentGen === generation) {
        onWarn?.(
          'Failed to generate twilight HDR environment map; keeping analytical lighting.',
          error,
        );
      }
      return null;
    } finally {
      rawTexture?.dispose?.();
      pmrem?.dispose?.();
    }
  }

  function reload() {
    if (disposed) return Promise.resolve(null);
    disposeRenderTarget();
    return load();
  }

  function dispose() {
    disposed = true;
    generation += 1;
    disposeRenderTarget();
  }

  return {
    load,
    reload,
    dispose,
    get renderTarget() {
      return renderTarget;
    },
    get disposed() {
      return disposed;
    },
  };
}
