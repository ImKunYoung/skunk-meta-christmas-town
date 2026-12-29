import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { test } from 'node:test';
import * as THREE from 'three';
import district from '../../shared/district.json' with { type: 'json' };
import { createNavigation } from '../../shared/navigation-core.js';
import { createNpcSystem } from '../../src/npcs.js';
import { createLocalPathfinder } from '../../src/pathfinding.js';
import { withMockDom } from '../helpers/mock-dom.js';

function createCamera() {
  const camera = new THREE.PerspectiveCamera(46, 1440 / 900, 0.085, 1400);
  camera.position.set(-13.4, 8.2, 21.5);
  camera.lookAt(2.5, 11.4, -56);
  camera.updateMatrixWorld();
  return camera;
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

function cloneNpcWithPath(id, path) {
  const base = district.npcs.find((n) => n.id === id);
  assert.ok(base, `expected base NPC ${id} in shared/district.json`);
  return { ...base, path };
}

function makeSyntheticBlockedNpcs() {
  return [
    cloneNpcWithPath('npc-cafe-marigold-gtr', [[-46, 67.5, 2.7]]),
    cloneNpcWithPath('npc-panteon-violin', [[3.8, 328, 11.7]]),
    cloneNpcWithPath('npc-customs', [
      [-3.5, 42.5, 0],
      [3.5, 42.5, 0],
    ]),
    cloneNpcWithPath('npc-alebrije-guide', [
      [6.2, 85, 0.9],
      [12.2, 85, 0.9],
    ]),
    cloneNpcWithPath('npc-west-station', [
      [-144.5, 116, 2.7],
      [-144.5, 130, 2.7],
    ]),
    cloneNpcWithPath('npc-panteon-bridge', [
      [-3.2, 195, 9.2],
      [1, 265, 10.9],
    ]),
    cloneNpcWithPath('npc-artist-stroll', [
      [-104, 330, 11.7],
      [-80, 352, 11.7],
    ]),
  ];
}

function measureDrain(nav, { synchronousBaseline = false, npcs, trackPathfinder = false } = {}) {
  return withMockDom(({ namesContainer }) => {
    const scene = new THREE.Scene();
    const camera = createCamera();
    let indexed = false;
    let moveFloorCalls = 0;
    let pathfinderCalls = 0;

    const countedMoveFloor = (...args) => {
      moveFloorCalls += 1;
      return nav.moveFloor(...args);
    };

    const options = {
      isIndexed: () => indexed,
      canStand: nav.canStand,
      floorAt: nav.floorAt,
      moveFloor: countedMoveFloor,
      findStandableOffset: nav.findStandableOffset,
      spots: nav.spots,
    };

    if (npcs !== undefined) {
      options.npcs = npcs;
    }

    if (synchronousBaseline) {
      // Simulate pre-fix synchronous un-sliced pathfinding without skipDirectCheck.
      const basePf = createLocalPathfinder({
        floorAt: nav.floorAt,
        canStand: nav.canStand,
        moveFloor: countedMoveFloor,
        maxExpansions: 4000,
        padding: 10,
      });
      options.planBudgetPerFrame = 2;
      options.planTimeBudgetMs = 1e6;
      options.pathfinder = {
        findPath: (start, goal) => {
          pathfinderCalls += 1;
          return basePf.findPath(start, goal);
        },
      };
    } else if (trackPathfinder) {
      const pf = createLocalPathfinder({
        floorAt: nav.floorAt,
        canStand: nav.canStand,
        moveFloor: countedMoveFloor,
        maxExpansions: 4000,
        padding: 10,
      });
      options.pathfinder = {
        createPathSearch: (start, goal, opts) => {
          pathfinderCalls += 1;
          return pf.createPathSearch(start, goal, opts);
        },
        findPath: (start, goal, opts) => {
          pathfinderCalls += 1;
          return pf.findPath(start, goal, opts);
        },
      };
    }

    const sys = createNpcSystem(scene, namesContainer, options);

    // Run arrival frames while navigation is unindexed, matching live startup behavior.
    for (let f = 1; f <= 10; f++) {
      sys.update(f * (1 / 60), 1 / 60, camera, 1440, 900);
    }

    if (!nav.isIndexed()) {
      assert.notEqual(nav.floorAt(0, 74, 0.9), undefined);
    }
    indexed = true;

    const frameTimes = [];
    let frame = 10;
    while (!sys.isPlanningComplete() && frame < 300) {
      frame += 1;
      const t0 = performance.now();
      sys.update(frame * (1 / 60), 1 / 60, camera, 1440, 900);
      frameTimes.push(performance.now() - t0);
    }

    assert.equal(sys.isPlanningComplete(), true, 'NPC planning queue must complete cleanly');

    let peakMs = 0;
    let planPeakMs = 0;
    let framesOver16 = 0;
    for (let i = 0; i < frameTimes.length; i++) {
      const ms = frameTimes[i];
      if (ms > peakMs) peakMs = ms;
      if (i > 0 && ms > planPeakMs) planPeakMs = ms;
      if (ms > 16.67) framesOver16 += 1;
    }

    return {
      frames: frameTimes.length,
      peakMs,
      planPeakMs,
      framesOver16,
      moveFloorCalls,
      pathfinderCalls,
      frameTimes,
    };
  });
}

test('time-sliced NPC pathfinding keeps post-load update() frames under budget on district.json', () => {
  // Cold measurement on a freshly created navigation instance.
  const coldNav = createNavigation(district);
  const cold = measureDrain(coldNav);

  // Warm up V8 JIT tiers before warm measurements.
  for (let w = 0; w < 3; w++) {
    measureDrain(coldNav);
  }

  const warmRuns = [];
  for (let i = 0; i < 5; i++) {
    warmRuns.push(measureDrain(coldNav));
  }
  const warmPeaks = warmRuns.map((r) => r.peakMs);
  const warmMedianPeakMs = median(warmPeaks);
  const warmMaxPeakMs = Math.max(...warmPeaks);
  const warmFramesOver16 = warmRuns.reduce((sum, r) => sum + r.framesOver16, 0);
  const warmMoveFloorCalls = warmRuns[0].moveFloorCalls;

  console.log(
    `[npc-pathfinding bench] cold peak=${cold.peakMs.toFixed(2)}ms (planPeak=${cold.planPeakMs.toFixed(2)}ms, ${cold.frames} frames, >16.67ms=${cold.framesOver16}, moveFloor=${cold.moveFloorCalls}) | ` +
      `warm medianPeak=${warmMedianPeakMs.toFixed(2)}ms maxPeak=${warmMaxPeakMs.toFixed(2)}ms (>16.67ms=${warmFramesOver16}, moveFloor=${warmMoveFloorCalls})`,
  );

  assert.equal(
    cold.framesOver16,
    0,
    `expected 0 cold frames over 16.67ms, got ${cold.framesOver16} (peak=${cold.peakMs.toFixed(2)}ms)`,
  );
  assert.equal(
    warmFramesOver16,
    0,
    `expected 0 warm frames over 16.67ms, got ${warmFramesOver16} (max=${warmMaxPeakMs.toFixed(2)}ms)`,
  );
  assert.ok(
    warmMedianPeakMs < 8,
    `expected warm median peak npcSystem.update() < 8ms, got ${warmMedianPeakMs.toFixed(2)}ms`,
  );
});

test('skipDirectCheck reduces moveFloor calls on synthetic blocked patrols without exceeding frame budget', () => {
  const nav = createNavigation(district);
  const syntheticNpcs = makeSyntheticBlockedNpcs();

  const cold = measureDrain(nav, { npcs: syntheticNpcs, trackPathfinder: true });

  for (let w = 0; w < 3; w++) {
    measureDrain(nav, { npcs: syntheticNpcs, trackPathfinder: true });
  }

  const warmRuns = [];
  for (let i = 0; i < 5; i++) {
    warmRuns.push(measureDrain(nav, { npcs: syntheticNpcs, trackPathfinder: true }));
  }
  const warmPeaks = warmRuns.map((r) => r.peakMs);
  const warmMedianPeakMs = median(warmPeaks);
  const warmMaxPeakMs = Math.max(...warmPeaks);
  const warmFramesOver16 = warmRuns.reduce((sum, r) => sum + r.framesOver16, 0);
  const warmMoveFloorCalls = warmRuns[0].moveFloorCalls;
  const warmPathfinderCalls = warmRuns[0].pathfinderCalls;

  // Synchronous pathfinder comparison (without resumable A* time-slicing or skipDirectCheck).
  const baseline = measureDrain(nav, { npcs: syntheticNpcs, synchronousBaseline: true });

  console.log(
    `[npc-pathfinding synthetic bench] cold peak=${cold.peakMs.toFixed(2)}ms (>16.67ms=${cold.framesOver16}, searches=${cold.pathfinderCalls}, moveFloor=${cold.moveFloorCalls}) | ` +
      `warm medianPeak=${warmMedianPeakMs.toFixed(2)}ms maxPeak=${warmMaxPeakMs.toFixed(2)}ms (>16.67ms=${warmFramesOver16}, searches=${warmPathfinderCalls}, moveFloor=${warmMoveFloorCalls}) | ` +
      `sync-pathfinder peak=${baseline.peakMs.toFixed(2)}ms (searches=${baseline.pathfinderCalls}, moveFloor=${baseline.moveFloorCalls})`,
  );

  assert.ok(
    warmPathfinderCalls > 0,
    `expected synthetic blocked patrols to trigger > 0 pathfinder searches, got ${warmPathfinderCalls}`,
  );
  assert.ok(
    baseline.pathfinderCalls > 0,
    `expected baseline synthetic blocked patrols to trigger > 0 pathfinder searches, got ${baseline.pathfinderCalls}`,
  );
  assert.ok(
    warmMoveFloorCalls < baseline.moveFloorCalls,
    `expected skipDirectCheck to reduce moveFloor calls (${warmMoveFloorCalls} vs ${baseline.moveFloorCalls})`,
  );
  assert.equal(
    cold.framesOver16,
    0,
    `expected 0 cold synthetic frames over 16.67ms, got ${cold.framesOver16} (peak=${cold.peakMs.toFixed(2)}ms)`,
  );
  assert.equal(
    warmFramesOver16,
    0,
    `expected 0 warm synthetic frames over 16.67ms, got ${warmFramesOver16} (max=${warmMaxPeakMs.toFixed(2)}ms)`,
  );
});
