import * as THREE from 'three';
import { applyAtmosphericFogShader } from './atmospheric-fog-shader.js';
import { unregisterDirectDitherMaterial } from './direct-dithering.js';
import { GRAPHICS_PRESETS, scaleParticleCount } from './graphics.js';
import { buildParticleVertexShader, createParticleShaderMaterial } from './particles.js';

const GOTHIC_CANDLE_BODY_HEIGHT = 0.42;
const GOTHIC_CANDLE_FLAME_HEIGHT = 0.16;
const GOTHIC_CANDLE_MAX_BOB_AMP = 0.18;
const GOTHIC_EMBER_DRIFT_MARGIN = 0.55;
export const GOTHIC_CANDLE_LOD_HYSTERESIS = 15;
const GOTHIC_CANDLE_HALF_HYSTERESIS = GOTHIC_CANDLE_LOD_HYSTERESIS * 0.5;

function resolveCandleCullDistance(cullDistance) {
  if (typeof cullDistance === 'number' && Number.isFinite(cullDistance)) {
    return cullDistance;
  }
  if (typeof cullDistance === 'string') {
    return (GRAPHICS_PRESETS[cullDistance] ?? GRAPHICS_PRESETS.high).overlayCullDistance;
  }
  if (cullDistance && typeof cullDistance === 'object') {
    if (Number.isFinite(cullDistance.overlayCullDistance)) {
      return cullDistance.overlayCullDistance;
    }
    if (typeof cullDistance.preset === 'string') {
      return (GRAPHICS_PRESETS[cullDistance.preset] ?? GRAPHICS_PRESETS.high).overlayCullDistance;
    }
  }
  return GRAPHICS_PRESETS.high.overlayCullDistance;
}

function createSeededRandom(seed) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 0x100000000;
  };
}

function hashZoneSeed(text, fallback = 1337) {
  if (typeof text !== 'string' || !text) return fallback >>> 0;
  let h = 2166136261 >>> 0;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h || fallback;
}

function normalizeGothicHallZone(def, index = 0) {
  if (!def || typeof def !== 'object') return null;
  if (def.candles === false) return null;
  const x = Number.isFinite(def.x) ? def.x : 0;
  const north = Number.isFinite(def.north) ? def.north : 0;
  const floor = Number.isFinite(def.floor) ? def.floor : 0;
  const yaw = Number.isFinite(def.yaw) ? def.yaw : 0;

  let width = Number.isFinite(def.width) && def.width > 0 ? def.width : 0;
  let length = Number.isFinite(def.length) && def.length > 0 ? def.length : 0;
  let height = Number.isFinite(def.height) && def.height > 0 ? def.height : 0;

  if (def.kind === 'ribbed-corridor') {
    if (def.openArcade) return null;
    width = width || 4.4;
    length = length || 12.0;
    height = height || 4.8;
  } else if (def.kind === 'candlelit-hall') {
    width = width || 10.0;
    length = length || 24.0;
    height = height || 8.0;
  } else if (def.kind === 'clock-astronomy-tower') {
    if (!def.hall) return null;
    width = width || 6.4;
    length = length || width;
    height = height || (Number.isFinite(def.shaftHeight) ? Math.min(def.shaftHeight, 9.0) : 7.2);
  } else if (def.kind === 'conical-turret') {
    if (!def.hall) return null;
    const r = Number.isFinite(def.radius) && def.radius > 0 ? def.radius : 2.8;
    width = width || r * 1.65;
    length = length || r * 1.65;
    height = height || (Number.isFinite(def.shaftHeight) ? Math.min(def.shaftHeight, 7.2) : 5.4);
  } else if (
    def.kind &&
    def.kind !== 'gothic-hall' &&
    def.kind !== 'gothic_hall' &&
    def.kind !== 'great-hall' &&
    def.kind !== 'great_hall' &&
    def.kind !== 'cathedral' &&
    !def.hall
  ) {
    return null;
  } else {
    width = width || 8.0;
    length = length || 14.0;
    height = height || 6.5;
  }

  const area = Math.max(4, width * length);
  const candleCount =
    Number.isFinite(def.candleCount) && def.candleCount >= 0
      ? Math.trunc(def.candleCount)
      : Math.max(12, Math.min(48, Math.round(area * 0.42)));
  const emberCount =
    Number.isFinite(def.emberCount) && def.emberCount >= 0
      ? Math.trunc(def.emberCount)
      : Math.max(24, Math.min(96, Math.round(area * 0.85)));

  if (candleCount <= 0 && emberCount <= 0) return null;

  return {
    id: typeof def.id === 'string' && def.id ? def.id : `gothic-hall-${index}`,
    x,
    north,
    floor,
    width,
    length,
    height,
    yaw,
    candleCount,
    emberCount,
  };
}

/**
 * Extracts normalized Gothic hall candle/ember zone descriptors from Gothic castle module
 * definitions or explicit hall zone configs.
 */
export function deriveGothicHallZones(moduleDefs = []) {
  if (!Array.isArray(moduleDefs) || moduleDefs.length === 0) return [];
  const zones = [];
  for (let i = 0; i < moduleDefs.length; i++) {
    const zone = normalizeGothicHallZone(moduleDefs[i], i);
    if (zone) zones.push(zone);
  }
  return zones;
}

function buildGothicZoneSignature(zones) {
  if (zones.length === 0) return '';
  const parts = new Array(zones.length);
  for (let i = 0; i < zones.length; i++) {
    const z = zones[i];
    parts[i] =
      `${JSON.stringify(z.id)}:${z.x},${z.north},${z.floor},${z.width},${z.length},${z.height},${z.yaw},${z.candleCount},${z.emberCount}`;
  }
  return parts.join('|');
}

/**
 * Zone-scoped floating Gothic hall candles (`InstancedMesh` bodies + HDR flickering flames)
 * paired with frustum-culled warm ember motes (`THREE.Points`).
 *
 * Each hall zone stays within 1 instanced draw call for bodies, 1 for flames, and 1 for embers,
 * with tight bounding spheres and `frustumCulled = true` so distant halls skip rendering.
 */
export function createGothicHallCandles(initialZones = []) {
  const group = new THREE.Group();
  group.name = 'GothicHallCandles';

  const bodyGeometry = new THREE.CylinderGeometry(0.055, 0.068, GOTHIC_CANDLE_BODY_HEIGHT, 6, 1);
  const bodyMaterial = applyAtmosphericFogShader(
    new THREE.MeshStandardMaterial({
      color: 0xf6ebd4,
      emissive: 0xff9a3c,
      emissiveIntensity: 0.28,
      roughness: 0.78,
      metalness: 0.02,
      fog: true,
    }),
  );

  const flameGeometry = new THREE.ConeGeometry(0.042, GOTHIC_CANDLE_FLAME_HEIGHT, 5, 1);
  const flameColor = new THREE.Color().setRGB(2.25, 1.64, 0.62);
  const flameMaterial = new THREE.MeshBasicMaterial({
    color: flameColor,
    toneMapped: true,
    fog: true,
  });
  flameMaterial.userData = { ...flameMaterial.userData, altitudeFogEmissive: true };
  applyAtmosphericFogShader(flameMaterial);

  const emberMaterial = createParticleShaderMaterial({
    size: 0.19,
    opacity: 0.84,
    maxPointSize: 22,
    vertexShader: buildParticleVertexShader({
      attributes: 'attribute vec4 aParams;',
      body: /* glsl */ `
        float riseSpan = aParams.x;
        float speed = aParams.y;
        float phase = aParams.z;
        float sway = aParams.w;
        float cycle = fract(uTime * speed + phase);
        vec3 p = position;
        p.x += sin(uTime * 0.9 + phase * 6.28318) * sway;
        p.y += cycle * riseSpan;
        p.z += cos(uTime * 0.75 + phase * 6.28318) * sway;
      `,
    }),
  });

  const emberPalette = [
    new THREE.Color('#ffbe55'),
    new THREE.Color('#ff8c38'),
    new THREE.Color('#ffe394'),
  ];

  const zoneEntries = [];
  let lastZoneSignature = null;
  let density = 1;
  let pointScale = 450;
  let lastAnimatedTime = 0;
  let disposed = false;

  // Write a candle/flame transform directly into an InstancedMesh matrix buffer (zero allocations).
  function writeCandleMatrix(arr, offset, x, y, z, scaleXZ, scaleY) {
    arr[offset] = scaleXZ;
    arr[offset + 1] = 0;
    arr[offset + 2] = 0;
    arr[offset + 3] = 0;
    arr[offset + 4] = 0;
    arr[offset + 5] = scaleY;
    arr[offset + 6] = 0;
    arr[offset + 7] = 0;
    arr[offset + 8] = 0;
    arr[offset + 9] = 0;
    arr[offset + 10] = scaleXZ;
    arr[offset + 11] = 0;
    arr[offset + 12] = x;
    arr[offset + 13] = y;
    arr[offset + 14] = z;
    arr[offset + 15] = 1;
  }

  function applyZonePose(entry, time) {
    const active = entry.activeCandles;
    if (active <= 0) return;
    const bodyArr = entry.bodyMesh.instanceMatrix.array;
    const flameArr = entry.flameMesh.instanceMatrix.array;
    const { baseX, baseY, baseZ, phase, bobAmp, bobFreq, flickerFreq, scaleY } = entry;

    for (let i = 0; i < active; i++) {
      const i16 = i * 16;
      const p = phase[i];
      const sy = scaleY[i];
      const bob = Math.sin(time * bobFreq[i] + p) * bobAmp[i];
      const cx = baseX[i];
      const cy = baseY[i] + bob;
      const cz = baseZ[i];

      writeCandleMatrix(bodyArr, i16, cx, cy, cz, 1, sy);

      const flicker =
        0.84 +
        0.16 * Math.sin(time * flickerFreq[i] + p * 2.7) +
        0.08 * Math.sin(time * (flickerFreq[i] * 1.93) + p * 4.1);
      const flameScaleY = 0.85 + 0.35 * flicker;
      const flameScaleXZ = 0.88 + 0.18 * flicker;
      const flameY =
        cy + GOTHIC_CANDLE_BODY_HEIGHT * 0.5 * sy + GOTHIC_CANDLE_FLAME_HEIGHT * 0.5 * flameScaleY;
      writeCandleMatrix(flameArr, i16, cx, flameY, cz, flameScaleXZ, flameScaleY);
    }

    entry.bodyMesh.instanceMatrix.needsUpdate = true;
    entry.flameMesh.instanceMatrix.needsUpdate = true;
  }

  function buildZoneEntry(zone) {
    const rnd = createSeededRandom(hashZoneSeed(zone.id, 77321));
    const count = zone.candleCount;
    const emberCount = zone.emberCount;
    const cosY = Math.cos(zone.yaw);
    const sinY = Math.sin(zone.yaw);

    const innerW = Math.max(1.2, zone.width - 1.1);
    const innerL = Math.max(1.2, zone.length - 1.1);
    const minCandleY = zone.floor + Math.max(2.35, zone.height * 0.48);
    const maxCandleY = zone.floor + Math.max(minCandleY - zone.floor + 0.6, zone.height - 0.85);
    const ySpan = Math.max(0.4, maxCandleY - minCandleY);

    const baseX = new Float32Array(count);
    const baseY = new Float32Array(count);
    const baseZ = new Float32Array(count);
    const phase = new Float32Array(count);
    const bobAmp = new Float32Array(count);
    const bobFreq = new Float32Array(count);
    const flickerFreq = new Float32Array(count);
    const scaleY = new Float32Array(count);

    let minX = Infinity;
    let minY = Infinity;
    let minZ = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    let maxZ = -Infinity;

    for (let i = 0; i < count; i++) {
      const lx = (rnd() - 0.5) * innerW;
      const ln = (rnd() - 0.5) * innerL;
      const wx = zone.x + lx * cosY + ln * sinY;
      const wn = zone.north - lx * sinY + ln * cosY;
      const wz = -wn;
      const wy = minCandleY + rnd() * ySpan;
      const sy = 0.72 + rnd() * 0.58;
      const amp = 0.06 + rnd() * (GOTHIC_CANDLE_MAX_BOB_AMP - 0.06);

      baseX[i] = wx;
      baseY[i] = wy;
      baseZ[i] = wz;
      phase[i] = rnd() * Math.PI * 2;
      bobAmp[i] = amp;
      bobFreq[i] = 0.85 + rnd() * 0.65;
      flickerFreq[i] = 5.5 + rnd() * 4.5;
      scaleY[i] = sy;

      const halfH = GOTHIC_CANDLE_BODY_HEIGHT * 0.5 * sy + GOTHIC_CANDLE_FLAME_HEIGHT + amp + 0.1;
      if (wx - 0.12 < minX) minX = wx - 0.12;
      if (wx + 0.12 > maxX) maxX = wx + 0.12;
      if (wy - halfH < minY) minY = wy - halfH;
      if (wy + halfH > maxY) maxY = wy + halfH;
      if (wz - 0.12 < minZ) minZ = wz - 0.12;
      if (wz + 0.12 > maxZ) maxZ = wz + 0.12;
    }

    const bodyMesh = new THREE.InstancedMesh(bodyGeometry, bodyMaterial, Math.max(1, count));
    bodyMesh.name = `gothic-hall-candles-body:${zone.id}`;
    bodyMesh.frustumCulled = true;
    bodyMesh.castShadow = false;
    bodyMesh.receiveShadow = false;
    bodyMesh.count = count;

    const flameMesh = new THREE.InstancedMesh(flameGeometry, flameMaterial, Math.max(1, count));
    flameMesh.name = `gothic-hall-candles-flame:${zone.id}`;
    flameMesh.frustumCulled = true;
    flameMesh.castShadow = false;
    flameMesh.receiveShadow = false;
    flameMesh.count = count;

    if (count > 0) {
      const box = new THREE.Box3(
        new THREE.Vector3(minX, minY, minZ),
        new THREE.Vector3(maxX, maxY, maxZ),
      );
      const sphere = box.getBoundingSphere(new THREE.Sphere());
      bodyMesh.boundingBox = box.clone();
      bodyMesh.boundingSphere = sphere.clone();
      flameMesh.boundingBox = box.clone();
      flameMesh.boundingSphere = sphere.clone();
    } else {
      const fallbackCenter = new THREE.Vector3(zone.x, zone.floor + zone.height * 0.5, -zone.north);
      bodyMesh.boundingSphere = new THREE.Sphere(fallbackCenter.clone(), 0.5);
      flameMesh.boundingSphere = new THREE.Sphere(fallbackCenter.clone(), 0.5);
    }

    // Frustum-culled interior ember & mote emitter
    const emberPos = new Float32Array(Math.max(1, emberCount) * 3);
    const emberCol = new Float32Array(Math.max(1, emberCount) * 3);
    const emberParams = new Float32Array(Math.max(1, emberCount) * 4);

    let eMinX = Infinity;
    let eMinY = Infinity;
    let eMinZ = Infinity;
    let eMaxX = -Infinity;
    let eMaxY = -Infinity;
    let eMaxZ = -Infinity;

    const emberBaseY = zone.floor + 0.6;
    const emberMaxRise = Math.max(1.5, zone.height - 1.1);

    for (let i = 0; i < emberCount; i++) {
      const lx = (rnd() - 0.5) * innerW;
      const ln = (rnd() - 0.5) * innerL;
      const wx = zone.x + lx * cosY + ln * sinY;
      const wn = zone.north - lx * sinY + ln * cosY;
      const wz = -wn;
      const wy = emberBaseY + rnd() * (emberMaxRise * 0.45);
      const riseSpan = 1.2 + rnd() * (emberMaxRise * 0.55);
      const sway = 0.14 + rnd() * (GOTHIC_EMBER_DRIFT_MARGIN - 0.14);

      emberPos[i * 3] = wx;
      emberPos[i * 3 + 1] = wy;
      emberPos[i * 3 + 2] = wz;

      const c = emberPalette[i % emberPalette.length];
      emberCol[i * 3] = c.r * 1.65;
      emberCol[i * 3 + 1] = c.g * 1.65;
      emberCol[i * 3 + 2] = c.b * 1.65;

      emberParams[i * 4] = riseSpan;
      emberParams[i * 4 + 1] = 0.08 + rnd() * 0.12;
      emberParams[i * 4 + 2] = rnd();
      emberParams[i * 4 + 3] = sway;

      if (wx - sway < eMinX) eMinX = wx - sway;
      if (wx + sway > eMaxX) eMaxX = wx + sway;
      if (wy < eMinY) eMinY = wy;
      if (wy + riseSpan > eMaxY) eMaxY = wy + riseSpan;
      if (wz - sway < eMinZ) eMinZ = wz - sway;
      if (wz + sway > eMaxZ) eMaxZ = wz + sway;
    }

    const emberGeo = new THREE.BufferGeometry();
    emberGeo.setAttribute('position', new THREE.BufferAttribute(emberPos, 3));
    emberGeo.setAttribute('color', new THREE.BufferAttribute(emberCol, 3));
    emberGeo.setAttribute('aParams', new THREE.BufferAttribute(emberParams, 4));
    if (emberCount > 0) {
      const eBox = new THREE.Box3(
        new THREE.Vector3(eMinX, eMinY, eMinZ),
        new THREE.Vector3(eMaxX, eMaxY, eMaxZ),
      );
      emberGeo.boundingBox = eBox;
      emberGeo.boundingSphere = eBox.getBoundingSphere(new THREE.Sphere());
    } else {
      emberGeo.boundingSphere = new THREE.Sphere(
        new THREE.Vector3(zone.x, zone.floor + zone.height * 0.5, -zone.north),
        0.5,
      );
    }

    const emberPoints = new THREE.Points(emberGeo, emberMaterial);
    emberPoints.name = `gothic-hall-embers:${zone.id}`;
    emberPoints.frustumCulled = true;

    group.add(bodyMesh, flameMesh, emberPoints);

    const zoneSphere = bodyMesh.boundingSphere;
    const entry = {
      id: zone.id,
      zone,
      maxCandles: count,
      activeCandles: count,
      maxEmbers: emberCount,
      activeEmbers: emberCount,
      cx: zoneSphere.center.x,
      cz: zoneSphere.center.z,
      radius: zoneSphere.radius,
      baseX,
      baseY,
      baseZ,
      phase,
      bobAmp,
      bobFreq,
      flickerFreq,
      scaleY,
      bodyMesh,
      flameMesh,
      emberGeo,
      emberPoints,
      culled: false,
      poseDirty: false,
      poseInitialized: false,
    };

    applyZonePose(entry, lastAnimatedTime);
    entry.poseInitialized = true;
    return entry;
  }

  function clearZones() {
    for (let i = 0; i < zoneEntries.length; i++) {
      const entry = zoneEntries[i];
      group.remove(entry.bodyMesh, entry.flameMesh, entry.emberPoints);
      entry.bodyMesh.dispose();
      entry.flameMesh.dispose();
      entry.emberGeo.dispose();
    }
    zoneEntries.length = 0;
    lastZoneSignature = null;
  }

  function applyDensityToAll() {
    let totalCandles = 0;
    let totalEmbers = 0;
    for (let i = 0; i < zoneEntries.length; i++) {
      const entry = zoneEntries[i];
      const nextCandles = entry.maxCandles > 0 ? scaleParticleCount(entry.maxCandles, density) : 0;
      const nextEmbers = entry.maxEmbers > 0 ? scaleParticleCount(entry.maxEmbers, density) : 0;
      const grewCandles = nextCandles > entry.activeCandles;
      entry.activeCandles = nextCandles;
      entry.activeEmbers = nextEmbers;
      entry.bodyMesh.count = nextCandles;
      entry.flameMesh.count = nextCandles;
      entry.bodyMesh.visible = !entry.culled && nextCandles > 0;
      entry.flameMesh.visible = !entry.culled && nextCandles > 0;
      entry.emberGeo.setDrawRange(0, nextEmbers);
      entry.emberPoints.visible = !entry.culled && nextEmbers > 0;
      if (grewCandles) {
        if (entry.culled) {
          entry.poseDirty = true;
        } else {
          applyZonePose(entry, lastAnimatedTime);
          entry.poseDirty = false;
        }
      }
      totalCandles += nextCandles;
      totalEmbers += nextEmbers;
    }
    return { candles: totalCandles, embers: totalEmbers };
  }

  function syncZones(nextZones = []) {
    if (disposed) return { zones: 0, candles: 0, embers: 0 };
    const normalized = deriveGothicHallZones(nextZones);
    const signature = buildGothicZoneSignature(normalized);
    if (signature === lastZoneSignature) {
      let candles = 0;
      let embers = 0;
      for (let i = 0; i < zoneEntries.length; i++) {
        candles += zoneEntries[i].activeCandles;
        embers += zoneEntries[i].activeEmbers;
      }
      return { zones: zoneEntries.length, candles, embers };
    }
    clearZones();
    for (let i = 0; i < normalized.length; i++) {
      zoneEntries.push(buildZoneEntry(normalized[i]));
    }
    lastZoneSignature = signature;
    const counts = applyDensityToAll();
    emberMaterial.uniforms.uScale.value = pointScale;
    return { zones: zoneEntries.length, ...counts };
  }

  syncZones(initialZones);

  return {
    group,
    zones: zoneEntries,
    setDensity(nextDensity) {
      density = Number.isFinite(nextDensity) ? Math.max(0, nextDensity) : 1;
      return applyDensityToAll();
    },
    setScale(nextScale) {
      if (Number.isFinite(nextScale) && nextScale > 0) {
        pointScale = nextScale;
        emberMaterial.uniforms.uScale.value = nextScale;
      }
    },
    syncZones,
    update(time, opts) {
      if (disposed || zoneEntries.length === 0) return;
      const reducedMotion = Boolean(opts?.reducedMotion);
      const cameraPosition = opts?.cameraPosition ?? null;
      const hasCamera =
        cameraPosition !== null &&
        Number.isFinite(cameraPosition.x) &&
        Number.isFinite(cameraPosition.z);
      const camX = hasCamera ? cameraPosition.x : 0;
      const camZ = hasCamera ? cameraPosition.z : 0;
      const cullDistance = hasCamera ? resolveCandleCullDistance(opts?.cullDistance) : Infinity;

      let anyVisible = false;
      for (let i = 0; i < zoneEntries.length; i++) {
        const entry = zoneEntries[i];
        const wasCulled = entry.culled;
        let nextCulled = false;

        if (hasCamera) {
          const dx = entry.cx - camX;
          const dz = entry.cz - camZ;
          const distSq = dx * dx + dz * dz;
          const toCull = cullDistance + entry.radius + GOTHIC_CANDLE_HALF_HYSTERESIS;
          const fromCull = cullDistance + entry.radius - GOTHIC_CANDLE_HALF_HYSTERESIS;
          const toCullSq = toCull > 0 ? toCull * toCull : 0;
          const fromCullSq = fromCull > 0 ? fromCull * fromCull : 0;

          nextCulled = wasCulled;
          if (wasCulled) {
            if (distSq < fromCullSq) nextCulled = false;
          } else if (distSq > toCullSq) {
            nextCulled = true;
          }
        }

        if (nextCulled !== wasCulled) {
          entry.culled = nextCulled;
          const showCandles = !nextCulled && entry.activeCandles > 0;
          entry.bodyMesh.visible = showCandles;
          entry.flameMesh.visible = showCandles;
          entry.emberPoints.visible = !nextCulled && entry.activeEmbers > 0;
        }

        if (nextCulled) continue;
        anyVisible = true;

        if (reducedMotion) {
          if (wasCulled || entry.poseDirty) {
            applyZonePose(entry, lastAnimatedTime);
            entry.poseDirty = false;
          }
        } else {
          applyZonePose(entry, time);
          entry.poseDirty = false;
        }
      }

      if (!reducedMotion && anyVisible) {
        lastAnimatedTime = time;
        emberMaterial.uniforms.uTime.value = time;
      }
    },
    getStats() {
      let activeCandles = 0;
      let maxCandles = 0;
      let activeEmbers = 0;
      let maxEmbers = 0;
      for (let i = 0; i < zoneEntries.length; i++) {
        const entry = zoneEntries[i];
        activeCandles += entry.activeCandles;
        maxCandles += entry.maxCandles;
        activeEmbers += entry.activeEmbers;
        maxEmbers += entry.maxEmbers;
      }
      return {
        zoneCount: zoneEntries.length,
        activeCandles,
        maxCandles,
        activeEmbers,
        maxEmbers,
        drawCallsPerZone: 2,
      };
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      clearZones();
      group.parent?.remove(group);
      unregisterDirectDitherMaterial(bodyMaterial);
      unregisterDirectDitherMaterial(flameMaterial);
      bodyGeometry.dispose();
      bodyMaterial.dispose();
      flameGeometry.dispose();
      flameMaterial.dispose();
      emberMaterial.dispose();
    },
  };
}
