import assert from 'node:assert/strict';
import test from 'node:test';
import {
  computeScreenShareViewerBitrate,
  DEFAULT_MEETING_ICE_SERVERS,
  MEETING_SCREEN_ICE_CANDIDATE_MAX_LENGTH,
  MEETING_SCREEN_MAX_SHARERS,
  MEETING_SCREEN_MAX_TOTAL_BITRATE_BPS,
  MEETING_SCREEN_MIN_VIEWER_BITRATE_BPS,
  MEETING_SCREEN_SDP_MAX_LENGTH,
  MEETING_SCREEN_WS_NON_SIGNAL_MAX_BYTES,
  normalizeMeetingScreenShare,
  normalizeMeetingScreenShares,
  parseIceServersConfig,
  validateMeetingScreenAction,
  validateMeetingScreenSignal,
} from '../shared/meeting.js';
import { spots } from '../shared/navigation.js';
import { getTransitVehicle, TROLLEY_SPECS } from '../shared/transit.js';
import { MEETING_SLIDE_READER_HTML as BASE_MEETING_SLIDE_READER_HTML } from '../src/hud-meeting-reader.js';
import * as screenToolModule from '../src/meeting-screen-tool.js';

const MEETING_SLIDE_READER_HTML = `${BASE_MEETING_SLIDE_READER_HTML}\n${screenToolModule.MEETING_SCREEN_BODY_HTML}`;

import {
  createPrivateZoneHudController as baseCreatePrivateZoneHudController,
  createPrivateMeetingRuntime,
  MEETING_SCREEN_ANNOUNCE_KEY,
} from '../src/hud-meeting-runtime.js';
import { setLocale } from '../src/i18n.js';

function createPrivateZoneHudController(opts = {}) {
  const controller = baseCreatePrivateZoneHudController(opts);
  const screenHud = screenToolModule.createMeetingScreenHudController({
    ...opts,
    getPresenterLockState: (zone) => controller.getPresenterLockState(zone),
    getActiveZone: () => controller.getActiveZone(),
    isScreenExpanded: () => controller.isScreenExpanded(),
  });
  controller.attachScreenHud(screenHud);
  return controller;
}

import {
  createMeetingScreenShareController,
  isScreenShareSupported,
} from '../src/meeting-screen-share.js';
import { joinRoomClient, startRoomServer } from './helpers/room-ws-harness.js';

const CONSEJO = spots.find((s) => s.id === 'meeting-consejo');
const MIRADOR = spots.find((s) => s.id === 'meeting-mirador');
const SERVER_OPTIONS = {
  maxPlayersPerIp: 24,
  maxConnectionsPerIp: 32,
  joinRateBurst: 32,
};

test('shared/meeting.js validates screen share actions, SDP/ICE signals, bitrates, and ICE config', () => {
  assert.deepEqual(validateMeetingScreenAction({ action: 'start' }), {
    ok: true,
    action: 'start',
    sessionId: null,
  });
  assert.deepEqual(validateMeetingScreenAction({ action: 'stop', sessionId: 'sess-1' }), {
    ok: true,
    action: 'stop',
    sessionId: 'sess-1',
  });
  assert.deepEqual(validateMeetingScreenAction({ action: 'watch', sessionId: 'sess-1' }), {
    ok: true,
    action: 'watch',
    sessionId: 'sess-1',
  });
  assert.deepEqual(validateMeetingScreenAction({ action: 'unwatch', sessionId: 'sess-1' }), {
    ok: true,
    action: 'unwatch',
    sessionId: 'sess-1',
  });
  assert.equal(MEETING_SCREEN_MAX_SHARERS, 4);
  assert.equal(validateMeetingScreenAction({ action: 'invalid' }).ok, false);
  assert.equal(
    validateMeetingScreenAction({ action: 'start', sessionId: 'x'.repeat(80) }).ok,
    false,
  );

  const validOffer = validateMeetingScreenSignal({
    targetId: 'peer-2',
    sessionId: 'sess-1',
    signalType: 'offer',
    sdp: { type: 'offer', sdp: 'v=0\r\no=- 123 2 IN IP4 127.0.0.1\r\n' },
  });
  assert.equal(validOffer.ok, true);
  assert.equal(validOffer.signalType, 'offer');

  // Missing/non-object SDP rejected
  assert.deepEqual(
    validateMeetingScreenSignal({
      targetId: 'peer-2',
      sessionId: 'sess-1',
      signalType: 'offer',
      sdp: null,
    }),
    { ok: false, error: 'signal_sdp_invalid' },
  );

  // Mismatched SDP type rejected
  assert.deepEqual(
    validateMeetingScreenSignal({
      targetId: 'peer-2',
      sessionId: 'sess-1',
      signalType: 'offer',
      sdp: { type: 'answer', sdp: 'v=0' },
    }),
    { ok: false, error: 'signal_sdp_type_mismatch' },
  );

  // Non-string SDP rejected with signal_sdp_size_invalid
  assert.deepEqual(
    validateMeetingScreenSignal({
      targetId: 'peer-2',
      sessionId: 'sess-1',
      signalType: 'answer',
      sdp: { type: 'answer', sdp: 123 },
    }),
    { ok: false, error: 'signal_sdp_size_invalid' },
  );

  // Oversized SDP rejected
  assert.deepEqual(
    validateMeetingScreenSignal({
      targetId: 'peer-2',
      sessionId: 'sess-1',
      signalType: 'offer',
      sdp: { type: 'offer', sdp: 'a'.repeat(MEETING_SCREEN_SDP_MAX_LENGTH + 1) },
    }),
    { ok: false, error: 'signal_sdp_size_invalid' },
  );

  // Valid ICE candidate & null end-of-candidates
  assert.deepEqual(
    validateMeetingScreenSignal({
      targetId: 'peer-2',
      sessionId: 'sess-1',
      signalType: 'ice',
      candidate: {
        candidate: 'candidate:1 1 udp 2122260223 127.0.0.1 54321 typ host',
        sdpMid: '0',
        sdpMLineIndex: 0,
      },
    }),
    {
      ok: true,
      targetId: 'peer-2',
      sessionId: 'sess-1',
      signalType: 'ice',
      candidate: {
        candidate: 'candidate:1 1 udp 2122260223 127.0.0.1 54321 typ host',
        sdpMid: '0',
        sdpMLineIndex: 0,
      },
    },
  );
  assert.deepEqual(
    validateMeetingScreenSignal({
      targetId: 'peer-2',
      sessionId: 'sess-1',
      signalType: 'ice',
      candidate: null,
    }),
    {
      ok: true,
      targetId: 'peer-2',
      sessionId: 'sess-1',
      signalType: 'ice',
      candidate: null,
    },
  );

  // Oversized ICE candidate rejected
  assert.deepEqual(
    validateMeetingScreenSignal({
      targetId: 'peer-2',
      sessionId: 'sess-1',
      signalType: 'ice',
      candidate: { candidate: 'c'.repeat(MEETING_SCREEN_ICE_CANDIDATE_MAX_LENGTH + 1) },
    }),
    { ok: false, error: 'signal_ice_size_invalid' },
  );

  // Invalid ICE candidate shape / sdpMid / sdpMLineIndex rejected
  assert.deepEqual(
    validateMeetingScreenSignal({
      targetId: 'peer-2',
      sessionId: 'sess-1',
      signalType: 'ice',
      candidate: 'bad',
    }),
    { ok: false, error: 'signal_ice_invalid' },
  );
  assert.deepEqual(
    validateMeetingScreenSignal({
      targetId: 'peer-2',
      sessionId: 'sess-1',
      signalType: 'ice',
      candidate: { candidate: 'candidate:1', sdpMid: 'm'.repeat(65) },
    }),
    { ok: false, error: 'signal_ice_invalid' },
  );
  assert.deepEqual(
    validateMeetingScreenSignal({
      targetId: 'peer-2',
      sessionId: 'sess-1',
      signalType: 'ice',
      candidate: { candidate: 'candidate:1', sdpMLineIndex: -1 },
    }),
    { ok: false, error: 'signal_ice_invalid' },
  );

  // Adaptive per-viewer bitrate scaling
  assert.equal(computeScreenShareViewerBitrate(1), MEETING_SCREEN_MAX_TOTAL_BITRATE_BPS);
  assert.equal(computeScreenShareViewerBitrate(5), 300_000);
  assert.equal(computeScreenShareViewerBitrate(12), MEETING_SCREEN_MIN_VIEWER_BITRATE_BPS);

  // ICE servers config parsing
  const defaultIce = parseIceServersConfig(null);
  assert.equal(defaultIce.length, DEFAULT_MEETING_ICE_SERVERS.length);
  const customIce = parseIceServersConfig(
    JSON.stringify([
      { urls: 'stun:stun.example.com:3478' },
      { urls: 'turn:turn.example.com:3478', username: 'u', credential: 'p' },
      { urls: 'javascript:alert(1)' },
    ]),
  );
  assert.equal(customIce.length, 2);
  assert.equal(customIce[1].username, 'u');
  assert.equal(customIce[1].credential, 'p');

  assert.equal(normalizeMeetingScreenShare(null), null);
  assert.deepEqual(
    normalizeMeetingScreenShare({
      sessionId: 's1',
      presenterId: 'p1',
      presenterName: ' Maya ',
      startedAt: 1000,
    }),
    { sessionId: 's1', presenterId: 'p1', presenterName: 'Maya', startedAt: 1000 },
  );
  assert.deepEqual(
    normalizeMeetingScreenShare([
      { sessionId: 's1', presenterId: 'p1', presenterName: ' Maya ', startedAt: 1000 },
      { sessionId: 's2', presenterId: 'p2', presenterName: 'Jordan', startedAt: 2000 },
      { sessionId: 's1', presenterId: 'p1', presenterName: 'Dup', startedAt: 3000 },
    ]),
    [
      { sessionId: 's1', presenterId: 'p1', presenterName: 'Maya', startedAt: 1000 },
      { sessionId: 's2', presenterId: 'p2', presenterName: 'Jordan', startedAt: 2000 },
    ],
  );
  assert.equal(
    normalizeMeetingScreenShares([
      { sessionId: 's1', presenterId: 'p1', presenterName: 'A', startedAt: 1 },
      { sessionId: 's2', presenterId: 'p2', presenterName: 'B', startedAt: 2 },
      { sessionId: 's3', presenterId: 'p3', presenterName: 'C', startedAt: 3 },
      { sessionId: 's4', presenterId: 'p4', presenterName: 'D', startedAt: 4 },
      { sessionId: 's5', presenterId: 'p5', presenterName: 'E', startedAt: 5 },
    ]).length,
    4,
  );
});

test('server/room.js enforces 2 KiB non-signaling limit while allowing SDP signals up to 16 KiB and scoping to meeting spot', async (t) => {
  const { origin } = await startRoomServer(t, SERVER_OPTIONS);

  const presenter = await joinRoomClient(t, origin, 'Maya', {
    roomId: 'screen-room-1',
    spotId: CONSEJO.id,
  });
  const viewer = await joinRoomClient(t, origin, 'Mateo', {
    roomId: 'screen-room-1',
    spotId: CONSEJO.id,
  });
  const outsider = await joinRoomClient(t, origin, 'Sofia', { roomId: 'screen-room-1' });

  // Oversized non-signaling chat message (> 2048 bytes) must be dropped
  presenter.send({ type: 'chat', text: 'x'.repeat(MEETING_SCREEN_WS_NON_SIGNAL_MAX_BYTES + 200) });
  await new Promise((r) => setTimeout(r, 80));
  assert.equal(
    viewer.inbox.some((m) => m.type === 'chat'),
    false,
    'Oversized non-signaling message must not be broadcast',
  );

  // Presenter starts screen share in meeting-consejo (decoupled from meeting_presenter slide lock)
  presenter.send({ type: 'meeting_screen', action: 'start', spotId: CONSEJO.id });
  const presenterStart = await presenter.nextPacket(
    (m) => m.type === 'meeting_screen' && m.action === 'start',
  );
  const viewerStart = await viewer.nextPacket(
    (m) => m.type === 'meeting_screen' && m.action === 'start',
  );

  assert.equal(presenterStart.spotId, CONSEJO.id);
  assert.equal(presenterStart.screen.presenterId, presenter.id);
  assert.deepEqual(presenterStart.viewerIds, [viewer.id]);
  assert.equal(viewerStart.screen.sessionId, presenterStart.screen.sessionId);
  await viewer.expectNone((m) => m.type === 'meeting_presenter', 80);

  // Outsider outside the meeting spot must NOT receive meeting_screen start
  await new Promise((r) => setTimeout(r, 80));
  assert.equal(
    outsider.inbox.some((m) => m.type === 'meeting_screen' || m.type === 'meeting_screen_signal'),
    false,
    'Outsider outside meeting spot must not receive screen share messages',
  );

  // Large SDP offer (> 2048 bytes, < 16384 bytes) is relayed to viewer inside same spot
  const largeSdp = `v=0\r\n${'a=fmtp:96 x-test=1234567890\r\n'.repeat(160)}`;
  assert.ok(Buffer.byteLength(largeSdp, 'utf8') > MEETING_SCREEN_WS_NON_SIGNAL_MAX_BYTES);
  presenter.send({
    type: 'meeting_screen_signal',
    spotId: CONSEJO.id,
    sessionId: presenterStart.screen.sessionId,
    targetId: viewer.id,
    signalType: 'offer',
    sdp: { type: 'offer', sdp: largeSdp },
  });
  const relayedOffer = await viewer.nextPacket('meeting_screen_signal');
  assert.equal(relayedOffer.fromId, presenter.id);
  assert.equal(relayedOffer.signalType, 'offer');
  assert.equal(relayedOffer.sdp.sdp, largeSdp);

  // Viewer sends answer back to presenter
  viewer.send({
    type: 'meeting_screen_signal',
    spotId: CONSEJO.id,
    sessionId: presenterStart.screen.sessionId,
    targetId: presenter.id,
    signalType: 'answer',
    sdp: { type: 'answer', sdp: 'v=0\r\n' },
  });
  const relayedAnswer = await presenter.nextPacket('meeting_screen_signal');
  assert.equal(relayedAnswer.fromId, viewer.id);
  assert.equal(relayedAnswer.signalType, 'answer');

  // Signaling targeting outsider outside spot is dropped
  presenter.send({
    type: 'meeting_screen_signal',
    spotId: CONSEJO.id,
    sessionId: presenterStart.screen.sessionId,
    targetId: outsider.id,
    signalType: 'offer',
    sdp: { type: 'offer', sdp: 'v=0\r\n' },
  });
  await new Promise((r) => setTimeout(r, 80));
  assert.equal(
    outsider.inbox.some((m) => m.type === 'meeting_screen_signal'),
    false,
    'Outsider must never receive WebRTC signals for a spot they are not in',
  );
});

test('server/room.js handles late joiners, viewer exit, host force-stop, presenter AFK/teleport/disconnect teardown, and rate limits', async (t) => {
  const { origin } = await startRoomServer(t, {
    ...SERVER_OPTIONS,
    meetingScreenControlBurst: 3,
    meetingScreenControlIntervalMs: 5000,
    meetingScreenSignalBurst: 2,
    meetingScreenSignalIntervalMs: 5000,
  });

  // First peer in custom room is host
  const host = await joinRoomClient(t, origin, 'Host', {
    roomId: 'screen-room-2',
    spotId: CONSEJO.id,
  });
  const presenter = await joinRoomClient(t, origin, 'Presenter', {
    roomId: 'screen-room-2',
    spotId: CONSEJO.id,
  });
  const lateJoiner = await joinRoomClient(t, origin, 'LateJoiner', { roomId: 'screen-room-2' });

  // Presenter starts sharing
  presenter.send({ type: 'meeting_screen', action: 'start', spotId: CONSEJO.id });
  const startAck = await presenter.nextPacket(
    (m) => m.type === 'meeting_screen' && m.action === 'start',
  );
  await host.nextPacket((m) => m.type === 'meeting_screen' && m.action === 'start');

  // Late joiner teleports into meeting-consejo -> receives start, presenter receives viewer_joined
  lateJoiner.send({ type: 'teleport', targetType: 'spot', spotId: CONSEJO.id });
  await lateJoiner.nextPacket('teleport');
  const lateStart = await lateJoiner.nextPacket(
    (m) => m.type === 'meeting_screen' && m.action === 'start',
  );
  assert.equal(lateStart.screen.sessionId, startAck.screen.sessionId);
  const joinedNotice = await presenter.nextPacket(
    (m) => m.type === 'meeting_screen' && m.action === 'viewer_joined',
  );
  assert.equal(joinedNotice.viewerId, lateJoiner.id);

  // Signaling rate limit allows burst=2 then drops 3rd ICE message
  for (let i = 0; i < 3; i += 1) {
    presenter.send({
      type: 'meeting_screen_signal',
      spotId: CONSEJO.id,
      sessionId: startAck.screen.sessionId,
      targetId: lateJoiner.id,
      signalType: 'ice',
      candidate: { candidate: `candidate:${i}`, sdpMid: '0', sdpMLineIndex: 0 },
    });
  }
  const ice0 = await lateJoiner.nextPacket('meeting_screen_signal');
  const ice1 = await lateJoiner.nextPacket('meeting_screen_signal');
  assert.equal(ice0.candidate.candidate, 'candidate:0');
  assert.equal(ice1.candidate.candidate, 'candidate:1');
  await new Promise((r) => setTimeout(r, 80));
  assert.equal(
    lateJoiner.inbox.some((m) => m.type === 'meeting_screen_signal'),
    false,
    '3rd signal beyond burst must be rate-limited',
  );

  // Host force-stops presenter's share -> everyone gets stop
  host.send({
    type: 'meeting_screen',
    action: 'stop',
    spotId: CONSEJO.id,
    sessionId: startAck.screen.sessionId,
  });
  const hostStoppedPresenter = await presenter.nextPacket(
    (m) => m.type === 'meeting_screen' && m.action === 'stop',
  );
  const hostStoppedLate = await lateJoiner.nextPacket(
    (m) => m.type === 'meeting_screen' && m.action === 'stop',
  );
  assert.equal(hostStoppedPresenter.reason, 'host_stopped');
  assert.equal(hostStoppedLate.reason, 'host_stopped');

  // Presenter restarts, then goes AFK -> share stops automatically
  presenter.send({ type: 'meeting_screen', action: 'start', spotId: CONSEJO.id });
  await presenter.nextPacket((m) => m.type === 'meeting_screen' && m.action === 'start');
  await host.nextPacket((m) => m.type === 'meeting_screen' && m.action === 'start');

  presenter.send({ type: 'status', afk: true });
  const afkStop = await host.nextPacket((m) => m.type === 'meeting_screen' && m.action === 'stop');
  assert.equal(afkStop.spotId, CONSEJO.id);

  // Un-AFK, start again, then teleport to MIRADOR -> share stops cleanly
  presenter.send({ type: 'status', afk: false });
  await presenter.nextPacket(
    (m) => m.type === 'status' && m.id === presenter.id && m.afk === false,
  );
  presenter.send({ type: 'meeting_screen', action: 'start', spotId: CONSEJO.id });
  await presenter.nextPacket((m) => m.type === 'meeting_screen' && m.action === 'start');
  await host.nextPacket((m) => m.type === 'meeting_screen' && m.action === 'start');

  presenter.send({ type: 'teleport', targetType: 'spot', spotId: MIRADOR.id });
  const teleportStop = await host.nextPacket(
    (m) => m.type === 'meeting_screen' && m.action === 'stop',
  );
  assert.equal(teleportStop.reason, 'presenter_unavailable');
});

test('isScreenShareSupported enforces HTTPS or loopback origin and meeting-screen-share controller handles capture, bitrate cap, ended track, and ICE failure', async () => {
  // Plain HTTP LAN origin is rejected
  assert.deepEqual(
    isScreenShareSupported(
      { isSecureContext: false, location: { hostname: '192.168.1.42' } },
      { mediaDevices: { getDisplayMedia: async () => ({}) } },
    ),
    { supported: false, reason: 'insecure_origin' },
  );
  // Loopback HTTP is allowed
  assert.deepEqual(
    isScreenShareSupported(
      { isSecureContext: false, location: { hostname: '127.0.0.1' } },
      { mediaDevices: { getDisplayMedia: async () => ({}) } },
    ),
    { supported: true, reason: 'ok' },
  );

  // Mock RTCPeerConnection & MediaStream
  const sentActions = [];
  const sentSignals = [];
  const createdPcs = [];
  let trackStopped = false;
  const mockTrack = {
    kind: 'video',
    onended: null,
    getSettings: () => ({ frameRate: 30 }),
    stop() {
      trackStopped = true;
    },
  };
  const mockStream = {
    getVideoTracks: () => [mockTrack],
    getTracks: () => [mockTrack],
  };

  class MockRTCPeerConnection {
    constructor(config) {
      this.config = config;
      this.localDescription = null;
      this.remoteDescription = null;
      this.iceConnectionState = 'new';
      this.connectionState = 'new';
      this.senderParams = { encodings: [{}] };
      this.closed = false;
      createdPcs.push(this);
    }
    addTrack() {
      return {
        getParameters: () => this.senderParams,
        setParameters: async (params) => {
          this.senderParams = params;
        },
      };
    }
    async createOffer() {
      return { type: 'offer', sdp: 'v=0\r\nmock-offer' };
    }
    async createAnswer() {
      return { type: 'answer', sdp: 'v=0\r\nmock-answer' };
    }
    async setLocalDescription(desc) {
      this.localDescription = desc;
    }
    async setRemoteDescription(desc) {
      this.remoteDescription = desc;
    }
    async addIceCandidate() {}
    close() {
      this.closed = true;
    }
  }

  const presenterCtrl = createMeetingScreenShareController({
    getSelfId: () => 'p1',
    getActiveZoneId: () => CONSEJO.id,
    sendScreenAction: (spotId, payload) => {
      sentActions.push({ spotId, payload });
      return true;
    },
    sendScreenSignal: (spotId, payload) => {
      sentSignals.push({ spotId, payload });
      return true;
    },
    mediaDevices: {
      getDisplayMedia: async () => mockStream,
    },
    PeerConnection: MockRTCPeerConnection,
    win: { isSecureContext: true, location: { hostname: 'coco.example.com' } },
    nav: { mediaDevices: { getDisplayMedia: async () => mockStream } },
    setIntervalFn: () => 1,
    clearIntervalFn: () => {},
  });

  const startRes = await presenterCtrl.startShare(CONSEJO.id);
  assert.equal(startRes.ok, true);
  assert.equal(sentActions[0].payload.action, 'start');

  // Server confirms start with 2 viewers
  presenterCtrl.handleScreenPacket({
    type: 'meeting_screen',
    action: 'start',
    spotId: CONSEJO.id,
    screen: { sessionId: 'sess-99', presenterId: 'p1', presenterName: 'Maya', startedAt: 1000 },
    viewerIds: ['v1', 'v2'],
  });
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(createdPcs.length, 2);
  assert.equal(
    createdPcs[0].senderParams.encodings[0].maxBitrate,
    computeScreenShareViewerBitrate(2),
  );
  assert.equal(sentSignals.filter((s) => s.payload.signalType === 'offer').length, 2);

  // Browser stop-sharing bar triggers track.onended -> closes PCs & emits stop
  mockTrack.onended();
  assert.equal(trackStopped, true);
  assert.equal(createdPcs[0].closed, true);
  assert.equal(createdPcs[1].closed, true);
  assert.equal(sentActions.at(-1).payload.action, 'stop');
  assert.equal(presenterCtrl.getState().role, 'idle');

  // Viewer ICE failure produces clear failed state instead of infinite spinner
  const viewerPcs = [];
  class ViewerMockPC extends MockRTCPeerConnection {
    constructor(config) {
      super(config);
      viewerPcs.push(this);
    }
  }
  const viewerCtrl = createMeetingScreenShareController({
    getSelfId: () => 'v1',
    getActiveZoneId: () => CONSEJO.id,
    sendScreenAction: () => true,
    sendScreenSignal: () => true,
    PeerConnection: ViewerMockPC,
    win: { isSecureContext: true, location: { hostname: 'coco.example.com' } },
    nav: { mediaDevices: { getDisplayMedia: async () => mockStream } },
    setIntervalFn: () => 1,
    clearIntervalFn: () => {},
  });
  viewerCtrl.handleScreenPacket({
    type: 'meeting_screen',
    action: 'start',
    spotId: CONSEJO.id,
    screen: { sessionId: 'sess-99', presenterId: 'p1', presenterName: 'Maya', startedAt: 1000 },
  });
  assert.equal(viewerCtrl.getState().status, 'connecting');
  viewerCtrl.handleSignalPacket({
    type: 'meeting_screen_signal',
    spotId: CONSEJO.id,
    sessionId: 'sess-99',
    fromId: 'p1',
    signalType: 'offer',
    sdp: { type: 'offer', sdp: 'v=0\r\n' },
  });
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(viewerPcs.length, 1);
  viewerPcs[0].iceConnectionState = 'failed';
  viewerPcs[0].oniceconnectionstatechange();
  assert.equal(viewerCtrl.getState().status, 'failed');
  assert.equal(viewerCtrl.getState().errorReason, 'ice_failed');
});

test('MEETING_SLIDE_READER_HTML exposes Screen tab, 16:9 video stage, and share/stop/audio/fullscreen/PiP controls', () => {
  assert.match(MEETING_SLIDE_READER_HTML, /id="meeting-screen-toggle"[^>]*role="tab"/);
  assert.match(MEETING_SLIDE_READER_HTML, /id="meeting-screen-body"[^>]*role="tabpanel"/);
  assert.match(MEETING_SLIDE_READER_HTML, /id="meeting-screen-switcher"/);
  assert.match(MEETING_SLIDE_READER_HTML, /id="meeting-screen-sharer-tabs"[^>]*role="tablist"/);
  assert.match(MEETING_SLIDE_READER_HTML, /id="meeting-screen-switcher-hint"/);
  assert.match(MEETING_SLIDE_READER_HTML, /<video[^>]*id="meeting-screen-video"/);
  assert.match(MEETING_SLIDE_READER_HTML, /id="meeting-screen-share-btn"/);
  assert.match(MEETING_SLIDE_READER_HTML, /id="meeting-screen-overlay-reconnect-btn"/);
  assert.match(MEETING_SLIDE_READER_HTML, /id="meeting-screen-reconnect-btn"/);
  assert.match(MEETING_SLIDE_READER_HTML, /id="meeting-screen-audio-toggle"[^>]*type="checkbox"/);
  assert.match(MEETING_SLIDE_READER_HTML, /id="meeting-screen-stop-btn"/);
  assert.match(MEETING_SLIDE_READER_HTML, /id="meeting-screen-force-stop-btn"/);
  assert.match(MEETING_SLIDE_READER_HTML, /id="meeting-screen-audio-controls"/);
  assert.match(MEETING_SLIDE_READER_HTML, /id="meeting-screen-audio-mute-btn"/);
  assert.match(MEETING_SLIDE_READER_HTML, /id="meeting-screen-audio-status"/);
  assert.match(MEETING_SLIDE_READER_HTML, /id="meeting-screen-audio-volume"[^>]*type="range"/);
  assert.match(MEETING_SLIDE_READER_HTML, /id="meeting-screen-autoplay-prompt"/);
  assert.match(MEETING_SLIDE_READER_HTML, /id="meeting-screen-unmute-btn"/);
  assert.match(MEETING_SLIDE_READER_HTML, /id="meeting-screen-fullscreen-btn"/);
  assert.match(MEETING_SLIDE_READER_HTML, /id="meeting-screen-pip-btn"/);
});

test('server/room.js evicts blocked viewers from active meeting screen shares in both directions and filters welcome payloads', async (t) => {
  const { origin } = await startRoomServer(t, SERVER_OPTIONS);

  const presenter = await joinRoomClient(t, origin, 'Presenter', {
    roomId: 'screen-block-room',
    spotId: CONSEJO.id,
  });
  const viewerA = await joinRoomClient(t, origin, 'ViewerA', {
    roomId: 'screen-block-room',
    spotId: CONSEJO.id,
  });
  const viewerB = await joinRoomClient(t, origin, 'ViewerB', {
    roomId: 'screen-block-room',
    spotId: CONSEJO.id,
  });
  const unblockedViewer = await joinRoomClient(t, origin, 'UnblockedViewer', {
    roomId: 'screen-block-room',
    spotId: CONSEJO.id,
  });
  const outsider = await joinRoomClient(t, origin, 'Outsider', {
    roomId: 'screen-block-room',
  });

  // Presenter starts screen share in meeting-consejo
  presenter.send({ type: 'meeting_screen', action: 'start', spotId: CONSEJO.id });
  const presenterStart = await presenter.nextPacket(
    (m) => m.type === 'meeting_screen' && m.action === 'start',
  );
  const sessionId = presenterStart.screen.sessionId;
  await viewerA.nextPacket((m) => m.type === 'meeting_screen' && m.action === 'start');
  await viewerB.nextPacket((m) => m.type === 'meeting_screen' && m.action === 'start');
  await unblockedViewer.nextPacket((m) => m.type === 'meeting_screen' && m.action === 'start');

  // Blocking an uninvolved peer (outsider not watching) is a no-op for active screen shares
  presenter.send({ type: 'block_peer', targetId: outsider.id, blocked: true });
  await presenter.nextPacket((m) => m.type === 'block_peer' && m.targetId === outsider.id);
  await presenter.expectNone((m) => m.type === 'meeting_screen' && m.action === 'viewer_left', 80);
  await outsider.expectNone((m) => m.type === 'meeting_screen', 80);

  // Direction 1: Presenter blocks ViewerA -> immediate viewer_left to presenter, stop to viewerA
  presenter.send({ type: 'block_peer', targetId: viewerA.id, blocked: true });
  await presenter.nextPacket((m) => m.type === 'block_peer' && m.targetId === viewerA.id);
  const viewerALeft = await presenter.nextPacket(
    (m) => m.type === 'meeting_screen' && m.action === 'viewer_left' && m.viewerId === viewerA.id,
  );
  const viewerAStop = await viewerA.nextPacket(
    (m) => m.type === 'meeting_screen' && m.action === 'stop',
  );
  assert.equal(viewerALeft.spotId, CONSEJO.id);
  assert.equal(viewerALeft.sessionId, sessionId);
  assert.equal(viewerAStop.spotId, CONSEJO.id);
  assert.equal(viewerAStop.sessionId, sessionId);
  assert.equal(viewerAStop.presenterId, presenter.id);
  assert.equal(viewerAStop.reason, 'blocked');

  // Unblocked viewer is unaffected
  await unblockedViewer.expectNone((m) => m.type === 'meeting_screen' && m.action === 'stop', 80);

  // ViewerA disconnecting and resuming in CONSEJO must not hydrate the blocked presenter's screen in welcome
  const viewerAResumeToken = viewerA.welcome.resumeToken;
  await viewerA.close(false);
  const viewerAResumed = await joinRoomClient(t, origin, 'ViewerA', {
    roomId: 'screen-block-room',
    resumeToken: viewerAResumeToken,
  });
  assert.equal(
    viewerAResumed.welcome.meetingScreens?.[CONSEJO.id] ?? null,
    null,
    'Blocked viewer must not receive active meeting screen in welcome payload',
  );

  // Teleporting ViewerA out of meeting-consejo emits no duplicate viewer_left or stop
  viewerAResumed.send({ type: 'teleport', targetType: 'spot', spotId: MIRADOR.id });
  await viewerAResumed.nextPacket('teleport');
  await presenter.expectNone(
    (m) => m.type === 'meeting_screen' && m.action === 'viewer_left' && m.viewerId === viewerA.id,
    80,
  );
  await viewerAResumed.expectNone((m) => m.type === 'meeting_screen' && m.action === 'stop', 80);

  // Direction 2: ViewerB blocks Presenter -> immediate viewer_left to presenter, stop to viewerB
  viewerB.send({ type: 'block_peer', targetId: presenter.id, blocked: true });
  await viewerB.nextPacket((m) => m.type === 'block_peer' && m.targetId === presenter.id);
  const viewerBLeft = await presenter.nextPacket(
    (m) => m.type === 'meeting_screen' && m.action === 'viewer_left' && m.viewerId === viewerB.id,
  );
  const viewerBStop = await viewerB.nextPacket(
    (m) => m.type === 'meeting_screen' && m.action === 'stop',
  );
  assert.equal(viewerBLeft.spotId, CONSEJO.id);
  assert.equal(viewerBLeft.sessionId, sessionId);
  assert.equal(viewerBStop.spotId, CONSEJO.id);
  assert.equal(viewerBStop.sessionId, sessionId);
  assert.equal(viewerBStop.presenterId, presenter.id);
  assert.equal(viewerBStop.reason, 'blocked');

  // ViewerB resuming in CONSEJO while blocking presenter must not receive active screen in welcome
  const viewerBResumeToken = viewerB.welcome.resumeToken;
  await viewerB.close(false);
  const viewerBResumed = await joinRoomClient(t, origin, 'ViewerB', {
    roomId: 'screen-block-room',
    resumeToken: viewerBResumeToken,
  });
  assert.equal(
    viewerBResumed.welcome.meetingScreens?.[CONSEJO.id] ?? null,
    null,
    'Peer who blocked presenter must not receive active meeting screen in welcome payload',
  );

  // Teleporting ViewerB out of meeting-consejo emits no duplicate viewer_left or stop
  viewerBResumed.send({ type: 'teleport', targetType: 'spot', spotId: MIRADOR.id });
  await viewerBResumed.nextPacket('teleport');
  await presenter.expectNone(
    (m) => m.type === 'meeting_screen' && m.action === 'viewer_left' && m.viewerId === viewerB.id,
    80,
  );
  await viewerBResumed.expectNone((m) => m.type === 'meeting_screen' && m.action === 'stop', 80);

  // Unblocking does not silently force-start a stream
  viewerBResumed.send({ type: 'block_peer', targetId: presenter.id, blocked: false });
  await viewerBResumed.nextPacket((m) => m.type === 'block_peer' && m.targetId === presenter.id);
  await viewerBResumed.expectNone((m) => m.type === 'meeting_screen' && m.action === 'start', 80);

  // Unblocked viewer still receives WebRTC signaling from presenter
  presenter.send({
    type: 'meeting_screen_signal',
    spotId: CONSEJO.id,
    sessionId,
    targetId: unblockedViewer.id,
    signalType: 'ice',
    candidate: { candidate: 'candidate:ok', sdpMid: '0', sdpMLineIndex: 0 },
  });
  const unblockedIce = await unblockedViewer.nextPacket('meeting_screen_signal');
  assert.equal(unblockedIce.fromId, presenter.id);
  assert.equal(unblockedIce.candidate.candidate, 'candidate:ok');
});

test('createMeetingScreenShareController.handlePeerBlocked tears down presenter and viewer RTCPeerConnections', async () => {
  const createdPcs = [];
  const mockTrack = {
    kind: 'video',
    onended: null,
    getSettings: () => ({ frameRate: 30 }),
    stop() {},
  };
  const mockStream = {
    getVideoTracks: () => [mockTrack],
    getTracks: () => [mockTrack],
  };

  class BlockMockPC {
    constructor(config) {
      this.config = config;
      this.localDescription = null;
      this.remoteDescription = null;
      this.iceConnectionState = 'connected';
      this.connectionState = 'connected';
      this.senderParams = { encodings: [{}] };
      this.closed = false;
      createdPcs.push(this);
    }
    addTrack() {
      return {
        getParameters: () => this.senderParams,
        setParameters: async (params) => {
          this.senderParams = params;
        },
      };
    }
    async createOffer() {
      return { type: 'offer', sdp: 'v=0\r\nmock-offer' };
    }
    async createAnswer() {
      return { type: 'answer', sdp: 'v=0\r\nmock-answer' };
    }
    async setLocalDescription(desc) {
      this.localDescription = desc;
    }
    async setRemoteDescription(desc) {
      this.remoteDescription = desc;
    }
    async addIceCandidate() {}
    close() {
      this.closed = true;
    }
  }

  // Presenter role: closes only blocked viewer's PC, rebalances remaining viewer bitrate, emits state
  const presenterStates = [];
  const presenterCtrl = createMeetingScreenShareController({
    getSelfId: () => 'p1',
    getActiveZoneId: () => CONSEJO.id,
    sendScreenAction: () => true,
    sendScreenSignal: () => true,
    onStateChange: (state) => presenterStates.push(state),
    mediaDevices: { getDisplayMedia: async () => mockStream },
    PeerConnection: BlockMockPC,
    win: { isSecureContext: true, location: { hostname: 'coco.example.com' } },
    nav: { mediaDevices: { getDisplayMedia: async () => mockStream } },
    setIntervalFn: () => 1,
    clearIntervalFn: () => {},
  });

  await presenterCtrl.startShare(CONSEJO.id);
  presenterCtrl.handleScreenPacket({
    type: 'meeting_screen',
    action: 'start',
    spotId: CONSEJO.id,
    screen: { sessionId: 'sess-blk', presenterId: 'p1', presenterName: 'Maya', startedAt: 1000 },
    viewerIds: ['v1', 'v2'],
  });
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(createdPcs.length, 2);
  assert.equal(presenterCtrl.getState().viewerCount, 2);

  // Blocking an unknown peer is a no-op
  assert.equal(presenterCtrl.handlePeerBlocked('unknown-peer'), false);
  assert.equal(createdPcs[0].closed, false);
  assert.equal(createdPcs[1].closed, false);

  // Blocking v1 closes only v1's PC, rebalances v2 to single-viewer bitrate, and updates viewerCount
  const stateCountBefore = presenterStates.length;
  assert.equal(presenterCtrl.handlePeerBlocked('v1'), true);
  assert.equal(createdPcs[0].closed, true);
  assert.equal(createdPcs[1].closed, false);
  assert.equal(presenterCtrl.getState().viewerCount, 1);
  assert.equal(
    createdPcs[1].senderParams.encodings[0].maxBitrate,
    computeScreenShareViewerBitrate(1),
  );
  assert.ok(presenterStates.length > stateCountBefore);

  // Re-blocking v1 is idempotent
  assert.equal(presenterCtrl.handlePeerBlocked('v1'), false);

  // Viewer role: blocking presenter closes PC and resets to idle without emitting stop
  const viewerActions = [];
  const viewerStates = [];
  const viewerPcs = [];
  class ViewerBlockPC extends BlockMockPC {
    constructor(config) {
      super(config);
      viewerPcs.push(this);
    }
  }
  const viewerCtrl = createMeetingScreenShareController({
    getSelfId: () => 'v1',
    getActiveZoneId: () => CONSEJO.id,
    sendScreenAction: (spotId, payload) => {
      viewerActions.push({ spotId, payload });
      return true;
    },
    sendScreenSignal: () => true,
    onStateChange: (state) => viewerStates.push(state),
    PeerConnection: ViewerBlockPC,
    win: { isSecureContext: true, location: { hostname: 'coco.example.com' } },
    nav: { mediaDevices: { getDisplayMedia: async () => mockStream } },
    setIntervalFn: () => 1,
    clearIntervalFn: () => {},
  });

  viewerCtrl.handleScreenPacket({
    type: 'meeting_screen',
    action: 'start',
    spotId: CONSEJO.id,
    screen: { sessionId: 'sess-blk', presenterId: 'p1', presenterName: 'Maya', startedAt: 1000 },
  });
  viewerCtrl.handleSignalPacket({
    type: 'meeting_screen_signal',
    spotId: CONSEJO.id,
    sessionId: 'sess-blk',
    fromId: 'p1',
    signalType: 'offer',
    sdp: { type: 'offer', sdp: 'v=0\r\n' },
  });
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(viewerPcs.length, 1);
  assert.equal(viewerPcs[0].closed, false);

  // Blocking a non-presenter peer is a no-op for the viewer
  assert.equal(viewerCtrl.handlePeerBlocked('v2'), false);
  assert.equal(viewerPcs[0].closed, false);
  assert.equal(viewerCtrl.getState().role, 'viewer');

  // Blocking the presenter tears down the viewer PC and resets state without sending stop
  const viewerStateCountBefore = viewerStates.length;
  assert.equal(viewerCtrl.handlePeerBlocked('p1'), true);
  assert.equal(viewerPcs[0].closed, true);
  assert.equal(viewerCtrl.getState().role, 'idle');
  assert.equal(viewerCtrl.getState().status, 'idle');
  assert.equal(viewerCtrl.getState().stream, null);
  assert.equal(viewerActions.length, 0);
  assert.ok(viewerStates.length > viewerStateCountBefore);
});

test('meeting-screen-share controller captures optional audio, attaches both tracks while capping only video bitrate, merges viewer ontrack tracks, and stops all tracks on exit', async () => {
  const displayMediaCalls = [];
  const createdPcs = [];
  let videoStopped = false;
  let audioStopped = false;

  const videoTrack = {
    id: 'vid-1',
    kind: 'video',
    readyState: 'live',
    onended: null,
    getSettings: () => ({ frameRate: 30 }),
    stop() {
      videoStopped = true;
      this.readyState = 'ended';
    },
  };
  const audioTrack = {
    id: 'aud-1',
    kind: 'audio',
    readyState: 'live',
    onended: null,
    stop() {
      audioStopped = true;
      this.readyState = 'ended';
    },
  };
  const dualStream = {
    getVideoTracks: () => [videoTrack],
    getAudioTracks: () => [audioTrack],
    getTracks: () => [videoTrack, audioTrack],
  };

  class AudioAwareMockPC {
    constructor(config) {
      this.config = config;
      this.addedTracks = [];
      this.senders = [];
      this.localDescription = null;
      this.remoteDescription = null;
      this.iceConnectionState = 'connected';
      this.connectionState = 'connected';
      this.closed = false;
      createdPcs.push(this);
    }
    addTrack(track, stream) {
      this.addedTracks.push({ track, stream });
      const sender = {
        track,
        setParametersCalls: 0,
        params: { encodings: [{}] },
        getParameters() {
          return this.params;
        },
        async setParameters(next) {
          this.setParametersCalls += 1;
          this.params = next;
        },
      };
      this.senders.push(sender);
      return sender;
    }
    async createOffer() {
      return { type: 'offer', sdp: 'v=0\r\nm=video\r\nm=audio\r\n' };
    }
    async createAnswer() {
      return { type: 'answer', sdp: 'v=0\r\n' };
    }
    async setLocalDescription(desc) {
      this.localDescription = desc;
    }
    async setRemoteDescription(desc) {
      this.remoteDescription = desc;
    }
    async addIceCandidate() {}
    close() {
      this.closed = true;
    }
  }

  const presenterCtrl = createMeetingScreenShareController({
    getSelfId: () => 'p1',
    getActiveZoneId: () => CONSEJO.id,
    sendScreenAction: () => true,
    sendScreenSignal: () => true,
    mediaDevices: {
      getDisplayMedia: async (constraints) => {
        displayMediaCalls.push(constraints);
        return constraints.audio
          ? dualStream
          : {
              getVideoTracks: () => [videoTrack],
              getAudioTracks: () => [],
              getTracks: () => [videoTrack],
            };
      },
    },
    PeerConnection: AudioAwareMockPC,
    win: { isSecureContext: true, location: { hostname: 'coco.example.com' } },
    nav: { mediaDevices: { getDisplayMedia: async () => dualStream } },
    setIntervalFn: () => 1,
    clearIntervalFn: () => {},
  });

  // 1. startShare with audio: true passes audio: true, exposes hasAudio: true, attaches both tracks
  const startAudioRes = await presenterCtrl.startShare(CONSEJO.id, { audio: true });
  assert.equal(startAudioRes.ok, true);
  assert.equal(displayMediaCalls[0].audio, true);
  assert.equal(presenterCtrl.getState().hasAudio, true);

  presenterCtrl.handleScreenPacket({
    type: 'meeting_screen',
    action: 'start',
    spotId: CONSEJO.id,
    screen: { sessionId: 'sess-aud', presenterId: 'p1', presenterName: 'Maya', startedAt: 1000 },
    viewerIds: ['v1'],
  });
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(createdPcs.length, 1);
  assert.deepEqual(
    createdPcs[0].addedTracks.map((t) => t.track.kind),
    ['video', 'audio'],
  );
  const videoSender = createdPcs[0].senders.find((s) => s.track.kind === 'video');
  const audioSender = createdPcs[0].senders.find((s) => s.track.kind === 'audio');
  assert.ok(videoSender.setParametersCalls >= 1, 'video sender must receive bitrate cap');
  assert.equal(
    audioSender.setParametersCalls,
    0,
    'audio sender must not receive video bitrate cap',
  );

  // Exiting the meeting spot stops both video and audio tracks
  presenterCtrl.handleZoneExit(CONSEJO.id);
  assert.equal(videoStopped, true);
  assert.equal(audioStopped, true);
  assert.equal(presenterCtrl.getState().hasAudio, false);

  // 2. startShare with audio: false passes audio: false and reports hasAudio: false
  videoTrack.readyState = 'live';
  const startSilentRes = await presenterCtrl.startShare(CONSEJO.id, { audio: false });
  assert.equal(startSilentRes.ok, true);
  assert.equal(displayMediaCalls[1].audio, false);
  assert.equal(presenterCtrl.getState().hasAudio, false);
  presenterCtrl.stopShare({ emitStop: false });

  // 3. Viewer pc.ontrack merges separate video & audio tracks when event.streams is absent
  const viewerPcs = [];
  class ViewerMultiTrackPC extends AudioAwareMockPC {
    constructor(config) {
      super(config);
      viewerPcs.push(this);
    }
  }
  const viewerCtrl = createMeetingScreenShareController({
    getSelfId: () => 'v1',
    getActiveZoneId: () => CONSEJO.id,
    sendScreenAction: () => true,
    sendScreenSignal: () => true,
    PeerConnection: ViewerMultiTrackPC,
    win: { isSecureContext: true, location: { hostname: 'coco.example.com' } },
    nav: { mediaDevices: { getDisplayMedia: async () => dualStream } },
    setIntervalFn: () => 1,
    clearIntervalFn: () => {},
  });

  viewerCtrl.handleScreenPacket({
    type: 'meeting_screen',
    action: 'start',
    spotId: CONSEJO.id,
    screen: { sessionId: 'sess-aud', presenterId: 'p1', presenterName: 'Maya', startedAt: 1000 },
  });
  viewerCtrl.handleSignalPacket({
    type: 'meeting_screen_signal',
    spotId: CONSEJO.id,
    sessionId: 'sess-aud',
    fromId: 'p1',
    signalType: 'offer',
    sdp: { type: 'offer', sdp: 'v=0\r\n' },
  });
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(viewerPcs.length, 1);

  const remoteVideoTrack = { id: 'rv-1', kind: 'video', readyState: 'live', onended: null };
  const remoteAudioTrack = { id: 'ra-1', kind: 'audio', readyState: 'live', onended: null };
  // Fire video track without event.streams
  viewerPcs[0].ontrack({ track: remoteVideoTrack, streams: [] });
  assert.equal(viewerCtrl.getState().status, 'live');
  assert.equal(viewerCtrl.getState().hasAudio, false);
  assert.equal(viewerCtrl.getState().stream.getVideoTracks().length, 1);

  // Fire audio track without event.streams -> must merge into same stream without dropping video
  viewerPcs[0].ontrack({ track: remoteAudioTrack, streams: [] });
  const merged = viewerCtrl.getState().stream;
  assert.equal(viewerCtrl.getState().hasAudio, true);
  assert.equal(merged.getVideoTracks().length, 1);
  assert.equal(merged.getAudioTracks().length, 1);

  // Ending remote audio track updates hasAudio to false
  remoteAudioTrack.readyState = 'ended';
  remoteAudioTrack.onended?.();
  assert.equal(viewerCtrl.getState().hasAudio, false);
});

test('createPrivateZoneHudController keeps presenter muted, enables viewer audio controls, and recovers from autoplay rejection', async () => {
  setLocale('en');
  function makeEl(initial = {}) {
    const attrs = new Map();
    const styles = new Map();
    return {
      hidden: false,
      disabled: false,
      textContent: '',
      value: '',
      dataset: {},
      style: {
        setProperty(key, val) {
          styles.set(key, val);
        },
        getPropertyValue(key) {
          return styles.get(key) ?? '';
        },
      },
      setAttribute(name, val) {
        attrs.set(name, String(val));
      },
      getAttribute(name) {
        return attrs.get(name) ?? null;
      },
      ...initial,
    };
  }

  let rejectUnmutedPlay = false;
  const playCalls = [];
  const videoEl = makeEl({
    srcObject: null,
    muted: true,
    volume: 1,
    play() {
      const wasMuted = Boolean(this.muted);
      playCalls.push({ muted: wasMuted, volume: this.volume });
      if (!wasMuted && rejectUnmutedPlay) {
        return Promise.reject(
          Object.assign(new Error('Autoplay blocked'), { name: 'NotAllowedError' }),
        );
      }
      return Promise.resolve();
    },
  });

  const telemetryEl = makeEl();
  const shareBtnEl = makeEl();
  const audioToggleLabelEl = makeEl();
  const audioToggleEl = makeEl({ checked: true });
  const stopBtnEl = makeEl({ hidden: true });
  const audioControlsEl = makeEl({ hidden: true });
  const audioMuteBtnEl = makeEl({ disabled: true });
  const audioStatusEl = makeEl();
  const audioVolumeEl = makeEl({ disabled: true, value: '75' });
  const autoplayPromptEl = makeEl({ hidden: true });
  const unmuteBtnEl = makeEl();

  const fakeStream = { id: 'stream-1' };
  let mockScreenState = {
    role: 'presenter',
    status: 'live',
    spotId: CONSEJO.id,
    sessionId: 'sess-ui-1',
    presenterName: 'Maya',
    stream: fakeStream,
    hasAudio: true,
    viewerCount: 2,
    fps: 30,
    errorReason: null,
    isSupported: true,
    supportReason: 'ok',
  };

  const controller = createPrivateZoneHudController({
    screenTelemetryEl: telemetryEl,
    screenVideoEl: videoEl,
    screenShareBtnEl: shareBtnEl,
    screenAudioToggleLabelEl: audioToggleLabelEl,
    screenAudioToggleEl: audioToggleEl,
    screenStopBtnEl: stopBtnEl,
    screenAudioControlsEl: audioControlsEl,
    screenAudioMuteBtnEl: audioMuteBtnEl,
    screenAudioStatusEl: audioStatusEl,
    screenAudioVolumeEl: audioVolumeEl,
    screenAutoplayPromptEl: autoplayPromptEl,
    screenUnmuteBtnEl: unmuteBtnEl,
    getScreenState: () => mockScreenState,
    getSelfId: () => 'p1',
  });

  controller.setActiveZone(CONSEJO);

  // 1. Presenter preview stays strictly muted even when hasAudio is true, telemetry shows Audio
  assert.equal(videoEl.muted, true);
  assert.match(telemetryEl.textContent, /Audio/);
  assert.equal(audioControlsEl.hidden, true);
  assert.equal(autoplayPromptEl.hidden, true);

  // 2. Viewer with video-only share keeps audio controls disabled with No audio status
  mockScreenState = {
    ...mockScreenState,
    role: 'viewer',
    sessionId: 'sess-ui-2',
    stream: { id: 'stream-2' },
    hasAudio: false,
  };
  controller.syncScreen(CONSEJO.id);
  assert.equal(videoEl.muted, true);
  assert.equal(audioControlsEl.hidden, false);
  assert.equal(audioMuteBtnEl.disabled, true);
  assert.equal(audioVolumeEl.disabled, true);
  assert.equal(audioStatusEl.textContent, 'No audio');
  assert.doesNotMatch(telemetryEl.textContent, /Audio/);

  // 3. Viewer with audio when browser blocks unmuted autoplay -> falls back to muted + shows Unmute prompt
  rejectUnmutedPlay = true;
  playCalls.length = 0;
  mockScreenState = {
    ...mockScreenState,
    role: 'viewer',
    sessionId: 'sess-ui-3',
    stream: { id: 'stream-3' },
    hasAudio: true,
  };
  controller.syncScreen(CONSEJO.id);
  await new Promise((r) => setTimeout(r, 10));

  assert.equal(playCalls[0].muted, false, 'first play attempt should try unmuted');
  assert.equal(playCalls[1].muted, true, 'fallback play attempt should play muted');
  assert.equal(videoEl.muted, true, 'video must fall back to muted when autoplay is blocked');
  assert.equal(autoplayPromptEl.hidden, false, 'inline Unmute audio prompt must appear');
  assert.match(telemetryEl.textContent, /Audio/);

  // 4. Clicking Unmute audio recovers playback and hides the prompt
  rejectUnmutedPlay = false;
  controller.unmuteScreenAudioFromPrompt();
  assert.equal(videoEl.muted, false);
  assert.equal(autoplayPromptEl.hidden, true);
  assert.equal(audioMuteBtnEl.disabled, false);
  assert.equal(audioVolumeEl.disabled, false);
  assert.equal(audioStatusEl.textContent, 'Tab audio on');
  assert.equal(audioMuteBtnEl.getAttribute('aria-pressed'), 'false');

  // 5. Viewer mute toggle and volume slider (0%-100%)
  controller.toggleScreenAudioMute();
  assert.equal(videoEl.muted, true);
  assert.equal(audioStatusEl.textContent, 'Tab audio muted');
  assert.equal(audioMuteBtnEl.getAttribute('aria-pressed'), 'true');

  controller.setScreenAudioVolume(40);
  assert.equal(videoEl.muted, false);
  assert.equal(videoEl.volume, 0.4);
  assert.equal(audioVolumeEl.value, '40');
  assert.equal(audioStatusEl.textContent, 'Tab audio on');

  controller.setScreenAudioVolume(0);
  assert.equal(videoEl.muted, true);
  assert.equal(videoEl.volume, 0);
  assert.equal(audioStatusEl.textContent, 'Tab audio muted');
});

test('server/room.js supports up to 4 concurrent sharers decoupled from slide lock, rejects 5th with share_limit, routes watch/unwatch & signals by sessionId, and scopes host force-stop', async (t) => {
  const { origin } = await startRoomServer(t, SERVER_OPTIONS);

  const host = await joinRoomClient(t, origin, 'Host', {
    roomId: 'multi-sharer-room',
    spotId: CONSEJO.id,
  });
  const sharer1 = await joinRoomClient(t, origin, 'Maya', {
    roomId: 'multi-sharer-room',
    spotId: CONSEJO.id,
  });
  const sharer2 = await joinRoomClient(t, origin, 'Jordan', {
    roomId: 'multi-sharer-room',
    spotId: CONSEJO.id,
  });
  const sharer3 = await joinRoomClient(t, origin, 'Elena', {
    roomId: 'multi-sharer-room',
    spotId: CONSEJO.id,
  });
  const sharer4 = await joinRoomClient(t, origin, 'Mateo', {
    roomId: 'multi-sharer-room',
    spotId: CONSEJO.id,
  });
  const sharer5 = await joinRoomClient(t, origin, 'Sofia', {
    roomId: 'multi-sharer-room',
    spotId: CONSEJO.id,
  });

  // Host locks slide presenter controls -> must NOT block others from screen sharing
  host.send({ type: 'meeting_slide', action: 'claim', spotId: CONSEJO.id });
  await sharer1.nextPacket((m) => m.type === 'meeting_presenter' && m.presenterId === host.id);

  // 4 participants start screen shares concurrently without presenter_locked errors
  const starts = [];
  for (const sharer of [sharer1, sharer2, sharer3, sharer4]) {
    sharer.send({ type: 'meeting_screen', action: 'start', spotId: CONSEJO.id });
    const ack = await sharer.nextPacket(
      (m) =>
        m.type === 'meeting_screen' && m.action === 'start' && m.screen?.presenterId === sharer.id,
    );
    starts.push(ack);
  }
  assert.equal(starts.length, 4);
  const [s1, s2, s3, s4] = starts.map((a) => a.screen.sessionId);

  // 5th participant receives share_limit error without disrupting active shares
  sharer5.send({ type: 'meeting_screen', action: 'start', spotId: CONSEJO.id });
  const limitErr = await sharer5.nextPacket(
    (m) => m.type === 'meeting_screen' && m.action === 'error',
  );
  assert.equal(limitErr.reason, 'share_limit');
  assert.equal(limitErr.maxSharers, 4);

  // Late joiner receives array of all 4 active shares in welcome.meetingScreens[CONSEJO.id]
  const lateJoiner = await joinRoomClient(t, origin, 'QA', {
    roomId: 'multi-sharer-room',
    spotId: CONSEJO.id,
  });
  const welcomeShares = lateJoiner.welcome.meetingScreens?.[CONSEJO.id];
  assert.ok(Array.isArray(welcomeShares), 'welcome.meetingScreens[spotId] must be an array');
  assert.equal(welcomeShares.length, 4);
  assert.deepEqual(
    welcomeShares.map((s) => s.sessionId),
    [s1, s2, s3, s4],
  );

  // Late joiner was subscribed to s1 by default; switching to s2 sends viewer_left to sharer1 and viewer_joined to sharer2
  lateJoiner.send({ type: 'meeting_screen', action: 'unwatch', spotId: CONSEJO.id, sessionId: s1 });
  const leftS1 = await sharer1.nextPacket(
    (m) =>
      m.type === 'meeting_screen' && m.action === 'viewer_left' && m.viewerId === lateJoiner.id,
  );
  assert.equal(leftS1.sessionId, s1);

  lateJoiner.send({ type: 'meeting_screen', action: 'watch', spotId: CONSEJO.id, sessionId: s2 });
  const joinedS2 = await sharer2.nextPacket(
    (m) =>
      m.type === 'meeting_screen' && m.action === 'viewer_joined' && m.viewerId === lateJoiner.id,
  );
  assert.equal(joinedS2.sessionId, s2);

  // WebRTC signal routes strictly by spotId + sessionId
  sharer2.send({
    type: 'meeting_screen_signal',
    spotId: CONSEJO.id,
    sessionId: s2,
    targetId: lateJoiner.id,
    signalType: 'offer',
    sdp: { type: 'offer', sdp: 'v=0\r\ns2-offer\r\n' },
  });
  const s2Offer = await lateJoiner.nextPacket(
    (m) => m.type === 'meeting_screen_signal' && m.sessionId === s2,
  );
  assert.equal(s2Offer.fromId, sharer2.id);

  // Host force-stops ONLY s2 -> sharer2 stops, sharer1/3/4 remain live
  host.send({ type: 'meeting_screen', action: 'stop', spotId: CONSEJO.id, sessionId: s2 });
  const stoppedS2 = await lateJoiner.nextPacket(
    (m) => m.type === 'meeting_screen' && m.action === 'stop' && m.sessionId === s2,
  );
  assert.equal(stoppedS2.reason, 'host_stopped');

  // Now sharer5 can start sharing because the spot dropped to 3 active shares
  sharer5.send({ type: 'meeting_screen', action: 'start', spotId: CONSEJO.id });
  const s5Ack = await sharer5.nextPacket(
    (m) =>
      m.type === 'meeting_screen' && m.action === 'start' && m.screen?.presenterId === sharer5.id,
  );
  assert.ok(s5Ack.screen.sessionId);
});

test('createMeetingScreenShareController supports simultaneous presenter + viewer, tab switching with unwatch/watch, and automatic fallback on stop', async () => {
  const sentActions = [];
  const createdPcs = [];

  const mockVideoTrack = {
    id: 'local-v',
    kind: 'video',
    readyState: 'live',
    onended: null,
    getSettings: () => ({ frameRate: 30 }),
    stop() {
      this.readyState = 'ended';
    },
  };
  const mockLocalStream = {
    id: 'local-stream',
    getVideoTracks: () => [mockVideoTrack],
    getAudioTracks: () => [],
    getTracks: () => [mockVideoTrack],
  };

  class DualMockPC {
    constructor() {
      this.closed = false;
      this.remoteDescription = null;
      this.senderParams = { encodings: [{}] };
      createdPcs.push(this);
    }
    addTrack() {
      return {
        getParameters: () => this.senderParams,
        setParameters: async (params) => {
          this.senderParams = params;
        },
      };
    }
    async createOffer() {
      return { type: 'offer', sdp: 'v=0\r\noffer' };
    }
    async createAnswer() {
      return { type: 'answer', sdp: 'v=0\r\nanswer' };
    }
    async setLocalDescription() {}
    async setRemoteDescription(desc) {
      this.remoteDescription = desc;
    }
    async addIceCandidate() {}
    close() {
      this.closed = true;
    }
  }

  const ctrl = createMeetingScreenShareController({
    getSelfId: () => 'self-1',
    getActiveZoneId: () => CONSEJO.id,
    sendScreenAction: (spotId, payload) => {
      sentActions.push({ spotId, payload });
      return true;
    },
    sendScreenSignal: () => true,
    mediaDevices: { getDisplayMedia: async () => mockLocalStream },
    PeerConnection: DualMockPC,
    win: { isSecureContext: true, location: { hostname: 'coco.example.com' } },
    nav: { mediaDevices: { getDisplayMedia: async () => mockLocalStream } },
    setIntervalFn: () => 1,
    clearIntervalFn: () => {},
  });

  // Hydrate 2 remote shares from welcome -> subscribes to first (sess-a)
  ctrl.hydrateFromWelcome(CONSEJO.id, [
    { sessionId: 'sess-a', presenterId: 'p-a', presenterName: 'Maya', startedAt: 1000 },
    { sessionId: 'sess-b', presenterId: 'p-b', presenterName: 'Jordan', startedAt: 2000 },
  ]);
  assert.equal(ctrl.getState().shares.length, 2);
  assert.equal(ctrl.getState().selectedSessionId, 'sess-a');
  assert.equal(ctrl.getState().role, 'viewer');

  // Switch tab to sess-b -> sends unwatch(sess-a) then watch(sess-b)
  ctrl.selectShare('sess-b');
  assert.equal(sentActions[0].payload.action, 'unwatch');
  assert.equal(sentActions[0].payload.sessionId, 'sess-a');
  assert.equal(sentActions[1].payload.action, 'watch');
  assert.equal(sentActions[1].payload.sessionId, 'sess-b');
  assert.equal(ctrl.getState().selectedSessionId, 'sess-b');

  // Start own screen share while remote shares are active -> preserves remote shares in list
  const startRes = await ctrl.startShare(CONSEJO.id);
  assert.equal(startRes.ok, true);
  ctrl.handleScreenPacket({
    type: 'meeting_screen',
    action: 'start',
    spotId: CONSEJO.id,
    screen: { sessionId: 'sess-self', presenterId: 'self-1', presenterName: 'Me', startedAt: 3000 },
    viewerIds: ['v1'],
  });
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(ctrl.getState().isPresenting, true);
  assert.equal(ctrl.getState().role, 'presenter');
  assert.equal(ctrl.getState().shares.length, 3);
  assert.equal(ctrl.getState().localViewerCount, 1);
  const presenterPc = createdPcs.at(-1);
  assert.equal(presenterPc.closed, false);

  // While presenting, select Maya's tab (sess-a) -> watches Maya while keeping own presenter PC open!
  sentActions.length = 0;
  ctrl.selectShare('sess-a');
  assert.equal(sentActions[0].payload.action, 'watch');
  assert.equal(sentActions[0].payload.sessionId, 'sess-a');
  assert.equal(ctrl.getState().isPresenting, true);
  assert.equal(ctrl.getState().isViewingRemote, true);
  assert.equal(ctrl.getState().role, 'viewer');
  assert.equal(ctrl.getState().selectedSessionId, 'sess-a');
  assert.equal(
    presenterPc.closed,
    false,
    'local presenter PC must stay open while viewing another tab',
  );

  // Maya stops sharing -> automatic fallback to next available share (sess-b)
  sentActions.length = 0;
  ctrl.handleScreenPacket({
    type: 'meeting_screen',
    action: 'stop',
    spotId: CONSEJO.id,
    sessionId: 'sess-a',
    presenterId: 'p-a',
  });
  assert.equal(ctrl.getState().shares.length, 2);
  assert.equal(ctrl.getState().selectedSessionId, 'sess-b');
  assert.equal(sentActions[0].payload.action, 'watch');
  assert.equal(sentActions[0].payload.sessionId, 'sess-b');
  assert.equal(presenterPc.closed, false);
});

test('createPrivateZoneHudController renders sharer switcher tabs, keeps Share screen enabled while viewing, and disables at 4 sharers', () => {
  setLocale('en');
  const createdButtons = [];
  const mockDoc = {
    createElement(tag) {
      const attrs = new Map();
      const listeners = new Map();
      const el = {
        tagName: tag.toUpperCase(),
        type: '',
        className: '',
        textContent: '',
        dataset: {},
        setAttribute(k, v) {
          attrs.set(k, String(v));
        },
        getAttribute(k) {
          return attrs.get(k) ?? null;
        },
        addEventListener(evt, fn) {
          listeners.set(evt, fn);
        },
        click() {
          listeners.get('click')?.();
        },
      };
      createdButtons.push(el);
      return el;
    },
  };
  function makeEl(extra = {}) {
    return {
      hidden: false,
      disabled: false,
      textContent: '',
      dataset: {},
      children: [],
      ownerDocument: mockDoc,
      replaceChildren(...nodes) {
        this.children = nodes;
      },
      ...extra,
    };
  }

  const liveLabelEl = makeEl();
  const switcherEl = makeEl({ hidden: true });
  const sharerTabsEl = makeEl();
  const switcherHintEl = makeEl();
  const shareBtnEl = makeEl();
  const stopBtnEl = makeEl({ hidden: true });

  const selectedCalls = [];
  let mockState = {
    role: 'viewer',
    status: 'live',
    spotId: CONSEJO.id,
    sessionId: 'sess-1',
    selectedSessionId: 'sess-1',
    presenterName: 'Maya',
    stream: { id: 'remote-1' },
    hasAudio: false,
    viewerCount: 0,
    fps: 30,
    errorReason: null,
    isSupported: true,
    supportReason: 'ok',
    isPresenting: false,
    isViewingRemote: true,
    maxSharers: 4,
    shares: [
      { sessionId: 'sess-1', presenterId: 'p1', presenterName: 'Maya', startedAt: 1 },
      { sessionId: 'sess-2', presenterId: 'p2', presenterName: 'Jordan', startedAt: 2 },
    ],
  };

  const hud = createPrivateZoneHudController({
    screenLiveLabelEl: liveLabelEl,
    screenSwitcherEl: switcherEl,
    screenSharerTabsEl: sharerTabsEl,
    screenSwitcherHintEl: switcherHintEl,
    screenShareBtnEl: shareBtnEl,
    screenStopBtnEl: stopBtnEl,
    getScreenState: () => mockState,
    getSelfId: () => 'viewer-1',
    onSelectScreenShare: (sid) => selectedCalls.push(sid),
  });

  hud.setActiveZone(CONSEJO);

  assert.equal(liveLabelEl.textContent, 'Live · 2 sharing');
  assert.equal(switcherEl.hidden, false);
  assert.equal(sharerTabsEl.children.length, 2);
  assert.equal(sharerTabsEl.children[0].getAttribute('aria-selected'), 'true');
  assert.equal(sharerTabsEl.children[1].getAttribute('aria-selected'), 'false');
  assert.equal(switcherHintEl.textContent, 'You can also share');
  assert.equal(shareBtnEl.hidden, false, 'Share screen button must stay visible while viewing');
  assert.equal(shareBtnEl.disabled, false, 'Share screen button must stay enabled under 4 sharers');

  // Clicking second tab invokes onSelectScreenShare
  sharerTabsEl.children[1].click();
  assert.deepEqual(selectedCalls, ['sess-2']);

  // At 4 active sharers, Share screen button is disabled
  mockState = {
    ...mockState,
    shares: [
      { sessionId: 'sess-1', presenterId: 'p1', presenterName: 'Maya', startedAt: 1 },
      { sessionId: 'sess-2', presenterId: 'p2', presenterName: 'Jordan', startedAt: 2 },
      { sessionId: 'sess-3', presenterId: 'p3', presenterName: 'Elena', startedAt: 3 },
      { sessionId: 'sess-4', presenterId: 'p4', presenterName: 'Mateo', startedAt: 4 },
    ],
  };
  hud.syncScreen(CONSEJO.id);
  assert.equal(liveLabelEl.textContent, 'Live · 4 sharing');
  assert.equal(shareBtnEl.hidden, false);
  assert.equal(shareBtnEl.disabled, true);
  assert.equal(switcherHintEl.textContent, '4 / 4 sharing');
});

test('MEETING_SLIDE_READER_HTML wires live-region attributes on screen pill while keeping overlay and telemetry silent', () => {
  const pillMatch = MEETING_SLIDE_READER_HTML.match(
    /<span[^>]*id="meeting-screen-live-pill"[^>]*>/,
  );
  assert.ok(pillMatch, 'expected #meeting-screen-live-pill');
  assert.match(pillMatch[0], /\brole="status"/);
  assert.match(pillMatch[0], /\baria-live="polite"/);
  assert.match(pillMatch[0], /\baria-atomic="true"/);

  const overlayMatch = MEETING_SLIDE_READER_HTML.match(
    /<div[^>]*id="meeting-screen-overlay"[^>]*>/,
  );
  assert.ok(overlayMatch, 'expected #meeting-screen-overlay');
  assert.match(overlayMatch[0], /\bdata-state="idle"/);
  assert.doesNotMatch(overlayMatch[0], /\brole=/);
  assert.doesNotMatch(overlayMatch[0], /\baria-live=/);
  assert.doesNotMatch(overlayMatch[0], /\baria-atomic=/);

  const telemetryMatch = MEETING_SLIDE_READER_HTML.match(
    /<span[^>]*id="meeting-screen-telemetry"[^>]*>/,
  );
  assert.ok(telemetryMatch, 'expected #meeting-screen-telemetry');
  assert.doesNotMatch(telemetryMatch[0], /\brole=/);
  assert.doesNotMatch(telemetryMatch[0], /\baria-live=/);
  assert.doesNotMatch(telemetryMatch[0], /\baria-atomic=/);
});

test('createPrivateZoneHudController announces local screen share transitions and all failure reasons without spamming idle or telemetry ticks', () => {
  setLocale('en');
  function makeEl(id = '', initial = {}) {
    const attrs = new Map();
    return {
      id,
      hidden: false,
      disabled: false,
      textContent: '',
      dataset: {},
      setAttribute(name, val) {
        attrs.set(name, String(val));
      },
      getAttribute(name) {
        return attrs.get(name) ?? null;
      },
      ...initial,
    };
  }

  const announcements = [];
  const resetKeys = [];
  const announcer = {
    announcePolite(text, opts = {}) {
      announcements.push({ politeness: 'polite', text, opts });
    },
    announceAssertive(text, opts = {}) {
      announcements.push({ politeness: 'assertive', text, opts });
    },
    resetKey(key) {
      resetKeys.push(key);
    },
  };

  const slideReaderEl = makeEl('meeting-slide-reader');
  const livePillEl = makeEl('meeting-screen-live-pill');
  const liveLabelEl = makeEl('meeting-screen-live-label');
  const telemetryEl = makeEl('meeting-screen-telemetry');
  const overlayEl = makeEl('meeting-screen-overlay');
  const overlayTitleEl = makeEl('meeting-screen-overlay-title');
  const overlayDetailEl = makeEl('meeting-screen-overlay-detail');

  let mockState = {
    role: 'idle',
    status: 'idle',
    spotId: null,
    sessionId: null,
    presenterName: '',
    stream: null,
    hasAudio: false,
    viewerCount: 0,
    fps: null,
    errorReason: null,
    isSupported: true,
    supportReason: 'ok',
  };

  const controller = createPrivateZoneHudController({
    slideReaderEl,
    screenLivePillEl: livePillEl,
    screenLiveLabelEl: liveLabelEl,
    screenTelemetryEl: telemetryEl,
    screenOverlayEl: overlayEl,
    screenOverlayTitleEl: overlayTitleEl,
    screenOverlayDetailEl: overlayDetailEl,
    getScreenState: () => mockState,
    getPresenter: () => ({ presenterId: 'p2', presenterName: 'Maya' }),
    getSelfId: () => 'p1',
    announcer,
  });

  // 1. Initial idle mount stays silent and leaves overlay without live-region attributes
  controller.setActiveZone(CONSEJO);
  assert.equal(announcements.length, 0);
  assert.equal(liveLabelEl.textContent, 'Ready');
  assert.equal(liveLabelEl.hidden, false);
  assert.equal(overlayEl.getAttribute('role'), null);
  assert.equal(overlayEl.getAttribute('aria-live'), null);

  // 2. Local presenter starting shows Starting pill without announcing live; server-confirmed live announces politely once and telemetry ticks stay silent
  mockState = {
    ...mockState,
    role: 'presenter',
    status: 'starting',
    spotId: CONSEJO.id,
    stream: { id: 'local-1' },
    fps: 15,
    viewerCount: 0,
  };
  controller.syncScreen(CONSEJO.id);
  assert.equal(announcements.length, 0, 'starting state must not announce live prematurely');
  assert.equal(liveLabelEl.textContent, 'Starting…');
  assert.equal(livePillEl.dataset.state, 'starting');
  assert.equal(overlayEl.hidden, false);
  assert.equal(overlayTitleEl.textContent, 'Starting screen share…');

  mockState = { ...mockState, status: 'live', sessionId: 'sess-1', fps: 24, viewerCount: 1 };
  controller.syncScreen(CONSEJO.id);
  assert.equal(announcements.length, 1);
  assert.equal(announcements[0].politeness, 'polite');
  assert.equal(announcements[0].text, 'Screen sharing started.');
  assert.equal(announcements[0].opts.dedupeKey, MEETING_SCREEN_ANNOUNCE_KEY);
  assert.equal(liveLabelEl.textContent, 'Live');

  mockState = { ...mockState, fps: 30, viewerCount: 2 };
  controller.syncScreen(CONSEJO.id);
  assert.equal(announcements.length, 1, 'telemetry ticks must not re-announce');

  // 3. Local presenter stop announces politely once
  mockState = {
    ...mockState,
    role: 'idle',
    status: 'idle',
    spotId: null,
    sessionId: null,
    stream: null,
    fps: null,
    viewerCount: 0,
  };
  controller.syncScreen(CONSEJO.id);
  assert.equal(announcements.length, 2);
  assert.equal(announcements[1].politeness, 'polite');
  assert.equal(announcements[1].text, 'Screen sharing ended.');
  assert.equal(announcements[1].opts.dedupeKey, MEETING_SCREEN_ANNOUNCE_KEY);

  // 4. All failure reasons keep overlay free of live-region attributes and announce title + detail assertively once via announcer
  const failureCases = [
    {
      status: 'failed',
      errorReason: 'insecure_origin',
      expectedTitle: 'HTTPS required for screen sharing',
    },
    {
      status: 'failed',
      errorReason: 'unsupported_browser',
      expectedTitle: 'Screen sharing isn’t available in this browser',
    },
    {
      status: 'failed',
      errorReason: 'presenter_locked',
      expectedTitle: 'Presenter lock active (Maya)',
    },
    { status: 'viewer_limit', errorReason: 'viewer_limit', expectedTitle: 'Viewer limit reached' },
    {
      status: 'failed',
      errorReason: 'connect_timeout',
      expectedTitle: 'Connection timed out',
    },
    { status: 'failed', errorReason: 'capture_failed', expectedTitle: 'Screen capture failed' },
    {
      status: 'failed',
      errorReason: 'start_timeout',
      expectedTitle: 'Could not start screen share',
    },
    {
      status: 'failed',
      errorReason: 'riding',
      expectedTitle: 'Step off to share your screen',
    },
    {
      status: 'failed',
      errorReason: 'afk',
      expectedTitle: 'Return from AFK to share',
    },
    {
      status: 'failed',
      errorReason: 'outside_spot',
      expectedTitle: 'Move into the meeting spot',
    },
    {
      status: 'failed',
      errorReason: 'not_admitted',
      expectedTitle: 'Entry required to share',
    },
    {
      status: 'failed',
      errorReason: 'rate_limited',
      expectedTitle: 'Too many share requests',
    },
    { status: 'failed', errorReason: 'offline', expectedTitle: 'Reconnecting to room' },
    {
      status: 'failed',
      errorReason: 'ice_failed',
      expectedTitle: 'Could not connect to shared screen',
    },
  ];

  for (const failure of failureCases) {
    announcements.length = 0;
    mockState = {
      ...mockState,
      role: failure.status === 'viewer_limit' ? 'viewer' : 'idle',
      status: failure.status,
      spotId: CONSEJO.id,
      errorReason: failure.errorReason,
    };
    controller.syncScreen(CONSEJO.id);
    assert.equal(
      overlayEl.getAttribute('role'),
      null,
      `overlay must not set role for ${failure.errorReason}`,
    );
    assert.equal(
      overlayEl.getAttribute('aria-live'),
      null,
      `overlay must not set aria-live for ${failure.errorReason}`,
    );
    assert.equal(liveLabelEl.textContent, 'Unavailable');
    assert.equal(
      announcements.length,
      1,
      `expected assertive announcement for ${failure.errorReason}`,
    );
    assert.equal(announcements[0].politeness, 'assertive');
    assert.equal(announcements[0].opts.dedupeKey, MEETING_SCREEN_ANNOUNCE_KEY);
    assert.ok(
      announcements[0].text.includes(failure.expectedTitle),
      `expected title "${failure.expectedTitle}" in "${announcements[0].text}"`,
    );
    assert.ok(
      announcements[0].text.includes(overlayDetailEl.textContent),
      `expected detail "${overlayDetailEl.textContent}" in "${announcements[0].text}"`,
    );
  }

  // 5. Recovering to idle keeps overlay free of live-region attributes without announcing
  announcements.length = 0;
  mockState = {
    ...mockState,
    role: 'idle',
    status: 'idle',
    spotId: null,
    errorReason: null,
  };
  controller.syncScreen(CONSEJO.id);
  assert.equal(overlayEl.getAttribute('role'), null);
  assert.equal(overlayEl.getAttribute('aria-live'), null);
  assert.equal(announcements.length, 0);

  // 6. Korean locale stays silent on starting and announces localized Hangul string on confirmed live
  setLocale('ko');
  mockState = {
    ...mockState,
    role: 'presenter',
    status: 'starting',
    spotId: CONSEJO.id,
    stream: { id: 'local-ko' },
  };
  controller.syncScreen(CONSEJO.id);
  assert.equal(announcements.length, 0);
  assert.equal(liveLabelEl.textContent, '시작 중…');
  mockState = {
    ...mockState,
    status: 'live',
    sessionId: 'sess-ko',
  };
  controller.syncScreen(CONSEJO.id);
  assert.equal(announcements.length, 1);
  assert.equal(announcements[0].text, '화면 공유를 시작했습니다.');
  setLocale('en');

  // 7. Leaving zone and reset leave overlay free of live-region attributes and clear announce key
  controller.setActiveZone(null);
  assert.equal(overlayEl.getAttribute('role'), null);
  assert.equal(overlayEl.getAttribute('aria-live'), null);
  controller.reset();
  assert.ok(resetKeys.includes(MEETING_SCREEN_ANNOUNCE_KEY));
});

test('createPrivateMeetingRuntime announces peer-block teardown, track onended, and AFK stop without duplicating remote packets', async () => {
  setLocale('en');
  function makeMockEl(id) {
    const attrs = new Map();
    const listeners = new Map();
    return {
      id,
      hidden: false,
      disabled: false,
      checked: false,
      textContent: '',
      value: '',
      dataset: {},
      setAttribute(name, val) {
        attrs.set(name, String(val));
      },
      getAttribute(name) {
        return attrs.get(name) ?? null;
      },
      removeAttribute(name) {
        attrs.delete(name);
      },
      addEventListener(type, fn) {
        if (!listeners.has(type)) listeners.set(type, []);
        listeners.get(type).push(fn);
      },
      dispatchEvent(event) {
        for (const fn of listeners.get(event.type) ?? []) fn(event);
      },
      click() {
        this.dispatchEvent({ type: 'click' });
      },
    };
  }

  const elements = new Map();
  for (const id of [
    'hud',
    'meeting-slide-reader',
    'meeting-screen-toggle',
    'meeting-screen-summary',
    'meeting-screen-body',
    'meeting-screen-live-pill',
    'meeting-screen-live-label',
    'meeting-screen-telemetry',
    'meeting-screen-stage',
    'meeting-screen-video',
    'meeting-screen-overlay',
    'meeting-screen-overlay-title',
    'meeting-screen-overlay-detail',
    'meeting-screen-share-btn',
    'meeting-screen-stop-btn',
  ]) {
    elements.set(id, makeMockEl(id));
  }

  const announcements = [];
  const announcer = {
    announcePolite(text, opts = {}) {
      announcements.push({ politeness: 'polite', text, opts });
    },
    announceAssertive(text, opts = {}) {
      announcements.push({ politeness: 'assertive', text, opts });
    },
    resetKey() {},
  };

  let activeVideoTrack = null;
  const origWindow = globalThis.window;
  const origNavigator = globalThis.navigator;
  const origRTCPeerConnection = globalThis.RTCPeerConnection;
  class MinimalMockPC {
    close() {}
  }
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: { isSecureContext: true, location: { hostname: 'localhost' } },
  });
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: {
      mediaDevices: {
        getDisplayMedia: async () => {
          activeVideoTrack = {
            id: 'vt-1',
            kind: 'video',
            readyState: 'live',
            onended: null,
            stop() {
              this.readyState = 'ended';
            },
            getSettings() {
              return { frameRate: 15 };
            },
          };
          return {
            getVideoTracks: () => [activeVideoTrack],
            getAudioTracks: () => [],
            getTracks: () => [activeVideoTrack],
          };
        },
      },
    },
  });
  Object.defineProperty(globalThis, 'RTCPeerConnection', {
    configurable: true,
    value: MinimalMockPC,
  });

  try {
    const runtime = createPrivateMeetingRuntime({
      screenToolModule,
      getElementById: (id) => elements.get(id) ?? null,
      getActiveZone: () => CONSEJO,
      getSelf: () => ({ id: 'self-1', name: 'Alex' }),
      getSocket: () => ({ readyState: 1, send() {} }),
      announcer,
      showToast: () => {},
      setIntervalFn: () => 1,
      clearIntervalFn: () => {},
      setTimeoutFn: () => 1,
      clearTimeoutFn: () => {},
    });

    runtime.setActiveZone(CONSEJO);
    assert.equal(announcements.length, 0, 'initial zone entry must stay silent');

    // 1. Welcome hydration of active remote share stays silent
    runtime.hydrateWelcomeSnapshot({
      meetingScreens: {
        [CONSEJO.id]: {
          sessionId: 'sess-welcome',
          presenterId: 'peer-remote',
          presenterName: 'Maya',
          startedAt: 1000,
        },
      },
    });
    assert.equal(announcements.length, 0, 'welcome hydration must stay silent');

    // 2. Blocking an unrelated peer while viewing peer-remote must NOT announce
    runtime.handlePeerBlocked('peer-other');
    assert.equal(announcements.length, 0);

    // 3. Blocking the active presenter tears down and announces politely once
    runtime.handlePeerBlocked('peer-remote');
    assert.equal(announcements.length, 1);
    assert.equal(announcements[0].politeness, 'polite');
    assert.equal(announcements[0].text, 'Screen sharing ended.');
    assert.equal(announcements[0].opts.dedupeKey, MEETING_SCREEN_ANNOUNCE_KEY);

    // 4. Remote meeting_screen start and stop packets announce once each (no double-announce)
    announcements.length = 0;
    runtime.applyPacket(
      {
        type: 'meeting_screen',
        action: 'start',
        spotId: CONSEJO.id,
        screen: {
          sessionId: 'sess-r2',
          presenterId: 'peer-2',
          presenterName: 'Sofia',
          startedAt: 2000,
        },
      },
      { allowFeedback: true },
    );
    assert.equal(announcements.length, 1);
    assert.equal(announcements[0].text, 'Sofia started sharing their screen.');
    assert.equal(announcements[0].opts.dedupeKey, MEETING_SCREEN_ANNOUNCE_KEY);

    runtime.applyPacket(
      {
        type: 'meeting_screen',
        action: 'stop',
        spotId: CONSEJO.id,
        sessionId: 'sess-r2',
        presenterId: 'peer-2',
        actorId: 'peer-2',
        actorName: 'Sofia',
        reason: 'stopped',
      },
      { allowFeedback: true },
    );
    assert.equal(announcements.length, 2);
    assert.equal(announcements[1].text, 'Screen sharing ended.');
    assert.equal(announcements[1].opts.dedupeKey, MEETING_SCREEN_ANNOUNCE_KEY);

    // 5. Local share button enters starting silently; server start confirms live and announces once; track onended announces stop
    announcements.length = 0;
    elements.get('meeting-screen-share-btn').click();
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(announcements.length, 0, 'starting before server confirmation must stay silent');
    assert.equal(elements.get('meeting-screen-live-label').textContent, 'Starting…');

    // Simulate server start confirmation for self -> announces once
    runtime.applyPacket(
      {
        type: 'meeting_screen',
        action: 'start',
        spotId: CONSEJO.id,
        screen: {
          sessionId: 'sess-self-1',
          presenterId: 'self-1',
          presenterName: 'Alex',
          startedAt: 3000,
        },
        viewerIds: [],
      },
      { allowFeedback: true },
    );
    assert.equal(announcements.length, 1, 'server start confirmation must announce live once');
    assert.equal(announcements[0].text, 'Screen sharing started.');
    assert.equal(elements.get('meeting-screen-live-label').textContent, 'Live · 1 sharing');

    // Simulate browser native Stop sharing bar (videoTrack.onended)
    activeVideoTrack.onended();
    assert.equal(announcements.length, 2);
    assert.equal(announcements[1].text, 'Screen sharing ended.');

    // Simulate server stop echo for self -> no duplicate
    runtime.applyPacket(
      {
        type: 'meeting_screen',
        action: 'stop',
        spotId: CONSEJO.id,
        sessionId: 'sess-self-1',
        presenterId: 'self-1',
        actorId: 'self-1',
        actorName: 'Alex',
        reason: 'stopped',
      },
      { allowFeedback: true },
    );
    assert.equal(announcements.length, 2, 'self stop echo must not double-announce');

    // 6. Local share confirmed live -> handleSelfAfk announces stop
    announcements.length = 0;
    elements.get('meeting-screen-share-btn').click();
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(announcements.length, 0);
    runtime.applyPacket(
      {
        type: 'meeting_screen',
        action: 'start',
        spotId: CONSEJO.id,
        screen: {
          sessionId: 'sess-self-2',
          presenterId: 'self-1',
          presenterName: 'Alex',
          startedAt: 4000,
        },
        viewerIds: [],
      },
      { allowFeedback: true },
    );
    assert.equal(announcements.length, 1);
    assert.equal(announcements[0].text, 'Screen sharing started.');

    runtime.handleSelfAfk();
    assert.equal(announcements.length, 2);
    assert.equal(announcements[1].text, 'Screen sharing ended.');
  } finally {
    if (origWindow === undefined) delete globalThis.window;
    else Object.defineProperty(globalThis, 'window', { configurable: true, value: origWindow });
    if (origNavigator === undefined) delete globalThis.navigator;
    else {
      Object.defineProperty(globalThis, 'navigator', { configurable: true, value: origNavigator });
    }
    if (origRTCPeerConnection === undefined) delete globalThis.RTCPeerConnection;
    else {
      Object.defineProperty(globalThis, 'RTCPeerConnection', {
        configurable: true,
        value: origRTCPeerConnection,
      });
    }
  }
});

test('server/room.js sends structured action: error packets when start fails for riding, AFK, outside spot, locked spot, or rate limit', async (t) => {
  const { origin } = await startRoomServer(t, {
    ...SERVER_OPTIONS,
    meetingScreenControlBurst: 1,
    meetingScreenControlIntervalMs: 60_000,
  });

  const host = await joinRoomClient(t, origin, 'Host', {
    roomId: 'screen-error-room',
    spotId: CONSEJO.id,
  });
  const peer = await joinRoomClient(t, origin, 'Peer', {
    roomId: 'screen-error-room',
  });

  // 1. Outside meeting spot -> outside_spot
  peer.send({ type: 'meeting_screen', action: 'start', spotId: CONSEJO.id });
  const outsideErr = await peer.nextPacket(
    (m) => m.type === 'meeting_screen' && m.action === 'error',
  );
  assert.equal(outsideErr.reason, 'outside_spot');
  assert.equal(outsideErr.spotId, CONSEJO.id);

  // 2. AFK peer -> afk
  peer.send({ type: 'status', afk: true });
  await peer.nextPacket((m) => m.type === 'status' && m.id === peer.id && m.afk === true);
  peer.send({ type: 'meeting_screen', action: 'start', spotId: CONSEJO.id });
  const afkErr = await peer.nextPacket((m) => m.type === 'meeting_screen' && m.action === 'error');
  assert.equal(afkErr.reason, 'afk');
  assert.equal(afkErr.spotId, CONSEJO.id);

  peer.send({ type: 'status', afk: false });
  await peer.nextPacket((m) => m.type === 'status' && m.id === peer.id && m.afk === false);

  // 3. Riding peer -> riding
  const vehicles = [
    getTransitVehicle('teleferico-norte-0'),
    ...TROLLEY_SPECS.map((spec) => getTransitVehicle(spec.id)),
  ].filter(Boolean);
  let boardableVehicle = null;
  let boardableSpot = null;
  for (const v of vehicles) {
    for (const s of spots) {
      if (
        v.platforms.some(
          (p) => Math.hypot(s.x - p.x, s.north - p.north) <= 14 && Math.abs(s.floor - p.floor) <= 4,
        )
      ) {
        boardableVehicle = v;
        boardableSpot = s;
        break;
      }
    }
    if (boardableVehicle) break;
  }
  assert.ok(boardableVehicle && boardableSpot, 'expected a spot near a transit platform');
  const rider = await joinRoomClient(t, origin, 'Rider', {
    roomId: 'screen-error-room',
    spotId: boardableSpot.id,
  });
  rider.send({ type: 'transit', mode: 'board', vehicle: boardableVehicle.id });
  rider.send({ type: 'meeting_screen', action: 'start', spotId: CONSEJO.id });
  const rideErr = await rider.nextPacket(
    (m) => m.type === 'meeting_screen' && m.action === 'error',
  );
  assert.equal(rideErr.reason, 'riding');
  assert.equal(rideErr.spotId, CONSEJO.id);

  // 4. Not admitted to locked meeting spot -> not_admitted
  host.send({ type: 'meeting_zone_lock', spotId: CONSEJO.id, action: 'lock' });
  await host.nextPacket(
    (m) => m.type === 'meeting_zone_lock' && m.spotId === CONSEJO.id && m.locked === true,
  );
  peer.send({ type: 'teleport', targetType: 'spot', spotId: CONSEJO.id });
  await peer.nextPacket('teleport');
  peer.send({ type: 'meeting_screen', action: 'start', spotId: CONSEJO.id });
  const notAdmittedErr = await peer.nextPacket(
    (m) => m.type === 'meeting_screen' && m.action === 'error',
  );
  assert.equal(notAdmittedErr.reason, 'not_admitted');
  assert.equal(notAdmittedErr.spotId, CONSEJO.id);

  // Unlock spot so peer is admitted
  host.send({ type: 'meeting_zone_lock', spotId: CONSEJO.id, action: 'unlock' });
  await host.nextPacket(
    (m) => m.type === 'meeting_zone_lock' && m.spotId === CONSEJO.id && m.locked === false,
  );

  // 5. Rate limit exceeded (burst=1): first start succeeds, second returns rate_limited
  peer.send({ type: 'meeting_screen', action: 'start', spotId: CONSEJO.id });
  await peer.nextPacket((m) => m.type === 'meeting_screen' && m.action === 'start');
  peer.send({ type: 'meeting_screen', action: 'start', spotId: CONSEJO.id });
  const rateErr = await peer.nextPacket((m) => m.type === 'meeting_screen' && m.action === 'error');
  assert.equal(rateErr.reason, 'rate_limited');
  assert.equal(rateErr.spotId, CONSEJO.id);
});

test('createMeetingScreenShareController handles retryWatch, stale presenter peer replacement, 5s disconnected grace, remote video onended, and 8s start ack timeout', async () => {
  const timers = [];
  let nextTimerId = 1;
  const fakeSetTimeout = (fn, ms) => {
    const id = nextTimerId++;
    timers.push({ id, fn, ms, cleared: false });
    return id;
  };
  const fakeClearTimeout = (id) => {
    const entry = timers.find((t) => t.id === id);
    if (entry) entry.cleared = true;
  };
  const fireTimersByMs = (ms) => {
    for (const t of [...timers]) {
      if (!t.cleared && t.ms === ms) {
        t.cleared = true;
        t.fn();
      }
    }
  };

  let tracksStopped = 0;
  const makeLocalStream = () => {
    const vt = {
      kind: 'video',
      onended: null,
      getSettings: () => ({ frameRate: 15 }),
      stop() {
        tracksStopped += 1;
      },
    };
    const at = {
      kind: 'audio',
      onended: null,
      stop() {
        tracksStopped += 1;
      },
    };
    return {
      getVideoTracks: () => [vt],
      getAudioTracks: () => [at],
      getTracks: () => [vt, at],
    };
  };

  const createdPcs = [];
  class ReconnectMockPC {
    constructor() {
      this.iceConnectionState = 'new';
      this.connectionState = 'new';
      this.closed = false;
      this.senderParams = { encodings: [{}] };
      createdPcs.push(this);
    }
    addTrack() {
      return {
        getParameters: () => this.senderParams,
        setParameters: async (p) => {
          this.senderParams = p;
        },
      };
    }
    async createOffer() {
      return { type: 'offer', sdp: 'v=0\r\noffer' };
    }
    async createAnswer() {
      return { type: 'answer', sdp: 'v=0\r\nanswer' };
    }
    async setLocalDescription(d) {
      this.localDescription = d;
    }
    async setRemoteDescription(d) {
      this.remoteDescription = d;
    }
    async addIceCandidate() {}
    close() {
      this.closed = true;
    }
  }

  // 1. Presenter 8-second start acknowledgment timeout stops all local capture tracks
  const presenterSentActions = [];
  const presenterSentSignals = [];
  const presenterCtrl = createMeetingScreenShareController({
    getSelfId: () => 'p1',
    getActiveZoneId: () => CONSEJO.id,
    sendScreenAction: (spotId, payload) => {
      presenterSentActions.push({ spotId, payload });
      return true;
    },
    sendScreenSignal: (spotId, payload) => {
      presenterSentSignals.push({ spotId, payload });
      return true;
    },
    mediaDevices: { getDisplayMedia: async () => makeLocalStream() },
    PeerConnection: ReconnectMockPC,
    win: { isSecureContext: true, location: { hostname: 'localhost' } },
    nav: { mediaDevices: { getDisplayMedia: async () => makeLocalStream() } },
    setTimeoutFn: fakeSetTimeout,
    clearTimeoutFn: fakeClearTimeout,
    setIntervalFn: () => 1,
    clearIntervalFn: () => {},
  });

  await presenterCtrl.startShare(CONSEJO.id);
  assert.equal(presenterCtrl.getState().status, 'starting');
  assert.equal(tracksStopped, 0);
  fireTimersByMs(8_000);
  assert.equal(tracksStopped, 2, 'all local video and audio capture tracks must stop on timeout');
  assert.equal(presenterCtrl.getState().status, 'failed');
  assert.equal(presenterCtrl.getState().errorReason, 'start_timeout');

  // 2. Presenter replaces stale peer on viewer_joined instead of dropping re-offer
  await presenterCtrl.startShare(CONSEJO.id);
  presenterCtrl.handleScreenPacket({
    type: 'meeting_screen',
    action: 'start',
    spotId: CONSEJO.id,
    screen: { sessionId: 'sess-p1', presenterId: 'p1', presenterName: 'Maria', startedAt: 1000 },
    viewerIds: ['v1'],
  });
  await new Promise((r) => setTimeout(r, 15));
  assert.equal(createdPcs.length, 1);
  const stalePc = createdPcs[0];
  assert.equal(stalePc.closed, false);
  assert.equal(presenterSentSignals.filter((s) => s.payload.signalType === 'offer').length, 1);

  // Viewer retries -> server re-emits viewer_joined -> presenter closes stale PC & sends fresh offer
  presenterCtrl.handleScreenPacket({
    type: 'meeting_screen',
    action: 'viewer_joined',
    spotId: CONSEJO.id,
    sessionId: 'sess-p1',
    viewerId: 'v1',
  });
  await new Promise((r) => setTimeout(r, 15));
  assert.equal(stalePc.closed, true, 'stale presenter peer must be closed before re-offer');
  assert.equal(createdPcs.length, 2);
  assert.equal(presenterSentSignals.filter((s) => s.payload.signalType === 'offer').length, 2);

  // 3. Viewer 5s disconnected grace timer, remote video track onended, and retryWatch
  const viewerSentActions = [];
  const viewerPcs = [];
  class ViewerReconnectPC extends ReconnectMockPC {
    constructor() {
      super();
      viewerPcs.push(this);
    }
  }
  const viewerCtrl = createMeetingScreenShareController({
    getSelfId: () => 'v1',
    getActiveZoneId: () => CONSEJO.id,
    sendScreenAction: (spotId, payload) => {
      viewerSentActions.push({ spotId, payload });
      return true;
    },
    sendScreenSignal: () => true,
    PeerConnection: ViewerReconnectPC,
    win: { isSecureContext: true, location: { hostname: 'localhost' } },
    nav: { mediaDevices: { getDisplayMedia: async () => makeLocalStream() } },
    setTimeoutFn: fakeSetTimeout,
    clearTimeoutFn: fakeClearTimeout,
    setIntervalFn: () => 1,
    clearIntervalFn: () => {},
  });

  viewerCtrl.handleScreenPacket({
    type: 'meeting_screen',
    action: 'start',
    spotId: CONSEJO.id,
    screen: { sessionId: 'sess-p1', presenterId: 'p1', presenterName: 'Maria', startedAt: 1000 },
  });
  viewerCtrl.handleSignalPacket({
    type: 'meeting_screen_signal',
    spotId: CONSEJO.id,
    sessionId: 'sess-p1',
    fromId: 'p1',
    signalType: 'offer',
    sdp: { type: 'offer', sdp: 'v=0\r\n' },
  });
  await new Promise((r) => setTimeout(r, 15));

  const remoteVideoTrack = { id: 'rv-1', kind: 'video', readyState: 'live', onended: null };
  viewerPcs[0].ontrack({ track: remoteVideoTrack, streams: [] });
  assert.equal(viewerCtrl.getState().status, 'live');

  // Transient disconnected that recovers before 5s stays live
  viewerPcs[0].iceConnectionState = 'disconnected';
  viewerPcs[0].oniceconnectionstatechange();
  viewerPcs[0].iceConnectionState = 'connected';
  viewerPcs[0].oniceconnectionstatechange();
  fireTimersByMs(5_000);
  assert.equal(viewerCtrl.getState().status, 'live');

  // Prolonged disconnected (>5s) transitions cleanly to failed
  viewerPcs[0].iceConnectionState = 'disconnected';
  viewerPcs[0].oniceconnectionstatechange();
  assert.equal(viewerCtrl.getState().status, 'live');
  fireTimersByMs(5_000);
  assert.equal(viewerCtrl.getState().status, 'failed');
  assert.equal(viewerCtrl.getState().errorReason, 'ice_failed');

  // retryWatch resets failed state, sends action: 'watch' with sessionId, and arms 15s connect timeout
  assert.equal(viewerCtrl.retryWatch('sess-p1'), true);
  assert.equal(viewerCtrl.getState().status, 'connecting');
  assert.deepEqual(viewerSentActions.at(-1), {
    spotId: CONSEJO.id,
    payload: { action: 'watch', sessionId: 'sess-p1' },
  });

  // 15s connect timeout fires if no offer arrives
  fireTimersByMs(15_000);
  assert.equal(viewerCtrl.getState().status, 'failed');
  assert.equal(viewerCtrl.getState().errorReason, 'connect_timeout');

  // Retry again, receive offer & live remote video track, then end remote video track -> failed
  assert.equal(viewerCtrl.retryWatch('sess-p1'), true);
  viewerCtrl.handleSignalPacket({
    type: 'meeting_screen_signal',
    spotId: CONSEJO.id,
    sessionId: 'sess-p1',
    fromId: 'p1',
    signalType: 'offer',
    sdp: { type: 'offer', sdp: 'v=0\r\n' },
  });
  await new Promise((r) => setTimeout(r, 15));
  const remoteVideoTrack2 = { id: 'rv-2', kind: 'video', readyState: 'live', onended: null };
  viewerPcs.at(-1).ontrack({ track: remoteVideoTrack2, streams: [] });
  assert.equal(viewerCtrl.getState().status, 'live');
  remoteVideoTrack2.onended();
  assert.equal(viewerCtrl.getState().status, 'failed');
  assert.equal(viewerCtrl.getState().errorReason, 'ice_failed');
});

test('HUD shows Reconnect controls for failed/viewer_limit viewers, keeps sharer tabs & Share screen visible, and uses plain EN/KO copy with zero WebRTC/TURN/getDisplayMedia jargon', async () => {
  const { MESSAGES_EN_MEETING } = await import('../src/i18n-en-meeting.js');
  const { MESSAGES_KO_MEETING } = await import('../src/i18n-ko-meeting.js');
  const jargonRe = /\b(webrtc|turn|getdisplaymedia)\b/i;

  for (const [key, val] of Object.entries(MESSAGES_EN_MEETING)) {
    if (!key.startsWith('meeting.screen')) continue;
    assert.doesNotMatch(val, jargonRe, `EN key ${key} must not contain jargon: ${val}`);
  }
  for (const [key, val] of Object.entries(MESSAGES_KO_MEETING)) {
    if (!key.startsWith('meeting.screen')) continue;
    assert.doesNotMatch(val, jargonRe, `KO key ${key} must not contain jargon: ${val}`);
  }
  assert.match(MESSAGES_EN_MEETING['meeting.screenUnsupportedDetail'], /watch shared screens/i);
  assert.match(MESSAGES_KO_MEETING['meeting.screenUnsupportedDetail'], /시청/);

  setLocale('en');
  function makeEl(id = '') {
    const attrs = new Map();
    const children = [];
    return {
      id,
      hidden: false,
      disabled: false,
      textContent: '',
      dataset: {},
      children,
      setAttribute(k, v) {
        attrs.set(k, String(v));
      },
      getAttribute(k) {
        return attrs.get(k) ?? null;
      },
      replaceChildren(...els) {
        children.length = 0;
        children.push(...els);
      },
      appendChild(el) {
        children.push(el);
      },
    };
  }
  const fakeDoc = {
    createElement: () => makeEl('tab'),
  };
  const switcherEl = makeEl('meeting-screen-switcher');
  const sharerTabsEl = makeEl('meeting-screen-sharer-tabs');
  sharerTabsEl.ownerDocument = fakeDoc;
  const overlayEl = makeEl('meeting-screen-overlay');
  const overlayTitleEl = makeEl('meeting-screen-overlay-title');
  const overlayDetailEl = makeEl('meeting-screen-overlay-detail');
  const overlayReconnectBtnEl = makeEl('meeting-screen-overlay-reconnect-btn');
  const reconnectBtnEl = makeEl('meeting-screen-reconnect-btn');
  const shareBtnEl = makeEl('meeting-screen-share-btn');
  shareBtnEl.ownerDocument = fakeDoc;
  const audioToggleLabelEl = makeEl('meeting-screen-audio-toggle-label');
  const audioToggleEl = makeEl('meeting-screen-audio-toggle');
  const liveLabelEl = makeEl('meeting-screen-live-label');

  let mockState = {
    role: 'viewer',
    status: 'failed',
    spotId: CONSEJO.id,
    sessionId: 'sess-maria',
    selectedSessionId: 'sess-maria',
    presenterId: 'p-maria',
    presenterName: 'Maria',
    stream: null,
    hasAudio: false,
    viewerCount: 0,
    fps: null,
    errorReason: 'connect_timeout',
    isSupported: true,
    supportReason: 'ok',
    isPresenting: false,
    shares: [
      { sessionId: 'sess-maria', presenterId: 'p-maria', presenterName: 'Maria', startedAt: 1000 },
      { sessionId: 'sess-alex', presenterId: 'p-alex', presenterName: 'Alex', startedAt: 2000 },
    ],
    maxSharers: MEETING_SCREEN_MAX_SHARERS,
  };

  const hud = createPrivateZoneHudController({
    slideReaderEl: makeEl('meeting-slide-reader'),
    screenLiveLabelEl: liveLabelEl,
    screenSwitcherEl: switcherEl,
    screenSharerTabsEl: sharerTabsEl,
    screenOverlayEl: overlayEl,
    screenOverlayTitleEl: overlayTitleEl,
    screenOverlayDetailEl: overlayDetailEl,
    screenOverlayReconnectBtnEl: overlayReconnectBtnEl,
    screenReconnectBtnEl: reconnectBtnEl,
    screenShareBtnEl: shareBtnEl,
    screenAudioToggleLabelEl: audioToggleLabelEl,
    screenAudioToggleEl: audioToggleEl,
    getScreenState: () => mockState,
    getSelfId: () => 'v1',
  });

  hud.setActiveZone(CONSEJO);
  assert.equal(liveLabelEl.textContent, 'Unavailable');
  assert.equal(switcherEl.hidden, false, 'sharer tabs must stay visible on failure');
  assert.equal(sharerTabsEl.children.length, 2);
  assert.equal(overlayReconnectBtnEl.hidden, false, 'overlay Reconnect button must be visible');
  assert.equal(
    reconnectBtnEl.hidden,
    true,
    'action bar Reconnect button must stay hidden while overlay Reconnect is shown',
  );
  assert.equal(shareBtnEl.hidden, false, 'Share screen must remain visible below 4 sharers');
  assert.equal(shareBtnEl.disabled, false);
  assert.equal(audioToggleLabelEl.hidden, false, 'Share audio must remain visible');

  // viewer_limit also shows only the overlay Reconnect button
  mockState = { ...mockState, status: 'viewer_limit', errorReason: 'viewer_limit' };
  hud.syncScreen(CONSEJO.id);
  assert.equal(overlayReconnectBtnEl.hidden, false);
  assert.equal(reconnectBtnEl.hidden, true);

  // Connecting hides Reconnect buttons
  mockState = { ...mockState, status: 'connecting', errorReason: null };
  hud.syncScreen(CONSEJO.id);
  assert.equal(overlayReconnectBtnEl.hidden, true);
  assert.equal(reconnectBtnEl.hidden, true);

  // Mobile/unsupported idle state explains viewing is still available and hides Reconnect
  mockState = {
    ...mockState,
    role: 'idle',
    status: 'idle',
    sessionId: null,
    selectedSessionId: null,
    errorReason: null,
    isSupported: false,
    supportReason: 'unsupported_browser',
    shares: [],
  };
  hud.syncScreen(CONSEJO.id);
  assert.equal(overlayReconnectBtnEl.hidden, true);
  assert.equal(reconnectBtnEl.hidden, true);
  assert.match(overlayDetailEl.textContent, /watch shared screens/i);
});

test('screen share reconnect recovery moves focus from overlay Reconnect directly to Share screen in one step and preserves toolbar fallback', () => {
  setLocale('en');
  const focusLog = [];
  const fakeDoc = { activeElement: null };
  function makeFocusableEl(id) {
    const attrs = new Map();
    const el = {
      id,
      tagName: 'BUTTON',
      hidden: false,
      disabled: false,
      inert: false,
      isConnected: true,
      textContent: '',
      tabIndex: 0,
      dataset: {},
      ownerDocument: fakeDoc,
      setAttribute(k, v) {
        attrs.set(k, String(v));
      },
      getAttribute(k) {
        return attrs.get(k) ?? null;
      },
      contains(node) {
        return node === el;
      },
      closest() {
        return null;
      },
      focus() {
        fakeDoc.activeElement = el;
        focusLog.push(id);
      },
    };
    return el;
  }

  const overlayEl = makeFocusableEl('meeting-screen-overlay');
  const overlayReconnectBtnEl = makeFocusableEl('meeting-screen-overlay-reconnect-btn');
  const reconnectBtnEl = makeFocusableEl('meeting-screen-reconnect-btn');
  const shareBtnEl = makeFocusableEl('meeting-screen-share-btn');
  const stopBtnEl = makeFocusableEl('meeting-screen-stop-btn');
  const toggleEl = makeFocusableEl('meeting-screen-toggle');

  let mockState = {
    role: 'viewer',
    status: 'failed',
    spotId: CONSEJO.id,
    sessionId: 'sess-maria',
    selectedSessionId: 'sess-maria',
    presenterId: 'p-maria',
    presenterName: 'Maria',
    stream: null,
    hasAudio: false,
    viewerCount: 0,
    fps: null,
    errorReason: 'connect_timeout',
    isSupported: true,
    supportReason: 'ok',
    isPresenting: false,
    shares: [
      { sessionId: 'sess-maria', presenterId: 'p-maria', presenterName: 'Maria', startedAt: 1000 },
    ],
    maxSharers: MEETING_SCREEN_MAX_SHARERS,
  };

  const hud = createPrivateZoneHudController({
    slideReaderEl: makeFocusableEl('meeting-slide-reader'),
    screenOverlayEl: overlayEl,
    screenOverlayReconnectBtnEl: overlayReconnectBtnEl,
    screenReconnectBtnEl: reconnectBtnEl,
    screenShareBtnEl: shareBtnEl,
    screenStopBtnEl: stopBtnEl,
    screenToggleEl: toggleEl,
    getScreenState: () => mockState,
    getSelfId: () => 'v1',
  });

  hud.setActiveZone(CONSEJO);
  assert.equal(overlayReconnectBtnEl.hidden, false);
  assert.equal(reconnectBtnEl.hidden, true);

  overlayReconnectBtnEl.focus();
  focusLog.length = 0;

  mockState = { ...mockState, status: 'connecting', errorReason: null };
  hud.syncScreen(CONSEJO.id);

  assert.equal(overlayReconnectBtnEl.hidden, true);
  assert.equal(reconnectBtnEl.hidden, true);
  assert.equal(fakeDoc.activeElement, shareBtnEl);
  assert.deepEqual(
    focusLog,
    ['meeting-screen-share-btn'],
    'focus must jump directly to #meeting-screen-share-btn in one step',
  );

  // When screenOverlayReconnectBtnEl is absent, toolbar #meeting-screen-reconnect-btn acts as fallback
  const fallbackReconnectBtnEl = makeFocusableEl('meeting-screen-reconnect-btn');
  mockState = { ...mockState, status: 'failed', errorReason: 'connect_timeout' };
  const fallbackHud = createPrivateZoneHudController({
    slideReaderEl: makeFocusableEl('meeting-slide-reader'),
    screenOverlayEl: makeFocusableEl('meeting-screen-overlay'),
    screenReconnectBtnEl: fallbackReconnectBtnEl,
    screenShareBtnEl: makeFocusableEl('meeting-screen-share-btn'),
    getScreenState: () => mockState,
    getSelfId: () => 'v1',
  });
  fallbackHud.setActiveZone(CONSEJO);
  assert.equal(fallbackReconnectBtnEl.hidden, false);
});

test('#meeting-screen-sharer-tabs reuses keyed tabs, sets aria-controls & roving tabindex, supports arrow/Home/End navigation, and preserves focus across sharer updates', () => {
  setLocale('en');
  const fakeDoc = { activeElement: null };
  function makeEl(tagName, id = '') {
    const attrs = new Map();
    const listeners = new Map();
    const childNodes = [];
    const el = {
      id,
      tagName: tagName.toUpperCase(),
      type: '',
      className: '',
      hidden: false,
      disabled: false,
      inert: false,
      isConnected: true,
      textContent: '',
      tabIndex: 0,
      dataset: {},
      parentElement: null,
      ownerDocument: fakeDoc,
      childNodes,
      get children() {
        return childNodes;
      },
      setAttribute(k, v) {
        attrs.set(k, String(v));
        if (k === 'tabindex') el.tabIndex = Number.parseInt(v, 10);
      },
      getAttribute(k) {
        return attrs.get(k) ?? null;
      },
      insertBefore(node, ref) {
        const existing = childNodes.indexOf(node);
        if (existing !== -1) childNodes.splice(existing, 1);
        const refIdx = ref ? childNodes.indexOf(ref) : -1;
        if (refIdx === -1) childNodes.push(node);
        else childNodes.splice(refIdx, 0, node);
        node.parentElement = el;
        return node;
      },
      removeChild(node) {
        const idx = childNodes.indexOf(node);
        if (idx !== -1) childNodes.splice(idx, 1);
        if (node.parentElement === el) node.parentElement = null;
        if (fakeDoc.activeElement === node || node.contains?.(fakeDoc.activeElement)) {
          fakeDoc.activeElement = null;
        }
        return node;
      },
      remove() {
        el.parentElement?.removeChild(el);
      },
      contains(target) {
        if (target === el) return true;
        return childNodes.some((child) => child.contains?.(target));
      },
      addEventListener(type, fn) {
        const list = listeners.get(type) ?? [];
        list.push(fn);
        listeners.set(type, list);
      },
      dispatchEvent(event) {
        for (const fn of listeners.get(event.type) ?? []) fn(event);
      },
      focus() {
        fakeDoc.activeElement = el;
      },
    };
    return el;
  }
  fakeDoc.createElement = (tag) => makeEl(tag);

  const switcherEl = makeEl('div', 'meeting-screen-switcher');
  const sharerTabsEl = makeEl('div', 'meeting-screen-sharer-tabs');
  switcherEl.insertBefore(sharerTabsEl, null);
  const shareBtnEl = makeEl('button', 'meeting-screen-share-btn');
  const stopBtnEl = makeEl('button', 'meeting-screen-stop-btn');
  stopBtnEl.hidden = true;
  const screenToggleEl = makeEl('button', 'meeting-screen-toggle');

  let mockState = {
    role: 'viewer',
    status: 'live',
    spotId: CONSEJO.id,
    sessionId: 'sess-maria',
    selectedSessionId: 'sess-maria',
    presenterId: 'p-maria',
    presenterName: 'Maria',
    stream: null,
    hasAudio: false,
    viewerCount: 1,
    fps: 30,
    errorReason: null,
    isSupported: true,
    supportReason: 'ok',
    isPresenting: false,
    shares: [
      { sessionId: 'sess-maria', presenterId: 'p-maria', presenterName: 'Maria', startedAt: 1000 },
      { sessionId: 'sess-alex', presenterId: 'p-alex', presenterName: 'Alex', startedAt: 2000 },
    ],
    maxSharers: MEETING_SCREEN_MAX_SHARERS,
  };

  const selectedSessions = [];
  const hud = createPrivateZoneHudController({
    slideReaderEl: makeEl('div', 'meeting-slide-reader'),
    screenToggleEl,
    screenSwitcherEl: switcherEl,
    screenSharerTabsEl: sharerTabsEl,
    screenShareBtnEl: shareBtnEl,
    screenStopBtnEl: stopBtnEl,
    getScreenState: () => mockState,
    getSelfId: () => 'v1',
    onSelectScreenShare: (sessionId) => {
      selectedSessions.push(sessionId);
      mockState = { ...mockState, sessionId, selectedSessionId: sessionId };
      hud.syncScreen(CONSEJO.id);
    },
  });

  hud.setActiveZone(CONSEJO);
  assert.equal(sharerTabsEl.children.length, 2);
  const [mariaTab, alexTab] = sharerTabsEl.children;
  assert.equal(mariaTab.getAttribute('role'), 'tab');
  assert.equal(mariaTab.getAttribute('aria-controls'), 'meeting-screen-stage');
  assert.equal(mariaTab.getAttribute('aria-selected'), 'true');
  assert.equal(mariaTab.getAttribute('tabindex'), '0');
  assert.equal(alexTab.getAttribute('aria-controls'), 'meeting-screen-stage');
  assert.equal(alexTab.getAttribute('aria-selected'), 'false');
  assert.equal(alexTab.getAttribute('tabindex'), '-1');

  // ArrowRight moves focus and selection to Alex; ArrowRight wraps back to Maria
  mariaTab.focus();
  mariaTab.dispatchEvent({
    type: 'keydown',
    key: 'ArrowRight',
    preventDefault() {},
    stopPropagation() {},
  });
  assert.equal(fakeDoc.activeElement, alexTab);
  assert.equal(alexTab.getAttribute('aria-selected'), 'true');
  assert.equal(alexTab.getAttribute('tabindex'), '0');
  assert.equal(mariaTab.getAttribute('tabindex'), '-1');

  alexTab.dispatchEvent({
    type: 'keydown',
    key: 'ArrowRight',
    preventDefault() {},
    stopPropagation() {},
  });
  assert.equal(fakeDoc.activeElement, mariaTab);
  assert.equal(mariaTab.getAttribute('aria-selected'), 'true');

  // End -> Alex, Home -> Maria, ArrowLeft -> Alex
  mariaTab.dispatchEvent({
    type: 'keydown',
    key: 'End',
    preventDefault() {},
    stopPropagation() {},
  });
  assert.equal(fakeDoc.activeElement, alexTab);
  alexTab.dispatchEvent({
    type: 'keydown',
    key: 'Home',
    preventDefault() {},
    stopPropagation() {},
  });
  assert.equal(fakeDoc.activeElement, mariaTab);
  mariaTab.dispatchEvent({
    type: 'keydown',
    key: 'ArrowLeft',
    preventDefault() {},
    stopPropagation() {},
  });
  assert.equal(fakeDoc.activeElement, alexTab);

  // Another sharer joins and Alex renames -> existing tab nodes reused and focus stays on Alex
  mockState = {
    ...mockState,
    shares: [
      { sessionId: 'sess-maria', presenterId: 'p-maria', presenterName: 'Maria', startedAt: 1000 },
      {
        sessionId: 'sess-alex',
        presenterId: 'p-alex',
        presenterName: 'Alex (Host)',
        startedAt: 2000,
      },
      { sessionId: 'sess-sam', presenterId: 'p-sam', presenterName: 'Sam', startedAt: 3000 },
    ],
  };
  hud.syncScreen(CONSEJO.id);
  assert.equal(sharerTabsEl.children.length, 3);
  assert.equal(sharerTabsEl.children[0], mariaTab);
  assert.equal(sharerTabsEl.children[1], alexTab);
  const samTab = sharerTabsEl.children[2];
  assert.equal(alexTab.textContent, 'Alex (Host)');
  assert.equal(fakeDoc.activeElement, alexTab);

  // Focused sharer (Alex) stops sharing -> focus moves to adjacent sharer tab (Sam)
  mockState = {
    ...mockState,
    sessionId: 'sess-maria',
    selectedSessionId: 'sess-maria',
    shares: [
      { sessionId: 'sess-maria', presenterId: 'p-maria', presenterName: 'Maria', startedAt: 1000 },
      { sessionId: 'sess-sam', presenterId: 'p-sam', presenterName: 'Sam', startedAt: 3000 },
    ],
  };
  hud.syncScreen(CONSEJO.id);
  assert.equal(sharerTabsEl.children.length, 2);
  assert.equal(fakeDoc.activeElement, samTab);

  // All sharers stop -> switcher hides and focus moves to #meeting-screen-share-btn
  mockState = {
    ...mockState,
    role: 'idle',
    status: 'idle',
    sessionId: null,
    selectedSessionId: null,
    shares: [],
  };
  hud.syncScreen(CONSEJO.id);
  assert.equal(switcherEl.hidden, true);
  assert.equal(sharerTabsEl.children.length, 0);
  assert.equal(fakeDoc.activeElement, shareBtnEl);
  assert.deepEqual(selectedSessions, [
    'sess-alex',
    'sess-maria',
    'sess-alex',
    'sess-maria',
    'sess-alex',
  ]);
});
