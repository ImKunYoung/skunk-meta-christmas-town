import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import {
  createEmptyMeetingWhiteboard,
  isAllowedMeetingWhiteboardColor,
  MEETING_POINTER_STALE_MS,
  MEETING_POINTER_THROTTLE_MS,
  MEETING_WHITEBOARD_COLORS,
  MEETING_WHITEBOARD_DEFAULT_CAMERA,
  MEETING_WHITEBOARD_MAX_POINTS_PER_STROKE,
  MEETING_WHITEBOARD_MAX_STROKES,
  MEETING_WHITEBOARD_WORLD_MAX,
  MEETING_WHITEBOARD_WORLD_MIN,
  MEETING_WHITEBOARD_WORLD_SPAN,
  normalizeMeetingPointer,
  normalizeMeetingWhiteboard,
  validateMeetingPointerCoords,
  validateMeetingWhiteboardStroke,
} from '../shared/meeting.js';
import { spots } from '../shared/navigation.js';
import { MEETING_SLIDE_READER_HTML as BASE_MEETING_SLIDE_READER_HTML } from '../src/hud-meeting-reader.js';

const MEETING_SLIDE_READER_HTML = `${BASE_MEETING_SLIDE_READER_HTML}\n${whiteboardToolModule.MEETING_BOARD_BODY_HTML}`;

import {
  applyMeetingPointerPacket,
  createMeetingPacketBuffer,
  createPrivateMeetingRuntime,
} from '../src/hud-meeting-runtime.js';
import { localizeSpot, setLocale, t } from '../src/i18n.js';
import { createKeyboard2DSurfaceController } from '../src/meeting-keyboard-surface.js';
import * as whiteboardToolModule from '../src/meeting-whiteboard-tool.js';
import {
  applyMeetingWhiteboardPacket,
  downsampleWhiteboardPoints,
  exportWhiteboardToPngDataUrl,
  renderWhiteboardCanvas,
} from '../src/meeting-whiteboard-tool.js';
import { createFakeMeetingDom } from './helpers/meeting-dom-harness.js';
import { joinRoomClient, startRoomServer, teleportToSpot } from './helpers/room-ws-harness.js';

test('shared/meeting.js validates whiteboard strokes, color palette, point caps, and pointer coordinates', () => {
  assert.equal(MEETING_WHITEBOARD_MAX_STROKES, 600);
  assert.equal(MEETING_WHITEBOARD_MAX_POINTS_PER_STROKE, 128);
  assert.equal(MEETING_WHITEBOARD_COLORS.length, 4);
  for (const color of MEETING_WHITEBOARD_COLORS) {
    assert.equal(isAllowedMeetingWhiteboardColor(color), true);
  }
  assert.equal(isAllowedMeetingWhiteboardColor('#000000'), false);

  const valid = validateMeetingWhiteboardStroke({
    tool: 'pen',
    color: '#FABC45',
    width: 3.24,
    points: [[0.123456, 0.25], { x: 0.75, y: 0.99999 }],
  });
  assert.equal(valid.ok, true);
  assert.equal(valid.stroke.color, '#fabc45');
  assert.equal(valid.stroke.width, 3.2);
  assert.deepEqual(valid.stroke.points, [
    [0.1235, 0.25],
    [0.75, 1],
  ]);

  assert.equal(validateMeetingWhiteboardStroke({ tool: 'spray', points: [[0.5, 0.5]] }).ok, false);
  assert.equal(
    validateMeetingWhiteboardStroke({ tool: 'pen', color: '#ff0000', points: [[0.5, 0.5]] }).ok,
    false,
  );
  assert.equal(validateMeetingWhiteboardStroke({ tool: 'pen', points: [] }).ok, false);
  assert.equal(
    validateMeetingWhiteboardStroke({
      tool: 'pen',
      points: Array.from({ length: 129 }, () => [0.5, 0.5]),
    }).ok,
    false,
  );
  assert.equal(validateMeetingWhiteboardStroke({ tool: 'pen', points: [[5.05, 0.5]] }).ok, false);
  assert.equal(validateMeetingWhiteboardStroke({ tool: 'pen', points: [[-4.05, 0.5]] }).ok, false);
  assert.equal(
    validateMeetingWhiteboardStroke({ tool: 'pen', points: [[Number.NaN, 0.5]] }).ok,
    false,
  );

  // normalizeMeetingWhiteboard caps to 600 strokes
  const manyStrokes = Array.from({ length: 615 }, (_, idx) => ({
    id: `s-${idx}`,
    tool: 'pen',
    color: MEETING_WHITEBOARD_COLORS[idx % 4],
    width: 2.5,
    points: [[0.1, 0.2]],
  }));
  const normalizedBoard = normalizeMeetingWhiteboard({ strokes: manyStrokes, revision: 615 });
  assert.equal(normalizedBoard.strokes.length, 600);
  assert.equal(normalizedBoard.strokes[0].id, 's-15');
  assert.equal(normalizedBoard.strokes[599].id, 's-614');

  // Pointer validation
  const ptr = validateMeetingPointerCoords({ x: 0.33333, y: 0.66666 });
  assert.deepEqual(ptr, { ok: true, x: 0.3333, y: 0.6667 });
  assert.equal(validateMeetingPointerCoords({ x: -0.01, y: 0.5 }).ok, false);
  assert.equal(validateMeetingPointerCoords({ x: 0.5, y: 1.2 }).ok, false);
  assert.equal(
    normalizeMeetingPointer({ presenterId: 'p1', presenterName: 'Ana', x: 0.5, y: 0.4 })
      ?.presenterName,
    'Ana',
  );
  assert.equal(normalizeMeetingPointer({ presenterId: '', x: 0.5, y: 0.4 }), null);
});

test('MEETING_SLIDE_READER_HTML and hud-meeting-reader.css expose Board tab, pointer overlay, and coarse touch targets', () => {
  assert.match(MEETING_SLIDE_READER_HTML, /id="meeting-board-toggle"/);
  assert.match(MEETING_SLIDE_READER_HTML, /id="meeting-board-body"/);
  assert.match(MEETING_SLIDE_READER_HTML, /id="meeting-board-canvas"/);
  assert.match(MEETING_SLIDE_READER_HTML, /id="meeting-board-tool-pen"/);
  assert.match(MEETING_SLIDE_READER_HTML, /id="meeting-board-tool-eraser"/);
  assert.match(MEETING_SLIDE_READER_HTML, /id="meeting-board-undo"/);
  assert.match(MEETING_SLIDE_READER_HTML, /id="meeting-board-clear"/);
  assert.match(MEETING_SLIDE_READER_HTML, /id="meeting-board-export"/);
  assert.match(MEETING_SLIDE_READER_HTML, /id="meeting-slide-pointer-toggle"/);
  assert.match(MEETING_SLIDE_READER_HTML, /id="meeting-slide-pointer-overlay"/);
  for (const color of MEETING_WHITEBOARD_COLORS) {
    assert.ok(
      MEETING_SLIDE_READER_HTML.includes(`data-board-color="${color}"`),
      `Missing color swatch ${color}`,
    );
  }

  const css = `${readFileSync(new URL('../src/hud-meeting-reader.css', import.meta.url), 'utf8')}\n${readFileSync(new URL('../src/meeting-whiteboard-tool.css', import.meta.url), 'utf8')}`;
  const coarseBlock = css.slice(css.indexOf('@media (pointer: coarse)'));
  assert.match(coarseBlock, /\.meeting-board-tool-btn/);
  assert.match(coarseBlock, /\.meeting-board-swatch/);
});

test('server syncs whiteboard strokes, undo, clear, welcome hydration, and 200-stroke cap', async (tCtx) => {
  const { origin } = await startRoomServer(tCtx, { teleportIntervalMs: 0 });
  const alice = await joinRoomClient(tCtx, origin, 'Alice');
  const bob = await joinRoomClient(tCtx, origin, 'Bob');
  tCtx.after(() => {
    alice.ws.close();
    bob.ws.close();
  });

  await teleportToSpot(alice, 'meeting-consejo');
  await teleportToSpot(bob, 'meeting-consejo');

  // Alice draws a mint cyan stroke
  alice.send({
    type: 'meeting_whiteboard',
    action: 'stroke',
    spotId: 'meeting-consejo',
    stroke: {
      tool: 'pen',
      color: '#3ce8c9',
      width: 2.5,
      points: [
        [0.1, 0.2],
        [0.4, 0.5],
      ],
    },
  });
  const s1Alice = await alice.nextPacket('meeting_whiteboard');
  const s1Bob = await bob.nextPacket('meeting_whiteboard');
  assert.equal(s1Alice.action, 'stroke');
  assert.equal(s1Bob.stroke.id, s1Alice.stroke.id);
  assert.equal(s1Bob.stroke.color, '#3ce8c9');
  assert.equal(s1Bob.stroke.authorId, alice.welcome.self.id);

  // Bob draws an amber stroke
  bob.send({
    type: 'meeting_whiteboard',
    action: 'stroke',
    spotId: 'meeting-consejo',
    stroke: {
      tool: 'pen',
      color: '#fabc45',
      width: 3,
      points: [
        [0.6, 0.3],
        [0.8, 0.7],
      ],
    },
  });
  const s2Alice = await alice.nextPacket('meeting_whiteboard');
  assert.equal(s2Alice.stroke.authorId, bob.welcome.self.id);

  // Late joiner outside meeting-consejo receives lightweight metadata in welcome,
  // then receives both strokes via action: 'sync' upon teleporting into meeting-consejo
  const carol = await joinRoomClient(tCtx, origin, 'Carol');
  tCtx.after(() => carol.ws.close());
  const welcomeBoard = carol.welcome.meetingWhiteboards['meeting-consejo'];
  assert.equal(welcomeBoard.strokes, undefined);
  assert.equal(welcomeBoard.strokeCount, 2);
  assert.equal(welcomeBoard.revision, 2);

  await teleportToSpot(carol, 'meeting-consejo');
  const carolSync = await carol.nextPacket(
    (p) => p.type === 'meeting_whiteboard' && p.action === 'sync' && p.spotId === 'meeting-consejo',
  );
  assert.equal(carolSync.board.strokes.length, 2);
  assert.equal(carolSync.board.strokes[0].id, s1Alice.stroke.id);
  assert.equal(carolSync.board.strokes[1].id, s2Alice.stroke.id);

  // Alice undoes her own stroke; Bob's stroke remains
  alice.send({
    type: 'meeting_whiteboard',
    action: 'undo',
    spotId: 'meeting-consejo',
  });
  const undoEvt = await bob.nextPacket(
    (p) => p.type === 'meeting_whiteboard' && p.action === 'undo',
  );
  assert.equal(undoEvt.strokeId, s1Alice.stroke.id);

  // Bob clears the board
  bob.send({
    type: 'meeting_whiteboard',
    action: 'clear',
    spotId: 'meeting-consejo',
  });
  const clearEvt = await alice.nextPacket(
    (p) => p.type === 'meeting_whiteboard' && p.action === 'clear',
  );
  assert.equal(clearEvt.spotId, 'meeting-consejo');
});

test('server syncs slide pointer and clears it on hide, slide step, spot exit, and disconnect', async (tCtx) => {
  const { origin } = await startRoomServer(tCtx, { teleportIntervalMs: 0 });
  const alice = await joinRoomClient(tCtx, origin, 'Alice');
  const bob = await joinRoomClient(tCtx, origin, 'Bob');
  tCtx.after(() => {
    alice.ws.close();
    bob.ws.close();
  });

  await teleportToSpot(alice, 'meeting-consejo');
  await teleportToSpot(bob, 'meeting-consejo');

  alice.send({
    type: 'meeting_pointer',
    action: 'move',
    spotId: 'meeting-consejo',
    x: 0.42,
    y: 0.68,
  });
  const moveEvt = await bob.nextPacket((p) => p.type === 'meeting_pointer' && p.action === 'move');
  assert.equal(moveEvt.presenterId, alice.welcome.self.id);
  assert.equal(moveEvt.presenterName, 'Alice');
  assert.equal(moveEvt.x, 0.42);
  assert.equal(moveEvt.y, 0.68);

  // Slide step clears pointer automatically
  alice.send({ type: 'meeting_slide', action: 'next', spotId: 'meeting-consejo' });
  const hideOnSlide = await bob.nextPacket(
    (p) => p.type === 'meeting_pointer' && p.action === 'hide',
  );
  assert.equal(hideOnSlide.spotId, 'meeting-consejo');

  // Point again, then teleport away -> pointer clears
  alice.send({
    type: 'meeting_pointer',
    action: 'move',
    spotId: 'meeting-consejo',
    x: 0.25,
    y: 0.25,
  });
  await bob.nextPacket((p) => p.type === 'meeting_pointer' && p.action === 'move');
  await teleportToSpot(alice, 'cafe-marigold');
  const hideOnExit = await bob.nextPacket(
    (p) => p.type === 'meeting_pointer' && p.action === 'hide',
  );
  assert.equal(hideOnExit.spotId, 'meeting-consejo');

  // Teleport back, point, then disconnect -> pointer clears
  await teleportToSpot(alice, 'meeting-consejo');
  alice.send({
    type: 'meeting_pointer',
    action: 'move',
    spotId: 'meeting-consejo',
    x: 0.8,
    y: 0.5,
  });
  await bob.nextPacket((p) => p.type === 'meeting_pointer' && p.action === 'move');
  alice.ws.close();
  const hideOnDisconnect = await bob.nextPacket(
    (p) => p.type === 'meeting_pointer' && p.action === 'hide',
  );
  assert.equal(hideOnDisconnect.spotId, 'meeting-consejo');
});

test('presenter lock blocks non-presenter pointer and whiteboard actions while custom room host retains clear and unlock authority', async (tCtx) => {
  const { origin } = await startRoomServer(tCtx, { teleportIntervalMs: 0 });
  const roomId = 'design-review';

  // Host joins custom room first so host gets hostId
  const host = await joinRoomClient(tCtx, origin, 'Host', { roomId: roomId });
  const presenter = await joinRoomClient(tCtx, origin, 'Presenter', { roomId: roomId });
  const guest = await joinRoomClient(tCtx, origin, 'Guest', { roomId: roomId });
  tCtx.after(() => {
    host.ws.close();
    presenter.ws.close();
    guest.ws.close();
  });

  await teleportToSpot(host, 'meeting-consejo');
  await teleportToSpot(presenter, 'meeting-consejo');
  await teleportToSpot(guest, 'meeting-consejo');

  // Presenter draws a stroke and claims lock
  presenter.send({
    type: 'meeting_whiteboard',
    action: 'stroke',
    spotId: 'meeting-consejo',
    stroke: {
      tool: 'pen',
      color: '#3ce8c9',
      width: 2.5,
      points: [
        [0.2, 0.2],
        [0.5, 0.5],
      ],
    },
  });
  await host.nextPacket('meeting_whiteboard');
  await guest.nextPacket('meeting_whiteboard');

  presenter.send({ type: 'meeting_slide', action: 'claim', spotId: 'meeting-consejo' });
  await host.nextPacket('meeting_presenter');
  await guest.nextPacket('meeting_presenter');

  // Guest attempts pointer move, stroke, and clear -> all silently rejected
  guest.send({
    type: 'meeting_pointer',
    action: 'move',
    spotId: 'meeting-consejo',
    x: 0.5,
    y: 0.5,
  });
  guest.send({
    type: 'meeting_whiteboard',
    action: 'stroke',
    spotId: 'meeting-consejo',
    stroke: { tool: 'pen', color: '#ffb4ab', width: 2.5, points: [[0.1, 0.1]] },
  });
  guest.send({ type: 'meeting_whiteboard', action: 'clear', spotId: 'meeting-consejo' });
  await delay(100);
  assert.equal(
    host.inbox.some((p) => p.type === 'meeting_pointer' || p.type === 'meeting_whiteboard'),
    false,
  );

  // Room host clears the whiteboard despite presenter lock
  host.send({ type: 'meeting_whiteboard', action: 'clear', spotId: 'meeting-consejo' });
  const hostClear = await presenter.nextPacket(
    (p) => p.type === 'meeting_whiteboard' && p.action === 'clear',
  );
  assert.equal(hostClear.actorId, host.welcome.self.id);

  // Room host releases presenter lock
  host.send({ type: 'meeting_slide', action: 'release', spotId: 'meeting-consejo' });
  const released = await presenter.nextPacket(
    (p) => p.type === 'meeting_presenter' && p.presenterId === null,
  );
  assert.equal(released.spotId, 'meeting-consejo');
});

test('server rate limits reject whiteboard and pointer burst floods without disconnecting clients', async (tCtx) => {
  const { origin } = await startRoomServer(tCtx, { teleportIntervalMs: 0 });
  const alice = await joinRoomClient(tCtx, origin, 'Alice');
  const bob = await joinRoomClient(tCtx, origin, 'Bob');
  tCtx.after(() => {
    alice.ws.close();
    bob.ws.close();
  });

  await teleportToSpot(alice, 'meeting-consejo');
  await teleportToSpot(bob, 'meeting-consejo');

  // Burst 20 whiteboard strokes immediately (burst cap = 8)
  for (let i = 0; i < 20; i += 1) {
    alice.send({
      type: 'meeting_whiteboard',
      action: 'stroke',
      spotId: 'meeting-consejo',
      stroke: { tool: 'pen', color: '#3ce8c9', width: 2.5, points: [[0.1, 0.1 + i * 0.01]] },
    });
  }
  // Burst 30 pointer moves immediately (burst cap = 12)
  for (let i = 0; i < 30; i += 1) {
    alice.send({
      type: 'meeting_pointer',
      action: 'move',
      spotId: 'meeting-consejo',
      x: 0.1 + i * 0.02,
      y: 0.5,
    });
  }

  await delay(120);
  assert.equal(alice.ws.readyState, WebSocket.OPEN);
  const wbCount = bob.inbox.filter((p) => p.type === 'meeting_whiteboard').length;
  const ptrCount = bob.inbox.filter((p) => p.type === 'meeting_pointer').length;
  assert.ok(wbCount >= 1 && wbCount <= 10, `Expected bounded whiteboard count, got ${wbCount}`);
  assert.ok(ptrCount >= 1 && ptrCount <= 15, `Expected bounded pointer count, got ${ptrCount}`);

  // Chat still works right after flood
  alice.send({ type: 'chat', text: 'Still connected!' });
  const chat = await bob.nextPacket('chat');
  assert.equal(chat.text, 'Still connected!');
});

test('client runtime handles whiteboard drawing, downsampling, undo, clear, export PNG, pointer throttle, stale timeout, and KO locale', () => {
  setLocale('en');
  const consejo = spots.find((s) => s.id === 'meeting-consejo');
  assert.ok(consejo);
  const { doc, byId, swatches, getElementById } = createFakeMeetingDom({
    preset: 'whiteboard-pointer',
  });

  let nowMs = 1_000;
  let nextTimerId = 1;
  const timers = new Map();
  const sentWhiteboard = [];
  const sentPointer = [];
  const announcements = [];
  let isHost = false;

  const runtime = createPrivateMeetingRuntime({
    whiteboardToolModule,
    mountSlideReader: () => byId.get('meeting-slide-reader'),
    getElementById,
    getActiveZone: () => consejo,
    getSelf: () => ({
      id: 'self-1',
      name: 'Mina',
      x: consejo.x,
      north: consejo.north,
      floor: consejo.floor,
    }),
    getIsRoomHost: () => isHost,
    triggerMeetingWhiteboardAction: (spotId, payload) => {
      sentWhiteboard.push({ spotId, ...payload });
      return true;
    },
    triggerMeetingPointerAction: (spotId, payload) => {
      sentPointer.push({ spotId, ...payload });
      return true;
    },
    announcer: {
      announcePolite: (msg) => announcements.push(msg),
      resetKey: () => {},
    },
    nowFn: () => nowMs,
    setTimeoutFn: (fn, ms) => {
      const id = nextTimerId++;
      timers.set(id, { fn, ms });
      return id;
    },
    clearTimeoutFn: (id) => {
      timers.delete(id);
    },
    spots,
    t,
    localizeSpot,
    getLocaleFn: () => 'en',
  });

  runtime.setActiveZone(consejo);

  // Open Board tab
  byId.get('meeting-board-toggle').click();
  assert.equal(byId.get('meeting-board-body').hidden, false);
  assert.equal(byId.get('meeting-board-toggle').getAttribute('aria-selected'), 'true');
  assert.equal(byId.get('meeting-board-undo').disabled, true);
  assert.equal(byId.get('meeting-board-clear').disabled, true);

  // Switch swatch to amber (#fabc45) and draw a stroke with >128 points
  swatches[1].click();
  assert.equal(swatches[1].getAttribute('aria-pressed'), 'true');
  const canvas = byId.get('meeting-board-canvas');
  canvas.dispatchEvent({
    type: 'pointerdown',
    button: 0,
    pointerId: 1,
    clientX: 48,
    clientY: 27,
    preventDefault() {},
  });
  for (let i = 1; i <= 160; i += 1) {
    canvas.dispatchEvent({
      type: 'pointermove',
      pointerId: 1,
      clientX: 48 + i * 2.5,
      clientY: 27 + (i % 10) * 15,
    });
  }
  canvas.dispatchEvent({ type: 'pointerup', pointerId: 1 });
  assert.equal(sentWhiteboard.length, 1);
  assert.equal(sentWhiteboard[0].action, 'stroke');
  assert.equal(sentWhiteboard[0].stroke.color, '#fabc45');
  assert.ok(sentWhiteboard[0].stroke.points.length <= MEETING_WHITEBOARD_MAX_POINTS_PER_STROKE);

  // Apply server stroke echo -> enables Undo & Clear, updates status, renders canvas
  runtime.applyPacket({
    type: 'meeting_whiteboard',
    action: 'stroke',
    spotId: consejo.id,
    revision: 1,
    actorId: 'self-1',
    actorName: 'Mina',
    stroke: {
      id: 'stroke-1',
      ...sentWhiteboard[0].stroke,
      authorId: 'self-1',
      authorName: 'Mina',
      createdAt: nowMs,
    },
  });
  assert.equal(byId.get('meeting-board-undo').disabled, false);
  assert.equal(byId.get('meeting-board-clear').disabled, false);
  assert.match(byId.get('meeting-board-status').textContent, /1 stroke/);
  assert.ok(canvas._ctx.calls.some((c) => c[0] === 'stroke'));

  // Export PNG triggers download link
  byId.get('meeting-board-export').click();
  assert.equal(doc.createdAnchors.length, 1);
  assert.equal(doc.createdAnchors[0].clicked, true);
  assert.equal(doc.createdAnchors[0].download, 'meeting-board-meeting-consejo-page-1.png');
  assert.match(doc.createdAnchors[0].href, /^data:image\/png/);

  // Undo sends immediately; Clear opens inline confirmation before sending
  byId.get('meeting-board-undo').click();
  assert.equal(sentWhiteboard[1].action, 'undo');
  byId.get('meeting-board-clear').click();
  assert.equal(sentWhiteboard.length, 2);
  assert.equal(byId.get('meeting-board-clear-confirm').hidden, false);
  byId.get('meeting-board-clear-confirm-btn').click();
  assert.equal(byId.get('meeting-board-clear-confirm').hidden, true);
  assert.equal(sentWhiteboard[2].action, 'clear');

  // Switch to Slides tab, toggle Pointer on, verify 20Hz throttle and stale fade-out
  byId.get('meeting-slide-toggle').click();
  assert.equal(byId.get('meeting-slide-body').hidden, false);
  byId.get('meeting-slide-pointer-toggle').click();
  assert.equal(byId.get('meeting-slide-pointer-toggle').getAttribute('aria-pressed'), 'true');

  const slideBody = byId.get('meeting-slide-body');
  slideBody.dispatchEvent({ type: 'pointermove', clientX: 240, clientY: 135 });
  assert.equal(sentPointer.length, 1);
  assert.deepEqual(sentPointer[0], { spotId: consejo.id, action: 'move', x: 0.5, y: 0.5 });
  assert.equal(byId.get('meeting-slide-pointer-overlay').hidden, false);
  assert.equal(
    byId.get('meeting-slide-pointer-cursor').style.transform,
    'translate3d(240px, 135px, 0) translate(-6px, -6px)',
  );
  assert.equal(byId.get('meeting-slide-pointer-cursor').style.left, undefined);
  assert.equal(byId.get('meeting-slide-pointer-cursor').style.top, undefined);

  // Within 50ms -> throttled
  nowMs += MEETING_POINTER_THROTTLE_MS - 10;
  slideBody.dispatchEvent({ type: 'pointermove', clientX: 300, clientY: 135 });
  assert.equal(sentPointer.length, 1);

  // After 50ms -> sent
  nowMs += 15;
  slideBody.dispatchEvent({ type: 'pointermove', clientX: 360, clientY: 135 });
  assert.equal(sentPointer.length, 2);
  assert.equal(sentPointer[1].x, 0.75);

  // Trigger stale timeout -> hides pointer overlay
  for (const [, entry] of [...timers.entries()]) {
    if (entry.ms === MEETING_POINTER_STALE_MS) {
      entry.fn();
    }
  }
  assert.equal(byId.get('meeting-slide-pointer-overlay').hidden, true);

  // Remote presenter lock disables board drawing and pointer toggle, but host retains clear
  runtime.applyPacket({
    type: 'meeting_presenter',
    spotId: consejo.id,
    presenterId: 'other-2',
    presenterName: 'Carlos',
  });
  assert.equal(byId.get('meeting-slide-pointer-toggle').disabled, true);
  assert.equal(byId.get('meeting-board-tool-pen').disabled, true);
  assert.equal(byId.get('meeting-board-clear').disabled, true);
  assert.equal(byId.get('meeting-board-lock-notice').hidden, false);

  // Elevate self to room host -> Clear becomes enabled
  isHost = true;
  runtime.syncPresenter(consejo.id);
  assert.equal(byId.get('meeting-board-clear').disabled, false);

  // Buffer preserves meetingWhiteboards and coalesces meeting_pointer
  const buffer = createMeetingPacketBuffer();
  buffer.setWelcomeSnapshot({
    meetingWhiteboards: { [consejo.id]: createEmptyMeetingWhiteboard({ revision: 3 }) },
  });
  buffer.enqueue({ type: 'meeting_pointer', spotId: consejo.id, action: 'move', x: 0.1, y: 0.1 });
  buffer.enqueue({ type: 'meeting_pointer', spotId: consejo.id, action: 'move', x: 0.9, y: 0.9 });
  const drained = buffer.drain();
  assert.equal(drained.welcomeSnapshot.meetingWhiteboards[consejo.id].revision, 3);
  assert.equal(drained.packets.length, 1);
  assert.equal(drained.packets[0].packet.x, 0.9);

  // Downsample & export helpers sanity check
  const sampled = downsampleWhiteboardPoints(
    Array.from({ length: 200 }, (_, i) => [i / 200, 0.5]),
    128,
  );
  assert.equal(sampled.length, 128);
  assert.equal(renderWhiteboardCanvas(canvas, []), true);
  assert.match(exportWhiteboardToPngDataUrl([], doc), /^data:image\/png/);

  // Korean locale check
  setLocale('ko');
  assert.match(t('meeting.boardTabLabel'), /[가-힣]/);
  assert.match(t('meeting.pointerToggle'), /[가-힣]/);
  setLocale('en');
});

test('whiteboard caches committed strokes offscreen, coalesces pointermove redraws with rAF, and avoids toolbar DOM writes and reflows during drag', () => {
  setLocale('en');
  const consejo = spots.find((s) => s.id === 'meeting-consejo');
  assert.ok(consejo);
  const { doc, byId, swatches, getElementById } = createFakeMeetingDom({
    preset: 'whiteboard-pointer',
  });

  const createdCanvases = [];
  const origCreateElement = doc.createElement.bind(doc);
  doc.createElement = (tag) => {
    const el = origCreateElement(tag);
    if (tag === 'canvas') createdCanvases.push(el);
    return el;
  };

  let toolbarDomWrites = 0;
  const instrumentToolbarEl = (el) => {
    let textContent = el.textContent;
    let hidden = el.hidden;
    let disabled = el.disabled;
    const origSetAttr = el.setAttribute.bind(el);
    el.setAttribute = (name, value) => {
      toolbarDomWrites += 1;
      return origSetAttr(name, value);
    };
    el.dataset = new Proxy(el.dataset, {
      set(target, prop, value) {
        toolbarDomWrites += 1;
        target[prop] = value;
        return true;
      },
    });
    Object.defineProperties(el, {
      textContent: {
        get: () => textContent,
        set: (value) => {
          toolbarDomWrites += 1;
          textContent = value;
        },
        configurable: true,
      },
      hidden: {
        get: () => hidden,
        set: (value) => {
          toolbarDomWrites += 1;
          hidden = value;
        },
        configurable: true,
      },
      disabled: {
        get: () => disabled,
        set: (value) => {
          toolbarDomWrites += 1;
          disabled = value;
        },
        configurable: true,
      },
    });
  };
  for (const id of [
    'meeting-board-toggle',
    'meeting-board-summary',
    'meeting-board-lock-notice',
    'meeting-board-tool-pen',
    'meeting-board-tool-eraser',
    'meeting-board-undo',
    'meeting-board-clear',
    'meeting-board-export',
    'meeting-board-status',
  ]) {
    instrumentToolbarEl(byId.get(id));
  }
  for (const swatch of swatches) instrumentToolbarEl(swatch);

  const canvas = byId.get('meeting-board-canvas');
  let rectCalls = 0;
  const origGetRect = canvas.getBoundingClientRect.bind(canvas);
  canvas.getBoundingClientRect = () => {
    rectCalls += 1;
    return origGetRect();
  };

  let nextRafId = 1;
  const pendingFrames = new Map();
  const cancelledFrames = [];
  const flushOneFrame = () => {
    const entries = [...pendingFrames.entries()];
    pendingFrames.clear();
    for (const [, fn] of entries) fn();
  };

  const committedStrokes = Array.from({ length: 50 }, (_, i) => ({
    id: `committed-${i}`,
    tool: 'pen',
    color: MEETING_WHITEBOARD_COLORS[i % MEETING_WHITEBOARD_COLORS.length],
    width: 3,
    authorId: 'other-1',
    authorName: 'Carlos',
    createdAt: 1_000 + i,
    points: [
      [0.05, Math.min(0.95, 0.02 * (i % 45) + 0.02)],
      [0.95, Math.min(0.95, 0.02 * (i % 45) + 0.02)],
    ],
  }));

  const runtime = createPrivateMeetingRuntime({
    whiteboardToolModule,
    mountSlideReader: () => byId.get('meeting-slide-reader'),
    getElementById,
    getActiveZone: () => consejo,
    getSelf: () => ({
      id: 'self-1',
      name: 'Mina',
      x: consejo.x,
      north: consejo.north,
      floor: consejo.floor,
    }),
    requestAnimationFrameFn: (fn) => {
      const id = nextRafId++;
      pendingFrames.set(id, fn);
      return id;
    },
    cancelAnimationFrameFn: (id) => {
      cancelledFrames.push(id);
      pendingFrames.delete(id);
    },
    spots,
    t,
    localizeSpot,
    getLocaleFn: () => 'en',
  });

  runtime.hydrateWelcomeSnapshot({
    meetingWhiteboards: {
      [consejo.id]: { revision: 50, strokes: committedStrokes },
    },
  });
  runtime.setActiveZone(consejo);
  byId.get('meeting-board-toggle').click();

  assert.equal(createdCanvases.length, 1, 'Expected a single offscreen backing canvas');
  const backingCanvas = createdCanvases[0];
  assert.equal(
    backingCanvas._ctx.calls.filter((c) => c[0] === 'stroke').length,
    50,
    'Committed strokes should render once onto the offscreen backing canvas',
  );

  // Start drag on pointerdown
  toolbarDomWrites = 0;
  rectCalls = 0;
  canvas._ctx.calls.length = 0;
  backingCanvas._ctx.calls.length = 0;

  canvas.dispatchEvent({
    type: 'pointerdown',
    button: 0,
    pointerId: 7,
    clientX: 24,
    clientY: 24,
    preventDefault() {},
  });
  assert.equal(toolbarDomWrites, 0, 'pointerdown must not write to toolbar DOM');
  assert.equal(rectCalls, 1, 'pointerdown should snapshot getBoundingClientRect once');

  // Dispatch 20 pointermove events before flushing one animation frame
  rectCalls = 0;
  toolbarDomWrites = 0;
  canvas._ctx.calls.length = 0;
  backingCanvas._ctx.calls.length = 0;

  for (let i = 1; i <= 20; i += 1) {
    canvas.dispatchEvent({
      type: 'pointermove',
      pointerId: 7,
      clientX: 24 + i * 16,
      clientY: 24 + (i % 5) * 14,
    });
  }

  assert.equal(toolbarDomWrites, 0, 'pointermove must perform 0 toolbar DOM writes');
  assert.equal(rectCalls, 0, 'pointermove must perform 0 getBoundingClientRect() calls');
  assert.equal(pendingFrames.size, 1, '20 pointermove events must coalesce into 1 rAF frame');
  assert.equal(canvas._ctx.calls.length, 0, 'No canvas draw should happen before rAF flush');

  flushOneFrame();

  assert.equal(toolbarDomWrites, 0, 'Flushing preview frame must perform 0 toolbar DOM writes');
  assert.equal(rectCalls, 0, 'Flushing preview frame must perform 0 getBoundingClientRect() calls');
  assert.equal(
    backingCanvas._ctx.calls.length,
    0,
    'Committed strokes must not re-render onto the backing canvas during preview',
  );
  assert.equal(
    canvas._ctx.calls.filter((c) => c[0] === 'clearRect').length,
    1,
    'Expected 1 clearRect on preview frame',
  );
  assert.equal(
    canvas._ctx.calls.filter((c) => c[0] === 'drawImage').length,
    1,
    'Expected 1 drawImage blit on preview frame',
  );
  assert.equal(
    canvas._ctx.calls.filter((c) => c[0] === 'stroke').length,
    1,
    'Expected 1 preview ctx.stroke() call on preview frame',
  );

  // Finish pen stroke, then test eraser preview compositing on populated board
  canvas.dispatchEvent({ type: 'pointerup', pointerId: 7 });
  byId.get('meeting-board-tool-eraser').click();
  canvas._ctx.calls.length = 0;
  backingCanvas._ctx.calls.length = 0;

  canvas.dispatchEvent({
    type: 'pointerdown',
    button: 0,
    pointerId: 8,
    clientX: 40,
    clientY: 40,
    preventDefault() {},
  });
  canvas._ctx.calls.length = 0;
  canvas.dispatchEvent({
    type: 'pointermove',
    pointerId: 8,
    clientX: 160,
    clientY: 120,
  });
  flushOneFrame();

  const drawImageIdx = canvas._ctx.calls.findIndex((c) => c[0] === 'drawImage');
  const eraserStrokeIdx = canvas._ctx.calls.findIndex(
    (c) => c[0] === 'stroke' && c[1] === 'destination-out',
  );
  assert.ok(drawImageIdx >= 0, 'Expected committed backing canvas blit before eraser preview');
  assert.ok(
    eraserStrokeIdx > drawImageIdx,
    'Expected destination-out eraser preview stroke on visible canvas after drawImage blit',
  );
  assert.equal(
    backingCanvas._ctx.calls.length,
    0,
    'Eraser preview must not mutate or redraw committed backing canvas',
  );
  canvas.dispatchEvent({ type: 'pointercancel', pointerId: 8 });
  assert.equal(cancelledFrames.length, 0);
});

test('whiteboard cancels pending rAF and clears preview stroke on pointercancel, zone switch, presenter lock, panel collapse, and reset', () => {
  setLocale('en');
  const meetingZones = spots.filter((s) => s.kind === 'meeting');
  assert.ok(meetingZones.length >= 2);
  const [zoneA, zoneB] = meetingZones;
  let activeZone = zoneA;

  const { byId, getElementById } = createFakeMeetingDom({ preset: 'whiteboard-pointer' });
  const canvas = byId.get('meeting-board-canvas');

  let nextRafId = 1;
  const pendingFrames = new Map();
  const cancelledFrames = [];

  const runtime = createPrivateMeetingRuntime({
    whiteboardToolModule,
    mountSlideReader: () => byId.get('meeting-slide-reader'),
    getElementById,
    getActiveZone: () => activeZone,
    getSelf: () => ({
      id: 'self-1',
      name: 'Mina',
      x: activeZone?.x ?? 0,
      north: activeZone?.north ?? 0,
      floor: activeZone?.floor ?? 0,
    }),
    requestAnimationFrameFn: (fn) => {
      const id = nextRafId++;
      pendingFrames.set(id, fn);
      return id;
    },
    cancelAnimationFrameFn: (id) => {
      cancelledFrames.push(id);
      pendingFrames.delete(id);
    },
    spots,
    t,
    localizeSpot,
    getLocaleFn: () => 'en',
  });

  const startStrokeWithPendingFrame = (pointerId) => {
    canvas.dispatchEvent({
      type: 'pointerdown',
      button: 0,
      pointerId,
      clientX: 40,
      clientY: 40,
      preventDefault() {},
    });
    canvas.dispatchEvent({
      type: 'pointermove',
      pointerId,
      clientX: 120,
      clientY: 90,
    });
    assert.equal(pendingFrames.size, 1);
    const [[rafId, rafFn]] = [...pendingFrames.entries()];
    return { rafId, rafFn };
  };

  runtime.setActiveZone(zoneA);
  byId.get('meeting-board-toggle').click();

  // 1. pointercancel cancels pending frame and renders no stale preview stroke
  {
    const { rafId, rafFn } = startStrokeWithPendingFrame(1);
    canvas._ctx.calls.length = 0;
    canvas.dispatchEvent({ type: 'pointercancel', pointerId: 1 });
    assert.ok(cancelledFrames.includes(rafId), 'pointercancel must cancel pending rAF');
    assert.equal(pendingFrames.size, 0);
    canvas._ctx.calls.length = 0;
    rafFn();
    assert.equal(
      canvas._ctx.calls.filter((c) => c[0] === 'stroke').length,
      0,
      'Stale rAF callback after pointercancel must not draw a preview stroke',
    );
  }

  // 2. zone switch cancels pending frame and renders no stale preview stroke
  {
    const { rafId, rafFn } = startStrokeWithPendingFrame(2);
    activeZone = zoneB;
    runtime.setActiveZone(zoneB);
    assert.ok(cancelledFrames.includes(rafId), 'Zone switch must cancel pending rAF');
    assert.equal(pendingFrames.size, 0);
    canvas._ctx.calls.length = 0;
    rafFn();
    assert.equal(
      canvas._ctx.calls.filter((c) => c[0] === 'stroke').length,
      0,
      'Stale rAF callback after zone switch must not draw a preview stroke',
    );
  }

  // 3. presenter lock by another user cancels pending frame
  {
    const { rafId } = startStrokeWithPendingFrame(3);
    runtime.applyPacket({
      type: 'meeting_presenter',
      spotId: zoneB.id,
      presenterId: 'other-2',
      presenterName: 'Carlos',
    });
    assert.ok(cancelledFrames.includes(rafId), 'Presenter lock must cancel pending rAF');
    assert.equal(pendingFrames.size, 0);
    // Unlock so we can test collapse & reset
    runtime.applyPacket({
      type: 'meeting_presenter',
      spotId: zoneB.id,
      presenterId: null,
      presenterName: '',
    });
  }

  // 4. panel collapse cancels pending frame
  {
    const { rafId } = startStrokeWithPendingFrame(4);
    runtime.collapsePanels();
    assert.ok(cancelledFrames.includes(rafId), 'collapsePanels must cancel pending rAF');
    assert.equal(pendingFrames.size, 0);
  }

  // 5. reset() cancels pending frame
  {
    byId.get('meeting-board-toggle').click();
    const { rafId } = startStrokeWithPendingFrame(5);
    runtime.reset();
    assert.ok(cancelledFrames.includes(rafId), 'reset() must cancel pending rAF');
    assert.equal(pendingFrames.size, 0);
  }
});

test('whiteboard bounds preview points to <= 256 during a 600-move drag and submits a valid <= 128-point stroke on pointerup', () => {
  setLocale('en');
  const consejo = spots.find((s) => s.id === 'meeting-consejo');
  assert.ok(consejo);
  const { byId, getElementById } = createFakeMeetingDom({ preset: 'whiteboard-pointer' });
  const canvas = byId.get('meeting-board-canvas');

  let nextRafId = 1;
  const pendingFrames = new Map();
  const submitted = [];

  const runtime = createPrivateMeetingRuntime({
    whiteboardToolModule,
    mountSlideReader: () => byId.get('meeting-slide-reader'),
    getElementById,
    getActiveZone: () => consejo,
    getSelf: () => ({
      id: 'self-1',
      name: 'Mina',
      x: consejo.x,
      north: consejo.north,
      floor: consejo.floor,
    }),
    triggerMeetingWhiteboardAction: (_spotId, payload) => {
      submitted.push(payload);
      return true;
    },
    requestAnimationFrameFn: (fn) => {
      const id = nextRafId++;
      pendingFrames.set(id, fn);
      return id;
    },
    cancelAnimationFrameFn: (id) => {
      pendingFrames.delete(id);
    },
    spots,
    t,
    localizeSpot,
    getLocaleFn: () => 'en',
  });

  runtime.setActiveZone(consejo);
  byId.get('meeting-board-toggle').click();

  canvas.dispatchEvent({
    type: 'pointerdown',
    button: 0,
    pointerId: 11,
    clientX: 12,
    clientY: 12,
    preventDefault() {},
  });

  let maxObservedPreviewPoints = 0;
  for (let i = 1; i <= 600; i += 1) {
    canvas.dispatchEvent({
      type: 'pointermove',
      pointerId: 11,
      clientX: 12 + (i % 440),
      clientY: 12 + ((i * 7) % 240),
    });
    if (i % 2 === 0) {
      canvas._ctx.calls.length = 0;
      const entries = [...pendingFrames.entries()];
      pendingFrames.clear();
      for (const [, fn] of entries) fn();
      const lineToCount = canvas._ctx.calls.filter((c) => c[0] === 'lineTo').length;
      const previewPointCount = lineToCount + 1;
      if (previewPointCount > maxObservedPreviewPoints) {
        maxObservedPreviewPoints = previewPointCount;
      }
      assert.ok(
        previewPointCount <= 256,
        `Expected preview point count <= 256 during drag, got ${previewPointCount}`,
      );
    }
  }

  assert.ok(
    maxObservedPreviewPoints > 128 && maxObservedPreviewPoints <= 256,
    `Expected compacted preview points between 129 and 256, got ${maxObservedPreviewPoints}`,
  );

  canvas.dispatchEvent({ type: 'pointerup', pointerId: 11 });
  assert.equal(submitted.length, 1);
  assert.equal(submitted[0].action, 'stroke');
  assert.ok(submitted[0].stroke.points.length <= MEETING_WHITEBOARD_MAX_POINTS_PER_STROKE);
  assert.equal(validateMeetingWhiteboardStroke(submitted[0].stroke).ok, true);
});

test('server scopes live whiteboard broadcasts to nearby peers and syncs on entry and reconnect', async (tCtx) => {
  const { origin } = await startRoomServer(tCtx, { teleportIntervalMs: 0 });
  const alice = await joinRoomClient(tCtx, origin, 'Alice');
  const distant = await joinRoomClient(tCtx, origin, 'Distant');
  tCtx.after(() => {
    alice.ws.close();
    distant.ws.close();
  });

  await teleportToSpot(alice, 'meeting-consejo');

  // Alice commits two strokes while Distant remains outside the meeting radius
  const strokeIds = [];
  for (let i = 0; i < 2; i += 1) {
    alice.send({
      type: 'meeting_whiteboard',
      action: 'stroke',
      spotId: 'meeting-consejo',
      stroke: {
        tool: 'pen',
        color: '#3ce8c9',
        width: 2.5,
        points: [
          [0.1 + i * 0.1, 0.2],
          [0.4 + i * 0.1, 0.6],
        ],
      },
    });
    const echo = await alice.nextPacket(
      (p) => p.type === 'meeting_whiteboard' && p.action === 'stroke',
    );
    strokeIds.push(echo.stroke.id);
  }

  await delay(80);
  assert.equal(
    distant.inbox.filter((p) => p.type === 'meeting_whiteboard').length,
    0,
    'Distant visitor should receive zero live whiteboard packets',
  );

  // Entering meeting-consejo triggers revision-gated action: 'sync' with full board
  await teleportToSpot(distant, 'meeting-consejo');
  const syncEvt = await distant.nextPacket(
    (p) => p.type === 'meeting_whiteboard' && p.action === 'sync' && p.spotId === 'meeting-consejo',
  );
  assert.equal(syncEvt.board.strokes.length, 2);
  assert.deepEqual(
    syncEvt.board.strokes.map((s) => s.id),
    strokeIds,
  );

  // Reconnecting while standing inside meeting-consejo sends lightweight welcome + immediate sync
  const resumeToken = distant.welcome.resumeToken;
  distant.ws.close();
  await delay(50);

  const resumed = await joinRoomClient(tCtx, origin, 'Distant', { resumeToken });
  const resumedWelcome = resumed.welcome;
  assert.equal(resumedWelcome.resumed, true);
  assert.equal(resumedWelcome.meetingWhiteboards['meeting-consejo'].strokes, undefined);
  assert.equal(resumedWelcome.meetingWhiteboards['meeting-consejo'].strokeCount, 2);

  const resumedSync = await resumed.nextPacket(
    (p) => p.type === 'meeting_whiteboard' && p.action === 'sync' && p.spotId === 'meeting-consejo',
  );
  assert.equal(resumedSync.board.strokes.length, 2);
  assert.deepEqual(
    resumedSync.board.strokes.map((s) => s.id),
    strokeIds,
  );
});

test('distant visitor hydrates 40 committed strokes with zero buffer evictions and buffer coalesces sync snapshots', async (tCtx) => {
  const { origin } = await startRoomServer(tCtx, {
    teleportIntervalMs: 0,
    meetingWhiteboardIntervalMs: 0,
    meetingWhiteboardBurst: 100,
  });
  const alice = await joinRoomClient(tCtx, origin, 'Alice');
  const visitor = await joinRoomClient(tCtx, origin, 'Visitor');
  tCtx.after(() => {
    alice.ws.close();
    visitor.ws.close();
  });

  await teleportToSpot(alice, 'meeting-consejo');

  const expectedIds = [];
  for (let i = 0; i < 40; i += 1) {
    alice.send({
      type: 'meeting_whiteboard',
      action: 'stroke',
      spotId: 'meeting-consejo',
      stroke: {
        tool: 'pen',
        color: '#fabc45',
        width: 2.5,
        points: [
          [0.05 + (i % 10) * 0.08, 0.1 + Math.floor(i / 10) * 0.2],
          [0.1 + (i % 10) * 0.08, 0.2 + Math.floor(i / 10) * 0.2],
        ],
      },
    });
    const echo = await alice.nextPacket(
      (p) => p.type === 'meeting_whiteboard' && p.action === 'stroke',
    );
    expectedIds.push(echo.stroke.id);
  }

  await delay(60);
  assert.equal(visitor.inbox.filter((p) => p.type === 'meeting_whiteboard').length, 0);

  // Teleport visitor into meeting-consejo and replay through createMeetingPacketBuffer + applyMeetingWhiteboardPacket
  const buffer = createMeetingPacketBuffer();
  buffer.setWelcomeSnapshot(visitor.welcome);

  await teleportToSpot(visitor, 'meeting-consejo');
  const firstSync = await visitor.nextPacket(
    (p) => p.type === 'meeting_whiteboard' && p.action === 'sync' && p.spotId === 'meeting-consejo',
  );
  const syncPackets = [firstSync];
  if (Number.isInteger(firstSync.chunkCount) && firstSync.chunkCount > 1) {
    while (syncPackets.length < firstSync.chunkCount) {
      syncPackets.push(
        await visitor.nextPacket(
          (p) =>
            p.type === 'meeting_whiteboard' &&
            p.action === 'sync' &&
            p.spotId === 'meeting-consejo',
        ),
      );
    }
  }
  for (const pkt of syncPackets) {
    buffer.enqueue(pkt);
  }
  const drained = buffer.drain();
  const boards = new Map();
  for (const entry of drained.packets) {
    if (entry.packet.type === 'meeting_whiteboard') {
      applyMeetingWhiteboardPacket(entry.packet, { meetingWhiteboards: boards });
    }
  }
  const hydrated = boards.get('meeting-consejo');
  assert.ok(hydrated);
  assert.equal(hydrated.strokes.length, 40);
  assert.deepEqual(
    hydrated.strokes.map((s) => s.id),
    expectedIds,
  );

  // Verify createMeetingPacketBuffer coalesces superseded sync frames while keeping same-revision chunks
  const coalesceBuffer = createMeetingPacketBuffer();
  coalesceBuffer.enqueue({
    type: 'meeting_whiteboard',
    action: 'stroke',
    spotId: 'meeting-consejo',
    revision: 1,
    stroke: { id: 's-old', tool: 'pen', color: '#3ce8c9', width: 2.5, points: [[0.1, 0.1]] },
  });
  coalesceBuffer.enqueue({
    type: 'meeting_whiteboard',
    action: 'sync',
    spotId: 'meeting-consejo',
    revision: 2,
    board: { strokes: [], revision: 2 },
  });
  coalesceBuffer.enqueue({
    type: 'meeting_whiteboard',
    action: 'sync',
    spotId: 'meeting-consejo',
    revision: 3,
    chunkIndex: 0,
    chunkCount: 2,
    strokes: [{ id: 'c0', tool: 'pen', color: '#3ce8c9', width: 2.5, points: [[0.1, 0.1]] }],
  });
  coalesceBuffer.enqueue({
    type: 'meeting_whiteboard',
    action: 'sync',
    spotId: 'meeting-consejo',
    revision: 3,
    chunkIndex: 1,
    chunkCount: 2,
    strokes: [{ id: 'c1', tool: 'pen', color: '#fabc45', width: 2.5, points: [[0.2, 0.2]] }],
  });
  // Stale revision 2 arriving late must be ignored
  assert.equal(
    coalesceBuffer.enqueue({
      type: 'meeting_whiteboard',
      action: 'sync',
      spotId: 'meeting-consejo',
      revision: 2,
      board: { strokes: [], revision: 2 },
    }),
    false,
  );
  const coalesced = coalesceBuffer.drain().packets;
  assert.equal(coalesced.length, 2);
  assert.equal(coalesced[0].packet.revision, 3);
  assert.equal(coalesced[0].packet.chunkIndex, 0);
  assert.equal(coalesced[1].packet.revision, 3);
  assert.equal(coalesced[1].packet.chunkIndex, 1);
});

test('200-stroke 128-point board syncs in bounded chunks without tripping MAX_BACKLOG and keeps chat working', async (tCtx) => {
  const { origin } = await startRoomServer(tCtx, {
    teleportIntervalMs: 0,
    meetingWhiteboardIntervalMs: 0,
    meetingWhiteboardBurst: 250,
  });
  const alice = await joinRoomClient(tCtx, origin, 'Alice');
  const bob = await joinRoomClient(tCtx, origin, 'Bob');
  tCtx.after(() => {
    alice.ws.close();
    bob.ws.close();
  });

  await teleportToSpot(alice, 'meeting-consejo');

  const points128 = [];
  for (let i = 0; i < 128; i += 1) {
    points128.push([
      Number(((i / 127) * 0.9 + 0.05).toFixed(2)),
      Number((0.1 + ((i % 20) / 20) * 0.8).toFixed(2)),
    ]);
  }
  const strokePayload = {
    tool: 'pen',
    color: '#3ce8c9',
    width: 2.5,
    points: points128,
  };

  for (let i = 0; i < 200; i += 1) {
    alice.send({
      type: 'meeting_whiteboard',
      action: 'stroke',
      spotId: 'meeting-consejo',
      stroke: strokePayload,
    });
    await alice.nextPacket((p) => p.type === 'meeting_whiteboard' && p.action === 'stroke');
  }

  // Late visitor enters populated 200-stroke board
  await teleportToSpot(bob, 'meeting-consejo');
  const firstChunk = await bob.nextPacket(
    (p) => p.type === 'meeting_whiteboard' && p.action === 'sync' && p.spotId === 'meeting-consejo',
    5_000,
  );
  assert.ok(
    Number.isInteger(firstChunk.chunkCount) && firstChunk.chunkCount > 1,
    `Expected multi-chunk sync for 200x128 board, got chunkCount=${firstChunk.chunkCount}`,
  );
  const chunks = [firstChunk];
  while (chunks.length < firstChunk.chunkCount) {
    chunks.push(
      await bob.nextPacket(
        (p) =>
          p.type === 'meeting_whiteboard' && p.action === 'sync' && p.spotId === 'meeting-consejo',
        5_000,
      ),
    );
  }

  const boards = new Map();
  let renderCount = 0;
  for (const chunk of chunks) {
    const chunkBytes = Buffer.byteLength(JSON.stringify(chunk), 'utf8');
    assert.ok(chunkBytes <= 32 * 1024, `Expected chunk <= 32 KiB, got ${chunkBytes} bytes`);
    assert.equal(
      applyMeetingWhiteboardPacket(chunk, {
        meetingWhiteboards: boards,
        onWhiteboardUpdated: () => {
          renderCount += 1;
        },
      }),
      true,
    );
  }

  assert.equal(bob.ws.readyState, WebSocket.OPEN);
  assert.equal(renderCount, 1, 'Canvas should re-render once all sync chunks assemble');
  const hydrated = boards.get('meeting-consejo');
  assert.ok(hydrated);
  assert.equal(hydrated.strokes.length, 200);
  assert.equal(hydrated.strokes[0].points.length, 128);
  assert.equal(hydrated.strokes[199].points.length, 128);

  // Socket stays open and continues processing chat packets
  alice.send({ type: 'chat', text: 'Board synced cleanly!' });
  const chat = await bob.nextPacket('chat');
  assert.equal(chat.text, 'Board synced cleanly!');
  assert.equal(bob.ws.readyState, WebSocket.OPEN);
});

test('server scopes meeting_pointer broadcasts by proximity and excludes sender echo on move and client hide', async (tCtx) => {
  const { origin } = await startRoomServer(tCtx, { teleportIntervalMs: 0 });
  const alice = await joinRoomClient(tCtx, origin, 'Alice');
  const bob = await joinRoomClient(tCtx, origin, 'Bob');
  const carol = await joinRoomClient(tCtx, origin, 'Carol');
  tCtx.after(() => {
    alice.ws.close();
    bob.ws.close();
    carol.ws.close();
  });

  await teleportToSpot(alice, 'meeting-consejo');
  await teleportToSpot(bob, 'meeting-consejo');
  await teleportToSpot(carol, 'cafe-marigold');

  alice.inbox.length = 0;
  bob.inbox.length = 0;
  carol.inbox.length = 0;

  alice.send({
    type: 'meeting_pointer',
    action: 'move',
    spotId: 'meeting-consejo',
    x: 0.35,
    y: 0.65,
  });

  const bobMove = await bob.nextPacket((p) => p.type === 'meeting_pointer' && p.action === 'move');
  assert.equal(bobMove.spotId, 'meeting-consejo');
  assert.equal(bobMove.presenterId, alice.welcome.self.id);
  assert.equal(bobMove.x, 0.35);
  assert.equal(bobMove.y, 0.65);

  alice.send({
    type: 'meeting_pointer',
    action: 'hide',
    spotId: 'meeting-consejo',
  });

  const bobHide = await bob.nextPacket((p) => p.type === 'meeting_pointer' && p.action === 'hide');
  assert.equal(bobHide.spotId, 'meeting-consejo');
  assert.equal(bobHide.presenterId, alice.welcome.self.id);

  await delay(100);
  assert.equal(
    alice.inbox.filter((p) => p.type === 'meeting_pointer').length,
    0,
    'Presenter should receive 0 meeting_pointer echoes on move and client hide',
  );
  assert.equal(
    carol.inbox.filter((p) => p.type === 'meeting_pointer').length,
    0,
    'Distant visitor at cafe-marigold should receive 0 meeting_pointer packets',
  );

  // Server-initiated clear (slide step) still filters by proximity
  alice.send({
    type: 'meeting_pointer',
    action: 'move',
    spotId: 'meeting-consejo',
    x: 0.2,
    y: 0.4,
  });
  await bob.nextPacket((p) => p.type === 'meeting_pointer' && p.action === 'move');
  alice.send({ type: 'meeting_slide', action: 'next', spotId: 'meeting-consejo' });
  const bobSlideHide = await bob.nextPacket(
    (p) => p.type === 'meeting_pointer' && p.action === 'hide',
  );
  assert.equal(bobSlideHide.spotId, 'meeting-consejo');
  await delay(100);
  assert.equal(
    carol.inbox.filter((p) => p.type === 'meeting_pointer').length,
    0,
    'Distant visitor should receive 0 meeting_pointer packets on server-initiated clear',
  );
});

test('client runtime caches slide rect, coalesces pointermove into rAF translate3d updates, skips unchanged DOM writes, and drops self-echo/inactive-zone packets', () => {
  setLocale('en');
  const consejo = spots.find((s) => s.id === 'meeting-consejo');
  const mirador = spots.find((s) => s.id === 'meeting-mirador');
  assert.ok(consejo);
  assert.ok(mirador);
  const { byId, getElementById } = createFakeMeetingDom({ preset: 'whiteboard-pointer' });

  const slideBody = byId.get('meeting-slide-body');
  const pointerToggle = byId.get('meeting-slide-pointer-toggle');
  const pointerOverlay = byId.get('meeting-slide-pointer-overlay');
  const pointerCursor = byId.get('meeting-slide-pointer-cursor');
  const pointerLabel = byId.get('meeting-slide-pointer-label');

  let rectReads = 0;
  const origGetRect = slideBody.getBoundingClientRect.bind(slideBody);
  slideBody.getBoundingClientRect = () => {
    rectReads += 1;
    return origGetRect();
  };

  let ariaPressedWrites = 0;
  const origSetAttribute = pointerToggle.setAttribute.bind(pointerToggle);
  pointerToggle.setAttribute = (name, value) => {
    if (name === 'aria-pressed') ariaPressedWrites += 1;
    return origSetAttribute(name, value);
  };

  let pointerActiveWrites = 0;
  let pointerActiveValue;
  Object.defineProperty(slideBody.dataset, 'pointerActive', {
    configurable: true,
    enumerable: true,
    get() {
      return pointerActiveValue;
    },
    set(v) {
      pointerActiveWrites += 1;
      pointerActiveValue = v;
    },
  });

  let overlayHiddenWrites = 0;
  let overlayHiddenValue = pointerOverlay.hidden;
  Object.defineProperty(pointerOverlay, 'hidden', {
    configurable: true,
    enumerable: true,
    get() {
      return overlayHiddenValue;
    },
    set(v) {
      overlayHiddenWrites += 1;
      overlayHiddenValue = v;
    },
  });

  let labelTextWrites = 0;
  let labelTextValue = pointerLabel.textContent;
  Object.defineProperty(pointerLabel, 'textContent', {
    configurable: true,
    enumerable: true,
    get() {
      return labelTextValue;
    },
    set(v) {
      labelTextWrites += 1;
      labelTextValue = v;
    },
  });

  let transformWrites = 0;
  let leftWrites = 0;
  let topWrites = 0;
  const rawStyle = {};
  pointerCursor.style = new Proxy(rawStyle, {
    set(target, prop, value) {
      if (prop === 'transform') transformWrites += 1;
      if (prop === 'left') leftWrites += 1;
      if (prop === 'top') topWrites += 1;
      target[prop] = value;
      return true;
    },
  });

  let nowMs = 5_000;
  let activeZone = consejo;
  let nextTimerId = 1;
  let setTimeoutCalls = 0;
  const timers = new Map();
  let nextRafId = 1;
  const pendingRafs = new Map();
  const cancelledRafIds = [];

  const runtime = createPrivateMeetingRuntime({
    whiteboardToolModule,
    mountSlideReader: () => byId.get('meeting-slide-reader'),
    getElementById,
    getActiveZone: () => activeZone,
    getSelf: () => ({
      id: 'self-1',
      name: 'Mina',
      x: consejo.x,
      north: consejo.north,
      floor: consejo.floor,
    }),
    nowFn: () => nowMs,
    setTimeoutFn: (fn, ms) => {
      setTimeoutCalls += 1;
      const id = nextTimerId++;
      timers.set(id, { fn, ms });
      return id;
    },
    clearTimeoutFn: (id) => {
      timers.delete(id);
    },
    requestAnimationFrameFn: (fn) => {
      const id = nextRafId++;
      pendingRafs.set(id, fn);
      return id;
    },
    cancelAnimationFrameFn: (id) => {
      cancelledRafIds.push(id);
      pendingRafs.delete(id);
    },
    spots,
    t,
    localizeSpot,
    getLocaleFn: () => 'en',
  });

  runtime.setActiveZone(consejo);
  byId.get('meeting-slide-toggle').click();
  pointerToggle.click();

  // Reset counters after activation to measure a burst of 10 rapid pointermove events within one frame
  rectReads = 0;
  setTimeoutCalls = 0;
  ariaPressedWrites = 0;
  pointerActiveWrites = 0;
  overlayHiddenWrites = 0;
  labelTextWrites = 0;
  transformWrites = 0;
  leftWrites = 0;
  topWrites = 0;

  // Dispatch pointerenter (warms/refreshes cache once) followed by 10 rapid pointermove events
  slideBody.dispatchEvent({ type: 'pointerenter' });
  for (let i = 1; i <= 10; i += 1) {
    nowMs += 1;
    slideBody.dispatchEvent({
      type: 'pointermove',
      clientX: i * 24,
      clientY: i * 13.5,
    });
  }

  assert.ok(rectReads <= 1, `Expected at most 1 getBoundingClientRect() read, got ${rectReads}`);
  assert.equal(setTimeoutCalls, 1, 'Expected stale timeout reset to be throttled to 1 call');
  assert.equal(pendingRafs.size, 1, 'Expected 10 rapid pointermove events to coalesce into 1 rAF');
  assert.equal(transformWrites, 0, 'Expected no style.transform writes before rAF flushes');

  // Flush the single animation frame
  const [[rafId, rafCb]] = [...pendingRafs.entries()];
  pendingRafs.delete(rafId);
  rafCb();

  assert.equal(rectReads, 1, 'Expected renderPointer to reuse cached rect without extra reads');
  assert.equal(
    transformWrites,
    1,
    'Expected a single style.transform write for the coalesced frame',
  );
  assert.equal(pointerCursor.style.transform, 'translate3d(240px, 135px, 0) translate(-6px, -6px)');
  assert.equal(leftWrites, 0, 'Expected 0 style.left writes');
  assert.equal(topWrites, 0, 'Expected 0 style.top writes');
  assert.equal(ariaPressedWrites, 0, 'Expected unchanged aria-pressed write to be skipped');
  assert.equal(
    pointerActiveWrites,
    0,
    'Expected unchanged dataset.pointerActive write to be skipped',
  );
  assert.equal(overlayHiddenWrites, 1, 'Expected overlay hidden to flip once from true to false');
  assert.equal(labelTextWrites, 1, 'Expected label text to be written once');

  // Second frame with new coordinates: overlay hidden & label text unchanged -> 0 redundant writes
  nowMs += 16;
  slideBody.dispatchEvent({ type: 'pointermove', clientX: 360, clientY: 135 });
  const [[rafId2, rafCb2]] = [...pendingRafs.entries()];
  pendingRafs.delete(rafId2);
  rafCb2();
  assert.equal(transformWrites, 2);
  assert.equal(pointerCursor.style.transform, 'translate3d(360px, 135px, 0) translate(-6px, -6px)');
  assert.equal(overlayHiddenWrites, 1, 'Expected unchanged overlay.hidden to be skipped');
  assert.equal(labelTextWrites, 1, 'Expected unchanged label.textContent to be skipped');

  // Pending rAF is cancelled on pointerleave
  nowMs += 16;
  slideBody.dispatchEvent({ type: 'pointermove', clientX: 120, clientY: 67.5 });
  assert.equal(pendingRafs.size, 1);
  slideBody.dispatchEvent({ type: 'pointerleave' });
  assert.equal(pendingRafs.size, 0);
  assert.equal(cancelledRafIds.length, 1);

  // applyPacket ignores meeting_pointer packets for non-active meeting spots before timer scheduling
  setTimeoutCalls = 0;
  const appliedOtherSpot = runtime.applyPacket({
    type: 'meeting_pointer',
    action: 'move',
    spotId: mirador.id,
    presenterId: 'other-2',
    presenterName: 'Carlos',
    x: 0.4,
    y: 0.4,
  });
  assert.equal(appliedOtherSpot, false);
  assert.equal(setTimeoutCalls, 0);

  // applyMeetingPointerPacket drops self-echoed move packets
  const pointersMap = new Map();
  let updatedCalls = 0;
  const selfEchoApplied = applyMeetingPointerPacket(
    {
      type: 'meeting_pointer',
      action: 'move',
      spotId: consejo.id,
      presenterId: 'self-1',
      presenterName: 'Mina',
      x: 0.5,
      y: 0.5,
    },
    {
      spots,
      self: { id: 'self-1', name: 'Mina' },
      meetingPointers: pointersMap,
      onPointerUpdated: () => {
        updatedCalls += 1;
      },
    },
  );
  assert.equal(selfEchoApplied, false);
  assert.equal(updatedCalls, 0);
  assert.equal(pointersMap.size, 0);

  // When outside any active zone, runtime ignores meeting_pointer packets
  activeZone = null;
  runtime.setActiveZone(null);
  const appliedOutside = runtime.applyPacket({
    type: 'meeting_pointer',
    action: 'move',
    spotId: consejo.id,
    presenterId: 'other-2',
    presenterName: 'Carlos',
    x: 0.5,
    y: 0.5,
  });
  assert.equal(appliedOutside, false);
  assert.equal(setTimeoutCalls, 0);
});

function createKeyEvent(key, extras = {}) {
  let prevented = false;
  let stopped = false;
  return {
    type: 'keydown',
    key,
    shiftKey: false,
    ctrlKey: false,
    metaKey: false,
    altKey: false,
    ...extras,
    preventDefault() {
      prevented = true;
    },
    stopPropagation() {
      stopped = true;
    },
    get prevented() {
      return prevented;
    },
    get stopped() {
      return stopped;
    },
  };
}

test('createKeyboard2DSurfaceController tracks [0,1] coords with coarse/fine steps, Home reset, action/escape keys, and no Tab trap', () => {
  const moves = [];
  let actions = 0;
  let escapes = 0;
  let enabled = true;
  const surface = createKeyboard2DSurfaceController({
    isEnabled: () => enabled,
    allowActionKey: true,
    allowEscapeKey: true,
    onMove: (payload) => moves.push({ x: payload.x, y: payload.y, fine: payload.fine }),
    onAction: () => {
      actions += 1;
    },
    onEscape: () => {
      escapes += 1;
    },
  });

  assert.deepEqual(surface.getPosition(), { x: 0.5, y: 0.5 });

  // Coarse ArrowRight (+0.05) and fine Shift+ArrowUp (-0.01)
  const rightEv = createKeyEvent('ArrowRight');
  assert.equal(surface.handleKeyDown(rightEv).handled, true);
  assert.equal(rightEv.prevented, true);
  assert.equal(rightEv.stopped, true);
  assert.deepEqual(surface.getPosition(), { x: 0.55, y: 0.5 });

  const fineUpEv = createKeyEvent('ArrowUp', { shiftKey: true });
  assert.equal(surface.handleKeyDown(fineUpEv).handled, true);
  assert.equal(fineUpEv.prevented, true);
  assert.equal(fineUpEv.stopped, true);
  assert.deepEqual(surface.getPosition(), { x: 0.55, y: 0.49 });

  // Clamps to [0, 1]
  surface.setPosition(0.98, 0.02);
  surface.handleKeyDown(createKeyEvent('ArrowRight'));
  surface.handleKeyDown(createKeyEvent('ArrowUp'));
  assert.deepEqual(surface.getPosition(), { x: 1, y: 0 });

  // Home resets to center (0.5, 0.5)
  const homeEv = createKeyEvent('Home');
  assert.equal(surface.handleKeyDown(homeEv).handled, true);
  assert.equal(homeEv.prevented, true);
  assert.deepEqual(surface.getPosition(), { x: 0.5, y: 0.5 });

  // Space/Enter trigger action, Escape triggers escape
  const spaceEv = createKeyEvent(' ');
  assert.equal(surface.handleKeyDown(spaceEv).handled, true);
  assert.equal(spaceEv.prevented, true);
  assert.equal(spaceEv.stopped, true);
  assert.equal(actions, 1);

  const escEv = createKeyEvent('Escape');
  assert.equal(surface.handleKeyDown(escEv).handled, true);
  assert.equal(escEv.prevented, true);
  assert.equal(escEv.stopped, true);
  assert.equal(escapes, 1);

  // Tab and Ctrl+Z are never intercepted (WCAG SC 2.1.2 No Keyboard Trap)
  const tabEv = createKeyEvent('Tab');
  assert.equal(surface.handleKeyDown(tabEv).handled, false);
  assert.equal(tabEv.prevented, false);
  assert.equal(tabEv.stopped, false);

  const ctrlZEv = createKeyEvent('z', { ctrlKey: true });
  assert.equal(surface.handleKeyDown(ctrlZEv).handled, false);
  assert.equal(ctrlZEv.prevented, false);

  // Disabled state ignores all keys
  enabled = false;
  const disabledEv = createKeyEvent('ArrowLeft');
  assert.equal(surface.handleKeyDown(disabledEv).handled, false);
  assert.equal(disabledEv.prevented, false);
  assert.ok(moves.length >= 4);
});

test('keyboard 2D surface controller operates slide laser pointer, respects throttle and presenter lock, and exits cleanly on Escape without trapping Tab', () => {
  const { byId, getElementById } = createFakeMeetingDom({ preset: 'whiteboard-pointer' });
  const consejo = spots.find((s) => s.id === 'meeting-consejo');
  assert.ok(consejo);

  const sentPointer = [];
  const announcements = [];
  let nowMs = 5_000;

  const runtime = createPrivateMeetingRuntime({
    whiteboardToolModule,
    mountSlideReader: () => byId.get('meeting-slide-reader'),
    getElementById,
    getActiveZone: () => consejo,
    getSelf: () => ({ id: 'self-1', name: 'Mina' }),
    getIsRoomHost: () => false,
    triggerMeetingSlideAction: () => true,
    triggerMeetingPresenterAction: () => true,
    triggerMeetingPollAction: () => true,
    triggerMeetingTimerAction: () => true,
    triggerMeetingNotesAction: () => true,
    triggerMeetingWhiteboardAction: () => true,
    triggerMeetingPointerAction: (spotId, payload) => {
      sentPointer.push({ spotId, ...payload });
      return true;
    },
    announcer: {
      announcePolite: (msg) => announcements.push(msg),
      resetKey: () => {},
    },
    spots,
    t,
    localizeSpot,
    getLocaleFn: () => 'en',
    nowFn: () => nowMs,
  });

  runtime.setActiveZone(consejo);
  byId.get('meeting-slide-toggle').click();
  byId.get('meeting-slide-pointer-toggle').click();
  assert.equal(byId.get('meeting-slide-pointer-toggle').getAttribute('aria-pressed'), 'true');
  assert.match(announcements[announcements.length - 1], /Arrow keys/i);

  const slideBody = byId.get('meeting-slide-body');

  // ArrowRight moves +0.05 from center (0.5, 0.5) -> (0.55, 0.5)
  const rightEv = createKeyEvent('ArrowRight');
  slideBody.dispatchEvent(rightEv);
  assert.equal(rightEv.prevented, true);
  assert.equal(rightEv.stopped, true);
  assert.equal(sentPointer.length, 1);
  assert.deepEqual(sentPointer[0], { spotId: consejo.id, action: 'move', x: 0.55, y: 0.5 });
  assert.equal(byId.get('meeting-slide-pointer-overlay').hidden, false);
  assert.equal(
    byId.get('meeting-slide-pointer-cursor').style.transform,
    'translate3d(264px, 135px, 0) translate(-6px, -6px)',
  );

  // Within MEETING_POINTER_THROTTLE_MS -> local cursor updates, network send throttled
  nowMs += MEETING_POINTER_THROTTLE_MS - 10;
  const fineDownEv = createKeyEvent('ArrowDown', { shiftKey: true });
  slideBody.dispatchEvent(fineDownEv);
  assert.equal(fineDownEv.prevented, true);
  assert.equal(sentPointer.length, 1);
  assert.equal(
    byId.get('meeting-slide-pointer-cursor').style.transform,
    'translate3d(264px, 137.7px, 0) translate(-6px, -6px)',
  );

  // After throttle window -> Home resets to (0.5, 0.5) and sends
  nowMs += 20;
  const homeEv = createKeyEvent('Home');
  slideBody.dispatchEvent(homeEv);
  assert.equal(homeEv.prevented, true);
  assert.equal(sentPointer.length, 2);
  assert.deepEqual(sentPointer[1], { spotId: consejo.id, action: 'move', x: 0.5, y: 0.5 });

  // Tab is NOT trapped on #meeting-slide-body
  const tabEv = createKeyEvent('Tab');
  slideBody.dispatchEvent(tabEv);
  assert.equal(tabEv.prevented, false);
  assert.equal(tabEv.stopped, false);

  // Interactive child <input> inside slide body is not hijacked
  const childInputEv = createKeyEvent('ArrowLeft', { target: { tagName: 'INPUT' } });
  slideBody.dispatchEvent(childInputEv);
  assert.equal(childInputEv.prevented, false);
  assert.equal(sentPointer.length, 2);

  // Escape disables local pointer mode, hides overlay, emits hide, and announces
  const escEv = createKeyEvent('Escape');
  slideBody.dispatchEvent(escEv);
  assert.equal(escEv.prevented, true);
  assert.equal(escEv.stopped, true);
  assert.equal(byId.get('meeting-slide-pointer-toggle').getAttribute('aria-pressed'), 'false');
  assert.equal(byId.get('meeting-slide-pointer-overlay').hidden, true);
  assert.equal(sentPointer.length, 3);
  assert.deepEqual(sentPointer[2], { spotId: consejo.id, action: 'hide' });
  assert.match(announcements[announcements.length - 1], /disabled/i);

  // Presenter lock blocks keyboard pointer activation and movement
  runtime.applyPacket({
    type: 'meeting_presenter',
    spotId: consejo.id,
    presenterId: 'other-2',
    presenterName: 'Carlos',
  });
  byId.get('meeting-slide-pointer-toggle').click();
  assert.equal(byId.get('meeting-slide-pointer-toggle').getAttribute('aria-pressed'), 'false');
  const lockedMoveEv = createKeyEvent('ArrowRight');
  slideBody.dispatchEvent(lockedMoveEv);
  assert.equal(lockedMoveEv.prevented, false);
  assert.equal(sentPointer.length, 3);
});

test('keyboard 2D surface controller draws, erases, cancels, renders focus reticle without PNG leakage, respects presenter lock, and supports KO locale', () => {
  assert.match(
    MEETING_SLIDE_READER_HTML,
    /<canvas id="meeting-board-canvas"[^>]*tabindex="0"[^>]*aria-describedby="meeting-board-hint"/,
  );
  const css = `${readFileSync(new URL('../src/hud-meeting-reader.css', import.meta.url), 'utf8')}\n${readFileSync(new URL('../src/meeting-whiteboard-tool.css', import.meta.url), 'utf8')}`;
  assert.match(css, /#meeting-board-canvas:focus-visible/);

  const { doc, byId, swatches, getElementById } = createFakeMeetingDom({
    preset: 'whiteboard-pointer',
  });
  const consejo = spots.find((s) => s.id === 'meeting-consejo');
  assert.ok(consejo);

  const sentWhiteboard = [];
  const announcements = [];

  const runtime = createPrivateMeetingRuntime({
    whiteboardToolModule,
    mountSlideReader: () => byId.get('meeting-slide-reader'),
    getElementById,
    getActiveZone: () => consejo,
    getSelf: () => ({ id: 'self-1', name: 'Mina' }),
    getIsRoomHost: () => false,
    triggerMeetingSlideAction: () => true,
    triggerMeetingPresenterAction: () => true,
    triggerMeetingPollAction: () => true,
    triggerMeetingTimerAction: () => true,
    triggerMeetingNotesAction: () => true,
    triggerMeetingWhiteboardAction: (spotId, payload) => {
      sentWhiteboard.push({ spotId, ...payload });
      return true;
    },
    triggerMeetingPointerAction: () => true,
    announcer: {
      announcePolite: (msg) => announcements.push(msg),
      resetKey: () => {},
    },
    spots,
    t,
    localizeSpot,
    getLocaleFn: () => 'en',
    requestAnimationFrameFn: (fn) => {
      fn();
      return 1;
    },
    cancelAnimationFrameFn: () => {},
  });

  runtime.setActiveZone(consejo);
  byId.get('meeting-board-toggle').click();
  swatches[1].click(); // Warm amber #fabc45

  const canvas = byId.get('meeting-board-canvas');

  // Focusing canvas renders keyboard cursor reticle (arc + crosshair strokes)
  canvas._ctx.calls.length = 0;
  canvas.focus();
  assert.ok(
    canvas._ctx.calls.some((c) => c[0] === 'arc'),
    'Expected keyboard cursor reticle to render on canvas focus',
  );

  // Rapid Arrow moves do not flood screen reader announcements
  const beforeMoveAnnouncements = announcements.length;
  const moveRightEv = createKeyEvent('ArrowRight');
  canvas.dispatchEvent(moveRightEv);
  assert.equal(moveRightEv.prevented, true);
  assert.equal(moveRightEv.stopped, true);
  canvas.dispatchEvent(createKeyEvent('ArrowDown', { shiftKey: true }));
  assert.equal(announcements.length, beforeMoveAnnouncements);

  // Space starts stroke (announces start), Arrow keys extend it, Enter commits it (announces commit)
  const startEv = createKeyEvent(' ');
  canvas.dispatchEvent(startEv);
  assert.equal(startEv.prevented, true);
  assert.equal(startEv.stopped, true);
  assert.equal(announcements.length, beforeMoveAnnouncements + 1);
  assert.match(announcements[announcements.length - 1], /Drawing started/i);

  canvas.dispatchEvent(createKeyEvent('ArrowRight'));
  canvas.dispatchEvent(createKeyEvent('ArrowDown'));
  assert.equal(sentWhiteboard.length, 0);

  const commitEv = createKeyEvent('Enter');
  canvas.dispatchEvent(commitEv);
  assert.equal(commitEv.prevented, true);
  assert.equal(commitEv.stopped, true);
  assert.equal(sentWhiteboard.length, 1);
  assert.equal(sentWhiteboard[0].action, 'stroke');
  assert.equal(sentWhiteboard[0].stroke.tool, 'pen');
  assert.equal(sentWhiteboard[0].stroke.color, '#fabc45');
  assert.deepEqual(sentWhiteboard[0].stroke.points, [
    [0.55, 0.51],
    [0.6, 0.51],
    [0.6, 0.56],
  ]);
  assert.match(announcements[announcements.length - 1], /finished/i);

  // Escape cancels an in-progress keyboard stroke without submitting
  canvas.dispatchEvent(createKeyEvent(' '));
  canvas.dispatchEvent(createKeyEvent('ArrowLeft'));
  const escEv = createKeyEvent('Escape');
  canvas.dispatchEvent(escEv);
  assert.equal(escEv.prevented, true);
  assert.equal(escEv.stopped, true);
  assert.equal(sentWhiteboard.length, 1);
  assert.match(announcements[announcements.length - 1], /cancelled/i);

  // Tab is never trapped on #meeting-board-canvas
  const tabEv = createKeyEvent('Tab');
  canvas.dispatchEvent(tabEv);
  assert.equal(tabEv.prevented, false);
  assert.equal(tabEv.stopped, false);

  // Eraser tool works via keyboard
  byId.get('meeting-board-tool-eraser').click();
  canvas.dispatchEvent(createKeyEvent('Home'));
  canvas.dispatchEvent(createKeyEvent('Enter'));
  canvas.dispatchEvent(createKeyEvent('ArrowUp'));
  canvas.dispatchEvent(createKeyEvent('Enter'));
  assert.equal(sentWhiteboard.length, 2);
  assert.equal(sentWhiteboard[1].stroke.tool, 'eraser');
  assert.deepEqual(sentWhiteboard[1].stroke.points, [
    [0.5, 0.5],
    [0.5, 0.45],
  ]);

  // Export PNG does not render the temporary keyboard cursor reticle
  const exportCanvases = [];
  const origCreateElement = doc.createElement.bind(doc);
  doc.createElement = (tag) => {
    const created = origCreateElement(tag);
    if (tag === 'canvas') exportCanvases.push(created);
    return created;
  };
  const exported = exportWhiteboardToPngDataUrl([], doc);
  assert.match(exported, /^data:image\/png/);
  // Ink canvas should have zero reticle calls when strokes array is empty
  const inkCanvas = exportCanvases[exportCanvases.length - 1];
  assert.equal(inkCanvas._ctx.calls.length, 0);

  // Blurring canvas removes the keyboard reticle
  canvas._ctx.calls.length = 0;
  canvas.dispatchEvent({ type: 'blur' });
  assert.equal(
    canvas._ctx.calls.some((c) => c[0] === 'arc'),
    false,
    'Expected blur to clear keyboard cursor reticle',
  );

  // Presenter lock blocks keyboard drawing and hides reticle even when focused
  runtime.applyPacket({
    type: 'meeting_presenter',
    spotId: consejo.id,
    presenterId: 'other-2',
    presenterName: 'Carlos',
  });
  canvas._ctx.calls.length = 0;
  canvas.focus();
  assert.equal(
    canvas._ctx.calls.some((c) => c[0] === 'arc'),
    false,
    'Expected reticle to remain hidden while presenter-locked',
  );
  const lockedDrawEv = createKeyEvent(' ');
  canvas.dispatchEvent(lockedDrawEv);
  assert.equal(lockedDrawEv.prevented, false);
  assert.equal(sentWhiteboard.length, 2);

  // Direct renderWhiteboardCanvas helper supports optional keyboardCursor
  canvas._ctx.calls.length = 0;
  assert.equal(
    renderWhiteboardCanvas(canvas, [], {
      keyboardCursor: { x: 0.25, y: 0.75, drawing: true, color: '#3ce8c9', tool: 'pen' },
    }),
    true,
  );
  assert.ok(canvas._ctx.calls.some((c) => c[0] === 'arc'));

  // Korean locale strings for keyboard pointer & whiteboard announcements
  setLocale('ko');
  assert.match(t('meeting.pointerEnabledAnnounce'), /[가-힣]/);
  assert.match(t('meeting.boardKeyboardStrokeStartedAnnounce'), /[가-힣]/);
  assert.match(t('meeting.boardKeyboardStrokeCommittedAnnounce'), /[가-힣]/);
  assert.match(t('meeting.boardKeyboardStrokeCancelledAnnounce'), /[가-힣]/);
  setLocale('en');
});

test('slide pointer CSS disables vertical touch panning only while pointer mode is active', () => {
  const css = `${readFileSync(new URL('../src/hud-meeting-reader.css', import.meta.url), 'utf8')}\n${readFileSync(new URL('../src/meeting-whiteboard-tool.css', import.meta.url), 'utf8')}`;
  assert.match(css, /\.meeting-slide-body\s*\{[^}]*touch-action:\s*pan-y;/s);
  assert.match(
    css,
    /\.meeting-slide-body\[data-pointer-active="true"\]\s*\{[^}]*touch-action:\s*none;/s,
  );
});

test('slide pointer captures touch drags, cleans up on pointerup and pointercancel, and preserves mouse hover', () => {
  setLocale('en');
  const consejo = spots.find((s) => s.id === 'meeting-consejo');
  assert.ok(consejo);
  const { byId, getElementById } = createFakeMeetingDom({ preset: 'whiteboard-pointer' });

  const slideBody = byId.get('meeting-slide-body');
  const pointerToggle = byId.get('meeting-slide-pointer-toggle');
  const pointerOverlay = byId.get('meeting-slide-pointer-overlay');
  const pointerCursor = byId.get('meeting-slide-pointer-cursor');

  const capturedIds = [];
  const releasedIds = [];
  slideBody.setPointerCapture = (id) => {
    capturedIds.push(id);
  };
  slideBody.releasePointerCapture = (id) => {
    releasedIds.push(id);
  };

  let nowMs = 10_000;
  const sentPointer = [];
  const runtime = createPrivateMeetingRuntime({
    whiteboardToolModule,
    mountSlideReader: () => byId.get('meeting-slide-reader'),
    getElementById,
    getActiveZone: () => consejo,
    getSelf: () => ({
      id: 'self-1',
      name: 'Mina',
      x: consejo.x,
      north: consejo.north,
      floor: consejo.floor,
    }),
    nowFn: () => nowMs,
    setTimeoutFn: () => 1,
    clearTimeoutFn: () => {},
    triggerMeetingPointerAction: (spotId, payload) => {
      sentPointer.push({ spotId, ...payload });
      return true;
    },
    spots,
    t,
    localizeSpot,
    getLocaleFn: () => 'en',
  });

  runtime.setActiveZone(consejo);
  byId.get('meeting-slide-toggle').click();
  pointerToggle.click();
  assert.equal(slideBody.dataset.pointerActive, 'true');

  // Touch pointerdown captures pointerId, prevents default pan, and emits immediately
  let prevented = false;
  slideBody.dispatchEvent({
    type: 'pointerdown',
    pointerType: 'touch',
    pointerId: 7,
    clientX: 240,
    clientY: 67.5,
    preventDefault() {
      prevented = true;
    },
  });
  assert.equal(prevented, true);
  assert.deepEqual(capturedIds, [7]);
  assert.equal(sentPointer.length, 1);
  assert.deepEqual(sentPointer[0], { spotId: consejo.id, action: 'move', x: 0.5, y: 0.25 });
  assert.equal(pointerOverlay.hidden, false);

  // Secondary finger is ignored while primary touch pointer is captured
  nowMs += MEETING_POINTER_THROTTLE_MS + 10;
  slideBody.dispatchEvent({
    type: 'pointerdown',
    pointerType: 'touch',
    pointerId: 8,
    clientX: 48,
    clientY: 27,
  });
  slideBody.dispatchEvent({
    type: 'pointermove',
    pointerType: 'touch',
    pointerId: 8,
    clientX: 48,
    clientY: 27,
  });
  assert.deepEqual(capturedIds, [7]);
  assert.equal(sentPointer.length, 1);

  // Vertical touch drag emits continuous updates and ignores pointerleave while captured
  slideBody.dispatchEvent({
    type: 'pointermove',
    pointerType: 'touch',
    pointerId: 7,
    clientX: 240,
    clientY: 202.5,
  });
  assert.equal(sentPointer.length, 2);
  assert.deepEqual(sentPointer[1], { spotId: consejo.id, action: 'move', x: 0.5, y: 0.75 });
  assert.equal(
    pointerCursor.style.transform,
    'translate3d(240px, 202.5px, 0) translate(-6px, -6px)',
  );

  slideBody.dispatchEvent({ type: 'pointerleave' });
  assert.equal(pointerOverlay.hidden, false);
  assert.equal(sentPointer.length, 2);

  // pointerup releases capture, clears local pointer, and emits hide
  slideBody.dispatchEvent({ type: 'pointerup', pointerType: 'touch', pointerId: 7 });
  assert.deepEqual(releasedIds, [7]);
  assert.equal(pointerOverlay.hidden, true);
  assert.deepEqual(sentPointer[2], { spotId: consejo.id, action: 'hide' });

  // Touch pointercancel releases capture, clears local pointer, and emits hide
  nowMs += 10;
  slideBody.dispatchEvent({
    type: 'pointerdown',
    pointerType: 'touch',
    pointerId: 9,
    clientX: 120,
    clientY: 135,
  });
  assert.deepEqual(capturedIds, [7, 9]);
  assert.equal(pointerOverlay.hidden, false);
  assert.equal(sentPointer.length, 4);
  assert.deepEqual(sentPointer[3], { spotId: consejo.id, action: 'move', x: 0.25, y: 0.5 });

  slideBody.dispatchEvent({ type: 'pointercancel', pointerType: 'touch', pointerId: 9 });
  assert.deepEqual(releasedIds, [7, 9]);
  assert.equal(pointerOverlay.hidden, true);
  assert.deepEqual(sentPointer[4], { spotId: consejo.id, action: 'hide' });

  // Mouse hover tracking continues without pointer capture and mouse pointerup does not hide it
  nowMs += MEETING_POINTER_THROTTLE_MS + 10;
  slideBody.dispatchEvent({
    type: 'pointerdown',
    pointerType: 'mouse',
    pointerId: 1,
    clientX: 240,
    clientY: 135,
  });
  assert.deepEqual(capturedIds, [7, 9]);
  slideBody.dispatchEvent({
    type: 'pointermove',
    pointerType: 'mouse',
    pointerId: 1,
    clientX: 240,
    clientY: 135,
  });
  assert.equal(pointerOverlay.hidden, false);
  slideBody.dispatchEvent({ type: 'pointerup', pointerType: 'mouse', pointerId: 1 });
  assert.equal(pointerOverlay.hidden, false);
  slideBody.dispatchEvent({ type: 'pointerleave', pointerType: 'mouse', pointerId: 1 });
  assert.equal(pointerOverlay.hidden, true);
});

test('slide pointer anchors vertical coordinates to scrollTop and scrollHeight and preserves un-scrolled parity', () => {
  setLocale('en');
  const consejo = spots.find((s) => s.id === 'meeting-consejo');
  assert.ok(consejo);
  const { byId, getElementById } = createFakeMeetingDom({ preset: 'whiteboard-pointer' });

  const slideBody = byId.get('meeting-slide-body');
  const pointerToggle = byId.get('meeting-slide-pointer-toggle');
  const pointerOverlay = byId.get('meeting-slide-pointer-overlay');
  const pointerCursor = byId.get('meeting-slide-pointer-cursor');

  const nowMs = 20_000;
  const sentPointer = [];
  const runtime = createPrivateMeetingRuntime({
    whiteboardToolModule,
    mountSlideReader: () => byId.get('meeting-slide-reader'),
    getElementById,
    getActiveZone: () => consejo,
    getSelf: () => ({
      id: 'self-1',
      name: 'Mina',
      x: consejo.x,
      north: consejo.north,
      floor: consejo.floor,
    }),
    nowFn: () => nowMs,
    setTimeoutFn: () => 1,
    clearTimeoutFn: () => {},
    triggerMeetingPointerAction: (spotId, payload) => {
      sentPointer.push({ spotId, ...payload });
      return true;
    },
    spots,
    t,
    localizeSpot,
    getLocaleFn: () => 'en',
  });

  runtime.setActiveZone(consejo);
  byId.get('meeting-slide-toggle').click();
  pointerToggle.click();

  // Scrolled tall slide: viewport height 150, total scrollable content height 600, scrolled 300px down
  slideBody._rect = { left: 10, top: 100, width: 480, height: 150 };
  slideBody.scrollHeight = 600;
  slideBody.scrollTop = 300;
  slideBody.dispatchEvent({ type: 'scroll' });

  // Point at vertical midpoint of visible viewport (clientY = 175 -> contentY = 375 -> y = 0.625)
  slideBody.dispatchEvent({
    type: 'pointermove',
    pointerType: 'mouse',
    clientX: 250,
    clientY: 175,
  });
  assert.equal(sentPointer.length, 1);
  assert.deepEqual(sentPointer[0], { spotId: consejo.id, action: 'move', x: 0.5, y: 0.625 });
  assert.equal(pointerOverlay.hidden, false);
  assert.equal(pointerOverlay.style.height, '600px');
  assert.equal(pointerCursor.style.transform, 'translate3d(240px, 375px, 0) translate(-6px, -6px)');

  // Attendee scrolled to a different scrollTop renders the remote pointer at the same content coordinate
  pointerToggle.click();
  assert.equal(pointerOverlay.hidden, true);
  assert.equal(pointerOverlay.style.height, '');

  slideBody.scrollTop = 120;
  slideBody.dispatchEvent({ type: 'scroll' });
  runtime.applyPacket({
    type: 'meeting_pointer',
    action: 'move',
    spotId: consejo.id,
    presenterId: 'other-2',
    presenterName: 'Carlos',
    x: 0.5,
    y: 0.625,
  });
  assert.equal(pointerOverlay.hidden, false);
  assert.equal(pointerOverlay.style.height, '600px');
  assert.equal(pointerCursor.style.transform, 'translate3d(240px, 375px, 0) translate(-6px, -6px)');

  // Non-overflowing slide (scrollTop === 0 and scrollHeight === rect.height) matches prior pixel math
  slideBody._rect = { left: 0, top: 0, width: 480, height: 270 };
  slideBody.scrollHeight = 270;
  slideBody.scrollTop = 0;
  slideBody.dispatchEvent({ type: 'scroll' });
  runtime.applyPacket({
    type: 'meeting_pointer',
    action: 'move',
    spotId: consejo.id,
    presenterId: 'other-2',
    presenterName: 'Carlos',
    x: 0.5,
    y: 0.5,
  });
  assert.equal(pointerOverlay.style.height, '');
  assert.equal(pointerCursor.style.transform, 'translate3d(240px, 135px, 0) translate(-6px, -6px)');
});

test('createKeyboard2DSurfaceController panMode emits unclamped step deltas, Home reset, and never traps Tab', () => {
  let panEnabled = true;
  const pans = [];
  const moves = [];
  const surface = createKeyboard2DSurfaceController({
    initialX: 0.5,
    initialY: 0.5,
    coarseStep: 0.05,
    fineStep: 0.01,
    panCoarseStep: 0.2,
    panFineStep: 0.04,
    panMode: () => panEnabled,
    onPan: (ev) => pans.push(ev),
    onMove: (ev) => moves.push(ev),
  });

  // Repeated ArrowRight calls emit unclamped pan deltas beyond [0, 1] without mutating cursor position
  for (let i = 0; i < 8; i += 1) {
    const ev = createKeyEvent('ArrowRight');
    const res = surface.handleKeyDown(ev);
    assert.equal(res.handled, true);
    assert.equal(res.action, 'pan');
    assert.equal(res.dx, 0.2);
    assert.equal(res.dy, 0);
    assert.equal(res.fine, false);
    assert.equal(res.isHome, false);
    assert.equal(ev.prevented, true);
    assert.equal(ev.stopped, true);
  }
  assert.equal(pans.length, 8);
  assert.equal(moves.length, 0);
  assert.deepEqual(surface.getPosition(), { x: 0.5, y: 0.5 });

  // Shift+ArrowUp emits fine pan delta
  const fineUp = createKeyEvent('ArrowUp', { shiftKey: true });
  const fineRes = surface.handleKeyDown(fineUp);
  assert.equal(fineRes.handled, true);
  assert.equal(fineRes.action, 'pan');
  assert.equal(fineRes.dx, 0);
  assert.equal(fineRes.dy, -0.04);
  assert.equal(fineRes.fine, true);
  assert.equal(fineRes.isHome, false);

  // Home emits isHome: true with zero delta
  const homeEv = createKeyEvent('Home');
  const homeRes = surface.handleKeyDown(homeEv);
  assert.equal(homeRes.handled, true);
  assert.equal(homeRes.action, 'pan');
  assert.equal(homeRes.isHome, true);
  assert.equal(homeRes.dx, 0);
  assert.equal(homeRes.dy, 0);

  // Tab and Ctrl shortcuts are never trapped in panMode
  const tabEv = createKeyEvent('Tab');
  assert.equal(surface.handleKeyDown(tabEv).handled, false);
  assert.equal(tabEv.prevented, false);
  assert.equal(tabEv.stopped, false);

  const ctrlEv = createKeyEvent('ArrowLeft', { ctrlKey: true });
  assert.equal(surface.handleKeyDown(ctrlEv).handled, false);
  assert.equal(ctrlEv.prevented, false);

  // Disabling panMode resumes clamped [0, 1] cursor movement
  panEnabled = false;
  const moveRes = surface.handleKeyDown(createKeyEvent('ArrowLeft'));
  assert.equal(moveRes.handled, true);
  assert.equal(moveRes.action, 'move');
  assert.deepEqual(surface.getPosition(), { x: 0.45, y: 0.5 });
  assert.equal(moves.length, 1);
});

test('whiteboard Space-pan skips interactive descendants while preserving canvas/stage Space+drag and window blur cleanup', () => {
  setLocale('en');
  const consejo = spots.find((s) => s.id === 'meeting-consejo');
  assert.ok(consejo);
  const { byId, swatches, getElementById, win } = createFakeMeetingDom({
    preset: 'whiteboard-canvas',
  });

  const runtime = createPrivateMeetingRuntime({
    whiteboardToolModule,
    mountSlideReader: () => byId.get('meeting-slide-reader'),
    getElementById,
    getActiveZone: () => consejo,
    getSelf: () => ({ id: 'self-1', name: 'Mina' }),
    getIsRoomHost: () => false,
    triggerMeetingWhiteboardAction: () => true,
    spots,
    t,
    localizeSpot,
    getLocaleFn: () => 'en',
    requestAnimationFrameFn: (fn) => {
      fn();
      return 1;
    },
    cancelAnimationFrameFn: () => {},
  });

  runtime.setActiveZone(consejo);
  byId.get('meeting-board-toggle').click();

  const boardBody = byId.get('meeting-board-body');
  const boardStage = byId.get('meeting-board-stage');
  const canvas = byId.get('meeting-board-canvas');
  const minimapCanvas = byId.get('meeting-board-minimap-canvas');

  // Native buttons, swatch child span, role="tab", link, select, input, textarea, contenteditable are NOT intercepted
  const stickyBtn = byId.get('meeting-board-tool-sticky');
  const swatchDot = {
    tagName: 'SPAN',
    parentNode: swatches[0],
    closest(selector) {
      return selector.includes('button') ? swatches[0] : null;
    },
  };
  const pageTab = {
    tagName: 'DIV',
    getAttribute(attr) {
      return attr === 'role' ? 'tab' : null;
    },
  };
  const interactiveTargets = [
    stickyBtn,
    swatches[0],
    swatchDot,
    byId.get('meeting-board-undo'),
    byId.get('meeting-board-zoom-in'),
    pageTab,
    { tagName: 'A' },
    { tagName: 'SELECT' },
    { tagName: 'INPUT' },
    { tagName: 'TEXTAREA' },
    { tagName: 'DIV', isContentEditable: true },
  ];

  for (const target of interactiveTargets) {
    const spaceDown = createKeyEvent(' ', { code: 'Space', target });
    boardBody.dispatchEvent(spaceDown);
    assert.equal(
      spaceDown.prevented,
      false,
      `Expected Space keydown not to preventDefault on ${target.id || target.tagName}`,
    );
    assert.equal(
      canvas.dataset.panning,
      'none',
      `Expected boardSpacePanHeld to stay false for ${target.id || target.tagName}`,
    );
  }

  // Minimap canvas target does not activate canvas Space-pan
  const minimapSpace = createKeyEvent(' ', { code: 'Space', target: minimapCanvas });
  boardBody.dispatchEvent(minimapSpace);
  assert.equal(minimapSpace.prevented, false);
  assert.equal(canvas.dataset.panning, 'none');

  // Stage background target activates Space-pan and releases on keyup
  const stageSpaceDown = createKeyEvent(' ', { code: 'Space', target: boardStage });
  boardBody.dispatchEvent(stageSpaceDown);
  assert.equal(stageSpaceDown.prevented, true);
  assert.equal(canvas.dataset.panning, 'ready');

  boardBody.dispatchEvent(
    createKeyEvent(' ', { type: 'keyup', code: 'Space', target: boardStage }),
  );
  assert.equal(canvas.dataset.panning, 'none');

  // Canvas Space hold + pointer drag pans camera, and window blur clears boardSpacePanHeld
  const canvasSpaceDown = createKeyEvent(' ', { code: 'Space', target: canvas });
  boardBody.dispatchEvent(canvasSpaceDown);
  assert.equal(canvasSpaceDown.prevented, true);
  assert.equal(canvas.dataset.panning, 'ready');

  win.dispatchEvent({ type: 'blur' });
  assert.equal(canvas.dataset.panning, 'none');
});

test('whiteboard Hand tool keyboard panning, screenToWorld edits in panned viewport, and minimap keyboard navigation work without trapping Tab', () => {
  setLocale('en');
  assert.match(
    MEETING_SLIDE_READER_HTML,
    /<canvas id="meeting-board-minimap-canvas"[^>]*tabindex="0"[^>]*role="img"[^>]*data-i18n-aria-label="meeting\.boardMinimapCanvasAria"[^>]*aria-describedby="meeting-board-hint"/,
  );
  const css = `${readFileSync(new URL('../src/hud-meeting-reader.css', import.meta.url), 'utf8')}\n${readFileSync(new URL('../src/meeting-whiteboard-tool.css', import.meta.url), 'utf8')}`;
  assert.match(css, /#meeting-board-minimap-canvas:focus-visible/);

  const consejo = spots.find((s) => s.id === 'meeting-consejo');
  assert.ok(consejo);
  const { byId, getElementById } = createFakeMeetingDom({ preset: 'whiteboard-canvas' });

  const sentWhiteboard = [];
  const announcements = [];
  const runtime = createPrivateMeetingRuntime({
    whiteboardToolModule,
    mountSlideReader: () => byId.get('meeting-slide-reader'),
    getElementById,
    getActiveZone: () => consejo,
    getSelf: () => ({ id: 'self-1', name: 'Mina' }),
    getIsRoomHost: () => false,
    triggerMeetingWhiteboardAction: (spotId, payload) => {
      sentWhiteboard.push({ spotId, ...payload });
      return true;
    },
    announcer: {
      announcePolite: (msg) => announcements.push(msg),
      resetKey: () => {},
    },
    spots,
    t,
    localizeSpot,
    getLocaleFn: () => 'en',
    requestAnimationFrameFn: (fn) => {
      fn();
      return 1;
    },
    cancelAnimationFrameFn: () => {},
  });

  runtime.setActiveZone(consejo);
  byId.get('meeting-board-toggle').click();

  const canvas = byId.get('meeting-board-canvas');
  const minimapCanvas = byId.get('meeting-board-minimap-canvas');

  // 1. Hand tool keyboard panning at zoom 1.0 (coarse 0.15, fine 0.03)
  byId.get('meeting-board-tool-hand').click();
  canvas.focus();

  const panRight = createKeyEvent('ArrowRight');
  canvas.dispatchEvent(panRight);
  assert.equal(panRight.prevented, true);
  assert.equal(panRight.stopped, true);
  assert.match(announcements[announcements.length - 1], /Whiteboard view moved/i);

  // Pan multiple coarse steps right and down so camera moves beyond [0, 1]
  for (let i = 0; i < 6; i += 1) {
    canvas.dispatchEvent(createKeyEvent('ArrowRight'));
  }
  canvas.dispatchEvent(createKeyEvent('ArrowDown', { shiftKey: true }));
  // centerX = 0.5 + 7 * 0.15 = 1.55, centerY = 0.5 + 0.03 = 0.53

  // 2. Switch to Pen and draw via keyboard -> stroke lands in panned world coordinates (~1.55, 0.53)
  byId.get('meeting-board-tool-pen').click();
  canvas.dispatchEvent(createKeyEvent(' '));
  canvas.dispatchEvent(createKeyEvent('ArrowRight'));
  canvas.dispatchEvent(createKeyEvent('Enter'));
  assert.equal(sentWhiteboard.length, 1);
  assert.equal(sentWhiteboard[0].action, 'stroke');
  assert.deepEqual(sentWhiteboard[0].stroke.points, [
    [1.55, 0.53],
    [1.6, 0.53],
  ]);

  // 3. Switch to Sticky and place via keyboard -> item lands in panned world coordinates
  byId.get('meeting-board-tool-sticky').click();
  canvas.dispatchEvent(createKeyEvent('Enter'));
  assert.equal(sentWhiteboard.length, 2);
  assert.equal(sentWhiteboard[1].action, 'item_add');
  assert.equal(sentWhiteboard[1].item.type, 'sticky');
  assert.ok(
    sentWhiteboard[1].item.x > 1.0,
    `Expected sticky note in panned viewport (x=${sentWhiteboard[1].item.x})`,
  );

  // 4. Switch to Hand tool and verify zoom-scaled panning and Home reset
  byId.get('meeting-board-tool-hand').click();
  byId.get('meeting-board-zoom-in').click(); // zoom = 1.25
  canvas.dispatchEvent(createKeyEvent('ArrowRight')); // +0.15 / 1.25 = +0.12 -> centerX = 1.67
  const homeEv = createKeyEvent('Home');
  canvas.dispatchEvent(homeEv);
  assert.equal(homeEv.prevented, true);
  assert.match(announcements[announcements.length - 1], /reset to center/i);

  // Confirm camera reset to default by placing a pen stroke at cursor (0.55, 0.5)
  byId.get('meeting-board-tool-pen').click();
  canvas.dispatchEvent(createKeyEvent(' '));
  canvas.dispatchEvent(createKeyEvent('Enter'));
  assert.deepEqual(sentWhiteboard[2].stroke.points, [[0.55, 0.5]]);

  // 5. Minimap keyboard navigation jumps across MEETING_WHITEBOARD_WORLD_SPAN without trapping Tab
  const miniTab = createKeyEvent('Tab');
  minimapCanvas.dispatchEvent(miniTab);
  assert.equal(miniTab.prevented, false);
  assert.equal(miniTab.stopped, false);

  // Coarse step on minimap = 0.1 * WORLD_SPAN (0.9 world units); 6 presses reaches WORLD_MAX (5)
  for (let i = 0; i < 6; i += 1) {
    const miniRight = createKeyEvent('ArrowRight');
    minimapCanvas.dispatchEvent(miniRight);
    assert.equal(miniRight.prevented, true);
    assert.equal(miniRight.stopped, true);
  }
  // Fine step up = -0.02 * WORLD_SPAN (-0.18 world units) -> centerY = 0.5 - 0.18 = 0.32
  minimapCanvas.dispatchEvent(createKeyEvent('ArrowUp', { shiftKey: true }));
  assert.match(announcements[announcements.length - 1], /100%/);

  // Draw at center cursor (Home cursor first) to verify camera is at WORLD_MAX = 5, centerY = 0.32
  canvas.dispatchEvent(createKeyEvent('Home'));
  canvas.dispatchEvent(createKeyEvent(' '));
  canvas.dispatchEvent(createKeyEvent('Enter'));
  assert.deepEqual(sentWhiteboard[3].stroke.points, [[MEETING_WHITEBOARD_WORLD_MAX, 0.32]]);

  // Pan all the way left to WORLD_MIN (-4) via minimap
  for (let i = 0; i < 12; i += 1) {
    minimapCanvas.dispatchEvent(createKeyEvent('ArrowLeft'));
  }
  canvas.dispatchEvent(createKeyEvent(' '));
  canvas.dispatchEvent(createKeyEvent('Enter'));
  assert.deepEqual(sentWhiteboard[4].stroke.points, [[MEETING_WHITEBOARD_WORLD_MIN, 0.32]]);

  // Minimap Home resets camera back to default (0.5, 0.5)
  const miniHome = createKeyEvent('Home');
  minimapCanvas.dispatchEvent(miniHome);
  assert.equal(miniHome.prevented, true);
  assert.match(announcements[announcements.length - 1], /reset to center/i);
  canvas.dispatchEvent(createKeyEvent(' '));
  canvas.dispatchEvent(createKeyEvent('Enter'));
  assert.deepEqual(sentWhiteboard[5].stroke.points, [
    [MEETING_WHITEBOARD_DEFAULT_CAMERA.centerX, MEETING_WHITEBOARD_DEFAULT_CAMERA.centerY],
  ]);

  // Verify hint text and KO locale strings
  assert.match(t('meeting.boardKeyboardHint'), /Hand tool/i);
  assert.match(t('meeting.boardKeyboardHint'), /minimap/i);
  setLocale('ko');
  assert.match(t('meeting.boardMinimapCanvasAria'), /[가-힣]/);
  assert.match(t('meeting.boardKeyboardHint'), /[가-힣]/);
  assert.match(t('meeting.boardKeyboardPanAnnounce', { x: 50, y: 50 }), /[가-힣]/);
  assert.match(t('meeting.boardKeyboardPanResetAnnounce'), /[가-힣]/);
  setLocale('en');
  assert.equal(MEETING_WHITEBOARD_WORLD_SPAN, 9);
});
