import assert from 'node:assert/strict';
import { once } from 'node:events';
import { performance } from 'node:perf_hooks';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { WebSocket } from 'ws';
import { createCityServer } from '../server/index.js';
import { allTransitPlatforms, moveFloor } from '../shared/navigation.js';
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
  let syncAngle = 0;
  async function sync() {
    // Both binary and position messages traverse the same ordered connection.
    syncAngle += 0.1;
    a.send({ type: 'move', x, north, angle: syncAngle });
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

test('the room includes mic state in welcome and join payloads and broadcasts mic toggles', async t => {
  const { origin } = await start(t);
  const a = await connect(origin, 'Sol');
  assert.equal(a.welcome.self.mic, false);

  const b = await connect(origin, 'Luna');
  assert.equal(b.welcome.self.mic, false);
  assert.equal(b.welcome.players[0].mic, false);
  const bJoined = await a.take('join');
  assert.equal(bJoined.player.mic, false);

  a.send({ type: 'mic', enabled: true });
  const micOn = await b.take('mic');
  assert.deepEqual(micOn, { type: 'mic', id: a.welcome.self.id, enabled: true });
  assert.equal(a.inbox.some(packet => packet.type === 'mic'), false, 'speaker should not receive own mic broadcast');

  const c = await connect(origin, 'Dante');
  const solInWelcome = c.welcome.players.find(p => p.id === a.welcome.self.id);
  const lunaInWelcome = c.welcome.players.find(p => p.id === b.welcome.self.id);
  assert.equal(solInWelcome.mic, true);
  assert.equal(lunaInWelcome.mic, false);

  a.send({ type: 'mic', enabled: false });
  assert.deepEqual(await b.take('mic'), { type: 'mic', id: a.welcome.self.id, enabled: false });
  assert.deepEqual(await c.take('mic'), { type: 'mic', id: a.welcome.self.id, enabled: false });
});

test('voice fades in three dimensions and is silent starting at 12 metres', () => {
  const a = { x: 0, north: 0 };
  assert.equal(voiceVolume(a, { x: 0, north: 3 }, 0), 255);
  assert.equal(voiceVolume(a, { x: 0, north: 6 }, 0), 170);
  assert.equal(voiceVolume(a, { x: 3, north: 4 }, 12), 0);
  assert.equal(voiceVolume(a, { x: 0, north: 12 }, 0), 0);
});

test('the room relays identical full-volume voice frames to multiple clustered listeners', async t => {
  const { origin } = await start(t);
  const speaker = await connect(origin, 'Sol');
  const listeners = await Promise.all([
    connect(origin, 'Luna'),
    connect(origin, 'Milo'),
    connect(origin, 'Nora'),
  ]);
  const { x, north, id } = speaker.welcome.self;
  const frame1 = Buffer.alloc(VOICE_SAMPLES, 0x55);
  const frame2 = Buffer.alloc(VOICE_SAMPLES, 0xa7);

  speaker.send({ type: 'mic', enabled: true });
  speaker.wire.send(frame1);
  speaker.wire.send(frame2);
  speaker.send({ type: 'move', x, north, angle: 0.1 });
  await Promise.all(listeners.map(l => l.take('move')));

  assert.equal(speaker.voiceFrames.length, 0);
  for (const listener of listeners) {
    assert.equal(
      voiceVolume(speaker.welcome.self, listener.welcome.self, speaker.welcome.self.floor - listener.welcome.self.floor),
      255,
    );
    assert.equal(listener.voiceFrames.length, 2);
    for (const [index, expectedPayload] of [frame1, frame2].entries()) {
      const heard = listener.voiceFrames[index];
      assert.equal(heard.length, VOICE_HEADER_BYTES + VOICE_SAMPLES);
      assert.equal(heard.toString('ascii', 0, VOICE_ID_BYTES), id);
      assert.equal(heard[VOICE_ID_BYTES], 255);
      assert.deepEqual(heard.subarray(VOICE_HEADER_BYTES), expectedPayload);
    }
  }
});

test('the room relays mixed full-volume, attenuated, and silent voice frames without mutating shared buffers', async t => {
  const { origin } = await start(t, 0, null, { maxConnectionsPerIp: 24, maxPlayersPerIp: 24 });
  const visitors = [];
  for (let i = 0; i < 19; i++) visitors.push(await connect(origin, `Visitor${i}`));

  const speaker = visitors[9];
  const others = visitors.filter(v => v !== speaker);
  const { x, north, id, floor } = speaker.welcome.self;
  const expectedVolume = v => voiceVolume(speaker.welcome.self, v.welcome.self, floor - v.welcome.self.floor);

  const fullListeners = others.filter(v => expectedVolume(v) === 255);
  const attenuatedListeners = others.filter(v => {
    const vol = expectedVolume(v);
    return vol > 0 && vol < 255;
  });
  const silentListeners = others.filter(v => expectedVolume(v) === 0);
  assert.ok(fullListeners.length >= 2, 'expected at least 2 full-volume listeners');
  assert.ok(new Set(attenuatedListeners.map(expectedVolume)).size >= 2, 'expected at least 2 distinct attenuated volumes');
  assert.ok(silentListeners.length >= 1, 'expected at least 1 silent listener beyond 12 metres');

  const frame1 = Buffer.alloc(VOICE_SAMPLES, 0x73);
  speaker.send({ type: 'mic', enabled: true });
  speaker.wire.send(frame1);
  speaker.send({ type: 'move', x, north, angle: 0.1 });
  await Promise.all(others.map(v => v.take('move')));

  assert.equal(speaker.voiceFrames.length, 0);
  for (const listener of others) {
    const vol = expectedVolume(listener);
    if (vol === 0) {
      assert.equal(listener.voiceFrames.length, 0);
      continue;
    }
    assert.equal(listener.voiceFrames.length, 1);
    const [heard] = listener.voiceFrames;
    assert.equal(heard.length, VOICE_HEADER_BYTES + VOICE_SAMPLES);
    assert.equal(heard.toString('ascii', 0, VOICE_ID_BYTES), id);
    assert.equal(heard[VOICE_ID_BYTES], vol);
    assert.deepEqual(heard.subarray(VOICE_HEADER_BYTES), frame1);
  }

  // Remove all full-volume listeners and verify attenuated-only + silent delivery works when fullFrame stays null.
  for (const listener of fullListeners) {
    const closed = once(listener.wire, 'close');
    listener.send({ type: 'leave' });
    await closed;
    await speaker.take('leave');
  }

  const remaining = [...attenuatedListeners, ...silentListeners];
  const frame2 = Buffer.alloc(VOICE_SAMPLES, 0x3c);
  speaker.wire.send(frame2);
  speaker.send({ type: 'move', x, north, angle: 0.2 });
  await Promise.all(remaining.map(v => v.take('move')));

  for (const listener of attenuatedListeners) {
    assert.equal(listener.voiceFrames.length, 2);
    const heard = listener.voiceFrames[1];
    assert.equal(heard.length, VOICE_HEADER_BYTES + VOICE_SAMPLES);
    assert.equal(heard.toString('ascii', 0, VOICE_ID_BYTES), id);
    assert.equal(heard[VOICE_ID_BYTES], expectedVolume(listener));
    assert.deepEqual(heard.subarray(VOICE_HEADER_BYTES), frame2);
  }
  for (const listener of silentListeners) {
    assert.equal(listener.voiceFrames.length, 0);
  }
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

function pathToNearestPlatform(start) {
  const targets = allTransitPlatforms();
  const seen = new Set();
  const key = (x, n, f) => `${Math.round(x)},${Math.round(n)},${Math.round(f)}`;
  const queue = [{ x: start.x, north: start.north, floor: start.floor, prev: null }];
  seen.add(key(start.x, start.north, start.floor));
  const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
  for (let head = 0; head < queue.length; head++) {
    const cur = queue[head];
    const plat = targets.find(p => Math.hypot(cur.x - p.x, cur.north - p.north) <= 15 && Math.abs(cur.floor - p.floor) <= 4.5);
    if (plat) {
      const path = [];
      for (let node = cur; node; node = node.prev) path.push(node);
      path.reverse();
      return { path: path.slice(1), plat };
    }
    for (const [dx, dn] of dirs) {
      const nx = cur.x + dx;
      const nn = cur.north + dn;
      const nf = moveFloor(cur.x, cur.north, nx, nn, cur.floor);
      if (nf === undefined) continue;
      const k = key(nx, nn, nf);
      if (seen.has(k)) continue;
      seen.add(k);
      queue.push({ x: nx, north: nn, floor: nf, prev: cur });
    }
  }
  throw new Error('No transit platform reachable from spawn');
}

test('zero-distance move bursts are deduplicated and rapid move bursts are rate-limited', async t => {
  const { origin } = await start(t);
  const sender = await connect(origin, 'Sender');
  const observer = await connect(origin, 'Observer');
  await sender.take('join');
  const { x, north } = sender.welcome.self;

  // 200 identical zero-distance move frames should broadcast 0 times.
  for (let i = 0; i < 200; i++) {
    sender.send({ type: 'move', x, north, angle: 0 });
  }
  sender.send({ type: 'chat', text: 'noop-barrier' });
  await observer.take('chat');
  const noopMoves = observer.inbox.filter(m => m.type === 'move');
  assert.equal(noopMoves.length, 0, 'zero-distance no-op moves must not broadcast');

  // 50 rapid distinct angle updates in a tight burst should be capped to the burst allowance (3).
  for (let i = 1; i <= 50; i++) {
    sender.send({ type: 'move', x, north, angle: i * 0.05 });
  }
  await delay(20);
  // Wait for chat barrier after the burst finishes processing.
  await delay(420);
  sender.send({ type: 'chat', text: 'burst-barrier' });
  await observer.take('chat');
  const burstMoves = observer.inbox.filter(m => m.type === 'move');
  assert.ok(burstMoves.length >= 1 && burstMoves.length <= 4, `expected rapid burst to be capped, got ${burstMoves.length}`);
});

test('legitimate 55ms movement cadence broadcasts every update normally', async t => {
  const { origin } = await start(t);
  const walker = await connect(origin, 'Walker');
  const observer = await connect(origin, 'Observer');
  await walker.take('join');
  let { x, north } = walker.welcome.self;

  const steps = 5;
  for (let i = 1; i <= steps; i++) {
    north += 0.1;
    walker.send({ type: 'move', x, north, angle: i * 0.1 });
    const received = await observer.take('move');
    assert.equal(received.id, walker.welcome.self.id);
    assert.ok(Math.abs(received.north - north) < 1e-6);
    if (i < steps) await delay(55);
  }
});

test('transit ride frames are deduplicated, rate-limited on bursts, and broadcast normally at 75ms cadence', async t => {
  let fakeNow = performance.now();
  t.mock.method(performance, 'now', () => fakeNow);

  const { origin } = await start(t);
  const rider = await connect(origin, 'Rider');
  const observer = await connect(origin, 'Observer');
  await rider.take('join');

  // Walk to the nearest transit platform using mocked time so boarding succeeds legitimately.
  const { path, plat } = pathToNearestPlatform(rider.welcome.self);
  for (const step of path) {
    fakeNow += 250;
    rider.send({ type: 'move', x: step.x, north: step.north, angle: 0 });
    await observer.take('move');
  }

  fakeNow += 250;
  rider.send({ type: 'transit', mode: 'board', vehicle: 'teleferico-norte' });
  // Ensure board message is processed before sending ride frames.
  rider.send({ type: 'chat', text: 'boarded' });
  await observer.take('chat');
  observer.inbox.length = 0;

  // Legitimate 75ms ride cadence: all 5 distinct ride frames should broadcast.
  for (let i = 1; i <= 5; i++) {
    fakeNow += 75;
    const rx = plat.x + i * 0.5;
    const rn = plat.north + i * 0.5;
    rider.send({ type: 'transit', mode: 'ride', x: rx, north: rn, floor: plat.floor, angle: i * 0.1 });
    const moved = await observer.take('move');
    assert.equal(moved.id, rider.welcome.self.id);
    assert.equal(moved.x, rx);
    assert.equal(moved.north, rn);
  }

  // Duplicate zero-change ride burst: 100 identical ride frames should produce 0 broadcasts.
  const lastX = plat.x + 2.5;
  const lastN = plat.north + 2.5;
  for (let i = 0; i < 100; i++) {
    rider.send({ type: 'transit', mode: 'ride', x: lastX, north: lastN, floor: plat.floor, angle: 0.5 });
  }
  fakeNow += 500;
  rider.send({ type: 'chat', text: 'ride-noop-barrier' });
  await observer.take('chat');
  assert.equal(observer.inbox.filter(m => m.type === 'move').length, 0, 'identical ride frames must not broadcast');

  // Rapid burst of 50 distinct ride frames at the same timestamp should be throttled to burst limit (3).
  for (let i = 1; i <= 50; i++) {
    rider.send({ type: 'transit', mode: 'ride', x: lastX + i * 0.1, north: lastN, floor: plat.floor, angle: 0.5 });
  }
  fakeNow += 500;
  rider.send({ type: 'chat', text: 'ride-burst-barrier' });
  await observer.take('chat');
  const rideBurstMoves = observer.inbox.filter(m => m.type === 'move');
  assert.equal(rideBurstMoves.length, 3, 'rapid ride burst must be capped to burst allowance');
});

test('a backpressured victim stays connected during a sender burst', async t => {
  const { origin } = await start(t);
  const sender = await connect(origin, 'Attacker');
  const victim = await connect(origin, 'Victim');
  await sender.take('join');

  let victimClosed = false;
  victim.wire.on('close', () => { victimClosed = true; });

  // Pause reads on the victim socket to simulate a slow/backpressured recipient.
  victim.wire._socket.pause();

  const { x, north } = sender.welcome.self;
  const noopMove = JSON.stringify({ type: 'move', x, north, angle: 0 });
  for (let i = 0; i < 2_000; i++) {
    sender.wire.send(noopMove);
  }
  for (let i = 1; i <= 200; i++) {
    sender.send({ type: 'move', x, north, angle: i * 0.05 });
  }

  // Wait for the server to finish processing sender's frames.
  await delay(150);
  assert.equal(victimClosed, false, 'paused victim must not be terminated by sender move bursts');
  assert.equal(victim.wire.readyState, WebSocket.OPEN);

  victim.wire._socket.resume();
  sender.send({ type: 'chat', text: 'still-alive' });
  assert.equal((await victim.take('chat')).text, 'still-alive');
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
