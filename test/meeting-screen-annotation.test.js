import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import '../src/i18n.js';
import {
  MEETING_SCREEN_ANNOTATION_MAX_POINTS_PER_SEGMENT,
  MEETING_SCREEN_ANNOTATION_MAX_POINTS_PER_STROKE,
  MEETING_SCREEN_ANNOTATION_MAX_STROKE_LIFETIME_MS,
  MEETING_SCREEN_ANNOTATION_MAX_STROKES_PER_AUTHOR,
  MEETING_SCREEN_ANNOTATION_POINTER_IDLE_MS,
  MEETING_SCREEN_ANNOTATION_STROKE_FADE_MS,
  MEETING_SCREEN_WS_NON_SIGNAL_MAX_BYTES,
  MEETING_WHITEBOARD_MAX_POINTS_PER_STROKE,
  validateMeetingScreenAnnotation,
} from '../shared/meeting.js';
import { spots } from '../shared/navigation.js';
import { MEETING_SLIDE_READER_HTML as BASE_MEETING_SLIDE_READER_HTML } from '../src/hud-meeting-reader.js';
import * as screenToolModule from '../src/meeting-screen-tool.js';

const MEETING_SLIDE_READER_HTML = `${BASE_MEETING_SLIDE_READER_HTML}\n${screenToolModule.MEETING_SCREEN_BODY_HTML}`;

import {
  createPrivateZoneHudController as baseCreatePrivateZoneHudController,
  createPrivateMeetingRuntime,
} from '../src/hud-meeting-runtime.js';
import {
  clampScreenViewport,
  clientPointToVideoNormalized,
  computeAnchoredScreenViewport,
  computeVideoContentRect,
  createScreenAnnotationStore,
  formatScreenVideoTransform,
  renderScreenAnnotationCanvas,
  renderScreenPointersLayer,
} from '../src/meeting-screen-annotation.js';
import { joinRoomClient, startRoomServer } from './helpers/room-ws-harness.js';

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
  const maxSegmentRes = validateMeetingScreenAnnotation({
    sessionId: 'sess-1',
    action: 'stroke',
    stroke: {
      tool: 'pen',
      color: '#3ce8c9',
      width: 2.5,
      points: Array.from({ length: MEETING_SCREEN_ANNOTATION_MAX_POINTS_PER_SEGMENT }, (_, idx) => [
        (idx % 10) / 10,
        Math.floor(idx / 10) / 10,
      ]),
    },
  });
  assert.equal(maxSegmentRes.ok, true);
  assert.equal(
    maxSegmentRes.stroke.points.length,
    MEETING_SCREEN_ANNOTATION_MAX_POINTS_PER_SEGMENT,
  );

  const overSegmentRes = validateMeetingScreenAnnotation({
    sessionId: 'sess-1',
    action: 'stroke',
    stroke: {
      tool: 'pen',
      color: '#3ce8c9',
      width: 2.5,
      points: Array.from({ length: MEETING_SCREEN_ANNOTATION_MAX_POINTS_PER_SEGMENT + 1 }, () => [
        0.5, 0.5,
      ]),
    },
  });
  assert.equal(overSegmentRes.ok, false);
  assert.equal(overSegmentRes.error, 'stroke_points_limit');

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

test('createScreenAnnotationStore caps stroke points at 512, keeps completedAt immutable, evicts oldest per-author strokes, and prunes by createdAt lifetime', () => {
  let now = 10_000;
  const store = createScreenAnnotationStore({ nowFn: () => now });

  // 1. Repeated final: false segments cap at MEETING_SCREEN_ANNOTATION_MAX_POINTS_PER_STROKE (512) and auto-finalize
  const makeSegmentPoints = (segIndex, count) =>
    Array.from({ length: count }, (_, idx) => {
      const globalIdx = segIndex * count + idx;
      return [
        Number((((globalIdx % 100) + 1) / 101).toFixed(4)),
        Number(((Math.floor(globalIdx / 100) + 1) / 101).toFixed(4)),
      ];
    });

  for (let seg = 0; seg < 20; seg += 1) {
    now = 10_000 + seg * 100;
    store.addStrokeSegment({
      id: 'capped-stroke',
      authorId: 'p1',
      authorName: 'Alex',
      stroke: {
        color: '#3ce8c9',
        width: 2.5,
        points: makeSegmentPoints(seg, MEETING_SCREEN_ANNOTATION_MAX_POINTS_PER_SEGMENT),
      },
      final: false,
      now,
    });
  }

  const capped = store.getStrokes(now).find((s) => s.id === 'capped-stroke');
  assert.ok(capped);
  assert.equal(capped.points.length, MEETING_SCREEN_ANNOTATION_MAX_POINTS_PER_STROKE);
  const finalizedAt = capped.completedAt;
  assert.equal(
    finalizedAt,
    10_000 + 15 * 100,
    'Stroke should auto-finalize on the 16th 32-point segment',
  );

  // Late final: false and final: true packets must not resurrect or shift completedAt
  now = finalizedAt + 1_000;
  assert.equal(
    store.addStrokeSegment({
      id: 'capped-stroke',
      authorId: 'p1',
      authorName: 'Alex',
      stroke: { color: '#3ce8c9', width: 2.5, points: [[0.9, 0.9]] },
      final: false,
      now,
    }),
    false,
  );
  assert.equal(
    store.addStrokeSegment({
      id: 'capped-stroke',
      authorId: 'p1',
      authorName: 'Alex',
      stroke: { color: '#3ce8c9', width: 2.5, points: [[0.91, 0.91]] },
      final: true,
      now,
    }),
    false,
  );
  assert.equal(capped.completedAt, finalizedAt);
  assert.equal(capped.points.length, MEETING_SCREEN_ANNOTATION_MAX_POINTS_PER_STROKE);

  // Clean fade-out after fadeMs
  now = finalizedAt + MEETING_SCREEN_ANNOTATION_STROKE_FADE_MS;
  assert.equal(store.getStrokes(now).length, 0);

  // 2. Per-author eviction keeps at most MEETING_SCREEN_ANNOTATION_MAX_STROKES_PER_AUTHOR (24) strokes per author
  now = 30_000;
  store.addStrokeSegment({
    id: 'other-author-stroke',
    authorId: 'p2',
    authorName: 'Maya',
    stroke: { color: '#fabc45', width: 2.5, points: [[0.5, 0.5]] },
    final: false,
    now,
  });
  for (let i = 0; i < MEETING_SCREEN_ANNOTATION_MAX_STROKES_PER_AUTHOR + 5; i += 1) {
    store.addStrokeSegment({
      id: `p1-s-${i}`,
      authorId: 'p1',
      authorName: 'Alex',
      stroke: { color: '#3ce8c9', width: 2.5, points: [[0.1 + i * 0.01, 0.2]] },
      final: false,
      now: now + i,
    });
  }
  const activeStrokes = store.getStrokes(now + 100);
  const p1Strokes = activeStrokes.filter((s) => s.authorId === 'p1');
  const p2Strokes = activeStrokes.filter((s) => s.authorId === 'p2');
  assert.equal(p1Strokes.length, MEETING_SCREEN_ANNOTATION_MAX_STROKES_PER_AUTHOR);
  assert.equal(p1Strokes[0].id, 'p1-s-5', 'Oldest strokes from p1 must be evicted first');
  assert.equal(
    p1Strokes[p1Strokes.length - 1].id,
    `p1-s-${MEETING_SCREEN_ANNOTATION_MAX_STROKES_PER_AUTHOR + 4}`,
  );
  assert.equal(p2Strokes.length, 1, 'Other authors strokes must not be evicted by p1 cap');

  // 3. Absolute createdAt lifetime prunes unfinalized stroke even if updatedAt is continuously refreshed
  store.clear();
  const startAt = 50_000;
  for (let step = 0; step < 6; step += 1) {
    const t = startAt + step * 2_000;
    store.addStrokeSegment({
      id: 'long-lived',
      authorId: 'p1',
      authorName: 'Alex',
      stroke: { color: '#3ce8c9', width: 2.5, points: [[0.1 + step * 0.05, 0.3]] },
      final: false,
      now: t,
    });
  }
  // At t = startAt + 11_999 (updatedAt was at +10_000, well within orphanCutoff), stroke is still active
  assert.equal(
    store.prune(startAt + MEETING_SCREEN_ANNOTATION_MAX_STROKE_LIFETIME_MS - 1).changed,
    false,
  );
  assert.equal(
    store.getStrokes(startAt + MEETING_SCREEN_ANNOTATION_MAX_STROKE_LIFETIME_MS - 1).length,
    1,
  );

  // At t = startAt + 12_000 (lifetime reached despite recent updatedAt), prune removes it
  const pruned = store.prune(startAt + MEETING_SCREEN_ANNOTATION_MAX_STROKE_LIFETIME_MS);
  assert.equal(pruned.changed, true);
  assert.equal(pruned.hasActive, false);
});

test('server/room.js drops >32-point annotation segments and relayed final:false strokes stay capped and expire by lifetime', async (t) => {
  const { origin } = await startRoomServer(t, {
    ...SERVER_OPTIONS,
    meetingScreenAnnotationBurst: 64,
    meetingScreenAnnotationIntervalMs: 10,
  });

  const presenter = await joinRoomClient(t, origin, 'Alex', {
    roomId: 'screen-annotate-cap-room',
    spotId: CONSEJO.id,
  });
  const viewer = await joinRoomClient(t, origin, 'Maya', {
    roomId: 'screen-annotate-cap-room',
    spotId: CONSEJO.id,
  });

  presenter.send({ type: 'meeting_screen', action: 'start', spotId: CONSEJO.id });
  const startMsg = await presenter.nextPacket(
    (m) => m.type === 'meeting_screen' && m.action === 'start',
  );
  await viewer.nextPacket((m) => m.type === 'meeting_screen' && m.action === 'start');
  const sessionId = startMsg.screen.sessionId;

  const makePoints = (seg, count) =>
    Array.from({ length: count }, (_, idx) => {
      const n = seg * count + idx;
      return [
        Number((((n % 97) + 1) / 99).toFixed(4)),
        Number(((Math.floor(n / 97) + 1) / 99).toFixed(4)),
      ];
    });

  // 1. 20 oversized 64-point segments must all be rejected by validator/server
  for (let seg = 0; seg < 20; seg += 1) {
    viewer.send({
      type: 'meeting_screen_annotation',
      spotId: CONSEJO.id,
      sessionId,
      action: 'stroke',
      strokeId: 's-oversized',
      final: false,
      stroke: { tool: 'pen', color: '#3ce8c9', width: 2.5, points: makePoints(seg, 64) },
    });
  }
  await new Promise((r) => setTimeout(r, 100));
  assert.equal(
    presenter.inbox.filter((m) => m.type === 'meeting_screen_annotation').length,
    0,
    'Server must drop all >32-point annotation stroke segments',
  );

  // 2. 20 valid 32-point final:false segments relayed into createScreenAnnotationStore cap at <= 512 points
  const store = createScreenAnnotationStore();
  for (let seg = 0; seg < 20; seg += 1) {
    viewer.send({
      type: 'meeting_screen_annotation',
      spotId: CONSEJO.id,
      sessionId,
      action: 'stroke',
      strokeId: 's-unbounded',
      final: false,
      stroke: {
        tool: 'pen',
        color: '#3ce8c9',
        width: 2.5,
        points: makePoints(seg, MEETING_SCREEN_ANNOTATION_MAX_POINTS_PER_SEGMENT),
      },
    });
  }

  let simNow = 1_000;
  for (let seg = 0; seg < 20; seg += 1) {
    const packet = await presenter.nextPacket(
      (m) => m.type === 'meeting_screen_annotation' && m.strokeId === 's-unbounded',
    );
    simNow += 100;
    store.addStrokeSegment({
      id: packet.strokeId,
      authorId: packet.authorId,
      authorName: packet.authorName,
      stroke: packet.stroke,
      final: packet.final,
      now: simNow,
    });
  }

  const boundedStroke = store.getStrokes(simNow).find((s) => s.id === 's-unbounded');
  assert.ok(boundedStroke);
  assert.ok(boundedStroke.points.length <= MEETING_SCREEN_ANNOTATION_MAX_POINTS_PER_STROKE);
  assert.equal(boundedStroke.points.length, MEETING_SCREEN_ANNOTATION_MAX_POINTS_PER_STROKE);
  assert.notEqual(boundedStroke.completedAt, null);

  // 3. Relayed low-point unfinalized stroke refreshed periodically still expires once createdAt lifetime is exceeded
  const liveNow = 20_000;
  for (let seg = 0; seg < 6; seg += 1) {
    viewer.send({
      type: 'meeting_screen_annotation',
      spotId: CONSEJO.id,
      sessionId,
      action: 'stroke',
      strokeId: 's-lifetime',
      final: false,
      stroke: {
        tool: 'pen',
        color: '#3ce8c9',
        width: 2.5,
        points: [[0.1 + seg * 0.1, 0.4]],
      },
    });
    const packet = await presenter.nextPacket(
      (m) => m.type === 'meeting_screen_annotation' && m.strokeId === 's-lifetime',
    );
    store.addStrokeSegment({
      id: packet.strokeId,
      authorId: packet.authorId,
      authorName: packet.authorName,
      stroke: packet.stroke,
      final: packet.final,
      now: liveNow + seg * 2_000,
    });
  }
  const pruneResult = store.prune(liveNow + MEETING_SCREEN_ANNOTATION_MAX_STROKE_LIFETIME_MS);
  assert.equal(pruneResult.changed, true);
  assert.equal(
    store
      .getStrokes(liveNow + MEETING_SCREEN_ANNOTATION_MAX_STROKE_LIFETIME_MS)
      .some((s) => s.id === 's-lifetime'),
    false,
  );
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

test('renderScreenPointersLayer flips right-edge author pills to the left and clamps vertical offsets', () => {
  function makeDomNode(tagName) {
    const children = [];
    const props = new Map();
    return {
      tagName,
      className: '',
      textContent: '',
      hidden: false,
      offsetWidth: 0,
      dataset: {},
      children,
      style: {
        left: '',
        top: '',
        width: '',
        height: '',
        transform: '',
        setProperty(k, v) {
          props.set(k, v);
        },
        getPropertyValue(k) {
          return props.get(k) ?? '';
        },
      },
      appendChild(child) {
        children.push(child);
        return child;
      },
      remove() {},
      querySelector(sel) {
        const cls = sel.startsWith('.') ? sel.slice(1) : sel;
        for (const child of children) {
          if (child.className === cls) return child;
          const nested = child.querySelector?.(sel);
          if (nested) return nested;
        }
        return null;
      },
    };
  }
  const fakeDoc = {
    createElement(tag) {
      return makeDomNode(tag);
    },
  };
  const layerEl = makeDomNode('div');
  const contentRect = { left: 0, top: 0, width: 1000, height: 600 };

  // Pointer near right edge (x = 0.98) and top edge (y = 0)
  renderScreenPointersLayer(
    layerEl,
    [{ authorId: 'p1', authorName: 'Alex', x: 0.98, y: 0, color: '#fabc45' }],
    contentRect,
    { doc: fakeDoc },
  );
  assert.equal(layerEl.children.length, 1);
  const rightEdgeCursor = layerEl.children[0];
  assert.equal(
    rightEdgeCursor.dataset.labelSide,
    'left',
    'Author pill at x=0.98 must flip to the left of the dot',
  );
  assert.equal(
    rightEdgeCursor.style.transform,
    'translate3d(980px, 10px, 0) translate(calc(-100% + 6px), -50%)',
    'Right-edge pointer must anchor dot on right and clamp y to top bound',
  );

  // Pointer at center (x = 0.5) and bottom edge (y = 1)
  renderScreenPointersLayer(
    layerEl,
    [{ authorId: 'p1', authorName: 'Alex', x: 0.5, y: 1, color: '#fabc45' }],
    contentRect,
    { doc: fakeDoc },
  );
  assert.equal(rightEdgeCursor.dataset.labelSide, 'right');
  assert.equal(
    rightEdgeCursor.style.transform,
    'translate3d(500px, 590px, 0) translate(-6px, -50%)',
    'Center pointer stays on right and clamps y to bottom bound',
  );
});

test('server/room.js enforces Presenter Lock on meeting_screen_annotation while allowing lock holder and room host bypass', async (t) => {
  const { origin } = await startRoomServer(t, {
    ...SERVER_OPTIONS,
    meetingScreenAnnotationBurst: 16,
    meetingScreenAnnotationIntervalMs: 100,
  });

  // First joiner in the room is the room host
  const host = await joinRoomClient(t, origin, 'Host', {
    roomId: 'screen-annotate-lock-room',
    spotId: CONSEJO.id,
  });
  const presenter = await joinRoomClient(t, origin, 'Alex', {
    roomId: 'screen-annotate-lock-room',
    spotId: CONSEJO.id,
  });
  const viewer = await joinRoomClient(t, origin, 'Maya', {
    roomId: 'screen-annotate-lock-room',
    spotId: CONSEJO.id,
  });

  // Presenter starts screen share and claims Presenter Lock
  presenter.send({ type: 'meeting_screen', action: 'start', spotId: CONSEJO.id });
  const startMsg = await presenter.nextPacket(
    (m) => m.type === 'meeting_screen' && m.action === 'start',
  );
  await viewer.nextPacket((m) => m.type === 'meeting_screen' && m.action === 'start');
  await host.nextPacket((m) => m.type === 'meeting_screen' && m.action === 'start');
  const sessionId = startMsg.screen.sessionId;

  presenter.send({ type: 'meeting_slide', action: 'claim', spotId: CONSEJO.id });
  await presenter.nextPacket((m) => m.type === 'meeting_presenter');
  await viewer.nextPacket((m) => m.type === 'meeting_presenter');
  await host.nextPacket((m) => m.type === 'meeting_presenter');

  // 1. Locked-out viewer sends pointer and stroke -> server must drop both
  viewer.send({
    type: 'meeting_screen_annotation',
    spotId: CONSEJO.id,
    sessionId,
    action: 'pointer',
    x: 0.4,
    y: 0.5,
    color: '#fabc45',
  });
  viewer.send({
    type: 'meeting_screen_annotation',
    spotId: CONSEJO.id,
    sessionId,
    action: 'stroke',
    strokeId: 'viewer-blocked-1',
    final: true,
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
  await new Promise((r) => setTimeout(r, 80));
  assert.equal(
    presenter.inbox.filter((m) => m.type === 'meeting_screen_annotation').length,
    0,
    'Viewer annotations must be dropped when Presenter Lock is held by another participant',
  );

  // 2. Lock holder (presenter) can still annotate
  presenter.send({
    type: 'meeting_screen_annotation',
    spotId: CONSEJO.id,
    sessionId,
    action: 'pointer',
    x: 0.65,
    y: 0.35,
    color: '#fabc45',
  });
  const presenterRelayed = await viewer.nextPacket('meeting_screen_annotation');
  assert.equal(presenterRelayed.authorId, presenter.id);
  assert.equal(presenterRelayed.action, 'pointer');

  // 3. Room host can bypass Presenter Lock
  host.send({
    type: 'meeting_screen_annotation',
    spotId: CONSEJO.id,
    sessionId,
    action: 'pointer',
    x: 0.25,
    y: 0.75,
    color: '#fabc45',
  });
  const hostRelayed = await presenter.nextPacket('meeting_screen_annotation');
  assert.equal(hostRelayed.authorId, host.id);
  assert.equal(hostRelayed.action, 'pointer');
});

test('HUD fullscreen stage toolbar, Escape reset, and client Presenter Lock mirroring work end-to-end', () => {
  assert.ok(MEETING_SLIDE_READER_HTML.includes('id="meeting-screen-fs-toolbar"'));
  assert.ok(MEETING_SLIDE_READER_HTML.includes('id="meeting-screen-fs-annotate-off"'));
  assert.ok(MEETING_SLIDE_READER_HTML.includes('id="meeting-screen-fs-annotate-pointer"'));
  assert.ok(MEETING_SLIDE_READER_HTML.includes('id="meeting-screen-fs-annotate-draw"'));
  assert.ok(MEETING_SLIDE_READER_HTML.includes('id="meeting-screen-fs-lock-badge"'));
  assert.ok(MEETING_SLIDE_READER_HTML.includes('id="meeting-screen-fs-exit-btn"'));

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

  const screenState = {
    role: 'viewer',
    status: 'live',
    spotId: CONSEJO.id,
    sessionId: 'sess-fs',
    stream: { id: 'mock-stream' },
    hasAudio: false,
    viewerCount: 2,
    fps: 30,
    isSupported: true,
    supportReason: 'ok',
  };
  let mode = 'pointer';
  let presenterLock = null;
  const resetCalls = [];

  const fakeDoc = { fullscreenElement: null };
  const stageEl = {
    dataset: { state: 'live', annotationMode: 'off' },
    ownerDocument: fakeDoc,
    requestFullscreen() {},
  };
  const videoEl = { muted: true, srcObject: null, play: () => Promise.resolve() };
  const offBtn = makeBtn();
  const pointerBtn = makeBtn();
  const drawBtn = makeBtn();
  const hintEl = makeBtn();
  const fsToolbarEl = makeBtn();
  fsToolbarEl.hidden = true;
  const fsOffBtn = makeBtn();
  const fsPointerBtn = makeBtn();
  const fsDrawBtn = makeBtn();
  const fsLockDividerEl = makeBtn();
  const fsLockBadgeEl = makeBtn();
  const fsLockTextEl = makeBtn();
  const fsExitBtn = makeBtn();

  const ctrl = createPrivateZoneHudController({
    screenStageEl: stageEl,
    screenVideoEl: videoEl,
    screenAnnotateOffEl: offBtn,
    screenAnnotatePointerEl: pointerBtn,
    screenAnnotateDrawEl: drawBtn,
    screenAnnotateHintEl: hintEl,
    screenFsToolbarEl: fsToolbarEl,
    screenFsAnnotateOffEl: fsOffBtn,
    screenFsAnnotatePointerEl: fsPointerBtn,
    screenFsAnnotateDrawEl: fsDrawBtn,
    screenFsLockDividerEl: fsLockDividerEl,
    screenFsLockBadgeEl: fsLockBadgeEl,
    screenFsLockTextEl: fsLockTextEl,
    screenFsExitBtnEl: fsExitBtn,
    getSelfId: () => 'viewer-1',
    getPresenter: () => presenterLock,
    getScreenState: () => screenState,
    getScreenAnnotationMode: () => mode,
    onResetScreenAnnotationMode: (opts) => {
      resetCalls.push(opts);
      mode = 'off';
    },
  });

  ctrl.setActiveZone(CONSEJO);
  assert.equal(fsToolbarEl.hidden, true, 'Fullscreen toolbar must stay hidden outside fullscreen');
  assert.equal(fsExitBtn.disabled, true);
  assert.equal(pointerBtn.disabled, false);
  assert.equal(pointerBtn.getAttribute('aria-pressed'), 'true');
  assert.equal(hintEl.dataset.state, 'default');

  // Entering fullscreen reveals the floating toolbar and enables Exit fullscreen
  fakeDoc.fullscreenElement = stageEl;
  ctrl.syncScreen(CONSEJO.id);
  assert.equal(
    fsToolbarEl.hidden,
    false,
    'Fullscreen toolbar must appear when stage is fullscreen',
  );
  assert.equal(fsExitBtn.disabled, false);
  assert.equal(fsPointerBtn.getAttribute('aria-pressed'), 'true');
  assert.equal(fsLockBadgeEl.hidden, true);

  // Pressing Escape resets active annotation mode to 'off' with emitHide: true
  assert.equal(ctrl.handleEscape(), true);
  assert.equal(mode, 'off');
  assert.deepEqual(resetCalls.at(-1), { emitHide: true, sync: true });

  // Presenter Lock held by another participant disables viewer controls, shows lock hint & badge, and resets mode
  mode = 'draw';
  presenterLock = { presenterId: 'presenter-1', presenterName: 'Alex' };
  ctrl.syncScreen(CONSEJO.id);
  assert.equal(mode, 'off', 'Active viewer mode must reset to off under Presenter Lock');
  assert.equal(stageEl.dataset.annotationMode, 'off');
  assert.equal(offBtn.disabled, true);
  assert.equal(pointerBtn.disabled, true);
  assert.equal(drawBtn.disabled, true);
  assert.equal(fsOffBtn.disabled, true);
  assert.equal(fsPointerBtn.disabled, true);
  assert.equal(fsDrawBtn.disabled, true);
  assert.equal(hintEl.dataset.state, 'locked');
  assert.equal(hintEl.textContent, 'Presenter Lock: Alex');
  assert.equal(fsLockBadgeEl.hidden, false);
  assert.equal(fsLockDividerEl.hidden, false);
  assert.equal(fsLockTextEl.textContent, 'Presenter Lock: Alex');
});

test('createPrivateMeetingRuntime handles touch pointerdown/pointerup/pointercancel in Pointer mode, fullscreen toolbar clicks, and Escape reset', async () => {
  const emittedAnnotations = [];
  let exitFullscreenCalls = 0;
  const capturedPointers = new Set();

  function makeMockEl(id) {
    const attrs = new Map();
    const listeners = new Map();
    const children = [];
    const props = new Map();
    return {
      id,
      hidden: false,
      disabled: false,
      textContent: '',
      value: '',
      dataset: {},
      children,
      style: {
        left: '',
        top: '',
        width: '',
        height: '',
        transform: '',
        setProperty(k, v) {
          props.set(k, v);
        },
      },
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
      appendChild(child) {
        children.push(child);
        return child;
      },
      querySelector(sel) {
        const cls = sel.startsWith('.') ? sel.slice(1) : sel;
        for (const child of children) {
          if (child.className === cls) return child;
        }
        return null;
      },
      setPointerCapture(pointerId) {
        capturedPointers.add(pointerId);
      },
      releasePointerCapture(pointerId) {
        capturedPointers.delete(pointerId);
      },
    };
  }

  const fakeDoc = {
    fullscreenElement: null,
    createElement(tag) {
      const node = makeMockEl(tag);
      node.className = '';
      node.remove = () => {
        const idx = pointersLayerEl.children.indexOf(node);
        if (idx >= 0) pointersLayerEl.children.splice(idx, 1);
      };
      return node;
    },
    exitFullscreen() {
      exitFullscreenCalls += 1;
      fakeDoc.fullscreenElement = null;
      return Promise.resolve();
    },
  };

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
    'meeting-screen-annotation-canvas',
    'meeting-screen-pointers-layer',
    'meeting-screen-overlay',
    'meeting-screen-overlay-title',
    'meeting-screen-overlay-detail',
    'meeting-screen-share-btn',
    'meeting-screen-stop-btn',
    'meeting-screen-annotate-off',
    'meeting-screen-annotate-pointer',
    'meeting-screen-annotate-draw',
    'meeting-screen-annotate-hint',
    'meeting-screen-fs-toolbar',
    'meeting-screen-fs-annotate-off',
    'meeting-screen-fs-annotate-pointer',
    'meeting-screen-fs-annotate-draw',
    'meeting-screen-fs-lock-divider',
    'meeting-screen-fs-lock-badge',
    'meeting-screen-fs-lock-text',
    'meeting-screen-fs-exit-btn',
    'meeting-screen-fullscreen-btn',
  ]) {
    const el = makeMockEl(id);
    el.ownerDocument = fakeDoc;
    elements.set(id, el);
  }

  const stageEl = elements.get('meeting-screen-stage');
  stageEl.getBoundingClientRect = () => ({ left: 0, top: 0, width: 1000, height: 500 });
  stageEl.requestFullscreen = () => Promise.resolve();

  const videoEl = elements.get('meeting-screen-video');
  videoEl.videoWidth = 1000;
  videoEl.videoHeight = 500;
  videoEl.play = () => Promise.resolve();

  const canvasEl = elements.get('meeting-screen-annotation-canvas');
  canvasEl.getContext = () => ({
    setTransform() {},
    clearRect() {},
    save() {},
    scale() {},
    restore() {},
  });
  const pointersLayerEl = elements.get('meeting-screen-pointers-layer');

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
          const track = {
            id: 'vt-touch',
            kind: 'video',
            readyState: 'live',
            onended: null,
            stop() {
              this.readyState = 'ended';
            },
            getSettings() {
              return { frameRate: 30 };
            },
          };
          return {
            getVideoTracks: () => [track],
            getAudioTracks: () => [],
            getTracks: () => [track],
          };
        },
      },
    },
  });
  Object.defineProperty(globalThis, 'RTCPeerConnection', {
    configurable: true,
    value: MinimalMockPC,
  });

  let now = 5_000;
  try {
    const runtime = createPrivateMeetingRuntime({
      screenToolModule,
      getElementById: (id) => elements.get(id) ?? null,
      getActiveZone: () => CONSEJO,
      getSelf: () => ({ id: 'self-1', name: 'Alex' }),
      getSocket: () => ({ readyState: 1, send() {} }),
      triggerMeetingScreenAnnotation: (spotId, payload) => {
        emittedAnnotations.push({ spotId, ...payload });
        return true;
      },
      nowFn: () => now,
      requestAnimationFrameFn: () => 1,
      cancelAnimationFrameFn: () => {},
      setIntervalFn: () => 1,
      clearIntervalFn: () => {},
      setTimeoutFn: () => 1,
      clearTimeoutFn: () => {},
    });

    runtime.setActiveZone(CONSEJO);
    elements.get('meeting-screen-share-btn').click();
    await new Promise((r) => setTimeout(r, 20));
    runtime.applyPacket({
      type: 'meeting_screen',
      action: 'start',
      spotId: CONSEJO.id,
      screen: {
        sessionId: 'sess-touch-1',
        presenterId: 'self-1',
        presenterName: 'Alex',
        startedAt: now,
      },
    });

    // Switch to Pointer mode using fullscreen toolbar button
    fakeDoc.fullscreenElement = stageEl;
    elements.get('meeting-screen-fs-annotate-pointer').click();
    assert.equal(stageEl.dataset.annotationMode, 'pointer');

    // Touch tap down: captures pointer, renders cursor, emits pointer immediately
    canvasEl.dispatchEvent({
      type: 'pointerdown',
      pointerType: 'touch',
      pointerId: 7,
      button: 0,
      clientX: 980,
      clientY: 250,
      preventDefault() {},
    });
    assert.equal(capturedPointers.has(7), true, 'Touch pointerdown must capture pointerId');
    assert.equal(
      pointersLayerEl.children.length,
      1,
      'Local pointer must render immediately on press',
    );
    assert.equal(
      pointersLayerEl.children[0].dataset.labelSide,
      'left',
      'Right-edge touch pointer label must flip to left',
    );
    assert.equal(emittedAnnotations.at(-1)?.action, 'pointer');
    assert.equal(emittedAnnotations.at(-1)?.x, 0.98);

    // Touch lift (pointerup): immediately clears pointer, releases capture, and emits pointer_hide
    now += 20;
    canvasEl.dispatchEvent({
      type: 'pointerup',
      pointerType: 'touch',
      pointerId: 7,
    });
    assert.equal(capturedPointers.has(7), false, 'Touch pointerup must release pointer capture');
    assert.equal(
      pointersLayerEl.children.length,
      0,
      'Touch pointer must clear immediately on lift',
    );
    assert.equal(emittedAnnotations.at(-1)?.action, 'pointer_hide');

    // Touch pointercancel also clears immediately
    now += 20;
    canvasEl.dispatchEvent({
      type: 'pointerdown',
      pointerType: 'pen',
      pointerId: 9,
      button: 0,
      clientX: 400,
      clientY: 200,
      preventDefault() {},
    });
    assert.equal(pointersLayerEl.children.length, 1);
    canvasEl.dispatchEvent({
      type: 'pointercancel',
      pointerType: 'pen',
      pointerId: 9,
    });
    assert.equal(pointersLayerEl.children.length, 0);
    assert.equal(emittedAnnotations.at(-1)?.action, 'pointer_hide');

    // Escape resets Pointer mode to Off and emits pointer_hide for an active mouse pointer
    now += 20;
    canvasEl.dispatchEvent({
      type: 'pointerdown',
      pointerType: 'mouse',
      pointerId: 1,
      button: 0,
      clientX: 500,
      clientY: 250,
    });
    assert.equal(pointersLayerEl.children.length, 1);
    assert.equal(runtime.handleEscape(), true);
    assert.equal(stageEl.dataset.annotationMode, 'off');
    assert.equal(pointersLayerEl.children.length, 0);
    assert.equal(emittedAnnotations.at(-1)?.action, 'pointer_hide');

    // Fullscreen Exit button exits fullscreen
    elements.get('meeting-screen-fs-exit-btn').click();
    assert.equal(exitFullscreenCalls, 1);
  } finally {
    Object.defineProperty(globalThis, 'window', { configurable: true, value: origWindow });
    Object.defineProperty(globalThis, 'navigator', { configurable: true, value: origNavigator });
    Object.defineProperty(globalThis, 'RTCPeerConnection', {
      configurable: true,
      value: origRTCPeerConnection,
    });
  }
});

test('createPrivateZoneHudController toggles #meeting-screen-annotation-canvas ARIA/tabindex and recovers focus on lock or share end', () => {
  const fakeDoc = { fullscreenElement: null, activeElement: null };

  function makeEl(id) {
    const attrs = new Map();
    const el = {
      id,
      disabled: false,
      hidden: false,
      textContent: '',
      dataset: {},
      ownerDocument: fakeDoc,
      setAttribute(k, v) {
        attrs.set(k, String(v));
      },
      getAttribute(k) {
        return attrs.get(k) ?? null;
      },
      removeAttribute(k) {
        attrs.delete(k);
      },
      focus() {
        fakeDoc.activeElement = el;
      },
    };
    return el;
  }

  let screenState = {
    role: 'viewer',
    status: 'live',
    spotId: CONSEJO.id,
    sessionId: 'sess-aria',
    stream: { id: 'mock-stream' },
    hasAudio: false,
    viewerCount: 2,
    fps: 30,
    isSupported: true,
    supportReason: 'ok',
  };
  let mode = 'off';
  let presenterLock = null;

  const stageEl = makeEl('meeting-screen-stage');
  stageEl.dataset = { state: 'live', annotationMode: 'off' };
  stageEl.requestFullscreen = () => {};
  const videoEl = { muted: true, srcObject: null, play: () => Promise.resolve() };
  const canvasEl = makeEl('meeting-screen-annotation-canvas');
  canvasEl.setAttribute('aria-hidden', 'true');
  const offBtn = makeEl('meeting-screen-annotate-off');
  const pointerBtn = makeEl('meeting-screen-annotate-pointer');
  const drawBtn = makeEl('meeting-screen-annotate-draw');
  const hintEl = makeEl('meeting-screen-annotate-hint');
  const fsToolbarEl = makeEl('meeting-screen-fs-toolbar');
  fsToolbarEl.hidden = true;
  const fsOffBtn = makeEl('meeting-screen-fs-annotate-off');
  const fsPointerBtn = makeEl('meeting-screen-fs-annotate-pointer');
  const fsDrawBtn = makeEl('meeting-screen-fs-annotate-draw');
  const fsHintEl = makeEl('meeting-screen-fs-annotate-hint');
  const fsExitBtn = makeEl('meeting-screen-fs-exit-btn');
  const fullscreenBtn = makeEl('meeting-screen-fullscreen-btn');
  const shareBtn = makeEl('meeting-screen-share-btn');
  const toggleBtn = makeEl('meeting-screen-toggle');

  const ctrl = createPrivateZoneHudController({
    screenToggleEl: toggleBtn,
    screenStageEl: stageEl,
    screenVideoEl: videoEl,
    screenAnnotationCanvasEl: canvasEl,
    screenShareBtnEl: shareBtn,
    screenAnnotateOffEl: offBtn,
    screenAnnotatePointerEl: pointerBtn,
    screenAnnotateDrawEl: drawBtn,
    screenAnnotateHintEl: hintEl,
    screenFsToolbarEl: fsToolbarEl,
    screenFsAnnotateOffEl: fsOffBtn,
    screenFsAnnotatePointerEl: fsPointerBtn,
    screenFsAnnotateDrawEl: fsDrawBtn,
    screenFsAnnotateHintEl: fsHintEl,
    screenFsExitBtnEl: fsExitBtn,
    screenFullscreenBtnEl: fullscreenBtn,
    getSelfId: () => 'viewer-1',
    getPresenter: () => presenterLock,
    getScreenState: () => screenState,
    getScreenAnnotationMode: () => mode,
    onResetScreenAnnotationMode: () => {
      mode = 'off';
    },
    onScreenSessionChange: () => {
      mode = 'off';
    },
  });

  // Off mode: canvas stays aria-hidden="true" with no tabindex
  ctrl.setActiveZone(CONSEJO);
  assert.equal(canvasEl.getAttribute('aria-hidden'), 'true');
  assert.equal(canvasEl.getAttribute('tabindex'), null);
  assert.equal(canvasEl.getAttribute('role'), null);

  // Pointer mode (inline): canvas exposed with tabindex="0", role="img", aria-label, inline hint
  mode = 'pointer';
  ctrl.syncScreen(CONSEJO.id);
  assert.equal(canvasEl.getAttribute('tabindex'), '0');
  assert.equal(canvasEl.getAttribute('aria-hidden'), 'false');
  assert.equal(canvasEl.getAttribute('role'), 'img');
  assert.ok(canvasEl.getAttribute('aria-label'));
  assert.equal(canvasEl.getAttribute('aria-describedby'), 'meeting-screen-annotate-hint');
  assert.ok(hintEl.textContent.includes('Arrows'));

  // Fullscreen Pointer mode: aria-describedby switches to fullscreen hint
  fakeDoc.fullscreenElement = stageEl;
  ctrl.syncScreen(CONSEJO.id);
  assert.equal(canvasEl.getAttribute('aria-describedby'), 'meeting-screen-fs-annotate-hint');
  assert.ok(fsHintEl.textContent.includes('Arrows'));

  // Draw mode: canvas reverts to aria-hidden="true" and removes tabindex
  mode = 'draw';
  ctrl.syncScreen(CONSEJO.id);
  assert.equal(canvasEl.getAttribute('aria-hidden'), 'true');
  assert.equal(canvasEl.getAttribute('tabindex'), null);
  assert.equal(canvasEl.getAttribute('role'), null);
  assert.equal(hintEl.textContent, 'Fades in 4s');

  // Presenter lock while canvas is focused in fullscreen moves focus safely to Exit fullscreen
  mode = 'pointer';
  ctrl.syncScreen(CONSEJO.id);
  canvasEl.focus();
  assert.equal(fakeDoc.activeElement, canvasEl);
  presenterLock = { presenterId: 'presenter-1', presenterName: 'Alex' };
  ctrl.syncScreen(CONSEJO.id);
  assert.equal(mode, 'off');
  assert.equal(canvasEl.getAttribute('aria-hidden'), 'true');
  assert.equal(canvasEl.getAttribute('tabindex'), null);
  assert.equal(fakeDoc.activeElement, fsExitBtn);

  // Unlock and return inline; screen share end while canvas is focused moves focus to Share button
  presenterLock = null;
  fakeDoc.fullscreenElement = null;
  mode = 'pointer';
  ctrl.syncScreen(CONSEJO.id);
  canvasEl.focus();
  assert.equal(fakeDoc.activeElement, canvasEl);
  screenState = {
    ...screenState,
    role: 'idle',
    status: 'idle',
    sessionId: null,
    stream: null,
  };
  ctrl.syncScreen(CONSEJO.id);
  assert.equal(mode, 'off');
  assert.equal(canvasEl.getAttribute('aria-hidden'), 'true');
  assert.equal(canvasEl.getAttribute('tabindex'), null);
  assert.equal(fakeDoc.activeElement, shareBtn);
});

test('createPrivateMeetingRuntime supports keyboard laser pointer navigation, throttling, mouse sync, blur hide, lock reset, and Escape exit', async () => {
  const emittedAnnotations = [];
  const politeAnnouncements = [];
  const capturedPointers = new Set();

  const docListeners = new Map();
  const fakeDoc = {
    fullscreenElement: null,
    activeElement: null,
    addEventListener(type, fn) {
      if (!docListeners.has(type)) docListeners.set(type, []);
      docListeners.get(type).push(fn);
    },
    dispatchEvent(event) {
      for (const fn of docListeners.get(event.type) ?? []) fn(event);
    },
    createElement(tag) {
      const node = makeMockEl(tag);
      node.className = '';
      node.remove = () => {
        const idx = pointersLayerEl.children.indexOf(node);
        if (idx >= 0) pointersLayerEl.children.splice(idx, 1);
      };
      return node;
    },
  };

  function makeMockEl(id) {
    const attrs = new Map();
    const listeners = new Map();
    const children = [];
    const props = new Map();
    const el = {
      id,
      hidden: false,
      disabled: false,
      textContent: '',
      value: '',
      dataset: {},
      children,
      ownerDocument: fakeDoc,
      style: {
        left: '',
        top: '',
        width: '',
        height: '',
        transform: '',
        setProperty(k, v) {
          props.set(k, v);
        },
      },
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
      focus() {
        const prev = fakeDoc.activeElement;
        if (prev && prev !== el) {
          fakeDoc.activeElement = el;
          prev.dispatchEvent({ type: 'blur' });
        } else {
          fakeDoc.activeElement = el;
        }
        el.dispatchEvent({ type: 'focus' });
      },
      blur() {
        if (fakeDoc.activeElement === el) {
          fakeDoc.activeElement = null;
        }
        el.dispatchEvent({ type: 'blur' });
      },
      appendChild(child) {
        children.push(child);
        return child;
      },
      querySelector(sel) {
        const cls = sel.startsWith('.') ? sel.slice(1) : sel;
        for (const child of children) {
          if (child.className === cls) return child;
        }
        return null;
      },
      setPointerCapture(pointerId) {
        capturedPointers.add(pointerId);
      },
      releasePointerCapture(pointerId) {
        capturedPointers.delete(pointerId);
      },
    };
    return el;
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
    'meeting-screen-annotation-canvas',
    'meeting-screen-pointers-layer',
    'meeting-screen-overlay',
    'meeting-screen-overlay-title',
    'meeting-screen-overlay-detail',
    'meeting-screen-share-btn',
    'meeting-screen-stop-btn',
    'meeting-screen-annotate-off',
    'meeting-screen-annotate-pointer',
    'meeting-screen-annotate-draw',
    'meeting-screen-annotate-hint',
    'meeting-screen-fs-toolbar',
    'meeting-screen-fs-annotate-off',
    'meeting-screen-fs-annotate-pointer',
    'meeting-screen-fs-annotate-draw',
    'meeting-screen-fs-annotate-hint',
    'meeting-screen-fs-lock-divider',
    'meeting-screen-fs-lock-badge',
    'meeting-screen-fs-lock-text',
    'meeting-screen-fs-exit-btn',
    'meeting-screen-fullscreen-btn',
  ]) {
    elements.set(id, makeMockEl(id));
  }

  const stageEl = elements.get('meeting-screen-stage');
  stageEl.getBoundingClientRect = () => ({ left: 0, top: 0, width: 1000, height: 500 });
  stageEl.requestFullscreen = () => Promise.resolve();

  const videoEl = elements.get('meeting-screen-video');
  videoEl.videoWidth = 1000;
  videoEl.videoHeight = 500;
  videoEl.play = () => Promise.resolve();

  const canvasEl = elements.get('meeting-screen-annotation-canvas');
  canvasEl.setAttribute('aria-hidden', 'true');
  canvasEl.getContext = () => ({
    setTransform() {},
    clearRect() {},
    save() {},
    scale() {},
    restore() {},
  });
  const pointersLayerEl = elements.get('meeting-screen-pointers-layer');
  const pointerBtnEl = elements.get('meeting-screen-annotate-pointer');
  const fsPointerBtnEl = elements.get('meeting-screen-fs-annotate-pointer');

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
          const track = {
            id: 'vt-kbd',
            kind: 'video',
            readyState: 'live',
            onended: null,
            stop() {
              this.readyState = 'ended';
            },
            getSettings() {
              return { frameRate: 30 };
            },
          };
          return {
            getVideoTracks: () => [track],
            getAudioTracks: () => [],
            getTracks: () => [track],
          };
        },
      },
    },
  });
  Object.defineProperty(globalThis, 'RTCPeerConnection', {
    configurable: true,
    value: MinimalMockPC,
  });

  function dispatchKey(key, extra = {}) {
    let defaultPrevented = false;
    let propagationStopped = false;
    canvasEl.dispatchEvent({
      type: 'keydown',
      key,
      shiftKey: false,
      ctrlKey: false,
      metaKey: false,
      altKey: false,
      preventDefault() {
        defaultPrevented = true;
      },
      stopPropagation() {
        propagationStopped = true;
      },
      ...extra,
    });
    return { defaultPrevented, propagationStopped };
  }

  let now = 10_000;
  try {
    const runtime = createPrivateMeetingRuntime({
      screenToolModule,
      getElementById: (id) => elements.get(id) ?? null,
      getActiveZone: () => CONSEJO,
      getSelf: () => ({ id: 'self-1', name: 'Alex' }),
      getSocket: () => ({ readyState: 1, send() {} }),
      announcer: {
        announcePolite(message) {
          politeAnnouncements.push(message);
        },
        announceAssertive() {},
        resetKey() {},
      },
      triggerMeetingScreenAnnotation: (spotId, payload) => {
        emittedAnnotations.push({ spotId, ...payload });
        return true;
      },
      nowFn: () => now,
      requestAnimationFrameFn: () => 1,
      cancelAnimationFrameFn: () => {},
      setIntervalFn: () => 1,
      clearIntervalFn: () => {},
      setTimeoutFn: () => 1,
      clearTimeoutFn: () => {},
    });

    runtime.setActiveZone(CONSEJO);
    elements.get('meeting-screen-share-btn').click();
    await new Promise((r) => setTimeout(r, 20));
    runtime.applyPacket({
      type: 'meeting_screen',
      action: 'start',
      spotId: CONSEJO.id,
      screen: {
        sessionId: 'sess-kbd-1',
        presenterId: 'self-1',
        presenterName: 'Alex',
        startedAt: now,
      },
    });

    // Activate Pointer mode via inline Pointer button -> polite announcement + canvas exposed
    pointerBtnEl.click();
    assert.equal(stageEl.dataset.annotationMode, 'pointer');
    assert.equal(canvasEl.getAttribute('tabindex'), '0');
    assert.equal(canvasEl.getAttribute('aria-hidden'), 'false');
    assert.equal(canvasEl.getAttribute('role'), 'img');
    assert.ok(politeAnnouncements.at(-1)?.includes('Arrow keys'));

    // Focusing the canvas shows the local laser pointer at center (0.5, 0.5)
    canvasEl.focus();
    assert.equal(pointersLayerEl.children.length, 1);
    assert.equal(emittedAnnotations.at(-1)?.action, 'pointer');
    assert.equal(emittedAnnotations.at(-1)?.x, 0.5);
    assert.equal(emittedAnnotations.at(-1)?.y, 0.5);

    // Coarse ArrowRight (+0.05) after throttle window
    now += 60;
    const arrowRight = dispatchKey('ArrowRight');
    assert.equal(arrowRight.defaultPrevented, true);
    assert.equal(emittedAnnotations.at(-1)?.x, 0.55);
    assert.equal(emittedAnnotations.at(-1)?.y, 0.5);

    // Fine Shift+ArrowUp (-0.01) after throttle window
    now += 60;
    dispatchKey('ArrowUp', { shiftKey: true });
    assert.equal(emittedAnnotations.at(-1)?.x, 0.55);
    assert.equal(emittedAnnotations.at(-1)?.y, 0.49);

    // Throttling: immediate second move within 50ms updates local DOM without extra WS broadcast
    const countBeforeBurst = emittedAnnotations.length;
    now += 10;
    dispatchKey('ArrowDown');
    assert.equal(emittedAnnotations.length, countBeforeBurst);
    assert.equal(pointersLayerEl.children.length, 1);
    assert.ok(pointersLayerEl.children[0].style.transform.includes('550px, 270px'));

    // Home resets to center (0.5, 0.5)
    now += 60;
    dispatchKey('Home');
    assert.equal(emittedAnnotations.at(-1)?.x, 0.5);
    assert.equal(emittedAnnotations.at(-1)?.y, 0.5);

    // Tab is never intercepted (WCAG 2.2 SC 2.1.2)
    const tabRes = dispatchKey('Tab');
    assert.equal(tabRes.defaultPrevented, false);
    assert.equal(tabRes.propagationStopped, false);

    // Mouse pointermove syncs back into the keyboard controller
    now += 60;
    canvasEl.dispatchEvent({
      type: 'pointermove',
      pointerType: 'mouse',
      clientX: 200,
      clientY: 100,
    });
    assert.equal(emittedAnnotations.at(-1)?.x, 0.2);
    assert.equal(emittedAnnotations.at(-1)?.y, 0.2);
    now += 60;
    dispatchKey('ArrowRight');
    assert.equal(emittedAnnotations.at(-1)?.x, 0.25);
    assert.equal(emittedAnnotations.at(-1)?.y, 0.2);

    // Blur hides pointer and emits pointer_hide when no touch capture is active
    now += 60;
    canvasEl.blur();
    assert.equal(pointersLayerEl.children.length, 0);
    assert.equal(emittedAnnotations.at(-1)?.action, 'pointer_hide');

    // Blur does NOT hide pointer while touch pointer capture is active
    now += 60;
    canvasEl.dispatchEvent({
      type: 'pointerdown',
      pointerType: 'touch',
      pointerId: 12,
      button: 0,
      clientX: 300,
      clientY: 250,
      preventDefault() {},
    });
    assert.equal(pointersLayerEl.children.length, 1);
    canvasEl.blur();
    assert.equal(pointersLayerEl.children.length, 1);
    canvasEl.dispatchEvent({
      type: 'pointerup',
      pointerType: 'touch',
      pointerId: 12,
    });
    assert.equal(pointersLayerEl.children.length, 0);

    // Escape in inline mode exits Pointer mode, emits pointer_hide, announces exit, and focuses inline Pointer button
    now += 60;
    canvasEl.focus();
    assert.equal(pointersLayerEl.children.length, 1);
    const escInline = dispatchKey('Escape');
    assert.equal(escInline.defaultPrevented, true);
    assert.equal(stageEl.dataset.annotationMode, 'off');
    assert.equal(canvasEl.getAttribute('aria-hidden'), 'true');
    assert.equal(canvasEl.getAttribute('tabindex'), null);
    assert.equal(emittedAnnotations.at(-1)?.action, 'pointer_hide');
    assert.equal(politeAnnouncements.at(-1), 'Screen pointer disabled.');
    assert.equal(fakeDoc.activeElement, pointerBtnEl);

    // Escape in fullscreen mode returns focus to fullscreen Pointer button, and fullscreen exit falls back to inline Pointer button
    fakeDoc.fullscreenElement = stageEl;
    fsPointerBtnEl.click();
    assert.equal(stageEl.dataset.annotationMode, 'pointer');
    now += 60;
    canvasEl.focus();
    dispatchKey('Escape');
    assert.equal(stageEl.dataset.annotationMode, 'off');
    assert.equal(fakeDoc.activeElement, fsPointerBtnEl);

    // Simulated user-agent fullscreen exit moves focus from hidden fsPointerBtnEl to inline pointerBtnEl
    const fsToolbarEl = elements.get('meeting-screen-fs-toolbar');
    fsToolbarEl.contains = (node) => node === fsPointerBtnEl;
    fakeDoc.fullscreenElement = null;
    fakeDoc.dispatchEvent({ type: 'fullscreenchange' });
    assert.equal(fakeDoc.activeElement, pointerBtnEl);
  } finally {
    Object.defineProperty(globalThis, 'window', { configurable: true, value: origWindow });
    Object.defineProperty(globalThis, 'navigator', { configurable: true, value: origNavigator });
    Object.defineProperty(globalThis, 'RTCPeerConnection', {
      configurable: true,
      value: origRTCPeerConnection,
    });
  }
});

test('createScreenAnnotationStore.prune returns single-pass hasFadingStrokes, nextExpiryMs, pointers, strokes, and strokeVersion', () => {
  const now = 1_000;
  const store = createScreenAnnotationStore({ nowFn: () => now });

  const emptyRes = store.prune(now);
  assert.equal(emptyRes.changed, false);
  assert.equal(emptyRes.hasActive, false);
  assert.equal(emptyRes.hasFadingStrokes, false);
  assert.equal(emptyRes.nextExpiryMs, null);
  assert.deepEqual(emptyRes.pointers, []);
  assert.deepEqual(emptyRes.strokes, []);
  const initialVersion = emptyRes.strokeVersion;

  // Pointer only: active, not fading, expires in 2000ms
  store.setPointer({ authorId: 'p1', authorName: 'Alex', x: 0.3, y: 0.4, now });
  const ptrRes = store.prune(now + 250);
  assert.equal(ptrRes.hasActive, true);
  assert.equal(ptrRes.hasFadingStrokes, false);
  assert.equal(ptrRes.nextExpiryMs, MEETING_SCREEN_ANNOTATION_POINTER_IDLE_MS - 250);
  assert.equal(ptrRes.pointers.length, 1);
  assert.equal(ptrRes.strokes.length, 0);
  assert.equal(ptrRes.strokeVersion, initialVersion);

  // Add non-fading stroke: still not fading, strokeVersion bumps, earliest expiry still pointer
  store.addStrokeSegment({
    id: 's1',
    authorId: 'p2',
    authorName: 'Maya',
    stroke: { color: '#3ce8c9', width: 2.5, points: [[0.1, 0.2]] },
    final: false,
    now: now + 250,
  });
  const staticStrokeRes = store.prune(now + 500);
  assert.equal(staticStrokeRes.hasActive, true);
  assert.equal(staticStrokeRes.hasFadingStrokes, false);
  assert.equal(staticStrokeRes.nextExpiryMs, MEETING_SCREEN_ANNOTATION_POINTER_IDLE_MS - 500);
  assert.equal(staticStrokeRes.strokes.length, 1);
  assert.ok(staticStrokeRes.strokeVersion > initialVersion);

  // Finalize stroke -> hasFadingStrokes becomes true
  const afterStaticVersion = staticStrokeRes.strokeVersion;
  store.addStrokeSegment({
    id: 's1',
    authorId: 'p2',
    authorName: 'Maya',
    stroke: { color: '#3ce8c9', width: 2.5, points: [[0.2, 0.3]] },
    final: true,
    now: now + 500,
  });
  const fadingRes = store.prune(now + 600);
  assert.equal(fadingRes.hasActive, true);
  assert.equal(fadingRes.hasFadingStrokes, true);
  assert.equal(fadingRes.nextExpiryMs, MEETING_SCREEN_ANNOTATION_POINTER_IDLE_MS - 600);
  assert.ok(fadingRes.strokeVersion > afterStaticVersion);

  // After pointer expires, nextExpiryMs tracks remaining fade duration of the stroke
  const afterPointerExpiry = store.prune(now + MEETING_SCREEN_ANNOTATION_POINTER_IDLE_MS);
  assert.equal(afterPointerExpiry.changed, true);
  assert.equal(afterPointerExpiry.pointers.length, 0);
  assert.equal(afterPointerExpiry.strokes.length, 1);
  assert.equal(afterPointerExpiry.hasFadingStrokes, true);
  assert.equal(
    afterPointerExpiry.nextExpiryMs,
    now +
      500 +
      MEETING_SCREEN_ANNOTATION_STROKE_FADE_MS -
      (now + MEETING_SCREEN_ANNOTATION_POINTER_IDLE_MS),
  );
});

test('renderScreenAnnotationCanvas skips redundant clearRect and stroke calls for empty and static strokes, and repaints on change or DPR/geometry update', () => {
  let clearCount = 0;
  let strokeCount = 0;
  const ctx = {
    setTransform() {},
    clearRect() {
      clearCount += 1;
    },
    save() {},
    scale() {},
    restore() {},
    beginPath() {},
    moveTo() {},
    lineTo() {},
    quadraticCurveTo() {},
    closePath() {},
    stroke() {
      strokeCount += 1;
    },
    fill() {},
    fillText() {},
    measureText: (label) => ({ width: label.length * 7 }),
  };
  const canvas = {
    width: 0,
    height: 0,
    style: { left: '', top: '', width: '', height: '' },
    getContext: () => ctx,
  };
  const rect = { left: 0, top: 0, width: 800, height: 450 };

  // Empty canvas clears once, then skips subsequent empty frames
  renderScreenAnnotationCanvas(canvas, [], rect, 1_000, { dpr: 2 });
  assert.equal(clearCount, 1);
  assert.equal(strokeCount, 0);
  for (let i = 0; i < 10; i += 1) {
    renderScreenAnnotationCanvas(canvas, [], rect, 1_000 + i * 16, { dpr: 2 });
  }
  assert.equal(clearCount, 1, 'Repeated empty frames must not call clearRect');

  // 20 static non-fading strokes draw once, then skip subsequent frames
  const staticStrokes = Array.from({ length: 20 }, (_, i) => ({
    id: `s-${i}`,
    authorId: 'p1',
    authorName: 'Alex',
    color: '#3ce8c9',
    width: 2.5,
    points: [
      [0.1, 0.04 * i + 0.05],
      [0.8, 0.04 * i + 0.05],
    ],
    createdAt: 1_000,
    updatedAt: 1_000,
    completedAt: null,
  }));
  renderScreenAnnotationCanvas(canvas, staticStrokes, rect, 1_200, { dpr: 2 });
  assert.equal(clearCount, 2);
  assert.equal(strokeCount, 20);
  for (let i = 0; i < 10; i += 1) {
    renderScreenAnnotationCanvas(canvas, staticStrokes, rect, 1_200 + i * 16, { dpr: 2 });
  }
  assert.equal(clearCount, 2, 'Unchanged static strokes must skip clearRect');
  assert.equal(strokeCount, 20, 'Unchanged static strokes must skip stroke()');

  // Changing DPR invalidates cache and repaints immediately
  renderScreenAnnotationCanvas(canvas, staticStrokes, rect, 1_500, { dpr: 1 });
  assert.equal(clearCount, 3);
  assert.equal(strokeCount, 40);
  assert.equal(canvas.width, 800);
  assert.equal(canvas.height, 450);

  // Changing geometry invalidates cache and repaints immediately
  const resizedRect = { left: 20, top: 10, width: 1000, height: 500 };
  renderScreenAnnotationCanvas(canvas, staticStrokes, resizedRect, 1_600, { dpr: 1 });
  assert.equal(clearCount, 4);
  assert.equal(strokeCount, 60);

  // Fading stroke repaints on every frame
  const fadingStroke = [{ ...staticStrokes[0], completedAt: 1_600 }];
  renderScreenAnnotationCanvas(canvas, fadingStroke, resizedRect, 1_616, { dpr: 1 });
  renderScreenAnnotationCanvas(canvas, fadingStroke, resizedRect, 1_632, { dpr: 1 });
  assert.equal(clearCount, 6);
  assert.equal(strokeCount, 62);

  // Clearing back to empty runs clearRect once, then skips again
  renderScreenAnnotationCanvas(canvas, [], resizedRect, 6_000, { dpr: 1 });
  assert.equal(clearCount, 7);
  renderScreenAnnotationCanvas(canvas, [], resizedRect, 6_016, { dpr: 1 });
  assert.equal(clearCount, 7);
});

test('renderScreenPointersLayer batches offsetWidth reads, caches label widths in WeakMap, and avoids forced reflow transitions', () => {
  const ops = [];
  let querySelectorCalls = 0;
  let offsetWidthReads = 0;
  let setPropertyCalls = 0;

  function makeTrackedNode(tagName) {
    const children = [];
    const props = new Map();
    let transformVal = '';
    let textVal = '';
    let hiddenVal = false;
    let labelSideVal = '';
    const node = {
      tagName,
      className: '',
      children,
      dataset: {
        get labelSide() {
          return labelSideVal;
        },
        set labelSide(v) {
          ops.push('write');
          labelSideVal = v;
        },
      },
      get textContent() {
        return textVal;
      },
      set textContent(v) {
        ops.push('write');
        textVal = v;
      },
      get hidden() {
        return hiddenVal;
      },
      set hidden(v) {
        ops.push('write');
        hiddenVal = v;
      },
      get offsetWidth() {
        offsetWidthReads += 1;
        ops.push('read');
        return textVal ? textVal.length * 8 + 12 : 0;
      },
      style: {
        left: '',
        top: '',
        width: '',
        height: '',
        get transform() {
          return transformVal;
        },
        set transform(v) {
          ops.push('write');
          transformVal = v;
        },
        setProperty(k, v) {
          setPropertyCalls += 1;
          ops.push('write');
          props.set(k, v);
        },
        getPropertyValue(k) {
          return props.get(k) ?? '';
        },
      },
      appendChild(child) {
        children.push(child);
        return child;
      },
      remove() {
        const idx = layerEl.children.indexOf(node);
        if (idx >= 0) layerEl.children.splice(idx, 1);
      },
      querySelector() {
        querySelectorCalls += 1;
        return null;
      },
    };
    return node;
  }

  const fakeDoc = {
    createElement(tag) {
      return makeTrackedNode(tag);
    },
  };
  const layerEl = makeTrackedNode('div');
  const contentRect = { left: 0, top: 0, width: 1000, height: 600 };

  const pointers = Array.from({ length: 6 }, (_, i) => ({
    authorId: `p${i}`,
    authorName: `User ${i}`,
    x: 0.1 + i * 0.15,
    y: 0.3 + i * 0.08,
    color: '#fabc45',
  }));

  // Initial mount of 6 pointers: all offsetWidth reads must occur in one contiguous block (0 interleaved write->read transitions between reads)
  renderScreenPointersLayer(layerEl, pointers, contentRect, { doc: fakeDoc });
  assert.equal(layerEl.children.length, 6);
  assert.equal(querySelectorCalls, 0, 'Cached labelEl must eliminate querySelector calls');
  assert.equal(offsetWidthReads, 6, 'Each newly mounted pointer label is measured once');
  assert.equal(setPropertyCalls, 24, 'Initial mount writes 4 CSS vars per pointer');

  // Verify no write occurred between the first and last read
  const firstReadIdx = ops.indexOf('read');
  const lastReadIdx = ops.lastIndexOf('read');
  assert.ok(firstReadIdx >= 0 && lastReadIdx >= firstReadIdx);
  for (let i = firstReadIdx; i <= lastReadIdx; i += 1) {
    assert.equal(ops[i], 'read', 'Reads must be strictly batched with zero interleaved writes');
  }

  // Steady-state moves over 10 frames: 0 offsetWidth reads, 0 querySelector calls, 0 setProperty calls
  ops.length = 0;
  offsetWidthReads = 0;
  setPropertyCalls = 0;
  for (let frame = 0; frame < 10; frame += 1) {
    const moved = pointers.map((p) => ({
      ...p,
      x: Math.min(0.95, p.x + frame * 0.005),
      y: p.y,
    }));
    renderScreenPointersLayer(layerEl, moved, contentRect, { doc: fakeDoc });
  }
  assert.equal(
    offsetWidthReads,
    0,
    'Steady-state pointer updates must perform 0 offsetWidth reads',
  );
  assert.equal(querySelectorCalls, 0);
  assert.equal(
    setPropertyCalls,
    0,
    'Unchanged pointer color must not rewrite CSS custom properties',
  );
  assert.equal(ops.includes('read'), false);

  // Changing 1 pointer's authorName and color triggers exactly 1 offsetWidth read and 4 setProperty writes
  const updated = pointers.map((p, idx) =>
    idx === 2 ? { ...p, authorName: 'Renamed Presenter', color: '#3ce8c9' } : p,
  );
  renderScreenPointersLayer(layerEl, updated, contentRect, { doc: fakeDoc });
  assert.equal(offsetWidthReads, 1);
  assert.equal(setPropertyCalls, 4);
});

test('createPrivateMeetingRuntime deduplicates rAF chains, uses expiry-only timers for non-fading annotations, and caches stage dimensions via ResizeObserver', async () => {
  const docListeners = new Map();
  const fakeDoc = {
    fullscreenElement: null,
    activeElement: null,
    addEventListener(type, fn) {
      if (!docListeners.has(type)) docListeners.set(type, []);
      docListeners.get(type).push(fn);
    },
    dispatchEvent(event) {
      for (const fn of docListeners.get(event.type) ?? []) fn(event);
    },
    createElement(tag) {
      const node = makeMockEl(tag);
      node.className = '';
      node.remove = () => {
        const idx = pointersLayerEl.children.indexOf(node);
        if (idx >= 0) pointersLayerEl.children.splice(idx, 1);
      };
      return node;
    },
  };

  function makeMockEl(id) {
    const attrs = new Map();
    const listeners = new Map();
    const children = [];
    const props = new Map();
    return {
      id,
      hidden: false,
      disabled: false,
      textContent: '',
      value: '',
      dataset: {},
      children,
      ownerDocument: fakeDoc,
      style: {
        left: '',
        top: '',
        width: '',
        height: '',
        transform: '',
        setProperty(k, v) {
          props.set(k, v);
        },
      },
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
      appendChild(child) {
        children.push(child);
        return child;
      },
      querySelector(sel) {
        const cls = sel.startsWith('.') ? sel.slice(1) : sel;
        for (const child of children) {
          if (child.className === cls) return child;
        }
        return null;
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
    'meeting-screen-annotation-canvas',
    'meeting-screen-pointers-layer',
    'meeting-screen-overlay',
    'meeting-screen-overlay-title',
    'meeting-screen-overlay-detail',
    'meeting-screen-share-btn',
    'meeting-screen-stop-btn',
    'meeting-screen-annotate-off',
    'meeting-screen-annotate-pointer',
    'meeting-screen-annotate-draw',
    'meeting-screen-annotate-hint',
    'meeting-screen-fs-toolbar',
    'meeting-screen-fs-annotate-off',
    'meeting-screen-fs-annotate-pointer',
    'meeting-screen-fs-annotate-draw',
    'meeting-screen-fs-lock-divider',
    'meeting-screen-fs-lock-badge',
    'meeting-screen-fs-lock-text',
    'meeting-screen-fs-exit-btn',
    'meeting-screen-fullscreen-btn',
  ]) {
    elements.set(id, makeMockEl(id));
  }

  let rectReads = 0;
  let stageRect = { left: 0, top: 0, width: 1000, height: 500 };
  const stageEl = elements.get('meeting-screen-stage');
  stageEl.getBoundingClientRect = () => {
    rectReads += 1;
    return stageRect;
  };
  stageEl.requestFullscreen = () => Promise.resolve();

  const videoEl = elements.get('meeting-screen-video');
  videoEl.videoWidth = 1000;
  videoEl.videoHeight = 500;
  videoEl.play = () => Promise.resolve();

  let canvasClears = 0;
  let canvasStrokes = 0;
  const canvasEl = elements.get('meeting-screen-annotation-canvas');
  canvasEl.getContext = () => ({
    setTransform() {},
    clearRect() {
      canvasClears += 1;
    },
    save() {},
    scale() {},
    restore() {},
    beginPath() {},
    moveTo() {},
    lineTo() {},
    quadraticCurveTo() {},
    closePath() {},
    stroke() {
      canvasStrokes += 1;
    },
    fill() {},
    fillText() {},
    measureText: (label) => ({ width: label.length * 7 }),
  });
  const pointersLayerEl = elements.get('meeting-screen-pointers-layer');

  // Track ResizeObserver, rAF, and setTimeout handles
  let stageResizeCb = null;
  class MockResizeObserver {
    constructor(cb) {
      this.cb = cb;
    }
    observe(target) {
      if (target === stageEl) stageResizeCb = this.cb;
    }
    disconnect() {}
  }

  let nextRafId = 1;
  const pendingRafs = new Map();
  let maxConcurrentRafs = 0;
  let totalRafScheduled = 0;

  let nextTimerId = 1;
  const pendingTimers = new Map();

  const origWindow = globalThis.window;
  const origNavigator = globalThis.navigator;
  const origRTCPeerConnection = globalThis.RTCPeerConnection;
  const origResizeObserver = globalThis.ResizeObserver;

  class MinimalMockPC {
    close() {}
  }
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: { isSecureContext: true, location: { hostname: 'localhost' }, devicePixelRatio: 2 },
  });
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: {
      mediaDevices: {
        getDisplayMedia: async () => {
          const track = {
            id: 'vt-perf',
            kind: 'video',
            readyState: 'live',
            onended: null,
            stop() {
              this.readyState = 'ended';
            },
            getSettings() {
              return { frameRate: 30 };
            },
          };
          return {
            getVideoTracks: () => [track],
            getAudioTracks: () => [],
            getTracks: () => [track],
          };
        },
      },
    },
  });
  Object.defineProperty(globalThis, 'RTCPeerConnection', {
    configurable: true,
    value: MinimalMockPC,
  });
  Object.defineProperty(globalThis, 'ResizeObserver', {
    configurable: true,
    value: MockResizeObserver,
  });

  let now = 20_000;
  try {
    const runtime = createPrivateMeetingRuntime({
      screenToolModule,
      getElementById: (id) => elements.get(id) ?? null,
      getActiveZone: () => CONSEJO,
      getSelf: () => ({ id: 'self-1', name: 'Alex' }),
      getSocket: () => ({ readyState: 1, send() {} }),
      nowFn: () => now,
      requestAnimationFrameFn: (cb) => {
        const id = nextRafId++;
        totalRafScheduled += 1;
        pendingRafs.set(id, cb);
        if (pendingRafs.size > maxConcurrentRafs) maxConcurrentRafs = pendingRafs.size;
        return id;
      },
      cancelAnimationFrameFn: (id) => {
        pendingRafs.delete(id);
      },
      setIntervalFn: () => 1,
      clearIntervalFn: () => {},
      setTimeoutFn: (cb, ms) => {
        const id = nextTimerId++;
        pendingTimers.set(id, { cb, ms });
        return id;
      },
      clearTimeoutFn: (id) => {
        pendingTimers.delete(id);
      },
    });

    runtime.setActiveZone(CONSEJO);
    elements.get('meeting-screen-share-btn').click();
    await new Promise((r) => setTimeout(r, 20));
    runtime.applyPacket({
      type: 'meeting_screen',
      action: 'start',
      spotId: CONSEJO.id,
      screen: {
        sessionId: 'sess-perf-1',
        presenterId: 'self-1',
        presenterName: 'Alex',
        startedAt: now,
      },
    });

    // Seed ResizeObserver cache with 1000x500
    assert.ok(stageResizeCb, 'ResizeObserver must observe screenStageEl');
    stageResizeCb([{ borderBoxSize: [{ inlineSize: 1000, blockSize: 500 }] }]);
    rectReads = 0;
    canvasClears = 0;
    canvasStrokes = 0;
    totalRafScheduled = 0;

    // 1. 20 remote moving pointer packets over 1 second -> 0 rAF, 1 expiry timer, 0 getBoundingClientRect reads, 0 canvas clears
    for (let i = 0; i < 20; i += 1) {
      now += 50;
      runtime.applyPacket(
        {
          type: 'meeting_screen_annotation',
          spotId: CONSEJO.id,
          sessionId: 'sess-perf-1',
          authorId: 'peer-1',
          authorName: 'Maya',
          action: 'pointer',
          x: 0.1 + i * 0.03,
          y: 0.5,
          color: '#fabc45',
        },
        { receivedAt: now },
      );
    }
    assert.equal(totalRafScheduled, 0, 'Pointer-only annotations must not schedule rAF');
    assert.equal(pendingRafs.size, 0);
    assert.equal(pendingTimers.size, 1, 'Exactly one expiry timer should be pending');
    assert.equal([...pendingTimers.values()][0].ms, MEETING_SCREEN_ANNOTATION_POINTER_IDLE_MS);
    assert.equal(
      rectReads,
      0,
      'Cached stage dimensions must avoid per-frame getBoundingClientRect',
    );
    assert.equal(canvasClears, 0, 'Empty canvas must not clearRect on pointer-only updates');

    // Firing the expiry timer after 2000ms prunes the pointer and leaves 0 timers / 0 rAF
    now += MEETING_SCREEN_ANNOTATION_POINTER_IDLE_MS;
    const [[expiryId, expiryEntry]] = [...pendingTimers.entries()];
    pendingTimers.delete(expiryId);
    expiryEntry.cb();
    assert.equal(pointersLayerEl.children.length, 0);
    assert.equal(pendingTimers.size, 0);
    assert.equal(pendingRafs.size, 0);

    // 2. Non-fading stroke (final: false) schedules expiry timer only, 0 rAF, and draws once
    now += 100;
    runtime.applyPacket(
      {
        type: 'meeting_screen_annotation',
        spotId: CONSEJO.id,
        sessionId: 'sess-perf-1',
        authorId: 'peer-1',
        authorName: 'Maya',
        action: 'stroke',
        strokeId: 'st-1',
        final: false,
        stroke: {
          tool: 'pen',
          color: '#3ce8c9',
          width: 2.5,
          points: [
            [0.1, 0.2],
            [0.4, 0.5],
          ],
        },
      },
      { receivedAt: now },
    );
    assert.equal(totalRafScheduled, 0, 'Non-fading stroke must not schedule rAF');
    assert.equal(pendingTimers.size, 1);
    assert.equal(canvasStrokes, 1);

    // Moving pointer while static stroke is present must NOT redraw the canvas
    now += 50;
    runtime.applyPacket(
      {
        type: 'meeting_screen_annotation',
        spotId: CONSEJO.id,
        sessionId: 'sess-perf-1',
        authorId: 'peer-1',
        authorName: 'Maya',
        action: 'pointer',
        x: 0.6,
        y: 0.4,
        color: '#fabc45',
      },
      { receivedAt: now },
    );
    assert.equal(canvasStrokes, 1, 'Pointer move must not redraw unchanged static stroke');

    // 3. Finalizing stroke starts a single rAF chain; 20 synchronous pointer packets during fade must never leak duplicate rAF handles
    now += 50;
    runtime.applyPacket(
      {
        type: 'meeting_screen_annotation',
        spotId: CONSEJO.id,
        sessionId: 'sess-perf-1',
        authorId: 'peer-1',
        authorName: 'Maya',
        action: 'stroke',
        strokeId: 'st-1',
        final: true,
        stroke: {
          tool: 'pen',
          color: '#3ce8c9',
          width: 2.5,
          points: [[0.5, 0.6]],
        },
      },
      { receivedAt: now },
    );
    assert.equal(pendingRafs.size, 1, 'Fading stroke must schedule exactly one rAF');
    assert.equal(pendingTimers.size, 0, 'Expiry timer must be cancelled when switching to rAF');

    for (let i = 0; i < 20; i += 1) {
      now += 16;
      runtime.applyPacket(
        {
          type: 'meeting_screen_annotation',
          spotId: CONSEJO.id,
          sessionId: 'sess-perf-1',
          authorId: 'peer-1',
          authorName: 'Maya',
          action: 'pointer',
          x: 0.2 + i * 0.02,
          y: 0.5,
          color: '#fabc45',
        },
        { receivedAt: now },
      );
      assert.equal(pendingRafs.size, 1, 'Concurrent rAF chains must never exceed 1');
    }
    assert.equal(maxConcurrentRafs, 1, 'Max concurrent rAF chains must stay at 1');

    // 4. Fullscreen change invalidates cached stage dimensions and realigns immediately
    stageRect = { left: 0, top: 0, width: 1920, height: 1080 };
    fakeDoc.fullscreenElement = stageEl;
    fakeDoc.dispatchEvent({ type: 'fullscreenchange' });
    assert.equal(rectReads, 1, 'fullscreenchange must refresh stage size once');
    assert.equal(canvasEl.style.width, '1920px');
    assert.equal(canvasEl.style.height, '960px');
  } finally {
    Object.defineProperty(globalThis, 'window', { configurable: true, value: origWindow });
    Object.defineProperty(globalThis, 'navigator', { configurable: true, value: origNavigator });
    Object.defineProperty(globalThis, 'RTCPeerConnection', {
      configurable: true,
      value: origRTCPeerConnection,
    });
    Object.defineProperty(globalThis, 'ResizeObserver', {
      configurable: true,
      value: origResizeObserver,
    });
  }
});

test('fullscreen screen share moves focus into toolbar, traps Tab inside stage, marks background inert, restores focus on exit, and cleans up on zone leave', () => {
  const docListeners = new Map();
  const fakeDoc = {
    activeElement: null,
    fullscreenElement: null,
    body: { tagName: 'BODY', children: [] },
    contains(node) {
      return Boolean(node);
    },
    addEventListener(type, fn) {
      const list = docListeners.get(type) ?? [];
      list.push(fn);
      docListeners.set(type, list);
    },
    removeEventListener(type, fn) {
      const list = docListeners.get(type) ?? [];
      const idx = list.indexOf(fn);
      if (idx >= 0) list.splice(idx, 1);
    },
    dispatchKeydown(key, { shiftKey = false } = {}) {
      let prevented = false;
      const ev = {
        key,
        shiftKey,
        preventDefault() {
          prevented = true;
        },
      };
      for (const fn of [...(docListeners.get('keydown') ?? [])]) {
        fn(ev);
      }
      return prevented;
    },
  };

  function makeNode(id, tagName = 'DIV') {
    const attrs = new Map();
    const node = {
      id,
      tagName,
      ownerDocument: fakeDoc,
      parentElement: null,
      children: [],
      hidden: false,
      disabled: false,
      inert: false,
      textContent: '',
      dataset: {},
      appendChild(child) {
        child.parentElement = node;
        node.children.push(child);
        return child;
      },
      contains(other) {
        let cur = other;
        while (cur) {
          if (cur === node) return true;
          cur = cur.parentElement;
        }
        return false;
      },
      setAttribute(name, val) {
        attrs.set(name, String(val));
      },
      getAttribute(name) {
        return attrs.has(name) ? attrs.get(name) : null;
      },
      hasAttribute(name) {
        return attrs.has(name);
      },
      removeAttribute(name) {
        attrs.delete(name);
      },
      focus() {
        fakeDoc.activeElement = node;
      },
    };
    return node;
  }

  const mainEl = makeNode('app', 'MAIN');
  const livePoliteEl = makeNode('hud-live-polite', 'DIV');
  livePoliteEl.setAttribute('role', 'status');
  livePoliteEl.setAttribute('aria-live', 'polite');
  const hudEl = makeNode('hud', 'DIV');
  const headerEl = makeNode('hud-header', 'HEADER');
  const screenBodyEl = makeNode('meeting-screen-body', 'DIV');
  const actionsEl = makeNode('meeting-screen-actions', 'DIV');
  const fullscreenBtn = makeNode('meeting-screen-fullscreen-btn', 'BUTTON');
  const shareBtn = makeNode('meeting-screen-share-btn', 'BUTTON');
  const toggleBtn = makeNode('meeting-screen-toggle', 'BUTTON');
  actionsEl.appendChild(shareBtn);
  actionsEl.appendChild(fullscreenBtn);

  const stageEl = makeNode('meeting-screen-stage', 'DIV');
  stageEl.requestFullscreen = () => {};
  const fsToolbarEl = makeNode('meeting-screen-fs-toolbar', 'DIV');
  fsToolbarEl.hidden = true;
  const fsOffBtn = makeNode('meeting-screen-fs-annotate-off', 'BUTTON');
  const fsPointerBtn = makeNode('meeting-screen-fs-annotate-pointer', 'BUTTON');
  const fsDrawBtn = makeNode('meeting-screen-fs-annotate-draw', 'BUTTON');
  const fsExitBtn = makeNode('meeting-screen-fs-exit-btn', 'BUTTON');
  fsExitBtn.disabled = true;
  fsToolbarEl.appendChild(fsOffBtn);
  fsToolbarEl.appendChild(fsPointerBtn);
  fsToolbarEl.appendChild(fsDrawBtn);
  fsToolbarEl.appendChild(fsExitBtn);
  stageEl.appendChild(fsToolbarEl);

  const fsButtons = [fsOffBtn, fsPointerBtn, fsDrawBtn, fsExitBtn];
  fsToolbarEl.querySelectorAll = () => fsButtons;
  stageEl.querySelectorAll = () => fsButtons;

  screenBodyEl.appendChild(stageEl);
  screenBodyEl.appendChild(actionsEl);
  hudEl.appendChild(headerEl);
  hudEl.appendChild(toggleBtn);
  hudEl.appendChild(screenBodyEl);
  mainEl.appendChild(livePoliteEl);
  mainEl.appendChild(hudEl);
  fakeDoc.body.children.push(mainEl);
  mainEl.parentElement = fakeDoc.body;

  let presenterLock = null;
  const screenState = {
    role: 'viewer',
    status: 'live',
    spotId: CONSEJO.id,
    sessionId: 'sess-fs-focus-1',
    selectedSessionId: 'sess-fs-focus-1',
    presenterName: 'Alex',
    stream: { getAudioTracks: () => [] },
    hasAudio: false,
    viewerCount: 2,
    fps: 24,
    errorReason: null,
    isSupported: true,
    supportReason: 'ok',
    activeShares: [{ sessionId: 'sess-fs-focus-1', presenterId: 'p1', presenterName: 'Alex' }],
  };

  const ctrl = createPrivateZoneHudController({
    screenToggleEl: toggleBtn,
    screenStageEl: stageEl,
    screenVideoEl: { muted: true, srcObject: null, play: () => Promise.resolve() },
    screenShareBtnEl: shareBtn,
    screenFsToolbarEl: fsToolbarEl,
    screenFsAnnotateOffEl: fsOffBtn,
    screenFsAnnotatePointerEl: fsPointerBtn,
    screenFsAnnotateDrawEl: fsDrawBtn,
    screenFsExitBtnEl: fsExitBtn,
    screenFullscreenBtnEl: fullscreenBtn,
    getSelfId: () => 'viewer-1',
    getPresenter: () => presenterLock,
    getScreenState: () => screenState,
    getScreenAnnotationMode: () => 'off',
  });

  ctrl.setActiveZone(CONSEJO);
  fullscreenBtn.focus();
  assert.equal(fakeDoc.activeElement, fullscreenBtn);

  // 1. Entering fullscreen moves focus into #meeting-screen-fs-toolbar, marks background inert, excludes live region
  fakeDoc.fullscreenElement = stageEl;
  ctrl.syncScreen(CONSEJO.id);
  assert.equal(fsToolbarEl.hidden, false);
  assert.equal(fsExitBtn.disabled, false);
  assert.equal(stageEl.contains(fakeDoc.activeElement), true);
  assert.equal(fakeDoc.activeElement, fsOffBtn);
  assert.equal(actionsEl.inert, true);
  assert.equal(headerEl.inert, true);
  assert.equal(livePoliteEl.inert, false);

  // 2. Tab wraps from #meeting-screen-fs-exit-btn -> #meeting-screen-fs-annotate-off and Shift+Tab wraps back
  fsExitBtn.focus();
  assert.equal(fakeDoc.dispatchKeydown('Tab', { shiftKey: false }), true);
  assert.equal(fakeDoc.activeElement, fsOffBtn);
  assert.equal(fakeDoc.dispatchKeydown('Tab', { shiftKey: true }), true);
  assert.equal(fakeDoc.activeElement, fsExitBtn);

  // 3. Exiting fullscreen clears inertness and restores focus to #meeting-screen-fullscreen-btn
  fakeDoc.fullscreenElement = null;
  ctrl.syncScreen(CONSEJO.id);
  assert.equal(fsToolbarEl.hidden, true);
  assert.equal(fsExitBtn.disabled, true);
  assert.equal(actionsEl.inert, false);
  assert.equal(headerEl.inert, false);
  assert.equal(fakeDoc.activeElement, fullscreenBtn);
  assert.equal(fakeDoc.dispatchKeydown('Tab', { shiftKey: false }), false);

  // 4. Entering fullscreen when annotations are presenter-locked falls back to #meeting-screen-fs-exit-btn
  presenterLock = { presenterId: 'presenter-1', presenterName: 'Alex' };
  ctrl.syncScreen(CONSEJO.id);
  fullscreenBtn.focus();
  fakeDoc.fullscreenElement = stageEl;
  ctrl.syncScreen(CONSEJO.id);
  assert.equal(fsOffBtn.disabled, true);
  assert.equal(fakeDoc.activeElement, fsExitBtn);
  assert.equal(actionsEl.inert, true);

  // 5. Leaving the meeting zone while fullscreen clears background inertness
  ctrl.setActiveZone(null);
  assert.equal(actionsEl.inert, false);
  assert.equal(headerEl.inert, false);
});

test('fullscreen screen toolbar markup and CSS use shared reflow primitives for 320px viewports', () => {
  assert.match(
    MEETING_SLIDE_READER_HTML,
    /class="meeting-screen-fs-toolbar-pill reflow-row"/,
    'Fullscreen toolbar pill must use shared .reflow-row primitive',
  );
  assert.match(
    MEETING_SLIDE_READER_HTML,
    /id="meeting-screen-fs-toolbar"[\s\S]*class="meeting-screen-annotation-group reflow-row"/,
    'Fullscreen annotation button group must use shared .reflow-row primitive',
  );
  assert.match(
    MEETING_SLIDE_READER_HTML,
    /id="meeting-screen-fs-annotate-hint"[^>]*class="meeting-screen-annotate-hint reflow-pill"/,
    'Fullscreen annotation hint must use shared .reflow-pill primitive',
  );
  assert.match(
    MEETING_SLIDE_READER_HTML,
    /id="meeting-screen-fs-lock-badge"[^>]*class="meeting-screen-fs-lock-badge reflow-pill"/,
    'Fullscreen lock badge must use shared .reflow-pill primitive',
  );

  const css = `${readFileSync(new URL('../src/hud-meeting-reader.css', import.meta.url), 'utf8')}\n${readFileSync(new URL('../src/meeting-screen-tool.css', import.meta.url), 'utf8')}`;
  for (const selector of [
    '.meeting-screen-fs-lock-badge',
    '.meeting-screen-fs-exit-btn',
    '.meeting-screen-annotate-btn',
    '.meeting-screen-annotate-hint',
  ]) {
    const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const match = css.match(new RegExp(`${escaped}\\s*\\{[^}]*\\}`));
    assert.ok(match, `Expected CSS rule for ${selector}`);
    assert.doesNotMatch(
      match[0],
      /white-space\s*:\s*nowrap/,
      `${selector} must not declare white-space: nowrap`,
    );
  }
  const pillRule = css.match(/\.meeting-screen-fs-toolbar-pill\s*\{[^}]*\}/);
  assert.ok(pillRule, 'Expected CSS rule for .meeting-screen-fs-toolbar-pill');
  assert.match(pillRule[0], /flex-wrap\s*:\s*wrap/);
  assert.match(pillRule[0], /justify-content\s*:\s*center/);
  assert.match(
    css,
    /@media\s*\(max-width:\s*480px\)\s*\{[\s\S]*\.meeting-screen-fs-divider\s*\{\s*display:\s*none;/,
    'Expected @media (max-width: 480px) rule hiding decorative .meeting-screen-fs-divider',
  );
});

test('clampScreenViewport and computeAnchoredScreenViewport clamp zoom/pan bounds and preserve cursor anchor', () => {
  // 1. Zoom clamps to [1, 4] and resets pan to (0, 0) at 1x
  assert.deepEqual(clampScreenViewport({ zoom: 0.5, panX: 50, panY: -40 }, 800, 450, 1920, 1080), {
    zoom: 1,
    panX: 0,
    panY: 0,
  });
  assert.deepEqual(
    clampScreenViewport({ zoom: 6, panX: 9999, panY: -9999 }, 800, 450, 1920, 1080),
    {
      zoom: 4,
      panX: 1200,
      panY: -675,
    },
  );

  // 2. 16:9 video in 800x450 stage at 2x -> scaled size 1600x900 -> maxPanX=400, maxPanY=225
  assert.deepEqual(clampScreenViewport({ zoom: 2, panX: 500, panY: -300 }, 800, 450, 1920, 1080), {
    zoom: 2,
    panX: 400,
    panY: -225,
  });

  // 3. Pillarboxed 4:3 video in 1920x1080 stage -> base 1440x1080.
  // At 1.25x, scaled width is 1800 <= 1920 so maxPanX = 0; scaled height is 1350 -> maxPanY = 135.
  assert.deepEqual(
    clampScreenViewport({ zoom: 1.25, panX: 200, panY: 200 }, 1920, 1080, 1200, 900),
    { zoom: 1.25, panX: 0, panY: 135 },
  );

  // 4. Cursor-anchored zoom from 1x to 2x at (600, 112.5) on 800x450 stage (normalized 0.75, 0.25)
  const anchored = computeAnchoredScreenViewport(
    { zoom: 1, panX: 0, panY: 0 },
    2,
    600,
    112.5,
    800,
    450,
    1920,
    1080,
  );
  assert.deepEqual(anchored, { zoom: 2, panX: -200, panY: 112.5 });
  // The video point under (600, 112.5) must still map to normalized (0.75, 0.25) after zoom
  const stageRect = { left: 100, top: 50, width: 800, height: 450 };
  assert.deepEqual(
    clientPointToVideoNormalized(100 + 600, 50 + 112.5, stageRect, 1920, 1080, {
      viewport: anchored,
    }),
    { x: 0.75, y: 0.25 },
  );

  // 5. Transform string formatting
  assert.equal(formatScreenVideoTransform({ zoom: 1, panX: 0, panY: 0 }), '');
  assert.equal(
    formatScreenVideoTransform({ zoom: 2, panX: -200, panY: 112.5 }),
    'translate3d(-200px, 112.5px, 0) scale(2)',
  );
});

test('computeVideoContentRect, clientPointToVideoNormalized, renderScreenAnnotationCanvas, and renderScreenPointersLayer project accurately at 200% and 400% zoom', () => {
  const stageRect = { left: 0, top: 0, width: 800, height: 450 };
  const vp2x = { zoom: 2, panX: -200, panY: 100 };
  const rect2x = computeVideoContentRect(800, 450, 1920, 1080, vp2x);
  assert.deepEqual(rect2x, { left: -600, top: -125, width: 1600, height: 900 });

  // Normalized point (0.5, 0.5) is at stage x = -600 + 800 = 200, y = -125 + 450 = 325
  assert.deepEqual(
    clientPointToVideoNormalized(200, 325, stageRect, 1920, 1080, { viewport: vp2x }),
    { x: 0.5, y: 0.5 },
  );

  // At 400% zoom panned to top-left edge (panX = +1200, panY = +675 -> left=0, top=0, width=3200, height=1800)
  const vp4x = { zoom: 4, panX: 1200, panY: 675 };
  assert.deepEqual(
    clientPointToVideoNormalized(400, 225, stageRect, 1920, 1080, { viewport: vp4x }),
    { x: 0.125, y: 0.125 },
  );

  // Canvas backing store stays bounded to visible stage * DPR at 400% zoom while projecting stroke pixels accurately
  const drawCalls = [];
  const fakeCtx = {
    setTransform() {},
    clearRect() {},
    save() {},
    restore() {},
    scale(sx, sy) {
      drawCalls.push({ op: 'scale', sx, sy });
    },
    beginPath() {},
    moveTo(x, y) {
      drawCalls.push({ op: 'moveTo', x, y });
    },
    lineTo(x, y) {
      drawCalls.push({ op: 'lineTo', x, y });
    },
    stroke() {},
    measureText: (txt) => ({ width: txt.length * 7 }),
    quadraticCurveTo() {},
    closePath() {},
    fill() {},
    fillText() {},
  };
  const fakeCanvas = {
    width: 0,
    height: 0,
    style: {},
    getContext: () => fakeCtx,
  };
  const rect4x = computeVideoContentRect(800, 450, 1920, 1080, vp4x);
  renderScreenAnnotationCanvas(
    fakeCanvas,
    [
      {
        id: 's1',
        authorId: 'p1',
        authorName: 'Maya',
        color: '#3ce8c9',
        width: 2.5,
        points: [
          [0.125, 0.125],
          [0.25, 0.25],
        ],
        completedAt: null,
      },
    ],
    rect4x,
    1_000,
    { dpr: 2, stageRect },
  );
  assert.equal(fakeCanvas.width, 1600, 'Canvas width must stay bounded to stageWidth * dpr');
  assert.equal(fakeCanvas.height, 900, 'Canvas height must stay bounded to stageHeight * dpr');
  assert.deepEqual(
    drawCalls.find((c) => c.op === 'moveTo'),
    { op: 'moveTo', x: 400, y: 225 },
  );
  assert.deepEqual(
    drawCalls.find((c) => c.op === 'lineTo'),
    { op: 'lineTo', x: 800, y: 450 },
  );

  // Pointers layer shows visible pointer at projected stage coordinates and hides offscreen pointer when zoomed
  const createdNodes = [];
  const fakeDoc = {
    createElement(tag) {
      const node = {
        tagName: tag.toUpperCase(),
        className: '',
        dataset: {},
        hidden: false,
        textContent: '',
        offsetWidth: 40,
        children: [],
        style: {
          setProperty(k, v) {
            this[k] = v;
          },
        },
        appendChild(child) {
          this.children.push(child);
          return child;
        },
        remove() {},
      };
      createdNodes.push(node);
      return node;
    },
  };
  const fakeLayer = {
    style: {},
    children: [],
    ownerDocument: fakeDoc,
    appendChild(child) {
      this.children.push(child);
      return child;
    },
  };
  renderScreenPointersLayer(
    fakeLayer,
    [
      { authorId: 'visible', authorName: 'Maya', x: 0.125, y: 0.125, color: '#fabc45' },
      { authorId: 'offscreen', authorName: 'Alex', x: 0.9, y: 0.9, color: '#3ce8c9' },
    ],
    rect4x,
    { doc: fakeDoc, stageRect },
  );
  const visibleNode = fakeLayer.children.find((n) => n.dataset.authorId === 'visible');
  const offscreenNode = fakeLayer.children.find((n) => n.dataset.authorId === 'offscreen');
  assert.ok(visibleNode);
  assert.ok(offscreenNode);
  assert.equal(visibleNode.hidden, false);
  assert.match(visibleNode.style.transform, /translate3d\(400px, 225px, 0\)/);
  assert.equal(offscreenNode.hidden, true, 'Offscreen pointer must be hidden when zoomed in');
});

test('screen runtime tool wires zoom buttons, wheel zoom, drag-pan, Space+drag, double-click, keyboard pan, and sharer-switch reset', () => {
  // Verify zoom markup exists in both embedded view actions and fullscreen toolbar
  assert.ok(MEETING_SLIDE_READER_HTML.includes('id="meeting-screen-zoom-out-btn"'));
  assert.ok(MEETING_SLIDE_READER_HTML.includes('id="meeting-screen-zoom-reset-btn"'));
  assert.ok(MEETING_SLIDE_READER_HTML.includes('id="meeting-screen-zoom-in-btn"'));
  assert.ok(MEETING_SLIDE_READER_HTML.includes('id="meeting-screen-fs-zoom-out-btn"'));
  assert.ok(MEETING_SLIDE_READER_HTML.includes('id="meeting-screen-fs-zoom-readout-btn"'));
  assert.ok(MEETING_SLIDE_READER_HTML.includes('id="meeting-screen-fs-zoom-in-btn"'));
  assert.ok(MEETING_SLIDE_READER_HTML.includes('id="meeting-screen-fs-zoom-reset-btn"'));
  assert.ok(MEETING_SLIDE_READER_HTML.includes('id="meeting-screen-fs-status-pill"'));

  const listenersMap = new Map();
  const docListeners = new Map();
  let stageWidth = 800;
  let stageHeight = 450;
  const fakeDoc = {
    fullscreenElement: null,
    activeElement: null,
    body: { tagName: 'BODY' },
    addEventListener(type, fn) {
      if (!docListeners.has(type)) docListeners.set(type, []);
      docListeners.get(type).push(fn);
    },
    dispatchEvent(type, ev = {}) {
      for (const fn of docListeners.get(type) ?? []) fn(ev);
    },
  };

  function makeEl(id, tagName = 'BUTTON') {
    const attrs = new Map();
    const listeners = new Map();
    listenersMap.set(id, listeners);
    return {
      id,
      tagName,
      disabled: false,
      hidden: false,
      textContent: '',
      dataset: {},
      style: {
        transform: '',
        setProperty(k, v) {
          this[k] = v;
        },
      },
      ownerDocument: fakeDoc,
      children: [],
      videoWidth: 1920,
      videoHeight: 1080,
      srcObject: null,
      muted: true,
      play: () => Promise.resolve(),
      getBoundingClientRect: () => ({ left: 0, top: 0, width: stageWidth, height: stageHeight }),
      getContext: () => ({
        setTransform() {},
        clearRect() {},
        save() {},
        restore() {},
        scale() {},
        beginPath() {},
        moveTo() {},
        lineTo() {},
        quadraticCurveTo() {},
        closePath() {},
        arc() {},
        stroke() {},
        fill() {},
        fillText() {},
        measureText: (txt) => ({ width: String(txt).length * 7 }),
      }),
      setPointerCapture() {},
      releasePointerCapture() {},
      closest: () => null,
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
        if (!listeners.has(type)) listeners.set(type, []);
        listeners.get(type).push(fn);
      },
      dispatch(type, ev = {}) {
        for (const fn of listeners.get(type) ?? []) fn(ev);
      },
      querySelector: () => null,
    };
  }

  const els = new Map();
  const ids = [
    ['meeting-screen-toggle', 'BUTTON'],
    ['meeting-screen-body', 'DIV'],
    ['meeting-screen-summary', 'SPAN'],
    ['meeting-screen-stage', 'DIV'],
    ['meeting-screen-video', 'VIDEO'],
    ['meeting-screen-annotation-canvas', 'CANVAS'],
    ['meeting-screen-pointers-layer', 'DIV'],
    ['meeting-screen-fs-status-pill', 'DIV'],
    ['meeting-screen-fs-status-label', 'SPAN'],
    ['meeting-screen-fs-toolbar', 'DIV'],
    ['meeting-screen-annotate-off', 'BUTTON'],
    ['meeting-screen-annotate-pointer', 'BUTTON'],
    ['meeting-screen-annotate-draw', 'BUTTON'],
    ['meeting-screen-fs-annotate-off', 'BUTTON'],
    ['meeting-screen-fs-annotate-pointer', 'BUTTON'],
    ['meeting-screen-fs-annotate-draw', 'BUTTON'],
    ['meeting-screen-zoom-out-btn', 'BUTTON'],
    ['meeting-screen-zoom-reset-btn', 'BUTTON'],
    ['meeting-screen-zoom-in-btn', 'BUTTON'],
    ['meeting-screen-fs-zoom-out-btn', 'BUTTON'],
    ['meeting-screen-fs-zoom-readout-btn', 'BUTTON'],
    ['meeting-screen-fs-zoom-in-btn', 'BUTTON'],
    ['meeting-screen-fs-zoom-reset-btn', 'BUTTON'],
    ['meeting-screen-fs-exit-btn', 'BUTTON'],
    ['meeting-screen-fullscreen-btn', 'BUTTON'],
    ['meeting-screen-pip-btn', 'BUTTON'],
  ];
  for (const [id, tag] of ids) {
    els.set(id, makeEl(id, tag));
  }

  const sentAnnotations = [];
  const activeZone = CONSEJO;
  let screenHud = null;
  const fakeController = {
    attachScreenHud(hud) {
      screenHud = hud;
    },
    syncScreen() {
      screenHud?.renderScreen(activeZone, { announce: false });
    },
    getPresenterLockState: () => ({ lock: null, isLockedByOther: false }),
    getActiveZone: () => activeZone,
    setScreenExpanded: () => {},
  };

  const origRtcDesc = Object.getOwnPropertyDescriptor(globalThis, 'RTCPeerConnection');
  let lastPc = null;
  class FakePeerConnection {
    constructor() {
      this.connectionState = 'new';
      this.iceConnectionState = 'new';
      this.ontrack = null;
      this.onicecandidate = null;
      this.onconnectionstatechange = null;
      lastPc = this;
    }
    addTransceiver() {}
    setRemoteDescription() {
      return Promise.resolve();
    }
    createAnswer() {
      return Promise.resolve({ type: 'answer', sdp: 'v=0' });
    }
    setLocalDescription() {
      return Promise.resolve();
    }
    addIceCandidate() {
      return Promise.resolve();
    }
    close() {}
  }
  Object.defineProperty(globalThis, 'RTCPeerConnection', {
    value: FakePeerConnection,
    configurable: true,
    writable: true,
  });

  let tool = null;
  try {
    tool = screenToolModule.createMeetingScreenRuntimeTool({
      controller: fakeController,
      getElementById: (id) => els.get(id) ?? null,
      getActiveZone: () => activeZone,
      getSelf: () => ({ id: 'viewer-1', name: 'Maya' }),
      triggerMeetingScreenAction: () => true,
      triggerMeetingScreenSignal: () => true,
      triggerMeetingScreenAnnotation: (_spotId, payload) => {
        sentAnnotations.push(payload);
        return true;
      },
      requestAnimationFrameFn: () => null,
      cancelAnimationFrameFn: () => {},
      setTimeoutFn: () => 1,
      clearTimeoutFn: () => {},
      setIntervalFn: () => 1,
      clearIntervalFn: () => {},
    });

    const stageEl = els.get('meeting-screen-stage');
    const videoEl = els.get('meeting-screen-video');
    const canvasEl = els.get('meeting-screen-annotation-canvas');
    const zoomInBtn = els.get('meeting-screen-zoom-in-btn');
    const zoomOutBtn = els.get('meeting-screen-zoom-out-btn');
    const zoomResetBtn = els.get('meeting-screen-zoom-reset-btn');
    const fsZoomInBtn = els.get('meeting-screen-fs-zoom-in-btn');
    const fsZoomReadoutBtn = els.get('meeting-screen-fs-zoom-readout-btn');
    const fsZoomResetBtn = els.get('meeting-screen-fs-zoom-reset-btn');
    const fsStatusPill = els.get('meeting-screen-fs-status-pill');
    const fsStatusLabel = els.get('meeting-screen-fs-status-label');
    const drawBtn = els.get('meeting-screen-annotate-draw');

    // 1. Before any stream is active, zoom controls stay disabled
    fakeController.syncScreen();
    assert.equal(zoomInBtn.disabled, true);
    assert.equal(zoomOutBtn.disabled, true);
    assert.equal(zoomResetBtn.disabled, true);
    assert.equal(fsZoomInBtn.disabled, true);

    // 2. Start remote screen share and deliver track -> stream becomes live
    tool.applyPacket(
      {
        type: 'meeting_screen',
        action: 'start',
        spotId: CONSEJO.id,
        screen: {
          sessionId: 'sess-a',
          presenterId: 'presenter-1',
          presenterName: 'Alex',
          hasAudio: false,
          fps: 30,
        },
        shares: [
          {
            sessionId: 'sess-a',
            presenterId: 'presenter-1',
            presenterName: 'Alex',
            hasAudio: false,
            fps: 30,
          },
        ],
      },
      { allowFeedback: false },
    );
    tool.applyPacket({
      type: 'meeting_screen_signal',
      spotId: CONSEJO.id,
      sessionId: 'sess-a',
      fromId: 'presenter-1',
      signalType: 'offer',
      sdp: { type: 'offer', sdp: 'v=0' },
    });
    const fakeStream = { getAudioTracks: () => [], getVideoTracks: () => [{ kind: 'video' }] };
    lastPc.ontrack?.({ streams: [fakeStream], track: { kind: 'video' } });
    fakeController.syncScreen();

    assert.equal(zoomInBtn.disabled, false);
    assert.equal(zoomOutBtn.disabled, true);
    assert.equal(zoomResetBtn.disabled, true);
    assert.equal(zoomResetBtn.textContent, '100%');

    // 3. Button zoom in -> 125% -> 150% -> 200%
    for (let i = 0; i < 4; i += 1) {
      zoomInBtn.dispatch('click');
    }
    assert.equal(zoomResetBtn.textContent, '200%');
    assert.equal(zoomOutBtn.disabled, false);
    assert.equal(zoomResetBtn.disabled, false);
    assert.equal(stageEl.dataset.zoomed, 'true');
    assert.equal(videoEl.style.transform, 'translate3d(0px, 0px, 0) scale(2)');

    // 4. Fullscreen status pill shows Live · 200% and toolbar zoom controls activate
    fakeDoc.fullscreenElement = stageEl;
    fakeDoc.dispatchEvent('fullscreenchange');
    assert.equal(fsStatusPill.hidden, false);
    assert.equal(fsStatusLabel.textContent, 'Live · 200%');
    assert.equal(fsZoomReadoutBtn.textContent, '200%');
    assert.equal(fsZoomResetBtn.disabled, false);

    // 5. Drag-pan when annotation mode is off clamps to bounds and toggles data-panning
    stageEl.dispatch('pointerdown', { button: 0, pointerId: 1, clientX: 400, clientY: 225 });
    assert.equal(stageEl.dataset.panning, 'true');
    stageEl.dispatch('pointermove', { pointerId: 1, clientX: 900, clientY: 600 });
    // At 2x on 800x450, maxPanX=400, maxPanY=225
    assert.equal(videoEl.style.transform, 'translate3d(400px, 225px, 0) scale(2)');
    stageEl.dispatch('pointerup', { pointerId: 1 });
    assert.equal(stageEl.dataset.panning, 'false');

    // 6. Drawing while zoomed to 200% (panX=400, panY=225 -> left=0, top=0, width=1600, height=900)
    // maps client (400, 225) to normalized video (0.25, 0.25)
    drawBtn.dispatch('click');
    canvasEl.dispatch('pointerdown', { button: 0, pointerId: 2, clientX: 400, clientY: 225 });
    canvasEl.dispatch('pointerup', { pointerId: 2 });
    const strokePayload = sentAnnotations.find((a) => a.action === 'stroke');
    assert.ok(strokePayload);
    assert.deepEqual(strokePayload.stroke.points[0], [0.25, 0.25]);

    // 7. Middle-mouse drag while in Draw mode pans without starting a new stroke
    const strokesBeforePan = sentAnnotations.filter((a) => a.action === 'stroke').length;
    canvasEl.dispatch('pointerdown', { button: 1, pointerId: 3, clientX: 400, clientY: 225 });
    assert.equal(stageEl.dataset.panning, 'true');
    canvasEl.dispatch('pointermove', { pointerId: 3, clientX: 300, clientY: 175 });
    canvasEl.dispatch('pointerup', { pointerId: 3 });
    assert.equal(stageEl.dataset.panning, 'false');
    assert.equal(videoEl.style.transform, 'translate3d(300px, 175px, 0) scale(2)');
    assert.equal(sentAnnotations.filter((a) => a.action === 'stroke').length, strokesBeforePan);

    // 8. Space+drag while in Draw mode also pans without starting a stroke
    stageEl.dispatch('keydown', { key: ' ', target: stageEl });
    assert.equal(stageEl.dataset.spacePan, 'true');
    canvasEl.dispatch('pointerdown', { button: 0, pointerId: 4, clientX: 300, clientY: 200 });
    canvasEl.dispatch('pointermove', { pointerId: 4, clientX: 250, clientY: 200 });
    canvasEl.dispatch('pointerup', { pointerId: 4 });
    stageEl.dispatch('keyup', { key: ' ', target: stageEl });
    assert.equal(videoEl.style.transform, 'translate3d(250px, 175px, 0) scale(2)');
    assert.equal(sentAnnotations.filter((a) => a.action === 'stroke').length, strokesBeforePan);

    // 9. Keyboard zoom (0 reset, + zoom in, ArrowRight pan, Tab ignored)
    els.get('meeting-screen-annotate-off').dispatch('click');
    let prevented = false;
    stageEl.dispatch('keydown', {
      key: '0',
      target: stageEl,
      preventDefault() {
        prevented = true;
      },
      stopPropagation() {},
    });
    assert.equal(prevented, true);
    assert.equal(zoomResetBtn.textContent, '100%');
    assert.equal(videoEl.style.transform, '');

    // Double-click toggles 1x -> 2x anchored at click point (600, 112.5)
    stageEl.dispatch('dblclick', { clientX: 600, clientY: 112.5 });
    assert.equal(zoomResetBtn.textContent, '200%');
    assert.equal(videoEl.style.transform, 'translate3d(-200px, 112.5px, 0) scale(2)');

    // ArrowRight shifts view right (panX decreases by 60)
    stageEl.dispatch('keydown', { key: 'ArrowRight', target: stageEl });
    assert.equal(videoEl.style.transform, 'translate3d(-260px, 112.5px, 0) scale(2)');

    // Wheel zoom prevents default and scales up
    let wheelPrevented = false;
    stageEl.dispatch('wheel', {
      deltaY: -120,
      clientX: 400,
      clientY: 225,
      preventDefault() {
        wheelPrevented = true;
      },
      stopPropagation() {},
    });
    assert.equal(wheelPrevented, true);
    assert.ok(Number.parseInt(zoomResetBtn.textContent, 10) > 200);

    // Stage resize shrinks dimensions -> pan bounds reclamp cleanly
    stageWidth = 400;
    stageHeight = 225;
    fakeDoc.fullscreenElement = null;
    fakeDoc.dispatchEvent('fullscreenchange');
    assert.ok(videoEl.style.transform.includes('scale('));

    // 10. Stopping share resets zoom to 100% and clears pan
    tool.applyPacket(
      {
        type: 'meeting_screen',
        action: 'stop',
        spotId: CONSEJO.id,
        sessionId: 'sess-a',
      },
      { allowFeedback: false },
    );
    assert.equal(zoomResetBtn.textContent, '100%');
    assert.equal(videoEl.style.transform, '');
    assert.equal(zoomInBtn.disabled, true);
  } finally {
    tool?.reset();
    if (origRtcDesc) {
      Object.defineProperty(globalThis, 'RTCPeerConnection', origRtcDesc);
    } else {
      delete globalThis.RTCPeerConnection;
    }
  }
});
