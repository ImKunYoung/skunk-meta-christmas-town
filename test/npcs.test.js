import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
import { withMockDom } from './helpers/mock-dom.js';

const { createNpcSystem } = await import('../src/npcs.js');
const { localizeNpc } = await import('../src/i18n.js');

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
