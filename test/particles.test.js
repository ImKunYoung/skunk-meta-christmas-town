import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { fountains as fountainDefs } from '../shared/navigation.js';
import { createNpcSystem } from '../src/npcs.js';
import {
  buildParticleVertexShader,
  createAdditivePoints,
  createFountainSparkles,
  createSkyLanterns,
  createWonderlandFireflies,
} from '../src/particles.js';
import { withMockDom } from './helpers/mock-dom.js';

test('fireflies, fountainSparkles, and idle lanterns never mark position.needsUpdate during update()', () => {
  const fireflies = createWonderlandFireflies();
  const fountainSparkles = createFountainSparkles();
  const lanterns = createSkyLanterns();

  const ffPos = fireflies.points.geometry.attributes.position;
  const fsPos = fountainSparkles.points.geometry.attributes.position;
  const lnPos = lanterns.points.geometry.attributes.position;
  const lnParams = lanterns.points.geometry.attributes.aParams;

  const ffVersion0 = ffPos.version;
  const fsVersion0 = fsPos.version;
  const lnVersion0 = lnPos.version;
  const lnParamsVersion0 = lnParams.version;

  for (let f = 1; f <= 30; f++) {
    const time = f * (1 / 60);
    fireflies.update(time);
    fountainSparkles.update(time);
    lanterns.update(time);
  }

  assert.equal(ffPos.version, ffVersion0, 'fireflies must not upload position VBO on update()');
  assert.equal(
    fsPos.version,
    fsVersion0,
    'fountainSparkles must not upload position VBO on update()',
  );
  assert.equal(lnPos.version, lnVersion0, 'idle lanterns must not upload position VBO on update()');
  assert.equal(
    lnParams.version,
    lnParamsVersion0,
    'idle lanterns must not upload aParams VBO on update()',
  );

  assert.ok(Math.abs(fireflies.points.material.uniforms.uTime.value - 0.5) < 1e-6);
  assert.ok(Math.abs(fountainSparkles.points.material.uniforms.uTime.value - 0.5) < 1e-6);
  assert.ok(Math.abs(lanterns.points.material.uniforms.uTime.value - 0.5) < 1e-6);
});

test('lanterns.release uploads only modified ring-buffer slots and splits update ranges on wrap past 240', () => {
  const lanterns = createSkyLanterns();
  const posAttr = lanterns.points.geometry.attributes.position;
  const paramsAttr = lanterns.points.geometry.attributes.aParams;

  // Advance clock to t = 12.5
  lanterns.update(12.5);
  const posVersionBefore = posAttr.version;
  const paramsVersionBefore = paramsAttr.version;

  // Release 20 lanterns into slots 0..19
  lanterns.release(15, 42, 3.0, 20);
  assert.equal(posAttr.version, posVersionBefore + 1);
  assert.equal(paramsAttr.version, paramsVersionBefore + 1);
  assert.deepEqual(posAttr.updateRanges, [{ start: 0, count: 60 }]);
  assert.deepEqual(paramsAttr.updateRanges, [{ start: 0, count: 80 }]);

  for (let i = 0; i < 20; i++) {
    const x = posAttr.array[i * 3];
    const y = posAttr.array[i * 3 + 1];
    const z = posAttr.array[i * 3 + 2];
    assert.ok(x >= 10 && x <= 20, `released x=${x} out of range`);
    assert.ok(y >= 4.4 && y <= 7.2, `released y=${y} out of range`);
    assert.ok(z >= -47 && z <= -37, `released z=${z} out of range`);
    assert.ok(paramsAttr.array[i * 4] >= 1.65 && paramsAttr.array[i * 4] <= 2.75);
    assert.equal(paramsAttr.array[i * 4 + 2], 12.5, 'spawnTime must equal current time');
  }
  // Slot 20 should remain untouched (spawnTime === 0)
  assert.equal(paramsAttr.array[20 * 4 + 2], 0);

  // Subsequent idle update must not trigger another upload
  const posVersionAfterRelease = posAttr.version;
  lanterns.update(13.0);
  assert.equal(posAttr.version, posVersionAfterRelease);

  // Advance cursor to 230 (20 + 210 = 230), then release 22 to wrap past 240 (230..239 and 0..11)
  lanterns.release(0, 0, 0, 210);
  lanterns.update(25.0);
  lanterns.release(-5, 80, 1.0, 22);

  // clearUpdateRanges() must have cleared prior ranges, leaving exactly 2 wrapped ranges
  assert.deepEqual(posAttr.updateRanges, [
    { start: 230 * 3, count: 10 * 3 },
    { start: 0, count: 12 * 3 },
  ]);
  assert.deepEqual(paramsAttr.updateRanges, [
    { start: 230 * 4, count: 10 * 4 },
    { start: 0, count: 12 * 4 },
  ]);
  assert.equal(paramsAttr.array[239 * 4 + 2], 25.0);
  assert.equal(paramsAttr.array[0 * 4 + 2], 25.0);
  assert.equal(paramsAttr.array[11 * 4 + 2], 25.0);
});

test('musicSparks partitions 11 stationary (0..43) and 14 moving (44..99) musical NPCs and uploads only 672 bytes', () => {
  withMockDom(() => {
    const scene = new THREE.Scene();
    const namesContainer = { append() {} };
    const npcSystem = createNpcSystem(scene, namesContainer);
    const { musicSparks } = npcSystem;
    const posAttr = musicSparks.geometry.attributes.position;

    assert.equal(posAttr.count, 100, '25 musical NPCs x 4 sparks = 100 vertices');
    const stationarySnapshot = Float32Array.from(posAttr.array.subarray(0, 44 * 3));

    const camera = new THREE.PerspectiveCamera(65, 16 / 9, 0.1, 1000);
    camera.position.set(0, 2, 0);
    camera.updateMatrixWorld();

    // Run several frames so moving musicians advance along their paths
    for (let f = 1; f <= 10; f++) {
      npcSystem.update(f * 0.05, 0.05, camera, 1280, 720);
    }

    // Stationary musician vertices 0..43 must be untouched
    assert.deepEqual(posAttr.array.subarray(0, 44 * 3), stationarySnapshot);

    // Only indices 44..99 (float offset 132, count 168 = 672 bytes) should be uploaded, with no stale ranges
    assert.deepEqual(posAttr.updateRanges, [{ start: 132, count: 168 }]);
    assert.equal(posAttr.updateRanges[0].count * Float32Array.BYTES_PER_ELEMENT, 672);

    // Moving musicians' 4 spark vertices must share their anchor position (a.x, a.floor, -a.north)
    const movingSpark0 = [posAttr.array[132], posAttr.array[133], posAttr.array[134]];
    const movingSpark1 = [posAttr.array[135], posAttr.array[136], posAttr.array[137]];
    assert.deepEqual(movingSpark0, movingSpark1);

    // setScale updates uScale uniform
    npcSystem.setScale(504);
    assert.equal(musicSparks.material.uniforms.uScale.value, 504);
  });
});

test('all four particle systems use ShaderMaterial with FogExp2, HDR colors > 1.20, and colorspace_fragment', () => {
  withMockDom(() => {
    const scene = new THREE.Scene();
    const npcSystem = createNpcSystem(scene, { append() {} });
    const systems = [
      {
        name: 'lanterns',
        points: createSkyLanterns().points,
        expectedCount: 240,
        expectedAttribute: 'attribute vec4 aParams;',
      },
      {
        name: 'fountainSparkles',
        points: createFountainSparkles().points,
        expectedCount: fountainDefs.length * 28,
        expectedAttribute: 'attribute vec3 aParams;',
      },
      {
        name: 'fireflies',
        points: createWonderlandFireflies().points,
        expectedCount: 640,
        expectedAttribute: 'attribute float aPhase;',
      },
      {
        name: 'musicSparks',
        points: npcSystem.musicSparks,
        expectedCount: 100,
        expectedAttribute: 'attribute vec2 aSpark;',
      },
    ];

    for (const { name, points, expectedCount, expectedAttribute } of systems) {
      assert.ok(points instanceof THREE.Points, `${name} must be a single THREE.Points draw call`);
      assert.equal(
        points.geometry.attributes.position.count,
        expectedCount,
        `${name} vertex count`,
      );
      const mat = points.material;
      assert.ok(mat instanceof THREE.ShaderMaterial, `${name} must use ShaderMaterial`);
      assert.equal(mat.fog, true, `${name} must enable fog`);
      assert.equal(mat.transparent, true, `${name} must be transparent`);
      assert.equal(mat.depthWrite, false, `${name} must disable depthWrite`);
      assert.equal(mat.blending, THREE.AdditiveBlending, `${name} must use AdditiveBlending`);
      assert.ok(
        'uTime' in mat.uniforms &&
          'uScale' in mat.uniforms &&
          'uSize' in mat.uniforms &&
          'uOpacity' in mat.uniforms,
      );
      assert.ok('fogColor' in mat.uniforms && 'fogDensity' in mat.uniforms);
      assert.ok(
        mat.vertexShader.includes(expectedAttribute),
        `${name} vertex shader needs ${expectedAttribute}`,
      );
      assert.match(
        mat.vertexShader,
        /^[ \t]*#include <fog_pars_vertex>[ \t]*$/m,
        `${name} vertex shader needs fog_pars_vertex on its own line`,
      );
      assert.match(
        mat.vertexShader,
        /^[ \t]*#include <fog_vertex>[ \t]*$/m,
        `${name} vertex shader needs fog_vertex on its own line`,
      );
      assert.ok(
        mat.vertexShader.includes('gl_Position = projectionMatrix * mvPosition;'),
        `${name} vertex shader needs projection math`,
      );
      assert.ok(
        mat.vertexShader.includes('gl_PointSize = uSize * (uScale / max(0.001, -mvPosition.z));'),
        `${name} vertex shader needs point size math`,
      );
      assert.ok(
        mat.fragmentShader.includes('#include <colorspace_fragment>'),
        `${name} fragment shader needs colorspace_fragment`,
      );
      assert.ok(
        mat.fragmentShader.includes('#include <fog_fragment>'),
        `${name} fragment shader needs fog_fragment`,
      );

      // Verify HDR vertex color multipliers exceed UnrealBloomPass 1.20 threshold
      const colArr = points.geometry.attributes.color.array;
      let maxChannel = 0;
      for (let i = 0; i < colArr.length; i++) if (colArr[i] > maxChannel) maxChannel = colArr[i];
      assert.ok(
        maxChannel > 1.2,
        `${name} HDR color max=${maxChannel} must exceed 1.20 bloom threshold`,
      );
    }
  });
});

test('buildParticleVertexShader emits shared uniforms, fog includes, projection math, and optional attributes', () => {
  const withoutCustomAttrs = buildParticleVertexShader({
    body: '  vec3 p = position;',
  });

  assert.ok(withoutCustomAttrs.includes('uniform float uTime;'));
  assert.ok(withoutCustomAttrs.includes('uniform float uSize;'));
  assert.ok(withoutCustomAttrs.includes('uniform float uScale;'));
  assert.ok(withoutCustomAttrs.includes('attribute vec3 color;'));
  assert.ok(withoutCustomAttrs.includes('varying vec3 vColor;'));
  assert.match(withoutCustomAttrs, /^[ \t]*#include <fog_pars_vertex>[ \t]*$/m);
  assert.match(withoutCustomAttrs, /^[ \t]*#include <fog_vertex>[ \t]*$/m);
  assert.ok(withoutCustomAttrs.includes('vec3 p = position;'));
  assert.ok(withoutCustomAttrs.includes('vColor = color;'));
  assert.ok(withoutCustomAttrs.includes('vec4 mvPosition = modelViewMatrix * vec4(p, 1.0);'));
  assert.ok(withoutCustomAttrs.includes('gl_Position = projectionMatrix * mvPosition;'));
  assert.ok(
    withoutCustomAttrs.includes('gl_PointSize = uSize * (uScale / max(0.001, -mvPosition.z));'),
  );
  assert.ok(withoutCustomAttrs.includes('attribute vec3 color;\nvarying vec3 vColor;'));

  const withCustomAttrs = buildParticleVertexShader({
    attributes: 'attribute vec4 aParams;',
    body: '  vec3 p = position + aParams.xyz;',
  });

  assert.ok(
    withCustomAttrs.includes(
      'attribute vec3 color;\nattribute vec4 aParams;\nvarying vec3 vColor;',
    ),
  );
  assert.ok(withCustomAttrs.includes('vec3 p = position + aParams.xyz;'));
  assert.match(withCustomAttrs, /^[ \t]*#include <fog_pars_vertex>[ \t]*$/m);
  assert.match(withCustomAttrs, /^[ \t]*#include <fog_vertex>[ \t]*$/m);
});

test('closed-form firefly integral matches fine-step numerical integration', () => {
  const ph = 1.83;
  const T = 7.5;
  const steps = 10000;
  const dt = T / steps;
  let nx = 0,
    ny = 0,
    nz = 0;
  for (let s = 0; s < steps; s++) {
    const t = (s + 0.5) * dt;
    nx += Math.sin(t * 0.72 + ph) * 0.35 * dt;
    ny += Math.cos(t * 0.95 + ph * 1.3) * 0.24 * dt;
    nz += Math.cos(t * 0.65 + ph * 0.8) * 0.35 * dt;
  }
  const cx = (Math.cos(ph) - Math.cos(T * 0.72 + ph)) * (0.35 / 0.72);
  const cy = (Math.sin(T * 0.95 + ph * 1.3) - Math.sin(ph * 1.3)) * (0.24 / 0.95);
  const cz = (Math.sin(T * 0.65 + ph * 0.8) - Math.sin(ph * 0.8)) * (0.35 / 0.65);

  assert.ok(Math.abs(nx - cx) < 1e-5);
  assert.ok(Math.abs(ny - cy) < 1e-5);
  assert.ok(Math.abs(nz - cz) < 1e-5);
});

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
  const a = createAdditivePoints(new Float32Array(3), new Float32Array(3), {
    size: 0.24,
    opacity: 0.88,
  });
  const b = createAdditivePoints(new Float32Array(3), new Float32Array(3), {
    size: 0.34,
    opacity: 0.85,
  });

  assert.notEqual(a, b);
  assert.notEqual(a.geometry, b.geometry);
  assert.notEqual(a.material, b.material);
  assert.equal(a.material.size, 0.24);
  assert.equal(a.material.opacity, 0.88);
  assert.equal(b.material.size, 0.34);
  assert.equal(b.material.opacity, 0.85);
});
