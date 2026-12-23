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
import { positionNameplate } from './nameplate.js';

export const DEFAULT_CULL_DIST_SQ = 180 * 180;
export const DEFAULT_BOUND_RADIUS = 2.2;
export const DEFAULT_CULL_CENTER_Y = 1.05;

export const headGeo = new SphereGeometry(1, 12, 9);
export const boxGeo = new BoxGeometry(1, 1, 1);
export const torsoGeo = new CylinderGeometry(0.235, 0.168, 0.53, 8);

export const boneMat = new MeshStandardMaterial({ color: 0xffe8c8, roughness: 0.84 });
export const cheekMat = new MeshStandardMaterial({ color: 0xcb8d58, roughness: 0.76 });
export const pantsMat = new MeshStandardMaterial({ color: 0x29223d, roughness: 0.81 });
export const eyeMat = new MeshStandardMaterial({ color: 0x24162c, roughness: 0.9 });
export const shoeMat = new MeshStandardMaterial({ color: 0x1b1828, roughness: 0.77 });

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
        matrixChanged: false,
        colorChanged: false,
      });
    }
    buckets[idx].piecesPerUnit += 1;
    return idx;
  }

  function allocate(initialCapacity = 1) {
    unitCapacity = Math.max(1, initialCapacity);
    for (let b = 0; b < buckets.length; b++) {
      const bucket = buckets[b];
      const cap = unitCapacity * bucket.piecesPerUnit;
      const im = createBucketMesh(bucket.geo, bucket.mat, bucket.usesColor, cap);
      if (bucket.mesh) {
        scene.remove(bucket.mesh);
        bucket.mesh.dispose();
      }
      bucket.mesh = im;
      bucket.prevCount = 0;
      scene.add(im);
    }
  }

  function ensureCapacity(neededUnits) {
    if (neededUnits <= unitCapacity) return;
    const nextCapacity = Math.max(unitCapacity * 2, neededUnits);
    for (let b = 0; b < buckets.length; b++) {
      const bucket = buckets[b];
      const cap = nextCapacity * bucket.piecesPerUnit;
      const nextIm = createBucketMesh(bucket.geo, bucket.mat, bucket.usesColor, cap);
      if (bucket.mesh) {
        scene.remove(bucket.mesh);
        bucket.mesh.dispose();
      }
      bucket.mesh = nextIm;
      bucket.prevCount = -1;
      scene.add(nextIm);
    }
    unitCapacity = nextCapacity;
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
      bucket.matrixChanged = false;
      bucket.colorChanged = false;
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
      if (!bucket.matrixChanged) {
        for (let k = 0; k < 16; k++) {
          if (matArr[mOff + k] !== Math.fround(el[k])) {
            bucket.matrixChanged = true;
            break;
          }
        }
      }
      if (bucket.matrixChanged) {
        for (let k = 0; k < 16; k++) matArr[mOff + k] = el[k];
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
          bucket.colorChanged = true;
        }
      }
    }
  }

  function endFrame() {
    for (let b = 0; b < buckets.length; b++) {
      const bucket = buckets[b];
      const im = bucket.mesh;
      const count = bucket.activeCount;
      const countChanged = count !== bucket.prevCount;
      im.count = count;
      im.visible = count > 0;
      if (count > 0 && (countChanged || bucket.matrixChanged)) {
        im.instanceMatrix.needsUpdate = true;
      }
      if (bucket.usesColor && count > 0 && (countChanged || bucket.colorChanged)) {
        im.instanceColor.needsUpdate = true;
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
  };
}

export function addPiece(parent, geo, mat, x, y, z, sx = 1, sy = 1, sz = 1) {
  const m = new Mesh(geo, mat);
  m.position.set(x, y, z);
  m.scale.set(sx, sy, sz);
  parent.add(m);
  return m;
}

export function buildCalaveraRig(coatMaterial, options = {}) {
  const {
    bone = boneMat,
    pants = pantsMat,
    eye = eyeMat,
    shoe = shoeMat,
    cheek = cheekMat,
  } = options;

  const root = new Group();
  const body = new Group();
  root.add(body);

  addPiece(body, torsoGeo, coatMaterial, 0, 1.022, 0, 1, 1, 0.72);
  addPiece(body, boxGeo, pants, 0, 0.785, 0, 0.34, 0.17, 0.24);
  addPiece(body, boxGeo, bone, 0, 1.319, 0, 0.091, 0.15, 0.083);
  addPiece(body, headGeo, bone, 0, 1.541, 0, 0.204, 0.223, 0.158);
  addPiece(body, headGeo, bone, 0, 1.408, -0.026, 0.133, 0.108, 0.122);
  for (const side of [-1, 1]) {
    addPiece(body, headGeo, eye, side * 0.091, 1.554, -0.142, 0.065, 0.074, 0.034);
    addPiece(body, headGeo, cheek, side * 0.132, 1.464, -0.125, 0.039, 0.035, 0.019);
  }
  addPiece(body, headGeo, eye, 0, 1.493, -0.157, 0.028, 0.033, 0.019);

  const limbs = [];
  for (const side of [-1, 1]) {
    const leg = new Group();
    leg.position.set(side * 0.106, 0.741, 0);
    addPiece(leg, boxGeo, pants, 0, -0.312, 0, 0.15, 0.627, 0.16);
    addPiece(leg, boxGeo, shoe, 0, -0.682, -0.057, 0.181, 0.102, 0.27);
    body.add(leg);

    const arm = new Group();
    arm.position.set(side * 0.229, 1.227, 0);
    arm.rotation.z = side * 0.12;
    addPiece(arm, boxGeo, coatMaterial, side * 0.022, -0.222, 0, 0.124, 0.49, 0.141);
    addPiece(arm, headGeo, bone, side * 0.025, -0.505, 0, 0.071, 0.101, 0.063);
    body.add(arm);
    limbs.push([leg, arm, side]);
  }

  return { root, body, limbs };
}

export function projectNameplate(label, x, y, z, camera, frameW, frameH, maxDistSq, scratchVec) {
  scratchVec.set(x, y, z);
  if (scratchVec.distanceToSquared(camera.position) >= maxDistSq) {
    if (!label.hidden) label.hidden = true;
    return false;
  }
  scratchVec.project(camera);
  return positionNameplate(label, scratchVec, frameW, frameH);
}
