import assert from 'node:assert/strict';
import { once } from 'node:events';
import { test } from 'node:test';
import { WebSocket } from 'ws';
import { createCityServer } from '../server/index.js';
import { VOICE_HEADER_BYTES, VOICE_ID_BYTES, VOICE_SAMPLES, voiceVolume } from '../shared/voice.js';

async function start(t, port = 0, publicOrigin) {
  const { http, stop } = createCityServer(publicOrigin);
  http.listen(port, '127.0.0.1');
  await once(http, 'listening');
  t.after(() => { if (http.listening) return stop(); });
  return { origin: `http://127.0.0.1:${http.address().port}`, port: http.address().port, stop };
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

test('chat broadcasts include sender id and emotes validate allowed IDs with a 1000 ms cooldown', async t => {
  const { origin } = await start(t);
  const a = await connect(origin, 'Alma');
  const b = await connect(origin, 'Beto');
  await a.take('join');

  a.send({ type: 'chat', text: 'Hola plaza!' });
  const chatA = await a.take('chat');
  const chatB = await b.take('chat');
  assert.equal(chatA.id, a.welcome.self.id);
  assert.equal(chatB.id, a.welcome.self.id);
  assert.equal(chatB.text, 'Hola plaza!');

  // Unknown or non-string emotes are ignored.
  a.send({ type: 'emote', emote: 'backflip' });
  a.send({ type: 'emote', emote: 42 });
  a.send({ type: 'emote', emote: 'wave' });
  const emoteA = await a.take('emote');
  const emoteB = await b.take('emote');
  assert.deepEqual(emoteA, { type: 'emote', id: a.welcome.self.id, emote: 'wave' });
  assert.deepEqual(emoteB, { type: 'emote', id: a.welcome.self.id, emote: 'wave' });

  // Rapid spam within 1000 ms is throttled, while another peer can emote immediately.
  a.send({ type: 'emote', emote: 'clap' });
  b.send({ type: 'emote', emote: 'heart' });
  const peerEmoteA = await a.take('emote');
  const peerEmoteB = await b.take('emote');
  assert.deepEqual(peerEmoteA, { type: 'emote', id: b.welcome.self.id, emote: 'heart' });
  assert.deepEqual(peerEmoteB, { type: 'emote', id: b.welcome.self.id, emote: 'heart' });
  assert.equal(b.inbox.filter(p => p.type === 'emote').length, 0, 'throttled emote must not be broadcast');

  // After 1000 ms cooldown, the original peer can send another valid emote.
  await new Promise(resolve => setTimeout(resolve, 1050));
  a.send({ type: 'emote', emote: 'cheer' });
  const cheerB = await b.take('emote');
  assert.deepEqual(cheerB, { type: 'emote', id: a.welcome.self.id, emote: 'cheer' });
});
