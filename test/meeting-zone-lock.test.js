import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MEETING_SCREEN_MAX_VIEWERS } from '../shared/meeting.js';
import { spots } from '../shared/navigation.js';
import {
  getPrivateVoiceZones,
  resolvePrivateVoiceZone,
  VOICE_HEADER_BYTES,
  VOICE_SAMPLES,
} from '../shared/voice.js';
import { MEETING_SLIDE_READER_HTML } from '../src/hud-meeting-reader.js';
import { createPrivateMeetingRuntime } from '../src/hud-meeting-runtime.js';
import { setLocale } from '../src/i18n.js';
import { connectRoomClient, startRoomServer, teleportToSpot } from './helpers/room-ws-harness.js';

const CONSEJO = spots.find((s) => s.id === 'meeting-consejo');
const OUTSIDE_SPOT_ID = 'cafe-plaza-terrace';

const SERVER_OPTIONS = {
  maxConnectionsPerIp: 40,
  maxPlayersPerIp: 40,
  joinRateBurst: 64,
  joinRateIntervalMs: 500,
  teleportIntervalMs: 0,
  zoneKnockTtlMs: 5_000,
  zoneKnockDenyCooldownMs: 600,
  zoneKnockRateBurst: 8,
  zoneKnockRateIntervalMs: 1_000,
  maxPendingKnocksPerZone: 4,
};

async function joinPeer(t, origin, name, spotId = null, roomId = 'zone-lock-test') {
  const client = connectRoomClient(t, origin, { roomId });
  t.after(() => client.close(true));
  await client.ready();
  client.send({ type: 'join', name });
  const welcome = await client.nextPacket('welcome');
  if (spotId) {
    await teleportToSpot(client, spotId);
  }
  return { client, welcome, id: welcome.self.id };
}

function makeVoiceFrame() {
  const buf = Buffer.alloc(VOICE_SAMPLES);
  buf.fill(0x55);
  return buf;
}

test('shared/voice.js resolvePrivateVoiceZone gates locked zones via admittedIds', () => {
  const baseZones = getPrivateVoiceZones(spots);
  const pos = { x: CONSEJO.x, north: CONSEJO.north, floor: CONSEJO.floor ?? 0, id: 'peer-a' };

  assert.equal(resolvePrivateVoiceZone(pos, baseZones)?.id, 'meeting-consejo');

  const lockedZones = baseZones.map((z) =>
    z.id === 'meeting-consejo' ? { ...z, locked: true, admittedIds: new Set(['peer-b']) } : z,
  );
  assert.equal(resolvePrivateVoiceZone(pos, lockedZones), null);

  const admittedPos = { ...pos, id: 'peer-b' };
  assert.equal(resolvePrivateVoiceZone(admittedPos, lockedZones)?.id, 'meeting-consejo');
});

test('locking a private zone seeds current non-riding occupants and stays independent from presenter slide lock', async (t) => {
  const srv = await startRoomServer(t, SERVER_OPTIONS);
  const host = await joinPeer(t, srv.origin, 'Diego', 'meeting-consejo');
  const guest = await joinPeer(t, srv.origin, 'Elena', 'meeting-consejo');
  const outsider = await joinPeer(t, srv.origin, 'Maya', OUTSIDE_SPOT_ID);

  // Outsider cannot lock a zone they are not inside (silently ignored).
  outsider.client.send({ type: 'meeting_zone_lock', spotId: 'meeting-consejo', action: 'lock' });
  await host.client.expectNone((p) => p.type === 'meeting_zone_lock', 80);

  // Host locks meeting-consejo; both Diego and Elena (inside radius) are seeded as admitted.
  host.client.send({ type: 'meeting_zone_lock', spotId: 'meeting-consejo', action: 'lock' });
  const hostLockPkt = await host.client.nextPacket(
    (p) => p.type === 'meeting_zone_lock' && p.spotId === 'meeting-consejo' && p.locked === true,
  );
  const guestLockPkt = await guest.client.nextPacket(
    (p) => p.type === 'meeting_zone_lock' && p.spotId === 'meeting-consejo' && p.locked === true,
  );
  const outsiderLockPkt = await outsider.client.nextPacket(
    (p) => p.type === 'meeting_zone_lock' && p.spotId === 'meeting-consejo' && p.locked === true,
  );
  assert.equal(hostLockPkt.lockedById, host.id);
  assert.equal(hostLockPkt.lockedByName, 'Diego');
  assert.equal(hostLockPkt.admittedCount, 2);
  assert.equal(hostLockPkt.admitted, true);
  assert.equal(guestLockPkt.admitted, true);
  assert.equal(outsiderLockPkt.admitted, false);

  // Presenter slide lock (meeting_slide claim/release) is completely separate from zone lock.
  host.client.send({ type: 'meeting_slide', spotId: 'meeting-consejo', action: 'claim' });
  const slideClaim = await host.client.nextPacket(
    (p) =>
      p.type === 'meeting_presenter' && p.spotId === 'meeting-consejo' && p.presenterId === host.id,
  );
  assert.equal(slideClaim.presenterId, host.id);

  host.client.send({ type: 'meeting_slide', spotId: 'meeting-consejo', action: 'release' });
  const slideRelease = await host.client.nextPacket(
    (p) =>
      p.type === 'meeting_presenter' && p.spotId === 'meeting-consejo' && p.presenterId === null,
  );
  assert.equal(slideRelease.presenterId, null);

  // Zone remains locked after presenter lock is released, and meeting-mirador stays unlocked.
  const lateJoiner = await joinPeer(t, srv.origin, 'Late', null);
  assert.equal(lateJoiner.welcome.meetingZoneLocks?.['meeting-consejo']?.locked, true);
  assert.equal(lateJoiner.welcome.meetingZoneLocks?.['meeting-consejo']?.admitted, false);
  assert.equal(lateJoiner.welcome.meetingZoneLocks?.['meeting-mirador']?.locked, false);
});

test('locked zone blocks voice frames, voice captions, nearby chat, and meeting content/mutations for unadmitted peers while preserving audio outside radius', async (t) => {
  const srv = await startRoomServer(t, SERVER_OPTIONS);
  const alice = await joinPeer(t, srv.origin, 'Alice', 'meeting-consejo', 'iso-room');
  const bob = await joinPeer(t, srv.origin, 'Bob', 'meeting-consejo', 'iso-room');
  const outsider = await joinPeer(t, srv.origin, 'Outsider', OUTSIDE_SPOT_ID, 'iso-room');
  const bystander = await joinPeer(t, srv.origin, 'Bystander', OUTSIDE_SPOT_ID, 'iso-room');

  // Alice locks meeting-consejo.
  alice.client.send({ type: 'meeting_zone_lock', spotId: 'meeting-consejo', action: 'lock' });
  await alice.client.nextPacket((p) => p.type === 'meeting_zone_lock' && p.locked === true);
  await bob.client.nextPacket((p) => p.type === 'meeting_zone_lock' && p.locked === true);
  await outsider.client.nextPacket((p) => p.type === 'meeting_zone_lock' && p.locked === true);

  // Outsider moves physically inside meeting-consejo radius (movement is not blocked).
  await teleportToSpot(outsider.client, 'meeting-consejo');

  // 1. Voice frames: Alice -> Bob flows, Alice -> Outsider is blocked.
  alice.client.send({ type: 'mic', enabled: true });
  await bob.client.nextPacket((p) => p.type === 'voice' && p.id === alice.id && p.mic === true);
  alice.client.ws.send(makeVoiceFrame());
  const bobVoice = await bob.client.nextBinary();
  assert.ok(bobVoice.length >= VOICE_HEADER_BYTES + VOICE_SAMPLES);
  await new Promise((r) => setTimeout(r, 80));
  assert.equal(
    outsider.client.binaryFrames.length,
    0,
    'Unadmitted peer must not receive voice frames',
  );

  // 2. Voice captions: Alice -> Bob flows, Alice -> Outsider is blocked.
  alice.client.send({ type: 'voice_caption', text: 'Secret agenda item', final: true });
  const bobCaption = await bob.client.nextPacket((p) => p.type === 'voice_caption');
  assert.equal(bobCaption.text, 'Secret agenda item');
  await outsider.client.expectNone((p) => p.type === 'voice_caption', 100);

  // 3. Nearby chat: Alice -> Bob flows, Alice -> Outsider is blocked.
  alice.client.send({ type: 'chat', text: 'Confidential note', scope: 'nearby' });
  const bobChat = await bob.client.nextPacket(
    (p) => p.type === 'chat' && p.text === 'Confidential note',
  );
  assert.equal(bobChat.text, 'Confidential note');
  await outsider.client.expectNone((p) => p.type === 'chat' && p.text === 'Confidential note', 100);

  // 4. Meeting mutations & sync: Alice edits notes; Bob gets them, Outsider does NOT.
  alice.client.send({
    type: 'meeting_notes',
    spotId: 'meeting-consejo',
    action: 'update',
    title: 'Minutes',
    body: 'Private minutes',
  });
  const bobNotes = await bob.client.nextPacket(
    (p) => p.type === 'meeting_notes' && p.spotId === 'meeting-consejo',
  );
  assert.equal(bobNotes.notes.body, 'Private minutes');
  await outsider.client.expectNone(
    (p) => p.type === 'meeting_notes' && p.spotId === 'meeting-consejo',
    100,
  );

  // Outsider attempting to mutate notes or slides is blocked (no broadcast reaches Bob).
  outsider.client.send({
    type: 'meeting_notes',
    spotId: 'meeting-consejo',
    action: 'update',
    title: 'Hack',
    body: 'Hacked minutes',
  });
  outsider.client.send({ type: 'meeting_slide', spotId: 'meeting-consejo', action: 'next' });
  await bob.client.expectNone(
    (p) =>
      (p.type === 'meeting_notes' && p.notes?.body === 'Hacked minutes') ||
      (p.type === 'meeting_slide' && p.spotId === 'meeting-consejo'),
    100,
  );

  // 5. Audio outside the 6.2m radius is unaffected: move outsider back outside near bystander.
  await teleportToSpot(outsider.client, OUTSIDE_SPOT_ID);
  outsider.client.send({ type: 'mic', enabled: true });
  await bystander.client.nextPacket(
    (p) => p.type === 'voice' && p.id === outsider.id && p.mic === true,
  );
  outsider.client.ws.send(makeVoiceFrame());
  const bystanderVoice = await bystander.client.nextBinary();
  assert.ok(bystanderVoice.length >= VOICE_HEADER_BYTES + VOICE_SAMPLES);

  // 6. Sala Mirador remains completely unlocked and accessible.
  await teleportToSpot(outsider.client, 'meeting-mirador');
  outsider.client.send({
    type: 'meeting_notes',
    spotId: 'meeting-mirador',
    action: 'update',
    title: 'Mirador',
    body: 'Mirador open notes',
  });
  const miradorNotes = await outsider.client.nextPacket(
    (p) =>
      p.type === 'meeting_notes' &&
      p.spotId === 'meeting-mirador' &&
      p.action === 'update' &&
      p.notes?.revision >= 1,
  );
  assert.equal(miradorNotes.spotId, 'meeting-mirador');
});

test('knock-to-enter flow: cancel, decline + cooldown, blocked-peer suppression, admit + immediate voice & content sync', async (t) => {
  const srv = await startRoomServer(t, {
    ...SERVER_OPTIONS,
    zoneKnockDenyCooldownMs: 350,
  });
  const alice = await joinPeer(t, srv.origin, 'Alice', 'meeting-consejo', 'knock-room');
  const bob = await joinPeer(t, srv.origin, 'Bob', 'meeting-consejo', 'knock-room');
  const maya = await joinPeer(t, srv.origin, 'Maya', OUTSIDE_SPOT_ID, 'knock-room');

  // Lock meeting-consejo and write private notes while locked.
  alice.client.send({ type: 'meeting_zone_lock', spotId: 'meeting-consejo', action: 'lock' });
  await alice.client.nextPacket((p) => p.type === 'meeting_zone_lock' && p.locked === true);
  await bob.client.nextPacket((p) => p.type === 'meeting_zone_lock' && p.locked === true);
  await maya.client.nextPacket((p) => p.type === 'meeting_zone_lock' && p.locked === true);

  alice.client.send({
    type: 'meeting_notes',
    spotId: 'meeting-consejo',
    action: 'update',
    title: 'Board',
    body: 'Board agenda v2',
  });
  await bob.client.nextPacket(
    (p) => p.type === 'meeting_notes' && p.notes?.body === 'Board agenda v2',
  );

  // Maya walks to the zone and knocks, then cancels.
  await teleportToSpot(maya.client, 'meeting-consejo');

  maya.client.send({ type: 'meeting_zone_knock', spotId: 'meeting-consejo', action: 'knock' });
  const pending1 = await maya.client.nextPacket(
    (p) => p.type === 'meeting_zone_knock' && p.action === 'pending',
  );
  assert.equal(pending1.spotId, 'meeting-consejo');
  const aliceReq1 = await alice.client.nextPacket(
    (p) => p.type === 'meeting_zone_knock' && p.action === 'request',
  );
  const bobReq1 = await bob.client.nextPacket(
    (p) => p.type === 'meeting_zone_knock' && p.action === 'request',
  );
  assert.equal(aliceReq1.requesterName, 'Maya');
  assert.equal(bobReq1.knockId, pending1.knockId);

  maya.client.send({
    type: 'meeting_zone_knock',
    spotId: 'meeting-consejo',
    action: 'cancel',
    knockId: pending1.knockId,
  });
  const cancelled = await alice.client.nextPacket(
    (p) => p.type === 'meeting_zone_knock' && p.action === 'resolved' && p.reason === 'cancelled',
  );
  assert.equal(cancelled.knockId, pending1.knockId);

  // Alice blocks Maya; Bob does NOT block Maya.
  alice.client.send({ type: 'block_peer', targetId: maya.id, blocked: true });
  await new Promise((r) => setTimeout(r, 35));

  // Maya knocks again: Bob receives request, Alice does NOT (blocked-peer suppression).
  maya.client.send({ type: 'meeting_zone_knock', spotId: 'meeting-consejo', action: 'knock' });
  const pending2 = await maya.client.nextPacket(
    (p) => p.type === 'meeting_zone_knock' && p.action === 'pending',
  );
  const bobReq2 = await bob.client.nextPacket(
    (p) =>
      p.type === 'meeting_zone_knock' && p.action === 'request' && p.knockId === pending2.knockId,
  );
  assert.equal(bobReq2.requesterId, maya.id);
  await alice.client.expectNone(
    (p) =>
      p.type === 'meeting_zone_knock' && p.action === 'request' && p.knockId === pending2.knockId,
    100,
  );

  // Bob declines Maya -> Maya gets declined and immediate re-knock hits denied_cooldown.
  bob.client.send({
    type: 'meeting_zone_knock',
    spotId: 'meeting-consejo',
    action: 'decline',
    knockId: pending2.knockId,
  });
  const declined = await maya.client.nextPacket(
    (p) => p.type === 'meeting_zone_knock' && p.action === 'declined',
  );
  assert.equal(declined.knockId, pending2.knockId);

  maya.client.send({ type: 'meeting_zone_knock', spotId: 'meeting-consejo', action: 'knock' });
  const cooldownErr = await maya.client.nextPacket(
    (p) => p.type === 'meeting_zone_knock' && p.action === 'error' && p.code === 'denied_cooldown',
  );
  assert.equal(cooldownErr.code, 'denied_cooldown');

  // Wait for cooldown to expire, then knock again and Bob admits Maya.
  await new Promise((r) => setTimeout(r, 400));
  maya.client.send({ type: 'meeting_zone_knock', spotId: 'meeting-consejo', action: 'knock' });
  const pending3 = await maya.client.nextPacket(
    (p) => p.type === 'meeting_zone_knock' && p.action === 'pending',
  );
  await bob.client.nextPacket(
    (p) =>
      p.type === 'meeting_zone_knock' && p.action === 'request' && p.knockId === pending3.knockId,
  );

  bob.client.send({
    type: 'meeting_zone_knock',
    spotId: 'meeting-consejo',
    action: 'admit',
    knockId: pending3.knockId,
  });
  const admitted = await maya.client.nextPacket(
    (p) => p.type === 'meeting_zone_knock' && p.action === 'admitted',
  );
  assert.equal(admitted.knockId, pending3.knockId);

  // Maya immediately receives synced private notes and updated zone lock with admitted: true.
  const syncedNotes = await maya.client.nextPacket(
    (p) =>
      p.type === 'meeting_notes' &&
      p.spotId === 'meeting-consejo' &&
      p.notes?.body === 'Board agenda v2',
  );
  assert.equal(syncedNotes.notes.body, 'Board agenda v2');

  const updatedLock = await maya.client.nextPacket(
    (p) => p.type === 'meeting_zone_lock' && p.spotId === 'meeting-consejo' && p.admitted === true,
  );
  assert.equal(updatedLock.admittedCount, 3);

  // Voice frames from Bob now reach Maya immediately.
  bob.client.send({ type: 'mic', enabled: true });
  await maya.client.nextPacket((p) => p.type === 'voice' && p.id === bob.id && p.mic === true);
  bob.client.ws.send(makeVoiceFrame());
  const mayaVoice = await maya.client.nextBinary();
  assert.ok(mayaVoice.length >= VOICE_HEADER_BYTES + VOICE_SAMPLES);
});

test('knock expires automatically after TTL', async (t) => {
  const srv = await startRoomServer(t, {
    ...SERVER_OPTIONS,
    zoneKnockTtlMs: 120,
  });
  const alice = await joinPeer(t, srv.origin, 'Alice', 'meeting-consejo', 'ttl-room');
  const maya = await joinPeer(t, srv.origin, 'Maya', OUTSIDE_SPOT_ID, 'ttl-room');

  alice.client.send({ type: 'meeting_zone_lock', spotId: 'meeting-consejo', action: 'lock' });
  await alice.client.nextPacket((p) => p.type === 'meeting_zone_lock' && p.locked === true);

  // Maya moves to the zone to knock.
  await teleportToSpot(maya.client, 'meeting-consejo');
  maya.client.send({ type: 'meeting_zone_knock', spotId: 'meeting-consejo', action: 'knock' });
  const pending = await maya.client.nextPacket(
    (p) => p.type === 'meeting_zone_knock' && p.action === 'pending',
  );

  const expired = await maya.client.nextPacket(
    (p) => p.type === 'meeting_zone_knock' && p.action === 'expired',
  );
  assert.equal(expired.knockId, pending.knockId);
});

test('auto-unlocks when last admitted occupant leaves or disconnects, and supports moderator force-unlock', async (t) => {
  const srv = await startRoomServer(t, SERVER_OPTIONS);
  const host = await joinPeer(t, srv.origin, 'Host', OUTSIDE_SPOT_ID, 'auto-room');
  const occupant = await joinPeer(t, srv.origin, 'Occupant', 'meeting-consejo', 'auto-room');
  const knocker = await joinPeer(t, srv.origin, 'Knocker', OUTSIDE_SPOT_ID, 'auto-room');

  // 1. Occupant locks zone, Knocker moves near and knocks, then Occupant leaves -> auto-unlocks & clears knock.
  occupant.client.send({ type: 'meeting_zone_lock', spotId: 'meeting-consejo', action: 'lock' });
  await occupant.client.nextPacket((p) => p.type === 'meeting_zone_lock' && p.locked === true);
  await host.client.nextPacket((p) => p.type === 'meeting_zone_lock' && p.locked === true);

  await teleportToSpot(knocker.client, 'meeting-consejo');
  knocker.client.send({ type: 'meeting_zone_knock', spotId: 'meeting-consejo', action: 'knock' });
  await knocker.client.nextPacket((p) => p.type === 'meeting_zone_knock' && p.action === 'pending');

  await teleportToSpot(occupant.client, OUTSIDE_SPOT_ID);
  const autoUnlocked = await host.client.nextPacket(
    (p) => p.type === 'meeting_zone_lock' && p.spotId === 'meeting-consejo' && p.locked === false,
  );
  assert.equal(autoUnlocked.locked, false);

  const knockResolved = await knocker.client.nextPacket(
    (p) => p.type === 'meeting_zone_knock' && p.action === 'resolved' && p.reason === 'empty',
  );
  assert.equal(knockResolved.spotId, 'meeting-consejo');

  // 2. Move knocker outside so occupant is sole admitted occupant; occupant re-enters and locks; Host (moderator, outside zone) force-unlocks.
  await teleportToSpot(knocker.client, OUTSIDE_SPOT_ID);
  await teleportToSpot(occupant.client, 'meeting-consejo');
  occupant.client.send({ type: 'meeting_zone_lock', spotId: 'meeting-consejo', action: 'lock' });
  await host.client.nextPacket((p) => p.type === 'meeting_zone_lock' && p.locked === true);

  host.client.send({ type: 'meeting_zone_lock', spotId: 'meeting-consejo', action: 'unlock' });
  const forceUnlocked = await occupant.client.nextPacket(
    (p) => p.type === 'meeting_zone_lock' && p.spotId === 'meeting-consejo' && p.locked === false,
  );
  assert.equal(forceUnlocked.locked, false);
  await host.client.nextPacket(
    (p) => p.type === 'meeting_zone_lock' && p.spotId === 'meeting-consejo' && p.locked === false,
  );

  // 3. Occupant locks again and disconnects -> auto-unlocks.
  occupant.client.send({ type: 'meeting_zone_lock', spotId: 'meeting-consejo', action: 'lock' });
  await host.client.nextPacket((p) => p.type === 'meeting_zone_lock' && p.locked === true);

  occupant.client.close(true);
  const disconnectUnlocked = await host.client.nextPacket(
    (p) => p.type === 'meeting_zone_lock' && p.spotId === 'meeting-consejo' && p.locked === false,
  );
  assert.equal(disconnectUnlocked.locked, false);
});

test('hud-meeting-reader template includes dedicated zone lock controls separate from presenter lock', () => {
  assert.ok(MEETING_SLIDE_READER_HTML.includes('id="meeting-slide-lock-toggle"'));
  assert.ok(MEETING_SLIDE_READER_HTML.includes('id="meeting-zone-lock-toggle"'));
  assert.ok(MEETING_SLIDE_READER_HTML.includes('id="meeting-zone-knock-strip"'));
  assert.ok(MEETING_SLIDE_READER_HTML.includes('id="meeting-zone-locked-banner"'));
  assert.ok(MEETING_SLIDE_READER_HTML.includes('id="meeting-zone-knock-btn"'));
});

test('createPrivateMeetingRuntime wires zone lock toggle, knock strip, and locked outsider banner', () => {
  setLocale('en');
  const elements = new Map();
  function makeEl(id, tag = 'div') {
    const listeners = new Map();
    const attrs = new Map();
    const el = {
      id,
      tagName: tag.toUpperCase(),
      hidden: true,
      disabled: false,
      textContent: '',
      className: '',
      dataset: {},
      children: [],
      style: {},
      get ownerDocument() {
        return globalThis.document;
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
      addEventListener(type, fn) {
        const list = listeners.get(type) ?? [];
        list.push(fn);
        listeners.set(type, list);
      },
      click() {
        for (const fn of listeners.get('click') ?? [])
          fn({ currentTarget: el, preventDefault() {} });
      },
      appendChild(child) {
        this.children.push(child);
        if (child.id) elements.set(child.id, child);
        return child;
      },
      querySelector(sel) {
        if (sel.startsWith('#')) return elements.get(sel.slice(1)) ?? null;
        return null;
      },
      querySelectorAll() {
        return [];
      },
      closest() {
        return null;
      },
      contains() {
        return false;
      },
    };
    if (id) elements.set(id, el);
    return el;
  }

  const prevDoc = globalThis.document;
  globalThis.document = {
    getElementById: (id) => elements.get(id) ?? null,
    createElement: (tag) => makeEl('', tag),
  };

  try {
    const readerEl = makeEl('meeting-slide-reader');
    const zoneLockBtn = makeEl('meeting-zone-lock-toggle', 'button');
    const knockStrip = makeEl('meeting-zone-knock-strip');
    const knockText = makeEl('meeting-zone-knock-text');
    const knockAdmitBtn = makeEl('meeting-zone-knock-admit', 'button');
    const knockDeclineBtn = makeEl('meeting-zone-knock-decline', 'button');
    const lockedBanner = makeEl('meeting-zone-locked-banner');
    const lockedTitle = makeEl('meeting-zone-locked-title');
    const lockedDetail = makeEl('meeting-zone-locked-detail');
    const knockBtn = makeEl('meeting-zone-knock-btn', 'button');
    const knockCancelBtn = makeEl('meeting-zone-knock-cancel-btn', 'button');
    const forceUnlockBtn = makeEl('meeting-zone-force-unlock-btn', 'button');
    const badgeEl = makeEl('private-zone-badge');

    const sentPackets = [];
    let isHost = false;
    const activeZone = { id: 'meeting-consejo', name: 'Casa del Consejo' };

    const runtime = createPrivateMeetingRuntime({
      mountSlideReader: () => readerEl,
      getElementById: (id) => elements.get(id) ?? null,
      getActiveZone: () => activeZone,
      getSelf: () => ({ id: 'peer-host' }),
      getIsRoomHost: () => isHost,
      getBlockedPeers: () => new Set(),
      sendMeetingActionPacket: (type, spotId, payload) =>
        sentPackets.push({ type, spotId, ...payload }),
    });

    runtime.setActiveZone(activeZone);

    // Click zone lock toggle while unlocked -> sends lock packet.
    zoneLockBtn.click();
    assert.deepEqual(sentPackets.at(-1), {
      type: 'meeting_zone_lock',
      spotId: 'meeting-consejo',
      action: 'lock',
    });

    // Server broadcasts locked state with admitted: true.
    runtime.applyPacket({
      type: 'meeting_zone_lock',
      spotId: 'meeting-consejo',
      locked: true,
      lockedById: 'peer-host',
      lockedByName: 'Diego',
      admitted: true,
      admittedCount: 2,
    });
    assert.equal(zoneLockBtn.getAttribute('aria-pressed'), 'true');
    assert.equal(readerEl.dataset.zoneAccess, undefined);
    assert.equal(lockedBanner.hidden, true);
    assert.equal(badgeEl.dataset.zoneLocked, 'true');
    assert.equal(elements.get('private-zone-lock-pill')?.textContent, 'Locked · 2');

    // Incoming knock appears in inline knock strip and Admit sends admit packet.
    runtime.applyPacket({
      type: 'meeting_zone_knock',
      spotId: 'meeting-consejo',
      action: 'request',
      knockId: 'k-1',
      requesterId: 'peer-maya',
      requesterName: 'Maya',
    });
    assert.equal(knockStrip.hidden, false);
    assert.ok(knockText.textContent.includes('Maya'));
    knockAdmitBtn.click();
    assert.deepEqual(sentPackets.at(-1), {
      type: 'meeting_zone_knock',
      spotId: 'meeting-consejo',
      action: 'admit',
      knockId: 'k-1',
    });
    assert.ok(knockDeclineBtn);

    // Switch perspective to an unadmitted outsider inside the locked zone.
    runtime.applyPacket({
      type: 'meeting_zone_lock',
      spotId: 'meeting-consejo',
      locked: true,
      lockedById: 'peer-host',
      lockedByName: 'Diego',
      admitted: false,
      admittedCount: 2,
    });
    assert.equal(readerEl.dataset.zoneAccess, 'locked');
    assert.equal(lockedBanner.hidden, false);
    assert.ok(lockedTitle.textContent.includes('Casa del Consejo'));
    assert.ok(lockedDetail.textContent.length > 0);
    assert.equal(knockBtn.hidden, false);
    assert.equal(knockCancelBtn.hidden, true);
    assert.equal(forceUnlockBtn.hidden, true);

    // Clicking Knock to join sends knock packet.
    knockBtn.click();
    assert.deepEqual(sentPackets.at(-1), {
      type: 'meeting_zone_knock',
      spotId: 'meeting-consejo',
      action: 'knock',
    });

    // Moderator sees force-unlock button.
    isHost = true;
    runtime.setActiveZone(activeZone);
    assert.equal(forceUnlockBtn.hidden, false);
    forceUnlockBtn.click();
    assert.deepEqual(sentPackets.at(-1), {
      type: 'meeting_zone_lock',
      spotId: 'meeting-consejo',
      action: 'unlock',
    });
  } finally {
    globalThis.document = prevDoc;
  }
});

test('meeting_zone_knock forwards optional sanitized note (120-char cap) and decline reason while omitting empty fields', async (t) => {
  const srv = await startRoomServer(t, {
    ...SERVER_OPTIONS,
    zoneKnockDenyCooldownMs: 0,
  });
  const host = await joinPeer(t, srv.origin, 'Diego', 'meeting-consejo', 'zone-note-room');
  const outsider = await joinPeer(t, srv.origin, 'Marisol', OUTSIDE_SPOT_ID, 'zone-note-room');

  host.client.send({ type: 'meeting_zone_lock', spotId: 'meeting-consejo', action: 'lock' });
  await host.client.nextPacket((p) => p.type === 'meeting_zone_lock' && p.locked === true);
  await outsider.client.nextPacket((p) => p.type === 'meeting_zone_lock' && p.locked === true);
  await teleportToSpot(outsider.client, 'meeting-consejo');

  // 1. Knock with >120 char multi-line note -> truncated & single-line in request
  const longNote = `  Quick\nquestion   on\tQ4 slides ${'z'.repeat(130)}  `;
  outsider.client.send({
    type: 'meeting_zone_knock',
    spotId: 'meeting-consejo',
    action: 'knock',
    note: longNote,
  });
  const req1 = await host.client.nextPacket(
    (p) => p.type === 'meeting_zone_knock' && p.action === 'request',
  );
  assert.equal(typeof req1.note, 'string');
  assert.equal(req1.note.length, 120);
  assert.equal(req1.note.includes('\n'), false);
  assert.equal(req1.note.startsWith('Quick question on Q4 slides '), true);

  // Decline with >120 char reason -> truncated in declined packet, resolved keeps reason: 'declined'
  const longReason = `  Wrapping\tup in 5m ${'r'.repeat(130)}  `;
  host.client.send({
    type: 'meeting_zone_knock',
    spotId: 'meeting-consejo',
    action: 'decline',
    knockId: req1.knockId,
    reason: longReason,
  });
  const declined1 = await outsider.client.nextPacket(
    (p) => p.type === 'meeting_zone_knock' && p.action === 'declined',
  );
  assert.equal(typeof declined1.reason, 'string');
  assert.equal(declined1.reason.length, 120);
  assert.equal(declined1.reason.startsWith('Wrapping up in 5m '), true);

  const resolved1 = await host.client.nextPacket(
    (p) => p.type === 'meeting_zone_knock' && p.action === 'resolved',
  );
  assert.equal(resolved1.reason, 'declined');

  // 2. Empty/whitespace-only note and reason are omitted
  outsider.client.send({
    type: 'meeting_zone_knock',
    spotId: 'meeting-consejo',
    action: 'knock',
    note: '   \n\t  ',
  });
  const req2 = await host.client.nextPacket(
    (p) => p.type === 'meeting_zone_knock' && p.action === 'request',
  );
  assert.equal('note' in req2, false);

  host.client.send({
    type: 'meeting_zone_knock',
    spotId: 'meeting-consejo',
    action: 'decline',
    knockId: req2.knockId,
    reason: '   ',
  });
  const declined2 = await outsider.client.nextPacket(
    (p) => p.type === 'meeting_zone_knock' && p.action === 'declined',
  );
  assert.equal('reason' in declined2, false);
});

test('createPrivateMeetingRuntime renders visitor knock notes, inline decline chips/input, and declined reasons', () => {
  setLocale('en');
  assert.ok(MEETING_SLIDE_READER_HTML.includes('id="meeting-zone-knock-note"'));
  assert.ok(MEETING_SLIDE_READER_HTML.includes('id="meeting-zone-knock-decline-bar"'));

  const elements = new Map();
  function makeEl(id = '', tag = 'div') {
    const attrs = new Map();
    const listeners = new Map();
    const el = {
      id,
      tagName: tag.toUpperCase(),
      hidden: false,
      disabled: false,
      textContent: '',
      value: '',
      dataset: {},
      children: [],
      classList: {
        add() {},
        remove() {},
        toggle() {},
        contains() {
          return false;
        },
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
      addEventListener(type, fn) {
        const list = listeners.get(type) ?? [];
        list.push(fn);
        listeners.set(type, list);
      },
      click() {
        for (const fn of listeners.get('click') ?? []) {
          fn({ currentTarget: el, preventDefault() {} });
        }
      },
      emit(type, ev = {}) {
        for (const fn of listeners.get(type) ?? []) {
          fn({ currentTarget: el, preventDefault() {}, ...ev });
        }
      },
      focus() {},
      appendChild(child) {
        this.children.push(child);
        if (child.id) elements.set(child.id, child);
        return child;
      },
      querySelector(sel) {
        if (sel.startsWith('#')) return elements.get(sel.slice(1)) ?? null;
        return null;
      },
      querySelectorAll() {
        return [];
      },
      closest() {
        return null;
      },
      contains() {
        return false;
      },
    };
    if (id) elements.set(id, el);
    return el;
  }

  const prevDoc = globalThis.document;
  globalThis.document = {
    getElementById: (id) => elements.get(id) ?? null,
    createElement: (tag) => makeEl('', tag),
  };

  try {
    const readerEl = makeEl('meeting-slide-reader');
    const knockStrip = makeEl('meeting-zone-knock-strip');
    const knockText = makeEl('meeting-zone-knock-text');
    const knockNoteText = makeEl('meeting-zone-knock-note-text');
    const knockAdmitBtn = makeEl('meeting-zone-knock-admit', 'button');
    const knockDeclineBtn = makeEl('meeting-zone-knock-decline', 'button');
    const knockDeclineBar = makeEl('meeting-zone-knock-decline-bar');
    knockDeclineBar.hidden = true;
    const chipWrapping = makeEl('meeting-zone-knock-reason-wrapping', 'button');
    chipWrapping.dataset.zoneKnockReasonKey = 'meeting.zoneKnockReasonWrappingUp';
    const chipPrivate = makeEl('meeting-zone-knock-reason-private', 'button');
    chipPrivate.dataset.zoneKnockReasonKey = 'meeting.zoneKnockReasonPrivate';
    const chipBusy = makeEl('meeting-zone-knock-reason-busy', 'button');
    chipBusy.dataset.zoneKnockReasonKey = 'meeting.zoneKnockReasonBusy';
    const knockDeclineInput = makeEl('meeting-zone-knock-decline-input', 'input');
    const knockDeclineSendBtn = makeEl('meeting-zone-knock-decline-send', 'button');
    const lockedBanner = makeEl('meeting-zone-locked-banner');
    const lockedTitle = makeEl('meeting-zone-locked-title');
    const lockedDetail = makeEl('meeting-zone-locked-detail');
    const knockNoteWrap = makeEl('meeting-zone-knock-note-wrap');
    const knockNoteInput = makeEl('meeting-zone-knock-note', 'input');
    const knockBtn = makeEl('meeting-zone-knock-btn', 'button');
    const knockCancelBtn = makeEl('meeting-zone-knock-cancel-btn', 'button');

    const sentPackets = [];
    const activeZone = { id: 'meeting-consejo', name: 'Casa del Consejo' };
    const runtime = createPrivateMeetingRuntime({
      mountSlideReader: () => readerEl,
      getElementById: (id) => elements.get(id) ?? null,
      getActiveZone: () => activeZone,
      getSelf: () => ({ id: 'peer-host' }),
      getIsRoomHost: () => false,
      getBlockedPeers: () => new Set(),
      sendMeetingActionPacket: (type, spotId, payload) =>
        sentPackets.push({ type, spotId, ...payload }),
    });

    runtime.setActiveZone(activeZone);

    // Admitted host sees incoming knock with visitor note
    runtime.applyPacket({
      type: 'meeting_zone_lock',
      spotId: 'meeting-consejo',
      locked: true,
      admitted: true,
      admittedCount: 1,
    });
    runtime.applyPacket({
      type: 'meeting_zone_knock',
      spotId: 'meeting-consejo',
      action: 'request',
      knockId: 'k-note',
      requesterId: 'peer-marisol',
      requesterName: 'Marisol',
      note: 'Quick question on Q4 slides',
    });
    assert.equal(knockStrip.hidden, false);
    assert.equal(knockNoteText.hidden, false);
    assert.equal(knockNoteText.textContent, '“Quick question on Q4 slides”');
    assert.ok(knockText.textContent.includes('Marisol'));
    assert.ok(knockAdmitBtn);

    // Clicking Decline expands inline bar; choosing preset chip and clicking Send decline sends reason
    knockDeclineBtn.click();
    assert.equal(knockDeclineBar.hidden, false);
    assert.equal(knockDeclineBtn.getAttribute('aria-expanded'), 'true');
    chipWrapping.click();
    assert.equal(chipWrapping.getAttribute('aria-pressed'), 'true');
    knockDeclineSendBtn.click();
    assert.deepEqual(sentPackets.at(-1), {
      type: 'meeting_zone_knock',
      spotId: 'meeting-consejo',
      action: 'decline',
      knockId: 'k-note',
      reason: 'Wrapping up in 5m',
    });
    assert.equal(knockDeclineBar.hidden, true);

    // Switch to outsider view: enter note and knock
    runtime.applyPacket({
      type: 'meeting_zone_lock',
      spotId: 'meeting-consejo',
      locked: true,
      admitted: false,
      admittedCount: 1,
    });
    assert.equal(lockedBanner.hidden, false);
    assert.ok(lockedTitle.textContent.includes('Casa del Consejo'));
    assert.equal(knockNoteWrap.hidden, false);
    knockNoteInput.value = 'Quick question on Q4 slides';
    knockBtn.click();
    assert.deepEqual(sentPackets.at(-1), {
      type: 'meeting_zone_knock',
      spotId: 'meeting-consejo',
      action: 'knock',
      note: 'Quick question on Q4 slides',
    });
    assert.equal(knockCancelBtn.hidden, true);

    // Outsider receives declined with reason
    runtime.applyPacket({
      type: 'meeting_zone_knock',
      spotId: 'meeting-consejo',
      action: 'declined',
      knockId: 'k-note',
      reason: 'Wrapping up in 5m',
    });
    assert.ok(lockedDetail.textContent.includes('Wrapping up in 5m'));

    // Outsider receives declined without reason -> falls back to static copy
    runtime.applyPacket({
      type: 'meeting_zone_knock',
      spotId: 'meeting-consejo',
      action: 'declined',
      knockId: 'k-note-2',
    });
    assert.equal(lockedDetail.textContent, 'Your request to join Casa del Consejo was declined.');
    assert.ok(chipPrivate);
    assert.ok(chipBusy);
    assert.ok(knockDeclineInput);
  } finally {
    globalThis.document = prevDoc;
  }
});

test('locked zone excludes unadmitted peers inside radius from screen-share viewerIds, start, and stop broadcasts while preserving admitted, host-moderator, and post-admit delivery', async (t) => {
  const srv = await startRoomServer(t, {
    ...SERVER_OPTIONS,
    meetingScreenControlBurst: 32,
    meetingScreenControlIntervalMs: 0,
  });
  const roomId = 'screen-lock-room';
  const host = await joinPeer(t, srv.origin, 'RoomHost', OUTSIDE_SPOT_ID, roomId);
  const presenter = await joinPeer(t, srv.origin, 'Presenter', 'meeting-consejo', roomId);
  const admitted = await joinPeer(t, srv.origin, 'Admitted', 'meeting-consejo', roomId);
  const outsider = await joinPeer(t, srv.origin, 'Outsider', OUTSIDE_SPOT_ID, roomId);

  // Presenter locks meeting-consejo; outsider then teleports physically inside the locked radius.
  presenter.client.send({ type: 'meeting_zone_lock', spotId: 'meeting-consejo', action: 'lock' });
  await presenter.client.nextPacket((p) => p.type === 'meeting_zone_lock' && p.locked === true);
  await admitted.client.nextPacket((p) => p.type === 'meeting_zone_lock' && p.locked === true);
  await outsider.client.nextPacket((p) => p.type === 'meeting_zone_lock' && p.locked === true);

  await teleportToSpot(outsider.client, 'meeting-consejo');

  // 1. Start screen share: admitted peer is enrolled & receives start; outsider is excluded & receives nothing.
  presenter.client.send({ type: 'meeting_screen', spotId: 'meeting-consejo', action: 'start' });
  const startForPresenter = await presenter.client.nextPacket(
    (p) => p.type === 'meeting_screen' && p.action === 'start',
  );
  assert.ok(startForPresenter.viewerIds.includes(admitted.id));
  assert.equal(startForPresenter.viewerIds.includes(outsider.id), false);

  const startForAdmitted = await admitted.client.nextPacket(
    (p) => p.type === 'meeting_screen' && p.action === 'start',
  );
  assert.equal(startForAdmitted.screen?.presenterId, presenter.id);
  await outsider.client.expectNone((p) => p.type === 'meeting_screen', 120);

  // 2. Presenter stops screen share: admitted & presenter receive stop; outsider receives nothing.
  presenter.client.send({ type: 'meeting_screen', spotId: 'meeting-consejo', action: 'stop' });
  const stopForPresenter = await presenter.client.nextPacket(
    (p) => p.type === 'meeting_screen' && p.action === 'stop',
  );
  const stopForAdmitted = await admitted.client.nextPacket(
    (p) => p.type === 'meeting_screen' && p.action === 'stop',
  );
  assert.equal(stopForPresenter.reason, 'stopped');
  assert.equal(stopForAdmitted.reason, 'stopped');
  await outsider.client.expectNone((p) => p.type === 'meeting_screen', 120);

  // 3. Room host outside the locked zone force-stops the share: host, presenter, and admitted receive stop; outsider does not.
  presenter.client.send({ type: 'meeting_screen', spotId: 'meeting-consejo', action: 'start' });
  await presenter.client.nextPacket((p) => p.type === 'meeting_screen' && p.action === 'start');
  await admitted.client.nextPacket((p) => p.type === 'meeting_screen' && p.action === 'start');

  host.client.send({ type: 'meeting_screen', spotId: 'meeting-consejo', action: 'stop' });
  const stopForHost = await host.client.nextPacket(
    (p) => p.type === 'meeting_screen' && p.action === 'stop',
  );
  const hostStopForAdmitted = await admitted.client.nextPacket(
    (p) => p.type === 'meeting_screen' && p.action === 'stop',
  );
  await presenter.client.nextPacket((p) => p.type === 'meeting_screen' && p.action === 'stop');
  assert.equal(stopForHost.reason, 'host_stopped');
  assert.equal(hostStopForAdmitted.reason, 'host_stopped');
  await outsider.client.expectNone((p) => p.type === 'meeting_screen', 120);

  // 4. Once admitted via knock approval during an active share, outsider receives start and subsequent stop.
  presenter.client.send({ type: 'meeting_screen', spotId: 'meeting-consejo', action: 'start' });
  await presenter.client.nextPacket((p) => p.type === 'meeting_screen' && p.action === 'start');
  await admitted.client.nextPacket((p) => p.type === 'meeting_screen' && p.action === 'start');

  outsider.client.send({ type: 'meeting_zone_knock', spotId: 'meeting-consejo', action: 'knock' });
  const knockReq = await presenter.client.nextPacket(
    (p) => p.type === 'meeting_zone_knock' && p.action === 'request',
  );
  presenter.client.send({
    type: 'meeting_zone_knock',
    spotId: 'meeting-consejo',
    action: 'admit',
    knockId: knockReq.knockId,
  });

  const startAfterAdmit = await outsider.client.nextPacket(
    (p) => p.type === 'meeting_screen' && p.action === 'start',
  );
  assert.equal(startAfterAdmit.screen?.presenterId, presenter.id);

  presenter.client.send({ type: 'meeting_screen', spotId: 'meeting-consejo', action: 'stop' });
  const stopAfterAdmit = await outsider.client.nextPacket(
    (p) => p.type === 'meeting_screen' && p.action === 'stop',
  );
  assert.equal(stopAfterAdmit.reason, 'stopped');
});

test('locked zone suppresses viewer_limit, start, and stop notifications for unadmitted peers when viewer cap is full', async (t) => {
  const srv = await startRoomServer(t, {
    ...SERVER_OPTIONS,
    meetingScreenControlBurst: 32,
    meetingScreenControlIntervalMs: 0,
  });
  const roomId = 'screen-lock-limit-room';
  const presenter = await joinPeer(t, srv.origin, 'Presenter', 'meeting-consejo', roomId);
  const viewers = [];
  for (let i = 0; i < MEETING_SCREEN_MAX_VIEWERS; i += 1) {
    viewers.push(await joinPeer(t, srv.origin, `Viewer${i}`, 'meeting-consejo', roomId));
  }
  const outsider = await joinPeer(t, srv.origin, 'Outsider', OUTSIDE_SPOT_ID, roomId);

  presenter.client.send({ type: 'meeting_zone_lock', spotId: 'meeting-consejo', action: 'lock' });
  await presenter.client.nextPacket((p) => p.type === 'meeting_zone_lock' && p.locked === true);
  await outsider.client.nextPacket((p) => p.type === 'meeting_zone_lock' && p.locked === true);

  await teleportToSpot(outsider.client, 'meeting-consejo');

  presenter.client.send({ type: 'meeting_screen', spotId: 'meeting-consejo', action: 'start' });
  const startForPresenter = await presenter.client.nextPacket(
    (p) => p.type === 'meeting_screen' && p.action === 'start',
  );
  assert.equal(startForPresenter.viewerIds.length, MEETING_SCREEN_MAX_VIEWERS);
  assert.equal(startForPresenter.viewerIds.includes(outsider.id), false);
  await outsider.client.expectNone((p) => p.type === 'meeting_screen', 120);

  presenter.client.send({ type: 'meeting_screen', spotId: 'meeting-consejo', action: 'stop' });
  await presenter.client.nextPacket((p) => p.type === 'meeting_screen' && p.action === 'stop');
  await outsider.client.expectNone((p) => p.type === 'meeting_screen', 120);
});

test('in-zone moves emit zero duplicate meeting_zone_knock frames and re-entry delivers pending knocks once', async (t) => {
  const srv = await startRoomServer(t, {
    ...SERVER_OPTIONS,
    zoneKnockTtlMs: 15_000,
  });
  const roomId = 'in-zone-move-knocks-room';
  const host = await joinPeer(t, srv.origin, 'Host', 'meeting-consejo', roomId);
  const coHost = await joinPeer(t, srv.origin, 'CoHost', 'meeting-consejo', roomId);

  // Lock meeting-consejo with two admitted occupants so Host can leave without auto-unlocking.
  host.client.send({ type: 'meeting_zone_lock', spotId: 'meeting-consejo', action: 'lock' });
  await host.client.nextPacket((p) => p.type === 'meeting_zone_lock' && p.locked === true);
  await coHost.client.nextPacket((p) => p.type === 'meeting_zone_lock' && p.locked === true);

  // Queue 4 pending knocks from outsiders inside the knock halo.
  const knockIds = new Set();
  for (let i = 0; i < 4; i += 1) {
    const knocker = await joinPeer(t, srv.origin, `Knocker${i}`, OUTSIDE_SPOT_ID, roomId);
    await teleportToSpot(knocker.client, 'meeting-consejo');
    knocker.client.send({ type: 'meeting_zone_knock', spotId: 'meeting-consejo', action: 'knock' });
    const pending = await knocker.client.nextPacket(
      (p) => p.type === 'meeting_zone_knock' && p.action === 'pending',
    );
    knockIds.add(pending.knockId);
    await host.client.nextPacket(
      (p) =>
        p.type === 'meeting_zone_knock' && p.action === 'request' && p.knockId === pending.knockId,
    );
  }
  assert.equal(knockIds.size, 4);

  // Record host's current pose via a teleport inside meeting-consejo (same zone -> no duplicate knocks).
  const pose = await teleportToSpot(host.client, 'meeting-consejo');
  await host.client.expectNone(
    (p) => p.type === 'meeting_zone_knock' && p.action === 'request',
    120,
  );

  // Perform 20 accepted in-zone moves spaced by 45ms (> MOVE_INTERVAL=40ms).
  let acceptedMoves = 0;
  for (let step = 1; step <= 20; step += 1) {
    const angle = (step * 0.25) % (Math.PI * 2);
    const offset = step % 2 === 0 ? 0.02 : -0.02;
    host.client.send({
      type: 'move',
      x: pose.x + offset,
      north: pose.north,
      angle,
    });
    const observed = await coHost.client.nextPacket(
      (p) =>
        (p.type === 'move' && p.id === host.id) ||
        (p.type === 'moves' &&
          Array.isArray(p.moves) &&
          p.moves.some((entry) => entry.id === host.id)),
      1_000,
    );
    if (observed) acceptedMoves += 1;
    await new Promise((r) => setTimeout(r, 45));
  }
  assert.equal(acceptedMoves, 20);

  // Zero duplicate knock request frames should have been delivered to Host during the 20 moves.
  await host.client.expectNone(
    (p) => p.type === 'meeting_zone_knock' && p.action === 'request',
    150,
  );

  // Host leaves the locked zone -> occupancy drops to 1, no knock frames sent.
  await teleportToSpot(host.client, OUTSIDE_SPOT_ID);
  const leftOcc = await coHost.client.nextPacket(
    (p) => p.type === 'meeting_zone_lock' && p.reason === 'occupancy' && p.admittedCount === 1,
  );
  assert.equal(leftOcc.admittedCount, 1);
  await host.client.expectNone(
    (p) => p.type === 'meeting_zone_knock' && p.action === 'request',
    100,
  );

  // Host re-enters the locked zone -> receives each of the 4 pending knocks exactly once.
  await teleportToSpot(host.client, 'meeting-consejo');
  const redeliveredIds = new Set();
  for (let i = 0; i < 4; i += 1) {
    const req = await host.client.nextPacket(
      (p) => p.type === 'meeting_zone_knock' && p.action === 'request',
    );
    redeliveredIds.add(req.knockId);
  }
  assert.deepEqual(redeliveredIds, knockIds);
  await host.client.expectNone(
    (p) => p.type === 'meeting_zone_knock' && p.action === 'request',
    120,
  );
});

test('broadcastMeetingZoneLock preserves per-peer admitted flags with at most 2 JSON.stringify calls per broadcast', async (t) => {
  const srv = await startRoomServer(t, SERVER_OPTIONS);
  const roomId = 'preserialize-lock-room';
  const admittedPeers = [
    await joinPeer(t, srv.origin, 'Admitted0', 'meeting-consejo', roomId),
    await joinPeer(t, srv.origin, 'Admitted1', 'meeting-consejo', roomId),
    await joinPeer(t, srv.origin, 'Admitted2', 'meeting-consejo', roomId),
  ];
  const outsiderPeers = [
    await joinPeer(t, srv.origin, 'Outsider0', OUTSIDE_SPOT_ID, roomId),
    await joinPeer(t, srv.origin, 'Outsider1', OUTSIDE_SPOT_ID, roomId),
    await joinPeer(t, srv.origin, 'Outsider2', OUTSIDE_SPOT_ID, roomId),
    await joinPeer(t, srv.origin, 'Outsider3', OUTSIDE_SPOT_ID, roomId),
    await joinPeer(t, srv.origin, 'Outsider4', OUTSIDE_SPOT_ID, roomId),
  ];

  const origStringify = JSON.stringify;
  let lockStringifyCalls = 0;
  JSON.stringify = function spyStringify(value, ...rest) {
    if (
      value &&
      typeof value === 'object' &&
      value.type === 'meeting_zone_lock' &&
      typeof value.locked === 'boolean'
    ) {
      lockStringifyCalls += 1;
    }
    return origStringify.call(this, value, ...rest);
  };
  t.after(() => {
    JSON.stringify = origStringify;
  });

  // 1. Lock creation: 8 peers (3 admitted, 5 unadmitted) -> at most 2 serializations.
  lockStringifyCalls = 0;
  admittedPeers[0].client.send({
    type: 'meeting_zone_lock',
    spotId: 'meeting-consejo',
    action: 'lock',
  });
  const lockedAdmittedPkts = await Promise.all(
    admittedPeers.map((peer) =>
      peer.client.nextPacket(
        (p) =>
          p.type === 'meeting_zone_lock' && p.spotId === 'meeting-consejo' && p.locked === true,
      ),
    ),
  );
  const lockedOutsiderPkts = await Promise.all(
    outsiderPeers.map((peer) =>
      peer.client.nextPacket(
        (p) =>
          p.type === 'meeting_zone_lock' && p.spotId === 'meeting-consejo' && p.locked === true,
      ),
    ),
  );
  for (const pkt of lockedAdmittedPkts) {
    assert.equal(pkt.admitted, true);
    assert.equal(pkt.admittedCount, 3);
    assert.equal(pkt.reason, 'locked');
  }
  for (const pkt of lockedOutsiderPkts) {
    assert.equal(pkt.admitted, false);
    assert.equal(pkt.admittedCount, 3);
    assert.equal(pkt.reason, 'locked');
  }
  assert.equal(lockStringifyCalls, 2);

  // 2. Occupancy broadcast on zone exit: 8 peers -> at most 2 serializations.
  lockStringifyCalls = 0;
  await teleportToSpot(admittedPeers[2].client, OUTSIDE_SPOT_ID);
  const occAdmittedPkts = await Promise.all(
    admittedPeers.map((peer) =>
      peer.client.nextPacket(
        (p) =>
          p.type === 'meeting_zone_lock' &&
          p.spotId === 'meeting-consejo' &&
          p.reason === 'occupancy',
      ),
    ),
  );
  const occOutsiderPkts = await Promise.all(
    outsiderPeers.map((peer) =>
      peer.client.nextPacket(
        (p) =>
          p.type === 'meeting_zone_lock' &&
          p.spotId === 'meeting-consejo' &&
          p.reason === 'occupancy',
      ),
    ),
  );
  for (const pkt of occAdmittedPkts) {
    assert.equal(pkt.admitted, true);
    assert.equal(pkt.admittedCount, 2);
  }
  for (const pkt of occOutsiderPkts) {
    assert.equal(pkt.admitted, false);
    assert.equal(pkt.admittedCount, 2);
  }
  assert.equal(lockStringifyCalls, 2);

  // 3. Unlock broadcast: 8 peers -> exactly 1 serialization with admitted: true for everyone.
  lockStringifyCalls = 0;
  admittedPeers[0].client.send({
    type: 'meeting_zone_lock',
    spotId: 'meeting-consejo',
    action: 'unlock',
  });
  const unlockedPkts = await Promise.all(
    [...admittedPeers, ...outsiderPeers].map((peer) =>
      peer.client.nextPacket(
        (p) =>
          p.type === 'meeting_zone_lock' && p.spotId === 'meeting-consejo' && p.locked === false,
      ),
    ),
  );
  for (const pkt of unlockedPkts) {
    assert.equal(pkt.admitted, true);
    assert.equal(pkt.admittedCount, 0);
  }
  assert.equal(lockStringifyCalls, 1);
});

test('pending knock notes survive occupant in-zone moves and teleport re-entry without redundant move broadcasts', async (t) => {
  const srv = await startRoomServer(t, {
    ...SERVER_OPTIONS,
    zoneKnockTtlMs: 15_000,
  });
  const roomId = 'knock-note-sync-room';
  const host = await joinPeer(t, srv.origin, 'Host', 'meeting-consejo', roomId);
  const coHost = await joinPeer(t, srv.origin, 'CoHost', 'meeting-consejo', roomId);
  const visitorWithNote = await joinPeer(t, srv.origin, 'Marisol', OUTSIDE_SPOT_ID, roomId);
  const visitorNoNote = await joinPeer(t, srv.origin, 'Mateo', OUTSIDE_SPOT_ID, roomId);

  host.client.send({ type: 'meeting_zone_lock', spotId: 'meeting-consejo', action: 'lock' });
  await host.client.nextPacket((p) => p.type === 'meeting_zone_lock' && p.locked === true);
  await coHost.client.nextPacket((p) => p.type === 'meeting_zone_lock' && p.locked === true);

  await teleportToSpot(visitorWithNote.client, 'meeting-consejo');
  await teleportToSpot(visitorNoNote.client, 'meeting-consejo');

  visitorWithNote.client.send({
    type: 'meeting_zone_knock',
    spotId: 'meeting-consejo',
    action: 'knock',
    note: 'Bringing Q4 budget slides',
  });
  const pendingWithNote = await visitorWithNote.client.nextPacket(
    (p) => p.type === 'meeting_zone_knock' && p.action === 'pending',
  );
  const initialNoteReq = await host.client.nextPacket(
    (p) =>
      p.type === 'meeting_zone_knock' &&
      p.action === 'request' &&
      p.knockId === pendingWithNote.knockId,
  );
  assert.equal(initialNoteReq.note, 'Bringing Q4 budget slides');

  visitorNoNote.client.send({
    type: 'meeting_zone_knock',
    spotId: 'meeting-consejo',
    action: 'knock',
  });
  const pendingNoNote = await visitorNoNote.client.nextPacket(
    (p) => p.type === 'meeting_zone_knock' && p.action === 'pending',
  );
  const initialNoNoteReq = await host.client.nextPacket(
    (p) =>
      p.type === 'meeting_zone_knock' &&
      p.action === 'request' &&
      p.knockId === pendingNoNote.knockId,
  );
  assert.equal('note' in initialNoNoteReq, false);

  // Accepted in-zone moves do not re-broadcast pending knocks.
  const pose = await teleportToSpot(host.client, 'meeting-consejo');
  for (let step = 1; step <= 4; step += 1) {
    host.client.send({
      type: 'move',
      x: pose.x + (step % 2 === 0 ? 0.02 : -0.02),
      north: pose.north,
      angle: step * 0.3,
    });
    await coHost.client.nextPacket(
      (p) =>
        (p.type === 'move' && p.id === host.id) ||
        (p.type === 'moves' &&
          Array.isArray(p.moves) &&
          p.moves.some((entry) => entry.id === host.id)),
      1_000,
    );
    await new Promise((r) => setTimeout(r, 45));
  }
  await host.client.expectNone(
    (p) => p.type === 'meeting_zone_knock' && p.action === 'request',
    120,
  );

  // Host teleports out and back in -> receives both pending knocks with note intact / omitted appropriately.
  await teleportToSpot(host.client, OUTSIDE_SPOT_ID);
  await coHost.client.nextPacket(
    (p) => p.type === 'meeting_zone_lock' && p.reason === 'occupancy' && p.admittedCount === 1,
  );
  await teleportToSpot(host.client, 'meeting-consejo');

  const resynced = new Map();
  for (let i = 0; i < 2; i += 1) {
    const req = await host.client.nextPacket(
      (p) => p.type === 'meeting_zone_knock' && p.action === 'request',
    );
    resynced.set(req.knockId, req);
  }
  assert.equal(resynced.get(pendingWithNote.knockId)?.note, 'Bringing Q4 budget slides');
  assert.equal('note' in (resynced.get(pendingNoNote.knockId) ?? {}), false);
});

test('createPrivateMeetingRuntime preserves knock notes on resync, manages focus across knock controls, announces knock errors politely, and closes decline bar on container Escape', () => {
  setLocale('en');
  const elements = new Map();
  const doc = {
    activeElement: null,
    getElementById: (id) => elements.get(id) ?? null,
    createElement: (tag) => makeEl('', tag),
  };

  function makeEl(id = '', tag = 'div') {
    const attrs = new Map();
    const listeners = new Map();
    const el = {
      id,
      tagName: tag.toUpperCase(),
      hidden: false,
      disabled: false,
      inert: false,
      isConnected: true,
      textContent: '',
      value: '',
      dataset: {},
      children: [],
      parentElement: null,
      ownerDocument: doc,
      classList: {
        add() {},
        remove() {},
        toggle() {},
        contains() {
          return false;
        },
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
      addEventListener(type, fn) {
        const list = listeners.get(type) ?? [];
        list.push(fn);
        listeners.set(type, list);
      },
      click() {
        for (const fn of listeners.get('click') ?? []) {
          fn({ currentTarget: el, target: el, preventDefault() {}, stopPropagation() {} });
        }
      },
      emit(type, ev = {}) {
        let stopped = false;
        const event = {
          target: el,
          preventDefault() {
            event.defaultPrevented = true;
          },
          stopPropagation() {
            stopped = true;
            event.propagationStopped = true;
          },
          defaultPrevented: false,
          propagationStopped: false,
          ...ev,
        };
        let curr = el;
        while (curr && !stopped) {
          event.currentTarget = curr;
          for (const fn of curr._listeners.get(type) ?? []) {
            fn(event);
          }
          curr = curr.parentElement;
        }
        return event;
      },
      focus() {
        doc.activeElement = el;
      },
      appendChild(child) {
        child.parentElement = el;
        this.children.push(child);
        if (child.id) elements.set(child.id, child);
        return child;
      },
      querySelector(sel) {
        if (sel.startsWith('#')) return elements.get(sel.slice(1)) ?? null;
        return null;
      },
      querySelectorAll() {
        return [];
      },
      closest() {
        return null;
      },
      contains(target) {
        if (!target) return false;
        if (target === el) return true;
        return el.children.some((child) => child.contains?.(target));
      },
      _listeners: listeners,
    };
    if (id) elements.set(id, el);
    return el;
  }

  const prevDoc = globalThis.document;
  globalThis.document = doc;

  try {
    const readerEl = makeEl('meeting-slide-reader');
    const zoneLockBtn = makeEl('meeting-zone-lock-toggle', 'button');
    const knockStrip = makeEl('meeting-zone-knock-strip');
    const knockText = makeEl('meeting-zone-knock-text');
    const knockNoteText = makeEl('meeting-zone-knock-note-text');
    const knockAdmitBtn = makeEl('meeting-zone-knock-admit', 'button');
    const knockDeclineBtn = makeEl('meeting-zone-knock-decline', 'button');
    const knockDeclineBar = makeEl('meeting-zone-knock-decline-bar');
    knockDeclineBar.hidden = true;
    const chipWrapping = makeEl('meeting-zone-knock-reason-wrapping', 'button');
    chipWrapping.dataset.zoneKnockReasonKey = 'meeting.zoneKnockReasonWrappingUp';
    const knockDeclineInput = makeEl('meeting-zone-knock-decline-input', 'input');
    const knockDeclineSendBtn = makeEl('meeting-zone-knock-decline-send', 'button');
    const lockedBanner = makeEl('meeting-zone-locked-banner');
    const lockedTitle = makeEl('meeting-zone-locked-title');
    const lockedDetail = makeEl('meeting-zone-locked-detail');
    const knockNoteWrap = makeEl('meeting-zone-knock-note-wrap');
    const knockNoteInput = makeEl('meeting-zone-knock-note', 'input');
    const knockBtn = makeEl('meeting-zone-knock-btn', 'button');
    const knockCancelBtn = makeEl('meeting-zone-knock-cancel-btn', 'button');
    knockCancelBtn.hidden = true;

    knockDeclineBar.appendChild(chipWrapping);
    knockDeclineBar.appendChild(knockDeclineInput);
    knockDeclineBar.appendChild(knockDeclineSendBtn);
    knockStrip.appendChild(knockText);
    knockStrip.appendChild(knockNoteText);
    knockStrip.appendChild(knockAdmitBtn);
    knockStrip.appendChild(knockDeclineBtn);
    knockStrip.appendChild(knockDeclineBar);
    knockNoteWrap.appendChild(knockNoteInput);
    lockedBanner.appendChild(lockedTitle);
    lockedBanner.appendChild(lockedDetail);
    lockedBanner.appendChild(knockNoteWrap);
    lockedBanner.appendChild(knockBtn);
    lockedBanner.appendChild(knockCancelBtn);
    readerEl.appendChild(zoneLockBtn);
    readerEl.appendChild(knockStrip);
    readerEl.appendChild(lockedBanner);

    const announcements = [];
    let bellCount = 0;
    const activeZone = { id: 'meeting-consejo', name: 'Casa del Consejo' };
    const runtime = createPrivateMeetingRuntime({
      mountSlideReader: () => readerEl,
      getElementById: (id) => elements.get(id) ?? null,
      getActiveZone: () => activeZone,
      getSelf: () => ({ id: 'peer-host' }),
      getWorld: () => ({
        getMeetingSlide: () => ({ title: 'Agenda', bullets: [], index: 0, total: 1 }),
      }),
      getIsRoomHost: () => false,
      getBlockedPeers: () => new Set(),
      playBell: () => {
        bellCount += 1;
      },
      announcer: {
        announcePolite(message, opts) {
          announcements.push({ message, opts });
        },
      },
      sendMeetingActionPacket: () => {},
    });

    runtime.setActiveZone(activeZone);
    runtime.applyPacket({
      type: 'meeting_zone_lock',
      spotId: 'meeting-consejo',
      locked: true,
      admitted: true,
      admittedCount: 1,
    });

    // 1. Incoming knock with note; re-synced request omitting note preserves stored note without duplicate chimes/announcements.
    const beforeKnockAnnouncements = announcements.length;
    runtime.applyPacket({
      type: 'meeting_zone_knock',
      spotId: 'meeting-consejo',
      action: 'request',
      knockId: 'k-1',
      requesterId: 'peer-marisol',
      requesterName: 'Marisol',
      note: 'Quick Q4 sync',
    });
    assert.equal(knockNoteText.textContent, '“Quick Q4 sync”');
    assert.equal(bellCount, 1);
    assert.equal(announcements.length, beforeKnockAnnouncements + 1);

    runtime.applyPacket({
      type: 'meeting_zone_knock',
      spotId: 'meeting-consejo',
      action: 'request',
      knockId: 'k-1',
      requesterId: 'peer-marisol',
      requesterName: 'Marisol',
    });
    assert.equal(knockNoteText.textContent, '“Quick Q4 sync”');
    assert.equal(bellCount, 1);
    assert.equal(announcements.length, beforeKnockAnnouncements + 1);

    // Explicit string note on re-sync updates the stored note.
    runtime.applyPacket({
      type: 'meeting_zone_knock',
      spotId: 'meeting-consejo',
      action: 'request',
      knockId: 'k-1',
      requesterId: 'peer-marisol',
      requesterName: 'Marisol',
      note: 'Updated note',
    });
    assert.equal(knockNoteText.textContent, '“Updated note”');

    // 2. Pressing Escape from preset chip, text input, or Send button closes decline bar and restores focus to Decline button.
    for (const control of [chipWrapping, knockDeclineInput, knockDeclineSendBtn]) {
      knockDeclineBtn.click();
      assert.equal(knockDeclineBar.hidden, false);
      assert.equal(knockDeclineBtn.getAttribute('aria-expanded'), 'true');
      control.focus();
      const ev = control.emit('keydown', { key: 'Escape' });
      assert.equal(ev.defaultPrevented, true);
      assert.equal(ev.propagationStopped, true);
      assert.equal(knockDeclineBar.hidden, true);
      assert.equal(knockDeclineBtn.getAttribute('aria-expanded'), 'false');
      assert.equal(doc.activeElement, knockDeclineBtn);
    }

    // 3. Hiding decline bar when active knock changes moves focus to Decline button; hiding knock strip moves focus to zone lock toggle.
    runtime.applyPacket({
      type: 'meeting_zone_knock',
      spotId: 'meeting-consejo',
      action: 'request',
      knockId: 'k-2',
      requesterId: 'peer-mateo',
      requesterName: 'Mateo',
    });
    knockDeclineBtn.click();
    knockDeclineInput.focus();
    runtime.applyPacket({
      type: 'meeting_zone_knock',
      spotId: 'meeting-consejo',
      action: 'resolved',
      knockId: 'k-1',
    });
    assert.equal(knockDeclineBar.hidden, true);
    assert.equal(doc.activeElement, knockDeclineBtn);

    knockAdmitBtn.focus();
    runtime.applyPacket({
      type: 'meeting_zone_knock',
      spotId: 'meeting-consejo',
      action: 'resolved',
      knockId: 'k-2',
    });
    assert.equal(knockStrip.hidden, true);
    assert.equal(doc.activeElement, zoneLockBtn);

    // 4. Outsider banner focus transitions across submit (from note input and Knock button), cancel, declined, and error.
    runtime.applyPacket({
      type: 'meeting_zone_lock',
      spotId: 'meeting-consejo',
      locked: true,
      admitted: false,
      admittedCount: 1,
    });
    knockNoteInput.focus();
    runtime.applyPacket({
      type: 'meeting_zone_knock',
      spotId: 'meeting-consejo',
      action: 'pending',
      knockId: 'k-out-1',
    });
    assert.equal(knockNoteWrap.hidden, true);
    assert.equal(knockCancelBtn.hidden, false);
    assert.equal(doc.activeElement, knockCancelBtn);

    runtime.applyPacket({
      type: 'meeting_zone_knock',
      spotId: 'meeting-consejo',
      action: 'cancelled',
      knockId: 'k-out-1',
    });
    assert.equal(knockCancelBtn.hidden, true);
    assert.equal(knockBtn.hidden, false);
    assert.equal(doc.activeElement, knockBtn);

    knockBtn.focus();
    runtime.applyPacket({
      type: 'meeting_zone_knock',
      spotId: 'meeting-consejo',
      action: 'pending',
      knockId: 'k-out-2',
    });
    assert.equal(doc.activeElement, knockCancelBtn);

    // 5. Knock error announces mapped error string politely when allowFeedback is true, and restores focus to Knock button.
    const beforeErrorAnnouncements = announcements.length;
    runtime.applyPacket({
      type: 'meeting_zone_knock',
      spotId: 'meeting-consejo',
      action: 'error',
      code: 'rate_limited',
    });
    assert.equal(doc.activeElement, knockBtn);
    assert.equal(announcements.length, beforeErrorAnnouncements + 1);
    assert.equal(announcements.at(-1).message, lockedDetail.textContent);
    assert.deepEqual(announcements.at(-1).opts, {
      dedupeKey: 'meeting-zone-knock',
      forceRepeat: true,
    });

    // Silent error replay (allowFeedback: false) updates text without announcing.
    runtime.applyPacket(
      {
        type: 'meeting_zone_knock',
        spotId: 'meeting-consejo',
        action: 'error',
        code: 'queue_full',
      },
      { allowFeedback: false },
    );
    assert.equal(announcements.length, beforeErrorAnnouncements + 1);
  } finally {
    globalThis.document = prevDoc;
  }
});
