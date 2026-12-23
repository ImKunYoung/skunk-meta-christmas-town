import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import { test } from 'node:test';
import draco3d from 'draco3dgltf';
import * as THREE from 'three';
import {
  buildGlb,
  inspectGlb,
  isFlatShadedPrimitive,
  optimizeCityGlbBuffer,
  parseGlb,
  weldPositions,
} from '../scripts/optimize-city-glb.js';
import { freezeStaticMatrices, optimizeInstancing, optimizeInstancingAsync } from '../src/world.js';

const rootDir = new URL('../', import.meta.url);

/**
 * Reconstructs the static scene graph of public/assets/ciudad.glb directly from
 * its GLB JSON chunk (preserving exact node hierarchy, transforms, unique
 * primitives, vertex/index counts, and unique materials).
 */
function reconstructCiudadScene() {
  const buf = readFileSync(new URL('public/assets/ciudad.glb', rootDir));
  const jsonLen = buf.readUInt32LE(12);
  const gltf = JSON.parse(buf.subarray(20, 20 + jsonLen).toString('utf8'));

  const materials = (gltf.materials ?? []).map(
    (matDef, i) =>
      new THREE.MeshStandardMaterial({
        name: matDef.name || `mat_${i}`,
        side: matDef.doubleSided ? THREE.DoubleSide : THREE.FrontSide,
        transparent: matDef.alphaMode === 'BLEND',
      }),
  );

  const meshPrimitives = (gltf.meshes ?? []).map((meshDef) =>
    (meshDef.primitives ?? []).map((prim) => {
      const posAcc = gltf.accessors[prim.attributes.POSITION];
      const normAcc = gltf.accessors[prim.attributes.NORMAL];
      const idxAcc = gltf.accessors[prim.indices];

      const geo = new THREE.BufferGeometry();
      const posArr = new Float32Array(posAcc.count * 3);
      const min = posAcc.min ?? [0, 0, 0];
      const max = posAcc.max ?? [1, 1, 1];
      if (posAcc.count > 0) {
        posArr[0] = min[0];
        posArr[1] = min[1];
        posArr[2] = min[2];
        if (posAcc.count > 1) {
          posArr[3] = max[0];
          posArr[4] = max[1];
          posArr[5] = max[2];
        }
      }
      geo.setAttribute('position', new THREE.BufferAttribute(posArr, 3));

      if (normAcc) {
        const normArr = new Float32Array(normAcc.count * 3);
        for (let i = 0; i < normAcc.count; i++) normArr[i * 3 + 1] = 1;
        geo.setAttribute('normal', new THREE.BufferAttribute(normArr, 3));
      }

      if (idxAcc) {
        const IndexCtor = posAcc.count > 65535 ? Uint32Array : Uint16Array;
        const idxArr = new IndexCtor(idxAcc.count);
        for (let i = 0; i < idxAcc.count; i++) idxArr[i] = i % Math.max(1, posAcc.count);
        geo.setIndex(new THREE.BufferAttribute(idxArr, 1));
      }

      const material = materials[prim.material] ?? materials[0];
      return { geometry: geo, material };
    }),
  );

  function buildNode(nodeIndex) {
    const def = gltf.nodes[nodeIndex];
    let obj;
    if (def.mesh !== undefined) {
      const prims = meshPrimitives[def.mesh];
      if (prims.length === 1) {
        obj = new THREE.Mesh(prims[0].geometry, prims[0].material);
      } else {
        obj = new THREE.Group();
        for (const prim of prims) {
          obj.add(new THREE.Mesh(prim.geometry, prim.material));
        }
      }
    } else {
      obj = new THREE.Object3D();
    }
    if (def.name) obj.name = def.name;
    if (def.matrix) {
      obj.applyMatrix4(new THREE.Matrix4().fromArray(def.matrix));
    } else {
      if (def.translation) obj.position.fromArray(def.translation);
      if (def.rotation) obj.quaternion.fromArray(def.rotation);
      if (def.scale) obj.scale.fromArray(def.scale);
    }
    for (const childIdx of def.children ?? []) {
      obj.add(buildNode(childIdx));
    }
    return obj;
  }

  const city = new THREE.Group();
  city.name = 'Scene';
  const sceneDef = gltf.scenes[gltf.scene ?? 0];
  for (const nodeIdx of sceneDef.nodes ?? []) {
    city.add(buildNode(nodeIdx));
  }
  return { city, gltf };
}

test('optimizeInstancing + freezeStaticMatrices batch ciudad.glb into 78 BatchedMesh draw calls, prune scene graph to 79 nodes, and freeze matrices under 0.05 ms/frame', () => {
  const { city, gltf } = reconstructCiudadScene();

  let initialNodes = 0;
  let initialMeshes = 0;
  city.traverse((obj) => {
    initialNodes++;
    if (obj.isMesh) initialMeshes++;
  });
  assert.equal(initialMeshes, 16_735, 'expected 16,735 static mesh instances in ciudad.glb');
  assert.ok(
    initialNodes > 17_000,
    `expected >17,000 static nodes before batching, got ${initialNodes}`,
  );

  optimizeInstancing(city);
  freezeStaticMatrices(city);

  let totalNodes = 0;
  let drawCallObjects = 0;
  let hiddenMeshes = 0;
  let totalInstances = 0;
  let totalPooledVertices = 0;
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
      totalPooledVertices += obj.geometry.getAttribute('position').count;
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

  assert.equal(
    batchedMeshes.length,
    gltf.materials.length + 5,
    'expected 78 BatchedMesh batches (73 materials + 5 flat/smooth splits)',
  );
  assert.ok(
    drawCallObjects <= 78,
    `expected at most 78 static draw-call objects, got ${drawCallObjects}`,
  );
  assert.equal(drawCallObjects, 78);
  assert.equal(
    totalNodes,
    79,
    `expected 79 static nodes (1 root + 78 BatchedMesh), got ${totalNodes}`,
  );
  assert.equal(hiddenMeshes, 0, 'expected zero hidden replaced meshes');
  assert.equal(totalInstances, 16_735, 'expected all 16,735 instances preserved');
  assert.equal(totalPooledVertices, 744_019, 'expected 744,019 pooled unique vertices');

  // Benchmark city.updateMatrixWorld() across 500 frames (after warm-up).
  for (let i = 0; i < 20; i++) city.updateMatrixWorld();
  const frames = 500;
  const t0 = performance.now();
  for (let i = 0; i < frames; i++) {
    city.updateMatrixWorld();
  }
  const msPerFrame = (performance.now() - t0) / frames;
  assert.ok(
    msPerFrame < 0.05,
    `expected city.updateMatrixWorld() < 0.05 ms/frame, got ${msPerFrame.toFixed(4)} ms/frame`,
  );
});

test('optimizeInstancing handles transparent materials, mixed attribute layouts, fallback meshes, and non-identity root transforms', () => {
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

  optimizeInstancing(root);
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

test('batched ciudad.glb skips per-frame CPU culling and _indirectTexture uploads across consecutive frames', () => {
  const { city } = reconstructCiudadScene();
  optimizeInstancing(city);
  freezeStaticMatrices(city);

  const batches = [];
  city.traverse((obj) => {
    if (obj.isBatchedMesh) batches.push(obj);
  });
  assert.equal(batches.length, 78, 'expected 78 static city BatchedMesh batches');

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

  // Warm-up frames (stationary + moving camera).
  for (let f = 0; f < 20; f++) {
    camera.position.x = 16 + Math.sin(f * 0.1) * 4;
    camera.updateMatrixWorld(true);
    for (const batch of batches) {
      batch.onBeforeRender(mockRenderer, scene, camera, batch.geometry, batch.material);
    }
  }

  // Benchmark 200 consecutive frames and verify zero _indirectTexture uploads.
  const frames = 200;
  const t0 = performance.now();
  for (let f = 0; f < frames; f++) {
    for (const batch of batches) {
      batch.onBeforeRender(mockRenderer, scene, camera, batch.geometry, batch.material);
    }
  }
  const msPerFrame = (performance.now() - t0) / frames;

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
  assert.ok(
    msPerFrame < 0.05,
    `expected BatchedMesh onBeforeRender < 0.05 ms/frame, got ${msPerFrame.toFixed(4)} ms/frame`,
  );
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

test('cached-sphere batching never calls BatchedMesh.computeBoundingSphere, reuses precomputed spheres, and bounds every instance', async () => {
  const originalBatchCompute = THREE.BatchedMesh.prototype.computeBoundingSphere;
  let batchComputeCalls = 0;
  THREE.BatchedMesh.prototype.computeBoundingSphere = function patchedComputeBoundingSphere() {
    batchComputeCalls++;
    return originalBatchCompute.call(this);
  };

  try {
    const runScenario = async (mode) => {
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

      // Geometry with null boundingSphere: must compute at most once across multiple instances.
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

      if (mode === 'sync') {
        optimizeInstancing(root);
      } else {
        await optimizeInstancingAsync(root, { frameBudgetMs: 0 });
      }

      assert.equal(
        cachedComputeCalls,
        0,
        `${mode}: precomputed geometry.boundingSphere must be reused`,
      );
      assert.equal(
        nullSphereComputeCalls,
        1,
        `${mode}: null geometry.boundingSphere must be computed once per unique geometry`,
      );

      const batches = [];
      root.traverse((obj) => {
        if (obj.isBatchedMesh) batches.push(obj);
      });
      assert.equal(batches.length, 1, `${mode}: expected 1 BatchedMesh`);
      const batch = batches[0];
      assert.ok(batch.boundingSphere !== null, `${mode}: expected non-null batch.boundingSphere`);
      assert.ok(
        Number.isFinite(batch.boundingSphere.radius) && batch.boundingSphere.radius > 0,
        `${mode}: expected positive finite batch.boundingSphere.radius`,
      );

      for (const pt of sampleVertices) {
        const dist = batch.boundingSphere.center.distanceTo(pt);
        assert.ok(
          dist <= batch.boundingSphere.radius + 1e-4,
          `${mode}: vertex ${pt.toArray()} outside batch.boundingSphere (dist=${dist}, radius=${batch.boundingSphere.radius})`,
        );
      }
    };

    await runScenario('sync');
    await runScenario('async');
    assert.equal(
      batchComputeCalls,
      0,
      `expected BatchedMesh.prototype.computeBoundingSphere to never be called, got ${batchComputeCalls}`,
    );
  } finally {
    THREE.BatchedMesh.prototype.computeBoundingSphere = originalBatchCompute;
  }
});

test('optimizeInstancingAsync yields across multiple slices, reports progress, and matches sync output on ciudad.glb', async () => {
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
  assert.equal(lastProgress.completed, 78);
  assert.equal(lastProgress.total, 78);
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

  assert.equal(batchedMeshes.length, gltf.materials.length + 5);
  assert.equal(drawCallObjects, 78);
  assert.equal(totalNodes, 79);
  assert.equal(totalInstances, 16_735);
  assert.equal(totalPooledVertices, 744_019);
});

test('public/assets/ciudad.glb has zero duplicate Draco buffers, consolidated single-use meshes, and preserved instancing', () => {
  const buf = readFileSync(new URL('public/assets/ciudad.glb', rootDir));
  const stats = inspectGlb(buf);

  assert.equal(
    stats.duplicateBufferViews,
    0,
    `expected 0 duplicate Draco bufferViews in ciudad.glb, got ${stats.duplicateBufferViews}`,
  );
  assert.ok(
    stats.totalPrimitives <= 962,
    `expected consolidated primitive count <= 962 (down from 1,280), got ${stats.totalPrimitives}`,
  );
  assert.equal(
    stats.totalDracoPrimitives,
    stats.totalPrimitives,
    'expected all primitives in ciudad.glb to use KHR_draco_mesh_compression',
  );
  assert.ok(
    stats.rawBytes < 1_900_000,
    `expected raw GLB size under 1,900,000 B, got ${stats.rawBytes} B`,
  );
  assert.ok(
    stats.jsonBytes < 813_152,
    `expected JSON chunk smaller than 813,152 B baseline, got ${stats.jsonBytes} B`,
  );
  assert.ok(
    stats.brotliBytes < 1_200_000,
    `expected Brotli q9 size under 1,200,000 B, got ${stats.brotliBytes} B`,
  );
  assert.ok(
    stats.uniqueVertices <= 750_000,
    `expected welded unique vertex count <= 750,000, got ${stats.uniqueVertices}`,
  );
  assert.equal(
    stats.uniquePrimitivesWithNormals,
    5,
    `expected only the 5 smooth primitives to retain NORMAL, got ${stats.uniquePrimitivesWithNormals}`,
  );
  assert.equal(stats.materials, 73, 'expected all 73 materials preserved');
  assert.equal(stats.instancedMeshes, 47, 'expected all 47 instanced meshes preserved');
  assert.equal(stats.singleUseMeshes, 1, 'expected single-use meshes consolidated into 1 mesh');
  assert.equal(stats.nodes, 1_014, 'expected 1,013 instanced nodes + 1 consolidated static node');
});

test('public/assets/ciudad.glb strips NORMAL from all flat-shaded primitives and preserves NORMAL on the 5 smooth primitives', async () => {
  const buf = readFileSync(new URL('public/assets/ciudad.glb', rootDir));
  const { gltf, bin } = parseGlb(buf);
  const decModule = await draco3d.createDecoderModule({});

  const seenBufferViews = new Set();
  const smoothMaterials = [];
  const flatWithNormals = [];

  for (const mesh of gltf.meshes ?? []) {
    for (const prim of mesh.primitives ?? []) {
      const ext = prim.extensions?.KHR_draco_mesh_compression;
      if (!ext || seenBufferViews.has(ext.bufferView)) continue;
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

          const matName = gltf.materials[prim.material]?.name ?? `mat_${prim.material}`;
          if (isFlatShadedPrimitive(positions, normals, indices)) {
            flatWithNormals.push(`${mesh.name}:${matName}`);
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

  assert.deepEqual(
    flatWithNormals,
    [],
    `expected zero flat-shaded primitives to retain redundant NORMAL attributes, found: ${flatWithNormals.join(', ')}`,
  );
  assert.deepEqual(
    smoothMaterials.sort(),
    ['Coco | aqua', 'Coco | candle', 'Coco | cream', 'Coco | fuchsia', 'Coco | neon-gold'],
    'expected exactly the 5 smooth primitives to retain NORMAL attributes',
  );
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
