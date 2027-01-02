import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import * as THREE from 'three';
import district from '../shared/district.json' with { type: 'json' };
import { PLAYER_RADIUS } from '../shared/movement-constants.js';
import {
  AXIS_ALIGN_EPS,
  deriveOverlayColliders,
  deriveRuntimeBenchColliders,
  pushRotatedBox,
} from '../shared/overlay-colliders.js';
import {
  CASA_HEARTH_SPEC,
  localToWorldXN,
  RUNTIME_BENCH_BOUNDS,
  RUNTIME_BENCH_PARTS,
} from '../shared/overlay-specs.js';
import {
  CABLE_PLATFORM_RAMP_GUARDRAIL_HALF_THICKNESS,
  CABLE_PLATFORM_RAMP_GUARDRAIL_HEIGHT,
  CABLE_PLATFORM_RAMP_GUARDRAIL_OFFSET,
  deriveCablePlatformColliders,
  getCableBoardingPlatformSpecs,
} from '../shared/transit-platform-specs.js';
import { buildExpansionOverlays, createRuntimeBenches } from '../src/expansion-overlays.js';
import { createTransitSystem } from '../src/transit.js';
import { worldCounts } from './helpers/world-manifest.js';

function obbCorners2D(cx, cn, hw, hd, c, s) {
  const ux = c * hw;
  const un = s * hw;
  const vx = -s * hd;
  const vn = c * hd;
  return [
    [cx - ux - vx, cn - un - vn],
    [cx + ux - vx, cn + un - vn],
    [cx + ux + vx, cn + un + vn],
    [cx - ux + vx, cn - un + vn],
  ];
}

function obbsIntersect3D(a, b, eps = 1e-4) {
  if (a.top <= b.bottom + eps || b.top <= a.bottom + eps) return false;
  const ca = obbCorners2D(a.cx, a.cn, a.hw, a.hd, a.c, a.s);
  const cb = obbCorners2D(b.cx, b.cn, b.hw, b.hd, b.c, b.s);
  const axes = [
    [a.c, a.s],
    [-a.s, a.c],
    [b.c, b.s],
    [-b.s, b.c],
  ];
  for (const [ax, an] of axes) {
    let minA = Infinity;
    let maxA = -Infinity;
    let minB = Infinity;
    let maxB = -Infinity;
    for (const [x, n] of ca) {
      const p = x * ax + n * an;
      if (p < minA) minA = p;
      if (p > maxA) maxA = p;
    }
    for (const [x, n] of cb) {
      const p = x * ax + n * an;
      if (p < minB) minB = p;
      if (p > maxB) maxB = p;
    }
    if (maxA <= minB + eps || maxB <= minA + eps) return false;
  }
  return true;
}

function colliderToObbRecord(derived) {
  if (derived.boxes.length === 1) {
    const [x0, x1, n0, n1, bottom, top] = derived.boxes[0];
    return {
      cx: (x0 + x1) * 0.5,
      cn: (n0 + n1) * 0.5,
      hw: (x1 - x0) * 0.5,
      hd: (n1 - n0) * 0.5,
      c: 1,
      s: 0,
      bottom,
      top,
    };
  }
  assert.equal(derived.obbs.length, 1, 'expected exactly one box or one OBB');
  const [cx, cn, hw, hd, c, s, bottom, top] = derived.obbs[0];
  return { cx, cn, hw, hd, c, s, bottom, top };
}

test('pushRotatedBox ignores non-positive dimensions and emits axis-aligned boxes or OBBs for valid boxes', () => {
  assert.equal(AXIS_ALIGN_EPS, 1e-4);

  const boxes = [];
  const obbs = [];
  const diag = Math.SQRT1_2;

  // Non-positive halfW, halfD, or top <= bottom (including NaN) must be ignored.
  pushRotatedBox(boxes, obbs, 1, 2, 0, 1, 1, 0, 0, 2);
  pushRotatedBox(boxes, obbs, 1, 2, -0.5, 1, 1, 0, 0, 2);
  pushRotatedBox(boxes, obbs, 1, 2, 1, 0, 0, 1, 0, 2);
  pushRotatedBox(boxes, obbs, 1, 2, 1, -0.5, diag, diag, 0, 2);
  pushRotatedBox(boxes, obbs, 1, 2, 1, 1, 1, 0, 2, 2);
  pushRotatedBox(boxes, obbs, 1, 2, 1, 1, diag, diag, 3, 2);
  pushRotatedBox(boxes, obbs, 1, 2, Number.NaN, 1, 1, 0, 0, 2);
  pushRotatedBox(boxes, obbs, 1, 2, 1, Number.NaN, 1, 0, 0, 2);
  pushRotatedBox(boxes, obbs, 1, 2, 1, 1, 1, 0, 0, Number.NaN);
  assert.deepEqual(boxes, []);
  assert.deepEqual(obbs, []);

  // Valid axis-aligned (0 deg), 90 deg, and diagonal boxes emit expected records.
  pushRotatedBox(boxes, obbs, 10, 20, 2, 3, 1, 0, 1, 4);
  pushRotatedBox(boxes, obbs, 10, 20, 2, 3, 0, 1, 1, 4);
  pushRotatedBox(boxes, obbs, 10, 20, 2, 3, diag, diag, 1, 4);
  assert.deepEqual(boxes, [
    [8, 12, 17, 23, 1, 4],
    [7, 13, 18, 22, 1, 4],
  ]);
  assert.deepEqual(obbs, [[10, 20, 2, 3, diag, diag, 1, 4]]);
});

test('shared/overlay-specs.js, shared/overlay-colliders.js, and shared/transit-platform-specs.js have zero Three.js dependency', () => {
  for (const rel of [
    '../shared/overlay-specs.js',
    '../shared/overlay-colliders.js',
    '../shared/transit-platform-specs.js',
  ]) {
    const src = readFileSync(new URL(rel, import.meta.url), 'utf8');
    assert.doesNotMatch(
      src,
      /from\s+['"]three['"]|import\s*\(\s*['"]three['"]\s*\)/,
      `${rel} must remain pure JavaScript with zero Three.js imports`,
    );
  }
  const transitSpecSrc = readFileSync(
    new URL('../shared/transit-platform-specs.js', import.meta.url),
    'utf8',
  );
  assert.doesNotMatch(
    transitSpecSrc,
    /from\s+['"]\.\/(transit|navigation|navigation-core)\.js['"]/,
    'shared/transit-platform-specs.js must remain a leaf module with no circular transit/navigation imports',
  );
});

test('all 13 casa-hearth overlays align jamb colliders within 0.01m and emit elliptical-footprint rotated plinth colliders', () => {
  const hearths = district.overlays.filter((o) => o.kind === 'casa-hearth');
  assert.equal(hearths.length, 13, `expected 13 casa-hearth overlays, got ${hearths.length}`);

  const mat = new THREE.Matrix4();
  const pos = new THREE.Vector3();
  const quat = new THREE.Quaternion();
  const scale = new THREE.Vector3();

  for (const def of hearths) {
    const scene = new THREE.Scene();
    const built = buildExpansionOverlays(scene, [def]);
    const stoneMesh = built.group.children.find(
      (m) => m.isBatchedMesh && m.material.color.getHex() === 0x3b2854,
    );
    assert.ok(stoneMesh, `expected stone BatchedMesh for ${def.id}`);
    // 0: plinth, 1-2: jambs, 3-4: chimney flue piers, 5: ember grate (grounded supports)
    assert.equal(
      stoneMesh.instanceCount,
      6,
      `expected plinth + 2 jambs + 2 flue piers + ember grate for ${def.id}`,
    );

    // Instance 0 is the hearth plinth; instances 1 and 2 are the stone jambs
    stoneMesh.getMatrixAt(0, mat);
    mat.decompose(pos, quat, scale);
    const visualPlinthCenter = [pos.x, -pos.z];
    const visualPlinthHalfW = 0.65 * scale.x;
    const visualPlinthHalfD = 0.65 * scale.z;
    const visualPlinthHeight = 0.4 * scale.y;

    const visualJambs = [];
    for (let i = 1; i <= 2; i++) {
      stoneMesh.getMatrixAt(i, mat);
      mat.decompose(pos, quat, scale);
      visualJambs.push([pos.x, -pos.z]);
    }
    built.dispose();

    const derived = deriveOverlayColliders([def]);
    assert.equal(
      derived.boxes.length + derived.obbs.length,
      1,
      `${def.id}: expected 1 rotated plinth box/OBB`,
    );
    assert.equal(
      derived.circles.length,
      2,
      `${def.id}: expected 2 jamb circles (no circular plinth)`,
    );

    const plinth = colliderToObbRecord(derived);
    assert.ok(
      Math.hypot(plinth.cx - visualPlinthCenter[0], plinth.cn - visualPlinthCenter[1]) < 1e-4,
      `${def.id}: plinth center mismatch`,
    );
    // Axis-aligned 90-degree rotations may swap (hw, hd), so compare sorted extents
    const sortedDerived = [plinth.hw, plinth.hd].sort((a, b) => a - b);
    const sortedVisual = [visualPlinthHalfW, visualPlinthHalfD].sort((a, b) => a - b);
    assert.ok(
      Math.abs(sortedDerived[0] - CASA_HEARTH_SPEC.plinthHalfD) < 1e-4 &&
        Math.abs(sortedDerived[0] - sortedVisual[0]) < 1e-4,
      `${def.id}: plinth depth ${sortedDerived[0]} must match 0.3770m (visual ${sortedVisual[0]})`,
    );
    assert.ok(
      Math.abs(sortedDerived[1] - CASA_HEARTH_SPEC.plinthHalfW) < 1e-4 &&
        Math.abs(sortedDerived[1] - sortedVisual[1]) < 1e-4,
      `${def.id}: plinth width ${sortedDerived[1]} must match 0.7475m (visual ${sortedVisual[1]})`,
    );
    assert.ok(
      Math.abs(plinth.top - plinth.bottom - visualPlinthHeight) < 1e-4,
      `${def.id}: plinth height mismatch`,
    );

    for (let k = 0; k < 2; k++) {
      const [vx, vn] = visualJambs[k];
      const [cx, cn, r] = derived.circles[k];
      const dist = Math.hypot(vx - cx, vn - cn);
      assert.ok(
        dist < 0.01,
        `${def.id}: jamb[${k}] drifted by ${dist.toFixed(4)}m (visual ${vx}, ${vn} vs collider ${cx}, ${cn})`,
      );
      assert.ok(Math.abs(r - CASA_HEARTH_SPEC.jambRadius) < 1e-4);
    }
  }
});

test('all 38 runtime bench colliders enclose rendered bench geometry (seat, armrests, crest, side lantern) with zero static wall clipping', () => {
  assert.equal(RUNTIME_BENCH_BOUNDS.minX, -1.24);
  assert.equal(RUNTIME_BENCH_BOUNDS.maxX, 1.01);
  assert.equal(RUNTIME_BENCH_BOUNDS.minZ, -0.28);
  assert.equal(RUNTIME_BENCH_BOUNDS.maxZ, 0.3);
  assert.equal(RUNTIME_BENCH_BOUNDS.minY, 0);
  assert.equal(RUNTIME_BENCH_BOUNDS.maxY, 1.13);

  const runtimeBenches = district.benches.filter((b) => b.runtime);
  assert.equal(
    runtimeBenches.length,
    worldCounts.runtimeBenches,
    `expected ${worldCounts.runtimeBenches} runtime benches, got ${runtimeBenches.length}`,
  );

  const scene = new THREE.Scene();
  const handle = createRuntimeBenches(scene, district.benches);
  assert.ok(handle, 'expected runtime bench InstancedMesh');
  handle.mesh.geometry.computeBoundingBox();
  const localBox = handle.mesh.geometry.boundingBox;

  assert.ok(Math.abs(localBox.min.x - RUNTIME_BENCH_BOUNDS.minX) < 1e-4);
  assert.ok(Math.abs(localBox.max.x - RUNTIME_BENCH_BOUNDS.maxX) < 1e-4);
  assert.ok(Math.abs(localBox.min.y - RUNTIME_BENCH_BOUNDS.minY) < 1e-4);
  assert.ok(Math.abs(localBox.max.y - RUNTIME_BENCH_BOUNDS.maxY) < 1e-4);
  assert.ok(Math.abs(localBox.min.z - RUNTIME_BENCH_BOUNDS.minZ) < 1e-4);
  assert.ok(Math.abs(localBox.max.z - RUNTIME_BENCH_BOUNDS.maxZ) < 1e-4);

  const staticBoxes = district.boxes.map(([x0, x1, n0, n1, bottom, top]) => ({
    cx: (x0 + x1) * 0.5,
    cn: (n0 + n1) * 0.5,
    hw: (x1 - x0) * 0.5,
    hd: (n1 - n0) * 0.5,
    c: 1,
    s: 0,
    bottom,
    top,
  }));
  const staticObbs = district.obbs.map(([cx, cn, hw, hd, c, s, bottom, top]) => ({
    cx,
    cn,
    hw,
    hd,
    c,
    s,
    bottom,
    top,
  }));

  const mat = new THREE.Matrix4();
  const corner = new THREE.Vector3();

  for (let i = 0; i < runtimeBenches.length; i++) {
    const b = runtimeBenches[i];
    const derived = deriveRuntimeBenchColliders([b], [], []);
    assert.equal(
      derived.boxes.length + derived.obbs.length,
      1,
      `bench ${b.id} must emit exactly 1 collider`,
    );
    const obb = colliderToObbRecord(derived);

    // Every corner of every part in RUNTIME_BENCH_PARTS must be enclosed by the derived collider
    handle.mesh.getMatrixAt(i, mat);
    for (const [pcx, pcy, pcz, psx, psy, psz] of RUNTIME_BENCH_PARTS) {
      for (const sx of [-0.5, 0.5]) {
        for (const sy of [-0.5, 0.5]) {
          for (const sz of [-0.5, 0.5]) {
            corner.set(pcx + sx * psx, pcy + sy * psy, pcz + sz * psz).applyMatrix4(mat);
            const wx = corner.x;
            const wn = -corner.z;
            const wy = corner.y;
            const rx = wx - obb.cx;
            const rn = wn - obb.cn;
            const lx = rx * obb.c + rn * obb.s;
            const ln = -rx * obb.s + rn * obb.c;
            assert.ok(
              Math.abs(lx) <= obb.hw + 1e-4 &&
                Math.abs(ln) <= obb.hd + 1e-4 &&
                wy >= obb.bottom - 1e-4 &&
                wy <= obb.top + 1e-4,
              `bench ${b.id} visual corner (${wx.toFixed(3)}, ${wy.toFixed(3)}, ${wn.toFixed(3)}) outside collider`,
            );
          }
        }
      }
    }

    // Verify collider center matches localToWorldXN(b.x, b.north, -yaw, centerX, centerZ)
    const [expectedCx, expectedCn] = localToWorldXN(
      b.x,
      b.north,
      -(b.yaw ?? 0),
      RUNTIME_BENCH_BOUNDS.centerX,
      RUNTIME_BENCH_BOUNDS.centerZ,
    );
    assert.ok(
      Math.hypot(obb.cx - expectedCx, obb.cn - expectedCn) < 1e-4,
      `bench ${b.id} collider center mismatch`,
    );

    // Zero intersection with any static building wall box or OBB
    for (const wall of staticBoxes) {
      assert.equal(
        obbsIntersect3D(obb, wall),
        false,
        `bench ${b.id} clips static box wall at (${wall.cx.toFixed(2)}, ${wall.cn.toFixed(2)})`,
      );
    }
    for (const wall of staticObbs) {
      assert.equal(
        obbsIntersect3D(obb, wall),
        false,
        `bench ${b.id} clips static OBB wall at (${wall.cx.toFixed(2)}, ${wall.cn.toFixed(2)})`,
      );
    }
  }

  handle.dispose();
});

test('meeting-mirador presentation screen is centered at x=184 across district.json, art/coco_world.py, and src/presentation-screens.js', () => {
  const miradorScreen = district.meetingScreens.find((m) => m.spotId === 'meeting-mirador');
  assert.ok(miradorScreen, 'expected meeting-mirador in district.meetingScreens');
  assert.equal(miradorScreen.x, 184, 'meeting-mirador screen must align at x=184 in district.json');

  const miradorSpot = district.spots.find((s) => s.id === 'meeting-mirador');
  assert.ok(miradorSpot, 'expected meeting-mirador in district.spots');
  assert.equal(
    Math.abs(miradorScreen.x - miradorSpot.x),
    0,
    'meeting-mirador screen must have 0.00m horizontal offset from room center',
  );

  const miradorWalk = district.walks.find((w) => w[0] === 'Sala Mirador · 스카이 전망 회의실');
  if (miradorWalk) {
    const walkCenterX = (miradorWalk[1] + miradorWalk[2]) * 0.5;
    assert.ok(
      Math.abs(miradorScreen.x - walkCenterX) < 1e-4,
      `meeting-mirador screen x=${miradorScreen.x} must match Sala Mirador walk center ${walkCenterX}`,
    );
  }

  const presSrc = readFileSync(new URL('../src/presentation-screens.js', import.meta.url), 'utf8');
  assert.match(
    presSrc,
    /\{\s*spotId:\s*'meeting-mirador',\s*x:\s*184,\s*y:\s*10\.65,\s*north:\s*186\.64\s*\}/,
    'DEFAULT_MEETING_SCREEN_MOUNTS must center meeting-mirador at x: 184',
  );

  const cocoWorldSrc = readFileSync(new URL('../art/coco_world.py', import.meta.url), 'utf8');
  assert.match(
    cocoWorldSrc,
    /'spotId':\s*'meeting-mirador',\s*'x':\s*184,/,
    'MEETING_SCREENS in art/coco_world.py must center meeting-mirador at x: 184',
  );
});

test('cable boarding platform colliders match rendered src/transit.js terminal specs across all four terminals', () => {
  const specs = getCableBoardingPlatformSpecs(district.transit.cablecars);
  const derived = deriveCablePlatformColliders(district.transit.cablecars);
  assert.equal(specs.length, 4, 'expected 4 cable boarding platform specs');
  assert.equal(derived.walks.length, 4, 'expected 4 walkable landing surfaces');
  assert.equal(derived.quads.length, 4, 'expected 4 sloped ramp quads');
  assert.ok(
    derived.boxes.length >= 12,
    `expected 8 pier boxes plus under-ramp obstacle boxes, got ${derived.boxes.length}`,
  );
  assert.equal(
    derived.obbs.length,
    0,
    'orthogonal boarding platforms should emit axis-aligned boxes',
  );

  const scene = new THREE.Scene();
  const sys = createTransitSystem(scene);
  try {
    const boardingMesh = scene.children.find((obj) => obj.name === 'cable-boarding-platforms');
    const terminals = boardingMesh?.userData?.terminals ?? [];
    assert.equal(terminals.length, 4, 'expected 4 rendered cable boarding platform terminals');

    for (let i = 0; i < specs.length; i++) {
      const spec = specs[i];
      const rendered = terminals.find((t) => t.id === spec.id);
      assert.ok(rendered, `expected rendered terminal metadata for ${spec.id}`);

      // Walkable landing bounds match rendered landing slab exactly
      const walk = derived.walks[i];
      assert.ok(Math.abs(walk[1] - rendered.landingBounds.xMin) < 1e-4);
      assert.ok(Math.abs(walk[2] - rendered.landingBounds.xMax) < 1e-4);
      assert.ok(Math.abs(walk[3] - rendered.landingBounds.nMin) < 1e-4);
      assert.ok(Math.abs(walk[4] - rendered.landingBounds.nMax) < 1e-4);
      assert.ok(Math.abs(walk[5] - rendered.dockedFloorY) < 1e-4);

      // Every rendered pier box has an exact matching obstacle collider box
      for (const pier of rendered.pierBoxes) {
        const matched = derived.boxes.some(
          (b) =>
            Math.abs(b[0] - pier.xMin) < 1e-4 &&
            Math.abs(b[1] - pier.xMax) < 1e-4 &&
            Math.abs(b[2] - pier.nMin) < 1e-4 &&
            Math.abs(b[3] - pier.nMax) < 1e-4 &&
            Math.abs(b[4] - pier.yMin) < 1e-4 &&
            Math.abs(b[5] - pier.yMax) < 1e-4,
        );
        assert.equal(
          matched,
          true,
          `${spec.id}: rendered pier ${JSON.stringify(pier)} missing exact collider box`,
        );
      }

      // Both ramp side-guardrail collider boxes match rendered stringer/handrail placement
      // and never protrude past rampEnd
      const [rx0, rn0, ry0] = spec.layout.rampStart;
      const [rx1, rn1, ry1] = spec.layout.rampEnd;
      const horiz = Math.hypot(rx1 - rx0, rn1 - rn0);
      const ux = (rx1 - rx0) / horiz;
      const expectedRailXEnd = rx1 - ux * PLAYER_RADIUS;
      const expectedXMin = Math.min(rx0, expectedRailXEnd);
      const expectedXMax = Math.max(rx0, expectedRailXEnd);
      const expectedTop = Math.max(ry0, ry1) + CABLE_PLATFORM_RAMP_GUARDRAIL_HEIGHT;
      const lateralCenter = spec.layout.rampWidth * 0.5 + CABLE_PLATFORM_RAMP_GUARDRAIL_OFFSET;
      for (const side of [-1, 1]) {
        const nCenter = rn0 + side * lateralCenter;
        const expectedNMin = nCenter - CABLE_PLATFORM_RAMP_GUARDRAIL_HALF_THICKNESS;
        const expectedNMax = nCenter + CABLE_PLATFORM_RAMP_GUARDRAIL_HALF_THICKNESS;
        const matchedRail = derived.boxes.some(
          (b) =>
            Math.abs(b[0] - expectedXMin) < 1e-4 &&
            Math.abs(b[1] - expectedXMax) < 1e-4 &&
            Math.abs(b[2] - expectedNMin) < 1e-4 &&
            Math.abs(b[3] - expectedNMax) < 1e-4 &&
            Math.abs(b[4] - spec.layout.baseY) < 1e-4 &&
            Math.abs(b[5] - expectedTop) < 1e-4,
        );
        assert.equal(
          matchedRail,
          true,
          `${spec.id}: missing side-guardrail collider box on side=${side}`,
        );
        assert.ok(
          expectedXMin >= rendered.rampBounds.xMin - 1e-6 &&
            expectedXMax <= rendered.rampBounds.xMax + 1e-6,
          `${spec.id}: side-guardrail collider must not protrude past rampBounds`,
        );
      }
    }
  } finally {
    sys.dispose();
  }
});
