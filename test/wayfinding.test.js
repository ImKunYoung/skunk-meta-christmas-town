import assert from 'node:assert/strict';
import { test } from 'node:test';
import { RUN_SPEED, resolveSlidingStep, WALK_SPEED } from '../shared/navigation.js';
import { buildMapGeometry, createDistrictMap } from '../src/district-map.js';
import { setLocale, t } from '../src/i18n.js';
import {
  computeFollowStep,
  computeOffscreenIndicator,
  computeWaypointMetrics,
  createWayfindingController,
  FOLLOW_BLOCKED_PAUSE_MS,
  FOLLOW_RUN_THRESHOLD,
  FOLLOW_STOP_DIST,
  formatMinimapWaypointLabel,
  lerpAngle,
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
