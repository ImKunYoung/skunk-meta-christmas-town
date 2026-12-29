import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { test } from 'node:test';
import * as THREE from 'three';
import { optimizeInstancingAsync } from '../../src/city-batching.js';
import { freezeStaticMatrices } from '../../src/world.js';
import { reconstructCiudadScene } from '../helpers/ciudad-scene.js';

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

test('freezeStaticMatrices keeps city.updateMatrixWorld() under 0.05 ms/frame on batched ciudad.glb', async () => {
  const { city } = reconstructCiudadScene();
  await optimizeInstancingAsync(city);
  freezeStaticMatrices(city);

  for (let i = 0; i < 20; i++) city.updateMatrixWorld();
  const msPerFrame = measureMedianMsPerFrame(() => {
    city.updateMatrixWorld();
  }, 500);

  assert.ok(
    msPerFrame < 0.05,
    `expected city.updateMatrixWorld() < 0.05 ms/frame, got ${msPerFrame.toFixed(4)} ms/frame`,
  );
});

test('batched ciudad.glb keeps BatchedMesh onBeforeRender under 0.08 ms/frame across consecutive frames', async () => {
  const { city } = reconstructCiudadScene();
  await optimizeInstancingAsync(city);
  freezeStaticMatrices(city);

  const batches = [];
  city.traverse((obj) => {
    if (obj.isBatchedMesh) batches.push(obj);
  });

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(54, 16 / 9, 0.25, 1600);
  camera.position.set(16, 12, 130);
  camera.lookAt(0, 6, 0);
  camera.updateMatrixWorld(true);
  const mockRenderer = {};

  for (const batch of batches) {
    batch.onBeforeRender(mockRenderer, scene, camera, batch.geometry, batch.material);
  }

  for (let f = 0; f < 60; f++) {
    camera.position.x = 16 + Math.sin(f * 0.1) * 4;
    camera.updateMatrixWorld(true);
    for (const batch of batches) {
      batch.onBeforeRender(mockRenderer, scene, camera, batch.geometry, batch.material);
    }
  }

  const msPerFrame = measureMedianMsPerFrame(() => {
    for (const batch of batches) {
      batch.onBeforeRender(mockRenderer, scene, camera, batch.geometry, batch.material);
    }
  }, 200);

  assert.ok(
    msPerFrame < 0.08,
    `expected BatchedMesh onBeforeRender < 0.08 ms/frame across spatially chunked batches, got ${msPerFrame.toFixed(4)} ms/frame`,
  );
});
