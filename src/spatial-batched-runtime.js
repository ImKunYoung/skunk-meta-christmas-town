import * as THREE from 'three';
import { applyAtmosphericFogShader } from './atmospheric-fog-shader.js';
import {
  applyBatchedEmissiveColorShader,
  buildStaticBatchedMesh,
  createResourcePool,
  geometryAttributeSignature,
  geometryTriangleCount,
} from './batched-mesh-utils.js';
import { applyFresnelRimShader, FRESNEL_RIM_PRESETS } from './fresnel-rim.js';

const DEFAULT_MAX_MERGED_SPHERE_RADIUS = 120;
const DEFAULT_MOUNT_FRAME_BUDGET_MS = 8;
const nextPaint = () =>
  typeof globalThis.requestAnimationFrame === 'function'
    ? new Promise((resolve) => globalThis.requestAnimationFrame(resolve))
    : new Promise((resolve) => setTimeout(resolve, 0));

/**
 * Creates a spatial-chunked THREE.BatchedMesh runtime with distance-based LOD
 * hysteresis culling, dirty-chunk rebuilding, and full GPU resource disposal.
 */
export function createSpatialBatchedRuntime({
  scene,
  defs = [],
  registry,
  options = {},
  defaults,
  groupName,
  chunkNamePrefix,
  chunkTierSeparator = '_',
  defaultIdPrefix,
  statsEntryKey,
  emissiveMaterialKeys = null,
  emissiveShader = null,
  fresnelRimPreset = FRESNEL_RIM_PRESETS.architecture,
  sparseCellMergePolicy = 'overflow-coarsen',
  maxMergedSphereRadius = DEFAULT_MAX_MERGED_SPHERE_RADIUS,
  resolveLodDistances,
  lodMoveThresholdSq = 0,
  trackTriangles = false,
  castShadow = false,
  receiveShadow = false,
  onCreateMaterial = null,
  beforeMount = null,
  getBuilderContext = null,
  onDispose = null,
}) {
  const cellSize =
    Number.isFinite(options?.cellSize) && options.cellSize > 0
      ? options.cellSize
      : defaults.cellSize;
  const maxChunks =
    Number.isFinite(options?.maxChunks) && options.maxChunks > 0
      ? Math.trunc(options.maxChunks)
      : defaults.maxChunks;
  const minCellInstances =
    Number.isFinite(options?.minCellInstances) && options.minCellInstances > 0
      ? Math.trunc(options.minCellInstances)
      : defaults.minCellInstances;
  const lodHysteresis =
    Number.isFinite(options?.lodHysteresis) && options.lodHysteresis >= 0
      ? options.lodHysteresis
      : defaults.lodHysteresis;
  const halfHysteresis = lodHysteresis * 0.5;

  const geometries = createResourcePool((factory) => factory());
  const materials = createResourcePool((optionsArg, key) => {
    const material = new THREE.MeshStandardMaterial(optionsArg);
    if (emissiveMaterialKeys?.has(key)) {
      applyBatchedEmissiveColorShader(material, emissiveShader ?? undefined);
    }
    if (onCreateMaterial) {
      onCreateMaterial(material, key);
    }
    applyAtmosphericFogShader(material);
    if (fresnelRimPreset) {
      applyFresnelRimShader(material, fresnelRimPreset);
    }
    return material;
  });

  const group = new THREE.Group();
  group.name = groupName;
  group.matrixAutoUpdate = false;

  const builtIds = new Set();
  const entries = [];
  const rawCells = new Map();
  const builtBuckets = new Map();
  const spatialCells = [];
  const directMeshes = [];

  let drawCalls = 0;
  let totalInstances = 0;
  let totalTriangles = 0;
  let visibleTriangles = 0;
  let totalChunks = 0;
  let nearChunks = 0;
  let farChunks = 0;
  let culledChunks = 0;

  let lastLodCamX = Number.NaN;
  let lastLodCamZ = Number.NaN;
  let lastLodDist = Number.NaN;
  let lastNearCullDist = Number.NaN;
  let lastFarCullDist = Number.NaN;
  let disposedRuntime = false;

  const tempColor = new THREE.Color();
  const tempBox = new THREE.Box3();
  const tempSphere = new THREE.Sphere();

  function addInstanceToRawCells(inst, tier) {
    if (!inst?.geometry || !inst?.material || !inst?.matrix) return -1;
    const attrSig = geometryAttributeSignature(inst.geometry);
    if (!attrSig) return -1;

    if (!inst.geometry.boundingBox) inst.geometry.computeBoundingBox();
    const geoBox = inst.geometry.boundingBox;
    let cx;
    let cz;
    let hasBounds = false;
    if (geoBox && !geoBox.isEmpty()) {
      tempBox.copy(geoBox).applyMatrix4(inst.matrix);
      cx = (tempBox.min.x + tempBox.max.x) * 0.5;
      cz = (tempBox.min.z + tempBox.max.z) * 0.5;
      hasBounds = true;
    } else {
      cx = inst.matrix.elements[12];
      cz = inst.matrix.elements[14];
    }

    const gx = Math.floor(cx / cellSize);
    const gz = Math.floor(cz / cellSize);
    const cellKey = `${gx},${gz}`;
    let rawCell = rawCells.get(cellKey);
    if (!rawCell) {
      rawCell = {
        gx,
        gz,
        totalInstances: 0,
        nearInstances: 0,
        buckets: new Map(),
      };
      rawCells.set(cellKey, rawCell);
    }

    const subKey = `${tier}|${inst.material.uuid}|${attrSig}`;
    let rawBucket = rawCell.buckets.get(subKey);
    if (!rawBucket) {
      rawBucket = {
        tier,
        material: inst.material,
        attrSig,
        geometries: [],
        matrices: [],
        colors: [],
        hasColor: false,
        triangles: 0,
        bounds: new THREE.Box3().makeEmpty(),
        revision: 0,
      };
      rawCell.buckets.set(subKey, rawBucket);
    }

    const tris = trackTriangles ? geometryTriangleCount(inst.geometry) : 1;
    rawBucket.geometries.push(inst.geometry);
    rawBucket.matrices.push(inst.matrix.clone());
    if (trackTriangles) {
      rawBucket.triangles += tris;
    }
    if (inst.color !== undefined && inst.color !== null) {
      rawBucket.hasColor = true;
      rawBucket.colors.push(inst.color instanceof THREE.Color ? inst.color.clone() : inst.color);
    } else {
      rawBucket.colors.push(null);
    }
    if (hasBounds) {
      rawBucket.bounds.union(tempBox);
    }
    rawBucket.revision += 1;
    rawCell.totalInstances += 1;
    if (tier === 'near') rawCell.nearInstances += 1;
    return tris;
  }

  function computeSpatialCellKeys() {
    const cellKeyMap = new Map();
    const formatCoordKey = (c) =>
      c.level === 0 ? `${c.kx},${c.kz}` : `c${c.level}_${c.kx}_${c.kz}`;

    const coords = new Map();
    const countMergedBuckets = () => {
      const seen = new Set();
      for (const [key, rawCell] of rawCells) {
        const sKey = formatCoordKey(coords.get(key));
        for (const subKey of rawCell.buckets.keys()) {
          seen.add(`${sKey}|${subKey}`);
        }
      }
      return seen.size;
    };

    const countUniqueSpatialKeys = () => {
      const seen = new Set();
      for (const c of coords.values()) {
        seen.add(formatCoordKey(c));
      }
      return seen.size;
    };

    const stepCoarsen = (c, minKx, minKz) => {
      if (c.level === 0) {
        c.kx = Math.floor((c.kx - minKx) / 2);
        c.kz = Math.floor((c.kz - minKz) / 2);
      } else {
        c.kx = Math.floor(c.kx / 2);
        c.kz = Math.floor(c.kz / 2);
      }
      c.level += 1;
    };

    const coarsenToBudget = (sparseKeysToPreCoarsen = null) => {
      let mergedCount = countMergedBuckets();
      if (mergedCount <= maxChunks) return;

      let minKx = Number.POSITIVE_INFINITY;
      let minKz = Number.POSITIVE_INFINITY;
      for (const c of coords.values()) {
        if (c.kx < minKx) minKx = c.kx;
        if (c.kz < minKz) minKz = c.kz;
      }

      if (sparseKeysToPreCoarsen && sparseKeysToPreCoarsen.length > 0) {
        for (const sparseKey of sparseKeysToPreCoarsen) {
          const c = coords.get(sparseKey);
          if (c && c.level === 0) {
            stepCoarsen(c, minKx, minKz);
          }
        }
        mergedCount = countMergedBuckets();
      }

      while (mergedCount > maxChunks) {
        if (countUniqueSpatialKeys() <= 1) break;

        let minLevel = Number.POSITIVE_INFINITY;
        for (const c of coords.values()) {
          if (c.level < minLevel) minLevel = c.level;
        }

        for (const c of coords.values()) {
          if (c.level === minLevel) {
            stepCoarsen(c, minKx, minKz);
          }
        }
        mergedCount = countMergedBuckets();
      }
    };

    if (sparseCellMergePolicy === 'adjacent-radius') {
      const cellBounds = new Map();
      const populatedKeys = [];
      const sparseKeys = [];

      for (const [key, rawCell] of rawCells) {
        const bounds = new THREE.Box3().makeEmpty();
        for (const rb of rawCell.buckets.values()) {
          if (!rb.bounds.isEmpty()) bounds.union(rb.bounds);
        }
        cellBounds.set(key, bounds);
        const effectiveInstances =
          rawCell.nearInstances > 0 ? rawCell.nearInstances : rawCell.totalInstances;
        if (effectiveInstances < minCellInstances) {
          sparseKeys.push(key);
        } else {
          populatedKeys.push(key);
        }
      }

      const mergedBoundsByPopulated = new Map();
      for (const key of populatedKeys) {
        const rawCell = rawCells.get(key);
        coords.set(key, { kx: rawCell.gx, kz: rawCell.gz, level: 0 });
        mergedBoundsByPopulated.set(key, cellBounds.get(key).clone());
      }

      // Merge sparse outlier cells into the best 8-connected adjacent populated cell
      // even when rawBucketCount <= maxChunks, keeping merged spheres compact.
      for (const sparseKey of sparseKeys) {
        const sparseCell = rawCells.get(sparseKey);
        const sparseBounds = cellBounds.get(sparseKey);
        const sCx = sparseBounds.isEmpty()
          ? (sparseCell.gx + 0.5) * cellSize
          : (sparseBounds.min.x + sparseBounds.max.x) * 0.5;
        const sCz = sparseBounds.isEmpty()
          ? (sparseCell.gz + 0.5) * cellSize
          : (sparseBounds.min.z + sparseBounds.max.z) * 0.5;

        let bestPopKey = null;
        let bestRadius = Number.POSITIVE_INFINITY;
        let bestDistSq = Number.POSITIVE_INFINITY;

        for (const popKey of populatedKeys) {
          const popCell = rawCells.get(popKey);
          if (
            Math.abs(popCell.gx - sparseCell.gx) > 1 ||
            Math.abs(popCell.gz - sparseCell.gz) > 1
          ) {
            continue;
          }
          const popBounds = mergedBoundsByPopulated.get(popKey);
          tempBox.copy(popBounds);
          if (!sparseBounds.isEmpty()) tempBox.union(sparseBounds);
          const radius = tempBox.isEmpty() ? 0 : tempBox.getBoundingSphere(tempSphere).radius;
          if (radius >= maxMergedSphereRadius) continue;

          const pCx = popBounds.isEmpty()
            ? (popCell.gx + 0.5) * cellSize
            : (popBounds.min.x + popBounds.max.x) * 0.5;
          const pCz = popBounds.isEmpty()
            ? (popCell.gz + 0.5) * cellSize
            : (popBounds.min.z + popBounds.max.z) * 0.5;
          const distSq = (pCx - sCx) * (pCx - sCx) + (pCz - sCz) * (pCz - sCz);

          if (
            radius < bestRadius - 1e-3 ||
            (Math.abs(radius - bestRadius) <= 1e-3 && distSq < bestDistSq)
          ) {
            bestRadius = radius;
            bestDistSq = distSq;
            bestPopKey = popKey;
          }
        }

        if (bestPopKey) {
          const targetCell = rawCells.get(bestPopKey);
          coords.set(sparseKey, { kx: targetCell.gx, kz: targetCell.gz, level: 0 });
          if (!sparseBounds.isEmpty()) {
            mergedBoundsByPopulated.get(bestPopKey).union(sparseBounds);
          }
        } else {
          coords.set(sparseKey, { kx: sparseCell.gx, kz: sparseCell.gz, level: 0 });
        }
      }

      coarsenToBudget(sparseKeys);
    } else {
      let rawBucketCount = 0;
      for (const rawCell of rawCells.values()) {
        rawBucketCount += rawCell.buckets.size;
      }

      if (rawBucketCount <= maxChunks) {
        for (const [key, rawCell] of rawCells) {
          cellKeyMap.set(key, `${rawCell.gx},${rawCell.gz}`);
        }
        return cellKeyMap;
      }

      const sparseKeys = [];
      for (const [key, rawCell] of rawCells) {
        coords.set(key, { kx: rawCell.gx, kz: rawCell.gz, level: 0 });
        if (rawCell.totalInstances < minCellInstances) {
          sparseKeys.push(key);
        }
      }

      coarsenToBudget(sparseKeys);
    }

    for (const [key, c] of coords) {
      cellKeyMap.set(key, formatCoordKey(c));
    }
    return cellKeyMap;
  }

  function buildChunkMesh(spatialKey, tier, material, sourceBuckets) {
    let totalCount = 0;
    let hasColor = false;
    let chunkTriangles = 0;
    const combinedBounds = new THREE.Box3().makeEmpty();
    for (let i = 0; i < sourceBuckets.length; i++) {
      const rb = sourceBuckets[i];
      totalCount += rb.matrices.length;
      if (trackTriangles) chunkTriangles += rb.triangles;
      if (rb.hasColor) hasColor = true;
      if (!rb.bounds.isEmpty()) combinedBounds.union(rb.bounds);
    }
    if (totalCount === 0) return null;

    let geoList;
    let matList;
    let colList;
    if (sourceBuckets.length === 1) {
      geoList = sourceBuckets[0].geometries;
      matList = sourceBuckets[0].matrices;
      colList = sourceBuckets[0].colors;
    } else {
      geoList = new Array(totalCount);
      matList = new Array(totalCount);
      colList = hasColor ? new Array(totalCount) : null;
      let offset = 0;
      for (let i = 0; i < sourceBuckets.length; i++) {
        const rb = sourceBuckets[i];
        const len = rb.matrices.length;
        for (let j = 0; j < len; j++) {
          geoList[offset] = rb.geometries[j];
          matList[offset] = rb.matrices[j];
          if (colList) colList[offset] = rb.colors[j];
          offset += 1;
        }
      }
    }

    const mesh = buildStaticBatchedMesh({
      count: totalCount,
      material,
      name: `${chunkNamePrefix}${spatialKey}${chunkTierSeparator}${tier}`,
      matrixAutoUpdate: false,
      assignBoundingBox: true,
      precomputedBounds: combinedBounds.isEmpty() ? null : combinedBounds,
      scratchBox: tempBox,
      getGeometry: (i) => geoList[i],
      getMatrix: (i) => matList[i],
      getColor: hasColor
        ? (i) => {
            const c = colList[i];
            if (c instanceof THREE.Color) return c;
            if (typeof c === 'number' && Number.isFinite(c)) return tempColor.setHex(c);
            if (typeof c === 'string') return tempColor.set(c);
            return tempColor.setHex(0xffffff);
          }
        : null,
    });
    if (!mesh) return null;
    mesh.castShadow = Boolean(castShadow);
    mesh.receiveShadow = Boolean(receiveShadow);
    return { mesh, triangles: chunkTriangles };
  }

  function directMeshTriangles() {
    let tris = 0;
    for (let i = 0; i < directMeshes.length; i++) {
      const m = directMeshes[i];
      if (!m?.geometry) continue;
      const perInstance = geometryTriangleCount(m.geometry);
      tris += m.isInstancedMesh ? perInstance * m.count : perInstance;
    }
    return tris;
  }

  function syncSpatialCells() {
    const prevStates = new Map();
    for (let i = 0; i < spatialCells.length; i++) {
      prevStates.set(spatialCells[i].spatialKey, spatialCells[i].lodState);
    }

    const cellMap = new Map();
    for (const built of builtBuckets.values()) {
      if (!built.mesh) continue;
      let cell = cellMap.get(built.spatialKey);
      if (!cell) {
        cell = {
          spatialKey: built.spatialKey,
          bounds: new THREE.Box3().makeEmpty(),
          nearMeshes: [],
          farMeshes: [],
          nearTriangles: 0,
          farTriangles: 0,
        };
        cellMap.set(built.spatialKey, cell);
      }
      if (built.mesh.boundingBox && !built.mesh.boundingBox.isEmpty()) {
        cell.bounds.union(built.mesh.boundingBox);
      }
      if (built.tier === 'far') {
        cell.farMeshes.push(built.mesh);
        if (trackTriangles) cell.farTriangles += built.triangles;
      } else {
        cell.nearMeshes.push(built.mesh);
        if (trackTriangles) cell.nearTriangles += built.triangles;
      }
    }

    spatialCells.length = 0;
    totalChunks = 0;
    nearChunks = 0;
    farChunks = 0;
    culledChunks = 0;
    if (trackTriangles) {
      visibleTriangles = directMeshTriangles();
    }

    for (const cell of cellMap.values()) {
      const hasNear = cell.nearMeshes.length > 0;
      const hasFar = cell.farMeshes.length > 0;
      let cx = 0;
      let cz = 0;
      let radiusXZ = 0;
      if (!cell.bounds.isEmpty()) {
        cx = (cell.bounds.min.x + cell.bounds.max.x) * 0.5;
        cz = (cell.bounds.min.z + cell.bounds.max.z) * 0.5;
        const hx = (cell.bounds.max.x - cell.bounds.min.x) * 0.5;
        const hz = (cell.bounds.max.z - cell.bounds.min.z) * 0.5;
        radiusXZ = Math.hypot(hx, hz);
      }

      let lodState = prevStates.get(cell.spatialKey);
      if (lodState === 'near' && !hasNear) lodState = hasFar ? 'far' : 'culled';
      else if (lodState === 'far' && !hasFar) lodState = hasNear ? 'near' : 'culled';
      else if (!lodState) lodState = hasNear ? 'near' : 'far';

      const showNear = lodState === 'near';
      const showFar = lodState === 'far';
      for (let i = 0; i < cell.nearMeshes.length; i++) {
        cell.nearMeshes[i].visible = showNear;
      }
      for (let i = 0; i < cell.farMeshes.length; i++) {
        cell.farMeshes[i].visible = showFar;
      }

      const cellChunkCount = cell.nearMeshes.length + cell.farMeshes.length;
      totalChunks += cellChunkCount;
      if (lodState === 'near') {
        nearChunks += cell.nearMeshes.length;
        if (trackTriangles) visibleTriangles += cell.nearTriangles;
      } else if (lodState === 'far') {
        farChunks += cell.farMeshes.length;
        if (trackTriangles) visibleTriangles += cell.farTriangles;
      } else {
        culledChunks += cellChunkCount;
      }

      spatialCells.push({
        spatialKey: cell.spatialKey,
        cx,
        cz,
        radiusXZ,
        lodState,
        hasNear,
        hasFar,
        nearMeshes: cell.nearMeshes,
        farMeshes: cell.farMeshes,
        nearTriangles: cell.nearTriangles,
        farTriangles: cell.farTriangles,
      });
    }

    drawCalls = nearChunks + farChunks + directMeshes.length;
    lastLodCamX = Number.NaN;
    lastLodCamZ = Number.NaN;
    lastLodDist = Number.NaN;
    lastNearCullDist = Number.NaN;
    lastFarCullDist = Number.NaN;
  }

  function prepareDirtyChunks() {
    const cellKeyMap = computeSpatialCellKeys();
    const desired = new Map();

    for (const [rawKey, rawCell] of rawCells) {
      const spatialKey = cellKeyMap.get(rawKey);
      for (const [subKey, rawBucket] of rawCell.buckets) {
        const fullKey = `${spatialKey}|${subKey}`;
        let target = desired.get(fullKey);
        if (!target) {
          target = {
            spatialKey,
            tier: rawBucket.tier,
            material: rawBucket.material,
            attrSig: rawBucket.attrSig,
            rawBuckets: [],
            sigParts: [],
          };
          desired.set(fullKey, target);
        }
        target.rawBuckets.push(rawBucket);
        target.sigParts.push(`${rawKey}:${rawBucket.revision}`);
      }
    }

    for (const [fullKey, existing] of builtBuckets) {
      if (!desired.has(fullKey)) {
        if (existing.mesh) {
          group.remove(existing.mesh);
          existing.mesh.dispose();
        }
        builtBuckets.delete(fullKey);
      }
    }

    return desired;
  }

  function rebuildSingleChunk(fullKey, target) {
    const signature = target.sigParts.join(',');
    const existing = builtBuckets.get(fullKey);
    if (existing && existing.signature === signature) {
      return;
    }
    if (existing?.mesh) {
      group.remove(existing.mesh);
      existing.mesh.dispose();
    }
    const builtChunk = buildChunkMesh(
      target.spatialKey,
      target.tier,
      target.material,
      target.rawBuckets,
    );
    if (builtChunk) {
      group.add(builtChunk.mesh);
      builtBuckets.set(fullKey, {
        spatialKey: target.spatialKey,
        tier: target.tier,
        material: target.material,
        attrSig: target.attrSig,
        mesh: builtChunk.mesh,
        triangles: builtChunk.triangles,
        signature,
      });
    } else {
      builtBuckets.delete(fullKey);
    }
  }

  function rebuildDirtyChunks() {
    const desired = prepareDirtyChunks();
    for (const [fullKey, target] of desired) {
      rebuildSingleChunk(fullKey, target);
    }
    syncSpatialCells();
  }

  function updateLod(cameraPosition, graphicsSettings, { force = false } = {}) {
    if (!cameraPosition || spatialCells.length === 0) return false;
    const camX = cameraPosition.x;
    const camZ = cameraPosition.z;
    if (!Number.isFinite(camX) || !Number.isFinite(camZ)) return false;

    const { lodDist, nearCullDist, farCullDist } = resolveLodDistances(graphicsSettings);

    if (
      lodMoveThresholdSq > 0 &&
      !force &&
      lodDist === lastLodDist &&
      nearCullDist === lastNearCullDist &&
      farCullDist === lastFarCullDist
    ) {
      const moveDx = camX - lastLodCamX;
      const moveDz = camZ - lastLodCamZ;
      if (moveDx * moveDx + moveDz * moveDz < lodMoveThresholdSq) {
        return false;
      }
    }
    lastLodCamX = camX;
    lastLodCamZ = camZ;
    lastLodDist = lodDist;
    lastNearCullDist = nearCullDist;
    lastFarCullDist = farCullDist;

    let nextNear = 0;
    let nextFar = 0;
    let nextCulled = 0;
    let nextVisibleTris = trackTriangles ? directMeshTriangles() : 0;

    for (let i = 0; i < spatialCells.length; i++) {
      const cell = spatialCells[i];
      const dx = cell.cx - camX;
      const dz = cell.cz - camZ;
      const distSq = dx * dx + dz * dz;
      const r = cell.radiusXZ;
      const cellCullDist = cell.hasFar ? farCullDist : nearCullDist;
      const toCull = cellCullDist + halfHysteresis + r;
      const fromCull = cellCullDist - halfHysteresis + r;
      const toCullSq = toCull > 0 ? toCull * toCull : 0;
      const fromCullSq = fromCull > 0 ? fromCull * fromCull : 0;

      let nextState = cell.lodState;
      if (cell.hasNear && cell.hasFar) {
        const nearToFar = lodDist + halfHysteresis + r;
        const farToNear = lodDist - halfHysteresis + r;
        const nearToFarSq = nearToFar > 0 ? nearToFar * nearToFar : 0;
        const farToNearSq = farToNear > 0 ? farToNear * farToNear : 0;

        if (nextState === 'near') {
          if (distSq > toCullSq) nextState = 'culled';
          else if (distSq > nearToFarSq) nextState = 'far';
        } else if (nextState === 'far') {
          if (distSq > toCullSq) nextState = 'culled';
          else if (distSq < farToNearSq) nextState = 'near';
        } else {
          if (distSq < farToNearSq) nextState = 'near';
          else if (distSq < fromCullSq) nextState = 'far';
        }
      } else if (cell.hasNear) {
        if (nextState === 'near') {
          if (distSq > toCullSq) nextState = 'culled';
        } else if (distSq < fromCullSq) {
          nextState = 'near';
        }
      } else if (cell.hasFar) {
        if (nextState === 'far') {
          if (distSq > toCullSq) nextState = 'culled';
        } else if (distSq < fromCullSq) {
          nextState = 'far';
        }
      }

      if (nextState !== cell.lodState) {
        cell.lodState = nextState;
        const showNear = nextState === 'near';
        const showFar = nextState === 'far';
        for (let j = 0; j < cell.nearMeshes.length; j++) {
          cell.nearMeshes[j].visible = showNear;
        }
        for (let j = 0; j < cell.farMeshes.length; j++) {
          cell.farMeshes[j].visible = showFar;
        }
      }

      if (nextState === 'near') {
        nextNear += cell.nearMeshes.length;
        if (trackTriangles) nextVisibleTris += cell.nearTriangles;
      } else if (nextState === 'far') {
        nextFar += cell.farMeshes.length;
        if (trackTriangles) nextVisibleTris += cell.farTriangles;
      } else {
        nextCulled += cell.nearMeshes.length + cell.farMeshes.length;
      }
    }

    nearChunks = nextNear;
    farChunks = nextFar;
    culledChunks = nextCulled;
    if (trackTriangles) visibleTriangles = nextVisibleTris;
    drawCalls = nextNear + nextFar + directMeshes.length;
    return true;
  }

  function mountSingleDef(def, baseContext) {
    if (!def || typeof def !== 'object') return false;
    const id = def.id ?? `${def.kind ?? defaultIdPrefix}-${entries.length}`;
    if (builtIds.has(id)) return false;
    const builder = registry.get(def.kind);
    if (!builder) return false;
    const context = getBuilderContext ? getBuilderContext(baseContext) : baseContext;
    const built = builder(def, context);
    if (!built) return false;
    const hasInstances = Array.isArray(built.instances);
    const hasFarInstances = Array.isArray(built.farInstances);
    const hasMeshes = Array.isArray(built.meshes);
    if (!hasInstances && !hasFarInstances && !hasMeshes) return false;

    builtIds.add(id);
    let addedInstances = 0;
    let addedAnyInstance = false;

    if (hasInstances) {
      for (const inst of built.instances) {
        const added = addInstanceToRawCells(inst, 'near');
        if (added > 0) {
          addedInstances += 1;
          if (trackTriangles) totalTriangles += added;
          addedAnyInstance = true;
        }
      }
    }

    if (hasFarInstances) {
      for (const inst of built.farInstances) {
        const added = addInstanceToRawCells(inst, 'far');
        if (added > 0) {
          addedInstances += 1;
          if (trackTriangles) totalTriangles += added;
          addedAnyInstance = true;
        }
      }
    }

    if (hasMeshes) {
      for (const mesh of built.meshes) {
        group.add(mesh);
        directMeshes.push(mesh);
        if (trackTriangles) {
          const perInstance = geometryTriangleCount(mesh.geometry);
          totalTriangles += mesh.isInstancedMesh ? perInstance * mesh.count : perInstance;
        }
      }
      addedInstances += built.instanceCount ?? 0;
    }

    totalInstances += addedInstances;
    entries.push({ id, kind: def.kind });
    return addedAnyInstance;
  }

  function finishMountWithoutInstanceRebuild() {
    if (trackTriangles) {
      visibleTriangles =
        directMeshTriangles() +
        spatialCells.reduce(
          (sum, c) =>
            sum +
            (c.lodState === 'near' ? c.nearTriangles : c.lodState === 'far' ? c.farTriangles : 0),
          0,
        );
    }
    drawCalls = nearChunks + farChunks + directMeshes.length;
  }

  function mount(mountDefs) {
    if (!Array.isArray(mountDefs) || mountDefs.length === 0) return entries.length;
    let addedAnyInstance = false;
    if (beforeMount) {
      beforeMount(mountDefs);
    }

    const baseContext = { geometries, materials };
    for (const def of mountDefs) {
      if (mountSingleDef(def, baseContext)) {
        addedAnyInstance = true;
      }
    }

    if (addedAnyInstance) {
      rebuildDirtyChunks();
    } else {
      finishMountWithoutInstanceRebuild();
    }
    return entries.length;
  }

  async function mountAsync(
    mountDefs,
    {
      frameBudgetMs = DEFAULT_MOUNT_FRAME_BUDGET_MS,
      yieldFrame = nextPaint,
      shouldAbort = null,
    } = {},
  ) {
    const aborted = () => disposedRuntime || Boolean(shouldAbort?.());
    if (aborted() || !Array.isArray(mountDefs) || mountDefs.length === 0) return entries.length;
    const budget =
      Number.isFinite(frameBudgetMs) && frameBudgetMs >= 0
        ? frameBudgetMs
        : DEFAULT_MOUNT_FRAME_BUDGET_MS;
    const now = () => globalThis.performance?.now?.() ?? Date.now();

    let addedAnyInstance = false;
    if (beforeMount) {
      beforeMount(mountDefs);
    }

    const baseContext = { geometries, materials };
    let sliceStart = now();
    for (let i = 0; i < mountDefs.length; i++) {
      if (aborted()) return entries.length;
      if (mountSingleDef(mountDefs[i], baseContext)) {
        addedAnyInstance = true;
      }
      if (i + 1 < mountDefs.length && now() - sliceStart >= budget) {
        await yieldFrame();
        if (aborted()) return entries.length;
        sliceStart = now();
      }
    }

    if (addedAnyInstance) {
      if (now() - sliceStart >= budget) {
        await yieldFrame();
        if (aborted()) return entries.length;
        sliceStart = now();
      }
      const desired = prepareDirtyChunks();
      const desiredEntries = Array.from(desired.entries());
      for (let i = 0; i < desiredEntries.length; i++) {
        if (aborted()) return entries.length;
        const [fullKey, target] = desiredEntries[i];
        rebuildSingleChunk(fullKey, target);
        if (i + 1 < desiredEntries.length && now() - sliceStart >= budget) {
          await yieldFrame();
          if (aborted()) return entries.length;
          sliceStart = now();
        }
      }
      if (aborted()) return entries.length;
      syncSpatialCells();
    } else {
      finishMountWithoutInstanceRebuild();
    }
    return entries.length;
  }

  mount(defs);
  scene.add(group);

  return {
    group,
    mount,
    mountAsync,
    updateLod,
    getStats() {
      const stats = {
        [statsEntryKey]: entries.length,
        drawCalls,
        totalInstances,
      };
      if (trackTriangles) {
        stats.triangles = totalTriangles;
        stats.visibleTriangles = visibleTriangles;
      }
      stats.sharedGeometries = geometries.size();
      stats.sharedMaterials = materials.size();
      stats.chunks = totalChunks;
      stats.nearChunks = nearChunks;
      stats.farChunks = farChunks;
      stats.culledChunks = culledChunks;
      return stats;
    },
    dispose() {
      disposedRuntime = true;
      scene.remove(group);
      for (const built of builtBuckets.values()) {
        if (built.mesh) {
          built.mesh.dispose();
          group.remove(built.mesh);
          built.mesh = null;
        }
      }
      builtBuckets.clear();
      rawCells.clear();
      spatialCells.length = 0;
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
      if (onDispose) onDispose();
      drawCalls = 0;
      totalInstances = 0;
      totalTriangles = 0;
      visibleTriangles = 0;
      totalChunks = 0;
      nearChunks = 0;
      farChunks = 0;
      culledChunks = 0;
      lastLodCamX = Number.NaN;
      lastLodCamZ = Number.NaN;
      lastLodDist = Number.NaN;
      lastNearCullDist = Number.NaN;
      lastFarCullDist = Number.NaN;
    },
  };
}
