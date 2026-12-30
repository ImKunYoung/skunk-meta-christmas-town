import assert from 'node:assert/strict';
import { once } from 'node:events';
import { test } from 'node:test';
import { createArrivalKnockController } from '../src/arrival-knock.js';
import { createHudRoomSwitcherController } from '../src/hud-room-switcher.js';
import { createHudToastController } from '../src/hud-toasts.js';
import { setLocale, t } from '../src/i18n.js';
import { connectRoomClient, startRoomServer } from './helpers/room-ws-harness.js';

const SERVER_OPTIONS = {
  maxConnectionsPerIp: 40,
  maxPlayersPerIp: 40,
  joinRateBurst: 64,
  joinRateIntervalMs: 500,
  knockRateBurst: 32,
  knockRateIntervalMs: 500,
};

async function createLockedRoom(t, srv, roomId, { hostName = 'Host', passcode = null } = {}) {
  const host = connectRoomClient(t, srv.origin, { roomId });
  await host.ready();
  const joinPayload = { type: 'join', name: hostName };
  if (passcode) joinPayload.passcode = passcode;
  host.send(joinPayload);
  const welcome = await host.nextPacket((p) => p.type === 'welcome');
  host.send({ type: 'room_settings', locked: true });
  const settings = await host.nextPacket((p) => p.type === 'room_settings');
  assert.equal(settings.roomSettings.locked, true);
  return { host, welcome };
}

test('knock_request goes only to host, non-host knock_decision is ignored, and admission token is single-use while room stays locked', async (t) => {
  const srv = await startRoomServer(t, SERVER_OPTIONS);

  // Host creates room and lets a non-host member join before locking.
  const host = connectRoomClient(t, srv.origin, { roomId: 'team-fiesta' });
  t.after(() => host.close(true));
  await host.ready();
  host.send({ type: 'join', name: 'Host' });
  await host.nextPacket((p) => p.type === 'welcome');

  const member = connectRoomClient(t, srv.origin, { roomId: 'team-fiesta' });
  t.after(() => member.close(true));
  await member.ready();
  member.send({ type: 'join', name: 'Member' });
  await member.nextPacket((p) => p.type === 'welcome');

  host.send({ type: 'room_settings', locked: true });
  await host.nextPacket((p) => p.type === 'room_settings');
  await member.nextPacket((p) => p.type === 'room_settings');

  // Guest knocks on the locked room.
  const guestKnock = connectRoomClient(t, srv.origin, { roomId: 'team-fiesta' });
  t.after(() => guestKnock.close(false));
  await guestKnock.ready();
  guestKnock.send({ type: 'knock', name: 'Marisol' });

  const ack = await guestKnock.nextPacket((p) => p.type === 'knock_pending');
  assert.equal(ack.roomId, 'team-fiesta');
  assert.ok(typeof ack.knockId === 'string' && ack.knockId.length > 0);

  const req = await host.nextPacket((p) => p.type === 'knock_request');
  assert.equal(req.knockId, ack.knockId);
  assert.equal(req.name, 'Marisol');
  assert.equal(req.roomId, 'team-fiesta');

  // Non-host member must NOT have received knock_request and cannot admit.
  await new Promise((r) => setTimeout(r, 60));
  assert.equal(
    member.inbox.some((p) => p.type === 'knock_request'),
    false,
  );
  member.send({ type: 'knock_decision', knockId: req.knockId, decision: 'admit' });
  await new Promise((r) => setTimeout(r, 60));
  assert.equal(
    guestKnock.inbox.some((p) => p.type === 'knock_admitted'),
    false,
  );

  // Host admits Marisol.
  host.send({ type: 'knock_decision', knockId: req.knockId, decision: 'admit' });
  const admitted = await guestKnock.nextPacket((p) => p.type === 'knock_admitted');
  assert.equal(admitted.knockId, req.knockId);
  assert.equal(admitted.roomId, 'team-fiesta');
  assert.ok(typeof admitted.admissionToken === 'string' && admitted.admissionToken.length >= 16);

  const resolved = await host.nextPacket((p) => p.type === 'knock_resolved');
  assert.equal(resolved.knockId, req.knockId);
  assert.equal(resolved.reason, 'admitted');

  const modResult = await host.nextPacket((p) => p.type === 'host_moderation_result');
  assert.equal(modResult.action, 'knock_admit');
  assert.equal(modResult.targetName, 'Marisol');

  // Marisol joins with her single-use admission token while room remains locked.
  const guestJoin = connectRoomClient(t, srv.origin, { roomId: 'team-fiesta' });
  t.after(() => guestJoin.close(true));
  await guestJoin.ready();
  guestJoin.send({
    type: 'join',
    name: 'Marisol',
    admissionToken: admitted.admissionToken,
  });
  const guestWelcome = await guestJoin.nextPacket((p) => p.type === 'welcome');
  assert.equal(guestWelcome.roomId, 'team-fiesta');
  assert.equal(guestWelcome.roomSettings.locked, true);

  // Another visitor without a token is still blocked by room_locked.
  const uninvited = connectRoomClient(t, srv.origin, { roomId: 'team-fiesta' });
  t.after(() => uninvited.close(false));
  await uninvited.ready();
  uninvited.send({ type: 'join', name: 'Stranger' });
  const lockedErr = await uninvited.nextPacket((p) => p.type === 'error');
  assert.equal(lockedErr.code, 'room_locked');

  // Reusing Marisol's spent admission token is rejected.
  const replay = connectRoomClient(t, srv.origin, { roomId: 'team-fiesta' });
  t.after(() => replay.close(false));
  await replay.ready();
  replay.send({
    type: 'join',
    name: 'MarisolAgain',
    admissionToken: admitted.admissionToken,
  });
  const replayErr = await replay.nextPacket((p) => p.type === 'error');
  assert.equal(replayErr.code, 'room_locked');
});

test('pre-join knock validates name, room existence, open rooms, and passcode', async (t) => {
  const srv = await startRoomServer(t, SERVER_OPTIONS);

  // 1. Non-existent room
  const ghost = connectRoomClient(t, srv.origin, { roomId: 'no-such-room' });
  t.after(() => ghost.close(false));
  await ghost.ready();
  ghost.send({ type: 'knock', name: 'Clara' });
  assert.equal((await ghost.nextPacket((p) => p.type === 'error')).code, 'room_not_found');

  // 2. Main plaza (always open) -> room_not_locked
  const openKnock = connectRoomClient(t, srv.origin, { roomId: 'main' });
  t.after(() => openKnock.close(false));
  await openKnock.ready();
  openKnock.send({ type: 'knock', name: 'Clara' });
  assert.equal((await openKnock.nextPacket((p) => p.type === 'error')).code, 'room_not_locked');

  // 3. Locked + passcode-protected room
  const { host } = await createLockedRoom(t, srv, 'secret-lodge', { passcode: 'snow2026' });

  // Invalid name
  const badName = connectRoomClient(t, srv.origin, { roomId: 'secret-lodge' });
  t.after(() => badName.close(false));
  await badName.ready();
  badName.send({ type: 'knock', name: '   ' });
  assert.equal((await badName.nextPacket((p) => p.type === 'error')).code, 'invalid_name');

  // Missing passcode
  const noPass = connectRoomClient(t, srv.origin, { roomId: 'secret-lodge' });
  t.after(() => noPass.close(false));
  await noPass.ready();
  noPass.send({ type: 'knock', name: 'Clara' });
  assert.equal((await noPass.nextPacket((p) => p.type === 'error')).code, 'passcode_required');

  // Wrong passcode
  const wrongPass = connectRoomClient(t, srv.origin, { roomId: 'secret-lodge' });
  t.after(() => wrongPass.close(false));
  await wrongPass.ready();
  wrongPass.send({ type: 'knock', name: 'Clara', passcode: 'wrong' });
  assert.equal((await wrongPass.nextPacket((p) => p.type === 'error')).code, 'invalid_passcode');

  // Valid passcode succeeds and admission token works; changing passcode invalidates token
  const goodPass = connectRoomClient(t, srv.origin, { roomId: 'secret-lodge' });
  t.after(() => goodPass.close(false));
  await goodPass.ready();
  goodPass.send({ type: 'knock', name: 'Clara', passcode: 'snow2026' });
  const req = await host.nextPacket((p) => p.type === 'knock_request');
  host.send({ type: 'knock_decision', knockId: req.knockId, decision: 'admit' });
  const admitted = await goodPass.nextPacket((p) => p.type === 'knock_admitted');

  // Host rotates passcode before Clara redeems her token -> token rejected
  host.send({ type: 'room_settings', passcode: 'newcode99' });
  await host.nextPacket((p) => p.type === 'room_settings');
  await new Promise((r) => setTimeout(r, 40));

  const lateJoin = connectRoomClient(t, srv.origin, { roomId: 'secret-lodge' });
  t.after(() => lateJoin.close(false));
  await lateJoin.ready();
  lateJoin.send({
    type: 'join',
    name: 'Clara',
    passcode: 'newcode99',
    admissionToken: admitted.admissionToken,
  });
  assert.equal((await lateJoin.nextPacket((p) => p.type === 'error')).code, 'room_locked');
});

test('unauthenticated knocks against unlisted rooms return uniform room_not_found identical to missing rooms', async (t) => {
  const pubOrigin = 'https://town.example';
  const srv = await startRoomServer(t, {
    ...SERVER_OPTIONS,
    publicOrigin: pubOrigin,
    maxPendingKnocksPerRoom: 1,
    knockDenyCooldownMs: 5000,
  });

  const hostHeaders = { Host: 'town.example', 'X-Forwarded-For': '10.0.9.1' };
  const probeHeaders = { Host: 'town.example', 'X-Forwarded-For': '10.0.9.2' };

  // 1. Unlisted open custom room
  const openHost = connectRoomClient(t, srv.origin, {
    roomId: 'unlisted-open-probe',
    headers: { origin: pubOrigin, ...hostHeaders },
  });
  t.after(() => openHost.close(true));
  await openHost.ready();
  openHost.send({ type: 'join', name: 'OpenHost', unlisted: true });
  const openWelcome = await openHost.nextPacket((p) => p.type === 'welcome');
  assert.equal(openWelcome.roomSettings.unlisted, true);
  assert.equal(openWelcome.roomSettings.locked, false);

  // 2. Unlisted locked custom room without passcode
  const lockedHost = connectRoomClient(t, srv.origin, {
    roomId: 'unlisted-locked-nopass',
    headers: { origin: pubOrigin, ...hostHeaders },
  });
  t.after(() => lockedHost.close(true));
  await lockedHost.ready();
  lockedHost.send({ type: 'join', name: 'LockedHost', unlisted: true });
  await lockedHost.nextPacket((p) => p.type === 'welcome');
  lockedHost.send({ type: 'room_settings', locked: true });
  const lockedSettings = await lockedHost.nextPacket((p) => p.type === 'room_settings');
  assert.equal(lockedSettings.roomSettings.unlisted, true);
  assert.equal(lockedSettings.roomSettings.locked, true);
  assert.equal(lockedSettings.roomSettings.hasPasscode, false);

  // 3. Unlisted locked + passcode custom room
  const passHost = connectRoomClient(t, srv.origin, {
    roomId: 'unlisted-locked-probe',
    headers: { origin: pubOrigin, ...hostHeaders },
  });
  t.after(() => passHost.close(true));
  await passHost.ready();
  passHost.send({ type: 'join', name: 'PassHost', unlisted: true, passcode: 'aurora26' });
  await passHost.nextPacket((p) => p.type === 'welcome');

  // Have probe IP join and get kicked before locking, to verify kicked_by_host is not leaked
  const probeMember = connectRoomClient(t, srv.origin, {
    roomId: 'unlisted-locked-probe',
    headers: { origin: pubOrigin, ...probeHeaders },
  });
  t.after(() => probeMember.close(false));
  await probeMember.ready();
  probeMember.send({ type: 'join', name: 'ProbeMember', passcode: 'aurora26' });
  const probeMemberWelcome = await probeMember.nextPacket((p) => p.type === 'welcome');
  passHost.send({ type: 'kick', targetId: probeMemberWelcome.self.id });
  await passHost.nextPacket((p) => p.type === 'host_moderation_result');

  passHost.send({ type: 'room_settings', locked: true });
  const passSettings = await passHost.nextPacket((p) => p.type === 'room_settings');
  assert.equal(passSettings.roomSettings.unlisted, true);
  assert.equal(passSettings.roomSettings.locked, true);
  assert.equal(passSettings.roomSettings.hasPasscode, true);

  // Confirm GET /api/rooms hides all unlisted rooms
  const roomsRes = await fetch(`${srv.origin}/api/rooms`, {
    headers: { Host: 'town.example' },
  });
  assert.equal(roomsRes.status, 200);
  const roomsBody = await roomsRes.json();
  assert.deepEqual(
    roomsBody.rooms.map((r) => r.id),
    ['main'],
  );

  // Helper to send a knock frame and assert uniform room_not_found error packet
  async function expectUniformNotFound(roomId, payload, headers = probeHeaders) {
    const client = connectRoomClient(t, srv.origin, {
      roomId: roomId,
      headers: { origin: pubOrigin, ...headers },
    });
    t.after(() => client.close(false));
    await client.ready();
    client.send({ type: 'knock', name: 'Probe', ...payload });
    return client.nextPacket((p) => p.type === 'error');
  }

  const missingErr = await expectUniformNotFound('nonexistent-probe-room', {});
  assert.equal(missingErr.code, 'room_not_found');

  // Unlisted open room -> identical room_not_found (not room_not_locked)
  const unlistedOpenErr = await expectUniformNotFound('unlisted-open-probe', {});
  assert.deepEqual(unlistedOpenErr, missingErr);

  // Unlisted locked room without passcode -> identical room_not_found
  const unlistedLockedErr = await expectUniformNotFound('unlisted-locked-nopass', {});
  assert.deepEqual(unlistedLockedErr, missingErr);

  // Unlisted locked+passcode room without passcode -> identical room_not_found (not passcode_required or kicked_by_host)
  const unlistedNoPassErr = await expectUniformNotFound('unlisted-locked-probe', {});
  assert.deepEqual(unlistedNoPassErr, missingErr);

  // Unlisted locked+passcode room with wrong passcode -> identical room_not_found (not invalid_passcode or kicked_by_host)
  const unlistedWrongPassErr = await expectUniformNotFound('unlisted-locked-probe', {
    passcode: 'wrong-pass',
  });
  assert.deepEqual(unlistedWrongPassErr, missingErr);

  // Authorized knock from a non-kicked IP with valid passcode succeeds and fills queue (cap=1)
  const invitedHeaders = { Host: 'town.example', 'X-Forwarded-For': '10.0.9.3' };
  const invited = connectRoomClient(t, srv.origin, {
    roomId: 'unlisted-locked-probe',
    headers: { origin: pubOrigin, ...invitedHeaders },
  });
  t.after(() => invited.close(false));
  await invited.ready();
  invited.send({ type: 'knock', name: 'Invited', passcode: 'aurora26' });
  const pending = await invited.nextPacket((p) => p.type === 'knock_pending');
  assert.equal(pending.roomId, 'unlisted-locked-probe');
  const hostReq = await passHost.nextPacket((p) => p.type === 'knock_request');
  assert.equal(hostReq.name, 'Invited');

  // While knock queue is full, unauthenticated probe still receives room_not_found (not knock_queue_full)
  const otherHeaders = { Host: 'town.example', 'X-Forwarded-For': '10.0.9.4' };
  const queueFullNoPass = await expectUniformNotFound('unlisted-locked-probe', {}, otherHeaders);
  assert.deepEqual(queueFullNoPass, missingErr);
  const queueFullWrongPass = await expectUniformNotFound(
    'unlisted-locked-probe',
    { passcode: 'nope' },
    otherHeaders,
  );
  assert.deepEqual(queueFullWrongPass, missingErr);

  // Concurrent burst exceeding maxConcurrentScrypt against both a locked passcode-protected
  // unlisted room and a missing room must uniformly return room_not_found (close code 1008)
  // and never leak join_rate_limited (close code 1013).
  async function runConcurrentWrongPassKnocks(roomId, count, ip) {
    const headers = { Host: 'town.example', 'X-Forwarded-For': ip };
    const clients = [];
    for (let i = 0; i < count; i += 1) {
      const client = connectRoomClient(t, srv.origin, {
        roomId,
        headers: { origin: pubOrigin, ...headers },
      });
      t.after(() => client.close(false));
      clients.push(client);
    }
    await Promise.all(clients.map((client) => client.ready()));
    return Promise.all(
      clients.map(async (client, i) => {
        const closePromise = once(client.ws, 'close');
        const errPromise = client.nextPacket((p) => p.type === 'error');
        client.send({
          type: 'knock',
          name: `BurstProbe${i}`,
          passcode: 'wrong-passcode-marker',
        });
        const [err, [closeCode]] = await Promise.all([errPromise, closePromise]);
        return { err, closeCode };
      }),
    );
  }

  // Default maxConcurrentScrypt is 2, so 3 concurrent knocks saturate scrypt slots
  const burstCount = 3;
  const unlistedBurst = await runConcurrentWrongPassKnocks(
    'unlisted-locked-probe',
    burstCount,
    '10.0.9.5',
  );
  const missingBurst = await runConcurrentWrongPassKnocks(
    'nonexistent-probe-room',
    burstCount,
    '10.0.9.6',
  );
  const unlistedOpenBurst = await runConcurrentWrongPassKnocks(
    'unlisted-open-probe',
    burstCount,
    '10.0.9.7',
  );
  for (const results of [unlistedBurst, missingBurst, unlistedOpenBurst]) {
    assert.equal(results.length, burstCount);
    for (const { err, closeCode } of results) {
      assert.deepEqual(err, missingErr);
      assert.equal(closeCode, 1008);
    }
  }

  // Authorized knock with valid passcode sees real knock_queue_full after passcode verification
  const secondInvited = connectRoomClient(t, srv.origin, {
    roomId: 'unlisted-locked-probe',
    headers: { origin: pubOrigin, ...otherHeaders },
  });
  t.after(() => secondInvited.close(false));
  await secondInvited.ready();
  secondInvited.send({ type: 'knock', name: 'Invited2', passcode: 'aurora26' });
  assert.equal(
    (await secondInvited.nextPacket((p) => p.type === 'error')).code,
    'knock_queue_full',
  );

  // Host admits first authorized visitor and they can join the unlisted room
  passHost.send({ type: 'knock_decision', knockId: hostReq.knockId, decision: 'admit' });
  const admitted = await invited.nextPacket((p) => p.type === 'knock_admitted');
  const invitedJoin = connectRoomClient(t, srv.origin, {
    roomId: 'unlisted-locked-probe',
    headers: { origin: pubOrigin, ...invitedHeaders },
  });
  t.after(() => invitedJoin.close(true));
  await invitedJoin.ready();
  invitedJoin.send({
    type: 'join',
    name: 'Invited',
    passcode: 'aurora26',
    admissionToken: admitted.admissionToken,
  });
  const invitedWelcome = await invitedJoin.nextPacket((p) => p.type === 'welcome');
  assert.equal(invitedWelcome.roomId, 'unlisted-locked-probe');
  assert.equal(invitedWelcome.roomSettings.unlisted, true);

  // Direct join to unlisted open room still works
  const directJoin = connectRoomClient(t, srv.origin, {
    roomId: 'unlisted-open-probe',
    headers: { origin: pubOrigin, ...otherHeaders },
  });
  t.after(() => directJoin.close(true));
  await directJoin.ready();
  directJoin.send({ type: 'join', name: 'DirectGuest' });
  const directWelcome = await directJoin.nextPacket((p) => p.type === 'welcome');
  assert.equal(directWelcome.roomId, 'unlisted-open-probe');
});

test('missing and unlisted knocks equalize scrypt work only when passcode is non-empty and mask scrypt saturation', async (t) => {
  const pubOrigin = 'https://town.example';
  let verifyCalls = 0;
  let releaseGate = null;
  let gatePromise = null;
  let targetVerifyCalls = 0;
  let resolveTargetVerifyCalls = null;

  function armGate(expectedCalls) {
    targetVerifyCalls = expectedCalls;
    gatePromise = new Promise((resolve) => {
      releaseGate = resolve;
    });
    return new Promise((resolve) => {
      resolveTargetVerifyCalls = resolve;
    });
  }

  function disarmGate() {
    const done = releaseGate;
    releaseGate = null;
    gatePromise = null;
    targetVerifyCalls = 0;
    resolveTargetVerifyCalls = null;
    done?.();
  }

  const srv = await startRoomServer(t, {
    ...SERVER_OPTIONS,
    publicOrigin: pubOrigin,
    maxConcurrentScrypt: 2,
    verifyPasscodeHash: async () => {
      verifyCalls += 1;
      if (targetVerifyCalls > 0 && verifyCalls >= targetVerifyCalls) {
        const notify = resolveTargetVerifyCalls;
        resolveTargetVerifyCalls = null;
        targetVerifyCalls = 0;
        notify?.();
      }
      if (gatePromise) {
        await gatePromise;
      }
      return false;
    },
  });
  t.after(() => srv.stop());
  t.after(() => disarmGate());

  const hostHeaders = { Host: 'town.example', 'X-Forwarded-For': '10.0.10.1' };
  const unlistedHost = connectRoomClient(t, srv.origin, {
    roomId: 'unlisted-scrypt-room',
    headers: { origin: pubOrigin, ...hostHeaders },
  });
  t.after(() => unlistedHost.close(true));
  await unlistedHost.ready();
  unlistedHost.send({ type: 'join', name: 'Host', unlisted: true, passcode: 'secret-pass' });
  await unlistedHost.nextPacket((p) => p.type === 'welcome');
  unlistedHost.send({ type: 'room_settings', locked: true });
  await unlistedHost.nextPacket((p) => p.type === 'room_settings');

  const listedHost = connectRoomClient(t, srv.origin, {
    roomId: 'listed-scrypt-room',
    headers: { origin: pubOrigin, ...hostHeaders },
  });
  t.after(() => listedHost.close(true));
  await listedHost.ready();
  listedHost.send({ type: 'join', name: 'ListedHost', passcode: 'listed-pass' });
  await listedHost.nextPacket((p) => p.type === 'welcome');
  listedHost.send({ type: 'room_settings', locked: true });
  await listedHost.nextPacket((p) => p.type === 'room_settings');

  async function sendKnockAndWait(roomId, payload, ip) {
    const client = connectRoomClient(t, srv.origin, {
      roomId,
      headers: { origin: pubOrigin, Host: 'town.example', 'X-Forwarded-For': ip },
    });
    t.after(() => client.close(false));
    await client.ready();
    const closePromise = once(client.ws, 'close');
    const errPromise = client.nextPacket((p) => p.type === 'error');
    client.send({ type: 'knock', name: 'Probe', ...payload });
    const [err, [closeCode]] = await Promise.all([errPromise, closePromise]);
    return { err, closeCode };
  }

  // Empty passcode knocks on missing and unlisted rooms skip scrypt
  verifyCalls = 0;
  const emptyMissing = await sendKnockAndWait('nonexistent-scrypt-room', {}, '10.0.10.2');
  const emptyUnlisted = await sendKnockAndWait(
    'unlisted-scrypt-room',
    { passcode: '   ' },
    '10.0.10.2',
  );
  assert.equal(verifyCalls, 0);
  assert.equal(emptyMissing.err.code, 'room_not_found');
  assert.equal(emptyMissing.closeCode, 1008);
  assert.equal(emptyUnlisted.err.code, 'room_not_found');
  assert.equal(emptyUnlisted.closeCode, 1008);

  // Non-empty passcode knock on missing room invokes dummy scrypt once
  verifyCalls = 0;
  const nonEmptyMissing = await sendKnockAndWait(
    'nonexistent-scrypt-room',
    { passcode: 'wrong-pass' },
    '10.0.10.3',
  );
  assert.equal(verifyCalls, 1);
  assert.equal(nonEmptyMissing.err.code, 'room_not_found');
  assert.equal(nonEmptyMissing.closeCode, 1008);

  // Helper to run maxConcurrentScrypt + 1 concurrent knocks while holding the scrypt gate
  async function runSaturatedBurst(roomId, ip) {
    verifyCalls = 0;
    const slotsFilled = armGate(2);
    const clients = [];
    try {
      for (let i = 0; i < 3; i += 1) {
        const client = connectRoomClient(t, srv.origin, {
          roomId,
          headers: { origin: pubOrigin, Host: 'town.example', 'X-Forwarded-For': ip },
        });
        t.after(() => client.close(false));
        clients.push(client);
      }
      await Promise.all(clients.map((client) => client.ready()));
      const resultPromises = clients.map(async (client, i) => {
        const closePromise = once(client.ws, 'close');
        const errPromise = client.nextPacket((p) => p.type === 'error');
        client.send({ type: 'knock', name: `Sat${i}`, passcode: 'wrong-pass' });
        const [err, [closeCode]] = await Promise.all([errPromise, closePromise]);
        return { code: err.code, closeCode };
      });
      // Wait deterministically until both scrypt slots are occupied and the 3rd
      // overflow knock has already been rejected while the gate is still held.
      await slotsFilled;
      await Promise.race(resultPromises);
      assert.equal(verifyCalls, 2);
      disarmGate();
      return await Promise.all(resultPromises);
    } finally {
      disarmGate();
    }
  }

  const unlistedBurst = await runSaturatedBurst('unlisted-scrypt-room', '10.0.10.4');
  assert.deepEqual(unlistedBurst, [
    { code: 'room_not_found', closeCode: 1008 },
    { code: 'room_not_found', closeCode: 1008 },
    { code: 'room_not_found', closeCode: 1008 },
  ]);

  const missingBurst = await runSaturatedBurst('nonexistent-scrypt-room', '10.0.10.5');
  assert.deepEqual(missingBurst, unlistedBurst);

  // Listed locked passcode room still surfaces join_rate_limited (1013) on saturation
  const listedBurst = await runSaturatedBurst('listed-scrypt-room', '10.0.10.6');
  const listedSummary = listedBurst.map((r) => `${r.code}:${r.closeCode}`).sort();
  assert.deepEqual(listedSummary, [
    'invalid_passcode:1008',
    'invalid_passcode:1008',
    'join_rate_limited:1013',
  ]);
});

test('kicked IP cannot knock on the room it was kicked from', async (t) => {
  const pubOrigin = 'https://town.example';
  const srv = await startRoomServer(t, { ...SERVER_OPTIONS, publicOrigin: pubOrigin });

  const host = connectRoomClient(t, srv.origin, {
    roomId: 'kick-room',
    headers: { origin: pubOrigin, Host: 'town.example', 'X-Forwarded-For': '10.0.0.1' },
  });
  t.after(() => host.close(true));
  await host.ready();
  host.send({ type: 'join', name: 'Host' });
  await host.nextPacket((p) => p.type === 'welcome');

  const troublemaker = connectRoomClient(t, srv.origin, {
    roomId: 'kick-room',
    headers: { origin: pubOrigin, Host: 'town.example', 'X-Forwarded-For': '10.0.0.2' },
  });
  t.after(() => troublemaker.close(false));
  await troublemaker.ready();
  troublemaker.send({ type: 'join', name: 'Rowdy' });
  const rowdyWelcome = await troublemaker.nextPacket((p) => p.type === 'welcome');

  host.send({ type: 'kick', targetId: rowdyWelcome.self.id });
  await host.nextPacket((p) => p.type === 'host_moderation_result');
  host.send({ type: 'room_settings', locked: true });
  await host.nextPacket((p) => p.type === 'room_settings');

  const knockAgain = connectRoomClient(t, srv.origin, {
    roomId: 'kick-room',
    headers: { origin: pubOrigin, Host: 'town.example', 'X-Forwarded-For': '10.0.0.2' },
  });
  t.after(() => knockAgain.close(false));
  await knockAgain.ready();
  knockAgain.send({ type: 'knock', name: 'Rowdy' });
  const err = await knockAgain.nextPacket((p) => p.type === 'error');
  assert.equal(err.code, 'kicked_by_host');
});

test('admission token is bound to visitor IP and expires after knockAdmissionTtlMs', async (t) => {
  const pubOrigin = 'https://town.example';
  const srv = await startRoomServer(t, {
    ...SERVER_OPTIONS,
    publicOrigin: pubOrigin,
    knockAdmissionTtlMs: 120,
  });

  const host = connectRoomClient(t, srv.origin, {
    roomId: 'ip-bound',
    headers: { origin: pubOrigin, Host: 'town.example', 'X-Forwarded-For': '10.0.1.1' },
  });
  t.after(() => host.close(true));
  await host.ready();
  host.send({ type: 'join', name: 'Host' });
  await host.nextPacket((p) => p.type === 'welcome');
  host.send({ type: 'room_settings', locked: true });
  await host.nextPacket((p) => p.type === 'room_settings');

  // Guest knocks from 10.0.1.2
  const guest = connectRoomClient(t, srv.origin, {
    roomId: 'ip-bound',
    headers: { origin: pubOrigin, Host: 'town.example', 'X-Forwarded-For': '10.0.1.2' },
  });
  t.after(() => guest.close(false));
  await guest.ready();
  guest.send({ type: 'knock', name: 'Guest' });
  const req = await host.nextPacket((p) => p.type === 'knock_request');
  host.send({ type: 'knock_decision', knockId: req.knockId, decision: 'admit' });
  const admitted = await guest.nextPacket((p) => p.type === 'knock_admitted');

  // Different IP trying to use Guest's token is rejected
  const thief = connectRoomClient(t, srv.origin, {
    roomId: 'ip-bound',
    headers: { origin: pubOrigin, Host: 'town.example', 'X-Forwarded-For': '10.0.1.9' },
  });
  t.after(() => thief.close(false));
  await thief.ready();
  thief.send({ type: 'join', name: 'Thief', admissionToken: admitted.admissionToken });
  assert.equal((await thief.nextPacket((p) => p.type === 'error')).code, 'room_locked');

  // After TTL expires, even Guest's own IP is rejected
  await new Promise((r) => setTimeout(r, 170));
  const late = connectRoomClient(t, srv.origin, {
    roomId: 'ip-bound',
    headers: { origin: pubOrigin, Host: 'town.example', 'X-Forwarded-For': '10.0.1.2' },
  });
  t.after(() => late.close(false));
  await late.ready();
  late.send({ type: 'join', name: 'Guest', admissionToken: admitted.admissionToken });
  assert.equal((await late.nextPacket((p) => p.type === 'error')).code, 'room_locked');
});

test('denial enforces post-denial cooldown, pending knock cap, and IP knock rate limit', async (t) => {
  const pubOrigin = 'https://town.example';
  const srv = await startRoomServer(t, {
    ...SERVER_OPTIONS,
    publicOrigin: pubOrigin,
    knockDenyCooldownMs: 180,
    maxPendingKnocksPerRoom: 2,
    knockRateBurst: 2,
    knockRateIntervalMs: 5000,
  });

  const host = connectRoomClient(t, srv.origin, {
    roomId: 'limits-room',
    headers: { origin: pubOrigin, Host: 'town.example', 'X-Forwarded-For': '10.0.2.1' },
  });
  t.after(() => host.close(true));
  await host.ready();
  host.send({ type: 'join', name: 'Host' });
  await host.nextPacket((p) => p.type === 'welcome');
  host.send({ type: 'room_settings', locked: true });
  await host.nextPacket((p) => p.type === 'room_settings');

  // Guest A knocked and denied -> cooldown applies
  const gA = connectRoomClient(t, srv.origin, {
    roomId: 'limits-room',
    headers: { origin: pubOrigin, Host: 'town.example', 'X-Forwarded-For': '10.0.2.2' },
  });
  t.after(() => gA.close(false));
  await gA.ready();
  gA.send({ type: 'knock', name: 'Alice' });
  const reqA = await host.nextPacket((p) => p.type === 'knock_request');
  host.send({ type: 'knock_decision', knockId: reqA.knockId, decision: 'deny' });
  const denied = await gA.nextPacket((p) => p.type === 'knock_denied');
  assert.equal(denied.knockId, reqA.knockId);
  const resolved = await host.nextPacket((p) => p.type === 'knock_resolved');
  assert.equal(resolved.reason, 'denied');

  // Immediate re-knock hits cooldown
  const gA2 = connectRoomClient(t, srv.origin, {
    roomId: 'limits-room',
    headers: { origin: pubOrigin, Host: 'town.example', 'X-Forwarded-For': '10.0.2.2' },
  });
  t.after(() => gA2.close(false));
  await gA2.ready();
  gA2.send({ type: 'knock', name: 'Alice' });
  assert.equal((await gA2.nextPacket((p) => p.type === 'error')).code, 'knock_denied_cooldown');

  // Fill pending cap of 2 using distinct IPs
  const gB = connectRoomClient(t, srv.origin, {
    roomId: 'limits-room',
    headers: { origin: pubOrigin, Host: 'town.example', 'X-Forwarded-For': '10.0.2.3' },
  });
  t.after(() => gB.close(false));
  await gB.ready();
  gB.send({ type: 'knock', name: 'Bob' });
  await host.nextPacket((p) => p.type === 'knock_request' && p.name === 'Bob');

  const gC = connectRoomClient(t, srv.origin, {
    roomId: 'limits-room',
    headers: { origin: pubOrigin, Host: 'town.example', 'X-Forwarded-For': '10.0.2.4' },
  });
  t.after(() => gC.close(false));
  await gC.ready();
  gC.send({ type: 'knock', name: 'Cara' });
  await host.nextPacket((p) => p.type === 'knock_request' && p.name === 'Cara');

  // 3rd simultaneous pending knock hits knock_queue_full
  const gD = connectRoomClient(t, srv.origin, {
    roomId: 'limits-room',
    headers: { origin: pubOrigin, Host: 'town.example', 'X-Forwarded-For': '10.0.2.5' },
  });
  t.after(() => gD.close(false));
  await gD.ready();
  gD.send({ type: 'knock', name: 'Dan' });
  assert.equal((await gD.nextPacket((p) => p.type === 'error')).code, 'knock_queue_full');

  // Cancel Bob so there is room, then verify per-IP knock rate limit (burst=2)
  gB.send({ type: 'knock_cancel' });
  const cancelResolved = await host.nextPacket((p) => p.type === 'knock_resolved');
  assert.equal(cancelResolved.reason, 'cancelled');

  // IP 10.0.2.6 knocks twice (cancels each) -> 3rd attempt hits knock_rate_limited
  for (let i = 0; i < 2; i += 1) {
    const gSpam = connectRoomClient(t, srv.origin, {
      roomId: 'limits-room',
      headers: { origin: pubOrigin, Host: 'town.example', 'X-Forwarded-For': '10.0.2.6' },
    });
    await gSpam.ready();
    gSpam.send({ type: 'knock', name: `Spam${i}` });
    await host.nextPacket((p) => p.type === 'knock_request' && p.name === `Spam${i}`);
    gSpam.send({ type: 'knock_cancel' });
    await host.nextPacket((p) => p.type === 'knock_resolved');
    await gSpam.close(false);
  }
  const gSpam3 = connectRoomClient(t, srv.origin, {
    roomId: 'limits-room',
    headers: { origin: pubOrigin, Host: 'town.example', 'X-Forwarded-For': '10.0.2.6' },
  });
  t.after(() => gSpam3.close(false));
  await gSpam3.ready();
  gSpam3.send({ type: 'knock', name: 'Spam3' });
  assert.equal((await gSpam3.nextPacket((p) => p.type === 'error')).code, 'knock_rate_limited');
});

test('pending knock expires after knockTtlMs and notifies both guest and host', async (t) => {
  const srv = await startRoomServer(t, { ...SERVER_OPTIONS, knockTtlMs: 120 });

  const { host } = await createLockedRoom(t, srv, 'ttl-room');
  const guest = connectRoomClient(t, srv.origin, { roomId: 'ttl-room' });
  t.after(() => guest.close(false));
  await guest.ready();
  guest.send({ type: 'knock', name: 'Sleepy' });

  const req = await host.nextPacket((p) => p.type === 'knock_request');
  const expired = await guest.nextPacket((p) => p.type === 'knock_expired');
  assert.equal(expired.knockId, req.knockId);
  assert.equal(expired.reason, 'expired');

  const resolved = await host.nextPacket((p) => p.type === 'knock_resolved');
  assert.equal(resolved.knockId, req.knockId);
  assert.equal(resolved.reason, 'expired');
});

test('host leave forwards active knocks to newly promoted host, and room close expires them', async (t) => {
  const srv = await startRoomServer(t, SERVER_OPTIONS);

  const host1 = connectRoomClient(t, srv.origin, { roomId: 'handoff-room' });
  t.after(() => host1.close(true));
  await host1.ready();
  host1.send({ type: 'join', name: 'HostOne' });
  await host1.nextPacket((p) => p.type === 'welcome');

  const host2 = connectRoomClient(t, srv.origin, { roomId: 'handoff-room' });
  t.after(() => host2.close(true));
  await host2.ready();
  host2.send({ type: 'join', name: 'HostTwo' });
  await host2.nextPacket((p) => p.type === 'welcome');

  host1.send({ type: 'room_settings', locked: true });
  await host1.nextPacket((p) => p.type === 'room_settings');
  await host2.nextPacket((p) => p.type === 'room_settings');

  const guest = connectRoomClient(t, srv.origin, { roomId: 'handoff-room' });
  t.after(() => guest.close(false));
  await guest.ready();
  guest.send({ type: 'knock', name: 'WaitingGuest' });
  const req1 = await host1.nextPacket((p) => p.type === 'knock_request');

  // Original host leaves -> HostTwo becomes host and receives forwarded knock_request
  await host1.close(true);
  const promoted = await host2.nextPacket(
    (p) => p.type === 'room_settings' && p.roomSettings?.isHost === true,
  );
  assert.equal(promoted.roomSettings.isHost, true);
  const forwarded = await host2.nextPacket((p) => p.type === 'knock_request');
  assert.equal(forwarded.knockId, req1.knockId);
  assert.equal(forwarded.name, 'WaitingGuest');

  // Now last occupant (HostTwo) leaves -> room closes and guest receives knock_expired (room_closed)
  await host2.close(true);
  const closedNotice = await guest.nextPacket((p) => p.type === 'knock_expired');
  assert.equal(closedNotice.knockId, req1.knockId);
  assert.equal(closedNotice.reason, 'room_closed');
});

test('unlocking a locked room auto-admits pending knocks', async (t) => {
  const srv = await startRoomServer(t, SERVER_OPTIONS);

  const { host } = await createLockedRoom(t, srv, 'unlock-room');
  const guest = connectRoomClient(t, srv.origin, { roomId: 'unlock-room' });
  t.after(() => guest.close(false));
  await guest.ready();
  guest.send({ type: 'knock', name: 'Lucky' });
  const req = await host.nextPacket((p) => p.type === 'knock_request');

  host.send({ type: 'room_settings', locked: false });
  const admitted = await guest.nextPacket((p) => p.type === 'knock_admitted');
  assert.equal(admitted.knockId, req.knockId);
  assert.ok(admitted.admissionToken);

  const resolved = await host.nextPacket((p) => p.type === 'knock_resolved');
  assert.equal(resolved.knockId, req.knockId);
  assert.equal(resolved.reason, 'unlocked');
});

test('room capacity blocks new knocks and prevents admitting when room becomes full', async (t) => {
  const srv = await startRoomServer(t, SERVER_OPTIONS);

  const roomsRes = await fetch(`${srv.origin}/api/rooms`);
  const { capacityPerRoom } = await roomsRes.json();

  // Fill room to capacityPerRoom - 1 so one slot remains for knock creation
  const occupants = [];
  for (let i = 0; i < capacityPerRoom - 1; i += 1) {
    const client = connectRoomClient(t, srv.origin, { roomId: 'full-room' });
    t.after(() => client.close(true));
    await client.ready();
    client.send({ type: 'join', name: `Player${i}` });
    await client.nextPacket((p) => p.type === 'welcome');
    occupants.push(client);
  }
  const host = occupants[0];
  host.send({ type: 'room_settings', locked: true });
  await host.nextPacket((p) => p.type === 'room_settings');

  // Two guests knock while 1 slot is open
  const g1 = connectRoomClient(t, srv.origin, { roomId: 'full-room' });
  t.after(() => g1.close(false));
  await g1.ready();
  g1.send({ type: 'knock', name: 'First' });
  const req1 = await host.nextPacket((p) => p.type === 'knock_request' && p.name === 'First');

  const g2 = connectRoomClient(t, srv.origin, { roomId: 'full-room' });
  t.after(() => g2.close(false));
  await g2.ready();
  g2.send({ type: 'knock', name: 'Second' });
  const req2 = await host.nextPacket((p) => p.type === 'knock_request' && p.name === 'Second');

  // Admit g1 and have g1 join -> room is now at capacityPerRoom
  host.send({ type: 'knock_decision', knockId: req1.knockId, decision: 'admit' });
  const adm1 = await g1.nextPacket((p) => p.type === 'knock_admitted');
  const g1Join = connectRoomClient(t, srv.origin, { roomId: 'full-room' });
  t.after(() => g1Join.close(true));
  await g1Join.ready();
  g1Join.send({ type: 'join', name: 'First', admissionToken: adm1.admissionToken });
  await g1Join.nextPacket((p) => p.type === 'welcome');

  // Now admitting g2 fails with room_full
  host.send({ type: 'knock_decision', knockId: req2.knockId, decision: 'admit' });
  const g2Err = await g2.nextPacket((p) => p.type === 'error');
  assert.equal(g2Err.code, 'room_full');
  const hostFull = await host.nextPacket(
    (p) => p.type === 'host_moderation_result' && p.action === 'knock_room_full',
  );
  assert.equal(hostFull.targetName, 'Second');

  // New knock against the full room is immediately rejected with room_full
  const g3 = connectRoomClient(t, srv.origin, { roomId: 'full-room' });
  t.after(() => g3.close(false));
  await g3.ready();
  g3.send({ type: 'knock', name: 'Third' });
  assert.equal((await g3.nextPacket((p) => p.type === 'error')).code, 'room_full');
});

test('createHudToastController renders doorbell toast with Admit/Deny, +1 queue badge, and dismissByKey', () => {
  setLocale('en');
  function makeEl(tag = 'div') {
    const listeners = new Map();
    const attrs = new Map();
    const classSet = new Set();
    const el = {
      tagName: tag.toUpperCase(),
      hidden: false,
      type: '',
      className: '',
      textContent: '',
      children: [],
      dataset: {},
      classList: {
        add: (...cls) => {
          for (const c of cls) classSet.add(c);
        },
        remove: (...cls) => {
          for (const c of cls) classSet.delete(c);
        },
        toggle: (c, force) => (force ? classSet.add(c) : classSet.delete(c)),
        contains: (c) => classSet.has(c),
      },
      setAttribute: (k, v) => attrs.set(k, String(v)),
      setAttributeNS: (_ns, k, v) => attrs.set(k, String(v)),
      getAttribute: (k) => attrs.get(k) ?? null,
      removeAttribute: (k) => attrs.delete(k),
      addEventListener: (ev, fn) => listeners.set(ev, fn),
      click: () => listeners.get('click')?.({ stopPropagation() {} }),
      append(...nodes) {
        this.children.push(...nodes);
      },
      replaceChildren(...nodes) {
        this.children = [...nodes];
      },
      contains: () => false,
      querySelectorAll(sel) {
        const cls = sel.startsWith('.') ? sel.slice(1) : sel;
        const out = [];
        const walk = (node) => {
          for (const child of node.children ?? []) {
            if (child.className?.split(/\s+/).includes(cls) || child.classList?.contains?.(cls)) {
              out.push(child);
            }
            walk(child);
          }
        };
        walk(this);
        return out;
      },
      querySelector(sel) {
        return this.querySelectorAll(sel)[0] ?? null;
      },
    };
    return el;
  }

  const prevDoc = globalThis.document;
  globalThis.document = {
    createElement: (tag) => makeEl(tag),
    createElementNS: (_ns, tag) => makeEl(tag),
    createTextNode: (text) => ({ textContent: text }),
    activeElement: null,
  };
  try {
    const interactiveToast = makeEl('div');
    interactiveToast.hidden = true;
    const statusToast = makeEl('div');
    statusToast.hidden = true;
    const announcements = [];

    const controller = createHudToastController({
      interactiveToast,
      statusToast,
      t,
      announcer: {
        announcePolite: (msg) => announcements.push(msg),
        announceAssertive: (msg) => announcements.push(msg),
      },
      restoreFocusBeforeHide: () => {},
      segmentText: (text) => [{ text, keycap: false }],
      buildLangNodes: (segments) => segments.map((s) => ({ textContent: s.text })),
      createVoiceIcon: (id, cls) => {
        const svg = makeEl('svg');
        svg.className = cls;
        svg.dataset.icon = id;
        return svg;
      },
    });

    const decisions = [];
    controller.showToast(
      t('knock.toastTitle', { name: 'Marisol' }),
      t('knock.toastDetail', { room: 'team-fiesta' }),
      {
        key: 'knock:k1',
        iconId: 'icon-bell',
        durationMs: 60_000,
        actions: [
          {
            label: t('knock.admitAction'),
            onAction: () => decisions.push('admit:k1'),
          },
          {
            label: t('knock.denyAction'),
            secondary: true,
            onAction: () => decisions.push('deny:k1'),
          },
        ],
      },
    );
    assert.equal(interactiveToast.hidden, false);
    const strong1 = interactiveToast.children[0].children.find((c) => c.tagName === 'STRONG');
    assert.equal(strong1.children[0].textContent, 'Marisol is knocking');
    const btns1 = interactiveToast.querySelectorAll('.event-toast-action');
    assert.equal(btns1.length, 2);
    assert.equal(btns1[0].textContent, 'Admit');
    assert.equal(btns1[1].textContent, 'Deny');

    // Second knock queues with +1 badge
    controller.showToast(
      t('knock.toastTitle', { name: 'Mateo' }),
      t('knock.toastDetail', { room: 'team-fiesta' }),
      {
        key: 'knock:k2',
        iconId: 'icon-bell',
        durationMs: 60_000,
        actions: [
          {
            label: t('knock.admitAction'),
            onAction: () => decisions.push('admit:k2'),
          },
          {
            label: t('knock.denyAction'),
            secondary: true,
            onAction: () => decisions.push('deny:k2'),
          },
        ],
      },
    );
    const badge = interactiveToast.querySelector('.event-toast-queue-badge');
    assert.ok(badge, 'expected queue badge for 2nd queued knock');
    assert.equal(badge.querySelector('.event-toast-queue-count')?.textContent, '+1 more');

    // Dismissing k1 by key promotes k2 automatically
    controller.dismissByKey('knock:k1');
    const strong2 = interactiveToast.children[0].children.find((c) => c.tagName === 'STRONG');
    assert.equal(strong2.children[0].textContent, 'Mateo is knocking');
    assert.equal(interactiveToast.querySelector('.event-toast-queue-badge'), null);

    // Clicking Admit on k2 fires action and hides toast
    const btns2 = interactiveToast.querySelectorAll('.event-toast-action');
    btns2[0].click();
    assert.deepEqual(decisions, ['admit:k2']);
    assert.equal(interactiveToast.hidden, true);
    assert.ok(announcements.some((m) => m.includes('Marisol is knocking')));
    controller.dismissAll();
  } finally {
    globalThis.document = prevDoc;
  }
});

test('createArrivalKnockController handles waiting, cancel, passcode error, and admission', () => {
  setLocale('en');
  const prevWs = globalThis.WebSocket;
  const prevWindow = globalThis.window;
  const sent = [];
  const sockets = [];

  class FakeWebSocket {
    static OPEN = 1;
    static CLOSED = 3;
    constructor(url) {
      this.url = url;
      this.readyState = FakeWebSocket.OPEN;
      this.listeners = new Map();
      sockets.push(this);
    }
    addEventListener(type, fn) {
      if (!this.listeners.has(type)) this.listeners.set(type, new Set());
      this.listeners.get(type).add(fn);
    }
    removeEventListener(type, fn) {
      this.listeners.get(type)?.delete(fn);
    }
    send(data) {
      sent.push(JSON.parse(data));
    }
    close() {
      this.readyState = FakeWebSocket.CLOSED;
    }
    emit(type, event = {}) {
      for (const fn of [...(this.listeners.get(type) ?? [])]) fn(event);
    }
  }

  globalThis.WebSocket = FakeWebSocket;
  globalThis.window = {
    location: { href: 'http://127.0.0.1:8080/', protocol: 'http:', host: '127.0.0.1:8080' },
  };
  try {
    const classSet = new Set();
    const entryButton = { disabled: false };
    const entryStatus = {
      textContent: '',
      classList: {
        add: (c) => classSet.add(c),
        remove: (c) => classSet.delete(c),
        contains: (c) => classSet.has(c),
      },
    };
    const knockCancelButton = { hidden: true };
    let focusedPasscode = false;
    const roomPasscodeField = { hidden: true, dataset: {} };
    const roomPasscodeInput = {
      setAttribute() {},
      removeAttribute() {},
      focus() {
        focusedPasscode = true;
      },
    };
    const roomPasscodeError = { hidden: true, textContent: '' };
    const statusHistory = [];
    const admittedTokens = [];
    let unlockedCount = 0;

    const controller = createArrivalKnockController({
      entryButton,
      entryStatus,
      knockCancelButton,
      roomPasscodeField,
      roomPasscodeInput,
      roomPasscodeError,
      announcer: { announcePolite() {}, announceAssertive() {} },
      formatRoomName: (id) => id,
      setEntryStatus: (key, vars) => statusHistory.push(t(key, vars)),
      isWorldLoaded: () => true,
      fetchRoomOccupancy: () => {},
      onAdmitted: (token) => admittedTokens.push(token),
      onRoomUnlocked: () => {
        unlockedCount += 1;
      },
    });

    // 1. Start knock -> open -> admitted
    controller.start({ roomId: 'team-fiesta', name: 'Marisol' });
    assert.equal(controller.isPending(), true);
    assert.equal(knockCancelButton.hidden, false);
    assert.equal(entryButton.disabled, true);
    sockets[0].emit('open');
    assert.deepEqual(sent[0], { type: 'knock', name: 'Marisol' });

    sockets[0].emit('message', {
      data: JSON.stringify({
        type: 'knock_admitted',
        knockId: 'k1',
        roomId: 'team-fiesta',
        admissionToken: 'tok-abc',
      }),
    });
    assert.equal(controller.isPending(), false);
    assert.deepEqual(admittedTokens, ['tok-abc']);
    assert.equal(knockCancelButton.hidden, true);

    // 2. Start knock -> passcode_required focuses passcode field
    controller.start({ roomId: 'team-fiesta', name: 'Marisol' });
    sockets[1].emit('open');
    sockets[1].emit('message', {
      data: JSON.stringify({ type: 'error', code: 'passcode_required' }),
    });
    assert.equal(focusedPasscode, true);
    assert.equal(roomPasscodeField.hidden, false);
    assert.equal(entryStatus.classList.contains('is-error'), true);

    // 3. Start knock -> cancel sends knock_cancel
    controller.start({ roomId: 'team-fiesta', name: 'Marisol' });
    sockets[2].emit('open');
    controller.cancel({ sendCancel: true, showCancelledStatus: true });
    assert.deepEqual(sent[sent.length - 1], { type: 'knock_cancel' });
    assert.equal(controller.isPending(), false);
    assert.equal(statusHistory[statusHistory.length - 1], 'Knock request cancelled.');

    // 4. room_not_locked triggers onRoomUnlocked
    controller.start({ roomId: 'team-fiesta', name: 'Marisol' });
    sockets[3].emit('open');
    sockets[3].emit('message', {
      data: JSON.stringify({ type: 'error', code: 'room_not_locked' }),
    });
    assert.equal(unlockedCount, 1);
  } finally {
    globalThis.WebSocket = prevWs;
    globalThis.window = prevWindow;
  }
});

test('createArrivalKnockController preserves keyboard focus across knock transitions', () => {
  setLocale('en');
  const prevWs = globalThis.WebSocket;
  const prevWindow = globalThis.window;
  const prevDoc = globalThis.document;
  const sockets = [];

  class FakeWebSocket {
    static OPEN = 1;
    static CLOSED = 3;
    constructor(url) {
      this.url = url;
      this.readyState = FakeWebSocket.OPEN;
      this.listeners = new Map();
      sockets.push(this);
    }
    addEventListener(type, fn) {
      if (!this.listeners.has(type)) this.listeners.set(type, new Set());
      this.listeners.get(type).add(fn);
    }
    removeEventListener(type, fn) {
      this.listeners.get(type)?.delete(fn);
    }
    send() {}
    close() {
      this.readyState = FakeWebSocket.CLOSED;
    }
    emit(type, event = {}) {
      for (const fn of [...(this.listeners.get(type) ?? [])]) fn(event);
    }
  }

  const doc = {
    activeElement: null,
    contains: () => true,
  };
  function makeFocusable(id, { hidden = false, disabled = false, parentElement = null } = {}) {
    const el = {
      id,
      hidden,
      disabled,
      parentElement,
      isConnected: true,
      ownerDocument: doc,
      focusCalls: 0,
      setAttribute() {},
      removeAttribute() {},
      focus() {
        el.focusCalls += 1;
        doc.activeElement = el;
      },
    };
    return el;
  }

  globalThis.WebSocket = FakeWebSocket;
  globalThis.window = {
    location: { href: 'http://127.0.0.1:8080/', protocol: 'http:', host: '127.0.0.1:8080' },
  };
  globalThis.document = doc;

  try {
    const classSet = new Set();
    const entryButton = makeFocusable('join-button');
    const knockCancelButton = makeFocusable('knock-cancel-button', { hidden: true });
    const visitorNameInput = makeFocusable('visitor-name');
    const otherControl = makeFocusable('room-switcher-summary');
    const roomPasscodeField = { hidden: true, dataset: {} };
    const roomPasscodeInput = makeFocusable('room-passcode-input', {
      parentElement: roomPasscodeField,
    });
    const roomPasscodeError = { hidden: true, textContent: '' };
    const entryStatus = {
      textContent: '',
      classList: {
        add: (c) => classSet.add(c),
        remove: (c) => classSet.delete(c),
        contains: (c) => classSet.has(c),
      },
    };
    let worldLoaded = true;

    const controller = createArrivalKnockController({
      entryButton,
      entryStatus,
      knockCancelButton,
      visitorNameInput,
      roomPasscodeField,
      roomPasscodeInput,
      roomPasscodeError,
      announcer: { announcePolite() {}, announceAssertive() {} },
      formatRoomName: (id) => id,
      setEntryStatus() {},
      isWorldLoaded: () => worldLoaded,
      fetchRoomOccupancy: () => {},
      onAdmitted: () => {},
      onRoomUnlocked: () => {},
    });

    // 1. start() moves focus from entryButton to knockCancelButton
    entryButton.focus();
    assert.equal(doc.activeElement, entryButton);
    controller.start({ roomId: 'team-fiesta', name: 'Marisol' });
    assert.equal(knockCancelButton.hidden, false);
    assert.equal(entryButton.disabled, true);
    assert.equal(doc.activeElement, knockCancelButton);

    // 2. cancel() restores focus from knockCancelButton to entryButton when world is loaded
    controller.cancel({ sendCancel: true, showCancelledStatus: true });
    assert.equal(entryButton.disabled, false);
    assert.equal(knockCancelButton.hidden, true);
    assert.equal(doc.activeElement, entryButton);

    // 3. cancel() falls back to visitorNameInput when world is not yet loaded
    controller.start({ roomId: 'team-fiesta', name: 'Marisol' });
    assert.equal(doc.activeElement, knockCancelButton);
    worldLoaded = false;
    controller.cancel({ sendCancel: true, showCancelledStatus: true });
    assert.equal(entryButton.disabled, true);
    assert.equal(knockCancelButton.hidden, true);
    assert.equal(doc.activeElement, visitorNameInput);
    worldLoaded = true;
    entryButton.disabled = false;

    // 4. knock_denied restores focus from knockCancelButton to entryButton
    entryButton.focus();
    controller.start({ roomId: 'team-fiesta', name: 'Marisol' });
    assert.equal(doc.activeElement, knockCancelButton);
    sockets[sockets.length - 1].emit('message', {
      data: JSON.stringify({ type: 'knock_denied', knockId: 'k1', roomId: 'team-fiesta' }),
    });
    assert.equal(entryButton.disabled, false);
    assert.equal(knockCancelButton.hidden, true);
    assert.equal(doc.activeElement, entryButton);

    // 5. knock_expired restores focus from knockCancelButton to entryButton
    controller.start({ roomId: 'team-fiesta', name: 'Marisol' });
    assert.equal(doc.activeElement, knockCancelButton);
    sockets[sockets.length - 1].emit('message', {
      data: JSON.stringify({
        type: 'knock_expired',
        knockId: 'k2',
        roomId: 'team-fiesta',
        reason: 'timeout',
      }),
    });
    assert.equal(entryButton.disabled, false);
    assert.equal(knockCancelButton.hidden, true);
    assert.equal(doc.activeElement, entryButton);

    // 6. socket close restores focus from knockCancelButton to entryButton
    controller.start({ roomId: 'team-fiesta', name: 'Marisol' });
    assert.equal(doc.activeElement, knockCancelButton);
    sockets[sockets.length - 1].emit('close');
    assert.equal(entryButton.disabled, false);
    assert.equal(knockCancelButton.hidden, true);
    assert.equal(doc.activeElement, entryButton);

    // 7. passcode_required moves focus directly to roomPasscodeInput without hopping to entryButton
    controller.start({ roomId: 'team-fiesta', name: 'Marisol' });
    assert.equal(doc.activeElement, knockCancelButton);
    const entryFocusBeforePasscode = entryButton.focusCalls;
    sockets[sockets.length - 1].emit('message', {
      data: JSON.stringify({ type: 'error', code: 'passcode_required' }),
    });
    assert.equal(roomPasscodeField.hidden, false);
    assert.equal(knockCancelButton.hidden, true);
    assert.equal(doc.activeElement, roomPasscodeInput);
    assert.equal(entryButton.focusCalls, entryFocusBeforePasscode);

    // 8. passcode_required still focuses roomPasscodeInput when focus is outside knock buttons
    roomPasscodeField.hidden = true;
    otherControl.focus();
    controller.start({ roomId: 'team-fiesta', name: 'Marisol' });
    assert.equal(doc.activeElement, otherControl);
    sockets[sockets.length - 1].emit('message', {
      data: JSON.stringify({ type: 'error', code: 'passcode_required' }),
    });
    assert.equal(doc.activeElement, roomPasscodeInput);

    // 9. knock_admitted and room_not_locked transfer focus off hidden knockCancelButton
    roomPasscodeField.hidden = true;
    entryButton.focus();
    controller.start({ roomId: 'team-fiesta', name: 'Marisol' });
    assert.equal(doc.activeElement, knockCancelButton);
    sockets[sockets.length - 1].emit('message', {
      data: JSON.stringify({
        type: 'knock_admitted',
        knockId: 'k3',
        roomId: 'team-fiesta',
        admissionToken: 'tok-1',
      }),
    });
    assert.equal(knockCancelButton.hidden, true);
    assert.equal(doc.activeElement, visitorNameInput);

    entryButton.disabled = false;
    entryButton.focus();
    controller.start({ roomId: 'team-fiesta', name: 'Marisol' });
    assert.equal(doc.activeElement, knockCancelButton);
    sockets[sockets.length - 1].emit('message', {
      data: JSON.stringify({ type: 'error', code: 'room_not_locked' }),
    });
    assert.equal(knockCancelButton.hidden, true);
    assert.equal(doc.activeElement, visitorNameInput);

    // 10. Focus on an unrelated control stays untouched across start, cancel, and non-passcode error
    entryButton.disabled = false;
    otherControl.focus();
    controller.start({ roomId: 'team-fiesta', name: 'Marisol' });
    assert.equal(doc.activeElement, otherControl);
    controller.cancel({ sendCancel: true, showCancelledStatus: true });
    assert.equal(doc.activeElement, otherControl);

    controller.start({ roomId: 'team-fiesta', name: 'Marisol' });
    assert.equal(doc.activeElement, otherControl);
    sockets[sockets.length - 1].emit('message', {
      data: JSON.stringify({ type: 'knock_denied', knockId: 'k4', roomId: 'team-fiesta' }),
    });
    assert.equal(doc.activeElement, otherControl);
  } finally {
    globalThis.WebSocket = prevWs;
    globalThis.window = prevWindow;
    globalThis.document = prevDoc;
  }
});

test('createHudRoomSwitcherController opens inline knock prompt for locked rooms and auto-switches on knock_admitted', () => {
  setLocale('en');
  const prevDoc = globalThis.document;
  const prevWindow = globalThis.window;
  const prevWs = globalThis.WebSocket;
  const sent = [];
  const sockets = [];

  class FakeWebSocket {
    static OPEN = 1;
    static CLOSED = 3;
    constructor(url) {
      this.url = url;
      this.readyState = FakeWebSocket.OPEN;
      this.listeners = new Map();
      sockets.push(this);
    }
    addEventListener(type, fn) {
      if (!this.listeners.has(type)) this.listeners.set(type, new Set());
      this.listeners.get(type).add(fn);
    }
    removeEventListener(type, fn) {
      this.listeners.get(type)?.delete(fn);
    }
    send(data) {
      sent.push(JSON.parse(data));
    }
    close() {
      this.readyState = FakeWebSocket.CLOSED;
    }
    emit(type, event = {}) {
      for (const fn of [...(this.listeners.get(type) ?? [])]) fn(event);
    }
  }

  function makeEl(tag, id = '') {
    const listeners = new Map();
    const attrs = new Map();
    const classes = new Set();
    const el = {
      tagName: tag.toUpperCase(),
      id,
      type: '',
      value: '',
      hidden: false,
      disabled: false,
      open: false,
      placeholder: '',
      textContent: '',
      dataset: {},
      childNodes: [],
      parentNode: null,
      classList: {
        add(...names) {
          for (const n of names) if (n) classes.add(n);
        },
        remove(...names) {
          for (const n of names) classes.delete(n);
        },
        toggle(name, force) {
          if (force) classes.add(name);
          else classes.delete(name);
        },
        contains(name) {
          return classes.has(name);
        },
      },
      get className() {
        return [...classes].join(' ');
      },
      set className(val) {
        classes.clear();
        for (const n of String(val).split(/\s+/)) if (n) classes.add(n);
      },
      setAttribute(k, v) {
        attrs.set(k, String(v));
      },
      getAttribute(k) {
        return attrs.get(k) ?? null;
      },
      removeAttribute(k) {
        attrs.delete(k);
      },
      addEventListener(ev, fn) {
        if (!listeners.has(ev)) listeners.set(ev, []);
        listeners.get(ev).push(fn);
      },
      click() {
        for (const fn of listeners.get('click') ?? []) fn({ preventDefault() {} });
      },
      submit() {
        for (const fn of listeners.get('submit') ?? []) fn({ preventDefault() {} });
      },
      focus() {},
      append(...nodes) {
        for (const n of nodes) {
          if (typeof n === 'object' && n) n.parentNode = this;
          this.childNodes.push(n);
        }
      },
      after(...nodes) {
        if (!this.parentNode) return;
        const idx = this.parentNode.childNodes.indexOf(this);
        for (const n of nodes) {
          if (typeof n === 'object' && n) n.parentNode = this.parentNode;
        }
        this.parentNode.childNodes.splice(idx + 1, 0, ...nodes);
      },
      replaceChildren(...nodes) {
        this.childNodes = [];
        this.append(...nodes);
      },
      querySelector(sel) {
        if (sel.startsWith('#')) {
          const target = sel.slice(1);
          const find = (node) => {
            if (node.id === target) return node;
            for (const c of node.childNodes ?? []) {
              if (typeof c === 'object' && c) {
                const hit = find(c);
                if (hit) return hit;
              }
            }
            return null;
          };
          return find(this);
        }
        return null;
      },
      querySelectorAll() {
        return [];
      },
    };
    return el;
  }

  globalThis.document = {
    createElement: (tag) => makeEl(tag),
    createTextNode: (text) => ({ textContent: text }),
    activeElement: null,
  };
  globalThis.window = {
    location: { href: 'http://127.0.0.1:8080/', protocol: 'http:', host: '127.0.0.1:8080' },
  };
  globalThis.WebSocket = FakeWebSocket;

  try {
    const switcherEl = makeEl('details', 'hud-room-switcher');
    const summaryEl = makeEl('summary');
    const dotEl = makeEl('span', 'hud-room-dot');
    const labelEl = makeEl('span', 'hud-room-label');
    const titleEl = makeEl('strong', 'hud-room-panel-title');
    const totalMetaEl = makeEl('span', 'hud-room-total-meta');
    const listEl = makeEl('div', 'hud-room-list');
    const statusEl = makeEl('p', 'hud-room-status');
    const errorEl = makeEl('p', 'hud-room-error');
    const inputEl = makeEl('input', 'hud-room-slug-input');
    const passcodePromptEl = makeEl('div', 'hud-room-passcode-prompt');
    passcodePromptEl.hidden = true;
    const knockPromptEl = makeEl('div', 'hud-room-knock-prompt');
    knockPromptEl.hidden = true;
    const knockMessageEl = makeEl('p', 'hud-room-knock-message');
    const knockPasscodeRowEl = makeEl('div', 'hud-room-knock-passcode-row');
    knockPasscodeRowEl.hidden = true;
    const knockPasscodeLabelEl = makeEl('label', 'hud-room-knock-passcode-label');
    const knockPasscodeInputEl = makeEl('input', 'hud-room-knock-passcode-input');
    const knockSendEl = makeEl('button', 'hud-room-knock-send');
    const knockCancelEl = makeEl('button', 'hud-room-knock-cancel');
    knockPasscodeRowEl.append(knockPasscodeLabelEl, knockPasscodeInputEl);
    knockPromptEl.append(knockMessageEl, knockPasscodeRowEl, knockSendEl, knockCancelEl);
    switcherEl.append(
      summaryEl,
      dotEl,
      labelEl,
      titleEl,
      totalMetaEl,
      listEl,
      statusEl,
      errorEl,
      inputEl,
      passcodePromptEl,
      knockPromptEl,
    );

    const state = {
      hasSelf: true,
      sessionName: 'Marisol',
      activeRoomId: 'main',
      roomSummary: {
        rooms: [
          { id: 'main', players: 1, capacity: 24, isOverflow: false },
          {
            id: 'team-fiesta',
            players: 2,
            capacity: 24,
            isOverflow: false,
            locked: true,
            hasPasscode: true,
          },
        ],
        totalPlayers: 3,
        capacityPerRoom: 24,
        maxRooms: 8,
      },
      roomFetchFailed: false,
      roomSettings: {
        unlisted: false,
        locked: false,
        hasPasscode: false,
        isHost: false,
        topic: '',
      },
    };

    const ctrl = createHudRoomSwitcherController({
      switcherEl,
      summaryEl,
      labelEl,
      titleEl,
      formatRoomName: (id) => (id === 'main' ? 'Main District' : id),
      findNextOpenOverflowRoom: () => null,
      getState: () => state,
    });

    // Clicking the locked room chip opens the dynamically injected #hud-room-knock-prompt
    const lockedChip = listEl.childNodes.find((c) => c.classList?.contains?.('is-locked'));
    assert.ok(lockedChip, 'expected locked room chip');
    lockedChip.click();

    assert.equal(knockPromptEl.hidden, false);
    assert.equal(knockPasscodeRowEl.hidden, false);
    assert.equal(knockPasscodeLabelEl.textContent, 'Passcode for team-fiesta');

    // Locale switch updates the knock passcode label in KO and back to EN
    setLocale('ko');
    ctrl.render();
    assert.equal(knockPasscodeLabelEl.textContent, 'team-fiesta 비밀번호');
    setLocale('en');
    ctrl.render();
    assert.equal(knockPasscodeLabelEl.textContent, 'Passcode for team-fiesta');

    // Submit knock with passcode
    knockPasscodeInputEl.value = 'snow2026';
    knockPromptEl.submit();
    assert.equal(sockets.length, 1);
    sockets[0].emit('open');
    assert.deepEqual(sent[0], { type: 'knock', name: 'Marisol', passcode: 'snow2026' });

    // Host admits -> controller opens switchRoom socket with admissionToken + passcode
    sockets[0].emit('message', {
      data: JSON.stringify({
        type: 'knock_admitted',
        knockId: 'k1',
        roomId: 'team-fiesta',
        admissionToken: 'tok-xyz',
      }),
    });
    assert.equal(knockPromptEl.hidden, true);
    assert.equal(sockets.length, 2, 'expected follow-up join socket after knock_admitted');
    sockets[1].emit('open');
    assert.equal(sent[1].type, 'join');
    assert.equal(sent[1].name, 'Marisol');
    assert.equal(sent[1].passcode, 'snow2026');
    assert.equal(sent[1].admissionToken, 'tok-xyz');
    ctrl.cancelPendingSwitch();
  } finally {
    setLocale('en');
    globalThis.document = prevDoc;
    globalThis.window = prevWindow;
    globalThis.WebSocket = prevWs;
  }
});

test('EN and KO knock-to-enter translations are present and interpolated cleanly', () => {
  const keys = [
    ['arrival.knockButton', null],
    ['arrival.knockCancel', null],
    ['knock.waitingStatus', { room: 'team-fiesta' }],
    ['knock.deniedStatus', { room: 'team-fiesta' }],
    ['knock.deniedWithReasonStatus', { room: 'team-fiesta', reason: 'Wrapping up in 5m' }],
    ['knock.noteLabel', null],
    ['knock.notePlaceholder', null],
    ['knock.expiredStatus', { room: 'team-fiesta' }],
    ['knock.roomClosedStatus', { room: 'team-fiesta' }],
    ['knock.cancelledStatus', null],
    ['knock.toastTitle', { name: 'Marisol' }],
    ['knock.toastDetail', { room: 'team-fiesta' }],
    ['knock.toastDetailWithNote', { room: 'team-fiesta', note: 'Quick question on Q4 slides' }],
    ['knock.reasonWrappingUp', null],
    ['knock.reasonPrivate', null],
    ['knock.reasonBusy', null],
    ['knock.reasonPlaceholder', null],
    ['knock.sendDeclineAction', null],
    ['knock.sendDeclineActionAria', { name: 'Marisol' }],
    ['knock.admitAction', null],
    ['knock.denyAction', null],
    ['room.knockPromptTitle', { room: 'team-fiesta' }],
    ['room.knockButton', null],
    ['room.knockCancel', null],
  ];
  for (const locale of ['en', 'ko']) {
    setLocale(locale);
    for (const [key, vars] of keys) {
      const value = t(key, vars);
      assert.ok(value && value !== key, `Missing ${locale} translation for ${key}`);
      assert.equal(value.includes('{'), false, `Uninterpolated placeholder in ${locale} ${key}`);
    }
  }
  setLocale('en');
});

test('room knock forwards sanitized note (truncated to 120 chars) and knock_decision forwards optional decline reason', async (t) => {
  const srv = await startRoomServer(t, {
    ...SERVER_OPTIONS,
    knockDenyCooldownMs: 0,
  });
  const { host } = await createLockedRoom(t, srv, 'note-lodge');

  // 1. Knock with multi-line >120 char note -> sanitized, single-line, truncated to 120 chars
  const guest1 = connectRoomClient(t, srv.origin, { roomId: 'note-lodge' });
  t.after(() => guest1.close(false));
  await guest1.ready();
  const longNote = `  Quick\nquestion   on\tQ4 slides ${'a'.repeat(130)}  `;
  guest1.send({ type: 'knock', name: 'Marisol', note: longNote });

  const req1 = await host.nextPacket((p) => p.type === 'knock_request' && p.name === 'Marisol');
  assert.equal(typeof req1.note, 'string');
  assert.equal(req1.note.length, 120);
  assert.equal(req1.note.includes('\n'), false);
  assert.equal(req1.note.startsWith('Quick question on Q4 slides '), true);

  // Host declines with >120 char reason -> truncated to 120 chars in knock_denied
  const longReason = `  Wrapping\tup in 5m ${'b'.repeat(130)}  `;
  host.send({
    type: 'knock_decision',
    knockId: req1.knockId,
    decision: 'deny',
    reason: longReason,
  });
  const denied1 = await guest1.nextPacket((p) => p.type === 'knock_denied');
  assert.equal(denied1.knockId, req1.knockId);
  assert.equal(typeof denied1.reason, 'string');
  assert.equal(denied1.reason.length, 120);
  assert.equal(denied1.reason.startsWith('Wrapping up in 5m '), true);

  // 2. Empty/whitespace-only note and reason are omitted for backward compatibility
  const guest2 = connectRoomClient(t, srv.origin, { roomId: 'note-lodge' });
  t.after(() => guest2.close(false));
  await guest2.ready();
  guest2.send({ type: 'knock', name: 'Mateo', note: '   \n\t  ' });

  const req2 = await host.nextPacket((p) => p.type === 'knock_request' && p.name === 'Mateo');
  assert.equal('note' in req2, false);

  host.send({
    type: 'knock_decision',
    knockId: req2.knockId,
    decision: 'deny',
    reason: '   \n  ',
  });
  const denied2 = await guest2.nextPacket((p) => p.type === 'knock_denied');
  assert.equal('reason' in denied2, false);
});

test('createArrivalKnockController sends optional note and renders decline reason or fallback status', () => {
  const prevWs = globalThis.WebSocket;
  const prevWindow = globalThis.window;
  const sockets = [];
  class FakeWS {
    static OPEN = 1;
    static CLOSED = 3;
    constructor(url) {
      this.url = url;
      this.readyState = FakeWS.OPEN;
      this.listeners = new Map();
      this.sent = [];
      sockets.push(this);
    }
    addEventListener(type, fn) {
      if (!this.listeners.has(type)) this.listeners.set(type, new Set());
      this.listeners.get(type).add(fn);
    }
    removeEventListener(type, fn) {
      this.listeners.get(type)?.delete(fn);
    }
    send(data) {
      this.sent.push(JSON.parse(data));
    }
    close() {
      this.readyState = FakeWS.CLOSED;
    }
    emit(type, event = {}) {
      for (const fn of [...(this.listeners.get(type) ?? [])]) fn(event);
    }
  }
  globalThis.WebSocket = FakeWS;
  globalThis.window = {
    location: { href: 'http://127.0.0.1:8080/', protocol: 'http:', host: '127.0.0.1:8080' },
  };
  try {
    setLocale('en');
    const statuses = [];
    const entryButton = { disabled: false, focus() {} };
    const entryStatus = {
      classList: {
        classes: new Set(),
        add(c) {
          this.classes.add(c);
        },
        remove(c) {
          this.classes.delete(c);
        },
      },
    };
    const knockCancelButton = { hidden: true, focus() {} };
    const ctrl = createArrivalKnockController({
      entryButton,
      entryStatus,
      knockCancelButton,
      roomPasscodeField: null,
      roomPasscodeInput: null,
      roomPasscodeError: null,
      announcer: { announcePolite() {} },
      formatRoomName: (id) => `Room ${id}`,
      setEntryStatus: (key, vars) => statuses.push({ key, vars, text: t(key, vars) }),
      isWorldLoaded: () => true,
      fetchRoomOccupancy: () => {},
      onAdmitted: () => {},
      onRoomUnlocked: () => {},
    });

    ctrl.start({ roomId: 'alcove', name: 'Marisol', note: 'Quick question on Q4 slides' });
    sockets[0].emit('open');
    assert.deepEqual(sockets[0].sent[0], {
      type: 'knock',
      name: 'Marisol',
      note: 'Quick question on Q4 slides',
    });

    // Denied with reason -> uses knock.deniedWithReasonStatus
    sockets[0].emit('message', {
      data: JSON.stringify({ type: 'knock_denied', reason: 'Private 1:1' }),
    });
    assert.equal(statuses.at(-1).key, 'knock.deniedWithReasonStatus');
    assert.ok(statuses.at(-1).text.includes('Private 1:1'));

    // Denied without reason -> falls back to knock.deniedStatus
    ctrl.start({ roomId: 'alcove', name: 'Marisol' });
    sockets[1].emit('message', {
      data: JSON.stringify({ type: 'knock_denied' }),
    });
    assert.equal(statuses.at(-1).key, 'knock.deniedStatus');
  } finally {
    setLocale('en');
    globalThis.WebSocket = prevWs;
    globalThis.window = prevWindow;
  }
});

test('createHudToastController supports inline declinePrompt preset chips and custom reason submission', () => {
  setLocale('en');
  function makeNode(tag) {
    const attrs = new Map();
    const listeners = new Map();
    const classes = new Set();
    const node = {
      tagName: tag.toUpperCase(),
      hidden: false,
      value: '',
      children: [],
      classList: {
        add: (...cs) => {
          for (const c of cs) classes.add(c);
        },
        remove: (...cs) => {
          for (const c of cs) classes.delete(c);
        },
        toggle: (c, force) => {
          const next = force === undefined ? !classes.has(c) : Boolean(force);
          if (next) classes.add(c);
          else classes.delete(c);
          return next;
        },
        contains: (c) => classes.has(c),
      },
      get className() {
        return [...classes].join(' ');
      },
      set className(val) {
        classes.clear();
        for (const c of String(val).split(/\s+/).filter(Boolean)) classes.add(c);
      },
      textContent: '',
      setAttribute(k, v) {
        attrs.set(k, String(v));
      },
      getAttribute(k) {
        return attrs.get(k) ?? null;
      },
      removeAttribute(k) {
        attrs.delete(k);
      },
      addEventListener(type, fn) {
        const list = listeners.get(type) ?? [];
        list.push(fn);
        listeners.set(type, list);
      },
      click() {
        for (const fn of listeners.get('click') ?? []) {
          fn({ stopPropagation() {}, preventDefault() {} });
        }
      },
      emit(type, ev = {}) {
        for (const fn of listeners.get(type) ?? []) {
          fn({ stopPropagation() {}, preventDefault() {}, ...ev });
        }
      },
      append(...items) {
        for (const item of items) {
          if (typeof item === 'object' && item) item.parentElement = node;
          this.children.push(item);
        }
      },
      replaceChildren(...items) {
        this.children = [];
        this.append(...items);
      },
      querySelector(sel) {
        const match = (n) => {
          if (!n || typeof n !== 'object') return false;
          if (sel.startsWith('.')) return n.classList?.contains?.(sel.slice(1));
          return false;
        };
        const walk = (n) => {
          for (const child of n.children ?? []) {
            if (match(child)) return child;
            const found = walk(child);
            if (found) return found;
          }
          return null;
        };
        return walk(node);
      },
      querySelectorAll(sel) {
        const results = [];
        const walk = (n) => {
          for (const child of n.children ?? []) {
            if (child && typeof child === 'object') {
              if (sel.startsWith('.') && child.classList?.contains?.(sel.slice(1))) {
                results.push(child);
              }
              walk(child);
            }
          }
        };
        walk(node);
        return results;
      },
      contains() {
        return false;
      },
      focus() {},
    };
    return node;
  }

  const doc = {
    activeElement: null,
    createElement: (tag) => makeNode(tag),
    createTextNode: (str) => ({ textContent: str }),
  };
  const interactiveToast = makeNode('div');
  const statusToast = makeNode('div');
  const controller = createHudToastController({
    statusToast,
    interactiveToast,
    doc,
    announcer: { announcePolite() {} },
    t,
    buildLangNodes: (segs) =>
      segs.map((s) => doc.createTextNode(typeof s === 'string' ? s : s.text)),
    segmentText: (str) => [String(str ?? '')],
    createVoiceIcon: () => makeNode('svg'),
    restoreFocusBeforeHide: () => false,
    isTrackableToastReturnFocus: () => false,
    focusWorld: () => {},
  });

  const submitted = [];
  controller.showToast('Marisol is knocking', 'Waiting to enter Alcove 2 · “Quick question”', {
    key: 'knock:k1',
    actions: [
      { label: 'Admit', onAction: () => submitted.push(['admit']) },
      {
        label: 'Deny',
        secondary: true,
        declinePrompt: {
          presets: ['Wrapping up in 5m', 'Private 1:1', 'Busy right now'],
          placeholder: 'Or type a short reason…',
          sendLabel: 'Send decline',
          onSubmit: (reason) => submitted.push(['deny', reason]),
        },
      },
    ],
  });

  const actionBtns = interactiveToast.querySelectorAll('.event-toast-action');
  const denyBtn = actionBtns.find((b) => b.textContent === 'Deny');
  const declineRow = interactiveToast.querySelector('.event-toast-decline-row');
  assert.ok(denyBtn);
  assert.equal(declineRow.hidden, true);

  // Clicking Deny expands the inline decline row without dismissing the toast
  denyBtn.click();
  assert.equal(declineRow.hidden, false);
  assert.equal(denyBtn.getAttribute('aria-expanded'), 'true');
  assert.equal(interactiveToast.hidden, false);

  // Select a preset chip and submit
  const chips = interactiveToast.querySelectorAll('.event-toast-reason-chip');
  assert.equal(chips.length, 3);
  chips[0].click();
  assert.equal(chips[0].getAttribute('aria-pressed'), 'true');

  const sendBtn = interactiveToast.querySelector('.event-toast-decline-send');
  sendBtn.click();
  assert.deepEqual(submitted, [['deny', 'Wrapping up in 5m']]);
  assert.equal(interactiveToast.hidden, true);
});

test('createHudToastController closes declinePrompt row on Escape from preset chips, text input, or send button while keeping Enter submit on input', () => {
  setLocale('en');
  const doc = {
    activeElement: null,
    createElement: (tag) => makeNode(tag),
    createTextNode: (str) => ({ textContent: str }),
  };

  function makeNode(tag) {
    const attrs = new Map();
    const listeners = new Map();
    const classes = new Set();
    const node = {
      tagName: tag.toUpperCase(),
      hidden: false,
      value: '',
      children: [],
      parentElement: null,
      classList: {
        add: (...cs) => {
          for (const c of cs) classes.add(c);
        },
        remove: (...cs) => {
          for (const c of cs) classes.delete(c);
        },
        toggle: (c, force) => {
          const next = force === undefined ? !classes.has(c) : Boolean(force);
          if (next) classes.add(c);
          else classes.delete(c);
          return next;
        },
        contains: (c) => classes.has(c),
      },
      get className() {
        return [...classes].join(' ');
      },
      set className(val) {
        classes.clear();
        for (const c of String(val).split(/\s+/).filter(Boolean)) classes.add(c);
      },
      textContent: '',
      setAttribute(k, v) {
        attrs.set(k, String(v));
      },
      getAttribute(k) {
        return attrs.get(k) ?? null;
      },
      removeAttribute(k) {
        attrs.delete(k);
      },
      addEventListener(type, fn) {
        const list = listeners.get(type) ?? [];
        list.push(fn);
        listeners.set(type, list);
      },
      click() {
        for (const fn of listeners.get('click') ?? []) {
          fn({ stopPropagation() {}, preventDefault() {} });
        }
      },
      emit(type, ev = {}) {
        let stopped = false;
        const event = {
          target: node,
          defaultPrevented: false,
          propagationStopped: false,
          preventDefault() {
            event.defaultPrevented = true;
          },
          stopPropagation() {
            stopped = true;
            event.propagationStopped = true;
          },
          ...ev,
        };
        let curr = node;
        while (curr && !stopped) {
          event.currentTarget = curr;
          for (const fn of curr._listeners.get(type) ?? []) {
            fn(event);
          }
          curr = curr.parentElement;
        }
        return event;
      },
      append(...items) {
        for (const item of items) {
          if (typeof item === 'object' && item) item.parentElement = node;
          this.children.push(item);
        }
      },
      replaceChildren(...items) {
        this.children = [];
        this.append(...items);
      },
      querySelector(sel) {
        const match = (n) => {
          if (!n || typeof n !== 'object') return false;
          if (sel.startsWith('.')) return n.classList?.contains?.(sel.slice(1));
          return false;
        };
        const walk = (n) => {
          for (const child of n.children ?? []) {
            if (match(child)) return child;
            const found = walk(child);
            if (found) return found;
          }
          return null;
        };
        return walk(node);
      },
      querySelectorAll(sel) {
        const results = [];
        const walk = (n) => {
          for (const child of n.children ?? []) {
            if (child && typeof child === 'object') {
              if (sel.startsWith('.') && child.classList?.contains?.(sel.slice(1))) {
                results.push(child);
              }
              walk(child);
            }
          }
        };
        walk(node);
        return results;
      },
      contains(target) {
        if (!target) return false;
        if (target === node) return true;
        return node.children.some((child) => child?.contains?.(target));
      },
      focus() {
        doc.activeElement = node;
      },
      _listeners: listeners,
    };
    return node;
  }

  const interactiveToast = makeNode('div');
  const statusToast = makeNode('div');
  const controller = createHudToastController({
    statusToast,
    interactiveToast,
    doc,
    announcer: { announcePolite() {} },
    t,
    buildLangNodes: (segs) =>
      segs.map((s) => doc.createTextNode(typeof s === 'string' ? s : s.text)),
    segmentText: (str) => [String(str ?? '')],
    createVoiceIcon: () => makeNode('svg'),
    restoreFocusBeforeHide: () => false,
    isTrackableToastReturnFocus: () => false,
    focusWorld: () => {},
  });

  const submitted = [];
  controller.showToast('Marisol is knocking', 'Waiting to enter', {
    key: 'knock:k-esc',
    actions: [
      { label: 'Admit', onAction: () => submitted.push(['admit']) },
      {
        label: 'Deny',
        secondary: true,
        declinePrompt: {
          presets: ['Wrapping up in 5m', 'Private 1:1'],
          placeholder: 'Or type a short reason…',
          sendLabel: 'Send decline',
          onSubmit: (reason) => submitted.push(['deny', reason]),
        },
      },
    ],
  });

  const actionBtns = interactiveToast.querySelectorAll('.event-toast-action');
  const denyBtn = actionBtns.find((b) => b.textContent === 'Deny');
  const declineRow = interactiveToast.querySelector('.event-toast-decline-row');
  const chips = interactiveToast.querySelectorAll('.event-toast-reason-chip');
  const reasonInput = interactiveToast.querySelector('.event-toast-reason-input');
  const sendBtn = interactiveToast.querySelector('.event-toast-decline-send');

  for (const control of [chips[0], reasonInput, sendBtn]) {
    denyBtn.click();
    assert.equal(declineRow.hidden, false);
    assert.equal(denyBtn.getAttribute('aria-expanded'), 'true');
    control.focus();
    const ev = control.emit('keydown', { key: 'Escape' });
    assert.equal(ev.defaultPrevented, true);
    assert.equal(ev.propagationStopped, true);
    assert.equal(declineRow.hidden, true);
    assert.equal(denyBtn.getAttribute('aria-expanded'), 'false');
    assert.equal(doc.activeElement, denyBtn);
    assert.equal(interactiveToast.hidden, false);
  }

  // Enter on reasonInput still submits the custom decline reason.
  denyBtn.click();
  reasonInput.value = 'In a 1:1 right now';
  const enterEv = reasonInput.emit('keydown', { key: 'Enter' });
  assert.equal(enterEv.defaultPrevented, true);
  assert.equal(enterEv.propagationStopped, true);
  assert.deepEqual(submitted, [['deny', 'In a 1:1 right now']]);
  assert.equal(interactiveToast.hidden, true);
});
