import assert from 'node:assert/strict';
import { once } from 'node:events';
import { performance } from 'node:perf_hooks';
import { test } from 'node:test';
import { WebSocket } from 'ws';
import { createCityServer } from '../server/index.js';
import { CABLE_CABIN_OFFSET_Y, getTransitVehicle } from '../shared/transit.js';
import { VOICE_HEADER_BYTES, VOICE_ID_BYTES, VOICE_SAMPLES, voiceVolume } from '../shared/voice.js';

async function start(t, port = 0, publicOrigin, options) {
  const { http, stop } = createCityServer(publicOrigin, options);
  http.listen(port, '127.0.0.1');
  await once(http, 'listening');
  t.after(() => { if (http.listening) return stop(); });
  return { origin: `http://127.0.0.1:${http.address().port}`, port: http.address().port, stop };
}

async function openRaw(origin, options = {}) {
  const wire = new WebSocket(origin.replace('http:', 'ws:') + '/room', { origin, ...options });
  await once(wire, 'open');
  return wire;
}

async function expectUpgradeStatus(origin, status, options = {}) {
  const wire = new WebSocket(origin.replace('http:', 'ws:') + '/room', { origin, ...options });
  const [error] = await once(wire, 'error');
  assert.match(error.message, new RegExp(`\\b${status}\\b`));
}

async function expectRejectedJoin(wire, name, expectedCode) {
  const inbox = [];
  wire.on('message', data => inbox.push(JSON.parse(data.toString())));
  const closed = once(wire, 'close');
  wire.send(JSON.stringify({ type: 'join', name }));
  const [code] = await closed;
  assert.equal(code, expectedCode);
  const errorPacket = inbox.find(packet => packet.type === 'error');
  assert.ok(errorPacket, 'expected an error packet before socket close');
  return errorPacket;
}

async function connect(origin, name, headers) {
  const wire = new WebSocket(origin.replace('http:', 'ws:') + '/room', { origin, ...headers });
  const inbox = [];
  const voiceFrames = [];
  wire.on('message', (data, binary) => {
    if (binary) voiceFrames.push(data);
    else inbox.push(JSON.parse(data.toString()));
  });
  await once(wire, 'open');
  const send = packet => wire.send(JSON.stringify(packet));
  async function take(type) {
    const signal = AbortSignal.timeout(2_000);
    for (;;) {
      const i = inbox.findIndex(packet => packet.type === type);
      if (i >= 0) return inbox.splice(i, 1)[0];
      await once(wire, 'message', { signal });
    }
  }
  send({ type: 'join', name });
  return { wire, inbox, voiceFrames, send, take, welcome: await take('welcome') };
}

test('visitors see live positions, do not receive old chat, and are removed on both exits', async t => {
  const { origin, stop, port } = await start(t);
  const a = await connect(origin, 'Alma');
  const aSelf = a.welcome.self;
  assert.equal(aSelf.floor, 0);
  assert.deepEqual(a.welcome.players, []);
  a.send({ type: 'chat', text: 'Only current visitors hear this.' });
  assert.equal((await a.take('chat')).text, 'Only current visitors hear this.');

  const b = await connect(origin, 'Beto');
  assert.deepEqual(b.welcome.players, [aSelf]);
  assert.deepEqual((await a.take('join')).player, b.welcome.self);
  a.send({ type: 'move', x: 0.25, north: aSelf.north + 0.2, floor: 12, angle: 0.9 });
  const moved = await b.take('move');
  assert.equal(moved.id, aSelf.id);
  assert.equal(moved.x, 0.25);
  assert.equal(moved.north, aSelf.north + 0.2);
  assert.equal(moved.floor, aSelf.floor, 'the room ignores a submitted elevation');
  a.send({ type: 'move', x: 0, north: 81, angle: 0 });
  const corrected = await a.take('position');
  assert.deepEqual(corrected, { type: 'position', x: moved.x, north: moved.north, floor: aSelf.floor });

  b.send({ type: 'chat', text: '<b>Viva</b>' });
  assert.equal((await a.take('chat')).text, '<b>Viva</b>');
  assert.equal((await b.take('chat')).text, '<b>Viva</b>', 'old chat was not replayed before live chat');

  const bClosed = once(b.wire, 'close');
  b.send({ type: 'leave' });
  assert.deepEqual(await a.take('leave'), { type: 'leave', id: b.welcome.self.id });
  await bClosed;

  const rejoined = await connect(origin, 'Beto');
  assert.notEqual(rejoined.welcome.self.id, b.welcome.self.id);
  assert.equal(rejoined.welcome.players.length, 1);
  await a.take('join');
  rejoined.wire.terminate();
  assert.equal((await a.take('leave')).id, rejoined.welcome.self.id);

  await stop();
  const again = await start(t, port);
  const reset = await connect(again.origin, 'Alma');
  assert.deepEqual(reset.welcome.players, []);
  reset.send({ type: 'chat', text: 'New process state.' });
  assert.equal((await reset.take('chat')).text, 'New process state.');
});

test('the room relays only valid microphone frames while enabled, never back to the speaker', async t => {
  const { origin } = await start(t);
  const a = await connect(origin, 'Sol');
  const b = await connect(origin, 'Luna');
  const { x, north, id } = a.welcome.self;
  const frame = Buffer.alloc(VOICE_SAMPLES, 0x91);
  async function sync() {
    // Both binary and position messages traverse the same ordered connection.
    a.send({ type: 'move', x, north, angle: 0 });
    await b.take('move');
  }

  a.wire.send(frame);
  await sync();
  assert.equal(b.voiceFrames.length, 0);

  a.send({ type: 'mic', enabled: true });
  a.wire.send(frame.subarray(1));
  a.wire.send(frame);
  await sync();
  assert.equal(b.voiceFrames.length, 1);
  const [heard] = b.voiceFrames;
  assert.equal(heard.toString('ascii', 0, VOICE_ID_BYTES), id);
  assert.equal(heard[VOICE_ID_BYTES], 255);
  assert.deepEqual(heard.subarray(VOICE_HEADER_BYTES), frame);
  assert.equal(a.voiceFrames.length, 0);

  a.send({ type: 'mic', enabled: false });
  a.wire.send(frame);
  await sync();
  assert.equal(b.voiceFrames.length, 1);
});

test('voice fades in three dimensions and is silent starting at 12 metres', () => {
  const a = { x: 0, north: 0 };
  assert.equal(voiceVolume(a, { x: 0, north: 3 }, 0), 255);
  assert.equal(voiceVolume(a, { x: 0, north: 6 }, 0), 170);
  assert.equal(voiceVolume(a, { x: 3, north: 4 }, 12), 0);
  assert.equal(voiceVolume(a, { x: 0, north: 12 }, 0), 0);
});

test('a foreign-origin page cannot join the loopback room', async t => {
  const { origin } = await start(t);
  const outsider = new WebSocket(origin.replace('http:', 'ws:') + '/room', { origin: 'https://example.com' });
  const [error] = await once(outsider, 'error');
  assert.match(error.message, /403/);
});

test('localhost and the loopback IP still lead to the same room', async t => {
  const { origin, port } = await start(t);
  const a = await connect(origin, 'Alma');
  const b = await connect(`http://localhost:${port}`, 'Beto');
  assert.equal(b.welcome.players[0].id, a.welcome.self.id);
  assert.equal((await a.take('join')).player.id, b.welcome.self.id);
});

test('matching Host and Origin are rejected if the hostname is not served by the listener', async t => {
  const { origin, port } = await start(t);
  const host = `elsewhere.test:${port}`;
  const outsider = new WebSocket(origin.replace('http:', 'ws:') + '/room', {
    origin: `http://${host}`,
    headers: { Host: host },
  });
  const [error] = await once(outsider, 'error');
  assert.match(error.message, /403/);
});

test('the configured HTTPS origin can join and chat through the proxy, but the HTTP origin cannot', async t => {
  const front = new URL('https://district.example:8443');
  const { origin } = await start(t, 0, front);
  const headers = { Host: front.host };
  const forwarded = { origin: front.origin, headers };
  const a = await connect(origin, 'Alma', forwarded);
  const b = await connect(origin, 'Beto', forwarded);
  assert.equal(b.welcome.players[0].id, a.welcome.self.id);
  b.send({ type: 'chat', text: 'Hello from the district' });
  assert.equal((await a.take('chat')).text, 'Hello from the district');

  const outsider = new WebSocket(origin.replace('http:', 'ws:') + '/room', {
    origin: `http://${front.host}`,
    headers,
  });
  const [error] = await once(outsider, 'error');
  assert.match(error.message, /403/);
});

const CROWN_HUB_WAYPOINTS = [
  [0, 30], [0, 48], [0, 54], [0, 64], [0, 74],
  [10, 77], [16, 80], [21, 80], [28, 80], [28, 95], [28, 98],
  [28, 113], [28, 124], [37, 124], [37, 136], [25, 136], [25, 126],
  [2, 126], [2, 132], [0, 141], [0, 146], [0, 156], [-12, 160],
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
      const moved = await observer.take('move');
      assert.equal(moved.id, walker.welcome.self.id);
      floor = moved.floor;
    }
    x = tx;
    north = tn;
  }
  return { x, north, floor };
}

test('transit rejects unknown vehicles and mismatched platforms and prevents voice eavesdropping via ride teleport', async t => {
  let fakeNow = 10_000;
  t.mock.method(performance, 'now', () => fakeNow);
  const advanceClock = ms => { fakeNow += ms; };

  const { origin } = await start(t);
  const victim = await connect(origin, 'Victim');
  const attacker = await connect(origin, 'Attacker');
  await victim.take('join');

  // Victim stays at spawn (0, 3, 0) with mic enabled.
  victim.send({ type: 'mic', enabled: true });

  // Attacker walks to Crown Overlook near teleferico-norte:start ([-24, 158, 8.1]).
  const hubPos = await walkWaypoints(attacker, victim, CROWN_HUB_WAYPOINTS, advanceClock);
  assert.equal(hubPos.x, -12);
  assert.equal(hubPos.north, 160);
  assert.equal(hubPos.floor, 8.1);

  const frame = Buffer.alloc(VOICE_SAMPLES, 0x7a);
  async function sendVoiceAndSync() {
    advanceClock(100);
    victim.wire.send(frame);
    victim.send({ type: 'move', x: victim.welcome.self.x, north: victim.welcome.self.north, angle: 0 });
    await attacker.take('move');
  }

  // Baseline: attacker is >150m away and receives 0 voice frames.
  await sendVoiceAndSync();
  assert.equal(attacker.voiceFrames.length, 0);

  // Attempt to board an unknown vehicle ID and teleport underground beneath victim at (0, 3, -3).
  attacker.send({ type: 'transit', mode: 'board', vehicle: 'arbitrary-fake-vehicle' });
  attacker.send({ type: 'transit', mode: 'ride', x: 0, north: 3, floor: -3, angle: 0 });
  const correctedFake = await attacker.take('position');
  assert.deepEqual(correctedFake, { type: 'position', x: hubPos.x, north: hubPos.north, floor: hubPos.floor });

  // Attempt to board a trolley from a cable car platform (mismatched line).
  const trolley = getTransitVehicle('trolley-red');
  const [tx, tn, tf] = trolley.sampler.getPointAt(0);
  attacker.send({ type: 'transit', mode: 'board', vehicle: 'trolley-red' });
  attacker.send({ type: 'transit', mode: 'ride', x: tx, north: tn, floor: tf + trolley.floorOffset, angle: 0 });
  const correctedMismatch = await attacker.take('position');
  assert.deepEqual(correctedMismatch, { type: 'position', x: hubPos.x, north: hubPos.north, floor: hubPos.floor });

  // Victim speaks again: attacker must still receive 0 voice frames.
  await sendVoiceAndSync();
  assert.equal(attacker.voiceFrames.length, 0);
});

test('transit ride enforces route geometry, speed limits, and line-scoped disembark while allowing valid rides', async t => {
  let fakeNow = 20_000;
  t.mock.method(performance, 'now', () => fakeNow);
  const advanceClock = ms => { fakeNow += ms; };

  const { origin } = await start(t);
  const observer = await connect(origin, 'Observer');
  const rider = await connect(origin, 'Rider');
  await observer.take('join');

  const hubPos = await walkWaypoints(rider, observer, CROWN_HUB_WAYPOINTS, advanceClock);
  const cable = getTransitVehicle('teleferico-norte-0');

  // Board valid cable car at its start platform.
  rider.send({ type: 'transit', mode: 'board', vehicle: cable.id });

  // Reject off-route coordinates.
  rider.send({ type: 'transit', mode: 'ride', x: 0, north: 3, floor: -3, angle: 0 });
  assert.deepEqual(await rider.take('position'), {
    type: 'position', x: hubPos.x, north: hubPos.north, floor: hubPos.floor,
  });

  // Reject instant teleport to the far end of the same cable car route.
  const [endX, endN, endF] = cable.sampler.getPointAt(1);
  rider.send({ type: 'transit', mode: 'ride', x: endX, north: endN, floor: endF + CABLE_CABIN_OFFSET_Y, angle: 0 });
  assert.deepEqual(await rider.take('position'), {
    type: 'position', x: hubPos.x, north: hubPos.north, floor: hubPos.floor,
  });

  // Reject disembark-teleport to the far terminal when still at the start.
  rider.send({ type: 'transit', mode: 'disembark', x: 0, north: 464, floor: 18.9, angle: 0 });
  const disembarkedStart = await rider.take('position');
  assert.deepEqual(disembarkedStart, { type: 'position', x: -24, north: 158, floor: 8.1 });
  await observer.take('move');

  // Re-board and perform a legitimate incremental ride along the cable route.
  rider.send({ type: 'transit', mode: 'board', vehicle: cable.id });
  for (const u of [0, 0.003, 0.006, 0.009]) {
    advanceClock(150);
    const [cx, cn, cf] = cable.sampler.getPointAt(u);
    const cabinFloor = cf + CABLE_CABIN_OFFSET_Y;
    rider.send({ type: 'transit', mode: 'ride', x: cx, north: cn, floor: cabinFloor, angle: 0.25 });
    const moved = await observer.take('move');
    assert.equal(moved.id, rider.welcome.self.id);
    assert.ok(Math.abs(moved.x - cx) < 1e-6);
    assert.ok(Math.abs(moved.north - cn) < 1e-6);
    assert.ok(Math.abs(moved.floor - cabinFloor) < 1e-6);
  }

  // Disembark cleanly at the start station.
  rider.send({ type: 'transit', mode: 'disembark', x: -24, north: 158, floor: 8.1, angle: 0 });
  assert.deepEqual(await rider.take('position'), { type: 'position', x: -24, north: 158, floor: 8.1 });
  await observer.take('move');
});

test('per-IP connection cap rejects excess upgrades with 429 and frees capacity on close', async t => {
  const { origin } = await start(t);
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

test('global connection cap rejects excess upgrades with 503 across distinct proxied IPs', async t => {
  const front = new URL('https://district.example:8443');
  const { origin } = await start(t, 0, front, { maxConnections: 8, maxConnectionsPerIp: 4 });
  const sockets = [];

  for (let i = 0; i < 4; i++) {
    sockets.push(await openRaw(origin, {
      origin: front.origin,
      headers: { Host: front.host, 'X-Forwarded-For': '198.51.100.1, 203.0.113.10' },
    }));
  }
  // Rightmost valid IP (203.0.113.10) is capped at 4 even if the leftmost spoofed IP changes.
  await expectUpgradeStatus(origin, 429, {
    origin: front.origin,
    headers: { Host: front.host, 'X-Forwarded-For': '198.51.100.99, 203.0.113.10' },
  });

  // Distinct proxied client IP fills the remaining 4 slots up to the global cap of 8.
  for (let i = 0; i < 4; i++) {
    sockets.push(await openRaw(origin, {
      origin: front.origin,
      headers: { Host: front.host, 'X-Forwarded-For': '203.0.113.11' },
    }));
  }
  // A third distinct IP hits the global cap (503 Service Unavailable).
  await expectUpgradeStatus(origin, 503, {
    origin: front.origin,
    headers: { Host: front.host, 'X-Forwarded-For': '203.0.113.12' },
  });

  for (const s of sockets) if (s.readyState === WebSocket.OPEN) s.terminate();
});

test('unjoined sockets are closed after the pre-join timeout while joined sockets stay open', async t => {
  const { origin } = await start(t, 0, null, { preJoinTimeoutMs: 120 });
  const joined = await connect(origin, 'Alma');
  const idle = await openRaw(origin);
  const [code] = await once(idle, 'close');
  assert.equal(code, 1008);

  // Joined socket remains open well past the pre-join timeout.
  await new Promise(resolve => setTimeout(resolve, 180));
  assert.equal(joined.wire.readyState, WebSocket.OPEN);
  joined.wire.terminate();
});

test('one IP cannot claim all 24 slots and rejected joins close the socket after sending error', async t => {
  const { origin } = await start(t);

  // Invalid name returns error packet and closes with 1008.
  const badNameSocket = await openRaw(origin);
  const badNameError = await expectRejectedJoin(badNameSocket, '   ', 1008);
  assert.match(badNameError.message, /name/i);

  // One IP can claim at most 4 player slots; a 5th join receives error and closes with 1013.
  const players = [];
  for (let i = 0; i < 4; i++) players.push(await connect(origin, `Visitor-${i + 1}`));
  const fifth = await openRaw(origin);
  const perIpError = await expectRejectedJoin(fifth, 'Visitor-5', 1013);
  assert.match(perIpError.message, /too many/i);

  for (const p of players) p.wire.terminate();
});

test('room-full join delivers an error packet and closes the rejected socket', async t => {
  const front = new URL('https://district.example:8443');
  const { origin } = await start(t, 0, front);
  const joined = [];

  // Fill all 24 room slots across 6 distinct proxied IPs (4 players each).
  for (let i = 0; i < 24; i++) {
    const ip = `203.0.113.${10 + Math.floor(i / 4)}`;
    joined.push(await connect(origin, `Visitor-${i + 1}`, {
      origin: front.origin,
      headers: { Host: front.host, 'X-Forwarded-For': ip },
    }));
  }

  // A 25th visitor from a fresh IP receives the room-full error and the server closes its socket.
  const extra = await openRaw(origin, {
    origin: front.origin,
    headers: { Host: front.host, 'X-Forwarded-For': '203.0.113.99' },
  });
  const fullError = await expectRejectedJoin(extra, 'Visitor-25', 1013);
  assert.match(fullError.message, /full/i);

  for (const p of joined) p.wire.terminate();
});
