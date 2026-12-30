import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createKnockSession } from '../src/knock-session.js';

function createFakeSocketHarness() {
  const sockets = [];

  class FakeWebSocket {
    static CONNECTING = 0;
    static OPEN = 1;
    static CLOSED = 3;

    constructor(url) {
      this.url = url;
      this.readyState = FakeWebSocket.OPEN;
      this.listeners = new Map();
      this.savedListeners = new Map();
      this.sent = [];
      this.closeCalls = [];
      sockets.push(this);
    }

    addEventListener(type, fn) {
      if (!this.listeners.has(type)) this.listeners.set(type, new Set());
      if (!this.savedListeners.has(type)) this.savedListeners.set(type, []);
      this.listeners.get(type).add(fn);
      this.savedListeners.get(type).push(fn);
    }

    removeEventListener(type, fn) {
      this.listeners.get(type)?.delete(fn);
    }

    send(data) {
      this.sent.push(JSON.parse(data));
    }

    close(code) {
      this.closeCalls.push(code);
      this.readyState = FakeWebSocket.CLOSED;
    }

    emit(type, event = {}) {
      for (const fn of [...(this.listeners.get(type) ?? [])]) fn(event);
    }

    emitSaved(type, event = {}) {
      for (const fn of [...(this.savedListeners.get(type) ?? [])]) fn(event);
    }
  }

  return { FakeWebSocket, sockets };
}

function withMockBrowserGlobals(FakeWebSocket, fn) {
  const prevWs = globalThis.WebSocket;
  const prevWindow = globalThis.window;
  globalThis.WebSocket = FakeWebSocket;
  globalThis.window = {
    location: { href: 'http://127.0.0.1:8080/', protocol: 'http:', host: '127.0.0.1:8080' },
  };
  try {
    fn();
  } finally {
    globalThis.WebSocket = prevWs;
    globalThis.window = prevWindow;
  }
}

test('createKnockSession serializes knock packets with optional passcode and exposes active target metadata', () => {
  const { FakeWebSocket, sockets } = createFakeSocketHarness();
  withMockBrowserGlobals(FakeWebSocket, () => {
    const session = createKnockSession();
    assert.equal(session.isPending(), false);
    assert.equal(session.getTargetRoomId(), null);
    assert.equal(session.getActive(), null);

    session.start({ roomId: 'team-fiesta', name: 'Marisol' });
    assert.equal(session.isPending(), true);
    assert.equal(session.getTargetRoomId(), 'team-fiesta');
    assert.deepEqual(session.getActive(), { roomId: 'team-fiesta', passcode: '' });
    assert.equal(sockets.length, 1);
    assert.equal(sockets[0].url, 'ws://127.0.0.1:8080/room?room=team-fiesta');

    sockets[0].emit('open');
    assert.deepEqual(sockets[0].sent, [{ type: 'knock', name: 'Marisol' }]);

    // Starting a second knock cancels the first and includes passcode when provided
    session.start({ roomId: 'cozy-den', name: 'Marisol', passcode: 'snow2026' });
    assert.deepEqual(sockets[0].sent, [
      { type: 'knock', name: 'Marisol' },
      { type: 'knock_cancel' },
    ]);
    assert.deepEqual(sockets[0].closeCalls, [1000]);
    assert.equal(session.getTargetRoomId(), 'cozy-den');
    assert.deepEqual(session.getActive(), { roomId: 'cozy-den', passcode: 'snow2026' });

    sockets[1].emit('open');
    assert.deepEqual(sockets[1].sent, [{ type: 'knock', name: 'Marisol', passcode: 'snow2026' }]);
  });
});

test('createKnockSession dispatches knock_admitted, knock_denied, knock_expired, room_not_locked, error, and close', () => {
  const { FakeWebSocket, sockets } = createFakeSocketHarness();
  withMockBrowserGlobals(FakeWebSocket, () => {
    const session = createKnockSession();
    const events = [];

    // 1. knock_admitted requires admissionToken; packet without token is ignored
    session.start({
      roomId: 'team-fiesta',
      name: 'Marisol',
      onAdmitted: (token) => events.push(['admitted', token]),
    });
    sockets[0].emit('message', { data: JSON.stringify({ type: 'knock_admitted' }) });
    assert.equal(session.isPending(), true);
    assert.deepEqual(events, []);

    sockets[0].emit('message', {
      data: JSON.stringify({ type: 'knock_admitted', admissionToken: 'tok-123' }),
    });
    assert.equal(session.isPending(), false);
    assert.deepEqual(sockets[0].closeCalls, [1000]);
    assert.deepEqual(events, [['admitted', 'tok-123']]);

    // 2. knock_denied
    session.start({
      roomId: 'team-fiesta',
      name: 'Marisol',
      onDenied: () => events.push(['denied']),
    });
    sockets[1].emit('message', { data: JSON.stringify({ type: 'knock_denied' }) });
    assert.equal(session.isPending(), false);
    assert.deepEqual(sockets[1].closeCalls, [1000]);
    assert.deepEqual(events.at(-1), ['denied']);

    // 3. knock_expired with reason
    session.start({
      roomId: 'team-fiesta',
      name: 'Marisol',
      onExpired: ({ reason }) => events.push(['expired', reason]),
    });
    sockets[2].emit('message', {
      data: JSON.stringify({ type: 'knock_expired', reason: 'room_closed' }),
    });
    assert.equal(session.isPending(), false);
    assert.deepEqual(sockets[2].closeCalls, [1000]);
    assert.deepEqual(events.at(-1), ['expired', 'room_closed']);

    // 4. room_not_locked
    session.start({
      roomId: 'team-fiesta',
      name: 'Marisol',
      onRoomNotLocked: () => events.push(['unlocked']),
      onError: () => events.push(['unexpected-error']),
    });
    sockets[3].emit('message', {
      data: JSON.stringify({ type: 'error', code: 'room_not_locked' }),
    });
    assert.equal(session.isPending(), false);
    assert.deepEqual(sockets[3].closeCalls, [1000]);
    assert.deepEqual(events.at(-1), ['unlocked']);

    // 5. protocol error with code and message
    session.start({
      roomId: 'team-fiesta',
      name: 'Marisol',
      onError: ({ code, message }) => events.push(['error', code, message]),
    });
    sockets[4].emit('message', {
      data: JSON.stringify({ type: 'error', code: 'knock_queue_full', message: 'Queue full' }),
    });
    assert.equal(session.isPending(), false);
    assert.deepEqual(sockets[4].closeCalls, [1000]);
    assert.deepEqual(events.at(-1), ['error', 'knock_queue_full', 'Queue full']);

    // 6. unexpected close
    session.start({
      roomId: 'team-fiesta',
      name: 'Marisol',
      onClose: () => events.push(['closed']),
    });
    sockets[5].emit('close');
    assert.equal(session.isPending(), false);
    assert.deepEqual(events.at(-1), ['closed']);
  });
});

test('createKnockSession ignores ArrayBuffer frames and malformed or non-object JSON payloads', () => {
  const { FakeWebSocket, sockets } = createFakeSocketHarness();
  withMockBrowserGlobals(FakeWebSocket, () => {
    const session = createKnockSession();
    const events = [];

    session.start({
      roomId: 'team-fiesta',
      name: 'Marisol',
      onAdmitted: (token) => events.push(['admitted', token]),
      onDenied: () => events.push(['denied']),
      onExpired: () => events.push(['expired']),
      onRoomNotLocked: () => events.push(['unlocked']),
      onError: () => events.push(['error']),
      onClose: () => events.push(['closed']),
    });

    sockets[0].emit('message', { data: new ArrayBuffer(8) });
    sockets[0].emit('message', { data: '{not-valid-json' });
    sockets[0].emit('message', { data: 'null' });
    sockets[0].emit('message', { data: '42' });

    assert.equal(session.isPending(), true);
    assert.deepEqual(events, []);

    sockets[0].emit('message', {
      data: JSON.stringify({ type: 'knock_admitted', admissionToken: 'tok-ok' }),
    });
    assert.equal(session.isPending(), false);
    assert.deepEqual(events, [['admitted', 'tok-ok']]);
  });
});

test('createKnockSession cancellation respects sendCancel, socket.OPEN, and idle no-op', () => {
  const { FakeWebSocket, sockets } = createFakeSocketHarness();
  withMockBrowserGlobals(FakeWebSocket, () => {
    const session = createKnockSession();
    assert.equal(session.cancel(), false);

    // Custom socket.OPEN overrides WebSocket.OPEN check when present
    session.start({ roomId: 'team-fiesta', name: 'Marisol' });
    sockets[0].OPEN = 99;
    sockets[0].readyState = 99;
    assert.equal(session.cancel({ sendCancel: true }), true);
    assert.deepEqual(sockets[0].sent, [{ type: 'knock_cancel' }]);
    assert.equal(session.isPending(), false);
    assert.equal(session.cancel({ sendCancel: true }), false);

    // sendCancel: false closes socket without sending knock_cancel
    session.start({ roomId: 'team-fiesta', name: 'Marisol' });
    assert.equal(session.cancel({ sendCancel: false }), true);
    assert.deepEqual(sockets[1].sent, []);
    assert.deepEqual(sockets[1].closeCalls, [1000]);

    // CONNECTING socket does not send knock_cancel even when sendCancel is true
    session.start({ roomId: 'team-fiesta', name: 'Marisol' });
    sockets[2].readyState = FakeWebSocket.CONNECTING;
    assert.equal(session.cancel({ sendCancel: true }), true);
    assert.deepEqual(sockets[2].sent, []);
    assert.deepEqual(sockets[2].closeCalls, [1000]);
  });
});

test('createKnockSession ignores stale callbacks and uses closeStaleSocket on stale open', () => {
  const { FakeWebSocket, sockets } = createFakeSocketHarness();
  withMockBrowserGlobals(FakeWebSocket, () => {
    const staleClosed = [];
    const events = [];

    const session = createKnockSession({
      closeStaleSocket: (socket) => {
        staleClosed.push(socket);
        socket.close();
      },
    });

    session.start({
      roomId: 'room-a',
      name: 'Marisol',
      onAdmitted: (token) => events.push(['a-admitted', token]),
      onClose: () => events.push(['a-closed']),
    });
    const firstSocket = sockets[0];
    firstSocket.readyState = FakeWebSocket.CONNECTING;

    // Supersede first session before its socket opens
    session.start({
      roomId: 'room-b',
      name: 'Marisol',
      onAdmitted: (token) => events.push(['b-admitted', token]),
    });

    // Simulate delayed callbacks firing on the stale first socket
    firstSocket.readyState = FakeWebSocket.OPEN;
    firstSocket.emitSaved('open');
    firstSocket.emitSaved('message', {
      data: JSON.stringify({ type: 'knock_admitted', admissionToken: 'stale-tok' }),
    });
    firstSocket.emitSaved('close');

    assert.equal(staleClosed.length, 1);
    assert.equal(staleClosed[0], firstSocket);
    assert.deepEqual(firstSocket.sent, []);
    assert.equal(session.isPending(), true);
    assert.equal(session.getTargetRoomId(), 'room-b');
    assert.deepEqual(events, []);

    // Active second socket still completes normally
    sockets[1].emit('message', {
      data: JSON.stringify({ type: 'knock_admitted', admissionToken: 'fresh-tok' }),
    });
    assert.equal(session.isPending(), false);
    assert.deepEqual(events, [['b-admitted', 'fresh-tok']]);
  });
});

test('createKnockSession sends optional sanitized note, truncates to 120 chars, omits empty notes, and forwards knock_denied reason', () => {
  const { FakeWebSocket, sockets } = createFakeSocketHarness();
  withMockBrowserGlobals(FakeWebSocket, () => {
    const session = createKnockSession();
    const deniedPackets = [];

    // Whitespace-only note is omitted
    session.start({ roomId: 'team-fiesta', name: 'Marisol', note: '   \n\t  ' });
    sockets[0].emit('open');
    assert.deepEqual(sockets[0].sent, [{ type: 'knock', name: 'Marisol' }]);

    // Multi-line note longer than 120 chars is collapsed to single line and truncated
    const longNote = `  Quick\nquestion   on\tQ4 slides ${'x'.repeat(130)}  `;
    session.start({
      roomId: 'team-fiesta',
      name: 'Marisol',
      note: longNote,
      onDenied: (packet) => deniedPackets.push(packet),
    });
    sockets[1].emit('open');
    assert.equal(sockets[1].sent.length, 1);
    assert.equal(sockets[1].sent[0].type, 'knock');
    assert.equal(sockets[1].sent[0].name, 'Marisol');
    assert.equal(sockets[1].sent[0].note.length, 120);
    assert.equal(sockets[1].sent[0].note.includes('\n'), false);
    assert.equal(sockets[1].sent[0].note.startsWith('Quick question on Q4 slides '), true);

    // knock_denied forwards optional reason on packet
    sockets[1].emit('message', {
      data: JSON.stringify({
        type: 'knock_denied',
        knockId: 'k-1',
        roomId: 'team-fiesta',
        reason: 'Wrapping up in 5m',
      }),
    });
    assert.equal(session.isPending(), false);
    assert.equal(deniedPackets.length, 1);
    assert.equal(deniedPackets[0].reason, 'Wrapping up in 5m');
  });
});
