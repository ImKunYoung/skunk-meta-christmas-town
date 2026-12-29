import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { t } from '../src/i18n.js';
import {
  createHudQuickJumpModal,
  createQuickJumpModal,
  mountQuickJumpModal,
  QUICK_JUMP_MODAL_HTML,
} from '../src/quick-jump-modal.js';

function createMockNode(tagName, { id = '' } = {}) {
  const listeners = new Map();
  const attributes = new Map();
  const classes = new Set();
  const childNodes = [];
  const node = {
    tagName: tagName.toUpperCase(),
    id,
    hidden: false,
    disabled: false,
    inert: false,
    value: '',
    textContent: '',
    title: '',
    dataset: {},
    parentElement: null,
    childNodes,
    children: childNodes,
    focusCalls: 0,
    selectCalls: 0,
    scrollIntoViewCalls: 0,
    get className() {
      return Array.from(classes).join(' ');
    },
    set className(val) {
      classes.clear();
      for (const token of String(val ?? '')
        .split(/\s+/)
        .filter(Boolean)) {
        classes.add(token);
      }
    },
    classList: {
      add(...tokens) {
        for (const tok of tokens) classes.add(tok);
      },
      remove(...tokens) {
        for (const tok of tokens) classes.delete(tok);
      },
      toggle(tok, force) {
        if (force === undefined) {
          if (classes.has(tok)) classes.delete(tok);
          else classes.add(tok);
          return classes.has(tok);
        }
        if (force) classes.add(tok);
        else classes.delete(tok);
        return Boolean(force);
      },
      contains(tok) {
        return classes.has(tok);
      },
    },
    setAttribute(name, value) {
      attributes.set(name, String(value));
    },
    getAttribute(name) {
      return attributes.has(name) ? attributes.get(name) : null;
    },
    removeAttribute(name) {
      attributes.delete(name);
    },
    append(...nodes) {
      for (const child of nodes) {
        if (child && typeof child === 'object') {
          child.parentElement = node;
          childNodes.push(child);
        }
      }
    },
    replaceChildren(...nodes) {
      for (const child of childNodes) {
        if (child && typeof child === 'object') child.parentElement = null;
      }
      childNodes.length = 0;
      node.append(...nodes);
    },
    focus() {
      node.focusCalls += 1;
    },
    select() {
      node.selectCalls += 1;
    },
    scrollIntoView() {
      node.scrollIntoViewCalls += 1;
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      listeners.get(type)?.delete(fn);
    },
    dispatch(type, extra = {}) {
      const event = {
        type,
        target: node,
        defaultPrevented: false,
        preventDefault() {
          this.defaultPrevented = true;
        },
        stopPropagation() {},
        ...extra,
      };
      for (const fn of listeners.get(type) ?? []) {
        fn(event);
      }
      return event;
    },
    findByClass(className) {
      const matches = [];
      const walk = (curr) => {
        if (curr.classList?.contains(className)) matches.push(curr);
        for (const child of curr.childNodes ?? []) walk(child);
      };
      walk(node);
      return matches;
    },
  };
  return node;
}

function createHarness(options = {}) {
  const byId = new Map();
  const container = createMockNode('div', { id: 'hud' });
  const sibling = createMockNode('div', { id: 'hud-sibling' });
  container.append(sibling);

  const modal = createMockNode('div', { id: 'quick-jump-modal' });
  modal.hidden = true;
  const backdrop = createMockNode('div', { id: 'quick-jump-backdrop' });
  const closeBtn = createMockNode('button', { id: 'quick-jump-close' });
  const searchInput = createMockNode('input', { id: 'quick-jump-search' });
  const clearBtn = createMockNode('button', { id: 'quick-jump-search-clear' });
  clearBtn.hidden = true;
  const resultsEl = createMockNode('div', { id: 'quick-jump-results' });
  modal.append(backdrop, closeBtn, searchInput, clearBtn, resultsEl);
  container.append(modal);

  for (const el of [modal, backdrop, closeBtn, searchInput, clearBtn, resultsEl]) {
    byId.set(el.id, el);
  }

  const doc = {
    getElementById: (id) => byId.get(id) ?? null,
    createElement: (tag) => createMockNode(tag),
  };

  const closedReasons = [];
  const focusTrapCalls = [];
  const announcements = [];
  let openState = false;

  const ctrl = createQuickJumpModal({
    container,
    doc,
    isOpen: () => openState,
    onClose: (reason) => {
      closedReasons.push(reason);
      openState = false;
      ctrl.close();
    },
    wireFocusTrap: (el, opts) => {
      focusTrapCalls.push({ el, opts });
    },
    announcer: {
      announcePolite: (msg) => announcements.push(msg),
    },
    t,
    ...options,
  });

  return {
    ctrl,
    container,
    sibling,
    modal,
    backdrop,
    closeBtn,
    searchInput,
    clearBtn,
    resultsEl,
    closedReasons,
    focusTrapCalls,
    announcements,
    open(opts) {
      openState = true;
      ctrl.open(opts);
    },
  };
}

test('QUICK_JUMP_MODAL_HTML defines accessible dialog markup and mountQuickJumpModal is idempotent', () => {
  assert.ok(QUICK_JUMP_MODAL_HTML.includes('id="quick-jump-modal"'));
  assert.ok(QUICK_JUMP_MODAL_HTML.includes('role="dialog"'));
  assert.ok(QUICK_JUMP_MODAL_HTML.includes('aria-modal="true"'));
  assert.ok(QUICK_JUMP_MODAL_HTML.includes('id="quick-jump-search"'));
  assert.ok(QUICK_JUMP_MODAL_HTML.includes('role="listbox"'));

  const existing = createMockNode('div', { id: 'quick-jump-modal' });
  const doc = { getElementById: (id) => (id === 'quick-jump-modal' ? existing : null) };
  assert.equal(mountQuickJumpModal(createMockNode('div'), doc), existing);
});

test('quick-jump modal filters landmarks, non-blocked visitors, and rooms and dispatches actions via keyboard and buttons', () => {
  const spots = [
    {
      id: 'plaza-fountain',
      name: 'Marigold Fountain',
      district: 'Central Plaza',
      x: 10,
      north: 20,
      floor: 0,
    },
    {
      id: 'cafe-marigold',
      name: 'Café Marigold',
      district: 'Market Quarter',
      x: -15,
      north: 30,
      floor: 0,
    },
  ];
  const visitors = [
    {
      id: 'v-1',
      name: 'Elena',
      district: 'Central Plaza',
      availability: { canJump: true, canFollow: true, quiet: false },
      following: false,
    },
    {
      id: 'v-blocked',
      name: 'Blocked Peer',
      district: 'Central Plaza',
      availability: { canJump: true, canFollow: true, quiet: false },
      following: false,
    },
  ];
  const rooms = [
    { id: 'main', name: 'Main Plaza', players: 3, capacity: 24, isCurrent: true },
    {
      id: 'music-hall',
      name: 'Music Hall',
      players: 5,
      capacity: 24,
      isCurrent: false,
      topic: 'Mariachi',
    },
  ];

  const warpedSpots = [];
  const waypoints = [];
  const warpedVisitors = [];
  const followedVisitors = [];
  const selectedRooms = [];

  const h = createHarness({
    getSpots: () => spots,
    getVisitors: () => visitors,
    getRooms: () => rooms,
    isPeerBlocked: (id) => id === 'v-blocked',
    onWarpSpot: (spot) => warpedSpots.push(spot.id),
    onSetSpotWaypoint: (spot) => waypoints.push(spot.id),
    onWarpVisitor: (visitor) => warpedVisitors.push(visitor.id),
    onToggleFollowVisitor: (visitor) => followedVisitors.push(visitor.id),
    onSelectRoom: (room) => selectedRooms.push(room.id),
  });

  assert.equal(h.focusTrapCalls.length, 1);
  assert.equal(h.focusTrapCalls[0].el, h.modal);

  h.open();
  assert.equal(h.modal.hidden, false);
  assert.equal(h.sibling.inert, true);
  assert.equal(h.searchInput.focusCalls, 1);

  // Blocked visitor is excluded: 2 spots + 1 visitor + 2 rooms = 5 items
  assert.equal(h.ctrl.getItems().length, 5);
  assert.equal(
    h.ctrl.getItems().some((item) => item.key === 'visitor:v-blocked'),
    false,
  );
  assert.equal(h.ctrl.getActiveIndex(), 0);
  assert.equal(h.searchInput.getAttribute('aria-activedescendant'), 'quick-jump-opt-0');

  // ArrowDown, ArrowUp, End, Home navigation
  h.modal.dispatch('keydown', { key: 'ArrowDown' });
  assert.equal(h.ctrl.getActiveIndex(), 1);
  h.modal.dispatch('keydown', { key: 'ArrowUp' });
  assert.equal(h.ctrl.getActiveIndex(), 0);
  h.modal.dispatch('keydown', { key: 'End' });
  assert.equal(h.ctrl.getActiveIndex(), 4);
  h.modal.dispatch('keydown', { key: 'Home' });
  assert.equal(h.ctrl.getActiveIndex(), 0);

  // Enter runs primary action on active landmark (warp)
  h.modal.dispatch('keydown', { key: 'Enter' });
  assert.deepEqual(warpedSpots, ['plaza-fountain']);

  // Secondary button on first landmark sets waypoint
  const secondaryBtns = h.resultsEl.findByClass('quick-jump-secondary-btn');
  assert.equal(secondaryBtns.length, 3); // 2 landmarks + 1 visitor
  secondaryBtns[0].dispatch('click');
  assert.deepEqual(waypoints, ['plaza-fountain']);

  // Secondary button on visitor toggles follow
  secondaryBtns[2].dispatch('click');
  assert.deepEqual(followedVisitors, ['v-1']);

  // Search filters down to visitor Elena and Enter warps to her
  h.searchInput.value = 'elena';
  h.searchInput.dispatch('input');
  assert.equal(h.clearBtn.hidden, false);
  assert.equal(h.ctrl.getItems().length, 1);
  assert.equal(h.ctrl.getItems()[0].key, 'visitor:v-1');
  h.modal.dispatch('keydown', { key: 'Enter' });
  assert.deepEqual(warpedVisitors, ['v-1']);

  // Search filters down to room Music Hall and Enter selects room
  h.searchInput.value = 'mariachi';
  h.searchInput.dispatch('input');
  assert.equal(h.ctrl.getItems().length, 1);
  assert.equal(h.ctrl.getItems()[0].key, 'room:music-hall');
  h.modal.dispatch('keydown', { key: 'Enter' });
  assert.deepEqual(selectedRooms, ['music-hall']);

  // Escape closes modal and clears background inert
  h.modal.dispatch('keydown', { key: 'Escape' });
  assert.deepEqual(h.closedReasons, ['keyboard']);
  assert.equal(h.modal.hidden, true);
  assert.equal(h.sibling.inert, false);
});

test('quick-jump disables visitor warp when offline or in quiet mode and forwards locked/full/passcode rooms', () => {
  let online = false;
  let quiet = false;
  const warpedVisitors = [];
  const selectedRooms = [];

  const h = createHarness({
    getSpots: () => [],
    getVisitors: () => [
      {
        id: 'v-1',
        name: 'Mateo',
        district: 'Central Plaza',
        availability: { canJump: true, canFollow: true, quiet: false },
      },
    ],
    getRooms: () => [
      {
        id: 'studio',
        name: 'Studio',
        players: 24,
        capacity: 24,
        locked: true,
        hasPasscode: true,
        isCurrent: false,
      },
    ],
    isOnline: () => online,
    isQuietMode: () => quiet,
    onWarpVisitor: (v) => warpedVisitors.push(v.id),
    onSelectRoom: (r) => selectedRooms.push(r),
  });

  // Offline disables visitor warp
  h.open();
  assert.equal(h.ctrl.getItems()[0].primaryDisabled, true);
  h.modal.dispatch('keydown', { key: 'Enter' });
  assert.deepEqual(warpedVisitors, []);

  // Online + quiet mode still disables visitor warp
  online = true;
  quiet = true;
  h.ctrl.refresh();
  assert.equal(h.ctrl.getItems()[0].primaryDisabled, true);
  h.modal.dispatch('keydown', { key: 'Enter' });
  assert.deepEqual(warpedVisitors, []);

  // Online + non-quiet enables visitor warp
  quiet = false;
  h.ctrl.refresh();
  assert.equal(h.ctrl.getItems()[0].primaryDisabled, false);
  h.modal.dispatch('keydown', { key: 'Enter' });
  assert.deepEqual(warpedVisitors, ['v-1']);

  // Locked/full/passcode room is still selectable so hud-session opens room switcher
  h.modal.dispatch('keydown', { key: 'ArrowDown' });
  assert.equal(h.ctrl.getActiveIndex(), 1);
  assert.equal(h.ctrl.getItems()[1].primaryDisabled, false);
  h.modal.dispatch('keydown', { key: 'Enter' });
  assert.equal(selectedRooms.length, 1);
  assert.equal(selectedRooms[0].id, 'studio');
  assert.equal(selectedRooms[0].locked, true);
  assert.equal(selectedRooms[0].hasPasscode, true);
});

test('hud-session wires quick-jump lazy modal overlay and controls-help documents Cmd/Ctrl+K', () => {
  const hudSessionSrc = readFileSync(new URL('../src/hud-session.js', import.meta.url), 'utf8');
  const helpModalSrc = readFileSync(
    new URL('../src/controls-help-modal.js', import.meta.url),
    'utf8',
  );

  assert.match(
    hudSessionSrc,
    /const quickJumpModal = registerLazyModalOverlay\(\{\s*id:\s*'quick-jump',\s*controlsId:\s*'quick-jump-modal',/,
  );
  assert.match(
    hudSessionSrc,
    /import\('\.\/quick-jump-modal\.css'\)[\s\S]*?import\('\.\/quick-jump-modal\.js'\)/,
  );
  assert.match(hudSessionSrc, /openQuickJump:/);
  assert.match(hudSessionSrc, /isQuickJumpOpen:\s*quickJumpModal\.isOpen/);
  assert.match(hudSessionSrc, /closeQuickJump:/);
  assert.match(helpModalSrc, /data-i18n="help\.kbQuickJump"/);
});

test('createHudQuickJumpModal wires teleport, waypoint, follow, and room switcher fallback for locked/full/passcode rooms', async () => {
  const byId = new Map();
  const container = createMockNode('div', { id: 'hud' });
  const modal = createMockNode('div', { id: 'quick-jump-modal' });
  modal.hidden = true;
  const backdrop = createMockNode('div', { id: 'quick-jump-backdrop' });
  const closeBtn = createMockNode('button', { id: 'quick-jump-close' });
  const searchInput = createMockNode('input', { id: 'quick-jump-search' });
  const clearBtn = createMockNode('button', { id: 'quick-jump-search-clear' });
  const resultsEl = createMockNode('div', { id: 'quick-jump-results' });
  modal.append(backdrop, closeBtn, searchInput, clearBtn, resultsEl);
  container.append(modal);
  for (const el of [modal, backdrop, closeBtn, searchInput, clearBtn, resultsEl]) {
    byId.set(el.id, el);
  }

  const teleports = [];
  const waypoints = [];
  const follows = [];
  const switchedRooms = [];
  const switcherFallbacks = [];
  let closeCalls = 0;

  const others = new Map([
    ['v-1', { id: 'v-1', name: 'Elena', x: 5, north: 5, floor: 0 }],
    ['v-blocked', { id: 'v-blocked', name: 'Blocked', x: 1, north: 1, floor: 0 }],
  ]);

  const ctrl = createHudQuickJumpModal({
    container,
    doc: {
      getElementById: (id) => byId.get(id) ?? null,
      createElement: (tag) => createMockNode(tag),
    },
    isOpen: () => !modal.hidden,
    onClose: () => {},
    wireFocusTrap: () => {},
    t,
    spots: [
      { id: 'plaza', name: 'Central Plaza', district: 'Central Plaza', x: 0, north: 0, floor: 0 },
    ],
    others,
    blockedPeers: new Set(['v-blocked']),
    getWayfinding: () => ({ isFollowing: () => false }),
    getRoomSummary: () => ({
      rooms: [
        { id: 'main', players: 2, capacity: 24 },
        { id: 'open-room', players: 3, capacity: 24 },
        { id: 'locked-room', players: 3, capacity: 24, locked: true },
        { id: 'passcode-room', players: 3, capacity: 24, hasPasscode: true },
        { id: 'full-room', players: 24, capacity: 24 },
      ],
    }),
    getActiveRoomId: () => 'main',
    formatRoomName: (id) => id,
    districtOf: () => 'Central Plaza',
    projectVisitorAvailability: () => ({ canJump: true, canFollow: true, quiet: false }),
    isOnline: () => true,
    isQuietMode: () => false,
    closeQuickJump: () => {
      closeCalls += 1;
    },
    requestTeleport: (payload) => teleports.push(payload),
    ensureDistrictMap: async () => ({ setWaypoint: (w) => waypoints.push(w) }),
    toggleFollowVisitor: (id) => follows.push(id),
    ensureHudRoomSwitcher: async () => ({
      switchRoom: (id) => {
        switchedRooms.push(id);
        return true;
      },
    }),
    openRoomSwitcherRooms: (id) => switcherFallbacks.push(id),
  });

  ctrl.open();
  const items = ctrl.getItems();
  // 1 spot + 1 non-blocked visitor + 5 rooms = 7 items
  assert.equal(items.length, 7);

  // Spot warp + waypoint
  items[0].onPrimary();
  items[0].secondary.onClick();
  // Visitor warp + follow
  items[1].onPrimary();
  items[1].secondary.onClick();
  // Open room switches directly; locked, passcode, and full rooms open room switcher on Rooms tab
  items[3].onPrimary();
  items[4].onPrimary();
  items[5].onPrimary();
  items[6].onPrimary();

  await Promise.resolve();
  assert.equal(closeCalls, 8);
  assert.deepEqual(teleports, [
    { targetType: 'spot', spotId: 'plaza' },
    { targetType: 'player', playerId: 'v-1' },
  ]);
  assert.equal(waypoints.length, 1);
  assert.equal(waypoints[0].id, 'plaza');
  assert.deepEqual(follows, ['v-1']);
  assert.deepEqual(switchedRooms, ['open-room']);
  assert.deepEqual(switcherFallbacks, ['locked-room', 'passcode-room', 'full-room']);
});
