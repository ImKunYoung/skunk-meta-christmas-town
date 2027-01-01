import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import {
  MEETING_WHITEBOARD_CURSOR_IDLE_MS,
  MEETING_WHITEBOARD_CURSOR_THROTTLE_MS,
  MEETING_WHITEBOARD_DEFAULT_PAGE_ID,
  MEETING_WHITEBOARD_WORLD_MAX,
  MEETING_WHITEBOARD_WORLD_MIN,
  validateMeetingWhiteboardCursor,
} from '../shared/meeting.js';
import { spots } from '../shared/navigation.js';
import { MEETING_SLIDE_READER_HTML as BASE_MEETING_SLIDE_READER_HTML } from '../src/hud-meeting-reader.js';

const MEETING_SLIDE_READER_HTML = `${BASE_MEETING_SLIDE_READER_HTML}\n${whiteboardToolModule.MEETING_BOARD_BODY_HTML}`;

import { createPrivateMeetingRuntime } from '../src/hud-meeting-runtime.js';
import { localizeSpot, setLocale, t } from '../src/i18n.js';
import * as whiteboardToolModule from '../src/meeting-whiteboard-tool.js';
import {
  getWhiteboardCursorTheme,
  renderWhiteboardCanvas,
  renderWhiteboardCursorsLayer,
  worldToScreen,
} from '../src/meeting-whiteboard-tool.js';
import { createFakeMeetingDom } from './helpers/meeting-dom-harness.js';
import { joinRoomClient, startRoomServer, teleportToSpot } from './helpers/room-ws-harness.js';

const MEETING_SPOT = spots.find((spot) => spot.id === 'meeting-consejo') ?? spots[0];

test('shared/meeting.js validates whiteboard cursor world bounds and pageId', () => {
  assert.equal(MEETING_WHITEBOARD_CURSOR_THROTTLE_MS, 50);
  assert.equal(MEETING_WHITEBOARD_CURSOR_IDLE_MS, 2_500);

  const valid = validateMeetingWhiteboardCursor(
    { x: -3.123456, y: 4.987654, pageId: ' page-1 ' },
    { pages: [{ id: 'page-1' }, { id: 'page-2' }] },
  );
  assert.equal(valid.ok, true);
  assert.deepEqual(valid.cursor, {
    x: -3.1235,
    y: 4.9877,
    pageId: 'page-1',
  });

  // Boundary values
  const minBound = validateMeetingWhiteboardCursor({
    x: MEETING_WHITEBOARD_WORLD_MIN,
    y: MEETING_WHITEBOARD_WORLD_MAX,
    pageId: 'page-1',
  });
  assert.equal(minBound.ok, true);

  // Out of bounds
  assert.equal(
    validateMeetingWhiteboardCursor({
      x: MEETING_WHITEBOARD_WORLD_MIN - 0.01,
      y: 0.5,
      pageId: 'page-1',
    }).ok,
    false,
  );
  assert.equal(
    validateMeetingWhiteboardCursor({
      x: 0.5,
      y: MEETING_WHITEBOARD_WORLD_MAX + 0.01,
      pageId: 'page-1',
    }).ok,
    false,
  );
  assert.equal(
    validateMeetingWhiteboardCursor({ x: Number.NaN, y: 0.5, pageId: 'page-1' }).ok,
    false,
  );
  assert.equal(
    validateMeetingWhiteboardCursor({ x: Number.POSITIVE_INFINITY, y: 0.5, pageId: 'page-1' }).ok,
    false,
  );

  // Missing or unknown pageId
  assert.equal(validateMeetingWhiteboardCursor({ x: 0.5, y: 0.5 }).ok, false);
  assert.equal(validateMeetingWhiteboardCursor({ x: 0.5, y: 0.5, pageId: '   ' }).ok, false);
  assert.equal(
    validateMeetingWhiteboardCursor(
      { x: 0.5, y: 0.5, pageId: 'page-missing' },
      { pages: [{ id: 'page-1' }] },
    ).ok,
    false,
  );
});

test('markup, CSS, and i18n satisfy live cursor overlay and accessibility guardrails', () => {
  const itemsIdx = MEETING_SLIDE_READER_HTML.indexOf('id="meeting-board-items-layer"');
  const cursorsIdx = MEETING_SLIDE_READER_HTML.indexOf('id="meeting-board-cursors-layer"');
  const controlsIdx = MEETING_SLIDE_READER_HTML.indexOf('id="meeting-board-viewport-controls"');
  const toggleIdx = MEETING_SLIDE_READER_HTML.indexOf('id="meeting-board-cursors-toggle"');

  assert.ok(itemsIdx > 0, 'items layer exists');
  assert.ok(cursorsIdx > itemsIdx, 'cursors layer is placed after items layer');
  assert.ok(controlsIdx > cursorsIdx, 'cursors layer is placed before viewport controls');
  assert.ok(toggleIdx > controlsIdx, 'Cursors toggle button is inside viewport controls');

  assert.match(
    MEETING_SLIDE_READER_HTML,
    /<div id="meeting-board-cursors-layer"[^>]*aria-hidden="true"/,
  );
  assert.match(
    MEETING_SLIDE_READER_HTML,
    /<button id="meeting-board-cursors-toggle"[^>]*aria-pressed="true"/,
  );

  const css = `${readFileSync(new URL('../src/hud-meeting-reader.css', import.meta.url), 'utf8')}\n${readFileSync(new URL('../src/meeting-whiteboard-tool.css', import.meta.url), 'utf8')}`;
  assert.match(css, /\.meeting-board-cursors-layer\s*\{[^}]*pointer-events:\s*none;/);
  assert.match(
    css,
    /@media\s*\(prefers-reduced-motion:\s*reduce\)\s*\{[^}]*\.meeting-board-cursor\s*\{[^}]*transition:\s*none;/,
  );

  setLocale('en');
  assert.equal(t('meeting.boardCursors'), 'Cursors');
  setLocale('ko');
  assert.equal(t('meeting.boardCursors'), '커서');
  setLocale('en');
});

test('renderWhiteboardCursorsLayer projects world coordinates, culls off-page/off-screen, flips right-edge labels, and expires idle cursors', () => {
  const { byId, doc } = createFakeMeetingDom({ preset: 'whiteboard-pages-zoom' });
  const layerEl = byId.get('meeting-board-cursors-layer');
  const camera = { centerX: 1.0, centerY: 0.5, zoom: 2 };
  const width = 800;
  const height = 400;
  const nowMs = 10_000;

  // Deterministic theme
  assert.deepEqual(getWhiteboardCursorTheme('peer-maya'), getWhiteboardCursorTheme('peer-maya'));

  const cursors = [
    // In bounds on active page (center of camera -> (400, 200))
    {
      actorId: 'peer-maya',
      actorName: 'Maya',
      x: 1.0,
      y: 0.5,
      pageId: 'page-1',
      updatedAt: nowMs - 100,
    },
    // Near right edge (sx ~ 780) -> should flip label to left
    {
      actorId: 'peer-sora',
      actorName: 'Sora',
      x: 1.24,
      y: 0.5,
      pageId: 'page-1',
      updatedAt: nowMs - 200,
    },
    // Different page -> culled
    {
      actorId: 'peer-other-page',
      actorName: 'Devon',
      x: 1.0,
      y: 0.5,
      pageId: 'page-2',
      updatedAt: nowMs - 50,
    },
    // Off-screen world coordinate -> culled
    {
      actorId: 'peer-offscreen',
      actorName: 'Off',
      x: 3.5,
      y: 0.5,
      pageId: 'page-1',
      updatedAt: nowMs - 50,
    },
    // Expired (>= 2500ms) -> culled
    {
      actorId: 'peer-stale',
      actorName: 'Stale',
      x: 1.0,
      y: 0.5,
      pageId: 'page-1',
      updatedAt: nowMs - 2_500,
    },
  ];

  const count = renderWhiteboardCursorsLayer(layerEl, cursors, {
    camera,
    activePageId: 'page-1',
    width,
    height,
    visible: true,
    nowMs,
    doc,
  });

  assert.equal(count, 2);
  assert.equal(layerEl.children.length, 2);

  const mayaNode = layerEl.children.find((node) => node.dataset.actorId === 'peer-maya');
  const soraNode = layerEl.children.find((node) => node.dataset.actorId === 'peer-sora');
  assert.ok(mayaNode);
  assert.ok(soraNode);

  const [mayaSx, mayaSy] = worldToScreen(1.0, 0.5, camera, width, height);
  assert.equal(mayaSx, 400);
  assert.equal(mayaSy, 200);
  assert.equal(mayaNode.dataset.labelSide, 'right');
  assert.equal(mayaNode.style.transform, 'translate3d(398px, 198px, 0)');
  assert.equal(soraNode.dataset.labelSide, 'left');

  // Hiding locally clears all rendered cursor nodes immediately
  const hiddenCount = renderWhiteboardCursorsLayer(layerEl, cursors, {
    camera,
    activePageId: 'page-1',
    width,
    height,
    visible: false,
    nowMs,
    doc,
  });
  assert.equal(hiddenCount, 0);
  assert.equal(layerEl.children.length, 0);
});

test('server relays cursor_move/cursor_hide to admitted spot peers, excludes sender & blocked peers, keeps drawing rate limit separate, and writes no history', async (ctx) => {
  const { origin } = await startRoomServer(ctx, {
    meetingWhiteboardBurst: 3,
    meetingWhiteboardIntervalMs: 500,
    meetingWhiteboardCursorBurst: 24,
    meetingWhiteboardCursorIntervalMs: 40,
  });
  const alice = await joinRoomClient(ctx, origin, 'Alice');
  const bob = await joinRoomClient(ctx, origin, 'Bob');
  const carol = await joinRoomClient(ctx, origin, 'Carol');

  await teleportToSpot(alice, MEETING_SPOT.id);
  await teleportToSpot(bob, MEETING_SPOT.id);
  // Carol stays at spawn outside the meeting spot

  await delay(80);
  alice.inbox.length = 0;
  bob.inbox.length = 0;
  carol.inbox.length = 0;

  // Rapid cursor burst from Alice (20 moves)
  for (let i = 0; i < 20; i += 1) {
    alice.send({
      type: 'meeting_whiteboard',
      action: 'cursor_move',
      spotId: MEETING_SPOT.id,
      x: 0.1 + i * 0.02,
      y: 0.25,
      pageId: MEETING_WHITEBOARD_DEFAULT_PAGE_ID,
    });
  }

  const firstMove = await bob.nextPacket(
    (msg) => msg.type === 'meeting_whiteboard' && msg.action === 'cursor_move',
    2_000,
  );
  assert.equal(firstMove.spotId, MEETING_SPOT.id);
  assert.equal(firstMove.actorId, alice.id);
  assert.equal(firstMove.actorName, 'Alice');
  assert.equal(firstMove.pageId, MEETING_WHITEBOARD_DEFAULT_PAGE_ID);

  // Sender never receives own cursor echo; out-of-spot Carol never receives cursor relay
  await alice.expectNone(
    (msg) => msg.type === 'meeting_whiteboard' && msg.action === 'cursor_move',
    120,
  );
  await carol.expectNone(
    (msg) => msg.type === 'meeting_whiteboard' && msg.action === 'cursor_move',
    120,
  );

  // Drawing stroke right after 20 cursor moves MUST succeed without rate-limiting
  alice.send({
    type: 'meeting_whiteboard',
    action: 'stroke',
    spotId: MEETING_SPOT.id,
    pageId: MEETING_WHITEBOARD_DEFAULT_PAGE_ID,
    clientStrokeId: 'stroke-after-cursors',
    stroke: {
      tool: 'pen',
      color: '#3ce8c9',
      width: 2.5,
      points: [
        [0.2, 0.2],
        [0.4, 0.4],
      ],
    },
  });
  const strokeMsg = await bob.nextPacket(
    (msg) => msg.type === 'meeting_whiteboard' && msg.action === 'stroke',
    2_000,
  );
  assert.equal(strokeMsg.revision, 1, 'cursor moves did not increment board revision');
  await alice.expectNone(
    (msg) => msg.type === 'meeting_whiteboard' && msg.action === 'rejected',
    120,
  );

  // cursor_hide relays to Bob
  bob.inbox.length = 0;
  alice.send({
    type: 'meeting_whiteboard',
    action: 'cursor_hide',
    spotId: MEETING_SPOT.id,
  });
  const hideMsg = await bob.nextPacket(
    (msg) => msg.type === 'meeting_whiteboard' && msg.action === 'cursor_hide',
    2_000,
  );
  assert.equal(hideMsg.actorId, alice.id);

  // Invalid cursor coordinates / unknown pageId are silently ignored (no relay, no rejection)
  alice.inbox.length = 0;
  bob.inbox.length = 0;
  alice.send({
    type: 'meeting_whiteboard',
    action: 'cursor_move',
    spotId: MEETING_SPOT.id,
    x: 99,
    y: 0.5,
    pageId: 'page-1',
  });
  alice.send({
    type: 'meeting_whiteboard',
    action: 'cursor_move',
    spotId: MEETING_SPOT.id,
    x: 0.5,
    y: 0.5,
    pageId: 'nonexistent-page',
  });
  await bob.expectNone(
    (msg) => msg.type === 'meeting_whiteboard' && msg.action === 'cursor_move',
    120,
  );
  await alice.expectNone(
    (msg) => msg.type === 'meeting_whiteboard' && msg.action === 'rejected',
    120,
  );

  // Blocked peer does not receive cursor relay
  bob.send({ type: 'block_peer', targetId: alice.id, blocked: true });
  await delay(60);
  bob.inbox.length = 0;
  alice.send({
    type: 'meeting_whiteboard',
    action: 'cursor_move',
    spotId: MEETING_SPOT.id,
    x: 0.5,
    y: 0.5,
    pageId: MEETING_WHITEBOARD_DEFAULT_PAGE_ID,
  });
  await bob.expectNone(
    (msg) => msg.type === 'meeting_whiteboard' && msg.action === 'cursor_move',
    150,
  );
});

test('client runtime throttles outbound cursor_move to 50ms, emits cursor_hide on leave/page-switch/close, expires idle cursors, and toggles visibility locally', () => {
  const { byId, doc } = createFakeMeetingDom({ preset: 'whiteboard-pages-zoom' });
  const stageEl = byId.get('meeting-board-stage');
  const canvasEl = byId.get('meeting-board-canvas');
  const cursorsLayerEl = byId.get('meeting-board-cursors-layer');
  const cursorsToggleEl = byId.get('meeting-board-cursors-toggle');

  const rect = { left: 0, top: 0, width: 800, height: 400 };
  stageEl.getBoundingClientRect = () => rect;
  canvasEl.getBoundingClientRect = () => rect;

  let fakeNow = 1_000;
  const timers = new Map();
  let nextTimerId = 1;
  const intervals = new Map();
  let nextIntervalId = 1;
  const sent = [];

  const runtime = createPrivateMeetingRuntime({
    whiteboardToolModule,
    doc,
    getElementById: (id) => byId.get(id) ?? null,
    getActiveZone: () => MEETING_SPOT,
    getSelf: () => ({ id: 'self-1', name: 'Local' }),
    getOthers: () => new Map([['peer-2', { id: 'peer-2', name: 'Maya' }]]),
    getBlockedPeers: () => new Set(),
    getQuietMode: () => false,
    triggerMeetingWhiteboardAction: (spotId, payload) => {
      sent.push({ spotId, ...payload });
      return true;
    },
    spots: [MEETING_SPOT],
    nowFn: () => fakeNow,
    setTimeoutFn: (fn, ms) => {
      const id = nextTimerId++;
      timers.set(id, { fn, runAt: fakeNow + ms });
      return id;
    },
    clearTimeoutFn: (id) => timers.delete(id),
    setIntervalFn: (fn, ms) => {
      const id = nextIntervalId++;
      intervals.set(id, { fn, ms });
      return id;
    },
    clearIntervalFn: (id) => intervals.delete(id),
    requestAnimationFrameFn: null,
    cancelAnimationFrameFn: null,
    t,
    localizeSpot,
  });

  const advanceTime = (ms) => {
    fakeNow += ms;
    for (const [id, entry] of [...timers.entries()]) {
      if (entry.runAt <= fakeNow) {
        timers.delete(id);
        entry.fn();
      }
    }
    for (const entry of [...intervals.values()]) {
      entry.fn();
    }
  };

  runtime.setActiveZone(MEETING_SPOT);
  runtime.controller.setBoardExpanded(true);

  // 1. Outbound 50ms throttle
  stageEl.dispatchEvent({ type: 'pointermove', clientX: 200, clientY: 100 });
  assert.equal(sent.length, 1);
  assert.equal(sent[0].action, 'cursor_move');
  assert.equal(sent[0].pageId, 'page-1');

  // Within 50ms -> coalesced, not sent immediately
  advanceTime(20);
  stageEl.dispatchEvent({ type: 'pointermove', clientX: 400, clientY: 200 });
  assert.equal(sent.length, 1);

  // After 50ms window -> trailing position sent
  advanceTime(35);
  assert.equal(sent.length, 2);
  assert.equal(sent[1].action, 'cursor_move');
  assert.equal(sent[1].x, 0.5);
  assert.equal(sent[1].y, 0.5);

  // 2. pointerleave emits cursor_hide immediately
  stageEl.dispatchEvent({ type: 'pointerleave' });
  assert.equal(sent.length, 3);
  assert.equal(sent[2].action, 'cursor_hide');

  // 3. Board collapse emits cursor_hide
  advanceTime(60);
  stageEl.dispatchEvent({ type: 'pointermove', clientX: 300, clientY: 150 });
  assert.equal(sent[sent.length - 1].action, 'cursor_move');
  runtime.controller.setBoardExpanded(false);
  assert.equal(sent[sent.length - 1].action, 'cursor_hide');

  // Reopen board for page-switch and remote cursor tests
  runtime.controller.setBoardExpanded(true);

  // 3b. Switching whiteboard pages emits cursor_hide immediately
  runtime.applyPacket({
    type: 'meeting_whiteboard',
    action: 'page_add',
    spotId: MEETING_SPOT.id,
    revision: 1,
    activePageId: 'page-1',
    page: { id: 'page-2', title: 'Page 2', strokes: [], items: [] },
  });
  advanceTime(60);
  stageEl.dispatchEvent({ type: 'pointermove', clientX: 250, clientY: 120 });
  assert.equal(sent[sent.length - 1].action, 'cursor_move');
  const pageTabs = byId.get('meeting-board-pages-tabs');
  const page2Tab = pageTabs.children.find((el) => el.dataset?.pageId === 'page-2');
  assert.ok(page2Tab, 'Page 2 tab rendered');
  page2Tab.click();
  assert.equal(sent[sent.length - 1].action, 'cursor_hide');
  // Switch back to Page 1 for remote cursor assertions
  const page1Tab = pageTabs.children.find((el) => el.dataset?.pageId === 'page-1');
  page1Tab?.click();

  // 4. Incoming remote cursor renders in #meeting-board-cursors-layer
  runtime.applyPacket({
    type: 'meeting_whiteboard',
    action: 'cursor_move',
    spotId: MEETING_SPOT.id,
    actorId: 'peer-2',
    actorName: 'Maya',
    x: 0.5,
    y: 0.5,
    pageId: 'page-1',
  });
  assert.equal(cursorsLayerEl.children.length, 1);
  assert.equal(cursorsLayerEl.children[0].dataset.actorId, 'peer-2');

  // 5. Cursors toggle button hides and restores remote cursors immediately
  assert.equal(cursorsToggleEl.getAttribute('aria-pressed'), 'true');
  cursorsToggleEl.click();
  assert.equal(cursorsToggleEl.getAttribute('aria-pressed'), 'false');
  assert.equal(cursorsLayerEl.children.length, 0);

  cursorsToggleEl.click();
  assert.equal(cursorsToggleEl.getAttribute('aria-pressed'), 'true');
  assert.equal(cursorsLayerEl.children.length, 1);

  // 6. Idle expiry after 2500ms removes stale cursor
  advanceTime(MEETING_WHITEBOARD_CURSOR_IDLE_MS);
  assert.equal(cursorsLayerEl.children.length, 0);

  // 7. renderWhiteboardCanvas never draws remote cursors (ephemeral export guardrail)
  const ops = [];
  const exportCanvas = {
    width: 960,
    height: 540,
    getBoundingClientRect: () => ({ width: 960, height: 540 }),
    getContext: () => ({
      clearRect: () => ops.push('clearRect'),
      beginPath: () => ops.push('beginPath'),
      stroke: () => ops.push('stroke'),
      fill: () => ops.push('fill'),
      save: () => {},
      restore: () => {},
    }),
  };
  renderWhiteboardCanvas(exportCanvas, []);
  assert.deepEqual(ops, ['clearRect']);

  runtime.reset();
});
