import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
import { benches } from '../shared/navigation.js';
import { createRuntimeBenches } from '../src/expansion-overlays.js';

test('createRuntimeBenches renders all runtime hillside benches in one shared InstancedMesh', () => {
  const runtimeDefs = benches.filter((b) => b.runtime);
  assert.equal(runtimeDefs.length, 8, 'expected 8 runtime hillside overlook benches');

  const scene = new THREE.Scene();
  const handle = createRuntimeBenches(scene, benches);
  assert.ok(handle, 'expected runtime bench handle');
  assert.equal(handle.count, runtimeDefs.length);
  assert.equal(handle.mesh.isInstancedMesh, true);
  assert.equal(handle.mesh.count, runtimeDefs.length);
  assert.equal(scene.children.length, 1, 'all runtime benches must share one InstancedMesh');

  const mat = new THREE.Matrix4();
  const pos = new THREE.Vector3();
  const quat = new THREE.Quaternion();
  const scale = new THREE.Vector3();
  for (let i = 0; i < runtimeDefs.length; i++) {
    const b = runtimeDefs[i];
    handle.mesh.getMatrixAt(i, mat);
    mat.decompose(pos, quat, scale);
    assert.ok(Math.abs(pos.x - b.x) < 1e-4, `bench ${b.id} x mismatch`);
    assert.ok(Math.abs(pos.y - b.floor) < 1e-4, `bench ${b.id} floor mismatch`);
    assert.ok(Math.abs(pos.z - -b.north) < 1e-4, `bench ${b.id} north mismatch`);
  }

  handle.dispose();
  assert.equal(scene.children.length, 0, 'dispose must remove runtime benches from scene');
});
