import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
import { createSoaringAlebrijes } from '../src/alebrijes.js';
import { applyAtmosphericFogShader } from '../src/atmospheric-fog-shader.js';
import { boneMat, cheekMat, eyeMat, pantsMat, shoeMat } from '../src/calavera.js';
import { contactShadowMat } from '../src/character-pbr-textures.js';
import { optimizeInstancingAsync } from '../src/city-batching.js';
import { buildExpansionOverlays, createRuntimeBenches } from '../src/expansion-overlays.js';
import {
  createAtmosphericFogUniforms,
  firmament,
  SHARED_ATMOSPHERIC_FOG_UNIFORMS,
  updateAtmosphericFogUniforms,
} from '../src/world.js';

test('src/world.js exports shared atmospheric fog uniforms with all 5 required keys', () => {
  assert.ok(SHARED_ATMOSPHERIC_FOG_UNIFORMS, 'expected SHARED_ATMOSPHERIC_FOG_UNIFORMS export');
  for (const key of [
    'uFogHeightBase',
    'uFogHeightFalloff',
    'uFogNearColor',
    'uFogHorizonColor',
    'uFogDensity',
  ]) {
    assert.ok(
      Object.hasOwn(SHARED_ATMOSPHERIC_FOG_UNIFORMS, key),
      `expected uniform ${key} in SHARED_ATMOSPHERIC_FOG_UNIFORMS`,
    );
  }
  assert.equal(typeof SHARED_ATMOSPHERIC_FOG_UNIFORMS.uFogHeightBase.value, 'number');
  assert.equal(typeof SHARED_ATMOSPHERIC_FOG_UNIFORMS.uFogHeightFalloff.value, 'number');
  assert.ok(SHARED_ATMOSPHERIC_FOG_UNIFORMS.uFogNearColor.value.isColor);
  assert.ok(SHARED_ATMOSPHERIC_FOG_UNIFORMS.uFogHorizonColor.value.isColor);
  assert.equal(typeof SHARED_ATMOSPHERIC_FOG_UNIFORMS.uFogDensity.value, 'number');
});

test('outdoor preset tunes deep indigo valley mist and firmament-matched orchid-magenta horizon color', () => {
  const sky = firmament();
  const skyHorizon = sky.material.uniforms.horizon.value;
  const skyHorizonGlow = sky.material.uniforms.horizonGlow.value;
  const outdoor = createAtmosphericFogUniforms('outdoor');

  assert.ok(
    outdoor.uFogHeightFalloff.value > 0,
    'outdoor preset must attenuate fog density with height',
  );
  assert.ok(
    outdoor.uFogHeightBase.value < 0,
    'outdoor height base should sit in the lower-city valley',
  );
  assert.equal(
    outdoor.uFogNearColor.value.getHex(),
    0x251858,
    'outdoor near mist should stay deep indigo',
  );

  // Horizon fog color should be brighter/warmer orchid-magenta than near indigo,
  // tracking firmament horizon (#5a2d8c) + horizonGlow (#d4378e) rather than dark #251858.
  assert.ok(
    outdoor.uFogHorizonColor.value.r > outdoor.uFogNearColor.value.r &&
      outdoor.uFogHorizonColor.value.b > outdoor.uFogNearColor.value.b,
    'outdoor horizon color should shift toward luminous orchid-magenta',
  );
  assert.ok(
    outdoor.uFogHorizonColor.value.r >= skyHorizon.r &&
      outdoor.uFogHorizonColor.value.r <= skyHorizonGlow.r,
    'outdoor horizon red channel should sit between firmament horizon and horizonGlow',
  );

  sky.material.uniforms.noiseLut?.value?.dispose?.();
  sky.geometry.dispose();
  sky.material.dispose();
});

test('shared fog uniforms smoothly interpolate across outdoor, cave, and tunnel moods alongside scene.fog', () => {
  const outdoor = createAtmosphericFogUniforms('outdoor');
  const cave = createAtmosphericFogUniforms('cave');
  const tunnel = createAtmosphericFogUniforms('tunnel');
  const uniforms = createAtmosphericFogUniforms('outdoor');
  const sceneFog = new THREE.FogExp2('#251858', 0.0024);

  // Mid-transition outdoor -> cave
  updateAtmosphericFogUniforms(uniforms, 'cave', 0.5, sceneFog);
  assert.ok(
    uniforms.uFogDensity.value > outdoor.uFogDensity.value &&
      uniforms.uFogDensity.value < cave.uFogDensity.value,
    'density should interpolate midway between outdoor and cave',
  );
  assert.ok(
    uniforms.uFogHeightFalloff.value > 0 &&
      uniforms.uFogHeightFalloff.value < outdoor.uFogHeightFalloff.value,
    'height falloff should interpolate midway toward flattened cave preset',
  );
  assert.ok(
    sceneFog.density > 0.0024 && sceneFog.density < 0.011,
    'scene.fog.density should interpolate alongside shared fog uniforms',
  );

  // Complete transition to cave: dense and optically enclosed (falloff == 0)
  for (let i = 0; i < 40; i++) {
    updateAtmosphericFogUniforms(uniforms, 'cave', 0.35, sceneFog);
  }
  assert.ok(Math.abs(uniforms.uFogDensity.value - cave.uFogDensity.value) < 1e-5);
  assert.ok(Math.abs(uniforms.uFogHeightFalloff.value) < 1e-5);
  assert.equal(uniforms.uFogNearColor.value.getHex(), cave.uFogNearColor.value.getHex());
  assert.equal(uniforms.uFogHorizonColor.value.getHex(), cave.uFogHorizonColor.value.getHex());
  assert.ok(Math.abs(sceneFog.density - 0.011) < 1e-5);

  // Transition cave -> tunnel: remains enclosed (falloff == 0) with tunnel density and color
  for (let i = 0; i < 40; i++) {
    updateAtmosphericFogUniforms(uniforms, 'tunnel', 0.35, sceneFog);
  }
  assert.ok(Math.abs(uniforms.uFogDensity.value - tunnel.uFogDensity.value) < 1e-5);
  assert.ok(Math.abs(uniforms.uFogHeightFalloff.value) < 1e-5);
  assert.equal(uniforms.uFogNearColor.value.getHex(), tunnel.uFogNearColor.value.getHex());
  assert.ok(Math.abs(sceneFog.density - 0.0085) < 1e-5);

  // Transition tunnel -> outdoor: restores height falloff and distinct near/horizon colors
  for (let i = 0; i < 40; i++) {
    updateAtmosphericFogUniforms(uniforms, 'outdoor', 0.35, sceneFog);
  }
  assert.ok(Math.abs(uniforms.uFogHeightFalloff.value - outdoor.uFogHeightFalloff.value) < 1e-5);
  assert.equal(uniforms.uFogNearColor.value.getHex(), outdoor.uFogNearColor.value.getHex());
  assert.equal(uniforms.uFogHorizonColor.value.getHex(), outdoor.uFogHorizonColor.value.getHex());
  assert.ok(Math.abs(uniforms.uFogDensity.value - 0.0024) < 1e-5);
  assert.ok(Math.abs(sceneFog.density - 0.0024) < 1e-5);

  // Optional densityOverride drives both uFogDensity and sceneFog.density in lockstep
  updateAtmosphericFogUniforms(uniforms, 'outdoor', 0.5, sceneFog, 0.0015);
  assert.ok(
    uniforms.uFogDensity.value < 0.0024 && uniforms.uFogDensity.value > 0.0015,
    'uFogDensity should smoothly interpolate toward vista densityOverride',
  );
  assert.ok(
    Math.abs(uniforms.uFogDensity.value - sceneFog.density) < 1e-12,
    'uFogDensity and scene.fog.density should track the exact same sightline override value',
  );
  for (let i = 0; i < 40; i++) {
    updateAtmosphericFogUniforms(uniforms, 'outdoor', 0.35, sceneFog, 0.0015);
  }
  assert.ok(Math.abs(uniforms.uFogDensity.value - 0.0015) < 1e-5);
  assert.ok(Math.abs(sceneFog.density - 0.0015) < 1e-5);
});

test('applyAtmosphericFogShader patches MeshStandardMaterial and MeshBasicMaterial, supports batching/instancing, is idempotent, and skips fog:false', () => {
  const uniforms = createAtmosphericFogUniforms('outdoor');

  for (const [label, mat, shaderLib] of [
    ['MeshStandardMaterial', new THREE.MeshStandardMaterial(), THREE.ShaderLib.standard],
    ['MeshBasicMaterial', new THREE.MeshBasicMaterial(), THREE.ShaderLib.basic],
  ]) {
    applyAtmosphericFogShader(mat, uniforms);
    const key1 = mat.customProgramCacheKey();
    assert.equal(key1, 'coco-atmospheric-fog-v1', `${label} cache key`);

    // Idempotent second call must not duplicate cache key or wrap again
    applyAtmosphericFogShader(mat, uniforms);
    assert.equal(mat.customProgramCacheKey(), key1, `${label} cache key should be idempotent`);

    const mockShader = {
      uniforms: {},
      vertexShader: shaderLib.vertexShader,
      fragmentShader: shaderLib.fragmentShader,
    };
    mat.onBeforeCompile(mockShader, null);

    assert.strictEqual(mockShader.uniforms.uFogHeightBase, uniforms.uFogHeightBase);
    assert.strictEqual(mockShader.uniforms.uFogHeightFalloff, uniforms.uFogHeightFalloff);
    assert.strictEqual(mockShader.uniforms.uFogNearColor, uniforms.uFogNearColor);
    assert.strictEqual(mockShader.uniforms.uFogHorizonColor, uniforms.uFogHorizonColor);
    assert.strictEqual(mockShader.uniforms.uFogDensity, uniforms.uFogDensity);

    assert.match(mockShader.vertexShader, /varying float vFogWorldY;/);
    assert.match(
      mockShader.vertexShader,
      /#ifdef USE_BATCHING\s+fogWorldPos = batchingMatrix \* fogWorldPos;/,
    );
    assert.match(
      mockShader.vertexShader,
      /#ifdef USE_INSTANCING\s+fogWorldPos = instanceMatrix \* fogWorldPos;/,
    );
    assert.match(mockShader.vertexShader, /vFogWorldY = fogWorldPos\.y;/);

    assert.doesNotMatch(
      mockShader.fragmentShader,
      /#include <fog_fragment>/,
      `${label} should replace #include <fog_fragment>`,
    );
    assert.match(mockShader.fragmentShader, /uFogHeightFalloff/);
    assert.match(mockShader.fragmentShader, /mix\( uFogNearColor, uFogHorizonColor/);
    mat.dispose();
  }

  // fog: false materials must remain untouched
  const unfogged = new THREE.MeshBasicMaterial({ fog: false });
  applyAtmosphericFogShader(unfogged, uniforms);
  assert.equal(unfogged.onBeforeCompile, THREE.Material.prototype.onBeforeCompile);
  assert.equal(unfogged.customProgramCacheKey, THREE.Material.prototype.customProgramCacheKey);
  unfogged.dispose();
});

test('optimizeInstancingAsync merges standard and emissive materials before applying atmospheric fog post-batching with bounded cache keys', async () => {
  const root = new THREE.Group();
  const geo = new THREE.BoxGeometry(1, 1, 1);

  const stdA = new THREE.MeshStandardMaterial({ color: 0xaa3366, roughness: 0.7 });
  const stdB = new THREE.MeshStandardMaterial({ color: 0x3366aa, roughness: 0.7 });
  const emA = new THREE.MeshStandardMaterial({
    color: 0xffaa22,
    emissive: 0xffaa22,
    emissiveIntensity: 1.5,
    roughness: 0.4,
  });
  const emB = new THREE.MeshStandardMaterial({
    color: 0x45fff4,
    emissive: 0x45fff4,
    emissiveIntensity: 1.2,
    roughness: 0.4,
  });
  const singleTransparent = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    transparent: true,
    opacity: 0.5,
  });

  const meshes = [
    new THREE.Mesh(geo, stdA),
    new THREE.Mesh(geo, stdB),
    new THREE.Mesh(geo, emA),
    new THREE.Mesh(geo, emB),
    new THREE.Mesh(geo, singleTransparent),
  ];
  meshes.forEach((m, i) => {
    m.position.set(i * 3, 0, 0);
    root.add(m);
  });

  await optimizeInstancingAsync(root, { frameBudgetMs: 100 });

  const batches = [];
  root.traverse((obj) => {
    if (obj.isBatchedMesh) batches.push(obj);
  });

  // stdA+stdB merged (1), emA+emB merged (1), singleTransparent standalone (1) => 3 batches
  assert.equal(
    batches.length,
    3,
    `expected 3 batches (2 merged + 1 standalone), got ${batches.length}`,
  );

  const cacheKeys = new Set();
  for (const batch of batches) {
    const key = batch.material.customProgramCacheKey();
    assert.ok(key.includes('coco-atmospheric-fog-v1'), `expected fog cache key on ${batch.name}`);
    cacheKeys.add(key);

    const mockShader = {
      uniforms: {},
      vertexShader: THREE.ShaderLib.standard.vertexShader,
      fragmentShader: THREE.ShaderLib.standard.fragmentShader,
    };
    batch.material.onBeforeCompile(mockShader, null);
    assert.strictEqual(
      mockShader.uniforms.uFogDensity,
      SHARED_ATMOSPHERIC_FOG_UNIFORMS.uFogDensity,
    );
    assert.match(mockShader.fragmentShader, /uFogHorizonColor/);
  }

  // Only 3 distinct bounded program cache keys: transparent fog + opaque triplanar|contact-ao|fog + emissive-vcolor|fog
  assert.deepEqual([...cacheKeys].sort(), [
    'city-batch-emissive-vcolor|coco-atmospheric-fog-v1',
    'city-triplanar-lut-v1|coco-contact-ao-wear-v1:world-terrace|coco-atmospheric-fog-v1',
    'coco-atmospheric-fog-v1',
  ]);

  for (const batch of batches) {
    batch.dispose();
    batch.material.dispose();
  }
  geo.dispose();
});

test('runtime materials apply atmospheric fog with stable cache keys while firmament stays excluded', () => {
  // Calavera + contact shadow shared materials
  for (const mat of [boneMat, cheekMat, pantsMat, eyeMat, shoeMat]) {
    assert.equal(
      mat.customProgramCacheKey(),
      'coco-atmospheric-fog-v1|fresnel-rim:char:420:2600:620',
    );
  }
  assert.equal(contactShadowMat.customProgramCacheKey(), 'coco-atmospheric-fog-v1');

  // Alebrijes compose alebrije-emissive-vcolor with atmospheric fog
  const alebrijeScene = new THREE.Scene();
  const flock = createSoaringAlebrijes(alebrijeScene);
  const alebrijeKeys = new Set();
  alebrijeScene.traverse((obj) => {
    if (obj.isInstancedMesh && obj.material) {
      alebrijeKeys.add(obj.material.customProgramCacheKey());
    }
  });
  assert.deepEqual(
    [...alebrijeKeys],
    ['alebrije-emissive-vcolor|coco-atmospheric-fog-v1|fresnel-rim:alebrije:340:2800:500'],
  );
  flock.dispose();

  // Expansion overlays + runtime benches
  const overlayScene = new THREE.Scene();
  const overlays = buildExpansionOverlays(overlayScene, [
    {
      id: 'fog-test-stair',
      kind: 'station-stair',
      bounds: [10, 14, 10, 16],
      z0: 0,
      z1: 3,
      axis: 'y',
      accent: '#ff968a',
    },
  ]);
  const overlayKeys = new Set();
  overlayScene.traverse((obj) => {
    if (obj.isMesh && obj.material) {
      overlayKeys.add(obj.material.customProgramCacheKey());
    }
  });
  assert.deepEqual([...overlayKeys].sort(), [
    'city-pbr-macro|coco-contact-ao-wear-v1:world-terrace:prim|coco-atmospheric-fog-v1|fresnel-rim:arch:270:3100:440',
    'overlay-batched-emissive-vcolor|city-pbr-macro|coco-contact-ao-wear-v1:world-terrace:prim|coco-atmospheric-fog-v1|fresnel-rim:arch:270:3100:440',
    'overlay-batched-emissive-vcolor|coco-atmospheric-fog-v1|fresnel-rim:arch:270:3100:440',
  ]);
  overlays.dispose();

  const benchScene = new THREE.Scene();
  const benches = createRuntimeBenches(benchScene, [
    { id: 'fog-bench', x: 0, north: 5, floor: 0, yaw: 0, runtime: true },
  ]);
  assert.ok(benches, 'expected runtime bench instance');
  benchScene.traverse((obj) => {
    if (obj.isInstancedMesh) {
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const mat of mats) {
        assert.equal(
          mat.customProgramCacheKey(),
          'coco-atmospheric-fog-v1|fresnel-rim:arch:270:3100:440',
        );
      }
    }
  });
  benches.dispose();

  // Sky dome firmament stays excluded from fogging
  const sky = firmament();
  assert.equal(sky.material.fog, false);
  assert.equal(sky.material.onBeforeCompile, THREE.Material.prototype.onBeforeCompile);
  sky.material.uniforms.noiseLut?.value?.dispose?.();
  sky.geometry.dispose();
  sky.material.dispose();
});
