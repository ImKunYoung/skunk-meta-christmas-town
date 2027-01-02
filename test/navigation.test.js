import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import district from '../shared/district.json' with { type: 'json' };
import {
  MAX_CREDIT,
  MAX_FRAME_STEP_SECONDS,
  MOVE_SEND_INTERVAL_MS,
} from '../shared/movement-constants.js';
import {
  allTransitPlatforms,
  canStand,
  clipCameraSegment,
  findStandableOffset,
  floorAt,
  getFloorBounds,
  isIndexed,
  moveFloor,
  RUN_SPEED,
  regionAt,
  resolveSlidingStep,
  spawns,
  spots,
  surfaceNormalAt,
} from '../shared/navigation.js';
import { createNavigation, expandDistrictNav } from '../shared/navigation-core.js';
import { quantizeMoveCoord } from '../shared/navigation-shared.js';
import {
  deriveOverlayColliders,
  deriveRuntimeBenchColliders,
  deriveRuntimeColliders,
} from '../shared/overlay-colliders.js';
import { getTrolleyInfillLandingPiers } from '../shared/overlay-specs.js';
import { countSolidOverlayProps, worldCounts } from './helpers/world-manifest.js';

const FLOOR_EPSILON = 1e-6;

function sameFloor(actual, expected) {
  return actual !== undefined && Math.abs(actual - expected) < FLOOR_EPSILON;
}

function assertFloor(actual, expected, location) {
  assert.ok(sameFloor(actual, expected), `${location}: expected floor ${expected}, got ${actual}`);
}

function traverse(waypoints, floor) {
  assert.ok(canStand(...waypoints[0], floor), `${waypoints[0]} at floor ${floor} is blocked`);
  for (let i = 1; i < waypoints.length; i++) {
    const nextFloor = moveFloor(...waypoints[i - 1], ...waypoints[i], floor);
    assert.notEqual(
      nextFloor,
      undefined,
      `${waypoints[i - 1]} → ${waypoints[i]} is blocked from floor ${floor}`,
    );
    floor = nextFloor;
  }
  return floor;
}

function exploreCity([startX, startNorth, startFloor]) {
  assert.ok(canStand(startX, startNorth, startFloor), 'the route must start on a standable floor');
  const step = 0.75;
  const queue = [[0, 0, startFloor]];
  const seen = new Set([`0,0,${Math.round(startFloor * 20)}`]);
  const dirs = [
    [-1, 0],
    [1, 0],
    [0, -1],
    [0, 1],
  ];
  const grid = new Map();
  let minX = startX,
    maxX = startX,
    minN = startNorth,
    maxN = startNorth;

  for (let head = 0; head < queue.length; head++) {
    const [gx, gn, fl] = queue[head];
    const x = startX + gx * step;
    const north = startNorth + gn * step;
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (north < minN) minN = north;
    if (north > maxN) maxN = north;
    const cellKey = `${Math.floor(x / 4)},${Math.floor(north / 4)}`;
    let arr = grid.get(cellKey);
    if (!arr) {
      arr = [];
      grid.set(cellKey, arr);
    }
    arr.push([x, north, fl]);

    for (const [dx, dn] of dirs) {
      const nx = gx + dx;
      const nn = gn + dn;
      const nf = moveFloor(x, north, startX + nx * step, startNorth + nn * step, fl);
      if (nf === undefined) continue;
      const key = `${nx},${nn},${Math.round(nf * 20)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      queue.push([nx, nn, nf]);
    }
  }
  return { grid, bounds: { minX, maxX, minN, maxN }, count: queue.length };
}

function canReach(grid, tx, ty, tz, tolXY = 1.6, tolZ = 0.35, exactSweep = true) {
  const cx = Math.floor(tx / 4);
  const cy = Math.floor(ty / 4);
  for (let dx = -1; dx <= 1; dx++) {
    for (let dy = -1; dy <= 1; dy++) {
      const arr = grid.get(`${cx + dx},${cy + dy}`);
      if (!arr) continue;
      for (const [nx, ny, nz] of arr) {
        if (Math.hypot(nx - tx, ny - ty) > tolXY || Math.abs(nz - tz) > tolZ) continue;
        if (!exactSweep) return true;
        const arrived = moveFloor(nx, ny, tx, ty, nz);
        if (arrived !== undefined && Math.abs(arrived - tz) < 0.25) return true;
      }
    }
  }
  return false;
}

test('all arrivals can enter the gate and walk upstairs into the central plaza', () => {
  for (const spawn of spawns) {
    assert.equal(traverse([spawn, [0, 30], [0, 48], [0, 54], [0, 64], [0, 74]], 0), 0.9);
  }
  assert.equal(regionAt(0, 74, 0.9)?.[0], 'Plaza of Memories');
  assert.equal(floorAt(0, 53, 0.45), 0.45);
  assert.equal(floorAt(0, 74, 0.9), 0.9);
});

test('lookout stairs and the high belfry walk form a complete loop', () => {
  const belfry = traverse(
    [
      [0, 74],
      [10, 77],
      [16, 80],
      [21, 80],
      [28, 80],
      [28, 95],
      [28, 98],
      [0, 98],
    ],
    0.9,
  );
  assert.equal(belfry, 2.7);
  assert.equal(
    traverse(
      [
        [0, 98],
        [-28, 98],
        [-28, 95],
        [-28, 80],
        [-21, 80],
        [-16, 80],
        [-10, 77],
        [0, 74],
      ],
      belfry,
    ),
    0.9,
  );
  assertFloor(floorAt(22, 80, 1.875), 1.875, 'east lookout stair');
  assertFloor(floorAt(-22, 80, 1.875), 1.875, 'west lookout stair');
  assert.equal(floorAt(0, 98, 2.7), 2.7);
});

test('bridge edges, solid building walls, gate walls, and the ofrenda block walking, while doorways open into interiors', () => {
  assert.ok(!canStand(4, 20, 0), 'body radius keeps the visitor inboard of the bridge');
  assert.ok(!canStand(-36, 76, 2.7), 'lookout drops outside alley junctions are impassable');
  assert.equal(
    moveFloor(9, 38, 1, 45, 0),
    undefined,
    'a move cannot cut through a gate tower side wall',
  );
  // Gate tower IS enterable straight through its south doorway!
  assertFloor(
    traverse(
      [
        [6, 39.5],
        [6, 42.3],
      ],
      0,
    ),
    0,
    'enterable arrival checkpoint room',
  );
  // Plaza corner building wall blocks walking through its solid flank, while its doorway enters inside!
  assert.ok(!canStand(13.1, 71.2, 0.9), 'solid rear wall of Lantern Street shop blocks movement');
  assertFloor(
    traverse(
      [
        [8.2, 71.2],
        [11.0, 71.2],
      ],
      0.9,
    ),
    0.9,
    'enterable Lantern Street shop interior',
  );
  assert.equal(moveFloor(0, 74, 0, 89, 0.9), undefined, 'a move cannot tunnel through the ofrenda');
  assert.ok(!canStand(9.2, 84.85, 0.9), 'the alebrije pedestal has a solid base');
  assert.equal(
    traverse(
      [
        [0, 74],
        [4.2, 74],
        [4.2, 86],
        [0, 89],
      ],
      0.9,
    ),
    0.9,
  );
});

test('both terrace stairs lead from the belfry to the galleries and the Crown Overlook', () => {
  for (const side of [-1, 1]) {
    const crown = traverse(
      [
        [side * 28, 97],
        [side * 28, 113],
        [side * 28, 124],
        [side * 37, 124],
        [side * 37, 137],
        [side * 25, 137],
        [side * 25, 126],
        [side * 2, 126],
        [side * 2, 132],
        [0, 141],
        [0, 146],
        [0, 156],
        [side * 12, 160],
      ],
      2.7,
    );
    assert.equal(crown, 8.1);
    assertFloor(floorAt(side * 28, 105, 4.05), 4.05, 'terrace stair');
  }
  assert.equal(regionAt(0, 132, 5.4)?.[0], 'Lantern Quarter');
  assert.equal(floorAt(0, 156, 8.1), 8.1);
  // Lantern market building solid side wall blocks walking through walls, while its open south doorway enters inside!
  assert.ok(!canStand(15.2, 119.45, 5.4), 'a lantern market building has solid side walls');
  assertFloor(
    traverse(
      [
        [12.52, 116.2],
        [12.52, 119.3],
      ],
      5.4,
    ),
    5.4,
    'enterable Lantern Quarter shop',
  );
  assert.ok(!canStand(-10, 162.9, 8.1), 'the overlook has a guarded drop');
});

test('the west gate and Crown stairs connect both ends of the main district to the city below', () => {
  const westStair = [
    [0, 47],
    [-20, 47],
    [-20, 34],
    [-59, 34],
  ];
  assertFloor(traverse(westStair, 0), -3.6, 'west causeway');
  assertFloor(traverse([...westStair].reverse(), -3.6), 0, 'arrival gate');
  const crownStair = [
    [0, 157.5],
    [12, 157.5],
    [12, 164],
    [12, 190],
    [14, 190],
  ];
  assertFloor(traverse(crownStair, 8.1), -3.6, 'north causeway');
  assertFloor(traverse([...crownStair].reverse(), -3.6), 8.1, 'Crown Overlook');
});

test('the east switchback preserves stacked floors and only connects its flights at the landings', () => {
  const rampExit = [18.6, 47];
  const lowerStreet = traverse([spawns[0], [0, 30], [0, 47], [8.5, 47], rampExit], 0);
  assertFloor(lowerStreet, -3.6, 'east gate ramp exit');

  const inner = 51.15;
  const outer = 53.69;
  const south = 41.8;
  const middle = 46.3;
  const nearTurn = 49.49;
  const north = 50.6;
  const lower = traverse([rampExit, [20, 47], [20, 34], [51.15, 34], [inner, south]], lowerStreet);
  assertFloor(lower, -3.6, 'east switchback base reached from the lower street');

  const first = traverse(
    [
      [inner, south],
      [inner, middle],
    ],
    lower,
  );
  assertFloor(first, -2.1875, 'first flight midpoint');
  assert.equal(
    moveFloor(inner, middle, outer, middle, first),
    undefined,
    'cannot sidestep across the flight gap',
  );

  const innerTop = traverse(
    [
      [inner, middle],
      [inner, nearTurn],
    ],
    first,
  );
  const turn = traverse(
    [
      [inner, nearTurn],
      [inner, north],
      [outer, north],
    ],
    innerTop,
  );
  assertFloor(turn, -0.9, 'north landing');
  const outerTop = traverse(
    [
      [outer, north],
      [outer, nearTurn],
    ],
    turn,
  );
  assert.ok(
    Math.abs(innerTop - outerTop) < 0.02,
    'the flight edges are nearly level just before the landing',
  );
  assert.equal(
    moveFloor(inner, nearTurn, outer, nearTurn, innerTop),
    undefined,
    'the gap also blocks a sidestep where the flights are nearly level',
  );

  const second = traverse(
    [
      [outer, nearTurn],
      [outer, middle],
    ],
    outerTop,
  );
  assertFloor(second, 0.5125, 'second flight midpoint');
  assert.equal(
    moveFloor(outer, middle, inner, middle, second),
    undefined,
    'cannot sidestep across the gap in reverse',
  );
  const upper = traverse(
    [
      [outer, middle],
      [outer, south],
      [inner, south],
    ],
    second,
  );
  assertFloor(upper, 1.8, 'first gallery');

  for (const floor of [lower, upper]) {
    const retained = traverse(
      [
        [inner, south],
        [inner, south - 0.5],
        [inner, south],
      ],
      floor,
    );
    assertFloor(retained, floor, 'walking back to the same XY on this level');
    assertFloor(floorAt(inner, south, floor), floor, 'selecting this level at the shared XY');
  }
});

test('4x expanded city: every building interior, doorstep, cafe, supermarket, meeting room, bench, event, and transit station is reachable on foot', () => {
  const { entrances, interiors, spots, events, benches, speakers = [], fountains = [] } = district;
  const platforms = allTransitPlatforms();
  assert.ok(
    interiors.length >= 500,
    `expected 500+ enterable building interiors, got ${interiors.length}`,
  );
  assert.ok(benches.length >= 160, `expected 160+ benches & café seats, got ${benches.length}`);
  assert.ok(spots.length >= 25, `expected 25+ interactive spots, got ${spots.length}`);
  assert.ok(events.length >= 65, `expected 65+ path events, got ${events.length}`);
  assert.ok(
    speakers.length >= 30,
    `expected 30+ invisible spatial speakers, got ${speakers.length}`,
  );
  assert.ok(fountains.length >= 8, `expected 8+ glowing plaza fountains, got ${fountains.length}`);
  assert.ok(
    platforms.length >= 8,
    `expected 8+ trolley & cable car platforms, got ${platforms.length}`,
  );

  const { grid, bounds } = exploreCity([...spawns[0], 0]);
  // Verify true 4x area expansion (~480m × 490m walkable span!)
  const width = bounds.maxX - bounds.minX;
  const length = bounds.maxN - bounds.minN;
  assert.ok(width >= 470, `expected 2x width (>= 470 m), got ${width.toFixed(1)} m`);
  assert.ok(length >= 485, `expected 2x length (>= 485 m), got ${length.toFixed(1)} m`);

  // Every doorstep reachable on foot
  const missingDoors = entrances.filter(([x, y, z]) => !canReach(grid, x, y, z, 1.6, 0.35, true));
  assert.equal(
    missingDoors.length,
    0,
    `${missingDoors.length} doorsteps unreachable: ${JSON.stringify(missingDoors.slice(0, 5))}`,
  );

  // Every building interior reachable on foot (directly or straight through its reachable doorstep!)
  const missingRooms = interiors.filter(([x, y, z]) => {
    if (canReach(grid, x, y, z, 1.6, 0.35, true)) return false;
    // Check walking straight in from its doorstep
    for (const [ex, ey, ez] of entrances) {
      if (Math.abs(ez - z) < 0.25 && Math.hypot(ex - x, ey - y) < 3.6) {
        const arrived = moveFloor(ex, ey, x, y, ez);
        if (arrived !== undefined && Math.abs(arrived - z) < 0.25) return false;
      }
    }
    return true;
  });
  assert.equal(
    missingRooms.length,
    0,
    `${missingRooms.length} building interiors unreachable: ${JSON.stringify(missingRooms.slice(0, 5))}`,
  );

  // Every interactive spot, path event, transit station, and bench reachable!
  const missingSpots = spots
    .filter((s) => !canReach(grid, s.x, s.north, s.floor, 3.2, 1.0, false))
    .map((s) => s.id);
  assert.deepEqual(missingSpots, [], `unreachable spots: ${missingSpots.join(', ')}`);

  const missingEvents = events
    .filter((e) => !canReach(grid, e.x, e.north, e.floor, 3.8, 1.2, false))
    .map((e) => e.id);
  assert.deepEqual(missingEvents, [], `unreachable path events: ${missingEvents.join(', ')}`);

  const missingPlatforms = platforms
    .filter((p) => !canReach(grid, p.x, p.north, p.floor, 2.2, 0.6, false))
    .map((p) => p.id);
  assert.deepEqual(
    missingPlatforms,
    [],
    `unreachable transit platforms: ${missingPlatforms.join(', ')}`,
  );

  const missingBenches = benches
    .filter((b) => !canReach(grid, b.x, b.north, b.floor, 2.4, 0.6, false))
    .map((b) => b.id);
  assert.deepEqual(missingBenches, [], `unreachable benches: ${missingBenches.join(', ')}`);
});

test('winding alleys have zero mid-road overlaps, zero alley-vs-alley collisions, zero folded quads, and clear trolley clearance', () => {
  const { walks, quads = [], transit = {} } = district;
  const alleys = new Map();
  for (const q of quads) {
    if (q[0].includes('Casa')) continue;
    let list = alleys.get(q[0]);
    if (!list) {
      list = [];
      alleys.set(q[0], list);
    }
    list.push(q);
  }

  const bbox = (pts) => [
    Math.min(...pts.map((p) => p[0])),
    Math.max(...pts.map((p) => p[0])),
    Math.min(...pts.map((p) => p[1])),
    Math.max(...pts.map((p) => p[1])),
  ];
  const ccw = (a, b, c) => (c[1] - a[1]) * (b[0] - a[0]) > (b[1] - a[1]) * (c[0] - a[0]);
  const segCross = (a, b, c, d) => ccw(a, c, d) !== ccw(b, c, d) && ccw(a, b, c) !== ccw(a, b, d);
  const inPoly = (x, y, poly) => {
    let inside = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const [xi, yi] = poly[i];
      const [xj, yj] = poly[j];
      if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi + 1e-12) + xi)
        inside = !inside;
    }
    return inside;
  };
  const polysOverlap = (p1, p2) => {
    const b1 = bbox(p1);
    const b2 = bbox(p2);
    if (b1[1] < b2[0] || b2[1] < b1[0] || b1[3] < b2[2] || b2[3] < b1[2]) return false;
    for (const p of p1) if (inPoly(p[0], p[1], p2)) return true;
    for (const p of p2) if (inPoly(p[0], p[1], p1)) return true;
    for (let i = 0; i < p1.length; i++) {
      for (let j = 0; j < p2.length; j++) {
        if (segCross(p1[i], p1[(i + 1) % p1.length], p2[j], p2[(j + 1) % p2.length])) return true;
      }
    }
    return false;
  };
  const cross2 = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);

  const alleyWalkOverlaps = [];
  const foldedQuads = [];
  for (const [name, qs] of alleys) {
    const body = qs.slice(2);
    for (let i = 0; i < body.length; i++) {
      const q = body[i];
      const pts = [
        [q[1], q[2]],
        [q[3], q[4]],
        [q[5], q[6]],
        [q[7], q[8]],
      ];
      const cs = [0, 1, 2, 3].map((k) => cross2(pts[k], pts[(k + 1) % 4], pts[(k + 2) % 4]));
      const el = Math.hypot(pts[3][0] - pts[0][0], pts[3][1] - pts[0][1]);
      const er = Math.hypot(pts[2][0] - pts[1][0], pts[2][1] - pts[1][1]);
      if (!(cs.every((c) => c > 0.1) || cs.every((c) => c < -0.1)) || Math.min(el, er) < 0.75) {
        foldedQuads.push(`${name}#${i}`);
      }
      if (i === 0 || i === body.length - 1) continue;
      const qz0 = Math.min(q[9], q[10]);
      const qz1 = Math.max(q[9], q[10]);
      for (const w of walks) {
        const wz0 = Math.min(w[5], w[6] ?? w[5]);
        const wz1 = Math.max(w[5], w[6] ?? w[5]);
        if (qz1 + 3.2 < wz0 || wz1 + 3.2 < qz0) continue;
        const wpoly = [
          [w[1], w[3]],
          [w[2], w[3]],
          [w[2], w[4]],
          [w[1], w[4]],
        ];
        if (polysOverlap(pts, wpoly)) alleyWalkOverlaps.push(`${name}#${i} vs ${w[0]}`);
      }
    }
  }
  assert.deepEqual(foldedQuads, [], `folded or pinched alley quads: ${foldedQuads.join(', ')}`);
  assert.deepEqual(
    alleyWalkOverlaps,
    [],
    `mid-alley overlaps with walks: ${alleyWalkOverlaps.slice(0, 5).join(', ')}`,
  );

  const alleyAlleyOverlaps = [];
  const names = [...alleys.keys()];
  for (let i = 0; i < names.length; i++) {
    for (let j = i + 1; j < names.length; j++) {
      const a1 = alleys.get(names[i]).slice(2);
      const a2 = alleys.get(names[j]).slice(2);
      outer: for (const q1 of a1) {
        const p1 = [
          [q1[1], q1[2]],
          [q1[3], q1[4]],
          [q1[5], q1[6]],
          [q1[7], q1[8]],
        ];
        const z10 = Math.min(q1[9], q1[10]);
        const z11 = Math.max(q1[9], q1[10]);
        for (const q2 of a2) {
          const z20 = Math.min(q2[9], q2[10]);
          const z21 = Math.max(q2[9], q2[10]);
          if (z11 + 3.2 < z20 || z21 + 3.2 < z10) continue;
          const p2 = [
            [q2[1], q2[2]],
            [q2[3], q2[4]],
            [q2[5], q2[6]],
            [q2[7], q2[8]],
          ];
          if (polysOverlap(p1, p2)) {
            alleyAlleyOverlaps.push(`${names[i]} x ${names[j]}`);
            break outer;
          }
        }
      }
    }
  }
  assert.deepEqual(
    alleyAlleyOverlaps,
    [],
    `alley-vs-alley overlaps: ${alleyAlleyOverlaps.join(', ')}`,
  );

  // Verify Trolley track stays vertically clear of every walkable surface outside station track bays
  const trolleyPoints = transit.trolley?.points ?? [];
  const stationBoxes = (transit.trolley?.stations ?? []).map((st) => {
    const [sx, sy, sz] = st.track;
    let bestIdx = 0;
    let bestDistSq = Infinity;
    for (let i = 0; i < trolleyPoints.length; i++) {
      const [px, py] = trolleyPoints[i];
      const dSq = (px - sx) ** 2 + (py - sy) ** 2;
      if (dSq < bestDistSq) {
        bestDistSq = dSq;
        bestIdx = i;
      }
    }
    const prevPt = trolleyPoints[(bestIdx - 1 + trolleyPoints.length) % trolleyPoints.length];
    const nextPt = trolleyPoints[(bestIdx + 1) % trolleyPoints.length];
    const alongX = Math.abs(nextPt[0] - prevPt[0]) >= Math.abs(nextPt[1] - prevPt[1]);
    const halfX = alongX ? 28 : 8;
    const halfY = alongX ? 8 : 28;
    return {
      id: st.id,
      minX: sx - halfX,
      maxX: sx + halfX,
      minY: sy - halfY,
      maxY: sy + halfY,
      z: sz,
    };
  });
  assert.ok(
    stationBoxes.some((box) => box.id === 'east'),
    'expected station clearance boxes to include east (Estación Mirador Este)',
  );
  const trolleyHits = [];
  for (const [tx, ty, tz] of trolleyPoints) {
    const inStation = stationBoxes.some(
      (box) =>
        tx >= box.minX &&
        tx <= box.maxX &&
        ty >= box.minY &&
        ty <= box.maxY &&
        Math.abs(tz - box.z) < 0.6,
    );
    if (inStation) continue;
    for (const w of walks) {
      const wz0 = Math.min(w[5], w[6] ?? w[5]);
      const wz1 = Math.max(w[5], w[6] ?? w[5]);
      if (
        tx >= w[1] - 1.8 &&
        tx <= w[2] + 1.8 &&
        ty >= w[3] - 1.8 &&
        ty <= w[4] + 1.8 &&
        tz - 1.0 <= wz1 + 2.4 &&
        tz + 3.6 >= wz0
      ) {
        trolleyHits.push(`(${tx},${ty},${tz}) vs ${w[0]}`);
      }
    }
  }
  assert.deepEqual(trolleyHits, [], `trolley collisions: ${trolleyHits.slice(0, 5).join(', ')}`);
});

test('navigation-core preserves parity on surface seams, sloped ramps, curved quads, empty districts, and out-of-bounds coordinates', () => {
  // 1. Empty districts and setDistrict() reset behavior
  const nav = createNavigation({});
  assert.equal(nav.isIndexed(), false);
  assert.equal(nav.regionAt(0, 0), undefined);
  assert.equal(nav.isIndexed(), true);
  assert.equal(nav.floorAt(0, 0), undefined);
  assert.equal(nav.canStand(0, 0), false);
  assert.equal(nav.canStand(0, 0, 0), false);
  assert.equal(nav.moveFloor(0, 0, 1, 0, 0), undefined);

  nav.setDistrict({ walks: [], quads: [], boxes: [], obbs: [], circles: [] });
  assert.equal(nav.isIndexed(), false);
  assert.equal(nav.regionAt(10, -10, 2), undefined);
  assert.equal(nav.canStand(10, -10, 2), false);
  assert.equal(nav.moveFloor(10, -10, 11, -10, 2), undefined);

  // 2. Synthetic district: flat seams, sloped ramp, curved quad, box/OBB/circle obstacles, and equal-height tie-breaking
  nav.setDistrict({
    walks: [
      ['West Deck', 0, 4, 0, 4, 0],
      ['East Ramp', 4, 8, 0, 4, 0, 1.2, 'x'],
      ['Upper Deck', 8, 12, 0, 4, 1.2],
      ['Upper Seam Extension', 12, 16, 0, 4, 1.2],
      ['Tie Base', 0, 4, 10, 14, 1.0],
      ['Tie Top', 0, 4, 10, 14, 1.0],
      ['Obstacle Plaza', 20, 28, 0, 8, 1.2],
    ],
    quads: [
      // Angled ribbon quad seamlessly extending north from Upper Seam Extension (12..16, 4) to (13..17, 8) rising 1.2 -> 1.6
      ['Curved Alley', 12, 4, 16, 4, 17, 8, 13, 8, 1.2, 1.6],
    ],
    boxes: [
      // Solid pillar in the middle of Upper Seam Extension; must still block despite flat-walk inset fast-path
      [13.8, 14.2, 1.8, 2.2, 1.2, 3.5],
    ],
    obbs: [
      // 45-degree rotated obstacle straddling the x=24 cell boundary on Obstacle Plaza
      [23.9, 2, 0.5, 0.25, Math.SQRT1_2, Math.SQRT1_2, 1.2, 3.5],
      // Boundary-extending OBB beyond all walks to verify Pass 1/Pass 2 grid-extent parity
      [33, 2, 0.6, 0.3, Math.SQRT1_2, Math.SQRT1_2, 1.0, 3.5],
    ],
    circles: [
      // Cylindrical obstacle straddling the north=4 cell boundary on Obstacle Plaza
      [22, 3.9, 0.4, 1.2, 3.5],
      // Boundary-extending circle outside all walks to verify Pass 1/Pass 2 grid-extent parity
      [-5, 2, 0.5, 1.0, 3.5],
    ],
  });
  assert.equal(nav.isIndexed(), false);

  // Flat-walk interior, outer edge drop, and seam into sloped ramp
  assert.equal(nav.regionAt(2, 2, 0)?.[0], 'West Deck');
  assertFloor(nav.floorAt(2, 2, 0), 0, 'flat walk interior');
  assert.equal(nav.canStand(2, 2, 0), true);
  assert.equal(nav.canStand(0.2, 2, 0), false, 'outer edge within PLAYER_RADIUS lacks footing');
  assert.equal(nav.moveFloor(2, 2, 0.2, 2, 0), undefined);

  // Walk across flat-to-ramp seam, up the sloped ramp, across ramp-to-flat seam, and across flat-to-flat seam
  assert.equal(
    nav.canStand(3.9, 2, 0),
    true,
    'seam between West Deck and East Ramp has cross-surface footing',
  );
  assertFloor(nav.floorAt(6, 2, 0.6), 0.6, 'sloped ramp midpoint');
  assert.equal(nav.canStand(6, 2, 0.6), true);
  assertFloor(nav.moveFloor(2, 2, 10, 2, 0), 1.2, 'climbing flat -> ramp -> upper deck');
  assertFloor(nav.moveFloor(10, 2, 2, 2, 1.2), 0, 'descending upper deck -> ramp -> flat');
  assert.equal(nav.canStand(12, 2, 1.2), true, 'flat-to-flat seam at x=12');
  assertFloor(nav.moveFloor(11.5, 2, 12.5, 2, 1.2), 1.2, 'crossing flat-to-flat seam');

  // Obstacle inside flat walk must still block even when far from walk boundaries
  assert.equal(nav.canStand(14, 2, 1.2), false, 'box obstacle inside flat walk blocks standing');
  assert.equal(
    nav.moveFloor(12.8, 2, 15.2, 2, 1.2),
    undefined,
    'box obstacle inside flat walk blocks sweep',
  );

  // Rotated OBB obstacle blocking across cell boundary x=24 and clearing just outside
  assert.equal(nav.canStand(23.9, 2, 1.2), false, 'obb center blocks standing');
  assert.equal(
    nav.canStand(24.4, 2.4, 1.2),
    false,
    'obb margin across cell boundary x=24 blocks standing',
  );
  assert.equal(
    nav.moveFloor(22.5, 2, 25.5, 2, 1.2),
    undefined,
    'obb obstacle blocks horizontal sweep',
  );
  assert.equal(nav.canStand(25.0, 2, 1.2), true, 'standing outside rotated obb margin is allowed');

  // Circle obstacle blocking across cell boundary north=4 and clearing just outside
  assert.equal(nav.canStand(22, 3.9, 1.2), false, 'circle center blocks standing');
  assert.equal(
    nav.canStand(22, 4.5, 1.2),
    false,
    'circle margin across cell boundary north=4 blocks standing',
  );
  assert.equal(
    nav.moveFloor(22, 2.8, 22, 5.2, 1.2),
    undefined,
    'circle obstacle blocks sweep across cell boundary',
  );
  assert.equal(nav.canStand(22, 4.8, 1.2), true, 'standing outside circle reach is allowed');

  // Boundary-extending OBB and circle beyond all walks are indexed cleanly without out-of-range writes
  assert.ok(
    nav.clipCameraSegment(31, 2, 2, 35, 2, 2) < 1,
    'boundary-extending obb outside walks is indexed in spatial grid',
  );
  assert.ok(
    nav.clipCameraSegment(-3, 2, 2, -7, 2, 2) < 1,
    'boundary-extending circle outside walks is indexed in spatial grid',
  );

  // Walk-to-quad seam and sloped curved quad traversal
  assert.equal(nav.canStand(14, 4, 1.2), true, 'seam between flat walk and curved quad');
  assert.equal(nav.regionAt(14.5, 6, 1.4)?.[0], 'Curved Alley');
  assertFloor(nav.floorAt(14.5, 6, 1.4), 1.4, 'curved quad midpoint');
  assert.equal(nav.canStand(14.5, 6, 1.4), true);
  assertFloor(
    nav.moveFloor(14, 3.2, 14.8, 7.2, 1.2),
    nav.floorAt(14.8, 7.2, 1.5),
    'crossing from flat walk onto curved quad',
  );

  // Equal-height tie-breaking selects the higher surface id
  assert.equal(nav.regionAt(2, 12, 1.0)?.[0], 'Tie Top');

  // Out-of-bounds coordinates and NaN return undefined / false safely
  for (const [x, n, f] of [
    [-1e6, -1e6, 0],
    [1e6, 1e6, 0],
    [2, 2, -500],
    [2, 2, 500],
  ]) {
    assert.equal(nav.canStand(x, n, f), false);
    assert.equal(nav.moveFloor(x, n, x + 1, n + 1, f), undefined);
  }
  assert.equal(nav.regionAt(-1e6, 1e6, 0), undefined);
  assert.equal(nav.floorAt(1e6, -1e6, 0), undefined);
  assert.equal(nav.regionAt(NaN, 0, 0), undefined);
  assert.equal(nav.floorAt(0, NaN, 0), undefined);
  assert.equal(nav.canStand(NaN, 2, 0), false);
  assert.equal(nav.canStand(2, NaN, 0), false);

  // Real district out-of-bounds and curved alley quad parity
  assert.equal(regionAt(-1e5, -1e5, 0), undefined);
  assert.equal(floorAt(1e5, 1e5, 0), undefined);
  assert.equal(canStand(1e5, 1e5, 0), false);
  const sampleQuad = district.quads[0];
  const qx = (sampleQuad[1] + sampleQuad[3] + sampleQuad[5] + sampleQuad[7]) * 0.25;
  const qn = (sampleQuad[2] + sampleQuad[4] + sampleQuad[6] + sampleQuad[8]) * 0.25;
  const qf = floorAt(qx, qn, sampleQuad[9]);
  assert.notEqual(qf, undefined);
  assert.equal(canStand(qx, qn, qf), true);
  assertFloor(
    moveFloor(qx, qn, qx, qn, qf),
    qf,
    'stationary moveFloor on curved quad matches canStand',
  );
});

test('findStandableOffset resolves a valid standable pose for all landmark spots', () => {
  assert.ok(spots.length >= 27, `expected at least 27 baseline spots, got ${spots.length}`);
  const offsetRequired = [];
  for (const spot of spots) {
    if (!canStand(spot.x, spot.north, spot.floor)) {
      offsetRequired.push(spot.id);
    }
    const pose = findStandableOffset(spot.x, spot.north, spot.floor);
    assert.ok(pose, `expected standable offset for spot ${spot.id}`);
    assert.equal(
      canStand(pose.x, pose.north, pose.floor),
      true,
      `resolved pose for ${spot.id} must satisfy canStand`,
    );
    assert.ok(
      Math.hypot(pose.x - spot.x, pose.north - spot.north) <= 3.01,
      `resolved pose for ${spot.id} should stay within 3m of the spot`,
    );
  }
  assert.ok(
    offsetRequired.length >= 1 && offsetRequired.length <= spots.length,
    `expected offset-required spot count in [1, ${spots.length}], got ${offsetRequired.length}`,
  );

  // Friend-style offset prefers non-zero radii within 3m
  const plaza = findStandableOffset(0, 74, 0.9, { radii: [1.5, 2.2, 3.0] });
  assert.ok(plaza);
  assert.equal(canStand(plaza.x, plaza.north, plaza.floor), true);
  const dist = Math.hypot(plaza.x - 0, plaza.north - 74);
  assert.ok(dist >= 1.49 && dist <= 3.01, `expected offset between 1.5m and 3m, got ${dist}`);

  // Out-of-bounds and non-finite inputs return null safely
  assert.equal(findStandableOffset(-1e6, -1e6, 0), null);
  assert.equal(findStandableOffset(NaN, 0, 0), null);
});

test('Plaza de la Música concert stage is walkable via both side stairways and exposes fiesta-concert on stage', () => {
  const fiesta = spots.find((s) => s.id === 'fiesta-concert');
  assert.ok(fiesta, 'expected fiesta-concert spot');
  assert.equal(fiesta.x, 118);
  assert.equal(fiesta.north, 400.5);
  assert.equal(fiesta.floor, 12.8);
  assert.equal(canStand(118, 400.5, 12.8), true, 'stage center at z=12.8 must be standable');

  // Plaza deck cannot clip directly into the solid stage base at z=11.7.
  assert.equal(canStand(118, 398.0, 11.7), false, 'solid stage base must block plaza-level entry');

  // Climb from the Plaza de la Música deck (z=11.7) up the west side stairs onto the stage (z=12.8).
  let westFloor = 11.7;
  const westPath = [
    [106.5, 397.8],
    [107.6, 397.8],
    [108.6, 397.8],
    [109.6, 397.8],
    [110.6, 397.8],
    [114.0, 399.0],
    [118.0, 400.5],
  ];
  for (let i = 1; i < westPath.length; i++) {
    const [x0, n0] = westPath[i - 1];
    const [x1, n1] = westPath[i];
    const next = moveFloor(x0, n0, x1, n1, westFloor);
    assert.notEqual(next, undefined, `west stage climb failed at segment ${i}`);
    westFloor = next;
  }
  assertFloor(westFloor, 12.8, 'west side stairs must reach stage top at z=12.8');

  // Climb from the Plaza de la Música deck (z=11.7) up the east side stairs onto the stage (z=12.8).
  let eastFloor = 11.7;
  const eastPath = [
    [129.5, 397.8],
    [128.4, 397.8],
    [127.4, 397.8],
    [126.4, 397.8],
    [125.4, 397.8],
    [122.0, 399.0],
    [118.0, 400.5],
  ];
  for (let i = 1; i < eastPath.length; i++) {
    const [x0, n0] = eastPath[i - 1];
    const [x1, n1] = eastPath[i];
    const next = moveFloor(x0, n0, x1, n1, eastFloor);
    assert.notEqual(next, undefined, `east stage climb failed at segment ${i}`);
    eastFloor = next;
  }
  assertFloor(eastFloor, 12.8, 'east side stairs must reach stage top at z=12.8');
});

test('Arrival Checkpoint, Belfry Court, and Palacio de los Recuerdos expose standable, reachable spots and events', () => {
  const arrivalSpot = spots.find((s) => s.id === 'arrival-checkpoint');
  const palacioSpot = spots.find((s) => s.id === 'palacio-recuerdos');
  const arrivalEvent = district.events.find((e) => e.id === 'evt-arrival-checkpoint');
  const belfryCourtEvent = district.events.find((e) => e.id === 'evt-belfry-court');

  assert.ok(arrivalSpot, 'expected arrival-checkpoint spot');
  assert.ok(palacioSpot, 'expected palacio-recuerdos spot');
  assert.ok(arrivalEvent, 'expected evt-arrival-checkpoint event');
  assert.ok(belfryCourtEvent, 'expected evt-belfry-court event');

  assert.equal(canStand(arrivalSpot.x, arrivalSpot.north, arrivalSpot.floor), true);
  assert.equal(canStand(palacioSpot.x, palacioSpot.north, palacioSpot.floor), true);
  assert.equal(canStand(arrivalEvent.x, arrivalEvent.north, arrivalEvent.floor), true);
  assert.equal(canStand(belfryCourtEvent.x, belfryCourtEvent.north, belfryCourtEvent.floor), true);

  assert.equal(
    regionAt(arrivalSpot.x, arrivalSpot.north, arrivalSpot.floor)?.[0],
    'Arrival Checkpoint',
  );
  assert.equal(
    regionAt(arrivalEvent.x, arrivalEvent.north, arrivalEvent.floor)?.[0],
    'Arrival Checkpoint',
  );
  assert.equal(
    regionAt(belfryCourtEvent.x, belfryCourtEvent.north, belfryCourtEvent.floor)?.[0],
    'Belfry Court',
  );
  assert.equal(
    regionAt(palacioSpot.x, palacioSpot.north, palacioSpot.floor)?.[0],
    'Palacio de los Recuerdos',
  );

  // Walk from outside doorway into West Arrival Checkpoint spot and East Arrival Checkpoint event.
  assertFloor(moveFloor(-6.0, 39.6, arrivalSpot.x, arrivalSpot.north, 0), 0);
  assertFloor(moveFloor(6.0, 39.6, arrivalEvent.x, arrivalEvent.north, 0), 0);

  // Walk across Belfry Court event and through Palacio de los Recuerdos doorway to the altar spot.
  assertFloor(moveFloor(0.0, 99.0, belfryCourtEvent.x, belfryCourtEvent.north, 2.7), 2.7);
  assertFloor(
    moveFloor(belfryCourtEvent.x, belfryCourtEvent.north, palacioSpot.x, palacioSpot.north, 2.7),
    2.7,
  );
});

test('obstacle collision respects exact-radius edges and vertical clearance for boxes, OBBs, and circles', () => {
  const nav = createNavigation({
    walks: [['Arena', -20, 20, -20, 20, 0]],
    quads: [],
    boxes: [
      // Full-height box: x in [0, 2], north in [-1, 1], y in [0, 2]
      [0, 2, -1, 1, 0, 2],
      // Low step-over box at exact STEP_HEIGHT (0.18) vs slightly above (0.19)
      [4, 6, -1, 1, 0, 0.18],
      [4, 6, 3, 5, 0, 0.19],
      // Overhead lintel at exact PLAYER_HEIGHT (1.76) vs slightly below (1.75)
      [8, 10, -1, 1, 1.76, 3.0],
      [8, 10, 3, 5, 1.75, 3.0],
    ],
    obbs: [
      // Axis-aligned OBB centered at (0, 6), half extents (0.125, 0.5), y in [0, 2]
      [0, 6, 0.125, 0.5, 1, 0, 0, 2],
      // 45-degree rotated OBB centered at (5, 8), half extents (0.5, 0.5), y in [0, 2]
      [5, 8, 0.5, 0.5, Math.SQRT1_2, Math.SQRT1_2, 0, 2],
      // Low OBB at exact STEP_HEIGHT (0.18) vs above (0.19)
      [-6, -2, 0.5, 0.5, 1, 0, 0, 0.18],
      [-6, 2, 0.5, 0.5, 1, 0, 0, 0.19],
      // Overhead OBB at exact PLAYER_HEIGHT (1.76) vs below (1.75)
      [-10, -2, 0.5, 0.5, 1, 0, 1.76, 3.0],
      [-10, 2, 0.5, 0.5, 1, 0, 1.75, 3.0],
    ],
    circles: [
      // Full-height circle centered at (0, 12), radius 0.125, y in [0, 2]
      [0, 12, 0.125, 0, 2],
      // Low circle at exact STEP_HEIGHT (0.18) vs above (0.19)
      [-6, 10, 0.5, 0, 0.18],
      [-6, 14, 0.5, 0, 0.19],
      // Overhead circle at exact PLAYER_HEIGHT (1.76) vs below (1.75)
      [-10, 10, 0.5, 1.76, 3.0],
      [-10, 14, 0.5, 1.75, 3.0],
    ],
  });

  // Box exact-radius horizontal edge (PLAYER_RADIUS = 0.33)
  assert.equal(
    nav.canStand(-0.33, 0, 0),
    true,
    'touching box at exact PLAYER_RADIUS is non-blocking',
  );
  assert.equal(nav.canStand(-0.329, 0, 0), false, 'inside box PLAYER_RADIUS blocks standing');

  // Box vertical clearance boundaries (feet = 0.18, head = 1.76)
  assert.equal(nav.canStand(5, 0, 0), true, 'box top equal to feet (0.18) is non-blocking');
  assert.equal(nav.canStand(5, 4, 0), false, 'box top above feet (0.19) blocks standing');
  assert.equal(nav.canStand(9, 0, 0), true, 'box bottom equal to head (1.76) is non-blocking');
  assert.equal(nav.canStand(9, 4, 0), false, 'box bottom below head (1.75) blocks standing');

  // OBB exact-radius (0.125 + 0.33 === 0.455) and rotated edges
  assert.equal(
    nav.canStand(0.455, 6, 0),
    true,
    'touching OBB at exact PLAYER_RADIUS is non-blocking',
  );
  assert.equal(nav.canStand(0.454, 6, 0), false, 'inside OBB PLAYER_RADIUS blocks standing');
  const diagClear = (0.5 + 0.33 + 1e-6) * Math.SQRT1_2;
  const diagHit = (0.5 + 0.33 - 1e-3) * Math.SQRT1_2;
  assert.equal(
    nav.canStand(5 + diagClear, 8 + diagClear, 0),
    true,
    'just outside rotated OBB local axis is non-blocking',
  );
  assert.equal(
    nav.canStand(5 + diagHit, 8 + diagHit, 0),
    false,
    'just inside rotated OBB local axis blocks standing',
  );

  // OBB vertical clearance boundaries
  assert.equal(nav.canStand(-6, -2, 0), true, 'OBB top equal to feet (0.18) is non-blocking');
  assert.equal(nav.canStand(-6, 2, 0), false, 'OBB top above feet (0.19) blocks standing');
  assert.equal(nav.canStand(-10, -2, 0), true, 'OBB bottom equal to head (1.76) is non-blocking');
  assert.equal(nav.canStand(-10, 2, 0), false, 'OBB bottom below head (1.75) blocks standing');

  // Circle exact-radius horizontal edge (0.125 + 0.33 === 0.455)
  assert.equal(
    nav.canStand(0.455, 12, 0),
    true,
    'touching circle at exact radius + PLAYER_RADIUS is non-blocking',
  );
  assert.equal(nav.canStand(0.454, 12, 0), false, 'inside circle reach blocks standing');

  // Circle vertical clearance boundaries
  assert.equal(nav.canStand(-6, 10, 0), true, 'circle top equal to feet (0.18) is non-blocking');
  assert.equal(nav.canStand(-6, 14, 0), false, 'circle top above feet (0.19) blocks standing');
  assert.equal(
    nav.canStand(-10, 10, 0),
    true,
    'circle bottom equal to head (1.76) is non-blocking',
  );
  assert.equal(nav.canStand(-10, 14, 0), false, 'circle bottom below head (1.75) blocks standing');

  // Camera clipping exact-radius and vertical clearance boundaries (radius = 0.25)
  assert.equal(
    nav.clipCameraSegment(-0.25, -2, 1.0, -0.25, 2, 1.0, 0.25),
    1,
    'camera grazing box face at exact radius is non-blocking',
  );
  assert.ok(
    nav.clipCameraSegment(-0.24, -2, 1.0, -0.24, 2, 1.0, 0.25) < 1,
    'camera inside box radius is clipped',
  );
  assert.equal(
    nav.clipCameraSegment(1, -2, 2.25, 1, 2, 2.25, 0.25),
    1,
    'camera at yLow === box top (2.0) clears box vertically',
  );
  assert.ok(
    nav.clipCameraSegment(1, -2, 2.24, 1, 2, 2.24, 0.25) < 1,
    'camera at yLow < box top is clipped',
  );
  assert.equal(
    nav.clipCameraSegment(0.375, 4, 1.0, 0.375, 8, 1.0, 0.25),
    1,
    'camera grazing OBB face at exact radius is non-blocking',
  );
  assert.ok(
    nav.clipCameraSegment(0.365, 4, 1.0, 0.365, 8, 1.0, 0.25) < 1,
    'camera inside OBB radius is clipped',
  );
  assert.equal(
    nav.clipCameraSegment(0, 4, 2.25, 0, 8, 2.25, 0.25),
    1,
    'camera at yLow === OBB top clears OBB vertically',
  );
  assert.ok(
    nav.clipCameraSegment(0, 4, 2.24, 0, 8, 2.24, 0.25) < 1,
    'camera at yLow < OBB top is clipped',
  );
  assert.equal(
    nav.clipCameraSegment(0.375, 10, 1.0, 0.375, 14, 1.0, 0.25),
    1,
    'camera grazing circle at exact radius is non-blocking',
  );
  assert.ok(
    nav.clipCameraSegment(0.365, 10, 1.0, 0.365, 14, 1.0, 0.25) < 1,
    'camera inside circle radius is clipped',
  );
  assert.equal(
    nav.clipCameraSegment(0, 10, 2.25, 0, 14, 2.25, 0.25),
    1,
    'camera at yLow === circle top clears circle vertically',
  );
  assert.ok(
    nav.clipCameraSegment(0, 10, 2.24, 0, 14, 2.24, 0.25) < 1,
    'camera at yLow < circle top is clipped',
  );
});

test('findStandableOffset supports baseAngle offset and prefer predicate with fallback', () => {
  const nav = createNavigation({
    walks: [['Open Plaza', -10, 10, -10, 10, 0]],
    quads: [],
    boxes: [],
    circles: [],
    obbs: [],
  });

  // baseAngle offsets non-zero ring samples; non-finite values default to 0
  const northPose = nav.findStandableOffset(0, 0, 0, { radii: [2], angles: 4, baseAngle: 0 });
  assert.ok(northPose);
  assert.ok(Math.abs(northPose.x - 0) < 1e-6);
  assert.ok(Math.abs(northPose.north - 2) < 1e-6);

  const eastPose = nav.findStandableOffset(0, 0, 0, {
    radii: [2],
    angles: 4,
    baseAngle: Math.PI / 2,
  });
  assert.ok(eastPose);
  assert.ok(Math.abs(eastPose.x - 2) < 1e-6);
  assert.ok(Math.abs(eastPose.north - 0) < 1e-6);

  for (const invalidAngle of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
    const defaulted = nav.findStandableOffset(0, 0, 0, {
      radii: [2],
      angles: 4,
      baseAngle: invalidAngle,
    });
    assert.deepEqual(defaulted, northPose);
  }

  // prefer selects the first standable candidate matching the predicate
  const preferred = nav.findStandableOffset(0, 0, 0, {
    radii: [0, 2],
    angles: 8,
    prefer: (candidate) => candidate.x > 1.5,
  });
  assert.ok(preferred);
  assert.ok(Math.abs(preferred.x - 2) < 1e-6);
  assert.ok(Math.abs(preferred.north - 0) < 1e-6);
  assert.equal(preferred.floor, 0);

  // prefer falls back to the first standable candidate when no candidate matches
  const fallbackCenter = nav.findStandableOffset(0, 0, 0, {
    radii: [0, 2],
    angles: 8,
    prefer: () => false,
  });
  assert.deepEqual(fallbackCenter, { x: 0, north: 0, floor: 0 });

  const fallbackRing = nav.findStandableOffset(0, 0, 0, {
    radii: [2, 3],
    angles: 4,
    baseAngle: Math.PI / 2,
    prefer: () => false,
  });
  assert.deepEqual(fallbackRing, eastPose);
});

test('shared/navigation-client.js exports all navigation functions matching shared/navigation.js', () => {
  const parseNavigationExports = (relativePath) => {
    const source = readFileSync(new URL(relativePath, import.meta.url), 'utf8');
    const match = source.match(/export\s+const\s*\{([^}]+)\}\s*=\s*navigation\s*;/);
    assert.ok(match, `expected destructured navigation exports in ${relativePath}`);
    return match[1]
      .split(',')
      .map((name) => name.trim())
      .filter(Boolean)
      .sort();
  };

  const serverExports = parseNavigationExports('../shared/navigation.js');
  const clientExports = parseNavigationExports('../shared/navigation-client.js');
  assert.deepEqual(clientExports, serverExports);
  assert.ok(clientExports.includes('findStandableOffset'));

  const exportedFunctions = {
    allTransitPlatforms,
    canStand,
    clipCameraSegment,
    findStandableOffset,
    floorAt,
    getFloorBounds,
    isIndexed,
    moveFloor,
    regionAt,
    resolveSlidingStep,
    surfaceNormalAt,
  };
  assert.deepEqual(Object.keys(exportedFunctions).sort(), serverExports);
  for (const [name, fn] of Object.entries(exportedFunctions)) {
    assert.equal(typeof fn, 'function', `expected shared/navigation.js to export function ${name}`);
  }
});

test('getFloorBounds returns unindexed state lazily and live walkable bounds after indexing', () => {
  const towerNav = createNavigation({
    walks: [
      ['courtyard', -6, 6, -6, 6, -2],
      ['spire-deck', -4, 4, -4, 4, 58],
    ],
    boxes: [],
    obbs: [],
    circles: [],
  });

  // Must not trigger spatial indexing before the first spatial query.
  assert.equal(towerNav.isIndexed(), false);
  const unindexed = towerNav.getFloorBounds();
  assert.equal(towerNav.isIndexed(), false, 'getFloorBounds must not trigger ensureSpatialIndex');
  assert.ok(unindexed.maxH < unindexed.minH, 'unindexed bounds must report maxH < minH');

  // First spatial query builds the index; getFloorBounds reflects live minH/maxH and meter spans.
  assert.equal(towerNav.floorAt(0, 0, 58), 58);
  assert.equal(towerNav.isIndexed(), true);
  const indexedBounds = towerNav.getFloorBounds();
  assert.equal(indexedBounds.minH, -1);
  assert.equal(indexedBounds.maxH, 29);
  assert.equal(indexedBounds.minFloor, -2);
  assert.equal(indexedBounds.maxFloor, 60);

  // Empty district keeps maxH < minH even after indexing.
  const emptyNav = createNavigation({ walks: [], quads: [], boxes: [], obbs: [], circles: [] });
  assert.equal(emptyNav.floorAt(0, 0, 0), undefined);
  assert.equal(emptyNav.isIndexed(), true);
  const emptyBounds = emptyNav.getFloorBounds();
  assert.ok(emptyBounds.maxH < emptyBounds.minH);
});

function createReferenceNavigation(data) {
  const PR = 0.33;
  const PR_SQ = PR * PR;
  const PH = 1.76;
  const SH = 0.18;
  const SP = 0.16;
  const SR = 0.14;
  const SUP = 0.28;
  const EPS = 1e-6;
  const diag = PR * Math.SQRT1_2;
  const OX = [-PR, PR, 0, 0, -diag, -diag, diag, diag];
  const ON = [0, 0, -PR, PR, -diag, diag, -diag, diag];
  const walks = data.walks ?? [];
  const quads = data.quads ?? [];
  const derived = deriveRuntimeColliders(data);
  const boxes = derived.boxes;
  const obbs = derived.obbs;
  const circles = derived.circles;
  const all = [...walks, ...quads];

  const ptInQuad = (r, x, n) => {
    const [, ax, ay, bx, by, cx, cy, dx, dy] = r;
    const c1 = (bx - ax) * (n - ay) - (by - ay) * (x - ax);
    const c2 = (cx - bx) * (n - by) - (cy - by) * (x - bx);
    const c3 = (dx - cx) * (n - cy) - (dy - cy) * (x - cx);
    const c4 = (ax - dx) * (n - dy) - (ay - dy) * (x - dx);
    const e = 1e-5;
    return (
      (c1 >= -e && c2 >= -e && c3 >= -e && c4 >= -e) || (c1 <= e && c2 <= e && c3 <= e && c4 <= e)
    );
  };
  const contains = (r, x, n) =>
    r.length >= 10 ? ptInQuad(r, x, n) : x >= r[1] && x <= r[2] && n >= r[3] && n <= r[4];
  const height = (r, x, n) => {
    if (r.length >= 10) {
      const [, ax, ay, bx, by, cx, cy, dx, dy, h0, h1 = h0] = r;
      if (h0 === h1) return h0;
      const sx = (ax + bx) * 0.5;
      const sy = (ay + by) * 0.5;
      const vx = (cx + dx) * 0.5 - sx;
      const vy = (cy + dy) * 0.5 - sy;
      const lenSq = vx * vx + vy * vy;
      const t =
        lenSq > 1e-9 ? Math.max(0, Math.min(1, ((x - sx) * vx + (n - sy) * vy) / lenSq)) : 0;
      return h0 + t * (h1 - h0);
    }
    const [, x0, x1, n0, n1, h0, h1, axis] = r;
    if (!axis) return h0;
    const t = axis === 'x' ? (x - x0) / (x1 - x0) : (n - n0) / (n1 - n0);
    return h0 + t * (h1 - h0);
  };
  const blocked = (x, n, yLow, yHigh, radius = PR, rSq = PR_SQ) => {
    for (const b of boxes) {
      if (b[5] <= yLow || b[4] >= yHigh) continue;
      const dx = x < b[0] ? b[0] - x : x > b[1] ? x - b[1] : 0;
      const dn = n < b[2] ? b[2] - n : n > b[3] ? n - b[3] : 0;
      if (dx * dx + dn * dn < rSq) return true;
    }
    for (const o of obbs) {
      if (o[7] <= yLow || o[6] >= yHigh) continue;
      const rx = x - o[0];
      const rn = n - o[1];
      const lx = rx * o[4] + rn * o[5];
      const ln = -rx * o[5] + rn * o[4];
      const cx = Math.max(Math.abs(lx) - o[2], 0);
      const cn = Math.max(Math.abs(ln) - o[3], 0);
      if (cx * cx + cn * cn < rSq) return true;
    }
    for (const c of circles) {
      if (c[4] <= yLow || c[3] >= yHigh) continue;
      const dx = x - c[0];
      const dn = n - c[1];
      const r = c[2] + radius;
      if (dx * dx + dn * dn < r * r) return true;
    }
    return false;
  };
  const nearest = (x, n, nearFloor, maxDelta = Infinity) => {
    let best = -1;
    let limit = maxDelta;
    for (let i = all.length - 1; i >= 0; i--) {
      const r = all[i];
      if (!contains(r, x, n)) continue;
      const d = Math.abs(height(r, x, n) - nearFloor);
      if (d < limit || (d === limit && i > best)) {
        best = i;
        limit = d;
        if (d === 0) break;
      }
    }
    return all[best];
  };
  const hasSupport = (x, n, nearFloor) => {
    for (let i = all.length - 1; i >= 0; i--) {
      if (contains(all[i], x, n) && Math.abs(height(all[i], x, n) - nearFloor) <= SUP) {
        return true;
      }
    }
    return false;
  };
  const footing = (x, n, floor) => {
    if (blocked(x, n, floor + SH, floor + PH)) return false;
    for (let i = 0; i < 8; i++) {
      if (!hasSupport(x + OX[i], n + ON[i], floor)) return false;
    }
    return true;
  };
  const refFloorAt = (x, n, nearFloor = 0) => {
    const r = nearest(x, n, nearFloor);
    return r ? height(r, x, n) : undefined;
  };
  const refCanStand = (x, n, floor) => {
    let r;
    if (floor === undefined) {
      r = nearest(x, n, 0);
      if (!r) return false;
      floor = height(r, x, n);
    } else {
      r = nearest(x, n, floor, EPS);
      if (!r) return false;
    }
    return footing(x, n, floor);
  };
  const refMoveFloor = (x0, n0, x1, n1, floor) => {
    if (floor === undefined) return;
    if (x0 === x1 && n0 === n1) return refCanStand(x0, n0, floor) ? floor : undefined;
    const dx = x1 - x0;
    const dn = n1 - n0;
    const steps = Math.ceil(Math.hypot(dx, dn) / SP);
    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      const x = i === steps ? x1 : x0 + dx * t;
      const n = i === steps ? n1 : n0 + dn * t;
      const r = nearest(x, n, floor, SR);
      if (!r) return;
      floor = height(r, x, n);
      if (!footing(x, n, floor)) return;
    }
    return floor;
  };
  const refFindOffset = (
    x,
    n,
    floor = 0,
    { radii = [0, 1.0, 1.5, 2.2, 3.0], angles = 16, maxFloorDelta = 1.5, baseAngle = 0 } = {},
  ) => {
    if (!Number.isFinite(x) || !Number.isFinite(n) || !Number.isFinite(floor)) return null;
    const angleOffset = Number.isFinite(baseAngle) ? baseAngle : 0;
    for (const radius of radii) {
      if (!Number.isFinite(radius) || radius < 0) continue;
      if (radius === 0) {
        const cf = refFloorAt(x, n, floor);
        if (cf !== undefined && Math.abs(cf - floor) <= maxFloorDelta && refCanStand(x, n, cf)) {
          return { x, north: n, floor: cf };
        }
        continue;
      }
      const steps = Math.max(1, Math.floor(angles));
      for (let i = 0; i < steps; i++) {
        const theta = angleOffset + (i * Math.PI * 2) / steps;
        const cx = x + Math.sin(theta) * radius;
        const cn = n + Math.cos(theta) * radius;
        const cf = refFloorAt(cx, cn, floor);
        if (cf !== undefined && Math.abs(cf - floor) <= maxFloorDelta && refCanStand(cx, cn, cf)) {
          return { x: cx, north: cn, floor: cf };
        }
      }
    }
    return null;
  };
  const refClipCameraSegment = (x0, n0, y0, x1, n1, y1, radius = 0.24) => {
    const dx = x1 - x0;
    const dn = n1 - n0;
    const dy = y1 - y0;
    const dist = Math.hypot(dx, dn, dy);
    if (dist < 1e-4) return 1;
    const rSq = radius * radius;
    const steps = Math.max(1, Math.ceil(dist / 0.12));
    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      const x = x0 + dx * t;
      const n = n0 + dn * t;
      const y = y0 + dy * t;
      if (blocked(x, n, y - radius, y + radius, radius, rSq)) {
        return Math.max(0, (i - 1) / steps);
      }
    }
    return 1;
  };
  return {
    regionAt: (x, n, nearFloor = 0) => nearest(x, n, nearFloor),
    floorAt: refFloorAt,
    canStand: refCanStand,
    moveFloor: refMoveFloor,
    resolveSlidingStep: (x, n, floor, angle, distance) =>
      resolveSlidingStep(x, n, floor, angle, distance, refMoveFloor),
    clipCameraSegment: refClipCameraSegment,
    findStandableOffset: refFindOffset,
  };
}

test('precomputed descriptors and reused lookups match reference behavior across flat walks, sloped walks, quads, steep slopes, and seams', () => {
  const synthetic = {
    walks: [
      ['Flat South', 0, 4, 0, 4, 0],
      ['Slope X Gentle', 4, 8, 0, 4, 0, 1.0, 'x'],
      ['Flat East', 8, 12, 0, 4, 1.0],
      ['Slope N Gentle', 0, 4, 4, 8, 0, 0.8, 'n'],
      ['Steep Walk', 20, 24, 0, 4, 0, 4.0, 'x'],
      ['Narrow Strip', 28, 28.5, 0, 4, 0],
      ['Tie Lower', 32, 36, 0, 4, 0.5],
      ['Tie Higher', 32, 36, 0, 4, 0.5],
    ],
    quads: [
      // Flat CCW quad seamlessly north of Flat East
      ['Flat Quad CCW', 8, 4, 12, 4, 12.5, 8, 8.5, 8, 1.0, 1.0],
      // Gentle sloped CCW quad seamlessly north of Flat Quad CCW
      ['Slope Quad CCW', 8.5, 8, 12.5, 8, 13, 12, 9, 12, 1.0, 1.6],
      // Gentle sloped CW quad (reversed vertex order)
      ['Slope Quad CW', 14, 4, 14.5, 8, 18.5, 8, 18, 4, 0.2, 0.7],
      // Steep sloped convex quad (drop > SUPPORT_RANGE over PLAYER_RADIUS)
      ['Steep Quad', 20, 8, 24, 8, 24, 12, 20, 12, 0, 4.0],
      // Concave dart quad (non-convex, must fall back to 8-point loop)
      ['Concave Quad', 28, 8, 32, 8, 30, 9.2, 32, 12, 0, 0],
    ],
    boxes: [
      // Obstacle inside gentle sloped walk interior
      [5.8, 6.2, 1.8, 2.2, 0.2, 3.0],
      // Obstacle inside sloped CCW quad interior
      [10.5, 10.9, 9.8, 10.2, 1.0, 3.5],
    ],
    obbs: [[16.2, 6.0, 0.3, 0.2, Math.SQRT1_2, Math.SQRT1_2, 0, 3.0]],
    circles: [[2.0, 6.0, 0.35, 0, 3.0]],
  };

  const nav = createNavigation(synthetic);
  const ref = createReferenceNavigation(synthetic);

  const probePoints = [
    // Flat walks, edges, and seams
    [2, 2, 0],
    [0.2, 2, 0],
    [3.95, 2, 0],
    [4.0, 2, 0],
    [4.05, 2, 0.0125],
    // Sloped walk X interior, obstacle boundary, and seam to Flat East
    [5.0, 2.0, 0.25],
    [6.0, 2.0, 0.5],
    [7.9, 2.0, 0.975],
    [8.0, 2.0, 1.0],
    // Sloped walk N interior and circle obstacle
    [2.0, 5.0, 0.2],
    [2.0, 6.0, 0.4],
    [2.0, 7.0, 0.6],
    // Flat CCW quad, seam to Flat East, seam to Sloped CCW quad, interior obstacle
    [10.0, 4.0, 1.0],
    [10.2, 6.0, 1.0],
    [10.5, 8.0, 1.0],
    [10.7, 10.0, 1.3],
    [11.8, 10.0, 1.3],
    // CW quad interior and OBB obstacle
    [16.2, 6.0, 0.45],
    [15.2, 6.0, 0.45],
    [17.4, 6.0, 0.45],
    // Steep walk and steep quad centers (must reject standing via 8-point fallback)
    [22.0, 2.0, 2.0],
    [22.0, 10.0, 2.0],
    // Narrow walk and concave quad
    [28.25, 2.0, 0],
    [30.0, 9.0, 0],
    [30.5, 8.4, 0],
    // Equal-height tie break
    [34.0, 2.0, 0.5],
    // Out of bounds
    [-5.0, -5.0, 0],
  ];

  for (const [x, n, hint] of probePoints) {
    const actualRegion = nav.regionAt(x, n, hint);
    const expectedRegion = ref.regionAt(x, n, hint);
    assert.equal(actualRegion?.[0], expectedRegion?.[0], `regionAt mismatch at (${x}, ${n})`);

    const actualFloor = nav.floorAt(x, n, hint);
    const expectedFloor = ref.floorAt(x, n, hint);
    if (expectedFloor === undefined) {
      assert.equal(actualFloor, undefined, `floorAt mismatch at (${x}, ${n})`);
    } else {
      assert.ok(
        Math.abs(actualFloor - expectedFloor) < 1e-9,
        `floorAt mismatch at (${x}, ${n}): ${actualFloor} vs ${expectedFloor}`,
      );
    }

    assert.equal(
      nav.canStand(x, n),
      ref.canStand(x, n),
      `canStand(implicit) mismatch at (${x}, ${n})`,
    );
    assert.equal(
      nav.canStand(x, n, hint),
      ref.canStand(x, n, hint),
      `canStand(explicit) mismatch at (${x}, ${n}, ${hint})`,
    );

    const actualOffset = nav.findStandableOffset(x, n, hint);
    const expectedOffset = ref.findStandableOffset(x, n, hint);
    if (expectedOffset === null) {
      assert.equal(actualOffset, null, `findStandableOffset mismatch at (${x}, ${n})`);
    } else {
      assert.ok(actualOffset, `expected offset at (${x}, ${n})`);
      assert.ok(Math.abs(actualOffset.x - expectedOffset.x) < 1e-9);
      assert.ok(Math.abs(actualOffset.north - expectedOffset.north) < 1e-9);
      assert.ok(Math.abs(actualOffset.floor - expectedOffset.floor) < 1e-9);
    }
  }

  // Verify moveFloor parity across seams, slopes, quads, obstacles, and steep surfaces
  const segments = [
    [2.0, 2.0, 5.0, 2.0, 0],
    [5.0, 2.0, 7.0, 2.0, 0.25], // blocked by box inside sloped walk
    [5.0, 1.0, 10.0, 1.0, 0.25], // crosses sloped walk -> flat east seam
    [10.0, 3.0, 10.3, 6.5, 1.0], // crosses flat walk -> flat quad seam
    [10.3, 6.5, 11.8, 10.5, 1.0], // crosses flat quad -> sloped quad seam
    [10.3, 6.5, 10.7, 10.0, 1.0], // blocked by box inside sloped quad
    [15.2, 5.0, 15.4, 7.0, 0.3], // CW sloped quad traversal
    [15.2, 6.0, 17.2, 6.0, 0.45], // blocked by OBB inside CW quad
    [21.0, 2.0, 23.0, 2.0, 1.0], // steep walk rejected
    [21.0, 10.0, 23.0, 10.0, 2.0], // steep quad rejected
    [2.0, 2.0, 2.0, 2.0, 0], // stationary move
  ];
  for (const [x0, n0, x1, n1, f] of segments) {
    const actual = nav.moveFloor(x0, n0, x1, n1, f);
    const expected = ref.moveFloor(x0, n0, x1, n1, f);
    if (expected === undefined) {
      assert.equal(actual, undefined, `moveFloor should fail for (${x0},${n0})->(${x1},${n1})`);
    } else {
      assert.ok(
        actual !== undefined && Math.abs(actual - expected) < 1e-9,
        `moveFloor mismatch for (${x0},${n0})->(${x1},${n1}): ${actual} vs ${expected}`,
      );
    }
  }

  // Confirm steep synthetic slopes explicitly fail standing (proving 8-point fallback)
  assert.equal(nav.canStand(22.0, 2.0, 2.0), false, 'steep walk must not use fastInterior');
  assert.equal(nav.canStand(22.0, 10.0, 2.0), false, 'steep quad must not use fastInterior');

  // Verify setDistrict clears descriptors cleanly without leaking prior surfaces
  nav.setDistrict({ walks: [['Replacement', 0, 4, 0, 4, 5.0]], quads: [] });
  assert.equal(nav.isIndexed(), false);
  assert.equal(nav.floorAt(2, 2, 5.0), 5.0);
  assert.equal(nav.floorAt(10.2, 6.0, 1.0), undefined);
});

test('flat walks, sloped walks, and convex quads execute the interior fast path on district.json', () => {
  const footingStats = { fastInterior: 0, boundaryFallback: 0 };
  const nav = createNavigation(district, { footingStats });

  const flatWalks = district.walks.filter((w) => !w[7]);
  const slopedWalks = district.walks.filter((w) => Boolean(w[7]));
  const quads = district.quads ?? [];

  const runCategory = (list, label) => {
    const valid = [];
    for (let i = 0; i < list.length; i++) {
      const s = list[i];
      const cx = s.length >= 10 ? (s[1] + s[3] + s[5] + s[7]) * 0.25 : (s[1] + s[2]) * 0.5;
      const cn = s.length >= 10 ? (s[2] + s[4] + s[6] + s[8]) * 0.25 : (s[3] + s[4]) * 0.5;
      const h = s.length >= 10 ? (s[9] + (s[10] ?? s[9])) * 0.5 : (s[5] + (s[6] ?? s[5])) * 0.5;
      const f = nav.floorAt(cx, cn, h);
      if (f === undefined || !nav.canStand(cx, cn, f)) continue;
      valid.push([cx, cn, cx + 0.16, cn + 0.15, f]);
    }
    assert.ok(valid.length > 0, `expected standable ${label} surfaces in district.json`);

    footingStats.fastInterior = 0;
    footingStats.boundaryFallback = 0;
    for (let i = 0; i < valid.length; i++) {
      const [x0, n0, x1, n1, f] = valid[i];
      nav.moveFloor(x0, n0, x1, n1, f);
    }
    return {
      validCount: valid.length,
      fastInterior: footingStats.fastInterior,
      boundaryFallback: footingStats.boundaryFallback,
    };
  };

  const flat = runCategory(flatWalks, 'flat-walk');
  const sloped = runCategory(slopedWalks, 'sloped-walk');
  const quad = runCategory(quads, 'quad');

  assert.ok(
    flat.fastInterior > flat.validCount && flat.boundaryFallback < flat.validCount * 0.05,
    `expected flat walks to use interior fast path (${flat.fastInterior} fast vs ${flat.boundaryFallback} fallback)`,
  );
  assert.ok(
    sloped.fastInterior >= sloped.validCount && sloped.boundaryFallback === 0,
    `expected sloped walks to execute interior fast path without 8-offset fallback (${sloped.fastInterior} fast vs ${sloped.boundaryFallback} fallback)`,
  );
  assert.ok(
    quad.fastInterior >= quad.validCount && quad.boundaryFallback === 0,
    `expected convex quads to execute interior fast path without 8-offset fallback (${quad.fastInterior} fast vs ${quad.boundaryFallback} fallback)`,
  );

  // Confirm boundary fallback counter activates when near a walk edge or on a steep slope
  const edgeStats = { fastInterior: 0, boundaryFallback: 0 };
  const edgeNav = createNavigation(
    {
      walks: [
        ['Flat', 0, 4, 0, 4, 0],
        ['Adjacent', 4, 8, 0, 4, 0],
        ['Steep', 0, 4, 10, 12, 0, 2.5, 'n'],
      ],
      quads: [],
    },
    { footingStats: edgeStats },
  );
  assert.equal(edgeNav.canStand(3.9, 2, 0), true);
  assert.equal(edgeStats.fastInterior, 0, 'edge footing must not take fastInterior shortcut');
  assert.equal(edgeStats.boundaryFallback, 1, 'edge footing must fall back to 8-offset check');

  edgeStats.fastInterior = 0;
  edgeStats.boundaryFallback = 0;
  assert.equal(edgeNav.canStand(2, 11, 1.25), false);
  assert.equal(edgeStats.fastInterior, 0, 'steep slope must not take fastInterior shortcut');
  assert.equal(
    edgeStats.boundaryFallback,
    1,
    'steep slope must fall back to 8-offset boundary check',
  );
});

test('resolveSlidingStep handles unobstructed steps, X-before-N diagonal fallback, full blocks, and cardinal blocks', () => {
  const angle = Math.atan2(3, 4); // sin = 0.6, cos = 0.8
  const distance = 0.04; // single sub-step (<= 0.04m)

  // 1. Unobstructed single sub-step (including falsy floor 0) calls moveFloor once
  {
    const calls = [];
    const mockMove = (x0, n0, x1, n1, floor) => {
      calls.push([x0, n0, x1, n1, floor]);
      return 0;
    };
    const res = resolveSlidingStep(1, 2, 0, angle, distance, mockMove);
    assert.equal(calls.length, 1);
    assert.ok(res);
    assert.ok(Math.abs(res.x - (1 + 0.024)) < 1e-9);
    assert.ok(Math.abs(res.north - (2 + 0.032)) < 1e-9);
    assert.equal(res.floor, 0);
    assert.ok(Math.abs(res.moved - distance) < 1e-9);
  }

  // 2. Diagonal blocked -> X-only slide succeeds (strict X-before-N priority even if N-only would also succeed)
  {
    const calls = [];
    const mockMove = (x0, n0, x1, n1, floor) => {
      calls.push([x0, n0, x1, n1, floor]);
      if (x1 !== x0 && n1 !== n0) return undefined;
      return floor + 0.25;
    };
    const res = resolveSlidingStep(1, 2, 1.0, angle, distance, mockMove);
    const nOnlyCalls = calls.filter(([x0, n0, x1, n1]) => x1 === x0 && n1 !== n0);
    assert.equal(nOnlyCalls.length, 0, 'must stop after X-only succeeds without probing N-only');
    const lastCall = calls.at(-1);
    assert.equal(lastCall[3], 2, 'final slide probe must clamp north to original north');
    assert.ok(res);
    assert.ok(Math.abs(res.x - (1 + 0.024)) < 1e-9);
    assert.equal(res.north, 2);
    assert.equal(res.floor, 1.25);
    assert.ok(Math.abs(res.moved - 0.024) < 1e-9);
  }

  // 3. Diagonal and X-only blocked -> N-only slide succeeds
  {
    const calls = [];
    const mockMove = (x0, n0, x1, n1, floor) => {
      calls.push([x0, n0, x1, n1, floor]);
      if (x1 !== x0) return undefined;
      return floor + 0.5;
    };
    const res = resolveSlidingStep(1, 2, 1.0, angle, distance, mockMove);
    const xOnlyCalls = calls.filter(([x0, n0, x1, n1]) => x1 !== x0 && n1 === n0);
    const nOnlyCalls = calls.filter(([x0, n0, x1, n1]) => x1 === x0 && n1 !== n0);
    assert.equal(xOnlyCalls.length, 1, 'must probe X-only before N-only');
    assert.equal(nOnlyCalls.length, 1, 'must probe N-only after X-only fails');
    assert.ok(res);
    assert.equal(res.x, 1);
    assert.ok(Math.abs(res.north - (2 + 0.032)) < 1e-9);
    assert.equal(res.floor, 1.5);
    assert.ok(Math.abs(res.moved - 0.032) < 1e-9);
  }

  // 4. Full diagonal block returns null and breaks after first blocked sub-step
  {
    const calls = [];
    const mockMove = (...args) => {
      calls.push(args);
      return undefined;
    };
    const res = resolveSlidingStep(1, 2, 0, angle, 0.5, mockMove);
    assert.equal(res, null);
    // 1 full + 6 diagonal clamp + 1 X + 1 N + 6 X clamp + 6 N clamp = 21 calls (breaks on sub-step 0)
    assert.equal(calls.length, 21);
  }

  // 5. Cardinal block skips orthogonal axis fallback; zero/negative/non-finite distance returns null immediately
  {
    const calls = [];
    const mockMove = (...args) => {
      calls.push(args);
      return undefined;
    };
    assert.equal(resolveSlidingStep(1, 2, 0, 0, 1.5, mockMove), null);
    // 1 full north + 6 binary-search north clamp = 7 calls, no X probes
    assert.equal(calls.length, 7, 'cardinal north block must not run orthogonal axis fallback');
    assert.ok(
      calls.every(([x0, , x1]) => x0 === x1),
      'cardinal north probes must keep x unchanged',
    );

    calls.length = 0;
    assert.equal(resolveSlidingStep(1, 2, 0, angle, 0, mockMove), null);
    assert.equal(resolveSlidingStep(1, 2, 0, angle, -1, mockMove), null);
    assert.equal(resolveSlidingStep(1, 2, 0, angle, Number.NaN, mockMove), null);
    assert.equal(
      calls.length,
      0,
      'non-positive or non-finite distance must return null without probing',
    );
  }

  // 6. Real moveFloor integration: pushing diagonally into a north edge clamps to boundary (~3.67) and slides along X
  {
    const nav = createNavigation({
      walks: [['Corridor', 0, 10, 0, 4, 0]],
      quads: [],
    });
    const res = nav.resolveSlidingStep(5, 3.6, 0, Math.PI / 4, 1.0);
    assert.ok(res, 'should clamp and slide along X at north boundary');
    assert.ok(res.x > 5.5, `expected X slide past 5.5, got ${res.x}`);
    assert.ok(
      Math.abs(res.north - 3.67) < 0.002,
      `north should clamp within 0.002m of standable boundary 3.67, got ${res.north}`,
    );
    assert.equal(res.floor, 0);
    assert.ok(res.moved >= Math.hypot(res.x - 5, res.north - 3.6) - 1e-9);
    assert.ok(res.moved <= 1.0 + 1e-9);
  }
});

test('analytical normal sliding glides smoothly along rotated OBBs, circular obstacles, angled quads, and stops cleanly in concave corners', () => {
  // 1. Rotated 45-degree OBB: pushing obliquely slides along the rotated face tangent
  {
    const c = Math.SQRT1_2;
    const s = Math.SQRT1_2;
    const nav = createNavigation({
      walks: [['Arena', -20, 20, -20, 20, 0]],
      quads: [],
      obbs: [[0, 0, 4, 0.5, c, s, 0, 3]],
    });
    // +localN outward normal is (-s, c), tangent is (c, s)
    const nx = -s;
    const nn = c;
    const tx = c;
    const tn = s;
    const dist = RUN_SPEED / 60;
    let x = nx * (0.5 + 0.33 + 0.01);
    let north = nn * (0.5 + 0.33 + 0.01);
    let floor = 0;
    // Push 45 deg into wall: (-nx + tx) / sqrt(2) = (1, 0) (pure world +X, where X/N fallback would stall!)
    const dx = (-nx + tx) * Math.SQRT1_2;
    const dn = (-nn + tn) * Math.SQRT1_2;
    const angle = Math.atan2(dx, dn);
    let movedTan = 0;
    for (let step = 0; step < 15; step++) {
      const res = nav.resolveSlidingStep(x, north, floor, angle, dist);
      assert.ok(res, `step ${step} against 45-deg OBB must slide instead of stalling`);
      assert.ok(res.moved <= dist + 1e-9, 'slid distance must stay within requested distance');
      assert.notEqual(
        nav.moveFloor(x, north, res.x, res.north, floor),
        undefined,
        'every slid step must pass single-segment moveFloor',
      );
      movedTan += (res.x - x) * tx + (res.north - north) * tn;
      x = res.x;
      north = res.north;
      floor = res.floor;
    }
    const idealTan = dist * Math.SQRT1_2 * 15;
    assert.ok(
      movedTan / idealTan > 0.9,
      `expected >90% tangential glide along 45-deg OBB, got ${((movedTan / idealTan) * 100).toFixed(1)}%`,
    );
  }

  // 2. Circular obstacle: pushing obliquely glides around the pillar
  {
    const nav = createNavigation({
      walks: [['Plaza', -10, 10, -10, 10, 0]],
      quads: [],
      circles: [[0, 0, 1.0, 0, 3]],
    });
    const dist = RUN_SPEED / 60;
    // Start at 45-deg NE of pillar, just outside radius 1.0 + 0.33 = 1.33
    let x = Math.SQRT1_2 * 1.34;
    let north = Math.SQRT1_2 * 1.34;
    let floor = 0;
    // Push due South (angle = PI): hits circle obliquely on NE quadrant, should glide East (+X)
    const angle = Math.PI;
    const startX = x;
    for (let step = 0; step < 10; step++) {
      const res = nav.resolveSlidingStep(x, north, floor, angle, dist);
      assert.ok(res, `step ${step} against circle must slide`);
      assert.ok(res.moved <= dist + 1e-9);
      assert.notEqual(nav.moveFloor(x, north, res.x, res.north, floor), undefined);
      assert.ok(Math.hypot(res.x, res.north) >= 1.33 - 1e-6, 'must not penetrate circle');
      x = res.x;
      north = res.north;
      floor = res.floor;
    }
    assert.ok(x > startX + 0.25, `expected lateral glide around circle, moved dx=${x - startX}`);
  }

  // 3. Angled quad boundary (with a seam to an adjacent quad): glides along outer angled edge
  {
    // Two 45-deg rotated ribbon quads joined seamlessly along their shared edge
    const c = Math.SQRT1_2;
    const s = Math.SQRT1_2;
    const toWorld = (u, v) => [u * c - v * s, u * s + v * c];
    const [a1x, a1y] = toWorld(0, -2);
    const [b1x, b1y] = toWorld(0, 2);
    const [c1x, c1y] = toWorld(5, 2);
    const [d1x, d1y] = toWorld(5, -2);
    const [c2x, c2y] = toWorld(10, 2);
    const [d2x, d2y] = toWorld(10, -2);
    const nav = createNavigation({
      walks: [],
      quads: [
        ['RampA', a1x, a1y, b1x, b1y, c1x, c1y, d1x, d1y, 0, 0],
        ['RampB', d1x, d1y, c1x, c1y, c2x, c2y, d2x, d2y, 0, 0],
      ],
    });
    const dist = RUN_SPEED / 60;
    // Start near the +v boundary (v = 2 - 0.33 - 0.01 = 1.66) right before the seam at u = 4.6
    let [x, north] = toWorld(4.6, 1.66);
    let floor = 0;
    // Push 45 deg into +v boundary and forward (+u): world dir = (c - s, s + c)/sqrt(2) = (0, 1)
    const dx = (c - s) * Math.SQRT1_2;
    const dn = (s + c) * Math.SQRT1_2;
    const angle = Math.atan2(dx, dn);
    let movedU = 0;
    for (let step = 0; step < 15; step++) {
      const res = nav.resolveSlidingStep(x, north, floor, angle, dist);
      assert.ok(res, `step ${step} along angled quad boundary must not stall across seam`);
      assert.ok(res.moved <= dist + 1e-9);
      assert.notEqual(nav.moveFloor(x, north, res.x, res.north, floor), undefined);
      movedU += (res.x - x) * c + (res.north - north) * s;
      x = res.x;
      north = res.north;
      floor = res.floor;
    }
    const idealU = dist * Math.SQRT1_2 * 15;
    assert.ok(
      movedU / idealU > 0.9,
      `expected >90% tangential glide along angled quad seam, got ${((movedU / idealU) * 100).toFixed(1)}%`,
    );
  }

  // 4. Concave corner between two rotated OBBs: stops cleanly without oscillating or tunneling
  {
    const c = Math.SQRT1_2;
    const s = Math.SQRT1_2;
    const nav = createNavigation({
      walks: [['Court', -10, 10, -10, 10, 0]],
      quads: [],
      // Two perpendicular 45-deg walls forming a V-shaped concave corner opening toward South (-N)
      obbs: [
        [-1.5, 1.5, 3, 0.25, c, -s, 0, 3],
        [1.5, 1.5, 3, 0.25, c, s, 0, 3],
      ],
    });
    const dist = RUN_SPEED / 60;
    let x = 0;
    let north = -1.5;
    let floor = 0;
    let stopped = false;
    for (let step = 0; step < 40; step++) {
      const res = nav.resolveSlidingStep(x, north, floor, 0, dist);
      if (!res) {
        stopped = true;
        break;
      }
      assert.ok(res.moved <= dist + 1e-9);
      assert.notEqual(nav.moveFloor(x, north, res.x, res.north, floor), undefined);
      assert.ok(res.north >= north - 1e-6, 'must not oscillate backwards in concave corner');
      x = res.x;
      north = res.north;
      floor = res.floor;
    }
    assert.ok(stopped, 'player pushing straight into a concave V-corner must come to a clean stop');
    assert.ok(north < 2.0, `must not tunnel past concave corner, north=${north}`);
  }
});

test('60Hz and 120Hz oblique sliding benchmark achieves <5% combined stall rate, >=0.65 OBB tangential ratio, and 100% server moveFloor acceptance on district.json', () => {
  const nav = createNavigation(district);
  const rotatedObbs = (district.obbs ?? []).filter(
    (o) => Math.abs(o[4]) > 0.05 && Math.abs(o[5]) > 0.05,
  );
  const quads = district.quads ?? [];

  const runObbTrials = (hz, maxTrials) => {
    const dist = RUN_SPEED / hz;
    let trials = 0;
    let stalls = 0;
    let totalRatio = 0;
    for (let i = 0; i < rotatedObbs.length && trials < maxTrials; i++) {
      const [cx, cn, , hn, c, s, yLow, yHigh] = rotatedObbs[i];
      const nx = -s;
      const nn = c;
      const tx = c;
      const tn = s;
      const offset = hn + 0.33 + 0.02;
      const sx = cx + nx * offset;
      const sn = cn + nn * offset;
      const f = nav.floorAt(sx, sn, yLow);
      if (f === undefined || f + 1.76 <= yLow || f + 0.18 >= yHigh) continue;
      if (!nav.canStand(sx, sn, f)) continue;
      const dx = (-nx + tx) * Math.SQRT1_2;
      const dn = (-nn + tn) * Math.SQRT1_2;
      if (nav.moveFloor(sx, sn, sx + dx * dist, sn + dn * dist, f) !== undefined) continue;
      trials += 1;
      const res = nav.resolveSlidingStep(sx, sn, f, Math.atan2(dx, dn), dist);
      if (!res) {
        stalls += 1;
        continue;
      }
      assert.ok(res.moved <= dist + 1e-9, 'OBB slide must stay within requested distance');
      assert.notEqual(
        nav.moveFloor(sx, sn, res.x, res.north, f),
        undefined,
        'OBB slide must pass single-segment moveFloor',
      );
      const ratio = ((res.x - sx) * tx + (res.north - sn) * tn) / (dist * Math.SQRT1_2);
      totalRatio += ratio;
      if (ratio < 0.1) stalls += 1;
    }
    return { trials, stalls, avgRatio: totalRatio / trials };
  };

  const runQuadTrials = (hz, maxTrials) => {
    const dist = RUN_SPEED / hz;
    let trials = 0;
    let stalls = 0;
    for (let i = 0; i < quads.length && trials < maxTrials; i++) {
      const q = quads[i];
      const verts = [
        [q[1], q[2]],
        [q[3], q[4]],
        [q[5], q[6]],
        [q[7], q[8]],
      ];
      const h = (q[9] + (q[10] ?? q[9])) * 0.5;
      for (let e = 0; e < 4 && trials < maxTrials; e++) {
        const [ax, ay] = verts[e];
        const [bx, by] = verts[(e + 1) % 4];
        const ex = bx - ax;
        const ey = by - ay;
        const len = Math.hypot(ex, ey);
        if (len < 1.0) continue;
        const tx = ex / len;
        const tn = ey / len;
        if (Math.abs(tx) < 0.05 || Math.abs(tn) < 0.05) continue;
        const cx = (q[1] + q[3] + q[5] + q[7]) * 0.25;
        const cn = (q[2] + q[4] + q[6] + q[8]) * 0.25;
        const mx = (ax + bx) * 0.5;
        const mn = (ay + by) * 0.5;
        let nx = -tn;
        let nn = tx;
        if ((cx - mx) * nx + (cn - mn) * nn < 0) {
          nx = -nx;
          nn = -nn;
        }
        const sx = mx + nx * 0.35;
        const sn = mn + nn * 0.35;
        const f = nav.floorAt(sx, sn, h);
        if (f === undefined || !nav.canStand(sx, sn, f)) continue;
        const dx = (-nx + tx) * Math.SQRT1_2;
        const dn = (-nn + tn) * Math.SQRT1_2;
        if (nav.moveFloor(sx, sn, sx + dx * dist, sn + dn * dist, f) !== undefined) continue;
        trials += 1;
        const res = nav.resolveSlidingStep(sx, sn, f, Math.atan2(dx, dn), dist);
        if (!res) {
          stalls += 1;
          break;
        }
        assert.ok(res.moved <= dist + 1e-9, 'quad slide must stay within requested distance');
        assert.notEqual(
          nav.moveFloor(sx, sn, res.x, res.north, f),
          undefined,
          'quad slide must pass single-segment moveFloor',
        );
        const ratio = ((res.x - sx) * tx + (res.north - sn) * tn) / (dist * Math.SQRT1_2);
        if (ratio < 0.1) stalls += 1;
        break;
      }
    }
    return { trials, stalls };
  };

  for (const hz of [60, 120]) {
    const obbRes = runObbTrials(hz, 200);
    const quadRes = runQuadTrials(hz, 200);
    const totalTrials = obbRes.trials + quadRes.trials;
    const combinedStallRate = (obbRes.stalls + quadRes.stalls) / totalTrials;
    assert.equal(totalTrials, 400, `expected 400 benchmark trials at ${hz}Hz`);
    assert.ok(
      combinedStallRate < 0.05,
      `${hz}Hz combined stall rate must be <5%, got ${(combinedStallRate * 100).toFixed(2)}%`,
    );
    assert.ok(
      obbRes.avgRatio >= 0.65,
      `${hz}Hz OBB average tangential ratio must be >=0.65, got ${obbRes.avgRatio.toFixed(3)}`,
    );
  }
});

test('multi-surface boundary normal extraction slides smoothly across curved quad seams, overlapping probes, and 120Hz steps', () => {
  // 1. Synthetic curved multi-quad ribbon: outer boundary bends inward at seam so 120Hz steps stay inside quad 0 while footing probes cross into quad 1's outer boundary
  {
    const nav = createNavigation({
      walks: [],
      quads: [
        ['Curve A', -2, 0, 2, 0, 2, 3, -2, 3, 0, 0],
        ['Curve B', -2, 3, 2, 3, 0.8, 6.5, -3.2, 6.5, 0, 0],
        ['Curve C', -3.2, 6.5, 0.8, 6.5, -0.8, 10, -4.8, 10, 0, 0],
      ],
    });
    const totals = {};
    for (const hz of [60, 120]) {
      const dist = RUN_SPEED / hz;
      let x = 1.65;
      let north = 1.5;
      let floor = 0;
      let totalMoved = 0;
      const angle = Math.atan2(0.5, 0.8660254);
      for (let step = 0; step < hz; step++) {
        const res = nav.resolveSlidingStep(x, north, floor, angle, dist);
        assert.ok(res, `curved quad seam must not stall at ${hz}Hz step ${step}`);
        assert.ok(res.moved <= dist + 1e-9);
        assert.notEqual(
          nav.moveFloor(x, north, res.x, res.north, floor),
          undefined,
          `curved quad seam step must pass single-segment moveFloor at ${hz}Hz`,
        );
        totalMoved += res.moved;
        x = res.x;
        north = res.north;
        floor = res.floor;
      }
      assert.ok(north > 4.5, `player must glide past curved quad seam at ${hz}Hz, north=${north}`);
      totals[hz] = totalMoved;
    }
    assert.ok(
      Math.abs(totals[120] - totals[60]) / totals[60] < 0.05,
      `120Hz and 60Hz curved seam progress must stay within 5%, got 60Hz=${totals[60].toFixed(3)}m 120Hz=${totals[120].toFixed(3)}m`,
    );
  }

  // 2. Overlapping adjacent surface covering the perpendicular outDist probe point while a failing footing offset lands in void
  {
    const nav = createNavigation({
      walks: [
        // Adjacent surface covering the perpendicular outDist probe outside the angled quad's east edge
        ['Adjacent Platform', 1.15, 2.4, 2.0, 3.05, 0],
      ],
      quads: [
        // Angled walkway whose east outer boundary runs from (2, 0) to (0, 6)
        ['Angled Strip', -2, 0, 2, 0, 0, 6, -4, 6, 0, 0],
      ],
    });
    const ex = -2;
    const ey = 6;
    const len = Math.hypot(ex, ey);
    const tx = ex / len;
    const tn = ey / len;
    const nx = -tn;
    const nn = tx;
    const angle = Math.atan2((-nx + tx) * Math.SQRT1_2, (-nn + tn) * Math.SQRT1_2);
    for (const hz of [60, 120]) {
      const dist = RUN_SPEED / hz;
      let x = 1.0 + nx * 0.35;
      let north = 3.0 + nn * 0.35;
      let floor = 0;
      for (let step = 0; step < Math.round(0.6 * hz); step++) {
        const res = nav.resolveSlidingStep(x, north, floor, angle, dist);
        assert.ok(res, `overlapping probe boundary must not stall at ${hz}Hz step ${step}`);
        assert.ok(res.moved <= dist + 1e-9);
        assert.notEqual(
          nav.moveFloor(x, north, res.x, res.north, floor),
          undefined,
          `overlapping probe slide must pass single-segment moveFloor at ${hz}Hz`,
        );
        x = res.x;
        north = res.north;
        floor = res.floor;
      }
      assert.ok(
        north > 4.5,
        `player must advance cleanly past overlapping probe region at ${hz}Hz, north=${north}`,
      );
    }
  }

  // 3. Continuous 1.0s 45-degree sliding trials on district.json curved quads (quad[10] e1, quad[22] e1, quad[26] e1, quad[28] e3) at 60Hz and 120Hz
  {
    const nav = createNavigation(district);
    const quads = district.quads ?? [];
    const targetCases = [
      [10, 1, 1],
      [22, 1, -1],
      [26, 1, 1],
      [28, 3, -1],
    ];
    for (const [quadIdx, edgeIdx, dir] of targetCases) {
      const q = quads[quadIdx];
      const verts = [
        [q[1], q[2]],
        [q[3], q[4]],
        [q[5], q[6]],
        [q[7], q[8]],
      ];
      const h = (q[9] + (q[10] ?? q[9])) * 0.5;
      const [ax, ay] = verts[edgeIdx];
      const [bx, by] = verts[(edgeIdx + 1) % 4];
      const ex = bx - ax;
      const ey = by - ay;
      const len = Math.hypot(ex, ey);
      const tx = (ex / len) * dir;
      const tn = (ey / len) * dir;
      const cx = (q[1] + q[3] + q[5] + q[7]) * 0.25;
      const cn = (q[2] + q[4] + q[6] + q[8]) * 0.25;
      const mx = (ax + bx) * 0.5;
      const mn = (ay + by) * 0.5;
      let nx = -ey / len;
      let nn = ex / len;
      if ((cx - mx) * nx + (cn - mn) * nn < 0) {
        nx = -nx;
        nn = -nn;
      }
      const startX = mx + nx * 0.35;
      const startN = mn + nn * 0.35;
      const startFloor = nav.floorAt(startX, startN, h);
      assert.notEqual(startFloor, undefined);
      const dx = (-nx + tx) * Math.SQRT1_2;
      const dn = (-nn + tn) * Math.SQRT1_2;
      const angle = Math.atan2(dx, dn);

      for (const hz of [60, 120]) {
        const dist = RUN_SPEED / hz;
        let x = startX;
        let north = startN;
        let floor = startFloor;
        let totalMoved = 0;
        for (let step = 0; step < hz; step++) {
          const res = nav.resolveSlidingStep(x, north, floor, angle, dist);
          assert.ok(res, `quad[${quadIdx}] edge ${edgeIdx} must not stall at ${hz}Hz step ${step}`);
          assert.ok(res.moved <= dist + 1e-9);
          assert.notEqual(
            nav.moveFloor(x, north, res.x, res.north, floor),
            undefined,
            `quad[${quadIdx}] edge ${edgeIdx} step must pass single-segment moveFloor at ${hz}Hz`,
          );
          totalMoved += res.moved;
          x = res.x;
          north = res.north;
          floor = res.floor;
        }
        assert.ok(
          totalMoved >= 2.5,
          `quad[${quadIdx}] edge ${edgeIdx} at ${hz}Hz must advance smoothly, got ${totalMoved.toFixed(3)}m`,
        );
      }
    }
  }

  // 4. 200 angled-quad continuous 1.0s benchmark keeps false stall rate under 5% at both 60Hz and 120Hz
  {
    const nav = createNavigation(district);
    const quads = district.quads ?? [];
    for (const hz of [60, 120]) {
      const dist = RUN_SPEED / hz;
      let trials = 0;
      let falseStalls = 0;
      for (let i = 0; i < quads.length && trials < 200; i++) {
        const q = quads[i];
        const verts = [
          [q[1], q[2]],
          [q[3], q[4]],
          [q[5], q[6]],
          [q[7], q[8]],
        ];
        const h = (q[9] + (q[10] ?? q[9])) * 0.5;
        for (let e = 0; e < 4 && trials < 200; e++) {
          const [ax, ay] = verts[e];
          const [bx, by] = verts[(e + 1) % 4];
          const ex = bx - ax;
          const ey = by - ay;
          const len = Math.hypot(ex, ey);
          if (len < 1.0) continue;
          const tx = ex / len;
          const tn = ey / len;
          if (Math.abs(tx) < 0.05 || Math.abs(tn) < 0.05) continue;
          const cx = (q[1] + q[3] + q[5] + q[7]) * 0.25;
          const cn = (q[2] + q[4] + q[6] + q[8]) * 0.25;
          const mx = (ax + bx) * 0.5;
          const mn = (ay + by) * 0.5;
          let nx = -tn;
          let nn = tx;
          if ((cx - mx) * nx + (cn - mn) * nn < 0) {
            nx = -nx;
            nn = -nn;
          }
          const sx = mx + nx * 0.35;
          const sn = mn + nn * 0.35;
          const f = nav.floorAt(sx, sn, h);
          if (f === undefined || !nav.canStand(sx, sn, f)) continue;
          const dx = (-nx + tx) * Math.SQRT1_2;
          const dn = (-nn + tn) * Math.SQRT1_2;
          if (nav.moveFloor(sx, sn, sx + dx * dist, sn + dn * dist, f) !== undefined) continue;
          trials += 1;
          const angle = Math.atan2(dx, dn);
          let x = sx;
          let north = sn;
          let floor = f;
          let stalled = false;
          for (let s = 0; s < hz; s++) {
            const res = nav.resolveSlidingStep(x, north, floor, angle, dist);
            if (!res) {
              stalled = true;
              break;
            }
            assert.ok(res.moved <= dist + 1e-9);
            assert.notEqual(
              nav.moveFloor(x, north, res.x, res.north, floor),
              undefined,
              'continuous angled-quad slide must pass single-segment moveFloor',
            );
            x = res.x;
            north = res.north;
            floor = res.floor;
          }
          if (stalled) {
            for (let deg = -80; deg <= 80; deg += 5) {
              const a = angle + (deg * Math.PI) / 180;
              if (
                nav.moveFloor(
                  x,
                  north,
                  x + Math.sin(a) * dist,
                  north + Math.cos(a) * dist,
                  floor,
                ) !== undefined
              ) {
                falseStalls += 1;
                break;
              }
            }
          }
          break;
        }
      }
      assert.equal(trials, 200, `expected 200 angled-quad trials at ${hz}Hz`);
      const falseRate = falseStalls / trials;
      assert.ok(
        falseRate < 0.05,
        `${hz}Hz 200 angled-quad false stall rate must be <5%, got ${(falseRate * 100).toFixed(2)}%`,
      );
    }
  }
});

test('rotated OBB boundary sliding guards near-perpendicular projections, diverging curbs, and non-opposing edges without false stalls', () => {
  const nav = createNavigation(district);
  const rotatedObbs = (district.obbs ?? []).filter(
    (o) => Math.abs(o[4]) > 0.05 && Math.abs(o[5]) > 0.05,
  );
  const obbFaces = (obb) => {
    const [cx, cn, hx, hn, c, s, yLow, yHigh] = obb;
    return {
      cx,
      cn,
      yLow,
      yHigh,
      faces: [
        { nx: -s, nn: c, tx: c, tn: s, half: hn },
        { nx: s, nn: -c, tx: -c, tn: -s, half: hn },
        { nx: c, nn: s, tx: -s, tn: c, half: hx },
        { nx: -c, nn: -s, tx: s, tn: -c, half: hx },
      ],
    };
  };
  const hasWalkableForwardAngle = (x, north, floor, angle, dist) => {
    for (let deg = -80; deg <= 80; deg += 5) {
      const a = angle + (deg * Math.PI) / 180;
      if (
        nav.moveFloor(x, north, x + Math.sin(a) * dist, north + Math.cos(a) * dist, floor) !==
        undefined
      ) {
        return true;
      }
    }
    return false;
  };

  // 1. Targeted rotated OBB regressions: non-opposing boundary edges (47, 204, 206),
  // diverging curbs (111), and near-perpendicular secondary projections (397, 568, 775)
  for (const oi of [47, 111, 204, 206, 397, 568, 775]) {
    const { cx, cn, yLow, yHigh, faces } = obbFaces(rotatedObbs[oi]);
    let tested = 0;
    for (let fi = 0; fi < faces.length; fi++) {
      const { nx, nn, tx, tn, half } = faces[fi];
      const offset = half + 0.33 + 0.02;
      const sx = cx + nx * offset;
      const sn = cn + nn * offset;
      const startFloor = nav.floorAt(sx, sn, yLow);
      if (
        startFloor === undefined ||
        startFloor + 1.76 <= yLow ||
        startFloor + 0.18 >= yHigh ||
        !nav.canStand(sx, sn, startFloor)
      ) {
        continue;
      }
      for (const dir of [1, -1]) {
        const dx = (-nx + tx * dir) * Math.SQRT1_2;
        const dn = (-nn + tn * dir) * Math.SQRT1_2;
        const angle = Math.atan2(dx, dn);
        for (const hz of [60, 120]) {
          const dist = RUN_SPEED / hz;
          if (nav.moveFloor(sx, sn, sx + dx * dist, sn + dn * dist, startFloor) !== undefined) {
            continue;
          }
          tested += 1;
          let x = sx;
          let north = sn;
          let floor = startFloor;
          for (let step = 0; step < hz; step++) {
            const res = nav.resolveSlidingStep(x, north, floor, angle, dist);
            if (!res || res.moved <= 1e-4) {
              assert.equal(
                hasWalkableForwardAngle(x, north, floor, angle, dist),
                false,
                `rotatedObbs[${oi}] face ${fi} dir ${dir} false-stalled at ${hz}Hz step ${step} (moved=${res?.moved ?? 'null'})`,
              );
              break;
            }
            assert.ok(
              res.moved <= dist + 1e-9,
              `rotatedObbs[${oi}] step exceeded requested distance: ${res.moved} > ${dist}`,
            );
            assert.notEqual(
              nav.moveFloor(x, north, res.x, res.north, floor),
              undefined,
              `rotatedObbs[${oi}] step must pass single-segment moveFloor at ${hz}Hz`,
            );
            const qx = quantizeMoveCoord(res.x);
            const qn = quantizeMoveCoord(res.north);
            const qFloor = nav.floorAt(qx, qn, res.floor);
            assert.notEqual(
              qFloor,
              undefined,
              `rotatedObbs[${oi}] quantized endpoint must remain on a valid floor`,
            );
            assert.ok(
              nav.canStand(qx, qn, qFloor),
              `rotatedObbs[${oi}] quantized endpoint must remain standable`,
            );
            x = res.x;
            north = res.north;
            floor = res.floor;
          }
        }
      }
    }
    assert.ok(tested > 0, `expected at least one oblique slide trial on rotatedObbs[${oi}]`);
  }

  // 2. 200-trial rotated OBB multi-face continuous 1.0s benchmark achieves 0% false stalls at 60Hz and 120Hz
  for (const hz of [60, 120]) {
    const dist = RUN_SPEED / hz;
    let trials = 0;
    let falseStalls = 0;
    for (let oi = 0; oi < rotatedObbs.length && trials < 200; oi++) {
      const { cx, cn, yLow, yHigh, faces } = obbFaces(rotatedObbs[oi]);
      for (let fi = 0; fi < faces.length && trials < 200; fi++) {
        const { nx, nn, tx, tn, half } = faces[fi];
        const offset = half + 0.33 + 0.02;
        const sx = cx + nx * offset;
        const sn = cn + nn * offset;
        const startFloor = nav.floorAt(sx, sn, yLow);
        if (
          startFloor === undefined ||
          startFloor + 1.76 <= yLow ||
          startFloor + 0.18 >= yHigh ||
          !nav.canStand(sx, sn, startFloor)
        ) {
          continue;
        }
        for (const dir of [1, -1]) {
          if (trials >= 200) break;
          const dx = (-nx + tx * dir) * Math.SQRT1_2;
          const dn = (-nn + tn * dir) * Math.SQRT1_2;
          if (nav.moveFloor(sx, sn, sx + dx * dist, sn + dn * dist, startFloor) !== undefined) {
            continue;
          }
          trials += 1;
          const angle = Math.atan2(dx, dn);
          let x = sx;
          let north = sn;
          let floor = startFloor;
          for (let step = 0; step < hz; step++) {
            const res = nav.resolveSlidingStep(x, north, floor, angle, dist);
            if (!res || res.moved <= 1e-4) {
              if (hasWalkableForwardAngle(x, north, floor, angle, dist)) {
                falseStalls += 1;
              }
              break;
            }
            assert.ok(res.moved <= dist + 1e-9);
            assert.notEqual(
              nav.moveFloor(x, north, res.x, res.north, floor),
              undefined,
              `200-trial rotated OBB slide must pass single-segment moveFloor at ${hz}Hz`,
            );
            x = res.x;
            north = res.north;
            floor = res.floor;
          }
        }
      }
    }
    assert.equal(trials, 200, `expected 200 rotated OBB trials at ${hz}Hz`);
    assert.equal(
      falseStalls,
      0,
      `${hz}Hz 200-trial rotated OBB false stall count must be 0, got ${falseStalls}`,
    );
  }
});

test('resolveSlidingStep sub-steps large distances, caps sub-step count, clamps contacts via binary search, and stays within server MAX_CREDIT', () => {
  // 1. Sub-step count splits distances > 0.04m and caps pathological inputs at 32 sub-steps
  {
    let callCount = 0;
    const mockMove = () => {
      callCount += 1;
      return 0;
    };
    const resNormal = resolveSlidingStep(0, 0, 0, 0, 0.2, mockMove);
    assert.ok(resNormal);
    assert.equal(callCount, 5, '0.2m distance should split into 5 sub-steps of 0.04m');
    assert.ok(Math.abs(resNormal.north - 0.2) < 1e-9);
    assert.ok(Math.abs(resNormal.moved - 0.2) < 1e-9);

    callCount = 0;
    const resCapped = resolveSlidingStep(0, 0, 0, 0, 100, mockMove);
    assert.ok(resCapped);
    assert.equal(callCount, 32, 'pathological distance must be capped at 32 sub-steps');
    assert.ok(Math.abs(resCapped.north - 100) < 1e-9);
    assert.ok(Math.abs(resCapped.moved - 100) < 1e-9);
  }

  // 2. Binary-search contact clamping advances to within 0.01m of Marigold Bridge rail across 120Hz..5Hz
  {
    const nav = createNavigation(district);
    for (const hz of [120, 60, 30, 10, 5]) {
      let x = 0;
      let north = 10;
      let floor = nav.floorAt(x, north, 0);
      const dt = 1 / hz;
      const steps = Math.round(2.0 * hz);
      for (let i = 0; i < steps; i++) {
        const res = nav.resolveSlidingStep(x, north, floor, Math.PI / 2, dt * RUN_SPEED);
        if (res) {
          x = res.x;
          north = res.north;
          floor = res.floor;
        }
      }
      const gap = 3.87 - x;
      assert.ok(
        gap >= -1e-6 && gap < 0.01,
        `Marigold Bridge rail standoff gap at ${hz}Hz must be < 0.01m, got ${gap.toFixed(6)}m (x=${x.toFixed(6)})`,
      );
    }
  }

  // 3. Single clamped frame step (plus a full outbound batch) at RUN_SPEED stays within derived MAX_CREDIT and passes moveFloor
  {
    const nav = createNavigation(district);
    const [sx, sn] = spawns[0];
    const sf = nav.floorAt(sx, sn, 0);
    const frameDist = MAX_FRAME_STEP_SECONDS * RUN_SPEED;
    const res = nav.resolveSlidingStep(sx, sn, sf, 0, frameDist);
    assert.ok(res, 'clamped frame run step from spawn 0 must succeed');
    const displacement = Math.hypot(res.x - sx, res.north - sn);
    assert.ok(
      displacement <= MAX_CREDIT,
      `displacement ${displacement} must stay within MAX_CREDIT ${MAX_CREDIT}`,
    );
    const worstCaseBatchedRun = (MOVE_SEND_INTERVAL_MS / 1000 + MAX_FRAME_STEP_SECONDS) * RUN_SPEED;
    assert.ok(
      worstCaseBatchedRun < MAX_CREDIT,
      `batched + clamped run distance ${worstCaseBatchedRun} must stay strictly below MAX_CREDIT ${MAX_CREDIT}`,
    );
    assert.notEqual(
      nav.moveFloor(sx, sn, res.x, res.north, sf),
      undefined,
      'server moveFloor validation must accept the resolved clamped frame step',
    );
  }

  // 4. 60Hz vs 120Hz trajectory divergence stays under 0.05m on critical corner spawns (Spawn 2 @ 2.56 rad, Spawn 19 @ 1.77 rad)
  {
    const nav = createNavigation(district);
    const sim = (sx, sn, sf, angle, hz) => {
      let x = sx;
      let north = sn;
      let floor = sf;
      const dt = 1 / hz;
      const steps = Math.round(2.0 * hz);
      for (let i = 0; i < steps; i++) {
        const res = nav.resolveSlidingStep(x, north, floor, angle, dt * RUN_SPEED);
        if (res) {
          x = res.x;
          north = res.north;
          floor = res.floor;
        }
      }
      return { x, north };
    };

    for (const [spawnIdx, angle] of [
      [2, 0.2 + 3 * (Math.PI / 4)],
      [19, 0.2 + 2 * (Math.PI / 4)],
    ]) {
      const [sx, sn] = spawns[spawnIdx];
      const sf = nav.floorAt(sx, sn, 0);
      const r60 = sim(sx, sn, sf, angle, 60);
      const r120 = sim(sx, sn, sf, angle, 120);
      const drift = Math.hypot(r60.x - r120.x, r60.north - r120.north);
      assert.ok(
        drift < 0.05,
        `Spawn ${spawnIdx} (angle ${angle.toFixed(2)}) 60Hz vs 120Hz drift must be < 0.05m, got ${drift.toFixed(4)}m`,
      );
    }
  }
});

test('CSR spatial index matches brute-force reference for floor, footing, sliding, and camera clipping across district.json', () => {
  const nav = createNavigation(district);
  const ref = createReferenceNavigation(district);

  assert.equal(nav.isIndexed(), false, 'fresh navigation instance must stay unindexed');

  const probes = [];
  for (const [x, n] of spawns) probes.push([x, n, 0]);
  for (const spot of spots) probes.push([spot.x, spot.north, spot.floor]);
  for (let i = 0; i < district.walks.length; i += 20) {
    const w = district.walks[i];
    const h = (w[5] + (w[6] ?? w[5])) * 0.5;
    probes.push([(w[1] + w[2]) * 0.5, (w[3] + w[4]) * 0.5, h]);
    probes.push([w[1] + 0.15, (w[3] + w[4]) * 0.5, h]);
  }
  for (let q = 0; q < district.quads.length; q += 40) {
    const quad = district.quads[q];
    const cx = (quad[1] + quad[3] + quad[5] + quad[7]) * 0.25;
    const cn = (quad[2] + quad[4] + quad[6] + quad[8]) * 0.25;
    const h = (quad[9] + (quad[10] ?? quad[9])) * 0.5;
    probes.push([cx, cn, h]);
  }
  // Stacked-level east switchback and out-of-bounds probes
  probes.push(
    [51.15, 41.8, -3.6],
    [51.15, 41.8, 1.8],
    [53.69, 46.3, 0.45],
    [-1e5, -1e5, 0],
    [1e5, 1e5, 0],
  );

  for (const [x, n, hint] of probes) {
    const actualRegion = nav.regionAt(x, n, hint);
    const expectedRegion = ref.regionAt(x, n, hint);
    assert.equal(
      actualRegion?.[0],
      expectedRegion?.[0],
      `regionAt mismatch at (${x}, ${n}, ${hint})`,
    );

    const actualFloor = nav.floorAt(x, n, hint);
    const expectedFloor = ref.floorAt(x, n, hint);
    if (expectedFloor === undefined) {
      assert.equal(actualFloor, undefined, `floorAt mismatch at (${x}, ${n}, ${hint})`);
    } else {
      assert.ok(
        Math.abs(actualFloor - expectedFloor) < 1e-9,
        `floorAt mismatch at (${x}, ${n}, ${hint}): ${actualFloor} vs ${expectedFloor}`,
      );
    }

    assert.equal(
      nav.canStand(x, n),
      ref.canStand(x, n),
      `canStand(implicit) mismatch at (${x}, ${n})`,
    );
    assert.equal(
      nav.canStand(x, n, hint),
      ref.canStand(x, n, hint),
      `canStand(explicit) mismatch at (${x}, ${n}, ${hint})`,
    );
  }

  assert.equal(nav.isIndexed(), true, 'spatial queries must build the CSR index');

  // Verify resolveSlidingStep parity across spawns, spots, and obstacle-adjacent points
  const slideAngles = [0, Math.PI / 4, Math.PI / 2, -Math.PI / 3];
  for (const [x, n, hint] of probes.slice(0, 40)) {
    const f = nav.floorAt(x, n, hint);
    if (f === undefined || !nav.canStand(x, n, f)) continue;
    for (const angle of slideAngles) {
      // Standalone resolveSlidingStep with CSR moveFloor must match brute-force reference identically
      const standaloneActual = resolveSlidingStep(x, n, f, angle, 0.9, nav.moveFloor);
      const expected = ref.resolveSlidingStep(x, n, f, angle, 0.9);
      if (expected === null) {
        assert.equal(
          standaloneActual,
          null,
          `standalone resolveSlidingStep should block at (${x}, ${n}, ${f})`,
        );
      } else {
        assert.ok(
          standaloneActual,
          `standalone resolveSlidingStep should succeed at (${x}, ${n}, ${f})`,
        );
        assert.ok(Math.abs(standaloneActual.x - expected.x) < 1e-9);
        assert.ok(Math.abs(standaloneActual.north - expected.north) < 1e-9);
        assert.ok(Math.abs(standaloneActual.floor - expected.floor) < 1e-9);
        assert.ok(Math.abs(standaloneActual.moved - expected.moved) < 1e-9);
      }

      // Analytical CSR nav.resolveSlidingStep must always return a single-segment move accepted by brute-force moveFloor
      const analytical = nav.resolveSlidingStep(x, n, f, angle, 0.9);
      if (analytical !== null) {
        assert.ok(
          analytical.moved <= 0.9 + 1e-9,
          `analytical moved ${analytical.moved} must not exceed distance 0.9`,
        );
        assert.notEqual(
          ref.moveFloor(x, n, analytical.x, analytical.north, f),
          undefined,
          `brute-force ref.moveFloor must accept analytical slide at (${x}, ${n}, ${f})`,
        );
      }
    }
  }

  // Verify clipCameraSegment parity across boxes, OBBs, circles, and open plaza sightlines
  const cameraSegments = [
    [0, 30, 1.6, 0, 46, 1.6],
    [0, 74, 2.5, 0, 89, 2.5],
    [-10, 80, 3.0, 10, 80, 3.0],
  ];
  const boxes = district.boxes ?? [];
  for (let i = 0; i < boxes.length; i += Math.max(1, Math.floor(boxes.length / 25))) {
    const b = boxes[i];
    const cx = (b[0] + b[1]) * 0.5;
    const cn = (b[2] + b[3]) * 0.5;
    const cy = (b[4] + b[5]) * 0.5;
    cameraSegments.push([cx - 2.5, cn, cy, cx + 2.5, cn, cy]);
    cameraSegments.push([cx, cn - 2.5, b[5] + 0.4, cx, cn + 2.5, b[5] + 0.4]);
  }
  const obbs = district.obbs ?? [];
  for (let i = 0; i < obbs.length; i += Math.max(1, Math.floor(obbs.length / 25))) {
    const o = obbs[i];
    const cy = (o[6] + o[7]) * 0.5;
    cameraSegments.push([o[0] - 2.5, o[1] - 2.5, cy, o[0] + 2.5, o[1] + 2.5, cy]);
  }
  const circles = district.circles ?? [];
  for (let i = 0; i < circles.length; i += Math.max(1, Math.floor(circles.length / 20))) {
    const c = circles[i];
    const cy = (c[3] + c[4]) * 0.5;
    cameraSegments.push([c[0] - 2.0, c[1], cy, c[0] + 2.0, c[1], cy]);
  }

  for (const [x0, n0, y0, x1, n1, y1] of cameraSegments) {
    const actual = nav.clipCameraSegment(x0, n0, y0, x1, n1, y1);
    const expected = ref.clipCameraSegment(x0, n0, y0, x1, n1, y1);
    assert.ok(
      Math.abs(actual - expected) < 1e-9,
      `clipCameraSegment mismatch for (${x0},${n0},${y0})->(${x1},${n1},${y1}): ${actual} vs ${expected}`,
    );
  }

  // setDistrict clears CSR buffers and resets lazy indexing state cleanly
  nav.setDistrict({});
  assert.equal(nav.isIndexed(), false);
  assert.equal(nav.clipCameraSegment(0, 74, 2.5, 0, 89, 2.5), 1);
  assert.equal(nav.isIndexed(), true);
  assert.equal(nav.floorAt(0, 74, 0.9), undefined);
});

test('CSR spatial index skips degenerate inverted-bounds primitives identically across count and fill passes', () => {
  const nav = createNavigation({
    walks: [
      ['Valid Deck', 0, 8, 0, 8, 0],
      ['Inverted X', 6, 2, 0, 4, 0],
      ['Inverted N', 0, 4, 6, 2, 0],
      ['NaN Walk', Number.NaN, 4, 0, 4, 0],
    ],
    quads: [],
    boxes: [
      [3.5, 4.5, 3.5, 4.5, 0, 2.5],
      [6, 1, 0, 2, 0, 2.5], // inverted X
      [1, 2, 1, 2, 10, 0], // inverted vertical (low > high)
    ],
    obbs: [[2, 2, -2, -2, 1, 0, 0, 2.5]],
    circles: [[2, 2, -5, 0, 2.5]],
  });

  assert.equal(nav.floorAt(2, 2, 0), 0);
  assert.equal(nav.canStand(2, 2, 0), true);
  assert.equal(nav.canStand(4, 4, 0), false, 'valid box still blocks standing');
  assert.ok(nav.clipCameraSegment(2, 4, 1.0, 6, 4, 1.0) < 1, 'valid box still clips camera');

  // All-degenerate district produces empty CSR buffers without throwing
  nav.setDistrict({
    walks: [['Inverted Only', 10, 2, 0, 4, 0]],
    quads: [],
    boxes: [[5, 1, 0, 2, 0, 2]],
    obbs: [],
    circles: [],
  });
  assert.equal(nav.isIndexed(), false);
  assert.equal(nav.floorAt(4, 2, 0), undefined);
  assert.equal(nav.isIndexed(), true);
  assert.equal(nav.canStand(4, 2, 0), false);
  assert.equal(nav.clipCameraSegment(0, 0, 1, 5, 5, 1), 1);
});

test('CSR spatial index cold build indexes accurately and keeps retained heap delta below nested-object baseline', () => {
  const nav = createNavigation(district);
  assert.equal(nav.isIndexed(), false);

  if (typeof globalThis.gc === 'function') globalThis.gc();
  const heapBefore = process.memoryUsage().heapUsed;
  const floor = nav.floorAt(0, 74, 0.9);
  if (typeof globalThis.gc === 'function') globalThis.gc();
  const heapDeltaBytes = process.memoryUsage().heapUsed - heapBefore;

  assert.equal(nav.isIndexed(), true);
  assert.equal(floor, 0.9);
  assert.ok(
    heapDeltaBytes < 5 * 1024 * 1024,
    `expected CSR spatial index heapUsed delta (${(heapDeltaBytes / 1024 / 1024).toFixed(2)}MB) to stay well under the 8MB nested-object baseline`,
  );
});

test('grid-accelerated clipCameraSegment skips empty cells and height levels instead of regressing to fixed 0.12m stepping', () => {
  const cameraLosStats = { cellsVisited: 0, cellsSkipped: 0, blockedChecks: 0 };
  const nav = createNavigation(district, { cameraLosStats });
  const ref = createReferenceNavigation(district);

  // 46m open sightline along Marigold Bridge -> Central Plaza.
  const openSeg = [0, 0, 2.2, 0, 46, 0.6, 0.12];
  const openActual = nav.clipCameraSegment(...openSeg);
  const openExpected = ref.clipCameraSegment(...openSeg);
  assert.equal(openActual, openExpected);
  assert.equal(openActual, 1);
  assert.ok(
    cameraLosStats.cellsSkipped > 0,
    'expected 4m grid DDA to skip obstacle-free cells along open sightline',
  );
  assert.ok(
    cameraLosStats.blockedChecks < 40,
    `expected grid-accelerated LOS to avoid fixed 0.12m stepping (384 checks), got ${cameraLosStats.blockedChecks}`,
  );

  // High-altitude sightline above lower obstacles skips 2m height levels with no obstacle buckets.
  cameraLosStats.cellsVisited = 0;
  cameraLosStats.cellsSkipped = 0;
  cameraLosStats.blockedChecks = 0;
  const highSeg = [-10, 60, 18, 10, 96, 18, 0.12];
  const highActual = nav.clipCameraSegment(...highSeg);
  const highExpected = ref.clipCameraSegment(...highSeg);
  assert.ok(Math.abs(highActual - highExpected) < 1e-9);
  assert.ok(
    cameraLosStats.blockedChecks < 20,
    `expected high-altitude sightline to skip lower obstacle buckets, got ${cameraLosStats.blockedChecks} blocked checks`,
  );

  // Occluded sightline through a building box returns the exact same clip fraction as reference.
  cameraLosStats.cellsVisited = 0;
  cameraLosStats.cellsSkipped = 0;
  cameraLosStats.blockedChecks = 0;
  const box = district.boxes[0];
  const bx = (box[0] + box[1]) * 0.5;
  const bn = (box[2] + box[3]) * 0.5;
  const by = (box[4] + box[5]) * 0.5;
  const blockedSeg = [bx - 8, bn, by, bx + 8, bn, by, 0.12];
  const blockedActual = nav.clipCameraSegment(...blockedSeg);
  const blockedExpected = ref.clipCameraSegment(...blockedSeg);
  assert.ok(
    Math.abs(blockedActual - blockedExpected) < 1e-9,
    `occluded clipCameraSegment mismatch: ${blockedActual} vs ${blockedExpected}`,
  );
  assert.ok(blockedActual < 1, 'expected segment through building box to clip');
});

test('Plaza ofrenda shrine and curated indoor spots/events lie on standable surfaces in their target regions', () => {
  const expectedSpots = [
    ['plaza-ofrenda', 'Plaza of Memories', 'shrine', 'shrine_lanterns'],
    ['arrival-checkpoint', 'Arrival Checkpoint', 'rest', 'lanterns'],
    ['lantern-street-atelier', 'Lantern Street Shop', 'shop', 'confetti_swirl'],
    ['lantern-street-florist', 'Lantern Street Shop', 'shop', 'petal_whirl'],
    ['crown-tower-gallery', 'Crown Tower', 'shrine', 'lanterns'],
    ['west-terrace-casa-altar', 'West Terrace 1 Casa', 'shrine', 'shrine_lanterns'],
    ['east-terrace-casa-parlor', 'East Terrace 3 Casa', 'rest', 'guitar_serenade'],
  ];
  for (const [id, expectedRegion, expectedKind, expectedEvent] of expectedSpots) {
    const spot = spots.find((s) => s.id === id);
    assert.ok(spot, `Missing curated spot ${id}`);
    assert.equal(spot.kind, expectedKind, `Unexpected kind for ${id}`);
    assert.equal(spot.event, expectedEvent, `Unexpected event for ${id}`);
    assert.equal(
      canStand(spot.x, spot.north, spot.floor),
      true,
      `Spot ${id} must be standable at (${spot.x}, ${spot.north}, ${spot.floor})`,
    );
    assert.equal(
      regionAt(spot.x, spot.north, spot.floor)?.[0],
      expectedRegion,
      `Spot ${id} must lie inside ${expectedRegion}`,
    );
  }

  const expectedEvents = [
    ['evt-arrival-checkpoint', 'Arrival Checkpoint'],
    ['evt-lantern-shop-west', 'Lantern Street Shop'],
    ['evt-lantern-shop-east', 'Lantern Street Shop'],
    ['evt-crown-tower-east', 'Crown Tower'],
    ['evt-west-casa-hearth', 'West Terrace 3 Casa'],
    ['evt-east-casa-balcony', 'East Terrace 1 Casa'],
    ['evt-lantern-quarter-casa', 'Lantern Quarter Casa'],
  ];
  for (const [id, expectedRegion] of expectedEvents) {
    const ev = district.events.find((e) => e.id === id);
    assert.ok(ev, `Missing curated indoor event ${id}`);
    assert.equal(
      canStand(ev.x, ev.north, ev.floor),
      true,
      `Event ${id} must be standable at (${ev.x}, ${ev.north}, ${ev.floor})`,
    );
    assert.equal(
      regionAt(ev.x, ev.north, ev.floor)?.[0],
      expectedRegion,
      `Event ${id} must lie inside ${expectedRegion}`,
    );
  }
});

test('Estación Central stairways unlock both balcony tiers (z=7.1, z=11.1) and the clock footbridge (z=8.5)', () => {
  // Climb from West platform (z=2.7) -> West lower balcony (z=7.1) -> Clock Footbridge (z=8.5) -> East lower balcony (z=7.1) -> East upper balcony (z=11.1)
  const eastUpper = traverse(
    [
      [105.9, 100.5],
      [105.9, 101.0],
      [105.9, 109.0],
      [105.9, 110.0],
      [103.9, 110.0],
      [103.9, 117.6],
      [103.9, 120.4],
      [103.9, 122.0],
      [122.0, 122.0],
      [140.1, 122.0],
      [140.1, 123.6],
      [140.1, 126.4],
      [140.1, 133.0],
      [138.1, 133.0],
      [138.1, 134.0],
      [138.1, 141.5],
      [138.1, 142.5],
      [140.1, 142.5],
      [140.1, 110.0],
    ],
    2.7,
  );
  assertFloor(eastUpper, 11.1, 'Estación Central East upper balcony');

  // Climb from East platform (z=2.7) -> East lower balcony (z=7.1) -> Clock Footbridge (z=8.5) -> West lower balcony (z=7.1) -> West upper balcony (z=11.1)
  const westUpper = traverse(
    [
      [138.1, 107.0],
      [138.1, 107.4],
      [138.1, 115.4],
      [138.1, 116.4],
      [140.1, 116.4],
      [140.1, 117.6],
      [140.1, 120.4],
      [140.1, 122.0],
      [122.0, 122.0],
      [103.9, 122.0],
      [103.9, 123.6],
      [103.9, 126.4],
      [103.9, 133.0],
      [105.9, 133.0],
      [105.9, 134.0],
      [105.9, 141.5],
      [105.9, 142.5],
      [103.9, 142.5],
      [103.9, 110.0],
    ],
    2.7,
  );
  assertFloor(westUpper, 11.1, 'Estación Central West upper balcony');
  assertFloor(floorAt(122.0, 122.0, 8.5), 8.5, 'Estación Central clock footbridge');
  assert.equal(regionAt(122.0, 122.0, 8.5)?.[0], 'Estación Central');
  assert.equal(canStand(122.0, 122.0, 8.5), true);
});

test('hillside terrace cross-bridges connect adjacent West Hills and East Hills rows without returning to Lower City', () => {
  const routes = [
    [
      'West Hills y=45 E-W (z=7.2)',
      [
        [-63.0, 42.0],
        [-35.0, 42.0],
      ],
      7.2,
    ],
    [
      'West Hills y=123 E-W (z=7.2)',
      [
        [-101.0, 120.0],
        [-73.0, 120.0],
      ],
      7.2,
    ],
    [
      'West Hills x=-115 N-S (z=12.6)',
      [
        [-113.0, 82.0],
        [-116.1, 82.0],
        [-116.1, 121.0],
        [-113.0, 121.0],
      ],
      12.6,
    ],
    [
      'West Hills x=-77 N-S (z=12.6)',
      [
        [-75.0, 199.0],
        [-78.1, 199.0],
        [-78.1, 238.0],
        [-75.0, 238.0],
      ],
      12.6,
    ],
    [
      'West Hills x=-39 S N-S (z=12.6)',
      [
        [-37.0, 160.0],
        [-40.1, 160.0],
        [-40.1, 199.0],
        [-37.0, 199.0],
      ],
      12.6,
    ],
    [
      'West Hills x=-39 N N-S (z=18.0)',
      [
        [-37.0, 199.0],
        [-40.1, 199.0],
        [-40.1, 238.0],
        [-37.0, 238.0],
      ],
      18.0,
    ],
    [
      'West Hills y=201 E-W (z=18.0)',
      [
        [-63.0, 198.0],
        [-35.0, 198.0],
      ],
      18.0,
    ],
    [
      'West Hills y=240 E-W (z=12.6)',
      [
        [-63.0, 237.0],
        [-35.0, 237.0],
      ],
      12.6,
    ],
    [
      'East Hills x=39 S N-S (z=12.6)',
      [
        [41.0, 160.0],
        [37.9, 160.0],
        [37.9, 199.0],
        [41.0, 199.0],
      ],
      12.6,
    ],
    [
      'East Hills x=39 N N-S (z=18.0)',
      [
        [41.0, 199.0],
        [37.9, 199.0],
        [37.9, 238.0],
        [41.0, 238.0],
      ],
      18.0,
    ],
    [
      'East Hills x=77 N-S (z=12.6)',
      [
        [79.0, 199.0],
        [75.9, 199.0],
        [75.9, 238.0],
        [79.0, 238.0],
      ],
      12.6,
    ],
    [
      'East Hills y=201 E-W (z=12.6)',
      [
        [53.0, 198.0],
        [80.0, 198.0],
      ],
      12.6,
    ],
    [
      'East Hills y=240 E-W (z=18.0)',
      [
        [53.0, 237.0],
        [83.0, 237.0],
      ],
      18.0,
    ],
  ];
  for (const [label, waypoints, expectedZ] of routes) {
    const endZ = traverse(waypoints, expectedZ);
    assertFloor(endZ, expectedZ, label);
    for (const [x, north] of waypoints) {
      assert.notEqual(
        regionAt(x, north, expectedZ)?.[0],
        'Lower City',
        `${label} must stay above Lower City at (${x}, ${north})`,
      );
    }
  }
});

test('all 12 West Hills and East Hills terrace tier regions contain interactive content (zero empty tiers)', () => {
  const hillWalks = district.walks.filter((w) => /^(West|East) Hills · Terrace \d+$/.test(w[0]));
  const byRegion = new Map();
  for (const w of hillWalks) {
    if (!byRegion.has(w[0])) byRegion.set(w[0], []);
    byRegion.get(w[0]).push(w);
  }
  assert.equal(
    byRegion.size,
    12,
    `expected 12 hillside terrace tier regions, got ${byRegion.size}`,
  );

  const matchesRegion = (ws, item) =>
    ws.some(
      (w) =>
        item.x >= w[1] - 1 &&
        item.x <= w[2] + 1 &&
        item.north >= w[3] - 1 &&
        item.north <= w[4] + 1 &&
        Math.abs(item.floor - w[5]) < 0.5,
    );

  const emptyTiers = [];
  for (const [region, ws] of byRegion.entries()) {
    const spotCount = district.spots.filter((s) => matchesRegion(ws, s)).length;
    const benchCount = district.benches.filter((b) => matchesRegion(ws, b)).length;
    const eventCount = district.events.filter((e) => matchesRegion(ws, e)).length;
    if (spotCount + benchCount + eventCount === 0) {
      emptyTiers.push(region);
    }
  }
  assert.deepEqual(
    emptyTiers,
    [],
    `Expected zero empty hillside tier regions, found: ${emptyTiers.join(', ')}`,
  );
});

test('Estación Central upper balconies (z=7.1, z=11.1) and all 3 bridged upper terrace Casa rows hold reachable interactive content without doorway obstruction', () => {
  // 1. Both Estación Central upper tiers (z=7.1 and z=11.1) contain events and runtime benches (and z=11.1 has a vantage spot)
  const stationBalconyTiers = [
    {
      z: 7.1,
      eventIds: ['evt-station-balcony-w-t2', 'evt-station-balcony-e-t2'],
      benchIds: ['station-balcony-w-t2-bench', 'station-balcony-e-t2-bench'],
    },
    {
      z: 11.1,
      eventIds: ['evt-station-balcony-w-t3', 'evt-station-balcony-e-t3'],
      benchIds: ['station-balcony-w-t3-bench', 'station-balcony-e-t3-bench'],
      spotId: 'station-upper-balcony',
    },
  ];
  for (const tier of stationBalconyTiers) {
    for (const id of tier.eventIds) {
      const ev = district.events.find((e) => e.id === id);
      assert.ok(ev, `missing event ${id}`);
      assert.ok(canStand(ev.x, ev.north, ev.floor), `event ${id} must be standable`);
      assert.equal(regionAt(ev.x, ev.north, ev.floor)?.[0], 'Estación Central');
      assert.ok(Math.abs(ev.floor - tier.z) < 0.05);
    }
    for (const id of tier.benchIds) {
      const bench = district.benches.find((b) => b.id === id && b.runtime);
      assert.ok(bench, `missing runtime bench ${id}`);
      assert.equal(
        canStand(bench.x, bench.north, bench.floor),
        false,
        `runtime bench ${id} must carry its own derived collider`,
      );
      assert.ok(
        [
          [0.9, 0],
          [-0.9, 0],
          [0, 0.9],
          [0, -0.9],
        ].some(([dx, dn]) => canStand(bench.x + dx, bench.north + dn, bench.floor)),
        `runtime bench ${id} must have a standable approach point`,
      );
      assert.equal(regionAt(bench.x, bench.north, bench.floor)?.[0], 'Estación Central');
      assert.ok(Math.abs(bench.floor - tier.z) < 0.05);
    }
    if (tier.spotId) {
      const spot = district.spots.find((s) => s.id === tier.spotId);
      assert.ok(spot, `missing vantage spot ${tier.spotId}`);
      assert.ok(canStand(spot.x, spot.north, spot.floor), `spot ${tier.spotId} must be standable`);
      assert.equal(regionAt(spot.x, spot.north, spot.floor)?.[0], 'Estación Central');
      assert.ok(Math.abs(spot.floor - tier.z) < 0.05);
    }
  }

  // 2. All 3 bridged upper terrace Casa rows have unobstructed doorway entry from their adjacent terrace into the furnished anchor room
  const casaAnchors = [
    {
      region: 'East Terrace 4 Casa',
      floor: 12.6,
      terraceStart: [47.11, 199.0],
      roomCenter: [47.11, 203.2],
      eventId: 'evt-casa-e4-hearth',
      benchId: 'casa-e4-hearth-bench',
      spotId: 'casa-e4-hearth',
      overlayId: 'casa-hearth-e4',
    },
    {
      region: 'West Terrace 5 Casa',
      floor: 18.0,
      terraceStart: [-30.89, 199.0],
      roomCenter: [-30.89, 203.2],
      eventId: 'evt-casa-w5-lantern',
      benchId: 'casa-w5-parlor-bench',
      spotId: 'casa-w5-parlor',
      overlayId: 'casa-hearth-w5',
    },
    {
      region: 'East Terrace 5 Casa',
      floor: 18.0,
      terraceStart: [47.11, 238.0],
      roomCenter: [47.11, 242.2],
      eventId: 'evt-casa-e5-candles',
      benchId: 'casa-e5-study-bench',
      spotId: 'casa-e5-study',
      overlayId: 'casa-hearth-e5',
    },
    {
      region: 'Camino de las Linternas Casa',
      floor: 8.3909,
      terraceStart: [179.87, 241.41],
      roomCenter: [184.62, 241.48],
      eventId: 'evt-casa-linternas-hearth',
      benchId: 'casa-linternas-hearth-bench',
      spotId: 'casa-linternas-hearth',
      overlayId: 'casa-hearth-linternas',
    },
    {
      region: 'Mirador del Acantilado Norte Casa',
      floor: 10.5295,
      terraceStart: [-139.94, 291.82],
      roomCenter: [-136.53, 288.52],
      eventId: 'evt-casa-acantilado-n-hearth',
      benchId: 'casa-acantilado-n-bench',
      spotId: 'casa-acantilado-n-hearth',
      overlayId: 'casa-hearth-acantilado-n',
    },
    {
      region: 'Arco de las Estrellas Este Casa',
      floor: 11.9808,
      terraceStart: [149.18, 397.83],
      roomCenter: [150.4, 393.24],
      eventId: 'evt-casa-arco-e-hearth',
      benchId: 'casa-arco-e-hearth-bench',
      spotId: 'casa-arco-e-hearth',
      overlayId: 'casa-hearth-arco-e',
    },
    {
      region: 'Callejón del Reloj Casa',
      floor: 3.0441,
      terraceStart: [183.35, 123.03],
      roomCenter: [183.96, 118.32],
      eventId: 'evt-casa-reloj-hearth',
      benchId: 'casa-reloj-hearth-bench',
      spotId: 'casa-reloj-hearth',
      overlayId: 'casa-hearth-reloj',
    },
    {
      region: 'West Terrace 6 Casa',
      floor: 23.4,
      terraceStart: [-30.89, 199.0],
      roomCenter: [-30.89, 203.2],
      eventId: 'evt-casa-w6-hearth',
      benchId: 'casa-w6-hearth-bench',
      spotId: 'casa-w6-hearth',
      overlayId: 'casa-hearth-w6',
    },
    {
      region: 'East Terrace 6 Casa',
      floor: 23.4,
      terraceStart: [47.11, 238.0],
      roomCenter: [47.11, 242.2],
      eventId: 'evt-casa-e6-hearth',
      benchId: 'casa-e6-hearth-bench',
      spotId: 'casa-e6-hearth',
      overlayId: 'casa-hearth-e6',
    },
    {
      region: 'West Terrace 2 Casa',
      floor: 1.8,
      terraceStart: [-36.05, 160.2],
      roomCenter: [-36.05, 164.15],
      eventId: 'evt-casa-w2-hearth',
      benchId: 'casa-w2-hearth-bench',
      spotId: 'casa-w2-hearth',
      overlayId: 'casa-hearth-w2',
    },
    {
      region: 'East Terrace 2 Casa',
      floor: 1.8,
      terraceStart: [85.11, 199.2],
      roomCenter: [85.11, 203.15],
      eventId: 'evt-casa-e2-hearth',
      benchId: 'casa-e2-hearth-bench',
      spotId: 'casa-e2-hearth',
      overlayId: 'casa-hearth-e2',
    },
    {
      region: 'Sendero de los Alebrijes Casa',
      floor: 8.8473,
      terraceStart: [-120.89, 245.73],
      roomCenter: [-125.61, 245.2],
      eventId: 'evt-casa-alebrijes-hearth',
      benchId: 'casa-alebrijes-hearth-bench',
      spotId: 'casa-alebrijes-hearth',
      overlayId: 'casa-hearth-alebrijes',
    },
    {
      region: 'Camino del Panteón Casa',
      floor: 10.3731,
      terraceStart: [-0.36, 228.04],
      roomCenter: [-5.01, 229.04],
      eventId: 'evt-casa-panteon-hearth',
      benchId: 'casa-panteon-hearth-bench',
      spotId: 'casa-panteon-hearth',
      overlayId: 'casa-hearth-panteon',
    },
  ];

  for (const anchor of casaAnchors) {
    // Walk from the bridged terrace straight through the South doorway into the anchor room center
    let curX = anchor.terraceStart[0];
    let curN = anchor.terraceStart[1];
    let curF = anchor.floor;
    const steps = 20;
    for (let i = 1; i <= steps; i++) {
      const nx =
        anchor.terraceStart[0] + (anchor.roomCenter[0] - anchor.terraceStart[0]) * (i / steps);
      const nn =
        anchor.terraceStart[1] + (anchor.roomCenter[1] - anchor.terraceStart[1]) * (i / steps);
      const nextF = moveFloor(curX, curN, nx, nn, curF);
      assert.ok(
        nextF !== null && canStand(nx, nn, nextF),
        `${anchor.region} doorway entry blocked at (${nx.toFixed(2)}, ${nn.toFixed(2)}, ${curF})`,
      );
      curX = nx;
      curN = nn;
      curF = nextF;
    }
    assert.equal(regionAt(curX, curN, curF)?.[0], anchor.region);

    const ev = district.events.find((e) => e.id === anchor.eventId);
    const bench = district.benches.find((b) => b.id === anchor.benchId && b.runtime);
    const spot = district.spots.find((s) => s.id === anchor.spotId);
    const overlay = district.overlays.find(
      (o) => o.id === anchor.overlayId && o.kind === 'casa-hearth',
    );
    assert.ok(ev && bench && spot && overlay, `incomplete anchor set for ${anchor.region}`);
    for (const [label, item] of [
      ['event', ev],
      ['bench', bench],
      ['spot', spot],
      ['overlay', overlay],
    ]) {
      const solid = label === 'bench' || label === 'overlay';
      assert.ok(
        Math.abs(item.floor - anchor.floor) < 0.005,
        `${anchor.region} ${label} (${item.id}) floor ${item.floor} must match room floor ${anchor.floor}`,
      );
      const checkFloor = label === 'event' ? anchor.floor : item.floor;
      assert.equal(
        canStand(item.x, item.north, checkFloor),
        !solid,
        solid
          ? `${anchor.region} ${label} (${item.id}) must carry a derived solid collider`
          : `${anchor.region} ${label} (${item.id}) must sit inside walkable room bounds`,
      );
      assert.equal(
        regionAt(item.x, item.north, checkFloor)?.[0],
        anchor.region,
        `${anchor.region} ${label} (${item.id}) must resolve inside ${anchor.region}`,
      );
    }
  }
});

test('Terrace 6 summit skywalks allow continuous walking from n=158 to n=240.15 at y=23.4 with zero corridor collisions', () => {
  const skywalks = [
    {
      id: 'bridge-west-x34-s-t6',
      region: 'West Hills · Terrace 6',
      x0: -36.15,
      x1: -33.95,
      n0: 158.5,
      n1: 199.05,
      floor: 23.4,
    },
    {
      id: 'bridge-west-x34-n-t6',
      region: 'West Hills · Terrace 6',
      x0: -36.15,
      x1: -33.95,
      n0: 199.05,
      n1: 239.6,
      floor: 23.4,
    },
    {
      id: 'bridge-east-x44-s-t6',
      region: 'East Hills · Terrace 6',
      x0: 41.85,
      x1: 44.05,
      n0: 160.05,
      n1: 199.05,
      floor: 23.4,
    },
    {
      id: 'bridge-east-x44-n-t6',
      region: 'East Hills · Terrace 6',
      x0: 41.85,
      x1: 44.05,
      n0: 199.05,
      n1: 239.6,
      floor: 23.4,
    },
  ];

  // 1. Corridor clearance checks: 0 box, 0 OBB, and 0 circle collisions at z=23.1..26.0 m
  const zMin = 23.1;
  const zMax = 26.0;
  for (const sw of skywalks) {
    const ov = district.overlays.find((o) => o.id === sw.id && o.kind === 'terrace-bridge');
    assert.ok(ov, `missing Terrace 6 skywalk overlay ${sw.id}`);
    const derived = deriveOverlayColliders([ov]);
    assert.equal(derived.boxes.length, 0, `${sw.id} must emit 0 box colliders`);
    assert.equal(derived.obbs.length, 0, `${sw.id} must emit 0 OBB colliders`);
    assert.equal(derived.circles.length, 0, `${sw.id} must emit 0 circle colliders`);

    const boxHits = district.boxes.filter(
      ([bx0, bx1, bn0, bn1, bz0, bz1]) =>
        bx1 > sw.x0 && bx0 < sw.x1 && bn1 > sw.n0 && bn0 < sw.n1 && bz1 > zMin && bz0 < zMax,
    );
    assert.equal(boxHits.length, 0, `${sw.id} corridor must have 0 box collisions`);

    const obbHits = district.obbs.filter(([cx, cn, hw, hd, c, s, oz0, oz1]) => {
      if (oz1 <= zMin || oz0 >= zMax) return false;
      const rx = Math.abs(c) * hw + Math.abs(s) * hd;
      const rn = Math.abs(s) * hw + Math.abs(c) * hd;
      return cx + rx > sw.x0 && cx - rx < sw.x1 && cn + rn > sw.n0 && cn - rn < sw.n1;
    });
    assert.equal(obbHits.length, 0, `${sw.id} corridor must have 0 OBB collisions`);

    const circleHits = district.circles.filter(([cx, cn, r, cz0, cz1]) => {
      if (cz1 <= zMin || cz0 >= zMax) return false;
      return cx + r > sw.x0 && cx - r < sw.x1 && cn + r > sw.n0 && cn - r < sw.n1;
    });
    assert.equal(circleHits.length, 0, `${sw.id} corridor must have 0 circle collisions`);
  }

  // 2. Continuous walk from southern balcony (n=158..162.15) to northern balcony (n=236..240.15) at y=23.4 m on both West and East Terrace 6
  const promenades = [
    {
      label: 'West Terrace 6',
      region: 'West Hills · Terrace 6',
      waypoints: [
        [-31.0, 158.5],
        [-31.0, 159.5],
        [-35.05, 159.5],
        [-35.05, 238.0],
        [-31.0, 238.0],
      ],
    },
    {
      label: 'East Terrace 6',
      region: 'East Hills · Terrace 6',
      waypoints: [
        [47.0, 158.5],
        [47.0, 159.5],
        [42.95, 159.5],
        [42.95, 236.5],
        [47.0, 236.5],
        [47.0, 238.0],
      ],
    },
  ];

  for (const prom of promenades) {
    let [curX, curN] = prom.waypoints[0];
    let curF = 23.4;
    assert.ok(canStand(curX, curN, curF), `${prom.label} start must be standable`);
    for (let w = 1; w < prom.waypoints.length; w++) {
      const [tx, tn] = prom.waypoints[w];
      const dist = Math.hypot(tx - curX, tn - curN);
      const steps = Math.max(1, Math.ceil(dist / 0.5));
      for (let i = 1; i <= steps; i++) {
        const nx = curX + ((tx - curX) * i) / steps;
        const nn = curN + ((tn - curN) * i) / steps;
        const nextF = moveFloor(curX, curN, nx, nn, curF);
        assert.ok(
          Number.isFinite(nextF) && canStand(nx, nn, nextF),
          `${prom.label} walk blocked at (${nx.toFixed(2)}, ${nn.toFixed(2)}, ${curF})`,
        );
        assert.ok(
          Math.abs(nextF - 23.4) < 1e-4,
          `${prom.label} must remain at y=23.4 without descending stairs, got ${nextF}`,
        );
        assert.equal(
          regionAt(nx, nn, nextF)?.[0],
          prom.region,
          `${prom.label} step at (${nx.toFixed(2)}, ${nn.toFixed(2)}) must stay on ${prom.region}`,
        );
        curX = nx;
        curN = nn;
        curF = nextF;
      }
    }
    assert.equal(
      curN,
      238.0,
      `${prom.label} must reach northern Terrace 6 balcony (n=236..240.15)`,
    );
  }
});

test('lower-terrace, mid-tier, and East Terrace 6 south summit skywalks have zero corridor collisions and continuous walkability', () => {
  const newSkywalks = [
    {
      id: 'bridge-east-x44-south-t6',
      region: 'East Hills · Terrace 6',
      floor: 23.4,
      waypoints: [
        [47.0, 42.0],
        [42.95, 42.0],
        [42.95, 160.0],
        [47.0, 160.0],
      ],
    },
    {
      id: 'bridge-west-y45-t2',
      region: 'West Hills · Terrace 2',
      floor: 1.8,
      waypoints: [
        [-68.0, 43.2],
        [-66.4, 43.2],
        [-66.4, 42.05],
        [-38.75, 42.05],
        [-38.75, 43.2],
      ],
    },
    {
      id: 'bridge-west-y123-t2',
      region: 'West Hills · Terrace 2',
      floor: 1.8,
      waypoints: [
        [-106.0, 121.2],
        [-104.4, 121.2],
        [-104.4, 120.05],
        [-76.75, 120.05],
        [-76.75, 121.2],
        [-73.0, 121.2],
      ],
    },
    {
      id: 'bridge-west-y201-t2',
      region: 'West Hills · Terrace 2',
      floor: 1.8,
      waypoints: [
        [-68.0, 199.2],
        [-66.4, 199.2],
        [-66.4, 198.05],
        [-38.75, 198.05],
        [-38.75, 199.2],
        [-35.0, 199.2],
      ],
    },
    {
      id: 'bridge-west-x39-s-t2',
      region: 'West Hills · Terrace 2',
      floor: 1.8,
      waypoints: [
        [-35.0, 160.2],
        [-40.1, 160.2],
        [-40.1, 199.2],
        [-35.0, 199.2],
      ],
    },
    {
      id: 'bridge-west-y240-t2',
      region: 'West Hills · Terrace 2',
      floor: 1.8,
      waypoints: [
        [-68.0, 238.2],
        [-66.4, 238.2],
        [-66.4, 237.05],
        [-38.75, 237.05],
        [-38.75, 238.2],
        [-35.0, 238.2],
      ],
    },
    {
      id: 'bridge-east-x39-s-t2',
      region: 'East Hills · Terrace 2',
      floor: 1.8,
      waypoints: [
        [39.25, 160.2],
        [37.9, 160.2],
        [37.9, 199.2],
        [43.0, 199.2],
      ],
    },
    {
      id: 'bridge-east-y201-t2',
      region: 'East Hills · Terrace 2',
      floor: 1.8,
      waypoints: [
        [48.0, 199.2],
        [49.6, 199.2],
        [49.6, 198.05],
        [77.25, 198.05],
        [77.25, 199.2],
        [80.0, 199.2],
      ],
    },
    {
      id: 'bridge-east-y240-t2',
      region: 'East Hills · Terrace 2',
      floor: 1.8,
      waypoints: [
        [48.0, 238.2],
        [49.6, 238.2],
        [49.6, 237.05],
        [77.25, 237.05],
        [77.25, 238.2],
        [80.0, 238.2],
      ],
    },
    {
      id: 'bridge-east-x39-s-t3',
      region: 'East Hills · Terrace 3',
      floor: 7.2,
      waypoints: [
        [43.0, 160.2],
        [37.9, 160.2],
        [37.9, 199.2],
        [43.0, 199.2],
      ],
    },
    {
      id: 'bridge-east-y201-t3',
      region: 'East Hills · Terrace 3',
      floor: 7.2,
      waypoints: [
        [48.0, 199.2],
        [49.6, 199.2],
        [49.6, 198.05],
        [77.25, 198.05],
        [77.25, 199.2],
        [80.0, 199.2],
      ],
    },
    {
      id: 'bridge-east-y240-t3',
      region: 'East Hills · Terrace 3',
      floor: 7.2,
      waypoints: [
        [48.0, 238.2],
        [49.6, 238.2],
        [49.6, 237.05],
        [77.25, 237.05],
        [77.25, 238.2],
        [80.0, 238.2],
      ],
    },
    {
      id: 'bridge-west-x39-s-t3',
      region: 'West Hills · Terrace 3',
      floor: 7.2,
      waypoints: [
        [-35.0, 160.2],
        [-40.1, 160.2],
        [-40.1, 199.2],
        [-35.0, 199.2],
      ],
    },
    {
      id: 'bridge-west-y240-t3',
      region: 'West Hills · Terrace 3',
      floor: 7.2,
      waypoints: [
        [-68.0, 238.2],
        [-66.4, 238.2],
        [-66.4, 237.05],
        [-38.75, 237.05],
        [-38.75, 238.2],
        [-35.0, 238.2],
      ],
    },
    {
      id: 'bridge-west-y45-t5',
      region: 'West Hills · Terrace 5',
      floor: 18.0,
      waypoints: [
        [-68.0, 43.2],
        [-66.4, 43.2],
        [-66.4, 42.05],
        [-33.6, 42.05],
        [-33.6, 43.2],
        [-31.0, 43.2],
      ],
    },
    {
      id: 'bridge-west-y123-t5',
      region: 'West Hills · Terrace 5',
      floor: 18.0,
      waypoints: [
        [-106.0, 121.2],
        [-104.4, 121.2],
        [-104.4, 120.05],
        [-71.6, 120.05],
        [-71.6, 121.2],
        [-69.0, 121.2],
      ],
    },
  ];

  // 1. Every elevated hillside tier (West and East Terraces 2-6) has at least one terrace-bridge.
  for (const side of ['West', 'East']) {
    for (let tier = 2; tier <= 6; tier++) {
      const expectedFloor = -3.6 + (tier - 1) * 5.4;
      const tierBridges = district.overlays.filter(
        (o) =>
          o.kind === 'terrace-bridge' &&
          Math.abs(o.floor - expectedFloor) < 0.05 &&
          (side === 'West' ? o.x0 < 0 : o.x0 > 0),
      );
      assert.ok(
        tierBridges.length >= 1,
        `expected at least 1 terrace-bridge on ${side} Hills · Terrace ${tier}`,
      );
    }
  }

  // 2. Corridor clearance (0 box, 0 OBB, 0 circle) and continuous walkability for all 16 new skywalks.
  for (const sw of newSkywalks) {
    const ov = district.overlays.find((o) => o.id === sw.id && o.kind === 'terrace-bridge');
    assert.ok(ov, `missing terrace-bridge overlay ${sw.id}`);
    assert.equal(ov.floor, sw.floor, `${sw.id} floor must equal ${sw.floor}`);

    const derived = deriveOverlayColliders([ov]);
    assert.equal(derived.boxes.length, 0, `${sw.id} must emit 0 box colliders`);
    assert.equal(derived.obbs.length, 0, `${sw.id} must emit 0 OBB colliders`);
    assert.equal(derived.circles.length, 0, `${sw.id} must emit 0 circle colliders`);

    const zMin = ov.floor - 0.3;
    const zMax = ov.floor + 2.6;
    const boxHits = district.boxes.filter(
      ([bx0, bx1, bn0, bn1, bz0, bz1]) =>
        bx1 > ov.x0 && bx0 < ov.x1 && bn1 > ov.n0 && bn0 < ov.n1 && bz1 > zMin && bz0 < zMax,
    );
    assert.equal(boxHits.length, 0, `${sw.id} corridor must have 0 box collisions`);

    const obbHits = district.obbs.filter(([cx, cn, hw, hd, c, s, oz0, oz1]) => {
      if (oz1 <= zMin || oz0 >= zMax) return false;
      const rx = Math.abs(c) * hw + Math.abs(s) * hd;
      const rn = Math.abs(s) * hw + Math.abs(c) * hd;
      return cx + rx > ov.x0 && cx - rx < ov.x1 && cn + rn > ov.n0 && cn - rn < ov.n1;
    });
    assert.equal(obbHits.length, 0, `${sw.id} corridor must have 0 OBB collisions`);

    const circleHits = district.circles.filter(([cx, cn, r, cz0, cz1]) => {
      if (cz1 <= zMin || cz0 >= zMax) return false;
      return cx + r > ov.x0 && cx - r < ov.x1 && cn + r > ov.n0 && cn - r < ov.n1;
    });
    assert.equal(circleHits.length, 0, `${sw.id} corridor must have 0 circle collisions`);

    let [curX, curN] = sw.waypoints[0];
    let curF = sw.floor;
    assert.ok(canStand(curX, curN, curF), `${sw.id} start must be standable`);
    for (let w = 1; w < sw.waypoints.length; w++) {
      const [tx, tn] = sw.waypoints[w];
      const dist = Math.hypot(tx - curX, tn - curN);
      const steps = Math.max(1, Math.ceil(dist / 0.5));
      for (let i = 1; i <= steps; i++) {
        const nx = curX + ((tx - curX) * i) / steps;
        const nn = curN + ((tn - curN) * i) / steps;
        const nextF = moveFloor(curX, curN, nx, nn, curF);
        assert.ok(
          Number.isFinite(nextF) && canStand(nx, nn, nextF),
          `${sw.id} walk blocked at (${nx.toFixed(2)}, ${nn.toFixed(2)}, ${curF})`,
        );
        assert.ok(
          Math.abs(nextF - sw.floor) < 1e-4,
          `${sw.id} must remain at y=${sw.floor} without descending stairs, got ${nextF}`,
        );
        const reg = regionAt(nx, nn, nextF)?.[0];
        assert.ok(
          reg === sw.region || reg === 'Hillside Stair',
          `${sw.id} step at (${nx.toFixed(2)}, ${nn.toFixed(2)}) resolved unexpected region ${reg}`,
        );
        curX = nx;
        curN = nn;
        curF = nextF;
      }
    }
  }
});

test('derived runtime colliders block all 124 solid overlay prop footprints and all 38 runtime benches on both client and server', () => {
  const solidProps = [];
  for (const overlay of district.overlays) {
    if (overlay.kind === 'lantern-pavilion') {
      const r = overlay.radius > 0 ? overlay.radius : 4.0;
      for (let i = 0; i < 4; i++) {
        const a = (i * Math.PI) / 2 + Math.PI / 4;
        solidProps.push({
          label: `${overlay.id} pillar ${i}`,
          x: overlay.x + Math.cos(a) * r,
          north: overlay.north - Math.sin(a) * r,
          floor: overlay.floor,
        });
      }
    } else if (overlay.kind === 'plaza-kiosk') {
      solidProps.push({
        label: `${overlay.id} base`,
        x: overlay.x,
        north: overlay.north,
        floor: overlay.floor,
      });
    } else if (overlay.kind === 'cafe-terrace') {
      const w = overlay.width > 0 ? overlay.width : 4.8;
      const d = overlay.depth > 0 ? overlay.depth : 3.6;
      const yaw = overlay.yaw ?? 0;
      const cosY = Math.cos(yaw);
      const sinY = Math.sin(yaw);
      const toW = (lx, lz) => [
        overlay.x + lx * cosY + lz * sinY,
        overlay.north + lx * sinY - lz * cosY,
      ];
      const hw = w * 0.5;
      const hd = d * 0.5;
      for (const [lx, lz] of [
        [-hw, -hd],
        [hw, -hd],
        [hw, hd],
        [-hw, hd],
      ]) {
        const [cx, cn] = toW(lx, lz);
        solidProps.push({ label: `${overlay.id} pillar`, x: cx, north: cn, floor: overlay.floor });
      }
      for (const side of [-1, 1]) {
        const [tx, tn] = toW(side * w * 0.24, 0);
        solidProps.push({ label: `${overlay.id} table`, x: tx, north: tn, floor: overlay.floor });
      }
    } else if (overlay.kind === 'trolley-infill-station') {
      const { x0, x1, n0, n1 } = overlay.deck;
      const deckW = Math.max(1, x1 - x0);
      const deckD = Math.max(1, n1 - n0);
      const ix = Math.min(0.6, deckW * 0.12);
      const in_ = Math.min(0.6, deckD * 0.12);
      for (const px of [x0 + ix, x1 - ix]) {
        for (const pn of [n0 + in_, n1 - in_]) {
          solidProps.push({
            label: `${overlay.id} canopy`,
            x: px,
            north: pn,
            floor: overlay.floor,
          });
          solidProps.push({
            label: `${overlay.id} pier`,
            x: px,
            north: pn,
            floor: overlay.groundFloor,
          });
        }
      }
      if (overlay.towerBounds) {
        const [tx0, tx1, tn0, tn1] = overlay.towerBounds;
        for (const tx of [tx0 + 0.16, tx1 - 0.16]) {
          for (const tn of [tn0 + 0.16, tn1 - 0.16]) {
            solidProps.push({
              label: `${overlay.id} tower`,
              x: tx,
              north: tn,
              floor: overlay.groundFloor,
            });
          }
        }
      }
      for (const pier of getTrolleyInfillLandingPiers(overlay)) {
        solidProps.push({
          label: `${overlay.id} landing pier`,
          x: pier.x,
          north: pier.north,
          floor: overlay.groundFloor,
        });
      }
    } else if (overlay.kind === 'casa-hearth') {
      const yaw = overlay.yaw ?? 0;
      const cosY = Math.cos(yaw);
      const sinY = Math.sin(yaw);
      solidProps.push({
        label: `${overlay.id} hearth plinth`,
        x: overlay.x,
        north: overlay.north,
        floor: overlay.floor,
      });
      for (const sx of [-0.62, 0.62]) {
        solidProps.push({
          label: `${overlay.id} hearth jamb`,
          x: overlay.x + sx * cosY,
          north: overlay.north - sx * sinY,
          floor: overlay.floor,
        });
      }
    } else {
      // Structural overlays (station-stair, terrace-bridge) must emit zero derived colliders.
      const zero = deriveOverlayColliders([overlay]);
      assert.equal(zero.boxes.length, 0, `${overlay.id} must emit 0 boxes`);
      assert.equal(zero.obbs.length, 0, `${overlay.id} must emit 0 obbs`);
      assert.equal(zero.circles.length, 0, `${overlay.id} must emit 0 circles`);
    }
  }

  const expectedSolidProps = countSolidOverlayProps(district.overlays);
  assert.equal(
    solidProps.length,
    expectedSolidProps,
    `expected ${expectedSolidProps} solid overlay prop footprints across overlays`,
  );

  // Verify server navigation (shared/navigation.js) blocks all 124 solid overlay props.
  for (const prop of solidProps) {
    assert.equal(
      canStand(prop.x, prop.north, prop.floor),
      false,
      `server canStand must block ${prop.label} at (${prop.x}, ${prop.north}, ${prop.floor})`,
    );
  }

  // Verify server navigation blocks all 38 runtime: true benches.
  const runtimeBenches = district.benches.filter((b) => b.runtime);
  assert.equal(
    runtimeBenches.length,
    worldCounts.runtimeBenches,
    `expected ${worldCounts.runtimeBenches} runtime benches`,
  );
  for (const b of runtimeBenches) {
    assert.equal(
      canStand(b.x, b.north, b.floor),
      false,
      `server canStand must block runtime bench ${b.id} at (${b.x}, ${b.north}, ${b.floor})`,
    );
  }

  // Verify east-overlook-pavilion center spot is standable.
  const eastPavilionSpot = spots.find((s) => s.id === 'east-overlook-pavilion');
  assert.ok(eastPavilionSpot, 'expected east-overlook-pavilion spot');
  assert.equal(
    canStand(eastPavilionSpot.x, eastPavilionSpot.north, eastPavilionSpot.floor),
    true,
    'east-overlook-pavilion center must remain standable',
  );

  // Verify client expanded nav (expandDistrictNav + createNavigation) matches server 1:1.
  const benchLabels = [];
  const labelIdx = new Map();
  const internLabel = (label) => {
    let idx = labelIdx.get(label);
    if (idx === undefined) {
      idx = benchLabels.length;
      benchLabels.push(label);
      labelIdx.set(label, idx);
    }
    return idx;
  };
  const compactBenches = district.benches.map((b) => {
    const tuple = [b.id, b.name, b.x, b.north, b.floor, b.yaw, internLabel(b.label)];
    if (b.runtime) tuple.push(1);
    return tuple;
  });
  const expanded = expandDistrictNav({
    walks: district.walks,
    quads: district.quads,
    boxes: district.boxes,
    obbs: district.obbs,
    circles: district.circles,
    benches: compactBenches,
    benchLabels,
    overlays: district.overlays,
  });
  const clientNav = createNavigation(expanded);
  for (const prop of solidProps) {
    assert.equal(
      clientNav.canStand(prop.x, prop.north, prop.floor),
      false,
      `client canStand must block ${prop.label}`,
    );
  }
  for (const b of runtimeBenches) {
    assert.equal(
      clientNav.canStand(b.x, b.north, b.floor),
      false,
      `client canStand must block runtime bench ${b.id}`,
    );
  }
});

test('deriveRuntimeBenchColliders deduplicates against pre-baked static boxes and OBBs', () => {
  const sampleBenches = [
    { id: 'b-axis', x: 10, north: 20, floor: 0.9, yaw: 0, runtime: true },
    { id: 'b-rot', x: -122.4, north: 350.9, floor: 11.93, yaw: 0.3, runtime: true },
  ];
  const first = deriveRuntimeBenchColliders(sampleBenches, [], []);
  assert.equal(first.boxes.length, 1);
  assert.equal(first.obbs.length, 1);

  // Re-deriving with static boxes/OBBs matching the first pass must emit zero duplicates.
  const dedupedExact = deriveRuntimeBenchColliders(sampleBenches, first.boxes, first.obbs);
  assert.equal(dedupedExact.boxes.length, 0);
  assert.equal(dedupedExact.obbs.length, 0);

  // Opposite-sign (c, s) OBB representation and 2-decimal rounded values must also deduplicate.
  const flippedObb = [
    first.obbs[0][0],
    first.obbs[0][1],
    first.obbs[0][2],
    first.obbs[0][3],
    -first.obbs[0][4],
    -first.obbs[0][5],
    first.obbs[0][6],
    first.obbs[0][7],
  ];
  const dedupedFlipped = deriveRuntimeBenchColliders(sampleBenches, first.boxes, [flippedObb]);
  assert.equal(dedupedFlipped.boxes.length, 0);
  assert.equal(dedupedFlipped.obbs.length, 0);
});

const NPC_SEGMENT_FLOOR_TOLERANCE = 0.35;

function validateAuthoredNpcs(npcs) {
  const failures = [];
  let totalWaypoints = 0;
  let totalSegments = 0;

  for (const npc of npcs) {
    if (!Array.isArray(npc.path) || npc.path.length === 0) {
      failures.push(`${npc.id}: empty authored path`);
      continue;
    }

    for (let i = 0; i < npc.path.length; i++) {
      totalWaypoints += 1;
      const [x, north, floor] = npc.path[i];
      if (!canStand(x, north, floor)) {
        failures.push(
          `${npc.id} wp[${i}] (${x}, ${north}, ${floor}): failed canStand (floorAt=${floorAt(x, north, floor)})`,
        );
      }
    }

    const isMoving = npc.path.length >= 2 && (npc.speed ?? 0) > 0.05;
    if (!isMoving) continue;

    for (let s = 0; s < npc.path.length; s++) {
      totalSegments += 1;
      const p0 = npc.path[s];
      const p1 = npc.path[(s + 1) % npc.path.length];
      const nextFloor = moveFloor(p0[0], p0[1], p1[0], p1[1], p0[2]);
      if (nextFloor === undefined) {
        failures.push(
          `${npc.id} seg[${s}] (${p0.join(', ')}) -> (${p1.join(', ')}): direct moveFloor blocked`,
        );
      } else if (Math.abs(nextFloor - p1[2]) > NPC_SEGMENT_FLOOR_TOLERANCE) {
        failures.push(
          `${npc.id} seg[${s}] (${p0.join(', ')}) -> (${p1.join(', ')}): floor mismatch (landed ${nextFloor}, expected ${p1[2]})`,
        );
      }
    }
  }

  return { failures, totalWaypoints, totalSegments };
}

test('authored NPCs: every waypoint passes canStand() without snapping and every moving segment passes direct moveFloor()', () => {
  const { npcs } = district;
  assert.equal(
    npcs.length,
    worldCounts.npcs,
    `expected ${worldCounts.npcs} authored NPCs, got ${npcs.length}`,
  );

  const { failures, totalWaypoints, totalSegments } = validateAuthoredNpcs(npcs);
  assert.deepEqual(failures, [], `authored NPC navigation failures:\n${failures.join('\n')}`);
  assert.equal(
    totalWaypoints,
    worldCounts.npcWaypoints,
    `expected ${worldCounts.npcWaypoints} authored waypoints, got ${totalWaypoints}`,
  );
  assert.equal(
    totalSegments,
    worldCounts.npcMovingSegments,
    `expected ${worldCounts.npcMovingSegments} directed moving segments, got ${totalSegments}`,
  );

  // Regression spot checks for Estación Central staircase and Arrival Gate walls
  const valeria = npcs.find((n) => n.id === 'npc-station-commuter-1');
  assert.ok(valeria, 'expected npc-station-commuter-1');
  assert.ok(
    valeria.path[0][1] > 109,
    `npc-station-commuter-1 wp[0] must clear station-stair-west-lower (y > 109), got ${valeria.path[0][1]}`,
  );
  assert.equal(regionAt(...valeria.path[0])?.[0], 'Estación Central');

  const customs = npcs.find((n) => n.id === 'npc-customs');
  assert.ok(customs, 'expected npc-customs');
  for (const wp of customs.path) {
    assert.ok(
      Math.abs(wp[0]) < 3.96,
      `npc-customs wp (${wp.join(', ')}) must stay inside Arrival Gate walls`,
    );
    assert.equal(regionAt(...wp)?.[0], 'Arrival Gate');
  }
});

test('authored NPC validator fails immediately when a blocked waypoint or blocked direct segment is injected', () => {
  const blockedWaypoint = validateAuthoredNpcs([
    {
      id: 'npc-injected-stair',
      speed: 1.35,
      path: [
        [106, 108, 2.7],
        [106, 136, 2.7],
      ],
    },
  ]);
  assert.ok(
    blockedWaypoint.failures.some(
      (msg) =>
        msg.includes('npc-injected-stair') && msg.includes('wp[0]') && msg.includes('canStand'),
    ),
    `expected blocked waypoint failure for npc-injected-stair wp[0], got: ${blockedWaypoint.failures.join('; ')}`,
  );

  const blockedSegment = validateAuthoredNpcs([
    {
      id: 'npc-injected-shelf',
      speed: 1.25,
      path: [
        [81, 66, -3.6],
        [86.5, 66, -3.6],
      ],
    },
  ]);
  assert.ok(
    blockedSegment.failures.some(
      (msg) =>
        msg.includes('npc-injected-shelf') && msg.includes('seg[0]') && msg.includes('moveFloor'),
    ),
    `expected blocked segment failure for npc-injected-shelf seg[0], got: ${blockedSegment.failures.join('; ')}`,
  );
});

test('terrace-bridge overlays have zero 3D deck volume overlaps in shared/district.json', () => {
  const bridges = district.overlays.filter((o) => o.kind === 'terrace-bridge');
  assert.equal(bridges.length, 33, `expected 33 terrace-bridge overlays, got ${bridges.length}`);

  const overlaps = [];
  for (let i = 0; i < bridges.length; i++) {
    const a = bridges[i];
    const ax0 = Math.min(a.x0, a.x1);
    const ax1 = Math.max(a.x0, a.x1);
    const an0 = Math.min(a.n0, a.n1);
    const an1 = Math.max(a.n0, a.n1);
    const ay0 = a.floor - 0.28;
    const ay1 = a.floor + 1.24;
    for (let j = i + 1; j < bridges.length; j++) {
      const b = bridges[j];
      const bx0 = Math.min(b.x0, b.x1);
      const bx1 = Math.max(b.x0, b.x1);
      const bn0 = Math.min(b.n0, b.n1);
      const bn1 = Math.max(b.n0, b.n1);
      const by0 = b.floor - 0.28;
      const by1 = b.floor + 1.24;
      const ox = Math.max(0, Math.min(ax1, bx1) - Math.max(ax0, bx0));
      const on = Math.max(0, Math.min(an1, bn1) - Math.max(an0, bn0));
      const oy = Math.max(0, Math.min(ay1, by1) - Math.max(ay0, by0));
      const vol = ox * on * oy;
      if (vol > 1e-6) {
        overlaps.push(`${a.id} <-> ${b.id} (${vol.toFixed(3)} m^3)`);
      }
    }
  }
  assert.deepEqual(
    overlaps,
    [],
    `expected zero terrace-bridge 3D volume overlaps, found: ${overlaps.join(', ')}`,
  );
});

test('static architectural columns, cablecar portal pylons, stair ramps, quad#678, and Gran Panteón stay collider-aligned', () => {
  // 1. Estación Central: 18 side iron columns (cx=122, cy=122, z=2.7, hw=20, hd=24)
  for (let i = 0; i < 9; i++) {
    const ry = 122 - 24 + 2.0 + i * 5.5;
    for (const side of [-1, 1]) {
      const colX = 122 + side * (20 - 0.6);
      assert.equal(
        canStand(colX - side * 0.25, ry, 2.7),
        false,
        `Estación Central column at (${colX}, ${ry}) must block player torso`,
      );
    }
  }
  // Open station portals remain navigable
  assert.equal(canStand(122 - 19.4, 114.0, 2.7), true, 'Estación Central west south portal open');
  assert.equal(canStand(122 - 19.4, 130.0, 2.7), true, 'Estación Central west north portal open');

  // 2. Mausoleo de las Velas: 4 flanking Baroque drum columns (mx=0, my=333.5, mz=11.7, md=10.5)
  for (const side of [-1, 1]) {
    for (const colU of [2.2, 4.6]) {
      assert.equal(
        canStand(side * colU, 327.6, 11.7),
        false,
        `Mausoleo Baroque column at (${side * colU}, 328.0) must block player torso`,
      );
    }
  }
  assert.equal(canStand(0, 328.0, 11.7), true, 'Mausoleo central doorway remains open');

  // 3. East & West Galleries: 4 rear support columns
  for (const s of [-1, 1]) {
    for (const py of [130.0, 135.8]) {
      assert.equal(
        canStand(s * 34.25, py, 5.4),
        false,
        `Gallery rear column at (${s * 34.25}, ${py}) must block player torso`,
      );
    }
  }

  // 4. Cablecar portal pylons: 6 twin legs across all 3 terminals oriented clear of travel paths with open portal centers
  const norteBeamAngle = Math.atan2(76.0, 6.0) - Math.PI / 2;
  const esteBeamAngle = Math.atan2(8.0, 68.0) + Math.PI / 2;
  for (const [px, py, z, beamAngle, halfSpan] of [
    [-20.5, 157.5, 8.1, -Math.PI / 4, 2.9],
    [0, 464, 18.9, norteBeamAngle, 2.7],
    [166, 182, 8.1, esteBeamAngle, 2.7],
  ]) {
    const ca = Math.cos(beamAngle);
    const sa = Math.sin(beamAngle);
    for (const side of [-halfSpan, halfSpan]) {
      const lx = px + side * ca;
      const ly = py + side * sa;
      assert.equal(
        canStand(lx, ly, z),
        false,
        `Cablecar pylon at (${lx.toFixed(2)}, ${ly.toFixed(2)}) must block player torso`,
      );
    }
    assert.equal(
      canStand(px, py, z),
      true,
      `Cablecar boarding portal center (${px}, ${py}) remains open`,
    );
  }

  // 5. Subida de los Artistas quad#678 apron stays flush within Lower City [227.4, 230.6]
  const q678 = district.quads[678];
  assert.equal(q678[0], 'Subida de los Artistas');
  const q678Ys = [q678[2], q678[4], q678[6], q678[8]];
  assert.ok(
    Math.min(...q678Ys) >= 227.4 - 1e-4 && Math.max(...q678Ys) <= 230.6 + 1e-4,
    `quad#678 must stay within Lower City slab width [227.4, 230.6], got [${Math.min(...q678Ys)}, ${Math.max(...q678Ys)}]`,
  );

  // 6. Gran Panteón de las Velas walkable deck stays inset within the visual slab
  const panteon = district.walks.find((w) => w[0] === 'Gran Panteón de las Velas');
  assert.ok(panteon, 'expected Gran Panteón de las Velas walk');
  assert.ok(panteon[1] > -26.0 && panteon[2] < 26.0, 'Gran Panteón x bounds inset from ±26.0');
  assert.ok(panteon[3] > 296.0 && panteon[4] < 342.0, 'Gran Panteón y bounds inset from 296..342');
});

const STRUCTURAL_STEP_HEIGHT = 0.18;
const STRUCTURAL_PLAYER_RADIUS = 0.33;
const STRUCTURAL_PLAYER_HEIGHT = 1.76;

function assertContinuousWalk(nav, waypoints, startFloor, label, stepSize = 0.4) {
  let [curX, curN] = waypoints[0];
  let curF = startFloor;
  assert.ok(
    nav.canStand(curX, curN, curF),
    `${label}: start (${curX.toFixed(2)}, ${curN.toFixed(2)}, ${curF.toFixed(2)}) must be standable`,
  );
  for (let w = 1; w < waypoints.length; w++) {
    const sx = curX;
    const sn = curN;
    const [tx, tn] = waypoints[w];
    const dist = Math.hypot(tx - sx, tn - sn);
    const steps = Math.max(1, Math.ceil(dist / stepSize));
    for (let i = 1; i <= steps; i++) {
      const nx = sx + ((tx - sx) * i) / steps;
      const nn = sn + ((tn - sn) * i) / steps;
      const fAt = nav.floorAt(nx, nn, curF);
      assert.ok(
        Number.isFinite(fAt),
        `${label}: unwalkable gap at (${nx.toFixed(2)}, ${nn.toFixed(2)}) from floor ${curF.toFixed(2)}`,
      );
      const nextF = nav.moveFloor(curX, curN, nx, nn, curF);
      assert.ok(
        Number.isFinite(nextF) && nav.canStand(nx, nn, nextF),
        `${label}: blocked seam transition (${curX.toFixed(2)}, ${curN.toFixed(2)}) -> (${nx.toFixed(2)}, ${nn.toFixed(2)}) at floor ${curF.toFixed(2)}`,
      );
      const delta = Math.abs(nextF - curF);
      assert.ok(
        delta <= STRUCTURAL_STEP_HEIGHT + 1e-4,
        `${label}: seam step delta ${delta.toFixed(3)} m exceeds STEP_HEIGHT (${STRUCTURAL_STEP_HEIGHT} m) at (${nx.toFixed(2)}, ${nn.toFixed(2)})`,
      );
      curX = nx;
      curN = nn;
      curF = nextF;
    }
  }
  return curF;
}

test('structural bridge and viaduct deck seams stay flush within STEP_HEIGHT (0.18 m) with zero unwalkable gaps', () => {
  const prodNav = { floorAt, moveFloor, canStand };

  // 1. Marigold Bridge main viaduct through Arrival Gate stairs into Plaza of Memories.
  const plazaEndFloor = assertContinuousWalk(
    prodNav,
    [
      [0, 1.0],
      [0, 36.0],
      [0, 44.0],
      [0, 68.0],
    ],
    0,
    'Marigold Bridge viaduct -> Arrival Gate -> Plaza',
    0.45,
  );
  assertFloor(plazaEndFloor, 0.9, 'Marigold Bridge arrival at Plaza of Memories');

  // 2. All 33 terrace-bridge spans: continuous centerline walk + abutting collinear/T-junction seams.
  const bridges = district.overlays.filter((o) => o.kind === 'terrace-bridge');
  assert.equal(bridges.length, 33, 'expected 33 terrace-bridge overlays');

  for (const b of bridges) {
    const minX = Math.min(b.x0, b.x1);
    const maxX = Math.max(b.x0, b.x1);
    const minN = Math.min(b.n0, b.n1);
    const maxN = Math.max(b.n0, b.n1);
    const alongX = maxX - minX >= maxN - minN;
    const midX = (minX + maxX) * 0.5;
    const midN = (minN + maxN) * 0.5;
    const inset = STRUCTURAL_PLAYER_RADIUS + 0.05;

    const start = alongX ? [minX + inset, midN] : [midX, minN + inset];
    const end = alongX ? [maxX - inset, midN] : [midX, maxN - inset];
    const endF = assertContinuousWalk(
      prodNav,
      [start, end],
      b.floor,
      `terrace-bridge ${b.id}`,
      0.5,
    );
    assert.ok(
      Math.abs(endF - b.floor) <= 1e-4,
      `terrace-bridge ${b.id} must stay flat at ${b.floor}, ended at ${endF}`,
    );
  }

  // Verify every abutting same-floor bridge-to-bridge seam (collinear and perpendicular T-junctions).
  const ABUT_EPS = 0.08;
  const FLOOR_EPS = 0.05;
  let verifiedBridgeSeams = 0;
  for (let i = 0; i < bridges.length; i++) {
    const a = bridges[i];
    const ax0 = Math.min(a.x0, a.x1);
    const ax1 = Math.max(a.x0, a.x1);
    const an0 = Math.min(a.n0, a.n1);
    const an1 = Math.max(a.n0, a.n1);
    const aAlongX = ax1 - ax0 >= an1 - an0;
    for (let j = i + 1; j < bridges.length; j++) {
      const b = bridges[j];
      if (Math.abs(a.floor - b.floor) > FLOOR_EPS) continue;
      const bx0 = Math.min(b.x0, b.x1);
      const bx1 = Math.max(b.x0, b.x1);
      const bn0 = Math.min(b.n0, b.n1);
      const bn1 = Math.max(b.n0, b.n1);
      const bAlongX = bx1 - bx0 >= bn1 - bn0;

      const ox0 = Math.max(ax0, bx0);
      const ox1 = Math.min(ax1, bx1);
      const on0 = Math.max(an0, bn0);
      const on1 = Math.min(an1, bn1);

      if (ox1 - ox0 > 0.8 && (Math.abs(an1 - bn0) <= ABUT_EPS || Math.abs(bn1 - an0) <= ABUT_EPS)) {
        const seamX = (ox0 + ox1) * 0.5;
        const seamN = Math.abs(an1 - bn0) <= ABUT_EPS ? an1 : bn1;
        assertContinuousWalk(
          prodNav,
          [
            [seamX, seamN - 0.5],
            [seamX, seamN + 0.5],
          ],
          a.floor,
          `bridge seam ${a.id} <-> ${b.id}`,
          0.25,
        );
        verifiedBridgeSeams += 1;
      } else if (
        on1 - on0 > 0.8 &&
        (Math.abs(ax1 - bx0) <= ABUT_EPS || Math.abs(bx1 - ax0) <= ABUT_EPS)
      ) {
        const seamN = (on0 + on1) * 0.5;
        const seamX = Math.abs(ax1 - bx0) <= ABUT_EPS ? ax1 : bx1;
        assertContinuousWalk(
          prodNav,
          [
            [seamX - 0.5, seamN],
            [seamX + 0.5, seamN],
          ],
          a.floor,
          `bridge seam ${a.id} <-> ${b.id}`,
          0.25,
        );
        verifiedBridgeSeams += 1;
      } else if (aAlongX !== bAlongX && ox1 - ox0 > 0.5 && on1 - on0 > 0.5) {
        verifiedBridgeSeams += 1;
      }
    }
  }
  assert.ok(
    verifiedBridgeSeams >= 4,
    `expected at least 4 abutting bridge-to-bridge seams verified, got ${verifiedBridgeSeams}`,
  );

  // 3. All 8 station-stair spans: continuous walk from z0 to z1 across stair deck and landings.
  const stationStairs = district.overlays.filter((o) => o.kind === 'station-stair');
  assert.equal(stationStairs.length, 8, 'expected 8 station-stair overlays');
  for (const st of stationStairs) {
    const midX = (st.x0 + st.x1) * 0.5;
    const midN = (st.n0 + st.n1) * 0.5;
    const p0 = st.axis === 'x' ? [st.x0, midN] : [midX, st.n0];
    const p1 = st.axis === 'x' ? [st.x1, midN] : [midX, st.n1];
    const endF = assertContinuousWalk(prodNav, [p0, p1], st.z0, `station-stair ${st.id}`, 0.2);
    assert.ok(
      Math.abs(endF - st.z1) <= 0.05,
      `station-stair ${st.id}: expected top elevation ${st.z1}, reached ${endF}`,
    );
  }

  // 4. All 6 trolley-infill-station switchback flights: continuous walk from flight start to end.
  const infillStations = district.overlays.filter((o) => o.kind === 'trolley-infill-station');
  assert.equal(infillStations.length, 6, 'expected 6 trolley-infill-station overlays');
  for (const st of infillStations) {
    for (let fi = 0; fi < (st.flights ?? []).length; fi++) {
      const [fx0, fx1, fn0, fn1, hStart, hEnd, axis] = st.flights[fi];
      const midX = (fx0 + fx1) * 0.5;
      const midN = (fn0 + fn1) * 0.5;
      const p0 = axis === 'x' ? [fx0, midN] : [midX, fn0];
      const p1 = axis === 'x' ? [fx1, midN] : [midX, fn1];
      const endF = assertContinuousWalk(prodNav, [p0, p1], hStart, `${st.id} flight[${fi}]`, 0.2);
      assert.ok(
        Math.abs(endF - hEnd) <= 0.05,
        `${st.id} flight[${fi}]: expected end elevation ${hEnd}, reached ${endF}`,
      );
    }
  }
});

test('player-scale clearance (1.76 m height, 0.33 m radius) passes cleanly through Gothic archways, stairs, and viaduct approaches', () => {
  // 1. Connected Gothic archway -> ribbed viaduct corridor -> Gothic staircase -> upper balcony.
  const gothicNav = createNavigation({
    walks: [
      ['Approach', -4, 4, -6, 1.5, 0],
      ['Upper Landing', -4, 4, 24.0, 28.0, 3.6],
    ],
    quads: [],
    boxes: [],
    obbs: [],
    circles: [],
    gothicModules: [
      {
        id: 'test-archway',
        kind: 'pointed-archway',
        x: 0,
        north: 0,
        floor: 0,
        openingWidth: 3.4,
        height: 4.8,
        depth: 2.0,
      },
      {
        id: 'test-viaduct',
        kind: 'ribbed-corridor',
        x: 0,
        north: 7.0,
        floor: 0,
        width: 4.4,
        length: 12.0,
        height: 4.8,
      },
      {
        id: 'test-stair',
        kind: 'gothic-staircase',
        x: 0,
        north: 18.2,
        floor: 0,
        width: 2.8,
        run: 7.2,
        rise: 3.6,
        landingDepth: 1.6,
      },
      {
        id: 'test-balcony',
        kind: 'gothic-balcony',
        x: 0,
        north: 24.8,
        floor: 3.6,
        width: 5.4,
        depth: 2.8,
      },
    ],
  });

  // Walk continuously through the archway, ribbed viaduct, staircase, and onto the upper balcony.
  const balconyFloor = assertContinuousWalk(
    gothicNav,
    [
      [0, -4.0],
      [0, 0.0],
      [0, 12.5],
      [0, 18.2],
      [0, 25.0],
    ],
    0,
    'Gothic archway -> viaduct -> staircase -> balcony',
    0.25,
  );
  assert.ok(
    Math.abs(balconyFloor - 3.6) < 1e-4,
    `expected Gothic balcony elevation 3.6, got ${balconyFloor}`,
  );

  // Verify exact lateral PLAYER_RADIUS (0.33 m) clearance inside the 3.4 m archway opening.
  const halfOpening = 3.4 * 0.5;
  assert.equal(
    gothicNav.canStand(halfOpening - STRUCTURAL_PLAYER_RADIUS - 0.02, 0, 0),
    true,
    'player cylinder just inside archway clear opening must pass',
  );
  assert.equal(
    gothicNav.canStand(-(halfOpening - STRUCTURAL_PLAYER_RADIUS - 0.02), 0, 0),
    true,
    'player cylinder just inside west archway clear opening must pass',
  );
  assert.equal(
    gothicNav.canStand(halfOpening - STRUCTURAL_PLAYER_RADIUS + 0.05, 0, 0),
    false,
    'player cylinder intruding into archway pier must be blocked',
  );

  // Verify exact vertical PLAYER_HEIGHT (1.76 m) lintel boundary through an archway.
  const clearLintelNav = createNavigation({
    walks: [['Corridor', -3, 3, -4, 4, 0]],
    quads: [],
    boxes: [[-3, 3, -0.5, 0.5, STRUCTURAL_PLAYER_HEIGHT, 3.2]],
    obbs: [],
    circles: [],
  });
  assert.ok(
    Number.isFinite(clearLintelNav.moveFloor(0, -2, 0, 2, 0)),
    'overhead lintel at exact PLAYER_HEIGHT (1.76 m) must clear cleanly',
  );

  const lowLintelNav = createNavigation({
    walks: [['Corridor', -3, 3, -4, 4, 0]],
    quads: [],
    boxes: [[-3, 3, -0.5, 0.5, STRUCTURAL_PLAYER_HEIGHT - 0.02, 3.2]],
    obbs: [],
    circles: [],
  });
  assert.equal(
    lowLintelNav.moveFloor(0, -2, 0, 2, 0),
    undefined,
    'overhead lintel below PLAYER_HEIGHT (1.74 m) must block passage',
  );

  // 2. Production viaduct approaches and primary staircases in shared/district.json.
  const prodNav = { floorAt, moveFloor, canStand };
  // Arrival Gate archway approach and passage
  assertContinuousWalk(
    prodNav,
    [
      [0, 34.0],
      [0, 44.0],
      [0, 50.0],
    ],
    0,
    'Production Arrival Gate archway approach',
    0.3,
  );
  // Belfry Walk -> Terrace Stair -> Lantern Quarter -> Sky Stair -> Crown Overlook
  const crownFloor = assertContinuousWalk(
    prodNav,
    [
      [27.69, 86.5],
      [27.69, 113.0],
      [0.33, 113.0],
      [0.33, 156.5],
    ],
    2.7,
    'Production Belfry Walk -> Terrace Stair -> Lantern Quarter -> Sky Stair -> Crown Overlook',
    0.3,
  );
  assertFloor(crownFloor, 8.1, 'Production Crown Overlook arrival');
});

test('contact clamping leaves >=1.5mm quantization-safe standoff and keeps quantized endpoints standable', () => {
  const nav = createNavigation({
    walks: [['Arena', -10, 10, -10, 10, 0]],
    quads: [],
    boxes: [[2, 4, -5, 5, -1, 3]],
    obbs: [],
    circles: [],
  });

  // Approach the box face at x = 2 (player radius 0.33 => contact plane at x = 1.67)
  let x = 1.0;
  let north = 0;
  let floor = 0;
  const dist = RUN_SPEED / 60;
  for (let i = 0; i < 30; i++) {
    const res = nav.resolveSlidingStep(x, north, floor, Math.PI / 2, dist);
    if (!res) break;
    x = res.x;
    north = res.north;
    floor = res.floor;
    const qx = quantizeMoveCoord(x);
    const qn = quantizeMoveCoord(north);
    assert.equal(
      nav.canStand(qx, qn, floor),
      true,
      `quantized step ${i} (${qx}, ${qn}) must remain standable`,
    );
  }
  const standoff = 2 - 0.33 - x;
  assert.ok(
    standoff >= 0.0015 && standoff <= 0.005,
    `expected contact standoff between 1.5mm and 5mm, got ${(standoff * 1000).toFixed(3)}mm`,
  );
});

test('all 21 ArchCol columns and 4 station sign posts block standing while keeping adjacent walkways and portals clear', () => {
  const blockedColumns = [
    // Lantern Balcony (2 bronze arch legs)
    ['Lantern Balcony West Leg', -3.72, 56.5, 9.0],
    ['Lantern Balcony East Leg', 3.72, 56.5, 9.0],
    // Estación Mercado Oeste (7 iron canopy columns)
    ['Mercado Oeste West South', -157.78, 115.0, 2.7],
    ['Mercado Oeste West Mid', -157.78, 122.0, 2.7],
    ['Mercado Oeste West North', -157.78, 129.0, 2.7],
    ['Mercado Oeste East South', -142.22, 115.0, 2.7],
    ['Mercado Oeste East Ramp-South', -142.22, 118.2, 2.7],
    ['Mercado Oeste East Mid', -142.22, 125.5, 2.7],
    ['Mercado Oeste East North', -142.22, 133.2, 2.7],
    // Cenote Crystal Cave (4 basalt vault piers)
    ['Cenote West South Pier', -91.775, 161.6, 5.4],
    ['Cenote West North Pier', -91.775, 168.4, 5.4],
    ['Cenote East South Pier', -72.225, 161.6, 5.4],
    ['Cenote East North Pier', -72.225, 168.4, 5.4],
    // Estación Panteón Norte (6 iron canopy columns)
    ['Panteón Norte West South', 84.0, 337.62, 11.7],
    ['Panteón Norte West North', 84.0, 352.38, 11.7],
    ['Panteón Norte Mid South', 92.0, 337.62, 11.7],
    ['Panteón Norte Mid North', 92.0, 352.38, 11.7],
    ['Panteón Norte East South', 100.0, 337.62, 11.7],
    ['Panteón Norte East North', 100.0, 352.38, 11.7],
    // Mirador de las Estrellas (2 indigo wishing arch legs)
    ['Mirador Estrellas West Leg', -8.875, 482.0, 18.9],
    ['Mirador Estrellas East Leg', 8.875, 482.0, 18.9],
  ];

  const blockedSignPosts = [
    ['ESTACION ESTE West Post', 203.6, 224.16, 8.1],
    ['ESTACION ESTE East Post', 207.6, 224.16, 8.1],
    ['ESTACION NORTE South Post', 76.36, 341.4, 11.7],
    ['ESTACION NORTE North Post', 76.36, 348.6, 11.7],
  ];

  assert.equal(blockedColumns.length, 21);
  assert.equal(blockedSignPosts.length, 4);

  for (const [label, x, north, floor] of [...blockedColumns, ...blockedSignPosts]) {
    assert.equal(
      canStand(x, north, floor),
      false,
      `${label} at (${x}, ${north}, ${floor}) must block standing`,
    );
  }

  // Adjacent walkable corridors, ramp portals, trolley platform lanes, and sign openings remain open
  const clearPoints = [
    ['Lantern Balcony West South Bypass', -3.72, 55.5, 9.0],
    ['Lantern Balcony West North Bypass', -3.72, 57.5, 9.0],
    ['Lantern Balcony East South Bypass', 3.72, 55.5, 9.0],
    ['Lantern Balcony East North Bypass', 3.72, 57.5, 9.0],
    ['Mercado Oeste Platform Lane', -150.0, 122.0, 2.7],
    ['Mercado Oeste South Ramp Opening', -142.22, 121.0, 2.7],
    ['Mercado Oeste North Ramp Opening', -142.22, 130.0, 2.7],
    ['Cenote West Portal Center', -91.775, 165.0, 5.4],
    ['Cenote West Portal South Margin', -91.775, 163.2, 5.4],
    ['Cenote West Portal North Margin', -91.775, 166.8, 5.4],
    ['Cenote East Portal Center', -72.225, 165.0, 5.4],
    ['Cenote East Portal South Margin', -72.225, 163.2, 5.4],
    ['Cenote East Portal North Margin', -72.225, 166.8, 5.4],
    ['ESTACION ESTE Portal Opening', 205.6, 224.16, 8.1],
    ['ESTACION NORTE Portal Opening', 76.36, 345.0, 11.7],
    ['Panteón Norte Platform Lane', 92.0, 345.0, 11.7],
    ['Mirador Estrellas Wishing Arch Center', 0.0, 482.0, 18.9],
    ['Mirador Estrellas West Walkway', -6.0, 482.0, 18.9],
    ['Mirador Estrellas East Walkway', 6.0, 482.0, 18.9],
  ];

  for (const [label, x, north, floor] of clearPoints) {
    assert.equal(
      canStand(x, north, floor),
      true,
      `${label} at (${x}, ${north}, ${floor}) must remain standable`,
    );
  }

  // Continuous west-to-east traversal past both Lantern Balcony arch legs on south and north lanes
  traverse(
    [
      [-8.0, 55.5],
      [0.0, 55.5],
      [8.0, 55.5],
    ],
    9.0,
  );
  traverse(
    [
      [-4.4, 57.5],
      [0.0, 57.5],
      [4.4, 57.5],
    ],
    9.0,
  );

  // Continuous passage through both station sign portals
  traverse(
    [
      [205.6, 222.0],
      [205.6, 224.16],
      [205.6, 226.5],
    ],
    8.1,
  );
  traverse(
    [
      [78.5, 345.0],
      [76.36, 345.0],
      [82.0, 345.0],
    ],
    11.7,
  );
});
