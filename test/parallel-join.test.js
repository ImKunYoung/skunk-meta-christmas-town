import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';
import { createCityServer } from '../server/index.js';
import { startEarlyRoomJoin } from '../src/room-occupancy.js';

const rootDir = fileURLToPath(new URL('..', import.meta.url));

class FakeWebSocket {
  static CONNECTING = 0;
  static OPEN = 1;
  static CLOSING = 2;
  static CLOSED = 3;

  constructor(url) {
    this.url = url;
    this.CONNECTING = FakeWebSocket.CONNECTING;
    this.OPEN = FakeWebSocket.OPEN;
    this.CLOSING = FakeWebSocket.CLOSING;
    this.CLOSED = FakeWebSocket.CLOSED;
    this.readyState = FakeWebSocket.CONNECTING;
    this.binaryType = 'blob';
    this.sent = [];
    this.closedWith = null;
    this.listeners = new Map();
  }

  addEventListener(type, fn) {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type).add(fn);
  }

  removeEventListener(type, fn) {
    this.listeners.get(type)?.delete(fn);
  }

  listenerCount(type) {
    return this.listeners.get(type)?.size ?? 0;
  }

  send(data) {
    this.sent.push(data);
  }

  close(code = 1000) {
    this.closedWith = code;
    this.readyState = FakeWebSocket.CLOSED;
  }

  emitOpen() {
    this.readyState = FakeWebSocket.OPEN;
    for (const fn of [...(this.listeners.get('open') ?? [])]) fn({});
  }

  emitMessage(data) {
    for (const fn of [...(this.listeners.get('message') ?? [])]) fn({ data });
  }

  emitClose(code = 1000, reason = '') {
    this.readyState = FakeWebSocket.CLOSED;
    for (const fn of [...(this.listeners.get('close') ?? [])]) fn({ code, reason });
  }
}

test('startEarlyRoomJoin opens /room socket immediately, sends join with invite on open, buffers text/binary/close events in order, and detaches cleanly on attach()', () => {
  const invite = { spotId: 'plaza-of-memories', hostName: 'Hector' };
  const early = startEarlyRoomJoin({
    roomId: 'team-fiesta',
    name: 'Marisol',
    invite,
    baseHref: 'https://town.example/index.html',
    WebSocketImpl: FakeWebSocket,
  });

  const ws = early.connection;
  assert.equal(ws.url, 'wss://town.example/room?room=team-fiesta');
  assert.equal(ws.binaryType, 'arraybuffer');
  assert.equal(ws.sent.length, 0, 'join packet must wait until socket opens');

  ws.emitOpen();
  assert.equal(ws.sent.length, 1);
  assert.deepEqual(JSON.parse(ws.sent[0]), {
    type: 'join',
    name: 'Marisol',
    invite,
  });

  const welcomePayload = JSON.stringify({
    type: 'welcome',
    roomId: 'team-fiesta',
    self: { id: 'p1' },
  });
  const peerJoinPayload = JSON.stringify({ type: 'join', player: { id: 'p2', name: 'Mateo' } });
  const audioFrame = new Uint8Array([1, 2, 3, 4]).buffer;

  ws.emitMessage(welcomePayload);
  ws.emitMessage(audioFrame);
  ws.emitMessage(peerJoinPayload);
  ws.emitClose(1006, 'drop');

  const handoff = early.attach();
  assert.equal(handoff.connection, ws);
  assert.equal(handoff.joinSent, true);
  assert.equal(handoff.bufferedEvents.length, 4);
  assert.deepEqual(
    handoff.bufferedEvents.map((e) => e.type),
    ['message', 'message', 'message', 'close'],
  );
  assert.equal(handoff.bufferedEvents[0].data, welcomePayload);
  assert.equal(handoff.bufferedEvents[1].data, audioFrame);
  assert.equal(handoff.bufferedEvents[2].data, peerJoinPayload);
  assert.equal(handoff.bufferedEvents[3].code, 1006);

  assert.equal(ws.listenerCount('open'), 0, 'attach() must detach early open listener');
  assert.equal(ws.listenerCount('message'), 0, 'attach() must detach early message listener');
  assert.equal(ws.listenerCount('close'), 0, 'attach() must detach early close listener');

  // Calling dispose() after attach() must be a safe no-op and not close the handed-off socket
  ws.readyState = FakeWebSocket.OPEN;
  ws.closedWith = null;
  early.dispose();
  assert.equal(ws.closedWith, null, 'dispose() must not close an already-attached socket');
});

test('startEarlyRoomJoin dispose() closes an unattached socket cleanly and drops buffered events', () => {
  const early = startEarlyRoomJoin({
    roomId: 'main',
    name: 'Elena',
    baseHref: 'http://127.0.0.1:3000/',
    WebSocketImpl: FakeWebSocket,
  });

  const ws = early.connection;
  assert.equal(ws.url, 'ws://127.0.0.1:3000/room');
  assert.equal(ws.readyState, FakeWebSocket.CONNECTING);

  early.dispose();
  assert.equal(ws.closedWith, 1000, 'dispose() must close connecting socket with code 1000');
  assert.equal(ws.listenerCount('open'), 0);
  assert.equal(ws.listenerCount('message'), 0);
  assert.equal(ws.listenerCount('close'), 0);

  // Subsequent attach() after dispose() returns empty bufferedEvents
  const handoff = early.attach();
  assert.deepEqual(handoff.bufferedEvents, []);
  assert.equal(handoff.joinSent, false);
});

test('regression: #join-form dispatches early WebSocket, locale data, voice module, and audio monitor in parallel with ensureHudSession and preserves AudioContext order', async () => {
  const [mainJs, hudJs, prewarmJs] = await Promise.all([
    readFile(path.join(rootDir, 'src/main.js'), 'utf8'),
    readFile(path.join(rootDir, 'src/hud-session.js'), 'utf8'),
    readFile(path.join(rootDir, 'src/hud-prewarm.js'), 'utf8'),
  ]);

  const submitMatch = mainJs.match(
    /get\('join-form'\)\.addEventListener\('submit',\s*async\s*\(event\)\s*=>\s*\{[\s\S]*?\n\}\);/,
  );
  assert.ok(submitMatch, 'expected #join-form submit handler in src/main.js');
  const submitBody = submitMatch[0];

  const ensureHudIdx = submitBody.indexOf('await ensureHudSession()');
  assert.ok(ensureHudIdx > 0, 'submit handler must await ensureHudSession()');

  for (const symbol of [
    'cocoAudio.unlock()',
    'startEarlyRoomJoin(',
    'loadLocaleData(getLocale())',
    'loadVoiceModule()',
    'ensureAudioDeviceMonitor()',
  ]) {
    const idx = submitBody.indexOf(symbol);
    assert.ok(idx !== -1, `submit handler must invoke ${symbol}`);
    assert.ok(
      idx < ensureHudIdx,
      `${symbol} must start BEFORE await ensureHudSession() so networking/chunks overlap HUD load`,
    );
  }

  assert.ok(
    submitBody.includes('session.join(name, { earlyJoin })'),
    'submit handler must hand off earlyJoin to session.join()',
  );
  assert.ok(
    submitBody.includes('earlyJoin?.dispose()'),
    'submit handler catch block must dispose earlyJoin if ensureHudSession() fails',
  );

  // initVoiceForConnection must preserve AudioContext creation order (cocoAudio before voice)
  // while both chunks download concurrently from #join-form submit
  const voiceInitMatch = mainJs.match(/function initVoiceForConnection\([\s\S]*?\n\}/);
  assert.ok(voiceInitMatch, 'expected initVoiceForConnection() in src/main.js');
  const voiceInitBody = voiceInitMatch[0];
  assert.equal(
    /Promise\.all\(\[\s*loadVoiceModule\(\),\s*cocoAudio\.whenPendingLoad\(\)/.test(voiceInitBody),
    true,
    'initVoiceForConnection must await cocoAudio.whenPendingLoad() alongside loadVoiceModule() so cocoAudio creates AudioContext #0 before voice creates AudioContext #1',
  );

  // connectRoom must attach earlyJoin, flush bufferedEvents, and use refreshHudDistrictLocale() instead of redundant applyLocale()
  const connectRoomMatch = hudJs.match(/function connectRoom\([\s\S]*?\n {2}\}/);
  assert.ok(connectRoomMatch, 'expected connectRoom() in src/hud-session.js');
  const connectRoomBody = connectRoomMatch[0];
  assert.ok(
    connectRoomBody.includes('earlyJoin ? earlyJoin.attach() : null'),
    'connectRoom must attach earlyJoin handoff when provided',
  );
  assert.ok(
    connectRoomBody.includes('refreshHudDistrictLocale()'),
    'connectRoom must coalesce locale data updates via refreshHudDistrictLocale() instead of repeating full applyLocale()',
  );
  assert.equal(
    connectRoomBody.includes('applyLocale()'),
    false,
    'connectRoom must not trigger a redundant full-DOM applyLocale() pass',
  );

  // Save-Data behavior in hud-prewarm.js must remain intact
  assert.ok(
    prewarmJs.includes('env.navigator?.connection?.saveData'),
    'src/hud-prewarm.js must continue skipping idle prewarming when Save-Data is enabled',
  );
});

test('integration: startEarlyRoomJoin buffers real server welcome + peer join + error packets before attach() and disposes cleanly', async (t) => {
  const { http, stop } = createCityServer();
  http.listen(0, '127.0.0.1');
  await once(http, 'listening');
  t.after(() => {
    if (http.listening) return stop();
  });
  const { port } = http.address();
  const origin = `http://127.0.0.1:${port}`;

  class NodeOriginWebSocket extends WebSocket {
    constructor(url) {
      super(url, { origin });
    }
  }

  // 1. Happy path: welcome arrives before attach()
  const early = startEarlyRoomJoin({
    roomId: 'main',
    name: 'Marisol',
    baseHref: `${origin}/`,
    WebSocketImpl: NodeOriginWebSocket,
  });

  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error('timed out waiting for welcome'));
    }, 5000);
    const onMessage = () => {
      cleanup();
      resolve();
    };
    const onClose = () => {
      cleanup();
      reject(new Error('socket closed before welcome arrived'));
    };
    const cleanup = () => {
      clearTimeout(timer);
      early.connection.removeEventListener('message', onMessage);
      early.connection.removeEventListener('close', onClose);
    };
    early.connection.addEventListener('message', onMessage);
    early.connection.addEventListener('close', onClose);
  });

  const handoff = early.attach();
  t.after(() => {
    if (handoff.connection.readyState === WebSocket.OPEN) handoff.connection.close(1000);
  });
  assert.equal(handoff.joinSent, true);
  assert.ok(
    handoff.bufferedEvents.length >= 1,
    'expected server welcome to be buffered before attach()',
  );
  const firstPacket = JSON.parse(handoff.bufferedEvents[0].data);
  assert.equal(firstPacket.type, 'welcome');
  assert.equal(firstPacket.self.name, 'Marisol');

  // 2. Server rejection path: error + close buffered in exact order
  const rejected = startEarlyRoomJoin({
    roomId: 'main',
    name: '   ',
    baseHref: `${origin}/`,
    WebSocketImpl: NodeOriginWebSocket,
  });

  await new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error('timed out waiting for rejection close')),
      5000,
    );
    rejected.connection.addEventListener('close', () => {
      clearTimeout(timer);
      resolve();
    });
  });

  const rejectedHandoff = rejected.attach();
  assert.ok(rejectedHandoff.bufferedEvents.length >= 2, 'expected error and close events buffered');
  assert.equal(rejectedHandoff.bufferedEvents[0].type, 'message');
  assert.equal(JSON.parse(rejectedHandoff.bufferedEvents[0].data).type, 'error');
  assert.equal(JSON.parse(rejectedHandoff.bufferedEvents[0].data).code, 'invalid_name');
  assert.equal(
    rejectedHandoff.bufferedEvents[rejectedHandoff.bufferedEvents.length - 1].type,
    'close',
  );

  // 3. Abort/dispose path closes live socket cleanly
  const aborted = startEarlyRoomJoin({
    roomId: 'main',
    name: 'AbortedVisitor',
    baseHref: `${origin}/`,
    WebSocketImpl: NodeOriginWebSocket,
  });
  aborted.connection.on('error', () => {});
  aborted.dispose();
  assert.notEqual(aborted.connection.readyState, WebSocket.OPEN);
});
