import assert from 'node:assert/strict';
import { test } from 'node:test';
import { canMove, canStand, floorAt, regionAt, spawns, terraces, walks } from '../shared/navigation.js';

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
  assert.ok(!canStand(18.9, 162.9), 'the overlook corners keep their guarded drop');
  // The north edge now opens onto the Skyline Stair portal.
  traverse([[0, 160], [0, 174]]);
});

test('street-facing houses in the playable district can be walked up to', () => {
  // Lantern Street fronts, detouring around the lamp posts on the way.
  for (const s of [-1, 1]) {
    for (const y of [59.25, 65.15]) {
      assert.ok(canStand(s * 6.7, y), `stand at the house front s=${s} y=${y}`);
      assert.ok(!canStand(s * 10.2, y), 'the house itself stays solid');
      traverse([[0, y], [s * 5, y + 1.35], [s * 6.7, y + 1.35], [s * 6.7, y]]);
    }
  }
  // Plaza side houses face the plaza and the passages.
  traverse([[0, 74], [7, 76], [15.2, 78], [15.2, 71.15]]);
  assert.ok(canStand(15.2, 71.15));
  assert.ok(!canStand(18.7, 71.15), 'the plaza side house stays solid');
  traverse([[0, 90.2], [-15.2, 90.2]]);
  // Belfry Walk north houses: fronts sit at the walk edge, the strip
  // covers the ones set further back.
  assert.ok(canStand(13.6, 99.67), 'front at the belfry edge is reachable');
  assert.ok(canStand(10.5, 100.2), 'the house-front strip is walkable');
  assert.ok(!canStand(13.6, 103), 'the house itself stays solid');
  // A skyline cluster right by the arrival court, reached on foot via
  // the court and its house-front approach.
  traverse([[0, 46], [-12.9, 46], [-12.9, 43.9]]);
  assert.ok(canStand(-12.9, 43.9), 'stand at the hillside house front');
});

test('skyline streets connect the spawn to every hillside terrace', () => {
  const inEllipse = (t, x, y) => ((x - t[1]) / t[3]) ** 2 + ((y - t[2]) / t[4]) ** 2 <= 1;
  const rectHit = (a, b) => a[1] <= b[2] && b[1] <= a[2] && a[3] <= b[4] && b[3] <= a[4];
  const rectEllipseHit = (w, t) => inEllipse(t,
    Math.max(w[1], Math.min(t[1], w[2])), Math.max(w[3], Math.min(t[2], w[4])));
  const ellipseEllipseHit = (a, b) => inEllipse(a, b[1], b[2]) || inEllipse(b, a[1], a[2])
    || Array.from({ length: 16 }, (_, i) => i * Math.PI / 8).some(t => inEllipse(b, a[1] + a[3] * Math.cos(t), a[2] + a[4] * Math.sin(t))
      || inEllipse(a, b[1] + b[3] * Math.cos(t), b[2] + b[4] * Math.sin(t)));
  const W = walks.length, T = terraces.length;
  const adj = Array.from({ length: W + T }, () => []);
  const link = (a, b) => { adj[a].push(b); adj[b].push(a); };
  for (let i = 0; i < W; i++) for (let j = i + 1; j < W; j++) if (rectHit(walks[i], walks[j])) link(i, j);
  for (let i = 0; i < W; i++) for (let j = 0; j < T; j++) if (rectEllipseHit(walks[i], terraces[j])) link(i, W + j);
  for (let i = 0; i < T; i++) for (let j = i + 1; j < T; j++) if (ellipseEllipseHit(terraces[i], terraces[j])) link(W + i, W + j);
  const seen = new Set();
  const queue = [];
  walks.forEach((w, i) => {
    if (spawns.some(([x, y]) => x >= w[1] && x <= w[2] && y >= w[3] && y <= w[4])) { seen.add(i); queue.push(i); }
  });
  while (queue.length) {
    const u = queue.pop();
    for (const v of adj[u]) if (!seen.has(v)) { seen.add(v); queue.push(v); }
  }
  const missing = terraces.filter((_, j) => !seen.has(W + j)).map(t => t[0]);
  assert.deepEqual(missing, [], 'every hillside terrace is connected to the spawn');
});

test('every hillside ground deck can be stood on around its houses', () => {
  const tier0 = terraces.filter(t => t[5] === 0 && t[0].endsWith('tier 1'));
  assert.equal(tier0.length, 29);
  for (const [name, cx, cy, rx, ry] of tier0) {
    let standable = 0;
    for (let i = 0; i < 16; i++) {
      const a = i * Math.PI / 8;
      if (canStand(cx + rx * .9 * Math.cos(a), cy + ry * .9 * Math.sin(a))) standable++;
    }
    assert.ok(standable >= 6, `${name}: only ${standable}/16 ring points standable`);
  }
});

test('hillside stairs between tier decks are walkable', () => {
  const rects = walks.filter(w => w[0] === 'Hillside Stair');
  assert.equal(rects.length % 3, 0);
  let walkable = 0;
  for (let i = 0; i < rects.length; i += 3) {
    const [land1, slope, land2] = rects.slice(i, i + 3);
    const cx = (land1[1] + land1[2]) / 2;
    const yS = (land1[3] + land1[4]) / 2, yM = (slope[3] + slope[4]) / 2, yN = (land2[3] + land2[4]) / 2;
    let ok = false;
    for (const off of [0, .8, -.8, 1.1, -1.1]) {
      if (canMove(cx + off, yS, cx + off, yM) && canMove(cx + off, yM, cx + off, yN)) { ok = true; break; }
    }
    if (!ok) {
      // A neighbouring house corner may force a detour across the decks.
      for (const dy of [3, 5]) for (const dx of [3.5, -3.5, 5, -5, 6.5, -6.5, 8, -8, 10, -10, 12, -12]) {
        if (canMove(cx + dx, yS + dy, cx + dx, yN - dy)) { ok = true; break; }
      }
    }
    if (ok) walkable++;
  }
  assert.equal(walkable, rects.length / 3, 'every hillside stair is walkable');
});
