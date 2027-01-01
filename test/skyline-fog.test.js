import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import {
  createAtmosphericFogUniforms,
  updateAtmosphericFogUniforms,
} from '../src/atmospheric-fog.js';
import { applyAtmosphericFogShader } from '../src/atmospheric-fog-shader.js';
import {
  ALTITUDE_FOG_CONFIG,
  applyAltitudeFogShader,
  applyAltitudeFogToCity,
  classifyFarLodBatch,
  createCityFarLodController,
  createMoodAtmosphereController,
  FOG_DENSITY,
  optimizeInstancingAsync,
  resolveMoodFogTarget,
} from '../src/city-batching.js';
import { applyPbrWorldSpaceShader } from '../src/city-pbr.js';
import { buildExpansionOverlays } from '../src/expansion-overlays.js';
import { applyFresnelRimShader } from '../src/fresnel-rim.js';
import { buildGothicCastleModules } from '../src/gothic-castle-modules.js';
import { GRAPHICS_PRESETS } from '../src/graphics.js';
import { expSmoothingFactor } from '../src/smoothing.js';
import { firmament } from '../src/world.js';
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

function smoothstep(edge0, edge1, x) {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

function computeAltitudeFogFactor({
  distance,
  worldY,
  density,
  isEmissive = false,
  altitudeStrength = 1,
}) {
  if (!Number.isFinite(distance) || distance <= 0 || !Number.isFinite(density) || density <= 0) {
    return 0;
  }
  const strength = Math.max(
    0,
    Math.min(1, Number.isFinite(altitudeStrength) ? altitudeStrength : 0),
  );
  const heightT = smoothstep(ALTITUDE_FOG_CONFIG.baseY, ALTITUDE_FOG_CONFIG.topY, worldY);
  const minScale = isEmissive
    ? ALTITUDE_FOG_CONFIG.emissiveMinDensityScale
    : ALTITUDE_FOG_CONFIG.towerMinDensityScale;
  const densityScale = 1 + (minScale - 1) * heightT * strength;
  const effectiveDensity = density * densityScale;
  const depthTerm = effectiveDensity * distance;
  return 1 - Math.exp(-(depthTerm * depthTerm));
}

test('altitude fog shader math keeps upper castle towers and stained-glass windows below 50% attenuation at 450-650 m while keeping street fog atmospheric', () => {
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
  assert.ok(
    fakeShader.fragmentShader.includes(
      `mix( 1.0, ${ALTITUDE_FOG_CONFIG.emissiveMinDensityScale.toFixed(2)},`,
    ),
  );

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

test('createMoodAtmosphereController pipes resolveMoodFogTarget sightline density into uFogDensity and scene.fog.density in lockstep', () => {
  const scene = new THREE.Scene();
  scene.fog = new THREE.FogExp2('#251858', FOG_DENSITY.outdoorStreet);
  const hemiLight = new THREE.HemisphereLight('#c4a0f5', '#7e3b76', 1.14);
  const personalLight = new THREE.PointLight('#ffb652', 2.1, 16, 1.85);
  const altitudeFogStrength = { value: 1 };
  const sharedFogUniforms = createAtmosphericFogUniforms('outdoor');

  const controller = createMoodAtmosphereController({
    scene,
    hemiLight,
    personalLight,
    altitudeFogStrength,
    updateAtmosphericFogUniforms,
    sharedFogUniforms,
  });

  // Looking north from Plaza of Memories smoothly drops uFogDensity toward vista clarity (0.0015)
  const plazaPlayer = { x: 0, north: 74.5, floor: 0.9 };
  const northDir = { x: 0, y: 0.05, z: -0.998 };
  const vistaTarget = resolveMoodFogTarget({
    mood: 'outdoor',
    player: plazaPlayer,
    cameraDir: northDir,
  });
  for (let i = 0; i < 40; i++) {
    controller.step('outdoor', plazaPlayer, northDir, 0.35, null, GRAPHICS_PRESETS.high);
  }
  assert.ok(
    Math.abs(sharedFogUniforms.uFogDensity.value - vistaTarget.density) < 1e-5,
    `expected uFogDensity to converge to vista ${vistaTarget.density}, got ${sharedFogUniforms.uFogDensity.value}`,
  );
  assert.ok(
    Math.abs(sharedFogUniforms.uFogDensity.value - scene.fog.density) < 1e-12,
    'uFogDensity and scene.fog.density must match in outdoor vista',
  );
  assert.ok(Math.abs(altitudeFogStrength.value - 1) < 1e-5);

  // Side street looking south raises uFogDensity back toward street mist (0.0024)
  const alleyPlayer = { x: 140, north: 120, floor: 0 };
  const southDir = { x: 0, y: 0, z: 1 };
  for (let i = 0; i < 40; i++) {
    controller.step('outdoor', alleyPlayer, southDir, 0.35, null, GRAPHICS_PRESETS.high);
  }
  assert.ok(Math.abs(sharedFogUniforms.uFogDensity.value - FOG_DENSITY.outdoorStreet) < 1e-5);
  assert.ok(Math.abs(sharedFogUniforms.uFogDensity.value - scene.fog.density) < 1e-12);

  // Entering cave disables altitude attenuation and flattens height falloff
  for (let i = 0; i < 40; i++) {
    controller.step('cave', alleyPlayer, southDir, 0.35, null, GRAPHICS_PRESETS.high);
  }
  assert.ok(Math.abs(sharedFogUniforms.uFogDensity.value - FOG_DENSITY.cave) < 1e-5);
  assert.ok(Math.abs(scene.fog.density - FOG_DENSITY.cave) < 1e-5);
  assert.ok(Math.abs(altitudeFogStrength.value) < 1e-5);
  assert.ok(Math.abs(sharedFogUniforms.uFogHeightFalloff.value) < 1e-5);
});

test('composed applyAtmosphericFogShader + applyAltitudeFogShader patches ciudad.glb, expansion overlays, and Gothic castle identically while keeping firmament excluded', async () => {
  const sharedFogUniforms = createAtmosphericFogUniforms('outdoor');
  const strengthUniform = { value: 1 };

  // 1. Verify full shader hook chaining: PBR world-space -> atmospheric fog -> Fresnel rim -> altitude fog
  const chainedMat = new THREE.MeshStandardMaterial({ color: 0x5a5d6e, roughness: 0.8 });
  applyPbrWorldSpaceShader(chainedMat);
  applyAtmosphericFogShader(chainedMat, sharedFogUniforms);
  applyFresnelRimShader(chainedMat);
  applyAltitudeFogShader(chainedMat, { altitudeFogStrengthUniform: strengthUniform });
  const chainedKey = chainedMat.customProgramCacheKey();
  assert.ok(chainedKey.includes('city-pbr-macro'));
  assert.ok(chainedKey.includes('coco-atmospheric-fog-v1'));
  assert.ok(chainedKey.includes('fresnel-rim:'));
  assert.ok(chainedKey.endsWith('|city-alt-fog-tower'));

  const compileComposed = (mat) => {
    const shader = {
      uniforms: {},
      vertexShader: THREE.ShaderLib.standard.vertexShader,
      fragmentShader: THREE.ShaderLib.standard.fragmentShader,
    };
    mat.onBeforeCompile(shader, null);
    return shader;
  };

  const chainedShader = compileComposed(chainedMat);
  assert.strictEqual(chainedShader.uniforms.uFogDensity, sharedFogUniforms.uFogDensity);
  assert.strictEqual(chainedShader.uniforms.uAltitudeFogStrength, strengthUniform);
  assert.match(
    chainedShader.fragmentShader,
    /float cocoDensityScale = mix\( 1\.0, 0\.56, cocoHeightT \* uAltitudeFogStrength \);/,
  );
  assert.match(
    chainedShader.fragmentShader,
    /float fogEffectiveDensity = uFogDensity \* mix\( 0\.78, 1\.0, fogHeightWeight \) \* cocoDensityScale;/,
  );
  chainedMat.dispose();

  // 2. Verify ciudad.glb, expansion overlays, and Gothic castle modules all receive identical composed patching
  const { city } = reconstructCiudadScene();
  await optimizeInstancingAsync(city);
  const cityPatch = applyAltitudeFogToCity(city, strengthUniform);
  assert.ok(cityPatch.materialsPatched > 0);

  const overlayScene = new THREE.Scene();
  const overlays = buildExpansionOverlays(overlayScene, [
    {
      id: 'skyline-fog-overlay',
      kind: 'station-stair',
      bounds: [10, 14, 10, 16],
      z0: 18,
      z1: 24,
      axis: 'y',
      accent: '#ff968a',
    },
  ]);
  const overlayPatch = applyAltitudeFogToCity(overlays.group, strengthUniform);
  assert.ok(overlayPatch.materialsPatched > 0, 'expansion overlays must receive altitude fog');

  const gothicScene = new THREE.Scene();
  const gothic = buildGothicCastleModules(gothicScene, [
    {
      id: 'skyline-fog-turret',
      kind: 'conical-turret',
      x: 0,
      north: 520,
      floor: 36,
      radius: 4.5,
      shaftHeight: 28,
      spireHeight: 16,
    },
    {
      id: 'skyline-fog-glass',
      kind: 'stained-glass-window',
      x: 0,
      north: 520,
      floor: 48,
      width: 3.6,
      height: 6.4,
    },
  ]);
  const gothicPatch = applyAltitudeFogToCity(gothic.group, strengthUniform);
  assert.ok(gothicPatch.materialsPatched > 0, 'Gothic castle modules must receive altitude fog');
  assert.ok(
    gothicPatch.emissivePatched > 0,
    'Gothic stained-glass materials must receive emissive altitude fog scale',
  );

  const assertComposedFogParity = (root, label) => {
    const visited = new Set();
    let checked = 0;
    root.traverse((obj) => {
      if (!obj.isMesh || !obj.material) return;
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const mat of mats) {
        if (!mat || mat.fog === false || visited.has(mat)) continue;
        visited.add(mat);
        assert.equal(mat.userData?.atmosphericFogApplied, true, `${label} missing atmospheric fog`);
        assert.equal(mat.userData?.altitudeFogShaderApplied, true, `${label} missing altitude fog`);
        const expectedScale = (
          mat.userData.altitudeFogEmissive
            ? ALTITUDE_FOG_CONFIG.emissiveMinDensityScale
            : ALTITUDE_FOG_CONFIG.towerMinDensityScale
        ).toFixed(2);
        const compiled = compileComposed(mat);
        assert.strictEqual(compiled.uniforms.uAltitudeFogStrength, strengthUniform);
        assert.ok(
          compiled.fragmentShader.includes(
            `float cocoDensityScale = mix( 1.0, ${expectedScale}, cocoHeightT * uAltitudeFogStrength );`,
          ),
          `${label} should fold cocoDensityScale (${expectedScale}) into composed shader`,
        );
        assert.ok(
          compiled.fragmentShader.includes(
            'float fogEffectiveDensity = uFogDensity * mix( 0.78, 1.0, fogHeightWeight ) * cocoDensityScale;',
          ),
          `${label} should share identical composed fogEffectiveDensity formula`,
        );
        checked++;
      }
    });
    assert.ok(checked > 0, `${label} expected at least one patched material`);
  };

  assertComposedFogParity(city, 'ciudad.glb');
  assertComposedFogParity(overlays.group, 'expansion-overlays');
  assertComposedFogParity(gothic.group, 'gothic-castle-modules');

  // 3. Verify composed attenuation stays < 50% for upper towers/glass at 450-650 m while keeping horizon depth
  const composedFactor = (uFogDensity, worldY, distance, isEmissive) => {
    const heightAbove = Math.max(0, worldY - -1.5);
    const heightWeight = Math.exp(-heightAbove * 0.065);
    const floorMix = 0.78 + (1 - 0.78) * heightWeight;
    const t = Math.max(
      0,
      Math.min(
        1,
        (worldY - ALTITUDE_FOG_CONFIG.baseY) /
          (ALTITUDE_FOG_CONFIG.topY - ALTITUDE_FOG_CONFIG.baseY),
      ),
    );
    const smoothT = t * t * (3 - 2 * t);
    const minScale = isEmissive
      ? ALTITUDE_FOG_CONFIG.emissiveMinDensityScale
      : ALTITUDE_FOG_CONFIG.towerMinDensityScale;
    const cocoScale = 1 + (minScale - 1) * smoothT;
    const eff = uFogDensity * floorMix * cocoScale;
    return 1 - Math.exp(-((eff * distance) ** 2));
  };
  for (const distance of [450, 550, 650]) {
    for (const density of [FOG_DENSITY.outdoorVista, FOG_DENSITY.outdoorStreet]) {
      const towerFog = composedFactor(density, 65, distance, false);
      const glassFog = composedFactor(density, 65, distance, true);
      assert.ok(towerFog < 0.5, `tower fog at ${distance}m (d=${density}) must stay < 50%`);
      assert.ok(glassFog < 0.5, `glass fog at ${distance}m (d=${density}) must stay < 50%`);
      assert.ok(glassFog < towerFog, `glass must retain higher contrast than masonry`);
    }
    assert.ok(
      composedFactor(FOG_DENSITY.outdoorVista, 65, distance, false) > 0.08,
      `upper towers at ${distance}m should retain natural horizon depth (>8%)`,
    );
  }

  // 4. Firmament (fog: false) remains excluded from both atmospheric and altitude fog
  const sky = firmament();
  const skyPatch = applyAltitudeFogToCity(sky, strengthUniform);
  assert.equal(skyPatch.materialsPatched, 0);
  assert.equal(sky.material.userData?.altitudeFogShaderApplied, undefined);
  assert.equal(sky.material.userData?.atmosphericFogApplied, undefined);
  sky.material.uniforms.noiseLut?.value?.dispose?.();
  sky.geometry.dispose();
  sky.material.dispose();

  overlays.dispose();
  gothic.dispose();
});
