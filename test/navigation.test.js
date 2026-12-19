import assert from 'node:assert/strict';
import { test } from 'node:test';
import district from '../shared/district.json' with { type: 'json' };
import { canStand, floorAt, moveFloor, regionAt, spawns } from '../shared/navigation.js';

const FLOOR_EPSILON = 1e-7;

function sameFloor(actual, expected) {
  return Math.abs(actual - expected) < FLOOR_EPSILON;
}

function assertFloor(actual, expected, location) {
  assert.ok(sameFloor(actual, expected), `${location}: expected floor ${expected}, got ${actual}`);
}

function traverse(waypoints, floor) {
  assert.ok(canStand(...waypoints[0], floor), `${waypoints[0]} at floor ${floor} is blocked`);
  for (let i = 1; i < waypoints.length; i++) {
    const nextFloor = moveFloor(...waypoints[i - 1], ...waypoints[i], floor);
    assert.notEqual(nextFloor, undefined, `${waypoints[i - 1]} → ${waypoints[i]} is blocked from floor ${floor}`);
    floor = nextFloor;
  }
  return floor;
}

function reachTargets([startX, startNorth, startFloor], targets) {
  assert.ok(canStand(startX, startNorth, startFloor), 'the route must start on a standable floor');

  const step = 0.75;
  const reach = 2 * step;
  const reachSquared = reach ** 2;
  const cellKey = (gx, gn) => `${gx},${gn}`;
  const stateKey = (gx, gn, floor) => `${gx},${gn},${Math.round(floor / FLOOR_EPSILON)}`;
  const targetsByCell = new Map();

  // Only try final sweeps from nearby grid cells. The entrance itself need not be on the grid.
  for (const target of targets) {
    const [x, north] = target;
    const xMin = Math.ceil((x - startX - reach) / step);
    const xMax = Math.floor((x - startX + reach) / step);
    const nMin = Math.ceil((north - startNorth - reach) / step);
    const nMax = Math.floor((north - startNorth + reach) / step);
    for (let gx = xMin; gx <= xMax; gx++) {
      const dxSquared = (startX + gx * step - x) ** 2;
      for (let gn = nMin; gn <= nMax; gn++) {
        if (dxSquared + (startNorth + gn * step - north) ** 2 > reachSquared) continue;
        const key = cellKey(gx, gn);
        const nearby = targetsByCell.get(key);
        if (nearby) nearby.push(target);
        else targetsByCell.set(key, [target]);
      }
    }
  }

  const reached = new Map();
  const queue = [[0, 0, startFloor]];
  const seen = new Set([stateKey(0, 0, startFloor)]);
  const neighbors = [[-1, 0], [1, 0], [0, -1], [0, 1]];
  for (let head = 0; head < queue.length; head++) {
    const [gx, gn, floor] = queue[head];
    const x = startX + gx * step;
    const north = startNorth + gn * step;
    const nearby = targetsByCell.get(cellKey(gx, gn));
    if (nearby) {
      for (const target of nearby) {
        if (reached.has(target)) continue;
        const arrived = moveFloor(x, north, target[0], target[1], floor);
        if (sameFloor(arrived, target[2])) reached.set(target, arrived);
      }
      if (reached.size === targets.length) break;
    }

    for (const [dx, dn] of neighbors) {
      const nextX = gx + dx;
      const nextNorth = gn + dn;
      const nextFloor = moveFloor(x, north, startX + nextX * step, startNorth + nextNorth * step, floor);
      if (nextFloor === undefined) continue;
      const key = stateKey(nextX, nextNorth, nextFloor);
      if (seen.has(key)) continue;
      seen.add(key);
      queue.push([nextX, nextNorth, nextFloor]);
    }
  }
  return reached;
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
  const belfry = traverse([[0, 74], [10, 77], [16, 80], [21, 80], [28, 80], [28, 95], [28, 98], [0, 98]], 0.9);
  assert.equal(belfry, 2.7);
  assert.equal(traverse([[0, 98], [-28, 98], [-28, 95], [-28, 80], [-21, 80], [-16, 80], [-10, 77], [0, 74]],
    belfry), 0.9);
  assertFloor(floorAt(22, 80, 1.8), 1.8, 'east lookout stair');
  assertFloor(floorAt(-22, 80, 1.8), 1.8, 'west lookout stair');
  assert.equal(floorAt(0, 98, 2.7), 2.7);
});

test('bridge and balcony edges, gate towers, market walls, and the ofrenda block walking', () => {
  assert.ok(!canStand(4, 20, 0), 'body radius keeps the visitor inboard of the bridge');
  assert.ok(!canStand(-36, 80, 2.7), 'lookout drops are impassable');
  assert.equal(moveFloor(9, 38, 1, 45, 0), undefined, 'a move cannot cut through a gate tower');
  assert.ok(!canStand(10, 70, 0.9), 'market building occupies the corner of the plaza');
  assert.equal(moveFloor(0, 74, 0, 89, 0.9), undefined, 'a move cannot tunnel through the ofrenda');
  assert.ok(!canStand(9.2, 84.85, 0.9), 'the alebrije pedestal has a solid base');
  assert.equal(traverse([[0, 74], [4.2, 74], [4.2, 86], [0, 89]], 0.9), 0.9);
});

test('both terrace stairs lead from the belfry to the galleries and the Crown Overlook', () => {
  for (const side of [-1, 1]) {
    const crown = traverse([[side * 28, 97], [side * 28, 113], [side * 28, 124], [side * 37, 124], [side * 37, 136],
      [side * 25, 136], [side * 25, 126], [side * 2, 126], [side * 2, 132], [0, 141],
      [0, 146], [0, 156], [side * 12, 160]], 2.7);
    assert.equal(crown, 8.1);
    assertFloor(floorAt(side * 28, 105, 4.05), 4.05, 'terrace stair');
  }
  assert.equal(regionAt(0, 132, 5.4)?.[0], 'Lantern Quarter');
  assert.equal(floorAt(0, 156, 8.1), 8.1);
  assert.ok(!canStand(14, 119, 5.4), 'a lantern market building has solid walls');
  assert.ok(!canStand(0, 162.9, 8.1), 'the overlook has a guarded drop');
});

test('the new west gate and Crown stairs connect both ends of the main district to the city below', () => {
  const westStair = [[0, 47], [-20, 47], [-20, 34], [-59, 34]];
  assertFloor(traverse(westStair, 0), -3.6, 'west causeway');
  assertFloor(traverse([...westStair].reverse(), -3.6), 0, 'arrival gate');
  const crownStair = [[0, 157.5], [12, 157.5], [12, 164], [12, 190], [14, 190]];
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
  const base = [inner, south, -3.6];
  const lower = reachTargets([...rampExit, lowerStreet], [base]).get(base);
  assertFloor(lower, -3.6, 'east switchback base reached from the lower street');

  const first = traverse([[inner, south], [inner, middle]], lower);
  assertFloor(first, -2.25, 'first flight midpoint');
  assert.equal(moveFloor(inner, middle, outer, middle, first), undefined, 'cannot sidestep across the flight gap');

  const innerTop = traverse([[inner, middle], [inner, nearTurn]], first);
  const turn = traverse([[inner, nearTurn], [inner, north], [outer, north]], innerTop);
  assertFloor(turn, -0.9, 'north landing');
  const outerTop = traverse([[outer, north], [outer, nearTurn]], turn);
  assert.ok(Math.abs(innerTop - outerTop) < 0.02, 'the flight edges are nearly level just before the landing');
  assert.equal(moveFloor(inner, nearTurn, outer, nearTurn, innerTop), undefined,
    'the gap also blocks a sidestep where the flights are nearly level');

  const second = traverse([[outer, nearTurn], [outer, middle]], outerTop);
  assertFloor(second, 0.45, 'second flight midpoint');
  assert.equal(moveFloor(outer, middle, inner, middle, second), undefined, 'cannot sidestep across the gap in reverse');
  const upper = traverse([[outer, middle], [outer, south], [inner, south]], second);
  assertFloor(upper, 1.8, 'first gallery');

  for (const floor of [lower, upper]) {
    const retained = traverse([[inner, south], [inner, south - 0.5], [inner, south]], floor);
    assertFloor(retained, floor, 'walking back to the same XY on this level');
    assertFloor(floorAt(inner, south, floor), floor, 'selecting this level at the shared XY');
  }
});

test('every generated building and stall doorstep is reachable on foot from the bridge', () => {
  const { entrances } = district;
  assert.ok(Array.isArray(entrances) && entrances.length >= 750, 'expected a substantial skyline of generated doorsteps');

  const reached = reachTargets([...spawns[0], 0], entrances);
  const unreachable = entrances.filter(entrance => !reached.has(entrance));
  if (unreachable.length) {
    assert.fail(`${unreachable.length} of ${entrances.length} doorsteps are unreachable [x, north, floor]: ${JSON.stringify(unreachable)}`);
  }
});

test('all curved promenades, cafe, shops, gym, tunnel, crystal cave, and candlelit shrine are reachable on foot', () => {
  const { spots } = district;
  assert.ok(Array.isArray(spots) && spots.length >= 9, 'expected curved interactive spots');
  const step = 0.75;
  const [sx, sy] = spawns[0];
  const queue = [[0, 0, 0]];
  const seen = new Set(['0,0,0']);
  const reached = new Set();
  const dirs = [[-1, 0], [1, 0], [0, -1], [0, 1]];
  for (let head = 0; head < queue.length; head++) {
    const [gx, gn, fl] = queue[head];
    const x = sx + gx * step;
    const north = sy + gn * step;
    for (const s of spots) {
      if (!reached.has(s.id) && Math.hypot(x - s.x, north - s.north) < 3.0 && Math.abs(fl - s.floor) < 1.0) {
        reached.add(s.id);
      }
    }
    if (reached.size === spots.length) break;
    for (const [dx, dn] of dirs) {
      const nx = gx + dx;
      const nn = gn + dn;
      const nf = moveFloor(x, north, sx + nx * step, sy + nn * step, fl);
      if (nf === undefined) continue;
      const key = `${nx},${nn},${Math.round(nf * 20)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      queue.push([nx, nn, nf]);
    }
  }
  const missing = spots.filter(s => !reached.has(s.id)).map(s => s.id);
  assert.deepEqual(missing, [], `unreachable curved spots: ${missing.join(', ')}`);
});
