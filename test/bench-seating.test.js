import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { benches, canStand, findStandableOffset, spawns } from '../shared/navigation.js';
import { quantizeMoveCoord } from '../shared/navigation-shared.js';
import {
  BENCH_SIT_MAX_HORIZONTAL,
  BISTRO_CHAIR_SEAT_HEIGHT,
  BISTRO_SIT_BODY_DROP,
  computeBenchSlotPose,
  getBenchSeatMetadata,
  STANDARD_BENCH_SEAT_HEIGHT,
  STANDARD_SIT_BODY_DROP,
} from '../shared/seating.js';
import { joinRoomClient, startRoomServer } from './helpers/room-ws-harness.js';

async function waitForMove(client, id, predicate = () => true) {
  for (let i = 0; i < 12; i++) {
    const packet = await client.nextPacket('moves');
    if (!Array.isArray(packet.moves)) continue;
    const match = packet.moves.find((entry) => entry.id === id && predicate(entry));
    if (match) return match;
  }
  throw new Error(`Timed out waiting for move entry for ${id}`);
}

async function walkNear(client, targetX, targetNorth) {
  let curX = client.welcome.self.x;
  let curNorth = client.welcome.self.north;
  while (Math.hypot(targetX - curX, targetNorth - curNorth) > 0.05) {
    const dx = targetX - curX;
    const dn = targetNorth - curNorth;
    const dist = Math.hypot(dx, dn);
    const step = Math.min(dist, 0.9);
    curX += (dx / dist) * step;
    curNorth += (dn / dist) * step;
    client.send({ type: 'move', x: curX, north: curNorth, angle: 0, sitting: false });
    await new Promise((resolve) => setTimeout(resolve, 180));
  }
}

function findStandableNearBench(bench, minDist = 0.85, maxDist = BENCH_SIT_MAX_HORIZONTAL - 0.1) {
  const pose = findStandableOffset(bench.x, bench.north, bench.floor, {
    radii: [0.95, 1.25, 1.6, 1.95, 2.25],
    baseAngle: bench.yaw,
    prefer: (candidate) => {
      const dist = Math.hypot(candidate.x - bench.x, candidate.north - bench.north);
      return (
        dist >= minDist &&
        dist <= maxDist &&
        canStand(candidate.x, candidate.north, candidate.floor)
      );
    },
  });
  assert.ok(pose, `expected standable position near bench ${bench.id}`);
  return pose;
}

test('all 226 benches have valid seat metadata and a canStand-valid exit pose', () => {
  assert.equal(benches.length, 226);
  let bistroCount = 0;
  let standardCount = 0;
  for (const bench of benches) {
    const meta = getBenchSeatMetadata(bench);
    assert.ok(meta.slotOffsets.length >= 1, `expected at least 1 slot for ${bench.id}`);
    if (/bistro/i.test(bench.name) || /bistro/i.test(bench.id)) {
      bistroCount += 1;
      assert.equal(meta.seatHeight, BISTRO_CHAIR_SEAT_HEIGHT);
      assert.equal(meta.sitDrop, BISTRO_SIT_BODY_DROP);
      assert.equal(meta.slotOffsets.length, 1);
    } else if (bench.label !== 'Sit at Conference Table') {
      standardCount += 1;
      assert.equal(meta.seatHeight, STANDARD_BENCH_SEAT_HEIGHT);
      assert.equal(meta.sitDrop, STANDARD_SIT_BODY_DROP);
      assert.equal(meta.slotOffsets.length, 3);
    }
    const exitPose = findStandableOffset(bench.x, bench.north, bench.floor, {
      radii: [0.85, 1.0, 1.3, 1.6, 2.0, 2.5, 3.0],
      baseAngle: bench.yaw,
    });
    assert.ok(
      exitPose && canStand(exitPose.x, exitPose.north, exitPose.floor),
      `expected canStand-valid exit for bench ${bench.id}`,
    );
  }
  assert.ok(bistroCount >= 40, `expected at least 40 bistro chairs, found ${bistroCount}`);
  assert.ok(standardCount >= 150, `expected at least 150 standard benches, found ${standardCount}`);
});

test('server-validated bench sitting snaps local and remote views, supports multi-slot occupancy, and rejects invalid/out-of-range requests', async (t) => {
  const realBench = benches.find(
    (b) => !canStand(b.x, b.north, b.floor) && b.label === 'Sit & Rest',
  );
  assert.ok(realBench, 'expected a collider-enclosed standard bench');
  const nearPose = findStandableNearBench(realBench);
  assert.ok(canStand(nearPose.x, nearPose.north, nearPose.floor));

  const [spawnX, spawnNorth, spawnFloor = 0] = spawns[0];
  const benchX = spawnX;
  const benchNorth = spawnNorth + 1.8;
  const farBistroX = spawnX + 6.0;
  const farBistroNorth = spawnNorth + 1.8;

  const customBenches = [
    {
      id: 'test-plaza-bench',
      name: 'Test Plaza Bench',
      x: benchX,
      north: benchNorth,
      floor: spawnFloor,
      yaw: Math.PI,
      label: 'Sit & Rest',
    },
    {
      id: 'test-cafe-bistro',
      name: 'Café Plaza Bistro 1',
      x: farBistroX,
      north: farBistroNorth,
      floor: spawnFloor,
      yaw: Math.PI / 2,
      label: 'Sit & Sip Café de Olla',
    },
  ];
  const isBlockedBenchCollider = (x, north) =>
    (Math.abs(x - benchX) <= 1.1 && Math.abs(north - benchNorth) <= 0.45) ||
    (Math.abs(x - farBistroX) <= 0.45 && Math.abs(north - farBistroNorth) <= 0.45);
  const customCanStand = (x, north, floor) =>
    Math.abs(floor - spawnFloor) <= 0.05 && !isBlockedBenchCollider(x, north);
  const customFloorAt = (x, north) => (isBlockedBenchCollider(x, north) ? undefined : spawnFloor);
  const customMoveFloor = (_x0, _n0, x1, n1, f0) =>
    customCanStand(x1, n1, f0) ? spawnFloor : undefined;
  const customFindStandable = (x, north, floor) => {
    for (const r of [0.85, 1.2, 1.6]) {
      if (customCanStand(x, north - r, floor)) return { x, north: north - r, floor };
      if (customCanStand(x, north + r, floor)) return { x, north: north + r, floor };
    }
    return { x: spawnX, north: spawnNorth, floor: spawnFloor };
  };

  const { origin } = await startRoomServer(t, {
    benches: customBenches,
    canStand: customCanStand,
    floorAt: customFloorAt,
    moveFloor: customMoveFloor,
    findStandableOffset: customFindStandable,
  });

  const a = await joinRoomClient(t, origin, 'Alma');
  const b = await joinRoomClient(t, origin, 'Beto');
  await a.nextPacket('join');
  const c = await joinRoomClient(t, origin, 'Clara');
  await a.nextPacket('join');
  await b.nextPacket('join');
  const d = await joinRoomClient(t, origin, 'Diego');
  await a.nextPacket('join');
  await b.nextPacket('join');
  await c.nextPacket('join');

  // 1. Invalid bench ID is rejected without moving the player
  a.send({ type: 'seat', mode: 'sit', benchId: 'does-not-exist' });
  const invalidReject = await a.nextPacket('seat_rejected');
  assert.equal(invalidReject.reason, 'invalid_bench');

  // 2. Out-of-range bench (> 2.45 m away) is rejected
  a.send({ type: 'seat', mode: 'sit', benchId: 'test-cafe-bistro' });
  const rangeReject = await a.nextPacket('seat_rejected');
  assert.equal(rangeReject.reason, 'out_of_range');

  // Walk b, c, d within 2.45 m of test-plaza-bench (they spawn on distinct spawn points)
  await Promise.all([
    walkNear(b, benchX - 0.4, benchNorth - 1.5),
    walkNear(c, benchX + 0.4, benchNorth - 1.5),
    walkNear(d, benchX, benchNorth - 1.6),
  ]);

  // 3. Three players sit on test-plaza-bench (within 2.45 m of spawn) and receive distinct slots
  const expected0 = computeBenchSlotPose(customBenches[0], 0);
  const expected1 = computeBenchSlotPose(customBenches[0], 1);
  const expected2 = computeBenchSlotPose(customBenches[0], 2);

  a.send({ type: 'seat', mode: 'sit', benchId: 'test-plaza-bench' });
  const seatA = await a.nextPacket('seat');
  assert.equal(seatA.mode, 'sit');
  assert.equal(seatA.slotIndex, 0);
  assert.ok(Math.abs(seatA.x - expected0.x) < 1e-4);
  assert.ok(Math.abs(seatA.north - expected0.north) < 1e-4);
  assert.equal(seatA.sitting, true);
  assert.equal(seatA.sitDrop, STANDARD_SIT_BODY_DROP);

  // Remote peer receives seated bench coordinates, yaw, and sitDrop
  const remoteA = await waitForMove(b, a.welcome.self.id, (m) => m.sitting === true);
  assert.equal(remoteA.x, quantizeMoveCoord(expected0.x));
  assert.equal(remoteA.north, quantizeMoveCoord(expected0.north));
  assert.equal(remoteA.sitDrop, STANDARD_SIT_BODY_DROP);

  // Turning while seated on collider-enclosed bench succeeds without kicking off the bench
  a.send({
    type: 'move',
    x: seatA.x,
    north: seatA.north,
    angle: 1.25,
    sitting: true,
  });
  const turnedA = await waitForMove(
    b,
    a.welcome.self.id,
    (m) => m.sitting === true && Math.abs(m.angle - 1.25) < 1e-3,
  );
  assert.equal(turnedA.x, quantizeMoveCoord(expected0.x));
  assert.equal(turnedA.north, quantizeMoveCoord(expected0.north));

  b.send({ type: 'seat', mode: 'sit', benchId: 'test-plaza-bench' });
  const seatB = await b.nextPacket('seat');
  assert.equal(seatB.slotIndex, 1);
  assert.ok(Math.abs(seatB.x - expected1.x) < 1e-4);

  c.send({ type: 'seat', mode: 'sit', benchId: 'test-plaza-bench' });
  const seatC = await c.nextPacket('seat');
  assert.equal(seatC.slotIndex, 2);
  assert.ok(Math.abs(seatC.x - expected2.x) < 1e-4);

  // 4th player on the 3-slot bench is rejected as occupied
  d.send({ type: 'seat', mode: 'sit', benchId: 'test-plaza-bench' });
  const occupiedReject = await d.nextPacket('seat_rejected');
  assert.equal(occupiedReject.reason, 'occupied');

  // 4. Standing up restores a canStand-valid pre-sit coordinate and frees the slot
  a.send({ type: 'seat', mode: 'stand' });
  const stoodA = await a.nextPacket('seat');
  assert.equal(stoodA.mode, 'stand');
  assert.equal(stoodA.sitting, false);
  assert.ok(
    customCanStand(stoodA.x, stoodA.north, stoodA.floor),
    'expected stand-up coordinate to be standable',
  );

  // Now Diego can take the freed slot 0
  d.send({ type: 'seat', mode: 'sit', benchId: 'test-plaza-bench' });
  const seatD = await d.nextPacket('seat');
  assert.equal(seatD.mode, 'sit');
  assert.equal(seatD.slotIndex, 0);

  // 5. Standing up via ordinary move (sitting: false) restores a standable position
  b.send({
    type: 'move',
    x: benchX - 0.4,
    north: benchNorth - 1.6,
    angle: 0.2,
    sitting: false,
  });
  const movedB = await waitForMove(a, b.welcome.self.id, (m) => m.sitting === false);
  assert.equal(movedB.sitting, false);
  assert.ok(customCanStand(movedB.x, movedB.north, movedB.floor));
});

test('bistro chair reports lower sitDrop and disconnected seated players resume at a standable coordinate', async (t) => {
  const [spawnX, spawnNorth, spawnFloor = 0] = spawns[0];
  const bistroX = spawnX;
  const bistroNorth = spawnNorth + 1.6;
  const bistro = {
    id: 'test-bistro-1',
    name: 'Café Plaza Bistro 1',
    x: bistroX,
    north: bistroNorth,
    floor: spawnFloor,
    yaw: Math.PI,
    label: 'Sit & Sip Café de Olla',
  };
  const isBlocked = (x, north) =>
    Math.abs(x - bistroX) <= 0.5 && Math.abs(north - bistroNorth) <= 0.5;
  const customCanStand = (x, north, floor) =>
    Math.abs(floor - spawnFloor) <= 0.05 && !isBlocked(x, north);
  const customMoveFloor = (_x0, _n0, x1, n1, f0) =>
    customCanStand(x1, n1, f0) ? spawnFloor : undefined;
  const customFindStandable = (x, north, floor) => ({ x, north: north - 1.2, floor });

  const { origin } = await startRoomServer(t, {
    benches: [bistro],
    canStand: customCanStand,
    floorAt: (x, north) => (isBlocked(x, north) ? undefined : spawnFloor),
    moveFloor: customMoveFloor,
    findStandableOffset: customFindStandable,
  });

  const a = await joinRoomClient(t, origin, 'Elena');
  const b = await joinRoomClient(t, origin, 'Mateo');
  await a.nextPacket('join');

  // Elena sits on the bistro chair within 2.45 m of spawn
  a.send({ type: 'seat', mode: 'sit', benchId: 'test-bistro-1' });
  const seatA = await a.nextPacket('seat');
  assert.equal(seatA.sitting, true);
  assert.equal(seatA.sitDrop, BISTRO_SIT_BODY_DROP);
  assert.equal(customCanStand(seatA.x, seatA.north, seatA.floor), false);

  // Single-seat bistro chair rejects 2nd player while occupied
  await walkNear(b, bistroX - 0.3, bistroNorth - 1.4);
  b.send({ type: 'seat', mode: 'sit', benchId: 'test-bistro-1' });
  const rejectB = await b.nextPacket('seat_rejected');
  assert.equal(rejectB.reason, 'occupied');

  // Disconnect Elena while seated; slot frees immediately and resume coordinate is standable
  const resumeToken = a.welcome.resumeToken;
  await a.close();
  const leavePacket = await b.nextPacket('leave');
  assert.equal(leavePacket.id, a.welcome.self.id);

  // Mateo can now sit on the freed bistro chair
  b.send({ type: 'seat', mode: 'sit', benchId: 'test-bistro-1' });
  const seatB = await b.nextPacket('seat');
  assert.equal(seatB.mode, 'sit');
  assert.equal(seatB.sitDrop, BISTRO_SIT_BODY_DROP);

  // Elena reconnects with resumeToken and resumes standing at a canStand-valid coordinate
  const aResumed = await joinRoomClient(t, origin, 'Elena', { resumeToken });
  assert.equal(aResumed.welcome.resumed, true);
  assert.equal(aResumed.welcome.self.sitting, false);
  assert.ok(
    customCanStand(
      aResumed.welcome.self.x,
      aResumed.welcome.self.north,
      aResumed.welcome.self.floor,
    ),
    'expected reconnecting seated player to resume at a standable coordinate',
  );
});

test('hud-session bench activation sends server seat request and updates minimap with positionChanged: true', () => {
  const hudSrc = readFileSync(new URL('../src/hud-session.js', import.meta.url), 'utf8');
  const benchMatch = hudSrc.match(
    /if\s*\(act\.type === 'bench'\)\s*\{([\s\S]*?)\n {6}return;\n {4}\}/,
  );
  assert.ok(benchMatch, 'expected bench interaction handler in src/hud-session.js');
  const body = benchMatch[1];
  assert.match(body, /type:\s*'seat',\s*mode:\s*'sit',\s*benchId:\s*act\.bench\.id/);
  assert.match(body, /districtMap\?\.syncSelf\(\{\s*positionChanged:\s*true\s*\}\)/);
  assert.doesNotMatch(body, /districtMap\?\.syncSelf\(\{\s*positionChanged:\s*false\s*\}\)/);
});
