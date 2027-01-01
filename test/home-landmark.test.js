import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { spawns, spots } from '../shared/navigation.js';
import { startEarlyRoomJoin } from '../src/room-occupancy.js';
import { connectRoomClient, startRoomServer } from './helpers/room-ws-harness.js';

const hudSettingsSrc = readFileSync(
  new URL('../src/hud-settings-popover.js', import.meta.url),
  'utf8',
);

function distance2d(a, b) {
  return Math.hypot(a.x - b.x, a.north - b.north);
}

test('server spawns visitor at saved homeSpotId on fresh non-invite join and falls back to Marigold Bridge when unknown or cleared', async (t) => {
  const { origin } = await startRoomServer(t);
  const [defaultSpawnX, defaultSpawnNorth] = spawns[0];
  const defaultSpawn = { x: defaultSpawnX, north: defaultSpawnNorth };

  // Pick a landmark far from Marigold Bridge so spawn location is unambiguous
  const targetSpot = spots.find((spot) => distance2d(spot, defaultSpawn) > 15);
  assert.ok(targetSpot, 'Expected at least one landmark far from default Marigold Bridge spawn');

  // 1. Fresh non-invite join with valid homeSpotId spawns near that landmark
  const homeClient = connectRoomClient(t, origin);
  await homeClient.ready();
  homeClient.send({ type: 'join', name: 'Elena', homeSpotId: targetSpot.id });
  const homeWelcome = await homeClient.nextPacket('welcome');
  assert.ok(
    distance2d(homeWelcome.self, targetSpot) <= 4.5,
    `Expected spawn near ${targetSpot.id} (${targetSpot.x}, ${targetSpot.north}), got (${homeWelcome.self.x}, ${homeWelcome.self.north})`,
  );
  assert.ok(
    distance2d(homeWelcome.self, defaultSpawn) > 10,
    'Expected home landmark spawn to differ from Marigold Bridge default spawn',
  );
  await homeClient.close();

  // 2. Stale / unknown homeSpotId falls back cleanly to Marigold Bridge without error
  const staleClient = connectRoomClient(t, origin);
  await staleClient.ready();
  staleClient.send({ type: 'join', name: 'Miguel', homeSpotId: 'removed-or-unknown-spot' });
  const staleWelcome = await staleClient.nextPacket('welcome');
  assert.ok(
    distance2d(staleWelcome.self, defaultSpawn) <= 4.0,
    `Expected fallback to Marigold Bridge spawn, got (${staleWelcome.self.x}, ${staleWelcome.self.north})`,
  );
  await staleClient.close();

  // 3. Clearing homeSpotId (omitting it) returns to default Marigold Bridge spawn
  const clearedClient = connectRoomClient(t, origin);
  await clearedClient.ready();
  clearedClient.send({ type: 'join', name: 'Hector' });
  const clearedWelcome = await clearedClient.nextPacket('welcome');
  assert.ok(
    distance2d(clearedWelcome.self, defaultSpawn) <= 4.0,
    `Expected default Marigold Bridge spawn when homeSpotId omitted, got (${clearedWelcome.self.x}, ${clearedWelcome.self.north})`,
  );
  await clearedClient.close();
});

test('invite links and resume tokens always override homeSpotId on join', async (t) => {
  const { origin } = await startRoomServer(t);
  const [defaultSpawnX, defaultSpawnNorth] = spawns[0];
  const defaultSpawn = { x: defaultSpawnX, north: defaultSpawnNorth };

  const farSpots = spots.filter((spot) => distance2d(spot, defaultSpawn) > 15);
  assert.ok(farSpots.length >= 2, 'Expected at least two landmarks far from default spawn');
  const homeSpot = farSpots[0];
  const inviteSpot = farSpots.find((spot) => distance2d(spot, homeSpot) > 10) ?? farSpots[1];
  assert.ok(distance2d(homeSpot, inviteSpot) > 5);

  // 1. Invite overrides homeSpotId
  const invitedClient = connectRoomClient(t, origin);
  await invitedClient.ready();
  invitedClient.send({
    type: 'join',
    name: 'Sofia',
    homeSpotId: homeSpot.id,
    invite: { spotId: inviteSpot.id },
  });
  const inviteWelcome = await invitedClient.nextPacket('welcome');
  assert.ok(
    distance2d(inviteWelcome.self, inviteSpot) <= 4.5,
    `Expected invite spot ${inviteSpot.id} to override homeSpotId ${homeSpot.id}`,
  );

  // 2. Resume token overrides homeSpotId
  const resumeToken = inviteWelcome.resumeToken;
  assert.ok(resumeToken, 'Expected welcome packet to include resumeToken');
  const savedPose = { x: inviteWelcome.self.x, north: inviteWelcome.self.north };
  await invitedClient.close();

  const resumedClient = connectRoomClient(t, origin);
  await resumedClient.ready();
  resumedClient.send({
    type: 'join',
    name: 'Sofia',
    resumeToken,
    homeSpotId: homeSpot.id,
  });
  const resumedWelcome = await resumedClient.nextPacket('welcome');
  assert.equal(resumedWelcome.resumed, true);
  assert.ok(
    distance2d(resumedWelcome.self, savedPose) <= 1.0,
    'Expected resume token pose to override homeSpotId',
  );
  await resumedClient.close();
});

test('Go Home reuses standard spot teleport handler and enforces cooldown', async (t) => {
  const { origin } = await startRoomServer(t, { teleportIntervalMs: 5_000 });
  const targetSpot = spots[0];

  const client = connectRoomClient(t, origin);
  await client.ready();
  client.send({ type: 'join', name: 'Dante' });
  await client.nextPacket('welcome');

  client.send({ type: 'teleport', targetType: 'spot', spotId: targetSpot.id });
  const firstTeleport = await client.nextPacket('teleport');
  assert.equal(firstTeleport.targetType, 'spot');
  assert.equal(firstTeleport.spotId, targetSpot.id);

  // Immediate second Go Home / spot teleport is rejected with cooldown
  client.send({ type: 'teleport', targetType: 'spot', spotId: targetSpot.id });
  const rejected = await client.nextPacket('teleport_rejected');
  assert.equal(rejected.reason, 'cooldown');
  assert.ok(rejected.retryAfterMs > 0);

  await client.close();
});

test('startEarlyRoomJoin sends homeSpotId only when no invite is set', () => {
  const sentFrames = [];
  class MockWebSocket {
    static OPEN = 1;
    static CLOSED = 3;
    OPEN = 1;
    CLOSED = 3;
    readyState = 1;
    constructor(url) {
      this.url = url;
      this.listeners = new Map();
    }
    addEventListener(type, fn) {
      if (!this.listeners.has(type)) this.listeners.set(type, new Set());
      this.listeners.get(type).add(fn);
    }
    removeEventListener(type, fn) {
      this.listeners.get(type)?.delete(fn);
    }
    send(raw) {
      sentFrames.push(JSON.parse(raw));
    }
    close() {
      this.readyState = 3;
    }
  }

  const spotId = spots[0].id;
  const fresh = startEarlyRoomJoin({
    roomId: 'main',
    name: 'Elena',
    homeSpotId: spotId,
    baseHref: 'http://localhost:3000/',
    WebSocketImpl: MockWebSocket,
  });
  fresh.dispose();

  const invited = startEarlyRoomJoin({
    roomId: 'main',
    name: 'Elena',
    invite: { spotId },
    homeSpotId: spotId,
    baseHref: 'http://localhost:3000/',
    WebSocketImpl: MockWebSocket,
  });
  invited.dispose();

  assert.equal(sentFrames.length, 2);
  assert.equal(sentFrames[0].homeSpotId, spotId);
  assert.equal(sentFrames[0].invite, undefined);
  assert.deepEqual(sentFrames[1].invite, { spotId });
  assert.equal(sentFrames[1].homeSpotId, undefined);
});

test('Settings Help & recovery wires Go Home to spot teleport while keeping Respawn routed to spawn', () => {
  assert.match(
    hudSettingsSrc,
    /settingsGoHomeButton\?\.addEventListener\('click'[\s\S]*?requestTeleport\(\{\s*targetType:\s*'spot',\s*spotId\s*\}\)/,
    'Expected #settings-go-home to reuse spot teleport',
  );
  assert.match(
    hudSettingsSrc,
    /settingsRespawnButton\?\.addEventListener\('click'[\s\S]*?requestTeleport\(\{\s*targetType:\s*'spawn'\s*\}\)/,
    'Expected #settings-respawn to remain routed to Marigold Bridge spawn teleport',
  );
});
