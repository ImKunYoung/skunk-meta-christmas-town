import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { spots } from '../shared/navigation.js';
import { MEETING_SLIDE_READER_HTML } from '../src/hud-meeting-reader.js';
import { createPrivateMeetingRuntime } from '../src/hud-meeting-runtime.js';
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
    moveTo(x, y) {
      calls.push(['moveTo', x, y]);
    },
    lineTo(x, y) {
      calls.push(['lineTo', x, y]);
    },
    arc(x, y, r) {
      calls.push(['arc', x, y, r]);
    },
    stroke() {
      calls.push(['stroke', this.strokeStyle, this.lineWidth]);
    },
    fill() {
      calls.push(['fill', this.fillStyle]);
    },
    drawImage() {
      calls.push(['drawImage']);
    },
  };
}

function createFakeEl(id = '', tag = 'div', doc = null) {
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
    parentNode: null,
    ownerDocument: doc,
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
      child.parentNode = el;
      children.push(child);
      return child;
    },
    replaceChildren(...nodes) {
      children.splice(0, children.length, ...nodes);
    },
    contains(other) {
      let cur = other;
      while (cur) {
        if (cur === el) return true;
        cur = cur.parentNode;
      }
      return false;
    },
    addEventListener(type, fn) {
      const list = listeners.get(type) ?? [];
      list.push(fn);
      listeners.set(type, list);
    },
    dispatchEvent(event) {
      const list = listeners.get(event.type) ?? [];
      for (const fn of list) fn(event);
    },
    click() {
      if (el.disabled) return;
      this.dispatchEvent({ type: 'click', preventDefault() {} });
    },
    getBoundingClientRect() {
      return this._rect;
    },
    getContext(kind) {
      return kind === '2d' ? ctx : null;
    },
    querySelector() {
      return null;
    },
    querySelectorAll() {
      return [];
    },
    focus() {
      if (el.ownerDocument) el.ownerDocument.activeElement = el;
      this.dispatchEvent({ type: 'focus' });
    },
  };
  return el;
}

function createFakeBoardDom() {
  const byId = new Map();
  const doc = {
    activeElement: null,
    createElement(tag) {
      return createFakeEl('', tag, doc);
    },
    getElementById(id) {
      return byId.get(id) ?? null;
    },
  };
  const register = (id, tag = 'div') => {
    const el = createFakeEl(id, tag, doc);
    byId.set(id, el);
    return el;
  };
  for (const id of [
    'meeting-slide-reader',
    'meeting-slide-toggle',
    'meeting-slide-body',
    'meeting-board-toggle',
    'meeting-board-body',
    'meeting-board-summary',
    'meeting-board-lock-notice',
    'meeting-board-tool-pen',
    'meeting-board-tool-eraser',
    'meeting-board-undo',
    'meeting-board-redo',
    'meeting-board-clear',
    'meeting-board-clear-confirm',
    'meeting-board-clear-confirm-btn',
    'meeting-board-clear-cancel',
    'meeting-board-export',
    'meeting-board-status',
  ]) {
    register(id);
  }
  register('meeting-board-canvas', 'canvas');
  const confirmWrap = byId.get('meeting-board-clear-confirm');
  confirmWrap.hidden = true;
  confirmWrap.appendChild(byId.get('meeting-board-clear-confirm-btn'));
  confirmWrap.appendChild(byId.get('meeting-board-clear-cancel'));
  return { doc, byId, getElementById: (id) => byId.get(id) ?? null };
}

function drawStrokeOnCanvas(canvas, x1 = 48, y1 = 27, x2 = 160, y2 = 110, pointerId = 1) {
  canvas.dispatchEvent({
    type: 'pointerdown',
    button: 0,
    pointerId,
    clientX: x1,
    clientY: y1,
    preventDefault() {},
  });
  canvas.dispatchEvent({
    type: 'pointermove',
    pointerId,
    clientX: x2,
    clientY: y2,
  });
  canvas.dispatchEvent({ type: 'pointerup', pointerId });
}

test('MEETING_SLIDE_READER_HTML and hud-meeting-reader.css define inline clear confirmation and status pill styles', () => {
  const toolbarIdx = MEETING_SLIDE_READER_HTML.indexOf('class="meeting-board-toolbar');
  const confirmIdx = MEETING_SLIDE_READER_HTML.indexOf('id="meeting-board-clear-confirm"');
  const stageIdx = MEETING_SLIDE_READER_HTML.indexOf('id="meeting-board-stage"');
  assert.ok(toolbarIdx > 0 && confirmIdx > toolbarIdx && stageIdx > confirmIdx);
  assert.match(MEETING_SLIDE_READER_HTML, /id="meeting-board-clear"[^>]*meeting-board-clear-btn/);
  assert.match(
    MEETING_SLIDE_READER_HTML,
    /id="meeting-board-clear-confirm-btn"[^>]*meeting-tool-btn-danger/,
  );
  assert.match(MEETING_SLIDE_READER_HTML, /id="meeting-board-clear-cancel"/);

  const css = readFileSync(new URL('../src/hud-meeting-reader.css', import.meta.url), 'utf8');
  assert.match(css, /\.meeting-board-clear-btn:not\(:disabled\)/);
  assert.match(css, /\.meeting-board-clear-confirm\s*\{/);
  assert.match(css, /\.meeting-board-status\[data-state="pending"\]/);
  assert.match(css, /\.meeting-board-status\[data-state="offline"\]/);
  assert.match(css, /\.meeting-board-status\[data-state="rejected"\]/);
});

test('inline clear confirmation protects shared strokes, manages focus, and auto-closes on cancel, Escape, collapse, spot exit, and empty board', () => {
  setLocale('en');
  const consejo = spots.find((s) => s.id === 'meeting-consejo');
  assert.ok(consejo);
  const { doc, byId, getElementById } = createFakeBoardDom();
  const sent = [];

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
    triggerMeetingWhiteboardAction: (spotId, payload) => {
      sent.push({ spotId, ...payload });
      return true;
    },
    spots,
    t,
    localizeSpot,
    getLocaleFn: () => 'en',
  });

  runtime.setActiveZone(consejo);
  byId.get('meeting-board-toggle').click();

  // Seed one committed stroke so Clear is enabled
  runtime.applyPacket({
    type: 'meeting_whiteboard',
    action: 'stroke',
    spotId: consejo.id,
    revision: 1,
    actorId: 'other-1',
    actorName: 'Mateo',
    stroke: {
      id: 'stroke-1',
      tool: 'pen',
      color: '#3ce8c9',
      width: 2.5,
      points: [
        [0.1, 0.1],
        [0.3, 0.3],
      ],
      authorId: 'other-1',
      authorName: 'Mateo',
    },
  });

  const clearBtn = byId.get('meeting-board-clear');
  const confirmWrap = byId.get('meeting-board-clear-confirm');
  const confirmBtn = byId.get('meeting-board-clear-confirm-btn');
  const cancelBtn = byId.get('meeting-board-clear-cancel');

  assert.equal(clearBtn.disabled, false);
  assert.equal(confirmWrap.hidden, true);

  // Clicking Clear opens confirmation without sending clear and moves focus to Cancel
  clearBtn.click();
  assert.equal(sent.length, 0);
  assert.equal(confirmWrap.hidden, false);
  assert.equal(clearBtn.getAttribute('aria-expanded'), 'true');
  assert.equal(doc.activeElement, cancelBtn);

  // Clicking Cancel closes confirmation and returns focus to Clear
  cancelBtn.click();
  assert.equal(sent.length, 0);
  assert.equal(confirmWrap.hidden, true);
  assert.equal(clearBtn.getAttribute('aria-expanded'), 'false');
  assert.equal(doc.activeElement, clearBtn);

  // Pressing Escape closes confirmation and returns focus to Clear
  clearBtn.click();
  assert.equal(confirmWrap.hidden, false);
  assert.equal(runtime.handleEscape(), true);
  assert.equal(confirmWrap.hidden, true);
  assert.equal(doc.activeElement, clearBtn);

  // Collapsing board tab closes confirmation
  clearBtn.click();
  assert.equal(confirmWrap.hidden, false);
  runtime.controller.setBoardExpanded(false);
  assert.equal(confirmWrap.hidden, true);
  runtime.controller.setBoardExpanded(true);
  assert.equal(confirmWrap.hidden, true);

  // Leaving meeting spot closes confirmation
  clearBtn.click();
  assert.equal(confirmWrap.hidden, false);
  runtime.setActiveZone(null);
  assert.equal(confirmWrap.hidden, true);
  runtime.setActiveZone(consejo);
  runtime.controller.setBoardExpanded(true);
  assert.equal(confirmWrap.hidden, true);

  // Board becoming empty via remote clear closes confirmation
  clearBtn.click();
  assert.equal(confirmWrap.hidden, false);
  runtime.applyPacket({
    type: 'meeting_whiteboard',
    action: 'clear',
    spotId: consejo.id,
    revision: 2,
    actorId: 'other-1',
    actorName: 'Mateo',
  });
  assert.equal(confirmWrap.hidden, true);
  assert.equal(clearBtn.disabled, true);

  // Re-seed stroke and confirm clear
  runtime.applyPacket({
    type: 'meeting_whiteboard',
    action: 'stroke',
    spotId: consejo.id,
    revision: 3,
    actorId: 'other-1',
    actorName: 'Mateo',
    stroke: {
      id: 'stroke-2',
      tool: 'pen',
      color: '#fabc45',
      width: 2.5,
      points: [
        [0.2, 0.2],
        [0.4, 0.4],
      ],
      authorId: 'other-1',
      authorName: 'Mateo',
    },
  });
  clearBtn.click();
  assert.equal(confirmWrap.hidden, false);
  confirmBtn.click();
  assert.equal(confirmWrap.hidden, true);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].action, 'clear');
  assert.equal(doc.activeElement, clearBtn);
});

test('pending strokes stay visible on canvas until server ack or targeted rejection and offline state is shown accurately', () => {
  setLocale('en');
  const consejo = spots.find((s) => s.id === 'meeting-consejo');
  assert.ok(consejo);
  const { byId, getElementById } = createFakeBoardDom();
  const sent = [];
  let allowSend = true;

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
    triggerMeetingWhiteboardAction: (spotId, payload) => {
      sent.push({ spotId, ...payload });
      return allowSend;
    },
    spots,
    t,
    localizeSpot,
    getLocaleFn: () => 'en',
  });

  runtime.setActiveZone(consejo);
  byId.get('meeting-board-toggle').click();

  const canvas = byId.get('meeting-board-canvas');
  const statusEl = byId.get('meeting-board-status');

  // Draw first stroke -> stays visible on canvas as pending
  drawStrokeOnCanvas(canvas, 40, 30, 120, 90, 1);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].action, 'stroke');
  assert.equal(typeof sent[0].clientStrokeId, 'string');
  assert.ok(sent[0].clientStrokeId.length > 0);
  assert.equal(statusEl.dataset.state, 'pending');
  assert.equal(statusEl.textContent, 'Syncing 1 stroke…');
  assert.ok(canvas._ctx.calls.some((c) => c[0] === 'stroke'));

  // Draw second stroke while first is still pending
  drawStrokeOnCanvas(canvas, 140, 40, 220, 110, 2);
  assert.equal(sent.length, 2);
  assert.notEqual(sent[0].clientStrokeId, sent[1].clientStrokeId);
  assert.equal(statusEl.dataset.state, 'pending');
  assert.equal(statusEl.textContent, 'Syncing 2 strokes…');

  // Reject ONLY the second stroke -> first remains pending, second removed
  canvas._ctx.calls.length = 0;
  runtime.applyPacket({
    type: 'meeting_whiteboard',
    action: 'rejected',
    spotId: consejo.id,
    reason: 'rate_limited',
    rejectedAction: 'stroke',
    clientStrokeId: sent[1].clientStrokeId,
  });
  // First stroke is still pending and still drawn on canvas
  assert.equal(statusEl.dataset.state, 'pending');
  assert.equal(statusEl.textContent, 'Syncing 1 stroke…');
  assert.equal(canvas._ctx.calls.filter((c) => c[0] === 'stroke').length, 1);

  // Echo first stroke -> pending clears and status becomes Synced
  runtime.applyPacket({
    type: 'meeting_whiteboard',
    action: 'stroke',
    spotId: consejo.id,
    revision: 1,
    actorId: 'self-1',
    actorName: 'Mina',
    clientStrokeId: sent[0].clientStrokeId,
    stroke: {
      id: 'server-stroke-1',
      ...sent[0].stroke,
      authorId: 'self-1',
      authorName: 'Mina',
    },
  });
  assert.equal(statusEl.dataset.state, 'synced');
  assert.equal(statusEl.textContent, 'Shared board · 1 stroke · Synced');

  // Draw third stroke and reject it for each typed reason
  for (const [reason, expectedText] of [
    ['rate_limited', 'Too fast · Stroke not saved'],
    ['locked', 'Locked · Stroke not saved'],
    ['out_of_range', 'Out of range · Stroke not saved'],
    ['invalid', 'Invalid stroke · Not saved'],
  ]) {
    drawStrokeOnCanvas(canvas, 50, 50, 150, 120, 3);
    const lastSent = sent[sent.length - 1];
    assert.equal(statusEl.dataset.state, 'pending');
    canvas._ctx.calls.length = 0;
    runtime.applyPacket({
      type: 'meeting_whiteboard',
      action: 'rejected',
      spotId: consejo.id,
      reason,
      rejectedAction: 'stroke',
      clientStrokeId: lastSent.clientStrokeId,
    });
    assert.equal(statusEl.dataset.state, 'rejected');
    assert.equal(statusEl.textContent, expectedText);
    // Only the cached committed stroke is drawn via drawImage; unaccepted pending stroke was removed
    assert.equal(canvas._ctx.calls.filter((c) => c[0] === 'drawImage').length, 1);
    assert.equal(canvas._ctx.calls.filter((c) => c[0] === 'stroke').length, 0);
  }

  // Drawing while offline -> removes unaccepted pending stroke and displays Offline
  allowSend = false;
  drawStrokeOnCanvas(canvas, 60, 60, 180, 140, 4);
  assert.equal(statusEl.dataset.state, 'offline');
  assert.equal(statusEl.textContent, 'Offline · Changes not synced');
  canvas._ctx.calls.length = 0;
  runtime.controller.syncBoard(consejo.id);
  assert.equal(canvas._ctx.calls.filter((c) => c[0] === 'drawImage').length, 1);
  assert.equal(canvas._ctx.calls.filter((c) => c[0] === 'stroke').length, 0);

  // Korean locale check for all new keys
  setLocale('ko');
  for (const key of [
    'meeting.boardClearBarAria',
    'meeting.boardClearConfirmPrompt',
    'meeting.boardClearConfirm',
    'meeting.boardClearCancel',
    'meeting.boardStatusPendingSingle',
    'meeting.boardStatusPendingCount',
    'meeting.boardStatusOffline',
    'meeting.boardStatusRejectedRateLimited',
    'meeting.boardStatusRejectedLocked',
    'meeting.boardStatusRejectedOutOfRange',
    'meeting.boardStatusRejectedInvalid',
  ]) {
    assert.match(t(key, { count: 2 }), /[가-힣]/, `Expected Hangul for ${key}`);
  }
  setLocale('en');
});

test('server echoes clientStrokeId on accepted strokes and sends targeted rejection packets only to the acting peer', async (tCtx) => {
  const { origin } = await startRoomServer(tCtx, { teleportIntervalMs: 0 });
  const alice = await joinRoomClient(tCtx, origin, 'Alice');
  const bob = await joinRoomClient(tCtx, origin, 'Bob');
  tCtx.after(() => {
    alice.ws.close();
    bob.ws.close();
  });

  // 1. Out of range (before teleporting to meeting-consejo)
  alice.send({
    type: 'meeting_whiteboard',
    action: 'stroke',
    spotId: 'meeting-consejo',
    clientStrokeId: 'cs-oor-1',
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
  const oorRejected = await alice.nextPacket(
    (p) => p.type === 'meeting_whiteboard' && p.action === 'rejected',
  );
  assert.equal(oorRejected.reason, 'out_of_range');
  assert.equal(oorRejected.clientStrokeId, 'cs-oor-1');
  assert.equal(oorRejected.spotId, 'meeting-consejo');

  await teleportToSpot(alice, 'meeting-consejo');
  await teleportToSpot(bob, 'meeting-consejo');
  await delay(50);
  bob.inbox.length = 0;

  // 2. Accepted stroke echoes clientStrokeId
  alice.send({
    type: 'meeting_whiteboard',
    action: 'stroke',
    spotId: 'meeting-consejo',
    clientStrokeId: 'cs-ok-1',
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
  const acceptedEcho = await alice.nextPacket(
    (p) => p.type === 'meeting_whiteboard' && p.action === 'stroke',
  );
  assert.equal(acceptedEcho.clientStrokeId, 'cs-ok-1');
  await bob.nextPacket((p) => p.type === 'meeting_whiteboard' && p.action === 'stroke');

  // 3. Invalid stroke sends targeted invalid rejection only to Alice
  alice.send({
    type: 'meeting_whiteboard',
    action: 'stroke',
    spotId: 'meeting-consejo',
    clientStrokeId: 'cs-bad-1',
    stroke: { tool: 'pen', color: '#000000', width: 2.5, points: [] },
  });
  const invalidRejected = await alice.nextPacket(
    (p) => p.type === 'meeting_whiteboard' && p.action === 'rejected',
  );
  assert.equal(invalidRejected.reason, 'invalid');
  assert.equal(invalidRejected.clientStrokeId, 'cs-bad-1');

  // 4. Presenter lock sends targeted locked rejection only to Alice
  bob.send({ type: 'meeting_slide', action: 'claim', spotId: 'meeting-consejo' });
  await alice.nextPacket('meeting_presenter');
  await bob.nextPacket('meeting_presenter');

  alice.send({
    type: 'meeting_whiteboard',
    action: 'stroke',
    spotId: 'meeting-consejo',
    clientStrokeId: 'cs-lock-1',
    stroke: {
      tool: 'pen',
      color: '#fabc45',
      width: 2.5,
      points: [
        [0.2, 0.2],
        [0.3, 0.3],
      ],
    },
  });
  const lockedRejected = await alice.nextPacket(
    (p) => p.type === 'meeting_whiteboard' && p.action === 'rejected',
  );
  assert.equal(lockedRejected.reason, 'locked');
  assert.equal(lockedRejected.clientStrokeId, 'cs-lock-1');

  bob.send({ type: 'meeting_slide', action: 'release', spotId: 'meeting-consejo' });
  await alice.nextPacket('meeting_presenter');
  await bob.nextPacket('meeting_presenter');

  // 5. Rate limit burst sends targeted rate_limited rejection only to Alice
  alice.inbox.length = 0;
  bob.inbox.length = 0;
  for (let i = 0; i < 12; i += 1) {
    alice.send({
      type: 'meeting_whiteboard',
      action: 'stroke',
      spotId: 'meeting-consejo',
      clientStrokeId: `cs-burst-${i}`,
      stroke: {
        tool: 'pen',
        color: '#3ce8c9',
        width: 2.5,
        points: [
          [0.1, 0.1 + i * 0.02],
          [0.3, 0.1 + i * 0.02],
        ],
      },
    });
  }
  const rateRejected = await alice.nextPacket(
    (p) =>
      p.type === 'meeting_whiteboard' && p.action === 'rejected' && p.reason === 'rate_limited',
  );
  assert.equal(rateRejected.reason, 'rate_limited');
  assert.match(rateRejected.clientStrokeId, /^cs-burst-/);

  await delay(80);
  // Bob must NEVER receive any rejection packet
  assert.equal(
    bob.inbox.some((p) => p.type === 'meeting_whiteboard' && p.action === 'rejected'),
    false,
  );
});
