import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import { createHudRoomSwitcherController } from '../src/hud-room-switcher.js';
import { MESSAGES, setLocale, t } from '../src/i18n.js';
import { createReconnectController } from '../src/reconnect.js';
import { createRoomTopicNoticeController } from '../src/room-topic-notice.js';

const indexHtml =
  fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8') +
  fs.readFileSync(new URL('../src/hud-shell.js', import.meta.url), 'utf8') +
  fs.readFileSync(new URL('../src/hud-room-switcher.js', import.meta.url), 'utf8');
const mainSrc = fs.readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
const hudSrc = fs.readFileSync(new URL('../src/hud-session.js', import.meta.url), 'utf8');
const hudRoomSwitcherSrc = fs.readFileSync(
  new URL('../src/hud-room-switcher.js', import.meta.url),
  'utf8',
);

function createMockElement(tag, id = '') {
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
    contains: (node) => node === el || el.childNodes.some((child) => child.contains(node)),
    remove: () => {
      if (el.parentNode) el.parentNode.removeChild(el);
    },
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
      const refIdx = ref ? el.childNodes.indexOf(ref) : -1;
      if (refIdx === -1) el.childNodes.push(node);
      else el.childNodes.splice(refIdx, 0, node);
      return node;
    },
    append: (...nodes) => {
      for (const node of nodes) el.insertBefore(node, null);
    },
    replaceChildren: (...nodes) => {
      for (const child of Array.from(el.childNodes)) el.removeChild(child);
      for (const node of nodes) el.insertBefore(node, null);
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

test('index.html replaces static #hud-room-badge with clickable #hud-room-switcher popover', () => {
  assert.equal(indexHtml.includes('id="hud-room-badge"'), false);
  assert.match(
    indexHtml,
    /<details id="hud-room-switcher" class="plaque hud-room-switcher presence-card">/,
  );
  assert.match(indexHtml, /<summary id="hud-room-trigger">/);
  assert.match(
    indexHtml,
    /<summary id="hud-room-trigger">[\s\S]*?<svg class="hud-room-icon"[^>]*><use href="#icon-door"\/>/,
  );
  assert.doesNotMatch(indexHtml, /<button[^>]*id="settings-room-toggle"/);
  assert.match(indexHtml, /id="hud-room-list"/);
  assert.match(indexHtml, /id="hud-room-custom-form"/);
  assert.match(indexHtml, /id="hud-room-slug-input"/);
  assert.match(indexHtml, /id="hud-room-slug-apply"/);
  const hudErrorTag = indexHtml.match(/<p\b[^>]*id="hud-room-error"[^>]*>/);
  assert.ok(hudErrorTag, 'expected #hud-room-error element');
  assert.match(hudErrorTag[0], /\bhidden\b/);
  assert.doesNotMatch(hudErrorTag[0], /\brole="(alert|status)"/);
  assert.doesNotMatch(hudErrorTag[0], /\baria-live=/);
  const hudStatusTag = indexHtml.match(/<p\b[^>]*id="hud-room-status"[^>]*>/);
  assert.ok(hudStatusTag, 'expected #hud-room-status element');
  assert.match(hudStatusTag[0], /\bhidden\b/);
  assert.doesNotMatch(hudStatusTag[0], /\brole="(alert|status)"/);
  assert.doesNotMatch(hudStatusTag[0], /\baria-live=/);
});

test('src/hud-session.js registers room-switcher overlay, src/main.js gates occupancy polling, and src/hud-session.js promotes switched room sockets', () => {
  assert.match(hudSrc, /overlayManager\.register\('room-switcher'/);
  assert.doesNotMatch(
    hudSrc,
    /overlayManager\.close\(\s*'room-switcher'\s*,\s*\{[^}]*restoreFocus:\s*false/,
    'room-switcher programmatic closes must not disable focus restoration',
  );
  assert.match(mainSrc, /function shouldPollRoomOccupancy\(\)/);
  assert.match(hudSrc, /function promoteRoomSocket\(/);
  assert.match(hudSrc, /rebind\(connection\)/);
  assert.match(hudRoomSwitcherSrc, /function switchRoom\(nextRoomId/);
});

test('EN and KO locale dictionaries include all HUD room switcher strings', () => {
  const keys = [
    'room.hudPopoverAria',
    'room.switchButton',
    'room.switchingTo',
    'room.switchFailed',
    'room.voicePersistNote',
    'toast.roomSwitchedTitle',
    'toast.roomSwitchedDetail',
  ];
  for (const key of keys) {
    assert.ok(MESSAGES.en[key], `Missing en key: ${key}`);
    assert.ok(MESSAGES.ko[key], `Missing ko key: ${key}`);
  }
});

test('createHudRoomSwitcherController renders live rooms, validates custom slugs, and displays switching/error states', () => {
  const prevDocument = globalThis.document;
  globalThis.document = {
    activeElement: null,
    createElement: (tag) => createMockElement(tag),
  };
  setLocale('en');

  try {
    const switcherEl = createMockElement('details', 'hud-room-switcher');
    switcherEl.open = true;
    const summaryEl = createMockElement('summary', 'hud-room-trigger');
    const dotEl = createMockElement('span', 'hud-room-dot');
    const labelEl = createMockElement('span', 'hud-room-label');
    const titleEl = createMockElement('strong', 'hud-room-popover-title');
    const totalMetaEl = createMockElement('span', 'hud-room-total-meta');
    const listEl = createMockElement('div', 'hud-room-list');
    const statusEl = createMockElement('p', 'hud-room-status');
    const errorEl = createMockElement('p', 'hud-room-error');
    const formEl = createMockElement('form', 'hud-room-custom-form');
    const inputEl = createMockElement('input', 'hud-room-slug-input');
    const applyEl = createMockElement('button', 'hud-room-slug-apply');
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
    );

    const state = {
      activeRoomId: 'main-2',
      roomSummary: {
        rooms: [
          { id: 'main', players: 21, capacity: 24, isOverflow: false },
          { id: 'main-2', players: 6, capacity: 24, isOverflow: true },
          { id: 'team-fiesta', players: 24, capacity: 24, isOverflow: false },
        ],
        totalPlayers: 51,
        capacityPerRoom: 24,
        maxRooms: 8,
      },
      roomFetchFailed: false,
      pendingTargetRoomId: null,
    };

    const switched = [];
    const formatRoomName = (id) =>
      id === 'main'
        ? t('room.mainName')
        : id.startsWith('main-')
          ? t('room.overflowName', { index: id.slice(5) })
          : t('room.customName', { room: id });

    const ctrl = createHudRoomSwitcherController({
      switcherEl,
      summaryEl,
      labelEl,
      titleEl,
      formatRoomName,
      findNextOpenOverflowRoom: () => null,
      onSwitchRoom: (roomId, opts) => switched.push({ roomId, opts }),
      getState: () => state,
    });

    assert.equal(labelEl.textContent, 'Overflow #2');
    assert.equal(titleEl.textContent, 'Overflow #2');
    assert.equal(totalMetaEl.textContent, '51 online across 3 rooms');
    assert.equal(totalMetaEl.hidden, false);
    assert.equal(listEl.childNodes.length, 3);
    assert.equal(listEl.childNodes[1].classList.contains('is-active'), true);
    assert.equal(listEl.childNodes[2].classList.contains('is-full'), true);
    assert.equal(dotEl.dataset.state, 'open');

    // Clicking a room chip invokes onSwitchRoom
    listEl.childNodes[0].click();
    assert.deepEqual(switched[0], { roomId: 'main', opts: { clearCustomInput: true } });

    // Invalid custom slug displays inline error and focuses input
    inputEl.value = 'Bad Room!!';
    formEl.dispatch('submit');
    assert.equal(errorEl.hidden, false);
    assert.equal(inputEl.getAttribute('aria-invalid'), 'true');
    assert.equal(inputEl.focusCount, 1);
    assert.equal(switched.length, 1);

    // Typing clears inline error
    inputEl.dispatch('input');
    assert.equal(errorEl.hidden, true);
    assert.equal(inputEl.hasAttribute('aria-invalid'), false);

    // Valid custom slug normalizes and triggers switch
    inputEl.value = ' Team-Fiesta ';
    formEl.dispatch('submit');
    assert.equal(inputEl.value, 'team-fiesta');
    assert.equal(switched[1].roomId, 'team-fiesta');

    // Switching status disables submit button and announces target room
    state.pendingTargetRoomId = 'main';
    ctrl.renderStatus();
    assert.equal(applyEl.disabled, true);
    assert.equal(statusEl.hidden, false);
    assert.equal(statusEl.textContent, 'Switching to Main District…');

    // Korean locale re-render updates labels and status
    setLocale('ko');
    ctrl.render();
    assert.equal(labelEl.textContent, '보조 광장 #2');
    assert.equal(statusEl.textContent, '메인 광장(으)로 이동하는 중…');
  } finally {
    setLocale('en');
    globalThis.document = prevDocument;
  }
});

test('createHudRoomSwitcherController announces status politely, errors assertively, and suppresses re-announcements on locale re-render', () => {
  const prevDocument = globalThis.document;
  globalThis.document = {
    activeElement: null,
    createElement: (tag) => createMockElement(tag),
  };
  setLocale('en');

  try {
    const switcherEl = createMockElement('details', 'hud-room-switcher');
    switcherEl.open = true;
    const summaryEl = createMockElement('summary', 'hud-room-trigger');
    const dotEl = createMockElement('span', 'hud-room-dot');
    const labelEl = createMockElement('span', 'hud-room-label');
    const titleEl = createMockElement('strong', 'hud-room-popover-title');
    const totalMetaEl = createMockElement('span', 'hud-room-total-meta');
    const listEl = createMockElement('div', 'hud-room-list');
    const statusEl = createMockElement('p', 'hud-room-status');
    const errorEl = createMockElement('p', 'hud-room-error');
    const formEl = createMockElement('form', 'hud-room-custom-form');
    const inputEl = createMockElement('input', 'hud-room-slug-input');
    const applyEl = createMockElement('button', 'hud-room-slug-apply');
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
    );

    const polite = [];
    const assertive = [];
    const resets = [];
    const announcer = {
      announcePolite(message, options) {
        polite.push({ message, options });
        return true;
      },
      announceAssertive(message, options) {
        assertive.push({ message, options });
        return true;
      },
      resetKey(key) {
        resets.push(key);
      },
    };

    const state = {
      activeRoomId: 'main',
      roomSummary: null,
      roomFetchFailed: false,
      pendingTargetRoomId: null,
    };

    const ctrl = createHudRoomSwitcherController({
      switcherEl,
      summaryEl,
      labelEl,
      titleEl,
      formatRoomName: (id) => (id === 'main' ? t('room.mainName') : id),
      findNextOpenOverflowRoom: () => null,
      onSwitchRoom: () => {},
      announcer,
      getState: () => state,
    });

    // Initial constructor render suppresses announcements
    assert.equal(polite.length, 0);
    assert.equal(assertive.length, 0);

    // Opening/rendering while checking announces status politely
    ctrl.render();
    assert.deepEqual(polite.at(-1), {
      message: t('room.checking'),
      options: { dedupeKey: 'hud-room-status' },
    });

    // Switching status announces politely
    state.pendingTargetRoomId = 'main';
    ctrl.renderStatus();
    assert.deepEqual(polite.at(-1), {
      message: 'Switching to Main District…',
      options: { dedupeKey: 'hud-room-status' },
    });

    // Invalid custom slug announces assertively with forceRepeat and sets aria-describedby
    inputEl.value = 'Bad Room!!';
    formEl.dispatch('submit');
    assert.deepEqual(assertive.at(-1), {
      message: t('room.customInvalid'),
      options: { dedupeKey: 'hud-room-error', forceRepeat: true },
    });
    assert.equal(inputEl.getAttribute('aria-invalid'), 'true');
    assert.equal(inputEl.getAttribute('aria-describedby'), 'hud-room-error');

    // Locale re-render with announce: false updates text without re-announcing status or error
    const politeBeforeLocale = polite.length;
    const assertiveBeforeLocale = assertive.length;
    setLocale('ko');
    ctrl.render({ announce: false });
    assert.equal(polite.length, politeBeforeLocale);
    assert.equal(assertive.length, assertiveBeforeLocale);

    // Clearing error and hiding status resets both dedupe keys
    ctrl.clearError();
    state.pendingTargetRoomId = null;
    state.roomSummary = {
      rooms: [{ id: 'main', players: 1, capacity: 24, isOverflow: false }],
      totalPlayers: 1,
      capacityPerRoom: 24,
      maxRooms: 8,
    };
    ctrl.renderStatus();
    assert.ok(resets.includes('hud-room-error'));
    assert.ok(resets.includes('hud-room-status'));
  } finally {
    setLocale('en');
    globalThis.document = prevDocument;
  }
});

function createSwitcherHarness({
  activeRoomId = 'main',
  hasSelf = true,
  sessionName = 'Visitor',
  roomSummary = null,
  onCancelReconnect = null,
  onSwitchFailed = null,
  onPromoteSocket = null,
  onClosePopover = null,
  onFetchRoomOccupancy = null,
  onShowToast = null,
} = {}) {
  const switcherEl = createMockElement('details', 'hud-room-switcher');
  switcherEl.open = true;
  const summaryEl = createMockElement('summary', 'hud-room-trigger');
  const dotEl = createMockElement('span', 'hud-room-dot');
  const labelEl = createMockElement('span', 'hud-room-label');
  const titleEl = createMockElement('strong', 'hud-room-popover-title');
  const totalMetaEl = createMockElement('span', 'hud-room-total-meta');
  const listEl = createMockElement('div', 'hud-room-list');
  const statusEl = createMockElement('p', 'hud-room-status');
  const errorEl = createMockElement('p', 'hud-room-error');
  const formEl = createMockElement('form', 'hud-room-custom-form');
  const inputEl = createMockElement('input', 'hud-room-slug-input');
  const applyEl = createMockElement('button', 'hud-room-slug-apply');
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
  );

  const state = {
    hasSelf,
    sessionName,
    activeRoomId,
    roomSummary,
    roomFetchFailed: false,
  };

  const ctrl = createHudRoomSwitcherController({
    switcherEl,
    summaryEl,
    labelEl,
    titleEl,
    formatRoomName: (id) => id,
    findNextOpenOverflowRoom: () => null,
    onCancelReconnect,
    onSwitchFailed,
    onPromoteSocket,
    onClosePopover,
    onFetchRoomOccupancy,
    onShowToast,
    getState: () => state,
  });

  return { ctrl, state, switcherEl, errorEl, statusEl };
}

function createFakeWebSocketClass({ syncClose = true } = {}) {
  const created = [];
  class FakeWebSocket {
    static CONNECTING = 0;
    static OPEN = 1;
    static CLOSING = 2;
    static CLOSED = 3;

    constructor(url) {
      this.url = url;
      this.binaryType = 'blob';
      this.readyState = FakeWebSocket.CONNECTING;
      this.OPEN = FakeWebSocket.OPEN;
      this.CONNECTING = FakeWebSocket.CONNECTING;
      this.sent = [];
      this.listeners = new Map();
      created.push(this);
    }

    addEventListener(type, fn) {
      if (!this.listeners.has(type)) this.listeners.set(type, new Set());
      this.listeners.get(type).add(fn);
    }

    removeEventListener(type, fn) {
      this.listeners.get(type)?.delete(fn);
    }

    emit(type, event = {}) {
      for (const fn of Array.from(this.listeners.get(type) ?? [])) {
        fn(event);
      }
    }

    send(data) {
      this.sent.push(JSON.parse(data));
    }

    close() {
      if (this.readyState === FakeWebSocket.CLOSED) return;
      this.readyState = FakeWebSocket.CLOSED;
      if (syncClose) this.emit('close');
    }
  }
  return { FakeWebSocket, created };
}

test('failed or canceled room switches resume reconnect backoff only when primary socket is disconnected', () => {
  const prevDocument = globalThis.document;
  const prevWindow = globalThis.window;
  const prevWebSocket = globalThis.WebSocket;
  const { FakeWebSocket, created } = createFakeWebSocketClass({ syncClose: true });
  globalThis.document = {
    activeElement: null,
    createElement: (tag) => createMockElement(tag),
  };
  globalThis.window = { location: { href: 'http://127.0.0.1:4173/' } };
  globalThis.WebSocket = FakeWebSocket;
  setLocale('en');

  try {
    let self = { id: 'p1', status: 'active' };
    let primarySocket = { readyState: FakeWebSocket.CLOSED };
    const scheduled = [];
    const states = [];
    let switchFailedCalls = 0;

    const reconnect = createReconnectController({
      onAttempt: () => {},
      onStateChange: (snapshot) => states.push(snapshot),
      schedule: (fn, ms) => {
        const id = scheduled.length + 1;
        scheduled.push({ id, fn, ms, cleared: false });
        return id;
      },
      unschedule: (id) => {
        const entry = scheduled.find((item) => item.id === id);
        if (entry) entry.cleared = true;
      },
    });

    const { ctrl } = createSwitcherHarness({
      onCancelReconnect: () => reconnect.cancel(),
      onSwitchFailed: () => {
        switchFailedCalls += 1;
        if (self && (!primarySocket || primarySocket.readyState !== FakeWebSocket.OPEN)) {
          reconnect.handleDisconnect();
        }
      },
    });

    // 1. Disconnected + close event resumes reconnect within 1000ms
    reconnect.handleDisconnect();
    assert.equal(reconnect.getState().state, 'waiting');
    assert.equal(ctrl.switchRoom('main-2'), true);
    assert.equal(reconnect.getState().state, 'idle');
    created.at(-1).emit('close');
    assert.equal(switchFailedCalls, 1);
    assert.equal(reconnect.getState().state, 'waiting');
    assert.equal(states.at(-1).state, 'waiting');
    assert.ok(states.at(-1).delayMs <= 1000);

    // 2. Disconnected + server error packet resumes reconnect once (even with sync close)
    assert.equal(ctrl.switchRoom('main-3'), true);
    assert.equal(reconnect.getState().state, 'idle');
    created.at(-1).emit('message', {
      data: JSON.stringify({ type: 'error', message: 'Room is full' }),
    });
    assert.equal(switchFailedCalls, 2);
    assert.equal(reconnect.getState().state, 'waiting');

    // 3. Disconnected + cancelPendingSwitch() resumes reconnect when switch was pending
    assert.equal(ctrl.switchRoom('main-4'), true);
    assert.equal(reconnect.getState().state, 'idle');
    ctrl.cancelPendingSwitch();
    assert.equal(switchFailedCalls, 3);
    assert.equal(reconnect.getState().state, 'waiting');

    // 4. cancelPendingSwitch() with no pending switch does not fire onSwitchFailed
    ctrl.cancelPendingSwitch();
    assert.equal(switchFailedCalls, 3);

    // 5. Clicking activeRoomId while disconnected and switching cancels switch and resumes reconnect
    assert.equal(ctrl.switchRoom('main-5'), true);
    assert.equal(reconnect.getState().state, 'idle');
    assert.equal(ctrl.switchRoom('main'), true);
    assert.equal(switchFailedCalls, 4);
    assert.equal(reconnect.getState().state, 'waiting');

    // 6. cancelPendingSwitch({ notifyFailure: false }) suppresses reconnect recovery (e.g. Leave)
    assert.equal(ctrl.switchRoom('main-6'), true);
    ctrl.cancelPendingSwitch({ notifyFailure: false });
    assert.equal(switchFailedCalls, 4);
    assert.equal(reconnect.getState().state, 'idle');

    // 7. Primary socket OPEN + failed switch does NOT start reconnect loop
    primarySocket = { readyState: FakeWebSocket.OPEN };
    assert.equal(ctrl.switchRoom('main-7'), true);
    created.at(-1).emit('close');
    assert.equal(switchFailedCalls, 5);
    assert.equal(reconnect.getState().state, 'idle');

    // 8. Primary socket absent (undefined) + failed switch resumes reconnect
    primarySocket = undefined;
    assert.equal(ctrl.switchRoom('main-8'), true);
    created.at(-1).emit('close');
    assert.equal(switchFailedCalls, 6);
    assert.equal(reconnect.getState().state, 'waiting');

    // 9. Successful promotion does NOT call onSwitchFailed
    let promoted = 0;
    const { ctrl: ctrl2 } = createSwitcherHarness({
      onPromoteSocket: () => {
        promoted += 1;
      },
      onSwitchFailed: () => {
        switchFailedCalls += 1;
      },
    });
    assert.equal(ctrl2.switchRoom('main-9'), true);
    created.at(-1).emit('message', {
      data: JSON.stringify({ type: 'welcome', roomId: 'main-9', self: { id: 'p2' }, players: [] }),
    });
    assert.equal(promoted, 1);
    assert.equal(switchFailedCalls, 6);

    // 10. No self (returned to landing) does not start reconnect
    self = undefined;
    reconnect.cancel();
    assert.equal(ctrl.switchRoom('main-10'), true);
    created.at(-1).emit('close');
    assert.equal(reconnect.getState().state, 'idle');
  } finally {
    setLocale('en');
    globalThis.document = prevDocument;
    globalThis.window = prevWindow;
    globalThis.WebSocket = prevWebSocket;
  }
});

test('src/hud-session.js wires onSwitchFailed reconnect recovery, preserves status, and clears blockedPeers on room switch', () => {
  // Requirement 2: onSwitchFailed wiring and intentional teardown guard
  assert.match(
    hudSrc,
    /onSwitchFailed:\s*\(\)\s*=>\s*\{\s*if\s*\(self && \(!socket \|\| socket\.readyState !== WebSocket\.OPEN\)\)\s*\{\s*reconnect\.handleDisconnect\(\);/,
  );
  assert.match(
    hudSrc,
    /function disconnectSocket\(sendLeave = false\)\s*\{\s*hudRoomController\?\.cancelPendingSwitch\(\{ notifyFailure: false \}\);/,
  );

  // Extract arrive() body to assert room-switch status preservation and blockedPeers cleanup
  const arriveStart = hudSrc.indexOf('function arrive(packet, options = false)');
  const arriveEnd = hudSrc.indexOf('function disconnectSocket(', arriveStart);
  assert.ok(
    arriveStart !== -1 && arriveEnd > arriveStart,
    'Could not locate arrive() in src/hud-session.js',
  );
  const arriveSrc = hudSrc.slice(arriveStart, arriveEnd);

  // Requirements 3 & 4: capture preservedStatus, restore status with afk: false, update UI, and send status packet
  assert.match(
    arriveSrc,
    /const preservedStatus = isRoomSwitch \? normalizePresenceStatus\(self\?\.status\) : 'active';/,
  );
  assert.match(
    arriveSrc,
    /const preservedStatusExpiresAt = isRoomSwitch\s*\?\s*normalizeStatusExpiresAt\(self\?\.statusExpiresAt\)\s*:\s*null;/,
  );
  assert.match(
    arriveSrc,
    /status:\s*isRoomSwitch \? preservedStatus : normalizePresenceStatus\(packet\.self\?\.status\),/,
  );
  assert.match(arriveSrc, /afk:\s*isRoomSwitch \? false : Boolean\(packet\.self\?\.afk\),/);
  assert.match(
    arriveSrc,
    /if \(preservedStatus !== 'active'\)\s*\{\s*socket\.send\(\s*JSON\.stringify\(\{\s*type:\s*'status',\s*status:\s*preservedStatus,\s*afk:\s*false,\s*statusExpiresAt:\s*preservedStatusExpiresAt,?\s*\}\),\s*\);/,
  );
  assert.match(arriveSrc, /world\.setLocalPresence\(self\);/);
  assert.match(arriveSrc, /updateStatusPickerUI\(\);/);
  assert.match(arriveSrc, /scheduleStatusExpiryTimer\(\);/);

  // Requirement 5: unconditional blockedPeers.clear() before packet.blockedIds, update voice, zero block_peer sends
  const clearIdx = arriveSrc.indexOf('blockedPeers.clear();');
  const blockedIdsIdx = arriveSrc.indexOf('if (Array.isArray(packet.blockedIds))');
  const voiceBlockedIdx = arriveSrc.indexOf('setBlockedPeers?.(blockedPeers);');
  assert.ok(clearIdx !== -1, 'arrive() must clear blockedPeers');
  assert.ok(
    blockedIdsIdx > clearIdx,
    'blockedPeers.clear() must run before applying packet.blockedIds',
  );
  assert.ok(
    voiceBlockedIdx > blockedIdsIdx,
    'voice.setBlockedPeers must run after blockedPeers update',
  );
  assert.equal(
    arriveSrc.includes("type: 'block_peer'"),
    false,
    'arrive() must not re-send stale block_peer packets on room switch',
  );
});

test('hud-shell markup and EN/KO i18n include room topic controls and pinned chat notice bar', () => {
  assert.match(indexHtml, /id="hud-room-host-topic-form"/);
  assert.match(indexHtml, /id="hud-room-host-topic-input"/);
  assert.match(indexHtml, /id="hud-room-host-topic-save"/);
  assert.match(indexHtml, /id="hud-room-host-topic-clear"/);
  assert.match(indexHtml, /id="hud-room-custom-topic"/);
  assert.match(indexHtml, /id="chat-room-topic"/);
  assert.match(indexHtml, /id="chat-room-topic-text"/);
  assert.match(indexHtml, /id="chat-room-topic-dismiss"/);

  const topicKeys = [
    'room.topicPlaceholder',
    'room.hostTopicLabel',
    'room.hostTopicPlaceholder',
    'room.hostTopicSave',
    'room.hostTopicClear',
    'chat.roomTopicAria',
    'chat.roomTopicLabel',
    'chat.roomTopicDismissAria',
  ];
  for (const key of topicKeys) {
    assert.ok(MESSAGES.en[key], `Missing en key: ${key}`);
    assert.ok(MESSAGES.ko[key], `Missing ko key: ${key}`);
  }
});

test('createHudRoomSwitcherController binds host topic form and custom room topic option', () => {
  const prevDocument = globalThis.document;
  globalThis.document = {
    activeElement: null,
    createElement: (tag) => createMockElement(tag),
  };
  setLocale('en');

  try {
    const switcherEl = createMockElement('details', 'hud-room-switcher');
    switcherEl.open = true;
    const summaryEl = createMockElement('summary', 'hud-room-trigger');
    const labelEl = createMockElement('span', 'hud-room-label');
    const titleEl = createMockElement('strong', 'hud-room-popover-title');
    const formEl = createMockElement('form', 'hud-room-custom-form');
    const inputEl = createMockElement('input', 'hud-room-slug-input');
    const customTopicEl = createMockElement('input', 'hud-room-custom-topic');
    const hostControlsEl = createMockElement('div', 'hud-room-host-controls');
    const hostTopicFormEl = createMockElement('form', 'hud-room-host-topic-form');
    const hostTopicInputEl = createMockElement('input', 'hud-room-host-topic-input');
    const hostTopicClearEl = createMockElement('button', 'hud-room-host-topic-clear');
    switcherEl.append(
      summaryEl,
      labelEl,
      titleEl,
      formEl,
      inputEl,
      customTopicEl,
      hostControlsEl,
      hostTopicFormEl,
      hostTopicInputEl,
      hostTopicClearEl,
    );

    const switched = [];
    const settingsUpdates = [];
    const state = {
      hasSelf: true,
      sessionName: 'Lucia',
      activeRoomId: 'fiesta-hall',
      roomSummary: null,
      roomFetchFailed: false,
      roomSettings: {
        unlisted: false,
        locked: false,
        hasPasscode: false,
        isHost: true,
        topic: 'Doors open at 7pm',
      },
    };

    const ctrl = createHudRoomSwitcherController({
      switcherEl,
      summaryEl,
      labelEl,
      titleEl,
      formatRoomName: (id) => id,
      findNextOpenOverflowRoom: () => null,
      onSwitchRoom: (roomId, opts) => switched.push({ roomId, opts }),
      onUpdateRoomSettings: (patch) => settingsUpdates.push(patch),
      getState: () => state,
    });

    assert.equal(hostControlsEl.hidden, false);
    assert.equal(hostTopicInputEl.value, 'Doors open at 7pm');
    assert.equal(hostTopicClearEl.hidden, false);

    // Submitting host topic form sends trimmed topic
    hostTopicInputEl.value = '  Music starts now!  ';
    hostTopicFormEl.dispatch('submit');
    assert.deepEqual(settingsUpdates.at(-1), { topic: 'Music starts now!' });

    // Clicking clear sends empty topic and clears input
    hostTopicClearEl.click();
    assert.deepEqual(settingsUpdates.at(-1), { topic: '' });
    assert.equal(hostTopicInputEl.value, '');

    // Empty topic hides clear button on render
    state.roomSettings.topic = '';
    ctrl.render({ announce: false });
    assert.equal(hostTopicClearEl.hidden, true);

    // Custom room form passes optional topic in switch options
    inputEl.value = 'music-lounge';
    customTopicEl.value = '  Acoustic set  ';
    formEl.dispatch('submit');
    assert.deepEqual(switched.at(-1), {
      roomId: 'music-lounge',
      opts: { topic: 'Acoustic set' },
    });
  } finally {
    setLocale('en');
    globalThis.document = prevDocument;
  }
});

test('createRoomTopicNoticeController renders plain text, hides on overflow/empty rooms, and manages dismiss/reset lifecycle', () => {
  const bannerEl = createMockElement('div', 'chat-room-topic');
  bannerEl.hidden = true;
  const textEl = createMockElement('p', 'chat-room-topic-text');
  const dismissEl = createMockElement('button', 'chat-room-topic-dismiss');

  const notice = createRoomTopicNoticeController({ bannerEl, textEl, dismissEl });

  // Default/overflow rooms stay hidden even if a topic string is passed
  notice.sync({ roomId: 'main', topic: 'Ignored in main' });
  assert.equal(bannerEl.hidden, true);
  assert.equal(textEl.textContent, '');

  notice.sync({ roomId: 'main-2', topic: 'Ignored in overflow' });
  assert.equal(bannerEl.hidden, true);

  // Custom room renders plain text (no HTML interpretation)
  notice.sync({
    roomId: 'fiesta-hall',
    topic: '<img src=x onerror=alert(1)> Welcome!',
    resetDismissed: true,
  });
  assert.equal(bannerEl.hidden, false);
  assert.equal(textEl.textContent, '<img src=x onerror=alert(1)> Welcome!');

  // Dismiss hides banner locally
  dismissEl.click();
  assert.equal(bannerEl.hidden, true);

  // Unrelated room_settings update with same topic keeps banner dismissed
  notice.sync({ roomId: 'fiesta-hall', topic: '<img src=x onerror=alert(1)> Welcome!' });
  assert.equal(bannerEl.hidden, true);

  // Host updates topic to a new non-empty value -> resets dismissed state and shows banner
  notice.sync({ roomId: 'fiesta-hall', topic: 'Fireworks at midnight!' });
  assert.equal(bannerEl.hidden, false);
  assert.equal(textEl.textContent, 'Fireworks at midnight!');

  // Dismissing then switching rooms resets dismissed state even if topic matches
  dismissEl.click();
  assert.equal(bannerEl.hidden, true);
  notice.sync({
    roomId: 'other-room',
    topic: 'Fireworks at midnight!',
    resetDismissed: true,
  });
  assert.equal(bannerEl.hidden, false);
  assert.equal(textEl.textContent, 'Fireworks at midnight!');

  // Clearing topic hides banner and resets dismissed state
  dismissEl.click();
  notice.sync({ roomId: 'other-room', topic: '' });
  assert.equal(bannerEl.hidden, true);
  notice.sync({ roomId: 'other-room', topic: 'Fireworks at midnight!' });
  assert.equal(bannerEl.hidden, false);

  // Disconnect reset hides banner
  notice.reset();
  assert.equal(bannerEl.hidden, true);
  assert.equal(textEl.textContent, '');
});

test('createRoomTopicNoticeController moves focus before hiding on dismiss, sync clear, and reset without stealing outside focus', () => {
  const doc = { activeElement: null };
  const makeFocusable = (tag, id) => {
    const el = createMockElement(tag, id);
    el.focus = (opts) => {
      el.lastFocusOptions = opts;
      doc.activeElement = el;
    };
    return el;
  };

  const bannerEl = makeFocusable('div', 'chat-room-topic');
  bannerEl.hidden = true;
  const textEl = makeFocusable('p', 'chat-room-topic-text');
  const dismissEl = makeFocusable('button', 'chat-room-topic-dismiss');
  bannerEl.append(textEl, dismissEl);
  bannerEl.contains = (target) => target === bannerEl || target === textEl || target === dismissEl;

  const activeTab = makeFocusable('button', 'chat-tab-all');
  const chatSearch = makeFocusable('input', 'chat-search');
  const chatLog = makeFocusable('ol', 'chat-log');
  const chatInput = makeFocusable('input', 'chat-input');

  const notice = createRoomTopicNoticeController({
    bannerEl,
    textEl,
    dismissEl,
    doc,
    fallbackCandidates: () => [activeTab, chatSearch, chatLog],
  });

  // 1. Dismiss moves focus from dismiss button to active chat tab before hiding
  notice.sync({ roomId: 'fiesta-hall', topic: 'Welcome!', resetDismissed: true });
  dismissEl.focus();
  let hiddenDuringFocus = null;
  const origFocus = activeTab.focus;
  activeTab.focus = (opts) => {
    hiddenDuringFocus = bannerEl.hidden;
    origFocus(opts);
  };
  dismissEl.click();
  assert.equal(hiddenDuringFocus, false);
  assert.equal(bannerEl.hidden, true);
  assert.equal(doc.activeElement, activeTab);
  assert.deepEqual(activeTab.lastFocusOptions, { preventScroll: true });
  activeTab.focus = origFocus;

  // 2. Host clearing topic via sync() moves focus to next focusable fallback (#chat-search) when tab is hidden
  notice.sync({ roomId: 'fiesta-hall', topic: 'Second notice', resetDismissed: true });
  activeTab.hidden = true;
  dismissEl.focus();
  notice.sync({ roomId: 'fiesta-hall', topic: '' });
  assert.equal(bannerEl.hidden, true);
  assert.equal(doc.activeElement, chatSearch);

  // 3. reset() moves focus to #chat-log when tab and search are hidden
  notice.sync({ roomId: 'fiesta-hall', topic: 'Third notice', resetDismissed: true });
  chatSearch.hidden = true;
  dismissEl.focus();
  notice.reset();
  assert.equal(bannerEl.hidden, true);
  assert.equal(doc.activeElement, chatLog);

  // 4. Clearing topic while focus is outside #chat-room-topic never steals focus
  activeTab.hidden = false;
  chatSearch.hidden = false;
  notice.sync({ roomId: 'fiesta-hall', topic: 'Background clear', resetDismissed: true });
  chatInput.focus();
  notice.sync({ roomId: 'fiesta-hall', topic: '' });
  assert.equal(bannerEl.hidden, true);
  assert.equal(doc.activeElement, chatInput);
});

test('hud-shell.css constrains room popover grid tracks, allows non-clipping trigger wrapping, and keeps coarse narrow top bar single-row', () => {
  const hudCss =
    fs.readFileSync(new URL('../src/hud-shell.css', import.meta.url), 'utf8') +
    '\n' +
    fs.readFileSync(new URL('../src/hud-room-switcher.css', import.meta.url), 'utf8');

  const popoverRule = hudCss.match(/\.hud-room-popover\s*\{([^}]+)\}/);
  assert.ok(popoverRule, 'expected .hud-room-popover rule');
  assert.match(popoverRule[1], /grid-template-columns:\s*minmax\(0,\s*1fr\)\s*;/);
  assert.match(popoverRule[1], /min-width:\s*0\s*;/);
  assert.match(popoverRule[1], /max-height:\s*calc\(100dvh\s*-\s*124px\)\s*;/);
  assert.match(popoverRule[1], /overflow-y:\s*auto\s*;/);
  assert.match(popoverRule[1], /overscroll-behavior:\s*contain\s*;/);
  assert.match(popoverRule[1], /scrollbar-gutter:\s*stable\s*;/);

  const tabpanelRule = hudCss.match(/\.room-presence-tabpanel\s*\{([^}]+)\}/);
  assert.ok(tabpanelRule, 'expected .room-presence-tabpanel rule');
  assert.match(tabpanelRule[1], /grid-template-columns:\s*minmax\(0,\s*1fr\)\s*;/);
  assert.match(tabpanelRule[1], /min-width:\s*0\s*;/);

  const titleRule = hudCss.match(/\.hud-room-title\s*\{([^}]+)\}/);
  assert.ok(titleRule, 'expected .hud-room-title rule');
  assert.match(titleRule[1], /text-overflow:\s*ellipsis\s*;/);
  assert.match(titleRule[1], /min-width:\s*0\s*;/);

  const switcherRule = hudCss.match(/\.hud-room-switcher\s*\{([^}]+)\}/);
  assert.ok(switcherRule, 'expected .hud-room-switcher rule');
  assert.match(switcherRule[1], /min-width:\s*0\s*;/);
  assert.match(switcherRule[1], /max-width:\s*100%\s*;/);

  const triggerRule = hudCss.match(/\.hud-room-switcher summary\s*\{([^}]+)\}/);
  assert.ok(triggerRule, 'expected .hud-room-switcher summary rule');
  assert.match(triggerRule[1], /max-width:\s*100%\s*;/);
  assert.match(triggerRule[1], /flex-wrap:\s*wrap\s*;/);
  assert.match(triggerRule[1], /white-space:\s*normal\s*;/);

  const presenceCardSummaryRule = hudCss.match(/\.presence-card summary\s*\{([^}]+)\}/);
  assert.ok(presenceCardSummaryRule, 'expected .presence-card summary rule');
  assert.doesNotMatch(presenceCardSummaryRule[1], /white-space:\s*nowrap\s*;/);

  const presenceLabelRule = hudCss.match(/#presence-count,\s*#presence-label\s*\{([^}]+)\}/);
  assert.ok(presenceLabelRule, 'expected #presence-count, #presence-label rule');
  assert.match(presenceLabelRule[1], /white-space:\s*nowrap\s*;/);

  const roomLabelRule = hudCss.match(/\.hud-room-label\s*\{([^}]+)\}/);
  assert.ok(roomLabelRule, 'expected .hud-room-label rule');
  assert.match(roomLabelRule[1], /min-width:\s*0\s*;/);
  assert.match(roomLabelRule[1], /overflow:\s*visible\s*;/);
  assert.match(roomLabelRule[1], /text-overflow:\s*clip\s*;/);
  assert.match(roomLabelRule[1], /white-space:\s*normal\s*;/);
  assert.match(roomLabelRule[1], /overflow-wrap:\s*anywhere\s*;/);

  const narrowRule = hudCss.match(
    /@media\s*\(pointer:\s*coarse\)\s*and\s*\(max-width:\s*360px\)\s*\{([\s\S]*?)\n\}/,
  );
  assert.ok(narrowRule, 'expected @media (pointer: coarse) and (max-width: 360px) block');
  assert.match(narrowRule[1], /\.presence\s*\{[^}]*flex-wrap:\s*nowrap\s*;/);
  assert.match(narrowRule[1], /#leave\s*\{[^}]*min-width:\s*var\(--touch-min\)\s*;/);
  assert.match(narrowRule[1], /#leave span\s*\{[^}]*clip-path:\s*inset\(50%\)\s*;/);
  assert.match(narrowRule[1], /#leave svg\s*\{[^}]*display:\s*block\s*;/);
  assert.doesNotMatch(
    hudCss,
    /@media\s*\(pointer:\s*coarse\)\s*and\s*\(max-width:\s*340px\)/,
    'legacy 340px wrapping media block should be replaced by single-row 360px rule',
  );
});

test('hud-shell renders visible labels for room passcode inputs, avoids duplicate live regions on host status, and wires room_settings announcements', () => {
  assert.match(
    indexHtml,
    /<label\b[^>]*for="hud-room-host-passcode-input"[^>]*class="eyebrow"[^>]*data-i18n="room\.hostPasscodeLabel"[^>]*>/,
  );
  assert.match(
    indexHtml,
    /<label\b[^>]*for="hud-room-custom-passcode"[^>]*class="eyebrow"[^>]*data-i18n="room\.customPasscodeLabel"[^>]*>/,
  );
  const hostStatusTag = indexHtml.match(/<p\b[^>]*id="hud-room-host-passcode-status"[^>]*>/);
  assert.ok(hostStatusTag, 'expected #hud-room-host-passcode-status element');
  assert.match(hostStatusTag[0], /\bhidden\b/);
  assert.doesNotMatch(hostStatusTag[0], /\brole="(alert|status)"/);
  assert.doesNotMatch(hostStatusTag[0], /\baria-live=/);
  const roomSwitcherSrc = fs.readFileSync(
    new URL('../src/hud-room-switcher.js', import.meta.url),
    'utf8',
  );
  assert.match(
    roomSwitcherSrc,
    /function handleRoomSettingsPacket[\s\S]*?getHudRoomController\(\)\?\.handleRoomSettingsUpdated\(\);/,
  );

  const keys = [
    'room.hostPasscodeLabel',
    'room.customPasscodeLabel',
    'room.hostPasscodeSaved',
    'room.hostPasscodeCleared',
  ];
  for (const key of keys) {
    assert.ok(MESSAGES.en[key], `Missing en key: ${key}`);
    assert.ok(MESSAGES.ko[key], `Missing ko key: ${key}`);
  }
});

test('createHudRoomSwitcherController announces confirmed host passcode saves, changes, and clears politely and restores focus when Clear hides', () => {
  const prevDocument = globalThis.document;
  globalThis.document = {
    activeElement: null,
    createElement: (tag) => createMockElement(tag),
  };
  setLocale('en');

  try {
    const switcherEl = createMockElement('details', 'hud-room-switcher');
    switcherEl.open = true;
    const summaryEl = createMockElement('summary', 'hud-room-trigger');
    const labelEl = createMockElement('span', 'hud-room-label');
    const titleEl = createMockElement('strong', 'hud-room-popover-title');
    const statusEl = createMockElement('p', 'hud-room-status');
    const hostControlsEl = createMockElement('div', 'hud-room-host-controls');
    const hostPasscodeFormEl = createMockElement('form', 'hud-room-host-passcode-form');
    const hostPasscodeInputEl = createMockElement('input', 'hud-room-host-passcode-input');
    const hostPasscodeClearEl = createMockElement('button', 'hud-room-host-passcode-clear');
    const hostPasscodeStatusEl = createMockElement('p', 'hud-room-host-passcode-status');
    switcherEl.append(
      summaryEl,
      labelEl,
      titleEl,
      statusEl,
      hostControlsEl,
      hostPasscodeFormEl,
      hostPasscodeInputEl,
      hostPasscodeClearEl,
      hostPasscodeStatusEl,
    );

    const polite = [];
    const announcer = {
      announcePolite(message, options) {
        polite.push({ message, options });
        return true;
      },
      announceAssertive() {
        return true;
      },
      resetKey() {},
    };

    const settingsUpdates = [];
    const state = {
      hasSelf: true,
      sessionName: 'Lucia',
      activeRoomId: 'fiesta-hall',
      roomSummary: null,
      roomFetchFailed: false,
      roomSettings: {
        unlisted: false,
        locked: false,
        hasPasscode: false,
        isHost: true,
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
      onUpdateRoomSettings: (patch) => settingsUpdates.push(patch),
      announcer,
      getState: () => state,
    });

    // Initial render stays silent
    assert.equal(polite.length, 0);
    assert.equal(hostPasscodeStatusEl.hidden, true);
    assert.equal(hostPasscodeClearEl.hidden, true);

    // Submitting a new passcode stays silent until server room_settings confirms it
    hostPasscodeInputEl.value = 'secret-1';
    hostPasscodeFormEl.dispatch('submit');
    assert.deepEqual(settingsUpdates.at(-1), { passcode: 'secret-1' });
    assert.equal(polite.length, 0);

    // Unrelated room_settings update before passcode confirmation stays silent
    ctrl.handleRoomSettingsUpdated();
    assert.equal(polite.length, 0);

    // Confirmed save announces once politely and keeps room status silent
    state.roomSettings.hasPasscode = true;
    ctrl.handleRoomSettingsUpdated();
    assert.equal(hostPasscodeStatusEl.hidden, false);
    assert.equal(hostPasscodeClearEl.hidden, false);
    assert.equal(polite.length, 1);
    assert.deepEqual(polite[0], {
      message: t('room.hostPasscodeSaved'),
      options: { dedupeKey: 'hud-room-host-passcode', forceRepeat: true },
    });

    // Locale refresh does not re-announce
    setLocale('ko');
    ctrl.render({ announce: false });
    assert.equal(polite.length, 1);

    // Changing an already-active passcode re-announces with forceRepeat in current locale
    hostPasscodeInputEl.value = 'secret-2';
    hostPasscodeFormEl.dispatch('submit');
    assert.equal(polite.length, 1);
    ctrl.handleRoomSettingsUpdated();
    assert.equal(polite.length, 2);
    assert.deepEqual(polite[1], {
      message: t('room.hostPasscodeSaved'),
      options: { dedupeKey: 'hud-room-host-passcode', forceRepeat: true },
    });

    // Clearing passcode while Clear button holds focus moves focus to passcode input and announces clear
    setLocale('en');
    globalThis.document.activeElement = hostPasscodeClearEl;
    hostPasscodeClearEl.click();
    assert.deepEqual(settingsUpdates.at(-1), { passcode: null });
    assert.equal(polite.length, 2);
    state.roomSettings.hasPasscode = false;
    ctrl.handleRoomSettingsUpdated();
    assert.equal(hostPasscodeClearEl.hidden, true);
    assert.equal(hostPasscodeStatusEl.hidden, true);
    assert.equal(hostPasscodeInputEl.focusCount, 1);
    assert.equal(polite.length, 3);
    assert.deepEqual(polite[2], {
      message: t('room.hostPasscodeCleared'),
      options: { dedupeKey: 'hud-room-host-passcode', forceRepeat: true },
    });

    // Non-host room_settings updates stay silent even if a pending action existed
    hostPasscodeInputEl.value = 'secret-3';
    hostPasscodeFormEl.dispatch('submit');
    state.roomSettings.isHost = false;
    state.roomSettings.hasPasscode = true;
    ctrl.handleRoomSettingsUpdated();
    assert.equal(polite.length, 3);

    // Room switch clears stale pending passcode action
    state.roomSettings.isHost = true;
    state.roomSettings.hasPasscode = false;
    ctrl.render({ announce: false });
    hostPasscodeInputEl.value = 'secret-4';
    hostPasscodeFormEl.dispatch('submit');
    state.activeRoomId = 'other-room';
    state.roomSettings.hasPasscode = true;
    ctrl.handleRoomSwitched({ roomId: 'other-room', autoOverflowed: false });
    const countAfterSwitch = polite.length;
    ctrl.handleRoomSettingsUpdated();
    assert.equal(polite.length, countAfterSwitch);
  } finally {
    setLocale('en');
    globalThis.document = prevDocument;
  }
});

test('hud-shell, main.js, hud-session.js, and EN/KO i18n wire locked arrival, invite warnings, host transfer, and passcode rejection', () => {
  const hostErrorTag = indexHtml.match(/<p\b[^>]*id="hud-room-host-passcode-error"[^>]*>/);
  assert.ok(hostErrorTag, 'expected #hud-room-host-passcode-error element');
  assert.match(hostErrorTag[0], /\bhidden\b/);
  assert.doesNotMatch(hostErrorTag[0], /\brole="(alert|status)"/);
  assert.doesNotMatch(hostErrorTag[0], /\baria-live=/);

  const roomSwitcherSrc = fs.readFileSync(
    new URL('../src/hud-room-switcher.js', import.meta.url),
    'utf8',
  );
  assert.match(mainSrc, /else if \(current\.locked\)/);
  assert.match(mainSrc, /t\('room\.lockedNotice'/);
  assert.match(hudSrc, /case 'room_settings_rejected':/);
  assert.match(roomSwitcherSrc, /toast\.hostTransferredTitle/);
  assert.match(hudSrc, /toast\.inviteCopiedLockedNote/);
  assert.match(hudSrc, /toast\.inviteCopiedPasscodeNote/);
  assert.match(hudSrc, /toast\.inviteCopiedLockedPasscodeNote/);

  const keys = [
    'room.chipUnlisted',
    'room.lockedNotice',
    'room.hostPasscodeRateLimited',
    'toast.inviteCopiedLockedNote',
    'toast.inviteCopiedPasscodeNote',
    'toast.inviteCopiedLockedPasscodeNote',
    'toast.hostTransferredTitle',
    'toast.hostTransferredDetail',
  ];
  for (const key of keys) {
    assert.ok(MESSAGES.en[key], `Missing en key: ${key}`);
    assert.ok(MESSAGES.ko[key], `Missing ko key: ${key}`);
  }
});

test('createHudRoomSwitcherController preserves host passcode input on rate-limit rejection and clears on confirmation', () => {
  const prevDocument = globalThis.document;
  globalThis.document = {
    activeElement: null,
    createElement: (tag) => createMockElement(tag),
  };
  setLocale('en');

  try {
    const switcherEl = createMockElement('details', 'hud-room-switcher');
    switcherEl.open = true;
    const summaryEl = createMockElement('summary', 'hud-room-trigger');
    const labelEl = createMockElement('span', 'hud-room-label');
    const titleEl = createMockElement('strong', 'hud-room-popover-title');
    const statusEl = createMockElement('p', 'hud-room-status');
    const hostControlsEl = createMockElement('div', 'hud-room-host-controls');
    const hostPasscodeFormEl = createMockElement('form', 'hud-room-host-passcode-form');
    const hostPasscodeInputEl = createMockElement('input', 'hud-room-host-passcode-input');
    const hostPasscodeClearEl = createMockElement('button', 'hud-room-host-passcode-clear');
    const hostPasscodeStatusEl = createMockElement('p', 'hud-room-host-passcode-status');
    const hostPasscodeErrorEl = createMockElement('p', 'hud-room-host-passcode-error');
    hostPasscodeErrorEl.hidden = true;
    switcherEl.append(
      summaryEl,
      labelEl,
      titleEl,
      statusEl,
      hostControlsEl,
      hostPasscodeFormEl,
      hostPasscodeInputEl,
      hostPasscodeClearEl,
      hostPasscodeStatusEl,
      hostPasscodeErrorEl,
    );

    const assertive = [];
    const announcer = {
      announcePolite() {
        return true;
      },
      announceAssertive(message, options) {
        assertive.push({ message, options });
        return true;
      },
      resetKey() {},
    };

    const state = {
      hasSelf: true,
      sessionName: 'Lucia',
      activeRoomId: 'team-fiesta',
      roomSummary: null,
      roomFetchFailed: false,
      roomSettings: {
        unlisted: true,
        locked: false,
        hasPasscode: false,
        isHost: true,
        topic: '',
      },
    };

    const ctrl = createHudRoomSwitcherController({
      switcherEl,
      summaryEl,
      labelEl,
      titleEl,
      formatRoomName: (id) => `Room ${id}`,
      findNextOpenOverflowRoom: () => null,
      onUpdateRoomSettings: () => {},
      announcer,
      getState: () => state,
    });

    // Submitting keeps the typed passcode until server confirms
    hostPasscodeInputEl.value = 'fiesta2026';
    hostPasscodeFormEl.dispatch('submit');
    assert.equal(hostPasscodeInputEl.value, 'fiesta2026');
    assert.equal(hostPasscodeErrorEl.hidden, true);

    // Rate-limit rejection keeps the typed passcode and displays localized error
    ctrl.handleRoomSettingsRejected({ type: 'room_settings_rejected', reason: 'rate_limited' });
    assert.equal(hostPasscodeInputEl.value, 'fiesta2026');
    assert.equal(hostPasscodeErrorEl.hidden, false);
    assert.equal(hostPasscodeErrorEl.textContent, t('room.hostPasscodeRateLimited'));
    assert.equal(hostPasscodeInputEl.getAttribute('aria-invalid'), 'true');
    assert.equal(assertive.length, 1);

    // Locale switch re-translates active inline error without re-announcing
    setLocale('ko');
    ctrl.render({ announce: false });
    assert.equal(hostPasscodeErrorEl.textContent, t('room.hostPasscodeRateLimited'));
    assert.equal(assertive.length, 1);

    // Editing input clears error
    hostPasscodeInputEl.dispatch('input');
    assert.equal(hostPasscodeErrorEl.hidden, true);
    assert.equal(hostPasscodeInputEl.hasAttribute('aria-invalid'), false);

    // Confirmed save clears the input value
    setLocale('en');
    hostPasscodeInputEl.value = 'fiesta2027';
    hostPasscodeFormEl.dispatch('submit');
    assert.equal(hostPasscodeInputEl.value, 'fiesta2027');
    state.roomSettings.hasPasscode = true;
    ctrl.handleRoomSettingsUpdated();
    assert.equal(hostPasscodeInputEl.value, '');
  } finally {
    setLocale('en');
    globalThis.document = prevDocument;
  }
});

test('createHudRoomSwitcherController restores focus across passcode prompt cancel, host passcode clear, host demotion, and switching disable states', () => {
  const prevDocument = globalThis.document;
  const prevWindow = globalThis.window;
  const prevWebSocket = globalThis.WebSocket;
  const { FakeWebSocket, created } = createFakeWebSocketClass({ syncClose: true });

  const makeTrackedEl = (tag, id = '') => {
    const el = createMockElement(tag, id);
    el.isConnected = true;
    el.inert = false;
    el.parentElement = null;
    const origInsert = el.insertBefore;
    el.insertBefore = (node, ref) => {
      const res = origInsert(node, ref);
      node.parentElement = el;
      return res;
    };
    const origRemoveChild = el.removeChild;
    el.removeChild = (child) => {
      const res = origRemoveChild(child);
      child.parentElement = null;
      return res;
    };
    el.focus = () => {
      el.focusCount += 1;
      globalThis.document.activeElement = el;
    };
    return el;
  };

  const body = makeTrackedEl('body', 'body');
  globalThis.document = {
    body,
    activeElement: body,
    contains: (node) => body.contains(node),
    createElement: (tag) => makeTrackedEl(tag),
  };
  globalThis.window = { location: { href: 'http://127.0.0.1:4173/' } };
  globalThis.WebSocket = FakeWebSocket;
  setLocale('en');

  try {
    const switcherEl = makeTrackedEl('details', 'hud-room-switcher');
    switcherEl.open = true;
    const summaryEl = makeTrackedEl('summary', 'hud-room-trigger');
    const labelEl = makeTrackedEl('span', 'hud-room-label');
    const titleEl = makeTrackedEl('strong', 'hud-room-popover-title');
    const listEl = makeTrackedEl('div', 'hud-room-list');
    const statusEl = makeTrackedEl('p', 'hud-room-status');
    const errorEl = makeTrackedEl('p', 'hud-room-error');
    const formEl = makeTrackedEl('form', 'hud-room-custom-form');
    const inputEl = makeTrackedEl('input', 'hud-room-slug-input');
    const applyEl = makeTrackedEl('button', 'hud-room-slug-apply');
    const passcodePromptEl = makeTrackedEl('form', 'hud-room-passcode-prompt');
    passcodePromptEl.hidden = true;
    const passcodePromptLabelEl = makeTrackedEl('label', 'hud-room-passcode-prompt-label');
    const passcodePromptInputEl = makeTrackedEl('input', 'hud-room-passcode-prompt-input');
    const passcodePromptSubmitEl = makeTrackedEl('button', 'hud-room-passcode-prompt-submit');
    const passcodePromptCancelEl = makeTrackedEl('button', 'hud-room-passcode-prompt-cancel');
    passcodePromptEl.append(
      passcodePromptLabelEl,
      passcodePromptInputEl,
      passcodePromptSubmitEl,
      passcodePromptCancelEl,
    );

    const hostControlsEl = makeTrackedEl('div', 'hud-room-host-controls');
    const lockToggleEl = makeTrackedEl('button', 'hud-room-lock-toggle');
    const hostPasscodeFormEl = makeTrackedEl('form', 'hud-room-host-passcode-form');
    const hostPasscodeInputEl = makeTrackedEl('input', 'hud-room-host-passcode-input');
    const hostPasscodeClearEl = makeTrackedEl('button', 'hud-room-host-passcode-clear');
    const hostPasscodeStatusEl = makeTrackedEl('p', 'hud-room-host-passcode-status');
    hostControlsEl.append(
      lockToggleEl,
      hostPasscodeFormEl,
      hostPasscodeInputEl,
      hostPasscodeClearEl,
      hostPasscodeStatusEl,
    );

    switcherEl.append(
      summaryEl,
      labelEl,
      titleEl,
      listEl,
      statusEl,
      errorEl,
      formEl,
      inputEl,
      applyEl,
      passcodePromptEl,
      hostControlsEl,
    );
    body.append(switcherEl);

    const state = {
      hasSelf: true,
      sessionName: 'Lucia',
      activeRoomId: 'fiesta-hall',
      roomSummary: {
        rooms: [
          { id: 'fiesta-hall', players: 2, capacity: 24, isOverflow: false },
          { id: 'secret-room', players: 1, capacity: 24, isOverflow: false, hasPasscode: true },
        ],
        totalPlayers: 3,
        capacityPerRoom: 24,
        maxRooms: 8,
      },
      roomFetchFailed: false,
      pendingTargetRoomId: null,
      roomSettings: {
        unlisted: false,
        locked: false,
        hasPasscode: true,
        isHost: true,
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
      getState: () => state,
    });

    // 1. Clicking a passcode-protected room chip opens the prompt and canceling restores focus to that chip
    const secretChip = listEl.childNodes[1];
    assert.ok(secretChip);
    secretChip.focus();
    secretChip.click();
    created.at(-1).emit('message', {
      data: JSON.stringify({ type: 'error', code: 'passcode_required' }),
    });
    assert.equal(passcodePromptEl.hidden, false);
    assert.equal(globalThis.document.activeElement, passcodePromptInputEl);

    // 2. Submitting the passcode prompt disables #hud-room-passcode-prompt-submit -> moves focus to Cancel
    passcodePromptInputEl.value = 'wrong';
    passcodePromptSubmitEl.focus();
    passcodePromptEl.dispatch('submit');
    assert.equal(passcodePromptSubmitEl.disabled, true);
    assert.equal(globalThis.document.activeElement, passcodePromptCancelEl);

    // Invalid passcode error re-shows prompt without losing the original room chip opener
    created.at(-1).emit('message', {
      data: JSON.stringify({ type: 'error', code: 'invalid_passcode' }),
    });
    assert.equal(passcodePromptEl.hidden, false);

    // Canceling prompt restores focus to the triggering room chip
    passcodePromptCancelEl.focus();
    passcodePromptCancelEl.click();
    assert.equal(passcodePromptEl.hidden, true);
    assert.equal(globalThis.document.activeElement, secretChip);

    // 3. Switching status disabling #hud-room-slug-apply moves focus to #hud-room-slug-input
    applyEl.focus();
    state.pendingTargetRoomId = 'main';
    ctrl.renderStatus();
    assert.equal(applyEl.disabled, true);
    assert.equal(globalThis.document.activeElement, inputEl);
    state.pendingTargetRoomId = null;
    ctrl.renderStatus();

    // 4. Clearing host passcode when input is disabled falls back to #hud-room-lock-toggle
    hostPasscodeInputEl.disabled = true;
    hostPasscodeClearEl.focus();
    state.roomSettings.hasPasscode = false;
    ctrl.render({ announce: false });
    assert.equal(hostPasscodeClearEl.hidden, true);
    assert.equal(globalThis.document.activeElement, lockToggleEl);
    hostPasscodeInputEl.disabled = false;

    // 5. Host demotion hiding #hud-room-host-controls moves focus to #hud-room-slug-input
    lockToggleEl.focus();
    state.roomSettings.isHost = false;
    ctrl.render({ announce: false });
    assert.equal(hostControlsEl.hidden, true);
    assert.equal(globalThis.document.activeElement, inputEl);
  } finally {
    setLocale('en');
    globalThis.document = prevDocument;
    globalThis.window = prevWindow;
    globalThis.WebSocket = prevWebSocket;
  }
});

test('HUD room switcher renders Favorites and Recent sections with live/idle occupancy, star/remove controls, and hides when empty', () => {
  const prevDocument = globalThis.document;
  globalThis.document = {
    activeElement: null,
    createElement: (tag) => createMockElement(tag),
  };
  setLocale('en');

  try {
    const switcherEl = createMockElement('details', 'hud-room-switcher');
    switcherEl.open = true;
    const summaryEl = createMockElement('summary', 'hud-room-trigger');
    const savedSectionEl = createMockElement('div', 'hud-room-saved-section');
    savedSectionEl.hidden = true;
    const favoritesGroupEl = createMockElement('div', 'hud-room-favorites-group');
    favoritesGroupEl.hidden = true;
    const favoritesListEl = createMockElement('div', 'hud-room-favorites-list');
    favoritesGroupEl.append(favoritesListEl);
    const recentGroupEl = createMockElement('div', 'hud-room-recent-group');
    recentGroupEl.hidden = true;
    const recentListEl = createMockElement('div', 'hud-room-recent-list');
    recentGroupEl.append(recentListEl);
    savedSectionEl.append(favoritesGroupEl, recentGroupEl);
    const listEl = createMockElement('div', 'hud-room-list');
    switcherEl.append(summaryEl, savedSectionEl, listEl);

    const switched = [];
    const state = {
      hasSelf: true,
      sessionName: 'Mateo',
      activeRoomId: 'main',
      roomSummary: {
        rooms: [
          { id: 'main', players: 12, capacity: 24, isOverflow: false },
          { id: 'team-fiesta', players: 4, capacity: 24, isOverflow: false },
        ],
        totalPlayers: 16,
        capacityPerRoom: 24,
      },
      roomFetchFailed: false,
      favoriteRooms: [],
      recentRooms: [],
    };

    const ctrl = createHudRoomSwitcherController({
      switcherEl,
      summaryEl,
      formatRoomName: (id) => (id === 'main' ? 'Main District' : id),
      findNextOpenOverflowRoom: () => null,
      onSwitchRoom: (roomId) => switched.push(roomId),
      onToggleFavoriteRoom: (roomId) => {
        if (state.favoriteRooms.includes(roomId)) {
          state.favoriteRooms = state.favoriteRooms.filter((id) => id !== roomId);
        } else {
          state.favoriteRooms = [roomId, ...state.favoriteRooms];
        }
        ctrl.render({ announce: false });
      },
      onRemoveSavedRoom: (roomId, { scope = 'all' } = {}) => {
        if (scope === 'all' || scope === 'favorite') {
          state.favoriteRooms = state.favoriteRooms.filter((id) => id !== roomId);
        }
        if (scope === 'all' || scope === 'recent') {
          state.recentRooms = state.recentRooms.filter((id) => id !== roomId);
        }
        ctrl.render({ announce: false });
      },
      getState: () => state,
    });

    // Empty saved lists keep the saved section hidden.
    assert.equal(savedSectionEl.hidden, true);
    assert.equal(favoritesGroupEl.hidden, true);
    assert.equal(recentGroupEl.hidden, true);

    // Populating favorites (one live, one idle/unlisted) and recents reveals both groups.
    state.favoriteRooms = ['team-fiesta', 'design-crit'];
    state.recentRooms = ['team-fiesta', 'friday-hangout'];
    ctrl.render({ announce: false });

    assert.equal(savedSectionEl.hidden, false);
    assert.equal(favoritesGroupEl.hidden, false);
    assert.equal(recentGroupEl.hidden, false);
    assert.equal(favoritesListEl.childNodes.length, 2);
    assert.equal(recentListEl.childNodes.length, 1);

    const [fiestaFavItem, critFavItem] = favoritesListEl.childNodes;
    const [, fiestaFavChip] = fiestaFavItem.childNodes;
    const [, critFavChip, critFavRemove] = critFavItem.childNodes;
    assert.match(fiestaFavChip.textContent, /4\/24/);
    assert.match(critFavChip.textContent, /0\/24/);

    // Clicking an idle favorite chip triggers one-click room switch.
    critFavChip.click();
    assert.deepEqual(switched, ['design-crit']);

    // Starring a recent room moves it into Favorites and hides the now-empty Recent group.
    const [recentItem] = recentListEl.childNodes;
    const [recentStar] = recentItem.childNodes;
    assert.equal(recentStar.getAttribute('aria-pressed'), 'false');
    recentStar.click();
    assert.equal(recentGroupEl.hidden, true);
    assert.equal(favoritesListEl.childNodes.length, 3);

    // Removing a favorite removes it cleanly.
    critFavRemove.click();
    assert.equal(favoritesListEl.childNodes.length, 2);
  } finally {
    setLocale('en');
    globalThis.document = prevDocument;
  }
});
