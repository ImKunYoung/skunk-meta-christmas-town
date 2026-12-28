import assert from 'node:assert/strict';
import { once } from 'node:events';
import { test } from 'node:test';
import WebSocket from 'ws';
import { createCityServer } from '../server/index.js';
import { hashPasscode, verifyPasscodeHash } from '../server/room.js';

async function startTestServer(options = {}) {
  const { http, stop } = createCityServer(null, {
    maxConnectionsPerIp: 32,
    maxPlayersPerIp: 32,
    joinRateBurst: 64,
    joinRateIntervalMs: 500,
    ...options,
  });
  http.listen(0, '127.0.0.1');
  await once(http, 'listening');
  const { port } = http.address();
  return {
    origin: `http://127.0.0.1:${port}`,
    wsOrigin: `ws://127.0.0.1:${port}`,
    stop,
  };
}

function connectClient(wsOrigin, origin, roomId = 'main') {
  const url =
    roomId && roomId !== 'main'
      ? `${wsOrigin}/room?room=${encodeURIComponent(roomId)}`
      : `${wsOrigin}/room`;
  const ws = new WebSocket(url, { headers: { origin } });
  ws.on('error', () => {});
  const queue = [];
  const waiters = [];

  ws.on('message', (data, binary) => {
    if (binary) return;
    const packet = JSON.parse(data.toString('utf8'));
    if (waiters.length > 0) {
      const next = waiters.shift();
      next(packet);
    } else {
      queue.push(packet);
    }
  });

  function nextPacket(predicate = () => true, timeoutMs = 4000) {
    return new Promise((resolve, reject) => {
      const idx = queue.findIndex(predicate);
      if (idx !== -1) {
        resolve(queue.splice(idx, 1)[0]);
        return;
      }
      const timer = setTimeout(
        () => reject(new Error('Timed out waiting for WebSocket packet')),
        timeoutMs,
      );
      const check = (packet) => {
        if (predicate(packet)) {
          clearTimeout(timer);
          resolve(packet);
        } else {
          waiters.push(check);
        }
      };
      waiters.push(check);
    });
  }

  return {
    ws,
    async ready() {
      if (ws.readyState !== WebSocket.OPEN) {
        await once(ws, 'open');
      }
    },
    send(payload) {
      ws.send(JSON.stringify(payload));
    },
    nextPacket,
    async close(sendLeave = false) {
      if (ws.readyState === WebSocket.OPEN) {
        if (sendLeave) ws.send(JSON.stringify({ type: 'leave' }));
        const closed = once(ws, 'close');
        ws.close();
        await closed;
      }
    },
  };
}

function createDeferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

test('async hashPasscode and verifyPasscodeHash preserve salt/key format and timing-safe verification', async () => {
  const first = await hashPasscode('marigold-2026');
  const second = await hashPasscode('marigold-2026');

  assert.equal(typeof first.salt, 'string');
  assert.equal(first.salt.length, 32, '16-byte random salt must be 32 hex chars');
  assert.ok(Buffer.isBuffer(first.hash));
  assert.equal(first.hash.length, 32, 'derived scrypt key must be 32 bytes');
  assert.notEqual(first.salt, second.salt, 'salts must be unique per hash');

  assert.equal(await verifyPasscodeHash('marigold-2026', first.salt, first.hash), true);
  assert.equal(await verifyPasscodeHash('wrong-passcode', first.salt, first.hash), false);
  assert.equal(await verifyPasscodeHash('', first.salt, first.hash), false);
  assert.equal(await verifyPasscodeHash('marigold-2026', '', first.hash), false);
  assert.equal(await verifyPasscodeHash('marigold-2026', first.salt, null), false);
});

test('host disconnect during an in-flight room_settings passcode update does not apply stale passcode', async (t) => {
  const gate = createDeferred();
  let hashStarted = false;
  const srv = await startTestServer({
    hashPasscode: async (passcode, salt) => {
      hashStarted = true;
      await gate.promise;
      return hashPasscode(passcode, salt);
    },
  });
  t.after(() => srv.stop());

  const host = connectClient(srv.wsOrigin, srv.origin, 'inflight-host-drop');
  t.after(() => host.close(true));
  await host.ready();
  host.send({ type: 'join', name: 'OriginalHost' });
  await host.nextPacket((p) => p.type === 'welcome');

  const guest = connectClient(srv.wsOrigin, srv.origin, 'inflight-host-drop');
  t.after(() => guest.close(true));
  await guest.ready();
  guest.send({ type: 'join', name: 'NextHost' });
  await guest.nextPacket((p) => p.type === 'welcome');

  host.send({ type: 'room_settings', passcode: 'abandoned-secret', locked: true });
  while (!hashStarted) {
    await new Promise((r) => setTimeout(r, 5));
  }

  // Host disconnects before scrypt resolves; guest is promoted to host
  await host.close(true);
  const promoted = await guest.nextPacket((p) => p.type === 'room_settings');
  assert.equal(promoted.roomSettings.isHost, true);
  assert.equal(promoted.roomSettings.hasPasscode, false);
  assert.equal(promoted.roomSettings.locked, false);

  // Now let the in-flight scrypt finish
  gate.resolve();
  await new Promise((r) => setTimeout(r, 50));

  const summary = await (await fetch(`${srv.origin}/api/rooms`)).json();
  const room = summary.rooms.find((r) => r.id === 'inflight-host-drop');
  assert.ok(room);
  assert.equal(room.hasPasscode, false, 'stale passcode from disconnected host must not apply');
  assert.equal(room.locked, false, 'stale lock state from disconnected host must not apply');

  // New visitor can still join without a passcode
  const newcomer = connectClient(srv.wsOrigin, srv.origin, 'inflight-host-drop');
  t.after(() => newcomer.close(true));
  await newcomer.ready();
  newcomer.send({ type: 'join', name: 'Newcomer' });
  const newcomerWelcome = await newcomer.nextPacket((p) => p.type === 'welcome');
  assert.equal(newcomerWelcome.roomSettings.hasPasscode, false);
});

test('per-socket in-flight guard and stricter cooldown throttle room_settings passcode updates', async (t) => {
  let gate = createDeferred();
  let hashCalls = 0;
  const srv = await startTestServer({
    passcodeUpdateBurst: 2,
    passcodeUpdateIntervalMs: 5_000,
    hashPasscode: async (passcode, salt) => {
      hashCalls += 1;
      await gate.promise;
      return hashPasscode(passcode, salt);
    },
  });
  t.after(() => srv.stop());

  const host = connectClient(srv.wsOrigin, srv.origin, 'throttle-room');
  t.after(() => host.close(true));
  await host.ready();
  host.send({ type: 'join', name: 'Host' });
  await host.nextPacket((p) => p.type === 'welcome');

  // Send 3 passcode updates while the first is still in-flight
  host.send({ type: 'room_settings', passcode: 'pass-1' });
  host.send({ type: 'room_settings', passcode: 'pass-2' });
  host.send({ type: 'room_settings', passcode: 'pass-3' });

  const rej1 = await host.nextPacket((p) => p.type === 'room_settings_rejected');
  const rej2 = await host.nextPacket((p) => p.type === 'room_settings_rejected');
  assert.equal(rej1.reason, 'rate_limited');
  assert.equal(rej2.reason, 'rate_limited');
  assert.equal(hashCalls, 1, 'duplicate in-flight frames must not invoke scrypt');

  gate.resolve();
  const firstApplied = await host.nextPacket((p) => p.type === 'room_settings');
  assert.equal(firstApplied.roomSettings.hasPasscode, true);

  // Second sequential update uses the 2nd burst token
  gate = createDeferred();
  gate.resolve();
  host.send({ type: 'room_settings', passcode: 'pass-4' });
  const secondApplied = await host.nextPacket((p) => p.type === 'room_settings');
  assert.equal(secondApplied.roomSettings.hasPasscode, true);
  assert.equal(hashCalls, 2);

  // Third sequential update exceeds passcodeUpdateBurst=2 and is rejected
  host.send({ type: 'room_settings', passcode: 'pass-5' });
  const cooldownRej = await host.nextPacket((p) => p.type === 'room_settings_rejected');
  assert.equal(cooldownRej.reason, 'rate_limited');
  assert.equal(hashCalls, 2);

  // Non-passcode settings (locked) still work independently of passcode cooldown
  host.send({ type: 'room_settings', locked: true });
  const lockApplied = await host.nextPacket((p) => p.type === 'room_settings');
  assert.equal(lockApplied.roomSettings.locked, true);
});

test('global scrypt concurrency cap rejects excess concurrent joins and host passcode updates', async (t) => {
  const gate = createDeferred();
  let active = 0;
  let maxObserved = 0;
  const srv = await startTestServer({
    maxConcurrentScrypt: 2,
    hashPasscode: async (passcode, salt) => {
      active += 1;
      maxObserved = Math.max(maxObserved, active);
      try {
        await gate.promise;
        return await hashPasscode(passcode, salt);
      } finally {
        active -= 1;
      }
    },
  });
  t.after(() => srv.stop());

  const host1 = connectClient(srv.wsOrigin, srv.origin, 'cap-room-1');
  const host2 = connectClient(srv.wsOrigin, srv.origin, 'cap-room-2');
  const host3 = connectClient(srv.wsOrigin, srv.origin, 'cap-room-3');
  t.after(() => host1.close(true));
  t.after(() => host2.close(true));
  t.after(() => host3.close(true));
  await Promise.all([host1.ready(), host2.ready(), host3.ready()]);

  // Join without passcode first so all 3 are hosts
  host1.send({ type: 'join', name: 'H1' });
  host2.send({ type: 'join', name: 'H2' });
  host3.send({ type: 'join', name: 'H3' });
  await Promise.all([
    host1.nextPacket((p) => p.type === 'welcome'),
    host2.nextPacket((p) => p.type === 'welcome'),
    host3.nextPacket((p) => p.type === 'welcome'),
  ]);

  // Occupy both scrypt slots with host1 and host2
  host1.send({ type: 'room_settings', passcode: 'slot-1' });
  host2.send({ type: 'room_settings', passcode: 'slot-2' });
  while (active < 2) {
    await new Promise((r) => setTimeout(r, 5));
  }

  // 3rd host passcode update must be rejected by global concurrency cap
  host3.send({ type: 'room_settings', passcode: 'slot-3' });
  const host3Rej = await host3.nextPacket((p) => p.type === 'room_settings_rejected');
  assert.equal(host3Rej.reason, 'rate_limited');

  // A new passcode join while cap is saturated must be rejected with join_rate_limited
  const blockedJoin = connectClient(srv.wsOrigin, srv.origin, 'cap-room-4');
  await blockedJoin.ready();
  blockedJoin.send({ type: 'join', name: 'Joiner', passcode: 'new-pass' });
  const joinErr = await blockedJoin.nextPacket((p) => p.type === 'error');
  assert.equal(joinErr.code, 'join_rate_limited');
  await blockedJoin.close();

  assert.equal(maxObserved, 2, 'active scrypt operations must never exceed maxConcurrentScrypt');

  // Release slots and confirm host1/host2 finish cleanly
  gate.resolve();
  const [s1, s2] = await Promise.all([
    host1.nextPacket((p) => p.type === 'room_settings'),
    host2.nextPacket((p) => p.type === 'room_settings'),
  ]);
  assert.equal(s1.roomSettings.hasPasscode, true);
  assert.equal(s2.roomSettings.hasPasscode, true);
});

test('simultaneous joins creating the same new custom room ID create only one room and validate the second client against it', async (t) => {
  const gateA = createDeferred();
  const gateB = createDeferred();
  const srv = await startTestServer({
    maxConcurrentScrypt: 4,
    hashPasscode: async (passcode, salt) => {
      if (passcode === 'alpha-pass') await gateA.promise;
      if (passcode === 'beta-pass') await gateB.promise;
      return hashPasscode(passcode, salt);
    },
  });
  t.after(() => srv.stop());

  const clientA = connectClient(srv.wsOrigin, srv.origin, 'race-room');
  const clientB = connectClient(srv.wsOrigin, srv.origin, 'race-room');
  t.after(() => clientA.close(true));
  t.after(() => clientB.close(true));
  await Promise.all([clientA.ready(), clientB.ready()]);

  // Both attempt to create 'race-room' simultaneously with different passcodes
  clientA.send({ type: 'join', name: 'Alice', passcode: 'alpha-pass' });
  clientB.send({ type: 'join', name: 'Bob', passcode: 'beta-pass' });

  // Also test per-socket join in-flight guard: duplicate join on clientA is ignored
  clientA.send({ type: 'join', name: 'AliceDup', passcode: 'alpha-pass' });

  await new Promise((r) => setTimeout(r, 20));

  // Let Alice finish first -> creates room and becomes host
  gateA.resolve();
  const aliceWelcome = await clientA.nextPacket((p) => p.type === 'welcome');
  assert.equal(aliceWelcome.roomId, 'race-room');
  assert.equal(aliceWelcome.roomSettings.isHost, true);
  assert.equal(aliceWelcome.roomSettings.hasPasscode, true);

  // Let Bob finish second -> must re-check rooms map and fail passcode verification
  gateB.resolve();
  const bobErr = await clientB.nextPacket((p) => p.type === 'error');
  assert.equal(bobErr.code, 'invalid_passcode');

  const summary = await (await fetch(`${srv.origin}/api/rooms`)).json();
  const raceRooms = summary.rooms.filter((r) => r.id === 'race-room');
  assert.equal(raceRooms.length, 1);
  assert.equal(raceRooms[0].players, 1);
  assert.equal(raceRooms[0].hasPasscode, true);
});

test('concurrent GET /api/rooms requests complete and interleave while a 4-host x 4-update room_settings passcode burst is in flight', async (t) => {
  const gate = createDeferred();
  let inFlight = 0;
  let completedHashes = 0;
  const allStarted = createDeferred();

  const srv = await startTestServer({
    maxConnectionsPerIp: 16,
    maxPlayersPerIp: 4,
    maxConcurrentScrypt: 4,
    hashPasscode: async (passcode, salt) => {
      inFlight += 1;
      if (inFlight === 4) allStarted.resolve();
      try {
        await gate.promise;
        const result = await hashPasscode(passcode, salt);
        completedHashes += 1;
        return result;
      } finally {
        inFlight -= 1;
      }
    },
  });
  t.after(() => srv.stop());

  const hosts = [];
  for (let i = 0; i < 4; i++) {
    const client = connectClient(srv.wsOrigin, srv.origin, `burst-room-${i}`);
    t.after(() => client.close(true));
    await client.ready();
    client.send({ type: 'join', name: `Host${i}` });
    await client.nextPacket((p) => p.type === 'welcome');
    hosts.push(client);
  }

  // Fire 16 room_settings passcode updates (4 hosts x 4 updates)
  for (const host of hosts) {
    for (let j = 0; j < 4; j++) {
      host.send({ type: 'room_settings', passcode: `inert-marker-${j}` });
    }
  }

  // Wait until all 4 hosts have an asynchronous passcode hash in flight
  await allStarted.promise;
  assert.equal(inFlight, 4, 'expected 4 concurrent in-flight passcode hashes');
  assert.equal(
    completedHashes,
    0,
    'expected passcode hashes to remain pending before gate release',
  );

  // Verify concurrent GET /api/rooms requests complete and interleave while hashes are in flight
  const probes = await Promise.all(
    Array.from({ length: 6 }, async () => {
      const res = await fetch(`${srv.origin}/api/rooms`);
      assert.equal(res.status, 200);
      return res.json();
    }),
  );
  assert.equal(
    inFlight,
    4,
    'GET /api/rooms must complete while passcode hashes are still in flight',
  );
  assert.equal(
    completedHashes,
    0,
    'GET /api/rooms must interleave before in-flight passcode hashes resolve',
  );
  for (const summary of probes) {
    const burstRooms = summary.rooms.filter((r) => r.id.startsWith('burst-room-'));
    assert.equal(burstRooms.length, 4, 'expected all 4 burst rooms in /api/rooms snapshot');
  }

  // Release the in-flight hashes and verify all 4 hosts apply their passcodes cleanly
  gate.resolve();
  const applied = await Promise.all(
    hosts.map((host) => host.nextPacket((p) => p.type === 'room_settings')),
  );
  for (const packet of applied) {
    assert.equal(packet.roomSettings.hasPasscode, true);
  }
  assert.equal(completedHashes, 4, 'expected all 4 accepted passcode hashes to complete');
  assert.equal(inFlight, 0, 'expected zero in-flight passcode hashes after completion');

  const finalSummary = await (await fetch(`${srv.origin}/api/rooms`)).json();
  const finalBurstRooms = finalSummary.rooms.filter((r) => r.id.startsWith('burst-room-'));
  assert.equal(finalBurstRooms.length, 4);
  for (const room of finalBurstRooms) {
    assert.equal(room.hasPasscode, true);
  }
});

test('in-flight guest join with old passcode is rejected when host rotates passcode during async verification', async (t) => {
  const verifyStarted = createDeferred();
  const verifyGate = createDeferred();
  let pausedOnce = false;

  const srv = await startTestServer({
    verifyPasscodeHash: async (passcode, salt, expectedHash) => {
      if (!pausedOnce && passcode === 'pass-old') {
        pausedOnce = true;
        verifyStarted.resolve();
        await verifyGate.promise;
      }
      return verifyPasscodeHash(passcode, salt, expectedHash);
    },
  });
  t.after(() => srv.stop());

  const host = connectClient(srv.wsOrigin, srv.origin, 'passcode-rotate-race');
  t.after(() => host.close(true));
  await host.ready();
  host.send({ type: 'join', name: 'Host', passcode: 'pass-old' });
  const hostWelcome = await host.nextPacket((p) => p.type === 'welcome');
  assert.equal(hostWelcome.roomSettings.isHost, true);
  assert.equal(hostWelcome.roomSettings.hasPasscode, true);

  // Guest begins joining with the old passcode; pause its async scrypt verification
  const staleGuest = connectClient(srv.wsOrigin, srv.origin, 'passcode-rotate-race');
  t.after(() => staleGuest.close(true));
  await staleGuest.ready();
  staleGuest.send({ type: 'join', name: 'StaleGuest', passcode: 'pass-old' });
  await verifyStarted.promise;

  // Host rotates passcode to pass-new while staleGuest's verification is in flight
  host.send({ type: 'room_settings', passcode: 'pass-new' });
  const rotated = await host.nextPacket((p) => p.type === 'room_settings');
  assert.equal(rotated.roomSettings.hasPasscode, true);

  // Release staleGuest's scrypt verification; it must be rejected because passcodeGeneration changed
  verifyGate.resolve();
  const guestErr = await staleGuest.nextPacket((p) => p.type === 'error');
  assert.equal(guestErr.code, 'invalid_passcode');

  const summaryAfterReject = await (await fetch(`${srv.origin}/api/rooms`)).json();
  const roomAfterReject = summaryAfterReject.rooms.find((r) => r.id === 'passcode-rotate-race');
  assert.ok(roomAfterReject);
  assert.equal(roomAfterReject.players, 1, 'guest with revoked passcode must not be admitted');

  // A new guest joining with the rotated passcode succeeds
  const validGuest = connectClient(srv.wsOrigin, srv.origin, 'passcode-rotate-race');
  t.after(() => validGuest.close(true));
  await validGuest.ready();
  validGuest.send({ type: 'join', name: 'ValidGuest', passcode: 'pass-new' });
  const validWelcome = await validGuest.nextPacket((p) => p.type === 'welcome');
  assert.equal(validWelcome.roomId, 'passcode-rotate-race');
  assert.equal(validWelcome.roomSettings.hasPasscode, true);
});

test('in-flight guest join with valid passcode succeeds if host clears passcode during async verification', async (t) => {
  const verifyStarted = createDeferred();
  const verifyGate = createDeferred();

  const srv = await startTestServer({
    verifyPasscodeHash: async (passcode, salt, expectedHash) => {
      verifyStarted.resolve();
      await verifyGate.promise;
      return verifyPasscodeHash(passcode, salt, expectedHash);
    },
  });
  t.after(() => srv.stop());

  const host = connectClient(srv.wsOrigin, srv.origin, 'passcode-clear-race');
  t.after(() => host.close(true));
  await host.ready();
  host.send({ type: 'join', name: 'Host', passcode: 'pass-old' });
  await host.nextPacket((p) => p.type === 'welcome');

  const guest = connectClient(srv.wsOrigin, srv.origin, 'passcode-clear-race');
  t.after(() => guest.close(true));
  await guest.ready();
  guest.send({ type: 'join', name: 'Guest', passcode: 'pass-old' });
  await verifyStarted.promise;

  // Host clears the passcode while guest's verification is in flight
  host.send({ type: 'room_settings', passcode: '' });
  const cleared = await host.nextPacket((p) => p.type === 'room_settings');
  assert.equal(cleared.roomSettings.hasPasscode, false);

  verifyGate.resolve();
  const guestWelcome = await guest.nextPacket((p) => p.type === 'welcome');
  assert.equal(guestWelcome.roomId, 'passcode-clear-race');
  assert.equal(guestWelcome.roomSettings.hasPasscode, false);
});
