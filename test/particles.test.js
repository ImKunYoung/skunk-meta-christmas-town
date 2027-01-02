import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import * as THREE from 'three';
import { fountains as fountainDefs } from '../shared/navigation.js';
import { createAlebrijeStardust } from '../src/alebrijes.js';
import { createNpcSystem } from '../src/npcs.js';
import {
  buildParticleVertexShader,
  createFireworks,
  createFountainSparkles,
  createSkyLanterns,
  createWonderlandFireflies,
} from '../src/particles.js';
import { withMockDom } from './helpers/mock-dom.js';
import { worldCounts } from './helpers/world-manifest.js';

test('fireflies, fountainSparkles, idle lanterns, and idle alebrijeStardust never mark position.needsUpdate during update()', () => {
  const fireflies = createWonderlandFireflies();
  const fountainSparkles = createFountainSparkles();
  const lanterns = createSkyLanterns();
  const stardust = createAlebrijeStardust();

  const ffPos = fireflies.points.geometry.attributes.position;
  const fsPos = fountainSparkles.points.geometry.attributes.position;
  const lnPos = lanterns.points.geometry.attributes.position;
  const lnParams = lanterns.points.geometry.attributes.aParams;
  const sdPos = stardust.points.geometry.attributes.position;
  const sdTrail = stardust.points.geometry.attributes.aTrail;

  const ffVersion0 = ffPos.version;
  const fsVersion0 = fsPos.version;
  const lnVersion0 = lnPos.version;
  const lnParamsVersion0 = lnParams.version;
  const sdVersion0 = sdPos.version;
  const sdTrailVersion0 = sdTrail.version;

  for (let f = 1; f <= 30; f++) {
    const time = f * (1 / 60);
    fireflies.update(time);
    fountainSparkles.update(time);
    lanterns.update(time);
    stardust.update(time);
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
  assert.equal(sdPos.version, sdVersion0, 'idle stardust must not upload position VBO on update()');
  assert.equal(
    sdTrail.version,
    sdTrailVersion0,
    'idle stardust must not upload aTrail VBO on update()',
  );

  assert.ok(Math.abs(fireflies.points.material.uniforms.uTime.value - 0.5) < 1e-6);
  assert.ok(Math.abs(fountainSparkles.points.material.uniforms.uTime.value - 0.5) < 1e-6);
  assert.ok(Math.abs(lanterns.points.material.uniforms.uTime.value - 0.5) < 1e-6);
  assert.ok(Math.abs(stardust.points.material.uniforms.uTime.value - 0.5) < 1e-6);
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

test('musicSparks partitions stationary and moving musical NPCs and uploads only moving spark floats', () => {
  withMockDom(() => {
    const scene = new THREE.Scene();
    const namesContainer = { append() {} };
    const npcSystem = createNpcSystem(scene, namesContainer);
    const { musicSparks } = npcSystem;
    const posAttr = musicSparks.geometry.attributes.position;

    const stationaryVerts = worldCounts.stationaryMusicalNpcs * 4;
    const movingVerts = worldCounts.movingMusicalNpcs * 4;
    const totalVerts = worldCounts.musicalNpcs * 4;
    const stationaryFloats = stationaryVerts * 3;
    const movingFloats = movingVerts * 3;
    const movingBytes = movingFloats * Float32Array.BYTES_PER_ELEMENT;

    assert.equal(
      posAttr.count,
      totalVerts,
      `${worldCounts.musicalNpcs} musical NPCs x 4 sparks = ${totalVerts} vertices`,
    );
    const stationarySnapshot = Float32Array.from(posAttr.array.subarray(0, stationaryFloats));

    const camera = new THREE.PerspectiveCamera(65, 16 / 9, 0.1, 1000);
    camera.position.set(0, 2, 0);
    camera.updateMatrixWorld();

    // Run several frames so moving musicians advance along their paths
    for (let f = 1; f <= 10; f++) {
      npcSystem.update(f * 0.05, 0.05, camera, 1280, 720);
    }

    // Stationary musician vertices must be untouched
    assert.deepEqual(posAttr.array.subarray(0, stationaryFloats), stationarySnapshot);

    // Only moving musician float range should be uploaded, with no stale ranges
    assert.deepEqual(posAttr.updateRanges, [{ start: stationaryFloats, count: movingFloats }]);
    assert.equal(posAttr.updateRanges[0].count * Float32Array.BYTES_PER_ELEMENT, movingBytes);

    // Moving musicians' 4 spark vertices must share their anchor position (a.x, a.floor, -a.north)
    const movingSpark0 = [
      posAttr.array[stationaryFloats],
      posAttr.array[stationaryFloats + 1],
      posAttr.array[stationaryFloats + 2],
    ];
    const movingSpark1 = [
      posAttr.array[stationaryFloats + 3],
      posAttr.array[stationaryFloats + 4],
      posAttr.array[stationaryFloats + 5],
    ];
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
        expectedCount: worldCounts.musicalNpcs * 4,
        expectedAttribute: 'attribute vec3 aSpark;',
        expectedSizeLine:
          'gl_PointSize = clamp((uSize * sparkSizeScale) * (uScale / max(0.001, -mvPosition.z)), 0.0, uMaxPointSize);',
      },
      {
        name: 'alebrijeStardust',
        points: createAlebrijeStardust().points,
        expectedCount: worldCounts.alebrijes * 24 + 128,
        expectedAttribute: 'attribute vec4 aOrbit;',
      },
    ];

    for (const {
      name,
      points,
      expectedCount,
      expectedAttribute,
      expectedSizeLine = 'gl_PointSize = clamp(uSize * (uScale / max(0.001, -mvPosition.z)), 0.0, uMaxPointSize);',
    } of systems) {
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
          'uMaxPointSize' in mat.uniforms &&
          'uOpacity' in mat.uniforms,
      );
      assert.ok(mat.uniforms.uMaxPointSize.value > 0, `${name} must cap uMaxPointSize > 0`);
      assert.ok(
        'fogColor' in mat.uniforms &&
          'fogDensity' in mat.uniforms &&
          'fogNear' in mat.uniforms &&
          'fogFar' in mat.uniforms,
      );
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
        mat.vertexShader.includes(expectedSizeLine),
        `${name} vertex shader needs clamped point size math`,
      );
      assert.ok(
        mat.fragmentShader.includes('gl_PointCoord'),
        `${name} fragment shader needs gl_PointCoord radial falloff`,
      );
      assert.ok(
        mat.fragmentShader.includes('discard;'),
        `${name} fragment shader should discard outside point radius`,
      );
      assert.match(
        mat.fragmentShader,
        /^[ \t]*#include <fog_pars_fragment>[ \t]*$/m,
        `${name} fragment shader needs fog_pars_fragment on its own line`,
      );
      assert.ok(
        mat.fragmentShader.includes('#ifdef USE_FOG') &&
          mat.fragmentShader.includes('#ifdef FOG_EXP2') &&
          mat.fragmentShader.includes('1.0 - fogFactor'),
        `${name} fragment shader needs analytical additive fog attenuation`,
      );
      assert.ok(
        !mat.fragmentShader.includes('#include <fog_fragment>'),
        `${name} fragment shader must not use #include <fog_fragment> with AdditiveBlending`,
      );
      const fogIdx = mat.fragmentShader.indexOf('1.0 - fogFactor');
      const toneIdx = mat.fragmentShader.indexOf('#include <tonemapping_fragment>');
      const colorIdx = mat.fragmentShader.indexOf('#include <colorspace_fragment>');
      assert.ok(toneIdx !== -1, `${name} fragment shader needs tonemapping_fragment`);
      assert.ok(colorIdx !== -1, `${name} fragment shader needs colorspace_fragment`);
      assert.ok(
        fogIdx < toneIdx && toneIdx < colorIdx,
        `${name} must apply fog attenuation before tonemapping_fragment and colorspace_fragment`,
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
  assert.ok(withoutCustomAttrs.includes('uniform float uMaxPointSize;'));
  assert.ok(withoutCustomAttrs.includes('attribute vec3 color;'));
  assert.ok(withoutCustomAttrs.includes('varying vec3 vColor;'));
  assert.match(withoutCustomAttrs, /^[ \t]*#include <fog_pars_vertex>[ \t]*$/m);
  assert.match(withoutCustomAttrs, /^[ \t]*#include <fog_vertex>[ \t]*$/m);
  assert.ok(withoutCustomAttrs.includes('vec3 p = position;'));
  assert.ok(withoutCustomAttrs.includes('vColor = color;'));
  assert.ok(withoutCustomAttrs.includes('vec4 mvPosition = modelViewMatrix * vec4(p, 1.0);'));
  assert.ok(withoutCustomAttrs.includes('gl_Position = projectionMatrix * mvPosition;'));
  assert.ok(
    withoutCustomAttrs.includes(
      'gl_PointSize = clamp(uSize * (uScale / max(0.001, -mvPosition.z)), 0.0, uMaxPointSize);',
    ),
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

test('createFireworks uses GPU ShaderMaterial with fog, additive blending, and HDR bloom colors', () => {
  const fireworks = createFireworks();
  const { points } = fireworks;
  const geo = points.geometry;
  const mat = points.material;

  assert.ok(points instanceof THREE.Points);
  assert.equal(points.frustumCulled, false);
  assert.equal(geo.attributes.position.count, 448, '8 bursts x 56 particles = 448 vertices');
  assert.equal(geo.attributes.aVelocity.count, 448);
  assert.equal(geo.attributes.color.count, 448);
  assert.equal(geo.attributes.aTiming.count, 448);
  assert.equal(geo.attributes.aTiming.itemSize, 2);

  assert.ok(mat instanceof THREE.ShaderMaterial);
  assert.equal(mat.fog, true);
  assert.equal(mat.transparent, true);
  assert.equal(mat.depthWrite, false);
  assert.equal(mat.blending, THREE.AdditiveBlending);
  assert.equal(mat.uniforms.uTime.value, 0);
  assert.equal(mat.uniforms.uSize.value, 1.25);
  assert.equal(mat.uniforms.uOpacity.value, 0.96);
  assert.ok('uScale' in mat.uniforms);
  assert.ok('uMaxPointSize' in mat.uniforms && mat.uniforms.uMaxPointSize.value > 0);
  assert.ok('fogColor' in mat.uniforms && 'fogDensity' in mat.uniforms);

  assert.ok(mat.vertexShader.includes('attribute vec3 aVelocity;'));
  assert.ok(mat.vertexShader.includes('attribute vec2 aTiming;'));
  assert.ok(mat.vertexShader.includes('vColor = color * fade;'));
  assert.ok(mat.vertexShader.includes('gl_PointSize = 0.0;'));
  assert.ok(
    mat.vertexShader.includes(
      'gl_PointSize = clamp(uSize * (uScale / max(0.001, -mvPosition.z)), 0.0, uMaxPointSize);',
    ),
  );
  assert.match(mat.vertexShader, /^[ \t]*#include <fog_pars_vertex>[ \t]*$/m);
  assert.match(mat.vertexShader, /^[ \t]*#include <fog_vertex>[ \t]*$/m);
  assert.ok(mat.fragmentShader.includes('gl_PointCoord'));
  assert.ok(mat.fragmentShader.includes('discard;'));
  assert.match(mat.fragmentShader, /^[ \t]*#include <fog_pars_fragment>[ \t]*$/m);
  assert.ok(mat.fragmentShader.includes('1.0 - fogFactor'));
  assert.ok(mat.fragmentShader.includes('#include <tonemapping_fragment>'));
  assert.ok(mat.fragmentShader.includes('#include <colorspace_fragment>'));
  assert.ok(!mat.fragmentShader.includes('#include <fog_fragment>'));

  // Spawn a burst and verify HDR color channels exceed UnrealBloomPass 1.20 threshold
  fireworks.spawn(0, 30, -50, 'festive', 1.0);
  const colArr = geo.attributes.color.array;
  let maxChannel = 0;
  for (let i = 0; i < 56 * 3; i++) {
    if (colArr[i] > maxChannel) maxChannel = colArr[i];
  }
  assert.ok(maxChannel > 1.2, `fireworks HDR color max=${maxChannel} must exceed 1.20`);
});

test('fireworks.spawn uploads only the 56-vertex burst slice and wraps cleanly around 8 ring-buffer slots', () => {
  const fireworks = createFireworks();
  const { position, aVelocity, color, aTiming } = fireworks.points.geometry.attributes;

  // Advance clock slightly (below 1.8s ambient trigger)
  fireworks.update(0.5);
  const posV0 = position.version;
  const velV0 = aVelocity.version;
  const colV0 = color.version;
  const timV0 = aTiming.version;

  // Slot 0
  fireworks.spawn(10, 42, -90, 'crystal', 0.65);
  assert.equal(position.version, posV0 + 1);
  assert.equal(aVelocity.version, velV0 + 1);
  assert.equal(color.version, colV0 + 1);
  assert.equal(aTiming.version, timV0 + 1);

  assert.deepEqual(position.updateRanges, [{ start: 0, count: 56 * 3 }]);
  assert.deepEqual(aVelocity.updateRanges, [{ start: 0, count: 56 * 3 }]);
  assert.deepEqual(color.updateRanges, [{ start: 0, count: 56 * 3 }]);
  assert.deepEqual(aTiming.updateRanges, [{ start: 0, count: 56 * 2 }]);

  const bytesPerBurst =
    (position.updateRanges[0].count +
      aVelocity.updateRanges[0].count +
      color.updateRanges[0].count +
      aTiming.updateRanges[0].count) *
    Float32Array.BYTES_PER_ELEMENT;
  assert.equal(bytesPerBurst, 2464, '56 particles x 11 floats x 4 bytes = 2464 bytes');

  // Verify slot 0 timing and untouched slot 1
  assert.equal(aTiming.array[0], 0.5, 'spawnTime must match currentTime');
  assert.ok(aTiming.array[1] >= 2.4 && aTiming.array[1] <= 3.1, 'duration must be 2.4..3.1s');
  assert.equal(aTiming.array[56 * 2], 0, 'unspawned slot 1 spawnTime remains 0');
  assert.equal(aTiming.array[56 * 2 + 1], 0, 'unspawned slot 1 duration remains 0');

  // Spawn slots 1..7 then wrap back to slot 0
  for (let b = 1; b < 8; b++) {
    fireworks.spawn(b, 20, -40, 'warm', 1.0);
    assert.deepEqual(position.updateRanges, [{ start: b * 56 * 3, count: 56 * 3 }]);
    assert.deepEqual(aTiming.updateRanges, [{ start: b * 56 * 2, count: 56 * 2 }]);
  }
  fireworks.spawn(99, 50, -120, 'confetti', 1.15);
  assert.deepEqual(position.updateRanges, [{ start: 0, count: 56 * 3 }]);
  assert.deepEqual(aVelocity.updateRanges, [{ start: 0, count: 56 * 3 }]);
  assert.deepEqual(color.updateRanges, [{ start: 0, count: 56 * 3 }]);
  assert.deepEqual(aTiming.updateRanges, [{ start: 0, count: 56 * 2 }]);
});

test('fireworks.update never increments attribute versions on steady-state non-spawn frames and pauses when dt === 0', () => {
  const fireworks = createFireworks();
  const { position, aVelocity, color, aTiming } = fireworks.points.geometry.attributes;
  const mat = fireworks.points.material;

  // Spawn an active burst at t = 0
  fireworks.spawn(0, 35, -80, 'festive', 1.0);
  const posV = position.version;
  const velV = aVelocity.version;
  const colV = color.version;
  const timV = aTiming.version;

  // Simulate 90 frames at 60 Hz (1.5s < 1.8s initial ambientTimer)
  const dt = 1 / 60;
  for (let f = 0; f < 90; f++) {
    fireworks.update(dt);
  }
  assert.equal(position.version, posV, 'position must not upload during steady-state motion');
  assert.equal(aVelocity.version, velV, 'aVelocity must not upload during steady-state motion');
  assert.equal(color.version, colV, 'color must not upload during steady-state motion');
  assert.equal(aTiming.version, timV, 'aTiming must not upload during steady-state motion');
  assert.ok(Math.abs(mat.uniforms.uTime.value - 1.5) < 1e-5);

  // Reduced-motion pause (dt === 0) must freeze uTime and ambientTimer and trigger no spawns
  const timeBeforePause = mat.uniforms.uTime.value;
  for (let f = 0; f < 120; f++) {
    fireworks.update(0);
  }
  assert.equal(mat.uniforms.uTime.value, timeBeforePause);
  assert.equal(position.version, posV);

  // Advance past initial 1.8s ambient timer (0.35s more -> 1.85s) to confirm ambient spawn fires
  for (let f = 0; f < 21; f++) {
    fireworks.update(dt);
  }
  assert.equal(position.version, posV + 1, 'ambient burst should spawn once past 1.8s');
});

test('fireworks.spawn allocates zero THREE.Color instances across all themes including confetti', () => {
  const fireworks = createFireworks();
  const originalSet = THREE.Color.prototype.set;
  let colorSetCalls = 0;
  THREE.Color.prototype.set = function (...args) {
    colorSetCalls++;
    return originalSet.apply(this, args);
  };
  try {
    for (const theme of ['festive', 'warm', 'crystal', 'confetti', 'unknown']) {
      fireworks.spawn(0, 25, -60, theme, 1.0);
    }
  } finally {
    THREE.Color.prototype.set = originalSet;
  }
  assert.equal(
    colorSetCalls,
    0,
    'spawn() must use pre-converted RGB triples with 0 THREE.Color allocations',
  );
});

test('closed-form fireworks damped motion matches fine-step numerical integration', () => {
  const vx0 = 8.4;
  const vy0 = 11.2;
  const vz0 = -6.7;
  const T = 2.1;
  const steps = 100000;
  const dt = T / steps;

  let vx = vx0;
  let vy = vy0;
  let vz = vz0;
  let nx = 0;
  let ny = 0;
  let nz = 0;
  for (let s = 0; s < steps; s++) {
    vx *= 1 - 0.85 * dt;
    vy = vy * (1 - 0.65 * dt) - 3.6 * dt;
    vz *= 1 - 0.85 * dt;
    nx += vx * dt;
    ny += vy * dt;
    nz += vz * dt;
  }

  const horizFactor = (1 - Math.exp(-0.85 * T)) / 0.85;
  const vertFactor = (1 - Math.exp(-0.65 * T)) / 0.65;
  const cx = vx0 * horizFactor;
  const cy = (vy0 + 3.6 / 0.65) * vertFactor - (3.6 / 0.65) * T;
  const cz = vz0 * horizFactor;

  assert.ok(Math.abs(nx - cx) < 1e-3, `x mismatch: numerical=${nx} closed=${cx}`);
  assert.ok(Math.abs(ny - cy) < 1e-3, `y mismatch: numerical=${ny} closed=${cy}`);
  assert.ok(Math.abs(nz - cz) < 1e-3, `z mismatch: numerical=${nz} closed=${cz}`);
});

test('src/world.js resize() updates fireworks and alebrijes uScale uniform alongside other GPU particle systems', () => {
  const worldSrc = readFileSync(new URL('../src/world.js', import.meta.url), 'utf8');
  const resizeMatch = worldSrc.match(/function resize\(\)\s*\{[\s\S]*?\n {2}\}/);
  assert.ok(resizeMatch, 'expected resize() in src/world.js');
  assert.ok(
    resizeMatch[0].includes('fireworks.points.material.uniforms.uScale.value = pointScale;'),
    'resize() must update fireworks.points.material.uniforms.uScale.value',
  );
  assert.ok(
    resizeMatch[0].includes('alebrijes?.setScale(pointScale);'),
    'resize() must update alebrijes stardust uScale',
  );
});

test('createAlebrijeStardust supports setDensity drawRange, setScale, and ring-buffer burst uploads', () => {
  const stardust = createAlebrijeStardust();
  const { position, color, aOrbit, aTrail } = stardust.points.geometry.attributes;

  const activeLow = stardust.setDensity(0.25);
  assert.equal(stardust.points.geometry.drawRange.count, activeLow);
  assert.equal(activeLow, Math.round((worldCounts.alebrijes * 24 + 128) * 0.25));

  stardust.setScale(480);
  assert.equal(stardust.points.material.uniforms.uScale.value, 480);

  stardust.update(4.0);
  const posV0 = position.version;
  const colV0 = color.version;
  const orbV0 = aOrbit.version;
  const trlV0 = aTrail.version;

  stardust.burst(10, 22, -78, 0x35fff4, 0xff42cc, 16);
  assert.equal(position.version, posV0 + 1);
  assert.equal(color.version, colV0 + 1);
  assert.equal(aOrbit.version, orbV0 + 1);
  assert.equal(aTrail.version, trlV0 + 1);
  assert.deepEqual(position.updateRanges, [{ start: 0, count: 16 * 3 }]);
  assert.equal(aTrail.array[0], 4.0, 'burst spawnTime must match current time');
  assert.equal(aTrail.array[3], 1, 'burst particle must set mode=1');

  // Second 16-particle burst occupies tier 1 without overwriting tier 0
  stardust.burst(14, 24, -82, 0x35fff4, 0xff42cc, 16);
  assert.deepEqual(position.updateRanges, [
    { start: Math.floor(activeLow / 2) * 3, count: 16 * 3 },
  ]);

  // Steady ticks at same or advancing time must not re-upload VBOs
  stardust.update(4.0);
  stardust.update(4.5);
  assert.equal(position.version, posV0 + 2);
});

test('createAlebrijeStardust retains overlapping bursts without midair clipping at 1.0, 0.5, and 0.25 density', () => {
  const countLiveBurstParticles = (stardust, activeVertices, now) => {
    const trailArr = stardust.points.geometry.attributes.aTrail.array;
    const bySpawnTime = new Map();
    for (let i = 0; i < activeVertices; i++) {
      const i4 = i * 4;
      if (trailArr[i4 + 3] <= 0.5) continue;
      const spawn = trailArr[i4];
      const dur = trailArr[i4 + 1];
      if (dur > 0 && now >= spawn && now < spawn + dur) {
        bySpawnTime.set(spawn, (bySpawnTime.get(spawn) ?? 0) + 1);
      }
    }
    return bySpawnTime;
  };

  // Density 1.0 (128 burst slots): 2 two-bird swoops (64) + 2 heart bursts (40) = 104 particles
  const full = createAlebrijeStardust();
  const active100 = full.setDensity(1.0);
  const fullPlan = [
    { t: 10.0, amount: 16 },
    { t: 10.25, amount: 16 },
    { t: 10.5, amount: 20 },
    { t: 10.75, amount: 16 },
    { t: 11.0, amount: 16 },
    { t: 11.25, amount: 20 },
  ];
  for (const { t, amount } of fullPlan) {
    full.update(t, t);
    full.burst(0, 22, -78, 0x35fff4, 0xff42cc, amount);
  }
  const live100 = countLiveBurstParticles(full, active100, 11.5);
  for (const { t, amount } of fullPlan) {
    assert.equal(
      live100.get(t),
      amount,
      `density 1.0 must retain all ${amount} live particles from t=${t}`,
    );
  }

  // Density 0.5 (64 burst slots): two-bird swoop (32) + heart burst (20) = 52 particles
  const half = createAlebrijeStardust();
  const active50 = half.setDensity(0.5);
  const halfPlan = [
    { t: 20.0, amount: 16 },
    { t: 20.25, amount: 16 },
    { t: 20.5, amount: 20 },
  ];
  for (const { t, amount } of halfPlan) {
    half.update(t, t);
    half.burst(0, 22, -78, 0x35fff4, 0xff42cc, amount);
  }
  const live50 = countLiveBurstParticles(half, active50, 21.0);
  for (const { t, amount } of halfPlan) {
    assert.equal(
      live50.get(t),
      amount,
      `density 0.5 must retain all ${amount} live particles from t=${t}`,
    );
  }

  // Density 0.25 (32 burst slots): two-bird swoop (16 + 16 = 32 particles) fits without clipping
  const low = createAlebrijeStardust();
  const active25 = low.setDensity(0.25);
  const lowPlan = [
    { t: 30.0, amount: 16 },
    { t: 30.25, amount: 16 },
  ];
  for (const { t, amount } of lowPlan) {
    low.update(t, t);
    low.burst(0, 22, -78, 0x35fff4, 0xff42cc, amount);
  }
  const live25 = countLiveBurstParticles(low, active25, 31.0);
  for (const { t, amount } of lowPlan) {
    assert.equal(
      live25.get(t),
      amount,
      `density 0.25 must retain all ${amount} live particles from t=${t}`,
    );
  }
});

test('createAlebrijeStardust scales burst and trail vertices proportionally at low density without starving trails', () => {
  const eightBirds = Array.from({ length: 8 }, (_, i) => ({
    cx: i * 10,
    cy: 28,
    cz: -80 - i * 15,
    rx: 24,
    rz: 20,
    speed: 0.22,
    colA: 0x35fff4,
    colB: 0xff42cc,
  }));
  const stardust8 = createAlebrijeStardust(eightBirds);
  const trailAttr8 = stardust8.points.geometry.attributes.aTrail;
  assert.equal(trailAttr8.count, 320, '8 birds x 24 trails + 128 bursts = 320 vertices');

  const countModes = (attr, active) => {
    let bursts = 0;
    let trails = 0;
    const perBirdCounts = new Map();
    for (let i = 0; i < active; i++) {
      if (attr.array[i * 4 + 3] > 0.5) {
        bursts += 1;
      } else {
        trails += 1;
        const bird = attr.array[i * 4 + 2];
        perBirdCounts.set(bird, (perBirdCounts.get(bird) ?? 0) + 1);
      }
    }
    return { bursts, trails, perBirdCounts };
  };

  // At density = 0.25 (80 vertices): 32 burst slots (25%) + 48 trail slots (6 per bird across all 8 birds)
  const active25 = stardust8.setDensity(0.25);
  assert.equal(active25, 80);
  const stats25 = countModes(trailAttr8, active25);
  assert.equal(stats25.bursts, 32);
  assert.equal(stats25.trails, 48);
  assert.equal(stats25.perBirdCounts.size, 8);
  for (let b = 0; b < 8; b++) {
    assert.equal(
      stats25.perBirdCounts.get(b),
      6,
      `bird ${b} should retain 6 trail vertices at 0.25`,
    );
  }

  // At density = 0.14 (45 vertices): trail vertices remain non-zero across all 8 birds
  const active14 = stardust8.setDensity(0.14);
  const stats14 = countModes(trailAttr8, active14);
  assert.ok(stats14.trails > 0, 'trail vertices must remain non-zero at density = 0.14');
  assert.equal(stats14.perBirdCounts.size, 8, 'all 8 birds must retain trail vertices at 0.14');
  assert.ok(stats14.bursts > 0, 'burst vertices must remain non-zero at density = 0.14');
});

test('createFireworks.setDensity scales active bursts, drawRange, visibility, and skips spawns at density 0', () => {
  const fireworks = createFireworks();
  const { points } = fireworks;
  const { position, aTiming } = points.geometry.attributes;

  // Low density (0.25) -> 2 of 8 bursts = 112 vertices
  assert.equal(fireworks.setDensity(0.25), 2);
  assert.equal(points.geometry.drawRange.start, 0);
  assert.equal(points.geometry.drawRange.count, 2 * 56);
  assert.equal(points.visible, true);

  // Spawns wrap strictly within slots 0..1
  fireworks.spawn(1, 20, -30, 'festive', 1.0);
  assert.deepEqual(position.updateRanges, [{ start: 0, count: 56 * 3 }]);
  fireworks.spawn(2, 20, -30, 'warm', 1.0);
  assert.deepEqual(position.updateRanges, [{ start: 56 * 3, count: 56 * 3 }]);
  fireworks.spawn(3, 20, -30, 'crystal', 1.0);
  assert.deepEqual(position.updateRanges, [{ start: 0, count: 56 * 3 }]);

  // Density 0 hides points and skips both manual and ambient spawns without writing ranges
  assert.equal(fireworks.setDensity(0), 0);
  assert.equal(points.geometry.drawRange.count, 0);
  assert.equal(points.visible, false);

  const posVersionAtZero = position.version;
  const timVersionAtZero = aTiming.version;
  fireworks.spawn(5, 25, -40, 'confetti', 1.0);
  assert.equal(position.version, posVersionAtZero, 'manual spawn must be skipped at density 0');
  assert.equal(aTiming.version, timVersionAtZero);

  // Advance past 1.8s initial ambientTimer -> ambient spawn must also be skipped
  for (let f = 0; f < 150; f++) {
    fireworks.update(1 / 60);
  }
  assert.equal(position.version, posVersionAtZero, 'ambient spawn must be skipped at density 0');

  // Restoring density 1 restores all 8 bursts and visibility
  assert.equal(fireworks.setDensity(1), 8);
  assert.equal(points.geometry.drawRange.count, 8 * 56);
  assert.equal(points.visible, true);
});

test('src/world.js wires fireworks and npcSystem into applyParticleDensity() and initDistrict()', () => {
  const worldSrc = readFileSync(new URL('../src/world.js', import.meta.url), 'utf8');
  const densityMatch = worldSrc.match(/function applyParticleDensity\(\)\s*\{[\s\S]*?\n {2}\}/);
  assert.ok(densityMatch, 'expected applyParticleDensity() in src/world.js');
  assert.ok(
    densityMatch[0].includes('fireworks.setDensity(graphics.particleDensity);'),
    'applyParticleDensity() must call fireworks.setDensity(graphics.particleDensity)',
  );
  assert.ok(
    densityMatch[0].includes('npcSystem?.setDensity(graphics.particleDensity);'),
    'applyParticleDensity() must call npcSystem?.setDensity(graphics.particleDensity)',
  );

  const ensureNpcMatch = worldSrc.match(
    /const ensureNpcSystem = createSingleFlightLoader\([\s\S]*?\n {2}\);/,
  );
  assert.ok(ensureNpcMatch, 'expected ensureNpcSystem loader in src/world.js');
  assert.ok(
    ensureNpcMatch[0].includes('npcSystem.setDensity(getParticleDensity());'),
    'ensureNpcSystem must apply current particleDensity to npcSystem upon load',
  );

  const initMatch = worldSrc.match(/initDistrict\(\)\s*\{[\s\S]*?\n {4}\},/);
  assert.ok(initMatch, 'expected initDistrict() in src/world.js');
  assert.ok(
    initMatch[0].includes('districtSystems.init()'),
    'initDistrict() must trigger districtSystems.init() to load arrival district systems',
  );
  const syncNpcsMatch = worldSrc.match(/syncNpcs\(defs = npcDefs\)\s*\{[\s\S]*?\n {4}\},/);
  assert.ok(syncNpcsMatch, 'expected syncNpcs() in src/world.js');
  assert.ok(
    syncNpcsMatch[0].includes('districtSystems.syncNpcs()'),
    'syncNpcs() must trigger districtSystems.syncNpcs() to load and configure npcSystem',
  );
  assert.ok(
    worldSrc.includes('getParticleDensity: () => graphics.particleDensity'),
    'createDistrictSystemsLoader must read live graphics.particleDensity',
  );
});

test('createAlebrijeStardust decouples uBurstTime from uTime and tracks burst lifetime via hasActiveBurst()', () => {
  const stardust = createAlebrijeStardust();
  const mat = stardust.points.material;
  const { position, aTrail } = stardust.points.geometry.attributes;

  assert.ok('uBurstTime' in mat.uniforms, 'expected uBurstTime uniform on stardust ShaderMaterial');
  assert.ok(
    mat.vertexShader.includes('age=uBurstTime-aTrail.x'),
    'burst branch in vertex shader must compute age from uBurstTime',
  );
  assert.ok(
    mat.vertexShader.includes('tLag=uTime-lag'),
    'ambient trail branch in vertex shader must continue reading uTime',
  );

  assert.equal(stardust.hasActiveBurst(), false, 'hasActiveBurst must start false');

  // Single-argument update keeps uTime and uBurstTime synchronized
  stardust.update(5.0);
  assert.equal(mat.uniforms.uTime.value, 5.0);
  assert.equal(mat.uniforms.uBurstTime.value, 5.0);

  // Two-argument update decouples uBurstTime from frozen uTime
  stardust.update(5.0, 1.25);
  assert.equal(mat.uniforms.uTime.value, 5.0);
  assert.equal(mat.uniforms.uBurstTime.value, 1.25);

  const posV0 = position.version;
  stardust.burst(0, 24, -78, 0x35fff4, 0xff42cc, 16);
  assert.equal(position.version, posV0 + 1);
  assert.equal(aTrail.array[0], 1.25, 'burst spawnTime must be stamped with lastBurstTime');
  assert.equal(stardust.hasActiveBurst(), true, 'hasActiveBurst must be true after burst');

  // Advancing burstTime while uTime stays frozen keeps burst active until +2.7s
  stardust.update(5.0, 3.5);
  assert.equal(mat.uniforms.uTime.value, 5.0);
  assert.equal(mat.uniforms.uBurstTime.value, 3.5);
  assert.equal(stardust.hasActiveBurst(), true);
  assert.equal(position.version, posV0 + 1, 'update must perform zero VBO uploads');

  // Once burstTime reaches spawnTime + 2.7s (3.95s), hasActiveBurst becomes false
  stardust.update(5.0, 3.95);
  assert.equal(mat.uniforms.uTime.value, 5.0);
  assert.equal(mat.uniforms.uBurstTime.value, 3.95);
  assert.equal(stardust.hasActiveBurst(), false);
  assert.equal(position.version, posV0 + 1);
});

test('createAlebrijeStardust syncSwoops uploads up to 4 active or draining trailSwoop slots with zero VBO uploads', () => {
  const stardust = createAlebrijeStardust();
  const mat = stardust.points.material;
  const { position, aTrail } = stardust.points.geometry.attributes;

  for (let slot = 0; slot < 4; slot++) {
    assert.ok(`uSwoop${slot}Target` in mat.uniforms, `expected uSwoop${slot}Target uniform`);
    assert.ok(`uSwoop${slot}Meta` in mat.uniforms, `expected uSwoop${slot}Meta uniform`);
    assert.equal(mat.uniforms[`uSwoop${slot}Meta`].value.x, -1);
    assert.ok(
      mat.vertexShader.includes(`uSwoop${slot}Meta`),
      `vertex shader must check uSwoop${slot}Meta`,
    );
  }

  const posV0 = position.version;
  const trailV0 = aTrail.version;
  const mockFlock = [
    { swoop: { tx: 1, ty: 10, tz: -20, clearanceLift: 0.5, startTime: 2.0, duration: 5.0 } },
    {
      swoop: null,
      trailSwoop: { tx: 2, ty: 12, tz: -30, clearanceLift: 1.0, startTime: 1.0, duration: 4.5 },
    },
    { swoop: null, trailSwoop: null },
    { swoop: { tx: 3, ty: 14, tz: -40, clearanceLift: 0, startTime: 3.0, duration: 6.0 } },
    {
      swoop: null,
      trailSwoop: { tx: 4, ty: 16, tz: -50, clearanceLift: 2.0, startTime: 0.5, duration: 5.5 },
    },
    { swoop: { tx: 5, ty: 18, tz: -60, clearanceLift: 0, startTime: 4.0, duration: 5.0 } },
  ];

  stardust.syncSwoops(mockFlock);
  assert.equal(position.version, posV0, 'syncSwoops must not upload position VBO');
  assert.equal(aTrail.version, trailV0, 'syncSwoops must not upload aTrail VBO');

  assert.equal(mat.uniforms.uSwoop0Meta.value.x, 0);
  assert.equal(mat.uniforms.uSwoop1Meta.value.x, 1);
  assert.equal(mat.uniforms.uSwoop2Meta.value.x, 3);
  assert.equal(mat.uniforms.uSwoop3Meta.value.x, 4);
  assert.equal(mat.uniforms.uSwoop1Target.value.y, 12);
  assert.equal(mat.uniforms.uSwoop3Target.value.w, 2.0);

  // Clearing to 1 draining trail resets slots 1..3 back to -1
  stardust.syncSwoops([
    { swoop: null, trailSwoop: null },
    {
      swoop: null,
      trailSwoop: { tx: 2, ty: 12, tz: -30, clearanceLift: 1.0, startTime: 1.0, duration: 4.5 },
    },
  ]);
  assert.equal(mat.uniforms.uSwoop0Meta.value.x, 1);
  assert.equal(mat.uniforms.uSwoop1Meta.value.x, -1);
  assert.equal(mat.uniforms.uSwoop2Meta.value.x, -1);
  assert.equal(mat.uniforms.uSwoop3Meta.value.x, -1);
});

test('createFireworks spawn confetti uploads burst particles at avatar origin and respects zero density', () => {
  const fireworks = createFireworks();
  const geo = fireworks.points.geometry;
  const posAttr = geo.attributes.position;
  const colAttr = geo.attributes.color;
  const timingAttr = geo.attributes.aTiming;

  const posV0 = posAttr.version;
  fireworks.update(0.1, 1080);
  fireworks.spawn(4.2, 3.8, -9.1, 'confetti', 0.45);

  assert.ok(posAttr.version > posV0, 'confetti spawn must upload updated position VBO');
  assert.equal(geo.drawRange.count > 0, true, 'confetti spawn must have non-zero drawRange');
  // First 56 vertices belong to slot 0 at (4.2, 3.8, -9.1)
  assert.ok(Math.abs(posAttr.array[0] - 4.2) < 1e-4);
  assert.ok(Math.abs(posAttr.array[1] - 3.8) < 1e-4);
  assert.ok(Math.abs(posAttr.array[2] - -9.1) < 1e-4);
  assert.ok(Math.abs(timingAttr.array[0] - 0.1) < 1e-4, 'spawn start time matches elapsed clock');
  assert.ok(timingAttr.array[1] > 0, 'confetti lifetime must be positive');

  // Verify non-zero confetti palette color uploaded
  let maxRgb = 0;
  for (let i = 0; i < 56 * 3; i++) {
    if (colAttr.array[i] > maxRgb) maxRgb = colAttr.array[i];
  }
  assert.ok(maxRgb > 0.5, 'confetti particles must have visible RGB color');

  // Zero density disables rendering safely without throwing
  fireworks.setDensity(0);
  assert.equal(geo.drawRange.count, 0);
  assert.equal(fireworks.points.visible, false);
  assert.doesNotThrow(() => fireworks.spawn(1, 2, -3, 'confetti', 0.45));
});
