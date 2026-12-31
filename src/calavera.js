import {
  BoxGeometry,
  CylinderGeometry,
  Euler,
  Frustum,
  Group,
  InstancedBufferAttribute,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshStandardMaterial,
  Quaternion,
  Sphere,
  SphereGeometry,
  Vector3,
} from 'three';
import { applyAtmosphericFogShader } from './atmospheric-fog-shader.js';
import { registerCharacterPbrRebindListener } from './character-pbr-textures.js';
import { applyFresnelRimShader, FRESNEL_RIM_PRESETS } from './fresnel-rim.js';
import { hideNameplate, positionNameplate } from './nameplate.js';

const DEFAULT_CULL_DIST_SQ = 180 * 180;
const DEFAULT_BOUND_RADIUS = 2.2;
const DEFAULT_CULL_CENTER_Y = 1.05;

export const headGeo = new SphereGeometry(1, 12, 9);
export const boxGeo = new BoxGeometry(1, 1, 1);
export const torsoGeo = new CylinderGeometry(0.235, 0.168, 0.53, 8);

export const boneMat = applyFresnelRimShader(
  applyAtmosphericFogShader(
    new MeshStandardMaterial({
      color: 0xffe8c8,
      roughness: 0.84,
      bumpScale: 0.015,
    }),
  ),
  FRESNEL_RIM_PRESETS.character,
);
export const cheekMat = applyFresnelRimShader(
  applyAtmosphericFogShader(
    new MeshStandardMaterial({
      color: 0xcb8d58,
      roughness: 0.76,
      bumpScale: 0.012,
    }),
  ),
  FRESNEL_RIM_PRESETS.character,
);
export const pantsMat = applyFresnelRimShader(
  applyAtmosphericFogShader(
    new MeshStandardMaterial({
      color: 0x29223d,
      roughness: 0.81,
      bumpScale: 0.018,
    }),
  ),
  FRESNEL_RIM_PRESETS.character,
);
export const eyeMat = applyFresnelRimShader(
  applyAtmosphericFogShader(
    new MeshStandardMaterial({
      color: 0x24162c,
      roughness: 0.9,
    }),
  ),
  FRESNEL_RIM_PRESETS.character,
);
export const shoeMat = applyFresnelRimShader(
  applyAtmosphericFogShader(
    new MeshStandardMaterial({
      color: 0x1b1828,
      roughness: 0.77,
      bumpScale: 0.016,
    }),
  ),
  FRESNEL_RIM_PRESETS.character,
);

function syncCalaveraPbrMaterials(textures) {
  const bonePbr = textures?.bone ?? null;
  const fabricPbr = textures?.fabric ?? null;
  const leatherPbr = textures?.leather ?? null;

  boneMat.map = bonePbr?.map ?? null;
  boneMat.roughnessMap = bonePbr?.roughnessMap ?? null;
  boneMat.bumpMap = bonePbr?.bumpMap ?? null;
  boneMat.needsUpdate = true;

  cheekMat.roughnessMap = bonePbr?.roughnessMap ?? null;
  cheekMat.bumpMap = bonePbr?.bumpMap ?? null;
  cheekMat.needsUpdate = true;

  pantsMat.map = fabricPbr?.map ?? null;
  pantsMat.roughnessMap = fabricPbr?.roughnessMap ?? null;
  pantsMat.bumpMap = fabricPbr?.bumpMap ?? null;
  pantsMat.needsUpdate = true;

  eyeMat.roughnessMap = bonePbr?.roughnessMap ?? null;
  eyeMat.needsUpdate = true;

  shoeMat.roughnessMap = leatherPbr?.roughnessMap ?? null;
  shoeMat.bumpMap = leatherPbr?.bumpMap ?? null;
  shoeMat.needsUpdate = true;
}

registerCharacterPbrRebindListener(syncCalaveraPbrMaterials);

export function makePieceMatrix(x, y, z, sx = 1, sy = 1, sz = 1, rx = 0, ry = 0, rz = 0) {
  const m = new Matrix4();
  const q = new Quaternion().setFromEuler(new Euler(rx, ry, rz, 'XYZ'));
  const p = new Vector3(x, y, z);
  const s = new Vector3(sx, sy, sz);
  return m.compose(p, q, s);
}

function createBucketMesh(geo, mat, usesColor, capacity) {
  const im = new InstancedMesh(geo, mat, capacity);
  im.frustumCulled = false;
  if (usesColor) {
    // Pre-allocate full-capacity instanceColor buffer before culling shrinks im.count
    im.instanceColor = new InstancedBufferAttribute(new Float32Array(capacity * 3), 3);
  }
  im.count = 0;
  im.visible = false;
  return im;
}

export function createInstancedBatcher(scene, options = {}) {
  const {
    colorMaterial = null,
    cullDistSq = DEFAULT_CULL_DIST_SQ,
    boundRadius = DEFAULT_BOUND_RADIUS,
    cullCenterY = DEFAULT_CULL_CENTER_Y,
  } = options;

  const bucketMap = new Map();
  const buckets = [];
  let unitCapacity = 0;
  let generation = 0;

  // Reusable scratch objects (zero per-frame heap allocations)
  const frustum = new Frustum();
  const projScreenMatrix = new Matrix4();
  const cullSphere = new Sphere(new Vector3(), boundRadius);
  const tmpPieceMat = new Matrix4();
  let camX = 0;
  let camY = 0;
  let camZ = 0;

  function registerBucket(geo, mat, usesColor) {
    const key = `${geo.uuid}|${mat.uuid}`;
    let idx = bucketMap.get(key);
    if (idx === undefined) {
      idx = buckets.length;
      bucketMap.set(key, idx);
      buckets.push({
        geo,
        mat,
        usesColor:
          usesColor === undefined
            ? colorMaterial !== null && mat === colorMaterial
            : Boolean(usesColor),
        piecesPerUnit: 0,
        mesh: null,
        activeCount: 0,
        prevCount: 0,
        dirtyMatMin: Infinity,
        dirtyMatMax: -1,
        dirtyColMin: Infinity,
        dirtyColMax: -1,
      });
    }
    buckets[idx].piecesPerUnit += 1;
    return idx;
  }

  function rebuildBuckets(nextCapacity, prevCount) {
    generation += 1;
    for (let b = 0; b < buckets.length; b++) {
      const bucket = buckets[b];
      const cap = nextCapacity * bucket.piecesPerUnit;
      const nextIm = createBucketMesh(bucket.geo, bucket.mat, bucket.usesColor, cap);
      if (bucket.mesh) {
        scene.remove(bucket.mesh);
        bucket.mesh.dispose();
      }
      bucket.mesh = nextIm;
      bucket.prevCount = prevCount;
      scene.add(nextIm);
    }
    unitCapacity = nextCapacity;
  }

  function allocate(initialCapacity = 1) {
    rebuildBuckets(Math.max(1, initialCapacity), 0);
  }

  function ensureCapacity(neededUnits) {
    if (neededUnits <= unitCapacity) return;
    rebuildBuckets(Math.max(unitCapacity * 2, neededUnits), -1);
  }

  function beginFrame(camera) {
    const camPos = camera.position;
    camX = camPos.x;
    camY = camPos.y;
    camZ = camPos.z;
    projScreenMatrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    frustum.setFromProjectionMatrix(projScreenMatrix);

    for (let b = 0; b < buckets.length; b++) {
      const bucket = buckets[b];
      bucket.activeCount = 0;
      bucket.dirtyMatMin = Infinity;
      bucket.dirtyMatMax = -1;
      bucket.dirtyColMin = Infinity;
      bucket.dirtyColMax = -1;
    }
  }

  function isVisible(x, y, z) {
    const cy = y + cullCenterY;
    const dx = x - camX;
    const dy = cy - camY;
    const dz = z - camZ;
    if (dx * dx + dy * dy + dz * dz > cullDistSq) return false;
    cullSphere.center.set(x, cy, z);
    return frustum.intersectsSphere(cullSphere);
  }

  function advanceUnit() {
    for (let b = 0; b < buckets.length; b++) {
      buckets[b].activeCount += buckets[b].piecesPerUnit;
    }
  }

  function packPieces(pieces, slotMats, color) {
    for (let p = 0; p < pieces.length; p++) {
      const piece = pieces[p];
      const bucket = buckets[piece.bucketIndex];
      const idx = bucket.activeCount;
      bucket.activeCount = idx + 1;

      tmpPieceMat.multiplyMatrices(slotMats[piece.slot], piece.localMatrix);

      const im = bucket.mesh;
      const matArr = im.instanceMatrix.array;
      const el = tmpPieceMat.elements;
      const mOff = idx * 16;
      let k = 0;
      for (; k < 16; k++) {
        if (matArr[mOff + k] !== Math.fround(el[k])) break;
      }
      if (k < 16) {
        for (; k < 16; k++) matArr[mOff + k] = el[k];
        if (idx < bucket.dirtyMatMin) bucket.dirtyMatMin = idx;
        if (idx > bucket.dirtyMatMax) bucket.dirtyMatMax = idx;
      }

      if (bucket.usesColor && color) {
        const colArr = im.instanceColor.array;
        const cOff = idx * 3;
        if (
          colArr[cOff] !== Math.fround(color.r) ||
          colArr[cOff + 1] !== Math.fround(color.g) ||
          colArr[cOff + 2] !== Math.fround(color.b)
        ) {
          im.setColorAt(idx, color);
          if (idx < bucket.dirtyColMin) bucket.dirtyColMin = idx;
          if (idx > bucket.dirtyColMax) bucket.dirtyColMax = idx;
        }
      }
    }
  }

  function endFrame() {
    for (let b = 0; b < buckets.length; b++) {
      const bucket = buckets[b];
      const im = bucket.mesh;
      const count = bucket.activeCount;
      im.count = count;
      im.visible = count > 0;
      if (count > 0) {
        let matMin = bucket.dirtyMatMin;
        let matMax = bucket.dirtyMatMax;
        let colMin = bucket.dirtyColMin;
        let colMax = bucket.dirtyColMax;

        if (count > bucket.prevCount) {
          const newStart = Math.max(bucket.prevCount, 0);
          const newEnd = count - 1;
          if (newStart < matMin) matMin = newStart;
          if (newEnd > matMax) matMax = newEnd;
          if (bucket.usesColor) {
            if (newStart < colMin) colMin = newStart;
            if (newEnd > colMax) colMax = newEnd;
          }
        }

        if (matMax >= matMin) {
          im.instanceMatrix.clearUpdateRanges();
          im.instanceMatrix.addUpdateRange(matMin * 16, (matMax - matMin + 1) * 16);
          im.instanceMatrix.needsUpdate = true;
        }
        if (bucket.usesColor && colMax >= colMin) {
          im.instanceColor.clearUpdateRanges();
          im.instanceColor.addUpdateRange(colMin * 3, (colMax - colMin + 1) * 3);
          im.instanceColor.needsUpdate = true;
        }
      }
      bucket.prevCount = count;
    }
  }

  function hideAll() {
    for (let b = 0; b < buckets.length; b++) {
      const bucket = buckets[b];
      const im = bucket.mesh;
      if (!im) continue;
      if (bucket.prevCount !== 0 || im.count !== 0 || im.visible) {
        im.count = 0;
        im.visible = false;
        bucket.prevCount = 0;
      }
    }
  }

  function dispose() {
    hideAll();
    for (let b = 0; b < buckets.length; b++) {
      const im = buckets[b].mesh;
      if (!im) continue;
      scene.remove(im);
      im.dispose();
      buckets[b].mesh = null;
    }
  }

  return {
    registerBucket,
    allocate,
    ensureCapacity,
    beginFrame,
    isVisible,
    advanceUnit,
    packPieces,
    endFrame,
    hideAll,
    dispose,
    get capacity() {
      return unitCapacity;
    },
    get bucketCount() {
      return buckets.length;
    },
    get generation() {
      return generation;
    },
  };
}

export function addPiece(parent, geo, mat, x, y, z, sx = 1, sy = 1, sz = 1) {
  const m = new Mesh(geo, mat);
  m.position.set(x, y, z);
  m.scale.set(sx, sy, sz);
  parent.add(m);
  return m;
}

export const CALAVERA_LEG_PIVOT = Object.freeze({ x: 0.106, y: 0.741, z: 0 });
export const CALAVERA_KNEE_PIVOT = Object.freeze({ x: 0, y: -0.33, z: 0 });
export const CALAVERA_ARM_PIVOT = Object.freeze({ x: 0.229, y: 1.227, z: 0 });

export function getCalaveraRigDescriptors(coatMaterial, options = {}) {
  const {
    bone = boneMat,
    pants = pantsMat,
    eye = eyeMat,
    shoe = shoeMat,
    cheek = cheekMat,
  } = options;

  const descriptors = [
    {
      slot: 'body',
      geo: torsoGeo,
      mat: coatMaterial,
      position: [0, 1.022, 0],
      scale: [1, 1, 0.72],
    },
    { slot: 'body', geo: boxGeo, mat: pants, position: [0, 0.785, 0], scale: [0.34, 0.17, 0.24] },
    { slot: 'body', geo: boxGeo, mat: bone, position: [0, 1.319, 0], scale: [0.091, 0.15, 0.083] },
    {
      slot: 'body',
      geo: headGeo,
      mat: bone,
      position: [0, 1.541, 0],
      scale: [0.204, 0.223, 0.158],
    },
    {
      slot: 'body',
      geo: headGeo,
      mat: bone,
      position: [0, 1.408, -0.026],
      scale: [0.133, 0.108, 0.122],
    },
  ];

  for (const side of [-1, 1]) {
    descriptors.push(
      {
        slot: 'body',
        geo: headGeo,
        mat: eye,
        position: [side * 0.091, 1.554, -0.142],
        scale: [0.065, 0.074, 0.034],
      },
      {
        slot: 'body',
        geo: headGeo,
        mat: cheek,
        position: [side * 0.132, 1.464, -0.125],
        scale: [0.039, 0.035, 0.019],
      },
    );
  }

  descriptors.push({
    slot: 'body',
    geo: headGeo,
    mat: eye,
    position: [0, 1.493, -0.157],
    scale: [0.028, 0.033, 0.019],
  });

  for (const side of [-1, 1]) {
    const legSlot = side < 0 ? 'legL' : 'legR';
    const shinSlot = side < 0 ? 'shinL' : 'shinR';
    const armSlot = side < 0 ? 'armL' : 'armR';
    descriptors.push(
      {
        slot: legSlot,
        geo: boxGeo,
        mat: pants,
        position: [0, -0.175, 0],
        scale: [0.15, 0.37, 0.16],
      },
      {
        slot: shinSlot,
        geo: boxGeo,
        mat: pants,
        position: [0, -0.15, 0],
        scale: [0.142, 0.36, 0.152],
      },
      {
        slot: shinSlot,
        geo: boxGeo,
        mat: shoe,
        position: [0, -0.36, -0.057],
        scale: [0.181, 0.102, 0.27],
      },
      {
        slot: armSlot,
        geo: boxGeo,
        mat: coatMaterial,
        position: [side * 0.022, -0.222, 0],
        scale: [0.124, 0.49, 0.141],
      },
      {
        slot: armSlot,
        geo: headGeo,
        mat: bone,
        position: [side * 0.025, -0.505, 0],
        scale: [0.071, 0.101, 0.063],
      },
    );
  }

  return descriptors;
}

export function buildCalaveraRig(coatMaterial, options = {}) {
  const root = new Group();
  const body = new Group();
  root.add(body);

  const limbs = [];
  const slotParents = { body };
  for (const side of [-1, 1]) {
    const leg = new Group();
    leg.position.set(side * CALAVERA_LEG_PIVOT.x, CALAVERA_LEG_PIVOT.y, CALAVERA_LEG_PIVOT.z);

    const shin = new Group();
    shin.position.set(CALAVERA_KNEE_PIVOT.x, CALAVERA_KNEE_PIVOT.y, CALAVERA_KNEE_PIVOT.z);
    leg.add(shin);

    const arm = new Group();
    arm.position.set(side * CALAVERA_ARM_PIVOT.x, CALAVERA_ARM_PIVOT.y, CALAVERA_ARM_PIVOT.z);
    arm.rotation.z = side * 0.12;

    slotParents[side < 0 ? 'legL' : 'legR'] = leg;
    slotParents[side < 0 ? 'shinL' : 'shinR'] = shin;
    slotParents[side < 0 ? 'armL' : 'armR'] = arm;
    limbs.push([leg, arm, side, shin]);
  }

  for (const { slot, geo, mat, position, scale } of getCalaveraRigDescriptors(
    coatMaterial,
    options,
  )) {
    const [x, y, z] = position;
    const [sx, sy, sz] = scale;
    addPiece(slotParents[slot], geo, mat, x, y, z, sx, sy, sz);
  }

  for (const [leg, arm] of limbs) {
    body.add(leg);
    body.add(arm);
  }

  return { root, body, limbs };
}

export function projectNameplate(
  label,
  x,
  y,
  z,
  camera,
  frameW,
  frameH,
  maxDistSq,
  scratchVec,
  onFocusFallback = null,
) {
  scratchVec.set(x, y, z);
  if (scratchVec.distanceToSquared(camera.position) >= maxDistSq) {
    hideNameplate(label, onFocusFallback);
    return false;
  }
  scratchVec.project(camera);
  return positionNameplate(label, scratchVec, frameW, frameH, undefined, onFocusFallback);
}
