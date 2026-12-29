import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import { loadDistrict } from '../shared/navigation.js';
import { createDistrictMap } from '../src/district-map.js';
import { DISTRICT_MAP_MODAL_HTML } from '../src/district-map-modal.js';
import { applyVoiceStateUpdate } from '../src/hud-controls.js';
import { setLocale } from '../src/i18n.js';
import { buildMapGeometry } from '../src/map-geometry.js';
import { formatProgress, worldCounts } from './helpers/world-manifest.js';

const districtData = JSON.parse(
  fs.readFileSync(new URL('../shared/district.json', import.meta.url), 'utf8'),
);
loadDistrict(districtData);

function createMockDom() {
  const counters = {
    createElementNS: 0,
    createElement: 0,
    addEventListener: 0,
    replaceChildren: 0,
    setAttribute: 0,
    removeAttribute: 0,
    classListToggle: 0,
    modalPinSetAttribute: new Map(),
    modalPinRemoveAttribute: new Map(),
    modalPinClassListToggle: 0,
    sidebarReplaceChildren: 0,
    detailMetaReplaceChildren: 0,
    waypointReplaceChildren: 0,
    detailCardOffsetHeightReads: 0,
    detailCardHeightWrites: 0,
  };

  function resetCounters() {
    counters.createElementNS = 0;
    counters.createElement = 0;
    counters.addEventListener = 0;
    counters.replaceChildren = 0;
    counters.setAttribute = 0;
    counters.removeAttribute = 0;
    counters.classListToggle = 0;
    counters.modalPinSetAttribute.clear();
    counters.modalPinRemoveAttribute.clear();
    counters.modalPinClassListToggle = 0;
    counters.sidebarReplaceChildren = 0;
    counters.detailMetaReplaceChildren = 0;
    counters.waypointReplaceChildren = 0;
    counters.detailCardOffsetHeightReads = 0;
    counters.detailCardHeightWrites = 0;
  }

  const byId = new Map();
  const docListeners = new Map();
  const docState = { activeElement: null };

  function makeClassList(el) {
    const set = new Set();
    return {
      add(...names) {
        for (const n of names) set.add(n);
      },
      remove(...names) {
        for (const n of names) set.delete(n);
      },
      toggle(name, force) {
        counters.classListToggle += 1;
        if (el.classList.contains('visitor-pin')) {
          counters.modalPinClassListToggle += 1;
        }
        if (force === undefined) {
          if (set.has(name)) {
            set.delete(name);
            return false;
          }
          set.add(name);
          return true;
        }
        if (force) set.add(name);
        else set.delete(name);
        return Boolean(force);
      },
      contains(name) {
        return set.has(name);
      },
      get value() {
        return Array.from(set).join(' ');
      },
      set value(str) {
        set.clear();
        for (const part of String(str).split(/\s+/).filter(Boolean)) set.add(part);
      },
      _el: el,
    };
  }

  function createEl(tag, ns = null) {
    const attrs = new Map();
    const listeners = new Map();
    const styleProps = new Map();
    const children = [];
    const el = {
      tagName: tag.toUpperCase(),
      namespaceURI: ns,
      id: '',
      hidden: false,
      inert: false,
      value: '',
      checked: false,
      textContent: '',
      dataset: {},
      parentElement: null,
      children,
      removedCount: 0,
      get offsetHeight() {
        if (el.id === 'map-detail-card') counters.detailCardOffsetHeightReads += 1;
        return el.hidden ? 0 : 120;
      },
      style: {
        width: '',
        setProperty(k, v) {
          if (el.id === 'district-map-stage' && k === '--detail-card-height') {
            counters.detailCardHeightWrites += 1;
          }
          styleProps.set(k, String(v));
        },
        removeProperty(k) {
          styleProps.delete(k);
        },
        getPropertyValue(k) {
          return styleProps.get(k) ?? '';
        },
      },
      classList: null,
      get className() {
        return el.classList.value;
      },
      set className(v) {
        el.classList.value = v;
      },
      setAttribute(name, val) {
        counters.setAttribute += 1;
        if (el.classList.contains('visitor-pin')) {
          counters.modalPinSetAttribute.set(
            name,
            (counters.modalPinSetAttribute.get(name) ?? 0) + 1,
          );
        }
        const str = String(val);
        attrs.set(name, str);
        if (name === 'class') el.classList.value = str;
        if (name === 'id') {
          el.id = str;
          byId.set(str, el);
        }
      },
      getAttribute(name) {
        return attrs.has(name) ? attrs.get(name) : null;
      },
      hasAttribute(name) {
        return attrs.has(name);
      },
      removeAttribute(name) {
        counters.removeAttribute += 1;
        if (el.classList.contains('visitor-pin')) {
          counters.modalPinRemoveAttribute.set(
            name,
            (counters.modalPinRemoveAttribute.get(name) ?? 0) + 1,
          );
        }
        attrs.delete(name);
      },
      append(...nodes) {
        for (const node of nodes) {
          if (node.parentElement) node.remove();
          node.parentElement = el;
          children.push(node);
        }
      },
      replaceChildren(...nodes) {
        counters.replaceChildren += 1;
        if (el.id === 'modal-visitors-list') counters.sidebarReplaceChildren += 1;
        if (el.id === 'map-detail-meta') counters.detailMetaReplaceChildren += 1;
        if (el.id === 'modal-map-waypoint' || el.id === 'map-waypoint') {
          counters.waypointReplaceChildren += 1;
        }
        for (const child of children) {
          child.parentElement = null;
          child.removedCount += 1;
          if (docState.activeElement === child) docState.activeElement = doc.body;
        }
        children.length = 0;
        if (nodes.length) el.append(...nodes);
      },
      remove() {
        if (!el.parentElement) return;
        const siblings = el.parentElement.children;
        const idx = siblings.indexOf(el);
        if (idx >= 0) siblings.splice(idx, 1);
        el.parentElement = null;
        el.removedCount += 1;
        if (docState.activeElement === el) docState.activeElement = doc.body;
      },
      addEventListener(type, fn) {
        counters.addEventListener += 1;
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type).add(fn);
      },
      dispatchEvent(type, event = {}) {
        const evt = {
          type,
          target: el,
          stopPropagation() {},
          preventDefault() {},
          ...event,
        };
        for (const fn of listeners.get(type) ?? []) fn(evt);
      },
      click() {
        el.dispatchEvent('click', { detail: 1 });
      },
      focus() {
        docState.activeElement = el;
      },
      contains(target) {
        if (!target) return false;
        if (target === el) return true;
        return children.some((c) => c.contains(target));
      },
      closest(selector) {
        let cur = el;
        while (cur) {
          if (selector.includes('[hidden]') && cur.hidden) return cur;
          if (selector.includes('[inert]') && cur.inert) return cur;
          cur = cur.parentElement;
        }
        return null;
      },
      querySelector(selector) {
        if (selector === '.self-arrow') {
          return children.find((c) => c.classList.contains('self-arrow')) ?? null;
        }
        return null;
      },
      querySelectorAll() {
        return [];
      },
      getBoundingClientRect() {
        return { width: 400, height: 300 };
      },
    };
    el.classList = makeClassList(el);
    return el;
  }

  const body = createEl('body');
  const documentElement = createEl('html');
  docState.activeElement = body;

  const doc = {
    body,
    documentElement,
    get activeElement() {
      return docState.activeElement;
    },
    getElementById(id) {
      return byId.get(id) ?? null;
    },
    createElement(tag) {
      counters.createElement += 1;
      return createEl(tag);
    },
    createElementNS(ns, tag) {
      counters.createElementNS += 1;
      return createEl(tag, ns);
    },
    contains(target) {
      return body.contains(target);
    },
    addEventListener(type, fn) {
      if (!docListeners.has(type)) docListeners.set(type, new Set());
      docListeners.get(type).add(fn);
    },
  };

  function register(id, tag = 'div', hidden = false) {
    const el = createEl(tag);
    el.id = id;
    el.hidden = hidden;
    byId.set(id, el);
    body.append(el);
    return el;
  }

  const requiredIds = [
    ['district-map-modal', 'div', true],
    ['district-map-backdrop', 'div', false],
    ['district-map-close', 'button', false],
    ['district-map-stage', 'div', false],
    ['district-map-svg', 'svg', false],
    ['modal-map-regions', 'g', false],
    ['modal-map-transit', 'g', false],
    ['modal-map-landmarks', 'g', false],
    ['modal-map-visitors', 'g', false],
    ['modal-map-waypoint', 'g', false],
    ['modal-map-self', 'g', false],
    ['map-filter-bar', 'div', false],
    ['map-zoom-in', 'button', false],
    ['map-zoom-out', 'button', false],
    ['map-zoom-reset', 'button', false],
    ['map-detail-card', 'div', true],
    ['map-detail-title', 'h3', false],
    ['map-detail-meta', 'div', false],
    ['map-detail-extra', 'p', false],
    ['map-detail-warp', 'button', true],
    ['map-detail-waypoint', 'button', false],
    ['map-detail-close', 'button', false],
    ['map-tab-journal', 'button', false],
    ['map-tab-visitors', 'button', false],
    ['map-panel-journal', 'div', false],
    ['map-panel-visitors', 'div', true],
    ['journal-landmark-count', 'span', false],
    ['journal-landmark-bar', 'div', false],
    ['journal-event-count', 'span', false],
    ['journal-event-bar', 'div', false],
    ['journal-view-landmarks', 'button', false],
    ['journal-view-events', 'button', false],
    ['journal-district-filter', 'select', false],
    ['journal-undiscovered-only', 'input', false],
    ['journal-list', 'div', false],
    ['modal-visitors-list', 'div', false],
    ['map-visitors', 'g', false],
    ['map-waypoint', 'g', false],
    ['route-waypoint', 'span', true],
    ['map-toggle', 'button', false],
  ];

  for (const [id, tag, hidden] of requiredIds) {
    register(id, tag, hidden);
  }
  const arrow = createEl('polygon');
  arrow.classList.add('self-arrow');
  byId.get('modal-map-self').append(arrow);

  resetCounters();
  return { doc, byId, counters, resetCounters };
}

function makeRoomPlayers(count = 23) {
  const self = { id: 'self', name: 'Self', color: '#ffcb47', x: 0, north: 0, floor: 0, angle: 0 };
  const others = new Map();
  for (let i = 1; i <= count; i++) {
    others.set(`v${i}`, {
      id: `v${i}`,
      name: `Visitor ${i}`,
      color: `#${String(100000 + i * 3333).slice(0, 6)}`,
      x: -20 + i * 2,
      north: -10 + i * 1.5,
      floor: 0,
      angle: 0,
    });
  }
  return { self, others };
}

test('414 move packets/sec across 23 peers triggers 0 DOM creations/rebuilds while modal is closed and coalesces per frame', () => {
  const { doc, byId, counters, resetCounters } = createMockDom();
  const prevDoc = globalThis.document;
  globalThis.document = doc;

  try {
    const { self, others } = makeRoomPlayers(23);
    const map = createDistrictMap({
      geometry: buildMapGeometry(),
      getSelf: () => self,
      getOthers: () => others,
      discoveredSpots: new Set(),
      triggeredEvents: new Set(),
    });

    // Initial join while modal is closed
    map.syncVisitors();
    assert.equal(byId.get('map-visitors').children.length, 23);
    assert.equal(
      byId.get('modal-map-visitors').children.length,
      0,
      'hidden modal must not create modal visitor pins before open()',
    );

    // Snapshot initial mini dot references to verify retention
    const initialDots = new Map(
      Array.from(others.keys()).map((id, idx) => [id, byId.get('map-visitors').children[idx]]),
    );

    resetCounters();

    // Simulate 1 second at 60 FPS with 414 move packets (18 Hz * 23 peers)
    const peerIds = Array.from(others.keys());
    let packetIndex = 0;
    let totalFlushedWrites = 0;
    for (let frame = 0; frame < 60; frame++) {
      // Distribute 414 packets across 60 frames (~6-7 packets/frame)
      const packetsThisFrame = frame < 54 ? 7 : 6;
      for (let p = 0; p < packetsThisFrame; p++) {
        const id = peerIds[packetIndex % peerIds.length];
        packetIndex += 1;
        const peer = others.get(id);
        peer.x += 0.25;
        peer.north += 0.15;
        map.markVisitorDirty(id);
      }
      totalFlushedWrites += map.flushVisitorMoves();
    }

    assert.equal(packetIndex, 414);
    assert.equal(counters.createElementNS, 0, 'steady-state moves must trigger 0 createElementNS');
    assert.equal(counters.createElement, 0, 'steady-state moves must trigger 0 createElement');
    assert.equal(
      counters.addEventListener,
      0,
      'steady-state moves must trigger 0 addEventListener',
    );
    assert.equal(counters.replaceChildren, 0, 'steady-state moves must trigger 0 replaceChildren');
    assert.equal(
      byId.get('modal-map-visitors').children.length,
      0,
      'hidden modal must remain unpopulated during moves',
    );
    assert.ok(totalFlushedWrites > 0 && totalFlushedWrites <= 414);

    // Verify burst coalescing within a single frame: 5 moves for v1 -> 1 coordinate update
    resetCounters();
    const v1 = others.get('v1');
    for (let i = 0; i < 5; i++) {
      v1.x += 1;
      v1.north += 2;
      map.markVisitorDirty('v1');
    }
    assert.equal(counters.setAttribute, 0, 'markVisitorDirty must not mutate SVG synchronously');
    assert.equal(map.flushVisitorMoves(), 1, '5 moves in one frame must coalesce into 1 write');
    const dotV1 = initialDots.get('v1');
    assert.equal(dotV1.getAttribute('cx'), v1.x.toFixed(2));
    assert.equal(dotV1.getAttribute('cy'), v1.north.toFixed(2));
    assert.equal(byId.get('map-visitors').children[0], dotV1, 'mini dot element must be retained');
  } finally {
    globalThis.document = prevDoc;
  }
});

test('modal hydrates on open, preserves pin focus and coordinate systems on move, dirty-checks sidebar, and stops on close', () => {
  const { doc, byId, counters, resetCounters } = createMockDom();
  const prevDoc = globalThis.document;
  globalThis.document = doc;

  try {
    const { self, others } = makeRoomPlayers(3);
    const map = createDistrictMap({
      geometry: buildMapGeometry(),
      getSelf: () => self,
      getOthers: () => others,
      discoveredSpots: new Set(),
      triggeredEvents: new Set(),
    });

    map.syncVisitors();
    assert.equal(byId.get('modal-map-visitors').children.length, 0);

    // Open modal -> hydrates modal pins and sidebar
    map.open({ tab: 'visitors' });
    const modalLayer = byId.get('modal-map-visitors');
    assert.equal(modalLayer.children.length, 3);
    assert.ok(byId.get('modal-visitors-list').children.length > 0);

    const v1 = others.get('v1');
    const v1Pin = modalLayer.children.find((el) => el.getAttribute('data-visitor-id') === 'v1');
    assert.ok(v1Pin);
    assert.equal(
      v1Pin.getAttribute('transform'),
      `translate(${v1.x.toFixed(2)} ${(-v1.north).toFixed(2)})`,
      'modal pin must use non-flipped -north transform',
    );
    const v1MiniDot = byId.get('map-visitors').children[0];
    assert.equal(v1MiniDot.getAttribute('cx'), v1.x.toFixed(2));
    assert.equal(
      v1MiniDot.getAttribute('cy'),
      v1.north.toFixed(2),
      'minimap dot must use flipped +north cy',
    );

    // Focus v1Pin and move v1 slightly within the same district and elevation
    v1Pin.focus();
    assert.equal(doc.activeElement, v1Pin);
    resetCounters();

    v1.x += 0.3;
    v1.north += 0.4;
    map.markVisitorDirty('v1');
    map.flushVisitorMoves();

    assert.equal(counters.createElementNS, 0, 'open modal move must reuse existing pin DOM');
    assert.equal(counters.createElement, 0, 'same-district move must not rebuild sidebar');
    assert.equal(
      counters.sidebarReplaceChildren,
      0,
      'same-district move must skip sidebar rebuild',
    );
    assert.equal(
      counters.modalPinSetAttribute.get('aria-label') ?? 0,
      0,
      'same-district move must skip unchanged aria-label write',
    );
    assert.equal(v1Pin.removedCount, 0, 'focused visitor pin must never be detached');
    assert.equal(doc.activeElement, v1Pin, 'visitor pin must retain focus across moves');
    assert.equal(
      v1Pin.getAttribute('transform'),
      `translate(${v1.x.toFixed(2)} ${(-v1.north).toFixed(2)})`,
    );
    assert.equal(v1MiniDot.getAttribute('cx'), v1.x.toFixed(2));
    assert.equal(v1MiniDot.getAttribute('cy'), v1.north.toFixed(2));

    // Change elevation -> sidebar rebuilds once
    resetCounters();
    v1.floor = 12.5;
    map.markVisitorDirty('v1');
    map.flushVisitorMoves();
    assert.equal(counters.sidebarReplaceChildren, 1, 'elevation change must rebuild sidebar once');

    // Close modal -> subsequent moves perform 0 modal DOM mutations
    map.close({ restoreFocus: false });
    resetCounters();
    v1.x += 5;
    v1.north += 5;
    v1.floor = 0;
    map.markVisitorDirty('v1');
    map.flushVisitorMoves();

    assert.equal(counters.createElementNS, 0);
    assert.equal(counters.createElement, 0);
    assert.equal(counters.sidebarReplaceChildren, 0);
    assert.equal(
      counters.modalPinSetAttribute.size,
      0,
      'closing modal must immediately stop modal pin attribute updates',
    );
    assert.equal(v1MiniDot.getAttribute('cx'), v1.x.toFixed(2));
    assert.equal(v1MiniDot.getAttribute('cy'), v1.north.toFixed(2));
  } finally {
    globalThis.document = prevDoc;
  }
});

test('tracked visitor waypoint and detail card update only for the tracked visitor and clear cleanly on leave', () => {
  const { doc, byId, counters, resetCounters } = createMockDom();
  const prevDoc = globalThis.document;
  globalThis.document = doc;

  try {
    const { self, others } = makeRoomPlayers(2);
    const map = createDistrictMap({
      geometry: buildMapGeometry(),
      getSelf: () => self,
      getOthers: () => others,
      discoveredSpots: new Set(),
      triggeredEvents: new Set(),
    });

    map.syncVisitors();
    map.open({ focusVisitorId: 'v1', tab: 'visitors' });
    byId.get('map-detail-waypoint').click();

    assert.equal(map.getWaypoint()?.id, 'v1');
    assert.equal(byId.get('map-detail-card').hidden, false);

    // Moving unrelated visitor v2 must not re-render waypoint or detail card
    resetCounters();
    const v2 = others.get('v2');
    v2.x += 2;
    v2.north += 2;
    map.markVisitorDirty('v2');
    map.flushVisitorMoves();

    assert.equal(counters.waypointReplaceChildren, 0, 'unrelated move must not re-render waypoint');
    assert.equal(
      counters.detailMetaReplaceChildren,
      0,
      'unrelated move must not re-render detail card',
    );

    // Moving tracked visitor v1 (including elevation change) updates waypoint in place and refreshes detail card
    const modalWaypointGroup = byId.get('modal-map-waypoint').children[0];
    const [miniWaypointRing, miniWaypointDot] = byId.get('map-waypoint').children;
    assert.ok(modalWaypointGroup);
    assert.ok(miniWaypointRing);
    assert.ok(miniWaypointDot);

    resetCounters();
    const v1 = others.get('v1');
    v1.x += 3;
    v1.north += 4;
    v1.floor = 12;
    map.markVisitorDirty('v1');
    map.flushVisitorMoves();

    assert.equal(map.getWaypoint().x, v1.x);
    assert.equal(map.getWaypoint().north, v1.north);
    assert.equal(map.getWaypoint().floor, v1.floor);
    assert.equal(
      counters.waypointReplaceChildren,
      0,
      'waypoint coordinate update must not clear and rebuild waypoint layers',
    );
    assert.equal(
      counters.createElementNS,
      0,
      'waypoint coordinate update must reuse existing SVG elements',
    );
    assert.equal(byId.get('modal-map-waypoint').children[0], modalWaypointGroup);
    assert.equal(byId.get('map-waypoint').children[0], miniWaypointRing);
    assert.equal(byId.get('map-waypoint').children[1], miniWaypointDot);
    assert.equal(
      modalWaypointGroup.getAttribute('transform'),
      `translate(${v1.x.toFixed(2)} ${(-v1.north).toFixed(2)})`,
    );
    assert.equal(miniWaypointRing.getAttribute('cx'), v1.x.toFixed(2));
    assert.equal(miniWaypointRing.getAttribute('cy'), v1.north.toFixed(2));
    assert.equal(miniWaypointDot.getAttribute('cx'), v1.x.toFixed(2));
    assert.equal(miniWaypointDot.getAttribute('cy'), v1.north.toFixed(2));
    assert.ok(counters.detailMetaReplaceChildren > 0);
    assert.equal(
      counters.detailCardOffsetHeightReads,
      1,
      'detail card height refresh must read offsetHeight at most once',
    );

    // Tracked visitor leaves -> clears waypoint, hides detail card, removes pins
    others.delete('v1');
    map.syncVisitors();
    assert.equal(map.getWaypoint(), null);
    assert.equal(byId.get('modal-map-waypoint').children.length, 0);
    assert.equal(byId.get('map-waypoint').children.length, 0);
    assert.equal(byId.get('map-detail-card').hidden, true);
    assert.equal(byId.get('map-visitors').children.length, 1);
    assert.equal(byId.get('modal-map-visitors').children.length, 1);
  } finally {
    globalThis.document = prevDoc;
  }
});

test('applyVoiceStateUpdate updates only the affected roster row and never calls syncVisitors', () => {
  const self = { id: 'self', name: 'Self', mic: false, speaking: false };
  const peerA = { id: 'a', name: 'Ana', mic: false, speaking: false };
  const peerB = { id: 'b', name: 'Beto', mic: false, speaking: false };
  const others = new Map([
    ['a', peerA],
    ['b', peerB],
  ]);
  const rosterRows = new Map([
    ['self', { id: 'row-self' }],
    ['a', { id: 'row-a' }],
    ['b', { id: 'row-b' }],
  ]);

  const voiceUpdates = [];
  const rowUpdates = [];

  const world = {
    setVoice(id, state) {
      voiceUpdates.push({ id, ...state });
    },
  };
  const voice = {
    isPeerMuted: () => false,
  };
  const updateRosterRowVoice = (row, player) => {
    rowUpdates.push({
      rowId: row.id,
      playerId: player.id,
      mic: player.mic,
      speaking: player.speaking,
    });
  };

  // Toggle remote peer mic & speaking
  const changedPeer = applyVoiceStateUpdate({
    id: 'a',
    mic: true,
    speaking: true,
    self,
    others,
    rosterRows,
    world,
    voice,
    updateRosterRowVoice,
  });
  assert.equal(changedPeer, true);
  assert.deepEqual(rowUpdates, [{ rowId: 'row-a', playerId: 'a', mic: true, speaking: true }]);
  assert.deepEqual(voiceUpdates, [{ id: 'a', mic: true, speaking: true, muted: false }]);

  // Duplicate state is a no-op
  const duplicatePeer = applyVoiceStateUpdate({
    id: 'a',
    mic: true,
    speaking: true,
    self,
    others,
    rosterRows,
    world,
    voice,
    updateRosterRowVoice,
  });
  assert.equal(duplicatePeer, false);
  assert.equal(rowUpdates.length, 1);

  // Toggle self mic
  const changedSelf = applyVoiceStateUpdate({
    id: 'self',
    mic: true,
    speaking: false,
    self,
    others,
    rosterRows,
    world,
    voice,
    updateRosterRowVoice,
  });
  assert.equal(changedSelf, true);
  assert.equal(rowUpdates.length, 2);
  assert.deepEqual(rowUpdates[1], {
    rowId: 'row-self',
    playerId: 'self',
    mic: true,
    speaking: false,
  });

  // Verify src/hud-session.js applyVoiceState delegates to applyVoiceStateUpdate without updatePresence/syncVisitors
  const hudSource = fs.readFileSync(new URL('../src/hud-session.js', import.meta.url), 'utf8');
  const applyVoiceFn = hudSource.match(/function applyVoiceState\([\s\S]*?\n {2}\}/)?.[0] ?? '';
  assert.ok(
    applyVoiceFn.includes('applyVoiceStateUpdate'),
    'applyVoiceState must use applyVoiceStateUpdate',
  );
  assert.ok(
    !applyVoiceFn.includes('updatePresence'),
    'applyVoiceState must not call updatePresence',
  );
  assert.ok(!applyVoiceFn.includes('syncVisitors'), 'applyVoiceState must not call syncVisitors');
});

test("src/hud-session.js case 'moves' coalesces moved remote visitors via markVisitorDirty and never calls syncVisitors", () => {
  const hudSource = fs.readFileSync(new URL('../src/hud-session.js', import.meta.url), 'utf8');
  const movesBranch = hudSource.match(/case 'moves': \{[\s\S]*?break;\n\s*\}/)?.[0] ?? '';
  assert.ok(movesBranch.length > 0, "expected case 'moves' handler in src/hud-session.js");
  assert.ok(
    movesBranch.includes('districtMap?.markVisitorDirty(entry.id)'),
    "case 'moves' must mark each updated remote visitor dirty via markVisitorDirty(entry.id)",
  );
  assert.ok(
    !movesBranch.includes('syncVisitors'),
    "case 'moves' must not call districtMap.syncVisitors()",
  );
  assert.ok(
    movesBranch.includes('world.update(entry)'),
    "case 'moves' must preserve world.update(entry)",
  );
  assert.ok(
    movesBranch.includes('scheduleRosterRefresh()'),
    "case 'moves' must preserve scheduleRosterRefresh()",
  );
});

test('modal-open 25 Hz movement of 1 visitor in a 24-player room executes O(moved) DOM ops without rewriting unchanged pin state', () => {
  const { doc, counters, resetCounters } = createMockDom();
  const prevDoc = globalThis.document;
  globalThis.document = doc;

  try {
    const { self, others } = makeRoomPlayers(23);
    const map = createDistrictMap({
      geometry: buildMapGeometry(),
      getSelf: () => self,
      getOthers: () => others,
      discoveredSpots: new Set(),
      triggeredEvents: new Set(),
    });

    map.syncVisitors();
    map.open({ tab: 'journal' });
    resetCounters();

    const v1 = others.get('v1');
    const baseX = v1.x;
    const baseNorth = v1.north;
    for (let i = 0; i < 25; i++) {
      v1.x = baseX + (i % 2 === 0 ? 0.05 : -0.05);
      v1.north = baseNorth + (i % 2 === 0 ? 0.05 : -0.05);
      map.markVisitorDirty('v1');
      map.flushVisitorMoves();
    }

    const totalDomOps =
      counters.createElementNS +
      counters.createElement +
      counters.replaceChildren +
      counters.setAttribute +
      counters.removeAttribute +
      counters.classListToggle;
    assert.ok(
      totalDomOps < 100,
      `expected < 100 DOM ops/sec for 1 moving visitor in a 24-player room, got ${totalDomOps}`,
    );
    assert.equal(
      counters.modalPinSetAttribute.get('tabindex') ?? 0,
      0,
      'unchanged visitor pin must not rewrite tabindex on move flush',
    );
    assert.equal(
      counters.modalPinRemoveAttribute.get('aria-hidden') ?? 0,
      0,
      'unchanged visitor pin must not remove aria-hidden repeatedly on move flush',
    );
    assert.equal(
      counters.modalPinClassListToggle,
      0,
      'unchanged visitor pin must not toggle selection/filter classes on move flush',
    );
  } finally {
    globalThis.document = prevDoc;
  }
});

test('tracked moving visitor with waypoint and open detail card triggers 0 replaceChildren, 0 createElementNS, and 0 offsetHeight reads when card content is unchanged', () => {
  const { doc, byId, counters, resetCounters } = createMockDom();
  const prevDoc = globalThis.document;
  globalThis.document = doc;

  try {
    const { self, others } = makeRoomPlayers(23);
    const map = createDistrictMap({
      geometry: buildMapGeometry(),
      getSelf: () => self,
      getOthers: () => others,
      discoveredSpots: new Set(),
      triggeredEvents: new Set(),
    });

    map.syncVisitors();
    map.open({ focusVisitorId: 'v1', tab: 'visitors' });
    byId.get('map-detail-waypoint').click();

    const modalWaypointGroup = byId.get('modal-map-waypoint').children[0];
    const [miniWaypointRing, miniWaypointDot] = byId.get('map-waypoint').children;
    assert.ok(modalWaypointGroup);
    assert.ok(miniWaypointRing);
    assert.ok(miniWaypointDot);

    resetCounters();

    const v1 = others.get('v1');
    const baseX = v1.x;
    const baseNorth = v1.north;
    for (let i = 0; i < 25; i++) {
      v1.x = baseX + (i % 2 === 0 ? 0.05 : -0.05);
      v1.north = baseNorth + (i % 2 === 0 ? 0.05 : -0.05);
      map.markVisitorDirty('v1');
      map.flushVisitorMoves();
    }

    assert.equal(counters.replaceChildren, 0, 'tracked move must trigger 0 replaceChildren calls');
    assert.equal(counters.createElementNS, 0, 'tracked move must trigger 0 createElementNS calls');
    assert.equal(
      counters.detailCardOffsetHeightReads,
      0,
      'unchanged tracked detail card must trigger 0 offsetHeight forced layout reads',
    );
    assert.equal(
      counters.detailCardHeightWrites,
      0,
      'unchanged tracked detail card must trigger 0 --detail-card-height writes',
    );
    assert.equal(byId.get('modal-map-waypoint').children[0], modalWaypointGroup);
    assert.equal(byId.get('map-waypoint').children[0], miniWaypointRing);
    assert.equal(byId.get('map-waypoint').children[1], miniWaypointDot);
    assert.equal(
      modalWaypointGroup.getAttribute('transform'),
      `translate(${v1.x.toFixed(2)} ${(-v1.north).toFixed(2)})`,
    );
    assert.equal(miniWaypointRing.getAttribute('cx'), v1.x.toFixed(2));
    assert.equal(miniWaypointRing.getAttribute('cy'), v1.north.toFixed(2));
    assert.equal(miniWaypointDot.getAttribute('cx'), v1.x.toFixed(2));
    assert.equal(miniWaypointDot.getAttribute('cy'), v1.north.toFixed(2));

    // Clearing the waypoint removes mounted SVG nodes cleanly
    map.clearWaypoint();
    assert.equal(byId.get('modal-map-waypoint').children.length, 0);
    assert.equal(byId.get('map-waypoint').children.length, 0);
  } finally {
    globalThis.document = prevDoc;
  }
});

test('visitor pin localization is dirty-gated across moves and first arrival, and refreshLocale invalidates cached labels both open and closed', () => {
  const { doc, byId, counters, resetCounters } = createMockDom();
  const prevDoc = globalThis.document;
  globalThis.document = doc;
  setLocale('en');

  try {
    const { self, others } = makeRoomPlayers(2);
    const v1 = others.get('v1');
    v1.x = 0;
    v1.north = 74;
    v1.floor = 0.9;
    const v2 = others.get('v2');
    v2.x = -2;
    v2.north = 74;
    v2.floor = 0.9;

    const map = createDistrictMap({
      geometry: buildMapGeometry(),
      getSelf: () => self,
      getOthers: () => others,
      discoveredSpots: new Set(),
      triggeredEvents: new Set(),
    });

    map.syncVisitors();
    map.open({ tab: 'visitors' });

    // First arrival while modal is open: pinCoalescer.flush calls onMissingPin then onFlushPlayer
    // on the same frame; dirty-gating prevents duplicate aria-label/transform writes.
    resetCounters();
    others.set('v3', {
      id: 'v3',
      name: 'Visitor 3',
      color: '#ff9944',
      x: 2,
      north: 74,
      floor: 0.9,
      angle: 0,
    });
    map.markVisitorDirty('v3');
    map.flushVisitorMoves();

    const modalLayer = byId.get('modal-map-visitors');
    const v3Pin = modalLayer.children.find((el) => el.getAttribute('data-visitor-id') === 'v3');
    assert.ok(v3Pin, 'first-arrival move must create modal pin for new visitor');
    assert.equal(
      counters.modalPinSetAttribute.get('aria-label') ?? 0,
      1,
      'first arrival must write aria-label once (not duplicated by onFlushPlayer)',
    );
    assert.equal(
      counters.modalPinSetAttribute.get('transform') ?? 0,
      1,
      'first arrival must write transform once (not duplicated by onFlushPlayer)',
    );
    assert.equal(counters.sidebarReplaceChildren, 1, 'first arrival must rebuild sidebar once');

    // Steady-state move within same district and floor skips aria-label and elevation work
    resetCounters();
    v1.x += 0.2;
    v1.north += 0.2;
    map.markVisitorDirty('v1');
    map.flushVisitorMoves();

    assert.equal(
      counters.modalPinSetAttribute.get('aria-label') ?? 0,
      0,
      'same-district/floor move must not rewrite aria-label',
    );
    assert.equal(
      counters.modalPinSetAttribute.get('transform') ?? 0,
      1,
      'move must write modal pin transform once (from applyTransform, not duplicated in ensureModalVisitorPin)',
    );
    assert.equal(counters.sidebarReplaceChildren, 0);

    const v1Pin = modalLayer.children.find((el) => el.getAttribute('data-visitor-id') === 'v1');
    const enAriaLabel = v1Pin.getAttribute('aria-label');
    assert.match(enAriaLabel, /^Visitor 1, /);

    // Switching locale while modal is open must invalidate cached aria-label even with unchanged coords
    resetCounters();
    setLocale('ko');
    map.refreshLocale();
    const koAriaLabel = v1Pin.getAttribute('aria-label');
    assert.notEqual(
      koAriaLabel,
      enAriaLabel,
      'refreshLocale must update cached visitor pin aria-label when coordinates are unchanged',
    );
    assert.match(
      koAriaLabel,
      /[가-힣]/,
      'Korean locale refresh must localize district in aria-label',
    );
    assert.ok(
      (counters.modalPinSetAttribute.get('aria-label') ?? 0) >= 3,
      'refreshLocale must rewrite aria-label on existing modal visitor pins',
    );

    // Switching locale while modal is closed must invalidate cached aria-label on next open()
    map.close({ restoreFocus: false });
    setLocale('en');
    map.refreshLocale();
    resetCounters();
    map.open({ tab: 'visitors' });
    assert.equal(
      v1Pin.getAttribute('aria-label'),
      enAriaLabel,
      'reopening modal after a closed-state refreshLocale must restore English aria-label',
    );
  } finally {
    setLocale('en');
    globalThis.document = prevDoc;
  }
});

test('districtMap.open rebuilds the visitor sidebar once across tab and focusVisitorId options', () => {
  const { doc, byId, counters, resetCounters } = createMockDom();
  const prevDoc = globalThis.document;
  globalThis.document = doc;

  try {
    // 1. open({ tab: 'visitors' }) -> 1 sidebar rebuild
    {
      const { self, others } = makeRoomPlayers(4);
      const map = createDistrictMap({
        geometry: buildMapGeometry(),
        getSelf: () => self,
        getOthers: () => others,
        discoveredSpots: new Set(),
        triggeredEvents: new Set(),
      });
      map.syncVisitors();
      resetCounters();
      map.open({ tab: 'visitors' });
      assert.equal(
        counters.sidebarReplaceChildren,
        1,
        "open({ tab: 'visitors' }) must rebuild the visitor sidebar exactly once",
      );
      assert.equal(byId.get('map-tab-visitors').getAttribute('aria-selected'), 'true');
      assert.equal(byId.get('map-panel-visitors').hidden, false);
      map.close({ restoreFocus: false });
    }

    // 2. open({ focusVisitorId, tab: 'visitors' }) -> 1 sidebar rebuild, visitor selected
    {
      const {
        doc: doc2,
        byId: byId2,
        counters: counters2,
        resetCounters: reset2,
      } = createMockDom();
      globalThis.document = doc2;
      const { self, others } = makeRoomPlayers(4);
      const map = createDistrictMap({
        geometry: buildMapGeometry(),
        getSelf: () => self,
        getOthers: () => others,
        discoveredSpots: new Set(),
        triggeredEvents: new Set(),
      });
      map.syncVisitors();
      reset2();
      map.open({ focusVisitorId: 'v2', tab: 'visitors' });
      assert.equal(
        counters2.sidebarReplaceChildren,
        1,
        "open({ focusVisitorId, tab: 'visitors' }) must rebuild the visitor sidebar exactly once",
      );
      assert.equal(byId2.get('map-tab-visitors').getAttribute('aria-selected'), 'true');
      assert.equal(byId2.get('map-detail-card').hidden, false);
      assert.equal(byId2.get('map-detail-title').textContent, 'Visitor 2');
      assert.equal(doc2.activeElement, byId2.get('district-map-close'));
    }

    // 3. open({ focusVisitorId }) without explicit tab -> switches to visitors tab with 1 rebuild
    {
      const {
        doc: doc3,
        byId: byId3,
        counters: counters3,
        resetCounters: reset3,
      } = createMockDom();
      globalThis.document = doc3;
      const { self, others } = makeRoomPlayers(4);
      const map = createDistrictMap({
        geometry: buildMapGeometry(),
        getSelf: () => self,
        getOthers: () => others,
        discoveredSpots: new Set(),
        triggeredEvents: new Set(),
      });
      map.syncVisitors();
      reset3();
      map.open({ focusVisitorId: 'v1' });
      assert.equal(
        counters3.sidebarReplaceChildren,
        1,
        'open({ focusVisitorId }) must rebuild the visitor sidebar exactly once',
      );
      assert.equal(byId3.get('map-tab-visitors').getAttribute('aria-selected'), 'true');
      assert.equal(byId3.get('map-panel-visitors').hidden, false);
      assert.equal(byId3.get('map-detail-title').textContent, 'Visitor 1');
    }

    // 4. Static check: open() uses syncTabUI and renderSidebar gating instead of redundant setTab()
    const mapSource = fs.readFileSync(new URL('../src/district-map.js', import.meta.url), 'utf8');
    const openFn = mapSource.match(/function open\([\s\S]*?\n {2}\}/)?.[0] ?? '';
    assert.ok(openFn.length > 0, 'expected function open(...) in src/district-map.js');
    assert.ok(openFn.includes('syncTabUI(targetTab)'), 'open() must call syncTabUI(targetTab)');
    assert.ok(
      openFn.includes('syncVisitors({ renderSidebar: !focusTarget })'),
      'open() must skip the first sidebar render when focusTarget exists',
    );
    assert.equal(
      openFn.includes('setTab('),
      false,
      'open() must not call setTab() to avoid duplicate sidebar renders',
    );
  } finally {
    globalThis.document = prevDoc;
  }
});

test('src/hud-session.js arrive() syncs visitors once via updatePresence on room switch and reconnect', () => {
  const hudSource = fs.readFileSync(new URL('../src/hud-session.js', import.meta.url), 'utf8');
  const arriveFn = hudSource.match(/function arrive\([\s\S]*?\n {2}\}/)?.[0] ?? '';
  assert.ok(arriveFn.length > 0, 'expected function arrive(...) in src/hud-session.js');
  assert.ok(
    arriveFn.includes('updatePresence({ refreshExisting: isReconnect })'),
    'arrive() must call updatePresence({ refreshExisting: isReconnect })',
  );
  const directSyncMatches = arriveFn.match(/syncVisitors\s*\(/g) ?? [];
  assert.equal(
    directSyncMatches.length,
    0,
    `arrive() must not call districtMap.syncVisitors() directly (updatePresence already syncs visitors); found ${directSyncMatches.length}`,
  );
});

test('unified transit hub pins render 71 non-station landmarks + 10 transit pins and reflect station discovery state', () => {
  const { doc, byId } = createMockDom();
  const prevDoc = globalThis.document;
  globalThis.document = doc;

  try {
    setLocale('en');
    const self = { id: 'self', name: 'Self', color: '#ffcb47', x: 0, north: 0, floor: 0, angle: 0 };
    const discoveredSpots = new Set();
    const map = createDistrictMap({
      geometry: buildMapGeometry(),
      getSelf: () => self,
      getOthers: () => new Map(),
      discoveredSpots,
      triggeredEvents: new Set(),
    });

    map.open();

    const landmarkPins = byId.get('modal-map-landmarks').children;
    const transitPins = byId.get('modal-map-transit').children;
    const stationSpotIds = new Set(
      districtData.spots.filter((s) => s.kind === 'station').map((s) => s.id),
    );
    assert.equal(stationSpotIds.size, worldCounts.stationSpots);
    assert.equal(
      landmarkPins.length,
      worldCounts.nonStationSpots,
      `modalLandmarksLayer must contain ${worldCounts.nonStationSpots} non-station pins`,
    );
    assert.equal(
      transitPins.length,
      worldCounts.transitPlatforms,
      `modalTransitLayer must contain ${worldCounts.transitPlatforms} transit hub pins`,
    );
    for (const pin of landmarkPins) {
      assert.equal(
        stationSpotIds.has(pin.getAttribute('data-pin-id')),
        false,
        `station spot ${pin.getAttribute('data-pin-id')} must not be rendered in modalLandmarksLayer`,
      );
    }

    // All 10 transit pins link to a station spot, start undiscovered, and include Undiscovered
    // in aria-label.
    for (const pin of transitPins) {
      assert.equal(pin.classList.contains('is-discovered'), false);
      const label = pin.getAttribute('aria-label') ?? '';
      assert.ok(label.includes('Undiscovered'), `expected Undiscovered in aria-label: ${label}`);
    }
    assert.equal(
      byId.get('journal-landmark-count').textContent,
      formatProgress(0, worldCounts.spots),
    );

    // Discovering multi-platform station-crown-hub updates both Crown Hub cable-car pins and journal count
    discoveredSpots.add('station-crown-hub');
    map.syncProgress();

    const crownPins = transitPins.filter((pin) => {
      const id = pin.getAttribute('data-pin-id');
      return id === 'teleferico-norte:start' || id === 'teleferico-este:start';
    });
    assert.equal(crownPins.length, 2, 'expected both Crown Hub cable-car line pins');
    const crownTransforms = new Set(crownPins.map((pin) => pin.getAttribute('transform')));
    assert.equal(
      crownTransforms.size,
      2,
      'Crown Hub twin Cable Car pins must be horizontally offset at distinct positions',
    );
    const hasPinLabel = (node) =>
      node.classList.contains('pin-label') || node.children.some((child) => hasPinLabel(child));
    const crownLabels = crownPins.filter((pin) => hasPinLabel(pin));
    assert.equal(
      crownLabels.length,
      1,
      'Crown Hub twin Cable Car pins must render exactly one shared hub label',
    );
    for (const pin of crownPins) {
      assert.equal(pin.getAttribute('tabindex'), '0');
      assert.equal(pin.classList.contains('is-discovered'), true);
      const label = pin.getAttribute('aria-label') ?? '';
      assert.ok(label.includes('Cable Car Terminal'), `expected station type in: ${label}`);
      assert.ok(label.includes('Discovered'), `expected Discovered in: ${label}`);
      assert.equal(label.includes('Undiscovered'), false);
    }
    assert.equal(
      byId.get('journal-landmark-count').textContent,
      formatProgress(1, worldCounts.spots),
    );

    // SVG painter's order must render modal-map-transit after modal-map-landmarks
    const landmarksLayerIdx = DISTRICT_MAP_MODAL_HTML.indexOf('id="modal-map-landmarks"');
    const transitLayerIdx = DISTRICT_MAP_MODAL_HTML.indexOf('id="modal-map-transit"');
    assert.ok(landmarksLayerIdx !== -1 && transitLayerIdx !== -1);
    assert.ok(
      landmarksLayerIdx < transitLayerIdx,
      'modal-map-transit must appear after modal-map-landmarks so transit pins paint and receive pointer events above landmarks',
    );

    // Undiscovered stations remain unmarked
    const centralPin = transitPins.find(
      (pin) => pin.getAttribute('data-pin-id') === 'trolley:central',
    );
    assert.ok(centralPin);
    assert.equal(centralPin.classList.contains('is-discovered'), false);
    assert.ok((centralPin.getAttribute('aria-label') ?? '').includes('Trolley Station'));
    assert.ok((centralPin.getAttribute('aria-label') ?? '').includes('Undiscovered'));
  } finally {
    setLocale('en');
    globalThis.document = prevDoc;
  }
});

function createStackedPinHarness({ rect = { width: 744, height: 520 } } = {}) {
  const { doc, byId } = createMockDom();
  const extraIds = [
    ['modal-map-clusters', 'g', false],
    ['map-pin-picker', 'div', true],
    ['map-pin-picker-title', 'strong', false],
    ['map-pin-picker-close', 'button', false],
    ['map-pin-picker-list', 'div', false],
    ['map-search', 'input', false],
    ['map-search-clear', 'button', true],
    ['map-pan-north', 'button', false],
    ['map-pan-south', 'button', false],
    ['map-pan-west', 'button', false],
    ['map-pan-east', 'button', false],
  ];
  for (const [id, tag, hidden] of extraIds) {
    if (byId.has(id)) continue;
    const el = doc.createElement(tag);
    el.setAttribute('id', id);
    el.hidden = hidden;
    byId.set(id, el);
    doc.body.append(el);
  }
  const modal = byId.get('district-map-modal');
  const stage = byId.get('district-map-stage');
  const svg = byId.get('district-map-svg');
  const picker = byId.get('map-pin-picker');
  const pickerList = byId.get('map-pin-picker-list');
  const pickerClose = byId.get('map-pin-picker-close');
  const pickerTitle = byId.get('map-pin-picker-title');
  modal.append(stage, byId.get('map-filter-bar'), byId.get('map-search'));
  stage.append(svg, picker, byId.get('map-detail-card'));
  picker.append(pickerTitle, pickerClose, pickerList);
  svg.append(
    byId.get('modal-map-regions'),
    byId.get('modal-map-landmarks'),
    byId.get('modal-map-transit'),
    byId.get('modal-map-clusters'),
    byId.get('modal-map-visitors'),
    byId.get('modal-map-waypoint'),
    byId.get('modal-map-self'),
  );

  let currentRect = { left: 0, top: 0, ...rect };
  svg.getBoundingClientRect = () => currentRect;
  stage.getBoundingClientRect = () => currentRect;

  // Populate filter chips so setFilter can toggle active state
  const filterBar = byId.get('map-filter-bar');
  for (const filterId of ['all', 'transit', 'cafes', 'shrines', 'shops']) {
    const chip = doc.createElement('button');
    chip.classList.add('map-filter-chip');
    chip.dataset.filter = filterId;
    chip.closest = (sel) => (sel === '.map-filter-chip' ? chip : null);
    filterBar.append(chip);
  }
  filterBar.querySelectorAll = (sel) => (sel === '.map-filter-chip' ? filterBar.children : []);

  return {
    doc,
    byId,
    setRect(nextRect) {
      currentRect = { left: 0, top: 0, ...nextRect };
    },
  };
}

function parseTranslateCoords(el) {
  const match = (el.getAttribute('transform') ?? '').match(
    /translate\(\s*([-\d.]+)\s+([-\d.]+)\s*\)/,
  );
  assert.ok(match, `expected translate() transform on pin ${el.getAttribute('data-pin-id')}`);
  return { x: Number(match[1]), y: Number(match[2]) };
}

test('all static pins in shared/district.json are reachable at zoom 1.0, 2.3, and 6.0 on desktop (744x520) and touch (360x300)', () => {
  const prevDoc = globalThis.document;
  const geometry = buildMapGeometry();
  const { vbW, vbH } = geometry.bounds;
  const viewports = [
    { name: 'desktop', width: 744, height: 520, isTouch: false },
    { name: 'touch', width: 360, height: 300, isTouch: true },
  ];
  const zoomLevels = [1.0, 2.3, 6.0];
  const mustVerifyIds = [
    'spot-east-hills-central-overlook',
    'spot-east-hills-lantern-step',
    'spot-west-hills-summit-terrace',
    'casa-arco-w',
  ];

  try {
    setLocale('en');
    for (const vp of viewports) {
      const { doc, byId } = createStackedPinHarness({
        rect: { width: vp.width, height: vp.height },
      });
      globalThis.document = doc;
      const map = createDistrictMap({
        geometry,
        getSelf: () => ({
          id: 'self',
          name: 'Miguel',
          color: '#ffd166',
          x: 0,
          north: 0,
          floor: 0,
          angle: 0,
        }),
        getOthers: () => new Map(),
        discoveredSpots: new Set(),
        triggeredEvents: new Set(),
      });
      map.open();

      const landmarkPins = byId.get('modal-map-landmarks').children;
      const transitPins = byId.get('modal-map-transit').children;
      // Painter's order: landmarks painted first, transit painted on top
      const paintedPins = [
        ...landmarkPins.map((el) => ({
          kind: 'spot',
          id: el.getAttribute('data-pin-id'),
          el,
          hitRadius: 11,
          ...parseTranslateCoords(el),
        })),
        ...transitPins.map((el) => ({
          kind: 'transit',
          id: el.getAttribute('data-pin-id'),
          el,
          hitRadius: 12,
          ...parseTranslateCoords(el),
        })),
      ];
      assert.ok(
        paintedPins.length >= 65,
        `expected at least 65 static pins, got ${paintedPins.length}`,
      );

      // Verify exact co-located East Hills landmarks fanned out deterministically with anchor ticks
      const overlookPin = landmarkPins.find(
        (p) => p.getAttribute('data-pin-id') === 'spot-east-hills-central-overlook',
      );
      const lanternPin = landmarkPins.find(
        (p) => p.getAttribute('data-pin-id') === 'spot-east-hills-lantern-step',
      );
      assert.ok(overlookPin && lanternPin);
      assert.notEqual(
        overlookPin.getAttribute('transform'),
        lanternPin.getAttribute('transform'),
        'co-located East Hills landmarks must have distinct deterministic visual offsets',
      );
      assert.ok(
        overlookPin.children.some((c) => c.classList.contains('pin-anchor-tick')),
        'offset landmark pin must render an anchor tick back to its true coordinate',
      );

      for (const targetZoom of zoomLevels) {
        // Reset and step zoom via zoom-in clicks until reaching targetZoom
        byId.get('map-zoom-reset').dispatchEvent('click');
        let curZoom = 1;
        while (curZoom < targetZoom - 0.05) {
          byId.get('map-zoom-in').dispatchEvent('click');
          curZoom = Math.min(6, Number((curZoom * 1.4).toFixed(2)));
        }

        const svg = byId.get('district-map-svg');
        const pinScale = Number(svg.style.getPropertyValue('--pin-scale') || '1');
        const hitScale = Number(
          svg.style.getPropertyValue(vp.isTouch ? '--pin-hit-scale' : '--pin-hit-scale-desktop') ||
            '1',
        );
        const w = vbW / curZoom;
        const h = vbH / curZoom;
        assert.ok(w > 0 && h > 0);

        const picker = byId.get('map-pin-picker');
        const pickerList = byId.get('map-pin-picker-list');
        const detailCard = byId.get('map-detail-card');
        const detailTitle = byId.get('map-detail-title');

        const verifiedMustIds = new Set();

        for (const target of paintedPins) {
          // Simulate pointer hit at target pin's center in SVG painter's order (topmost painted pin wins)
          let topmostHit = null;
          for (let i = paintedPins.length - 1; i >= 0; i -= 1) {
            const candidate = paintedPins[i];
            const effR = candidate.hitRadius * pinScale * hitScale;
            if (Math.hypot(candidate.x - target.x, candidate.y - target.y) <= effR) {
              topmostHit = candidate;
              break;
            }
          }
          assert.ok(
            topmostHit,
            `expected at least one hit circle covering ${target.id} at ${vp.name} zoom ${curZoom}`,
          );

          byId.get('district-map-stage').dispatchEvent('pointerdown', {
            pointerType: vp.isTouch ? 'touch' : 'mouse',
            button: 0,
            target: topmostHit.el,
          });
          topmostHit.el.dispatchEvent('click');

          if (picker.hidden) {
            // Direct selection must have selected the target pin itself
            assert.equal(detailCard.hidden, false);
            assert.equal(
              topmostHit.id,
              target.id,
              `direct click for ${target.id} at ${vp.name} zoom ${curZoom} must select ${target.id}, not ${topmostHit.id}`,
            );
          } else {
            // Stacked picker must contain the target pin and selecting it opens its detail card
            const matchingBtn = pickerList.children.find(
              (btn) => btn.dataset.pinKind === target.kind && btn.dataset.pinId === target.id,
            );
            assert.ok(
              matchingBtn,
              `picker at ${vp.name} zoom ${curZoom} must list ${target.kind}:${target.id} when clicking topmost occluder ${topmostHit.id}`,
            );
            matchingBtn.dispatchEvent('click');
            assert.equal(picker.hidden, true, 'selecting a picker item must close the picker');
            assert.equal(detailCard.hidden, false, 'selecting a picker item must open detail card');
            assert.ok(detailTitle.textContent.length > 0);
          }

          if (mustVerifyIds.includes(target.id)) {
            verifiedMustIds.add(target.id);
          }
        }

        for (const id of mustVerifyIds) {
          assert.ok(
            verifiedMustIds.has(id),
            `must verify reachability of ${id} at ${vp.name} zoom ${curZoom}`,
          );
        }
      }
    }
  } finally {
    setLocale('en');
    globalThis.document = prevDoc;
  }
});

test('isolated pins select directly, stacked picker sorts by elevation, updates badges on filter/search/zoom, and supports keyboard navigation and auto-dismiss', () => {
  const prevDoc = globalThis.document;
  const announcements = [];
  try {
    setLocale('en');
    const { doc, byId } = createStackedPinHarness({ rect: { width: 744, height: 520 } });
    globalThis.document = doc;
    const discoveredSpots = new Set(['spot-east-hills-lantern-step']);
    const map = createDistrictMap({
      geometry: buildMapGeometry(),
      getSelf: () => ({
        id: 'self',
        name: 'Miguel',
        color: '#ffd166',
        x: 0,
        north: 0,
        floor: 0,
        angle: 0,
      }),
      getOthers: () => new Map(),
      discoveredSpots,
      triggeredEvents: new Set(),
      announcer: {
        announce(msg) {
          announcements.push(msg);
        },
      },
    });
    map.open();

    const picker = byId.get('map-pin-picker');
    const pickerTitle = byId.get('map-pin-picker-title');
    const pickerList = byId.get('map-pin-picker-list');
    const detailCard = byId.get('map-detail-card');
    const detailTitle = byId.get('map-detail-title');
    const clustersLayer = byId.get('modal-map-clusters');
    const landmarkPins = byId.get('modal-map-landmarks').children;

    // 1. Stack indicator badges are rendered at default zoom
    const initialBadgeCount = clustersLayer.children.length;
    assert.ok(
      initialBadgeCount > 0,
      'expected compact stack indicator badges on overlapping clusters',
    );

    // 2. Clicking an isolated pin opens #map-detail-card directly without opening the picker
    const isolatedPin = landmarkPins.find((p) => {
      const label = p.getAttribute('aria-label') ?? '';
      return !label.includes('overlapping');
    });
    assert.ok(isolatedPin, 'expected at least one isolated static pin at desktop zoom 1.0');
    isolatedPin.dispatchEvent('click');
    assert.equal(picker.hidden, true, 'isolated pin must not open stacked picker');
    assert.equal(detailCard.hidden, false, 'isolated pin must open detail card directly');

    // 3. Clicking East Hills co-located cluster opens elevation-sorted picker (12.6m above 1.8m)
    const overlookPin = landmarkPins.find(
      (p) => p.getAttribute('data-pin-id') === 'spot-east-hills-central-overlook',
    );
    assert.ok(overlookPin);
    assert.ok(
      (overlookPin.getAttribute('aria-label') ?? '').includes('Elev. +12.6m'),
      'pin aria-label must announce formatted elevation',
    );
    assert.ok(
      (overlookPin.getAttribute('aria-label') ?? '').includes('overlapping'),
      'stacked pin aria-label must announce stack state',
    );

    overlookPin.dispatchEvent('click');
    assert.equal(picker.hidden, false, 'overlapping cluster must open stacked picker');
    assert.ok(pickerTitle.textContent.includes('By elevation'));

    const itemIds = pickerList.children.map((btn) => btn.dataset.pinId);
    const overlookIdx = itemIds.indexOf('spot-east-hills-central-overlook');
    const lanternIdx = itemIds.indexOf('spot-east-hills-lantern-step');
    assert.ok(
      overlookIdx !== -1 && lanternIdx !== -1,
      'picker must list both East Hills landmarks',
    );
    assert.ok(
      overlookIdx < lanternIdx,
      'higher-elevation East Hills Central Overlook (+12.6m) must appear above East Hills Lantern Step (+1.8m)',
    );
    assert.ok(
      pickerList.children[overlookIdx].children[1].textContent.includes('+12.6m'),
      'picker row must show formatted elevation',
    );
    assert.ok(
      pickerList.children[lanternIdx].children[0].children[1].textContent.includes('Discovered'),
      'picker row must show discovery status',
    );
    assert.equal(
      doc.activeElement,
      pickerList.children[0],
      'opening picker must move focus to first entry',
    );
    assert.ok(
      announcements.some((m) => m.includes('overlapping places')),
      'opening picker must announce overlapping count',
    );

    // 4. Keyboard navigation: ArrowDown, ArrowUp, Escape restores focus to trigger pin
    picker.dispatchEvent('keydown', { key: 'ArrowDown' });
    assert.equal(doc.activeElement, pickerList.children[1], 'ArrowDown must advance focus');
    picker.dispatchEvent('keydown', { key: 'ArrowUp' });
    assert.equal(doc.activeElement, pickerList.children[0], 'ArrowUp must move focus back');
    picker.dispatchEvent('keydown', { key: 'Escape' });
    assert.equal(picker.hidden, true, 'Escape must close picker');
    assert.equal(doc.activeElement, overlookPin, 'Escape must restore focus to triggering pin');

    // 5. Enter on focused picker item selects it and opens detail card
    overlookPin.dispatchEvent('keydown', { key: 'Enter' });
    assert.equal(picker.hidden, false, 'Enter on stacked pin must open picker');
    pickerList.children[overlookIdx].dispatchEvent('click');
    assert.equal(picker.hidden, true);
    assert.equal(detailCard.hidden, false);
    assert.ok(detailTitle.textContent.includes('Overlook'));

    // 5b. Layered Escape: with both detail card and pin picker open, first Escape closes only picker,
    // second Escape dismisses detail card, and third Escape does not stop propagation
    const modal = byId.get('district-map-modal');
    overlookPin.dispatchEvent('click');
    assert.equal(
      picker.hidden,
      false,
      'clicking stacked pin re-opens picker while detail card stays open',
    );
    assert.equal(detailCard.hidden, false);
    let stoppedCount = 0;
    modal.dispatchEvent('keydown', {
      key: 'Escape',
      stopPropagation() {
        stoppedCount += 1;
      },
    });
    assert.equal(stoppedCount, 1, 'first Escape must stopPropagation to close picker only');
    assert.equal(picker.hidden, true, 'first Escape must close pin picker');
    assert.equal(detailCard.hidden, false, 'first Escape must keep detail card open');
    assert.equal(modal.hidden, false, 'first Escape must keep modal open');

    modal.dispatchEvent('keydown', {
      key: 'Escape',
      stopPropagation() {
        stoppedCount += 1;
      },
    });
    assert.equal(stoppedCount, 2, 'second Escape must stopPropagation to dismiss detail card');
    assert.equal(detailCard.hidden, true, 'second Escape must dismiss detail card');
    assert.equal(modal.hidden, false, 'second Escape must keep modal open');

    modal.dispatchEvent('keydown', {
      key: 'Escape',
      stopPropagation() {
        stoppedCount += 1;
      },
    });
    assert.equal(
      stoppedCount,
      2,
      'third Escape with no open sub-panel must not stopPropagation so modal can close',
    );

    // 6. Auto-dismiss on zoom, pan, filter change, outside click, and modal close
    overlookPin.dispatchEvent('click');
    assert.equal(picker.hidden, false);
    byId.get('map-zoom-in').dispatchEvent('click');
    assert.equal(picker.hidden, true, 'zoom must auto-dismiss picker');

    overlookPin.dispatchEvent('click');
    assert.equal(picker.hidden, false);
    byId.get('map-pan-east').dispatchEvent('click');
    assert.equal(picker.hidden, true, 'pan must auto-dismiss picker');

    overlookPin.dispatchEvent('click');
    assert.equal(picker.hidden, false);
    const transitChip = byId
      .get('map-filter-bar')
      .children.find((c) => c.dataset.filter === 'transit');
    byId.get('map-filter-bar').dispatchEvent('click', { target: transitChip });
    assert.equal(picker.hidden, true, 'filter change must auto-dismiss picker');
    assert.ok(
      clustersLayer.children.length < initialBadgeCount,
      'stack indicator badges must update when category filter changes',
    );

    // Restore All filter and test outside click + modal close dismissal
    const allChip = byId.get('map-filter-bar').children.find((c) => c.dataset.filter === 'all');
    byId.get('map-filter-bar').dispatchEvent('click', { target: allChip });
    byId.get('map-zoom-reset').dispatchEvent('click');

    overlookPin.dispatchEvent('click');
    assert.equal(picker.hidden, false);
    byId.get('district-map-modal').dispatchEvent('click', {
      target: byId.get('district-map-stage'),
    });
    assert.equal(picker.hidden, true, 'outside click must auto-dismiss picker');

    overlookPin.dispatchEvent('click');
    assert.equal(picker.hidden, false);
    map.close();
    assert.equal(picker.hidden, true, 'modal close must auto-dismiss picker');
  } finally {
    setLocale('en');
    globalThis.document = prevDoc;
  }
});

test('250ms character pin refreshes on Residents and Alebrijes views perform 0 static-pin DOM calls and 0 window.matchMedia calls', () => {
  const { doc, byId } = createMockDom();
  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;
  let matchMediaCalls = 0;
  globalThis.document = doc;
  globalThis.window = {
    matchMedia: () => {
      matchMediaCalls += 1;
      return { matches: false, addEventListener() {}, removeEventListener() {} };
    },
  };

  try {
    const svg = byId.get('district-map-svg');
    for (const layerId of ['modal-map-npcs', 'modal-map-alebrijes']) {
      if (!byId.get(layerId)) {
        const layer = doc.createElementNS('http://www.w3.org/2000/svg', 'g');
        layer.setAttribute('id', layerId);
        svg.append(layer);
      }
    }
    const filterBar = byId.get('map-filter-bar');
    for (const filterId of ['all', 'npcs', 'alebrijes']) {
      const chip = doc.createElement('button');
      chip.classList.add('map-filter-chip');
      chip.dataset.filter = filterId;
      chip.closest = (sel) => (sel === '.map-filter-chip' ? chip : null);
      filterBar.append(chip);
    }
    filterBar.querySelectorAll = (sel) => (sel === '.map-filter-chip' ? filterBar.children : []);

    const self = {
      id: 'self',
      name: 'Miguel',
      color: '#ffd166',
      x: 0,
      north: 74,
      floor: 0.9,
      angle: 0,
    };
    const liveNpcs = districtData.npcs.map((n) => ({
      id: n.id,
      x: n.path?.[0]?.[0] ?? n.x ?? 0,
      north: n.path?.[0]?.[1] ?? n.north ?? 0,
      floor: n.floor ?? 0,
    }));
    const liveAlebrijes = districtData.alebrijes.map((a) => ({
      id: a.id,
      x: a.cx,
      north: -a.cz,
      floor: a.cy,
    }));

    const map = createDistrictMap({
      geometry: buildMapGeometry(),
      getSelf: () => self,
      getOthers: () => new Map(),
      getNpcs: () => liveNpcs,
      getAlebrijes: () => liveAlebrijes,
      discoveredSpots: new Set(),
      triggeredEvents: new Set(),
    });

    map.open();

    // Instrument every rendered static landmark and transit pin for DOM mutations/queries
    let staticPinDomOps = 0;
    const instrumentStaticPin = (el) => {
      const origToggle = el.classList.toggle.bind(el.classList);
      el.classList.toggle = (...args) => {
        staticPinDomOps += 1;
        return origToggle(...args);
      };
      const origSetAttr = el.setAttribute.bind(el);
      el.setAttribute = (...args) => {
        staticPinDomOps += 1;
        return origSetAttr(...args);
      };
      const origRemoveAttr = el.removeAttribute.bind(el);
      el.removeAttribute = (...args) => {
        staticPinDomOps += 1;
        return origRemoveAttr(...args);
      };
      const origQuery = el.querySelector.bind(el);
      el.querySelector = (...args) => {
        staticPinDomOps += 1;
        return origQuery(...args);
      };
    };
    const landmarksLayer = byId.get('modal-map-landmarks');
    const transitLayer = byId.get('modal-map-transit');
    assert.ok(landmarksLayer.children.length > 0);
    assert.ok(transitLayer.children.length > 0);
    for (const el of landmarksLayer.children) instrumentStaticPin(el);
    for (const el of transitLayer.children) instrumentStaticPin(el);

    // 1. Residents view 250ms refresh
    const npcsChip = filterBar.children.find((c) => c.dataset.filter === 'npcs');
    filterBar.dispatchEvent('click', { target: npcsChip });
    const npcPin = byId
      .get('modal-map-npcs')
      .children.find((c) => c.getAttribute('data-pin-id') === liveNpcs[0].id);
    assert.ok(npcPin, 'expected rendered Resident pin');

    staticPinDomOps = 0;
    matchMediaCalls = 0;
    liveNpcs[0].x += 3.5;
    liveNpcs[0].north -= 2.25;
    map.flushVisitorMoves(1000);
    assert.equal(
      npcPin.getAttribute('transform'),
      `translate(${liveNpcs[0].x.toFixed(2)} ${(-liveNpcs[0].north).toFixed(2)})`,
      'Resident pin transform must update on 250ms refresh',
    );
    assert.equal(
      staticPinDomOps,
      0,
      'Residents 250ms pin refresh must perform 0 static-pin DOM calls',
    );
    assert.equal(
      matchMediaCalls,
      0,
      'Residents 250ms pin refresh must perform 0 window.matchMedia calls',
    );

    // 2. Alebrijes view 250ms refresh
    const alebrijesChip = filterBar.children.find((c) => c.dataset.filter === 'alebrijes');
    filterBar.dispatchEvent('click', { target: alebrijesChip });
    const alPin = byId
      .get('modal-map-alebrijes')
      .children.find((c) => c.getAttribute('data-pin-id') === liveAlebrijes[0].id);
    assert.ok(alPin, 'expected rendered Alebrije pin');
    const beforeAlTransform = alPin.getAttribute('transform');

    staticPinDomOps = 0;
    matchMediaCalls = 0;
    liveAlebrijes[0].x = districtData.spots[0].x;
    liveAlebrijes[0].north = districtData.spots[0].north;
    liveAlebrijes[0].floor += 2.0;
    map.flushVisitorMoves(1300);
    assert.notEqual(
      alPin.getAttribute('transform'),
      beforeAlTransform,
      'Alebrije pin transform must update on 250ms refresh',
    );
    assert.equal(
      staticPinDomOps,
      0,
      'Alebrijes 250ms pin refresh must perform 0 static-pin DOM calls',
    );
    assert.equal(
      matchMediaCalls,
      0,
      'Alebrijes 250ms pin refresh must perform 0 window.matchMedia calls',
    );
  } finally {
    setLocale('en');
    globalThis.document = prevDoc;
    globalThis.window = prevWin;
  }
});
