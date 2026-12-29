import assert from 'node:assert/strict';
import test from 'node:test';
import {
  computeScreenShareViewerBitrate,
  DEFAULT_MEETING_ICE_SERVERS,
  MEETING_SCREEN_ICE_CANDIDATE_MAX_LENGTH,
  MEETING_SCREEN_MAX_TOTAL_BITRATE_BPS,
  MEETING_SCREEN_MIN_VIEWER_BITRATE_BPS,
  MEETING_SCREEN_SDP_MAX_LENGTH,
  MEETING_SCREEN_WS_NON_SIGNAL_MAX_BYTES,
  normalizeMeetingScreenShare,
  parseIceServersConfig,
  validateMeetingScreenAction,
  validateMeetingScreenSignal,
} from '../shared/meeting.js';
import { spots } from '../shared/navigation.js';
import { MEETING_SLIDE_READER_HTML } from '../src/hud-meeting-reader.js';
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

  // Mismatched SDP type rejected
  assert.equal(
    validateMeetingScreenSignal({
      targetId: 'peer-2',
      sessionId: 'sess-1',
      signalType: 'offer',
      sdp: { type: 'answer', sdp: 'v=0' },
    }).ok,
    false,
  );

  // Oversized SDP rejected
  assert.equal(
    validateMeetingScreenSignal({
      targetId: 'peer-2',
      sessionId: 'sess-1',
      signalType: 'offer',
      sdp: { type: 'offer', sdp: 'a'.repeat(MEETING_SCREEN_SDP_MAX_LENGTH + 1) },
    }).ok,
    false,
  );

  // Valid ICE candidate & null end-of-candidates
  assert.equal(
    validateMeetingScreenSignal({
      targetId: 'peer-2',
      sessionId: 'sess-1',
      signalType: 'ice',
      candidate: {
        candidate: 'candidate:1 1 udp 2122260223 127.0.0.1 54321 typ host',
        sdpMid: '0',
        sdpMLineIndex: 0,
      },
    }).ok,
    true,
  );
  assert.equal(
    validateMeetingScreenSignal({
      targetId: 'peer-2',
      sessionId: 'sess-1',
      signalType: 'ice',
      candidate: null,
    }).ok,
    true,
  );

  // Oversized ICE candidate rejected
  assert.equal(
    validateMeetingScreenSignal({
      targetId: 'peer-2',
      sessionId: 'sess-1',
      signalType: 'ice',
      candidate: { candidate: 'c'.repeat(MEETING_SCREEN_ICE_CANDIDATE_MAX_LENGTH + 1) },
    }).ok,
    false,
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

  // Presenter starts screen share in meeting-consejo
  presenter.send({ type: 'meeting_screen', action: 'start', spotId: CONSEJO.id });
  const presenterStart = await presenter.nextPacket(
    (m) => m.type === 'meeting_screen' && m.action === 'start',
  );
  const viewerStart = await viewer.nextPacket(
    (m) => m.type === 'meeting_screen' && m.action === 'start',
  );
  const lockMsg = await viewer.nextPacket((m) => m.type === 'meeting_presenter');

  assert.equal(presenterStart.spotId, CONSEJO.id);
  assert.equal(presenterStart.screen.presenterId, presenter.id);
  assert.deepEqual(presenterStart.viewerIds, [viewer.id]);
  assert.equal(viewerStart.screen.sessionId, presenterStart.screen.sessionId);
  assert.equal(lockMsg.presenterId, presenter.id);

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

  // Host force-stops presenter's share -> everyone gets stop and presenter lock releases
  host.send({ type: 'meeting_screen', action: 'stop', spotId: CONSEJO.id });
  const hostStoppedPresenter = await presenter.nextPacket(
    (m) => m.type === 'meeting_screen' && m.action === 'stop',
  );
  const hostStoppedLate = await lateJoiner.nextPacket(
    (m) => m.type === 'meeting_screen' && m.action === 'stop',
  );
  const lockReleased = await host.nextPacket(
    (m) => m.type === 'meeting_presenter' && m.presenterId === null,
  );
  assert.equal(hostStoppedPresenter.reason, 'host_stopped');
  assert.equal(hostStoppedLate.reason, 'host_stopped');
  assert.equal(lockReleased.spotId, CONSEJO.id);

  // Presenter restarts, then goes AFK -> share stops & lock releases automatically
  presenter.send({ type: 'meeting_screen', action: 'start', spotId: CONSEJO.id });
  await presenter.nextPacket((m) => m.type === 'meeting_screen' && m.action === 'start');
  await host.nextPacket((m) => m.type === 'meeting_screen' && m.action === 'start');

  presenter.send({ type: 'status', afk: true });
  const afkStop = await host.nextPacket((m) => m.type === 'meeting_screen' && m.action === 'stop');
  const afkUnlock = await host.nextPacket(
    (m) => m.type === 'meeting_presenter' && m.presenterId === null,
  );
  assert.equal(afkStop.spotId, CONSEJO.id);
  assert.equal(afkUnlock.spotId, CONSEJO.id);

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

test('MEETING_SLIDE_READER_HTML exposes Screen tab, 16:9 video stage, and share/stop/fullscreen/PiP controls', () => {
  assert.match(MEETING_SLIDE_READER_HTML, /id="meeting-screen-toggle"[^>]*role="tab"/);
  assert.match(MEETING_SLIDE_READER_HTML, /id="meeting-screen-body"[^>]*role="tabpanel"/);
  assert.match(MEETING_SLIDE_READER_HTML, /<video[^>]*id="meeting-screen-video"/);
  assert.match(MEETING_SLIDE_READER_HTML, /id="meeting-screen-share-btn"/);
  assert.match(MEETING_SLIDE_READER_HTML, /id="meeting-screen-stop-btn"/);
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
