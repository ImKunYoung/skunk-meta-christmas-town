import * as THREE from 'three';

export function parseHexColor(value, fallback) {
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

export function createResourcePool(createValue) {
  const pool = new Map();
  return {
    get(key, arg) {
      let value = pool.get(key);
      if (!value) {
        value = createValue(arg, key);
        pool.set(key, value);
      }
      return value;
    },
    size() {
      return pool.size;
    },
    dispose() {
      for (const value of pool.values()) {
        value.dispose();
      }
      pool.clear();
    },
  };
}

export function geometryTriangleCount(geometry) {
  if (!geometry) return 0;
  const index = geometry.getIndex();
  if (index) return index.count / 3;
  const pos = geometry.getAttribute('position');
  return pos ? pos.count / 3 : 0;
}

export function createInstanceCollector(boxGeo = null, { defaultOrder = 'XYZ' } = {}) {
  const helper = new THREE.Object3D();
  const instances = [];

  const push = (
    geometry,
    material,
    position,
    { rotation = [0, 0, 0], scale = [1, 1, 1], color, order = defaultOrder } = {},
  ) => {
    helper.position.set(position[0], position[1], position[2]);
    helper.rotation.order = order;
    helper.rotation.set(rotation[0], rotation[1], rotation[2]);
    helper.scale.set(scale[0], scale[1], scale[2]);
    helper.updateMatrix();
    const inst = { geometry, material, matrix: helper.matrix.clone() };
    if (color !== undefined && color !== null) inst.color = color;
    instances.push(inst);
  };

  const pushBox = (position, scale, material, options) => {
    push(boxGeo, material, position, { ...options, scale });
  };

  return { instances, push, pushBox };
}

export function applyBatchedEmissiveColorShader(
  material,
  {
    cacheKey = 'overlay-batched-emissive-vcolor',
    userDataFlag = 'overlayBatchedEmissiveApplied',
  } = {},
) {
  if (material.userData?.[userDataFlag]) return material;
  const prevBeforeCompile = material.onBeforeCompile;
  const prevCacheKey = material.customProgramCacheKey;
  material.customProgramCacheKey = () => {
    const base =
      prevCacheKey && prevCacheKey !== THREE.Material.prototype.customProgramCacheKey
        ? prevCacheKey.call(material)
        : '';
    return base ? `${base}|${cacheKey}` : cacheKey;
  };
  material.onBeforeCompile = (shader, renderer) => {
    if (prevBeforeCompile && prevBeforeCompile !== THREE.Material.prototype.onBeforeCompile) {
      prevBeforeCompile.call(material, shader, renderer);
    }
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <emissivemap_fragment>',
      '#include <emissivemap_fragment>\n#if defined( USE_BATCHING_COLOR ) || defined( USE_COLOR ) || defined( USE_COLOR_ALPHA ) || defined( USE_INSTANCING_COLOR )\n  totalEmissiveRadiance *= vColor.rgb;\n#endif',
    );
  };
  material.userData = { ...material.userData, [userDataFlag]: true };
  return material;
}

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
