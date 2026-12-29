import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import vm from 'node:vm';
import * as THREE from 'three';
import {
  alebrijes,
  floorAt,
  RUN_SPEED,
  resolveSlidingStep,
  WALK_SPEED,
} from '../shared/navigation.js';
import { isEnclosedLocation } from '../shared/navigation-shared.js';
import { createSoaringAlebrijes } from '../src/alebrijes.js';
import { createDistrictMap, resolveAlebrijeGroundPoint } from '../src/district-map.js';
import { setLocale, t } from '../src/i18n.js';
import { buildMapGeometry } from '../src/map-geometry.js';
import { createMotionController } from '../src/motion.js';
import { formatMinimapWaypointLabel, lerpAngle } from '../src/navigation-helpers.js';
import {
  computeFollowStep,
  computeOffscreenIndicator,
  computeWaypointMetrics,
  createWayfindingController,
  FOLLOW_BLOCKED_PAUSE_MS,
  FOLLOW_RUN_THRESHOLD,
  FOLLOW_STOP_DIST,
  WAYFINDING_MESSAGES,
} from '../src/wayfinding.js';

function createFakeElement(tag, id = '') {
  const attrs = new Map();
  const listeners = new Map();
  const classes = new Set();
  const el = {
    tagName: tag.toUpperCase(),
    id,
    hidden: false,
    disabled: false,
    textContent: '',
    value: '',
    checked: false,
    children: [],
    parentElement: null,
    dataset: {},
    style: {
      setProperty() {},
      removeProperty() {},
    },
    classList: {
      add(...names) {
        for (const n of names) classes.add(n);
      },
      remove(...names) {
        for (const n of names) classes.delete(n);
      },
      toggle(name, force) {
        if (force === undefined) {
          if (classes.has(name)) {
            classes.delete(name);
            return false;
          }
          classes.add(name);
          return true;
        }
        if (force) classes.add(name);
        else classes.delete(name);
        return Boolean(force);
      },
      contains(name) {
        return classes.has(name);
      },
    },
    setAttribute(name, value) {
      attrs.set(name, String(value));
      if (name === 'id') el.id = String(value);
      if (name === 'class') {
        classes.clear();
        for (const token of String(value).split(/\s+/).filter(Boolean)) classes.add(token);
      }
    },
    getAttribute(name) {
      return attrs.has(name) ? attrs.get(name) : null;
    },
    hasAttribute(name) {
      return attrs.has(name);
    },
    removeAttribute(name) {
      attrs.delete(name);
    },
    append(...nodes) {
      for (const node of nodes) {
        if (typeof node === 'object' && node !== null) {
          node.parentElement = el;
          el.children.push(node);
        }
      }
    },
    replaceChildren(...nodes) {
      el.children = [];
      el.append(...nodes);
    },
    remove() {
      if (!el.parentElement) return;
      const idx = el.parentElement.children.indexOf(el);
      if (idx >= 0) el.parentElement.children.splice(idx, 1);
      el.parentElement = null;
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    click() {
      for (const fn of listeners.get('click') ?? []) {
        fn({ target: el, currentTarget: el, preventDefault() {}, stopPropagation() {} });
      }
    },
    focus() {},
    contains(other) {
      if (other === el) return true;
      return el.children.some((child) => child.contains?.(other));
    },
    querySelector(selector) {
      if (selector.startsWith('.')) {
        const cls = selector.slice(1);
        for (const child of el.children) {
          if (child.classList?.contains(cls)) return child;
          const found = child.querySelector?.(selector);
          if (found) return found;
        }
      }
      return null;
    },
    querySelectorAll() {
      return [];
    },
    getBoundingClientRect() {
      return { left: 0, top: 0, width: 640, height: 480 };
    },
  };
  return el;
}

function createDistrictMapHarness() {
  const byId = new Map();
  const reg = (tag, id, hidden = false) => {
    const el = createFakeElement(tag, id);
    el.hidden = hidden;
    byId.set(id, el);
    return el;
  };

  const modal = reg('div', 'district-map-modal', true);
  reg('div', 'district-map-backdrop');
  reg('button', 'district-map-close');
  reg('div', 'district-map-stage');
  reg('svg', 'district-map-svg');
  reg('g', 'modal-map-regions');
  reg('g', 'modal-map-transit');
  reg('g', 'modal-map-landmarks');
  reg('g', 'modal-map-visitors');
  reg('g', 'modal-map-waypoint');
  const selfGroup = reg('g', 'modal-map-self');
  const selfArrow = createFakeElement('polygon');
  selfArrow.classList.add('self-arrow');
  selfGroup.append(selfArrow);
  reg('div', 'map-filter-bar');
  reg('button', 'map-pan-north');
  reg('button', 'map-pan-south');
  reg('button', 'map-pan-west');
  reg('button', 'map-pan-east');
  reg('button', 'map-zoom-in');
  reg('button', 'map-zoom-out');
  reg('button', 'map-zoom-reset');
  const detailCard = reg('div', 'map-detail-card', true);
  detailCard.append(
    reg('strong', 'map-detail-title'),
    reg('p', 'map-detail-meta'),
    reg('p', 'map-detail-extra', true),
    reg('button', 'map-detail-follow', true),
    reg('button', 'map-detail-warp', true),
    reg('button', 'map-detail-waypoint'),
    reg('button', 'map-detail-close'),
  );
  const tabBar = createFakeElement('div');
  tabBar.append(reg('button', 'map-tab-journal'), reg('button', 'map-tab-visitors'));
  reg('input', 'map-search');
  reg('button', 'map-search-clear', true);
  reg('div', 'map-panel-journal');
  reg('div', 'map-panel-visitors', true);
  reg('span', 'journal-landmark-count');
  reg('div', 'journal-landmark-bar');
  reg('span', 'journal-event-count');
  reg('div', 'journal-event-bar');
  reg('button', 'journal-view-landmarks');
  reg('button', 'journal-view-events');
  reg('select', 'journal-district-filter');
  reg('input', 'journal-undiscovered-only');
  reg('ul', 'journal-list');
  reg('ul', 'modal-visitors-list');
  reg('g', 'map-visitors');
  reg('g', 'map-waypoint');
  reg('span', 'route-waypoint', true);
  modal.append(detailCard, tabBar);

  const prevDoc = globalThis.document;
  globalThis.document = {
    getElementById: (id) => byId.get(id) ?? null,
    createElement: (tag) => createFakeElement(tag),
    createElementNS: (_ns, tag) => createFakeElement(tag),
    addEventListener() {},
    removeEventListener() {},
    activeElement: null,
  };

  return {
    byId,
    restore() {
      globalThis.document = prevDoc;
    },
  };
}

test('computeWaypointMetrics computes horizontal distance and elevation bands', () => {
  const self = { x: 0, north: 0, floor: 1.0 };
  const sameLevel = computeWaypointMetrics(self, { x: 3, north: 4, floor: 1.4 });
  assert.equal(sameLevel.distanceMeters, 5);
  assert.equal(sameLevel.elevationKind, 'same');

  const above = computeWaypointMetrics(self, { x: 0, north: 42, floor: 5.2 });
  assert.equal(above.distanceMeters, 42);
  assert.equal(above.elevationKind, 'above');
  assert.equal(above.elevationMeters, '4.2');

  const below = computeWaypointMetrics(self, { x: 6, north: 8, floor: -1.5 });
  assert.equal(below.distanceMeters, 10);
  assert.equal(below.elevationKind, 'below');
  assert.equal(below.elevationMeters, '2.5');
});

test('formatMinimapWaypointLabel includes live distance and strips subtitle', () => {
  assert.equal(formatMinimapWaypointLabel('Mateo · Plaza de la Música', 42.4), '✦ Mateo · 42 m');
  assert.equal(formatMinimapWaypointLabel('Crown Overlook', 0), '✦ Crown Overlook · 0 m');
  assert.equal(formatMinimapWaypointLabel('Crown Overlook', Number.NaN), '✦ Crown Overlook');
});

test('computeOffscreenIndicator hides in-frustum targets and clamps off-screen / behind targets', () => {
  const inView = computeOffscreenIndicator({
    viewX: 1,
    viewY: 0,
    viewZ: -10,
    ndcX: 0.2,
    ndcY: -0.1,
    width: 1280,
    height: 720,
  });
  assert.equal(inView.visible, false);

  const offRight = computeOffscreenIndicator({
    viewX: 15,
    viewY: 0,
    viewZ: -5,
    ndcX: 1.8,
    ndcY: 0,
    width: 1280,
    height: 720,
  });
  assert.equal(offRight.visible, true);
  assert.ok(offRight.x > 1200, `expected right edge x, got ${offRight.x}`);
  assert.ok(Math.abs(offRight.angleDeg) < 1, `expected angle ~0deg, got ${offRight.angleDeg}`);

  const behindLeft = computeOffscreenIndicator({
    viewX: -8,
    viewY: 0,
    viewZ: 10,
    ndcX: 0.5, // NDC is inverted when behind camera
    ndcY: 0,
    width: 1280,
    height: 720,
  });
  assert.equal(behindLeft.visible, true);
  assert.ok(behindLeft.x < 80, `expected left edge x when behind-left, got ${behindLeft.x}`);
  assert.ok(Math.abs(Math.abs(behindLeft.angleDeg) - 180) < 1);

  const directlyBehind = computeOffscreenIndicator({
    viewX: 0,
    viewY: 0,
    viewZ: 12,
    ndcX: 0,
    ndcY: 0,
    width: 1280,
    height: 720,
  });
  assert.equal(directlyBehind.visible, true);
  assert.ok(
    directlyBehind.y > 600,
    `expected bottom edge y when directly behind, got ${directlyBehind.y}`,
  );
});

test('computeFollowStep trails behind target, switches between walk and run, and stops at 2.5m', () => {
  const close = computeFollowStep({
    self: { x: 0, north: 0, angle: 0 },
    target: { x: 0, north: FOLLOW_STOP_DIST - 0.1, angle: 0 },
    dt: 0.1,
    walkSpeed: WALK_SPEED,
    runSpeed: RUN_SPEED,
    wasMoving: true,
  });
  assert.equal(close.shouldMove, false);

  const mid = computeFollowStep({
    self: { x: 0, north: 0, angle: 0 },
    target: { x: 0, north: 6, angle: 0 },
    dt: 0.1,
    walkSpeed: WALK_SPEED,
    runSpeed: RUN_SPEED,
    wasMoving: true,
  });
  assert.equal(mid.shouldMove, true);
  assert.equal(mid.running, false);
  assert.equal(mid.speed, WALK_SPEED);
  assert.ok(Math.abs(mid.angle) < 1e-4);

  const far = computeFollowStep({
    self: { x: 0, north: 0, angle: 0 },
    target: { x: 0, north: FOLLOW_RUN_THRESHOLD + 5, angle: 0 },
    dt: 0.1,
    walkSpeed: WALK_SPEED,
    runSpeed: RUN_SPEED,
    wasMoving: true,
  });
  assert.equal(far.shouldMove, true);
  assert.equal(far.running, true);
  assert.equal(far.speed, RUN_SPEED);
});

test('lerpAngle interpolates along shortest arc across pi boundary', () => {
  const result = lerpAngle(Math.PI - 0.1, -Math.PI + 0.1, 0.5);
  assert.ok(Math.abs(Math.abs(result) - Math.PI) < 0.01);
});

test('stepFollow slides along walls via resolveSlidingStep and pauses/resumes when fully blocked', () => {
  const fakeDoc = { getElementById: () => null };
  const self = { id: 'self', name: 'You', x: 0, north: 0, floor: 0, angle: 0 };
  const target = { id: 'p2', name: 'Mateo', x: 6, north: 6, floor: 0, angle: 0 };
  const others = new Map([[target.id, target]]);
  const world = {
    yaw: 0,
    faceToward: (x0, n0, x1, n1) => Math.atan2(x1 - x0, n1 - n0),
    getBeaconHost: () => null,
  };
  const toasts = [];
  const announcements = [];

  const controller = createWayfindingController({
    doc: fakeDoc,
    getSelf: () => self,
    getOthers: () => others,
    blockedPeers: new Set(),
    getWorld: () => world,
    getDistrictMap: () => null,
    ensureDistrictMap: () => Promise.resolve(null),
    isPhotoMode: () => false,
    isRiding: () => false,
    isSitting: () => false,
    clearSitting: () => {},
    areaFor: () => null,
    showToast: (title, detail) => toasts.push({ title, detail }),
    announcer: { announcePolite: (msg) => announcements.push(msg) },
    requestTeleport: () => {},
    onFollowUIUpdate: () => {},
    onAngleChanged: (yaw) => {
      self.angle = yaw;
      world.yaw = yaw;
    },
    onPlaceUpdate: () => {},
  });

  assert.equal(controller.startFollowing(target.id), true);

  // 1. Diagonal blocked by north wall (n1 > 0), X-only slide (n1 === 0) allowed
  const movedSteps = [];
  const slideMoveFloor = (_x0, _n0, _x1, n1, floor) => (n1 > 0 ? undefined : floor);
  controller.stepFollow({
    dt: 0.2,
    time: 1000,
    moveFloor: slideMoveFloor,
    resolveSlidingStep,
    canStand: () => true,
    walkSpeed: WALK_SPEED,
    runSpeed: RUN_SPEED,
    onStepMoved: (step) => {
      movedSteps.push(step);
      self.x = step.x;
      self.north = step.north;
      self.floor = step.floor;
      world.yaw = step.yaw;
    },
  });

  assert.equal(movedSteps.length, 1, 'should emit one slid step');
  assert.ok(movedSteps[0].x > 0, `expected positive X slide, got ${movedSteps[0].x}`);
  assert.equal(movedSteps[0].north, 0, 'north must remain clamped on X-only slide');
  assert.equal(movedSteps[0].floor, 0);
  assert.ok(Math.abs(movedSteps[0].moved - movedSteps[0].x) < 1e-9);

  // 2. Full block accumulates blockedMs until FOLLOW_BLOCKED_PAUSE_MS, then pauses and probes via moveFloor
  toasts.length = 0;
  announcements.length = 0;
  let blocked = true;
  const toggleMoveFloor = (_x0, _n0, _x1, _n1, floor) => (blocked ? undefined : floor);

  const halfPauseSec = FOLLOW_BLOCKED_PAUSE_MS / 2000;
  controller.stepFollow({
    dt: halfPauseSec,
    time: 1600,
    moveFloor: toggleMoveFloor,
    resolveSlidingStep,
    canStand: () => true,
    walkSpeed: WALK_SPEED,
    runSpeed: RUN_SPEED,
    onStepMoved: (step) => movedSteps.push(step),
  });
  assert.equal(movedSteps.length, 1, 'fully blocked step must not move');
  assert.equal(toasts.length, 0, 'should not pause before FOLLOW_BLOCKED_PAUSE_MS');

  controller.stepFollow({
    dt: halfPauseSec,
    time: 2200,
    moveFloor: toggleMoveFloor,
    resolveSlidingStep,
    canStand: () => true,
    walkSpeed: WALK_SPEED,
    runSpeed: RUN_SPEED,
    onStepMoved: (step) => movedSteps.push(step),
  });
  assert.equal(movedSteps.length, 1);
  assert.equal(toasts.length, 1, 'should emit blocked toast once blockedMs reaches threshold');

  // Unblock path and probe after >= 450ms -> clears paused state, next tick resumes movement
  blocked = false;
  controller.stepFollow({
    dt: 0.1,
    time: 2700,
    moveFloor: toggleMoveFloor,
    resolveSlidingStep,
    canStand: () => true,
    walkSpeed: WALK_SPEED,
    runSpeed: RUN_SPEED,
    onStepMoved: (step) => movedSteps.push(step),
  });
  assert.equal(movedSteps.length, 1, 'probe tick unpauses without moving yet');

  controller.stepFollow({
    dt: 0.1,
    time: 2800,
    moveFloor: toggleMoveFloor,
    resolveSlidingStep,
    canStand: () => true,
    walkSpeed: WALK_SPEED,
    runSpeed: RUN_SPEED,
    onStepMoved: (step) => movedSteps.push(step),
  });
  assert.equal(movedSteps.length, 2, 'subsequent tick after unpause resumes auto-follow movement');
});

test('District Map updates #route-waypoint with live distance, wires Follow toggle, and keeps followed visitor waypoint on arrival', () => {
  const harness = createDistrictMapHarness();
  try {
    setLocale('en');
    const self = { id: 'self', name: 'You', x: 0, north: 0, floor: 0, angle: 0 };
    const mateo = { id: 'p2', name: 'Mateo', x: 0, north: 42, floor: 4.2, angle: 0 };
    const others = new Map([[mateo.id, mateo]]);
    let followingId = null;
    const waypointEvents = [];
    const reachedEvents = [];

    const map = createDistrictMap({
      geometry: buildMapGeometry(),
      getSelf: () => self,
      getOthers: () => others,
      discoveredSpots: new Set(),
      triggeredEvents: new Set(),
      isFollowingVisitor: (id) => followingId === id,
      onToggleFollow: (id) => {
        followingId = followingId === id ? null : id;
      },
      onWaypointChange: (wp) => waypointEvents.push(wp ? { ...wp } : null),
      onWaypointReached: (wp) => reachedEvents.push(wp),
    });

    // Setting a visitor waypoint shows live distance in #route-waypoint
    map.setWaypoint({
      kind: 'visitor',
      id: mateo.id,
      title: mateo.name,
      x: mateo.x,
      north: mateo.north,
      floor: mateo.floor,
    });
    assert.equal(harness.byId.get('route-waypoint').hidden, false);
    assert.equal(harness.byId.get('route-waypoint').textContent, '✦ Mateo · 42 m');
    assert.equal(waypointEvents.length, 1);

    // Moving self updates live distance in #route-waypoint
    self.north = 20;
    map.syncSelf({ positionChanged: true });
    assert.equal(harness.byId.get('route-waypoint').textContent, '✦ Mateo · 22 m');

    // Open modal focused on Mateo -> #map-detail-follow is visible and toggles Follow
    map.open({ focusVisitorId: mateo.id, tab: 'visitors' });
    const followBtn = harness.byId.get('map-detail-follow');
    assert.equal(followBtn.hidden, false);
    assert.equal(followBtn.getAttribute('aria-pressed'), 'false');
    assert.equal(followBtn.textContent, t('follow.action'));
    assert.ok(followBtn.getAttribute('aria-label').startsWith(followBtn.textContent));

    followBtn.click();
    assert.equal(followingId, mateo.id);
    assert.equal(followBtn.getAttribute('aria-pressed'), 'true');
    assert.equal(followBtn.textContent, t('follow.active'));
    assert.ok(followBtn.getAttribute('aria-label').startsWith(followBtn.textContent));

    // While following Mateo, approaching within 2.5m does NOT clear the waypoint
    self.north = 40;
    self.floor = 4.2;
    assert.equal(map.checkWaypointReached(), false);
    assert.ok(
      map.getWaypoint(),
      'followed visitor waypoint must remain active at trailing distance',
    );
    assert.equal(reachedEvents.length, 0);

    // Korean locale Label in Name check
    setLocale('ko');
    map.refreshLocale();
    assert.equal(followBtn.textContent, t('follow.active'));
    assert.ok(
      followBtn.getAttribute('aria-label').startsWith(followBtn.textContent),
      '#map-detail-follow aria-label must start with visible text in KO',
    );

    // Stopping follow allows arrival to clear a located visitor waypoint
    followBtn.click();
    assert.equal(followingId, null);
    assert.equal(map.checkWaypointReached(), true);
    assert.equal(map.getWaypoint(), null);
    assert.equal(reachedEvents.length, 1);
  } finally {
    setLocale('en');
    harness.restore();
  }
});

test('WAYFINDING_MESSAGES has matching EN/KO keys, placeholders, and Korean Hangul copy', () => {
  const enKeys = Object.keys(WAYFINDING_MESSAGES.en).sort();
  const koKeys = Object.keys(WAYFINDING_MESSAGES.ko).sort();
  assert.deepEqual(koKeys, enKeys);
  const placeholders = (str) => [...str.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
  for (const key of enKeys) {
    assert.deepEqual(
      placeholders(WAYFINDING_MESSAGES.ko[key]),
      placeholders(WAYFINDING_MESSAGES.en[key]),
      key,
    );
    assert.match(WAYFINDING_MESSAGES.ko[key], /[\uAC00-\uD7A3]/, `${key} KO must contain Hangul`);
  }
});

function createHudWayfindingHarness({
  self = { id: 'self', name: 'You', x: 0, north: 0, floor: 0, angle: 0 },
  others = new Map(),
  blockedPeers = new Set(),
  riding = () => false,
  scene = null,
  camera = null,
  npcs = null,
} = {}) {
  const byId = new Map();
  const reg = (tag, id, hidden = false) => {
    const el = createFakeElement(tag, id);
    el.hidden = hidden;
    byId.set(id, el);
    return el;
  };
  const pill = reg('div', 'wayfinding-pill', true);
  reg('span', 'wayfinding-text');
  reg('button', 'wayfinding-jump', true);
  reg('button', 'wayfinding-action');
  const edgeArrow = reg('div', 'waypoint-edge-arrow', true);
  const chevron = createFakeElement('span');
  chevron.classList.add('waypoint-edge-chevron');
  edgeArrow.append(chevron);
  reg('span', 'waypoint-edge-distance');
  reg('span', 'route-waypoint', true);
  pill.append(
    byId.get('wayfinding-text'),
    byId.get('wayfinding-jump'),
    byId.get('wayfinding-action'),
  );

  const fakeDoc = { getElementById: (id) => byId.get(id) ?? null };
  const faceTowardCalls = [];
  const angleChanges = [];
  let placeUpdates = 0;
  const world = {
    yaw: 0,
    npcs,
    faceToward: (x0, n0, x1, n1) => {
      faceTowardCalls.push({ x0, n0, x1, n1 });
      return Math.atan2(x1 - x0, n1 - n0);
    },
    getBeaconHost: () =>
      scene && camera ? { scene, camera, getViewport: () => ({ width: 1280, height: 720 }) } : null,
  };
  const toasts = [];
  const announcements = [];
  let followUIUpdates = 0;
  let mapFollowRefreshes = 0;
  let mapWaypoint = null;
  const districtMap = {
    isOpen: () => false,
    setWaypoint(wp) {
      mapWaypoint = wp ? { ...wp } : null;
    },
    clearWaypoint() {
      mapWaypoint = null;
    },
    refreshFollowState() {
      mapFollowRefreshes += 1;
    },
  };

  const controller = createWayfindingController({
    doc: fakeDoc,
    getSelf: () => self,
    getOthers: () => others,
    blockedPeers,
    getWorld: () => world,
    getDistrictMap: () => districtMap,
    ensureDistrictMap: () => Promise.resolve(districtMap),
    isPhotoMode: () => false,
    isRiding: riding,
    isSitting: () => false,
    clearSitting: () => {},
    areaFor: () => 'Plaza de la Cruz',
    showToast: (title, detail) => toasts.push({ title, detail }),
    announcer: { announcePolite: (msg) => announcements.push(msg) },
    requestTeleport: () => {},
    onFollowUIUpdate: () => {
      followUIUpdates += 1;
    },
    onAngleChanged: (yaw) => {
      angleChanges.push(yaw);
      self.angle = yaw;
      world.yaw = yaw;
    },
    onPlaceUpdate: () => {
      placeUpdates += 1;
    },
  });

  return {
    controller,
    byId,
    toasts,
    announcements,
    world,
    faceTowardCalls,
    angleChanges,
    getPlaceUpdates: () => placeUpdates,
    getFollowUIUpdates: () => followUIUpdates,
    getMapFollowRefreshes: () => mapFollowRefreshes,
    getMapWaypoint: () => mapWaypoint,
  };
}

test('replacing an active follow waypoint stops Follow Mode immediately, halts stepFollow, and clears on first click', () => {
  setLocale('en');
  const self = { id: 'self', name: 'You', x: 0, north: 0, floor: 0, angle: 0 };
  const mateo = { id: 'p2', name: 'Mateo', x: 0, north: 12, floor: 0, angle: 0, quietMode: false };
  const sofia = { id: 'p3', name: 'Sofia', x: 15, north: 0, floor: 0, angle: 0, quietMode: false };
  const others = new Map([
    [mateo.id, mateo],
    [sofia.id, sofia],
  ]);
  const h = createHudWayfindingHarness({ self, others });

  assert.equal(h.controller.startFollowing(mateo.id), true);
  assert.equal(h.controller.isFollowing(mateo.id), true);
  assert.equal(h.byId.get('wayfinding-pill').dataset.mode, 'follow');
  assert.equal(h.byId.get('wayfinding-action').textContent, WAYFINDING_MESSAGES.en['follow.stop']);

  const uiBefore = h.getFollowUIUpdates();
  const mapRefreshesBefore = h.getMapFollowRefreshes();

  // Replace with a spot waypoint
  h.controller.handleWaypointChange({
    kind: 'spot',
    id: 'spot-plaza',
    title: 'Plaza Fountain',
    x: 20,
    north: 20,
    floor: 0,
  });

  assert.equal(h.controller.isFollowingAny(), false, 'followState must stop when replaced by spot');
  assert.equal(h.controller.hasActiveWaypoint(), true, 'new spot waypoint must stay active');
  assert.ok(h.getFollowUIUpdates() > uiBefore, 'roster follow UI must refresh');
  assert.ok(
    h.getMapFollowRefreshes() > mapRefreshesBefore,
    'District Map follow state must refresh',
  );
  assert.equal(h.byId.get('wayfinding-pill').dataset.mode, 'waypoint');
  assert.equal(h.byId.get('wayfinding-action').textContent, t('wayfinding.clear'));

  // stepFollow must NOT move player after waypoint replacement
  const movedSteps = [];
  h.controller.stepFollow({
    dt: 0.2,
    time: 1000,
    moveFloor: (_x0, _n0, _x1, _n1, floor) => floor,
    resolveSlidingStep,
    canStand: () => true,
    walkSpeed: WALK_SPEED,
    runSpeed: RUN_SPEED,
    onStepMoved: (step) => movedSteps.push(step),
  });
  assert.equal(movedSteps.length, 0, 'stepFollow must not auto-walk after waypoint replacement');

  // Single click on Clear removes the new spot waypoint immediately
  h.byId.get('wayfinding-action').click();
  assert.equal(h.controller.hasActiveWaypoint(), false, 'single Clear click must remove waypoint');
  assert.equal(h.byId.get('wayfinding-pill').hidden, true);
  assert.equal(h.getMapWaypoint(), null);

  // Follow Mateo again, then replace with another visitor waypoint (Sofia)
  assert.equal(h.controller.startFollowing(mateo.id), true);
  h.controller.handleWaypointChange({
    kind: 'visitor',
    id: sofia.id,
    title: sofia.name,
    x: sofia.x,
    north: sofia.north,
    floor: sofia.floor,
  });
  assert.equal(
    h.controller.isFollowingAny(),
    false,
    'followState must stop when replaced by a different visitor',
  );
  assert.equal(h.controller.hasActiveWaypoint(), true);
  assert.equal(h.byId.get('wayfinding-pill').dataset.mode, 'waypoint');

  h.byId.get('wayfinding-action').click();
  assert.equal(h.controller.hasActiveWaypoint(), false);
  assert.equal(h.byId.get('wayfinding-pill').hidden, true);
});

test('Quiet Mode blocks startFollowing, stops active Follow Mode via handlePeerQuiet and stepFollow, and preserves plain locate waypoints', () => {
  setLocale('en');
  const self = { id: 'self', name: 'You', x: 0, north: 0, floor: 0, angle: 0 };
  const mateo = { id: 'p2', name: 'Mateo', x: 0, north: 12, floor: 0, angle: 0, quietMode: true };
  const others = new Map([[mateo.id, mateo]]);
  const h = createHudWayfindingHarness({ self, others });

  // 1. startFollowing rejects quiet peer
  assert.equal(h.controller.startFollowing(mateo.id), false);
  assert.equal(h.controller.isFollowingAny(), false);
  assert.equal(h.controller.hasActiveWaypoint(), false);

  // 2. Locate still works on quiet peer and handlePeerQuiet(id, true) does not clear plain locate waypoint
  h.controller.locateVisitor(mateo.id);
  assert.equal(h.controller.hasActiveWaypoint(), true);
  h.controller.handlePeerQuiet(mateo.id, true);
  assert.equal(h.controller.hasActiveWaypoint(), true);

  // 3. Mid-follow Quiet Mode via handlePeerQuiet stops immediately, clears waypoint, and announces
  mateo.quietMode = false;
  assert.equal(h.controller.startFollowing(mateo.id), true);
  h.toasts.length = 0;
  h.announcements.length = 0;

  mateo.quietMode = true;
  h.controller.handlePeerQuiet(mateo.id, true);
  assert.equal(h.controller.isFollowingAny(), false);
  assert.equal(h.controller.hasActiveWaypoint(), false);
  assert.equal(h.byId.get('wayfinding-pill').hidden, true);
  assert.equal(h.toasts.length, 1);
  assert.equal(h.toasts[0].title, WAYFINDING_MESSAGES.en['follow.quietTitle']);
  assert.equal(
    h.toasts[0].detail,
    WAYFINDING_MESSAGES.en['follow.quietDetail'].replace('{name}', 'Mateo'),
  );
  assert.equal(h.announcements.length, 1);
  assert.equal(h.announcements[0], h.toasts[0].detail);

  // 4. stepFollow also stops if peer becomes quiet without handlePeerQuiet
  mateo.quietMode = false;
  assert.equal(h.controller.startFollowing(mateo.id), true);
  h.toasts.length = 0;
  h.announcements.length = 0;
  mateo.quietMode = true;
  const movedSteps = [];
  h.controller.stepFollow({
    dt: 0.2,
    time: 1000,
    moveFloor: (_x0, _n0, _x1, _n1, floor) => floor,
    resolveSlidingStep,
    canStand: () => true,
    walkSpeed: WALK_SPEED,
    runSpeed: RUN_SPEED,
    onStepMoved: (step) => movedSteps.push(step),
  });
  assert.equal(movedSteps.length, 0);
  assert.equal(h.controller.isFollowingAny(), false);
  assert.equal(h.controller.hasActiveWaypoint(), false);
  assert.equal(h.toasts.length, 1);
  assert.equal(h.announcements.length, 1);
});

test('Busy status stops active Follow Mode via handlePeerBusy and stepFollow with Busy copy in EN and KO, while Quiet takes precedence', () => {
  const self = { id: 'self', name: 'You', x: 0, north: 0, floor: 0, angle: 0 };
  const mateo = {
    id: 'p2',
    name: 'Mateo',
    x: 0,
    north: 12,
    floor: 0,
    angle: 0,
    status: 'active',
    quietMode: false,
  };
  const others = new Map([[mateo.id, mateo]]);
  const h = createHudWayfindingHarness({ self, others });

  try {
    for (const locale of ['en', 'ko']) {
      setLocale(locale);

      // 1. Mid-follow Busy transition via handlePeerBusy stops, clears waypoint, and announces Busy copy
      mateo.status = 'active';
      mateo.quietMode = false;
      assert.equal(h.controller.startFollowing(mateo.id), true);
      h.toasts.length = 0;
      h.announcements.length = 0;

      mateo.status = 'busy';
      h.controller.handlePeerBusy(mateo.id, true);
      assert.equal(h.controller.isFollowingAny(), false);
      assert.equal(h.controller.hasActiveWaypoint(), false);
      assert.equal(h.toasts.length, 1);
      assert.equal(h.toasts[0].title, WAYFINDING_MESSAGES[locale]['follow.busyTitle']);
      const expectedBusy = WAYFINDING_MESSAGES[locale]['follow.busyDetail'].replace(
        '{name}',
        'Mateo',
      );
      assert.equal(h.toasts[0].detail, expectedBusy);
      assert.deepEqual(h.announcements, [expectedBusy]);
      assert.doesNotMatch(h.toasts[0].detail, /Quiet|조용한/);

      // 2. stepFollow also stops with Busy copy if peer becomes Busy without handlePeerBusy
      mateo.status = 'active';
      mateo.quietMode = false;
      assert.equal(h.controller.startFollowing(mateo.id), true);
      h.toasts.length = 0;
      h.announcements.length = 0;
      mateo.status = 'busy';
      h.controller.stepFollow({
        dt: 0.2,
        time: 1000,
        moveFloor: (_x0, _n0, _x1, _n1, floor) => floor,
        resolveSlidingStep,
        canStand: () => true,
        walkSpeed: WALK_SPEED,
        runSpeed: RUN_SPEED,
        onStepMoved: () => {},
      });
      assert.equal(h.controller.isFollowingAny(), false);
      assert.equal(h.toasts[0].detail, expectedBusy);
      assert.deepEqual(h.announcements, [expectedBusy]);

      // 3. When both Busy and Quiet are active, Quiet copy takes precedence
      mateo.status = 'active';
      mateo.quietMode = false;
      assert.equal(h.controller.startFollowing(mateo.id), true);
      h.toasts.length = 0;
      h.announcements.length = 0;
      mateo.status = 'busy';
      mateo.quietMode = true;
      h.controller.handlePeerBusy(mateo.id, true);
      const expectedQuiet = WAYFINDING_MESSAGES[locale]['follow.quietDetail'].replace(
        '{name}',
        'Mateo',
      );
      assert.equal(h.toasts[0].detail, expectedQuiet);
      assert.deepEqual(h.announcements, [expectedQuiet]);
    }
  } finally {
    setLocale('en');
  }
});

test('startFollowing while riding transit returns false and emits localized toast and polite announcement', () => {
  const self = { id: 'self', name: 'You', x: 0, north: 0, floor: 0, angle: 0 };
  const mateo = { id: 'p2', name: 'Mateo', x: 0, north: 12, floor: 0, angle: 0, quietMode: false };
  const others = new Map([[mateo.id, mateo]]);
  const h = createHudWayfindingHarness({ self, others, riding: () => true });

  try {
    for (const locale of ['en', 'ko']) {
      setLocale(locale);
      h.toasts.length = 0;
      h.announcements.length = 0;
      assert.equal(h.controller.startFollowing(mateo.id), false);
      assert.equal(h.controller.isFollowingAny(), false);
      assert.equal(h.toasts.length, 1);
      assert.equal(h.toasts[0].title, WAYFINDING_MESSAGES[locale]['follow.ridingTitle']);
      assert.equal(h.toasts[0].detail, WAYFINDING_MESSAGES[locale]['follow.ridingDetail']);
      assert.deepEqual(h.announcements, [WAYFINDING_MESSAGES[locale]['follow.ridingDetail']]);
    }
  } finally {
    setLocale('en');
  }
});

test('District Map detail card disables Follow with Quiet Mode tooltip and ARIA label, and re-enables when Quiet Mode turns off', () => {
  const harness = createDistrictMapHarness();
  try {
    setLocale('en');
    const self = { id: 'self', name: 'You', x: 0, north: 0, floor: 0, angle: 0 };
    const mateo = {
      id: 'p2',
      name: 'Mateo',
      x: 0,
      north: 20,
      floor: 0,
      angle: 0,
      quietMode: true,
    };
    const others = new Map([[mateo.id, mateo]]);
    let toggleCalls = 0;

    const map = createDistrictMap({
      geometry: buildMapGeometry(),
      getSelf: () => self,
      getOthers: () => others,
      discoveredSpots: new Set(),
      triggeredEvents: new Set(),
      isFollowingVisitor: () => false,
      onToggleFollow: () => {
        toggleCalls += 1;
      },
    });

    map.open({ focusVisitorId: mateo.id, tab: 'visitors' });
    const followBtn = harness.byId.get('map-detail-follow');
    assert.equal(followBtn.hidden, false);
    assert.equal(followBtn.disabled, true);
    assert.equal(followBtn.getAttribute('title'), t('quiet.unavailableTitle'));
    assert.equal(
      followBtn.getAttribute('aria-label'),
      t('follow.actionQuietAria', { name: 'Mateo' }),
    );
    assert.ok(followBtn.getAttribute('aria-label').startsWith(followBtn.textContent));

    followBtn.click();
    assert.equal(toggleCalls, 0, 'disabled Follow button must not trigger onToggleFollow');

    mateo.quietMode = false;
    map.syncVisitors();
    assert.equal(followBtn.disabled, false);
    assert.equal(followBtn.getAttribute('title'), null);
    assert.equal(followBtn.getAttribute('aria-label'), t('follow.actionAria', { name: 'Mateo' }));

    followBtn.click();
    assert.equal(toggleCalls, 1);
  } finally {
    setLocale('en');
    harness.restore();
  }
});

test('pausing motion freezes motion.ambientTime and stops 3D beacon animation while keeping beacon visible at target coordinates', () => {
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.1, 200);
  camera.position.set(0, 2, 10);
  camera.lookAt(0, 0, -10);
  camera.updateMatrixWorld();

  const self = { id: 'self', name: 'You', x: 0, north: 0, floor: 0, angle: 0 };
  const others = new Map();
  const h = createHudWayfindingHarness({ self, others, scene, camera });
  const motion = createMotionController({ matchMedia: null });

  h.controller.handleWaypointChange({
    kind: 'spot',
    id: 'spot-1',
    title: 'Plaza',
    x: 4,
    north: 12,
    floor: 1.5,
  });

  // Advance motion while unpaused
  motion.step(0.5);
  h.controller.syncFrame(motion.ambientTime);
  const beaconGroup = scene.getObjectByName('waypoint-beacon');
  assert.ok(beaconGroup, 'expected 3D waypoint-beacon group in scene');
  assert.equal(beaconGroup.visible, true);
  assert.equal(beaconGroup.position.x, 4);
  assert.equal(beaconGroup.position.y, 1.5);
  assert.equal(beaconGroup.position.z, -12);

  // Children: [beam, core, ring, diamond]
  const ring = beaconGroup.children[2];
  const diamond = beaconGroup.children[3];
  const y1 = diamond.position.y;
  const rot1 = diamond.rotation.y;
  const scale1 = ring.scale.x;

  // Pause motion and advance several frames -> beacon stays visible and completely stationary
  motion.setPaused(true);
  motion.step(0.25);
  h.controller.syncFrame(motion.ambientTime);
  motion.step(0.5);
  h.controller.syncFrame(motion.ambientTime);

  assert.equal(beaconGroup.visible, true);
  assert.equal(diamond.position.y, y1, 'diamond bob must freeze while motion is paused');
  assert.equal(diamond.rotation.y, rot1, 'diamond rotation must freeze while motion is paused');
  assert.equal(ring.scale.x, scale1, 'ring pulse must freeze while motion is paused');

  // Unpause motion -> beacon resumes animating
  motion.setPaused(false);
  motion.step(0.4);
  h.controller.syncFrame(motion.ambientTime);
  assert.notEqual(diamond.rotation.y, rot1, 'diamond rotation must resume after unpausing');

  // Verify src/hud-session.js passes wayfinding into executeTickStep and src/motion.js invokes wayfinding.syncFrame(ambientTime)
  const hudSrc = readFileSync(new URL('../src/hud-session.js', import.meta.url), 'utf8');
  const mainSrc = readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
  const motionSrc = readFileSync(new URL('../src/motion.js', import.meta.url), 'utf8');
  assert.match(hudSrc, /executeTickStep\(\{[\s\S]*?\bwayfinding\b[\s\S]*?\}\);/);
  assert.doesNotMatch(hudSrc, /wayfinding\?\.syncFrame\(/);
  assert.doesNotMatch(mainSrc, /wayfinding\?\.syncFrame\(/);
  assert.match(motionSrc, /wayfinding\?\.syncFrame\(ambientTime\)/);
});

test('stationary syncFrame skips redundant transform mutations under reduced motion and reacts to player, visitor, camera, viewport, photo mode, locale, and peer availability changes', () => {
  setLocale('en');
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.1, 200);
  camera.position.set(0, 2, 10);
  camera.lookAt(0, 0, -10);
  camera.updateMatrixWorld();

  const viewport = { width: 1280, height: 720 };
  let photoMode = false;
  let mapOpen = false;
  const self = { id: 'self', name: 'You', x: 0, north: 0, floor: 0, angle: 0 };
  const mateo = {
    id: 'p2',
    name: 'Mateo',
    x: 25,
    north: -15,
    floor: 0,
    angle: 0,
    quietMode: false,
  };
  const others = new Map([[mateo.id, mateo]]);
  const blockedPeers = new Set();

  const byId = new Map();
  const reg = (tag, id, hidden = false) => {
    const el = createFakeElement(tag, id);
    el.hidden = hidden;
    byId.set(id, el);
    return el;
  };
  const pill = reg('div', 'wayfinding-pill', true);
  reg('span', 'wayfinding-text');
  reg('button', 'wayfinding-jump', true);
  reg('button', 'wayfinding-action');
  const edgeArrow = reg('div', 'waypoint-edge-arrow', true);
  const chevron = createFakeElement('span');
  chevron.classList.add('waypoint-edge-chevron');
  edgeArrow.append(chevron);
  reg('span', 'waypoint-edge-distance');
  reg('span', 'route-waypoint', true);
  pill.append(
    byId.get('wayfinding-text'),
    byId.get('wayfinding-jump'),
    byId.get('wayfinding-action'),
  );

  const world = {
    yaw: 0,
    faceToward: (x0, n0, x1, n1) => Math.atan2(x1 - x0, n1 - n0),
    getBeaconHost: () => ({
      scene,
      camera,
      getViewport: () => ({ width: viewport.width, height: viewport.height }),
    }),
  };
  const districtMap = {
    isOpen: () => mapOpen,
    setWaypoint() {},
    clearWaypoint() {},
    refreshFollowState() {},
  };

  const controller = createWayfindingController({
    doc: { getElementById: (id) => byId.get(id) ?? null },
    getSelf: () => self,
    getOthers: () => others,
    blockedPeers,
    getWorld: () => world,
    getDistrictMap: () => districtMap,
    ensureDistrictMap: () => Promise.resolve(districtMap),
    isPhotoMode: () => photoMode,
    isRiding: () => false,
    isSitting: () => false,
    clearSitting: () => {},
    areaFor: () => 'Plaza de la Cruz',
    showToast: () => {},
    announcer: { announcePolite: () => {} },
    requestTeleport: () => {},
    onFollowUIUpdate: () => {},
    onAngleChanged: () => {},
    onPlaceUpdate: () => {},
  });

  try {
    assert.equal(controller.startFollowing(mateo.id), true);
    controller.syncFrame(1.25);

    const beaconGroup = scene.getObjectByName('waypoint-beacon');
    assert.ok(beaconGroup);
    const ring = beaconGroup.children[2];
    const diamond = beaconGroup.children[3];
    const frozenY = diamond.position.y;
    const frozenRotY = diamond.rotation.y;

    // Track ring.scale.set calls to verify frozen ambientTime skips transform mutations
    let ringScaleCalls = 0;
    const origRingScaleSet = ring.scale.set.bind(ring.scale);
    ring.scale.set = (...args) => {
      ringScaleCalls += 1;
      return origRingScaleSet(...args);
    };

    // Stationary frames with frozen ambientTime do not mutate transforms
    for (let i = 0; i < 10; i += 1) {
      controller.syncFrame(1.25);
    }
    assert.equal(ringScaleCalls, 0, 'frozen ambientTime must skip redundant ring.scale.set writes');
    assert.equal(diamond.position.y, frozenY);
    assert.equal(diamond.rotation.y, frozenRotY);
    assert.equal(edgeArrow.hidden, false, 'off-screen target should display edge arrow');
    const initialPillText = byId.get('wayfinding-text').textContent;

    // 1. Moving player updates pill distance and edge arrow distance
    self.x = 10;
    controller.syncFrame(1.25);
    assert.notEqual(byId.get('wayfinding-text').textContent, initialPillText);
    assert.equal(byId.get('waypoint-edge-distance').textContent, '21 m');

    // 2. Moving followed visitor via handleRemoteMove updates beacon and pill immediately on next sync
    mateo.x = 30;
    mateo.north = -20;
    controller.handleRemoteMove(mateo);
    controller.syncFrame(1.25);
    assert.equal(beaconGroup.position.x, 30);
    assert.equal(beaconGroup.position.z, 20);
    assert.equal(byId.get('waypoint-edge-distance').textContent, '28 m');

    // 3. Rotating camera updates edge arrow placement via direct syncOffscreenArrow() outside syncFrame
    const beforeRotateTransform = edgeArrow.style.transform;
    camera.lookAt(30, 2, 20);
    camera.updateMatrixWorld();
    controller.syncOffscreenArrow();
    assert.equal(edgeArrow.hidden, true, 'looking directly at target should hide offscreen arrow');

    // Look away again so arrow reappears, then resize viewport
    camera.lookAt(0, 0, -10);
    camera.updateMatrixWorld();
    controller.syncFrame(1.25);
    assert.equal(edgeArrow.hidden, false);
    const beforeResizeTransform = edgeArrow.style.transform;
    assert.equal(beforeResizeTransform, beforeRotateTransform);

    viewport.width = 800;
    viewport.height = 600;
    controller.syncFrame(1.25);
    assert.notEqual(
      edgeArrow.style.transform,
      beforeResizeTransform,
      'viewport resize must update edge arrow coordinates',
    );

    // 4. Toggling photo mode hides and restores edge arrow and beacon
    photoMode = true;
    controller.setPhotoMode(true);
    assert.equal(edgeArrow.hidden, true);
    assert.equal(beaconGroup.visible, false);

    photoMode = false;
    controller.setPhotoMode(false);
    assert.equal(edgeArrow.hidden, false);
    assert.equal(beaconGroup.visible, true);

    // 5. Changing locale via refreshLocale() updates pill copy immediately outside syncFrame
    setLocale('ko');
    controller.refreshLocale();
    assert.match(byId.get('wayfinding-text').textContent, /따라가는 중/);

    // 6. Opening and closing District Map hides and restores edge arrow
    mapOpen = true;
    controller.syncOffscreenArrow();
    assert.equal(edgeArrow.hidden, true);
    mapOpen = false;
    controller.syncFrame(1.25);
    assert.equal(edgeArrow.hidden, false);

    // 7. Paused follow jump button reacts when peer toggles quietMode
    controller.stepFollow({
      dt: 0.1,
      time: 1000,
      moveFloor: () => undefined,
      resolveSlidingStep,
      canStand: () => false,
      walkSpeed: WALK_SPEED,
      runSpeed: RUN_SPEED,
      onStepMoved: () => {},
    });
    assert.equal(byId.get('wayfinding-pill').dataset.paused, 'true');
    assert.equal(byId.get('wayfinding-jump').hidden, false);

    mateo.quietMode = true;
    controller.syncFrame(1.25);
    assert.equal(
      byId.get('wayfinding-jump').hidden,
      true,
      'Jump button must hide when paused follow target enables quietMode',
    );

    // 8. Reset clears caches and hides HUD/arrow
    controller.reset();
    assert.equal(pill.hidden, true);
    assert.equal(edgeArrow.hidden, true);
    assert.equal(beaconGroup.visible, false);
  } finally {
    setLocale('en');
  }
});

test('locateVisitor faces target, updates waypoint and place, ignores blocked/missing peers, and manages active follow state', () => {
  setLocale('en');
  const self = { id: 'self', name: 'You', x: 0, north: 0, floor: 0, angle: 0 };
  const mateo = { id: 'p2', name: 'Mateo', x: 3, north: 4, floor: 2.5, angle: 0, quietMode: false };
  const sofia = { id: 'p3', name: 'Sofia', x: 10, north: 0, floor: 0, angle: 0, quietMode: false };
  const blockedPeer = {
    id: 'p4',
    name: 'Diego',
    x: -5,
    north: 5,
    floor: 0,
    angle: 0,
    quietMode: false,
  };
  const others = new Map([
    [mateo.id, mateo],
    [sofia.id, sofia],
    [blockedPeer.id, blockedPeer],
  ]);
  const blockedPeers = new Set([blockedPeer.id]);
  const h = createHudWayfindingHarness({ self, others, blockedPeers });

  try {
    // 1. Missing and blocked peers are ignored with no side effects
    h.controller.locateVisitor('missing-peer');
    h.controller.locateVisitor(blockedPeer.id);
    assert.equal(h.faceTowardCalls.length, 0);
    assert.equal(h.angleChanges.length, 0);
    assert.equal(h.controller.hasActiveWaypoint(), false);
    assert.equal(h.getMapWaypoint(), null);
    assert.equal(h.getPlaceUpdates(), 0);
    assert.equal(h.toasts.length, 0);

    // 2. Locating an available peer faces target, invokes onAngleChanged, activates waypoint, calls onPlaceUpdate, and shows toast
    const expectedMateoYaw = Math.atan2(mateo.x - self.x, mateo.north - self.north);
    h.controller.locateVisitor(mateo.id);
    assert.deepEqual(h.faceTowardCalls, [
      { x0: self.x, n0: self.north, x1: mateo.x, n1: mateo.north },
    ]);
    assert.deepEqual(h.angleChanges, [expectedMateoYaw]);
    assert.equal(self.angle, expectedMateoYaw);
    assert.equal(h.controller.hasActiveWaypoint(), true);
    assert.deepEqual(h.getMapWaypoint(), {
      kind: 'visitor',
      id: mateo.id,
      title: mateo.name,
      x: mateo.x,
      north: mateo.north,
      floor: mateo.floor,
    });
    assert.equal(h.byId.get('wayfinding-pill').hidden, false);
    assert.equal(h.byId.get('wayfinding-pill').dataset.mode, 'waypoint');
    assert.equal(h.getPlaceUpdates(), 1);
    assert.deepEqual(h.toasts, [
      {
        title: t('toast.locatingTitle', { name: mateo.name }),
        detail: t('toast.locatingDetail', {
          area: 'Plaza de la Cruz',
          distance: 5,
          elevation: t('locate.above', { meters: '2.5' }),
        }),
      },
    ]);

    // 3. Locating the same peer while following leaves the follow active
    assert.equal(h.controller.startFollowing(mateo.id), true);
    h.toasts.length = 0;
    h.announcements.length = 0;
    h.faceTowardCalls.length = 0;
    h.angleChanges.length = 0;
    const placeUpdatesBeforeSame = h.getPlaceUpdates();

    h.controller.locateVisitor(mateo.id);
    assert.equal(h.controller.isFollowing(mateo.id), true);
    assert.equal(h.byId.get('wayfinding-pill').dataset.mode, 'follow');
    assert.equal(h.faceTowardCalls.length, 1);
    assert.equal(h.angleChanges.length, 1);
    assert.equal(h.getPlaceUpdates(), placeUpdatesBeforeSame + 1);
    assert.equal(h.announcements.length, 0);
    assert.equal(h.toasts.length, 1);
    assert.equal(h.toasts[0].title, t('toast.locatingTitle', { name: mateo.name }));

    // 4. Locating a different peer stops the active follow silently and switches waypoint
    h.toasts.length = 0;
    h.announcements.length = 0;
    h.faceTowardCalls.length = 0;
    h.angleChanges.length = 0;
    const followUIBeforeDiff = h.getFollowUIUpdates();
    const expectedSofiaYaw = Math.atan2(sofia.x - self.x, sofia.north - self.north);

    h.controller.locateVisitor(sofia.id);
    assert.equal(h.controller.isFollowingAny(), false);
    assert.equal(h.controller.isFollowing(mateo.id), false);
    assert.ok(h.getFollowUIUpdates() > followUIBeforeDiff);
    assert.deepEqual(h.faceTowardCalls, [
      { x0: self.x, n0: self.north, x1: sofia.x, n1: sofia.north },
    ]);
    assert.deepEqual(h.angleChanges, [expectedSofiaYaw]);
    assert.deepEqual(h.getMapWaypoint(), {
      kind: 'visitor',
      id: sofia.id,
      title: sofia.name,
      x: sofia.x,
      north: sofia.north,
      floor: sofia.floor,
    });
    assert.equal(h.byId.get('wayfinding-pill').dataset.mode, 'waypoint');
    assert.equal(h.announcements.length, 0, 'stopping follow for locate must stay silent');
    assert.deepEqual(h.toasts, [
      {
        title: t('toast.locatingTitle', { name: sofia.name }),
        detail: t('toast.locatingDetail', {
          area: 'Plaza de la Cruz',
          distance: 10,
          elevation: t('locate.sameLevel'),
        }),
      },
    ]);
  } finally {
    setLocale('en');
  }
});

test('3D waypoint beacon configures additive materials for beam, core, and ring and non-additive material for diamond', () => {
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.1, 200);
  camera.position.set(0, 2, 10);
  camera.lookAt(0, 0, -10);
  camera.updateMatrixWorld();

  const self = { id: 'self', name: 'You', x: 0, north: 0, floor: 0, angle: 0 };
  const mateo = { id: 'p2', name: 'Mateo', x: 6, north: 8, floor: 1, angle: 0, quietMode: false };
  const others = new Map([[mateo.id, mateo]]);
  const h = createHudWayfindingHarness({ self, others, scene, camera });

  h.controller.locateVisitor(mateo.id);

  const beaconGroup = scene.getObjectByName('waypoint-beacon');
  assert.ok(beaconGroup, 'expected waypoint-beacon group to be added to scene');
  assert.equal(beaconGroup.children.length, 4);

  const [beam, core, ring, diamond] = beaconGroup.children;
  const expectedAdditive = [
    { name: 'beam', mesh: beam, hex: 'f5a623', opacity: 0.26 },
    { name: 'core', mesh: core, hex: 'ffdf8e', opacity: 0.38 },
    { name: 'ring', mesh: ring, hex: 'ffba3a', opacity: 0.58 },
  ];

  for (const { name, mesh, hex, opacity } of expectedAdditive) {
    assert.ok(
      mesh.material instanceof THREE.MeshBasicMaterial,
      `${name} should use MeshBasicMaterial`,
    );
    assert.equal(mesh.material.color.getHexString(), hex, `${name} color`);
    assert.equal(mesh.material.opacity, opacity, `${name} opacity`);
    assert.equal(mesh.material.transparent, true, `${name} transparent`);
    assert.equal(mesh.material.blending, THREE.AdditiveBlending, `${name} blending`);
    assert.equal(mesh.material.side, THREE.DoubleSide, `${name} side`);
    assert.equal(mesh.material.depthWrite, false, `${name} depthWrite`);
    assert.equal(mesh.material.fog, false, `${name} fog`);
  }

  assert.ok(
    diamond.material instanceof THREE.MeshBasicMaterial,
    'diamond should use MeshBasicMaterial',
  );
  assert.equal(diamond.material.color.getHexString(), 'ffc96f');
  assert.equal(diamond.material.opacity, 0.94);
  assert.equal(diamond.material.transparent, true);
  assert.equal(diamond.material.fog, false);
  assert.equal(diamond.material.blending, THREE.NormalBlending);
  assert.equal(diamond.material.side, THREE.FrontSide);
  assert.equal(diamond.material.depthWrite, true);
});

test('syncWayfindingPill moves focus to #world before hiding #wayfinding-pill, moves focus to #wayfinding-action before hiding #wayfinding-jump, and preserves outside focus', () => {
  const self = { id: 'self', name: 'You', x: 0, north: 0, floor: 0, angle: 0 };
  const mateo = { id: 'p2', name: 'Mateo', x: 20, north: 0, floor: 0, angle: 0, quietMode: false };
  const others = new Map([[mateo.id, mateo]]);

  const byId = new Map();
  const reg = (tag, id, hidden = false) => {
    const el = createFakeElement(tag, id);
    el.hidden = hidden;
    byId.set(id, el);
    return el;
  };
  const canvas = reg('canvas', 'world');
  const outsideBtn = reg('button', 'mic-toggle');
  const pill = reg('div', 'wayfinding-pill', true);
  const textEl = reg('span', 'wayfinding-text');
  const jumpBtn = reg('button', 'wayfinding-jump', true);
  const actionBtn = reg('button', 'wayfinding-action');
  const edgeArrow = reg('div', 'waypoint-edge-arrow', true);
  const chevron = createFakeElement('span');
  chevron.classList.add('waypoint-edge-chevron');
  edgeArrow.append(chevron);
  reg('span', 'waypoint-edge-distance');
  reg('span', 'route-waypoint', true);
  pill.append(textEl, jumpBtn, actionBtn);

  const fakeDoc = {
    activeElement: null,
    getElementById: (id) => byId.get(id) ?? null,
    contains: (node) => [canvas, outsideBtn, pill, edgeArrow].some((root) => root.contains(node)),
  };
  const focusOrder = [];
  for (const el of [canvas, outsideBtn, jumpBtn, actionBtn]) {
    el.focus = () => {
      focusOrder.push(`focus:${el.id}:pillHidden=${pill.hidden}:jumpHidden=${jumpBtn.hidden}`);
      fakeDoc.activeElement = el;
    };
  }

  const controller = createWayfindingController({
    doc: fakeDoc,
    getSelf: () => self,
    getOthers: () => others,
    blockedPeers: new Set(),
    getWorld: () => ({ yaw: 0, faceToward: () => 0, getBeaconHost: () => null }),
    getDistrictMap: () => null,
    ensureDistrictMap: () => Promise.resolve(null),
    isPhotoMode: () => false,
    isRiding: () => false,
    isSitting: () => false,
    clearSitting: () => {},
    areaFor: () => 'Plaza de la Cruz',
    showToast: () => {},
    announcer: { announcePolite: () => {} },
    requestTeleport: () => {},
    onFollowUIUpdate: () => {},
    onAngleChanged: () => {},
    onPlaceUpdate: () => {},
    focusWorld: () => canvas.focus(),
  });

  // 1. Activating #wayfinding-action while focused moves focus to #world BEFORE pill.hidden = true
  controller.locateVisitor(mateo.id);
  assert.equal(pill.hidden, false);
  actionBtn.focus();
  focusOrder.length = 0;
  actionBtn.click();
  assert.equal(pill.hidden, true);
  assert.equal(fakeDoc.activeElement, canvas);
  assert.deepEqual(focusOrder, ['focus:world:pillHidden=false:jumpHidden=true']);

  // 2. Clearing waypoint while focus is outside #wayfinding-pill does NOT steal focus
  controller.locateVisitor(mateo.id);
  assert.equal(pill.hidden, false);
  outsideBtn.focus();
  focusOrder.length = 0;
  controller.handleWaypointChange(null);
  assert.equal(pill.hidden, true);
  assert.equal(fakeDoc.activeElement, outsideBtn);
  assert.deepEqual(focusOrder, []);

  // 3. Hiding #wayfinding-jump while focused moves focus to #wayfinding-action BEFORE jump.hidden = true
  controller.startFollowing(mateo.id);
  controller.stepFollow({
    dt: 0.1,
    time: 1000,
    moveFloor: () => undefined,
    resolveSlidingStep,
    canStand: () => false,
    walkSpeed: WALK_SPEED,
    runSpeed: RUN_SPEED,
    onStepMoved: () => {},
  });
  assert.equal(pill.dataset.paused, 'true');
  assert.equal(jumpBtn.hidden, false);

  jumpBtn.focus();
  focusOrder.length = 0;
  mateo.quietMode = true;
  controller.syncFrame();
  assert.equal(jumpBtn.hidden, true);
  assert.equal(pill.hidden, false);
  assert.equal(fakeDoc.activeElement, actionBtn);
  assert.deepEqual(focusOrder, ['focus:wayfinding-action:pillHidden=false:jumpHidden=false']);
});

test('alebrije waypoint anchors 3D beacon on resolved ground floor and auto-clears only on matching sighting', () => {
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.1, 200);
  camera.position.set(0, 2, 10);
  camera.lookAt(0, 0, -10);
  camera.updateMatrixWorld();

  const targetAlebrije = alebrijes[0];
  const otherAlebrije = alebrijes[1];
  const resolved = resolveAlebrijeGroundPoint(targetAlebrije);
  const ground = floorAt(resolved.x, resolved.north, resolved.floor);

  // Place player >5.5m away from the waypoint so arrival cannot trigger
  const self = {
    id: 'self',
    name: 'You',
    x: resolved.x + 20,
    north: resolved.north,
    floor: resolved.floor,
    angle: 0,
  };
  const others = new Map();
  const h = createHudWayfindingHarness({ self, others, scene, camera });

  let activeWaypoint = {
    kind: 'alebrije',
    id: targetAlebrije.id,
    title: targetAlebrije.name,
    x: resolved.x,
    north: resolved.north,
    floor: resolved.floor,
  };
  const mockDistrictMap = {
    getWaypoint: () => activeWaypoint,
    clearWaypoint: () => {
      if (!activeWaypoint) return;
      activeWaypoint = null;
      h.controller.handleWaypointChange(null);
    },
  };

  h.controller.handleWaypointChange(activeWaypoint);
  h.controller.syncFrame(0.5);

  const beaconGroup = scene.getObjectByName('waypoint-beacon');
  assert.ok(beaconGroup, 'expected 3D waypoint-beacon group in scene');
  assert.equal(beaconGroup.visible, true);
  assert.equal(beaconGroup.position.x, resolved.x);
  assert.equal(beaconGroup.position.y, resolved.floor);
  assert.equal(beaconGroup.position.z, -resolved.north);
  assert.ok(
    Math.abs(beaconGroup.position.y - ground) <= 3.2,
    `beacon Y (${beaconGroup.position.y}) must sit on ground floor (${ground}), not orbit altitude (${targetAlebrije.cy})`,
  );
  assert.ok(
    beaconGroup.position.y < resolved.orbitFloor - 10,
    'beacon Y must not be placed at soaring orbit altitude',
  );
  const ring = beaconGroup.children[2];
  assert.equal(ring.position.y, 0.06, 'ground ring must sit at y = 0.06 above walkable terrain');

  // Exercise the real checkInteractions() sighting block from src/hud-session.js
  const hudSrc = readFileSync(new URL('../src/hud-session.js', import.meta.url), 'utf8');
  const recordMatch = hudSrc.match(/function recordAlebrijeSighting\([\s\S]*?\n {2}\}/);
  assert.ok(recordMatch, 'expected recordAlebrijeSighting() in src/hud-session.js');
  const fnMatch = hudSrc.match(/function checkInteractions\(\)\s*\{[\s\S]*?\n {2}\}/);
  assert.ok(fnMatch, 'expected checkInteractions() in src/hud-session.js');
  const idxSection4 = fnMatch[0].indexOf('// 4. Collect all in-range interaction candidates');
  assert.ok(idxSection4 > 0, 'expected section 4 marker in checkInteractions');
  const trimmedFn = `${fnMatch[0].slice(0, idxSection4)}\n  }`;

  const soaring = createSoaringAlebrijes(new THREE.Scene(), [targetAlebrije, otherAlebrije]);
  soaring.update(1.0);
  const spottedAlebrijes = new Set();
  let nowMs = 1000;
  let nextSighting = null;

  const sandbox = {
    self,
    riding: null,
    sitting: false,
    photoMode: false,
    place: 'Plaza of Memories',
    events: [],
    spots: [],
    alebrijes,
    triggeredEvents: new Set(),
    eventCooldowns: new Map(),
    discoveredSpots: new Set(),
    spottedAlebrijes,
    lastAlebrijeSpotCheckAt: -Infinity,
    manualSelectionOrigin: null,
    manualSelectionId: null,
    performance: { now: () => nowMs },
    regionAt: () => ['Plaza of Memories'],
    isEnclosedLocation,
    localizeAlebrije: (def) => ({ name: def?.name ?? def?.id ?? '', lore: def?.lore ?? '' }),
    persistJournalProgress: () => {},
    districtMap: {
      syncProgress: () => {},
      getWaypoint: mockDistrictMap.getWaypoint,
      clearWaypoint: mockDistrictMap.clearWaypoint,
    },
    world: {
      yaw: 0,
      pitch: 0.4,
      setMood: () => {},
      alebrijes: {
        querySighting: (params) => nextSighting ?? soaring.querySighting(params),
      },
    },
    cocoAudio: { playAlebrijeSwoop: () => {} },
    showToast: () => {},
    announcer: { announcePolite: () => {} },
    t: (k) => k,
    updatePlaceBadge: () => {},
    Math,
    Number,
    Set,
    Map,
    Infinity,
  };
  const checkInteractions = vm.runInNewContext(
    `(() => {\n${recordMatch[0]}\nreturn (${trimmedFn});\n})()`,
    sandbox,
  );

  // Spotting an untracked alebrije must leave the active waypoint and beacon unchanged
  nextSighting = {
    id: otherAlebrije.id,
    x: otherAlebrije.cx,
    north: -otherAlebrije.cz,
    def: otherAlebrije,
  };
  checkInteractions();
  assert.equal(spottedAlebrijes.has(otherAlebrije.id), true);
  assert.equal(activeWaypoint?.id, targetAlebrije.id);
  assert.equal(beaconGroup.visible, true);

  // Spotting the tracked alebrije via querySighting from >5.5m away clears the waypoint and hides the beacon
  assert.ok(
    Math.hypot(self.x - resolved.x, self.north - resolved.north) > 5.5,
    'player must be more than 5.5m away to verify sighting auto-clear',
  );
  nextSighting = null;
  nowMs += 500;
  checkInteractions();
  assert.equal(spottedAlebrijes.has(targetAlebrije.id), true);
  assert.equal(activeWaypoint, null);
  assert.equal(beaconGroup.visible, false);

  // Spotting an alebrije must never clear a non-alebrije waypoint (e.g. landmark spot)
  const thirdAlebrije = alebrijes[2];
  activeWaypoint = {
    kind: 'spot',
    id: thirdAlebrije.id,
    title: 'Landmark',
    x: 0,
    north: 0,
    floor: 0,
  };
  h.controller.handleWaypointChange(activeWaypoint);
  nextSighting = {
    id: thirdAlebrije.id,
    x: thirdAlebrije.cx,
    north: -thirdAlebrije.cz,
    def: thirdAlebrije,
  };
  nowMs += 500;
  checkInteractions();
  assert.equal(spottedAlebrijes.has(thirdAlebrije.id), true);
  assert.equal(activeWaypoint?.kind, 'spot');

  soaring.dispose();
});

test('computeWaypointMetrics and wayfinding HUD label aerial targets as overhead sky altitude in EN/KO while anchoring beacon on ground floor', () => {
  const self = { id: 'self', name: 'You', x: 0, north: 0, floor: 0.9, angle: 0 };
  const aerialTarget = {
    kind: 'alebrije',
    id: 'alebrije-plaza-jaguar',
    title: 'Turquoise Jaguar Guardian',
    x: 0,
    north: 78,
    floor: 0.9,
    orbitFloor: 26,
  };

  const metrics = computeWaypointMetrics(self, aerialTarget);
  assert.equal(metrics.distanceMeters, 78);
  assert.equal(metrics.elevationKind, 'sky');
  assert.equal(metrics.elevationMeters, '26.0');
  assert.equal(metrics.skyAltitudeMeters, '26.0');

  // Ground targets keep standard above/below/same elevation bands
  const groundMetrics = computeWaypointMetrics(self, {
    kind: 'spot',
    id: 'crown',
    x: 0,
    north: 78,
    floor: 8.1,
  });
  assert.equal(groundMetrics.elevationKind, 'above');
  assert.equal(groundMetrics.elevationMeters, '7.2');

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.1, 200);
  camera.position.set(0, 2.5, 0);
  camera.lookAt(0, 2.5, 10); // Looking south while target is north -> off-screen arrow visible
  camera.updateMatrixWorld();

  const h = createHudWayfindingHarness({ self, others: new Map(), scene, camera });
  try {
    setLocale('en');
    h.controller.handleWaypointChange(aerialTarget);
    h.controller.syncFrame(0.5);

    const pillTextEn = h.byId.get('wayfinding-text').textContent;
    assert.ok(
      pillTextEn.includes('overhead · 26.0m sky'),
      `expected English overhead sky cue in wayfinding pill, got: ${pillTextEn}`,
    );
    assert.ok(
      !pillTextEn.includes('above'),
      `wayfinding pill must not report sky altitude as climbable elevation above, got: ${pillTextEn}`,
    );

    setLocale('ko');
    h.controller.refreshLocale();
    const pillTextKo = h.byId.get('wayfinding-text').textContent;
    assert.ok(
      pillTextKo.includes('하늘 상공 26.0m'),
      `expected Korean overhead sky cue in wayfinding pill, got: ${pillTextKo}`,
    );

    const beaconGroup = scene.getObjectByName('waypoint-beacon');
    assert.ok(beaconGroup);
    assert.equal(beaconGroup.visible, true);
    assert.equal(beaconGroup.position.y, 0.9, '3D beacon must stay anchored on ground floor');
    assert.equal(h.byId.get('waypoint-edge-arrow').hidden, false);

    // Updating orbitFloor invalidates metrics & pill caches immediately
    h.controller.handleWaypointChange({ ...aerialTarget, orbitFloor: 42.5 });
    h.controller.syncFrame(0.6);
    assert.ok(h.byId.get('wayfinding-text').textContent.includes('하늘 상공 42.5m'));
  } finally {
    setLocale('en');
  }
});

test('syncFrame live-tracks moving NPC waypoints across 3D beacon, HUD distance pill, and offscreen edge arrow with graceful fallback', () => {
  const self = { id: 'self', name: 'You', x: 0, north: 0, floor: 0, angle: 0 };
  const liveAgent = { id: 'npc-lower-stroll-1', x: 0, north: 40, floor: 0 };
  const byIdMap = new Map([[liveAgent.id, liveAgent]]);
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.1, 200);
  camera.position.set(0, 2.5, 0);
  camera.lookAt(0, 2.5, 10); // Looking south while NPC is north -> offscreen arrow visible
  camera.updateMatrixWorld();

  const h = createHudWayfindingHarness({
    self,
    others: new Map(),
    scene,
    camera,
    npcs: {
      getAgentById: (id) => byIdMap.get(id) ?? null,
      getAgents: () => [liveAgent],
    },
  });

  try {
    setLocale('en');
    h.controller.handleWaypointChange({
      kind: 'npc',
      id: liveAgent.id,
      title: 'Don Mateo',
      x: 0,
      north: 40,
      floor: 0,
    });
    h.controller.syncFrame(0.1);

    const beaconGroup = scene.getObjectByName('waypoint-beacon');
    assert.ok(beaconGroup);
    assert.equal(beaconGroup.visible, true);
    assert.equal(beaconGroup.position.x, 0);
    assert.equal(beaconGroup.position.y, 0);
    assert.equal(beaconGroup.position.z, -40);
    assert.ok(h.byId.get('wayfinding-text').textContent.includes('40 m'));
    assert.equal(h.byId.get('waypoint-edge-arrow').hidden, false);
    assert.equal(h.byId.get('waypoint-edge-distance').textContent, '40 m');

    // Move live NPC agent and run syncFrame -> beacon, HUD pill, and offscreen arrow all update
    liveAgent.x = 12;
    liveAgent.north = 16;
    liveAgent.floor = 2.5;
    h.controller.syncFrame(0.2);

    assert.equal(beaconGroup.position.x, 12);
    assert.equal(beaconGroup.position.y, 2.5);
    assert.equal(beaconGroup.position.z, -16);
    assert.ok(
      h.byId.get('wayfinding-text').textContent.includes('20 m'),
      `expected updated 20 m distance in pill, got: ${h.byId.get('wayfinding-text').textContent}`,
    );
    assert.equal(h.byId.get('waypoint-edge-distance').textContent, '20 m');

    // Fallback when world.npcs is temporarily unavailable keeps last valid coordinates
    h.world.npcs = null;
    h.controller.syncFrame(0.3);
    assert.equal(beaconGroup.position.x, 12);
    assert.equal(beaconGroup.position.z, -16);
    assert.ok(h.byId.get('wayfinding-text').textContent.includes('20 m'));

    // Fallback when world.npcs only exposes getAgents() (no getAgentById) still live-tracks
    h.world.npcs = { getAgents: () => [liveAgent] };
    liveAgent.x = 0;
    liveAgent.north = 65;
    liveAgent.floor = 0;
    h.controller.syncFrame(0.4);
    assert.equal(beaconGroup.position.x, 0);
    assert.equal(beaconGroup.position.z, -65);
    assert.ok(h.byId.get('wayfinding-text').textContent.includes('65 m'));
  } finally {
    setLocale('en');
  }
});

test('aerial alebrije waypoints project offscreen arrows skyward to orbitFloor, hide when pitching up, scale sky beam, and refresh on orbitFloor updates', () => {
  const self = { id: 'self', name: 'You', x: 0, north: 0, floor: 0.9, angle: 0 };
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.1, 200);
  // Level camera looking north toward the ground anchor 20m away
  camera.position.set(0, 2.5, 0);
  camera.lookAt(0, 2.5, -20);
  camera.updateMatrixWorld();

  const h = createHudWayfindingHarness({ self, others: new Map(), scene, camera });
  const arrow = h.byId.get('waypoint-edge-arrow');
  const chevron = arrow.querySelector('.waypoint-edge-chevron');

  try {
    setLocale('en');
    const aerialTarget = {
      kind: 'alebrije',
      id: 'alebrije-plaza-jaguar',
      title: 'Turquoise Jaguar Guardian',
      x: 0,
      north: 20,
      floor: 0.9,
      orbitFloor: 36,
    };

    // 1. Level view at 20m horizontal distance: ground point is in frustum, but orbitFloor is overhead -> upward arrow visible
    h.controller.handleWaypointChange(aerialTarget);
    h.controller.syncFrame(0.5);

    assert.equal(
      arrow.hidden,
      false,
      'offscreen arrow must remain visible when looking level at ground point beneath soaring alebrije',
    );
    assert.equal(
      chevron.style.transform,
      'rotate(-90deg)',
      `expected upward (-90deg) chevron rotation, got: ${chevron.style.transform}`,
    );

    // 3D beacon stays anchored on ground floor with ring at 0.06, while beam and core scale up to orbitFloor
    const beaconGroup = scene.getObjectByName('waypoint-beacon');
    assert.ok(beaconGroup);
    assert.equal(beaconGroup.position.y, 0.9);
    const beam = beaconGroup.children[0];
    const core = beaconGroup.children[1];
    const ring = beaconGroup.children[2];
    assert.equal(ring.position.y, 0.06);
    const expectedHeight = 36 - 0.9;
    assert.ok(
      Math.abs(beam.position.y - expectedHeight / 2) < 1e-6,
      `expected beam center at ${expectedHeight / 2}, got ${beam.position.y}`,
    );
    assert.ok(
      Math.abs(beam.scale.y - expectedHeight / 28) < 1e-6,
      `expected beam scaleY ${expectedHeight / 28}, got ${beam.scale.y}`,
    );
    assert.ok(
      Math.abs(core.position.y - expectedHeight / 2) < 1e-6,
      `expected core center at ${expectedHeight / 2}, got ${core.position.y}`,
    );
    assert.ok(
      Math.abs(core.scale.y - expectedHeight / 28) < 1e-6,
      `expected core scaleY ${expectedHeight / 28}, got ${core.scale.y}`,
    );

    // 2. Pitching camera up to look directly at orbitFloor brings target into frustum and hides the arrow
    camera.lookAt(0, 36, -20);
    camera.updateMatrixWorld();
    h.controller.syncFrame(0.6);
    assert.equal(
      arrow.hidden,
      true,
      'offscreen arrow must hide once camera pitches up to frame orbitFloor',
    );

    // 3. Updating orbitFloor while camera stays fixed invalidates arrow cache and updates sky beam immediately
    camera.lookAt(0, 2.5, -20);
    camera.updateMatrixWorld();
    h.controller.handleWaypointChange({ ...aerialTarget, orbitFloor: 4 });
    h.controller.syncFrame(0.7);
    assert.equal(arrow.hidden, true, 'low orbitFloor inside level frustum hides arrow');

    h.controller.handleWaypointChange({ ...aerialTarget, orbitFloor: 44 });
    h.controller.syncFrame(0.8);
    assert.equal(
      arrow.hidden,
      false,
      'raising orbitFloor overhead must immediately invalidate arrow cache and show upward arrow',
    );
    assert.equal(chevron.style.transform, 'rotate(-90deg)');
    const updatedHeight = 44 - 0.9;
    assert.ok(Math.abs(beam.position.y - updatedHeight / 2) < 1e-6);
    assert.ok(Math.abs(beam.scale.y - updatedHeight / 28) < 1e-6);

    // 4. Missing/non-finite orbitFloor falls back cleanly to ground floor + 2.35 without NaN
    h.controller.handleWaypointChange({
      kind: 'alebrije',
      id: 'alebrije-plaza-jaguar',
      title: 'Turquoise Jaguar Guardian',
      x: 0,
      north: 20,
      floor: 0.9,
      orbitFloor: Number.NaN,
    });
    h.controller.syncFrame(0.9);
    assert.equal(
      arrow.hidden,
      true,
      'non-finite orbitFloor must fall back to ground floor + 2.35 (in frustum for level view)',
    );
    assert.equal(beam.scale.y, 1);
    assert.equal(beam.position.y, 14);
  } finally {
    setLocale('en');
  }
});
