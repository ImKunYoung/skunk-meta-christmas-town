import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { test } from 'node:test';
import {
  disposeCharacterPbrTextures,
  getCharacterPbrTextures,
} from '../../src/character-pbr-textures.js';
import {
  CITY_PBR_SETS,
  clearCityPbrBufferCache,
  synthesizeCityPbrSet,
} from '../../src/city-pbr.js';
import { createTwilightEnvDataTextureAsync } from '../../src/twilight-env.js';

const CITY_PBR_SET_IDS = Object.freeze(Object.keys(CITY_PBR_SETS));

// Calibrated with generous headroom for shared ubuntu-latest CI runners while
// still catching order-of-magnitude procedural synthesis regressions.
const BUDGETS_MS = Object.freeze({
  cityPbrAllSets: 1800,
  twilightEnv: 200,
  characterPbr: 150,
  combinedColdStartup: 2200,
});

function measureMedianColdMs(runColdSample, { warmup = 1, samples = 5 } = {}) {
  for (let w = 0; w < warmup; w++) {
    runColdSample();
  }
  const results = [];
  for (let s = 0; s < samples; s++) {
    results.push(runColdSample());
  }
  results.sort((a, b) => a - b);
  return results[Math.floor(results.length / 2)];
}

async function measureMedianColdMsAsync(runColdSample, { warmup = 1, samples = 5 } = {}) {
  for (let w = 0; w < warmup; w++) {
    await runColdSample();
  }
  const results = [];
  for (let s = 0; s < samples; s++) {
    results.push(await runColdSample());
  }
  results.sort((a, b) => a - b);
  return results[Math.floor(results.length / 2)];
}

function runColdCityPbrSample() {
  clearCityPbrBufferCache();
  const textures = [];
  try {
    const t0 = performance.now();
    for (const setId of CITY_PBR_SET_IDS) {
      const bundle = synthesizeCityPbrSet(setId, { includePbrMaps: true });
      assert.ok(
        bundle?.albedo && bundle?.normal && bundle?.orm,
        `expected 3 textures for ${setId}`,
      );
      textures.push(bundle.albedo, bundle.normal, bundle.orm);
    }
    return performance.now() - t0;
  } finally {
    for (const tex of textures) {
      tex?.dispose?.();
    }
    clearCityPbrBufferCache();
  }
}

async function runColdTwilightEnvSample() {
  let texture = null;
  try {
    const t0 = performance.now();
    texture = await createTwilightEnvDataTextureAsync({
      yieldBeforeStart: false,
      sliceBudgetMs: Number.POSITIVE_INFINITY,
    });
    assert.ok(texture?.isDataTexture, 'expected synthesized twilight IBL DataTexture');
    return performance.now() - t0;
  } finally {
    texture?.dispose?.();
  }
}

function runColdCharacterPbrSample() {
  disposeCharacterPbrTextures();
  try {
    const t0 = performance.now();
    const bundle = getCharacterPbrTextures();
    assert.ok(
      bundle?.fabric?.map && bundle?.contactShadow,
      'expected character PBR texture bundle',
    );
    return performance.now() - t0;
  } finally {
    disposeCharacterPbrTextures();
  }
}

async function runColdCombinedStartupSample() {
  clearCityPbrBufferCache();
  disposeCharacterPbrTextures();
  const cityTextures = [];
  let twilightTexture = null;
  try {
    const t0 = performance.now();
    for (const setId of CITY_PBR_SET_IDS) {
      const bundle = synthesizeCityPbrSet(setId, { includePbrMaps: true });
      cityTextures.push(bundle.albedo, bundle.normal, bundle.orm);
    }
    twilightTexture = await createTwilightEnvDataTextureAsync({
      yieldBeforeStart: false,
      sliceBudgetMs: Number.POSITIVE_INFINITY,
    });
    const charBundle = getCharacterPbrTextures();
    assert.equal(cityTextures.length, CITY_PBR_SET_IDS.length * 3);
    assert.ok(twilightTexture?.isDataTexture);
    assert.ok(charBundle?.fabric?.map);
    return performance.now() - t0;
  } finally {
    for (const tex of cityTextures) {
      tex?.dispose?.();
    }
    clearCityPbrBufferCache();
    twilightTexture?.dispose?.();
    disposeCharacterPbrTextures();
  }
}

test('cold synthesis of all 6 CITY_PBR_SETS (18 DataTextures) stays within startup budget', () => {
  assert.equal(CITY_PBR_SET_IDS.length, 6, 'expected 6 city PBR sets');
  const medianMs = measureMedianColdMs(runColdCityPbrSample);
  assert.ok(
    medianMs < BUDGETS_MS.cityPbrAllSets,
    `expected cold city PBR synthesis (${CITY_PBR_SET_IDS.length} sets / 18 textures) < ${BUDGETS_MS.cityPbrAllSets} ms, got ${medianMs.toFixed(2)} ms`,
  );
});

test('cold synthesis of twilight IBL HDR DataTexture stays within startup budget', async () => {
  const medianMs = await measureMedianColdMsAsync(runColdTwilightEnvSample);
  assert.ok(
    medianMs < BUDGETS_MS.twilightEnv,
    `expected cold twilight IBL synthesis < ${BUDGETS_MS.twilightEnv} ms, got ${medianMs.toFixed(2)} ms`,
  );
});

test('cold synthesis of character PBR textures (17 DataTextures) stays within startup budget', () => {
  const medianMs = measureMedianColdMs(runColdCharacterPbrSample);
  assert.ok(
    medianMs < BUDGETS_MS.characterPbr,
    `expected cold character PBR synthesis < ${BUDGETS_MS.characterPbr} ms, got ${medianMs.toFixed(2)} ms`,
  );
});

test('combined cold procedural asset startup synthesis stays within startup budget', async () => {
  const medianMs = await measureMedianColdMsAsync(runColdCombinedStartupSample, {
    warmup: 1,
    samples: 3,
  });
  assert.ok(
    medianMs < BUDGETS_MS.combinedColdStartup,
    `expected combined cold procedural asset startup < ${BUDGETS_MS.combinedColdStartup} ms, got ${medianMs.toFixed(2)} ms`,
  );
});
