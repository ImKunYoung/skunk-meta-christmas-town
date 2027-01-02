import draco3d from 'draco3dgltf';
import * as THREE from 'three';
import { getNodeInstanceTransforms } from '../../scripts/optimize-city-glb.js';

const DEFAULT_MIN_TRIANGLE_AREA = 1e-10;
const DEFAULT_COPLANAR_Y_TOLERANCE = 0.02;

export function computeDepthBufferStepMm(distanceM, nearM, farM, depthBits = 24) {
  if (
    !Number.isFinite(distanceM) ||
    !Number.isFinite(nearM) ||
    !Number.isFinite(farM) ||
    distanceM <= nearM ||
    nearM <= 0 ||
    farM <= nearM
  ) {
    return Number.POSITIVE_INFINITY;
  }
  const levels = 2 ** depthBits - 1;
  const stepM = (distanceM * distanceM * (farM - nearM)) / (farM * nearM * levels);
  return stepM * 1000;
}

export function auditGeometryTriangles(
  geometry,
  { label = 'geometry', minArea = DEFAULT_MIN_TRIANGLE_AREA, checkOutwardWinding = false } = {},
) {
  const posAttr = geometry?.attributes?.position;
  if (!posAttr || posAttr.count === 0) {
    return {
      label,
      triangleCount: 0,
      degenerateCount: 0,
      nonFiniteCount: 0,
      signedVolume: 0,
      invertedWinding: false,
      samples: [],
    };
  }

  const index = geometry.index;
  const triCount = index ? Math.floor(index.count / 3) : Math.floor(posAttr.count / 3);
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  const ab = new THREE.Vector3();
  const ac = new THREE.Vector3();
  const cross = new THREE.Vector3();

  let degenerateCount = 0;
  let nonFiniteCount = 0;
  let signedVolume = 0;
  const samples = [];

  for (let t = 0; t < triCount; t += 1) {
    const i0 = index ? index.getX(t * 3) : t * 3;
    const i1 = index ? index.getX(t * 3 + 1) : t * 3 + 1;
    const i2 = index ? index.getX(t * 3 + 2) : t * 3 + 2;
    a.fromBufferAttribute(posAttr, i0);
    b.fromBufferAttribute(posAttr, i1);
    c.fromBufferAttribute(posAttr, i2);

    if (
      !Number.isFinite(a.x) ||
      !Number.isFinite(a.y) ||
      !Number.isFinite(a.z) ||
      !Number.isFinite(b.x) ||
      !Number.isFinite(b.y) ||
      !Number.isFinite(b.z) ||
      !Number.isFinite(c.x) ||
      !Number.isFinite(c.y) ||
      !Number.isFinite(c.z)
    ) {
      nonFiniteCount += 1;
      continue;
    }

    ab.subVectors(b, a);
    ac.subVectors(c, a);
    cross.crossVectors(ab, ac);
    const area = 0.5 * cross.length();
    if (area <= minArea) {
      degenerateCount += 1;
      if (samples.length < 5) {
        samples.push({
          triangleIndex: t,
          area,
          point: [
            Number(((a.x + b.x + c.x) / 3).toFixed(3)),
            Number(((a.y + b.y + c.y) / 3).toFixed(3)),
            Number(((a.z + b.z + c.z) / 3).toFixed(3)),
          ],
        });
      }
    }

    if (checkOutwardWinding) {
      cross.crossVectors(b, c);
      signedVolume += a.dot(cross) / 6;
    }
  }

  return {
    label,
    triangleCount: triCount,
    degenerateCount,
    nonFiniteCount,
    signedVolume,
    invertedWinding: checkOutwardWinding && triCount > 0 && signedVolume < -1e-6,
    samples,
  };
}

export function auditTransformDeterminants(root, { label = 'scene', minDet = 1e-9 } = {}) {
  root.updateMatrixWorld(true);
  const instanceMat = new THREE.Matrix4();
  const combinedMat = new THREE.Matrix4();
  const pos = new THREE.Vector3();
  const negativeDeterminants = [];
  let totalTransforms = 0;

  root.traverse((obj) => {
    if (obj === root) return;
    totalTransforms += 1;
    const objDet = obj.matrixWorld.determinant();
    if (!Number.isFinite(objDet) || objDet <= minDet) {
      pos.setFromMatrixPosition(obj.matrixWorld);
      negativeDeterminants.push({
        label: obj.name || `${label}-node`,
        index: null,
        determinant: objDet,
        position: [Number(pos.x.toFixed(3)), Number(pos.y.toFixed(3)), Number(pos.z.toFixed(3))],
      });
    }

    if (obj.isBatchedMesh) {
      for (let i = 0; i < obj.instanceCount; i += 1) {
        obj.getMatrixAt(i, instanceMat);
        combinedMat.multiplyMatrices(obj.matrixWorld, instanceMat);
        totalTransforms += 1;
        const det = combinedMat.determinant();
        if (!Number.isFinite(det) || det <= minDet) {
          pos.setFromMatrixPosition(combinedMat);
          negativeDeterminants.push({
            label: obj.name || `${label}-batched`,
            index: i,
            determinant: det,
            position: [
              Number(pos.x.toFixed(3)),
              Number(pos.y.toFixed(3)),
              Number(pos.z.toFixed(3)),
            ],
          });
        }
      }
    } else if (obj.isInstancedMesh) {
      for (let i = 0; i < obj.count; i += 1) {
        obj.getMatrixAt(i, instanceMat);
        combinedMat.multiplyMatrices(obj.matrixWorld, instanceMat);
        totalTransforms += 1;
        const det = combinedMat.determinant();
        if (!Number.isFinite(det) || det <= minDet) {
          pos.setFromMatrixPosition(combinedMat);
          negativeDeterminants.push({
            label: obj.name || `${label}-instanced`,
            index: i,
            determinant: det,
            position: [
              Number(pos.x.toFixed(3)),
              Number(pos.y.toFixed(3)),
              Number(pos.z.toFixed(3)),
            ],
          });
        }
      }
    }
  });

  return {
    totalTransforms,
    negativeDeterminants,
  };
}

export function auditCoplanarRenderOrders(
  groups,
  { yTolerance = DEFAULT_COPLANAR_Y_TOLERANCE } = {},
) {
  const list = Array.isArray(groups) ? groups : [groups];
  const collisions = [];
  let checkedMeshes = 0;

  for (const group of list) {
    if (!group) continue;
    const meshes = [];
    group.traverse((node) => {
      if (!node.isMesh) return;
      meshes.push(node);
    });
    checkedMeshes += meshes.length;

    for (let i = 0; i < meshes.length; i += 1) {
      const a = meshes[i];
      for (let j = i + 1; j < meshes.length; j += 1) {
        const b = meshes[j];
        if (Math.abs(a.position.y - b.position.y) > yTolerance) continue;
        if (a.renderOrder === b.renderOrder) {
          collisions.push({
            groupName: group.name || 'unnamed-group',
            renderOrder: a.renderOrder,
            meshNames: [a.name || `mesh-${i}`, b.name || `mesh-${j}`],
          });
        }
      }
    }
  }

  return {
    checkedMeshes,
    collisions,
  };
}

export async function decodeCiudadGlb(glbBuffer, { excludeBenchMesh = false } = {}) {
  const jsonLen = glbBuffer.readUInt32LE(12);
  const gltf = JSON.parse(glbBuffer.subarray(20, 20 + jsonLen).toString('utf8'));
  const binChunk = glbBuffer.subarray(20 + jsonLen + 8);

  const decModule = await draco3d.createDecoderModule({});
  const decoder = new decModule.Decoder();

  function decodePrim(prim, meshIdx, primIdx) {
    const ext = prim.extensions?.KHR_draco_mesh_compression;
    if (!ext) {
      throw new Error(
        `Expected KHR_draco_mesh_compression on ciudad.glb mesh[${meshIdx}].primitive[${primIdx}]`,
      );
    }
    const bv = gltf.bufferViews[ext.bufferView];
    const data = new Int8Array(
      binChunk.buffer,
      binChunk.byteOffset + (bv.byteOffset || 0),
      bv.byteLength,
    );
    const dbuf = new decModule.DecoderBuffer();
    dbuf.Init(data, data.length);
    const mesh = new decModule.Mesh();
    const status = decoder.DecodeBufferToMesh(dbuf, mesh);
    if (!status.ok()) {
      decModule.destroy(mesh);
      decModule.destroy(dbuf);
      throw new Error(`Draco decode failed: ${status.error_msg()}`);
    }

    const numPoints = mesh.num_points();
    const numFaces = mesh.num_faces();
    const posAttr = decoder.GetAttributeByUniqueId(mesh, ext.attributes.POSITION);
    const posData = new decModule.DracoFloat32Array();
    decoder.GetAttributeFloatForAllPoints(mesh, posAttr, posData);
    const pos = new Float32Array(numPoints * 3);
    for (let i = 0; i < numPoints * 3; i += 1) pos[i] = posData.GetValue(i);

    const idx = new Uint32Array(numFaces * 3);
    const ia = new decModule.DracoInt32Array();
    for (let i = 0; i < numFaces; i += 1) {
      decoder.GetFaceFromMesh(mesh, i, ia);
      idx[i * 3] = ia.GetValue(0);
      idx[i * 3 + 1] = ia.GetValue(1);
      idx[i * 3 + 2] = ia.GetValue(2);
    }

    decModule.destroy(ia);
    decModule.destroy(posData);
    decModule.destroy(mesh);
    decModule.destroy(dbuf);

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setIndex(new THREE.BufferAttribute(idx, 1));
    geo.computeBoundingBox();
    geo.computeBoundingSphere();
    return geo;
  }

  const meshGeos = gltf.meshes.map((m, meshIdx) =>
    m.primitives.map((prim, primIdx) => decodePrim(prim, meshIdx, primIdx)),
  );
  decModule.destroy(decoder);

  const mat = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });
  const root = new THREE.Group();
  root.name = 'ciudad-glb-root';

  const instMat = new THREE.Matrix4();
  const instPos = new THREE.Vector3();
  const instQuat = new THREE.Quaternion();
  const instScale = new THREE.Vector3();

  function addNode(idx, parent) {
    const def = gltf.nodes[idx];
    const obj = new THREE.Group();
    obj.name = def.name || `node-${idx}`;
    if (def.matrix) {
      obj.applyMatrix4(new THREE.Matrix4().fromArray(def.matrix));
    } else {
      if (def.translation) obj.position.fromArray(def.translation);
      if (def.rotation) obj.quaternion.fromArray(def.rotation);
      if (def.scale) obj.scale.fromArray(def.scale);
    }
    if (def.mesh !== undefined && !(excludeBenchMesh && def.mesh === 6)) {
      const instTransforms = getNodeInstanceTransforms(gltf, binChunk, def);
      if (instTransforms) {
        for (const geo of meshGeos[def.mesh]) {
          const mesh = new THREE.InstancedMesh(geo, mat, instTransforms.length);
          mesh.name = `${obj.name}-mesh-${def.mesh}`;
          mesh.userData.meshIdx = def.mesh;
          for (let i = 0; i < instTransforms.length; i += 1) {
            const tr = instTransforms[i];
            if (tr.translation) instPos.fromArray(tr.translation);
            else instPos.set(0, 0, 0);
            if (tr.rotation) instQuat.fromArray(tr.rotation);
            else instQuat.set(0, 0, 0, 1);
            if (tr.scale) instScale.fromArray(tr.scale);
            else instScale.set(1, 1, 1);
            mesh.setMatrixAt(i, instMat.compose(instPos, instQuat, instScale));
          }
          mesh.instanceMatrix.needsUpdate = true;
          obj.add(mesh);
        }
      } else {
        for (const geo of meshGeos[def.mesh]) {
          const mesh = new THREE.Mesh(geo, mat);
          mesh.name = `${obj.name}-mesh-${def.mesh}`;
          mesh.userData.meshIdx = def.mesh;
          obj.add(mesh);
        }
      }
    }
    for (const childIdx of def.children ?? []) {
      addNode(childIdx, obj);
    }
    parent.add(obj);
  }

  for (const nodeIdx of gltf.scenes[gltf.scene ?? 0].nodes ?? []) {
    addNode(nodeIdx, root);
  }
  root.updateMatrixWorld(true);

  return {
    root,
    meshGeos,
    gltf,
    dispose() {
      for (const geos of meshGeos) {
        for (const geo of geos) geo.dispose();
      }
      mat.dispose();
    },
  };
}

export function raycastUpwardSurfaceY(root, x, startY, z, { minNormalY = 0.5 } = {}) {
  const raycaster = new THREE.Raycaster(
    new THREE.Vector3(x, startY, z),
    new THREE.Vector3(0, -1, 0),
  );
  const hits = raycaster.intersectObject(root, true);
  const normalMat = new THREE.Matrix3();
  for (const hit of hits) {
    if (!hit.face) continue;
    const worldNormal = hit.face.normal
      .clone()
      .applyMatrix3(normalMat.getNormalMatrix(hit.object.matrixWorld))
      .normalize();
    if (worldNormal.y > minNormalY) {
      return hit.point.y;
    }
  }
  return null;
}

function buildUpwardTriangleGrid(root, { minNormalY = 0.5, cellSize = 8 } = {}) {
  root.updateMatrixWorld(true);
  const cells = new Map();
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  const ab = new THREE.Vector3();
  const ac = new THREE.Vector3();
  const n = new THREE.Vector3();
  const triangles = [];

  root.traverse((obj) => {
    if (!obj.isMesh || !obj.geometry?.attributes?.position) return;
    const posAttr = obj.geometry.attributes.position;
    const idxAttr = obj.geometry.index;
    const triCount = idxAttr ? Math.floor(idxAttr.count / 3) : Math.floor(posAttr.count / 3);
    const mat = obj.matrixWorld;

    for (let t = 0; t < triCount; t += 1) {
      const i0 = idxAttr ? idxAttr.getX(t * 3) : t * 3;
      const i1 = idxAttr ? idxAttr.getX(t * 3 + 1) : t * 3 + 1;
      const i2 = idxAttr ? idxAttr.getX(t * 3 + 2) : t * 3 + 2;
      a.fromBufferAttribute(posAttr, i0).applyMatrix4(mat);
      b.fromBufferAttribute(posAttr, i1).applyMatrix4(mat);
      c.fromBufferAttribute(posAttr, i2).applyMatrix4(mat);
      ab.subVectors(b, a);
      ac.subVectors(c, a);
      n.crossVectors(ab, ac);
      const len = n.length();
      if (len <= 1e-10) continue;
      if (Math.abs(n.y) / len <= minNormalY) continue;

      const triIdx = triangles.length;
      triangles.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);

      const minCx = Math.floor(Math.min(a.x, b.x, c.x) / cellSize);
      const maxCx = Math.floor(Math.max(a.x, b.x, c.x) / cellSize);
      const minCz = Math.floor(Math.min(a.z, b.z, c.z) / cellSize);
      const maxCz = Math.floor(Math.max(a.z, b.z, c.z) / cellSize);
      for (let cx = minCx; cx <= maxCx; cx += 1) {
        for (let cz = minCz; cz <= maxCz; cz += 1) {
          const key = `${cx},${cz}`;
          let bucket = cells.get(key);
          if (!bucket) {
            bucket = [];
            cells.set(key, bucket);
          }
          bucket.push(triIdx);
        }
      }
    }
  });

  function queryY(x, z, startY) {
    const cx = Math.floor(x / cellSize);
    const cz = Math.floor(z / cellSize);
    const bucket = cells.get(`${cx},${cz}`);
    if (!bucket) return null;

    let bestY = -Number.POSITIVE_INFINITY;
    for (let i = 0; i < bucket.length; i += 1) {
      const base = bucket[i];
      const ax = triangles[base];
      const ay = triangles[base + 1];
      const az = triangles[base + 2];
      const bx = triangles[base + 3];
      const by = triangles[base + 4];
      const bz = triangles[base + 5];
      const cx0 = triangles[base + 6];
      const cy0 = triangles[base + 7];
      const cz0 = triangles[base + 8];

      const v0x = cx0 - ax;
      const v0z = cz0 - az;
      const v1x = bx - ax;
      const v1z = bz - az;
      const v2x = x - ax;
      const v2z = z - az;

      const dot00 = v0x * v0x + v0z * v0z;
      const dot01 = v0x * v1x + v0z * v1z;
      const dot02 = v0x * v2x + v0z * v2z;
      const dot11 = v1x * v1x + v1z * v1z;
      const dot12 = v1x * v2x + v1z * v2z;
      const denom = dot00 * dot11 - dot01 * dot01;
      if (Math.abs(denom) <= 1e-12) continue;

      const invDenom = 1 / denom;
      const u = (dot11 * dot02 - dot01 * dot12) * invDenom;
      const v = (dot00 * dot12 - dot01 * dot02) * invDenom;
      if (u < -1e-5 || v < -1e-5 || u + v > 1 + 1e-5) continue;

      const y = ay + u * (cy0 - ay) + v * (by - ay);
      if (y <= startY && y > bestY) {
        bestY = y;
      }
    }
    return Number.isFinite(bestY) ? bestY : null;
  }

  return { queryY };
}

export function auditWalkableSurfaceGrounding({
  ciudadRoot,
  walks = [],
  quads = [],
  maxDeltaM = 0.15,
} = {}) {
  const grid = buildUpwardTriangleGrid(ciudadRoot);
  const mismatches = [];
  let auditedCount = 0;

  for (let i = 0; i < walks.length; i += 1) {
    const w = walks[i];
    const cx = (w[1] + w[2]) * 0.5;
    const cn = (w[3] + w[4]) * 0.5;
    const h0 = w[5];
    const h1 = w[6] === undefined ? h0 : w[6];
    const navY = (h0 + h1) * 0.5;
    auditedCount += 1;
    const meshY = grid.queryY(cx, -cn, navY + 1.5);
    if (meshY === null) continue;
    const delta = Math.abs(meshY - navY);
    if (delta > maxDeltaM) {
      mismatches.push({
        type: 'walk',
        index: i,
        region: w[0],
        x: Number(cx.toFixed(2)),
        north: Number(cn.toFixed(2)),
        navFloor: Number(navY.toFixed(3)),
        meshY: Number(meshY.toFixed(3)),
        delta: Number(delta.toFixed(3)),
      });
    }
  }

  for (let q = 0; q < quads.length; q += 1) {
    const quad = quads[q];
    const cx = (quad[1] + quad[3] + quad[5] + quad[7]) * 0.25;
    const cn = (quad[2] + quad[4] + quad[6] + quad[8]) * 0.25;
    const h0 = quad[9];
    const h1 = quad[10] === undefined ? h0 : quad[10];
    const navY = (h0 + h1) * 0.5;
    auditedCount += 1;
    const meshY = grid.queryY(cx, -cn, navY + 1.5);
    if (meshY === null) continue;
    const delta = Math.abs(meshY - navY);
    if (delta > maxDeltaM) {
      mismatches.push({
        type: 'quad',
        index: q,
        region: quad[0],
        x: Number(cx.toFixed(2)),
        north: Number(cn.toFixed(2)),
        navFloor: Number(navY.toFixed(3)),
        meshY: Number(meshY.toFixed(3)),
        delta: Number(delta.toFixed(3)),
      });
    }
  }

  return { auditedCount, mismatches };
}

export function auditOverlayAndBenchGrounding({
  overlays = [],
  benches = [],
  floorAt,
  maxDeltaM = 0.15,
} = {}) {
  const overlayDeltas = [];
  for (const ov of overlays) {
    if (!Number.isFinite(ov?.floor)) continue;
    let x = ov.x;
    let north = ov.north;
    if (!Number.isFinite(x) || !Number.isFinite(north)) {
      if (ov.deck) {
        x = (ov.deck.x0 + ov.deck.x1) * 0.5;
        north = (ov.deck.n0 + ov.deck.n1) * 0.5;
      } else if (Number.isFinite(ov.x0) && Number.isFinite(ov.x1)) {
        x = (ov.x0 + ov.x1) * 0.5;
        north = (ov.n0 + ov.n1) * 0.5;
      } else {
        continue;
      }
    }
    const navFloor = floorAt(x, north, ov.floor);
    if (navFloor === undefined) continue;
    const delta = Math.abs(ov.floor - navFloor);
    if (delta > maxDeltaM) {
      overlayDeltas.push({
        id: ov.id,
        kind: ov.kind,
        x: Number(x.toFixed(2)),
        north: Number(north.toFixed(2)),
        floor: ov.floor,
        navFloor: Number(navFloor.toFixed(3)),
        delta: Number(delta.toFixed(3)),
      });
    }
  }

  const benchDeltas = [];
  for (const b of benches) {
    if (!b?.runtime) continue;
    const navFloor = floorAt(b.x, b.north, b.floor);
    if (navFloor === undefined) {
      benchDeltas.push({
        id: b.id,
        x: b.x,
        north: b.north,
        floor: b.floor,
        navFloor: null,
        delta: Number.POSITIVE_INFINITY,
      });
      continue;
    }
    const delta = Math.abs(b.floor - navFloor);
    if (delta > maxDeltaM) {
      benchDeltas.push({
        id: b.id,
        x: b.x,
        north: b.north,
        floor: b.floor,
        navFloor: Number(navFloor.toFixed(3)),
        delta: Number(delta.toFixed(3)),
      });
    }
  }

  return { overlayDeltas, benchDeltas };
}

function pointOutsideCollider2D(px, pn, collider) {
  if (collider.type === 'box') {
    const [x0, x1, n0, n1] = collider.data;
    const dx = px < x0 ? x0 - px : px > x1 ? px - x1 : 0;
    const dn = pn < n0 ? n0 - pn : pn > n1 ? pn - n1 : 0;
    return Math.hypot(dx, dn);
  }
  if (collider.type === 'obb') {
    const [cx, cn, hw, hd, c, s] = collider.data;
    const rx = px - cx;
    const rn = pn - cn;
    const lx = rx * c + rn * s;
    const ln = -rx * s + rn * c;
    const dx = Math.max(0, Math.abs(lx) - hw);
    const dn = Math.max(0, Math.abs(ln) - hd);
    return Math.hypot(dx, dn);
  }
  if (collider.type === 'circle') {
    const [cx, cn, r] = collider.data;
    return Math.max(0, Math.hypot(px - cx, pn - cn) - r);
  }
  return Number.POSITIVE_INFINITY;
}

export function auditRuntimeBenchColliderParity({
  benches = [],
  benchMesh = null,
  derivedBenchColliders = { boxes: [], obbs: [] },
  maxCenterDriftM = 0.02,
  maxOverhangM = 0.45,
} = {}) {
  const runtimeBenches = benches.filter((b) => b?.runtime);
  const allColliders = [
    ...(derivedBenchColliders.boxes ?? []).map((data) => ({ type: 'box', data })),
    ...(derivedBenchColliders.obbs ?? []).map((data) => ({ type: 'obb', data })),
  ];
  const centerDrifts = [];
  const overhangs = [];

  if (!benchMesh || runtimeBenches.length === 0) {
    return { auditedCount: runtimeBenches.length, centerDrifts, overhangs };
  }

  const posAttr = benchMesh.geometry?.attributes?.position;
  const mat = new THREE.Matrix4();
  const v = new THREE.Vector3();
  const center = new THREE.Vector3();
  const localCenter = new THREE.Vector3();
  if (benchMesh.geometry) {
    if (!benchMesh.geometry.boundingBox) {
      benchMesh.geometry.computeBoundingBox();
    }
    if (benchMesh.geometry.boundingBox && !benchMesh.geometry.boundingBox.isEmpty()) {
      benchMesh.geometry.boundingBox.getCenter(localCenter);
    }
  }

  for (let i = 0; i < runtimeBenches.length; i += 1) {
    const b = runtimeBenches[i];
    benchMesh.getMatrixAt(i, mat);
    center.copy(localCenter).applyMatrix4(mat);
    const meshX = center.x;
    const meshN = -center.z;

    let bestCollider = null;
    let bestCenterDist = Number.POSITIVE_INFINITY;
    for (const col of allColliders) {
      const colX = col.type === 'box' ? (col.data[0] + col.data[1]) * 0.5 : col.data[0];
      const colN = col.type === 'box' ? (col.data[2] + col.data[3]) * 0.5 : col.data[1];
      const colBottom = col.type === 'box' ? col.data[4] : col.data[6];
      if (Math.abs(colBottom - b.floor) > 0.25) continue;
      const dist = Math.hypot(meshX - colX, meshN - colN);
      if (dist < bestCenterDist) {
        bestCenterDist = dist;
        bestCollider = col;
      }
    }

    if (!bestCollider || bestCenterDist > maxCenterDriftM) {
      centerDrifts.push({
        id: b.id,
        x: b.x,
        north: b.north,
        floor: b.floor,
        centerDriftM: Number(bestCenterDist.toFixed(4)),
      });
      continue;
    }

    if (posAttr) {
      let maxVertexOverhang = 0;
      for (let vi = 0; vi < posAttr.count; vi += 1) {
        v.fromBufferAttribute(posAttr, vi).applyMatrix4(mat);
        const over = pointOutsideCollider2D(v.x, -v.z, bestCollider);
        if (over > maxVertexOverhang) maxVertexOverhang = over;
      }
      if (maxVertexOverhang > maxOverhangM) {
        overhangs.push({
          id: b.id,
          x: b.x,
          north: b.north,
          floor: b.floor,
          overhangM: Number(maxVertexOverhang.toFixed(3)),
        });
      }
    }
  }

  return {
    auditedCount: runtimeBenches.length,
    centerDrifts,
    overhangs,
  };
}

export function auditOverlayColliderParity({
  overlays = [],
  buildOverlayScene,
  deriveOverlayColliders,
  maxDriftM = 0.05,
} = {}) {
  const drifts = [];
  const mat = new THREE.Matrix4();
  const pos = new THREE.Vector3();

  for (const def of overlays) {
    const derived = deriveOverlayColliders([def]);
    const totalColliders = derived.boxes.length + derived.obbs.length + derived.circles.length;
    if (totalColliders === 0) continue;

    const scene = new THREE.Scene();
    const built = buildOverlayScene(scene, [def]);
    built.group.updateMatrixWorld(true);
    const instancePositions = [];
    const combinedMat = new THREE.Matrix4();
    const scale = new THREE.Vector3();
    const quat = new THREE.Quaternion();
    built.group.traverse((child) => {
      if (!child.isBatchedMesh) return;
      for (let i = 0; i < child.instanceCount; i += 1) {
        child.getMatrixAt(i, mat);
        combinedMat.multiplyMatrices(child.matrixWorld, mat);
        combinedMat.decompose(pos, quat, scale);
        const halfH = Math.max(0.5, Math.abs(scale.y) * 2.0);
        instancePositions.push({
          x: pos.x,
          yMin: pos.y - halfH,
          yMax: pos.y + halfH,
          north: -pos.z,
        });
      }
    });
    built.dispose();

    for (const circle of derived.circles) {
      const [cx, cn, , bottom, top] = circle;
      let nearest = Number.POSITIVE_INFINITY;
      for (const p of instancePositions) {
        if (p.yMax < bottom - 0.5 || p.yMin > top + 0.5) continue;
        const d = Math.hypot(p.x - cx, p.north - cn);
        if (d < nearest) nearest = d;
      }
      if (nearest > maxDriftM) {
        drifts.push({
          id: def.id,
          kind: def.kind,
          colliderType: 'circle',
          x: Number(cx.toFixed(3)),
          north: Number(cn.toFixed(3)),
          driftM: Number(nearest.toFixed(4)),
        });
      }
    }

    for (const box of derived.boxes) {
      const cx = (box[0] + box[1]) * 0.5;
      const cn = (box[2] + box[3]) * 0.5;
      let nearest = Number.POSITIVE_INFINITY;
      for (const p of instancePositions) {
        const d = Math.hypot(p.x - cx, p.north - cn);
        if (d < nearest) nearest = d;
      }
      if (nearest > maxDriftM) {
        drifts.push({
          id: def.id,
          kind: def.kind,
          colliderType: 'box',
          x: Number(cx.toFixed(3)),
          north: Number(cn.toFixed(3)),
          driftM: Number(nearest.toFixed(4)),
        });
      }
    }

    for (const obb of derived.obbs) {
      const [cx, cn] = obb;
      let nearest = Number.POSITIVE_INFINITY;
      for (const p of instancePositions) {
        const d = Math.hypot(p.x - cx, p.north - cn);
        if (d < nearest) nearest = d;
      }
      if (nearest > maxDriftM) {
        drifts.push({
          id: def.id,
          kind: def.kind,
          colliderType: 'obb',
          x: Number(cx.toFixed(3)),
          north: Number(cn.toFixed(3)),
          driftM: Number(nearest.toFixed(4)),
        });
      }
    }
  }

  return { drifts };
}

function clipPoly2D(subject, clip) {
  let out = subject;
  for (let i = 0; i < clip.length; i += 1) {
    if (out.length === 0) break;
    const input = out;
    out = [];
    const a = clip[i];
    const b = clip[(i + 1) % clip.length];
    const ex = b[0] - a[0];
    const ey = b[1] - a[1];
    for (let j = 0; j < input.length; j += 1) {
      const curr = input[j];
      const prev = input[(j + input.length - 1) % input.length];
      const currIn = ex * (curr[1] - a[1]) - ey * (curr[0] - a[0]) >= -1e-9;
      const prevIn = ex * (prev[1] - a[1]) - ey * (prev[0] - a[0]) >= -1e-9;
      if (currIn !== prevIn) {
        const dx = curr[0] - prev[0];
        const dy = curr[1] - prev[1];
        const denom = ex * dy - ey * dx;
        if (Math.abs(denom) > 1e-12) {
          const t = (ex * (a[1] - prev[1]) - ey * (a[0] - prev[0])) / denom;
          out.push([prev[0] + t * dx, prev[1] + t * dy]);
        }
      }
      if (currIn) out.push(curr);
    }
  }
  return out;
}

function polyArea2D(poly) {
  let area = 0;
  for (let i = 0; i < poly.length; i += 1) {
    const p = poly[i];
    const q = poly[(i + 1) % poly.length];
    area += p[0] * q[1] - q[0] * p[1];
  }
  return Math.abs(area) * 0.5;
}

function ensureCCW2D(tri) {
  const cross =
    (tri[1][0] - tri[0][0]) * (tri[2][1] - tri[0][1]) -
    (tri[1][1] - tri[0][1]) * (tri[2][0] - tri[0][0]);
  return cross < 0 ? [tri[0], tri[2], tri[1]] : tri;
}

export function auditTriangleMeshesCoplanar(
  meshes,
  {
    minArea = DEFAULT_MIN_TRIANGLE_AREA,
    normalDotThreshold = 0.99,
    planeTolerance = 0.004,
    minOverlapArea = 0.05,
    maxSamples = 20,
  } = {},
) {
  let totalTriangles = 0;
  const nonFiniteTriangles = [];
  const degenerateTriangles = [];
  const coplanarDiffMaterialFaces = [];
  let coplanarDiffMaterialPairCount = 0;

  const nScale = 6;
  const dScale = 100;
  const makeBucketKey = (rx, ry, rz, rd) =>
    ((rx + 16) | ((ry + 16) << 6) | ((rz + 16) << 12)) + rd * 262144;

  for (const mesh of meshes) {
    const tris = [];
    const buckets = new Map();

    for (const prim of mesh.primitives) {
      const { positions, indices, materialIndex, materialName } = prim;
      const triCount = Math.floor(indices.length / 3);
      totalTriangles += triCount;

      for (let f = 0; f < triCount; f += 1) {
        const i0 = indices[f * 3] * 3;
        const i1 = indices[f * 3 + 1] * 3;
        const i2 = indices[f * 3 + 2] * 3;
        const ax = positions[i0];
        const ay = positions[i0 + 1];
        const az = positions[i0 + 2];
        const bx = positions[i1];
        const by = positions[i1 + 1];
        const bz = positions[i1 + 2];
        const cx = positions[i2];
        const cy = positions[i2 + 1];
        const cz = positions[i2 + 2];

        if (
          !Number.isFinite(ax) ||
          !Number.isFinite(ay) ||
          !Number.isFinite(az) ||
          !Number.isFinite(bx) ||
          !Number.isFinite(by) ||
          !Number.isFinite(bz) ||
          !Number.isFinite(cx) ||
          !Number.isFinite(cy) ||
          !Number.isFinite(cz)
        ) {
          if (nonFiniteTriangles.length < 10) {
            nonFiniteTriangles.push({ mesh: mesh.name, material: materialName, faceIndex: f });
          }
          continue;
        }

        const abx = bx - ax;
        const aby = by - ay;
        const abz = bz - az;
        const acx = cx - ax;
        const acy = cy - ay;
        const acz = cz - az;
        let nx = aby * acz - abz * acy;
        let ny = abz * acx - abx * acz;
        let nz = abx * acy - aby * acx;
        const crossLen = Math.hypot(nx, ny, nz);
        const area = 0.5 * crossLen;
        if (area <= minArea) {
          if (degenerateTriangles.length < 10) {
            degenerateTriangles.push({
              mesh: mesh.name,
              material: materialName,
              faceIndex: f,
              area,
              centroid: [
                Number(((ax + bx + cx) / 3).toFixed(3)),
                Number(((ay + by + cy) / 3).toFixed(3)),
                Number(((az + bz + cz) / 3).toFixed(3)),
              ],
            });
          }
          continue;
        }

        nx /= crossLen;
        ny /= crossLen;
        nz /= crossLen;
        const d = nx * ax + ny * ay + nz * az;
        const idx = tris.length;
        const rnx = Math.round(nx * nScale);
        const rny = Math.round(ny * nScale);
        const rnz = Math.round(nz * nScale);
        const rd = Math.round(d * dScale);
        tris.push({
          mat: materialIndex,
          materialName,
          nx,
          ny,
          nz,
          d,
          rnx,
          rny,
          rnz,
          rd,
          cx: (ax + bx + cx) / 3,
          cy: (ay + by + cy) / 3,
          cz: (az + bz + cz) / 3,
          minX: Math.min(ax, bx, cx),
          maxX: Math.max(ax, bx, cx),
          minY: Math.min(ay, by, cy),
          maxY: Math.max(ay, by, cy),
          minZ: Math.min(az, bz, cz),
          maxZ: Math.max(az, bz, cz),
          v: [
            [ax, ay, az],
            [bx, by, bz],
            [cx, cy, cz],
          ],
        });

        const key = makeBucketKey(rnx, rny, rnz, rd);
        let arr = buckets.get(key);
        if (!arr) {
          arr = [];
          buckets.set(key, arr);
        }
        arr.push(idx);
      }
    }

    const distinctMaterials = new Set(tris.map((t) => t.mat));
    if (distinctMaterials.size < 2) continue;

    const seenPairs = new Set();
    const stride = tris.length + 1;

    for (let i = 0; i < tris.length; i += 1) {
      const A = tris[i];
      for (let dx = -1; dx <= 1; dx += 1) {
        for (let dy = -1; dy <= 1; dy += 1) {
          for (let dz = -1; dz <= 1; dz += 1) {
            for (let dd = -1; dd <= 1; dd += 1) {
              const arr = buckets.get(makeBucketKey(A.rnx + dx, A.rny + dy, A.rnz + dz, A.rd + dd));
              if (!arr) continue;
              for (let k = 0; k < arr.length; k += 1) {
                const j = arr[k];
                if (j <= i) continue;
                const B = tris[j];
                if (A.mat === B.mat) continue;
                if (A.maxX < B.minX - planeTolerance || B.maxX < A.minX - planeTolerance) continue;
                if (A.maxY < B.minY - planeTolerance || B.maxY < A.minY - planeTolerance) continue;
                if (A.maxZ < B.minZ - planeTolerance || B.maxZ < A.minZ - planeTolerance) continue;

                const dot = A.nx * B.nx + A.ny * B.ny + A.nz * B.nz;
                if (dot <= normalDotThreshold) continue;

                const planeDelta = Math.abs(
                  A.nx * (B.cx - A.cx) + A.ny * (B.cy - A.cy) + A.nz * (B.cz - A.cz),
                );
                if (planeDelta > planeTolerance) continue;

                const anx = Math.abs(A.nx);
                const any = Math.abs(A.ny);
                const anz = Math.abs(A.nz);
                const proj =
                  anx >= any && anx >= anz
                    ? (p) => [p[1], p[2]]
                    : any >= anx && any >= anz
                      ? (p) => [p[0], p[2]]
                      : (p) => [p[0], p[1]];
                const inter = clipPoly2D(ensureCCW2D(A.v.map(proj)), ensureCCW2D(B.v.map(proj)));
                if (inter.length < 3) continue;
                const overlapArea = polyArea2D(inter) / Math.max(anx, any, anz);
                if (overlapArea < minOverlapArea) continue;

                const pairKey = i * stride + j;
                if (seenPairs.has(pairKey)) continue;
                seenPairs.add(pairKey);
                coplanarDiffMaterialPairCount += 1;

                if (coplanarDiffMaterialFaces.length < maxSamples) {
                  coplanarDiffMaterialFaces.push({
                    mesh: mesh.name,
                    materials: [A.materialName, B.materialName],
                    overlapArea: Number(overlapArea.toFixed(4)),
                    planeDelta: Number(planeDelta.toFixed(5)),
                    normalDot: Number(dot.toFixed(5)),
                    centroid: [
                      Number(A.cx.toFixed(3)),
                      Number(A.cy.toFixed(3)),
                      Number(A.cz.toFixed(3)),
                    ],
                  });
                }
              }
            }
          }
        }
      }
    }
  }

  return {
    totalTriangles,
    nonFiniteTriangles,
    degenerateTriangles,
    coplanarDiffMaterialFaces,
    coplanarDiffMaterialPairCount,
  };
}

export function extractBatchedGroupMeshes(
  group,
  {
    label = 'batched-group',
    lod = 'near',
    includeHidden = lod === 'far',
    groupByChunk = false,
  } = {},
) {
  group.updateMatrixWorld(true);
  const byMaterial = new Map();
  const instMat = new THREE.Matrix4();
  const worldMat = new THREE.Matrix4();
  const va = new THREE.Vector3();
  const vb = new THREE.Vector3();
  const vc = new THREE.Vector3();

  group.traverse((obj) => {
    if (!obj.isBatchedMesh) return;
    if (!includeHidden && !obj.visible) return;
    const isFar = obj.name.endsWith('_far') || obj.name.endsWith(':far');
    if (lod === 'far' ? !isFar : isFar) return;

    const matId = obj.material?.uuid ?? 'unassigned';
    const matKey = groupByChunk ? `${obj.name || obj.uuid}::${matId}` : matId;
    let bucket = byMaterial.get(matKey);
    if (!bucket) {
      const baseMatName = obj.material?.name || `${label}-mat-${byMaterial.size}`;
      bucket = {
        materialIndex: byMaterial.size,
        materialName: groupByChunk && obj.name ? `${obj.name}:${baseMatName}` : baseMatName,
        positions: [],
        indices: [],
      };
      byMaterial.set(matKey, bucket);
    }

    const geo = obj.geometry;
    const pos = geo?.attributes?.position;
    if (!pos) return;
    const index = geo.index;

    for (let i = 0; i < obj.instanceCount; i += 1) {
      const geoId = obj.getGeometryIdAt(i);
      const range = obj.getGeometryRangeAt(geoId);
      if (!range) continue;
      obj.getMatrixAt(i, instMat);
      worldMat.multiplyMatrices(obj.matrixWorld, instMat);
      const start = range.start;
      const count = range.count;
      for (let k = 0; k < count; k += 3) {
        const i0 = index ? index.getX(start + k) : start + k;
        const i1 = index ? index.getX(start + k + 1) : start + k + 1;
        const i2 = index ? index.getX(start + k + 2) : start + k + 2;
        va.fromBufferAttribute(pos, i0).applyMatrix4(worldMat);
        vb.fromBufferAttribute(pos, i1).applyMatrix4(worldMat);
        vc.fromBufferAttribute(pos, i2).applyMatrix4(worldMat);
        const base = bucket.positions.length / 3;
        bucket.positions.push(va.x, va.y, va.z, vb.x, vb.y, vb.z, vc.x, vc.y, vc.z);
        bucket.indices.push(base, base + 1, base + 2);
      }
    }
  });

  const primitives = [];
  for (const bucket of byMaterial.values()) {
    primitives.push({
      primitiveIndex: primitives.length,
      materialIndex: bucket.materialIndex,
      materialName: bucket.materialName,
      positions: new Float32Array(bucket.positions),
      indices: new Uint32Array(bucket.indices),
    });
  }

  return [{ meshIndex: 0, name: label, primitives }];
}
