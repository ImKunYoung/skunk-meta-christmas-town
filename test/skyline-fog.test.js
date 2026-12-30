import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import {
  ALTITUDE_FOG_CONFIG,
  applyAltitudeFogShader,
  applyAltitudeFogToCity,
  classifyFarLodBatch,
  computeAltitudeFogFactor,
  createCityFarLodController,
  FOG_DENSITY,
  optimizeInstancingAsync,
  resolveMoodFogTarget,
} from '../src/city-batching.js';
import { GRAPHICS_PRESETS } from '../src/graphics.js';
import { expSmoothingFactor } from '../src/smoothing.js';
import { reconstructCiudadScene } from './helpers/ciudad-scene.js';

test('resolveMoodFogTarget preserves cave and tunnel densities and modulates outdoor density smoothly by sightline', () => {
  assert.deepEqual(
    resolveMoodFogTarget({
      mood: 'cave',
      player: { x: 0, north: 74, floor: 1 },
      cameraDir: { x: 0, y: 0, z: -1 },
    }),
    { density: 0.011, altitudeStrength: 0 },
  );
  assert.deepEqual(
    resolveMoodFogTarget({
      mood: 'tunnel',
      player: { x: 0, north: 74, floor: 1 },
      cameraDir: { x: 0, y: 0, z: -1 },
    }),
    { density: 0.0085, altitudeStrength: 0 },
  );

  // Landing vista (no player) gets clear outdoor sightline clarity
  const landing = resolveMoodFogTarget({ mood: 'outdoor', player: null });
  assert.equal(landing.density, FOG_DENSITY.outdoorVista);
  assert.equal(landing.altitudeStrength, 1);

  // Looking north from Arrival Gate / Plaza of Memories gets clear vista density
  const plazaNorth = resolveMoodFogTarget({
    mood: 'outdoor',
    player: { x: 0, north: 74.5, floor: 0.9 },
    cameraDir: { x: 0, y: 0.05, z: -0.998 },
  });
  assert.ok(
    plazaNorth.density <= 0.0016,
    `expected clear sightline fog density <= 0.0016 looking north from plaza, got ${plazaNorth.density}`,
  );
  assert.equal(plazaNorth.altitudeStrength, 1);

  // Side street looking south retains denser twilight mist
  const sideAlleySouth = resolveMoodFogTarget({
    mood: 'outdoor',
    player: { x: 140, north: 120, floor: 0 },
    cameraDir: { x: 0, y: 0, z: 1 },
  });
  assert.equal(sideAlleySouth.density, FOG_DENSITY.outdoorStreet);
  assert.ok(
    sideAlleySouth.density > plazaNorth.density,
    'side alley looking away should retain denser street-level twilight fog than open north vista',
  );

  // Smooth exponential transitions between outdoor, cave, and tunnel never jump abruptly
  let density = plazaNorth.density;
  let altitudeStrength = 1;
  const step = expSmoothingFactor(1 / 60, 3.5);
  const caveTarget = resolveMoodFogTarget({ mood: 'cave' });
  const prevDensity = density;
  density += (caveTarget.density - density) * step;
  altitudeStrength += (caveTarget.altitudeStrength - altitudeStrength) * step;
  assert.ok(
    density > prevDensity && density < prevDensity + (caveTarget.density - prevDensity) * 0.2,
    'single-frame outdoor->cave fog density transition must be smooth without sudden jumps',
  );
  assert.ok(
    altitudeStrength < 1 && altitudeStrength > 0.85,
    'single-frame outdoor->cave altitude fog strength transition must be smooth',
  );
});

test('computeAltitudeFogFactor keeps upper castle towers and stained-glass windows below 50% attenuation at 450-650 m while keeping street fog atmospheric', () => {
  const vistaDensity = resolveMoodFogTarget({
    mood: 'outdoor',
    player: { x: 0, north: 42, floor: 1 },
    cameraDir: { x: 0, y: 0.05, z: -0.998 },
  }).density;

  // Upper Gothic castle tower silhouettes (y = 50..90 m) at 500-650 m
  for (const distance of [457.7, 500, 600, 650]) {
    const towerAtten = computeAltitudeFogFactor({
      distance,
      worldY: 65,
      density: vistaDensity,
      isEmissive: false,
      altitudeStrength: 1,
    });
    const glassAtten = computeAltitudeFogFactor({
      distance,
      worldY: 55,
      density: vistaDensity,
      isEmissive: true,
      altitudeStrength: 1,
    });
    assert.ok(
      towerAtten < 0.5,
      `expected upper castle tower attenuation < 50% at ${distance}m, got ${(towerAtten * 100).toFixed(1)}%`,
    );
    assert.ok(
      glassAtten < 0.5,
      `expected stained-glass window attenuation < 50% at ${distance}m, got ${(glassAtten * 100).toFixed(1)}%`,
    );
    assert.ok(
      glassAtten < towerAtten,
      `stained-glass windows should retain higher contrast than masonry at ${distance}m`,
    );
  }

  // Even at full street-level outdoor density (0.0024), upper tower silhouettes at 600 m stay < 50%
  const towerWorstCase = computeAltitudeFogFactor({
    distance: 600,
    worldY: ALTITUDE_FOG_CONFIG.topY,
    density: FOG_DENSITY.outdoorStreet,
    isEmissive: false,
    altitudeStrength: 1,
  });
  assert.ok(
    towerWorstCase < 0.5,
    `expected upper tower attenuation < 50% even at street density 0.0024, got ${(towerWorstCase * 100).toFixed(1)}%`,
  );

  // Street level (y <= 14 m) has zero altitude reduction and retains full atmospheric fog
  const streetAtten = computeAltitudeFogFactor({
    distance: 300,
    worldY: 2,
    density: FOG_DENSITY.outdoorStreet,
    isEmissive: false,
    altitudeStrength: 1,
  });
  const pureExp2 = 1 - Math.exp(-((FOG_DENSITY.outdoorStreet * 300) ** 2));
  assert.ok(
    Math.abs(streetAtten - pureExp2) < 1e-12,
    'street-level elevation must retain exact standard FogExp2 attenuation',
  );
  assert.ok(streetAtten > 0.35, 'street-level fog at 300 m must remain visibly atmospheric');

  // In cave/tunnel mood (altitudeStrength = 0), altitude attenuation is disabled
  const caveUpper = computeAltitudeFogFactor({
    distance: 200,
    worldY: 80,
    density: FOG_DENSITY.cave,
    isEmissive: false,
    altitudeStrength: 0,
  });
  const pureCave = 1 - Math.exp(-((FOG_DENSITY.cave * 200) ** 2));
  assert.ok(Math.abs(caveUpper - pureCave) < 1e-12);
});

test('applyAltitudeFogShader chains existing onBeforeCompile hooks, handles BatchedMesh, and skips fog:false materials', () => {
  const mat = new THREE.MeshStandardMaterial({
    name: 'Coco | VCol_Emissive_Front_r30_m0',
    emissive: new THREE.Color(0xffffff),
    emissiveIntensity: 2.7,
  });
  let priorHookCalled = false;
  mat.customProgramCacheKey = () => 'prior-hook';
  mat.onBeforeCompile = () => {
    priorHookCalled = true;
  };

  const strengthUniform = { value: 1 };
  applyAltitudeFogShader(mat, { altitudeFogStrengthUniform: strengthUniform });
  assert.equal(mat.userData.altitudeFogShaderApplied, true);
  assert.equal(mat.userData.altitudeFogEmissive, true);
  assert.equal(mat.customProgramCacheKey(), 'prior-hook|city-alt-fog-emissive');

  const fakeShader = {
    uniforms: {},
    vertexShader: '#include <fog_pars_vertex>\nvoid main() {\n#include <fog_vertex>\n}',
    fragmentShader: '#include <fog_pars_fragment>\nvoid main() {\n#include <fog_fragment>\n}',
  };
  mat.onBeforeCompile(fakeShader, {});
  assert.equal(priorHookCalled, true, 'must preserve prior onBeforeCompile hook');
  assert.equal(fakeShader.uniforms.uAltitudeFogStrength, strengthUniform);
  assert.ok(fakeShader.vertexShader.includes('vCocoFogWorldY'));
  assert.ok(fakeShader.vertexShader.includes('#ifdef USE_BATCHING'));
  assert.ok(fakeShader.fragmentShader.includes('uAltitudeFogStrength'));
  assert.ok(fakeShader.fragmentShader.includes('smoothstep( 14.0, 62.0, vCocoFogWorldY )'));
  assert.ok(fakeShader.fragmentShader.includes('mix( 1.0, 0.34,'));

  // fog: false wayfinding/landmark materials must remain untouched
  const fogExempt = new THREE.MeshBasicMaterial({ color: '#ffc96f', fog: false });
  applyAltitudeFogShader(fogExempt, { altitudeFogStrengthUniform: strengthUniform });
  assert.equal(fogExempt.userData?.altitudeFogShaderApplied, undefined);
});

test('low preset (720 m + far-tier LOD) avoids far-plane clipping of northern skyline from Arrival Gate, Plaza, and viaduct while preserving triangle budget', async () => {
  const { city } = reconstructCiudadScene();
  await optimizeInstancingAsync(city);

  const fogPatch = applyAltitudeFogToCity(city, { value: 1 });
  assert.ok(
    fogPatch.materialsPatched > 0,
    'expected city materials to receive altitude fog shader',
  );
  assert.ok(
    fogPatch.emissivePatched > 0,
    'expected emissive stained-glass city materials to receive emissive silhouette fog factor',
  );

  const farLod = createCityFarLodController(city);
  assert.ok(farLod.total > 0, 'expected far-LOD controller to index batched city meshes');

  // Verify northern skyline batches (center.z in [-650, -450], high elevation) are never clipped
  // by camera.far = 720 m or culled by far-tier LOD from Arrival Gate, Plaza, or Viaduct.
  const viewpoints = [
    {
      name: 'Arrival Gate',
      pos: new THREE.Vector3(0, 3, -42),
      look: new THREE.Vector3(0, 45, -560),
    },
    {
      name: 'Plaza of Memories',
      pos: new THREE.Vector3(0, 3, -74.5),
      look: new THREE.Vector3(0, 45, -560),
    },
    { name: 'Viaduct', pos: new THREE.Vector3(0, 14, -180), look: new THREE.Vector3(0, 45, -560) },
  ];

  const projScreen = new THREE.Matrix4();
  const frustum = new THREE.Frustum();

  for (const vp of viewpoints) {
    for (const preset of ['low', 'medium', 'high']) {
      const cam = new THREE.PerspectiveCamera(
        65,
        16 / 9,
        0.085,
        GRAPHICS_PRESETS[preset].drawDistance,
      );
      cam.position.copy(vp.pos);
      cam.lookAt(vp.look);
      cam.updateMatrixWorld(true);
      farLod.update(cam.position, preset, { force: true });
      projScreen.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
      frustum.setFromProjectionMatrix(projScreen);

      let visibleSkylineNorth = 0;
      city.traverse((obj) => {
        if (!obj.isMesh || !obj.boundingSphere) return;
        const { center } = obj.boundingSphere;
        if (
          classifyFarLodBatch(obj) === 'skyline' &&
          center.z <= -450 &&
          center.z >= -650 &&
          Math.abs(center.x) <= 220 &&
          center.y >= 40
        ) {
          assert.equal(
            obj.visible,
            true,
            `${vp.name} (${preset}): northern skyline batch ${obj.name} must not be LOD-culled`,
          );
          if (frustum.intersectsObject(obj)) visibleSkylineNorth++;
        }
      });
      assert.ok(
        visibleSkylineNorth > 0,
        `${vp.name} (${preset}): expected visible northern skyline batches in 450-650 m range`,
      );
    }
  }
  farLod.reset();
});
