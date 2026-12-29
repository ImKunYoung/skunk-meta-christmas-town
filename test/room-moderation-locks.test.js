import assert from 'node:assert/strict';
import { test } from 'node:test';
import { VOICE_SAMPLES } from '../shared/voice.js';
import {
  createHudRoomSwitcherController,
  HOST_MODERATION_CONTROLS_HTML,
} from '../src/hud-room-switcher.js';
import { setLocale, t } from '../src/i18n.js';
import { MESSAGES_EN_HUD } from '../src/i18n-en-hud.js';
import { MESSAGES_KO_HUD } from '../src/i18n-ko-hud.js';
import { createOfflineChatOutboxController } from '../src/offline-chat-outbox.js';
import { connectRoomClient, startRoomServer } from './helpers/room-ws-harness.js';

const HANGUL = /[가-힣]/;
const SERVER_OPTIONS = {
  maxConnectionsPerIp: 32,
  maxPlayersPerIp: 32,
  joinRateBurst: 64,
  joinRateIntervalMs: 500,
};

function makeMockElement(tagName, id = '') {
  const attrs = new Map();
  const children = [];
  const listeners = new Map();
  const classes = new Set();
  const el = {
    tagName: String(tagName).toUpperCase(),
    id,
    type: '',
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
    replaceChildren(...nodes) {
      children.length = 0;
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
    click() {
      for (const fn of listeners.get('click') ?? []) fn({ target: el });
    },
    focus() {},
  };
  return el;
}

test('host micsLocked mutes non-hosts immediately, blocks non-host unmute and voice frames, keeps host unmuted, and delivers state to late joiners', async (t) => {
  const srv = await startRoomServer(t, SERVER_OPTIONS);

  const host = connectRoomClient(t, srv.origin, { roomId: 'stage-talk' });
  const guest = connectRoomClient(t, srv.origin, { roomId: 'stage-talk' });
  t.after(() => host.close(true));
  t.after(() => guest.close(true));

  await host.ready();
  host.send({ type: 'join', name: 'HostSofia' });
  const hostWelcome = await host.nextPacket((p) => p.type === 'welcome');
  assert.equal(hostWelcome.roomSettings.isHost, true);
  assert.equal(hostWelcome.roomSettings.micsLocked, false);
  assert.equal(hostWelcome.roomSettings.chatPaused, false);

  await guest.ready();
  guest.send({ type: 'join', name: 'GuestDiego' });
  const guestWelcome = await guest.nextPacket((p) => p.type === 'welcome');
  const guestId = guestWelcome.self.id;
  assert.equal(guestWelcome.roomSettings.isHost, false);
  assert.equal(guestWelcome.roomSettings.micsLocked, false);

  // Both host and guest enable mics
  host.send({ type: 'mic', enabled: true });
  await guest.nextPacket(
    (p) => p.type === 'voice' && p.id === hostWelcome.self.id && p.mic === true,
  );
  guest.send({ type: 'mic', enabled: true });
  await host.nextPacket((p) => p.type === 'voice' && p.id === guestId && p.mic === true);

  // Non-host cannot enable micsLocked
  guest.send({ type: 'room_settings', micsLocked: true });

  // Host enables micsLocked
  host.send({ type: 'room_settings', micsLocked: true });

  const [guestMutedVoice, guestModNotice, hostSettings, guestSettings] = await Promise.all([
    guest.nextPacket((p) => p.type === 'voice' && p.id === guestId && p.mic === false),
    guest.nextPacket(
      (p) => p.type === 'host_moderation' && p.action === 'muted' && p.locked === true,
    ),
    host.nextPacket((p) => p.type === 'room_settings' && p.roomSettings.micsLocked === true),
    guest.nextPacket((p) => p.type === 'room_settings' && p.roomSettings.micsLocked === true),
  ]);
  assert.equal(guestMutedVoice.speaking, false);
  assert.equal(guestModNotice.all, true);
  assert.equal(hostSettings.roomSettings.micsLocked, true);
  assert.equal(guestSettings.roomSettings.micsLocked, true);

  // Host can still send voice frames to guest
  const audioFrame = Buffer.alloc(VOICE_SAMPLES, 0x33);
  host.sendBinary(audioFrame);
  const hostRelayed = await guest.nextBinary(1000);
  assert.ok(hostRelayed.length > VOICE_SAMPLES);

  // Non-host unmute attempt is rejected with host_moderation(mic_locked)
  guest.send({ type: 'mic', enabled: true });
  const micLockedNotice = await guest.nextPacket(
    (p) => p.type === 'host_moderation' && p.action === 'mic_locked',
  );
  assert.equal(micLockedNotice.action, 'mic_locked');

  // Residual non-host voice frame is dropped by relayVoice
  guest.sendBinary(audioFrame);
  await assert.rejects(() => host.nextBinary(250), /Timed out waiting for binary/);

  // Late joiner receives micsLocked: true in welcome.roomSettings
  const late = connectRoomClient(t, srv.origin, { roomId: 'stage-talk' });
  t.after(() => late.close(true));
  await late.ready();
  late.send({ type: 'join', name: 'LateValeria' });
  const lateWelcome = await late.nextPacket((p) => p.type === 'welcome');
  assert.equal(lateWelcome.roomSettings.micsLocked, true);
  assert.equal(lateWelcome.roomSettings.isHost, false);
});

test('host chatPaused blocks non-host room and nearby chat with chat_paused, permits host announcements and DMs, and transfers bypass on host disconnect', async (t) => {
  const srv = await startRoomServer(t, SERVER_OPTIONS);

  const host = connectRoomClient(t, srv.origin, { roomId: 'announcement-hall' });
  const guest1 = connectRoomClient(t, srv.origin, { roomId: 'announcement-hall' });
  const guest2 = connectRoomClient(t, srv.origin, { roomId: 'announcement-hall' });
  t.after(() => host.close(true));
  t.after(() => guest1.close(true));
  t.after(() => guest2.close(true));

  await host.ready();
  host.send({ type: 'join', name: 'HostCarmen' });
  const hostWelcome = await host.nextPacket((p) => p.type === 'welcome');

  await guest1.ready();
  guest1.send({ type: 'join', name: 'GuestLuis' });
  const g1Welcome = await guest1.nextPacket((p) => p.type === 'welcome');

  await guest2.ready();
  guest2.send({ type: 'join', name: 'GuestMaya' });
  const g2Welcome = await guest2.nextPacket((p) => p.type === 'welcome');

  // Host pauses chat and locks mics
  host.send({ type: 'room_settings', chatPaused: true, micsLocked: true });
  await Promise.all([
    host.nextPacket((p) => p.type === 'room_settings' && p.roomSettings.chatPaused === true),
    guest1.nextPacket((p) => p.type === 'room_settings' && p.roomSettings.chatPaused === true),
    guest2.nextPacket((p) => p.type === 'room_settings' && p.roomSettings.chatPaused === true),
  ]);

  // Non-host public room chat rejected with chat_paused
  guest1.send({ type: 'chat', text: 'Can I ask a question?', scope: 'room' });
  const roomErr = await guest1.nextPacket((p) => p.type === 'chat_error');
  assert.equal(roomErr.code, 'chat_paused');

  // Non-host nearby chat rejected with chat_paused
  guest1.send({ type: 'chat', text: 'Whisper nearby', scope: 'nearby' });
  const nearbyErr = await guest1.nextPacket((p) => p.type === 'chat_error');
  assert.equal(nearbyErr.code, 'chat_paused');

  // Direct message between non-host peers still succeeds
  guest1.send({ type: 'chat', text: 'Private hello', to: g2Welcome.self.id });
  const dmPacket = await guest2.nextPacket((p) => p.type === 'chat' && p.dm === true);
  assert.equal(dmPacket.text, 'Private hello');

  // Host can still post public room announcements
  host.send({ type: 'chat', text: 'Welcome to the concert!', scope: 'room' });
  const hostAnnouncement = await guest1.nextPacket(
    (p) => p.type === 'chat' && p.id === hostWelcome.self.id,
  );
  assert.equal(hostAnnouncement.text, 'Welcome to the concert!');

  // Host disconnects -> guest1 becomes new host and gains bypass + unlock rights
  await host.close(true);
  const promoted = await guest1.nextPacket(
    (p) => p.type === 'room_settings' && p.roomSettings.isHost === true,
  );
  assert.equal(promoted.roomSettings.micsLocked, true);
  assert.equal(promoted.roomSettings.chatPaused, true);

  // New host can unmute and post even while locks are still on
  guest1.send({ type: 'mic', enabled: true });
  const newHostVoice = await guest2.nextPacket(
    (p) => p.type === 'voice' && p.id === g1Welcome.self.id && p.mic === true,
  );
  assert.equal(newHostVoice.mic, true);

  await new Promise((resolve) => setTimeout(resolve, 450));
  guest1.send({ type: 'chat', text: 'Q&A is now open!', scope: 'room' });
  const newHostChat = await guest2.nextPacket(
    (p) => p.type === 'chat' && p.id === g1Welcome.self.id && !p.dm,
  );
  assert.equal(newHostChat.text, 'Q&A is now open!');

  // New host unlocks mics and resumes chat
  guest1.send({ type: 'room_settings', micsLocked: false, chatPaused: false });
  const unlocked = await guest2.nextPacket(
    (p) =>
      p.type === 'room_settings' &&
      p.roomSettings.micsLocked === false &&
      p.roomSettings.chatPaused === false,
  );
  assert.equal(unlocked.roomSettings.micsLocked, false);
  assert.equal(unlocked.roomSettings.chatPaused, false);

  // Guest2 can now post public room chat
  guest2.send({ type: 'chat', text: 'Thanks!', scope: 'room' });
  const guest2Chat = await guest1.nextPacket(
    (p) => p.type === 'chat' && p.id === g2Welcome.self.id,
  );
  assert.equal(guest2Chat.text, 'Thanks!');
});

test('host chatPaused blocks non-host room and nearby chat_edit while preserving DM, host, and promoted-host edits', async (t) => {
  const srv = await startRoomServer(t, SERVER_OPTIONS);

  const host = connectRoomClient(t, srv.origin, { roomId: 'edit-pause-hall' });
  const guest1 = connectRoomClient(t, srv.origin, { roomId: 'edit-pause-hall' });
  const guest2 = connectRoomClient(t, srv.origin, { roomId: 'edit-pause-hall' });
  t.after(() => host.close(true));
  t.after(() => guest1.close(true));
  t.after(() => guest2.close(true));

  await host.ready();
  host.send({ type: 'join', name: 'HostElena' });
  const hostWelcome = await host.nextPacket((p) => p.type === 'welcome');

  await guest1.ready();
  guest1.send({ type: 'join', name: 'GuestMateo' });
  const g1Welcome = await guest1.nextPacket((p) => p.type === 'welcome');

  await guest2.ready();
  guest2.send({ type: 'join', name: 'GuestSofia' });
  const g2Welcome = await guest2.nextPacket((p) => p.type === 'welcome');

  // Send room, nearby, and DM messages before pausing chat
  host.send({ type: 'chat', text: 'Host schedule', scope: 'room' });
  const hostRoomMsg = await host.nextPacket(
    (p) => p.type === 'chat' && p.id === hostWelcome.self.id,
  );
  await guest1.nextPacket((p) => p.type === 'chat' && p.messageId === hostRoomMsg.messageId);
  await guest2.nextPacket((p) => p.type === 'chat' && p.messageId === hostRoomMsg.messageId);

  guest1.send({ type: 'chat', text: 'before pause room', scope: 'room' });
  const guestRoomMsg = await guest1.nextPacket(
    (p) => p.type === 'chat' && p.text === 'before pause room',
  );
  await host.nextPacket((p) => p.type === 'chat' && p.messageId === guestRoomMsg.messageId);
  await guest2.nextPacket((p) => p.type === 'chat' && p.messageId === guestRoomMsg.messageId);

  await new Promise((resolve) => setTimeout(resolve, 450));
  guest1.send({ type: 'chat', text: 'before pause nearby', scope: 'nearby' });
  const guestNearbyMsg = await guest1.nextPacket(
    (p) => p.type === 'chat' && p.text === 'before pause nearby',
  );
  await guest2.nextPacket((p) => p.type === 'chat' && p.messageId === guestNearbyMsg.messageId);

  await new Promise((resolve) => setTimeout(resolve, 450));
  guest1.send({ type: 'chat', text: 'before pause dm', to: g2Welcome.self.id });
  const guestDmMsg = await guest1.nextPacket(
    (p) => p.type === 'chat' && p.dm === true && p.text === 'before pause dm',
  );
  await guest2.nextPacket((p) => p.type === 'chat' && p.messageId === guestDmMsg.messageId);

  // Host pauses room chat
  host.send({ type: 'room_settings', chatPaused: true });
  await Promise.all([
    host.nextPacket((p) => p.type === 'room_settings' && p.roomSettings.chatPaused === true),
    guest1.nextPacket((p) => p.type === 'room_settings' && p.roomSettings.chatPaused === true),
    guest2.nextPacket((p) => p.type === 'room_settings' && p.roomSettings.chatPaused === true),
  ]);

  // Non-host editing another peer's message still gets edit_forbidden (ownership checked first)
  guest1.send({ type: 'chat_edit', messageId: hostRoomMsg.messageId, text: 'Not mine' });
  const forbiddenErr = await guest1.nextPacket((p) => p.type === 'chat_error');
  assert.equal(forbiddenErr.code, 'edit_forbidden');
  assert.equal(forbiddenErr.messageId, hostRoomMsg.messageId);

  // Non-host room chat_edit is blocked with chat_paused and not broadcast
  guest1.send({
    type: 'chat_edit',
    messageId: guestRoomMsg.messageId,
    text: 'edited room while paused',
  });
  const roomEditErr = await guest1.nextPacket((p) => p.type === 'chat_error');
  assert.equal(roomEditErr.code, 'chat_paused');
  assert.equal(roomEditErr.messageId, guestRoomMsg.messageId);
  await assert.rejects(
    () => guest2.nextPacket((p) => p.type === 'chat_edit', 250),
    /Timed out waiting for WebSocket packet/,
  );

  // Non-host nearby chat_edit is blocked with chat_paused and not broadcast
  guest1.send({
    type: 'chat_edit',
    messageId: guestNearbyMsg.messageId,
    text: 'edited nearby while paused',
  });
  const nearbyEditErr = await guest1.nextPacket((p) => p.type === 'chat_error');
  assert.equal(nearbyEditErr.code, 'chat_paused');
  assert.equal(nearbyEditErr.messageId, guestNearbyMsg.messageId);
  await assert.rejects(
    () => guest2.nextPacket((p) => p.type === 'chat_edit', 250),
    /Timed out waiting for WebSocket packet/,
  );

  // Non-host DM chat_edit still succeeds while chatPaused is true
  guest1.send({
    type: 'chat_edit',
    messageId: guestDmMsg.messageId,
    text: 'edited dm while paused',
  });
  const [g1DmEdit, g2DmEdit] = await Promise.all([
    guest1.nextPacket((p) => p.type === 'chat_edit' && p.messageId === guestDmMsg.messageId),
    guest2.nextPacket((p) => p.type === 'chat_edit' && p.messageId === guestDmMsg.messageId),
  ]);
  assert.equal(g1DmEdit.text, 'edited dm while paused');
  assert.equal(g2DmEdit.text, 'edited dm while paused');

  // Host room chat_edit still succeeds while chatPaused is true
  host.send({
    type: 'chat_edit',
    messageId: hostRoomMsg.messageId,
    text: 'Host schedule updated',
  });
  const [hostEdit, g2HostEdit] = await Promise.all([
    host.nextPacket((p) => p.type === 'chat_edit' && p.messageId === hostRoomMsg.messageId),
    guest2.nextPacket((p) => p.type === 'chat_edit' && p.messageId === hostRoomMsg.messageId),
  ]);
  assert.equal(hostEdit.text, 'Host schedule updated');
  assert.equal(g2HostEdit.text, 'Host schedule updated');

  // Host disconnects -> guest1 becomes host and can edit their prior room message while still paused
  await host.close(true);
  const promoted = await guest1.nextPacket(
    (p) => p.type === 'room_settings' && p.roomSettings.isHost === true,
  );
  assert.equal(promoted.roomSettings.chatPaused, true);

  guest1.send({
    type: 'chat_edit',
    messageId: guestRoomMsg.messageId,
    text: 'edited after becoming host',
  });
  const promotedEdit = await guest2.nextPacket(
    (p) =>
      p.type === 'chat_edit' &&
      p.messageId === guestRoomMsg.messageId &&
      p.id === g1Welcome.self.id,
  );
  assert.equal(promotedEdit.text, 'edited after becoming host');
});

test('public auto-overflow rooms ignore micsLocked and chatPaused updates', async (t) => {
  const srv = await startRoomServer(t, SERVER_OPTIONS);

  const client = connectRoomClient(t, srv.origin, { roomId: 'main' });
  t.after(() => client.close(true));
  await client.ready();
  client.send({ type: 'join', name: 'PublicVisitor' });
  const welcome = await client.nextPacket((p) => p.type === 'welcome');
  assert.equal(welcome.roomSettings.isHost, false);
  assert.equal(welcome.roomSettings.micsLocked, false);
  assert.equal(welcome.roomSettings.chatPaused, false);

  client.send({ type: 'room_settings', micsLocked: true, chatPaused: true });
  client.send({ type: 'chat', text: 'Public chat still open', scope: 'room' });
  const chatPacket = await client.nextPacket((p) => p.type === 'chat');
  assert.equal(chatPacket.text, 'Public chat still open');
});

test('HOST_MODERATION_CONTROLS_HTML and createHudRoomSwitcherController wire Lock audience mics and Pause room chat toggles', () => {
  assert.match(HOST_MODERATION_CONTROLS_HTML, /id="hud-room-mics-lock-toggle"/);
  assert.match(HOST_MODERATION_CONTROLS_HTML, /id="hud-room-chat-pause-toggle"/);
  assert.match(HOST_MODERATION_CONTROLS_HTML, /aria-pressed="false"/);

  setLocale('en');
  const switcherEl = makeMockElement('details', 'hud-room-switcher');
  const hostControlsEl = makeMockElement('div', 'hud-room-host-controls');
  const micsLockToggleEl = makeMockElement('button', 'hud-room-mics-lock-toggle');
  const chatPauseToggleEl = makeMockElement('button', 'hud-room-chat-pause-toggle');
  const muteAllEl = makeMockElement('button', 'hud-room-mute-all');
  hostControlsEl.append(muteAllEl, micsLockToggleEl, chatPauseToggleEl);
  switcherEl.append(hostControlsEl);

  const patches = [];
  const state = {
    activeRoomId: 'concert-hall',
    roomSettings: {
      unlisted: false,
      locked: false,
      hasPasscode: false,
      isHost: true,
      topic: '',
      micsLocked: false,
      chatPaused: false,
    },
    roomSummary: null,
    roomFetchFailed: false,
  };

  const ctrl = createHudRoomSwitcherController({
    switcherEl,
    formatRoomName: (id) => id,
    getState: () => state,
    onUpdateRoomSettings: (patch) => patches.push(patch),
  });

  assert.equal(micsLockToggleEl.getAttribute('aria-pressed'), 'false');
  assert.equal(chatPauseToggleEl.getAttribute('aria-pressed'), 'false');

  micsLockToggleEl.click();
  chatPauseToggleEl.click();
  assert.deepEqual(patches, [{ micsLocked: true }, { chatPaused: true }]);

  state.roomSettings.micsLocked = true;
  state.roomSettings.chatPaused = true;
  ctrl.handleRoomSettingsUpdated();
  assert.equal(micsLockToggleEl.getAttribute('aria-pressed'), 'true');
  assert.equal(micsLockToggleEl.classList.contains('is-active'), true);
  assert.equal(chatPauseToggleEl.getAttribute('aria-pressed'), 'true');
  assert.equal(chatPauseToggleEl.classList.contains('is-active'), true);

  // Toggling off sends false
  micsLockToggleEl.click();
  chatPauseToggleEl.click();
  assert.deepEqual(patches.slice(2), [{ micsLocked: false }, { chatPaused: false }]);
});

test('offlineChatOutbox does not retry chat_paused errors and restores draft text to empty input', () => {
  const sent = [];
  const outboxEl = makeMockElement('div', 'chat-outbox');
  const chatInput = makeMockElement('input', 'chat-input');
  let clock = 1000;

  const outbox = createOfflineChatOutboxController({
    outboxEl,
    chatInput,
    isSocketOpen: () => true,
    getActiveRoomId: () => 'concert-hall',
    sendPayload: (payload) => sent.push(payload),
    now: () => clock,
    t,
  });

  outbox.enqueue({
    roomId: 'concert-hall',
    to: null,
    targetLabel: 'Room',
    payload: { type: 'chat', text: 'Queued message', scope: 'room' },
  });
  outbox.flush();
  assert.equal(sent.length, 1);
  assert.equal(outbox.length, 0);

  clock += 50;
  const handled = outbox.handleServerChatError({ type: 'chat_error', code: 'chat_paused' });
  assert.equal(handled, true);
  assert.equal(outbox.length, 0, 'chat_paused must not re-queue message for retry');
  assert.equal(chatInput.value, 'Queued message');
});

test('EN and KO HUD dictionaries include all room moderation lock keys with Korean Hangul', () => {
  const keys = [
    'chat.pausedByHost',
    'room.hostMicsLockToggle',
    'room.hostChatPauseToggle',
    'moderation.mutedAndLockedByHostDetail',
    'moderation.micLockedTitle',
    'moderation.micLockedDetail',
    'moderation.micsLockedBanner',
    'moderation.chatPausedBanner',
    'moderation.micsAndChatBanner',
    'moderation.hostMicsLockedBanner',
    'moderation.hostChatPausedBanner',
    'moderation.hostMicsAndChatBanner',
    'moderation.bannerRegionAria',
    'moderation.micsLockedToastTitle',
    'moderation.micsLockedToastDetail',
    'moderation.micsUnlockedToastTitle',
    'moderation.micsUnlockedToastDetail',
    'moderation.chatPausedToastTitle',
    'moderation.chatPausedToastDetail',
    'moderation.chatResumedToastTitle',
    'moderation.chatResumedToastDetail',
    'moderation.chatPausedInline',
    'moderation.chatPausedHostInline',
  ];
  for (const key of keys) {
    assert.ok(MESSAGES_EN_HUD[key], `Missing EN key: ${key}`);
    assert.ok(MESSAGES_KO_HUD[key], `Missing KO key: ${key}`);
    assert.match(MESSAGES_KO_HUD[key], HANGUL, `KO key ${key} must contain Hangul`);
  }
});
