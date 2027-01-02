import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import {
  isWebcamSignalType,
  validateCameraStateMessage,
  validateWebcamRtcSignal,
  WEBCAM_DEFAULT_FPS,
  WEBCAM_DEFAULT_HEIGHT,
  WEBCAM_DEFAULT_MAX_BITRATE_BPS,
  WEBCAM_DEFAULT_WIDTH,
  WEBCAM_ICE_CANDIDATE_MAX_LENGTH,
  WEBCAM_LOW_BW_FPS,
  WEBCAM_LOW_BW_HEIGHT,
  WEBCAM_LOW_BW_MAX_BITRATE_BPS,
  WEBCAM_LOW_BW_WIDTH,
  WEBCAM_MAX_REMOTE_DESKTOP,
  WEBCAM_MAX_REMOTE_EXPANDED_DESKTOP,
  WEBCAM_MAX_REMOTE_EXPANDED_NARROW,
  WEBCAM_MAX_REMOTE_NARROW,
  WEBCAM_SDP_MAX_LENGTH,
} from '../shared/webcam.js';
import { createArrivalCameraPreviewController } from '../src/arrival-camera-preview.js';
import { syncToggleButton } from '../src/audio-check-ui.js';
import { createHudSettingsPopoverController } from '../src/hud-settings-popover.js';
import { MESSAGES_EN_WEBCAM } from '../src/i18n-en-webcam.js';
import { MESSAGES_KO_WEBCAM } from '../src/i18n-ko-webcam.js';
import { computePeerVoiceRange } from '../src/voice-range.js';
import {
  buildWebcamConstraints,
  classifyWebcamError,
  getWebcamVideoProfile,
  openWebcamStream,
  stopWebcamStream,
} from '../src/webcam.js';
import { createWebcamBubblesHudController } from '../src/webcam-bubbles-hud.js';
import { createProximityWebcamController } from '../src/webcam-rtc.js';
import { createWebcamRuntime } from '../src/webcam-runtime.js';
import { joinRoomClient, startRoomServer } from './helpers/room-ws-harness.js';

function createFakeTrack(kind = 'video') {
  return {
    kind,
    readyState: 'live',
    stopped: false,
    onended: null,
    stop() {
      this.stopped = true;
      this.readyState = 'ended';
    },
  };
}

function createFakeStream(tracks = [createFakeTrack('video')]) {
  return {
    _tracks: tracks,
    getTracks() {
      return [...this._tracks];
    },
    getVideoTracks() {
      return this._tracks.filter((t) => t.kind === 'video');
    },
  };
}

function createMockElement(tagName = 'div') {
  const attrs = new Map();
  const classes = new Set();
  const listeners = new Map();
  const styleProps = new Map();
  const el = {
    tagName: tagName.toUpperCase(),
    className: '',
    textContent: '',
    hidden: false,
    disabled: false,
    srcObject: null,
    autoplay: false,
    muted: false,
    playsInline: false,
    dataset: {},
    style: {
      setProperty(k, v) {
        styleProps.set(k, v);
      },
      getPropertyValue(k) {
        return styleProps.get(k) ?? '';
      },
    },
    children: [],
    parentElement: null,
    classList: {
      add(...names) {
        for (const n of names) classes.add(n);
      },
      remove(...names) {
        for (const n of names) classes.delete(n);
      },
      toggle(name, force) {
        if (force === undefined) {
          if (classes.has(name)) {
            classes.delete(name);
            return false;
          }
          classes.add(name);
          return true;
        }
        if (force) classes.add(name);
        else classes.delete(name);
        return Boolean(force);
      },
      contains(name) {
        return classes.has(name) || el.className.split(/\s+/).includes(name);
      },
    },
    setAttribute(name, value) {
      attrs.set(name, String(value));
    },
    getAttribute(name) {
      return attrs.get(name) ?? null;
    },
    removeAttribute(name) {
      attrs.delete(name);
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      listeners.get(type)?.delete(fn);
    },
    dispatch(type, event = {}) {
      const ev = {
        stopPropagation() {},
        preventDefault() {},
        ...event,
      };
      for (const fn of listeners.get(type) ?? []) {
        fn(ev);
      }
    },
    append(...nodes) {
      for (const n of nodes) {
        if (n && typeof n === 'object') {
          n.parentElement = el;
          el.children.push(n);
        }
      }
    },
    appendChild(child) {
      child.parentElement = el;
      el.children.push(child);
      return child;
    },
    remove() {
      if (el.parentElement) {
        el.parentElement.children = el.parentElement.children.filter((c) => c !== el);
        el.parentElement = null;
      }
    },
    replaceChildren(...nodes) {
      for (const c of el.children) c.parentElement = null;
      el.children = [];
      for (const n of nodes) el.appendChild(n);
    },
    play() {
      return Promise.resolve();
    },
  };
  return el;
}

class FakeRTCPeerConnection {
  constructor(config) {
    this.config = config;
    this.signalingState = 'stable';
    this.connectionState = 'new';
    this.localDescription = null;
    this.remoteDescription = null;
    this.senders = [];
    this.closed = false;
    this.iceCandidatesAdded = [];
    this.onicecandidate = null;
    this.ontrack = null;
    this.onnegotiationneeded = null;
    this.onconnectionstatechange = null;
  }

  addTrack(track, stream) {
    let params = { encodings: [{}] };
    const sender = {
      track,
      stream,
      getParameters: () => params,
      setParameters: async (next) => {
        params = next;
      },
      replaceTrack: async (nextTrack) => {
        sender.track = nextTrack;
      },
    };
    this.senders.push(sender);
    return sender;
  }

  getSenders() {
    return [...this.senders];
  }

  async createOffer() {
    return { type: 'offer', sdp: 'v=0\r\no=- 1 1 IN IP4 127.0.0.1\r\ns=offer\r\n' };
  }

  async createAnswer() {
    return { type: 'answer', sdp: 'v=0\r\no=- 2 1 IN IP4 127.0.0.1\r\ns=answer\r\n' };
  }

  async setLocalDescription(desc) {
    this.localDescription = desc ?? (await this.createOffer());
    this.signalingState = this.localDescription.type === 'offer' ? 'have-local-offer' : 'stable';
  }

  async setRemoteDescription(desc) {
    this.remoteDescription = desc;
    this.signalingState = desc.type === 'offer' ? 'have-remote-offer' : 'stable';
  }

  async addIceCandidate(candidate) {
    this.iceCandidatesAdded.push(candidate);
  }

  close() {
    this.closed = true;
    this.connectionState = 'closed';
  }
}

test('shared/webcam validates camera_state and WebRTC signaling payloads', () => {
  assert.equal(isWebcamSignalType('rtc_offer'), true);
  assert.equal(isWebcamSignalType('rtc_answer'), true);
  assert.equal(isWebcamSignalType('rtc_ice'), true);
  assert.equal(isWebcamSignalType('camera_state'), false);

  assert.deepEqual(validateCameraStateMessage({ type: 'camera_state', enabled: true }), {
    ok: true,
    enabled: true,
  });
  assert.deepEqual(validateCameraStateMessage({ type: 'camera_state', enabled: 'yes' }), {
    ok: false,
    error: 'camera_state_enabled_invalid',
  });

  const peerId = randomUUID();
  const validOffer = validateWebcamRtcSignal({
    type: 'rtc_offer',
    targetId: peerId,
    sdp: { type: 'offer', sdp: 'v=0\r\ns=test\r\n' },
  });
  assert.equal(validOffer.ok, true);
  assert.equal(validOffer.targetId, peerId);
  assert.equal(validOffer.type, 'rtc_offer');

  assert.deepEqual(
    validateWebcamRtcSignal({
      type: 'rtc_offer',
      targetId: peerId,
      sdp: { type: 'offer', sdp: '' },
    }),
    { ok: false, error: 'signal_sdp_size_invalid' },
  );
  assert.deepEqual(
    validateWebcamRtcSignal({
      type: 'rtc_offer',
      targetId: peerId,
      sdp: null,
    }),
    { ok: false, error: 'signal_sdp_invalid' },
  );
  assert.deepEqual(
    validateWebcamRtcSignal({
      type: 'rtc_offer',
      targetId: peerId,
      sdp: { type: 'answer', sdp: 'v=0' },
    }),
    { ok: false, error: 'signal_sdp_invalid' },
  );
  assert.deepEqual(
    validateWebcamRtcSignal({
      type: 'rtc_answer',
      targetId: peerId,
      sdp: { type: 'answer', sdp: 42 },
    }),
    { ok: false, error: 'signal_sdp_invalid' },
  );
  assert.deepEqual(
    validateWebcamRtcSignal({
      type: 'rtc_answer',
      targetId: peerId,
      sdp: { type: 'answer', sdp: 'a'.repeat(WEBCAM_SDP_MAX_LENGTH + 1) },
    }),
    { ok: false, error: 'signal_sdp_size_invalid' },
  );
  assert.deepEqual(
    validateWebcamRtcSignal({
      type: 'rtc_ice',
      targetId: peerId,
      candidate: {
        candidate: 'candidate:1 1 UDP 1 127.0.0.1 9999 typ host',
        sdpMid: '0',
        sdpMLineIndex: 0,
      },
    }),
    {
      ok: true,
      type: 'rtc_ice',
      targetId: peerId,
      candidate: {
        candidate: 'candidate:1 1 UDP 1 127.0.0.1 9999 typ host',
        sdpMid: '0',
        sdpMLineIndex: 0,
      },
    },
  );
  assert.deepEqual(
    validateWebcamRtcSignal({
      type: 'rtc_ice',
      targetId: peerId,
      candidate: null,
    }),
    {
      ok: true,
      type: 'rtc_ice',
      targetId: peerId,
      candidate: null,
    },
  );
  assert.deepEqual(validateWebcamRtcSignal({ type: 'rtc_ice', targetId: peerId, candidate: {} }), {
    ok: false,
    error: 'signal_ice_size_invalid',
  });
  assert.deepEqual(
    validateWebcamRtcSignal({
      type: 'rtc_ice',
      targetId: peerId,
      candidate: { candidate: 'c'.repeat(WEBCAM_ICE_CANDIDATE_MAX_LENGTH + 1) },
    }),
    { ok: false, error: 'signal_ice_size_invalid' },
  );
  assert.deepEqual(
    validateWebcamRtcSignal({
      type: 'rtc_ice',
      targetId: peerId,
      candidate: 'not-an-object',
    }),
    { ok: false, error: 'signal_ice_invalid' },
  );
  assert.deepEqual(
    validateWebcamRtcSignal({
      type: 'rtc_ice',
      targetId: peerId,
      candidate: { candidate: 'candidate:1', sdpMid: 'm'.repeat(65) },
    }),
    { ok: false, error: 'signal_ice_invalid' },
  );
  assert.deepEqual(
    validateWebcamRtcSignal({
      type: 'rtc_ice',
      targetId: peerId,
      candidate: { candidate: 'candidate:1', sdpMLineIndex: 33 },
    }),
    { ok: false, error: 'signal_ice_invalid' },
  );
});

test('src/webcam profiles, constraints, error classification, and stream stop cleanup', async () => {
  const std = getWebcamVideoProfile({ lowBandwidth: false });
  assert.equal(std.width, WEBCAM_DEFAULT_WIDTH);
  assert.equal(std.height, WEBCAM_DEFAULT_HEIGHT);
  assert.equal(std.frameRate, WEBCAM_DEFAULT_FPS);
  assert.equal(std.maxBitrateBps, WEBCAM_DEFAULT_MAX_BITRATE_BPS);

  const low = getWebcamVideoProfile({ lowBandwidth: true });
  assert.equal(low.width, WEBCAM_LOW_BW_WIDTH);
  assert.equal(low.height, WEBCAM_LOW_BW_HEIGHT);
  assert.equal(low.frameRate, WEBCAM_LOW_BW_FPS);
  assert.equal(low.maxBitrateBps, WEBCAM_LOW_BW_MAX_BITRATE_BPS);

  const constraints = buildWebcamConstraints({ deviceId: 'cam-1', lowBandwidth: true });
  assert.equal(constraints.audio, false);
  assert.deepEqual(constraints.video.deviceId, { exact: 'cam-1' });
  assert.equal(constraints.video.height.ideal, WEBCAM_LOW_BW_HEIGHT);

  assert.equal(classifyWebcamError({ name: 'NotAllowedError' }), 'denied');
  assert.equal(classifyWebcamError({ name: 'NotFoundError' }), 'not_found');
  assert.equal(classifyWebcamError({ name: 'NotReadableError' }), 'busy');

  const track = createFakeTrack('video');
  const fakeStream = createFakeStream([track]);
  const res = await openWebcamStream({
    mediaDevices: {
      async getUserMedia(c) {
        assert.equal(c.audio, false);
        return fakeStream;
      },
    },
    win: { isSecureContext: true },
  });
  assert.equal(res.ok, true);
  assert.equal(res.stream, fakeStream);
  stopWebcamStream(res.stream);
  assert.equal(track.stopped, true);
  assert.equal(track.readyState, 'ended');
});

test('createProximityWebcamController opens, negotiates, switches tracks, and tears down peers on range/block/disable', async () => {
  const sentSignals = [];
  const cameraStates = [];
  const createdPcs = [];
  const selfId = '00000000-0000-4000-8000-000000000002';
  const peerId = '00000000-0000-4000-8000-000000000001';
  const localPeer = { id: selfId, x: 0, north: 0, floor: 0, camera: false };
  const others = new Map([[peerId, { id: peerId, x: 2, north: 0, floor: 0, camera: true }]]);
  const blockedPeers = new Set();
  const track1 = createFakeTrack('video');
  const track2 = createFakeTrack('video');
  let openCount = 0;

  const controller = createProximityWebcamController({
    getSelf: () => localPeer,
    others,
    blockedPeers,
    getIceServers: () => [],
    sendCameraState: (enabled) => {
      cameraStates.push(enabled);
      localPeer.camera = enabled;
      return true;
    },
    sendRtcSignal: (payload) => {
      sentSignals.push(payload);
      return true;
    },
    mediaDevices: {
      async getUserMedia() {
        openCount += 1;
        return createFakeStream([openCount === 1 ? track1 : track2]);
      },
    },
    win: { isSecureContext: true },
    PeerConnection: class extends FakeRTCPeerConnection {
      constructor(cfg) {
        super(cfg);
        createdPcs.push(this);
      }
    },
  });

  const enabled = await controller.enable();
  assert.equal(enabled.ok, true);
  assert.deepEqual(cameraStates, [true]);
  assert.equal(createdPcs.length, 1, 'should open RTCPeerConnection for in-range peer with camera');
  assert.equal(createdPcs[0].getSenders().length, 1);

  // Incoming rtc_offer receives an rtc_answer
  await controller.handleSignal({
    type: 'rtc_offer',
    fromId: peerId,
    sdp: { type: 'offer', sdp: 'v=0\r\ns=remote-offer\r\n' },
  });
  const answer = sentSignals.find((s) => s.type === 'rtc_answer' && s.targetId === peerId);
  assert.ok(answer, 'should reply with rtc_answer to incoming rtc_offer');

  // Switching camera device replaces track in-place and stops the old track
  const switched = await controller.setDeviceId('cam-2');
  assert.equal(switched.ok, true);
  assert.equal(createdPcs.length, 1, 'camera switch should reuse existing RTCPeerConnection');
  assert.equal(createdPcs[0].getSenders()[0].track, track2);
  assert.equal(track1.stopped, true);

  // Moving beyond 12m tears down the peer connection immediately
  others.get(peerId).x = 20;
  controller.reconcilePeers();
  assert.equal(
    createdPcs[0].closed,
    true,
    'moving out of 12m proximity must close RTCPeerConnection',
  );

  // Moving back in range opens a new connection, and blocking tears it down
  others.get(peerId).x = 2;
  controller.reconcilePeers();
  assert.equal(createdPcs.length, 2);
  blockedPeers.add(peerId);
  controller.reconcilePeers();
  assert.equal(createdPcs[1].closed, true, 'blocking a peer must close RTCPeerConnection');

  // Resetting stops the active local video track immediately
  controller.reset();
  assert.equal(track2.stopped, true);
});

test('createWebcamBubblesHudController enforces desktop/narrow caps, ordering, pin, overflow, and locate', () => {
  const mockDoc = {
    createElement: (tag) => createMockElement(tag),
    createElementNS: (_ns, tag) => createMockElement(tag),
  };
  let narrow = false;
  const strip = createMockElement('div');
  const localStream = createFakeStream();
  const remoteStreams = new Map();
  const peers = new Map();
  for (let i = 1; i <= 6; i += 1) {
    const id = `peer-${i}`;
    peers.set(id, {
      id,
      name: `Visitor ${i}`,
      x: i * 1.5,
      north: 0,
      floor: 0,
      camera: true,
      mic: true,
      speaking: i === 5,
    });
    remoteStreams.set(id, createFakeStream());
  }
  const located = [];

  const hud = createWebcamBubblesHudController({
    strip,
    doc: mockDoc,
    getSelf: () => ({ id: 'self', name: 'Alma', x: 0, north: 0, floor: 0, camera: true }),
    others: peers,
    getWebcam: () => ({
      enabled: true,
      localStream,
      mirrored: true,
      getRemoteStreams: () => remoteStreams,
    }),
    isNarrowViewport: () => narrow,
    onLocateVisitor: (id) => located.push(id),
  });

  const desktopState = hud.sync();
  assert.equal(strip.hidden, false);
  assert.equal(desktopState.hasSelf, true);
  assert.equal(desktopState.visibleRemote.length, WEBCAM_MAX_REMOTE_DESKTOP);
  assert.equal(desktopState.visibleRemote[0].id, 'peer-5', 'active speaker must be ordered first');
  assert.equal(desktopState.overflowCount, 2);
  const overflowBtn = strip.children.find((c) => c.classList.contains('webcam-bubble-overflow'));
  assert.ok(overflowBtn, 'expected +N overflow button when >4 remote feeds');
  assert.equal(overflowBtn.textContent, '+2');

  // Clicking remote bubble locate button triggers onLocateVisitor
  const firstRemoteTile = strip.children.find((c) => c.dataset.peerId === 'peer-5');
  const locateBtn = firstRemoteTile.children.find((c) => c.classList.contains('webcam-bubble-hit'));
  locateBtn.dispatch('click');
  assert.deepEqual(located, ['peer-5']);

  // Pinning peer-6 puts it first ahead of active speaker
  const pinnedState = hud.setPinnedPeer('peer-6');
  assert.equal(pinnedState.visibleRemote[0].id, 'peer-6');
  assert.equal(pinnedState.visibleRemote[1].id, 'peer-5');

  // Narrow viewport caps remote bubbles at 2
  narrow = true;
  const narrowState = hud.sync();
  assert.equal(narrowState.visibleRemote.length, WEBCAM_MAX_REMOTE_NARROW);
  assert.equal(narrowState.overflowCount, 4);

  // Clicking +N toggles compact expanded gallery state while keeping hard feed cap
  const narrowOverflow = strip.children.find((c) => c.classList.contains('webcam-bubble-overflow'));
  assert.equal(narrowOverflow.textContent, '+4');
  narrowOverflow.dispatch('click');
  assert.equal(hud.galleryExpanded, true);
  assert.equal(strip.dataset.expanded, 'true');
});

test('room server forwards camera_state & WebRTC signaling within 12m, isolates private zones, respects blocks, and enforces camerasLocked', async (t) => {
  const { origin } = await startRoomServer(t, {
    maxPlayersPerIp: 6,
    maxConnectionsPerIp: 8,
    resolvePrivateVoiceZone: (player) => (player.north >= 3.3 ? { id: 'booth-1' } : null),
  });

  const a = await joinRoomClient(t, origin, 'Alma', { roomId: 'webcam-room' });
  const b = await joinRoomClient(t, origin, 'Beto', { roomId: 'webcam-room' });
  await a.nextPacket('join');

  // Camera defaults to off in welcome payload
  assert.equal(a.welcome.self.camera, false);
  assert.equal(b.welcome.players[0].camera, false);

  // Alma enables camera -> both Alma and Beto receive camera_state
  a.send({ type: 'camera_state', enabled: true });
  assert.deepEqual(await a.nextPacket('camera_state'), {
    type: 'camera_state',
    id: a.welcome.self.id,
    enabled: true,
  });
  const camOn = await b.nextPacket('camera_state');
  assert.deepEqual(camOn, { type: 'camera_state', id: a.welcome.self.id, enabled: true });

  // Alma sends rtc_offer to Beto -> Beto receives it with `fromId`
  a.send({
    type: 'rtc_offer',
    targetId: b.welcome.self.id,
    sdp: { type: 'offer', sdp: 'v=0\r\ns=offer\r\n' },
  });
  const offer = await b.nextPacket('rtc_offer');
  assert.equal(offer.fromId, a.welcome.self.id);
  assert.deepEqual(offer.sdp, { type: 'offer', sdp: 'v=0\r\ns=offer\r\n' });

  // Beto replies with rtc_answer
  b.send({
    type: 'rtc_answer',
    targetId: a.welcome.self.id,
    sdp: { type: 'answer', sdp: 'v=0\r\ns=answer\r\n' },
  });
  const answer = await a.nextPacket('rtc_answer');
  assert.equal(answer.fromId, b.welcome.self.id);

  // Private zone isolation: Alma steps north into booth-1 (north >= 3.3)
  a.send({ type: 'move', x: a.welcome.self.x, north: 3.4, angle: 0 });
  // Beto (outside booth-1) should see Alma's camera turn off
  const hiddenCam = await b.nextPacket('camera_state');
  assert.deepEqual(hiddenCam, { type: 'camera_state', id: a.welcome.self.id, enabled: false });

  // Signaling across private zone boundary must be dropped
  a.send({
    type: 'rtc_offer',
    targetId: b.welcome.self.id,
    sdp: { type: 'offer', sdp: 'v=0\r\ns=blocked-cross-zone\r\n' },
  });
  await assert.rejects(() => b.nextPacket('rtc_offer', 180));

  // Beto steps north into booth-1 -> Beto receives Alma's active camera_state and can exchange signaling
  b.send({ type: 'move', x: b.welcome.self.x, north: 3.4, angle: 0 });
  const syncedCam = await b.nextPacket('camera_state');
  assert.deepEqual(syncedCam, { type: 'camera_state', id: a.welcome.self.id, enabled: true });

  a.send({
    type: 'rtc_offer',
    targetId: b.welcome.self.id,
    sdp: { type: 'offer', sdp: 'v=0\r\ns=in-zone\r\n' },
  });
  const inZoneOffer = await b.nextPacket('rtc_offer');
  assert.equal(inZoneOffer.sdp.sdp, 'v=0\r\ns=in-zone\r\n');

  // Host moderation: Alma (host) locks cameras -> Beto's camera is forced off and cannot re-enable
  b.send({ type: 'camera_state', enabled: true });
  assert.equal((await a.nextPacket('camera_state')).enabled, true);

  a.send({ type: 'room_settings', camerasLocked: true });
  const settingsUpdate = await b.nextPacket('room_settings');
  assert.equal(settingsUpdate.roomSettings.camerasLocked, true);
  const forcedModeration = await b.nextPacket('host_moderation');
  assert.equal(forcedModeration.action, 'camera_locked');
  const forcedOffForHost = await a.nextPacket('camera_state');
  assert.deepEqual(forcedOffForHost, {
    type: 'camera_state',
    id: b.welcome.self.id,
    enabled: false,
  });

  // Non-host Beto trying to enable camera while locked gets host_moderation camera_locked
  b.send({ type: 'camera_state', enabled: true });
  const rejected = await b.nextPacket('host_moderation');
  assert.equal(rejected.action, 'camera_locked');

  // Unlock cameras & test block list enforcement
  a.send({ type: 'room_settings', camerasLocked: false });
  await b.nextPacket('room_settings');
  b.send({ type: 'block_peer', targetId: a.welcome.self.id, blocked: true });
  await delay(40);
  a.send({
    type: 'rtc_offer',
    targetId: b.welcome.self.id,
    sdp: { type: 'offer', sdp: 'v=0\r\ns=blocked-user\r\n' },
  });
  await assert.rejects(() => b.nextPacket('rtc_offer', 180));
});

test('room server enforces camerasLocked on co-host revocation and host transfer and gates webcam RTC signaling', async (t) => {
  const { origin } = await startRoomServer(t, {
    maxPlayersPerIp: 8,
    maxConnectionsPerIp: 10,
  });

  // Scenario 1: set_cohost revocation while camerasLocked is true
  const host = await joinRoomClient(t, origin, 'Host', { roomId: 'cam-lock-cohost' });
  const cohost = await joinRoomClient(t, origin, 'CoHost', { roomId: 'cam-lock-cohost' });
  const viewer = await joinRoomClient(t, origin, 'Viewer', { roomId: 'cam-lock-cohost' });
  await host.nextPacket('join');
  await host.nextPacket('join');
  await cohost.nextPacket('join');

  host.send({ type: 'set_cohost', targetId: cohost.welcome.self.id, enabled: true });
  await cohost.nextPacket('room_settings');
  const grantedMod = await cohost.nextPacket('host_moderation');
  assert.equal(grantedMod.action, 'cohost_granted');
  await viewer.nextPacket('room_settings');

  host.send({ type: 'room_settings', camerasLocked: true });
  await cohost.nextPacket('room_settings');
  await viewer.nextPacket('room_settings');

  // Co-host enables camera while camerasLocked is true -> allowed for moderators
  cohost.send({ type: 'camera_state', enabled: true });
  assert.deepEqual(await viewer.nextPacket('camera_state'), {
    type: 'camera_state',
    id: cohost.welcome.self.id,
    enabled: true,
  });
  await cohost.nextPacket('camera_state');

  // Non-moderator viewer can still answer/exchange ICE with an active moderator while camerasLocked is true
  cohost.send({
    type: 'rtc_offer',
    targetId: viewer.welcome.self.id,
    sdp: { type: 'offer', sdp: 'v=0\r\ns=mod-offer\r\n' },
  });
  assert.equal((await viewer.nextPacket('rtc_offer')).fromId, cohost.welcome.self.id);

  viewer.send({
    type: 'rtc_answer',
    targetId: cohost.welcome.self.id,
    sdp: { type: 'answer', sdp: 'v=0\r\ns=viewer-answer\r\n' },
  });
  assert.equal((await cohost.nextPacket('rtc_answer')).fromId, viewer.welcome.self.id);

  viewer.send({
    type: 'rtc_ice',
    targetId: cohost.welcome.self.id,
    candidate: { candidate: 'candidate:1 1 udp 1 127.0.0.1 9999 typ host' },
  });
  assert.equal((await cohost.nextPacket('rtc_ice')).fromId, viewer.welcome.self.id);

  // Revoke co-host -> camera is forced off, camera_locked moderation emitted, and rtc_offer blocked
  host.send({ type: 'set_cohost', targetId: cohost.welcome.self.id, enabled: false });
  assert.deepEqual(await cohost.nextPacket('camera_state'), {
    type: 'camera_state',
    id: cohost.welcome.self.id,
    enabled: false,
  });
  assert.deepEqual(await viewer.nextPacket('camera_state'), {
    type: 'camera_state',
    id: cohost.welcome.self.id,
    enabled: false,
  });
  const cohostCamLocked = await cohost.nextPacket('host_moderation');
  assert.equal(cohostCamLocked.action, 'camera_locked');
  assert.equal(cohostCamLocked.byName, 'Host');
  const cohostRevoked = await cohost.nextPacket('host_moderation');
  assert.equal(cohostRevoked.action, 'cohost_revoked');

  cohost.send({
    type: 'rtc_offer',
    targetId: viewer.welcome.self.id,
    sdp: { type: 'offer', sdp: 'v=0\r\ns=proof-revoked-cohost-cam-bypass\r\n' },
  });
  await assert.rejects(() => viewer.nextPacket('rtc_offer', 180));

  // Scenario 2: transfer_host while camerasLocked is true
  const oldHost = await joinRoomClient(t, origin, 'OldHost', { roomId: 'cam-lock-transfer' });
  const newHost = await joinRoomClient(t, origin, 'NewHost', { roomId: 'cam-lock-transfer' });
  const viewer2 = await joinRoomClient(t, origin, 'Viewer2', { roomId: 'cam-lock-transfer' });
  await oldHost.nextPacket('join');
  await oldHost.nextPacket('join');
  await newHost.nextPacket('join');

  oldHost.send({ type: 'room_settings', camerasLocked: true });
  await oldHost.nextPacket('room_settings');
  await newHost.nextPacket('room_settings');
  await viewer2.nextPacket('room_settings');

  oldHost.send({ type: 'camera_state', enabled: true });
  assert.deepEqual(await viewer2.nextPacket('camera_state'), {
    type: 'camera_state',
    id: oldHost.welcome.self.id,
    enabled: true,
  });
  await oldHost.nextPacket('camera_state');

  oldHost.send({ type: 'transfer_host', targetId: newHost.welcome.self.id });
  assert.deepEqual(await oldHost.nextPacket('camera_state'), {
    type: 'camera_state',
    id: oldHost.welcome.self.id,
    enabled: false,
  });
  assert.deepEqual(await viewer2.nextPacket('camera_state'), {
    type: 'camera_state',
    id: oldHost.welcome.self.id,
    enabled: false,
  });
  const oldHostCamLocked = await oldHost.nextPacket('host_moderation');
  assert.equal(oldHostCamLocked.action, 'camera_locked');
  assert.equal(oldHostCamLocked.byName, 'NewHost');

  oldHost.send({
    type: 'rtc_offer',
    targetId: viewer2.welcome.self.id,
    sdp: { type: 'offer', sdp: 'v=0\r\ns=proof-demoted-host-cam-bypass\r\n' },
  });
  await assert.rejects(() => viewer2.nextPacket('rtc_offer', 180));

  // Scenario 3: role demotion when camerasLocked is false must NOT disable the demoted peer's camera
  newHost.send({ type: 'room_settings', camerasLocked: false });
  await oldHost.nextPacket('room_settings');
  await newHost.nextPacket('room_settings');
  await viewer2.nextPacket('room_settings');

  newHost.send({ type: 'set_cohost', targetId: oldHost.welcome.self.id, enabled: true });
  await oldHost.nextPacket('room_settings');
  await oldHost.nextPacket('host_moderation');

  oldHost.send({ type: 'camera_state', enabled: true });
  await oldHost.nextPacket('camera_state');
  await viewer2.nextPacket('camera_state');

  newHost.send({ type: 'set_cohost', targetId: oldHost.welcome.self.id, enabled: false });
  const unlockedRevokeMod = await oldHost.nextPacket('host_moderation');
  assert.equal(unlockedRevokeMod.action, 'cohost_revoked');
  await assert.rejects(() => viewer2.nextPacket('camera_state', 150));

  oldHost.send({
    type: 'rtc_offer',
    targetId: viewer2.welcome.self.id,
    sdp: { type: 'offer', sdp: 'v=0\r\ns=unlocked-demoted-still-active\r\n' },
  });
  const unlockedOffer = await viewer2.nextPacket('rtc_offer');
  assert.equal(unlockedOffer.fromId, oldHost.welcome.self.id);
});

function createInstrumentedElement(tagName = 'div', counters) {
  const base = createMockElement(tagName);
  let _hidden = base.hidden;
  let _textContent = base.textContent;
  let _title = '';
  let _srcObject = base.srcObject;
  const datasetTarget = {};
  const dataset = new Proxy(datasetTarget, {
    set(target, prop, value) {
      counters.domWrites += 1;
      target[prop] = String(value);
      return true;
    },
    deleteProperty(target, prop) {
      counters.domWrites += 1;
      delete target[prop];
      return true;
    },
  });

  const origSetProperty = base.style.setProperty;
  const origSetAttribute = base.setAttribute;
  const origRemoveAttribute = base.removeAttribute;
  const origAdd = base.classList.add;
  const origRemove = base.classList.remove;
  const origToggle = base.classList.toggle;
  const origReplaceChildren = base.replaceChildren;

  base.dataset = dataset;
  base.paused = false;
  Object.defineProperty(base, 'hidden', {
    get: () => _hidden,
    set: (v) => {
      counters.domWrites += 1;
      _hidden = Boolean(v);
    },
  });
  Object.defineProperty(base, 'textContent', {
    get: () => _textContent,
    set: (v) => {
      counters.domWrites += 1;
      _textContent = String(v);
    },
  });
  Object.defineProperty(base, 'title', {
    get: () => _title,
    set: (v) => {
      counters.domWrites += 1;
      _title = String(v);
    },
  });
  Object.defineProperty(base, 'srcObject', {
    get: () => _srcObject,
    set: (v) => {
      counters.domWrites += 1;
      _srcObject = v;
    },
  });
  base.style.setProperty = (k, v) => {
    counters.domWrites += 1;
    return origSetProperty.call(base.style, k, v);
  };
  base.setAttribute = (name, value) => {
    counters.domWrites += 1;
    return origSetAttribute.call(base, name, value);
  };
  base.removeAttribute = (name) => {
    counters.domWrites += 1;
    return origRemoveAttribute.call(base, name);
  };
  base.classList.add = (...names) => {
    counters.domWrites += 1;
    return origAdd.call(base.classList, ...names);
  };
  base.classList.remove = (...names) => {
    counters.domWrites += 1;
    return origRemove.call(base.classList, ...names);
  };
  base.classList.toggle = (name, force) => {
    counters.domWrites += 1;
    return origToggle.call(base.classList, name, force);
  };
  base.replaceChildren = (...nodes) => {
    counters.domWrites += 1;
    return origReplaceChildren.call(base, ...nodes);
  };
  base.play = () => {
    counters.playCalls += 1;
    return Promise.resolve();
  };
  Object.defineProperty(base, 'firstChild', {
    get: () => base.children[0] ?? null,
  });
  return base;
}

test('webcamRuntime.syncProximity and rtc.reconcilePeers compute peer voice range at most once per eligible peer', () => {
  const peerCount = 12;
  const self = { id: 'self', name: 'Alma', x: 0, north: 0, floor: 0, camera: false, mic: true };
  const others = new Map();
  for (let i = 1; i <= peerCount; i += 1) {
    const id = `peer-${String(i).padStart(2, '0')}`;
    others.set(id, {
      id,
      name: `Visitor ${i}`,
      x: (i % 4) * 1.5,
      north: Math.floor(i / 4) * 1.2,
      floor: 0,
      camera: true,
      mic: true,
      speaking: i === 2,
      color: '#ffaa00',
    });
  }

  let rangeCalls = 0;
  let precomputedOptsCount = 0;
  const trackedComputeRange = (s, p, opts) => {
    rangeCalls += 1;
    if (opts && 'selfZone' in opts && 'selfSpotlight' in opts) {
      precomputedOptsCount += 1;
    }
    return computePeerVoiceRange(s, p, opts);
  };

  let narrowListener = null;
  const narrowWebcamQuery = {
    matches: false,
    addEventListener: (type, fn) => {
      if (type === 'change') narrowListener = fn;
    },
  };
  const counters = { domWrites: 0, playCalls: 0 };
  const mockDoc = {
    createElement: (tag) => createInstrumentedElement(tag, counters),
    createElementNS: (_ns, tag) => createInstrumentedElement(tag, counters),
  };
  const strip = createInstrumentedElement('div', counters);

  const runtime = createWebcamRuntime({
    strip,
    getSelf: () => self,
    others,
    getVoice: () => null,
    blockedPeers: new Set(),
    isQuietMode: () => false,
    narrowWebcamQuery,
    getIceServers: () => [],
    isCamerasLockedForSelf: () => false,
    sendCameraState: () => true,
    sendRtcSignal: () => true,
    announcer: { announcePolite() {} },
    t: (k) => k,
    doc: mockDoc,
    computeRange: trackedComputeRange,
  });

  // First syncProximity computes range at most once per peer (shared between rtc and bubblesHud)
  rangeCalls = 0;
  precomputedOptsCount = 0;
  runtime.syncProximity();
  assert.equal(
    rangeCalls,
    peerCount,
    'syncProximity must call computePeerVoiceRange once per peer',
  );
  assert.equal(
    precomputedOptsCount,
    peerCount,
    'syncProximity must pass precomputed selfZone and selfSpotlight',
  );

  // Viewport change handler also shares one rangeByPeer pass
  rangeCalls = 0;
  narrowWebcamQuery.matches = true;
  narrowListener?.();
  assert.equal(
    rangeCalls,
    peerCount,
    'viewport change handler must call computePeerVoiceRange once per peer',
  );

  // Direct rtc.reconcilePeers() without rangeByPeer still computes range once per peer with precomputed options
  rangeCalls = 0;
  precomputedOptsCount = 0;
  runtime.rtc.reconcilePeers();
  assert.equal(
    rangeCalls,
    peerCount,
    'direct rtc.reconcilePeers() must compute range at most once per peer',
  );
  assert.equal(
    precomputedOptsCount,
    peerCount,
    'direct rtc.reconcilePeers() must pass precomputed selfZone and selfSpotlight',
  );
});

test('bubblesHud.sync performs zero DOM writes and zero play() calls in steady state, gates play() on stream/paused, and updates immediately on discrete changes', () => {
  const counters = { domWrites: 0, playCalls: 0 };
  const mockDoc = {
    createElement: (tag) => createInstrumentedElement(tag, counters),
    createElementNS: (_ns, tag) => createInstrumentedElement(tag, counters),
  };
  const strip = createInstrumentedElement('div', counters);
  const localStream = createFakeStream();
  const remoteStreams = new Map();
  const peers = new Map();
  for (let i = 1; i <= 6; i += 1) {
    const id = `peer-${i}`;
    peers.set(id, {
      id,
      name: `Visitor ${i}`,
      x: i * 1.2,
      north: 0,
      floor: 0,
      camera: true,
      mic: true,
      speaking: false,
      color: '#44aa88',
    });
    remoteStreams.set(id, createFakeStream());
  }
  const self = { id: 'self', name: 'Alma', x: 0, north: 0, floor: 0, camera: true, mic: true };
  let quiet = false;
  let localEnabled = true;
  let mirrored = true;
  let blurMode = 'off';
  let localePrefix = 'en:';

  const hud = createWebcamBubblesHudController({
    strip,
    doc: mockDoc,
    getSelf: () => self,
    others: peers,
    getWebcam: () => ({
      enabled: localEnabled,
      localStream: localEnabled ? localStream : null,
      mirrored,
      blurMode,
      getRemoteStreams: () => remoteStreams,
    }),
    isQuietMode: () => quiet,
    t: (key, params) => `${localePrefix}${key}${params?.count ? `:${params.count}` : ''}`,
  });

  // Initial sync populates DOM and calls play() for self + 4 visible remote tiles
  hud.sync();
  assert.equal(counters.playCalls, 5, 'initial sync should call play() once per active video');
  assert.ok(counters.domWrites > 0);

  // Steady-state sync with unchanged state must perform 0 DOM writes and 0 play() calls
  counters.domWrites = 0;
  counters.playCalls = 0;
  hud.sync();
  assert.equal(counters.domWrites, 0, 'steady-state sync must execute 0 DOM writes');
  assert.equal(counters.playCalls, 0, 'steady-state sync must execute 0 videoEl.play() calls');

  // If one video is paused, play() is called only for that video and no DOM attributes are rewritten
  const firstRemoteTile = strip.children.find((c) => c.dataset.peerId === 'peer-1');
  const firstRemoteVideo = firstRemoteTile.children[0].children[1];
  firstRemoteVideo.paused = true;
  counters.domWrites = 0;
  counters.playCalls = 0;
  hud.sync();
  assert.equal(counters.domWrites, 0);
  assert.equal(counters.playCalls, 1, 'paused video must trigger play()');
  firstRemoteVideo.paused = false;

  // Discrete change: peer speaking updates DOM immediately
  peers.get('peer-1').speaking = true;
  counters.domWrites = 0;
  counters.playCalls = 0;
  hud.sync();
  assert.ok(counters.domWrites > 0, 'speaking change must update DOM immediately');
  assert.equal(counters.playCalls, 0, 'speaking change must not replay unchanged streams');
  assert.equal(firstRemoteTile.dataset.speaking, 'true');

  // Discrete change: mirror toggle and blur toggle update self tile immediately
  mirrored = false;
  blurMode = 'light';
  counters.domWrites = 0;
  hud.sync();
  assert.ok(counters.domWrites > 0, 'mirror/blur toggle must update DOM immediately');
  const selfTile = strip.children.find((c) => c.dataset.peerId === 'self');
  assert.equal(selfTile.children[0].classList.contains('is-mirrored'), false);

  // Discrete change: pin and gallery expand update immediately
  counters.domWrites = 0;
  hud.setPinnedPeer('peer-2');
  assert.ok(counters.domWrites > 0);
  assert.equal(hud.pinnedPeerId, 'peer-2');

  counters.domWrites = 0;
  hud.setGalleryExpanded(true);
  assert.ok(counters.domWrites > 0);
  assert.equal(strip.dataset.expanded, 'true');

  // Discrete change: locale switch via refreshLocale() invalidates cached labels and updates DOM
  localePrefix = 'ko:';
  counters.domWrites = 0;
  hud.refreshLocale();
  assert.ok(counters.domWrites > 0, 'refreshLocale() must update localized labels');
  assert.equal(strip.getAttribute('aria-label'), 'ko:webcam.stripAria');
  const galleryControls = strip.children.find((c) =>
    c.classList.contains('webcam-gallery-controls'),
  );
  assert.ok(galleryControls, 'expanded gallery must render pagination/collapse controls');
  const galleryCollapseBtn = galleryControls.children.find((c) =>
    c.classList.contains('webcam-gallery-collapse'),
  );
  assert.equal(galleryCollapseBtn.getAttribute('aria-label'), 'ko:webcam.collapseGallery');

  // Collapsing back to compact mode exposes localized +2 overflow button
  hud.setGalleryExpanded(false);
  const overflowBtn = strip.children.find((c) => c.classList.contains('webcam-bubble-overflow'));
  assert.equal(overflowBtn.getAttribute('aria-label'), 'ko:webcam.overflowAria:2');

  // Discrete change: quiet mode removes remote tiles immediately
  quiet = true;
  const quietState = hud.sync();
  assert.equal(quietState.visibleRemote.length, 0);
  assert.equal(strip.children.length, 1, 'only self tile should remain in quiet mode');

  // Disabling local camera as well triggers clearAll() and hides strip
  localEnabled = false;
  hud.sync();
  assert.equal(strip.hidden, true);
  assert.equal(strip.children.length, 0);

  // Re-enabling local camera and leaving quiet mode re-renders cleanly after clearAll()
  quiet = false;
  localEnabled = true;
  counters.playCalls = 0;
  hud.sync();
  assert.equal(strip.hidden, false);
  assert.equal(
    counters.playCalls,
    5,
    're-entering after clearAll() must re-attach and play videos',
  );
});

test('hud-session coalesces move/moves webcam proximity syncs onto the 150ms interaction tick while keeping discrete events immediate', () => {
  const hudSessionSource = readFileSync(new URL('../src/hud-session.js', import.meta.url), 'utf8');

  const moveBlockMatch = hudSessionSource.match(/case 'move': \{[\s\S]*?break;\s*\}/);
  assert.ok(moveBlockMatch, "expected case 'move' handler in src/hud-session.js");
  assert.match(
    moveBlockMatch[0],
    /markWebcamProximityDirty\(\);/,
    "case 'move' must mark webcam proximity dirty instead of syncing synchronously",
  );
  assert.doesNotMatch(
    moveBlockMatch[0],
    /syncWebcamProximity\(\);/,
    "case 'move' must not call syncWebcamProximity() synchronously",
  );

  const movesBlockMatch = hudSessionSource.match(/case 'moves': \{[\s\S]*?break;\s*\}/);
  assert.ok(movesBlockMatch, "expected case 'moves' handler in src/hud-session.js");
  assert.match(
    movesBlockMatch[0],
    /markWebcamProximityDirty\(\);/,
    "case 'moves' must mark webcam proximity dirty instead of syncing synchronously",
  );
  assert.doesNotMatch(
    movesBlockMatch[0],
    /syncWebcamProximity\(\);/,
    "case 'moves' must not call syncWebcamProximity() synchronously",
  );

  const tickMatch = hudSessionSource.match(
    /shouldCheckInteractions:\s*\(now\)\s*=>\s*\{[\s\S]*?return false;\s*\}/,
  );
  assert.ok(tickMatch, 'expected shouldCheckInteractions in src/hud-session.js');
  assert.match(tickMatch[0], /now - lastInteractionCheck >= 150/);
  assert.match(tickMatch[0], /webcamProximityDirty/);
  assert.match(tickMatch[0], /syncWebcamProximity\(\);/);
});

test('arrival camera preview controller starts, populates devices, stops cleanly, and aborts when panel closes mid-open', async () => {
  const details = { open: true };
  const toggleBtn = createMockElement('button');
  const toggleLabel = createMockElement('span');
  const previewWrap = createMockElement('div');
  previewWrap.hidden = true;
  const previewVideo = createMockElement('video');
  previewVideo.play = async () => {};
  const statusEl = createMockElement('p');
  statusEl.hidden = true;
  const recoveryEl = createMockElement('p');
  recoveryEl.hidden = true;
  const announcements = [];
  const populated = [];
  const track = createFakeTrack('video');
  const stream = createFakeStream([track]);
  let resolveOpen;

  const ctrl = createArrivalCameraPreviewController({
    arrivalAudioCheck: details,
    arrivalCameraDeviceSelect: createMockElement('select'),
    arrivalCameraTestToggle: toggleBtn,
    arrivalCameraTestLabel: toggleLabel,
    arrivalCameraPreview: previewWrap,
    arrivalCameraPreviewVideo: previewVideo,
    arrivalCameraTestStatus: statusEl,
    arrivalCameraRecoveryNote: recoveryEl,
    syncToggleButton,
    populateAudioDeviceSelect: (_sel, devices, defaultLabel, selectedId) => {
      populated.push({ devices, defaultLabel, selectedId });
    },
    announcer: {
      announcePolite(msg) {
        announcements.push(msg);
      },
    },
    t: (key) => key,
    getSavedCameraDeviceId: () => 'cam-1',
    getSavedWebcamLowBandwidth: () => false,
    getSavedWebcamBlur: () => 'off',
    setSavedWebcamBlur: () => {},
    getHudSession: () => null,
    openStream: () =>
      new Promise((resolve) => {
        resolveOpen = resolve;
      }),
    listDevices: async () => [{ deviceId: 'cam-1', label: 'Studio Cam' }],
  });

  const startPromise = ctrl.start('cam-1');
  assert.equal(ctrl.getState(), 'pending');
  assert.equal(statusEl.textContent, 'webcam.previewPending');
  resolveOpen({ ok: true, reason: 'ok', stream });
  await startPromise;

  assert.equal(ctrl.getState(), 'on');
  assert.equal(previewWrap.hidden, false);
  assert.equal(previewVideo.srcObject, stream);
  assert.equal(toggleLabel.textContent, 'arrival.stopCameraPreview');
  assert.equal(statusEl.textContent, 'webcam.previewActive');
  assert.equal(populated.length, 1);
  assert.equal(populated[0].devices[0].label, 'Studio Cam');

  ctrl.stop({ clearError: true });
  assert.equal(ctrl.getState(), 'off');
  assert.equal(track.stopped, true);
  assert.equal(previewWrap.hidden, true);
  assert.equal(previewVideo.srcObject, null);

  // Closing the details panel while openStream is in flight must stop the late stream immediately.
  const lateTrack = createFakeTrack('video');
  const lateStream = createFakeStream([lateTrack]);
  const lateStart = ctrl.start('cam-1');
  details.open = false;
  resolveOpen({ ok: true, reason: 'ok', stream: lateStream });
  await lateStart;
  assert.equal(ctrl.getState(), 'off');
  assert.equal(lateTrack.stopped, true);
  assert.equal(previewVideo.srcObject, null);
});

function createSettingsPopoverPreviewRenderer({
  webcamPreviewToggle = null,
  webcamPreviewLabel = null,
  webcamSettingsPreview = null,
  webcamSettingsPreviewVideo = null,
  webcamSettingsStatus = null,
  webcamSettingsRecovery = null,
  webcamLowBandwidthInput = null,
  webcamBlurGroup = null,
} = {}) {
  const elements = new Map([
    ['webcam-preview-toggle', webcamPreviewToggle],
    ['webcam-preview-label', webcamPreviewLabel],
    ['webcam-settings-preview', webcamSettingsPreview],
    ['webcam-settings-preview-video', webcamSettingsPreviewVideo],
    ['webcam-settings-status', webcamSettingsStatus],
    ['webcam-settings-recovery', webcamSettingsRecovery],
    ['webcam-low-bandwidth', webcamLowBandwidthInput],
    ['webcam-blur-group', webcamBlurGroup],
  ]);
  const prevDoc = globalThis.document;
  globalThis.document = { getElementById: () => null };
  try {
    const controller = createHudSettingsPopoverController({
      doc: globalThis.document,
      get: (id) => elements.get(id) ?? null,
      audioSettings: null,
      coarsePointer: { matches: false },
      cocoAudio: {
        musicVolume: 0.5,
        sfxVolume: 0.5,
        active: false,
        supportsOutputDevice: false,
      },
      getSelf: () => null,
      getWorld: () => null,
      getVoice: () => null,
      getVoiceVolume: () => 1,
      getLookSensitivity: () => 1,
      getInvertY: () => false,
      getGraphicsSettings: () => ({ preset: 'medium', bloom: true }),
      getSavedAudioProcessing: () => ({
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      }),
      getSavedMicMode: () => 'toggle',
      getActivePttKey: () => 'KeyV',
      getActivePttKeyLabel: () => 'V',
      applyPttKeySelection: () => {},
      getMusicDuckingEnabled: () => false,
      getMusicDuckingActive: () => false,
      getQuietMode: () => false,
      getLiveCaptionsEnabled: () => false,
      getCharacterShortcutsEnabled: () => true,
      getPhotoMode: () => false,
      getRespawnEnabled: () => true,
      getBackgroundAlerts: () => null,
      ensureBackgroundAlerts: async () => null,
      announcer: { announcePolite() {} },
      renderMicTestUI: () => {},
      renderSpeakerStatus: () => {},
    });
    return controller.renderWebcamPreviewState;
  } finally {
    if (prevDoc === undefined) {
      delete globalThis.document;
    } else {
      globalThis.document = prevDoc;
    }
  }
}

test('Settings preview subscriber mounted after createWebcamRuntime binds video/errors cleanly and prevents unmounted camera activation', async () => {
  let openCalls = 0;
  let nextOpenResult = null;
  const track = createFakeTrack('video');
  const previewStream = createFakeStream([track]);
  const mockDoc = {
    createElement: (tag) => createMockElement(tag),
    createElementNS: (_ns, tag) => createMockElement(tag),
  };

  // Runtime starts BEFORE Settings popover mounts (e.g., via syncWebcamProximity)
  const runtime = createWebcamRuntime({
    strip: createMockElement('section'),
    getSelf: () => ({ id: 'self', x: 0, north: 0, floor: 0 }),
    others: new Map(),
    getVoice: () => null,
    blockedPeers: new Set(),
    isQuietMode: () => false,
    getIceServers: () => [],
    isCamerasLockedForSelf: () => false,
    sendCameraState: () => true,
    sendRtcSignal: () => true,
    announcer: { announcePolite() {} },
    t: (k) => k,
    doc: mockDoc,
    openStream: async () => {
      openCalls += 1;
      return nextOpenResult;
    },
  });

  // Calling toggleSettingsPreview before Settings mounts must not open hardware camera
  nextOpenResult = { ok: true, reason: 'ok', stream: previewStream };
  await runtime.toggleSettingsPreview();
  assert.equal(openCalls, 0, 'must not open camera stream when no Settings subscriber is mounted');

  // Now Settings opens lazily and mounts its own preview subscriber
  const toggleBtn = createMockElement('button');
  const toggleLabel = createMockElement('span');
  const previewWrap = createMockElement('div');
  previewWrap.hidden = true;
  const previewVideo = createMockElement('video');
  const statusEl = createMockElement('p');
  const recoveryEl = createMockElement('p');
  const lowBwInput = createMockElement('input');
  const blurGroup = createMockElement('div');
  const subscriber = createSettingsPopoverPreviewRenderer({
    webcamPreviewToggle: toggleBtn,
    webcamPreviewLabel: toggleLabel,
    webcamSettingsPreview: previewWrap,
    webcamSettingsPreviewVideo: previewVideo,
    webcamSettingsStatus: statusEl,
    webcamSettingsRecovery: recoveryEl,
    webcamLowBandwidthInput: lowBwInput,
    webcamBlurGroup: blurGroup,
  });
  const unsubscribe = runtime.subscribeSettingsPreview(subscriber);

  // Starting preview now renders live video into the lazily mounted Settings DOM
  await runtime.toggleSettingsPreview();
  assert.equal(openCalls, 1);
  assert.equal(previewWrap.hidden, false);
  assert.equal(previewVideo.srcObject, previewStream);
  assert.equal(toggleLabel.textContent, 'arrival.stopCameraPreview');
  assert.equal(statusEl.textContent, 'webcam.previewActive');

  // Stopping preview stops the camera track and hides the preview frame
  await runtime.toggleSettingsPreview();
  assert.equal(track.stopped, true);
  assert.equal(previewWrap.hidden, true);
  assert.equal(previewVideo.srcObject, null);

  // Hardware error renders recovery message in Settings DOM
  nextOpenResult = { ok: false, reason: 'denied', stream: null };
  await runtime.toggleSettingsPreview();
  assert.equal(recoveryEl.hidden, false);
  assert.equal(recoveryEl.textContent, 'webcam.errorDenied');

  unsubscribe();
});

test('HUD blur gate card shows preparing progress, fallback choices on failure, and handles Keep camera off vs Stream without blur', async () => {
  const mockDoc = {
    createElement: (tag) => createMockElement(tag),
    createElementNS: (_ns, tag) => createMockElement(tag),
  };
  let savedBlur = 'light';
  const cameraStates = [];
  const rawTracks = [];
  const blurGate = {
    root: createMockElement('div'),
    titleEl: createMockElement('p'),
    bodyEl: createMockElement('p'),
    videoEl: createMockElement('video'),
    badgeEl: createMockElement('span'),
    progressEl: createMockElement('div'),
    keepOffBtn: createMockElement('button'),
    streamRawBtn: createMockElement('button'),
    closeBtn: createMockElement('button'),
  };
  blurGate.root.hidden = true;

  const runtime = createWebcamRuntime({
    strip: createMockElement('section'),
    blurGate,
    getSelf: () => ({ id: 'self', x: 0, north: 0, floor: 0 }),
    others: new Map(),
    getVoice: () => null,
    blockedPeers: new Set(),
    isQuietMode: () => false,
    getIceServers: () => [],
    isCamerasLockedForSelf: () => false,
    getSavedWebcamBlur: () => savedBlur,
    setSavedWebcamBlur: (next) => {
      savedBlur = next;
    },
    sendCameraState: (enabled) => {
      cameraStates.push(enabled);
      return true;
    },
    sendRtcSignal: () => true,
    announcer: { announcePolite() {} },
    t: (k) => k,
    doc: mockDoc,
    mediaDevices: {
      async getUserMedia() {
        const track = createFakeTrack('video');
        rawTracks.push(track);
        return createFakeStream([track]);
      },
    },
    win: { isSecureContext: true },
    loadBlurProcessor: async () => () => ({
      async start() {
        throw new Error('blur_init_timeout');
      },
      stop() {},
    }),
  });

  // 1. Toggle camera with blur saved -> blur fails -> blur gate card displays fallback choices, zero peer publish
  await runtime.toggleCamera();
  assert.equal(blurGate.root.hidden, false);
  assert.equal(blurGate.root.dataset.mode, 'paused');
  assert.equal(blurGate.titleEl.textContent, 'webcam.blurGateUnavailableTitle');
  assert.equal(blurGate.badgeEl.textContent, 'webcam.blurGateNotShared');
  assert.equal(blurGate.streamRawBtn.hidden, false);
  assert.equal(blurGate.progressEl.hidden, true);
  assert.ok(blurGate.videoEl.srcObject, 'local preview video should be attached');
  assert.deepEqual(cameraStates, [], 'must not publish camera state on blur failure');
  assert.equal(savedBlur, 'light', 'saved blur must not be cleared until user confirms raw stream');

  // 2. Clicking "Keep camera off" stops hardware camera immediately and hides card
  blurGate.keepOffBtn.dispatch('click');
  assert.equal(rawTracks[0].stopped, true);
  assert.equal(blurGate.root.hidden, true);
  assert.equal(blurGate.videoEl.srcObject, null);
  assert.equal(savedBlur, 'light');

  // 3. Re-try and choose "Stream without blur" -> clears saved blur, hides card, publishes raw track
  await runtime.toggleCamera();
  assert.equal(blurGate.root.hidden, false);
  blurGate.streamRawBtn.dispatch('click');
  assert.equal(savedBlur, 'off');
  assert.equal(blurGate.root.hidden, true);
  assert.equal(runtime.rtc.enabled, true);
  assert.deepEqual(cameraStates, [true]);

  runtime.reset();
  assert.equal(rawTracks[1].stopped, true);
});

function createFocusableDoc() {
  const doc = {
    activeElement: null,
    body: null,
    contains(target) {
      return Boolean(doc.body && target && doc.body.contains(target));
    },
    createElement(tag) {
      return createFocusableElement(tag, doc);
    },
    createElementNS(_ns, tag) {
      return createFocusableElement(tag, doc);
    },
  };
  doc.body = createFocusableElement('body', doc);
  doc.activeElement = doc.body;
  return doc;
}

function createFocusableElement(tagName, doc) {
  const el = createMockElement(tagName);
  el.ownerDocument = doc;
  Object.defineProperty(el, 'childNodes', {
    get: () => el.children,
  });
  Object.defineProperty(el, 'isConnected', {
    get: () => el === doc.body || doc.body.contains(el),
  });
  el.contains = (target) => {
    let node = target;
    while (node) {
      if (node === el) return true;
      node = node.parentElement;
    }
    return false;
  };
  el.focus = () => {
    doc.activeElement = el;
  };
  el.removeChild = (child) => {
    const idx = el.children.indexOf(child);
    if (idx !== -1) {
      el.children.splice(idx, 1);
      child.parentElement = null;
      if (doc.activeElement && child.contains(doc.activeElement)) {
        doc.activeElement = doc.body;
      }
    }
    return child;
  };
  el.remove = () => {
    if (el.parentElement) {
      el.parentElement.removeChild(el);
    }
  };
  el.insertBefore = (node, refNode) => {
    const hadFocus = Boolean(doc.activeElement && node.contains(doc.activeElement));
    if (node.parentElement) {
      const oldIdx = node.parentElement.children.indexOf(node);
      if (oldIdx !== -1) node.parentElement.children.splice(oldIdx, 1);
    }
    node.parentElement = el;
    const refIdx = refNode ? el.children.indexOf(refNode) : -1;
    if (refIdx === -1) {
      el.children.push(node);
    } else {
      el.children.splice(refIdx, 0, node);
    }
    if (hadFocus) {
      // Simulate real browser behavior where DOM re-insertion drops activeElement to body
      doc.activeElement = doc.body;
    }
    return node;
  };
  return el;
}

test('webcam bubbles HUD preserves focus across strip reorder, peer exit, pin hide, and clearAll()', () => {
  const doc = createFocusableDoc();
  const strip = doc.createElement('section');
  const cameraButton = doc.createElement('button');
  doc.body.append(strip, cameraButton);

  let focusWorldCalls = 0;
  let localEnabled = true;
  const localStream = createFakeStream();
  const remoteStreams = new Map();
  const peers = new Map();
  for (let i = 1; i <= 3; i += 1) {
    const id = `peer-${i}`;
    peers.set(id, {
      id,
      name: `Visitor ${i}`,
      x: i * 1.5,
      north: 0,
      floor: 0,
      camera: true,
      mic: true,
      speaking: false,
    });
    remoteStreams.set(id, createFakeStream());
  }

  const hud = createWebcamBubblesHudController({
    strip,
    doc,
    getSelf: () => ({ id: 'self', name: 'Alma', x: 0, north: 0, floor: 0, camera: localEnabled }),
    others: peers,
    getWebcam: () => ({
      enabled: localEnabled,
      localStream: localEnabled ? localStream : null,
      mirrored: true,
      getRemoteStreams: () => remoteStreams,
    }),
    fallbackTargets: [cameraButton],
    onRestoreFocus: () => {
      focusWorldCalls += 1;
    },
  });

  hud.sync();
  const peer2Tile = strip.children.find((c) => c.dataset.peerId === 'peer-2');
  const peer2Locate = peer2Tile.children.find((c) => c.classList.contains('webcam-bubble-hit'));
  peer2Locate.focus();
  assert.equal(doc.activeElement, peer2Locate);

  // 1. Strip reorder: peer-3 starts speaking and moves ahead of peer-1 & peer-2; focus stays on peer-2
  peers.get('peer-3').speaking = true;
  hud.sync();
  assert.equal(
    doc.activeElement,
    peer2Locate,
    'focus must stay on focused remote tile across strip reorder',
  );

  // 2. Pin button hidden when gallery collapses -> moves focus to same tile locateBtn
  hud.setGalleryExpanded(true);
  const peer2Pin = peer2Tile.children.find((c) => c.classList.contains('webcam-bubble-pin'));
  assert.equal(peer2Pin.hidden, false);
  peer2Pin.focus();
  assert.equal(doc.activeElement, peer2Pin);
  hud.setGalleryExpanded(false);
  assert.equal(peer2Pin.hidden, true);
  assert.equal(
    doc.activeElement,
    peer2Locate,
    'hiding focused pinBtn on collapse must move focus to that tile locateBtn',
  );

  // 3. Peer exit: removing focused peer-2 moves focus to adjacent remaining tile
  peers.delete('peer-2');
  hud.sync();
  const peer1Tile = strip.children.find((c) => c.dataset.peerId === 'peer-1');
  const peer1Locate = peer1Tile.children.find((c) => c.classList.contains('webcam-bubble-hit'));
  assert.equal(
    doc.activeElement,
    peer1Locate,
    'removing focused remote tile must move focus to an adjacent tile',
  );

  // 4. clearAll() rescues focus to cameraButton when visible/enabled
  peers.clear();
  localEnabled = false;
  hud.sync();
  assert.equal(strip.hidden, true);
  assert.equal(
    doc.activeElement,
    cameraButton,
    'clearAll() must restore focus to cameraButton when available',
  );
  assert.equal(focusWorldCalls, 0);

  // 5. clearAll() falls back to onRestoreFocus when cameraButton is disabled
  localEnabled = true;
  hud.sync();
  const selfTile = strip.children.find((c) => c.dataset.peerId === 'self');
  const actionsEl = selfTile.children.find((c) => c.classList.contains('webcam-bubble-actions'));
  const flipBtn = actionsEl.children.find((c) => c.classList.contains('webcam-bubble-flip'));
  flipBtn.focus();
  cameraButton.disabled = true;
  localEnabled = false;
  hud.sync();
  assert.equal(
    focusWorldCalls,
    1,
    'clearAll() must fall back to onRestoreFocus when cameraButton is disabled',
  );
});

test('webcamRuntime.hideRecovery() restores focus to cameraButton or falls back to onRestoreFocus', () => {
  const doc = createFocusableDoc();
  const strip = doc.createElement('section');
  const cameraButton = doc.createElement('button');
  const cameraRecovery = doc.createElement('div');
  const cameraRecoveryTitle = doc.createElement('p');
  const cameraRecoverySteps = doc.createElement('p');
  const cameraRetryButton = doc.createElement('button');
  const cameraDismissButton = doc.createElement('button');
  cameraRecovery.append(
    cameraRecoveryTitle,
    cameraRecoverySteps,
    cameraRetryButton,
    cameraDismissButton,
  );
  cameraRecovery.hidden = true;
  doc.body.append(strip, cameraButton, cameraRecovery);

  let focusWorldCalls = 0;
  const runtime = createWebcamRuntime({
    strip,
    cameraButton,
    cameraRecovery,
    cameraRecoveryTitle,
    cameraRecoverySteps,
    cameraRetryButton,
    onRestoreFocus: () => {
      focusWorldCalls += 1;
    },
    getSelf: () => ({ id: 'self', x: 0, north: 0, floor: 0 }),
    others: new Map(),
    getVoice: () => null,
    blockedPeers: new Set(),
    isQuietMode: () => false,
    getIceServers: () => [],
    isCamerasLockedForSelf: () => false,
    sendCameraState: () => true,
    sendRtcSignal: () => true,
    announcer: { announcePolite() {} },
    t: (k) => k,
    doc,
  });

  // Focus on dismiss button inside visible recovery banner -> hideRecovery() restores focus to cameraButton
  cameraRecovery.hidden = false;
  cameraDismissButton.focus();
  runtime.hideRecovery();
  assert.equal(cameraRecovery.hidden, true);
  assert.equal(doc.activeElement, cameraButton);
  assert.equal(focusWorldCalls, 0);

  // When cameraButton is hidden, hideRecovery() falls back to onRestoreFocus
  cameraButton.hidden = true;
  cameraRecovery.hidden = false;
  cameraRetryButton.focus();
  runtime.hideRecovery();
  assert.equal(cameraRecovery.hidden, true);
  assert.equal(focusWorldCalls, 1);
});

test('Settings preview wires live-region attributes, aria-describedby, and announcer without announcing on refreshLocale/reset', async () => {
  const popoverSource = readFileSync(
    new URL('../src/hud-settings-popover.js', import.meta.url),
    'utf8',
  );
  assert.match(
    popoverSource,
    /<p id="webcam-settings-status"[^>]*role="status"[^>]*aria-live="polite"[^>]*aria-atomic="true"/,
    '#webcam-settings-status must expose polite atomic status live region',
  );
  assert.match(
    popoverSource,
    /<p id="webcam-settings-recovery"[^>]*role="alert"[^>]*aria-live="assertive"[^>]*aria-atomic="true"/,
    '#webcam-settings-recovery must expose assertive atomic alert live region',
  );

  const announcements = [];
  const track = createFakeTrack('video');
  const previewStream = createFakeStream([track]);
  let nextOpenResult = { ok: true, reason: 'ok', stream: previewStream };
  const mockDoc = {
    createElement: (tag) => createMockElement(tag),
    createElementNS: (_ns, tag) => createMockElement(tag),
  };

  const runtime = createWebcamRuntime({
    strip: createMockElement('section'),
    getSelf: () => ({ id: 'self', x: 0, north: 0, floor: 0 }),
    others: new Map(),
    getVoice: () => null,
    blockedPeers: new Set(),
    isQuietMode: () => false,
    getIceServers: () => [],
    isCamerasLockedForSelf: () => false,
    sendCameraState: () => true,
    sendRtcSignal: () => true,
    announcer: {
      announcePolite(message, opts) {
        announcements.push({ message, opts });
      },
    },
    t: (k) => k,
    doc: mockDoc,
    openStream: async () => nextOpenResult,
  });

  const toggleBtn = createMockElement('button');
  const toggleLabel = createMockElement('span');
  const previewWrap = createMockElement('div');
  const previewVideo = createMockElement('video');
  const statusEl = createMockElement('p');
  statusEl.id = 'webcam-settings-status';
  const recoveryEl = createMockElement('p');
  recoveryEl.id = 'webcam-settings-recovery';

  const unsubscribe = runtime.subscribeSettingsPreview(
    createSettingsPopoverPreviewRenderer({
      webcamPreviewToggle: toggleBtn,
      webcamPreviewLabel: toggleLabel,
      webcamSettingsPreview: previewWrap,
      webcamSettingsPreviewVideo: previewVideo,
      webcamSettingsStatus: statusEl,
      webcamSettingsRecovery: recoveryEl,
    }),
  );

  // Idle state has no aria-describedby and no announcements
  assert.equal(toggleBtn.getAttribute('aria-describedby'), null);
  assert.equal(announcements.length, 0);

  // Starting preview announces pending -> active and wires aria-describedby to status element
  await runtime.toggleSettingsPreview();
  assert.equal(toggleBtn.getAttribute('aria-describedby'), 'webcam-settings-status');
  assert.deepEqual(
    announcements.map((a) => a.message),
    ['webcam.previewPending', 'webcam.previewActive'],
  );
  assert.equal(announcements[0].opts.dedupeKey, 'settings-camera-preview');
  assert.equal(announcements[1].opts.dedupeKey, 'settings-camera-preview');

  // refreshLocale() must not re-announce preview status
  announcements.length = 0;
  runtime.refreshLocale();
  assert.equal(announcements.length, 0, 'refreshLocale() must not emit preview announcements');

  // Stopping preview clears aria-describedby and does not emit extra status announcements
  await runtime.toggleSettingsPreview();
  assert.equal(toggleBtn.getAttribute('aria-describedby'), null);
  assert.equal(announcements.length, 0);

  // Error transition announces recovery message and wires aria-describedby to recovery element
  nextOpenResult = { ok: false, reason: 'denied', stream: null };
  await runtime.toggleSettingsPreview();
  assert.equal(toggleBtn.getAttribute('aria-describedby'), 'webcam-settings-recovery');
  assert.deepEqual(
    announcements.map((a) => a.message),
    ['webcam.previewPending', 'webcam.errorDenied'],
  );
  assert.equal(announcements[1].opts.dedupeKey, 'settings-camera-preview-error');

  // reset() must not emit preview announcements
  announcements.length = 0;
  runtime.reset();
  assert.equal(announcements.length, 0, 'reset() must not emit preview announcements');
  assert.equal(toggleBtn.getAttribute('aria-describedby'), null);

  unsubscribe();
});

test('webcam overflow labels satisfy Label in Name in EN/KO and webcam-bubbles.css defines unclipped focus rings', () => {
  assert.equal(
    MESSAGES_EN_WEBCAM['webcam.overflowAria'],
    '+{count} more cameras in meeting gallery',
  );
  assert.equal(MESSAGES_KO_WEBCAM['webcam.overflowAria'], '+{count}개 카메라 더 보기, 미팅 갤러리');
  assert.ok(MESSAGES_EN_WEBCAM['webcam.overflowAria'].startsWith('+{count}'));
  assert.ok(MESSAGES_KO_WEBCAM['webcam.overflowAria'].startsWith('+{count}'));

  const cssSource = readFileSync(new URL('../src/webcam-bubbles.css', import.meta.url), 'utf8');
  assert.match(
    cssSource,
    /\.webcam-bubble-hit:focus-visible\s*\{[^}]*outline:\s*2px solid #ffcf87;[^}]*outline-offset:\s*-3px;[^}]*border-radius:\s*inherit;/,
    '.webcam-bubble-hit:focus-visible must use an inset focus outline with inherited border-radius',
  );
  assert.match(
    cssSource,
    /\.webcam-bubble:has\(\.webcam-bubble-hit:focus-visible\)/,
    '.webcam-bubble must emphasize border when .webcam-bubble-hit is focus-visible',
  );
  assert.match(
    cssSource,
    /\.webcam-bubble-action:focus-visible\s*\{[^}]*outline-offset:\s*1px;/,
    '.webcam-bubble-action:focus-visible must stay inside the overflow:hidden bubble bounds',
  );
  assert.match(
    cssSource,
    /\.webcam-bubble-self-toggle\s*\{\s*display:\s*none;\s*\}/,
    '.webcam-bubble-self-toggle must be hidden by default on fine-pointer viewports',
  );
  assert.match(
    cssSource,
    /@media\s*\(pointer:\s*coarse\)\s*\{[\s\S]*\.webcam-bubble-self-toggle\s*\{\s*display:\s*block;\s*\}/,
    '.webcam-bubble-self-toggle must be displayed under @media (pointer: coarse)',
  );
});

test('self-bubble uses native .webcam-bubble-hit disclosure button with ARIA state, Escape dismissal, focus restoration, and locale refresh', () => {
  const doc = createFocusableDoc();
  const docListeners = new Map();
  doc.addEventListener = (type, fn) => {
    if (!docListeners.has(type)) docListeners.set(type, new Set());
    docListeners.get(type).add(fn);
  };
  doc.dispatch = (type, event = {}) => {
    for (const fn of docListeners.get(type) ?? []) {
      fn(event);
    }
  };

  let coarsePointer = true;
  doc.defaultView = {
    getComputedStyle(node) {
      if (node.classList?.contains?.('webcam-bubble-self-toggle')) {
        return { display: coarsePointer ? 'block' : 'none', visibility: 'visible' };
      }
      if (node.classList?.contains?.('webcam-bubble-actions')) {
        const open = node.parentElement?.dataset?.controlsOpen === 'true';
        return { display: !coarsePointer || open ? 'inline-flex' : 'none', visibility: 'visible' };
      }
      return { display: 'block', visibility: 'visible' };
    },
  };

  const strip = doc.createElement('section');
  const outsideBtn = doc.createElement('button');
  doc.body.append(strip, outsideBtn);

  let locale = 'en';
  const t = (key) => (locale === 'ko' ? MESSAGES_KO_WEBCAM : MESSAGES_EN_WEBCAM)[key] ?? key;

  const localStream = createFakeStream();
  const peers = new Map([
    [
      'peer-1',
      {
        id: 'peer-1',
        name: 'Beto',
        x: 1.5,
        north: 0,
        floor: 0,
        camera: true,
        mic: true,
        speaking: false,
      },
    ],
  ]);
  const remoteStreams = new Map([['peer-1', createFakeStream()]]);

  const hud = createWebcamBubblesHudController({
    strip,
    doc,
    getSelf: () => ({
      id: 'self',
      name: 'Alma',
      x: 0,
      north: 0,
      floor: 0,
      camera: true,
      mic: true,
    }),
    others: peers,
    getWebcam: () => ({
      enabled: true,
      localStream,
      mirrored: true,
      blurMode: 'off',
      getRemoteStreams: () => remoteStreams,
    }),
    fallbackTargets: [outsideBtn],
    t,
  });

  hud.sync();
  const selfTile = strip.children.find((c) => c.dataset.peerId === 'self');
  const toggleIdx = selfTile.children.findIndex((c) =>
    c.classList.contains('webcam-bubble-self-toggle'),
  );
  const actionsIdx = selfTile.children.findIndex((c) =>
    c.classList.contains('webcam-bubble-actions'),
  );
  assert.ok(toggleIdx >= 0, 'self tile must render a .webcam-bubble-self-toggle button');
  assert.equal(
    actionsIdx,
    toggleIdx + 1,
    '.webcam-bubble-actions must be the immediate DOM sibling after the toggle button',
  );

  const toggleBtn = selfTile.children[toggleIdx];
  const actionsEl = selfTile.children[actionsIdx];
  const flipBtn = actionsEl.children.find((c) => c.classList.contains('webcam-bubble-flip'));
  const blurBtn = actionsEl.children.find((c) => c.classList.contains('webcam-bubble-blur'));

  assert.equal(toggleBtn.tagName, 'BUTTON');
  assert.equal(toggleBtn.type, 'button');
  assert.equal(toggleBtn.classList.contains('webcam-bubble-hit'), true);
  assert.equal(toggleBtn.getAttribute('aria-controls'), 'webcam-self-actions');
  assert.equal(actionsEl.id, 'webcam-self-actions');
  assert.equal(actionsEl.getAttribute('id'), 'webcam-self-actions');
  assert.equal(toggleBtn.getAttribute('aria-expanded'), 'false');
  assert.equal(selfTile.dataset.controlsOpen, 'false');
  assert.equal(
    toggleBtn.getAttribute('aria-label'),
    MESSAGES_EN_WEBCAM['webcam.selfControlsToggleAria'],
  );
  assert.equal(toggleBtn.title, MESSAGES_EN_WEBCAM['webcam.selfControlsToggleAria']);

  // Plain wrapper div must not have a click toggle handler
  selfTile.dispatch('click');
  assert.equal(selfTile.dataset.controlsOpen, 'false');
  assert.equal(toggleBtn.getAttribute('aria-expanded'), 'false');

  // Activating toggleBtn opens tray and syncs aria-expanded
  toggleBtn.focus();
  toggleBtn.dispatch('click');
  assert.equal(selfTile.dataset.controlsOpen, 'true');
  assert.equal(toggleBtn.getAttribute('aria-expanded'), 'true');

  // Pressing Escape while focus is inside .webcam-bubble-actions closes tray and restores focus to toggleBtn
  flipBtn.focus();
  assert.equal(doc.activeElement, flipBtn);
  let escapedPrevented = false;
  let escapedStopped = false;
  selfTile.dispatch('keydown', {
    key: 'Escape',
    preventDefault() {
      escapedPrevented = true;
    },
    stopPropagation() {
      escapedStopped = true;
    },
  });
  assert.equal(escapedPrevented, true);
  assert.equal(escapedStopped, true);
  assert.equal(selfTile.dataset.controlsOpen, 'false');
  assert.equal(toggleBtn.getAttribute('aria-expanded'), 'false');
  assert.equal(
    doc.activeElement,
    toggleBtn,
    'Escape dismissal while focus is inside actions must restore focus to toggleBtn',
  );

  // Clicking outside while focus is inside .webcam-bubble-actions closes tray and restores focus to toggleBtn
  toggleBtn.dispatch('click');
  assert.equal(selfTile.dataset.controlsOpen, 'true');
  blurBtn.focus();
  assert.equal(doc.activeElement, blurBtn);
  doc.dispatch('click', { target: doc.body });
  assert.equal(selfTile.dataset.controlsOpen, 'false');
  assert.equal(toggleBtn.getAttribute('aria-expanded'), 'false');
  assert.equal(
    doc.activeElement,
    toggleBtn,
    'outside click while focus is inside actions must restore focus to toggleBtn',
  );

  // Clicking outside while focus is already elsewhere does not steal focus back to toggleBtn
  toggleBtn.dispatch('click');
  outsideBtn.focus();
  doc.dispatch('click', { target: outsideBtn });
  assert.equal(selfTile.dataset.controlsOpen, 'false');
  assert.equal(doc.activeElement, outsideBtn);

  // Focus recovery on coarse viewport targets visible toggleBtn when remote peer exits
  const peer1Tile = strip.children.find((c) => c.dataset.peerId === 'peer-1');
  const peer1Locate = peer1Tile.children.find((c) => c.classList.contains('webcam-bubble-hit'));
  peer1Locate.focus();
  peers.delete('peer-1');
  hud.sync();
  assert.equal(
    doc.activeElement,
    toggleBtn,
    'coarse focus recovery must target visible toggleBtn when self actions are collapsed',
  );

  // Focus recovery on fine-pointer viewport skips hidden toggleBtn and targets flipBtn
  coarsePointer = false;
  peers.set('peer-2', {
    id: 'peer-2',
    name: 'Clara',
    x: 1.5,
    north: 0,
    floor: 0,
    camera: true,
    mic: true,
    speaking: false,
  });
  remoteStreams.set('peer-2', createFakeStream());
  hud.sync();
  const peer2Tile = strip.children.find((c) => c.dataset.peerId === 'peer-2');
  const peer2Locate = peer2Tile.children.find((c) => c.classList.contains('webcam-bubble-hit'));
  peer2Locate.focus();
  peers.delete('peer-2');
  hud.sync();
  assert.equal(
    doc.activeElement,
    flipBtn,
    'fine-pointer focus recovery must target flipBtn when toggleBtn is hidden',
  );

  // Locale refresh updates toggleBtn aria-label and title
  locale = 'ko';
  hud.refreshLocale();
  assert.equal(
    toggleBtn.getAttribute('aria-label'),
    MESSAGES_KO_WEBCAM['webcam.selfControlsToggleAria'],
  );
  assert.equal(toggleBtn.title, MESSAGES_KO_WEBCAM['webcam.selfControlsToggleAria']);
});

test('blur gate restores focus on dismiss/auto-hide/mode transitions, labels progressbar, and announces preflight once in EN and KO', async () => {
  const webcamRuntimeSource = readFileSync(
    new URL('../src/webcam-runtime.js', import.meta.url),
    'utf8',
  );
  const progressMatch = webcamRuntimeSource.match(/<div id="webcam-blur-gate-progress"[^>]*>/);
  assert.ok(progressMatch, '#webcam-blur-gate-progress must exist in src/webcam-runtime.js');
  assert.match(progressMatch[0], /role="progressbar"/);
  assert.match(progressMatch[0], /aria-labelledby="webcam-blur-gate-title"/);
  assert.match(progressMatch[0], /aria-valuemin="0"/);
  assert.match(progressMatch[0], /aria-valuemax="100"/);
  assert.doesNotMatch(
    progressMatch[0],
    /aria-valuenow=/,
    'indeterminate CSS timer progressbar must not set aria-valuenow',
  );
  const gateMatch = webcamRuntimeSource.match(/<div id="webcam-blur-gate"[^>]*>/);
  assert.ok(gateMatch, '#webcam-blur-gate must exist in src/webcam-runtime.js');
  assert.match(gateMatch[0], /role="region"/);
  assert.doesNotMatch(gateMatch[0], /aria-live=/);

  for (const [localeName, messages] of [
    ['en', MESSAGES_EN_WEBCAM],
    ['ko', MESSAGES_KO_WEBCAM],
  ]) {
    let activeMessages = messages;
    const t = (key) => activeMessages[key] ?? key;

    const doc = createFocusableDoc();
    const strip = doc.createElement('section');
    const cameraButton = doc.createElement('button');
    const blurGate = {
      root: doc.createElement('div'),
      titleEl: doc.createElement('p'),
      bodyEl: doc.createElement('p'),
      videoEl: doc.createElement('video'),
      badgeEl: doc.createElement('span'),
      progressEl: doc.createElement('div'),
      keepOffBtn: doc.createElement('button'),
      streamRawBtn: doc.createElement('button'),
      closeBtn: doc.createElement('button'),
    };
    blurGate.root.hidden = true;
    blurGate.progressEl.hidden = true;
    blurGate.streamRawBtn.hidden = true;
    blurGate.root.append(
      blurGate.titleEl,
      blurGate.closeBtn,
      blurGate.videoEl,
      blurGate.badgeEl,
      blurGate.progressEl,
      blurGate.bodyEl,
      blurGate.keepOffBtn,
      blurGate.streamRawBtn,
    );
    doc.body.append(strip, cameraButton, blurGate.root);

    let savedBlur = 'light';
    let focusWorldCalls = 0;
    const announcements = [];
    const resetKeys = [];
    let nextBlurOutcome = 'pending';
    let resolveBlurStart = null;
    let rejectBlurStart = null;

    const runtime = createWebcamRuntime({
      strip,
      cameraButton,
      blurGate,
      onRestoreFocus: () => {
        focusWorldCalls += 1;
      },
      getSelf: () => ({ id: 'self', x: 0, north: 0, floor: 0 }),
      others: new Map(),
      getVoice: () => null,
      blockedPeers: new Set(),
      isQuietMode: () => false,
      getIceServers: () => [],
      isCamerasLockedForSelf: () => false,
      getSavedWebcamBlur: () => savedBlur,
      setSavedWebcamBlur: (next) => {
        savedBlur = next;
      },
      sendCameraState: () => true,
      sendRtcSignal: () => true,
      announcer: {
        announcePolite(message, opts) {
          announcements.push({ message, opts });
          return true;
        },
        resetKey(key) {
          resetKeys.push(key);
        },
      },
      t,
      doc,
      mediaDevices: {
        async getUserMedia() {
          return createFakeStream([createFakeTrack('video')]);
        },
      },
      win: { isSecureContext: true },
      loadBlurProcessor: async () => () => ({
        start() {
          if (nextBlurOutcome === 'fail') {
            return Promise.reject(new Error('blur_init_timeout'));
          }
          return new Promise((resolve, reject) => {
            resolveBlurStart = () => resolve(createFakeStream([createFakeTrack('video')]));
            rejectBlurStart = reject;
          });
        },
        stop() {},
      }),
    });

    // 1. Entering preparing mode announces once, sets localized aria-valuetext, and does not spam on repeated ticks/locale refresh
    nextBlurOutcome = 'pending';
    const pendingToggle = runtime.toggleCamera();
    await new Promise((resolve) => setTimeout(resolve, 0));

    assert.equal(blurGate.root.hidden, false, `${localeName}: gate should show during preflight`);
    assert.equal(blurGate.root.dataset.mode, 'preparing');
    assert.equal(blurGate.progressEl.hidden, false);
    assert.equal(
      blurGate.progressEl.getAttribute('aria-valuetext'),
      messages['webcam.blurPreparing'],
      `${localeName}: progressEl must expose localized aria-valuetext while preparing`,
    );
    assert.deepEqual(announcements, [
      {
        message: messages['webcam.blurGatePreparingBody'],
        opts: { dedupeKey: 'webcam-blur-gate-preparing', forceRepeat: true },
      },
    ]);

    // Repeated state change and locale refresh must not re-announce preflight
    runtime.rtc.toggleMirrored();
    const otherMessages = localeName === 'en' ? MESSAGES_KO_WEBCAM : MESSAGES_EN_WEBCAM;
    activeMessages = otherMessages;
    runtime.refreshLocale();
    assert.equal(
      blurGate.progressEl.getAttribute('aria-valuetext'),
      otherMessages['webcam.blurPreparing'],
      `${localeName}: refreshLocale must update aria-valuetext`,
    );
    assert.equal(
      announcements.length,
      1,
      `${localeName}: repeated ticks/refreshLocale must not spam preflight announcement`,
    );
    activeMessages = messages;
    runtime.refreshLocale();

    // Auto-hide when blur preflight succeeds while focus is inside gate restores focus to cameraButton
    blurGate.keepOffBtn.focus();
    assert.equal(doc.activeElement, blurGate.keepOffBtn);
    resolveBlurStart();
    await pendingToggle;

    assert.equal(blurGate.root.hidden, true);
    assert.equal(blurGate.progressEl.hidden, true);
    assert.equal(blurGate.progressEl.getAttribute('aria-valuetext'), null);
    assert.equal(
      doc.activeElement,
      cameraButton,
      `${localeName}: auto-hide on blur success must restore focus to cameraButton`,
    );
    assert.deepEqual(resetKeys, ['webcam-blur-gate-preparing']);

    // Turn camera off before testing cancel/fallback paths
    await runtime.toggleCamera();
    announcements.length = 0;
    resetKeys.length = 0;

    // 2. Auto-hide falls back to onRestoreFocus when cameraButton is hidden
    cameraButton.hidden = true;
    const pendingToggle2 = runtime.toggleCamera();
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.equal(
      announcements.length,
      1,
      `${localeName}: subsequent preflight must announce again after resetKey`,
    );
    blurGate.closeBtn.focus();
    resolveBlurStart();
    await pendingToggle2;
    assert.equal(blurGate.root.hidden, true);
    assert.equal(focusWorldCalls, 1, `${localeName}: must fall back to onRestoreFocus`);
    cameraButton.hidden = false;
    await runtime.toggleCamera();

    // 3. Blur failure -> paused fallback removes aria-valuetext, resets preparing key, announces fallback once
    announcements.length = 0;
    resetKeys.length = 0;
    nextBlurOutcome = 'fail';
    await runtime.toggleCamera();
    assert.equal(blurGate.root.hidden, false);
    assert.equal(blurGate.root.dataset.mode, 'paused');
    assert.equal(blurGate.progressEl.hidden, true);
    assert.equal(blurGate.progressEl.getAttribute('aria-valuetext'), null);
    assert.equal(blurGate.streamRawBtn.hidden, false);
    assert.deepEqual(resetKeys, ['webcam-blur-gate-preparing']);
    assert.deepEqual(
      announcements.map((a) => ({ message: a.message, dedupeKey: a.opts?.dedupeKey })),
      [
        {
          message: messages['webcam.blurGatePreparingBody'],
          dedupeKey: 'webcam-blur-gate-preparing',
        },
        {
          message: messages['webcam.blurFallback'],
          dedupeKey: 'webcam-blur-fallback',
        },
      ],
    );

    // Clicking keepOffBtn restores focus to cameraButton
    blurGate.keepOffBtn.focus();
    announcements.length = 0;
    blurGate.keepOffBtn.dispatch('click');
    assert.equal(blurGate.root.hidden, true);
    assert.equal(doc.activeElement, cameraButton);
    assert.deepEqual(
      announcements.map((a) => a.message),
      [messages['webcam.cameraOffAnnounce']],
    );

    // Clicking closeBtn restores focus to cameraButton
    await runtime.toggleCamera();
    blurGate.closeBtn.focus();
    blurGate.closeBtn.dispatch('click');
    assert.equal(blurGate.root.hidden, true);
    assert.equal(doc.activeElement, cameraButton);

    // Mode transition from paused -> preparing while streamRawBtn is focused moves focus to keepOffBtn
    await runtime.toggleCamera();
    blurGate.streamRawBtn.focus();
    assert.equal(doc.activeElement, blurGate.streamRawBtn);
    nextBlurOutcome = 'pending';
    const retryEnable = runtime.rtc.enable();
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.equal(blurGate.root.dataset.mode, 'preparing');
    assert.equal(blurGate.streamRawBtn.hidden, true);
    assert.equal(
      doc.activeElement,
      blurGate.keepOffBtn,
      `${localeName}: hiding focused streamRawBtn during mode transition must move focus to keepOffBtn`,
    );
    rejectBlurStart(new Error('blur_init_timeout'));
    await retryEnable;

    // Clicking streamRawBtn restores focus to cameraButton and announces camera on once
    assert.equal(blurGate.root.dataset.mode, 'paused');
    blurGate.streamRawBtn.focus();
    announcements.length = 0;
    blurGate.streamRawBtn.dispatch('click');
    assert.equal(blurGate.root.hidden, true);
    assert.equal(doc.activeElement, cameraButton);
    assert.deepEqual(
      announcements.map((a) => a.message),
      [messages['webcam.cameraOnAnnounce']],
    );

    runtime.reset();
  }
});

test('expanded gallery paginates 7 desktop cameras (6 per page), clamps pageIndex when peers leave, and supports narrow 4-per-page mode', () => {
  const mockDoc = {
    createElement: (tag) => createMockElement(tag),
    createElementNS: (_ns, tag) => createMockElement(tag),
  };
  let narrow = false;
  const strip = createMockElement('section');
  const remoteStreams = new Map();
  const peers = new Map();
  for (let i = 1; i <= 7; i += 1) {
    const id = `peer-${i}`;
    peers.set(id, {
      id,
      name: `Visitor ${i}`,
      x: i * 1.1,
      north: 0,
      floor: 0,
      camera: true,
      mic: true,
      speaking: false,
    });
    remoteStreams.set(id, createFakeStream());
  }

  const t = (key, params = {}) => {
    let text = MESSAGES_EN_WEBCAM[key] ?? key;
    for (const [k, v] of Object.entries(params)) {
      text = text.replaceAll(`{${k}}`, String(v));
    }
    return text;
  };

  const hud = createWebcamBubblesHudController({
    strip,
    doc: mockDoc,
    getSelf: () => ({ id: 'self', name: 'Alma', x: 0, north: 0, floor: 0, camera: false }),
    others: peers,
    getWebcam: () => ({
      enabled: false,
      localStream: null,
      mirrored: true,
      getRemoteStreams: () => remoteStreams,
    }),
    isNarrowViewport: () => narrow,
    t,
  });

  // Compact desktop mode shows 4 remote tiles and +3 overflow chip
  const compact = hud.sync();
  assert.equal(compact.visibleRemote.length, WEBCAM_MAX_REMOTE_DESKTOP);
  assert.equal(compact.overflowCount, 3);
  const overflowBtn = strip.children.find((c) => c.classList.contains('webcam-bubble-overflow'));
  assert.equal(overflowBtn.textContent, '+3');

  // Clicking +3 expands gallery into paginated desktop grid (6 on page 1, 1 on page 2)
  overflowBtn.dispatch('click');
  assert.equal(hud.galleryExpanded, true);
  assert.equal(hud.pageIndex, 0);
  assert.equal(hud.totalPages, 2);
  const page1Tiles = strip.children.filter((c) => c.classList.contains('webcam-bubble-remote'));
  assert.equal(page1Tiles.length, WEBCAM_MAX_REMOTE_EXPANDED_DESKTOP);
  assert.deepEqual(
    page1Tiles.map((c) => c.dataset.peerId),
    ['peer-1', 'peer-2', 'peer-3', 'peer-4', 'peer-5', 'peer-6'],
  );

  const controls = strip.children.find((c) => c.classList.contains('webcam-gallery-controls'));
  const pagination = controls.children.find((c) =>
    c.classList.contains('webcam-gallery-pagination'),
  );
  const prevBtn = pagination.children.find((c) => c.classList.contains('webcam-gallery-prev'));
  const statusEl = pagination.children.find((c) =>
    c.classList.contains('webcam-gallery-page-status'),
  );
  const nextBtn = pagination.children.find((c) => c.classList.contains('webcam-gallery-next'));
  const collapseBtn = controls.children.find((c) =>
    c.classList.contains('webcam-gallery-collapse'),
  );

  assert.equal(prevBtn.disabled, true);
  assert.equal(nextBtn.disabled, false);
  assert.equal(statusEl.textContent, 'Page 1 / 2 · 7 in call');

  // Clicking Next loads page 2 with the remaining peer
  nextBtn.dispatch('click');
  assert.equal(hud.pageIndex, 1);
  assert.equal(prevBtn.disabled, false);
  assert.equal(nextBtn.disabled, true);
  assert.equal(statusEl.textContent, 'Page 2 / 2 · 7 in call');
  const page2Tiles = strip.children.filter((c) => c.classList.contains('webcam-bubble-remote'));
  assert.deepEqual(
    page2Tiles.map((c) => c.dataset.peerId),
    ['peer-7'],
  );

  // When peer-7 leaves while on page 2, pageIndex clamps back to page 0 (Page 1 / 1)
  peers.delete('peer-7');
  const clamped = hud.sync();
  assert.equal(clamped.pageIndex, 0);
  assert.equal(clamped.totalPages, 1);
  assert.equal(clamped.visibleRemote.length, 6);
  assert.equal(prevBtn.disabled, true);
  assert.equal(nextBtn.disabled, true);
  assert.equal(statusEl.textContent, 'Page 1 / 1 · 6 in call');

  // Narrow viewport (<= 768px) expanded mode shows 4 remote tiles per page
  narrow = true;
  const narrowExpanded = hud.sync();
  assert.equal(narrowExpanded.visibleRemote.length, WEBCAM_MAX_REMOTE_EXPANDED_NARROW);
  assert.equal(narrowExpanded.totalPages, 2);
  assert.equal(statusEl.textContent, 'Page 1 / 2 · 6 in call');

  // Clicking Collapse returns to compact mode (2 narrow tiles + +4 chip)
  collapseBtn.dispatch('click');
  assert.equal(hud.galleryExpanded, false);
  assert.equal(hud.pageIndex, 0);
  assert.equal(strip.dataset.expanded, 'false');
  const collapsedOverflow = strip.children.find((c) =>
    c.classList.contains('webcam-bubble-overflow'),
  );
  assert.equal(collapsedOverflow.textContent, '+4');
});

test('mixed call renders 3 camera-on and 2 camera-off voice peers with speaking rings/mic icons and zero WebRTC video PCs for audio-only peers', () => {
  const mockDoc = {
    createElement: (tag) => createMockElement(tag),
    createElementNS: (_ns, tag) => createMockElement(tag),
  };
  const strip = createMockElement('section');
  const createdPeerIds = [];
  const peers = new Map([
    [
      'cam-1',
      {
        id: 'cam-1',
        name: 'Elena',
        x: 1,
        north: 0,
        floor: 0,
        camera: true,
        mic: true,
        speaking: false,
      },
    ],
    [
      'cam-2',
      {
        id: 'cam-2',
        name: 'Mateo',
        x: 2,
        north: 0,
        floor: 0,
        camera: true,
        mic: true,
        speaking: true,
      },
    ],
    [
      'cam-3',
      {
        id: 'cam-3',
        name: 'Sofia',
        x: 3,
        north: 0,
        floor: 0,
        camera: true,
        mic: false,
        speaking: false,
      },
    ],
    [
      'audio-1',
      {
        id: 'audio-1',
        name: 'Lucia',
        x: 1.5,
        north: 0,
        floor: 0,
        camera: false,
        mic: true,
        speaking: true,
      },
    ],
    [
      'audio-2',
      {
        id: 'audio-2',
        name: 'Carlos',
        x: 2.5,
        north: 0,
        floor: 0,
        camera: false,
        mic: true,
        speaking: false,
      },
    ],
    [
      'silent-idle',
      {
        id: 'silent-idle',
        name: 'Passerby',
        x: 1,
        north: 0,
        floor: 0,
        camera: false,
        mic: false,
        speaking: false,
      },
    ],
  ]);

  const runtime = createWebcamRuntime({
    strip,
    getSelf: () => ({
      id: 'self',
      name: 'Alma',
      x: 0,
      north: 0,
      floor: 0,
      camera: false,
      mic: true,
    }),
    others: peers,
    getVoice: () => null,
    blockedPeers: new Set(),
    isQuietMode: () => false,
    getIceServers: () => [],
    isCamerasLockedForSelf: () => false,
    sendCameraState: () => true,
    sendRtcSignal: (sig) => {
      if (sig.type === 'rtc_offer') createdPeerIds.push(sig.targetId);
      return true;
    },
    announcer: { announcePolite() {} },
    t: (k) => MESSAGES_EN_WEBCAM[k] ?? k,
    doc: mockDoc,
    PeerConnection: FakeRTCPeerConnection,
  });

  runtime.bubblesHud.setGalleryExpanded(true);
  runtime.syncProximity();

  // Only the 3 camera-on peers + 2 camera-off mic-on peers appear (not silent-idle passerby)
  const tiles = strip.children.filter((c) => c.classList.contains('webcam-bubble-remote'));
  assert.equal(
    tiles.length,
    5,
    'all 5 active camera/voice participants must appear in expanded strip',
  );
  assert.deepEqual(
    tiles.map((c) => c.dataset.peerId),
    ['cam-2', 'cam-1', 'cam-3', 'audio-1', 'audio-2'],
  );

  // Audio-only tiles render data-audio-only="true", Audio only badge, speaking ring, and null video srcObject
  const luciaTile = tiles.find((c) => c.dataset.peerId === 'audio-1');
  assert.equal(luciaTile.dataset.audioOnly, 'true');
  assert.equal(luciaTile.dataset.speaking, 'true');
  const luciaBadge = luciaTile.children.find((c) =>
    c.classList.contains('webcam-bubble-audio-badge'),
  );
  assert.ok(luciaBadge);
  assert.equal(luciaBadge.hidden, false);
  assert.equal(luciaBadge.textContent, 'Audio only');
  const luciaVideo = luciaTile.children[0].children[1];
  assert.equal(luciaVideo.srcObject, null);

  const carlosTile = tiles.find((c) => c.dataset.peerId === 'audio-2');
  assert.equal(carlosTile.dataset.audioOnly, 'true');
  assert.equal(carlosTile.dataset.speaking, 'false');

  // Camera-on tiles hide the Audio only badge
  const elenaTile = tiles.find((c) => c.dataset.peerId === 'cam-1');
  assert.equal(elenaTile.dataset.audioOnly, 'false');
  const elenaBadge = elenaTile.children.find((c) =>
    c.classList.contains('webcam-bubble-audio-badge'),
  );
  assert.equal(elenaBadge.hidden, true);

  // Zero WebRTC peer connections opened for camera-off peers when local camera is off
  assert.equal(runtime.rtc.getState().peerCount, 3);
  assert.equal(createdPeerIds.includes('audio-1'), false);
  assert.equal(createdPeerIds.includes('audio-2'), false);
});

test('pinning a remote peer keeps its WebRTC stream subscribed ahead of 6 closer/speaking peers and across page turns', async () => {
  const mockDoc = {
    createElement: (tag) => createMockElement(tag),
    createElementNS: (_ns, tag) => createMockElement(tag),
  };
  const strip = createMockElement('section');
  const pcsByPeer = new Map();
  const peers = new Map();
  for (let i = 1; i <= 7; i += 1) {
    const id = `00000000-0000-4000-8000-00000000000${i}`;
    peers.set(id, {
      id,
      name: `Speaker ${i}`,
      x: i === 7 ? 10 : i * 0.8,
      north: 0,
      floor: 0,
      camera: true,
      mic: true,
      speaking: i !== 7,
    });
  }
  const pinnedId = '00000000-0000-4000-8000-000000000007';

  const runtime = createWebcamRuntime({
    strip,
    getSelf: () => ({
      id: '00000000-0000-4000-8000-000000000000',
      name: 'Alma',
      x: 0,
      north: 0,
      floor: 0,
      camera: false,
    }),
    others: peers,
    getVoice: () => null,
    blockedPeers: new Set(),
    isQuietMode: () => false,
    getIceServers: () => [],
    isCamerasLockedForSelf: () => false,
    sendCameraState: () => true,
    sendRtcSignal: (sig) => {
      if (sig.type === 'rtc_offer') pcsByPeer.set(sig.targetId, true);
      return true;
    },
    announcer: { announcePolite() {} },
    t: (k) => MESSAGES_EN_WEBCAM[k] ?? k,
    doc: mockDoc,
    PeerConnection: FakeRTCPeerConnection,
  });

  // Compact mode without pin: farthest non-speaking peer-7 is NOT subscribed
  runtime.syncProximity();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(runtime.rtc.getState().peerCount, WEBCAM_MAX_REMOTE_DESKTOP);
  assert.equal(pcsByPeer.has(pinnedId), false);

  // Pinning peer-7 immediately wires through bubblesHud -> rtc.reconcilePeers and subscribes peer-7
  runtime.bubblesHud.setPinnedPeer(pinnedId);
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(runtime.rtc.pinnedPeerId, pinnedId);
  assert.equal(
    pcsByPeer.has(pinnedId),
    true,
    'pinned peer must be subscribed ahead of 6 closer/speaking peers',
  );

  // Expanding to page 1 subscribes 6 peers (pinnedId + 5 others)
  runtime.bubblesHud.setGalleryExpanded(true);
  assert.equal(runtime.rtc.galleryExpanded, true);
  assert.equal(runtime.rtc.getState().peerCount, WEBCAM_MAX_REMOTE_EXPANDED_DESKTOP);
  assert.equal(runtime.bubblesHud.totalPages, 2);

  // Turning to page 2 keeps pinnedId subscribed + the remaining 6th unpinned peer (2 active connections total)
  const page2 = runtime.bubblesHud.nextPage();
  assert.equal(page2.pageIndex, 1);
  assert.equal(runtime.rtc.pageIndex, 1);
  assert.equal(
    page2.visibleRemote[0].id,
    pinnedId,
    'pinned tile must remain in spotlight slot on page 2',
  );
  assert.equal(page2.visibleRemote.length, 2);
  assert.equal(runtime.rtc.getState().peerCount, 2);
});

test('expanded gallery preserves keyboard focus and emits polite announcements on expand, page turns, and collapse', () => {
  const doc = createFocusableDoc();
  const strip = doc.createElement('section');
  const cameraButton = doc.createElement('button');
  doc.body.append(strip, cameraButton);

  const peers = new Map();
  for (let i = 1; i <= 7; i += 1) {
    peers.set(`peer-${i}`, {
      id: `peer-${i}`,
      name: `Visitor ${i}`,
      x: i,
      north: 0,
      floor: 0,
      camera: true,
      mic: true,
      speaking: false,
    });
  }

  const announcements = [];
  const hud = createWebcamBubblesHudController({
    strip,
    doc,
    getSelf: () => ({ id: 'self', name: 'Alma', x: 0, north: 0, floor: 0, camera: false }),
    others: peers,
    getWebcam: () => ({
      enabled: false,
      localStream: null,
      mirrored: true,
      getRemoteStreams: () => new Map(),
    }),
    fallbackTargets: [cameraButton],
    announcer: {
      announcePolite(message, opts) {
        announcements.push({ message, opts });
      },
    },
    t: (key, params = {}) => {
      let text = MESSAGES_EN_WEBCAM[key] ?? key;
      for (const [k, v] of Object.entries(params)) {
        text = text.replaceAll(`{${k}}`, String(v));
      }
      return text;
    },
  });

  hud.sync();
  const overflowBtn = strip.children.find((c) => c.classList.contains('webcam-bubble-overflow'));
  overflowBtn.focus();
  assert.equal(doc.activeElement, overflowBtn);

  // Expanding from +3 moves focus to Collapse button and announces expansion
  overflowBtn.dispatch('click');
  const controls = strip.children.find((c) => c.classList.contains('webcam-gallery-controls'));
  const pagination = controls.children.find((c) =>
    c.classList.contains('webcam-gallery-pagination'),
  );
  const prevBtn = pagination.children.find((c) => c.classList.contains('webcam-gallery-prev'));
  const nextBtn = pagination.children.find((c) => c.classList.contains('webcam-gallery-next'));
  const collapseBtn = controls.children.find((c) =>
    c.classList.contains('webcam-gallery-collapse'),
  );
  assert.equal(doc.activeElement, collapseBtn, 'expanding via +N must move focus to Collapse');
  assert.match(announcements[0].message, /Meeting gallery expanded, page 1 of 2, 7 in call/);

  // Clicking Next from focused Next button disables Next on page 2 and moves focus to Prev
  nextBtn.focus();
  nextBtn.dispatch('click');
  assert.equal(nextBtn.disabled, true);
  assert.equal(doc.activeElement, prevBtn, 'disabling Next on last page must move focus to Prev');
  assert.match(announcements[1].message, /Meeting gallery page 2 of 2/);

  // Clicking Prev from focused Prev button disables Prev on page 1 and moves focus to Next
  prevBtn.dispatch('click');
  assert.equal(prevBtn.disabled, true);
  assert.equal(doc.activeElement, nextBtn, 'disabling Prev on first page must move focus to Next');
  assert.match(announcements[2].message, /Meeting gallery page 1 of 2/);

  // Clicking Collapse from focused Collapse button restores focus to +3 overflow chip
  collapseBtn.focus();
  collapseBtn.dispatch('click');
  const restoredOverflow = strip.children.find((c) =>
    c.classList.contains('webcam-bubble-overflow'),
  );
  assert.equal(
    doc.activeElement,
    restoredOverflow,
    'collapsing gallery must restore focus to +N chip',
  );
  assert.equal(announcements[3].message, MESSAGES_EN_WEBCAM['webcam.galleryCollapsedAnnounce']);
});

test('createProximityWebcamController closes peers and ignores offers in ghost mode while preserving local camera state', async () => {
  const self = { id: 'a-self', x: 0, north: 0, floor: 0, camera: true };
  const peer = { id: 'b-peer', x: 2, north: 0, floor: 0, camera: true };
  const others = new Map([[peer.id, peer]]);
  let ghost = false;
  const signals = [];
  const createdPcs = [];
  const fakeTrack = {
    kind: 'video',
    readyState: 'live',
    stopped: false,
    stop() {
      this.stopped = true;
      this.readyState = 'ended';
    },
  };
  const fakeStream = {
    getVideoTracks: () => [fakeTrack],
    getTracks: () => [fakeTrack],
  };

  class FakePC {
    constructor() {
      this.closed = false;
      this.signalingState = 'stable';
      this.localDescription = null;
      this.remoteDescription = null;
      this.senders = [];
      createdPcs.push(this);
    }
    addTrack(track) {
      const sender = {
        track,
        getParameters: () => ({ encodings: [{}] }),
        setParameters: async () => {},
      };
      this.senders.push(sender);
      return sender;
    }
    async createOffer() {
      return { type: 'offer', sdp: 'v=0-offer' };
    }
    async createAnswer() {
      return { type: 'answer', sdp: 'v=0-answer' };
    }
    async setLocalDescription(desc) {
      this.localDescription = desc;
    }
    async setRemoteDescription(desc) {
      this.remoteDescription = desc;
    }
    close() {
      this.closed = true;
    }
  }

  const ctrl = createProximityWebcamController({
    getSelf: () => self,
    others,
    isQuietMode: () => false,
    isGhostMode: () => ghost,
    sendRtcSignal: (payload) => {
      signals.push(payload);
      return true;
    },
    mediaDevices: {
      getUserMedia: async () => fakeStream,
    },
    win: { isSecureContext: true },
    PeerConnection: FakePC,
  });

  const enabled = await ctrl.enable();
  assert.equal(enabled.ok, true);
  assert.equal(ctrl.enabled, true);
  ctrl.reconcilePeers();
  assert.equal(createdPcs.length, 1);
  assert.equal(createdPcs[0].closed, false);

  // Activating ghost mode closes active peer connections without disabling local camera.
  ghost = true;
  ctrl.reconcilePeers();
  assert.equal(createdPcs[0].closed, true);
  assert.equal(
    ctrl.enabled,
    true,
    'local camera enabled state must remain intact during ghost mode',
  );
  assert.equal(fakeTrack.stopped, false, 'local camera track must remain live during ghost mode');

  // Incoming offers while ghosted are ignored.
  const signalsBeforeOffer = signals.length;
  await ctrl.handleSignal({
    type: 'rtc_offer',
    fromId: peer.id,
    sdp: { type: 'offer', sdp: 'v=0-remote' },
  });
  assert.equal(createdPcs.length, 1, 'no new peer connection should open during ghost mode');
  assert.equal(
    signals.length,
    signalsBeforeOffer,
    'no rtc_answer should be sent during ghost mode',
  );

  // Releasing ghost mode reconnects eligible nearby peers on next reconcile.
  ghost = false;
  ctrl.reconcilePeers();
  assert.equal(createdPcs.length, 2, 'eligible nearby peer should reconnect after ghost release');
  assert.equal(createdPcs[1].closed, false);

  ctrl.disable();
});

test('HUD and WebRTC select identical visible camera peer IDs on pages 1 and 2 when an audio-only peer is pinned', async () => {
  const mockDoc = {
    createElement: (tag) => createMockElement(tag),
    createElementNS: (_ns, tag) => createMockElement(tag),
  };
  const strip = createMockElement('section');
  let narrow = false;
  const activePcs = new Map();
  class TrackingPC extends FakeRTCPeerConnection {
    close() {
      super.close();
      for (const [id, pc] of activePcs) {
        if (pc === this) activePcs.delete(id);
      }
    }
  }

  const peers = new Map();
  const audioPinnedId = '00000000-0000-4000-8000-0000000000a1';
  peers.set(audioPinnedId, {
    id: audioPinnedId,
    name: 'Mateo',
    x: 2.0,
    north: 0,
    floor: 0,
    camera: false,
    mic: true,
    speaking: true,
  });
  for (let i = 1; i <= 7; i += 1) {
    const id = `00000000-0000-4000-8000-00000000000${i}`;
    peers.set(id, {
      id,
      name: `Camera ${i}`,
      x: i * 1.0,
      north: 0,
      floor: 0,
      camera: true,
      mic: true,
      speaking: false,
    });
  }

  const selfPeer = {
    id: '00000000-0000-4000-8000-000000000000',
    name: 'Alma',
    x: 0,
    north: 0,
    floor: 0,
    camera: false,
    mic: true,
  };

  const offeredIds = new Set();
  const runtime = createWebcamRuntime({
    strip,
    getSelf: () => selfPeer,
    others: peers,
    getVoice: () => null,
    blockedPeers: new Set(),
    isQuietMode: () => false,
    getIceServers: () => [],
    isCamerasLockedForSelf: () => false,
    sendCameraState: () => true,
    sendRtcSignal: (sig) => {
      if (sig.type === 'rtc_offer') offeredIds.add(sig.targetId);
      return true;
    },
    announcer: { announcePolite() {} },
    t: (k) => MESSAGES_EN_WEBCAM[k] ?? k,
    doc: mockDoc,
    narrowWebcamQuery: {
      get matches() {
        return narrow;
      },
      addEventListener() {},
    },
    PeerConnection: TrackingPC,
  });

  // Expand gallery and pin audio-only speaker Mateo on desktop (6 max -> 1 pinned + 5 unpinned per page)
  runtime.bubblesHud.setGalleryExpanded(true);
  const page1Hud = runtime.bubblesHud.setPinnedPeer(audioPinnedId);
  await new Promise((resolve) => setTimeout(resolve, 0));

  const page1CameraIds = page1Hud.visibleRemote
    .filter((peer) => peer.camera === true)
    .map((peer) => peer.id);
  assert.equal(page1Hud.visibleRemote[0].id, audioPinnedId, 'audio-only Mateo must stay pinned');
  assert.equal(page1CameraIds.length, WEBCAM_MAX_REMOTE_EXPANDED_DESKTOP - 1);
  assert.deepEqual(
    [...offeredIds].sort(),
    [...page1CameraIds].sort(),
    'Page 1 WebRTC camera connections must match HUD visible camera peers',
  );
  assert.equal(
    offeredIds.has(audioPinnedId),
    false,
    'no WebRTC PC for audio-only peer when self cam off',
  );
  assert.equal(runtime.rtc.getState().peerCount, page1CameraIds.length);

  // Advance to Page 2: Mateo stays pinned, remaining 2 camera peers (cam-6, cam-7) must both connect
  offeredIds.clear();
  const page2Hud = runtime.bubblesHud.nextPage();
  await new Promise((resolve) => setTimeout(resolve, 0));

  const page2CameraIds = page2Hud.visibleRemote
    .filter((peer) => peer.camera === true)
    .map((peer) => peer.id);
  assert.equal(page2Hud.pageIndex, 1);
  assert.equal(page2Hud.visibleRemote[0].id, audioPinnedId, 'Mateo stays pinned on page 2');
  assert.deepEqual(page2CameraIds, [
    '00000000-0000-4000-8000-000000000006',
    '00000000-0000-4000-8000-000000000007',
  ]);
  assert.deepEqual(
    [...offeredIds].sort(),
    [...page2CameraIds].sort(),
    'Page 2 WebRTC camera connections must match HUD visible camera peers when audio-only peer is pinned',
  );
  assert.equal(runtime.rtc.getState().peerCount, page2CameraIds.length);

  // Narrow viewport (4 max -> 1 pinned + 3 unpinned per page): go back to page 0 then page 1
  narrow = true;
  runtime.bubblesHud.setPageIndex(0);
  runtime.rtc.reconcilePeers();
  await new Promise((resolve) => setTimeout(resolve, 0));

  offeredIds.clear();
  const narrowPage2Hud = runtime.bubblesHud.nextPage();
  await new Promise((resolve) => setTimeout(resolve, 0));

  const narrowPage2CameraIds = narrowPage2Hud.visibleRemote
    .filter((peer) => peer.camera === true)
    .map((peer) => peer.id);
  assert.equal(narrowPage2CameraIds.length, WEBCAM_MAX_REMOTE_EXPANDED_NARROW - 1);
  assert.deepEqual(narrowPage2CameraIds, [
    '00000000-0000-4000-8000-000000000004',
    '00000000-0000-4000-8000-000000000005',
    '00000000-0000-4000-8000-000000000006',
  ]);
  assert.equal(runtime.rtc.getState().peerCount, narrowPage2CameraIds.length);
  assert.deepEqual([...offeredIds].sort(), [...narrowPage2CameraIds].sort());
});

test('HUD and WebRTC share mic-gated speaking and name/id tiebreakers across pages when peers share equal distances', async () => {
  const mockDoc = {
    createElement: (tag) => createMockElement(tag),
    createElementNS: (_ns, tag) => createMockElement(tag),
  };
  const strip = createMockElement('section');

  // All 8 camera peers sit at exact same distance (x: 3, north: 0), with conflicting ID vs Name order
  // and a muted peer with stale speaking: true flag that must NOT outrank mic-on speakers or alphabetical peers.
  const peerList = [
    { id: '00000000-0000-4000-8000-000000000001', name: 'Zara', mic: false, speaking: true },
    { id: '00000000-0000-4000-8000-000000000002', name: 'Yago', mic: true, speaking: true },
    { id: '00000000-0000-4000-8000-000000000008', name: 'Ana', mic: true, speaking: false },
    { id: '00000000-0000-4000-8000-000000000007', name: 'Beto', mic: true, speaking: false },
    { id: '00000000-0000-4000-8000-000000000006', name: 'Clara', mic: true, speaking: false },
    { id: '00000000-0000-4000-8000-000000000005', name: 'Diego', mic: true, speaking: false },
    { id: '00000000-0000-4000-8000-000000000004', name: 'Elena', mic: true, speaking: false },
    { id: '00000000-0000-4000-8000-000000000003', name: 'Elena', mic: true, speaking: false },
  ];
  const peers = new Map();
  for (const p of peerList) {
    peers.set(p.id, { ...p, x: 3, north: 0, floor: 0, camera: true });
  }

  const offeredIds = new Set();
  const runtime = createWebcamRuntime({
    strip,
    getSelf: () => ({
      id: '00000000-0000-4000-8000-000000000000',
      name: 'Alma',
      x: 0,
      north: 0,
      floor: 0,
      camera: false,
      mic: true,
    }),
    others: peers,
    getVoice: () => null,
    blockedPeers: new Set(),
    isQuietMode: () => false,
    getIceServers: () => [],
    isCamerasLockedForSelf: () => false,
    sendCameraState: () => true,
    sendRtcSignal: (sig) => {
      if (sig.type === 'rtc_offer') offeredIds.add(sig.targetId);
      return true;
    },
    announcer: { announcePolite() {} },
    t: (k) => MESSAGES_EN_WEBCAM[k] ?? k,
    doc: mockDoc,
    PeerConnection: FakeRTCPeerConnection,
  });

  // Expected order: Yago (mic+speaking), Ana, Beto, Clara, Diego, Elena (..003), Elena (..004), Zara (mic:false)
  const page1 = runtime.bubblesHud.setGalleryExpanded(true);
  await new Promise((resolve) => setTimeout(resolve, 0));

  const expectedPage1 = [
    '00000000-0000-4000-8000-000000000002', // Yago (mic-gated speaker)
    '00000000-0000-4000-8000-000000000008', // Ana
    '00000000-0000-4000-8000-000000000007', // Beto
    '00000000-0000-4000-8000-000000000006', // Clara
    '00000000-0000-4000-8000-000000000005', // Diego
    '00000000-0000-4000-8000-000000000003', // Elena (id ..003 < ..004)
  ];
  assert.deepEqual(
    page1.visibleRemote.map((p) => p.id),
    expectedPage1,
  );
  assert.deepEqual([...offeredIds].sort(), [...expectedPage1].sort());

  offeredIds.clear();
  const page2 = runtime.bubblesHud.nextPage();
  await new Promise((resolve) => setTimeout(resolve, 0));

  const expectedPage2 = [
    '00000000-0000-4000-8000-000000000004', // Elena (..004)
    '00000000-0000-4000-8000-000000000001', // Zara (muted speaking:true must not jump to page 1)
  ];
  assert.deepEqual(
    page2.visibleRemote.map((p) => p.id),
    expectedPage2,
  );
  assert.deepEqual([...offeredIds].sort(), [...expectedPage2].sort());
});

test('webcam-bubbles.css enforces aspect-safe top-aligned scrollable grid, sticky controls, and in-tile coarse-pointer self controls', () => {
  const cssSource = readFileSync(new URL('../src/webcam-bubbles.css', import.meta.url), 'utf8');

  assert.match(
    cssSource,
    /\.webcam-bubble-strip\[data-expanded="true"\]\s*\{[^}]*align-items:\s*start;[^}]*max-height:\s*calc\(100dvh - 140px\);[^}]*overflow-y:\s*auto;/,
    'expanded gallery must align items to start, cap height to viewport, and scroll vertically',
  );
  assert.match(
    cssSource,
    /\.webcam-bubble-strip\[data-expanded="true"\]\s+\.webcam-bubble\[data-pinned="true"\]\s*\{[^}]*height:\s*auto;[^}]*aspect-ratio:\s*16 \/ 9;/,
    'pinned tile in expanded gallery must use height: auto with 16/9 aspect ratio',
  );
  assert.match(
    cssSource,
    /\.webcam-gallery-controls\s*\{[^}]*position:\s*sticky;[^}]*bottom:\s*0;/,
    'gallery pagination controls must stay sticky at bottom of scroll area',
  );

  const coarseStart = cssSource.indexOf('@media (pointer: coarse)');
  assert.ok(coarseStart > 0, 'expected @media (pointer: coarse) block in webcam-bubbles.css');
  const coarseCss = cssSource.slice(coarseStart);

  assert.doesNotMatch(
    coarseCss,
    /left:\s*calc\(100%\s*\+/,
    'coarse-pointer self controls must not be positioned outside the self tile',
  );
  assert.match(
    coarseCss,
    /\.webcam-bubble-strip\[data-expanded="true"\]\s+\.webcam-bubble-self\s*\{[^}]*overflow:\s*hidden;/,
    'expanded coarse-pointer self tile must keep overflow: hidden',
  );
  assert.match(
    coarseCss,
    /\.webcam-bubble-self\s+\.webcam-bubble-actions\s*\{[^}]*right:\s*[^;]+;[^}]*left:\s*auto;/,
    'coarse-pointer self controls must sit inside top-right bounds of the self tile',
  );
  assert.match(
    coarseCss,
    /\.webcam-bubble-action\s*\{[^}]*width:\s*var\(--touch-min\);[^}]*height:\s*var\(--touch-min\);/,
    'coarse-pointer self controls must preserve 44px touch targets',
  );
});

test('createProximityWebcamController tears down receive-only peers, ignores offers, and negotiates sendonly when hideIncomingVideo is true', async () => {
  const self = { id: 'z-self', x: 0, north: 0, floor: 0, camera: false };
  const peer = { id: 'a-peer', x: 2, north: 0, floor: 0, camera: true, mic: true, speaking: false };
  const others = new Map([[peer.id, peer]]);
  const sentSignals = [];
  const createdPcs = [];

  class TrackingRTCPeerConnection extends FakeRTCPeerConnection {
    constructor(config) {
      super(config);
      this.offerOptions = [];
      this.transceivers = [];
      createdPcs.push(this);
    }

    addTransceiver(kind, init = {}) {
      const t = { kind, direction: init.direction ?? 'sendrecv' };
      this.transceivers.push(t);
      return t;
    }

    getTransceivers() {
      return this.transceivers;
    }

    async createOffer(opts) {
      this.offerOptions.push(opts ?? null);
      return super.createOffer();
    }
  }

  const localStream = createFakeStream();
  const rtc = createProximityWebcamController({
    getSelf: () => self,
    others,
    sendCameraState: () => true,
    sendRtcSignal: (pkt) => {
      sentSignals.push(pkt);
      return true;
    },
    mediaDevices: {
      getUserMedia: async () => localStream,
    },
    PeerConnection: TrackingRTCPeerConnection,
    win: { isSecureContext: true },
  });

  // 1. Receive-only peer connects via offer and receives remote track
  await rtc.handleSignal({
    type: 'rtc_offer',
    fromId: peer.id,
    sdp: { type: 'offer', sdp: 'v=0\r\ns=remote-offer\r\n' },
  });
  assert.equal(rtc.getState().peerCount, 1);
  const initialPc = createdPcs[0];
  assert.equal(initialPc.transceivers.length, 1);
  assert.equal(initialPc.transceivers[0].direction, 'recvonly');
  const remoteStream = createFakeStream();
  initialPc.ontrack({ streams: [remoteStream] });
  assert.equal(rtc.getRemoteStreams().get(peer.id), remoteStream);

  // 2. Enabling hideIncomingVideo while camera is off tears down receive-only peer and ignores offers
  rtc.setHideIncomingVideo(true);
  assert.equal(rtc.hideIncomingVideo, true);
  assert.equal(initialPc.closed, true);
  assert.equal(rtc.getState().peerCount, 0);
  assert.equal(rtc.getRemoteStreams().size, 0);

  const signalCountBefore = sentSignals.length;
  await rtc.handleSignal({
    type: 'rtc_offer',
    fromId: peer.id,
    sdp: { type: 'offer', sdp: 'v=0\r\ns=ignored-offer\r\n' },
  });
  assert.equal(rtc.getState().peerCount, 0, 'receive-only offer must be ignored while paused');
  assert.equal(sentSignals.length, signalCountBefore, 'must not answer ignored offer');

  // 3. Turning local camera ON while paused opens sendonly connection with offerToReceiveVideo: false
  const enableRes = await rtc.enable();
  assert.equal(enableRes.ok, true);
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(rtc.getState().peerCount, 1);
  const sendOnlyPc = createdPcs[1];
  assert.equal(
    sendOnlyPc.transceivers.length,
    0,
    'must not add recvonly transceiver when local camera is sending',
  );
  assert.equal(
    sendOnlyPc.offerOptions.at(-1)?.offerToReceiveVideo,
    false,
    'outbound offer must set offerToReceiveVideo: false while incoming video is paused',
  );
  // Incoming remote track on sendonly PC must be dropped while paused
  sendOnlyPc.ontrack({ streams: [createFakeStream()] });
  assert.equal(rtc.getRemoteStreams().size, 0, 'ontrack must drop remote stream while paused');

  // 4. Turning local camera OFF while paused tears down all peers even when remote peer has camera on
  rtc.disable({ notifyServer: true });
  assert.equal(sendOnlyPc.closed, true);
  assert.equal(rtc.getState().peerCount, 0);

  // 5. One-click Resume reconciles and initiates an offer even when local peer is polite (z-self > a-peer)
  sentSignals.length = 0;
  rtc.setHideIncomingVideo(false);
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(rtc.hideIncomingVideo, false);
  assert.equal(rtc.getState().peerCount, 1);
  const resumedPc = createdPcs[2];
  assert.equal(resumedPc.transceivers[0]?.direction, 'recvonly');
  assert.equal(resumedPc.offerOptions.at(-1)?.offerToReceiveVideo, true);
  assert.ok(
    sentSignals.some((s) => s.type === 'rtc_offer' && s.targetId === peer.id),
    'resuming incoming video must initiate an offer to restore remote video',
  );
  const restoredStream = createFakeStream();
  resumedPc.ontrack({ streams: [restoredStream] });
  assert.equal(rtc.getRemoteStreams().get(peer.id), restoredStream);
});

test('webcam bubbles HUD renders audio-only tiles, paused pill with Resume, quick toggle, and preserves focus across pause/resume', () => {
  const doc = createFocusableDoc();
  const strip = doc.createElement('section');
  const cameraButton = doc.createElement('button');
  doc.body.append(strip, cameraButton);

  let locale = 'en';
  const t = (key, vars = {}) => {
    const dict = locale === 'ko' ? MESSAGES_KO_WEBCAM : MESSAGES_EN_WEBCAM;
    let text = dict[key] ?? key;
    for (const [k, v] of Object.entries(vars)) {
      text = text.replaceAll(`{${k}}`, String(v));
    }
    return text;
  };

  let hideIncomingVideo = false;
  const peer = {
    id: 'peer-1',
    name: 'Maya',
    x: 2,
    north: 0,
    floor: 0,
    camera: true,
    mic: true,
    speaking: true,
  };
  const remoteStream = createFakeStream();
  const remoteStreams = new Map([[peer.id, remoteStream]]);

  const hud = createWebcamBubblesHudController({
    strip,
    doc,
    t,
    getSelf: () => ({ id: 'self', name: 'You', x: 0, north: 0, floor: 0, camera: false }),
    others: new Map([[peer.id, peer]]),
    getWebcam: () => ({
      enabled: false,
      localStream: null,
      hideIncomingVideo,
      getRemoteStreams: () => (hideIncomingVideo ? new Map() : remoteStreams),
    }),
    onToggleHideIncomingVideo: (next) => {
      hideIncomingVideo = Boolean(next);
      hud.sync();
    },
    fallbackTargets: [cameraButton],
  });

  // Compact mode: unpaused shows video tile + quick pause toggle
  hud.sync();
  const remoteTile = strip.children.find((c) => c.dataset.peerId === 'peer-1');
  const videoEl = remoteTile.children[0].children.find((c) => c.tagName === 'VIDEO');
  assert.equal(remoteTile.dataset.audioOnly, 'false');
  assert.equal(videoEl.srcObject, remoteStream);
  const compactToggle = strip.children.find((c) =>
    c.classList.contains('webcam-bubble-incoming-toggle'),
  );
  assert.ok(compactToggle, 'compact strip must render quick pause toggle when unpaused');

  // Focusing compact pause toggle and clicking it switches to paused pill and moves focus to Resume
  compactToggle.focus();
  assert.equal(doc.activeElement, compactToggle);
  compactToggle.dispatch('click');

  assert.equal(hideIncomingVideo, true);
  assert.equal(remoteTile.dataset.audioOnly, 'true');
  assert.equal(remoteTile.dataset.speaking, 'true', 'speaking ring must stay active when paused');
  assert.equal(videoEl.srcObject, null, 'remote video srcObject must be cleared when paused');
  const compactPill = strip.children.find((c) =>
    c.classList.contains('webcam-incoming-paused-pill'),
  );
  assert.ok(compactPill, 'compact strip must show Incoming video paused pill');
  const compactResume = compactPill.children.find((c) =>
    c.classList.contains('webcam-incoming-resume-btn'),
  );
  assert.equal(
    doc.activeElement,
    compactResume,
    'clicking focused compact pause toggle must move focus to Resume button',
  );

  // Expanded gallery mode: shows paused pill in control bar and preserves focus on Resume -> Pause toggle
  hud.setGalleryExpanded(true);
  const controls = strip.children.find((c) => c.classList.contains('webcam-gallery-controls'));
  const slot = controls.children.find((c) => c.classList.contains('webcam-gallery-incoming-slot'));
  const galleryToggle = slot.children.find((c) =>
    c.classList.contains('webcam-gallery-incoming-toggle'),
  );
  const galleryPill = slot.children.find((c) =>
    c.classList.contains('webcam-incoming-paused-pill'),
  );
  const galleryResume = galleryPill.children.find((c) =>
    c.classList.contains('webcam-incoming-resume-btn'),
  );
  assert.equal(galleryPill.hidden, false);
  assert.equal(galleryToggle.hidden, true);
  assert.equal(doc.activeElement, galleryResume);

  // Locale refresh updates paused pill text to KO
  locale = 'ko';
  hud.refreshLocale();
  const pausedLabelEl = galleryPill.children.find((c) =>
    c.classList.contains('webcam-incoming-paused-label'),
  );
  assert.equal(pausedLabelEl.textContent, MESSAGES_KO_WEBCAM['webcam.incomingVideoPaused']);
  assert.equal(galleryResume.textContent, MESSAGES_KO_WEBCAM['webcam.resumeIncomingVideo']);

  // Clicking focused Resume restores video and moves focus to gallery pause toggle
  galleryResume.dispatch('click');
  assert.equal(hideIncomingVideo, false);
  assert.equal(galleryPill.hidden, true);
  assert.equal(galleryToggle.hidden, false);
  assert.equal(remoteTile.dataset.audioOnly, 'false');
  assert.equal(videoEl.srcObject, remoteStream);
  assert.equal(
    doc.activeElement,
    galleryToggle,
    'clicking focused gallery Resume button must move focus to gallery pause toggle',
  );
});

test('Settings popover #webcam-hide-incoming-video persists state and stays in sync with webcamRuntime', () => {
  const mockDoc = {
    createElement: (tag) => createMockElement(tag),
    createElementNS: (_ns, tag) => createMockElement(tag),
  };
  let savedHideIncoming = true;
  const announcements = [];
  const audioSettings = createMockElement('details');
  audioSettings.open = false;
  const hideIncomingInput = createMockElement('input');
  hideIncomingInput.checked = false;

  const runtime = createWebcamRuntime({
    strip: createMockElement('section'),
    getSelf: () => ({ id: 'self', x: 0, north: 0, floor: 0 }),
    others: new Map(),
    getVoice: () => null,
    blockedPeers: new Set(),
    isQuietMode: () => false,
    getIceServers: () => [],
    isCamerasLockedForSelf: () => false,
    getSavedWebcamHideIncomingVideo: () => savedHideIncoming,
    setSavedWebcamHideIncomingVideo: (next) => {
      savedHideIncoming = Boolean(next);
    },
    sendCameraState: () => true,
    sendRtcSignal: () => true,
    announcer: {
      announcePolite(msg) {
        announcements.push(msg);
      },
    },
    t: (k) => MESSAGES_EN_WEBCAM[k] ?? k,
    doc: mockDoc,
  });

  // Initial saved preference is applied to rtc on startup
  assert.equal(runtime.rtc.hideIncomingVideo, true);

  const elements = new Map([['webcam-hide-incoming-video', hideIncomingInput]]);
  const prevDoc = globalThis.document;
  globalThis.document = {
    getElementById: () => null,
    createElement: (tag) => createMockElement(tag),
  };
  const mockPopoverEl = createMockElement('div');
  mockPopoverEl.querySelector = () => null;
  mockPopoverEl.querySelectorAll = () => [];
  audioSettings.querySelector = () => mockPopoverEl;
  let popover;
  try {
    popover = createHudSettingsPopoverController({
      doc: globalThis.document,
      get: (id) => elements.get(id) ?? null,
      audioSettings,
      coarsePointer: { matches: false },
      cocoAudio: {
        musicVolume: 0.5,
        sfxVolume: 0.5,
        active: false,
        supportsOutputDevice: false,
      },
      getSelf: () => null,
      getWorld: () => null,
      getVoice: () => null,
      getVoiceVolume: () => 1,
      getLookSensitivity: () => 1,
      getInvertY: () => false,
      getGraphicsSettings: () => ({ preset: 'medium', bloom: true }),
      getSavedAudioProcessing: () => ({
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      }),
      getSavedMicMode: () => 'toggle',
      getActivePttKey: () => 'KeyV',
      getActivePttKeyLabel: () => 'V',
      applyPttKeySelection: () => {},
      getMusicDuckingEnabled: () => false,
      getMusicDuckingActive: () => false,
      getQuietMode: () => false,
      getLiveCaptionsEnabled: () => false,
      getCharacterShortcutsEnabled: () => true,
      getPhotoMode: () => false,
      getRespawnEnabled: () => true,
      getBackgroundAlerts: () => null,
      ensureBackgroundAlerts: async () => null,
      getWebcamRuntime: () => runtime,
      getSavedWebcamHideIncomingVideo: () => savedHideIncoming,
      setSavedWebcamHideIncomingVideo: (next) => {
        savedHideIncoming = Boolean(next);
      },
      announcer: { announcePolite() {} },
      renderMicTestUI: () => {},
      renderSpeakerStatus: () => {},
    });
  } finally {
    if (prevDoc === undefined) {
      delete globalThis.document;
    } else {
      globalThis.document = prevDoc;
    }
  }

  const unsubscribe = runtime.subscribeSettingsPreview(popover.renderWebcamPreviewState);
  assert.equal(hideIncomingInput.checked, true, 'subscriber sync must check input when paused');

  // Unchecking in Settings persists false, updates rtc, and announces resume
  hideIncomingInput.checked = false;
  hideIncomingInput.dispatch('change');
  assert.equal(savedHideIncoming, false);
  assert.equal(runtime.rtc.hideIncomingVideo, false);
  assert.equal(announcements.at(-1), MESSAGES_EN_WEBCAM['webcam.incomingVideoResumedAnnounce']);

  // Toggling via runtime (e.g., HUD quick toggle) syncs Settings checkbox back to true
  runtime.handleHideIncomingVideoChange(true);
  assert.equal(savedHideIncoming, true);
  assert.equal(hideIncomingInput.checked, true);
  assert.equal(announcements.at(-1), MESSAGES_EN_WEBCAM['webcam.incomingVideoPausedAnnounce']);

  // Opening Settings popover syncs checkbox from runtime state
  hideIncomingInput.checked = false;
  audioSettings.open = true;
  audioSettings.dispatch('toggle');
  assert.equal(hideIncomingInput.checked, true);

  unsubscribe();
});

test('remote webcam tile pin button interpolates speaker name across creation, toggle, rename, locale switch, and blank fallback', () => {
  const doc = {
    createElement: (tag) => createMockElement(tag),
    createElementNS: (_ns, tag) => createMockElement(tag),
  };
  const strip = createMockElement('div');
  const peers = new Map([
    [
      'peer-1',
      {
        id: 'peer-1',
        name: 'Elena',
        x: 2,
        north: 0,
        floor: 0,
        camera: true,
        mic: true,
        speaking: false,
      },
    ],
    [
      'peer-2',
      {
        id: 'peer-2',
        name: '  Miguel  ',
        x: 4,
        north: 0,
        floor: 0,
        camera: true,
        mic: false,
        speaking: false,
      },
    ],
    [
      'peer-blank',
      {
        id: 'peer-blank',
        name: '   ',
        x: 6,
        north: 0,
        floor: 0,
        camera: true,
        mic: false,
        speaking: false,
      },
    ],
  ]);
  const remoteStreams = new Map([
    ['peer-1', createFakeStream()],
    ['peer-2', createFakeStream()],
    ['peer-blank', createFakeStream()],
  ]);

  let locale = 'en';
  const t = (key, params) => {
    const dict = locale === 'ko' ? MESSAGES_KO_WEBCAM : MESSAGES_EN_WEBCAM;
    let text = dict[key] ?? key;
    if (params) {
      for (const [k, v] of Object.entries(params)) {
        text = text.replaceAll(`{${k}}`, String(v));
      }
    }
    return text;
  };

  const hud = createWebcamBubblesHudController({
    strip,
    doc,
    getSelf: () => ({ id: 'self', name: 'Alma', x: 0, north: 0, floor: 0, camera: false }),
    others: peers,
    getWebcam: () => ({
      enabled: false,
      localStream: null,
      mirrored: true,
      getRemoteStreams: () => remoteStreams,
    }),
    t,
  });

  // 1. Tile creation: each remote tile pin button gets a distinct named label
  hud.sync();
  const findPinBtn = (peerId) => {
    const tile = strip.children.find((c) => c.dataset.peerId === peerId);
    assert.ok(tile, `expected remote tile for ${peerId}`);
    const btn = tile.children.find((c) => c.classList.contains('webcam-bubble-pin'));
    assert.ok(btn, `expected pin button for ${peerId}`);
    return btn;
  };

  const peer1Pin = findPinBtn('peer-1');
  const peer2Pin = findPinBtn('peer-2');
  const blankPin = findPinBtn('peer-blank');

  assert.equal(peer1Pin.getAttribute('aria-label'), 'Pin Elena');
  assert.equal(peer1Pin.title, 'Pin Elena');
  assert.equal(peer1Pin.getAttribute('aria-pressed'), 'false');

  assert.equal(peer2Pin.getAttribute('aria-label'), 'Pin Miguel');
  assert.equal(peer2Pin.title, 'Pin Miguel');

  assert.equal(blankPin.getAttribute('aria-label'), 'Pin speaker');
  assert.equal(blankPin.title, 'Pin speaker');
  assert.equal(blankPin.getAttribute('aria-label').trim(), blankPin.getAttribute('aria-label'));

  // 2. Cache deduplication: unchanged sync ticks must not rewrite aria-label
  let ariaLabelWrites = 0;
  const origSetAttribute = peer1Pin.setAttribute;
  peer1Pin.setAttribute = (name, value) => {
    if (name === 'aria-label') ariaLabelWrites += 1;
    origSetAttribute(name, value);
  };
  hud.sync();
  hud.sync();
  assert.equal(ariaLabelWrites, 0, 'unchanged tiles must not rewrite pin aria-label on sync');

  // 3. Pin toggle updates aria-label, title, and aria-pressed
  peer1Pin.dispatch('click');
  assert.equal(peer1Pin.getAttribute('aria-pressed'), 'true');
  assert.equal(peer1Pin.getAttribute('aria-label'), 'Unpin Elena');
  assert.equal(peer1Pin.title, 'Unpin Elena');
  assert.equal(peer2Pin.getAttribute('aria-label'), 'Pin Miguel');
  assert.equal(ariaLabelWrites, 1);

  // 4. Peer rename updates pinned and unpinned labels on sync
  peers.get('peer-1').name = 'Sofia';
  peers.get('peer-2').name = 'Diego';
  hud.sync();
  assert.equal(peer1Pin.getAttribute('aria-label'), 'Unpin Sofia');
  assert.equal(peer1Pin.title, 'Unpin Sofia');
  assert.equal(peer2Pin.getAttribute('aria-label'), 'Pin Diego');
  assert.equal(peer2Pin.title, 'Pin Diego');

  // 5. Locale switch to Korean updates all pin/unpin and fallback labels
  locale = 'ko';
  hud.sync();
  assert.equal(peer1Pin.getAttribute('aria-label'), 'Sofia 고정 해제');
  assert.equal(peer1Pin.title, 'Sofia 고정 해제');
  assert.equal(peer2Pin.getAttribute('aria-label'), 'Diego 고정');
  assert.equal(peer2Pin.title, 'Diego 고정');
  assert.equal(blankPin.getAttribute('aria-label'), '발언자 고정');
  assert.equal(blankPin.title, '발언자 고정');

  // 6. Unpinning in Korean and pinning a missing-name peer uses Korean fallback
  peer1Pin.dispatch('click');
  assert.equal(peer1Pin.getAttribute('aria-pressed'), 'false');
  assert.equal(peer1Pin.getAttribute('aria-label'), 'Sofia 고정');
  assert.equal(peer1Pin.title, 'Sofia 고정');

  peers.get('peer-blank').name = undefined;
  blankPin.dispatch('click');
  assert.equal(blankPin.getAttribute('aria-pressed'), 'true');
  assert.equal(blankPin.getAttribute('aria-label'), '발언자 고정 해제');
  assert.equal(blankPin.title, '발언자 고정 해제');

  // 7. Switching back to English with pinned blank-name peer uses English fallback
  locale = 'en';
  hud.sync();
  assert.equal(blankPin.getAttribute('aria-label'), 'Unpin speaker');
  assert.equal(blankPin.title, 'Unpin speaker');
});
