import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { transit } from '../shared/navigation.js';
import {
  CABLE_CABIN_OFFSET_Y,
  CABLE_CYCLE,
  getTransitVehicle,
  getTrolleySpecs,
  parseColorHex,
  STATION_DWELL,
  TROLLEY_DECK_OFFSET_Y,
  TROLLEY_SPEED,
} from '../shared/transit.js';
import { getCharacterPbrTextures } from './character-pbr-textures.js';
import {
  localizeCableCar,
  localizeStation,
  localizeTerminal,
  localizeTrolley,
  t,
} from './i18n-core.js';

export const CABLE_CAR_ACCENT_PALETTE = Object.freeze({
  aqua: 0x45fff4,
  cyan: 0x45fff4,
  fuchsia: 0xff36c8,
  magenta: 0xff36c8,
  gold: 0xffc845,
  marigold: 0xffa62b,
  amber: 0xffb347,
  violet: 0xa678ff,
  emerald: 0x45ff9e,
  coral: 0xff6b6b,
});

export function resolveCableCarAccentColor(color, fallback = CABLE_CAR_ACCENT_PALETTE.fuchsia) {
  if (typeof color === 'string') {
    const key = color.trim().toLowerCase();
    if (Object.hasOwn(CABLE_CAR_ACCENT_PALETTE, key)) return CABLE_CAR_ACCENT_PALETTE[key];
  }
  return parseColorHex(color, fallback);
}

const TROLLEY_DOCK_DISTANCE = 7.0;
export const CABLE_DOCK_THRESHOLD = 0.05;
// Smoothstep inverse of 0.05: 3u^2 - 2u^3 = 0.05 => u ≈ 0.13245, raw = 0.08 + u * 0.84 ≈ 0.19126
const CABLE_DOCK_RAW = 0.08 + 0.13245 * 0.84;

export function isTrolleyDocked(tr, station) {
  if (!tr || !station) return false;
  if (tr.stoppedAt?.id === station.id) return true;
  if (tr.pos && station.track) {
    const dist = Math.hypot(tr.pos.x - station.track[0], -tr.pos.z - station.track[1]);
    if (dist <= TROLLEY_DOCK_DISTANCE) return true;
  }
  return false;
}

export function isCableCarDocked(cc, endKey) {
  if (!cc) return false;
  return endKey === 'start' ? cc.u <= CABLE_DOCK_THRESHOLD : cc.u >= 1 - CABLE_DOCK_THRESHOLD;
}

export function computeTrolleyEta(trolleys, station, stations, routeLength) {
  let bestEta = Infinity;
  for (const tr of trolleys) {
    if (isTrolleyDocked(tr, station)) return 0;
    const deltaT = (((station.t - tr.t) % 1) + 1) % 1;
    let eta = (tr.dwell ?? 0) + (deltaT * routeLength) / TROLLEY_SPEED;
    for (const other of stations) {
      if (other.id === station.id || other.id === tr.stoppedAt?.id) continue;
      const dOther = (((other.t - tr.t) % 1) + 1) % 1;
      if (dOther > 1e-4 && dOther < deltaT - 1e-4) {
        eta += STATION_DWELL;
      }
    }
    if (eta < bestEta) bestEta = eta;
  }
  return Number.isFinite(bestEta) ? Math.max(0, bestEta) : null;
}

export function computeCableCarEta(lineCars, endKey) {
  let bestEta = Infinity;
  const targetCycle = endKey === 'start' ? 2 - CABLE_DOCK_RAW : 1 - CABLE_DOCK_RAW;
  for (const cc of lineCars) {
    if (isCableCarDocked(cc, endKey)) return 0;
    const cycle = (((cc.cycle ?? 0) % 2) + 2) % 2;
    const deltaCycle = (((targetCycle - cycle) % 2) + 2) % 2;
    const eta = deltaCycle * CABLE_CYCLE;
    if (eta < bestEta) bestEta = eta;
  }
  return Number.isFinite(bestEta) ? Math.max(0, bestEta) : null;
}

const { brushedMetal: metalPbr, wood: woodPbr } = getCharacterPbrTextures();

function makeMat(hex, emissive = 0, emIntensity = 0, roughness = 0.55, options = {}) {
  const { metalness = 0, map, roughnessMap, bumpMap, bumpScale } = options;
  return new THREE.MeshStandardMaterial({
    color: hex,
    roughness,
    metalness,
    ...(emissive ? { emissive, emissiveIntensity: emIntensity } : {}),
    ...(map ? { map } : {}),
    ...(roughnessMap ? { roughnessMap } : {}),
    ...(bumpMap ? { bumpMap } : {}),
    ...(bumpScale !== undefined ? { bumpScale } : {}),
  });
}

function mergeBucket(geometries) {
  try {
    const merged = mergeGeometries(geometries, false);
    if (!merged) {
      throw new Error('Failed to merge transit vehicle geometries');
    }
    return merged;
  } finally {
    for (const geom of geometries) {
      geom.dispose();
    }
  }
}

function buildTrolleyTemplateGeometries() {
  const buckets = {
    body: [],
    trim: [],
    stripe: [],
    iron: [],
    roof: [],
    winGlow: [],
    lampGlow: [],
    ivory: [],
    wood: [],
  };

  const addBox = (w, h, d, x, y, z, key) => {
    const g = new THREE.BoxGeometry(w, h, d);
    g.translate(x, y, z);
    buckets[key].push(g);
  };

  // Undercarriage chassis & bogies
  addBox(2.25, 0.45, 7.6, 0, 0.45, 0, 'iron');
  for (const wz of [-2.4, 2.4]) {
    for (const wx of [-0.88, 0.88]) {
      const wheel = new THREE.CylinderGeometry(0.32, 0.32, 0.16, 12);
      wheel.rotateZ(Math.PI / 2);
      wheel.translate(wx, 0.32, wz);
      buckets.trim.push(wheel);
    }
  }
  // Open observation floor deck (front & rear balconies like Miguel & Héctor's trolley in Image 4!)
  addBox(2.42, 0.18, 8.2, 0, 0.72, 0, 'wood');
  addBox(2.48, 0.1, 8.3, 0, 0.68, 0, 'stripe');

  // Enclosed passenger cabin in middle (z ∈ [-2.3, +2.3])
  addBox(2.38, 1.05, 4.6, 0, 1.32, 0, 'body');
  addBox(2.44, 0.14, 4.7, 0, 1.88, 0, 'trim');
  // Glowing cabin windows along both sides & ends
  for (const sx of [-1.18, 1.18]) {
    for (const wz of [-1.5, -0.5, 0.5, 1.5]) {
      addBox(0.08, 0.96, 0.74, sx, 2.38, wz, 'winGlow');
      addBox(0.11, 1.04, 0.1, sx, 2.38, wz - 0.44, 'body');
    }
  }
  for (const ez of [-2.3, 2.3]) {
    addBox(1.9, 1.0, 0.12, 0, 2.38, ez, 'winGlow');
    addBox(2.38, 0.45, 0.16, 0, 3.05, ez, 'body');
  }
  // Upper clerestory arched roof + glowing fairy-light eaves
  addBox(2.58, 0.24, 8.2, 0, 3.35, 0, 'roof');
  addBox(1.85, 0.34, 6.4, 0, 3.62, 0, 'body');
  addBox(1.92, 0.1, 6.5, 0, 3.5, 0, 'winGlow');
  for (const sx of [-1.31, 1.31]) {
    addBox(0.09, 0.11, 8.25, sx, 3.32, 0, 'stripe');
  }

  // Open Front & Rear Observation Balconies (z = ±3.2..±4.05, iron railings & corner posts!)
  for (const sz of [-1, 1]) {
    const endZ = sz * 4.02;
    addBox(2.38, 0.1, 0.1, 0, 1.65, endZ, 'trim');
    addBox(2.38, 0.62, 0.08, 0, 1.15, endZ, 'iron');
    for (const sx of [-1.12, 1.12]) {
      addBox(0.09, 2.55, 0.09, sx, 2.02, endZ, 'iron');
      addBox(0.09, 0.85, 1.65, sx, 1.22, sz * 3.18, 'iron');
      addBox(0.11, 0.1, 1.72, sx, 1.66, sz * 3.18, 'trim');
    }
    // Glowing brass headlamp & destination sign
    const lamp = new THREE.SphereGeometry(0.24, 10, 8);
    lamp.translate(0, 1.45, sz * 4.16);
    buckets.lampGlow.push(lamp);
    addBox(1.4, 0.26, 0.12, 0, 3.45, sz * 4.1, 'lampGlow');
  }

  // Overhead trolley pantograph & glowing roof bell
  addBox(0.12, 0.95, 0.12, 0, 4.15, 0, 'iron');
  addBox(1.4, 0.1, 0.12, 0, 4.65, 0, 'trim');
  const bell = new THREE.CylinderGeometry(0.12, 0.2, 0.24, 8);
  bell.translate(0, 3.92, 2.6);
  buckets.trim.push(bell);

  // Charming Skeleton Conductor on front deck!
  const condHead = new THREE.SphereGeometry(0.19, 8, 7);
  condHead.translate(-0.55, 2.15, 3.25);
  buckets.ivory.push(condHead);
  addBox(0.36, 0.72, 0.24, -0.55, 1.55, 3.25, 'iron');
  const condHat = new THREE.CylinderGeometry(0.2, 0.23, 0.14, 8);
  condHat.translate(-0.55, 2.36, 3.25);
  buckets.trim.push(condHat);

  return {
    body: mergeBucket(buckets.body),
    trim: mergeBucket(buckets.trim),
    stripe: mergeBucket(buckets.stripe),
    iron: mergeBucket(buckets.iron),
    roof: mergeBucket(buckets.roof),
    winGlow: mergeBucket(buckets.winGlow),
    lampGlow: mergeBucket(buckets.lampGlow),
    ivory: mergeBucket(buckets.ivory),
    wood: mergeBucket(buckets.wood),
  };
}

function makeInstancedMesh(geometry, material, count) {
  const mesh = new THREE.InstancedMesh(geometry, material, count);
  mesh.frustumCulled = false;
  return mesh;
}

function buildGondolaTemplateGeometries() {
  const buckets = {
    iron: [],
    gold: [],
    accent: [],
    cabin: [],
    glow: [],
  };

  const addBox = (w, h, d, x, y, z, key) => {
    const g = new THREE.BoxGeometry(w, h, d);
    g.translate(x, y, z);
    buckets[key].push(g);
  };

  // Overhead cable clamp wheel & suspension hanger arm
  addBox(0.45, 0.32, 1.15, 0, 0.05, 0, 'gold');
  addBox(0.14, 1.65, 0.14, 0, -0.82, 0, 'iron');
  // Ornate cabin roof with glowing fairy lights
  addBox(2.55, 0.24, 2.75, 0, -1.72, 0, 'cabin');
  addBox(2.65, 0.11, 2.85, 0, -1.7, 0, 'accent');
  // Open panoramic window corner posts
  for (const sx of [-1.15, 1.15]) {
    for (const sz of [-1.25, 1.25]) {
      addBox(0.12, 2.35, 0.12, sx, -2.95, sz, 'iron');
    }
  }
  // Waist-high cabin walls & floor (floor at y = -4.12!)
  addBox(2.42, 0.92, 0.12, 0, -3.65, -1.26, 'cabin');
  addBox(2.42, 0.92, 0.12, 0, -3.65, 1.26, 'cabin');
  addBox(0.12, 0.92, 2.52, -1.18, -3.65, 0, 'cabin');
  addBox(0.12, 0.92, 2.52, 1.18, -3.65, 0, 'cabin');
  addBox(2.48, 0.18, 2.66, 0, -4.16, 0, 'gold');
  // Warm interior hanging lantern
  const lamp = new THREE.SphereGeometry(0.2, 8, 6);
  lamp.translate(0, -2.1, 0);
  buckets.glow.push(lamp);

  return {
    iron: mergeBucket(buckets.iron),
    gold: mergeBucket(buckets.gold),
    accent: mergeBucket(buckets.accent),
    cabin: mergeBucket(buckets.cabin),
    glow: mergeBucket(buckets.glow),
  };
}

export function createTransitSystem(scene) {
  const trolleys = [];
  const cablecars = [];
  const trolleyInstancedMeshes = [];
  const gondolaSharedInstancedMeshes = [];
  const gondolaAccentInstancedMeshes = [];
  const ownedGeometries = [];
  const ownedMaterials = [];
  const trolleyStations = transit.trolley?.stations ?? [];
  let disposed = false;

  if (transit.trolley?.points?.length >= 4) {
    const activeSpecs = [];
    for (const s of getTrolleySpecs(transit.trolley)) {
      const meta = getTransitVehicle(s.id);
      if (meta) activeSpecs.push({ spec: s, meta });
    }
    if (activeSpecs.length > 0) {
      const trolleyTemplates = buildTrolleyTemplateGeometries();
      ownedGeometries.push(...Object.values(trolleyTemplates));
      const trolleySharedMats = {
        iron: makeMat(0x1f2d3d, 0, 0, 0.48, {
          metalness: 0.78,
          roughnessMap: metalPbr.roughnessMap,
          bumpMap: metalPbr.bumpMap,
          bumpScale: 0.018,
        }),
        roof: makeMat(0x3a2648, 0, 0, 0.6),
        winGlow: makeMat(0xffe19c, 0xffc14d, 2.3, 0.2),
        lampGlow: makeMat(0xfff4c8, 0xffdb7a, 3.2, 0.2),
        ivory: makeMat(0xfff0cc, 0, 0, 0.7),
        wood: makeMat(0x5d3028, 0, 0, 0.65, {
          map: woodPbr.map,
          roughnessMap: woodPbr.roughnessMap,
          bumpMap: woodPbr.bumpMap,
          bumpScale: 0.022,
        }),
      };
      const count = activeSpecs.length;
      const bodyMat = makeMat(0xffffff, 0, 0, 0.52, {
        metalness: 0.18,
        roughnessMap: metalPbr.roughnessMap,
        bumpMap: metalPbr.bumpMap,
        bumpScale: 0.01,
      });
      const trimMat = makeMat(0xffffff, 0, 0, 0.45, {
        metalness: 0.62,
        roughnessMap: metalPbr.roughnessMap,
        bumpMap: metalPbr.bumpMap,
        bumpScale: 0.016,
      });
      ownedMaterials.push(bodyMat, trimMat, ...Object.values(trolleySharedMats));
      const bodyInstanced = makeInstancedMesh(trolleyTemplates.body, bodyMat, count);
      const trimInstanced = makeInstancedMesh(trolleyTemplates.trim, trimMat, count);
      trolleyInstancedMeshes.push(
        bodyInstanced,
        trimInstanced,
        makeInstancedMesh(trolleyTemplates.iron, trolleySharedMats.iron, count),
        makeInstancedMesh(trolleyTemplates.roof, trolleySharedMats.roof, count),
        makeInstancedMesh(trolleyTemplates.winGlow, trolleySharedMats.winGlow, count),
        makeInstancedMesh(trolleyTemplates.lampGlow, trolleySharedMats.lampGlow, count),
        makeInstancedMesh(trolleyTemplates.ivory, trolleySharedMats.ivory, count),
        makeInstancedMesh(trolleyTemplates.wood, trolleySharedMats.wood, count),
      );
      for (const im of trolleyInstancedMeshes) {
        scene.add(im);
      }

      const tmpColor = new THREE.Color();
      for (let i = 0; i < activeSpecs.length; i++) {
        const { spec: s, meta } = activeSpecs[i];
        bodyInstanced.setColorAt(i, tmpColor.setHex(s.body));
        trimInstanced.setColorAt(i, tmpColor.setHex(s.trim));

        const mesh = new THREE.Group();
        const stripeMat = makeMat(s.stripe, s.stripe, 0.65, 0.35);
        ownedMaterials.push(stripeMat);
        mesh.add(new THREE.Mesh(trolleyTemplates.stripe, stripeMat));
        scene.add(mesh);

        trolleys.push({
          ...s,
          sampler: meta.sampler,
          mesh,
          instanceIndex: i,
          t: s.offset,
          lastPoseT: Number.NaN,
          lastUploadedT: Number.NaN,
          dwell: 0,
          lastStationIdx: -1,
          pos: new THREE.Vector3(),
          stoppedAt: null,
        });
      }
      if (bodyInstanced.instanceColor) bodyInstanced.instanceColor.needsUpdate = true;
      if (trimInstanced.instanceColor) trimInstanced.instanceColor.needsUpdate = true;
    }
  }

  const cableLines = (transit.cablecars ?? []).filter(
    (line) => line.points && line.points.length >= 2,
  );
  if (cableLines.length > 0) {
    const lineEntries = [];
    for (const line of cableLines) {
      const cars = [];
      for (let k = 0; k < 2; k++) {
        const id = `${line.id}-${k}`;
        const meta = getTransitVehicle(id);
        if (meta) cars.push({ id, k, meta });
      }
      if (cars.length > 0) lineEntries.push({ line, cars });
    }
    const totalCars = lineEntries.reduce((sum, entry) => sum + entry.cars.length, 0);
    if (totalCars > 0) {
      const gondolaTemplates = buildGondolaTemplateGeometries();
      ownedGeometries.push(...Object.values(gondolaTemplates));
      const gondolaSharedMats = {
        iron: makeMat(0x1f3042, 0, 0, 0.45, {
          metalness: 0.82,
          roughnessMap: metalPbr.roughnessMap,
          bumpMap: metalPbr.bumpMap,
          bumpScale: 0.018,
        }),
        gold: makeMat(0xf0ad58, 0xf0ad58, 0.35, 0.4, {
          metalness: 0.72,
          roughnessMap: metalPbr.roughnessMap,
          bumpMap: metalPbr.bumpMap,
          bumpScale: 0.015,
        }),
        cabin: makeMat(0x8e2a5c, 0, 0, 0.55, {
          metalness: 0.15,
          roughnessMap: metalPbr.roughnessMap,
          bumpMap: metalPbr.bumpMap,
          bumpScale: 0.01,
        }),
        glow: makeMat(0xffe7a8, 0xffbf48, 2.4, 0.2),
      };
      ownedMaterials.push(...Object.values(gondolaSharedMats));
      gondolaSharedInstancedMeshes.push(
        makeInstancedMesh(gondolaTemplates.iron, gondolaSharedMats.iron, totalCars),
        makeInstancedMesh(gondolaTemplates.gold, gondolaSharedMats.gold, totalCars),
        makeInstancedMesh(gondolaTemplates.cabin, gondolaSharedMats.cabin, totalCars),
        makeInstancedMesh(gondolaTemplates.glow, gondolaSharedMats.glow, totalCars),
      );
      for (const im of gondolaSharedInstancedMeshes) {
        scene.add(im);
      }

      let sharedIndex = 0;
      for (let entryIndex = 0; entryIndex < lineEntries.length; entryIndex++) {
        const { line, cars } = lineEntries[entryIndex];
        const lineCycleOffset = entryIndex / lineEntries.length;
        const accentHex = resolveCableCarAccentColor(line.color);
        const accentMat = makeMat(accentHex, accentHex, 0.85, 0.3);
        ownedMaterials.push(accentMat);
        const accentMesh = makeInstancedMesh(gondolaTemplates.accent, accentMat, cars.length);
        const accentIndex = gondolaAccentInstancedMeshes.length;
        gondolaAccentInstancedMeshes.push(accentMesh);
        scene.add(accentMesh);

        for (let lineIndex = 0; lineIndex < cars.length; lineIndex++) {
          const { id, k, meta } = cars[lineIndex];
          const cycleOffset = (lineCycleOffset + k) % 2;
          const initialRaw = cycleOffset <= 1 ? cycleOffset : 2 - cycleOffset;
          const initialLinearU = THREE.MathUtils.clamp((initialRaw - 0.08) / 0.84, 0, 1);
          const initialU = initialLinearU * initialLinearU * (3 - 2 * initialLinearU);
          const mesh = new THREE.Object3D();
          cablecars.push({
            id,
            lineId: line.id,
            name: line.name,
            start: line.start,
            end: line.end,
            sampler: meta.sampler,
            mesh,
            sharedIndex: sharedIndex++,
            accentMesh,
            accentIndex,
            lineIndex,
            cycleOffset,
            phase: cycleOffset * Math.PI,
            cycle: cycleOffset,
            u: initialU,
            yaw: 0,
            lastPoseU: Number.NaN,
            lastPoseSwayTime: Number.NaN,
            lastUploadedU: Number.NaN,
            lastUploadedSwayTime: Number.NaN,
            terminalHold: -1,
            pos: new THREE.Vector3(),
          });
        }
      }
    }
  }

  const tmpPt = [0, 0, 0];
  const tmpTanArr = [0, 0, 0];
  const tmpPos = new THREE.Vector3();
  const tmpTan = new THREE.Vector3();
  const tmpLookTarget = new THREE.Vector3();
  const tmpRiderPos = new THREE.Vector3();
  const gondolaAccentDirty = new Uint8Array(gondolaAccentInstancedMeshes.length);

  function update(
    time,
    dt,
    onStationChime,
    swayTime = time,
    syncInstances = true,
    onCableCarArrival = null,
  ) {
    // Update all 3 circulating Vintage Trolleys
    let trolleysDirty = false;
    for (const tr of trolleys) {
      if (tr.dwell > 0) {
        tr.dwell = Math.max(0, tr.dwell - dt);
        if (tr.dwell === 0) tr.stoppedAt = null;
      } else {
        const prevT = tr.t;
        const stepT = (TROLLEY_SPEED * dt) / tr.sampler.length;
        tr.t = (tr.t + stepT) % 1;
        // Check station arrival crossing using modular forward-arc distance,
        // picking the earliest crossed station if a large dt spans multiple stops.
        let crossedIdx = -1;
        let crossedDelta = Infinity;
        for (let i = 0; i < trolleyStations.length; i++) {
          if (tr.lastStationIdx === i) continue;
          const st = trolleyStations[i];
          const deltaToStation = (((st.t - prevT) % 1) + 1) % 1;
          if (deltaToStation > 0 && deltaToStation <= stepT && deltaToStation < crossedDelta) {
            crossedDelta = deltaToStation;
            crossedIdx = i;
          }
        }
        if (crossedIdx >= 0) {
          const st = trolleyStations[crossedIdx];
          tr.t = st.t;
          tr.dwell = STATION_DWELL;
          tr.lastStationIdx = crossedIdx;
          tr.stoppedAt = st;
          onStationChime?.(tr, st);
        }
      }
      if (tr.t !== tr.lastPoseT) {
        tr.sampler.getPointAtInto(tr.t, tmpPt);
        tr.sampler.getTangentAtInto(tr.t, tmpTanArr);
        tmpPos.set(tmpPt[0], tmpPt[2], -tmpPt[1]);
        tmpTan.set(tmpTanArr[0], tmpTanArr[2], -tmpTanArr[1]);
        tr.pos.copy(tmpPos);
        tr.mesh.position.copy(tmpPos);
        // Orient trolley smoothly along 3D tangent (nose facing +Z)
        tmpLookTarget.copy(tmpPos).add(tmpTan);
        tr.mesh.lookAt(tmpLookTarget);
        tr.mesh.updateMatrix();
        tr.mesh.matrixWorld.copy(tr.mesh.matrix);
        tr.lastPoseT = tr.t;
      }
      if (syncInstances && tr.t !== tr.lastUploadedT) {
        for (let i = 0; i < trolleyInstancedMeshes.length; i++) {
          trolleyInstancedMeshes[i].setMatrixAt(tr.instanceIndex, tr.mesh.matrix);
        }
        tr.lastUploadedT = tr.t;
        trolleysDirty = true;
      }
    }
    if (trolleysDirty) {
      for (let i = 0; i < trolleyInstancedMeshes.length; i++) {
        trolleyInstancedMeshes[i].instanceMatrix.needsUpdate = true;
      }
    }

    // Update all 4 swaying Sky Cable Cars (Teleférico Gondolas)
    let gondolaSharedDirty = false;
    for (const cc of cablecars) {
      const cycle = (((time / CABLE_CYCLE + cc.cycleOffset) % 2) + 2) % 2;
      cc.cycle = cycle;
      // Smooth sine-eased motion with brief terminal pause
      const raw = cycle <= 1 ? cycle : 2 - cycle;
      // Hold softly at both ends (first/last 8% of half-cycle)
      const u = THREE.MathUtils.clamp((raw - 0.08) / 0.84, 0, 1);
      cc.u = u * u * (3 - 2 * u);
      const holdState = u <= 0 ? 1 : u >= 1 ? 2 : 0;
      if (cc.terminalHold === -1) {
        cc.terminalHold = holdState;
      } else if (holdState !== cc.terminalHold) {
        cc.terminalHold = holdState;
        if (dt > 0 && holdState !== 0) {
          onCableCarArrival?.(cc, holdState === 1 ? cc.start : cc.end);
        }
      }
      const uChanged = cc.u !== cc.lastPoseU;
      if (uChanged) {
        cc.sampler.getPointAtInto(cc.u, tmpPt);
        cc.sampler.getTangentAtInto(cc.u, tmpTanArr);
        tmpPos.set(tmpPt[0], tmpPt[2], -tmpPt[1]);
        tmpTan.set(tmpTanArr[0], tmpTanArr[2], -tmpTanArr[1]);
        cc.pos.copy(tmpPos);
        cc.mesh.position.copy(tmpPos);
        cc.yaw = Math.atan2(tmpTan.x, tmpTan.z);
      }
      if (uChanged || swayTime !== cc.lastPoseSwayTime) {
        cc.mesh.rotation.set(
          Math.sin(swayTime * 1.4 + cc.phase) * 0.025,
          cc.yaw,
          Math.cos(swayTime * 1.15 + cc.phase) * 0.032,
        );
        cc.mesh.updateMatrix();
        cc.mesh.matrixWorld.copy(cc.mesh.matrix);
        cc.lastPoseU = cc.u;
        cc.lastPoseSwayTime = swayTime;
      }
      if (syncInstances && (cc.u !== cc.lastUploadedU || swayTime !== cc.lastUploadedSwayTime)) {
        for (let i = 0; i < gondolaSharedInstancedMeshes.length; i++) {
          gondolaSharedInstancedMeshes[i].setMatrixAt(cc.sharedIndex, cc.mesh.matrix);
        }
        cc.accentMesh.setMatrixAt(cc.lineIndex, cc.mesh.matrix);
        cc.lastUploadedU = cc.u;
        cc.lastUploadedSwayTime = swayTime;
        gondolaSharedDirty = true;
        gondolaAccentDirty[cc.accentIndex] = 1;
      }
    }
    if (gondolaSharedDirty) {
      for (let i = 0; i < gondolaSharedInstancedMeshes.length; i++) {
        gondolaSharedInstancedMeshes[i].instanceMatrix.needsUpdate = true;
      }
    }
    for (let i = 0; i < gondolaAccentInstancedMeshes.length; i++) {
      if (gondolaAccentDirty[i]) {
        gondolaAccentInstancedMeshes[i].instanceMatrix.needsUpdate = true;
        gondolaAccentDirty[i] = 0;
      }
    }
  }

  function getNextTrolleyStation(currentStation) {
    if (!currentStation || trolleyStations.length === 0) return null;
    let nextStation = null;
    let bestDelta = Infinity;
    for (const candidate of trolleyStations) {
      if (candidate.id === currentStation.id) continue;
      const delta = (((candidate.t - currentStation.t) % 1) + 1) % 1;
      if (delta > 1e-4 && delta < bestDelta) {
        bestDelta = delta;
        nextStation = candidate;
      }
    }
    if (!nextStation) {
      nextStation =
        trolleyStations.find((candidate) => candidate.id !== currentStation.id) ??
        trolleyStations[0];
    }
    return nextStation;
  }

  function nearestBoardable(x, north, floor, { motionPaused = false } = {}) {
    const matches = [];

    // 1. Check Trolley Stations around the city loop
    for (const st of trolleyStations) {
      const d = Math.hypot(x - st.platform[0], north - st.platform[1]);
      if (d <= 12.0 && Math.abs(floor - st.platform[2]) <= 3.5) {
        let dockedTr = null;
        let bestDist = Infinity;
        for (const tr of trolleys) {
          if (!isTrolleyDocked(tr, st)) continue;
          const td = Math.hypot(tr.pos.x - st.track[0], -tr.pos.z - st.track[1]);
          if (td < bestDist) {
            bestDist = td;
            dockedTr = tr;
          }
        }
        if (dockedTr) {
          matches.push({
            id: `board:trolley:${st.id}:${dockedTr.id}`,
            kind: 'trolley',
            lineId: 'trolley',
            boardable: true,
            vehicle: dockedTr,
            station: st,
            etaSeconds: 0,
            x: dockedTr.pos.x,
            north: -dockedTr.pos.z,
            floor: st.platform[2],
            label: t('prompt.boardTrolley', {
              vehicle: localizeTrolley(dockedTr),
              station: localizeStation(st),
            }),
          });
        } else if (motionPaused) {
          const nextStation = getNextTrolleyStation(st);
          const warpTarget = toPlatformDestination(nextStation);
          matches.push({
            id: `warp:trolley:${st.id}`,
            kind: 'trolley',
            lineId: 'trolley',
            boardable: false,
            paused: true,
            vehicle: null,
            station: st,
            etaSeconds: null,
            warpTarget,
            warpLabel: warpTarget
              ? t('prompt.teleportToStation', { station: localizeStation(nextStation) })
              : null,
            x: st.track[0],
            north: st.track[1],
            floor: st.platform[2],
            label: t('transit.pausedPlatformNotice', {
              station: localizeStation(st),
            }),
          });
        } else {
          const routeLength = trolleys[0]?.sampler.length ?? 0;
          const etaSeconds = computeTrolleyEta(trolleys, st, trolleyStations, routeLength);
          matches.push({
            id: `wait:trolley:${st.id}`,
            kind: 'trolley',
            lineId: 'trolley',
            boardable: false,
            vehicle: null,
            station: st,
            etaSeconds,
            x: st.track[0],
            north: st.track[1],
            floor: st.platform[2],
            label: t('transit.nextTrolleyEta', {
              station: localizeStation(st),
              seconds: Math.max(1, Math.ceil(etaSeconds ?? 0)),
            }),
          });
        }
      }
    }

    // 2. Check ALL Sky Cable Car (Teleférico) Terminals (supports shared Crown Hub!)
    for (const line of transit.cablecars ?? []) {
      for (const endKey of ['start', 'end']) {
        const term = line[endKey];
        const d = Math.hypot(x - term.platform[0], north - term.platform[1]);
        if (d <= 10.5 && Math.abs(floor - term.platform[2]) <= 3.2) {
          const lineCars = cablecars.filter((c) => c.lineId === line.id);
          const targetU = endKey === 'start' ? 0 : 1;
          const dockedCars = lineCars.filter((c) => isCableCarDocked(c, endKey));
          const station = { id: `${line.id}:${endKey}`, name: term.name, platform: term.platform };
          if (dockedCars.length > 0) {
            const bestCar = dockedCars.reduce((a, b) =>
              Math.abs(a.u - targetU) < Math.abs(b.u - targetU) ? a : b,
            );
            matches.push({
              id: `board:cablecar:${line.id}:${endKey}:${bestCar.id}`,
              kind: 'cablecar',
              lineId: line.id,
              boardable: true,
              vehicle: bestCar,
              station,
              etaSeconds: 0,
              x: bestCar.pos.x,
              north: -bestCar.pos.z,
              floor: term.platform[2],
              label: t('prompt.rideCableCar', {
                line: localizeCableCar(line),
                terminal: localizeTerminal(line.id, endKey, term.name),
              }),
            });
          } else if (motionPaused) {
            const oppositeEndKey = endKey === 'start' ? 'end' : 'start';
            const oppositeTerm = line[oppositeEndKey];
            const oppositeStation = {
              id: `${line.id}:${oppositeEndKey}`,
              name: oppositeTerm.name,
              platform: oppositeTerm.platform,
            };
            const warpTarget = toPlatformDestination(oppositeStation);
            matches.push({
              id: `warp:cablecar:${line.id}:${endKey}`,
              kind: 'cablecar',
              lineId: line.id,
              boardable: false,
              paused: true,
              vehicle: null,
              station,
              etaSeconds: null,
              warpTarget,
              warpLabel: warpTarget
                ? t('prompt.teleportToStation', {
                    station: localizeTerminal(line.id, oppositeEndKey, oppositeTerm.name),
                  })
                : null,
              x: term.platform[0],
              north: term.platform[1],
              floor: term.platform[2],
              label: t('transit.pausedPlatformNotice', {
                station: localizeTerminal(line.id, endKey, term.name),
              }),
            });
          } else {
            const etaSeconds = computeCableCarEta(lineCars, endKey);
            matches.push({
              id: `wait:cablecar:${line.id}:${endKey}`,
              kind: 'cablecar',
              lineId: line.id,
              boardable: false,
              vehicle: null,
              station,
              etaSeconds,
              x: term.platform[0],
              north: term.platform[1],
              floor: term.platform[2],
              label: t('transit.cableCarEta', {
                line: localizeCableCar(line),
                seconds: Math.max(1, Math.ceil(etaSeconds ?? 0)),
              }),
            });
          }
        }
      }
    }

    return matches;
  }

  function getRiderPose(ride) {
    if (ride.kind === 'trolley') {
      const tr = ride.vehicle;
      // Stand right on the open observation balcony deck (3.1m rear of center, +0.85m above rail)!
      tmpRiderPos.set(0, TROLLEY_DECK_OFFSET_Y, -3.15).applyMatrix4(tr.mesh.matrixWorld);
      let nearStation = tr.stoppedAt;
      if (!nearStation) {
        for (const st of trolleyStations) {
          if (isTrolleyDocked(tr, st)) {
            nearStation = st;
            break;
          }
        }
      }
      let nextStation = null;
      let bestDelta = Infinity;
      for (const st of trolleyStations) {
        if (nearStation && st.id === nearStation.id) continue;
        const delta = (((st.t - tr.t) % 1) + 1) % 1;
        if (delta > 1e-4 && delta < bestDelta) {
          bestDelta = delta;
          nextStation = st;
        }
      }
      if (!nextStation && trolleyStations.length > 0) {
        nextStation = trolleyStations.find((st) => st.id !== nearStation?.id) ?? trolleyStations[0];
      }
      return {
        x: tmpRiderPos.x,
        north: -tmpRiderPos.z,
        floor: tmpRiderPos.y,
        nearStation,
        nextStation,
      };
    }
    const cc = ride.vehicle;
    tmpRiderPos.set(0, CABLE_CABIN_OFFSET_Y, 0).applyMatrix4(cc.mesh.matrixWorld);
    const nearStation = isCableCarDocked(cc, 'start')
      ? { id: `${cc.lineId}:start`, name: cc.start.name, platform: cc.start.platform }
      : isCableCarDocked(cc, 'end')
        ? { id: `${cc.lineId}:end`, name: cc.end.name, platform: cc.end.platform }
        : null;
    const cycle = (((cc.cycle ?? 0) % 2) + 2) % 2;
    const nextStation = nearStation
      ? nearStation.id === `${cc.lineId}:start`
        ? { id: `${cc.lineId}:end`, name: cc.end.name, platform: cc.end.platform }
        : { id: `${cc.lineId}:start`, name: cc.start.name, platform: cc.start.platform }
      : cycle < 1
        ? { id: `${cc.lineId}:end`, name: cc.end.name, platform: cc.end.platform }
        : { id: `${cc.lineId}:start`, name: cc.start.name, platform: cc.start.platform };
    return {
      x: tmpRiderPos.x,
      north: -tmpRiderPos.z,
      floor: tmpRiderPos.y,
      nearStation,
      nextStation,
    };
  }

  function toPlatformDestination(station) {
    if (!station || !Array.isArray(station.platform) || station.platform.length < 3) return null;
    return {
      x: station.platform[0],
      north: station.platform[1],
      floor: station.platform[2],
      id: station.id,
      name: localizeStation(station),
    };
  }

  function getDisembarkPlatform(ride, { allowFallback = false } = {}) {
    const pose = getRiderPose(ride);
    if (pose.nearStation) {
      return toPlatformDestination(pose.nearStation);
    }
    if (allowFallback && pose.nextStation) {
      return toPlatformDestination(pose.nextStation);
    }
    return null;
  }

  function getNextStationPlatform(ride) {
    const pose = getRiderPose(ride);
    return toPlatformDestination(pose.nextStation);
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    const detach = (obj) => {
      if (obj.parent) obj.parent.remove(obj);
      else scene?.remove?.(obj);
    };
    for (const im of trolleyInstancedMeshes) {
      detach(im);
      im.dispose();
    }
    for (const im of gondolaSharedInstancedMeshes) {
      detach(im);
      im.dispose();
    }
    for (const im of gondolaAccentInstancedMeshes) {
      detach(im);
      im.dispose();
    }
    for (const tr of trolleys) {
      detach(tr.mesh);
    }
    for (const geo of ownedGeometries) {
      geo.dispose();
    }
    for (const mat of ownedMaterials) {
      mat.dispose();
    }
    trolleyInstancedMeshes.length = 0;
    gondolaSharedInstancedMeshes.length = 0;
    gondolaAccentInstancedMeshes.length = 0;
    trolleys.length = 0;
    cablecars.length = 0;
    ownedGeometries.length = 0;
    ownedMaterials.length = 0;
  }

  return {
    update,
    nearestBoardable,
    getRiderPose,
    getDisembarkPlatform,
    getNextStationPlatform,
    dispose,
  };
}
