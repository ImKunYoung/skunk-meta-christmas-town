import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import {
  createEmptyMeetingWhiteboard,
  MEETING_WHITEBOARD_DEFAULT_PAGE_ID,
  MEETING_WHITEBOARD_INTERACTION_TOOLS,
  MEETING_WHITEBOARD_MAX_ITEMS,
  MEETING_WHITEBOARD_MAX_PAGES,
  MEETING_WHITEBOARD_MAX_STROKES,
  MEETING_WHITEBOARD_MAX_ZOOM,
  MEETING_WHITEBOARD_MIN_ZOOM,
  MEETING_WHITEBOARD_PAGE_TITLE_MAX_LENGTH,
  normalizeMeetingWhiteboard,
  normalizeMeetingWhiteboardPageTitle,
  resolveMeetingWhiteboardPage,
} from '../shared/meeting.js';
import { spots } from '../shared/navigation.js';
import { MEETING_SLIDE_READER_HTML } from '../src/hud-meeting-reader.js';
import {
  clampWhiteboardCamera,
  createPrivateMeetingRuntime,
  formatWhiteboardExportFilename,
  screenToWorld,
  worldToScreen,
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
    translate(x, y) {
      calls.push(['translate', x, y]);
    },
    scale(x, y) {
      calls.push(['scale', x, y]);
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
    focus() {
      el.focused = true;
      if (el.ownerDocument) el.ownerDocument.activeElement = el;
    },
    select() {},
    setPointerCapture() {},
    releasePointerCapture() {},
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
    closest() {
      return null;
    },
  };
  return el;
}

function createFakeDom() {
  const byId = new Map();
  const createdCanvases = [];
  const createdAnchors = [];
  const doc = {
    activeElement: null,
    createElement(tag) {
      const el = createFakeEl('', tag);
      el.ownerDocument = doc;
      if (tag === 'canvas') createdCanvases.push(el);
      if (tag === 'a') {
        el.clicked = false;
        el.click = () => {
          el.clicked = true;
        };
        createdAnchors.push(el);
      }
      return el;
    },
    createElementNS(_ns, tag) {
      const el = createFakeEl('', tag);
      el.ownerDocument = doc;
      return el;
    },
  };
  const register = (id, tag = 'div') => {
    const el = createFakeEl(id, tag);
    el.ownerDocument = doc;
    byId.set(id, el);
    return el;
  };
  for (const id of [
    'hud',
    'meeting-slide-reader',
    'meeting-slide-toggle',
    'meeting-slide-body',
    'meeting-board-toggle',
    'meeting-board-body',
    'meeting-board-summary',
    'meeting-board-lock-notice',
    'meeting-board-tool-select',
    'meeting-board-tool-hand',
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
    'meeting-board-pages-bar',
    'meeting-board-pages-tabs',
    'meeting-board-pages-count',
    'meeting-board-page-add',
    'meeting-board-stage',
    'meeting-board-items-layer',
    'meeting-board-zoom-out',
    'meeting-board-zoom-label',
    'meeting-board-zoom-in',
    'meeting-board-fit',
    'meeting-board-follow',
    'meeting-board-status',
  ]) {
    register(
      id,
      id.includes('tool') ||
        id.includes('zoom') ||
        id.includes('add') ||
        id.includes('fit') ||
        id.includes('follow')
        ? 'button'
        : 'div',
    );
  }
  register('meeting-board-canvas', 'canvas');
  register('meeting-board-minimap-canvas', 'canvas');
  return { byId, doc, createdCanvases, createdAnchors };
}

test('shared/meeting.js normalizes multi-page whiteboards, migrates legacy flat boards, and enforces caps', () => {
  assert.equal(MEETING_WHITEBOARD_MAX_PAGES, 6);
  assert.equal(MEETING_WHITEBOARD_PAGE_TITLE_MAX_LENGTH, 32);
  assert.ok(MEETING_WHITEBOARD_INTERACTION_TOOLS.includes('hand'));

  // Empty board starts with Page 1
  const empty = createEmptyMeetingWhiteboard();
  assert.equal(empty.pages.length, 1);
  assert.equal(empty.pages[0].id, MEETING_WHITEBOARD_DEFAULT_PAGE_ID);
  assert.equal(empty.pages[0].title, 'Page 1');
  assert.equal(empty.activePageId, MEETING_WHITEBOARD_DEFAULT_PAGE_ID);

  // Legacy flat board migration
  const migrated = normalizeMeetingWhiteboard({
    strokes: [
      {
        id: 's1',
        tool: 'pen',
        color: '#3ce8c9',
        width: 3,
        points: [
          [0.1, 0.2],
          [0.4, 0.5],
        ],
      },
    ],
    items: [
      {
        id: 'i1',
        type: 'sticky',
        x: 0.2,
        y: 0.2,
        w: 0.18,
        h: 0.16,
        color: '#fabc45',
        text: 'Legacy note',
      },
    ],
    revision: 4,
  });
  assert.equal(migrated.pages.length, 1);
  assert.equal(migrated.activePageId, MEETING_WHITEBOARD_DEFAULT_PAGE_ID);
  assert.equal(migrated.pages[0].strokes.length, 1);
  assert.equal(migrated.pages[0].items.length, 1);
  assert.equal(migrated.strokes.length, 1);
  assert.equal(migrated.items.length, 1);

  // Title trimming, control-char sanitization, and 32-char cap
  assert.equal(normalizeMeetingWhiteboardPageTitle('   ', 2), 'Page 3');
  assert.equal(
    normalizeMeetingWhiteboardPageTitle('  Sprint\u0007  Retro   Notes  ', 0),
    'Sprint Retro Notes',
  );
  const longTitle = 'A'.repeat(60);
  assert.equal(
    normalizeMeetingWhiteboardPageTitle(longTitle, 0).length,
    MEETING_WHITEBOARD_PAGE_TITLE_MAX_LENGTH,
  );

  // Cap at 6 pages and per-page stroke/item caps
  const manyPages = Array.from({ length: 10 }, (_, idx) => ({
    id: `page-${idx + 1}`,
    title: `Board ${idx + 1}`,
    strokes: [],
    items: [],
  }));
  const normalized = normalizeMeetingWhiteboard({
    pages: manyPages,
    activePageId: 'page-9',
  });
  assert.equal(normalized.pages.length, MEETING_WHITEBOARD_MAX_PAGES);
  assert.equal(normalized.activePageId, 'page-1');
  assert.equal(resolveMeetingWhiteboardPage(normalized, 'page-3').title, 'Board 3');
  assert.equal(MEETING_WHITEBOARD_MAX_STROKES, 600);
  assert.equal(MEETING_WHITEBOARD_MAX_ITEMS, 250);
});

test('markup and CSS include Hand tool, multi-page tab strip, viewport controls, and minimap', () => {
  for (const id of [
    'meeting-board-tool-hand',
    'meeting-board-pages-bar',
    'meeting-board-pages-tabs',
    'meeting-board-pages-count',
    'meeting-board-page-add',
    'meeting-board-viewport-controls',
    'meeting-board-zoom-out',
    'meeting-board-zoom-label',
    'meeting-board-zoom-in',
    'meeting-board-fit',
    'meeting-board-follow',
    'meeting-board-minimap',
    'meeting-board-minimap-canvas',
  ]) {
    assert.ok(MEETING_SLIDE_READER_HTML.includes(`id="${id}"`), `Missing #${id} in reader HTML`);
  }
  const css = readFileSync(new URL('../src/hud-meeting-reader.css', import.meta.url), 'utf8');
  assert.match(css, /\.meeting-board-pages-bar/);
  assert.match(css, /\.meeting-board-viewport-controls/);
  assert.match(css, /\.meeting-board-minimap/);
  assert.match(css, /data-tool="hand"/);
  assert.match(css, /data-panning="active"/);
});

test('camera math helpers enforce 25%-400% zoom, world/screen projection, and export filename', () => {
  assert.deepEqual(clampWhiteboardCamera({ zoom: 0.1, centerX: 99, centerY: -99 }), {
    zoom: MEETING_WHITEBOARD_MIN_ZOOM,
    centerX: 5,
    centerY: -4,
  });
  assert.deepEqual(clampWhiteboardCamera({ zoom: 9, centerX: 0.5, centerY: 0.5 }), {
    zoom: MEETING_WHITEBOARD_MAX_ZOOM,
    centerX: 0.5,
    centerY: 0.5,
  });

  // World/screen projection round-trip at 200% zoom
  const cam = { centerX: 0.5, centerY: 0.5, zoom: 2 };
  const [sx, sy] = worldToScreen(0.25, 0.75, cam, 480, 270);
  assert.equal(sx, 0);
  assert.equal(sy, 270);
  assert.deepEqual(screenToWorld(240, 135, cam, 480, 270), [0.5, 0.5]);
  assert.deepEqual(screenToWorld(360, 135, cam, 480, 270), [0.625, 0.5]);

  // Filename sanitization
  assert.equal(
    formatWhiteboardExportFilename('meeting-consejo', 'Retro: Sprint 4 / Q1!'),
    'meeting-board-meeting-consejo-retro-sprint-4-q1.png',
  );
  assert.equal(
    formatWhiteboardExportFilename('meeting-consejo', 'Page 1'),
    'meeting-board-meeting-consejo-page-1.png',
  );
  assert.equal(
    formatWhiteboardExportFilename('meeting-consejo', '   '),
    'meeting-board-meeting-consejo.png',
  );
});

test('server syncs multi-page add/rename/delete/select, caps at 6 pages, isolates per-page undo/redo, and enforces presenter lock', async (tCtx) => {
  const spotId = 'meeting-consejo';
  const roomId = 'retro-pages-room';
  const { origin } = await startRoomServer(tCtx, {
    teleportIntervalMs: 0,
    meetingWhiteboardBurst: 40,
  });
  const alice = await joinRoomClient(tCtx, origin, 'Alice', { roomId });
  const bob = await joinRoomClient(tCtx, origin, 'Bob', { roomId });
  tCtx.after(() => {
    alice.ws.close();
    bob.ws.close();
  });

  await teleportToSpot(alice, spotId);
  await teleportToSpot(bob, spotId);
  await delay(30);

  // Alice draws a stroke on Page 1
  alice.send({
    type: 'meeting_whiteboard',
    spotId,
    action: 'stroke',
    pageId: 'page-1',
    stroke: {
      tool: 'pen',
      color: '#3ce8c9',
      width: 3,
      points: [
        [0.1, 0.1],
        [0.3, 0.3],
      ],
    },
  });
  const strokeP1 = await alice.nextPacket(
    (p) => p.type === 'meeting_whiteboard' && p.action === 'stroke',
  );
  assert.equal(strokeP1.pageId, 'page-1');

  // Alice adds Page 2
  alice.send({ type: 'meeting_whiteboard', spotId, action: 'page_add' });
  const [addedP2] = await Promise.all([
    bob.nextPacket((p) => p.type === 'meeting_whiteboard' && p.action === 'page_add'),
    alice.nextPacket((p) => p.type === 'meeting_whiteboard' && p.action === 'page_add'),
  ]);
  assert.equal(addedP2.page.title, 'Page 2');
  const page2Id = addedP2.page.id;

  // Alice renames Page 2 with control chars and extra spaces
  alice.send({
    type: 'meeting_whiteboard',
    spotId,
    action: 'page_rename',
    pageId: page2Id,
    title: '  Retro\u0007  Actions  ',
  });
  const renamedP2 = await bob.nextPacket(
    (p) => p.type === 'meeting_whiteboard' && p.action === 'page_rename',
  );
  assert.equal(renamedP2.title, 'Retro Actions');

  // Alice adds a sticky item on Page 2
  alice.send({
    type: 'meeting_whiteboard',
    spotId,
    action: 'item_add',
    pageId: page2Id,
    item: {
      type: 'sticky',
      x: 0.2,
      y: 0.2,
      w: 0.18,
      h: 0.16,
      color: '#fabc45',
      text: 'Page 2 note',
    },
  });
  const itemP2 = await alice.nextPacket(
    (p) => p.type === 'meeting_whiteboard' && p.action === 'item_add',
  );
  assert.equal(itemP2.pageId, page2Id);

  // Alice undoes on Page 2 -> only removes Page 2 item; Page 1 stroke remains intact
  alice.send({ type: 'meeting_whiteboard', spotId, action: 'undo', pageId: page2Id });
  const undoP2 = await alice.nextPacket(
    (p) => p.type === 'meeting_whiteboard' && p.action === 'undo',
  );
  assert.equal(undoP2.pageId, page2Id);
  assert.equal(undoP2.itemId, itemP2.item.id);
  assert.equal(undoP2.actorCanUndo, false);
  assert.equal(undoP2.actorCanRedo, true);

  // Another undo on Page 2 does nothing (does NOT touch Page 1!)
  alice.send({ type: 'meeting_whiteboard', spotId, action: 'undo', pageId: page2Id });
  await delay(40);
  // Redo on Page 2 restores the sticky item
  alice.send({ type: 'meeting_whiteboard', spotId, action: 'redo', pageId: page2Id });
  const redoP2 = await alice.nextPacket(
    (p) => p.type === 'meeting_whiteboard' && p.action === 'redo',
  );
  assert.equal(redoP2.pageId, page2Id);
  assert.equal(redoP2.item.id, itemP2.item.id);

  // Late joiner Carol sees welcome metadata (pageCount: 2) and receives full multi-page sync on teleport
  const carol = await joinRoomClient(tCtx, origin, 'Carol', { roomId });
  try {
    const welcomeMeta = carol.welcome.meetingWhiteboards?.[spotId];
    assert.equal(welcomeMeta.pageCount, 2);
    assert.equal(welcomeMeta.strokeCount, 1);
    assert.equal(welcomeMeta.itemCount, 1);
    await teleportToSpot(carol, spotId);
    const syncPacket = await carol.nextPacket(
      (p) => p.type === 'meeting_whiteboard' && p.action === 'sync' && p.spotId === spotId,
    );
    assert.equal(syncPacket.board.pages.length, 2);
    assert.equal(syncPacket.board.pages[0].strokes.length, 1);
    assert.equal(syncPacket.board.pages[1].title, 'Retro Actions');
    assert.equal(syncPacket.board.pages[1].items.length, 1);
  } finally {
    carol.ws.close();
  }

  // Cap at 6 pages: add 4 more (total 6), then 7th is ignored
  const addedPageIds = [page2Id];
  for (let i = 0; i < 4; i += 1) {
    alice.send({ type: 'meeting_whiteboard', spotId, action: 'page_add' });
    const added = await alice.nextPacket(
      (p) => p.type === 'meeting_whiteboard' && p.action === 'page_add',
    );
    addedPageIds.push(added.page.id);
  }
  const check1 = await joinRoomClient(tCtx, origin, 'Check1', { roomId });
  try {
    assert.equal(check1.welcome.meetingWhiteboards[spotId].pageCount, 6);
  } finally {
    check1.ws.close();
  }
  alice.send({ type: 'meeting_whiteboard', spotId, action: 'page_add' });
  await delay(40);

  // Presenter lock: Alice claims presenter; Bob cannot add/rename/delete/select pages
  alice.send({ type: 'meeting_slide', spotId, action: 'claim' });
  await bob.nextPacket((p) => p.type === 'meeting_presenter' && p.presenterId === alice.id);

  bob.send({
    type: 'meeting_whiteboard',
    spotId,
    action: 'page_rename',
    pageId: 'page-1',
    title: 'Hijack',
  });
  bob.send({ type: 'meeting_whiteboard', spotId, action: 'page_delete', pageId: page2Id });
  bob.send({ type: 'meeting_whiteboard', spotId, action: 'page_select', pageId: 'page-1' });
  await delay(40);

  // Alice selects page-1 as presenter -> Bob receives page_select
  alice.send({ type: 'meeting_whiteboard', spotId, action: 'page_select', pageId: 'page-1' });
  const selectPacket = await bob.nextPacket(
    (p) => p.type === 'meeting_whiteboard' && p.action === 'page_select',
  );
  assert.equal(selectPacket.activePageId, 'page-1');

  // Delete all pages except 1 -> deleting the last remaining page is rejected
  assert.equal(addedPageIds.length, 5);
  for (const pid of addedPageIds) {
    alice.send({ type: 'meeting_whiteboard', spotId, action: 'page_delete', pageId: pid });
    await alice.nextPacket((p) => p.type === 'meeting_whiteboard' && p.action === 'page_delete');
  }
  // Attempt to delete last remaining page
  alice.send({ type: 'meeting_whiteboard', spotId, action: 'page_delete', pageId: 'page-1' });
  await delay(40);
  const check3 = await joinRoomClient(tCtx, origin, 'Check3', { roomId });
  try {
    assert.equal(check3.welcome.meetingWhiteboards[spotId].pageCount, 1);
    assert.equal(check3.welcome.meetingWhiteboards[spotId].activePageId, 'page-1');
  } finally {
    check3.ws.close();
  }
});

test('client runtime supports zoom/pan, inverse pointer projection, local vs presenter-locked page tabs, and active-page 960x540 PNG export', () => {
  setLocale('en');
  const zone = spots.find((s) => s.id === 'meeting-consejo');
  const { byId, createdCanvases, createdAnchors } = createFakeDom();
  const sentWhiteboard = [];
  const selfPeer = { id: 'self-1', name: 'Mina' };

  const runtime = createPrivateMeetingRuntime({
    getElementById: (id) => byId.get(id) ?? null,
    getActiveZone: () => zone,
    getSelf: () => selfPeer,
    getIsRoomHost: () => false,
    triggerMeetingWhiteboardAction: (spotId, payload) => {
      sentWhiteboard.push({ spotId, ...payload });
      return true;
    },
    t,
    localizeSpot,
    requestAnimationFrameFn: null,
    cancelAnimationFrameFn: null,
  });

  runtime.setActiveZone(zone);
  runtime.controller.setBoardExpanded(true);

  const canvas = byId.get('meeting-board-canvas');
  const stage = byId.get('meeting-board-stage');
  const zoomIn = byId.get('meeting-board-zoom-in');
  const zoomOut = byId.get('meeting-board-zoom-out');
  const zoomLabel = byId.get('meeting-board-zoom-label');
  const handBtn = byId.get('meeting-board-tool-hand');
  const penBtn = byId.get('meeting-board-tool-pen');
  const stickyBtn = byId.get('meeting-board-tool-sticky');
  const pagesTabs = byId.get('meeting-board-pages-tabs');
  const pagesCount = byId.get('meeting-board-pages-count');
  const pageAddBtn = byId.get('meeting-board-page-add');

  // Default state: 100%, 1 / 6 pages
  assert.equal(zoomLabel.textContent, '100%');
  assert.equal(pagesCount.textContent, '1 / 6 pages');
  assert.equal(pagesTabs.children.length, 1);

  // Zoom in (x1.25 -> 125%, x1.25 -> 156%, x1.25 -> 195%)
  zoomIn.click();
  assert.equal(zoomLabel.textContent, '125%');
  zoomOut.click();
  assert.equal(zoomLabel.textContent, '100%');

  // Hand tool drag pan moves world camera center
  handBtn.click();
  assert.equal(canvas.dataset.tool, 'hand');
  canvas.dispatchEvent({
    type: 'pointerdown',
    button: 0,
    pointerId: 1,
    clientX: 240,
    clientY: 135,
    preventDefault() {},
  });
  canvas.dispatchEvent({
    type: 'pointermove',
    pointerId: 1,
    clientX: 288, // +0.10 of 480 -> centerX shifts by -0.10 -> 0.40
    clientY: 162, // +0.10 of 270 -> centerY shifts by -0.10 -> 0.40
  });
  canvas.dispatchEvent({ type: 'pointerup', pointerId: 1, clientX: 288, clientY: 162 });

  // Draw a stroke while panned to center (0.4, 0.4) at 100% zoom:
  // Screen (240, 135) is center -> world (0.4, 0.4)
  // Screen (288, 162) is +0.10 -> world (0.5, 0.5)
  penBtn.click();
  canvas.dispatchEvent({
    type: 'pointerdown',
    button: 0,
    pointerId: 2,
    clientX: 240,
    clientY: 135,
    preventDefault() {},
  });
  canvas.dispatchEvent({ type: 'pointermove', pointerId: 2, clientX: 288, clientY: 162 });
  canvas.dispatchEvent({ type: 'pointerup', pointerId: 2, clientX: 288, clientY: 162 });
  const strokePackets = sentWhiteboard.filter((p) => p.action === 'stroke');
  assert.equal(strokePackets.length, 1);
  assert.equal(strokePackets[0].pageId, 'page-1');
  assert.deepEqual(strokePackets[0].stroke.points[0], [0.4, 0.4]);
  assert.deepEqual(strokePackets[0].stroke.points[1], [0.5, 0.5]);

  // Keyboard shortcuts on canvas: +, -, 0
  canvas.dispatchEvent({ type: 'keydown', key: '+', preventDefault() {}, stopPropagation() {} });
  assert.equal(zoomLabel.textContent, '125%');
  canvas.dispatchEvent({ type: 'keydown', key: '-', preventDefault() {}, stopPropagation() {} });
  assert.equal(zoomLabel.textContent, '100%');
  canvas.dispatchEvent({ type: 'keydown', key: '+', preventDefault() {}, stopPropagation() {} });
  canvas.dispatchEvent({ type: 'keydown', key: '0', preventDefault() {}, stopPropagation() {} });
  assert.equal(zoomLabel.textContent, '100%');

  // Cursor-anchored Ctrl+wheel zoom on stage
  stage.dispatchEvent({
    type: 'wheel',
    deltaY: -100,
    clientX: 120,
    clientY: 135,
    ctrlKey: true,
    preventDefault() {},
  });
  assert.notEqual(zoomLabel.textContent, '100%');
  canvas.dispatchEvent({ type: 'keydown', key: '0', preventDefault() {}, stopPropagation() {} });
  assert.equal(zoomLabel.textContent, '100%');

  // Multi-page: hydrate 2 pages, test free local switching when unlocked
  runtime.applyPacket({
    type: 'meeting_whiteboard',
    spotId: zone.id,
    action: 'page_add',
    actorId: 'self-1',
    actorName: 'Mina',
    page: { id: 'page-2', title: 'Retro Board' },
    activePageId: 'page-2',
    revision: 2,
  });
  assert.equal(pagesCount.textContent, '2 / 6 pages');
  assert.equal(pagesTabs.children.length, 2);

  // Add a sticky note on Page 2 while zoomed in
  zoomIn.click();
  assert.equal(zoomLabel.textContent, '125%');
  stickyBtn.click();
  canvas.dispatchEvent({
    type: 'pointerdown',
    button: 0,
    pointerId: 3,
    clientX: 240,
    clientY: 135,
    preventDefault() {},
  });
  assert.equal(sentWhiteboard[sentWhiteboard.length - 1].action, 'item_add');
  assert.equal(sentWhiteboard[sentWhiteboard.length - 1].pageId, 'page-2');

  // Export PNG while zoomed exports active page at full 960x540 with page name in filename
  byId.get('meeting-board-export').click();
  assert.equal(createdAnchors.length, 1);
  assert.equal(createdAnchors[0].download, 'meeting-board-meeting-consejo-retro-board.png');
  const exportedCanvas = createdCanvases[createdCanvases.length - 1];
  assert.equal(exportedCanvas.width, 960);
  assert.equal(exportedCanvas.height, 540);
  assert.equal(
    exportedCanvas._ctx.calls.some((c) => c[0] === 'scale'),
    false,
  );

  // Unlocked local tab switch to Page 1 does NOT send page_select
  const beforeSwitchCount = sentWhiteboard.length;
  pagesTabs.children[0].children[0].click();
  assert.equal(sentWhiteboard.length, beforeSwitchCount);
  assert.equal(pagesTabs.children[0].children[0].getAttribute('aria-selected'), 'true');

  // Presenter lock by another user forces viewer to presenter's activePageId ('page-2'), disables + Page,
  // but still allows Hand tool pan and zoom controls!
  runtime.applyPacket({
    type: 'meeting_presenter',
    spotId: zone.id,
    presenterId: 'other-1',
    presenterName: 'Carlos',
  });
  assert.equal(pageAddBtn.disabled, true);
  assert.equal(handBtn.disabled, false);
  assert.equal(zoomIn.disabled, false);
  // Active tab is synced back to server's activePageId (page-2)
  assert.equal(pagesTabs.children[1].children[0].getAttribute('aria-selected'), 'true');

  // Spacebar-hold pan still works when presenter-locked
  canvas.dispatchEvent({
    type: 'keydown',
    key: ' ',
    code: 'Space',
    preventDefault() {},
    stopPropagation() {},
  });
  assert.equal(canvas.dataset.panning, 'ready');
  canvas.dispatchEvent({
    type: 'pointerdown',
    button: 0,
    pointerId: 4,
    clientX: 240,
    clientY: 135,
    preventDefault() {},
  });
  assert.equal(canvas.dataset.panning, 'active');
  canvas.dispatchEvent({ type: 'pointerup', pointerId: 4, clientX: 260, clientY: 145 });
  canvas.dispatchEvent({ type: 'keyup', key: ' ', code: 'Space' });
  assert.equal(canvas.dataset.panning, 'none');
});
