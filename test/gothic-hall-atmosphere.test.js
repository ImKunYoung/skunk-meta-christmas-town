import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import * as THREE from 'three';
import {
  isEnclosedLocation,
  isGothicHallRegion,
  isGothicHallSpotKind,
} from '../shared/navigation-shared.js';
import { getZoneAtmospherePreset } from '../src/atmosphere-presets.js';
import {
  createAtmosphericFogUniforms,
  updateAtmosphericFogUniforms,
} from '../src/atmospheric-fog.js';
import {
  createCathedralReverbImpulse,
  createCocoAudio,
  resolveDistrictAmbientTheme,
  THEME_KEYS,
} from '../src/audio.js';
import {
  applyAltitudeFogToCity,
  createMoodAtmosphereController,
  FOG_DENSITY,
  resolveMoodFogTarget,
} from '../src/city-batching.js';
import {
  getDirectDitheringEnabled,
  getDirectDitherMaterialCount,
  setDirectDitheringEnabled,
} from '../src/direct-dithering.js';
import {
  buildGothicCastleModules,
  buildGothicCastleRuntime,
} from '../src/gothic-castle-modules.js';
import {
  createGothicHallCandles,
  deriveGothicHallZones,
  GOTHIC_CANDLE_LOD_HYSTERESIS,
} from '../src/gothic-hall-candles.js';
import { GRAPHICS_PRESETS } from '../src/graphics.js';
import { BLOOM_CONFIG, createPostProcessing } from '../src/world.js';

function createMockRenderer(pixelRatio = 1, width = 800, height = 600) {
  let pr = pixelRatio;
  let w = width;
  let h = height;
  return {
    getPixelRatio: () => pr,
    setPixelRatio: (next) => {
      pr = next;
    },
    getSize: (target) => target.set(w, h),
    setSize: (nextW, nextH) => {
      w = nextW;
      h = nextH;
    },
    capabilities: { isWebGL2: true },
  };
}

test('deriveGothicHallZones includes candlelit-hall and enclosed corridors while excluding open arcades and solid towers by default', () => {
  const zones = deriveGothicHallZones([
    {
      id: 'great-hall-nave',
      kind: 'ribbed-corridor',
      x: 40,
      north: 220,
      floor: 18,
      width: 8.5,
      length: 18,
      height: 7.2,
    },
    {
      id: 'candlelit-nave-defaults',
      kind: 'candlelit-hall',
      x: 0,
      north: 260,
      floor: 18.9,
    },
    {
      id: 'candlelit-nave-opted-out',
      kind: 'candlelit-hall',
      x: 12,
      north: 260,
      floor: 18.9,
      candles: false,
    },
    {
      id: 'open-viaduct',
      kind: 'ribbed-corridor',
      x: 0,
      north: 180,
      floor: 12,
      width: 4.4,
      length: 12,
      height: 4.8,
      openArcade: true,
    },
    {
      id: 'rampart-wall',
      kind: 'crenellated-parapet',
      x: 12,
      north: 200,
      floor: 18,
      length: 10,
      height: 1.5,
    },
    {
      id: 'solid-astronomy-tower',
      kind: 'clock-astronomy-tower',
      x: -20,
      north: 240,
      floor: 18,
      width: 6.4,
      shaftHeight: 10.8,
    },
    {
      id: 'solid-corner-turret',
      kind: 'conical-turret',
      x: -28,
      north: 240,
      floor: 18,
      radius: 3.2,
      shaftHeight: 14,
    },
    {
      id: 'hollow-astronomy-tower',
      kind: 'clock-astronomy-tower',
      x: -40,
      north: 240,
      floor: 18,
      width: 6.4,
      shaftHeight: 10.8,
      hall: true,
    },
    {
      id: 'hollow-corner-turret',
      kind: 'conical-turret',
      x: -48,
      north: 240,
      floor: 18,
      radius: 3.2,
      shaftHeight: 14,
      hall: true,
    },
  ]);

  assert.deepEqual(
    zones.map((z) => z.id),
    [
      'great-hall-nave',
      'candlelit-nave-defaults',
      'hollow-astronomy-tower',
      'hollow-corner-turret',
    ],
  );
  assert.equal(zones[1].width, 10.0);
  assert.equal(zones[1].length, 24.0);
  assert.equal(zones[1].height, 8.0);
  assert.ok(zones[0].candleCount >= 12 && zones[0].candleCount <= 48);
  assert.ok(zones[0].emberCount >= 24 && zones[0].emberCount <= 96);

  const district = JSON.parse(
    readFileSync(new URL('../shared/district.json', import.meta.url), 'utf8'),
  );
  const districtZones = deriveGothicHallZones(district.gothicModules);
  assert.deepEqual(
    districtZones.map((z) => z.id),
    ['gothic-candlelit-hall'],
  );
});

test('createGothicHallCandles uses 1 body + 1 flame InstancedMesh per hall zone with tight frustum-culled bounds', () => {
  const prevDither = getDirectDitheringEnabled();
  const ditherCountBefore = getDirectDitherMaterialCount();
  const candles = createGothicHallCandles([
    {
      id: 'hall-north',
      kind: 'gothic-hall',
      x: 0,
      north: 100,
      floor: 10,
      width: 10,
      length: 16,
      height: 7,
      candleCount: 28,
      emberCount: 56,
    },
    {
      id: 'hall-far-east',
      kind: 'gothic-hall',
      x: 340,
      north: 120,
      floor: 18,
      width: 8,
      length: 12,
      height: 6,
      candleCount: 20,
      emberCount: 40,
    },
  ]);

  try {
    assert.equal(candles.zones.length, 2);
    const instancedMeshes = [];
    const pointClouds = [];
    candles.group.traverse((obj) => {
      if (obj.isInstancedMesh) instancedMeshes.push(obj);
      if (obj.isPoints) pointClouds.push(obj);
    });

    // Strictly 1 body + 1 flame InstancedMesh per hall zone, plus 1 ember Points per zone
    assert.equal(instancedMeshes.length, 4);
    assert.equal(pointClouds.length, 2);

    for (const mesh of instancedMeshes) {
      assert.equal(mesh.frustumCulled, true, `${mesh.name} must keep frustumCulled = true`);
      assert.equal(mesh.castShadow, false, `${mesh.name} must not cast real-time shadows`);
      assert.equal(mesh.receiveShadow, false, `${mesh.name} must not receive shadows`);
      assert.ok(mesh.boundingSphere, `${mesh.name} must have a tight boundingSphere`);
      assert.ok(
        mesh.boundingSphere.radius > 1 && mesh.boundingSphere.radius < 20,
        `${mesh.name} boundingSphere radius should be tight around hall bounds, got ${mesh.boundingSphere.radius}`,
      );
    }
    for (const pts of pointClouds) {
      assert.equal(pts.frustumCulled, true, `${pts.name} must keep frustumCulled = true`);
      assert.ok(pts.geometry.boundingSphere, `${pts.name} must have a tight boundingSphere`);
    }

    // Candle materials enable tone mapping, atmospheric fog, direct dithering, and altitude fog
    const [northZone, eastZone] = candles.zones;
    const bodyMaterial = northZone.bodyMesh.material;
    const flameMaterial = northZone.flameMesh.material;
    const emberMaterial = northZone.emberPoints.material;

    assert.equal(bodyMaterial.toneMapped, true, 'bodyMaterial must keep toneMapped === true');
    assert.equal(flameMaterial.toneMapped, true, 'flameMaterial must enable toneMapped === true');
    assert.equal(
      bodyMaterial.userData?.atmosphericFogApplied,
      true,
      'bodyMaterial must apply atmospheric fog shader',
    );
    assert.equal(
      flameMaterial.userData?.atmosphericFogApplied,
      true,
      'flameMaterial must apply atmospheric fog shader',
    );
    assert.equal(
      flameMaterial.userData?.altitudeFogEmissive,
      true,
      'flameMaterial must mark altitudeFogEmissive === true',
    );
    assert.equal(
      getDirectDitherMaterialCount(),
      ditherCountBefore + 2,
      'bodyMaterial and flameMaterial must register with direct dithering',
    );

    setDirectDitheringEnabled(true);
    assert.equal(bodyMaterial.dithering, true, 'bodyMaterial must enable dithering when bloom off');
    assert.equal(
      flameMaterial.dithering,
      true,
      'flameMaterial must enable dithering when bloom off',
    );
    setDirectDitheringEnabled(false);
    assert.equal(
      bodyMaterial.dithering,
      false,
      'bodyMaterial must disable dithering when bloom on',
    );
    assert.equal(
      flameMaterial.dithering,
      false,
      'flameMaterial must disable dithering when bloom on',
    );

    const sharedAltitudeUniform = { value: 0.75 };
    const fogPatch = applyAltitudeFogToCity(candles.group, sharedAltitudeUniform);
    assert.equal(fogPatch.materialsPatched, 2, 'applyAltitudeFogToCity must patch body and flame');
    assert.equal(
      fogPatch.emissivePatched,
      2,
      'both candle materials must be classified as emissive for altitude fog',
    );
    for (const [label, mat, shaderLibKey] of [
      ['bodyMaterial', bodyMaterial, 'standard'],
      ['flameMaterial', flameMaterial, 'basic'],
    ]) {
      assert.equal(
        mat.userData?.altitudeFogShaderApplied,
        true,
        `${label} must have altitudeFogShaderApplied === true`,
      );
      const shader = {
        uniforms: {},
        vertexShader: THREE.ShaderLib[shaderLibKey].vertexShader,
        fragmentShader: THREE.ShaderLib[shaderLibKey].fragmentShader,
      };
      mat.onBeforeCompile(shader, null);
      assert.equal(
        shader.uniforms.uAltitudeFogStrength,
        sharedAltitudeUniform,
        `${label} must bind shared altitudeFogStrengthUniform`,
      );
      assert.ok(
        shader.fragmentShader.includes('atmosFogColor'),
        `${label} fragment shader must include atmospheric fog`,
      );
      assert.ok(
        shader.fragmentShader.includes('uAltitudeFogStrength') &&
          shader.fragmentShader.includes('cocoDensityScale'),
        `${label} fragment shader must fold altitude fog into atmospheric fog`,
      );
    }
    assert.equal(emberMaterial.userData?.atmosphericFogApplied, undefined);
    assert.equal(emberMaterial.userData?.altitudeFogShaderApplied, undefined);

    // Camera inside hall-north looking north sees hall-north and culls hall-far-east
    const camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.25, 400);
    camera.position.set(0, 11.6, -90);
    camera.lookAt(0, 13.5, -100);
    camera.updateMatrixWorld(true);
    const frustum = new THREE.Frustum().setFromProjectionMatrix(
      new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse),
    );
    candles.group.updateMatrixWorld(true);

    assert.equal(frustum.intersectsObject(northZone.bodyMesh), true);
    assert.equal(frustum.intersectsObject(northZone.flameMesh), true);
    assert.equal(frustum.intersectsObject(northZone.emberPoints), true);
    assert.equal(frustum.intersectsObject(eastZone.bodyMesh), false);
    assert.equal(frustum.intersectsObject(eastZone.flameMesh), false);
    assert.equal(frustum.intersectsObject(eastZone.emberPoints), false);

    // Stepping outside the hall and turning south (away from both halls) culls all hall candle meshes
    camera.position.set(0, 11.6, -70);
    camera.lookAt(0, 11.6, -40);
    camera.updateMatrixWorld(true);
    frustum.setFromProjectionMatrix(
      new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse),
    );
    assert.equal(frustum.intersectsObject(northZone.bodyMesh), false);
    assert.equal(frustum.intersectsObject(northZone.flameMesh), false);
    assert.equal(frustum.intersectsObject(northZone.emberPoints), false);

    candles.dispose();
    assert.equal(candles.zones.length, 0);
    assert.equal(
      getDirectDitherMaterialCount(),
      ditherCountBefore,
      'dispose must unregister both candle materials from direct dithering',
    );
    setDirectDitheringEnabled(true);
    assert.equal(
      bodyMaterial.dithering,
      false,
      'disposed bodyMaterial must not be mutated by later direct-dithering toggles',
    );
    assert.equal(
      flameMaterial.dithering,
      false,
      'disposed flameMaterial must not be mutated by later direct-dithering toggles',
    );
  } finally {
    candles.dispose();
    setDirectDitheringEnabled(prevDither);
  }
});

test('createGothicHallCandles scales with particleDensity and halts motion under reducedMotion', () => {
  const candles = createGothicHallCandles([
    {
      id: 'hall-test',
      kind: 'gothic-hall',
      x: 0,
      north: 50,
      floor: 0,
      width: 8,
      length: 12,
      height: 6,
      candleCount: 24,
      emberCount: 48,
    },
  ]);

  const zone = candles.zones[0];
  assert.equal(zone.bodyMesh.count, 24);
  assert.equal(zone.flameMesh.count, 24);
  assert.equal(zone.emberGeo.drawRange.count, 48);

  // Half particle density scales both candle instances and ember motes
  const half = candles.setDensity(0.5);
  assert.equal(half.candles, 12);
  assert.equal(half.embers, 24);
  assert.equal(zone.bodyMesh.count, 12);
  assert.equal(zone.flameMesh.count, 12);
  assert.equal(zone.emberGeo.drawRange.count, 24);

  // Zero density hides meshes cleanly
  const zero = candles.setDensity(0);
  assert.equal(zero.candles, 0);
  assert.equal(zero.embers, 0);
  assert.equal(zone.bodyMesh.visible, false);
  assert.equal(zone.flameMesh.visible, false);
  assert.equal(zone.emberPoints.visible, false);

  // Restore full density
  const full = candles.setDensity(1);
  assert.equal(full.candles, 24);
  assert.equal(full.embers, 48);
  assert.equal(zone.bodyMesh.visible, true);

  // Normal update advances candle bobbing, flame flicker, and ember shader time
  const bodyVersion0 = zone.bodyMesh.instanceMatrix.version;
  const flameVersion0 = zone.flameMesh.instanceMatrix.version;
  const yBefore = zone.bodyMesh.instanceMatrix.array[13];
  candles.update(1.25, { reducedMotion: false });
  assert.equal(zone.bodyMesh.instanceMatrix.version, bodyVersion0 + 1);
  assert.equal(zone.flameMesh.instanceMatrix.version, flameVersion0 + 1);
  assert.notEqual(zone.bodyMesh.instanceMatrix.array[13], yBefore);
  assert.ok(Math.abs(zone.emberPoints.material.uniforms.uTime.value - 1.25) < 1e-6);

  // Reduced motion halts bobbing, flame flicker, and ember drift completely
  const bodyVersionBeforeRm = zone.bodyMesh.instanceMatrix.version;
  const flameVersionBeforeRm = zone.flameMesh.instanceMatrix.version;
  const yFrozen = zone.bodyMesh.instanceMatrix.array[13];
  candles.update(4.5, { reducedMotion: true });
  assert.equal(zone.bodyMesh.instanceMatrix.version, bodyVersionBeforeRm);
  assert.equal(zone.flameMesh.instanceMatrix.version, flameVersionBeforeRm);
  assert.equal(zone.bodyMesh.instanceMatrix.array[13], yFrozen);
  assert.ok(Math.abs(zone.emberPoints.material.uniforms.uTime.value - 1.25) < 1e-6);

  candles.dispose();
});

test('Gothic hall mood classification, warm amber fog, lighting warmth, and adaptive bloom work and restore baseline cleanly', () => {
  assert.equal(isGothicHallRegion('Gothic Great Hall'), true);
  assert.equal(isGothicHallRegion('Cathedral Nave'), true);
  assert.equal(isGothicHallRegion('Salón Gótico del Castillo'), true);
  assert.equal(isGothicHallRegion('Salón de las Velas'), true);
  assert.equal(isGothicHallRegion('gothic-corridor'), true);
  assert.equal(isGothicHallRegion('Portal del Castillo'), false);
  assert.equal(isGothicHallRegion('Patio del Castillo'), false);
  assert.equal(isGothicHallRegion('Plaza of Memories'), false);
  assert.equal(isGothicHallRegion('Cenote Crystal Cave'), false);

  assert.equal(isGothicHallSpotKind('gothic_hall'), true);
  assert.equal(isGothicHallSpotKind('cathedral'), true);
  assert.equal(isGothicHallSpotKind('cafe'), false);

  assert.equal(isEnclosedLocation({ mood: 'gothic_hall' }), true);
  assert.equal(isEnclosedLocation({ regionName: 'Gothic Great Hall' }), true);
  assert.equal(isEnclosedLocation({ regionName: 'Salón de las Velas' }), true);
  assert.equal(isEnclosedLocation({ regionName: 'Portal del Castillo' }), false);
  assert.equal(isEnclosedLocation({ regionName: 'Patio del Castillo' }), false);
  assert.equal(isEnclosedLocation({ spotKind: 'gothic_hall' }), true);

  // Confirm src/hud-session.js maps Gothic hall regions & kinds to gothic_hall
  const hudSrc = readFileSync(new URL('../src/hud-session.js', import.meta.url), 'utf8');
  assert.match(hudSrc, /gothic_hall/, 'hud-session.js must map Gothic halls to gothic_hall mood');

  // Atmospheric fog uniforms and resolveMoodFogTarget shift to warm amber interior fog
  const fogUniforms = createAtmosphericFogUniforms('outdoor');
  const sceneFog = new THREE.FogExp2('#251858', 0.0024);
  updateAtmosphericFogUniforms(fogUniforms, 'gothic_hall', 1, sceneFog);
  assert.equal(sceneFog.color.getHex(), 0x3a2114);
  assert.ok(Math.abs(sceneFog.density - FOG_DENSITY.gothicHall) < 1e-6);
  assert.deepEqual(resolveMoodFogTarget({ mood: 'gothic_hall' }), {
    density: FOG_DENSITY.gothicHall,
    altitudeStrength: 0,
  });

  // Exiting restores outdoor fog cleanly
  updateAtmosphericFogUniforms(fogUniforms, 'outdoor', 1, sceneFog);
  assert.equal(sceneFog.color.getHex(), 0x251858);

  // Lighting warmth and adaptive UnrealBloomPass boost in gothic_hall and restore exact baseline on exit
  const hemiLight = new THREE.HemisphereLight('#c4a0f5', '#7e3b76', 1.14);
  const personalLight = new THREE.PointLight('#ffb652', 2.1, 16, 1.85);
  const renderer = createMockRenderer();
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.25, 500);
  const { bloomPass, dispose } = createPostProcessing(renderer, scene, camera);
  const controller = createMoodAtmosphereController({
    scene: { fog: sceneFog },
    hemiLight,
    personalLight,
    altitudeFogStrength: { value: 0 },
    updateAtmosphericFogUniforms,
    sharedFogUniforms: fogUniforms,
  });
  const cameraDir = new THREE.Vector3(0, 0, -1);
  const gothicPreset = getZoneAtmospherePreset('gothic_hall');
  const gothicBloom = gothicPreset.bloom;

  // Full gothic_hall mood uses preset-relative scaling rather than hardcoded ceilings
  const expectedStrength = BLOOM_CONFIG.strength * gothicBloom.strengthScale;
  const expectedRadius = BLOOM_CONFIG.radius * gothicBloom.radiusScale;
  const expectedThreshold = Math.max(
    gothicBloom.minThreshold,
    BLOOM_CONFIG.threshold + gothicBloom.thresholdOffset,
  );
  controller.step('gothic_hall', { floor: 0.9 }, cameraDir, 1, bloomPass, BLOOM_CONFIG);
  assert.ok(
    bloomPass.strength > BLOOM_CONFIG.strength &&
      Math.abs(bloomPass.strength - expectedStrength) < 1e-6,
    'gothic_hall must boost UnrealBloomPass strength relative to baseline',
  );
  assert.ok(
    bloomPass.radius > BLOOM_CONFIG.radius && Math.abs(bloomPass.radius - expectedRadius) < 1e-6,
    'gothic_hall must widen UnrealBloomPass radius relative to baseline',
  );
  assert.ok(
    bloomPass.threshold < BLOOM_CONFIG.threshold &&
      Math.abs(bloomPass.threshold - expectedThreshold) < 1e-6,
    'gothic_hall must lower UnrealBloomPass threshold relative to baseline',
  );
  assert.ok(hemiLight.color.r > hemiLight.color.b, 'hemiLight sky shifts to warm amber');
  assert.ok(
    hemiLight.intensity > 1.14 && hemiLight.intensity <= 1.25,
    `gothic_hall hemiLight intensity should be modestly boosted, got ${hemiLight.intensity}`,
  );
  assert.ok(
    personalLight.intensity > 2.1 && personalLight.intensity <= 2.65,
    `gothic_hall personalLight intensity should be capped to avoid glass specular bloom, got ${personalLight.intensity}`,
  );

  // Enclosed gothic_hall suppresses extra zoneFill even at deep floor elevations
  controller.step('gothic_hall', { floor: -4 }, cameraDir, 1, bloomPass, BLOOM_CONFIG, {
    enclosed: true,
  });
  assert.equal(
    hemiLight.intensity,
    gothicPreset.lights.hemiIntensity,
    'enclosed gothic_hall must not stack zoneFill onto preset hemiLight intensity',
  );
  assert.equal(
    personalLight.intensity,
    gothicPreset.lights.personalIntensity,
    'enclosed gothic_hall must not stack zoneFill onto preset personalLight intensity',
  );

  // Exiting back to outdoor restores exact baseline BLOOM_CONFIG and outdoor light parameters
  controller.step('outdoor', { floor: 0.9 }, cameraDir, 1, bloomPass, BLOOM_CONFIG);
  assert.equal(bloomPass.strength, BLOOM_CONFIG.strength);
  assert.equal(bloomPass.radius, BLOOM_CONFIG.radius);
  assert.equal(bloomPass.threshold, BLOOM_CONFIG.threshold);
  assert.equal(hemiLight.intensity, 1.14);
  assert.equal(personalLight.intensity, 2.1);
  assert.equal(personalLight.distance, 16);
  assert.equal(personalLight.decay, 1.85);

  dispose();
});

test('Gothic hall preset-relative bloom preserves medium vs high separation, keeps stained glass below threshold, and bounds candle bloom energy', () => {
  const hemiLight = new THREE.HemisphereLight('#c4a0f5', '#7e3b76', 1.14);
  const personalLight = new THREE.PointLight('#ffb652', 2.1, 16, 1.85);
  const controller = createMoodAtmosphereController({
    scene: { fog: new THREE.FogExp2('#251858', 0.0024) },
    hemiLight,
    personalLight,
    altitudeFogStrength: { value: 0 },
    updateAtmosphericFogUniforms: () => {},
    sharedFogUniforms: {},
  });
  const cameraDir = new THREE.Vector3(0, 0, -1);
  const gothicBloom = getZoneAtmospherePreset('gothic_hall').bloom;
  const highBloom = {
    strength: GRAPHICS_PRESETS.high.bloomStrength,
    radius: GRAPHICS_PRESETS.high.bloomRadius,
    threshold: GRAPHICS_PRESETS.high.bloomThreshold,
  };
  const mediumBloom = {
    strength: GRAPHICS_PRESETS.medium.bloomStrength,
    radius: GRAPHICS_PRESETS.medium.bloomRadius,
    threshold: GRAPHICS_PRESETS.medium.bloomThreshold,
  };

  controller.step('gothic_hall', { floor: 18.9 }, cameraDir, 1, highBloom, GRAPHICS_PRESETS.high, {
    enclosed: true,
  });
  controller.sync(mediumBloom, GRAPHICS_PRESETS.medium);

  assert.ok(
    Math.abs(highBloom.strength - GRAPHICS_PRESETS.high.bloomStrength * gothicBloom.strengthScale) <
      1e-6,
  );
  assert.ok(
    Math.abs(highBloom.radius - GRAPHICS_PRESETS.high.bloomRadius * gothicBloom.radiusScale) < 1e-6,
  );
  assert.ok(
    Math.abs(
      highBloom.threshold -
        Math.max(
          gothicBloom.minThreshold,
          GRAPHICS_PRESETS.high.bloomThreshold + gothicBloom.thresholdOffset,
        ),
    ) < 1e-6,
  );
  assert.ok(
    Math.abs(
      mediumBloom.strength - GRAPHICS_PRESETS.medium.bloomStrength * gothicBloom.strengthScale,
    ) < 1e-6,
  );
  assert.ok(
    Math.abs(mediumBloom.radius - GRAPHICS_PRESETS.medium.bloomRadius * gothicBloom.radiusScale) <
      1e-6,
  );
  assert.ok(
    Math.abs(
      mediumBloom.threshold -
        Math.max(
          gothicBloom.minThreshold,
          GRAPHICS_PRESETS.medium.bloomThreshold + gothicBloom.thresholdOffset,
        ),
    ) < 1e-6,
  );
  assert.ok(
    mediumBloom.threshold > highBloom.threshold,
    `expected medium indoor threshold (${mediumBloom.threshold}) > high (${highBloom.threshold})`,
  );
  assert.ok(
    mediumBloom.strength < highBloom.strength,
    `expected medium indoor strength (${mediumBloom.strength}) < high (${highBloom.strength})`,
  );
  assert.ok(
    mediumBloom.radius < highBloom.radius,
    `expected medium indoor radius (${mediumBloom.radius}) < high (${highBloom.radius})`,
  );
  assert.equal(gothicBloom.strengthScale > 1, true);

  // Verify stained-glass material stays below indoor bloom threshold even with indoor hemi + close personal light
  const built = buildGothicCastleModules(new THREE.Scene(), [
    {
      id: 'gold-stained-window',
      kind: 'stained-glass-window',
      x: 0,
      north: 20,
      floor: 18.9,
      glassColor: '#ffd27d',
      secondaryColor: '#ffd27d',
    },
  ]);
  let glassBatch = null;
  built.group.traverse((child) => {
    if (!glassBatch && child.material?.userData?.gothicBatchedEmissiveApplied) {
      glassBatch = child;
    }
  });
  assert.ok(glassBatch, 'expected stained-glass BatchedMesh with gothicBatchedEmissiveApplied');
  const glassMat = glassBatch.material;
  assert.ok(
    glassMat.emissiveIntensity < 1.1,
    `stained-glass emissiveIntensity should be moderated below 1.1, got ${glassMat.emissiveIntensity}`,
  );
  assert.ok(
    glassMat.roughness >= 0.4,
    `stained-glass roughness should be raised >= 0.4 to damp specular spikes, got ${glassMat.roughness}`,
  );

  const luminance = (c) => 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
  const goldLinear = new THREE.Color('#ffd27d');
  const goldLum = luminance(goldLinear);
  const emissiveLum = goldLum * glassMat.emissiveIntensity;
  const hemiAvgLum = 0.5 * (luminance(hemiLight.color) + luminance(hemiLight.groundColor));
  const hemiDiffuse = (goldLum / Math.PI) * hemiLight.intensity * hemiAvgLum;
  const closeDist = 1.5;
  const pointIrradiance =
    (personalLight.intensity / closeDist ** personalLight.decay) * luminance(personalLight.color);
  const pointDiffuse = (goldLum / Math.PI) * pointIrradiance;
  const alpha = glassMat.roughness * glassMat.roughness;
  const peakGgxD = 1 / (Math.PI * alpha * alpha);
  const pointSpec = 0.04 * 0.25 * peakGgxD * pointIrradiance;
  const worstCaseGlassLum = emissiveLum + hemiDiffuse + pointDiffuse + pointSpec;

  assert.ok(
    worstCaseGlassLum < highBloom.threshold,
    `warm-gold stained-glass luminance (${worstCaseGlassLum.toFixed(3)}) must stay below high indoor threshold (${highBloom.threshold})`,
  );
  assert.ok(
    worstCaseGlassLum < mediumBloom.threshold,
    `warm-gold stained-glass luminance (${worstCaseGlassLum.toFixed(3)}) must stay below medium indoor threshold (${mediumBloom.threshold})`,
  );
  built.dispose();

  // Floating candle flames (1.696 linear luminance) exceed indoor thresholds with bounded energy growth
  const candles = createGothicHallCandles([
    {
      id: 'hall-candle-check',
      kind: 'gothic-hall',
      x: 0,
      north: 50,
      floor: 0,
      width: 8,
      length: 12,
      height: 6,
    },
  ]);
  const flameLum = luminance(candles.zones[0].flameMesh.material.color);
  candles.dispose();
  assert.ok(Math.abs(flameLum - 1.696) < 0.005, `expected flame luminance ~1.696, got ${flameLum}`);
  assert.ok(flameLum > highBloom.threshold, 'candle flame must exceed high indoor bloom threshold');
  assert.ok(
    flameLum > mediumBloom.threshold,
    'candle flame must exceed medium indoor bloom threshold',
  );

  const smoothstep = (edge0, edge1, x) => {
    const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
    return t * t * (3 - 2 * t);
  };
  const outdoorHighEnergy =
    GRAPHICS_PRESETS.high.bloomStrength *
    smoothstep(
      GRAPHICS_PRESETS.high.bloomThreshold,
      GRAPHICS_PRESETS.high.bloomThreshold + BLOOM_CONFIG.smoothWidth,
      flameLum,
    );
  const indoorHighEnergy =
    highBloom.strength *
    smoothstep(highBloom.threshold, highBloom.threshold + BLOOM_CONFIG.smoothWidth, flameLum);
  const indoorMediumEnergy =
    mediumBloom.strength *
    smoothstep(mediumBloom.threshold, mediumBloom.threshold + BLOOM_CONFIG.smoothWidth, flameLum);
  const energyGrowth = indoorHighEnergy / outdoorHighEnergy;
  assert.ok(indoorMediumEnergy > 0, 'medium preset must still produce a visible candle halo');
  assert.ok(
    energyGrowth > 1 && energyGrowth < 7,
    `candle bloom energy growth (${energyGrowth.toFixed(2)}x) must stay well below legacy 11.7x`,
  );

  // Switching presets while inside a Gothic hall via controller.sync() updates bloom immediately
  const liveBloom = { ...highBloom };
  controller.step('gothic_hall', { floor: 18.9 }, cameraDir, 1, liveBloom, GRAPHICS_PRESETS.high, {
    enclosed: true,
  });
  assert.equal(liveBloom.threshold, highBloom.threshold);
  assert.equal(liveBloom.strength, highBloom.strength);
  assert.ok(hemiLight.color.r > hemiLight.color.b, 'gothic_hall controller shifts hemi sky warm');
  assert.ok(
    hemiLight.intensity > 1.14 && hemiLight.intensity <= 1.25,
    `gothic_hall controller hemiLight.intensity must stay <= 1.25, got ${hemiLight.intensity}`,
  );
  assert.ok(
    personalLight.intensity > 2.1 && personalLight.intensity <= 2.65,
    `gothic_hall controller personalLight.intensity must stay <= 2.65, got ${personalLight.intensity}`,
  );

  controller.sync(liveBloom, GRAPHICS_PRESETS.medium);
  assert.equal(liveBloom.threshold, mediumBloom.threshold);
  assert.equal(liveBloom.strength, mediumBloom.strength);

  // src/world.js delegates to createMoodAtmosphereController with no duplicated bloom override math
  const worldSrc = readFileSync(new URL('../src/world.js', import.meta.url), 'utf8');
  assert.doesNotMatch(worldSrc, /GOTHIC_HALL_BLOOM_CONFIG|function\s+applyMoodValues\b/);
  assert.match(worldSrc, /createMoodAtmosphereController/);
});

test('Gothic organ & choral theme maps castle halls without panteon_serenade fallback and cathedral reverb impulse has long stone tail', () => {
  assert.ok(
    THEME_KEYS.includes('gothic_cathedral'),
    'THEMES must include gothic_cathedral organ/choir theme',
  );
  assert.ok(
    THEME_KEYS.includes('wizarding_village'),
    'THEMES must include wizarding_village enchanted waltz theme',
  );

  // High-elevation Gothic castle halls and open-air courtyards must resolve to gothic_cathedral, never panteon_serenade
  for (const region of [
    'Gothic Great Hall',
    'Castle Hall',
    'Cathedral Nave',
    'Gran Salón Gótico',
    'Salón de las Velas',
    'Portal del Castillo',
    'Patio del Castillo',
    'gothic-corridor',
    'gothic-clock-tower',
  ]) {
    assert.equal(
      resolveDistrictAmbientTheme(region, 24),
      'gothic_cathedral',
      `expected "${region}" at elevation 24m to resolve to gothic_cathedral`,
    );
  }

  // West Wizarding Village regions resolve to wizarding_village instead of sky_carousel or plaza_fiesta
  for (const region of [
    'Portal del Callejón Mágico',
    'Callejón del Encanto',
    'Plaza del Caldero Estelar',
  ]) {
    assert.equal(
      resolveDistrictAmbientTheme(region, 8.1),
      'wizarding_village',
      `expected "${region}" at elevation 8.1m to resolve to wizarding_village`,
    );
  }

  // Existing outdoor Coco themes and high-elevation fallback remain intact
  assert.equal(resolveDistrictAmbientTheme('Plaza of Memories', 0), 'plaza_fiesta');
  assert.equal(resolveDistrictAmbientTheme('Marigold Bridge', 0), 'bridge_overture');
  assert.equal(resolveDistrictAmbientTheme('Cenote Crystal Cave', -4), 'cenote_mystic');
  assert.equal(resolveDistrictAmbientTheme('Unmapped Sky Peak', 20), 'panteon_serenade');

  // Cathedral impulse response generator produces a stereo 3.8s decaying buffer
  const sampleRate = 24_000;
  const fakeCtx = {
    sampleRate,
    createBuffer(channels, length, rate) {
      const channelData = Array.from({ length: channels }, () => new Float32Array(length));
      return {
        numberOfChannels: channels,
        length,
        sampleRate: rate,
        duration: length / rate,
        getChannelData: (ch) => channelData[ch],
      };
    },
  };
  const impulse = createCathedralReverbImpulse(fakeCtx);
  assert.equal(impulse.numberOfChannels, 2);
  assert.ok(impulse.duration >= 3.5, `expected cathedral impulse >= 3.5s, got ${impulse.duration}`);
  const ch0 = impulse.getChannelData(0);
  let earlyEnergy = 0;
  let lateEnergy = 0;
  for (let i = 0; i < Math.floor(sampleRate * 0.2); i++) earlyEnergy += ch0[i] * ch0[i];
  for (let i = ch0.length - Math.floor(sampleRate * 0.2); i < ch0.length; i++) {
    lateEnergy += ch0[i] * ch0[i];
  }
  assert.ok(earlyEnergy > lateEnergy && earlyEnergy > 0, 'cathedral impulse must decay smoothly');
});

test('createCocoAudio creates secondary cathedral ConvolverNode bus and crossfades wet sends smoothly on hall entry/exit', () => {
  const convolvers = [];
  const gainNodes = [];
  let now = 0;

  class MockParam {
    constructor(v = 0) {
      this.value = v;
      this.targets = [];
    }
    setValueAtTime(v) {
      this.value = v;
    }
    linearRampToValueAtTime(v) {
      this.value = v;
    }
    exponentialRampToValueAtTime(v) {
      this.value = v;
    }
    setTargetAtTime(target, startTime, constant) {
      this.value = target;
      this.targets.push({ target, startTime, constant });
    }
  }
  class MockNode {
    constructor(kind) {
      this.kind = kind;
      this.connections = new Set();
    }
    connect(dest) {
      this.connections.add(dest);
      return dest;
    }
    disconnect() {
      this.connections.clear();
    }
  }
  class MockGain extends MockNode {
    constructor() {
      super('GainNode');
      this.gain = new MockParam(1);
    }
  }
  class MockOsc extends MockNode {
    constructor() {
      super('OscillatorNode');
      this.type = 'sine';
      this.frequency = new MockParam(440);
    }
    start() {}
    stop() {}
  }

  class MockAudioContext {
    constructor() {
      this.state = 'running';
      this.sampleRate = 24_000;
      this.destination = new MockNode('Destination');
    }
    get currentTime() {
      return now;
    }
    resume() {
      this.state = 'running';
      return Promise.resolve();
    }
    createGain() {
      const g = new MockGain();
      gainNodes.push(g);
      return g;
    }
    createDynamicsCompressor() {
      const n = new MockNode('DynamicsCompressorNode');
      n.threshold = new MockParam(-12);
      n.knee = new MockParam(18);
      n.ratio = new MockParam(4);
      n.attack = new MockParam(0.01);
      n.release = new MockParam(0.2);
      return n;
    }
    createConvolver() {
      const c = new MockNode('ConvolverNode');
      c.buffer = null;
      convolvers.push(c);
      return c;
    }
    createStereoPanner() {
      const p = new MockNode('StereoPannerNode');
      p.pan = new MockParam(0);
      return p;
    }
    createBiquadFilter() {
      const f = new MockNode('BiquadFilterNode');
      f.type = 'lowpass';
      f.frequency = new MockParam(1000);
      f.Q = new MockParam(1);
      return f;
    }
    createOscillator() {
      return new MockOsc();
    }
    createBuffer(channels, length, rate) {
      const arr = Array.from({ length: channels }, () => new Float32Array(length));
      return {
        numberOfChannels: channels,
        length,
        sampleRate: rate,
        duration: length / rate,
        getChannelData: (ch) => arr[ch],
      };
    }
    createBufferSource() {
      const s = new MockNode('AudioBufferSourceNode');
      s.buffer = null;
      s.start = () => {};
      s.stop = () => {};
      return s;
    }
  }

  const prevWindow = globalThis.window;
  globalThis.window = { AudioContext: MockAudioContext };
  try {
    const audio = createCocoAudio();
    audio.unlock();
    // Outdoors: only the single open-air park convolver exists and cathedral mix is 0
    assert.equal(convolvers.length, 1);
    assert.equal(audio.cathedralReverbMix, 0);

    // Outdoor update keeps cathedral mix at 0 and does not spin up the cathedral convolver
    audio.update(0.1, { x: 0, north: 50, floor: 0, yaw: 0 }, []);
    assert.equal(convolvers.length, 1);
    assert.equal(audio.cathedralReverbMix, 0);

    // Open-air castle courtyards select gothic_cathedral theme without enabling indoor cathedral reverb
    now += 0.1;
    audio.update(
      0.1,
      { x: 800, north: 780, floor: 18.9, yaw: 0, regionName: 'Patio del Castillo' },
      [],
    );
    assert.equal(audio.activeTheme, 'gothic_cathedral');
    assert.equal(convolvers.length, 1);
    assert.equal(audio.cathedralReverbMix, 0);

    // Entering a Gothic hall region far from town speakers switches to gothic_cathedral theme,
    // initializes the secondary cathedral ConvolverNode bus, and smoothly ramps cathedral wet gain.
    const hallListener = {
      x: 800,
      north: 800,
      floor: 24,
      yaw: 0,
      regionName: 'Gothic Great Hall',
    };
    for (let step = 0; step < 12; step++) {
      now += 0.1;
      audio.update(0.1, hallListener, []);
    }
    assert.equal(
      convolvers.length,
      2,
      'secondary cathedral ConvolverNode must be created on entry',
    );
    assert.ok(convolvers[1].buffer?.duration >= 3.5, 'cathedral convolver must use cathedral IR');
    assert.equal(audio.activeTheme, 'gothic_cathedral');
    assert.ok(
      audio.cathedralReverbMix > 0.9,
      `expected cathedralReverbMix > 0.9 inside hall, got ${audio.cathedralReverbMix}`,
    );
    const cathedralSends = gainNodes.filter((g) => g.connections.has(convolvers[1]));
    assert.equal(cathedralSends.length, 2, 'expected BGM and SFX cathedral wet send GainNodes');
    const [bgmCathedralSend, sfxCathedralSend] = cathedralSends;
    assert.ok(bgmCathedralSend.gain.value > 0.2, 'BGM cathedral wet gain must rise inside hall');
    assert.ok(sfxCathedralSend.gain.value > 0.4, 'SFX cathedral wet gain must rise inside hall');

    // Exiting back to an outdoor plaza smoothly crossfades cathedral wet gain back down to 0
    const outdoorListener = { x: 0, north: 50, floor: 0, yaw: 0 };
    for (let step = 0; step < 35; step++) {
      now += 0.1;
      audio.update(0.1, outdoorListener, []);
    }
    assert.equal(audio.cathedralReverbMix, 0, 'exiting hall must return cathedralReverbMix to 0');
    assert.ok(
      bgmCathedralSend.gain.value < 1e-6,
      'BGM cathedral wet gain must return to 0 outdoors',
    );
    assert.ok(
      sfxCathedralSend.gain.value < 1e-6,
      'SFX cathedral wet gain must return to 0 outdoors',
    );
  } finally {
    if (prevWindow === undefined) delete globalThis.window;
    else globalThis.window = prevWindow;
  }
});

test('createGothicHallCandles gates matrix and particle updates by camera distance with hysteresis and handles density/reducedMotion transitions', () => {
  const candles = createGothicHallCandles([
    {
      id: 'hall-distant-gate',
      kind: 'gothic-hall',
      x: 0,
      north: 590,
      floor: 18,
      width: 10,
      length: 24,
      height: 8,
      candleCount: 48,
      emberCount: 96,
    },
  ]);

  const zone = candles.zones[0];
  const { center, radius } = zone.bodyMesh.boundingSphere;
  const cullDist = GRAPHICS_PRESETS.low.overlayCullDistance;
  const halfHyst = GOTHIC_CANDLE_LOD_HYSTERESIS * 0.5;

  // Camera beyond overlayCullDistance + radius + halfHysteresis culls the zone with 0 uploads
  const farCam = new THREE.Vector3(center.x, 1.65, center.z + cullDist + radius + halfHyst + 2);
  const bodyV0 = zone.bodyMesh.instanceMatrix.version;
  const flameV0 = zone.flameMesh.instanceMatrix.version;
  const uTime0 = zone.emberPoints.material.uniforms.uTime.value;
  candles.update(2.0, { reducedMotion: false, cameraPosition: farCam, cullDistance: cullDist });
  assert.equal(zone.bodyMesh.visible, false);
  assert.equal(zone.flameMesh.visible, false);
  assert.equal(zone.emberPoints.visible, false);
  assert.equal(zone.bodyMesh.instanceMatrix.version, bodyV0);
  assert.equal(zone.flameMesh.instanceMatrix.version, flameV0);
  assert.equal(zone.emberPoints.material.uniforms.uTime.value, uTime0);

  // Moving into the hysteresis band (between fromCull and toCull) keeps the zone culled
  const bandCam = new THREE.Vector3(center.x, 1.65, center.z + cullDist + radius);
  candles.update(3.0, { reducedMotion: false, cameraPosition: bandCam, cullDistance: cullDist });
  assert.equal(zone.bodyMesh.visible, false);
  assert.equal(zone.bodyMesh.instanceMatrix.version, bodyV0);
  assert.equal(zone.flameMesh.instanceMatrix.version, flameV0);

  // Growing density while culled defers pose uploads until re-entry
  candles.setDensity(0.25);
  candles.setDensity(1.0);
  assert.equal(zone.bodyMesh.visible, false);
  assert.equal(zone.bodyMesh.instanceMatrix.version, bodyV0);

  // Crossing inside overlayCullDistance + radius - halfHysteresis restores visibility and updates pose
  const nearCam = new THREE.Vector3(center.x, 1.65, center.z + cullDist + radius - halfHyst - 2);
  candles.update(4.0, { reducedMotion: false, cameraPosition: nearCam, cullDistance: cullDist });
  assert.equal(zone.bodyMesh.visible, true);
  assert.equal(zone.flameMesh.visible, true);
  assert.equal(zone.emberPoints.visible, true);
  assert.equal(zone.bodyMesh.instanceMatrix.version, bodyV0 + 1);
  assert.equal(zone.flameMesh.instanceMatrix.version, flameV0 + 1);
  assert.ok(Math.abs(zone.emberPoints.material.uniforms.uTime.value - 4.0) < 1e-6);

  // Retreating into the hysteresis band while visible keeps the zone visible
  candles.update(5.0, { reducedMotion: false, cameraPosition: bandCam, cullDistance: cullDist });
  assert.equal(zone.bodyMesh.visible, true);
  assert.equal(zone.bodyMesh.instanceMatrix.version, bodyV0 + 2);

  // Re-entering under reducedMotion immediately re-applies static pose once, then performs 0 writes
  candles.update(6.0, { reducedMotion: true, cameraPosition: farCam, cullDistance: cullDist });
  assert.equal(zone.bodyMesh.visible, false);
  const bodyBeforeReentry = zone.bodyMesh.instanceMatrix.version;
  candles.update(7.0, { reducedMotion: true, cameraPosition: nearCam, cullDistance: cullDist });
  assert.equal(zone.bodyMesh.visible, true);
  assert.equal(zone.bodyMesh.instanceMatrix.version, bodyBeforeReentry + 1);
  candles.update(8.0, { reducedMotion: true, cameraPosition: nearCam, cullDistance: cullDist });
  assert.equal(zone.bodyMesh.instanceMatrix.version, bodyBeforeReentry + 1);

  // Omitting cameraPosition un-culls and updates normally
  candles.update(9.0, { reducedMotion: false, cameraPosition: farCam, cullDistance: cullDist });
  assert.equal(zone.bodyMesh.visible, false);
  const bodyBeforeUnbounded = zone.bodyMesh.instanceMatrix.version;
  candles.update(10.0, { reducedMotion: false });
  assert.equal(zone.bodyMesh.visible, true);
  assert.equal(zone.bodyMesh.instanceMatrix.version, bodyBeforeUnbounded + 1);

  candles.dispose();
});

test('buildGothicCastleRuntime gates distant candle updates using cached updateLod state and explicit camera args', () => {
  const district = JSON.parse(
    readFileSync(new URL('../shared/district.json', import.meta.url), 'utf8'),
  );
  const scene = new THREE.Scene();
  const runtime = buildGothicCastleRuntime(scene, district.gothicModules);
  try {
    const candleGroup = runtime.group.children.find((c) => c.name === 'GothicHallCandles');
    assert.ok(candleGroup, 'expected GothicHallCandles group mounted under runtime.group');
    assert.equal(candleGroup.parent, runtime.group);
    const bodyMeshes = candleGroup.children.filter(
      (c) => c.isInstancedMesh && c.name.startsWith('gothic-hall-candles-body:'),
    );
    assert.ok(bodyMeshes.length >= 1, 'expected at least one gothic candle body InstancedMesh');

    const spawn = new THREE.Vector3(0, 1.65, -3);
    const v0 = bodyMeshes.map((m) => m.instanceMatrix.version);
    runtime.updateLod(spawn, GRAPHICS_PRESETS.high);
    runtime.updateCandles(1.5, false);
    assert.deepEqual(
      bodyMeshes.map((m) => m.instanceMatrix.version),
      v0,
      'gothic hall candles at 589m must skip GPU uploads at Plaza spawn',
    );
    for (const m of bodyMeshes) {
      assert.equal(m.visible, false);
    }

    // Explicit camera near hall restores visibility and advances versions
    const hallCenter = bodyMeshes[0].boundingSphere.center;
    runtime.updateCandles(2.5, false, hallCenter, GRAPHICS_PRESETS.high);
    assert.equal(bodyMeshes[0].visible, true);
    assert.equal(bodyMeshes[0].instanceMatrix.version, v0[0] + 1);
  } finally {
    runtime.dispose();
  }
});
