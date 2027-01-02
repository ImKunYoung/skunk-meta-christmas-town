import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { spots as navigationSpots } from '../shared/navigation.js';
import {
  getLocale,
  hasLocaleData,
  loadAllLocaleData,
  loadLocaleData,
  localizeRegion,
  localizeSpot,
  registerLocaleData,
  setLocale,
  t,
} from '../src/i18n.js';
import { districtOf } from '../src/journal.js';
import {
  createHudQuickJumpModal,
  createQuickJumpModal,
  mountQuickJumpModal,
  QUICK_JUMP_MODAL_HTML,
} from '../src/quick-jump-modal.js';

function createMockNode(tagName, { id = '', doc = null } = {}) {
  const listeners = new Map();
  const attributes = new Map();
  const classes = new Set();
  const childNodes = [];
  const node = {
    tagName: tagName.toUpperCase(),
    id,
    ownerDocument: doc,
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
    contains(target) {
      let curr = target;
      while (curr) {
        if (curr === node) return true;
        curr = curr.parentElement ?? null;
      }
      return false;
    },
    replaceChildren(...nodes) {
      if (
        node.ownerDocument?.activeElement &&
        node.ownerDocument.activeElement !== node &&
        node.contains(node.ownerDocument.activeElement)
      ) {
        node.ownerDocument.activeElement = node.ownerDocument.body ?? null;
      }
      for (const child of childNodes) {
        if (child && typeof child === 'object') child.parentElement = null;
      }
      childNodes.length = 0;
      node.append(...nodes);
    },
    focus() {
      node.focusCalls += 1;
      if (node.ownerDocument) {
        node.ownerDocument.activeElement = node;
      }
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
  const doc = {
    activeElement: null,
    body: null,
    getElementById: (id) => byId.get(id) ?? null,
    createElement: (tag) => createMockNode(tag, { doc }),
  };
  doc.body = createMockNode('body', { doc });
  doc.activeElement = doc.body;

  const container = createMockNode('div', { id: 'hud', doc });
  const sibling = createMockNode('div', { id: 'hud-sibling', doc });
  container.append(sibling);

  const modal = createMockNode('div', { id: 'quick-jump-modal', doc });
  modal.hidden = true;
  const backdrop = createMockNode('div', { id: 'quick-jump-backdrop', doc });
  const closeBtn = createMockNode('button', { id: 'quick-jump-close', doc });
  const searchInput = createMockNode('input', { id: 'quick-jump-search', doc });
  const clearBtn = createMockNode('button', { id: 'quick-jump-search-clear', doc });
  clearBtn.hidden = true;
  const resultsEl = createMockNode('div', { id: 'quick-jump-results', doc });
  const emptyEl = createMockNode('p', { id: 'quick-jump-empty', doc });
  emptyEl.hidden = true;
  modal.append(backdrop, closeBtn, searchInput, clearBtn, resultsEl, emptyEl);
  container.append(modal);

  for (const el of [modal, backdrop, closeBtn, searchInput, clearBtn, resultsEl, emptyEl]) {
    byId.set(el.id, el);
  }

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
      announcePolite: (msg, opts) => announcements.push({ msg, opts }),
    },
    t,
    ...options,
  });

  return {
    ctrl,
    doc,
    container,
    sibling,
    modal,
    backdrop,
    closeBtn,
    searchInput,
    clearBtn,
    resultsEl,
    emptyEl,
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
  assert.ok(QUICK_JUMP_MODAL_HTML.includes('role="combobox"'));
  assert.ok(QUICK_JUMP_MODAL_HTML.includes('aria-haspopup="grid"'));
  assert.ok(QUICK_JUMP_MODAL_HTML.includes('aria-expanded="false"'));
  assert.ok(QUICK_JUMP_MODAL_HTML.includes('role="grid"'));
  assert.equal(QUICK_JUMP_MODAL_HTML.includes('role="listbox"'), false);
  assert.ok(
    QUICK_JUMP_MODAL_HTML.includes(
      '<p id="quick-jump-empty" class="quick-jump-empty" role="status" hidden></p>',
    ),
  );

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
  const emptyEl = createMockNode('p', { id: 'quick-jump-empty' });
  emptyEl.hidden = true;
  modal.append(backdrop, closeBtn, searchInput, clearBtn, resultsEl, emptyEl);
  container.append(modal);
  for (const el of [modal, backdrop, closeBtn, searchInput, clearBtn, resultsEl, emptyEl]) {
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

function createHudHarness(options = {}) {
  const byId = new Map();
  const container = createMockNode('div', { id: 'hud' });
  const modal = createMockNode('div', { id: 'quick-jump-modal' });
  modal.hidden = true;
  const backdrop = createMockNode('div', { id: 'quick-jump-backdrop' });
  const closeBtn = createMockNode('button', { id: 'quick-jump-close' });
  const searchInput = createMockNode('input', { id: 'quick-jump-search' });
  const clearBtn = createMockNode('button', { id: 'quick-jump-search-clear' });
  const resultsEl = createMockNode('div', { id: 'quick-jump-results' });
  const emptyEl = createMockNode('p', { id: 'quick-jump-empty' });
  emptyEl.hidden = true;
  modal.append(backdrop, closeBtn, searchInput, clearBtn, resultsEl, emptyEl);
  container.append(modal);
  for (const el of [modal, backdrop, closeBtn, searchInput, clearBtn, resultsEl, emptyEl]) {
    byId.set(el.id, el);
  }

  let openState = false;
  const ctrl = createHudQuickJumpModal({
    container,
    doc: {
      getElementById: (id) => byId.get(id) ?? null,
      createElement: (tag) => createMockNode(tag),
    },
    isOpen: () => openState,
    onClose: () => {
      openState = false;
      ctrl.close();
    },
    wireFocusTrap: () => {},
    t,
    others: new Map(),
    blockedPeers: new Set(),
    getWayfinding: () => ({ isFollowing: () => false }),
    getRoomSummary: () => ({ rooms: [] }),
    getActiveRoomId: () => 'main',
    formatRoomName: (id) => id,
    districtOf,
    projectVisitorAvailability: () => ({ canJump: true, canFollow: true, quiet: false }),
    isOnline: () => true,
    isQuietMode: () => false,
    closeQuickJump: () => {
      openState = false;
      ctrl.close();
    },
    requestTeleport: () => {},
    ensureDistrictMap: async () => null,
    toggleFollowVisitor: () => {},
    ensureHudRoomSwitcher: async () => null,
    openRoomSwitcherRooms: () => {},
    ...options,
  });

  return {
    ctrl,
    modal,
    searchInput,
    resultsEl,
    open(opts) {
      openState = true;
      ctrl.open(opts);
    },
    close() {
      openState = false;
      ctrl.close();
    },
  };
}

function stripArrivalSpot(spot) {
  const { name: _name, subtitle: _subtitle, action: _action, ...rest } = spot;
  return rest;
}

test('createHudQuickJumpModal enriches all shared/navigation.js spots with localized district subtitles and matches every EN district query', () => {
  const prevLocale = getLocale();
  try {
    setLocale('en');
    assert.ok(navigationSpots.length > 0);
    assert.equal(
      navigationSpots.some((spot) => Boolean(spot.district)),
      false,
      'navigation spots fixture should be un-enriched',
    );

    const h = createHudHarness({ spots: navigationSpots });
    h.open();

    const allItems = h.ctrl.getItems();
    assert.equal(allItems.length, navigationSpots.length);

    const metaNodes = h.resultsEl.findByClass('quick-jump-item-meta');
    assert.equal(metaNodes.length, navigationSpots.length);
    for (let i = 0; i < navigationSpots.length; i += 1) {
      const spot = navigationSpots[i];
      const expectedDistrict = districtOf(spot.x, spot.north, spot.floor);
      const expectedSubtitle = localizeRegion(expectedDistrict, 'en').location || expectedDistrict;
      assert.ok(expectedSubtitle.length > 0);
      assert.equal(allItems[i].subtitle, expectedSubtitle);
      assert.equal(metaNodes[i].textContent, expectedSubtitle);
    }

    // Group expected spot IDs by their localized EN district name
    const expectedByEnDistrict = new Map();
    for (const spot of navigationSpots) {
      const rawDistrict = districtOf(spot.x, spot.north, spot.floor);
      const enDistrict = localizeRegion(rawDistrict, 'en').location || rawDistrict;
      let ids = expectedByEnDistrict.get(enDistrict);
      if (!ids) {
        ids = [];
        expectedByEnDistrict.set(enDistrict, ids);
      }
      ids.push(`spot:${spot.id}`);
    }

    for (const [enDistrict, expectedKeys] of expectedByEnDistrict.entries()) {
      h.ctrl.setQuery(enDistrict);
      const matchedKeys = new Set(h.ctrl.getItems().map((item) => item.key));
      for (const expectedKey of expectedKeys) {
        assert.ok(
          matchedKeys.has(expectedKey),
          `EN district query "${enDistrict}" should match ${expectedKey}`,
        );
      }
    }
  } finally {
    setLocale(prevLocale);
  }
});

test('createHudQuickJumpModal memoizes enriched spots per array reference and re-enriches when hydrated array changes', () => {
  let districtCalls = 0;
  const countingDistrictOf = (x, north, floor) => {
    districtCalls += 1;
    return districtOf(x, north, floor);
  };

  let currentSpots = navigationSpots.slice(0, 3);
  const h = createHudHarness({
    getSpots: () => currentSpots,
    districtOf: countingDistrictOf,
  });

  h.open();
  assert.equal(districtCalls, 3);

  // Repeated keystrokes and refreshes reuse the memoized array
  h.ctrl.setQuery('a');
  h.ctrl.setQuery('b');
  h.ctrl.setQuery('');
  h.ctrl.refresh();
  assert.equal(districtCalls, 3);

  // Replacing the array reference triggers automatic re-enrichment
  currentSpots = navigationSpots.slice(3, 5);
  h.ctrl.refresh();
  assert.equal(districtCalls, 5);
  assert.equal(h.ctrl.getItems().length, 2);
  assert.ok(h.ctrl.getItems().every((item) => item.subtitle.length > 0));

  // Omitting districtOf works gracefully without throwing
  const noDistrictHarness = createHudHarness({
    spots: navigationSpots.slice(0, 2),
    districtOf: undefined,
  });
  noDistrictHarness.open();
  assert.equal(noDistrictHarness.ctrl.getItems().length, 2);
});

test('quick-jump lazily loads all locale data for cross-language search on arrival-stripped spots in EN and KO locales', async () => {
  const prevLocale = getLocale();
  const arrivalSpots = navigationSpots.map(stripArrivalSpot);

  try {
    // Capture ground-truth localized names before resetting locale data
    await loadAllLocaleData();
    const expectedNames = navigationSpots.map((spot) => ({
      id: spot.id,
      enName: localizeSpot(spot, 'en').name,
      koName: localizeSpot(spot, 'ko').name,
    }));

    // 1. EN locale with only EN locale data loaded -> KO queries match after loadAllLocaleData()
    registerLocaleData(null);
    setLocale('en');
    await loadLocaleData('en');
    assert.equal(hasLocaleData('en'), true);
    assert.equal(hasLocaleData('all'), false);

    const enHarness = createHudHarness({ spots: arrivalSpots });
    const koOnlyTarget =
      expectedNames.find(({ id }) => id === 'cafe-plaza-terrace') ?? expectedNames[1];
    enHarness.open({ query: koOnlyTarget.koName });
    // Before inactive KO chunk resolves, cross-language query has no matches
    assert.equal(
      enHarness.ctrl.getItems().some((item) => item.key === `spot:${koOnlyTarget.id}`),
      false,
    );

    // Wait for background loadAllLocaleData() triggered by open() to resolve
    for (let i = 0; i < 50 && !hasLocaleData('all'); i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    await Promise.resolve();
    await Promise.resolve();

    assert.equal(hasLocaleData('all'), true);
    assert.equal(
      enHarness.ctrl.getItems().some((item) => item.key === `spot:${koOnlyTarget.id}`),
      true,
      'open() should refresh results after loadAllLocaleData() resolves',
    );
    for (const { id, koName } of expectedNames) {
      enHarness.ctrl.setQuery(koName);
      assert.equal(
        enHarness.ctrl.getItems().some((item) => item.key === `spot:${id}`),
        true,
        `EN locale should match KO query "${koName}" for spot:${id}`,
      );
    }

    // 2. KO locale with only KO locale data loaded -> EN queries match after loadAllLocaleData()
    registerLocaleData(null);
    setLocale('ko');
    await loadLocaleData('ko');
    assert.equal(hasLocaleData('ko'), true);
    assert.equal(hasLocaleData('all'), false);

    const koHarness = createHudHarness({ spots: arrivalSpots });
    const firstEnQuery = expectedNames[0].enName;
    koHarness.open({ query: firstEnQuery });
    assert.equal(
      koHarness.ctrl.getItems().some((item) => item.key === `spot:${expectedNames[0].id}`),
      false,
    );

    for (let i = 0; i < 50 && !hasLocaleData('all'); i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    await Promise.resolve();
    await Promise.resolve();

    assert.equal(hasLocaleData('all'), true);
    assert.equal(
      koHarness.ctrl.getItems().some((item) => item.key === `spot:${expectedNames[0].id}`),
      true,
      'open() in KO locale should refresh results after loadAllLocaleData() resolves',
    );
    for (const { id, enName } of expectedNames) {
      koHarness.ctrl.setQuery(enName);
      assert.equal(
        koHarness.ctrl.getItems().some((item) => item.key === `spot:${id}`),
        true,
        `KO locale should match EN query "${enName}" for spot:${id}`,
      );
    }
  } finally {
    setLocale(prevLocale);
    await loadAllLocaleData();
  }
});

test('quick-jump preserves active selection on locale load, skips re-render if closed, and ignores rejected loads', async () => {
  const spots = [
    { id: 'spot-a', name: 'Alpha Plaza', district: 'Central Plaza', x: 0, north: 0, floor: 0 },
    { id: 'spot-b', name: 'Beta Plaza', district: 'Central Plaza', x: 1, north: 1, floor: 0 },
  ];

  // 1. Preserves active selection when loadAllLocaleData() resolves while open
  let resolveLoad;
  let allLoaded = false;
  let loadCalls = 0;
  const h1 = createHarness({
    getSpots: () => spots,
    hasLocaleData: () => allLoaded,
    loadAllLocaleData: () => {
      loadCalls += 1;
      return new Promise((resolve) => {
        resolveLoad = () => {
          allLoaded = true;
          resolve();
        };
      });
    },
  });

  h1.open();
  assert.equal(loadCalls, 1);
  // Move active selection to second item before locale load finishes
  h1.modal.dispatch('keydown', { key: 'ArrowDown' });
  assert.equal(h1.ctrl.getActiveIndex(), 1);
  assert.equal(h1.ctrl.getItems()[1].key, 'spot:spot-b');

  // Focus and input while in-flight should not start duplicate loads
  h1.searchInput.dispatch('focus');
  h1.searchInput.value = 'plaza';
  h1.searchInput.dispatch('input');
  assert.equal(loadCalls, 1);
  h1.modal.dispatch('keydown', { key: 'ArrowDown' });
  assert.equal(h1.ctrl.getActiveIndex(), 1);

  resolveLoad();
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(h1.ctrl.getActiveIndex(), 1);
  assert.equal(h1.ctrl.getItems()[1].key, 'spot:spot-b');

  // 2. Closing modal before loadAllLocaleData() resolves skips trailing re-render
  let resolveClosedLoad;
  let getSpotsCalls = 0;
  const h2 = createHarness({
    getSpots: () => {
      getSpotsCalls += 1;
      return spots;
    },
    hasLocaleData: () => false,
    loadAllLocaleData: () =>
      new Promise((resolve) => {
        resolveClosedLoad = resolve;
      }),
  });

  h2.open();
  const callsBeforeClose = getSpotsCalls;
  h2.modal.dispatch('keydown', { key: 'Escape' });
  resolveClosedLoad();
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(getSpotsCalls, callsBeforeClose, 'should not re-render after modal is closed');

  // 3. Rejected loadAllLocaleData() is caught silently and retried on focus
  let rejectCalls = 0;
  const h3 = createHarness({
    getSpots: () => spots,
    hasLocaleData: () => false,
    loadAllLocaleData: () => {
      rejectCalls += 1;
      return Promise.reject(new Error('offline'));
    },
  });

  h3.open();
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(rejectCalls, 1);
  assert.equal(h3.ctrl.getItems().length, 2);

  h3.searchInput.dispatch('focus');
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(rejectCalls, 2);
});

test('hud-shell renders #quick-jump-trigger beside #location and hud-session wires triggers and saved room getters', () => {
  const hudShellSrc = readFileSync(new URL('../src/hud-shell.js', import.meta.url), 'utf8');
  const hudSessionSrc = readFileSync(new URL('../src/hud-session.js', import.meta.url), 'utf8');
  const modalCssSrc = readFileSync(new URL('../src/quick-jump-modal.css', import.meta.url), 'utf8');

  assert.match(hudShellSrc, /id="quick-jump-trigger"[\s\S]*?#icon-search/);
  assert.match(
    hudShellSrc,
    /class="hud-location-row"[\s\S]*?id="location"[\s\S]*?id="quick-jump-trigger"/,
  );
  assert.match(hudSessionSrc, /const quickJumpTrigger = get\('quick-jump-trigger'\);/);
  assert.match(hudSessionSrc, /getSyncTriggers:\s*\(\)\s*=>\s*\[quickJumpTrigger\]/);
  assert.match(hudSessionSrc, /getLoaderTriggers:\s*\(\)\s*=>\s*\[quickJumpTrigger\]/);
  assert.match(hudSessionSrc, /getSavedRooms:\s*\(\)\s*=>/);
  assert.match(hudSessionSrc, /getLocalOccupancy:\s*\(\)\s*=>/);
  assert.match(hudSessionSrc, /getRoomSettings:\s*\(\)\s*=>\s*roomSettings/);
  assert.match(hudSessionSrc, /quickJumpTrigger\?\.addEventListener\('click'/);

  assert.ok(QUICK_JUMP_MODAL_HTML.includes('data-i18n="quickJump.footerHint"'));
  assert.ok(QUICK_JUMP_MODAL_HTML.includes('data-i18n="quickJump.footerHintTouch"'));
  assert.match(modalCssSrc, /@media\s*\(max-width:\s*720px\),\s*\(pointer:\s*coarse\)/);
  assert.match(modalCssSrc, /\.quick-jump-footer-touch\s*\{[\s\S]*?display:\s*block/);
});

test('createHudQuickJumpModal merges saved rooms with Starred, Recent, and Idle badges, deduplicates public Rooms, and filters both sections', async () => {
  const switchedRooms = [];
  const switcherFallbacks = [];
  const h = createHudHarness({
    spots: [
      { id: 'plaza', name: 'Central Plaza', district: 'Central Plaza', x: 0, north: 0, floor: 0 },
    ],
    getRoomSummary: () => ({
      capacityPerRoom: 24,
      rooms: [
        { id: 'main', players: 2, capacity: 24 },
        { id: 'midnight-plaza', players: 3, capacity: 24, topic: 'Acoustic' },
        { id: 'public-hall', players: 4, capacity: 24 },
      ],
    }),
    getActiveRoomId: () => 'main',
    getSavedRooms: () => ({
      favoriteRooms: ['cozy-hearth', 'locked-lounge'],
      recentRooms: ['midnight-plaza', 'cozy-hearth'],
    }),
    getLocalOccupancy: () => ({ players: 2, occupantPreview: ['Ada', 'Leo'] }),
    getRoomSettings: () => ({ locked: false, hasPasscode: false, unlisted: false }),
    formatRoomName: (id) =>
      ({
        main: 'Main District',
        'cozy-hearth': 'Cozy Hearth',
        'locked-lounge': 'Locked Lounge',
        'midnight-plaza': 'Midnight Plaza',
        'public-hall': 'Public Hall',
      })[id] ?? id,
    ensureHudRoomSwitcher: async () => ({
      switchRoom: (id) => {
        if (id === 'locked-lounge') return false;
        switchedRooms.push(id);
        return true;
      },
    }),
    openRoomSwitcherRooms: (id) => switcherFallbacks.push(id),
  });

  h.open();
  const items = h.ctrl.getItems();
  const keys = items.map((item) => item.key);

  // Saved rooms appear first (starred before recent), deduplicated from public rooms
  assert.deepEqual(keys.slice(0, 3), [
    'room:cozy-hearth',
    'room:locked-lounge',
    'room:midnight-plaza',
  ]);
  assert.equal(keys.filter((k) => k === 'room:midnight-plaza').length, 1);
  assert.equal(keys.filter((k) => k === 'room:cozy-hearth').length, 1);
  assert.ok(keys.includes('room:public-hall'));
  assert.ok(keys.includes('room:main'));

  // Starred idle room carries Starred + Idle badges
  assert.deepEqual(
    items[0].badges.map((b) => b.text),
    [t('quickJump.roomStarred'), t('quickJump.roomIdle')],
  );
  // Live recent room carries Recent badge (not Idle)
  assert.deepEqual(
    items[2].badges.map((b) => b.text),
    [t('quickJump.roomRecent')],
  );

  // Search filters across both Saved Rooms and public Rooms
  h.ctrl.setQuery('hearth');
  assert.deepEqual(
    h.ctrl.getItems().map((item) => item.key),
    ['room:cozy-hearth'],
  );

  h.ctrl.setQuery('public');
  assert.deepEqual(
    h.ctrl.getItems().map((item) => item.key),
    ['room:public-hall'],
  );

  // Switching into idle saved room calls switchRoom; fallback opens Room Switcher
  h.ctrl.setQuery('');
  h.ctrl.getItems()[0].onPrimary();
  h.ctrl.getItems()[1].onPrimary();
  await Promise.resolve();
  assert.deepEqual(switchedRooms, ['cozy-hearth']);
  assert.deepEqual(switcherFallbacks, ['locked-lounge']);
});

test('quick-jump localized touch footer and saved room strings exist in EN and KO locales', async () => {
  const prevLocale = getLocale();
  try {
    await loadAllLocaleData();
    for (const locale of ['en', 'ko']) {
      setLocale(locale);
      for (const key of [
        'quickJump.openAria',
        'quickJump.openTitle',
        'quickJump.footerHint',
        'quickJump.footerHintTouch',
        'quickJump.sectionSavedRooms',
        'quickJump.roomStarred',
        'quickJump.roomRecent',
        'quickJump.roomIdle',
      ]) {
        const value = t(key);
        assert.notEqual(value, key, `missing ${locale} translation for ${key}`);
        assert.ok(value.trim().length > 0, `empty ${locale} translation for ${key}`);
      }
    }
  } finally {
    setLocale(prevLocale);
  }
});

test('quick-jump renders combobox grid roles, dynamic aria-expanded, visible-text primary names, and sr-only disabled reason', () => {
  let online = false;
  const h = createHarness({
    getSpots: () => [
      {
        id: 'plaza',
        name: 'Marigold Fountain',
        district: 'Central Plaza',
        x: 0,
        north: 0,
        floor: 0,
      },
    ],
    getRooms: () => [
      { id: 'music-hall', name: 'Music Hall', players: 2, capacity: 24, isCurrent: false },
    ],
    isOnline: () => online,
    onSetSpotWaypoint: () => {},
  });

  h.open();
  assert.equal(h.searchInput.getAttribute('aria-expanded'), 'true');
  assert.equal(h.resultsEl.hidden, false);
  assert.equal(h.emptyEl.hidden, true);

  // Rowgroups, rowheaders, rows, and gridcells
  const groups = h.resultsEl.findByClass('quick-jump-group');
  assert.equal(groups.length, 2);
  for (const group of groups) {
    assert.equal(group.getAttribute('role'), 'rowgroup');
    const headerRow = group.childNodes[0];
    assert.equal(headerRow.getAttribute('role'), 'row');
    const rowHeader = headerRow.childNodes[0];
    assert.equal(rowHeader.getAttribute('role'), 'rowheader');
    assert.equal(rowHeader.getAttribute('aria-colspan'), '2');
  }

  const rows = h.resultsEl.findByClass('quick-jump-row');
  assert.equal(rows.length, 2);
  assert.equal(rows[0].getAttribute('role'), 'row');
  assert.equal(rows[0].childNodes.length, 2);
  assert.equal(rows[0].childNodes[0].getAttribute('role'), 'gridcell');
  assert.equal(rows[0].childNodes[0].getAttribute('aria-colspan'), null);
  assert.equal(rows[0].childNodes[1].getAttribute('role'), 'gridcell');

  // Room row has no secondary action, so primary gridcell spans 2 columns
  assert.equal(rows[1].getAttribute('role'), 'row');
  assert.equal(rows[1].childNodes.length, 1);
  assert.equal(rows[1].childNodes[0].getAttribute('role'), 'gridcell');
  assert.equal(rows[1].childNodes[0].getAttribute('aria-colspan'), '2');

  // Primary buttons must not override visible text with aria-label (SC 2.5.3)
  const primaryBtns = h.resultsEl.findByClass('quick-jump-primary-btn');
  assert.equal(primaryBtns.length, 2);
  for (const btn of primaryBtns) {
    assert.equal(btn.getAttribute('aria-label'), null);
  }

  // Disabled primary button appends .sr-only unavailable reason
  assert.equal(primaryBtns[0].disabled, true);
  const srOnlyNodes = primaryBtns[0].findByClass('sr-only');
  assert.equal(srOnlyNodes.length, 1);
  assert.ok(srOnlyNodes[0].textContent.includes(t('quickJump.offlineUnavailable')));

  // Online removes .sr-only disabled reason
  online = true;
  h.ctrl.refresh();
  const refreshedPrimaryBtns = h.resultsEl.findByClass('quick-jump-primary-btn');
  assert.equal(refreshedPrimaryBtns[0].disabled, false);
  assert.equal(refreshedPrimaryBtns[0].findByClass('sr-only').length, 0);

  // Empty search hides grid, shows sibling status, sets aria-expanded="false", and clears activedescendant
  h.searchInput.value = 'no-such-match-xyz';
  h.searchInput.dispatch('input');
  assert.equal(h.resultsEl.hidden, true);
  assert.equal(h.emptyEl.hidden, false);
  assert.equal(h.emptyEl.textContent, t('quickJump.emptySearch'));
  assert.equal(h.searchInput.getAttribute('aria-expanded'), 'false');
  assert.equal(h.searchInput.getAttribute('aria-activedescendant'), null);

  // Restoring results shows grid and sets aria-expanded="true"
  h.searchInput.value = '';
  h.searchInput.dispatch('input');
  assert.equal(h.resultsEl.hidden, false);
  assert.equal(h.emptyEl.hidden, true);
  assert.equal(h.searchInput.getAttribute('aria-expanded'), 'true');

  // Closing sets aria-expanded="false"
  h.ctrl.close();
  assert.equal(h.searchInput.getAttribute('aria-expanded'), 'false');
});

test('quick-jump applies roving tabindex, syncs active row on button focus, and lets Tab+Enter activate focused buttons natively', () => {
  const warped = [];
  const waypoints = [];
  const h = createHarness({
    getSpots: () => [
      { id: 'spot-1', name: 'First Spot', district: 'Central Plaza', x: 0, north: 0, floor: 0 },
      { id: 'spot-2', name: 'Second Spot', district: 'Central Plaza', x: 1, north: 1, floor: 0 },
    ],
    getRooms: () => [{ id: 'main', name: 'Main Plaza', players: 1, capacity: 24, isCurrent: true }],
    onWarpSpot: (spot) => warped.push(spot.id),
    onSetSpotWaypoint: (spot) => waypoints.push(spot.id),
  });

  h.open();
  const primaryBtns = h.resultsEl.findByClass('quick-jump-primary-btn');
  const secondaryBtns = h.resultsEl.findByClass('quick-jump-secondary-btn');
  assert.equal(primaryBtns.length, 3);
  assert.equal(secondaryBtns.length, 2);

  // Initially row 0 is active: its buttons have tabindex="0", all others "-1"
  assert.equal(primaryBtns[0].getAttribute('tabindex'), '0');
  assert.equal(secondaryBtns[0].getAttribute('tabindex'), '0');
  assert.equal(primaryBtns[1].getAttribute('tabindex'), '-1');
  assert.equal(secondaryBtns[1].getAttribute('tabindex'), '-1');
  assert.equal(primaryBtns[2].getAttribute('tabindex'), '-1');

  // ArrowDown moves roving tabindex to row 1
  h.modal.dispatch('keydown', { key: 'ArrowDown' });
  assert.equal(primaryBtns[0].getAttribute('tabindex'), '-1');
  assert.equal(secondaryBtns[0].getAttribute('tabindex'), '-1');
  assert.equal(primaryBtns[1].getAttribute('tabindex'), '0');
  assert.equal(secondaryBtns[1].getAttribute('tabindex'), '0');

  // ArrowDown to row 2 (current room with disabled primary button) keeps disabled button tabindex="-1"
  h.modal.dispatch('keydown', { key: 'ArrowDown' });
  assert.equal(primaryBtns[2].disabled, true);
  assert.equal(primaryBtns[2].getAttribute('tabindex'), '-1');

  // Focusing row 0 primary button syncs activeIndex and aria-activedescendant
  primaryBtns[0].dispatch('focus');
  assert.equal(h.ctrl.getActiveIndex(), 0);
  assert.equal(h.searchInput.getAttribute('aria-activedescendant'), 'quick-jump-opt-0');
  assert.equal(primaryBtns[0].getAttribute('tabindex'), '0');
  assert.equal(primaryBtns[1].getAttribute('tabindex'), '-1');

  // Focusing row 1 secondary button syncs activeIndex to 1
  secondaryBtns[1].dispatch('focus');
  assert.equal(h.ctrl.getActiveIndex(), 1);
  assert.equal(h.searchInput.getAttribute('aria-activedescendant'), 'quick-jump-opt-1');

  // Enter on a focused primary or secondary button is NOT intercepted by handleKeyDown
  const primaryEnterEvent = h.modal.dispatch('keydown', { key: 'Enter', target: primaryBtns[0] });
  assert.equal(primaryEnterEvent.defaultPrevented, false);
  assert.deepEqual(warped, []);

  const secondaryEnterEvent = h.modal.dispatch('keydown', {
    key: 'Enter',
    target: secondaryBtns[1],
  });
  assert.equal(secondaryEnterEvent.defaultPrevented, false);
  assert.deepEqual(warped, []);

  // Enter inside search input still activates activeIndex (row 1)
  const searchEnterEvent = h.modal.dispatch('keydown', { key: 'Enter', target: h.searchInput });
  assert.equal(searchEnterEvent.defaultPrevented, true);
  assert.deepEqual(warped, ['spot-2']);
});

test('quick-jump moves DOM focus with keyboard roving from primary and secondary buttons while keeping searchInput combobox focus intact', () => {
  const warped = [];
  const waypoints = [];
  const switchedRooms = [];
  const h = createHarness({
    getSpots: () => [
      { id: 'spot-1', name: 'First Spot', district: 'Central Plaza', x: 0, north: 0, floor: 0 },
      { id: 'spot-2', name: 'Second Spot', district: 'Central Plaza', x: 1, north: 1, floor: 0 },
    ],
    getRooms: () => [
      { id: 'studio', name: 'Studio Room', players: 2, capacity: 24, isCurrent: false },
      { id: 'main', name: 'Main Plaza', players: 1, capacity: 24, isCurrent: true },
    ],
    onWarpSpot: (spot) => warped.push(spot.id),
    onSetSpotWaypoint: (spot) => waypoints.push(spot.id),
    onSelectRoom: (room) => switchedRooms.push(room.id),
  });

  h.open();
  const rows = h.resultsEl.findByClass('quick-jump-row');
  const primaryBtns = h.resultsEl.findByClass('quick-jump-primary-btn');
  const secondaryBtns = h.resultsEl.findByClass('quick-jump-secondary-btn');
  assert.equal(rows.length, 4);
  assert.equal(primaryBtns.length, 4);
  assert.equal(secondaryBtns.length, 2);

  // Initially searchInput holds focus; ArrowDown/ArrowUp/End/Home keep focus on searchInput
  assert.equal(h.doc.activeElement, h.searchInput);
  h.modal.dispatch('keydown', { key: 'ArrowDown', target: h.searchInput });
  assert.equal(h.ctrl.getActiveIndex(), 1);
  assert.equal(h.doc.activeElement, h.searchInput);
  h.modal.dispatch('keydown', { key: 'End', target: h.searchInput });
  assert.equal(h.ctrl.getActiveIndex(), 3);
  assert.equal(h.doc.activeElement, h.searchInput);
  h.modal.dispatch('keydown', { key: 'Home', target: h.searchInput });
  assert.equal(h.ctrl.getActiveIndex(), 0);
  assert.equal(h.doc.activeElement, h.searchInput);

  // Focus row 0 primary button; ArrowDown, End, ArrowUp, Home move DOM focus to the active row's primary button
  primaryBtns[0].focus();
  primaryBtns[0].dispatch('focus');
  assert.equal(h.doc.activeElement, primaryBtns[0]);

  h.modal.dispatch('keydown', { key: 'ArrowDown', target: primaryBtns[0] });
  assert.equal(h.ctrl.getActiveIndex(), 1);
  assert.equal(h.doc.activeElement, primaryBtns[1]);
  assert.equal(primaryBtns[1].getAttribute('tabindex'), '0');
  assert.equal(primaryBtns[0].getAttribute('tabindex'), '-1');

  // Pressing Enter on the newly focused button lets native button click run on row 1 (not row 0)
  const enterOnRow1 = h.modal.dispatch('keydown', { key: 'Enter', target: h.doc.activeElement });
  assert.equal(enterOnRow1.defaultPrevented, false);
  h.doc.activeElement.dispatch('click');
  assert.deepEqual(warped, ['spot-2']);

  // ArrowDown to row 2 (enabled room primary button) moves focus to primaryBtns[2]
  h.modal.dispatch('keydown', { key: 'ArrowDown', target: primaryBtns[1] });
  assert.equal(h.ctrl.getActiveIndex(), 2);
  assert.equal(h.doc.activeElement, primaryBtns[2]);

  // ArrowUp returns focus to row 1 primary button
  h.modal.dispatch('keydown', { key: 'ArrowUp', target: primaryBtns[2] });
  assert.equal(h.ctrl.getActiveIndex(), 1);
  assert.equal(h.doc.activeElement, primaryBtns[1]);

  // Home moves focus to row 0 primary button
  h.modal.dispatch('keydown', { key: 'Home', target: primaryBtns[1] });
  assert.equal(h.ctrl.getActiveIndex(), 0);
  assert.equal(h.doc.activeElement, primaryBtns[0]);

  // Pointer hover must NOT steal focus from row 0 primary button
  rows[2].dispatch('pointerenter');
  assert.equal(h.ctrl.getActiveIndex(), 2);
  assert.equal(h.doc.activeElement, primaryBtns[0]);

  // Re-sync to row 0 secondary button; ArrowDown preserves secondary column on row 1
  secondaryBtns[0].focus();
  secondaryBtns[0].dispatch('focus');
  assert.equal(h.ctrl.getActiveIndex(), 0);
  assert.equal(h.doc.activeElement, secondaryBtns[0]);

  h.modal.dispatch('keydown', { key: 'ArrowDown', target: secondaryBtns[0] });
  assert.equal(h.ctrl.getActiveIndex(), 1);
  assert.equal(h.doc.activeElement, secondaryBtns[1]);

  // Pressing Enter on focused secondary button activates row 1 waypoint natively
  const enterOnSec1 = h.modal.dispatch('keydown', { key: 'Enter', target: h.doc.activeElement });
  assert.equal(enterOnSec1.defaultPrevented, false);
  h.doc.activeElement.dispatch('click');
  assert.deepEqual(waypoints, ['spot-2']);

  // ArrowDown from secondaryBtn on row 1 to row 2 (room with no secondaryBtn) falls back to row 2's enabled primaryBtn
  h.modal.dispatch('keydown', { key: 'ArrowDown', target: secondaryBtns[1] });
  assert.equal(h.ctrl.getActiveIndex(), 2);
  assert.equal(h.doc.activeElement, primaryBtns[2]);
  h.doc.activeElement.dispatch('click');
  assert.deepEqual(switchedRooms, ['studio']);

  // End to row 3 (current room with disabled primaryBtn and no secondaryBtn) falls back to searchInput
  h.modal.dispatch('keydown', { key: 'End', target: primaryBtns[2] });
  assert.equal(h.ctrl.getActiveIndex(), 3);
  assert.equal(primaryBtns[3].disabled, true);
  assert.equal(h.doc.activeElement, h.searchInput);
});

test('quick-jump roving focus falls back across disabled primary and secondary buttons appropriately', () => {
  const h = createHarness({
    isOnline: () => false,
    getSpots: () => [
      { id: 'spot-1', name: 'First Spot', district: 'Central Plaza', x: 0, north: 0, floor: 0 },
    ],
    getRooms: () => [
      { id: 'studio', name: 'Studio Room', players: 2, capacity: 24, isCurrent: false },
      { id: 'main', name: 'Main Plaza', players: 1, capacity: 24, isCurrent: true },
    ],
    onSetSpotWaypoint: () => {},
  });

  h.open();
  const primaryBtns = h.resultsEl.findByClass('quick-jump-primary-btn');
  const secondaryBtns = h.resultsEl.findByClass('quick-jump-secondary-btn');
  // Row 0: offline landmark (primary disabled, secondary enabled)
  // Row 1: Studio Room (primary enabled, no secondary)
  // Row 2: Main Plaza (primary disabled, no secondary)
  assert.equal(primaryBtns[0].disabled, true);
  assert.equal(secondaryBtns[0].disabled, false);
  assert.equal(primaryBtns[1].disabled, false);
  assert.equal(primaryBtns[2].disabled, true);

  // Focus row 1 primary button, then ArrowUp to row 0 (disabled primary, enabled secondary) -> focuses secondaryBtn[0]
  primaryBtns[1].focus();
  primaryBtns[1].dispatch('focus');
  assert.equal(h.doc.activeElement, primaryBtns[1]);

  h.modal.dispatch('keydown', { key: 'ArrowUp', target: primaryBtns[1] });
  assert.equal(h.ctrl.getActiveIndex(), 0);
  assert.equal(h.doc.activeElement, secondaryBtns[0]);

  // ArrowUp wraps to row 2 (all buttons disabled) -> falls back to searchInput
  h.modal.dispatch('keydown', { key: 'ArrowUp', target: secondaryBtns[0] });
  assert.equal(h.ctrl.getActiveIndex(), 2);
  assert.equal(h.doc.activeElement, h.searchInput);
});

test('quick-jump announces debounced search status, clears on Escape/button, and cancels pending timers on close', () => {
  const scheduled = [];
  const clearedIds = [];
  let nextTimerId = 1;

  const h = createHarness({
    getSpots: () => [
      {
        id: 'spot-1',
        name: 'Marigold Fountain',
        district: 'Central Plaza',
        x: 0,
        north: 0,
        floor: 0,
      },
      { id: 'spot-2', name: 'Marigold Cafe', district: 'Market Quarter', x: 1, north: 1, floor: 0 },
    ],
    setTimer: (fn, ms) => {
      const id = nextTimerId;
      nextTimerId += 1;
      scheduled.push({ id, fn, ms, canceled: false });
      return id;
    },
    clearTimer: (id) => {
      clearedIds.push(id);
      const entry = scheduled.find((item) => item.id === id);
      if (entry) entry.canceled = true;
    },
  });

  h.open();
  assert.equal(h.announcements.length, 0);

  // Plural search results announced after debounce
  h.searchInput.value = 'marigold';
  h.searchInput.dispatch('input');
  assert.equal(h.announcements.length, 0);
  assert.equal(scheduled.length, 1);
  scheduled[0].fn();
  assert.equal(h.announcements.length, 1);
  assert.equal(h.announcements[0].msg, t('quickJump.searchResultsPlural', { count: 2 }));
  assert.equal(h.announcements[0].opts.dedupeKey, 'quick-jump-search');

  // Singular search result announced after debounce
  h.searchInput.value = 'fountain';
  h.searchInput.dispatch('input');
  scheduled.at(-1).fn();
  assert.equal(h.announcements.at(-1).msg, t('quickJump.searchResultsSingular'));

  // Empty search result announced after debounce
  h.searchInput.value = 'zzz-missing';
  h.searchInput.dispatch('input');
  scheduled.at(-1).fn();
  assert.equal(h.announcements.at(-1).msg, t('quickJump.emptySearch'));

  // Clear button announces cleared count immediately and focuses search input
  const focusBeforeClear = h.searchInput.focusCalls;
  h.clearBtn.dispatch('click');
  assert.equal(h.searchInput.value, '');
  assert.equal(h.clearBtn.hidden, true);
  assert.equal(h.searchInput.focusCalls, focusBeforeClear + 1);
  assert.equal(h.announcements.at(-1).msg, t('quickJump.searchClearedPlural', { count: 2 }));

  // Escape on non-empty search input clears query and stops propagation
  h.searchInput.value = 'cafe';
  h.searchInput.dispatch('input');
  let stopped = false;
  const escEvent = h.searchInput.dispatch('keydown', {
    key: 'Escape',
    stopPropagation() {
      stopped = true;
    },
  });
  assert.equal(escEvent.defaultPrevented, true);
  assert.equal(stopped, true);
  assert.equal(h.searchInput.value, '');
  assert.equal(h.announcements.at(-1).msg, t('quickJump.searchClearedPlural', { count: 2 }));

  // Closing cancels any pending debounced search announcement
  h.searchInput.value = 'fountain';
  h.searchInput.dispatch('input');
  const pendingTimer = scheduled.at(-1);
  assert.equal(pendingTimer.canceled, false);
  h.ctrl.close();
  assert.equal(pendingTimer.canceled, true);
  assert.ok(clearedIds.includes(pendingTimer.id));
});

test('quick-jump renders pinned Home Landmark row with Go Home and Clear, plus Home badge and Set Home on landmarks', () => {
  const spots = [
    {
      id: 'plaza-fountain',
      name: 'Marigold Fountain',
      district: 'Plaza de los Recuerdos',
      x: 4,
      north: 6,
      floor: 0,
    },
    {
      id: 'cafe-marigold',
      name: 'Café Marigold',
      district: 'South Quarter',
      x: 12,
      north: -8,
      floor: 0,
    },
  ];
  let homeSpotId = null;
  let online = true;
  const warped = [];
  const waypoints = [];
  const setHomeCalls = [];

  const h = createHarness({
    getSpots: () => spots,
    getHomeSpotId: () => homeSpotId,
    isOnline: () => online,
    onWarpSpot: (spot) => warped.push(spot.id),
    onSetSpotWaypoint: (spot) => waypoints.push(spot.id),
    onSetHomeSpot: (nextId) => {
      setHomeCalls.push(nextId);
      homeSpotId = nextId;
    },
  });

  h.open();
  // Initially no home-landmark section, both landmarks have Set Home quiet buttons
  assert.equal(
    h.ctrl.getItems().some((item) => item.kind === 'home-landmark'),
    false,
  );
  let quietBtns = h.resultsEl.findByClass('quick-jump-quiet-btn');
  assert.equal(quietBtns.length, 2);
  assert.equal(quietBtns[0].dataset.quickJumpAction, 'set-home');
  assert.equal(quietBtns[0].textContent, t('quickJump.actionSetHome'));

  // Set Home aria-label must start with the exact visible label in both EN and KO (WCAG 2.5.3)
  const prevLocale = getLocale();
  try {
    for (const locale of ['en', 'ko']) {
      setLocale(locale);
      h.ctrl.refresh();
      const localizedQuietBtns = h.resultsEl.findByClass('quick-jump-quiet-btn');
      const expectedPrefix = t('quickJump.actionSetHome');
      assert.ok(localizedQuietBtns.length > 0);
      for (const btn of localizedQuietBtns) {
        const ariaLabel = btn.getAttribute('aria-label');
        assert.equal(btn.textContent, expectedPrefix);
        assert.ok(
          ariaLabel?.startsWith(expectedPrefix),
          `Expected ${locale} Set Home aria-label "${ariaLabel}" to start with "${expectedPrefix}"`,
        );
      }
    }
  } finally {
    setLocale(prevLocale);
  }
  h.ctrl.refresh();
  quietBtns = h.resultsEl.findByClass('quick-jump-quiet-btn');

  // Click Set Home on the second landmark while focused on the button
  quietBtns[1].focus();
  quietBtns[1].dispatch('click');
  assert.deepEqual(setHomeCalls, ['cafe-marigold']);
  assert.equal(homeSpotId, 'cafe-marigold');
  const expectedPreservedIndex = h.ctrl
    .getItems()
    .findIndex((item) => item.key === 'spot:cafe-marigold');
  assert.ok(expectedPreservedIndex >= 0);
  assert.equal(
    h.doc.activeElement,
    h.resultsEl.findByClass('quick-jump-primary-btn')[expectedPreservedIndex],
  );

  // Pinned Home Landmark row now appears first at index 0
  const itemsAfterSet = h.ctrl.getItems();
  assert.equal(itemsAfterSet[0].kind, 'home-landmark');
  assert.equal(itemsAfterSet[0].key, 'home-spot:cafe-marigold');
  assert.equal(itemsAfterSet[0].primaryLabel, t('quickJump.actionGoHome'));
  assert.equal(itemsAfterSet[0].subtitle, t('quickJump.homeSpawnHint'));

  // The designated landmark row displays the Home badge and omits Set Home
  const cafeLandmarkItem = itemsAfterSet.find((item) => item.key === 'spot:cafe-marigold');
  assert.ok(cafeLandmarkItem);
  assert.equal(cafeLandmarkItem.badges.length, 1);
  assert.equal(cafeLandmarkItem.badges[0].text, t('quickJump.homeBadge'));
  assert.equal(
    cafeLandmarkItem.secondaryActions.some((action) => action.actionKind === 'set-home'),
    false,
  );

  // Clicking Go Home on the pinned row warps via onWarpSpot (reusing spot teleport)
  const primaryBtns = h.resultsEl.findByClass('quick-jump-primary-btn');
  primaryBtns[0].dispatch('click');
  assert.deepEqual(warped, ['cafe-marigold']);

  // Offline disables Go Home on the pinned row
  online = false;
  h.ctrl.refresh();
  assert.equal(h.resultsEl.findByClass('quick-jump-primary-btn')[0].disabled, true);
  online = true;
  h.ctrl.refresh();

  // Clicking Clear removes the pinned Home Landmark row and restores focus safely
  quietBtns = h.resultsEl.findByClass('quick-jump-quiet-btn');
  const clearHomeBtn = quietBtns.find((btn) => btn.dataset.quickJumpAction === 'clear-home');
  assert.ok(clearHomeBtn);
  clearHomeBtn.dispatch('click');
  assert.equal(homeSpotId, null);
  assert.equal(
    h.ctrl.getItems().some((item) => item.kind === 'home-landmark'),
    false,
  );
  assert.equal(h.doc.activeElement, h.resultsEl.findByClass('quick-jump-primary-btn')[0]);
});

test('Quick Jump restores focus on Set Home with synchronous refresh() and preserves non-results focus', () => {
  let spots = [
    {
      id: 'marigold-bridge',
      name: 'Marigold Bridge',
      district: 'Arrival Promenade',
      x: 0,
      north: 0,
      floor: 0,
    },
    {
      id: 'cafe-marigold',
      name: 'Café Marigold',
      district: 'South Quarter',
      x: 12,
      north: -8,
      floor: 0,
    },
  ];
  let homeSpotId = null;
  let h = null;

  h = createHarness({
    getSpots: () => spots,
    getHomeSpotId: () => homeSpotId,
    onSetHomeSpot: (nextId) => {
      homeSpotId = nextId;
      // Mirrors src/hud-session.js:setHomeSpotId calling quickJumpModal.getInstance()?.refresh?.()
      h.ctrl.refresh();
    },
  });

  h.open();
  const quietBtns = h.resultsEl.findByClass('quick-jump-quiet-btn');
  assert.equal(quietBtns.length, 2);

  // Focusing Set Home and activating it must keep focus on the preserved landmark row button, not doc.body
  quietBtns[1].focus();
  assert.equal(h.doc.activeElement, quietBtns[1]);
  quietBtns[1].dispatch('click');

  assert.equal(homeSpotId, 'cafe-marigold');
  const preservedIndex = h.ctrl.getItems().findIndex((item) => item.key === 'spot:cafe-marigold');
  assert.ok(preservedIndex >= 0);
  const preservedPrimaryBtn = h.resultsEl.findByClass('quick-jump-primary-btn')[preservedIndex];
  assert.equal(h.doc.activeElement, preservedPrimaryBtn);
  assert.notEqual(h.doc.activeElement, h.doc.body);

  // Background refresh() while a row button is focused keeps focus on the rebuilt row button
  h.ctrl.refresh();
  const refreshedPrimaryBtn = h.resultsEl.findByClass('quick-jump-primary-btn')[preservedIndex];
  assert.equal(h.doc.activeElement, refreshedPrimaryBtn);
  assert.notEqual(h.doc.activeElement, h.doc.body);

  // Background refresh() while searchInput is focused must NOT steal focus from searchInput
  h.searchInput.focus();
  assert.equal(h.doc.activeElement, h.searchInput);
  h.ctrl.refresh();
  assert.equal(h.doc.activeElement, h.searchInput);

  // Background refresh() while closeBtn is focused must NOT steal focus from closeBtn
  h.closeBtn.focus();
  assert.equal(h.doc.activeElement, h.closeBtn);
  h.ctrl.refresh();
  assert.equal(h.doc.activeElement, h.closeBtn);

  // Refreshing to an empty results list while a row button had focus falls back to searchInput
  h.resultsEl.findByClass('quick-jump-primary-btn')[0].focus();
  spots = [];
  homeSpotId = null;
  h.ctrl.refresh();
  assert.equal(h.ctrl.getItems().length, 0);
  assert.equal(h.doc.activeElement, h.searchInput);
});
