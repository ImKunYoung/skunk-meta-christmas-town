import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  AXIS_ALIGN_EPS,
  finiteOr,
  positiveOr,
  pushLocalBox,
  pushLocalWalkSurface,
  pushRotatedBox,
  pushSplitPerimeterWall,
  regionNameFor,
  toWorldXN,
} from '../shared/district-collider-primitives.js';
import {
  AXIS_ALIGN_EPS as OVERLAY_AXIS_ALIGN_EPS,
  pushRotatedBox as overlayPushRotatedBox,
} from '../shared/overlay-colliders.js';

test('shared/district-collider-primitives.js is a zero-import leaf module with zero Three.js dependency', () => {
  const source = readFileSync(
    new URL('../shared/district-collider-primitives.js', import.meta.url),
    'utf8',
  );
  assert.doesNotMatch(
    source,
    /\bimport\s+[\s\S]*?\bfrom\s+['"]|import\s*\(|require\s*\(/,
    'shared/district-collider-primitives.js must have zero imports',
  );
  assert.doesNotMatch(
    source,
    /from\s+['"]three['"]|import\s*\(\s*['"]three['"]\s*\)/,
    'shared/district-collider-primitives.js must not import Three.js',
  );
});

test('district collider modules are decoupled from overlay modules and overlay-colliders re-exports primitives', () => {
  for (const rel of ['../shared/gothic-colliders.js', '../shared/wizarding-colliders.js']) {
    const source = readFileSync(new URL(rel, import.meta.url), 'utf8');
    assert.doesNotMatch(
      source,
      /overlay-colliders\.js|overlay-specs\.js/,
      `${rel} must not depend on overlay-colliders.js or overlay-specs.js`,
    );
  }
  assert.equal(OVERLAY_AXIS_ALIGN_EPS, AXIS_ALIGN_EPS);
  assert.equal(overlayPushRotatedBox, pushRotatedBox);
});

test('scalar and transform helpers preserve exact fallback and projection behavior', () => {
  assert.equal(AXIS_ALIGN_EPS, 1e-4);

  assert.equal(finiteOr(0, 7), 0);
  assert.equal(finiteOr(-3.5, 7), -3.5);
  assert.equal(finiteOr(Number.NaN, 7), 7);
  assert.equal(finiteOr(Number.POSITIVE_INFINITY, 7), 7);
  assert.equal(finiteOr('5', 7), 7);

  assert.equal(positiveOr(2.5, 9), 2.5);
  assert.equal(positiveOr(0, 9), 9);
  assert.equal(positiveOr(-1, 9), 9);
  assert.equal(positiveOr(Number.NaN, 9), 9);

  assert.deepEqual(toWorldXN(10, 20, 1, 0, 3, 4), [13, 24]);
  assert.deepEqual(toWorldXN(10, 20, 0, 1, 3, 4), [6, 23]);

  assert.equal(regionNameFor({ region: 'keep', id: 'm1' }, 'fallback'), 'keep');
  assert.equal(regionNameFor({ region: '', id: 'm1' }, 'fallback'), 'm1');
  assert.equal(regionNameFor({}, 'fallback'), 'fallback');

  const boxes = [];
  const obbs = [];
  pushLocalBox(boxes, obbs, 10, 20, 0, 1, 3, 4, 2, 5, 0, 3);
  assert.deepEqual(boxes, [[1, 11, 21, 25, 0, 3]]);
  assert.deepEqual(obbs, []);
});

test('pushLocalWalkSurface emits flat axis-aligned walks and rotated or sloped quads', () => {
  const walks = [];
  const quads = [];

  // Degenerate bounds are ignored.
  pushLocalWalkSurface(walks, quads, 'ignored', 0, 0, 1, 0, 2, 2, -1, 1, 0);
  pushLocalWalkSurface(walks, quads, 'ignored', 0, 0, 1, 0, -1, 1, 3, 3, 0);
  assert.deepEqual(walks, []);
  assert.deepEqual(quads, []);

  // Flat 0 deg (cosY = 1, sinY = 0) and 180 deg (cosY = -1, sinY = 0).
  pushLocalWalkSurface(walks, quads, 'flat-0', 10, 20, 1, 0, -2, 3, -1, 4, 1.5);
  pushLocalWalkSurface(walks, quads, 'flat-180', 10, 20, -1, 0, -2, 3, -1, 4, 1.5);
  // Flat 90 deg (cosY = 0, sinY = 1) and -90 deg (cosY = 0, sinY = -1).
  pushLocalWalkSurface(walks, quads, 'flat-90', 10, 20, 0, 1, -2, 3, -1, 4, 2.0);
  pushLocalWalkSurface(walks, quads, 'flat-270', 10, 20, 0, -1, -2, 3, -1, 4, 2.0);

  assert.deepEqual(walks, [
    ['flat-0', 8, 13, 19, 24, 1.5],
    ['flat-180', 7, 12, 16, 21, 1.5],
    ['flat-90', 6, 11, 18, 23, 2.0],
    ['flat-270', 9, 14, 17, 22, 2.0],
  ]);
  assert.deepEqual(quads, []);

  // Sloped axis-aligned ramp emits a quad with start edge at ln0 (h0) and end edge at ln1 (h1).
  pushLocalWalkSurface(walks, quads, 'ramp', 10, 20, 1, 0, -1, 1, 0, 4, 0, 2);
  // Flat diagonal surface emits a quad.
  const diag = Math.SQRT1_2;
  pushLocalWalkSurface(walks, quads, 'diag', 0, 0, diag, diag, -1, 1, -2, 2, 3);

  assert.equal(quads.length, 2);
  assert.deepEqual(quads[0], ['ramp', 9, 20, 11, 20, 11, 24, 9, 24, 0, 2]);
  assert.equal(quads[1][0], 'diag');
  assert.equal(quads[1][9], 3);
  assert.equal(quads[1][10], 3);
});

test('pushSplitPerimeterWall respects explicit 0.4 and 0.5 corner margins on both axes', () => {
  // Wide opening gets clamped to spanHalf - cornerMargin:
  // spanHalf = 5, opening = 20 -> halfOpen = 4.6 (margin 0.4) vs 4.5 (margin 0.5).
  const outGothic = { boxes: [], obbs: [] };
  pushSplitPerimeterWall(outGothic, 0, 0, 1, 0, 'x', 10, 5, 20, 0.4, 0, 2, 0.4);
  assert.equal(outGothic.boxes.length, 2);
  assert.equal(outGothic.obbs.length, 0);
  // Segment [-5, -4.6] -> x in [-5, -4.6], and [4.6, 5] -> x in [4.6, 5].
  assert.ok(Math.abs(outGothic.boxes[0][0] - -5) < 1e-9);
  assert.ok(Math.abs(outGothic.boxes[0][1] - -4.6) < 1e-9);
  assert.ok(Math.abs(outGothic.boxes[1][0] - 4.6) < 1e-9);
  assert.ok(Math.abs(outGothic.boxes[1][1] - 5) < 1e-9);

  const outWizarding = { boxes: [], obbs: [] };
  pushSplitPerimeterWall(outWizarding, 0, 0, 1, 0, 'x', 10, 5, 20, 0.4, 0, 2, 0.5);
  assert.equal(outWizarding.boxes.length, 2);
  assert.equal(outWizarding.obbs.length, 0);
  // Segment [-5, -4.5] -> x in [-5, -4.5], and [4.5, 5] -> x in [4.5, 5].
  assert.ok(Math.abs(outWizarding.boxes[0][0] - -5) < 1e-9);
  assert.ok(Math.abs(outWizarding.boxes[0][1] - -4.5) < 1e-9);
  assert.ok(Math.abs(outWizarding.boxes[1][0] - 4.5) < 1e-9);
  assert.ok(Math.abs(outWizarding.boxes[1][1] - 5) < 1e-9);

  // Axis 'n' splits along north coordinate and places wall at fixedCoord along x.
  const outNorth = { boxes: [], obbs: [] };
  pushSplitPerimeterWall(outNorth, 0, 0, 1, 0, 'n', 8, 5, 20, 0.4, 1, 3, 0.5);
  assert.equal(outNorth.boxes.length, 2);
  assert.ok(Math.abs(outNorth.boxes[0][0] - 7.8) < 1e-9);
  assert.ok(Math.abs(outNorth.boxes[0][1] - 8.2) < 1e-9);
  assert.ok(Math.abs(outNorth.boxes[0][2] - -5) < 1e-9);
  assert.ok(Math.abs(outNorth.boxes[0][3] - -4.5) < 1e-9);
  assert.ok(Math.abs(outNorth.boxes[1][2] - 4.5) < 1e-9);
  assert.ok(Math.abs(outNorth.boxes[1][3] - 5) < 1e-9);

  // Zero opening emits a single continuous wall segment.
  const outClosed = { boxes: [], obbs: [] };
  pushSplitPerimeterWall(outClosed, 0, 0, 1, 0, 'x', 4, 6, 0, 0.5, 0, 2, 0.4);
  assert.deepEqual(outClosed.boxes, [[-6, 6, 3.75, 4.25, 0, 2]]);
  assert.deepEqual(outClosed.obbs, []);
});

test('pushSplitPerimeterWall shifts and clamps opening interval using optional openingOffset', () => {
  // Off-center opening along 'n' axis (matching turret entry alignment: spanHalf=3.252, opening=2, offset=0.4).
  const outOffset = { boxes: [], obbs: [] };
  pushSplitPerimeterWall(
    outOffset,
    -18.8,
    547,
    1,
    0,
    'n',
    3.072,
    3.252,
    2,
    0.36,
    32.9,
    34.0,
    0.4,
    0.4,
  );
  assert.equal(outOffset.boxes.length, 2);
  assert.equal(outOffset.obbs.length, 0);
  // South flank: [547 - 3.252, 547 - 0.6] = [543.748, 546.4]
  assert.ok(Math.abs(outOffset.boxes[0][2] - (547 - 3.252)) < 1e-6);
  assert.ok(Math.abs(outOffset.boxes[0][3] - 546.4) < 1e-6);
  // North flank: [547 + 1.4, 547 + 3.252] = [548.4, 550.252]
  assert.ok(Math.abs(outOffset.boxes[1][2] - 548.4) < 1e-6);
  assert.ok(Math.abs(outOffset.boxes[1][3] - (547 + 3.252)) < 1e-6);

  // Large positive offset clamps openingEnd at +spanHalf, leaving only the negative flank.
  const outClamped = { boxes: [], obbs: [] };
  pushSplitPerimeterWall(outClamped, 0, 0, 1, 0, 'x', 2, 4, 2, 0.4, 0, 1.1, 0.4, 3.5);
  assert.equal(outClamped.boxes.length, 1);
  assert.ok(Math.abs(outClamped.boxes[0][0] - -4) < 1e-9);
  assert.ok(Math.abs(outClamped.boxes[0][1] - 2.5) < 1e-9);

  // Negative offset shifts opening toward -spanHalf.
  const outNeg = { boxes: [], obbs: [] };
  pushSplitPerimeterWall(outNeg, 0, 0, 1, 0, 'x', 2, 5, 2, 0.4, 0, 1.1, 0.4, -1.5);
  assert.equal(outNeg.boxes.length, 2);
  assert.ok(Math.abs(outNeg.boxes[0][0] - -5) < 1e-9);
  assert.ok(Math.abs(outNeg.boxes[0][1] - -2.5) < 1e-9);
  assert.ok(Math.abs(outNeg.boxes[1][0] - -0.5) < 1e-9);
  assert.ok(Math.abs(outNeg.boxes[1][1] - 5) < 1e-9);
});
