import assert from 'node:assert/strict';
import { once } from 'node:events';
import { test } from 'node:test';
import WebSocket from 'ws';
import { createCityServer } from '../server/index.js';
import { VOICE_SAMPLES } from '../shared/voice.js';
import { createHudRoomSwitcherController } from '../src/hud-room-switcher.js';
import { setLocale, t } from '../src/i18n.js';
import { MESSAGES_EN_HUD } from '../src/i18n-en-hud.js';
import { MESSAGES_KO_HUD } from '../src/i18n-ko-hud.js';
import {
  bindVisitorControlHandlers,
  createVisitorActionRows,
  createVisitorCardElement,
  syncVisitorHostActions,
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

function connectClient(wsOrigin, origin, roomId = 'main', extraHeaders = {}) {
  const url =
    roomId && roomId !== 'main'
      ? `${wsOrigin}/room?room=${encodeURIComponent(roomId)}`
      : `${wsOrigin}/room`;
  const ws = new WebSocket(url, { headers: { origin, ...extraHeaders } });
  const queue = [];
  const waiters = [];
  const binaryQueue = [];
  const binaryWaiters = [];

  ws.on('message', (data, binary) => {
    if (binary) {
      if (binaryWaiters.length > 0) {
        const next = binaryWaiters.shift();
        next(data);
      } else {
        binaryQueue.push(data);
      }
      return;
    }
    const packet = JSON.parse(data.toString('utf8'));
    if (waiters.length > 0) {
      const next = waiters.shift();
      next(packet);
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
      const check = (packet) => {
        if (predicate(packet)) {
          clearTimeout(timer);
          resolve(packet);
        } else {
          waiters.push(check);
        }
      };
      const timer = setTimeout(() => {
        const waiterIdx = waiters.indexOf(check);
        if (waiterIdx !== -1) waiters.splice(waiterIdx, 1);
        reject(new Error('Timed out waiting for WebSocket packet'));
      }, timeoutMs);
      waiters.push(check);
    });
  }

  function nextBinary(timeoutMs = 500) {
    return new Promise((resolve, reject) => {
      if (binaryQueue.length > 0) {
        resolve(binaryQueue.shift());
        return;
      }
      const timer = setTimeout(() => reject(new Error('Timed out waiting for binary')), timeoutMs);
      binaryWaiters.push((frame) => {
        clearTimeout(timer);
        resolve(frame);
      });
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
    sendBinary(buf) {
      ws.send(buf);
    },
    nextPacket,
    nextBinary,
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

function makeMockElement(tagName, id = '') {
  const attrs = new Map();
  const children = [];
  const listeners = new Map();
  const classes = new Set();
  const el = {
    tagName: String(tagName).toUpperCase(),
    id,
    type: '',
    className: '',
    textContent: '',
    title: '',
    placeholder: '',
    value: '',
    hidden: false,
    disabled: false,
    tabIndex: 0,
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
        } else if (force) {
          classes.add(c);
        } else {
          classes.delete(c);
        }
      },
      contains: (c) => classes.has(c),
    },
    setAttribute(k, v) {
      attrs.set(k, String(v));
    },
    getAttribute(k) {
      return attrs.has(k) ? attrs.get(k) : null;
    },
    hasAttribute(k) {
      return attrs.has(k);
    },
    removeAttribute(k) {
      attrs.delete(k);
    },
    append(...nodes) {
      children.push(...nodes);
    },
    querySelector(selector) {
      if (selector.startsWith('#')) {
        const targetId = selector.slice(1);
        const stack = [...children];
        while (stack.length > 0) {
          const cur = stack.shift();
          if (cur.id === targetId) return cur;
          if (Array.isArray(cur.children)) stack.push(...cur.children);
        }
      }
      return null;
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    dispatchEvent(event) {
      for (const fn of listeners.get(event.type) ?? []) fn(event);
    },
    click() {
      el.dispatchEvent({ type: 'click', target: el });
    },
    focus() {},
  };
  return el;
}

test('host mute_peer immediately stops voice relay, broadcasts voice off, notifies target, and allows self-unmute later', async (t) => {
  const srv = await startTestServer();
  t.after(() => srv.stop());

  const host = connectClient(srv.wsOrigin, srv.origin, 'mod-room');
  const guest = connectClient(srv.wsOrigin, srv.origin, 'mod-room');
  t.after(() => host.close(true));
  t.after(() => guest.close(true));

  await host.ready();
  host.send({ type: 'join', name: 'HostAna' });
  const hostWelcome = await host.nextPacket((p) => p.type === 'welcome');
  assert.equal(hostWelcome.roomSettings.isHost, true);

  await guest.ready();
  guest.send({ type: 'join', name: 'GuestLeo' });
  const guestWelcome = await guest.nextPacket((p) => p.type === 'welcome');
  assert.equal(guestWelcome.roomSettings.isHost, false);
  const guestId = guestWelcome.self.id;

  // Guest enables mic and sends a voice frame that reaches host
  guest.send({ type: 'mic', enabled: true });
  await host.nextPacket((p) => p.type === 'voice' && p.id === guestId && p.mic === true);

  const audioFrame = Buffer.alloc(VOICE_SAMPLES, 0x42);
  guest.sendBinary(audioFrame);
  const relayed = await host.nextBinary(1000);
  assert.ok(relayed.length > VOICE_SAMPLES);

  // Host mutes guest
  host.send({ type: 'mute_peer', targetId: guestId });

  const [hostVoiceUpdate, guestVoiceUpdate, guestNotice, hostResult] = await Promise.all([
    host.nextPacket((p) => p.type === 'voice' && p.id === guestId && p.mic === false),
    guest.nextPacket((p) => p.type === 'voice' && p.id === guestId && p.mic === false),
    guest.nextPacket((p) => p.type === 'host_moderation' && p.action === 'muted'),
    host.nextPacket((p) => p.type === 'host_moderation_result' && p.action === 'mute_peer'),
  ]);
  assert.equal(hostVoiceUpdate.speaking, false);
  assert.equal(guestVoiceUpdate.speaking, false);
  assert.equal(guestNotice.byName, 'HostAna');
  assert.equal('all' in guestNotice, false);
  assert.equal(hostResult.targetId, guestId);

  // Voice frames from guest are no longer relayed
  guest.sendBinary(audioFrame);
  await assert.rejects(() => host.nextBinary(200), /Timed out/);

  // Guest can unmute themselves later
  guest.send({ type: 'mic', enabled: true });
  const unmuted = await host.nextPacket(
    (p) => p.type === 'voice' && p.id === guestId && p.mic === true,
  );
  assert.equal(unmuted.mic, true);
});

test('host mute_all mutes all other active speakers while keeping host unmuted', async (t) => {
  const srv = await startTestServer();
  t.after(() => srv.stop());

  const host = connectClient(srv.wsOrigin, srv.origin, 'mute-all-room');
  const g1 = connectClient(srv.wsOrigin, srv.origin, 'mute-all-room');
  const g2 = connectClient(srv.wsOrigin, srv.origin, 'mute-all-room');
  t.after(() => host.close(true));
  t.after(() => g1.close(true));
  t.after(() => g2.close(true));

  await Promise.all([host.ready(), g1.ready(), g2.ready()]);
  host.send({ type: 'join', name: 'Host' });
  const hostW = await host.nextPacket((p) => p.type === 'welcome');
  g1.send({ type: 'join', name: 'Speaker1' });
  const g1W = await g1.nextPacket((p) => p.type === 'welcome');
  g2.send({ type: 'join', name: 'Silent2' });
  await g2.nextPacket((p) => p.type === 'welcome');

  host.send({ type: 'mic', enabled: true });
  g1.send({ type: 'mic', enabled: true });
  await host.nextPacket((p) => p.type === 'voice' && p.id === hostW.self.id && p.mic === true);
  await host.nextPacket((p) => p.type === 'voice' && p.id === g1W.self.id && p.mic === true);

  host.send({ type: 'mute_all' });

  const [g1Voice, g1Notice, hostResult] = await Promise.all([
    host.nextPacket((p) => p.type === 'voice' && p.id === g1W.self.id && p.mic === false),
    g1.nextPacket((p) => p.type === 'host_moderation' && p.action === 'muted' && p.all === true),
    host.nextPacket((p) => p.type === 'host_moderation_result' && p.action === 'mute_all'),
  ]);
  assert.equal(g1Voice.mic, false);
  assert.equal(g1Notice.byName, 'Host');
  assert.equal(hostResult.count, 1);

  // Host's own voice frames still relay to g2
  const audioFrame = Buffer.alloc(VOICE_SAMPLES, 0x33);
  host.sendBinary(audioFrame);
  const relayedToG2 = await g2.nextBinary(1000);
  assert.ok(relayedToG2.length > VOICE_SAMPLES);
});

test('host lower_hand lowers individual raised hand and all raised hands', async (t) => {
  const srv = await startTestServer();
  t.after(() => srv.stop());

  const host = connectClient(srv.wsOrigin, srv.origin, 'hand-room');
  const g1 = connectClient(srv.wsOrigin, srv.origin, 'hand-room');
  const g2 = connectClient(srv.wsOrigin, srv.origin, 'hand-room');
  t.after(() => host.close(true));
  t.after(() => g1.close(true));
  t.after(() => g2.close(true));

  await Promise.all([host.ready(), g1.ready(), g2.ready()]);
  host.send({ type: 'join', name: 'Host' });
  const hostW = await host.nextPacket((p) => p.type === 'welcome');
  g1.send({ type: 'join', name: 'Guest1' });
  const g1W = await g1.nextPacket((p) => p.type === 'welcome');
  g2.send({ type: 'join', name: 'Guest2' });
  const g2W = await g2.nextPacket((p) => p.type === 'welcome');

  host.send({ type: 'raise_hand', raised: true });
  g1.send({ type: 'raise_hand', raised: true });
  g2.send({ type: 'raise_hand', raised: true });
  await host.nextPacket((p) => p.type === 'raise_hand' && p.id === hostW.self.id && p.raised);
  await host.nextPacket((p) => p.type === 'raise_hand' && p.id === g1W.self.id && p.raised);
  await host.nextPacket((p) => p.type === 'raise_hand' && p.id === g2W.self.id && p.raised);

  // Lower individual hand
  host.send({ type: 'lower_hand', targetId: g1W.self.id });
  const [g1Lowered, g1Notice] = await Promise.all([
    host.nextPacket(
      (p) =>
        p.type === 'raise_hand' &&
        p.id === g1W.self.id &&
        p.raised === false &&
        p.handRaisedAt === null,
    ),
    g1.nextPacket((p) => p.type === 'host_moderation' && p.action === 'hand_lowered'),
  ]);
  assert.equal(g1Lowered.raised, false);
  assert.equal(g1Lowered.handRaisedAt, null);
  assert.equal(g1Notice.byName, 'Host');
  assert.equal('all' in g1Notice, false);

  // Host can lower their own raised hand without receiving a self host_moderation notice
  host.send({ type: 'lower_hand', targetId: hostW.self.id });
  const [selfLowered, selfLowerResult] = await Promise.all([
    host.nextPacket(
      (p) =>
        p.type === 'raise_hand' &&
        p.id === hostW.self.id &&
        p.raised === false &&
        p.handRaisedAt === null,
    ),
    host.nextPacket(
      (p) =>
        p.type === 'host_moderation_result' &&
        p.action === 'lower_hand' &&
        p.targetId === hostW.self.id,
    ),
  ]);
  assert.equal(selfLowered.raised, false);
  assert.equal(selfLowerResult.targetName, 'Host');
  await assert.rejects(
    () => host.nextPacket((p) => p.type === 'host_moderation', 150),
    /Timed out/,
  );

  // Lower all remaining hands
  host.send({ type: 'lower_hand', all: true });
  const [g2Lowered, hostResult] = await Promise.all([
    host.nextPacket(
      (p) =>
        p.type === 'raise_hand' &&
        p.id === g2W.self.id &&
        p.raised === false &&
        p.handRaisedAt === null,
    ),
    host.nextPacket((p) => p.type === 'host_moderation_result' && p.action === 'lower_all_hands'),
  ]);
  assert.equal(g2Lowered.raised, false);
  assert.equal(hostResult.count, 1);
});

test('host kick clears resume session, closes with 1008, enforces room-scoped cooldown, and clears on room dispose', async (t) => {
  const srv = await startTestServer({ kickCooldownMs: 250, roomIdleTtlMs: 50 });
  t.after(() => srv.stop());

  const host = connectClient(srv.wsOrigin, srv.origin, 'kick-room');
  const guest = connectClient(srv.wsOrigin, srv.origin, 'kick-room');
  t.after(() => host.close(true));
  t.after(() => guest.close(true));

  await Promise.all([host.ready(), guest.ready()]);
  host.send({ type: 'join', name: 'Host' });
  await host.nextPacket((p) => p.type === 'welcome');
  guest.send({ type: 'join', name: 'Disruptive' });
  const guestW = await guest.nextPacket((p) => p.type === 'welcome');
  const guestResumeToken = guestW.resumeToken;

  const guestClosePromise = once(guest.ws, 'close');
  host.send({ type: 'kick', targetId: guestW.self.id });

  const [kickError, leaveBroadcast, [closeCode]] = await Promise.all([
    guest.nextPacket((p) => p.type === 'error' && p.code === 'kicked_by_host'),
    host.nextPacket((p) => p.type === 'leave' && p.id === guestW.self.id),
    guestClosePromise,
  ]);
  const hostKickResult = await host.nextPacket(
    (p) => p.type === 'host_moderation_result' && p.action === 'kick',
  );
  assert.equal(kickError.code, 'kicked_by_host');
  assert.equal(typeof kickError.retryAfterMs, 'number');
  assert.ok(kickError.retryAfterMs > 0 && kickError.retryAfterMs <= 250);
  assert.equal(typeof hostKickResult.kickId, 'string');
  assert.ok(hostKickResult.kickId.length > 0);
  assert.ok(!JSON.stringify(hostKickResult).includes('127.0.0.1'), 'must never expose raw IP');
  assert.equal(leaveBroadcast.id, guestW.self.id);
  assert.equal(closeCode, 1008);

  // Immediate rejoin attempt (even with prior resumeToken) is blocked with kicked_by_host + retryAfterMs
  const rejoinBlocked = connectClient(srv.wsOrigin, srv.origin, 'kick-room');
  t.after(() => rejoinBlocked.close(true));
  await rejoinBlocked.ready();
  const blockedClose = once(rejoinBlocked.ws, 'close');
  rejoinBlocked.send({ type: 'join', name: 'Disruptive', resumeToken: guestResumeToken });
  const [rejoinErr, [rejoinCode]] = await Promise.all([
    rejoinBlocked.nextPacket((p) => p.type === 'error'),
    blockedClose,
  ]);
  assert.equal(rejoinErr.code, 'kicked_by_host');
  assert.equal(typeof rejoinErr.retryAfterMs, 'number');
  assert.ok(rejoinErr.retryAfterMs > 0 && rejoinErr.retryAfterMs <= 250);
  assert.equal(rejoinCode, 1008);

  // Wait for cooldown to expire; rejoin succeeds as fresh session (resumed: false)
  await new Promise((r) => setTimeout(r, 320));
  const rejoinOk = connectClient(srv.wsOrigin, srv.origin, 'kick-room');
  t.after(() => rejoinOk.close(true));
  await rejoinOk.ready();
  rejoinOk.send({ type: 'join', name: 'Disruptive', resumeToken: guestResumeToken });
  const okWelcome = await rejoinOk.nextPacket((p) => p.type === 'welcome');
  assert.equal(okWelcome.resumed, false);
});

test('host unkick clears active kick cooldown immediately and rejects non-host unkick', async (t) => {
  const srv = await startTestServer({ kickCooldownMs: 60_000, roomIdleTtlMs: 5_000 });
  t.after(() => srv.stop());

  const host = connectClient(srv.wsOrigin, srv.origin, 'unkick-room');
  const bystander = connectClient(srv.wsOrigin, srv.origin, 'unkick-room');
  const guest = connectClient(srv.wsOrigin, srv.origin, 'unkick-room');
  t.after(() => host.close(true));
  t.after(() => bystander.close(true));
  t.after(() => guest.close(true));

  await Promise.all([host.ready(), bystander.ready(), guest.ready()]);
  host.send({ type: 'join', name: 'Host' });
  await host.nextPacket((p) => p.type === 'welcome');
  bystander.send({ type: 'join', name: 'Bystander' });
  await bystander.nextPacket((p) => p.type === 'welcome');
  guest.send({ type: 'join', name: 'Accidental' });
  const guestW = await guest.nextPacket((p) => p.type === 'welcome');

  host.send({ type: 'kick', targetId: guestW.self.id });
  const [kickError, kickResult] = await Promise.all([
    guest.nextPacket((p) => p.type === 'error' && p.code === 'kicked_by_host'),
    host.nextPacket((p) => p.type === 'host_moderation_result' && p.action === 'kick'),
  ]);
  assert.equal(kickError.code, 'kicked_by_host');
  assert.ok(kickError.retryAfterMs > 30_000);
  assert.equal(typeof kickResult.kickId, 'string');
  assert.ok(!JSON.stringify(kickResult).includes('127.0.0.1'));

  // Non-host cannot unkick
  bystander.send({ type: 'unkick', kickId: kickResult.kickId });
  await new Promise((r) => setTimeout(r, 60));
  const stillBlocked = connectClient(srv.wsOrigin, srv.origin, 'unkick-room');
  t.after(() => stillBlocked.close(true));
  await stillBlocked.ready();
  stillBlocked.send({ type: 'join', name: 'Accidental' });
  const stillBlockedErr = await stillBlocked.nextPacket((p) => p.type === 'error');
  assert.equal(stillBlockedErr.code, 'kicked_by_host');
  assert.ok(stillBlockedErr.retryAfterMs > 30_000);

  // Active host sends unkick with opaque kickId
  host.send({ type: 'unkick', kickId: kickResult.kickId });
  const unkickResult = await host.nextPacket(
    (p) => p.type === 'host_moderation_result' && p.action === 'unkick',
  );
  assert.equal(unkickResult.kickId, kickResult.kickId);
  assert.equal(unkickResult.targetName, 'Accidental');
  assert.ok(!JSON.stringify(unkickResult).includes('127.0.0.1'));

  // Previously kicked guest can now rejoin immediately
  const rejoined = connectClient(srv.wsOrigin, srv.origin, 'unkick-room');
  t.after(() => rejoined.close(true));
  await rejoined.ready();
  rejoined.send({ type: 'join', name: 'Accidental' });
  const rejoinedWelcome = await rejoined.nextPacket((p) => p.type === 'welcome');
  assert.equal(rejoinedWelcome.self.name, 'Accidental');
});

test('non-hosts, overflow/main rooms, and self-kick packets are ignored by server', async (t) => {
  const srv = await startTestServer();
  t.after(() => srv.stop());

  // 1. Custom room: non-host cannot mute/kick/lower_hand; host cannot self-kick
  const host = connectClient(srv.wsOrigin, srv.origin, 'guard-room');
  const guest = connectClient(srv.wsOrigin, srv.origin, 'guard-room');
  t.after(() => host.close(true));
  t.after(() => guest.close(true));

  await Promise.all([host.ready(), guest.ready()]);
  host.send({ type: 'join', name: 'Host' });
  const hostW = await host.nextPacket((p) => p.type === 'welcome');
  guest.send({ type: 'join', name: 'Guest' });
  await guest.nextPacket((p) => p.type === 'welcome');

  host.send({ type: 'mic', enabled: true });
  host.send({ type: 'raise_hand', raised: true });
  await guest.nextPacket((p) => p.type === 'voice' && p.id === hostW.self.id && p.mic === true);
  await guest.nextPacket((p) => p.type === 'raise_hand' && p.id === hostW.self.id && p.raised);

  // Non-host forged moderation packets must be ignored
  guest.send({ type: 'mute_peer', targetId: hostW.self.id });
  guest.send({ type: 'mute_all' });
  guest.send({ type: 'lower_hand', targetId: hostW.self.id });
  guest.send({ type: 'lower_hand', all: true });
  guest.send({ type: 'kick', targetId: hostW.self.id });

  // Host self-mute and self-kick must be ignored
  host.send({ type: 'mute_peer', targetId: hostW.self.id });
  host.send({ type: 'kick', targetId: hostW.self.id });

  // Verify host is still connected and unmuted (voice frames still relay, no moderation notice)
  host.send({ type: 'ping', ts: 1234 });
  const pong = await host.nextPacket((p) => p.type === 'pong' && p.ts === 1234);
  assert.equal(pong.ts, 1234);
  const audioFrame = Buffer.alloc(VOICE_SAMPLES, 0x22);
  host.sendBinary(audioFrame);
  const relayed = await guest.nextBinary(1000);
  assert.ok(relayed.length > VOICE_SAMPLES);
  await assert.rejects(
    () =>
      host.nextPacket(
        (p) => p.type === 'host_moderation' || p.type === 'host_moderation_result',
        150,
      ),
    /Timed out/,
  );

  // 2. Public/overflow room: moderation packets ignored
  const mainA = connectClient(srv.wsOrigin, srv.origin, 'main-2');
  const mainB = connectClient(srv.wsOrigin, srv.origin, 'main-2');
  t.after(() => mainA.close(true));
  t.after(() => mainB.close(true));
  await Promise.all([mainA.ready(), mainB.ready()]);
  mainA.send({ type: 'join', name: 'PublicA' });
  await mainA.nextPacket((p) => p.type === 'welcome');
  mainB.send({ type: 'join', name: 'PublicB' });
  const mainBW = await mainB.nextPacket((p) => p.type === 'welcome');

  mainA.send({ type: 'kick', targetId: mainBW.self.id });
  mainB.send({ type: 'ping', ts: 5678 });
  const mainBPong = await mainB.nextPacket((p) => p.type === 'pong' && p.ts === 5678);
  assert.equal(mainBPong.ts, 5678);
});

test('visitor card host moderation row and room switcher host moderation callbacks work cleanly', () => {
  setLocale('en');
  const prevDoc = globalThis.document;
  globalThis.document = {
    activeElement: null,
    createElement: (tag) => makeMockElement(tag),
  };

  try {
    const createVoiceIcon = (id, cls) => {
      const el = makeMockElement('svg');
      el.className = cls;
      el.dataset.icon = id;
      return el;
    };
    const card = createVisitorCardElement(document, {
      t,
      createVoiceIcon,
      createVoiceIconGroup: () => [makeMockElement('svg')],
    });
    assert.equal(card.hostActionsRow.hidden, true);
    assert.equal(card.hostLowerHandButton.hidden, true);

    const log = [];
    const peer = { id: 'peer-1', name: 'Carlos', mic: true, handRaised: true };
    const others = new Map([[peer.id, peer]]);
    bindVisitorControlHandlers(card, {
      getPeerId: () => peer.id,
      others,
      blockedPeers: new Set(),
      getVoice: () => null,
      isFollowing: () => false,
      locateVisitor: () => {},
      toggleFollowVisitor: () => {},
      requestTeleport: () => {},
      startDirectMessage: () => {},
      requestRing: () => {},
      syncVisitorMute: () => {},
      setPeerBlocked: () => {},
      syncVisitorVolume: () => {},
      requestHostMutePeer: (id) => log.push(['mute', id]),
      requestHostLowerHand: (id) => log.push(['lower_hand', id]),
      requestHostKickPeer: (id) => log.push(['kick', id]),
      onBeforeKick: (id) => log.push(['before_kick', id]),
      translate: t,
    });

    card.hostMuteButton.click();
    card.hostLowerHandButton.click();
    assert.deepEqual(log, [
      ['mute', 'peer-1'],
      ['lower_hand', 'peer-1'],
    ]);

    // Kick requires two-step inline confirmation
    card.hostKickButton.click();
    assert.equal(card.hostKickButton.dataset.confirm, 'true');
    assert.equal(card.hostKickButton.textContent, t('moderation.kickConfirm'));
    assert.equal(log.length, 2);

    card.hostKickButton.click();
    assert.equal(card.hostKickButton.dataset.confirm, undefined);
    assert.deepEqual(log.slice(2), [
      ['before_kick', 'peer-1'],
      ['kick', 'peer-1'],
    ]);

    // Room switcher host panel Mute all / Lower all hands buttons
    const switcherEl = makeMockElement('details', 'hud-room-switcher');
    const summaryEl = makeMockElement('summary', 'hud-room-trigger');
    const labelEl = makeMockElement('span', 'hud-room-label');
    const titleEl = makeMockElement('strong', 'hud-room-popover-title');
    const hostControlsEl = makeMockElement('div', 'hud-room-host-controls');
    const muteAllEl = makeMockElement('button', 'hud-room-mute-all');
    const lowerAllEl = makeMockElement('button', 'hud-room-lower-all-hands');
    hostControlsEl.append(muteAllEl, lowerAllEl);
    switcherEl.append(summaryEl, labelEl, titleEl, hostControlsEl);

    const roomModCalls = [];
    const state = {
      hasSelf: true,
      sessionName: 'Host',
      activeRoomId: 'custom-hall',
      roomSummary: null,
      roomFetchFailed: false,
      roomSettings: { unlisted: false, locked: false, hasPasscode: false, isHost: true, topic: '' },
    };
    const ctrl = createHudRoomSwitcherController({
      switcherEl,
      summaryEl,
      labelEl,
      titleEl,
      formatRoomName: (id) => id,
      findNextOpenOverflowRoom: () => null,
      onMuteAll: () => roomModCalls.push('mute_all'),
      onLowerAllHands: () => roomModCalls.push('lower_all_hands'),
      getState: () => state,
    });
    assert.equal(hostControlsEl.hidden, false);
    muteAllEl.click();
    lowerAllEl.click();
    assert.deepEqual(roomModCalls, ['mute_all', 'lower_all_hands']);

    // Hidden in overflow room
    state.activeRoomId = 'main-2';
    ctrl.render({ announce: false });
    assert.equal(hostControlsEl.hidden, true);
  } finally {
    if (prevDoc === undefined) delete globalThis.document;
    else globalThis.document = prevDoc;
  }
});

test('all host moderation i18n keys exist in English and Korean locales', () => {
  const keys = [
    'status.kickedByHost',
    'room.kickedError',
    'room.kickedErrorCooldown',
    'connection.joinMainPlaza',
    'connection.rejoinIn',
    'connection.rejoinRoom',
    'connection.kickedCooldown',
    'connection.kickedReady',
    'room.hostModerationLabel',
    'room.hostMuteAll',
    'room.hostLowerAllHands',
    'moderation.hostControlsAria',
    'moderation.muteMic',
    'moderation.muteMicAria',
    'moderation.lowerHand',
    'moderation.lowerHandAria',
    'moderation.kick',
    'moderation.kickAria',
    'moderation.kickConfirm',
    'moderation.kickConfirmAria',
    'moderation.confirmCancelled',
    'moderation.mutedByHostTitle',
    'moderation.mutedByHostDetail',
    'moderation.handLoweredByHostTitle',
    'moderation.handLoweredByHostDetail',
    'moderation.hostMutedPeer',
    'moderation.hostMutedAll',
    'moderation.hostMutedAllNone',
    'moderation.hostLoweredHand',
    'moderation.hostLoweredAllHands',
    'moderation.hostLoweredAllHandsNone',
    'moderation.hostKickedPeer',
    'moderation.hostKickedDetail',
    'moderation.undoKick',
    'moderation.undoKickAria',
    'moderation.hostUnkickedPeer',
  ];
  for (const key of keys) {
    const en = MESSAGES_EN_HUD[key];
    const ko = MESSAGES_KO_HUD[key];
    assert.ok(typeof en === 'string' && en.trim().length > 0, `Missing EN key: ${key}`);
    assert.ok(!HANGUL.test(en), `Hangul leaked in EN key ${key}: ${en}`);
    assert.ok(typeof ko === 'string' && ko.trim().length > 0, `Missing KO key: ${key}`);
    assert.ok(HANGUL.test(ko), `Expected Korean in KO key ${key}: ${ko}`);
  }
});

function createFocusableHostModDom() {
  const doc = {
    body: null,
    activeElement: null,
    contains(node) {
      return Boolean(node && node.isConnected !== false);
    },
    createElement(tag) {
      return makeEl(tag);
    },
  };

  function makeEl(tagName, id = '') {
    const el = makeMockElement(tagName, id);
    el.isConnected = true;
    el.inert = false;
    el.parentElement = null;
    el.ownerDocument = doc;
    el.lastFocusOptions = null;
    const origAppend = el.append;
    el.append = (...nodes) => {
      for (const node of nodes) {
        if (node) node.parentElement = el;
      }
      origAppend(...nodes);
    };
    el.contains = (node) => {
      if (!node) return false;
      if (node === el) return true;
      return el.children.some((child) => child.contains?.(node));
    };
    el.focus = (opts) => {
      el.lastFocusOptions = opts ?? null;
      doc.activeElement = el;
    };
    return el;
  }

  doc.body = makeEl('body', 'body');
  doc.activeElement = doc.body;
  const canvas = makeEl('canvas', 'world');
  doc.body.append(canvas);
  return { doc, makeEl, canvas };
}

test('syncVisitorHostActions preserves focus in Roster row on mute disable, lower-hand hide, and host revocation', () => {
  setLocale('en');
  const { doc, makeEl, canvas } = createFocusableHostModDom();
  const createVoiceIcon = (id, cls) => {
    const el = makeEl('svg');
    el.className = cls;
    el.dataset.icon = id;
    return el;
  };
  const row = createVisitorActionRows(doc, { t, createVoiceIcon, playerName: 'Carlos' });
  doc.body.append(row.actions);

  let focusWorldCalls = 0;
  const focusWorld = () => {
    focusWorldCalls += 1;
    canvas.focus({ preventScroll: true });
  };

  const peer = { id: 'peer-1', name: 'Carlos', mic: true, handRaised: true };
  syncVisitorHostActions(row, peer, { own: false, isHost: true, translate: t, focusWorld, doc });
  assert.equal(row.hostActionsRow.hidden, false);
  assert.equal(row.hostMuteButton.disabled, false);
  assert.equal(row.hostLowerHandButton.hidden, false);

  // 1. Disabling hostMuteButton while focused moves focus to visible hostLowerHandButton
  row.hostMuteButton.focus();
  peer.mic = false;
  syncVisitorHostActions(row, peer, { own: false, isHost: true, translate: t, focusWorld, doc });
  assert.equal(row.hostMuteButton.disabled, true);
  assert.equal(doc.activeElement, row.hostLowerHandButton);
  assert.notEqual(doc.activeElement, doc.body);

  // 2. Hiding hostLowerHandButton while focused moves focus to hostKickButton
  peer.handRaised = false;
  syncVisitorHostActions(row, peer, { own: false, isHost: true, translate: t, focusWorld, doc });
  assert.equal(row.hostLowerHandButton.hidden, true);
  assert.equal(doc.activeElement, row.hostKickButton);

  // 3. Disabling hostMuteButton when hostLowerHandButton is hidden moves focus to hostKickButton
  peer.mic = true;
  syncVisitorHostActions(row, peer, { own: false, isHost: true, translate: t, focusWorld, doc });
  row.hostMuteButton.focus();
  peer.mic = false;
  syncVisitorHostActions(row, peer, { own: false, isHost: true, translate: t, focusWorld, doc });
  assert.equal(row.hostMuteButton.disabled, true);
  assert.equal(doc.activeElement, row.hostKickButton);

  // 4. Hiding hostActionsRow (host revocation) moves focus to blockButton
  row.hostKickButton.focus();
  syncVisitorHostActions(row, peer, { own: false, isHost: false, translate: t, focusWorld, doc });
  assert.equal(row.hostActionsRow.hidden, true);
  assert.equal(doc.activeElement, row.blockButton);

  // 5. Hiding hostActionsRow when blockButton & muteButton are unavailable falls back to focusWorld
  syncVisitorHostActions(row, peer, { own: false, isHost: true, translate: t, focusWorld, doc });
  row.blockButton.disabled = true;
  row.muteButton.hidden = true;
  row.hostKickButton.focus();
  syncVisitorHostActions(row, peer, { own: false, isHost: false, translate: t, focusWorld, doc });
  assert.equal(row.hostActionsRow.hidden, true);
  assert.equal(focusWorldCalls, 1);
  assert.equal(doc.activeElement, canvas);
});

test('syncVisitorHostActions keeps focus inside Visitor Action Card using closeBtn ahead of focusWorld', () => {
  setLocale('en');
  const { doc, makeEl, canvas } = createFocusableHostModDom();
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

  let focusWorldCalls = 0;
  const focusWorld = () => {
    focusWorldCalls += 1;
    canvas.focus({ preventScroll: true });
  };

  const peer = { id: 'peer-2', name: 'Elena', mic: false, handRaised: true };
  syncVisitorHostActions(card, peer, { own: false, isHost: true, translate: t, focusWorld, doc });

  // 1. Hiding hostLowerHandButton when other row buttons are disabled moves focus to card.closeBtn
  card.hostCoHostButton.disabled = true;
  card.hostTransferButton.disabled = true;
  card.hostKickButton.disabled = true;
  card.hostBanButton.disabled = true;
  card.blockButton.disabled = true;
  card.muteButton.hidden = true;
  card.hostLowerHandButton.focus();
  peer.handRaised = false;
  syncVisitorHostActions(card, peer, { own: false, isHost: true, translate: t, focusWorld, doc });
  assert.equal(card.hostLowerHandButton.hidden, true);
  assert.equal(doc.activeElement, card.closeBtn);
  assert.equal(focusWorldCalls, 0);

  // 2. Disabling hostMuteButton when other row buttons are disabled moves focus to card.closeBtn
  peer.mic = true;
  syncVisitorHostActions(card, peer, { own: false, isHost: true, translate: t, focusWorld, doc });
  card.hostMuteButton.focus();
  peer.mic = false;
  syncVisitorHostActions(card, peer, { own: false, isHost: true, translate: t, focusWorld, doc });
  assert.equal(card.hostMuteButton.disabled, true);
  assert.equal(doc.activeElement, card.closeBtn);
  assert.equal(focusWorldCalls, 0);

  // 3. Hiding hostActionsRow when blockButton & muteButton are unavailable moves focus to card.closeBtn
  card.hostKickButton.disabled = false;
  card.hostKickButton.focus();
  syncVisitorHostActions(card, peer, { own: false, isHost: false, translate: t, focusWorld, doc });
  assert.equal(card.hostActionsRow.hidden, true);
  assert.equal(doc.activeElement, card.closeBtn);
  assert.equal(focusWorldCalls, 0);

  // 4. If closeBtn is also unavailable, falls back to focusWorld
  syncVisitorHostActions(card, peer, { own: false, isHost: true, translate: t, focusWorld, doc });
  card.closeBtn.disabled = true;
  card.hostKickButton.focus();
  syncVisitorHostActions(card, peer, { own: false, isHost: false, translate: t, focusWorld, doc });
  assert.equal(card.hostActionsRow.hidden, true);
  assert.equal(focusWorldCalls, 1);
  assert.equal(doc.activeElement, canvas);
});

test('host confirmation helpers persist past 4000 ms, clear sibling on arm, cancel on Escape or blur, and reset on peer switch', (ctx) => {
  ctx.mock.timers.enable({ apis: ['setTimeout'] });
  setLocale('en');
  const { doc, makeEl } = createFocusableHostModDom();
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

  const peerA = { id: 'peer-a', name: 'Carlos', mic: true, handRaised: false };
  const peerB = { id: 'peer-b', name: 'Elena', mic: false, handRaised: false };
  const others = new Map([
    [peerA.id, peerA],
    [peerB.id, peerB],
  ]);
  let activePeerId = peerA.id;
  const log = [];
  const announcements = [];

  bindVisitorControlHandlers(card, {
    getPeerId: () => activePeerId,
    others,
    blockedPeers: new Set(),
    getVoice: () => null,
    isFollowing: () => false,
    locateVisitor: () => {},
    toggleFollowVisitor: () => {},
    requestTeleport: () => {},
    startDirectMessage: () => {},
    requestRing: () => {},
    syncVisitorMute: () => {},
    setPeerBlocked: () => {},
    syncVisitorVolume: () => {},
    requestHostTransfer: (id) => log.push(['transfer', id]),
    requestHostKickPeer: (id) => log.push(['kick', id]),
    onBeforeTransferHost: (id) => log.push(['before_transfer', id]),
    onBeforeKick: (id) => log.push(['before_kick', id]),
    translate: t,
    announcer: {
      announcePolite(text, opts) {
        announcements.push({ text, opts });
      },
    },
  });

  syncVisitorHostActions(card, peerA, { own: false, isHost: true, translate: t, doc });
  const initialTransferTitle = card.hostTransferButton.title;
  const initialKickTitle = card.hostKickButton.title;

  // Arm transfer at t = 0
  card.hostTransferButton.click();
  assert.equal(card.hostTransferButton.dataset.confirm, 'true');
  assert.equal(card.hostTransferButton.dataset.confirmId, peerA.id);
  assert.equal(card.hostKickButton.dataset.confirm, undefined);
  assert.equal(announcements.at(-1).opts.dedupeKey, 'host-transfer-confirm');

  // Re-syncing for the same peer preserves armed confirmation state
  syncVisitorHostActions(card, peerA, { own: false, isHost: true, translate: t, doc });
  assert.equal(card.hostTransferButton.dataset.confirm, 'true');
  assert.equal(card.hostTransferButton.dataset.confirmId, peerA.id);
  assert.equal(card.hostTransferButton.textContent, t('moderation.makeHostConfirm'));

  // Transfer stays armed beyond 4000 ms (no content-imposed time limit)
  ctx.mock.timers.tick(10_000);
  assert.equal(card.hostTransferButton.dataset.confirm, 'true');
  assert.equal(card.hostTransferButton.dataset.confirmId, peerA.id);

  // Arming kick clears the sibling transfer confirmation without touching button.title
  card.hostKickButton.focus();
  card.hostKickButton.click();
  assert.equal(card.hostKickButton.dataset.confirm, 'true');
  assert.equal(card.hostKickButton.dataset.confirmId, peerA.id);
  assert.equal(card.hostTransferButton.dataset.confirm, undefined);
  assert.equal(card.hostTransferButton.dataset.confirmId, undefined);
  assert.equal(card.hostTransferButton.textContent, t('moderation.makeHost'));
  assert.equal(
    card.hostTransferButton.getAttribute('aria-label'),
    t('moderation.makeHostAria', { name: peerA.name }),
  );
  assert.equal(card.hostTransferButton.title, initialTransferTitle);
  assert.equal(announcements.at(-1).opts.dedupeKey, 'host-kick-confirm');

  // Kick also stays armed beyond 4000 ms
  ctx.mock.timers.tick(10_000);
  assert.equal(card.hostKickButton.dataset.confirm, 'true');
  assert.equal(card.hostKickButton.dataset.confirmId, peerA.id);

  // Escape on armed kick button cancels confirmation, stops propagation, keeps focus, and announces politely
  let prevented = false;
  let stopped = false;
  card.hostKickButton.dispatchEvent({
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
  assert.equal(doc.activeElement, card.hostKickButton);
  assert.equal(card.hostKickButton.dataset.confirm, undefined);
  assert.equal(card.hostKickButton.dataset.confirmId, undefined);
  assert.equal(card.hostKickButton.textContent, t('moderation.kick'));
  assert.equal(
    card.hostKickButton.getAttribute('aria-label'),
    t('moderation.kickAria', { name: peerA.name }),
  );
  assert.equal(card.hostKickButton.title, initialKickTitle);
  assert.equal(announcements.at(-1).text, t('moderation.confirmCancelled'));
  assert.equal(announcements.at(-1).opts.dedupeKey, 'host-kick-confirm-cancel');

  // Blur on armed kick button cancels confirmation silently (no announcement)
  card.hostKickButton.click();
  assert.equal(card.hostKickButton.dataset.confirm, 'true');
  const announceCountBeforeBlur = announcements.length;
  card.hostKickButton.dispatchEvent({ type: 'blur' });
  assert.equal(card.hostKickButton.dataset.confirm, undefined);
  assert.equal(card.hostKickButton.dataset.confirmId, undefined);
  assert.equal(card.hostKickButton.textContent, t('moderation.kick'));
  assert.equal(
    card.hostKickButton.getAttribute('aria-label'),
    t('moderation.kickAria', { name: peerA.name }),
  );
  assert.equal(announcements.length, announceCountBeforeBlur);

  // Re-arm kick for peerA, then switch sync to peerB -> resets confirmation state
  card.hostKickButton.click();
  assert.equal(card.hostKickButton.dataset.confirm, 'true');
  assert.equal(card.hostKickButton.dataset.confirmId, peerA.id);
  activePeerId = peerB.id;
  syncVisitorHostActions(card, peerB, { own: false, isHost: true, translate: t, doc });
  assert.equal(card.hostKickButton.dataset.confirm, undefined);
  assert.equal(card.hostKickButton.dataset.confirmId, undefined);
  assert.equal(card.hostKickButton.textContent, t('moderation.kick'));
  assert.equal(
    card.hostKickButton.getAttribute('aria-label'),
    t('moderation.kickAria', { name: peerB.name }),
  );
  assert.equal(card.hostKickButton.title, t('moderation.kickAria', { name: peerB.name }));

  // Arm kick for peerB, then lose host privileges -> dataset cleared on both buttons
  card.hostKickButton.click();
  assert.equal(card.hostKickButton.dataset.confirm, 'true');
  syncVisitorHostActions(card, peerB, { own: false, isHost: false, translate: t, doc });
  assert.equal(card.hostTransferButton.dataset.confirm, undefined);
  assert.equal(card.hostTransferButton.dataset.confirmId, undefined);
  assert.equal(card.hostKickButton.dataset.confirm, undefined);
  assert.equal(card.hostKickButton.dataset.confirmId, undefined);
  assert.deepEqual(log, []);

  // Re-grant host and verify two-step kick still executes on second click
  syncVisitorHostActions(card, peerB, { own: false, isHost: true, translate: t, doc });
  card.hostKickButton.click();
  assert.equal(card.hostKickButton.dataset.confirm, 'true');
  card.hostKickButton.click();
  assert.equal(card.hostKickButton.dataset.confirm, undefined);
  assert.deepEqual(log, [
    ['before_kick', peerB.id],
    ['kick', peerB.id],
  ]);
});

test('host confirmation click handler preserves null guards when translate, announcer, or live peer is missing', (ctx) => {
  ctx.mock.timers.enable({ apis: ['setTimeout'] });
  setLocale('en');
  const { doc, makeEl } = createFocusableHostModDom();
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

  const others = new Map([['peer-nameless', { id: 'peer-nameless' }]]);
  let activePeerId = 'peer-nameless';
  const kicks = [];

  // Bind without translate or announcer and with missing hostTransferButton
  bindVisitorControlHandlers(
    { ...card, hostTransferButton: null },
    {
      getPeerId: () => activePeerId,
      others,
      blockedPeers: new Set(),
      getVoice: () => null,
      isFollowing: () => false,
      locateVisitor: () => {},
      toggleFollowVisitor: () => {},
      requestTeleport: () => {},
      startDirectMessage: () => {},
      requestRing: () => {},
      syncVisitorMute: () => {},
      setPeerBlocked: () => {},
      syncVisitorVolume: () => {},
      requestHostKickPeer: (id) => kicks.push(id),
      translate: null,
      announcer: null,
    },
  );

  card.hostKickButton.textContent = 'Custom Kick';
  card.hostKickButton.setAttribute('aria-label', 'Custom Kick Aria');
  card.hostKickButton.title = 'Custom Kick Title';

  // Arming without translate still sets dataset and stays armed beyond 4000 ms
  card.hostKickButton.click();
  assert.equal(card.hostKickButton.dataset.confirm, 'true');
  assert.equal(card.hostKickButton.dataset.confirmId, 'peer-nameless');
  assert.equal(card.hostKickButton.textContent, 'Custom Kick');
  assert.equal(card.hostKickButton.getAttribute('aria-label'), 'Custom Kick Aria');
  ctx.mock.timers.tick(10_000);
  assert.equal(card.hostKickButton.dataset.confirm, 'true');
  assert.equal(card.hostKickButton.dataset.confirmId, 'peer-nameless');

  // Escape resets dataset without throwing or overwriting text, aria-label, or title
  card.hostKickButton.dispatchEvent({ type: 'keydown', key: 'Escape' });
  assert.equal(card.hostKickButton.dataset.confirm, undefined);
  assert.equal(card.hostKickButton.dataset.confirmId, undefined);
  assert.equal(card.hostKickButton.textContent, 'Custom Kick');
  assert.equal(card.hostKickButton.getAttribute('aria-label'), 'Custom Kick Aria');
  assert.equal(card.hostKickButton.title, 'Custom Kick Title');

  // Blur resets dataset without throwing or overwriting text, aria-label, or title
  card.hostKickButton.click();
  assert.equal(card.hostKickButton.dataset.confirm, 'true');
  card.hostKickButton.dispatchEvent({ type: 'blur' });
  assert.equal(card.hostKickButton.dataset.confirm, undefined);
  assert.equal(card.hostKickButton.dataset.confirmId, undefined);
  assert.equal(card.hostKickButton.textContent, 'Custom Kick');
  assert.equal(card.hostKickButton.getAttribute('aria-label'), 'Custom Kick Aria');
  assert.equal(card.hostKickButton.title, 'Custom Kick Title');

  // Missing live peer in others map: two clicks still confirm cleanly
  activePeerId = 'peer-missing';
  card.hostKickButton.click();
  assert.equal(card.hostKickButton.dataset.confirm, 'true');
  card.hostKickButton.click();
  assert.deepEqual(kicks, ['peer-missing']);
});
