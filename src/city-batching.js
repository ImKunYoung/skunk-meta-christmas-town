import * as THREE from 'three';

const SPATIAL_BATCH_CELL_SIZE = 140;
const SPATIAL_BATCH_MAX_CELL_SPAN = 180;
const SPATIAL_BATCH_MIN_MATERIAL_TRIS = 12_000;
const SPATIAL_BATCH_MIN_CELL_TRIS = 3_500;
const SPATIAL_BATCH_MIN_COARSE_TRIS = 2_000;
const DEFAULT_OPTIMIZE_FRAME_BUDGET_MS = 12;
const nextPaint = () =>
  typeof globalThis.requestAnimationFrame === 'function'
    ? new Promise((resolve) => globalThis.requestAnimationFrame(resolve))
    : new Promise((resolve) => setTimeout(resolve, 0));

const IDENTITY_MATRIX = new THREE.Matrix4();

function geometryAttributeSignature(geometry) {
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

function collectStaticMeshes(node, out) {
  if (!node.visible) return;
  if (node.isMesh) {
    if (
      !node.isInstancedMesh &&
      !node.isBatchedMesh &&
      !node.isSkinnedMesh &&
      !node.morphTargetInfluences &&
      node.geometry &&
      node.material &&
      !Array.isArray(node.material)
    ) {
      out.push(node);
    }
  }
  const { children } = node;
  for (let i = 0; i < children.length; i++) {
    collectStaticMeshes(children[i], out);
  }
}

function geometryTriangleCount(geometry) {
  const index = geometry.getIndex();
  if (index) return index.count / 3;
  const pos = geometry.getAttribute('position');
  return pos ? pos.count / 3 : 0;
}

const BUCKET_YIELD_CHUNK_MASK = 255;

const OPEN_SHEET_CITY_MATERIALS = new Set([
  'Coco | petal0',
  'Coco | petal1',
  'Coco | petal2',
  'Coco | petal3',
  'Coco | petal4',
  'Coco | petal5',
  'Coco | al-cyan',
  'Coco | al-lime',
  'Coco | al-pink',
  'Coco | al-gold',
]);

function normalizeStaticCityMaterialSide(material) {
  if (
    !material.transparent &&
    !(material.alphaTest > 0) &&
    material.side === THREE.DoubleSide &&
    !OPEN_SHEET_CITY_MATERIALS.has(material.name) &&
    material.userData?.openSheet !== true
  ) {
    material.side = THREE.FrontSide;
  }
  return material.side;
}

function hasMaterialTextures(material) {
  return Boolean(
    material.map ||
      material.normalMap ||
      material.roughnessMap ||
      material.metalnessMap ||
      material.emissiveMap ||
      material.aoMap ||
      material.lightMap ||
      material.alphaMap ||
      material.bumpMap ||
      material.displacementMap ||
      material.envMap,
  );
}

function hasCustomMaterialShader(material) {
  return (
    material.onBeforeCompile !== THREE.Material.prototype.onBeforeCompile ||
    material.customProgramCacheKey !== THREE.Material.prototype.customProgramCacheKey
  );
}

function quantizePbrScalar(value) {
  return Math.round((Number.isFinite(value) ? value : 0) * 10_000);
}

const WHITE_COLOR = new THREE.Color(0xffffff);

function applyEmissiveVColorShader(material) {
  if (material.userData?.emissiveVColorShaderApplied) return material;
  material.customProgramCacheKey = () => 'city-batch-emissive-vcolor';
  material.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <emissivemap_fragment>',
      '#include <emissivemap_fragment>\n#if defined( USE_COLOR ) || defined( USE_COLOR_ALPHA )\n  totalEmissiveRadiance *= vColor.rgb * vColor.a;\n#endif',
    );
  };
  material.userData = { ...material.userData, emissiveVColorShaderApplied: true };
  return material;
}

function isOfflineVertexColorEmissiveMaterial(material) {
  if (!material.isMeshStandardMaterial || !material.vertexColors) return false;
  const emissive = material.emissive;
  const emissiveIntensity = material.emissiveIntensity ?? 1;
  if (
    !emissive ||
    (emissive.r === 0 && emissive.g === 0 && emissive.b === 0) ||
    !(emissiveIntensity > 0)
  ) {
    return false;
  }
  return (
    material.userData?.emissiveVColor === true ||
    (material.color?.r === 1 && material.color?.g === 1 && material.color?.b === 1)
  );
}

function classifyStaticMaterial(material, materialCache) {
  let info = materialCache.get(material.uuid);
  if (info !== undefined) return info;

  const side = normalizeStaticCityMaterialSide(material);
  const isOfflineEmissiveVColor = isOfflineVertexColorEmissiveMaterial(material);
  if (isOfflineEmissiveVColor) {
    applyEmissiveVColorShader(material);
  }

  const fallback = {
    mergeable: false,
    key: `uuid:${material.uuid}`,
    side,
    emissiveMode: isOfflineEmissiveVColor ? 'vcolor' : 'none',
    effectiveEmissiveIntensity: isOfflineEmissiveVColor ? (material.emissiveIntensity ?? 1) : 0,
  };

  const allowVertexColors = Boolean(
    material.vertexColors &&
      (material.userData?.offlineVertexColor === true || isOfflineEmissiveVColor),
  );
  const hasExternalCustomShader =
    hasCustomMaterialShader(material) && !material.userData?.emissiveVColorShaderApplied;

  if (
    !material.isMeshStandardMaterial ||
    material.isMeshPhysicalMaterial ||
    material.transparent ||
    material.opacity !== 1 ||
    material.alphaTest > 0 ||
    (material.vertexColors && !allowVertexColors) ||
    material.depthWrite !== true ||
    material.depthTest !== true ||
    material.blending !== THREE.NormalBlending ||
    material.toneMapped !== true ||
    hasMaterialTextures(material) ||
    hasExternalCustomShader
  ) {
    materialCache.set(material.uuid, fallback);
    return fallback;
  }

  const emissive = material.emissive;
  const emissiveIntensity = material.emissiveIntensity ?? 1;
  const hasEmissive =
    Boolean(emissive) &&
    (emissive.r !== 0 || emissive.g !== 0 || emissive.b !== 0) &&
    emissiveIntensity > 0;

  let emissiveMode = 'none';
  let effectiveEmissiveIntensity = 0;

  if (hasEmissive) {
    const color = material.color;
    const cc = color ? color.r * color.r + color.g * color.g + color.b * color.b : 0;
    if (cc <= 1e-12) {
      materialCache.set(material.uuid, fallback);
      return fallback;
    }
    const scale = (emissive.r * color.r + emissive.g * color.g + emissive.b * color.b) / cc;
    if (
      !(scale > 0) ||
      Math.abs(emissive.r - scale * color.r) > 1e-3 ||
      Math.abs(emissive.g - scale * color.g) > 1e-3 ||
      Math.abs(emissive.b - scale * color.b) > 1e-3
    ) {
      materialCache.set(material.uuid, fallback);
      return fallback;
    }
    emissiveMode = 'vcolor';
    effectiveEmissiveIntensity = scale * emissiveIntensity;
  }

  const key = [
    'pbr',
    `s:${side}`,
    `r:${quantizePbrScalar(material.roughness)}`,
    `m:${quantizePbrScalar(material.metalness)}`,
    `f:${material.flatShading ? 1 : 0}`,
    `v:${material.vertexColors ? 1 : 0}`,
    `t:${material.transparent ? 1 : 0}`,
    `a:${quantizePbrScalar(material.alphaTest)}`,
    `e:${emissiveMode}`,
    `i:${emissiveMode === 'vcolor' ? 'vcolor' : '0'}`,
  ].join('|');

  info = {
    mergeable: true,
    key,
    side,
    emissiveMode,
    effectiveEmissiveIntensity,
  };
  materialCache.set(material.uuid, info);
  return info;
}

function createMergedBatchMaterial(template, info) {
  const isEmissive = info.emissiveMode === 'vcolor';
  const sideTag = info.side === THREE.DoubleSide ? 'Double' : 'Front';
  const rTag = Math.round((template.roughness ?? 0) * 100);
  const material = new THREE.MeshStandardMaterial({
    name: `${isEmissive ? 'Merged_Emissive' : 'Merged_PBR'}_${sideTag}_r${rTag}`,
    color: 0xffffff,
    roughness: template.roughness,
    metalness: template.metalness,
    flatShading: template.flatShading,
    vertexColors: Boolean(template.vertexColors),
    side: info.side,
    transparent: false,
    alphaTest: 0,
    ...(isEmissive ? { emissive: 0xffffff, emissiveIntensity: 1 } : {}),
  });
  if (isEmissive) {
    applyEmissiveVColorShader(material);
  }
  return material;
}

function unionInstanceBoundingBox(targetBox, geometry, matrix, scratchBox) {
  if (!geometry.boundingBox) geometry.computeBoundingBox();
  const geoBox = geometry.boundingBox;
  if (!geoBox || geoBox.isEmpty()) return;
  scratchBox.copy(geoBox).applyMatrix4(matrix);
  targetBox.union(scratchBox);
}

function createInstancingBucketContext(
  root,
  {
    cellSize = SPATIAL_BATCH_CELL_SIZE,
    maxCellSpan = SPATIAL_BATCH_MAX_CELL_SPAN,
    minMaterialTriangles = SPATIAL_BATCH_MIN_MATERIAL_TRIS,
    minCellTriangles = SPATIAL_BATCH_MIN_CELL_TRIS,
    minCoarseTriangles = SPATIAL_BATCH_MIN_COARSE_TRIS,
  } = {},
) {
  const meshes = [];
  collectStaticMeshes(root, meshes);
  if (meshes.length === 0) return null;

  return {
    meshes,
    cellSize,
    maxCellSpan,
    minMaterialTriangles,
    minCellTriangles,
    minCoarseTriangles,
    meshBox: new THREE.Box3(),
    signatureCache: new Map(),
    materialCache: new Map(),
    materialGroups: new Map(),
  };
}

function bucketStaticMesh(mesh, ctx) {
  const { cellSize, maxCellSpan, meshBox, signatureCache, materialCache, materialGroups } = ctx;
  const geo = mesh.geometry;
  let sig = signatureCache.get(geo.uuid);
  if (sig === undefined) {
    sig = geometryAttributeSignature(geo);
    signatureCache.set(geo.uuid, sig);
  }
  if (!sig) return;
  if (!geo.boundingBox) geo.computeBoundingBox();

  const matInfo = classifyStaticMaterial(mesh.material, materialCache);
  const tris = geometryTriangleCount(geo);
  const matKey = `${matInfo.key}|${sig}`;
  let group = materialGroups.get(matKey);
  if (!group) {
    group = {
      materialInfo: matInfo,
      sourceMaterials: new Set(),
      totalTris: 0,
      allMeshes: [],
      bounds: new THREE.Box3().makeEmpty(),
      cells: new Map(),
      oversized: { meshes: [], bounds: new THREE.Box3().makeEmpty() },
    };
    materialGroups.set(matKey, group);
  }
  group.sourceMaterials.add(mesh.material);
  group.totalTris += tris;
  group.allMeshes.push(mesh);

  if (cellSize > 0 && geo.boundingBox && !geo.boundingBox.isEmpty()) {
    meshBox.copy(geo.boundingBox).applyMatrix4(mesh.matrixWorld);
    group.bounds.union(meshBox);
    const spanX = meshBox.max.x - meshBox.min.x;
    const spanZ = meshBox.max.z - meshBox.min.z;
    if (maxCellSpan > 0 && (spanX > maxCellSpan || spanZ > maxCellSpan)) {
      group.oversized.bounds.union(meshBox);
      group.oversized.meshes.push(mesh);
    } else {
      const cx = (meshBox.min.x + meshBox.max.x) * 0.5;
      const cz = (meshBox.min.z + meshBox.max.z) * 0.5;
      const gx = Math.floor(cx / cellSize);
      const gz = Math.floor(cz / cellSize);
      const cellKey = `${gx},${gz}`;
      let cell = group.cells.get(cellKey);
      if (!cell) {
        cell = { gx, gz, tris: 0, meshes: [], bounds: new THREE.Box3().makeEmpty() };
        group.cells.set(cellKey, cell);
      }
      cell.bounds.union(meshBox);
      cell.tris += tris;
      cell.meshes.push(mesh);
    }
  } else {
    let cell = group.cells.get('all');
    if (!cell) {
      cell = { gx: 0, gz: 0, tris: 0, meshes: [], fallback: true };
      group.cells.set('all', cell);
    }
    cell.tris += tris;
    cell.meshes.push(mesh);
  }
}

function finalizeInstancingBuckets(root, ctx) {
  const {
    cellSize,
    minMaterialTriangles,
    minCellTriangles,
    minCoarseTriangles,
    materialCache,
    materialGroups,
  } = ctx;
  const buckets = [];
  for (const group of materialGroups.values()) {
    const isMerged = group.materialInfo.mergeable && group.sourceMaterials.size > 1;
    const mergedMaterial = isMerged
      ? createMergedBatchMaterial(group.allMeshes[0].material, group.materialInfo)
      : null;
    const isEmissiveMerged = isMerged && group.materialInfo.emissiveMode === 'vcolor';

    if (
      cellSize <= 0 ||
      group.totalTris < minMaterialTriangles ||
      (group.cells.size <= 1 && group.oversized.meshes.length === 0)
    ) {
      buckets.push({
        cellTag: null,
        list: group.allMeshes,
        bounds: cellSize > 0 && !group.bounds.isEmpty() ? group.bounds : null,
        mergedMaterial,
        isEmissiveMerged,
      });
      continue;
    }

    const coarseCells = new Map();
    const fallbackList = [];
    for (const cell of group.cells.values()) {
      if (!cell.fallback && cell.tris >= minCellTriangles) {
        buckets.push({
          cellTag: `${cell.gx}_${cell.gz}`,
          list: cell.meshes,
          bounds: cell.bounds.isEmpty() ? null : cell.bounds,
          mergedMaterial,
          isEmissiveMerged,
        });
      } else if (cell.fallback) {
        for (let i = 0; i < cell.meshes.length; i++) fallbackList.push(cell.meshes[i]);
      } else {
        const cgx = Math.floor(cell.gx / 2);
        const cgz = Math.floor(cell.gz / 2);
        const coarseKey = `${cgx}_${cgz}`;
        let coarse = coarseCells.get(coarseKey);
        if (!coarse) {
          coarse = { cgx, cgz, tris: 0, meshes: [], bounds: new THREE.Box3().makeEmpty() };
          coarseCells.set(coarseKey, coarse);
        }
        coarse.bounds.union(cell.bounds);
        coarse.tris += cell.tris;
        for (let i = 0; i < cell.meshes.length; i++) coarse.meshes.push(cell.meshes[i]);
      }
    }

    const superCells = new Map();
    for (const coarse of coarseCells.values()) {
      if (coarse.tris >= minCoarseTriangles) {
        buckets.push({
          cellTag: `c_${coarse.cgx}_${coarse.cgz}`,
          list: coarse.meshes,
          bounds: coarse.bounds.isEmpty() ? null : coarse.bounds,
          mergedMaterial,
          isEmissiveMerged,
        });
      } else {
        const superKey = `s_${Math.floor(coarse.cgx / 2)}_${Math.floor(coarse.cgz / 2)}`;
        let superCell = superCells.get(superKey);
        if (!superCell) {
          superCell = { meshes: [], bounds: new THREE.Box3().makeEmpty() };
          superCells.set(superKey, superCell);
        }
        superCell.bounds.union(coarse.bounds);
        for (let i = 0; i < coarse.meshes.length; i++) superCell.meshes.push(coarse.meshes[i]);
      }
    }
    for (const [superTag, superCell] of superCells) {
      buckets.push({
        cellTag: superTag,
        list: superCell.meshes,
        bounds: superCell.bounds.isEmpty() ? null : superCell.bounds,
        mergedMaterial,
        isEmissiveMerged,
      });
    }
    if (group.oversized.meshes.length > 0) {
      buckets.push({
        cellTag: 'oversized',
        list: group.oversized.meshes,
        bounds: group.oversized.bounds.isEmpty() ? null : group.oversized.bounds,
        mergedMaterial,
        isEmissiveMerged,
      });
    }
    if (fallbackList.length > 0) {
      buckets.push({
        cellTag: 'fallback',
        list: fallbackList,
        bounds: null,
        mergedMaterial,
        isEmissiveMerged,
      });
    }
  }

  const rootIsIdentity = root.matrixWorld.equals(IDENTITY_MATRIX);
  const invRootMatrix = rootIsIdentity ? null : root.matrixWorld.clone().invert();
  const tempMatrix = invRootMatrix ? new THREE.Matrix4() : null;
  const tempBox = new THREE.Box3();
  const tempColor4 = new THREE.Vector4();
  const replaced = [];

  return {
    buckets,
    cellSize,
    rootIsIdentity,
    invRootMatrix,
    tempMatrix,
    tempBox,
    tempColor4,
    materialCache,
    replaced,
  };
}

function buildMaterialBatch(bucket, root, state) {
  const {
    cellSize,
    rootIsIdentity,
    invRootMatrix,
    tempMatrix,
    tempBox,
    tempColor4,
    materialCache,
    replaced,
  } = state;
  const { cellTag, list, bounds, mergedMaterial, isEmissiveMerged } = bucket;
  const material = mergedMaterial ?? list[0].material;
  const uniqueGeos = new Map();
  let maxVertexCount = 0;
  let maxIndexCount = 0;

  for (let i = 0; i < list.length; i++) {
    const geo = list[i].geometry;
    if (!uniqueGeos.has(geo.uuid)) {
      uniqueGeos.set(geo.uuid, geo);
      maxVertexCount += geo.getAttribute('position').count;
      const index = geo.getIndex();
      if (index) maxIndexCount += index.count;
    }
  }

  const batch = new THREE.BatchedMesh(list.length, maxVertexCount, maxIndexCount, material);
  const baseName = material.name ? `Coco_Batch_${material.name}` : 'Coco_Batch';
  batch.name = cellTag ? `${baseName}_${cellTag}` : baseName;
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
      // Incompatible geometry stays attached as a standard fallback mesh.
    }
  }

  const canReuseBucketBounds =
    rootIsIdentity && cellSize > 0 && allGeometriesAdded && bounds !== null && !bounds.isEmpty();
  const batchBoundingBox = canReuseBucketBounds ? null : new THREE.Box3().makeEmpty();
  let addedInstances = 0;
  for (let i = 0; i < list.length; i++) {
    const mesh = list[i];
    const geoId = geoIds.get(mesh.geometry.uuid);
    if (geoId === undefined) continue;
    const instanceId = batch.addInstance(geoId);
    const instanceMatrix = rootIsIdentity
      ? mesh.matrixWorld
      : tempMatrix.multiplyMatrices(invRootMatrix, mesh.matrixWorld);
    batch.setMatrixAt(instanceId, instanceMatrix);
    if (mergedMaterial) {
      const srcMat = mesh.material;
      if (isEmissiveMerged) {
        const info = materialCache.get(srcMat.uuid);
        if (srcMat.vertexColors) {
          tempColor4.set(1, 1, 1, info.effectiveEmissiveIntensity);
        } else {
          tempColor4.set(
            srcMat.color.r,
            srcMat.color.g,
            srcMat.color.b,
            info.effectiveEmissiveIntensity,
          );
        }
        batch.setColorAt(instanceId, tempColor4);
      } else if (srcMat.vertexColors) {
        batch.setColorAt(instanceId, WHITE_COLOR);
      } else {
        batch.setColorAt(instanceId, srcMat.color);
      }
    }
    if (!canReuseBucketBounds) {
      unionInstanceBoundingBox(batchBoundingBox, mesh.geometry, instanceMatrix, tempBox);
    }
    replaced.push(mesh);
    addedInstances++;
  }

  if (addedInstances > 0) {
    const batchBoundingSphere = new THREE.Sphere();
    const finalBounds = canReuseBucketBounds ? bounds : batchBoundingBox;
    if (finalBounds.isEmpty()) {
      batchBoundingSphere.set(new THREE.Vector3(), 0);
    } else {
      finalBounds.getBoundingSphere(batchBoundingSphere);
    }
    batch.boundingSphere = batchBoundingSphere;
    root.add(batch);
  } else {
    batch.dispose();
  }
}

function detachReplacedMesh(mesh, root) {
  let node = mesh;
  const parent = node.parent;
  if (parent) parent.remove(node);
  node = parent;
  while (
    node &&
    node !== root &&
    node.children.length === 0 &&
    !node.isMesh &&
    !node.isLight &&
    !node.isCamera
  ) {
    const next = node.parent;
    if (next) next.remove(node);
    node = next;
  }
}

/**
 * Groups static GLTF meshes by 2D XZ spatial cell, material, and compatible
 * vertex-attribute layout into THREE.BatchedMesh batches with tight box-derived
 * bounding spheres for zero-CPU-cost batch-level frustum culling, detaches
 * replaced meshes, and prunes empty ancestor container nodes from the static
 * city scene graph. Yields between slices whenever elapsed work reaches
 * `frameBudgetMs` and reports bucket completion.
 */
export async function optimizeInstancingAsync(
  root,
  {
    frameBudgetMs = DEFAULT_OPTIMIZE_FRAME_BUDGET_MS,
    onProgress = null,
    yieldFrame = nextPaint,
    ...spatialOptions
  } = {},
) {
  const budget =
    Number.isFinite(frameBudgetMs) && frameBudgetMs >= 0
      ? frameBudgetMs
      : DEFAULT_OPTIMIZE_FRAME_BUDGET_MS;
  const now = () => globalThis.performance?.now?.() ?? Date.now();

  let sliceStart = now();
  root.updateMatrixWorld(true);
  if (now() - sliceStart >= budget) {
    await yieldFrame();
    sliceStart = now();
  }

  const bucketCtx = createInstancingBucketContext(root, spatialOptions);
  if (!bucketCtx) return;

  const { meshes } = bucketCtx;
  for (let i = 0; i < meshes.length; i++) {
    bucketStaticMesh(meshes[i], bucketCtx);
    if (
      (i & BUCKET_YIELD_CHUNK_MASK) === BUCKET_YIELD_CHUNK_MASK &&
      i + 1 < meshes.length &&
      now() - sliceStart >= budget
    ) {
      await yieldFrame();
      sliceStart = now();
    }
  }

  const state = finalizeInstancingBuckets(root, bucketCtx);

  const totalBuckets = state.buckets.length;
  if (totalBuckets > 0 && now() - sliceStart >= budget) {
    await yieldFrame();
    sliceStart = now();
  }

  for (let i = 0; i < totalBuckets; i++) {
    buildMaterialBatch(state.buckets[i], root, state);
    const completed = i + 1;
    if (completed < totalBuckets && now() - sliceStart >= budget) {
      onProgress?.({ completed, total: totalBuckets, ratio: completed / totalBuckets });
      await yieldFrame();
      sliceStart = now();
    }
  }

  onProgress?.({ completed: totalBuckets, total: totalBuckets, ratio: 1 });
  if (now() - sliceStart >= budget) {
    await yieldFrame();
    sliceStart = now();
  }

  const { replaced } = state;
  for (let i = 0; i < replaced.length; i++) {
    detachReplacedMesh(replaced[i], root);
    if ((i & 511) === 511 && i + 1 < replaced.length && now() - sliceStart >= budget) {
      await yieldFrame();
      sliceStart = now();
    }
  }
}
