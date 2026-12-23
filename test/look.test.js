import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createDistrictMap } from '../src/district-map.js';
import { createLookController, formatAimTransform } from '../src/look.js';

function createMockWorld({ yaw = 0, pitch = -0.05, selfieOrbit = false } = {}) {
  let currentYaw = yaw;
  let currentPitch = pitch;
  const clamp = (v, min, max) => Math.max(min, Math.min(max, v));
  return {
    lookCalls: 0,
    turnByCalls: 0,
    get yaw() {
      return currentYaw;
    },
    get pitch() {
      return currentPitch;
    },
    get selfieOrbit() {
      return selfieOrbit;
    },
    set selfieOrbit(val) {
      selfieOrbit = val;
    },
    turnBy(dYaw, dPitch = 0) {
      this.turnByCalls += 1;
      if (selfieOrbit) return;
      currentYaw = (currentYaw + dYaw) % (Math.PI * 2);
      currentPitch = clamp(currentPitch + dPitch, -1.22, 1.22);
    },
    look(dx, dy) {
      this.lookCalls += 1;
      this.turnBy(dx * 0.0045, -dy * 0.004);
    },
    resetPitch() {
      currentPitch = -0.05;
    },
  };
}

function createTrackedHud() {
  let pitchValue = '';
  let pitchWrites = 0;
  const dataset = {
    get pitch() {
      return pitchValue;
    },
    set pitch(val) {
      pitchValue = String(val);
      pitchWrites += 1;
    },
  };
  return {
    hud: { dataset },
    get pitchWrites() {
      return pitchWrites;
    },
    get pitchValue() {
      return pitchValue;
    },
  };
}

function createTrackedMapAim() {
  let transform = '';
  let transformWrites = 0;
  return {
    mapAim: {
      setAttribute(name, value) {
        if (name === 'transform') {
          transform = String(value);
          transformWrites += 1;
        }
      },
    },
    get transform() {
      return transform;
    },
    get transformWrites() {
      return transformWrites;
    },
  };
}

function simulatePointerLookRate({
  eventsPerSecond,
  framesPerSecond = 60,
  interactionGateMs = 150,
}) {
  const self = { x: 12.5, north: 48.25, floor: 0, angle: 0 };
  const world = createMockWorld({ yaw: 0, pitch: -0.05 });
  const trackedHud = createTrackedHud();
  const trackedAim = createTrackedMapAim();
  let headingChanges = 0;
  let interactionChecks = 0;

  const controller = createLookController({
    getSelf: () => self,
    getWorld: () => world,
    hud: trackedHud.hud,
    mapAim: trackedAim.mapAim,
    onHeadingChanged: () => {
      headingChanges += 1;
    },
  });

  controller.syncPitch();
  const initialPitchWrites = trackedHud.pitchWrites;

  const dxPerEvent = 320 / eventsPerSecond;
  const dyPerEvent = -120 / eventsPerSecond;
  const frameIntervalMs = 1000 / framesPerSecond;
  const eventIntervalMs = 1000 / eventsPerSecond;

  let nextEventAt = 0;
  let nextFrameAt = frameIntervalMs;
  let lastInteractionCheck = -Infinity;
  let eventsDispatched = 0;
  let framesRun = 0;

  while (eventsDispatched < eventsPerSecond || framesRun < framesPerSecond) {
    if (eventsDispatched < eventsPerSecond && nextEventAt <= nextFrameAt) {
      controller.queuePointerLook(dxPerEvent, dyPerEvent);
      eventsDispatched += 1;
      nextEventAt += eventIntervalMs;
    } else if (framesRun < framesPerSecond) {
      const now = nextFrameAt;
      controller.flushFrame();
      if (now - lastInteractionCheck >= interactionGateMs) {
        lastInteractionCheck = now;
        interactionChecks += 1;
      }
      framesRun += 1;
      nextFrameAt += frameIntervalMs;
    }
  }

  return {
    self,
    world,
    pitchWrites: trackedHud.pitchWrites - initialPitchWrites,
    aimWrites: trackedAim.transformWrites,
    aimTransform: trackedAim.transform,
    headingChanges,
    interactionChecks,
  };
}

test('coalesces 250 Hz and 1000 Hz pointer look to at most 60 DOM writes/s and 7 interaction checks/s', () => {
  for (const rate of [250, 1000]) {
    const result = simulatePointerLookRate({ eventsPerSecond: rate });
    assert.ok(result.pitchWrites <= 60, `${rate} Hz pitchWrites=${result.pitchWrites} exceeded 60`);
    assert.ok(result.aimWrites <= 60, `${rate} Hz aimWrites=${result.aimWrites} exceeded 60`);
    assert.ok(
      result.interactionChecks <= 7,
      `${rate} Hz interactionChecks=${result.interactionChecks} exceeded 7`,
    );
    assert.equal(result.world.lookCalls, 60);

    // Exact sensitivity: total dx = 320, total dy = -120
    const expectedYaw = (320 * 0.0045) % (Math.PI * 2);
    const expectedPitch = Math.max(-1.22, Math.min(1.22, -0.05 + 120 * 0.004));
    assert.ok(
      Math.abs(result.self.angle - expectedYaw) < 1e-9,
      `yaw mismatch at ${rate} Hz: ${result.self.angle} vs ${expectedYaw}`,
    );
    assert.ok(
      Math.abs(result.world.pitch - expectedPitch) < 1e-9,
      `pitch mismatch at ${rate} Hz: ${result.world.pitch} vs ${expectedPitch}`,
    );
    assert.equal(
      result.aimTransform,
      formatAimTransform(result.self.x, result.self.north, result.self.angle),
    );
  }
});

test('pure horizontal look skips hud.dataset.pitch writes; pure vertical look skips #map-aim and deduplicates at clamp', () => {
  const self = { x: 4, north: 20, floor: 0, angle: 0 };
  const world = createMockWorld({ yaw: 0, pitch: 0 });
  const trackedHud = createTrackedHud();
  const trackedAim = createTrackedMapAim();
  let headingChanges = 0;

  const controller = createLookController({
    getSelf: () => self,
    world,
    hud: trackedHud.hud,
    mapAim: trackedAim.mapAim,
    onHeadingChanged: () => {
      headingChanges += 1;
    },
  });

  controller.syncPitch();
  assert.equal(trackedHud.pitchWrites, 1);

  // Pure horizontal look
  for (let i = 0; i < 20; i += 1) controller.queuePointerLook(5, 0);
  controller.flushFrame();
  assert.equal(
    trackedHud.pitchWrites,
    1,
    'pure horizontal look must not rewrite hud.dataset.pitch',
  );
  assert.equal(trackedAim.transformWrites, 1);
  assert.equal(headingChanges, 1);

  // Pure vertical look up to pitch clamp
  controller.queuePointerLook(0, -1000);
  controller.flushFrame();
  assert.equal(trackedHud.pitchValue, '1.220');
  assert.equal(trackedHud.pitchWrites, 2);
  assert.equal(trackedAim.transformWrites, 1, 'pure vertical look must not rewrite #map-aim');
  assert.equal(headingChanges, 1, 'pure vertical look must not fire onHeadingChanged');

  // Additional vertical look while already clamped produces zero DOM writes
  controller.queuePointerLook(0, -200);
  controller.flushFrame();
  assert.equal(trackedHud.pitchWrites, 2, 'clamped pitch must not rewrite hud.dataset.pitch');

  // Reset pitch updates once and deduplicates repeat resets
  controller.resetPitch();
  assert.equal(trackedHud.pitchValue, '-0.050');
  assert.equal(trackedHud.pitchWrites, 3);
  controller.resetPitch();
  assert.equal(trackedHud.pitchWrites, 3);
});

test('applyTurn, flushFrame continuous look, clearPending, and selfieOrbit behave consistently', () => {
  const self = { x: 0, north: 10, floor: 0, angle: 0 };
  const world = createMockWorld({ yaw: 0, pitch: 0 });
  const trackedHud = createTrackedHud();
  const trackedAim = createTrackedMapAim();
  let headingChanges = 0;

  const controller = createLookController({
    getSelf: () => self,
    world,
    hud: trackedHud.hud,
    mapAim: trackedAim.mapAim,
    onHeadingChanged: () => {
      headingChanges += 1;
    },
  });

  // Tap turn
  controller.applyTurn(0.25, 0.1);
  assert.equal(self.angle, 0.25);
  assert.equal(trackedHud.pitchValue, '0.100');
  assert.equal(headingChanges, 1);

  // Continuous turn combined with pointer look in a single frame produces 1 pitch write & 1 aim write
  controller.queuePointerLook(10, -5);
  controller.flushFrame({ yawDelta: 0.1, pitchDelta: 0.05 });
  assert.equal(trackedHud.pitchWrites, 2);
  assert.equal(trackedAim.transformWrites, 2);
  assert.equal(headingChanges, 2);

  // clearPending drops queued pointer deltas
  controller.queuePointerLook(50, 50);
  controller.clearPending();
  assert.equal(controller.flushFrame(), false);
  assert.equal(trackedAim.transformWrites, 2);

  // selfieOrbit does not mutate self.angle or #map-aim
  world.selfieOrbit = true;
  controller.queuePointerLook(40, 0);
  controller.flushFrame();
  assert.equal(headingChanges, 2);
  assert.equal(trackedAim.transformWrites, 2);
});

function createMockDistrictMapDom() {
  const elements = new Map();
  let arrowQueryCount = 0;
  let modalSelfTransformWrites = 0;
  let arrowTransformWrites = 0;

  function makeEl(id, { hidden = false } = {}) {
    const attrs = new Map();
    const classSet = new Set();
    const listeners = new Map();
    return {
      id,
      hidden,
      value: 'all',
      checked: false,
      textContent: '',
      title: '',
      children: [],
      style: {
        setProperty() {},
      },
      dataset: {},
      classList: {
        add: (...cls) => {
          for (const c of cls) classSet.add(c);
        },
        remove: (...cls) => {
          for (const c of cls) classSet.delete(c);
        },
        toggle: (c, force) => (force ? classSet.add(c) : classSet.delete(c)),
        contains: (c) => classSet.has(c),
      },
      setAttribute(name, value) {
        attrs.set(name, String(value));
        if (id === 'modal-map-self' && name === 'transform') modalSelfTransformWrites += 1;
        if (id === 'modal-self-arrow' && name === 'transform') arrowTransformWrites += 1;
      },
      getAttribute(name) {
        return attrs.get(name) ?? null;
      },
      removeAttribute(name) {
        attrs.delete(name);
      },
      hasAttribute(name) {
        return attrs.has(name);
      },
      append() {},
      replaceChildren() {},
      focus() {},
      closest() {
        return null;
      },
      querySelector(selector) {
        if (id === 'modal-map-self' && selector === '.self-arrow') {
          arrowQueryCount += 1;
          return arrowEl;
        }
        return null;
      },
      querySelectorAll() {
        return [];
      },
      addEventListener(type, fn) {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type).add(fn);
      },
      removeEventListener(type, fn) {
        listeners.get(type)?.delete(fn);
      },
      dispatch(type, event = {}) {
        for (const fn of listeners.get(type) ?? []) fn(event);
      },
      getBoundingClientRect() {
        return { left: 0, top: 0, width: 400, height: 400 };
      },
    };
  }

  const arrowEl = makeEl('modal-self-arrow');
  const modalEl = makeEl('district-map-modal', { hidden: true });
  const modalSelfGroup = makeEl('modal-map-self');
  elements.set('district-map-modal', modalEl);
  elements.set('modal-map-self', modalSelfGroup);

  const mockDoc = {
    body: { children: [], contains: () => true },
    documentElement: {},
    activeElement: null,
    contains: () => true,
    getElementById(id) {
      if (!elements.has(id)) elements.set(id, makeEl(id));
      return elements.get(id);
    },
    createElement(tag) {
      return makeEl(`el-${tag}`);
    },
    createElementNS(_ns, tag) {
      return makeEl(`svg-${tag}`);
    },
    addEventListener() {},
    removeEventListener() {},
  };

  return {
    mockDoc,
    modalEl,
    modalSelfGroup,
    arrowEl,
    get arrowQueryCount() {
      return arrowQueryCount;
    },
    get modalSelfTransformWrites() {
      return modalSelfTransformWrites;
    },
    get arrowTransformWrites() {
      return arrowTransformWrites;
    },
  };
}

test('districtMap.syncSelf caches .self-arrow, skips hidden modal SVG writes, keeps waypoint check active, and syncs on open()', () => {
  const dom = createMockDistrictMapDom();
  const prevDoc = globalThis.document;
  globalThis.document = dom.mockDoc;

  try {
    const self = { id: 'self-1', name: 'Sol', x: 10, north: 20, floor: 0, angle: 0 };
    const others = new Map();
    const reachedWaypoints = [];

    const districtMap = createDistrictMap({
      getSelf: () => self,
      getOthers: () => others,
      discoveredSpots: new Set(),
      triggeredEvents: new Set(),
      onWaypointReached: (wp) => reachedWaypoints.push(wp),
    });

    // Cached once during initialization
    assert.equal(dom.arrowQueryCount, 1);

    // While modal.hidden is true, repeated syncSelf() calls perform zero queries and zero SVG writes
    for (let i = 1; i <= 100; i += 1) {
      self.angle = i * 0.05;
      districtMap.syncSelf({ positionChanged: false });
    }
    assert.equal(dom.arrowQueryCount, 1, 'syncSelf must not re-query .self-arrow');
    assert.equal(dom.modalSelfTransformWrites, 0, 'hidden modal must not mutate modalSelfGroup');
    assert.equal(dom.arrowTransformWrites, 0, 'hidden modal must not mutate .self-arrow');

    // Position updates while modal is hidden still skip SVG writes
    self.x = 25.5;
    self.north = 60.25;
    self.angle = Math.PI / 2;
    districtMap.syncSelf({ positionChanged: true });
    assert.equal(dom.modalSelfTransformWrites, 0);
    assert.equal(dom.arrowTransformWrites, 0);

    // Opening the modal immediately renders the exact current position and heading arrow on first frame
    others.set('friend-1', { id: 'friend-1', name: 'Luna', x: 40, north: 80, floor: 0, angle: 0 });
    districtMap.open({ focusVisitorId: 'friend-1' });
    assert.equal(dom.modalEl.hidden, false);
    assert.equal(dom.arrowQueryCount, 1, 'open() must reuse cached .self-arrow');
    assert.equal(dom.modalSelfTransformWrites, 1);
    assert.equal(dom.arrowTransformWrites, 1);
    assert.equal(dom.modalSelfGroup.getAttribute('transform'), 'translate(25.50 -60.25)');
    assert.equal(dom.arrowEl.getAttribute('transform'), 'rotate(90.0)');

    // Set waypoint to friend-1, close modal, move to waypoint coordinates
    dom.mockDoc.getElementById('map-detail-waypoint').dispatch('click');
    assert.ok(districtMap.getWaypoint(), 'expected active waypoint');
    districtMap.close();
    assert.equal(dom.modalEl.hidden, true);

    self.x = 40;
    self.north = 80;
    self.angle = Math.PI;
    // Pure heading sync while hidden skips SVG writes and waypoint check
    districtMap.syncSelf({ positionChanged: false });
    assert.equal(dom.modalSelfTransformWrites, 1);
    assert.equal(dom.arrowTransformWrites, 1);
    assert.equal(reachedWaypoints.length, 0);

    // Position sync while hidden still skips SVG writes but fires waypoint arrival
    districtMap.syncSelf({ positionChanged: true });
    assert.equal(dom.modalSelfTransformWrites, 1);
    assert.equal(dom.arrowTransformWrites, 1);
    assert.equal(reachedWaypoints.length, 1);
    assert.equal(reachedWaypoints[0].id, 'friend-1');
  } finally {
    globalThis.document = prevDoc;
  }
});
