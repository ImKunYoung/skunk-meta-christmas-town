import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { allTransitPlatforms, events, spots, transit } from '../shared/navigation.js';
import { projectVisitorAvailability } from '../shared/presence.js';
import { createDistrictMap } from '../src/district-map.js';
import { MESSAGES, setLocale, t } from '../src/i18n.js';
import { buildMapGeometry } from '../src/map-geometry.js';

function createMockElement(tagName, { id = '', ns = null } = {}) {
  const attrs = new Map();
  const listeners = new Map();
  const classes = new Set();
  const styles = new Map();

  function syncClassAttr() {
    if (classes.size === 0) attrs.delete('class');
    else attrs.set('class', Array.from(classes).join(' '));
  }

  const el = {
    tagName: ns ? tagName : tagName.toUpperCase(),
    namespaceURI: ns,
    id,
    hidden: false,
    disabled: false,
    checked: false,
    value: '',
    type: '',
    textContent: '',
    inert: false,
    dataset: {},
    parentElement: null,
    children: [],
    get childNodes() {
      return el.children;
    },
    classList: {
      add(...tokens) {
        for (const token of tokens) {
          for (const part of String(token).split(/\s+/).filter(Boolean)) classes.add(part);
        }
        syncClassAttr();
      },
      remove(...tokens) {
        for (const token of tokens) classes.delete(token);
        syncClassAttr();
      },
      toggle(token, force) {
        const shouldAdd = force === undefined ? !classes.has(token) : Boolean(force);
        if (shouldAdd) classes.add(token);
        else classes.delete(token);
        syncClassAttr();
        return shouldAdd;
      },
      contains(token) {
        return classes.has(token);
      },
    },
    style: {
      width: '',
      setProperty(name, value) {
        styles.set(name, String(value));
      },
      getPropertyValue(name) {
        return styles.get(name) ?? '';
      },
      removeProperty(name) {
        styles.delete(name);
      },
    },
    get className() {
      return Array.from(classes).join(' ');
    },
    set className(value) {
      classes.clear();
      for (const part of String(value || '')
        .split(/\s+/)
        .filter(Boolean)) {
        classes.add(part);
      }
      syncClassAttr();
    },
    setAttribute(name, value) {
      const str = String(value);
      attrs.set(name, str);
      if (name === 'class') {
        classes.clear();
        for (const part of str.split(/\s+/).filter(Boolean)) classes.add(part);
      } else if (name.startsWith('data-')) {
        const key = name.slice(5).replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
        el.dataset[key] = str;
      } else if (name === 'disabled') {
        el.disabled = true;
      }
    },
    getAttribute(name) {
      return attrs.has(name) ? attrs.get(name) : null;
    },
    removeAttribute(name) {
      attrs.delete(name);
      if (name === 'class') classes.clear();
      else if (name === 'disabled') el.disabled = false;
    },
    hasAttribute(name) {
      if (name === 'disabled') return el.disabled || attrs.has('disabled');
      return attrs.has(name);
    },
    append(...nodes) {
      for (const node of nodes) {
        if (node.parentElement) node.remove();
        node.parentElement = el;
        el.children.push(node);
      }
    },
    insertBefore(node, referenceNode) {
      if (node.parentElement) node.remove();
      node.parentElement = el;
      const idx = referenceNode ? el.children.indexOf(referenceNode) : -1;
      if (idx === -1) el.children.push(node);
      else el.children.splice(idx, 0, node);
      return node;
    },
    removeChild(child) {
      const idx = el.children.indexOf(child);
      if (idx !== -1) {
        el.children.splice(idx, 1);
        child.parentElement = null;
      }
      return child;
    },
    remove() {
      el.parentElement?.removeChild(el);
    },
    replaceChildren(...nodes) {
      for (const child of el.children) child.parentElement = null;
      el.children.length = 0;
      el.append(...nodes);
    },
    contains(target) {
      if (!target) return false;
      if (target === el) return true;
      return el.children.some((child) => child.contains(target));
    },
    matches(selector) {
      if (selector.startsWith('.')) return classes.has(selector.slice(1));
      if (selector.startsWith('#')) return el.id === selector.slice(1);
      if (selector === '[hidden]') return el.hidden;
      if (selector === '[inert]') return el.inert;
      return el.tagName.toLowerCase() === selector.toLowerCase();
    },
    closest(selector) {
      const parts = selector.split(',').map((s) => s.trim());
      let cur = el;
      while (cur) {
        if (parts.some((p) => cur.matches(p))) return cur;
        cur = cur.parentElement;
      }
      return null;
    },
    querySelectorAll(selector) {
      const out = [];
      const visit = (node) => {
        for (const child of node.children) {
          if (child.matches(selector)) out.push(child);
          visit(child);
        }
      };
      visit(el);
      return out;
    },
    querySelector(selector) {
      return el.querySelectorAll(selector)[0] ?? null;
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    removeEventListener(type, fn) {
      const list = listeners.get(type);
      if (!list) return;
      const idx = list.indexOf(fn);
      if (idx !== -1) list.splice(idx, 1);
    },
    dispatchEvent(event) {
      const list = listeners.get(event.type) ?? [];
      for (const fn of list) fn(event);
    },
    click() {
      el.dispatchEvent({ type: 'click', target: el, detail: 1, preventDefault() {} });
    },
    focus() {
      globalThis.document.activeElement = el;
    },
    getBoundingClientRect() {
      return { width: 800, height: 600, left: 0, top: 0, right: 800, bottom: 600 };
    },
    setPointerCapture() {},
    releasePointerCapture() {},
    hasPointerCapture() {
      return false;
    },
  };
  return el;
}

function createMapHarness({ self, others, blockedPeers = new Set(), onTeleport = () => {} }) {
  const byId = new Map();
  const root = createMockElement('div');
  const docListeners = new Map();

  const register = (tag, id, ns = null) => {
    const el = createMockElement(tag, { id, ns });
    if (id) byId.set(id, el);
    return el;
  };

  const modal = register('div', 'district-map-modal');
  modal.hidden = true;
  root.append(modal);
  modal.append(register('div', 'district-map-backdrop'));
  modal.append(register('button', 'district-map-close'));
  modal.append(register('div', 'district-map-stage'));
  modal.append(register('svg', 'district-map-svg', 'http://www.w3.org/2000/svg'));
  modal.append(register('g', 'modal-map-regions', 'http://www.w3.org/2000/svg'));
  modal.append(register('g', 'modal-map-transit', 'http://www.w3.org/2000/svg'));
  modal.append(register('g', 'modal-map-landmarks', 'http://www.w3.org/2000/svg'));
  modal.append(register('g', 'modal-map-visitors', 'http://www.w3.org/2000/svg'));
  modal.append(register('g', 'modal-map-waypoint', 'http://www.w3.org/2000/svg'));
  const selfGroup = register('g', 'modal-map-self', 'http://www.w3.org/2000/svg');
  const selfArrow = createMockElement('path', { ns: 'http://www.w3.org/2000/svg' });
  selfArrow.className = 'self-arrow';
  selfGroup.append(selfArrow);
  modal.append(selfGroup);
  modal.append(register('div', 'map-filter-bar'));
  modal.append(register('button', 'map-pan-north'));
  modal.append(register('button', 'map-pan-south'));
  modal.append(register('button', 'map-pan-west'));
  modal.append(register('button', 'map-pan-east'));
  modal.append(register('button', 'map-zoom-in'));
  modal.append(register('button', 'map-zoom-out'));
  modal.append(register('button', 'map-zoom-reset'));

  const detailCard = register('div', 'map-detail-card');
  detailCard.hidden = true;
  detailCard.append(
    register('strong', 'map-detail-title'),
    register('p', 'map-detail-meta'),
    register('p', 'map-detail-extra'),
    register('button', 'map-detail-follow'),
    register('button', 'map-detail-warp'),
    register('button', 'map-detail-waypoint'),
    register('button', 'map-detail-close'),
  );
  modal.append(detailCard);

  const tabBar = createMockElement('div');
  const tabJournal = register('button', 'map-tab-journal');
  const tabVisitors = register('button', 'map-tab-visitors');
  tabBar.append(tabJournal, tabVisitors);
  modal.append(tabBar);
  modal.append(register('input', 'map-search'));
  modal.append(register('button', 'map-search-clear'));
  modal.append(register('div', 'map-panel-journal'));
  modal.append(register('div', 'map-panel-visitors'));
  modal.append(register('span', 'journal-landmark-count'));
  modal.append(register('div', 'journal-landmark-bar'));
  modal.append(register('span', 'journal-event-count'));
  modal.append(register('div', 'journal-event-bar'));
  modal.append(register('button', 'journal-view-landmarks'));
  modal.append(register('button', 'journal-view-events'));
  modal.append(register('select', 'journal-district-filter'));
  modal.append(register('input', 'journal-undiscovered-only'));
  modal.append(register('div', 'journal-list'));
  modal.append(register('div', 'modal-visitors-list'));
  root.append(register('g', 'map-visitors', 'http://www.w3.org/2000/svg'));
  root.append(register('g', 'map-waypoint', 'http://www.w3.org/2000/svg'));
  root.append(register('span', 'route-waypoint'));
  root.append(register('button', 'map-toggle'));

  const prevDocument = globalThis.document;
  globalThis.document = {
    body: createMockElement('body'),
    documentElement: root,
    activeElement: null,
    getElementById: (id) => byId.get(id) ?? null,
    createElement: (tag) => createMockElement(tag),
    createElementNS: (ns, tag) => createMockElement(tag, { ns }),
    contains: (target) => root.contains(target),
    addEventListener(type, fn) {
      if (!docListeners.has(type)) docListeners.set(type, []);
      docListeners.get(type).push(fn);
    },
    removeEventListener(type, fn) {
      const list = docListeners.get(type);
      if (!list) return;
      const idx = list.indexOf(fn);
      if (idx !== -1) list.splice(idx, 1);
    },
  };

  const geometry = buildMapGeometry({ spots, events, platforms: allTransitPlatforms, transit });
  const map = createDistrictMap({
    geometry,
    getSelf: () => self,
    getOthers: () => others,
    isPeerBlocked: (id) => blockedPeers.has(id),
    discoveredSpots: new Set(),
    triggeredEvents: new Set(),
    onTeleport,
  });

  return {
    map,
    byId,
    cleanup() {
      globalThis.document = prevDocument;
    },
  };
}

test('projectVisitorAvailability derives blocked, quiet, and action permissions consistently', () => {
  const peer = { id: 'p2', name: 'Marisol', quietMode: false };
  const quietPeer = { id: 'p3', name: 'Diego', quietMode: true };
  const blockedPeers = new Set(['p2']);

  assert.deepEqual(projectVisitorAvailability(peer, { own: true, blockedPeers }), {
    blocked: false,
    quiet: false,
    busy: false,
    unavailableReason: null,
    canLocate: false,
    canFollow: false,
    canJump: false,
    canMessage: false,
    canRing: false,
  });

  assert.deepEqual(projectVisitorAvailability(peer), {
    blocked: false,
    quiet: false,
    busy: false,
    unavailableReason: null,
    canLocate: true,
    canFollow: true,
    canJump: true,
    canMessage: true,
    canRing: true,
  });

  assert.deepEqual(projectVisitorAvailability(quietPeer), {
    blocked: false,
    quiet: true,
    busy: false,
    unavailableReason: 'quiet',
    canLocate: true,
    canFollow: false,
    canJump: false,
    canMessage: false,
    canRing: false,
  });

  assert.deepEqual(projectVisitorAvailability(peer, { blockedPeers }), {
    blocked: true,
    quiet: false,
    busy: false,
    unavailableReason: 'blocked',
    canLocate: false,
    canFollow: false,
    canJump: false,
    canMessage: false,
    canRing: false,
  });

  assert.deepEqual(projectVisitorAvailability(quietPeer, { isBlocked: (id) => id === 'p3' }), {
    blocked: true,
    quiet: true,
    busy: false,
    unavailableReason: 'blocked',
    canLocate: false,
    canFollow: false,
    canJump: false,
    canMessage: false,
    canRing: false,
  });
});

test('District Map hides blocked peers from map pins, minimap, Visitors tab, and open(focusVisitorId), and restores on unblock', () => {
  setLocale('en');
  const self = { id: 'self', name: 'Miguel', x: 0, north: 0, floor: 0, angle: 0, color: '#ffc174' };
  const marisol = {
    id: 'p1',
    name: 'Marisol',
    x: 18,
    north: 12,
    floor: 0,
    color: '#45e3ce',
    quietMode: false,
  };
  const diego = {
    id: 'p2',
    name: 'Diego',
    x: -14,
    north: 22,
    floor: 0,
    color: '#e879f9',
    quietMode: false,
  };
  const others = new Map([
    [marisol.id, marisol],
    [diego.id, diego],
  ]);
  const blockedPeers = new Set();

  const harness = createMapHarness({ self, others, blockedPeers });
  try {
    const { map, byId } = harness;
    map.open({ tab: 'visitors', focusVisitorId: marisol.id });

    assert.equal(byId.get('modal-map-visitors').children.length, 2);
    assert.equal(byId.get('map-visitors').children.length, 2);
    assert.equal(byId.get('map-tab-visitors').textContent, t('map.tabVisitors', { count: 3 }));
    assert.equal(byId.get('map-detail-card').hidden, false);
    assert.equal(byId.get('map-detail-title').textContent, 'Marisol');

    // Set a waypoint targeting Marisol and focus inside the detail card
    byId.get('map-detail-waypoint').click();
    assert.equal(map.getWaypoint()?.id, marisol.id);
    byId.get('map-detail-close').focus();

    // Block Marisol and sync
    blockedPeers.add(marisol.id);
    map.syncVisitors();

    assert.equal(byId.get('modal-map-visitors').children.length, 1);
    assert.equal(byId.get('map-visitors').children.length, 1);
    assert.equal(byId.get('map-tab-visitors').textContent, t('map.tabVisitors', { count: 2 }));
    assert.equal(byId.get('map-detail-card').hidden, true);
    assert.equal(map.getWaypoint(), null);
    assert.ok(
      globalThis.document.activeElement &&
        globalThis.document.activeElement !== globalThis.document.body,
      'focus must restore deterministically when selected visitor is blocked',
    );
    const visitorNames = byId
      .get('modal-visitors-list')
      .querySelectorAll('.visitor-card-name')
      .map((el) => el.textContent);
    assert.ok(!visitorNames.includes('Marisol'));
    assert.ok(visitorNames.includes('Diego'));

    // Re-opening with focusVisitorId targeting a blocked peer must ignore it
    map.close({ restoreFocus: false });
    map.open({ tab: 'visitors', focusVisitorId: marisol.id });
    assert.equal(byId.get('map-detail-card').hidden, true);

    // Unblocking Marisol restores her pin, minimap dot, and Visitors tab entry
    blockedPeers.delete(marisol.id);
    map.syncVisitors();
    assert.equal(byId.get('modal-map-visitors').children.length, 2);
    assert.equal(byId.get('map-visitors').children.length, 2);
    assert.equal(byId.get('map-tab-visitors').textContent, t('map.tabVisitors', { count: 3 }));
    const restoredNames = byId
      .get('modal-visitors-list')
      .querySelectorAll('.visitor-card-name')
      .map((el) => el.textContent);
    assert.ok(restoredNames.includes('Marisol'));
  } finally {
    harness.cleanup();
  }
});

test('District Map syncVisitorBlock updates modal pins, waypoint, detail card, focus restoration, and sidebar counts when modal is open', () => {
  setLocale('en');
  const self = { id: 'self', name: 'Miguel', x: 0, north: 0, floor: 0, angle: 0, color: '#ffc174' };
  const marisol = {
    id: 'p1',
    name: 'Marisol',
    x: 18,
    north: 12,
    floor: 0,
    color: '#45e3ce',
    quietMode: false,
  };
  const diego = {
    id: 'p2',
    name: 'Diego',
    x: -14,
    north: 22,
    floor: 0,
    color: '#e879f9',
    quietMode: false,
  };
  const others = new Map([
    [marisol.id, marisol],
    [diego.id, diego],
  ]);
  const blockedPeers = new Set();

  const harness = createMapHarness({ self, others, blockedPeers });
  try {
    const { map, byId } = harness;
    map.open({ tab: 'visitors', focusVisitorId: marisol.id });

    assert.equal(byId.get('modal-map-visitors').children.length, 2);
    assert.equal(byId.get('map-visitors').children.length, 2);
    assert.equal(byId.get('map-tab-visitors').textContent, t('map.tabVisitors', { count: 3 }));
    assert.equal(byId.get('map-detail-card').hidden, false);
    assert.equal(byId.get('map-detail-title').textContent, 'Marisol');

    // Set a waypoint targeting Marisol and focus inside the detail card
    byId.get('map-detail-waypoint').click();
    assert.equal(map.getWaypoint()?.id, marisol.id);
    byId.get('map-detail-close').focus();

    // Block Marisol via syncVisitorBlock while modal is open
    blockedPeers.add(marisol.id);
    map.syncVisitorBlock(marisol.id);

    assert.equal(byId.get('modal-map-visitors').children.length, 1);
    assert.equal(byId.get('map-visitors').children.length, 1);
    assert.equal(byId.get('map-tab-visitors').textContent, t('map.tabVisitors', { count: 2 }));
    assert.equal(byId.get('map-detail-card').hidden, true);
    assert.equal(map.getWaypoint(), null);
    assert.ok(
      globalThis.document.activeElement &&
        globalThis.document.activeElement !== globalThis.document.body,
      'focus must restore deterministically when selected visitor is blocked via syncVisitorBlock',
    );
    const visitorNames = byId
      .get('modal-visitors-list')
      .querySelectorAll('.visitor-card-name')
      .map((el) => el.textContent);
    assert.ok(!visitorNames.includes('Marisol'));
    assert.ok(visitorNames.includes('Diego'));

    // Unblock Marisol via syncVisitorBlock while modal is open
    blockedPeers.delete(marisol.id);
    map.syncVisitorBlock(marisol.id);

    assert.equal(byId.get('modal-map-visitors').children.length, 2);
    assert.equal(byId.get('map-visitors').children.length, 2);
    assert.equal(byId.get('map-tab-visitors').textContent, t('map.tabVisitors', { count: 3 }));
    const restoredNames = byId
      .get('modal-visitors-list')
      .querySelectorAll('.visitor-card-name')
      .map((el) => el.textContent);
    assert.ok(restoredNames.includes('Marisol'));
    assert.ok(restoredNames.includes('Diego'));

    // Focus Marisol's modal pin and block her: focus must move to the adjacent remaining pin (Diego)
    const modalPins = byId.get('modal-map-visitors').querySelectorAll('.visitor-pin');
    assert.equal(modalPins.length, 2);
    const diegoPin = modalPins[0];
    const marisolPin = modalPins[1];
    marisolPin.focus();
    blockedPeers.add(marisol.id);
    map.syncVisitorBlock(marisol.id);
    assert.equal(
      globalThis.document.activeElement,
      diegoPin,
      'blocking a focused modal pin must move focus to an adjacent remaining pin',
    );

    // Focus the last remaining modal pin (Diego) and block him: focus must fall back to the active tab
    diegoPin.focus();
    blockedPeers.add(diego.id);
    map.syncVisitorBlock(diego.id);
    assert.equal(byId.get('modal-map-visitors').children.length, 0);
    assert.equal(byId.get('map-visitors').children.length, 0);
    assert.equal(byId.get('map-tab-visitors').textContent, t('map.tabVisitors', { count: 1 }));
    assert.equal(
      globalThis.document.activeElement,
      byId.get('map-tab-visitors'),
      'blocking the last focused modal pin must fall back to the active sidebar tab',
    );
  } finally {
    harness.cleanup();
  }
});

test('District Map renders Quiet badge and disables Jump to with explanation for Quiet Mode visitors', () => {
  setLocale('en');
  const teleports = [];
  const self = { id: 'self', name: 'Miguel', x: 0, north: 0, floor: 0, angle: 0, color: '#ffc174' };
  const marisol = {
    id: 'p1',
    name: 'Marisol',
    x: 18,
    north: 12,
    floor: 0,
    color: '#45e3ce',
    quietMode: true,
  };
  const others = new Map([[marisol.id, marisol]]);

  const harness = createMapHarness({
    self,
    others,
    onTeleport: (payload) => teleports.push(payload),
  });
  try {
    const { map, byId } = harness;
    map.open({ tab: 'visitors', focusVisitorId: marisol.id });

    // Visitors sidebar shows Quiet badge and disabled Jump to with title + aria-label
    const sidebarQuietBadge = byId.get('modal-visitors-list').querySelector('.visitor-quiet-badge');
    assert.ok(sidebarQuietBadge, 'expected .visitor-quiet-badge in Visitors sidebar');
    assert.equal(sidebarQuietBadge.textContent, t('hud.quietBadge'));

    const sidebarJumpBtn = byId.get('modal-visitors-list').querySelector('.visitor-card-jump');
    assert.ok(sidebarJumpBtn, 'expected .visitor-card-jump in Visitors sidebar');
    assert.equal(sidebarJumpBtn.disabled, true);
    assert.equal(sidebarJumpBtn.getAttribute('title'), t('quiet.unavailableTitle'));
    assert.equal(
      sidebarJumpBtn.getAttribute('aria-label'),
      t('teleport.jumpToQuietAria', { name: 'Marisol' }),
    );
    sidebarJumpBtn.click();
    assert.equal(teleports.length, 0);

    // Detail card shows Quiet badge, explanation, and disabled Jump to
    const detailQuietBadge = byId.get('map-detail-meta').querySelector('.detail-quiet-badge');
    assert.ok(detailQuietBadge, 'expected .detail-quiet-badge in detail card');
    assert.equal(detailQuietBadge.textContent, t('hud.quietBadge'));
    assert.ok(byId.get('map-detail-extra').textContent.includes(t('quiet.unavailableTitle')));

    const detailWarpBtn = byId.get('map-detail-warp');
    assert.equal(detailWarpBtn.disabled, true);
    assert.equal(detailWarpBtn.getAttribute('title'), t('quiet.unavailableTitle'));
    assert.equal(
      detailWarpBtn.getAttribute('aria-label'),
      t('teleport.jumpToQuietAria', { name: 'Marisol' }),
    );
    detailWarpBtn.click();
    assert.equal(teleports.length, 0);

    // Turning Quiet Mode off re-enables Jump to and removes badges
    marisol.quietMode = false;
    map.syncVisitors();

    assert.equal(byId.get('modal-visitors-list').querySelector('.visitor-quiet-badge'), null);
    assert.equal(sidebarJumpBtn.disabled, false);
    assert.equal(sidebarJumpBtn.getAttribute('title'), null);
    assert.equal(byId.get('map-detail-meta').querySelector('.detail-quiet-badge'), null);
    assert.equal(detailWarpBtn.disabled, false);
    assert.equal(detailWarpBtn.getAttribute('title'), null);

    detailWarpBtn.click();
    assert.deepEqual(teleports, [{ targetType: 'player', playerId: 'p1' }]);
  } finally {
    harness.cleanup();
  }
});

test('District Map detail card and Visitors sidebar show Busy copy for Busy peers and Quiet copy when both Busy and Quiet are active', () => {
  const self = { id: 'self', name: 'Miguel', x: 0, north: 0, floor: 0, angle: 0, color: '#ffc174' };
  const marisol = {
    id: 'p1',
    name: 'Marisol',
    x: 18,
    north: 12,
    floor: 0,
    color: '#45e3ce',
    status: 'busy',
    quietMode: false,
  };
  const others = new Map([['p1', marisol]]);
  const teleports = [];

  const harness = createMapHarness({
    self,
    others,
    onTeleport: (payload) => teleports.push(payload),
  });
  try {
    const { map, byId } = harness;
    for (const locale of ['en', 'ko']) {
      setLocale(locale);
      marisol.status = 'busy';
      marisol.quietMode = false;
      map.open({ tab: 'visitors', focusVisitorId: marisol.id });
      map.syncVisitors();

      // Visitors sidebar: no Quiet badge, Jump button disabled with Busy tooltip + aria-label
      assert.equal(byId.get('modal-visitors-list').querySelector('.visitor-quiet-badge'), null);
      const sidebarJumpBtn = byId.get('modal-visitors-list').querySelector('.visitor-card-jump');
      assert.ok(sidebarJumpBtn);
      assert.equal(sidebarJumpBtn.disabled, true);
      assert.equal(sidebarJumpBtn.getAttribute('title'), t('presence.busyUnavailableTitle'));
      assert.equal(
        sidebarJumpBtn.getAttribute('aria-label'),
        t('teleport.jumpToBusyAria', { name: 'Marisol' }),
      );

      // Detail card: Busy explanation, disabled Follow and Jump with Busy tooltip + aria-label
      assert.equal(byId.get('map-detail-meta').querySelector('.detail-quiet-badge'), null);
      assert.ok(
        byId.get('map-detail-extra').textContent.includes(t('presence.busyUnavailableTitle')),
      );
      const detailFollowBtn = byId.get('map-detail-follow');
      assert.equal(detailFollowBtn.disabled, true);
      assert.equal(detailFollowBtn.getAttribute('title'), t('presence.busyUnavailableTitle'));
      assert.equal(
        detailFollowBtn.getAttribute('aria-label'),
        t('follow.actionBusyAria', { name: 'Marisol' }),
      );
      const detailWarpBtn = byId.get('map-detail-warp');
      assert.equal(detailWarpBtn.disabled, true);
      assert.equal(detailWarpBtn.getAttribute('title'), t('presence.busyUnavailableTitle'));
      assert.equal(
        detailWarpBtn.getAttribute('aria-label'),
        t('teleport.jumpToBusyAria', { name: 'Marisol' }),
      );

      // Both Busy and Quiet active -> Quiet copy takes precedence
      marisol.quietMode = true;
      map.syncVisitors();
      assert.equal(sidebarJumpBtn.getAttribute('title'), t('quiet.unavailableTitle'));
      assert.equal(
        sidebarJumpBtn.getAttribute('aria-label'),
        t('teleport.jumpToQuietAria', { name: 'Marisol' }),
      );
      assert.ok(byId.get('map-detail-extra').textContent.includes(t('quiet.unavailableTitle')));
      assert.equal(detailFollowBtn.getAttribute('title'), t('quiet.unavailableTitle'));
      assert.equal(
        detailFollowBtn.getAttribute('aria-label'),
        t('follow.actionQuietAria', { name: 'Marisol' }),
      );
      assert.equal(detailWarpBtn.getAttribute('title'), t('quiet.unavailableTitle'));
      assert.equal(
        detailWarpBtn.getAttribute('aria-label'),
        t('teleport.jumpToQuietAria', { name: 'Marisol' }),
      );
    }
  } finally {
    setLocale('en');
    harness.cleanup();
  }
});

test('Quiet Mode and Busy disabled aria-labels satisfy WCAG SC 2.5.3 Label in Name in EN and KO', () => {
  for (const locale of ['en', 'ko']) {
    const msgs = MESSAGES[locale];
    const jumpVisible = msgs['teleport.jumpTo'].toLowerCase();
    for (const key of ['teleport.jumpToQuietAria', 'teleport.jumpToBusyAria']) {
      const aria = msgs[key].replace('{name}', 'Marisol').toLowerCase();
      assert.ok(
        aria.startsWith(jumpVisible),
        `Expected ${key} (${locale}) to start with "${jumpVisible}", got "${aria}"`,
      );
    }

    const msgVisible = msgs['roster.message'].toLowerCase();
    for (const key of ['roster.messageQuietAria', 'roster.messageBusyAria']) {
      const aria = msgs[key].replace('{name}', 'Marisol').toLowerCase();
      assert.ok(
        aria.startsWith(msgVisible),
        `Expected ${key} (${locale}) to start with "${msgVisible}", got "${aria}"`,
      );
    }

    const ringVisible = msgs['roster.ring'].toLowerCase();
    for (const key of ['roster.ringQuietAria', 'roster.ringBusyAria']) {
      const aria = msgs[key].replace('{name}', 'Marisol').toLowerCase();
      assert.ok(
        aria.startsWith(ringVisible),
        `Expected ${key} (${locale}) to start with "${ringVisible}", got "${aria}"`,
      );
    }

    const followVisible = msgs['follow.action'].toLowerCase();
    for (const key of ['follow.actionQuietAria', 'follow.actionBusyAria']) {
      const aria = msgs[key].replace('{name}', 'Marisol').toLowerCase();
      assert.ok(
        aria.startsWith(followVisible),
        `Expected ${key} (${locale}) to start with "${followVisible}", got "${aria}"`,
      );
    }
  }
});

test('CSS splits touch .roster-actions into social and safety rows with >= 44px touch targets', () => {
  const css =
    readFileSync(new URL('../src/style.css', import.meta.url), 'utf8') +
    '\n' +
    readFileSync(new URL('../src/hud-shell.css', import.meta.url), 'utf8') +
    '\n' +
    readFileSync(new URL('../src/hud-room-switcher.css', import.meta.url), 'utf8') +
    '\n' +
    readFileSync(new URL('../src/visitor-controls.css', import.meta.url), 'utf8');
  assert.match(css, /\.roster-popover\s*\{[^}]*background:\s*#1c132b;/);
  assert.doesNotMatch(css, /\.roster-popover\s*\{[^}]*background:\s*var\(--glass\)/);
  assert.match(css, /\.roster-actions-social\s*\{/);
  assert.match(css, /\.roster-actions-safety\s*\{/);
  assert.match(
    css,
    /@media \(pointer: coarse\)[\s\S]*?\.roster-actions\s*\{[^}]*flex-direction:\s*column;/,
  );
  assert.match(
    css,
    /@media \(pointer: coarse\)[\s\S]*?\.roster-actions-social\s*\{[^}]*gap:\s*6px;/,
  );
  assert.match(
    css,
    /@media \(pointer: coarse\)[\s\S]*?\.roster-actions-social \.roster-action\s*\{[^}]*flex:\s*1 1 auto;[^}]*padding:\s*10px 10px;[^}]*white-space:\s*nowrap;/,
  );
  assert.match(
    css,
    /@media \(pointer: coarse\)[\s\S]*?\.roster-actions-safety\s*\{[^}]*justify-content:\s*space-between;/,
  );
  assert.match(
    css,
    /@media \(pointer: coarse\)[\s\S]*?\.roster-action\s*\{[^}]*min-width:\s*(?:44px|var\(--touch-min\));[^}]*min-height:\s*(?:44px|var\(--touch-min\));/,
  );
});
