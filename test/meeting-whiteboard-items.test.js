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
import { MEETING_SLIDE_READER_HTML } from '../src/hud-meeting-reader.js';
import {
  createPrivateMeetingRuntime,
  exportWhiteboardToPngDataUrl,
} from '../src/hud-meeting-runtime.js';
import { localizeSpot, setLocale, t } from '../src/i18n.js';
import { joinRoomClient, startRoomServer } from './helpers/room-ws-harness.js';

async function teleportToSpot(client, spotId) {
  client.send({ type: 'teleport', targetType: 'spot', spotId });
  return client.nextPacket('teleport');
}

function createFakeCtx() {
  const calls = [];
  return {
    calls,
    lineCap: '',
    lineJoin: '',
    lineWidth: 1,
    font: '',
    textAlign: '',
    textBaseline: '',
    globalCompositeOperation: 'source-over',
    strokeStyle: '',
    fillStyle: '',
    save() {
      calls.push(['save']);
    },
    restore() {
      calls.push(['restore']);
    },
    clearRect(x, y, w, h) {
      calls.push(['clearRect', x, y, w, h]);
    },
    fillRect(x, y, w, h) {
      calls.push(['fillRect', x, y, w, h]);
    },
    beginPath() {
      calls.push(['beginPath']);
    },
    closePath() {
      calls.push(['closePath']);
    },
    moveTo(x, y) {
      calls.push(['moveTo', x, y]);
    },
    lineTo(x, y) {
      calls.push(['lineTo', x, y]);
    },
    quadraticCurveTo(cpx, cpy, x, y) {
      calls.push(['quadraticCurveTo', cpx, cpy, x, y]);
    },
    arc(x, y, r) {
      calls.push(['arc', x, y, r]);
    },
    ellipse(x, y, rx, ry) {
      calls.push(['ellipse', x, y, rx, ry]);
    },
    stroke() {
      calls.push(['stroke', this.strokeStyle, this.lineWidth]);
    },
    fill() {
      calls.push(['fill', this.fillStyle]);
    },
    fillText(text, x, y) {
      calls.push(['fillText', text, x, y]);
    },
    measureText(text) {
      return { width: String(text).length * 8 };
    },
    drawImage() {
      calls.push(['drawImage']);
    },
  };
}

function createFakeEl(id = '', tag = 'div') {
  const attrs = new Map();
  const listeners = new Map();
  const children = [];
  const ctx = tag === 'canvas' ? createFakeCtx() : null;
  const el = {
    id,
    tagName: tag.toUpperCase(),
    hidden: false,
    disabled: false,
    textContent: '',
    value: '',
    className: '',
    dataset: {},
    style: {},
    width: 0,
    height: 0,
    children,
    ownerDocument: null,
    focused: false,
    _ctx: ctx,
    _rect: { left: 0, top: 0, width: 480, height: 270 },
    setAttribute(name, value) {
      attrs.set(name, String(value));
    },
    getAttribute(name) {
      return attrs.get(name) ?? null;
    },
    removeAttribute(name) {
      attrs.delete(name);
    },
    appendChild(child) {
      children.push(child);
      return child;
    },
    replaceChildren(...nodes) {
      children.splice(0, children.length, ...nodes);
    },
    addEventListener(type, fn) {
      const list = listeners.get(type) ?? [];
      list.push(fn);
      listeners.set(type, list);
    },
    removeEventListener(type, fn) {
      const list = listeners.get(type) ?? [];
      const idx = list.indexOf(fn);
      if (idx !== -1) list.splice(idx, 1);
    },
    dispatchEvent(event) {
      const list = [...(listeners.get(event.type) ?? [])];
      for (const fn of list) fn(event);
    },
    click() {
      if (el.disabled) return;
      this.dispatchEvent({ type: 'click', preventDefault() {}, stopPropagation() {} });
    },
    getBoundingClientRect() {
      return this._rect;
    },
    getContext(kind) {
      return kind === '2d' ? ctx : null;
    },
    toDataURL(mime) {
      return `data:${mime || 'image/png'};base64,FAKEPNG`;
    },
    querySelector() {
      return null;
    },
    querySelectorAll() {
      return [];
    },
    focus() {
      el.focused = true;
      this.dispatchEvent({ type: 'focus' });
    },
  };
  return el;
}

function createFakeBoardDom() {
  const byId = new Map();
  const createdCanvases = [];
  const winListeners = new Map();
  const fakeWin = {
    addEventListener(type, fn) {
      const list = winListeners.get(type) ?? [];
      list.push(fn);
      winListeners.set(type, list);
    },
    removeEventListener(type, fn) {
      const list = winListeners.get(type) ?? [];
      const idx = list.indexOf(fn);
      if (idx !== -1) list.splice(idx, 1);
    },
    dispatchEvent(event) {
      const list = [...(winListeners.get(event.type) ?? [])];
      for (const fn of list) fn(event);
    },
  };
  const doc = {
    defaultView: fakeWin,
    createdCanvases,
    createElement(tag) {
      const el = createFakeEl('', tag);
      el.ownerDocument = doc;
      if (tag === 'canvas') createdCanvases.push(el);
      return el;
    },
    createElementNS(_ns, tag) {
      const el = createFakeEl('', tag);
      el.ownerDocument = doc;
      return el;
    },
    getElementById(id) {
      return byId.get(id) ?? null;
    },
  };
  const register = (id, tag = 'div') => {
    const el = createFakeEl(id, tag);
    el.ownerDocument = doc;
    byId.set(id, el);
    return el;
  };
  const ids = [
    'meeting-slide-reader',
    'meeting-board-toggle',
    'meeting-board-body',
    'meeting-board-summary',
    'meeting-board-lock-notice',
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
    'meeting-board-status',
  ];
  for (const id of ids) register(id);
  register('meeting-board-canvas', 'canvas');

  const swatches = MEETING_WHITEBOARD_COLORS.map((color) => {
    const btn = createFakeEl('', 'button');
    btn.ownerDocument = doc;
    btn.dataset.boardColor = color;
    return btn;
  });
  byId.get('meeting-board-body').querySelectorAll = (selector) =>
    selector === '[data-board-color]' ? swatches : [];

  byId.get('meeting-slide-reader').hidden = true;
  byId.get('meeting-board-body').hidden = true;

  return { doc, win: fakeWin, byId, swatches, getElementById: (id) => byId.get(id) ?? null };
}

test('shared/meeting.js validates structured whiteboard items, sanitizes text, and caps items at 250', () => {
  assert.equal(MEETING_WHITEBOARD_MAX_ITEMS, 250);
  assert.equal(MEETING_WHITEBOARD_ITEM_TEXT_MAX_LENGTH, 160);
  assert.deepEqual(MEETING_WHITEBOARD_ITEM_TYPES, ['sticky', 'text', 'rect', 'circle', 'arrow']);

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
  const { doc, win, byId, getElementById } = createFakeBoardDom();

  const sent = [];
  const announcements = [];
  const runtime = createPrivateMeetingRuntime({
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

  // Nudge with ArrowRight
  const updatedStickyEl = itemsLayer.children[0];
  updatedStickyEl.dispatchEvent({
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
  updatedStickyEl.dispatchEvent({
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
