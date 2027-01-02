import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import { createArrivalKnockController } from '../src/arrival-knock.js';
import {
  createHudRoomModerationController,
  createHudRoomSwitcherController,
} from '../src/hud-room-switcher.js';
import { setLocale, t } from '../src/i18n.js';
import { createKnockSession } from '../src/knock-session.js';
import { createSimpleMockElement } from './helpers/simple-mock-dom.js';

const mainSrc = fs.readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
const hudSessionSrc = fs.readFileSync(new URL('../src/hud-session.js', import.meta.url), 'utf8');
const hudShellSrc = fs.readFileSync(new URL('../src/hud-shell.js', import.meta.url), 'utf8');

function createMockSocket() {
  const listeners = new Map();
  const sent = [];
  const socket = {
    OPEN: 1,
    readyState: 1,
    sent,
    closed: false,
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      listeners.get(type)?.delete(fn);
    },
    send(payload) {
      sent.push(JSON.parse(payload));
    },
    close() {
      this.closed = true;
      this.readyState = 3;
    },
    emit(type, event = {}) {
      for (const fn of Array.from(listeners.get(type) ?? [])) {
        fn(event);
      }
    },
  };
  return socket;
}

function createMockEl(tag, id = '', doc = null) {
  return createSimpleMockElement(tag, {
    id,
    ownerDocument: doc,
    textContentMode: 'children',
    clearChildrenOnTextContent: true,
    querySelectorIncludesSelf: true,
  });
}

test('knock-session forwards knock_pending with expiresAt and stays pending until resolved', () => {
  const socket = createMockSocket();
  const session = createKnockSession({
    openSocket: () => socket,
    closeSocket: (s) => s.close(),
  });
  let pendingEvent = null;
  let admittedToken = null;

  session.start({
    roomId: 'team-fiesta',
    name: 'Marisol',
    onPending: (info) => {
      pendingEvent = info;
    },
    onAdmitted: (token) => {
      admittedToken = token;
    },
  });

  socket.emit('open');
  assert.deepEqual(socket.sent, [{ type: 'knock', name: 'Marisol' }]);

  socket.emit('message', {
    data: JSON.stringify({
      type: 'knock_pending',
      knockId: 'k-1',
      roomId: 'team-fiesta',
      expiresAt: 1700000060000,
    }),
  });
  assert.equal(pendingEvent?.knockId, 'k-1');
  assert.equal(pendingEvent?.expiresAt, 1700000060000);
  assert.equal(session.isPending(), true);
  assert.equal(socket.closed, false);

  socket.emit('message', {
    data: JSON.stringify({
      type: 'knock_admitted',
      admissionToken: 'adm-123',
    }),
  });
  assert.equal(admittedToken, 'adm-123');
  assert.equal(session.isPending(), false);
  assert.equal(socket.closed, true);
});

test('arrival-knock renders 1-second countdown in non-live #entry-progress-meta without spamming #entry-status, announces 10s milestone once, and clears on cancel', () => {
  const prevLocale = 'en';
  setLocale('en');
  let currentNow = 10_000;
  const intervals = new Map();
  let nextIntervalId = 1;
  const socket = createMockSocket();
  const doc = { activeElement: null };
  const entryButton = createMockEl('button', 'entry-btn', doc);
  const entryStatus = createMockEl('p', 'entry-status', doc);
  const entryProgressMeta = createMockEl('span', 'entry-progress-meta', doc);
  entryProgressMeta.hidden = true;
  const knockCancelButton = createMockEl('button', 'knock-cancel-btn', doc);
  knockCancelButton.hidden = true;
  const statusHistory = [];
  const announcements = [];
  const announcer = {
    announcePolite: (msg) => {
      announcements.push(msg);
    },
  };

  const ctrl = createArrivalKnockController({
    entryButton,
    entryStatus,
    entryProgressMeta,
    knockCancelButton,
    announcer,
    formatRoomName: (id) => `Room ${id}`,
    setEntryStatus: (key, vars) => {
      statusHistory.push({ key, vars, text: t(key, vars) });
    },
    isWorldLoaded: () => true,
    fetchRoomOccupancy: () => {},
    now: () => currentNow,
    setIntervalFn: (fn) => {
      const id = nextIntervalId++;
      intervals.set(id, fn);
      return id;
    },
    clearIntervalFn: (id) => {
      intervals.delete(id);
    },
    createKnockSessionFn: () =>
      createKnockSession({
        openSocket: () => socket,
        closeSocket: (s) => s.close(),
      }),
  });

  ctrl.start({ roomId: 'team-fiesta', name: 'Marisol' });
  assert.equal(knockCancelButton.hidden, false);
  assert.equal(entryButton.disabled, true);
  assert.equal(statusHistory.length, 1);
  assert.equal(statusHistory[0].key, 'knock.waitingStatus');
  assert.equal(announcements.length, 1);

  socket.emit('open');
  socket.emit('message', {
    data: JSON.stringify({
      type: 'knock_pending',
      knockId: 'k-1',
      roomId: 'team-fiesta',
      expiresAt: 10_000 + 42_000,
    }),
  });
  assert.equal(statusHistory.length, 1, '#entry-status must stay quiet on knock_pending');
  assert.equal(entryProgressMeta.hidden, false);
  assert.equal(entryProgressMeta.textContent, '42s left');
  assert.equal(announcements.length, 1);
  assert.equal(intervals.size, 1);

  currentNow += 1000;
  for (const fn of intervals.values()) fn();
  assert.equal(statusHistory.length, 1, '#entry-status must not update on 1-second tick');
  assert.equal(entryProgressMeta.textContent, '41s left');
  assert.equal(announcements.length, 1);

  setLocale('ko');
  ctrl.refreshLocale();
  assert.equal(entryProgressMeta.textContent, '41초 남음');
  assert.equal(announcements.length, 1, 'locale refresh must not re-announce');

  currentNow += 1000;
  for (const fn of intervals.values()) fn();
  assert.equal(statusHistory.length, 1);
  assert.equal(entryProgressMeta.textContent, '40초 남음');

  setLocale('en');
  currentNow = 10_000 + 32_000; // 10s remaining
  for (const fn of intervals.values()) fn();
  assert.equal(statusHistory.length, 1);
  assert.equal(entryProgressMeta.textContent, '10s left');
  assert.equal(announcements.length, 2, 'low-time milestone should announce once at <= 10s');
  assert.match(announcements[1], /10s left/);

  currentNow += 1000; // 9s remaining
  for (const fn of intervals.values()) fn();
  assert.equal(statusHistory.length, 1);
  assert.equal(entryProgressMeta.textContent, '9s left');
  assert.equal(announcements.length, 2, 'low-time milestone must not repeat on subsequent ticks');

  ctrl.cancel({ sendCancel: true, showCancelledStatus: true });
  assert.equal(intervals.size, 0);
  assert.equal(entryProgressMeta.hidden, true);
  assert.equal(entryProgressMeta.textContent, '');
  assert.equal(knockCancelButton.hidden, true);
  assert.equal(entryButton.disabled, false);
  setLocale(prevLocale);
});

test('arrival-knock clearCountdown preserves #entry-progress-meta while world assets are still downloading', () => {
  setLocale('en');
  const socket = createMockSocket();
  const doc = { activeElement: null };
  const entryButton = createMockEl('button', 'entry-btn', doc);
  const entryStatus = createMockEl('p', 'entry-status', doc);
  const entryProgressMeta = createMockEl('span', 'entry-progress-meta', doc);
  entryProgressMeta.textContent = '45% · 1.0 / 2.2 MB';
  entryProgressMeta.hidden = false;
  const knockCancelButton = createMockEl('button', 'knock-cancel-btn', doc);
  knockCancelButton.hidden = true;

  const ctrl = createArrivalKnockController({
    entryButton,
    entryStatus,
    entryProgressMeta,
    knockCancelButton,
    announcer: { announcePolite: () => {} },
    formatRoomName: (id) => `Room ${id}`,
    setEntryStatus: () => {},
    isWorldLoaded: () => false,
    fetchRoomOccupancy: () => {},
    createKnockSessionFn: () =>
      createKnockSession({
        openSocket: () => socket,
        closeSocket: (s) => s.close(),
      }),
  });

  ctrl.cancel({ sendCancel: false, showCancelledStatus: false });
  assert.equal(entryProgressMeta.hidden, false);
  assert.equal(entryProgressMeta.textContent, '45% · 1.0 / 2.2 MB');
});

test('host knock queue supports 10 concurrent knocks, persists past toast dismissal, updates bell badge, and restores focus', () => {
  setLocale('en');
  const currentNow = Date.now();
  const intervals = new Map();
  let nextIntervalId = 1;
  const doc = {
    activeElement: null,
    createElement(tag) {
      return createMockEl(tag, '', doc);
    },
  };

  const switcherEl = createMockEl('details', 'hud-room-switcher', doc);
  const summaryEl = createMockEl('summary', 'hud-room-trigger', doc);
  const knockBadgeEl = createMockEl('span', 'hud-room-knock-badge', doc);
  knockBadgeEl.hidden = true;
  const knockBadgeCountEl = createMockEl('span', 'hud-room-knock-count', doc);
  const knockBadgeSrEl = createMockEl('span', 'hud-room-knock-sr', doc);
  knockBadgeEl.append(knockBadgeCountEl, knockBadgeSrEl);
  summaryEl.append(knockBadgeEl);

  const hostControlsEl = createMockEl('div', 'hud-room-host-controls', doc);
  const hostPrivacySectionEl = createMockEl('div', 'hud-room-host-privacy-section', doc);
  const unlistedToggleEl = createMockEl('button', 'hud-room-unlisted-toggle', doc);
  const lockToggleEl = createMockEl('button', 'hud-room-lock-toggle', doc);
  const pendingKnocksSectionEl = createMockEl('div', 'hud-room-pending-knocks-section', doc);
  const pendingKnocksLabelEl = createMockEl('div', 'hud-room-pending-knocks-label', doc);
  const pendingKnocksListEl = createMockEl('ul', 'hud-room-pending-knocks-list', doc);
  const pendingKnocksEmptyEl = createMockEl('p', 'hud-room-pending-knocks-empty', doc);
  pendingKnocksSectionEl.append(pendingKnocksLabelEl, pendingKnocksListEl, pendingKnocksEmptyEl);
  hostPrivacySectionEl.append(unlistedToggleEl, lockToggleEl, pendingKnocksSectionEl);
  hostControlsEl.append(hostPrivacySectionEl);
  switcherEl.append(summaryEl, hostControlsEl);

  const pendingKnocksById = new Map();
  const dismissedToastKeys = [];
  const shownToasts = [];
  const socket = createMockSocket();
  let roomSettings = {
    isHost: true,
    isCoHost: false,
    locked: true,
    unlisted: true,
    hasPasscode: false,
    coHostIds: [],
    bannedList: [],
    spotlightSpeakerIds: [],
    topic: '',
  };

  let hudRoomController;
  const mod = createHudRoomModerationController({
    doc,
    getSelf: () => ({ id: 'host-1', name: 'Host', status: 'active' }),
    getSocket: () => socket,
    getRoomSettings: () => roomSettings,
    getActiveRoomId: () => 'team-fiesta',
    getQuietMode: () => false,
    getMicState: () => 'off',
    getVoice: () => null,
    isHostInCustomRoom: () => Boolean(roomSettings.isHost),
    isModeratorInCustomRoom: () => Boolean(roomSettings.isHost || roomSettings.isCoHost),
    isRoomMicsLockedForSelf: () => false,
    formatRoomName: (id) => `Room ${id}`,
    markLocalActivity: () => {},
    stopLocalMicForHostLock: () => {},
    notifyMicLockedByHost: () => {},
    stopLocalCameraForHostLock: () => {},
    notifyCameraLockedByHost: () => {},
    isRoomCamerasLockedForSelf: () => false,
    updateCameraButton: () => {},
    getWebcamRuntime: () => null,
    showToast: (title, detail, opts) => shownToasts.push({ title, detail, opts }),
    toastController: {
      dismissByKey: (key) => dismissedToastKeys.push(key),
    },
    announcer: { announcePolite: () => {} },
    cocoAudio: { playPresenceAlert: () => {} },
    roomTopicNotice: { sync: () => {} },
    getHudRoomController: () => hudRoomController,
    getMeetingRuntime: () => null,
    inviteShareModal: { isOpen: () => false },
    refreshVisibleChatControls: () => {},
    renderPinnedMessagesBar: () => {},
    refreshHostModerationUI: () => {},
    pendingKnocksById,
  });

  hudRoomController = createHudRoomSwitcherController({
    switcherEl,
    summaryEl,
    labelEl: createMockEl('span', 'hud-room-label', doc),
    titleEl: createMockEl('span', 'hud-room-title', doc),
    formatRoomName: (id) => `Room ${id}`,
    findNextOpenOverflowRoom: () => null,
    onKnockDecision: (knockId, decision) => mod.sendKnockDecision(knockId, decision),
    pendingKnocksById,
    now: () => currentNow,
    setIntervalFn: (fn) => {
      const id = nextIntervalId++;
      intervals.set(id, fn);
      return id;
    },
    clearIntervalFn: (id) => intervals.delete(id),
    getState: () => ({
      activeRoomId: 'team-fiesta',
      roomSummary: null,
      roomFetchFailed: false,
      roomSettings,
      coHosts: [],
    }),
  });

  // Initially locked with 0 pending knocks -> empty state visible, badge hidden
  assert.equal(pendingKnocksSectionEl.hidden, false);
  assert.equal(pendingKnocksEmptyEl.hidden, false);
  assert.equal(pendingKnocksListEl.hidden, true);
  assert.equal(knockBadgeEl.hidden, true);

  // Receive 10 concurrent knocks (exceeding the 5-item interactive toast cap)
  for (let i = 1; i <= 10; i += 1) {
    mod.handleSocketPacket({
      type: 'knock_request',
      knockId: `k-${i}`,
      roomId: 'team-fiesta',
      name: `Guest ${i}`,
      expiresAt: currentNow + (30 + i) * 1000,
    });
  }

  assert.equal(pendingKnocksById.size, 10);
  assert.equal(knockBadgeEl.hidden, false);
  assert.equal(knockBadgeCountEl.textContent, '10');
  assert.equal(knockBadgeSrEl.textContent, '10 visitors knocking');
  assert.equal(pendingKnocksLabelEl.textContent, 'Pending knocks (10)');
  assert.equal(
    pendingKnocksListEl.getAttribute('aria-labelledby'),
    'hud-room-pending-knocks-label',
  );
  assert.equal(pendingKnocksListEl.childNodes.length, 10);
  assert.equal(pendingKnocksEmptyEl.hidden, true);

  // Verify accessible labels on Admit and Deny buttons
  const firstRowButtons = pendingKnocksListEl.childNodes[0].querySelectorAll('button');
  assert.equal(firstRowButtons[0].getAttribute('aria-label'), 'Admit Guest 1');
  assert.equal(firstRowButtons[1].getAttribute('aria-label'), 'Deny Guest 1');

  // Focus first Admit button, then click it -> sends knock_decision, removes row, dismisses toast, restores focus
  firstRowButtons[0].focus();
  assert.equal(doc.activeElement, firstRowButtons[0]);
  pendingKnocksListEl.dispatch('click', { target: firstRowButtons[0] });

  assert.deepEqual(socket.sent.at(-1), {
    type: 'knock_decision',
    knockId: 'k-1',
    decision: 'admit',
  });
  assert.equal(pendingKnocksById.size, 9);
  assert.equal(knockBadgeCountEl.textContent, '9');
  assert.ok(dismissedToastKeys.includes('knock:k-1'));
  // Focus moved cleanly to the next row's button
  assert.equal(doc.activeElement.getAttribute('data-knock-id'), 'k-2');

  // Server knock_resolved removes k-2
  mod.handleSocketPacket({ type: 'knock_resolved', knockId: 'k-2', reason: 'cancelled' });
  assert.equal(pendingKnocksById.size, 8);
  assert.equal(knockBadgeCountEl.textContent, '8');

  // Losing host status clears all pending knocks and hides badge
  const prevSettings = {
    isHost: true,
    isCoHost: false,
    hostId: 'host-1',
    coHostKey: '',
    spotlightKey: '',
    micsLocked: false,
    camerasLocked: false,
    chatPaused: false,
  };
  roomSettings = { ...roomSettings, isHost: false };
  mod.handleRoomSettingsPacket({ type: 'room_settings', roomSettings }, prevSettings);
  assert.equal(pendingKnocksById.size, 0);
  assert.equal(knockBadgeEl.hidden, true);
  assert.equal(intervals.size, 0);

  // Korean locale rendering check
  setLocale('ko');
  roomSettings = { ...roomSettings, isHost: true, locked: true };
  mod.handleSocketPacket({
    type: 'knock_request',
    knockId: 'k-ko',
    roomId: 'team-fiesta',
    name: '민수',
    expiresAt: currentNow + 45_000,
  });
  assert.equal(knockBadgeSrEl.textContent, '방문자 1명이 노크 중');
  assert.equal(pendingKnocksLabelEl.textContent, '대기 중인 입장 요청 (1)');
  assert.match(pendingKnocksListEl.childNodes[0].textContent, /45초/);
  mod.clearPendingKnocks();
  setLocale('en');
});

test('main.js, hud-session.js, and hud-shell.js wire room_locked arrival recovery and bell badge', () => {
  assert.match(hudSessionSrc, /errorCode === 'room_locked'/);
  assert.match(hudSessionSrc, /onRoomLockedLanding\?\.\(\)/);
  assert.match(hudSessionSrc, /const pendingKnocksById = new Map\(\)/);
  assert.match(mainSrc, /let lockedRoomOverrideId = null;/);
  assert.match(mainSrc, /function handleArrivalRoomLocked\(\)/);
  assert.match(mainSrc, /onRoomLockedLanding: handleArrivalRoomLocked/);
  assert.match(mainSrc, /entryProgressMeta,\s*\n\s*knockCancelButton/);
  assert.match(mainSrc, /arrivalKnockController\?\.refreshLocale\?\.\(\)/);
  assert.match(hudShellSrc, /id="hud-room-knock-badge"/);
  assert.match(hudShellSrc, /id="hud-room-knock-count"/);
  assert.match(hudShellSrc, /id="hud-room-knock-sr"/);
});
