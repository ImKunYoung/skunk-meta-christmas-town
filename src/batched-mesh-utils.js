import * as THREE from 'three';

export function geometryAttributeSignature(geometry) {
  const pos = geometry.getAttribute('position');
  if (!pos || pos.count === 0) return null;
  const names = Object.keys(geometry.attributes).sort();
  const parts = new Array(names.length);
  for (let i = 0; i < names.length; i++) {
    const name = names[i];
    const attr = geometry.getAttribute(name);
    const ctor = attr.array?.constructor?.name ?? 'unknown';
    parts[i] = `${name}:${attr.itemSize}:${attr.normalized ? 1 : 0}:${ctor}`;
  }
  return `${geometry.getIndex() !== null ? 'idx' : 'nonidx'}|${parts.join(',')}`;
}

export function unionInstanceBoundingBox(targetBox, geometry, matrix, scratchBox) {
  if (!geometry.boundingBox) geometry.computeBoundingBox();
  const geoBox = geometry.boundingBox;
  if (!geoBox || geoBox.isEmpty()) return;
  scratchBox.copy(geoBox).applyMatrix4(matrix);
  targetBox.union(scratchBox);
}

/**
 * Assembles a static THREE.BatchedMesh from indexed instance accessors,
 * configures batch-level frustum culling flags, registers unique geometries
 * safely, populates instance matrices/colors/bounds, computes a tight
 * boundingSphere (and optional boundingBox), and disposes empty batches.
 */
export function buildStaticBatchedMesh({
  count,
  material,
  getGeometry,
  getMatrix,
  getColor = null,
  onInstance = null,
  name = null,
  matrixAutoUpdate,
  precomputedBounds = null,
  assignBoundingBox = false,
  scratchBox = null,
}) {
  if (count <= 0) return null;

  const uniqueGeos = new Map();
  let maxVertexCount = 0;
  let maxIndexCount = 0;
  for (let i = 0; i < count; i++) {
    const geo = getGeometry(i);
    if (!uniqueGeos.has(geo.uuid)) {
      uniqueGeos.set(geo.uuid, geo);
      maxVertexCount += geo.getAttribute('position').count;
      const index = geo.getIndex();
      if (index) maxIndexCount += index.count;
    }
  }

  const batch = new THREE.BatchedMesh(count, maxVertexCount, maxIndexCount, material);
  if (name) batch.name = name;
  if (matrixAutoUpdate !== undefined) batch.matrixAutoUpdate = matrixAutoUpdate;
  batch.frustumCulled = true;
  batch.perObjectFrustumCulled = false;
  batch.sortObjects = Boolean(material.transparent);

  const geoIds = new Map();
  let allGeometriesAdded = true;
  for (const [uuid, geo] of uniqueGeos) {
    try {
      geoIds.set(uuid, batch.addGeometry(geo));
    } catch {
      allGeometriesAdded = false;
      // Incompatible geometry is skipped rather than throwing.
    }
  }

  const canReuseBounds =
    allGeometriesAdded && precomputedBounds !== null && !precomputedBounds.isEmpty();
  const batchBoundingBox = canReuseBounds ? null : new THREE.Box3().makeEmpty();
  const tempBox = canReuseBounds ? null : (scratchBox ?? new THREE.Box3());
  let addedInstances = 0;

  for (let i = 0; i < count; i++) {
    const geo = getGeometry(i);
    const geoId = geoIds.get(geo.uuid);
    if (geoId === undefined) continue;
    const instanceId = batch.addInstance(geoId);
    const matrix = getMatrix(i);
    batch.setMatrixAt(instanceId, matrix);
    if (getColor) {
      const color = getColor(i);
      if (color !== null && color !== undefined) {
        batch.setColorAt(instanceId, color);
      }
    }
    if (!canReuseBounds) {
      unionInstanceBoundingBox(batchBoundingBox, geo, matrix, tempBox);
    }
    if (onInstance) onInstance(i, instanceId);
    addedInstances += 1;
  }

  if (addedInstances === 0) {
    batch.dispose();
    return null;
  }

  const finalBounds = canReuseBounds ? precomputedBounds : batchBoundingBox;
  const batchBoundingSphere = new THREE.Sphere();
  if (finalBounds.isEmpty()) {
    batchBoundingSphere.set(new THREE.Vector3(), 0);
  } else {
    finalBounds.getBoundingSphere(batchBoundingSphere);
  }
  if (assignBoundingBox) {
    batch.boundingBox = canReuseBounds ? precomputedBounds.clone() : batchBoundingBox;
  }
  batch.boundingSphere = batchBoundingSphere;
  return batch;
}
