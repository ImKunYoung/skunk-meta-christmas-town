import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import vm from 'node:vm';
import { Group } from 'three';
import WebSocket from 'ws';
import { createCityServer } from '../server/index.js';
import { hashPasscode } from '../server/room.js';
import { createCharacterSystem } from '../src/character.js';
import { setLocale, t } from '../src/i18n.js';
import { MESSAGES_EN_HUD } from '../src/i18n-en-hud.js';
import { MESSAGES_KO_HUD } from '../src/i18n-ko-hud.js';
import {
  bindVisitorControlHandlers,
  createVisitorCardElement,
  syncHostBadge,
  syncVisitorHostActions,
  updateVisitorRowVoice,
} from '../src/visitor-card.js';

const HANGUL = /[가-힣]/;

async function startTestServer(options = {}) {
  const { http, stop } = createCityServer(null, {
    maxConnectionsPerIp: 32,
    maxPlayersPerIp: 32,
    joinRateBurst: 64,
    joinRateIntervalMs: 500,
    ...options,
  });
  http.listen(0, '127.0.0.1');
  await once(http, 'listening');
  const { port } = http.address();
  return {
    origin: `http://127.0.0.1:${port}`,
    wsOrigin: `ws://127.0.0.1:${port}`,
    stop,
  };
}

function connectClient(wsOrigin, origin, roomId = 'main') {
  const url =
    roomId && roomId !== 'main'
      ? `${wsOrigin}/room?room=${encodeURIComponent(roomId)}`
      : `${wsOrigin}/room`;
  const ws = new WebSocket(url, { headers: { origin } });
  const queue = [];
  const waiters = [];

  ws.on('message', (data, binary) => {
    if (binary) return;
    const packet = JSON.parse(data.toString('utf8'));
    const waiterIdx = waiters.findIndex((w) => w.predicate(packet));
    if (waiterIdx !== -1) {
      const [waiter] = waiters.splice(waiterIdx, 1);
      waiter.resolve(packet);
    } else {
      queue.push(packet);
    }
  });

  function nextPacket(predicate = () => true, timeoutMs = 4000) {
    return new Promise((resolve, reject) => {
      const idx = queue.findIndex(predicate);
      if (idx !== -1) {
        resolve(queue.splice(idx, 1)[0]);
        return;
      }
      const waiter = {
        predicate,
        resolve(packet) {
          clearTimeout(timer);
          resolve(packet);
        },
      };
      const timer = setTimeout(() => {
        const waiterIdx = waiters.indexOf(waiter);
        if (waiterIdx !== -1) waiters.splice(waiterIdx, 1);
        reject(new Error('Timed out waiting for WebSocket packet'));
      }, timeoutMs);
      waiters.push(waiter);
    });
  }

  function expectNoPacket(predicate, waitMs = 120) {
    return new Promise((resolve, reject) => {
      const idx = queue.findIndex(predicate);
      if (idx !== -1) {
        reject(new Error(`Unexpected packet received: ${JSON.stringify(queue[idx])}`));
        return;
      }
      const waiter = {
        predicate,
        resolve(packet) {
          clearTimeout(timer);
          reject(new Error(`Unexpected packet received: ${JSON.stringify(packet)}`));
        },
      };
      const timer = setTimeout(() => {
        const waiterIdx = waiters.indexOf(waiter);
        if (waiterIdx !== -1) waiters.splice(waiterIdx, 1);
        resolve();
      }, waitMs);
      waiters.push(waiter);
    });
  }

  return {
    ws,
    async ready() {
      if (ws.readyState !== WebSocket.OPEN) {
        await once(ws, 'open');
      }
    },
    send(payload) {
      ws.send(JSON.stringify(payload));
    },
    nextPacket,
    expectNoPacket,
    async close(sendLeave = false) {
      if (ws.readyState === WebSocket.OPEN) {
        if (sendLeave) ws.send(JSON.stringify({ type: 'leave' }));
        const closed = once(ws, 'close');
        ws.close();
        await closed;
      }
    },
  };
}

function createDeferred() {
  let resolve;
  const promise = new Promise((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

function createMockDom() {
  const doc = {
    body: null,
    activeElement: null,
    contains(node) {
      return Boolean(node && node.isConnected !== false);
    },
    createElement(tag) {
      return makeEl(tag);
    },
    createElementNS(_ns, tag) {
      return makeEl(tag);
    },
  };

  function makeEl(tagName, id = '') {
    const attrs = new Map();
    const children = [];
    const listeners = new Map();
    const classes = new Set();
    const el = {
      tagName: String(tagName).toUpperCase(),
      id,
      type: '',
      className: '',
      _textContent: '',
      get textContent() {
        if (children.length === 0) return this._textContent;
        return children.map((child) => child.textContent).join('');
      },
      set textContent(value) {
        this._textContent = String(value ?? '');
        children.length = 0;
      },
      title: '',
      hidden: false,
      disabled: false,
      tabIndex: 0,
      isConnected: true,
      inert: false,
      parentElement: null,
      ownerDocument: doc,
      dataset: {},
      children,
      style: {
        setProperty() {},
        getPropertyValue() {
          return '';
        },
      },
      classList: {
        add: (...c) => {
          for (const item of c) classes.add(item);
        },
        remove: (...c) => {
          for (const item of c) classes.delete(item);
        },
        toggle: (c, force) => {
          if (force === undefined) {
            if (classes.has(c)) classes.delete(c);
            else classes.add(c);
          } else if (force) classes.add(c);
          else classes.delete(c);
        },
        contains: (c) => classes.has(c),
      },
      setAttribute(name, value) {
        attrs.set(name, String(value));
      },
      getAttribute(name) {
        return attrs.has(name) ? attrs.get(name) : null;
      },
      removeAttribute(name) {
        attrs.delete(name);
      },
      replaceChildren(...nodes) {
        el._textContent = '';
        children.length = 0;
        el.append(...nodes);
      },
      append(...nodes) {
        for (const node of nodes) {
          if (!node) continue;
          node.parentElement = el;
          children.push(node);
        }
      },
      remove() {
        el.parentElement = null;
      },
      contains(node) {
        if (!node) return false;
        if (node === el) return true;
        return children.some((child) => child.contains?.(node));
      },
      querySelector(selector) {
        if (!selector.startsWith('.')) return null;
        const cls = selector.slice(1);
        for (const child of children) {
          const list = String(child.className || '').split(/\s+/);
          if (list.includes(cls) || child.classList?.contains?.(cls)) return child;
          const nested = child.querySelector?.(selector);
          if (nested) return nested;
        }
        return null;
      },
      addEventListener(type, fn) {
        if (!listeners.has(type)) listeners.set(type, []);
        listeners.get(type).push(fn);
      },
      dispatchEvent(event) {
        for (const fn of listeners.get(event.type) ?? []) {
          fn(event);
        }
      },
      click() {
        if (el.disabled) return;
        for (const fn of listeners.get('click') ?? []) {
          fn({ target: el, currentTarget: el, preventDefault() {} });
        }
      },
      focus() {
        doc.activeElement = el;
      },
    };
    return el;
  }

  doc.body = makeEl('body', 'body');
  doc.activeElement = doc.body;
  return { doc, makeEl };
}

test('transfer_host transfers custom room hostId, broadcasts room_settings, sends confirmation, and moves permissions immediately', async (t) => {
  const srv = await startTestServer();
  t.after(() => srv.stop());

  const host = connectClient(srv.wsOrigin, srv.origin, 'handoff-hall');
  const colleague = connectClient(srv.wsOrigin, srv.origin, 'handoff-hall');
  const observer = connectClient(srv.wsOrigin, srv.origin, 'handoff-hall');
  t.after(() => Promise.all([host.close(true), colleague.close(true), observer.close(true)]));

  await Promise.all([host.ready(), colleague.ready(), observer.ready()]);

  host.send({ type: 'join', name: 'Elena' });
  const hostWelcome = await host.nextPacket((p) => p.type === 'welcome');
  assert.equal(hostWelcome.roomSettings.isHost, true);
  assert.equal(hostWelcome.roomSettings.hostId, hostWelcome.self.id);

  colleague.send({ type: 'join', name: 'Mateo' });
  const colleagueWelcome = await colleague.nextPacket((p) => p.type === 'welcome');
  assert.equal(colleagueWelcome.roomSettings.isHost, false);
  assert.equal(colleagueWelcome.roomSettings.hostId, hostWelcome.self.id);

  observer.send({ type: 'join', name: 'Sofia' });
  const observerWelcome = await observer.nextPacket((p) => p.type === 'welcome');
  assert.equal(observerWelcome.roomSettings.isHost, false);
  assert.equal(observerWelcome.roomSettings.hostId, hostWelcome.self.id);

  // Valid transfer from Elena to Mateo
  host.send({ type: 'transfer_host', targetId: colleagueWelcome.self.id });

  const [hostUpdate, colleagueUpdate, observerUpdate, modResult] = await Promise.all([
    host.nextPacket((p) => p.type === 'room_settings'),
    colleague.nextPacket((p) => p.type === 'room_settings'),
    observer.nextPacket((p) => p.type === 'room_settings'),
    host.nextPacket((p) => p.type === 'host_moderation_result'),
  ]);

  assert.equal(hostUpdate.roomSettings.isHost, false);
  assert.equal(hostUpdate.roomSettings.hostId, colleagueWelcome.self.id);
  assert.equal(colleagueUpdate.roomSettings.isHost, true);
  assert.equal(colleagueUpdate.roomSettings.hostId, colleagueWelcome.self.id);
  assert.equal(observerUpdate.roomSettings.isHost, false);
  assert.equal(observerUpdate.roomSettings.hostId, colleagueWelcome.self.id);

  const expectedTransfer = {
    fromId: hostWelcome.self.id,
    fromName: 'Elena',
    toId: colleagueWelcome.self.id,
    toName: 'Mateo',
  };
  assert.deepEqual(hostUpdate.hostTransfer, expectedTransfer);
  assert.deepEqual(colleagueUpdate.hostTransfer, expectedTransfer);
  assert.deepEqual(observerUpdate.hostTransfer, expectedTransfer);

  assert.deepEqual(modResult, {
    type: 'host_moderation_result',
    action: 'transfer_host',
    targetId: colleagueWelcome.self.id,
    targetName: 'Mateo',
  });

  // Previous host loses room_settings authority immediately
  host.send({ type: 'room_settings', locked: true });
  await colleague.expectNoPacket((p) => p.type === 'room_settings');

  // New host immediately gains room_settings authority
  colleague.send({ type: 'room_settings', locked: true });
  const lockedBroadcast = await observer.nextPacket((p) => p.type === 'room_settings');
  assert.equal(lockedBroadcast.roomSettings.locked, true);
  assert.equal(lockedBroadcast.roomSettings.hostId, colleagueWelcome.self.id);
});

test('transfer_host rejects non-hosts, self-transfer, unknown targets, and public/overflow rooms without mutating state', async (t) => {
  const srv = await startTestServer();
  t.after(() => srv.stop());

  // Public and auto-overflow rooms always report hostId: null
  const mainA = connectClient(srv.wsOrigin, srv.origin, 'main');
  const mainB = connectClient(srv.wsOrigin, srv.origin, 'main');
  const overflowA = connectClient(srv.wsOrigin, srv.origin, 'main-2');
  t.after(() => Promise.all([mainA.close(true), mainB.close(true), overflowA.close(true)]));
  await Promise.all([mainA.ready(), mainB.ready(), overflowA.ready()]);

  mainA.send({ type: 'join', name: 'PubA' });
  const mainAWelcome = await mainA.nextPacket((p) => p.type === 'welcome');
  mainB.send({ type: 'join', name: 'PubB' });
  const mainBWelcome = await mainB.nextPacket((p) => p.type === 'welcome');
  overflowA.send({ type: 'join', name: 'OverA' });
  const overflowWelcome = await overflowA.nextPacket((p) => p.type === 'welcome');

  assert.equal(mainAWelcome.roomSettings.hostId, null);
  assert.equal(mainBWelcome.roomSettings.hostId, null);
  assert.equal(overflowWelcome.roomSettings.hostId, null);

  mainA.send({ type: 'transfer_host', targetId: mainBWelcome.self.id });
  await mainB.expectNoPacket((p) => p.type === 'room_settings');

  // Custom room invalid transfer attempts
  const host = connectClient(srv.wsOrigin, srv.origin, 'guard-hall');
  const guest = connectClient(srv.wsOrigin, srv.origin, 'guard-hall');
  t.after(() => Promise.all([host.close(true), guest.close(true)]));
  await Promise.all([host.ready(), guest.ready()]);

  host.send({ type: 'join', name: 'Host' });
  const hostWelcome = await host.nextPacket((p) => p.type === 'welcome');
  guest.send({ type: 'join', name: 'Guest' });
  const guestWelcome = await guest.nextPacket((p) => p.type === 'welcome');

  // Non-host transfer attempt
  guest.send({ type: 'transfer_host', targetId: guestWelcome.self.id });
  guest.send({ type: 'transfer_host', targetId: hostWelcome.self.id });
  // Host self-transfer attempt
  host.send({ type: 'transfer_host', targetId: hostWelcome.self.id });
  // Host unknown/offline target attempt
  host.send({ type: 'transfer_host', targetId: 'offline-peer-999' });

  await Promise.all([
    host.expectNoPacket((p) => p.type === 'room_settings'),
    guest.expectNoPacket((p) => p.type === 'room_settings'),
    host.expectNoPacket((p) => p.type === 'host_moderation_result'),
  ]);
});

test('in-flight async passcode hash aborts safely when host transfers ownership mid-hash', async (t) => {
  const gate = createDeferred();
  let hashStarted = false;
  const srv = await startTestServer({
    hashPasscode: async (passcode, salt) => {
      hashStarted = true;
      await gate.promise;
      return hashPasscode(passcode, salt);
    },
  });
  t.after(() => srv.stop());

  const host = connectClient(srv.wsOrigin, srv.origin, 'transfer-passcode-race');
  const guest = connectClient(srv.wsOrigin, srv.origin, 'transfer-passcode-race');
  t.after(() => Promise.all([host.close(true), guest.close(true)]));
  await Promise.all([host.ready(), guest.ready()]);

  host.send({ type: 'join', name: 'FirstHost' });
  await host.nextPacket((p) => p.type === 'welcome');
  guest.send({ type: 'join', name: 'SecondHost' });
  const guestWelcome = await guest.nextPacket((p) => p.type === 'welcome');

  host.send({ type: 'room_settings', passcode: 'stale-secret', locked: true });
  while (!hashStarted) {
    await new Promise((r) => setTimeout(r, 5));
  }

  // Host transfers ownership while scrypt is still running
  host.send({ type: 'transfer_host', targetId: guestWelcome.self.id });
  const promoted = await guest.nextPacket((p) => p.type === 'room_settings');
  assert.equal(promoted.roomSettings.isHost, true);
  assert.equal(promoted.roomSettings.hostId, guestWelcome.self.id);
  assert.equal(promoted.roomSettings.hasPasscode, false);
  assert.equal(promoted.roomSettings.locked, false);

  // Release the in-flight hash and verify it does NOT mutate room state
  gate.resolve();
  await guest.expectNoPacket((p) => p.type === 'room_settings', 100);

  const summary = await (await fetch(`${srv.origin}/api/rooms`)).json();
  const room = summary.rooms.find((r) => r.id === 'transfer-passcode-race');
  assert.ok(room);
  assert.equal(room.hasPasscode, false);
  assert.equal(room.locked, false);
});

test('Make host button uses 2-click confirmation and restores focus when hostActionsRow hides', async () => {
  setLocale('en');
  const { doc, makeEl } = createMockDom();
  const createVoiceIcon = (id, cls) => {
    const el = makeEl('svg');
    el.className = cls;
    el.dataset.icon = id;
    return el;
  };
  const card = createVisitorCardElement(doc, {
    t,
    createVoiceIcon,
    createVoiceIconGroup: () => [makeEl('svg')],
  });
  card.item.hidden = false;
  doc.body.append(card.item);

  assert.ok(card.hostBadge, 'visitor card should expose hostBadge');
  assert.equal(card.hostBadge.hidden, true);
  assert.equal(card.hostBadge.textContent, '');
  assert.equal(card.hostBadge.getAttribute('aria-label'), null);

  const peer = { id: 'peer-2', name: 'Mateo', mic: false, handRaised: false };
  const others = new Map([[peer.id, peer]]);
  const transfers = [];
  const announcements = [];

  bindVisitorControlHandlers(card, {
    getPeerId: () => peer.id,
    others,
    blockedPeers: new Set(),
    getVoice: () => null,
    isFollowing: () => false,
    locateVisitor() {},
    toggleFollowVisitor() {},
    requestTeleport() {},
    startDirectMessage() {},
    requestRing() {},
    syncVisitorMute() {},
    setPeerBlocked() {},
    syncVisitorVolume() {},
    requestHostTransfer: (id) => transfers.push(id),
    translate: t,
    announcer: {
      announcePolite(text, opts) {
        announcements.push({ text, opts });
      },
    },
  });

  syncVisitorHostActions(card, peer, { own: false, isHost: true, translate: t, doc });
  assert.equal(card.hostActionsRow.hidden, false);
  assert.equal(card.hostTransferButton.textContent, 'Make host');
  assert.equal(card.hostTransferButton.getAttribute('aria-label'), 'Make host: Mateo');

  // First click enters confirmation state without sending transfer
  card.hostTransferButton.focus();
  card.hostTransferButton.click();
  assert.equal(transfers.length, 0);
  assert.equal(card.hostTransferButton.dataset.confirm, 'true');
  assert.equal(card.hostTransferButton.dataset.confirmId, peer.id);
  assert.equal(card.hostTransferButton.textContent, 'Transfer host now?');
  assert.equal(
    card.hostTransferButton.getAttribute('aria-label'),
    'Transfer host now? Host controls transfer immediately to Mateo.',
  );
  assert.equal(
    card.hostTransferButton.title,
    'Transfer host now? Host controls transfer immediately to Mateo.',
  );
  assert.equal(announcements.length, 1);
  assert.equal(announcements[0].opts.dedupeKey, 'host-transfer-confirm');

  // Second click confirms and triggers transfer
  card.hostTransferButton.click();
  assert.deepEqual(transfers, [peer.id]);
  assert.equal(card.hostTransferButton.dataset.confirm, undefined);
  assert.equal(card.hostTransferButton.textContent, 'Make host');
  assert.equal(card.hostTransferButton.title, 'Make host: Mateo');

  // When hostActionsRow hides after transfer while focus is on hostTransferButton, focus moves cleanly
  card.hostTransferButton.focus();
  syncVisitorHostActions(card, peer, { own: false, isHost: false, translate: t, doc });
  assert.equal(card.hostActionsRow.hidden, true);
  assert.equal(doc.activeElement, card.blockButton);
});

test('3D avatar nameplate renders Host badge, updates on setHost, and refreshes on locale change', () => {
  const prevDoc = globalThis.document;
  const { doc, makeEl } = createMockDom();
  globalThis.document = doc;
  try {
    setLocale('en');
    const scene = new Group();
    const names = makeEl('div', 'names');
    const visitors = createCharacterSystem(scene, names);

    const actor = visitors.add({
      id: 'p-1',
      name: 'Elena',
      color: '#ff9900',
      x: 0,
      north: 0,
      floor: 0,
      angle: 0,
    });
    const hostBadge = actor.label.querySelector('.avatar-host-badge');
    assert.ok(hostBadge, 'nameplate should contain .avatar-host-badge');
    assert.equal(hostBadge.hidden, true);
    assert.equal(hostBadge.textContent, '');
    assert.equal(hostBadge.getAttribute('aria-label'), null);
    assert.equal(actor.label.dataset.host, 'false');

    visitors.setHost('p-1', true);
    assert.equal(actor.label.dataset.host, 'true');
    assert.equal(hostBadge.hidden, false);
    assert.equal(hostBadge.getAttribute('aria-label'), null);
    const visualEl = hostBadge.querySelector('.host-badge-text');
    const srEl = hostBadge.querySelector('.sr-only');
    assert.ok(visualEl, 'active host badge should contain .host-badge-text');
    assert.ok(srEl, 'active host badge should contain .sr-only');
    assert.equal(visualEl.getAttribute('aria-hidden'), 'true');
    assert.equal(visualEl.textContent, 'Host');
    assert.equal(srEl.textContent, 'Room host');

    setLocale('ko');
    visitors.refreshLocale();
    assert.equal(hostBadge.getAttribute('aria-label'), null);
    assert.equal(hostBadge.querySelector('.host-badge-text'), visualEl);
    assert.equal(hostBadge.querySelector('.sr-only'), srEl);
    assert.equal(visualEl.textContent, '호스트');
    assert.equal(srEl.textContent, '방 호스트');

    visitors.setHost('p-1', false);
    assert.equal(actor.label.dataset.host, 'false');
    assert.equal(hostBadge.hidden, true);
    assert.equal(hostBadge.textContent, '');
    assert.equal(hostBadge.children.length, 0);
    assert.equal(hostBadge.getAttribute('aria-label'), null);

    visitors.dispose();
  } finally {
    setLocale('en');
    if (prevDoc === undefined) delete globalThis.document;
    else globalThis.document = prevDoc;
  }
});

test('host transfer and badge i18n keys exist in EN/KO and satisfy WCAG SC 2.5.3 Label in Name', () => {
  const keys = [
    'roster.hostBadge',
    'roster.hostBadgeAria',
    'moderation.makeHost',
    'moderation.makeHostAria',
    'moderation.makeHostConfirm',
    'moderation.makeHostConfirmAria',
    'moderation.confirmCancelled',
    'moderation.hostTransferredPeer',
    'moderation.hostTransferFailedTitle',
    'moderation.hostTransferFailedDetail',
    'moderation.hostTransferOfflineDetail',
    'moderation.hostTransferRateLimitedDetail',
    'moderation.hostTransferDepartedDetail',
    'moderation.hostTransferBlockedDetail',
    'moderation.hostTransferNotHostDetail',
    'toast.hostTransferredTitle',
    'toast.hostTransferredDetail',
    'toast.hostTransferredByDetail',
    'toast.hostChangedTitle',
    'toast.hostChangedByDetail',
  ];
  for (const key of keys) {
    const en = MESSAGES_EN_HUD[key];
    const ko = MESSAGES_KO_HUD[key];
    assert.ok(typeof en === 'string' && en.trim().length > 0, `Missing EN key: ${key}`);
    assert.ok(!HANGUL.test(en), `Hangul leaked in EN key ${key}: ${en}`);
    assert.ok(typeof ko === 'string' && ko.trim().length > 0, `Missing KO key: ${key}`);
    assert.ok(HANGUL.test(ko), `Expected Korean in KO key ${key}: ${ko}`);
  }

  // WCAG SC 2.5.3: accessible name contains visible button label
  for (const catalog of [MESSAGES_EN_HUD, MESSAGES_KO_HUD]) {
    assert.ok(
      catalog['moderation.makeHostAria']
        .toLowerCase()
        .includes(catalog['moderation.makeHost'].toLowerCase()),
    );
    assert.ok(
      catalog['moderation.makeHostConfirmAria']
        .toLowerCase()
        .includes(catalog['moderation.makeHostConfirm'].toLowerCase()),
    );
  }
});

test('host transfer confirmation persists past 4000 ms, cancels on Escape or blur, clears sibling, and keeps callback order', (ctx) => {
  ctx.mock.timers.enable({ apis: ['setTimeout'] });
  setLocale('en');
  const { doc, makeEl } = createMockDom();
  const createVoiceIcon = (id, cls) => {
    const el = makeEl('svg');
    el.className = cls;
    el.dataset.icon = id;
    return el;
  };
  const card = createVisitorCardElement(doc, {
    t,
    createVoiceIcon,
    createVoiceIconGroup: () => [makeEl('svg')],
  });

  const peerA = { id: 'peer-2', name: 'Mateo', mic: false, handRaised: false };
  const peerB = { id: 'peer-3', name: 'Lucia', mic: false, handRaised: false };
  const others = new Map([
    [peerA.id, peerA],
    [peerB.id, peerB],
  ]);
  let activePeerId = peerA.id;
  const events = [];
  const announcements = [];

  bindVisitorControlHandlers(card, {
    getPeerId: () => activePeerId,
    others,
    blockedPeers: new Set(),
    getVoice: () => null,
    isFollowing: () => false,
    locateVisitor() {},
    toggleFollowVisitor() {},
    requestTeleport() {},
    startDirectMessage() {},
    requestRing() {},
    syncVisitorMute() {},
    setPeerBlocked() {},
    syncVisitorVolume() {},
    onBeforeTransferHost: (id) => events.push(['before_transfer', id]),
    requestHostTransfer: (id) => events.push(['transfer', id]),
    translate: t,
    announcer: {
      announcePolite(text, opts) {
        announcements.push({ text, opts });
      },
    },
  });

  syncVisitorHostActions(card, peerA, { own: false, isHost: true, translate: t, doc });
  const initialTitle = card.hostTransferButton.title;

  // Arm transfer for peerA and confirm same-peer sync preserves confirmation state
  card.hostTransferButton.focus();
  card.hostTransferButton.click();
  syncVisitorHostActions(card, peerA, { own: false, isHost: true, translate: t, doc });
  assert.equal(card.hostTransferButton.dataset.confirm, 'true');
  assert.equal(card.hostTransferButton.dataset.confirmId, peerA.id);
  assert.equal(card.hostTransferButton.textContent, t('moderation.makeHostConfirm'));

  // Remains armed beyond 4000 ms (no auto-expiry timer)
  ctx.mock.timers.tick(60_000);
  assert.equal(card.hostTransferButton.dataset.confirm, 'true');
  assert.equal(card.hostTransferButton.dataset.confirmId, peerA.id);
  assert.equal(card.hostTransferButton.textContent, t('moderation.makeHostConfirm'));

  // Escape while armed cancels confirmation, stops propagation, keeps focus, and announces politely
  let prevented = false;
  let stopped = false;
  card.hostTransferButton.dispatchEvent({
    type: 'keydown',
    key: 'Escape',
    preventDefault() {
      prevented = true;
    },
    stopPropagation() {
      stopped = true;
    },
  });
  assert.equal(prevented, true);
  assert.equal(stopped, true);
  assert.equal(doc.activeElement, card.hostTransferButton);
  assert.equal(card.hostTransferButton.dataset.confirm, undefined);
  assert.equal(card.hostTransferButton.dataset.confirmId, undefined);
  assert.equal(card.hostTransferButton.textContent, t('moderation.makeHost'));
  assert.equal(
    card.hostTransferButton.getAttribute('aria-label'),
    t('moderation.makeHostAria', { name: peerA.name }),
  );
  assert.equal(card.hostTransferButton.title, initialTitle);
  assert.equal(announcements.at(-1).text, t('moderation.confirmCancelled'));
  assert.equal(announcements.at(-1).opts.dedupeKey, 'host-transfer-confirm-cancel');

  // Second Escape when not armed does not intercept or announce
  const announceCountAfterCancel = announcements.length;
  let secondPrevented = false;
  let secondStopped = false;
  card.hostTransferButton.dispatchEvent({
    type: 'keydown',
    key: 'Escape',
    preventDefault() {
      secondPrevented = true;
    },
    stopPropagation() {
      secondStopped = true;
    },
  });
  assert.equal(secondPrevented, false);
  assert.equal(secondStopped, false);
  assert.equal(announcements.length, announceCountAfterCancel);

  // Blur while armed cancels confirmation silently without announcing
  card.hostTransferButton.click();
  assert.equal(card.hostTransferButton.dataset.confirm, 'true');
  const announceCountAfterRearm = announcements.length;
  card.hostTransferButton.dispatchEvent({ type: 'blur' });
  assert.equal(card.hostTransferButton.dataset.confirm, undefined);
  assert.equal(card.hostTransferButton.dataset.confirmId, undefined);
  assert.equal(card.hostTransferButton.textContent, t('moderation.makeHost'));
  assert.equal(
    card.hostTransferButton.getAttribute('aria-label'),
    t('moderation.makeHostAria', { name: peerA.name }),
  );
  assert.equal(announcements.length, announceCountAfterRearm);

  // Re-arm for peerA, switch active peer to peerB, and verify click re-arms for peerB instead of confirming peerA
  card.hostTransferButton.click();
  assert.equal(card.hostTransferButton.dataset.confirmId, peerA.id);
  activePeerId = peerB.id;
  card.hostTransferButton.click();
  assert.deepEqual(events, []);
  assert.equal(card.hostTransferButton.dataset.confirm, 'true');
  assert.equal(card.hostTransferButton.dataset.confirmId, peerB.id);
  assert.equal(
    card.hostTransferButton.getAttribute('aria-label'),
    t('moderation.makeHostConfirmAria', { name: peerB.name }),
  );

  // Second click for peerB runs onBeforeTransferHost before requestHostTransfer
  card.hostTransferButton.click();
  assert.deepEqual(events, [
    ['before_transfer', peerB.id],
    ['transfer', peerB.id],
  ]);
  assert.equal(card.hostTransferButton.dataset.confirm, undefined);
  assert.equal(card.hostTransferButton.dataset.confirmId, undefined);
});

test('transfer_host emits structured host_moderation_rejected reasons for not_host, target_not_found, target_blocked, and rate_limited', async (t) => {
  const srv = await startTestServer();
  t.after(() => srv.stop());

  const host = connectClient(srv.wsOrigin, srv.origin, 'reject-hall');
  const guest = connectClient(srv.wsOrigin, srv.origin, 'reject-hall');
  const blockedGuest = connectClient(srv.wsOrigin, srv.origin, 'reject-hall');
  t.after(() => Promise.all([host.close(true), guest.close(true), blockedGuest.close(true)]));
  await Promise.all([host.ready(), guest.ready(), blockedGuest.ready()]);

  host.send({ type: 'join', name: 'Elena' });
  const hostWelcome = await host.nextPacket((p) => p.type === 'welcome');
  guest.send({ type: 'join', name: 'Mateo' });
  const guestWelcome = await guest.nextPacket((p) => p.type === 'welcome');
  blockedGuest.send({ type: 'join', name: 'Rico' });
  const blockedWelcome = await blockedGuest.nextPacket((p) => p.type === 'welcome');

  // 1. Non-host attempt -> not_host
  guest.send({ type: 'transfer_host', targetId: hostWelcome.self.id });
  assert.deepEqual(await guest.nextPacket((p) => p.type === 'host_moderation_rejected'), {
    type: 'host_moderation_rejected',
    action: 'transfer_host',
    reason: 'not_host',
  });

  // 2. Departed / unknown target -> target_not_found
  host.send({ type: 'transfer_host', targetId: 'departed-peer-404' });
  assert.deepEqual(await host.nextPacket((p) => p.type === 'host_moderation_rejected'), {
    type: 'host_moderation_rejected',
    action: 'transfer_host',
    reason: 'target_not_found',
  });

  // 3. Blocked target -> target_blocked
  host.send({ type: 'block_peer', targetId: blockedWelcome.self.id, blocked: true });
  await host.nextPacket((p) => p.type === 'block_peer');
  host.send({ type: 'transfer_host', targetId: blockedWelcome.self.id });
  assert.deepEqual(await host.nextPacket((p) => p.type === 'host_moderation_rejected'), {
    type: 'host_moderation_rejected',
    action: 'transfer_host',
    reason: 'target_blocked',
  });

  // 4. Exhaust hostModeration burst (6) then transfer_host -> rate_limited
  for (let i = 0; i < 6; i += 1) {
    host.send({ type: 'mute_all' });
    await host.nextPacket((p) => p.type === 'host_moderation_result' && p.action === 'mute_all');
  }
  host.send({ type: 'transfer_host', targetId: guestWelcome.self.id });
  assert.deepEqual(await host.nextPacket((p) => p.type === 'host_moderation_rejected'), {
    type: 'host_moderation_rejected',
    action: 'transfer_host',
    reason: 'rate_limited',
  });
});

test('automatic host handoff on host departure omits manual hostTransfer attribution', async (t) => {
  const srv = await startTestServer();
  t.after(() => srv.stop());

  const host = connectClient(srv.wsOrigin, srv.origin, 'auto-handoff-hall');
  const nextPeer = connectClient(srv.wsOrigin, srv.origin, 'auto-handoff-hall');
  t.after(() => Promise.all([host.close(true), nextPeer.close(true)]));
  await Promise.all([host.ready(), nextPeer.ready()]);

  host.send({ type: 'join', name: 'Elena' });
  await host.nextPacket((p) => p.type === 'welcome');
  nextPeer.send({ type: 'join', name: 'Mateo' });
  const nextWelcome = await nextPeer.nextPacket((p) => p.type === 'welcome');

  await host.close(true);
  const autoUpdate = await nextPeer.nextPacket((p) => p.type === 'room_settings');
  assert.equal(autoUpdate.roomSettings.isHost, true);
  assert.equal(autoUpdate.roomSettings.hostId, nextWelcome.self.id);
  assert.equal('hostTransfer' in autoUpdate, false);
});

test('blocking a visitor hides hostTransferButton with safe focus fallback and separates Kick into a danger sub-group', () => {
  setLocale('en');
  const { doc, makeEl } = createMockDom();
  const createVoiceIcon = (id, cls) => {
    const el = makeEl('svg');
    el.className = cls;
    el.dataset.icon = id;
    return el;
  };
  const card = createVisitorCardElement(doc, {
    t,
    createVoiceIcon,
    createVoiceIconGroup: () => [makeEl('svg')],
  });
  card.item.hidden = false;
  doc.body.append(card.item);

  // hostKickButton is wrapped in a distinct .roster-actions-host-danger sub-group separate from hostTransferButton
  assert.equal(card.hostTransferButton.parentElement, card.hostActionsRow);
  assert.notEqual(card.hostKickButton.parentElement, card.hostActionsRow);
  assert.equal(card.hostKickButton.parentElement?.className, 'roster-actions-host-danger');
  assert.equal(card.hostActionsRow.contains(card.hostKickButton), true);

  const controlsCss = readFileSync(new URL('../src/visitor-controls.css', import.meta.url), 'utf8');
  assert.match(controlsCss, /\.roster-actions-host-danger\s*\{[^}]*margin-left:\s*auto/);

  const peer = { id: 'peer-2', name: 'Mateo', mic: false, handRaised: false };
  syncVisitorHostActions(card, peer, {
    own: false,
    isHost: true,
    blocked: false,
    translate: t,
    doc,
  });
  assert.equal(card.hostTransferButton.hidden, false);

  // Arm confirmation and focus hostTransferButton, then block the visitor
  card.hostTransferButton.dataset.confirm = 'true';
  card.hostTransferButton.dataset.confirmId = peer.id;
  card.hostTransferButton.focus();
  syncVisitorHostActions(card, peer, {
    own: false,
    isHost: true,
    blocked: true,
    translate: t,
    doc,
  });
  assert.equal(card.hostTransferButton.hidden, true);
  assert.equal(card.hostTransferButton.dataset.confirm, undefined);
  assert.equal(card.hostTransferButton.dataset.confirmId, undefined);
  assert.equal(doc.activeElement, card.hostKickButton);

  // Unblocking reveals hostTransferButton in its default (non-armed) state
  syncVisitorHostActions(card, peer, {
    own: false,
    isHost: true,
    blocked: false,
    translate: t,
    doc,
  });
  assert.equal(card.hostTransferButton.hidden, false);
  assert.equal(card.hostTransferButton.textContent, 'Make host');
  assert.equal(card.hostTransferButton.title, 'Make host: Mateo');
});

test('hud-session requestHostTransfer, host_moderation_rejected, and room_settings handle offline/blocked/server errors and room-wide transfer notices', () => {
  setLocale('en');
  const hudSrc = readFileSync(new URL('../src/hud-session.js', import.meta.url), 'utf8');

  const reqStart = hudSrc.indexOf('  function showHostTransferRejected(reason)');
  const reqEnd = hudSrc.indexOf('\n  function requestHostKickPeer(', reqStart);
  assert.ok(
    reqStart !== -1 && reqEnd !== -1,
    'expected showHostTransferRejected + requestHostTransfer',
  );
  const reqSnippet = hudSrc.slice(reqStart, reqEnd);

  const toasts = [];
  const announcements = [];
  const sent = [];
  let isHostFlag = true;
  let socketState = 1; // OPEN
  const blockedPeers = new Set();

  const ctx = {
    t,
    blockedPeers,
    WebSocket: { OPEN: 1, CLOSED: 3 },
    isHostInCustomRoom: () => isHostFlag,
    get socket() {
      return {
        readyState: socketState,
        send: (payload) => sent.push(JSON.parse(payload)),
      };
    },
    showToast: (title, detail, opts) => toasts.push({ title, detail, opts }),
    announcer: {
      announcePolite: (text, opts) => announcements.push({ text, opts }),
    },
  };
  vm.runInNewContext(
    `${reqSnippet}\nthis.showHostTransferRejected = showHostTransferRejected;\nthis.requestHostTransfer = requestHostTransfer;`,
    ctx,
  );

  // Offline click shows localized offline error toast and polite announcement
  socketState = 3;
  ctx.requestHostTransfer('peer-2');
  assert.equal(sent.length, 0);
  assert.equal(toasts.at(-1).title, t('moderation.hostTransferFailedTitle'));
  assert.equal(toasts.at(-1).detail, t('moderation.hostTransferOfflineDetail'));
  assert.equal(announcements.at(-1).opts.dedupeKey, 'host-transfer-rejected');

  // Blocked target shows blocked error toast without sending
  socketState = 1;
  blockedPeers.add('peer-2');
  ctx.requestHostTransfer('peer-2');
  assert.equal(sent.length, 0);
  assert.equal(toasts.at(-1).detail, t('moderation.hostTransferBlockedDetail'));

  // Non-host shows not_host error toast without sending
  blockedPeers.clear();
  isHostFlag = false;
  ctx.requestHostTransfer('peer-2');
  assert.equal(sent.length, 0);
  assert.equal(toasts.at(-1).detail, t('moderation.hostTransferNotHostDetail'));

  // Server rejection reasons map to distinct localized details
  ctx.showHostTransferRejected('rate_limited');
  assert.equal(toasts.at(-1).detail, t('moderation.hostTransferRateLimitedDetail'));
  ctx.showHostTransferRejected('target_not_found');
  assert.equal(toasts.at(-1).detail, t('moderation.hostTransferDepartedDetail'));

  // Valid online unblocked host sends transfer_host
  isHostFlag = true;
  ctx.requestHostTransfer('peer-2');
  assert.deepEqual(sent, [{ type: 'transfer_host', targetId: 'peer-2' }]);

  // Verify switch handlers exist in hud-session.js
  assert.match(
    hudSrc,
    /case 'host_moderation_rejected':\s*\{\s*if \(packet\.action === 'transfer_host'\)\s*\{\s*showHostTransferRejected\(packet\.reason\);/,
  );
  assert.match(hudSrc, /toast\.hostTransferredByDetail/);
  assert.match(hudSrc, /toast\.hostChangedTitle/);
  assert.match(hudSrc, /toast\.hostChangedByDetail/);
});

test('syncHostBadge renders aria-hidden visual text and .sr-only status without aria-label, reuses child spans, and falls back cleanly', () => {
  const { doc, makeEl } = createMockDom();
  const badge = makeEl('span');
  badge.className = 'roster-host-badge';
  badge.setAttribute('aria-label', 'Stale prohibited label');

  let firstVisualEl = null;
  let firstSrEl = null;
  for (const locale of ['en', 'ko']) {
    setLocale(locale);
    const label = t('roster.hostBadge');
    const srLabel = t('roster.hostBadgeAria');
    syncHostBadge(badge, true, label, srLabel);

    assert.equal(badge.hidden, false);
    assert.equal(badge.getAttribute('aria-label'), null);
    assert.equal(badge.children.length, 2);

    const visualEl = badge.querySelector('.host-badge-text');
    const srEl = badge.querySelector('.sr-only');
    assert.ok(visualEl, 'expected .host-badge-text child span');
    assert.ok(srEl, 'expected .sr-only child span');
    assert.equal(visualEl.getAttribute('aria-hidden'), 'true');
    assert.equal(visualEl.textContent, label);
    assert.equal(srEl.textContent, srLabel);

    if (!firstVisualEl) {
      firstVisualEl = visualEl;
      firstSrEl = srEl;
    } else {
      assert.equal(visualEl, firstVisualEl, 'should reuse .host-badge-text across locale updates');
      assert.equal(srEl, firstSrEl, 'should reuse .sr-only across locale updates');
    }
  }

  syncHostBadge(badge, false, t('roster.hostBadge'), t('roster.hostBadgeAria'));
  assert.equal(badge.hidden, true);
  assert.equal(badge.getAttribute('aria-label'), null);
  assert.equal(badge.textContent, '');
  assert.equal(badge.children.length, 0);

  // Minimal mock DOM without ownerDocument.createElement falls back to srLabel textContent
  const minimalAttrs = new Map([['aria-label', 'Stale']]);
  const minimalBadge = {
    hidden: true,
    textContent: '',
    removeAttribute(name) {
      minimalAttrs.delete(name);
    },
    getAttribute(name) {
      return minimalAttrs.get(name) ?? null;
    },
  };
  syncHostBadge(minimalBadge, true, 'Host', 'Room host');
  assert.equal(minimalBadge.hidden, false);
  assert.equal(minimalBadge.getAttribute('aria-label'), null);
  assert.equal(minimalBadge.textContent, 'Room host');

  // Verify visitor card / roster row sync via updateVisitorRowVoice across EN/KO
  const prevDoc = globalThis.document;
  globalThis.document = doc;
  try {
    setLocale('en');
    const createVoiceIcon = (id, cls) => {
      const el = makeEl('svg');
      el.className = cls;
      el.dataset.icon = id;
      return el;
    };
    const card = createVisitorCardElement(doc, {
      t,
      createVoiceIcon,
      createVoiceIconGroup: () => [makeEl('svg')],
    });
    const peer = { id: 'host-1', name: 'Elena', mic: false, handRaised: false, x: 0, north: 0 };
    const self = { id: 'self-1', name: 'Guest', x: 0, north: 0 };

    updateVisitorRowVoice(card, peer, {
      self,
      blockedPeers: new Set(),
      voice: null,
      t,
      locale: 'en',
      isPlayerRoomHost: (id) => id === peer.id,
      isHostInCustomRoom: () => false,
    });
    assert.equal(card.hostBadge.hidden, false);
    assert.equal(card.hostBadge.getAttribute('aria-label'), null);
    const cardVisualEl = card.hostBadge.querySelector('.host-badge-text');
    const cardSrEl = card.hostBadge.querySelector('.sr-only');
    assert.equal(cardVisualEl.getAttribute('aria-hidden'), 'true');
    assert.equal(cardVisualEl.textContent, 'Host');
    assert.equal(cardSrEl.textContent, 'Room host');

    setLocale('ko');
    updateVisitorRowVoice(card, peer, {
      self,
      blockedPeers: new Set(),
      voice: null,
      t,
      locale: 'ko',
      isPlayerRoomHost: (id) => id === peer.id,
      isHostInCustomRoom: () => false,
    });
    assert.equal(card.hostBadge.getAttribute('aria-label'), null);
    assert.equal(card.hostBadge.querySelector('.host-badge-text'), cardVisualEl);
    assert.equal(card.hostBadge.querySelector('.sr-only'), cardSrEl);
    assert.equal(cardVisualEl.textContent, '호스트');
    assert.equal(cardSrEl.textContent, '방 호스트');
  } finally {
    setLocale('en');
    if (prevDoc === undefined) delete globalThis.document;
    else globalThis.document = prevDoc;
  }
});
