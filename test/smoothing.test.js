import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { expSmoothingFactor } from '../src/smoothing.js';

const RATES = [7, 6, 3.5, 3];
const MAX_FRAME_STEP_SECONDS = 0.21;

function simulateConvergence(steps, rate) {
  let value = 0;
  for (const dt of steps) {
    value += (1 - value) * expSmoothingFactor(dt, rate);
  }
  return value;
}

function uniformSteps(duration, hz) {
  const stepCount = Math.round(duration * hz);
  const dt = duration / stepCount;
  return Array.from({ length: stepCount }, () => dt);
}

test('expSmoothingFactor achieves 10Hz, 60Hz, and 120Hz convergence parity over 0.25s', () => {
  const duration = 0.25;
  const steps10Hz = [0.1, 0.1, 0.05];
  const steps60Hz = uniformSteps(duration, 60);
  const steps120Hz = uniformSteps(duration, 120);

  for (const rate of RATES) {
    const expected = 1 - Math.exp(-duration * rate);
    const v10 = simulateConvergence(steps10Hz, rate);
    const v60 = simulateConvergence(steps60Hz, rate);
    const v120 = simulateConvergence(steps120Hz, rate);

    assert.ok(
      Math.abs(v10 - expected) < 1e-12,
      `10Hz convergence drift for rate ${rate}: got ${v10}, expected ${expected}`,
    );
    assert.ok(
      Math.abs(v60 - expected) < 1e-12,
      `60Hz convergence drift for rate ${rate}: got ${v60}, expected ${expected}`,
    );
    assert.ok(
      Math.abs(v120 - expected) < 1e-12,
      `120Hz convergence drift for rate ${rate}: got ${v120}, expected ${expected}`,
    );
    assert.ok(
      Math.abs(v10 - v120) < 1e-12,
      `10Hz vs 120Hz parity failed for rate ${rate}: |${v10} - ${v120}|`,
    );
    assert.ok(
      Math.abs(v60 - v120) < 1e-12,
      `60Hz vs 120Hz parity failed for rate ${rate}: |${v60} - ${v120}|`,
    );
  }
});

test('expSmoothingFactor achieves uniform-step 10Hz, 60Hz, and 120Hz parity over 0.5s', () => {
  const duration = 0.5;
  const steps10Hz = uniformSteps(duration, 10);
  const steps60Hz = uniformSteps(duration, 60);
  const steps120Hz = uniformSteps(duration, 120);

  for (const rate of RATES) {
    const expected = 1 - Math.exp(-duration * rate);
    const v10 = simulateConvergence(steps10Hz, rate);
    const v60 = simulateConvergence(steps60Hz, rate);
    const v120 = simulateConvergence(steps120Hz, rate);

    assert.ok(Math.abs(v10 - expected) < 1e-12);
    assert.ok(Math.abs(v60 - expected) < 1e-12);
    assert.ok(Math.abs(v120 - expected) < 1e-12);
  }
});

test('expSmoothingFactor returns 0 for zero, negative, and non-finite inputs', () => {
  const invalidValues = [0, -0, -0.016, -10, Number.NaN, Infinity, -Infinity, undefined, null];

  for (const bad of invalidValues) {
    assert.equal(expSmoothingFactor(bad, 6), 0, `expected 0 for dt=${String(bad)}`);
    assert.equal(expSmoothingFactor(0.016, bad), 0, `expected 0 for rate=${String(bad)}`);
  }

  assert.equal(expSmoothingFactor(0, 0), 0);
  assert.equal(expSmoothingFactor(-1, -5), 0);
  assert.equal(expSmoothingFactor(Number.NaN, Number.NaN), 0);
});

test('expSmoothingFactor avoids single-frame snaps on frame spikes up to MAX_FRAME_STEP_SECONDS', () => {
  for (const rate of RATES) {
    const spikeFactor = expSmoothingFactor(MAX_FRAME_STEP_SECONDS, rate);
    assert.ok(
      spikeFactor > 0 && spikeFactor < 1,
      `expected spike factor in (0, 1) for rate ${rate}, got ${spikeFactor}`,
    );

    const smallerFactor = expSmoothingFactor(1 / 60, rate);
    assert.ok(
      smallerFactor > 0 && smallerFactor < spikeFactor,
      `expected 60Hz factor < spike factor for rate ${rate}`,
    );
  }

  // Even a multi-second spike remains finite and bounded in (0, 1].
  const extreme = expSmoothingFactor(10, 7);
  assert.ok(Number.isFinite(extreme) && extreme > 0 && extreme <= 1);
});

test('src/smoothing.js is dependency-free and wired into wayfinding.js and world.js', () => {
  const smoothingJs = readFileSync(new URL('../src/smoothing.js', import.meta.url), 'utf8');
  const wayfindingJs = readFileSync(new URL('../src/wayfinding.js', import.meta.url), 'utf8');
  const worldJs = readFileSync(new URL('../src/world.js', import.meta.url), 'utf8');

  assert.equal(/\bimport\b/.test(smoothingJs), false, 'src/smoothing.js must stay dependency-free');
  assert.match(wayfindingJs, /expSmoothingFactor\(dt,\s*6\)/);
  assert.match(worldJs, /expSmoothingFactor\(dt,\s*7\)/);
  assert.match(worldJs, /expSmoothingFactor\(dt,\s*3\)/);
  assert.match(worldJs, /expSmoothingFactor\(dt,\s*3\.5\)/);
  assert.equal(
    /Math\.min\(1,\s*dt\s*\*/.test(wayfindingJs),
    false,
    'src/wayfinding.js should not use linear Math.min(1, dt * k) smoothing',
  );
  assert.equal(
    /Math\.min\(1,\s*dt\s*\*/.test(worldJs),
    false,
    'src/world.js should not use linear Math.min(1, dt * k) smoothing',
  );
});
