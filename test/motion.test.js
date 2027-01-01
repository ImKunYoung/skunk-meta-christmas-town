import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
import { transit } from '../shared/navigation.js';
import { createMotionController, executeTickStep, REDUCED_MOTION_QUERY } from '../src/motion.js';
import { createTransitSystem } from '../src/transit.js';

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

test('executeTickStep advances stepTransit before walk so trolley and cable car riders stay locked to the vehicle at 120Hz, 60Hz, 30Hz, and 0.21s spikes', () => {
  const scene = new THREE.Scene();
  const sys = createTransitSystem(scene);
  sys.update(0, 0.016);
  scene.updateMatrixWorld(true);

  const cableMatches = sys.nearestBoardable(-24, 158, 8.1);
  const dockedCable = cableMatches.find((m) => m.kind === 'cablecar' && m.boardable);
  let dockedTrolley = null;
  let searchTime = 0;
  for (let step = 0; step < 600 && !dockedTrolley; step += 1) {
    searchTime += 0.25;
    sys.update(searchTime, 0.25);
    for (const st of transit.trolley.stations) {
      const match = sys
        .nearestBoardable(st.platform[0], st.platform[1], st.platform[2])
        .find((m) => m.kind === 'trolley' && m.boardable);
      if (match) {
        dockedTrolley = match;
        break;
      }
    }
  }
  assert.ok(dockedTrolley && dockedCable, 'expected boardable trolley and cable car vehicles');

  for (const riding of [
    { kind: 'trolley', vehicle: dockedTrolley.vehicle },
    { kind: 'cablecar', vehicle: dockedCable.vehicle },
  ]) {
    const motion = createMotionController({ matchMedia: null });
    const self = { x: 0, north: 0, floor: 0 };
    let transitUpdateCount = 0;
    let transitSteppedThisTick = false;
    const syncFlags = [];

    const world = {
      yaw: 0,
      npcs: { getAgents: () => [] },
      transit: sys,
      stepTransit(simTime, simDt, ambientTime, syncInstances = true) {
        transitUpdateCount += 1;
        syncFlags.push(syncInstances);
        sys.update(simTime, simDt, null, ambientTime, syncInstances);
        transitSteppedThisTick = Boolean(syncInstances);
      },
      resetRenderInfo() {},
      frame(ambientTime, _ambientDt, _dt, _player, simTime = ambientTime, simDt = 0) {
        const alreadyStepped = transitSteppedThisTick;
        transitSteppedThisTick = false;
        if (!alreadyStepped) {
          this.stepTransit(simTime, simDt, ambientTime, true);
          transitSteppedThisTick = false;
        }
      },
    };

    const stepSequence = [1 / 120, 1 / 60, 1 / 30, 0.21, 1 / 60, 0.21];
    // Warm up past any initial dock dwell so the vehicle is actively moving.
    for (let i = 0; i < 40; i += 1) {
      executeTickStep({
        dt: 0.2,
        time: i * 200,
        motion,
        self,
        riding,
        modalOpen: false,
        mapOpen: false,
        world,
        districtMap: null,
        cocoAudio: { update() {} },
        voice: null,
        others: null,
        applyContinuousLook() {},
        walk() {
          const pose = world.transit.getRiderPose(riding);
          self.x = pose.x;
          self.north = pose.north;
          self.floor = pose.floor;
        },
        shouldCheckInteractions: () => false,
        checkInteractions() {},
      });
    }

    transitUpdateCount = 0;
    syncFlags.length = 0;
    let totalDisplacement = 0;
    let prevX = self.x;
    let prevNorth = self.north;
    let prevFloor = self.floor;
    for (let i = 0; i < stepSequence.length; i += 1) {
      const dt = stepSequence[i];
      executeTickStep({
        dt,
        time: 10_000 + i * 250,
        motion,
        self,
        riding,
        modalOpen: false,
        mapOpen: false,
        world,
        districtMap: null,
        cocoAudio: { update() {} },
        voice: null,
        others: null,
        applyContinuousLook() {},
        walk() {
          const pose = world.transit.getRiderPose(riding);
          self.x = pose.x;
          self.north = pose.north;
          self.floor = pose.floor;
        },
        shouldCheckInteractions: () => false,
        checkInteractions() {},
      });

      const renderedPose = world.transit.getRiderPose(riding);
      const horizErr = Math.hypot(self.x - renderedPose.x, self.north - renderedPose.north);
      const vertErr = Math.abs(self.floor - renderedPose.floor);
      assert.equal(horizErr, 0, `${riding.kind} horizontal lag must be 0 at dt=${dt}`);
      assert.equal(vertErr, 0, `${riding.kind} vertical lag must be 0 at dt=${dt}`);
      totalDisplacement += Math.hypot(
        self.x - prevX,
        self.north - prevNorth,
        self.floor - prevFloor,
      );
      prevX = self.x;
      prevNorth = self.north;
      prevFloor = self.floor;
    }

    assert.ok(totalDisplacement > 0.5, `expected ${riding.kind} to move during alignment check`);
    assert.equal(
      transitUpdateCount,
      stepSequence.length,
      `${riding.kind} must advance transit exactly once per tick (no double-step in world.frame)`,
    );
    assert.deepEqual(
      syncFlags,
      stepSequence.map(() => true),
    );

    // When motion is paused, stepTransit receives simDt=0 and the vehicle stays frozen.
    motion.setPaused(true);
    const frozenPose = world.transit.getRiderPose(riding);
    executeTickStep({
      dt: 0.21,
      time: 20_000,
      motion,
      self,
      riding,
      modalOpen: false,
      mapOpen: false,
      world,
      districtMap: null,
      cocoAudio: { update() {} },
      voice: null,
      others: null,
      applyContinuousLook() {},
      walk() {
        const pose = world.transit.getRiderPose(riding);
        self.x = pose.x;
        self.north = pose.north;
        self.floor = pose.floor;
      },
      shouldCheckInteractions: () => false,
      checkInteractions() {},
    });
    const afterPausedPose = world.transit.getRiderPose(riding);
    assert.equal(afterPausedPose.x, frozenPose.x);
    assert.equal(afterPausedPose.north, frozenPose.north);
    assert.equal(afterPausedPose.floor, frozenPose.floor);

    motion.dispose();
  }
});
