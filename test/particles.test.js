import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
import { createAdditivePoints } from '../src/particles.js';

test('createAdditivePoints binds position and color attributes and disables frustum culling', () => {
  const positions = new Float32Array([1, 2, 3, 4, 5, 6]);
  const colors = new Float32Array([0.1, 0.2, 0.3, 0.4, 0.5, 0.6]);

  const points = createAdditivePoints(positions, colors, { size: 0.92, opacity: 0.94 });

  assert.ok(points instanceof THREE.Points);
  assert.equal(points.frustumCulled, false);

  const posAttr = points.geometry.attributes.position;
  const colAttr = points.geometry.attributes.color;
  assert.ok(posAttr instanceof THREE.BufferAttribute);
  assert.ok(colAttr instanceof THREE.BufferAttribute);
  assert.equal(posAttr.array, positions);
  assert.equal(posAttr.itemSize, 3);
  assert.equal(posAttr.count, 2);
  assert.equal(colAttr.array, colors);
  assert.equal(colAttr.itemSize, 3);
  assert.equal(colAttr.count, 2);

  const prevVersion = posAttr.version;
  posAttr.needsUpdate = true;
  assert.equal(posAttr.version, prevVersion + 1);
});

test('createAdditivePoints configures additive vertex-colored PointsMaterial options', () => {
  const positions = new Float32Array(9);
  const colors = new Float32Array(9);

  const points = createAdditivePoints(positions, colors, { size: 1.25, opacity: 0.96 });
  const mat = points.material;

  assert.ok(mat instanceof THREE.PointsMaterial);
  assert.equal(mat.size, 1.25);
  assert.equal(mat.opacity, 0.96);
  assert.equal(mat.vertexColors, true);
  assert.equal(mat.transparent, true);
  assert.equal(mat.depthWrite, false);
  assert.equal(mat.blending, THREE.AdditiveBlending);
});

test('createAdditivePoints creates independent instances per call', () => {
  const a = createAdditivePoints(new Float32Array(3), new Float32Array(3), { size: 0.24, opacity: 0.88 });
  const b = createAdditivePoints(new Float32Array(3), new Float32Array(3), { size: 0.34, opacity: 0.85 });

  assert.notEqual(a, b);
  assert.notEqual(a.geometry, b.geometry);
  assert.notEqual(a.material, b.material);
  assert.equal(a.material.size, 0.24);
  assert.equal(a.material.opacity, 0.88);
  assert.equal(b.material.size, 0.34);
  assert.equal(b.material.opacity, 0.85);
});
