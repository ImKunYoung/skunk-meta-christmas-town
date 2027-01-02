import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { fountains as fountainDefs } from '../shared/navigation.js';
import {
  DEFAULT_GRAPHICS_PRESET,
  GRAPHICS_PRESETS,
  GRAPHICS_STORAGE_KEYS,
  getGraphicsPreset,
  loadGraphicsSettings,
  parseGraphicsBloom,
  parseGraphicsPreset,
  resolveGraphicsSettings,
  resolveOverlayCullDistance,
  saveGraphicsSettings,
  scaleParticleCount,
} from '../src/graphics.js';
import {
  createFountainSparkles,
  createSkyLanterns,
  createWonderlandFireflies,
} from '../src/particles.js';

test('graphics presets define expected DPR caps, default bloom flags, particle density multipliers, and draw distances', () => {
  assert.equal(DEFAULT_GRAPHICS_PRESET, 'high');
  assert.deepEqual(GRAPHICS_STORAGE_KEYS, {
    preset: 'coco.graphicsPreset',
    bloom: 'coco.graphicsBloom',
  });

  assert.deepEqual(getGraphicsPreset('low'), {
    preset: 'low',
    pixelRatioCap: 0.75,
    bloom: false,
    bloomStrength: 0.075,
    bloomRadius: 0.14,
    bloomThreshold: 1.75,
    particleDensity: 0.25,
    drawDistance: 720,
    overlayLodDistance: 120,
    overlayCullDistance: 220,
    environmentIntensity: 0.7,
    anisotropy: 2,
  });
  assert.deepEqual(getGraphicsPreset('medium'), {
    preset: 'medium',
    pixelRatioCap: 1.0,
    bloom: true,
    bloomStrength: 0.08,
    bloomRadius: 0.14,
    bloomThreshold: 1.7,
    particleDensity: 0.5,
    drawDistance: 850,
    overlayLodDistance: 180,
    overlayCullDistance: 300,
    environmentIntensity: 0.8,
    anisotropy: 4,
  });
  assert.deepEqual(getGraphicsPreset('high'), {
    preset: 'high',
    pixelRatioCap: 1.4,
    bloom: true,
    bloomStrength: 0.095,
    bloomRadius: 0.16,
    bloomThreshold: 1.6,
    particleDensity: 1.0,
    drawDistance: 1400,
    overlayLodDistance: 250,
    overlayCullDistance: 360,
    environmentIntensity: 1.0,
    anisotropy: 8,
  });
  assert.equal(GRAPHICS_PRESETS.low.pixelRatioCap, 0.75);
  assert.equal(GRAPHICS_PRESETS.medium.pixelRatioCap, 1.0);
  assert.equal(GRAPHICS_PRESETS.high.pixelRatioCap, 1.4);
  assert.equal(GRAPHICS_PRESETS.low.drawDistance, 720);
  assert.equal(GRAPHICS_PRESETS.medium.drawDistance, 850);
  assert.equal(GRAPHICS_PRESETS.high.drawDistance, 1400);
  assert.equal(GRAPHICS_PRESETS.low.overlayLodDistance, 120);
  assert.equal(GRAPHICS_PRESETS.medium.overlayLodDistance, 180);
  assert.equal(GRAPHICS_PRESETS.high.overlayLodDistance, 250);
  assert.equal(GRAPHICS_PRESETS.low.overlayCullDistance, 220);
  assert.equal(GRAPHICS_PRESETS.medium.overlayCullDistance, 300);
  assert.equal(GRAPHICS_PRESETS.high.overlayCullDistance, 360);
  assert.equal(GRAPHICS_PRESETS.low.environmentIntensity, 0.7);
  assert.equal(GRAPHICS_PRESETS.medium.environmentIntensity, 0.8);
  assert.equal(GRAPHICS_PRESETS.high.environmentIntensity, 1.0);
  assert.equal(GRAPHICS_PRESETS.low.anisotropy, 2);
  assert.equal(GRAPHICS_PRESETS.medium.anisotropy, 4);
  assert.equal(GRAPHICS_PRESETS.high.anisotropy, 8);
});

test('parsers fall back to high and preset default bloom when values are missing or invalid', () => {
  assert.equal(parseGraphicsPreset(null), 'high');
  assert.equal(parseGraphicsPreset(undefined), 'high');
  assert.equal(parseGraphicsPreset(''), 'high');
  assert.equal(parseGraphicsPreset('ultra'), 'high');
  assert.equal(parseGraphicsPreset(42), 'high');
  assert.equal(parseGraphicsPreset('  LOW '), 'low');
  assert.equal(parseGraphicsPreset('Medium'), 'medium');

  assert.equal(parseGraphicsBloom(null, 'high'), true);
  assert.equal(parseGraphicsBloom('invalid', 'high'), true);
  assert.equal(parseGraphicsBloom(null, 'low'), false);
  assert.equal(parseGraphicsBloom('invalid', 'low'), false);
  assert.equal(parseGraphicsBloom('true', 'low'), true);
  assert.equal(parseGraphicsBloom('false', 'high'), false);
  assert.equal(parseGraphicsBloom(true, 'low'), true);
  assert.equal(parseGraphicsBloom(false, 'medium'), false);
});

test('resolveGraphicsSettings, loadGraphicsSettings, and saveGraphicsSettings support independent bloom overrides and handle throwing storage', () => {
  assert.deepEqual(resolveGraphicsSettings({ preset: 'low', bloom: true }), {
    preset: 'low',
    pixelRatioCap: 0.75,
    particleDensity: 0.25,
    drawDistance: 720,
    overlayLodDistance: 120,
    overlayCullDistance: 220,
    environmentIntensity: 0.7,
    anisotropy: 2,
    bloom: true,
    bloomStrength: 0.075,
    bloomRadius: 0.14,
    bloomThreshold: 1.75,
  });
  assert.deepEqual(resolveGraphicsSettings({ preset: 'high', bloom: false }), {
    preset: 'high',
    pixelRatioCap: 1.4,
    particleDensity: 1.0,
    drawDistance: 1400,
    overlayLodDistance: 250,
    overlayCullDistance: 360,
    environmentIntensity: 1.0,
    anisotropy: 8,
    bloom: false,
    bloomStrength: 0.095,
    bloomRadius: 0.16,
    bloomThreshold: 1.6,
  });
  assert.deepEqual(resolveGraphicsSettings({ preset: 'invalid', bloom: 'nope' }), {
    preset: 'high',
    pixelRatioCap: 1.4,
    particleDensity: 1.0,
    drawDistance: 1400,
    overlayLodDistance: 250,
    overlayCullDistance: 360,
    environmentIntensity: 1.0,
    anisotropy: 8,
    bloom: true,
    bloomStrength: 0.095,
    bloomRadius: 0.16,
    bloomThreshold: 1.6,
  });

  const store = new Map();
  const mockStorage = {
    getItem: (k) => store.get(k) ?? null,
    setItem: (k, v) => store.set(k, String(v)),
  };

  assert.deepEqual(loadGraphicsSettings(mockStorage), {
    preset: 'high',
    pixelRatioCap: 1.4,
    particleDensity: 1.0,
    drawDistance: 1400,
    overlayLodDistance: 250,
    overlayCullDistance: 360,
    environmentIntensity: 1.0,
    anisotropy: 8,
    bloom: true,
    bloomStrength: 0.095,
    bloomRadius: 0.16,
    bloomThreshold: 1.6,
  });

  saveGraphicsSettings({ preset: 'medium', bloom: false }, mockStorage);
  assert.equal(store.get(GRAPHICS_STORAGE_KEYS.preset), 'medium');
  assert.equal(store.get(GRAPHICS_STORAGE_KEYS.bloom), 'false');
  assert.deepEqual(loadGraphicsSettings(mockStorage), {
    preset: 'medium',
    pixelRatioCap: 1.0,
    particleDensity: 0.5,
    drawDistance: 850,
    overlayLodDistance: 180,
    overlayCullDistance: 300,
    environmentIntensity: 0.8,
    anisotropy: 4,
    bloom: false,
    bloomStrength: 0.08,
    bloomRadius: 0.14,
    bloomThreshold: 1.7,
  });

  assert.deepEqual(loadGraphicsSettings(null), {
    preset: 'high',
    pixelRatioCap: 1.4,
    particleDensity: 1.0,
    drawDistance: 1400,
    overlayLodDistance: 250,
    overlayCullDistance: 360,
    environmentIntensity: 1.0,
    anisotropy: 8,
    bloom: true,
    bloomStrength: 0.095,
    bloomRadius: 0.16,
    bloomThreshold: 1.6,
  });
  assert.deepEqual(saveGraphicsSettings({ preset: 'low', bloom: true }, null), {
    preset: 'low',
    pixelRatioCap: 0.75,
    particleDensity: 0.25,
    drawDistance: 720,
    overlayLodDistance: 120,
    overlayCullDistance: 220,
    environmentIntensity: 0.7,
    anisotropy: 2,
    bloom: true,
    bloomStrength: 0.075,
    bloomRadius: 0.14,
    bloomThreshold: 1.75,
  });

  const throwingStorage = {
    getItem() {
      throw new Error('SecurityError');
    },
    setItem() {
      throw new Error('QuotaExceededError');
    },
  };
  assert.deepEqual(loadGraphicsSettings(throwingStorage), {
    preset: 'high',
    pixelRatioCap: 1.4,
    particleDensity: 1.0,
    drawDistance: 1400,
    overlayLodDistance: 250,
    overlayCullDistance: 360,
    environmentIntensity: 1.0,
    anisotropy: 8,
    bloom: true,
    bloomStrength: 0.095,
    bloomRadius: 0.16,
    bloomThreshold: 1.6,
  });
  assert.deepEqual(saveGraphicsSettings({ preset: 'low', bloom: true }, throwingStorage), {
    preset: 'low',
    pixelRatioCap: 0.75,
    particleDensity: 0.25,
    drawDistance: 720,
    overlayLodDistance: 120,
    overlayCullDistance: 220,
    environmentIntensity: 0.7,
    anisotropy: 2,
    bloom: true,
    bloomStrength: 0.075,
    bloomRadius: 0.14,
    bloomThreshold: 1.75,
  });
});

test('scaleParticleCount scales cleanly and clamps bounds', () => {
  assert.equal(scaleParticleCount(1800, 1.0), 1800);
  assert.equal(scaleParticleCount(1800, 0.5), 900);
  assert.equal(scaleParticleCount(1800, 0.25), 450);
  assert.equal(scaleParticleCount(240, 0.25), 60);
  assert.equal(scaleParticleCount(640, 0.25), 160);
  assert.equal(scaleParticleCount(252, 0.25), 63);
  assert.equal(scaleParticleCount(10, 0), 0);
  assert.equal(scaleParticleCount(0, 1), 0);
  assert.equal(scaleParticleCount(10, 2), 10);
});

test('resolveOverlayCullDistance resolves finite numbers, preset strings, settings objects, and ignores invalid inputs', () => {
  assert.equal(resolveOverlayCullDistance(180), 180);
  assert.equal(resolveOverlayCullDistance(0), 0);
  assert.equal(resolveOverlayCullDistance(Number.NaN), undefined);
  assert.equal(resolveOverlayCullDistance(Number.POSITIVE_INFINITY), undefined);
  assert.equal(resolveOverlayCullDistance(Number.NEGATIVE_INFINITY), undefined);

  assert.equal(resolveOverlayCullDistance('low'), GRAPHICS_PRESETS.low.overlayCullDistance);
  assert.equal(resolveOverlayCullDistance('medium'), GRAPHICS_PRESETS.medium.overlayCullDistance);
  assert.equal(resolveOverlayCullDistance('high'), GRAPHICS_PRESETS.high.overlayCullDistance);
  assert.equal(resolveOverlayCullDistance('unknown'), GRAPHICS_PRESETS.high.overlayCullDistance);

  assert.equal(
    resolveOverlayCullDistance({ overlayCullDistance: 145, preset: 'low' }),
    145,
    'explicit finite overlayCullDistance takes precedence over preset',
  );
  assert.equal(
    resolveOverlayCullDistance({ overlayCullDistance: Number.NaN, preset: 'low' }),
    GRAPHICS_PRESETS.low.overlayCullDistance,
    'non-finite overlayCullDistance falls back to object preset',
  );
  assert.equal(
    resolveOverlayCullDistance({ preset: 'medium' }),
    GRAPHICS_PRESETS.medium.overlayCullDistance,
  );
  assert.equal(
    resolveOverlayCullDistance({ preset: 'ultra' }),
    GRAPHICS_PRESETS.high.overlayCullDistance,
  );
  assert.equal(resolveOverlayCullDistance({}), undefined);
  assert.equal(resolveOverlayCullDistance(null), undefined);
  assert.equal(resolveOverlayCullDistance(undefined), undefined);
  assert.equal(resolveOverlayCullDistance(true), undefined);
});

test('ambient particle systems scale geometry.drawRange without altering full VBO attribute counts', () => {
  const lanterns = createSkyLanterns();
  const fountainSparkles = createFountainSparkles();
  const fireflies = createWonderlandFireflies();

  const expectedFountainTotal = fountainDefs.length * 28;

  for (const [presetName, density] of [
    ['low', GRAPHICS_PRESETS.low.particleDensity],
    ['medium', GRAPHICS_PRESETS.medium.particleDensity],
    ['high', GRAPHICS_PRESETS.high.particleDensity],
  ]) {
    const lnActive = lanterns.setDensity(density);
    const fsActive = fountainSparkles.setDensity(density);
    const ffActive = fireflies.setDensity(density);

    assert.equal(lnActive, Math.round(240 * density), `${presetName} lanterns active count`);
    assert.equal(
      fsActive,
      Math.round(expectedFountainTotal * density),
      `${presetName} fountainSparkles active count`,
    );
    assert.equal(ffActive, Math.round(640 * density), `${presetName} fireflies active count`);

    assert.deepEqual(lanterns.points.geometry.drawRange, { start: 0, count: lnActive });
    assert.deepEqual(fountainSparkles.points.geometry.drawRange, { start: 0, count: fsActive });
    assert.deepEqual(fireflies.points.geometry.drawRange, { start: 0, count: ffActive });

    // Full VBO attribute counts remain unchanged
    assert.equal(lanterns.points.geometry.attributes.position.count, 240);
    assert.equal(fountainSparkles.points.geometry.attributes.position.count, expectedFountainTotal);
    assert.equal(fireflies.points.geometry.attributes.position.count, 640);
  }
});

test('lanterns.release clamps ring-buffer indices and update ranges to active drawRange on Low and Medium presets', () => {
  const lanterns = createSkyLanterns();
  const posAttr = lanterns.points.geometry.attributes.position;
  const paramsAttr = lanterns.points.geometry.attributes.aParams;

  // Low preset: 60 active lanterns (indices 0..59)
  assert.equal(lanterns.setDensity(GRAPHICS_PRESETS.low.particleDensity), 60);
  lanterns.update(10.0);

  // Release 50 lanterns -> indices 0..49
  lanterns.release(12, 30, 2.0, 50);
  assert.deepEqual(posAttr.updateRanges, [{ start: 0, count: 50 * 3 }]);
  assert.deepEqual(paramsAttr.updateRanges, [{ start: 0, count: 50 * 4 }]);
  assert.equal(paramsAttr.array[49 * 4 + 2], 10.0);
  assert.equal(
    paramsAttr.array[60 * 4 + 2],
    0,
    'inactive slots beyond drawRange must stay untouched',
  );

  // Release 22 more -> wraps within 60 (50..59 and 0..11)
  lanterns.update(20.0);
  lanterns.release(-4, 40, 1.5, 22);
  assert.deepEqual(posAttr.updateRanges, [
    { start: 50 * 3, count: 10 * 3 },
    { start: 0, count: 12 * 3 },
  ]);
  assert.deepEqual(paramsAttr.updateRanges, [
    { start: 50 * 4, count: 10 * 4 },
    { start: 0, count: 12 * 4 },
  ]);
  assert.equal(paramsAttr.array[59 * 4 + 2], 20.0);
  assert.equal(paramsAttr.array[0 * 4 + 2], 20.0);
  assert.equal(paramsAttr.array[11 * 4 + 2], 20.0);
  assert.equal(paramsAttr.array[60 * 4 + 2], 0, 'slot 60 must never be written on Low preset');
});

test('fountainSparkles distributes active particles across all fountains on Low density', () => {
  const fountainSparkles = createFountainSparkles();
  const activeCount = fountainSparkles.setDensity(GRAPHICS_PRESETS.low.particleDensity);
  const posArr = fountainSparkles.points.geometry.attributes.position.array;

  const activeFountains = new Set();
  for (let i = 0; i < activeCount; i++) {
    activeFountains.add(`${posArr[i * 3]}:${posArr[i * 3 + 1]}:${posArr[i * 3 + 2]}`);
  }
  assert.equal(
    activeFountains.size,
    fountainDefs.length,
    'every fountain should retain visible sparkles on Low preset',
  );
});

test('createWorld initializes camera.far from graphics.drawDistance and updates it in setGraphicsQuality', () => {
  const worldSource = readFileSync(new URL('../src/world.js', import.meta.url), 'utf8');
  const createWorldStart = worldSource.indexOf('export function createWorld(');
  assert.ok(createWorldStart !== -1, 'expected createWorld in src/world.js');
  const createWorldBody = worldSource.slice(createWorldStart);

  assert.match(
    createWorldBody,
    /const camera = new THREE\.PerspectiveCamera\(VISTA_FOV,\s*1,\s*0\.25,\s*graphics\.drawDistance\);/,
    'createWorld must initialize PerspectiveCamera far plane from graphics.drawDistance',
  );

  const setQualityMatch = createWorldBody.match(
    /setGraphicsQuality\(next = \{\}\)\s*\{[\s\S]*?\n {4}\},/,
  );
  assert.ok(setQualityMatch, 'expected setGraphicsQuality() in createWorld');
  assert.match(
    setQualityMatch[0],
    /camera\.far\s*=\s*graphics\.drawDistance;[\s\S]*?camera\.updateProjectionMatrix\(\);/,
    'setGraphicsQuality() must update camera.far and call camera.updateProjectionMatrix()',
  );

  const marginMatch = worldSource.match(/const CAMERA_COLLISION_MARGIN = ([0-9.]+);/);
  assert.ok(marginMatch, 'expected CAMERA_COLLISION_MARGIN constant in src/world.js');
  assert.ok(
    Number(marginMatch[1]) >= 0.3,
    `CAMERA_COLLISION_MARGIN (${marginMatch[1]}) must clear near plane 0.25`,
  );

  const charSource = readFileSync(new URL('../src/character.js', import.meta.url), 'utf8');
  assert.match(
    charSource,
    /const ringTone = applyAtmosphericFogShader\(\s*new MeshStandardMaterial\(\{[\s\S]*?polygonOffset:\s*true,[\s\S]*?polygonOffsetFactor:\s*-2,[\s\S]*?polygonOffsetUnits:\s*-2,/,
    'ringTone in src/character.js must enable polygonOffset (-2, -2) to prevent ground Z-fighting',
  );
});
