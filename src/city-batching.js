import * as THREE from 'three';
import {
  BASELINE_ATMOSPHERE,
  getZoneAtmospherePreset,
  PARTICLE_EMITTER_KEYS,
  SKY_UNIFORM_KEYS,
} from './atmosphere-presets.js';
import { applyAtmosphericFogShader } from './atmospheric-fog-shader.js';
import {
  buildStaticBatchedMesh,
  geometryAttributeSignature,
  geometryTriangleCount,
} from './batched-mesh-utils.js';
import { applyPbrWorldSpaceShader } from './city-pbr.js';
import {
  applyCityTriplanarShader,
  CITY_TRIPLANAR_CACHE_KEY,
  CITY_TRIPLANAR_MIN_ROUGHNESS,
  CITY_TRIPLANAR_QUALITY,
  disposeCityTriplanarLuts,
  getCityTriplanarLuts,
  getCityTriplanarLutsAsync,
  hasCachedCityTriplanarLuts,
  isEligibleTriplanarMaterial,
  isTriplanarEnabledForPreset,
  SHARED_CITY_TRIPLANAR_UNIFORMS,
  syncCityTriplanarQuality,
} from './city-triplanar.js';
import { applyFresnelRimToObject, FRESNEL_RIM_PRESETS } from './fresnel-rim.js';
import { scaleParticleCount } from './graphics.js';
import { classifyOrganicMaterial } from './organic-foliage-shader.js';

export {
  applyCityTriplanarShader,
  CITY_TRIPLANAR_CACHE_KEY,
  CITY_TRIPLANAR_MIN_ROUGHNESS,
  CITY_TRIPLANAR_QUALITY,
  disposeCityTriplanarLuts,
  getCityTriplanarLuts,
  getCityTriplanarLutsAsync,
  hasCachedCityTriplanarLuts,
  isEligibleTriplanarMaterial,
  isTriplanarEnabledForPreset,
  SHARED_CITY_TRIPLANAR_UNIFORMS,
  syncCityTriplanarQuality,
};

export const applyCityRim = (city) =>
  applyFresnelRimToObject(city, FRESNEL_RIM_PRESETS.architecture, {
    shouldApply: (mat) => classifyOrganicMaterial(mat) === null,
  });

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

function collectStaticMeshes(node, out) {
  if (!node.visible) return;
  if (node.isMesh) {
    if (
      (!node.isInstancedMesh || node.count > 0) &&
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

function hasUnsupportedBatchTextures(material) {
  return Boolean(
    material.emissiveMap ||
      material.lightMap ||
      material.alphaMap ||
      material.bumpMap ||
      material.displacementMap ||
      material.envMap,
  );
}

function getMaterialTextureSetKey(material) {
  const mapId = material.map?.uuid ?? '-';
  const normalId = material.normalMap?.uuid ?? '-';
  const roughId = material.roughnessMap?.uuid ?? '-';
  const metalId = material.metalnessMap?.uuid ?? '-';
  const aoId = material.aoMap?.uuid ?? '-';
  if (mapId === '-' && normalId === '-' && roughId === '-' && metalId === '-' && aoId === '-') {
    return null;
  }
  const nsX = material.normalMap ? quantizePbrScalar(material.normalScale?.x ?? 1) : 0;
  const nsY = material.normalMap ? quantizePbrScalar(material.normalScale?.y ?? 1) : 0;
  const aoInt = material.aoMap ? quantizePbrScalar(material.aoMapIntensity ?? 1) : 0;
  return `${mapId},${normalId},${roughId},${metalId},${aoId},${nsX},${nsY},${aoInt}`;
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
  const prevBeforeCompile = material.onBeforeCompile;
  const prevCacheKey = material.customProgramCacheKey;
  material.customProgramCacheKey = () => {
    const base =
      prevCacheKey && prevCacheKey !== THREE.Material.prototype.customProgramCacheKey
        ? prevCacheKey.call(material)
        : '';
    return base ? `${base}|city-batch-emissive-vcolor` : 'city-batch-emissive-vcolor';
  };
  material.onBeforeCompile = (shader, renderer) => {
    if (prevBeforeCompile && prevBeforeCompile !== THREE.Material.prototype.onBeforeCompile) {
      prevBeforeCompile.call(material, shader, renderer);
    }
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
    hasCustomMaterialShader(material) &&
    !material.userData?.emissiveVColorShaderApplied &&
    !material.userData?.pbrMacroShaderApplied &&
    !material.userData?.pbrWorldSpaceShaderApplied &&
    !material.userData?.contactAoEdgeWearApplied;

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
    hasUnsupportedBatchTextures(material) ||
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

  const textureSetKey = getMaterialTextureSetKey(material);
  const keyParts = [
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
  ];
  if (textureSetKey !== null) {
    keyParts.push(`tex:${textureSetKey}`);
  }
  const key = keyParts.join('|');

  info = {
    mergeable: true,
    key,
    side,
    emissiveMode,
    effectiveEmissiveIntensity,
    hasTextures: textureSetKey !== null,
  };
  materialCache.set(material.uuid, info);
  return info;
}

function createMergedBatchMaterial(
  template,
  info,
  { triplanar = true, triplanarLuts = null } = {},
) {
  const isEmissive = info.emissiveMode === 'vcolor';
  const sideTag = info.side === THREE.DoubleSide ? 'Double' : 'Front';
  const rTag = Math.round((template.roughness ?? 0) * 100);
  const pbrTag = template.userData?.pbrSet ? `_${template.userData.pbrSet}` : '';
  const material = new THREE.MeshStandardMaterial({
    name: `${isEmissive ? 'Merged_Emissive' : 'Merged_PBR'}_${sideTag}_r${rTag}${pbrTag}`,
    color: 0xffffff,
    roughness: template.roughness,
    metalness: template.metalness,
    flatShading: template.flatShading,
    vertexColors: Boolean(template.vertexColors),
    side: info.side,
    transparent: false,
    alphaTest: 0,
    dithering: true,
    ...(template.map ? { map: template.map } : {}),
    ...(template.normalMap
      ? {
          normalMap: template.normalMap,
          normalScale: template.normalScale?.clone?.() ?? new THREE.Vector2(1, 1),
        }
      : {}),
    ...(template.roughnessMap ? { roughnessMap: template.roughnessMap } : {}),
    ...(template.metalnessMap ? { metalnessMap: template.metalnessMap } : {}),
    ...(template.aoMap
      ? { aoMap: template.aoMap, aoMapIntensity: template.aoMapIntensity ?? 1 }
      : {}),
    ...(isEmissive ? { emissive: 0xffffff, emissiveIntensity: 1 } : {}),
  });
  material.userData = {
    ...(template.userData?.pbrSet ? { pbrSet: template.userData.pbrSet } : {}),
    mergedBatchMaterial: true,
  };
  if (template.userData?.pbrWorldSpaceShaderApplied || template.userData?.pbrMacroShaderApplied) {
    applyPbrWorldSpaceShader(material, {
      macroVariation: Boolean(template.userData?.pbrMacroShaderApplied),
    });
  }
  if (isEmissive) {
    applyEmissiveVColorShader(material);
  }
  if (triplanar) {
    applyCityTriplanarShader(material, { luts: triplanarLuts });
  }
  applyAtmosphericFogShader(material);
  return material;
}

function createInstancingBucketContext(
  root,
  {
    cellSize = SPATIAL_BATCH_CELL_SIZE,
    maxCellSpan = SPATIAL_BATCH_MAX_CELL_SPAN,
    minMaterialTriangles = SPATIAL_BATCH_MIN_MATERIAL_TRIS,
    minCellTriangles = SPATIAL_BATCH_MIN_CELL_TRIS,
    minCoarseTriangles = SPATIAL_BATCH_MIN_COARSE_TRIS,
    triplanar = true,
    softwareRenderer = false,
    graphicsPreset = 'high',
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
    triplanar:
      triplanar &&
      !softwareRenderer &&
      isTriplanarEnabledForPreset(graphicsPreset, { softwareRenderer }),
    triplanarLuts: null,
    meshBox: new THREE.Box3(),
    instanceMatrix: new THREE.Matrix4(),
    signatureCache: new Map(),
    materialCache: new Map(),
    materialGroups: new Map(),
  };
}

function hasEligibleTriplanarGroup(materialGroups) {
  for (const group of materialGroups.values()) {
    const sampleMaterial = group.allMeshes[0]?.material;
    if (isEligibleTriplanarMaterial(sampleMaterial)) {
      return true;
    }
  }
  return false;
}

function bucketMeshPlacement(entry, geo, tris, group, ctx) {
  const { cellSize, maxCellSpan, meshBox } = ctx;
  group.totalTris += tris;
  group.allMeshes.push(entry);

  if (cellSize > 0 && geo.boundingBox && !geo.boundingBox.isEmpty()) {
    meshBox.copy(geo.boundingBox).applyMatrix4(entry.matrixWorld);
    group.bounds.union(meshBox);
    const spanX = meshBox.max.x - meshBox.min.x;
    const spanZ = meshBox.max.z - meshBox.min.z;
    if (maxCellSpan > 0 && (spanX > maxCellSpan || spanZ > maxCellSpan)) {
      group.oversized.bounds.union(meshBox);
      group.oversized.meshes.push(entry);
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
      cell.meshes.push(entry);
    }
  } else {
    let cell = group.cells.get('all');
    if (!cell) {
      cell = { gx: 0, gz: 0, tris: 0, meshes: [], fallback: true };
      group.cells.set('all', cell);
    }
    cell.tris += tris;
    cell.meshes.push(entry);
  }
}

function bucketStaticMesh(mesh, ctx) {
  const { instanceMatrix, signatureCache, materialCache, materialGroups } = ctx;
  if (mesh.isInstancedMesh && mesh.count <= 0) return;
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

  if (mesh.isInstancedMesh) {
    for (let i = 0; i < mesh.count; i++) {
      mesh.getMatrixAt(i, instanceMatrix);
      const worldMatrix = new THREE.Matrix4().multiplyMatrices(mesh.matrixWorld, instanceMatrix);
      bucketMeshPlacement(
        {
          geometry: geo,
          material: mesh.material,
          matrixWorld: worldMatrix,
          sourceMesh: mesh,
        },
        geo,
        tris,
        group,
        ctx,
      );
    }
    return;
  }

  bucketMeshPlacement(mesh, geo, tris, group, ctx);
}

function finalizeInstancingBuckets(root, ctx) {
  const {
    cellSize,
    minMaterialTriangles,
    minCellTriangles,
    minCoarseTriangles,
    triplanar,
    triplanarLuts,
    materialCache,
    materialGroups,
  } = ctx;
  const buckets = [];
  const supersededMaterials = new Set();
  const createdMergedMaterials = new Set();
  for (const group of materialGroups.values()) {
    const isMerged = group.materialInfo.mergeable && group.sourceMaterials.size > 1;
    const mergedMaterial = isMerged
      ? createMergedBatchMaterial(group.allMeshes[0].material, group.materialInfo, {
          triplanar,
          triplanarLuts,
        })
      : null;
    if (mergedMaterial) {
      createdMergedMaterials.add(mergedMaterial);
      for (const srcMat of group.sourceMaterials) {
        supersededMaterials.add(srcMat);
      }
    } else if (triplanar) {
      const singleMaterial = group.allMeshes[0]?.material;
      if (isEligibleTriplanarMaterial(singleMaterial)) {
        applyCityTriplanarShader(singleMaterial, { luts: triplanarLuts });
      }
    }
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
  const replaced = new Set();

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
    supersededMaterials,
    createdMergedMaterials,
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
  applyAtmosphericFogShader(material);
  const baseName = material.name ? `Coco_Batch_${material.name}` : 'Coco_Batch';

  const batch = buildStaticBatchedMesh({
    count: list.length,
    material,
    name: cellTag ? `${baseName}_${cellTag}` : baseName,
    precomputedBounds: rootIsIdentity && cellSize > 0 ? bounds : null,
    scratchBox: tempBox,
    getGeometry: (i) => list[i].geometry,
    getMatrix: (i) =>
      rootIsIdentity
        ? list[i].matrixWorld
        : tempMatrix.multiplyMatrices(invRootMatrix, list[i].matrixWorld),
    getColor: mergedMaterial
      ? (i) => {
          const srcMat = list[i].material;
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
            return tempColor4;
          }
          return srcMat.vertexColors ? WHITE_COLOR : srcMat.color;
        }
      : null,
    onInstance: (i) => {
      replaced.add(list[i].sourceMesh ?? list[i]);
    },
  });

  if (batch) {
    root.add(batch);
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

  if (bucketCtx.triplanar && hasEligibleTriplanarGroup(bucketCtx.materialGroups)) {
    const prebakedLuts = await getCityTriplanarLutsAsync({
      frameBudgetMs: budget,
      sliceStart,
      graphicsPreset: spatialOptions.graphicsPreset ?? 'high',
      softwareRenderer: Boolean(spatialOptions.softwareRenderer),
      yieldFrame: async () => {
        await yieldFrame();
        sliceStart = now();
      },
    });
    if (prebakedLuts) {
      bucketCtx.triplanarLuts = prebakedLuts;
    } else {
      bucketCtx.triplanar = false;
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

  const { replaced, supersededMaterials, createdMergedMaterials } = state;
  const geoRefCounts = new Map();
  const matRefCounts = new Map();
  const addRef = (map, resource) => {
    if (resource) map.set(resource, (map.get(resource) ?? 0) + 1);
  };
  const decRef = (map, resource) => {
    if (!resource) return;
    const next = (map.get(resource) ?? 0) - 1;
    if (next <= 0) map.delete(resource);
    else map.set(resource, next);
  };

  root.traverse((node) => {
    if (node.geometry) addRef(geoRefCounts, node.geometry);
    const mat = node.material;
    if (Array.isArray(mat)) {
      for (let m = 0; m < mat.length; m++) addRef(matRefCounts, mat[m]);
    } else if (mat) {
      addRef(matRefCounts, mat);
    }
  });

  const candidateGeometries = new Set();
  const replacedList = [...replaced];
  for (let i = 0; i < replacedList.length; i++) {
    const mesh = replacedList[i];
    detachReplacedMesh(mesh, root);
    if (mesh.geometry) {
      candidateGeometries.add(mesh.geometry);
      decRef(geoRefCounts, mesh.geometry);
    }
    if (mesh.material) {
      decRef(matRefCounts, mesh.material);
    }
    if ((i & 511) === 511 && i + 1 < replacedList.length && now() - sliceStart >= budget) {
      await yieldFrame();
      sliceStart = now();
    }
  }

  for (const geo of candidateGeometries) {
    if (!geoRefCounts.has(geo)) geo.dispose();
  }
  for (const mat of supersededMaterials) {
    if (!matRefCounts.has(mat)) mat.dispose();
  }
  for (const mat of createdMergedMaterials) {
    if (!matRefCounts.has(mat)) mat.dispose();
  }
}

export const FOG_DENSITY = Object.freeze({
  outdoorStreet: 0.0024,
  outdoorVista: 0.0015,
  cave: 0.011,
  tunnel: 0.0085,
  gothicHall: 0.0068,
});

export function resolveMoodFogTarget({ mood = 'outdoor', player = null, cameraDir = null } = {}) {
  const preset = getZoneAtmospherePreset(mood);
  if (preset.enclosed) {
    return { density: preset.fog.density, altitudeStrength: preset.fog.altitudeStrength };
  }
  const streetDensity = preset.fog.density;
  const vistaDensity = preset.fog.vistaDensity ?? FOG_DENSITY.outdoorVista;
  let clarity = 1;
  if (player) {
    const northAlign = cameraDir ? THREE.MathUtils.clamp(-cameraDir.z, 0, 1) : 0.5;
    const corridor = 1 - THREE.MathUtils.smoothstep(Math.abs(player.x ?? 0), 32, 95);
    const elevation = THREE.MathUtils.smoothstep(player.floor ?? 0, 1.5, 12);
    const vantage = Math.max(corridor, elevation);
    clarity = THREE.MathUtils.clamp(vantage * (0.45 + 0.55 * northAlign) + northAlign * 0.35, 0, 1);
  }
  const density = streetDensity + (vistaDensity - streetDensity) * clarity;
  return { density, altitudeStrength: preset.fog.altitudeStrength };
}

export const ALTITUDE_FOG_CONFIG = Object.freeze({
  baseY: 14.0,
  topY: 62.0,
  towerMinDensityScale: 0.56,
  emissiveMinDensityScale: 0.44,
});

function isEmissiveCityMaterial(material) {
  if (material?.userData?.altitudeFogEmissive === true) return true;
  if (!material?.emissive) return false;
  const intensity = material.emissiveIntensity ?? 1;
  return (
    intensity > 0 && (material.emissive.r > 0 || material.emissive.g > 0 || material.emissive.b > 0)
  );
}

/**
 * Patches a static city MeshStandardMaterial with altitude-attenuated exponential fog
 * and a skyline silhouette factor while chaining any prior onBeforeCompile hooks.
 */
export function applyAltitudeFogShader(material, { altitudeFogStrengthUniform } = {}) {
  if (!material || material.fog === false || material.userData?.altitudeFogShaderApplied) {
    return material;
  }
  const isEmissive = isEmissiveCityMaterial(material);
  const minScale = (
    isEmissive
      ? ALTITUDE_FOG_CONFIG.emissiveMinDensityScale
      : ALTITUDE_FOG_CONFIG.towerMinDensityScale
  ).toFixed(2);
  const baseY = ALTITUDE_FOG_CONFIG.baseY.toFixed(1);
  const topY = ALTITUDE_FOG_CONFIG.topY.toFixed(1);
  const uniform = altitudeFogStrengthUniform ?? { value: 1 };
  const cacheTag = isEmissive ? 'city-alt-fog-emissive' : 'city-alt-fog-tower';
  const prevBeforeCompile = material.onBeforeCompile;
  const prevCacheKey = material.customProgramCacheKey;

  material.customProgramCacheKey = () => {
    const base =
      prevCacheKey && prevCacheKey !== THREE.Material.prototype.customProgramCacheKey
        ? prevCacheKey.call(material)
        : '';
    return base ? `${base}|${cacheTag}` : cacheTag;
  };
  material.onBeforeCompile = (shader, renderer) => {
    if (prevBeforeCompile && prevBeforeCompile !== THREE.Material.prototype.onBeforeCompile) {
      prevBeforeCompile.call(material, shader, renderer);
    }
    shader.uniforms.uAltitudeFogStrength = uniform;
    // When the atmospheric height-fog hook already replaced #include <fog_fragment>, fold
    // the altitude attenuation into its effective density instead of replacing the chunk again.
    if (
      shader.fragmentShader.includes('uFogDensity') &&
      !shader.fragmentShader.includes('#include <fog_fragment>')
    ) {
      shader.fragmentShader = shader.fragmentShader
        .replace(
          'uniform float uFogDensity;',
          'uniform float uFogDensity;\n  uniform float uAltitudeFogStrength;',
        )
        .replace(
          'float fogEffectiveDensity = uFogDensity * mix( 0.78, 1.0, fogHeightWeight );',
          `float cocoHeightT = smoothstep( ${baseY}, ${topY}, fogWorldY );\n  float cocoDensityScale = mix( 1.0, ${minScale}, cocoHeightT * uAltitudeFogStrength );\n  float fogEffectiveDensity = uFogDensity * mix( 0.78, 1.0, fogHeightWeight ) * cocoDensityScale;`,
        );
      return;
    }
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <fog_pars_vertex>',
        '#include <fog_pars_vertex>\n#ifdef USE_FOG\n  varying float vCocoFogWorldY;\n#endif',
      )
      .replace(
        '#include <fog_vertex>',
        `#include <fog_vertex>
#ifdef USE_FOG
  vec4 cocoFogWorldPos = vec4( transformed, 1.0 );
  #ifdef USE_BATCHING
    cocoFogWorldPos = batchingMatrix * cocoFogWorldPos;
  #endif
  #ifdef USE_INSTANCING
    cocoFogWorldPos = instanceMatrix * cocoFogWorldPos;
  #endif
  cocoFogWorldPos = modelMatrix * cocoFogWorldPos;
  vCocoFogWorldY = cocoFogWorldPos.y;
#endif`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <fog_pars_fragment>',
        '#include <fog_pars_fragment>\n#ifdef USE_FOG\n  varying float vCocoFogWorldY;\n  uniform float uAltitudeFogStrength;\n#endif',
      )
      .replace(
        '#include <fog_fragment>',
        `#ifdef USE_FOG
  #ifdef FOG_EXP2
    float cocoHeightT = smoothstep( ${baseY}, ${topY}, vCocoFogWorldY );
    float cocoDensityScale = mix( 1.0, ${minScale}, cocoHeightT * uAltitudeFogStrength );
    float cocoEffDensity = fogDensity * cocoDensityScale;
    float fogFactor = 1.0 - exp( - cocoEffDensity * cocoEffDensity * vFogDepth * vFogDepth );
  #else
    float fogFactor = smoothstep( fogNear, fogFar, vFogDepth );
  #endif
  gl_FragColor.rgb = mix( gl_FragColor.rgb, fogColor, fogFactor );
#endif`,
      );
  };
  material.userData = {
    ...material.userData,
    altitudeFogShaderApplied: true,
    altitudeFogEmissive: isEmissive,
  };
  material.needsUpdate = true;
  return material;
}

export function applyAltitudeFogToCity(root, altitudeFogStrengthUniform = { value: 1 }) {
  if (!root) return { materialsPatched: 0, emissivePatched: 0 };
  const visited = new Set();
  let materialsPatched = 0;
  let emissivePatched = 0;
  const patchMat = (mat) => {
    if (!mat || visited.has(mat) || mat.fog === false) return;
    visited.add(mat);
    const already = Boolean(mat.userData?.altitudeFogShaderApplied);
    applyAltitudeFogShader(mat, { altitudeFogStrengthUniform });
    if (!already && mat.userData?.altitudeFogShaderApplied) {
      materialsPatched++;
      if (mat.userData.altitudeFogEmissive) emissivePatched++;
    }
  };
  root.traverse((obj) => {
    if (!obj.isMesh || !obj.material) return;
    if (Array.isArray(obj.material)) {
      for (let i = 0; i < obj.material.length; i++) patchMat(obj.material[i]);
    } else {
      patchMat(obj.material);
    }
  });
  return { materialsPatched, emissivePatched };
}

export const FAR_LOD_CONFIG = Object.freeze({
  low: Object.freeze({
    detailCullDistance: 260,
    lowTownCullDistance: 480,
    skylineMinCenterY: 32,
  }),
  medium: Object.freeze({
    detailCullDistance: 460,
    lowTownCullDistance: Number.POSITIVE_INFINITY,
    skylineMinCenterY: 32,
  }),
  high: Object.freeze({
    detailCullDistance: Number.POSITIVE_INFINITY,
    lowTownCullDistance: Number.POSITIVE_INFINITY,
    skylineMinCenterY: 32,
  }),
});

const SKYLINE_CORE_MATERIAL_PREFIXES = [
  'Coco | VCol_PBR_Front_r80',
  'Coco | VCol_PBR_Front_plaster_',
  'Coco | VCol_PBR_Front_paving_',
  'Coco | VCol_PBR_Front_masonry_',
  'Coco | VCol_Emissive_Front_r30',
  'Coco | VCol_Emissive_Front_r25',
];

export function classifyFarLodBatch(mesh) {
  const matName = mesh?.material?.name ?? '';
  for (let i = 0; i < SKYLINE_CORE_MATERIAL_PREFIXES.length; i++) {
    if (matName.startsWith(SKYLINE_CORE_MATERIAL_PREFIXES[i])) return 'skyline';
  }
  return 'detail';
}

/**
 * Far-tier LOD visibility controller for static city batches.
 * On `low` (and lightly on `medium`), culls distant non-skyline detail batches
 * and far low-elevation town chunks so raising `low.drawDistance` to 720 m keeps
 * northern Gothic castle towers and stained-glass windows visible without
 * regressing submitted triangle counts.
 */
export function createCityFarLodController(
  root,
  { softwareRenderer: defaultSoftwareRenderer = false } = {},
) {
  const entries = [];
  if (root) {
    root.traverse((obj) => {
      if (!obj.isMesh || !obj.visible) return;
      const sphere = obj.boundingSphere ?? obj.geometry?.boundingSphere ?? null;
      if (!sphere || !Number.isFinite(sphere.radius)) return;
      entries.push({
        mesh: obj,
        cx: sphere.center.x,
        cy: sphere.center.y,
        cz: sphere.center.z,
        radius: sphere.radius,
        tier: classifyFarLodBatch(obj),
      });
    });
  }

  let lastPreset = null;
  let lastSoftwareRenderer = null;
  let lastX = Number.NaN;
  let lastY = Number.NaN;
  let lastZ = Number.NaN;
  let culledCount = 0;
  const MOVE_THRESHOLD_SQ = 4; // 2 m hysteresis avoids per-frame churn

  function update(
    cameraPosition,
    preset = 'high',
    { force = false, anisotropy = null, softwareRenderer = defaultSoftwareRenderer } = {},
  ) {
    const resolvedSoftwareRenderer = Boolean(softwareRenderer);
    if (force || preset !== lastPreset || resolvedSoftwareRenderer !== lastSoftwareRenderer) {
      syncCityTriplanarQuality(preset, anisotropy, { softwareRenderer: resolvedSoftwareRenderer });
      lastSoftwareRenderer = resolvedSoftwareRenderer;
    }
    if (!cameraPosition || entries.length === 0) return { culled: 0, total: entries.length };
    const x = cameraPosition.x;
    const y = cameraPosition.y;
    const z = cameraPosition.z;
    if (!force && preset === lastPreset) {
      const dx = x - lastX;
      const dy = y - lastY;
      const dz = z - lastZ;
      if (dx * dx + dy * dy + dz * dz < MOVE_THRESHOLD_SQ) {
        return { culled: culledCount, total: entries.length };
      }
    }
    lastPreset = preset;
    lastX = x;
    lastY = y;
    lastZ = z;

    const cfg = FAR_LOD_CONFIG[preset] ?? FAR_LOD_CONFIG.high;
    const detailCull = cfg.detailCullDistance;
    const lowTownCull = cfg.lowTownCullDistance;
    const skylineMinY = cfg.skylineMinCenterY;
    const noCulling = !Number.isFinite(detailCull) && !Number.isFinite(lowTownCull);

    let culled = 0;
    for (let i = 0; i < entries.length; i++) {
      const entry = entries[i];
      if (noCulling) {
        entry.mesh.visible = true;
        continue;
      }
      const dx = entry.cx - x;
      const dy = entry.cy - y;
      const dz = entry.cz - z;
      const nearDist = Math.sqrt(dx * dx + dy * dy + dz * dz) - entry.radius;
      const shouldCull =
        entry.tier === 'detail'
          ? nearDist > detailCull
          : entry.cy < skylineMinY && nearDist > lowTownCull;
      entry.mesh.visible = !shouldCull;
      if (shouldCull) culled++;
    }
    culledCount = culled;
    return { culled, total: entries.length };
  }

  function reset() {
    for (let i = 0; i < entries.length; i++) {
      entries[i].mesh.visible = true;
    }
    lastPreset = null;
    lastSoftwareRenderer = null;
    lastX = Number.NaN;
    lastY = Number.NaN;
    lastZ = Number.NaN;
    culledCount = 0;
  }

  return {
    update,
    reset,
    get total() {
      return entries.length;
    },
    get culled() {
      return culledCount;
    },
  };
}

const MIRADOR_NORTH_Z = -489.96;
const MIRADOR_DECK_Y = 18.9;
const MIRADOR_PORTAL_HALF_W = 3.88;
const MIRADOR_FLANK_GAP_MAX = 1.5;
const MIRADOR_FLANK_GAP_EPS = 0.02;
const CASTLE_CORRIDOR_HALF_X = 95;
const CASTLE_CORRIDOR_NORTH_Z = -505;

function splitMiradorNorthRailBarGeometry(geometry, portalHalfW) {
  const pos = geometry?.getAttribute?.('position');
  if (!pos || pos.count < 3) return 0;
  const index = geometry.getIndex();
  const triCount = index ? Math.floor(index.count / 3) : Math.floor(pos.count / 3);
  const spanningTris = [];

  for (let t = 0; t < triCount; t++) {
    const i0 = index ? index.getX(t * 3) : t * 3;
    const i1 = index ? index.getX(t * 3 + 1) : t * 3 + 1;
    const i2 = index ? index.getX(t * 3 + 2) : t * 3 + 2;
    const y0 = pos.getY(i0);
    const y1 = pos.getY(i1);
    const y2 = pos.getY(i2);
    if (y0 < 19.2 || y0 > 20.1 || y1 < 19.2 || y1 > 20.1 || y2 < 19.2 || y2 > 20.1) {
      continue;
    }
    const z0 = pos.getZ(i0);
    const z1 = pos.getZ(i1);
    const z2 = pos.getZ(i2);
    if (z0 < -490.2 || z0 > -489.7 || z1 < -490.2 || z1 > -489.7 || z2 < -490.2 || z2 > -489.7) {
      continue;
    }
    const x0 = pos.getX(i0);
    const x1 = pos.getX(i1);
    const x2 = pos.getX(i2);
    if (Math.min(x0, x1, x2) < -10 && Math.max(x0, x1, x2) > 10) {
      spanningTris.push([t, i0, i1, i2]);
    }
  }
  if (spanningTris.length === 0) {
    // Also close any flanking gap on already-split Mirador north horizontal rail bars
    // whose inner ends sit in (portalHalfW, portalHalfW + MIRADOR_FLANK_GAP_MAX].
    let extendedVerts = 0;
    const maxFlankX = portalHalfW + MIRADOR_FLANK_GAP_MAX;
    for (let i = 0; i < pos.count; i++) {
      const vy = pos.getY(i);
      if (vy < 19.2 || vy > 20.1) continue;
      const vz = pos.getZ(i);
      if (vz < -490.2 || vz > -489.7) continue;
      const vx = pos.getX(i);
      if (vx >= -maxFlankX && vx < -portalHalfW - MIRADOR_FLANK_GAP_EPS) {
        pos.setX(i, -portalHalfW);
        extendedVerts += 1;
      } else if (vx > portalHalfW + MIRADOR_FLANK_GAP_EPS && vx <= maxFlankX) {
        pos.setX(i, portalHalfW);
        extendedVerts += 1;
      }
    }
    if (extendedVerts > 0) {
      pos.needsUpdate = true;
      geometry.computeBoundingBox();
      geometry.computeBoundingSphere();
    }
    return extendedVerts;
  }

  // Clone vertices that need clamped X copies (-portalHalfW for left run, +portalHalfW for right run).
  const oldCount = pos.count;
  const extraVerts = [];
  const leftCloneMap = new Map();
  const rightCloneMap = new Map();
  const getClonedIndex = (origIdx, targetX, map) => {
    let cloned = map.get(origIdx);
    if (cloned === undefined) {
      cloned = oldCount + extraVerts.length;
      extraVerts.push({ origIdx, targetX });
      map.set(origIdx, cloned);
    }
    return cloned;
  };

  const newIndices = index
    ? Array.from(index.array)
    : Array.from({ length: pos.count }, (_, i) => i);
  for (const [t, i0, i1, i2] of spanningTris) {
    const verts = [i0, i1, i2];
    const leftTri = verts.map((vi) =>
      pos.getX(vi) > 0 ? getClonedIndex(vi, -portalHalfW, leftCloneMap) : vi,
    );
    const rightTri = verts.map((vi) =>
      pos.getX(vi) < 0 ? getClonedIndex(vi, portalHalfW, rightCloneMap) : vi,
    );
    newIndices[t * 3] = leftTri[0];
    newIndices[t * 3 + 1] = leftTri[1];
    newIndices[t * 3 + 2] = leftTri[2];
    newIndices.push(rightTri[0], rightTri[1], rightTri[2]);
  }

  const nextCount = oldCount + extraVerts.length;
  for (const [attrName, attr] of Object.entries(geometry.attributes)) {
    const itemSize = attr.itemSize;
    const TypedArrayCtor = attr.array.constructor;
    const nextArray = new TypedArrayCtor(nextCount * itemSize);
    nextArray.set(attr.array);
    for (let i = 0; i < extraVerts.length; i++) {
      const { origIdx, targetX } = extraVerts[i];
      const dstBase = (oldCount + i) * itemSize;
      const srcBase = origIdx * itemSize;
      for (let k = 0; k < itemSize; k++) {
        nextArray[dstBase + k] = attr.array[srcBase + k];
      }
      if (attrName === 'position') {
        nextArray[dstBase] = targetX;
      }
    }
    geometry.setAttribute(
      attrName,
      new THREE.BufferAttribute(nextArray, itemSize, attr.normalized),
    );
  }

  const IndexCtor = nextCount > 65535 ? Uint32Array : Uint16Array;
  geometry.setIndex(new THREE.BufferAttribute(new IndexCtor(newIndices), 1));
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  return spanningTris.length;
}

function isInstancedMeshGroup(node) {
  return node.isGroup && node.children.length > 0 && node.children.every((c) => c.isInstancedMesh);
}

function computeInstancedGroupLocalBounds(groupMeshes, targetBox) {
  targetBox.makeEmpty();
  for (let i = 0; i < groupMeshes.length; i++) {
    const geo = groupMeshes[i].geometry;
    if (!geo) continue;
    if (!geo.boundingBox) geo.computeBoundingBox();
    if (geo.boundingBox && !geo.boundingBox.isEmpty()) {
      targetBox.union(geo.boundingBox);
    }
  }
  return targetBox;
}

function removeInstancedEntries(containerNode, groupMeshes, removedIndices) {
  const count = groupMeshes[0]?.count ?? 0;
  const keepCount = count - removedIndices.size;
  if (keepCount <= 0) {
    for (let m = 0; m < groupMeshes.length; m++) {
      groupMeshes[m].count = 0;
      groupMeshes[m].instanceMatrix.needsUpdate = true;
    }
    if (containerNode.parent) {
      containerNode.parent.remove(containerNode);
    }
    return;
  }
  const tmpMat = new THREE.Matrix4();
  for (let m = 0; m < groupMeshes.length; m++) {
    const im = groupMeshes[m];
    let writeIdx = 0;
    for (let i = 0; i < count; i++) {
      if (removedIndices.has(i)) continue;
      if (writeIdx !== i) {
        im.getMatrixAt(i, tmpMat);
        im.setMatrixAt(writeIdx, tmpMat);
      }
      writeIdx += 1;
    }
    im.count = keepCount;
    im.instanceMatrix.needsUpdate = true;
  }
}

function scaleRailEntryX(entry, anchorX, ratio) {
  if (!entry.groupMeshes) {
    const { node } = entry;
    node.position.x = anchorX + (node.position.x - anchorX) * ratio;
    node.scale.x *= ratio;
    node.updateMatrix();
    return;
  }
  const { groupMeshes, instanceIndex } = entry;
  const instMat = new THREE.Matrix4();
  const pos = new THREE.Vector3();
  const quat = new THREE.Quaternion();
  const scale = new THREE.Vector3();
  for (let m = 0; m < groupMeshes.length; m++) {
    const im = groupMeshes[m];
    im.getMatrixAt(instanceIndex, instMat);
    instMat.decompose(pos, quat, scale);
    pos.x = anchorX + (pos.x - anchorX) * ratio;
    scale.x *= ratio;
    instMat.compose(pos, quat, scale);
    im.setMatrixAt(instanceIndex, instMat);
    im.instanceMatrix.needsUpdate = true;
  }
}

/**
 * Opens the centered north portal (x in [-3.88, +3.88]) in the Mirador de las
 * Estrellas railing to match gothic-viaduct-north outer parapets, closes any
 * flanking baluster gap at the viaduct abutments, and removes outer northern
 * CocoSpire instances inside the Gothic castle corridor before static batching,
 * without modifying ciudad.glb.
 */
export function clearGothicCastleCorridor(city) {
  let trimmedRails = 0;
  let clearedSpires = 0;
  let splitRailTris = 0;
  if (!city) return { trimmedRails, clearedSpires, splitRailTris };

  city.updateMatrixWorld(true);
  const blockingSpires = [];
  const blockingInstancedSpires = [];
  const railNodes = [];
  const bounds = new THREE.Box3();
  const localBox = new THREE.Box3();
  const instMat = new THREE.Matrix4();
  const worldMat = new THREE.Matrix4();
  const worldPos = new THREE.Vector3();
  const handledInstanced = new Set();

  city.traverse((node) => {
    if (node === city || !node.visible) return;
    if (handledInstanced.has(node)) return;

    if (isInstancedMeshGroup(node) || node.isInstancedMesh) {
      const groupMeshes = node.isGroup ? node.children : [node];
      for (let m = 0; m < groupMeshes.length; m++) handledInstanced.add(groupMeshes[m]);
      const count = groupMeshes[0]?.count ?? 0;
      if (count <= 0) return;

      computeInstancedGroupLocalBounds(groupMeshes, localBox);
      const removedSpires = new Set();
      for (let i = 0; i < count; i++) {
        groupMeshes[0].getMatrixAt(i, instMat);
        worldMat.multiplyMatrices(node.matrixWorld, instMat);
        worldPos.setFromMatrixPosition(worldMat);
        const { x, y, z } = worldPos;

        if (Math.abs(y - MIRADOR_DECK_Y) < 0.25 && Math.abs(z - MIRADOR_NORTH_Z) < 0.5) {
          if (!localBox.isEmpty()) {
            bounds.copy(localBox).applyMatrix4(worldMat);
            const minX = bounds.min.x;
            const maxX = bounds.max.x;
            const span = maxX - minX;
            if (span > 0.05) {
              railNodes.push({ groupMeshes, instanceIndex: i, minX, maxX, span });
            }
          }
          continue;
        }

        if (
          Math.abs(y - -20) < 1.0 &&
          z <= CASTLE_CORRIDOR_NORTH_Z &&
          Math.abs(x) <= CASTLE_CORRIDOR_HALF_X
        ) {
          removedSpires.add(i);
        }
      }
      if (removedSpires.size > 0) {
        blockingInstancedSpires.push({ node, groupMeshes, removedSpires });
      }
      return;
    }

    const { x, y, z } = node.position;

    // 1. Collect Mirador de las Estrellas north railing run nodes for bounds-aware trimming.
    if (
      Math.abs(y - MIRADOR_DECK_Y) < 0.25 &&
      Math.abs(z - MIRADOR_NORTH_Z) < 0.5 &&
      (node.isGroup || node.isMesh)
    ) {
      bounds.setFromObject(node);
      if (!bounds.isEmpty()) {
        const minX = bounds.min.x;
        const maxX = bounds.max.x;
        const span = maxX - minX;
        if (span > 0.05) {
          railNodes.push({ node, minX, maxX, span });
        }
      }
      return;
    }

    // 2. Remove blocking northern CocoSpire instances rooted on the abyss plane (y = -20) in the castle corridor.
    if (
      Math.abs(y - -20) < 1.0 &&
      z <= CASTLE_CORRIDOR_NORTH_Z &&
      Math.abs(x) <= CASTLE_CORRIDOR_HALF_X &&
      (node.isGroup || node.isMesh)
    ) {
      blockingSpires.push(node);
      return;
    }

    // 3. Split the continuous horizontal Mirador north rail bars inside City_Static_Consolidated across [-3.88, +3.88].
    if (node.isMesh && node.geometry && x === 0 && y === 0 && z === 0) {
      splitRailTris += splitMiradorNorthRailBarGeometry(node.geometry, MIRADOR_PORTAL_HALF_W);
    }
  });

  // Trim any railing run whose world-X bounds overlap (-MIRADOR_PORTAL_HALF_W, +MIRADOR_PORTAL_HALF_W),
  // and track the closest west/east flanking runs to close any abutment gap cleanly.
  let trimmedWest = false;
  let trimmedEast = false;
  let closestWest = null;
  let closestEast = null;
  for (const entry of railNodes) {
    const { minX, maxX, span } = entry;
    const overlapsPortal =
      maxX > -MIRADOR_PORTAL_HALF_W + 1e-4 && minX < MIRADOR_PORTAL_HALF_W - 1e-4;
    if (overlapsPortal) {
      if ((minX + maxX) * 0.5 < 0) {
        const targetSpan = Math.max(0.5, -MIRADOR_PORTAL_HALF_W - minX);
        scaleRailEntryX(entry, minX, targetSpan / span);
        trimmedRails += 1;
        trimmedWest = true;
      } else {
        const targetSpan = Math.max(0.5, maxX - MIRADOR_PORTAL_HALF_W);
        scaleRailEntryX(entry, maxX, targetSpan / span);
        trimmedRails += 1;
        trimmedEast = true;
      }
      continue;
    }

    if (maxX <= -MIRADOR_PORTAL_HALF_W + 1e-4) {
      const gap = -MIRADOR_PORTAL_HALF_W - maxX;
      if (!closestWest || gap < closestWest.gap) {
        closestWest = { ...entry, gap };
      }
    } else if (minX >= MIRADOR_PORTAL_HALF_W - 1e-4) {
      const gap = minX - MIRADOR_PORTAL_HALF_W;
      if (!closestEast || gap < closestEast.gap) {
        closestEast = { ...entry, gap };
      }
    }
  }

  if (
    !trimmedWest &&
    closestWest &&
    closestWest.gap > MIRADOR_FLANK_GAP_EPS &&
    closestWest.gap <= MIRADOR_FLANK_GAP_MAX
  ) {
    const { minX, span } = closestWest;
    const targetSpan = -MIRADOR_PORTAL_HALF_W - minX;
    scaleRailEntryX(closestWest, minX, targetSpan / span);
    trimmedRails += 1;
  }
  if (
    !trimmedEast &&
    closestEast &&
    closestEast.gap > MIRADOR_FLANK_GAP_EPS &&
    closestEast.gap <= MIRADOR_FLANK_GAP_MAX
  ) {
    const { maxX, span } = closestEast;
    const targetSpan = maxX - MIRADOR_PORTAL_HALF_W;
    scaleRailEntryX(closestEast, maxX, targetSpan / span);
    trimmedRails += 1;
  }

  for (const node of blockingSpires) {
    const parent = node.parent;
    if (!parent) continue;
    parent.remove(node);
    clearedSpires += 1;
  }
  for (const { node, groupMeshes, removedSpires } of blockingInstancedSpires) {
    removeInstancedEntries(node, groupMeshes, removedSpires);
    clearedSpires += removedSpires.size;
  }

  if (trimmedRails > 0 || clearedSpires > 0 || splitRailTris > 0) {
    city.updateMatrixWorld(true);
  }
  return { trimmedRails, clearedSpires, splitRailTris };
}

const MIRADOR_WEST_X = -215.96;
const MIRADOR_WEST_DECK_Y = 8.1;
const WIZARDING_GATEWAY_NORTH_Z = -223.2;
const WIZARDING_GATEWAY_SOUTH_Z = -218.8;
const WIZARDING_GATEWAY_CENTER_Z = (WIZARDING_GATEWAY_NORTH_Z + WIZARDING_GATEWAY_SOUTH_Z) * 0.5;
const WIZARDING_GATEWAY_INTERIOR_MARGIN = 0.25;

function splitMiradorWestRailBarGeometry(geometry, northZ, southZ) {
  const pos = geometry?.getAttribute?.('position');
  if (!pos || pos.count < 3) return 0;
  const index = geometry.getIndex();
  const triCount = index ? Math.floor(index.count / 3) : Math.floor(pos.count / 3);
  const spanningTris = [];

  for (let t = 0; t < triCount; t++) {
    const i0 = index ? index.getX(t * 3) : t * 3;
    const i1 = index ? index.getX(t * 3 + 1) : t * 3 + 1;
    const i2 = index ? index.getX(t * 3 + 2) : t * 3 + 2;
    const y0 = pos.getY(i0);
    const y1 = pos.getY(i1);
    const y2 = pos.getY(i2);
    if (y0 < 8.3 || y0 > 9.3 || y1 < 8.3 || y1 > 9.3 || y2 < 8.3 || y2 > 9.3) {
      continue;
    }
    const x0 = pos.getX(i0);
    const x1 = pos.getX(i1);
    const x2 = pos.getX(i2);
    if (
      x0 < MIRADOR_WEST_X - 0.3 ||
      x0 > MIRADOR_WEST_X + 0.3 ||
      x1 < MIRADOR_WEST_X - 0.3 ||
      x1 > MIRADOR_WEST_X + 0.3 ||
      x2 < MIRADOR_WEST_X - 0.3 ||
      x2 > MIRADOR_WEST_X + 0.3
    ) {
      continue;
    }
    const z0 = pos.getZ(i0);
    const z1 = pos.getZ(i1);
    const z2 = pos.getZ(i2);
    if (Math.min(z0, z1, z2) < northZ && Math.max(z0, z1, z2) > southZ) {
      spanningTris.push([t, i0, i1, i2]);
    }
  }
  if (spanningTris.length === 0) return 0;

  // Clone vertices that need clamped Z copies (southZ for south run, northZ for north run).
  const oldCount = pos.count;
  const extraVerts = [];
  const southCloneMap = new Map();
  const northCloneMap = new Map();
  const getClonedIndex = (origIdx, targetZ, map) => {
    let cloned = map.get(origIdx);
    if (cloned === undefined) {
      cloned = oldCount + extraVerts.length;
      extraVerts.push({ origIdx, targetZ });
      map.set(origIdx, cloned);
    }
    return cloned;
  };

  const newIndices = index
    ? Array.from(index.array)
    : Array.from({ length: pos.count }, (_, i) => i);
  for (const [t, i0, i1, i2] of spanningTris) {
    const verts = [i0, i1, i2];
    const southTri = verts.map((vi) =>
      pos.getZ(vi) < WIZARDING_GATEWAY_CENTER_Z ? getClonedIndex(vi, southZ, southCloneMap) : vi,
    );
    const northTri = verts.map((vi) =>
      pos.getZ(vi) > WIZARDING_GATEWAY_CENTER_Z ? getClonedIndex(vi, northZ, northCloneMap) : vi,
    );
    newIndices[t * 3] = southTri[0];
    newIndices[t * 3 + 1] = southTri[1];
    newIndices[t * 3 + 2] = southTri[2];
    newIndices.push(northTri[0], northTri[1], northTri[2]);
  }

  const nextCount = oldCount + extraVerts.length;
  for (const [attrName, attr] of Object.entries(geometry.attributes)) {
    const itemSize = attr.itemSize;
    const TypedArrayCtor = attr.array.constructor;
    const nextArray = new TypedArrayCtor(nextCount * itemSize);
    nextArray.set(attr.array);
    for (let i = 0; i < extraVerts.length; i++) {
      const { origIdx, targetZ } = extraVerts[i];
      const dstBase = (oldCount + i) * itemSize;
      const srcBase = origIdx * itemSize;
      for (let k = 0; k < itemSize; k++) {
        nextArray[dstBase + k] = attr.array[srcBase + k];
      }
      if (attrName === 'position') {
        nextArray[dstBase + 2] = targetZ;
      }
    }
    geometry.setAttribute(
      attrName,
      new THREE.BufferAttribute(nextArray, itemSize, attr.normalized),
    );
  }

  const IndexCtor = nextCount > 65535 ? Uint32Array : Uint16Array;
  geometry.setIndex(new THREE.BufferAttribute(new IndexCtor(newIndices), 1));
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  return spanningTris.length;
}

/**
 * Opens the 4.40 m west gateway (z in [-223.20, -218.80], north [218.80, 223.20])
 * in the Mirador del Café Oeste railing before static batching so wizarding-gateway-east
 * is unobstructed without modifying ciudad.glb. Safe no-op once ciudad.glb is rebuilt.
 */
export function clearWizardingGatewayCorridor(city) {
  let removedRails = 0;
  let splitRailTris = 0;
  if (!city) return { removedRails, splitRailTris };

  city.updateMatrixWorld(true);
  const blockingRails = [];
  const blockingInstancedRails = [];
  const bounds = new THREE.Box3();
  const localBox = new THREE.Box3();
  const instMat = new THREE.Matrix4();
  const worldMat = new THREE.Matrix4();
  const worldPos = new THREE.Vector3();
  const handledInstanced = new Set();
  const interiorNorthZ = WIZARDING_GATEWAY_NORTH_Z + WIZARDING_GATEWAY_INTERIOR_MARGIN;
  const interiorSouthZ = WIZARDING_GATEWAY_SOUTH_Z - WIZARDING_GATEWAY_INTERIOR_MARGIN;

  city.traverse((node) => {
    if (node === city || !node.visible) return;
    if (handledInstanced.has(node)) return;

    if (isInstancedMeshGroup(node) || node.isInstancedMesh) {
      const groupMeshes = node.isGroup ? node.children : [node];
      for (let m = 0; m < groupMeshes.length; m++) handledInstanced.add(groupMeshes[m]);
      const count = groupMeshes[0]?.count ?? 0;
      if (count <= 0) return;

      computeInstancedGroupLocalBounds(groupMeshes, localBox);
      const removedIndices = new Set();
      for (let i = 0; i < count; i++) {
        groupMeshes[0].getMatrixAt(i, instMat);
        worldMat.multiplyMatrices(node.matrixWorld, instMat);
        worldPos.setFromMatrixPosition(worldMat);
        const { x, y, z } = worldPos;

        if (Math.abs(x - MIRADOR_WEST_X) < 0.5 && Math.abs(y - MIRADOR_WEST_DECK_Y) < 0.25) {
          if (!localBox.isEmpty()) {
            bounds.copy(localBox).applyMatrix4(worldMat);
            if (bounds.min.z < interiorSouthZ && bounds.max.z > interiorNorthZ) {
              removedIndices.add(i);
            }
          } else if (z > interiorNorthZ && z < -216.0) {
            removedIndices.add(i);
          }
        }
      }
      if (removedIndices.size > 0) {
        blockingInstancedRails.push({ node, groupMeshes, removedIndices });
      }
      return;
    }

    const { x, y, z } = node.position;

    // 1. Remove west-edge Mirador railing run instances intersecting the gateway opening interior.
    if (
      Math.abs(x - MIRADOR_WEST_X) < 0.5 &&
      Math.abs(y - MIRADOR_WEST_DECK_Y) < 0.25 &&
      (node.isGroup || node.isMesh)
    ) {
      bounds.setFromObject(node);
      if (!bounds.isEmpty()) {
        if (bounds.min.z < interiorSouthZ && bounds.max.z > interiorNorthZ) {
          blockingRails.push(node);
          return;
        }
      } else if (z > interiorNorthZ && z < -216.0) {
        blockingRails.push(node);
        return;
      }
    }

    // 2. Split continuous horizontal Mirador west rail bars inside City_Static_Consolidated across [-223.20, -218.80].
    if (node.isMesh && node.geometry && x === 0 && y === 0 && z === 0) {
      splitRailTris += splitMiradorWestRailBarGeometry(
        node.geometry,
        WIZARDING_GATEWAY_NORTH_Z,
        WIZARDING_GATEWAY_SOUTH_Z,
      );
    }
  });

  for (const node of blockingRails) {
    const parent = node.parent;
    if (!parent) continue;
    parent.remove(node);
    removedRails += 1;
  }
  for (const { node, groupMeshes, removedIndices } of blockingInstancedRails) {
    removeInstancedEntries(node, groupMeshes, removedIndices);
    removedRails += removedIndices.size;
  }

  if (removedRails > 0 || splitRailTris > 0) {
    city.updateMatrixWorld(true);
  }
  return { removedRails, splitRailTris };
}

export const INTERIOR_ZONE_FILL = 0.45;

export function createMoodAtmosphereController({
  scene,
  renderer = null,
  hemiLight,
  personalLight,
  keyLight = null,
  rimVioletLight = null,
  rimAquaLight = null,
  accentLight = null,
  sky = null,
  getParticles = null,
  altitudeFogStrength,
  updateAtmosphericFogUniforms,
  sharedFogUniforms,
}) {
  const scratchColor = new THREE.Color();
  let zoneFill = 0;
  let bloomStrengthScale = BASELINE_ATMOSPHERE.bloom.strengthScale;
  let bloomRadiusScale = BASELINE_ATMOSPHERE.bloom.radiusScale;
  let bloomThresholdOffset = BASELINE_ATMOSPHERE.bloom.thresholdOffset;
  let bloomMinThreshold = BASELINE_ATMOSPHERE.bloom.minThreshold;
  let exposure = BASELINE_ATMOSPHERE.exposure;
  let envIntensityScale = BASELINE_ATMOSPHERE.environmentIntensityScale;

  const hemiSkyColor = new THREE.Color(BASELINE_ATMOSPHERE.hemiSkyColor);
  const hemiGroundColor = new THREE.Color(BASELINE_ATMOSPHERE.hemiGroundColor);
  let hemiIntensity = BASELINE_ATMOSPHERE.hemiIntensity;
  const personalColor = new THREE.Color(BASELINE_ATMOSPHERE.personalColor);
  let personalIntensity = BASELINE_ATMOSPHERE.personalIntensity;
  let personalDistance = BASELINE_ATMOSPHERE.personalDistance;
  let personalDecay = BASELINE_ATMOSPHERE.personalDecay;

  const keyColor = new THREE.Color(BASELINE_ATMOSPHERE.keyColor);
  let keyIntensity = BASELINE_ATMOSPHERE.keyIntensity;
  const rimVioletColor = new THREE.Color(BASELINE_ATMOSPHERE.rimVioletColor);
  let rimVioletIntensity = BASELINE_ATMOSPHERE.rimVioletIntensity;
  const rimAquaColor = new THREE.Color(BASELINE_ATMOSPHERE.rimAquaColor);
  let rimAquaIntensity = BASELINE_ATMOSPHERE.rimAquaIntensity;
  const accentColor = new THREE.Color(BASELINE_ATMOSPHERE.accentColor);
  let accentIntensity = BASELINE_ATMOSPHERE.accentIntensity;

  const skyColors = Object.fromEntries(
    SKY_UNIFORM_KEYS.map((k) => [k, new THREE.Color(BASELINE_ATMOSPHERE.sky[k])]),
  );
  const particleState = Object.fromEntries(
    PARTICLE_EMITTER_KEYS.map((k) => [k, { density: 1, opacity: 1 }]),
  );

  function computeZoneFill(player, targetMood, enclosed = false, preset = null) {
    if (!player || preset?.enclosed) return 0;
    const f = player.floor;
    const depthFill = Number.isFinite(f) ? Math.min(1, Math.max(0, (-0.2 - f) / 3.4)) : 0;
    if (targetMood === 'interior' || enclosed) {
      return Math.max(INTERIOR_ZONE_FILL, depthFill);
    }
    return depthFill;
  }

  function applyBloom(bloomPass, graphics) {
    if (!bloomPass) return;
    const rawStrength = graphics?.bloomStrength ?? graphics?.strength;
    const rawRadius = graphics?.bloomRadius ?? graphics?.radius;
    const rawThreshold = graphics?.bloomThreshold ?? graphics?.threshold;
    const bs = Number.isFinite(rawStrength) ? rawStrength : 0.095;
    const br = Number.isFinite(rawRadius) ? rawRadius : 0.16;
    const bt = Number.isFinite(rawThreshold) ? rawThreshold : 1.6;
    bloomPass.strength = bs * bloomStrengthScale;
    bloomPass.radius = br * bloomRadiusScale;
    bloomPass.threshold = Math.max(bloomMinThreshold, bt + bloomThresholdOffset);
  }

  function applyParticles(graphics) {
    if (typeof getParticles !== 'function') return;
    const emitters = getParticles();
    if (!emitters) return;
    const userDensity = Number.isFinite(graphics?.particleDensity)
      ? Math.max(0, Math.min(1, graphics.particleDensity))
      : 1;

    const petals = emitters.petals;
    if (petals) {
      const ps = particleState.petals;
      const total = petals.geometry?.attributes?.position?.count ?? 0;
      if (total > 0) {
        petals.geometry.setDrawRange(0, scaleParticleCount(total, userDensity * ps.density));
      }
      if (petals.material?.uniforms?.uOpacity) {
        petals.material.uniforms.uOpacity.value = ps.opacity;
      }
    }

    for (const key of ['lanterns', 'fountainSparkles', 'fireflies', 'fireworks']) {
      const emitter = emitters[key];
      if (!emitter) continue;
      const ps = particleState[key];
      emitter.setDensity?.(userDensity * ps.density);
      emitter.setOpacityScale?.(ps.opacity);
    }
  }

  function applyExtendedOutputs(bloomPass, graphics) {
    const zf = Math.max(0, Math.min(1, zoneFill));
    if (hemiLight) {
      hemiLight.color.copy(hemiSkyColor);
      if (zf > 0) {
        const groundLiftScale = 1 + 0.75 * zf;
        const neutralFloor = 0.06 * zf;
        hemiLight.groundColor.setRGB(
          Math.min(1, hemiGroundColor.r * groundLiftScale + neutralFloor),
          Math.min(1, hemiGroundColor.g * groundLiftScale + neutralFloor),
          Math.min(1, hemiGroundColor.b * groundLiftScale + neutralFloor * 0.85),
        );
      } else {
        hemiLight.groundColor.copy(hemiGroundColor);
      }
      hemiLight.intensity = hemiIntensity + 0.22 * zf;
    }
    if (personalLight) {
      personalLight.color.copy(personalColor);
      personalLight.intensity = personalIntensity + 1.15 * zf;
      personalLight.distance = personalDistance + 14 * zf;
      personalLight.decay = Math.max(1.2, personalDecay - 0.5 * zf);
    }
    applyBloom(bloomPass, graphics);

    if (keyLight) {
      keyLight.color.copy(keyColor);
      keyLight.intensity = keyIntensity;
    }
    if (rimVioletLight) {
      rimVioletLight.color.copy(rimVioletColor);
      rimVioletLight.intensity = rimVioletIntensity;
    }
    if (rimAquaLight) {
      rimAquaLight.color.copy(rimAquaColor);
      rimAquaLight.intensity = rimAquaIntensity;
    }
    if (accentLight) {
      accentLight.color.copy(accentColor);
      accentLight.intensity = accentIntensity;
    }
    if (renderer) {
      renderer.toneMappingExposure = exposure;
    }
    if (scene && Number.isFinite(graphics?.environmentIntensity)) {
      scene.environmentIntensity = graphics.environmentIntensity * envIntensityScale;
    }
    const skyUniforms = sky?.material?.uniforms;
    if (skyUniforms) {
      for (let i = 0; i < SKY_UNIFORM_KEYS.length; i++) {
        const k = SKY_UNIFORM_KEYS[i];
        skyUniforms[k]?.value?.copy?.(skyColors[k]);
      }
    }
    applyParticles(graphics);
  }

  return {
    reset(bloomPass, graphics) {
      zoneFill = 0;
      bloomStrengthScale = BASELINE_ATMOSPHERE.bloom.strengthScale;
      bloomRadiusScale = BASELINE_ATMOSPHERE.bloom.radiusScale;
      bloomThresholdOffset = BASELINE_ATMOSPHERE.bloom.thresholdOffset;
      bloomMinThreshold = BASELINE_ATMOSPHERE.bloom.minThreshold;
      exposure = BASELINE_ATMOSPHERE.exposure;
      envIntensityScale = BASELINE_ATMOSPHERE.environmentIntensityScale;
      hemiSkyColor.setHex(BASELINE_ATMOSPHERE.hemiSkyColor);
      hemiGroundColor.setHex(BASELINE_ATMOSPHERE.hemiGroundColor);
      hemiIntensity = BASELINE_ATMOSPHERE.hemiIntensity;
      personalColor.setHex(BASELINE_ATMOSPHERE.personalColor);
      personalIntensity = BASELINE_ATMOSPHERE.personalIntensity;
      personalDistance = BASELINE_ATMOSPHERE.personalDistance;
      personalDecay = BASELINE_ATMOSPHERE.personalDecay;
      keyColor.setHex(BASELINE_ATMOSPHERE.keyColor);
      keyIntensity = BASELINE_ATMOSPHERE.keyIntensity;
      rimVioletColor.setHex(BASELINE_ATMOSPHERE.rimVioletColor);
      rimVioletIntensity = BASELINE_ATMOSPHERE.rimVioletIntensity;
      rimAquaColor.setHex(BASELINE_ATMOSPHERE.rimAquaColor);
      rimAquaIntensity = BASELINE_ATMOSPHERE.rimAquaIntensity;
      accentColor.setHex(BASELINE_ATMOSPHERE.accentColor);
      accentIntensity = BASELINE_ATMOSPHERE.accentIntensity;
      for (let i = 0; i < SKY_UNIFORM_KEYS.length; i++) {
        const k = SKY_UNIFORM_KEYS[i];
        skyColors[k].setHex(BASELINE_ATMOSPHERE.sky[k]);
      }
      for (let i = 0; i < PARTICLE_EMITTER_KEYS.length; i++) {
        const k = PARTICLE_EMITTER_KEYS[i];
        particleState[k].density = 1;
        particleState[k].opacity = 1;
      }
      applyExtendedOutputs(bloomPass, graphics);
    },
    sync(bloomPass, graphics) {
      applyExtendedOutputs(bloomPass, graphics);
    },
    step(targetMood, player, cameraDir, fogStep, bloomPass, graphics, options = null) {
      const t = THREE.MathUtils.clamp(fogStep || 0, 0, 1);
      const preset = getZoneAtmospherePreset(targetMood);
      const fogTarget = resolveMoodFogTarget({ mood: targetMood, player, cameraDir });
      updateAtmosphericFogUniforms(sharedFogUniforms, targetMood, t, scene.fog, fogTarget.density);
      altitudeFogStrength.value += (fogTarget.altitudeStrength - altitudeFogStrength.value) * t;
      zoneFill +=
        (computeZoneFill(player, targetMood, Boolean(options?.enclosed), preset) - zoneFill) * t;

      bloomStrengthScale += (preset.bloom.strengthScale - bloomStrengthScale) * t;
      bloomRadiusScale += (preset.bloom.radiusScale - bloomRadiusScale) * t;
      bloomThresholdOffset += (preset.bloom.thresholdOffset - bloomThresholdOffset) * t;
      bloomMinThreshold += (preset.bloom.minThreshold - bloomMinThreshold) * t;
      exposure += (preset.exposure - exposure) * t;
      envIntensityScale += (preset.environmentIntensityScale - envIntensityScale) * t;

      hemiSkyColor.lerp(scratchColor.setHex(preset.lights.hemiSkyColor), t);
      hemiGroundColor.lerp(scratchColor.setHex(preset.lights.hemiGroundColor), t);
      hemiIntensity += (preset.lights.hemiIntensity - hemiIntensity) * t;
      personalColor.lerp(scratchColor.setHex(preset.lights.personalColor), t);
      personalIntensity += (preset.lights.personalIntensity - personalIntensity) * t;
      personalDistance += (preset.lights.personalDistance - personalDistance) * t;
      personalDecay += (preset.lights.personalDecay - personalDecay) * t;

      keyColor.lerp(scratchColor.setHex(preset.lights.keyColor), t);
      keyIntensity += (preset.lights.keyIntensity - keyIntensity) * t;
      rimVioletColor.lerp(scratchColor.setHex(preset.lights.rimVioletColor), t);
      rimVioletIntensity += (preset.lights.rimVioletIntensity - rimVioletIntensity) * t;
      rimAquaColor.lerp(scratchColor.setHex(preset.lights.rimAquaColor), t);
      rimAquaIntensity += (preset.lights.rimAquaIntensity - rimAquaIntensity) * t;
      accentColor.lerp(scratchColor.setHex(preset.lights.accentColor), t);
      accentIntensity += (preset.lights.accentIntensity - accentIntensity) * t;

      for (let i = 0; i < SKY_UNIFORM_KEYS.length; i++) {
        const k = SKY_UNIFORM_KEYS[i];
        skyColors[k].lerp(scratchColor.setHex(preset.sky[k]), t);
      }
      for (let i = 0; i < PARTICLE_EMITTER_KEYS.length; i++) {
        const k = PARTICLE_EMITTER_KEYS[i];
        const targetP = preset.particles[k];
        particleState[k].density += (targetP.density - particleState[k].density) * t;
        particleState[k].opacity += (targetP.opacity - particleState[k].opacity) * t;
      }

      applyExtendedOutputs(bloomPass, graphics);
    },
  };
}
