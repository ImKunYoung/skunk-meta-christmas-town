import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
import {
  applyBatchedEmissiveColorShader,
  buildStaticBatchedMesh,
  createInstanceCollector,
  createResourcePool,
  geometryAttributeSignature,
  geometryTriangleCount,
  parseHexColor,
  unionInstanceBoundingBox,
} from '../src/batched-mesh-utils.js';

test('parseHexColor parses numeric and hex string colors with fallback', () => {
  assert.equal(parseHexColor(0x12ab34, 0x000000), 0x12ab34);
  assert.equal(parseHexColor(0x12ab34 + 0.9, 0x000000), 0x12ab34);
  assert.equal(parseHexColor('#ff8800', 0x000000), 0xff8800);
  assert.equal(parseHexColor('  0x00CcFf  ', 0x000000), 0x00ccff);
  assert.equal(parseHexColor('#fff', 0xabcdef), 0xabcdef);
  assert.equal(parseHexColor(-1, 0xabcdef), 0xabcdef);
  assert.equal(parseHexColor(0x1000000, 0xabcdef), 0xabcdef);
  assert.equal(parseHexColor(null, 0xabcdef), 0xabcdef);
});

test('createResourcePool caches by key, reports size, and disposes pooled values', () => {
  let created = 0;
  let disposed = 0;
  const pool = createResourcePool((arg, key) => {
    created += 1;
    return {
      key,
      arg,
      dispose() {
        disposed += 1;
      },
    };
  });

  const a1 = pool.get('a', 1);
  const a2 = pool.get('a', 2);
  const b1 = pool.get('b', 3);
  assert.equal(a1, a2);
  assert.equal(a1.arg, 1);
  assert.equal(b1.key, 'b');
  assert.equal(pool.size(), 2);
  assert.equal(created, 2);

  pool.dispose();
  assert.equal(disposed, 2);
  assert.equal(pool.size(), 0);
});

test('geometryTriangleCount handles indexed, non-indexed, empty, and null geometries', () => {
  assert.equal(geometryTriangleCount(null), 0);
  assert.equal(geometryTriangleCount(undefined), 0);
  assert.equal(geometryTriangleCount(new THREE.BufferGeometry()), 0);

  const indexedBox = new THREE.BoxGeometry(1, 1, 1);
  assert.equal(geometryTriangleCount(indexedBox), 12);

  const nonIndexedBox = indexedBox.toNonIndexed();
  assert.equal(geometryTriangleCount(nonIndexedBox), 12);

  indexedBox.dispose();
  nonIndexedBox.dispose();
});

test('createInstanceCollector builds instance matrices with optional Euler order and color', () => {
  const boxGeo = new THREE.BoxGeometry(1, 1, 1);
  const mat = new THREE.MeshStandardMaterial();
  const collector = createInstanceCollector(boxGeo);

  collector.pushBox([1, 2, 3], [2, 3, 4], mat, {
    rotation: [0.2, 0.5, -0.3],
    order: 'YXZ',
    color: 0xff00aa,
  });
  collector.push(boxGeo, mat, [4, 5, 6]);

  assert.equal(collector.instances.length, 2);
  assert.equal(collector.instances[0].color, 0xff00aa);
  assert.equal('color' in collector.instances[1], false);

  const expectedObj = new THREE.Object3D();
  expectedObj.position.set(1, 2, 3);
  expectedObj.rotation.order = 'YXZ';
  expectedObj.rotation.set(0.2, 0.5, -0.3);
  expectedObj.scale.set(2, 3, 4);
  expectedObj.updateMatrix();
  assert.deepEqual(collector.instances[0].matrix.elements, expectedObj.matrix.elements);

  // Verify defaultOrder option applies when push does not pass explicit order
  const yxzCollector = createInstanceCollector(boxGeo, { defaultOrder: 'YXZ' });
  yxzCollector.pushBox([1, 2, 3], [2, 3, 4], mat, {
    rotation: [0.2, 0.5, -0.3],
  });
  assert.deepEqual(yxzCollector.instances[0].matrix.elements, expectedObj.matrix.elements);

  boxGeo.dispose();
  mat.dispose();
});

test('applyBatchedEmissiveColorShader sets cache key, patches fragment shader, and is idempotent', () => {
  const mat = new THREE.MeshStandardMaterial();
  applyBatchedEmissiveColorShader(mat, {
    cacheKey: 'custom-emissive-key',
    userDataFlag: 'customEmissiveApplied',
  });
  assert.equal(mat.customProgramCacheKey(), 'custom-emissive-key');
  assert.equal(mat.userData.customEmissiveApplied, true);

  const shader = { fragmentShader: '#include <emissivemap_fragment>\nvoid main() {}' };
  mat.onBeforeCompile(shader);
  assert.ok(shader.fragmentShader.includes('totalEmissiveRadiance *= vColor.rgb;'));

  // Second call with same flag is a no-op
  const prevCompile = mat.onBeforeCompile;
  applyBatchedEmissiveColorShader(mat, {
    cacheKey: 'other-key',
    userDataFlag: 'customEmissiveApplied',
  });
  assert.equal(mat.customProgramCacheKey(), 'custom-emissive-key');
  assert.equal(mat.onBeforeCompile, prevCompile);

  mat.dispose();
});

test('geometryAttributeSignature distinguishes indexed/non-indexed layouts and rejects empty geometries', () => {
  const emptyGeo = new THREE.BufferGeometry();
  assert.equal(geometryAttributeSignature(emptyGeo), null);

  const zeroPosGeo = new THREE.BufferGeometry();
  zeroPosGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(0), 3));
  assert.equal(geometryAttributeSignature(zeroPosGeo), null);

  const indexed = new THREE.BoxGeometry(1, 1, 1);
  const nonIndexed = indexed.toNonIndexed();
  const indexedSig = geometryAttributeSignature(indexed);
  const nonIndexedSig = geometryAttributeSignature(nonIndexed);

  assert.ok(indexedSig?.startsWith('idx|'));
  assert.ok(nonIndexedSig?.startsWith('nonidx|'));
  assert.notEqual(indexedSig, nonIndexedSig);
});

test('unionInstanceBoundingBox transforms geometry bounds into target box and ignores empty geometries', () => {
  const target = new THREE.Box3().makeEmpty();
  const scratch = new THREE.Box3();
  const emptyGeo = new THREE.BufferGeometry();

  unionInstanceBoundingBox(target, emptyGeo, new THREE.Matrix4(), scratch);
  assert.equal(target.isEmpty(), true);

  const boxGeo = new THREE.BoxGeometry(2, 2, 2);
  const matrix = new THREE.Matrix4().makeTranslation(10, 0, -5);
  unionInstanceBoundingBox(target, boxGeo, matrix, scratch);

  assert.deepEqual(target.min.toArray(), [9, -1, -6]);
  assert.deepEqual(target.max.toArray(), [11, 1, -4]);
});

test('buildStaticBatchedMesh configures static flags, precomputed bounds reuse, fallback recomputation, and empty batch disposal', () => {
  const boxA = new THREE.BoxGeometry(1, 1, 1);
  const boxB = new THREE.BoxGeometry(2, 2, 2);
  const incompatibleGeo = boxA.toNonIndexed();
  const mat = new THREE.MeshStandardMaterial({ transparent: false });
  const transparentMat = new THREE.MeshStandardMaterial({ transparent: true, opacity: 0.5 });

  // Empty count returns null immediately.
  assert.equal(
    buildStaticBatchedMesh({
      count: 0,
      material: mat,
      getGeometry: () => boxA,
      getMatrix: () => new THREE.Matrix4(),
    }),
    null,
  );

  // Reuses precomputedBounds when all geometries succeed.
  const precomputed = new THREE.Box3(new THREE.Vector3(-5, -5, -5), new THREE.Vector3(5, 5, 5));
  const visited = [];
  const reused = buildStaticBatchedMesh({
    count: 2,
    material: transparentMat,
    name: 'Test_Batch',
    matrixAutoUpdate: false,
    precomputedBounds: precomputed,
    assignBoundingBox: true,
    getGeometry: (i) => (i === 0 ? boxA : boxB),
    getMatrix: (i) => new THREE.Matrix4().makeTranslation(i * 2, 0, 0),
    getColor: (i) => new THREE.Color(i === 0 ? 0xff0000 : 0x00ff00),
    onInstance: (i, instanceId) => visited.push([i, instanceId]),
  });

  assert.ok(reused instanceof THREE.BatchedMesh);
  assert.equal(reused.name, 'Test_Batch');
  assert.equal(reused.matrixAutoUpdate, false);
  assert.equal(reused.frustumCulled, true);
  assert.equal(reused.perObjectFrustumCulled, false);
  assert.equal(reused.sortObjects, true);
  assert.equal(reused.instanceCount, 2);
  assert.deepEqual(visited, [
    [0, 0],
    [1, 1],
  ]);
  assert.ok(reused.boundingBox?.equals(precomputed));
  assert.notEqual(reused.boundingBox, precomputed);
  const expectedSphere = new THREE.Sphere();
  precomputed.getBoundingSphere(expectedSphere);
  assert.ok(Math.abs(reused.boundingSphere.radius - expectedSphere.radius) < 1e-5);
  reused.dispose();

  // Falls back to recomputed bounds when addGeometry skips an incompatible geometry.
  const oversizedPrecomputed = new THREE.Box3(
    new THREE.Vector3(-100, -100, -100),
    new THREE.Vector3(100, 100, 100),
  );
  const partialVisited = [];
  const partial = buildStaticBatchedMesh({
    count: 2,
    material: mat,
    precomputedBounds: oversizedPrecomputed,
    assignBoundingBox: true,
    getGeometry: (i) => (i === 0 ? boxA : incompatibleGeo),
    getMatrix: () => new THREE.Matrix4().makeTranslation(3, 0, 0),
    onInstance: (i) => partialVisited.push(i),
  });
  assert.ok(partial instanceof THREE.BatchedMesh);
  assert.equal(partial.sortObjects, false);
  assert.equal(partial.instanceCount, 1);
  assert.deepEqual(partialVisited, [0]);
  assert.deepEqual(partial.boundingBox.min.toArray(), [2.5, -0.5, -0.5]);
  assert.deepEqual(partial.boundingBox.max.toArray(), [3.5, 0.5, 0.5]);
  partial.dispose();

  // Uses zero-radius fallback sphere when added geometry has empty bounds.
  const emptyBoundsGeo = new THREE.BufferGeometry();
  emptyBoundsGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(3), 3));
  emptyBoundsGeo.boundingBox = new THREE.Box3().makeEmpty();
  const emptyBoundsBatch = buildStaticBatchedMesh({
    count: 1,
    material: mat,
    getGeometry: () => emptyBoundsGeo,
    getMatrix: () => new THREE.Matrix4(),
  });
  assert.ok(emptyBoundsBatch instanceof THREE.BatchedMesh);
  assert.equal(emptyBoundsBatch.boundingSphere.radius, 0);
  assert.deepEqual(emptyBoundsBatch.boundingSphere.center.toArray(), [0, 0, 0]);
  emptyBoundsBatch.dispose();

  // Disposes and returns null when every geometry fails addGeometry.
  const origAddGeometry = THREE.BatchedMesh.prototype.addGeometry;
  const origDispose = THREE.BatchedMesh.prototype.dispose;
  let disposedCount = 0;
  THREE.BatchedMesh.prototype.addGeometry = () => {
    throw new Error('simulated incompatible geometry');
  };
  THREE.BatchedMesh.prototype.dispose = function patchedDispose() {
    disposedCount += 1;
    return origDispose.call(this);
  };
  try {
    const failed = buildStaticBatchedMesh({
      count: 1,
      material: mat,
      getGeometry: () => boxA,
      getMatrix: () => new THREE.Matrix4(),
    });
    assert.equal(failed, null);
    assert.equal(disposedCount, 1);
  } finally {
    THREE.BatchedMesh.prototype.addGeometry = origAddGeometry;
    THREE.BatchedMesh.prototype.dispose = origDispose;
  }
});
