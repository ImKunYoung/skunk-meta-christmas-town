import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import district from '../shared/district.json' with { type: 'json' };
import {
  allTransitPlatforms,
  canStand,
  clipCameraSegment,
  findStandableOffset,
  floorAt,
  isIndexed,
  moveFloor,
  regionAt,
  spawns,
  spots,
} from '../shared/navigation.js';
import { createNavigation } from '../shared/navigation-core.js';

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
  assertFloor(floorAt(22, 80, 1.8), 1.8, 'east lookout stair');
  assertFloor(floorAt(-22, 80, 1.8), 1.8, 'west lookout stair');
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
        [side * 37, 136],
        [side * 25, 136],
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
  const rampExit = [18.5, 47];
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
  assertFloor(first, -2.25, 'first flight midpoint');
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
  assertFloor(second, 0.45, 'second flight midpoint');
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
  const trolleyHits = [];
  for (const [tx, ty, tz] of transit.trolley?.points ?? []) {
    const inStation =
      (tx >= 116 && tx <= 128 && ty >= 96 && ty <= 148 && Math.abs(tz - 2.7) < 0.6) ||
      (tx >= -158 && tx <= -142 && ty >= 110 && ty <= 136 && Math.abs(tz - 2.7) < 0.6) ||
      (tx >= 74 && tx <= 110 && ty >= 338 && ty <= 352 && Math.abs(tz - 11.7) < 0.6);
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

test('findStandableOffset resolves a valid standable pose for all 27 landmark spots', () => {
  assert.equal(spots.length, 27);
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
  assert.equal(
    offsetRequired.length,
    6,
    'expected the 6 known non-center-standable spots to require an offset',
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
    isIndexed,
    moveFloor,
    regionAt,
  };
  assert.deepEqual(Object.keys(exportedFunctions).sort(), serverExports);
  for (const [name, fn] of Object.entries(exportedFunctions)) {
    assert.equal(typeof fn, 'function', `expected shared/navigation.js to export function ${name}`);
  }
});
