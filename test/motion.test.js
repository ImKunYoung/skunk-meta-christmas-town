import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createMotionController, executeTickStep, REDUCED_MOTION_QUERY } from '../src/motion.js';

function createMockMediaQuery(initialMatches = false) {
  let matches = initialMatches;
  const listeners = new Set();
  return {
    media: REDUCED_MOTION_QUERY,
    get matches() {
      return matches;
    },
    dispatch(nextMatches) {
      matches = nextMatches;
      const event = { matches, media: REDUCED_MOTION_QUERY };
      for (const fn of listeners) fn(event);
    },
    get listenerCount() {
      return listeners.size;
    },
    addEventListener(type, fn) {
      if (type === 'change') listeners.add(fn);
    },
    removeEventListener(type, fn) {
      if (type === 'change') listeners.delete(fn);
    },
  };
}

test('initializes paused when prefers-reduced-motion: reduce matches', () => {
  let queried = null;
  const mql = createMockMediaQuery(true);
  const controller = createMotionController({
    matchMedia: (q) => {
      queried = q;
      return mql;
    },
  });
  assert.equal(queried, REDUCED_MOTION_QUERY);
  assert.equal(controller.paused, true);
  assert.equal(controller.userOverride, false);
  assert.deepEqual(controller.step(0.016), {
    ambientTime: 0,
    ambientDt: 0,
    simTime: 0,
    simDt: 0,
  });
  const second = controller.step(0.05);
  assert.equal(second.ambientTime, 0);
  assert.equal(second.ambientDt, 0);
  assert.equal(second.simTime, 0);
  assert.equal(second.simDt, 0);
  assert.equal(controller.simTime, 0);
  controller.dispose();
  assert.equal(mql.listenerCount, 0);
});

test('defaults to unpaused when matchMedia is unavailable', () => {
  const controller = createMotionController({ matchMedia: null });
  assert.equal(controller.paused, false);
  assert.deepEqual(controller.step(0.02), {
    ambientTime: 0.02,
    ambientDt: 0.02,
    simTime: 0.02,
    simDt: 0.02,
  });
});

test('follows OS reduced-motion changes until an explicit in-session override is set', () => {
  const mql = createMockMediaQuery(false);
  const changes = [];
  const controller = createMotionController({
    matchMedia: () => mql,
    onChange: (state) => changes.push(state.paused),
  });

  assert.equal(controller.paused, false);
  mql.dispatch(true);
  assert.equal(controller.paused, true);
  assert.deepEqual(changes, [true]);

  mql.dispatch(false);
  assert.equal(controller.paused, false);
  assert.deepEqual(changes, [true, false]);

  // Explicit user toggle overrides subsequent OS media query changes.
  controller.toggle();
  assert.equal(controller.paused, true);
  assert.equal(controller.userOverride, true);
  assert.deepEqual(changes, [true, false, true]);

  mql.dispatch(false);
  assert.equal(controller.paused, true);
  assert.deepEqual(changes, [true, false, true]);

  controller.dispose();
});

test('freezes ambientTime and simTime when paused, then resumes both smoothly', () => {
  const mql = createMockMediaQuery(false);
  const controller = createMotionController({ matchMedia: () => mql });

  assert.deepEqual(controller.step(0.05), {
    ambientTime: 0.05,
    ambientDt: 0.05,
    simTime: 0.05,
    simDt: 0.05,
  });
  assert.deepEqual(controller.step(0.05), {
    ambientTime: 0.1,
    ambientDt: 0.05,
    simTime: 0.1,
    simDt: 0.05,
  });

  controller.toggle();
  assert.equal(controller.paused, true);
  const paused1 = controller.step(0.05);
  assert.equal(paused1.ambientTime, 0.1);
  assert.equal(paused1.ambientDt, 0);
  assert.equal(paused1.simTime, 0.1);
  assert.equal(paused1.simDt, 0);

  const paused2 = controller.step(0.05);
  assert.equal(paused2.ambientTime, 0.1);
  assert.equal(paused2.ambientDt, 0);
  assert.equal(paused2.simTime, 0.1);
  assert.equal(paused2.simDt, 0);
  assert.equal(controller.simTime, 0.1);

  // Invalid or non-positive dt values are clamped to 0 for both clocks.
  const invalid = controller.step(-0.1);
  assert.equal(invalid.ambientDt, 0);
  assert.equal(invalid.simDt, 0);
  assert.equal(invalid.simTime, 0.1);

  controller.toggle();
  assert.equal(controller.paused, false);
  const resumed = controller.step(0.025);
  assert.ok(Math.abs(resumed.ambientTime - 0.125) < 1e-9);
  assert.equal(resumed.ambientDt, 0.025);
  assert.ok(Math.abs(resumed.simTime - 0.125) < 1e-9);
  assert.equal(resumed.simDt, 0.025);
  controller.dispose();
});

test('executeTickStep reuses listener scratch object and gates idle voice.updateSpatial calls while modal or map is open without riding', () => {
  const motion = createMotionController({ matchMedia: null });
  const self = { x: 5, north: 10, floor: 1 };
  const others = new Map([['peer-1', { x: 8, north: 10, floor: 1 }]]);
  const world = {
    yaw: 0.5,
    npcs: { getAgents: () => [] },
    stepTransit() {},
    resetRenderInfo() {},
    frame() {},
  };
  const audioListeners = [];
  const cocoAudio = {
    update(_dt, listener) {
      audioListeners.push(listener);
    },
  };
  let activePannerCount = 0;
  let spatialCalls = 0;
  const voice = {
    get activePannerCount() {
      return activePannerCount;
    },
    updateSpatial() {
      spatialCalls++;
    },
  };

  function tick({ modalOpen = false, mapOpen = false, riding = null } = {}) {
    executeTickStep({
      dt: 0.016,
      time: 1000,
      motion,
      self,
      riding,
      modalOpen,
      mapOpen,
      world,
      districtMap: null,
      cocoAudio,
      voice,
      others,
      applyContinuousLook() {},
      walk() {},
      shouldCheckInteractions: () => false,
      checkInteractions() {},
    });
  }

  // Normal ticks call updateSpatial and reuse the same listener object reference.
  tick();
  self.x = 6;
  tick();
  assert.equal(spatialCalls, 2);
  assert.equal(audioListeners.length, 2);
  assert.equal(audioListeners[0], audioListeners[1]);
  assert.equal(audioListeners[1].x, 6);

  // Idle modal/map with no active panners and not riding skips voice.updateSpatial.
  spatialCalls = 0;
  for (let i = 0; i < 5; i++) {
    tick({ modalOpen: true, riding: null });
    tick({ mapOpen: true, riding: null });
  }
  assert.equal(spatialCalls, 0);

  // When active panners exist during an open modal, updateSpatial still runs so speakers and idle reclamation update.
  activePannerCount = 2;
  tick({ modalOpen: true, riding: null });
  assert.equal(spatialCalls, 1);

  // When riding transit during an open modal, updateSpatial still runs even with 0 active panners.
  activePannerCount = 0;
  tick({ modalOpen: true, riding: { kind: 'trolley', vehicle: 0 } });
  assert.equal(spatialCalls, 2);

  motion.dispose();
});

test('executeTickStep forwards world.alebrijes to cocoAudio.update when active and passes null while motion.paused is true', () => {
  const motion = createMotionController({ matchMedia: null });
  const self = { x: 0, north: 0, floor: 0 };
  const fakeAlebrijes = { queryNearestAudioTarget: () => null };
  const world = {
    yaw: 0,
    npcs: { getAgents: () => [] },
    alebrijes: fakeAlebrijes,
    stepTransit() {},
    resetRenderInfo() {},
    frame() {},
  };
  const receivedAlebrijes = [];
  const cocoAudio = {
    update(_dt, _listener, _agents, alebrijes) {
      receivedAlebrijes.push(alebrijes);
    },
  };

  function tick() {
    executeTickStep({
      dt: 0.016,
      time: 1000,
      motion,
      self,
      riding: null,
      world,
      districtMap: null,
      cocoAudio,
      voice: null,
      others: null,
      applyContinuousLook() {},
      walk() {},
      shouldCheckInteractions: () => false,
      checkInteractions() {},
    });
  }

  tick();
  assert.equal(receivedAlebrijes.at(-1), fakeAlebrijes);

  motion.setPaused(true);
  tick();
  assert.equal(
    receivedAlebrijes.at(-1),
    null,
    'motion.paused must pass null alebrijes to suppress repeated flyby cues',
  );

  motion.setPaused(false);
  world.alebrijes = null;
  tick();
  assert.equal(receivedAlebrijes.at(-1), null, 'lazy unloaded world.alebrijes must pass null');

  motion.dispose();
});

test('executeTickStep invokes districtMap.syncTrackedNpcWaypoint after world.frame and before wayfinding.syncFrame on active ticks only', () => {
  const motion = createMotionController({ matchMedia: null });
  const self = { x: 0, north: 0, floor: 0 };
  const callOrder = [];
  const world = {
    yaw: 0,
    npcs: { getAgents: () => [] },
    stepTransit() {},
    resetRenderInfo() {},
    frame() {
      callOrder.push('world.frame');
    },
  };
  const districtMap = {
    flushVisitorMoves() {},
    syncTrackedNpcWaypoint() {
      callOrder.push('districtMap.syncTrackedNpcWaypoint');
    },
  };
  const wayfinding = {
    syncFrame() {
      callOrder.push('wayfinding.syncFrame');
    },
  };
  const cocoAudio = { update() {} };

  executeTickStep({
    dt: 0.016,
    time: 1000,
    motion,
    self,
    riding: null,
    modalOpen: false,
    mapOpen: false,
    world,
    districtMap,
    wayfinding,
    cocoAudio,
    voice: null,
    others: null,
    applyContinuousLook() {},
    walk() {},
    shouldCheckInteractions: () => false,
    checkInteractions() {},
  });
  assert.deepEqual(callOrder, [
    'world.frame',
    'districtMap.syncTrackedNpcWaypoint',
    'wayfinding.syncFrame',
  ]);

  callOrder.length = 0;
  executeTickStep({
    dt: 0.016,
    time: 1016,
    motion,
    self,
    riding: null,
    modalOpen: true,
    mapOpen: false,
    world,
    districtMap,
    wayfinding,
    cocoAudio,
    voice: null,
    others: null,
    applyContinuousLook() {},
    walk() {},
    shouldCheckInteractions: () => false,
    checkInteractions() {},
  });
  assert.deepEqual(callOrder, []);

  motion.dispose();
});

test('executeTickStep passes syncCharacterWaypoint: false to flushVisitorMoves during exploration only', () => {
  const motion = createMotionController({ matchMedia: null });
  const self = { x: 0, north: 0, floor: 0 };
  const flushArgs = [];
  const world = {
    yaw: 0,
    npcs: { getAgents: () => [] },
    stepTransit() {},
    resetRenderInfo() {},
    frame() {},
  };
  const districtMap = {
    flushVisitorMoves(...args) {
      flushArgs.push(args);
    },
    syncTrackedNpcWaypoint() {},
  };
  const cocoAudio = { update() {} };

  executeTickStep({
    dt: 0.016,
    time: 1000,
    motion,
    self,
    riding: null,
    modalOpen: false,
    mapOpen: false,
    world,
    districtMap,
    wayfinding: { syncFrame() {} },
    cocoAudio,
    voice: null,
    others: null,
    applyContinuousLook() {},
    walk() {},
    shouldCheckInteractions: () => false,
    checkInteractions() {},
  });
  assert.deepEqual(flushArgs, [[{ syncCharacterWaypoint: false }]]);

  flushArgs.length = 0;
  executeTickStep({
    dt: 0.016,
    time: 1016,
    motion,
    self,
    riding: null,
    modalOpen: false,
    mapOpen: true,
    world,
    districtMap,
    wayfinding: { syncFrame() {} },
    cocoAudio,
    voice: null,
    others: null,
    applyContinuousLook() {},
    walk() {},
    shouldCheckInteractions: () => false,
    checkInteractions() {},
  });
  assert.deepEqual(flushArgs, [[]]);

  motion.dispose();
});
