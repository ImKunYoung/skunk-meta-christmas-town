import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import draco3d from 'draco3dgltf';
import * as THREE from 'three';
import {
  buildGlb,
  CALIBRATED_EMISSIVE_PALETTE,
  calibrateCityGlbEmissives,
  classifyGltfMaterial,
  DEFAULT_STATIC_WELD_GRID_STEP,
  getNodeInstanceCount,
  getNodeInstanceTransforms,
  getStaticWeldGridStep,
  inspectGlb,
  isFlatShadedPrimitive,
  optimizeCityGlbBuffer,
  parseGlb,
  partitionMergedGeometryBySpatialGrid,
  pruneDegenerateTriangles,
  sanitizeVertexNormals,
  THIN_TRIM_WELD_GRID_STEP,
  weldPositions,
} from '../scripts/optimize-city-glb.js';
import district from '../shared/district.json' with { type: 'json' };
import {
  applyAltitudeFogToCity,
  applyCityRim,
  CITY_TRIPLANAR_CACHE_KEY,
  CITY_TRIPLANAR_MIN_ROUGHNESS,
  CITY_TRIPLANAR_QUALITY,
  clearGothicCastleCorridor,
  clearWizardingGatewayCorridor,
  createCityFarLodController,
  disposeCityTriplanarLuts,
  getCityTriplanarLuts,
  getCityTriplanarLutsAsync,
  hasCachedCityTriplanarLuts,
  isEligibleTriplanarMaterial,
  optimizeInstancingAsync,
  SHARED_CITY_TRIPLANAR_UNIFORMS,
  syncCityTriplanarQuality,
} from '../src/city-batching.js';
import { createCityPbrManager, resolveMaterialPbrSet } from '../src/city-pbr.js';
import { buildExpansionOverlays, createRuntimeBenches } from '../src/expansion-overlays.js';
import {
  applyFresnelRimToObject,
  buildFresnelRimCacheKey,
  FRESNEL_RIM_PRESETS,
} from '../src/fresnel-rim.js';
import {
  buildGothicCastleModules,
  GOTHIC_DRAW_CALL_CEILING,
  GOTHIC_MATERIAL_CEILING,
  GOTHIC_MODULE_KINDS,
  GOTHIC_TRIANGLE_CEILING,
} from '../src/gothic-castle-modules.js';
import { GRAPHICS_PRESETS } from '../src/graphics.js';
import {
  applyOrganicFoliageShaders,
  classifyOrganicMaterial,
  isOrganicFoliageDetailEnabled,
  ORGANIC_FOLIAGE_CACHE_KEY,
  ORGANIC_FOLIAGE_QUALITY,
  ORGANIC_PETAL_CACHE_KEY,
  SHARED_ORGANIC_FOLIAGE_UNIFORMS,
  syncOrganicFoliageQuality,
} from '../src/organic-foliage-shader.js';
import { freezeStaticMatrices } from '../src/world.js';
import { reconstructCiudadScene } from './helpers/ciudad-scene.js';
import { worldCounts } from './helpers/world-manifest.js';

const rootDir = new URL('../', import.meta.url);

test('optimizeInstancingAsync + freezeStaticMatrices spatially batch ciudad.glb into bounded BatchedMesh draw calls, prune scene graph, and freeze matrices', async () => {
  const { city, gltf } = reconstructCiudadScene();

  let initialNodes = 0;
  let initialMeshes = 0;
  city.traverse((obj) => {
    initialNodes++;
    if (obj.isMesh) initialMeshes += obj.isInstancedMesh ? obj.count : 1;
  });
  assert.ok(
    initialMeshes >= 7_000,
    `expected at least 7,000 static mesh instances in ciudad.glb, got ${initialMeshes}`,
  );
  assert.ok(
    initialNodes > 200 && gltf.nodes.length < 130,
    `expected compact GPU-instanced gltf.nodes (<130, got ${gltf.nodes.length}) and >200 scene objects before batching (got ${initialNodes})`,
  );

  await optimizeInstancingAsync(city);
  freezeStaticMatrices(city);

  let totalNodes = 0;
  let drawCallObjects = 0;
  let hiddenMeshes = 0;
  let totalInstances = 0;
  const batchedMeshes = [];

  city.traverse((obj) => {
    totalNodes++;
    assert.equal(
      obj.matrixAutoUpdate,
      false,
      `expected matrixAutoUpdate === false on ${obj.name || obj.type}`,
    );
    if (obj.isMesh) {
      if (!obj.visible) hiddenMeshes++;
      else drawCallObjects++;
    }
    if (obj.isBatchedMesh) {
      batchedMeshes.push(obj);
      totalInstances += obj.instanceCount;
      assert.equal(obj.frustumCulled, true, `expected frustumCulled === true on ${obj.name}`);
      assert.equal(
        obj.perObjectFrustumCulled,
        false,
        `expected perObjectFrustumCulled === false on ${obj.name}`,
      );
      assert.equal(
        obj.sortObjects,
        false,
        `expected sortObjects === false for opaque material on ${obj.name}`,
      );
      assert.ok(obj.boundingSphere !== null, `expected non-null boundingSphere on ${obj.name}`);
      assert.ok(
        Number.isFinite(obj.boundingSphere.radius) && obj.boundingSphere.radius >= 0,
        `expected valid boundingSphere radius on ${obj.name}`,
      );
    }
  });

  assert.ok(
    batchedMeshes.length > gltf.materials.length && batchedMeshes.length <= 500,
    `expected bounded spatially chunked BatchedMesh count in (${gltf.materials.length}, 500], got ${batchedMeshes.length}`,
  );
  assert.equal(drawCallObjects, batchedMeshes.length);
  assert.equal(
    totalNodes,
    batchedMeshes.length + 1,
    `expected ${batchedMeshes.length + 1} static nodes (1 root + ${batchedMeshes.length} BatchedMesh), got ${totalNodes}`,
  );
  assert.equal(hiddenMeshes, 0, 'expected zero hidden replaced meshes');
  assert.equal(
    totalInstances,
    initialMeshes,
    `expected all ${initialMeshes} static mesh instances preserved`,
  );

  city.updateMatrixWorld();
});

test('optimizeInstancingAsync handles transparent materials, mixed attribute layouts, fallback meshes, and non-identity root transforms', async () => {
  const root = new THREE.Group();
  root.position.set(10, 5, -3);

  const opaqueMat = new THREE.MeshStandardMaterial({ name: 'opaque', transparent: false });
  const glassMat = new THREE.MeshStandardMaterial({
    name: 'glass',
    transparent: true,
    opacity: 0.5,
  });

  // Indexed box with position+normal+uv
  const indexedGeo = new THREE.BoxGeometry(1, 1, 1);
  // Non-indexed geometry sharing the same opaqueMat (different attribute signature)
  const nonIndexedGeo = indexedGeo.toNonIndexed();

  const groupA = new THREE.Group();
  groupA.position.set(2, 3, 4);
  const meshA = new THREE.Mesh(indexedGeo, opaqueMat);
  meshA.position.set(1, 0, 0);
  groupA.add(meshA);

  const meshB = new THREE.Mesh(nonIndexedGeo, opaqueMat);
  meshB.position.set(-2, 1, 0);

  const meshGlass = new THREE.Mesh(indexedGeo, glassMat);
  meshGlass.position.set(0, 4, 0);

  // Fallback mesh: multi-material array cannot be batched and must keep its ancestor transform.
  const fallbackParent = new THREE.Group();
  fallbackParent.position.set(5, 6, 7);
  const fallbackMesh = new THREE.Mesh(indexedGeo, [opaqueMat, glassMat]);
  fallbackMesh.position.set(1, 2, 3);
  fallbackParent.add(fallbackMesh);

  root.add(groupA, meshB, meshGlass, fallbackParent);

  // Record expected world positions before batching.
  root.updateMatrixWorld(true);
  const expectedA = new THREE.Vector3().setFromMatrixPosition(meshA.matrixWorld);
  const expectedFallback = new THREE.Vector3().setFromMatrixPosition(fallbackMesh.matrixWorld);

  await optimizeInstancingAsync(root);
  freezeStaticMatrices(root);

  const batches = [];
  let fallbackFound = false;
  root.traverse((obj) => {
    assert.equal(obj.matrixAutoUpdate, false);
    if (obj.isBatchedMesh) batches.push(obj);
    if (obj === fallbackMesh) fallbackFound = true;
  });

  // 3 compatible buckets: (opaqueMat + indexed), (opaqueMat + non-indexed), (glassMat + indexed)
  assert.equal(batches.length, 3, `expected 3 BatchedMesh buckets, got ${batches.length}`);
  assert.equal(fallbackFound, true, 'fallback multi-material mesh must remain attached');
  assert.equal(groupA.parent, null, 'empty ancestor groupA must be pruned');
  assert.equal(fallbackParent.parent, root, 'ancestor of fallback mesh must be kept');

  const glassBatch = batches.find((b) => b.material === glassMat);
  assert.ok(glassBatch, 'expected glass BatchedMesh');
  assert.equal(
    glassBatch.sortObjects,
    true,
    'transparent BatchedMesh must keep sortObjects === true',
  );
  assert.equal(glassBatch.frustumCulled, true);
  assert.equal(glassBatch.perObjectFrustumCulled, false);

  const opaqueBatches = batches.filter((b) => b.material === opaqueMat);
  assert.equal(opaqueBatches.length, 2);
  for (const b of opaqueBatches) {
    assert.equal(b.sortObjects, false, 'opaque BatchedMesh must set sortObjects === false');
    assert.equal(b.frustumCulled, true);
    assert.equal(b.perObjectFrustumCulled, false);
    assert.ok(b.boundingSphere !== null);
  }

  // Verify world transform of batched meshA matches pre-batch world position.
  const indexedOpaqueBatch = opaqueBatches.find((b) => b.geometry.getIndex() !== null);
  const localMat = new THREE.Matrix4();
  indexedOpaqueBatch.getMatrixAt(0, localMat);
  const worldMat = new THREE.Matrix4().multiplyMatrices(indexedOpaqueBatch.matrixWorld, localMat);
  const actualA = new THREE.Vector3().setFromMatrixPosition(worldMat);
  assert.ok(
    actualA.distanceTo(expectedA) < 1e-5,
    `expected ${expectedA.toArray()}, got ${actualA.toArray()}`,
  );

  // Verify fallback mesh world transform is preserved.
  const actualFallback = new THREE.Vector3().setFromMatrixPosition(fallbackMesh.matrixWorld);
  assert.ok(actualFallback.distanceTo(expectedFallback) < 1e-5);
});

test('batched ciudad.glb skips per-frame CPU culling and _indirectTexture uploads across consecutive frames', async () => {
  const { city } = reconstructCiudadScene();
  await optimizeInstancingAsync(city);
  freezeStaticMatrices(city);

  const batches = [];
  city.traverse((obj) => {
    if (obj.isBatchedMesh) batches.push(obj);
  });
  assert.ok(
    batches.length > 73 && batches.length <= 500,
    `expected bounded spatially chunked BatchedMesh count in (73, 500], got ${batches.length}`,
  );

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(54, 16 / 9, 0.25, 1600);
  camera.position.set(16, 12, 130);
  camera.lookAt(0, 6, 0);
  camera.updateMatrixWorld(true);
  const mockRenderer = {};

  // Initial render populates draw parameters and uploads _indirectTexture once.
  for (const batch of batches) {
    batch.onBeforeRender(mockRenderer, scene, camera, batch.geometry, batch.material);
  }
  const initialVersions = batches.map((batch) => batch._indirectTexture.version);

  // Exercise consecutive frames (moving + stationary camera) and verify zero _indirectTexture uploads.
  for (let f = 0; f < 60; f++) {
    camera.position.x = 16 + Math.sin(f * 0.1) * 4;
    camera.updateMatrixWorld(true);
    for (const batch of batches) {
      batch.onBeforeRender(mockRenderer, scene, camera, batch.geometry, batch.material);
    }
  }
  for (let f = 0; f < 20; f++) {
    for (const batch of batches) {
      batch.onBeforeRender(mockRenderer, scene, camera, batch.geometry, batch.material);
    }
  }

  let totalVersionIncrements = 0;
  for (let i = 0; i < batches.length; i++) {
    const delta = batches[i]._indirectTexture.version - initialVersions[i];
    totalVersionIncrements += delta;
    assert.equal(
      delta,
      0,
      `expected zero _indirectTexture.version increments on ${batches[i].name}, got ${delta}`,
    );
  }
  assert.equal(
    totalVersionIncrements,
    0,
    `expected 0 total _indirectTexture uploads across consecutive frames, got ${totalVersionIncrements}`,
  );
});

test('spatially chunked ciudad.glb cuts submitted triangles by at least 55% in interior/edge viewpoints with bounded panoramic draw calls', async () => {
  const { city } = reconstructCiudadScene();
  await optimizeInstancingAsync(city);
  freezeStaticMatrices(city);

  const batches = [];
  city.traverse((obj) => {
    if (obj.isBatchedMesh) batches.push(obj);
  });

  const scene = new THREE.Scene();
  const initCam = new THREE.PerspectiveCamera(58, 16 / 9, 0.25, 1600);
  initCam.position.set(-13.4, 8.2, 21.5);
  initCam.lookAt(2.5, 11.4, -56);
  initCam.updateMatrixWorld(true);
  const mockRenderer = {};
  const batchTriangles = new Map();
  for (const batch of batches) {
    batch.onBeforeRender(mockRenderer, scene, initCam, batch.geometry, batch.material);
    let tris = 0;
    for (let i = 0; i < batch._multiDrawCount; i++) {
      tris += batch._multiDrawCounts[i] / 3;
    }
    batchTriangles.set(batch, tris);
  }

  const baselineTriangles = 2_045_648;
  const projScreenMatrix = new THREE.Matrix4();
  const frustum = new THREE.Frustum();

  function measureViewpoint({ pos, look, fov }) {
    const cam = new THREE.PerspectiveCamera(fov, 16 / 9, 0.25, 1600);
    cam.position.set(pos[0], pos[1], pos[2]);
    cam.lookAt(look[0], look[1], look[2]);
    cam.updateMatrixWorld(true);
    projScreenMatrix.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
    frustum.setFromProjectionMatrix(projScreenMatrix);
    let visibleTriangles = 0;
    let visibleDrawCalls = 0;
    for (const batch of batches) {
      if (frustum.intersectsObject(batch)) {
        visibleTriangles += batchTriangles.get(batch);
        visibleDrawCalls++;
      }
    }
    const reduction = 1 - visibleTriangles / baselineTriangles;
    return { visibleTriangles, visibleDrawCalls, reduction };
  }

  const culledViewpoints = [
    { name: 'Zocalo South', pos: [0, 2.54, -65], look: [0, 2.54, 35], fov: 65 },
    { name: 'East Alley', pos: [150, 4.34, -125], look: [250, 4.34, -125], fov: 65 },
    { name: 'Starlight Summit North', pos: [0, 20.54, -474], look: [0, 20.54, -574], fov: 65 },
  ];

  for (const vp of culledViewpoints) {
    const { visibleTriangles, reduction } = measureViewpoint(vp);
    assert.ok(
      reduction >= 0.55,
      `expected >= 55% triangle reduction in ${vp.name}, got ${(reduction * 100).toFixed(1)}% (${visibleTriangles.toLocaleString()} / ${baselineTriangles.toLocaleString()} tris)`,
    );
  }

  const panoramicViewpoints = [
    { name: 'Landing Vista', pos: [-13.4, 8.2, 21.5], look: [2.5, 11.4, -56], fov: 58 },
    { name: 'Starlight Summit South', pos: [0, 20.54, -474], look: [0, 20.54, -200], fov: 65 },
  ];

  for (const vp of panoramicViewpoints) {
    const { visibleDrawCalls } = measureViewpoint(vp);
    assert.ok(
      visibleDrawCalls <= 480,
      `expected bounded visible draw calls (<= 480) in ${vp.name}, got ${visibleDrawCalls}`,
    );
  }
});

test('src/world.js load() invokes optimizeInstancingAsync(city, ...) followed by freezeStaticMatrices(city)', () => {
  const worldSource = readFileSync(new URL('src/world.js', rootDir), 'utf8');
  const loadMatch = worldSource.match(/async load\([\s\S]*?finally\s*\{/);
  assert.ok(loadMatch, 'expected async load() in src/world.js');
  const body = loadMatch[0];
  const optIdx = body.indexOf('optimizeInstancingAsync(city');
  const freezeIdx = body.indexOf('freezeStaticMatrices(city)');
  const addIdx = body.indexOf('scene.add(city)');
  assert.ok(optIdx !== -1, 'expected load() to call optimizeInstancingAsync(city, ...)');
  assert.ok(freezeIdx !== -1, 'expected load() to call freezeStaticMatrices(city)');
  assert.ok(
    optIdx < freezeIdx && freezeIdx < addIdx,
    'expected load() to call optimizeInstancingAsync(city, ...), then freezeStaticMatrices(city), then scene.add(city)',
  );
});

test('box-derived batching never calls BatchedMesh.computeBoundingSphere or geometry.computeBoundingSphere and bounds every instance', async () => {
  const originalBatchCompute = THREE.BatchedMesh.prototype.computeBoundingSphere;
  let batchComputeCalls = 0;
  THREE.BatchedMesh.prototype.computeBoundingSphere = function patchedComputeBoundingSphere() {
    batchComputeCalls++;
    return originalBatchCompute.call(this);
  };

  try {
    const root = new THREE.Group();
    root.position.set(12, -4, 7);
    root.rotation.set(0.15, -0.4, 0.2);
    root.scale.set(1.5, 1.5, 1.5);

    const mat = new THREE.MeshStandardMaterial({ name: 'shared' });

    // Geometry with pre-populated boundingSphere (like GLTFLoader): must NOT recompute.
    const cachedGeo = new THREE.BoxGeometry(2, 4, 6);
    cachedGeo.computeBoundingSphere();
    let cachedComputeCalls = 0;
    const origCachedCompute = cachedGeo.computeBoundingSphere.bind(cachedGeo);
    cachedGeo.computeBoundingSphere = () => {
      cachedComputeCalls++;
      return origCachedCompute();
    };

    // Geometry with null boundingSphere: batching derives spheres from boxes and must NOT compute it.
    const nullSphereGeo = new THREE.BoxGeometry(3, 1, 2);
    nullSphereGeo.boundingSphere = null;
    let nullSphereComputeCalls = 0;
    const origNullCompute = nullSphereGeo.computeBoundingSphere.bind(nullSphereGeo);
    nullSphereGeo.computeBoundingSphere = () => {
      nullSphereComputeCalls++;
      return origNullCompute();
    };

    const configs = [
      { geo: cachedGeo, pos: [5, 0, -2], rot: [0.3, 0.7, 0.1], scale: [1, 2, 0.5] },
      { geo: cachedGeo, pos: [-8, 6, 4], rot: [-0.2, 1.1, 0.4], scale: [-1.5, 1, 2] },
      { geo: nullSphereGeo, pos: [0, -10, 9], rot: [0.5, -0.3, 0.8], scale: [2, 0.5, 3] },
      { geo: nullSphereGeo, pos: [14, 3, -11], rot: [0, 0.9, -0.5], scale: [0.75, 2.5, 1.25] },
    ];

    const sampleVertices = [];
    for (const cfg of configs) {
      const mesh = new THREE.Mesh(cfg.geo, mat);
      mesh.position.set(...cfg.pos);
      mesh.rotation.set(...cfg.rot);
      mesh.scale.set(...cfg.scale);
      root.add(mesh);
    }

    root.updateMatrixWorld(true);
    const invRoot = root.matrixWorld.clone().invert();
    const localMat = new THREE.Matrix4();
    const v = new THREE.Vector3();
    for (const child of root.children) {
      if (!child.isMesh) continue;
      localMat.multiplyMatrices(invRoot, child.matrixWorld);
      const posAttr = child.geometry.getAttribute('position');
      for (let i = 0; i < posAttr.count; i++) {
        v.fromBufferAttribute(posAttr, i).applyMatrix4(localMat);
        sampleVertices.push(v.clone());
      }
    }

    await optimizeInstancingAsync(root, { frameBudgetMs: 0 });

    assert.equal(cachedComputeCalls, 0, 'precomputed geometry.boundingSphere must be reused');
    assert.equal(
      nullSphereComputeCalls,
      0,
      'unpopulated geometry.boundingSphere must not trigger computeBoundingSphere',
    );

    const batches = [];
    root.traverse((obj) => {
      if (obj.isBatchedMesh) batches.push(obj);
    });
    assert.equal(batches.length, 1, 'expected 1 BatchedMesh');
    const batch = batches[0];
    assert.ok(batch.boundingSphere !== null, 'expected non-null batch.boundingSphere');
    assert.ok(
      Number.isFinite(batch.boundingSphere.radius) && batch.boundingSphere.radius > 0,
      'expected positive finite batch.boundingSphere.radius',
    );

    for (const pt of sampleVertices) {
      const dist = batch.boundingSphere.center.distanceTo(pt);
      assert.ok(
        dist <= batch.boundingSphere.radius + 1e-4,
        `vertex ${pt.toArray()} outside batch.boundingSphere (dist=${dist}, radius=${batch.boundingSphere.radius})`,
      );
    }

    assert.equal(
      batchComputeCalls,
      0,
      `expected BatchedMesh.prototype.computeBoundingSphere to never be called, got ${batchComputeCalls}`,
    );
  } finally {
    THREE.BatchedMesh.prototype.computeBoundingSphere = originalBatchCompute;
  }
});

test('optimizeInstancingAsync yields across multiple slices, reports progress, and batches ciudad.glb', async () => {
  const { city, gltf } = reconstructCiudadScene();

  // Populate geometry.boundingSphere from glTF accessor bounds, matching GLTFLoader.
  city.traverse((obj) => {
    if (obj.isMesh && obj.geometry && obj.geometry.boundingSphere === null) {
      obj.geometry.computeBoundingSphere();
    }
  });

  const originalBatchCompute = THREE.BatchedMesh.prototype.computeBoundingSphere;
  let batchComputeCalls = 0;
  THREE.BatchedMesh.prototype.computeBoundingSphere = function patchedComputeBoundingSphere() {
    batchComputeCalls++;
    return originalBatchCompute.call(this);
  };

  let yieldCount = 0;
  const progressEvents = [];

  try {
    await optimizeInstancingAsync(city, {
      frameBudgetMs: 1,
      onProgress: (event) => progressEvents.push(event),
      yieldFrame: () => {
        yieldCount++;
        return new Promise((resolve) => setTimeout(resolve, 0));
      },
    });
  } finally {
    THREE.BatchedMesh.prototype.computeBoundingSphere = originalBatchCompute;
  }

  freezeStaticMatrices(city);

  assert.equal(batchComputeCalls, 0, 'expected BatchedMesh.computeBoundingSphere never called');
  assert.ok(yieldCount >= 2, `expected multi-slice yielding (>=2 yields), got ${yieldCount}`);
  assert.ok(
    progressEvents.length >= 2,
    `expected incremental progress updates, got ${progressEvents.length}`,
  );
  for (let i = 1; i < progressEvents.length; i++) {
    assert.ok(
      progressEvents[i].ratio >= progressEvents[i - 1].ratio,
      'expected monotonically non-decreasing progress ratios',
    );
  }
  const lastProgress = progressEvents.at(-1);
  assert.ok(
    lastProgress.total > gltf.materials.length && lastProgress.total <= 331,
    `expected merged static city batch count in (${gltf.materials.length}, 331], got ${lastProgress.total}`,
  );
  assert.equal(lastProgress.completed, lastProgress.total);
  assert.equal(lastProgress.ratio, 1);

  let totalNodes = 0;
  let drawCallObjects = 0;
  let totalInstances = 0;
  let totalPooledVertices = 0;
  const batchedMeshes = [];

  city.traverse((obj) => {
    totalNodes++;
    assert.equal(obj.matrixAutoUpdate, false);
    if (obj.isMesh && obj.visible) drawCallObjects++;
    if (obj.isBatchedMesh) {
      batchedMeshes.push(obj);
      totalInstances += obj.instanceCount;
      totalPooledVertices += obj.geometry.getAttribute('position').count;
      assert.equal(obj.frustumCulled, true);
      assert.equal(obj.perObjectFrustumCulled, false);
      assert.equal(obj.sortObjects, false);
      assert.ok(obj.boundingSphere !== null);
      assert.ok(Number.isFinite(obj.boundingSphere.radius) && obj.boundingSphere.radius >= 0);
    }
  });

  assert.ok(
    batchedMeshes.length > gltf.materials.length && batchedMeshes.length <= 500,
    `expected bounded spatially chunked BatchedMesh count in (${gltf.materials.length}, 500], got ${batchedMeshes.length}`,
  );
  assert.equal(drawCallObjects, batchedMeshes.length);
  assert.equal(totalNodes, batchedMeshes.length + 1);
  assert.ok(totalInstances > 0, `expected positive batched instance count, got ${totalInstances}`);
  assert.ok(
    totalPooledVertices > 0 && totalPooledVertices <= 1_550_000,
    `expected bounded pooled vertex count <= 1,550,000, got ${totalPooledVertices}`,
  );
});

test('optimizeInstancingAsync yields during mesh bucketing before building batches', async () => {
  const root = new THREE.Group();
  const mat = new THREE.MeshStandardMaterial({ name: 'yield_test' });
  const geo = new THREE.BoxGeometry(1, 1, 1);

  for (let i = 0; i < 600; i++) {
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set((i % 25) * 4, 0, Math.floor(i / 25) * 4);
    root.add(mesh);
  }

  let yieldsBeforeFirstProgress = 0;
  let sawProgress = false;
  await optimizeInstancingAsync(root, {
    frameBudgetMs: 0,
    onProgress: () => {
      sawProgress = true;
    },
    yieldFrame: () => {
      if (!sawProgress) yieldsBeforeFirstProgress++;
      return Promise.resolve();
    },
  });

  // 1 yield after updateMatrixWorld + 2 chunk yields at meshes 256 and 512 + 1 yield before batch loop.
  assert.ok(
    yieldsBeforeFirstProgress >= 3,
    `expected bucketing chunk yields before batch building (>=3 yields), got ${yieldsBeforeFirstProgress}`,
  );
  assert.equal(sawProgress, true, 'expected onProgress to be invoked');
});

test('optimizeInstancingAsync transforms each Box3 once on ciudad.glb with bounded batches', async () => {
  const { city } = reconstructCiudadScene();
  const origApply = THREE.Box3.prototype.applyMatrix4;
  let applyMatrix4Calls = 0;
  THREE.Box3.prototype.applyMatrix4 = function patchedApplyMatrix4(matrix) {
    applyMatrix4Calls++;
    return origApply.call(this, matrix);
  };
  try {
    await optimizeInstancingAsync(city, {
      frameBudgetMs: 12,
      yieldFrame: () => Promise.resolve(),
    });
  } finally {
    THREE.Box3.prototype.applyMatrix4 = origApply;
  }

  const batches = [];
  let totalInstances = 0;
  city.traverse((obj) => {
    if (obj.isBatchedMesh) {
      totalInstances += obj.instanceCount;
      batches.push({
        name: obj.name,
        instanceCount: obj.instanceCount,
        center: obj.boundingSphere.center.toArray(),
        radius: obj.boundingSphere.radius,
      });
    }
  });

  assert.ok(totalInstances > 0, `expected positive batched instance count, got ${totalInstances}`);
  assert.equal(
    applyMatrix4Calls,
    totalInstances,
    `expected applyMatrix4Calls (${applyMatrix4Calls}) to equal totalInstances (${totalInstances})`,
  );
  assert.ok(
    batches.length <= 331,
    `expected merged static city batch count <= 331, got ${batches.length}`,
  );
});

test('public/assets/ciudad.glb has zero duplicate Draco buffers, consolidated single-use meshes, and preserved instancing', () => {
  const buf = readFileSync(new URL('public/assets/ciudad.glb', rootDir));
  const stats = inspectGlb(buf);

  assert.equal(
    stats.duplicateBufferViews,
    0,
    `expected 0 duplicate Draco bufferViews in ciudad.glb, got ${stats.duplicateBufferViews}`,
  );
  // Offline material consolidation + 3-tier spatial chunking must stay under hard ceilings
  // with at least 25% free headroom across primitives, unique vertices, raw bytes, and Brotli q9 bytes.
  assert.ok(
    stats.totalPrimitives <= 1_350,
    `expected spatially chunked primitive count <= 1,350, got ${stats.totalPrimitives}`,
  );
  assert.ok(
    stats.totalPrimitives <= Math.floor(1_350 * 0.75),
    `ciudad.glb primitives (${stats.totalPrimitives}) must keep at least 25% free headroom below 1,350`,
  );
  assert.equal(
    stats.totalDracoPrimitives,
    stats.totalPrimitives,
    'expected all primitives in ciudad.glb to use KHR_draco_mesh_compression',
  );
  assert.ok(
    stats.rawBytes < 1_480_000,
    `expected raw GLB size under 1,480,000 B (EXT_mesh_gpu_instancing + world-space PBR), got ${stats.rawBytes} B`,
  );
  assert.ok(
    stats.jsonBytes < 813_152,
    `expected JSON chunk smaller than 813,152 B baseline, got ${stats.jsonBytes} B`,
  );
  assert.ok(
    stats.brotliBytes < 1_150_000,
    `expected Brotli q9 size under 1,150,000 B (world-space PBR without TEXCOORD_0), got ${stats.brotliBytes} B`,
  );
  assert.ok(
    stats.uniqueVertices <= 500_000,
    `expected welded unique vertex count <= 500,000, got ${stats.uniqueVertices}`,
  );
  assert.ok(
    stats.uniquePrimitivesWithNormals > 20 && stats.uniquePrimitivesWithNormals <= 120,
    `expected smooth curved architectural & emissive primitives to retain NORMAL (21..120), got ${stats.uniquePrimitivesWithNormals}`,
  );
  assert.ok(stats.materials > 0, `expected materials > 0, got ${stats.materials}`);
  assert.ok(
    stats.instancedMeshes > 0,
    `expected preserved instanced meshes > 0, got ${stats.instancedMeshes}`,
  );
  assert.equal(stats.singleUseMeshes, 1, 'expected single-use meshes consolidated into 1 mesh');
  assert.ok(
    stats.nodes >= stats.singleUseMeshes + stats.instancedMeshes,
    `expected nodes (${stats.nodes}) >= singleUseMeshes + instancedMeshes`,
  );
});

test('public/assets/ciudad.glb encodes repeated meshes with EXT_mesh_gpu_instancing, omits instanced node names, rounds TRS, omits identity TRS, and keeps unit quaternions', () => {
  const buf = readFileSync(new URL('public/assets/ciudad.glb', rootDir));
  const stats = inspectGlb(buf);
  const { gltf, bin } = parseGlb(buf);

  assert.ok(
    stats.rawBytes < 1_480_000,
    `expected compact EXT_mesh_gpu_instancing ciudad.glb raw size < 1,480,000 B, got ${stats.rawBytes} B`,
  );
  assert.ok(
    (gltf.nodes ?? []).length < 130,
    `expected gltf.nodes < 130 with EXT_mesh_gpu_instancing, got ${(gltf.nodes ?? []).length}`,
  );
  assert.ok(
    (gltf.extensionsRequired ?? []).includes('EXT_mesh_gpu_instancing'),
    'expected EXT_mesh_gpu_instancing in gltf.extensionsRequired',
  );
  assert.ok(
    (gltf.extensionsUsed ?? []).includes('EXT_mesh_gpu_instancing'),
    'expected EXT_mesh_gpu_instancing in gltf.extensionsUsed',
  );

  const consolidatedNodes = [];
  let instancedNodeCount = 0;
  let gpuInstancedNodeCount = 0;
  let rotationCount = 0;

  for (const node of gltf.nodes ?? []) {
    if (node.name === 'City_Static_Consolidated') {
      consolidatedNodes.push(node);
    } else if (node.mesh !== undefined) {
      instancedNodeCount += getNodeInstanceCount(gltf, node);
      assert.equal(
        node.name,
        undefined,
        `expected instanced node for mesh ${node.mesh} to omit name, got ${JSON.stringify(node.name)}`,
      );
    }

    const gpuInst = node.extensions?.EXT_mesh_gpu_instancing;
    if (gpuInst) {
      gpuInstancedNodeCount += 1;
      const transforms = getNodeInstanceTransforms(gltf, bin, node);
      assert.ok(
        transforms && transforms.length >= 4,
        `expected >= 4 instances in EXT_mesh_gpu_instancing node for mesh ${node.mesh}`,
      );
      if (gpuInst.attributes.ROTATION !== undefined) {
        const rotAcc = gltf.accessors[gpuInst.attributes.ROTATION];
        assert.equal(rotAcc.type, 'VEC4');
        assert.ok(
          rotAcc.componentType === 5122 && rotAcc.normalized === true,
          'expected INT16 normalized ROTATION accessor',
        );
        for (const tr of transforms) {
          rotationCount += 1;
          const [x, y, z, w] = tr.rotation;
          const norm = Math.hypot(x, y, z, w);
          assert.ok(
            Math.abs(norm - 1) <= 1e-4,
            `expected unit-length GPU-instanced quaternion within 1e-4, got norm=${norm}`,
          );
        }
      }
      continue;
    }

    for (const field of ['translation', 'rotation', 'scale']) {
      const values = node[field];
      if (!values) continue;
      const maxFracDigits = field === 'rotation' ? 4 : 3;
      for (const value of values) {
        assert.ok(!Object.is(value, -0), `expected ${field} to normalize -0 to 0`);
        const str = String(value);
        const dotIdx = str.indexOf('.');
        const fracDigits = dotIdx === -1 ? 0 : str.length - dotIdx - 1;
        assert.ok(
          fracDigits <= maxFracDigits,
          `expected ${field} value ${value} to have at most ${maxFracDigits} fractional digits, got ${fracDigits}`,
        );
      }
    }

    if (node.translation) {
      assert.notDeepEqual(
        node.translation,
        [0, 0, 0],
        'expected identity translation [0, 0, 0] to be omitted',
      );
    }
    if (node.scale) {
      assert.notDeepEqual(node.scale, [1, 1, 1], 'expected identity scale [1, 1, 1] to be omitted');
    }
    if (node.rotation) {
      rotationCount += 1;
      const [x, y, z, w] = node.rotation;
      assert.ok(
        !(x === 0 && y === 0 && z === 0 && (w === 1 || w === -1)),
        'expected identity rotation quaternion to be omitted',
      );
      const norm = Math.hypot(x, y, z, w);
      assert.ok(
        Math.abs(norm - 1) <= 1e-4,
        `expected unit-length quaternion within 1e-4, got norm=${norm} for ${JSON.stringify(node.rotation)}`,
      );
    }
  }

  assert.equal(
    consolidatedNodes.length,
    1,
    `expected exactly 1 City_Static_Consolidated node, got ${consolidatedNodes.length}`,
  );
  assert.ok(
    gpuInstancedNodeCount >= 80,
    `expected >= 80 GPU-instanced nodes, got ${gpuInstancedNodeCount}`,
  );
  assert.ok(
    instancedNodeCount >= 4_400,
    `expected >= 4,400 instanced placements, got ${instancedNodeCount}`,
  );
  assert.ok(rotationCount > 0, 'expected rotated instanced placements in ciudad.glb');
});

test('public/assets/ciudad.glb omits TEXCOORD_0, tags pbrSet metadata, retains NORMAL on smooth curved architectural and emissive primitives, and strips NORMAL from flat primitives', async () => {
  const buf = readFileSync(new URL('public/assets/ciudad.glb', rootDir));
  const { gltf, bin } = parseGlb(buf);
  const decModule = await draco3d.createDecoderModule({});

  const seenBufferViews = new Set();
  let totalPrimitives = 0;
  let primitivesWithUv = 0;
  let architecturalPrimitives = 0;
  let architecturalWithNormals = 0;
  let flatArchitecturalWithoutNormals = 0;
  const smoothMaterials = [];
  const unexpectedFlatWithNormals = [];

  for (const mesh of gltf.meshes ?? []) {
    for (const prim of mesh.primitives ?? []) {
      totalPrimitives += 1;
      const ext = prim.extensions?.KHR_draco_mesh_compression;
      assert.ok(ext, 'expected KHR_draco_mesh_compression on every primitive');
      if (prim.attributes?.TEXCOORD_0 !== undefined || ext.attributes?.TEXCOORD_0 !== undefined) {
        primitivesWithUv += 1;
      }

      const matDef = gltf.materials[prim.material];
      const isArchitectural = typeof matDef?.extras?.pbrSet === 'string';
      if (isArchitectural) {
        architecturalPrimitives += 1;
        if (prim.attributes?.NORMAL !== undefined) {
          architecturalWithNormals += 1;
        } else {
          flatArchitecturalWithoutNormals += 1;
        }
      }

      if (seenBufferViews.has(ext.bufferView)) continue;
      seenBufferViews.add(ext.bufferView);

      const hasNormAttr = prim.attributes?.NORMAL !== undefined;
      const hasDracoNorm = ext.attributes?.NORMAL !== undefined;
      assert.equal(
        hasNormAttr,
        hasDracoNorm,
        'glTF NORMAL attribute presence must match KHR_draco_mesh_compression NORMAL',
      );
      if (!hasNormAttr) continue;

      const bv = gltf.bufferViews[ext.bufferView];
      const bytes = bin.subarray(bv.byteOffset ?? 0, (bv.byteOffset ?? 0) + bv.byteLength);
      const decoder = new decModule.Decoder();
      const decBuf = new decModule.DecoderBuffer();
      const dmesh = new decModule.Mesh();
      try {
        decBuf.Init(
          new Int8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength),
          bytes.byteLength,
        );
        const status = decoder.DecodeBufferToMesh(decBuf, dmesh);
        assert.ok(status.ok(), `Draco decode failed: ${status.error_msg()}`);

        const numPoints = dmesh.num_points();
        const numFaces = dmesh.num_faces();

        const posAttr = decoder.GetAttributeByUniqueId(dmesh, ext.attributes.POSITION);
        const normAttr = decoder.GetAttributeByUniqueId(dmesh, ext.attributes.NORMAL);
        const posArr = new decModule.DracoFloat32Array();
        const normArr = new decModule.DracoFloat32Array();
        const face = new decModule.DracoInt32Array();
        try {
          decoder.GetAttributeFloatForAllPoints(dmesh, posAttr, posArr);
          decoder.GetAttributeFloatForAllPoints(dmesh, normAttr, normArr);
          const positions = new Float32Array(numPoints * 3);
          const normals = new Float32Array(numPoints * 3);
          for (let i = 0; i < numPoints * 3; i++) {
            positions[i] = posArr.GetValue(i);
            normals[i] = normArr.GetValue(i);
          }
          const indices = new Uint32Array(numFaces * 3);
          for (let f = 0; f < numFaces; f++) {
            decoder.GetFaceFromMesh(dmesh, f, face);
            indices[f * 3] = face.GetValue(0);
            indices[f * 3 + 1] = face.GetValue(1);
            indices[f * 3 + 2] = face.GetValue(2);
          }

          const matName = matDef?.name ?? `mat_${prim.material}`;
          if (isFlatShadedPrimitive(positions, normals, indices)) {
            unexpectedFlatWithNormals.push(`${mesh.name}:${matName}`);
          } else {
            smoothMaterials.push(matName);
          }
        } finally {
          decModule.destroy(face);
          decModule.destroy(normArr);
          decModule.destroy(posArr);
        }
      } finally {
        decModule.destroy(dmesh);
        decModule.destroy(decBuf);
        decModule.destroy(decoder);
      }
    }
  }

  assert.ok(totalPrimitives > 0, 'expected primitives in ciudad.glb');
  assert.equal(
    primitivesWithUv,
    0,
    `expected 0 primitives to carry TEXCOORD_0 (world-space shader projection), got ${primitivesWithUv}`,
  );
  assert.ok(
    architecturalPrimitives > 0,
    'expected architectural PBR primitives tagged with pbrSet',
  );
  assert.ok(
    architecturalWithNormals > 0,
    'expected curved architectural PBR primitives to retain smooth NORMAL attributes',
  );
  assert.ok(
    flatArchitecturalWithoutNormals > architecturalWithNormals,
    `expected majority of planar architectural primitives (${flatArchitecturalWithoutNormals}) to omit NORMAL`,
  );

  assert.deepEqual(
    unexpectedFlatWithNormals,
    [],
    `expected zero flat-shaded primitives to retain NORMAL, found: ${unexpectedFlatWithNormals.join(', ')}`,
  );

  const uniqueSmoothMaterials = new Set(smoothMaterials);
  for (const requiredSmooth of [
    'Coco | aqua',
    'Coco | candle',
    'Coco | cream',
    'Coco | fuchsia',
    'Coco | neon-gold',
    'Coco | VCol_PBR_Front_plaster_r84_m0',
    'Coco | VCol_PBR_Front_masonry_r88_m0',
    'Coco | iron',
    'Coco | bronze',
  ]) {
    assert.ok(
      uniqueSmoothMaterials.has(requiredSmooth),
      `expected smooth curved primitives for ${requiredSmooth} to retain NORMAL`,
    );
  }
});

async function encodeTestDracoMesh(encModule, positions, normals, indices) {
  const numVertices = positions.length / 3;
  const numFaces = indices.length / 3;
  const meshBuilder = new encModule.MeshBuilder();
  const mesh = new encModule.Mesh();
  const encoder = new encModule.Encoder();
  const encodedData = new encModule.DracoInt8Array();
  try {
    meshBuilder.AddFacesToMesh(mesh, numFaces, indices);
    const posAttrId = meshBuilder.AddFloatAttributeToMesh(
      mesh,
      encModule.POSITION,
      numVertices,
      3,
      positions,
    );
    const dracoAttrs = { POSITION: posAttrId };
    if (normals) {
      dracoAttrs.NORMAL = meshBuilder.AddFloatAttributeToMesh(
        mesh,
        encModule.NORMAL,
        numVertices,
        3,
        normals,
      );
    }
    const encodedLen = encoder.EncodeMeshToDracoBuffer(mesh, encodedData);
    assert.ok(encodedLen > 0, 'expected non-empty Draco test buffer');
    const bytes = Buffer.allocUnsafe(encodedLen);
    for (let i = 0; i < encodedLen; i++) {
      bytes[i] = encodedData.GetValue(i) & 0xff;
    }
    return { bytes, dracoAttrs, vertexCount: numVertices, indexCount: indices.length };
  } finally {
    encModule.destroy(encodedData);
    encModule.destroy(encoder);
    encModule.destroy(mesh);
    encModule.destroy(meshBuilder);
  }
}

function buildSyntheticDracoGlb({ materials, buffers, accessors, meshes, nodes, sceneNodes }) {
  const bufferViews = [];
  const chunks = [];
  let offset = 0;
  for (const bytes of buffers) {
    const paddedLen = (bytes.length + 3) & ~3;
    const chunk = Buffer.alloc(paddedLen, 0x00);
    bytes.copy(chunk);
    bufferViews.push({ buffer: 0, byteOffset: offset, byteLength: bytes.length });
    chunks.push(chunk);
    offset += paddedLen;
  }
  const bin = Buffer.concat(chunks);
  const gltf = {
    asset: { version: '2.0' },
    extensionsUsed: ['KHR_draco_mesh_compression'],
    extensionsRequired: ['KHR_draco_mesh_compression'],
    scene: 0,
    scenes: [{ nodes: sceneNodes }],
    nodes,
    materials,
    meshes,
    accessors,
    bufferViews,
    buffers: [{ byteLength: bin.length }],
  };
  return buildGlb(gltf, bin);
}

test('optimizeCityGlbBuffer is idempotent on public/assets/ciudad.glb', async () => {
  const input = readFileSync(new URL('public/assets/ciudad.glb', rootDir));
  const before = inspectGlb(input);

  const pass1 = await optimizeCityGlbBuffer(input);
  const afterPass1 = inspectGlb(pass1);
  const parsed = parseGlb(pass1);

  assert.equal(parsed.gltf.meshes.length, before.meshes);
  assert.equal(parsed.gltf.nodes.length, before.nodes);
  assert.equal(afterPass1.rawBytes, before.rawBytes);
  assert.equal(afterPass1.jsonBytes, before.jsonBytes);
  assert.equal(afterPass1.binBytes, before.binBytes);
  assert.equal(afterPass1.accessors, before.accessors);
  assert.equal(afterPass1.bufferViews, before.bufferViews);
  assert.equal(afterPass1.duplicateBufferViews, 0);
  assert.equal(afterPass1.totalPrimitives, before.totalPrimitives);
  assert.equal(afterPass1.instancedMeshes, before.instancedMeshes);
  assert.equal(afterPass1.singleUseMeshes, before.singleUseMeshes);

  const pass2 = await optimizeCityGlbBuffer(pass1);
  assert.equal(
    Buffer.compare(pass1, pass2),
    0,
    'expected second optimizeCityGlbBuffer pass to produce identical bytes',
  );
});

test('optimizeCityGlbBuffer handles instanced pass-through with bufferView deduplication and mode normalization', async () => {
  const encModule = await draco3d.createEncoderModule({});
  const triPos = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]);
  // Smooth vertex normals (> 0.02 divergence) must pass through untouched.
  const triNorm = new Float32Array([0, 0, 1, 0.3, 0, 0.9539392, 0, 0.3, 0.9539392]);
  const triIdx = new Uint32Array([0, 1, 2]);
  const encoded = await encodeTestDracoMesh(encModule, triPos, triNorm, triIdx);

  const input = buildSyntheticDracoGlb({
    materials: [{ name: 'mat_default_mode' }, { name: 'mat_lines_mode' }],
    // Store the same Draco payload in two separate bufferViews to verify deduplication.
    buffers: [encoded.bytes, Buffer.from(encoded.bytes)],
    accessors: [
      { componentType: 5126, count: 3, type: 'VEC3', min: [0, 0, 0], max: [1, 1, 0] },
      { componentType: 5126, count: 3, type: 'VEC3' },
      { componentType: 5123, count: 3, type: 'SCALAR' },
    ],
    meshes: [
      {
        name: 'Instanced_Prop',
        primitives: [
          {
            attributes: { POSITION: 0, NORMAL: 1 },
            indices: 2,
            material: 0,
            mode: 4, // Default TRIANGLES should be omitted in output.
            extensions: {
              KHR_draco_mesh_compression: { bufferView: 0, attributes: encoded.dracoAttrs },
            },
          },
          {
            attributes: { POSITION: 0, NORMAL: 1 },
            indices: 2,
            material: 1,
            mode: 1, // Non-default LINES must be preserved.
            extensions: {
              KHR_draco_mesh_compression: { bufferView: 1, attributes: encoded.dracoAttrs },
            },
          },
        ],
      },
    ],
    nodes: [
      { name: 'Inst_A', mesh: 0, translation: [1, 0, 0] },
      { name: 'Inst_B', mesh: 0, translation: [5, 0, 0] },
    ],
    sceneNodes: [0, 1],
  });

  const output = await optimizeCityGlbBuffer(input);
  const { gltf, bin } = parseGlb(output);
  const stats = inspectGlb(output);

  assert.equal(stats.instancedMeshes, 1);
  assert.equal(stats.singleUseMeshes, 0);
  assert.equal(stats.duplicateBufferViews, 0);
  assert.equal(gltf.bufferViews.length, 1);
  assert.equal(gltf.meshes.length, 1);
  assert.equal(gltf.meshes[0].name, 'Instanced_Prop');

  const [prim0, prim1] = gltf.meshes[0].primitives;
  assert.deepEqual(Object.keys(prim0.attributes), ['NORMAL', 'POSITION']);
  assert.equal(prim0.material, 0);
  assert.equal(prim0.mode, undefined, 'default mode 4 should be omitted');
  assert.notEqual(prim0.indices, undefined);
  assert.equal(prim0.extensions.KHR_draco_mesh_compression.bufferView, 0);

  assert.equal(prim1.material, 1);
  assert.equal(prim1.mode, 1, 'non-default mode 1 should be preserved');
  assert.equal(
    prim1.extensions.KHR_draco_mesh_compression.bufferView,
    0,
    'duplicate Draco bufferView should be deduplicated',
  );

  const bv = gltf.bufferViews[0];
  const outBytes = bin.subarray(bv.byteOffset ?? 0, (bv.byteOffset ?? 0) + bv.byteLength);
  assert.equal(Buffer.compare(outBytes, encoded.bytes), 0);
});

test('optimizeCityGlbBuffer omits instanced node names, rounds translation/scale to 3 decimals and rotation to 4 decimals, omits identity TRS, and preserves unit-length quaternions idempotently', async () => {
  const encModule = await draco3d.createEncoderModule({});
  const triPos = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]);
  const triNorm = new Float32Array([0, 0, 1, 0.3, 0, 0.9539392, 0, 0.3, 0.9539392]);
  const triIdx = new Uint32Array([0, 1, 2]);
  const encoded = await encodeTestDracoMesh(encModule, triPos, triNorm, triIdx);

  const input = buildSyntheticDracoGlb({
    materials: [{ name: 'mat_compact' }],
    buffers: [encoded.bytes],
    accessors: [
      { componentType: 5126, count: 3, type: 'VEC3', min: [0, 0, 0], max: [1, 1, 0] },
      { componentType: 5126, count: 3, type: 'VEC3' },
      { componentType: 5123, count: 3, type: 'SCALAR' },
    ],
    meshes: [
      {
        name: 'Instanced_Compact_Prop',
        primitives: [
          {
            attributes: { POSITION: 0, NORMAL: 1 },
            indices: 2,
            material: 0,
            extensions: {
              KHR_draco_mesh_compression: { bufferView: 0, attributes: encoded.dracoAttrs },
            },
          },
        ],
      },
    ],
    nodes: [
      {
        name: 'Inst_Identity',
        mesh: 0,
        translation: [-0.00001, 0, -0],
        rotation: [0.00001, -0.00001, 0, 0.99999999],
        scale: [1.00002, 0.99998, 1],
      },
      {
        name: 'Inst_Transformed',
        mesh: 0,
        translation: [-3.819999933242798, -0.00004, 6.123456789],
        rotation: [0, 1, 0, Math.sqrt(3)],
        scale: [0.5699999928474426, 1.234567, 0.5699999928474426],
      },
    ],
    sceneNodes: [0, 1],
  });

  const pass1 = await optimizeCityGlbBuffer(input);
  const { gltf } = parseGlb(pass1);

  assert.equal(gltf.nodes.length, 2);
  assert.deepEqual(gltf.nodes[0], { mesh: 0 });
  assert.equal(gltf.nodes[1].name, undefined);
  assert.deepEqual(gltf.nodes[1].translation, [-3.82, 0, 6.123]);
  assert.deepEqual(gltf.nodes[1].scale, [0.57, 1.235, 0.57]);
  assert.deepEqual(gltf.nodes[1].rotation, [0, 0.5, 0, 0.866]);
  assert.ok(!Object.is(gltf.nodes[1].translation[1], -0));
  const norm = Math.hypot(...gltf.nodes[1].rotation);
  assert.ok(Math.abs(norm - 1) <= 1e-4, `expected unit-length quaternion, got ${norm}`);

  const pass2 = await optimizeCityGlbBuffer(pass1);
  assert.equal(
    Buffer.compare(pass1, pass2),
    0,
    'expected second optimizeCityGlbBuffer pass to produce identical bytes',
  );
});

test('optimizeCityGlbBuffer passes through smooth single-use identity-matrix primitives without re-encoding', async () => {
  const encModule = await draco3d.createEncoderModule({});
  const triPos = new Float32Array([0, 0, 0, 2, 0, 0, 0, 3, 0]);
  // Smooth vertex normals (> 0.02 divergence) must pass through untouched.
  const triNorm = new Float32Array([0, 0, 1, 0.3, 0, 0.9539392, 0, 0.3, 0.9539392]);
  const triIdx = new Uint32Array([0, 1, 2]);
  const encoded = await encodeTestDracoMesh(encModule, triPos, triNorm, triIdx);

  const input = buildSyntheticDracoGlb({
    materials: [{ name: 'mat_identity' }],
    buffers: [encoded.bytes],
    accessors: [
      { componentType: 5126, count: 3, type: 'VEC3', min: [0, 0, 0], max: [2, 3, 0] },
      { componentType: 5126, count: 3, type: 'VEC3' },
      { componentType: 5123, count: 3, type: 'SCALAR' },
    ],
    meshes: [
      {
        name: 'Single_Identity',
        primitives: [
          {
            attributes: { POSITION: 0, NORMAL: 1 },
            indices: 2,
            material: 0,
            mode: 4,
            extensions: {
              KHR_draco_mesh_compression: { bufferView: 0, attributes: encoded.dracoAttrs },
            },
          },
        ],
      },
    ],
    nodes: [{ name: 'Identity_Node', mesh: 0 }],
    sceneNodes: [0],
  });

  const output = await optimizeCityGlbBuffer(input);
  const { gltf, bin } = parseGlb(output);

  assert.equal(gltf.meshes.length, 1);
  assert.equal(gltf.meshes[0].name, 'City_Static_Consolidated');
  assert.equal(gltf.nodes.length, 1);
  assert.equal(gltf.meshes[0].primitives.length, 1);

  const prim = gltf.meshes[0].primitives[0];
  assert.deepEqual(Object.keys(prim.attributes), ['NORMAL', 'POSITION']);
  assert.equal(prim.material, 0);
  assert.equal(prim.mode, undefined);
  assert.notEqual(prim.indices, undefined);

  const bv = gltf.bufferViews[prim.extensions.KHR_draco_mesh_compression.bufferView];
  const outBytes = bin.subarray(bv.byteOffset ?? 0, (bv.byteOffset ?? 0) + bv.byteLength);
  assert.equal(
    Buffer.compare(outBytes, encoded.bytes),
    0,
    'expected identity single-use primitive Draco bytes to pass through untouched',
  );
});

test('optimizeCityGlbBuffer merges transformed single-use primitives with smooth NORMAL and without NORMAL attributes', async () => {
  const encModule = await draco3d.createEncoderModule({});
  const triPos = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]);
  // Smooth vertex normals (> 0.02 divergence) are preserved across consolidation.
  const triNorm = new Float32Array([0, 0, 1, 0.3, 0, 0.9539392, 0, 0.3, 0.9539392]);
  const triIdx = new Uint32Array([0, 1, 2]);

  const withNormals = await encodeTestDracoMesh(encModule, triPos, triNorm, triIdx);
  const posOnly = await encodeTestDracoMesh(encModule, triPos, null, triIdx);

  const input = buildSyntheticDracoGlb({
    materials: [{ name: 'mat_with_normals' }, { name: 'mat_pos_only' }],
    buffers: [withNormals.bytes, posOnly.bytes],
    accessors: [
      { componentType: 5126, count: 3, type: 'VEC3', min: [0, 0, 0], max: [1, 1, 0] },
      { componentType: 5126, count: 3, type: 'VEC3' },
      { componentType: 5123, count: 3, type: 'SCALAR' },
    ],
    meshes: [
      {
        name: 'Normal_A',
        primitives: [
          {
            attributes: { POSITION: 0, NORMAL: 1 },
            indices: 2,
            material: 0,
            extensions: {
              KHR_draco_mesh_compression: { bufferView: 0, attributes: withNormals.dracoAttrs },
            },
          },
        ],
      },
      {
        name: 'Normal_B',
        primitives: [
          {
            attributes: { POSITION: 0, NORMAL: 1 },
            indices: 2,
            material: 0,
            extensions: {
              KHR_draco_mesh_compression: { bufferView: 0, attributes: withNormals.dracoAttrs },
            },
          },
        ],
      },
      {
        name: 'PosOnly_A',
        primitives: [
          {
            attributes: { POSITION: 0 },
            indices: 2,
            material: 1,
            extensions: {
              KHR_draco_mesh_compression: { bufferView: 1, attributes: posOnly.dracoAttrs },
            },
          },
        ],
      },
      {
        name: 'PosOnly_B',
        primitives: [
          {
            attributes: { POSITION: 0 },
            indices: 2,
            material: 1,
            extensions: {
              KHR_draco_mesh_compression: { bufferView: 1, attributes: posOnly.dracoAttrs },
            },
          },
        ],
      },
    ],
    nodes: [
      { name: 'N0', mesh: 0, translation: [10, 0, 0] },
      { name: 'N1', mesh: 1, translation: [0, 5, 0] },
      { name: 'N2', mesh: 2, translation: [2, 0, 0] },
      { name: 'N3', mesh: 3, translation: [0, 3, 0], scale: [-1, 1, 1] },
    ],
    sceneNodes: [0, 1, 2, 3],
  });

  const output = await optimizeCityGlbBuffer(input);
  const { gltf } = parseGlb(output);

  assert.equal(gltf.meshes.length, 1);
  assert.equal(gltf.meshes[0].name, 'City_Static_Consolidated');
  assert.equal(gltf.nodes.length, 1);
  assert.equal(gltf.meshes[0].primitives.length, 2);

  const [mergedWithNormals, mergedPosOnly] = gltf.meshes[0].primitives;

  assert.equal(mergedWithNormals.material, 0);
  assert.notEqual(mergedWithNormals.attributes.POSITION, undefined);
  assert.notEqual(mergedWithNormals.attributes.NORMAL, undefined);
  assert.notEqual(
    mergedWithNormals.extensions.KHR_draco_mesh_compression.attributes.NORMAL,
    undefined,
  );
  const normPosAcc = gltf.accessors[mergedWithNormals.attributes.POSITION];
  const normIdxAcc = gltf.accessors[mergedWithNormals.indices];
  assert.equal(normPosAcc.count, 6);
  assert.equal(normIdxAcc.count, 6);
  assert.ok(
    normPosAcc.max[0] >= 10.9,
    `expected baked X translation >= 10.9, got ${normPosAcc.max[0]}`,
  );
  assert.ok(
    normPosAcc.max[1] >= 5.9,
    `expected baked Y translation >= 5.9, got ${normPosAcc.max[1]}`,
  );

  assert.equal(mergedPosOnly.material, 1);
  assert.notEqual(mergedPosOnly.attributes.POSITION, undefined);
  assert.equal(mergedPosOnly.attributes.NORMAL, undefined);
  assert.equal(mergedPosOnly.extensions.KHR_draco_mesh_compression.attributes.NORMAL, undefined);
  const posOnlyPosAcc = gltf.accessors[mergedPosOnly.attributes.POSITION];
  const posOnlyIdxAcc = gltf.accessors[mergedPosOnly.indices];
  assert.equal(posOnlyPosAcc.count, 6);
  assert.equal(posOnlyIdxAcc.count, 6);
  assert.ok(
    posOnlyPosAcc.min[0] <= -0.9,
    `expected baked negative scale min X <= -0.9, got ${posOnlyPosAcc.min[0]}`,
  );
  assert.ok(
    posOnlyPosAcc.max[0] >= 2.9,
    `expected baked X translation >= 2.9, got ${posOnlyPosAcc.max[0]}`,
  );
  assert.ok(
    posOnlyPosAcc.max[1] >= 3.9,
    `expected baked Y translation >= 3.9, got ${posOnlyPosAcc.max[1]}`,
  );
});

test('optimizeCityGlbBuffer splits wide single-use primitives by triangle centroid into XZ spatial cells with tight bounds', async () => {
  const encModule = await draco3d.createEncoderModule({});
  // Two triangles far apart in XZ: one near (10, 0, 10) and one near (420, 0, -350).
  const positions = new Float32Array([
    10, 0, 10, 12, 0, 10, 10, 2, 10, 420, 0, -350, 422, 0, -350, 420, 2, -350,
  ]);
  const normals = new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]);
  const indices = new Uint32Array([0, 1, 2, 3, 4, 5]);
  const encoded = await encodeTestDracoMesh(encModule, positions, normals, indices);

  const input = buildSyntheticDracoGlb({
    materials: [{ name: 'wide_static' }],
    buffers: [encoded.bytes],
    accessors: [
      { componentType: 5126, count: 6, type: 'VEC3', min: [10, 0, -350], max: [422, 2, 10] },
      { componentType: 5126, count: 6, type: 'VEC3' },
      { componentType: 5123, count: 6, type: 'SCALAR' },
    ],
    meshes: [
      {
        name: 'City_Static_Consolidated',
        primitives: [
          {
            attributes: { POSITION: 0, NORMAL: 1 },
            indices: 2,
            material: 0,
            extensions: {
              KHR_draco_mesh_compression: { bufferView: 0, attributes: encoded.dracoAttrs },
            },
          },
        ],
      },
    ],
    nodes: [{ name: 'City_Static_Consolidated', mesh: 0 }],
    sceneNodes: [0],
  });

  const pass1 = await optimizeCityGlbBuffer(input, {
    cellSize: 160,
    minSplitTriangles: 1,
    minCellTriangles: 1,
  });
  const { gltf } = parseGlb(pass1);
  assert.equal(gltf.meshes.length, 1);
  assert.equal(
    gltf.meshes[0].primitives.length,
    2,
    'expected wide primitive split into 2 XZ cells',
  );

  for (const prim of gltf.meshes[0].primitives) {
    const posAcc = gltf.accessors[prim.attributes.POSITION];
    const idxAcc = gltf.accessors[prim.indices];
    assert.equal(posAcc.count, 3, 'expected compacted vertex count of 3 per single-triangle cell');
    assert.equal(idxAcc.count, 3, 'expected 1 triangle per cell');
    assert.ok(
      posAcc.max[0] - posAcc.min[0] < 10 && posAcc.max[2] - posAcc.min[2] < 10,
      `expected tight cell bounding box, got min=${posAcc.min} max=${posAcc.max}`,
    );
  }

  const pass2 = await optimizeCityGlbBuffer(pass1, {
    cellSize: 160,
    minSplitTriangles: 1,
    minCellTriangles: 1,
  });
  assert.equal(Buffer.compare(pass1, pass2), 0, 'expected spatial splitting to be idempotent');
});

test('optimizeCityGlbBuffer strips NORMAL and welds coincident vertices on flat-shaded primitives while preserving flipped-normal primitives', async () => {
  const encModule = await draco3d.createEncoderModule({});

  // Two triangles forming a unit quad with unwelded duplicate vertices (6 verts -> 4 welded verts).
  const flatQuadPos = new Float32Array([0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 0, 0, 1, 1, 0, 0, 1, 0]);
  const flatQuadNorm = new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]);
  const flatQuadIdx = new Uint32Array([0, 1, 2, 3, 4, 5]);
  assert.equal(isFlatShadedPrimitive(flatQuadPos, flatQuadNorm, flatQuadIdx), true);
  const weldedCheck = weldPositions(flatQuadPos, flatQuadIdx);
  assert.equal(weldedCheck.positions.length / 3, 4, 'expected 6 duplicate quad verts welded to 4');
  assert.equal(weldedCheck.indices.length, 6, 'expected triangle index count preserved');

  // Inverted face normal relative to CCW winding must NOT be stripped.
  const flippedNorm = new Float32Array([0, 0, -1, 0, 0, -1, 0, 0, -1]);
  const triPos = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]);
  const triIdx = new Uint32Array([0, 1, 2]);
  assert.equal(isFlatShadedPrimitive(triPos, flippedNorm, triIdx), false);

  const flatEncoded = await encodeTestDracoMesh(encModule, flatQuadPos, flatQuadNorm, flatQuadIdx);
  const flippedEncoded = await encodeTestDracoMesh(encModule, triPos, flippedNorm, triIdx);

  const input = buildSyntheticDracoGlb({
    materials: [{ name: 'flat_mat' }, { name: 'flipped_mat' }],
    buffers: [flatEncoded.bytes, flippedEncoded.bytes],
    accessors: [
      { componentType: 5126, count: 6, type: 'VEC3', min: [0, 0, 0], max: [1, 1, 0] },
      { componentType: 5126, count: 6, type: 'VEC3' },
      { componentType: 5123, count: 6, type: 'SCALAR' },
      { componentType: 5126, count: 3, type: 'VEC3', min: [0, 0, 0], max: [1, 1, 0] },
      { componentType: 5126, count: 3, type: 'VEC3' },
      { componentType: 5123, count: 3, type: 'SCALAR' },
    ],
    meshes: [
      {
        name: 'Instanced_Mixed',
        primitives: [
          {
            attributes: { POSITION: 0, NORMAL: 1 },
            indices: 2,
            material: 0,
            extensions: {
              KHR_draco_mesh_compression: { bufferView: 0, attributes: flatEncoded.dracoAttrs },
            },
          },
          {
            attributes: { POSITION: 3, NORMAL: 4 },
            indices: 5,
            material: 1,
            extensions: {
              KHR_draco_mesh_compression: { bufferView: 1, attributes: flippedEncoded.dracoAttrs },
            },
          },
        ],
      },
    ],
    nodes: [
      { name: 'Inst_1', mesh: 0, translation: [0, 0, 0] },
      { name: 'Inst_2', mesh: 0, translation: [5, 0, 0] },
    ],
    sceneNodes: [0, 1],
  });

  const pass1 = await optimizeCityGlbBuffer(input);
  const { gltf } = parseGlb(pass1);
  const [flatPrim, flippedPrim] = gltf.meshes[0].primitives;

  assert.equal(flatPrim.attributes.NORMAL, undefined, 'flat primitive must have NORMAL stripped');
  assert.equal(
    flatPrim.extensions.KHR_draco_mesh_compression.attributes.NORMAL,
    undefined,
    'flat Draco extension must omit NORMAL',
  );
  assert.equal(
    gltf.accessors[flatPrim.attributes.POSITION].count,
    4,
    'flat primitive coincident vertices must be welded from 6 to 4',
  );
  assert.equal(gltf.accessors[flatPrim.indices].count, 6);

  assert.notEqual(
    flippedPrim.attributes.NORMAL,
    undefined,
    'flipped-normal primitive must preserve NORMAL',
  );
  assert.notEqual(
    flippedPrim.extensions.KHR_draco_mesh_compression.attributes.NORMAL,
    undefined,
    'flipped-normal Draco extension must preserve NORMAL',
  );

  // Second pass must be byte-for-byte identical.
  const pass2 = await optimizeCityGlbBuffer(pass1);
  assert.equal(Buffer.compare(pass1, pass2), 0, 'second pass must be byte-for-byte identical');
});

test('ciudad.glb runtime backface culling and PBR batch merging reduce draw calls to <= 331 while preserving open-sheet DoubleSide materials', async () => {
  const openSheetAllowlist = new Set([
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

  const { city } = reconstructCiudadScene();
  let expectedOpenSheetInstances = 0;
  let expectedClosedSolidInstances = 0;
  city.traverse((obj) => {
    if (obj.isMesh) {
      const count = obj.isInstancedMesh ? obj.count : 1;
      const isOpenSheet =
        openSheetAllowlist.has(obj.material.name) || obj.material.userData?.openSheet === true;
      if (isOpenSheet) expectedOpenSheetInstances += count;
      else expectedClosedSolidInstances += count;
    }
  });

  await optimizeInstancingAsync(city, {
    frameBudgetMs: 12,
    yieldFrame: () => Promise.resolve(),
  });

  const batches = [];
  city.traverse((obj) => {
    if (obj.isBatchedMesh) batches.push(obj);
  });

  assert.ok(
    batches.length <= 331,
    `expected <= 331 BatchedMesh objects on ciudad.glb (regression if per-UUID splitting returns), got ${batches.length}`,
  );

  const frontSideBatches = batches.filter((b) => b.material.side === THREE.FrontSide);
  const doubleSideBatches = batches.filter((b) => b.material.side === THREE.DoubleSide);

  assert.ok(
    frontSideBatches.length > 0,
    'expected closed-solid city batches to use THREE.FrontSide (regression if global DoubleSide returns)',
  );
  assert.ok(
    doubleSideBatches.length > 0,
    'expected allowlisted open-sheet batches to retain THREE.DoubleSide',
  );
  assert.equal(
    frontSideBatches.length + doubleSideBatches.length,
    batches.length,
    'every static city batch must be FrontSide or DoubleSide',
  );

  // Every open-sheet mesh instance must end up in a DoubleSide batch, and every closed-solid
  // mesh instance must end up in a FrontSide batch.
  const actualDoubleInstances = doubleSideBatches.reduce((sum, b) => sum + b.instanceCount, 0);
  const actualFrontInstances = frontSideBatches.reduce((sum, b) => sum + b.instanceCount, 0);

  assert.equal(
    actualDoubleInstances,
    expectedOpenSheetInstances,
    `expected all ${expectedOpenSheetInstances} open-sheet instances in DoubleSide batches, got ${actualDoubleInstances}`,
  );
  assert.equal(
    actualFrontInstances,
    expectedClosedSolidInstances,
    `expected all ${expectedClosedSolidInstances} closed-solid instances in FrontSide batches, got ${actualFrontInstances}`,
  );

  // Every merged batch must use a white base MeshStandardMaterial and populate _colorsTexture.
  const mergedBatches = batches.filter((b) => b.name.includes('Merged_'));
  assert.ok(mergedBatches.length > 0, 'expected merged PBR batches on ciudad.glb');
  for (const batch of mergedBatches) {
    assert.equal(batch.material.color.getHex(), 0xffffff, `${batch.name} base color must be white`);
    assert.ok(
      batch._colorsTexture !== null,
      `${batch.name} must allocate per-instance _colorsTexture via setColorAt()`,
    );
  }
});

test('optimizeInstancingAsync merges untextured opaque diffuse and emissive PBR materials with per-instance colors and falls back cleanly for incompatible materials', async () => {
  const root = new THREE.Group();
  const boxGeo = new THREE.BoxGeometry(1, 1, 1);

  // 1. Two opaque closed-solid diffuse materials with matching PBR signature -> merge into 1 FrontSide batch
  const redWall = new THREE.MeshStandardMaterial({
    name: 'Coco | rose',
    color: new THREE.Color(0.8, 0.1, 0.2),
    roughness: 0.8,
    metalness: 0,
    side: THREE.DoubleSide,
  });
  const blueWall = new THREE.MeshStandardMaterial({
    name: 'Coco | blue',
    color: new THREE.Color(0.1, 0.2, 0.9),
    roughness: 0.8,
    metalness: 0,
    side: THREE.DoubleSide,
  });

  // 2. Two allowlisted open-sheet emissive petals with sub-1.0 and >1.0 emissive scaling -> merge into 1 DoubleSide emissive batch
  const petal0 = new THREE.MeshStandardMaterial({
    name: 'Coco | petal0',
    color: new THREE.Color(0.66, 0.05, 0.01),
    emissive: new THREE.Color(0.66 * 0.68, 0.05 * 0.68, 0.01 * 0.68),
    emissiveIntensity: 1.0,
    roughness: 0.8,
    metalness: 0,
    side: THREE.DoubleSide,
  });
  const petal4 = new THREE.MeshStandardMaterial({
    name: 'Coco | petal4',
    color: new THREE.Color(1.0, 0.58, 0.05),
    emissive: new THREE.Color(1.0, 0.58, 0.05),
    emissiveIntensity: 1.12,
    roughness: 0.8,
    metalness: 0,
    side: THREE.DoubleSide,
  });

  // 3. Two closed-solid neon emissive materials -> merge into 1 FrontSide emissive batch
  const amberLamp = new THREE.MeshStandardMaterial({
    name: 'Coco | amber',
    color: new THREE.Color(1.0, 0.53, 0.07),
    emissive: new THREE.Color(1.0, 0.53, 0.07),
    emissiveIntensity: 2.7,
    roughness: 0.3,
    metalness: 0,
    side: THREE.DoubleSide,
  });
  const aquaLamp = new THREE.MeshStandardMaterial({
    name: 'Coco | aqua',
    color: new THREE.Color(0.06, 1.0, 0.9),
    emissive: new THREE.Color(0.06, 1.0, 0.9),
    emissiveIntensity: 2.05,
    roughness: 0.3,
    metalness: 0,
    side: THREE.DoubleSide,
  });

  // 4. Fallback materials that must NOT merge into the diffuse/emissive groups:
  const texturedMat = new THREE.MeshStandardMaterial({
    name: 'textured',
    color: new THREE.Color(0.5, 0.5, 0.5),
    roughness: 0.8,
    metalness: 0,
    map: new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1),
    side: THREE.DoubleSide,
  });
  const transparentMat = new THREE.MeshStandardMaterial({
    name: 'transparent',
    color: new THREE.Color(0.5, 0.8, 1.0),
    roughness: 0.8,
    metalness: 0,
    transparent: true,
    opacity: 0.6,
    side: THREE.DoubleSide,
  });
  const customShaderMat = new THREE.MeshStandardMaterial({
    name: 'custom-shader',
    color: new THREE.Color(0.4, 0.6, 0.2),
    roughness: 0.8,
    metalness: 0,
    side: THREE.DoubleSide,
  });
  customShaderMat.onBeforeCompile = () => {};
  const mismatchedEmissiveMat = new THREE.MeshStandardMaterial({
    name: 'mismatched-emissive',
    color: new THREE.Color(0.9, 0.1, 0.1),
    emissive: new THREE.Color(0.1, 0.2, 0.9),
    emissiveIntensity: 1.5,
    roughness: 0.3,
    metalness: 0,
    side: THREE.DoubleSide,
  });

  const allMeshes = [
    new THREE.Mesh(boxGeo, redWall),
    new THREE.Mesh(boxGeo, blueWall),
    new THREE.Mesh(boxGeo, petal0),
    new THREE.Mesh(boxGeo, petal4),
    new THREE.Mesh(boxGeo, amberLamp),
    new THREE.Mesh(boxGeo, aquaLamp),
    new THREE.Mesh(boxGeo, texturedMat),
    new THREE.Mesh(boxGeo, transparentMat),
    new THREE.Mesh(boxGeo, customShaderMat),
    new THREE.Mesh(boxGeo, mismatchedEmissiveMat),
  ];
  for (let i = 0; i < allMeshes.length; i++) {
    allMeshes[i].position.set(i * 3, 0, 0);
    root.add(allMeshes[i]);
  }

  await optimizeInstancingAsync(root);

  const batches = [];
  root.traverse((obj) => {
    if (obj.isBatchedMesh) batches.push(obj);
  });

  // 3 merged groups (diffuse FrontSide, petal emissive DoubleSide, lamp emissive FrontSide)
  // + 4 fallback per-UUID groups = 7 batches total.
  assert.equal(
    batches.length,
    7,
    `expected 7 batches (3 merged + 4 fallback), got ${batches.length}`,
  );

  // Verify merged diffuse batch
  const mergedDiffuse = batches.find((b) => b.name.includes('Merged_PBR_Front'));
  assert.ok(mergedDiffuse, 'expected merged FrontSide diffuse PBR batch');
  assert.equal(mergedDiffuse.instanceCount, 2);
  assert.equal(mergedDiffuse.material.side, THREE.FrontSide);
  assert.equal(mergedDiffuse.material.color.getHex(), 0xffffff);
  const c0 = new THREE.Color();
  const c1 = new THREE.Color();
  mergedDiffuse.getColorAt(0, c0);
  mergedDiffuse.getColorAt(1, c1);
  assert.ok(
    Math.abs(c0.r - 0.8) < 1e-5 && Math.abs(c0.g - 0.1) < 1e-5 && Math.abs(c0.b - 0.2) < 1e-5,
  );
  assert.ok(
    Math.abs(c1.r - 0.1) < 1e-5 && Math.abs(c1.g - 0.2) < 1e-5 && Math.abs(c1.b - 0.9) < 1e-5,
  );

  // Verify merged open-sheet emissive batch (petals)
  const mergedPetals = batches.find((b) => b.name.includes('Merged_Emissive_Double'));
  assert.ok(mergedPetals, 'expected merged DoubleSide emissive batch for allowlisted petals');
  assert.equal(mergedPetals.instanceCount, 2);
  assert.equal(mergedPetals.material.side, THREE.DoubleSide);
  assert.equal(mergedPetals.material.color.getHex(), 0xffffff);
  assert.equal(mergedPetals.material.emissive.getHex(), 0xffffff);
  assert.equal(mergedPetals.material.emissiveIntensity, 1);

  const fakeShader = { fragmentShader: '#include <emissivemap_fragment>' };
  mergedPetals.material.onBeforeCompile(fakeShader);
  assert.ok(
    fakeShader.fragmentShader.includes('totalEmissiveRadiance *= vColor.rgb * vColor.a;'),
    'merged emissive material must inject vColor.rgb * vColor.a emissive shader hook',
  );
  assert.ok(
    fakeShader.fragmentShader.includes('USE_COLOR_ALPHA'),
    'merged emissive shader hook must guard on USE_COLOR_ALPHA for BatchedMesh',
  );

  const p0 = new THREE.Vector4();
  const p1 = new THREE.Vector4();
  mergedPetals.getColorAt(0, p0);
  mergedPetals.getColorAt(1, p1);
  assert.ok(Math.abs(p0.x - 0.66) < 1e-5 && Math.abs(p0.w - 0.68) < 1e-4);
  assert.ok(Math.abs(p1.x - 1.0) < 1e-5 && Math.abs(p1.w - 1.12) < 1e-4);

  // Verify merged closed-solid emissive batch (lamps)
  const mergedLamps = batches.find((b) => b.name.includes('Merged_Emissive_Front'));
  assert.ok(mergedLamps, 'expected merged FrontSide emissive batch for neon lamps');
  assert.equal(mergedLamps.instanceCount, 2);
  assert.equal(mergedLamps.material.side, THREE.FrontSide);
  const l0 = new THREE.Vector4();
  const l1 = new THREE.Vector4();
  mergedLamps.getColorAt(0, l0);
  mergedLamps.getColorAt(1, l1);
  assert.ok(Math.abs(l0.w - 2.7) < 1e-4);
  assert.ok(Math.abs(l1.w - 2.05) < 1e-4);

  // Verify fallback batches retained their own materials and expected culling sides
  const texBatch = batches.find((b) => b.material === texturedMat);
  const transBatch = batches.find((b) => b.material === transparentMat);
  const shaderBatch = batches.find((b) => b.material === customShaderMat);
  const mismatchBatch = batches.find((b) => b.material === mismatchedEmissiveMat);
  assert.ok(texBatch && texBatch.instanceCount === 1);
  assert.equal(texBatch.material.side, THREE.FrontSide);
  assert.ok(transBatch && transBatch.instanceCount === 1);
  assert.equal(transBatch.material.side, THREE.DoubleSide);
  assert.ok(shaderBatch && shaderBatch.instanceCount === 1);
  assert.equal(shaderBatch.material.side, THREE.FrontSide);
  assert.ok(mismatchBatch && mismatchBatch.instanceCount === 1);
  assert.equal(mismatchBatch.material.side, THREE.FrontSide);
});

test('optimizeInstancingAsync isolates oversized primitives into a dedicated batch without inflating co-located local cell bounds', async () => {
  const root = new THREE.Group();
  const mat = new THREE.MeshStandardMaterial({ name: 'plaza_stone' });

  // Local cell (0, 0) meshes tightly clustered near (20, 0, 20)
  const localGeo = new THREE.BoxGeometry(10, 4, 10);
  const localA = new THREE.Mesh(localGeo, mat);
  localA.position.set(15, 2, 15);
  const localB = new THREE.Mesh(localGeo, mat);
  localB.position.set(25, 2, 25);

  // Oversized mesh centered in the same (0, 0) cell, spanning 420m along X (> 180m default maxCellSpan)
  const oversizedXGeo = new THREE.BoxGeometry(420, 2, 12);
  const oversizedX = new THREE.Mesh(oversizedXGeo, mat);
  oversizedX.position.set(20, 1, 20);

  // Second oversized mesh spanning 260m along Z (> 180m)
  const oversizedZGeo = new THREE.BoxGeometry(12, 2, 260);
  const oversizedZ = new THREE.Mesh(oversizedZGeo, mat);
  oversizedZ.position.set(20, 1, 20);

  root.add(localA, localB, oversizedX, oversizedZ);

  await optimizeInstancingAsync(root, {
    frameBudgetMs: 0,
    minMaterialTriangles: 1,
    minCellTriangles: 1,
    maxCellSpan: 180,
  });

  const batches = [];
  root.traverse((obj) => {
    if (obj.isBatchedMesh) batches.push(obj);
  });

  assert.equal(batches.length, 2, `expected 1 local + 1 oversized batch, got ${batches.length}`);

  const oversizedBatch = batches.find((b) => b.name.endsWith('_oversized'));
  const localBatch = batches.find((b) => !b.name.endsWith('_oversized'));
  assert.ok(oversizedBatch, 'expected a dedicated _oversized BatchedMesh');
  assert.ok(localBatch, 'expected a separate local cell BatchedMesh');

  assert.equal(oversizedBatch.instanceCount, 2, 'both X- and Z-oversized meshes must be isolated');
  assert.equal(localBatch.instanceCount, 2, 'local cell meshes must remain grouped together');
  assert.equal(oversizedBatch.frustumCulled, true);
  assert.equal(oversizedBatch.perObjectFrustumCulled, false);
  assert.equal(localBatch.frustumCulled, true);
  assert.equal(localBatch.perObjectFrustumCulled, false);

  assert.ok(
    localBatch.boundingSphere.radius < 25,
    `expected uninflated local cell boundingSphere radius < 25m, got ${localBatch.boundingSphere.radius.toFixed(2)}m`,
  );
  assert.ok(
    oversizedBatch.boundingSphere.radius > 200,
    `expected oversized batch boundingSphere radius > 200m, got ${oversizedBatch.boundingSphere.radius.toFixed(2)}m`,
  );
});

test('isolating oversized primitives and scaling camera.far by preset cuts submitted triangles on ciudad.glb while keeping batch count bounded', async () => {
  const { city: unisolatedCity } = reconstructCiudadScene();
  await optimizeInstancingAsync(unisolatedCity, { maxCellSpan: 0 });
  freezeStaticMatrices(unisolatedCity);

  const { city: isolatedCity } = reconstructCiudadScene();
  await optimizeInstancingAsync(isolatedCity);
  freezeStaticMatrices(isolatedCity);

  function collectBatchesAndTris(cityRoot) {
    const batches = [];
    cityRoot.traverse((obj) => {
      if (obj.isBatchedMesh) batches.push(obj);
    });
    const scene = new THREE.Scene();
    const initCam = new THREE.PerspectiveCamera(65, 16 / 9, 0.085, 1400);
    initCam.updateMatrixWorld(true);
    const trisByBatch = new Map();
    for (const batch of batches) {
      batch.onBeforeRender({}, scene, initCam, batch.geometry, batch.material);
      let tris = 0;
      for (let i = 0; i < batch._multiDrawCount; i++) {
        tris += batch._multiDrawCounts[i] / 3;
      }
      trisByBatch.set(batch, tris);
    }
    return { batches, trisByBatch };
  }

  const unisolated = collectBatchesAndTris(unisolatedCity);
  const isolated = collectBatchesAndTris(isolatedCity);

  assert.ok(
    isolated.batches.length <= 290,
    `expected total BatchedMesh count <= 290, got ${isolated.batches.length}`,
  );
  const oversizedBatches = isolated.batches.filter((b) => b.name.endsWith('_oversized'));
  assert.ok(oversizedBatches.length > 0, 'expected dedicated _oversized batches on ciudad.glb');

  // Previously inflated local 140m cells must shrink below 200m radius once oversized primitives are isolated.
  const unisolatedByName = new Map(unisolated.batches.map((b) => [b.name, b]));
  for (const batch of isolated.batches) {
    const isLocal140mCell =
      /_-?\d+_-?\d+$/.test(batch.name) && !/_[cs]_-?\d+_-?\d+$/.test(batch.name);
    if (!isLocal140mCell) continue;
    const before = unisolatedByName.get(batch.name);
    if (
      before &&
      before.boundingSphere.radius > 200 &&
      batch.instanceCount < before.instanceCount
    ) {
      assert.ok(
        batch.boundingSphere.radius < 200,
        `expected ${batch.name} to shrink below 200m after oversized isolation, got ${batch.boundingSphere.radius.toFixed(1)}m (was ${before.boundingSphere.radius.toFixed(1)}m)`,
      );
    }
  }

  const projScreenMatrix = new THREE.Matrix4();
  const frustum = new THREE.Frustum();

  function measurePlazaFourYaw({ batches, trisByBatch }, far) {
    let sum = 0;
    let yaw180 = 0;
    for (const yawDeg of [0, 90, 180, 270]) {
      const cam = new THREE.PerspectiveCamera(65, 16 / 9, 0.085, far);
      cam.position.set(0, 2.5, -40);
      cam.rotation.order = 'YXZ';
      cam.rotation.y = (yawDeg * Math.PI) / 180;
      cam.updateMatrixWorld(true);
      projScreenMatrix.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
      frustum.setFromProjectionMatrix(projScreenMatrix);
      let vis = 0;
      for (const batch of batches) {
        if (frustum.intersectsObject(batch)) vis += trisByBatch.get(batch);
      }
      sum += vis;
      if (yawDeg === 180) yaw180 = vis;
    }
    return { avg: sum / 4, yaw180 };
  }

  const baselinePlaza = measurePlazaFourYaw(unisolated, GRAPHICS_PRESETS.high.drawDistance);
  const isolatedPlaza = measurePlazaFourYaw(isolated, GRAPHICS_PRESETS.high.drawDistance);
  const avgSaved = baselinePlaza.avg - isolatedPlaza.avg;
  const yaw180Saved = baselinePlaza.yaw180 - isolatedPlaza.yaw180;

  assert.ok(
    avgSaved >= 60_000,
    `expected >= 60,000 fewer avg triangles/frame from plaza at high preset, saved ${Math.round(avgSaved)}`,
  );
  assert.ok(
    yaw180Saved >= 100_000,
    `expected >= 100,000 fewer triangles at Yaw 180, saved ${Math.round(yaw180Saved)}`,
  );

  // Low preset (720 m far plane + far-tier LOD culling) keeps northern skyline silhouettes intact
  // while culling distant detail/town batches strictly below both high preset and the 550 m baseline.
  const farLod = createCityFarLodController(isolatedCity);
  function measureViewpoint({ batches, trisByBatch }, pos, look, far, preset = null) {
    const cam = new THREE.PerspectiveCamera(65, 16 / 9, 0.085, far);
    cam.position.set(...pos);
    cam.lookAt(...look);
    cam.updateMatrixWorld(true);
    if (preset) {
      farLod.update(cam.position, preset, { force: true });
    } else {
      farLod.reset();
    }
    projScreenMatrix.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
    frustum.setFromProjectionMatrix(projScreenMatrix);
    let vis = 0;
    for (const batch of batches) {
      if (batch.visible && frustum.intersectsObject(batch)) vis += trisByBatch.get(batch);
    }
    return vis;
  }

  const highEastAlley = measureViewpoint(
    isolated,
    [350, 10, -250],
    [-350, 10, -250],
    GRAPHICS_PRESETS.high.drawDistance,
    'high',
  );
  const baseline550EastAlley = measureViewpoint(
    isolated,
    [350, 10, -250],
    [-350, 10, -250],
    550,
    null,
  );
  const lowEastAlley = measureViewpoint(
    isolated,
    [350, 10, -250],
    [-350, 10, -250],
    GRAPHICS_PRESETS.low.drawDistance,
    'low',
  );
  farLod.reset();
  assert.ok(
    lowEastAlley < highEastAlley,
    `expected low preset (far=${GRAPHICS_PRESETS.low.drawDistance} + far LOD) to cull distant triangles vs high (far=${GRAPHICS_PRESETS.high.drawDistance}): low=${lowEastAlley}, high=${highEastAlley}`,
  );
  assert.ok(
    lowEastAlley <= baseline550EastAlley,
    `expected low preset (far=${GRAPHICS_PRESETS.low.drawDistance} + far LOD) not to regress triangle budget vs 550m baseline: low=${lowEastAlley}, baseline550=${baseline550EastAlley}`,
  );
});

test('weldPositions supports quantization-aware welding, removes degenerate triangles, and preserves COLOR_0 seams', () => {
  // Triangle 0: valid unit triangle. Triangle 1: collapses to a degenerate line on 14-bit grid.
  const positions = new Float32Array([
    0, 0, 0, 100, 0, 0, 0, 100, 0,
    // Near-coincident copies of (0,0,0) within 14-bit step (100 / 16383 = 0.0061)
    0.001, 0, 0, 0.002, 0, 0, 50, 50, 0,
  ]);
  const indices = new Uint32Array([0, 1, 2, 3, 4, 5]);
  const welded = weldPositions(positions, indices, { quantizationBits: 14 });
  assert.equal(welded.indices.length, 3, 'degenerate triangle must be dropped after welding');
  assert.equal(welded.positions.length / 3, 3, 'unreferenced vertices must be compacted away');

  // Vertices at the exact same position with DIFFERENT colors must NOT be welded together.
  const seamPos = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, -1, 0]);
  const seamIdx = new Uint32Array([0, 1, 2, 3, 4, 5]);
  const seamColors = new Uint16Array([
    65535, 0, 0, 65535, 65535, 0, 0, 65535, 65535, 0, 0, 65535, 0, 0, 65535, 65535, 0, 0, 65535,
    65535, 0, 0, 65535, 65535,
  ]);
  const weldedSeam = weldPositions(seamPos, seamIdx, {
    quantizationBits: 14,
    colors: seamColors,
    colorComponents: 4,
  });
  assert.equal(weldedSeam.indices.length, 6, 'both colored triangles must be preserved');
  assert.equal(
    weldedSeam.positions.length / 3,
    6,
    'coincident vertices with distinct COLOR_0 values must not be welded across material seams',
  );
  assert.equal(weldedSeam.colors.length, 24);
});

test('partitionMergedGeometryBySpatialGrid routes sparse cells through 2x2 coarse, 4x4 super-cells, and whole-bucket fallback', () => {
  // Build triangles in distinct XZ cells:
  // - Cell (0, 0): 6 tris -> meets minCellTriangles (5) -> fine cell f:0,0
  // - Cells (2, 0) & (3, 0): 3 tris each -> 2x2 coarse c:1,0 has 6 tris -> meets minCoarseTriangles (5)
  // - Cells (4, 0) & (6, 0): 3 tris each -> coarse c:2,0 (3) + c:3,0 (3) -> 4x4 super s:1,0 has 6 tris -> meets minSuperTriangles (5)
  // - Cells (100, 100) & (-100, -100): 1 tri each -> super cells under floor -> whole-bucket fallback
  const coords = [];
  const indices = [];
  function addTrisInCell(gx, gz, count) {
    const baseX = gx * 100 + 10;
    const baseZ = gz * 100 + 10;
    for (let t = 0; t < count; t++) {
      const v = coords.length / 3;
      coords.push(baseX, 0, baseZ, baseX + 1, 0, baseZ, baseX, 1, baseZ);
      indices.push(v, v + 1, v + 2);
    }
  }
  addTrisInCell(0, 0, 6);
  addTrisInCell(2, 0, 3);
  addTrisInCell(3, 0, 3);
  addTrisInCell(4, 0, 3);
  addTrisInCell(6, 0, 3);
  addTrisInCell(100, 100, 1);
  addTrisInCell(-100, -100, 1);

  const chunks = partitionMergedGeometryBySpatialGrid(
    new Float32Array(coords),
    null,
    new Uint32Array(indices),
    {
      cellSize: 100,
      minSplitTriangles: 5,
      minCellTriangles: 5,
      minCoarseTriangles: 5,
      minSuperTriangles: 5,
    },
  );
  const byTag = new Map(chunks.map((c) => [c.spatialCell, c.indices.length / 3]));
  assert.equal(byTag.get('f:0,0'), 6, 'dense fine cell must stay fine');
  assert.equal(byTag.get('c:1,0'), 6, 'adjacent sparse fine cells must merge into 2x2 coarse cell');
  assert.equal(
    byTag.get('s:1,0'),
    6,
    'adjacent sparse coarse cells must merge into 4x4 super-cell',
  );
  assert.equal(byTag.get('fallback'), 2, 'isolated tiny super-cells must merge into fallback');
  assert.equal(chunks.length, 4);
});

test('optimizeCityGlbBuffer merges compatible flat PBR and proportional emissive materials into COLOR_0 primitives idempotently', async () => {
  const encModule = await draco3d.createEncoderModule({});
  const decModule = await draco3d.createDecoderModule({});

  const triA = await encodeTestDracoMesh(
    encModule,
    new Float32Array([0, 0, 0, 2, 0, 0, 0, 2, 0]),
    null,
    new Uint32Array([0, 1, 2]),
  );
  const triB = await encodeTestDracoMesh(
    encModule,
    new Float32Array([3, 0, 0, 5, 0, 0, 3, 2, 0]),
    null,
    new Uint32Array([0, 1, 2]),
  );

  const materials = [
    {
      name: 'Coco | rose',
      doubleSided: true,
      pbrMetallicRoughness: { baseColorFactor: [0.8, 0.1, 0.2, 1], roughnessFactor: 0.8 },
    },
    {
      name: 'Coco | blue',
      doubleSided: true,
      pbrMetallicRoughness: { baseColorFactor: [0.1, 0.2, 0.9, 1], roughnessFactor: 0.8 },
    },
    {
      name: 'Coco | amber',
      doubleSided: true,
      pbrMetallicRoughness: { baseColorFactor: [1.0, 0.5, 0.1, 1], roughnessFactor: 0.3 },
      emissiveFactor: [1.0, 0.5, 0.1],
      extensions: { KHR_materials_emissive_strength: { emissiveStrength: 3.0 } },
    },
    {
      name: 'Coco | aqua',
      doubleSided: true,
      pbrMetallicRoughness: { baseColorFactor: [0.1, 1.0, 0.9, 1], roughnessFactor: 0.3 },
      emissiveFactor: [0.1, 1.0, 0.9],
      extensions: { KHR_materials_emissive_strength: { emissiveStrength: 1.5 } },
    },
  ];
  assert.equal(
    classifyGltfMaterial(materials[0], 0).key,
    classifyGltfMaterial(materials[1], 1).key,
  );
  assert.equal(
    classifyGltfMaterial(materials[2], 2).key,
    classifyGltfMaterial(materials[3], 3).key,
  );

  const input = buildSyntheticDracoGlb({
    materials,
    buffers: [triA.bytes, triB.bytes],
    accessors: [
      { componentType: 5126, count: 3, type: 'VEC3', min: [0, 0, 0], max: [2, 2, 0] },
      { componentType: 5123, count: 3, type: 'SCALAR' },
      { componentType: 5126, count: 3, type: 'VEC3', min: [3, 0, 0], max: [5, 2, 0] },
      { componentType: 5123, count: 3, type: 'SCALAR' },
    ],
    meshes: [
      {
        name: 'Archetype | TestSpire',
        primitives: [
          {
            attributes: { POSITION: 0 },
            indices: 1,
            material: 0,
            extensions: {
              KHR_draco_mesh_compression: { bufferView: 0, attributes: triA.dracoAttrs },
            },
          },
          {
            attributes: { POSITION: 2 },
            indices: 3,
            material: 1,
            extensions: {
              KHR_draco_mesh_compression: { bufferView: 1, attributes: triB.dracoAttrs },
            },
          },
          {
            attributes: { POSITION: 0 },
            indices: 1,
            material: 2,
            extensions: {
              KHR_draco_mesh_compression: { bufferView: 0, attributes: triA.dracoAttrs },
            },
          },
          {
            attributes: { POSITION: 2 },
            indices: 3,
            material: 3,
            extensions: {
              KHR_draco_mesh_compression: { bufferView: 1, attributes: triB.dracoAttrs },
            },
          },
        ],
      },
    ],
    nodes: [
      { name: 'Spire_1', mesh: 0, translation: [0, 0, 0] },
      { name: 'Spire_2', mesh: 0, translation: [20, 0, 0] },
    ],
    sceneNodes: [0, 1],
  });

  const pass1 = await optimizeCityGlbBuffer(input);
  const { gltf, bin } = parseGlb(pass1);
  assert.equal(gltf.meshes.length, 1);
  assert.equal(
    gltf.meshes[0].primitives.length,
    2,
    'expected 4 compatible flat primitives merged into 2 COLOR_0 primitives (1 diffuse + 1 emissive)',
  );
  assert.equal(gltf.materials.length, 2, 'unused source materials must be pruned');

  const emissivePrim = gltf.meshes[0].primitives.find(
    (p) => gltf.materials[p.material].extras?.emissiveVColor === true,
  );
  assert.ok(emissivePrim, 'expected merged emissive COLOR_0 primitive');
  assert.notEqual(emissivePrim.attributes.COLOR_0, undefined);
  const emissiveMat = gltf.materials[emissivePrim.material];
  assert.equal(emissiveMat.extensions.KHR_materials_emissive_strength.emissiveStrength, 3.0);

  // Decode Draco COLOR_0 and verify normalized emissive scale in alpha (3.0/3.0=1.0 and 1.5/3.0=0.5).
  const ext = emissivePrim.extensions.KHR_draco_mesh_compression;
  const bv = gltf.bufferViews[ext.bufferView];
  const bytes = bin.subarray(bv.byteOffset ?? 0, (bv.byteOffset ?? 0) + bv.byteLength);
  const decoder = new decModule.Decoder();
  const decBuf = new decModule.DecoderBuffer();
  const dmesh = new decModule.Mesh();
  try {
    decBuf.Init(new Int8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength), bytes.byteLength);
    assert.ok(decoder.DecodeBufferToMesh(decBuf, dmesh).ok());
    const colAttr = decoder.GetAttributeByUniqueId(dmesh, ext.attributes.COLOR_0);
    const colArr = new decModule.DracoUInt16Array();
    try {
      decoder.GetAttributeUInt16ForAllPoints(dmesh, colAttr, colArr);
      const alphas = new Set();
      for (let i = 0; i < dmesh.num_points(); i++) {
        alphas.add(Math.round((colArr.GetValue(i * 4 + 3) / 65535) * 10) / 10);
      }
      assert.deepEqual(
        [...alphas].sort(),
        [0.5, 1],
        'expected normalized emissive scales in alpha',
      );
    } finally {
      decModule.destroy(colArr);
    }
  } finally {
    decModule.destroy(dmesh);
    decModule.destroy(decBuf);
    decModule.destroy(decoder);
  }

  const pass2 = await optimizeCityGlbBuffer(pass1);
  assert.equal(Buffer.compare(pass1, pass2), 0, 'offline COLOR_0 merging must be idempotent');
});

test('optimizeInstancingAsync wires emissive vColor shader for offline vertex-colored emissive materials and composes with BatchedMesh instance colors', async () => {
  const root = new THREE.Group();
  const boxGeo = new THREE.BoxGeometry(1, 1, 1);
  const vCount = boxGeo.getAttribute('position').count;
  const colArr = new Uint16Array(vCount * 4).fill(65535);
  boxGeo.setAttribute('color', new THREE.BufferAttribute(colArr, 4, true));

  // Single offline vertex-colored emissive material -> stays on its own material with emissive shader hook applied.
  const singleVColEmissive = new THREE.MeshStandardMaterial({
    name: 'Coco | VCol_Emissive_Double_r80_m0',
    color: 0xffffff,
    emissive: 0xffffff,
    emissiveIntensity: 1.12,
    roughness: 0.8,
    metalness: 0,
    vertexColors: true,
    side: THREE.DoubleSide,
  });
  singleVColEmissive.userData = { offlineVertexColor: true, emissiveVColor: true, openSheet: true };

  // Two compatible offline vertex-colored emissive materials with different emissiveIntensity -> merge at runtime
  // while preserving vertexColors=true and passing (1, 1, 1, emissiveIntensity) via setColorAt().
  const vcolLampA = new THREE.MeshStandardMaterial({
    name: 'Coco | VCol_Emissive_A',
    color: 0xffffff,
    emissive: 0xffffff,
    emissiveIntensity: 2.7,
    roughness: 0.3,
    metalness: 0,
    vertexColors: true,
    side: THREE.FrontSide,
  });
  vcolLampA.userData = { offlineVertexColor: true, emissiveVColor: true };
  const vcolLampB = new THREE.MeshStandardMaterial({
    name: 'Coco | VCol_Emissive_B',
    color: 0xffffff,
    emissive: 0xffffff,
    emissiveIntensity: 1.8,
    roughness: 0.3,
    metalness: 0,
    vertexColors: true,
    side: THREE.FrontSide,
  });
  vcolLampB.userData = { offlineVertexColor: true, emissiveVColor: true };

  root.add(
    new THREE.Mesh(boxGeo, singleVColEmissive),
    new THREE.Mesh(boxGeo, vcolLampA),
    new THREE.Mesh(boxGeo, vcolLampB),
  );

  await optimizeInstancingAsync(root);

  const batches = [];
  root.traverse((obj) => {
    if (obj.isBatchedMesh) batches.push(obj);
  });
  assert.equal(
    batches.length,
    2,
    `expected 2 batches (1 single + 1 merged), got ${batches.length}`,
  );

  const petalBatch = batches.find((b) => b.material === singleVColEmissive);
  assert.ok(petalBatch, 'expected standalone offline vertex-colored emissive batch');
  assert.equal(
    petalBatch.material.side,
    THREE.DoubleSide,
    'openSheet userData must preserve DoubleSide',
  );
  const petalShader = { fragmentShader: '#include <emissivemap_fragment>' };
  petalBatch.material.onBeforeCompile(petalShader);
  assert.ok(
    petalShader.fragmentShader.includes('totalEmissiveRadiance *= vColor.rgb * vColor.a;'),
    'standalone offline vertex-colored emissive material must inject vColor emissive shader hook',
  );

  const mergedLampBatch = batches.find((b) => b.name.includes('Merged_Emissive_Front'));
  assert.ok(mergedLampBatch, 'expected runtime-merged offline vertex-colored emissive batch');
  assert.equal(mergedLampBatch.material.vertexColors, true, 'merged batch must keep vertexColors');
  const c0 = new THREE.Vector4();
  const c1 = new THREE.Vector4();
  mergedLampBatch.getColorAt(0, c0);
  mergedLampBatch.getColorAt(1, c1);
  assert.ok(
    Math.abs(c0.x - 1) < 1e-5 &&
      Math.abs(c0.y - 1) < 1e-5 &&
      Math.abs(c0.z - 1) < 1e-5 &&
      Math.abs(c0.w - 2.7) < 1e-4,
    `expected (1,1,1,2.7) instance color for vertex-colored emissive A, got ${c0.toArray()}`,
  );
  assert.ok(
    Math.abs(c1.x - 1) < 1e-5 &&
      Math.abs(c1.y - 1) < 1e-5 &&
      Math.abs(c1.z - 1) < 1e-5 &&
      Math.abs(c1.w - 1.8) < 1e-4,
    `expected (1,1,1,1.8) instance color for vertex-colored emissive B, got ${c1.toArray()}`,
  );
});

test('combined static ciudad.glb BatchedMesh + runtime expansion overlays and benches stay within combined draw-call and triangle ceilings', async () => {
  const STATIC_DRAW_CALL_CEILING = 331;
  const OVERLAY_DRAW_CALL_CEILING = 48;
  const RUNTIME_BENCH_DRAW_CALLS = 1;
  const RUNTIME_DRAW_CALL_CEILING = OVERLAY_DRAW_CALL_CEILING + RUNTIME_BENCH_DRAW_CALLS;
  const COMBINED_DRAW_CALL_CEILING = STATIC_DRAW_CALL_CEILING + RUNTIME_DRAW_CALL_CEILING;
  // Current runtime baseline is 55,920 triangles (45,720 batched overlays + 10,200 benches)
  // including all 33 pooled terrace-bridge skywalks, trolley station landing piers, and
  // rise-proportional stair treads (+0 draw calls).
  const RUNTIME_TRIANGLE_CEILING = 60_000;

  const { city } = reconstructCiudadScene();
  await optimizeInstancingAsync(city);
  freezeStaticMatrices(city);

  const scene = new THREE.Scene();
  scene.add(city);
  const overlays = buildExpansionOverlays(scene, district.overlays);
  const runtimeBenches = createRuntimeBenches(scene, district.benches);
  assert.ok(runtimeBenches, 'expected runtime benches handle');

  function countInstancedTriangles(mesh) {
    const geo = mesh.geometry;
    const trisPerInstance = geo.index ? geo.index.count / 3 : geo.attributes.position.count / 3;
    return trisPerInstance * mesh.count;
  }

  function countBatchedTriangles(mesh) {
    let tris = 0;
    for (let i = 0; i < mesh.instanceCount; i++) {
      const range = mesh.getGeometryRangeAt(mesh.getGeometryIdAt(i));
      if (range) tris += range.count / 3;
    }
    return tris;
  }

  let staticBatchedDrawCalls = 0;
  city.traverse((obj) => {
    if (obj.isBatchedMesh) staticBatchedDrawCalls += 1;
  });

  let overlayDrawCalls = 0;
  let overlayTriangles = 0;
  overlays.group.traverse((obj) => {
    if (!obj.visible) return;
    if (obj.isBatchedMesh) {
      overlayDrawCalls += 1;
      overlayTriangles += countBatchedTriangles(obj);
    } else if (obj.isInstancedMesh) {
      overlayDrawCalls += 1;
      overlayTriangles += countInstancedTriangles(obj);
    }
  });

  const benchDrawCalls = runtimeBenches.mesh.isInstancedMesh ? 1 : 0;
  const benchTriangles = countInstancedTriangles(runtimeBenches.mesh);

  const runtimeDrawCalls = overlayDrawCalls + benchDrawCalls;
  const combinedDrawCalls = staticBatchedDrawCalls + runtimeDrawCalls;
  const runtimeTriangles = overlayTriangles + benchTriangles;
  const overlayStats = overlays.getStats();

  try {
    assert.equal(
      overlayStats.overlays,
      worldCounts.overlays,
      `expected all ${worldCounts.overlays} expansion overlays mounted`,
    );
    assert.equal(
      runtimeBenches.count,
      worldCounts.runtimeBenches,
      `expected all ${worldCounts.runtimeBenches} runtime benches mounted`,
    );
    assert.ok(
      staticBatchedDrawCalls > 0 && staticBatchedDrawCalls <= STATIC_DRAW_CALL_CEILING,
      `expected static BatchedMesh draw calls in (0, ${STATIC_DRAW_CALL_CEILING}], got ${staticBatchedDrawCalls}`,
    );
    assert.ok(
      overlayDrawCalls > 0 && overlayDrawCalls <= OVERLAY_DRAW_CALL_CEILING,
      `expected runtime overlay draw calls in (0, ${OVERLAY_DRAW_CALL_CEILING}], got ${overlayDrawCalls}`,
    );
    assert.ok(
      overlayStats.sharedMaterials <= 4,
      `expected runtime overlay shared materials <= 4, got ${overlayStats.sharedMaterials}`,
    );
    assert.equal(
      benchDrawCalls,
      RUNTIME_BENCH_DRAW_CALLS,
      `expected exactly ${RUNTIME_BENCH_DRAW_CALLS} runtime bench InstancedMesh draw call`,
    );
    assert.ok(
      runtimeDrawCalls <= RUNTIME_DRAW_CALL_CEILING,
      `expected total runtime draw calls <= ${RUNTIME_DRAW_CALL_CEILING}, got ${runtimeDrawCalls}`,
    );
    assert.ok(
      combinedDrawCalls <= COMBINED_DRAW_CALL_CEILING,
      `expected combined static (${staticBatchedDrawCalls}) + runtime (${runtimeDrawCalls}) draw calls <= ${COMBINED_DRAW_CALL_CEILING}, got ${combinedDrawCalls}`,
    );
    assert.ok(
      runtimeTriangles > 0 && runtimeTriangles <= RUNTIME_TRIANGLE_CEILING,
      `expected combined runtime overlay (${overlayTriangles}) + bench (${benchTriangles}) triangles <= ${RUNTIME_TRIANGLE_CEILING}, got ${runtimeTriangles}`,
    );
  } finally {
    overlays.dispose();
    runtimeBenches.dispose();
  }
});

test('public/assets/ciudad.glb exports explicit glTF 2.0 metallicFactor values for dielectric and metal materials', () => {
  const buf = readFileSync(new URL('public/assets/ciudad.glb', rootDir));
  const { gltf } = parseGlb(buf);
  const metalNames = new Set(['Coco | iron', 'Coco | bronze', 'Coco | gold', 'Coco | verdigris']);
  const seenMetals = new Set();

  assert.ok((gltf.materials ?? []).length > 0, 'expected materials in ciudad.glb');
  for (const matDef of gltf.materials) {
    const pbr = matDef.pbrMetallicRoughness ?? {};
    assert.equal(
      'metalnessFactor' in pbr,
      false,
      `${matDef.name} must not use invalid glTF key metalnessFactor`,
    );
    assert.equal(
      typeof pbr.metallicFactor,
      'number',
      `${matDef.name} must specify an explicit numeric metallicFactor`,
    );

    if (metalNames.has(matDef.name)) {
      seenMetals.add(matDef.name);
      assert.ok(
        pbr.metallicFactor >= 0.7,
        `expected metal material ${matDef.name} metallicFactor >= 0.7, got ${pbr.metallicFactor}`,
      );
    } else {
      assert.ok(
        !matDef.name?.endsWith('_m100'),
        `dielectric material ${matDef.name} must not carry _m100 suffix`,
      );
      assert.ok(
        pbr.metallicFactor <= 0.1,
        `expected dielectric material ${matDef.name} metallicFactor <= 0.1, got ${pbr.metallicFactor}`,
      );
    }
  }
  assert.deepEqual(
    [...seenMetals].sort(),
    [...metalNames].sort(),
    'expected all four metal palette materials in ciudad.glb',
  );

  // Verify test scene reconstruction parses metallicFactor accurately onto Three.js materials.
  const { city } = reconstructCiudadScene();
  const seenSceneMetals = new Set();
  city.traverse((obj) => {
    if (!obj.isMesh || !obj.material) return;
    const mat = obj.material;
    if (metalNames.has(mat.name)) {
      seenSceneMetals.add(mat.name);
      assert.ok(
        mat.metalness >= 0.7,
        `reconstructed metal ${mat.name} metalness must be >= 0.7, got ${mat.metalness}`,
      );
    } else {
      assert.ok(
        mat.metalness <= 0.1,
        `reconstructed dielectric ${mat.name} metalness must be <= 0.1, got ${mat.metalness}`,
      );
    }
  });
  assert.deepEqual(
    [...seenSceneMetals].sort(),
    [...metalNames].sort(),
    'expected all four metal materials in reconstructed ciudad scene',
  );
});

test('optimizeCityGlbBuffer preserves metallicFactor: 0 and writes metallicFactor instead of metalnessFactor', async () => {
  const encModule = await draco3d.createEncoderModule({});
  const triA = await encodeTestDracoMesh(
    encModule,
    new Float32Array([0, 0, 0, 2, 0, 0, 0, 2, 0]),
    null,
    new Uint32Array([0, 1, 2]),
  );
  const triB = await encodeTestDracoMesh(
    encModule,
    new Float32Array([3, 0, 0, 5, 0, 0, 3, 2, 0]),
    null,
    new Uint32Array([0, 1, 2]),
  );

  const materials = [
    {
      name: 'Coco | plaster',
      doubleSided: true,
      pbrMetallicRoughness: {
        baseColorFactor: [0.9, 0.7, 0.4, 1],
        roughnessFactor: 0.8,
        metallicFactor: 0,
      },
    },
    {
      name: 'Coco | terracotta',
      doubleSided: true,
      pbrMetallicRoughness: {
        baseColorFactor: [0.8, 0.3, 0.2, 1],
        roughnessFactor: 0.8,
        metallicFactor: 0,
      },
    },
    {
      name: 'Coco | iron-a',
      doubleSided: true,
      pbrMetallicRoughness: {
        baseColorFactor: [0.1, 0.2, 0.3, 1],
        roughnessFactor: 0.48,
        metallicFactor: 0.85,
      },
    },
    {
      name: 'Coco | iron-b',
      doubleSided: true,
      pbrMetallicRoughness: {
        baseColorFactor: [0.2, 0.25, 0.35, 1],
        roughnessFactor: 0.48,
        metallicFactor: 0.85,
      },
    },
  ];

  const dielectricClass = classifyGltfMaterial(materials[0], 0);
  const metalClass = classifyGltfMaterial(materials[2], 2);
  assert.equal(dielectricClass.metalness, 0);
  assert.equal(dielectricClass.hasExplicitMetalness, true);
  assert.equal(metalClass.metalness, 0.85);
  assert.equal(metalClass.hasExplicitMetalness, true);
  assert.notEqual(dielectricClass.key, metalClass.key);

  const input = buildSyntheticDracoGlb({
    materials,
    buffers: [triA.bytes, triB.bytes],
    accessors: [
      { componentType: 5126, count: 3, type: 'VEC3', min: [0, 0, 0], max: [2, 2, 0] },
      { componentType: 5123, count: 3, type: 'SCALAR' },
      { componentType: 5126, count: 3, type: 'VEC3', min: [3, 0, 0], max: [5, 2, 0] },
      { componentType: 5123, count: 3, type: 'SCALAR' },
    ],
    meshes: [
      {
        name: 'Archetype | MetallicTest',
        primitives: [
          {
            attributes: { POSITION: 0 },
            indices: 1,
            material: 0,
            extensions: {
              KHR_draco_mesh_compression: { bufferView: 0, attributes: triA.dracoAttrs },
            },
          },
          {
            attributes: { POSITION: 2 },
            indices: 3,
            material: 1,
            extensions: {
              KHR_draco_mesh_compression: { bufferView: 1, attributes: triB.dracoAttrs },
            },
          },
          {
            attributes: { POSITION: 0 },
            indices: 1,
            material: 2,
            extensions: {
              KHR_draco_mesh_compression: { bufferView: 0, attributes: triA.dracoAttrs },
            },
          },
          {
            attributes: { POSITION: 2 },
            indices: 3,
            material: 3,
            extensions: {
              KHR_draco_mesh_compression: { bufferView: 1, attributes: triB.dracoAttrs },
            },
          },
        ],
      },
    ],
    nodes: [
      { name: 'Node_1', mesh: 0, translation: [0, 0, 0] },
      { name: 'Node_2', mesh: 0, translation: [20, 0, 0] },
    ],
    sceneNodes: [0, 1],
  });

  const pass1 = await optimizeCityGlbBuffer(input);
  const { gltf } = parseGlb(pass1);
  assert.equal(
    gltf.materials.length,
    2,
    'expected 1 merged dielectric + 1 merged metallic material',
  );

  for (const mat of gltf.materials) {
    assert.equal(
      'metalnessFactor' in (mat.pbrMetallicRoughness ?? {}),
      false,
      `${mat.name} must not emit invalid metalnessFactor`,
    );
  }

  const dielectricMat = gltf.materials.find((m) => m.name.endsWith('_m0'));
  const metallicMat = gltf.materials.find((m) => m.name.endsWith('_m85'));
  assert.ok(dielectricMat, 'expected merged dielectric material named *_m0');
  assert.ok(metallicMat, 'expected merged metallic material named *_m85');
  assert.equal(dielectricMat.pbrMetallicRoughness.metallicFactor, 0);
  assert.equal(metallicMat.pbrMetallicRoughness.metallicFactor, 0.85);

  const pass2 = await optimizeCityGlbBuffer(pass1);
  assert.equal(Buffer.compare(pass1, pass2), 0, 'metallicFactor preservation must be idempotent');
});

test('optimizeInstancingAsync merges textured PBR materials sharing identical texture sets and isolates distinct texture sets', async () => {
  const root = new THREE.Group();
  const box = new THREE.BoxGeometry(2, 2, 2);

  const masonryAlbedo = new THREE.Texture();
  const masonryNormal = new THREE.Texture();
  const masonryOrm = new THREE.Texture();
  const woodAlbedo = new THREE.Texture();
  const woodNormal = new THREE.Texture();
  const woodOrm = new THREE.Texture();

  const stoneWarm = new THREE.MeshStandardMaterial({
    name: 'Coco | stone-warm',
    color: 0xd9a066,
    roughness: 0.85,
    metalness: 0,
    map: masonryAlbedo,
    normalMap: masonryNormal,
    roughnessMap: masonryOrm,
    aoMap: masonryOrm,
  });
  const stoneCool = new THREE.MeshStandardMaterial({
    name: 'Coco | stone-cool',
    color: 0x8e99a2,
    roughness: 0.85,
    metalness: 0,
    map: masonryAlbedo,
    normalMap: masonryNormal,
    roughnessMap: masonryOrm,
    aoMap: masonryOrm,
  });
  const woodPlank = new THREE.MeshStandardMaterial({
    name: 'Coco | wood-plank',
    color: 0x6b4423,
    roughness: 0.85,
    metalness: 0,
    map: woodAlbedo,
    normalMap: woodNormal,
    roughnessMap: woodOrm,
    aoMap: woodOrm,
  });

  const m1 = new THREE.Mesh(box, stoneWarm);
  m1.position.set(0, 1, 0);
  const m2 = new THREE.Mesh(box, stoneCool);
  m2.position.set(4, 1, 0);
  const m3 = new THREE.Mesh(box, woodPlank);
  m3.position.set(8, 1, 0);
  root.add(m1, m2, m3);

  await optimizeInstancingAsync(root, {
    frameBudgetMs: 12,
    yieldFrame: () => Promise.resolve(),
  });

  const batches = [];
  root.traverse((obj) => {
    if (obj.isBatchedMesh) batches.push(obj);
  });

  assert.equal(
    batches.length,
    2,
    `expected 2 batches (1 merged masonry + 1 separate wood), got ${batches.length}`,
  );
  const masonryBatch = batches.find((b) => b.material.map === masonryAlbedo);
  const woodBatch = batches.find((b) => b.material.map === woodAlbedo);
  assert.ok(masonryBatch, 'expected merged masonry batch retaining shared albedo map');
  assert.ok(woodBatch, 'expected separate wood batch retaining wood albedo map');
  assert.equal(masonryBatch.instanceCount, 2);
  assert.equal(woodBatch.instanceCount, 1);
  assert.equal(masonryBatch.material.normalMap, masonryNormal);
  assert.equal(masonryBatch.material.roughnessMap, masonryOrm);
  assert.equal(masonryBatch.material.aoMap, masonryOrm);
  assert.equal(masonryBatch.material.color.getHex(), 0xffffff);
  assert.ok(masonryBatch._colorsTexture !== null);
});

test('optimizeCityGlbBuffer preserves TEXCOORD_0, TEXCOORD_1, and NORMAL through Draco round-trip idempotently', async () => {
  const [encModule, decModule] = await Promise.all([
    draco3d.createEncoderModule({}),
    draco3d.createDecoderModule({}),
  ]);

  const positions = new Float32Array([0, 0, 0, 2, 0, 0, 2, 2, 0, 0, 2, 0]);
  const normals = new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]);
  const uv0 = new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]);
  const uv1 = new Float32Array([0.1, 0.2, 0.9, 0.2, 0.9, 0.8, 0.1, 0.8]);
  const indices = new Uint32Array([0, 1, 2, 0, 2, 3]);

  const mb = new encModule.MeshBuilder();
  const dmesh = new encModule.Mesh();
  const enc = new encModule.Encoder();
  const outBuf = new encModule.DracoInt8Array();
  let dracoBytes;
  let posId;
  let normId;
  let uv0Id;
  let uv1Id;
  try {
    mb.AddFacesToMesh(dmesh, 2, indices);
    posId = mb.AddFloatAttributeToMesh(dmesh, encModule.POSITION, 4, 3, positions);
    normId = mb.AddFloatAttributeToMesh(dmesh, encModule.NORMAL, 4, 3, normals);
    uv0Id = mb.AddFloatAttributeToMesh(dmesh, encModule.TEX_COORD, 4, 2, uv0);
    uv1Id = mb.AddFloatAttributeToMesh(dmesh, encModule.TEX_COORD, 4, 2, uv1);
    enc.SetEncodingMethod(encModule.MESH_EDGEBREAKER_ENCODING);
    enc.SetAttributeQuantization(encModule.POSITION, 13);
    enc.SetAttributeQuantization(encModule.NORMAL, 8);
    enc.SetAttributeQuantization(encModule.TEX_COORD, 9);
    const len = enc.EncodeMeshToDracoBuffer(dmesh, outBuf);
    assert.ok(len > 0, 'Draco encode must succeed');
    dracoBytes = Buffer.allocUnsafe(len);
    for (let i = 0; i < len; i++) dracoBytes[i] = outBuf.GetValue(i) & 0xff;
  } finally {
    encModule.destroy(outBuf);
    encModule.destroy(enc);
    encModule.destroy(dmesh);
    encModule.destroy(mb);
  }

  const paddedLen = (dracoBytes.length + 3) & ~3;
  const binChunk = Buffer.alloc(paddedLen);
  dracoBytes.copy(binChunk);

  const syntheticGltf = {
    asset: { version: '2.0' },
    extensionsUsed: ['KHR_draco_mesh_compression'],
    extensionsRequired: ['KHR_draco_mesh_compression'],
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ name: 'Wall', mesh: 0 }],
    materials: [
      {
        name: 'Coco | plaster',
        pbrMetallicRoughness: {
          baseColorFactor: [0.9, 0.85, 0.8, 1],
          metallicFactor: 0,
          roughnessFactor: 0.8,
        },
        extras: { pbrSet: 'plaster' },
      },
    ],
    meshes: [
      {
        name: 'WallMesh',
        primitives: [
          {
            attributes: { POSITION: 0, NORMAL: 1, TEXCOORD_0: 2, TEXCOORD_1: 3 },
            indices: 4,
            material: 0,
            extensions: {
              KHR_draco_mesh_compression: {
                bufferView: 0,
                attributes: {
                  POSITION: posId,
                  NORMAL: normId,
                  TEXCOORD_0: uv0Id,
                  TEXCOORD_1: uv1Id,
                },
              },
            },
          },
        ],
      },
    ],
    accessors: [
      { componentType: 5126, count: 4, type: 'VEC3', min: [0, 0, 0], max: [2, 2, 0] },
      { componentType: 5126, count: 4, type: 'VEC3' },
      { componentType: 5126, count: 4, type: 'VEC2' },
      { componentType: 5126, count: 4, type: 'VEC2' },
      { componentType: 5123, count: 6, type: 'SCALAR' },
    ],
    bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: dracoBytes.length }],
    buffers: [{ byteLength: binChunk.length }],
  };

  const jsonBuf = Buffer.from(JSON.stringify(syntheticGltf), 'utf8');
  const jsonPad = (4 - (jsonBuf.length % 4)) % 4;
  const paddedJson = Buffer.concat([jsonBuf, Buffer.alloc(jsonPad, 0x20)]);
  const totalLen = 12 + 8 + paddedJson.length + 8 + binChunk.length;
  const header = Buffer.alloc(12);
  header.writeUInt32LE(0x46546c67, 0);
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(totalLen, 8);
  const jHdr = Buffer.alloc(8);
  jHdr.writeUInt32LE(paddedJson.length, 0);
  jHdr.writeUInt32LE(0x4e4f534a, 4);
  const bHdr = Buffer.alloc(8);
  bHdr.writeUInt32LE(binChunk.length, 0);
  bHdr.writeUInt32LE(0x004e4942, 4);
  const inputGlb = Buffer.concat([header, jHdr, paddedJson, bHdr, binChunk]);

  const pass1 = await optimizeCityGlbBuffer(inputGlb);
  const pass2 = await optimizeCityGlbBuffer(pass1);
  assert.equal(
    Buffer.compare(pass1, pass2),
    0,
    'optimizeCityGlbBuffer must be idempotent with UVs',
  );

  const { gltf: outGltf, bin: outBin } = parseGlb(pass1);
  const outPrim = outGltf.meshes[0].primitives[0];
  const outExt = outPrim.extensions.KHR_draco_mesh_compression;
  assert.ok(outPrim.attributes.TEXCOORD_0 !== undefined, 'TEXCOORD_0 must be preserved');
  assert.ok(outPrim.attributes.TEXCOORD_1 !== undefined, 'TEXCOORD_1 must be preserved');
  assert.ok(
    outPrim.attributes.NORMAL !== undefined,
    'NORMAL must be preserved on UV-mapped PBR mesh',
  );
  assert.ok(outExt.attributes.TEXCOORD_0 !== undefined);
  assert.ok(outExt.attributes.TEXCOORD_1 !== undefined);
  assert.ok(outExt.attributes.NORMAL !== undefined);

  const bv = outGltf.bufferViews[outExt.bufferView];
  const bytes = outBin.subarray(bv.byteOffset ?? 0, (bv.byteOffset ?? 0) + bv.byteLength);
  const decoder = new decModule.Decoder();
  const decBuf = new decModule.DecoderBuffer();
  const decodedMesh = new decModule.Mesh();
  try {
    decBuf.Init(new Int8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength), bytes.byteLength);
    assert.ok(decoder.DecodeBufferToMesh(decBuf, decodedMesh).ok());
    const attr0 = decoder.GetAttributeByUniqueId(decodedMesh, outExt.attributes.TEXCOORD_0);
    const attr1 = decoder.GetAttributeByUniqueId(decodedMesh, outExt.attributes.TEXCOORD_1);
    assert.ok(attr0 && attr1, 'both UV channels must decode from Draco buffer');
  } finally {
    decModule.destroy(decodedMesh);
    decModule.destroy(decBuf);
    decModule.destroy(decoder);
  }
});

test('post-batching Fresnel rim shader preserves ciudad.glb batch count and chains emissive vertex-color hooks', async () => {
  const { city } = reconstructCiudadScene();
  await optimizeInstancingAsync(city);
  freezeStaticMatrices(city);

  const countVisibleMeshes = (root) => {
    let batches = 0;
    root.traverse((obj) => {
      if (obj.isMesh && obj.visible) batches++;
    });
    return batches;
  };

  const batchesBefore = countVisibleMeshes(city);
  const patchedCount = applyFresnelRimToObject(city, FRESNEL_RIM_PRESETS.architecture);
  const batchesAfter = countVisibleMeshes(city);

  assert.equal(
    batchesAfter,
    batchesBefore,
    `cityStats.batches must remain identical after Fresnel rim patching (${batchesBefore} vs ${batchesAfter})`,
  );
  assert.ok(patchedCount > 0, 'expected opaque city batch materials to receive Fresnel rim');

  const archKey = buildFresnelRimCacheKey(FRESNEL_RIM_PRESETS.architecture);
  let emissiveChainedCount = 0;
  let nonEmissiveCount = 0;
  const seen = new Set();
  city.traverse((obj) => {
    if (!obj.isMesh || !obj.material || obj.material.transparent || seen.has(obj.material)) return;
    seen.add(obj.material);
    const key = obj.material.customProgramCacheKey();
    assert.ok(key.includes(archKey), `expected deterministic Fresnel rim cache key on ${obj.name}`);
    const shader = { fragmentShader: THREE.ShaderLib.standard.fragmentShader };
    obj.material.onBeforeCompile(shader, null);
    assert.match(shader.fragmentShader, /cocoRimRadiance/);
    if (obj.material.userData?.emissiveVColorShaderApplied) {
      emissiveChainedCount++;
      assert.ok(
        key.includes('city-batch-emissive-vcolor'),
        'emissive vcolor cache key must be preserved in combined key',
      );
      assert.match(
        shader.fragmentShader,
        /totalEmissiveRadiance \*= vColor\.rgb \* vColor\.a;/,
        'emissive vcolor shader hook must remain active alongside Fresnel rim',
      );
    } else {
      nonEmissiveCount++;
    }
  });
  assert.ok(emissiveChainedCount > 0, 'expected merged emissive vcolor batches to chain cleanly');
  assert.ok(nonEmissiveCount > 0, 'expected non-emissive standard batches to patch cleanly');
});

test('classifyGltfMaterial and optimizeCityGlbBuffer preserve glTF 2.0 metallicFactor for dielectrics and metals idempotently', async () => {
  const dielectricA = {
    name: 'Coco | plaster',
    doubleSided: true,
    pbrMetallicRoughness: {
      baseColorFactor: [0.9, 0.7, 0.4, 1],
      roughnessFactor: 0.8,
      metallicFactor: 0,
    },
  };
  const dielectricB = {
    name: 'Coco | sand',
    doubleSided: true,
    pbrMetallicRoughness: {
      baseColorFactor: [0.8, 0.5, 0.3, 1],
      roughnessFactor: 0.8,
      metallicFactor: 0,
    },
  };
  const metalA = {
    name: 'Coco | bronze_a',
    doubleSided: true,
    pbrMetallicRoughness: {
      baseColorFactor: [0.36, 0.1, 0.07, 1],
      roughnessFactor: 0.52,
      metallicFactor: 0.85,
    },
  };
  const metalB = {
    name: 'Coco | bronze_b',
    doubleSided: true,
    pbrMetallicRoughness: {
      baseColorFactor: [0.42, 0.14, 0.09, 1],
      roughnessFactor: 0.52,
      metallicFactor: 0.85,
    },
  };
  const defaultMetal = {
    name: 'Coco | default_metal',
    pbrMetallicRoughness: {
      baseColorFactor: [1, 1, 1, 1],
      roughnessFactor: 0.5,
    },
  };

  const dInfo = classifyGltfMaterial(dielectricA, 0);
  assert.equal(dInfo.metalness, 0);
  assert.equal(dInfo.hasExplicitMetalness, true);
  assert.ok(dInfo.key.includes('|m:0|'), `expected m:0 in key, got ${dInfo.key}`);

  const mInfo = classifyGltfMaterial(metalA, 2);
  assert.equal(mInfo.metalness, 0.85);
  assert.equal(mInfo.hasExplicitMetalness, true);
  assert.notEqual(dInfo.key, mInfo.key);

  const defInfo = classifyGltfMaterial(defaultMetal, 4);
  assert.equal(defInfo.metalness, 1);
  assert.equal(defInfo.hasExplicitMetalness, false);

  const encModule = await draco3d.createEncoderModule({});
  const triA = await encodeTestDracoMesh(
    encModule,
    new Float32Array([0, 0, 0, 2, 0, 0, 0, 2, 0]),
    null,
    new Uint32Array([0, 1, 2]),
  );
  const triB = await encodeTestDracoMesh(
    encModule,
    new Float32Array([3, 0, 0, 5, 0, 0, 3, 2, 0]),
    null,
    new Uint32Array([0, 1, 2]),
  );

  const input = buildSyntheticDracoGlb({
    materials: [dielectricA, dielectricB, metalA, metalB],
    buffers: [triA.bytes, triB.bytes],
    accessors: [
      { componentType: 5126, count: 3, type: 'VEC3', min: [0, 0, 0], max: [2, 2, 0] },
      { componentType: 5123, count: 3, type: 'SCALAR' },
      { componentType: 5126, count: 3, type: 'VEC3', min: [3, 0, 0], max: [5, 2, 0] },
      { componentType: 5123, count: 3, type: 'SCALAR' },
    ],
    meshes: [
      {
        name: 'Archetype | MetalVsDielectric',
        primitives: [
          {
            attributes: { POSITION: 0 },
            indices: 1,
            material: 0,
            extensions: {
              KHR_draco_mesh_compression: { bufferView: 0, attributes: triA.dracoAttrs },
            },
          },
          {
            attributes: { POSITION: 2 },
            indices: 3,
            material: 1,
            extensions: {
              KHR_draco_mesh_compression: { bufferView: 1, attributes: triB.dracoAttrs },
            },
          },
          {
            attributes: { POSITION: 0 },
            indices: 1,
            material: 2,
            extensions: {
              KHR_draco_mesh_compression: { bufferView: 0, attributes: triA.dracoAttrs },
            },
          },
          {
            attributes: { POSITION: 2 },
            indices: 3,
            material: 3,
            extensions: {
              KHR_draco_mesh_compression: { bufferView: 1, attributes: triB.dracoAttrs },
            },
          },
        ],
      },
    ],
    nodes: [
      { name: 'Unit_1', mesh: 0, translation: [0, 0, 0] },
      { name: 'Unit_2', mesh: 0, translation: [15, 0, 0] },
    ],
    sceneNodes: [0, 1],
  });

  const pass1 = await optimizeCityGlbBuffer(input);
  const { gltf } = parseGlb(pass1);
  assert.equal(gltf.materials.length, 2, 'expected 2 merged materials (dielectric + metallic)');

  for (const mat of gltf.materials) {
    assert.equal(
      Object.hasOwn(mat.pbrMetallicRoughness ?? {}, 'metalnessFactor'),
      false,
      `material ${mat.name} must not emit non-standard metalnessFactor`,
    );
  }

  const mergedDielectric = gltf.materials.find((m) => m.name.endsWith('_m0'));
  const mergedMetal = gltf.materials.find((m) => m.name.endsWith('_m85'));
  assert.ok(mergedDielectric, 'expected merged dielectric material ending in _m0');
  assert.ok(mergedMetal, 'expected merged metallic material ending in _m85');
  assert.equal(mergedDielectric.pbrMetallicRoughness.metallicFactor, 0);
  assert.equal(mergedMetal.pbrMetallicRoughness.metallicFactor, 0.85);

  const pass2 = await optimizeCityGlbBuffer(pass1);
  assert.equal(
    Buffer.compare(pass1, pass2),
    0,
    'optimizeCityGlbBuffer must be byte-identical on a second pass',
  );
});

test('public/assets/ciudad.glb carries valid glTF 2.0 metallicFactor values for dielectrics and metals and is optimizer-idempotent', async () => {
  const glbBuf = readFileSync(new URL('public/assets/ciudad.glb', rootDir));
  const jsonLen = glbBuf.readUInt32LE(12);
  assert.equal(jsonLen % 4, 0, 'GLB JSON chunk length must be 4-byte aligned');

  const { gltf } = parseGlb(glbBuf);
  const materials = gltf.materials ?? [];
  assert.ok(materials.length > 0, 'expected materials in ciudad.glb');

  const expectedMetals = new Set([
    'Coco | iron',
    'Coco | bronze',
    'Coco | gold',
    'Coco | verdigris',
  ]);
  const seenMetals = new Set();
  const vcolMaterials = [];

  for (const mat of materials) {
    const pbr = mat.pbrMetallicRoughness ?? {};
    assert.equal(
      Object.hasOwn(pbr, 'metalnessFactor'),
      false,
      `ciudad.glb material ${mat.name} must not contain non-standard metalnessFactor`,
    );
    assert.notEqual(
      pbr.metallicFactor,
      undefined,
      `ciudad.glb material ${mat.name} must define explicit metallicFactor`,
    );

    if (mat.name?.startsWith('Coco | VCol_')) {
      vcolMaterials.push(mat);
      assert.equal(
        pbr.metallicFactor,
        0,
        `merged dielectric material ${mat.name} must have metallicFactor === 0`,
      );
      assert.ok(
        mat.name.endsWith('_m0'),
        `merged dielectric material ${mat.name} must end with _m0`,
      );
      assert.equal(
        mat.name.includes('_m100'),
        false,
        `merged dielectric material ${mat.name} must not contain _m100`,
      );
    } else if (expectedMetals.has(mat.name)) {
      seenMetals.add(mat.name);
      assert.ok(
        pbr.metallicFactor >= 0.72 && pbr.metallicFactor <= 0.95,
        `metallic material ${mat.name} must have metallicFactor in [0.72, 0.95], got ${pbr.metallicFactor}`,
      );
    } else {
      assert.equal(
        pbr.metallicFactor,
        0,
        `dielectric material ${mat.name} must have metallicFactor === 0`,
      );
    }
  }

  assert.equal(vcolMaterials.length, 10, 'expected all 10 Coco | VCol_* materials in ciudad.glb');
  assert.deepEqual(
    [...seenMetals].sort(),
    [...expectedMetals].sort(),
    'expected iron, bronze, gold, and verdigris materials in ciudad.glb',
  );

  // Verify reconstructCiudadScene reads metallicFactor accurately onto Three.js materials.
  const { city } = reconstructCiudadScene();
  const seenThreeMats = new Map();
  city.traverse((obj) => {
    if (obj.isMesh && obj.material?.name) {
      seenThreeMats.set(obj.material.name, obj.material.metalness);
    }
  });
  for (const name of expectedMetals) {
    const metalness = seenThreeMats.get(name);
    assert.ok(
      metalness !== undefined && metalness >= 0.72 && metalness <= 0.95,
      `reconstructed Three.js material ${name} expected metalness in [0.72, 0.95], got ${metalness}`,
    );
  }
  for (const mat of vcolMaterials) {
    assert.equal(
      seenThreeMats.get(mat.name),
      0,
      `reconstructed Three.js material ${mat.name} expected metalness === 0`,
    );
  }

  // Verify optimizeCityGlbBuffer is idempotent on the patched asset.
  const reoptimized = await optimizeCityGlbBuffer(glbBuf);
  assert.equal(
    Buffer.compare(glbBuf, reoptimized),
    0,
    'optimizeCityGlbBuffer must be byte-identical on patched public/assets/ciudad.glb',
  );
});

test('dedicated Gothic castle district module stays within isolated triangle, draw-call, and shared material ceilings', () => {
  const castleDefs = [
    { id: 'ci-arch-1', kind: 'pointed-archway', x: 0, north: 0, floor: 0 },
    { id: 'ci-arch-2', kind: 'pointed-archway', x: 0, north: 24, floor: 0 },
    { id: 'ci-corridor-1', kind: 'ribbed-corridor', x: 0, north: 12, floor: 0, length: 16 },
    { id: 'ci-corridor-2', kind: 'ribbed-corridor', x: 18, north: 12, floor: 3.6, length: 14 },
    { id: 'ci-stair-1', kind: 'gothic-staircase', x: 9, north: 12, floor: 0, run: 7.2, rise: 3.6 },
    { id: 'ci-stair-2', kind: 'gothic-staircase', x: -9, north: 12, floor: 0, run: 7.2, rise: 3.6 },
    { id: 'ci-balcony-1', kind: 'gothic-balcony', x: 9, north: 20, floor: 3.6 },
    { id: 'ci-balcony-2', kind: 'gothic-balcony', x: -9, north: 20, floor: 3.6 },
    { id: 'ci-turret-nw', kind: 'conical-turret', x: -20, north: 28, floor: 0 },
    { id: 'ci-turret-ne', kind: 'conical-turret', x: 20, north: 28, floor: 0 },
    { id: 'ci-turret-sw', kind: 'conical-turret', x: -20, north: -4, floor: 0 },
    { id: 'ci-turret-se', kind: 'conical-turret', x: 20, north: -4, floor: 0 },
    {
      id: 'ci-parapet-n',
      kind: 'crenellated-parapet',
      x: 0,
      north: 30,
      floor: 3.6,
      length: 24,
      walkwayWidth: 2.2,
    },
    {
      id: 'ci-parapet-s',
      kind: 'crenellated-parapet',
      x: 0,
      north: -6,
      floor: 3.6,
      length: 24,
      walkwayWidth: 2.2,
    },
    { id: 'ci-window-1', kind: 'stained-glass-window', x: -12, north: 12, floor: 0 },
    { id: 'ci-window-2', kind: 'stained-glass-window', x: 12, north: 12, floor: 0 },
    { id: 'ci-clock-tower', kind: 'clock-astronomy-tower', x: 0, north: 36, floor: 0 },
    { id: 'ci-viaduct', kind: 'arched-viaduct', x: 0, north: -34, floor: 0, length: 42 },
    {
      id: 'ci-courtyard',
      kind: 'castle-courtyard',
      x: 0,
      north: 58,
      floor: 0,
      width: 22,
      depth: 18,
    },
    { id: 'ci-candlelit-hall', kind: 'candlelit-hall', x: 0, north: 80, floor: 0, length: 18 },
  ];

  // Ensure every registered Gothic primitive kind is represented in the CI budget check.
  const presentKinds = new Set(castleDefs.map((d) => d.kind));
  for (const kind of GOTHIC_MODULE_KINDS) {
    assert.ok(presentKinds.has(kind), `expected Gothic kind "${kind}" in CI budget fixture`);
  }

  const scene = new THREE.Scene();
  const castle = buildGothicCastleModules(scene, castleDefs);
  try {
    const stats = castle.getStats();
    let batchedDrawCalls = 0;
    let totalBatchedChunks = 0;
    let batchedTriangles = 0;
    castle.group.traverse((obj) => {
      if (obj.isBatchedMesh) {
        totalBatchedChunks += 1;
        if (obj.visible) batchedDrawCalls += 1;
        for (let i = 0; i < obj.instanceCount; i++) {
          const range = obj.getGeometryRangeAt(obj.getGeometryIdAt(i));
          if (range) batchedTriangles += range.count / 3;
        }
      }
    });

    assert.equal(stats.modules, castleDefs.length);
    assert.equal(stats.drawCalls, batchedDrawCalls);
    assert.equal(stats.chunks, totalBatchedChunks);
    assert.equal(stats.triangles, batchedTriangles);
    assert.ok(
      stats.sharedMaterials > 0 && stats.sharedMaterials <= GOTHIC_MATERIAL_CEILING,
      `expected Gothic shared materials in (0, ${GOTHIC_MATERIAL_CEILING}], got ${stats.sharedMaterials}`,
    );
    assert.ok(
      batchedDrawCalls > 0 && batchedDrawCalls <= GOTHIC_DRAW_CALL_CEILING,
      `expected Gothic BatchedMesh draw calls in (0, ${GOTHIC_DRAW_CALL_CEILING}], got ${batchedDrawCalls}`,
    );
    assert.ok(
      batchedTriangles > 0 && batchedTriangles <= GOTHIC_TRIANGLE_CEILING,
      `expected Gothic district triangles in (0, ${GOTHIC_TRIANGLE_CEILING}], got ${batchedTriangles}`,
    );
  } finally {
    castle.dispose();
  }
});

test('pruneDegenerateTriangles and weldPositions drop collinear triangles and ciudad.glb has 0 degenerate triangles in City_Static_Consolidated', async () => {
  // Collinear triangle (0,0,0)-(1,0,0)-(2,0,0) + valid triangle (0,0,0)-(1,0,0)-(0,1,0)
  const positions = new Float32Array([0, 0, 0, 1, 0, 0, 2, 0, 0, 0, 1, 0]);
  const indices = new Uint32Array([0, 1, 2, 0, 1, 3]);
  const pruned = pruneDegenerateTriangles(positions, indices, { quantizationBits: 13 });
  assert.equal(pruned.droppedCount, 1);
  assert.equal(pruned.indices.length, 3);

  const welded = weldPositions(positions, indices, { quantizationBits: 13 });
  assert.equal(welded.indices.length, 3);

  // Verify public/assets/ciudad.glb City_Static_Consolidated has 0 degenerate triangles
  const decModule = await draco3d.createDecoderModule({});
  const buf = readFileSync(new URL('public/assets/ciudad.glb', rootDir));
  const { gltf, bin } = parseGlb(buf);
  const consolidated = gltf.meshes.find((m) => m.name === 'City_Static_Consolidated');
  assert.ok(consolidated, 'expected City_Static_Consolidated mesh in ciudad.glb');

  let degenerateCount = 0;
  for (const prim of consolidated.primitives) {
    const ext = prim.extensions?.KHR_draco_mesh_compression;
    if (!ext) continue;
    const bv = gltf.bufferViews[ext.bufferView];
    const bytes = bin.subarray(bv.byteOffset ?? 0, (bv.byteOffset ?? 0) + bv.byteLength);
    const decoder = new decModule.Decoder();
    const dbuf = new decModule.DecoderBuffer();
    const mesh = new decModule.Mesh();
    try {
      dbuf.Init(new Int8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength), bytes.byteLength);
      decoder.DecodeBufferToMesh(dbuf, mesh);
      const posAttr = decoder.GetAttributeByUniqueId(mesh, ext.attributes.POSITION);
      const nPts = mesh.num_points();
      const nFaces = mesh.num_faces();
      const pos = new Float32Array(nPts * 3);
      const fa = new decModule.DracoFloat32Array();
      decoder.GetAttributeFloatForAllPoints(mesh, posAttr, fa);
      for (let i = 0; i < nPts * 3; i++) pos[i] = fa.GetValue(i);
      decModule.destroy(fa);
      const ia = new decModule.DracoInt32Array();
      for (let f = 0; f < nFaces; f++) {
        decoder.GetFaceFromMesh(mesh, f, ia);
        const a = ia.GetValue(0);
        const b = ia.GetValue(1);
        const c = ia.GetValue(2);
        const ax = pos[a * 3];
        const ay = pos[a * 3 + 1];
        const az = pos[a * 3 + 2];
        const abx = pos[b * 3] - ax;
        const aby = pos[b * 3 + 1] - ay;
        const abz = pos[b * 3 + 2] - az;
        const acx = pos[c * 3] - ax;
        const acy = pos[c * 3 + 1] - ay;
        const acz = pos[c * 3 + 2] - az;
        const area =
          0.5 * Math.hypot(aby * acz - abz * acy, abz * acx - abx * acz, abx * acy - aby * acx);
        if (a === b || b === c || c === a || area <= 1e-8) degenerateCount += 1;
      }
      decModule.destroy(ia);
    } finally {
      decModule.destroy(mesh);
      decModule.destroy(dbuf);
      decModule.destroy(decoder);
    }
  }
  assert.equal(
    degenerateCount,
    0,
    `expected 0 degenerate triangles in City_Static_Consolidated, found ${degenerateCount}`,
  );
});

test('sanitizeVertexNormals flips inverted normals and all meshes in public/assets/ciudad.glb have 0 zero-area triangles and 0 inverted vertex normals', async () => {
  // Unit test: CCW triangle with geometric normal (0, 0, +1) but vertex 0 has inverted normal (0, 0, -1).
  const triPos = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]);
  const mixedNormals = new Float32Array([0, 0, -1, 0, 0, 1, 0, 0, 1]);
  const triIdx = new Uint32Array([0, 1, 2]);
  const fixed = sanitizeVertexNormals(triPos, mixedNormals, triIdx);
  assert.equal(fixed.flippedCount, 1, 'expected exactly 1 inverted vertex normal flipped');
  assert.equal(fixed.normals[2], 1, 'expected vertex 0 normal Z to be flipped to +1');
  assert.equal(fixed.normals[5], 1, 'expected vertex 1 valid normal Z preserved');

  // Re-running sanitizeVertexNormals must be idempotent (0 further flips).
  const fixedAgain = sanitizeVertexNormals(triPos, fixed.normals, triIdx);
  assert.equal(fixedAgain.flippedCount, 0, 'expected second pass to flip 0 normals');

  // Full-asset regression check across ALL meshes (consolidated + instanced) in public/assets/ciudad.glb.
  const decModule = await draco3d.createDecoderModule({});
  const buf = readFileSync(new URL('public/assets/ciudad.glb', rootDir));
  const { gltf, bin } = parseGlb(buf);

  let zeroAreaCount = 0;
  let invertedNormalCount = 0;
  for (const meshDef of gltf.meshes ?? []) {
    for (const prim of meshDef.primitives ?? []) {
      const ext = prim.extensions?.KHR_draco_mesh_compression;
      if (!ext) continue;
      const bv = gltf.bufferViews[ext.bufferView];
      const bytes = bin.subarray(bv.byteOffset ?? 0, (bv.byteOffset ?? 0) + bv.byteLength);
      const decoder = new decModule.Decoder();
      const dbuf = new decModule.DecoderBuffer();
      const mesh = new decModule.Mesh();
      try {
        dbuf.Init(
          new Int8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength),
          bytes.byteLength,
        );
        decoder.DecodeBufferToMesh(dbuf, mesh);
        const nPts = mesh.num_points();
        const nFaces = mesh.num_faces();
        const posAttr = decoder.GetAttributeByUniqueId(mesh, ext.attributes.POSITION);
        const pos = new Float32Array(nPts * 3);
        const fa = new decModule.DracoFloat32Array();
        decoder.GetAttributeFloatForAllPoints(mesh, posAttr, fa);
        for (let i = 0; i < nPts * 3; i++) pos[i] = fa.GetValue(i);
        decModule.destroy(fa);

        let norm = null;
        if (ext.attributes.NORMAL !== undefined) {
          const normAttr = decoder.GetAttributeByUniqueId(mesh, ext.attributes.NORMAL);
          if (normAttr) {
            norm = new Float32Array(nPts * 3);
            const na = new decModule.DracoFloat32Array();
            decoder.GetAttributeFloatForAllPoints(mesh, normAttr, na);
            for (let i = 0; i < nPts * 3; i++) norm[i] = na.GetValue(i);
            decModule.destroy(na);
          }
        }

        const ia = new decModule.DracoInt32Array();
        for (let f = 0; f < nFaces; f++) {
          decoder.GetFaceFromMesh(mesh, f, ia);
          const a = ia.GetValue(0);
          const b = ia.GetValue(1);
          const c = ia.GetValue(2);
          const ax = pos[a * 3];
          const ay = pos[a * 3 + 1];
          const az = pos[a * 3 + 2];
          const abx = pos[b * 3] - ax;
          const aby = pos[b * 3 + 1] - ay;
          const abz = pos[b * 3 + 2] - az;
          const acx = pos[c * 3] - ax;
          const acy = pos[c * 3 + 1] - ay;
          const acz = pos[c * 3 + 2] - az;
          const crx = aby * acz - abz * acy;
          const cry = abz * acx - abx * acz;
          const crz = abx * acy - aby * acx;
          const crossLen = Math.hypot(crx, cry, crz);
          if (a === b || b === c || c === a || 0.5 * crossLen <= 1e-8) {
            zeroAreaCount += 1;
            continue;
          }
          if (norm) {
            const fnx = crx / crossLen;
            const fny = cry / crossLen;
            const fnz = crz / crossLen;
            for (const vi of [a, b, c]) {
              const nx = norm[vi * 3];
              const ny = norm[vi * 3 + 1];
              const nz = norm[vi * 3 + 2];
              const nLen = Math.hypot(nx, ny, nz);
              if (nLen > 1e-6 && (nx * fnx + ny * fny + nz * fnz) / nLen < -0.5) {
                invertedNormalCount += 1;
              }
            }
          }
        }
        decModule.destroy(ia);
      } finally {
        decModule.destroy(mesh);
        decModule.destroy(dbuf);
        decModule.destroy(decoder);
      }
    }
  }

  assert.equal(
    zeroAreaCount,
    0,
    `expected 0 zero-area triangles across all meshes in ciudad.glb, found ${zeroAreaCount}`,
  );
  assert.equal(
    invertedNormalCount,
    0,
    `expected 0 inverted vertex normals across all meshes in ciudad.glb, found ${invertedNormalCount}`,
  );
});

test('getCityTriplanarLuts caches compact 256x256 mipmapped RepeatWrapping DataTextures under 1 MB', () => {
  const first = getCityTriplanarLuts();
  const second = getCityTriplanarLuts();

  assert.equal(first, second, 'cached LUT bundle must be reused across calls');
  assert.equal(first.noiseLut, second.noiseLut, 'noiseLut instance must be reused');
  assert.equal(first.normalLut, second.normalLut, 'normalLut instance must be reused');
  assert.equal(first.size, 256);

  let totalBaseBytes = 0;
  for (const tex of [first.noiseLut, first.normalLut]) {
    assert.equal(tex.isDataTexture, true);
    assert.equal(tex.image.width, 256);
    assert.equal(tex.image.height, 256);
    assert.equal(tex.wrapS, THREE.RepeatWrapping);
    assert.equal(tex.wrapT, THREE.RepeatWrapping);
    assert.equal(tex.generateMipmaps, true);
    assert.equal(tex.minFilter, THREE.LinearMipmapLinearFilter);
    assert.equal(tex.magFilter, THREE.LinearFilter);
    assert.equal(tex.colorSpace, THREE.NoColorSpace);
    assert.equal(tex.image.data.byteLength, 256 * 256 * 4);
    totalBaseBytes += tex.image.data.byteLength;
  }

  // With full mipmap chain (~4/3x base), total GPU texture memory stays strictly under 1 MB.
  const estimatedMipmappedBytes = Math.ceil((totalBaseBytes * 4) / 3);
  assert.ok(
    estimatedMipmappedBytes < 1024 * 1024,
    `expected cached triplanar LUT memory < 1 MB, got ${estimatedMipmappedBytes} B`,
  );
});

test('optimizeInstancingAsync gates triplanar shader to untextured non-emissive opaque batches, skips PBR and emissive batches, and respects graphics presets', async () => {
  const root = new THREE.Group();
  const boxGeo = new THREE.BoxGeometry(2, 2, 2);
  const vCount = boxGeo.getAttribute('position').count;
  const colArr = new Uint16Array(vCount * 4).fill(65535);
  boxGeo.setAttribute('color', new THREE.BufferAttribute(colArr, 4, true));

  // Merged untextured non-emissive pair -> eligible
  const stoneA = new THREE.MeshStandardMaterial({
    name: 'stone-a',
    color: 0xc8b89a,
    roughness: 0.8,
    metalness: 0,
  });
  const stoneB = new THREE.MeshStandardMaterial({
    name: 'stone-b',
    color: 0x9c8b70,
    roughness: 0.8,
    metalness: 0,
  });

  // Standalone untextured non-emissive opaque matte stone material -> eligible
  const singleUntextured = new THREE.MeshStandardMaterial({
    name: 'Coco | VCol_PBR_Front_r78_m0',
    color: 0xffffff,
    roughness: 0.78,
    metalness: 0,
    vertexColors: true,
  });
  singleUntextured.userData = { offlineVertexColor: true };

  // Glossy / smooth and non-stone organic/statue materials -> must skip triplanar
  const glossyWindow = new THREE.MeshStandardMaterial({
    name: 'Coco | navy',
    color: 0x101828,
    roughness: 0.18,
    metalness: 0,
  });
  const polishedMarble = new THREE.MeshStandardMaterial({
    name: 'Coco | VCol_PBR_Front_r36_m0',
    color: 0xffffff,
    roughness: 0.36,
    metalness: 0,
    vertexColors: true,
  });
  polishedMarble.userData = { offlineVertexColor: true };
  const waxyLeaf = new THREE.MeshStandardMaterial({
    name: 'Coco | leaf',
    color: 0x2f5e36,
    roughness: 0.58,
    metalness: 0,
  });
  const statueEye = new THREE.MeshStandardMaterial({
    name: 'Coco | eye',
    color: 0x222222,
    roughness: 0.58,
    metalness: 0,
  });
  const organicPatched = new THREE.MeshStandardMaterial({
    name: 'organic-patched-fallback',
    color: 0x3b6e3c,
    roughness: 0.72,
    metalness: 0,
  });
  organicPatched.userData = { organicFoliageShaderApplied: true };

  // PBR-mapped material -> must skip triplanar
  const dummyTex = new THREE.Texture();
  const pbrMapped = new THREE.MeshStandardMaterial({
    name: 'Coco | VCol_PBR_Front_plaster_r80_m0',
    color: 0xffffff,
    roughness: 0.8,
    metalness: 0,
    map: dummyTex,
    normalMap: dummyTex,
  });
  pbrMapped.userData = {
    pbrSet: 'plaster',
    pbrWorldSpaceShaderApplied: true,
    pbrMacroShaderApplied: true,
  };

  // Merged emissive pair -> must skip triplanar
  const lampA = new THREE.MeshStandardMaterial({
    name: 'lamp-a',
    color: 0xffaa22,
    emissive: 0xffaa22,
    emissiveIntensity: 2.0,
    roughness: 0.3,
    metalness: 0,
  });
  const lampB = new THREE.MeshStandardMaterial({
    name: 'lamp-b',
    color: 0x22ddcc,
    emissive: 0x22ddcc,
    emissiveIntensity: 1.5,
    roughness: 0.3,
    metalness: 0,
  });

  // Standalone opaque offline vertex-colored emissive material -> must skip triplanar
  const singleVColEmissive = new THREE.MeshStandardMaterial({
    name: 'Coco | VCol_Emissive_Double_r80_m0',
    color: 0xffffff,
    emissive: 0xffffff,
    emissiveIntensity: 1.1,
    roughness: 0.8,
    metalness: 0,
    vertexColors: true,
    side: THREE.DoubleSide,
  });
  singleVColEmissive.userData = { offlineVertexColor: true, emissiveVColor: true, openSheet: true };

  // Standalone transparent material -> must skip triplanar
  const glass = new THREE.MeshStandardMaterial({
    name: 'glass',
    color: 0x88ccff,
    roughness: 0.2,
    metalness: 0,
    transparent: true,
    opacity: 0.5,
  });

  // Direct unit checks on isEligibleTriplanarMaterial
  assert.equal(CITY_TRIPLANAR_MIN_ROUGHNESS, 0.5);
  assert.equal(isEligibleTriplanarMaterial(stoneA), true);
  assert.equal(isEligibleTriplanarMaterial(singleUntextured), true);
  assert.equal(
    isEligibleTriplanarMaterial(
      new THREE.MeshStandardMaterial({ name: 'stone-floor', roughness: 0.5 }),
    ),
    true,
    'matte stone at exact CITY_TRIPLANAR_MIN_ROUGHNESS (0.5) remains eligible',
  );
  assert.equal(
    isEligibleTriplanarMaterial(
      new THREE.MeshStandardMaterial({ name: 'Merged_PBR_Front_r80', roughness: 0.8 }),
    ),
    true,
    'Merged_PBR_Front_r80 matte stone fallback remains eligible',
  );
  assert.equal(
    isEligibleTriplanarMaterial(glossyWindow),
    false,
    'Coco | navy (r=0.18) must skip triplanar',
  );
  assert.equal(
    isEligibleTriplanarMaterial(polishedMarble),
    false,
    'Coco | VCol_PBR_Front_r36_m0 (r=0.36) must skip triplanar',
  );
  assert.equal(
    isEligibleTriplanarMaterial(
      new THREE.MeshStandardMaterial({ name: 'smooth-stone', roughness: 0.49 }),
    ),
    false,
    'roughness below CITY_TRIPLANAR_MIN_ROUGHNESS must skip triplanar',
  );
  const nonFiniteRoughness = new THREE.MeshStandardMaterial({ name: 'nan-roughness' });
  nonFiniteRoughness.roughness = Number.NaN;
  assert.equal(
    isEligibleTriplanarMaterial(nonFiniteRoughness),
    false,
    'non-finite roughness must skip triplanar',
  );
  assert.equal(isEligibleTriplanarMaterial(waxyLeaf), false, 'Coco | leaf must skip triplanar');
  assert.equal(isEligibleTriplanarMaterial(statueEye), false, 'Coco | eye must skip triplanar');
  assert.equal(
    isEligibleTriplanarMaterial(
      new THREE.MeshStandardMaterial({ name: 'Merged_PBR_Front_r58', roughness: 0.58 }),
    ),
    false,
    'Merged_PBR_Front_r58 must skip triplanar',
  );
  assert.equal(
    isEligibleTriplanarMaterial(
      new THREE.MeshStandardMaterial({ name: 'Coco | petal0', roughness: 0.58 }),
    ),
    false,
    'Coco | petal* must skip triplanar',
  );
  assert.equal(
    isEligibleTriplanarMaterial(organicPatched),
    false,
    'organicFoliageShaderApplied materials must skip triplanar',
  );
  assert.equal(isEligibleTriplanarMaterial(pbrMapped), false);
  assert.equal(isEligibleTriplanarMaterial(lampA), false);
  assert.equal(isEligibleTriplanarMaterial(singleVColEmissive), false);
  assert.equal(isEligibleTriplanarMaterial(glass), false);
  assert.equal(
    isEligibleTriplanarMaterial(new THREE.MeshStandardMaterial({ map: dummyTex, roughness: 0.8 })),
    false,
    'material with map must be rejected',
  );
  assert.equal(
    isEligibleTriplanarMaterial(
      new THREE.MeshStandardMaterial({ normalMap: dummyTex, roughness: 0.8 }),
    ),
    false,
    'material with normalMap must be rejected',
  );
  const pbrFlagOnly = new THREE.MeshStandardMaterial({ roughness: 0.8 });
  pbrFlagOnly.userData = { pbrSet: 'masonry' };
  assert.equal(isEligibleTriplanarMaterial(pbrFlagOnly), false);
  const pbrWorldOnly = new THREE.MeshStandardMaterial({ roughness: 0.8 });
  pbrWorldOnly.userData = { pbrWorldSpaceShaderApplied: true };
  assert.equal(isEligibleTriplanarMaterial(pbrWorldOnly), false);
  const pbrMacroOnly = new THREE.MeshStandardMaterial({ roughness: 0.8 });
  pbrMacroOnly.userData = { pbrMacroShaderApplied: true };
  assert.equal(isEligibleTriplanarMaterial(pbrMacroOnly), false);
  assert.equal(
    isEligibleTriplanarMaterial(
      new THREE.MeshStandardMaterial({ emissive: 0xffaa00, emissiveIntensity: 0 }),
    ),
    true,
    'non-black emissive with emissiveIntensity === 0 remains eligible',
  );

  root.add(
    new THREE.Mesh(boxGeo, stoneA),
    new THREE.Mesh(boxGeo, stoneB),
    new THREE.Mesh(boxGeo, singleUntextured),
    new THREE.Mesh(boxGeo, glossyWindow),
    new THREE.Mesh(boxGeo, polishedMarble),
    new THREE.Mesh(boxGeo, waxyLeaf),
    new THREE.Mesh(boxGeo, statueEye),
    new THREE.Mesh(boxGeo, organicPatched),
    new THREE.Mesh(boxGeo, pbrMapped),
    new THREE.Mesh(boxGeo, lampA),
    new THREE.Mesh(boxGeo, lampB),
    new THREE.Mesh(boxGeo, singleVColEmissive),
    new THREE.Mesh(boxGeo, glass),
  );

  await optimizeInstancingAsync(root);

  const batches = [];
  root.traverse((obj) => {
    if (obj.isBatchedMesh) batches.push(obj);
  });
  assert.equal(batches.length, 10, `expected 10 batches, got ${batches.length}`);

  const mergedDiffuse = batches.find((b) => b.name.includes('Merged_PBR_Front_r80'));
  const mergedOrganic = batches.find((b) => b.name.includes('Merged_PBR_Front_r58'));
  const singleUntexturedBatch = batches.find((b) => b.material === singleUntextured);
  const glossyWindowBatch = batches.find((b) => b.material === glossyWindow);
  const polishedMarbleBatch = batches.find((b) => b.material === polishedMarble);
  const organicPatchedBatch = batches.find((b) => b.material === organicPatched);
  const pbrBatch = batches.find((b) => b.material === pbrMapped);
  const mergedEmissive = batches.find((b) => b.name.includes('Merged_Emissive_Front'));
  const singleEmissive = batches.find((b) => b.material === singleVColEmissive);
  const glassBatch = batches.find((b) => b.material === glass);

  assert.ok(
    mergedDiffuse &&
      mergedOrganic &&
      singleUntexturedBatch &&
      glossyWindowBatch &&
      polishedMarbleBatch &&
      organicPatchedBatch &&
      pbrBatch &&
      mergedEmissive &&
      singleEmissive &&
      glassBatch,
  );

  // Glossy, organic, statue eye, PBR-mapped, emissive, and transparent batches stay untouched by triplanar hook
  for (const skipped of [
    mergedOrganic,
    glossyWindowBatch,
    polishedMarbleBatch,
    organicPatchedBatch,
    pbrBatch,
    mergedEmissive,
    singleEmissive,
    glassBatch,
  ]) {
    assert.equal(
      skipped.material.userData?.cityTriplanarShaderApplied,
      undefined,
      `expected triplanar to skip ${skipped.material.name}`,
    );
    const cacheKey = skipped.material.customProgramCacheKey();
    assert.equal(
      cacheKey.includes(CITY_TRIPLANAR_CACHE_KEY),
      false,
      `did not expect ${CITY_TRIPLANAR_CACHE_KEY} in cache key "${cacheKey}"`,
    );
  }

  // Emissive vcolor hook still compiles cleanly without triplanar
  for (const emissiveBatch of [mergedEmissive, singleEmissive]) {
    const shader = {
      uniforms: {},
      vertexShader: THREE.ShaderLib.standard.vertexShader,
      fragmentShader: THREE.ShaderLib.standard.fragmentShader,
    };
    emissiveBatch.material.onBeforeCompile(shader, null);
    assert.ok(
      shader.fragmentShader.includes('totalEmissiveRadiance *= vColor.rgb * vColor.a;'),
      'emissive vcolor hook must remain active when triplanar is skipped',
    );
    assert.equal(shader.uniforms.uTriNoiseLut, undefined);
  }

  // Shared deterministic cache key on untextured non-emissive opaque batches
  for (const batch of [mergedDiffuse, singleUntexturedBatch]) {
    assert.equal(batch.material.userData?.cityTriplanarShaderApplied, true);
    const cacheKey = batch.material.customProgramCacheKey();
    assert.ok(
      cacheKey.includes(CITY_TRIPLANAR_CACHE_KEY),
      `expected ${CITY_TRIPLANAR_CACHE_KEY} in cache key "${cacheKey}"`,
    );
  }

  // Verify full shader compilation hooks, shared LUT uniforms, and FLAT_SHADED derivatives
  const luts = getCityTriplanarLuts();
  for (const batch of [mergedDiffuse, singleUntexturedBatch]) {
    const shader = {
      uniforms: {},
      vertexShader: THREE.ShaderLib.standard.vertexShader,
      fragmentShader: THREE.ShaderLib.standard.fragmentShader,
    };
    batch.material.onBeforeCompile(shader, null);
    assert.equal(shader.uniforms.uTriNoiseLut?.value, luts.noiseLut);
    assert.equal(shader.uniforms.uTriNormalLut?.value, luts.normalLut);
    assert.equal(
      shader.uniforms.uTriDetailStrength,
      SHARED_CITY_TRIPLANAR_UNIFORMS.uTriDetailStrength,
    );
    assert.equal(
      shader.uniforms.uTriNormalStrength,
      SHARED_CITY_TRIPLANAR_UNIFORMS.uTriNormalStrength,
    );
    assert.match(shader.vertexShader, /varying vec3 vTriWorldPos;/);
    assert.match(shader.vertexShader, /batchingMatrix \* triWorldPos4/);
    assert.match(
      shader.fragmentShader,
      /cross\( dFdx\( vTriWorldPos \), dFdy\( vTriWorldPos \) \)/,
    );
    assert.match(shader.fragmentShader, /triHorizMask/);
    assert.match(shader.fragmentShader, /triMacroPos/);
    assert.match(shader.fragmentShader, /triRoughnessDelta/);
    assert.match(shader.fragmentShader, /uTriNormalLut/);

    // Minimal mock shader must not throw
    const minimalShader = { fragmentShader: '#include <emissivemap_fragment>' };
    batch.material.onBeforeCompile(minimalShader, null);
  }

  // Graphics preset syncing updates shared uniforms and LUT anisotropy without changing cache keys
  const keyBefore = mergedDiffuse.material.customProgramCacheKey();
  syncCityTriplanarQuality('low', 8);
  assert.equal(
    SHARED_CITY_TRIPLANAR_UNIFORMS.uTriDetailStrength.value,
    CITY_TRIPLANAR_QUALITY.low.detailStrength,
  );
  assert.equal(
    SHARED_CITY_TRIPLANAR_UNIFORMS.uTriNormalStrength.value,
    CITY_TRIPLANAR_QUALITY.low.normalStrength,
  );
  assert.equal(luts.noiseLut.anisotropy, CITY_TRIPLANAR_QUALITY.low.anisotropy);
  assert.equal(mergedDiffuse.material.customProgramCacheKey(), keyBefore);

  syncCityTriplanarQuality('medium', 2);
  assert.equal(luts.noiseLut.anisotropy, 2, 'anisotropy must clamp to renderer cap');
  assert.equal(
    SHARED_CITY_TRIPLANAR_UNIFORMS.uTriDetailStrength.value,
    CITY_TRIPLANAR_QUALITY.medium.detailStrength,
  );

  syncCityTriplanarQuality('high', 8, { softwareRenderer: true });
  assert.equal(SHARED_CITY_TRIPLANAR_UNIFORMS.uTriDetailStrength.value, 0);
  assert.equal(SHARED_CITY_TRIPLANAR_UNIFORMS.uTriNormalStrength.value, 0);
  assert.equal(luts.noiseLut.anisotropy, 1);

  syncCityTriplanarQuality('high', 8);
  assert.equal(
    SHARED_CITY_TRIPLANAR_UNIFORMS.uTriDetailStrength.value,
    CITY_TRIPLANAR_QUALITY.high.detailStrength,
  );
  assert.equal(luts.noiseLut.anisotropy, CITY_TRIPLANAR_QUALITY.high.anisotropy);

  // Software-renderer bypass skips triplanar injection on both merged and single-material batches
  const swRoot = new THREE.Group();
  const swA = new THREE.MeshStandardMaterial({ name: 'sw-a', color: 0xc8b89a, roughness: 0.8 });
  const swB = new THREE.MeshStandardMaterial({ name: 'sw-b', color: 0x9c8b70, roughness: 0.8 });
  const swSingle = new THREE.MeshStandardMaterial({
    name: 'sw-single',
    color: 0xffffff,
    roughness: 0.4,
    metalness: 0.5,
  });
  swRoot.add(
    new THREE.Mesh(boxGeo, swA),
    new THREE.Mesh(boxGeo, swB),
    new THREE.Mesh(boxGeo, swSingle),
  );
  await optimizeInstancingAsync(swRoot, { triplanar: false });
  swRoot.traverse((obj) => {
    if (obj.isBatchedMesh) {
      assert.equal(obj.material.userData?.cityTriplanarShaderApplied, undefined);
    }
  });
});

test('optimizeInstancingAsync after cityPbr.applyToScene on ciudad.glb excludes glossy and organic untextured materials from triplanar', async () => {
  const { city } = reconstructCiudadScene();
  const pbr = createCityPbrManager({
    renderer: { capabilities: { getMaxAnisotropy: () => 8 } },
    maxAnisotropy: 8,
    loadTexture: () => new THREE.Texture(),
  });
  await pbr.applyToScene(city);

  const sourceMaterials = new Set();
  city.traverse((obj) => {
    if (obj.isMesh && obj.material) {
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const m of mats) sourceMaterials.add(m);
    }
  });
  let sourcePbrCount = 0;
  let sourceEmissiveCount = 0;
  let sourceUntexturedCount = 0;
  for (const mat of sourceMaterials) {
    if (mat.userData?.pbrSet || resolveMaterialPbrSet(mat)) {
      sourcePbrCount += 1;
    } else if (
      mat.userData?.emissiveVColor ||
      (mat.emissiveIntensity > 0 &&
        mat.emissive &&
        (mat.emissive.r > 0 || mat.emissive.g > 0 || mat.emissive.b > 0))
    ) {
      sourceEmissiveCount += 1;
    } else {
      sourceUntexturedCount += 1;
    }
  }
  assert.ok(
    sourcePbrCount >= 10 && sourcePbrCount <= 20,
    `expected 10..20 PBR-mapped source material variants (flat + smooth), got ${sourcePbrCount}`,
  );
  assert.ok(
    sourceEmissiveCount >= 10,
    `expected >= 10 emissive-only source material variants, got ${sourceEmissiveCount}`,
  );
  assert.ok(
    sourceUntexturedCount >= 4,
    `expected >= 4 untextured non-emissive source material variants (marble, eye, leaf, navy), got ${sourceUntexturedCount}`,
  );

  await optimizeInstancingAsync(city);

  const materials = new Set();
  city.traverse((obj) => {
    if (obj.isMesh && obj.material) {
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const m of mats) materials.add(m);
    }
  });

  const triplanarApplied = [];
  const skippedUntextured = [];
  for (const mat of materials) {
    const applied = Boolean(mat.userData?.cityTriplanarShaderApplied);
    const isPbr = Boolean(mat.userData?.pbrSet || resolveMaterialPbrSet(mat));
    const isEmissive = Boolean(
      mat.userData?.emissiveVColor ||
        (mat.emissiveIntensity > 0 &&
          mat.emissive &&
          (mat.emissive.r > 0 || mat.emissive.g > 0 || mat.emissive.b > 0)),
    );
    if (isPbr) {
      assert.equal(applied, false, `PBR-mapped material "${mat.name}" must skip triplanar`);
    } else if (isEmissive) {
      assert.equal(applied, false, `emissive material "${mat.name}" must skip triplanar`);
    } else {
      assert.equal(
        applied,
        false,
        `glossy/organic non-stone material "${mat.name}" must skip triplanar`,
      );
      skippedUntextured.push(mat.name);
    }
    if (applied) {
      triplanarApplied.push(mat.name);
    }
  }

  assert.deepEqual(triplanarApplied, []);
  assert.deepEqual([...new Set(skippedUntextured)].sort(), [
    'Coco | VCol_PBR_Front_r36_m0',
    'Coco | eye',
    'Coco | navy',
    'Merged_PBR_Front_r58',
  ]);
  pbr.dispose();
});

test('triplanar LUTs contain isotropic mineral grain with subtle normal relief and disposeCityTriplanarLuts disposes and resets cache', () => {
  const first = getCityTriplanarLuts();
  const noiseData = first.noiseLut.image.data;
  const normalData = first.normalLut.image.data;
  const size = first.size;

  // Verify no sharp cobblestone mortar joints or steep normal spikes from baked pavers
  let maxNormalDeviation = 0;
  let grainSum = 0;
  for (let i = 0; i < size * size; i++) {
    const base = i * 4;
    grainSum += noiseData[base + 2] / 255;
    const nx = Math.abs(normalData[base] / 255 - 0.5) * 2;
    const ny = Math.abs(normalData[base + 1] / 255 - 0.5) * 2;
    maxNormalDeviation = Math.max(maxNormalDeviation, nx, ny);
  }
  const grainMean = grainSum / (size * size);
  assert.ok(
    grainMean > 0.35 && grainMean < 0.65,
    `expected centered isotropic mineral grain mean ~0.5, got ${grainMean.toFixed(3)}`,
  );
  assert.ok(
    maxNormalDeviation < 0.45,
    `expected subtle mineral micro-normal slope (< 0.45), got ${maxNormalDeviation.toFixed(3)}`,
  );

  // Spy on dispose() and verify disposeCityTriplanarLuts disposes both LUTs and allows recreation
  let noiseDisposed = 0;
  let normalDisposed = 0;
  const origNoiseDispose = first.noiseLut.dispose.bind(first.noiseLut);
  const origNormalDispose = first.normalLut.dispose.bind(first.normalLut);
  first.noiseLut.dispose = () => {
    noiseDisposed += 1;
    origNoiseDispose();
  };
  first.normalLut.dispose = () => {
    normalDisposed += 1;
    origNormalDispose();
  };

  disposeCityTriplanarLuts();
  assert.equal(noiseDisposed, 1, 'CocoCityTriplanarNoiseLut must be disposed once');
  assert.equal(normalDisposed, 1, 'CocoCityTriplanarNormalLut must be disposed once');

  // Second call is a safe no-op
  disposeCityTriplanarLuts();
  assert.equal(noiseDisposed, 1);
  assert.equal(normalDisposed, 1);

  // Subsequent getCityTriplanarLuts() builds fresh DataTextures
  const second = getCityTriplanarLuts();
  assert.notEqual(second, first);
  assert.notEqual(second.noiseLut, first.noiseLut);
  assert.notEqual(second.normalLut, first.normalLut);
});

test('createCityFarLodController.update preserves softwareRenderer triplanar suppression across preset and LOD updates', () => {
  const root = new THREE.Group();
  const geo = new THREE.BoxGeometry(4, 4, 4);
  geo.computeBoundingSphere();
  const mesh = new THREE.Mesh(
    geo,
    new THREE.MeshStandardMaterial({ name: 'Coco | VCol_PBR_Front_r80_m0' }),
  );
  root.add(mesh);

  const luts = getCityTriplanarLuts();
  const controller = createCityFarLodController(root, { softwareRenderer: true });

  // Preset transitions and forced updates with softwareRenderer: true keep triplanar disabled
  controller.update(new THREE.Vector3(0, 0, 0), 'high', { force: true, anisotropy: 8 });
  assert.equal(SHARED_CITY_TRIPLANAR_UNIFORMS.uTriDetailStrength.value, 0);
  assert.equal(SHARED_CITY_TRIPLANAR_UNIFORMS.uTriNormalStrength.value, 0);
  assert.equal(luts.noiseLut.anisotropy, 1);
  assert.equal(luts.normalLut.anisotropy, 1);

  controller.update(new THREE.Vector3(10, 0, 0), 'medium', { anisotropy: 4 });
  assert.equal(SHARED_CITY_TRIPLANAR_UNIFORMS.uTriDetailStrength.value, 0);
  assert.equal(SHARED_CITY_TRIPLANAR_UNIFORMS.uTriNormalStrength.value, 0);
  assert.equal(luts.noiseLut.anisotropy, 1);

  // Explicit override on update() also forwards softwareRenderer
  const hwController = createCityFarLodController(root);
  hwController.update(new THREE.Vector3(0, 0, 0), 'high', {
    force: true,
    anisotropy: 8,
    softwareRenderer: true,
  });
  assert.equal(SHARED_CITY_TRIPLANAR_UNIFORMS.uTriDetailStrength.value, 0);
  assert.equal(SHARED_CITY_TRIPLANAR_UNIFORMS.uTriNormalStrength.value, 0);
  assert.equal(luts.noiseLut.anisotropy, 1);

  // Restore hardware preset defaults for subsequent tests
  syncCityTriplanarQuality('high', 8);
  geo.dispose();
});

test('getStaticWeldGridStep protects thin trim materials and ciudad.glb instances bridge petals, skull balusters, and Grand Central floor strips', () => {
  assert.ok(
    THIN_TRIM_WELD_GRID_STEP < 0.03,
    `expected thin-trim weld grid step < 0.03m to preserve 3cm tiles, 4cm stair nosings, and 5cm iron rails, got ${THIN_TRIM_WELD_GRID_STEP}`,
  );
  assert.equal(getStaticWeldGridStep('Coco | gold'), THIN_TRIM_WELD_GRID_STEP);
  assert.equal(getStaticWeldGridStep('Coco | iron'), THIN_TRIM_WELD_GRID_STEP);
  assert.equal(getStaticWeldGridStep('Coco | bronze'), THIN_TRIM_WELD_GRID_STEP);
  assert.equal(getStaticWeldGridStep('Coco | verdigris'), THIN_TRIM_WELD_GRID_STEP);
  assert.equal(getStaticWeldGridStep('Coco | marble-w'), THIN_TRIM_WELD_GRID_STEP);
  assert.equal(getStaticWeldGridStep('Coco | neon-gold'), THIN_TRIM_WELD_GRID_STEP);
  assert.equal(getStaticWeldGridStep('Coco | fuchsia'), THIN_TRIM_WELD_GRID_STEP);
  assert.equal(getStaticWeldGridStep('Coco | VCol_PBR_Front_r36_m0'), THIN_TRIM_WELD_GRID_STEP);
  assert.equal(
    getStaticWeldGridStep('Coco | VCol_Emissive_Front_r30_m0'),
    THIN_TRIM_WELD_GRID_STEP,
  );
  assert.equal(
    getStaticWeldGridStep('Coco | VCol_Emissive_Front_r25_m0'),
    THIN_TRIM_WELD_GRID_STEP,
  );
  assert.equal(
    getStaticWeldGridStep('Coco | VCol_Emissive_Front_r22_m0'),
    THIN_TRIM_WELD_GRID_STEP,
  );
  assert.equal(
    getStaticWeldGridStep('Coco | VCol_PBR_Front_r80_m0'),
    DEFAULT_STATIC_WELD_GRID_STEP,
  );
  assert.equal(
    getStaticWeldGridStep('Coco | VCol_PBR_Front_masonry_r80_m0'),
    DEFAULT_STATIC_WELD_GRID_STEP,
  );
  assert.equal(
    getStaticWeldGridStep('Coco | VCol_PBR_Front_paving_r80_m0'),
    DEFAULT_STATIC_WELD_GRID_STEP,
  );
  assert.equal(
    getStaticWeldGridStep('Coco | VCol_PBR_Front_plaster_r80_m0'),
    DEFAULT_STATIC_WELD_GRID_STEP,
  );

  // Verify thin 0.04m gold stair nosing box survives thin-trim welding with all 12 triangles intact.
  const box = new THREE.BoxGeometry(2.0, 0.04, 0.075);
  const welded = weldPositions(box.attributes.position.array, box.index.array, {
    minGridStep: getStaticWeldGridStep('Coco | gold'),
  });
  assert.equal(welded.indices.length / 3, 12, 'expected 0.04m stair nosing box to keep 12 tris');
  box.dispose();

  // Verify 0.04m emissive strip and 0.09m bronze baluster keep all 12 triangles under thin-trim welding.
  const emissiveStrip = new THREE.BoxGeometry(2.0, 0.04, 0.07);
  for (const materialName of ['Coco | neon-gold', 'Coco | VCol_Emissive_Front_r30_m0']) {
    const weldedStrip = weldPositions(
      emissiveStrip.attributes.position.array,
      emissiveStrip.index.array,
      {
        minGridStep: getStaticWeldGridStep(materialName),
      },
    );
    assert.equal(
      weldedStrip.indices.length / 3,
      12,
      `expected 0.04m emissive strip (${materialName}) to keep 12 tris`,
    );
  }
  emissiveStrip.dispose();

  const bronzeBaluster = new THREE.BoxGeometry(0.09, 1.0, 0.09);
  const weldedBaluster = weldPositions(
    bronzeBaluster.attributes.position.array,
    bronzeBaluster.index.array,
    {
      minGridStep: getStaticWeldGridStep('Coco | bronze'),
    },
  );
  assert.equal(
    weldedBaluster.indices.length / 3,
    12,
    'expected 0.09m bronze baluster to keep 12 tris',
  );
  bronzeBaluster.dispose();

  const buf = readFileSync(new URL('public/assets/ciudad.glb', rootDir));
  const { gltf } = parseGlb(buf);
  const counts = new Map();
  for (const node of gltf.nodes ?? []) {
    if (node.mesh !== undefined) {
      const name = gltf.meshes[node.mesh]?.name ?? '';
      counts.set(name, (counts.get(name) ?? 0) + getNodeInstanceCount(gltf, node));
    }
  }
  assert.equal(
    counts.get('Archetype | SkullBaluster'),
    41,
    'expected 41 instanced skull balusters',
  );
  assert.equal(
    counts.get('Archetype | CheckeredFloorStrip'),
    11,
    'expected 11 instanced Grand Central checkered floor strips',
  );
  const petalNodes =
    (counts.get('Archetype | BridgePetals_0') ?? 0) +
    (counts.get('Archetype | BridgePetals_1') ?? 0);
  assert.equal(petalNodes, 54, 'expected 54 instanced Marigold Bridge petal cluster nodes');
});

test('public/assets/ciudad.glb carries calibrated tiered emissive strengths across VCol buckets and standalone materials', async () => {
  const buf = readFileSync(new URL('public/assets/ciudad.glb', rootDir));
  const { gltf } = parseGlb(buf);
  const byName = new Map((gltf.materials ?? []).map((m) => [m.name, m]));

  // Calibrated VCol bucket ceilings (r25_m0 max = candle 2.6, r30_m0 max = amber/fuchsia 1.7)
  const r25 = byName.get('Coco | VCol_Emissive_Front_r25_m0');
  const r30 = byName.get('Coco | VCol_Emissive_Front_r30_m0');
  assert.ok(r25, 'expected VCol_Emissive_Front_r25_m0 bucket in ciudad.glb');
  assert.ok(r30, 'expected VCol_Emissive_Front_r30_m0 bucket in ciudad.glb');
  assert.equal(r25.extensions?.KHR_materials_emissive_strength?.emissiveStrength, 2.6);
  assert.equal(r30.extensions?.KHR_materials_emissive_strength?.emissiveStrength, 1.7);

  // Calibrated standalone emissive materials match CALIBRATED_EMISSIVE_PALETTE
  for (const name of [
    'Coco | candle',
    'Coco | neon-gold',
    'Coco | fuchsia',
    'Coco | aqua',
    'Coco | cream',
    'Coco | screen-glow',
  ]) {
    const mat = byName.get(name);
    assert.ok(mat, `expected ${name} in ciudad.glb`);
    assert.equal(
      mat.extensions?.KHR_materials_emissive_strength?.emissiveStrength,
      CALIBRATED_EMISSIVE_PALETTE[name].strength,
      `expected calibrated emissiveStrength on ${name}`,
    );
  }

  // calibrateCityGlbEmissives + optimizeCityGlbBuffer is idempotent on calibrated ciudad.glb
  const recalibrated = await optimizeCityGlbBuffer(await calibrateCityGlbEmissives(buf));
  assert.equal(
    recalibrated.equals(buf),
    true,
    'expected calibrateCityGlbEmissives + optimizeCityGlbBuffer to be byte-identical on ciudad.glb',
  );
});

test('public/assets/ciudad.glb splits matte PBR buckets into plaster, paving, and masonry while keeping marble and foliage untextured', () => {
  const buf = readFileSync(new URL('public/assets/ciudad.glb', rootDir));
  const { gltf } = parseGlb(buf);

  const meshInstCount = new Map();
  for (const node of gltf.nodes ?? []) {
    if (node.mesh !== undefined) {
      meshInstCount.set(
        node.mesh,
        (meshInstCount.get(node.mesh) ?? 0) + getNodeInstanceCount(gltf, node),
      );
    }
  }

  const instTrisByPbrSet = new Map();
  const byName = new Map();
  for (const mat of gltf.materials ?? []) {
    byName.set(mat.name, mat);
  }

  for (const [mi, mesh] of (gltf.meshes ?? []).entries()) {
    const instances = meshInstCount.get(mi) ?? 1;
    for (const prim of mesh.primitives ?? []) {
      const idxAcc = gltf.accessors?.[prim.indices];
      const tris = idxAcc ? idxAcc.count / 3 : 0;
      const mat = gltf.materials?.[prim.material];
      const pbrSet = mat?.extras?.pbrSet ?? null;
      instTrisByPbrSet.set(pbrSet, (instTrisByPbrSet.get(pbrSet) ?? 0) + tris * instances);
    }
  }

  for (const setName of ['plaster', 'paving', 'masonry', 'wood', 'metal', 'fabric']) {
    const tris = instTrisByPbrSet.get(setName) ?? 0;
    assert.ok(
      tris > 0,
      `expected non-zero instanced triangles bound to pbrSet=${setName} in ciudad.glb, got ${tris}`,
    );
  }

  const plasterMat = byName.get('Coco | VCol_PBR_Front_plaster_r84_m0');
  const pavingMat = byName.get('Coco | VCol_PBR_Front_paving_r72_m0');
  const masonryMat = byName.get('Coco | VCol_PBR_Front_masonry_r88_m0');
  assert.equal(plasterMat?.extras?.pbrSet, 'plaster');
  assert.equal(pavingMat?.extras?.pbrSet, 'paving');
  assert.equal(masonryMat?.extras?.pbrSet, 'masonry');
  assert.equal(Math.round((plasterMat?.pbrMetallicRoughness?.roughnessFactor ?? 0) * 100), 84);
  assert.equal(Math.round((pavingMat?.pbrMetallicRoughness?.roughnessFactor ?? 0) * 100), 72);
  assert.equal(Math.round((masonryMat?.pbrMetallicRoughness?.roughnessFactor ?? 0) * 100), 88);

  // Zero materials collapse to the old uncalibrated r=0.80 default
  for (const mat of gltf.materials ?? []) {
    const rPct = Math.round((mat.pbrMetallicRoughness?.roughnessFactor ?? 1) * 100);
    assert.notEqual(rPct, 80, `${mat.name} must not default to uncalibrated roughness 0.80`);
  }

  const marbleMat = byName.get('Coco | VCol_PBR_Front_r36_m0');
  assert.ok(marbleMat, 'expected Coco | VCol_PBR_Front_r36_m0 marble bucket in ciudad.glb');
  assert.equal(
    marbleMat.extras?.pbrSet,
    undefined,
    'marble r36_m0 geometry must carry no paving or plaster pbrSet',
  );

  const navyMat = byName.get('Coco | navy');
  assert.ok(navyMat, 'expected untextured glossy dark glass Coco | navy in ciudad.glb');
  assert.equal(navyMat.extras?.pbrSet, undefined, 'navy window glass must carry no masonry pbrSet');
  assert.equal(Math.round((navyMat.pbrMetallicRoughness?.roughnessFactor ?? 1) * 100), 18);

  const leafMat = byName.get('Coco | leaf');
  assert.ok(leafMat, 'expected untextured waxy foliage Coco | leaf in ciudad.glb');
  assert.equal(
    leafMat.extras?.pbrSet,
    undefined,
    'foliage must carry no plaster or masonry pbrSet',
  );
  assert.equal(Math.round((leafMat.pbrMetallicRoughness?.roughnessFactor ?? 1) * 100), 58);
});

test('optimizeCityGlbBuffer bakes low-vertex high-count archetypes within vertex budget, consolidates excess CocoSpires, and omits non-semantic archetype names idempotently', async () => {
  const encModule = await draco3d.createEncoderModule({});
  const quadPos = new Float32Array([0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0]);
  const quadIdx = new Uint32Array([0, 1, 2, 0, 2, 3]);
  const quad = await encodeTestDracoMesh(encModule, quadPos, null, quadIdx);

  const tallPos = new Float32Array([0, 0, 0, 5, 0, 0, 5, 80, 0, 0, 80, 0]);
  const tall = await encodeTestDracoMesh(encModule, tallPos, null, quadIdx);

  const meshes = [
    {
      name: 'Archetype | TinyProp',
      primitives: [
        {
          attributes: { POSITION: 0 },
          indices: 1,
          material: 0,
          extensions: {
            KHR_draco_mesh_compression: { bufferView: 0, attributes: quad.dracoAttrs },
          },
        },
      ],
    },
    {
      name: 'Archetype | SkullBaluster',
      primitives: [
        {
          attributes: { POSITION: 0 },
          indices: 1,
          material: 0,
          extensions: {
            KHR_draco_mesh_compression: { bufferView: 0, attributes: quad.dracoAttrs },
          },
        },
      ],
    },
  ];
  for (let i = 0; i < 8; i++) {
    meshes.push({
      name: `Archetype | CocoSpire_0${i}`,
      primitives: [
        {
          attributes: { POSITION: 2 },
          indices: 3,
          material: 0,
          extensions: {
            KHR_draco_mesh_compression: { bufferView: 1, attributes: tall.dracoAttrs },
          },
        },
      ],
    });
  }

  const nodes = [];
  for (let i = 0; i < 12; i++) {
    nodes.push({ name: `Tiny_${i}`, mesh: 0, translation: [i * 3.12345, 0.5, -2.5] });
  }
  for (let i = 0; i < 8; i++) {
    nodes.push({ name: `Skull_${i}`, mesh: 1, translation: [i * 2, 1.5, 4.0] });
  }
  for (let i = 0; i < 8; i++) {
    nodes.push({ name: `Spire_${i}`, mesh: 2 + i, translation: [i * 30, -20, -100] });
    nodes.push({ name: `Spire_${i}_b`, mesh: 2 + i, translation: [i * 30 + 15, -20, -120] });
  }

  const input = buildSyntheticDracoGlb({
    materials: [{ name: 'Coco | basalt', pbrMetallicRoughness: { roughnessFactor: 0.85 } }],
    buffers: [quad.bytes, tall.bytes],
    accessors: [
      { componentType: 5126, count: 4, type: 'VEC3', min: [0, 0, 0], max: [1, 1, 0] },
      { componentType: 5123, count: 6, type: 'SCALAR' },
      { componentType: 5126, count: 4, type: 'VEC3', min: [0, 0, 0], max: [5, 80, 0] },
      { componentType: 5123, count: 6, type: 'SCALAR' },
    ],
    meshes,
    nodes,
    sceneNodes: nodes.map((_, idx) => idx),
  });

  const pass1 = await optimizeCityGlbBuffer(input, {
    bakeMinInstances: 6,
    bakeMaxVertexBudget: 10_000,
    bakeBytesPerVertexEstimate: 2.0,
    maxSkylineSpireArchetypes: 6,
  });
  const pass2 = await optimizeCityGlbBuffer(pass1, {
    bakeMinInstances: 6,
    bakeMaxVertexBudget: 10_000,
    bakeBytesPerVertexEstimate: 2.0,
    maxSkylineSpireArchetypes: 6,
  });
  assert.equal(
    Buffer.compare(pass1, pass2),
    0,
    'expected static baking + spire consolidation + name stripping to be byte-identical on pass 2',
  );

  const { gltf } = parseGlb(pass1);
  const meshNames = gltf.meshes.map((m) => m.name);
  assert.ok(meshNames.includes('City_Static_Consolidated'), 'TinyProp must bake into static mesh');
  assert.ok(
    meshNames.includes('Archetype | SkullBaluster'),
    'protected SkullBaluster must remain instanced and named',
  );
  assert.equal(
    meshNames.some((n) => n === 'Archetype | TinyProp'),
    false,
    'baked TinyProp mesh must be folded into City_Static_Consolidated',
  );
  assert.equal(
    meshNames.some((n) => n?.startsWith('Archetype | CocoSpire_')),
    false,
    'non-semantic CocoSpire mesh names must be omitted',
  );
  // 1 consolidated static mesh + 1 SkullBaluster + 6 kept CocoSpires = 8 meshes
  assert.equal(gltf.meshes.length, 8, `expected 8 output meshes, got ${gltf.meshes.length}`);
});

test('public/assets/ciudad.glb stays under 1,480,000 B with EXT_mesh_gpu_instancing, smooth curved normals, and 6 CocoSpire archetypes', () => {
  const buf = readFileSync(new URL('public/assets/ciudad.glb', rootDir));
  const stats = inspectGlb(buf);
  assert.ok(
    stats.rawBytes < 1_480_000,
    `expected public/assets/ciudad.glb rawBytes < 1,480,000 B, got ${stats.rawBytes} B`,
  );
  assert.ok(
    stats.brotliBytes < 1_150_000,
    `expected public/assets/ciudad.glb brotliBytes < 1,150,000 B, got ${stats.brotliBytes} B`,
  );
  assert.ok(
    stats.uniqueVertices <= 500_000,
    `expected uniqueVertices <= 500,000, got ${stats.uniqueVertices}`,
  );
  assert.ok(
    stats.totalPrimitives <= 1_012,
    `expected totalPrimitives <= 1,012, got ${stats.totalPrimitives}`,
  );
  assert.equal(stats.duplicateBufferViews, 0);
  assert.ok(stats.instancedMeshes > 0);
  assert.equal(stats.singleUseMeshes, 1);

  const cocoGeomSrc = readFileSync(new URL('art/coco_geom.py', rootDir), 'utf8');
  const cocoLandmarksSrc = readFileSync(new URL('art/coco_landmarks.py', rootDir), 'utf8');
  assert.match(cocoGeomSrc, /def build_station_gallery_rail_bay_datablock\(/);
  assert.match(cocoGeomSrc, /self\.station_gallery_rail_bay\s*=/);
  assert.match(cocoGeomSrc, /def build_skyline_tower_archetypes\(materials,\s*count=6\):/);
  assert.match(
    cocoGeomSrc,
    /self\.spires\s*=\s*build_skyline_tower_archetypes\(materials,\s*count=6\)/,
  );
  assert.match(cocoLandmarksSrc, /mesh\.archetypes\.station_gallery_rail_bay/);
});

test('art/coco_geom.py declares explicit roughness on all 73 PALETTE entries and excludes navy from PALETTE_PBR_SET', () => {
  const cocoGeomSrc = readFileSync(new URL('art/coco_geom.py', rootDir), 'utf8');
  const pbrSetMatch = cocoGeomSrc.match(/PALETTE_PBR_SET\s*=\s*\{([\s\S]*?)\n\}/);
  assert.ok(pbrSetMatch, 'expected PALETTE_PBR_SET in art/coco_geom.py');
  assert.equal(
    /'navy'\s*:/.test(pbrSetMatch[1]),
    false,
    'navy dark window glass must not be mapped to masonry in PALETTE_PBR_SET',
  );

  const paletteMatch = cocoGeomSrc.match(/PALETTE\s*=\s*\{([\s\S]*?)\n\}/);
  assert.ok(paletteMatch, 'expected PALETTE in art/coco_geom.py');
  const entries = [...paletteMatch[1].matchAll(/^\s*'([^']+)':\s*\(([^)]+)\)/gm)];
  assert.equal(entries.length, 73, `expected 73 PALETTE entries, got ${entries.length}`);

  const missingRoughness = [];
  for (const [, name, tupleBody] of entries) {
    const parts = tupleBody
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    if (parts.length < 3) {
      missingRoughness.push(name);
    }
  }
  assert.deepEqual(
    missingRoughness,
    [],
    `expected all PALETTE entries to declare explicit roughness, missing: ${missingRoughness.join(', ')}`,
  );
});

test('getCityTriplanarLutsAsync yields across row bands, matches synchronous LUT texels identically, shares cache, and aborts cleanly on mid-yield disposal', async () => {
  disposeCityTriplanarLuts();
  const syncLuts = getCityTriplanarLuts();
  const expectedNoise = Buffer.from(syncLuts.noiseLut.image.data);
  const expectedNormal = Buffer.from(syncLuts.normalLut.image.data);

  disposeCityTriplanarLuts();
  assert.equal(hasCachedCityTriplanarLuts(), false);

  let yieldCount = 0;
  const asyncLuts = await getCityTriplanarLutsAsync({
    frameBudgetMs: 0,
    rowBandSize: 16,
    yieldFrame: () => {
      yieldCount++;
      return Promise.resolve();
    },
  });

  assert.ok(asyncLuts, 'expected async LUT bundle');
  assert.ok(
    yieldCount >= 16,
    `expected getCityTriplanarLutsAsync to yield across row bands (>=16 yields), got ${yieldCount}`,
  );
  assert.equal(hasCachedCityTriplanarLuts(), true);
  assert.strictEqual(
    getCityTriplanarLuts(),
    asyncLuts,
    'sync getCityTriplanarLuts must share cache with async builder',
  );
  assert.equal(
    Buffer.compare(Buffer.from(asyncLuts.noiseLut.image.data), expectedNoise),
    0,
    'async noise LUT texels must be byte-for-byte identical to synchronous build',
  );
  assert.equal(
    Buffer.compare(Buffer.from(asyncLuts.normalLut.image.data), expectedNormal),
    0,
    'async normal LUT texels must be byte-for-byte identical to synchronous build',
  );

  // Mid-yield disposal must abort cleanly without populating cache or leaking textures
  disposeCityTriplanarLuts();
  let disposalYields = 0;
  const aborted = await getCityTriplanarLutsAsync({
    frameBudgetMs: 0,
    rowBandSize: 32,
    yieldFrame: () => {
      disposalYields++;
      if (disposalYields === 2) {
        disposeCityTriplanarLuts();
      }
      return Promise.resolve();
    },
  });
  assert.equal(aborted, null, 'mid-yield disposeCityTriplanarLuts must abort async build cleanly');
  assert.equal(
    hasCachedCityTriplanarLuts(),
    false,
    'aborted async build must not populate cachedTriplanarLuts',
  );
});

test('low graphics preset zeroes triplanar uniforms and skips triplanar LUT allocation during optimizeInstancingAsync', async () => {
  assert.equal(CITY_TRIPLANAR_QUALITY.low.detailStrength, 0);
  assert.equal(CITY_TRIPLANAR_QUALITY.low.normalStrength, 0);

  syncCityTriplanarQuality('low', 8);
  assert.equal(SHARED_CITY_TRIPLANAR_UNIFORMS.uTriDetailStrength.value, 0);
  assert.equal(SHARED_CITY_TRIPLANAR_UNIFORMS.uTriNormalStrength.value, 0);

  disposeCityTriplanarLuts();
  assert.equal(hasCachedCityTriplanarLuts(), false);

  const boxGeo = new THREE.BoxGeometry(2, 2, 2);
  const lowRoot = new THREE.Group();
  lowRoot.add(
    new THREE.Mesh(boxGeo, new THREE.MeshStandardMaterial({ name: 'low-a', color: 0xc8b89a })),
    new THREE.Mesh(boxGeo, new THREE.MeshStandardMaterial({ name: 'low-b', color: 0x9c8b70 })),
  );

  await optimizeInstancingAsync(lowRoot, { graphicsPreset: 'low' });
  assert.equal(
    hasCachedCityTriplanarLuts(),
    false,
    'starting optimizeInstancingAsync on low preset must not allocate triplanar LUTs',
  );
  lowRoot.traverse((obj) => {
    if (obj.isBatchedMesh) {
      assert.equal(obj.material.userData?.cityTriplanarShaderApplied, undefined);
    }
  });

  // High preset with zero eligible untextured batches must also skip LUT allocation
  const ineligibleRoot = new THREE.Group();
  ineligibleRoot.add(
    new THREE.Mesh(
      boxGeo,
      new THREE.MeshStandardMaterial({
        name: 'emissive-only',
        color: 0xffaa22,
        emissive: 0xffaa22,
        emissiveIntensity: 1.5,
      }),
    ),
    new THREE.Mesh(
      boxGeo,
      new THREE.MeshStandardMaterial({
        name: 'transparent-only',
        color: 0x88ccff,
        transparent: true,
        opacity: 0.5,
      }),
    ),
  );
  await optimizeInstancingAsync(ineligibleRoot, { graphicsPreset: 'high' });
  assert.equal(
    hasCachedCityTriplanarLuts(),
    false,
    'optimizeInstancingAsync with no eligible untextured batches must not allocate triplanar LUTs',
  );

  syncCityTriplanarQuality('high', 8);
  boxGeo.dispose();
});

test('optimizeInstancingAsync yields LUT baking and shares world-position varyings across PBR+fog and triplanar+fog batches on ciudad.glb', async () => {
  disposeCityTriplanarLuts();
  const { city } = reconstructCiudadScene();
  const pbr = createCityPbrManager({
    renderer: { capabilities: { getMaxAnisotropy: () => 8 } },
    maxAnisotropy: 8,
  });
  await pbr.applyToScene(city);

  let yieldCount = 0;
  await optimizeInstancingAsync(city, {
    frameBudgetMs: 12,
    graphicsPreset: 'high',
    yieldFrame: () => {
      yieldCount++;
      return new Promise((resolve) => setTimeout(resolve, 0));
    },
  });
  applyAltitudeFogToCity(city, { value: 1 });

  assert.equal(
    hasCachedCityTriplanarLuts(),
    false,
    'ciudad.glb has no eligible matte stone triplanar groups and must skip LUT allocation',
  );
  assert.ok(
    yieldCount >= 1,
    `expected multi-slice yielding during optimizeInstancingAsync, got ${yieldCount}`,
  );

  let pbrBatchCount = 0;
  let triplanarBatchCount = 0;
  let standaloneFogBatchCount = 0;

  city.traverse((obj) => {
    if (!obj.isBatchedMesh || !obj.material) return;
    const mat = obj.material;
    const shader = {
      uniforms: {},
      vertexShader: THREE.ShaderLib.standard.vertexShader,
      fragmentShader: THREE.ShaderLib.standard.fragmentShader,
    };
    mat.onBeforeCompile(shader, null);

    const worldTransformChains = (shader.vertexShader.match(/batchingMatrix \*/g) ?? []).length;
    const hasCocoWorldPos = /varying vec3 vCocoWorldPos;/.test(shader.vertexShader);
    const hasTriWorldPos = /varying vec3 vTriWorldPos;/.test(shader.vertexShader);
    const hasFogWorldY = /varying float vFogWorldY;/.test(shader.vertexShader);
    const worldPosVaryingFloats =
      (hasCocoWorldPos ? 3 : 0) + (hasTriWorldPos ? 3 : 0) + (hasFogWorldY ? 1 : 0);

    if (mat.userData?.pbrWorldSpaceShaderApplied) {
      pbrBatchCount++;
      assert.equal(
        worldTransformChains,
        1,
        `PBR batch "${obj.name}" must run exactly 1 world-position transform chain, got ${worldTransformChains}`,
      );
      assert.equal(
        worldPosVaryingFloats,
        3,
        `PBR batch "${obj.name}" must emit 3 world-position varying floats, got ${worldPosVaryingFloats}`,
      );
      assert.equal(hasFogWorldY, false, `PBR batch "${obj.name}" must not declare vFogWorldY`);
      assert.ok(
        shader.fragmentShader.includes('float fogWorldY = vCocoWorldPos.y;'),
        `PBR batch "${obj.name}" must read vCocoWorldPos.y for fog height`,
      );
      assert.ok(
        shader.fragmentShader.includes('smoothstep( 14.0, 62.0, fogWorldY )'),
        `PBR batch "${obj.name}" altitude fog must read shared fogWorldY`,
      );
    } else if (mat.userData?.cityTriplanarShaderApplied) {
      triplanarBatchCount++;
      assert.equal(
        worldTransformChains,
        1,
        `triplanar batch "${obj.name}" must run exactly 1 world-position transform chain, got ${worldTransformChains}`,
      );
      assert.equal(
        worldPosVaryingFloats,
        3,
        `triplanar batch "${obj.name}" must emit 3 world-position varying floats, got ${worldPosVaryingFloats}`,
      );
      assert.equal(
        hasFogWorldY,
        false,
        `triplanar batch "${obj.name}" must not declare vFogWorldY`,
      );
      assert.ok(
        shader.fragmentShader.includes('float fogWorldY = vTriWorldPos.y;'),
        `triplanar batch "${obj.name}" must read vTriWorldPos.y for fog height`,
      );
      assert.ok(
        shader.fragmentShader.includes('smoothstep( 14.0, 62.0, fogWorldY )'),
        `triplanar batch "${obj.name}" altitude fog must read shared fogWorldY`,
      );
    } else if (mat.fog !== false) {
      standaloneFogBatchCount++;
      assert.equal(
        hasFogWorldY,
        true,
        `non-PBR/non-triplanar batch "${obj.name}" must still emit vFogWorldY`,
      );
      assert.ok(
        shader.fragmentShader.includes('float fogWorldY = vFogWorldY;'),
        `non-PBR/non-triplanar batch "${obj.name}" must read vFogWorldY for fog height`,
      );
    }
  });

  assert.ok(pbrBatchCount > 100, `expected >100 PBR batches on ciudad.glb, got ${pbrBatchCount}`);
  assert.equal(
    triplanarBatchCount,
    0,
    `expected 0 triplanar batches on ciudad.glb, got ${triplanarBatchCount}`,
  );
  assert.ok(
    standaloneFogBatchCount > 0,
    `expected standalone fog batches on ciudad.glb, got ${standaloneFogBatchCount}`,
  );

  // Verify yielded LUT baking and shared vTriWorldPos varying when an eligible matte stone fallback is present
  const fallbackRoot = new THREE.Group();
  const fallbackGeo = new THREE.BoxGeometry(2, 2, 2);
  const fallbackStone = new THREE.MeshStandardMaterial({
    name: 'matte-stone-fallback',
    color: 0xb8a890,
    roughness: 0.78,
    metalness: 0,
  });
  fallbackRoot.add(new THREE.Mesh(fallbackGeo, fallbackStone));
  let fallbackYieldCount = 0;
  await optimizeInstancingAsync(fallbackRoot, {
    frameBudgetMs: 0,
    graphicsPreset: 'high',
    yieldFrame: () => {
      fallbackYieldCount++;
      return new Promise((resolve) => setTimeout(resolve, 0));
    },
  });
  applyAltitudeFogToCity(fallbackRoot, { value: 1 });
  assert.equal(hasCachedCityTriplanarLuts(), true);
  assert.ok(
    fallbackYieldCount >= 2,
    `expected yielded LUT baking for eligible matte stone fallback, got ${fallbackYieldCount}`,
  );
  let fallbackTriplanarCount = 0;
  fallbackRoot.traverse((obj) => {
    if (!obj.isBatchedMesh || !obj.material?.userData?.cityTriplanarShaderApplied) return;
    fallbackTriplanarCount++;
    const shader = {
      uniforms: {},
      vertexShader: THREE.ShaderLib.standard.vertexShader,
      fragmentShader: THREE.ShaderLib.standard.fragmentShader,
    };
    obj.material.onBeforeCompile(shader, null);
    assert.equal((shader.vertexShader.match(/batchingMatrix \*/g) ?? []).length, 1);
    assert.equal(/varying vec3 vTriWorldPos;/.test(shader.vertexShader), true);
    assert.equal(/varying float vFogWorldY;/.test(shader.vertexShader), false);
    assert.ok(shader.fragmentShader.includes('float fogWorldY = vTriWorldPos.y;'));
    assert.ok(shader.fragmentShader.includes('smoothstep( 14.0, 62.0, fogWorldY )'));
  });
  assert.equal(fallbackTriplanarCount, 1);
  fallbackGeo.dispose();
  fallbackStone.dispose();

  pbr.dispose();
});

test('applyCityRim and applyOrganicFoliageShaders coordinate single rims, quality gating, distance fades, micro-normals, and vertex-stage foliage masking on ciudad.glb', async () => {
  syncOrganicFoliageQuality('high', { softwareRenderer: false });
  const { city } = reconstructCiudadScene();
  const pbr = createCityPbrManager();
  await pbr.applyToScene(city);
  await optimizeInstancingAsync(city);

  const countBatches = (root) => {
    const out = [];
    root.traverse((obj) => {
      if (obj.isBatchedMesh) {
        out.push({
          name: obj.name,
          instanceCount: obj.instanceCount,
          radius: obj.boundingSphere?.radius ?? null,
        });
      }
    });
    return out;
  };

  const beforeBatches = countBatches(city);
  const rimPatchedCount = applyCityRim(city);
  const handle = applyOrganicFoliageShaders(city);
  const afterBatches = countBatches(city);

  assert.deepEqual(
    afterBatches,
    beforeBatches,
    'applyCityRim + applyOrganicFoliageShaders must not alter BatchedMesh counts, instance counts, or bounding spheres',
  );
  assert.ok(rimPatchedCount > 0, 'expected non-organic city materials to receive architecture rim');
  assert.ok(
    handle.petalCount >= 1,
    `expected >= 1 petal material patched, got ${handle.petalCount}`,
  );
  assert.ok(
    handle.foliageCount >= 1,
    `expected >= 1 foliage material patched, got ${handle.foliageCount}`,
  );
  assert.equal(handle.uOrganicTime.value, 0);
  assert.equal(handle.uOrganicSway.value, 1);
  assert.equal(
    handle.uOrganicDetailStrength,
    SHARED_ORGANIC_FOLIAGE_UNIFORMS.uOrganicDetailStrength,
  );
  assert.equal(
    handle.uOrganicNormalStrength,
    SHARED_ORGANIC_FOLIAGE_UNIFORMS.uOrganicNormalStrength,
  );
  assert.equal(handle.uOrganicMicroFade, SHARED_ORGANIC_FOLIAGE_UNIFORMS.uOrganicMicroFade);
  assert.equal(handle.uOrganicMacroFade, SHARED_ORGANIC_FOLIAGE_UNIFORMS.uOrganicMacroFade);

  const makeMockShader = () => ({
    uniforms: {},
    vertexShader: [
      '#include <common>',
      'void main() {',
      '  #include <begin_vertex>',
      '  #include <project_vertex>',
      '  #include <fog_vertex>',
      '}',
    ].join('\n'),
    fragmentShader: [
      '#include <common>',
      '#include <fog_pars_fragment>',
      'void main() {',
      '  #include <map_fragment>',
      '  #include <color_fragment>',
      '  #include <roughnessmap_fragment>',
      '  #include <normal_fragment_begin>',
      '  #include <clearcoat_normal_fragment_begin>',
      '  #include <emissivemap_fragment>',
      '  #include <opaque_fragment>',
      '  #include <fog_fragment>',
      '}',
    ].join('\n'),
  });

  const seenMaterials = new Set();
  const petalKeys = new Set();
  const foliageKeys = new Set();
  let checkedPetal = 0;
  let checkedDedicatedLeaf = 0;
  let checkedSharedPlaster = 0;
  let checkedUntouched = 0;

  city.traverse((obj) => {
    if (!obj.isMesh || !obj.material || seenMaterials.has(obj.material)) return;
    const mat = obj.material;
    seenMaterials.add(mat);
    const mode = classifyOrganicMaterial(mat);
    if (mode === 'petal') {
      checkedPetal++;
      const key = mat.customProgramCacheKey();
      assert.ok(
        key.includes(ORGANIC_PETAL_CACHE_KEY),
        `petal material "${mat.name}" must include ${ORGANIC_PETAL_CACHE_KEY}, got "${key}"`,
      );
      assert.ok(
        key.includes('city-batch-emissive-vcolor'),
        `petal material "${mat.name}" must chain city-batch-emissive-vcolor cache key, got "${key}"`,
      );
      assert.equal(
        mat.userData?.fresnelRimApplied,
        undefined,
        `petal material "${mat.name}" must not stack applyCityRim`,
      );
      petalKeys.add(key);

      const shader = makeMockShader();
      mat.onBeforeCompile(shader, null);
      assert.equal(shader.uniforms.uOrganicTime, handle.uOrganicTime);
      assert.equal(shader.uniforms.uOrganicSway, handle.uOrganicSway);
      assert.equal(
        shader.uniforms.uOrganicDetailStrength,
        SHARED_ORGANIC_FOLIAGE_UNIFORMS.uOrganicDetailStrength,
      );
      assert.equal(
        shader.uniforms.uOrganicNormalStrength,
        SHARED_ORGANIC_FOLIAGE_UNIFORMS.uOrganicNormalStrength,
      );
      assert.equal(
        shader.uniforms.uOrganicMicroFade,
        SHARED_ORGANIC_FOLIAGE_UNIFORMS.uOrganicMicroFade,
      );
      assert.equal(
        shader.uniforms.uOrganicMacroFade,
        SHARED_ORGANIC_FOLIAGE_UNIFORMS.uOrganicMacroFade,
      );
      assert.ok(
        shader.fragmentShader.includes('totalEmissiveRadiance *= vColor.rgb * vColor.a;'),
        `petal material "${mat.name}" must preserve emissiveVColor radiance`,
      );
      assert.ok(
        shader.vertexShader.includes('batchingMatrix * orgWorldPos4'),
        `petal material "${mat.name}" must compute world position after batchingMatrix`,
      );
      assert.ok(
        shader.vertexShader.includes('clamp( uOrganicSway, 0.0, 1.0 )'),
        `petal material "${mat.name}" must clamp uOrganicSway for reduced motion`,
      );
      assert.ok(
        shader.fragmentShader.includes('if ( uOrganicDetailStrength > 0.001 )') &&
          shader.fragmentShader.includes('length( vViewPosition )') &&
          shader.fragmentShader.includes('uOrganicMacroFade') &&
          shader.fragmentShader.includes('uOrganicMicroFade'),
        `petal material "${mat.name}" must gate 3D noise by uOrganicDetailStrength and camera distance fades`,
      );
      const clearcoatIdx = shader.fragmentShader.indexOf(
        '#include <clearcoat_normal_fragment_begin>',
      );
      const microNormalIdx = shader.fragmentShader.indexOf('dFdx( orgMicroHeight )');
      assert.ok(
        microNormalIdx !== -1 && microNormalIdx < clearcoatIdx,
        `petal material "${mat.name}" must perturb normal with derivative micro-normals before #include <clearcoat_normal_fragment_begin>`,
      );
      assert.equal(
        (shader.fragmentShader.match(/outgoingLight \+=/g) ?? []).length,
        1,
        `petal material "${mat.name}" must perform exactly one Fresnel rim addition`,
      );
      assert.equal(
        shader.fragmentShader.includes('cocoRimRadiance'),
        false,
        `petal material "${mat.name}" must not include architecture cocoRimRadiance`,
      );
      assert.ok(
        shader.fragmentShader.includes('smoothstep( 0.1600, 0.9500, orgRimLuma )') &&
          shader.fragmentShader.includes('vec3( 0.4400 )'),
        `petal material "${mat.name}" must apply architecture-matched luma fade and maxRadiance clamp`,
      );

      // Simulate webglcontextrestored recompilation: uniform references must stay live.
      const recompiled = makeMockShader();
      mat.onBeforeCompile(recompiled, null);
      assert.equal(recompiled.uniforms.uOrganicTime, handle.uOrganicTime);
      assert.equal(recompiled.uniforms.uOrganicSway, handle.uOrganicSway);
      assert.equal(
        recompiled.uniforms.uOrganicDetailStrength,
        SHARED_ORGANIC_FOLIAGE_UNIFORMS.uOrganicDetailStrength,
      );
      assert.equal(
        recompiled.uniforms.uOrganicNormalStrength,
        SHARED_ORGANIC_FOLIAGE_UNIFORMS.uOrganicNormalStrength,
      );
    } else if (mode === 'foliage') {
      const key = mat.customProgramCacheKey();
      assert.ok(
        key.includes(ORGANIC_FOLIAGE_CACHE_KEY),
        `foliage material "${mat.name}" must include ${ORGANIC_FOLIAGE_CACHE_KEY}, got "${key}"`,
      );
      assert.equal(
        mat.userData?.fresnelRimApplied,
        undefined,
        `foliage material "${mat.name}" must not stack applyCityRim`,
      );
      foliageKeys.add(key);

      const shader = makeMockShader();
      mat.onBeforeCompile(shader, null);
      assert.ok(
        !shader.vertexShader.includes('orgWaveX'),
        `foliage material "${mat.name}" must not apply petal vertex sway`,
      );
      assert.equal(
        (shader.fragmentShader.match(/outgoingLight \+=/g) ?? []).length,
        1,
        `foliage material "${mat.name}" must perform exactly one Fresnel rim addition`,
      );
      assert.equal(
        shader.fragmentShader.includes('cocoRimRadiance'),
        false,
        `foliage material "${mat.name}" must not stack standalone cocoRimRadiance`,
      );
      assert.ok(
        shader.fragmentShader.includes('smoothstep( 0.1600, 0.9500, orgRimLuma )') &&
          shader.fragmentShader.includes('vec3( 0.4400 )'),
        `foliage material "${mat.name}" must apply luma fade and maxRadiance clamp`,
      );
      const clearcoatIdx = shader.fragmentShader.indexOf(
        '#include <clearcoat_normal_fragment_begin>',
      );
      const microNormalIdx = shader.fragmentShader.indexOf('dFdx( orgMicroHeight )');
      assert.ok(
        microNormalIdx !== -1 && microNormalIdx < clearcoatIdx,
        `foliage material "${mat.name}" must perturb normal with derivative micro-normals before #include <clearcoat_normal_fragment_begin>`,
      );

      if (mat.name === 'Coco | leaf') {
        checkedDedicatedLeaf++;
        assert.ok(key.includes(`${ORGANIC_FOLIAGE_CACHE_KEY}:leaf`));
        assert.equal(
          shader.vertexShader.includes('vOrganicFoliageMask'),
          false,
          'dedicated Coco | leaf must not emit vertex foliage mask',
        );
      } else {
        checkedSharedPlaster++;
        assert.ok(key.includes(`${ORGANIC_FOLIAGE_CACHE_KEY}:shared`));
        assert.ok(
          shader.vertexShader.includes('varying float vOrganicFoliageMask;') &&
            shader.vertexShader.includes('orgChroma') &&
            shader.vertexShader.includes('orgSat'),
          `shared plaster "${mat.name}" must compute vOrganicFoliageMask in vertex shader using chroma/hue separation`,
        );
        assert.ok(
          shader.fragmentShader.includes('varying float vOrganicFoliageMask;') &&
            shader.fragmentShader.includes(
              'float orgFoliageMask = clamp( vOrganicFoliageMask, 0.0, 1.0 );',
            ),
          `shared plaster "${mat.name}" must read vOrganicFoliageMask in fragment shader`,
        );
        assert.equal(
          shader.fragmentShader.includes('orgGreenOverRed'),
          false,
          `shared plaster "${mat.name}" must not run per-fragment RGB mask smoothsteps`,
        );
        assert.ok(
          shader.fragmentShader.includes(
            'if ( orgFoliageMask > 0.001 && uOrganicDetailStrength > 0.001 )',
          ) &&
            shader.fragmentShader.includes(
              'if ( orgFoliageMask > 0.001 && uOrganicNormalStrength * orgMicroFade > 0.001 )',
            ),
          `shared plaster "${mat.name}" must skip noise and micro-normal math when orgFoliageMask <= 0.001`,
        );
        assert.ok(
          shader.fragmentShader.includes('mix( orgArchRim, orgLeafRim, orgFoliageMask )'),
          `shared plaster "${mat.name}" must blend architecture and foliage rims inside a single opaque_fragment block`,
        );
        if (mat.userData?.pbrWorldSpaceShaderApplied) {
          assert.equal(
            (shader.vertexShader.match(/batchingMatrix \*/g) ?? []).length,
            1,
            `PBR shared plaster "${mat.name}" must reuse vCocoWorldPos without duplicating batchingMatrix transforms`,
          );
        }
      }
    } else {
      checkedUntouched++;
      assert.equal(
        mat.userData?.organicFoliageShaderApplied,
        undefined,
        `non-organic material "${mat.name}" must remain unpatched`,
      );
      if (mat.isMeshStandardMaterial && !mat.transparent) {
        assert.equal(
          mat.userData?.fresnelRimApplied,
          true,
          `non-organic opaque material "${mat.name}" must still receive applyCityRim`,
        );
      }
    }
  });

  assert.ok(checkedPetal >= 1, 'expected at least 1 petal material verified on ciudad.glb');
  assert.ok(
    checkedDedicatedLeaf + checkedSharedPlaster >= 1 && checkedSharedPlaster >= 1,
    'expected shared plaster Coco | VCol_PBR_Front_plaster_r84_m0 verified on ciudad.glb',
  );
  assert.ok(checkedUntouched >= 5, 'expected non-organic city materials to stay untouched');
  for (const key of petalKeys) {
    assert.ok(
      !foliageKeys.has(key),
      `petal cache key "${key}" must be distinct from foliage cache keys`,
    );
  }

  // Quality tiers, softwareRenderer gating, and live uniform updates without recompilation.
  assert.equal(isOrganicFoliageDetailEnabled('low'), false);
  assert.equal(isOrganicFoliageDetailEnabled('medium'), true);
  assert.equal(isOrganicFoliageDetailEnabled('high'), true);
  assert.equal(isOrganicFoliageDetailEnabled('high', { softwareRenderer: true }), false);

  syncOrganicFoliageQuality('low');
  assert.equal(handle.uOrganicDetailStrength.value, 0);
  assert.equal(handle.uOrganicNormalStrength.value, 0);
  assert.equal(handle.uOrganicMicroFade.value.x, ORGANIC_FOLIAGE_QUALITY.low.microFadeStart);
  assert.equal(handle.uOrganicMacroFade.value.y, ORGANIC_FOLIAGE_QUALITY.low.macroFadeEnd);

  syncOrganicFoliageQuality('medium');
  assert.equal(handle.uOrganicDetailStrength.value, ORGANIC_FOLIAGE_QUALITY.medium.detailStrength);
  assert.equal(handle.uOrganicNormalStrength.value, ORGANIC_FOLIAGE_QUALITY.medium.normalStrength);

  syncOrganicFoliageQuality('high', { softwareRenderer: true });
  assert.equal(handle.uOrganicDetailStrength.value, 0);
  assert.equal(handle.uOrganicNormalStrength.value, 0);

  syncOrganicFoliageQuality('high', { softwareRenderer: false });
  assert.equal(handle.uOrganicDetailStrength.value, ORGANIC_FOLIAGE_QUALITY.high.detailStrength);
  assert.equal(handle.uOrganicNormalStrength.value, ORGANIC_FOLIAGE_QUALITY.high.normalStrength);

  // Idempotency: calling applyOrganicFoliageShaders twice must not double-patch.
  const secondPass = applyOrganicFoliageShaders(city, handle);
  assert.equal(
    secondPass.patchedCount,
    0,
    'second pass must not double-patch already patched materials',
  );

  // Reduced-motion uniform control freezes sway without removing mottling/translucency.
  handle.uOrganicTime.value = 12.5;
  handle.uOrganicSway.value = 0;
  assert.equal(handle.uOrganicSway.value, 0);
  assert.equal(handle.uOrganicTime.value, 12.5);

  pbr.dispose();
});

test('applyOrganicFoliageShaders handles dedicated Coco | leaf, legacy VCol/Merged material names, vertex mask classification, prior rim stripping, and world.js quality wiring', () => {
  const root = new THREE.Group();
  const geo = new THREE.BoxGeometry(1, 1, 1);

  const petalVCol = new THREE.MeshStandardMaterial({
    name: 'Coco | VCol_Emissive_Double_r80_m100',
    vertexColors: true,
    emissive: 0xffffff,
    side: THREE.DoubleSide,
  });
  const petalMerged = new THREE.MeshStandardMaterial({
    name: 'Merged_Emissive_Double_r80',
    emissive: 0xffffff,
    side: THREE.DoubleSide,
  });
  const dedicatedLeaf = new THREE.MeshStandardMaterial({
    name: 'Coco | leaf',
    color: 0x1f6850,
    roughness: 0.58,
  });
  const foliageVCol = new THREE.MeshStandardMaterial({
    name: 'Coco | VCol_PBR_Front_r80_m100',
    vertexColors: true,
  });
  const foliageMerged = new THREE.MeshStandardMaterial({
    name: 'Merged_PBR_Front_r80',
  });
  const alebrijeAccent = new THREE.MeshStandardMaterial({
    name: 'Coco | VCol_Emissive_Double_r42_m0',
    vertexColors: true,
    emissive: 0xffffff,
    side: THREE.DoubleSide,
  });

  for (const mat of [
    petalVCol,
    petalMerged,
    dedicatedLeaf,
    foliageVCol,
    foliageMerged,
    alebrijeAccent,
  ]) {
    root.add(new THREE.Mesh(geo, mat));
  }

  // Even if applyFresnelRimToObject was called directly beforehand, organic shader must not stack rims.
  applyFresnelRimToObject(root, FRESNEL_RIM_PRESETS.architecture);
  const handle = applyOrganicFoliageShaders(root);
  assert.equal(handle.petalCount, 2);
  assert.equal(handle.foliageCount, 3);
  assert.equal(alebrijeAccent.userData?.organicFoliageShaderApplied, undefined);
  assert.notEqual(petalVCol.customProgramCacheKey(), foliageVCol.customProgramCacheKey());
  assert.notEqual(dedicatedLeaf.customProgramCacheKey(), foliageVCol.customProgramCacheKey());
  assert.ok(dedicatedLeaf.customProgramCacheKey().includes(`${ORGANIC_FOLIAGE_CACHE_KEY}:leaf`));
  assert.ok(foliageVCol.customProgramCacheKey().includes(`${ORGANIC_FOLIAGE_CACHE_KEY}:shared`));

  for (const mat of [petalVCol, dedicatedLeaf, foliageVCol]) {
    const shader = {
      uniforms: {},
      vertexShader: THREE.ShaderLib.standard.vertexShader,
      fragmentShader: THREE.ShaderLib.standard.fragmentShader,
    };
    mat.onBeforeCompile(shader, null);
    assert.equal(
      (shader.fragmentShader.match(/outgoingLight \+=/g) ?? []).length,
      1,
      `${mat.name} must have exactly one Fresnel rim addition even when applyFresnelRimToObject ran first`,
    );
    assert.equal(
      shader.fragmentShader.includes('cocoRimRadiance'),
      false,
      `${mat.name} must strip prior standalone architecture rim before injecting coordinated rim`,
    );
    if (mat === dedicatedLeaf) {
      assert.equal(
        shader.vertexShader.includes('vOrganicFoliageMask'),
        false,
        'dedicated Coco | leaf must not emit vertex foliage mask',
      );
      assert.ok(
        shader.fragmentShader.includes('smoothstep( 0.1600, 0.9500, orgRimLuma )') &&
          shader.fragmentShader.includes('vec3( 0.4400 )') &&
          shader.fragmentShader.includes('dFdx( orgMicroHeight )'),
        'dedicated Coco | leaf must apply luma-faded clamped green rim and derivative micro-normals',
      );
    }
  }

  // Verify vertex-stage chroma/hue mask formula accepts warm sunlit foliage (r >= 0.11) and rejects dark/desaturated plaster.
  const smoothstep = (e0, e1, x) => {
    const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
    return t * t * (3 - 2 * t);
  };
  const evalVertexFoliageMask = (r, g, b) => {
    const maxC = Math.max(r, g, b);
    const minC = Math.min(r, g, b);
    const chroma = maxC - minC;
    const sat = chroma / Math.max(maxC, 1e-4);
    const hueGOverR = smoothstep(0.04, 0.1, (g - r) / Math.max(chroma, 1e-4));
    const hueGOverB = smoothstep(0.15, 0.38, (g - b) / Math.max(chroma, 1e-4));
    const chromaGate = smoothstep(0.05, 0.11, chroma) * smoothstep(0.38, 0.62, sat);
    return hueGOverR * hueGOverB * chromaGate;
  };
  assert.ok(evalVertexFoliageMask(0.014, 0.138, 0.08) > 0.99, 'cypress leaf must pass mask');
  assert.ok(
    evalVertexFoliageMask(0.14, 0.34, 0.1) > 0.99,
    'warm sunlit foliage with r >= 0.11 must pass mask',
  );
  assert.equal(evalVertexFoliageMask(0.012, 0.016, 0.013), 0, 'dark plaster must be rejected');
  assert.equal(
    evalVertexFoliageMask(0.098, 0.133, 0.112),
    0,
    'desaturated green stucco must be rejected',
  );
  assert.equal(evalVertexFoliageMask(0.014, 0.254, 0.27), 0, 'teal plaster must be rejected');
  assert.equal(evalVertexFoliageMask(1.0, 0.515, 0.175), 0, 'warm stucco plaster must be rejected');

  // Guard against missing shader chunks without throwing.
  const emptyShader = {
    uniforms: {},
    vertexShader: 'void main() {}',
    fragmentShader: 'void main() {}',
  };
  assert.doesNotThrow(() => petalVCol.onBeforeCompile(emptyShader, null));
  assert.doesNotThrow(() => foliageVCol.onBeforeCompile(emptyShader, null));
  assert.equal(emptyShader.uniforms.uOrganicSway, handle.uOrganicSway);
  assert.equal(
    emptyShader.uniforms.uOrganicDetailStrength,
    SHARED_ORGANIC_FOLIAGE_UNIFORMS.uOrganicDetailStrength,
  );

  // Verify src/world.js wires applyOrganicFoliageShaders after optimizeInstancingAsync,
  // syncs organic foliage quality on init and in setGraphicsQuality, and drives uniforms in frame().
  const worldSrc = readFileSync(new URL('../src/world.js', import.meta.url), 'utf8');
  const optimizeIdx = worldSrc.indexOf('await optimizeInstancingAsync(city');
  const organicIdx = worldSrc.indexOf('applyOrganicFoliageShaders(city)', optimizeIdx);
  const compileIdx = worldSrc.indexOf('renderer.compile(scene, camera)', optimizeIdx);
  assert.ok(optimizeIdx !== -1 && organicIdx !== -1 && compileIdx !== -1);
  assert.ok(
    optimizeIdx < organicIdx && organicIdx < compileIdx,
    'applyOrganicFoliageShaders(city) must run after optimizeInstancingAsync and before renderer.compile',
  );
  assert.ok(
    worldSrc.includes('syncOrganicFoliageQuality(graphics.preset, { softwareRenderer });'),
    'src/world.js must initialize organic foliage quality from graphics.preset and softwareRenderer',
  );
  const setQualityIdx = worldSrc.indexOf('setGraphicsQuality(next = {})');
  const setQualitySyncIdx = worldSrc.indexOf(
    'syncOrganicFoliageQualityFn?.(graphics.preset, { softwareRenderer });',
    setQualityIdx,
  );
  assert.ok(
    setQualityIdx !== -1 && setQualitySyncIdx !== -1,
    'src/world.js setGraphicsQuality must sync organic foliage quality live',
  );
  assert.ok(
    worldSrc.includes('organicFoliageUniforms.uOrganicTime.value = ambientTime;') &&
      worldSrc.includes('organicFoliageUniforms.uOrganicSway.value = reducedMotionActive ? 0 : 1;'),
    'src/world.js frame() must drive uOrganicTime and uOrganicSway from ambientTime and reducedMotionActive',
  );

  geo.dispose();
  for (const mat of [
    petalVCol,
    petalMerged,
    dedicatedLeaf,
    foliageVCol,
    foliageMerged,
    alebrijeAccent,
  ]) {
    mat.dispose();
  }
});

test('optimizeInstancingAsync ingests THREE.InstancedMesh (single and multi-primitive) into spatial BatchedMesh buckets and detaches source InstancedMesh once', async () => {
  const root = new THREE.Group();
  const geoA = new THREE.BoxGeometry(2, 2, 2);
  const geoB = new THREE.BoxGeometry(1, 3, 1);
  const matA = new THREE.MeshStandardMaterial({ name: 'Coco | basalt', roughness: 0.85 });
  const matB = new THREE.MeshStandardMaterial({
    name: 'Coco | iron',
    roughness: 0.4,
    metalness: 0.85,
  });

  // Multi-primitive group of InstancedMesh children (as produced by GLTFLoader EXT_mesh_gpu_instancing)
  const instGroup = new THREE.Group();
  const imA = new THREE.InstancedMesh(geoA, matA, 5);
  const imB = new THREE.InstancedMesh(geoB, matB, 5);
  const m = new THREE.Matrix4();
  const expectedPositions = [];
  for (let i = 0; i < 5; i++) {
    const x = i * 10 - 20;
    const z = i * 5;
    expectedPositions.push([x, 1, z]);
    m.makeTranslation(x, 1, z);
    imA.setMatrixAt(i, m);
    imB.setMatrixAt(i, m);
  }
  instGroup.add(imA, imB);
  root.add(instGroup);

  await optimizeInstancingAsync(root);

  const batches = [];
  let remainingInstanced = 0;
  root.traverse((obj) => {
    if (obj.isBatchedMesh) batches.push(obj);
    if (obj.isInstancedMesh) remainingInstanced += 1;
  });

  assert.equal(
    remainingInstanced,
    0,
    'source InstancedMesh objects must be detached after batching',
  );
  assert.equal(
    batches.length,
    2,
    `expected 2 BatchedMesh buckets (one per material), got ${batches.length}`,
  );
  assert.equal(batches[0].instanceCount + batches[1].instanceCount, 10);

  const pos = new THREE.Vector3();
  const actualA = [];
  for (let i = 0; i < batches[0].instanceCount; i++) {
    batches[0].getMatrixAt(i, m);
    pos.setFromMatrixPosition(m);
    actualA.push([pos.x, pos.y, pos.z]);
  }
  assert.deepEqual(actualA, expectedPositions);

  for (const b of batches) b.dispose();
  matA.dispose();
  matB.dispose();
});

test('clearWizardingGatewayCorridor and clearGothicCastleCorridor filter and trim THREE.InstancedMesh instances idempotently', () => {
  const city = new THREE.Group();
  const railGeo = new THREE.BoxGeometry(0.2, 1.0, 4.0);
  const spireGeo = new THREE.BoxGeometry(2.0, 40.0, 2.0);
  const mat = new THREE.MeshStandardMaterial({ name: 'Coco | iron' });

  // West Mirador railing instances: 1 inside gateway [-223.20, -218.80], 1 outside
  const westRailIm = new THREE.InstancedMesh(railGeo, mat, 2);
  const m = new THREE.Matrix4();
  m.makeTranslation(-215.96, 8.1, -221.0); // blocks wizarding gateway
  westRailIm.setMatrixAt(0, m);
  m.makeTranslation(-215.96, 8.1, -200.0); // safe outside gateway
  westRailIm.setMatrixAt(1, m);
  city.add(westRailIm);

  // Northern CocoSpire instances: 1 inside castle corridor (z <= -505), 1 outside
  const spireIm = new THREE.InstancedMesh(spireGeo, mat, 2);
  m.makeTranslation(0, -20, -540); // blocks Gothic castle corridor
  spireIm.setMatrixAt(0, m);
  m.makeTranslation(150, -20, -540); // safe outside corridor
  spireIm.setMatrixAt(1, m);
  city.add(spireIm);

  const wiz1 = clearWizardingGatewayCorridor(city);
  assert.equal(wiz1.removedRails, 1, 'must remove 1 blocking Mirador west railing instance');
  assert.equal(westRailIm.count, 1, 'westRailIm.count must compact to 1');
  const wiz2 = clearWizardingGatewayCorridor(city);
  assert.equal(wiz2.removedRails, 0, 'second clearWizardingGatewayCorridor pass must be a no-op');

  const goth1 = clearGothicCastleCorridor(city);
  assert.equal(goth1.clearedSpires, 1, 'must remove 1 blocking northern CocoSpire instance');
  assert.equal(spireIm.count, 1, 'spireIm.count must compact to 1');
  const goth2 = clearGothicCastleCorridor(city);
  assert.equal(goth2.clearedSpires, 0, 'second clearGothicCastleCorridor pass must be a no-op');

  railGeo.dispose();
  spireGeo.dispose();
  mat.dispose();
});
