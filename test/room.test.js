import assert from 'node:assert/strict';
import { once } from 'node:events';
import { test } from 'node:test';
import { WebSocket } from 'ws';
import { createCityServer } from '../server/index.js';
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
