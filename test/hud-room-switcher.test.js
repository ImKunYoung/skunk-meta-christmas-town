import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import { createHudRoomSwitcherController } from '../src/hud-room-switcher.js';
import { MESSAGES, setLocale, t } from '../src/i18n.js';

const indexHtml = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const mainSrc = fs.readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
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
  assert.match(indexHtml, /<details id="hud-room-switcher" class="plaque hud-room-switcher">/);
  assert.match(indexHtml, /<summary id="hud-room-trigger">/);
  assert.match(
    indexHtml,
    /<summary id="hud-room-trigger">[\s\S]*?<svg class="hud-room-icon"[^>]*><use href="#icon-door"\/>/,
  );
  assert.match(
    indexHtml,
    /<button id="settings-room-toggle"[^>]*settings-narrow-action[^>]*aria-controls="hud-room-switcher"/,
  );
  assert.match(indexHtml, /id="hud-room-list"/);
  assert.match(indexHtml, /id="hud-room-custom-form"/);
  assert.match(indexHtml, /id="hud-room-slug-input"/);
  assert.match(indexHtml, /id="hud-room-slug-apply"/);
  assert.match(indexHtml, /id="hud-room-error"[^>]*role="alert"/);
  assert.match(indexHtml, /id="hud-room-status"[^>]*role="status"/);
});

test('src/main.js registers room-switcher overlay, gates occupancy polling, and promotes switched room sockets', () => {
  assert.match(mainSrc, /overlayManager\.register\('room-switcher'/);
  assert.match(mainSrc, /function shouldPollRoomOccupancy\(\)/);
  assert.match(mainSrc, /function promoteRoomSocket\(/);
  assert.match(mainSrc, /voice\.rebind\(connection\)/);
  assert.match(hudRoomSwitcherSrc, /function switchRoom\(nextRoomId/);
});

test('EN and KO locale dictionaries include all HUD room switcher strings', () => {
  const keys = [
    'room.hudPopoverAria',
    'room.hudTriggerAria',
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
