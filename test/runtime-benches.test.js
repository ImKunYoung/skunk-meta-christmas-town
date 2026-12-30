import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
import { benches } from '../shared/navigation.js';
import { expandDistrictNav } from '../shared/navigation-core.js';
import { createRuntimeBenches, RUNTIME_BENCH_PARTS } from '../src/expansion-overlays.js';
import { worldCounts } from './helpers/world-manifest.js';

test('createRuntimeBenches renders all runtime hillside, plaza, station balcony, and casa benches in one shared InstancedMesh', () => {
  const runtimeDefs = benches.filter((b) => b.runtime);
  assert.equal(
    runtimeDefs.length,
    worldCounts.runtimeBenches,
    `expected ${worldCounts.runtimeBenches} runtime benches`,
  );

  const scene = new THREE.Scene();
  const handle = createRuntimeBenches(scene, benches);
  assert.ok(handle, 'expected runtime bench handle');
  assert.equal(handle.count, runtimeDefs.length);
  assert.equal(handle.mesh.isInstancedMesh, true);
  assert.equal(handle.mesh.count, runtimeDefs.length);
  assert.equal(handle.mesh.frustumCulled, true, 'runtime benches must enable frustum culling');
  assert.ok(handle.mesh.boundingSphere, 'runtime benches must compute a bounding sphere');
  assert.ok(
    Number.isFinite(handle.mesh.boundingSphere.radius) && handle.mesh.boundingSphere.radius > 0,
    `expected finite positive boundingSphere.radius, got ${handle.mesh.boundingSphere?.radius}`,
  );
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

test('createRuntimeBenches renders all 38 instances after Vite bench tuple compaction and expansion', () => {
  const benchLabels = [];
  const labelIndex = new Map();
  const internLabel = (label) => {
    if (typeof label !== 'string') return label;
    let idx = labelIndex.get(label);
    if (idx === undefined) {
      idx = benchLabels.length;
      benchLabels.push(label);
      labelIndex.set(label, idx);
    }
    return idx;
  };

  const compactBenches = benches.map((b) => {
    const tuple = [b.id, b.name, b.x, b.north, b.floor, b.yaw, internLabel(b.label)];
    if (b.runtime) tuple.push(1);
    return tuple;
  });

  const expanded = expandDistrictNav({ benches: compactBenches, benchLabels });
  const runtimeDefs = expanded.benches.filter((b) => b.runtime);
  assert.equal(
    runtimeDefs.length,
    worldCounts.runtimeBenches,
    `expected ${worldCounts.runtimeBenches} runtime benches after expansion`,
  );

  for (let i = 0; i < benches.length; i++) {
    if (benches[i].runtime) {
      assert.equal(expanded.benches[i].runtime, true);
    } else {
      assert.equal(Object.hasOwn(expanded.benches[i], 'runtime'), false);
    }
  }

  const scene = new THREE.Scene();
  const handle = createRuntimeBenches(scene, expanded.benches);
  assert.ok(handle, 'expected runtime bench handle from expanded benches');
  assert.equal(handle.count, worldCounts.runtimeBenches);
  assert.equal(handle.mesh.count, worldCounts.runtimeBenches);
  assert.equal(scene.children.length, 1);

  handle.dispose();
  assert.equal(scene.children.length, 0, 'dispose must remove expanded runtime benches from scene');
});

test('expandDistrictNav handles legacy 7-element bench tuples and createRuntimeBenches returns null when none are runtime', () => {
  const expanded = expandDistrictNav({
    benches: [['legacy-1', 'Legacy Bench', 1, 2, 0, 0, 0]],
    benchLabels: ['Sit & Rest'],
  });
  assert.equal(expanded.benches.length, 1);
  assert.equal(Object.hasOwn(expanded.benches[0], 'runtime'), false);

  const scene = new THREE.Scene();
  assert.equal(createRuntimeBenches(scene, expanded.benches), null);
  assert.equal(scene.children.length, 0);
});

test('RUNTIME_BENCH_PARTS includes front vertical armrest support posts spanning y = 0.46 to y = 0.65 in one InstancedMesh', () => {
  const armrestPosts = RUNTIME_BENCH_PARTS.filter(([cx, cy, cz, sx, sy, sz]) => {
    const minY = cy - sy * 0.5;
    const maxY = cy + sy * 0.5;
    return (
      Math.abs(Math.abs(cx) - 0.95) < 1e-4 &&
      Math.abs(cz - -0.2) < 1e-4 &&
      Math.abs(minY - 0.46) < 1e-4 &&
      Math.abs(maxY - 0.65) < 1e-4 &&
      sx > 0 &&
      sz > 0
    );
  });
  assert.equal(
    armrestPosts.length,
    2,
    'expected 2 front vertical armrest support posts at x = +/-0.95, z = -0.20 spanning y = 0.46..0.65',
  );

  // Verify the merged InstancedMesh BufferGeometry contains vertices for both posts while staying 1 draw call
  const scene = new THREE.Scene();
  const handle = createRuntimeBenches(scene, benches);
  assert.ok(handle);
  assert.equal(scene.children.length, 1, 'runtime benches must stay in 1 InstancedMesh draw call');
  assert.equal(handle.mesh.count, worldCounts.runtimeBenches);

  const pos = handle.mesh.geometry.attributes.position;
  assert.equal(pos.count, RUNTIME_BENCH_PARTS.length * 24);
  for (const side of [-0.95, 0.95]) {
    let minY = Infinity;
    let maxY = -Infinity;
    for (let i = 0; i < pos.count; i++) {
      const vx = pos.getX(i);
      const vy = pos.getY(i);
      const vz = pos.getZ(i);
      if (Math.abs(vx - side) <= 0.04 && Math.abs(vz - -0.2) <= 0.04 && vy >= 0.45 && vy <= 0.66) {
        if (vy < minY) minY = vy;
        if (vy > maxY) maxY = vy;
      }
    }
    assert.ok(
      Math.abs(minY - 0.46) < 1e-4 && Math.abs(maxY - 0.65) < 1e-4,
      `expected bench geometry armrest post at x=${side} to span y=0.46..0.65, got ${minY}..${maxY}`,
    );
  }

  handle.dispose();
});
