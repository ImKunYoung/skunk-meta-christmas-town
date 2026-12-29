import assert from 'node:assert/strict';
import { once } from 'node:events';
import { test } from 'node:test';
import WebSocket from 'ws';
import { createCityServer } from '../server/index.js';
import { createHudRoomSwitcherController } from '../src/hud-room-switcher.js';
import { setLocale } from '../src/i18n.js';
import { startEarlyRoomJoin } from '../src/room-occupancy.js';
import { createRoomChipReconciler } from '../src/room-switcher.js';

async function startTestServer(options = {}) {
  const { publicOrigin = null, ...rest } = options;
  const parsedOrigin = typeof publicOrigin === 'string' ? new URL(publicOrigin) : publicOrigin;
  const { http, stop } = createCityServer(parsedOrigin, {
    maxConnectionsPerIp: 32,
    maxPlayersPerIp: 32,
    joinRateBurst: 64,
    joinRateIntervalMs: 500,
    ...rest,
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

  ws.on('message', (data, binary) => {
    if (binary) return;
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
      const timer = setTimeout(
        () => reject(new Error('Timed out waiting for WebSocket packet')),
        timeoutMs,
      );
      const check = (packet) => {
        if (predicate(packet)) {
          clearTimeout(timer);
          resolve(packet);
        } else {
          waiters.push(check);
        }
      };
      waiters.push(check);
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

test('unlisted custom rooms stay hidden from GET /api/rooms and totalPlayers while remaining joinable by slug', async (t) => {
  const srv = await startTestServer();
  t.after(() => srv.stop());

  const publicClient = connectClient(srv.wsOrigin, srv.origin, 'main');
  t.after(() => publicClient.close(true));
  await publicClient.ready();
  publicClient.send({ type: 'join', name: 'Marisol' });
  const mainWelcome = await publicClient.nextPacket((p) => p.type === 'welcome');
  assert.deepEqual(mainWelcome.roomSettings, {
    unlisted: false,
    locked: false,
    hasPasscode: false,
    isHost: false,
    isCoHost: false,
    hostId: null,
    coHostIds: [],
    bannedList: [],
    topic: '',
    micsLocked: false,
    chatPaused: false,
  });

  // Auto-overflow rooms ignore unlisted/passcode options
  const overflowClient = connectClient(srv.wsOrigin, srv.origin, 'main-2');
  t.after(() => overflowClient.close(true));
  await overflowClient.ready();
  overflowClient.send({
    type: 'join',
    name: 'Hector',
    unlisted: true,
    passcode: 'should-be-ignored',
  });
  const overflowWelcome = await overflowClient.nextPacket((p) => p.type === 'welcome');
  assert.deepEqual(overflowWelcome.roomSettings, {
    unlisted: false,
    locked: false,
    hasPasscode: false,
    isHost: false,
    isCoHost: false,
    hostId: null,
    coHostIds: [],
    bannedList: [],
    topic: '',
    micsLocked: false,
    chatPaused: false,
  });

  // Unlisted custom room
  const host = connectClient(srv.wsOrigin, srv.origin, 'secret-fiesta');
  t.after(() => host.close(true));
  await host.ready();
  host.send({ type: 'join', name: 'Elena', unlisted: true });
  const hostWelcome = await host.nextPacket((p) => p.type === 'welcome');
  assert.equal(hostWelcome.roomId, 'secret-fiesta');
  assert.deepEqual(hostWelcome.roomSettings, {
    unlisted: true,
    locked: false,
    hasPasscode: false,
    isHost: true,
    isCoHost: false,
    hostId: hostWelcome.self.id,
    coHostIds: [],
    bannedList: [],
    topic: '',
    micsLocked: false,
    chatPaused: false,
  });

  // Invited guest joins unlisted room directly by slug
  const guest = connectClient(srv.wsOrigin, srv.origin, 'secret-fiesta');
  t.after(() => guest.close(true));
  await guest.ready();
  guest.send({ type: 'join', name: 'Mateo' });
  const guestWelcome = await guest.nextPacket((p) => p.type === 'welcome');
  assert.equal(guestWelcome.roomId, 'secret-fiesta');
  assert.deepEqual(guestWelcome.roomSettings, {
    unlisted: true,
    locked: false,
    hasPasscode: false,
    isHost: false,
    isCoHost: false,
    hostId: hostWelcome.self.id,
    coHostIds: [],
    bannedList: [],
    topic: '',
    micsLocked: false,
    chatPaused: false,
  });

  const summary = await (await fetch(`${srv.origin}/api/rooms`)).json();
  assert.equal(
    summary.rooms.some((r) => r.id === 'secret-fiesta'),
    false,
    'unlisted room must not appear in GET /api/rooms',
  );
  assert.equal(summary.totalPlayers, 2, 'totalPlayers must count listed rooms only');
});

test('passcode-protected custom rooms reject missing/invalid passcodes, allow valid passcode, rate-limit guesses, and never leak passcodes', async (t) => {
  const srv = await startTestServer({
    joinRateBurst: 5,
    joinRateIntervalMs: 60_000,
  });
  t.after(() => srv.stop());

  const secretPass = 'cempasuchil-99';
  const host = connectClient(srv.wsOrigin, srv.origin, 'vip-plaza');
  t.after(() => host.close(true));
  await host.ready();
  host.send({ type: 'join', name: 'HostAna', passcode: secretPass });
  const hostWelcome = await host.nextPacket((p) => p.type === 'welcome');
  assert.equal(hostWelcome.roomSettings.hasPasscode, true);
  assert.equal(hostWelcome.roomSettings.isHost, true);
  assert.equal(JSON.stringify(hostWelcome).includes(secretPass), false);

  const summary = await (await fetch(`${srv.origin}/api/rooms`)).json();
  assert.equal(JSON.stringify(summary).includes(secretPass), false);
  const vipSummary = summary.rooms.find((r) => r.id === 'vip-plaza');
  assert.ok(vipSummary);
  assert.equal(vipSummary.players, 1);
  assert.equal(vipSummary.hasPasscode, true);
  assert.equal(vipSummary.locked, false);
  assert.deepEqual(vipSummary.occupantPreview, []);

  // Missing passcode -> passcode_required
  const noPassClient = connectClient(srv.wsOrigin, srv.origin, 'vip-plaza');
  await noPassClient.ready();
  noPassClient.send({ type: 'join', name: 'Guest1' });
  const noPassErr = await noPassClient.nextPacket((p) => p.type === 'error');
  assert.equal(noPassErr.code, 'passcode_required');
  assert.equal(JSON.stringify(noPassErr).includes(secretPass), false);
  await noPassClient.close();

  // Wrong passcode -> invalid_passcode
  const wrongPassClient = connectClient(srv.wsOrigin, srv.origin, 'vip-plaza');
  await wrongPassClient.ready();
  wrongPassClient.send({ type: 'join', name: 'Guest2', passcode: 'wrong-pass' });
  const wrongPassErr = await wrongPassClient.nextPacket((p) => p.type === 'error');
  assert.equal(wrongPassErr.code, 'invalid_passcode');
  assert.equal(JSON.stringify(wrongPassErr).includes(secretPass), false);
  await wrongPassClient.close();

  // Valid passcode -> welcome
  const validClient = connectClient(srv.wsOrigin, srv.origin, 'vip-plaza');
  t.after(() => validClient.close(true));
  await validClient.ready();
  validClient.send({ type: 'join', name: 'Guest3', passcode: secretPass });
  const validWelcome = await validClient.nextPacket((p) => p.type === 'welcome');
  assert.equal(validWelcome.roomId, 'vip-plaza');
  assert.equal(validWelcome.roomSettings.hasPasscode, true);
  assert.equal(validWelcome.roomSettings.isHost, false);

  const summaryAfterJoin = await (await fetch(`${srv.origin}/api/rooms`)).json();
  const vipSummaryAfterJoin = summaryAfterJoin.rooms.find((r) => r.id === 'vip-plaza');
  assert.ok(vipSummaryAfterJoin);
  assert.equal(vipSummaryAfterJoin.players, 2);
  assert.equal(vipSummaryAfterJoin.hasPasscode, true);
  assert.equal(vipSummaryAfterJoin.locked, false);
  assert.deepEqual(vipSummaryAfterJoin.occupantPreview, []);

  // Brute force attempt 5 consumes last token, attempt 6 hits join_rate_limited
  const guess4 = connectClient(srv.wsOrigin, srv.origin, 'vip-plaza');
  await guess4.ready();
  guess4.send({ type: 'join', name: 'Brute1', passcode: 'bad-1' });
  assert.equal((await guess4.nextPacket((p) => p.type === 'error')).code, 'invalid_passcode');
  await guess4.close();

  const guess5 = connectClient(srv.wsOrigin, srv.origin, 'vip-plaza');
  await guess5.ready();
  guess5.send({ type: 'join', name: 'Brute2', passcode: 'bad-2' });
  assert.equal((await guess5.nextPacket((p) => p.type === 'error')).code, 'join_rate_limited');
  await guess5.close();
});

test('host room_settings toggles lock/unlisted/passcode, blocks non-hosts, transfers host on disconnect, and allows resumeToken reconnect while locked', async (t) => {
  const srv = await startTestServer();
  t.after(() => srv.stop());

  const host = connectClient(srv.wsOrigin, srv.origin, 'club-noche');
  t.after(() => host.close(true));
  await host.ready();
  host.send({ type: 'join', name: 'Host1' });
  const hostWelcome = await host.nextPacket((p) => p.type === 'welcome');

  const guest = connectClient(srv.wsOrigin, srv.origin, 'club-noche');
  t.after(() => guest.close(true));
  await guest.ready();
  guest.send({ type: 'join', name: 'Guest1' });
  const guestWelcome = await guest.nextPacket((p) => p.type === 'welcome');
  assert.equal(guestWelcome.roomSettings.isHost, false);
  const guestResumeToken = guestWelcome.resumeToken;

  const publicSummary = await (await fetch(`${srv.origin}/api/rooms`)).json();
  const publicClub = publicSummary.rooms.find((r) => r.id === 'club-noche');
  assert.ok(publicClub);
  assert.equal(publicClub.players, 2);
  assert.equal(publicClub.locked, false);
  assert.equal(publicClub.hasPasscode, false);
  assert.deepEqual(publicClub.occupantPreview, ['Host1', 'Guest1']);

  // Non-host cannot lock room
  guest.send({ type: 'room_settings', locked: true });
  // Host locks room
  host.send({ type: 'room_settings', locked: true });
  const hostLocked = await host.nextPacket((p) => p.type === 'room_settings');
  const guestLocked = await guest.nextPacket((p) => p.type === 'room_settings');
  assert.deepEqual(hostLocked.roomSettings, {
    unlisted: false,
    locked: true,
    hasPasscode: false,
    isHost: true,
    isCoHost: false,
    hostId: hostWelcome.self.id,
    coHostIds: [],
    bannedList: [],
    topic: '',
    micsLocked: false,
    chatPaused: false,
  });
  assert.deepEqual(guestLocked.roomSettings, {
    unlisted: false,
    locked: true,
    hasPasscode: false,
    isHost: false,
    isCoHost: false,
    hostId: hostWelcome.self.id,
    coHostIds: [],
    bannedList: [],
    topic: '',
    micsLocked: false,
    chatPaused: false,
  });

  const lockedSummary = await (await fetch(`${srv.origin}/api/rooms`)).json();
  const lockedClub = lockedSummary.rooms.find((r) => r.id === 'club-noche');
  assert.ok(lockedClub);
  assert.equal(lockedClub.players, 2);
  assert.equal(lockedClub.locked, true);
  assert.equal(lockedClub.hasPasscode, false);
  assert.deepEqual(lockedClub.occupantPreview, []);

  // New visitor blocked with room_locked
  const outsider = connectClient(srv.wsOrigin, srv.origin, 'club-noche');
  await outsider.ready();
  outsider.send({ type: 'join', name: 'Outsider' });
  const lockedErr = await outsider.nextPacket((p) => p.type === 'error');
  assert.equal(lockedErr.code, 'room_locked');
  await outsider.close();

  // Existing guest drops unexpectedly and resumes with resumeToken even while locked
  await guest.close(false);
  const resumedGuest = connectClient(srv.wsOrigin, srv.origin, 'club-noche');
  t.after(() => resumedGuest.close(true));
  await resumedGuest.ready();
  resumedGuest.send({ type: 'join', name: 'Guest1', resumeToken: guestResumeToken });
  const resumedWelcome = await resumedGuest.nextPacket((p) => p.type === 'welcome');
  assert.equal(resumedWelcome.resumed, true);
  assert.equal(resumedWelcome.roomSettings.locked, true);
  assert.equal(resumedWelcome.roomSettings.isHost, false);

  // Host leaves -> hostId transfers to resumedGuest
  await host.close(true);
  const promoted = await resumedGuest.nextPacket((p) => p.type === 'room_settings');
  assert.equal(promoted.roomSettings.isHost, true);

  // New host sets passcode while room is still locked (both restrictions active)
  resumedGuest.send({ type: 'room_settings', passcode: 'new-secret' });
  const bothRestricted = await resumedGuest.nextPacket((p) => p.type === 'room_settings');
  assert.deepEqual(bothRestricted.roomSettings, {
    unlisted: false,
    locked: true,
    hasPasscode: true,
    isHost: true,
    isCoHost: false,
    hostId: resumedWelcome.self.id,
    coHostIds: [],
    bannedList: [],
    topic: '',
    micsLocked: false,
    chatPaused: false,
  });
  const bothRestrictedSummary = await (await fetch(`${srv.origin}/api/rooms`)).json();
  const bothRestrictedClub = bothRestrictedSummary.rooms.find((r) => r.id === 'club-noche');
  assert.ok(bothRestrictedClub);
  assert.equal(bothRestrictedClub.players, 1);
  assert.equal(bothRestrictedClub.locked, true);
  assert.equal(bothRestrictedClub.hasPasscode, true);
  assert.deepEqual(bothRestrictedClub.occupantPreview, []);

  // New host unlocks while passcode remains set -> occupantPreview stays suppressed
  resumedGuest.send({ type: 'room_settings', locked: false });
  const updated = await resumedGuest.nextPacket((p) => p.type === 'room_settings');
  assert.deepEqual(updated.roomSettings, {
    unlisted: false,
    locked: false,
    hasPasscode: true,
    isHost: true,
    isCoHost: false,
    hostId: resumedWelcome.self.id,
    coHostIds: [],
    bannedList: [],
    topic: '',
    micsLocked: false,
    chatPaused: false,
  });
  const passcodeOnlySummary = await (await fetch(`${srv.origin}/api/rooms`)).json();
  const passcodeOnlyClub = passcodeOnlySummary.rooms.find((r) => r.id === 'club-noche');
  assert.ok(passcodeOnlyClub);
  assert.equal(passcodeOnlyClub.players, 1);
  assert.equal(passcodeOnlyClub.locked, false);
  assert.equal(passcodeOnlyClub.hasPasscode, true);
  assert.deepEqual(passcodeOnlyClub.occupantPreview, []);

  // Clearing passcode makes room public again -> occupantPreview resumes non-quiet visitor names
  resumedGuest.send({ type: 'room_settings', passcode: '' });
  const reopened = await resumedGuest.nextPacket((p) => p.type === 'room_settings');
  assert.deepEqual(reopened.roomSettings, {
    unlisted: false,
    locked: false,
    hasPasscode: false,
    isHost: true,
    isCoHost: false,
    hostId: resumedWelcome.self.id,
    coHostIds: [],
    bannedList: [],
    topic: '',
    micsLocked: false,
    chatPaused: false,
  });
  const quietVisitor = connectClient(srv.wsOrigin, srv.origin, 'club-noche');
  t.after(() => quietVisitor.close(true));
  await quietVisitor.ready();
  quietVisitor.send({ type: 'join', name: 'QuietGuest' });
  await quietVisitor.nextPacket((p) => p.type === 'welcome');
  quietVisitor.send({ type: 'quiet_mode', enabled: true });
  await quietVisitor.nextPacket((p) => p.type === 'quiet_mode' && p.enabled === true);

  const reopenedSummary = await (await fetch(`${srv.origin}/api/rooms`)).json();
  const reopenedClub = reopenedSummary.rooms.find((r) => r.id === 'club-noche');
  assert.ok(reopenedClub);
  assert.equal(reopenedClub.players, 2);
  assert.equal(reopenedClub.locked, false);
  assert.equal(reopenedClub.hasPasscode, false);
  assert.deepEqual(reopenedClub.occupantPreview, ['Guest1']);
});

test('GET /api/rooms caps occupantPreview at 4 and omits quiet-mode players while preserving player counts', async (t) => {
  const srv = await startTestServer();
  t.after(() => srv.stop());

  const names = ['Ana', 'Beto', 'Ceci', 'Dante', 'Eva', 'Fede'];
  const clients = [];
  for (const name of names) {
    const client = connectClient(srv.wsOrigin, srv.origin, 'main');
    t.after(() => client.close(true));
    await client.ready();
    client.send({ type: 'join', name });
    await client.nextPacket((p) => p.type === 'welcome');
    clients.push(client);
  }

  // Enable quiet mode for Beto
  clients[1].send({ type: 'quiet_mode', enabled: true });
  await clients[1].nextPacket((p) => p.type === 'quiet_mode' && p.enabled === true);

  const summary = await (await fetch(`${srv.origin}/api/rooms`)).json();
  const mainRoom = summary.rooms.find((r) => r.id === 'main');
  assert.equal(mainRoom.players, 6);
  assert.deepEqual(mainRoom.occupantPreview, ['Ana', 'Ceci', 'Dante', 'Eva']);
  assert.equal(mainRoom.occupantPreview.includes('Beto'), false);
});

test('reclaiming an empty custom room resets unlisted, locked, and passcode state cleanly', async (t) => {
  const srv = await startTestServer();
  t.after(() => srv.stop());

  const host1 = connectClient(srv.wsOrigin, srv.origin, 'reclaim-test');
  await host1.ready();
  host1.send({ type: 'join', name: 'HostOne', unlisted: true, passcode: 'old-secret' });
  await host1.nextPacket((p) => p.type === 'welcome');
  host1.send({ type: 'room_settings', locked: true });
  await host1.nextPacket((p) => p.type === 'room_settings');

  // Explicit leave leaves 0 players and 0 resumeSessions
  await host1.close(true);

  // Next visitor joins same slug with no passcode and becomes host of fresh public unlocked room
  const host2 = connectClient(srv.wsOrigin, srv.origin, 'reclaim-test');
  t.after(() => host2.close(true));
  await host2.ready();
  host2.send({ type: 'join', name: 'HostTwo' });
  const welcome2 = await host2.nextPacket((p) => p.type === 'welcome');
  assert.deepEqual(welcome2.roomSettings, {
    unlisted: false,
    locked: false,
    hasPasscode: false,
    isHost: true,
    isCoHost: false,
    hostId: welcome2.self.id,
    coHostIds: [],
    bannedList: [],
    topic: '',
    micsLocked: false,
    chatPaused: false,
  });

  const summary = await (await fetch(`${srv.origin}/api/rooms`)).json();
  const room = summary.rooms.find((r) => r.id === 'reclaim-test');
  assert.ok(room, 'reclaimed room should be publicly listed again');
  assert.equal(room.locked, false);
  assert.equal(room.hasPasscode, false);
  assert.deepEqual(room.occupantPreview, ['HostTwo']);
});

test('startEarlyRoomJoin sends passcode in WebSocket join JSON frame and never in URL query params', () => {
  class FakeWS {
    static OPEN = 1;
    static CONNECTING = 0;
    constructor(url) {
      this.url = url;
      this.OPEN = 1;
      this.CONNECTING = 0;
      this.readyState = 1;
      this.sent = [];
    }
    addEventListener() {}
    removeEventListener() {}
    send(data) {
      this.sent.push(JSON.parse(data));
    }
    close() {}
  }

  const early = startEarlyRoomJoin({
    roomId: 'team-fiesta',
    name: 'Marisol',
    passcode: 'top-secret',
    unlisted: true,
    baseHref: 'https://coco.example.com/',
    WebSocketImpl: FakeWS,
  });

  assert.equal(early.connection.url, 'wss://coco.example.com/room?room=team-fiesta');
  assert.equal(early.connection.url.includes('top-secret'), false);
  assert.deepEqual(early.connection.sent, [
    {
      type: 'join',
      name: 'Marisol',
      unlisted: true,
      passcode: 'top-secret',
    },
  ]);
});

test('createRoomChipReconciler renders occupant previews with +N overflow and lock/passcode indicators while preserving focus', () => {
  const doc = { activeElement: null };
  function makeEl(tag) {
    const attrs = new Map();
    const classes = new Set();
    const listeners = new Map();
    const el = {
      tagName: tag.toUpperCase(),
      type: '',
      hidden: false,
      parentNode: null,
      childNodes: [],
      _textContent: '',
      get textContent() {
        return this.childNodes.length
          ? this.childNodes.map((c) => c.textContent).join('')
          : this._textContent;
      },
      set textContent(v) {
        this._textContent = String(v);
      },
      set className(v) {
        classes.clear();
        for (const cls of String(v).split(/\s+/).filter(Boolean)) classes.add(cls);
      },
      get className() {
        return [...classes].join(' ');
      },
      classList: {
        add: (...names) => {
          for (const n of names) classes.add(n);
        },
        remove: (...names) => {
          for (const n of names) classes.delete(n);
        },
        toggle: (name, force) => {
          const next = force === undefined ? !classes.has(name) : Boolean(force);
          if (next) classes.add(name);
          else classes.delete(name);
          return next;
        },
        contains: (name) => classes.has(name),
      },
      setAttribute: (k, v) => attrs.set(k, String(v)),
      getAttribute: (k) => attrs.get(k) ?? null,
      addEventListener: (type, fn) => {
        if (!listeners.has(type)) listeners.set(type, []);
        listeners.get(type).push(fn);
      },
      focus: () => {
        doc.activeElement = el;
      },
      contains: (node) => node === el || el.childNodes.some((c) => c.contains(node)),
      insertBefore: (node, ref) => {
        if (node.parentNode) {
          const idx = node.parentNode.childNodes.indexOf(node);
          if (idx !== -1) node.parentNode.childNodes.splice(idx, 1);
        }
        node.parentNode = el;
        const refIdx = ref ? el.childNodes.indexOf(ref) : -1;
        if (refIdx === -1) el.childNodes.push(node);
        else el.childNodes.splice(refIdx, 0, node);
        return node;
      },
      removeChild: (child) => {
        const idx = el.childNodes.indexOf(child);
        if (idx !== -1) {
          el.childNodes.splice(idx, 1);
          child.parentNode = null;
        }
        return child;
      },
      remove: () => {
        if (el.parentNode) el.parentNode.removeChild(el);
      },
      append: (...nodes) => {
        for (const n of nodes) el.insertBefore(n, null);
      },
    };
    return el;
  }
  doc.createElement = (tag) => makeEl(tag);

  const roomList = makeEl('div');
  const reconciler = createRoomChipReconciler({
    roomList,
    onSelect: () => {},
    formatRoomName: (id) => (id === 'main' ? 'Main District' : `Room ${id}`),
    getFullLabel: () => 'Full',
    getLockedLabel: () => 'Locked',
    getPasscodeLabel: () => 'Passcode',
    doc,
  });

  reconciler.render(
    [
      {
        id: 'main',
        players: 6,
        capacity: 24,
        occupantPreview: ['Ana', 'Beto', 'Ceci', 'Dante'],
        locked: false,
        hasPasscode: false,
      },
      {
        id: 'vip',
        players: 2,
        capacity: 24,
        occupantPreview: ['Elena'],
        locked: true,
        hasPasscode: true,
      },
      {
        id: 'code-room',
        players: 1,
        capacity: 24,
        occupantPreview: ['Mateo'],
        locked: false,
        hasPasscode: true,
      },
    ],
    'main',
  );

  const [mainChip, vipChip, codeChip] = roomList.childNodes;
  assert.match(mainChip.textContent, /Ana, Beto, Ceci, Dante \+2/);
  assert.equal(vipChip.classList.contains('is-locked'), true);
  assert.match(vipChip.textContent, /Locked/);
  assert.equal(codeChip.classList.contains('is-passcode'), true);
  assert.match(codeChip.textContent, /Passcode/);

  // Focus stays on chip across live preview update
  vipChip.focus();
  reconciler.render(
    [
      {
        id: 'main',
        players: 5,
        capacity: 24,
        occupantPreview: ['Ana', 'Beto', 'Ceci', 'Dante'],
        locked: false,
        hasPasscode: false,
      },
      {
        id: 'vip',
        players: 3,
        capacity: 24,
        occupantPreview: ['Elena', 'Sofia'],
        locked: false,
        hasPasscode: true,
      },
    ],
    'main',
  );
  assert.equal(doc.activeElement, vipChip);
  assert.equal(vipChip.classList.contains('is-locked'), false);
  assert.match(vipChip.textContent, /Elena, Sofia/);
});

test('createHudRoomSwitcherController handles custom privacy options, passcode prompt retry, and host controls', () => {
  const prevDocument = globalThis.document;
  const prevWindow = globalThis.window;
  const prevWebSocket = globalThis.WebSocket;

  function makeEl(tag, id = '') {
    const attrs = new Map();
    const classes = new Set();
    const listeners = new Map();
    const el = {
      tagName: tag.toUpperCase(),
      id,
      type: '',
      value: '',
      checked: false,
      disabled: false,
      hidden: false,
      open: false,
      dataset: {},
      parentNode: null,
      childNodes: [],
      focusCount: 0,
      _textContent: '',
      get textContent() {
        return this.childNodes.length
          ? this.childNodes.map((c) => c.textContent).join('')
          : this._textContent;
      },
      set textContent(v) {
        this._textContent = String(v);
      },
      classList: {
        add: (...names) => {
          for (const n of names) classes.add(n);
        },
        remove: (...names) => {
          for (const n of names) classes.delete(n);
        },
        toggle: (name, force) => {
          const next = force === undefined ? !classes.has(name) : Boolean(force);
          if (next) classes.add(name);
          else classes.delete(name);
          return next;
        },
        contains: (name) => classes.has(name),
      },
      setAttribute: (k, v) => attrs.set(k, String(v)),
      getAttribute: (k) => attrs.get(k) ?? null,
      hasAttribute: (k) => attrs.has(k),
      removeAttribute: (k) => attrs.delete(k),
      addEventListener: (type, fn) => {
        if (!listeners.has(type)) listeners.set(type, []);
        listeners.get(type).push(fn);
      },
      dispatch: (type, event = {}) => {
        for (const fn of listeners.get(type) ?? []) {
          fn({ preventDefault: () => {}, target: el, ...event });
        }
      },
      click: () => {
        for (const fn of listeners.get('click') ?? []) fn({ target: el });
      },
      focus: () => {
        el.focusCount += 1;
      },
      contains: (node) => node === el || el.childNodes.some((c) => c.contains(node)),
      insertBefore: (node) => {
        node.parentNode = el;
        el.childNodes.push(node);
        return node;
      },
      removeChild: (child) => {
        const idx = el.childNodes.indexOf(child);
        if (idx !== -1) el.childNodes.splice(idx, 1);
        child.parentNode = null;
        return child;
      },
      remove: () => {
        if (el.parentNode) el.parentNode.removeChild(el);
      },
      append: (...nodes) => {
        for (const n of nodes) el.insertBefore(n);
      },
      querySelector: (selector) => {
        if (!selector.startsWith('#')) return null;
        const targetId = selector.slice(1);
        const visit = (node) => {
          if (node.id === targetId) return node;
          for (const child of node.childNodes) {
            const found = visit(child);
            if (found) return found;
          }
          return null;
        };
        return visit(el);
      },
    };
    return el;
  }

  const sockets = [];
  class FakeWS {
    static OPEN = 1;
    static CONNECTING = 0;
    static CLOSED = 3;
    constructor(url) {
      this.url = url;
      this.OPEN = 1;
      this.CONNECTING = 0;
      this.readyState = 0;
      this.sent = [];
      this.listeners = new Map();
      sockets.push(this);
    }
    addEventListener(type, fn) {
      if (!this.listeners.has(type)) this.listeners.set(type, new Set());
      this.listeners.get(type).add(fn);
    }
    removeEventListener(type, fn) {
      this.listeners.get(type)?.delete(fn);
    }
    emit(type, event = {}) {
      if (type === 'open') this.readyState = 1;
      for (const fn of [...(this.listeners.get(type) ?? [])]) fn(event);
    }
    send(data) {
      this.sent.push(JSON.parse(data));
    }
    close() {
      this.readyState = 3;
    }
  }

  globalThis.document = { activeElement: null, createElement: (tag) => makeEl(tag) };
  globalThis.window = { location: { href: 'http://127.0.0.1:4173/' } };
  globalThis.WebSocket = FakeWS;
  setLocale('en');

  try {
    const switcherEl = makeEl('details', 'hud-room-switcher');
    switcherEl.open = true;
    const summaryEl = makeEl('summary', 'hud-room-trigger');
    const dotEl = makeEl('span', 'hud-room-dot');
    const labelEl = makeEl('span', 'hud-room-label');
    const titleEl = makeEl('strong', 'hud-room-popover-title');
    const totalMetaEl = makeEl('span', 'hud-room-total-meta');
    const listEl = makeEl('div', 'hud-room-list');
    const statusEl = makeEl('p', 'hud-room-status');
    const errorEl = makeEl('p', 'hud-room-error');
    const formEl = makeEl('form', 'hud-room-custom-form');
    const inputEl = makeEl('input', 'hud-room-slug-input');
    const applyEl = makeEl('button', 'hud-room-slug-apply');
    const customPasscodeEl = makeEl('input', 'hud-room-custom-passcode');
    const customUnlistedEl = makeEl('input', 'hud-room-custom-unlisted');
    const passcodePromptEl = makeEl('form', 'hud-room-passcode-prompt');
    passcodePromptEl.hidden = true;
    const passcodePromptLabelEl = makeEl('label', 'hud-room-passcode-prompt-label');
    const passcodePromptInputEl = makeEl('input', 'hud-room-passcode-prompt-input');
    const passcodePromptSubmitEl = makeEl('button', 'hud-room-passcode-prompt-submit');
    const passcodePromptCancelEl = makeEl('button', 'hud-room-passcode-prompt-cancel');
    const hostControlsEl = makeEl('div', 'hud-room-host-controls');
    hostControlsEl.hidden = true;
    const unlistedToggleEl = makeEl('button', 'hud-room-unlisted-toggle');
    const lockToggleEl = makeEl('button', 'hud-room-lock-toggle');
    const hostPasscodeFormEl = makeEl('form', 'hud-room-host-passcode-form');
    const hostPasscodeInputEl = makeEl('input', 'hud-room-host-passcode-input');
    const hostPasscodeClearEl = makeEl('button', 'hud-room-host-passcode-clear');
    const hostPasscodeStatusEl = makeEl('p', 'hud-room-host-passcode-status');

    switcherEl.append(
      summaryEl,
      dotEl,
      labelEl,
      titleEl,
      totalMetaEl,
      listEl,
      statusEl,
      errorEl,
      formEl,
      inputEl,
      applyEl,
      customPasscodeEl,
      customUnlistedEl,
      passcodePromptEl,
      passcodePromptLabelEl,
      passcodePromptInputEl,
      passcodePromptSubmitEl,
      passcodePromptCancelEl,
      hostControlsEl,
      unlistedToggleEl,
      lockToggleEl,
      hostPasscodeFormEl,
      hostPasscodeInputEl,
      hostPasscodeClearEl,
      hostPasscodeStatusEl,
    );

    const settingsUpdates = [];
    const politeAnnouncements = [];
    const announcer = {
      announcePolite(message, options) {
        politeAnnouncements.push({ message, options });
        return true;
      },
      announceAssertive() {
        return true;
      },
      resetKey() {},
    };
    const state = {
      hasSelf: true,
      sessionName: 'Marisol',
      activeRoomId: 'main',
      roomSummary: { rooms: [{ id: 'main', players: 1, capacity: 24 }], totalPlayers: 1 },
      roomFetchFailed: false,
      roomSettings: { unlisted: false, locked: false, hasPasscode: false, isHost: false },
    };

    const ctrl = createHudRoomSwitcherController({
      switcherEl,
      summaryEl,
      labelEl,
      titleEl,
      formatRoomName: (id) => (id === 'main' ? 'Main District' : `Room ${id}`),
      findNextOpenOverflowRoom: () => null,
      onUpdateRoomSettings: (patch) => settingsUpdates.push(patch),
      announcer,
      getState: () => state,
    });

    // Host controls hidden in main
    assert.equal(hostControlsEl.hidden, true);

    // Custom form submits unlisted + passcode in WS join frame, not URL
    inputEl.value = 'family-room';
    customPasscodeEl.value = 'coco-pass';
    customUnlistedEl.checked = true;
    formEl.dispatch('submit');
    const ws1 = sockets.at(-1);
    assert.equal(ws1.url, 'ws://127.0.0.1:4173/room?room=family-room');
    ws1.emit('open');
    assert.deepEqual(ws1.sent[0], {
      type: 'join',
      name: 'Marisol',
      unlisted: true,
      passcode: 'coco-pass',
    });

    // Passcode required error reveals passcode prompt and focuses input
    ws1.emit('message', {
      data: JSON.stringify({ type: 'error', code: 'passcode_required' }),
    });
    assert.equal(passcodePromptEl.hidden, false);
    assert.equal(passcodePromptInputEl.focusCount, 1);

    // Submitting passcode prompt retries join with passcode
    passcodePromptInputEl.value = 'right-pass';
    passcodePromptEl.dispatch('submit');
    const ws2 = sockets.at(-1);
    ws2.emit('open');
    assert.deepEqual(ws2.sent[0], {
      type: 'join',
      name: 'Marisol',
      passcode: 'right-pass',
    });

    // Host controls appear in custom room when isHost is true
    state.activeRoomId = 'family-room';
    state.roomSettings = { unlisted: true, locked: false, hasPasscode: true, isHost: true };
    ctrl.render();
    assert.equal(hostControlsEl.hidden, false);
    assert.equal(unlistedToggleEl.getAttribute('aria-pressed'), 'true');
    assert.equal(lockToggleEl.getAttribute('aria-pressed'), 'false');
    assert.equal(hostPasscodeClearEl.hidden, false);

    // Clicking lock toggle sends { locked: true }
    lockToggleEl.click();
    assert.deepEqual(settingsUpdates.at(-1), { locked: true });

    // Clearing passcode sends { passcode: null } and announces once server confirms
    const countBeforeClear = politeAnnouncements.length;
    globalThis.document.activeElement = hostPasscodeClearEl;
    hostPasscodeClearEl.click();
    assert.deepEqual(settingsUpdates.at(-1), { passcode: null });
    assert.equal(politeAnnouncements.length, countBeforeClear);
    state.roomSettings = { ...state.roomSettings, hasPasscode: false };
    ctrl.handleRoomSettingsUpdated();
    assert.equal(hostPasscodeClearEl.hidden, true);
    assert.equal(hostPasscodeStatusEl.hidden, true);
    assert.equal(hostPasscodeInputEl.focusCount, 1);
    assert.equal(politeAnnouncements.length, countBeforeClear + 1);
    assert.deepEqual(politeAnnouncements.at(-1), {
      message: 'Room passcode cleared.',
      options: { dedupeKey: 'hud-room-host-passcode', forceRepeat: true },
    });

    // Saving a passcode announces once server confirms
    hostPasscodeInputEl.value = 'new-pass';
    hostPasscodeFormEl.dispatch('submit');
    assert.deepEqual(settingsUpdates.at(-1), { passcode: 'new-pass' });
    assert.equal(politeAnnouncements.length, countBeforeClear + 1);
    state.roomSettings = { ...state.roomSettings, hasPasscode: true };
    ctrl.handleRoomSettingsUpdated();
    assert.equal(hostPasscodeClearEl.hidden, false);
    assert.equal(hostPasscodeStatusEl.hidden, false);
    assert.equal(politeAnnouncements.length, countBeforeClear + 2);
    assert.deepEqual(politeAnnouncements.at(-1), {
      message: 'Room passcode saved.',
      options: { dedupeKey: 'hud-room-host-passcode', forceRepeat: true },
    });
  } finally {
    setLocale('en');
    globalThis.document = prevDocument;
    globalThis.window = prevWindow;
    globalThis.WebSocket = prevWebSocket;
  }
});

test('custom room topic supports initial join, host-only live updates, control-char sanitization, length/type rejection, /api/rooms suppression, and reclaim reset', async (t) => {
  const srv = await startTestServer();
  t.after(() => srv.stop());

  // Default overflow room ignores topic on join
  const mainClient = connectClient(srv.wsOrigin, srv.origin, 'main');
  t.after(() => mainClient.close(true));
  await mainClient.ready();
  mainClient.send({ type: 'join', name: 'MainVisitor', topic: 'Should be ignored' });
  const mainWelcome = await mainClient.nextPacket((p) => p.type === 'welcome');
  assert.equal(mainWelcome.roomSettings.topic, '');

  // Host creates custom room with initial topic containing control chars
  const host = connectClient(srv.wsOrigin, srv.origin, 'topic-plaza');
  t.after(() => host.close(true));
  await host.ready();
  host.send({ type: 'join', name: 'HostLucia', topic: '  Fiesta\nstarts\tat 8pm!\u0007  ' });
  const hostWelcome = await host.nextPacket((p) => p.type === 'welcome');
  assert.equal(hostWelcome.roomSettings.isHost, true);
  assert.equal(hostWelcome.roomSettings.topic, 'Fiesta starts at 8pm!');

  // Guest receives initial topic in welcome
  const guest = connectClient(srv.wsOrigin, srv.origin, 'topic-plaza');
  t.after(() => guest.close(true));
  await guest.ready();
  guest.send({ type: 'join', name: 'GuestDiego' });
  const guestWelcome = await guest.nextPacket((p) => p.type === 'welcome');
  assert.equal(guestWelcome.roomSettings.isHost, false);
  assert.equal(guestWelcome.roomSettings.topic, 'Fiesta starts at 8pm!');

  // Public custom room exposes topic in GET /api/rooms
  let summary = await (await fetch(`${srv.origin}/api/rooms`)).json();
  let topicRoom = summary.rooms.find((r) => r.id === 'topic-plaza');
  assert.ok(topicRoom);
  assert.equal(topicRoom.topic, 'Fiesta starts at 8pm!');

  // Non-host update, non-string topic, and over-length topic (>160 chars) are ignored
  guest.send({ type: 'room_settings', topic: 'Hijacked by guest' });
  host.send({ type: 'room_settings', topic: 12345 });
  host.send({ type: 'room_settings', topic: 'x'.repeat(161) });

  // Valid host update sanitizes control chars and syncs to both host and guest
  host.send({ type: 'room_settings', topic: '  Meet at\r\nMarigold Bridge  ' });
  const hostUpdated = await host.nextPacket((p) => p.type === 'room_settings');
  const guestUpdated = await guest.nextPacket((p) => p.type === 'room_settings');
  assert.equal(hostUpdated.roomSettings.topic, 'Meet at  Marigold Bridge');
  assert.equal(guestUpdated.roomSettings.topic, 'Meet at  Marigold Bridge');

  // Locking room suppresses topic in GET /api/rooms
  host.send({ type: 'room_settings', locked: true });
  await host.nextPacket((p) => p.type === 'room_settings');
  await guest.nextPacket((p) => p.type === 'room_settings');
  summary = await (await fetch(`${srv.origin}/api/rooms`)).json();
  topicRoom = summary.rooms.find((r) => r.id === 'topic-plaza');
  assert.equal(topicRoom.locked, true);
  assert.equal(Object.hasOwn(topicRoom, 'topic'), false);

  // Unlocking + setting passcode still suppresses topic in GET /api/rooms
  host.send({ type: 'room_settings', locked: false, passcode: 'marigold-key' });
  const passUpdated = await host.nextPacket((p) => p.type === 'room_settings');
  await guest.nextPacket((p) => p.type === 'room_settings');
  assert.equal(passUpdated.roomSettings.hasPasscode, true);
  assert.equal(passUpdated.roomSettings.topic, 'Meet at  Marigold Bridge');
  summary = await (await fetch(`${srv.origin}/api/rooms`)).json();
  topicRoom = summary.rooms.find((r) => r.id === 'topic-plaza');
  assert.equal(topicRoom.hasPasscode, true);
  assert.equal(Object.hasOwn(topicRoom, 'topic'), false);

  // Clearing passcode restores public topic in GET /api/rooms
  host.send({ type: 'room_settings', passcode: null });
  await host.nextPacket((p) => p.type === 'room_settings');
  await guest.nextPacket((p) => p.type === 'room_settings');
  summary = await (await fetch(`${srv.origin}/api/rooms`)).json();
  topicRoom = summary.rooms.find((r) => r.id === 'topic-plaza');
  assert.equal(topicRoom.topic, 'Meet at  Marigold Bridge');

  // Wait for room_settings token bucket refill (burst=4, interval=500ms)
  await new Promise((resolve) => setTimeout(resolve, 600));

  // Host clears topic with null
  host.send({ type: 'room_settings', topic: null });
  const hostCleared = await host.nextPacket((p) => p.type === 'room_settings');
  const guestCleared = await guest.nextPacket((p) => p.type === 'room_settings');
  assert.equal(hostCleared.roomSettings.topic, '');
  assert.equal(guestCleared.roomSettings.topic, '');

  // Wait for token refill before setting topic again and testing reclaim reset
  await new Promise((resolve) => setTimeout(resolve, 600));
  host.send({ type: 'room_settings', topic: 'Before reclaim' });
  await host.nextPacket((p) => p.type === 'room_settings');
  await guest.nextPacket((p) => p.type === 'room_settings');
  await host.close(true);
  await guest.close(true);

  const freshHost = connectClient(srv.wsOrigin, srv.origin, 'topic-plaza');
  t.after(() => freshHost.close(true));
  await freshHost.ready();
  freshHost.send({ type: 'join', name: 'FreshHost' });
  const freshWelcome = await freshHost.nextPacket((p) => p.type === 'welcome');
  assert.equal(freshWelcome.roomSettings.topic, '');
});

test('createRoomChipReconciler renders Unlisted, Locked, and Passcode badges together and updates cleanly', () => {
  const doc = { activeElement: null };
  function makeEl(tag) {
    const attrs = new Map();
    const classes = new Set();
    const el = {
      tagName: tag.toUpperCase(),
      type: '',
      hidden: false,
      parentNode: null,
      childNodes: [],
      _text: '',
      get textContent() {
        return this.childNodes.length
          ? this.childNodes
              .filter((c) => !c.hidden)
              .map((c) => c.textContent)
              .join(' ')
          : this._text;
      },
      set textContent(v) {
        this._text = String(v);
      },
      get className() {
        return Array.from(classes).join(' ');
      },
      set className(v) {
        classes.clear();
        for (const cls of String(v).split(/\s+/).filter(Boolean)) classes.add(cls);
      },
      classList: {
        add: (...names) => {
          for (const n of names) classes.add(n);
        },
        remove: (...names) => {
          for (const n of names) classes.delete(n);
        },
        toggle: (name, force) => {
          const next = force === undefined ? !classes.has(name) : Boolean(force);
          if (next) classes.add(name);
          else classes.delete(name);
          return next;
        },
        contains: (name) => classes.has(name),
      },
      setAttribute: (k, v) => attrs.set(k, String(v)),
      getAttribute: (k) => attrs.get(k) ?? null,
      addEventListener: () => {},
      contains: (node) => node === el || el.childNodes.some((c) => c.contains(node)),
      removeChild: (child) => {
        const idx = el.childNodes.indexOf(child);
        if (idx !== -1) {
          el.childNodes.splice(idx, 1);
          child.parentNode = null;
        }
        return child;
      },
      insertBefore: (node, ref) => {
        if (node.parentNode) node.parentNode.removeChild(node);
        node.parentNode = el;
        const idx = ref ? el.childNodes.indexOf(ref) : -1;
        if (idx === -1) el.childNodes.push(node);
        else el.childNodes.splice(idx, 0, node);
        return node;
      },
      remove: () => {
        if (el.parentNode) el.parentNode.removeChild(el);
      },
      append: (...nodes) => {
        for (const n of nodes) el.insertBefore(n, null);
      },
    };
    return el;
  }
  doc.createElement = (tag) => makeEl(tag);

  const roomList = makeEl('div');
  const reconciler = createRoomChipReconciler({
    roomList,
    onSelect: () => {},
    formatRoomName: (id) => (id === 'main' ? 'Main District' : `Room ${id}`),
    getFullLabel: () => 'Full',
    getLockedLabel: () => 'Locked',
    getPasscodeLabel: () => 'Passcode',
    getUnlistedLabel: () => 'Unlisted',
    doc,
  });

  reconciler.render(
    [
      {
        id: 'team-fiesta',
        players: 3,
        capacity: 24,
        occupantPreview: ['Maya', 'Mateo', 'Sofia'],
        unlisted: true,
        locked: true,
        hasPasscode: true,
      },
    ],
    'team-fiesta',
  );

  const [chip] = roomList.childNodes;
  assert.equal(chip.classList.contains('is-unlisted'), true);
  assert.equal(chip.classList.contains('is-locked'), true);
  assert.equal(chip.classList.contains('is-passcode'), true);
  assert.match(chip.textContent, /Unlisted/);
  assert.match(chip.textContent, /Locked/);
  assert.match(chip.textContent, /Passcode/);
  assert.match(chip.textContent, /3\/24/);
  assert.match(chip.textContent, /Maya, Mateo, Sofia/);
});

test('createHudRoomSwitcherController shows live occupancy/badges for non-hosts in unlisted rooms and blocks locked switches before opening a WebSocket', () => {
  const prevDocument = globalThis.document;
  const prevWindow = globalThis.window;
  const prevWebSocket = globalThis.WebSocket;

  function makeEl(tag, id = '') {
    const attrs = new Map();
    const classes = new Set();
    const listeners = new Map();
    const el = {
      tagName: tag.toUpperCase(),
      id,
      type: '',
      value: '',
      disabled: false,
      hidden: false,
      open: false,
      dataset: {},
      parentNode: null,
      childNodes: [],
      _text: '',
      get textContent() {
        return this.childNodes.length
          ? this.childNodes
              .filter((c) => !c.hidden)
              .map((c) => c.textContent)
              .join(' ')
          : this._text;
      },
      set textContent(v) {
        this._text = String(v);
      },
      get className() {
        return Array.from(classes).join(' ');
      },
      set className(v) {
        classes.clear();
        for (const cls of String(v).split(/\s+/).filter(Boolean)) classes.add(cls);
      },
      classList: {
        add: (...names) => {
          for (const n of names) classes.add(n);
        },
        remove: (...names) => {
          for (const n of names) classes.delete(n);
        },
        toggle: (name, force) => {
          const next = force === undefined ? !classes.has(name) : Boolean(force);
          if (next) classes.add(name);
          else classes.delete(name);
          return next;
        },
        contains: (name) => classes.has(name),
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
      contains: (node) => node === el || el.childNodes.some((c) => c.contains(node)),
      removeChild: (child) => {
        const idx = el.childNodes.indexOf(child);
        if (idx !== -1) {
          el.childNodes.splice(idx, 1);
          child.parentNode = null;
        }
        return child;
      },
      insertBefore: (node, ref) => {
        if (node.parentNode) node.parentNode.removeChild(node);
        node.parentNode = el;
        const idx = ref ? el.childNodes.indexOf(ref) : -1;
        if (idx === -1) el.childNodes.push(node);
        else el.childNodes.splice(idx, 0, node);
        return node;
      },
      remove: () => {
        if (el.parentNode) el.parentNode.removeChild(el);
      },
      append: (...nodes) => {
        for (const n of nodes) el.insertBefore(n, null);
      },
      querySelector: (selector) => {
        if (!selector.startsWith('#')) return null;
        const targetId = selector.slice(1);
        const visit = (node) => {
          if (node.id === targetId) return node;
          for (const c of node.childNodes) {
            const found = visit(c);
            if (found) return found;
          }
          return null;
        };
        return visit(el);
      },
    };
    return el;
  }

  let wsOpens = 0;
  class CountingWebSocket {
    static OPEN = 1;
    static CONNECTING = 0;
    constructor() {
      wsOpens += 1;
    }
  }

  globalThis.document = { activeElement: null, createElement: (tag) => makeEl(tag) };
  globalThis.window = { location: { href: 'http://127.0.0.1:4173/' } };
  globalThis.WebSocket = CountingWebSocket;
  setLocale('en');

  try {
    const switcherEl = makeEl('details', 'hud-room-switcher');
    switcherEl.open = true;
    const summaryEl = makeEl('summary', 'hud-room-trigger');
    const dotEl = makeEl('span', 'hud-room-dot');
    const labelEl = makeEl('span', 'hud-room-label');
    const titleEl = makeEl('strong', 'hud-room-popover-title');
    const totalMetaEl = makeEl('span', 'hud-room-total-meta');
    const listEl = makeEl('div', 'hud-room-list');
    const statusEl = makeEl('p', 'hud-room-status');
    const errorEl = makeEl('p', 'hud-room-error');
    const inputEl = makeEl('input', 'hud-room-slug-input');
    switcherEl.append(
      summaryEl,
      dotEl,
      labelEl,
      titleEl,
      totalMetaEl,
      listEl,
      statusEl,
      errorEl,
      inputEl,
    );

    const state = {
      hasSelf: true,
      sessionName: 'Mateo',
      activeRoomId: 'team-fiesta',
      roomSummary: {
        rooms: [
          { id: 'main', players: 0, capacity: 24, isOverflow: false },
          { id: 'vip-locked', players: 2, capacity: 24, isOverflow: false, locked: true },
        ],
        totalPlayers: 2,
        capacityPerRoom: 24,
        maxRooms: 8,
      },
      roomFetchFailed: false,
      roomSettings: {
        unlisted: true,
        locked: true,
        hasPasscode: false,
        isHost: false,
        topic: '',
      },
      localOccupancy: {
        players: 3,
        occupantPreview: ['Maya', 'Mateo', 'Sofia'],
      },
    };

    const ctrl = createHudRoomSwitcherController({
      switcherEl,
      summaryEl,
      labelEl,
      titleEl,
      formatRoomName: (id) => (id === 'main' ? 'Main District' : `Room ${id}`),
      findNextOpenOverflowRoom: () => null,
      getState: () => state,
    });

    // Non-host in unlisted+locked room sees live 3/24 count, Unlisted + Locked badges, and locked dot
    assert.equal(dotEl.dataset.state, 'locked');
    assert.equal(totalMetaEl.textContent, '5 online across 3 rooms');
    const activeChip = listEl.childNodes.find((c) => c.classList.contains('is-active'));
    assert.ok(activeChip, 'expected active chip for unlisted room');
    assert.match(activeChip.textContent, /Unlisted/);
    assert.match(activeChip.textContent, /Locked/);
    assert.match(activeChip.textContent, /3\/24/);
    assert.match(activeChip.textContent, /Maya, Mateo, Sofia/);

    // Clicking locked room chip pre-checks target.locked and shows room.lockedError without opening WebSocket
    const lockedChip = listEl.childNodes.find(
      (c) => !c.classList.contains('is-active') && c.classList.contains('is-locked'),
    );
    assert.ok(lockedChip, 'expected locked room chip');
    lockedChip.click();
    assert.equal(wsOpens, 0);
    assert.equal(errorEl.hidden, false);
    assert.equal(errorEl.textContent, 'This room is locked by the host.');
    assert.equal(ctrl.isSwitching(), false);
  } finally {
    setLocale('en');
    globalThis.document = prevDocument;
    globalThis.window = prevWindow;
    globalThis.WebSocket = prevWebSocket;
  }
});

test('resumeToken is rejected after host sets or rotates a passcode', async (t) => {
  const srv = await startTestServer();
  t.after(() => srv.stop());

  // 1. Unlocked room without passcode: visitor joins, disconnects, host sets passcode
  const host = connectClient(srv.wsOrigin, srv.origin, 'resume-passcode-room');
  t.after(() => host.close(true));
  await host.ready();
  host.send({ type: 'join', name: 'Host' });
  await host.nextPacket((p) => p.type === 'welcome');

  const visitor = connectClient(srv.wsOrigin, srv.origin, 'resume-passcode-room');
  t.after(() => visitor.close(true));
  await visitor.ready();
  visitor.send({ type: 'join', name: 'Visitor' });
  const visitorWelcome = await visitor.nextPacket((p) => p.type === 'welcome');
  const firstResumeToken = visitorWelcome.resumeToken;

  // Visitor disconnects unexpectedly (stores resume session at generation 0)
  await visitor.close(false);

  // Host sets an initial passcode (increments passcodeGeneration to 1 and invalidates stale resumes)
  host.send({ type: 'room_settings', passcode: 'initial-pass-1' });
  const setSettings = await host.nextPacket((p) => p.type === 'room_settings');
  assert.equal(setSettings.roomSettings.hasPasscode, true);

  // Stale resumeToken must be rejected with passcode_required
  const staleAfterSet = connectClient(srv.wsOrigin, srv.origin, 'resume-passcode-room');
  t.after(() => staleAfterSet.close(true));
  await staleAfterSet.ready();
  staleAfterSet.send({ type: 'join', name: 'Visitor', resumeToken: firstResumeToken });
  const setErr = await staleAfterSet.nextPacket((p) => p.type === 'error');
  assert.equal(setErr.code, 'passcode_required');
  await staleAfterSet.close();

  // 2. Visitor joins with the initial passcode, disconnects, then host rotates the passcode
  const authedVisitor = connectClient(srv.wsOrigin, srv.origin, 'resume-passcode-room');
  t.after(() => authedVisitor.close(true));
  await authedVisitor.ready();
  authedVisitor.send({ type: 'join', name: 'Visitor', passcode: 'initial-pass-1' });
  const authedWelcome = await authedVisitor.nextPacket((p) => p.type === 'welcome');
  assert.equal(authedWelcome.resumed, false);
  const secondResumeToken = authedWelcome.resumeToken;

  await authedVisitor.close(false);

  host.send({ type: 'room_settings', passcode: 'rotated-pass-2' });
  const rotatedSettings = await host.nextPacket((p) => p.type === 'room_settings');
  assert.equal(rotatedSettings.roomSettings.hasPasscode, true);

  // Stale resumeToken from before rotation must be rejected with passcode_required
  const staleAfterRotate = connectClient(srv.wsOrigin, srv.origin, 'resume-passcode-room');
  t.after(() => staleAfterRotate.close(true));
  await staleAfterRotate.ready();
  staleAfterRotate.send({ type: 'join', name: 'Visitor', resumeToken: secondResumeToken });
  const rotateErr = await staleAfterRotate.nextPacket((p) => p.type === 'error');
  assert.equal(rotateErr.code, 'passcode_required');
  await staleAfterRotate.close();

  // Rejoining with the rotated passcode succeeds (as a fresh join, not resuming the stale session)
  const rejoined = connectClient(srv.wsOrigin, srv.origin, 'resume-passcode-room');
  t.after(() => rejoined.close(true));
  await rejoined.ready();
  rejoined.send({
    type: 'join',
    name: 'Visitor',
    passcode: 'rotated-pass-2',
    resumeToken: secondResumeToken,
  });
  const rejoinedWelcome = await rejoined.nextPacket((p) => p.type === 'welcome');
  assert.equal(rejoinedWelcome.resumed, false);
  assert.notEqual(rejoinedWelcome.self.id, authedWelcome.self.id);
});

test('resumeToken is bound to client IP across locked, passcode-protected, and open rooms', async (t) => {
  const pubOrigin = 'https://town.example';
  const srv = await startTestServer({ publicOrigin: pubOrigin });
  t.after(() => srv.stop());

  const host = connectClient(srv.wsOrigin, pubOrigin, 'resume-ip-room', {
    Host: 'town.example',
    'X-Forwarded-For': '10.10.0.1',
  });
  t.after(() => host.close(true));
  await host.ready();
  host.send({ type: 'join', name: 'Host', passcode: 'secret-pass' });
  await host.nextPacket((p) => p.type === 'welcome');

  const visitor = connectClient(srv.wsOrigin, pubOrigin, 'resume-ip-room', {
    Host: 'town.example',
    'X-Forwarded-For': '10.10.0.2',
  });
  t.after(() => visitor.close(true));
  await visitor.ready();
  visitor.send({ type: 'join', name: 'Visitor', passcode: 'secret-pass' });
  const visitorWelcome = await visitor.nextPacket((p) => p.type === 'welcome');
  const visitorResumeToken = visitorWelcome.resumeToken;

  // Host locks room without changing passcode, then visitor disconnects unexpectedly
  host.send({ type: 'room_settings', locked: true });
  await host.nextPacket((p) => p.type === 'room_settings');
  await visitor.close(false);

  // Different IP presenting visitor's valid resumeToken is rejected
  const otherIp = connectClient(srv.wsOrigin, pubOrigin, 'resume-ip-room', {
    Host: 'town.example',
    'X-Forwarded-For': '10.10.0.99',
  });
  t.after(() => otherIp.close(true));
  await otherIp.ready();
  otherIp.send({ type: 'join', name: 'OtherIp', resumeToken: visitorResumeToken });
  const otherIpErr = await otherIp.nextPacket((p) => p.type === 'error');
  assert.equal(otherIpErr.code, 'room_locked');
  await otherIp.close();

  // Legitimate visitor from the same IP can still resume while locked (token was not consumed by otherIp)
  const sameIpResume = connectClient(srv.wsOrigin, pubOrigin, 'resume-ip-room', {
    Host: 'town.example',
    'X-Forwarded-For': '10.10.0.2',
  });
  t.after(() => sameIpResume.close(true));
  await sameIpResume.ready();
  sameIpResume.send({ type: 'join', name: 'Visitor', resumeToken: visitorResumeToken });
  const sameIpWelcome = await sameIpResume.nextPacket((p) => p.type === 'welcome');
  assert.equal(sameIpWelcome.resumed, true);
  assert.equal(sameIpWelcome.self.id, visitorWelcome.self.id);
  const nextVisitorToken = sameIpWelcome.resumeToken;

  // Unlock and clear passcode, then verify another IP still cannot hijack saved player state via resumeToken
  host.send({ type: 'room_settings', locked: false, passcode: '' });
  await host.nextPacket((p) => p.type === 'room_settings');
  await sameIpResume.close(false);

  const openOtherIp = connectClient(srv.wsOrigin, pubOrigin, 'resume-ip-room', {
    Host: 'town.example',
    'X-Forwarded-For': '10.10.0.99',
  });
  t.after(() => openOtherIp.close(true));
  await openOtherIp.ready();
  openOtherIp.send({ type: 'join', name: 'OtherIp', resumeToken: nextVisitorToken });
  const openOtherWelcome = await openOtherIp.nextPacket((p) => p.type === 'welcome');
  assert.equal(openOtherWelcome.resumed, false);
  assert.notEqual(openOtherWelcome.self.id, visitorWelcome.self.id);
});
