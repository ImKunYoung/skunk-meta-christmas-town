import assert from 'node:assert/strict';
import { once } from 'node:events';
import { test } from 'node:test';
import { WebSocket } from 'ws';
import { createCityServer } from '../server/index.js';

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
  wire.on('message', data => inbox.push(JSON.parse(data.toString())));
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
  return { wire, inbox, send, take, welcome: await take('welcome') };
}

test('visitors see live positions, do not receive old chat, and are removed on both exits', async t => {
  const { origin, stop, port } = await start(t);
  const a = await connect(origin, 'Alma');
  const aSelf = a.welcome.self;
  assert.deepEqual(a.welcome.players, []);
  a.send({ type: 'chat', text: 'Only current visitors hear this.' });
  assert.equal((await a.take('chat')).text, 'Only current visitors hear this.');

  const b = await connect(origin, 'Beto');
  assert.equal(b.welcome.players[0].id, aSelf.id);
  assert.equal((await a.take('join')).player.id, b.welcome.self.id);
  a.send({ type: 'move', x: 0.25, north: aSelf.north + 0.2, angle: 0.9 });
  const moved = await b.take('move');
  assert.equal(moved.id, aSelf.id);
  assert.equal(moved.x, 0.25);
  assert.equal(moved.north, aSelf.north + 0.2);
  a.send({ type: 'move', x: 0, north: 81, angle: 0 });
  const corrected = await a.take('position');
  assert.deepEqual(corrected, { type: 'position', x: moved.x, north: moved.north });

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
