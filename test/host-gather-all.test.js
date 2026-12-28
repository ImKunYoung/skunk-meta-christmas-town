import assert from 'node:assert/strict';
import { once } from 'node:events';
import fs from 'node:fs';
import { test } from 'node:test';
import WebSocket from 'ws';
import { createCityServer } from '../server/index.js';
import { spots } from '../shared/navigation.js';
import { createBackgroundAlertController } from '../src/background-alerts.js';
import { createHudRoomSwitcherController } from '../src/hud-room-switcher.js';
import { setLocale, t } from '../src/i18n.js';
import { MESSAGES_EN_HUD } from '../src/i18n-en-hud.js';
import { MESSAGES_KO_HUD } from '../src/i18n-ko-hud.js';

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
    if (waiters.length > 0) {
      const idx = waiters.findIndex((entry) => entry.predicate(packet));
      if (idx !== -1) {
        const [entry] = waiters.splice(idx, 1);
        entry.resolve(packet);
        return;
      }
    }
    queue.push(packet);
  });

  function nextPacket(predicate = () => true, timeoutMs = 4000) {
    const idx = queue.findIndex(predicate);
    if (idx !== -1) {
      return Promise.resolve(queue.splice(idx, 1)[0]);
    }
    return new Promise((resolve, reject) => {
      const entry = {
        predicate,
        resolve: (packet) => {
          clearTimeout(timer);
          resolve(packet);
        },
      };
      const timer = setTimeout(() => {
        const i = waiters.indexOf(entry);
        if (i !== -1) waiters.splice(i, 1);
        reject(new Error('Timed out waiting for WebSocket packet'));
      }, timeoutMs);
      waiters.push(entry);
    });
  }

  function expectNoPacket(predicate, waitMs = 150) {
    return new Promise((resolve, reject) => {
      const existing = queue.find(predicate);
      if (existing) {
        reject(new Error(`Unexpected packet received: ${JSON.stringify(existing)}`));
        return;
      }
      const entry = {
        predicate,
        resolve: (packet) => {
          clearTimeout(timer);
          reject(new Error(`Unexpected packet received: ${JSON.stringify(packet)}`));
        },
      };
      const timer = setTimeout(() => {
        const i = waiters.indexOf(entry);
        if (i !== -1) waiters.splice(i, 1);
        resolve();
      }, waitMs);
      waiters.push(entry);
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
    open: false,
    dataset: {},
    children,
    classList: {
      add: (...c) => {
        for (const item of c) classes.add(item);
      },
      remove: (...c) => {
        for (const item of c) classes.delete(item);
      },
      toggle: (c, force) => {
        const next = force === undefined ? !classes.has(c) : Boolean(force);
        if (next) classes.add(c);
        else classes.delete(c);
        return next;
      },
      contains: (c) => classes.has(c),
    },
    setAttribute: (k, v) => attrs.set(k, String(v)),
    getAttribute: (k) => attrs.get(k) ?? null,
    hasAttribute: (k) => attrs.has(k),
    removeAttribute: (k) => attrs.delete(k),
    addEventListener: (type, fn) => {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    click: () => {
      for (const fn of listeners.get('click') ?? []) fn({ target: el });
    },
    focus: () => {
      el.focusCount += 1;
      if (el.ownerDocument) el.ownerDocument.activeElement = el;
    },
    focusCount: 0,
    contains: (node) => node === el || children.some((child) => child.contains(node)),
    append: (...nodes) => {
      for (const node of nodes) {
        node.parentNode = el;
        children.push(node);
      }
    },
    querySelector: (selector) => {
      if (!selector.startsWith('#')) return null;
      const targetId = selector.slice(1);
      const visit = (node) => {
        if (node.id === targetId) return node;
        for (const child of node.children) {
          const found = visit(child);
          if (found) return found;
        }
        return null;
      };
      return visit(el);
    },
    ownerDocument: null,
  };
  return el;
}

test('server gather_all invites eligible visitors, skips quiet/busy/blocked peers, and includes meeting spotId', async () => {
  const server = await startTestServer({ gatherAllCooldownMs: 200 });
  const host = connectClient(server.wsOrigin, server.origin, 'gather-room');
  const guestOpen = connectClient(server.wsOrigin, server.origin, 'gather-room');
  const guestQuiet = connectClient(server.wsOrigin, server.origin, 'gather-room');
  const guestBlockedHost = connectClient(server.wsOrigin, server.origin, 'gather-room');
  const guestHostBlocked = connectClient(server.wsOrigin, server.origin, 'gather-room');
  try {
    await Promise.all([
      host.ready(),
      guestOpen.ready(),
      guestQuiet.ready(),
      guestBlockedHost.ready(),
      guestHostBlocked.ready(),
    ]);
    host.send({ type: 'join', name: 'HostElena' });
    const hostWelcome = await host.nextPacket((p) => p.type === 'welcome');
    assert.equal(hostWelcome.roomSettings.isHost, true);

    guestOpen.send({ type: 'join', name: 'OpenGuest' });
    const openWelcome = await guestOpen.nextPacket((p) => p.type === 'welcome');

    guestQuiet.send({ type: 'join', name: 'QuietGuest' });
    await guestQuiet.nextPacket((p) => p.type === 'welcome');

    guestBlockedHost.send({ type: 'join', name: 'BlockedHostGuest' });
    await guestBlockedHost.nextPacket((p) => p.type === 'welcome');

    guestHostBlocked.send({ type: 'join', name: 'HostBlockedGuest' });
    const hostBlockedWelcome = await guestHostBlocked.nextPacket((p) => p.type === 'welcome');

    // Configure unavailable states
    guestQuiet.send({ type: 'quiet_mode', enabled: true });
    await host.nextPacket((p) => p.type === 'quiet_mode' && p.enabled === true);

    guestBlockedHost.send({
      type: 'block_peer',
      targetId: hostWelcome.self.id,
      blocked: true,
    });
    await guestBlockedHost.nextPacket((p) => p.type === 'block_peer' && p.blocked === true);

    host.send({
      type: 'block_peer',
      targetId: hostBlockedWelcome.self.id,
      blocked: true,
    });
    await host.nextPacket((p) => p.type === 'block_peer' && p.blocked === true);

    // Move host to a meeting spot via teleport
    const meetingSpot = spots.find((s) => s.kind === 'meeting');
    assert.ok(meetingSpot, 'Expected at least one meeting spot in district');
    host.send({ type: 'teleport', targetType: 'spot', spotId: meetingSpot.id });
    const hostTp = await host.nextPacket((p) => p.type === 'teleport');
    assert.equal(hostTp.spotId, meetingSpot.id);

    // Trigger gather_all
    host.send({ type: 'gather_all' });
    const sent = await host.nextPacket((p) => p.type === 'gather_sent');
    assert.equal(sent.invitedCount, 1);
    assert.equal(sent.skippedCount, 3);
    assert.equal(sent.cooldownMs, 200);

    const invite = await guestOpen.nextPacket((p) => p.type === 'gather_invite');
    assert.equal(invite.hostId, hostWelcome.self.id);
    assert.equal(invite.hostName, 'HostElena');
    assert.equal(invite.spotId, meetingSpot.id);
    assert.ok(Number.isFinite(invite.x));
    assert.ok(Number.isFinite(invite.north));
    assert.ok(Number.isFinite(invite.floor));

    // Unavailable peers must not receive gather_invite
    await Promise.all([
      guestQuiet.expectNoPacket((p) => p.type === 'gather_invite'),
      guestBlockedHost.expectNoPacket((p) => p.type === 'gather_invite'),
      guestHostBlocked.expectNoPacket((p) => p.type === 'gather_invite'),
    ]);

    // Accepting the invite teleports the visitor to the meeting spot
    guestOpen.send({ type: 'teleport', targetType: 'spot', spotId: invite.spotId });
    const guestTp = await guestOpen.nextPacket((p) => p.type === 'teleport');
    assert.equal(guestTp.spotId, meetingSpot.id);
    assert.equal(openWelcome.self.id !== hostWelcome.self.id, true);
  } finally {
    await Promise.all([
      host.close(true),
      guestOpen.close(true),
      guestQuiet.close(true),
      guestBlockedHost.close(true),
      guestHostBlocked.close(true),
    ]);
    await server.stop();
  }
});

test('server gather_all enforces authorization (non-host and auto-overflow rooms) and room cooldown', async () => {
  const server = await startTestServer({ gatherAllCooldownMs: 250 });
  const mainVisitor = connectClient(server.wsOrigin, server.origin, 'main');
  const host = connectClient(server.wsOrigin, server.origin, 'cooldown-room');
  const guest = connectClient(server.wsOrigin, server.origin, 'cooldown-room');
  try {
    await Promise.all([mainVisitor.ready(), host.ready(), guest.ready()]);
    mainVisitor.send({ type: 'join', name: 'MainVisitor' });
    await mainVisitor.nextPacket((p) => p.type === 'welcome');

    // Auto-overflow room rejects gather_all
    mainVisitor.send({ type: 'gather_all' });
    const mainRejected = await mainVisitor.nextPacket((p) => p.type === 'gather_rejected');
    assert.equal(mainRejected.reason, 'not_host');

    host.send({ type: 'join', name: 'HostRosa' });
    await host.nextPacket((p) => p.type === 'welcome');
    guest.send({ type: 'join', name: 'GuestMateo' });
    await guest.nextPacket((p) => p.type === 'welcome');

    // Non-host in custom room is rejected
    guest.send({ type: 'gather_all' });
    const guestRejected = await guest.nextPacket((p) => p.type === 'gather_rejected');
    assert.equal(guestRejected.reason, 'not_host');

    // Host first gather succeeds
    host.send({ type: 'gather_all' });
    const firstSent = await host.nextPacket((p) => p.type === 'gather_sent');
    assert.equal(firstSent.invitedCount, 1);
    const firstInvite = await guest.nextPacket((p) => p.type === 'gather_invite');
    assert.equal(firstInvite.hostName, 'HostRosa');

    // Immediate second gather is rejected with cooldown and retryAfterMs
    host.send({ type: 'gather_all' });
    const cooldownRejected = await host.nextPacket((p) => p.type === 'gather_rejected');
    assert.equal(cooldownRejected.reason, 'cooldown');
    assert.ok(Number.isFinite(cooldownRejected.retryAfterMs) && cooldownRejected.retryAfterMs > 0);

    // Wait for cooldown to expire, then gather succeeds again
    await new Promise((resolve) => setTimeout(resolve, 280));
    host.send({ type: 'gather_all' });
    const secondSent = await host.nextPacket((p) => p.type === 'gather_sent');
    assert.equal(secondSent.invitedCount, 1);
  } finally {
    await Promise.all([mainVisitor.close(true), host.close(true), guest.close(true)]);
    await server.stop();
  }
});

test('server gather_all rejects Busy or Quiet hosts with host_unavailable without consuming cooldown', async () => {
  const server = await startTestServer({ gatherAllCooldownMs: 30_000 });
  const host = connectClient(server.wsOrigin, server.origin, 'unavailable-host-room');
  const guest = connectClient(server.wsOrigin, server.origin, 'unavailable-host-room');
  try {
    await Promise.all([host.ready(), guest.ready()]);
    host.send({ type: 'join', name: 'HostBusy' });
    const hostWelcome = await host.nextPacket((p) => p.type === 'welcome');
    assert.equal(hostWelcome.roomSettings.isHost, true);

    guest.send({ type: 'join', name: 'GuestVisitor' });
    await guest.nextPacket((p) => p.type === 'welcome');

    // Host switches to Busy
    host.send({ type: 'status', status: 'busy' });
    await guest.nextPacket((p) => p.type === 'status' && p.status === 'busy');

    host.send({ type: 'gather_all' });
    const busyRejected = await host.nextPacket((p) => p.type === 'gather_rejected');
    assert.equal(busyRejected.reason, 'host_unavailable');
    await guest.expectNoPacket((p) => p.type === 'gather_invite');

    // Host returns to Active, then enables Quiet mode
    host.send({ type: 'status', status: 'active' });
    await guest.nextPacket((p) => p.type === 'status' && p.status === 'active');
    host.send({ type: 'quiet_mode', enabled: true });
    await guest.nextPacket((p) => p.type === 'quiet_mode' && p.enabled === true);

    host.send({ type: 'gather_all' });
    const quietRejected = await host.nextPacket((p) => p.type === 'gather_rejected');
    assert.equal(quietRejected.reason, 'host_unavailable');
    await guest.expectNoPacket((p) => p.type === 'gather_invite');

    // Host disables Quiet mode: cooldown was never consumed, so gather_all succeeds immediately
    host.send({ type: 'quiet_mode', enabled: false });
    await guest.nextPacket((p) => p.type === 'quiet_mode' && p.enabled === false);

    host.send({ type: 'gather_all' });
    const sent = await host.nextPacket((p) => p.type === 'gather_sent');
    assert.equal(sent.invitedCount, 1);
    const invite = await guest.nextPacket((p) => p.type === 'gather_invite');
    assert.equal(invite.hostId, hostWelcome.self.id);

    // Visitor accepting a player teleport to the available host succeeds (not target_unavailable)
    guest.send({ type: 'teleport', targetType: 'player', playerId: invite.hostId });
    const guestTp = await guest.nextPacket((p) => p.type === 'teleport');
    assert.equal(guestTp.type, 'teleport');
  } finally {
    await Promise.all([host.close(true), guest.close(true)]);
    await server.stop();
  }
});

test('hud-room-switcher renders gather-all button only for custom-room host and manages cooldown + focus restoration', () => {
  setLocale('en');
  const doc = { activeElement: null };
  const switcherEl = makeMockElement('details', 'hud-room-switcher');
  const summaryEl = makeMockElement('summary', 'hud-room-summary');
  const hostControlsEl = makeMockElement('div', 'hud-room-host-controls');
  const gatherAllEl = makeMockElement('button', 'hud-room-gather-all');
  const gatherStatusEl = makeMockElement('p', 'hud-room-gather-status');
  const muteAllEl = makeMockElement('button', 'hud-room-mute-all');
  const lowerAllHandsEl = makeMockElement('button', 'hud-room-lower-all-hands');
  for (const el of [
    switcherEl,
    summaryEl,
    hostControlsEl,
    gatherAllEl,
    gatherStatusEl,
    muteAllEl,
    lowerAllHandsEl,
  ]) {
    el.ownerDocument = doc;
  }
  hostControlsEl.append(gatherAllEl, gatherStatusEl, muteAllEl, lowerAllHandsEl);
  switcherEl.append(summaryEl, hostControlsEl);

  let nowMs = 10_000;
  const timers = new Map();
  let timerId = 0;
  let gatherClicks = 0;
  let state = {
    hasSelf: true,
    sessionName: 'Elena',
    activeRoomId: 'team-tour',
    roomSummary: null,
    roomFetchFailed: false,
    roomSettings: { unlisted: false, locked: false, hasPasscode: false, isHost: true, topic: '' },
  };

  const controller = createHudRoomSwitcherController({
    switcherEl,
    summaryEl,
    formatRoomName: (id) => id,
    findNextOpenOverflowRoom: () => 'main',
    onGatherAll: () => {
      gatherClicks += 1;
    },
    now: () => nowMs,
    setTimeoutFn: (fn, delay) => {
      const id = ++timerId;
      timers.set(id, { fn, delay });
      return id;
    },
    clearTimeoutFn: (id) => {
      timers.delete(id);
    },
    getState: () => state,
  });

  assert.equal(hostControlsEl.hidden, false);
  assert.equal(gatherAllEl.textContent, 'Gather everyone here');
  assert.equal(gatherAllEl.disabled, false);
  assert.equal(gatherStatusEl.hidden, true);

  // Clicking triggers onGatherAll
  gatherAllEl.focus();
  assert.equal(doc.activeElement, gatherAllEl);
  gatherAllEl.click();
  assert.equal(gatherClicks, 1);

  // Applying cooldown disables button, restores focus away from disabled button, and shows status
  controller.handleGatherCooldown(30_000);
  assert.equal(gatherAllEl.disabled, true);
  assert.equal(doc.activeElement, muteAllEl);
  assert.equal(gatherStatusEl.hidden, false);
  assert.equal(gatherStatusEl.textContent, 'Gather available in 30s');

  // Clicking while on cooldown is ignored
  gatherAllEl.click();
  assert.equal(gatherClicks, 1);

  // Switching to Korean updates labels cleanly
  setLocale('ko');
  controller.render({ announce: false });
  assert.equal(gatherAllEl.textContent, '모두 여기로 모으기');
  assert.ok(HANGUL.test(gatherStatusEl.textContent));

  // Advancing past cooldown re-enables button and hides status
  nowMs += 30_000;
  for (const entry of Array.from(timers.values())) entry.fn();
  assert.equal(gatherAllEl.disabled, false);
  assert.equal(gatherStatusEl.hidden, true);

  // Auto-overflow room hides host controls
  state = {
    ...state,
    activeRoomId: 'main',
    roomSettings: { ...state.roomSettings, isHost: true },
  };
  controller.render({ announce: false });
  assert.equal(hostControlsEl.hidden, true);
  setLocale('en');
});

test('hud-room-switcher disables gather-all with localized hint and restores focus when host is Busy or in Quiet mode', () => {
  setLocale('en');
  const doc = { activeElement: null };
  const switcherEl = makeMockElement('details', 'hud-room-switcher');
  const summaryEl = makeMockElement('summary', 'hud-room-summary');
  const hostControlsEl = makeMockElement('div', 'hud-room-host-controls');
  const gatherAllEl = makeMockElement('button', 'hud-room-gather-all');
  const gatherStatusEl = makeMockElement('p', 'hud-room-gather-status');
  const muteAllEl = makeMockElement('button', 'hud-room-mute-all');
  const lowerAllHandsEl = makeMockElement('button', 'hud-room-lower-all-hands');
  for (const el of [
    switcherEl,
    summaryEl,
    hostControlsEl,
    gatherAllEl,
    gatherStatusEl,
    muteAllEl,
    lowerAllHandsEl,
  ]) {
    el.ownerDocument = doc;
  }
  hostControlsEl.append(gatherAllEl, gatherStatusEl, muteAllEl, lowerAllHandsEl);
  switcherEl.append(summaryEl, hostControlsEl);

  let nowMs = 10_000;
  let gatherClicks = 0;
  let state = {
    hasSelf: true,
    sessionName: 'Elena',
    activeRoomId: 'team-tour',
    roomSummary: null,
    roomFetchFailed: false,
    roomSettings: { unlisted: false, locked: false, hasPasscode: false, isHost: true, topic: '' },
    quietMode: false,
    selfStatus: 'active',
  };

  const controller = createHudRoomSwitcherController({
    switcherEl,
    summaryEl,
    formatRoomName: (id) => id,
    findNextOpenOverflowRoom: () => 'main',
    onGatherAll: () => {
      gatherClicks += 1;
    },
    now: () => nowMs,
    getState: () => state,
  });

  // Focus Gather All while available, then enter Busy status
  gatherAllEl.focus();
  assert.equal(doc.activeElement, gatherAllEl);
  state = { ...state, selfStatus: 'busy' };
  controller.render({ announce: false });
  assert.equal(gatherAllEl.disabled, true);
  assert.equal(doc.activeElement, muteAllEl);
  assert.equal(gatherStatusEl.hidden, false);
  assert.equal(gatherStatusEl.textContent, MESSAGES_EN_HUD['room.hostGatherUnavailable']);

  // Click while Busy is ignored
  gatherAllEl.click();
  assert.equal(gatherClicks, 0);

  // Switch to Korean and verify localized hint
  setLocale('ko');
  controller.render({ announce: false });
  assert.equal(gatherStatusEl.textContent, MESSAGES_KO_HUD['room.hostGatherUnavailable']);
  assert.ok(HANGUL.test(gatherStatusEl.textContent));

  // Switch back to Active + Quiet mode: still disabled
  setLocale('en');
  state = { ...state, selfStatus: 'active', quietMode: true };
  controller.render({ announce: false });
  assert.equal(gatherAllEl.disabled, true);
  assert.equal(gatherStatusEl.hidden, false);
  assert.equal(gatherStatusEl.textContent, MESSAGES_EN_HUD['room.hostGatherUnavailable']);
  gatherAllEl.click();
  assert.equal(gatherClicks, 0);

  // Leave Quiet mode (Away is still available): re-enables button and hides hint
  state = { ...state, selfStatus: 'away', quietMode: false };
  controller.render({ announce: false });
  assert.equal(gatherAllEl.disabled, false);
  assert.equal(gatherStatusEl.hidden, true);
  assert.equal(gatherStatusEl.textContent, '');
  gatherAllEl.click();
  assert.equal(gatherClicks, 1);

  // Entering Busy during active cooldown keeps disabled with unavailable hint, then shows cooldown when available
  controller.handleGatherCooldown(10_000);
  state = { ...state, selfStatus: 'busy' };
  controller.render({ announce: false });
  assert.equal(gatherAllEl.disabled, true);
  assert.equal(gatherStatusEl.textContent, MESSAGES_EN_HUD['room.hostGatherUnavailable']);
  nowMs += 2_000;
  state = { ...state, selfStatus: 'active' };
  controller.render({ announce: false });
  assert.equal(gatherAllEl.disabled, true);
  assert.equal(gatherStatusEl.textContent, 'Gather available in 8s');
});

test('background-alerts records gather invite while hidden and replays on visibility restore', () => {
  const doc = { hidden: true, title: 'District' };
  const replayed = [];
  const controller = createBackgroundAlertController({
    doc,
    win: null,
    getBaseTitle: () => 'District',
    t: (key) => key,
    onReplayGather: (invite) => replayed.push(invite),
  });

  // Suppressed in Quiet mode
  assert.equal(
    controller.recordBackgroundGather({
      hostId: 'host-1',
      hostName: 'Elena',
      quietMode: true,
    }),
    false,
  );
  assert.equal(controller.getTotalUnread(), 0);

  // Recorded when available and hidden
  assert.equal(
    controller.recordBackgroundGather({
      hostId: 'host-1',
      hostName: 'Elena',
      spotId: 'plaza-meeting',
      rawArea: 'Plaza',
      area: 'Plaza',
    }),
    true,
  );
  assert.equal(controller.getTotalUnread(), 1);
  assert.equal(doc.title, '(1) District');

  // Visibility restore replays the invite
  doc.hidden = false;
  const result = controller.handleVisibilityChange({ hidden: false });
  assert.equal(result.replayedGather, true);
  assert.equal(replayed.length, 1);
  assert.equal(replayed[0].hostId, 'host-1');
  assert.equal(replayed[0].spotId, 'plaza-meeting');
  assert.equal(doc.title, 'District');
});

test('gather-all EN and KO localization keys are complete and well-formed', () => {
  const keys = [
    'room.hostGatherAll',
    'room.hostGatherCooldown',
    'room.hostGatherUnavailable',
    'gather.inviteTitle',
    'gather.inviteDetail',
    'gather.inviteDetailFallback',
    'gather.joinAction',
    'gather.joinActionAria',
    'gather.sentTitle',
    'gather.sentDetailOne',
    'gather.sentDetail',
    'gather.sentDetailWithSkippedOne',
    'gather.sentDetailWithSkipped',
    'gather.sentNoneDetail',
    'gather.cooldownTitle',
    'gather.cooldownDetail',
    'gather.hostUnavailableTitle',
    'gather.hostUnavailableDetail',
    'gather.notHostTitle',
    'gather.notHostDetail',
  ];
  for (const key of keys) {
    assert.ok(typeof MESSAGES_EN_HUD[key] === 'string' && MESSAGES_EN_HUD[key].trim().length > 0);
    assert.ok(typeof MESSAGES_KO_HUD[key] === 'string' && MESSAGES_KO_HUD[key].trim().length > 0);
    assert.ok(!HANGUL.test(MESSAGES_EN_HUD[key]), `Unexpected Hangul in EN ${key}`);
    assert.ok(HANGUL.test(MESSAGES_KO_HUD[key]), `Missing Hangul in KO ${key}`);
  }
  setLocale('en');
  assert.equal(t('gather.joinAction'), 'Join host');
  setLocale('ko');
  assert.equal(t('gather.joinAction'), '호스트에게 이동');
  setLocale('en');
});

test('hud-session gates requestHostGatherAll, handles gather_rejected host_unavailable, and dismisses gather-invite on block', () => {
  const hudSrc = fs.readFileSync(new URL('../src/hud-session.js', import.meta.url), 'utf8');

  const reqFn = hudSrc.match(/function requestHostGatherAll\(\)\s*\{[\s\S]*?\n {2}\}/);
  assert.ok(reqFn, 'Expected requestHostGatherAll in src/hud-session.js');
  assert.match(reqFn[0], /isLocalHostUnavailableForGather\(\)/);
  assert.match(reqFn[0], /gather\.hostUnavailableTitle/);

  const rejectCase = hudSrc.match(/case 'gather_rejected':\s*\{[\s\S]*?break;\s*\}/);
  assert.ok(rejectCase, 'Expected gather_rejected case in src/hud-session.js');
  assert.match(rejectCase[0], /packet\.reason === 'host_unavailable'/);
  assert.match(rejectCase[0], /gather\.hostUnavailableTitle/);
  assert.match(rejectCase[0], /gather\.hostUnavailableDetail/);

  const blockFn = hudSrc.match(/function setPeerBlocked\([^)]*\)\s*\{[\s\S]*?\n {2}\}/);
  assert.ok(blockFn, 'Expected setPeerBlocked in src/hud-session.js');
  assert.match(blockFn[0], /dismissToastByKey\(`gather-invite:\$\{id\}`\)/);
});
