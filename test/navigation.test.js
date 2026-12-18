import assert from 'node:assert/strict';
import { test } from 'node:test';
import { canMove, canStand, floorAt, regionAt, spawns } from '../shared/navigation.js';

function traverse(waypoints) {
  for (let i = 1; i < waypoints.length; i++) {
    assert.ok(canMove(...waypoints[i - 1], ...waypoints[i]), `${waypoints[i - 1]} → ${waypoints[i]} is blocked`);
  }
}

test('all arrivals can enter the gate and walk upstairs into the central plaza', () => {
  for (const spawn of spawns) {
    assert.ok(canStand(...spawn));
    traverse([spawn, [0, 30], [0, 48], [0, 54], [0, 64], [0, 74]]);
  }
  assert.equal(regionAt(0, 74)[0], 'Plaza of Memories');
  assert.equal(floorAt(0, 53), 0.45);
  assert.equal(floorAt(0, 74), 0.9);
});

test('lookout stairs and the high belfry walk form a complete loop', () => {
  traverse([[0, 74], [10, 77], [16, 80], [21, 80], [28, 80], [28, 95], [28, 98],
    [-28, 98], [-28, 95], [-28, 80], [-21, 80], [-16, 80], [-10, 77], [0, 74]]);
  assert.ok(Math.abs(floorAt(22, 80) - 1.8) < 1e-8);
  assert.ok(Math.abs(floorAt(-22, 80) - 1.8) < 1e-8);
  assert.equal(floorAt(0, 98), 2.7);
});

test('bridge and balcony edges, gate towers, market walls, and the ofrenda block walking', () => {
  assert.ok(!canStand(4, 20), 'body radius keeps the visitor inboard of the bridge');
  assert.ok(!canStand(-36, 80), 'lookout drops are impassable');
  assert.ok(!canMove(9, 38, 1, 45), 'a move cannot cut through a gate tower');
  assert.ok(!canStand(10, 70), 'market building occupies the corner of the plaza');
  assert.ok(!canMove(0, 74, 0, 89), 'a move cannot tunnel through the ofrenda');
  assert.ok(!canStand(9.2, 84.85), 'the alebrije pedestal has a solid base');
  traverse([[0, 74], [4.2, 74], [4.2, 86], [0, 89]]);
});

test('both terrace stairs lead from the belfry to the galleries and the Crown Overlook', () => {
  for (const side of [-1, 1]) {
    traverse([[side * 28, 97], [side * 28, 113], [side * 28, 124], [side * 37, 124], [side * 37, 136],
      [side * 25, 136], [side * 25, 126], [side * 2, 126], [side * 2, 132], [0, 141],
      [0, 146], [0, 156], [side * 12, 160]]);
    assert.ok(Math.abs(floorAt(side * 28, 105) - 4.05) < 1e-8);
  }
  assert.equal(regionAt(0, 132)[0], 'Lantern Quarter');
  assert.equal(floorAt(0, 156), 8.1);
  assert.ok(!canStand(14, 119), 'a lantern market building has solid walls');
  assert.ok(!canStand(0, 162.9), 'the overlook has a guarded drop');
});
