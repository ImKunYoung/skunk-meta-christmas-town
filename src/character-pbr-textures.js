import {
  CircleGeometry,
  ClampToEdgeWrapping,
  DataTexture,
  LinearFilter,
  LinearMipmapLinearFilter,
  MeshBasicMaterial,
  NoColorSpace,
  RepeatWrapping,
  RGBAFormat,
  SRGBColorSpace,
  UnsignedByteType,
} from 'three';
import { applyAtmosphericFogShader } from './atmospheric-fog-shader.js';
import {
  registerCharacterPbrLifecycle,
  resetCharacterPbrLifecycleRefCount,
} from './character-pbr-lifecycle.js';
import {
  clampAnisotropy,
  getRuntimePbrAnisotropy,
  registerRuntimePbrAnisotropyListener,
} from './texture-filtering.js';

const TEX_SIZE = 64;
let activeAnisotropy = getRuntimePbrAnisotropy();

function clampByte(value) {
  return value <= 0 ? 0 : value >= 255 ? 255 : Math.round(value);
}

function hash2d(x, y, seed) {
  let n = Math.imul(x + 374761393, 668265263) ^ Math.imul(y + 1274126177, 2246822519) ^ seed;
  n = Math.imul(n ^ (n >>> 13), 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}

function createDataTexture(data, size, { colorSpace = NoColorSpace, wrap = RepeatWrapping } = {}) {
  const tex = new DataTexture(data, size, size, RGBAFormat, UnsignedByteType);
  tex.colorSpace = colorSpace;
  tex.wrapS = wrap;
  tex.wrapT = wrap;
  tex.generateMipmaps = true;
  tex.minFilter = LinearMipmapLinearFilter;
  tex.magFilter = LinearFilter;
  tex.anisotropy = activeAnisotropy;
  tex.needsUpdate = true;
  return tex;
}

function writeGrayPixel(buf, offset, value, alpha = 255) {
  const v = clampByte(value);
  buf[offset] = v;
  buf[offset + 1] = v;
  buf[offset + 2] = v;
  buf[offset + 3] = alpha;
}

function buildFabricTextures() {
  const albedo = new Uint8Array(TEX_SIZE * TEX_SIZE * 4);
  const rough = new Uint8Array(TEX_SIZE * TEX_SIZE * 4);
  const bump = new Uint8Array(TEX_SIZE * TEX_SIZE * 4);

  for (let y = 0; y < TEX_SIZE; y++) {
    for (let x = 0; x < TEX_SIZE; x++) {
      const idx = (y * TEX_SIZE + x) * 4;
      const warp = Math.sin((x / TEX_SIZE) * Math.PI * 16) * 0.5 + 0.5;
      const weft = Math.sin((y / TEX_SIZE) * Math.PI * 16) * 0.5 + 0.5;
      const cross = ((x >> 2) + (y >> 2)) & 1;
      const weave = cross ? warp * 0.72 + weft * 0.28 : weft * 0.72 + warp * 0.28;
      const grain = (hash2d(x, y, 101) - 0.5) * 0.14;

      const albedoV = 232 + (weave - 0.5) * 26 + grain * 24;
      const roughV = 196 + (1 - weave) * 46 + grain * 28;
      const bumpV = 96 + weave * 124 + grain * 30;

      writeGrayPixel(albedo, idx, albedoV);
      writeGrayPixel(rough, idx, roughV);
      writeGrayPixel(bump, idx, bumpV);
    }
  }

  return {
    map: createDataTexture(albedo, TEX_SIZE, { colorSpace: SRGBColorSpace }),
    roughnessMap: createDataTexture(rough, TEX_SIZE, { colorSpace: NoColorSpace }),
    bumpMap: createDataTexture(bump, TEX_SIZE, { colorSpace: NoColorSpace }),
  };
}

function buildBoneTextures() {
  const albedo = new Uint8Array(TEX_SIZE * TEX_SIZE * 4);
  const rough = new Uint8Array(TEX_SIZE * TEX_SIZE * 4);
  const bump = new Uint8Array(TEX_SIZE * TEX_SIZE * 4);

  for (let y = 0; y < TEX_SIZE; y++) {
    for (let x = 0; x < TEX_SIZE; x++) {
      const idx = (y * TEX_SIZE + x) * 4;
      const striation = Math.sin(((x + Math.sin(y * 0.2) * 2.2) / TEX_SIZE) * Math.PI * 10) * 0.5;
      const pore = hash2d(x, y, 202) < 0.06 ? -0.35 : 0;
      const micro = (hash2d(x, y, 211) - 0.5) * 0.18;

      const albedoV = 240 + striation * 12 + pore * 22 + micro * 16;
      const roughV = 198 - striation * 22 - pore * 42 + micro * 30;
      const bumpV = 132 + striation * 52 + pore * 85 + micro * 40;

      writeGrayPixel(albedo, idx, albedoV);
      writeGrayPixel(rough, idx, roughV);
      writeGrayPixel(bump, idx, bumpV);
    }
  }

  return {
    map: createDataTexture(albedo, TEX_SIZE, { colorSpace: SRGBColorSpace }),
    roughnessMap: createDataTexture(rough, TEX_SIZE, { colorSpace: NoColorSpace }),
    bumpMap: createDataTexture(bump, TEX_SIZE, { colorSpace: NoColorSpace }),
  };
}

function buildLeatherTextures() {
  const rough = new Uint8Array(TEX_SIZE * TEX_SIZE * 4);
  const bump = new Uint8Array(TEX_SIZE * TEX_SIZE * 4);

  for (let y = 0; y < TEX_SIZE; y++) {
    for (let x = 0; x < TEX_SIZE; x++) {
      const idx = (y * TEX_SIZE + x) * 4;
      const cx = (x % 8) / 8 - 0.5;
      const cy = (y % 8) / 8 - 0.5;
      const cellNoise = hash2d(x >> 3, y >> 3, 307);
      const dist = Math.hypot(cx + (cellNoise - 0.5) * 0.22, cy + (cellNoise - 0.5) * 0.22);
      const pebble = Math.max(0, 1 - dist * 2.1);
      const fine = (hash2d(x, y, 313) - 0.5) * 0.16;

      const roughV = 172 + (1 - pebble) * 58 + fine * 28;
      const bumpV = 78 + pebble * 145 + fine * 34;

      writeGrayPixel(rough, idx, roughV);
      writeGrayPixel(bump, idx, bumpV);
    }
  }

  return {
    roughnessMap: createDataTexture(rough, TEX_SIZE, { colorSpace: NoColorSpace }),
    bumpMap: createDataTexture(bump, TEX_SIZE, { colorSpace: NoColorSpace }),
  };
}

function buildStrawTextures() {
  const albedo = new Uint8Array(TEX_SIZE * TEX_SIZE * 4);
  const rough = new Uint8Array(TEX_SIZE * TEX_SIZE * 4);
  const bump = new Uint8Array(TEX_SIZE * TEX_SIZE * 4);

  for (let y = 0; y < TEX_SIZE; y++) {
    for (let x = 0; x < TEX_SIZE; x++) {
      const idx = (y * TEX_SIZE + x) * 4;
      const diagA = Math.sin(((x + y) / TEX_SIZE) * Math.PI * 14) * 0.5 + 0.5;
      const diagB = Math.sin(((x - y) / TEX_SIZE) * Math.PI * 14) * 0.5 + 0.5;
      const braid = ((y >> 2) & 1) === 0 ? diagA : diagB;
      const fiber = (hash2d(x, y, 409) - 0.5) * 0.2;

      const albedoV = 228 + (braid - 0.5) * 32 + fiber * 24;
      const roughV = 186 + (1 - braid) * 54 + fiber * 26;
      const bumpV = 72 + braid * 150 + fiber * 36;

      writeGrayPixel(albedo, idx, albedoV);
      writeGrayPixel(rough, idx, roughV);
      writeGrayPixel(bump, idx, bumpV);
    }
  }

  return {
    map: createDataTexture(albedo, TEX_SIZE, { colorSpace: SRGBColorSpace }),
    roughnessMap: createDataTexture(rough, TEX_SIZE, { colorSpace: NoColorSpace }),
    bumpMap: createDataTexture(bump, TEX_SIZE, { colorSpace: NoColorSpace }),
  };
}

function buildWoodTextures() {
  const albedo = new Uint8Array(TEX_SIZE * TEX_SIZE * 4);
  const rough = new Uint8Array(TEX_SIZE * TEX_SIZE * 4);
  const bump = new Uint8Array(TEX_SIZE * TEX_SIZE * 4);

  for (let y = 0; y < TEX_SIZE; y++) {
    for (let x = 0; x < TEX_SIZE; x++) {
      const idx = (y * TEX_SIZE + x) * 4;
      const warp = Math.sin((x / TEX_SIZE) * Math.PI * 4) * 2.4;
      const rings = Math.sin(((y + warp) / TEX_SIZE) * Math.PI * 12) * 0.5 + 0.5;
      const streak = hash2d(x >> 2, y, 503) * 0.35 + hash2d(x, y, 521) * 0.15;

      const albedoV = 222 + (rings - 0.5) * 38 + (streak - 0.25) * 28;
      const roughV = 166 + (1 - rings) * 62 + (streak - 0.25) * 32;
      const bumpV = 82 + rings * 130 + (streak - 0.25) * 54;

      writeGrayPixel(albedo, idx, albedoV);
      writeGrayPixel(rough, idx, roughV);
      writeGrayPixel(bump, idx, bumpV);
    }
  }

  return {
    map: createDataTexture(albedo, TEX_SIZE, { colorSpace: SRGBColorSpace }),
    roughnessMap: createDataTexture(rough, TEX_SIZE, { colorSpace: NoColorSpace }),
    bumpMap: createDataTexture(bump, TEX_SIZE, { colorSpace: NoColorSpace }),
  };
}

function buildBrushedMetalTextures() {
  const rough = new Uint8Array(TEX_SIZE * TEX_SIZE * 4);
  const bump = new Uint8Array(TEX_SIZE * TEX_SIZE * 4);

  for (let y = 0; y < TEX_SIZE; y++) {
    const rowStreak = (hash2d(0, y, 607) - 0.5) * 0.7;
    for (let x = 0; x < TEX_SIZE; x++) {
      const idx = (y * TEX_SIZE + x) * 4;
      const wave = Math.sin((x / TEX_SIZE) * Math.PI * 4 + y * 0.65) * 0.2;
      const micro = (hash2d(x, y, 619) - 0.5) * 0.18;
      const brush = rowStreak + wave + micro;

      const roughV = 148 + brush * 72;
      const bumpV = 128 + brush * 96;

      writeGrayPixel(rough, idx, roughV);
      writeGrayPixel(bump, idx, bumpV);
    }
  }

  return {
    roughnessMap: createDataTexture(rough, TEX_SIZE, { colorSpace: NoColorSpace }),
    bumpMap: createDataTexture(bump, TEX_SIZE, { colorSpace: NoColorSpace }),
  };
}

function buildContactShadowTexture() {
  const data = new Uint8Array(TEX_SIZE * TEX_SIZE * 4);
  const half = (TEX_SIZE - 1) * 0.5;

  for (let y = 0; y < TEX_SIZE; y++) {
    for (let x = 0; x < TEX_SIZE; x++) {
      const idx = (y * TEX_SIZE + x) * 4;
      const dx = (x - half) / half;
      const dy = (y - half) / half;
      const r = Math.hypot(dx, dy);
      const t = Math.max(0, Math.min(1, 1 - r));
      // Smooth cubic radial falloff to zero at disc rim
      const falloff = t * t * (3 - 2 * t) * Math.exp(-r * r * 1.15);
      const v = clampByte(falloff * 255);
      data[idx] = v;
      data[idx + 1] = v;
      data[idx + 2] = v;
      data[idx + 3] = 255;
    }
  }

  return createDataTexture(data, TEX_SIZE, {
    colorSpace: NoColorSpace,
    wrap: ClampToEdgeWrapping,
  });
}

function createContactShadowGeo() {
  return new CircleGeometry(0.36, 20);
}

function createContactShadowMat() {
  return applyAtmosphericFogShader(
    new MeshBasicMaterial({
      color: 0x0c0714,
      transparent: true,
      opacity: 0.52,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    }),
  );
}

let cachedTextures = null;
let contactShadowDisposed = false;
const rebindListeners = new Set();

export let contactShadowGeo = createContactShadowGeo();
export let contactShadowMat = createContactShadowMat();

function notifyRebindListeners(textures) {
  for (const listener of rebindListeners) {
    listener(textures);
  }
}

export function registerCharacterPbrRebindListener(listener) {
  if (typeof listener !== 'function') return () => {};
  rebindListeners.add(listener);
  if (cachedTextures) {
    listener(cachedTextures);
  }
  return () => {
    rebindListeners.delete(listener);
  };
}

function getAllCachedCharacterPbrTextures(bundle) {
  if (!bundle) return [];
  const textures = [];
  const groups = [
    bundle.fabric,
    bundle.bone,
    bundle.leather,
    bundle.straw,
    bundle.wood,
    bundle.brushedMetal,
  ];
  for (const group of groups) {
    if (group?.map) textures.push(group.map);
    if (group?.roughnessMap) textures.push(group.roughnessMap);
    if (group?.bumpMap) textures.push(group.bumpMap);
  }
  if (bundle.contactShadow) {
    textures.push(bundle.contactShadow);
  }
  return textures;
}

function syncCachedTexturesAnisotropy(bundle, anisotropy) {
  if (!bundle) return 0;
  let updated = 0;
  for (const tex of getAllCachedCharacterPbrTextures(bundle)) {
    if (tex.anisotropy !== anisotropy) {
      tex.anisotropy = anisotropy;
      tex.needsUpdate = true;
      updated += 1;
    }
  }
  return updated;
}

export function getCharacterPbrAnisotropy() {
  return activeAnisotropy;
}

export function setCharacterPbrAnisotropy(anisotropy = 1, maxAnisotropy) {
  const next =
    maxAnisotropy !== undefined
      ? clampAnisotropy(anisotropy, maxAnisotropy)
      : Number.isFinite(anisotropy)
        ? Math.max(1, anisotropy)
        : 1;
  activeAnisotropy = next;
  syncCachedTexturesAnisotropy(cachedTextures, activeAnisotropy);
  return activeAnisotropy;
}

export function getCharacterPbrTextures() {
  if (!cachedTextures) {
    if (contactShadowDisposed) {
      contactShadowGeo = createContactShadowGeo();
      contactShadowMat = createContactShadowMat();
      contactShadowDisposed = false;
    }
    cachedTextures = {
      fabric: buildFabricTextures(),
      bone: buildBoneTextures(),
      leather: buildLeatherTextures(),
      straw: buildStrawTextures(),
      wood: buildWoodTextures(),
      brushedMetal: buildBrushedMetalTextures(),
      contactShadow: buildContactShadowTexture(),
    };
    syncCachedTexturesAnisotropy(cachedTextures, activeAnisotropy);
    contactShadowMat.alphaMap = cachedTextures.contactShadow;
    contactShadowMat.needsUpdate = true;
    notifyRebindListeners(cachedTextures);
  }
  return cachedTextures;
}

export function getContactShadowResources() {
  getCharacterPbrTextures();
  return { geo: contactShadowGeo, mat: contactShadowMat };
}

export function disposeCharacterPbrTextures() {
  if (!cachedTextures && contactShadowDisposed) {
    resetCharacterPbrLifecycleRefCount();
    return;
  }
  if (cachedTextures) {
    const groups = [
      cachedTextures.fabric,
      cachedTextures.bone,
      cachedTextures.leather,
      cachedTextures.straw,
      cachedTextures.wood,
      cachedTextures.brushedMetal,
    ];
    for (const group of groups) {
      if (group.map) group.map.dispose();
      if (group.roughnessMap) group.roughnessMap.dispose();
      if (group.bumpMap) group.bumpMap.dispose();
    }
    cachedTextures.contactShadow.dispose();
    cachedTextures = null;
  }
  if (!contactShadowDisposed) {
    contactShadowMat.alphaMap = null;
    contactShadowMat.needsUpdate = true;
    contactShadowGeo.dispose();
    contactShadowMat.dispose();
    contactShadowDisposed = true;
  }
  resetCharacterPbrLifecycleRefCount();
  notifyRebindListeners(null);
}

registerCharacterPbrLifecycle({
  ensureActive: getCharacterPbrTextures,
  dispose: disposeCharacterPbrTextures,
});

registerRuntimePbrAnisotropyListener((anisotropy) => {
  setCharacterPbrAnisotropy(anisotropy);
});
