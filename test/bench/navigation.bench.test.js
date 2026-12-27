import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { test } from 'node:test';
import district from '../../shared/district.json' with { type: 'json' };
import { canStand, floorAt, moveFloor } from '../../shared/navigation.js';
import { createNavigation } from '../../shared/navigation-core.js';

test('sloped walks and convex quads achieve interior fast-path parity with flat walks on district.json', () => {
  const flatWalks = district.walks.filter((w) => !w[7]);
  const slopedWalks = district.walks.filter((w) => Boolean(w[7]));
  const quads = district.quads ?? [];

  const buildSamples = (list, count) => {
    const valid = [];
    for (let i = 0; i < list.length; i++) {
      const s = list[i];
      const cx = s.length >= 10 ? (s[1] + s[3] + s[5] + s[7]) * 0.25 : (s[1] + s[2]) * 0.5;
      const cn = s.length >= 10 ? (s[2] + s[4] + s[6] + s[8]) * 0.25 : (s[3] + s[4]) * 0.5;
      const h = s.length >= 10 ? (s[9] + (s[10] ?? s[9])) * 0.5 : (s[5] + (s[6] ?? s[5])) * 0.5;
      const f = floorAt(cx, cn, h);
      if (f === undefined || !canStand(cx, cn, f)) continue;
      valid.push([cx, cn, cx + 0.16, cn + 0.15, f]);
    }
    const out = [];
    for (let i = 0; i < count; i++) out.push(valid[i % valid.length]);
    return out;
  };

  const count = 2000;
  const flatSamples = buildSamples(flatWalks, count);
  const slopedSamples = buildSamples(slopedWalks, count);
  const quadSamples = buildSamples(quads, count);

  const runOnce = (samples) => {
    const t0 = performance.now();
    for (let i = 0; i < samples.length; i++) {
      const [x0, n0, x1, n1, f] = samples[i];
      moveFloor(x0, n0, x1, n1, f);
    }
    return performance.now() - t0;
  };

  // Warm up all three surface branches before timing so V8's tiered JIT optimizes
  // flat, sloped, and quad paths equally prior to measurement.
  for (let w = 0; w < 5; w++) {
    runOnce(flatSamples);
    runOnce(slopedSamples);
    runOnce(quadSamples);
  }

  const flatRuns = [];
  const slopedRuns = [];
  const quadRuns = [];
  for (let r = 0; r < 7; r++) {
    flatRuns.push(runOnce(flatSamples));
    slopedRuns.push(runOnce(slopedSamples));
    quadRuns.push(runOnce(quadSamples));
  }
  const median = (arr) => {
    arr.sort((a, b) => a - b);
    return arr[Math.floor(arr.length / 2)];
  };

  const flatMs = median(flatRuns);
  const slopedMs = median(slopedRuns);
  const quadMs = median(quadRuns);

  assert.ok(
    slopedMs <= flatMs * 1.75,
    `expected sloped-walk moveFloor (${slopedMs.toFixed(2)}ms) near flat-walk (${flatMs.toFixed(2)}ms)`,
  );
  assert.ok(
    quadMs <= flatMs * 1.75,
    `expected quad moveFloor (${quadMs.toFixed(2)}ms) near flat-walk (${flatMs.toFixed(2)}ms)`,
  );
});

test('CSR spatial index cold build stays under 250ms', () => {
  const nav = createNavigation(district);
  assert.equal(nav.isIndexed(), false);

  const t0 = performance.now();
  const floor = nav.floorAt(0, 74, 0.9);
  const buildMs = performance.now() - t0;

  assert.equal(nav.isIndexed(), true);
  assert.equal(floor, 0.9);
  assert.ok(
    buildMs < 250,
    `expected CSR spatial index cold build (${buildMs.toFixed(2)}ms) to stay well under 250ms`,
  );
});
