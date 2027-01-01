import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import * as THREE from 'three';
import { regionAt } from '../shared/navigation.js';
import { isEnclosedLocation, isGothicHallRegion } from '../shared/navigation-shared.js';
import {
  BASELINE_ATMOSPHERE,
  createZonePresetHysteresis,
  getZoneAtmospherePreset,
  isZoneAtmospherePreset,
  PARTICLE_EMITTER_KEYS,
  resolveZoneAtmospherePreset,
  SKY_UNIFORM_KEYS,
  ZONE_ATMOSPHERE_PRESET_KEYS,
  ZONE_ATMOSPHERE_PRESETS,
} from '../src/atmosphere-presets.js';
import {
  createAtmosphericFogUniforms,
  updateAtmosphericFogUniforms,
} from '../src/atmospheric-fog.js';
import { resolveDistrictAmbientTheme, THEME_KEYS } from '../src/audio.js';
import { createMoodAtmosphereController } from '../src/city-batching.js';
import { GRAPHICS_PRESETS, scaleParticleCount } from '../src/graphics.js';
import {
  createFireworks,
  createFountainSparkles,
  createSkyLanterns,
  createWonderlandFireflies,
} from '../src/particles.js';
import { expSmoothingFactor } from '../src/smoothing.js';
import { driftingPetals, firmament } from '../src/world.js';

const district = JSON.parse(
  readFileSync(new URL('../shared/district.json', import.meta.url), 'utf8'),
);

test('ZONE_ATMOSPHERE_PRESETS covers all 10 district audio themes plus cave, tunnel, and gothic_hall', () => {
  assert.ok(THEME_KEYS.includes('wizarding_village'), 'THEME_KEYS must include wizarding_village');
  assert.ok(
    ZONE_ATMOSPHERE_PRESET_KEYS.includes('wizarding_village'),
    'ZONE_ATMOSPHERE_PRESET_KEYS must include wizarding_village',
  );
  assert.equal(ZONE_ATMOSPHERE_PRESETS.wizarding_village.enclosed, false);
  for (const theme of THEME_KEYS) {
    assert.ok(
      isZoneAtmospherePreset(theme),
      `expected atmosphere preset for district audio theme "${theme}"`,
    );
  }
  for (const enclosed of ['cave', 'tunnel', 'gothic_hall']) {
    assert.ok(
      isZoneAtmospherePreset(enclosed),
      `expected enclosed atmosphere preset "${enclosed}"`,
    );
    assert.equal(ZONE_ATMOSPHERE_PRESETS[enclosed].enclosed, true);
  }

  for (const key of ZONE_ATMOSPHERE_PRESET_KEYS) {
    const p = ZONE_ATMOSPHERE_PRESETS[key];
    assert.equal(p.id, key);
    assert.ok(Number.isFinite(p.exposure) && p.exposure > 0.5 && p.exposure < 1.5);
    assert.ok(
      Number.isFinite(p.environmentIntensityScale) && p.environmentIntensityScale > 0,
      `preset ${key} environmentIntensityScale must be positive`,
    );
    assert.ok(Object.isFrozen(p.lights), `preset ${key}.lights must be frozen`);
    for (const colorKey of ['hemiSkyColor', 'hemiGroundColor', 'personalColor']) {
      assert.ok(
        Number.isInteger(p.lights[colorKey]) &&
          p.lights[colorKey] >= 0 &&
          p.lights[colorKey] <= 0xffffff,
        `preset ${key}.lights.${colorKey} must be a valid 24-bit hex color`,
      );
    }
    assert.ok(
      Number.isFinite(p.lights.hemiIntensity) && p.lights.hemiIntensity > 0,
      `preset ${key}.lights.hemiIntensity must be positive`,
    );
    assert.ok(
      Number.isFinite(p.lights.personalIntensity) && p.lights.personalIntensity > 0,
      `preset ${key}.lights.personalIntensity must be positive`,
    );
    assert.ok(
      Number.isFinite(p.lights.personalDistance) && p.lights.personalDistance > 0,
      `preset ${key}.lights.personalDistance must be positive`,
    );
    assert.ok(
      Number.isFinite(p.lights.personalDecay) && p.lights.personalDecay > 0,
      `preset ${key}.lights.personalDecay must be positive`,
    );
    for (const skyKey of SKY_UNIFORM_KEYS) {
      assert.equal(typeof p.sky[skyKey], 'number', `preset ${key} missing sky uniform ${skyKey}`);
    }
    for (const emitterKey of PARTICLE_EMITTER_KEYS) {
      const em = p.particles[emitterKey];
      assert.ok(em, `preset ${key} missing particle config for ${emitterKey}`);
      assert.ok(
        em.density >= 0 && em.density <= 1,
        `preset ${key}.${emitterKey}.density out of [0,1]: ${em.density}`,
      );
      assert.ok(
        em.opacity >= 0 && em.opacity <= 2,
        `preset ${key}.${emitterKey}.opacity out of [0,2]: ${em.opacity}`,
      );
    }
  }

  // Baseline plaza_fiesta preserves exact baseline fill light values
  const plaza = ZONE_ATMOSPHERE_PRESETS.plaza_fiesta.lights;
  assert.equal(plaza.hemiSkyColor, BASELINE_ATMOSPHERE.hemiSkyColor);
  assert.equal(plaza.hemiGroundColor, BASELINE_ATMOSPHERE.hemiGroundColor);
  assert.equal(plaza.hemiIntensity, 1.14);
  assert.equal(plaza.personalColor, BASELINE_ATMOSPHERE.personalColor);
  assert.equal(plaza.personalIntensity, 2.1);
  assert.equal(plaza.personalDistance, 16);
  assert.equal(plaza.personalDecay, 1.85);

  // gothic_hall keeps fill intensity caps to prevent stained-glass bloom spikes
  const gothic = ZONE_ATMOSPHERE_PRESETS.gothic_hall.lights;
  assert.ok(gothic.hemiIntensity > 1.14 && gothic.hemiIntensity <= 1.25);
  assert.ok(gothic.personalIntensity > 2.1 && gothic.personalIntensity <= 2.65);

  // Cool presets (cave, cenote_mystic) have blue and green dominating red in hemi sky & ground fill
  for (const coolKey of ['cave', 'cenote_mystic']) {
    const lights = ZONE_ATMOSPHERE_PRESETS[coolKey].lights;
    const skyColor = new THREE.Color(lights.hemiSkyColor);
    const groundColor = new THREE.Color(lights.hemiGroundColor);
    assert.ok(
      skyColor.b > skyColor.r && skyColor.g > skyColor.r,
      `${coolKey} hemiSkyColor must be cool (B & G > R)`,
    );
    assert.ok(
      groundColor.b > groundColor.r && groundColor.g > groundColor.r,
      `${coolKey} hemiGroundColor must be cool (B & G > R)`,
    );
  }
  assert.ok(
    ZONE_ATMOSPHERE_PRESETS.cave.lights.hemiIntensity <=
      ZONE_ATMOSPHERE_PRESETS.cave.lights.keyIntensity,
    'cave hemiIntensity must not overpower cave keyIntensity',
  );
});

test('all 167 walkable regions in shared/district.json (151 base + 13 gothicModules + 3 wizardingModules) resolve to exact expected presets, themes, and enclosure flags', () => {
  const baseRegions = new Map();
  for (const w of district.walks ?? []) {
    if (!baseRegions.has(w[0])) baseRegions.set(w[0], w[5] ?? 0);
  }
  for (const q of district.quads ?? []) {
    if (!baseRegions.has(q[0])) baseRegions.set(q[0], q[9] ?? 0);
  }
  assert.equal(baseRegions.size, 151, 'expected 151 unique base walkable regions');

  const gothicRegions = new Map();
  for (const g of district.gothicModules ?? []) {
    if (g.region && !gothicRegions.has(g.region)) {
      gothicRegions.set(g.region, g);
    }
  }
  assert.equal(gothicRegions.size, 13, 'expected 13 unique gothicModules walkable regions');

  const wizardingRegions = new Map();
  for (const w of district.wizardingModules ?? []) {
    if (w.region && !wizardingRegions.has(w.region)) {
      wizardingRegions.set(w.region, w);
    }
  }
  assert.equal(wizardingRegions.size, 3, 'expected 3 unique wizardingModules walkable regions');

  const resolvedCounts = new Map();
  for (const [name, floor] of baseRegions) {
    const preset = resolveZoneAtmospherePreset({ regionName: name, floor });
    assert.ok(
      isZoneAtmospherePreset(preset),
      `base region "${name}" resolved to invalid preset "${preset}"`,
    );
    resolvedCounts.set(preset, (resolvedCounts.get(preset) ?? 0) + 1);
  }

  for (const [name, mod] of gothicRegions) {
    const floor = mod.floor ?? 0;
    const preset = resolveZoneAtmospherePreset({
      regionName: name,
      regionMeta: mod,
      floor,
    });
    assert.ok(
      isZoneAtmospherePreset(preset),
      `gothic region "${name}" resolved to invalid preset "${preset}"`,
    );
    resolvedCounts.set(preset, (resolvedCounts.get(preset) ?? 0) + 1);

    const isHall = name === 'Salón de las Velas';
    assert.equal(
      preset,
      isHall ? 'gothic_hall' : 'gothic_cathedral',
      `gothic region "${name}" must resolve to ${isHall ? 'gothic_hall' : 'gothic_cathedral'}`,
    );
    assert.equal(
      resolveZoneAtmospherePreset({ regionName: name, floor }),
      isHall ? 'gothic_hall' : 'gothic_cathedral',
      `gothic region "${name}" without regionMeta must resolve to ${isHall ? 'gothic_hall' : 'gothic_cathedral'}`,
    );
    assert.equal(
      isGothicHallRegion(name),
      isHall,
      `isGothicHallRegion("${name}") must be ${isHall}`,
    );
    assert.equal(
      isEnclosedLocation({ regionName: name }),
      isHall,
      `isEnclosedLocation("${name}") must be ${isHall}`,
    );
    assert.equal(
      resolveDistrictAmbientTheme(name, floor),
      'gothic_cathedral',
      `resolveDistrictAmbientTheme("${name}", ${floor}) must be gothic_cathedral`,
    );
  }

  for (const [name, mod] of wizardingRegions) {
    const floor = mod.floor ?? 0;
    const preset = resolveZoneAtmospherePreset({
      regionName: name,
      regionMeta: mod,
      floor,
    });
    assert.ok(
      isZoneAtmospherePreset(preset),
      `wizarding region "${name}" resolved to invalid preset "${preset}"`,
    );
    resolvedCounts.set(preset, (resolvedCounts.get(preset) ?? 0) + 1);

    assert.equal(
      preset,
      'wizarding_village',
      `wizarding region "${name}" must resolve to wizarding_village`,
    );
    assert.equal(
      resolveZoneAtmospherePreset({ regionName: name, floor }),
      'wizarding_village',
      `wizarding region "${name}" without regionMeta must resolve to wizarding_village`,
    );
    assert.equal(isGothicHallRegion(name), false, `isGothicHallRegion("${name}") must be false`);
    assert.equal(
      isEnclosedLocation({ regionName: name }),
      false,
      `isEnclosedLocation("${name}") must be false`,
    );
    assert.equal(
      resolveDistrictAmbientTheme(name, floor),
      'wizarding_village',
      `resolveDistrictAmbientTheme("${name}", ${floor}) must be wizarding_village`,
    );
  }

  // Every single one of the 13 presets is reachable across the city
  for (const key of ZONE_ATMOSPHERE_PRESET_KEYS) {
    assert.ok(
      (resolvedCounts.get(key) ?? 0) > 0,
      `expected at least one walkable region to resolve to "${key}"`,
    );
  }

  // Salón de las Velas specifically resolves to gothic_hall, is enclosed, and syncs cathedral audio
  const salonMod = district.gothicModules.find((g) => g.region === 'Salón de las Velas');
  assert.ok(salonMod, 'expected Salón de las Velas in district.gothicModules');
  assert.equal(
    resolveZoneAtmospherePreset({ regionName: 'Salón de las Velas', floor: salonMod.floor }),
    'gothic_hall',
  );
  assert.equal(isGothicHallRegion('Salón de las Velas'), true);
  assert.equal(isEnclosedLocation({ regionName: 'Salón de las Velas' }), true);
  assert.equal(
    resolveDistrictAmbientTheme('Salón de las Velas', salonMod.floor),
    'gothic_cathedral',
  );

  // Optional region metadata overrides district theme matching when valid
  assert.equal(
    resolveZoneAtmospherePreset({
      regionName: 'Plaza of Memories',
      regionMeta: { atmosphere: 'cenote_mystic' },
      floor: 0,
    }),
    'cenote_mystic',
  );
  assert.equal(
    resolveZoneAtmospherePreset({
      regionName: 'Plaza of Memories',
      regionMeta: { atmospherePreset: 'nonexistent_preset' },
      floor: 0,
    }),
    'plaza_fiesta',
  );
});

test('createZonePresetHysteresis prevents edge oscillation while committing sustained crossings and teleports', () => {
  const h = createZonePresetHysteresis({ dwellMs: 350, minDistance: 2.0, teleportDistance: 12.0 });

  // Initial sample commits immediately
  assert.equal(
    h.update({ preset: 'plaza_fiesta', x: 0, north: 50, floor: 0, nowMs: 1000 }),
    'plaza_fiesta',
  );

  // Rapid back-and-forth jitter across a region edge (< 2m, < 350ms) never oscillates
  for (let i = 0; i < 6; i++) {
    const t = 1000 + i * 160;
    assert.equal(
      h.update({ preset: 'cafe_bolero', x: 0.6, north: 50.4, floor: 0, nowMs: t + 80 }),
      'plaza_fiesta',
    );
    assert.equal(
      h.update({ preset: 'plaza_fiesta', x: -0.2, north: 50.0, floor: 0, nowMs: t + 160 }),
      'plaza_fiesta',
    );
  }

  // Sustained dwell >= 350ms inside cafe_bolero commits the switch
  assert.equal(
    h.update({ preset: 'cafe_bolero', x: 0.5, north: 50.5, floor: 0, nowMs: 2500 }),
    'plaza_fiesta',
  );
  assert.equal(
    h.update({ preset: 'cafe_bolero', x: 0.8, north: 50.5, floor: 0, nowMs: 2700 }),
    'plaza_fiesta',
  );
  assert.equal(
    h.update({ preset: 'cafe_bolero', x: 1.0, north: 50.5, floor: 0, nowMs: 2860 }),
    'cafe_bolero',
  );

  // Penetration >= 2.0m into bridge_overture commits even before 350ms dwell
  assert.equal(
    h.update({ preset: 'bridge_overture', x: 1.0, north: 48.0, floor: 0, nowMs: 2900 }),
    'cafe_bolero',
  );
  assert.equal(
    h.update({ preset: 'bridge_overture', x: 1.0, north: 45.8, floor: 0, nowMs: 2960 }),
    'bridge_overture',
  );

  // Teleport jump >= 12m commits immediately on the first frame
  assert.equal(h.update({ preset: 'cave', x: 120, north: 260, floor: -4, nowMs: 3000 }), 'cave');

  h.reset();
  assert.equal(h.activePreset, null);
  assert.equal(
    h.update({ preset: 'gothic_hall', x: 0, north: 560, floor: 18.9, nowMs: 3100 }),
    'gothic_hall',
  );
});

test('createMoodAtmosphereController converges monotonically across all lighting, skybox, exposure, IBL, fog, bloom, and particle channels', () => {
  const scene = new THREE.Scene();
  scene.fog = new THREE.FogExp2('#251858', 0.0024);
  scene.environmentIntensity = GRAPHICS_PRESETS.high.environmentIntensity;
  const renderer = { toneMappingExposure: 1.05 };
  const hemiLight = new THREE.HemisphereLight('#c4a0f5', '#7e3b76', 1.14);
  const personalLight = new THREE.PointLight('#ffb652', 2.1, 16, 1.85);
  const keyLight = new THREE.DirectionalLight('#ffdba8', 1.24);
  const rimVioletLight = new THREE.DirectionalLight('#9e5eff', 0.96);
  const rimAquaLight = new THREE.DirectionalLight('#35daf0', 0.44);
  const accentLight = new THREE.PointLight('#ff42d0', 2.8, 28, 1.6);
  const sky = firmament();
  const petals = driftingPetals();
  const lanterns = createSkyLanterns();
  const fountainSparkles = createFountainSparkles();
  const fireflies = createWonderlandFireflies();
  const fireworks = createFireworks();
  const altitudeFogStrength = { value: 1 };
  const sharedFogUniforms = createAtmosphericFogUniforms('outdoor');
  const bloomPass = {
    strength: GRAPHICS_PRESETS.high.bloomStrength,
    radius: GRAPHICS_PRESETS.high.bloomRadius,
    threshold: GRAPHICS_PRESETS.high.bloomThreshold,
  };

  const controller = createMoodAtmosphereController({
    scene,
    renderer,
    hemiLight,
    personalLight,
    keyLight,
    rimVioletLight,
    rimAquaLight,
    accentLight,
    sky,
    getParticles: () => ({ petals, lanterns, fountainSparkles, fireflies, fireworks }),
    altitudeFogStrength,
    updateAtmosphericFogUniforms,
    sharedFogUniforms,
  });

  const targetPreset = getZoneAtmospherePreset('gothic_hall');
  const targetKeyColor = new THREE.Color(targetPreset.lights.keyColor);
  const targetAccentColor = new THREE.Color(targetPreset.lights.accentColor);
  const targetHemiSkyColor = new THREE.Color(targetPreset.lights.hemiSkyColor);
  const targetHemiGroundColor = new THREE.Color(targetPreset.lights.hemiGroundColor);
  const targetPersonalColor = new THREE.Color(targetPreset.lights.personalColor);
  const targetHorizonColor = new THREE.Color(targetPreset.sky.horizon);
  const step = expSmoothingFactor(1 / 60, 3.5);
  const player = { x: 0, north: 565, floor: 18.9 };
  const camDir = new THREE.Vector3(0, 0, -1);

  const colorDist = (a, b) => Math.hypot(a.r - b.r, a.g - b.g, a.b - b.b);

  let prevKeyIntErr = Math.abs(keyLight.intensity - targetPreset.lights.keyIntensity);
  let prevHemiIntErr = Math.abs(hemiLight.intensity - targetPreset.lights.hemiIntensity);
  let prevPersonalIntErr = Math.abs(
    personalLight.intensity - targetPreset.lights.personalIntensity,
  );
  let prevPersonalDistErr = Math.abs(personalLight.distance - targetPreset.lights.personalDistance);
  let prevPersonalDecayErr = Math.abs(personalLight.decay - targetPreset.lights.personalDecay);
  let prevExpErr = Math.abs(renderer.toneMappingExposure - targetPreset.exposure);
  let prevEnvErr = Math.abs(
    scene.environmentIntensity -
      GRAPHICS_PRESETS.high.environmentIntensity * targetPreset.environmentIntensityScale,
  );
  let prevSkyHorizonErr = colorDist(sky.material.uniforms.horizon.value, targetHorizonColor);
  let prevKeyColorErr = colorDist(keyLight.color, targetKeyColor);
  let prevHemiSkyErr = colorDist(hemiLight.color, targetHemiSkyColor);
  let prevHemiGroundErr = colorDist(hemiLight.groundColor, targetHemiGroundColor);
  let prevPersonalColorErr = colorDist(personalLight.color, targetPersonalColor);
  let prevAccentColorErr = colorDist(accentLight.color, targetAccentColor);
  let prevPetalOpErr = Math.abs(
    petals.material.uniforms.uOpacity.value - targetPreset.particles.petals.opacity,
  );
  let prevLanternOpErr = Math.abs(
    lanterns.points.material.uniforms.uOpacity.value -
      0.94 * targetPreset.particles.lanterns.opacity,
  );

  // Step 120 frames (2 seconds @ 60Hz) and assert strict monotonic convergence with no pops
  for (let f = 0; f < 120; f++) {
    controller.step('gothic_hall', player, camDir, step, bloomPass, GRAPHICS_PRESETS.high, {
      enclosed: true,
    });
    const keyIntErr = Math.abs(keyLight.intensity - targetPreset.lights.keyIntensity);
    const hemiIntErr = Math.abs(hemiLight.intensity - targetPreset.lights.hemiIntensity);
    const personalIntErr = Math.abs(
      personalLight.intensity - targetPreset.lights.personalIntensity,
    );
    const personalDistErr = Math.abs(personalLight.distance - targetPreset.lights.personalDistance);
    const personalDecayErr = Math.abs(personalLight.decay - targetPreset.lights.personalDecay);
    const expErr = Math.abs(renderer.toneMappingExposure - targetPreset.exposure);
    const envErr = Math.abs(
      scene.environmentIntensity -
        GRAPHICS_PRESETS.high.environmentIntensity * targetPreset.environmentIntensityScale,
    );
    const skyHorizonErr = colorDist(sky.material.uniforms.horizon.value, targetHorizonColor);
    const keyColorErr = colorDist(keyLight.color, targetKeyColor);
    const hemiSkyErr = colorDist(hemiLight.color, targetHemiSkyColor);
    const hemiGroundErr = colorDist(hemiLight.groundColor, targetHemiGroundColor);
    const personalColorErr = colorDist(personalLight.color, targetPersonalColor);
    const accentColorErr = colorDist(accentLight.color, targetAccentColor);
    const petalOpErr = Math.abs(
      petals.material.uniforms.uOpacity.value - targetPreset.particles.petals.opacity,
    );
    const lanternOpErr = Math.abs(
      lanterns.points.material.uniforms.uOpacity.value -
        0.94 * targetPreset.particles.lanterns.opacity,
    );

    assert.ok(
      keyIntErr <= prevKeyIntErr + 1e-12,
      `keyIntensity must converge monotonically at f=${f}`,
    );
    assert.ok(
      hemiIntErr <= prevHemiIntErr + 1e-12,
      `hemiIntensity must converge monotonically at f=${f}`,
    );
    assert.ok(
      personalIntErr <= prevPersonalIntErr + 1e-12,
      `personalIntensity must converge monotonically at f=${f}`,
    );
    assert.ok(
      personalDistErr <= prevPersonalDistErr + 1e-12,
      `personalDistance must converge monotonically at f=${f}`,
    );
    assert.ok(
      personalDecayErr <= prevPersonalDecayErr + 1e-12,
      `personalDecay must converge monotonically at f=${f}`,
    );
    assert.ok(expErr <= prevExpErr + 1e-12, `exposure must converge monotonically at f=${f}`);
    assert.ok(
      envErr <= prevEnvErr + 1e-12,
      `environmentIntensity must converge monotonically at f=${f}`,
    );
    assert.ok(
      skyHorizonErr <= prevSkyHorizonErr + 1e-12,
      `sky horizon must converge monotonically at f=${f}`,
    );
    assert.ok(
      keyColorErr <= prevKeyColorErr + 1e-12,
      `keyColor must converge monotonically at f=${f}`,
    );
    assert.ok(
      hemiSkyErr <= prevHemiSkyErr + 1e-12,
      `hemiSkyColor must converge monotonically at f=${f}`,
    );
    assert.ok(
      hemiGroundErr <= prevHemiGroundErr + 1e-12,
      `hemiGroundColor must converge monotonically at f=${f}`,
    );
    assert.ok(
      personalColorErr <= prevPersonalColorErr + 1e-12,
      `personalColor must converge monotonically at f=${f}`,
    );
    assert.ok(
      accentColorErr <= prevAccentColorErr + 1e-12,
      `accentColor must converge monotonically at f=${f}`,
    );
    assert.ok(
      petalOpErr <= prevPetalOpErr + 1e-12,
      `petal opacity must converge monotonically at f=${f}`,
    );
    assert.ok(
      lanternOpErr <= prevLanternOpErr + 1e-12,
      `lantern opacity must converge monotonically at f=${f}`,
    );

    if (f === 0) {
      // Single frame must not snap all the way to the target
      assert.ok(keyIntErr > prevKeyIntErr * 0.8, 'single frame must not snap keyIntensity');
      assert.ok(skyHorizonErr > prevSkyHorizonErr * 0.8, 'single frame must not snap sky horizon');
    }

    prevKeyIntErr = keyIntErr;
    prevHemiIntErr = hemiIntErr;
    prevPersonalIntErr = personalIntErr;
    prevPersonalDistErr = personalDistErr;
    prevPersonalDecayErr = personalDecayErr;
    prevExpErr = expErr;
    prevEnvErr = envErr;
    prevSkyHorizonErr = skyHorizonErr;
    prevKeyColorErr = keyColorErr;
    prevHemiSkyErr = hemiSkyErr;
    prevHemiGroundErr = hemiGroundErr;
    prevPersonalColorErr = personalColorErr;
    prevAccentColorErr = accentColorErr;
    prevPetalOpErr = petalOpErr;
    prevLanternOpErr = lanternOpErr;
  }

  // After 2 seconds at rate 3.5 (1 - exp(-7) = 99.91% converged), all channels match target closely
  assert.ok(prevKeyIntErr < 0.005);
  assert.ok(prevHemiIntErr < 0.005);
  assert.ok(prevPersonalIntErr < 0.01);
  assert.ok(prevPersonalDistErr < 0.05);
  assert.ok(prevPersonalDecayErr < 0.005);
  assert.ok(prevHemiSkyErr < 0.005);
  assert.ok(prevHemiGroundErr < 0.005);
  assert.ok(prevPersonalColorErr < 0.005);
  assert.ok(prevExpErr < 0.002);
  assert.ok(prevEnvErr < 0.005);
  assert.ok(prevSkyHorizonErr < 0.005);
  for (const skyKey of SKY_UNIFORM_KEYS) {
    const expected = new THREE.Color(targetPreset.sky[skyKey]);
    assert.ok(
      colorDist(sky.material.uniforms[skyKey].value, expected) < 0.01,
      `sky.${skyKey} failed to converge`,
    );
  }
  assert.ok(Math.abs(rimVioletLight.intensity - targetPreset.lights.rimVioletIntensity) < 0.005);
  assert.ok(Math.abs(rimAquaLight.intensity - targetPreset.lights.rimAquaIntensity) < 0.005);
  assert.ok(Math.abs(accentLight.intensity - targetPreset.lights.accentIntensity) < 0.01);

  // Changing graphics preset mid-session via sync() immediately scales bloom, environmentIntensity,
  // and particleDensity WITHOUT resetting the active zone transition
  const midKeyIntensity = keyLight.intensity;
  const midExposure = renderer.toneMappingExposure;
  controller.sync(bloomPass, GRAPHICS_PRESETS.medium);

  assert.equal(
    keyLight.intensity,
    midKeyIntensity,
    'sync() must not reset active lighting transition',
  );
  assert.equal(renderer.toneMappingExposure, midExposure, 'sync() must not reset active exposure');
  assert.ok(
    Math.abs(
      scene.environmentIntensity -
        GRAPHICS_PRESETS.medium.environmentIntensity * targetPreset.environmentIntensityScale,
    ) < 0.005,
    'sync() must immediately scale scene.environmentIntensity by user graphics preference',
  );
  assert.ok(
    Math.abs(
      bloomPass.strength - GRAPHICS_PRESETS.medium.bloomStrength * targetPreset.bloom.strengthScale,
    ) < 0.002,
    'sync() must immediately scale bloomPass.strength by user graphics preference',
  );
  const expectedMediumPetals = scaleParticleCount(
    petals.geometry.attributes.position.count,
    GRAPHICS_PRESETS.medium.particleDensity * targetPreset.particles.petals.density,
  );
  assert.ok(
    Math.abs(petals.geometry.drawRange.count - expectedMediumPetals) <= 2,
    `sync() must immediately multiply petals count by graphics.particleDensity (${petals.geometry.drawRange.count} vs ${expectedMediumPetals})`,
  );

  // Also verify monotonic fill-light convergence across cool (cave, cenote_mystic),
  // warm (tunnel, cafe_bolero), and baseline (plaza_fiesta) presets
  for (const [mood, enclosed] of [
    ['cave', true],
    ['cenote_mystic', false],
    ['tunnel', true],
    ['cafe_bolero', false],
    ['plaza_fiesta', false],
  ]) {
    const p = getZoneAtmospherePreset(mood);
    const tgtSky = new THREE.Color(p.lights.hemiSkyColor);
    const tgtGround = new THREE.Color(p.lights.hemiGroundColor);
    const tgtPersonal = new THREE.Color(p.lights.personalColor);
    let prevSky = colorDist(hemiLight.color, tgtSky);
    let prevGnd = colorDist(hemiLight.groundColor, tgtGround);
    let prevHInt = Math.abs(hemiLight.intensity - p.lights.hemiIntensity);
    let prevPCol = colorDist(personalLight.color, tgtPersonal);
    let prevPInt = Math.abs(personalLight.intensity - p.lights.personalIntensity);
    for (let f = 0; f < 120; f++) {
      controller.step(mood, { floor: 5.4 }, camDir, step, bloomPass, GRAPHICS_PRESETS.high, {
        enclosed,
      });
      const skyErr = colorDist(hemiLight.color, tgtSky);
      const gndErr = colorDist(hemiLight.groundColor, tgtGround);
      const hIntErr = Math.abs(hemiLight.intensity - p.lights.hemiIntensity);
      const pColErr = colorDist(personalLight.color, tgtPersonal);
      const pIntErr = Math.abs(personalLight.intensity - p.lights.personalIntensity);
      assert.ok(skyErr <= prevSky + 1e-12, `${mood} hemiSkyColor must converge monotonically`);
      assert.ok(gndErr <= prevGnd + 1e-12, `${mood} hemiGroundColor must converge monotonically`);
      assert.ok(hIntErr <= prevHInt + 1e-12, `${mood} hemiIntensity must converge monotonically`);
      assert.ok(pColErr <= prevPCol + 1e-12, `${mood} personalColor must converge monotonically`);
      assert.ok(
        pIntErr <= prevPInt + 1e-12,
        `${mood} personalIntensity must converge monotonically`,
      );
      prevSky = skyErr;
      prevGnd = gndErr;
      prevHInt = hIntErr;
      prevPCol = pColErr;
      prevPInt = pIntErr;
    }
    assert.ok(prevSky < 0.005, `${mood} hemiSkyColor failed to converge`);
    assert.ok(prevGnd < 0.005, `${mood} hemiGroundColor failed to converge`);
    assert.ok(prevHInt < 0.005, `${mood} hemiIntensity failed to converge`);
    assert.ok(prevPCol < 0.005, `${mood} personalColor failed to converge`);
    assert.ok(prevPInt < 0.01, `${mood} personalIntensity failed to converge`);
  }

  // Clean up GPU geometries/materials
  sky.material.uniforms.noiseLut?.value?.dispose?.();
  sky.geometry.dispose();
  sky.material.dispose();
  petals.geometry.dispose();
  petals.material.dispose();
  lanterns.dispose();
  fountainSparkles.dispose();
  fireflies.dispose();
  fireworks.dispose();
});

test('transit riding in src/hud-session.js samples district atmosphere presets instead of locking outdoor', async () => {
  const vm = await import('node:vm');
  const hudSrc = readFileSync(new URL('../src/hud-session.js', import.meta.url), 'utf8');
  const fnMatch = hudSrc.match(/function checkInteractions\(\)\s*\{[\s\S]*?\n {2}\}/);
  assert.ok(fnMatch, 'expected checkInteractions() in src/hud-session.js');
  const idxSection4 = fnMatch[0].indexOf('// 4. Collect all in-range interaction candidates');
  const trimmedFn = `${fnMatch[0].slice(0, idxSection4)}\n  }`;

  const observedMoods = [];
  const zoneMoodHysteresis = createZonePresetHysteresis();
  let nowMs = 1000;
  const sandbox = {
    self: { x: 0, north: 10, floor: 0 },
    riding: { kind: 'trolley', boardedStationId: 'st-1', stopRequested: false },
    motion: { paused: false },
    sitting: false,
    photoMode: false,
    place: 'Marigold Bridge',
    events: [],
    spots: [],
    alebrijes: [],
    triggeredEvents: new Set(),
    eventCooldowns: new Map(),
    discoveredSpots: new Set(),
    spottedAlebrijes: new Set(),
    lastAlebrijeSpotCheckAt: -Infinity,
    manualSelectionOrigin: null,
    manualSelectionId: null,
    actionCandidates: [],
    performance: { now: () => nowMs },
    regionAt,
    isEnclosedLocation,
    resolveZoneAtmospherePreset,
    zoneMoodHysteresis,
    setTransitEta: () => {},
    localizeStation: (st) => st?.name ?? '',
    localizeAlebrije: () => ({}),
    persistJournalProgress: () => {},
    districtMap: { syncProgress: () => {}, getWaypoint: () => null, clearWaypoint: () => {} },
    world: {
      yaw: 0,
      pitch: 0,
      setMood: (m, opts) => observedMoods.push({ mood: m, opts }),
      transit: {
        getRiderPose: () => ({
          x: sandbox.self.x,
          north: sandbox.self.north,
          floor: sandbox.self.floor,
          nearStation: null,
          nextStation: { id: 'st-2', name: 'Estación Central' },
        }),
      },
      alebrijes: { querySighting: () => null },
    },
    cocoAudio: {},
    showToast: () => {},
    announcer: { announcePolite: () => {} },
    setPrompt: () => {},
    t: (k) => k,
    Math,
    Number,
    Set,
    Map,
    Infinity,
  };

  const checkInteractions = vm.runInNewContext(`(${trimmedFn})`, sandbox);

  // Sample 1: Riding across Marigold Bridge -> bridge_overture
  checkInteractions();
  assert.equal(observedMoods.at(-1)?.mood, 'bridge_overture');
  assert.equal(observedMoods.at(-1)?.opts?.enclosed, false);

  // Sample 2: Riding into a real Estación Central trolley station (> 12m along route -> commits station_promenade)
  const centralStation = district.transit?.trolley?.stations?.find((s) =>
    /estaci[oó]n\s+central/i.test(s.name),
  );
  assert.ok(centralStation, 'expected Estación Central trolley station in district.json');
  nowMs += 2000;
  sandbox.self = {
    x: centralStation.platform[0],
    north: centralStation.platform[1],
    floor: centralStation.platform[2],
  };
  sandbox.place = centralStation.name;
  checkInteractions();
  assert.equal(observedMoods.at(-1)?.mood, 'station_promenade');
  assert.equal(observedMoods.at(-1)?.opts?.enclosed, false);
});
