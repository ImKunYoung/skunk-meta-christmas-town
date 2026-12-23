import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import { test } from 'node:test';
import * as THREE from 'three';
import { inspectGlb } from '../scripts/optimize-city-glb.js';
import { freezeStaticMatrices, optimizeInstancing } from '../src/world.js';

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

test('optimizeInstancing + freezeStaticMatrices batch ciudad.glb into 73 BatchedMesh draw calls, prune scene graph to 74 nodes, and freeze matrices under 0.05 ms/frame', () => {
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
    gltf.materials.length,
    'expected one BatchedMesh per unique material',
  );
  assert.ok(
    drawCallObjects <= 73,
    `expected at most 73 static draw-call objects, got ${drawCallObjects}`,
  );
  assert.equal(drawCallObjects, 73);
  assert.equal(
    totalNodes,
    74,
    `expected 74 static nodes (1 root + 73 BatchedMesh), got ${totalNodes}`,
  );
  assert.equal(hiddenMeshes, 0, 'expected zero hidden replaced meshes');
  assert.equal(totalInstances, 16_735, 'expected all 16,735 instances preserved');
  assert.equal(totalPooledVertices, 1_773_466, 'expected 1,773,466 pooled unique vertices');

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
  assert.equal(batches.length, 73, 'expected 73 static city BatchedMesh batches');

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

test('src/world.js load() invokes optimizeInstancing(city) followed by freezeStaticMatrices(city)', () => {
  const worldSource = readFileSync(new URL('src/world.js', rootDir), 'utf8');
  const loadMatch = worldSource.match(/async load\([\s\S]*?finally\s*\{/);
  assert.ok(loadMatch, 'expected async load() in src/world.js');
  const body = loadMatch[0];
  const optIdx = body.indexOf('optimizeInstancing(city)');
  const freezeIdx = body.indexOf('freezeStaticMatrices(city)');
  const addIdx = body.indexOf('scene.add(city)');
  assert.ok(optIdx !== -1, 'expected load() to call optimizeInstancing(city)');
  assert.ok(freezeIdx !== -1, 'expected load() to call freezeStaticMatrices(city)');
  assert.ok(
    optIdx < freezeIdx && freezeIdx < addIdx,
    'expected load() to call optimizeInstancing(city), then freezeStaticMatrices(city), then scene.add(city)',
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
    stats.jsonBytes < 813_152,
    `expected JSON chunk smaller than 813,152 B baseline, got ${stats.jsonBytes} B`,
  );
  assert.ok(
    stats.brotliBytes < 3_848_708,
    `expected Brotli size smaller than 3,848,708 B baseline, got ${stats.brotliBytes} B`,
  );
  assert.equal(stats.materials, 73, 'expected all 73 materials preserved');
  assert.equal(stats.instancedMeshes, 47, 'expected all 47 instanced meshes preserved');
  assert.equal(stats.singleUseMeshes, 1, 'expected single-use meshes consolidated into 1 mesh');
  assert.equal(stats.nodes, 1_014, 'expected 1,013 instanced nodes + 1 consolidated static node');
});
