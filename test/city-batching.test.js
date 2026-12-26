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
import { GRAPHICS_PRESETS } from '../src/graphics.js';
import { freezeStaticMatrices, optimizeInstancingAsync } from '../src/world.js';

const rootDir = new URL('../', import.meta.url);

/**
 * Measures per-frame wall-clock time across multiple independent samples and
 * returns the median so a single OS scheduler preemption or V8 GC pause during
 * parallel `node --test` execution does not flake micro-benchmark assertions,
 * while genuine regressions still fail consistently across every sample.
 */
function measureMedianMsPerFrame(runFrame, frames, samples = 5) {
  const results = [];
  for (let s = 0; s < samples; s++) {
    const t0 = performance.now();
    for (let f = 0; f < frames; f++) {
      runFrame();
    }
    results.push((performance.now() - t0) / frames);
  }
  results.sort((a, b) => a - b);
  return results[Math.floor(results.length / 2)];
}

/**
 * Reconstructs the static scene graph of public/assets/ciudad.glb directly from
 * its GLB JSON chunk (preserving exact node hierarchy, transforms, unique
 * primitives, vertex/index counts, and unique materials).
 */
function reconstructCiudadScene() {
  const buf = readFileSync(new URL('public/assets/ciudad.glb', rootDir));
  const jsonLen = buf.readUInt32LE(12);
  const gltf = JSON.parse(buf.subarray(20, 20 + jsonLen).toString('utf8'));

  const materials = (gltf.materials ?? []).map((matDef, i) => {
    const pbr = matDef.pbrMetallicRoughness ?? {};
    const baseColor = pbr.baseColorFactor ?? [1, 1, 1, 1];
    const emissiveFactor = matDef.emissiveFactor;
    const emissiveStrength = matDef.extensions?.KHR_materials_emissive_strength?.emissiveStrength;
    const mat = new THREE.MeshStandardMaterial({
      name: matDef.name || `mat_${i}`,
      color: new THREE.Color().setRGB(baseColor[0], baseColor[1], baseColor[2]),
      roughness: pbr.roughnessFactor ?? 1,
      metalness: pbr.metallicFactor ?? 1,
      side: matDef.doubleSided ? THREE.DoubleSide : THREE.FrontSide,
      transparent: matDef.alphaMode === 'BLEND',
      alphaTest: matDef.alphaMode === 'MASK' ? (matDef.alphaCutoff ?? 0.5) : 0,
    });
    if (emissiveFactor) {
      mat.emissive.setRGB(emissiveFactor[0], emissiveFactor[1], emissiveFactor[2]);
      if (emissiveStrength !== undefined) {
        mat.emissiveIntensity = emissiveStrength;
      }
    }
    return mat;
  });

  const meshPrimitives = (gltf.meshes ?? []).map((meshDef) =>
    (meshDef.primitives ?? []).map((prim) => {
      const posAcc = gltf.accessors[prim.attributes.POSITION];
      const normAcc = gltf.accessors[prim.attributes.NORMAL];
      const idxAcc = gltf.accessors[prim.indices];

      const geo = new THREE.BufferGeometry();
      const posArr = new Float32Array(posAcc.count * 3);
      const min = posAcc.min ?? [0, 0, 0];
      const max = posAcc.max ?? [1, 1, 1];
      for (let i = 0; i < posAcc.count; i++) {
        const src = i === 1 ? max : min;
        posArr[i * 3] = src[0];
        posArr[i * 3 + 1] = src[1];
        posArr[i * 3 + 2] = src[2];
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

test('optimizeInstancingAsync + freezeStaticMatrices spatially batch ciudad.glb into bounded BatchedMesh draw calls, prune scene graph, and freeze matrices under 0.05 ms/frame', async () => {
  const { city, gltf } = reconstructCiudadScene();

  let initialNodes = 0;
  let initialMeshes = 0;
  city.traverse((obj) => {
    initialNodes++;
    if (obj.isMesh) initialMeshes++;
  });
  assert.ok(
    initialMeshes >= 16_735,
    `expected at least 16,735 static mesh instances in ciudad.glb, got ${initialMeshes}`,
  );
  assert.ok(
    initialNodes > 17_000,
    `expected >17,000 static nodes before batching, got ${initialNodes}`,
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

  // Benchmark city.updateMatrixWorld() across 500 frames (after warm-up).
  for (let i = 0; i < 20; i++) city.updateMatrixWorld();
  const msPerFrame = measureMedianMsPerFrame(() => {
    city.updateMatrixWorld();
  }, 500);
  assert.ok(
    msPerFrame < 0.05,
    `expected city.updateMatrixWorld() < 0.05 ms/frame, got ${msPerFrame.toFixed(4)} ms/frame`,
  );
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

  // Warm-up frames (stationary + moving camera) so V8 completes JIT tier-up before timing.
  for (let f = 0; f < 60; f++) {
    camera.position.x = 16 + Math.sin(f * 0.1) * 4;
    camera.updateMatrixWorld(true);
    for (const batch of batches) {
      batch.onBeforeRender(mockRenderer, scene, camera, batch.geometry, batch.material);
    }
  }

  // Benchmark 200 consecutive frames (median of 5 samples) and verify zero _indirectTexture uploads.
  const msPerFrame = measureMedianMsPerFrame(() => {
    for (const batch of batches) {
      batch.onBeforeRender(mockRenderer, scene, camera, batch.geometry, batch.material);
    }
  }, 200);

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
    msPerFrame < 0.08,
    `expected BatchedMesh onBeforeRender < 0.08 ms/frame across spatially chunked batches, got ${msPerFrame.toFixed(4)} ms/frame`,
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
  assert.equal(totalInstances, 17_118);
  assert.ok(
    totalPooledVertices > 0 && totalPooledVertices <= 1_300_000,
    `expected bounded pooled vertex count <= 1,300,000, got ${totalPooledVertices}`,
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
  city.traverse((obj) => {
    if (obj.isBatchedMesh) {
      batches.push({
        name: obj.name,
        instanceCount: obj.instanceCount,
        center: obj.boundingSphere.center.toArray(),
        radius: obj.boundingSphere.radius,
      });
    }
  });

  assert.equal(
    applyMatrix4Calls,
    17_118,
    `expected 17,118 Box3.applyMatrix4 calls, got ${applyMatrix4Calls}`,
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
  // Spatial chunking splits wide City_Static_Consolidated primitives into 140m XZ cells
  // (893 instanced + ~452 spatially chunked consolidated primitives, ceiling <= 1,350).
  assert.ok(
    stats.totalPrimitives <= 1_350,
    `expected spatially chunked primitive count <= 1,350, got ${stats.totalPrimitives}`,
  );
  assert.equal(
    stats.totalDracoPrimitives,
    stats.totalPrimitives,
    'expected all primitives in ciudad.glb to use KHR_draco_mesh_compression',
  );
  assert.ok(
    stats.rawBytes < 2_400_000,
    `expected raw GLB size under 2,400,000 B, got ${stats.rawBytes} B`,
  );
  assert.ok(
    stats.jsonBytes < 813_152,
    `expected JSON chunk smaller than 813,152 B baseline, got ${stats.jsonBytes} B`,
  );
  assert.ok(
    stats.brotliBytes < 1_550_000,
    `expected Brotli q9 size under 1,550,000 B, got ${stats.brotliBytes} B`,
  );
  assert.ok(
    stats.uniqueVertices <= 750_000,
    `expected welded unique vertex count <= 750,000, got ${stats.uniqueVertices}`,
  );
  assert.ok(
    stats.uniquePrimitivesWithNormals >= 5 && stats.uniquePrimitivesWithNormals <= 100,
    `expected spatially chunked smooth primitives to retain NORMAL (5..100), got ${stats.uniquePrimitivesWithNormals}`,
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

  const smoothNames = [
    'Coco | aqua',
    'Coco | candle',
    'Coco | cream',
    'Coco | fuchsia',
    'Coco | neon-gold',
  ];
  const flatMaterialWithNormals = flatWithNormals.filter(
    (entry) => !smoothNames.includes(entry.slice(entry.indexOf(':') + 1)),
  );
  assert.deepEqual(
    flatMaterialWithNormals,
    [],
    `expected zero flat-material primitives to retain redundant NORMAL attributes, found: ${flatMaterialWithNormals.join(', ')}`,
  );
  assert.deepEqual(
    [...new Set(smoothMaterials)].sort(),
    smoothNames,
    'expected exactly the 5 smooth materials to retain NORMAL attributes across spatial chunks',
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
  const originalByMesh = [];
  city.traverse((obj) => {
    if (obj.isMesh) {
      originalByMesh.push({
        name: obj.material.name,
        isOpenSheet: openSheetAllowlist.has(obj.material.name),
      });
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
  const expectedOpenSheetInstances = originalByMesh.filter((m) => m.isOpenSheet).length;
  const expectedClosedSolidInstances = originalByMesh.length - expectedOpenSheetInstances;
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
    isolated.batches.length < 250,
    `expected total BatchedMesh count < 250, got ${isolated.batches.length}`,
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

  // Shorter camera.far on low preset culls additional distant batches from cross-city viewpoints.
  function measureViewpoint({ batches, trisByBatch }, pos, look, far) {
    const cam = new THREE.PerspectiveCamera(65, 16 / 9, 0.085, far);
    cam.position.set(...pos);
    cam.lookAt(...look);
    cam.updateMatrixWorld(true);
    projScreenMatrix.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
    frustum.setFromProjectionMatrix(projScreenMatrix);
    let vis = 0;
    for (const batch of batches) {
      if (frustum.intersectsObject(batch)) vis += trisByBatch.get(batch);
    }
    return vis;
  }

  const highEastAlley = measureViewpoint(
    isolated,
    [350, 10, -250],
    [-350, 10, -250],
    GRAPHICS_PRESETS.high.drawDistance,
  );
  const lowEastAlley = measureViewpoint(
    isolated,
    [350, 10, -250],
    [-350, 10, -250],
    GRAPHICS_PRESETS.low.drawDistance,
  );
  assert.ok(
    lowEastAlley < highEastAlley,
    `expected low preset (far=${GRAPHICS_PRESETS.low.drawDistance}) to cull distant triangles vs high (far=${GRAPHICS_PRESETS.high.drawDistance}): low=${lowEastAlley}, high=${highEastAlley}`,
  );
});
