import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
import {
  canStand,
  findStandableOffset,
  floorAt,
  isIndexed,
  moveFloor,
} from '../shared/navigation.js';
import { withMockDom } from './helpers/mock-dom.js';

const { createNpcSystem } = await import('../src/npcs.js');
const { localizeNpc } = await import('../src/i18n.js');
const { createLocalPathfinder } = await import('../src/pathfinding.js');

test('createNpcSystem batches all 57 NPCs into <= 27 InstancedMeshes with 0 uninstanced Meshes', () => {
  withMockDom(({ namesContainer }) => {
    const scene = new THREE.Scene();
    const sys = createNpcSystem(scene, namesContainer);

    assert.equal(sys.count, 57, 'expected 57 NPCs');
    assert.equal(sys.getAgents().length, 57);
    assert.ok(
      sys.getAgents().every((agent) => agent.label.getAttribute('aria-hidden') === 'true'),
      'expected every decorative span.npc-tag to set aria-hidden="true"',
    );

    let instancedMeshes = 0;
    let uninstancedMeshes = 0;
    let groups = 0;
    let points = 0;
    let totalObjects = 0;

    scene.traverse((obj) => {
      if (obj === scene) return;
      totalObjects += 1;
      if (obj.isInstancedMesh) {
        instancedMeshes += 1;
        assert.equal(
          obj.frustumCulled,
          false,
          'InstancedMesh batches must have frustumCulled = false',
        );
      } else if (obj.isMesh) {
        uninstancedMeshes += 1;
      } else if (obj.isGroup) {
        groups += 1;
      } else if (obj.isPoints) {
        points += 1;
      }
    });

    assert.ok(
      instancedMeshes > 0 && instancedMeshes <= 27,
      `expected 1..27 InstancedMesh objects, got ${instancedMeshes}`,
    );
    assert.equal(uninstancedMeshes, 0, 'expected 0 uninstanced THREE.Mesh objects');
    assert.equal(groups, 0, 'expected 0 THREE.Group objects');
    assert.equal(points, 1, 'expected 1 THREE.Points object (musicSparks)');
    assert.equal(totalObjects, instancedMeshes + points);
  });
});

test('distance and frustum culling reduce active instances while moving NPCs still advance', () => {
  withMockDom(({ namesContainer }) => {
    const scene = new THREE.Scene();
    const sys = createNpcSystem(scene, namesContainer);

    const batches = [];
    scene.traverse((obj) => {
      if (obj.isInstancedMesh) batches.push(obj);
    });

    // Place camera far away (> 500m from every NPC) so all NPCs are distance-culled
    const camera = new THREE.PerspectiveCamera(50, 16 / 9, 0.1, 1400);
    camera.position.set(1000, 50, 1000);
    camera.lookAt(1000, 50, 900);
    camera.updateMatrixWorld();

    const mover = sys.getAgents().find((a) => a.def.path.length >= 2 && a.def.speed > 0.05);
    assert.ok(mover, 'expected at least one moving NPC');
    const x0 = mover.x;
    const n0 = mover.north;

    sys.update(1.0, 0.5, camera, 1440, 900);

    const activeFar = batches.reduce((sum, im) => sum + im.count, 0);
    assert.equal(activeFar, 0, 'expected 0 active instances when all NPCs are beyond 180m');
    assert.ok(
      batches.every((im) => !im.visible),
      'expected all empty batches to be hidden',
    );
    assert.ok(
      Math.hypot(mover.x - x0, mover.north - n0) > 0.1,
      'moving NPC must continue advancing along its path even while culled',
    );

    // Move camera right in front of the first NPC and look directly at it
    const target = sys.getAgents()[0];
    camera.position.set(target.x, target.floor + 1.6, -target.north + 5);
    camera.lookAt(target.x, target.floor + 1.1, -target.north);
    camera.updateMatrixWorld();

    sys.update(1.5, 1 / 60, camera, 1440, 900);
    const activeLookingAt = batches.reduce((sum, im) => sum + im.count, 0);
    assert.ok(activeLookingAt > 0, 'expected active instances when camera looks at nearby NPC');

    // Turn camera 180 degrees away (off-frustum)
    camera.lookAt(target.x, target.floor + 1.6, -target.north + 50);
    camera.updateMatrixWorld();
    sys.update(1.6, 1 / 60, camera, 1440, 900);
    const activeLookingAway = batches.reduce((sum, im) => sum + im.count, 0);
    assert.ok(
      activeLookingAway < activeLookingAt,
      'expected frustum culling to reduce active instances when turning away',
    );
  });
});

test('coat instanceColor stays synchronized with packed active instances across culling changes', () => {
  withMockDom(({ namesContainer }) => {
    const scene = new THREE.Scene();
    const sys = createNpcSystem(scene, namesContainer);

    const colorBatches = [];
    scene.traverse((obj) => {
      if (obj.isInstancedMesh && obj.instanceColor) colorBatches.push(obj);
    });
    assert.equal(
      colorBatches.length,
      3,
      'expected exactly 3 coat InstancedMesh buckets (cyl, box, brim)',
    );

    // Find two NPCs with different coat colors that are far apart (> 100m)
    const agents = sys.getAgents();
    let npcA = null;
    let npcB = null;
    for (let i = 0; i < agents.length && !npcB; i++) {
      for (let j = i + 1; j < agents.length; j++) {
        const a = agents[i];
        const b = agents[j];
        if (a.def.color !== b.def.color && Math.hypot(a.x - b.x, a.north - b.north) > 100) {
          npcA = a;
          npcB = b;
          break;
        }
      }
    }
    assert.ok(npcA && npcB, 'expected two distant NPCs with distinct coat colors');

    const camera = new THREE.PerspectiveCamera(15, 1, 0.1, 1400);
    const readColor = new THREE.Color();
    const expectedColor = new THREE.Color();

    // Focus tightly on npcA from 2.5m away
    camera.position.set(npcA.x, npcA.floor + 1.2, -npcA.north + 2.5);
    camera.lookAt(npcA.x, npcA.floor + 1.0, -npcA.north);
    camera.updateMatrixWorld();
    sys.update(0.1, 1 / 60, camera, 800, 800);

    // Every NPC has 2 arm sleeves in the box coat bucket, so locate the bucket with capacity === 114
    const sleeveBucket = colorBatches.find((im) => im.instanceColor.count === 57 * 2);
    assert.ok(sleeveBucket && sleeveBucket.count >= 2, 'expected active arm sleeves for npcA');

    // Find if npcA's color is present in active slots
    expectedColor.set(npcA.def.color);
    let foundA = false;
    for (let k = 0; k < sleeveBucket.count; k++) {
      sleeveBucket.getColorAt(k, readColor);
      if (
        Math.abs(readColor.r - expectedColor.r) < 1e-4 &&
        Math.abs(readColor.g - expectedColor.g) < 1e-4 &&
        Math.abs(readColor.b - expectedColor.b) < 1e-4
      ) {
        foundA = true;
        break;
      }
    }
    assert.ok(foundA, 'expected npcA coat color in active sleeve instances');

    // Now move camera to focus tightly on npcB
    camera.position.set(npcB.x, npcB.floor + 1.2, -npcB.north + 2.5);
    camera.lookAt(npcB.x, npcB.floor + 1.0, -npcB.north);
    camera.updateMatrixWorld();
    sys.update(0.2, 1 / 60, camera, 800, 800);

    assert.ok(sleeveBucket.count >= 2, 'expected active arm sleeves for npcB');
    expectedColor.set(npcB.def.color);
    let foundB = false;
    for (let k = 0; k < sleeveBucket.count; k++) {
      sleeveBucket.getColorAt(k, readColor);
      if (
        Math.abs(readColor.r - expectedColor.r) < 1e-4 &&
        Math.abs(readColor.g - expectedColor.g) < 1e-4 &&
        Math.abs(readColor.b - expectedColor.b) < 1e-4
      ) {
        foundB = true;
        break;
      }
    }
    assert.ok(foundB, 'expected npcB coat color in active sleeve instances after culling shift');
  });
});

test('dirty-checked nameplates produce 0 redundant label.hidden writes across steady frames', () => {
  withMockDom((dom) => {
    const scene = new THREE.Scene();
    const sys = createNpcSystem(scene, dom.namesContainer);

    // Landing vista camera where no NPC is within 15m
    const camera = new THREE.PerspectiveCamera(46, 1440 / 900, 0.085, 1400);
    camera.position.set(-13.4, 8.2, 21.5);
    camera.lookAt(2.5, 11.4, -56);
    camera.updateMatrixWorld();

    // Warm up 1 frame
    sys.update(0.016, 1 / 60, camera, 1440, 900);
    dom.resetHiddenWrites();

    for (let f = 1; f <= 30; f++) {
      sys.update(f * (1 / 60), 1 / 60, camera, 1440, 900);
    }
    assert.equal(
      dom.getHiddenWrites(),
      0,
      'expected 0 redundant label.hidden writes on steady distant frames',
    );

    // Move camera within 5m of a stationary NPC so its label becomes visible
    const stationary = sys.getAgents().find((a) => a.def.path.length < 2 || a.def.speed <= 0.05);
    assert.ok(stationary, 'expected at least one stationary NPC');
    camera.position.set(stationary.x, stationary.floor + 1.6, -stationary.north + 5);
    camera.lookAt(stationary.x, stationary.floor + 1.8, -stationary.north);
    camera.updateMatrixWorld();

    sys.update(1.0, 1 / 60, camera, 1440, 900);
    assert.equal(
      stationary.label.hidden,
      false,
      'expected nearby stationary NPC label to become visible',
    );

    // Steady frames while looking at the stationary NPC should produce 0 writes for it
    dom.resetHiddenWrites();
    for (let f = 1; f <= 20; f++) {
      sys.update(1.0 + f * (1 / 60), 1 / 60, camera, 1440, 900);
    }
    assert.equal(
      dom.getHiddenWrites(),
      0,
      'expected 0 redundant label.hidden writes on steady close-up frames',
    );

    // Move camera far away -> label transitions back to hidden once
    camera.position.set(stationary.x, stationary.floor + 1.6, -stationary.north + 60);
    camera.updateMatrixWorld();
    sys.update(2.0, 1 / 60, camera, 1440, 900);
    assert.equal(stationary.label.hidden, true, 'expected NPC label to hide again beyond 15m');
  });
});

test('nearbyNpcs and talk preserve baseline interaction contract', () => {
  withMockDom(({ namesContainer }) => {
    const scene = new THREE.Scene();
    const sys = createNpcSystem(scene, namesContainer);

    const target = sys.getAgents()[0];
    const inRange = sys.nearbyNpcs(target.x + 0.5, target.north, target.floor, 4.2);
    assert.ok(inRange.includes(target), 'expected nearbyNpcs to include in-range target');
    assert.deepEqual(
      sys.nearbyNpcs(9999, 9999, 0, 4.2),
      [],
      'expected nearbyNpcs to return empty array when out of range',
    );
    const wrongFloor = sys.nearbyNpcs(target.x + 0.5, target.north, target.floor + 5.0, 4.2);
    assert.ok(
      !wrongFloor.includes(target),
      'expected nearbyNpcs to filter out NPCs outside floor tolerance',
    );

    const first = sys.talk(target, target.x + 2, target.north + 2);
    const localized = localizeNpc(target.def);
    assert.equal(first.name, localized.name);
    assert.equal(first.role, localized.role);
    assert.equal(first.text, localized.lines[0]);
    assert.ok(target.waveTimer > 2.0);
    assert.ok(Number.isFinite(target.yaw));
  });
});

test('musicSparks skips sparkPosAttr uploads on steady reduced-motion ticks after initial upload', () => {
  withMockDom(({ namesContainer }) => {
    const scene = new THREE.Scene();
    const sys = createNpcSystem(scene, namesContainer);
    const posAttr = sys.musicSparks.geometry.attributes.position;

    const camera = new THREE.PerspectiveCamera(46, 1440 / 900, 0.085, 1400);
    camera.position.set(-13.4, 8.2, 21.5);
    camera.lookAt(2.5, 11.4, -56);
    camera.updateMatrixWorld();

    // Initial warmup tick performs the initial upload
    sys.update(0, 0, camera, 1440, 900);
    const afterWarmupVersion = posAttr.version;
    assert.ok(afterWarmupVersion > 0, 'initial update must upload sparkPosAttr');

    // Steady reduced-motion ticks (dt = 0) must not increment sparkPosAttr.version
    for (let i = 0; i < 30; i++) {
      sys.update(0, 0, camera, 1440, 900);
    }
    assert.equal(
      posAttr.version,
      afterWarmupVersion,
      'steady dt=0 ticks must not increment sparkPosAttr.version',
    );

    // Advancing moving musicians (dt > 0) must upload sparkPosAttr once per moving tick
    sys.update(1 / 60, 1 / 60, camera, 1440, 900);
    assert.equal(
      posAttr.version,
      afterWarmupVersion + 1,
      'moving tick (dt > 0) must increment sparkPosAttr.version',
    );

    // Pausing again at the new position must skip further uploads
    const afterMoveVersion = posAttr.version;
    for (let i = 0; i < 10; i++) {
      sys.update(1 / 60, 0, camera, 1440, 900);
    }
    assert.equal(
      posAttr.version,
      afterMoveVersion,
      'steady dt=0 ticks after movement must not increment sparkPosAttr.version',
    );
  });
});

test('arrival deferral: when isIndexed() is false, update() performs zero nav queries and uses authored waypoints', () => {
  withMockDom(({ namesContainer }) => {
    const scene = new THREE.Scene();
    let canStandCalls = 0;
    let floorAtCalls = 0;
    let moveFloorCalls = 0;
    let snapCalls = 0;
    let findPathCalls = 0;

    const sys = createNpcSystem(scene, namesContainer, {
      isIndexed: () => false,
      canStand: (...args) => {
        canStandCalls += 1;
        return canStand(...args);
      },
      floorAt: (...args) => {
        floorAtCalls += 1;
        return floorAt(...args);
      },
      moveFloor: (...args) => {
        moveFloorCalls += 1;
        return moveFloor(...args);
      },
      findStandableOffset: (...args) => {
        snapCalls += 1;
        return findStandableOffset(...args);
      },
      pathfinder: {
        findPath: () => {
          findPathCalls += 1;
          return null;
        },
      },
    });

    const camera = new THREE.PerspectiveCamera(46, 1440 / 900, 0.085, 1400);
    camera.position.set(-13.4, 8.2, 21.5);
    camera.lookAt(2.5, 11.4, -56);
    camera.updateMatrixWorld();

    const mover = sys.getAgents().find((a) => a.def.id === 'npc-customs');
    assert.ok(mover, 'expected npc-customs');
    const [p0, p1] = mover.def.path;

    for (let f = 1; f <= 10; f++) {
      sys.update(f * 0.1, 0.1, camera, 1440, 900);
    }

    assert.equal(canStandCalls, 0, 'expected 0 canStand calls while unindexed');
    assert.equal(floorAtCalls, 0, 'expected 0 floorAt calls while unindexed');
    assert.equal(moveFloorCalls, 0, 'expected 0 moveFloor calls while unindexed');
    assert.equal(snapCalls, 0, 'expected 0 findStandableOffset calls while unindexed');
    assert.equal(findPathCalls, 0, 'expected 0 findPath calls while unindexed');
    assert.equal(sys.isPlanningComplete(), false, 'planning must not start while unindexed');

    // Moving NPC should still linearly interpolate along authored def.path[0] -> def.path[1]
    assert.ok(
      Math.hypot(mover.x - p0[0], mover.north - p0[1]) > 0.2,
      'moving NPC must advance along authored waypoints during arrival',
    );
    assert.ok(
      Math.abs(mover.north - p0[1]) < 1e-6 && Math.abs(mover.north - p1[1]) < 1e-6,
      'npc-customs should stay on authored linear segment while unindexed',
    );
  });
});

test('indexed NPCs snap all 57 starts to standable floors, update stationary musician sparks, and route all 82 moving segments cleanly', () => {
  withMockDom(({ namesContainer }) => {
    // Ensure the district spatial index is built so isIndexed() returns true.
    assert.notEqual(floorAt(0, 74, 0.9), undefined);
    assert.equal(isIndexed(), true);

    const scene = new THREE.Scene();
    let findPathCalls = 0;
    const basePathfinder = createLocalPathfinder({
      floorAt,
      canStand,
      moveFloor,
      maxExpansions: 4000,
      padding: 10,
    });

    const sys = createNpcSystem(scene, namesContainer, {
      planBudgetPerFrame: 2,
      pathfinder: {
        findPath: (...args) => {
          findPathCalls += 1;
          return basePathfinder.findPath(...args);
        },
      },
    });

    const camera = new THREE.PerspectiveCamera(46, 1440 / 900, 0.085, 1400);
    camera.position.set(-13.4, 8.2, 21.5);
    camera.lookAt(2.5, 11.4, -56);
    camera.updateMatrixWorld();

    // Drain budgeted planning queue across frames
    let framesToDrain = 0;
    while (!sys.isPlanningComplete() && framesToDrain < 60) {
      framesToDrain += 1;
      sys.update(framesToDrain * (1 / 60), 0, camera, 1440, 900);
    }

    assert.equal(sys.isPlanningComplete(), true, 'planning queue must drain cleanly');
    assert.ok(
      framesToDrain > 1,
      `expected budgeted planning to spread across multiple frames, drained in ${framesToDrain}`,
    );
    const plannedFindPathCalls = findPathCalls;
    assert.ok(plannedFindPathCalls > 0, 'expected blocked segments to invoke findPath');

    // All 57 NPCs must stand on valid surfaces where canStand returns true
    const agents = sys.getAgents();
    assert.equal(agents.length, 57);
    for (const a of agents) {
      assert.equal(
        canStand(a.x, a.north, a.floor),
        true,
        `NPC ${a.def.id} must resolve to a standable position, got (${a.x}, ${a.north}, ${a.floor})`,
      );
    }

    // Stationary musicians that snapped must have updated spark anchor vertices
    const sparkPos = sys.musicSparks.geometry.attributes.position.array;
    const stationaryMusical = agents.filter((a) => a.isMusical && !a.isMoving);
    for (const id of ['npc-cafe-marigold-gtr', 'npc-panteon-violin']) {
      const mIdx = stationaryMusical.findIndex((a) => a.def.id === id);
      assert.ok(mIdx >= 0, `expected stationary musician ${id}`);
      const agent = stationaryMusical[mIdx];
      const base = mIdx * 4 * 3;
      assert.ok(
        Math.abs(sparkPos[base] - agent.x) < 1e-4 &&
          Math.abs(sparkPos[base + 1] - agent.floor) < 1e-4 &&
          Math.abs(sparkPos[base + 2] - -agent.north) < 1e-4,
        `expected musicSparks anchor for ${id} to match snapped position`,
      );
    }

    // Every resolved polyline edge across all 33 moving NPCs (82 segments) must pass moveFloor
    const movingAgents = agents.filter((a) => a.isMoving);
    assert.equal(movingAgents.length, 33, 'expected 33 moving NPCs');
    let totalSegments = 0;
    for (const a of movingAgents) {
      assert.ok(Array.isArray(a.segPolylines), `expected cached segPolylines on ${a.def.id}`);
      assert.equal(a.segPolylines.length, a.snappedPath.length);
      for (let s = 0; s < a.segPolylines.length; s++) {
        totalSegments += 1;
        const poly = a.segPolylines[s];
        assert.ok(poly && poly.points.length >= 2, `expected polyline for ${a.def.id} seg ${s}`);
        for (let k = 0; k < poly.points.length - 1; k++) {
          const e0 = poly.points[k];
          const e1 = poly.points[k + 1];
          const nextFloor = moveFloor(e0[0], e0[1], e1[0], e1[1], e0[2]);
          assert.notEqual(
            nextFloor,
            undefined,
            `expected walkable edge ${k} on ${a.def.id} seg ${s} (${e0} -> ${e1})`,
          );
        }
      }
    }
    assert.equal(totalSegments, 82, 'expected 82 moving NPC segments');

    // Verify long bridge route resolved with obstacle-free multi-point polyline
    const bridgeNpc = movingAgents.find((a) => a.def.id === 'npc-panteon-bridge');
    assert.ok(bridgeNpc, 'expected npc-panteon-bridge');
    assert.ok(
      bridgeNpc.segPolylines[0].points.length > 2 && bridgeNpc.segPolylines[1].points.length > 2,
      'expected npc-panteon-bridge to resolve multi-point obstacle-free polylines',
    );

    // Steady-state frames must reuse cached polylines with 0 additional findPath calls
    // and keep all 57 NPCs on standable surfaces while walking.
    for (let f = 1; f <= 30; f++) {
      sys.update((framesToDrain + f) * (1 / 60), 1 / 60, camera, 1440, 900);
    }
    assert.equal(
      findPathCalls,
      plannedFindPathCalls,
      'steady-state frames must not rerun A* pathfinding',
    );
    for (const a of agents) {
      assert.equal(
        canStand(a.x, a.north, a.floor),
        true,
        `NPC ${a.def.id} must remain standable while walking at (${a.x}, ${a.north}, ${a.floor})`,
      );
    }
  });
});

test('moving NPCs blend smoothly when navigation indexes mid-walk and fall back to snapped endpoints when findPath returns null', () => {
  withMockDom(({ namesContainer }) => {
    assert.notEqual(floorAt(0, 74, 0.9), undefined);

    const scene = new THREE.Scene();
    let indexed = false;
    const sys = createNpcSystem(scene, namesContainer, {
      isIndexed: () => indexed,
      planBudgetPerFrame: 2,
    });

    const camera = new THREE.PerspectiveCamera(46, 1440 / 900, 0.085, 1400);
    camera.position.set(0, 10, 0);
    camera.lookAt(0, 0, -50);
    camera.updateMatrixWorld();

    // Advance during arrival (unindexed) so moving NPCs are mid-segment
    for (let f = 1; f <= 60; f++) {
      sys.update(f * (1 / 60), 1 / 60, camera, 1440, 900);
    }

    const bridgeNpc = sys.getAgents().find((a) => a.def.id === 'npc-panteon-bridge');
    assert.ok(bridgeNpc && bridgeNpc.segT > 0, 'expected npc-panteon-bridge mid-segment');

    // Flip navigation to indexed and step smoothly; verify no large single-frame teleport jump
    indexed = true;
    let maxStepDist = 0;
    let prevX = bridgeNpc.x;
    let prevNorth = bridgeNpc.north;
    for (let f = 1; f <= 60; f++) {
      sys.update(1 + f * (1 / 60), 1 / 60, camera, 1440, 900);
      const stepDist = Math.hypot(bridgeNpc.x - prevX, bridgeNpc.north - prevNorth);
      if (stepDist > maxStepDist) maxStepDist = stepDist;
      prevX = bridgeNpc.x;
      prevNorth = bridgeNpc.north;
    }
    assert.equal(sys.isPlanningComplete(), true);
    assert.ok(
      maxStepDist < 0.5,
      `expected smooth blend without teleport jump, got maxStepDist=${maxStepDist.toFixed(3)}m`,
    );
    assert.equal(
      canStand(bridgeNpc.x, bridgeNpc.north, bridgeNpc.floor),
      true,
      'expected npc-panteon-bridge to settle on a standable surface after blending',
    );

    // Verify graceful fallback to snapped endpoints when findPath() returns null
    const fallbackScene = new THREE.Scene();
    const fallbackSys = createNpcSystem(fallbackScene, namesContainer, {
      isIndexed: () => true,
      pathfinder: { findPath: () => null },
      planBudgetPerFrame: 10,
    });
    for (let f = 1; f <= 10 && !fallbackSys.isPlanningComplete(); f++) {
      fallbackSys.update(f * (1 / 60), 1 / 60, camera, 1440, 900);
    }
    assert.equal(fallbackSys.isPlanningComplete(), true);
    const fallbackCustoms = fallbackSys.getAgents().find((a) => a.def.id === 'npc-customs');
    assert.ok(fallbackCustoms.segPolylines[0], 'expected fallback polyline when findPath is null');
    assert.equal(
      fallbackCustoms.segPolylines[0].points.length,
      2,
      'fallback polyline should connect the two snapped endpoints',
    );
    assert.deepEqual(fallbackCustoms.segPolylines[0].points[0], fallbackCustoms.snappedPath[0]);
    assert.deepEqual(fallbackCustoms.segPolylines[0].points[1], fallbackCustoms.snappedPath[1]);
  });
});
