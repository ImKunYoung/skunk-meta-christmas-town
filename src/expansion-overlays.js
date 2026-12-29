import * as THREE from 'three';
import { benches as districtBenches } from '../shared/navigation.js';

const DEFAULT_ACCENT = 0xffc845;
const DEFAULT_SECONDARY = 0x45fff4;
const MAX_LANTERN_COUNT = 24;

function parseHexColor(value, fallback) {
  if (typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 0xffffff) {
    return Math.trunc(value);
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    const match = trimmed.match(/^(?:#|0x)([0-9a-f]{6})$/i);
    if (match) return Number.parseInt(match[1], 16);
  }
  return fallback;
}

function createSharedMaterialPool() {
  const pool = new Map();
  return {
    get(key, options) {
      let mat = pool.get(key);
      if (!mat) {
        mat = new THREE.MeshStandardMaterial(options);
        pool.set(key, mat);
      }
      return mat;
    },
    size() {
      return pool.size;
    },
    dispose() {
      for (const mat of pool.values()) {
        mat.dispose();
      }
      pool.clear();
    },
  };
}

function createSharedGeometryPool() {
  const pool = new Map();
  return {
    get(key, factory) {
      let geo = pool.get(key);
      if (!geo) {
        geo = factory();
        pool.set(key, geo);
      }
      return geo;
    },
    size() {
      return pool.size;
    },
    dispose() {
      for (const geo of pool.values()) {
        geo.dispose();
      }
      pool.clear();
    },
  };
}

function makeStaticInstancedMesh(geometry, material, count) {
  const mesh = new THREE.InstancedMesh(geometry, material, count);
  mesh.matrixAutoUpdate = false;
  mesh.frustumCulled = true;
  return mesh;
}

function buildLanternPavilion(def, { geometries, materials }) {
  const x = Number.isFinite(def.x) ? def.x : 0;
  const north = Number.isFinite(def.north) ? def.north : 0;
  const floor = Number.isFinite(def.floor) ? def.floor : 0;
  const radius = Number.isFinite(def.radius) && def.radius > 0 ? def.radius : 4.0;
  const lanternCount = Math.max(4, Math.min(MAX_LANTERN_COUNT, Math.trunc(def.lanternCount ?? 8)));
  const accent = parseHexColor(def.accent, DEFAULT_ACCENT);
  const secondary = parseHexColor(def.secondary, DEFAULT_SECONDARY);
  const z = -north;

  const pillarGeo = geometries.get('pillar', () => new THREE.CylinderGeometry(0.14, 0.18, 3.6, 8));
  const beamGeo = geometries.get('beam', () => new THREE.BoxGeometry(1.0, 0.16, 0.18));
  const lanternGeo = geometries.get('lantern', () => new THREE.SphereGeometry(0.24, 8, 6));
  const plinthGeo = geometries.get('plinth', () => new THREE.CylinderGeometry(0.55, 0.65, 0.4, 8));

  const stoneMat = materials.get('stone', { color: 0x3b2854, roughness: 0.72 });
  const trimMat = materials.get('trim', {
    color: 0xffffff,
    emissive: 0x3a2040,
    emissiveIntensity: 0.25,
    roughness: 0.45,
  });
  const lanternMat = materials.get('lantern-glow', {
    color: 0xffffff,
    emissive: 0xffd27a,
    emissiveIntensity: 1.4,
    roughness: 0.25,
  });

  const pillarCount = 4;
  const instances = [];
  const helper = new THREE.Object3D();
  const span = radius * Math.SQRT2;

  for (let i = 0; i < pillarCount; i++) {
    const angle = (i * Math.PI) / 2 + Math.PI / 4;
    const px = x + Math.cos(angle) * radius;
    const pz = z + Math.sin(angle) * radius;

    helper.position.set(px, floor + 1.8, pz);
    helper.rotation.set(0, 0, 0);
    helper.scale.set(1, 1, 1);
    helper.updateMatrix();
    instances.push({
      geometry: pillarGeo,
      material: stoneMat,
      matrix: helper.matrix.clone(),
    });

    helper.position.set(px, floor + 0.2, pz);
    helper.updateMatrix();
    instances.push({
      geometry: plinthGeo,
      material: stoneMat,
      matrix: helper.matrix.clone(),
    });

    const nextAngle = ((i + 1) * Math.PI) / 2 + Math.PI / 4;
    const nx = x + Math.cos(nextAngle) * radius;
    const nz = z + Math.sin(nextAngle) * radius;
    helper.position.set((px + nx) * 0.5, floor + 3.55, (pz + nz) * 0.5);
    helper.rotation.set(0, -Math.atan2(nz - pz, nx - px), 0);
    helper.scale.set(span, 1, 1);
    helper.updateMatrix();
    instances.push({
      geometry: beamGeo,
      material: trimMat,
      matrix: helper.matrix.clone(),
      color: i % 2 === 0 ? accent : secondary,
    });
  }

  for (let i = 0; i < lanternCount; i++) {
    const angle = (i / lanternCount) * Math.PI * 2;
    const lr = radius * 0.88;
    helper.position.set(x + Math.cos(angle) * lr, floor + 3.15, z + Math.sin(angle) * lr);
    helper.rotation.set(0, 0, 0);
    helper.scale.set(1, 1.25, 1);
    helper.updateMatrix();
    instances.push({
      geometry: lanternGeo,
      material: lanternMat,
      matrix: helper.matrix.clone(),
      color: i % 2 === 0 ? accent : secondary,
    });
  }

  return {
    id: def.id ?? 'lantern-pavilion',
    instances,
    instanceCount: instances.length,
  };
}

function buildPlazaKiosk(def, { geometries, materials }) {
  const x = Number.isFinite(def.x) ? def.x : 0;
  const north = Number.isFinite(def.north) ? def.north : 0;
  const floor = Number.isFinite(def.floor) ? def.floor : 0;
  const z = -north;
  const yaw = Number.isFinite(def.yaw) ? def.yaw : 0;
  const accent = parseHexColor(def.accent, DEFAULT_ACCENT);

  const baseGeo = geometries.get('kiosk-base', () => new THREE.BoxGeometry(2.6, 1.1, 1.8));
  const roofGeo = geometries.get('kiosk-roof', () => new THREE.ConeGeometry(2.2, 1.2, 4));
  const stoneMat = materials.get('stone', { color: 0x3b2854, roughness: 0.72 });
  const trimMat = materials.get('trim', {
    color: 0xffffff,
    emissive: 0x3a2040,
    emissiveIntensity: 0.25,
    roughness: 0.45,
  });

  const helper = new THREE.Object3D();
  const instances = [];

  helper.position.set(x, floor + 0.55, z);
  helper.rotation.set(0, yaw, 0);
  helper.scale.set(1, 1, 1);
  helper.updateMatrix();
  instances.push({
    geometry: baseGeo,
    material: stoneMat,
    matrix: helper.matrix.clone(),
  });

  helper.position.set(x, floor + 2.6, z);
  helper.rotation.set(0, yaw + Math.PI / 4, 0);
  helper.updateMatrix();
  instances.push({
    geometry: roofGeo,
    material: trimMat,
    matrix: helper.matrix.clone(),
    color: accent,
  });

  return {
    id: def.id ?? 'plaza-kiosk',
    instances,
    instanceCount: instances.length,
  };
}

function buildStationStair(def, { geometries, materials }) {
  const x0 = Number.isFinite(def.x0) ? def.x0 : 0;
  const x1 = Number.isFinite(def.x1) ? def.x1 : x0 + 1.8;
  const n0 = Number.isFinite(def.n0) ? def.n0 : 0;
  const n1 = Number.isFinite(def.n1) ? def.n1 : n0 + 6.0;
  const z0 = Number.isFinite(def.z0) ? def.z0 : 0;
  const z1 = Number.isFinite(def.z1) ? def.z1 : z0 + 4.0;
  const axis = def.axis === 'x' ? 'x' : 'y';
  const accent = parseHexColor(def.accent, DEFAULT_ACCENT);

  const boxGeo = geometries.get('unit-box', () => new THREE.BoxGeometry(1, 1, 1));
  const lanternGeo = geometries.get('lantern', () => new THREE.SphereGeometry(0.24, 8, 6));

  const ironMat = materials.get('iron', { color: 0x262936, roughness: 0.55, metalness: 0.45 });
  const trimMat = materials.get('trim', {
    color: 0xffffff,
    emissive: 0x3a2040,
    emissiveIntensity: 0.25,
    roughness: 0.45,
  });
  const lanternMat = materials.get('lantern-glow', {
    color: 0xffffff,
    emissive: 0xffd27a,
    emissiveIntensity: 1.4,
    roughness: 0.25,
  });

  const helper = new THREE.Object3D();
  const instances = [];

  const pushBox = (px, py, pz, sx, sy, sz, rx, ry, rz, material, color) => {
    helper.position.set(px, py, pz);
    helper.rotation.set(rx, ry, rz);
    helper.scale.set(sx, sy, sz);
    helper.updateMatrix();
    const inst = { geometry: boxGeo, material, matrix: helper.matrix.clone() };
    if (color !== undefined) inst.color = color;
    instances.push(inst);
  };

  const dx = Math.abs(x1 - x0);
  const dn = Math.abs(n1 - n0);
  const run = axis === 'x' ? dx : dn;
  const width = axis === 'x' ? dn : dx;
  const rise = z1 - z0;
  const slopeLen = Math.hypot(run, rise);
  const steps = Math.max(4, Math.min(32, Math.round(run / 0.38)));
  const treadRun = run / steps;
  const treadThick = Math.max(0.08, Math.min(0.2, Math.abs(rise) / steps + 0.04));

  // Stepped iron treads
  for (let i = 0; i < steps; i++) {
    const t = (i + 0.5) / steps;
    const stepY = z0 + t * rise - treadThick * 0.5;
    if (axis === 'y') {
      const sn = n0 + t * (n1 - n0);
      pushBox((x0 + x1) * 0.5, stepY, -sn, width, treadThick, treadRun + 0.04, 0, 0, 0, ironMat);
    } else {
      const sx = x0 + t * (x1 - x0);
      pushBox(sx, stepY, -(n0 + n1) * 0.5, treadRun + 0.04, treadThick, width, 0, 0, 0, ironMat);
    }
  }

  // Twin sloped stringers and handrails
  const midX = (x0 + x1) * 0.5;
  const midN = (n0 + n1) * 0.5;
  const midY = (z0 + z1) * 0.5;
  const halfW = width * 0.5 - 0.06;
  const pitch = axis === 'y' ? Math.atan2(rise, n1 - n0) : Math.atan2(rise, x1 - x0);

  for (const side of [-1, 1]) {
    if (axis === 'y') {
      const sx = midX + side * halfW;
      pushBox(sx, midY - 0.14, -midN, 0.12, 0.24, slopeLen, pitch, 0, 0, ironMat);
      pushBox(sx, midY + 0.94, -midN, 0.1, 0.08, slopeLen, pitch, 0, 0, trimMat, accent);
      pushBox(sx, midY + 0.48, -midN, 0.06, 0.06, slopeLen, pitch, 0, 0, ironMat);
    } else {
      const sz = -midN + side * halfW;
      pushBox(midX, midY - 0.14, sz, slopeLen, 0.24, 0.12, 0, 0, pitch, ironMat);
      pushBox(midX, midY + 0.94, sz, slopeLen, 0.08, 0.1, 0, 0, pitch, trimMat, accent);
      pushBox(midX, midY + 0.48, sz, slopeLen, 0.06, 0.06, 0, 0, pitch, ironMat);
    }
  }

  // Vertical railing posts and glowing newel lanterns at bottom and top
  const postCount = Math.max(2, Math.min(8, Math.round(run / 2.0) + 1));
  for (let i = 0; i < postCount; i++) {
    const t = i / (postCount - 1);
    const py = z0 + t * rise;
    const isEnd = i === 0 || i === postCount - 1;
    for (const side of [-1, 1]) {
      const px = axis === 'y' ? midX + side * halfW : x0 + t * (x1 - x0);
      const pz = axis === 'y' ? -(n0 + t * (n1 - n0)) : -midN + side * halfW;
      pushBox(px, py + 0.48, pz, 0.08, 0.96, 0.08, 0, 0, 0, ironMat);
      if (isEnd && def.lanterns !== false) {
        helper.position.set(px, py + 1.12, pz);
        helper.rotation.set(0, 0, 0);
        helper.scale.set(0.65, 0.85, 0.65);
        helper.updateMatrix();
        instances.push({
          geometry: lanternGeo,
          material: lanternMat,
          matrix: helper.matrix.clone(),
          color: accent,
        });
      }
    }
  }

  // Optional landing slabs (bottom / top)
  if (Array.isArray(def.landings)) {
    for (const land of def.landings) {
      if (!land) continue;
      const lx0 = Number.isFinite(land.x0) ? land.x0 : x0;
      const lx1 = Number.isFinite(land.x1) ? land.x1 : x1;
      const ln0 = Number.isFinite(land.n0) ? land.n0 : n0;
      const ln1 = Number.isFinite(land.n1) ? land.n1 : n1;
      const lz = Number.isFinite(land.floor) ? land.floor : z1;
      pushBox(
        (lx0 + lx1) * 0.5,
        lz - 0.12,
        -(ln0 + ln1) * 0.5,
        Math.abs(lx1 - lx0),
        0.24,
        Math.abs(ln1 - ln0),
        0,
        0,
        0,
        ironMat,
      );
    }
  }

  return {
    id: def.id ?? 'station-stair',
    instances,
    instanceCount: instances.length,
  };
}

function buildTerraceBridge(def, { geometries, materials }) {
  const x0 = Number.isFinite(def.x0) ? def.x0 : 0;
  const x1 = Number.isFinite(def.x1) ? def.x1 : x0 + 10;
  const n0 = Number.isFinite(def.n0) ? def.n0 : 0;
  const n1 = Number.isFinite(def.n1) ? def.n1 : n0 + 2.1;
  const floor = Number.isFinite(def.floor) ? def.floor : 0;
  const accent = parseHexColor(def.accent, DEFAULT_ACCENT);
  const secondary = parseHexColor(def.secondary, DEFAULT_SECONDARY);

  const boxGeo = geometries.get('unit-box', () => new THREE.BoxGeometry(1, 1, 1));
  const lanternGeo = geometries.get('lantern', () => new THREE.SphereGeometry(0.24, 8, 6));

  const ironMat = materials.get('iron', { color: 0x262936, roughness: 0.55, metalness: 0.45 });
  const trimMat = materials.get('trim', {
    color: 0xffffff,
    emissive: 0x3a2040,
    emissiveIntensity: 0.25,
    roughness: 0.45,
  });
  const lanternMat = materials.get('lantern-glow', {
    color: 0xffffff,
    emissive: 0xffd27a,
    emissiveIntensity: 1.4,
    roughness: 0.25,
  });

  const helper = new THREE.Object3D();
  const instances = [];

  const pushBox = (px, py, pz, sx, sy, sz, material, color) => {
    helper.position.set(px, py, pz);
    helper.rotation.set(0, 0, 0);
    helper.scale.set(sx, sy, sz);
    helper.updateMatrix();
    const inst = { geometry: boxGeo, material, matrix: helper.matrix.clone() };
    if (color !== undefined) inst.color = color;
    instances.push(inst);
  };

  const dx = Math.abs(x1 - x0);
  const dn = Math.abs(n1 - n0);
  const cx = (x0 + x1) * 0.5;
  const cz = -(n0 + n1) * 0.5;
  const alongX = dx >= dn;
  const span = alongX ? dx : dn;
  const width = alongX ? dn : dx;

  // Main iron deck slab and gilded edge trim
  pushBox(cx, floor - 0.14, cz, dx, 0.28, dn, ironMat);

  const halfW = width * 0.5 - 0.06;
  for (const side of [-1, 1]) {
    if (alongX) {
      const rz = cz + side * halfW;
      pushBox(cx, floor - 0.02, rz, span, 0.08, 0.12, trimMat, accent);
      pushBox(cx, floor + 0.96, rz, span, 0.08, 0.1, trimMat, accent);
      pushBox(cx, floor + 0.5, rz, span, 0.06, 0.06, ironMat);
    } else {
      const rx = cx + side * halfW;
      pushBox(rx, floor - 0.02, cz, 0.12, 0.08, span, trimMat, accent);
      pushBox(rx, floor + 0.96, cz, 0.1, 0.08, span, trimMat, accent);
      pushBox(rx, floor + 0.5, cz, 0.06, 0.06, span, ironMat);
    }
  }

  // Railing posts & hanging lanterns along the bridge span
  const postCount = Math.max(3, Math.min(10, Math.round(span / 4.5) + 1));
  const lanternStride = postCount > 6 ? 2 : 1;
  for (let i = 0; i < postCount; i++) {
    const t = i / (postCount - 1);
    const hasLantern = i === 0 || i === postCount - 1 || i % lanternStride === 0;
    const lanternColor = i % 2 === 0 ? accent : secondary;
    for (const side of [-1, 1]) {
      const px = alongX ? x0 + t * (x1 - x0) : cx + side * halfW;
      const pz = alongX ? cz + side * halfW : -(n0 + t * (n1 - n0));
      pushBox(px, floor + 0.52, pz, 0.09, 1.04, 0.09, ironMat);
      if (hasLantern) {
        helper.position.set(px, floor + 1.24, pz);
        helper.rotation.set(0, 0, 0);
        helper.scale.set(0.7, 0.9, 0.7);
        helper.updateMatrix();
        instances.push({
          geometry: lanternGeo,
          material: lanternMat,
          matrix: helper.matrix.clone(),
          color: lanternColor,
        });
      }
    }
  }

  return {
    id: def.id ?? 'terrace-bridge',
    instances,
    instanceCount: instances.length,
  };
}

function buildTrolleyInfillStation(def, { geometries, materials }) {
  const deck = def.deck;
  if (!deck) return null;
  const x0 = Number.isFinite(deck.x0) ? deck.x0 : 0;
  const x1 = Number.isFinite(deck.x1) ? deck.x1 : x0 + 8;
  const n0 = Number.isFinite(deck.n0) ? deck.n0 : 0;
  const n1 = Number.isFinite(deck.n1) ? deck.n1 : n0 + 6;
  const floor = Number.isFinite(def.floor) ? def.floor : 0;
  const groundFloor = Number.isFinite(def.groundFloor) ? def.groundFloor : floor - 6;
  const accent = parseHexColor(def.accent, DEFAULT_ACCENT);
  const secondary = parseHexColor(def.secondary, DEFAULT_SECONDARY);

  const boxGeo = geometries.get('unit-box', () => new THREE.BoxGeometry(1, 1, 1));
  const pillarGeo = geometries.get('pillar', () => new THREE.CylinderGeometry(0.14, 0.18, 3.6, 8));
  const lanternGeo = geometries.get('lantern', () => new THREE.SphereGeometry(0.24, 8, 6));

  const stoneMat = materials.get('stone', { color: 0x3b2854, roughness: 0.72 });
  const trimMat = materials.get('trim', {
    color: 0xffffff,
    emissive: 0x3a2040,
    emissiveIntensity: 0.25,
    roughness: 0.45,
  });
  const lanternMat = materials.get('lantern-glow', {
    color: 0xffffff,
    emissive: 0xffd27a,
    emissiveIntensity: 1.4,
    roughness: 0.25,
  });

  const instances = [];
  const helper = new THREE.Object3D();

  const pushBox = (cx, cy, cz, sx, sy, sz, mat, color = null, rx = 0, ry = 0, rz = 0) => {
    helper.position.set(cx, cy, cz);
    helper.rotation.set(rx, ry, rz);
    helper.scale.set(sx, sy, sz);
    helper.updateMatrix();
    instances.push({
      geometry: boxGeo,
      material: mat,
      matrix: helper.matrix.clone(),
      ...(color !== null ? { color } : {}),
    });
  };

  const pushPillar = (cx, yBottom, yTop, cz, radiusScale = 1) => {
    const height = Math.max(0.4, yTop - yBottom);
    helper.position.set(cx, yBottom + height * 0.5, cz);
    helper.rotation.set(0, 0, 0);
    helper.scale.set(radiusScale, height / 3.6, radiusScale);
    helper.updateMatrix();
    instances.push({
      geometry: pillarGeo,
      material: stoneMat,
      matrix: helper.matrix.clone(),
    });
  };

  const pushLantern = (cx, cy, cz, color) => {
    helper.position.set(cx, cy, cz);
    helper.rotation.set(0, 0, 0);
    helper.scale.set(1, 1.2, 1);
    helper.updateMatrix();
    instances.push({
      geometry: lanternGeo,
      material: lanternMat,
      matrix: helper.matrix.clone(),
      color,
    });
  };

  const deckW = Math.max(1, x1 - x0);
  const deckD = Math.max(1, n1 - n0);
  const deckCx = (x0 + x1) * 0.5;
  const deckCz = -((n0 + n1) * 0.5);

  // Platform deck slab + luminous gold safety curb
  pushBox(deckCx, floor - 0.22, deckCz, deckW, 0.44, deckD, stoneMat);
  pushBox(deckCx, floor - 0.04, deckCz, deckW + 0.18, 0.1, deckD + 0.18, trimMat, accent);

  // Canopy columns, fascia roof, and hanging station lanterns
  const canopyH = 3.6;
  const insetX = Math.min(0.6, deckW * 0.12);
  const insetN = Math.min(0.6, deckD * 0.12);
  const px0 = x0 + insetX;
  const px1 = x1 - insetX;
  const pz0 = -(n0 + insetN);
  const pz1 = -(n1 - insetN);
  for (const px of [px0, px1]) {
    for (const pz of [pz0, pz1]) {
      pushPillar(px, floor, floor + canopyH, pz, 1.0);
      // Structural viaduct piers extending from platform down to street level
      pushPillar(px, groundFloor, floor - 0.4, pz, 1.6);
      pushLantern(px, floor + canopyH - 0.42, pz, accent);
    }
  }
  pushBox(deckCx, floor + canopyH + 0.12, deckCz, deckW + 0.4, 0.24, deckD + 0.4, stoneMat);
  pushBox(
    deckCx,
    floor + canopyH - 0.02,
    deckCz,
    deckW + 0.52,
    0.12,
    deckD + 0.52,
    trimMat,
    secondary,
  );
  pushLantern(deckCx, floor + canopyH - 0.36, pz0, secondary);
  pushLantern(deckCx, floor + canopyH - 0.36, pz1, secondary);

  // Switchback stair tower landings, sloped flights, and corner posts
  const landings = Array.isArray(def.landings) ? def.landings : [];
  for (const l of landings) {
    const lw = Math.max(0.5, l[1] - l[0]);
    const ld = Math.max(0.5, l[3] - l[2]);
    const lcx = (l[0] + l[1]) * 0.5;
    const lcz = -((l[2] + l[3]) * 0.5);
    const ly = l[4];
    pushBox(lcx, ly - 0.16, lcz, lw, 0.32, ld, stoneMat);
    pushBox(lcx, ly - 0.04, lcz, lw + 0.1, 0.08, ld + 0.1, trimMat, secondary);
  }

  const flights = Array.isArray(def.flights) ? def.flights : [];
  for (const f of flights) {
    const fw = Math.max(0.5, f[1] - f[0]);
    const runN = Math.max(0.5, f[3] - f[2]);
    const hStart = f[4];
    const hEnd = f[5];
    const axis = f[6] === 'x' ? 'x' : 'y';
    const dh = hEnd - hStart;
    const fcx = (f[0] + f[1]) * 0.5;
    const fcy = (hStart + hEnd) * 0.5 - 0.16;
    const fcz = -((f[2] + f[3]) * 0.5);
    if (axis === 'x') {
      const slopeLen = Math.hypot(fw, dh);
      const pitch = Math.atan2(dh, fw);
      // Rotating around +Z by +pitch raises the +X end when dh > 0
      pushBox(fcx, fcy, fcz, slopeLen, 0.3, runN, stoneMat, null, 0, 0, pitch);
      for (const rn of [f[2] + 0.08, f[3] - 0.08]) {
        pushBox(fcx, fcy + 0.92, -rn, slopeLen, 0.09, 0.09, trimMat, accent, 0, 0, pitch);
      }
    } else {
      const slopeLen = Math.hypot(runN, dh);
      const pitch = Math.atan2(dh, runN);
      // In Three.js (-Z = north), rotating around +X by +pitch raises the -Z (north) end when dh > 0
      pushBox(fcx, fcy, fcz, fw, 0.3, slopeLen, stoneMat, null, pitch, 0, 0);
      for (const rx of [f[0] + 0.08, f[1] - 0.08]) {
        pushBox(rx, fcy + 0.92, fcz, 0.09, 0.09, slopeLen, trimMat, accent, pitch, 0, 0);
      }
    }
  }

  if (def.towerBounds) {
    const [tx0, tx1, tn0, tn1] = def.towerBounds;
    for (const tx of [tx0 + 0.16, tx1 - 0.16]) {
      for (const tz of [-(tn0 + 0.16), -(tn1 - 0.16)]) {
        pushPillar(tx, groundFloor, floor + 0.9, tz, 1.0);
      }
    }
  }

  return {
    id: def.id ?? 'trolley-infill-station',
    instances,
    instanceCount: instances.length,
  };
}

function buildCafeTerrace(def, { geometries, materials }) {
  const x = Number.isFinite(def.x) ? def.x : 0;
  const north = Number.isFinite(def.north) ? def.north : 0;
  const floor = Number.isFinite(def.floor) ? def.floor : 0;
  const z = -north;
  const yaw = Number.isFinite(def.yaw) ? def.yaw : 0;
  const width = Number.isFinite(def.width) && def.width > 0 ? def.width : 4.8;
  const depth = Number.isFinite(def.depth) && def.depth > 0 ? def.depth : 3.6;
  const accent = parseHexColor(def.accent, DEFAULT_ACCENT);
  const secondary = parseHexColor(def.secondary, DEFAULT_SECONDARY);

  const pillarGeo = geometries.get('pillar', () => new THREE.CylinderGeometry(0.14, 0.18, 3.6, 8));
  const plinthGeo = geometries.get('plinth', () => new THREE.CylinderGeometry(0.55, 0.65, 0.4, 8));
  const beamGeo = geometries.get('beam', () => new THREE.BoxGeometry(1.0, 0.16, 0.18));
  const lanternGeo = geometries.get('lantern', () => new THREE.SphereGeometry(0.24, 8, 6));
  const tableGeo = geometries.get(
    'cafe-table',
    () => new THREE.CylinderGeometry(0.68, 0.68, 0.08, 12),
  );

  const stoneMat = materials.get('stone', { color: 0x3b2854, roughness: 0.72 });
  const trimMat = materials.get('trim', {
    color: 0xffffff,
    emissive: 0x3a2040,
    emissiveIntensity: 0.25,
    roughness: 0.45,
  });
  const lanternMat = materials.get('lantern-glow', {
    color: 0xffffff,
    emissive: 0xffd27a,
    emissiveIntensity: 1.4,
    roughness: 0.25,
  });

  const cosY = Math.cos(yaw);
  const sinY = Math.sin(yaw);
  const toWorld = (lx, lz) => [x + lx * cosY + lz * sinY, z - lx * sinY + lz * cosY];

  const hw = width * 0.5;
  const hd = depth * 0.5;
  const corners = [
    [-hw, -hd],
    [hw, -hd],
    [hw, hd],
    [-hw, hd],
  ];

  const helper = new THREE.Object3D();
  const instances = [];

  for (let i = 0; i < corners.length; i++) {
    const [cx, cz] = toWorld(corners[i][0], corners[i][1]);

    helper.position.set(cx, floor + 1.5, cz);
    helper.rotation.set(0, yaw, 0);
    helper.scale.set(0.85, 0.84, 0.85);
    helper.updateMatrix();
    instances.push({
      geometry: pillarGeo,
      material: stoneMat,
      matrix: helper.matrix.clone(),
    });

    helper.position.set(cx, floor + 0.18, cz);
    helper.scale.set(0.62, 0.9, 0.62);
    helper.updateMatrix();
    instances.push({
      geometry: plinthGeo,
      material: stoneMat,
      matrix: helper.matrix.clone(),
    });

    const next = corners[(i + 1) % corners.length];
    const [nx, nz] = toWorld(next[0], next[1]);
    const span = Math.hypot(nx - cx, nz - cz);
    helper.position.set((cx + nx) * 0.5, floor + 3.02, (cz + nz) * 0.5);
    helper.rotation.set(0, -Math.atan2(nz - cz, nx - cx), 0);
    helper.scale.set(span, 1, 1);
    helper.updateMatrix();
    instances.push({
      geometry: beamGeo,
      material: trimMat,
      matrix: helper.matrix.clone(),
      color: i % 2 === 0 ? accent : secondary,
    });
  }

  // Hanging terrace lanterns along the perimeter beams
  const lanternCoords = [
    [-hw * 0.5, -hd],
    [hw * 0.5, -hd],
    [hw, 0],
    [hw * 0.5, hd],
    [-hw * 0.5, hd],
    [-hw, 0],
  ];
  for (let i = 0; i < lanternCoords.length; i++) {
    const [lx, lz] = toWorld(lanternCoords[i][0], lanternCoords[i][1]);
    helper.position.set(lx, floor + 2.68, lz);
    helper.rotation.set(0, 0, 0);
    helper.scale.set(0.85, 1.1, 0.85);
    helper.updateMatrix();
    instances.push({
      geometry: lanternGeo,
      material: lanternMat,
      matrix: helper.matrix.clone(),
      color: i % 2 === 0 ? accent : secondary,
    });
  }

  // Two bistro cafe tables inside the pergola
  for (let i = 0; i < 2; i++) {
    const offset = (i === 0 ? -1 : 1) * width * 0.24;
    const [tx, tz] = toWorld(offset, 0);
    helper.position.set(tx, floor + 0.36, tz);
    helper.rotation.set(0, yaw, 0);
    helper.scale.set(0.32, 1.8, 0.32);
    helper.updateMatrix();
    instances.push({
      geometry: plinthGeo,
      material: stoneMat,
      matrix: helper.matrix.clone(),
    });

    helper.position.set(tx, floor + 0.78, tz);
    helper.rotation.set(0, yaw, 0);
    helper.scale.set(1, 1, 1);
    helper.updateMatrix();
    instances.push({
      geometry: tableGeo,
      material: trimMat,
      matrix: helper.matrix.clone(),
      color: i === 0 ? accent : secondary,
    });
  }

  return {
    id: def.id ?? 'cafe-terrace',
    instances,
    instanceCount: instances.length,
  };
}

function buildCasaHearth(def, { geometries, materials }) {
  const x = Number.isFinite(def.x) ? def.x : 0;
  const north = Number.isFinite(def.north) ? def.north : 0;
  const floor = Number.isFinite(def.floor) ? def.floor : 0;
  const z = -north;
  const yaw = Number.isFinite(def.yaw) ? def.yaw : 0;
  const accent = parseHexColor(def.accent, DEFAULT_ACCENT);
  const secondary = parseHexColor(def.secondary, DEFAULT_SECONDARY);

  const pillarGeo = geometries.get('pillar', () => new THREE.CylinderGeometry(0.14, 0.18, 3.6, 8));
  const plinthGeo = geometries.get('plinth', () => new THREE.CylinderGeometry(0.55, 0.65, 0.4, 8));
  const beamGeo = geometries.get('beam', () => new THREE.BoxGeometry(1.0, 0.16, 0.18));
  const lanternGeo = geometries.get('lantern', () => new THREE.SphereGeometry(0.24, 8, 6));

  const stoneMat = materials.get('stone', { color: 0x3b2854, roughness: 0.72 });
  const trimMat = materials.get('trim', {
    color: 0xffffff,
    emissive: 0x3a2040,
    emissiveIntensity: 0.25,
    roughness: 0.45,
  });
  const lanternMat = materials.get('lantern-glow', {
    color: 0xffffff,
    emissive: 0xffd27a,
    emissiveIntensity: 1.4,
    roughness: 0.25,
  });

  const cos = Math.cos(yaw);
  const sin = Math.sin(yaw);
  const toWorld = (lx, lz) => [x + lx * cos - lz * sin, z + lx * sin + lz * cos];

  const instances = [];
  const helper = new THREE.Object3D();

  // Central stone hearth plinth base
  helper.position.set(x, floor + 0.24, z);
  helper.rotation.set(0, -yaw, 0);
  helper.scale.set(1.15, 1.2, 0.58);
  helper.updateMatrix();
  instances.push({
    geometry: plinthGeo,
    material: stoneMat,
    matrix: helper.matrix.clone(),
  });

  // Two slender stone framing jambs flanking the hearth opening
  for (const sx of [-0.62, 0.62]) {
    const [px, pz] = toWorld(sx, 0);
    helper.position.set(px, floor + 0.72, pz);
    helper.rotation.set(0, -yaw, 0);
    helper.scale.set(0.68, 0.4, 0.68);
    helper.updateMatrix();
    instances.push({
      geometry: pillarGeo,
      material: stoneMat,
      matrix: helper.matrix.clone(),
    });
  }

  // Painted mantel shelf & decorative upper crown beam
  for (const [my, mw, color] of [
    [1.46, 1.6, accent],
    [2.05, 1.25, secondary],
  ]) {
    helper.position.set(x, floor + my, z);
    helper.rotation.set(0, -yaw, 0);
    helper.scale.set(mw, 0.9, 1.85);
    helper.updateMatrix();
    instances.push({
      geometry: beamGeo,
      material: trimMat,
      matrix: helper.matrix.clone(),
      color,
    });
  }

  // Warm hearth ember brazier at center & twin mantel candle lanterns
  const [ex, ez] = toWorld(0, -0.06);
  helper.position.set(ex, floor + 0.72, ez);
  helper.rotation.set(0, 0, 0);
  helper.scale.set(1.15, 0.95, 1.15);
  helper.updateMatrix();
  instances.push({
    geometry: lanternGeo,
    material: lanternMat,
    matrix: helper.matrix.clone(),
    color: accent,
  });

  for (const lx of [-0.55, 0.55]) {
    const [cx, cz] = toWorld(lx, -0.05);
    helper.position.set(cx, floor + 1.72, cz);
    helper.rotation.set(0, 0, 0);
    helper.scale.set(0.62, 0.9, 0.62);
    helper.updateMatrix();
    instances.push({
      geometry: lanternGeo,
      material: lanternMat,
      matrix: helper.matrix.clone(),
      color: secondary,
    });
  }

  return {
    id: def.id ?? 'casa-hearth',
    instances,
    instanceCount: instances.length,
  };
}

export function createExpansionOverlayRegistry() {
  const builders = new Map([
    ['lantern-pavilion', buildLanternPavilion],
    ['plaza-kiosk', buildPlazaKiosk],
    ['cafe-terrace', buildCafeTerrace],
    ['casa-hearth', buildCasaHearth],
    ['trolley-infill-station', buildTrolleyInfillStation],
    ['station-stair', buildStationStair],
    ['terrace-bridge', buildTerraceBridge],
  ]);

  return {
    register(kind, builder) {
      if (typeof kind !== 'string' || !kind || typeof builder !== 'function') {
        throw new TypeError('Overlay registration requires a non-empty kind and builder function');
      }
      builders.set(kind, builder);
    },
    get(kind) {
      return builders.get(kind) ?? null;
    },
  };
}

export function buildExpansionOverlays(
  scene,
  overlayDefs = [],
  registry = createExpansionOverlayRegistry(),
) {
  const geometries = createSharedGeometryPool();
  const materials = createSharedMaterialPool();
  const group = new THREE.Group();
  group.name = 'ExpansionOverlays';
  group.matrixAutoUpdate = false;

  const builtIds = new Set();
  const entries = [];
  const buckets = new Map();
  const directMeshes = [];
  let drawCalls = 0;
  let totalInstances = 0;

  const tempColor = new THREE.Color();

  function getOrCreateBucket(geometry, material) {
    const key = `${geometry.uuid}:${material.uuid}`;
    let bucket = buckets.get(key);
    if (!bucket) {
      bucket = {
        geometry,
        material,
        matrices: [],
        colors: [],
        hasColor: false,
        mesh: null,
      };
      buckets.set(key, bucket);
    }
    return bucket;
  }

  function rebuildBucket(bucket) {
    if (bucket.mesh) {
      group.remove(bucket.mesh);
      bucket.mesh.dispose();
      bucket.mesh = null;
    }
    const count = bucket.matrices.length;
    if (count === 0) return;
    const mesh = makeStaticInstancedMesh(bucket.geometry, bucket.material, count);
    for (let i = 0; i < count; i++) {
      mesh.setMatrixAt(i, bucket.matrices[i]);
      if (bucket.hasColor) {
        const c = bucket.colors[i];
        if (c instanceof THREE.Color) {
          mesh.setColorAt(i, c);
        } else if (typeof c === 'number' && Number.isFinite(c)) {
          mesh.setColorAt(i, tempColor.setHex(c));
        } else if (typeof c === 'string') {
          mesh.setColorAt(i, tempColor.set(c));
        } else {
          mesh.setColorAt(i, tempColor.setHex(0xffffff));
        }
      }
    }
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.computeBoundingSphere();
    bucket.mesh = mesh;
    group.add(mesh);
  }

  function mount(defs) {
    if (!Array.isArray(defs) || defs.length === 0) return entries.length;
    const dirtyBuckets = new Set();
    for (const def of defs) {
      if (!def || typeof def !== 'object') continue;
      const id = def.id ?? `${def.kind ?? 'overlay'}-${entries.length}`;
      if (builtIds.has(id)) continue;
      const builder = registry.get(def.kind);
      if (!builder) continue;
      const built = builder(def, { geometries, materials });
      if (!built) continue;
      const hasInstances = Array.isArray(built.instances);
      const hasMeshes = Array.isArray(built.meshes);
      if (!hasInstances && !hasMeshes) continue;

      builtIds.add(id);
      let addedInstances = 0;

      if (hasInstances) {
        for (const inst of built.instances) {
          if (!inst?.geometry || !inst?.material || !inst?.matrix) continue;
          const bucket = getOrCreateBucket(inst.geometry, inst.material);
          bucket.matrices.push(inst.matrix.clone());
          if (inst.color !== undefined && inst.color !== null) {
            bucket.hasColor = true;
            bucket.colors.push(inst.color instanceof THREE.Color ? inst.color.clone() : inst.color);
          } else {
            bucket.colors.push(null);
          }
          dirtyBuckets.add(bucket);
          addedInstances += 1;
        }
      }

      if (hasMeshes) {
        for (const mesh of built.meshes) {
          group.add(mesh);
          directMeshes.push(mesh);
        }
        addedInstances += built.instanceCount ?? 0;
      }

      totalInstances += addedInstances;
      entries.push({ id, kind: def.kind });
    }

    for (const bucket of dirtyBuckets) {
      rebuildBucket(bucket);
    }
    drawCalls = buckets.size + directMeshes.length;
    return entries.length;
  }

  mount(overlayDefs);
  scene.add(group);

  return {
    group,
    mount,
    getStats() {
      return {
        overlays: entries.length,
        drawCalls,
        totalInstances,
        sharedGeometries: geometries.size(),
        sharedMaterials: materials.size(),
      };
    },
    dispose() {
      scene.remove(group);
      for (const bucket of buckets.values()) {
        if (bucket.mesh) {
          bucket.mesh.dispose();
          group.remove(bucket.mesh);
          bucket.mesh = null;
        }
      }
      buckets.clear();
      for (const mesh of directMeshes) {
        mesh.dispose?.();
        group.remove(mesh);
      }
      directMeshes.length = 0;
      for (const child of [...group.children]) {
        child.dispose?.();
        group.remove(child);
      }
      geometries.dispose();
      materials.dispose();
      builtIds.clear();
      entries.length = 0;
      drawCalls = 0;
      totalInstances = 0;
    },
  };
}

const RUNTIME_BENCH_PARTS = [
  // Seat, plush wine cushion, carved backrest, and gold crest (local -Z faces forward)
  [0, 0.46, 0, 1.95, 0.08, 0.56, 0x4b2a1e],
  [0, 0.52, -0.02, 1.74, 0.05, 0.46, 0x7b2242],
  [0, 0.84, 0.24, 1.95, 0.48, 0.08, 0x4b2a1e],
  [0, 1.09, 0.24, 2.02, 0.06, 0.1, 0xe8b954],
  // Wrought-iron legs
  [-0.86, 0.23, -0.2, 0.08, 0.46, 0.09, 0x262936],
  [0, 0.23, -0.2, 0.08, 0.46, 0.09, 0x262936],
  [0.86, 0.23, -0.2, 0.08, 0.46, 0.09, 0x262936],
  [-0.86, 0.46, 0.22, 0.08, 0.92, 0.09, 0x262936],
  [0, 0.46, 0.22, 0.08, 0.92, 0.09, 0x262936],
  [0.86, 0.46, 0.22, 0.08, 0.92, 0.09, 0x262936],
  // Bronze armrests
  [-0.95, 0.65, 0.02, 0.08, 0.07, 0.56, 0xb07c45],
  [0.95, 0.65, 0.02, 0.08, 0.07, 0.56, 0xb07c45],
  // Side lantern post, glowing amber glass, and bronze cap
  [-1.12, 0.42, 0.1, 0.12, 0.84, 0.12, 0x262936],
  [-1.12, 0.92, 0.1, 0.18, 0.26, 0.18, 0xffbe55],
  [-1.12, 1.09, 0.1, 0.24, 0.08, 0.24, 0xb07c45],
];

function buildRuntimeBenchGeometry() {
  const partCount = RUNTIME_BENCH_PARTS.length;
  const vertsPerBox = 24;
  const indicesPerBox = 36;
  const positions = new Float32Array(partCount * vertsPerBox * 3);
  const normals = new Float32Array(partCount * vertsPerBox * 3);
  const colors = new Float32Array(partCount * vertsPerBox * 3);
  const indices = new Uint16Array(partCount * indicesPerBox);
  const color = new THREE.Color();

  for (let p = 0; p < partCount; p++) {
    const [cx, cy, cz, sx, sy, sz, hex] = RUNTIME_BENCH_PARTS[p];
    const box = new THREE.BoxGeometry(sx, sy, sz);
    const posAttr = box.attributes.position;
    const normAttr = box.attributes.normal;
    const idxAttr = box.index;
    const vOff = p * vertsPerBox;
    color.setHex(hex);
    for (let v = 0; v < vertsPerBox; v++) {
      const dst = (vOff + v) * 3;
      positions[dst] = posAttr.getX(v) + cx;
      positions[dst + 1] = posAttr.getY(v) + cy;
      positions[dst + 2] = posAttr.getZ(v) + cz;
      normals[dst] = normAttr.getX(v);
      normals[dst + 1] = normAttr.getY(v);
      normals[dst + 2] = normAttr.getZ(v);
      colors[dst] = color.r;
      colors[dst + 1] = color.g;
      colors[dst + 2] = color.b;
    }
    const iOff = p * indicesPerBox;
    for (let i = 0; i < indicesPerBox; i++) {
      indices[iOff + i] = idxAttr.getX(i) + vOff;
    }
    box.dispose();
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.setIndex(new THREE.BufferAttribute(indices, 1));
  geo.computeBoundingSphere();
  return geo;
}

export function createRuntimeBenches(scene, defs = districtBenches) {
  const runtimeDefs = (defs ?? []).filter((b) => b?.runtime);
  if (runtimeDefs.length === 0) return null;
  const geo = buildRuntimeBenchGeometry();
  const mat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.62,
    metalness: 0.14,
  });
  const mesh = new THREE.InstancedMesh(geo, mat, runtimeDefs.length);
  mesh.name = 'runtime-hillside-benches';
  mesh.frustumCulled = true;
  const dummy = new THREE.Object3D();
  for (let i = 0; i < runtimeDefs.length; i++) {
    const b = runtimeDefs[i];
    dummy.position.set(b.x, b.floor, -b.north);
    dummy.rotation.set(0, -(b.yaw ?? 0), 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    mesh.setMatrixAt(i, dummy.matrix);
  }
  mesh.instanceMatrix.needsUpdate = true;
  mesh.computeBoundingSphere();
  mesh.matrixAutoUpdate = false;
  mesh.updateMatrix();
  scene.add(mesh);
  return {
    mesh,
    count: runtimeDefs.length,
    dispose() {
      scene.remove(mesh);
      geo.dispose();
      mat.dispose();
    },
  };
}
