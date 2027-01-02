import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { deflateSync } from 'node:zlib';
import * as THREE from 'three';
import { canStand, floorAt, regionAt } from '../shared/navigation.js';
import { isEnclosedLocation } from '../shared/navigation-shared.js';
import {
  BASELINE_ATMOSPHERE,
  resolveZoneAtmospherePreset,
  ZONE_ATMOSPHERE_PRESET_KEYS,
} from '../src/atmosphere-presets.js';
import { createMoodAtmosphereController, INTERIOR_ZONE_FILL } from '../src/city-batching.js';
import { BLOOM_CONFIG } from '../src/world.js';
import {
  LIGHTING_VIEWS,
  parseCliArgs,
  shouldFailLightingCapture,
  UI_OVERLAY_ROI,
  UI_OVERLAY_WAYPOINT_QUERY,
  VIEWPORT,
} from './browser/lighting-capture.js';
import {
  analyzePng,
  analyzeRgba,
  computeBloomSkyDrift,
  computePngRoiColorDrift,
  computeRoiColorDrift,
  DEFAULT_PHOTOMETRIC_BUDGETS,
  DEFAULT_PHOTOMETRIC_DRIFT_BUDGETS,
  DEFAULT_UI_ROI_COLOR_DRIFT_BUDGET,
  decodePng,
  diffMetricReports,
  evaluatePhotometricDrift,
  evaluateSuiteBudgets,
  evaluateViewBudgets,
  formatMetricDiff,
  formatMetricSummary,
  rec709Luminance,
} from './helpers/photometrics.js';

function makeSolidRgba(width, height, r, g, b, a = 255) {
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i += 1) {
    const off = i * 4;
    data[off] = r;
    data[off + 1] = g;
    data[off + 2] = b;
    data[off + 3] = a;
  }
  return data;
}

function setPixel(rgba, width, x, y, r, g, b, a = 255) {
  const off = (y * width + x) * 4;
  rgba[off] = r;
  rgba[off + 1] = g;
  rgba[off + 2] = b;
  rgba[off + 3] = a;
}

function crc32(bytes) {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) {
    crc ^= bytes[i];
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type, payload) {
  const typeBytes = Buffer.from(type, 'ascii');
  const out = Buffer.alloc(12 + payload.length);
  out.writeUInt32BE(payload.length, 0);
  typeBytes.copy(out, 4);
  payload.copy(out, 8);
  const crcInput = Buffer.concat([typeBytes, payload]);
  out.writeUInt32BE(crc32(crcInput), 8 + payload.length);
  return out;
}

function encodeSyntheticPng(rawPixels, width, height, { colorType = 6, filterType = 0 } = {}) {
  const channels = colorType === 6 ? 4 : colorType === 2 ? 3 : 1;
  const stride = width * channels;
  const scanlines = Buffer.alloc(height * (stride + 1));

  for (let y = 0; y < height; y += 1) {
    const rowStart = y * (stride + 1);
    scanlines[rowStart] = filterType;
    for (let i = 0; i < stride; i += 1) {
      const cur = rawPixels[y * stride + i];
      const left = i >= channels ? rawPixels[y * stride + i - channels] : 0;
      const up = y > 0 ? rawPixels[(y - 1) * stride + i] : 0;
      let filtered = cur;
      if (filterType === 1) filtered = (cur - left) & 0xff;
      else if (filterType === 2) filtered = (cur - up) & 0xff;
      else if (filterType === 3) filtered = (cur - ((left + up) >> 1)) & 0xff;
      scanlines[rowStart + 1 + i] = filtered;
    }
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = colorType;
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const compressed = deflateSync(scanlines);
  return Buffer.concat([
    signature,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', compressed),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

test('rec709Luminance follows standard Rec.709 weights', () => {
  assert.equal(rec709Luminance(0, 0, 0), 0);
  assert.ok(Math.abs(rec709Luminance(255, 255, 255) - 255) < 1e-6);
  assert.ok(Math.abs(rec709Luminance(100, 0, 0) - 21.26) < 1e-6);
  assert.ok(Math.abs(rec709Luminance(0, 100, 0) - 71.52) < 1e-6);
  assert.ok(Math.abs(rec709Luminance(0, 0, 100) - 7.22) < 1e-6);
});

test('analyzeRgba computes accurate luminance percentiles and crushed/clipped rates', () => {
  const width = 100;
  const height = 10;
  const rgba = new Uint8Array(width * height * 4);
  // 1000 pixels: 20 crushed (Y=5), 960 midtones (Y=100), 20 clipped (Y=254)
  for (let i = 0; i < 1000; i += 1) {
    let v = 100;
    if (i < 20) v = 5;
    else if (i >= 980) v = 254;
    const off = i * 4;
    rgba[off] = v;
    rgba[off + 1] = v;
    rgba[off + 2] = v;
    rgba[off + 3] = 255;
  }

  const metrics = analyzeRgba(rgba, width, height);
  assert.equal(metrics.width, 100);
  assert.equal(metrics.height, 10);
  assert.equal(metrics.pixelCount, 1000);
  assert.equal(metrics.crushedBlackRate, 0.02);
  assert.equal(metrics.clippedHighlightRate, 0.02);
  assert.equal(metrics.percentiles.p5, 100);
  assert.equal(metrics.percentiles.p50, 100);
  assert.equal(metrics.percentiles.p95, 100);

  const expectedMean = (20 * 5 + 960 * 100 + 20 * 254) / 1000;
  assert.ok(Math.abs(metrics.meanLuminance - expectedMean) < 0.01);

  const evalResult = evaluateViewBudgets('synthetic-clipped', metrics);
  assert.equal(evalResult.passed, false);
  const violatedMetrics = evalResult.violations.map((v) => v.metric);
  assert.ok(violatedMetrics.includes('crushedBlackRate'));
  assert.ok(violatedMetrics.includes('clippedHighlightRate'));
});

test('evaluateViewBudgets passes when crushed blacks < 1% and clipped highlights < 1.5%', () => {
  const width = 100;
  const height = 10;
  const rgba = makeSolidRgba(width, height, 110, 110, 110);
  // 9 crushed pixels (0.9%) and 14 clipped pixels (1.4%)
  for (let i = 0; i < 9; i += 1) setPixel(rgba, width, i, 9, 4, 4, 4);
  for (let i = 0; i < 14; i += 1) setPixel(rgba, width, i, 8, 255, 255, 255);

  const metrics = analyzeRgba(rgba, width, height);
  assert.equal(metrics.crushedBlackRate, 0.009);
  assert.equal(metrics.clippedHighlightRate, 0.014);

  const evalResult = evaluateViewBudgets('clean-frame', metrics, DEFAULT_PHOTOMETRIC_BUDGETS);
  assert.equal(evalResult.passed, true);
  assert.deepEqual(evalResult.violations, []);
});

test('computeBloomSkyDrift and evaluateSuiteBudgets enforce < 5% top-20% sky luminance drift', () => {
  const width = 20;
  const height = 20;
  // Top 20% = 4 rows; bloom OFF sky = 40, bloom ON sky = 53 (+32.5% drift)
  const offRgba = makeSolidRgba(width, height, 100, 100, 100);
  const onRgba = makeSolidRgba(width, height, 100, 100, 100);
  for (let y = 0; y < 4; y += 1) {
    for (let x = 0; x < width; x += 1) {
      setPixel(offRgba, width, x, y, 40, 40, 40);
      setPixel(onRgba, width, x, y, 53, 53, 53);
    }
  }

  const offMetrics = analyzeRgba(offRgba, width, height);
  const onMetrics = analyzeRgba(onRgba, width, height);
  const drift = computeBloomSkyDrift(onMetrics, offMetrics);
  assert.equal(drift.bloomOffTop20Mean, 40);
  assert.equal(drift.bloomOnTop20Mean, 53);
  assert.ok(Math.abs(drift.signedRatio - 0.325) < 1e-4);
  assert.ok(Math.abs(drift.absRatio - 0.325) < 1e-4);

  const report = {
    views: {
      'plaza-on': { metrics: onMetrics, checkSkyBanding: false },
      'plaza-off': { metrics: offMetrics, checkSkyBanding: false },
    },
    bloomPair: { onView: 'plaza-on', offView: 'plaza-off', drift },
  };
  const failEval = evaluateSuiteBudgets(report);
  assert.equal(failEval.passed, false);
  assert.equal(failEval.violations.length, 1);
  assert.equal(failEval.violations[0].metric, 'bloomSkyDrift');

  // Within budget: bloom ON sky = 41 (+2.5% drift)
  const tightOnRgba = makeSolidRgba(width, height, 100, 100, 100);
  for (let y = 0; y < 4; y += 1) {
    for (let x = 0; x < width; x += 1) {
      setPixel(tightOnRgba, width, x, y, 41, 41, 41);
    }
  }
  const tightDrift = computeBloomSkyDrift(analyzeRgba(tightOnRgba, width, height), offMetrics);
  assert.ok(Math.abs(tightDrift.absRatio - 0.025) < 1e-4);
  const passEval = evaluateSuiteBudgets({
    views: {
      'plaza-on': { metrics: analyzeRgba(tightOnRgba, width, height), checkSkyBanding: false },
      'plaza-off': { metrics: offMetrics, checkSkyBanding: false },
    },
    bloomPair: { onView: 'plaza-on', offView: 'plaza-off', drift: tightDrift },
  });
  assert.equal(passEval.passed, true);
});

test('dark-sky flat-band run lengths distinguish banded vs dithered top-30% sky', () => {
  const width = 40;
  const height = 100; // top 30% = 30 rows

  // Flat banded sky: all top-30% pixels have constant luminance 30
  const bandedRgba = makeSolidRgba(width, height, 100, 100, 100);
  for (let y = 0; y < 30; y += 1) {
    for (let x = 0; x < width; x += 1) {
      setPixel(bandedRgba, width, x, y, 30, 30, 30);
    }
  }
  const banded = analyzeRgba(bandedRgba, width, height);
  assert.equal(banded.darkSky.pixelRate, 1);
  assert.equal(banded.darkSky.avgHorizontalRunLength, 40);
  assert.equal(banded.darkSky.avgVerticalRunLength, 30);

  const bandedEval = evaluateViewBudgets('banded-sky', banded);
  assert.equal(bandedEval.passed, false);
  const violated = bandedEval.violations.map((v) => v.metric);
  assert.ok(violated.includes('darkSky.avgHorizontalRunLength'));
  assert.ok(violated.includes('darkSky.avgVerticalRunLength'));

  // Dithered sky: alternating 29 and 30 in checkerboard -> run length = 1.0 both H and V
  const ditheredRgba = makeSolidRgba(width, height, 100, 100, 100);
  for (let y = 0; y < 30; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const v = (x + y) % 2 === 0 ? 29 : 30;
      setPixel(ditheredRgba, width, x, y, v, v, v);
    }
  }
  const dithered = analyzeRgba(ditheredRgba, width, height);
  assert.equal(dithered.darkSky.pixelRate, 1);
  assert.equal(dithered.darkSky.avgHorizontalRunLength, 1);
  assert.equal(dithered.darkSky.avgVerticalRunLength, 1);
  assert.equal(evaluateViewBudgets('dithered-sky', dithered).passed, true);
});

test('decodePng and analyzePng decode synthetic RGBA and RGB PNGs across filter types', () => {
  const width = 8;
  const height = 6;
  const rgba = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      setPixel(rgba, width, x, y, (x * 25 + y * 10) & 0xff, 80 + y * 5, 120 + x * 4, 255);
    }
  }

  for (const filterType of [0, 1, 2, 3]) {
    const png = encodeSyntheticPng(rgba, width, height, { colorType: 6, filterType });
    const decoded = decodePng(png);
    assert.equal(decoded.width, width);
    assert.equal(decoded.height, height);
    assert.deepEqual(decoded.data, rgba);
    assert.deepEqual(analyzePng(png), analyzeRgba(rgba, width, height));
  }

  // RGB (colorType 2) PNG
  const rgb = new Uint8Array(width * height * 3);
  for (let i = 0; i < width * height; i += 1) {
    rgb[i * 3] = rgba[i * 4];
    rgb[i * 3 + 1] = rgba[i * 4 + 1];
    rgb[i * 3 + 2] = rgba[i * 4 + 2];
  }
  const rgbPng = encodeSyntheticPng(rgb, width, height, { colorType: 2, filterType: 1 });
  const decodedRgb = decodePng(rgbPng);
  assert.deepEqual(decodedRgb.data, rgba);
});

test('diffMetricReports computes per-view deltas and reports missing/mismatched view names', () => {
  const basePlaza = analyzeRgba(makeSolidRgba(10, 10, 40, 40, 40), 10, 10);
  const curPlaza = analyzeRgba(makeSolidRgba(10, 10, 50, 50, 50), 10, 10);

  const baseline = {
    views: {
      'landmark-plaza-bloom-on': { metrics: basePlaza },
      'removed-view': { metrics: basePlaza },
    },
    bloomPair: {
      onView: 'landmark-plaza-bloom-on',
      offView: 'landmark-plaza-bloom-off',
      drift: { absRatio: 0.31, signedRatio: 0.31 },
    },
  };
  const current = {
    views: {
      'landmark-plaza-bloom-on': { metrics: curPlaza },
      'new-view': { metrics: curPlaza },
    },
    bloomPair: {
      onView: 'landmark-plaza-bloom-on',
      offView: 'landmark-plaza-bloom-off',
      drift: { absRatio: 0.02, signedRatio: 0.02 },
    },
  };

  const diff = diffMetricReports(current, baseline);
  assert.equal(diff.views['landmark-plaza-bloom-on'].meanLuminance, 10);
  assert.equal(diff.views['landmark-plaza-bloom-on'].top20MeanLuminance, 10);
  assert.deepEqual(diff.missingInBaseline, ['new-view']);
  assert.deepEqual(diff.missingInCurrent, ['removed-view']);
  assert.ok(Math.abs(diff.bloomSkyDrift.deltaAbsRatio - -0.29) < 1e-6);

  const formattedDiff = formatMetricDiff(diff);
  assert.match(formattedDiff, /missing in baseline: new-view/);
  assert.match(formattedDiff, /missing in current run: removed-view/);

  const summary = formatMetricSummary(current, evaluateSuiteBudgets(current));
  assert.match(summary, /Lighting photometric report:/);
});

test('parseCliArgs parses --out, --baseline, and --no-assert flags', () => {
  const defaults = parseCliArgs([]);
  assert.equal(defaults.outDir, null);
  assert.equal(defaults.baselineDir, null);
  assert.equal(defaults.assertBudgets, true);

  const parsed = parseCliArgs(['--out', '/tmp/a', '--baseline=/tmp/b', '--no-assert']);
  assert.equal(parsed.outDir, '/tmp/a');
  assert.equal(parsed.baselineDir, '/tmp/b');
  assert.equal(parsed.assertBudgets, false);

  assert.throws(() => parseCliArgs(['--out']), /Missing directory argument/);
  assert.throws(() => parseCliArgs(['--unknown']), /Unknown CLI argument/);
});

test('shouldFailLightingCapture gates exit status on runtime errors and photometric budgets unless --no-assert is set', () => {
  const passingEval = { passed: true, violations: [] };
  const failingEval = {
    passed: false,
    violations: [{ view: 'landmark-plaza-bloom-on', metric: 'crushedBlackRate' }],
  };
  const runtimeErrors = [
    '[landmark-plaza-bloom-on] pageerror: ReferenceError: boom is not defined',
  ];

  // Clean run passes
  assert.equal(
    shouldFailLightingCapture({ assertBudgets: true, evaluation: passingEval, errors: [] }),
    false,
  );

  // Runtime errors fail when assertions are enabled, even if photometric budgets pass
  assert.equal(
    shouldFailLightingCapture({
      assertBudgets: true,
      evaluation: passingEval,
      errors: runtimeErrors,
    }),
    true,
  );

  // --no-assert bypasses failure for runtime errors
  assert.equal(
    shouldFailLightingCapture({
      assertBudgets: false,
      evaluation: passingEval,
      errors: runtimeErrors,
    }),
    false,
  );

  // Photometric budget failure with zero browser errors fails when assertions are enabled
  assert.equal(
    shouldFailLightingCapture({ assertBudgets: true, evaluation: failingEval, errors: [] }),
    true,
  );

  // --no-assert bypasses failure for photometric budgets as well
  assert.equal(
    shouldFailLightingCapture({ assertBudgets: false, evaluation: failingEval, errors: [] }),
    false,
  );

  // Photometric baseline drift failure gates exit status unless --no-assert is set
  const failingDrift = {
    passed: false,
    violations: [{ view: 'landmark-plaza-bloom-on', metric: 'meanLuminanceDelta' }],
  };
  assert.equal(
    shouldFailLightingCapture({
      assertBudgets: true,
      evaluation: passingEval,
      driftEvaluation: failingDrift,
      errors: [],
    }),
    true,
  );
  assert.equal(
    shouldFailLightingCapture({
      assertBudgets: false,
      evaluation: passingEval,
      driftEvaluation: failingDrift,
      errors: [],
    }),
    false,
  );
});

test('evaluatePhotometricDrift gates mean/sky luminance shifts, crushed/clipped regressions, and bloom/UI drift', () => {
  const baseMetrics = analyzeRgba(makeSolidRgba(10, 10, 80, 80, 80), 10, 10);
  const shiftedMetrics = analyzeRgba(makeSolidRgba(10, 10, 100, 100, 100), 10, 10);

  const baselineReport = {
    views: { 'landmark-plaza-bloom-on': { metrics: baseMetrics } },
    bloomPair: { drift: { absRatio: 0.01, signedRatio: 0.01 } },
    uiBloomPair: { drift: { meanChannelDrift: 0.01 } },
  };
  const cleanCurrent = {
    views: { 'landmark-plaza-bloom-on': { metrics: baseMetrics } },
    bloomPair: { drift: { absRatio: 0.015, signedRatio: 0.015 } },
    uiBloomPair: { drift: { meanChannelDrift: 0.015 } },
  };
  const cleanEval = evaluatePhotometricDrift(
    diffMetricReports(cleanCurrent, baselineReport),
    DEFAULT_PHOTOMETRIC_DRIFT_BUDGETS,
  );
  assert.equal(cleanEval.passed, true);
  assert.deepEqual(cleanEval.violations, []);

  const regressedCurrent = {
    views: { 'landmark-plaza-bloom-on': { metrics: shiftedMetrics } },
    bloomPair: { drift: { absRatio: 0.06, signedRatio: 0.06 } },
    uiBloomPair: { drift: { meanChannelDrift: 0.06 } },
  };
  const regressedEval = evaluatePhotometricDrift(
    diffMetricReports(regressedCurrent, baselineReport),
    DEFAULT_PHOTOMETRIC_DRIFT_BUDGETS,
  );
  assert.equal(regressedEval.passed, false);
  const metrics = regressedEval.violations.map((v) => v.metric);
  assert.ok(metrics.includes('meanLuminanceDelta'));
  assert.ok(metrics.includes('p50LuminanceDelta'));
  assert.ok(metrics.includes('top20MeanLuminanceDelta'));
  assert.ok(metrics.includes('bloomSkyDriftDelta'));
  assert.ok(metrics.includes('uiRoiColorDriftDelta'));
});

test('computeRoiColorDrift and computePngRoiColorDrift isolate ROI changes and validate bounds', () => {
  const width = 20;
  const height = 20;
  const roi = { x: 4, y: 6, width: 8, height: 6 };

  // Pixels outside ROI differ drastically, while pixels inside ROI are identical -> 0 drift.
  const onRgba = makeSolidRgba(width, height, 20, 20, 20);
  const offRgba = makeSolidRgba(width, height, 240, 240, 240);
  for (let y = roi.y; y < roi.y + roi.height; y += 1) {
    for (let x = roi.x; x < roi.x + roi.width; x += 1) {
      setPixel(onRgba, width, x, y, 255, 198, 64);
      setPixel(offRgba, width, x, y, 255, 198, 64);
    }
  }

  const zeroDrift = computeRoiColorDrift(onRgba, offRgba, width, height, roi);
  assert.equal(zeroDrift.pixelCount, 48);
  assert.equal(zeroDrift.meanChannelDrift, 0);
  assert.equal(zeroDrift.maxChannelDrift, 0);
  assert.equal(zeroDrift.meanLuminanceDelta, 0);
  assert.deepEqual(zeroDrift.meanRgbOn, { r: 255, g: 198, b: 64 });
  assert.deepEqual(zeroDrift.meanRgbOff, { r: 255, g: 198, b: 64 });

  // Shift every pixel inside ROI by (+0, +51, +0) -> 51 / 255 = 0.2 max, 0.2 / 3 mean.
  for (let y = roi.y; y < roi.y + roi.height; y += 1) {
    for (let x = roi.x; x < roi.x + roi.width; x += 1) {
      setPixel(onRgba, width, x, y, 255, 249, 64);
    }
  }
  const shiftedDrift = computeRoiColorDrift(onRgba, offRgba, width, height, roi);
  assert.ok(Math.abs(shiftedDrift.maxChannelDrift - 0.2) < 1e-6);
  assert.ok(Math.abs(shiftedDrift.meanChannelDrift - 0.2 / 3) < 1e-5);
  assert.ok(shiftedDrift.meanLuminanceDelta > 30);

  // PNG wrapper produces identical result.
  const onPng = encodeSyntheticPng(onRgba, width, height);
  const offPng = encodeSyntheticPng(offRgba, width, height);
  assert.deepEqual(computePngRoiColorDrift(onPng, offPng, roi), shiftedDrift);

  // Invalid ROI bounds and mismatched PNG dimensions throw.
  assert.throws(
    () =>
      computeRoiColorDrift(onRgba, offRgba, width, height, { x: 15, y: 0, width: 10, height: 5 }),
    /Invalid ROI bounds/,
  );
  assert.throws(
    () => computeRoiColorDrift(onRgba, offRgba, width, height, { x: 0, y: 0, width: 0, height: 5 }),
    /Invalid ROI bounds/,
  );
  const smallPng = encodeSyntheticPng(makeSolidRgba(10, 10, 0, 0, 0), 10, 10);
  assert.throws(
    () => computePngRoiColorDrift(onPng, smallPng, { x: 0, y: 0, width: 4, height: 4 }),
    /PNG dimensions mismatch/,
  );
});

test('evaluateSuiteBudgets enforces uiBloomPair ROI color-drift budget without altering DEFAULT_PHOTOMETRIC_BUDGETS', () => {
  // Guardrail: DEFAULT_PHOTOMETRIC_BUDGETS keys remain unchanged for baseline compatibility.
  assert.deepEqual(Object.keys(DEFAULT_PHOTOMETRIC_BUDGETS).sort(), [
    'maxBloomSkyDrift',
    'maxClippedHighlightRate',
    'maxCrushedBlackRate',
    'maxSkyHorizontalRunLength',
    'maxSkyVerticalRunLength',
    'minDarkSkyPixelRate',
  ]);

  const width = 20;
  const height = 20;
  const roi = { x: 4, y: 4, width: 10, height: 10 };
  const baseRgba = makeSolidRgba(width, height, 110, 110, 110);
  const baseMetrics = analyzeRgba(baseRgba, width, height);

  // Large color bleed inside ROI (+30 on all channels -> ~11.76% > 5% default budget)
  const driftedRgba = makeSolidRgba(width, height, 110, 110, 110);
  for (let y = roi.y; y < roi.y + roi.height; y += 1) {
    for (let x = roi.x; x < roi.x + roi.width; x += 1) {
      setPixel(driftedRgba, width, x, y, 140, 140, 140);
    }
  }
  const highDrift = computeRoiColorDrift(driftedRgba, baseRgba, width, height, roi);
  assert.ok(highDrift.meanChannelDrift >= DEFAULT_UI_ROI_COLOR_DRIFT_BUDGET);

  const failReport = {
    views: {
      'landmark-plaza-ui-bloom-on': { metrics: baseMetrics, checkSkyBanding: false },
      'landmark-plaza-ui-bloom-off': { metrics: baseMetrics, checkSkyBanding: false },
    },
    uiBloomPair: {
      onView: 'landmark-plaza-ui-bloom-on',
      offView: 'landmark-plaza-ui-bloom-off',
      overlay: 'ground-ring-hover',
      roi,
      drift: highDrift,
    },
  };
  const failEval = evaluateSuiteBudgets(failReport);
  assert.equal(failEval.passed, false);
  assert.equal(failEval.violations.length, 1);
  assert.equal(failEval.violations[0].metric, 'uiRoiColorDrift');

  // Tight ROI shift (+3 on R only -> ~0.39% < 5% default budget) passes.
  const tightRgba = makeSolidRgba(width, height, 110, 110, 110);
  for (let y = roi.y; y < roi.y + roi.height; y += 1) {
    for (let x = roi.x; x < roi.x + roi.width; x += 1) {
      setPixel(tightRgba, width, x, y, 113, 110, 110);
    }
  }
  const lowDrift = computeRoiColorDrift(tightRgba, baseRgba, width, height, roi);
  assert.ok(lowDrift.meanChannelDrift < DEFAULT_UI_ROI_COLOR_DRIFT_BUDGET);

  const passReport = {
    ...failReport,
    uiBloomPair: { ...failReport.uiBloomPair, drift: lowDrift },
  };
  const passEval = evaluateSuiteBudgets(passReport);
  assert.equal(passEval.passed, true);

  // Custom stricter override fails the lowDrift case.
  const strictEval = evaluateSuiteBudgets(passReport, { maxUiRoiColorDrift: 0.001 });
  assert.equal(strictEval.passed, false);
  assert.equal(strictEval.violations[0].metric, 'uiRoiColorDrift');

  // Summary and diff include ui-roi-color-drift lines.
  const summary = formatMetricSummary(passReport, passEval);
  assert.match(summary, /ui-roi-color-drift/);

  const diff = diffMetricReports(passReport, failReport);
  assert.ok(diff.uiRoiColorDrift);
  assert.ok(diff.uiRoiColorDrift.deltaMeanChannelDrift < 0);
  assert.match(formatMetricDiff(diff), /ui-roi-color-drift:/);
});

test('LIGHTING_VIEWS preserves the 7 existing views and pairs 3D UI and Low-preset toggles in place', () => {
  const names = LIGHTING_VIEWS.map((view) => view.name);
  for (const existingName of [
    'landmark-plaza-bloom-on',
    'landmark-plaza-bloom-off',
    'landmark-starlight-summit',
    'landmark-marigold-tunnel',
    'alley-lower-city',
    'corridor-casa-reloj-hearth',
    'corridor-cenote-cave',
  ]) {
    assert.ok(names.includes(existingName), `missing baseline view ${existingName}`);
  }

  // The 6 original primary views + 2 Gothic Castle + 1 hardware-shader alley + 2 Wizarding Village + 4 district preset views trigger full-page navigations.
  const primaryViews = LIGHTING_VIEWS.filter((view) => !view.pairedFrom);
  assert.equal(primaryViews.length, 15);

  const alleyHwShaders = LIGHTING_VIEWS.find((view) => view.name === 'alley-lower-city-hw-shaders');
  assert.ok(alleyHwShaders, 'missing hardware-shader alley-lower-city lighting view');
  assert.equal(alleyHwShaders.category, 'corridor');
  assert.equal(alleyHwShaders.hardwareShaders, true);
  assert.equal(alleyHwShaders.preset, 'high');
  assert.equal(new URLSearchParams(alleyHwShaders.query).get('hardwareShaders'), '1');

  const gothicExterior = LIGHTING_VIEWS.find(
    (view) => view.name === 'landmark-gothic-castle-courtyard',
  );
  const gothicInterior = LIGHTING_VIEWS.find(
    (view) => view.name === 'corridor-gothic-candlelit-hall',
  );
  assert.ok(gothicExterior, 'missing Gothic Castle exterior lighting view');
  assert.equal(gothicExterior.category, 'landmark');
  assert.equal(gothicExterior.checkSkyBanding, true);
  assert.ok(gothicInterior, 'missing Gothic Castle interior lighting view');
  assert.equal(gothicInterior.category, 'corridor');
  assert.equal(gothicInterior.checkSkyBanding, false);

  const wizardingHighStreet = LIGHTING_VIEWS.find(
    (view) => view.name === 'wizarding-village-high-street',
  );
  const wizardingSquare = LIGHTING_VIEWS.find((view) => view.name === 'wizarding-village-square');
  assert.ok(wizardingHighStreet, 'missing Wizarding Village high street lighting view');
  assert.equal(wizardingHighStreet.category, 'corridor');
  assert.equal(wizardingHighStreet.bloom, true);
  assert.equal(wizardingHighStreet.checkSkyBanding, true);
  assert.ok(wizardingSquare, 'missing Wizarding Village square lighting view');
  assert.equal(wizardingSquare.category, 'landmark');
  assert.equal(wizardingSquare.bloom, true);
  assert.equal(wizardingSquare.checkSkyBanding, true);

  for (const view of [
    alleyHwShaders,
    gothicExterior,
    gothicInterior,
    wizardingHighStreet,
    wizardingSquare,
    LIGHTING_VIEWS.find((v) => v.name === 'landmark-marigold-bridge'),
    LIGHTING_VIEWS.find((v) => v.name === 'landmark-cafe-marigold'),
    LIGHTING_VIEWS.find((v) => v.name === 'landmark-estacion-central'),
    LIGHTING_VIEWS.find((v) => v.name === 'corridor-alebrije-trail'),
  ]) {
    assert.ok(view, 'expected lighting view to exist');
    const params = new URLSearchParams(view.query);
    const x = Number(params.get('x'));
    const north = Number(params.get('z'));
    const floor = Number(params.get('floor'));
    const resolvedFloor = floorAt(x, north, floor);
    assert.ok(
      resolvedFloor !== undefined &&
        Math.abs(resolvedFloor - floor) <= 0.25 &&
        canStand(x, north, resolvedFloor),
      `Lighting view "${view.name}" (${view.query}) is not standable`,
    );
  }

  const uiOn = LIGHTING_VIEWS.find((view) => view.name === 'landmark-plaza-ui-bloom-on');
  const uiOff = LIGHTING_VIEWS.find((view) => view.name === 'landmark-plaza-ui-bloom-off');
  const lowPreset = LIGHTING_VIEWS.find((view) => view.name === 'landmark-plaza-low-preset');
  assert.equal(uiOn?.pairedFrom, 'landmark-plaza-bloom-on');
  assert.equal(uiOff?.pairedFrom, 'landmark-plaza-bloom-on');
  assert.equal(lowPreset?.pairedFrom, 'landmark-plaza-bloom-on');
  assert.equal(lowPreset?.preset, 'low');
  assert.equal(lowPreset?.checkSkyBanding, true);

  assert.ok(UI_OVERLAY_WAYPOINT_QUERY.length > 0);
  assert.ok(UI_OVERLAY_ROI.x >= 0 && UI_OVERLAY_ROI.y >= 0);
  assert.ok(UI_OVERLAY_ROI.width > 0 && UI_OVERLAY_ROI.height > 0);
  assert.ok(UI_OVERLAY_ROI.x + UI_OVERLAY_ROI.width <= VIEWPORT.width);
  assert.ok(UI_OVERLAY_ROI.y + UI_OVERLAY_ROI.height <= VIEWPORT.height);
});

test('LIGHTING_VIEWS resolves via resolveZoneAtmospherePreset to all 13 of 13 ZONE_ATMOSPHERE_PRESETS', () => {
  const district = JSON.parse(
    readFileSync(new URL('../shared/district.json', import.meta.url), 'utf8'),
  );
  const spotsById = new Map((district.spots ?? []).map((spot) => [spot.id, spot]));
  const coveredPresets = new Set();

  for (const view of LIGHTING_VIEWS) {
    const params = new URLSearchParams(view.query);
    let x;
    let north;
    let floor;
    let spotKind = '';
    if (params.has('spot')) {
      const spot = spotsById.get(params.get('spot'));
      assert.ok(spot, `Unknown spot "${params.get('spot')}" in lighting view "${view.name}"`);
      x = spot.x;
      north = spot.north;
      floor = spot.floor;
      spotKind = spot.kind ?? '';
    } else {
      x = Number(params.get('x'));
      north = Number(params.get('z'));
      floor = Number(params.get('floor'));
    }
    const region = regionAt(x, north, floor);
    const preset = resolveZoneAtmospherePreset({
      regionName: region?.[0] ?? '',
      spotKind,
      floor,
    });
    coveredPresets.add(preset);
  }

  assert.equal(ZONE_ATMOSPHERE_PRESET_KEYS.length, 13);
  for (const presetKey of ZONE_ATMOSPHERE_PRESET_KEYS) {
    assert.ok(
      coveredPresets.has(presetKey),
      `LIGHTING_VIEWS is missing atmosphere preset "${presetKey}" (covered: ${[...coveredPresets].sort().join(', ')})`,
    );
  }
  assert.equal(coveredPresets.size, ZONE_ATMOSPHERE_PRESET_KEYS.length);
});

test('dark-zone and interior fill lighting lifts shadowed bounce while preserving zoneFill = 0 landmarks', () => {
  const hemiLight = new THREE.HemisphereLight('#c4a0f5', '#7e3b76', 1.14);
  const personalLight = new THREE.PointLight('#ffb652', 2.1, 16, 1.85);
  const bloomPass = {
    strength: BLOOM_CONFIG.strength,
    radius: BLOOM_CONFIG.radius,
    threshold: BLOOM_CONFIG.threshold,
  };

  const controller = createMoodAtmosphereController({
    scene: { fog: new THREE.FogExp2('#251858', 0.0024) },
    hemiLight,
    personalLight,
    altitudeFogStrength: { value: 0 },
    updateAtmosphericFogUniforms: () => {},
    sharedFogUniforms: {},
  });
  const cameraDir = new THREE.Vector3(0, 0, -1);
  const baselineGround = new THREE.Color(BASELINE_ATMOSPHERE.hemiGroundColor);

  // zoneFill = 0 (open landmarks) stays strictly invariant
  controller.step('outdoor', { floor: 0.9 }, cameraDir, 1, bloomPass, BLOOM_CONFIG);
  assert.ok(Math.abs(hemiLight.groundColor.r - baselineGround.r) < 1e-6);
  assert.ok(Math.abs(hemiLight.groundColor.g - baselineGround.g) < 1e-6);
  assert.ok(Math.abs(hemiLight.groundColor.b - baselineGround.b) < 1e-6);
  assert.equal(hemiLight.intensity, 1.14);
  assert.equal(personalLight.distance, 16);
  assert.equal(personalLight.decay, 1.85);
  assert.equal(personalLight.intensity, 2.1);
  assert.equal(bloomPass.strength, BLOOM_CONFIG.strength);
  assert.equal(bloomPass.radius, BLOOM_CONFIG.radius);
  assert.equal(bloomPass.threshold, BLOOM_CONFIG.threshold);

  // zoneFill = 1.0 (Lower City / cave / tunnel) lifts ground bounce and personalLight reach
  controller.step('outdoor', { floor: -4 }, cameraDir, 1, bloomPass, BLOOM_CONFIG);
  assert.ok(Math.abs(hemiLight.groundColor.r - Math.min(1, baselineGround.r * 1.75 + 0.06)) < 1e-6);
  assert.ok(Math.abs(hemiLight.groundColor.g - Math.min(1, baselineGround.g * 1.75 + 0.06)) < 1e-6);
  assert.ok(
    Math.abs(hemiLight.groundColor.b - Math.min(1, baselineGround.b * 1.75 + 0.06 * 0.85)) < 1e-6,
  );
  assert.ok(Math.abs(hemiLight.intensity - (1.14 + 0.22)) < 1e-6);
  assert.equal(personalLight.distance, 30);
  assert.ok(Math.abs(personalLight.decay - 1.35) < 1e-6);
  assert.ok(Math.abs(personalLight.intensity - (2.1 + 1.15)) < 1e-6);
  assert.equal(bloomPass.strength, BLOOM_CONFIG.strength);

  // Controller applies partial fill for enclosed interiors such as casa-reloj-hearth
  controller.step('interior', { floor: 3.0441 }, cameraDir, 1, bloomPass, BLOOM_CONFIG);
  const interiorGroundLum =
    0.2126 * hemiLight.groundColor.r +
    0.7152 * hemiLight.groundColor.g +
    0.0722 * hemiLight.groundColor.b;
  assert.ok(
    Math.abs((hemiLight.intensity - 1.14) / 0.22 - INTERIOR_ZONE_FILL) < 1e-6,
    'interior mood applies partial zoneFill',
  );
  assert.ok(interiorGroundLum > 0.14, 'interior mood lifts upward ground bounce');

  // Enclosed non-gothic interior (casa-reloj-hearth resolves to sky_carousel) lifts shadowed
  // walls in warm-neutral tones without magenta-plum color shift
  controller.step('sky_carousel', { floor: 3.0441 }, cameraDir, 1, bloomPass, BLOOM_CONFIG, {
    enclosed: true,
  });
  assert.ok(
    hemiLight.groundColor.r > hemiLight.groundColor.g &&
      hemiLight.groundColor.g > hemiLight.groundColor.b,
    'enclosed casa-reloj-hearth ground bounce stays warm-neutral without magenta-plum shift',
  );

  controller.step('outdoor', { floor: 0.9 }, cameraDir, 1, bloomPass, BLOOM_CONFIG);
  assert.equal(hemiLight.intensity, 1.14, 'returning to outdoor landmark restores baseline fill');
  assert.equal(personalLight.intensity, 2.1);

  // Enclosed classification matches casa-reloj-hearth and interior mood while keeping plazas outdoor
  const hearthRegion = regionAt(183.96, 118.32, 3.0441)?.[0] ?? '';
  assert.equal(isEnclosedLocation({ regionName: hearthRegion, mood: 'outdoor' }), true);
  assert.equal(isEnclosedLocation({ mood: 'interior' }), true);
  assert.equal(isEnclosedLocation({ regionName: 'Plaza of Memories', mood: 'outdoor' }), false);
});
