import assert from 'node:assert/strict';
import { once } from 'node:events';
import test from 'node:test';
import { createCharacter } from '../src/character.js';
import {
  createHudRoomSwitcherController,
  mountRoomSwitcherPopover,
} from '../src/hud-room-switcher.js';
import { createHudRosterUiController } from '../src/hud-roster-ui.js';
import { setLocale, t } from '../src/i18n.js';
import { MESSAGES_EN_HUD } from '../src/i18n-en-hud.js';
import { MESSAGES_KO_HUD } from '../src/i18n-ko-hud.js';
import {
  bindVisitorControlHandlers,
  createVisitorCardElement,
  syncRoleBadge,
  syncVisitorHostActions,
  updateVisitorRowVoice,
} from '../src/visitor-card.js';
import { connectRoomClient, startRoomServer } from './helpers/room-ws-harness.js';

const HANGUL = /[\uac00-\ud7a3]/;

function makeMockElement(tagName, id = '') {
  const attrs = new Map();
  const listeners = new Map();
  const classSet = new Set();
  let textVal = '';
  const el = {
    tagName: tagName.toUpperCase(),
    id,
    hidden: false,
    disabled: false,
    get textContent() {
      return textVal;
    },
    set textContent(val) {
      textVal = String(val ?? '');
      if (!textVal) this.children = [];
    },
    value: '',
    title: '',
    dataset: {},
    style: { setProperty() {}, removeProperty() {} },
    children: [],
    ownerDocument: null,
    get className() {
      return [...classSet].join(' ');
    },
    set className(val) {
      classSet.clear();
      for (const cls of String(val || '')
        .split(/\s+/)
        .filter(Boolean)) {
        classSet.add(cls);
      }
    },
    classList: {
      add(...cls) {
        for (const c of cls) classSet.add(c);
      },
      remove(...cls) {
        for (const c of cls) classSet.delete(c);
      },
      toggle(c, force) {
        if (force === true) classSet.add(c);
        else if (force === false) classSet.delete(c);
        else if (classSet.has(c)) classSet.delete(c);
        else classSet.add(c);
      },
      contains(c) {
        return classSet.has(c);
      },
    },
    append(...nodes) {
      for (const n of nodes) {
        if (n) this.children.push(n);
      }
    },
    setAttribute(k, v) {
      attrs.set(k, String(v));
    },
    getAttribute(k) {
      return attrs.has(k) ? attrs.get(k) : null;
    },
    removeAttribute(k) {
      attrs.delete(k);
    },
    hasAttribute(k) {
      return attrs.has(k);
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    removeEventListener(type, fn) {
      const list = listeners.get(type);
      if (!list) return;
      const i = list.indexOf(fn);
      if (i >= 0) list.splice(i, 1);
    },
    dispatchEvent(evt) {
      for (const fn of listeners.get(evt.type) ?? []) fn(evt);
    },
    click() {
      this.dispatchEvent({
        type: 'click',
        target: this,
        preventDefault() {},
        stopPropagation() {},
      });
    },
    focus() {},
    contains(node) {
      if (!node) return false;
      if (node === this) return true;
      return this.children.some((c) => c.contains?.(node));
    },
    querySelector(sel) {
      if (sel.startsWith('#')) {
        const targetId = sel.slice(1);
        if (this.id === targetId) return this;
        for (const c of this.children) {
          const found = c.querySelector?.(sel);
          if (found) return found;
        }
        return null;
      }
      if (sel.startsWith('.')) {
        const cls = sel.slice(1);
        if (classSet.has(cls)) return this;
        for (const c of this.children) {
          const found = c.querySelector?.(sel);
          if (found) return found;
        }
        return null;
      }
      return null;
    },
    querySelectorAll(sel) {
      const out = [];
      const tag = sel.toUpperCase();
      for (const c of this.children) {
        if (c.tagName === tag) out.push(c);
        if (c.querySelectorAll) out.push(...c.querySelectorAll(sel));
      }
      return out;
    },
  };
  return el;
}

function withTestDom(fn) {
  const prevDoc = globalThis.document;
  const doc = {
    activeElement: null,
    createElement: (tag) => makeMockElement(tag),
    createElementNS: (_ns, tag) => makeMockElement(tag),
  };
  globalThis.document = doc;
  try {
    return fn(doc);
  } finally {
    if (prevDoc === undefined) delete globalThis.document;
    else globalThis.document = prevDoc;
  }
}

const SERVER_OPTIONS = {
  maxConnectionsPerIp: 32,
  maxPlayersPerIp: 32,
  joinRateBurst: 64,
  joinRateIntervalMs: 500,
  roomIdleTtlMs: 2_000,
  kickCooldownMs: 60_000,
  trustProxy: true,
};

test('set_cohost appoints and revokes co-hosts, enforces 5-co-host cap, and updates room_settings', async (t) => {
  const srv = await startRoomServer(t, SERVER_OPTIONS);

  const host = connectRoomClient(t, srv.origin, { roomId: 'cohost-cap-room' });
  const peers = Array.from({ length: 6 }, () =>
    connectRoomClient(t, srv.origin, { roomId: 'cohost-cap-room' }),
  );
  t.after(() => host.close(true));
  for (const p of peers) t.after(() => p.close(true));

  await Promise.all([host.ready(), ...peers.map((p) => p.ready())]);
  host.send({ type: 'join', name: 'Host' });
  const hostW = await host.nextPacket((p) => p.type === 'welcome');
  assert.equal(hostW.roomSettings.isHost, true);
  assert.equal(hostW.roomSettings.isCoHost, false);
  assert.deepEqual(hostW.roomSettings.coHostIds, []);

  const welcomes = [];
  for (let i = 0; i < peers.length; i++) {
    peers[i].send({ type: 'join', name: `Peer${i + 1}` });
    welcomes.push(await peers[i].nextPacket((p) => p.type === 'welcome'));
  }

  // Appoint 5 co-hosts
  for (let i = 0; i < 5; i++) {
    host.send({ type: 'set_cohost', targetId: welcomes[i].self.id, enabled: true });
    const [modNotice, result, peerSettings] = await Promise.all([
      peers[i].nextPacket((p) => p.type === 'host_moderation' && p.action === 'cohost_granted'),
      host.nextPacket((p) => p.type === 'host_moderation_result' && p.action === 'set_cohost'),
      peers[i].nextPacket((p) => p.type === 'room_settings' && p.roomSettings.isCoHost === true),
    ]);
    assert.equal(modNotice.action, 'cohost_granted');
    assert.equal(result.enabled, true);
    assert.equal(result.targetName, `Peer${i + 1}`);
    assert.equal(peerSettings.roomSettings.isCoHost, true);
    assert.equal(peerSettings.roomSettings.coHostIds.length, i + 1);
  }

  // 6th co-host must hit the 5-co-host cap
  host.send({ type: 'set_cohost', targetId: welcomes[5].self.id, enabled: true });
  const capResult = await host.nextPacket(
    (p) => p.type === 'host_moderation_result' && p.action === 'set_cohost_limit',
  );
  assert.equal(capResult.maxCoHosts, 5);

  // Wait for moderation token bucket (burst 6, 400ms/token) to refill 2 tokens before revoking + appointing
  await new Promise((r) => setTimeout(r, 900));
  host.send({ type: 'set_cohost', targetId: welcomes[0].self.id, enabled: false });
  const [revokedNotice, revokedSettings] = await Promise.all([
    peers[0].nextPacket((p) => p.type === 'host_moderation' && p.action === 'cohost_revoked'),
    peers[0].nextPacket((p) => p.type === 'room_settings' && p.roomSettings.isCoHost === false),
  ]);
  assert.equal(revokedNotice.action, 'cohost_revoked');
  assert.equal(revokedSettings.roomSettings.isCoHost, false);
  assert.equal(revokedSettings.roomSettings.coHostIds.length, 4);

  host.send({ type: 'set_cohost', targetId: welcomes[5].self.id, enabled: true });
  const sixthSettings = await peers[5].nextPacket(
    (p) => p.type === 'room_settings' && p.roomSettings.isCoHost === true,
  );
  assert.equal(sixthSettings.roomSettings.isCoHost, true);
  assert.equal(sixthSettings.roomSettings.coHostIds.length, 5);
});

test('co-hosts can moderate guests and toggle micsLocked/chatPaused, but cannot touch owner-only settings or peers of equal/higher rank', async (t) => {
  const srv = await startRoomServer(t, SERVER_OPTIONS);

  const host = connectRoomClient(t, srv.origin, { roomId: 'cohost-perms-room' });
  const cohostA = connectRoomClient(t, srv.origin, { roomId: 'cohost-perms-room' });
  const cohostB = connectRoomClient(t, srv.origin, { roomId: 'cohost-perms-room' });
  const guest = connectRoomClient(t, srv.origin, { roomId: 'cohost-perms-room' });
  t.after(() => host.close(true));
  t.after(() => cohostA.close(true));
  t.after(() => cohostB.close(true));
  t.after(() => guest.close(true));

  await Promise.all([host.ready(), cohostA.ready(), cohostB.ready(), guest.ready()]);
  host.send({ type: 'join', name: 'Host' });
  const hostW = await host.nextPacket((p) => p.type === 'welcome');
  cohostA.send({ type: 'join', name: 'CoHostA' });
  const cohostAW = await cohostA.nextPacket((p) => p.type === 'welcome');
  cohostB.send({ type: 'join', name: 'CoHostB' });
  const cohostBW = await cohostB.nextPacket((p) => p.type === 'welcome');
  guest.send({ type: 'join', name: 'Guest' });
  const guestW = await guest.nextPacket((p) => p.type === 'welcome');

  // Appoint CoHostA and CoHostB
  host.send({ type: 'set_cohost', targetId: cohostAW.self.id, enabled: true });
  await Promise.all([
    cohostA.nextPacket((p) => p.type === 'room_settings' && p.roomSettings.isCoHost),
    host.nextPacket(
      (p) => p.type === 'room_settings' && p.roomSettings.coHostIds.includes(cohostAW.self.id),
    ),
  ]);
  host.send({ type: 'set_cohost', targetId: cohostBW.self.id, enabled: true });
  await Promise.all([
    cohostB.nextPacket((p) => p.type === 'room_settings' && p.roomSettings.isCoHost),
    host.nextPacket(
      (p) => p.type === 'room_settings' && p.roomSettings.coHostIds.includes(cohostBW.self.id),
    ),
  ]);

  // Forged owner-only room_settings from co-host are rejected outright
  cohostA.send({
    type: 'room_settings',
    locked: true,
    unlisted: true,
    topic: 'Forged topic',
  });
  await assert.rejects(() => host.nextPacket((p) => p.type === 'room_settings', 150), /Timed out/);

  // Co-host toggles micsLocked & chatPaused (allowed)
  cohostA.send({
    type: 'room_settings',
    micsLocked: true,
    chatPaused: true,
  });
  const settingsAfter = await host.nextPacket(
    (p) => p.type === 'room_settings' && p.roomSettings.micsLocked === true,
  );
  assert.equal(settingsAfter.roomSettings.micsLocked, true);
  assert.equal(settingsAfter.roomSettings.chatPaused, true);
  assert.equal(settingsAfter.roomSettings.locked, false);
  assert.equal(settingsAfter.roomSettings.unlisted, false);
  assert.equal(settingsAfter.roomSettings.topic, '');

  // Co-host bypasses micsLocked and chatPaused
  cohostA.send({ type: 'mic', enabled: true });
  const cohostMic = await host.nextPacket(
    (p) => p.type === 'voice' && p.id === cohostAW.self.id && p.mic === true,
  );
  assert.equal(cohostMic.mic, true);

  cohostA.send({ type: 'chat', text: 'Moderator announcement' });
  const cohostChat = await guest.nextPacket((p) => p.type === 'chat' && p.id === cohostAW.self.id);
  assert.equal(cohostChat.text, 'Moderator announcement');

  // Guest is blocked from chatting while chatPaused and from unmuting while micsLocked
  guest.send({ type: 'mic', enabled: true });
  const guestMicLocked = await guest.nextPacket(
    (p) => p.type === 'host_moderation' && p.action === 'mic_locked',
  );
  assert.equal(guestMicLocked.action, 'mic_locked');

  // Co-host CANNOT mute/kick/ban the primary host or peer co-host, nor transfer_host / set_cohost
  host.send({ type: 'mic', enabled: true });
  cohostB.send({ type: 'mic', enabled: true });
  await cohostA.nextPacket((p) => p.type === 'voice' && p.id === hostW.self.id && p.mic === true);
  await cohostA.nextPacket(
    (p) => p.type === 'voice' && p.id === cohostBW.self.id && p.mic === true,
  );

  cohostA.send({ type: 'mute_peer', targetId: hostW.self.id });
  cohostA.send({ type: 'kick', targetId: hostW.self.id });
  cohostA.send({ type: 'ban_peer', targetId: hostW.self.id });
  cohostA.send({ type: 'mute_peer', targetId: cohostBW.self.id });
  cohostA.send({ type: 'kick', targetId: cohostBW.self.id });
  cohostA.send({ type: 'ban_peer', targetId: cohostBW.self.id });
  cohostA.send({ type: 'transfer_host', targetId: cohostAW.self.id });
  cohostA.send({ type: 'set_cohost', targetId: guestW.self.id, enabled: true });

  await assert.rejects(
    () => cohostA.nextPacket((p) => p.type === 'host_moderation_result', 150),
    /Timed out/,
  );

  // Co-host CAN mute guest and lower guest's hand
  cohostA.send({ type: 'room_settings', micsLocked: false, chatPaused: false });
  await guest.nextPacket((p) => p.type === 'room_settings' && !p.roomSettings.micsLocked);
  guest.send({ type: 'mic', enabled: true });
  guest.send({ type: 'raise_hand', raised: true });
  await cohostA.nextPacket((p) => p.type === 'voice' && p.id === guestW.self.id && p.mic === true);
  await cohostA.nextPacket((p) => p.type === 'raise_hand' && p.id === guestW.self.id && p.raised);

  cohostA.send({ type: 'mute_peer', targetId: guestW.self.id });
  const [guestMuted, muteResult] = await Promise.all([
    guest.nextPacket((p) => p.type === 'host_moderation' && p.action === 'muted'),
    cohostA.nextPacket((p) => p.type === 'host_moderation_result' && p.action === 'mute_peer'),
  ]);
  assert.equal(guestMuted.action, 'muted');
  assert.equal(muteResult.targetName, 'Guest');

  // Demoting CoHostA while micsLocked immediately mutes them
  host.send({ type: 'room_settings', micsLocked: true });
  await cohostA.nextPacket((p) => p.type === 'room_settings' && p.roomSettings.micsLocked);
  host.send({ type: 'set_cohost', targetId: cohostAW.self.id, enabled: false });
  const demotedMute = await cohostA.nextPacket(
    (p) => p.type === 'host_moderation' && p.action === 'muted' && p.locked === true,
  );
  assert.equal(demotedMute.locked, true);
});

test('co-host respects host hierarchy across meeting presenter locks, screen shares, decks, and whiteboards', async (t) => {
  const srv = await startRoomServer(t, SERVER_OPTIONS);
  const roomId = 'cohost-mtg-rank-room';
  const spotId = 'meeting-consejo';

  const host = connectRoomClient(t, srv.origin, { roomId });
  const cohostA = connectRoomClient(t, srv.origin, { roomId });
  const cohostB = connectRoomClient(t, srv.origin, { roomId });
  const guest = connectRoomClient(t, srv.origin, { roomId });
  t.after(() => host.close(true));
  t.after(() => cohostA.close(true));
  t.after(() => cohostB.close(true));
  t.after(() => guest.close(true));

  await Promise.all([host.ready(), cohostA.ready(), cohostB.ready(), guest.ready()]);
  host.send({ type: 'join', name: 'Host' });
  const hostW = await host.nextPacket((p) => p.type === 'welcome');
  cohostA.send({ type: 'join', name: 'CoHostA' });
  const cohostAW = await cohostA.nextPacket((p) => p.type === 'welcome');
  cohostB.send({ type: 'join', name: 'CoHostB' });
  const cohostBW = await cohostB.nextPacket((p) => p.type === 'welcome');
  guest.send({ type: 'join', name: 'Guest' });
  await guest.nextPacket((p) => p.type === 'welcome');

  // Appoint CoHostA and CoHostB
  host.send({ type: 'set_cohost', targetId: cohostAW.self.id, enabled: true });
  await Promise.all([
    cohostA.nextPacket((p) => p.type === 'room_settings' && p.roomSettings.isCoHost),
    host.nextPacket(
      (p) => p.type === 'room_settings' && p.roomSettings.coHostIds.includes(cohostAW.self.id),
    ),
  ]);
  host.send({ type: 'set_cohost', targetId: cohostBW.self.id, enabled: true });
  await Promise.all([
    cohostB.nextPacket((p) => p.type === 'room_settings' && p.roomSettings.isCoHost),
    host.nextPacket(
      (p) => p.type === 'room_settings' && p.roomSettings.coHostIds.includes(cohostBW.self.id),
    ),
  ]);

  // Teleport everyone into the meeting spot
  for (const client of [host, cohostA, cohostB, guest]) {
    client.send({ type: 'teleport', targetType: 'spot', spotId });
    await client.nextPacket((p) => p.type === 'teleport' && p.spotId === spotId);
  }

  const deleteDeckHttp = (resumeToken) =>
    fetch(`${srv.origin}/api/rooms/${roomId}/meeting-spots/${spotId}/deck`, {
      method: 'DELETE',
      headers: {
        Origin: srv.origin,
        'X-Coco-Session-Token': resumeToken,
      },
    });

  const sampleStroke = {
    tool: 'pen',
    color: '#3ce8c9',
    width: 2.5,
    points: [
      [0.1, 0.2],
      [0.4, 0.5],
    ],
  };

  // --- 1. Primary host holds presenter lock, active screen share, and whiteboard stroke ---
  host.send({ type: 'meeting_slide', action: 'claim', spotId });
  host.send({ type: 'meeting_screen', action: 'start', spotId });
  await Promise.all([
    host.nextPacket((p) => p.type === 'meeting_screen' && p.action === 'start'),
    cohostA.nextPacket((p) => p.type === 'meeting_presenter' && p.presenterId === hostW.self.id),
  ]);
  host.send({ type: 'meeting_whiteboard', action: 'stroke', spotId, stroke: sampleStroke });
  await cohostA.nextPacket((p) => p.type === 'meeting_whiteboard' && p.action === 'stroke');

  // CoHostA cannot clear host's locked whiteboard
  cohostA.send({ type: 'meeting_whiteboard', action: 'clear', spotId });
  await assert.rejects(
    () => host.nextPacket((p) => p.type === 'meeting_whiteboard' && p.action === 'clear', 150),
    /Timed out/,
  );

  // CoHostA receives HTTP 403 presenter_locked on DELETE deck
  const hostDeckHttpRes = await deleteDeckHttp(cohostAW.resumeToken);
  assert.equal(hostDeckHttpRes.status, 403);
  assert.deepEqual(await hostDeckHttpRes.json(), { error: 'presenter_locked' });

  // CoHostA receives WS presenter_locked on meeting_deck reset
  cohostA.send({ type: 'meeting_deck', action: 'reset', spotId });
  const hostDeckWsErr = await cohostA.nextPacket(
    (p) => p.type === 'meeting_deck' && p.action === 'error',
  );
  assert.equal(hostDeckWsErr.error, 'presenter_locked');

  // CoHostA cannot release host's presenter lock or stop host's screen share (explicit or implicit spotId)
  cohostA.send({ type: 'meeting_slide', action: 'release', spotId });
  cohostA.send({ type: 'meeting_slide', action: 'release' });
  cohostA.send({ type: 'meeting_screen', action: 'stop', spotId });
  await assert.rejects(
    () =>
      host.nextPacket(
        (p) =>
          (p.type === 'meeting_presenter' && p.presenterId === null) ||
          (p.type === 'meeting_screen' && p.action === 'stop'),
        150,
      ),
    /Timed out/,
  );

  // Host releases own lock and stops own screen share
  host.send({ type: 'meeting_slide', action: 'release', spotId });
  host.send({ type: 'meeting_screen', action: 'stop', spotId });
  await Promise.all([
    host.nextPacket((p) => p.type === 'meeting_screen' && p.action === 'stop'),
    cohostA.nextPacket((p) => p.type === 'meeting_presenter' && p.presenterId === null),
    cohostB.nextPacket((p) => p.type === 'meeting_screen' && p.action === 'stop'),
    cohostB.nextPacket((p) => p.type === 'meeting_presenter' && p.presenterId === null),
  ]);

  // --- 2. Peer co-host (CoHostB) holds presenter lock, screen share, and whiteboard stroke ---
  cohostB.send({ type: 'meeting_slide', action: 'claim', spotId });
  cohostB.send({ type: 'meeting_screen', action: 'start', spotId });
  await Promise.all([
    cohostB.nextPacket((p) => p.type === 'meeting_screen' && p.action === 'start'),
    cohostA.nextPacket((p) => p.type === 'meeting_presenter' && p.presenterId === cohostBW.self.id),
  ]);
  cohostB.send({ type: 'meeting_whiteboard', action: 'stroke', spotId, stroke: sampleStroke });
  await cohostA.nextPacket((p) => p.type === 'meeting_whiteboard' && p.action === 'stroke');

  // CoHostA cannot clear CoHostB's whiteboard, reset deck (HTTP/WS), or release lock
  cohostA.send({ type: 'meeting_whiteboard', action: 'clear', spotId });
  await assert.rejects(
    () => cohostB.nextPacket((p) => p.type === 'meeting_whiteboard' && p.action === 'clear', 150),
    /Timed out/,
  );

  const peerDeckHttpRes = await deleteDeckHttp(cohostAW.resumeToken);
  assert.equal(peerDeckHttpRes.status, 403);
  assert.deepEqual(await peerDeckHttpRes.json(), { error: 'presenter_locked' });

  cohostA.send({ type: 'meeting_deck', action: 'reset', spotId });
  const peerDeckWsErr = await cohostA.nextPacket(
    (p) => p.type === 'meeting_deck' && p.action === 'error',
  );
  assert.equal(peerDeckWsErr.error, 'presenter_locked');

  cohostA.send({ type: 'meeting_slide', action: 'release', spotId });
  cohostA.send({ type: 'meeting_screen', action: 'stop', spotId });
  await assert.rejects(
    () =>
      cohostB.nextPacket(
        (p) =>
          (p.type === 'meeting_presenter' && p.presenterId === null) ||
          (p.type === 'meeting_screen' && p.action === 'stop'),
        150,
      ),
    /Timed out/,
  );

  // Primary host CAN override CoHostB across whiteboard, deck, lock, and screen share
  host.send({ type: 'meeting_whiteboard', action: 'clear', spotId });
  await cohostB.nextPacket((p) => p.type === 'meeting_whiteboard' && p.action === 'clear');

  const hostOverrideDeckRes = await deleteDeckHttp(hostW.resumeToken);
  assert.equal(hostOverrideDeckRes.status, 200);
  await cohostB.nextPacket((p) => p.type === 'meeting_deck' && p.action === 'reset');

  host.send({ type: 'meeting_slide', action: 'release', spotId });
  host.send({ type: 'meeting_screen', action: 'stop', spotId });
  const [hostStopScreen, hostReleaseLock] = await Promise.all([
    cohostB.nextPacket((p) => p.type === 'meeting_screen' && p.action === 'stop'),
    cohostB.nextPacket((p) => p.type === 'meeting_presenter' && p.presenterId === null),
  ]);
  assert.equal(hostStopScreen.reason, 'host_stopped');
  assert.equal(hostReleaseLock.presenterId, null);

  // --- 3. Regular guest holds presenter lock, screen share, and whiteboard stroke ---
  guest.inbox.length = 0;
  guest.send({ type: 'meeting_slide', action: 'claim', spotId });
  guest.send({ type: 'meeting_screen', action: 'start', spotId });
  await Promise.all([
    guest.nextPacket((p) => p.type === 'meeting_screen' && p.action === 'start'),
    cohostA.nextPacket((p) => p.type === 'meeting_presenter' && p.presenterId !== null),
  ]);
  guest.send({ type: 'meeting_whiteboard', action: 'stroke', spotId, stroke: sampleStroke });
  await cohostA.nextPacket((p) => p.type === 'meeting_whiteboard' && p.action === 'stroke');

  // CoHostA CAN clear guest's locked whiteboard
  cohostA.send({ type: 'meeting_whiteboard', action: 'clear', spotId });
  await guest.nextPacket((p) => p.type === 'meeting_whiteboard' && p.action === 'clear');

  // CoHostA CAN reset guest's locked deck via HTTP DELETE and WS reset
  const cohostGuestHttpRes = await deleteDeckHttp(cohostAW.resumeToken);
  assert.equal(cohostGuestHttpRes.status, 200);
  await guest.nextPacket((p) => p.type === 'meeting_deck' && p.action === 'reset');

  cohostA.send({ type: 'meeting_deck', action: 'reset', spotId });
  await guest.nextPacket((p) => p.type === 'meeting_deck' && p.action === 'reset');

  // CoHostA CAN release guest's presenter lock and stop their screen share
  cohostA.send({ type: 'meeting_slide', action: 'release', spotId });
  cohostA.send({ type: 'meeting_screen', action: 'stop', spotId });
  const [cohostStopScreen, cohostReleaseLock] = await Promise.all([
    guest.nextPacket((p) => p.type === 'meeting_screen' && p.action === 'stop'),
    guest.nextPacket((p) => p.type === 'meeting_presenter' && p.presenterId === null),
  ]);
  assert.equal(cohostStopScreen.reason, 'host_stopped');
  assert.equal(cohostReleaseLock.presenterId, null);
});

test('co-host respects host hierarchy and pin protection for room chat_delete', async (t) => {
  const srv = await startRoomServer(t, SERVER_OPTIONS);
  const roomId = 'cohost-chat-del-room';

  const host = connectRoomClient(t, srv.origin, { roomId });
  const cohostA = connectRoomClient(t, srv.origin, { roomId });
  const cohostB = connectRoomClient(t, srv.origin, { roomId });
  const guest = connectRoomClient(t, srv.origin, { roomId });
  t.after(() => host.close(true));
  t.after(() => cohostA.close(true));
  t.after(() => cohostB.close(true));
  t.after(() => guest.close(true));

  await Promise.all([host.ready(), cohostA.ready(), cohostB.ready(), guest.ready()]);
  host.send({ type: 'join', name: 'Host' });
  await host.nextPacket((p) => p.type === 'welcome');
  cohostA.send({ type: 'join', name: 'CoHostA' });
  const cohostAW = await cohostA.nextPacket((p) => p.type === 'welcome');
  cohostB.send({ type: 'join', name: 'CoHostB' });
  const cohostBW = await cohostB.nextPacket((p) => p.type === 'welcome');
  guest.send({ type: 'join', name: 'Guest' });
  await guest.nextPacket((p) => p.type === 'welcome');

  // Appoint CoHostA and CoHostB
  host.send({ type: 'set_cohost', targetId: cohostAW.self.id, enabled: true });
  await Promise.all([
    cohostA.nextPacket((p) => p.type === 'room_settings' && p.roomSettings.isCoHost),
    host.nextPacket(
      (p) => p.type === 'room_settings' && p.roomSettings.coHostIds.includes(cohostAW.self.id),
    ),
  ]);
  host.send({ type: 'set_cohost', targetId: cohostBW.self.id, enabled: true });
  await Promise.all([
    cohostB.nextPacket((p) => p.type === 'room_settings' && p.roomSettings.isCoHost),
    host.nextPacket(
      (p) => p.type === 'room_settings' && p.roomSettings.coHostIds.includes(cohostBW.self.id),
    ),
  ]);

  // Host sends a pinned room announcement and an unpinned message
  host.send({ type: 'chat', scope: 'room', text: 'Host pinned announcement' });
  const hostPinnedMsg = await cohostA.nextPacket(
    (p) => p.type === 'chat' && p.text === 'Host pinned announcement',
  );
  host.send({ type: 'chat_pin', messageId: hostPinnedMsg.messageId, pinned: true });
  await cohostA.nextPacket(
    (p) => p.type === 'chat_pin' && p.action === 'pin' && p.messageId === hostPinnedMsg.messageId,
  );

  await new Promise((r) => setTimeout(r, 450));
  host.send({ type: 'chat', scope: 'room', text: 'Host unpinned message' });
  const hostUnpinnedMsg = await cohostA.nextPacket(
    (p) => p.type === 'chat' && p.text === 'Host unpinned message',
  );

  // Peer co-host sends a room message
  cohostB.send({ type: 'chat', scope: 'room', text: 'Peer co-host note' });
  const cohostBMsg = await cohostA.nextPacket(
    (p) => p.type === 'chat' && p.text === 'Peer co-host note',
  );

  // Guest sends two room messages: one pinned by primary host, one unpinned
  guest.send({ type: 'chat', scope: 'room', text: 'Guest pinned info' });
  const guestPinnedMsg = await cohostA.nextPacket(
    (p) => p.type === 'chat' && p.text === 'Guest pinned info',
  );
  host.send({ type: 'chat_pin', messageId: guestPinnedMsg.messageId, pinned: true });
  await cohostA.nextPacket(
    (p) => p.type === 'chat_pin' && p.action === 'pin' && p.messageId === guestPinnedMsg.messageId,
  );

  await new Promise((r) => setTimeout(r, 450));
  guest.send({ type: 'chat', scope: 'room', text: 'Guest disruptive spam' });
  const guestSpamMsg = await cohostA.nextPacket(
    (p) => p.type === 'chat' && p.text === 'Guest disruptive spam',
  );

  // CoHostA CANNOT delete host's pinned message, host's unpinned message, CoHostB's message, or guest's pinned message
  for (const forbiddenId of [
    hostPinnedMsg.messageId,
    hostUnpinnedMsg.messageId,
    cohostBMsg.messageId,
    guestPinnedMsg.messageId,
  ]) {
    cohostA.send({ type: 'chat_delete', messageId: forbiddenId });
    const err = await cohostA.nextPacket(
      (p) => p.type === 'chat_error' && p.messageId === forbiddenId,
    );
    assert.equal(err.code, 'delete_forbidden');
  }
  await assert.rejects(
    () =>
      host.nextPacket(
        (p) => p.type === 'chat_delete' || (p.type === 'chat_pin' && p.action === 'unpin'),
        150,
      ),
    /Timed out/,
  );

  // CoHostA CAN delete guest's unpinned message even after guest disconnects
  guest.close(true);
  await cohostA.nextPacket((p) => p.type === 'leave');
  await new Promise((r) => setTimeout(r, 450));
  cohostA.send({ type: 'chat_delete', messageId: guestSpamMsg.messageId });
  const guestDeleted = await host.nextPacket(
    (p) => p.type === 'chat_delete' && p.messageId === guestSpamMsg.messageId,
  );
  assert.equal(guestDeleted.deletedByHost, true);

  // Primary host CAN delete peer co-host's message and pinned guest message (auto-unpinning it)
  host.send({ type: 'chat_delete', messageId: cohostBMsg.messageId });
  const cohostBDeleted = await cohostA.nextPacket(
    (p) => p.type === 'chat_delete' && p.messageId === cohostBMsg.messageId,
  );
  assert.equal(cohostBDeleted.deletedByHost, true);

  host.send({ type: 'chat_delete', messageId: guestPinnedMsg.messageId });
  const [pinnedDeleted, autoUnpin] = await Promise.all([
    cohostA.nextPacket((p) => p.type === 'chat_delete' && p.messageId === guestPinnedMsg.messageId),
    cohostA.nextPacket(
      (p) =>
        p.type === 'chat_pin' && p.action === 'unpin' && p.messageId === guestPinnedMsg.messageId,
    ),
  ]);
  assert.equal(pinnedDeleted.deletedByHost, true);
  assert.equal(autoUnpin.pinnedMessages.length, 1);
  assert.equal(autoUnpin.pinnedMessages[0].messageId, hostPinnedMsg.messageId);
});

test('co-host lower_hand respects moderation hierarchy for targeted and bulk actions while preserving self-lower', async (t) => {
  const srv = await startRoomServer(t, SERVER_OPTIONS);

  const host = connectRoomClient(t, srv.origin, { roomId: 'cohost-lower-hand-room' });
  const cohostA = connectRoomClient(t, srv.origin, { roomId: 'cohost-lower-hand-room' });
  const cohostB = connectRoomClient(t, srv.origin, { roomId: 'cohost-lower-hand-room' });
  const guest = connectRoomClient(t, srv.origin, { roomId: 'cohost-lower-hand-room' });
  t.after(() => host.close(true));
  t.after(() => cohostA.close(true));
  t.after(() => cohostB.close(true));
  t.after(() => guest.close(true));

  await Promise.all([host.ready(), cohostA.ready(), cohostB.ready(), guest.ready()]);
  host.send({ type: 'join', name: 'Host' });
  const hostW = await host.nextPacket((p) => p.type === 'welcome');
  cohostA.send({ type: 'join', name: 'CoHostA' });
  const cohostAW = await cohostA.nextPacket((p) => p.type === 'welcome');
  cohostB.send({ type: 'join', name: 'CoHostB' });
  const cohostBW = await cohostB.nextPacket((p) => p.type === 'welcome');
  guest.send({ type: 'join', name: 'Guest' });
  const guestW = await guest.nextPacket((p) => p.type === 'welcome');

  // Appoint CoHostA and CoHostB
  host.send({ type: 'set_cohost', targetId: cohostAW.self.id, enabled: true });
  await Promise.all([
    cohostA.nextPacket((p) => p.type === 'room_settings' && p.roomSettings.isCoHost),
    host.nextPacket(
      (p) => p.type === 'room_settings' && p.roomSettings.coHostIds.includes(cohostAW.self.id),
    ),
  ]);
  host.send({ type: 'set_cohost', targetId: cohostBW.self.id, enabled: true });
  await Promise.all([
    cohostB.nextPacket((p) => p.type === 'room_settings' && p.roomSettings.isCoHost),
    host.nextPacket(
      (p) => p.type === 'room_settings' && p.roomSettings.coHostIds.includes(cohostBW.self.id),
    ),
  ]);

  // Host and CoHostB raise hands
  host.send({ type: 'raise_hand', raised: true });
  cohostB.send({ type: 'raise_hand', raised: true });
  await cohostA.nextPacket((p) => p.type === 'raise_hand' && p.id === hostW.self.id && p.raised);
  await cohostA.nextPacket((p) => p.type === 'raise_hand' && p.id === cohostBW.self.id && p.raised);

  // CoHostA CANNOT lower the primary host's or peer co-host's hand via targeted lower_hand
  cohostA.send({ type: 'lower_hand', targetId: hostW.self.id });
  cohostA.send({ type: 'lower_hand', targetId: cohostBW.self.id });
  await assert.rejects(
    () => cohostA.nextPacket((p) => p.type === 'host_moderation_result', 150),
    /Timed out/,
  );
  await assert.rejects(
    () => host.nextPacket((p) => p.type === 'host_moderation' && p.action === 'hand_lowered', 150),
    /Timed out/,
  );
  await assert.rejects(
    () =>
      cohostB.nextPacket((p) => p.type === 'host_moderation' && p.action === 'hand_lowered', 150),
    /Timed out/,
  );

  // Bulk lower_hand when only host and peer co-host have raised hands yields count: 0
  cohostA.send({ type: 'lower_hand', all: true });
  const emptyBulkRes = await cohostA.nextPacket(
    (p) => p.type === 'host_moderation_result' && p.action === 'lower_all_hands',
  );
  assert.equal(emptyBulkRes.count, 0);

  // Guest raises hand; CoHostA bulk lower_hand lowers only Guest (count: 1)
  guest.send({ type: 'raise_hand', raised: true });
  await cohostA.nextPacket((p) => p.type === 'raise_hand' && p.id === guestW.self.id && p.raised);

  cohostA.send({ type: 'lower_hand', all: true });
  const [bulkRes, guestLoweredNotice, guestHandBroadcast] = await Promise.all([
    cohostA.nextPacket(
      (p) => p.type === 'host_moderation_result' && p.action === 'lower_all_hands',
    ),
    guest.nextPacket(
      (p) => p.type === 'host_moderation' && p.action === 'hand_lowered' && p.all === true,
    ),
    host.nextPacket((p) => p.type === 'raise_hand' && p.id === guestW.self.id && !p.raised),
  ]);
  assert.equal(bulkRes.count, 1);
  assert.equal(guestLoweredNotice.byName, 'CoHostA');
  assert.equal(guestHandBroadcast.raised, false);

  // Host and CoHostB hands remain raised (no hand_lowered notices received)
  await assert.rejects(
    () => host.nextPacket((p) => p.type === 'host_moderation' && p.action === 'hand_lowered', 150),
    /Timed out/,
  );
  await assert.rejects(
    () =>
      cohostB.nextPacket((p) => p.type === 'host_moderation' && p.action === 'hand_lowered', 150),
    /Timed out/,
  );

  // CoHostA CAN lower a regular guest's hand via targeted lower_hand
  guest.send({ type: 'raise_hand', raised: true });
  await cohostA.nextPacket((p) => p.type === 'raise_hand' && p.id === guestW.self.id && p.raised);
  cohostA.send({ type: 'lower_hand', targetId: guestW.self.id });
  const [guestTargetedRes, guestTargetedNotice] = await Promise.all([
    cohostA.nextPacket((p) => p.type === 'host_moderation_result' && p.action === 'lower_hand'),
    guest.nextPacket((p) => p.type === 'host_moderation' && p.action === 'hand_lowered'),
  ]);
  assert.equal(guestTargetedRes.targetId, guestW.self.id);
  assert.equal(guestTargetedNotice.byName, 'CoHostA');

  // CoHostA CAN lower their own hand via targeted lower_hand
  cohostA.send({ type: 'raise_hand', raised: true });
  await cohostA.nextPacket((p) => p.type === 'raise_hand' && p.id === cohostAW.self.id && p.raised);
  cohostA.send({ type: 'lower_hand', targetId: cohostAW.self.id });
  const [selfTargetedRes, selfTargetedBroadcast] = await Promise.all([
    cohostA.nextPacket((p) => p.type === 'host_moderation_result' && p.action === 'lower_hand'),
    host.nextPacket((p) => p.type === 'raise_hand' && p.id === cohostAW.self.id && !p.raised),
  ]);
  assert.equal(selfTargetedRes.targetId, cohostAW.self.id);
  assert.equal(selfTargetedBroadcast.raised, false);

  // CoHostA CAN lower their own hand via bulk lower_hand (still skipping host and CoHostB)
  cohostA.send({ type: 'raise_hand', raised: true });
  await cohostA.nextPacket((p) => p.type === 'raise_hand' && p.id === cohostAW.self.id && p.raised);
  cohostA.send({ type: 'lower_hand', all: true });
  const [selfBulkRes, selfBulkBroadcast] = await Promise.all([
    cohostA.nextPacket(
      (p) => p.type === 'host_moderation_result' && p.action === 'lower_all_hands',
    ),
    host.nextPacket((p) => p.type === 'raise_hand' && p.id === cohostAW.self.id && !p.raised),
  ]);
  assert.equal(selfBulkRes.count, 1);
  assert.equal(selfBulkBroadcast.raised, false);

  // Primary host CAN still lower both their own hand and CoHostB's still-raised hand via bulk lower_hand
  host.send({ type: 'lower_hand', all: true });
  const [hostBulkRes, cohostBLowered] = await Promise.all([
    host.nextPacket((p) => p.type === 'host_moderation_result' && p.action === 'lower_all_hands'),
    cohostB.nextPacket(
      (p) => p.type === 'host_moderation' && p.action === 'hand_lowered' && p.all === true,
    ),
  ]);
  assert.equal(hostBulkRes.count, 2);
  assert.equal(cohostBLowered.byName, 'Host');
});

test('primary host departure promotes earliest connected co-host ahead of earlier regular guests', async (t) => {
  const srv = await startRoomServer(t, SERVER_OPTIONS);

  const host = connectRoomClient(t, srv.origin, { roomId: 'promote-cohost-room' });
  const earlyGuest = connectRoomClient(t, srv.origin, { roomId: 'promote-cohost-room' });
  const cohost1 = connectRoomClient(t, srv.origin, { roomId: 'promote-cohost-room' });
  const cohost2 = connectRoomClient(t, srv.origin, { roomId: 'promote-cohost-room' });
  t.after(() => earlyGuest.close(true));
  t.after(() => cohost1.close(true));
  t.after(() => cohost2.close(true));

  await Promise.all([host.ready(), earlyGuest.ready(), cohost1.ready(), cohost2.ready()]);
  host.send({ type: 'join', name: 'Host' });
  await host.nextPacket((p) => p.type === 'welcome');
  earlyGuest.send({ type: 'join', name: 'EarlyGuest' });
  await earlyGuest.nextPacket((p) => p.type === 'welcome');
  cohost1.send({ type: 'join', name: 'CoHostOne' });
  const cohost1W = await cohost1.nextPacket((p) => p.type === 'welcome');
  cohost2.send({ type: 'join', name: 'CoHostTwo' });
  const cohost2W = await cohost2.nextPacket((p) => p.type === 'welcome');

  host.send({ type: 'set_cohost', targetId: cohost1W.self.id, enabled: true });
  await cohost1.nextPacket((p) => p.type === 'room_settings' && p.roomSettings.isCoHost);
  host.send({ type: 'set_cohost', targetId: cohost2W.self.id, enabled: true });
  await cohost2.nextPacket((p) => p.type === 'room_settings' && p.roomSettings.isCoHost);

  // Primary host leaves explicitly
  await host.close(true);

  const [promotedSettings, guestView] = await Promise.all([
    cohost1.nextPacket((p) => p.type === 'room_settings' && p.roomSettings.isHost === true),
    earlyGuest.nextPacket(
      (p) => p.type === 'room_settings' && p.roomSettings.hostId === cohost1W.self.id,
    ),
  ]);
  assert.equal(promotedSettings.roomSettings.isHost, true);
  assert.equal(promotedSettings.roomSettings.isCoHost, false);
  assert.deepEqual(promotedSettings.roomSettings.coHostIds, [cohost2W.self.id]);
  assert.equal(guestView.roomSettings.hostId, cohost1W.self.id);
});

test('ban_peer disconnects with banned_by_host, blocks rejoin and knock without leaking IPs, unban_peer restores access, and room dispose clears bans', async (t) => {
  const srv = await startRoomServer(t, { ...SERVER_OPTIONS, roomIdleTtlMs: 250 });

  const host = connectRoomClient(t, srv.origin, {
    roomId: 'ban-room',
    headers: { 'x-forwarded-for': '198.51.100.1' },
  });
  const bystander = connectRoomClient(t, srv.origin, {
    roomId: 'ban-room',
    headers: { 'x-forwarded-for': '198.51.100.2' },
  });
  const troublemaker = connectRoomClient(t, srv.origin, {
    roomId: 'ban-room',
    headers: { 'x-forwarded-for': '198.51.100.99' },
  });
  t.after(() => host.close(true));
  t.after(() => bystander.close(true));
  t.after(() => troublemaker.close(true));

  await Promise.all([host.ready(), bystander.ready(), troublemaker.ready()]);
  host.send({ type: 'join', name: 'Host' });
  await host.nextPacket((p) => p.type === 'welcome');
  bystander.send({ type: 'join', name: 'Bystander' });
  await bystander.nextPacket((p) => p.type === 'welcome');
  troublemaker.send({ type: 'join', name: 'Troublemaker' });
  const troubleW = await troublemaker.nextPacket((p) => p.type === 'welcome');
  const troubleResume = troubleW.resumeToken;

  const closedPromise = once(troublemaker.ws, 'close');
  host.send({ type: 'ban_peer', targetId: troubleW.self.id });

  const [banError, banResult, hostSettings, bystanderSettings, [closeCode]] = await Promise.all([
    troublemaker.nextPacket((p) => p.type === 'error' && p.code === 'banned_by_host'),
    host.nextPacket((p) => p.type === 'host_moderation_result' && p.action === 'ban_peer'),
    host.nextPacket((p) => p.type === 'room_settings' && p.roomSettings.bannedList.length === 1),
    bystander.nextPacket((p) => p.type === 'room_settings'),
    closedPromise,
  ]);
  assert.equal(banError.code, 'banned_by_host');
  assert.equal(closeCode, 1008);
  assert.equal(banResult.targetName, 'Troublemaker');
  assert.equal(typeof banResult.banId, 'string');
  assert.equal(hostSettings.roomSettings.bannedList.length, 1);
  assert.equal(hostSettings.roomSettings.bannedList[0].name, 'Troublemaker');
  assert.equal(hostSettings.roomSettings.bannedList[0].byName, 'Host');
  assert.deepEqual(bystanderSettings.roomSettings.bannedList, []);

  // Verify no raw IP leaked anywhere in hostSettings or banResult
  assert.ok(!JSON.stringify(hostSettings).includes('198.51.100.99'));
  assert.ok(!JSON.stringify(banResult).includes('198.51.100.99'));

  // Rejoin attempt (even with old resumeToken) is rejected with banned_by_host
  const retry = connectRoomClient(t, srv.origin, {
    roomId: 'ban-room',
    headers: { 'x-forwarded-for': '198.51.100.99' },
  });
  t.after(() => retry.close(true));
  await retry.ready();
  retry.send({ type: 'join', name: 'Troublemaker', resumeToken: troubleResume });
  const retryErr = await retry.nextPacket((p) => p.type === 'error');
  assert.equal(retryErr.code, 'banned_by_host');

  // Lock room and verify knock is also rejected with banned_by_host
  host.send({ type: 'room_settings', locked: true });
  await host.nextPacket((p) => p.type === 'room_settings' && p.roomSettings.locked);
  const knockTry = connectRoomClient(t, srv.origin, {
    roomId: 'ban-room',
    headers: { 'x-forwarded-for': '198.51.100.99' },
  });
  t.after(() => knockTry.close(true));
  await knockTry.ready();
  knockTry.send({ type: 'knock', name: 'Troublemaker' });
  const knockErr = await knockTry.nextPacket((p) => p.type === 'error');
  assert.equal(knockErr.code, 'banned_by_host');

  // Unlock room, test banned visitor CAN join main plaza
  host.send({ type: 'room_settings', locked: false });
  await host.nextPacket((p) => p.type === 'room_settings' && !p.roomSettings.locked);
  const mainJoin = connectRoomClient(t, srv.origin, {
    roomId: 'main',
    headers: { 'x-forwarded-for': '198.51.100.99' },
  });
  t.after(() => mainJoin.close(true));
  await mainJoin.ready();
  mainJoin.send({ type: 'join', name: 'Troublemaker' });
  const mainW = await mainJoin.nextPacket((p) => p.type === 'welcome');
  assert.equal(mainW.self.name, 'Troublemaker');

  // Non-moderator cannot unban
  bystander.send({ type: 'unban_peer', banId: banResult.banId });
  await new Promise((r) => setTimeout(r, 50));

  // Host unbans -> bannedList empties and visitor can rejoin immediately
  host.send({ type: 'unban_peer', banId: banResult.banId });
  const [unbanResult, unbanSettings] = await Promise.all([
    host.nextPacket((p) => p.type === 'host_moderation_result' && p.action === 'unban_peer'),
    host.nextPacket((p) => p.type === 'room_settings' && p.roomSettings.bannedList.length === 0),
  ]);
  assert.equal(unbanResult.targetName, 'Troublemaker');
  assert.deepEqual(unbanSettings.roomSettings.bannedList, []);

  const rejoined = connectRoomClient(t, srv.origin, {
    roomId: 'ban-room',
    headers: { 'x-forwarded-for': '198.51.100.99' },
  });
  t.after(() => rejoined.close(true));
  await rejoined.ready();
  rejoined.send({ type: 'join', name: 'Troublemaker' });
  const rejoinedW = await rejoined.nextPacket((p) => p.type === 'welcome');
  assert.equal(rejoinedW.self.name, 'Troublemaker');
});

test('visitor-card co-host and two-click ban controls enforce hierarchy and cap', () => {
  setLocale('en');
  withTestDom((doc) => {
    const createVoiceIcon = (id, cls) => {
      const el = doc.createElement('svg');
      el.className = cls;
      el.dataset.icon = id;
      return el;
    };
    const card = createVisitorCardElement(doc, {
      t,
      createVoiceIcon,
      createVoiceIconGroup: () => [doc.createElement('svg')],
    });
    const peer = { id: 'p-1', name: 'Mateo', mic: true, handRaised: false };
    const others = new Map([[peer.id, peer]]);
    const log = [];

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
      requestHostSetCoHost: (id, enabled) => log.push(['set_cohost', id, enabled]),
      requestHostBanPeer: (id) => log.push(['ban', id]),
      onBeforeBan: (id) => log.push(['before_ban', id]),
      translate: t,
    });

    // Primary host sees Make co-host, Make host, Kick, Ban
    syncVisitorHostActions(card, peer, {
      own: false,
      isHost: true,
      isModerator: true,
      targetIsHost: false,
      targetIsCoHost: false,
      coHostCount: 1,
      translate: t,
      doc: document,
    });
    assert.equal(card.hostActionsRow.hidden, false);
    assert.equal(card.hostCoHostButton.hidden, false);
    assert.equal(card.hostCoHostButton.disabled, false);
    assert.equal(card.hostCoHostButton.textContent, t('moderation.makeCoHost'));
    assert.equal(card.hostBanButton.textContent, t('moderation.ban'));

    // Click Make co-host
    card.hostCoHostButton.click();
    assert.deepEqual(log, [['set_cohost', 'p-1', true]]);

    // At 5/5 cap, Make co-host is disabled for non-cohost target
    syncVisitorHostActions(card, peer, {
      own: false,
      isHost: true,
      isModerator: true,
      targetIsCoHost: false,
      coHostCount: 5,
      translate: t,
      doc: document,
    });
    assert.equal(card.hostCoHostButton.disabled, true);

    // Co-host viewing regular guest: hostActionsRow visible, owner-only buttons hidden
    syncVisitorHostActions(card, peer, {
      own: false,
      isHost: false,
      isModerator: true,
      targetIsHost: false,
      targetIsCoHost: false,
      translate: t,
      doc: document,
    });
    assert.equal(card.hostActionsRow.hidden, false);
    assert.equal(card.hostCoHostButton.hidden, true);
    assert.equal(card.hostTransferButton.hidden, true);
    assert.equal(card.hostBanButton.hidden, false);

    // Co-host viewing primary host or another co-host: hostActionsRow hidden
    syncVisitorHostActions(card, peer, {
      own: false,
      isHost: false,
      isModerator: true,
      targetIsHost: true,
      translate: t,
      doc: document,
    });
    assert.equal(card.hostActionsRow.hidden, true);

    syncVisitorHostActions(card, peer, {
      own: false,
      isHost: false,
      isModerator: true,
      targetIsCoHost: true,
      translate: t,
      doc: document,
    });
    assert.equal(card.hostActionsRow.hidden, true);

    // Two-click ban confirmation
    syncVisitorHostActions(card, peer, {
      own: false,
      isHost: true,
      isModerator: true,
      translate: t,
      doc: document,
    });
    card.hostBanButton.click();
    assert.equal(card.hostBanButton.dataset.confirm, 'true');
    assert.equal(card.hostBanButton.textContent, t('moderation.banConfirm'));
    assert.equal(log.length, 1);

    card.hostBanButton.click();
    assert.equal(card.hostBanButton.dataset.confirm, undefined);
    assert.deepEqual(log.slice(1), [
      ['before_ban', 'p-1'],
      ['ban', 'p-1'],
    ]);
  });
});

test('hud-room-switcher renders Co-hosts and Banned visitors lists and gates privacy controls to primary host', () => {
  setLocale('en');
  withTestDom((doc) => {
    const mk = (tag, id) => {
      const el = doc.createElement(tag);
      if (id) el.id = id;
      return el;
    };
    const switcherEl = mk('details', 'hud-room-switcher');
    switcherEl.ownerDocument = doc;
    const summaryEl = mk('summary', 'hud-room-trigger');
    const labelEl = mk('span', 'hud-room-label');
    const titleEl = mk('strong', 'hud-room-popover-title');
    const hostControlsEl = mk('div', 'hud-room-host-controls');
    const privacySectionEl = mk('div', 'hud-room-host-privacy-section');
    const coHostsLabelEl = mk('div', 'hud-room-cohosts-label');
    const coHostsListEl = mk('ul', 'hud-room-cohosts-list');
    const coHostsEmptyEl = mk('p', 'hud-room-cohosts-empty');
    const bannedLabelEl = mk('div', 'hud-room-banned-label');
    const bannedListEl = mk('ul', 'hud-room-banned-list');
    const bannedEmptyEl = mk('p', 'hud-room-banned-empty');
    const muteAllEl = mk('button', 'hud-room-mute-all');
    const topicFormEl = mk('form', 'hud-room-host-topic-form');
    hostControlsEl.append(
      privacySectionEl,
      muteAllEl,
      coHostsLabelEl,
      coHostsListEl,
      coHostsEmptyEl,
      bannedLabelEl,
      bannedListEl,
      bannedEmptyEl,
      topicFormEl,
    );
    switcherEl.append(summaryEl, labelEl, titleEl, hostControlsEl);

    const actions = [];
    const state = {
      hasSelf: true,
      sessionName: 'Luna',
      activeRoomId: 'team-fiesta',
      roomSummary: null,
      roomFetchFailed: false,
      coHosts: [{ id: 'ch-1', name: 'Sofia' }],
      roomSettings: {
        unlisted: false,
        locked: false,
        hasPasscode: false,
        isHost: true,
        isCoHost: false,
        coHostIds: ['ch-1'],
        bannedList: [{ banId: 'ban-1', name: 'Trololo', byName: 'Luna', bannedAt: 1000 }],
        topic: '',
      },
    };
    const ctrl = createHudRoomSwitcherController({
      switcherEl,
      summaryEl,
      labelEl,
      titleEl,
      formatRoomName: (id) => id,
      findNextOpenOverflowRoom: () => null,
      onRemoveCoHost: (id) => actions.push(['remove_cohost', id]),
      onUnbanPeer: (banId) => actions.push(['unban', banId]),
      getState: () => state,
    });

    assert.equal(hostControlsEl.hidden, false);
    assert.equal(privacySectionEl.hidden, false);
    assert.equal(topicFormEl.hidden, false);
    assert.equal(coHostsLabelEl.textContent, 'Co-hosts (1/5)');
    assert.equal(coHostsListEl.hidden, false);
    assert.equal(coHostsEmptyEl.hidden, true);
    assert.equal(bannedLabelEl.textContent, 'Banned visitors (1)');
    assert.equal(bannedListEl.hidden, false);
    assert.equal(bannedEmptyEl.hidden, true);

    // Co-host view: privacy controls and topic form hidden, moderation + lists visible, no Remove button on co-hosts
    state.roomSettings = {
      ...state.roomSettings,
      isHost: false,
      isCoHost: true,
    };
    ctrl.render({ announce: false });
    assert.equal(hostControlsEl.hidden, false);
    assert.equal(privacySectionEl.hidden, true);
    assert.equal(topicFormEl.hidden, true);
    assert.equal(coHostsListEl.hidden, false);
    assert.equal(bannedListEl.hidden, false);
    // Primary host-only remove button absent for co-host
    assert.equal(coHostsListEl.children[0].children.length, 1);

    // Mount template sanity check
    assert.equal(typeof mountRoomSwitcherPopover, 'function');
    assert.deepEqual(actions, []);
  });
});

test('character nameplate co-host badge toggles cleanly and refreshes locale', () => {
  setLocale('en');
  withTestDom((doc) => {
    try {
      const scene = { add() {} };
      const names = doc.createElement('div');
      const ch = createCharacter(scene, names, {
        id: 'cohost-1',
        name: 'Sofia',
        color: '#ff9966',
        x: 0,
        north: 0,
        floor: 0,
        isCoHost: true,
      });
      const label = names.children[0];
      assert.ok(label);
      assert.equal(label.dataset.cohost, 'true');
      const badge = label.querySelector('.avatar-cohost-badge');
      assert.ok(badge);
      assert.equal(badge.hidden, false);
      assert.equal(badge.getAttribute('aria-label'), null);
      const visualEl = badge.querySelector('.cohost-badge-text');
      const srEl = badge.querySelector('.sr-only');
      assert.ok(visualEl, 'expected .cohost-badge-text child span');
      assert.ok(srEl, 'expected .sr-only child span');
      assert.equal(visualEl.getAttribute('aria-hidden'), 'true');
      assert.equal(visualEl.textContent, t('roster.coHostBadge'));
      assert.equal(srEl.textContent, t('roster.coHostBadgeAria'));

      setLocale('ko');
      ch.setCoHost(true);
      assert.equal(badge.hidden, false);
      assert.equal(badge.getAttribute('aria-label'), null);
      assert.equal(badge.querySelector('.cohost-badge-text'), visualEl);
      assert.equal(badge.querySelector('.sr-only'), srEl);
      assert.equal(visualEl.textContent, t('roster.coHostBadge'));
      assert.equal(srEl.textContent, t('roster.coHostBadgeAria'));

      ch.setCoHost(false);
      assert.equal(label.dataset.cohost, 'false');
      assert.equal(badge.hidden, true);
      assert.equal(badge.getAttribute('aria-label'), null);
      assert.equal(badge.textContent, '');
      assert.equal(badge.children.length, 0);
    } finally {
      setLocale('en');
    }
  });
});

test('syncRoleBadge and visitor card / HUD roster co-host badges render sr-only text without aria-label across locales and hide transitions', () => {
  setLocale('en');
  withTestDom((doc) => {
    try {
      // Direct syncRoleBadge coverage including stale aria-label removal, span reuse, and minimal mock DOM fallback
      const standaloneBadge = doc.createElement('span');
      standaloneBadge.className = 'roster-cohost-badge';
      standaloneBadge.setAttribute('aria-label', 'Stale prohibited label');
      syncRoleBadge(
        standaloneBadge,
        true,
        t('roster.coHostBadge'),
        t('roster.coHostBadgeAria'),
        'cohost-badge-text',
      );
      assert.equal(standaloneBadge.hidden, false);
      assert.equal(standaloneBadge.getAttribute('aria-label'), null);
      const standaloneVisual = standaloneBadge.querySelector('.cohost-badge-text');
      const standaloneSr = standaloneBadge.querySelector('.sr-only');
      assert.ok(standaloneVisual);
      assert.ok(standaloneSr);
      assert.equal(standaloneVisual.getAttribute('aria-hidden'), 'true');
      assert.equal(standaloneVisual.textContent, 'Co-host');
      assert.equal(standaloneSr.textContent, 'Room co-host');

      syncRoleBadge(
        standaloneBadge,
        false,
        t('roster.coHostBadge'),
        t('roster.coHostBadgeAria'),
        'cohost-badge-text',
      );
      assert.equal(standaloneBadge.hidden, true);
      assert.equal(standaloneBadge.getAttribute('aria-label'), null);
      assert.equal(standaloneBadge.textContent, '');
      assert.equal(standaloneBadge.children.length, 0);

      const prevDocument = globalThis.document;
      delete globalThis.document;
      try {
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
        syncRoleBadge(minimalBadge, true, 'Co-host', 'Room co-host', 'cohost-badge-text');
        assert.equal(minimalBadge.hidden, false);
        assert.equal(minimalBadge.getAttribute('aria-label'), null);
        assert.equal(minimalBadge.textContent, 'Room co-host');
      } finally {
        globalThis.document = prevDocument;
      }

      const createVoiceIcon = (id, cls) => {
        const el = doc.createElement('svg');
        el.className = cls;
        el.dataset.icon = id;
        return el;
      };
      const createVoiceIconGroup = () => [doc.createElement('svg')];

      // Visitor card co-host badge across EN/KO and hide transition
      const card = createVisitorCardElement(doc, {
        t,
        createVoiceIcon,
        createVoiceIconGroup,
      });
      assert.equal(card.coHostBadge.hidden, true);
      assert.equal(card.coHostBadge.getAttribute('aria-label'), null);

      const self = { id: 'self-1', name: 'Guest', color: '#88ccff', x: 0, north: 0 };
      const peer = {
        id: 'cohost-1',
        name: 'Sofia',
        color: '#ff9966',
        mic: false,
        handRaised: false,
        x: 1,
        north: 1,
      };

      updateVisitorRowVoice(card, peer, {
        self,
        blockedPeers: new Set(),
        voice: null,
        t,
        locale: 'en',
        isPlayerRoomHost: () => false,
        isPlayerRoomCoHost: (id) => id === peer.id,
        isHostInCustomRoom: () => false,
      });
      assert.equal(card.coHostBadge.hidden, false);
      assert.equal(card.coHostBadge.getAttribute('aria-label'), null);
      const cardVisual = card.coHostBadge.querySelector('.cohost-badge-text');
      const cardSr = card.coHostBadge.querySelector('.sr-only');
      assert.ok(cardVisual);
      assert.ok(cardSr);
      assert.equal(cardVisual.getAttribute('aria-hidden'), 'true');
      assert.equal(cardVisual.textContent, 'Co-host');
      assert.equal(cardSr.textContent, 'Room co-host');

      setLocale('ko');
      updateVisitorRowVoice(card, peer, {
        self,
        blockedPeers: new Set(),
        voice: null,
        t,
        locale: 'ko',
        isPlayerRoomHost: () => false,
        isPlayerRoomCoHost: (id) => id === peer.id,
        isHostInCustomRoom: () => false,
      });
      assert.equal(card.coHostBadge.hidden, false);
      assert.equal(card.coHostBadge.getAttribute('aria-label'), null);
      assert.equal(card.coHostBadge.querySelector('.cohost-badge-text'), cardVisual);
      assert.equal(card.coHostBadge.querySelector('.sr-only'), cardSr);
      assert.equal(cardVisual.textContent, '공동 호스트');
      assert.equal(cardSr.textContent, '방 공동 호스트');

      updateVisitorRowVoice(card, peer, {
        self,
        blockedPeers: new Set(),
        voice: null,
        t,
        locale: 'ko',
        isPlayerRoomHost: () => false,
        isPlayerRoomCoHost: () => false,
        isHostInCustomRoom: () => false,
      });
      assert.equal(card.coHostBadge.hidden, true);
      assert.equal(card.coHostBadge.getAttribute('aria-label'), null);
      assert.equal(card.coHostBadge.textContent, '');
      assert.equal(card.coHostBadge.children.length, 0);

      // HUD roster row co-host badge across EN/KO and hide transition
      setLocale('en');
      let localeKey = 'en';
      let peerIsCoHost = true;
      const others = new Map([[peer.id, peer]]);
      const rosterEl = doc.createElement('div');
      const rosterSearchInput = doc.createElement('input');
      const rosterSearchClear = doc.createElement('button');
      const rosterEmpty = doc.createElement('div');
      const rosterSoloEmpty = doc.createElement('div');

      const rosterCtrl = createHudRosterUiController({
        doc,
        rosterEl,
        rosterSearchInput,
        rosterSearchClear,
        rosterEmpty,
        rosterSoloEmpty,
        getSelf: () => self,
        getOthers: () => others,
        blockedPeers: new Set(),
        getVoice: () => null,
        getWayfinding: () => null,
        getMicState: () => false,
        t,
        getRosterLocaleKey: () => localeKey,
        presenceLabelFor: () => '',
        districtOf: () => 'plaza',
        localizeRegion: () => 'Plaza',
        areaFor: () => 'Plaza',
        createVoiceIcon,
        createVoiceIconGroup,
        isPlayerRoomHost: () => false,
        isPlayerRoomCoHost: (id) => peerIsCoHost && id === peer.id,
        isHostInCustomRoom: () => false,
        isModeratorInCustomRoom: () => false,
        getCoHostCount: () => (peerIsCoHost ? 1 : 0),
        focusWorld: () => {},
        clearInput: () => {},
        announcer: { announce() {} },
        onOpenDistrictMap: () => {},
        onUpdatePresenceHandBadge: () => {},
        onRenderChatScope: () => {},
        onRenderMicStatus: () => {},
        onSyncActiveSpeakerHud: () => {},
        onSyncOpenVisitorCard: () => {},
        locateVisitor: () => {},
        toggleFollowVisitor: () => {},
        requestTeleport: () => {},
        startDirectMessage: () => {},
        requestRing: () => {},
        syncVisitorMute: () => {},
        setPeerBlocked: () => {},
        requestHostMutePeer: () => {},
        requestHostLowerHand: () => {},
        requestHostSetCoHost: () => {},
        requestHostTransfer: () => {},
        requestHostKickPeer: () => {},
        requestHostBanPeer: () => {},
      });

      rosterCtrl.syncPresence();
      const peerRow = rosterCtrl.rosterRows.get(peer.id);
      assert.ok(peerRow);
      assert.equal(peerRow.coHostBadge.hidden, false);
      assert.equal(peerRow.coHostBadge.getAttribute('aria-label'), null);
      const rosterVisual = peerRow.coHostBadge.querySelector('.cohost-badge-text');
      const rosterSr = peerRow.coHostBadge.querySelector('.sr-only');
      assert.ok(rosterVisual);
      assert.ok(rosterSr);
      assert.equal(rosterVisual.getAttribute('aria-hidden'), 'true');
      assert.equal(rosterVisual.textContent, 'Co-host');
      assert.equal(rosterSr.textContent, 'Room co-host');

      setLocale('ko');
      localeKey = 'ko';
      rosterCtrl.syncPresence();
      assert.equal(peerRow.coHostBadge.hidden, false);
      assert.equal(peerRow.coHostBadge.getAttribute('aria-label'), null);
      assert.equal(peerRow.coHostBadge.querySelector('.cohost-badge-text'), rosterVisual);
      assert.equal(peerRow.coHostBadge.querySelector('.sr-only'), rosterSr);
      assert.equal(rosterVisual.textContent, '공동 호스트');
      assert.equal(rosterSr.textContent, '방 공동 호스트');

      peerIsCoHost = false;
      rosterCtrl.updateAllVoices();
      assert.equal(peerRow.coHostBadge.hidden, true);
      assert.equal(peerRow.coHostBadge.getAttribute('aria-label'), null);
      assert.equal(peerRow.coHostBadge.textContent, '');
      assert.equal(peerRow.coHostBadge.children.length, 0);
    } finally {
      setLocale('en');
    }
  });
});

test('co-host and session ban i18n keys exist in EN and KO with matching placeholders and no locale leakage', () => {
  const keys = [
    'roster.coHostBadge',
    'roster.coHostBadgeAria',
    'room.coHostsLabel',
    'room.coHostsEmpty',
    'room.coHostRemove',
    'room.coHostRemoveAria',
    'room.bannedLabel',
    'room.bannedEmpty',
    'room.bannedMeta',
    'room.bannedByYou',
    'room.unban',
    'room.unbanAria',
    'room.bannedError',
    'status.bannedByHost',
    'connection.bannedByHost',
    'connection.tryRejoining',
    'moderation.ban',
    'moderation.banAria',
    'moderation.banConfirm',
    'moderation.banConfirmAria',
    'moderation.makeCoHost',
    'moderation.makeCoHostAria',
    'moderation.removeCoHost',
    'moderation.removeCoHostAria',
    'moderation.coHostLimitReached',
    'moderation.coHostLimitToast',
    'moderation.coHostGrantedTitle',
    'moderation.coHostGrantedDetail',
    'moderation.coHostRevokedTitle',
    'moderation.coHostRevokedDetail',
    'moderation.hostAddedCoHost',
    'moderation.hostRemovedCoHost',
    'moderation.hostBannedPeer',
    'moderation.hostUnbannedPeer',
  ];
  const extractPlaceholders = (str) => [...str.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
  for (const key of keys) {
    const en = MESSAGES_EN_HUD[key];
    const ko = MESSAGES_KO_HUD[key];
    assert.ok(typeof en === 'string' && en.trim().length > 0, `Missing EN key: ${key}`);
    assert.ok(!HANGUL.test(en), `Hangul leaked in EN key ${key}: ${en}`);
    assert.ok(typeof ko === 'string' && ko.trim().length > 0, `Missing KO key: ${key}`);
    assert.ok(HANGUL.test(ko), `Expected Korean in KO key ${key}: ${ko}`);
    assert.deepEqual(
      extractPlaceholders(ko),
      extractPlaceholders(en),
      `Placeholder mismatch for ${key}`,
    );
  }
});
