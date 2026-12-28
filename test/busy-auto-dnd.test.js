import assert from 'node:assert/strict';
import { once } from 'node:events';
import fs from 'node:fs';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import vm from 'node:vm';
import { WebSocket } from 'ws';
import { createCityServer } from '../server/index.js';
import {
  CUSTOM_STATUS_PRESETS,
  normalizePresenceStatus,
  projectVisitorAvailability,
} from '../shared/presence.js';
import { VOICE_SAMPLES } from '../shared/voice.js';
import { createBackgroundAlertController } from '../src/background-alerts.js';
import { MESSAGES, setLocale, t } from '../src/i18n.js';

const hudSessionSrc = fs.readFileSync(new URL('../src/hud-session.js', import.meta.url), 'utf8');

async function startServer(tCtx) {
  const { http, stop } = createCityServer();
  http.listen(0, '127.0.0.1');
  await once(http, 'listening');
  tCtx.after(() => {
    if (http.listening) return stop();
  });
  return `http://127.0.0.1:${http.address().port}`;
}

async function connectPeer(origin, name) {
  const wsUrl = `${origin.replace('http:', 'ws:')}/room`;
  const wire = new WebSocket(wsUrl, { origin });
  const inbox = [];
  const voiceFrames = [];
  wire.on('error', () => {});
  wire.on('message', (data, binary) => {
    if (binary) voiceFrames.push(data);
    else inbox.push(JSON.parse(data.toString()));
  });
  await once(wire, 'open');
  const send = (packet) => wire.send(JSON.stringify(packet));
  async function take(type, timeoutMs = 2000) {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const idx = inbox.findIndex((packet) => packet.type === type);
      if (idx !== -1) return inbox.splice(idx, 1)[0];
      if (Date.now() >= deadline) {
        throw new Error(`Timed out waiting for packet "${type}"`);
      }
      await delay(10);
    }
  }
  send({ type: 'join', name });
  const welcome = await take('welcome');
  return { wire, send, take, inbox, voiceFrames, welcome, id: welcome.self.id };
}

test('projectVisitorAvailability blocks follow, jump, message, and ring for busy and busy presets while keeping locate enabled', () => {
  const activePeer = { id: 'p1', name: 'Marisol', status: 'active', quietMode: false };
  const awayPeer = { id: 'p2', name: 'Mateo', status: 'away', quietMode: false };
  const busyPeer = { id: 'p3', name: 'Elena', status: 'busy', quietMode: false };

  assert.deepEqual(projectVisitorAvailability(activePeer), {
    blocked: false,
    quiet: false,
    canLocate: true,
    canFollow: true,
    canJump: true,
    canMessage: true,
    canRing: true,
  });

  assert.deepEqual(projectVisitorAvailability(awayPeer), {
    blocked: false,
    quiet: false,
    canLocate: true,
    canFollow: true,
    canJump: true,
    canMessage: true,
    canRing: true,
  });

  assert.deepEqual(projectVisitorAvailability(busyPeer), {
    blocked: false,
    quiet: false,
    canLocate: true,
    canFollow: false,
    canJump: false,
    canMessage: false,
    canRing: false,
  });

  // Both meeting and focusing presets map to status === 'busy'
  const meetingPreset = CUSTOM_STATUS_PRESETS.find((p) => p.id === 'meeting');
  const focusingPreset = CUSTOM_STATUS_PRESETS.find((p) => p.id === 'focusing');
  assert.equal(meetingPreset?.status, 'busy');
  assert.equal(focusingPreset?.status, 'busy');

  for (const preset of [meetingPreset, focusingPreset]) {
    const presetPeer = {
      id: `p-${preset.id}`,
      name: 'Preset Peer',
      status: preset.status,
      quietMode: false,
    };
    const availability = projectVisitorAvailability(presetPeer);
    assert.equal(availability.canLocate, true);
    assert.equal(availability.canFollow, false);
    assert.equal(availability.canJump, false);
    assert.equal(availability.canMessage, false);
    assert.equal(availability.canRing, false);
    assert.equal(availability.quiet, false);
  }
});

test('server rejects teleports, DMs, and rings to busy peers while preserving proximity voice and restoring on active', async (tCtx) => {
  const origin = await startServer(tCtx);
  const alice = await connectPeer(origin, 'Alice');
  const bob = await connectPeer(origin, 'Bob');
  tCtx.after(() => {
    alice.wire.close();
    bob.wire.close();
  });

  // Drain initial join notifications
  await alice.take('join');

  // Bob sets status to busy (quietMode remains false)
  bob.send({ type: 'status', status: 'busy', statusEmoji: '📅', statusText: 'In a meeting' });
  const busyBroadcast = await alice.take('status');
  assert.equal(busyBroadcast.id, bob.id);
  assert.equal(busyBroadcast.status, 'busy');

  // 1. Teleport to busy peer is rejected
  alice.send({ type: 'teleport', targetType: 'player', playerId: bob.id });
  const teleportRejected = await alice.take('teleport_rejected');
  assert.equal(teleportRejected.reason, 'target_unavailable');

  // 2. Direct message to busy peer is rejected
  alice.send({ type: 'chat', to: bob.id, text: 'Quick question?' });
  const dmError = await alice.take('chat_error');
  assert.equal(dmError.code, 'recipient_unavailable');

  // 3. Ring to busy peer is rejected
  alice.send({ type: 'ring', targetId: bob.id });
  const ringRejected = await alice.take('ring_rejected');
  assert.equal(ringRejected.reason, 'target_unavailable');

  // 4. Proximity voice still reaches busy peer when quietMode is off
  alice.send({ type: 'mic', enabled: true, speaking: true });
  await bob.take('voice');
  const pcmFrame = Buffer.alloc(VOICE_SAMPLES, 42);
  alice.wire.send(pcmFrame);
  await delay(60);
  assert.ok(
    bob.voiceFrames.length > 0,
    'expected busy peer without quietMode to still receive proximity voice frames',
  );

  // 5. Bob returns to active: DM, ring, and teleport resume immediately
  bob.send({ type: 'status', status: 'active' });
  const activeBroadcast = await alice.take('status');
  assert.equal(activeBroadcast.id, bob.id);
  assert.equal(activeBroadcast.status, 'active');

  alice.send({ type: 'ring', targetId: bob.id });
  const ringSent = await alice.take('ring_sent');
  assert.equal(ringSent.targetId, bob.id);
  const ringReceived = await bob.take('ring');
  assert.equal(ringReceived.fromId, alice.id);

  alice.send({ type: 'chat', to: bob.id, text: 'Welcome back!' });
  const dmReceived = await bob.take('chat');
  assert.equal(dmReceived.dm, true);
  assert.equal(dmReceived.text, 'Welcome back!');
});

test('background alerts suppress desktop notifications and missed-ring replays while status is busy', () => {
  setLocale('en');
  const notifications = [];
  const replayedRings = [];
  const doc = { hidden: true, title: 'Coco · Land of the Dead' };
  const win = {
    Notification: class MockNotification {
      static permission = 'granted';
      constructor(title, options = {}) {
        this.title = title;
        this.options = options;
        this.closed = false;
        notifications.push(this);
      }
      close() {
        this.closed = true;
      }
    },
    focus() {},
  };

  const alerts = createBackgroundAlertController({
    doc,
    win,
    readStorage: () => 'on',
    getBaseTitle: () => 'Coco · Land of the Dead',
    t,
    onReplayRing: (ring) => replayedRings.push(ring),
  });

  // Busy status with quietMode: false suppresses DM, mention, and ring desktop notifications
  alerts.recordBackgroundChat({
    id: 'peer-1',
    name: 'Marisol',
    text: 'Are you free?',
    dm: true,
    quietMode: false,
    status: 'busy',
    chatAlertsEnabled: true,
  });
  alerts.recordBackgroundChat({
    id: 'peer-2',
    name: 'Mateo',
    text: '@you check this',
    dm: false,
    hasSelfMention: true,
    quietMode: false,
    status: 'busy',
    chatAlertsEnabled: true,
  });
  const ringRecorded = alerts.recordBackgroundRing({
    fromId: 'peer-3',
    fromName: 'Elena',
    rawArea: 'Plaza of Memories',
    area: 'Plaza of Memories',
    quietMode: false,
    status: 'busy',
  });
  assert.equal(ringRecorded, false);
  assert.equal(notifications.length, 0);

  // Even if a ring arrived while active, returning to tab while busy suppresses replay
  const activeRingRecorded = alerts.recordBackgroundRing({
    fromId: 'peer-4',
    fromName: 'Diego',
    rawArea: 'Marigold Bridge',
    area: 'Marigold Bridge',
    quietMode: false,
    status: 'active',
  });
  assert.equal(activeRingRecorded, true);
  assert.equal(notifications.length, 1);

  doc.hidden = false;
  const visBusy = alerts.handleVisibilityChange({
    hidden: false,
    chatOpen: false,
    quietMode: false,
    status: 'busy',
  });
  assert.equal(visBusy.replayedRing, false);
  assert.equal(replayedRings.length, 0);

  // Returning to active resumes desktop notifications and missed-ring replay
  doc.hidden = true;
  alerts.recordBackgroundRing({
    fromId: 'peer-5',
    fromName: 'Hector',
    rawArea: 'Plaza of Memories',
    area: 'Plaza of Memories',
    quietMode: false,
    status: 'active',
  });
  assert.equal(notifications.length, 2);

  doc.hidden = false;
  const visActive = alerts.handleVisibilityChange({
    hidden: false,
    chatOpen: false,
    quietMode: false,
    status: 'active',
  });
  assert.equal(visActive.replayedRing, true);
  assert.equal(replayedRings.length, 1);
  assert.equal(replayedRings[0].fromId, 'peer-5');
});

test('client handleIncomingRing, handleIncomingGatherInvite, applyHandRaisedState, and updatePresenceDndNotice honor busy status without toggling quietMode', () => {
  setLocale('en');
  const alertFnMatch = hudSessionSrc.match(
    /function handleIncomingAlert\([^)]*\)\s*\{[\s\S]*?\n {2}\}/,
  );
  const ringFnMatch = hudSessionSrc.match(
    /function handleIncomingRing\(packet\)\s*\{[\s\S]*?\n {2}\}/,
  );
  const gatherFnMatch = hudSessionSrc.match(
    /function handleIncomingGatherInvite\(packet\)\s*\{[\s\S]*?\n {2}\}/,
  );
  const handFnMatch = hudSessionSrc.match(
    /function applyHandRaisedState\(id, raised, handRaisedAt = null\)\s*\{[\s\S]*?\n {2}\}/,
  );
  const noticeFnMatch = hudSessionSrc.match(
    /function updatePresenceDndNotice\(\)\s*\{[\s\S]*?\n {2}\}/,
  );
  assert.ok(alertFnMatch, 'Expected handleIncomingAlert in src/hud-session.js');
  assert.ok(ringFnMatch, 'Expected handleIncomingRing in src/hud-session.js');
  assert.ok(gatherFnMatch, 'Expected handleIncomingGatherInvite in src/hud-session.js');
  assert.ok(handFnMatch, 'Expected applyHandRaisedState in src/hud-session.js');
  assert.ok(noticeFnMatch, 'Expected updatePresenceDndNotice in src/hud-session.js');

  let ringSounds = 0;
  let ringToasts = 0;
  let gatherToasts = 0;
  let handSounds = 0;
  let handToasts = 0;
  const quietRosterHint = { hidden: true, dataset: {}, textContent: '' };
  const self = { id: 'self-1', name: 'Host', status: 'busy' };
  const peer = {
    id: 'peer-1',
    name: 'Elena',
    x: 0,
    north: 0,
    floor: 0,
    handRaised: false,
    handRaisedAt: null,
  };

  const sandbox = {
    self,
    others: new Map([['peer-1', peer]]),
    blockedPeers: new Set(),
    quietMode: false,
    photoMode: false,
    chatAlertsEnabled: true,
    rosterRows: new Map(),
    presenceCard: { open: false },
    rosterAreasDirty: false,
    document: { hidden: false },
    quietRosterHint,
    normalizePresenceStatus,
    normalizeHandRaisedAt: (raised, raisedAt) => (raised ? (raisedAt ?? 1000) : null),
    world: { setLocalHandRaised() {}, setHandRaised() {} },
    updateRaiseHandUI() {},
    updatePresenceHandBadge() {},
    updateRosterRowVoice() {},
    syncRosterGroups() {},
    syncOpenVisitorCard() {},
    districtOf: () => 'Lantern Street',
    localizeRegion: (raw) => ({ location: raw }),
    resolveGatherAreaLabel: ({ rawArea }) => rawArea,
    locateVisitor() {},
    t,
    announcer: { announcePolite() {} },
    cocoAudio: {
      playRingAlert() {
        ringSounds += 1;
      },
      playHandRaiseAlert() {
        handSounds += 1;
      },
    },
    showToast: () => {
      handToasts += 1;
      return true;
    },
    showRingToast: () => {
      ringToasts += 1;
    },
    showGatherInviteToast: () => {
      gatherToasts += 1;
    },
    dismissToastByKey: () => true,
  };

  const { handleIncomingRing, handleIncomingGatherInvite } = vm.runInNewContext(
    `${alertFnMatch[0]}\n${ringFnMatch[0]}\n${gatherFnMatch[0]}\n({ handleIncomingRing, handleIncomingGatherInvite })`,
    sandbox,
  );
  const applyHandRaisedState = vm.runInNewContext(`(${handFnMatch[0]})`, sandbox);
  const updatePresenceDndNotice = vm.runInNewContext(`(${noticeFnMatch[0]})`, sandbox);

  // While busy (quietMode: false): ring, gather invite, and hand-raise chimes/toasts are suppressed
  handleIncomingRing({ fromId: 'peer-1', fromName: 'Elena' });
  handleIncomingGatherInvite({ hostId: 'peer-1', hostName: 'Elena' });
  applyHandRaisedState('peer-1', true, 1000);
  assert.equal(ringSounds, 0);
  assert.equal(ringToasts, 0);
  assert.equal(gatherToasts, 0);
  assert.equal(handSounds, 0);
  assert.equal(handToasts, 0);

  // Presence menu notice is visible with busy copy
  updatePresenceDndNotice();
  assert.equal(quietRosterHint.hidden, false);
  assert.equal(quietRosterHint.dataset.mode, 'busy');
  assert.equal(quietRosterHint.textContent, t('presence.busyNotice'));

  // Switching to away hides the busy notice
  self.status = 'away';
  updatePresenceDndNotice();
  assert.equal(quietRosterHint.hidden, true);

  // Switching to active hides the notice and restores ring, gather invite, and hand-raise alerts
  self.status = 'active';
  peer.handRaised = false;
  updatePresenceDndNotice();
  assert.equal(quietRosterHint.hidden, true);

  handleIncomingRing({ fromId: 'peer-1', fromName: 'Elena' });
  assert.equal(ringSounds, 1);
  assert.equal(ringToasts, 1);
  handleIncomingGatherInvite({ hostId: 'peer-1', hostName: 'Elena' });
  assert.equal(ringSounds, 2);
  assert.equal(gatherToasts, 1);
  applyHandRaisedState('peer-1', true, 2000);
  assert.equal(handSounds, 1);
  assert.equal(handToasts, 1);

  // Quiet mode takes precedence over busy notice copy when both are on
  self.status = 'busy';
  sandbox.quietMode = true;
  updatePresenceDndNotice();
  assert.equal(quietRosterHint.hidden, false);
  assert.equal(quietRosterHint.dataset.mode, 'quiet');
  assert.equal(quietRosterHint.textContent, t('hud.quietRosterHint'));
});

test('EN and KO localization keys exist for presence.busyNotice', () => {
  assert.ok(MESSAGES.en['presence.busyNotice'], 'Missing EN presence.busyNotice');
  assert.ok(MESSAGES.ko['presence.busyNotice'], 'Missing KO presence.busyNotice');
  assert.match(
    MESSAGES.ko['presence.busyNotice'],
    /[가-힣]/,
    'KO presence.busyNotice must contain Hangul',
  );
});
