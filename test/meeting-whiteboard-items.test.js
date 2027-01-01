import assert from 'node:assert/strict';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import {
  MEETING_WHITEBOARD_COLORS,
  MEETING_WHITEBOARD_ITEM_TEXT_MAX_LENGTH,
  MEETING_WHITEBOARD_ITEM_TYPES,
  MEETING_WHITEBOARD_MAX_ITEMS,
  normalizeMeetingWhiteboard,
  normalizeMeetingWhiteboardText,
  validateMeetingWhiteboardItem,
  validateMeetingWhiteboardItemPatch,
} from '../shared/meeting.js';
import { spots } from '../shared/navigation.js';
import { MEETING_SLIDE_READER_HTML as BASE_MEETING_SLIDE_READER_HTML } from '../src/hud-meeting-reader.js';

const MEETING_SLIDE_READER_HTML = `${BASE_MEETING_SLIDE_READER_HTML}\n${whiteboardToolModule.MEETING_BOARD_BODY_HTML}`;

import { createPrivateMeetingRuntime } from '../src/hud-meeting-runtime.js';
import { localizeSpot, setLocale, t } from '../src/i18n.js';
import * as whiteboardToolModule from '../src/meeting-whiteboard-tool.js';
import { exportWhiteboardToPngDataUrl } from '../src/meeting-whiteboard-tool.js';
import { createFakeMeetingDom } from './helpers/meeting-dom-harness.js';
import { joinRoomClient, startRoomServer, teleportToSpot } from './helpers/room-ws-harness.js';

test('shared/meeting.js validates structured whiteboard items, sanitizes text, and caps items at 250', () => {
  assert.equal(MEETING_WHITEBOARD_MAX_ITEMS, 250);
  assert.equal(MEETING_WHITEBOARD_ITEM_TEXT_MAX_LENGTH, 160);
  assert.deepEqual(MEETING_WHITEBOARD_ITEM_TYPES, [
    'sticky',
    'text',
    'rect',
    'circle',
    'arrow',
    'image',
  ]);

  // Text sanitization strips control chars and caps at 160
  const dirty = `  Hello\x00\u202e\r\nWorld\x07${'a'.repeat(200)}  `;
  const cleaned = normalizeMeetingWhiteboardText(dirty);
  assert.equal(cleaned.length, 160);
  assert.ok(cleaned.startsWith('Hello\nWorld'));
  assert.ok(!cleaned.includes('\x00'));
  assert.ok(!cleaned.includes('\u202e'));

  // Valid sticky, rect, circle, text, arrow
  const sticky = validateMeetingWhiteboardItem({
    type: 'sticky',
    x: 0.25,
    y: 0.3,
    color: '#FABC45',
    text: 'Retro idea',
  });
  assert.equal(sticky.ok, true);
  assert.equal(sticky.item.color, '#fabc45');
  assert.equal(sticky.item.w, 0.22);
  assert.equal(sticky.item.h, 0.2);

  const arrow = validateMeetingWhiteboardItem({
    type: 'arrow',
    x: 0.2,
    y: 0.5,
    x2: 0.7,
    y2: 0.5,
    color: '#e0e0fe',
    text: 'WebSocket sync',
  });
  assert.equal(arrow.ok, true);
  assert.equal(arrow.item.x2, 0.7);
  assert.equal(arrow.item.text, 'WebSocket sync');

  // Invalid inputs rejected (outside [-4, 5] world space)
  assert.equal(validateMeetingWhiteboardItem({ type: 'polygon', x: 0.2, y: 0.2 }).ok, false);
  assert.equal(
    validateMeetingWhiteboardItem({ type: 'sticky', x: 0.2, y: 0.2, color: '#000000' }).ok,
    false,
  );
  assert.equal(validateMeetingWhiteboardItem({ type: 'rect', x: -4.1, y: 0.2 }).ok, false);
  assert.equal(validateMeetingWhiteboardItem({ type: 'rect', x: 5.1, y: 0.2 }).ok, false);
  assert.equal(
    validateMeetingWhiteboardItem({ type: 'rect', x: 0.2, y: 0.2, w: 0.01, h: 0.1 }).ok,
    false,
  );

  // Patch validation
  const patched = validateMeetingWhiteboardItemPatch({ x: 0.5, text: 'Updated' }, sticky.item);
  assert.equal(patched.ok, true);
  assert.equal(patched.item.x, 0.5);
  assert.equal(patched.item.text, 'Updated');
  assert.equal(patched.item.color, '#fabc45');

  // 250-item cap on normalizeMeetingWhiteboard
  const manyItems = Array.from({ length: 265 }, (_, idx) => ({
    id: `it-${idx}`,
    type: 'sticky',
    x: 0.1,
    y: 0.1,
    color: MEETING_WHITEBOARD_COLORS[idx % 4],
    text: `Note ${idx}`,
  }));
  const normalized = normalizeMeetingWhiteboard({ items: manyItems, revision: 265 });
  assert.equal(normalized.items.length, 250);
  assert.equal(normalized.items[0].id, 'it-15');
  assert.equal(normalized.items[249].id, 'it-264');
});

test('MEETING_SLIDE_READER_HTML includes Select, Sticky, Text, Rect, Circle, Arrow, Add at center, Redo, and items layer', () => {
  for (const id of [
    'meeting-board-tool-select',
    'meeting-board-tool-pen',
    'meeting-board-tool-eraser',
    'meeting-board-tool-sticky',
    'meeting-board-tool-text',
    'meeting-board-tool-rect',
    'meeting-board-tool-circle',
    'meeting-board-tool-arrow',
    'meeting-board-add-center',
    'meeting-board-undo',
    'meeting-board-redo',
    'meeting-board-clear',
    'meeting-board-export',
    'meeting-board-items-layer',
    'meeting-board-hint',
  ]) {
    assert.ok(MEETING_SLIDE_READER_HTML.includes(`id="${id}"`), `Missing #${id}`);
  }
  assert.match(
    MEETING_SLIDE_READER_HTML,
    /id="meeting-board-items-layer"[^>]*role="group"/,
    'Expected #meeting-board-items-layer to declare role="group"',
  );
});

test('server syncs whiteboard items, ownership/host delete, per-user undo/redo across strokes and items, and presenter lock', async (tCtx) => {
  const { origin } = await startRoomServer(tCtx, { teleportIntervalMs: 0 });
  const roomId = 'retro-board-room';
  const host = await joinRoomClient(tCtx, origin, 'Host', { roomId });
  const alice = await joinRoomClient(tCtx, origin, 'Alice', { roomId });
  const bob = await joinRoomClient(tCtx, origin, 'Bob', { roomId });
  tCtx.after(() => {
    host.ws.close();
    alice.ws.close();
    bob.ws.close();
  });

  await teleportToSpot(host, 'meeting-consejo');
  await teleportToSpot(alice, 'meeting-consejo');
  await teleportToSpot(bob, 'meeting-consejo');

  // Alice adds a stroke and a sticky note
  alice.send({
    type: 'meeting_whiteboard',
    action: 'stroke',
    spotId: 'meeting-consejo',
    stroke: {
      tool: 'pen',
      color: '#3ce8c9',
      width: 2.5,
      points: [
        [0.1, 0.1],
        [0.2, 0.2],
      ],
    },
  });
  const strokeEvt = await alice.nextPacket('meeting_whiteboard');
  await bob.nextPacket('meeting_whiteboard');
  await host.nextPacket('meeting_whiteboard');
  assert.equal(strokeEvt.action, 'stroke');
  assert.equal(strokeEvt.actorCanUndo, true);
  assert.equal(strokeEvt.actorCanRedo, false);

  alice.send({
    type: 'meeting_whiteboard',
    action: 'item_add',
    spotId: 'meeting-consejo',
    item: { type: 'sticky', x: 0.15, y: 0.2, color: '#fabc45', text: 'Ship sticky notes' },
  });
  const addEvtAlice = await alice.nextPacket('meeting_whiteboard');
  const addEvtBob = await bob.nextPacket('meeting_whiteboard');
  await host.nextPacket('meeting_whiteboard');
  assert.equal(addEvtAlice.action, 'item_add');
  assert.equal(addEvtBob.item.id, addEvtAlice.item.id);
  assert.equal(addEvtBob.item.text, 'Ship sticky notes');

  // Alice edits text and moves sticky note
  alice.send({
    type: 'meeting_whiteboard',
    action: 'item_update',
    spotId: 'meeting-consejo',
    itemId: addEvtAlice.item.id,
    patch: { x: 0.4, y: 0.35, text: 'Group retro themes' },
  });
  const updateEvt = await bob.nextPacket('meeting_whiteboard');
  await alice.nextPacket('meeting_whiteboard');
  await host.nextPacket('meeting_whiteboard');
  assert.equal(updateEvt.action, 'item_update');
  assert.equal(updateEvt.item.x, 0.4);
  assert.equal(updateEvt.item.text, 'Group retro themes');

  // Bob (non-owner, non-host) cannot delete Alice's item
  bob.send({
    type: 'meeting_whiteboard',
    action: 'item_delete',
    spotId: 'meeting-consejo',
    itemId: addEvtAlice.item.id,
  });
  await delay(80);
  assert.equal(
    alice.inbox.some((p) => p.type === 'meeting_whiteboard' && p.action === 'item_delete'),
    false,
  );

  // Alice undoes her update -> text reverts to 'Ship sticky notes', redo becomes available
  alice.send({ type: 'meeting_whiteboard', action: 'undo', spotId: 'meeting-consejo' });
  const undo1 = await alice.nextPacket('meeting_whiteboard');
  await bob.nextPacket('meeting_whiteboard');
  await host.nextPacket('meeting_whiteboard');
  assert.equal(undo1.action, 'undo');
  assert.equal(undo1.undoKind, 'item_update');
  assert.equal(undo1.item.text, 'Ship sticky notes');
  assert.equal(undo1.actorCanRedo, true);

  // Alice redoes -> text returns to 'Group retro themes'
  alice.send({ type: 'meeting_whiteboard', action: 'redo', spotId: 'meeting-consejo' });
  const redo1 = await alice.nextPacket('meeting_whiteboard');
  await bob.nextPacket('meeting_whiteboard');
  await host.nextPacket('meeting_whiteboard');
  assert.equal(redo1.action, 'redo');
  assert.equal(redo1.redoKind, 'item_update');
  assert.equal(redo1.item.text, 'Group retro themes');
  assert.equal(redo1.actorCanRedo, false);

  // Alice undoes update, then adds a new rect -> redo stack is cleared
  alice.send({ type: 'meeting_whiteboard', action: 'undo', spotId: 'meeting-consejo' });
  await alice.nextPacket('meeting_whiteboard');
  await bob.nextPacket('meeting_whiteboard');
  await host.nextPacket('meeting_whiteboard');

  alice.send({
    type: 'meeting_whiteboard',
    action: 'item_add',
    spotId: 'meeting-consejo',
    item: { type: 'rect', x: 0.6, y: 0.4, color: '#3ce8c9', text: 'Room Sync' },
  });
  const rectAdd = await alice.nextPacket('meeting_whiteboard');
  await bob.nextPacket('meeting_whiteboard');
  await host.nextPacket('meeting_whiteboard');
  assert.equal(rectAdd.actorCanRedo, false);

  // Late joiner sees itemCount in welcome metadata and gets full items via sync on entry
  const carol = await joinRoomClient(tCtx, origin, 'Carol', { roomId });
  tCtx.after(() => carol.ws.close());
  const meta = carol.welcome.meetingWhiteboards['meeting-consejo'];
  assert.equal(meta.items, undefined);
  assert.equal(meta.strokeCount, 1);
  assert.equal(meta.itemCount, 2);

  await teleportToSpot(carol, 'meeting-consejo');
  const carolSync = await carol.nextPacket(
    (p) => p.type === 'meeting_whiteboard' && p.action === 'sync' && p.spotId === 'meeting-consejo',
  );
  assert.equal(carolSync.board.strokes.length, 1);
  assert.equal(carolSync.board.items.length, 2);

  // Host can delete Alice's rect
  host.send({
    type: 'meeting_whiteboard',
    action: 'item_delete',
    spotId: 'meeting-consejo',
    itemId: rectAdd.item.id,
  });
  const hostDel = await alice.nextPacket(
    (p) => p.type === 'meeting_whiteboard' && p.action === 'item_delete',
  );
  assert.equal(hostDel.itemId, rectAdd.item.id);
});

test('client runtime supports keyboard authoring, inline edit, drag-move, arrow nudge, redo, presenter lock, and 960x540 PNG export', () => {
  setLocale('en');
  const consejo = spots.find((s) => s.id === 'meeting-consejo');
  const { doc, win, byId, getElementById } = createFakeMeetingDom({ preset: 'whiteboard-items' });

  const sent = [];
  const announcements = [];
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
    getIsRoomHost: () => false,
    triggerMeetingWhiteboardAction: (spotId, payload) => {
      sent.push({ spotId, ...payload });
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
  });

  runtime.setActiveZone(consejo);
  byId.get('meeting-board-toggle').click();

  // Select Sticky tool and activate Add at center (keyboard flow)
  byId.get('meeting-board-tool-sticky').click();
  assert.equal(byId.get('meeting-board-tool-sticky').getAttribute('aria-pressed'), 'true');
  byId.get('meeting-board-add-center').click();
  assert.equal(sent.length, 1);
  assert.equal(sent[0].action, 'item_add');
  assert.equal(sent[0].item.type, 'sticky');

  // Server echoes item_add -> item is selected and inline editor is focused
  runtime.applyPacket({
    type: 'meeting_whiteboard',
    action: 'item_add',
    spotId: consejo.id,
    revision: 1,
    actorId: 'self-1',
    actorName: 'Mina',
    actorCanUndo: true,
    actorCanRedo: false,
    item: {
      id: 'sticky-1',
      ...sent[0].item,
      authorId: 'self-1',
      authorName: 'Mina',
      createdAt: 1000,
    },
  });
  assert.equal(byId.get('meeting-board-undo').disabled, false);
  assert.equal(byId.get('meeting-board-redo').disabled, true);
  assert.match(byId.get('meeting-board-status').textContent, /1 item/);

  const itemsLayer = byId.get('meeting-board-items-layer');
  assert.equal(itemsLayer.children.length, 1);
  const stickyEl = itemsLayer.children[0];
  const editorEl = stickyEl.children.find((c) => c.tagName === 'TEXTAREA');
  assert.ok(editorEl, 'Expected inline textarea editor to open on newly added sticky');
  assert.equal(editorEl.focused, true);

  // Type text and press Enter to commit
  editorEl.value = 'Add keyboard placement';
  editorEl.dispatchEvent({
    type: 'keydown',
    key: 'Enter',
    shiftKey: false,
    preventDefault() {},
    stopPropagation() {},
  });
  assert.equal(sent.length, 2);
  assert.equal(sent[1].action, 'item_update');
  assert.equal(sent[1].itemId, 'sticky-1');
  assert.equal(sent[1].patch.text, 'Add keyboard placement');

  // Apply server update echo
  runtime.applyPacket({
    type: 'meeting_whiteboard',
    action: 'item_update',
    spotId: consejo.id,
    revision: 2,
    actorId: 'self-1',
    actorName: 'Mina',
    actorCanUndo: true,
    actorCanRedo: false,
    item: {
      id: 'sticky-1',
      ...sent[0].item,
      text: 'Add keyboard placement',
      authorId: 'self-1',
      authorName: 'Mina',
      createdAt: 1000,
    },
  });

  // Nudge with ArrowRight on the sibling item body button
  const updatedStickyEl = itemsLayer.children[0];
  assert.equal(updatedStickyEl.getAttribute('role'), 'group');
  assert.equal(updatedStickyEl.getAttribute('tabindex'), null);
  const updatedStickyBody = updatedStickyEl.children.find(
    (c) => c.className === 'meeting-board-item-body',
  );
  assert.ok(updatedStickyBody, 'Expected native button .meeting-board-item-body inside group');
  assert.equal(updatedStickyBody.tagName, 'BUTTON');
  assert.equal(updatedStickyBody.getAttribute('aria-pressed'), 'true');
  updatedStickyBody.dispatchEvent({
    type: 'keydown',
    key: 'ArrowRight',
    shiftKey: false,
    preventDefault() {},
    stopPropagation() {},
  });
  assert.equal(sent.length, 3);
  assert.equal(sent[2].action, 'item_update');
  assert.ok(sent[2].patch.x > sent[0].item.x);

  // Drag-to-move commits only once on pointerup
  updatedStickyBody.dispatchEvent({
    type: 'pointerdown',
    button: 0,
    clientX: 100,
    clientY: 100,
    stopPropagation() {},
  });
  win.dispatchEvent({ type: 'pointermove', clientX: 148, clientY: 127 });
  win.dispatchEvent({ type: 'pointermove', clientX: 196, clientY: 154 });
  assert.equal(sent.length, 3, 'Drag pointermove must not spam item_update packets');
  win.dispatchEvent({ type: 'pointerup' });
  assert.equal(sent.length, 4);
  assert.equal(sent[3].action, 'item_update');

  // Remote item addition triggers polite screen reader announcement
  runtime.applyPacket({
    type: 'meeting_whiteboard',
    action: 'item_add',
    spotId: consejo.id,
    revision: 3,
    actorId: 'peer-2',
    actorName: 'Leo',
    item: {
      id: 'arrow-1',
      type: 'arrow',
      x: 0.2,
      y: 0.5,
      x2: 0.7,
      y2: 0.5,
      color: '#e0e0fe',
      text: 'WebSocket sync',
      authorId: 'peer-2',
      authorName: 'Leo',
    },
  });
  assert.ok(announcements.some((msg) => msg.includes('Leo')));

  // Undo enables Redo button
  runtime.applyPacket({
    type: 'meeting_whiteboard',
    action: 'undo',
    spotId: consejo.id,
    revision: 4,
    actorId: 'self-1',
    actorName: 'Mina',
    actorCanUndo: false,
    actorCanRedo: true,
    itemId: 'sticky-1',
  });
  assert.equal(byId.get('meeting-board-undo').disabled, true);
  assert.equal(byId.get('meeting-board-redo').disabled, false);

  // Presenter lock by another user disables all editing controls while Export PNG stays enabled
  runtime.applyPacket({
    type: 'meeting_presenter',
    spotId: consejo.id,
    presenterId: 'peer-2',
    presenterName: 'Leo',
  });
  assert.equal(byId.get('meeting-board-tool-sticky').disabled, true);
  assert.equal(byId.get('meeting-board-add-center').disabled, true);
  assert.equal(byId.get('meeting-board-undo').disabled, true);
  assert.equal(byId.get('meeting-board-redo').disabled, true);
  assert.equal(byId.get('meeting-board-export').disabled, false);

  // Export PNG renders at 960x540 with strokes and all structured item types
  doc.createdCanvases.length = 0;
  const pngUrl = exportWhiteboardToPngDataUrl(
    [
      {
        id: 's1',
        tool: 'pen',
        color: '#3ce8c9',
        width: 2.5,
        points: [
          [0.1, 0.1],
          [0.3, 0.2],
        ],
      },
    ],
    doc,
    [
      { id: 'i1', type: 'sticky', x: 0.1, y: 0.2, w: 0.22, h: 0.2, color: '#fabc45', text: 'Note' },
      { id: 'i2', type: 'text', x: 0.4, y: 0.15, w: 0.2, h: 0.08, color: '#e0e0fe', text: 'Label' },
      {
        id: 'i3',
        type: 'rect',
        x: 0.5,
        y: 0.4,
        w: 0.18,
        h: 0.16,
        color: '#3ce8c9',
        text: 'Client',
      },
      {
        id: 'i4',
        type: 'circle',
        x: 0.75,
        y: 0.4,
        w: 0.16,
        h: 0.16,
        color: '#ffb4ab',
        text: 'Room',
      },
      {
        id: 'i5',
        type: 'arrow',
        x: 0.68,
        y: 0.48,
        x2: 0.75,
        y2: 0.48,
        color: '#e0e0fe',
        text: 'Sync',
      },
    ],
  );
  assert.match(pngUrl, /^data:image\/png/);
  assert.equal(doc.createdCanvases[0].width, 960);
  assert.equal(doc.createdCanvases[0].height, 540);
  const bgCalls = doc.createdCanvases[0]._ctx.calls;
  assert.ok(
    bgCalls.some((c) => c[0] === 'drawImage'),
    'Expected strokes composited via drawImage',
  );
  assert.ok(bgCalls.some((c) => c[0] === 'fillText' && c[1] === 'Note'));
  assert.ok(bgCalls.some((c) => c[0] === 'fillText' && c[1] === 'Client'));
  assert.ok(bgCalls.some((c) => c[0] === 'fillText' && c[1] === 'Sync'));
});

test('keyed DOM reconciliation preserves unselected drag preview, first dblclick edit, arrow-key focus, floating Edit/Delete actions, IME composition, and localized aria-labels', () => {
  setLocale('en');
  const consejo = spots.find((s) => s.id === 'meeting-consejo');
  const { doc, win, byId, getElementById } = createFakeMeetingDom({ preset: 'whiteboard-items' });

  const sent = [];
  let locale = 'en';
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
    getIsRoomHost: () => false,
    triggerMeetingWhiteboardAction: (spotId, payload) => {
      sent.push({ spotId, ...payload });
      return true;
    },
    spots,
    t,
    localizeSpot,
    getLocaleFn: () => locale,
  });

  runtime.setActiveZone(consejo);
  byId.get('meeting-board-toggle').click();

  // Populate board with items of all 5 types (colleague's sticky, own text/rect/circle/arrow)
  const initialItems = [
    {
      id: 'peer-sticky',
      type: 'sticky',
      x: 0.12,
      y: 0.2,
      w: 0.22,
      h: 0.2,
      color: '#fabc45',
      text: 'Check audio levels',
      authorId: 'peer-2',
      authorName: 'Héctor',
    },
    {
      id: 'own-text',
      type: 'text',
      x: 0.45,
      y: 0.15,
      w: 0.2,
      h: 0.08,
      color: '#e0e0fe',
      text: 'Start here',
      authorId: 'self-1',
      authorName: 'Mina',
    },
    {
      id: 'own-rect',
      type: 'rect',
      x: 0.5,
      y: 0.45,
      w: 0.18,
      h: 0.16,
      color: '#3ce8c9',
      text: 'Main Plaza',
      authorId: 'self-1',
      authorName: 'Mina',
    },
    {
      id: 'own-circle',
      type: 'circle',
      x: 0.72,
      y: 0.45,
      w: 0.16,
      h: 0.16,
      color: '#ffb4ab',
      text: '',
      authorId: 'self-1',
      authorName: 'Mina',
    },
    {
      id: 'own-arrow',
      type: 'arrow',
      x: 0.35,
      y: 0.5,
      x2: 0.5,
      y2: 0.5,
      color: '#3ce8c9',
      text: 'Flow',
      authorId: 'self-1',
      authorName: 'Mina',
    },
  ];
  runtime.applyPacket({
    type: 'meeting_whiteboard',
    action: 'sync',
    spotId: consejo.id,
    board: {
      revision: 5,
      strokes: [],
      items: initialItems,
    },
  });

  const itemsLayer = byId.get('meeting-board-items-layer');
  const findItemEl = (id) => itemsLayer.children.find((el) => el.dataset?.itemId === id);
  const findItemBody = (id) =>
    findItemEl(id)?.children.find((c) => c.className === 'meeting-board-item-body');

  // 1. Group semantics + localized English aria-labels on sibling .meeting-board-item-body buttons
  assert.equal(findItemEl('peer-sticky').getAttribute('role'), 'group');
  assert.equal(findItemEl('peer-sticky').getAttribute('tabindex'), null);
  assert.equal(findItemBody('peer-sticky').tagName, 'BUTTON');
  assert.equal(findItemBody('peer-sticky').getAttribute('aria-pressed'), 'false');
  assert.equal(
    findItemBody('peer-sticky').getAttribute('aria-label'),
    'Sticky: Check audio levels',
  );
  assert.equal(findItemBody('own-text').getAttribute('aria-label'), 'Text: Start here');
  assert.equal(findItemBody('own-rect').getAttribute('aria-label'), 'Rect: Main Plaza');
  assert.equal(findItemBody('own-circle').getAttribute('aria-label'), 'Circle');
  assert.equal(findItemBody('own-arrow').getAttribute('aria-label'), 'Arrow: Flow');

  // 2. Dragging an UNSELECTED sticky note preserves DOM node identity and updates live position on pointermove
  const peerStickyEl = findItemEl('peer-sticky');
  const peerStickyBody = findItemBody('peer-sticky');
  assert.equal(peerStickyEl.dataset.selected, 'false');
  const origLeft = peerStickyEl.style.left;
  peerStickyBody.dispatchEvent({
    type: 'pointerdown',
    button: 0,
    clientX: 100,
    clientY: 100,
    stopPropagation() {},
  });
  assert.strictEqual(
    findItemEl('peer-sticky'),
    peerStickyEl,
    'Selecting unselected item on pointerdown must keep the same DOM node',
  );
  assert.strictEqual(
    findItemBody('peer-sticky'),
    peerStickyBody,
    'Selecting unselected item on pointerdown must keep the same body button node',
  );
  assert.equal(peerStickyEl.dataset.selected, 'true');
  assert.equal(peerStickyBody.getAttribute('aria-pressed'), 'true');

  win.dispatchEvent({ type: 'pointermove', clientX: 160, clientY: 130 });
  assert.notEqual(
    peerStickyEl.style.left,
    origLeft,
    'Dragging unselected item must update live DOM style.left on pointermove',
  );
  const midLeft = peerStickyEl.style.left;
  win.dispatchEvent({ type: 'pointermove', clientX: 210, clientY: 155 });
  assert.notEqual(
    peerStickyEl.style.left,
    midLeft,
    'Subsequent pointermove must continue updating live DOM style.left',
  );
  assert.equal(sent.length, 0, 'pointermove must not emit item_update before pointerup');
  win.dispatchEvent({ type: 'pointerup' });
  assert.equal(sent.length, 1);
  assert.equal(sent[0].action, 'item_update');
  assert.equal(sent[0].itemId, 'peer-sticky');

  // 3. Colleague's selected item (canDelete === false) shows Edit button only, no Delete button
  const peerActions = peerStickyEl.children.find(
    (c) => c.className === 'meeting-board-item-actions',
  );
  assert.ok(peerActions, 'Expected floating action pill on selected unlocked item');
  const peerEditBtn = peerActions.children.find((c) =>
    c.className.includes('meeting-board-item-edit'),
  );
  const peerDelBtn = peerActions.children.find((c) =>
    c.className.includes('meeting-board-item-delete'),
  );
  assert.ok(peerEditBtn, 'Expected Edit button on selected unlocked colleague item');
  assert.ok(
    peerEditBtn.className.includes('target-min'),
    'Edit button must include .target-min primitive',
  );
  assert.equal(
    peerStickyBody.children.includes(peerActions),
    false,
    'Floating actions must be a sibling of .meeting-board-item-body, not nested inside it',
  );
  assert.equal(peerEditBtn.getAttribute('aria-label'), 'Edit board item');
  assert.equal(peerDelBtn, undefined, 'Non-owner non-host must not see Delete button');

  // Dragging an UNSELECTED arrow updates both handle and SVG line on pointermove
  const arrowEl = findItemEl('own-arrow');
  const arrowBody = findItemBody('own-arrow');
  const svgEl = itemsLayer.children.find((el) => el.tagName === 'SVG');
  const arrowLineEl = svgEl.children.find((el) => el.tagName === 'LINE');
  const origArrowLeft = arrowEl.style.left;
  const origLineX1 = arrowLineEl.getAttribute('x1');
  arrowBody.dispatchEvent({
    type: 'pointerdown',
    button: 0,
    clientX: 200,
    clientY: 135,
    stopPropagation() {},
  });
  assert.strictEqual(findItemEl('own-arrow'), arrowEl);
  win.dispatchEvent({ type: 'pointermove', clientX: 248, clientY: 162 });
  assert.notEqual(arrowEl.style.left, origArrowLeft, 'Arrow handle must move on pointermove');
  assert.notEqual(
    arrowLineEl.getAttribute('x1'),
    origLineX1,
    'Arrow SVG line must move on pointermove',
  );
  win.dispatchEvent({ type: 'pointerup' });
  assert.equal(sent.length, 2);
  assert.equal(sent[1].itemId, 'own-arrow');

  // 4. Double-clicking an UNSELECTED item opens inline textarea on the first double-click
  const rectEl = findItemEl('own-rect');
  const rectBody = findItemBody('own-rect');
  assert.equal(rectEl.dataset.selected, 'false');
  rectBody.dispatchEvent({
    type: 'pointerdown',
    button: 0,
    clientX: 250,
    clientY: 130,
    stopPropagation() {},
  });
  win.dispatchEvent({ type: 'pointerup' });
  assert.strictEqual(findItemEl('own-rect'), rectEl);
  rectBody.dispatchEvent({ type: 'dblclick', stopPropagation() {} });
  const rectEditor = rectEl.children.find((c) => c.tagName === 'TEXTAREA');
  assert.ok(
    rectEditor,
    'Double-clicking unselected item must open inline textarea on the same node',
  );
  assert.equal(rectEditor.focused, true);
  assert.equal(
    rectEl.children.some((c) => c.className === 'meeting-board-item-body'),
    false,
    'Editing item must not render .meeting-board-item-body alongside textarea',
  );

  // 5. Korean/CJK IME Enter composition guard (isComposing and keyCode === 229)
  rectEditor.value = '중앙 광장';
  const sentBeforeIme = sent.length;
  rectEditor.dispatchEvent({
    type: 'keydown',
    key: 'Enter',
    shiftKey: false,
    isComposing: true,
    preventDefault() {},
    stopPropagation() {},
  });
  assert.equal(sent.length, sentBeforeIme, 'Enter with isComposing: true must not commit');
  assert.ok(
    rectEl.children.some((c) => c.tagName === 'TEXTAREA'),
    'Editor must remain open when isComposing is true',
  );

  rectEditor.dispatchEvent({
    type: 'keydown',
    key: 'Enter',
    shiftKey: false,
    isComposing: false,
    keyCode: 229,
    preventDefault() {},
    stopPropagation() {},
  });
  assert.equal(sent.length, sentBeforeIme, 'Enter with keyCode === 229 must not commit');
  assert.ok(
    rectEl.children.some((c) => c.tagName === 'TEXTAREA'),
    'Editor must remain open when keyCode === 229',
  );

  // Normal Enter commits and restores focus to the item element
  rectEditor.dispatchEvent({
    type: 'keydown',
    key: 'Enter',
    shiftKey: false,
    isComposing: false,
    keyCode: 13,
    preventDefault() {},
    stopPropagation() {},
  });
  assert.equal(sent.length, sentBeforeIme + 1);
  assert.equal(sent[sent.length - 1].patch.text, '중앙 광장');
  assert.strictEqual(
    doc.activeElement,
    rectBody,
    'Focus should return to item body button after Enter commit',
  );

  // 6. Own selected item shows both Edit and Delete buttons in floating pill; clicking Edit opens editor
  const rectActions = rectEl.children.find((c) => c.className === 'meeting-board-item-actions');
  assert.ok(rectActions);
  const rectEditBtn = rectActions.children.find((c) =>
    c.className.includes('meeting-board-item-edit'),
  );
  const rectDelBtn = rectActions.children.find((c) =>
    c.className.includes('meeting-board-item-delete'),
  );
  assert.ok(
    rectEditBtn && rectDelBtn,
    'Own selected item must display both Edit and Delete buttons',
  );
  assert.ok(
    rectDelBtn.className.includes('target-min'),
    'Delete button must include .target-min primitive',
  );

  // pointerdown on Edit button must stopPropagation and not start a drag
  let stopped = false;
  rectEditBtn.dispatchEvent({
    type: 'pointerdown',
    button: 0,
    clientX: 250,
    clientY: 130,
    stopPropagation() {
      stopped = true;
    },
  });
  assert.equal(stopped, true, 'Edit button pointerdown must stop propagation');

  // Clicking Edit opens the inline editor
  rectEditBtn.click();
  const editFromBtn = rectEl.children.find((c) => c.tagName === 'TEXTAREA');
  assert.ok(editFromBtn, 'Activating floating Edit button must open inline editor');
  // Pressing Escape cancels editing and returns focus to rectBody
  editFromBtn.dispatchEvent({
    type: 'keydown',
    key: 'Escape',
    preventDefault() {},
    stopPropagation() {},
  });
  assert.strictEqual(doc.activeElement, rectBody);

  // 7. Repeated arrow-key nudges keep document.activeElement on the same DOM node across syncs
  let currentX = 0.5;
  let currentY = 0.45;
  for (const [key, dx, dy] of [
    ['ArrowRight', 0.02, 0],
    ['ArrowDown', 0, 0.02],
    ['ArrowLeft', -0.02, 0],
    ['ArrowUp', 0, -0.02],
  ]) {
    rectBody.dispatchEvent({
      type: 'keydown',
      key,
      shiftKey: false,
      target: rectBody,
      preventDefault() {},
      stopPropagation() {},
    });
    currentX = Math.round((currentX + dx) * 10_000) / 10_000;
    currentY = Math.round((currentY + dy) * 10_000) / 10_000;
    runtime.applyPacket({
      type: 'meeting_whiteboard',
      action: 'item_update',
      spotId: consejo.id,
      revision: 10,
      actorId: 'self-1',
      actorName: 'Mina',
      item: {
        ...initialItems[2],
        x: currentX,
        y: currentY,
        text: '중앙 광장',
      },
    });
    assert.strictEqual(findItemEl('own-rect'), rectEl, `Node must stay alive across ${key} nudge`);
    assert.strictEqual(
      doc.activeElement,
      rectBody,
      `document.activeElement must stay on item body button after ${key} nudge`,
    );
  }

  // 8. Korean localization for item aria-labels and Edit button
  locale = 'ko';
  setLocale('ko');
  runtime.refreshLocale();
  assert.equal(
    findItemBody('peer-sticky').getAttribute('aria-label'),
    '스티키: Check audio levels',
  );
  assert.equal(findItemBody('own-text').getAttribute('aria-label'), '텍스트: Start here');
  assert.equal(findItemBody('own-rect').getAttribute('aria-label'), '사각형: 중앙 광장');
  assert.equal(findItemBody('own-circle').getAttribute('aria-label'), '원');
  assert.equal(findItemBody('own-arrow').getAttribute('aria-label'), '화살표: Flow');
  assert.equal(rectEditBtn.getAttribute('aria-label'), '보드 항목 편집');

  // 9. Presenter lock hides both Edit and Delete buttons
  runtime.applyPacket({
    type: 'meeting_presenter',
    spotId: consejo.id,
    presenterId: 'peer-2',
    presenterName: 'Héctor',
  });
  assert.equal(
    rectEl.children.find((c) => c.className === 'meeting-board-item-actions'),
    undefined,
    'Locked items must not display floating Edit or Delete buttons',
  );
  setLocale('en');
});

test('board item focus handles blur-commit without stealing focus, delete fallback to adjacent item or canvas, and zone-leave fallback', () => {
  setLocale('en');
  const consejo = spots.find((s) => s.id === 'meeting-consejo');
  const { doc, byId, getElementById } = createFakeMeetingDom({ preset: 'whiteboard-items' });

  let worldFocusedCount = 0;
  const sent = [];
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
    getIsRoomHost: () => false,
    triggerMeetingWhiteboardAction: (spotId, payload) => {
      sent.push({ spotId, ...payload });
      return true;
    },
    focusWorld: () => {
      worldFocusedCount += 1;
    },
    spots,
    t,
    localizeSpot,
    getLocaleFn: () => 'en',
  });

  runtime.setActiveZone(consejo);
  byId.get('meeting-board-toggle').click();

  const items = [
    {
      id: 'item-a',
      type: 'sticky',
      x: 0.1,
      y: 0.1,
      w: 0.2,
      h: 0.2,
      color: '#3ce8c9',
      text: 'Alpha',
      authorId: 'self-1',
      authorName: 'Mina',
    },
    {
      id: 'item-b',
      type: 'text',
      x: 0.4,
      y: 0.1,
      w: 0.2,
      h: 0.1,
      color: '#e0e0fe',
      text: 'Beta',
      authorId: 'self-1',
      authorName: 'Mina',
    },
    {
      id: 'item-c',
      type: 'rect',
      x: 0.7,
      y: 0.1,
      w: 0.2,
      h: 0.2,
      color: '#fabc45',
      text: 'Gamma',
      authorId: 'self-1',
      authorName: 'Mina',
    },
  ];
  runtime.applyPacket({
    type: 'meeting_whiteboard',
    action: 'sync',
    spotId: consejo.id,
    board: { revision: 1, strokes: [], items },
  });

  const itemsLayer = byId.get('meeting-board-items-layer');
  const findBody = (id) =>
    itemsLayer.children
      .find((el) => el.dataset?.itemId === id)
      ?.children.find((c) => c.className === 'meeting-board-item-body');

  // 1. Blur-triggered commit does NOT steal focus from an outside toolbar button
  const bodyA = findBody('item-a');
  bodyA.focus();
  bodyA.dispatchEvent({
    type: 'keydown',
    key: 'Enter',
    target: bodyA,
    preventDefault() {},
    stopPropagation() {},
  });
  const editorA = itemsLayer.children
    .find((el) => el.dataset?.itemId === 'item-a')
    ?.children.find((c) => c.tagName === 'TEXTAREA');
  assert.ok(editorA);
  assert.strictEqual(doc.activeElement, editorA);
  editorA.value = 'Alpha edited';
  const exportBtn = byId.get('meeting-board-export');
  exportBtn.focus();
  editorA.dispatchEvent({ type: 'blur' });
  assert.strictEqual(
    doc.activeElement,
    exportBtn,
    'Blur-triggered edit commit must not pull focus away from outside controls',
  );

  // 2. Remote update to another item preserves local focus on item-b
  const bodyB = findBody('item-b');
  bodyB.focus();
  bodyB.dispatchEvent({
    type: 'keydown',
    key: ' ',
    target: bodyB,
    preventDefault() {},
    stopPropagation() {},
  });
  assert.equal(bodyB.getAttribute('aria-pressed'), 'true');
  runtime.applyPacket({
    type: 'meeting_whiteboard',
    action: 'item_update',
    spotId: consejo.id,
    revision: 2,
    actorId: 'peer-2',
    actorName: 'Héctor',
    item: { ...items[0], text: 'Alpha remote' },
  });
  assert.strictEqual(
    doc.activeElement,
    bodyB,
    'Remote update to another item must preserve local focus',
  );

  // 3. Deleting middle item (item-b) falls back to next remaining item (item-c)
  bodyB.dispatchEvent({
    type: 'keydown',
    key: 'Delete',
    target: bodyB,
    preventDefault() {},
    stopPropagation() {},
  });
  runtime.applyPacket({
    type: 'meeting_whiteboard',
    action: 'item_delete',
    spotId: consejo.id,
    revision: 3,
    actorId: 'self-1',
    actorName: 'Mina',
    itemId: 'item-b',
  });
  assert.strictEqual(
    doc.activeElement,
    findBody('item-c'),
    'Deleting middle item should move focus to the next remaining item',
  );

  // 4. Deleting last item (item-c) falls back to previous remaining item (item-a)
  const bodyC = findBody('item-c');
  bodyC.dispatchEvent({
    type: 'keydown',
    key: 'Backspace',
    target: bodyC,
    preventDefault() {},
    stopPropagation() {},
  });
  runtime.applyPacket({
    type: 'meeting_whiteboard',
    action: 'item_delete',
    spotId: consejo.id,
    revision: 4,
    actorId: 'self-1',
    actorName: 'Mina',
    itemId: 'item-c',
  });
  assert.strictEqual(
    doc.activeElement,
    findBody('item-a'),
    'Deleting trailing item should move focus to the previous remaining item',
  );

  // 5. Deleting final remaining item (item-a) falls back to #meeting-board-canvas
  const bodyAFinal = findBody('item-a');
  bodyAFinal.dispatchEvent({
    type: 'keydown',
    key: 'Delete',
    target: bodyAFinal,
    preventDefault() {},
    stopPropagation() {},
  });
  runtime.applyPacket({
    type: 'meeting_whiteboard',
    action: 'item_delete',
    spotId: consejo.id,
    revision: 5,
    actorId: 'self-1',
    actorName: 'Mina',
    itemId: 'item-a',
  });
  assert.strictEqual(
    doc.activeElement,
    byId.get('meeting-board-canvas'),
    'Deleting the last board item should move focus to #meeting-board-canvas',
  );

  // 6. Leaving the zone (renderBoard(null)) while focused on a board item moves focus to #meeting-board-toggle
  runtime.applyPacket({
    type: 'meeting_whiteboard',
    action: 'sync',
    spotId: consejo.id,
    board: { revision: 6, strokes: [], items: [items[0]] },
  });
  const rejoinedBody = findBody('item-a');
  rejoinedBody.focus();
  assert.strictEqual(doc.activeElement, rejoinedBody);
  runtime.setActiveZone(null);
  assert.ok(
    doc.activeElement === byId.get('meeting-board-toggle') || worldFocusedCount > 0,
    'Clearing the board on zone exit while focused on an item should move focus to boardToggleEl or focusWorld',
  );
});
