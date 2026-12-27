import * as THREE from 'three';
import {
  canStand as defaultCanStand,
  findStandableOffset as defaultFindStandableOffset,
  floorAt as defaultFloorAt,
  isIndexed as defaultIsIndexed,
  moveFloor as defaultMoveFloor,
  npcs as npcDefs,
} from '../shared/navigation.js';
import {
  boneMat,
  boxGeo,
  createInstancedBatcher,
  eyeMat,
  headGeo,
  makePieceMatrix,
  pantsMat,
  projectNameplate,
  shoeMat,
  torsoGeo,
} from './calavera.js';
import { localizeNpc } from './i18n-core.js';
import {
  beginNameplateFrame,
  flushNameplateFrame,
  hideNameplate,
  invalidateNameplateSize,
} from './nameplate.js';
import { buildParticleVertexShader, createParticleShaderMaterial } from './particles.js';
import { createLocalPathfinder } from './pathfinding.js';

// Shared low-poly NPC accessory geometries & materials so 55+ animated skeleton NPCs stay ultra-fast!
const coneGeo = new THREE.ConeGeometry(0.11, 0.24, 8);
const brimGeo = new THREE.CylinderGeometry(0.46, 0.48, 0.055, 12);
const crownGeo = new THREE.TorusGeometry(0.2, 0.055, 6, 12);

const goldMat = new THREE.MeshStandardMaterial({
  color: 0xf4b252,
  emissive: 0xd98e38,
  emissiveIntensity: 0.45,
  roughness: 0.38,
});
const brassMat = new THREE.MeshStandardMaterial({
  color: 0xffd268,
  emissive: 0xffa724,
  emissiveIntensity: 0.65,
  roughness: 0.28,
  metalness: 0.4,
});
const petalMat = new THREE.MeshStandardMaterial({
  color: 0xff9d24,
  emissive: 0xff7b14,
  emissiveIntensity: 0.95,
  roughness: 0.4,
});
const fuchsiaMat = new THREE.MeshStandardMaterial({
  color: 0xff40c8,
  emissive: 0xff2eb8,
  emissiveIntensity: 0.9,
  roughness: 0.35,
});
const aquaMat = new THREE.MeshStandardMaterial({
  color: 0x45fff4,
  emissive: 0x22e8e0,
  emissiveIntensity: 0.9,
  roughness: 0.35,
});
const lanternGlow = new THREE.MeshStandardMaterial({
  color: 0xffe094,
  emissive: 0xffba42,
  emissiveIntensity: 2.2,
  roughness: 0.25,
});
const woodMat = new THREE.MeshStandardMaterial({ color: 0x8c4b2b, roughness: 0.65 });
const paperMat = new THREE.MeshStandardMaterial({ color: 0xf5eadc, roughness: 0.7 });
// Single shared white coat material tinted per instance via InstancedMesh.setColorAt()
const coatMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.72 });

const MUSICAL_SOUNDS = new Set(['guitar', 'violin', 'trumpet', 'accordion', 'maracas', 'singer']);

const LABEL_DIST_SQ = 15 * 15;
const DEFAULT_PLAN_BUDGET_PER_FRAME = 2;
const FLOOR_MATCH_TOLERANCE = 0.35;
const BLEND_THRESHOLD = 0.02;
const MIN_BLEND_DURATION = 0.15;
const MAX_BLEND_DURATION = 0.5;
const DEFAULT_PATHFINDER_OPTIONS = {
  maxExpansions: 4000,
  padding: 10,
};

function buildPolyline(points) {
  const count = points.length;
  const cumDist = new Float64Array(count);
  let total = 0;
  for (let i = 1; i < count; i++) {
    const prev = points[i - 1];
    const curr = points[i];
    total += Math.hypot(curr[0] - prev[0], curr[1] - prev[1]);
    cumDist[i] = total;
  }
  return {
    points,
    cumDist,
    totalDist: Math.max(0.01, total),
  };
}

function samplePolyline(poly, t, out) {
  const { points, cumDist, totalDist } = poly;
  const lastEdge = points.length - 2;
  const distAlong = t * totalDist;
  let edge = 0;
  while (edge < lastEdge && cumDist[edge + 1] < distAlong) {
    edge += 1;
  }
  const e0 = points[edge];
  const e1 = points[edge + 1];
  const edgeStart = cumDist[edge];
  const edgeLen = cumDist[edge + 1] - edgeStart;
  const u = edgeLen > 1e-6 ? Math.min(1, Math.max(0, (distAlong - edgeStart) / edgeLen)) : 0;
  const dx = e1[0] - e0[0];
  const dn = e1[1] - e0[1];
  out.x = e0[0] + dx * u;
  out.north = e0[1] + dn * u;
  out.floor = e0[2] + (e1[2] - e0[2]) * u;
  out.dirX = dx;
  out.dirNorth = dn;
}

// Transform slot indices per NPC
const SLOT_BODY = 0;
const SLOT_LEG_L = 1;
const SLOT_LEG_R = 2;
const SLOT_ARM_L = 3;
const SLOT_ARM_R = 4;
const SLOT_ACCORDION = 5;

function buildNpcDescriptors(def, getBucketIndex) {
  const pieces = [];
  let hasAccordion = false;

  function addPiece(
    slot,
    geo,
    mat,
    x,
    y,
    z,
    sx = 1,
    sy = 1,
    sz = 1,
    parentMat = null,
    rx = 0,
    ry = 0,
    rz = 0,
  ) {
    const localMatrix = makePieceMatrix(x, y, z, sx, sy, sz, rx, ry, rz);
    if (parentMat) localMatrix.premultiply(parentMat);
    const bucketIndex = getBucketIndex(geo, mat);
    pieces.push({ bucketIndex, slot, localMatrix });
  }
  // Calavera torso, waist, neck & festive skull head
  addPiece(SLOT_BODY, torsoGeo, coatMat, 0, 1.02, 0, 1, 1, 0.74);
  addPiece(SLOT_BODY, boxGeo, pantsMat, 0, 0.78, 0, 0.34, 0.17, 0.24);
  addPiece(SLOT_BODY, boxGeo, boneMat, 0, 1.32, 0, 0.09, 0.15, 0.08);
  addPiece(SLOT_BODY, headGeo, boneMat, 0, 1.54, 0, 0.2, 0.22, 0.16);
  addPiece(SLOT_BODY, headGeo, boneMat, 0, 1.41, -0.025, 0.13, 0.1, 0.12);
  for (const s of [-1, 1]) {
    addPiece(SLOT_BODY, headGeo, eyeMat, s * 0.088, 1.55, -0.142, 0.062, 0.072, 0.032);
    addPiece(SLOT_BODY, headGeo, goldMat, s * 0.125, 1.47, -0.126, 0.036, 0.032, 0.018);
  }
  addPiece(SLOT_BODY, headGeo, eyeMat, 0, 1.49, -0.156, 0.026, 0.032, 0.018);

  // Distinctive Coco Hat / Headpiece
  if (def.hat === 'sombrero') {
    addPiece(SLOT_BODY, brimGeo, goldMat, 0, 1.72, 0, 1.05, 1, 1.05);
    addPiece(SLOT_BODY, torsoGeo, coatMat, 0, 1.84, 0, 0.85, 0.42, 0.85);
  } else if (def.hat === 'crown') {
    addPiece(SLOT_BODY, crownGeo, petalMat, 0, 1.73, 0, 1, 1, 1, null, Math.PI / 2, 0, 0);
  } else if (def.hat === 'tophat') {
    addPiece(SLOT_BODY, brimGeo, pantsMat, 0, 1.72, 0, 0.65, 1, 0.65);
    addPiece(SLOT_BODY, torsoGeo, pantsMat, 0, 1.9, 0, 0.72, 0.65, 0.72);
    addPiece(SLOT_BODY, torsoGeo, goldMat, 0, 1.78, 0, 0.75, 0.12, 0.75);
  } else if (def.hat === 'cap') {
    addPiece(SLOT_BODY, torsoGeo, coatMat, 0, 1.74, 0, 0.82, 0.25, 0.82);
    addPiece(SLOT_BODY, boxGeo, goldMat, 0, 1.7, -0.18, 0.26, 0.04, 0.18);
  } else if (def.hat === 'fedora') {
    addPiece(SLOT_BODY, brimGeo, coatMat, 0, 1.72, 0, 0.74, 1, 0.74);
    addPiece(SLOT_BODY, torsoGeo, coatMat, 0, 1.82, 0, 0.72, 0.35, 0.72);
  }

  // Animated legs & arms
  for (const s of [-1, 1]) {
    const legSlot = s < 0 ? SLOT_LEG_L : SLOT_LEG_R;
    addPiece(legSlot, boxGeo, pantsMat, 0, -0.31, 0, 0.145, 0.62, 0.155);
    addPiece(legSlot, boxGeo, shoeMat, 0, -0.68, -0.055, 0.175, 0.1, 0.26);

    const armSlot = s < 0 ? SLOT_ARM_L : SLOT_ARM_R;
    addPiece(armSlot, boxGeo, coatMat, s * 0.02, -0.22, 0, 0.12, 0.48, 0.135);
    addPiece(armSlot, headGeo, boneMat, s * 0.02, -0.5, 0, 0.068, 0.095, 0.06);
  }

  // Distinctive Coco Musical Instruments & Props!
  if (def.prop === 'guitar') {
    const gMat = makePieceMatrix(0.05, 0.96, -0.24, 1, 1, 1, 0, 0, 0.48);
    addPiece(SLOT_BODY, headGeo, woodMat, 0, 0, 0, 0.2, 0.25, 0.07, gMat);
    addPiece(SLOT_BODY, boxGeo, goldMat, 0, 0.35, 0, 0.06, 0.42, 0.04, gMat);
  } else if (def.prop === 'violin') {
    const vMat = makePieceMatrix(-0.14, 1.28, -0.24, 1, 1, 1, 0.32, 0.38, 0.42);
    addPiece(SLOT_BODY, headGeo, woodMat, 0, 0, 0, 0.11, 0.18, 0.045, vMat);
    addPiece(SLOT_BODY, boxGeo, goldMat, 0, 0.24, 0, 0.035, 0.24, 0.025, vMat);
    // Violin bow in right hand!
    addPiece(SLOT_ARM_R, boxGeo, paperMat, -0.14, -0.46, -0.14, 0.48, 0.018, 0.018);
  } else if (def.prop === 'trumpet') {
    const trMat = makePieceMatrix(0.0, 1.4, -0.34, 1, 1, 1, Math.PI / 2 - 0.18, 0, 0);
    addPiece(SLOT_BODY, torsoGeo, brassMat, 0, 0, 0, 0.14, 0.72, 0.14, trMat);
    addPiece(SLOT_BODY, coneGeo, brassMat, 0, -0.26, 0, 1, 1, 1, trMat);
  } else if (def.prop === 'accordion') {
    hasAccordion = true;
    addPiece(SLOT_ACCORDION, boxGeo, paperMat, 0, 0, 0, 0.34, 0.3, 0.16);
    addPiece(SLOT_ACCORDION, boxGeo, fuchsiaMat, -0.19, 0, 0, 0.08, 0.34, 0.19);
    addPiece(SLOT_ACCORDION, boxGeo, aquaMat, 0.19, 0, 0, 0.08, 0.34, 0.19);
  } else if (def.prop === 'maracas') {
    addPiece(SLOT_ARM_L, headGeo, fuchsiaMat, -0.02, -0.58, -0.1, 0.09, 0.11, 0.09);
    addPiece(SLOT_ARM_R, headGeo, aquaMat, 0.02, -0.58, -0.1, 0.09, 0.11, 0.09);
  } else if (def.prop === 'lantern') {
    addPiece(SLOT_ARM_R, boxGeo, lanternGlow, 0.04, -0.66, -0.06, 0.16, 0.24, 0.16);
  } else if (def.prop === 'marigold') {
    addPiece(SLOT_ARM_R, headGeo, petalMat, 0.03, -0.56, -0.1, 0.14, 0.14, 0.14);
  } else if (def.prop === 'coffee') {
    addPiece(SLOT_ARM_R, torsoGeo, paperMat, 0.03, -0.54, -0.08, 0.32, 0.28, 0.32);
  } else if (def.prop === 'briefcase') {
    addPiece(SLOT_ARM_R, boxGeo, woodMat, 0.06, -0.64, 0, 0.1, 0.28, 0.38);
  } else if (def.prop === 'clipboard') {
    addPiece(SLOT_ARM_R, boxGeo, paperMat, 0.04, -0.52, -0.1, 0.22, 0.28, 0.03);
  }

  return { pieces, hasAccordion };
}

export function createNpcSystem(scene, namesContainer, options = {}) {
  const {
    isIndexed = defaultIsIndexed,
    canStand = defaultCanStand,
    floorAt = defaultFloorAt,
    moveFloor = defaultMoveFloor,
    findStandableOffset = defaultFindStandableOffset,
    pathfinder: providedPathfinder = null,
    pathfinderOptions = DEFAULT_PATHFINDER_OPTIONS,
    planBudgetPerFrame = DEFAULT_PLAN_BUDGET_PER_FRAME,
  } = options;

  const agents = [];
  const musicalAgents = [];
  const batcher = createInstancedBatcher(scene, { colorMaterial: coatMat });
  const getBucketIndex = (geo, mat) => batcher.registerBucket(geo, mat);

  for (let i = 0; i < npcDefs.length; i++) {
    const def = npcDefs[i];
    const { pieces, hasAccordion } = buildNpcDescriptors(def, getBucketIndex);
    const start = def.path[0] ?? [0, 0, def.floor];
    const isMoving = def.path.length >= 2 && def.speed > 0.05;

    const label = document.createElement('span');
    label.className = 'npc-tag';
    label.setAttribute?.('aria-hidden', 'true');
    const isMusical = MUSICAL_SOUNDS.has(def.sound) || MUSICAL_SOUNDS.has(def.prop);
    const loc = localizeNpc(def);
    label.textContent = `${isMusical ? '♪ ' : ''}${loc.name} · ${loc.role}`;
    label.style.setProperty('--avatar-color', def.color);
    label.hidden = true;
    namesContainer.append(label);

    const agent = {
      def,
      pieces,
      hasAccordion,
      coatColor: new THREE.Color(def.color),
      label,
      isMusical,
      isMoving,
      seg: 0,
      segT: 0,
      stride: i * 1.37,
      waveTimer: 0,
      lineCursor: 0,
      x: start[0],
      north: start[1],
      floor: start[2],
      yaw: 0,
      snappedPath: null,
      segPolylines: null,
      blendT: 1,
      blendDuration: 0.3,
      blendFromX: 0,
      blendFromNorth: 0,
      blendFromFloor: 0,
    };
    agents.push(agent);
    if (isMusical) musicalAgents.push(agent);
  }

  // Partition musical NPCs so stationary musicians occupy indices 0..43 (static, never re-uploaded)
  // and moving musicians occupy indices 44..99 (uploaded via a single 672-byte subrange).
  const stationaryMusical = [];
  const movingMusical = [];
  for (const a of musicalAgents) {
    if (a.def.path.length >= 2 && a.def.speed > 0.05) movingMusical.push(a);
    else stationaryMusical.push(a);
  }
  const orderedMusical = [...stationaryMusical, ...movingMusical];

  // Allocate one InstancedMesh per (geometry, material) bucket
  batcher.allocate(1);

  // Floating glowing musical-sparkle particles rising softly above active musician NPCs!
  const sparksPerMusician = 4;
  const sparkCount = Math.max(1, orderedMusical.length * sparksPerMusician);
  const sparkPos = new Float32Array(sparkCount * 3);
  const sparkCol = new Float32Array(sparkCount * 3);
  // aSpark: x = phaseOffset, y = angleOffset
  const sparkParams = new Float32Array(sparkCount * 2);
  const sparkPalette = [
    new THREE.Color('#ffd452'),
    new THREE.Color('#ff5ae8'),
    new THREE.Color('#45fff4'),
    new THREE.Color('#ff9d42'),
  ];
  if (!orderedMusical.length) {
    sparkPos[1] = -9999;
  }
  for (let m = 0; m < orderedMusical.length; m++) {
    const a = orderedMusical[m];
    for (let k = 0; k < sparksPerMusician; k++) {
      const idx = m * sparksPerMusician + k;
      sparkPos[idx * 3] = a.x;
      sparkPos[idx * 3 + 1] = a.floor;
      sparkPos[idx * 3 + 2] = -a.north;
      const c = sparkPalette[idx % sparkPalette.length];
      sparkCol[idx * 3] = c.r * 1.7;
      sparkCol[idx * 3 + 1] = c.g * 1.7;
      sparkCol[idx * 3 + 2] = c.b * 1.7;
      sparkParams[idx * 2] = m * 0.43 + k / sparksPerMusician;
      sparkParams[idx * 2 + 1] = k * 1.7;
    }
  }
  const sparkGeo = new THREE.BufferGeometry();
  const sparkPosAttr = new THREE.BufferAttribute(sparkPos, 3);
  sparkGeo.setAttribute('position', sparkPosAttr);
  sparkGeo.setAttribute('color', new THREE.BufferAttribute(sparkCol, 3));
  sparkGeo.setAttribute('aSpark', new THREE.BufferAttribute(sparkParams, 2));
  const sparkMat = createParticleShaderMaterial({
    size: 0.24,
    opacity: 0.88,
    vertexShader: buildParticleVertexShader({
      attributes: 'attribute vec2 aSpark;',
      body: /* glsl */ `
        float phase = fract(uTime * 0.65 + aSpark.x);
        float angle = phase * 10.995574287564276 + aSpark.y;
        float rad = 0.25 + phase * 0.42;

        vec3 p = position + vec3(cos(angle) * rad, 1.45 + phase * 1.35, sin(angle) * rad);
      `,
    }),
  });
  const musicSparks = new THREE.Points(sparkGeo, sparkMat);
  musicSparks.frustumCulled = false;
  musicSparks.visible = orderedMusical.length > 0;
  scene.add(musicSparks);

  const movingStartVertex = stationaryMusical.length * sparksPerMusician;
  const movingStartFloat = movingStartVertex * 3;
  const movingFloatCount = movingMusical.length * sparksPerMusician * 3;
  let sparkPosUploaded = false;
  let stationaryMusicalDirty = false;

  // Lazy navigation state (stays dormant while isIndexed() === false)
  let navInitialized = false;
  let pathfinder = providedPathfinder;
  const planQueue = [];
  let planQueueCursor = 0;
  const planBudget = Math.max(1, Math.floor(planBudgetPerFrame));

  // Reusable scratch objects (zero per-frame heap allocations inside update)
  const projected = new THREE.Vector3();
  const tmpLocalMat = new THREE.Matrix4();
  const tmpEuler = new THREE.Euler(0, 0, 0, 'XYZ');
  const polySample = { x: 0, north: 0, floor: 0, dirX: 0, dirNorth: 0 };
  const slotMats = [
    new THREE.Matrix4(), // SLOT_BODY
    new THREE.Matrix4(), // SLOT_LEG_L
    new THREE.Matrix4(), // SLOT_LEG_R
    new THREE.Matrix4(), // SLOT_ARM_L
    new THREE.Matrix4(), // SLOT_ARM_R
    new THREE.Matrix4(), // SLOT_ACCORDION
  ];

  function initNavigationPaths() {
    navInitialized = true;
    if (!pathfinder) {
      pathfinder = createLocalPathfinder({
        floorAt,
        canStand,
        moveFloor,
        ...pathfinderOptions,
      });
    }

    const deferredSegments = [];
    for (let i = 0; i < agents.length; i++) {
      const a = agents[i];
      const rawPath = a.def.path.length > 0 ? a.def.path : [[0, 0, a.def.floor]];
      const snapped = new Array(rawPath.length);
      for (let w = 0; w < rawPath.length; w++) {
        const wp = rawPath[w];
        if (canStand(wp[0], wp[1], wp[2])) {
          snapped[w] = [wp[0], wp[1], wp[2]];
        } else {
          const offset = findStandableOffset(wp[0], wp[1], wp[2]);
          snapped[w] = offset ? [offset.x, offset.north, offset.floor] : [wp[0], wp[1], wp[2]];
        }
      }
      a.snappedPath = snapped;

      if (!a.isMoving) {
        const raw0 = rawPath[0];
        const sp = snapped[0];
        if (
          a.x === raw0[0] &&
          a.north === raw0[1] &&
          a.floor === raw0[2] &&
          (sp[0] !== a.x || sp[1] !== a.north || sp[2] !== a.floor)
        ) {
          a.x = sp[0];
          a.north = sp[1];
          a.floor = sp[2];
          if (a.isMusical) stationaryMusicalDirty = true;
        }
        continue;
      }

      a.segPolylines = new Array(snapped.length).fill(null);
      if (a.seg === 0 && a.segT === 0) {
        const raw0 = rawPath[0];
        const sp0 = snapped[0];
        if (
          a.x === raw0[0] &&
          a.north === raw0[1] &&
          a.floor === raw0[2] &&
          (sp0[0] !== a.x || sp0[1] !== a.north || sp0[2] !== a.floor)
        ) {
          a.x = sp0[0];
          a.north = sp0[1];
          a.floor = sp0[2];
        }
      }

      // Prioritize each moving agent's active segment first, then queue remaining segments.
      const activeSeg = a.seg % snapped.length;
      planQueue.push({ agent: a, seg: activeSeg });
      for (let s = 0; s < snapped.length; s++) {
        if (s !== activeSeg) {
          deferredSegments.push({ agent: a, seg: s });
        }
      }
    }

    for (let i = 0; i < deferredSegments.length; i++) {
      planQueue.push(deferredSegments[i]);
    }
  }

  function processPlanQueue() {
    let blockedPlanned = 0;
    while (planQueueCursor < planQueue.length && blockedPlanned < planBudget) {
      const task = planQueue[planQueueCursor];
      planQueueCursor += 1;
      const { agent: a, seg } = task;
      const snapped = a.snappedPath;
      const p0 = snapped[seg];
      const p1 = snapped[(seg + 1) % snapped.length];
      const directFloor = moveFloor(p0[0], p0[1], p1[0], p1[1], p0[2]);
      let poly;

      if (directFloor !== undefined && Math.abs(directFloor - p1[2]) <= FLOOR_MATCH_TOLERANCE) {
        poly = buildPolyline([p0, p1]);
      } else {
        blockedPlanned += 1;
        const found = pathfinder.findPath(
          { x: p0[0], north: p0[1], floor: p0[2] },
          { x: p1[0], north: p1[1], floor: p1[2] },
        );
        if (found && found.length > 0) {
          const pts = new Array(found.length + 1);
          pts[0] = p0;
          for (let k = 0; k < found.length; k++) {
            const pt = found[k];
            pts[k + 1] = [pt.x, pt.north, pt.floor];
          }
          poly = buildPolyline(pts);
        } else {
          poly = buildPolyline([p0, p1]);
        }
      }

      a.segPolylines[seg] = poly;

      // Smoothly blend the agent onto its newly resolved polyline if it is currently traversing this segment.
      if (a.seg % snapped.length === seg) {
        samplePolyline(poly, a.segT, polySample);
        const dx = polySample.x - a.x;
        const dn = polySample.north - a.north;
        const df = polySample.floor - a.floor;
        const dist = Math.hypot(dx, dn);
        if (dist > BLEND_THRESHOLD || Math.abs(df) > BLEND_THRESHOLD) {
          a.blendFromX = a.x;
          a.blendFromNorth = a.north;
          a.blendFromFloor = a.floor;
          a.blendT = 0;
          a.blendDuration = Math.min(
            MAX_BLEND_DURATION,
            Math.max(MIN_BLEND_DURATION, dist / Math.max(0.5, a.def.speed)),
          );
        }
      }
    }

    if (planQueueCursor >= planQueue.length && planQueue.length > 0) {
      planQueue.length = 0;
      planQueueCursor = 0;
    }
  }

  function update(time, dt, camera, frameW, frameH) {
    batcher.beginFrame(camera);
    beginNameplateFrame();
    let movingMusicalMoved = false;

    if (!navInitialized && isIndexed()) {
      initNavigationPaths();
    }
    if (navInitialized && planQueueCursor < planQueue.length) {
      processPlanQueue();
    }

    try {
      for (let i = 0; i < agents.length; i++) {
        const a = agents[i];
        let moving = 0;

        // Always advance moving NPCs so nearbyNpcs() and cocoAudio.update() read accurate positions
        if (a.def.path.length >= 2 && a.def.speed > 0.05) {
          const prevX = a.x;
          const prevNorth = a.north;
          const prevFloor = a.floor;
          const activePath = a.snappedPath ?? a.def.path;
          const segCount = activePath.length;
          const polylines = a.segPolylines;

          if (dt > 0) {
            let curPoly = polylines ? polylines[a.seg % segCount] : null;
            let segDist;
            if (curPoly) {
              segDist = curPoly.totalDist;
            } else {
              const p0 = activePath[a.seg % segCount];
              const p1 = activePath[(a.seg + 1) % segCount];
              segDist = Math.max(0.01, Math.hypot(p1[0] - p0[0], p1[1] - p0[1]));
            }

            a.segT += (a.def.speed * dt) / segDist;
            if (a.segT >= 1) {
              a.seg = (a.seg + 1) % segCount;
              a.segT = (a.segT - 1) % 1;
              curPoly = polylines ? polylines[a.seg % segCount] : null;
            }

            let targetX;
            let targetNorth;
            let targetFloor;
            let dirX;
            let dirNorth;

            if (curPoly) {
              samplePolyline(curPoly, a.segT, polySample);
              targetX = polySample.x;
              targetNorth = polySample.north;
              targetFloor = polySample.floor;
              dirX = polySample.dirX;
              dirNorth = polySample.dirNorth;
            } else {
              const q0 = activePath[a.seg % segCount];
              const q1 = activePath[(a.seg + 1) % segCount];
              dirX = q1[0] - q0[0];
              dirNorth = q1[1] - q0[1];
              targetX = q0[0] + dirX * a.segT;
              targetNorth = q0[1] + dirNorth * a.segT;
              targetFloor = q0[2] + (q1[2] - q0[2]) * a.segT;
            }

            if (a.blendT < 1) {
              a.blendT = Math.min(1, a.blendT + dt / a.blendDuration);
              const s = a.blendT * a.blendT * (3 - 2 * a.blendT);
              a.x = a.blendFromX + (targetX - a.blendFromX) * s;
              a.north = a.blendFromNorth + (targetNorth - a.blendFromNorth) * s;
              a.floor = a.blendFromFloor + (targetFloor - a.blendFromFloor) * s;
            } else {
              a.x = targetX;
              a.north = targetNorth;
              a.floor = targetFloor;
            }

            if (navInitialized && a.blendT >= 1) {
              const groundedFloor = floorAt(a.x, a.north, a.floor);
              if (groundedFloor !== undefined) {
                a.floor = groundedFloor;
              }
            }

            if (a.isMusical && (a.x !== prevX || a.north !== prevNorth || a.floor !== prevFloor)) {
              movingMusicalMoved = true;
            }

            const moveDx = a.x - prevX;
            const moveDn = a.north - prevNorth;
            const goalYaw =
              moveDx * moveDx + moveDn * moveDn > 1e-8
                ? -Math.atan2(moveDx, moveDn)
                : -Math.atan2(dirX, dirNorth);
            const da = goalYaw - a.yaw;
            a.yaw += Math.atan2(Math.sin(da), Math.cos(da)) * Math.min(1, dt * 8);
          }
          moving = 1;
        }

        if (a.waveTimer > 0) a.waveTimer = Math.max(0, a.waveTimer - dt);

        // Squared-distance (180m) + frustum culling
        if (!batcher.isVisible(a.x, a.floor, -a.north)) {
          hideNameplate(a.label);
          continue;
        }

        if (!moving) {
          // Stationary lively musician / barista / host sways warmly to the music!
          a.yaw = Math.sin(time * 0.9 + a.stride) * 0.24;
        }

        a.stride += dt * (moving ? 7.5 : a.isMusical ? 4.8 : 3.2);
        const bodyY = Math.abs(Math.sin(a.stride)) * (moving ? 0.032 : a.isMusical ? 0.02 : 0.012);

        // Compose body world matrix = root(pos, yaw) * translate(0, bodyY, 0)
        const bodyMat = slotMats[SLOT_BODY];
        bodyMat.makeRotationY(a.yaw);
        bodyMat.setPosition(a.x, a.floor + bodyY, -a.north);

        // Optional accordion transform
        if (a.hasAccordion) {
          const accScaleX = 1.0 + Math.sin(time * 5.6 + a.stride) * 0.24;
          tmpLocalMat.makeScale(accScaleX, 1, 1);
          tmpLocalMat.setPosition(0, 1.04, -0.26);
          slotMats[SLOT_ACCORDION].multiplyMatrices(bodyMat, tmpLocalMat);
        }

        // Compose 4 limb world matrices (side = -1 left, +1 right)
        const prop = a.def.prop;
        for (let li = 0; li < 2; li++) {
          const side = li === 0 ? -1 : 1;
          let legRx = 0;
          let armRx = 0;
          let armRz = side * 0.12;

          if (moving) {
            const sw = Math.sin(a.stride) * side;
            legRx = sw * 0.55;
            if (prop === 'maracas') {
              armRx = -1.15 + Math.sin(time * 12 + side) * 0.35;
            } else if (prop === 'trumpet') {
              armRx = -1.45;
            } else if (prop === 'violin' && side > 0) {
              armRx = -1.2 + Math.sin(time * 8 + a.stride) * 0.32;
            } else {
              armRx = -sw * 0.42;
            }
          } else {
            legRx = 0;
            if (prop === 'guitar' && side > 0) {
              armRx = -0.75 + Math.sin(time * 9 + a.stride) * 0.22;
            } else if (prop === 'violin') {
              armRx = side > 0 ? -1.25 + Math.sin(time * 7.8 + a.stride) * 0.36 : -1.15;
            } else if (prop === 'trumpet') {
              armRx = -1.52 + Math.sin(time * 3.5 + a.stride) * 0.08;
            } else if (prop === 'accordion') {
              armRx = -0.82;
              armRz = side * (0.2 + Math.sin(time * 5.6 + a.stride) * 0.12);
            } else if (prop === 'maracas') {
              armRx = -1.15 + Math.sin(time * 12 + side * 1.4) * 0.42;
            } else {
              armRx = Math.sin(time * 2.2 + a.stride) * 0.08;
            }
          }
          if (a.waveTimer > 0 && side > 0) {
            armRx = -2.35 + Math.sin(time * 14) * 0.35;
          }

          // Leg world matrix
          tmpLocalMat.makeRotationX(legRx);
          tmpLocalMat.setPosition(side * 0.105, 0.74, 0);
          slotMats[li === 0 ? SLOT_LEG_L : SLOT_LEG_R].multiplyMatrices(bodyMat, tmpLocalMat);

          // Arm world matrix
          tmpEuler.set(armRx, 0, armRz, 'XYZ');
          tmpLocalMat.makeRotationFromEuler(tmpEuler);
          tmpLocalMat.setPosition(side * 0.23, 1.22, 0);
          slotMats[li === 0 ? SLOT_ARM_L : SLOT_ARM_R].multiplyMatrices(bodyMat, tmpLocalMat);
        }

        // Pack active pieces contiguously into each bucket
        batcher.packPieces(a.pieces, slotMats, a.coatColor);

        // Project floating NPC nameplate when player is within 15 metres (dirty-checked)
        projectNameplate(
          a.label,
          a.x,
          a.floor + 1.98,
          -a.north,
          camera,
          frameW,
          frameH,
          LABEL_DIST_SQ,
          projected,
        );
      }
    } finally {
      flushNameplateFrame();
    }

    // Finalize bucket counts and GPU dirty flags
    batcher.endFrame();

    // Animate rising glowing musical sparkle motes on GPU; copy only moving musician anchors
    // (plus stationary musician anchors once if nav snapping shifts a stationary musician).
    sparkMat.uniforms.uTime.value = time;
    const uploadMoving = movingFloatCount > 0 && (!sparkPosUploaded || movingMusicalMoved);
    if (stationaryMusicalDirty || uploadMoving) {
      if (stationaryMusicalDirty) {
        for (let m = 0; m < stationaryMusical.length; m++) {
          const a = stationaryMusical[m];
          const base = m * sparksPerMusician * 3;
          const ax = a.x;
          const ay = a.floor;
          const az = -a.north;
          for (let k = 0; k < sparksPerMusician; k++) {
            const off = base + k * 3;
            sparkPos[off] = ax;
            sparkPos[off + 1] = ay;
            sparkPos[off + 2] = az;
          }
        }
      }
      if (uploadMoving) {
        for (let m = 0; m < movingMusical.length; m++) {
          const a = movingMusical[m];
          const base = movingStartFloat + m * sparksPerMusician * 3;
          const ax = a.x;
          const ay = a.floor;
          const az = -a.north;
          for (let k = 0; k < sparksPerMusician; k++) {
            const off = base + k * 3;
            sparkPos[off] = ax;
            sparkPos[off + 1] = ay;
            sparkPos[off + 2] = az;
          }
        }
      }
      sparkPosAttr.clearUpdateRanges();
      if (stationaryMusicalDirty && uploadMoving) {
        sparkPosAttr.addUpdateRange(0, movingStartFloat + movingFloatCount);
      } else if (stationaryMusicalDirty) {
        sparkPosAttr.addUpdateRange(0, movingStartFloat);
      } else {
        sparkPosAttr.addUpdateRange(movingStartFloat, movingFloatCount);
      }
      sparkPosAttr.needsUpdate = true;
      stationaryMusicalDirty = false;
      if (uploadMoving) sparkPosUploaded = true;
    }
  }

  function nearbyNpcs(x, north, floor, maxDist = 4.2) {
    const found = [];
    for (const a of agents) {
      const d = Math.hypot(x - a.x, north - a.north);
      if (d <= maxDist && Math.abs(floor - a.floor) <= 2.2) {
        found.push(a);
      }
    }
    return found;
  }

  function talk(agent, playerX, playerNorth) {
    agent.waveTimer = 2.6;
    agent.yaw = -Math.atan2(playerX - agent.x, playerNorth - agent.north);
    const loc = localizeNpc(agent.def);
    const lines = loc.lines;
    const text = lines[agent.lineCursor % lines.length];
    agent.lineCursor += 1;
    return { name: loc.name, role: loc.role, text, prop: agent.def.prop, sound: agent.def.sound };
  }

  function refreshLocale() {
    for (const a of agents) {
      const loc = localizeNpc(a.def);
      a.label.textContent = `${a.isMusical ? '♪ ' : ''}${loc.name} · ${loc.role}`;
      invalidateNameplateSize(a.label);
    }
  }

  function getAgents() {
    return agents;
  }

  function setScale(scale) {
    sparkMat.uniforms.uScale.value = scale;
  }

  function isPlanningComplete() {
    return navInitialized && planQueueCursor >= planQueue.length;
  }

  return {
    update,
    nearbyNpcs,
    talk,
    refreshLocale,
    getAgents,
    isPlanningComplete,
    count: agents.length,
    setScale,
    musicSparks,
  };
}
