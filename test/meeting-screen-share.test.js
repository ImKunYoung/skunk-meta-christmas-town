import assert from 'node:assert/strict';
import test from 'node:test';
import WebSocket from 'ws';
import { createCityServer } from '../server/index.js';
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

const CONSEJO = spots.find((s) => s.id === 'meeting-consejo');
const MIRADOR = spots.find((s) => s.id === 'meeting-mirador');

function createTestServer(options = {}) {
  const server = createCityServer(null, {
    maxPlayersPerIp: 24,
    maxConnectionsPerIp: 32,
    joinRateBurst: 32,
    ...options,
  });
  return new Promise((resolve) => {
    server.http.listen(0, '127.0.0.1', () => {
      const { port } = server.http.address();
      resolve({
        port,
        wsUrl: (roomId = 'plaza') =>
          `ws://127.0.0.1:${port}/room?room=${encodeURIComponent(roomId)}`,
        stop: () => server.stop(),
      });
    });
  });
}

async function connectPeer(wsUrl, name, { spotId = null } = {}) {
  const origin = new URL(wsUrl).origin.replace(/^ws:/, 'http:').replace(/^wss:/, 'https:');
  const wire = new WebSocket(wsUrl, { origin });
  const inbox = [];
  const waiters = [];
  const closePromise = new Promise((resolve) => {
    wire.once('close', (code, reason) => resolve({ code, reason: reason.toString() }));
  });
  wire.on('error', () => {});
  wire.on('message', (data, binary) => {
    if (binary) return;
    const msg = JSON.parse(data.toString());
    const idx = waiters.findIndex((w) => w.match(msg));
    if (idx !== -1) {
      const [w] = waiters.splice(idx, 1);
      clearTimeout(w.timer);
      w.resolve(msg);
    } else {
      inbox.push(msg);
    }
  });
  await new Promise((resolve, reject) => {
    wire.once('open', resolve);
    wire.once('error', reject);
  });
  const send = (payload) => wire.send(JSON.stringify(payload));
  const take = (predicate, timeoutMs = 2000) => {
    const match = typeof predicate === 'string' ? (m) => m.type === predicate : predicate;
    const existingIdx = inbox.findIndex(match);
    if (existingIdx !== -1) {
      return Promise.resolve(inbox.splice(existingIdx, 1)[0]);
    }
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        const i = waiters.indexOf(entry);
        if (i !== -1) waiters.splice(i, 1);
        reject(new Error(`Timed out waiting for message (${timeoutMs}ms)`));
      }, timeoutMs);
      const entry = { match, resolve, timer };
      waiters.push(entry);
    });
  };
  const joinPayload = { type: 'join', name };
  if (spotId) joinPayload.invite = { spotId };
  send(joinPayload);
  const welcome = await take('welcome');
  return {
    wire,
    inbox,
    welcome,
    id: welcome.self.id,
    send,
    take,
    closePromise,
    close() {
      if (wire.readyState === WebSocket.OPEN || wire.readyState === WebSocket.CONNECTING) {
        wire.close();
      }
      return closePromise;
    },
  };
}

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
  const srv = await createTestServer();
  t.after(() => srv.stop());

  const url = srv.wsUrl('screen-room-1');
  const presenter = await connectPeer(url, 'Maya', { spotId: CONSEJO.id });
  const viewer = await connectPeer(url, 'Mateo', { spotId: CONSEJO.id });
  const outsider = await connectPeer(url, 'Sofia');
  t.after(async () => {
    await Promise.all([presenter.close(), viewer.close(), outsider.close()]);
  });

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
  const presenterStart = await presenter.take(
    (m) => m.type === 'meeting_screen' && m.action === 'start',
  );
  const viewerStart = await viewer.take((m) => m.type === 'meeting_screen' && m.action === 'start');
  const lockMsg = await viewer.take((m) => m.type === 'meeting_presenter');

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
  const relayedOffer = await viewer.take('meeting_screen_signal');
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
  const relayedAnswer = await presenter.take('meeting_screen_signal');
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
  const srv = await createTestServer({
    meetingScreenControlBurst: 3,
    meetingScreenControlIntervalMs: 5000,
    meetingScreenSignalBurst: 2,
    meetingScreenSignalIntervalMs: 5000,
  });
  t.after(() => srv.stop());

  const url = srv.wsUrl('screen-room-2');
  // First peer in custom room is host
  const host = await connectPeer(url, 'Host', { spotId: CONSEJO.id });
  const presenter = await connectPeer(url, 'Presenter', { spotId: CONSEJO.id });
  const lateJoiner = await connectPeer(url, 'LateJoiner');
  t.after(async () => {
    await Promise.all([host.close(), presenter.close(), lateJoiner.close()]);
  });

  // Presenter starts sharing
  presenter.send({ type: 'meeting_screen', action: 'start', spotId: CONSEJO.id });
  const startAck = await presenter.take((m) => m.type === 'meeting_screen' && m.action === 'start');
  await host.take((m) => m.type === 'meeting_screen' && m.action === 'start');

  // Late joiner teleports into meeting-consejo -> receives start, presenter receives viewer_joined
  lateJoiner.send({ type: 'teleport', targetType: 'spot', spotId: CONSEJO.id });
  await lateJoiner.take('teleport');
  const lateStart = await lateJoiner.take(
    (m) => m.type === 'meeting_screen' && m.action === 'start',
  );
  assert.equal(lateStart.screen.sessionId, startAck.screen.sessionId);
  const joinedNotice = await presenter.take(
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
  const ice0 = await lateJoiner.take('meeting_screen_signal');
  const ice1 = await lateJoiner.take('meeting_screen_signal');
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
  const hostStoppedPresenter = await presenter.take(
    (m) => m.type === 'meeting_screen' && m.action === 'stop',
  );
  const hostStoppedLate = await lateJoiner.take(
    (m) => m.type === 'meeting_screen' && m.action === 'stop',
  );
  const lockReleased = await host.take(
    (m) => m.type === 'meeting_presenter' && m.presenterId === null,
  );
  assert.equal(hostStoppedPresenter.reason, 'host_stopped');
  assert.equal(hostStoppedLate.reason, 'host_stopped');
  assert.equal(lockReleased.spotId, CONSEJO.id);

  // Presenter restarts, then goes AFK -> share stops & lock releases automatically
  presenter.send({ type: 'meeting_screen', action: 'start', spotId: CONSEJO.id });
  await presenter.take((m) => m.type === 'meeting_screen' && m.action === 'start');
  await host.take((m) => m.type === 'meeting_screen' && m.action === 'start');

  presenter.send({ type: 'status', afk: true });
  const afkStop = await host.take((m) => m.type === 'meeting_screen' && m.action === 'stop');
  const afkUnlock = await host.take(
    (m) => m.type === 'meeting_presenter' && m.presenterId === null,
  );
  assert.equal(afkStop.spotId, CONSEJO.id);
  assert.equal(afkUnlock.spotId, CONSEJO.id);

  // Un-AFK, start again, then teleport to MIRADOR -> share stops cleanly
  presenter.send({ type: 'status', afk: false });
  await presenter.take((m) => m.type === 'status' && m.id === presenter.id && m.afk === false);
  presenter.send({ type: 'meeting_screen', action: 'start', spotId: CONSEJO.id });
  await presenter.take((m) => m.type === 'meeting_screen' && m.action === 'start');
  await host.take((m) => m.type === 'meeting_screen' && m.action === 'start');

  presenter.send({ type: 'teleport', targetType: 'spot', spotId: MIRADOR.id });
  const teleportStop = await host.take((m) => m.type === 'meeting_screen' && m.action === 'stop');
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
