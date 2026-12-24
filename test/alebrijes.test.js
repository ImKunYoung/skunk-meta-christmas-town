import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
import { createSoaringAlebrijes } from '../src/world.js';

function collectBatches(scene) {
  const instancedMeshes = [];
  let uninstancedMeshes = 0;
  let groups = 0;

  scene.traverse((obj) => {
    if (obj === scene) return;
    if (obj.isInstancedMesh) {
      instancedMeshes.push(obj);
    } else if (obj.isMesh) {
      uninstancedMeshes += 1;
    } else if (obj.isGroup) {
      groups += 1;
    }
  });

  return { instancedMeshes, uninstancedMeshes, groups };
}

test('createSoaringAlebrijes builds 3 InstancedMesh batches, 2 shared materials, and 3 geometries', () => {
  const scene = new THREE.Scene();
  createSoaringAlebrijes(scene);

  const { instancedMeshes, uninstancedMeshes, groups } = collectBatches(scene);
  assert.equal(instancedMeshes.length, 3, 'expected exactly 3 InstancedMesh batches');
  assert.equal(uninstancedMeshes, 0, 'expected 0 uninstanced THREE.Mesh objects');
  assert.equal(groups, 0, 'expected 0 THREE.Group objects');

  const counts = instancedMeshes.map((m) => m.count).sort((a, b) => a - b);
  assert.deepEqual(counts, [8, 8, 16], 'expected 8 bodies, 8 tails, and 16 wings');

  const uniqueGeometries = new Set(instancedMeshes.map((m) => m.geometry));
  const uniqueMaterials = new Set(instancedMeshes.map((m) => m.material));
  assert.equal(uniqueGeometries.size, 3, 'expected 3 shared geometries');
  assert.equal(uniqueMaterials.size, 2, 'expected 2 shared materials');

  const intensities = [...uniqueMaterials]
    .map((mat) => {
      assert.equal(mat.isMeshStandardMaterial, true);
      assert.equal(mat.color.getHex(), 0xffffff);
      assert.equal(mat.emissive.getHex(), 0xffffff);
      assert.equal(mat.roughness, 0.3);
      return mat.emissiveIntensity;
    })
    .sort((a, b) => a - b);
  assert.deepEqual(intensities, [1.65, 1.85]);

  for (const batch of instancedMeshes) {
    assert.equal(batch.frustumCulled, false);
    assert.equal(batch.matrixAutoUpdate, false);
    assert.equal(batch.instanceMatrix.usage, THREE.DynamicDrawUsage);
    assert.ok(batch.instanceColor, 'expected per-instance color buffer');
    assert.equal(batch.instanceColor.count, batch.count);
  }
});

test('shared alebrije materials inject per-instance emissive color hook and cache key', () => {
  const scene = new THREE.Scene();
  createSoaringAlebrijes(scene);

  const { instancedMeshes } = collectBatches(scene);
  const materials = [...new Set(instancedMeshes.map((m) => m.material))];
  assert.equal(materials.length, 2);

  for (const mat of materials) {
    const cacheKey = mat.customProgramCacheKey();
    assert.equal(typeof cacheKey, 'string');
    assert.ok(cacheKey.length > 0, 'expected non-empty customProgramCacheKey');

    const mockShader = {
      fragmentShader: THREE.ShaderLib.standard.fragmentShader,
    };
    mat.onBeforeCompile(mockShader, null);
    assert.match(
      mockShader.fragmentShader,
      /#include <emissivemap_fragment>\s*#ifdef USE_COLOR\s*totalEmissiveRadiance \*= vColor\.rgb;\s*#endif/,
      'expected emissive radiance to be multiplied by vColor.rgb under USE_COLOR',
    );
  }
});

test('alebrije instance matrices stay positive-determinant and preserve symmetric wing flapping', () => {
  const scene = new THREE.Scene();
  const alebrijes = createSoaringAlebrijes(scene);

  const { instancedMeshes } = collectBatches(scene);
  const wings = instancedMeshes.find((m) => m.count === 16);
  const bodies = instancedMeshes.find(
    (m) => m.count === 8 && m.material.emissiveIntensity === 1.65,
  );
  const tails = instancedMeshes.find((m) => m.count === 8 && m.material.emissiveIntensity === 1.85);
  assert.ok(bodies && wings && tails);

  const m = new THREE.Matrix4();
  const mTail = new THREE.Matrix4();
  const pos = new THREE.Vector3();

  // Setup should invoke update(0), so bodies are immediately placed on their orbits
  bodies.getMatrixAt(0, m);
  pos.setFromMatrixPosition(m);
  assert.ok(Math.abs(pos.x - 32) < 1e-4, `expected initial x=32, got ${pos.x}`);
  assert.ok(Math.abs(pos.y - 26) < 1e-4, `expected initial y=26, got ${pos.y}`);
  assert.ok(Math.abs(pos.z - -78) < 1e-4, `expected initial z=-78, got ${pos.z}`);

  // Advance time and verify positive determinants and wing symmetry
  const t = 1.75;
  alebrijes.update(t);

  const mLeft = new THREE.Matrix4();
  const mRight = new THREE.Matrix4();
  const tipLocal = new THREE.Vector3(2.6, 0, 0);
  const tipLeft = new THREE.Vector3();
  const tipRight = new THREE.Vector3();
  const bodyPos = new THREE.Vector3();

  for (let i = 0; i < 8; i++) {
    bodies.getMatrixAt(i, m);
    tails.getMatrixAt(i, mTail);
    assert.ok(m.determinant() > 0, `body[${i}] matrix determinant must be positive`);
    assert.ok(mTail.determinant() > 0, `tail[${i}] matrix determinant must be positive`);
    assert.deepEqual(m.elements, mTail.elements, `tail[${i}] should share body[${i}] transform`);

    wings.getMatrixAt(i * 2, mLeft);
    wings.getMatrixAt(i * 2 + 1, mRight);
    assert.ok(mLeft.determinant() > 0, `left wing[${i}] matrix determinant must be positive`);
    assert.ok(mRight.determinant() > 0, `right wing[${i}] matrix determinant must be positive`);

    // Both wing tips should be equidistant from the body center and at the same Y height
    bodyPos.setFromMatrixPosition(m);
    tipLeft.copy(tipLocal).applyMatrix4(mLeft);
    tipRight.copy(tipLocal).applyMatrix4(mRight);

    assert.ok(
      Math.abs(tipLeft.y - tipRight.y) < 1e-4,
      `wing tips for alebrije ${i} must flap symmetrically in Y (${tipLeft.y} vs ${tipRight.y})`,
    );
    const midX = (tipLeft.x + tipRight.x) / 2;
    const midZ = (tipLeft.z + tipRight.z) / 2;
    assert.ok(
      Math.abs(midX - bodyPos.x) < 1e-4 && Math.abs(midZ - bodyPos.z) < 1e-4,
      `wing tips for alebrije ${i} must mirror laterally around body center`,
    );
  }
});

test('createSoaringAlebrijes skips instanceMatrix uploads when time is unchanged', () => {
  const scene = new THREE.Scene();
  const alebrijes = createSoaringAlebrijes(scene);
  const { instancedMeshes } = collectBatches(scene);
  assert.equal(instancedMeshes.length, 3);

  const initialVersions = instancedMeshes.map((m) => m.instanceMatrix.version);
  assert.ok(
    initialVersions.every((v) => v > 0),
    'initial setup update(0) must upload all 3 alebrije batches',
  );

  // Repeated steady reduced-motion ticks at t = 0 must not increment version
  for (let i = 0; i < 30; i++) {
    alebrijes.update(0);
  }
  assert.deepEqual(
    instancedMeshes.map((m) => m.instanceMatrix.version),
    initialVersions,
    'steady time=0 ticks must not increment alebrije instanceMatrix.version',
  );

  // Advancing time increments all 3 batches once
  alebrijes.update(0.5);
  const afterAdvanceVersions = instancedMeshes.map((m) => m.instanceMatrix.version);
  assert.deepEqual(
    afterAdvanceVersions,
    initialVersions.map((v) => v + 1),
    'advancing time must upload all 3 alebrije batches',
  );

  // Repeating the new frozen time again skips uploads
  for (let i = 0; i < 10; i++) {
    alebrijes.update(0.5);
  }
  assert.deepEqual(
    instancedMeshes.map((m) => m.instanceMatrix.version),
    afterAdvanceVersions,
    'steady time=0.5 ticks must not increment alebrije instanceMatrix.version',
  );
});
