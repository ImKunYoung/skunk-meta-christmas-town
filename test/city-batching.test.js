import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import { test } from 'node:test';
import draco3d from 'draco3dgltf';
import * as THREE from 'three';
import {
  buildGlb,
  inspectGlb,
  optimizeCityGlbBuffer,
  parseGlb,
} from '../scripts/optimize-city-glb.js';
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

test('optimizeInstancing + freezeStaticMatrices spatially batch ciudad.glb into bounded BatchedMesh draw calls, prune scene graph, and freeze matrices under 0.05 ms/frame', () => {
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

  optimizeInstancing(city);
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

test('spatially chunked ciudad.glb cuts submitted triangles by at least 60% in interior/edge viewpoints with bounded panoramic draw calls', () => {
  const { city } = reconstructCiudadScene();
  optimizeInstancing(city);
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
      reduction >= 0.6,
      `expected >= 60% triangle reduction in ${vp.name}, got ${(reduction * 100).toFixed(1)}% (${visibleTriangles.toLocaleString()} / ${baselineTriangles.toLocaleString()} tris)`,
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
  const triNorm = new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]);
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

test('optimizeCityGlbBuffer passes through single-use identity-matrix primitives without re-encoding', async () => {
  const encModule = await draco3d.createEncoderModule({});
  const triPos = new Float32Array([0, 0, 0, 2, 0, 0, 0, 3, 0]);
  const triNorm = new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]);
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

test('optimizeCityGlbBuffer merges transformed single-use primitives with and without NORMAL attributes', async () => {
  const encModule = await draco3d.createEncoderModule({});
  const triPos = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]);
  const triNorm = new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]);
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
