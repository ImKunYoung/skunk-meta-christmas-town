import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import {
  alebrijes as alebrijeDefs,
  clipCameraSegment,
  regionAt as defaultRegionAt,
} from '../shared/navigation.js';
import { isEnclosedLocation } from '../shared/navigation-shared.js';
import { applyAtmosphericFogShader } from './atmospheric-fog-shader.js';
import { applyFresnelRimShader, FRESNEL_RIM_PRESETS } from './fresnel-rim.js';
import { scaleParticleCount } from './graphics.js';
import { buildParticleVertexShader, createParticleShaderMaterial } from './particles.js';
import { applySurfaceTextureFiltering } from './texture-filtering.js';

export const ARCHETYPE_PROFILES = Object.freeze({
  eagle: Object.freeze({
    scale: 1.92,
    body: Object.freeze([1.05, 0.98, 1.12]),
    wing: Object.freeze([1.45, 1.0, 1.08]),
    wingSweep: 0.16,
    tail: Object.freeze([1.35, 0.85, 0.78]),
  }),
  jaguar: Object.freeze({
    scale: 1.85,
    body: Object.freeze([1.18, 1.12, 1.24]),
    wing: Object.freeze([1.18, 1.05, 1.15]),
    wingSweep: 0.12,
    tail: Object.freeze([0.92, 0.92, 1.38]),
  }),
  serpent: Object.freeze({
    scale: 1.78,
    body: Object.freeze([0.76, 0.76, 1.72]),
    wing: Object.freeze([0.95, 0.9, 0.88]),
    wingSweep: 0.28,
    tail: Object.freeze([0.85, 0.85, 1.85]),
  }),
  xolo: Object.freeze({
    scale: 1.62,
    body: Object.freeze([1.06, 1.04, 1.18]),
    wing: Object.freeze([1.12, 1.0, 0.98]),
    wingSweep: 0.2,
    tail: Object.freeze([0.78, 0.78, 1.22]),
  }),
  owl: Object.freeze({
    scale: 1.54,
    body: Object.freeze([1.22, 1.18, 0.94]),
    wing: Object.freeze([1.22, 1.05, 1.28]),
    wingSweep: 0.04,
    tail: Object.freeze([1.15, 0.9, 0.62]),
  }),
  falcon: Object.freeze({
    scale: 1.48,
    body: Object.freeze([0.88, 0.88, 1.16]),
    wing: Object.freeze([1.32, 0.95, 0.74]),
    wingSweep: 0.36,
    tail: Object.freeze([0.82, 0.8, 1.12]),
  }),
  quetzal: Object.freeze({
    scale: 1.38,
    body: Object.freeze([0.86, 0.86, 0.98]),
    wing: Object.freeze([1.08, 0.95, 0.92]),
    wingSweep: 0.14,
    tail: Object.freeze([0.68, 0.68, 2.15]),
  }),
  moth: Object.freeze({
    scale: 1.18,
    body: Object.freeze([1.02, 0.96, 0.76]),
    wing: Object.freeze([1.38, 0.9, 1.62]),
    wingSweep: -0.06,
    tail: Object.freeze([0.55, 0.55, 0.42]),
  }),
  dragonfly: Object.freeze({
    scale: 1.02,
    body: Object.freeze([0.62, 0.62, 1.34]),
    wing: Object.freeze([1.42, 0.85, 0.46]),
    wingSweep: 0.02,
    tail: Object.freeze([0.46, 0.46, 1.68]),
  }),
  hummingbird: Object.freeze({
    scale: 0.86,
    body: Object.freeze([0.82, 0.82, 0.84]),
    wing: Object.freeze([0.88, 0.85, 0.62]),
    wingSweep: 0.4,
    tail: Object.freeze([0.62, 0.62, 0.74]),
  }),
});

const DEFAULT_ARCHETYPE_PROFILE = Object.freeze({
  scale: 1.35,
  body: Object.freeze([1, 1, 1]),
  wing: Object.freeze([1, 1, 1]),
  wingSweep: 0.1,
  tail: Object.freeze([1, 1, 1]),
});

function getArchetypeProfile(archetype) {
  return ARCHETYPE_PROFILES[archetype] ?? DEFAULT_ARCHETYPE_PROFILE;
}

const MAX_SWOOP_SLOTS = 4;
const TRAIL_LAG_BASE = 0.08;
const TRAIL_LAG_SPAN = 2.1;
const TRAIL_MAX_LAG = TRAIL_LAG_BASE + TRAIL_LAG_SPAN;
const MAX_SWOOP_RANGE = 135;
const TARGET_SWOOP_SPEED = 24;
const MAX_SWOOP_SPEED = 32;
const SWOOP_CLEARANCE_RADIUS = 1.2;
const SWOOP_CLEARANCE_MARGIN = 1.5;
const SIGHTING_LOS_RADIUS = 0.12;
const SWOOP_ARC_SAMPLES = 36;
const MAX_CLEARANCE_STEPS = 20;
const EMOTE_COOLDOWN = 7;
const EMOTE_REACTIONS = new Set(['wave', 'clap', 'cheer', 'heart']);
const WORLD_EVENT_COOLDOWN = 8;
const WORLD_EVENT_SWOOP_LIMITS = Object.freeze({
  concert_finale: 2,
  shrine_lanterns: 2,
  firework_festive: 1,
  firework_warm: 1,
  lanterns: 1,
  trolley: 1,
  cablecar: 1,
});

const ALEBRIJE_TEX_SIZE = 128;

function clampByte(value) {
  return value <= 0 ? 0 : value >= 255 ? 255 : Math.round(value);
}

function smoothstep(edge0, edge1, x) {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

function wrapUnit(value) {
  return ((value % 1) + 1) % 1;
}

function wrapDelta(a, b) {
  const d = Math.abs(wrapUnit(a) - wrapUnit(b));
  return d > 0.5 ? 1 - d : d;
}

function hash2d(x, y, seed) {
  let n = Math.imul(x + 374761393, 668265263) ^ Math.imul(y + 1274126177, 2246822519) ^ seed;
  n = Math.imul(n ^ (n >>> 13), 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}

function writeGrayPixel(buf, offset, value) {
  const v = clampByte(value);
  buf[offset] = v;
  buf[offset + 1] = v;
  buf[offset + 2] = v;
  buf[offset + 3] = 255;
}

function createAlebrijeDataTexture(data, size, colorSpace = THREE.NoColorSpace) {
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.colorSpace = colorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

function buildAlebrijeBodyTextures(size = ALEBRIJE_TEX_SIZE) {
  const byteLen = size * size * 4;
  const albedo = new Uint8Array(byteLen);
  const rough = new Uint8Array(byteLen);
  const bump = new Uint8Array(byteLen);
  const emissive = new Uint8Array(byteLen);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const idx = (y * size + x) * 4;

      const grain = (hash2d(x, y, 701) - 0.5) * 0.14;
      const carve = Math.sin((u * 6 + Math.sin(v * Math.PI * 4) * 0.32) * Math.PI * 2) * 0.5 + 0.5;

      // Wavy Oaxacan folk-art chevron stripes along body length
      const waveV = wrapUnit(v * 4 + Math.sin(u * Math.PI * 4) * 0.16);
      const stripeDist = Math.abs(waveV - 0.5);
      const stripeBand = 1 - smoothstep(0.09, 0.155, stripeDist);
      const stripeGlow = 1 - smoothstep(0.022, 0.056, stripeDist);
      const stripeGroove = 1 - smoothstep(0.008, 0.036, Math.abs(stripeDist - 0.155));

      // Beaded puntillismo dot rows nestled between stripes
      const dotU = wrapUnit(u * 8) - 0.5;
      const dotV = wrapUnit(waveV + 0.5) - 0.5;
      const dDot = Math.hypot(dotU * 0.5, dotV);
      const dotPaint = 1 - smoothstep(0.085, 0.135, dDot);
      const dotGlow = 1 - smoothstep(0.045, 0.088, dDot);

      // Folk-art eye-spot rosettes on the flanks
      const eye1 = Math.hypot(wrapDelta(u, 0.25), wrapDelta(v, 0.5));
      const eye2 = Math.hypot(wrapDelta(u, 0.75), wrapDelta(v, 0.5));
      const eyeDist = Math.min(eye1, eye2);
      const eyeRing = 1 - smoothstep(0.014, 0.028, Math.abs(eyeDist - 0.082));
      const eyePupil = 1 - smoothstep(0.022, 0.042, eyeDist);
      const eyeHalo = 1 - smoothstep(0.075, 0.125, eyeDist);

      const markingPaint = Math.max(stripeBand, dotPaint, eyeRing, eyePupil);
      const emissiveMask = Math.max(stripeGlow * 0.88, dotGlow * 0.94, eyeRing * 0.86, eyePupil);

      const baseHide = 138 + carve * 28 - stripeGroove * 28 - eyeHalo * 24 + grain * 24;
      const albedoV = baseHide * (1 - markingPaint * 0.72) + 240 * (markingPaint * 0.72);
      const baseRough = 178 + (1 - carve) * 34 + stripeGroove * 22 + grain * 20;
      const roughV = baseRough * (1 - markingPaint * 0.78) + 46 * (markingPaint * 0.78);
      const bumpV =
        106 +
        carve * 32 -
        stripeGroove * 54 +
        grain * 24 +
        stripeBand * 44 +
        dotPaint * 84 +
        eyeRing * 64 +
        eyePupil * 76;
      const emissiveV = emissiveMask > 0.08 ? smoothstep(0.08, 0.72, emissiveMask) * 255 : 0;

      writeGrayPixel(albedo, idx, albedoV);
      writeGrayPixel(rough, idx, roughV);
      writeGrayPixel(bump, idx, bumpV);
      writeGrayPixel(emissive, idx, emissiveV);
    }
  }

  return {
    map: createAlebrijeDataTexture(albedo, size, THREE.SRGBColorSpace),
    roughnessMap: createAlebrijeDataTexture(rough, size, THREE.NoColorSpace),
    bumpMap: createAlebrijeDataTexture(bump, size, THREE.NoColorSpace),
    emissiveMap: createAlebrijeDataTexture(emissive, size, THREE.NoColorSpace),
  };
}

function buildAlebrijeWingTextures(size = ALEBRIJE_TEX_SIZE) {
  const byteLen = size * size * 4;
  const albedo = new Uint8Array(byteLen);
  const rough = new Uint8Array(byteLen);
  const bump = new Uint8Array(byteLen);
  const emissive = new Uint8Array(byteLen);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const idx = (y * size + x) * 4;

      const grain = (hash2d(x, y, 809) - 0.5) * 0.14;
      const feather =
        Math.sin((v * 10 + Math.sin(u * Math.PI * 2) * 0.45) * Math.PI * 2) * 0.5 + 0.5;

      // Sweeping luminous wing/tail veins along span
      const veinPhase = wrapUnit(v * 5 + Math.sin(u * Math.PI * 2) * 0.22);
      const veinDist = Math.abs(veinPhase - 0.5);
      const veinRidge = 1 - smoothstep(0.038, 0.105, veinDist);
      const veinGlow = 1 - smoothstep(0.014, 0.046, veinDist);
      const veinGroove = 1 - smoothstep(0.008, 0.032, Math.abs(veinDist - 0.105));

      // Oaxacan dot accents between veins
      const dotU = wrapUnit(u * 6) - 0.5;
      const dotV = wrapUnit(veinPhase + 0.5) - 0.5;
      const dDot = Math.hypot(dotU * 0.55, dotV * 0.65);
      const dotPaint = 1 - smoothstep(0.085, 0.135, dDot);
      const dotGlow = 1 - smoothstep(0.042, 0.086, dDot);

      // Bold wing/tail eye-spots (ocelli)
      const eye1 = Math.hypot(wrapDelta(u, 0.68), wrapDelta(v, 0.34));
      const eye2 = Math.hypot(wrapDelta(u, 0.68), wrapDelta(v, 0.72));
      const eyeDist = Math.min(eye1, eye2);
      const eyeRing = 1 - smoothstep(0.015, 0.03, Math.abs(eyeDist - 0.102));
      const eyePupil = 1 - smoothstep(0.026, 0.048, eyeDist);
      const eyeHalo = 1 - smoothstep(0.095, 0.145, eyeDist);

      const markingPaint = Math.max(veinRidge, dotPaint, eyeRing, eyePupil);
      const emissiveMask = Math.max(veinGlow * 0.85, dotGlow * 0.92, eyeRing * 0.9, eyePupil);

      const baseMembrane = 132 + feather * 30 - veinGroove * 26 - eyeHalo * 26 + grain * 24;
      const albedoV = baseMembrane * (1 - markingPaint * 0.74) + 244 * (markingPaint * 0.74);
      const baseRough = 172 + (1 - feather) * 38 + veinGroove * 24 + grain * 20;
      const roughV = baseRough * (1 - markingPaint * 0.8) + 42 * (markingPaint * 0.8);
      const bumpV =
        102 +
        feather * 34 -
        veinGroove * 52 +
        grain * 24 +
        veinRidge * 52 +
        dotPaint * 78 +
        eyeRing * 68 +
        eyePupil * 80;
      const emissiveV = emissiveMask > 0.08 ? smoothstep(0.08, 0.68, emissiveMask) * 255 : 0;

      writeGrayPixel(albedo, idx, albedoV);
      writeGrayPixel(rough, idx, roughV);
      writeGrayPixel(bump, idx, bumpV);
      writeGrayPixel(emissive, idx, emissiveV);
    }
  }

  return {
    map: createAlebrijeDataTexture(albedo, size, THREE.SRGBColorSpace),
    roughnessMap: createAlebrijeDataTexture(rough, size, THREE.NoColorSpace),
    bumpMap: createAlebrijeDataTexture(bump, size, THREE.NoColorSpace),
    emissiveMap: createAlebrijeDataTexture(emissive, size, THREE.NoColorSpace),
  };
}

function createAlebrijeMaterial(emissiveIntensity, textures) {
  const material = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    emissive: 0xffffff,
    emissiveIntensity,
    roughness: 1.0,
    map: textures.map,
    roughnessMap: textures.roughnessMap,
    bumpMap: textures.bumpMap,
    bumpScale: 0.04,
    emissiveMap: textures.emissiveMap,
  });
  material.customProgramCacheKey = () => 'alebrije-emissive-vcolor';
  material.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <emissivemap_fragment>',
      '#include <emissivemap_fragment>\n#if defined( USE_COLOR ) || defined( USE_INSTANCING_COLOR )\n  totalEmissiveRadiance *= vColor.rgb;\n#endif',
    );
  };
  return applyFresnelRimShader(applyAtmosphericFogShader(material), FRESNEL_RIM_PRESETS.alebrije);
}

const FALLBACK_ALEBRIJE_ORBITS = [
  ['jaguar', 0, 26, -78, 32, 24, 0.24, 4.6, 0x35fff4, 0xff42cc],
  ['owl', 118, 36, -122, 38, 32, 0.21, 4.2, 0xc8ff35, 0x45f2ff],
  ['hummingbird', -110, 30, -115, 42, 34, 0.19, 7.4, 0xff6ee8, 0xffcb3d],
  ['serpent', 0, 40, -315, 48, 38, 0.18, 3.8, 0x5ef7f2, 0xa678ff],
  ['dragonfly', -92, 38, -342, 45, 35, 0.22, 6.8, 0xff9238, 0xff3dc6],
  ['moth', 145, 42, -375, 46, 36, 0.2, 5.8, 0x62ff9e, 0xff48c4],
  ['eagle', 0, 46, -465, 52, 34, 0.23, 3.5, 0xffd04d, 0x4df2ff],
  ['quetzal', 48, 24, -34, 44, 22, 0.26, 6.2, 0xff48c4, 0x6bff4d],
  ['falcon', -196, 34, -216, 42, 36, 0.23, 5.4, 0x3da5ff, 0xff8c42],
  ['xolo', 184, 35, -212, 40, 34, 0.21, 4.9, 0xff5ca8, 0x45ffcb],
  ['moth', -32, 36, -195, 46, 48, 0.2, 5.5, 0xffaa00, 0x45fff4],
  ['quetzal', 52, 36, -195, 46, 52, 0.21, 6.0, 0x45fff4, 0xff5e8a],
  ['owl', 0, 48, -563, 36, 30, 0.21, 4.0, 0x5c8cff, 0xd9487b],
  ['dragonfly', -298, 32, -236, 34, 28, 0.24, 6.6, 0x7ce8ff, 0xffbe55],
];

/**
 * Radiant Neon-Winged Alebrijes soaring gracefully through the glowing Coco purple sky!
 */
export function createSoaringAlebrijes(scene, defs = alebrijeDefs, options = {}) {
  const clipSegment =
    typeof options?.clipSegment === 'function' ? options.clipSegment : clipCameraSegment;
  const regionAtFn = typeof options?.regionAt === 'function' ? options.regionAt : defaultRegionAt;
  function isPositionEnclosed(x, north, floor = 0) {
    const region = regionAtFn(x, north, Number.isFinite(floor) ? floor : 0);
    const regionName = region?.[0] ?? '';
    return isEnclosedLocation({ regionName });
  }
  let specs =
    Array.isArray(defs) && defs.length > 0
      ? defs
      : FALLBACK_ALEBRIJE_ORBITS.map(
          ([archetype, cx, cy, cz, rx, rz, speed, wingBeatRate, colA, colB], i) => ({
            id: `alebrije-${i}`,
            archetype,
            cx,
            cy,
            cz,
            rx,
            rz,
            speed,
            wingBeatRate,
            colA,
            colB,
          }),
        );
  const count = specs.length;

  const torsoGeo = new THREE.ConeGeometry(0.42, 2.4, 6);
  torsoGeo.rotateX(Math.PI / 2);
  const headGeo = new THREE.SphereGeometry(0.28, 6, 5);
  headGeo.scale(0.95, 0.9, 1.15);
  headGeo.translate(0, 0.08, 1.12);
  const snoutGeo = new THREE.ConeGeometry(0.14, 0.56, 5);
  snoutGeo.rotateX(Math.PI / 2);
  snoutGeo.translate(0, 0.04, 1.56);
  const crestGeo = new THREE.ConeGeometry(0.14, 0.52, 4);
  crestGeo.rotateX(-0.35);
  crestGeo.translate(0, 0.36, 0.92);
  const bodyParts = [torsoGeo, headGeo, snoutGeo, crestGeo];
  let bodyGeo;
  try {
    bodyGeo = mergeGeometries(bodyParts, false);
    if (!bodyGeo) {
      throw new Error('Failed to merge alebrije body geometries');
    }
  } finally {
    for (const part of bodyParts) {
      part.dispose();
    }
  }
  const wingGeo = new THREE.BoxGeometry(2.6, 0.08, 1.15);
  wingGeo.translate(1.3, 0, 0);
  const tailGeo = new THREE.ConeGeometry(0.18, 2.2, 5);
  tailGeo.rotateX(-Math.PI / 2);
  tailGeo.translate(0, 0, -1.1);

  const bodyTextures = buildAlebrijeBodyTextures();
  const wingTextures = buildAlebrijeWingTextures();
  const ownedTextures = [
    bodyTextures.map,
    bodyTextures.roughnessMap,
    bodyTextures.bumpMap,
    bodyTextures.emissiveMap,
    wingTextures.map,
    wingTextures.roughnessMap,
    wingTextures.bumpMap,
    wingTextures.emissiveMap,
  ];
  function setAnisotropy(nextAnisotropy, maxAnisotropy) {
    let updated = 0;
    for (const tex of ownedTextures) {
      if (applySurfaceTextureFiltering(tex, nextAnisotropy, maxAnisotropy)) {
        updated += 1;
      }
    }
    return updated;
  }
  setAnisotropy(options?.anisotropy, options?.maxAnisotropy);

  const matA = createAlebrijeMaterial(1.25, bodyTextures);
  const matB = createAlebrijeMaterial(1.4, wingTextures);

  const bodies = new THREE.InstancedMesh(bodyGeo, matA, count);
  const wings = new THREE.InstancedMesh(wingGeo, matB, count * 2);
  const tails = new THREE.InstancedMesh(tailGeo, matB, count);

  for (const batch of [bodies, wings, tails]) {
    batch.frustumCulled = false;
    batch.matrixAutoUpdate = false;
    batch.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  }

  const color = new THREE.Color();
  const flock = [];
  const flockById = new Map();
  const positionScratch = { id: '', x: 0, north: 0, floor: 0 };
  for (let i = 0; i < count; i++) {
    const s = specs[i];
    const profile = getArchetypeProfile(s.archetype);
    bodies.setColorAt(i, color.setHex(s.colA));
    color.setHex(s.colB);
    wings.setColorAt(i * 2, color);
    wings.setColorAt(i * 2 + 1, color);
    tails.setColorAt(i, color);
    const member = {
      s,
      phase: i * 1.13,
      wingPhase: i * 1.13,
      profile,
      scale: profile.scale,
      x: s.cx + s.rx,
      y: s.cy,
      z: s.cz,
      swoop: null,
      trailSwoop: null,
      emoteCooldownUntil: -Infinity,
    };
    flock.push(member);
    if (s.id) flockById.set(s.id, member);
  }

  if (bodies.instanceColor) bodies.instanceColor.needsUpdate = true;
  if (wings.instanceColor) wings.instanceColor.needsUpdate = true;
  if (tails.instanceColor) tails.instanceColor.needsUpdate = true;

  const stardust = createAlebrijeStardust(specs);
  scene.add(bodies, wings, tails, stardust.points);

  const bodyHelper = new THREE.Object3D();
  bodyHelper.rotation.order = 'YXZ';
  const wingHelper = new THREE.Object3D();
  const tailHelper = new THREE.Object3D();
  const childMatrix = new THREE.Matrix4();
  const pPrev = new THREE.Vector3();
  const pNow = new THREE.Vector3();
  const pNext = new THREE.Vector3();
  const pArcA = new THREE.Vector3();
  const pArcB = new THREE.Vector3();
  const actorCooldowns = new Map();
  const worldEventCooldowns = new Map();
  let lastTime = Number.NaN;
  let reactionClock = 0;

  function samplePos(f, t, out) {
    const s = f.s;
    const a = t * s.speed + f.phase;
    let x = s.cx + Math.cos(a) * s.rx;
    let z = s.cz + Math.sin(a) * s.rz;
    let y = s.cy + Math.sin(a * 2.0 + f.phase) * 3.8;
    const sw = f.swoop;
    if (sw) {
      const u = THREE.MathUtils.clamp((t - sw.startTime) / sw.duration, 0, 1);
      const w = Math.sin(Math.PI * u);
      const blend = w * w;
      const flare = u > 0.45 ? Math.sin(((u - 0.45) / 0.55) * Math.PI) * 4.5 : 0;
      const clearanceLift = sw.clearanceLift ? sw.clearanceLift * w : 0;
      x += (sw.tx - x) * blend;
      z += (sw.tz - z) * blend;
      y += (sw.ty - y) * blend + flare * blend + clearanceLift;
    }
    return out.set(x, y, z);
  }

  function measurePeakSwoopSpeed(f) {
    const sw = f.swoop;
    if (!sw || sw.duration <= 0) return 0;
    const dt = sw.duration / SWOOP_ARC_SAMPLES;
    let peak = 0;
    samplePos(f, sw.startTime, pArcA);
    for (let step = 1; step <= SWOOP_ARC_SAMPLES; step++) {
      samplePos(f, sw.startTime + step * dt, pArcB);
      const speed = pArcB.distanceTo(pArcA) / dt;
      if (speed > peak) peak = speed;
      pArcA.copy(pArcB);
    }
    return peak;
  }

  function ensureSwoopSpeedLimit(f) {
    const sw = f.swoop;
    if (!sw) return;
    for (let pass = 0; pass < 4; pass++) {
      const peak = measurePeakSwoopSpeed(f);
      if (peak <= MAX_SWOOP_SPEED) break;
      sw.duration *= peak / (MAX_SWOOP_SPEED * 0.92);
    }
  }

  function ensureSwoopClearance(f) {
    const sw = f.swoop;
    if (!sw) return;
    let lifted = false;
    for (let iter = 0; iter < MAX_CLEARANCE_STEPS; iter++) {
      const dt = sw.duration / SWOOP_ARC_SAMPLES;
      let hitU = -1;
      samplePos(f, sw.startTime, pArcA);
      for (let step = 1; step <= SWOOP_ARC_SAMPLES; step++) {
        samplePos(f, sw.startTime + step * dt, pArcB);
        const frac = clipSegment(
          pArcA.x,
          -pArcA.z,
          pArcA.y,
          pArcB.x,
          -pArcB.z,
          pArcB.y,
          SWOOP_CLEARANCE_RADIUS,
        );
        if (frac < 1) {
          hitU = (step - 1 + frac) / SWOOP_ARC_SAMPLES;
          break;
        }
        pArcA.copy(pArcB);
      }
      if (hitU < 0) break;
      lifted = true;
      const w = Math.sin(Math.PI * hitU);
      const blend = w * w;
      if (blend >= 0.45) {
        sw.ty += 2.2;
      } else {
        sw.ty += 1.4;
        sw.clearanceLift += 2.4;
      }
    }
    if (lifted) {
      sw.ty += SWOOP_CLEARANCE_MARGIN;
    }
  }

  function update(time, realDt = 0) {
    const dtReal = Number.isFinite(realDt) && realDt > 0 ? realDt : 0;
    if (dtReal > 0) {
      reactionClock += dtReal;
    } else if (Number.isFinite(lastTime) && time > lastTime) {
      reactionClock += time - lastTime;
    } else if (!Number.isFinite(lastTime) && Number.isFinite(time) && time > 0) {
      reactionClock = time;
    }
    if (time === lastTime) {
      if (dtReal <= 0) return;
      let expiredSwoop = false;
      let expiredTrail = false;
      for (let i = 0; i < count; i++) {
        const f = flock[i];
        const sw = f.swoop;
        if (sw) {
          sw.elapsedReal += dtReal;
          if (sw.elapsedReal >= sw.duration) {
            f.trailSwoop = sw.elapsedReal < sw.duration + TRAIL_MAX_LAG ? sw : null;
            f.swoop = null;
            expiredSwoop = true;
          }
        } else if (f.trailSwoop) {
          const tsw = f.trailSwoop;
          tsw.elapsedReal += dtReal;
          if (tsw.elapsedReal >= tsw.duration + TRAIL_MAX_LAG) {
            f.trailSwoop = null;
            expiredTrail = true;
          }
        }
      }
      if (!expiredSwoop) {
        if (expiredTrail) {
          stardust.syncSwoops(flock);
        }
        if (stardust.hasActiveBurst()) {
          stardust.update(time, reactionClock);
        }
        return;
      }
    }
    const dtTime =
      Number.isFinite(lastTime) && Number.isFinite(time) && time > lastTime ? time - lastTime : 0;
    lastTime = time;
    const eps = 0.05;

    for (let i = 0; i < count; i++) {
      const f = flock[i];
      let swoopBoost = 0;
      if (f.trailSwoop) {
        const trailElapsed = time - f.trailSwoop.startTime;
        if (dtReal > 0) {
          f.trailSwoop.elapsedReal = Math.max(
            f.trailSwoop.elapsedReal + dtReal,
            Math.max(0, trailElapsed),
          );
        } else if (trailElapsed > 0) {
          f.trailSwoop.elapsedReal = Math.max(f.trailSwoop.elapsedReal, trailElapsed);
        }
        if (trailElapsed >= f.trailSwoop.duration + TRAIL_MAX_LAG) {
          f.trailSwoop = null;
        }
      }
      if (f.swoop) {
        const elapsed = time - f.swoop.startTime;
        const u = elapsed / f.swoop.duration;
        if (dtReal > 0) {
          f.swoop.elapsedReal = Math.max(f.swoop.elapsedReal + dtReal, Math.max(0, elapsed));
        } else if (elapsed > 0) {
          f.swoop.elapsedReal = Math.max(f.swoop.elapsedReal, elapsed);
        }
        if (u >= 1) {
          f.trailSwoop = elapsed < f.swoop.duration + TRAIL_MAX_LAG ? f.swoop : null;
          f.swoop = null;
        } else if (u >= 0) {
          swoopBoost = Math.sin(Math.PI * u);
          if (u >= 0.42 && !f.swoop.burstEmitted) {
            f.swoop.burstEmitted = true;
            samplePos(f, time, pNow);
            stardust.burst(pNow.x, pNow.y, pNow.z, f.s.colA, f.s.colB, 16);
          }
        }
      }

      samplePos(f, time, pNow);
      samplePos(f, time - eps, pPrev);
      samplePos(f, time + eps, pNext);
      f.x = pNow.x;
      f.y = pNow.y;
      f.z = pNow.z;

      const vx = (pNext.x - pPrev.x) / (2 * eps);
      const vy = (pNext.y - pPrev.y) / (2 * eps);
      const vz = (pNext.z - pPrev.z) / (2 * eps);
      const ax = (pNext.x - 2 * pNow.x + pPrev.x) / (eps * eps);
      const az = (pNext.z - 2 * pNow.z + pPrev.z) / (eps * eps);
      const horiz = Math.hypot(vx, vz) || 1e-4;
      const pitch = THREE.MathUtils.clamp(-Math.atan2(vy, horiz), -0.55, 0.55);
      const bank = THREE.MathUtils.clamp(
        ((vx * az - vz * ax) / (horiz * horiz + 1e-4)) * 0.9,
        -0.52,
        0.52,
      );

      const { scale, body, wing, wingSweep, tail } = f.profile;

      bodyHelper.position.copy(pNow);
      bodyHelper.rotation.set(pitch, Math.atan2(vx, vz), bank);
      bodyHelper.scale.set(scale * body[0], scale * body[1], scale * body[2]);
      bodyHelper.updateMatrix();
      bodies.setMatrixAt(i, bodyHelper.matrix);

      const flapRate = (f.s.wingBeatRate ?? 5.2) * (1 + swoopBoost * 0.45);
      f.wingPhase = (f.wingPhase + flapRate * dtTime) % (Math.PI * 2);
      const flap = Math.sin(f.wingPhase) * (0.58 + swoopBoost * 0.14);
      wingHelper.scale.set(wing[0], wing[1], wing[2]);
      wingHelper.rotation.set(0, wingSweep, flap);
      wingHelper.updateMatrix();
      childMatrix.multiplyMatrices(bodyHelper.matrix, wingHelper.matrix);
      wings.setMatrixAt(i * 2, childMatrix);

      // Mirror right wing with a (PI - wingSweep) Y-rotation (det > 0) instead of negative X scale.
      wingHelper.rotation.set(0, Math.PI - wingSweep, flap);
      wingHelper.updateMatrix();
      childMatrix.multiplyMatrices(bodyHelper.matrix, wingHelper.matrix);
      wings.setMatrixAt(i * 2 + 1, childMatrix);

      // Pivot tail at body rear (0, 0, -1.2 * body[2]) in uniform-scaled body frame to prevent shear.
      bodyHelper.scale.set(scale, scale, scale);
      bodyHelper.updateMatrix();
      tailHelper.position.set(0, 0, -1.2 * body[2]);
      tailHelper.rotation.set(
        Math.sin(time * 3.1 + f.phase) * 0.12,
        Math.sin(time * 4.4 + f.phase) * 0.24,
        0,
      );
      tailHelper.scale.set(tail[0], tail[1], tail[2]);
      tailHelper.updateMatrix();
      childMatrix.multiplyMatrices(bodyHelper.matrix, tailHelper.matrix);
      tails.setMatrixAt(i, childMatrix);
    }

    bodies.instanceMatrix.needsUpdate = true;
    wings.instanceMatrix.needsUpdate = true;
    tails.instanceMatrix.needsUpdate = true;
    stardust.syncSwoops(flock);
    stardust.update(time, reactionClock);
  }

  function triggerSwoop(x, north, floor = 0, options = {}) {
    const reducedMotion = Boolean(options?.reducedMotion);
    let occupiedSlots = 0;
    for (let i = 0; i < flock.length; i++) {
      if (flock[i].swoop || flock[i].trailSwoop) occupiedSlots += 1;
    }
    const maxNew = reducedMotion ? 2 : Math.min(2, MAX_SWOOP_SLOTS - occupiedSlots);
    if (maxNew <= 0) return [];

    const tz = -north;
    const ty = Math.max(floor + 6.5, 8.5);
    const ranked = [];
    for (let idx = 0; idx < flock.length; idx++) {
      const f = flock[idx];
      if (!reducedMotion && (f.swoop || f.trailSwoop)) continue;
      ranked.push({ idx, dist: Math.hypot(f.x - x, f.z - tz) });
    }
    if (ranked.length === 0) return [];
    ranked.sort((a, b) => a.dist - b.dist);
    const inRange = ranked.filter((r) => r.dist <= MAX_SWOOP_RANGE);
    const chosen = inRange.length > 0 ? inRange.slice(0, maxNew) : ranked.slice(0, 1);
    if (reducedMotion) {
      stardust.update(Number.isFinite(lastTime) ? lastTime : 0, reactionClock);
      const triggered = [];
      for (let k = 0; k < chosen.length; k++) {
        const { idx } = chosen[k];
        const f = flock[idx];
        stardust.burst(f.x, f.y, f.z, f.s.colA, f.s.colB, 16);
        triggered.push(f.s.id ?? idx);
      }
      return triggered;
    }
    const startTime = Number.isFinite(lastTime) ? lastTime : 0;
    const triggered = [];
    for (let k = 0; k < chosen.length; k++) {
      const { idx, dist } = chosen[k];
      const f = flock[idx];
      const minDuration = 5.2 + k * 0.6;
      const duration = Math.max(minDuration, (Math.PI * dist) / TARGET_SWOOP_SPEED + k * 0.6);
      f.swoop = {
        startTime,
        duration,
        elapsedReal: 0,
        tx: x + (k === 0 ? -3.5 : 3.5),
        ty: ty + k * 2.2,
        tz: tz + (k === 0 ? -2.5 : 2.5),
        clearanceLift: 0,
        burstEmitted: false,
      };
      ensureSwoopSpeedLimit(f);
      ensureSwoopClearance(f);
      ensureSwoopSpeedLimit(f);
      triggered.push(f.s.id ?? idx);
    }
    stardust.syncSwoops(flock);
    return triggered;
  }

  function reactToEmote(emote, x, north, floor = 0, options = {}) {
    if (!EMOTE_REACTIONS.has(emote) || !Number.isFinite(x + north + floor)) return null;
    if (
      options?.enclosed === true ||
      (options?.enclosed !== false && isPositionEnclosed(x, north, floor))
    ) {
      return null;
    }
    const actorKey =
      options?.actorId !== undefined && options?.actorId !== null
        ? String(options.actorId)
        : 'local';
    if ((actorCooldowns.get(actorKey) ?? -Infinity) > reactionClock) return null;

    const tz = -north;
    let occupiedSlots = 0;
    let activeEmoteSwoops = 0;
    let bestIdx = -1;
    let bestDist = Infinity;
    for (let i = 0; i < flock.length; i++) {
      const f = flock[i];
      if (f.swoop || f.trailSwoop) {
        occupiedSlots += 1;
        if (f.swoop?.fromEmote) activeEmoteSwoops += 1;
        continue;
      }
      if (f.emoteCooldownUntil > reactionClock) continue;
      const dist = Math.hypot(f.x - x, f.z - tz);
      if (dist <= MAX_SWOOP_RANGE && dist < bestDist) {
        bestDist = dist;
        bestIdx = i;
      }
    }
    if (bestIdx < 0) return null;

    if (actorCooldowns.size > 32) {
      for (const [key, until] of actorCooldowns) {
        if (until <= reactionClock) actorCooldowns.delete(key);
      }
    }

    const f = flock[bestIdx];
    const cooldownUntil = reactionClock + EMOTE_COOLDOWN;
    actorCooldowns.set(actorKey, cooldownUntil);
    f.emoteCooldownUntil = cooldownUntil;

    const reducedMotion = Boolean(options?.reducedMotion);
    const wantsSwoop =
      !reducedMotion &&
      activeEmoteSwoops < 2 &&
      occupiedSlots < MAX_SWOOP_SLOTS &&
      (emote === 'wave' || emote === 'cheer');
    if (wantsSwoop) {
      const startTime = Number.isFinite(lastTime) ? lastTime : 0;
      const duration = Math.max(4.6, (Math.PI * bestDist) / TARGET_SWOOP_SPEED);
      f.swoop = {
        startTime,
        duration,
        elapsedReal: 0,
        tx: x,
        ty: Math.max(floor + 6.5, 8.5),
        tz,
        clearanceLift: 0,
        burstEmitted: false,
        fromEmote: true,
      };
      ensureSwoopSpeedLimit(f);
      ensureSwoopClearance(f);
      ensureSwoopSpeedLimit(f);
      stardust.syncSwoops(flock);
      return {
        id: f.s.id ?? bestIdx,
        type: 'swoop',
        emote,
        archetype: f.s.archetype ?? null,
        x: f.x,
        y: f.y,
        north: -f.z,
      };
    }

    stardust.update(Number.isFinite(lastTime) ? lastTime : 0, reactionClock);
    stardust.burst(f.x, f.y, f.z, f.s.colA, f.s.colB, emote === 'heart' ? 20 : 16);
    return {
      id: f.s.id ?? bestIdx,
      type: 'stardust',
      emote,
      archetype: f.s.archetype ?? null,
      x: f.x,
      y: f.y,
      north: -f.z,
    };
  }

  function reactToWorldEvent(kind, x, north, floor = 0, options = {}) {
    if (
      typeof kind !== 'string' ||
      !Object.hasOwn(WORLD_EVENT_SWOOP_LIMITS, kind) ||
      !Number.isFinite(x + north + floor)
    ) {
      return null;
    }
    if (
      options?.enclosed === true ||
      (options?.enclosed !== false && isPositionEnclosed(x, north, floor))
    ) {
      return null;
    }
    const sourceKey =
      options?.sourceId !== undefined && options?.sourceId !== null
        ? String(options.sourceId)
        : `${kind}:${Math.round(x / 4)}:${Math.round(north / 4)}:${Math.round(floor / 2)}`;
    if ((worldEventCooldowns.get(sourceKey) ?? -Infinity) > reactionClock) return null;

    const tz = -north;
    let occupiedSlots = 0;
    const freeCandidates = [];
    const burstCandidates = [];
    for (let i = 0; i < flock.length; i++) {
      const f = flock[i];
      const busy = Boolean(f.swoop || f.trailSwoop);
      if (busy) occupiedSlots += 1;
      const dist = Math.hypot(f.x - x, f.z - tz);
      if (dist <= MAX_SWOOP_RANGE) {
        const entry = { idx: i, dist };
        burstCandidates.push(entry);
        if (!busy) freeCandidates.push(entry);
      }
    }
    if (burstCandidates.length === 0) return null;

    if (worldEventCooldowns.size > 64) {
      for (const [key, until] of worldEventCooldowns) {
        if (until <= reactionClock) worldEventCooldowns.delete(key);
      }
    }

    const maxForKind = WORLD_EVENT_SWOOP_LIMITS[kind];
    const reducedMotion = Boolean(options?.reducedMotion);
    const availableSlots = Math.max(0, MAX_SWOOP_SLOTS - occupiedSlots);
    const swoopCount = reducedMotion ? 0 : Math.min(maxForKind, availableSlots);

    if (swoopCount > 0 && freeCandidates.length > 0) {
      freeCandidates.sort((a, b) => a.dist - b.dist);
      const chosen = freeCandidates.slice(0, swoopCount);
      const startTime = Number.isFinite(lastTime) ? lastTime : 0;
      const ty = Math.max(floor + 6.5, 8.5);
      const triggered = [];
      for (let k = 0; k < chosen.length; k++) {
        const { idx, dist } = chosen[k];
        const f = flock[idx];
        const minDuration = 5.0 + k * 0.6;
        const duration = Math.max(minDuration, (Math.PI * dist) / TARGET_SWOOP_SPEED + k * 0.6);
        f.swoop = {
          startTime,
          duration,
          elapsedReal: 0,
          tx: chosen.length > 1 ? x + (k === 0 ? -3.5 : 3.5) : x,
          ty: ty + k * 2.2,
          tz: chosen.length > 1 ? tz + (k === 0 ? -2.5 : 2.5) : tz,
          clearanceLift: 0,
          burstEmitted: false,
          fromWorldEvent: true,
        };
        ensureSwoopSpeedLimit(f);
        ensureSwoopClearance(f);
        ensureSwoopSpeedLimit(f);
        triggered.push(f.s.id ?? idx);
      }
      worldEventCooldowns.set(sourceKey, reactionClock + WORLD_EVENT_COOLDOWN);
      stardust.syncSwoops(flock);
      return {
        type: 'swoop',
        kind,
        ids: triggered,
        count: triggered.length,
      };
    }

    burstCandidates.sort((a, b) => a.dist - b.dist);
    const chosen = burstCandidates.slice(0, maxForKind);
    stardust.update(Number.isFinite(lastTime) ? lastTime : 0, reactionClock);
    const triggered = [];
    for (let k = 0; k < chosen.length; k++) {
      const { idx } = chosen[k];
      const f = flock[idx];
      stardust.burst(f.x, f.y, f.z, f.s.colA, f.s.colB, 16);
      triggered.push(f.s.id ?? idx);
    }
    worldEventCooldowns.set(sourceKey, reactionClock + WORLD_EVENT_COOLDOWN);
    return {
      type: 'stardust',
      kind,
      ids: triggered,
      count: triggered.length,
    };
  }

  const nearestAudioScratch = {
    id: '',
    archetype: null,
    wingBeatRate: 5.2,
    x: 0,
    y: 0,
    z: 0,
    north: 0,
    horizDist: 0,
    dist: 0,
    swooping: false,
  };

  function queryNearestAudioTarget(x, north, floor = 0, maxHorizDist = 42, out = null) {
    if (
      !Number.isFinite(x) ||
      !Number.isFinite(north) ||
      typeof maxHorizDist !== 'number' ||
      Number.isNaN(maxHorizDist) ||
      maxHorizDist <= 0
    ) {
      return null;
    }
    const eyeY = (Number.isFinite(floor) ? floor : 0) + 1.65;
    const tz = -north;
    const maxHorizSq = maxHorizDist === Infinity ? Infinity : maxHorizDist * maxHorizDist;

    let best = null;
    let bestDistSq = Infinity;
    let bestHorizSq = Infinity;
    for (let i = 0; i < flock.length; i++) {
      const f = flock[i];
      const dx = f.x - x;
      const dz = f.z - tz;
      const horizSq = dx * dx + dz * dz;
      if (horizSq > maxHorizSq) continue;
      const dy = f.y - eyeY;
      const distSq = horizSq + dy * dy;
      if (distSq < bestDistSq) {
        bestDistSq = distSq;
        bestHorizSq = horizSq;
        best = f;
      }
    }
    if (!best) return null;

    const target = out ?? nearestAudioScratch;
    target.id = best.s.id ?? '';
    target.archetype = best.s.archetype ?? null;
    target.wingBeatRate = Number.isFinite(best.s.wingBeatRate) ? best.s.wingBeatRate : 5.2;
    target.x = best.x;
    target.y = best.y;
    target.z = best.z;
    target.north = -best.z;
    target.horizDist = Math.sqrt(bestHorizSq);
    target.dist = Math.sqrt(bestDistSq);
    target.swooping = Boolean(best.swoop);
    return target;
  }

  function hasNearby(x, north, maxDist = 52) {
    const tz = -north;
    for (let i = 0; i < flock.length; i++) {
      const f = flock[i];
      if (Math.hypot(f.x - x, f.z - tz) <= maxDist) return true;
      const sw = f.swoop;
      if (sw && Math.hypot(sw.tx - x, sw.tz - tz) <= maxDist) return true;
    }
    return false;
  }

  function querySighting({
    x,
    north,
    floor = 0,
    viewerX = null,
    viewerNorth = null,
    viewerFloor = null,
    enclosed = null,
    yaw = null,
    pitch = null,
    spottedIds = null,
    maxHorizDist = 85,
    overheadDist,
    minCosAngle = 0.68,
    requireLook = false,
  } = {}) {
    if (!Number.isFinite(x) || !Number.isFinite(north)) return null;
    const safeFloor = Number.isFinite(floor) ? floor : 0;
    if (enclosed === true) return null;
    if (enclosed !== false) {
      if (isPositionEnclosed(x, north, safeFloor)) return null;
      if (Number.isFinite(viewerX) && Number.isFinite(viewerNorth)) {
        const safeViewerFloor = Number.isFinite(viewerFloor) ? viewerFloor : safeFloor;
        if (isPositionEnclosed(viewerX, viewerNorth, safeViewerFloor)) return null;
      }
    }
    const hasExplicitOverhead = Number.isFinite(overheadDist);
    const baseOverhead = hasExplicitOverhead ? overheadDist : 36;
    const eyeY = safeFloor + 1.65;
    const tz = -north;
    const hasLook = Number.isFinite(yaw) && Number.isFinite(pitch);
    if (requireLook && !hasLook) return null;
    const cosPitch = hasLook ? Math.cos(pitch) : 0;
    const fx = hasLook ? Math.sin(yaw) * cosPitch : 0;
    const fy = hasLook ? Math.sin(pitch) : 0;
    const fz = hasLook ? -Math.cos(yaw) * cosPitch : 0;

    let best = null;
    let bestDist = Infinity;
    for (let i = 0; i < flock.length; i++) {
      const f = flock[i];
      const id = f.s.id;
      if (!id || spottedIds?.has?.(id)) continue;
      const dx = f.x - x;
      const dy = f.y - eyeY;
      const dz = f.z - tz;
      const horiz = Math.hypot(dx, dz);
      const isPlayerSwoop = Boolean(f.swoop && !f.swoop.fromWorldEvent);
      if (horiz > maxHorizDist && !isPlayerSwoop) continue;
      const dist = Math.hypot(dx, dy, dz) || 1e-4;
      const effectiveOverhead = hasExplicitOverhead
        ? baseOverhead
        : Math.max(baseOverhead, Math.max(f.s.rx || 0, f.s.rz || 0) + 2);
      const isOverhead = requireLook
        ? false
        : horiz <= effectiveOverhead || Boolean(isPlayerSwoop && horiz <= maxHorizDist);
      let isLookedAt = false;
      if (!isOverhead && hasLook) {
        const dot = (dx * fx + dy * fy + dz * fz) / dist;
        isLookedAt = dot >= minCosAngle;
      }
      if (!isOverhead && !isLookedAt) continue;
      if (dist >= bestDist) continue;
      if (clipSegment(x, north, eyeY, f.x, -f.z, f.y, SIGHTING_LOS_RADIUS) < 1) continue;
      bestDist = dist;
      best = {
        id,
        def: f.s,
        x: f.x,
        y: f.y,
        z: f.z,
        north: -f.z,
        distance: dist,
      };
    }
    return best;
  }

  function syncDefinitions(nextDefs) {
    if (!Array.isArray(nextDefs) || nextDefs.length === 0 || nextDefs.length !== flock.length) {
      return false;
    }
    if (nextDefs === specs) return true;
    specs = nextDefs;
    flockById.clear();
    for (let i = 0; i < count; i++) {
      const s = specs[i];
      const profile = getArchetypeProfile(s.archetype);
      flock[i].s = s;
      flock[i].profile = profile;
      flock[i].scale = profile.scale;
      if (s.id) flockById.set(s.id, flock[i]);
      bodies.setColorAt(i, color.setHex(s.colA));
      color.setHex(s.colB);
      wings.setColorAt(i * 2, color);
      wings.setColorAt(i * 2 + 1, color);
      tails.setColorAt(i, color);
    }
    if (bodies.instanceColor) bodies.instanceColor.needsUpdate = true;
    if (wings.instanceColor) wings.instanceColor.needsUpdate = true;
    if (tails.instanceColor) tails.instanceColor.needsUpdate = true;
    stardust.syncDefinitions(specs);
    const syncTime = Number.isFinite(lastTime) ? lastTime : 0;
    lastTime = Number.NaN;
    update(syncTime);
    return true;
  }

  function getPositions() {
    return flock.map((f) => ({
      id: f.s.id,
      x: f.x,
      north: -f.z,
      floor: f.y,
    }));
  }

  function getPositionById(id, out = positionScratch) {
    if (!id) return null;
    const member = flockById.get(id);
    if (!member) return null;
    out.id = member.s.id;
    out.x = member.x;
    out.north = -member.z;
    out.floor = member.y;
    return out;
  }

  function dispose() {
    scene.remove(bodies, wings, tails, stardust.points);
    bodies.dispose();
    wings.dispose();
    tails.dispose();
    bodyGeo.dispose();
    wingGeo.dispose();
    tailGeo.dispose();
    matA.dispose();
    matB.dispose();
    for (const tex of ownedTextures) {
      tex.dispose();
    }
    stardust.dispose();
  }

  update(0);

  return {
    update,
    triggerSwoop,
    reactToEmote,
    reactToWorldEvent,
    hasNearby,
    querySighting,
    queryNearestAudioTarget,
    syncDefinitions,
    dispose,
    setDensity: (density) => stardust.setDensity(density),
    setScale: (scale) => stardust.setScale(scale),
    setAnisotropy,
    getDefinitions: () => specs.slice(),
    getPositions,
    getPositionById,
    stardust,
  };
}

function writeHdrHex(out, offset, hex, gain) {
  const r = ((hex >> 16) & 255) / 255;
  const g = ((hex >> 8) & 255) / 255;
  const b = (hex & 255) / 255;
  out[offset] = r * r * gain;
  out[offset + 1] = g * g * gain;
  out[offset + 2] = b * b * gain;
}

export function createAlebrijeStardust(defs = alebrijeDefs) {
  const list =
    Array.isArray(defs) && defs.length > 0
      ? defs
      : [{ cx: 0, cy: 26, cz: -78, rx: 32, rz: 24, speed: 0.24, colA: 0x35fff4, colB: 0xff42cc }];
  const burstTiers = 8;
  const burstsPerTier = 16;
  const trailsPerBirdPerTier = 3;
  const burstCount = burstTiers * burstsPerTier;
  const perBird = burstTiers * trailsPerBirdPerTier;
  const tierSize = burstsPerTier + list.length * trailsPerBirdPerTier;
  const total = burstTiers * tierSize;
  const positions = new Float32Array(total * 3);
  const colors = new Float32Array(total * 3);
  const orbits = new Float32Array(total * 4);
  const trails = new Float32Array(total * 4);
  const burstIndices = new Uint16Array(burstCount);

  for (let tier = 0; tier < burstTiers; tier++) {
    const base = tier * tierSize;
    for (let j = 0; j < burstsPerTier; j++) {
      const idx = base + j;
      burstIndices[tier * burstsPerTier + j] = idx;
      trails[idx * 4 + 3] = 1;
      writeHdrHex(colors, idx * 3, 0xffd04d, 1.85);
    }
  }

  function populateTrailAttributes(nextList) {
    for (let tier = 0; tier < burstTiers; tier++) {
      const trailBase = tier * tierSize + burstsPerTier;
      for (let m = 0; m < trailsPerBirdPerTier; m++) {
        const k = m * burstTiers + tier;
        for (let b = 0; b < nextList.length; b++) {
          const s = nextList[b];
          const phase = b * 1.13;
          const idx = trailBase + m * nextList.length + b;
          const i3 = idx * 3;
          const i4 = idx * 4;
          positions[i3] = s.cx;
          positions[i3 + 1] = s.cy;
          positions[i3 + 2] = s.cz;
          orbits[i4] = s.rx;
          orbits[i4 + 1] = s.rz;
          orbits[i4 + 2] = s.speed;
          orbits[i4 + 3] = phase;
          trails[i4] = TRAIL_LAG_BASE + (k / perBird) * TRAIL_LAG_SPAN;
          trails[i4 + 1] = ((b * 29 + k * 7) % 97) / 97;
          trails[i4 + 2] = b;
          trails[i4 + 3] = 0;
          writeHdrHex(colors, i3, k % 2 === 0 ? s.colA : s.colB, 1.75);
        }
      }
    }
  }

  populateTrailAttributes(list);

  const geo = new THREE.BufferGeometry();
  const posAttr = new THREE.BufferAttribute(positions, 3);
  const colAttr = new THREE.BufferAttribute(colors, 3);
  const orbitAttr = new THREE.BufferAttribute(orbits, 4);
  const trailAttr = new THREE.BufferAttribute(trails, 4);
  geo.setAttribute('position', posAttr);
  geo.setAttribute('color', colAttr);
  geo.setAttribute('aOrbit', orbitAttr);
  geo.setAttribute('aTrail', trailAttr);

  const mat = createParticleShaderMaterial({
    size: 0.42,
    opacity: 0.92,
    vertexShader: buildParticleVertexShader({
      attributes:
        'uniform float uBurstTime;\nuniform vec4 uSwoop0Target;\nuniform vec4 uSwoop0Meta;\nuniform vec4 uSwoop1Target;\nuniform vec4 uSwoop1Meta;\nuniform vec4 uSwoop2Target;\nuniform vec4 uSwoop2Meta;\nuniform vec4 uSwoop3Target;\nuniform vec4 uSwoop3Meta;\nattribute vec4 aOrbit;\nattribute vec4 aTrail;',
      colorExpression: 'color * fade',
      body:
        'vec3 p;float fade;' +
        'if(aTrail.w>0.5){float age=uBurstTime-aTrail.x,dur=aTrail.y;' +
        'if(age<0.0||age>=dur){vColor=vec3(0.0);gl_Position=vec4(2.0,2.0,2.0,1.0);gl_PointSize=0.0;return;}' +
        'float l=age/dur;fade=max(0.0,1.0-l*l);' +
        'p=position+aOrbit.xyz*((1.0-exp(-0.9*age))/0.9)+vec3(0.0,-0.55*age*age,0.0);' +
        '}else{float lag=aTrail.x,sd=aTrail.y,tLag=uTime-lag,a=tLag*aOrbit.z+aOrbit.w,sp=0.35+lag*0.45;' +
        'vec3 basePos=vec3(position.x+cos(a)*aOrbit.x,position.y+sin(a*2.0+aOrbit.w)*3.8,position.z+sin(a)*aOrbit.y);' +
        'vec4 swTarget=vec4(0.0);vec4 swMeta=vec4(-1.0,0.0,1.0,0.0);' +
        'if(abs(aTrail.z-uSwoop0Meta.x)<0.25){swTarget=uSwoop0Target;swMeta=uSwoop0Meta;}' +
        'else if(abs(aTrail.z-uSwoop1Meta.x)<0.25){swTarget=uSwoop1Target;swMeta=uSwoop1Meta;}' +
        'else if(abs(aTrail.z-uSwoop2Meta.x)<0.25){swTarget=uSwoop2Target;swMeta=uSwoop2Meta;}' +
        'else if(abs(aTrail.z-uSwoop3Meta.x)<0.25){swTarget=uSwoop3Target;swMeta=uSwoop3Meta;}' +
        'if(swMeta.x>=-0.5&&swMeta.z>0.0){' +
        'float u=clamp((tLag-swMeta.y)/swMeta.z,0.0,1.0);' +
        'float w=sin(3.14159265*u);float blend=w*w;' +
        'float flare=u>0.45?sin(((u-0.45)/0.55)*3.14159265)*4.5:0.0;' +
        'basePos.x+=(swTarget.x-basePos.x)*blend;' +
        'basePos.z+=(swTarget.z-basePos.z)*blend;' +
        'basePos.y+=(swTarget.y-basePos.y)*blend+flare*blend+swTarget.w*w;}' +
        'p=basePos+vec3(sin(sd*17.3+uTime*1.4)*sp,cos(sd*13.7+uTime*1.1)*0.35-lag*0.55,cos(sd*19.1+uTime*1.3)*sp);' +
        'fade=(1.0-clamp(lag/2.2,0.0,1.0))*(0.7+0.3*sin(uTime*6.0+sd*31.4));}',
    }),
  });

  const swoopTargets = Array.from({ length: MAX_SWOOP_SLOTS }, () => new THREE.Vector4(0, 0, 0, 0));
  const swoopMetas = Array.from({ length: MAX_SWOOP_SLOTS }, () => new THREE.Vector4(-1, 0, 1, 0));
  mat.uniforms.uBurstTime = { value: 0 };
  mat.uniforms.uSwoop0Target = { value: swoopTargets[0] };
  mat.uniforms.uSwoop0Meta = { value: swoopMetas[0] };
  mat.uniforms.uSwoop1Target = { value: swoopTargets[1] };
  mat.uniforms.uSwoop1Meta = { value: swoopMetas[1] };
  mat.uniforms.uSwoop2Target = { value: swoopTargets[2] };
  mat.uniforms.uSwoop2Meta = { value: swoopMetas[2] };
  mat.uniforms.uSwoop3Target = { value: swoopTargets[3] };
  mat.uniforms.uSwoop3Meta = { value: swoopMetas[3] };

  const points = new THREE.Points(geo, mat);
  points.frustumCulled = false;

  let activeCount = total;
  let activeBursts = burstCount;
  let burstCursor = 0;
  let lastTime = Number.NaN;
  let lastBurstTime = Number.NaN;
  let burstActiveUntil = -Infinity;

  function countActiveBursts(limitVertices) {
    if (limitVertices <= 0) return 0;
    const fullTiers = Math.floor(limitVertices / tierSize);
    const rem = limitVertices % tierSize;
    return Math.min(burstCount, fullTiers * burstsPerTier + Math.min(burstsPerTier, rem));
  }

  function addBurstUpdateRanges(attr, stride, start, written, limit) {
    attr.clearUpdateRanges();
    const tierLimit = Math.ceil(limit / burstsPerTier);
    const wrappedEnd = start + written > limit ? start + written - limit : 0;
    const firstEnd = Math.min(limit, start + written);
    for (let t = 0; t < tierLimit; t++) {
      const tierStart = t * burstsPerTier;
      const tierEnd = Math.min(limit, tierStart + burstsPerTier);
      const vertexBase = t * tierSize;
      if (written >= limit) {
        attr.addUpdateRange(vertexBase * stride, (tierEnd - tierStart) * stride);
        continue;
      }
      if (wrappedEnd > 0) {
        const a0 = Math.max(tierStart, 0);
        const b0 = Math.min(tierEnd, wrappedEnd);
        if (b0 > a0) {
          attr.addUpdateRange((vertexBase + (a0 - tierStart)) * stride, (b0 - a0) * stride);
        }
      }
      const a1 = Math.max(tierStart, start);
      const b1 = Math.min(tierEnd, firstEnd);
      if (b1 > a1) {
        attr.addUpdateRange((vertexBase + (a1 - tierStart)) * stride, (b1 - a1) * stride);
      }
    }
    attr.needsUpdate = true;
  }

  function syncSwoops(flockList) {
    let slot = 0;
    if (Array.isArray(flockList)) {
      for (let i = 0; i < flockList.length && slot < MAX_SWOOP_SLOTS; i++) {
        const member = flockList[i];
        const sw = member?.swoop ?? member?.trailSwoop;
        if (!sw || sw.duration <= 0) continue;
        swoopTargets[slot].set(sw.tx, sw.ty, sw.tz, sw.clearanceLift || 0);
        swoopMetas[slot].set(i, sw.startTime, sw.duration, 0);
        slot += 1;
      }
    }
    for (; slot < MAX_SWOOP_SLOTS; slot++) {
      swoopTargets[slot].set(0, 0, 0, 0);
      swoopMetas[slot].set(-1, 0, 1, 0);
    }
  }

  return {
    points,
    setDensity(density) {
      activeCount = scaleParticleCount(total, density);
      geo.setDrawRange(0, activeCount);
      activeBursts = countActiveBursts(activeCount);
      burstCursor = activeBursts > 0 ? burstCursor % activeBursts : 0;
      return activeCount;
    },
    setScale(scale) {
      mat.uniforms.uScale.value = scale;
    },
    syncSwoops,
    burst(x, y, z, colA = 0x35fff4, colB = 0xff42cc, amount = 24) {
      const limit = activeBursts;
      if (amount <= 0 || limit <= 0) return;
      const start = burstCursor % limit;
      const now = Number.isFinite(lastBurstTime)
        ? lastBurstTime
        : Number.isFinite(lastTime)
          ? lastTime
          : 0;
      let maxDur = 0;
      for (let k = 0; k < amount; k++) {
        const slot = burstCursor++ % limit;
        const idx = burstIndices[slot];
        const i3 = idx * 3;
        const i4 = idx * 4;
        const theta = (k / amount) * Math.PI * 2 + now * 0.7;
        const speed = 2.8 + ((k * 13) % 11) * 0.45;
        const dur = 1.9 + (k % 5) * 0.2;
        if (dur > maxDur) maxDur = dur;
        positions[i3] = x;
        positions[i3 + 1] = y;
        positions[i3 + 2] = z;
        orbits[i4] = Math.cos(theta) * speed;
        orbits[i4 + 1] = 1.6 + ((k * 7) % 9) * 0.35;
        orbits[i4 + 2] = Math.sin(theta) * speed;
        orbits[i4 + 3] = 0;
        trails[i4] = now;
        trails[i4 + 1] = dur;
        trails[i4 + 2] = k / amount;
        trails[i4 + 3] = 1;
        writeHdrHex(colors, i3, k % 2 === 0 ? colA : colB, 1.85);
      }
      burstActiveUntil = Math.max(burstActiveUntil, now + maxDur);
      const written = Math.min(amount, limit);
      addBurstUpdateRanges(posAttr, 3, start, written, limit);
      addBurstUpdateRanges(colAttr, 3, start, written, limit);
      addBurstUpdateRanges(orbitAttr, 4, start, written, limit);
      addBurstUpdateRanges(trailAttr, 4, start, written, limit);
    },
    hasActiveBurst() {
      return (
        burstActiveUntil > -Infinity &&
        (!Number.isFinite(lastBurstTime) || lastBurstTime < burstActiveUntil)
      );
    },
    update(time, burstTime = time) {
      if (time !== lastTime) {
        lastTime = time;
        mat.uniforms.uTime.value = time;
      }
      const nextBurstTime = Number.isFinite(burstTime) ? burstTime : time;
      if (nextBurstTime !== lastBurstTime) {
        lastBurstTime = nextBurstTime;
        mat.uniforms.uBurstTime.value = nextBurstTime;
      }
    },
    syncDefinitions(nextDefs) {
      if (!Array.isArray(nextDefs) || nextDefs.length !== list.length) return false;
      populateTrailAttributes(nextDefs);
      for (const attr of [posAttr, colAttr, orbitAttr, trailAttr]) {
        attr.clearUpdateRanges();
        attr.needsUpdate = true;
      }
      return true;
    },
    dispose() {
      geo.dispose();
      mat.dispose();
    },
  };
}
