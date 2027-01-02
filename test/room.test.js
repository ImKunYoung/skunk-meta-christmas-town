import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { performance } from 'node:perf_hooks';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { PerspectiveCamera, Scene } from 'three';
import { WebSocket } from 'ws';
import { CHAT_REACTION_EMOJIS } from '../shared/chat-reactions.js';
import {
  CREDIT_SPEED_MARGIN,
  MAX_CREDIT,
  MAX_FRAME_STEP_SECONDS,
  MOVE_SEND_INTERVAL_MS,
} from '../shared/movement-constants.js';
import {
  allTransitPlatforms,
  canStand,
  floorAt,
  moveFloor,
  RUN_SPEED,
  resolveSlidingStep,
  spawns,
  spots,
} from '../shared/navigation.js';
import { createNavigation } from '../shared/navigation-core.js';
import { quantizeMoveCoord } from '../shared/navigation-shared.js';
import {
  CABLE_CABIN_OFFSET_Y,
  getTransitVehicle,
  isPositionOnVehicleRoute,
} from '../shared/transit.js';
import {
  directionalVoiceVolume,
  FULL_VOLUME_METRES,
  resolvePrivateVoiceZone,
  resolveSpotlightVoiceZone,
  SILENT_METRES,
  VOICE_FRAME_MS,
  VOICE_HEADER_BYTES,
  VOICE_ID_BYTES,
  VOICE_SAMPLES,
  voiceVolume,
} from '../shared/voice.js';
import { createCharacter, createCharacterSystem } from '../src/character.js';
import { buildRoomWsUrl, joinRoomClient, startRoomServer } from './helpers/room-ws-harness.js';
import { worldCounts } from './helpers/world-manifest.js';

async function openRaw(origin, options = {}, roomId) {
  const wire = new WebSocket(buildRoomWsUrl(origin, roomId), { origin, ...options });
  await once(wire, 'open');
  return wire;
}

async function expectUpgradeStatus(origin, status, options = {}, roomId) {
  const wire = new WebSocket(buildRoomWsUrl(origin, roomId), { origin, ...options });
  const [error] = await once(wire, 'error');
  assert.match(error.message, new RegExp(`\\b${status}\\b`));
}

async function expectRejectedJoin(wire, name, expectedCode) {
  const inbox = [];
  wire.on('message', (data) => inbox.push(JSON.parse(data.toString())));
  const closed = once(wire, 'close');
  wire.send(JSON.stringify({ type: 'join', name }));
  const [code] = await closed;
  assert.equal(code, expectedCode);
  const errorPacket = inbox.find((packet) => packet.type === 'error');
  assert.ok(errorPacket, 'expected an error packet before socket close');
  return errorPacket;
}

async function takeMove(client, id) {
  const packet = await client.nextPacket('moves');
  assert.ok(Array.isArray(packet.moves) && packet.moves.length > 0);
  return id ? packet.moves.find((entry) => entry.id === id) : packet.moves[0];
}

test('visitors see live positions, do not receive old chat, and are removed on both exits', async (t) => {
  const { origin, stop, port } = await startRoomServer(t);
  const a = await joinRoomClient(t, origin, 'Alma');
  const aSelf = a.welcome.self;
  assert.equal(aSelf.floor, 0);
  assert.deepEqual(a.welcome.players, []);
  a.send({ type: 'chat', text: 'Only current visitors hear this.' });
  assert.equal((await a.nextPacket('chat')).text, 'Only current visitors hear this.');

  const b = await joinRoomClient(t, origin, 'Beto');
  assert.deepEqual(b.welcome.players, [aSelf]);
  assert.deepEqual((await a.nextPacket('join')).player, b.welcome.self);
  a.send({ type: 'move', x: 0.25, north: aSelf.north + 0.2, floor: 12, angle: 0.9 });
  const moved = await takeMove(b, aSelf.id);
  assert.equal(moved.id, aSelf.id);
  assert.equal(moved.x, 0.25);
  assert.equal(moved.north, aSelf.north + 0.2);
  assert.equal(moved.floor, aSelf.floor, 'the room ignores a submitted elevation');
  a.send({ type: 'move', x: 0, north: 81, angle: 0 });
  const corrected = await a.nextPacket('position');
  assert.deepEqual(corrected, {
    type: 'position',
    x: moved.x,
    north: moved.north,
    floor: aSelf.floor,
    riding: false,
  });

  b.send({ type: 'chat', text: '<b>Viva</b>' });
  assert.equal((await a.nextPacket('chat')).text, '<b>Viva</b>');
  assert.equal(
    (await b.nextPacket('chat')).text,
    '<b>Viva</b>',
    'old chat was not replayed before live chat',
  );

  const bClosed = once(b.ws, 'close');
  b.send({ type: 'leave' });
  assert.deepEqual(await a.nextPacket('leave'), { type: 'leave', id: b.welcome.self.id });
  await bClosed;

  const rejoined = await joinRoomClient(t, origin, 'Beto');
  assert.notEqual(rejoined.welcome.self.id, b.welcome.self.id);
  assert.equal(rejoined.welcome.players.length, 1);
  await a.nextPacket('join');
  rejoined.ws.terminate();
  assert.equal((await a.nextPacket('leave')).id, rejoined.welcome.self.id);

  await stop();
  const again = await startRoomServer(t, { port: port });
  const reset = await joinRoomClient(t, again.origin, 'Alma');
  assert.deepEqual(reset.welcome.players, []);
  reset.send({ type: 'chat', text: 'New process state.' });
  assert.equal((await reset.nextPacket('chat')).text, 'New process state.');
});

test('the room relays only valid microphone frames while enabled, never back to the speaker', async (t) => {
  const { origin } = await startRoomServer(t);
  const a = await joinRoomClient(t, origin, 'Sol');
  const b = await joinRoomClient(t, origin, 'Luna');
  const { x, north, id } = a.welcome.self;
  const frame = Buffer.alloc(VOICE_SAMPLES, 0x91);
  let syncAngle = 0;
  async function sync() {
    // Both binary and position messages traverse the same ordered connection.
    syncAngle += 0.1;
    a.send({ type: 'move', x, north, angle: syncAngle });
    await takeMove(b, id);
  }

  a.ws.send(frame);
  await sync();
  assert.equal(b.binaryFrames.length, 0);

  a.send({ type: 'mic', enabled: true });
  a.ws.send(frame.subarray(1));
  a.ws.send(frame);
  await sync();
  assert.equal(b.binaryFrames.length, 1);
  const [heard] = b.binaryFrames;
  assert.equal(heard.toString('ascii', 0, VOICE_ID_BYTES), id);
  assert.equal(heard[VOICE_ID_BYTES], 255);
  assert.deepEqual(heard.subarray(VOICE_HEADER_BYTES), frame);
  assert.equal(a.binaryFrames.length, 0);

  a.send({ type: 'mic', enabled: false });
  a.ws.send(frame);
  await sync();
  assert.equal(b.binaryFrames.length, 1);
});

test('the room throttles voice frame bursts to VOICE_BURST and recovers after VOICE_FRAME_MS', async (t) => {
  let fakeNow = 80_000;
  t.mock.method(performance, 'now', () => fakeNow);

  const { origin } = await startRoomServer(t, { moveFlushIntervalMs: 5 });
  const speaker = await joinRoomClient(t, origin, 'Sol');
  const listener = await joinRoomClient(t, origin, 'Luna');
  await speaker.nextPacket('join');

  const { x, north, id } = speaker.welcome.self;
  let syncAngle = 0;
  async function syncMove() {
    syncAngle += 0.1;
    speaker.send({ type: 'move', x, north, angle: syncAngle });
    await takeMove(listener, id);
  }

  speaker.send({ type: 'mic', enabled: true });
  await listener.nextPacket('voice');

  // Sending 10 frames at a fixed timestamp relays only the initial VOICE_BURST (5) frames.
  for (let i = 1; i <= 10; i++) {
    speaker.ws.send(Buffer.alloc(VOICE_SAMPLES, i));
  }
  speaker.send({ type: 'chat', text: 'voice-burst-barrier' });
  await listener.nextPacket('chat');
  assert.equal(listener.binaryFrames.length, 5);
  for (let i = 0; i < 5; i++) {
    assert.equal(listener.binaryFrames[i][VOICE_HEADER_BYTES], i + 1);
  }

  // Advancing less than one VOICE_FRAME_MS does not refill a full voice token.
  fakeNow += VOICE_FRAME_MS - 1;
  speaker.ws.send(Buffer.alloc(VOICE_SAMPLES, 0x21));
  await syncMove();
  assert.equal(listener.binaryFrames.length, 5);

  // Completing one full VOICE_FRAME_MS refills 1 token; a second immediate frame is dropped.
  fakeNow += 1;
  speaker.ws.send(Buffer.alloc(VOICE_SAMPLES, 0x22));
  speaker.ws.send(Buffer.alloc(VOICE_SAMPLES, 0x23));
  await syncMove();
  assert.equal(listener.binaryFrames.length, 6);
  assert.equal(listener.binaryFrames[5][VOICE_HEADER_BYTES], 0x22);

  // Backward clock jitter clamps elapsed time to 0 and does not corrupt subsequent refills.
  fakeNow -= 100;
  speaker.ws.send(Buffer.alloc(VOICE_SAMPLES, 0x24));
  await syncMove();
  assert.equal(listener.binaryFrames.length, 6);

  fakeNow += VOICE_FRAME_MS;
  speaker.ws.send(Buffer.alloc(VOICE_SAMPLES, 0x25));
  await syncMove();
  assert.equal(listener.binaryFrames.length, 7);
  assert.equal(listener.binaryFrames[6][VOICE_HEADER_BYTES], 0x25);
});

test('the room includes mic state in welcome and join payloads and broadcasts mic toggles', async (t) => {
  const { origin } = await startRoomServer(t);
  const a = await joinRoomClient(t, origin, 'Sol');
  assert.equal(a.welcome.self.mic, false);

  const b = await joinRoomClient(t, origin, 'Luna');
  assert.equal(b.welcome.self.mic, false);
  assert.equal(b.welcome.players[0].mic, false);
  const bJoined = await a.nextPacket('join');
  assert.equal(bJoined.player.mic, false);

  a.send({ type: 'mic', enabled: true });
  const micOn = await b.nextPacket('voice');
  assert.deepEqual(micOn, { type: 'voice', id: a.welcome.self.id, mic: true, speaking: false });

  const c = await joinRoomClient(t, origin, 'Dante');
  const solInWelcome = c.welcome.players.find((p) => p.id === a.welcome.self.id);
  const lunaInWelcome = c.welcome.players.find((p) => p.id === b.welcome.self.id);
  assert.equal(solInWelcome.mic, true);
  assert.equal(lunaInWelcome.mic, false);

  a.send({ type: 'mic', enabled: false });
  assert.deepEqual(await b.nextPacket('voice'), {
    type: 'voice',
    id: a.welcome.self.id,
    mic: false,
    speaking: false,
  });
  assert.deepEqual(await c.nextPacket('voice'), {
    type: 'voice',
    id: a.welcome.self.id,
    mic: false,
    speaking: false,
  });
});

test('voice fades in three dimensions and is silent starting at 12 metres', () => {
  const a = { x: 0, north: 0 };
  assert.equal(voiceVolume(a, { x: 0, north: 3 }, 0), 255);
  assert.equal(voiceVolume(a, { x: 0, north: 6 }, 0), 170);
  assert.equal(voiceVolume(a, { x: 3, north: 4 }, 12), 0);
  assert.equal(voiceVolume(a, { x: 0, north: 12 }, 0), 0);
});

test('the room relays identical full-volume voice frames to multiple clustered listeners', async (t) => {
  const { origin } = await startRoomServer(t);
  const speaker = await joinRoomClient(t, origin, 'Sol');
  const listeners = await Promise.all([
    joinRoomClient(t, origin, 'Luna'),
    joinRoomClient(t, origin, 'Milo'),
    joinRoomClient(t, origin, 'Nora'),
  ]);
  const { x, north, id } = speaker.welcome.self;
  const frame1 = Buffer.alloc(VOICE_SAMPLES, 0x55);
  const frame2 = Buffer.alloc(VOICE_SAMPLES, 0xa7);

  speaker.send({ type: 'mic', enabled: true });
  speaker.ws.send(frame1);
  speaker.ws.send(frame2);
  speaker.send({ type: 'move', x, north, angle: 0.1 });
  await Promise.all(listeners.map((l) => takeMove(l, id)));

  assert.equal(speaker.binaryFrames.length, 0);
  for (const listener of listeners) {
    assert.equal(
      voiceVolume(
        speaker.welcome.self,
        listener.welcome.self,
        speaker.welcome.self.floor - listener.welcome.self.floor,
      ),
      255,
    );
    assert.equal(listener.binaryFrames.length, 2);
    for (const [index, expectedPayload] of [frame1, frame2].entries()) {
      const heard = listener.binaryFrames[index];
      assert.equal(heard.length, VOICE_HEADER_BYTES + VOICE_SAMPLES);
      assert.equal(heard.toString('ascii', 0, VOICE_ID_BYTES), id);
      assert.equal(heard[VOICE_ID_BYTES], 255);
      assert.deepEqual(heard.subarray(VOICE_HEADER_BYTES), expectedPayload);
    }
  }
});

test('the room relays mixed full-volume, attenuated, and silent voice frames without mutating shared buffers', async (t) => {
  const { origin } = await startRoomServer(t, { maxConnectionsPerIp: 24, maxPlayersPerIp: 24 });
  const visitors = [];
  for (let i = 0; i < 19; i++) visitors.push(await joinRoomClient(t, origin, `Visitor${i}`));

  const speaker = visitors[9];
  const others = visitors.filter((v) => v !== speaker);
  const { x, north, id, floor } = speaker.welcome.self;
  const expectedVolume = (v) =>
    voiceVolume(speaker.welcome.self, v.welcome.self, floor - v.welcome.self.floor);

  const fullListeners = others.filter((v) => expectedVolume(v) === 255);
  const attenuatedListeners = others.filter((v) => {
    const vol = expectedVolume(v);
    return vol > 0 && vol < 255;
  });
  const silentListeners = others.filter((v) => expectedVolume(v) === 0);
  assert.ok(fullListeners.length >= 2, 'expected at least 2 full-volume listeners');
  assert.ok(
    new Set(attenuatedListeners.map(expectedVolume)).size >= 2,
    'expected at least 2 distinct attenuated volumes',
  );
  assert.ok(silentListeners.length >= 1, 'expected at least 1 silent listener beyond 12 metres');

  const frame1 = Buffer.alloc(VOICE_SAMPLES, 0x73);
  speaker.send({ type: 'mic', enabled: true });
  speaker.ws.send(frame1);
  speaker.send({ type: 'move', x, north, angle: 0.1 });
  await Promise.all(others.map((v) => takeMove(v, id)));

  assert.equal(speaker.binaryFrames.length, 0);
  for (const listener of others) {
    const vol = expectedVolume(listener);
    if (vol === 0) {
      assert.equal(listener.binaryFrames.length, 0);
      continue;
    }
    assert.equal(listener.binaryFrames.length, 1);
    const [heard] = listener.binaryFrames;
    assert.equal(heard.length, VOICE_HEADER_BYTES + VOICE_SAMPLES);
    assert.equal(heard.toString('ascii', 0, VOICE_ID_BYTES), id);
    assert.equal(heard[VOICE_ID_BYTES], vol);
    assert.deepEqual(heard.subarray(VOICE_HEADER_BYTES), frame1);
  }

  // Remove all full-volume listeners and verify attenuated-only + silent delivery works when fullFrame stays null.
  for (const listener of fullListeners) {
    const closed = once(listener.ws, 'close');
    listener.send({ type: 'leave' });
    await closed;
    await speaker.nextPacket('leave');
  }

  const remaining = [...attenuatedListeners, ...silentListeners];
  const frame2 = Buffer.alloc(VOICE_SAMPLES, 0x3c);
  speaker.ws.send(frame2);
  speaker.send({ type: 'move', x, north, angle: 0.2 });
  await Promise.all(remaining.map((v) => takeMove(v, id)));

  for (const listener of attenuatedListeners) {
    assert.equal(listener.binaryFrames.length, 2);
    const heard = listener.binaryFrames[1];
    assert.equal(heard.length, VOICE_HEADER_BYTES + VOICE_SAMPLES);
    assert.equal(heard.toString('ascii', 0, VOICE_ID_BYTES), id);
    assert.equal(heard[VOICE_ID_BYTES], expectedVolume(listener));
    assert.deepEqual(heard.subarray(VOICE_HEADER_BYTES), frame2);
  }
  for (const listener of silentListeners) {
    assert.equal(listener.binaryFrames.length, 0);
  }
});

test('a foreign-origin page cannot join the loopback room', async (t) => {
  const { origin } = await startRoomServer(t);
  const outsider = new WebSocket(origin.replace('http:', 'ws:') + '/room', {
    origin: 'https://example.com',
  });
  const [error] = await once(outsider, 'error');
  assert.match(error.message, /403/);
});

test('localhost and the loopback IP still lead to the same room', async (t) => {
  const { origin, port } = await startRoomServer(t);
  const a = await joinRoomClient(t, origin, 'Alma');
  const b = await joinRoomClient(t, `http://localhost:${port}`, 'Beto');
  assert.equal(b.welcome.players[0].id, a.welcome.self.id);
  assert.equal((await a.nextPacket('join')).player.id, b.welcome.self.id);
});

test('matching Host and Origin are rejected if the hostname is not served by the listener', async (t) => {
  const { origin, port } = await startRoomServer(t);
  const host = `elsewhere.test:${port}`;
  const outsider = new WebSocket(origin.replace('http:', 'ws:') + '/room', {
    origin: `http://${host}`,
    headers: { Host: host },
  });
  const [error] = await once(outsider, 'error');
  assert.match(error.message, /403/);
});

test('the configured HTTPS origin can join and chat through the proxy, but the HTTP origin cannot', async (t) => {
  const front = new URL('https://district.example:8443');
  const { origin } = await startRoomServer(t, { publicOrigin: front });
  const headers = { Host: front.host };
  const forwarded = { origin: front.origin, headers };
  const a = await joinRoomClient(t, origin, 'Alma', { wsOptions: forwarded });
  const b = await joinRoomClient(t, origin, 'Beto', { wsOptions: forwarded });
  assert.equal(b.welcome.players[0].id, a.welcome.self.id);
  b.send({ type: 'chat', text: 'Hello from the district' });
  assert.equal((await a.nextPacket('chat')).text, 'Hello from the district');

  const outsider = new WebSocket(origin.replace('http:', 'ws:') + '/room', {
    origin: `http://${front.host}`,
    headers,
  });
  const [error] = await once(outsider, 'error');
  assert.match(error.message, /403/);
});

test('chat broadcasts include sender id and emotes validate allowed IDs with a 1000 ms cooldown', async (t) => {
  const { origin } = await startRoomServer(t);
  const a = await joinRoomClient(t, origin, 'Alma');
  const b = await joinRoomClient(t, origin, 'Beto');
  await a.nextPacket('join');

  a.send({ type: 'chat', text: 'Hola plaza!' });
  const chatA = await a.nextPacket('chat');
  const chatB = await b.nextPacket('chat');
  assert.equal(chatA.id, a.welcome.self.id);
  assert.equal(chatB.id, a.welcome.self.id);
  assert.equal(chatB.text, 'Hola plaza!');

  // Unknown or non-string emotes are ignored.
  a.send({ type: 'emote', emote: 'backflip' });
  a.send({ type: 'emote', emote: 42 });
  a.send({ type: 'emote', emote: 'wave' });
  const emoteA = await a.nextPacket('emote');
  const emoteB = await b.nextPacket('emote');
  assert.deepEqual(emoteA, { type: 'emote', id: a.welcome.self.id, emote: 'wave' });
  assert.deepEqual(emoteB, { type: 'emote', id: a.welcome.self.id, emote: 'wave' });

  // Rapid spam within 1000 ms is throttled, while another peer can emote immediately.
  a.send({ type: 'emote', emote: 'clap' });
  b.send({ type: 'emote', emote: 'heart' });
  const peerEmoteA = await a.nextPacket('emote');
  const peerEmoteB = await b.nextPacket('emote');
  assert.deepEqual(peerEmoteA, { type: 'emote', id: b.welcome.self.id, emote: 'heart' });
  assert.deepEqual(peerEmoteB, { type: 'emote', id: b.welcome.self.id, emote: 'heart' });
  assert.equal(
    b.inbox.filter((p) => p.type === 'emote').length,
    0,
    'throttled emote must not be broadcast',
  );

  // After 1000 ms cooldown, the original peer can send another valid emote.
  await delay(1050);
  a.send({ type: 'emote', emote: 'cheer' });
  const cheerB = await b.nextPacket('emote');
  assert.deepEqual(cheerB, { type: 'emote', id: a.welcome.self.id, emote: 'cheer' });
});

const CROWN_HUB_WAYPOINTS = [
  [0, 30],
  [0, 48],
  [0, 54],
  [0, 64],
  [0, 74],
  [10, 77],
  [16, 80],
  [21, 80],
  [28, 80],
  [28, 95],
  [28, 98],
  [28, 113],
  [28, 124],
  [37, 124],
  [37, 137],
  [25, 137],
  [25, 126],
  [2, 126],
  [2, 132],
  [0, 141],
  [0, 146],
  [0, 156],
  [-12, 160],
];

async function walkWaypoints(walker, observer, waypoints, advanceClock) {
  let { x, north, floor } = walker.welcome.self;
  for (const [tx, tn] of waypoints) {
    const dist = Math.hypot(tx - x, tn - north);
    const steps = Math.max(1, Math.ceil(dist / 0.9));
    for (let i = 1; i <= steps; i++) {
      const nx = i === steps ? tx : x + ((tx - x) * i) / steps;
      const nn = i === steps ? tn : north + ((tn - north) * i) / steps;
      advanceClock(250);
      walker.send({ type: 'move', x: nx, north: nn, angle: 0 });
      const moved = await takeMove(observer, walker.welcome.self.id);
      assert.equal(moved.id, walker.welcome.self.id);
      floor = moved.floor;
    }
    x = tx;
    north = tn;
  }
  return { x, north, floor };
}

test('transit rejects unknown vehicles and mismatched platforms and prevents voice eavesdropping via ride teleport', async (t) => {
  let fakeNow = 10_000;
  t.mock.method(performance, 'now', () => fakeNow);
  const advanceClock = (ms) => {
    fakeNow += ms;
  };

  const { origin } = await startRoomServer(t, { moveFlushIntervalMs: 1 });
  const victim = await joinRoomClient(t, origin, 'Victim');
  const attacker = await joinRoomClient(t, origin, 'Attacker');
  await victim.nextPacket('join');

  // Victim stays at spawn (0, 3, 0) with mic enabled.
  victim.send({ type: 'mic', enabled: true });

  // Attacker walks to Crown Overlook near teleferico-norte:start ([-24, 158, 8.1]).
  const hubPos = await walkWaypoints(attacker, victim, CROWN_HUB_WAYPOINTS, advanceClock);
  assert.equal(hubPos.x, -12);
  assert.equal(hubPos.north, 160);
  assert.equal(hubPos.floor, 8.1);

  const frame = Buffer.alloc(VOICE_SAMPLES, 0x7a);
  let syncAngle = 0;
  async function sendVoiceAndSync() {
    advanceClock(100);
    syncAngle += 0.1;
    victim.ws.send(frame);
    victim.send({
      type: 'move',
      x: victim.welcome.self.x,
      north: victim.welcome.self.north,
      angle: syncAngle,
    });
    await takeMove(attacker, victim.welcome.self.id);
  }

  // Baseline: attacker is >150m away and receives 0 voice frames.
  await sendVoiceAndSync();
  assert.equal(attacker.binaryFrames.length, 0);

  // Attempt to board an unknown vehicle ID and teleport underground beneath victim at (0, 3, -3).
  attacker.send({ type: 'transit', mode: 'board', vehicle: 'arbitrary-fake-vehicle' });
  attacker.send({ type: 'transit', mode: 'ride', x: 0, north: 3, floor: -3, angle: 0 });
  const correctedFake = await attacker.nextPacket('position');
  assert.deepEqual(correctedFake, {
    type: 'position',
    x: hubPos.x,
    north: hubPos.north,
    floor: hubPos.floor,
    riding: false,
  });

  // Attempt to board a trolley from a cable car platform (mismatched line).
  const trolley = getTransitVehicle('trolley-red');
  const [tx, tn, tf] = trolley.sampler.getPointAt(0);
  attacker.send({ type: 'transit', mode: 'board', vehicle: 'trolley-red' });
  attacker.send({
    type: 'transit',
    mode: 'ride',
    x: tx,
    north: tn,
    floor: tf + trolley.floorOffset,
    angle: 0,
  });
  const correctedMismatch = await attacker.nextPacket('position');
  assert.deepEqual(correctedMismatch, {
    type: 'position',
    x: hubPos.x,
    north: hubPos.north,
    floor: hubPos.floor,
    riding: false,
  });

  // Victim speaks again: attacker must still receive 0 voice frames.
  await sendVoiceAndSync();
  assert.equal(attacker.binaryFrames.length, 0);
});

test('transit ride enforces route geometry, speed limits, and line-scoped disembark while allowing valid rides', async (t) => {
  let fakeNow = 20_000;
  t.mock.method(performance, 'now', () => fakeNow);
  const advanceClock = (ms) => {
    fakeNow += ms;
  };

  const { origin } = await startRoomServer(t, { moveFlushIntervalMs: 1 });
  const observer = await joinRoomClient(t, origin, 'Observer');
  const rider = await joinRoomClient(t, origin, 'Rider');
  await observer.nextPacket('join');

  const hubPos = await walkWaypoints(rider, observer, CROWN_HUB_WAYPOINTS, advanceClock);
  const cable = getTransitVehicle('teleferico-norte-0');

  // Board valid cable car at its start platform.
  rider.send({ type: 'transit', mode: 'board', vehicle: cable.id });

  // Reject off-route coordinates.
  rider.send({ type: 'transit', mode: 'ride', x: 0, north: 3, floor: -3, angle: 0 });
  assert.deepEqual(await rider.nextPacket('position'), {
    type: 'position',
    x: hubPos.x,
    north: hubPos.north,
    floor: hubPos.floor,
    riding: true,
  });

  // Reject instant teleport to the far end of the same cable car route.
  const [endX, endN, endF] = cable.sampler.getPointAt(1);
  rider.send({
    type: 'transit',
    mode: 'ride',
    x: endX,
    north: endN,
    floor: endF + CABLE_CABIN_OFFSET_Y,
    angle: 0,
  });
  assert.deepEqual(await rider.nextPacket('position'), {
    type: 'position',
    x: hubPos.x,
    north: hubPos.north,
    floor: hubPos.floor,
    riding: true,
  });

  // Reject disembark-teleport to the far terminal when still at the start.
  rider.send({ type: 'transit', mode: 'disembark', x: 0, north: 464, floor: 18.9, angle: 0 });
  const disembarkedStart = await rider.nextPacket('position');
  assert.deepEqual(disembarkedStart, {
    type: 'position',
    x: -24,
    north: 158,
    floor: 8.1,
    riding: false,
  });
  await takeMove(observer, rider.welcome.self.id);

  // Re-board and perform a legitimate incremental ride along the cable route.
  rider.send({ type: 'transit', mode: 'board', vehicle: cable.id });
  for (const u of [0, 0.003, 0.006, 0.009]) {
    advanceClock(150);
    const [cx, cn, cf] = cable.sampler.getPointAt(u);
    const cabinFloor = cf + CABLE_CABIN_OFFSET_Y;
    rider.send({ type: 'transit', mode: 'ride', x: cx, north: cn, floor: cabinFloor, angle: 0.25 });
    const moved = await takeMove(observer, rider.welcome.self.id);
    assert.equal(moved.id, rider.welcome.self.id);
    assert.equal(moved.x, quantizeMoveCoord(cx));
    assert.equal(moved.north, quantizeMoveCoord(cn));
    assert.equal(moved.floor, quantizeMoveCoord(cabinFloor));
  }

  // Disembark cleanly at the start station.
  rider.send({ type: 'transit', mode: 'disembark', x: -24, north: 158, floor: 8.1, angle: 0 });
  assert.deepEqual(await rider.nextPacket('position'), {
    type: 'position',
    x: -24,
    north: 158,
    floor: 8.1,
    riding: false,
  });
  await takeMove(observer, rider.welcome.self.id);
});

test('zero-distance move bursts are deduplicated and rapid move bursts are rate-limited', async (t) => {
  const { origin } = await startRoomServer(t);
  const sender = await joinRoomClient(t, origin, 'Sender');
  const observer = await joinRoomClient(t, origin, 'Observer');
  await sender.nextPacket('join');
  const { x, north } = sender.welcome.self;

  // 200 identical zero-distance move frames should broadcast 0 times.
  for (let i = 0; i < 200; i++) {
    sender.send({ type: 'move', x, north, angle: 0 });
  }
  sender.send({ type: 'chat', text: 'noop-barrier' });
  await observer.nextPacket('chat');
  await delay(60);
  const noopMoves = observer.inbox.filter((m) => m.type === 'moves');
  assert.equal(noopMoves.length, 0, 'zero-distance no-op moves must not broadcast');

  // 50 rapid distinct angle updates in a tight burst should be capped to the burst allowance (3).
  for (let i = 1; i <= 50; i++) {
    sender.send({ type: 'move', x, north, angle: i * 0.05 });
  }
  await delay(20);
  // Wait for chat barrier after the burst finishes processing.
  await delay(420);
  sender.send({ type: 'chat', text: 'burst-barrier' });
  await observer.nextPacket('chat');
  const burstMoves = observer.inbox.filter((m) => m.type === 'moves');
  assert.ok(
    burstMoves.length >= 1 && burstMoves.length <= 4,
    `expected rapid burst to be capped, got ${burstMoves.length}`,
  );
  const lastEntry = burstMoves.at(-1).moves.at(-1);
  assert.ok(
    lastEntry.angle <= 0.25,
    `expected rate-limited final angle <= 0.25, got ${lastEntry.angle}`,
  );
});

test('legitimate 55ms movement cadence broadcasts every update normally', async (t) => {
  const { origin } = await startRoomServer(t);
  const walker = await joinRoomClient(t, origin, 'Walker');
  const observer = await joinRoomClient(t, origin, 'Observer');
  await walker.nextPacket('join');
  let { x, north } = walker.welcome.self;

  const steps = 5;
  for (let i = 1; i <= steps; i++) {
    north += 0.1;
    walker.send({ type: 'move', x, north, angle: i * 0.1 });
    const received = await takeMove(observer, walker.welcome.self.id);
    assert.equal(received.id, walker.welcome.self.id);
    assert.ok(Math.abs(received.north - north) < 1e-6);
    if (i < steps) await delay(55);
  }
});

test('transit ride frames are deduplicated, rate-limited on bursts, and broadcast normally at 75ms cadence', async (t) => {
  let fakeNow = performance.now();
  t.mock.method(performance, 'now', () => fakeNow);
  const advanceClock = (ms) => {
    fakeNow += ms;
  };

  const { origin } = await startRoomServer(t, { moveFlushIntervalMs: 5 });
  const rider = await joinRoomClient(t, origin, 'Rider');
  const observer = await joinRoomClient(t, origin, 'Observer');
  await rider.nextPacket('join');

  // Walk to Crown Overlook near teleferico-norte:start using mocked time so boarding succeeds legitimately.
  await walkWaypoints(rider, observer, CROWN_HUB_WAYPOINTS, advanceClock);
  const cable = getTransitVehicle('teleferico-norte-0');

  advanceClock(250);
  rider.send({ type: 'transit', mode: 'board', vehicle: cable.id });
  // Ensure board message is processed before sending ride frames.
  rider.send({ type: 'chat', text: 'boarded' });
  await observer.nextPacket('chat');
  observer.inbox.length = 0;

  // Legitimate 75ms ride cadence: all 5 distinct on-route ride frames should broadcast.
  let lastX = 0;
  let lastN = 0;
  let lastF = 0;
  for (let i = 1; i <= 5; i++) {
    advanceClock(75);
    const [rx, rn, rf] = cable.sampler.getPointAt(i * 0.001);
    const cabinFloor = rf + CABLE_CABIN_OFFSET_Y;
    rider.send({
      type: 'transit',
      mode: 'ride',
      x: rx,
      north: rn,
      floor: cabinFloor,
      angle: i * 0.1,
    });
    const moved = await takeMove(observer, rider.welcome.self.id);
    assert.equal(moved.id, rider.welcome.self.id);
    assert.equal(moved.x, quantizeMoveCoord(rx));
    assert.equal(moved.north, quantizeMoveCoord(rn));
    assert.equal(moved.floor, quantizeMoveCoord(cabinFloor));
    lastX = rx;
    lastN = rn;
    lastF = cabinFloor;
  }

  // Duplicate zero-change ride burst: 100 identical ride frames should produce 0 broadcasts.
  for (let i = 0; i < 100; i++) {
    rider.send({ type: 'transit', mode: 'ride', x: lastX, north: lastN, floor: lastF, angle: 0.5 });
  }
  advanceClock(500);
  rider.send({ type: 'chat', text: 'ride-noop-barrier' });
  await observer.nextPacket('chat');
  await delay(20);
  assert.equal(
    observer.inbox.filter((m) => m.type === 'moves').length,
    0,
    'identical ride frames must not broadcast',
  );

  // Rapid burst of 50 distinct on-route ride frames at the same timestamp should be throttled to burst limit (3)
  // and coalesced into a single moves frame with the 3rd accepted pose.
  for (let i = 1; i <= 50; i++) {
    const [rx, rn, rf] = cable.sampler.getPointAt(0.005 + i * 0.0002);
    rider.send({
      type: 'transit',
      mode: 'ride',
      x: rx,
      north: rn,
      floor: rf + CABLE_CABIN_OFFSET_Y,
      angle: 0.5,
    });
  }
  advanceClock(500);
  rider.send({ type: 'chat', text: 'ride-burst-barrier' });
  await observer.nextPacket('chat');
  const rideBurstBatch = await observer.nextPacket('moves');
  const [expectedX, expectedN, expectedF] = cable.sampler.getPointAt(0.005 + 3 * 0.0002);
  assert.equal(rideBurstBatch.moves.length, 1);
  assert.equal(rideBurstBatch.moves[0].x, quantizeMoveCoord(expectedX));
  assert.equal(rideBurstBatch.moves[0].north, quantizeMoveCoord(expectedN));
  assert.equal(rideBurstBatch.moves[0].floor, quantizeMoveCoord(expectedF + CABLE_CABIN_OFFSET_Y));
});

test('a backpressured victim stays connected during a sender burst', async (t) => {
  const { origin } = await startRoomServer(t);
  const sender = await joinRoomClient(t, origin, 'Attacker');
  const victim = await joinRoomClient(t, origin, 'Victim');
  await sender.nextPacket('join');

  let victimClosed = false;
  victim.ws.on('close', () => {
    victimClosed = true;
  });

  // Pause reads on the victim socket to simulate a slow/backpressured recipient.
  victim.ws._socket.pause();

  const { x, north } = sender.welcome.self;
  const noopMove = JSON.stringify({ type: 'move', x, north, angle: 0 });
  for (let i = 0; i < 2_000; i++) {
    sender.ws.send(noopMove);
  }
  for (let i = 1; i <= 200; i++) {
    sender.send({ type: 'move', x, north, angle: i * 0.05 });
  }

  // Wait for the server to finish processing sender's frames.
  await delay(150);
  assert.equal(victimClosed, false, 'paused victim must not be terminated by sender move bursts');
  assert.equal(victim.ws.readyState, WebSocket.OPEN);

  victim.ws._socket.resume();
  sender.send({ type: 'chat', text: 'still-alive' });
  assert.equal((await victim.nextPacket('chat')).text, 'still-alive');
});

test('per-IP connection cap rejects excess upgrades with 429 and frees capacity on close', async (t) => {
  const { origin } = await startRoomServer(t);
  const sockets = [];
  for (let i = 0; i < 6; i++) sockets.push(await openRaw(origin));

  // Direct mode ignores spoofed X-Forwarded-For headers and still enforces 429.
  await expectUpgradeStatus(origin, 429);
  await expectUpgradeStatus(origin, 429, { headers: { 'X-Forwarded-For': '203.0.113.99' } });

  const closed = once(sockets[0], 'close');
  sockets[0].close();
  await closed;

  const replacement = await openRaw(origin);
  sockets.push(replacement);
  await expectUpgradeStatus(origin, 429);

  for (const s of sockets) if (s.readyState === WebSocket.OPEN) s.terminate();
});

test('global connection cap rejects excess upgrades with 503 across distinct proxied IPs', async (t) => {
  const front = new URL('https://district.example:8443');
  const { origin } = await startRoomServer(t, {
    publicOrigin: front,
    maxConnections: 8,
    maxConnectionsPerIp: 4,
  });
  const sockets = [];

  for (let i = 0; i < 4; i++) {
    sockets.push(
      await openRaw(origin, {
        origin: front.origin,
        headers: { Host: front.host, 'X-Forwarded-For': '198.51.100.1, 203.0.113.10' },
      }),
    );
  }
  // Rightmost valid IP (203.0.113.10) is capped at 4 even if the leftmost spoofed IP changes.
  await expectUpgradeStatus(origin, 429, {
    origin: front.origin,
    headers: { Host: front.host, 'X-Forwarded-For': '198.51.100.99, 203.0.113.10' },
  });

  // Distinct proxied client IP fills the remaining 4 slots up to the global cap of 8.
  for (let i = 0; i < 4; i++) {
    sockets.push(
      await openRaw(origin, {
        origin: front.origin,
        headers: { Host: front.host, 'X-Forwarded-For': '203.0.113.11' },
      }),
    );
  }
  // A third distinct IP hits the global cap (503 Service Unavailable).
  await expectUpgradeStatus(origin, 503, {
    origin: front.origin,
    headers: { Host: front.host, 'X-Forwarded-For': '203.0.113.12' },
  });

  for (const s of sockets) if (s.readyState === WebSocket.OPEN) s.terminate();
});

test('unjoined sockets are closed after the pre-join timeout while joined sockets stay open', async (t) => {
  const { origin } = await startRoomServer(t, { preJoinTimeoutMs: 120 });
  const joined = await joinRoomClient(t, origin, 'Alma');
  const idle = await openRaw(origin);
  const [code] = await once(idle, 'close');
  assert.equal(code, 1008);

  // Joined socket remains open well past the pre-join timeout.
  await new Promise((resolve) => setTimeout(resolve, 180));
  assert.equal(joined.ws.readyState, WebSocket.OPEN);
  joined.ws.terminate();
});

test('one IP cannot claim all 24 slots and rejected joins close the socket after sending error', async (t) => {
  const { origin } = await startRoomServer(t);

  // Invalid name returns error packet and closes with 1008.
  const badNameSocket = await openRaw(origin);
  const badNameError = await expectRejectedJoin(badNameSocket, '   ', 1008);
  assert.equal(badNameError.code, 'invalid_name');
  assert.match(badNameError.message, /name/i);

  // One IP can claim at most 4 player slots; a 5th join receives error and closes with 1013.
  const players = [];
  for (let i = 0; i < 4; i++) players.push(await joinRoomClient(t, origin, `Visitor-${i + 1}`));
  const fifth = await openRaw(origin);
  const perIpError = await expectRejectedJoin(fifth, 'Visitor-5', 1013);
  assert.equal(perIpError.code, 'ip_connection_limit');
  assert.match(perIpError.message, /too many/i);

  for (const p of players) p.ws.terminate();
});

test('room-full join delivers an error packet and closes the rejected socket when no overflow room is available', async (t) => {
  const front = new URL('https://district.example:8443');
  const { origin } = await startRoomServer(t, { publicOrigin: front, maxRooms: 1 });
  const joined = [];

  // Fill all 24 room slots across 6 distinct proxied IPs (4 players each).
  for (let i = 0; i < 24; i++) {
    const ip = `203.0.113.${10 + Math.floor(i / 4)}`;
    joined.push(
      await joinRoomClient(t, origin, `Visitor-${i + 1}`, {
        wsOptions: {
          origin: front.origin,
          headers: { Host: front.host, 'X-Forwarded-For': ip },
        },
      }),
    );
  }

  // A 25th visitor from a fresh IP receives the room-full error and the server closes its socket.
  const extra = await openRaw(origin, {
    origin: front.origin,
    headers: { Host: front.host, 'X-Forwarded-For': '203.0.113.99' },
  });
  const fullError = await expectRejectedJoin(extra, 'Visitor-25', 1013);
  assert.equal(fullError.code, 'district_full');
  assert.match(fullError.message, /full/i);

  for (const p of joined) p.ws.terminate();
});

test('custom room at capacity rejects the 25th visitor with room_full code and closes with 1013', async (t) => {
  const front = new URL('https://district.example:8443');
  const { origin } = await startRoomServer(t, { publicOrigin: front, maxRooms: 4 });
  const joined = [];

  for (let i = 0; i < 24; i++) {
    const ip = `203.0.113.${10 + Math.floor(i / 4)}`;
    joined.push(
      await joinRoomClient(t, origin, `Fiesta-${i + 1}`, {
        wsOptions: {
          origin: front.origin,
          headers: { Host: front.host, 'X-Forwarded-For': ip },
        },
        roomId: 'fiesta',
      }),
    );
  }

  const extra = await openRaw(
    origin,
    {
      origin: front.origin,
      headers: { Host: front.host, 'X-Forwarded-For': '203.0.113.99' },
    },
    'fiesta',
  );
  const fullError = await expectRejectedJoin(extra, 'Fiesta-25', 1013);
  assert.equal(fullError.code, 'room_full');
  assert.match(fullError.message, /this room is full/i);

  for (const p of joined) p.ws.terminate();
});

test('room exposes public mic and speaking state, broadcasts transitions, and throttles speaking bursts', async (t) => {
  assert.equal(FULL_VOLUME_METRES, 3);
  assert.equal(SILENT_METRES, 12);

  const { origin } = await startRoomServer(t);
  const speaker = await joinRoomClient(t, origin, 'Mateo');
  const listener = await joinRoomClient(t, origin, 'Elena');
  await speaker.nextPacket('join');

  assert.equal(speaker.welcome.self.mic, false);
  assert.equal(speaker.welcome.self.speaking, false);
  assert.equal(listener.welcome.players[0].mic, false);
  assert.equal(listener.welcome.players[0].speaking, false);

  // Speaking while mic is off must be ignored.
  speaker.send({ type: 'speaking', speaking: true });
  speaker.send({ type: 'chat', text: 'mic-off-barrier' });
  await listener.nextPacket('chat');
  assert.equal(listener.inbox.filter((m) => m.type === 'voice').length, 0);

  // Enabling mic broadcasts mic: true to all connected clients.
  speaker.send({ type: 'mic', enabled: true });
  const [speakerMicOn, listenerMicOn] = await Promise.all([
    speaker.nextPacket('voice'),
    listener.nextPacket('voice'),
  ]);
  assert.deepEqual(speakerMicOn, {
    type: 'voice',
    id: speaker.welcome.self.id,
    mic: true,
    speaking: false,
  });
  assert.deepEqual(listenerMicOn, {
    type: 'voice',
    id: speaker.welcome.self.id,
    mic: true,
    speaking: false,
  });

  // Speaking start broadcasts speaking: true.
  speaker.send({ type: 'speaking', speaking: true });
  const [speakerSpeaking, listenerSpeaking] = await Promise.all([
    speaker.nextPacket('voice'),
    listener.nextPacket('voice'),
  ]);
  assert.deepEqual(speakerSpeaking, {
    type: 'voice',
    id: speaker.welcome.self.id,
    mic: true,
    speaking: true,
  });
  assert.deepEqual(listenerSpeaking, {
    type: 'voice',
    id: speaker.welcome.self.id,
    mic: true,
    speaking: true,
  });

  // Late joiner sees live mic and speaking state in welcome.players.
  const late = await joinRoomClient(t, origin, 'Marisol');
  const mateoInWelcome = late.welcome.players.find((p) => p.id === speaker.welcome.self.id);
  assert.equal(mateoInWelcome.mic, true);
  assert.equal(mateoInWelcome.speaking, true);

  // Turning off mic automatically clears speaking and broadcasts.
  speaker.send({ type: 'mic', enabled: false });
  const [micOffListener, micOffLate] = await Promise.all([
    listener.nextPacket('voice'),
    late.nextPacket('voice'),
  ]);
  assert.deepEqual(micOffListener, {
    type: 'voice',
    id: speaker.welcome.self.id,
    mic: false,
    speaking: false,
  });
  assert.deepEqual(micOffLate, {
    type: 'voice',
    id: speaker.welcome.self.id,
    mic: false,
    speaking: false,
  });

  // Rapid speaking burst is throttled by the server.
  speaker.send({ type: 'mic', enabled: true });
  await listener.nextPacket('voice');
  listener.inbox.length = 0;
  for (let i = 0; i < 40; i++) {
    speaker.send({ type: 'speaking', speaking: i % 2 === 0 });
  }
  await delay(430);
  speaker.send({ type: 'chat', text: 'speaking-burst-barrier' });
  await listener.nextPacket('chat');
  const burstVoices = listener.inbox.filter((m) => m.type === 'voice');
  assert.ok(
    burstVoices.length >= 1 && burstVoices.length <= 5,
    `expected speaking burst to be throttled, got ${burstVoices.length}`,
  );
});

test('room throttles rapid mic toggle bursts, stops relay on throttled mute, and recovers after interval', async (t) => {
  const { origin } = await startRoomServer(t);
  const speaker = await joinRoomClient(t, origin, 'Mateo');
  const listener = await joinRoomClient(t, origin, 'Elena');
  await speaker.nextPacket('join');

  // 30 alternating mic toggles must be throttled by the token bucket instead of broadcasting 30/30.
  for (let i = 0; i < 30; i++) {
    speaker.send({ type: 'mic', enabled: i % 2 === 0 });
  }
  speaker.send({ type: 'chat', text: 'mic-burst-barrier' });
  await listener.nextPacket('chat');
  const burstVoices = listener.inbox.filter(
    (m) => m.type === 'voice' && m.id === speaker.welcome.self.id,
  );
  assert.ok(
    burstVoices.length >= 1 && burstVoices.length <= 5,
    `expected mic burst to be throttled to 1..5 broadcasts, got ${burstVoices.length}`,
  );

  // After MIC_INTERVAL elapses, normal mic toggling recovers and broadcasts again.
  await delay(280);
  listener.inbox.length = 0;
  const lastMic = burstVoices.at(-1).mic;
  const nextMic = !lastMic;
  speaker.send({ type: 'mic', enabled: nextMic });
  const recovered = await listener.nextPacket('voice');
  assert.deepEqual(recovered, {
    type: 'voice',
    id: speaker.welcome.self.id,
    mic: nextMic,
    speaking: false,
  });

  // If mic is currently on with exhausted tokens, muting still clears server mic state to stop audio relay.
  if (!nextMic) {
    await delay(280);
    speaker.send({ type: 'mic', enabled: true });
    await listener.nextPacket('voice');
  }
  listener.inbox.length = 0;
  listener.binaryFrames.length = 0;
  speaker.send({ type: 'mic', enabled: false });
  speaker.ws.send(Buffer.alloc(VOICE_SAMPLES, 0x55));
  const { x, north } = speaker.welcome.self;
  speaker.send({ type: 'move', x, north, angle: 0.25 });
  await takeMove(listener, speaker.welcome.self.id);
  assert.equal(listener.binaryFrames.length, 0);
  assert.equal(
    listener.inbox.filter((m) => m.type === 'voice' && m.id === speaker.welcome.self.id).length,
    0,
  );
});

test('disconnected visitor can resume at prior coordinates within TTL and rotates resumeToken', async (t) => {
  const { origin } = await startRoomServer(t, { resumeTtlMs: 5_000 });
  const observer = await joinRoomClient(t, origin, 'Observer');
  const visitor = await joinRoomClient(t, origin, 'Marisol');
  await observer.nextPacket('join');

  assert.equal(typeof visitor.welcome.resumeToken, 'string');
  assert.ok(visitor.welcome.resumeToken.length > 0);
  assert.equal(visitor.welcome.resumed, false);

  const startPose = visitor.welcome.self;
  const targetX = startPose.x + 0.3;
  const targetNorth = startPose.north + 0.6;
  visitor.send({ type: 'move', x: targetX, north: targetNorth, angle: 0.75 });
  await takeMove(observer, startPose.id);

  const oldToken = visitor.welcome.resumeToken;
  visitor.ws.terminate();
  assert.equal((await observer.nextPacket('leave')).id, startPose.id);

  const resumed = await joinRoomClient(t, origin, 'Marisol', { resumeToken: oldToken });
  assert.equal(resumed.welcome.resumed, true);
  assert.equal(resumed.welcome.self.id, startPose.id);
  assert.equal(resumed.welcome.self.color, startPose.color);
  assert.ok(Math.abs(resumed.welcome.self.x - targetX) < 1e-6);
  assert.ok(Math.abs(resumed.welcome.self.north - targetNorth) < 1e-6);
  assert.equal(resumed.welcome.self.floor, startPose.floor);
  assert.notEqual(resumed.welcome.resumeToken, oldToken);

  const returned = await observer.nextPacket('join');
  assert.equal(returned.player.id, startPose.id);
  assert.ok(Math.abs(returned.player.x - targetX) < 1e-6);
  assert.ok(Math.abs(returned.player.north - targetNorth) < 1e-6);
});

test('interrupted transit ride resumes safely at the nearest standable platform', async (t) => {
  let fakeNow = 30_000;
  t.mock.method(performance, 'now', () => fakeNow);
  const advanceClock = (ms) => {
    fakeNow += ms;
  };

  const { origin } = await startRoomServer(t, { resumeTtlMs: 5_000, moveFlushIntervalMs: 1 });
  const observer = await joinRoomClient(t, origin, 'Observer');
  const rider = await joinRoomClient(t, origin, 'Rider');
  await observer.nextPacket('join');

  await walkWaypoints(rider, observer, CROWN_HUB_WAYPOINTS, advanceClock);
  const cable = getTransitVehicle('teleferico-norte-0');

  advanceClock(250);
  rider.send({ type: 'transit', mode: 'board', vehicle: cable.id });
  advanceClock(150);
  const [cx, cn, cf] = cable.sampler.getPointAt(0.005);
  rider.send({
    type: 'transit',
    mode: 'ride',
    x: cx,
    north: cn,
    floor: cf + CABLE_CABIN_OFFSET_Y,
    angle: 0.2,
  });
  await takeMove(observer, rider.welcome.self.id);

  const token = rider.welcome.resumeToken;
  rider.ws.terminate();
  await observer.nextPacket('leave');

  const resumed = await joinRoomClient(t, origin, 'Rider', { resumeToken: token });
  assert.equal(resumed.welcome.resumed, true);
  assert.equal(resumed.welcome.self.x, -24);
  assert.equal(resumed.welcome.self.north, 158);
  assert.equal(resumed.welcome.self.floor, 8.1);
});

test('resume record expires after TTL and explicit leave clears resume token immediately', async (t) => {
  const { origin } = await startRoomServer(t, { resumeTtlMs: 120 });
  const a = await joinRoomClient(t, origin, 'Alma');
  const startA = a.welcome.self;
  a.send({ type: 'move', x: startA.x, north: startA.north + 0.5, angle: 0 });
  await delay(30);
  const tokenA = a.welcome.resumeToken;
  a.ws.terminate();

  await delay(180);
  const afterExpiry = await joinRoomClient(t, origin, 'Alma', { resumeToken: tokenA });
  assert.equal(afterExpiry.welcome.resumed, false);
  assert.notEqual(afterExpiry.welcome.self.id, startA.id);

  // Explicit leave clears resume token immediately even within TTL.
  const startB = afterExpiry.welcome.self;
  const tokenB = afterExpiry.welcome.resumeToken;
  const closed = once(afterExpiry.ws, 'close');
  afterExpiry.send({ type: 'leave' });
  await closed;

  const afterLeave = await joinRoomClient(t, origin, 'Alma', { resumeToken: tokenB });
  assert.equal(afterLeave.welcome.resumed, false);
  assert.notEqual(afterLeave.welcome.self.id, startB.id);
});

test('heartbeat survives one missed pong and terminates after two consecutive missed pongs', async (t) => {
  const { origin } = await startRoomServer(t, { heartbeatIntervalMs: 80 });
  const wire = new WebSocket(origin.replace('http:', 'ws:') + '/room', { origin });
  // Suppress automatic pong replies so we can verify 2-missed-pong tolerance.
  wire.pong = () => {};
  let pings = 0;
  let closed = false;
  wire.on('ping', () => {
    pings += 1;
  });
  const closePromise = once(wire, 'close').then(() => {
    closed = true;
  });
  await once(wire, 'open');
  wire.send(JSON.stringify({ type: 'join', name: 'Silent' }));

  // After 1st ping + 1 missed pong (~115ms), socket must still be open.
  await delay(115);
  assert.equal(closed, false, 'socket must survive a single missed pong');
  assert.ok(pings >= 1);

  // After 2nd consecutive missed pong, server terminates the socket.
  await Promise.race([
    closePromise,
    delay(400).then(() => {
      throw new Error('expected socket termination after two consecutive missed pongs');
    }),
  ]);
  assert.equal(closed, true);
  assert.ok(pings >= 2, `expected at least 2 pings before termination, got ${pings}`);
});

test('rapid chat messages send chat_rate_limited to the sender without closing the socket or broadcasting', async (t) => {
  let fakeNow = 50_000;
  t.mock.method(performance, 'now', () => fakeNow);

  const { origin } = await startRoomServer(t);
  const sender = await joinRoomClient(t, origin, 'Sol');
  const observer = await joinRoomClient(t, origin, 'Luna');
  await sender.nextPacket('join');

  sender.send({ type: 'chat', text: 'First greeting' });
  assert.equal((await sender.nextPacket('chat')).text, 'First greeting');
  assert.equal((await observer.nextPacket('chat')).text, 'First greeting');

  // Send a second message only 100 ms later (within the 420 ms CHAT_INTERVAL).
  fakeNow += 100;
  sender.send({ type: 'chat', text: 'Too fast!' });
  const limited = await sender.nextPacket('chat_rate_limited');
  assert.equal(limited.type, 'chat_rate_limited');
  assert.ok(
    limited.retryAfterMs > 0 && limited.retryAfterMs <= 320,
    `expected retryAfterMs in (0, 320], got ${limited.retryAfterMs}`,
  );
  assert.equal(typeof limited.message, 'string');
  assert.ok(limited.message.length > 0);
  assert.equal(sender.ws.readyState, WebSocket.OPEN, 'rate-limited sender socket must remain open');

  // After the cooldown passes, another chat message succeeds and only the allowed messages reach the observer.
  fakeNow += 350;
  sender.send({ type: 'chat', text: 'After cooldown' });
  assert.equal((await sender.nextPacket('chat')).text, 'After cooldown');
  assert.equal((await observer.nextPacket('chat')).text, 'After cooldown');
  assert.equal(observer.inbox.filter((m) => m.type === 'chat_rate_limited').length, 0);
  assert.equal(observer.inbox.filter((m) => m.type === 'chat').length, 0);
});

test('move floods skip moveFloor on duplicate poses, rate limits, credit violations, and exhausted correction tokens', async (t) => {
  let fakeNow = 60_000;
  t.mock.method(performance, 'now', () => fakeNow);
  const advanceClock = (ms) => {
    fakeNow += ms;
  };

  let moveFloorCalls = 0;
  const { origin } = await startRoomServer(t, {
    moveFlushIntervalMs: 5,
    moveFloor: (...args) => {
      moveFloorCalls += 1;
      return moveFloor(...args);
    },
  });
  const sender = await joinRoomClient(t, origin, 'Sender');
  const observer = await joinRoomClient(t, origin, 'Observer');
  await sender.nextPacket('join');

  // Walk to (3, 3, 0), adjacent to a wall at (4, 3).
  const pos = await walkWaypoints(sender, observer, [[3, 3]], advanceClock);
  assert.equal(pos.x, 3);
  assert.equal(pos.north, 3);

  async function syncBarrier(label) {
    sender.send({ type: 'chat', text: label });
    await observer.nextPacket('chat');
    advanceClock(500);
  }

  // 1. 200 duplicate poses must not call moveFloor or broadcast.
  advanceClock(500);
  moveFloorCalls = 0;
  observer.inbox.length = 0;
  sender.inbox.length = 0;
  for (let i = 0; i < 200; i++) {
    sender.send({ type: 'move', x: pos.x, north: pos.north, angle: 0 });
  }
  await syncBarrier('dup-move-barrier');
  await delay(20);
  assert.equal(moveFloorCalls, 0, 'duplicate poses must return before moveFloor');
  assert.equal(observer.inbox.filter((m) => m.type === 'moves').length, 0);
  assert.equal(sender.inbox.filter((m) => m.type === 'position').length, 0);

  // 2. 50 rapid distinct valid moves at a fixed timestamp only run moveFloor for the MOVE_BURST (3) allowance.
  moveFloorCalls = 0;
  observer.inbox.length = 0;
  for (let i = 1; i <= 50; i++) {
    sender.send({ type: 'move', x: pos.x, north: pos.north, angle: i * 0.05 });
  }
  await syncBarrier('rate-limited-move-barrier');
  assert.equal(moveFloorCalls, 3, 'rate-limited moves must skip moveFloor after burst exhaustion');
  const rateLimitedBatch = await observer.nextPacket('moves');
  assert.equal(rateLimitedBatch.moves.length, 1);
  assert.ok(Math.abs(rateLimitedBatch.moves[0].angle - 0.15) < 1e-9);

  // 3. Credit-violating moves (> MAX_CREDIT) reject before moveFloor and cap position corrections to MOVE_BURST (3).
  moveFloorCalls = 0;
  sender.inbox.length = 0;
  for (let i = 0; i < 20; i++) {
    sender.send({ type: 'move', x: pos.x, north: pos.north + 5, angle: 0 });
  }
  await syncBarrier('credit-violation-barrier');
  assert.equal(moveFloorCalls, 0, 'credit violations must return before moveFloor');
  assert.equal(
    sender.inbox.filter((m) => m.type === 'position').length,
    3,
    'position corrections must be capped to MOVE_BURST',
  );

  // 4. Invalid wall moves (within MAX_CREDIT) gate moveFloor and position replies once correctionTokens are exhausted,
  //    without draining moveTokens.
  moveFloorCalls = 0;
  sender.inbox.length = 0;
  observer.inbox.length = 0;
  for (let i = 0; i < 20; i++) {
    sender.send({ type: 'move', x: pos.x + 1, north: pos.north, angle: 0 });
  }
  // Advance only 40ms (1 correction token refilled), then verify all 3 moveTokens are still available via 1 valid move.
  await syncBarrier('wall-flood-barrier');
  await delay(20);
  assert.equal(
    moveFloorCalls,
    3,
    'invalid wall flood must gate moveFloor after correctionTokens are exhausted',
  );
  assert.equal(
    sender.inbox.filter((m) => m.type === 'position').length,
    3,
    'invalid wall flood must emit at most MOVE_BURST corrections',
  );
  assert.equal(observer.inbox.filter((m) => m.type === 'moves').length, 0);

  // Verify 2 rejected wall moves at a fixed timestamp still preserve all 3 moveTokens for immediate valid moves.
  moveFloorCalls = 0;
  sender.inbox.length = 0;
  observer.inbox.length = 0;
  sender.send({ type: 'move', x: pos.x + 1, north: pos.north, angle: 0 });
  sender.send({ type: 'move', x: pos.x + 1, north: pos.north, angle: 0 });
  sender.send({ type: 'move', x: pos.x, north: pos.north, angle: 0.2 });
  sender.send({ type: 'move', x: pos.x, north: pos.north, angle: 0.4 });
  sender.send({ type: 'move', x: pos.x, north: pos.north, angle: 0.6 });
  await syncBarrier('preserved-tokens-barrier');
  assert.equal(sender.inbox.filter((m) => m.type === 'position').length, 2);
  const preservedBatch = await observer.nextPacket('moves');
  assert.equal(preservedBatch.moves.length, 1);
  assert.ok(
    Math.abs(preservedBatch.moves[0].angle - 0.6) < 1e-9,
    'rejected moves must not drain moveTokens',
  );
  assert.equal(moveFloorCalls, 5);
});

test('transit ride floods skip route validation on duplicate poses, rate limits, speed-credit violations, and exhausted correction tokens', async (t) => {
  let fakeNow = 70_000;
  t.mock.method(performance, 'now', () => fakeNow);
  const advanceClock = (ms) => {
    fakeNow += ms;
  };

  let routeChecks = 0;
  const { origin } = await startRoomServer(t, {
    moveFlushIntervalMs: 5,
    isPositionOnVehicleRoute: (...args) => {
      routeChecks += 1;
      return isPositionOnVehicleRoute(...args);
    },
  });
  const rider = await joinRoomClient(t, origin, 'Rider');
  const observer = await joinRoomClient(t, origin, 'Observer');
  await rider.nextPacket('join');

  await walkWaypoints(rider, observer, CROWN_HUB_WAYPOINTS, advanceClock);
  const cable = getTransitVehicle('teleferico-norte-0');

  async function syncBarrier(label) {
    rider.send({ type: 'chat', text: label });
    await observer.nextPacket('chat');
    advanceClock(500);
  }

  // Board and move onto the cable route.
  advanceClock(500);
  rider.send({ type: 'transit', mode: 'board', vehicle: cable.id });
  const [startX, startN, startF] = cable.sampler.getPointAt(0.001);
  const startFloor = startF + CABLE_CABIN_OFFSET_Y;
  rider.send({
    type: 'transit',
    mode: 'ride',
    x: startX,
    north: startN,
    floor: startFloor,
    angle: 0.1,
  });
  await takeMove(observer, rider.welcome.self.id);
  await syncBarrier('boarded-barrier');

  // 1. 100 duplicate ride frames must not call isPositionOnVehicleRoute.
  routeChecks = 0;
  observer.inbox.length = 0;
  rider.inbox.length = 0;
  for (let i = 0; i < 100; i++) {
    rider.send({
      type: 'transit',
      mode: 'ride',
      x: startX,
      north: startN,
      floor: startFloor,
      angle: 0.1,
    });
  }
  await syncBarrier('dup-ride-barrier');
  await delay(20);
  assert.equal(routeChecks, 0, 'duplicate ride frames must return before isPositionOnVehicleRoute');
  assert.equal(observer.inbox.filter((m) => m.type === 'moves').length, 0);

  // 2. 50 rapid distinct on-route ride frames at fixed timestamp only validate MOVE_BURST (3) frames.
  routeChecks = 0;
  observer.inbox.length = 0;
  for (let i = 1; i <= 50; i++) {
    const [rx, rn, rf] = cable.sampler.getPointAt(0.001 + i * 0.0002);
    rider.send({
      type: 'transit',
      mode: 'ride',
      x: rx,
      north: rn,
      floor: rf + CABLE_CABIN_OFFSET_Y,
      angle: 0.1,
    });
  }
  await syncBarrier('rate-limited-ride-barrier');
  assert.equal(
    routeChecks,
    3,
    'rate-limited ride flood must skip isPositionOnVehicleRoute after burst exhaustion',
  );
  const rideFloodBatch = await observer.nextPacket('moves');
  const [expectedRideX, expectedRideN] = cable.sampler.getPointAt(0.001 + 3 * 0.0002);
  assert.equal(rideFloodBatch.moves.length, 1);
  assert.equal(rideFloodBatch.moves[0].x, quantizeMoveCoord(expectedRideX));
  assert.equal(rideFloodBatch.moves[0].north, quantizeMoveCoord(expectedRideN));

  // 3. Speed-credit-violating teleport ride frames reject before isPositionOnVehicleRoute and cap corrections to MOVE_BURST (3).
  routeChecks = 0;
  rider.inbox.length = 0;
  const [endX, endN, endF] = cable.sampler.getPointAt(1);
  for (let i = 0; i < 20; i++) {
    rider.send({
      type: 'transit',
      mode: 'ride',
      x: endX,
      north: endN,
      floor: endF + CABLE_CABIN_OFFSET_Y,
      angle: 0.1,
    });
  }
  await syncBarrier('ride-credit-barrier');
  assert.equal(
    routeChecks,
    0,
    'speed-credit violations must return before isPositionOnVehicleRoute',
  );
  assert.equal(rider.inbox.filter((m) => m.type === 'position').length, 3);

  // 4. Short off-route ride frames (within speed credit) gate isPositionOnVehicleRoute after MOVE_BURST (3) corrections.
  routeChecks = 0;
  rider.inbox.length = 0;
  observer.inbox.length = 0;
  for (let i = 0; i < 20; i++) {
    rider.send({
      type: 'transit',
      mode: 'ride',
      x: startX + 3,
      north: startN,
      floor: startFloor,
      angle: 0.1,
    });
  }
  await syncBarrier('off-route-ride-barrier');
  await delay(20);
  assert.equal(
    routeChecks,
    3,
    'off-route ride flood must gate isPositionOnVehicleRoute after correctionTokens are exhausted',
  );
  assert.equal(rider.inbox.filter((m) => m.type === 'position').length, 3);
  assert.equal(observer.inbox.filter((m) => m.type === 'moves').length, 0);
});

test('landmark teleport validates spotId, resolves standable offsets, ignores client coordinates, and broadcasts move', async (t) => {
  const { origin } = await startRoomServer(t, { teleportIntervalMs: 120 });
  const a = await joinRoomClient(t, origin, 'Alma');
  const b = await joinRoomClient(t, origin, 'Beto');
  await a.nextPacket('join');

  // Invalid targetType and unknown spotId are rejected
  a.send({ type: 'teleport', targetType: 'coords', x: 10, north: 20, floor: 5 });
  assert.equal((await a.nextPacket('teleport_rejected')).reason, 'invalid_target');

  a.send({ type: 'teleport', targetType: 'spot', spotId: 'non-existent-spot' });
  assert.equal((await a.nextPacket('teleport_rejected')).reason, 'unknown_spot');

  // Teleport to a landmark whose exact center fails canStand (cafe-plaza-terrace) while passing spoofed coords
  const terrace = spots.find((s) => s.id === 'cafe-plaza-terrace');
  assert.ok(terrace);
  assert.equal(canStand(terrace.x, terrace.north, terrace.floor), false);

  a.send({
    type: 'teleport',
    targetType: 'spot',
    spotId: terrace.id,
    x: 999,
    north: 999,
    floor: 99,
  });
  const arrival = await a.nextPacket('teleport');
  assert.equal(arrival.targetType, 'spot');
  assert.equal(arrival.spotId, terrace.id);
  assert.equal(canStand(arrival.x, arrival.north, arrival.floor), true);
  assert.ok(Math.hypot(arrival.x - terrace.x, arrival.north - terrace.north) <= 3.01);
  assert.notEqual(arrival.x, 999);

  const moved = await b.nextPacket('move');
  assert.equal(moved.id, a.welcome.self.id);
  assert.equal(moved.x, quantizeMoveCoord(arrival.x));
  assert.equal(moved.north, quantizeMoveCoord(arrival.north));
  assert.equal(moved.floor, quantizeMoveCoord(arrival.floor));

  // Rapid second teleport within cooldown is rejected and leaves coordinates unchanged
  a.send({ type: 'teleport', targetType: 'spot', spotId: 'guitar-bazaar' });
  const blocked = await a.nextPacket('teleport_rejected');
  assert.equal(blocked.reason, 'cooldown');
  assert.ok(blocked.retryAfterMs > 0);

  // After cooldown elapses, another landmark teleport succeeds
  await delay(140);
  a.send({ type: 'teleport', targetType: 'spot', spotId: 'guitar-bazaar' });
  const second = await a.nextPacket('teleport');
  assert.equal(second.spotId, 'guitar-bazaar');
  assert.equal(canStand(second.x, second.north, second.floor), true);
});

test('transit teleport validates platformId across all 14 platforms, rejects unknown_transit, and enforces cooldown', async (t) => {
  let fakeNow = 100_000;
  t.mock.method(performance, 'now', () => fakeNow);

  const { origin } = await startRoomServer(t, { teleportIntervalMs: 3000 });
  const a = await joinRoomClient(t, origin, 'TrolleyRider');
  const b = await joinRoomClient(t, origin, 'Observer');
  await a.nextPacket('join');

  // Unknown or non-string platformId is rejected with unknown_transit
  a.send({ type: 'teleport', targetType: 'transit', platformId: 'trolley:unknown' });
  assert.equal((await a.nextPacket('teleport_rejected')).reason, 'unknown_transit');

  a.send({ type: 'teleport', targetType: 'transit' });
  assert.equal((await a.nextPacket('teleport_rejected')).reason, 'unknown_transit');

  const platforms = allTransitPlatforms();
  assert.equal(platforms.length, worldCounts.transitPlatforms);

  // Every platform returned by allTransitPlatforms() (including both Crown Hub IDs) lands safely
  for (let i = 0; i < platforms.length; i += 1) {
    const platform = platforms[i];
    if (i > 0) fakeNow += 3001;
    a.send({
      type: 'teleport',
      targetType: 'transit',
      platformId: platform.id,
      x: 999,
      north: 999,
      floor: 99,
    });
    const arrival = await a.nextPacket('teleport');
    assert.equal(arrival.targetType, 'transit');
    assert.equal(arrival.platformId, platform.id);
    assert.equal(arrival.label, platform.name);
    assert.equal(canStand(arrival.x, arrival.north, arrival.floor), true);
    assert.ok(
      Math.hypot(arrival.x - platform.x, arrival.north - platform.north) <= 3.01,
      `platform ${platform.id} landed too far from center`,
    );
    assert.notEqual(arrival.x, 999);

    const moved = await b.nextPacket('move');
    assert.equal(moved.id, a.welcome.self.id);
    assert.equal(moved.x, quantizeMoveCoord(arrival.x));
    assert.equal(moved.north, quantizeMoveCoord(arrival.north));
    assert.equal(moved.floor, quantizeMoveCoord(arrival.floor));

    // Immediate second transit warp within cooldown is rejected with cooldown
    if (i === 0) {
      a.send({ type: 'teleport', targetType: 'transit', platformId: platforms[1].id });
      const blocked = await a.nextPacket('teleport_rejected');
      assert.equal(blocked.reason, 'cooldown');
      assert.ok(blocked.retryAfterMs > 0);
    }
  }
});

test('friend teleport lands within 3m for full proximity voice and rejects self or disconnected peers', async (t) => {
  const { origin } = await startRoomServer(t, { teleportIntervalMs: 120 });
  const a = await joinRoomClient(t, origin, 'Sol');
  const b = await joinRoomClient(t, origin, 'Luna');
  await a.nextPacket('join');

  // Self-teleport is rejected
  a.send({ type: 'teleport', targetType: 'player', playerId: a.welcome.self.id });
  assert.equal((await a.nextPacket('teleport_rejected')).reason, 'self_target');

  // Move Luna far away to a distant landmark so Sol and Luna are out of voice range (>12m)
  b.send({ type: 'teleport', targetType: 'spot', spotId: 'cafe-cantina-musica' });
  const lunaArrival = await b.nextPacket('teleport');
  await a.nextPacket('move');
  assert.ok(
    Math.hypot(lunaArrival.x - a.welcome.self.x, lunaArrival.north - a.welcome.self.north) >
      SILENT_METRES,
  );

  // Sol teleports to Luna
  a.send({ type: 'teleport', targetType: 'player', playerId: b.welcome.self.id });
  const solArrival = await a.nextPacket('teleport');
  assert.equal(solArrival.targetType, 'player');
  assert.equal(solArrival.playerId, b.welcome.self.id);
  assert.equal(canStand(solArrival.x, solArrival.north, solArrival.floor), true);
  const dist = Math.hypot(solArrival.x - lunaArrival.x, solArrival.north - lunaArrival.north);
  assert.ok(
    dist <= FULL_VOLUME_METRES + 1e-4,
    `expected landing within ${FULL_VOLUME_METRES}m, got ${dist}`,
  );
  assert.equal(
    voiceVolume(solArrival, lunaArrival, solArrival.floor - lunaArrival.floor),
    255,
    'arriving visitor must be at full proximity voice volume',
  );

  // Confirm live binary voice relay immediately reaches Luna at full volume
  const frame = Buffer.alloc(VOICE_SAMPLES, 0x77);
  a.send({ type: 'mic', enabled: true });
  a.ws.send(frame);
  a.send({ type: 'chat', text: 'voice-sync' });
  await b.nextPacket('chat');
  assert.equal(b.binaryFrames.length, 1);
  assert.equal(b.binaryFrames[0][VOICE_ID_BYTES], 255);

  // Once Luna leaves, teleporting to Luna is rejected
  const lunaLeft = once(b.ws, 'close');
  b.send({ type: 'leave' });
  await a.nextPacket('leave');
  await lunaLeft;
  await delay(140);
  a.send({ type: 'teleport', targetType: 'player', playerId: b.welcome.self.id });
  assert.equal((await a.nextPacket('teleport_rejected')).reason, 'player_not_found');
});

test('teleporting while riding transit clears riding state cleanly and teleporting to a transit rider lands on a standable platform', async (t) => {
  const { origin } = await startRoomServer(t, { teleportIntervalMs: 100 });
  const rider = await joinRoomClient(t, origin, 'Miguel');
  const friend = await joinRoomClient(t, origin, 'Hector');
  await rider.nextPacket('join');

  let boardableVehicle = null;
  let boardableSpot = null;
  for (const vId of ['trolley-red', 'teleferico-norte-0']) {
    const v = getTransitVehicle(vId);
    if (!v) continue;
    for (const s of spots) {
      if (
        v.platforms.some(
          (p) => Math.hypot(s.x - p.x, s.north - p.north) <= 14 && Math.abs(s.floor - p.floor) <= 4,
        )
      ) {
        boardableVehicle = v;
        boardableSpot = s;
        break;
      }
    }
    if (boardableVehicle) break;
  }
  assert.ok(boardableVehicle && boardableSpot, 'expected a landmark spot near a transit platform');

  rider.send({ type: 'teleport', targetType: 'spot', spotId: boardableSpot.id });
  await rider.nextPacket('teleport');
  await friend.nextPacket('move');

  // Board the transit vehicle and send a valid ride update near the boarded platform
  rider.send({ type: 'transit', mode: 'board', vehicle: boardableVehicle.id });
  let bestPoint = boardableVehicle.sampler.getPointAt(0);
  let bestDist = Infinity;
  for (let i = 0; i <= 100; i++) {
    const pt = boardableVehicle.sampler.getPointAt(i / 100);
    const d = Math.hypot(pt[0] - boardableSpot.x, pt[1] - boardableSpot.north);
    if (d < bestDist) {
      bestDist = d;
      bestPoint = pt;
    }
  }
  const [vStartX, vStartN, vStartF] = bestPoint;
  const vStartFloor = vStartF + (boardableVehicle.floorOffset ?? 0);
  rider.send({
    type: 'transit',
    mode: 'ride',
    x: vStartX,
    north: vStartN,
    floor: vStartFloor,
    angle: 0.2,
  });
  await takeMove(friend, rider.welcome.self.id);

  // Friend teleports to the riding player -> must land on a standable platform of that vehicle
  friend.send({ type: 'teleport', targetType: 'player', playerId: rider.welcome.self.id });
  const friendArrival = await friend.nextPacket('teleport');
  assert.equal(canStand(friendArrival.x, friendArrival.north, friendArrival.floor), true);
  assert.ok(
    boardableVehicle.platforms.some(
      (p) =>
        Math.abs(p.x - friendArrival.x) < 1e-4 &&
        Math.abs(p.north - friendArrival.north) < 1e-4 &&
        Math.abs(p.floor - friendArrival.floor) < 1e-4,
    ),
    'teleporting to a riding visitor must land on a standable transit platform',
  );

  // Now the riding player teleports to a landmark -> riding is cleared and normal move works without position snap-back
  await delay(120);
  rider.inbox.length = 0;
  rider.send({ type: 'teleport', targetType: 'spot', spotId: 'cafe-plaza-terrace' });
  const riderArrival = await rider.nextPacket('teleport');
  assert.equal(canStand(riderArrival.x, riderArrival.north, riderArrival.floor), true);
  const teleportMove = await friend.nextPacket('move');
  assert.equal(teleportMove.x, quantizeMoveCoord(riderArrival.x));

  // Wait a beat and send a small valid walk step; confirm friend receives move and rider gets no position snap-back
  await delay(60);
  const stepX = riderArrival.x + 0.1;
  const stepN = riderArrival.north;
  const nextFloor = moveFloor(riderArrival.x, riderArrival.north, stepX, stepN, riderArrival.floor);
  if (nextFloor !== undefined) {
    rider.send({ type: 'move', x: stepX, north: stepN, angle: 0.5 });
    const walked = await takeMove(friend, rider.welcome.self.id);
    assert.equal(walked.id, rider.welcome.self.id);
    assert.equal(walked.x, quantizeMoveCoord(stepX));
    assert.equal(
      rider.inbox.filter((m) => m.type === 'position').length,
      0,
      'must not trigger a position snap-back after teleporting off transit',
    );
  }
});

test('spawn teleport returns an unoccupied arrival pose facing pose.angle, clears riding and sitting, and enforces cooldown', async (t) => {
  const { origin } = await startRoomServer(t, { teleportIntervalMs: 120 });
  const a = await joinRoomClient(t, origin, 'Alma');
  assert.equal(a.welcome.self.x, spawns[0][0]);
  assert.equal(a.welcome.self.north, spawns[0][1]);

  // Move Alma away to a transit-adjacent landmark, sit down, then board transit
  let boardableVehicle = null;
  let boardableSpot = null;
  for (const vId of ['trolley-red', 'teleferico-norte-0']) {
    const v = getTransitVehicle(vId);
    if (!v) continue;
    for (const s of spots) {
      if (
        v.platforms.some(
          (p) => Math.hypot(s.x - p.x, s.north - p.north) <= 14 && Math.abs(s.floor - p.floor) <= 4,
        )
      ) {
        boardableVehicle = v;
        boardableSpot = s;
        break;
      }
    }
    if (boardableVehicle) break;
  }
  assert.ok(boardableVehicle && boardableSpot);

  a.send({ type: 'teleport', targetType: 'spot', spotId: boardableSpot.id });
  const spotArrival = await a.nextPacket('teleport');
  a.send({
    type: 'move',
    x: spotArrival.x,
    north: spotArrival.north,
    angle: 2.1,
    sitting: true,
  });
  a.send({ type: 'transit', mode: 'board', vehicle: boardableVehicle.id });

  // Connect Beto while spawns[0] is free so Beto occupies spawns[0]
  const b = await joinRoomClient(t, origin, 'Beto');
  await a.nextPacket('join');
  assert.equal(b.welcome.self.x, spawns[0][0]);
  assert.equal(b.welcome.self.north, spawns[0][1]);

  // Wait out Alma's teleport cooldown, then respawn -> must pick an unoccupied spawn pose (spawns[1]) facing 0
  await delay(140);
  a.inbox.length = 0;
  b.inbox.length = 0;
  a.send({ type: 'teleport', targetType: 'spawn' });
  const respawn = await a.nextPacket('teleport');
  assert.equal(respawn.targetType, 'spawn');
  assert.equal(respawn.x, spawns[1][0]);
  assert.equal(respawn.north, spawns[1][1]);
  assert.equal(respawn.floor, floorAt(spawns[1][0], spawns[1][1]));
  assert.equal(respawn.angle, 0);
  assert.equal(canStand(respawn.x, respawn.north, respawn.floor), true);
  assert.ok(
    Math.hypot(respawn.x - b.welcome.self.x, respawn.north - b.welcome.self.north) > 0.85,
    'spawn teleport must avoid spawn slot occupied by another peer',
  );

  // Broadcast move clears sitting state and matches arrival pose
  const moveBroadcast = await b.nextPacket('move');
  assert.equal(moveBroadcast.id, a.welcome.self.id);
  assert.equal(moveBroadcast.x, respawn.x);
  assert.equal(moveBroadcast.north, respawn.north);
  assert.equal(moveBroadcast.floor, respawn.floor);
  assert.equal(moveBroadcast.angle, 0);
  assert.equal(moveBroadcast.sitting, false);

  // Rapid second spawn teleport within cooldown is rejected
  a.send({ type: 'teleport', targetType: 'spawn' });
  const rejected = await a.nextPacket('teleport_rejected');
  assert.equal(rejected.reason, 'cooldown');
  assert.ok(rejected.retryAfterMs > 0);

  // Verify riding was cleared and sitting is also cleared by spawn teleport
  await delay(60);
  const stepX = respawn.x + 0.1;
  const stepN = respawn.north;
  const nextFloor = moveFloor(respawn.x, respawn.north, stepX, stepN, respawn.floor);
  if (nextFloor !== undefined) {
    a.send({ type: 'move', x: stepX, north: stepN, angle: 1.5 });
    const walked = await takeMove(b, a.welcome.self.id);
    assert.equal(walked.x, stepX);
    assert.equal(
      a.inbox.filter((m) => m.type === 'position').length,
      0,
      'must not snap back after spawn teleport clears riding state',
    );

    // Sit in place (distance === 0 <= SIT_MOVE_TOLERANCE) and confirm broadcast shows sitting: true
    await delay(50);
    a.send({ type: 'move', x: stepX, north: stepN, angle: 1.5, sitting: true });
    const sat = await takeMove(b, a.welcome.self.id);
    assert.equal(sat.sitting, true);
  }

  // Respawn while sitting -> clears sitting in broadcast move
  await delay(140);
  b.inbox.length = 0;
  a.send({ type: 'teleport', targetType: 'spawn' });
  const afterSitRespawn = await a.nextPacket('teleport');
  const afterSitMove = await b.nextPacket('move');
  assert.equal(afterSitMove.id, a.welcome.self.id);
  assert.equal(afterSitMove.x, afterSitRespawn.x);
  assert.equal(afterSitMove.north, afterSitRespawn.north);
  assert.equal(afterSitMove.sitting, false);

  // Once Beto leaves, Alma respawns onto spawns[0] and a follow-up respawn while already on spawns[0]
  // excludes Alma from occupancy checks so she stays on spawns[0]
  const betoLeft = once(b.ws, 'close');
  b.send({ type: 'leave' });
  await a.nextPacket('leave');
  await betoLeft;

  await delay(140);
  a.send({ type: 'teleport', targetType: 'spawn' });
  const soloFirst = await a.nextPacket('teleport');
  assert.equal(soloFirst.x, spawns[0][0]);
  assert.equal(soloFirst.north, spawns[0][1]);
  assert.equal(soloFirst.angle, 0);

  await delay(140);
  a.send({ type: 'teleport', targetType: 'spawn' });
  const soloSecond = await a.nextPacket('teleport');
  assert.equal(soloSecond.x, spawns[0][0]);
  assert.equal(soloSecond.north, spawns[0][1]);
  assert.equal(soloSecond.angle, 0);
});

test('spawn teleport succeeds immediately after spot or player warps while rapid consecutive spawns still hit cooldown', async (t) => {
  const { origin } = await startRoomServer(t);
  const a = await joinRoomClient(t, origin, 'Alma');
  const b = await joinRoomClient(t, origin, 'Beto');
  await a.nextPacket('join');

  // 1. Spot warp sets warp cooldown, but immediate spawn succeeds
  a.send({ type: 'teleport', targetType: 'spot', spotId: spots[0].id });
  const spotArrival = await a.nextPacket('teleport');
  assert.equal(spotArrival.targetType, 'spot');

  a.send({ type: 'teleport', targetType: 'spot', spotId: spots[1].id });
  const spotRejected = await a.nextPacket('teleport_rejected');
  assert.equal(spotRejected.reason, 'cooldown');
  assert.ok(spotRejected.retryAfterMs > 0);

  a.send({ type: 'teleport', targetType: 'spawn' });
  const spawnAfterSpot = await a.nextPacket('teleport');
  assert.equal(spawnAfterSpot.targetType, 'spawn');

  // Rapid consecutive spawn still hits respawn cooldown
  a.send({ type: 'teleport', targetType: 'spawn' });
  const rapidSpawnRejected = await a.nextPacket('teleport_rejected');
  assert.equal(rapidSpawnRejected.reason, 'cooldown');
  assert.ok(rapidSpawnRejected.retryAfterMs > 0);
  assert.ok(rapidSpawnRejected.retryAfterMs <= 1000);

  // 2. Player warp sets warp cooldown, but immediate spawn succeeds
  b.send({ type: 'teleport', targetType: 'player', playerId: a.welcome.self.id });
  const playerArrival = await b.nextPacket('teleport');
  assert.equal(playerArrival.targetType, 'player');

  b.send({ type: 'teleport', targetType: 'spot', spotId: spots[0].id });
  const warpAfterPlayerRejected = await b.nextPacket('teleport_rejected');
  assert.equal(warpAfterPlayerRejected.reason, 'cooldown');
  assert.ok(warpAfterPlayerRejected.retryAfterMs > 0);

  b.send({ type: 'teleport', targetType: 'spawn' });
  const spawnAfterPlayer = await b.nextPacket('teleport');
  assert.equal(spawnAfterPlayer.targetType, 'spawn');

  b.send({ type: 'teleport', targetType: 'spawn' });
  const rapidSpawnRejectedB = await b.nextPacket('teleport_rejected');
  assert.equal(rapidSpawnRejectedB.reason, 'cooldown');
  assert.ok(rapidSpawnRejectedB.retryAfterMs > 0);
  assert.ok(rapidSpawnRejectedB.retryAfterMs <= 1000);
});

test('chat history ring buffer stores latest 30 public messages with server timestamps and delivers them in welcome', async (t) => {
  let fakeNow = 100_000;
  t.mock.method(performance, 'now', () => fakeNow);

  const { origin } = await startRoomServer(t);
  const sender = await joinRoomClient(t, origin, 'Alma');
  assert.deepEqual(sender.welcome.history, []);

  const beforeSend = Date.now();
  for (let i = 1; i <= 35; i++) {
    fakeNow += 500;
    sender.send({ type: 'chat', text: `Public message #${i}` });
    const packet = await sender.nextPacket('chat');
    assert.equal(packet.text, `Public message #${i}`);
    assert.equal(packet.id, sender.welcome.self.id);
    assert.equal(packet.name, 'Alma');
    assert.equal(typeof packet.ts, 'number');
    assert.ok(packet.ts >= beforeSend, 'server ts must be a valid epoch timestamp');
  }
  const afterSend = Date.now();

  const lateJoiner = await joinRoomClient(t, origin, 'Beto');
  assert.equal(lateJoiner.welcome.history.length, 30, 'history must be capped at 30 messages');
  assert.equal(lateJoiner.welcome.history[0].text, 'Public message #6');
  assert.equal(lateJoiner.welcome.history[29].text, 'Public message #35');
  for (const entry of lateJoiner.welcome.history) {
    assert.equal(entry.id, sender.welcome.self.id);
    assert.equal(entry.name, 'Alma');
    assert.equal(entry.color, sender.welcome.self.color);
    assert.equal(typeof entry.ts, 'number');
    assert.ok(entry.ts >= beforeSend && entry.ts <= afterSend);
    assert.equal('dm' in entry, false);
  }
});

test('direct messages route only to sender and recipient, stay out of history, and share the chat rate limit', async (t) => {
  let fakeNow = 200_000;
  t.mock.method(performance, 'now', () => fakeNow);

  const { origin } = await startRoomServer(t);
  const alma = await joinRoomClient(t, origin, 'Alma');
  const beto = await joinRoomClient(t, origin, 'Beto');
  const carla = await joinRoomClient(t, origin, 'Carla');
  await alma.nextPacket('join');
  await alma.nextPacket('join');
  await beto.nextPacket('join');

  fakeNow += 500;
  alma.send({ type: 'chat', text: 'Secret meetup at the plaza', to: beto.welcome.self.id });

  const dmAtSender = await alma.nextPacket('chat');
  const dmAtRecipient = await beto.nextPacket('chat');
  for (const dm of [dmAtSender, dmAtRecipient]) {
    assert.equal(dm.id, alma.welcome.self.id);
    assert.equal(dm.name, 'Alma');
    assert.equal(dm.color, alma.welcome.self.color);
    assert.equal(dm.text, 'Secret meetup at the plaza');
    assert.equal(dm.dm, true);
    assert.equal(dm.to, beto.welcome.self.id);
    assert.equal(dm.toName, 'Beto');
    assert.equal(typeof dm.ts, 'number');
  }

  // Shared 420ms rate limit applies immediately after a DM.
  alma.send({ type: 'chat', text: 'Too fast right after DM' });
  const rateLimited = await alma.nextPacket('chat_rate_limited');
  assert.ok(rateLimited.retryAfterMs > 0);

  // Send a public barrier so Carla processes everything in order, then assert Carla never saw the DM.
  fakeNow += 500;
  beto.send({ type: 'chat', text: 'Public hello everyone' });
  const carlaChat = await carla.nextPacket('chat');
  assert.equal(carlaChat.text, 'Public hello everyone');
  assert.equal(
    carla.inbox.filter((p) => p.type === 'chat').length,
    0,
    'third visitor must never receive a private DM',
  );

  // A new visitor joining afterwards must see only the public message in welcome.history.
  const dante = await joinRoomClient(t, origin, 'Dante');
  assert.equal(dante.welcome.history.length, 1);
  assert.equal(dante.welcome.history[0].text, 'Public hello everyone');
});

test('direct messages to offline, unknown, or self recipients return recipient_offline without broadcasting', async (t) => {
  let fakeNow = 300_000;
  t.mock.method(performance, 'now', () => fakeNow);

  const { origin } = await startRoomServer(t);
  const alma = await joinRoomClient(t, origin, 'Alma');
  const beto = await joinRoomClient(t, origin, 'Beto');
  const carla = await joinRoomClient(t, origin, 'Carla');
  await alma.nextPacket('join');
  await alma.nextPacket('join');
  await beto.nextPacket('join');

  // Beto leaves the room.
  const betoClosed = once(beto.ws, 'close');
  beto.send({ type: 'leave' });
  await betoClosed;
  await alma.nextPacket('leave');
  await carla.nextPacket('leave');

  // 1. DM to departed visitor -> recipient_offline error.
  fakeNow += 500;
  alma.send({ type: 'chat', text: 'Are you still there?', to: beto.welcome.self.id });
  const errOffline = await alma.nextPacket('chat_error');
  assert.equal(errOffline.code, 'recipient_offline');
  assert.equal(typeof errOffline.message, 'string');

  // 2. DM to unknown ID -> recipient_offline error.
  alma.send({ type: 'chat', text: 'Ghost?', to: 'nonexistent-id' });
  const errUnknown = await alma.nextPacket('chat_error');
  assert.equal(errUnknown.code, 'recipient_offline');

  // 3. DM to self -> recipient_offline error.
  alma.send({ type: 'chat', text: 'Talking to myself', to: alma.welcome.self.id });
  const errSelf = await alma.nextPacket('chat_error');
  assert.equal(errSelf.code, 'recipient_offline');

  // Sync barrier: verify Carla received none of the failed DMs and history remained empty.
  alma.send({ type: 'chat', text: 'Public check' });
  const publicMsg = await carla.nextPacket('chat');
  assert.equal(publicMsg.text, 'Public check');
  assert.equal(carla.inbox.filter((p) => p.type === 'chat').length, 0);

  const late = await joinRoomClient(t, origin, 'Dante');
  assert.equal(late.welcome.history.length, 1);
  assert.equal(late.welcome.history[0].text, 'Public check');
});

test('invite deep links spawn guests beside live hosts, at nearest transit platform, or at fallback coordinates', async (t) => {
  let fakeNow = 90_000;
  t.mock.method(performance, 'now', () => fakeNow);
  const advanceClock = (ms) => {
    fakeNow += ms;
  };

  const { origin } = await startRoomServer(t, {
    maxConnectionsPerIp: 12,
    maxPlayersPerIp: 12,
    moveFlushIntervalMs: 1,
  });
  const host = await joinRoomClient(t, origin, 'Host', { invite: { spotId: 'starlight-summit' } });
  const hostPose = host.welcome.self;
  assert.ok(canStand(hostPose.x, hostPose.north, hostPose.floor));
  assert.ok(hostPose.north > 460, 'host should spawn at starlight-summit');

  // 1. Live host invite spawns guest beside host (0.9–3.5 m), facing host, without overlap.
  const guest1 = await joinRoomClient(t, origin, 'Guest1', { invite: { hostId: hostPose.id } });
  const g1 = guest1.welcome.self;
  assert.ok(canStand(g1.x, g1.north, g1.floor), 'guest1 pose must be standable');
  const dist1 = Math.hypot(g1.x - hostPose.x, g1.north - hostPose.north);
  assert.ok(dist1 > 0.85 && dist1 <= 3.6, `expected guest1 beside host, got ${dist1} m`);
  const expectedAngle = Math.atan2(hostPose.x - g1.x, hostPose.north - g1.north);
  const angleDiff = Math.abs(
    Math.atan2(Math.sin(g1.angle - expectedAngle), Math.cos(g1.angle - expectedAngle)),
  );
  assert.ok(angleDiff < 1e-3, 'guest1 should face the live host');

  // Second guest joining same host must not overlap host or guest1.
  const guest2 = await joinRoomClient(t, origin, 'Guest2', { invite: { hostId: hostPose.id } });
  const g2 = guest2.welcome.self;
  assert.ok(canStand(g2.x, g2.north, g2.floor));
  assert.ok(Math.hypot(g2.x - hostPose.x, g2.north - hostPose.north) > 0.85);
  assert.ok(Math.hypot(g2.x - g1.x, g2.north - g1.north) > 0.85);

  // 2. Host disconnects; guest using stale hostId + coordinates falls back to validated coordinates + heading.
  const hostClosed = once(host.ws, 'close');
  host.send({ type: 'leave' });
  await hostClosed;

  const coordGuest = await joinRoomClient(t, origin, 'CoordGuest', {
    invite: {
      hostId: hostPose.id,
      x: hostPose.x,
      north: hostPose.north,
      floor: Math.round(hostPose.floor * 100) / 100,
      angle: 1.25,
    },
  });
  const cg = coordGuest.welcome.self;
  assert.ok(canStand(cg.x, cg.north, cg.floor));
  assert.ok(
    Math.hypot(cg.x - hostPose.x, cg.north - hostPose.north) <= 3.6,
    'coordinate fallback should spawn near encoded coordinates',
  );
  assert.ok(Math.abs(cg.angle - 1.25) < 1e-3, 'coordinate fallback should preserve invite heading');

  // 3. Host riding transit: invited guest spawns at nearest standable transit platform.
  const rider = await joinRoomClient(t, origin, 'TransitHost');
  const observer = await joinRoomClient(t, origin, 'TransitObserver');
  await rider.nextPacket('join');
  await walkWaypoints(rider, observer, CROWN_HUB_WAYPOINTS, advanceClock);
  const cable = getTransitVehicle('teleferico-norte-0');
  advanceClock(500);
  rider.send({ type: 'transit', mode: 'board', vehicle: cable.id });
  const [rx, rn, rf] = cable.sampler.getPointAt(0.05);
  rider.send({
    type: 'transit',
    mode: 'ride',
    x: rx,
    north: rn,
    floor: rf + CABLE_CABIN_OFFSET_Y,
    angle: 0.2,
  });
  await takeMove(observer, rider.welcome.self.id);

  const transitGuest = await joinRoomClient(t, origin, 'TransitGuest', {
    invite: {
      hostId: rider.welcome.self.id,
    },
  });
  const tg = transitGuest.welcome.self;
  assert.ok(canStand(tg.x, tg.north, tg.floor), 'transit guest pose must be standable');
  const minPlatDist = Math.min(
    ...cable.platforms.map((p) => Math.hypot(tg.x - p.x, tg.north - p.north)),
  );
  assert.ok(
    minPlatDist <= 3.6,
    `expected transit guest near nearest platform, got ${minPlatDist} m`,
  );
});

test('all district spots including center-blocked spots spawn guests safely on standable surfaces', async (t) => {
  const { origin } = await startRoomServer(t, {
    maxConnectionsPerIp: worldCounts.spots,
    maxPlayersPerIp: worldCounts.spots,
  });
  const centerBlockedIds = new Set([
    'cafe-plaza-terrace',
    'cafe-gallery-west',
    'cafe-gallery-east',
    'rest-garden-west',
    'guitar-bazaar',
    'cafe-cantina-musica',
  ]);
  assert.equal(spots.length, worldCounts.spots);

  for (const spot of spots) {
    const client = await joinRoomClient(t, origin, 'SpotGuest', { invite: { spotId: spot.id } });
    const p = client.welcome.self;
    assert.ok(
      canStand(p.x, p.north, p.floor),
      `spot ${spot.id} resolved non-standable pose (${p.x}, ${p.north}, ${p.floor})`,
    );
    const dist = Math.hypot(p.x - spot.x, p.north - spot.north);
    assert.ok(dist <= 3.6, `spot ${spot.id} spawned too far from center: ${dist} m`);
    assert.ok(
      Math.abs(p.floor - spot.floor) <= 1.5,
      `spot ${spot.id} spawned on wrong elevation: ${p.floor} vs ${spot.floor}`,
    );
    if (centerBlockedIds.has(spot.id)) {
      assert.ok(dist >= 0.89 || canStand(spot.x, spot.north, p.floor));
    }
    const closed = once(client.ws, 'close');
    client.send({ type: 'leave' });
    await closed;
  }
});

test('invalid invite links fall back to Marigold Bridge and resumeToken always takes precedence over invite', async (t) => {
  let fakeNow = 120_000;
  t.mock.method(performance, 'now', () => fakeNow);
  const advanceClock = (ms) => {
    fakeNow += ms;
  };

  const { origin } = await startRoomServer(t, {
    maxConnectionsPerIp: 10,
    maxPlayersPerIp: 10,
    moveFlushIntervalMs: 1,
  });

  const invalidCases = [
    { spotId: 'nonexistent-landmark' },
    { x: 9999, north: 9999, floor: 0, angle: 0 },
    { x: Number.NaN, north: 50, floor: 0 },
    { x: 0, north: 0, floor: 50 }, // far above bridge, no standable surface
  ];
  const isBridgeSpawn = (pose) =>
    spawns.some(([sx, sn]) => Math.hypot(pose.x - sx, pose.north - sn) < 1e-4);

  for (const badInvite of invalidCases) {
    const guest = await joinRoomClient(t, origin, 'FallbackGuest', { invite: badInvite });
    assert.ok(
      isBridgeSpawn(guest.welcome.self),
      `expected Marigold Bridge fallback for ${JSON.stringify(badInvite)}, got (${guest.welcome.self.x}, ${guest.welcome.self.north})`,
    );
    const closed = once(guest.ws, 'close');
    guest.send({ type: 'leave' });
    await closed;
  }

  // Resume precedence: visitor walks on bridge, disconnects unexpectedly, and reconnects with BOTH resumeToken and an invite.
  const visitor = await joinRoomClient(t, origin, 'Resumer');
  const observer = await joinRoomClient(t, origin, 'Watcher');
  await visitor.nextPacket('join');
  const moved = await walkWaypoints(visitor, observer, [[1, 4]], advanceClock);
  const token = visitor.welcome.resumeToken;

  visitor.ws.terminate();
  await observer.nextPacket('leave');

  const resumed = await joinRoomClient(t, origin, 'Resumer', {
    resumeToken: token,
    invite: {
      spotId: 'starlight-summit',
    },
  });
  assert.equal(resumed.welcome.resumed, true);
  assert.equal(resumed.welcome.self.x, moved.x);
  assert.equal(resumed.welcome.self.north, moved.north);
  assert.equal(resumed.welcome.self.floor, moved.floor);
});

test('GET /api/rooms reports live room occupancy without PII and disables caching', async (t) => {
  const { origin } = await startRoomServer(t);

  const initialRes = await fetch(`${origin}/api/rooms`);
  assert.equal(initialRes.status, 200);
  assert.equal(initialRes.headers.get('cache-control'), 'no-store');
  const initialBody = await initialRes.json();
  assert.deepEqual(initialBody.rooms, [
    {
      id: 'main',
      players: 0,
      capacity: spawns.length,
      isOverflow: false,
      occupantPreview: [],
      locked: false,
      hasPasscode: false,
    },
  ]);
  assert.equal(initialBody.totalPlayers, 0);
  assert.equal(initialBody.capacityPerRoom, spawns.length);

  const a = await joinRoomClient(t, origin, 'SecretNameA');
  const b = await joinRoomClient(t, origin, 'SecretNameB', { roomId: 'party-1' });
  assert.equal(a.welcome.roomId, 'main');
  assert.equal(b.welcome.roomId, 'party-1');

  const liveRes = await fetch(`${origin}/api/rooms`);
  const liveText = await liveRes.text();
  assert.equal(liveText.includes(a.welcome.resumeToken), false, 'must not leak resumeToken');
  assert.equal(liveText.includes('127.0.0.1'), false, 'must not leak client IP');

  const liveBody = JSON.parse(liveText);
  assert.equal(liveBody.totalPlayers, 2);
  assert.deepEqual(liveBody.rooms, [
    {
      id: 'main',
      players: 1,
      capacity: spawns.length,
      isOverflow: false,
      occupantPreview: ['SecretNameA'],
      locked: false,
      hasPasscode: false,
    },
    {
      id: 'party-1',
      players: 1,
      capacity: spawns.length,
      isOverflow: false,
      occupantPreview: ['SecretNameB'],
      locked: false,
      hasPasscode: false,
    },
  ]);

  a.ws.terminate();
  b.ws.terminate();
});

test('25th visitor to main automatically overflows into main-2 with roomId in welcome', async (t) => {
  const front = new URL('https://district.example:8443');
  const { origin } = await startRoomServer(t, { publicOrigin: front });
  const joined = [];

  for (let i = 0; i < 24; i++) {
    const ip = `203.0.113.${10 + Math.floor(i / 4)}`;
    const client = await joinRoomClient(t, origin, `Visitor-${i + 1}`, {
      wsOptions: {
        origin: front.origin,
        headers: { Host: front.host, 'X-Forwarded-For': ip },
      },
    });
    assert.equal(client.welcome.roomId, 'main');
    joined.push(client);
  }

  // 25th visitor requesting default main overflows automatically to main-2 instead of 1013.
  const overflowVisitor = await joinRoomClient(t, origin, 'Visitor-25', {
    wsOptions: {
      origin: front.origin,
      headers: { Host: front.host, 'X-Forwarded-For': '203.0.113.99' },
    },
  });
  assert.equal(overflowVisitor.welcome.roomId, 'main-2');
  assert.deepEqual(overflowVisitor.welcome.players, []);

  const res = await fetch(`${origin}/api/rooms`);
  const body = await res.json();
  assert.equal(body.totalPlayers, 25);
  assert.deepEqual(body.rooms, [
    {
      id: 'main',
      players: 24,
      capacity: spawns.length,
      isOverflow: false,
      occupantPreview: ['Visitor-1', 'Visitor-2', 'Visitor-3', 'Visitor-4'],
      locked: false,
      hasPasscode: false,
    },
    {
      id: 'main-2',
      players: 1,
      capacity: spawns.length,
      isOverflow: true,
      occupantPreview: ['Visitor-25'],
      locked: false,
      hasPasscode: false,
    },
  ]);

  for (const p of joined) p.ws.terminate();
  overflowVisitor.ws.terminate();
});

test('custom rooms isolate players, chat, emotes, voice, and resumeSessions and reject invalid slugs with 400', async (t) => {
  const { origin } = await startRoomServer(t, {
    maxConnectionsPerIp: 10,
    maxPlayersPerIp: 10,
    resumeTtlMs: 5_000,
  });

  // Invalid room slugs return HTTP 400 during WebSocket upgrade.
  await expectUpgradeStatus(origin, 400, {}, 'BAD_SLUG');
  await expectUpgradeStatus(origin, 400, {}, '../etc');
  await expectUpgradeStatus(origin, 400, {}, '');
  await expectUpgradeStatus(origin, 400, {}, 'a'.repeat(33));

  const mainA = await joinRoomClient(t, origin, 'MainAlma');
  const partyA = await joinRoomClient(t, origin, 'PartyBeto', { roomId: 'party-1' });
  const partyB = await joinRoomClient(t, origin, 'PartyCora', { roomId: 'party-1' });
  await partyA.nextPacket('join');

  assert.equal(mainA.welcome.roomId, 'main');
  assert.equal(partyA.welcome.roomId, 'party-1');
  assert.equal(partyB.welcome.roomId, 'party-1');
  assert.deepEqual(mainA.welcome.players, []);
  assert.equal(partyB.welcome.players.length, 1);
  assert.equal(partyB.welcome.players[0].id, partyA.welcome.self.id);

  // Chat, emotes, and voice in party-1 never leak to main.
  partyA.send({ type: 'chat', text: 'Fiesta only!' });
  partyA.send({ type: 'emote', emote: 'cheer' });
  partyA.send({ type: 'mic', enabled: true });
  partyA.ws.send(Buffer.alloc(VOICE_SAMPLES, 0x42));
  assert.equal((await partyB.nextPacket('chat')).text, 'Fiesta only!');
  assert.equal((await partyB.nextPacket('emote')).emote, 'cheer');
  await partyB.nextPacket('voice');

  // Sync mainA with a self-chat to confirm nothing from party-1 arrived.
  mainA.send({ type: 'chat', text: 'Main ping' });
  const mainChat = await mainA.nextPacket('chat');
  assert.equal(mainChat.text, 'Main ping');
  assert.equal(mainA.inbox.length, 0);
  assert.equal(mainA.binaryFrames.length, 0);
  assert.equal(partyB.binaryFrames.length, 1);

  // Move partyA, disconnect, and verify resumeToken works in party-1 but NOT in main.
  const startPose = partyA.welcome.self;
  const targetX = startPose.x + 0.3;
  const targetNorth = startPose.north + 0.2;
  partyA.send({ type: 'move', x: targetX, north: targetNorth, angle: 0.4 });
  await partyB.nextPacket('moves');
  const partyToken = partyA.welcome.resumeToken;
  partyA.ws.terminate();
  await partyB.nextPacket('leave');

  // Trying to use party-1's resumeToken in main does not resume.
  const wrongRoom = await joinRoomClient(t, origin, 'WrongRoom', {
    resumeToken: partyToken,
    roomId: 'main',
  });
  assert.equal(wrongRoom.welcome.resumed, false);
  wrongRoom.ws.terminate();

  // Reconnecting to party-1 with partyToken restores pose.
  const resumedParty = await joinRoomClient(t, origin, 'PartyBeto', {
    resumeToken: partyToken,
    roomId: 'party-1',
  });
  assert.equal(resumedParty.welcome.roomId, 'party-1');
  assert.equal(resumedParty.welcome.resumed, true);
  assert.ok(Math.abs(resumedParty.welcome.self.x - targetX) < 1e-6);
  assert.ok(Math.abs(resumedParty.welcome.self.north - targetNorth) < 1e-6);

  mainA.ws.terminate();
  partyB.ws.terminate();
  resumedParty.ws.terminate();
});

test('empty custom and overflow rooms are reclaimed after resumeSessions expire and maxRooms is enforced', async (t) => {
  const { origin } = await startRoomServer(t, {
    maxRooms: 2,
    resumeTtlMs: 80,
    roomIdleTtlMs: 40,
    maxConnectionsPerIp: 10,
    maxPlayersPerIp: 10,
  });

  // Create custom room (now 2 active rooms: main + temp-room).
  const visitor = await joinRoomClient(t, origin, 'TempGuest', { roomId: 'temp-room' });
  assert.equal(visitor.welcome.roomId, 'temp-room');

  // Attempting to create a 3rd room exceeds maxRooms=2 and rejects with 1013.
  const thirdSocket = await openRaw(origin, {}, 'third-room');
  const limitErr = await expectRejectedJoin(thirdSocket, 'BlockedGuest', 1013);
  assert.equal(limitErr.code, 'district_full');
  assert.match(limitErr.message, /full/i);

  // Disconnect unexpectedly: room stays alive while resumeSession is active.
  visitor.ws.terminate();
  await delay(20);
  const duringResume = await (await fetch(`${origin}/api/rooms`)).json();
  assert.ok(
    duringResume.rooms.some((r) => r.id === 'temp-room'),
    'room should remain allocated during resume TTL window',
  );

  // Wait for resumeTtlMs (80ms) + roomIdleTtlMs (40ms) + buffer.
  await delay(180);
  const afterReclaim = await (await fetch(`${origin}/api/rooms`)).json();
  assert.deepEqual(afterReclaim.rooms, [
    {
      id: 'main',
      players: 0,
      capacity: spawns.length,
      isOverflow: false,
      occupantPreview: [],
      locked: false,
      hasPasscode: false,
    },
  ]);

  // Now that temp-room was reclaimed, creating third-room succeeds!
  const thirdOk = await joinRoomClient(t, origin, 'ThirdGuest', { roomId: 'third-room' });
  assert.equal(thirdOk.welcome.roomId, 'third-room');

  // Explicit leave clears resumeSession immediately and reclaims after roomIdleTtlMs.
  const closed = once(thirdOk.ws, 'close');
  thirdOk.send({ type: 'leave' });
  await closed;
  await delay(90);
  const afterLeave = await (await fetch(`${origin}/api/rooms`)).json();
  assert.deepEqual(afterLeave.rooms, [
    {
      id: 'main',
      players: 0,
      capacity: spawns.length,
      isOverflow: false,
      occupantPreview: [],
      locked: false,
      hasPasscode: false,
    },
  ]);
});

test('concurrent moves from multiple players within one tick arrive in a single moves frame per observer', async (t) => {
  const { origin } = await startRoomServer(t, { moveFlushIntervalMs: 40 });
  const a = await joinRoomClient(t, origin, 'Alma');
  const b = await joinRoomClient(t, origin, 'Beto');
  const c = await joinRoomClient(t, origin, 'Carla');
  await a.nextPacket('join');
  await a.nextPacket('join');
  await b.nextPacket('join');

  const aStart = a.welcome.self;
  const bStart = b.welcome.self;

  // 1. Sole mover: only Alma moves -> Beto and Carla receive one moves frame, Alma receives none.
  a.send({ type: 'move', x: aStart.x, north: aStart.north + 0.2, angle: 0.35 });
  const [bSole, cSole] = await Promise.all([b.nextPacket('moves'), c.nextPacket('moves')]);
  assert.deepEqual(bSole, {
    type: 'moves',
    moves: [
      {
        id: aStart.id,
        x: aStart.x,
        north: aStart.north + 0.2,
        floor: aStart.floor,
        angle: 0.35,
        sitting: false,
      },
    ],
  });
  assert.deepEqual(cSole, bSole);
  await delay(60);
  assert.equal(
    a.inbox.filter((m) => m.type === 'moves').length,
    0,
    'sole mover must not receive its own single-mover batch',
  );

  // 2. Multiple concurrent movers in the same tick: Alma and Beto both move -> all 3 receive 1 shared moves frame.
  a.inbox.length = 0;
  b.inbox.length = 0;
  c.inbox.length = 0;
  a.send({ type: 'move', x: aStart.x, north: aStart.north + 0.45, angle: 0.7 });
  b.send({ type: 'move', x: bStart.x, north: bStart.north + 0.3, angle: -0.4 });

  const [aBatch, bBatch, cBatch] = await Promise.all([
    a.nextPacket('moves'),
    b.nextPacket('moves'),
    c.nextPacket('moves'),
  ]);
  assert.equal(cBatch.moves.length, 2, 'concurrent moves must coalesce into one moves frame');
  assert.deepEqual(aBatch, cBatch);
  assert.deepEqual(bBatch, cBatch);
  const byId = new Map(cBatch.moves.map((entry) => [entry.id, entry]));
  assert.deepEqual(byId.get(aStart.id), {
    id: aStart.id,
    x: aStart.x,
    north: aStart.north + 0.45,
    floor: aStart.floor,
    angle: 0.7,
    sitting: false,
  });
  assert.deepEqual(byId.get(bStart.id), {
    id: bStart.id,
    x: bStart.x,
    north: bStart.north + 0.3,
    floor: bStart.floor,
    angle: -0.4,
    sitting: false,
  });
  await delay(60);
  assert.equal(c.inbox.filter((m) => m.type === 'moves').length, 0);
});

test('a player who leaves or disconnects before a tick flushes does not appear in the subsequent moves batch', async (t) => {
  const { origin } = await startRoomServer(t, { moveFlushIntervalMs: 50 });
  const a = await joinRoomClient(t, origin, 'Alma');
  const b = await joinRoomClient(t, origin, 'Beto');
  const observer = await joinRoomClient(t, origin, 'Carla');
  await a.nextPacket('join');
  await a.nextPacket('join');
  await b.nextPacket('join');

  // 1. Alma moves and immediately sends explicit leave before the 50ms tick flushes, while Beto also moves.
  const aStart = a.welcome.self;
  const bStart = b.welcome.self;
  a.send({ type: 'move', x: aStart.x, north: aStart.north + 0.25, angle: 0.5 });
  b.send({ type: 'move', x: bStart.x, north: bStart.north + 0.25, angle: 0.6 });
  const aClosed = once(a.ws, 'close');
  a.send({ type: 'leave' });
  await aClosed;
  const leavePacket = await observer.nextPacket('leave');
  assert.equal(leavePacket.id, aStart.id);

  const batch = await observer.nextPacket('moves');
  assert.deepEqual(batch.moves, [
    {
      id: bStart.id,
      x: bStart.x,
      north: bStart.north + 0.25,
      floor: bStart.floor,
      angle: 0.6,
      sitting: false,
    },
  ]);

  // 2. Sole mover disconnects abruptly before the tick flushes -> observer receives leave and zero moves frames.
  observer.inbox.length = 0;
  b.send({ type: 'move', x: bStart.x, north: bStart.north + 0.5, angle: 0.9 });
  b.ws.terminate();
  assert.equal((await observer.nextPacket('leave')).id, bStart.id);
  await delay(80);
  assert.equal(
    observer.inbox.filter((m) => m.type === 'moves').length,
    0,
    'departed sole mover must not flush a stale moves batch',
  );
});

test('resume sessions enforce per-IP cap, evict oldest tokens, clear evicted timers, and fall back cleanly', async (t) => {
  const { origin } = await startRoomServer(t, {
    resumeTtlMs: 60_000,
    maxResumeSessionsPerIp: 3,
    maxResumeSessions: 10,
    joinRateBurst: 20,
  });

  const clearedTimers = [];
  const origClearTimeout = globalThis.clearTimeout;
  t.mock.method(globalThis, 'clearTimeout', (timer) => {
    clearedTimers.push(timer);
    return origClearTimeout(timer);
  });

  // Connect an observer so we can reliably wait for each abrupt disconnect to be processed server-side.
  const observer = await joinRoomClient(t, origin, 'Observer');

  const captured = [];
  for (let i = 0; i < 6; i++) {
    const client = await joinRoomClient(t, origin, `Visitor-${i}`);
    await observer.nextPacket('join');
    const token = client.welcome.resumeToken;
    const id = client.welcome.self.id;
    client.ws.terminate();
    await observer.nextPacket('leave');
    captured.push({ token, id, index: i });
  }

  // Disconnecting 6 times with maxResumeSessionsPerIp=3 must evict the 3 oldest sessions and clear their timers.
  assert.ok(
    clearedTimers.length >= 3,
    `expected at least 3 evicted resume timers to be cleared, got ${clearedTimers.length}`,
  );

  // Earliest 3 tokens (0, 1, 2) were evicted and must fall back cleanly to a fresh spawn without error.
  for (let i = 0; i < 3; i++) {
    const retry = await joinRoomClient(t, origin, `Visitor-${i}`, {
      resumeToken: captured[i].token,
    });
    await observer.nextPacket('join');
    assert.equal(retry.welcome.resumed, false, `token ${i} should have been evicted`);
    assert.notEqual(retry.welcome.self.id, captured[i].id);
    const closed = once(retry.ws, 'close');
    retry.send({ type: 'leave' });
    await closed;
    await observer.nextPacket('leave');
  }

  // Latest 3 tokens (3, 4, 5) remain resumable and restore prior visitor ID.
  for (let i = 3; i < 6; i++) {
    const retry = await joinRoomClient(t, origin, `Visitor-${i}`, {
      resumeToken: captured[i].token,
    });
    await observer.nextPacket('join');
    assert.equal(retry.welcome.resumed, true, `token ${i} should still be resumable`);
    assert.equal(retry.welcome.self.id, captured[i].id);
    const closed = once(retry.ws, 'close');
    retry.send({ type: 'leave' });
    await closed;
    await observer.nextPacket('leave');
  }
});

test('resume sessions enforce global cap across distinct proxied IPs by evicting oldest entries first', async (t) => {
  const front = new URL('https://district.example:8443');
  const { origin } = await startRoomServer(t, {
    publicOrigin: front,
    resumeTtlMs: 60_000,
    maxResumeSessionsPerIp: 4,
    maxResumeSessions: 5,
    joinRateBurst: 20,
  });

  const observer = await joinRoomClient(t, origin, 'Observer', {
    wsOptions: {
      origin: front.origin,
      headers: { Host: front.host, 'X-Forwarded-For': '203.0.113.1' },
    },
  });

  // 8 distinct IPs each join and disconnect abruptly (none exceed maxResumeSessionsPerIp=4).
  const captured = [];
  for (let i = 0; i < 8; i++) {
    const ip = `203.0.113.${10 + i}`;
    const headers = { origin: front.origin, headers: { Host: front.host, 'X-Forwarded-For': ip } };
    const client = await joinRoomClient(t, origin, `Guest-${i}`, { wsOptions: headers });
    await observer.nextPacket('join');
    captured.push({ token: client.welcome.resumeToken, id: client.welcome.self.id, headers });
    client.ws.terminate();
    await observer.nextPacket('leave');
  }

  // Only the 5 most recent sessions (indices 3..7) should remain resumable; indices 0..2 were evicted.
  let resumedCount = 0;
  for (let i = 0; i < captured.length; i++) {
    const retry = await joinRoomClient(t, origin, `Guest-${i}`, {
      wsOptions: captured[i].headers,
      resumeToken: captured[i].token,
    });
    await observer.nextPacket('join');
    if (retry.welcome.resumed) {
      resumedCount += 1;
      assert.equal(retry.welcome.self.id, captured[i].id);
    }
    assert.equal(
      retry.welcome.resumed,
      i >= 3,
      `expected token ${i} resumed=${i >= 3}, got ${retry.welcome.resumed}`,
    );
    const closed = once(retry.ws, 'close');
    retry.send({ type: 'leave' });
    await closed;
    await observer.nextPacket('leave');
  }
  assert.equal(resumedCount, 5);
});

test('per-IP join rate limiter rejects rapid join bursts with 1013, recovers after refill, and isolates distinct IPs', async (t) => {
  let fakeNow = 400_000;
  t.mock.method(performance, 'now', () => fakeNow);

  const front = new URL('https://district.example:8443');
  const { origin } = await startRoomServer(t, {
    publicOrigin: front,
    joinRateBurst: 4,
    joinRateIntervalMs: 1_000,
    maxJoinRateEntries: 4,
  });

  const ipHeaders = (ip) => ({
    origin: front.origin,
    headers: { Host: front.host, 'X-Forwarded-For': ip },
  });

  // Burst of 4 rapid join+leave cycles from 203.0.113.50 succeeds.
  for (let i = 0; i < 4; i++) {
    const client = await joinRoomClient(t, origin, `Burst-${i}`, {
      wsOptions: ipHeaders('203.0.113.50'),
    });
    const closed = once(client.ws, 'close');
    client.send({ type: 'leave' });
    await closed;
  }

  // 5th immediate join from the same IP is rate-limited with 1013 and an error packet.
  const throttled = await openRaw(origin, ipHeaders('203.0.113.50'));
  const rateErr = await expectRejectedJoin(throttled, 'Burst-5', 1013);
  assert.equal(rateErr.code, 'join_rate_limited');
  assert.match(rateErr.message, /too many join/i);

  // Another IP is unaffected and can join immediately.
  const other = await joinRoomClient(t, origin, 'OtherIp', {
    wsOptions: ipHeaders('203.0.113.51'),
  });
  assert.equal(other.welcome.self.name, 'OtherIp');
  const otherClosed = once(other.ws, 'close');
  other.send({ type: 'leave' });
  await otherClosed;

  // Advancing time by 1 refill interval (1000ms) restores 1 join token for 203.0.113.50.
  fakeNow += 1_000;
  const recovered = await joinRoomClient(t, origin, 'Recovered', {
    wsOptions: ipHeaders('203.0.113.50'),
  });
  assert.equal(recovered.welcome.self.name, 'Recovered');
  const recClosed = once(recovered.ws, 'close');
  recovered.send({ type: 'leave' });
  await recClosed;

  // Capacity bound on joinRateByIp handles more distinct IPs than maxJoinRateEntries without error.
  for (let i = 0; i < 8; i++) {
    const peer = await joinRoomClient(t, origin, `Cap-${i}`, {
      wsOptions: ipHeaders(`203.0.113.${60 + i}`),
    });
    const closed = once(peer.ws, 'close');
    peer.send({ type: 'leave' });
    await closed;
  }
});

test('join rate limiter prunes full buckets cleanly and keeps active throttled IPs under LRU eviction', async (t) => {
  let fakeNow = 450_000;
  t.mock.method(performance, 'now', () => fakeNow);

  const front = new URL('https://district.example:8443');
  const { origin } = await startRoomServer(t, {
    publicOrigin: front,
    joinRateBurst: 2,
    joinRateIntervalMs: 1_000,
    maxJoinRateEntries: 2,
  });

  const ipHeaders = (ip) => ({
    origin: front.origin,
    headers: { Host: front.host, 'X-Forwarded-For': ip },
  });

  const joinAndLeave = async (name, ip) => {
    const client = await joinRoomClient(t, origin, name, { wsOptions: ipHeaders(ip) });
    const closed = once(client.ws, 'close');
    client.send({ type: 'leave' });
    await closed;
  };

  // Phase 1: Full buckets are pruned before LRU eviction.
  // IP A spends 1 token (1 left; full after +1000ms).
  await joinAndLeave('IpA-1', '203.0.113.80');
  fakeNow += 500;
  // IP B spends both tokens (0 left; needs +2000ms to be full).
  await joinAndLeave('IpB-1', '203.0.113.81');
  await joinAndLeave('IpB-2', '203.0.113.81');

  // At +1000ms from IP A's join, IP A is full while IP B still has only 0.5 tokens.
  fakeNow += 500;
  // IP C arrives at capacity (2/2): IP A should be pruned as full, leaving IP B intact.
  await joinAndLeave('IpC-1', '203.0.113.82');

  // IP B must still be tracked and throttled (0.5 tokens < 1).
  const ipBThrottled = await openRaw(origin, ipHeaders('203.0.113.81'));
  await expectRejectedJoin(ipBThrottled, 'IpB-3', 1013);

  // Phase 2: When no buckets are full, LRU eviction keeps recently active (including throttled) IPs.
  // Currently map order is [IP C (1 token), IP B (0.5 tokens, just refreshed by rejected join)].
  // Advance 100ms (neither is full), drain IP C to 0 tokens, then touch IP C again while throttled.
  fakeNow += 100;
  await joinAndLeave('IpC-2', '203.0.113.82');
  const ipCThrottled = await openRaw(origin, ipHeaders('203.0.113.82'));
  await expectRejectedJoin(ipCThrottled, 'IpC-3', 1013);
  // Map order is now [IP B (oldest, 0.6 tokens), IP C (most recent, 0.1 tokens)].
  // IP D arrives at capacity: IP B (oldest) must be evicted while active IP C stays throttled.
  await joinAndLeave('IpD-1', '203.0.113.83');

  const ipCStillThrottled = await openRaw(origin, ipHeaders('203.0.113.82'));
  await expectRejectedJoin(ipCStillThrottled, 'IpC-4', 1013);

  // IP B was evicted, so it gets a fresh bucket and can join immediately.
  await joinAndLeave('IpB-Fresh', '203.0.113.81');
});

test('40 sequential connect-join-drop cycles from one IP are rate-limited and retain at most maxResumeSessionsPerIp tokens', async (t) => {
  let fakeNow = 500_000;
  t.mock.method(performance, 'now', () => fakeNow);

  const { origin } = await startRoomServer(t);

  const tokens = [];
  let rejectedCount = 0;

  for (let i = 0; i < 40; i++) {
    const wire = await openRaw(origin);
    const inbox = [];
    wire.on('message', (data) => inbox.push(JSON.parse(data.toString())));
    const closed = once(wire, 'close');
    wire.send(JSON.stringify({ type: 'join', name: `probe-${i}` }));

    const outcome = await new Promise((resolve) => {
      const onMsg = (data) => {
        const msg = JSON.parse(data.toString());
        if (msg.type === 'welcome') {
          wire.off('message', onMsg);
          resolve({ ok: true, welcome: msg });
        }
      };
      wire.on('message', onMsg);
      closed.then(([code]) => {
        wire.off('message', onMsg);
        resolve({ ok: false, code });
      });
    });

    if (outcome.ok) {
      tokens.push({ index: i, token: outcome.welcome.resumeToken, id: outcome.welcome.self.id });
      wire.terminate();
      await closed;
    } else {
      assert.equal(outcome.code, 1013);
      assert.ok(inbox.some((m) => m.type === 'error' && m.code === 'join_rate_limited'));
      rejectedCount += 1;
    }
  }

  assert.ok(rejectedCount > 0, 'expected rapid 40-cycle burst to reject excess joins');
  assert.equal(tokens.length, 8, 'default join burst should allow 8 rapid joins before throttling');

  // Advance clock so rate-limit bucket refills, then test every captured token.
  fakeNow += 60_000;
  let resumedCount = 0;
  let earliestResumed = false;
  let latestResumed = false;

  for (let i = 0; i < tokens.length; i++) {
    fakeNow += 3_000;
    const retry = await joinRoomClient(t, origin, `probe-${tokens[i].index}`, {
      resumeToken: tokens[i].token,
    });
    if (retry.welcome.resumed) {
      resumedCount += 1;
      if (i === 0) earliestResumed = true;
      if (i === tokens.length - 1) latestResumed = true;
    }
    const closed = once(retry.ws, 'close');
    retry.send({ type: 'leave' });
    await closed;
  }

  assert.ok(resumedCount <= 4, `expected resumedCount <= 4, got ${resumedCount}`);
  assert.equal(resumedCount, 4);
  assert.equal(earliestResumed, false, 'earliest token must be evicted');
  assert.equal(latestResumed, true, 'latest token must remain resumable');
});

test('presence status and AFK sync across room, validate inputs, and rate-limit bursts', async (t) => {
  const { origin } = await startRoomServer(t);
  const a = await joinRoomClient(t, origin, 'Marisol');
  assert.equal(a.welcome.self.status, 'active');
  assert.equal(a.welcome.self.afk, false);

  const b = await joinRoomClient(t, origin, 'Mateo');
  assert.equal(b.welcome.self.status, 'active');
  assert.equal(b.welcome.self.afk, false);
  assert.equal(b.welcome.players[0].status, 'active');
  assert.equal(b.welcome.players[0].afk, false);

  const joinPacket = await a.nextPacket('join');
  assert.equal(joinPacket.player.status, 'active');
  assert.equal(joinPacket.player.afk, false);

  // Invalid status values and non-boolean afk values are ignored.
  a.send({ type: 'status', status: 'invisible', afk: false });
  a.send({ type: 'status', status: 'busy', afk: 'yes' });
  a.send({ type: 'status' });

  // Valid manual busy update broadcasts to all clients.
  a.send({ type: 'status', status: 'busy', afk: false });
  const busyForB = await b.nextPacket('status');
  const busyForA = await a.nextPacket('status');
  assert.deepEqual(busyForB, {
    type: 'status',
    id: a.welcome.self.id,
    status: 'busy',
    afk: false,
    statusText: '',
    statusEmoji: '',
    statusExpiresAt: null,
  });
  assert.deepEqual(busyForA, busyForB);

  // Automatic AFK update preserves manual busy status.
  a.send({ type: 'status', afk: true });
  const afkForB = await b.nextPacket('status');
  assert.deepEqual(afkForB, {
    type: 'status',
    id: a.welcome.self.id,
    status: 'busy',
    afk: true,
    statusText: '',
    statusEmoji: '',
    statusExpiresAt: null,
  });

  // New joiners receive the latest status and afk in welcome.players.
  const c = await joinRoomClient(t, origin, 'Elena');
  const marisolInC = c.welcome.players.find((p) => p.id === a.welcome.self.id);
  assert.equal(marisolInC.status, 'busy');
  assert.equal(marisolInC.afk, true);
  assert.equal(marisolInC.statusText, '');
  assert.equal(marisolInC.statusEmoji, '');

  // Rate limiting drops rapid status spam beyond the burst allowance.
  const states = ['active', 'away', 'busy', 'active', 'away', 'busy', 'active', 'away'];
  for (const status of states) {
    c.send({ type: 'status', status, afk: false });
  }
  await delay(80);
  const received = b.inbox.filter((m) => m.type === 'status' && m.id === c.welcome.self.id);
  assert.ok(received.length >= 1, 'initial status updates should broadcast');
  assert.ok(received.length <= 4, `expected rate limit to cap burst <= 4, got ${received.length}`);
});

test('custom status text and emoji sanitize, reject invalid emojis, preserve on partial updates, rate-limit, and persist across resume', async (t) => {
  const { origin } = await startRoomServer(t);
  const a = await joinRoomClient(t, origin, 'Marisol');
  const b = await joinRoomClient(t, origin, 'Mateo');
  await a.nextPacket('join');

  assert.equal(a.welcome.self.statusText, '');
  assert.equal(a.welcome.self.statusEmoji, '');

  // Unsupported emoji and non-string custom fields are ignored.
  a.send({ type: 'status', statusEmoji: '🤖', statusText: 'Bot mode' });
  a.send({ type: 'status', statusText: 12345 });
  a.send({ type: 'status', statusEmoji: 12345 });

  // Control characters are stripped and length is bounded to 60 characters.
  const rawText = `  In\u0000\n\ta meeting ${'x'.repeat(70)}`;
  a.send({ type: 'status', status: 'busy', statusEmoji: '📅', statusText: rawText });
  const customForB = await b.nextPacket('status');
  const customForA = await a.nextPacket('status');
  assert.equal(customForB.id, a.welcome.self.id);
  assert.equal(customForB.status, 'busy');
  assert.equal(customForB.afk, false);
  assert.equal(customForB.statusEmoji, '📅');
  assert.equal(customForB.statusText.length, 60);
  assert.ok(customForB.statusText.startsWith('In a meeting xxx'));
  assert.deepEqual(customForA, customForB);

  // Clients sending only { status, afk } preserve their existing custom status.
  a.send({ type: 'status', status: 'away', afk: false });
  const partialForB = await b.nextPacket('status');
  await a.nextPacket('status');
  assert.equal(partialForB.status, 'away');
  assert.equal(partialForB.statusEmoji, '📅');
  assert.equal(partialForB.statusText, customForB.statusText);

  // Reconnecting with a valid resumeToken preserves custom statusText and statusEmoji.
  const token = a.welcome.resumeToken;
  const closed = once(a.ws, 'close');
  a.ws.terminate();
  await closed;
  await b.nextPacket('leave');

  const resumed = await joinRoomClient(t, origin, 'Marisol', { resumeToken: token });
  assert.equal(resumed.welcome.resumed, true);
  assert.equal(resumed.welcome.self.status, 'away');
  assert.equal(resumed.welcome.self.statusEmoji, '📅');
  assert.equal(resumed.welcome.self.statusText, customForB.statusText);

  const rejoinForB = await b.nextPacket('join');
  assert.equal(rejoinForB.player.statusEmoji, '📅');
  assert.equal(rejoinForB.player.statusText, customForB.statusText);

  // Sending empty statusText and statusEmoji clears custom status cleanly.
  resumed.send({ type: 'status', statusText: '', statusEmoji: '' });
  const clearedForB = await b.nextPacket('status');
  assert.equal(clearedForB.statusText, '');
  assert.equal(clearedForB.statusEmoji, '');
  assert.equal(clearedForB.status, 'away');

  // Rapid custom status updates share the status rate limit burst cap (<= 4).
  const spammer = await joinRoomClient(t, origin, 'Elena');
  for (let i = 0; i < 8; i++) {
    spammer.send({ type: 'status', statusEmoji: '☕', statusText: `Coffee #${i}` });
  }
  await delay(80);
  const spamReceived = b.inbox.filter(
    (m) => m.type === 'status' && m.id === spammer.welcome.self.id,
  );
  assert.ok(spamReceived.length >= 1, 'initial custom status updates should broadcast');
  assert.ok(
    spamReceived.length <= 4,
    `expected status rate limit to cap custom status burst <= 4, got ${spamReceived.length}`,
  );
});

test('visitor profile sanitizes role/bio/links on join, broadcasts live updates, preserves across reconnect resume, and rate limits bursts', async (t) => {
  const { origin } = await startRoomServer(t);
  const a = await joinRoomClient(t, origin, 'Maya', {
    joinPayload: {
      profile: {
        role: `  Product\u0000Designer ${'r'.repeat(60)}`,
        bio: `  Building\t3D galleries ${'b'.repeat(160)}`,
        links: [
          { label: 'Bad', url: 'javascript:alert(1)' },
          { label: 'Creds', url: 'https://user:secret@example.com' },
          { label: 'Portfolio', url: 'https://maya.design' },
          { label: 'GitHub', url: 'https://github.com/maya' },
          { label: 'Overflow', url: 'https://third.example.com' },
        ],
      },
    },
  });
  assert.equal(a.welcome.self.profile.role.length, 48);
  assert.ok(a.welcome.self.profile.role.startsWith('Product Designer'));
  assert.equal(a.welcome.self.profile.bio.length, 140);
  assert.ok(a.welcome.self.profile.bio.startsWith('Building 3D galleries'));
  assert.deepEqual(a.welcome.self.profile.links, [
    { label: 'Portfolio', url: 'https://maya.design/' },
    { label: 'GitHub', url: 'https://github.com/maya' },
  ]);

  // Existing and newly joining peers see Maya's normalized profile.
  const b = await joinRoomClient(t, origin, 'Mateo');
  await a.nextPacket('join');
  const mayaInWelcome = b.welcome.players.find((p) => p.id === a.welcome.self.id);
  assert.deepEqual(mayaInWelcome?.profile, a.welcome.self.profile);
  assert.deepEqual(b.welcome.self.profile, { role: '', bio: '', links: [] });

  // Malformed profile payloads are ignored without crashing or broadcasting.
  a.send({ type: 'profile', profile: 'not-an-object' });
  a.send({ type: 'profile', profile: ['bad'] });
  a.send({ type: 'profile' });

  // Live profile update broadcasts sanitized profile to all peers.
  a.send({
    type: 'profile',
    profile: {
      role: 'Spatial Engineer',
      bio: 'Hosting Friday critiques near the plaza.',
      links: [
        { label: 'Site', url: 'https://coco.town' },
        { label: 'Unsafe', url: 'data:text/html,hi' },
      ],
    },
  });
  const liveForB = await b.nextPacket('profile');
  const liveForA = await a.nextPacket('profile');
  assert.equal(liveForB.id, a.welcome.self.id);
  assert.deepEqual(liveForB.profile, {
    role: 'Spatial Engineer',
    bio: 'Hosting Friday critiques near the plaza.',
    links: [{ label: 'Site', url: 'https://coco.town/' }],
  });
  assert.deepEqual(liveForA, liveForB);

  // Reconnecting with resumeToken preserves the updated profile.
  const token = a.welcome.resumeToken;
  const closed = once(a.ws, 'close');
  a.ws.terminate();
  await closed;
  await b.nextPacket('leave');

  const resumed = await joinRoomClient(t, origin, 'Maya', { resumeToken: token });
  assert.equal(resumed.welcome.resumed, true);
  assert.deepEqual(resumed.welcome.self.profile, liveForB.profile);
  const rejoinForB = await b.nextPacket('join');
  assert.deepEqual(rejoinForB.player.profile, liveForB.profile);

  // Rapid profile updates are capped by the profile rate-limit burst (<= 4).
  const spammer = await joinRoomClient(t, origin, 'Elena');
  for (let i = 0; i < 8; i += 1) {
    spammer.send({
      type: 'profile',
      profile: { role: `Role #${i}`, bio: '', links: [] },
    });
  }
  await delay(80);
  const spamReceived = b.inbox.filter(
    (m) => m.type === 'profile' && m.id === spammer.welcome.self.id,
  );
  assert.ok(spamReceived.length >= 1, 'initial profile updates should broadcast');
  assert.ok(
    spamReceived.length <= 4,
    `expected profile rate limit to cap burst <= 4, got ${spamReceived.length}`,
  );
});

test('statusExpiresAt validates/clamps, auto-reverts on server timer to unblock rings, and clears expired resume sessions', async (t) => {
  const { origin } = await startRoomServer(t);
  const a = await joinRoomClient(t, origin, 'Marisol');
  const b = await joinRoomClient(t, origin, 'Mateo');
  await a.nextPacket('join');

  assert.equal(a.welcome.self.statusExpiresAt, null);

  // Non-numeric statusExpiresAt is ignored.
  a.send({ type: 'status', status: 'busy', statusExpiresAt: 'soon' });

  // Far-future timestamp (>24h) is clamped to <= 24h from server Date.now().
  const farFuture = Date.now() + 72 * 60 * 60 * 1000;
  a.send({
    type: 'status',
    status: 'busy',
    statusEmoji: '📅',
    statusText: 'In a meeting',
    statusExpiresAt: farFuture,
  });
  const clampedForB = await b.nextPacket('status');
  await a.nextPacket('status');
  assert.equal(clampedForB.status, 'busy');
  assert.ok(
    typeof clampedForB.statusExpiresAt === 'number' &&
      clampedForB.statusExpiresAt <= Date.now() + 24 * 60 * 60 * 1000 + 1000,
    'expected statusExpiresAt to be clamped to 24h',
  );

  // While busy, ringing Marisol is rejected as target_unavailable.
  b.send({ type: 'ring', targetId: a.welcome.self.id });
  const rejected = await b.nextPacket('ring_rejected');
  assert.equal(rejected.reason, 'target_unavailable');

  // Short expiry auto-reverts on the server without any client message and unblocks rings.
  const shortExpiry = Date.now() + 120;
  a.send({
    type: 'status',
    status: 'busy',
    statusEmoji: '🎯',
    statusText: 'Quick focus',
    statusExpiresAt: shortExpiry,
  });
  const setForB = await b.nextPacket('status');
  await a.nextPacket('status');
  assert.equal(setForB.status, 'busy');
  assert.equal(setForB.statusExpiresAt, shortExpiry);

  const autoClearedForB = await b.nextPacket('status');
  const autoClearedForA = await a.nextPacket('status');
  assert.deepEqual(autoClearedForB, {
    type: 'status',
    id: a.welcome.self.id,
    status: 'active',
    afk: false,
    statusText: '',
    statusEmoji: '',
    statusExpiresAt: null,
  });
  assert.deepEqual(autoClearedForA, autoClearedForB);

  // Now that the server auto-reverted Marisol to active, Mateo can ring her.
  b.send({ type: 'ring', targetId: a.welcome.self.id });
  const ringForA = await a.nextPacket('ring');
  assert.equal(ringForA.fromId, b.welcome.self.id);

  // Disconnecting before expiry and resuming AFTER expiry resets status, custom text, emoji, and statusExpiresAt.
  const resumeExpiry = Date.now() + 140;
  a.send({
    type: 'status',
    status: 'away',
    statusEmoji: '☕',
    statusText: 'Coffee break',
    statusExpiresAt: resumeExpiry,
  });
  await b.nextPacket('status');
  await a.nextPacket('status');

  const token = a.welcome.resumeToken;
  const closed = once(a.ws, 'close');
  a.ws.terminate();
  await closed;
  await b.nextPacket('leave');

  await delay(180);

  const resumed = await joinRoomClient(t, origin, 'Marisol', { resumeToken: token });
  assert.equal(resumed.welcome.resumed, true);
  assert.equal(resumed.welcome.self.status, 'active');
  assert.equal(resumed.welcome.self.statusText, '');
  assert.equal(resumed.welcome.self.statusEmoji, '');
  assert.equal(resumed.welcome.self.statusExpiresAt, null);
});

test('reconnecting with a valid resumeToken preserves manual status and resets afk to false', async (t) => {
  const { origin } = await startRoomServer(t);
  const a = await joinRoomClient(t, origin, 'Marisol');
  const b = await joinRoomClient(t, origin, 'Mateo');
  await a.nextPacket('join');

  // Set manual busy status and automatic AFK before an unexpected disconnect.
  a.send({ type: 'status', status: 'busy', afk: true });
  const updated = await b.nextPacket('status');
  assert.equal(updated.status, 'busy');
  assert.equal(updated.afk, true);

  const token = a.welcome.resumeToken;
  const closed = once(a.ws, 'close');
  a.ws.terminate();
  await closed;
  await b.nextPacket('leave');

  const resumed = await joinRoomClient(t, origin, 'Marisol', { resumeToken: token });
  assert.equal(resumed.welcome.resumed, true);
  assert.equal(resumed.welcome.self.status, 'busy');
  assert.equal(resumed.welcome.self.afk, false);

  const rejoinForB = await b.nextPacket('join');
  assert.equal(rejoinForB.player.id, resumed.welcome.self.id);
  assert.equal(rejoinForB.player.status, 'busy');
  assert.equal(rejoinForB.player.afk, false);
});

test('Quiet Mode broadcasts status and rejects incoming DMs, player teleports, and proximity voice', async (t) => {
  const { origin } = await startRoomServer(t, { teleportIntervalMs: 0 });
  const a = await joinRoomClient(t, origin, 'Marisol');
  const b = await joinRoomClient(t, origin, 'Mateo');
  await a.nextPacket('join');

  assert.equal(a.welcome.self.quietMode, false);
  assert.equal(b.welcome.players[0].quietMode, false);

  // Enable Quiet Mode for Marisol.
  a.send({ type: 'quiet_mode', enabled: true });
  const quietForA = await a.nextPacket('quiet_mode');
  const quietForB = await b.nextPacket('quiet_mode');
  assert.deepEqual(quietForA, { type: 'quiet_mode', id: a.welcome.self.id, enabled: true });
  assert.deepEqual(quietForB, { type: 'quiet_mode', id: a.welcome.self.id, enabled: true });

  // Newly joining visitors also see Marisol's Quiet Mode status on welcome.
  const c = await joinRoomClient(t, origin, 'Elena');
  const marisolInWelcome = c.welcome.players.find((p) => p.id === a.welcome.self.id);
  assert.equal(marisolInWelcome?.quietMode, true);
  await a.nextPacket('join');
  await b.nextPacket('join');

  // Mateo tries to DM Marisol -> rejected with neutral recipient_unavailable.
  b.send({ type: 'chat', to: a.welcome.self.id, text: 'Are you there?' });
  const dmErr = await b.nextPacket('chat_error');
  assert.equal(dmErr.code, 'recipient_unavailable');
  assert.ok(!/block|quiet/i.test(dmErr.message), 'rejection copy must remain neutral');

  // Mateo tries to teleport to Marisol -> rejected with neutral target_unavailable.
  b.send({ type: 'teleport', targetType: 'player', playerId: a.welcome.self.id });
  const tpErr = await b.nextPacket('teleport_rejected');
  assert.equal(tpErr.reason, 'target_unavailable');

  // Mateo speaks nearby: Elena hears voice frames, Marisol (Quiet Mode) does not.
  b.send({ type: 'mic', enabled: true });
  await a.nextPacket('voice');
  await b.nextPacket('voice');
  await c.nextPacket('voice');
  const pcm = Buffer.alloc(VOICE_SAMPLES, 0x44);
  b.ws.send(pcm);
  await delay(60);
  assert.equal(a.binaryFrames.length, 0, 'Quiet Mode listener must not receive voice frames');
  assert.ok(c.binaryFrames.length >= 1, 'non-quiet listener nearby should receive voice frames');

  // Disabling Quiet Mode restores DMs, teleports, and voice.
  a.send({ type: 'quiet_mode', enabled: false });
  await a.nextPacket('quiet_mode');
  await b.nextPacket('quiet_mode');
  await c.nextPacket('quiet_mode');

  b.send({ type: 'chat', to: a.welcome.self.id, text: 'Welcome back!' });
  const dm = await a.nextPacket('chat');
  assert.equal(dm.dm, true);
  assert.equal(dm.text, 'Welcome back!');

  b.send({ type: 'teleport', targetType: 'player', playerId: a.welcome.self.id });
  const tp = await b.nextPacket('teleport');
  assert.equal(tp.targetType, 'player');
  assert.equal(tp.playerId, a.welcome.self.id);

  b.ws.send(pcm);
  await delay(60);
  assert.ok(a.binaryFrames.length >= 1, 'disabling Quiet Mode should restore voice frames');
});

test('blocking a peer stays private and rejects their DMs, teleports, and voice with identical neutral notices', async (t) => {
  const { origin } = await startRoomServer(t, { teleportIntervalMs: 0 });
  const a = await joinRoomClient(t, origin, 'Marisol');
  const b = await joinRoomClient(t, origin, 'Elena');
  const c = await joinRoomClient(t, origin, 'Mateo');
  await a.nextPacket('join');
  await a.nextPacket('join');
  await b.nextPacket('join');

  // Marisol blocks Elena.
  a.send({ type: 'block_peer', targetId: b.welcome.self.id, blocked: true });
  const ack = await a.nextPacket('block_peer');
  assert.deepEqual(ack, { type: 'block_peer', targetId: b.welcome.self.id, blocked: true });

  // Neither Elena nor Mateo receives any block_peer broadcast or blockedIds field.
  await delay(40);
  assert.equal(
    b.inbox.some((m) => m.type === 'block_peer'),
    false,
    'blocked peer must never receive block_peer broadcast',
  );
  assert.equal(
    c.inbox.some((m) => m.type === 'block_peer'),
    false,
    'other peers must never receive block_peer broadcast',
  );
  assert.equal('blockedIds' in a.welcome.self, false, 'player object must not expose blockedIds');

  // Elena tries to DM Marisol -> neutral recipient_unavailable.
  b.send({ type: 'chat', to: a.welcome.self.id, text: 'Hey!' });
  const dmErr = await b.nextPacket('chat_error');
  assert.equal(dmErr.code, 'recipient_unavailable');
  assert.ok(!/block|quiet/i.test(dmErr.message), 'DM rejection copy must remain neutral');

  // Elena tries to teleport to Marisol -> neutral target_unavailable.
  b.send({ type: 'teleport', targetType: 'player', playerId: a.welcome.self.id });
  const tpErr = await b.nextPacket('teleport_rejected');
  assert.equal(tpErr.reason, 'target_unavailable');

  // Mateo (not blocked) can still DM and teleport to Marisol.
  c.send({ type: 'chat', to: a.welcome.self.id, text: 'Hi Marisol' });
  const dmFromMateo = await a.nextPacket('chat');
  assert.equal(dmFromMateo.dm, true);
  assert.equal(dmFromMateo.text, 'Hi Marisol');

  // Elena speaks nearby: Mateo hears Elena, Marisol does not.
  b.send({ type: 'mic', enabled: true });
  await a.nextPacket('voice');
  await b.nextPacket('voice');
  await c.nextPacket('voice');
  const pcm = Buffer.alloc(VOICE_SAMPLES, 0x55);
  b.ws.send(pcm);
  await delay(60);
  assert.equal(
    a.binaryFrames.length,
    0,
    'blocking visitor must not receive voice from blocked peer',
  );
  assert.ok(c.binaryFrames.length >= 1, 'unblocked peer should still hear Elena');

  // Unblocking Elena restores DMs, teleports, and voice.
  a.send({ type: 'block_peer', targetId: b.welcome.self.id, blocked: false });
  const unblockedAck = await a.nextPacket('block_peer');
  assert.deepEqual(unblockedAck, {
    type: 'block_peer',
    targetId: b.welcome.self.id,
    blocked: false,
  });

  b.send({ type: 'chat', to: a.welcome.self.id, text: 'Can you see this now?' });
  const dmAfterUnblock = await a.nextPacket('chat');
  assert.equal(dmAfterUnblock.dm, true);
  assert.equal(dmAfterUnblock.text, 'Can you see this now?');

  b.send({ type: 'teleport', targetType: 'player', playerId: a.welcome.self.id });
  const tpAfterUnblock = await b.nextPacket('teleport');
  assert.equal(tpAfterUnblock.playerId, a.welcome.self.id);

  b.ws.send(pcm);
  await delay(60);
  assert.ok(a.binaryFrames.length >= 1, 'unblocking peer should restore voice relay');
});

test('reconnecting with resumeToken preserves quietMode and blockedIds across disconnects', async (t) => {
  const { origin } = await startRoomServer(t, { teleportIntervalMs: 0 });
  const a = await joinRoomClient(t, origin, 'Marisol');
  const b = await joinRoomClient(t, origin, 'Elena');
  await a.nextPacket('join');

  const resumeToken = a.welcome.resumeToken;
  const originalId = a.welcome.self.id;

  // Enable Quiet Mode and block Elena.
  a.send({ type: 'quiet_mode', enabled: true });
  await a.nextPacket('quiet_mode');
  await b.nextPacket('quiet_mode');

  a.send({ type: 'block_peer', targetId: b.welcome.self.id, blocked: true });
  await a.nextPacket('block_peer');

  // Simulate abrupt disconnect (not explicit leave).
  const closed = once(a.ws, 'close');
  a.ws.terminate();
  await closed;
  await b.nextPacket('leave');

  // Reconnect with the saved resumeToken.
  const resumed = await joinRoomClient(t, origin, 'Marisol', { resumeToken: resumeToken });
  assert.equal(resumed.welcome.resumed, true);
  assert.equal(resumed.welcome.self.id, originalId);
  assert.equal(resumed.welcome.self.quietMode, true);
  assert.deepEqual(resumed.welcome.blockedIds, [b.welcome.self.id]);

  // Elena sees Marisol rejoin with quietMode: true and no blockedIds leaked.
  const rejoinPacket = await b.nextPacket('join');
  assert.equal(rejoinPacket.player.id, originalId);
  assert.equal(rejoinPacket.player.quietMode, true);
  assert.equal('blockedIds' in rejoinPacket.player, false);

  // Even after turning off Quiet Mode, Elena remains blocked after reconnect.
  resumed.send({ type: 'quiet_mode', enabled: false });
  await resumed.nextPacket('quiet_mode');
  await b.nextPacket('quiet_mode');

  b.send({ type: 'chat', to: originalId, text: 'Still blocked?' });
  const dmErr = await b.nextPacket('chat_error');
  assert.equal(dmErr.code, 'recipient_unavailable');

  b.send({ type: 'teleport', targetType: 'player', playerId: originalId });
  const tpErr = await b.nextPacket('teleport_rejected');
  assert.equal(tpErr.reason, 'target_unavailable');
});

test('Quiet Mode hosts are skipped by invite.hostId and fall back to spot or default spawn until disabled', async (t) => {
  let fakeNow = 150_000;
  t.mock.method(performance, 'now', () => fakeNow);
  const advanceClock = (ms) => {
    fakeNow += ms;
  };

  const { origin } = await startRoomServer(t, {
    maxConnectionsPerIp: 12,
    maxPlayersPerIp: 12,
    joinRateIntervalMs: 0,
    teleportIntervalMs: 0,
    moveFlushIntervalMs: 1,
  });

  const isBridgeSpawn = (pose) =>
    spawns.some(([sx, sn]) => Math.hypot(pose.x - sx, pose.north - sn) < 1e-4);

  const host = await joinRoomClient(t, origin, 'QuietHost');
  const observer = await joinRoomClient(t, origin, 'Observer');
  await host.nextPacket('join');

  // Move host away from spawn and enable Quiet Mode.
  host.send({ type: 'teleport', targetType: 'spot', spotId: 'guitar-bazaar' });
  const hostTp = await host.nextPacket('teleport');
  const hostPose = { x: hostTp.x, north: hostTp.north, floor: hostTp.floor };

  host.send({ type: 'quiet_mode', enabled: true });
  await host.nextPacket('quiet_mode');
  await observer.nextPacket('quiet_mode');

  // Direct player teleport is rejected while Quiet Mode is active.
  observer.send({ type: 'teleport', targetType: 'player', playerId: host.welcome.self.id });
  const tpErr = await observer.nextPacket('teleport_rejected');
  assert.equal(tpErr.reason, 'target_unavailable');

  // Joining with invite.hostId only must NOT spawn near the Quiet Mode host.
  const inviteProbe = await joinRoomClient(t, origin, 'InviteProbe', {
    invite: {
      hostId: host.welcome.self.id,
    },
  });
  const probePose = inviteProbe.welcome.self;
  assert.ok(canStand(probePose.x, probePose.north, probePose.floor));
  const probeDist = Math.hypot(probePose.x - hostPose.x, probePose.north - hostPose.north);
  assert.ok(probeDist > 4.0, `expected InviteProbe > 4.0 m from Quiet Mode host, got ${probeDist}`);
  assert.ok(
    isBridgeSpawn(probePose),
    'host-only invite to Quiet Mode host should fall back to default bridge spawn',
  );

  // Joining with invite.hostId + spotId falls back neutrally to spotId.
  const summitSpot = spots.find((spot) => spot.id === 'starlight-summit');
  const spotFallback = await joinRoomClient(t, origin, 'SpotFallback', {
    invite: {
      hostId: host.welcome.self.id,
      spotId: 'starlight-summit',
    },
  });
  const sfPose = spotFallback.welcome.self;
  assert.ok(canStand(sfPose.x, sfPose.north, sfPose.floor));
  assert.ok(
    Math.hypot(sfPose.x - summitSpot.x, sfPose.north - summitSpot.north) <= 3.6,
    'invite with Quiet Mode hostId + spotId should fall back to spotId',
  );
  assert.ok(
    Math.hypot(sfPose.x - hostPose.x, sfPose.north - hostPose.north) > 4.0,
    'spot fallback should stay away from Quiet Mode host',
  );

  // Disabling Quiet Mode restores normal invite.hostId spawning beside the host.
  host.send({ type: 'quiet_mode', enabled: false });
  await host.nextPacket('quiet_mode');
  await observer.nextPacket('quiet_mode');

  const normalGuest = await joinRoomClient(t, origin, 'NormalGuest', {
    invite: {
      hostId: host.welcome.self.id,
    },
  });
  const ngPose = normalGuest.welcome.self;
  assert.ok(canStand(ngPose.x, ngPose.north, ngPose.floor));
  const normalDist = Math.hypot(ngPose.x - hostPose.x, ngPose.north - hostPose.north);
  assert.ok(
    normalDist > 0.85 && normalDist <= 3.6,
    `expected guest beside host after disabling Quiet Mode, got ${normalDist} m`,
  );

  // Host riding transit while in Quiet Mode must not spawn invited guests at the transit platform.
  const rider = await joinRoomClient(t, origin, 'QuietTransitHost');
  await walkWaypoints(rider, observer, CROWN_HUB_WAYPOINTS, advanceClock);
  const cable = getTransitVehicle('teleferico-norte-0');
  advanceClock(500);
  rider.send({ type: 'transit', mode: 'board', vehicle: cable.id });
  const [rx, rn, rf] = cable.sampler.getPointAt(0.05);
  rider.send({
    type: 'transit',
    mode: 'ride',
    x: rx,
    north: rn,
    floor: rf + CABLE_CABIN_OFFSET_Y,
    angle: 0.2,
  });
  await takeMove(observer, rider.welcome.self.id);

  rider.send({ type: 'quiet_mode', enabled: true });
  await rider.nextPacket('quiet_mode');
  await observer.nextPacket('quiet_mode');

  const quietTransitGuest = await joinRoomClient(t, origin, 'QuietTransitGuest', {
    invite: {
      hostId: rider.welcome.self.id,
    },
  });
  const qtgPose = quietTransitGuest.welcome.self;
  assert.ok(canStand(qtgPose.x, qtgPose.north, qtgPose.floor));
  assert.ok(
    isBridgeSpawn(qtgPose),
    'invite to Quiet Mode host riding transit should fall back to default bridge spawn',
  );
  const quietMinPlatDist = Math.min(
    ...cable.platforms.map((p) => Math.hypot(qtgPose.x - p.x, qtgPose.north - p.north)),
  );
  assert.ok(
    quietMinPlatDist > 4.0,
    `expected guest far from transit platform while host is in Quiet Mode, got ${quietMinPlatDist} m`,
  );

  // Disabling Quiet Mode while riding transit restores spawning at the nearest transit platform.
  rider.send({ type: 'quiet_mode', enabled: false });
  await rider.nextPacket('quiet_mode');
  await observer.nextPacket('quiet_mode');

  const activeTransitGuest = await joinRoomClient(t, origin, 'ActiveTransitGuest', {
    invite: {
      hostId: rider.welcome.self.id,
    },
  });
  const atgPose = activeTransitGuest.welcome.self;
  assert.ok(canStand(atgPose.x, atgPose.north, atgPose.floor));
  const activeMinPlatDist = Math.min(
    ...cable.platforms.map((p) => Math.hypot(atgPose.x - p.x, atgPose.north - p.north)),
  );
  assert.ok(
    activeMinPlatDist <= 3.6,
    `expected guest at nearest transit platform after disabling Quiet Mode, got ${activeMinPlatDist} m`,
  );
});

test('Busy hosts are skipped by invite.hostId and fall back to spot, coordinates, or default spawn until active', async (t) => {
  let fakeNow = 160_000;
  t.mock.method(performance, 'now', () => fakeNow);
  const advanceClock = (ms) => {
    fakeNow += ms;
  };

  const { origin } = await startRoomServer(t, {
    maxConnectionsPerIp: 14,
    maxPlayersPerIp: 14,
    joinRateIntervalMs: 0,
    teleportIntervalMs: 0,
    moveFlushIntervalMs: 1,
  });

  const isBridgeSpawn = (pose) =>
    spawns.some(([sx, sn]) => Math.hypot(pose.x - sx, pose.north - sn) < 1e-4);

  const host = await joinRoomClient(t, origin, 'BusyHost');
  const observer = await joinRoomClient(t, origin, 'Observer');
  await host.nextPacket('join');

  // Move host away from spawn and set status to busy (quietMode stays false).
  host.send({ type: 'teleport', targetType: 'spot', spotId: 'guitar-bazaar' });
  const hostTp = await host.nextPacket('teleport');
  const hostPose = { x: hostTp.x, north: hostTp.north, floor: hostTp.floor };

  host.send({ type: 'status', status: 'busy', statusEmoji: '📅', statusText: 'In a meeting' });
  await host.nextPacket('status');
  await observer.nextPacket('status');

  // Direct player teleport is rejected while host status is busy.
  observer.send({ type: 'teleport', targetType: 'player', playerId: host.welcome.self.id });
  const tpErr = await observer.nextPacket('teleport_rejected');
  assert.equal(tpErr.reason, 'target_unavailable');

  // Joining with invite.hostId only must NOT spawn near the Busy host.
  const inviteProbe = await joinRoomClient(t, origin, 'InviteProbe', {
    invite: {
      hostId: host.welcome.self.id,
    },
  });
  const probePose = inviteProbe.welcome.self;
  assert.ok(canStand(probePose.x, probePose.north, probePose.floor));
  const probeDist = Math.hypot(probePose.x - hostPose.x, probePose.north - hostPose.north);
  assert.ok(probeDist > 4.0, `expected InviteProbe > 4.0 m from Busy host, got ${probeDist}`);
  assert.ok(
    isBridgeSpawn(probePose),
    'host-only invite to Busy host should fall back to default bridge spawn',
  );

  // Joining with invite.hostId + spotId falls back neutrally to spotId.
  const summitSpot = spots.find((spot) => spot.id === 'starlight-summit');
  const spotFallback = await joinRoomClient(t, origin, 'SpotFallback', {
    invite: {
      hostId: host.welcome.self.id,
      spotId: 'starlight-summit',
    },
  });
  const sfPose = spotFallback.welcome.self;
  assert.ok(canStand(sfPose.x, sfPose.north, sfPose.floor));
  assert.ok(
    Math.hypot(sfPose.x - summitSpot.x, sfPose.north - summitSpot.north) <= 3.6,
    'invite with Busy hostId + spotId should fall back to spotId',
  );
  assert.ok(
    Math.hypot(sfPose.x - hostPose.x, sfPose.north - hostPose.north) > 4.0,
    'spot fallback should stay away from Busy host',
  );

  // Joining with invite.hostId + coordinates falls back neutrally to coordinates.
  const coordFallback = await joinRoomClient(t, origin, 'CoordFallback', {
    invite: {
      hostId: host.welcome.self.id,
      x: summitSpot.x,
      north: summitSpot.north,
      floor: summitSpot.floor,
    },
  });
  const cfPose = coordFallback.welcome.self;
  assert.ok(canStand(cfPose.x, cfPose.north, cfPose.floor));
  assert.ok(
    Math.hypot(cfPose.x - summitSpot.x, cfPose.north - summitSpot.north) <= 3.6,
    'invite with Busy hostId + coordinates should fall back to coordinates',
  );
  assert.ok(
    Math.hypot(cfPose.x - hostPose.x, cfPose.north - hostPose.north) > 4.0,
    'coordinate fallback should stay away from Busy host',
  );

  // Away hosts remain available for invite.hostId spawning.
  host.send({ type: 'status', status: 'away' });
  await host.nextPacket('status');
  await observer.nextPacket('status');

  const awayGuest = await joinRoomClient(t, origin, 'AwayGuest', {
    invite: {
      hostId: host.welcome.self.id,
    },
  });
  const agPose = awayGuest.welcome.self;
  assert.ok(canStand(agPose.x, agPose.north, agPose.floor));
  const awayDist = Math.hypot(agPose.x - hostPose.x, agPose.north - hostPose.north);
  assert.ok(
    awayDist > 0.85 && awayDist <= 3.6,
    `expected guest beside Away host, got ${awayDist} m`,
  );

  // Returning from Busy to active restores normal invite.hostId spawning beside the host.
  host.send({ type: 'status', status: 'busy' });
  await host.nextPacket('status');
  await observer.nextPacket('status');
  host.send({ type: 'status', status: 'active' });
  await host.nextPacket('status');
  await observer.nextPacket('status');

  const normalGuest = await joinRoomClient(t, origin, 'NormalGuest', {
    invite: {
      hostId: host.welcome.self.id,
    },
  });
  const ngPose = normalGuest.welcome.self;
  assert.ok(canStand(ngPose.x, ngPose.north, ngPose.floor));
  const normalDist = Math.hypot(ngPose.x - hostPose.x, ngPose.north - hostPose.north);
  assert.ok(
    normalDist > 0.85 && normalDist <= 3.6,
    `expected guest beside host after returning to active, got ${normalDist} m`,
  );

  // Host riding transit while Busy must not spawn invited guests at the transit platform.
  const rider = await joinRoomClient(t, origin, 'BusyTransitHost');
  await walkWaypoints(rider, observer, CROWN_HUB_WAYPOINTS, advanceClock);
  const cable = getTransitVehicle('teleferico-norte-0');
  advanceClock(500);
  rider.send({ type: 'transit', mode: 'board', vehicle: cable.id });
  const [rx, rn, rf] = cable.sampler.getPointAt(0.05);
  rider.send({
    type: 'transit',
    mode: 'ride',
    x: rx,
    north: rn,
    floor: rf + CABLE_CABIN_OFFSET_Y,
    angle: 0.2,
  });
  await takeMove(observer, rider.welcome.self.id);

  rider.send({ type: 'status', status: 'busy', statusEmoji: '📅', statusText: 'In a meeting' });
  await rider.nextPacket('status');
  await observer.nextPacket('status');

  const busyTransitGuest = await joinRoomClient(t, origin, 'BusyTransitGuest', {
    invite: {
      hostId: rider.welcome.self.id,
    },
  });
  const btgPose = busyTransitGuest.welcome.self;
  assert.ok(canStand(btgPose.x, btgPose.north, btgPose.floor));
  assert.ok(
    isBridgeSpawn(btgPose),
    'invite to Busy host riding transit should fall back to default bridge spawn',
  );
  const busyMinPlatDist = Math.min(
    ...cable.platforms.map((p) => Math.hypot(btgPose.x - p.x, btgPose.north - p.north)),
  );
  assert.ok(
    busyMinPlatDist > 4.0,
    `expected guest far from transit platform while host is Busy, got ${busyMinPlatDist} m`,
  );

  // Returning to active while riding transit restores spawning at the nearest transit platform.
  rider.send({ type: 'status', status: 'active' });
  await rider.nextPacket('status');
  await observer.nextPacket('status');

  const activeTransitGuest = await joinRoomClient(t, origin, 'ActiveTransitGuest', {
    invite: {
      hostId: rider.welcome.self.id,
    },
  });
  const atgPose = activeTransitGuest.welcome.self;
  assert.ok(canStand(atgPose.x, atgPose.north, atgPose.floor));
  const activeMinPlatDist = Math.min(
    ...cable.platforms.map((p) => Math.hypot(atgPose.x - p.x, atgPose.north - p.north)),
  );
  assert.ok(
    activeMinPlatDist <= 3.6,
    `expected guest at nearest transit platform after returning to active, got ${activeMinPlatDist} m`,
  );
});

test('single IP dropping maxRooms - 1 custom rooms enforces global resume cap and evicts empty rooms for new visitors and main-2 overflow', async (t) => {
  const front = new URL('https://district.example:8443');
  const { origin } = await startRoomServer(t, { publicOrigin: front });

  const ipHeaders = (ip) => ({
    origin: front.origin,
    headers: { Host: front.host, 'X-Forwarded-For': ip },
  });

  // One IP sequentially joins and drops maxRooms - 1 (7) custom rooms without explicit leave.
  const attackerIp = '198.51.100.10';
  const dropped = [];
  for (let i = 1; i <= 7; i++) {
    const roomId = `probe-${i}`;
    const client = await joinRoomClient(t, origin, `Probe-${i}`, {
      wsOptions: ipHeaders(attackerIp),
      roomId: roomId,
    });
    assert.equal(client.welcome.roomId, roomId);
    dropped.push({
      roomId,
      token: client.welcome.resumeToken,
      id: client.welcome.self.id,
    });
    const closed = once(client.ws, 'close');
    client.ws.close(1000);
    await closed;
  }

  // Wait until the server finishes releasing the last closed socket.
  await delay(25);
  const afterDrops = await (await fetch(`${origin}/api/rooms`)).json();
  assert.equal(afterDrops.totalPlayers, 0);

  // A distinct IP can immediately create and join a custom room despite 8/8 rooms being allocated.
  const victim = await joinRoomClient(t, origin, 'VictimGuest', {
    wsOptions: ipHeaders('203.0.113.55'),
    roomId: 'victim-room',
  });
  assert.equal(victim.welcome.roomId, 'victim-room');

  // Existing single-room resume behavior still works when slots are free (latest probe-7 token).
  const latestProbe = dropped[dropped.length - 1];
  const resumedProbe = await joinRoomClient(t, origin, 'Probe-7', {
    wsOptions: ipHeaders(attackerIp),
    resumeToken: latestProbe.token,
    roomId: latestProbe.roomId,
  });
  assert.equal(resumedProbe.welcome.roomId, latestProbe.roomId);
  assert.equal(resumedProbe.welcome.resumed, true);
  assert.equal(resumedProbe.welcome.self.id, latestProbe.id);
  const probeClosed = once(resumedProbe.ws, 'close');
  resumedProbe.ws.close(1000);
  await probeClosed;

  // Fill main to capacity while empty resume-only custom rooms still occupy remaining slots.
  const mainPlayers = [];
  for (let i = 0; i < spawns.length; i++) {
    const ip = `203.0.113.${10 + Math.floor(i / 4)}`;
    const client = await joinRoomClient(t, origin, `Main-${i + 1}`, { wsOptions: ipHeaders(ip) });
    assert.equal(client.welcome.roomId, 'main');
    mainPlayers.push(client);
  }

  // Next visitor to main automatically overflows into main-2 by evicting an empty room,
  // while leaving active victim-room untouched.
  const overflowVisitor = await joinRoomClient(t, origin, 'OverflowGuest', {
    wsOptions: ipHeaders('203.0.113.99'),
  });
  assert.equal(overflowVisitor.welcome.roomId, 'main-2');

  const summary = await (await fetch(`${origin}/api/rooms`)).json();
  assert.ok(
    summary.rooms.some((r) => r.id === 'victim-room' && r.players === 1),
    'active custom room must not be evicted',
  );
  assert.ok(
    summary.rooms.some((r) => r.id === 'main-2' && r.players === 1),
    'overflow room main-2 should be allocated',
  );

  for (const p of mainPlayers) p.ws.terminate();
  victim.ws.terminate();
  overflowVisitor.ws.terminate();
});

test('global resume caps evict oldest sessions across rooms, trigger idle reclaim, and never evict active rooms', async (t) => {
  const front = new URL('https://district.example:8443');
  const { origin } = await startRoomServer(t, {
    publicOrigin: front,
    maxRooms: 4,
    maxResumeSessionsPerIp: 2,
    maxResumeSessions: 3,
    resumeTtlMs: 60_000,
    roomIdleTtlMs: 40,
    joinRateBurst: 20,
    maxConnectionsPerIp: 10,
    maxPlayersPerIp: 10,
  });

  const ipHeaders = (ip) => ({
    origin: front.origin,
    headers: { Host: front.host, 'X-Forwarded-For': ip },
  });

  // One IP drops 3 custom rooms (r1, r2, r3). With maxResumeSessionsPerIp=2 globally,
  // r1's resume session is evicted when r3 disconnects, scheduling r1 for idle reclaim.
  const tokens = [];
  for (const roomId of ['r1', 'r2', 'r3']) {
    const client = await joinRoomClient(t, origin, `User-${roomId}`, {
      wsOptions: ipHeaders('198.51.100.20'),
      roomId: roomId,
    });
    tokens.push({ roomId, token: client.welcome.resumeToken, id: client.welcome.self.id });
    const closed = once(client.ws, 'close');
    client.ws.close(1000);
    await closed;
  }

  // After roomIdleTtlMs (40ms) + buffer (well before 60s resumeTtlMs), r1 is reclaimed while r2 & r3 stay.
  await delay(100);
  const afterEvict = await (await fetch(`${origin}/api/rooms`)).json();
  assert.equal(
    afterEvict.rooms.some((r) => r.id === 'r1'),
    false,
    'evicted resume room r1 should be reclaimed after roomIdleTtlMs',
  );
  assert.equal(
    afterEvict.rooms.some((r) => r.id === 'r2'),
    true,
    'r2 should remain allocated within resumeTtlMs',
  );
  assert.equal(
    afterEvict.rooms.some((r) => r.id === 'r3'),
    true,
    'r3 should remain allocated within resumeTtlMs',
  );

  // Two distinct IPs join and drop in g1 and main; with global maxResumeSessions=3,
  // r2 (oldest remaining session) is evicted and reclaimed after roomIdleTtlMs.
  for (const [ip, roomId] of [
    ['198.51.100.21', 'g1'],
    ['198.51.100.22', 'main'],
  ]) {
    const client = await joinRoomClient(t, origin, `Global-${roomId}`, {
      wsOptions: ipHeaders(ip),
      roomId: roomId,
    });
    const closed = once(client.ws, 'close');
    client.ws.close(1000);
    await closed;
  }
  await delay(100);
  const afterGlobalCap = await (await fetch(`${origin}/api/rooms`)).json();
  assert.equal(
    afterGlobalCap.rooms.some((r) => r.id === 'r2'),
    false,
    'r2 should be reclaimed after global maxResumeSessions evicted its session',
  );

  // Occupy all 3 non-default rooms with active players (maxRooms=4: main + a1 + a2 + a3).
  const active = [];
  for (const roomId of ['a1', 'a2', 'a3']) {
    const client = await joinRoomClient(t, origin, `Active-${roomId}`, {
      wsOptions: ipHeaders('198.51.100.30'),
      roomId: roomId,
    });
    active.push(client);
  }

  // With all non-default rooms active, creating a 5th room is still rejected with 1013.
  const blockedSocket = await openRaw(origin, ipHeaders('198.51.100.31'), 'a4');
  const err = await expectRejectedJoin(blockedSocket, 'Blocked', 1013);
  assert.match(err.message, /full/i);

  // Disconnect a1 without leave, immediately evict it by creating a4, then disconnect a2 and re-create a1;
  // wait past roomIdleTtlMs to confirm no dangling timer from the disposed a1 deletes the new a1.
  const a1Closed = once(active[0].ws, 'close');
  active[0].ws.close(1000);
  await a1Closed;
  await delay(10);

  const a4 = await joinRoomClient(t, origin, 'Active-a4', {
    wsOptions: ipHeaders('198.51.100.31'),
    roomId: 'a4',
  });
  assert.equal(a4.welcome.roomId, 'a4');

  const a2Closed = once(active[1].ws, 'close');
  active[1].ws.close(1000);
  await a2Closed;
  await delay(10);

  const recreatedA1 = await joinRoomClient(t, origin, 'New-a1', {
    wsOptions: ipHeaders('198.51.100.32'),
    roomId: 'a1',
  });
  assert.equal(recreatedA1.welcome.roomId, 'a1');
  await delay(100);
  const afterRecreate = await (await fetch(`${origin}/api/rooms`)).json();
  assert.ok(
    afterRecreate.rooms.some((r) => r.id === 'a1' && r.players === 1),
    're-created room with evicted slug must not be deleted by stale timers',
  );

  active[2].ws.terminate();
  a4.ws.terminate();
  recreatedA1.ws.terminate();
});

test('sitting posture syncs via move, welcome, join, and resume, and clears on movement, transit, and teleport', async (t) => {
  const { origin } = await startRoomServer(t);
  const a = await joinRoomClient(t, origin, 'Alma');
  const b = await joinRoomClient(t, origin, 'Beto');

  assert.equal(a.welcome.self.sitting, false);
  assert.equal(b.welcome.self.sitting, false);
  assert.equal(b.welcome.players[0].sitting, false);
  assert.equal((await a.nextPacket('join')).player.sitting, false);

  const aSelf = a.welcome.self;

  // Posture change alone (same x, north, angle) must bypass samePose and broadcast sitting: true
  a.send({ type: 'move', x: aSelf.x, north: aSelf.north, angle: aSelf.angle, sitting: true });
  const satMove = await takeMove(b, aSelf.id);
  assert.equal(satMove.sitting, true);
  assert.equal(satMove.x, aSelf.x);
  assert.equal(satMove.north, aSelf.north);

  // Late joiner immediately sees already-seated visitor in welcome.players
  const c = await joinRoomClient(t, origin, 'Ceci');
  const aInC = c.welcome.players.find((p) => p.id === aSelf.id);
  assert.ok(aInC, 'expected Alma in late joiner welcome snapshot');
  assert.equal(aInC.sitting, true);
  await a.nextPacket('join');
  await b.nextPacket('join');

  // Disconnect and resume preserves sitting: true at the same standable pose
  const aToken = a.welcome.resumeToken;
  const aClosed = once(a.ws, 'close');
  a.ws.close(1000);
  await aClosed;
  await b.nextPacket('leave');
  await c.nextPacket('leave');

  const aResumed = await joinRoomClient(t, origin, 'Alma', { resumeToken: aToken });
  assert.equal(aResumed.welcome.resumed, true);
  assert.equal(aResumed.welcome.self.sitting, true);
  const joinAfterResume = await b.nextPacket('join');
  assert.equal(joinAfterResume.player.sitting, true);
  await c.nextPacket('join');

  // Omitting sitting in a move packet defaults to false (backward compatibility)
  aResumed.send({ type: 'move', x: aSelf.x, north: aSelf.north, angle: aSelf.angle });
  const stoodViaOmit = await takeMove(b, aSelf.id);
  assert.equal(stoodViaOmit.sitting, false);
  await takeMove(c, aSelf.id);

  // Sit again, then move horizontally beyond tolerance while still sending sitting: true -> server clears sitting
  await delay(60);
  aResumed.send({
    type: 'move',
    x: aSelf.x,
    north: aSelf.north,
    angle: aSelf.angle,
    sitting: true,
  });
  assert.equal((await takeMove(b, aSelf.id)).sitting, true);
  await takeMove(c, aSelf.id);

  await delay(60);
  aResumed.send({
    type: 'move',
    x: aSelf.x + 0.25,
    north: aSelf.north,
    angle: aSelf.angle,
    sitting: true,
  });
  const walkedWhileSitting = await takeMove(b, aSelf.id);
  assert.equal(walkedWhileSitting.sitting, false);
  await takeMove(c, aSelf.id);

  // Sit again, then teleport -> server clears sitting and broadcasts sitting: false
  await delay(60);
  aResumed.send({
    type: 'move',
    x: walkedWhileSitting.x,
    north: walkedWhileSitting.north,
    angle: aSelf.angle,
    sitting: true,
  });
  assert.equal((await takeMove(b, aSelf.id)).sitting, true);
  await takeMove(c, aSelf.id);

  const targetSpot = spots.find((s) => s.id);
  assert.ok(targetSpot, 'expected at least one spot');
  aResumed.send({ type: 'teleport', targetType: 'spot', spotId: targetSpot.id });
  const tpAck = await aResumed.nextPacket('teleport');
  assert.equal(tpAck.spotId, targetSpot.id);
  const tpMoveForB = await b.nextPacket('move');
  assert.equal(tpMoveForB.id, aSelf.id);
  assert.equal(tpMoveForB.sitting, false);
  await c.nextPacket('move');

  // Board transit while sitting -> server clears sitting and broadcasts sitting: false
  const trolley = getTransitVehicle('trolley-red');
  assert.ok(trolley && trolley.platforms.length > 0);
  const stationPlat = trolley.platforms[0];
  const rider = await joinRoomClient(t, origin, 'Rider', {
    invite: {
      x: stationPlat.x,
      north: stationPlat.north,
      floor: stationPlat.floor,
    },
  });
  await aResumed.nextPacket('join');
  await b.nextPacket('join');
  await c.nextPacket('join');

  const rSelf = rider.welcome.self;
  rider.send({ type: 'move', x: rSelf.x, north: rSelf.north, angle: rSelf.angle, sitting: true });
  assert.equal((await takeMove(b, rSelf.id)).sitting, true);
  await takeMove(aResumed, rSelf.id);
  await takeMove(c, rSelf.id);

  await delay(60);
  rider.send({ type: 'transit', mode: 'board', vehicle: trolley.id });
  const boardStand = await takeMove(b, rSelf.id);
  assert.equal(boardStand.sitting, false);

  aResumed.ws.terminate();
  b.ws.terminate();
  c.ws.terminate();
  rider.ws.terminate();
});

test('nearby chat routes only to sender and eligible peers within 12 m, skips quiet/blocked peers, and stays out of history', async (t) => {
  let fakeNow = 400_000;
  t.mock.method(performance, 'now', () => fakeNow);

  const { origin } = await startRoomServer(t, { maxPlayersPerIp: 10, maxConnectionsPerIp: 12 });
  const alma = await joinRoomClient(t, origin, 'Alma');
  const nearPeer = await joinRoomClient(t, origin, 'Beto');
  const farPeer = await joinRoomClient(t, origin, 'Carla');
  const quietPeer = await joinRoomClient(t, origin, 'Dante');
  const blockerPeer = await joinRoomClient(t, origin, 'Elena');

  // Move farPeer to a distant landmark (>12 m away from spawn)
  farPeer.send({ type: 'teleport', targetType: 'spot', spotId: 'cafe-cantina-musica' });
  const farArrival = await farPeer.nextPacket('teleport');
  assert.ok(
    Math.hypot(farArrival.x - alma.welcome.self.x, farArrival.north - alma.welcome.self.north) >
      SILENT_METRES,
  );

  // Enable quiet mode on quietPeer and block Alma on blockerPeer
  quietPeer.send({ type: 'quiet_mode', enabled: true });
  await quietPeer.nextPacket('quiet_mode');
  blockerPeer.send({ type: 'block_peer', targetId: alma.welcome.self.id, blocked: true });
  await blockerPeer.nextPacket('block_peer');

  // Send a Nearby message from Alma
  fakeNow += 500;
  alma.send({ type: 'chat', text: 'Local notes https://coco.plaza', scope: 'nearby' });

  const senderMsg = await alma.nextPacket('chat');
  const nearMsg = await nearPeer.nextPacket('chat');
  for (const msg of [senderMsg, nearMsg]) {
    assert.equal(msg.id, alma.welcome.self.id);
    assert.equal(msg.name, 'Alma');
    assert.equal(msg.text, 'Local notes https://coco.plaza');
    assert.equal(msg.scope, 'nearby');
    assert.equal('dm' in msg, false);
  }

  // Shared 420ms rate limit applies immediately after a Nearby message
  alma.send({ type: 'chat', text: 'Too fast after nearby', scope: 'room' });
  const rateLimited = await alma.nextPacket('chat_rate_limited');
  assert.ok(rateLimited.retryAfterMs > 0);

  // DM still takes priority even if scope: 'nearby' is also passed
  fakeNow += 500;
  alma.send({
    type: 'chat',
    text: 'Direct takes priority',
    to: nearPeer.welcome.self.id,
    scope: 'nearby',
  });
  const dmSender = await alma.nextPacket('chat');
  const dmRecipient = await nearPeer.nextPacket('chat');
  assert.equal(dmSender.dm, true);
  assert.equal(dmRecipient.dm, true);
  assert.equal('scope' in dmRecipient, false);

  // Send an omitted-scope room message as a barrier and verify far/quiet/blocker never received the Nearby message
  fakeNow += 500;
  nearPeer.send({ type: 'chat', text: 'Room-wide barrier' });
  for (const peer of [farPeer, quietPeer, blockerPeer]) {
    const barrier = await peer.nextPacket('chat');
    assert.equal(barrier.text, 'Room-wide barrier');
    assert.equal(
      peer.inbox.filter((p) => p.type === 'chat' && p.text === 'Local notes https://coco.plaza')
        .length,
      0,
      'ineligible peer must not receive nearby chat',
    );
  }

  // Late joiner must see only the room message in chatHistory, never Nearby messages
  const lateJoiner = await joinRoomClient(t, origin, 'Mateo');
  assert.equal(lateJoiner.welcome.history.length, 1);
  assert.equal(lateJoiner.welcome.history[0].text, 'Room-wide barrier');
  assert.equal('scope' in lateJoiner.welcome.history[0], false);
});

test('room and DM typing events respect targeting, quietMode, blocks, clear-on-send/disconnect, and rate limits', async (t) => {
  const { origin } = await startRoomServer(t);
  const a = await joinRoomClient(t, origin, 'Elena');
  const b = await joinRoomClient(t, origin, 'Mateo');
  const c = await joinRoomClient(t, origin, 'Sofia');
  await a.nextPacket('join');
  await a.nextPacket('join');
  await b.nextPacket('join');

  // 1. Room typing broadcasts to peers except sender and clears when chat is sent
  a.send({ type: 'typing', typing: true });
  const bRoomTyping = await b.nextPacket('typing');
  const cRoomTyping = await c.nextPacket('typing');
  assert.deepEqual(bRoomTyping, {
    type: 'typing',
    id: a.welcome.self.id,
    name: 'Elena',
    typing: true,
  });
  assert.deepEqual(cRoomTyping, {
    type: 'typing',
    id: a.welcome.self.id,
    name: 'Elena',
    typing: true,
  });
  await delay(40);
  assert.equal(
    a.inbox.some((p) => p.type === 'typing'),
    false,
    'sender should not receive their own typing event',
  );

  a.send({ type: 'chat', text: 'Hola plaza!' });
  const bClear = await b.nextPacket('typing');
  assert.equal(bClear.id, a.welcome.self.id);
  assert.equal(bClear.typing, false);
  await b.nextPacket('chat');
  await c.nextPacket('typing');
  await c.nextPacket('chat');
  await a.nextPacket('chat');

  // 2. DM typing goes only to target peer and clears on DM send
  a.send({ type: 'typing', typing: true, to: b.welcome.self.id });
  const bDmTyping = await b.nextPacket('typing');
  assert.deepEqual(bDmTyping, {
    type: 'typing',
    id: a.welcome.self.id,
    name: 'Elena',
    typing: true,
    dm: true,
    to: b.welcome.self.id,
  });
  await delay(40);
  assert.equal(
    c.inbox.some((p) => p.type === 'typing'),
    false,
    'non-target peer must not receive DM typing event',
  );

  // 3. DM typing suppressed when target enables quietMode
  b.send({ type: 'quiet_mode', enabled: true });
  await a.nextPacket('quiet_mode');
  await c.nextPacket('quiet_mode');
  await b.nextPacket('quiet_mode');
  a.send({ type: 'typing', typing: true, to: b.welcome.self.id });
  await delay(40);
  assert.equal(
    b.inbox.some((p) => p.type === 'typing' && p.typing === true),
    false,
    'DM typing must be suppressed when recipient is in quietMode',
  );
  b.send({ type: 'quiet_mode', enabled: false });
  await a.nextPacket('quiet_mode');
  await c.nextPacket('quiet_mode');
  await b.nextPacket('quiet_mode');

  // 4. DM typing suppressed when target blocks sender
  b.send({ type: 'block_peer', targetId: a.welcome.self.id, blocked: true });
  await b.nextPacket('block_peer');
  a.send({ type: 'typing', typing: true, to: b.welcome.self.id });
  await delay(40);
  assert.equal(
    b.inbox.some((p) => p.type === 'typing'),
    false,
    'DM typing must be suppressed when recipient blocks sender',
  );
  b.send({ type: 'block_peer', targetId: a.welcome.self.id, blocked: false });
  await b.nextPacket('block_peer');

  // 5. Typing clears on disconnect
  c.send({ type: 'typing', typing: true });
  const aSawC = await a.nextPacket('typing');
  assert.equal(aSawC.id, c.welcome.self.id);
  assert.equal(aSawC.typing, true);
  await b.nextPacket('typing');

  c.ws.close(1000);
  const aClearC = await a.nextPacket('typing');
  assert.equal(aClearC.id, c.welcome.self.id);
  assert.equal(aClearC.typing, false);
  await a.nextPacket('leave');
  await b.nextPacket('typing');
  await b.nextPacket('leave');

  // 6. Typing token bucket rate-limits bursts beyond TYPING_BURST (4)
  a.inbox.length = 0;
  for (let i = 0; i < 8; i += 1) {
    b.send({ type: 'typing', typing: i % 2 === 0 });
  }
  await delay(80);
  const receivedBurst = a.inbox.filter((p) => p.type === 'typing');
  assert.equal(
    receivedBurst.length,
    4,
    `expected rate-limited typing burst of 4, got ${receivedBurst.length}`,
  );

  a.ws.terminate();
  b.ws.terminate();
});

test('nearby typing scopes to reachable non-quiet, non-blocked peers within 12 m and clears without room-wide leaks', async (t) => {
  let fakeNow = 450_000;
  t.mock.method(performance, 'now', () => fakeNow);

  const { origin } = await startRoomServer(t, { maxPlayersPerIp: 10, maxConnectionsPerIp: 12 });
  const alma = await joinRoomClient(t, origin, 'Alma');
  const nearPeer = await joinRoomClient(t, origin, 'Beto');
  const farPeer = await joinRoomClient(t, origin, 'Carla');
  const quietPeer = await joinRoomClient(t, origin, 'Dante');
  const blockerPeer = await joinRoomClient(t, origin, 'Elena');

  // Move farPeer beyond 12 m from spawn
  farPeer.send({ type: 'teleport', targetType: 'spot', spotId: 'cafe-cantina-musica' });
  const farArrival = await farPeer.nextPacket('teleport');
  assert.ok(
    Math.hypot(farArrival.x - alma.welcome.self.x, farArrival.north - alma.welcome.self.north) >
      SILENT_METRES,
  );

  // Enable quietMode on quietPeer and block Alma on blockerPeer
  quietPeer.send({ type: 'quiet_mode', enabled: true });
  await quietPeer.nextPacket('quiet_mode');
  blockerPeer.send({ type: 'block_peer', targetId: alma.welcome.self.id, blocked: true });
  await blockerPeer.nextPacket('block_peer');

  const clearInboxes = () => {
    for (const peer of [alma, nearPeer, farPeer, quietPeer, blockerPeer]) {
      peer.inbox.length = 0;
    }
  };

  // 1. Nearby typing goes only to nearPeer (never sender, farPeer, quietPeer, or blockerPeer)
  clearInboxes();
  alma.send({ type: 'typing', typing: true, scope: 'nearby' });
  const nearStart = await nearPeer.nextPacket('typing');
  assert.deepEqual(nearStart, {
    type: 'typing',
    id: alma.welcome.self.id,
    name: 'Alma',
    typing: true,
    scope: 'nearby',
  });
  await delay(40);
  for (const peer of [alma, farPeer, quietPeer, blockerPeer]) {
    assert.equal(
      peer.inbox.some((p) => p.type === 'typing'),
      false,
      'sender and ineligible peers must not receive nearby typing start',
    );
  }

  // 2. Submitting a Nearby chat clears typing only for nearPeer without room-wide typing: false leaks
  fakeNow += 500;
  alma.send({ type: 'chat', text: 'Quiet corner check', scope: 'nearby' });
  const nearStopOnSend = await nearPeer.nextPacket('typing');
  assert.deepEqual(nearStopOnSend, {
    type: 'typing',
    id: alma.welcome.self.id,
    name: 'Alma',
    typing: false,
    scope: 'nearby',
  });
  await nearPeer.nextPacket('chat');
  await alma.nextPacket('chat');
  await delay(40);
  for (const peer of [farPeer, quietPeer, blockerPeer]) {
    assert.equal(
      peer.inbox.some((p) => p.type === 'typing'),
      false,
      'ineligible peers must not receive typing: false when clearing nearby typing on chat submit',
    );
  }

  // 3. Switching from Room to Nearby while typing stops Room audience and starts only Nearby audience
  fakeNow += 2_000;
  clearInboxes();
  alma.send({ type: 'typing', typing: true, scope: 'room' });
  for (const peer of [nearPeer, farPeer, quietPeer, blockerPeer]) {
    const start = await peer.nextPacket('typing');
    assert.deepEqual(start, {
      type: 'typing',
      id: alma.welcome.self.id,
      name: 'Alma',
      typing: true,
    });
  }

  // Switch directly to nearby: server clears old room scope and starts nearby scope
  alma.send({ type: 'typing', typing: true, scope: 'nearby' });
  const nearRoomStop = await nearPeer.nextPacket('typing');
  assert.equal(nearRoomStop.typing, false);
  assert.equal('scope' in nearRoomStop, false);
  const nearNearbyStart = await nearPeer.nextPacket('typing');
  assert.deepEqual(nearNearbyStart, {
    type: 'typing',
    id: alma.welcome.self.id,
    name: 'Alma',
    typing: true,
    scope: 'nearby',
  });
  for (const peer of [farPeer, quietPeer, blockerPeer]) {
    const roomStop = await peer.nextPacket('typing');
    assert.equal(roomStop.typing, false);
    assert.equal('scope' in roomStop, false);
  }
  await delay(40);
  for (const peer of [farPeer, quietPeer, blockerPeer]) {
    assert.equal(
      peer.inbox.some((p) => p.type === 'typing' && p.typing === true),
      false,
      'ineligible peers must not receive nearby typing: true after Room -> Nearby switch',
    );
  }

  // 4. Disconnecting while typing in Nearby scope clears only nearPeer without room-wide typing: false leaks
  clearInboxes();
  alma.ws.close(1000);
  const nearStopOnDisconnect = await nearPeer.nextPacket('typing');
  assert.deepEqual(nearStopOnDisconnect, {
    type: 'typing',
    id: alma.welcome.self.id,
    name: 'Alma',
    typing: false,
    scope: 'nearby',
  });
  await nearPeer.nextPacket('leave');
  for (const peer of [farPeer, quietPeer, blockerPeer]) {
    await peer.nextPacket('leave');
    assert.equal(
      peer.inbox.some((p) => p.type === 'typing'),
      false,
      'ineligible peers must not receive typing: false when a nearby typist disconnects',
    );
  }

  nearPeer.ws.terminate();
  farPeer.ws.terminate();
  quietPeer.ws.terminate();
  blockerPeer.ws.terminate();
});

test('meeting_slide isolates slide indices per meeting room, supports prev/next wrapping, hydrates welcome for late joiners and reconnects, and validates proximity', async (t) => {
  let fakeNow = 50_000;
  t.mock.method(performance, 'now', () => fakeNow);
  const { origin } = await startRoomServer(t, { teleportIntervalMs: 0 });
  const a = await joinRoomClient(t, origin, 'Luna');
  const b = await joinRoomClient(t, origin, 'Mateo');
  await a.nextPacket('join');

  assert.deepEqual(a.welcome.meetingSlides, {
    'meeting-consejo': 0,
    'meeting-mirador': 0,
  });
  assert.deepEqual(b.welcome.meetingSlides, {
    'meeting-consejo': 0,
    'meeting-mirador': 0,
  });

  // Out-of-range sender at spawn is ignored (both with explicit spotId and omitted spotId).
  a.send({ type: 'meeting_slide', action: 'next', spotId: 'meeting-consejo' });
  a.send({ type: 'meeting_slide', action: 'prev', spotId: 'meeting-consejo' });
  a.send({ type: 'meeting_slide', action: 'next' });
  a.send({ type: 'block_peer', targetId: b.welcome.self.id, blocked: false });
  await a.nextPacket('block_peer');
  assert.equal(
    b.inbox.filter((m) => m.type === 'meeting_slide').length,
    0,
    'out-of-range meeting_slide requests must not broadcast',
  );

  // Teleport Luna to Casa del Consejo.
  a.send({ type: 'teleport', targetType: 'spot', spotId: 'meeting-consejo' });
  await a.nextPacket('teleport');

  // Invalid action, non-meeting spotId, or mismatched meeting spotId is rejected even when standing in a meeting room.
  const nonMeetingSpot = spots.find((s) => s.kind !== 'meeting');
  a.send({ type: 'meeting_slide', action: 'jump', spotId: 'meeting-consejo' });
  a.send({ type: 'meeting_slide', action: 'next', spotId: nonMeetingSpot.id });
  a.send({ type: 'meeting_slide', action: 'next', spotId: 'meeting-mirador' });
  a.send({ type: 'block_peer', targetId: b.welcome.self.id, blocked: false });
  await a.nextPacket('block_peer');
  assert.equal(
    b.inbox.filter((m) => m.type === 'meeting_slide').length,
    0,
    'invalid action, non-meeting spotId, or mismatched meeting spotId must be ignored',
  );

  // Prev from slide 0 at meeting-consejo wraps to slide 3 and leaves meeting-mirador at 0.
  // Teleport Mateo into meeting-consejo first so he is within screen visibility radius.
  b.send({ type: 'teleport', targetType: 'spot', spotId: 'meeting-consejo' });
  await b.nextPacket('teleport');

  a.send({ type: 'meeting_slide', action: 'prev', spotId: 'meeting-consejo' });
  const consejoPrevForA = await a.nextPacket('meeting_slide');
  const consejoPrevForB = await b.nextPacket('meeting_slide');
  const expectedConsejo3 = {
    type: 'meeting_slide',
    slideIndex: 3,
    presenterId: a.welcome.self.id,
    presenterName: 'Luna',
    spotId: 'meeting-consejo',
  };
  assert.deepEqual(consejoPrevForA, expectedConsejo3);
  assert.deepEqual(consejoPrevForB, expectedConsejo3);

  // Next from slide 3 at meeting-consejo wraps back to slide 0, then next advances to slide 1.
  a.send({ type: 'meeting_slide', action: 'next', spotId: 'meeting-consejo' });
  assert.equal((await a.nextPacket('meeting_slide')).slideIndex, 0);
  assert.equal((await b.nextPacket('meeting_slide')).slideIndex, 0);

  a.send({ type: 'meeting_slide', action: 'next', spotId: 'meeting-consejo' });
  const consejo1ForA = await a.nextPacket('meeting_slide');
  const consejo1ForB = await b.nextPacket('meeting_slide');
  assert.deepEqual(consejo1ForA, {
    type: 'meeting_slide',
    slideIndex: 1,
    presenterId: a.welcome.self.id,
    presenterName: 'Luna',
    spotId: 'meeting-consejo',
  });
  assert.deepEqual(consejo1ForB, consejo1ForA);

  // Teleport Mateo to Sala Mirador and advance without explicit spotId (resolves nearest meeting spot).
  // Sala Mirador starts independently at 0, so next advances it to 1 without altering meeting-consejo.
  // Luna is in meeting-consejo (~122m away), so she does not receive Sala Mirador's slide broadcast.
  b.send({ type: 'teleport', targetType: 'spot', spotId: 'meeting-mirador' });
  await b.nextPacket('teleport');
  b.send({ type: 'meeting_slide', action: 'next' });
  const mirador1ForB = await b.nextPacket('meeting_slide');
  const expectedMirador1 = {
    type: 'meeting_slide',
    slideIndex: 1,
    presenterId: b.welcome.self.id,
    presenterName: 'Mateo',
    spotId: 'meeting-mirador',
  };
  assert.deepEqual(mirador1ForB, expectedMirador1);

  // Advance Sala Mirador once more to slide 2 so both rooms hold distinct non-zero indices.
  b.send({ type: 'meeting_slide', action: 'next', spotId: 'meeting-mirador' });
  assert.equal((await b.nextPacket('meeting_slide')).slideIndex, 2);

  // Late joiner at default spawn receives 0 for out-of-range spots in welcome.meetingSlides,
  // and receives silent meeting_deck sync packets upon entering each spot.
  const late = await joinRoomClient(t, origin, 'Sofia');
  assert.deepEqual(late.welcome.meetingSlides, {
    'meeting-consejo': 0,
    'meeting-mirador': 0,
  });
  late.send({ type: 'teleport', targetType: 'spot', spotId: 'meeting-consejo' });
  await late.nextPacket('teleport');
  const lateConsejoSync = await late.nextPacket('meeting_deck');
  assert.equal(lateConsejoSync.action, 'sync');
  assert.equal(lateConsejoSync.spotId, 'meeting-consejo');
  assert.equal(lateConsejoSync.slideIndex, 1);

  // A separate room keeps its own independent slide map (both rooms start at 0).
  const otherRoom = await joinRoomClient(t, origin, 'Diego', { roomId: 'studio' });
  assert.deepEqual(otherRoom.welcome.meetingSlides, {
    'meeting-consejo': 0,
    'meeting-mirador': 0,
  });
  otherRoom.ws.terminate();

  // Reconnecting with a resumeToken inside meeting-mirador receives meeting-mirador's active index
  // in welcome.meetingSlides (while out-of-range meeting-consejo stays 0 until approached).
  const resumeToken = b.welcome.resumeToken;
  const bClosed = once(b.ws, 'close');
  b.ws.close(1000);
  await bClosed;
  await a.nextPacket('leave');

  fakeNow += 1000;
  a.send({ type: 'meeting_slide', action: 'next', spotId: 'meeting-consejo' });
  assert.equal((await a.nextPacket('meeting_slide')).slideIndex, 2);
  assert.equal((await late.nextPacket('meeting_slide')).slideIndex, 2);

  const reconnectedB = await joinRoomClient(t, origin, 'Mateo', { resumeToken: resumeToken });
  assert.equal(reconnectedB.welcome.resumed, true);
  assert.deepEqual(reconnectedB.welcome.meetingSlides, {
    'meeting-consejo': 0,
    'meeting-mirador': 2,
  });

  // Rewinding meeting-consejo updates nearby peers (Luna and Sofia) and leaves meeting-mirador at 2.
  fakeNow += 1000;
  a.send({ type: 'meeting_slide', action: 'prev', spotId: 'meeting-consejo' });
  assert.equal((await a.nextPacket('meeting_slide')).slideIndex, 1);
  assert.equal((await late.nextPacket('meeting_slide')).slideIndex, 1);

  const checkSync = await joinRoomClient(t, origin, 'Elena');
  assert.deepEqual(checkSync.welcome.meetingSlides, {
    'meeting-consejo': 0,
    'meeting-mirador': 0,
  });
  checkSync.send({ type: 'teleport', targetType: 'spot', spotId: 'meeting-mirador' });
  await checkSync.nextPacket('teleport');
  const checkMiradorSync = await checkSync.nextPacket('meeting_deck');
  assert.equal(checkMiradorSync.action, 'sync');
  assert.equal(checkMiradorSync.spotId, 'meeting-mirador');
  assert.equal(checkMiradorSync.slideIndex, 2);

  a.ws.terminate();
  late.ws.terminate();
  reconnectedB.ws.terminate();
  checkSync.ws.terminate();
});

test('meeting_slide enforces per-peer token-bucket rate limiting without dropping the connection', async (t) => {
  let fakeNow = 90_000;
  t.mock.method(performance, 'now', () => fakeNow);

  const { origin } = await startRoomServer(t, { teleportIntervalMs: 0 });
  const presenter = await joinRoomClient(t, origin, 'Luna');
  const listener = await joinRoomClient(t, origin, 'Mateo');
  await presenter.nextPacket('join');

  presenter.send({ type: 'teleport', targetType: 'spot', spotId: 'meeting-consejo' });
  await presenter.nextPacket('teleport');
  listener.send({ type: 'teleport', targetType: 'spot', spotId: 'meeting-consejo' });
  await listener.nextPacket('teleport');

  // Sending 6 rapid meeting_slide requests at the same timestamp broadcasts only the initial burst (3).
  for (let i = 0; i < 6; i++) {
    presenter.send({
      type: 'meeting_slide',
      action: i === 2 ? 'prev' : 'next',
      spotId: 'meeting-consejo',
    });
  }
  presenter.send({ type: 'block_peer', targetId: listener.welcome.self.id, blocked: false });
  await presenter.nextPacket('block_peer');
  assert.equal((await listener.nextPacket('meeting_slide')).slideIndex, 1);
  assert.equal((await listener.nextPacket('meeting_slide')).slideIndex, 2);
  assert.equal((await listener.nextPacket('meeting_slide')).slideIndex, 1);

  // Sync one more round-trip on presenter socket to ensure no 4th slide was broadcast.
  presenter.send({ type: 'chat', text: 'slide-rate-limit-barrier' });
  await listener.nextPacket('chat');
  assert.equal(listener.inbox.filter((m) => m.type === 'meeting_slide').length, 0);
  assert.equal(presenter.ws.readyState, WebSocket.OPEN);

  // Advancing less than one refill interval (500 ms) does not refill a token.
  fakeNow += 499;
  presenter.send({ type: 'meeting_slide', action: 'next', spotId: 'meeting-consejo' });
  presenter.send({ type: 'chat', text: 'before-refill-barrier' });
  await listener.nextPacket('chat');
  assert.equal(listener.inbox.filter((m) => m.type === 'meeting_slide').length, 0);

  // Completing the refill interval allows one more slide step (to 2), dropping a second.
  fakeNow += 1;
  presenter.send({ type: 'meeting_slide', action: 'next', spotId: 'meeting-consejo' });
  presenter.send({ type: 'meeting_slide', action: 'prev', spotId: 'meeting-consejo' });
  const refilled = await listener.nextPacket('meeting_slide');
  assert.equal(refilled.slideIndex, 2);

  presenter.send({ type: 'block_peer', targetId: listener.welcome.self.id, blocked: false });
  await presenter.nextPacket('block_peer');
  assert.equal(listener.inbox.filter((m) => m.type === 'meeting_slide').length, 0);
  assert.equal(presenter.ws.readyState, WebSocket.OPEN);

  presenter.ws.terminate();
  listener.ws.terminate();
});

test('meeting_slide presenter lock supports claim, release, non-presenter rejection, welcome hydration, and auto-release', async (t) => {
  let fakeNow = 120_000;
  t.mock.method(performance, 'now', () => fakeNow);

  const { origin } = await startRoomServer(t, { teleportIntervalMs: 0 });
  const a = await joinRoomClient(t, origin, 'Luna');
  const b = await joinRoomClient(t, origin, 'Mateo');
  await a.nextPacket('join');

  // Welcome includes per-spot meetingPresenters initialized to null.
  assert.deepEqual(a.welcome.meetingPresenters, {
    'meeting-consejo': null,
    'meeting-mirador': null,
  });
  assert.deepEqual(b.welcome.meetingPresenters, {
    'meeting-consejo': null,
    'meeting-mirador': null,
  });

  // Out-of-range claim at spawn is ignored.
  a.send({ type: 'meeting_slide', action: 'claim', spotId: 'meeting-consejo' });
  a.send({ type: 'block_peer', targetId: b.welcome.self.id, blocked: false });
  await a.nextPacket('block_peer');
  assert.equal(b.inbox.filter((m) => m.type === 'meeting_presenter').length, 0);

  // Teleport both Luna and Mateo to Casa del Consejo.
  a.send({ type: 'teleport', targetType: 'spot', spotId: 'meeting-consejo' });
  await a.nextPacket('teleport');
  b.send({ type: 'teleport', targetType: 'spot', spotId: 'meeting-consejo' });
  await b.nextPacket('teleport');

  // Luna claims presenter lock on meeting-consejo.
  a.send({ type: 'meeting_slide', action: 'claim', spotId: 'meeting-consejo' });
  const claimedForA = await a.nextPacket('meeting_presenter');
  const claimedForB = await b.nextPacket('meeting_presenter');
  const expectedClaim = {
    type: 'meeting_presenter',
    spotId: 'meeting-consejo',
    presenterId: a.welcome.self.id,
    presenterName: 'Luna',
  };
  assert.deepEqual(claimedForA, expectedClaim);
  assert.deepEqual(claimedForB, expectedClaim);

  // Non-presenter Mateo cannot advance, rewind, steal claim, or release Luna's lock.
  fakeNow += 1000;
  b.send({ type: 'meeting_slide', action: 'next', spotId: 'meeting-consejo' });
  b.send({ type: 'meeting_slide', action: 'prev', spotId: 'meeting-consejo' });
  b.send({ type: 'meeting_slide', action: 'claim', spotId: 'meeting-consejo' });
  b.send({ type: 'meeting_slide', action: 'release', spotId: 'meeting-consejo' });
  b.send({ type: 'block_peer', targetId: a.welcome.self.id, blocked: false });
  await b.nextPacket('block_peer');
  assert.equal(a.inbox.filter((m) => m.type === 'meeting_slide').length, 0);
  assert.equal(a.inbox.filter((m) => m.type === 'meeting_presenter').length, 0);

  // Active presenter Luna can still advance slides while locked.
  a.send({ type: 'meeting_slide', action: 'next', spotId: 'meeting-consejo' });
  assert.equal((await a.nextPacket('meeting_slide')).slideIndex, 1);
  assert.equal((await b.nextPacket('meeting_slide')).slideIndex, 1);

  // Late joiner in the same room receives active presenter lock; separate room stays unlocked.
  const late = await joinRoomClient(t, origin, 'Sofia');
  assert.deepEqual(late.welcome.meetingPresenters, {
    'meeting-consejo': { presenterId: a.welcome.self.id, presenterName: 'Luna' },
    'meeting-mirador': null,
  });
  const otherRoom = await joinRoomClient(t, origin, 'Diego', { roomId: 'studio' });
  assert.deepEqual(otherRoom.welcome.meetingPresenters, {
    'meeting-consejo': null,
    'meeting-mirador': null,
  });
  otherRoom.ws.terminate();

  // Luna explicitly releases the lock; Mateo can now change slides again.
  fakeNow += 1000;
  a.send({ type: 'meeting_slide', action: 'release', spotId: 'meeting-consejo' });
  const expectedUnlock = {
    type: 'meeting_presenter',
    spotId: 'meeting-consejo',
    presenterId: null,
    presenterName: null,
  };
  assert.deepEqual(await a.nextPacket('meeting_presenter'), expectedUnlock);
  assert.deepEqual(await b.nextPacket('meeting_presenter'), expectedUnlock);
  assert.deepEqual(await late.nextPacket('meeting_presenter'), expectedUnlock);

  b.send({ type: 'meeting_slide', action: 'next', spotId: 'meeting-consejo' });
  assert.equal((await a.nextPacket('meeting_slide')).slideIndex, 2);
  assert.equal((await b.nextPacket('meeting_slide')).slideIndex, 2);

  // Mateo claims the lock, then disconnects: lock auto-releases immediately without waiting for resume expiry.
  fakeNow += 1000;
  b.send({ type: 'meeting_slide', action: 'claim', spotId: 'meeting-consejo' });
  assert.equal((await a.nextPacket('meeting_presenter')).presenterId, b.welcome.self.id);
  assert.equal((await b.nextPacket('meeting_presenter')).presenterId, b.welcome.self.id);
  assert.equal((await late.nextPacket('meeting_presenter')).presenterId, b.welcome.self.id);

  const resumeToken = b.welcome.resumeToken;
  const bClosed = once(b.ws, 'close');
  b.ws.close(1000);
  await bClosed;
  assert.deepEqual(await a.nextPacket('meeting_presenter'), expectedUnlock);
  assert.deepEqual(await late.nextPacket('meeting_presenter'), expectedUnlock);

  const reconnectedB = await joinRoomClient(t, origin, 'Mateo', { resumeToken: resumeToken });
  assert.equal(reconnectedB.welcome.resumed, true);
  assert.deepEqual(reconnectedB.welcome.meetingPresenters, {
    'meeting-consejo': null,
    'meeting-mirador': null,
  });

  // Luna claims meeting-consejo, then teleports away to meeting-mirador: lock auto-releases.
  fakeNow += 1000;
  a.send({ type: 'meeting_slide', action: 'claim', spotId: 'meeting-consejo' });
  assert.equal((await a.nextPacket('meeting_presenter')).presenterId, a.welcome.self.id);
  assert.equal((await late.nextPacket('meeting_presenter')).presenterId, a.welcome.self.id);

  a.send({ type: 'teleport', targetType: 'spot', spotId: 'meeting-mirador' });
  await a.nextPacket('teleport');
  assert.deepEqual(await a.nextPacket('meeting_presenter'), expectedUnlock);
  assert.deepEqual(await late.nextPacket('meeting_presenter'), expectedUnlock);

  // Luna teleports back to meeting-consejo, claims lock, and walks outside the zone via move: lock auto-releases.
  fakeNow += 1000;
  a.send({ type: 'teleport', targetType: 'spot', spotId: 'meeting-consejo' });
  const consejoPose = await a.nextPacket('teleport');
  a.send({ type: 'meeting_slide', action: 'claim', spotId: 'meeting-consejo' });
  assert.equal((await a.nextPacket('meeting_presenter')).presenterId, a.welcome.self.id);
  assert.equal((await late.nextPacket('meeting_presenter')).presenterId, a.welcome.self.id);

  let walkX = consejoPose.x;
  for (let i = 0; i < 7; i++) {
    fakeNow += 2000;
    walkX += 1.0;
    a.send({ type: 'move', x: walkX, north: consejoPose.north, angle: 0, sitting: false });
    a.send({ type: 'ping', ts: i });
    await a.nextPacket('pong');
  }
  assert.deepEqual(await a.nextPacket('meeting_presenter'), expectedUnlock);
  assert.deepEqual(await late.nextPacket('meeting_presenter'), expectedUnlock);

  a.ws.terminate();
  late.ws.terminate();
  reconnectedB.ws.terminate();
});

test('transit platform warp allows valid same-line platform jumps and rejects off-platform or invalid targets', async (t) => {
  const { origin } = await startRoomServer(t, { teleportIntervalMs: 0 });
  const traveler = await joinRoomClient(t, origin, 'Traveler');
  const observer = await joinRoomClient(t, origin, 'Observer');
  await traveler.nextPacket('join');

  // Off-platform warp from Marigold Bridge must be ignored
  const startPose = { ...traveler.welcome.self };
  traveler.send({
    type: 'transit',
    mode: 'warp',
    lineId: 'teleferico-norte',
    x: 0,
    north: 464,
    floor: 18.9,
    angle: 0,
  });
  traveler.send({ type: 'block_peer', targetId: observer.welcome.self.id, blocked: false });
  await traveler.nextPacket('block_peer');
  assert.equal(traveler.inbox.filter((m) => m.type === 'position').length, 0);

  // Teleport to a spot near Estación Central (grand-central-station) and warp to Estación Mirador Este
  traveler.send({ type: 'teleport', targetType: 'spot', spotId: 'grand-central-station' });
  await traveler.nextPacket('teleport');
  await observer.nextPacket('move');

  // Invalid destination coordinates off the line are ignored
  traveler.send({
    type: 'transit',
    mode: 'warp',
    lineId: 'trolley',
    x: startPose.x,
    north: startPose.north,
    floor: startPose.floor,
    angle: 0,
  });
  traveler.send({ type: 'block_peer', targetId: observer.welcome.self.id, blocked: false });
  await traveler.nextPacket('block_peer');
  assert.equal(traveler.inbox.filter((m) => m.type === 'position').length, 0);

  // Valid same-line warp to Estación Mirador Este [204.5, 218, 8.1] succeeds and broadcasts move
  traveler.send({
    type: 'transit',
    mode: 'warp',
    lineId: 'trolley',
    x: 204.5,
    north: 218,
    floor: 8.1,
    angle: 0.5,
  });
  const warpedPos = await traveler.nextPacket('position');
  assert.deepEqual(warpedPos, {
    type: 'position',
    x: 204.5,
    north: 218,
    floor: 8.1,
    riding: false,
  });
  const broadcastMove = await takeMove(observer, traveler.welcome.self.id);
  assert.equal(broadcastMove.x, 204.5);
  assert.equal(broadcastMove.north, 218);
  assert.equal(broadcastMove.floor, 8.1);

  traveler.ws.terminate();
  observer.ws.terminate();
});

test('transit platform warp clears sitting posture and broadcasts sitting: false to remote peers', async (t) => {
  const { origin } = await startRoomServer(t, { teleportIntervalMs: 0 });
  const traveler = await joinRoomClient(t, origin, 'Traveler');
  const observer = await joinRoomClient(t, origin, 'Observer');
  await traveler.nextPacket('join');

  // Move traveler onto Estación Central platform and sit down
  traveler.send({ type: 'teleport', targetType: 'spot', spotId: 'grand-central-station' });
  const tp = await traveler.nextPacket('teleport');
  await observer.nextPacket('move');

  traveler.send({ type: 'move', x: tp.x, north: tp.north, angle: 0.25, sitting: true });
  const satMove = await takeMove(observer, traveler.welcome.self.id);
  assert.equal(satMove.sitting, true);

  // Warp along trolley line to Estación Mirador Este [204.5, 218, 8.1]
  traveler.send({
    type: 'transit',
    mode: 'warp',
    lineId: 'trolley',
    x: 204.5,
    north: 218,
    floor: 8.1,
    angle: 0.5,
  });
  const warpedPos = await traveler.nextPacket('position');
  assert.deepEqual(warpedPos, {
    type: 'position',
    x: 204.5,
    north: 218,
    floor: 8.1,
    riding: false,
  });

  const warpMove = await takeMove(observer, traveler.welcome.self.id);
  assert.equal(warpMove.x, 204.5);
  assert.equal(warpMove.north, 218);
  assert.equal(warpMove.floor, 8.1);
  assert.equal(warpMove.angle, quantizeMoveCoord(0.5));
  assert.equal(warpMove.sitting, false);

  // Late joiner also sees traveler standing after warp
  const latecomer = await joinRoomClient(t, origin, 'Latecomer');
  const travelerEntry = latecomer.welcome.players.find((p) => p.id === traveler.welcome.self.id);
  assert.ok(travelerEntry);
  assert.equal(travelerEntry.sitting, false);

  traveler.ws.terminate();
  observer.ws.terminate();
  latecomer.ws.terminate();
});

test('transit disembark commits pose, preserves sitting state, and suppresses queueMove when pose is unchanged', async (t) => {
  let fakeNow = 20_000;
  t.mock.method(performance, 'now', () => fakeNow);
  const advanceClock = (ms) => {
    fakeNow += ms;
  };

  const { origin } = await startRoomServer(t, { moveFlushIntervalMs: 1 });
  const observer = await joinRoomClient(t, origin, 'Observer');
  const rider = await joinRoomClient(t, origin, 'Rider');
  await observer.nextPacket('join');

  await walkWaypoints(rider, observer, CROWN_HUB_WAYPOINTS, advanceClock);
  const cable = getTransitVehicle('teleferico-norte-0');

  // Board and disembark to a new pose on the platform: sends position and broadcasts move.
  advanceClock(150);
  rider.send({ type: 'transit', mode: 'board', vehicle: cable.id });
  advanceClock(150);
  rider.send({ type: 'transit', mode: 'disembark', x: -24, north: 158, floor: 8.1, angle: 0.4 });
  assert.deepEqual(await rider.nextPacket('position'), {
    type: 'position',
    x: -24,
    north: 158,
    floor: 8.1,
    riding: false,
  });
  const firstDisembark = await takeMove(observer, rider.welcome.self.id);
  assert.equal(firstDisembark.x, -24);
  assert.equal(firstDisembark.north, 158);
  assert.equal(firstDisembark.floor, 8.1);
  assert.equal(firstDisembark.angle, quantizeMoveCoord(0.4));
  assert.equal(firstDisembark.sitting, false);

  // Re-board without moving and disembark at the exact same pose: sends position but suppresses queueMove.
  observer.inbox.length = 0;
  advanceClock(150);
  rider.send({ type: 'transit', mode: 'board', vehicle: cable.id });
  advanceClock(150);
  rider.send({ type: 'transit', mode: 'disembark', x: -24, north: 158, floor: 8.1, angle: 0.4 });
  assert.deepEqual(await rider.nextPacket('position'), {
    type: 'position',
    x: -24,
    north: 158,
    floor: 8.1,
    riding: false,
  });

  rider.send({ type: 'chat', text: 'disembark-noop-barrier' });
  await observer.nextPacket('chat');
  await delay(20);
  assert.equal(
    observer.inbox.filter((m) => m.type === 'moves').length,
    0,
    'unchanged disembark pose must suppress queueMove broadcast',
  );
});

test('meeting spots isolate relayVoice and nearby chat while keeping room chat, DMs, quietMode, blocks, and open passersby working', async (t) => {
  let fakeNow = 500_000;
  t.mock.method(performance, 'now', () => fakeNow);

  const { origin } = await startRoomServer(t, { maxPlayersPerIp: 10, maxConnectionsPerIp: 12 });

  const speaker = await joinRoomClient(t, origin, 'Speaker');
  const sameZone = await joinRoomClient(t, origin, 'SameZone');
  const quietInZone = await joinRoomClient(t, origin, 'QuietInZone');
  const outsiderA = await joinRoomClient(t, origin, 'OutsiderA');
  const outsiderB = await joinRoomClient(t, origin, 'OutsiderB');
  const miradorPeer = await joinRoomClient(t, origin, 'MiradorPeer');

  // Place speaker, sameZone, quietInZone, outsiderA, and outsiderB at meeting-consejo, and miradorPeer in meeting-mirador.
  const poses = new Map();
  for (const client of [speaker, sameZone, quietInZone, outsiderA, outsiderB]) {
    client.send({ type: 'teleport', targetType: 'spot', spotId: 'meeting-consejo' });
    const tp = await client.nextPacket('teleport');
    poses.set(client, { x: tp.x, north: tp.north, floor: tp.floor });
    await miradorPeer.nextPacket('move');
  }
  miradorPeer.send({ type: 'teleport', targetType: 'spot', spotId: 'meeting-mirador' });
  await miradorPeer.nextPacket('teleport');

  // Walk each participant smoothly from their teleport landing pose to exact test coordinates.
  const walkTo = async (client, observer, targetX, targetNorth) => {
    const { x, north } = poses.get(client);
    const dist = Math.hypot(targetX - x, targetNorth - north);
    const steps = Math.max(1, Math.ceil(dist / 0.9));
    for (let i = 1; i <= steps; i++) {
      const nx = i === steps ? targetX : x + ((targetX - x) * i) / steps;
      const nn = i === steps ? targetNorth : north + ((targetNorth - north) * i) / steps;
      fakeNow += 250;
      client.send({ type: 'move', x: nx, north: nn, angle: 0 });
      const moved = await takeMove(observer, client.welcome.self.id);
      poses.set(client, { x: moved.x, north: moved.north, floor: moved.floor });
    }
  };

  // Position speaker at West (-5 m) and sameZone at East (+5 m) of meeting-consejo (10 m apart),
  // and outsiderA / outsiderB just outside the 6.2 m radius to the east (+7.2 m and +8.0 m).
  await walkTo(speaker, miradorPeer, 149, 61.2);
  await walkTo(sameZone, miradorPeer, 159, 61.2);
  await walkTo(outsiderA, miradorPeer, 161.2, 61.2);
  await walkTo(outsiderB, miradorPeer, 162.0, 61.2);

  // Enable quietMode on quietInZone.
  quietInZone.send({ type: 'quiet_mode', enabled: true });
  await quietInZone.nextPacket('quiet_mode');

  // Enable mic on speaker and outsiderA (mic broadcasts a 'voice' update).
  fakeNow += 300;
  speaker.send({ type: 'mic', enabled: true });
  await sameZone.nextPacket('voice');
  fakeNow += 300;
  outsiderA.send({ type: 'mic', enabled: true });
  await sameZone.nextPacket('voice');

  const voicePayload = Buffer.alloc(VOICE_SAMPLES, 0x55);
  fakeNow += 100;
  speaker.ws.send(voicePayload);

  // Send a nearby chat message from speaker inside meeting-consejo.
  fakeNow += 500;
  speaker.send({ type: 'chat', text: 'Private consejo agenda', scope: 'nearby' });
  const senderChat = await speaker.nextPacket('chat');
  const sameZoneChat = await sameZone.nextPacket('chat');
  assert.equal(senderChat.text, 'Private consejo agenda');
  assert.equal(sameZoneChat.text, 'Private consejo agenda');
  assert.equal(sameZoneChat.scope, 'nearby');

  // Verify sameZone received full-volume (255) voice frame from speaker even at 10 m apart.
  await new Promise((resolve) => setTimeout(resolve, 40));
  assert.ok(
    sameZone.binaryFrames.length >= 1,
    'same-zone peer 10 m apart must receive voice frames',
  );
  assert.equal(
    sameZone.binaryFrames[0][VOICE_ID_BYTES],
    255,
    'same-zone peer must receive full volume (255) without distance falloff',
  );

  // Send room-wide chat barrier and verify outsiders, quietInZone, and miradorPeer got zero voice frames and zero nearby chat.
  fakeNow += 500;
  speaker.send({ type: 'chat', text: 'Room announcement', scope: 'room' });
  for (const peer of [outsiderA, outsiderB, quietInZone, miradorPeer]) {
    const barrier = await peer.nextPacket('chat');
    assert.equal(barrier.text, 'Room announcement');
    assert.equal(
      peer.binaryFrames.length,
      0,
      'outside, quiet, and other-zone peers must receive zero voice frames from meeting-consejo',
    );
    assert.equal(
      peer.inbox.filter((m) => m.type === 'chat' && m.text === 'Private consejo agenda').length,
      0,
      'outside, quiet, and other-zone peers must receive zero nearby chat from meeting-consejo',
    );
  }

  // Direct message from inside meeting-consejo to outsiderA still works.
  fakeNow += 500;
  speaker.send({ type: 'chat', text: 'DM from meeting', to: outsiderA.welcome.self.id });
  const dmOut = await outsiderA.nextPacket('chat');
  assert.equal(dmOut.dm, true);
  assert.equal(dmOut.text, 'DM from meeting');

  // Passersby outside the meeting spot still hear each other's voice and nearby chat normally, while meeting participants hear nothing.
  sameZone.binaryFrames.length = 0;
  fakeNow += 500;
  outsiderA.ws.send(voicePayload);
  outsiderA.send({ type: 'chat', text: 'Hallway chat', scope: 'nearby' });
  const outsiderBChat = await outsiderB.nextPacket('chat');
  assert.equal(outsiderBChat.text, 'Hallway chat');
  await new Promise((resolve) => setTimeout(resolve, 40));
  assert.ok(outsiderB.binaryFrames.length >= 1, 'open passersby must still hear each other');
  assert.equal(
    sameZone.binaryFrames.length,
    0,
    'meeting-spot participant must not hear hallway voice',
  );
  assert.equal(
    sameZone.inbox.filter((m) => m.type === 'chat' && m.text === 'Hallway chat').length,
    0,
    'meeting-spot participant must not receive hallway nearby chat',
  );

  // Slide switching inside meeting-consejo continues working unchanged.
  fakeNow += 600;
  speaker.send({ type: 'meeting_slide', action: 'next', spotId: 'meeting-consejo' });
  const slideMsg = await sameZone.nextPacket('meeting_slide');
  assert.equal(slideMsg.spotId, 'meeting-consejo');
  assert.equal(slideMsg.slideIndex, 1);

  for (const client of [speaker, sameZone, quietInZone, outsiderA, outsiderB, miradorPeer]) {
    client.ws.terminate();
  }
});

test('room echoes JSON ping timestamps with pong and enforces ping rate limit', async (t) => {
  const { origin } = await startRoomServer(t);
  const client = await joinRoomClient(t, origin, 'RttProbe');

  // Invalid ping payloads (missing or non-finite ts) are ignored without consuming burst tokens.
  client.send({ type: 'ping' });
  client.send({ type: 'ping', ts: 'not-a-number' });

  // Initial burst of 3 valid pings each receive an immediate pong echoing ts.
  client.send({ type: 'ping', ts: 1001.5 });
  client.send({ type: 'ping', ts: 1002.5 });
  client.send({ type: 'ping', ts: 1003.5 });
  assert.deepEqual(await client.nextPacket('pong'), { type: 'pong', ts: 1001.5 });
  assert.deepEqual(await client.nextPacket('pong'), { type: 'pong', ts: 1002.5 });
  assert.deepEqual(await client.nextPacket('pong'), { type: 'pong', ts: 1003.5 });

  // Additional rapid pings beyond the burst are rate-limited (dropped) without closing the socket.
  client.send({ type: 'ping', ts: 1004.5 });
  client.send({ type: 'ping', ts: 1005.5 });
  client.send({ type: 'chat', text: 'Still connected after rate-limited pings' });
  const chatReply = await client.nextPacket('chat');
  assert.equal(chatReply.text, 'Still connected after rate-limited pings');
  assert.equal(
    client.inbox.filter((packet) => packet.type === 'pong').length,
    0,
    'rate-limited pings must not receive pong replies',
  );

  client.ws.terminate();
});

test('pre-encoded room and nearby broadcasts arrive as UTF-8 text frames while voice stays binary', async (t) => {
  const { origin } = await startRoomServer(t);
  const senderName = 'Marisol 🎄 한';
  const observerName = 'Café 🎶 별';
  const sender = await joinRoomClient(t, origin, senderName);
  const observer = await joinRoomClient(t, origin, observerName);
  const third = await joinRoomClient(t, origin, 'Tercero');

  // Record the raw WebSocket `binary` flag for every frame received by observer and sender.
  const observerFrames = [];
  observer.ws.on('message', (data, binary) => {
    observerFrames.push({
      binary,
      packet: binary ? null : JSON.parse(data.toString('utf8')),
    });
  });
  const senderFrames = [];
  sender.ws.on('message', (data, binary) => {
    senderFrames.push({
      binary,
      packet: binary ? null : JSON.parse(data.toString('utf8')),
    });
  });

  // 1. Batched moves broadcast (flushMoves)
  const baseX = sender.welcome.self.x;
  const baseNorth = sender.welcome.self.north;
  sender.send({ type: 'move', x: baseX + 0.25, north: baseNorth + 0.15, angle: 0.75 });
  const moved = await takeMove(observer, sender.welcome.self.id);
  assert.equal(moved.id, sender.welcome.self.id);
  assert.equal(moved.x, baseX + 0.25);
  assert.equal(moved.north, baseNorth + 0.15);

  const movesFrame = observerFrames.find((f) => f.packet?.type === 'moves');
  assert.ok(movesFrame, 'expected a moves frame on observer');
  assert.equal(movesFrame.binary, false, 'moves broadcast must be a text frame');

  // 2. Room-wide chat broadcast (broadcast) with multi-byte emoji and non-ASCII UTF-8
  const roomText = '¡Feliz Navidad! 🎅🎄✨ 안녕하세요 — café naïve 日本語';
  sender.send({ type: 'chat', text: roomText, scope: 'room' });
  const roomChatSelf = await sender.nextPacket('chat');
  const roomChatObserver = await observer.nextPacket('chat');
  const roomChatThird = await third.nextPacket('chat');
  assert.equal(roomChatSelf.text, roomText);
  assert.equal(roomChatObserver.text, roomText);
  assert.equal(roomChatObserver.name, senderName);
  assert.equal(roomChatThird.text, roomText);

  const roomChatFrame = observerFrames.find(
    (f) => f.packet?.type === 'chat' && f.packet?.text === roomText,
  );
  assert.ok(roomChatFrame, 'expected room chat frame on observer');
  assert.equal(roomChatFrame.binary, false, 'room chat broadcast must be a text frame');

  // 3. Nearby chat broadcast (pre-encoded buffer sent to sender + nearby listeners)
  const nearbyText = 'Pssst 🕯️ 근처 이야기 — résumé 🚀';
  observer.send({ type: 'chat', text: nearbyText, scope: 'nearby' });
  const nearbyChatSender = await sender.nextPacket('chat');
  const nearbyChatSelf = await observer.nextPacket('chat');
  assert.equal(nearbyChatSender.text, nearbyText);
  assert.equal(nearbyChatSender.name, observerName);
  assert.equal(nearbyChatSender.scope, 'nearby');
  assert.equal(nearbyChatSelf.text, nearbyText);

  const nearbyChatFrame = senderFrames.find(
    (f) => f.packet?.type === 'chat' && f.packet?.text === nearbyText,
  );
  assert.ok(nearbyChatFrame, 'expected nearby chat frame on sender');
  assert.equal(nearbyChatFrame.binary, false, 'nearby chat broadcast must be a text frame');

  // 4. Room typing and nearby typing broadcasts
  sender.send({ type: 'typing', typing: true, scope: 'room' });
  const roomTyping = await observer.nextPacket('typing');
  assert.equal(roomTyping.id, sender.welcome.self.id);
  assert.equal(roomTyping.name, senderName);
  assert.equal(roomTyping.typing, true);
  assert.equal(roomTyping.scope, undefined);

  const roomTypingFrame = observerFrames.find(
    (f) => f.packet?.type === 'typing' && f.packet?.scope === undefined,
  );
  assert.ok(roomTypingFrame, 'expected room typing frame on observer');
  assert.equal(roomTypingFrame.binary, false, 'room typing broadcast must be a text frame');

  observer.send({ type: 'typing', typing: true, scope: 'nearby' });
  const nearbyTyping = await sender.nextPacket('typing');
  assert.equal(nearbyTyping.id, observer.welcome.self.id);
  assert.equal(nearbyTyping.name, observerName);
  assert.equal(nearbyTyping.typing, true);
  assert.equal(nearbyTyping.scope, 'nearby');

  const nearbyTypingFrame = senderFrames.find(
    (f) => f.packet?.type === 'typing' && f.packet?.scope === 'nearby',
  );
  assert.ok(nearbyTypingFrame, 'expected nearby typing frame on sender');
  assert.equal(nearbyTypingFrame.binary, false, 'nearby typing broadcast must be a text frame');

  // Ensure zero unexpected binary frames were delivered for any of the JSON broadcasts above.
  assert.equal(
    observerFrames.filter((f) => f.binary).length,
    0,
    'observer must receive zero binary frames for JSON broadcasts',
  );
  assert.equal(
    senderFrames.filter((f) => f.binary).length,
    0,
    'sender must receive zero binary frames for JSON broadcasts',
  );

  // 5. Voice relay frames must still arrive as binary frames (binary === true)
  sender.send({ type: 'mic', enabled: true });
  await observer.nextPacket('voice');
  const voicePayload = Buffer.alloc(VOICE_SAMPLES, 0x5a);
  sender.ws.send(voicePayload);
  sender.send({ type: 'move', x: baseX + 0.3, north: baseNorth + 0.15, angle: 0.8 });
  await takeMove(observer, sender.welcome.self.id);
  assert.ok(
    observerFrames.some((f) => f.binary === true),
    'voice relay must continue delivering binary frames',
  );

  for (const client of [sender, observer, third]) {
    client.ws.terminate();
  }
});

test('spotlight stage podium delivers volume 255 voice room-wide, reverts to proximity off-podium, and respects Quiet Mode, block, and private meeting isolation', async (t) => {
  const { origin } = await startRoomServer(t, {
    teleportIntervalMs: 50,
    maxPlayersPerIp: 6,
    maxConnectionsPerIp: 8,
  });
  const speaker = await joinRoomClient(t, origin, 'Host');
  const listenerFar = await joinRoomClient(t, origin, 'ListenerFar');
  const listenerQuiet = await joinRoomClient(t, origin, 'ListenerQuiet');
  const listenerBlocked = await joinRoomClient(t, origin, 'ListenerBlocked');
  const listenerMeeting = await joinRoomClient(t, origin, 'ListenerMeeting');

  // Drain initial join messages.
  await speaker.nextPacket('join');
  await speaker.nextPacket('join');
  await speaker.nextPacket('join');
  await speaker.nextPacket('join');

  // Configure listener safety controls and private meeting location.
  listenerQuiet.send({ type: 'quiet_mode', enabled: true });
  await speaker.nextPacket('quiet_mode');

  listenerBlocked.send({ type: 'block_peer', targetId: speaker.welcome.self.id, blocked: true });
  await listenerBlocked.nextPacket('block_peer');

  listenerMeeting.send({ type: 'teleport', targetType: 'spot', spotId: 'meeting-consejo' });
  await listenerMeeting.nextPacket('teleport');
  await speaker.nextPacket('move');
  await listenerFar.nextPacket('move');

  // Speaker teleports directly onto fiesta-concert spotlight podium (x: 118, north: 400.5, floor: 12.8).
  speaker.send({ type: 'teleport', targetType: 'spot', spotId: 'fiesta-concert' });
  const stageArrival = await speaker.nextPacket('teleport');
  assert.equal(stageArrival.spotId, 'fiesta-concert');
  await listenerFar.nextPacket('move');

  // Confirm listenerFar is more than 12 m away and on another floor.
  const farDist = Math.hypot(
    stageArrival.x - listenerFar.welcome.self.x,
    stageArrival.north - listenerFar.welcome.self.north,
    stageArrival.floor - listenerFar.welcome.self.floor,
  );
  assert.ok(farDist > 12, `expected listenerFar > 12 m away, got ${farDist}`);
  assert.ok(Math.abs(stageArrival.floor - listenerFar.welcome.self.floor) > 2.4);

  // Turn on speaker mic and send a voice frame from the spotlight podium.
  speaker.send({ type: 'mic', enabled: true });
  await listenerFar.nextPacket('voice');
  const frameOnStage = Buffer.alloc(VOICE_SAMPLES, 0x6b);
  speaker.ws.send(frameOnStage);

  // Barrier chat message ensures all eligible binary frames arrived before asserting.
  speaker.send({ type: 'chat', text: 'spotlight-on-stage' });
  await listenerFar.nextPacket('chat');
  await listenerQuiet.nextPacket('chat');
  await listenerMeeting.nextPacket('chat');
  await delay(60);

  assert.equal(listenerFar.binaryFrames.length, 1);
  assert.equal(listenerFar.binaryFrames[0][VOICE_ID_BYTES], 255);
  assert.equal(
    listenerQuiet.binaryFrames.length,
    0,
    'Quiet Mode listener must receive zero spotlight frames',
  );
  assert.equal(
    listenerBlocked.binaryFrames.length,
    0,
    'Blocked listener must receive zero spotlight frames',
  );
  assert.equal(
    listenerMeeting.binaryFrames.length,
    0,
    'Private meeting listener must stay isolated from spotlight',
  );

  // Speaker walks off the 2.5 m podium (to x + 3.0 m, still inside the wider 8.5 m plaza) via valid speed steps.
  let curX = stageArrival.x;
  let curN = stageArrival.north;
  for (let step = 1; step <= 6; step += 1) {
    const nx = curX + 0.55;
    await delay(110);
    speaker.send({ type: 'move', x: nx, north: curN, angle: 0 });
    const mv = await takeMove(listenerFar, speaker.welcome.self.id);
    curX = mv.x;
    curN = mv.north;
  }
  const distFromStageCenter = Math.hypot(curX - stageArrival.x, curN - stageArrival.north);
  assert.ok(
    distFromStageCenter > 2.5 && distFromStageCenter < 8.5,
    `expected speaker off 2.5 m podium inside 8.5 m plaza, got ${distFromStageCenter}`,
  );

  // Send another voice frame after stepping off the podium -> far listener must receive 0 new frames.
  await delay(VOICE_FRAME_MS + 15);
  speaker.ws.send(Buffer.alloc(VOICE_SAMPLES, 0x7c));
  await delay(440);
  speaker.send({ type: 'chat', text: 'spotlight-off-stage' });
  await listenerFar.nextPacket('chat');

  assert.equal(
    listenerFar.binaryFrames.length,
    1,
    'far listener must receive zero frames after speaker steps off spotlight podium',
  );

  for (const client of [speaker, listenerFar, listenerQuiet, listenerBlocked, listenerMeeting]) {
    client.ws.terminate();
  }
});

test('block_peer rejects oversized and non-UUID targetIds without echoing or bloating resumed welcome', async (t) => {
  const { origin } = await startRoomServer(t);
  const client = await joinRoomClient(t, origin, 'Marisol');
  const resumeToken = client.welcome.resumeToken;

  for (let i = 0; i < 80; i++) {
    const prefix = `marker-${String(i).padStart(3, '0')}-`;
    const targetId = prefix + 'a'.repeat(1900 - prefix.length);
    client.send({ type: 'block_peer', blocked: true, targetId });
  }
  client.send({ type: 'block_peer', blocked: true, targetId: 'not-a-uuid' });
  client.send({ type: 'block_peer', blocked: true, targetId: client.welcome.self.id });
  client.send({ type: 'ping', ts: Date.now() });
  await client.nextPacket('pong');

  const echoed = client.inbox.filter((m) => m.type === 'block_peer');
  assert.equal(echoed.length, 0, 'malformed or oversized block_peer targetIds must not echo');

  const closed = once(client.ws, 'close');
  client.ws.terminate();
  await closed;

  const resumed = await joinRoomClient(t, origin, 'Marisol', { resumeToken: resumeToken });
  assert.equal(resumed.welcome.resumed, true);
  assert.deepEqual(resumed.welcome.blockedIds, []);
  const welcomeBytes = Buffer.byteLength(JSON.stringify(resumed.welcome));
  assert.ok(
    welcomeBytes <= 65536,
    `expected resumed welcome payload <= 65536 bytes, got ${welcomeBytes}`,
  );
  resumed.ws.terminate();
});

test('block_peer throttles rapid bursts of valid UUIDs and allows unblocking offline peers', async (t) => {
  const { origin } = await startRoomServer(t);
  const a = await joinRoomClient(t, origin, 'Marisol');
  const b = await joinRoomClient(t, origin, 'Elena');
  await a.nextPacket('join');

  // Burst 12 valid UUIDs at once; only the initial burst (4) should be accepted and echoed.
  const targetIds = [b.welcome.self.id, ...Array.from({ length: 11 }, () => randomUUID())];
  for (const targetId of targetIds) {
    a.send({ type: 'block_peer', blocked: true, targetId });
  }
  a.send({ type: 'ping', ts: Date.now() });
  await a.nextPacket('pong');

  const burstAcks = a.inbox.filter((m) => m.type === 'block_peer');
  assert.equal(burstAcks.length, 4, 'block_peer burst must be throttled to token bucket burst');
  assert.deepEqual(
    burstAcks.map((m) => m.targetId),
    targetIds.slice(0, 4),
  );
  a.inbox.length = 0;

  // Elena leaves the room; after token refill, Marisol can still unblock Elena's UUID.
  b.send({ type: 'leave' });
  await a.nextPacket('leave');
  await delay(300);

  a.send({ type: 'block_peer', blocked: false, targetId: b.welcome.self.id });
  const unblockAck = await a.nextPacket('block_peer');
  assert.deepEqual(unblockAck, {
    type: 'block_peer',
    targetId: b.welcome.self.id,
    blocked: false,
  });

  // Reconnect and verify only the remaining 3 valid UUIDs persisted.
  const resumeToken = a.welcome.resumeToken;
  const closed = once(a.ws, 'close');
  a.ws.terminate();
  await closed;

  const resumed = await joinRoomClient(t, origin, 'Marisol', { resumeToken: resumeToken });
  assert.equal(resumed.welcome.resumed, true);
  assert.deepEqual(resumed.welcome.blockedIds, targetIds.slice(1, 4));
  resumed.ws.terminate();
});

test('move broadcasts quantize coordinates to 3 decimals, normalize -0, and preserve full-precision server state', async (t) => {
  assert.equal(quantizeMoveCoord(1.23456), 1.235);
  assert.equal(quantizeMoveCoord(-1.23456), -1.235);
  assert.equal(quantizeMoveCoord(0.1234), 0.123);
  assert.ok(Object.is(quantizeMoveCoord(-0), 0));
  assert.ok(Object.is(quantizeMoveCoord(-0.0001), 0));
  assert.ok(Object.is(quantizeMoveCoord(-0.0004), 0));

  const { origin } = await startRoomServer(t, { moveFlushIntervalMs: 10 });
  const a = await joinRoomClient(t, origin, 'Alma');
  const b = await joinRoomClient(t, origin, 'Beto');
  await a.nextPacket('join');

  const rawMoveFrames = [];
  b.ws.on('message', (data, binary) => {
    if (binary) return;
    const text = data.toString('utf8');
    if (text.includes('"type":"moves"') || text.includes('"type":"move"')) {
      rawMoveFrames.push(text);
    }
  });

  const aSelf = a.welcome.self;
  const fullX = aSelf.x + 0.123456789123456;
  const fullNorth = aSelf.north + 0.234567891234567;
  const tinyNegativeAngle = -0.000123456789123;

  a.send({ type: 'move', x: fullX, north: fullNorth, angle: tinyNegativeAngle, sitting: false });
  const moved = await takeMove(b, aSelf.id);
  assert.equal(moved.x, quantizeMoveCoord(fullX));
  assert.equal(moved.north, quantizeMoveCoord(fullNorth));
  assert.equal(moved.floor, quantizeMoveCoord(aSelf.floor));
  assert.ok(Object.is(moved.angle, 0), 'tiny negative angle must normalize to +0');
  assert.ok(rawMoveFrames.length >= 1);
  const lastMoveFrame = JSON.parse(rawMoveFrames.at(-1));
  const wireMoves = Array.isArray(lastMoveFrame.moves) ? lastMoveFrame.moves : [lastMoveFrame];
  const selfWireMove = wireMoves.find((move) => move.id === aSelf.id);
  assert.ok(selfWireMove, 'expected broadcast move for the moving peer');
  for (const key of ['x', 'north', 'floor', 'angle']) {
    assert.ok(
      !Object.is(selfWireMove[key], -0),
      `wire JSON must not emit -0 for ${key}, got ${String(selfWireMove[key])}`,
    );
  }

  // An invalid move triggers a position correction using the server's full-precision state.
  a.send({ type: 'move', x: 0, north: 81, angle: 0 });
  const corrected = await a.nextPacket('position');
  assert.equal(corrected.x, fullX, 'server retains full-precision x for collision state');
  assert.equal(
    corrected.north,
    fullNorth,
    'server retains full-precision north for collision state',
  );
  assert.equal(corrected.floor, aSelf.floor);

  // Teleport single-move broadcast also quantizes coordinates to 3 decimals.
  const targetSpot = spots.find((spot) => spot.id);
  assert.ok(targetSpot, 'expected at least one teleport spot');
  a.send({ type: 'teleport', targetType: 'spot', spotId: targetSpot.id });
  const teleportReply = await a.nextPacket('teleport');
  const teleportMove = await b.nextPacket('move');
  assert.equal(teleportMove.id, aSelf.id);
  assert.equal(teleportMove.x, quantizeMoveCoord(teleportReply.x));
  assert.equal(teleportMove.north, quantizeMoveCoord(teleportReply.north));
  assert.equal(teleportMove.floor, quantizeMoveCoord(teleportReply.floor));
  assert.equal(teleportMove.angle, quantizeMoveCoord(teleportReply.angle));
});

test('multiple moves in one MOVE_INTERVAL window reuse peer moveSnapshot and shrink payload bytes', async (t) => {
  const { origin } = await startRoomServer(t, { moveFlushIntervalMs: 80 });
  const a = await joinRoomClient(t, origin, 'Alma');
  const b = await joinRoomClient(t, origin, 'Beto');
  await a.nextPacket('join');

  const aSelf = a.welcome.self;
  const queuedSnapshots = [];
  const origMapSet = Map.prototype.set;
  t.mock.method(Map.prototype, 'set', function (key, value) {
    if (
      value &&
      typeof value === 'object' &&
      value.id === aSelf.id &&
      Object.hasOwn(value, 'sitting')
    ) {
      queuedSnapshots.push(value);
    }
    return origMapSet.call(this, key, value);
  });

  const rawMovesBytes = [];
  b.ws.on('message', (data, binary) => {
    if (binary) return;
    const text = data.toString('utf8');
    if (text.includes('"type":"moves"')) {
      rawMovesBytes.push(Buffer.byteLength(text, 'utf8'));
    }
  });

  const move1 = {
    x: aSelf.x + 0.11111111111111,
    north: aSelf.north + 0.12345678912345,
    angle: 0.98765432198765,
  };
  const move2 = {
    x: aSelf.x + 0.22222222222222,
    north: aSelf.north + 0.23456789123456,
    angle: 1.23456789123456,
  };

  // Send two moves within the same MOVE_INTERVAL flush window.
  a.send({ type: 'move', ...move1, sitting: false });
  a.send({ type: 'move', ...move2, sitting: false });

  const firstFlushed = await takeMove(b, aSelf.id);
  assert.equal(queuedSnapshots.length, 2, 'both moves in the window should queue a snapshot');
  assert.strictEqual(
    queuedSnapshots[0],
    queuedSnapshots[1],
    'moves within one MOVE_INTERVAL window must reuse the same snapshot object',
  );
  assert.equal(firstFlushed.x, quantizeMoveCoord(move2.x));
  assert.equal(firstFlushed.north, quantizeMoveCoord(move2.north));
  assert.equal(firstFlushed.angle, quantizeMoveCoord(move2.angle));

  const unroundedBytes = Buffer.byteLength(
    JSON.stringify({
      type: 'moves',
      moves: [
        {
          id: aSelf.id,
          x: move2.x,
          north: move2.north,
          floor: aSelf.floor,
          angle: move2.angle,
          sitting: false,
        },
      ],
    }),
    'utf8',
  );
  const quantizedBytes = rawMovesBytes[0];
  assert.ok(
    quantizedBytes < unroundedBytes,
    `expected quantized moves payload (${quantizedBytes} B) to be smaller than unrounded (${unroundedBytes} B)`,
  );

  // A move in the next flush window reuses the exact same peer snapshot object.
  const move3 = {
    x: aSelf.x + 0.3333333333333333,
    north: aSelf.north + 0.3456789123456789,
    angle: -1.543210987654321,
  };
  a.send({ type: 'move', ...move3, sitting: false });
  const secondFlushed = await takeMove(b, aSelf.id);
  assert.equal(queuedSnapshots.length, 3);
  assert.strictEqual(
    queuedSnapshots[2],
    queuedSnapshots[0],
    'subsequent flush windows must keep reusing the same peer snapshot object',
  );
  assert.equal(secondFlushed.x, quantizeMoveCoord(move3.x));
  assert.equal(secondFlushed.north, quantizeMoveCoord(move3.north));
  assert.equal(secondFlushed.angle, quantizeMoveCoord(move3.angle));
});

test('stationary relayVoice, nearby chat, and nearby typing perform zero voice zone lookups per frame', async (t) => {
  let fakeNow = 700_000;
  t.mock.method(performance, 'now', () => fakeNow);

  let privateZoneCalls = 0;
  let spotlightZoneCalls = 0;
  let directionalCalls = 0;
  let undefinedZoneArgCalls = 0;

  const { origin } = await startRoomServer(t, {
    maxPlayersPerIp: 6,
    maxConnectionsPerIp: 8,
    resolvePrivateVoiceZone: (player, zones) => {
      privateZoneCalls += 1;
      return resolvePrivateVoiceZone(player, zones);
    },
    resolveSpotlightVoiceZone: (player, zones) => {
      spotlightZoneCalls += 1;
      return resolveSpotlightVoiceZone(player, zones);
    },
    directionalVoiceVolume: (sender, listener, opts) => {
      directionalCalls += 1;
      if (
        opts.senderZone === undefined ||
        opts.listenerZone === undefined ||
        opts.senderSpotlight === undefined
      ) {
        undefinedZoneArgCalls += 1;
      }
      return directionalVoiceVolume(sender, listener, opts);
    },
  });

  const speaker = await joinRoomClient(t, origin, 'Sol');
  const listenerA = await joinRoomClient(t, origin, 'Luna');
  const listenerB = await joinRoomClient(t, origin, 'Milo');
  await speaker.nextPacket('join');
  await speaker.nextPacket('join');

  // Joining resolves each peer's cached zones once.
  assert.ok(privateZoneCalls >= 3, 'expected join to populate cached privateVoiceZone');
  assert.ok(spotlightZoneCalls >= 3, 'expected join to populate cached spotlightVoiceZone');

  speaker.send({ type: 'mic', enabled: true });
  await listenerA.nextPacket('voice');
  await listenerB.nextPacket('voice');

  // Reset counters before stationary voice, nearby chat, and nearby typing traffic.
  privateZoneCalls = 0;
  spotlightZoneCalls = 0;
  directionalCalls = 0;
  undefinedZoneArgCalls = 0;

  for (let i = 0; i < 3; i += 1) {
    fakeNow += VOICE_FRAME_MS;
    speaker.ws.send(Buffer.alloc(VOICE_SAMPLES, 0x30 + i));
  }
  fakeNow += 500;
  speaker.send({ type: 'typing', typing: true, scope: 'nearby' });
  fakeNow += 500;
  speaker.send({ type: 'chat', text: 'Stationary nearby check', scope: 'nearby' });

  await listenerA.nextPacket('typing');
  await listenerB.nextPacket('typing');
  await listenerA.nextPacket('chat');
  await listenerB.nextPacket('chat');

  assert.equal(listenerA.binaryFrames.length, 3);
  assert.equal(listenerB.binaryFrames.length, 3);
  assert.ok(
    directionalCalls >= 10,
    `expected >= 10 directional evaluations, got ${directionalCalls}`,
  );
  assert.equal(
    privateZoneCalls,
    0,
    'stationary voice, nearby chat, and nearby typing must perform zero resolvePrivateVoiceZone calls',
  );
  assert.equal(
    spotlightZoneCalls,
    0,
    'stationary voice, nearby chat, and nearby typing must perform zero resolveSpotlightVoiceZone calls',
  );
  assert.equal(
    undefinedZoneArgCalls,
    0,
    'directionalVoiceVolume must always receive cached non-undefined senderZone, listenerZone, and senderSpotlight',
  );

  for (const client of [speaker, listenerA, listenerB]) {
    client.ws.terminate();
  }
});

test('moving, sitting, transit ride/warp/disembark, respawning, and teleporting immediately refresh cached voice zones', async (t) => {
  let fakeNow = 800_000;
  t.mock.method(performance, 'now', () => fakeNow);

  let privateZoneCalls = 0;
  let spotlightZoneCalls = 0;
  const observedSenderZones = [];
  const observedSenderSpotlights = [];

  const { origin } = await startRoomServer(t, {
    maxPlayersPerIp: 6,
    maxConnectionsPerIp: 8,
    teleportIntervalMs: 10,
    respawnIntervalMs: 10,
    resolvePrivateVoiceZone: (player, zones) => {
      privateZoneCalls += 1;
      return resolvePrivateVoiceZone(player, zones);
    },
    resolveSpotlightVoiceZone: (player, zones) => {
      spotlightZoneCalls += 1;
      return resolveSpotlightVoiceZone(player, zones);
    },
    directionalVoiceVolume: (sender, listener, opts) => {
      observedSenderZones.push(opts.senderZone?.id ?? null);
      observedSenderSpotlights.push(opts.senderSpotlight?.id ?? null);
      return directionalVoiceVolume(sender, listener, opts);
    },
  });

  const speaker = await joinRoomClient(t, origin, 'Mover');
  const listener = await joinRoomClient(t, origin, 'Observer');
  await speaker.nextPacket('join');

  speaker.send({ type: 'mic', enabled: true });
  await listener.nextPacket('voice');

  let barrierSeq = 0;
  async function sendVoiceAndSync() {
    barrierSeq += 1;
    fakeNow += 500;
    speaker.ws.send(Buffer.alloc(VOICE_SAMPLES, 0x40 + barrierSeq));
    speaker.send({ type: 'chat', text: `barrier-${barrierSeq}` });
    await listener.nextPacket('chat');
  }

  // 1. Teleport to private meeting spot immediately caches meeting-consejo.
  privateZoneCalls = 0;
  observedSenderZones.length = 0;
  fakeNow += 50;
  speaker.send({ type: 'teleport', targetType: 'spot', spotId: 'meeting-consejo' });
  const meetingTp = await speaker.nextPacket('teleport');
  await listener.nextPacket('move');
  assert.equal(privateZoneCalls, 1, 'teleport must refresh cached voice zones');
  await sendVoiceAndSync();
  assert.equal(observedSenderZones.at(-1), 'meeting-consejo');
  assert.equal(listener.binaryFrames.length, 0, 'outside observer must stay isolated from meeting');

  // 2. Sitting in place via move refreshes cached zones while keeping meeting-consejo.
  privateZoneCalls = 0;
  fakeNow += 250;
  speaker.send({
    type: 'move',
    x: meetingTp.x,
    north: meetingTp.north,
    angle: 0.25,
    sitting: true,
  });
  await takeMove(listener, speaker.welcome.self.id);
  assert.equal(privateZoneCalls, 1, 'sitting must refresh cached voice zones');

  // 3. Walking (move) out of meeting-consejo refreshes cached privateVoiceZone to null.
  const startX = meetingTp.x;
  const startN = meetingTp.north;
  const targetOutX = 161.2;
  const targetOutN = 61.2;
  const walkDist = Math.hypot(targetOutX - startX, targetOutN - startN);
  const steps = Math.max(1, Math.ceil(walkDist / 0.9));
  privateZoneCalls = 0;
  for (let i = 1; i <= steps; i += 1) {
    const nx = i === steps ? targetOutX : startX + ((targetOutX - startX) * i) / steps;
    const nn = i === steps ? targetOutN : startN + ((targetOutN - startN) * i) / steps;
    fakeNow += 250;
    speaker.send({ type: 'move', x: nx, north: nn, angle: 0 });
    await takeMove(listener, speaker.welcome.self.id);
  }
  assert.equal(privateZoneCalls, steps, 'each accepted move must refresh cached voice zones');
  observedSenderZones.length = 0;
  await sendVoiceAndSync();
  assert.equal(observedSenderZones.at(-1), null, 'walking out of meeting must clear private zone');

  // 4. Teleport to fiesta-concert spotlight podium immediately caches spotlightVoiceZone.
  spotlightZoneCalls = 0;
  observedSenderSpotlights.length = 0;
  fakeNow += 50;
  speaker.send({ type: 'teleport', targetType: 'spot', spotId: 'fiesta-concert' });
  await speaker.nextPacket('teleport');
  await listener.nextPacket('move');
  assert.equal(spotlightZoneCalls, 1, 'spotlight teleport must refresh spotlightVoiceZone');
  await sendVoiceAndSync();
  assert.equal(observedSenderSpotlights.at(-1), 'fiesta-concert');
  assert.equal(listener.binaryFrames.length, 1, 'spotlight podium must reach distant observer');

  // 5. Respawn (targetType: 'spawn') immediately clears spotlightVoiceZone.
  spotlightZoneCalls = 0;
  observedSenderSpotlights.length = 0;
  fakeNow += 50;
  speaker.send({ type: 'teleport', targetType: 'spawn' });
  await speaker.nextPacket('teleport');
  await listener.nextPacket('move');
  assert.equal(spotlightZoneCalls, 1, 'respawn must refresh spotlightVoiceZone');
  await sendVoiceAndSync();
  assert.equal(observedSenderSpotlights.at(-1), null, 'respawn must clear spotlightVoiceZone');

  // 6. Transit warp, ride, and disembark each refresh cached voice zones.
  const trolley = getTransitVehicle('trolley-red');
  assert.ok(trolley && trolley.platforms.length >= 2, 'expected trolley with >= 2 platforms');
  const [platA, platB] = trolley.platforms;

  fakeNow += 50;
  speaker.send({ type: 'teleport', targetType: 'transit', platformId: platA.id });
  await speaker.nextPacket('teleport');
  await listener.nextPacket('move');

  privateZoneCalls = 0;
  fakeNow += 250;
  speaker.send({
    type: 'transit',
    mode: 'warp',
    lineId: 'trolley',
    x: platB.x,
    north: platB.north,
    floor: platB.floor,
    angle: 0,
  });
  await speaker.nextPacket('position');
  await takeMove(listener, speaker.welcome.self.id);
  assert.equal(privateZoneCalls, 1, 'transit warp must refresh cached voice zones');

  const cable = getTransitVehicle('teleferico-norte-0');
  assert.ok(cable && cable.platforms.length >= 1, 'expected teleferico-norte-0 with platform');
  const cableStart = cable.platforms[0];
  fakeNow += 50;
  speaker.send({ type: 'teleport', targetType: 'transit', platformId: cableStart.id });
  await speaker.nextPacket('teleport');
  await listener.nextPacket('move');

  fakeNow += 250;
  speaker.send({ type: 'transit', mode: 'board', vehicle: cable.id });
  privateZoneCalls = 0;
  fakeNow += 250;
  const [rx, rn, rf] = cable.sampler.getPointAt(0.003);
  speaker.send({
    type: 'transit',
    mode: 'ride',
    x: rx,
    north: rn,
    floor: rf + CABLE_CABIN_OFFSET_Y,
    angle: 0.25,
  });
  await takeMove(listener, speaker.welcome.self.id);
  assert.equal(privateZoneCalls, 1, 'transit ride must refresh cached voice zones');

  privateZoneCalls = 0;
  fakeNow += 250;
  speaker.send({
    type: 'transit',
    mode: 'disembark',
    x: cableStart.x,
    north: cableStart.north,
    floor: cableStart.floor,
    angle: 0,
  });
  await speaker.nextPacket('position');
  await takeMove(listener, speaker.welcome.self.id);
  assert.equal(privateZoneCalls, 1, 'transit disembark must refresh cached voice zones');

  speaker.ws.terminate();
  listener.ws.terminate();
});

test('relayVoice shares one immutable 357-byte Buffer per quantized attenuated volume and clears cache across frames', async (t) => {
  let fakeNow = 900_000;
  t.mock.method(performance, 'now', () => fakeNow);

  const sentVoiceBuffers = [];
  const origSend = WebSocket.prototype.send;
  t.mock.method(WebSocket.prototype, 'send', function mockSend(data, ...rest) {
    if (Buffer.isBuffer(data) && data.length === VOICE_HEADER_BYTES + VOICE_SAMPLES) {
      sentVoiceBuffers.push({ socket: this, buffer: data, volume: data[VOICE_ID_BYTES] });
    }
    return origSend.call(this, data, ...rest);
  });

  const { origin } = await startRoomServer(t, { maxPlayersPerIp: 6, maxConnectionsPerIp: 8 });

  const speaker = await joinRoomClient(t, origin, 'Sol');
  const listenerA = await joinRoomClient(t, origin, 'Luna');
  const listenerB = await joinRoomClient(t, origin, 'Milo');
  const listenerC = await joinRoomClient(t, origin, 'Nora');
  await speaker.nextPacket('join');
  await speaker.nextPacket('join');
  await speaker.nextPacket('join');

  // Walk speaker, listenerA, listenerB, listenerC to deterministic positions on the main plaza:
  // listenerA and listenerB share the exact same attenuated distance (6.0 m), while listenerC is at 9.0 m.
  const poses = new Map([
    [speaker, { ...speaker.welcome.self }],
    [listenerA, { ...listenerA.welcome.self }],
    [listenerB, { ...listenerB.welcome.self }],
    [listenerC, { ...listenerC.welcome.self }],
  ]);
  const walkTo = async (client, observer, targetX, targetNorth) => {
    const cur = poses.get(client);
    const dist = Math.hypot(targetX - cur.x, targetNorth - cur.north);
    const steps = Math.max(1, Math.ceil(dist / 0.9));
    for (let i = 1; i <= steps; i += 1) {
      const nx = i === steps ? targetX : cur.x + ((targetX - cur.x) * i) / steps;
      const nn = i === steps ? targetNorth : cur.north + ((targetNorth - cur.north) * i) / steps;
      fakeNow += 250;
      client.send({ type: 'move', x: nx, north: nn, angle: 0 });
      const mv = await takeMove(observer, client.welcome.self.id);
      poses.set(client, { x: mv.x, north: mv.north, floor: mv.floor });
    }
  };

  const base = speaker.welcome.self;
  await walkTo(listenerA, speaker, base.x, base.north + 6.0);
  await walkTo(listenerB, speaker, base.x, base.north - 6.0);
  await walkTo(listenerC, speaker, base.x, base.north + 9.0);

  const volShared = voiceVolume(
    poses.get(speaker),
    poses.get(listenerA),
    poses.get(speaker).floor - poses.get(listenerA).floor,
  );
  const volB = voiceVolume(
    poses.get(speaker),
    poses.get(listenerB),
    poses.get(speaker).floor - poses.get(listenerB).floor,
  );
  const volDistinct = voiceVolume(
    poses.get(speaker),
    poses.get(listenerC),
    poses.get(speaker).floor - poses.get(listenerC).floor,
  );
  assert.ok(
    volShared > 0 && volShared < 255,
    `expected attenuated shared volume, got ${volShared}`,
  );
  assert.equal(volB, volShared, 'listenerA and listenerB must share the same quantized volume');
  assert.ok(
    volDistinct > 0 && volDistinct < 255 && volDistinct !== volShared,
    `expected distinct attenuated volume for listenerC, got ${volDistinct} vs ${volShared}`,
  );

  fakeNow += 300;
  speaker.send({ type: 'mic', enabled: true });
  await listenerA.nextPacket('voice');

  // Frame 1: two listeners at volShared must receive the exact same Buffer instance.
  sentVoiceBuffers.length = 0;
  const payload1 = Buffer.alloc(VOICE_SAMPLES, 0x41);
  fakeNow += VOICE_FRAME_MS;
  speaker.ws.send(payload1);
  fakeNow += 500;
  speaker.send({ type: 'chat', text: 'frame-1-barrier' });
  await Promise.all([
    listenerA.nextPacket('chat'),
    listenerB.nextPacket('chat'),
    listenerC.nextPacket('chat'),
  ]);

  assert.equal(sentVoiceBuffers.length, 3, 'expected 3 listener deliveries for frame 1');
  const frame1Shared = sentVoiceBuffers.filter((e) => e.volume === volShared);
  const frame1Distinct = sentVoiceBuffers.filter((e) => e.volume === volDistinct);
  assert.equal(frame1Shared.length, 2);
  assert.equal(frame1Distinct.length, 1);
  assert.strictEqual(
    frame1Shared[0].buffer,
    frame1Shared[1].buffer,
    'attenuated listeners with the same quantized volume must share one 357-byte Buffer',
  );
  assert.notStrictEqual(
    frame1Shared[0].buffer,
    frame1Distinct[0].buffer,
    'listeners with different quantized volumes must receive distinct Buffers',
  );
  const frame1Buf = frame1Shared[0].buffer;

  // Frame 2: cache must be cleared between frames so a new immutable Buffer is allocated.
  sentVoiceBuffers.length = 0;
  const payload2 = Buffer.alloc(VOICE_SAMPLES, 0x52);
  fakeNow += VOICE_FRAME_MS;
  speaker.ws.send(payload2);
  fakeNow += 500;
  speaker.send({ type: 'chat', text: 'frame-2-barrier' });
  await Promise.all([
    listenerA.nextPacket('chat'),
    listenerB.nextPacket('chat'),
    listenerC.nextPacket('chat'),
  ]);

  const frame2Shared = sentVoiceBuffers.filter((e) => e.volume === volShared);
  assert.equal(frame2Shared.length, 2);
  assert.strictEqual(
    frame2Shared[0].buffer,
    frame2Shared[1].buffer,
    'frame 2 listeners with the same volume must share one Buffer',
  );
  assert.notStrictEqual(
    frame2Shared[0].buffer,
    frame1Buf,
    'frame 2 must allocate a new Buffer rather than reusing or mutating frame 1',
  );
  assert.equal(
    frame1Buf[VOICE_HEADER_BYTES],
    0x41,
    'frame 1 Buffer must remain immutable after subsequent frames',
  );
  assert.equal(frame2Shared[0].buffer[VOICE_HEADER_BYTES], 0x52);

  for (const client of [speaker, listenerA, listenerB, listenerC]) {
    client.ws.terminate();
  }
});

test('emote handler broadcasts curated chat reaction emojis, rejects unapproved strings, and enforces 1000 ms cooldown', async (t) => {
  const { origin } = await startRoomServer(t);
  const a = await joinRoomClient(t, origin, 'Alma');
  const b = await joinRoomClient(t, origin, 'Beto');
  await a.nextPacket('join');

  // Unapproved emojis, unknown strings, empty strings, and non-strings are dropped.
  a.send({ type: 'emote', emote: '🦄' });
  a.send({ type: 'emote', emote: 'unknown-emote' });
  a.send({ type: 'emote', emote: '' });
  a.send({ type: 'emote', emote: 123 });

  // Curated emoji from CHAT_REACTION_EMOJIS is accepted and broadcast.
  const firstEmoji = CHAT_REACTION_EMOJIS.find((item) => item.emoji === '🔥')?.emoji ?? '🔥';
  a.send({ type: 'emote', emote: firstEmoji });
  const emojiA = await a.nextPacket('emote');
  const emojiB = await b.nextPacket('emote');
  assert.deepEqual(emojiA, { type: 'emote', id: a.welcome.self.id, emote: firstEmoji });
  assert.deepEqual(emojiB, { type: 'emote', id: a.welcome.self.id, emote: firstEmoji });

  // Rapid follow-up within EMOTE_INTERVAL (1000 ms) is rate-limited for both emojis and named emotes.
  a.send({ type: 'emote', emote: '🌮' });
  a.send({ type: 'emote', emote: 'wave' });
  b.send({ type: 'emote', emote: '✨' });
  const peerEmojiA = await a.nextPacket('emote');
  const peerEmojiB = await b.nextPacket('emote');
  assert.deepEqual(peerEmojiA, { type: 'emote', id: b.welcome.self.id, emote: '✨' });
  assert.deepEqual(peerEmojiB, { type: 'emote', id: b.welcome.self.id, emote: '✨' });
  assert.equal(
    b.inbox.filter((packet) => packet.type === 'emote').length,
    0,
    'rate-limited emoji and named emotes must not be broadcast',
  );

  // After 1000 ms cooldown, the original peer can send another curated emoji.
  await delay(1050);
  a.send({ type: 'emote', emote: '🌮' });
  const nextEmojiB = await b.nextPacket('emote');
  assert.deepEqual(nextEmojiB, { type: 'emote', id: a.welcome.self.id, emote: '🌮' });
});

test('overhead emoji reactions render in .avatar-reaction above active chat bubbles without overwriting chat text', () => {
  const previousDocument = globalThis.document;
  const appended = [];
  const createMockElement = (tag) => {
    const attrs = new Map();
    const styles = new Map();
    const children = [];
    const el = {
      tagName: tag.toUpperCase(),
      className: '',
      textContent: '',
      hidden: false,
      offsetHeight: 36,
      dataset: {},
      style: {
        transform: '',
        opacity: '',
        setProperty(name, value) {
          styles.set(name, String(value));
        },
        getPropertyValue(name) {
          return styles.get(name) ?? '';
        },
      },
      setAttribute(name, value) {
        attrs.set(name, String(value));
      },
      getAttribute(name) {
        return attrs.get(name) ?? null;
      },
      append(...nodes) {
        children.push(...nodes);
      },
      remove() {
        el.removed = true;
      },
      removed: false,
      children,
    };
    return el;
  };

  globalThis.document = {
    createElement: createMockElement,
    createElementNS: (_ns, tag) => createMockElement(tag),
  };

  const namesContainer = {
    append(...nodes) {
      appended.push(...nodes);
    },
  };

  const parseTranslateY = (transform) => {
    const match = /translate3d\(-?\d+px,(-?\d+)px,0\)/.exec(transform);
    return match ? Number(match[1]) : NaN;
  };

  try {
    const scene = new Scene();
    const camera = new PerspectiveCamera(65, 16 / 9, 0.1, 500);
    camera.position.set(0, 2.0, -4);
    camera.lookAt(0, 1.5, -10);
    camera.updateMatrixWorld();
    camera.updateProjectionMatrix();

    const sys = createCharacterSystem(scene, namesContainer, { initialCapacity: 2 });
    const actor = sys.add({
      id: 'peer-1',
      name: 'Alma',
      color: '#ff9238',
      x: 0,
      north: 10,
      floor: 0,
      angle: 0,
    });

    // Show a chat bubble, then trigger a curated emoji reaction.
    sys.showBubble('peer-1', 'Meet at the plaza!');
    sys.triggerEmote('peer-1', '🔥');

    // Curated emoji must not overwrite chat bubble text or trigger a named body animation.
    assert.equal(actor.bubble.textContent, 'Meet at the plaza!');
    assert.equal(actor.bubble.className, 'avatar-bubble');
    assert.equal(actor.activeEmote, null);
    assert.ok(actor.reaction, 'expected dedicated .avatar-reaction element');
    assert.equal(actor.reaction.className, 'avatar-reaction');
    assert.equal(actor.reaction.textContent, '🔥');

    sys.animate(camera, 1280, 720, 0.016, false);
    assert.equal(actor.bubble.hidden, false);
    assert.equal(actor.reaction.hidden, false);

    const bubbleY = parseTranslateY(actor.bubble.style.transform);
    const reactionY = parseTranslateY(actor.reaction.style.transform);
    assert.ok(Number.isFinite(bubbleY), `expected finite bubbleY, got ${bubbleY}`);
    assert.ok(Number.isFinite(reactionY), `expected finite reactionY, got ${reactionY}`);
    assert.ok(
      reactionY < bubbleY,
      `expected .avatar-reaction (${reactionY}) to float strictly above .avatar-bubble (${bubbleY})`,
    );

    // Reduced motion keeps the reaction anchored above the chat bubble without float-up drift.
    actor.reactionStartedAt = performance.now() - 1500;
    sys.animate(camera, 1280, 720, 0.016, true);
    const reducedY = parseTranslateY(actor.reaction.style.transform);
    sys.animate(camera, 1280, 720, 0.016, false);
    const floatedY = parseTranslateY(actor.reaction.style.transform);
    assert.ok(
      floatedY < reducedY,
      `expected animated reaction (${floatedY}) to float higher than reducedMotion (${reducedY})`,
    );

    // Named emotes trigger body animations while still preserving the chat bubble.
    sys.triggerEmote('peer-1', 'wave');
    assert.equal(actor.activeEmote, 'wave');
    assert.equal(actor.bubble.textContent, 'Meet at the plaza!');
    assert.equal(actor.reaction.textContent, '👋');

    // Off-screen / culled avatar hides .avatar-reaction.
    camera.position.set(0, 2.0, -4);
    camera.lookAt(0, 1.5, 20);
    camera.updateMatrixWorld();
    sys.animate(camera, 1280, 720, 0.016, false);
    assert.equal(actor.reaction.hidden, true);

    // remove() cleans up .avatar-reaction.
    const reactionEl = actor.reaction;
    sys.remove('peer-1');
    assert.equal(reactionEl.removed, true);

    // Standalone createCharacter also preserves chat bubble beside .avatar-reaction and cleans up on dispose().
    camera.lookAt(0, 1.5, -10);
    camera.updateMatrixWorld();
    const localChar = createCharacter(scene, namesContainer, {
      id: 'local-1',
      name: 'Miguel',
      color: '#44aaff',
      x: 0,
      north: 10,
      floor: 0,
      angle: 0,
    });
    localChar.showBubble('Hola!');
    localChar.triggerEmote('🌮');
    localChar.animate(camera, 1280, 720, 0.016, false);
    const localBubble = appended.findLast((el) => el.className === 'avatar-bubble');
    const localReaction = appended.findLast((el) => el.className === 'avatar-reaction');
    assert.equal(localBubble?.textContent, 'Hola!');
    assert.equal(localReaction?.textContent, '🌮');
    assert.equal(localReaction?.hidden, false);
    assert.ok(
      parseTranslateY(localReaction.style.transform) < parseTranslateY(localBubble.style.transform),
    );
    localChar.dispose();
    assert.equal(localReaction.removed, true);
    sys.dispose();
  } finally {
    if (previousDocument === undefined) {
      delete globalThis.document;
    } else {
      globalThis.document = previousDocument;
    }
  }
});

test('server clears mic and speaking on AFK or Away and suppresses voice frames and captions until active', async (t) => {
  const { origin } = await startRoomServer(t);
  const speaker = await joinRoomClient(t, origin, 'Marisol');
  const listener = await joinRoomClient(t, origin, 'Mateo');
  await speaker.nextPacket('join');

  // Enable mic and speaking on speaker
  speaker.send({ type: 'mic', enabled: true });
  const micOn = await listener.nextPacket('voice');
  assert.equal(micOn.id, speaker.welcome.self.id);
  assert.equal(micOn.mic, true);
  speaker.send({ type: 'speaking', speaking: true });
  const speakingOn = await listener.nextPacket('voice');
  assert.equal(speakingOn.speaking, true);

  // Transition to AFK clears mic & speaking and broadcasts voice update
  speaker.send({ type: 'status', afk: true });
  const afkStatus = await listener.nextPacket('status');
  assert.equal(afkStatus.afk, true);
  const afkVoiceOff = await listener.nextPacket('voice');
  assert.deepEqual(afkVoiceOff, {
    type: 'voice',
    id: speaker.welcome.self.id,
    mic: false,
    speaking: false,
  });

  // Even if a client sends mic: true while AFK, server rejects it with mic: false and suppresses relay
  speaker.send({ type: 'mic', enabled: true });
  const afkRejectedVoice = await listener.nextPacket('voice');
  assert.deepEqual(afkRejectedVoice, {
    type: 'voice',
    id: speaker.welcome.self.id,
    mic: false,
    speaking: false,
  });
  const heardWhileAfk = [];
  const onBinary = (data, isBinary) => {
    if (isBinary) heardWhileAfk.push(data);
  };
  listener.ws.on('message', onBinary);
  speaker.ws.send(Buffer.alloc(VOICE_SAMPLES, 0x41));
  speaker.send({ type: 'voice_caption', text: 'Should be suppressed while AFK', isFinal: true });
  await delay(80);
  assert.equal(heardWhileAfk.length, 0, 'voice frames must be suppressed while AFK');
  assert.equal(
    listener.inbox.filter((m) => m.type === 'voice_caption').length,
    0,
    'voice captions must be suppressed while AFK',
  );

  // Returning from AFK keeps mic muted until explicit unmute; re-enabling while Active restores relay
  speaker.send({ type: 'status', afk: false });
  const activeAgain = await listener.nextPacket('status');
  assert.equal(activeAgain.afk, false);

  speaker.send({ type: 'mic', enabled: true });
  await listener.nextPacket('voice');
  speaker.ws.send(Buffer.alloc(VOICE_SAMPLES, 0x42));
  speaker.send({ type: 'voice_caption', text: 'Back and audible', isFinal: true });
  const captionActive = await listener.nextPacket('voice_caption');
  assert.equal(captionActive.text, 'Back and audible');
  await delay(60);
  assert.ok(heardWhileAfk.length >= 1, 'voice frames should relay once active and unmuted');

  // Use a fresh speaker to verify Away clears mic & speaking and suppresses relay without hitting mic burst limits
  const awaySpeaker = await joinRoomClient(t, origin, 'Elena');
  await listener.nextPacket('join');
  const beforeAwayCount = heardWhileAfk.length;
  awaySpeaker.send({ type: 'mic', enabled: true });
  await listener.nextPacket('voice');
  awaySpeaker.send({ type: 'speaking', speaking: true });
  await listener.nextPacket('voice');
  awaySpeaker.send({ type: 'status', status: 'away', afk: false });
  const awayStatus = await listener.nextPacket('status');
  assert.equal(awayStatus.status, 'away');
  const awayVoiceOff = await listener.nextPacket('voice');
  assert.deepEqual(awayVoiceOff, {
    type: 'voice',
    id: awaySpeaker.welcome.self.id,
    mic: false,
    speaking: false,
  });

  // Even if mic: true is sent while Away, relayVoice and handleVoiceCaption suppress output
  awaySpeaker.send({ type: 'mic', enabled: true });
  await listener.nextPacket('voice');
  awaySpeaker.ws.send(Buffer.alloc(VOICE_SAMPLES, 0x43));
  awaySpeaker.send({
    type: 'voice_caption',
    text: 'Should be suppressed while Away',
    isFinal: true,
  });
  await delay(80);
  assert.equal(heardWhileAfk.length, beforeAwayCount, 'voice frames must be suppressed while Away');
  assert.equal(
    listener.inbox.filter((m) => m.type === 'voice_caption' && m.text.includes('Away')).length,
    0,
    'voice captions must be suppressed while Away',
  );
  listener.ws.off('message', onBinary);
});

test('analytically slid trajectories along rotated OBBs pass server resolveMoveFloor without position corrections', async (t) => {
  const [spawnX, spawnN] = spawns[0];
  const spawnFloor = floorAt(spawnX, spawnN, 0) ?? 0;
  const c = Math.SQRT1_2;
  const s = Math.SQRT1_2;
  // Place a 45-degree rotated OBB immediately ahead of spawn[0] so oblique steps contact and slide along it
  const nx = -s;
  const nn = c;
  const tx = c;
  const tn = s;
  const obbCenterX = spawnX - nx * (0.5 + 0.33 + 0.01);
  const obbCenterN = spawnN - nn * (0.5 + 0.33 + 0.01);
  const nav = createNavigation({
    walks: [['SlideArena', spawnX - 20, spawnX + 20, spawnN - 20, spawnN + 20, spawnFloor]],
    quads: [],
    obbs: [[obbCenterX, obbCenterN, 6, 0.5, c, s, spawnFloor - 1, spawnFloor + 3]],
  });

  const { origin } = await startRoomServer(t, { moveFloor: nav.moveFloor });
  const slider = await joinRoomClient(t, origin, 'Slider');
  const observer = await joinRoomClient(t, origin, 'Observer');
  await slider.nextPacket('join');

  let { x, north, floor } = slider.welcome.self;
  const dx = (-nx + tx) * Math.SQRT1_2;
  const dn = (-nn + tn) * Math.SQRT1_2;
  const angle = Math.atan2(dx, dn);
  const stepDt = 0.055;
  const stepDist = stepDt * RUN_SPEED;

  // Confirm direct step is blocked by the rotated OBB
  assert.equal(
    nav.moveFloor(x, north, x + dx * stepDist, north + dn * stepDist, floor),
    undefined,
    'direct oblique step into rotated OBB must be blocked',
  );

  let totalTan = 0;
  for (let i = 0; i < 6; i++) {
    const res = nav.resolveSlidingStep(x, north, floor, angle, stepDist);
    assert.ok(res, `slid step ${i} must succeed along rotated OBB`);
    totalTan += (res.x - x) * tx + (res.north - north) * tn;
    x = res.x;
    north = res.north;
    floor = res.floor;

    slider.send({ type: 'move', x, north, angle });
    const received = await takeMove(observer, slider.welcome.self.id);
    assert.equal(received.id, slider.welcome.self.id);
    assert.ok(
      Math.abs(received.x - quantizeMoveCoord(x)) < 1e-6,
      `server broadcast x mismatch on slid step ${i}`,
    );
    assert.ok(
      Math.abs(received.north - quantizeMoveCoord(north)) < 1e-6,
      `server broadcast north mismatch on slid step ${i}`,
    );
    if (i < 5) await delay(60);
  }

  assert.ok(
    totalTan > 0.8,
    `expected meaningful tangential slide along rotated OBB, got ${totalTan}`,
  );
  const corrections = slider.inbox.filter((m) => m.type === 'position');
  assert.equal(
    corrections.length,
    0,
    `expected zero server position corrections on slid trajectory, got ${corrections.length}`,
  );
});

test('60Hz-to-55ms quantized wall slides on rotated OBBs, angled quads, and spawn walks accept without position corrections', async (t) => {
  let fakeNow = 90_000;
  t.mock.method(performance, 'now', () => fakeNow);

  const [spawnX, spawnN] = spawns[0];
  const spawnFloor = floorAt(spawnX, spawnN, 0) ?? 0;

  // 1. 60Hz-to-55ms quantized wall slide along a rotated OBB
  {
    const c = Math.SQRT1_2;
    const s = Math.SQRT1_2;
    const nx = -s;
    const nn = c;
    const tx = c;
    const tn = s;
    const obbCenterX = spawnX - nx * (0.5 + 0.33 + 0.01);
    const obbCenterN = spawnN - nn * (0.5 + 0.33 + 0.01);
    const nav = createNavigation({
      walks: [['SlideArena', spawnX - 20, spawnX + 20, spawnN - 20, spawnN + 20, spawnFloor]],
      quads: [],
      obbs: [[obbCenterX, obbCenterN, 6, 0.5, c, s, spawnFloor - 1, spawnFloor + 3]],
    });

    const { origin } = await startRoomServer(t, {
      moveFlushIntervalMs: 5,
      moveFloor: nav.moveFloor,
      floorAt: nav.floorAt,
      canStand: nav.canStand,
      resolveSlidingStep: nav.resolveSlidingStep,
    });
    const slider = await joinRoomClient(t, origin, 'QuantObbSlider');
    const observer = await joinRoomClient(t, origin, 'QuantObbObserver');
    await slider.nextPacket('join');

    let { x, north, floor } = slider.welcome.self;
    const dx = (-nx + tx) * Math.SQRT1_2;
    const dn = (-nn + tn) * Math.SQRT1_2;
    const angle = Math.atan2(dx, dn);
    const dt = 1 / 60;
    let accum = 0;
    let sent = 0;
    for (let frame = 0; frame < 45; frame++) {
      const res = nav.resolveSlidingStep(x, north, floor, angle, RUN_SPEED * dt);
      assert.ok(res, `60Hz OBB frame ${frame} must not stall`);
      x = res.x;
      north = res.north;
      floor = res.floor;
      accum += dt;
      if (accum >= 0.055) {
        accum -= 0.055;
        fakeNow += 55;
        const qx = quantizeMoveCoord(x);
        const qn = quantizeMoveCoord(north);
        slider.send({ type: 'move', x: qx, north: qn, angle: quantizeMoveCoord(angle) });
        const received = await takeMove(observer, slider.welcome.self.id);
        assert.ok(Math.abs(received.x - qx) < 1e-6);
        assert.ok(Math.abs(received.north - qn) < 1e-6);
        sent += 1;
      }
    }
    assert.ok(sent >= 10, `expected >=10 quantized OBB slide packets, sent ${sent}`);
    assert.equal(
      slider.inbox.filter((m) => m.type === 'position').length,
      0,
      'quantized 60Hz/55ms rotated OBB slide must trigger zero position corrections',
    );
  }

  // 2. 60Hz-to-55ms quantized wall slide along an angled quad edge
  {
    const c = Math.SQRT1_2;
    const s = Math.SQRT1_2;
    const hw = 5;
    const hl = 10;
    // Rotate a 10x20 quad by 45 degrees centered near spawn[0] so spawn[0] is near one angled edge
    const edgeNx = -s;
    const edgeNn = c;
    const edgeTx = c;
    const edgeTn = s;
    const centerX = spawnX + edgeNx * (hw - 0.36);
    const centerN = spawnN + edgeNn * (hw - 0.36);
    const pt = (u, v) => [centerX + edgeTx * u + edgeNx * v, centerN + edgeTn * u + edgeNn * v];
    const [ax, ay] = pt(-hl, -hw);
    const [bx, by] = pt(hl, -hw);
    const [cx, cy] = pt(hl, hw);
    const [dxQ, dyQ] = pt(-hl, hw);
    const nav = createNavigation({
      walks: [],
      quads: [['AngledPlaza', ax, ay, bx, by, cx, cy, dxQ, dyQ, spawnFloor]],
      obbs: [],
    });

    const { origin } = await startRoomServer(t, {
      moveFlushIntervalMs: 5,
      moveFloor: nav.moveFloor,
      floorAt: nav.floorAt,
      canStand: nav.canStand,
      resolveSlidingStep: nav.resolveSlidingStep,
    });
    const slider = await joinRoomClient(t, origin, 'QuantQuadSlider');
    const observer = await joinRoomClient(t, origin, 'QuantQuadObserver');
    await slider.nextPacket('join');

    let { x, north, floor } = slider.welcome.self;
    const dx = (-edgeNx + edgeTx) * Math.SQRT1_2;
    const dn = (-edgeNn + edgeTn) * Math.SQRT1_2;
    const angle = Math.atan2(dx, dn);
    const dt = 1 / 60;
    let accum = 0;
    let sent = 0;
    for (let frame = 0; frame < 45; frame++) {
      const res = nav.resolveSlidingStep(x, north, floor, angle, RUN_SPEED * dt);
      assert.ok(res, `60Hz angled quad frame ${frame} must not stall`);
      x = res.x;
      north = res.north;
      floor = res.floor;
      accum += dt;
      if (accum >= 0.055) {
        accum -= 0.055;
        fakeNow += 55;
        const qx = quantizeMoveCoord(x);
        const qn = quantizeMoveCoord(north);
        slider.send({ type: 'move', x: qx, north: qn, angle: quantizeMoveCoord(angle) });
        const received = await takeMove(observer, slider.welcome.self.id);
        assert.ok(Math.abs(received.x - qx) < 1e-6);
        assert.ok(Math.abs(received.north - qn) < 1e-6);
        sent += 1;
      }
    }
    assert.ok(sent >= 10, `expected >=10 quantized quad slide packets, sent ${sent}`);
    assert.equal(
      slider.inbox.filter((m) => m.type === 'position').length,
      0,
      'quantized 60Hz/55ms angled quad slide must trigger zero position corrections',
    );
  }

  // 3. Normal 60Hz/55ms quantized spawn walk on production district.json
  {
    const { origin } = await startRoomServer(t, { moveFlushIntervalMs: 5 });
    const walker = await joinRoomClient(t, origin, 'SpawnWalker');
    const observer = await joinRoomClient(t, origin, 'SpawnObserver');
    await walker.nextPacket('join');

    let { x, north, floor } = walker.welcome.self;
    const angle = 0.4;
    const dt = 1 / 60;
    let accum = 0;
    let sent = 0;
    for (let frame = 0; frame < 60; frame++) {
      const res = resolveSlidingStep(x, north, floor, angle, RUN_SPEED * dt);
      if (!res) break;
      x = res.x;
      north = res.north;
      floor = res.floor;
      accum += dt;
      if (accum >= 0.055) {
        accum -= 0.055;
        fakeNow += 55;
        const qx = quantizeMoveCoord(x);
        const qn = quantizeMoveCoord(north);
        walker.send({ type: 'move', x: qx, north: qn, angle: quantizeMoveCoord(angle) });
        const received = await takeMove(observer, walker.welcome.self.id);
        assert.ok(Math.abs(received.x - qx) < 1e-6);
        assert.ok(Math.abs(received.north - qn) < 1e-6);
        sent += 1;
      }
    }
    assert.ok(sent >= 15, `expected >=15 spawn walk packets, sent ${sent}`);
    assert.equal(
      walker.inbox.filter((m) => m.type === 'position').length,
      0,
      'normal quantized 60Hz/55ms spawn walk must trigger zero position corrections',
    );
  }
});

test('server slide-chord fallback accepts tight corner turns, deducts real path length, and rejects wall clips, void jumps, credit overruns, and flood bypasses', async (t) => {
  let fakeNow = 120_000;
  t.mock.method(performance, 'now', () => fakeNow);

  const [spawnX, spawnN] = spawns[0];
  const spawnFloor = floorAt(spawnX, spawnN, 0) ?? 0;

  // Build an arena with a solid pillar box corner near spawn[0] and a void gap to the south.
  // Box [spawnX + 0.38, spawnX + 1.8, spawnN + 0.05, spawnN + 0.40] expanded by PLAYER_RADIUS (0.33)
  // occupies x in [spawnX + 0.05, spawnX + 2.13], north in [spawnN - 0.28, spawnN + 0.73].
  // Spawn (spawnX, spawnN) is standable immediately west of the box.
  const nav = createNavigation({
    walks: [
      ['MainPad', spawnX - 5, spawnX + 5, spawnN - 1, spawnN + 5, spawnFloor],
      ['FarPad', spawnX - 5, spawnX + 5, spawnN - 4, spawnN - 2.2, spawnFloor],
    ],
    quads: [],
    boxes: [
      [spawnX + 0.38, spawnX + 1.8, spawnN + 0.05, spawnN + 0.4, spawnFloor - 1, spawnFloor + 3],
    ],
    obbs: [],
  });

  let fallbackCalls = 0;
  const { origin } = await startRoomServer(t, {
    moveFlushIntervalMs: 5,
    moveFloor: nav.moveFloor,
    floorAt: nav.floorAt,
    canStand: nav.canStand,
    resolveSlidingStep: (...args) => {
      fallbackCalls += 1;
      return nav.resolveSlidingStep(...args);
    },
  });

  const actor = await joinRoomClient(t, origin, 'CornerActor');
  const observer = await joinRoomClient(t, origin, 'CornerObserver');
  await actor.nextPacket('join');

  // Corner target around the box at (spawnX + 0.30, spawnN + 0.78):
  // Straight chord (~0.836m) clips the box corner, while the corner path around
  // (spawnX, spawnN + 0.78) -> (spawnX + 0.30, spawnN + 0.78) is ~1.08m (<= MAX_CREDIT).
  const cornerX = quantizeMoveCoord(spawnX + 0.3);
  const cornerN = quantizeMoveCoord(spawnN + 0.78);
  assert.equal(
    nav.moveFloor(spawnX, spawnN, cornerX, cornerN, spawnFloor),
    undefined,
    'direct straight chord must clip the corner box',
  );
  assert.equal(nav.canStand(cornerX, cornerN, spawnFloor), true, 'corner target must be standable');

  fakeNow += MOVE_SEND_INTERVAL_MS;
  actor.send({ type: 'move', x: cornerX, north: cornerN, angle: 0.4 });
  const moved = await takeMove(observer, actor.welcome.self.id);
  assert.ok(Math.abs(moved.x - cornerX) < 1e-6);
  assert.ok(Math.abs(moved.north - cornerN) < 1e-6);
  assert.equal(
    actor.inbox.filter((m) => m.type === 'position').length,
    0,
    'valid corner-rounding slide within MAX_CREDIT must be accepted',
  );

  // Immediately after spending ~1.08m of MAX_CREDIT on the real corner path,
  // a follow-up move between (MAX_CREDIT - 1.08m) and (MAX_CREDIT - 0.836m) at the same timestamp
  // must fail credit check (proving real path length was deducted, not just the ~0.836m straight chord).
  const overCreditStep = MAX_CREDIT - 0.95;
  assert.ok(
    overCreditStep > MAX_CREDIT - 1.08 && overCreditStep < MAX_CREDIT - 0.836,
    'follow-up step must distinguish real path deduction (~1.08m) from straight chord (~0.836m)',
  );
  const overCreditX = quantizeMoveCoord(cornerX + overCreditStep);
  fallbackCalls = 0;
  actor.inbox.length = 0;
  actor.send({ type: 'move', x: overCreditX, north: cornerN, angle: 0.4 });
  const creditCorrection = await actor.nextPacket('position');
  assert.ok(Math.abs(creditCorrection.x - cornerX) < 1e-6);
  assert.equal(
    fallbackCalls,
    0,
    'credit-exceeding move must reject before invoking fallback slide validation',
  );

  // Refill credit and test anti-cheat rejections:
  // 1. Direct move attempting to clip through the solid box to a standable point on the far side
  //    (straight distance 1.10m <= MAX_CREDIT, but no connected path within credit)
  fakeNow += 500;
  const midWallX = quantizeMoveCoord(spawnX + 0.9);
  const midWallN = quantizeMoveCoord(spawnN + 0.78);
  actor.send({ type: 'move', x: midWallX, north: midWallN, angle: 0 });
  await takeMove(observer, actor.welcome.self.id);

  fakeNow += 500;
  actor.inbox.length = 0;
  const farSideN = quantizeMoveCoord(spawnN - 0.32);
  assert.ok(
    Math.hypot(0, farSideN - midWallN) <= MAX_CREDIT,
    'straight clip distance across box is within MAX_CREDIT',
  );
  assert.equal(nav.canStand(midWallX, farSideN, spawnFloor), true, 'far side of box is standable');
  assert.equal(
    nav.moveFloor(midWallX, midWallN, midWallX, farSideN, spawnFloor),
    undefined,
    'direct move through box must be blocked',
  );
  actor.send({ type: 'move', x: midWallX, north: farSideN, angle: Math.PI });
  const wallCorrection = await actor.nextPacket('position');
  assert.ok(Math.abs(wallCorrection.x - midWallX) < 1e-6);
  assert.ok(Math.abs(wallCorrection.north - midWallN) < 1e-6);

  // 2. Direct move attempting to jump across a void gap must trigger position correction
  fakeNow += 500;
  const edgeX = quantizeMoveCoord(spawnX);
  const edgeN = quantizeMoveCoord(spawnN + 0.78);
  actor.send({ type: 'move', x: edgeX, north: edgeN, angle: 0 });
  await takeMove(observer, actor.welcome.self.id);
  fakeNow += 500;
  actor.send({ type: 'move', x: edgeX, north: quantizeMoveCoord(spawnN), angle: Math.PI });
  await takeMove(observer, actor.welcome.self.id);
  fakeNow += 500;
  const southEdgeN = quantizeMoveCoord(spawnN - 0.65);
  actor.send({ type: 'move', x: edgeX, north: southEdgeN, angle: Math.PI });
  await takeMove(observer, actor.welcome.self.id);

  fakeNow += 500;
  actor.inbox.length = 0;
  // Void lies between spawnN - 1.0 and spawnN - 2.2; jump attempt to spawnN - 1.5 (inside void)
  actor.send({ type: 'move', x: edgeX, north: quantizeMoveCoord(spawnN - 1.5), angle: Math.PI });
  const voidCorrection = await actor.nextPacket('position');
  assert.ok(Math.abs(voidCorrection.north - southEdgeN) < 1e-6);

  // 3. Duplicate pose must never invoke fallback slide validation
  fakeNow += 500;
  fallbackCalls = 0;
  actor.send({ type: 'move', x: edgeX, north: southEdgeN, angle: Math.PI });
  actor.send({ type: 'chat', text: 'dup-check-barrier' });
  await observer.nextPacket('chat');
  assert.equal(fallbackCalls, 0, 'duplicate poses must not invoke fallback slide validation');
});

test('derived server movement credit accepts steady runs and 176ms-210ms frame hitches at 30Hz/60Hz/120Hz while rejecting teleports and sustained speed hacks', async (t) => {
  let fakeNow = 200_000;
  t.mock.method(performance, 'now', () => fakeNow);

  const [spawnX, spawnN] = spawns[0];
  const spawnFloor = floorAt(spawnX, spawnN, 0) ?? 0;

  // Wide unobstructed plaza around spawn[0] so straight-line runs exercise pure credit enforcement.
  const openNav = createNavigation({
    walks: [['OpenRunway', spawnX - 100, spawnX + 100, spawnN - 100, spawnN + 100, spawnFloor]],
    quads: [],
    boxes: [],
    obbs: [],
  });

  const { origin } = await startRoomServer(t, {
    moveFlushIntervalMs: 5,
    moveFloor: openNav.moveFloor,
    floorAt: openNav.floorAt,
    canStand: openNav.canStand,
    resolveSlidingStep: openNav.resolveSlidingStep,
  });

  const observer = await joinRoomClient(t, origin, 'HitchObserver');

  for (const hz of [30, 60, 120]) {
    const frameMs = 1000 / hz;
    // Test steady running (0ms hitch) plus hitches at 176ms, 180ms, 210ms, and a 300ms stall clamped to MAX_FRAME_STEP_SECONDS.
    for (const hitchMs of [0, 176, 180, 210, 300]) {
      const runner = await joinRoomClient(t, origin, `Runner-${hz}-${hitchMs}`);
      await observer.nextPacket('join');
      runner.inbox.length = 0;

      let { x, north, floor } = runner.welcome.self;
      let lastSentX = quantizeMoveCoord(x);
      let lastSentN = quantizeMoveCoord(north);
      const angle = 0;
      let simTime = fakeNow;
      let lastMove = simTime;
      let sent = 0;
      let hitchInjected = false;
      let hitchedPacketDistance = 0;

      const totalFrames = Math.round(hz * 1.2);
      for (let frame = 0; frame < totalFrames; frame++) {
        // Trigger the hitch right before a MOVE_SEND_INTERVAL_MS batch boundary so unsent displacement is maximized.
        const sinceLastSend = simTime - lastMove;
        const nearBatchBoundary =
          hitchMs > 0 &&
          !hitchInjected &&
          sent >= 4 &&
          sinceLastSend + frameMs >= MOVE_SEND_INTERVAL_MS;
        const rawDeltaMs = nearBatchBoundary ? hitchMs : frameMs;
        if (nearBatchBoundary) {
          hitchInjected = true;
        }

        simTime += rawDeltaMs;
        fakeNow = simTime;
        const dt = Math.min(rawDeltaMs / 1000, MAX_FRAME_STEP_SECONDS);
        const step = openNav.resolveSlidingStep(x, north, floor, angle, RUN_SPEED * dt);
        assert.ok(step, `expected unobstructed step at ${hz}Hz hitch=${hitchMs}ms frame=${frame}`);
        x = step.x;
        north = step.north;
        floor = step.floor;

        if (simTime - lastMove >= MOVE_SEND_INTERVAL_MS) {
          const qx = quantizeMoveCoord(x);
          const qn = quantizeMoveCoord(north);
          if (nearBatchBoundary) {
            hitchedPacketDistance = Math.hypot(qx - lastSentX, qn - lastSentN);
          }
          runner.send({ type: 'move', x: qx, north: qn, angle: quantizeMoveCoord(angle) });
          const received = await takeMove(observer, runner.welcome.self.id);
          assert.ok(Math.abs(received.x - qx) < 1e-6);
          assert.ok(Math.abs(received.north - qn) < 1e-6);
          lastSentX = qx;
          lastSentN = qn;
          lastMove = simTime;
          sent += 1;
        }
      }

      assert.ok(sent >= 10, `expected >=10 packets at ${hz}Hz hitch=${hitchMs}ms, got ${sent}`);
      if (hitchMs > 0) {
        assert.equal(hitchInjected, true, `expected hitch=${hitchMs}ms to be injected at ${hz}Hz`);
        assert.ok(
          hitchedPacketDistance <= MAX_CREDIT,
          `hitched packet distance ${hitchedPacketDistance} must fit within MAX_CREDIT ${MAX_CREDIT}`,
        );
      }
      if (hitchMs >= 210) {
        assert.ok(
          hitchedPacketDistance > 1.15,
          `expected ${hz}Hz ${hitchMs}ms hitch packet (${hitchedPacketDistance.toFixed(4)}m) to exceed old 1.15m cap`,
        );
      }
      assert.equal(
        runner.inbox.filter((m) => m.type === 'position').length,
        0,
        `${hz}Hz run with ${hitchMs}ms hitch must trigger zero server position corrections`,
      );
      await runner.close();
      await observer.nextPacket('leave');
    }
  }

  // Anti-cheat regression checks:
  // 1. Single-packet teleport exceeding MAX_CREDIT is rejected immediately.
  const cheater = await joinRoomClient(t, origin, 'SpeedCheater');
  await observer.nextPacket('join');
  cheater.inbox.length = 0;
  const startX = cheater.welcome.self.x;
  const startN = cheater.welcome.self.north;

  fakeNow += 500;
  cheater.send({
    type: 'move',
    x: quantizeMoveCoord(startX),
    north: quantizeMoveCoord(startN + MAX_CREDIT + 0.05),
    angle: 0,
  });
  const teleportCorrection = await cheater.nextPacket('position');
  assert.ok(Math.abs(teleportCorrection.north - startN) < 1e-6);

  // 2. Sustained speed hack faster than RUN_SPEED + CREDIT_SPEED_MARGIN drains credit and triggers correction.
  // Each 100ms step of 0.84m is well below MAX_CREDIT (1.431m) individually, so the first two steps
  // succeed while draining net 0.30m/step (0.84m - 0.54m refill) until the third step exhausts credit.
  fakeNow += 500;
  cheater.inbox.length = 0;
  let cheatN = startN;
  const stepMs = 100;
  const hackStepDist = ((RUN_SPEED + CREDIT_SPEED_MARGIN + 3.0) * stepMs) / 1000;
  assert.ok(hackStepDist < MAX_CREDIT, 'single speed-hack step must be below MAX_CREDIT');
  for (let i = 0; i < 2; i++) {
    fakeNow += stepMs;
    const nextN = quantizeMoveCoord(cheatN + hackStepDist);
    cheater.send({ type: 'move', x: quantizeMoveCoord(startX), north: nextN, angle: 0 });
    const received = await takeMove(observer, cheater.welcome.self.id);
    assert.ok(Math.abs(received.north - nextN) < 1e-6);
    cheatN = nextN;
  }
  fakeNow += stepMs;
  cheater.send({
    type: 'move',
    x: quantizeMoveCoord(startX),
    north: quantizeMoveCoord(cheatN + hackStepDist),
    angle: 0,
  });
  const speedHackCorrection = await cheater.nextPacket('position');
  assert.ok(
    Math.abs(speedHackCorrection.north - cheatN) < 1e-6,
    'sustained speed-hack packets above RUN_SPEED + CREDIT_SPEED_MARGIN must trigger a position correction',
  );
});

test('room relays dance active/inactive and confetti emotes, bypasses cooldown on dance stop, and cancels dance on movement', async (t) => {
  const { origin } = await startRoomServer(t);
  const dancer = await joinRoomClient(t, origin, 'Dancer');
  const observer = await joinRoomClient(t, origin, 'Observer');
  await dancer.nextPacket('join');
  observer.inbox.length = 0;

  // 1. Starting dance sets active: true and relays to peers
  dancer.send({ type: 'emote', emote: 'dance', active: true });
  const danceStart = await observer.nextPacket('emote');
  assert.equal(danceStart.id, dancer.welcome.self.id);
  assert.equal(danceStart.emote, 'dance');
  assert.equal(danceStart.active, true);

  // 2. Late joiner receives dancing: true in their welcome players snapshot
  const lateJoiner = await joinRoomClient(t, origin, 'LateJoiner');
  const dancerSnapshot = lateJoiner.welcome.players.find((p) => p.id === dancer.welcome.self.id);
  assert.ok(dancerSnapshot, 'late joiner should see dancer in welcome.players');
  assert.equal(dancerSnapshot.dancing, true);
  await dancer.nextPacket('join');
  await observer.nextPacket('join');
  observer.inbox.length = 0;

  // 3. Stopping dance immediately (within EMOTE_INTERVAL) bypasses cooldown and relays active: false
  dancer.send({ type: 'emote', emote: 'dance', active: false });
  const danceStop = await observer.nextPacket('emote');
  assert.equal(danceStop.id, dancer.welcome.self.id);
  assert.equal(danceStop.emote, 'dance');
  assert.equal(danceStop.active, false);

  // Wait past EMOTE_INTERVAL (1000ms) so next emote is allowed
  await new Promise((r) => setTimeout(r, 1050));
  observer.inbox.length = 0;

  // 4. Confetti emote relays to peers
  dancer.send({ type: 'emote', emote: 'confetti' });
  const confettiPacket = await observer.nextPacket('emote');
  assert.equal(confettiPacket.id, dancer.welcome.self.id);
  assert.equal(confettiPacket.emote, 'confetti');

  // Wait past EMOTE_INTERVAL, start dancing again, then move to verify server auto-cancels dance
  await new Promise((r) => setTimeout(r, 1050));
  observer.inbox.length = 0;
  dancer.send({ type: 'emote', emote: 'dance' });
  const danceAgain = await observer.nextPacket('emote');
  assert.equal(danceAgain.emote, 'dance');
  assert.equal(danceAgain.active, true);

  dancer.send({
    type: 'move',
    x: quantizeMoveCoord(dancer.welcome.self.x + 0.3),
    north: quantizeMoveCoord(dancer.welcome.self.north),
    angle: 0,
  });
  const danceAutoCancel = await observer.nextPacket('emote');
  assert.equal(danceAutoCancel.id, dancer.welcome.self.id);
  assert.equal(danceAutoCancel.emote, 'dance');
  assert.equal(danceAutoCancel.active, false);

  await lateJoiner.close();
});
