import assert from 'node:assert/strict';
import test from 'node:test';
import {
  MEETING_SCREEN_ANNOTATION_POINTER_IDLE_MS,
  MEETING_SCREEN_ANNOTATION_STROKE_FADE_MS,
  MEETING_SCREEN_WS_NON_SIGNAL_MAX_BYTES,
  MEETING_WHITEBOARD_MAX_POINTS_PER_STROKE,
  validateMeetingScreenAnnotation,
} from '../shared/meeting.js';
import { spots } from '../shared/navigation.js';
import { MEETING_SLIDE_READER_HTML } from '../src/hud-meeting-reader.js';
import { createPrivateZoneHudController } from '../src/hud-meeting-runtime.js';
import {
  clientPointToVideoNormalized,
  computeVideoContentRect,
  createScreenAnnotationStore,
} from '../src/meeting-screen-annotation.js';
import { joinRoomClient, startRoomServer } from './helpers/room-ws-harness.js';

const CONSEJO = spots.find((s) => s.id === 'meeting-consejo');
const SERVER_OPTIONS = {
  maxPlayersPerIp: 24,
  maxConnectionsPerIp: 32,
  joinRateBurst: 32,
};

test('shared/meeting.js validates meeting_screen_annotation pointer, pointer_hide, and stroke payloads', () => {
  const ptr = validateMeetingScreenAnnotation({
    sessionId: 'sess-1',
    action: 'pointer',
    x: 0.251234,
    y: 0.759876,
    color: '#FABC45',
  });
  assert.deepEqual(ptr, {
    ok: true,
    action: 'pointer',
    sessionId: 'sess-1',
    x: 0.2512,
    y: 0.7599,
    color: '#fabc45',
  });

  assert.deepEqual(
    validateMeetingScreenAnnotation({ sessionId: 'sess-1', action: 'pointer_hide' }),
    { ok: true, action: 'pointer_hide', sessionId: 'sess-1' },
  );

  const strokeRes = validateMeetingScreenAnnotation({
    sessionId: 'sess-1',
    action: 'stroke',
    strokeId: 'p1-1',
    final: false,
    stroke: {
      tool: 'pen',
      color: '#3ce8c9',
      width: 2.5,
      points: [
        [0.1, 0.2],
        [0.3, 0.4],
      ],
    },
  });
  assert.equal(strokeRes.ok, true);
  assert.equal(strokeRes.strokeId, 'p1-1');
  assert.equal(strokeRes.final, false);
  assert.equal(strokeRes.stroke.points.length, 2);

  // Reject missing/invalid sessionId, action, coordinates, tool, color, and oversized point count
  assert.equal(validateMeetingScreenAnnotation({ action: 'pointer', x: 0.5, y: 0.5 }).ok, false);
  assert.equal(
    validateMeetingScreenAnnotation({ sessionId: 's'.repeat(65), action: 'pointer_hide' }).ok,
    false,
  );
  assert.equal(validateMeetingScreenAnnotation({ sessionId: 'sess-1', action: 'erase' }).ok, false);
  assert.equal(
    validateMeetingScreenAnnotation({ sessionId: 'sess-1', action: 'pointer', x: 1.2, y: 0.5 }).ok,
    false,
  );
  assert.equal(
    validateMeetingScreenAnnotation({ sessionId: 'sess-1', action: 'pointer', x: -0.1, y: 0.5 }).ok,
    false,
  );
  assert.equal(
    validateMeetingScreenAnnotation({
      sessionId: 'sess-1',
      action: 'pointer',
      x: 0.5,
      y: 0.5,
      color: '#ff0000',
    }).ok,
    false,
  );
  assert.equal(
    validateMeetingScreenAnnotation({
      sessionId: 'sess-1',
      action: 'stroke',
      stroke: { tool: 'eraser', color: '#3ce8c9', width: 8, points: [[0.2, 0.2]] },
    }).ok,
    false,
  );
  assert.equal(
    validateMeetingScreenAnnotation({
      sessionId: 'sess-1',
      action: 'stroke',
      stroke: {
        tool: 'pen',
        color: '#3ce8c9',
        width: 2.5,
        points: Array.from({ length: MEETING_WHITEBOARD_MAX_POINTS_PER_STROKE + 1 }, () => [
          0.5, 0.5,
        ]),
      },
    }).ok,
    false,
  );
});

test('computeVideoContentRect and clientPointToVideoNormalized align across letterboxing, pillarboxing, and fullscreen', () => {
  // Exact 16:9 match
  assert.deepEqual(computeVideoContentRect(640, 360, 1920, 1080), {
    left: 0,
    top: 0,
    width: 640,
    height: 360,
  });

  // 16:9 video in a 400x400 square stage -> letterboxed top/bottom
  const letterboxed = computeVideoContentRect(400, 400, 1600, 900);
  assert.equal(letterboxed.left, 0);
  assert.equal(letterboxed.width, 400);
  assert.equal(letterboxed.height, 225);
  assert.equal(letterboxed.top, 87.5);

  // 4:3 video in a 1920x1080 fullscreen stage -> pillarboxed left/right
  const pillarboxed = computeVideoContentRect(1920, 1080, 1200, 900);
  assert.equal(pillarboxed.top, 0);
  assert.equal(pillarboxed.height, 1080);
  assert.equal(pillarboxed.width, 1440);
  assert.equal(pillarboxed.left, 240);

  // Unknown video dimensions fall back to full stage
  assert.deepEqual(computeVideoContentRect(500, 280, 0, 0), {
    left: 0,
    top: 0,
    width: 500,
    height: 280,
  });

  // Point mapping in pillarboxed fullscreen stage
  const stageRect = { left: 0, top: 0, width: 1920, height: 1080 };
  // Inside left pillarbox margin (x = 100 < 240) returns null when unclamped, 0 when clamped
  assert.equal(clientPointToVideoNormalized(100, 540, stageRect, 1200, 900), null);
  assert.deepEqual(clientPointToVideoNormalized(100, 540, stageRect, 1200, 900, { clamp: true }), {
    x: 0,
    y: 0.5,
  });
  // Center of video frame (x = 240 + 720 = 960, y = 540) maps to (0.5, 0.5)
  assert.deepEqual(clientPointToVideoNormalized(960, 540, stageRect, 1200, 900), {
    x: 0.5,
    y: 0.5,
  });
});

test('createScreenAnnotationStore hides idle pointers after 2s, fades completed strokes linearly over 4s, and clears cleanly', () => {
  let now = 1_000;
  const store = createScreenAnnotationStore({ nowFn: () => now });

  store.setPointer({
    authorId: 'p1',
    authorName: 'Alex',
    x: 0.4,
    y: 0.6,
    color: '#fabc45',
    now,
  });
  store.addStrokeSegment({
    id: 'p2-1',
    authorId: 'p2',
    authorName: 'Maya',
    stroke: {
      color: '#3ce8c9',
      width: 2.5,
      points: [
        [0.1, 0.1],
        [0.2, 0.2],
      ],
    },
    final: false,
    now,
  });

  assert.equal(store.getPointers(now).length, 1);
  assert.equal(store.getStrokes(now).length, 1);
  assert.equal(store.getStrokeAlpha(store.getStrokes(now)[0], now), 1);

  // Append final segment at t = 1500
  now = 1_500;
  store.addStrokeSegment({
    id: 'p2-1',
    authorId: 'p2',
    authorName: 'Maya',
    stroke: {
      color: '#3ce8c9',
      width: 2.5,
      points: [
        [0.2, 0.2],
        [0.35, 0.3],
      ],
    },
    final: true,
    now,
  });
  const merged = store.getStrokes(now)[0];
  assert.equal(merged.points.length, 3);
  assert.equal(store.getStrokeAlpha(merged, now), 1);

  // At t = 3000 (2000ms since pointer update), pointer expires; stroke is 1500ms into 4000ms fade
  now = 1_000 + MEETING_SCREEN_ANNOTATION_POINTER_IDLE_MS;
  assert.equal(store.getPointers(now).length, 0);
  const strokeMid = store.getStrokes(now)[0];
  assert.ok(strokeMid);
  assert.equal(
    Number(store.getStrokeAlpha(strokeMid, now).toFixed(4)),
    Number((1 - 1_500 / MEETING_SCREEN_ANNOTATION_STROKE_FADE_MS).toFixed(4)),
  );

  // Halfway through 4s fade (t = 1500 + 2000 = 3500) -> alpha = 0.5
  now = 3_500;
  assert.equal(store.getStrokeAlpha(strokeMid, now), 0.5);

  // At t = 1500 + 4000 = 5500 -> stroke fully faded and pruned
  now = 1_500 + MEETING_SCREEN_ANNOTATION_STROKE_FADE_MS;
  assert.equal(store.getStrokes(now).length, 0);
  assert.equal(store.hasActive(), false);

  // removeAuthor and clear
  store.setPointer({ authorId: 'p3', authorName: 'Blocked', x: 0.2, y: 0.2, now });
  store.addStrokeSegment({
    id: 'p3-1',
    authorId: 'p3',
    authorName: 'Blocked',
    stroke: { color: '#3ce8c9', width: 2.5, points: [[0.2, 0.2]] },
    final: true,
    now,
  });
  assert.equal(store.removeAuthor('p3'), true);
  assert.equal(store.hasActive(), false);

  store.setPointer({ authorId: 'p1', authorName: 'Alex', x: 0.5, y: 0.5, now });
  assert.equal(store.clear(), true);
  assert.equal(store.hasActive(), false);
});

test('server/room.js relays ephemeral meeting_screen_annotation, validates session & size, enforces rate limits, and filters blocked peers', async (t) => {
  const { origin } = await startRoomServer(t, {
    ...SERVER_OPTIONS,
    meetingScreenAnnotationBurst: 3,
    meetingScreenAnnotationIntervalMs: 5_000,
  });

  const presenter = await joinRoomClient(t, origin, 'Alex', {
    roomId: 'screen-annotate-room',
    spotId: CONSEJO.id,
  });
  const viewer = await joinRoomClient(t, origin, 'Maya', {
    roomId: 'screen-annotate-room',
    spotId: CONSEJO.id,
  });
  const blockedViewer = await joinRoomClient(t, origin, 'Blocked', {
    roomId: 'screen-annotate-room',
    spotId: CONSEJO.id,
  });
  const outsider = await joinRoomClient(t, origin, 'Sofia', {
    roomId: 'screen-annotate-room',
  });

  // Presenter blocks blockedViewer? No, viewer blocks blockedViewer so blockedViewer doesn't receive viewer's strokes
  viewer.send({ type: 'block_peer', targetId: blockedViewer.id, blocked: true });
  await new Promise((r) => setTimeout(r, 40));

  // Start screen share
  presenter.send({ type: 'meeting_screen', action: 'start', spotId: CONSEJO.id });
  const startMsg = await presenter.nextPacket(
    (m) => m.type === 'meeting_screen' && m.action === 'start',
  );
  await viewer.nextPacket((m) => m.type === 'meeting_screen' && m.action === 'start');
  await blockedViewer.nextPacket((m) => m.type === 'meeting_screen' && m.action === 'start');
  const sessionId = startMsg.screen.sessionId;

  // 1. Presenter sends pointer -> viewer and blockedViewer receive it; presenter and outsider do not
  presenter.send({
    type: 'meeting_screen_annotation',
    spotId: CONSEJO.id,
    sessionId,
    action: 'pointer',
    x: 0.42,
    y: 0.68,
    color: '#fabc45',
  });
  const relayedPtr = await viewer.nextPacket('meeting_screen_annotation');
  assert.equal(relayedPtr.action, 'pointer');
  assert.equal(relayedPtr.authorId, presenter.id);
  assert.equal(relayedPtr.authorName, 'Alex');
  assert.equal(relayedPtr.x, 0.42);
  assert.equal(relayedPtr.y, 0.68);
  assert.equal(relayedPtr.sessionId, sessionId);

  const blockedGotPresenterPtr = await blockedViewer.nextPacket('meeting_screen_annotation');
  assert.equal(blockedGotPresenterPtr.authorId, presenter.id);

  // 2. Viewer sends fading stroke -> presenter receives it, blockedViewer and outsider do NOT
  viewer.send({
    type: 'meeting_screen_annotation',
    spotId: CONSEJO.id,
    sessionId,
    action: 'stroke',
    strokeId: 'maya-1',
    final: true,
    stroke: {
      tool: 'pen',
      color: '#3ce8c9',
      width: 2.5,
      points: [
        [0.15, 0.25],
        [0.45, 0.35],
      ],
    },
  });
  const relayedStroke = await presenter.nextPacket('meeting_screen_annotation');
  assert.equal(relayedStroke.action, 'stroke');
  assert.equal(relayedStroke.authorId, viewer.id);
  assert.equal(relayedStroke.authorName, 'Maya');
  assert.equal(relayedStroke.strokeId, 'maya-1');
  assert.equal(relayedStroke.final, true);
  assert.deepEqual(relayedStroke.stroke.points, [
    [0.15, 0.25],
    [0.45, 0.35],
  ]);

  await new Promise((r) => setTimeout(r, 80));
  assert.equal(
    blockedViewer.inbox.some(
      (m) => m.type === 'meeting_screen_annotation' && m.authorId === viewer.id,
    ),
    false,
    'Blocked peer must not receive annotations from blocking viewer',
  );
  assert.equal(
    outsider.inbox.some((m) => m.type === 'meeting_screen_annotation'),
    false,
    'Outsider must not receive screen annotations',
  );

  // 3. Invalid sessionId, invalid coordinates, outsider sender, and oversized payload (> 2 KiB) are dropped
  const beforeInvalidCount = viewer.inbox.filter(
    (m) => m.type === 'meeting_screen_annotation',
  ).length;
  presenter.send({
    type: 'meeting_screen_annotation',
    spotId: CONSEJO.id,
    sessionId: 'wrong-session',
    action: 'pointer',
    x: 0.5,
    y: 0.5,
  });
  presenter.send({
    type: 'meeting_screen_annotation',
    spotId: CONSEJO.id,
    sessionId,
    action: 'pointer',
    x: 1.5,
    y: 0.5,
  });
  outsider.send({
    type: 'meeting_screen_annotation',
    spotId: CONSEJO.id,
    sessionId,
    action: 'pointer',
    x: 0.5,
    y: 0.5,
  });
  presenter.send({
    type: 'meeting_screen_annotation',
    spotId: CONSEJO.id,
    sessionId,
    action: 'stroke',
    stroke: {
      tool: 'pen',
      color: '#3ce8c9',
      width: 2.5,
      points: Array.from({ length: 120 }, () => [0.1234, 0.5678]),
    },
    padding: 'x'.repeat(MEETING_SCREEN_WS_NON_SIGNAL_MAX_BYTES),
  });
  await new Promise((r) => setTimeout(r, 80));
  assert.equal(
    viewer.inbox.filter((m) => m.type === 'meeting_screen_annotation').length,
    beforeInvalidCount,
    'Invalid, outsider, and oversized annotations must be dropped',
  );

  // 4. Per-peer token bucket rate limit (burst = 3; presenter already used 1 which nextPacket consumed -> 2 more allowed, rest dropped)
  for (let i = 0; i < 4; i += 1) {
    presenter.send({
      type: 'meeting_screen_annotation',
      spotId: CONSEJO.id,
      sessionId,
      action: 'pointer',
      x: 0.1 + i * 0.1,
      y: 0.5,
    });
  }
  await new Promise((r) => setTimeout(r, 100));
  const afterBurstCount = viewer.inbox.filter(
    (m) => m.type === 'meeting_screen_annotation' && m.authorId === presenter.id,
  ).length;
  assert.equal(afterBurstCount, 2, 'Server must enforce per-peer annotation rate limit burst');
});

test('HUD markup and createPrivateZoneHudController expose annotation canvas, pointer layer, and live-only mode controls', () => {
  assert.ok(MEETING_SLIDE_READER_HTML.includes('id="meeting-screen-annotation-canvas"'));
  assert.ok(MEETING_SLIDE_READER_HTML.includes('id="meeting-screen-pointers-layer"'));
  assert.ok(MEETING_SLIDE_READER_HTML.includes('id="meeting-screen-annotate-off"'));
  assert.ok(MEETING_SLIDE_READER_HTML.includes('id="meeting-screen-annotate-pointer"'));
  assert.ok(MEETING_SLIDE_READER_HTML.includes('id="meeting-screen-annotate-draw"'));
  assert.ok(MEETING_SLIDE_READER_HTML.includes('id="meeting-screen-annotate-hint"'));

  function makeBtn() {
    const attrs = new Map();
    return {
      disabled: false,
      hidden: false,
      textContent: '',
      dataset: {},
      setAttribute(k, v) {
        attrs.set(k, String(v));
      },
      getAttribute(k) {
        return attrs.get(k) ?? null;
      },
    };
  }

  let screenState = {
    role: 'idle',
    status: 'idle',
    spotId: null,
    sessionId: null,
    stream: null,
    hasAudio: false,
    viewerCount: 0,
    fps: 30,
    isSupported: true,
    supportReason: 'ok',
  };
  let mode = 'off';
  const sessionChanges = [];
  const stageEl = { dataset: { state: 'idle', annotationMode: 'off' } };
  const videoEl = { muted: true, srcObject: null, play: () => Promise.resolve() };
  const offBtn = makeBtn();
  const pointerBtn = makeBtn();
  const drawBtn = makeBtn();

  const ctrl = createPrivateZoneHudController({
    screenStageEl: stageEl,
    screenVideoEl: videoEl,
    screenAnnotateOffEl: offBtn,
    screenAnnotatePointerEl: pointerBtn,
    screenAnnotateDrawEl: drawBtn,
    getScreenState: () => screenState,
    getScreenAnnotationMode: () => mode,
    onScreenSessionChange: (key) => {
      sessionChanges.push(key);
      mode = 'off';
    },
  });

  // Idle: controls disabled and mode stays 'off'
  ctrl.setActiveZone(CONSEJO);
  assert.equal(offBtn.disabled, true);
  assert.equal(pointerBtn.disabled, true);
  assert.equal(drawBtn.disabled, true);
  assert.equal(stageEl.dataset.annotationMode, 'off');

  // Live: controls enabled and reflect active mode
  screenState = {
    ...screenState,
    role: 'presenter',
    status: 'live',
    spotId: CONSEJO.id,
    sessionId: 'sess-live',
    stream: { id: 'mock-stream' },
  };
  ctrl.syncScreen(CONSEJO.id);
  assert.equal(offBtn.disabled, false);
  assert.equal(pointerBtn.disabled, false);
  assert.equal(drawBtn.disabled, false);
  assert.equal(offBtn.getAttribute('aria-pressed'), 'true');

  mode = 'draw';
  ctrl.syncScreen(CONSEJO.id);
  assert.equal(stageEl.dataset.annotationMode, 'draw');
  assert.equal(drawBtn.getAttribute('aria-pressed'), 'true');
  assert.equal(offBtn.getAttribute('aria-pressed'), 'false');

  // Stop sharing: session change resets mode to 'off' and disables controls
  screenState = {
    ...screenState,
    role: 'idle',
    status: 'idle',
    sessionId: null,
    stream: null,
  };
  ctrl.syncScreen(CONSEJO.id);
  assert.equal(stageEl.dataset.annotationMode, 'off');
  assert.equal(offBtn.disabled, true);
  assert.equal(drawBtn.disabled, true);
  assert.equal(sessionChanges.at(-1), null);
});
