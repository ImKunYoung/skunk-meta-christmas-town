import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
import { CHAT_REACTION_EMOJIS, NPC_EMOJI_REACTION_PROFILES } from '../shared/chat-reactions.js';
import district from '../shared/district.json' with { type: 'json' };
import {
  canStand,
  findStandableOffset,
  floorAt,
  isIndexed,
  moveFloor,
  npcs,
  regionAt,
} from '../shared/navigation.js';
import { enclosuresMatch, isEnclosedLocation } from '../shared/navigation-shared.js';
import { withMockDom } from './helpers/mock-dom.js';
import { worldCounts } from './helpers/world-manifest.js';

const { createNpcSystem, ENSEMBLE_BEAT_INTERVAL_SEC, ENSEMBLE_TEMPO, EVENT_REACTION_BADGES } =
  await import('../src/npcs.js');
const { NPC_ENSEMBLE_BEAT_INTERVAL_SEC } = await import('../src/audio.js');
const { localizeNpc } = await import('../src/i18n.js');
const { createLocalPathfinder } = await import('../src/pathfinding.js');

function withSyntheticNpcs(defs, fn) {
  const saved = npcs.splice(0, npcs.length, ...defs);
  try {
    return fn();
  } finally {
    npcs.splice(0, npcs.length, ...saved);
  }
}

function cloneNpcWithPath(id, path) {
  const base = district.npcs.find((n) => n.id === id);
  assert.ok(base, `expected base NPC ${id} in shared/district.json`);
  const { seatBenchId: _b, seatSlotIndex: _s, ...rest } = base;
  return { ...rest, path };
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

test('createNpcSystem batches all 100 NPCs into <= 28 InstancedMeshes with 0 uninstanced Meshes', () => {
  withMockDom(({ namesContainer }) => {
    const scene = new THREE.Scene();
    const sys = createNpcSystem(scene, namesContainer);

    assert.equal(sys.count, worldCounts.npcs, `expected ${worldCounts.npcs} NPCs`);
    assert.equal(sys.getAgents().length, worldCounts.npcs);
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
      instancedMeshes > 0 && instancedMeshes <= 28,
      `expected 1..28 InstancedMesh objects, got ${instancedMeshes}`,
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

    // Every NPC has 2 arm sleeves in the box coat bucket, so locate the bucket with capacity === npcs * 2
    const sleeveBucket = colorBatches.find((im) => im.instanceColor.count === worldCounts.npcs * 2);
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

test('talk gates Talk 1 to lines[0], interleaves context so all core lore finishes within 4 talks, and gates repeat until core lines complete', async () => {
  const { getLocale, setLocale } = await import('../src/i18n.js');
  const prevLocale = getLocale();
  try {
    withMockDom(({ namesContainer }) => {
      const scene = new THREE.Scene();
      const sys = createNpcSystem(scene, namesContainer);
      const [a0, a1, a2, a3] = sys.getAgents();

      // Without context: rotates baseline lines in order
      setLocale('en');
      const enLoc0 = localizeNpc(a0.def, 'en');
      assert.equal(sys.talk(a0, a0.x + 1, a0.north + 1).text, enLoc0.lines[0]);
      assert.equal(sys.talk(a0, a0.x + 1, a0.north + 1).text, enLoc0.lines[1]);
      assert.equal(sys.talk(a0, a0.x + 1, a0.north + 1).text, enLoc0.lines[2]);

      // Talk 1 returns lines[0] in EN even when all contextual flags are active
      const fullCtx = {
        alebrije: true,
        discoveredSpots: new Set(['cenote-cave']),
        district: 'Plaza de los Recuerdos',
        repeat: true,
      };
      const enLoc1 = localizeNpc(a1.def, 'en');
      assert.equal(sys.talk(a1, a1.x + 1, a1.north + 1, fullCtx).text, enLoc1.lines[0]);
      assert.equal(a1.lineCursor, 1);

      // Talk 2 serves authored district lore first without advancing lineCursor
      assert.equal(sys.talk(a1, a1.x + 1, a1.north + 1, fullCtx).text, enLoc1.context.district);
      assert.equal(a1.lineCursor, 1);

      // Talk 3 immediately resumes lines[1] and Talk 4 reaches lines[2] even with all context active
      assert.equal(sys.talk(a1, a1.x + 1, a1.north + 1, fullCtx).text, enLoc1.lines[1]);
      assert.equal(a1.lineCursor, 2);
      assert.equal(sys.talk(a1, a1.x + 1, a1.north + 1, fullCtx).text, enLoc1.lines[2]);
      assert.equal(a1.lineCursor, 3);

      // Once all core lines are done (lineCursor >= lines.length), remaining EN context lines fire in priority order
      assert.equal(sys.talk(a1, a1.x + 1, a1.north + 1, fullCtx).text, enLoc1.context.discovered);
      assert.equal(a1.lineCursor, 3);
      assert.equal(sys.talk(a1, a1.x + 1, a1.north + 1, fullCtx).text, enLoc1.context.alebrije);
      assert.equal(a1.lineCursor, 3);
      assert.equal(sys.talk(a1, a1.x + 1, a1.north + 1, fullCtx).text, enLoc1.context.repeat);
      assert.equal(a1.lineCursor, 3);

      // repeat must not fire before lineCursor >= lines.length even when passed explicitly alone
      const enLoc3 = localizeNpc(a3.def, 'en');
      assert.equal(sys.talk(a3, a3.x + 1, a3.north + 1, { repeat: true }).text, enLoc3.lines[0]);
      assert.equal(a3.lineCursor, 1);
      assert.equal(sys.talk(a3, a3.x + 1, a3.north + 1, { repeat: true }).text, enLoc3.lines[1]);
      assert.equal(a3.lineCursor, 2);
      assert.equal(sys.talk(a3, a3.x + 1, a3.north + 1, { repeat: true }).text, enLoc3.lines[2]);
      assert.equal(a3.lineCursor, 3);
      assert.equal(
        sys.talk(a3, a3.x + 1, a3.north + 1, { repeat: true }).text,
        enLoc3.context.repeat,
      );
      assert.equal(a3.lineCursor, 3);

      // Talk 1 returns lines[0] in KO even when all contextual flags are active
      setLocale('ko');
      const koLoc2 = localizeNpc(a2.def, 'ko');
      assert.equal(sys.talk(a2, a2.x + 1, a2.north + 1, fullCtx).text, koLoc2.lines[0]);
      assert.equal(a2.lineCursor, 1);

      // Switching to KO on a1 (already past all core lines) serves matching Korean contextual lines without advancing lineCursor
      const koLoc1 = localizeNpc(a1.def, 'ko');
      assert.equal(
        sys.talk(a1, a1.x + 1, a1.north + 1, { alebrije: true }).text,
        koLoc1.context.alebrije,
      );
      assert.equal(
        sys.talk(a1, a1.x + 1, a1.north + 1, { discoveredCount: 2 }).text,
        koLoc1.context.discovered,
      );
      assert.equal(
        sys.talk(a1, a1.x + 1, a1.north + 1, { district: 'Plaza de los Recuerdos' }).text,
        koLoc1.context.district,
      );
      assert.equal(
        sys.talk(a1, a1.x + 1, a1.north + 1, { repeat: true }).text,
        koLoc1.context.repeat,
      );
      assert.equal(a1.lineCursor, 3);

      // Across all 92 residents in both EN and KO: with all context flags active on every talk,
      // Talk 1 serves lines[0], Talk 2 serves context.district, Talk 3 serves lines[1], and Talk 4 serves lines[2]
      for (const locale of ['en', 'ko']) {
        setLocale(locale);
        const cycleSys = createNpcSystem(new THREE.Scene(), namesContainer, {
          isIndexed: () => false,
        });
        assert.equal(cycleSys.getAgents().length, worldCounts.npcs);
        for (const agent of cycleSys.getAgents()) {
          const loc = localizeNpc(agent.def, locale);
          assert.equal(loc.lines.length, 3, `expected 3 ${locale} lines for ${agent.def.id}`);
          const t1 = cycleSys.talk(agent, agent.x + 1, agent.north + 1, fullCtx).text;
          assert.equal(
            t1,
            loc.lines[0],
            `expected ${agent.def.id} Talk 1 to return ${locale} lines[0] even with context`,
          );
          assert.equal(agent.lineCursor, 1);
          const t2 = cycleSys.talk(agent, agent.x + 1, agent.north + 1, fullCtx).text;
          assert.equal(
            t2,
            loc.context.district,
            `expected ${agent.def.id} Talk 2 to return ${locale} context.district when regions match`,
          );
          const t3 = cycleSys.talk(agent, agent.x + 1, agent.north + 1, fullCtx).text;
          const t4 = cycleSys.talk(agent, agent.x + 1, agent.north + 1, fullCtx).text;
          const firstFour = [t1, t2, t3, t4];
          assert.equal(
            t3,
            loc.lines[1],
            `expected ${agent.def.id} Talk 3 to return ${locale} lines[1]`,
          );
          assert.equal(
            t4,
            loc.lines[2],
            `expected ${agent.def.id} Talk 4 to return ${locale} lines[2]`,
          );
          assert.equal(agent.lineCursor, 3);
          assert.ok(
            !firstFour.includes(loc.context?.repeat),
            `expected ${agent.def.id} not to fire ${locale} context.repeat before core lines finish`,
          );
        }
      }
    });
  } finally {
    setLocale(prevLocale);
  }
});

test('talk enforces session-wide alebrije cooldown across back-to-back residents while keeping outer NPCs reachable', async () => {
  const { getLocale, setLocale } = await import('../src/i18n.js');
  const prevLocale = getLocale();
  try {
    withMockDom(({ namesContainer }) => {
      setLocale('en');
      const sys = createNpcSystem(new THREE.Scene(), namesContainer, { isIndexed: () => false });
      const [a0, a1, a2] = sys.getAgents();
      const loc0 = localizeNpc(a0.def, 'en');
      const loc1 = localizeNpc(a1.def, 'en');
      const loc2 = localizeNpc(a2.def, 'en');

      // Resident 0: Talk 1 -> lines[0], Talk 2 -> context.alebrije (starts session-wide cooldown)
      assert.equal(sys.talk(a0, a0.x + 1, a0.north + 1, { alebrije: true }).text, loc0.lines[0]);
      assert.equal(
        sys.talk(a0, a0.x + 1, a0.north + 1, { alebrije: true }).text,
        loc0.context.alebrije,
      );

      // Resident 1 immediately after: Talk 1 -> lines[0] (cooldown 2 -> 1), Talk 2 -> lines[1] (blocked, cooldown 1 -> 0)
      assert.equal(sys.talk(a1, a1.x + 1, a1.north + 1, { alebrije: true }).text, loc1.lines[0]);
      assert.equal(sys.talk(a1, a1.x + 1, a1.north + 1, { alebrije: true }).text, loc1.lines[1]);

      // Resident 2 after cooldown clears: Talk 1 -> lines[0], Talk 2 -> context.alebrije
      assert.equal(sys.talk(a2, a2.x + 1, a2.north + 1, { alebrije: true }).text, loc2.lines[0]);
      assert.equal(
        sys.talk(a2, a2.x + 1, a2.north + 1, { alebrije: true }).text,
        loc2.context.alebrije,
      );

      // All four outer NPCs still trigger context.alebrije in EN and KO once cooldown allows
      const outerIds = [
        'npc-arco-w',
        'npc-hill-w-upper-t6',
        'npc-crown-musician',
        'npc-crown-guide',
      ];
      for (const locale of ['en', 'ko']) {
        setLocale(locale);
        const outerSys = createNpcSystem(new THREE.Scene(), namesContainer, {
          isIndexed: () => false,
        });
        for (const id of outerIds) {
          const agent = outerSys.getAgentById(id);
          assert.ok(agent, `expected outer resident ${id}`);
          const loc = localizeNpc(agent.def, locale);
          // Complete core lines (3 non-alebrije talks guarantees cooldown is clear)
          assert.equal(outerSys.talk(agent, agent.x + 1, agent.north + 1).text, loc.lines[0]);
          assert.equal(outerSys.talk(agent, agent.x + 1, agent.north + 1).text, loc.lines[1]);
          assert.equal(outerSys.talk(agent, agent.x + 1, agent.north + 1).text, loc.lines[2]);
          assert.equal(
            outerSys.talk(agent, agent.x + 1, agent.north + 1, { alebrije: true }).text,
            loc.context.alebrije,
            `expected outer resident ${id} to deliver ${locale} context.alebrije when cooldown allows`,
          );
        }
      }
    });
  } finally {
    setLocale(prevLocale);
  }
});

test('syncMetNpcs unlocks Talk 1 context.repeat once for restored met NPCs without blocking subsequent core lines', async () => {
  const { getLocale, setLocale } = await import('../src/i18n.js');
  const prevLocale = getLocale();
  try {
    withMockDom(({ namesContainer }) => {
      const fullCtx = {
        alebrije: true,
        discoveredSpots: new Set(['cenote-cave']),
        district: 'Plaza de los Recuerdos',
        repeat: true,
      };
      for (const locale of ['en', 'ko']) {
        setLocale(locale);
        const sys = createNpcSystem(new THREE.Scene(), namesContainer, { isIndexed: () => false });
        const [restored, unmet] = sys.getAgents();
        const restoredLoc = localizeNpc(restored.def, locale);
        const unmetLoc = localizeNpc(unmet.def, locale);

        sys.syncMetNpcs(new Set([restored.id]));
        assert.equal(restored.met, true);
        assert.equal(restored.restoredMet, true);
        assert.equal(unmet.met, false);
        assert.equal(unmet.restoredMet, false);

        // Talk 1 on restored met NPC returns context.repeat once in active locale
        assert.equal(
          sys.talk(restored, restored.x + 1, restored.north + 1, fullCtx).text,
          restoredLoc.context.repeat,
          `expected restored met NPC Talk 1 to return ${locale} context.repeat`,
        );
        assert.equal(restored.lineCursor, 0);
        assert.equal(restored.restoredMet, false);

        // Re-running syncMetNpcs (e.g. after meeting another resident) must not re-arm restoredMet
        sys.syncMetNpcs(new Set([restored.id, unmet.id]));
        assert.equal(restored.restoredMet, false);

        // Follow-up talks resume core and contextual rotation without blocking core lines
        assert.equal(
          sys.talk(restored, restored.x + 1, restored.north + 1, fullCtx).text,
          restoredLoc.lines[0],
        );
        assert.equal(restored.lineCursor, 1);
        assert.equal(
          sys.talk(restored, restored.x + 1, restored.north + 1, fullCtx).text,
          restoredLoc.context.district,
        );
        assert.equal(
          sys.talk(restored, restored.x + 1, restored.north + 1, fullCtx).text,
          restoredLoc.lines[1],
        );
        assert.equal(
          sys.talk(restored, restored.x + 1, restored.north + 1, fullCtx).text,
          restoredLoc.lines[2],
        );
        assert.equal(restored.lineCursor, 3);

        // Unmet NPC in fresh session still starts with lines[0] on Talk 1
        const freshSys = createNpcSystem(new THREE.Scene(), namesContainer, {
          isIndexed: () => false,
        });
        const freshUnmet = freshSys.getAgents()[1];
        assert.equal(
          freshSys.talk(freshUnmet, freshUnmet.x + 1, freshUnmet.north + 1, fullCtx).text,
          unmetLoc.lines[0],
        );
        assert.equal(freshUnmet.lineCursor, 1);
      }
    });
  } finally {
    setLocale(prevLocale);
  }
});

test('talk returns empty text without incrementing lineCursor when localized lines are empty', () => {
  const base = district.npcs[0];
  const emptyNpc = {
    ...base,
    id: 'npc-synthetic-empty-lines',
    lines: [],
  };
  withSyntheticNpcs([emptyNpc], () => {
    withMockDom(({ namesContainer }) => {
      const scene = new THREE.Scene();
      const sys = createNpcSystem(scene, namesContainer, { isIndexed: () => false });
      const [agent] = sys.getAgents();

      assert.equal(agent.lineCursor, 0);
      const res1 = sys.talk(agent, agent.x + 1, agent.north + 1);
      assert.equal(res1.text, '');
      assert.equal(agent.lineCursor, 0, 'expected empty lines not to advance lineCursor');

      const res2 = sys.talk(agent, agent.x + 1, agent.north + 1);
      assert.equal(res2.text, '');
      assert.equal(agent.lineCursor, 0, 'expected repeated empty talk not to advance lineCursor');

      // Once lines become available, the first line is delivered starting at index 0
      agent.def.lines = ['First line', 'Second line'];
      const res3 = sys.talk(agent, agent.x + 1, agent.north + 1);
      assert.equal(res3.text, 'First line');
      assert.equal(agent.lineCursor, 1);
    });
  });
});

test('syncMetNpcs toggles data-met on .npc-tag elements without redundant label.hidden writes or removing aria-hidden', () => {
  withMockDom((dom) => {
    const scene = new THREE.Scene();
    const sys = createNpcSystem(scene, dom.namesContainer);
    const agents = sys.getAgents();
    const [first, second] = agents;

    // Initial state: every nameplate is unmet and decorative (aria-hidden="true")
    assert.ok(
      agents.every(
        (a) =>
          a.label.getAttribute('data-met') === 'false' &&
          a.label.getAttribute('aria-hidden') === 'true',
      ),
      'expected every .npc-tag to start with data-met="false" and aria-hidden="true"',
    );

    const camera = new THREE.PerspectiveCamera(46, 1440 / 900, 0.085, 1400);
    camera.position.set(first.x, first.floor + 1.6, -first.north + 5);
    camera.lookAt(first.x, first.floor + 1.8, -first.north);
    camera.updateMatrixWorld();
    sys.update(0.1, 1 / 60, camera, 1440, 900);

    dom.resetHiddenWrites();

    // Mark first resident met via Set
    sys.syncMetNpcs(new Set([first.id]));
    assert.equal(first.label.getAttribute('data-met'), 'true');
    assert.equal(second.label.getAttribute('data-met'), 'false');
    assert.equal(first.label.getAttribute('aria-hidden'), 'true');
    assert.equal(dom.getHiddenWrites(), 0, 'syncMetNpcs must not write label.hidden');

    // Steady frame after syncMetNpcs produces 0 redundant label.hidden writes
    sys.update(0.116, 1 / 60, camera, 1440, 900);
    assert.equal(
      dom.getHiddenWrites(),
      0,
      'steady frame after syncMetNpcs must produce 0 redundant label.hidden writes',
    );

    // Syncing with Array updates both met and unmet states cleanly
    sys.syncMetNpcs([second.id]);
    assert.equal(first.label.getAttribute('data-met'), 'false');
    assert.equal(second.label.getAttribute('data-met'), 'true');
    assert.equal(second.label.getAttribute('aria-hidden'), 'true');
    assert.equal(dom.getHiddenWrites(), 0, 'repeated syncMetNpcs must not write label.hidden');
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
    // npc-customs starts within 7.0m of npc-bridge-dancer; defer listening dwell so arrival interpolation is exercised
    mover.listenCooldown = 10;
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

test('authored shared/district.json NPC waypoints pass canStand() and directed patrol segments pass direct moveFloor()', () => {
  const FLOOR_MATCH_TOLERANCE = 0.35;
  assert.equal(
    district.npcs.length,
    worldCounts.npcs,
    `expected ${worldCounts.npcs} authored NPCs in shared/district.json`,
  );

  let totalWaypoints = 0;
  let totalSegments = 0;
  for (const npc of district.npcs) {
    assert.ok(
      Array.isArray(npc.path) && npc.path.length > 0,
      `expected non-empty authored path for ${npc.id}`,
    );
    for (let i = 0; i < npc.path.length; i++) {
      totalWaypoints += 1;
      const [x, north, floor] = npc.path[i];
      assert.equal(
        canStand(x, north, floor),
        true,
        `authored waypoint ${npc.id} path[${i}] (${x}, ${north}, ${floor}) failed canStand() (floorAt=${floorAt(x, north, floor)})`,
      );
    }

    const isMoving = npc.path.length >= 2 && (npc.speed ?? 0) > 0.05;
    if (!isMoving) continue;

    for (let s = 0; s < npc.path.length; s++) {
      totalSegments += 1;
      const p0 = npc.path[s];
      const p1 = npc.path[(s + 1) % npc.path.length];
      const nextFloor = moveFloor(p0[0], p0[1], p1[0], p1[1], p0[2]);
      assert.notEqual(
        nextFloor,
        undefined,
        `authored patrol segment ${npc.id} seg ${s} (${p0.join(', ')}) -> (${p1.join(', ')}) failed direct moveFloor()`,
      );
      assert.ok(
        Math.abs(nextFloor - p1[2]) <= FLOOR_MATCH_TOLERANCE,
        `authored patrol segment ${npc.id} seg ${s} landed at floor ${nextFloor}, expected ${p1[2]} (±${FLOOR_MATCH_TOLERANCE})`,
      );
    }
  }

  assert.equal(
    totalWaypoints,
    worldCounts.npcWaypoints,
    `expected ${worldCounts.npcWaypoints} authored NPC waypoints`,
  );
  assert.equal(
    totalSegments,
    worldCounts.npcMovingSegments,
    `expected ${worldCounts.npcMovingSegments} directed moving NPC patrol segments`,
  );
});

test('authored moving NPC patrol segments clear benches (>= 0.70m) and peer moving paths (>= 0.60m)', () => {
  const MIN_BENCH_CLEARANCE = 0.7;
  const BENCH_FLOOR_DELTA = 1.2;
  const MIN_PEER_CLEARANCE = 0.6;
  const PEER_FLOOR_DELTA = 0.8;

  const distPtSeg = (px, py, x1, y1, x2, y2) => {
    const dx = x2 - x1;
    const dy = y2 - y1;
    const lenSq = dx * dx + dy * dy;
    let t = lenSq > 1e-12 ? ((px - x1) * dx + (py - y1) * dy) / lenSq : 0;
    t = Math.max(0, Math.min(1, t));
    return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
  };

  const orient = (ax, ay, bx, by, cx, cy) => (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);

  const onSeg = (ax, ay, bx, by, px, py) =>
    px >= Math.min(ax, bx) - 1e-9 &&
    px <= Math.max(ax, bx) + 1e-9 &&
    py >= Math.min(ay, by) - 1e-9 &&
    py <= Math.max(ay, by) + 1e-9;

  const segsIntersect = (a1x, a1y, a2x, a2y, b1x, b1y, b2x, b2y) => {
    const o1 = orient(a1x, a1y, a2x, a2y, b1x, b1y);
    const o2 = orient(a1x, a1y, a2x, a2y, b2x, b2y);
    const o3 = orient(b1x, b1y, b2x, b2y, a1x, a1y);
    const o4 = orient(b1x, b1y, b2x, b2y, a2x, a2y);
    if (((o1 > 0 && o2 < 0) || (o1 < 0 && o2 > 0)) && ((o3 > 0 && o4 < 0) || (o3 < 0 && o4 > 0))) {
      return true;
    }
    if (Math.abs(o1) < 1e-9 && onSeg(a1x, a1y, a2x, a2y, b1x, b1y)) return true;
    if (Math.abs(o2) < 1e-9 && onSeg(a1x, a1y, a2x, a2y, b2x, b2y)) return true;
    if (Math.abs(o3) < 1e-9 && onSeg(b1x, b1y, b2x, b2y, a1x, a1y)) return true;
    if (Math.abs(o4) < 1e-9 && onSeg(b1x, b1y, b2x, b2y, a2x, a2y)) return true;
    return false;
  };

  const distSegSeg = (a1x, a1y, a2x, a2y, b1x, b1y, b2x, b2y) => {
    if (segsIntersect(a1x, a1y, a2x, a2y, b1x, b1y, b2x, b2y)) return 0;
    return Math.min(
      distPtSeg(a1x, a1y, b1x, b1y, b2x, b2y),
      distPtSeg(a2x, a2y, b1x, b1y, b2x, b2y),
      distPtSeg(b1x, b1y, a1x, a1y, a2x, a2y),
      distPtSeg(b2x, b2y, a1x, a1y, a2x, a2y),
    );
  };

  const floorRangeDelta = (a0, a1, b0, b1) => {
    const amin = Math.min(a0, a1);
    const amax = Math.max(a0, a1);
    const bmin = Math.min(b0, b1);
    const bmax = Math.max(b0, b1);
    return Math.max(0, Math.max(amin, bmin) - Math.min(amax, bmax));
  };

  const movingNpcs = district.npcs.filter((npc) => npc.path.length >= 2 && (npc.speed ?? 0) > 0.05);
  assert.ok(movingNpcs.length > 0, 'expected moving NPCs in shared/district.json');

  for (const npc of movingNpcs) {
    for (let s = 0; s < npc.path.length; s++) {
      const p0 = npc.path[s];
      const p1 = npc.path[(s + 1) % npc.path.length];
      for (const bench of district.benches) {
        if (floorRangeDelta(p0[2], p1[2], bench.floor, bench.floor) > BENCH_FLOOR_DELTA) continue;
        const dist = distPtSeg(bench.x, bench.north, p0[0], p0[1], p1[0], p1[1]);
        assert.ok(
          dist >= MIN_BENCH_CLEARANCE,
          `moving NPC ${npc.id} seg ${s} (${p0.join(', ')}) -> (${p1.join(', ')}) passes within ${dist.toFixed(3)}m of bench ${bench.id} (${bench.x}, ${bench.north}, ${bench.floor}); expected >= ${MIN_BENCH_CLEARANCE.toFixed(2)}m`,
        );
      }
    }
  }

  for (let i = 0; i < movingNpcs.length; i++) {
    const a = movingNpcs[i];
    for (let j = i + 1; j < movingNpcs.length; j++) {
      const b = movingNpcs[j];
      for (let sa = 0; sa < a.path.length; sa++) {
        const a0 = a.path[sa];
        const a1 = a.path[(sa + 1) % a.path.length];
        for (let sb = 0; sb < b.path.length; sb++) {
          const b0 = b.path[sb];
          const b1 = b.path[(sb + 1) % b.path.length];
          if (floorRangeDelta(a0[2], a1[2], b0[2], b1[2]) > PEER_FLOOR_DELTA) continue;
          const dist = distSegSeg(a0[0], a0[1], a1[0], a1[1], b0[0], b0[1], b1[0], b1[1]);
          assert.ok(
            dist >= MIN_PEER_CLEARANCE,
            `moving NPC ${a.id} seg ${sa} and ${b.id} seg ${sb} come within ${dist.toFixed(3)}m on overlapping floors; expected >= ${MIN_PEER_CLEARANCE.toFixed(2)}m`,
          );
        }
      }
    }
  }
});

test('indexed live NPCs resolve all 92 starts and 154 moving segments directly with zero A* detours, while synthetic blocked paths use budgeted A* and spark snapping', () => {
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

    // Drain planning queue across frames on live district data
    let framesToDrain = 0;
    while (!sys.isPlanningComplete() && framesToDrain < 60) {
      framesToDrain += 1;
      sys.update(framesToDrain * (1 / 60), 0, camera, 1440, 900);
    }

    assert.equal(sys.isPlanningComplete(), true, 'live planning queue must drain cleanly');
    assert.equal(
      findPathCalls,
      0,
      `expected 0 runtime A* findPath calls on directly walkable live district data, got ${findPathCalls}`,
    );

    // All NPCs must resolve to a standable position (or standable home coordinate when seated on a bench)
    const agents = sys.getAgents();
    assert.equal(agents.length, worldCounts.npcs);
    for (const a of agents) {
      if (a.sitting && a.seatPose) {
        assert.equal(
          canStand(a.homeX, a.homeNorth, a.homeFloor),
          true,
          `seated NPC ${a.def.id} must retain a standable home position, got (${a.homeX}, ${a.homeNorth}, ${a.homeFloor})`,
        );
      } else {
        assert.equal(
          canStand(a.x, a.north, a.floor),
          true,
          `NPC ${a.def.id} must resolve to a standable position, got (${a.x}, ${a.north}, ${a.floor})`,
        );
      }
    }

    // Stationary musicians must have spark anchor vertices matching their positions
    const liveSparkPos = sys.musicSparks.geometry.attributes.position.array;
    const liveStationaryMusical = agents.filter((a) => a.isMusical && !a.isMoving);
    for (const id of ['npc-cafe-marigold-gtr', 'npc-panteon-violin']) {
      const mIdx = liveStationaryMusical.findIndex((a) => a.def.id === id);
      assert.ok(mIdx >= 0, `expected stationary musician ${id}`);
      const agent = liveStationaryMusical[mIdx];
      const base = mIdx * 4 * 3;
      assert.ok(
        Math.abs(liveSparkPos[base] - agent.x) < 1e-4 &&
          Math.abs(liveSparkPos[base + 1] - agent.floor) < 1e-4 &&
          Math.abs(liveSparkPos[base + 2] - -agent.north) < 1e-4,
        `expected musicSparks anchor for ${id} to match position`,
      );
    }

    // Every resolved polyline edge across all 57 moving NPCs (154 segments) must be direct and pass moveFloor
    const movingAgents = agents.filter((a) => a.isMoving);
    assert.equal(
      movingAgents.length,
      worldCounts.movingNpcs,
      `expected ${worldCounts.movingNpcs} moving NPCs`,
    );
    let totalSegments = 0;
    for (const a of movingAgents) {
      assert.ok(Array.isArray(a.segPolylines), `expected cached segPolylines on ${a.def.id}`);
      assert.equal(a.segPolylines.length, a.snappedPath.length);
      for (let s = 0; s < a.segPolylines.length; s++) {
        totalSegments += 1;
        const poly = a.segPolylines[s];
        assert.ok(
          poly && poly.points.length === 2,
          `expected direct 2-point polyline for ${a.def.id} seg ${s}`,
        );
        const [e0, e1] = poly.points;
        const nextFloor = moveFloor(e0[0], e0[1], e1[0], e1[1], e0[2]);
        assert.notEqual(
          nextFloor,
          undefined,
          `expected walkable edge on ${a.def.id} seg ${s} (${e0} -> ${e1})`,
        );
      }
    }
    assert.equal(
      totalSegments,
      worldCounts.npcMovingSegments,
      `expected ${worldCounts.npcMovingSegments} moving NPC segments`,
    );

    // Verify all 8 curved scenic corridor patrollers planned 4-segment out-and-back routes
    for (const corridorId of [
      'npc-arco-w',
      'npc-arco-e',
      'npc-linternas',
      'npc-reloj',
      'npc-alebrijes',
      'npc-panteon',
      'npc-flores',
      'npc-ocaso',
    ]) {
      const patroller = movingAgents.find((a) => a.def.id === corridorId);
      assert.ok(patroller, `expected curved corridor patroller ${corridorId}`);
      assert.equal(
        patroller.segPolylines.length,
        4,
        `expected 4 planned segments on ${corridorId}`,
      );
    }

    // Steady-state frames must reuse cached polylines with 0 additional findPath calls
    // and keep all 85 NPCs on standable surfaces while walking.
    for (let f = 1; f <= 30; f++) {
      sys.update((framesToDrain + f) * (1 / 60), 1 / 60, camera, 1440, 900);
    }
    assert.equal(findPathCalls, 0, 'steady-state frames must not run A* pathfinding');
    for (const a of agents) {
      if (a.sitting && a.seatPose) {
        assert.equal(
          canStand(a.homeX, a.homeNorth, a.homeFloor),
          true,
          `seated NPC ${a.def.id} must retain standable home at (${a.homeX}, ${a.homeNorth}, ${a.homeFloor})`,
        );
      } else {
        assert.equal(
          canStand(a.x, a.north, a.floor),
          true,
          `NPC ${a.def.id} must remain standable while walking at (${a.x}, ${a.north}, ${a.floor})`,
        );
      }
    }

    // Exercise runtime snapping, stationary musician spark updates, budgeted multi-frame A* drain,
    // and multi-point detours using synthetic blocked-path NPC definitions.
    withSyntheticNpcs(makeSyntheticBlockedNpcs(), () => {
      let synthFindPathCalls = 0;
      const synthSys = createNpcSystem(new THREE.Scene(), namesContainer, {
        planBudgetPerFrame: 2,
        pathfinder: {
          findPath: (...args) => {
            synthFindPathCalls += 1;
            return basePathfinder.findPath(...args);
          },
        },
      });

      let synthFrames = 0;
      while (!synthSys.isPlanningComplete() && synthFrames < 60) {
        synthFrames += 1;
        synthSys.update(synthFrames * (1 / 60), 0, camera, 1440, 900);
      }

      assert.equal(
        synthSys.isPlanningComplete(),
        true,
        'synthetic planning queue must drain cleanly',
      );
      assert.ok(
        synthFrames > 1,
        `expected budgeted planning to spread across multiple frames, drained in ${synthFrames}`,
      );
      const plannedSynthCalls = synthFindPathCalls;
      assert.ok(plannedSynthCalls > 0, 'expected synthetic blocked segments to invoke findPath');

      const synthAgents = synthSys.getAgents();
      const sparkPos = synthSys.musicSparks.geometry.attributes.position.array;
      const stationaryMusical = synthAgents.filter((a) => a.isMusical && !a.isMoving);
      for (const id of ['npc-cafe-marigold-gtr', 'npc-panteon-violin']) {
        const mIdx = stationaryMusical.findIndex((a) => a.def.id === id);
        assert.ok(mIdx >= 0, `expected synthetic stationary musician ${id}`);
        const agent = stationaryMusical[mIdx];
        assert.equal(canStand(agent.x, agent.north, agent.floor), true);
        const base = mIdx * 4 * 3;
        assert.ok(
          Math.abs(sparkPos[base] - agent.x) < 1e-4 &&
            Math.abs(sparkPos[base + 1] - agent.floor) < 1e-4 &&
            Math.abs(sparkPos[base + 2] - -agent.north) < 1e-4,
          `expected musicSparks anchor for ${id} to match snapped position`,
        );
      }

      const synthBridge = synthAgents.find((a) => a.def.id === 'npc-panteon-bridge');
      assert.ok(synthBridge, 'expected synthetic npc-panteon-bridge');
      assert.ok(
        synthBridge.segPolylines[0].points.length > 2 &&
          synthBridge.segPolylines[1].points.length > 2,
        'expected synthetic blocked bridge route to resolve multi-point obstacle-free polylines',
      );

      for (let f = 1; f <= 15; f++) {
        synthSys.update((synthFrames + f) * (1 / 60), 1 / 60, camera, 1440, 900);
      }
      assert.equal(
        synthFindPathCalls,
        plannedSynthCalls,
        'steady-state frames must reuse cached synthetic A* polylines',
      );
    });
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

    // Verify graceful fallback to snapped endpoints when findPath() returns null on a synthetic blocked path
    withSyntheticNpcs(
      [
        cloneNpcWithPath('npc-customs', [
          [-3.5, 42.5, 0],
          [3.5, 42.5, 0],
        ]),
      ],
      () => {
        let nullFindPathCalls = 0;
        const fallbackScene = new THREE.Scene();
        const fallbackSys = createNpcSystem(fallbackScene, namesContainer, {
          isIndexed: () => true,
          pathfinder: {
            findPath: () => {
              nullFindPathCalls += 1;
              return null;
            },
          },
          planBudgetPerFrame: 10,
        });
        for (let f = 1; f <= 10 && !fallbackSys.isPlanningComplete(); f++) {
          fallbackSys.update(f * (1 / 60), 1 / 60, camera, 1440, 900);
        }
        assert.equal(fallbackSys.isPlanningComplete(), true);
        assert.ok(nullFindPathCalls > 0, 'expected blocked synthetic segment to invoke findPath');
        const fallbackCustoms = fallbackSys.getAgents().find((a) => a.def.id === 'npc-customs');
        assert.ok(
          fallbackCustoms.segPolylines[0],
          'expected fallback polyline when findPath is null',
        );
        assert.equal(
          fallbackCustoms.segPolylines[0].points.length,
          2,
          'fallback polyline should connect the two snapped endpoints',
        );
        assert.deepEqual(fallbackCustoms.segPolylines[0].points[0], fallbackCustoms.snappedPath[0]);
        assert.deepEqual(fallbackCustoms.segPolylines[0].points[1], fallbackCustoms.snappedPath[1]);
      },
    );
  });
});

function angleDiff(a, b) {
  const d = a - b;
  return Math.atan2(Math.sin(d), Math.cos(d));
}

test('talk() holds stationary NPC facing toward player during talkTimer and blends back smoothly after expiry', () => {
  withMockDom(({ namesContainer }) => {
    const scene = new THREE.Scene();
    const sys = createNpcSystem(scene, namesContainer, { isIndexed: () => false });

    const stationary = sys.getAgents().find((a) => !a.isMoving);
    assert.ok(stationary, 'expected at least one stationary NPC');

    const camera = new THREE.PerspectiveCamera(50, 16 / 9, 0.1, 1400);
    camera.position.set(stationary.x, stationary.floor + 1.6, -stationary.north + 5);
    camera.lookAt(stationary.x, stationary.floor + 1.1, -stationary.north);
    camera.updateMatrixWorld();

    // Stand directly east-south of the NPC so player direction is far from sway yaw 0
    const playerX = stationary.x + 2.5;
    const playerNorth = stationary.north - 1.5;
    const expectedYaw = -Math.atan2(playerX - stationary.x, playerNorth - stationary.north);

    sys.talk(stationary, playerX, playerNorth);
    assert.ok(stationary.talkTimer > 2.6, 'expected talkTimer > waveTimer');
    assert.equal(stationary.waveTimer, 2.6);

    // Step across the entire talk window; yaw must stay within 0.05 rad of player direction
    let t = 0;
    const dt = 1 / 30;
    for (let f = 0; f < 90; f++) {
      t += dt;
      sys.update(t, dt, camera, 1440, 900);
      if (stationary.talkTimer > 0) {
        const err = Math.abs(angleDiff(stationary.yaw, expectedYaw));
        assert.ok(
          err < 0.05,
          `stationary NPC yaw drifted by ${err.toFixed(4)} rad on tick ${f} while talkTimer=${stationary.talkTimer.toFixed(2)}`,
        );
      }
    }

    // Advance until talkTimer expires and verify smooth blend back without a large 1-frame snap
    while (stationary.talkTimer > 0) {
      t += dt;
      sys.update(t, dt, camera, 1440, 900);
    }
    const yawAtExpiry = stationary.yaw;
    t += dt;
    sys.update(t, dt, camera, 1440, 900);
    const firstPostExpiryStep = Math.abs(angleDiff(stationary.yaw, yawAtExpiry));
    assert.ok(
      firstPostExpiryStep < 0.5,
      `expected smooth yaw blend after talkTimer expiry, got 1-frame jump of ${firstPostExpiryStep.toFixed(3)} rad`,
    );
  });
});

test('talk() pauses moving NPC advancement and holds facing until talkTimer expires, then resumes walking', () => {
  withMockDom(({ namesContainer }) => {
    const scene = new THREE.Scene();
    const sys = createNpcSystem(scene, namesContainer, { isIndexed: () => false });

    const mover = sys.getAgents().find((a) => a.isMoving);
    assert.ok(mover, 'expected at least one moving NPC');

    const camera = new THREE.PerspectiveCamera(50, 16 / 9, 0.1, 1400);
    camera.position.set(mover.x, mover.floor + 1.6, -mover.north + 5);
    camera.lookAt(mover.x, mover.floor + 1.1, -mover.north);
    camera.updateMatrixWorld();

    // Advance slightly so mover is mid-segment
    sys.update(0.2, 0.2, camera, 1440, 900);
    const xBefore = mover.x;
    const nBefore = mover.north;

    const playerX = mover.x - 2.0;
    const playerNorth = mover.north + 2.0;
    const expectedYaw = -Math.atan2(playerX - mover.x, playerNorth - mover.north);

    sys.talk(mover, playerX, playerNorth);
    assert.ok(mover.talkTimer > 0);

    let t = 0.2;
    const dt = 0.1;
    while (mover.talkTimer > dt) {
      t += dt;
      sys.update(t, dt, camera, 1440, 900);
      assert.equal(mover.x - xBefore, 0, 'moving NPC dx must be 0 during talkTimer');
      assert.equal(mover.north - nBefore, 0, 'moving NPC dnorth must be 0 during talkTimer');
      const err = Math.abs(angleDiff(mover.yaw, expectedYaw));
      assert.ok(err < 0.05, `moving NPC yaw drifted by ${err.toFixed(4)} rad during talkTimer`);
    }

    // Expire talkTimer and step forward; mover should resume walking
    for (let f = 0; f < 10; f++) {
      t += dt;
      sys.update(t, dt, camera, 1440, 900);
    }
    assert.equal(mover.talkTimer, 0);
    assert.ok(
      Math.hypot(mover.x - xBefore, mover.north - nBefore) > 0.2,
      'moving NPC must resume advancing along its path after talkTimer expires',
    );
  });
});

test('SLOT_HEAD rotates skull/face/hat pieces independently during talkTimer while keeping <= 28 InstancedMeshes', () => {
  withMockDom(({ namesContainer }) => {
    const scene = new THREE.Scene();
    const sys = createNpcSystem(scene, namesContainer, { isIndexed: () => false });

    let instancedMeshes = 0;
    const batches = [];
    scene.traverse((obj) => {
      if (obj.isInstancedMesh) {
        instancedMeshes += 1;
        batches.push(obj);
      }
    });
    assert.ok(
      instancedMeshes > 0 && instancedMeshes <= 28,
      `expected <= 28 InstancedMeshes with SLOT_HEAD, got ${instancedMeshes}`,
    );

    const npc = sys.getAgents().find((a) => a.def.hat === 'sombrero');
    assert.ok(npc, 'expected an NPC with a sombrero hat');

    // Skull, jaw, eyes, cheeks, nose (7 pieces) + sombrero (2 pieces) = 9 pieces on SLOT_HEAD (slot 6)
    const headPieces = npc.pieces.filter((p) => p.slot === 6);
    assert.equal(
      headPieces.length,
      9,
      'expected 7 head/face pieces + 2 sombrero pieces on SLOT_HEAD',
    );

    const camera = new THREE.PerspectiveCamera(15, 1, 0.1, 1400);
    camera.position.set(npc.x, npc.floor + 1.5, -npc.north + 3.0);
    camera.lookAt(npc.x, npc.floor + 1.4, -npc.north);
    camera.updateMatrixWorld();

    sys.talk(npc, npc.x + 1.5, npc.north + 2.0);
    sys.update(0.25, 0.1, camera, 800, 800);

    assert.ok(
      Math.abs(npc.headPitch) > 1e-3 || Math.abs(npc.headYaw) > 1e-3,
      `expected non-zero headPitch or headYaw during talkTimer, got pitch=${npc.headPitch}, yaw=${npc.headYaw}`,
    );

    // Inspect the skull's packed instance matrix to confirm pitch/tilt is reflected on the GPU matrix
    const skullPiece = headPieces[0];
    const skullBatch = batches[skullPiece.bucketIndex];
    assert.ok(skullBatch && skullBatch.count > 0, 'expected active instances in skull bucket');
    const instMat = new THREE.Matrix4();
    const up = new THREE.Vector3();
    let foundTiltedSkull = false;
    for (let k = 0; k < skullBatch.count; k++) {
      skullBatch.getMatrixAt(k, instMat);
      // Extract local Y-axis direction (column 1); pure Y-rotation body keeps up.x=0, up.z=0,
      // while non-zero headPitch tilts the Y-axis off vertical.
      up.set(instMat.elements[4], instMat.elements[5], instMat.elements[6]).normalize();
      if (Math.hypot(up.x, up.z) > 1e-3) {
        foundTiltedSkull = true;
        break;
      }
    }
    assert.ok(
      foundTiltedSkull,
      'expected skull InstancedMesh matrix to reflect non-zero SLOT_HEAD pitch tilt during talkTimer',
    );
  });
});

test('co-located musician ensembles cluster by path centroid, share rhythmPhase, and keep 7.5 walking stride', () => {
  withMockDom(({ namesContainer }) => {
    const scene = new THREE.Scene();
    const sys = createNpcSystem(scene, namesContainer, { isIndexed: () => false });

    const agents = sys.getAgents();
    const musicians = agents.filter((a) => a.isMusical);
    const byId = new Map(musicians.map((a) => [a.def.id, a]));

    const centroidOf = (a) => {
      const path = a.def.path;
      let sx = 0;
      let sn = 0;
      let sf = 0;
      for (const p of path) {
        sx += p[0];
        sn += p[1];
        sf += p[2];
      }
      return [sx / path.length, sn / path.length, sf / path.length];
    };

    const centroids = musicians.map(centroidOf);
    const visited = new Uint8Array(musicians.length);
    const clusters = [];
    for (let i = 0; i < musicians.length; i++) {
      if (visited[i]) continue;
      visited[i] = 1;
      const cluster = [i];
      for (let head = 0; head < cluster.length; head++) {
        const c0 = centroids[cluster[head]];
        for (let j = 0; j < musicians.length; j++) {
          if (visited[j]) continue;
          const c1 = centroids[j];
          if (Math.abs(c0[2] - c1[2]) <= 1.5 && Math.hypot(c0[0] - c1[0], c0[1] - c1[1]) <= 12) {
            visited[j] = 1;
            cluster.push(j);
          }
        }
      }
      if (cluster.length >= 2) clusters.push(cluster.map((idx) => musicians[idx]));
    }

    assert.equal(
      clusters.length,
      6,
      `expected 6 centroid ensemble clusters, got ${clusters.length}`,
    );

    // Plaza de la Musica ensemble must include npc-fiesta-dancer alongside the band
    const fiestaBand = clusters.find((c) => c.some((a) => a.def.id === 'npc-fiesta-star'));
    assert.ok(fiestaBand, 'expected Plaza de la Musica ensemble');
    const fiestaIds = new Set(fiestaBand.map((a) => a.def.id));
    for (const id of [
      'npc-fiesta-star',
      'npc-fiesta-trumpet',
      'npc-fiesta-accordion',
      'npc-fiesta-dancer',
    ]) {
      assert.ok(fiestaIds.has(id), `expected ${id} in Plaza de la Musica ensemble`);
    }

    // Unrelated patrol routes must not merge by spawn proximity
    const lowerStroll2 = byId.get('npc-lower-stroll-2');
    const plazaSuper = byId.get('npc-plaza-super-musician');
    assert.ok(lowerStroll2 && plazaSuper);
    assert.equal(lowerStroll2.rhythmTempo, 0, 'npc-lower-stroll-2 should not be in an ensemble');
    assert.equal(
      plazaSuper.rhythmTempo,
      0,
      'npc-plaza-super-musician should not be in an ensemble',
    );

    // All cluster members start with synchronized rhythmPhase and shared beat-locked rhythmTempo
    for (const cluster of clusters) {
      const basePhase = cluster[0].rhythmPhase;
      for (const member of cluster) {
        assert.equal(member.rhythmTempo, ENSEMBLE_TEMPO);
        assert.equal(
          member.rhythmPhase,
          basePhase,
          `expected synchronized initial rhythmPhase for ${member.def.id}`,
        );
      }
    }

    // Moving ensemble member must walk at 7.5 stride rate while rhythmPhase advances at ENSEMBLE_TEMPO
    const fiestaStar = byId.get('npc-fiesta-star');
    const fiestaDancer = byId.get('npc-fiesta-dancer');
    assert.ok(fiestaStar.isMoving && fiestaDancer.isMoving);
    const starStride0 = fiestaStar.stride;
    const starRhythm0 = fiestaStar.rhythmPhase;

    const camera = new THREE.PerspectiveCamera(50, 16 / 9, 0.1, 1400);
    camera.position.set(fiestaStar.x, fiestaStar.floor + 2, -fiestaStar.north + 8);
    camera.lookAt(fiestaStar.x, fiestaStar.floor + 1, -fiestaStar.north);
    camera.updateMatrixWorld();

    const stepDt = 1 / 30;
    sys.update(stepDt, stepDt, camera, 1440, 900);
    assert.ok(
      Math.abs(fiestaStar.stride - starStride0 - stepDt * 7.5) < 1e-9,
      `expected moving musician stride delta ${stepDt * 7.5}, got ${fiestaStar.stride - starStride0}`,
    );
    assert.ok(
      Math.abs(fiestaStar.rhythmPhase - starRhythm0 - stepDt * ENSEMBLE_TEMPO) < 1e-9,
      `expected rhythmPhase delta ${stepDt * ENSEMBLE_TEMPO}, got ${fiestaStar.rhythmPhase - starRhythm0}`,
    );

    // Step across many ticks with camera focused on only one area (so other ensembles are culled)
    for (let f = 2; f <= 120; f++) {
      sys.update(f * stepDt, stepDt, camera, 1440, 900);
    }

    for (const cluster of clusters) {
      const basePhase = cluster[0].rhythmPhase;
      for (const member of cluster) {
        assert.ok(
          Math.abs(member.rhythmPhase - basePhase) < 1e-9,
          `expected ${member.def.id} to stay in rhythmPhase sync, got ${member.rhythmPhase} vs ${basePhase}`,
        );
      }
    }
  });
});

test('moving NPCs enter a finite waypoint dwell pause with head scanning when segT wraps and resume walking afterward', () => {
  withMockDom(({ namesContainer }) => {
    const scene = new THREE.Scene();
    const sys = createNpcSystem(scene, namesContainer, { isIndexed: () => false });

    const mover = sys.getAgents().find((a) => a.isMoving);
    assert.ok(mover, 'expected a moving NPC');

    // Place mover right at the end of its first segment so the next tick wraps segT
    mover.seg = 0;
    mover.segT = 0.999;

    const camera = new THREE.PerspectiveCamera(50, 16 / 9, 0.1, 1400);
    camera.position.set(mover.x, mover.floor + 2, -mover.north + 6);
    camera.lookAt(mover.x, mover.floor + 1, -mover.north);
    camera.updateMatrixWorld();

    let t = 0.1;
    const dt = 0.1;
    sys.update(t, dt, camera, 1440, 900);

    assert.equal(mover.seg, 1, 'expected mover to advance to next segment on wrap');
    assert.equal(mover.segT, 0, 'expected mover to stop cleanly at waypoint segT=0');
    assert.ok(
      mover.dwellTimer > 0 && mover.dwellTimer <= 3.0,
      `expected finite dwellTimer, got ${mover.dwellTimer}`,
    );

    const dwellX = mover.x;
    const dwellNorth = mover.north;
    let maxHeadYawDuringDwell = 0;

    // While dwellTimer > 0, mover stays stationary and scans its head
    while (mover.dwellTimer > dt) {
      t += dt;
      sys.update(t, dt, camera, 1440, 900);
      assert.equal(mover.x, dwellX, 'mover must hold x during waypoint dwell');
      assert.equal(mover.north, dwellNorth, 'mover must hold north during waypoint dwell');
      maxHeadYawDuringDwell = Math.max(maxHeadYawDuringDwell, Math.abs(mover.headYaw));
    }
    assert.ok(
      maxHeadYawDuringDwell > 0.05,
      `expected subtle SLOT_HEAD scanning during dwell, got maxHeadYaw=${maxHeadYawDuringDwell}`,
    );

    // Once dwellTimer reaches zero, mover resumes walking along segment 1
    for (let f = 0; f < 10; f++) {
      t += dt;
      sys.update(t, dt, camera, 1440, 900);
    }
    assert.equal(mover.dwellTimer, 0);
    assert.ok(
      Math.hypot(mover.x - dwellX, mover.north - dwellNorth) > 0.1,
      'mover must resume walking after dwellTimer expires',
    );
  });
});

test('two non-talking NPCs passing within greeting distance on the same floor pause, greet, and respect greetCooldown', () => {
  withMockDom(({ namesContainer }) => {
    const scene = new THREE.Scene();
    const sys = createNpcSystem(scene, namesContainer, { isIndexed: () => false });

    const agents = sys.getAgents();
    let npcA = null;
    let npcB = null;
    for (const a of agents) {
      if (!a.isMoving || a.isMusical) continue;
      const match = agents.find(
        (b) =>
          !b.isMoving &&
          !b.isMusical &&
          Math.abs(b.floor - a.floor) < 0.5 &&
          enclosuresMatch(a.enclosed, a.regionName, b.enclosed, b.regionName),
      );
      if (match) {
        npcA = a;
        npcB = match;
        break;
      }
    }
    assert.ok(npcA && npcB, 'expected a non-musical moving and stationary NPC on the same floor');

    // Move stationary npcB within greeting distance of moving npcA on the same floor
    npcB.x = npcA.x + 1.5;
    npcB.north = npcA.north;
    npcB.floor = npcA.floor;
    npcA.greetCooldown = 0;
    npcB.greetCooldown = 0;

    const camera = new THREE.PerspectiveCamera(50, 16 / 9, 0.1, 1400);
    camera.position.set(npcB.x, npcB.floor + 2, -npcB.north + 6);
    camera.lookAt(npcB.x, npcB.floor + 1, -npcB.north);
    camera.updateMatrixWorld();

    // First tick triggers mutual greeting
    let t = 0.1;
    const dt = 0.1;
    sys.update(t, dt, camera, 1440, 900);

    assert.ok(
      npcA.greetTimer > 0 && npcB.greetTimer > 0,
      'both NPCs should enter greetTimer pause',
    );
    assert.ok(npcA.greetCooldown > npcA.greetTimer && npcB.greetCooldown > npcB.greetTimer);
    assert.ok(
      npcA.waveTimer > 0 && npcB.waveTimer > 0,
      'both NPCs should wave during peer greeting',
    );

    const pausedX = npcA.x;
    const pausedNorth = npcA.north;

    // While greetTimer > 0, moving npcA stays paused
    while (npcA.greetTimer > dt) {
      t += dt;
      sys.update(t, dt, camera, 1440, 900);
      assert.equal(npcA.x, pausedX, 'moving NPC must stay paused during greetTimer');
      assert.equal(npcA.north, pausedNorth, 'moving NPC must stay paused during greetTimer');
    }

    // Expire greetTimer while greetCooldown is still active; keep them close and verify NO re-trigger
    t += dt * 2;
    sys.update(t, dt * 2, camera, 1440, 900);
    assert.equal(npcA.greetTimer, 0);
    assert.ok(npcA.greetCooldown > 0);
    npcA.x = npcB.x + 1.2;
    npcA.north = npcB.north;
    t += dt;
    sys.update(t, dt, camera, 1440, 900);
    assert.equal(
      npcA.greetTimer,
      0,
      'NPCs must not re-trigger peer greeting while greetCooldown > 0',
    );

    // Different-floor NPCs within horizontal greeting distance must not greet
    const otherFloor = agents.find((a) => Math.abs(a.floor - npcB.floor) > 3.0);
    assert.ok(otherFloor, 'expected an NPC on a different floor');
    otherFloor.x = npcB.x + 1.0;
    otherFloor.north = npcB.north;
    otherFloor.greetCooldown = 0;
    npcB.greetCooldown = 0;
    t += dt;
    sys.update(t, dt, camera, 1440, 900);
    assert.equal(otherFloor.greetTimer, 0, 'NPCs on different floors must not peer-greet');
  });
});

test('reduced-motion / paused ticks (dt === 0) freeze social timers, movement, and sparkPosAttr uploads', () => {
  withMockDom(({ namesContainer }) => {
    const scene = new THREE.Scene();
    const sys = createNpcSystem(scene, namesContainer, { isIndexed: () => false });
    const posAttr = sys.musicSparks.geometry.attributes.position;

    const mover = sys.getAgents().find((a) => a.isMoving);
    assert.ok(mover);

    const camera = new THREE.PerspectiveCamera(50, 16 / 9, 0.1, 1400);
    camera.position.set(mover.x, mover.floor + 2, -mover.north + 6);
    camera.lookAt(mover.x, mover.floor + 1, -mover.north);
    camera.updateMatrixWorld();

    // Warm up initial upload
    sys.update(0, 0, camera, 1440, 900);
    const versionAfterWarmup = posAttr.version;

    sys.talk(mover, mover.x + 2, mover.north);
    const talkBefore = mover.talkTimer;
    const waveBefore = mover.waveTimer;
    const xBefore = mover.x;
    const northBefore = mover.north;

    for (let f = 0; f < 20; f++) {
      sys.update(0, 0, camera, 1440, 900);
    }

    assert.equal(mover.talkTimer, talkBefore, 'dt=0 must not decrement talkTimer');
    assert.equal(mover.waveTimer, waveBefore, 'dt=0 must not decrement waveTimer');
    assert.equal(mover.x, xBefore, 'dt=0 must not move NPC x');
    assert.equal(mover.north, northBefore, 'dt=0 must not move NPC north');
    assert.equal(posAttr.version, versionAfterWarmup, 'dt=0 must not upload sparkPosAttr');
  });
});

test('pulsePhrase sets decaying agent.phrasePulse and boosts localized musicSparks uGroupPulse without touching sparkPosAttr or global uSize', () => {
  withMockDom(({ namesContainer }) => {
    const scene = new THREE.Scene();
    const sys = createNpcSystem(scene, namesContainer, { isIndexed: () => false });
    const posAttr = sys.musicSparks.geometry.attributes.position;
    const uSize = sys.musicSparks.material.uniforms.uSize;
    const uGroupPulse = sys.musicSparks.material.uniforms.uGroupPulse.value;

    const musician = sys.getAgents().find((a) => a.isMusical && !a.isMoving);
    assert.ok(musician && musician.sparkGroup >= 0, 'expected a stationary musical NPC');

    const camera = new THREE.PerspectiveCamera(50, 16 / 9, 0.1, 1400);
    camera.position.set(musician.x, musician.floor + 2, -musician.north + 6);
    camera.lookAt(musician.x, musician.floor + 1, -musician.north);
    camera.updateMatrixWorld();

    // Warm up initial upload
    sys.update(0.1, 0, camera, 1440, 900);
    const baseSize = uSize.value;
    const posVersionBefore = posAttr.version;

    // Trigger phrase pulse
    sys.pulsePhrase(musician, 'guitar', 0.9);
    assert.equal(musician.phrasePulse, 0.9);
    assert.equal(posAttr.version, posVersionBefore, 'pulsePhrase must not touch sparkPosAttr');

    // Update with dt=0 preserves pulse and boosts localized group pulse immediately without altering global uSize
    sys.update(0.1, 0, camera, 1440, 900);
    assert.equal(uSize.value, baseSize, 'global uSize must remain constant at BASE_SPARK_SIZE');
    assert.ok(
      uGroupPulse[musician.sparkGroup] > 0.85,
      `expected group pulse ${uGroupPulse[musician.sparkGroup]} > 0.85`,
    );
    assert.equal(posAttr.version, posVersionBefore);

    // Advance with dt > 0 so pulse decays smoothly back to 0
    const boostedPulse = uGroupPulse[musician.sparkGroup];
    sys.update(0.2, 0.1, camera, 1440, 900);
    assert.ok(musician.phrasePulse > 0 && musician.phrasePulse < 0.9, 'phrasePulse should decay');
    assert.ok(
      uGroupPulse[musician.sparkGroup] < boostedPulse && uGroupPulse[musician.sparkGroup] > 0,
      'group pulse should decay smoothly',
    );

    for (let f = 0; f < 20; f++) {
      sys.update(0.3 + f * 0.05, 0.05, camera, 1440, 900);
    }
    assert.equal(musician.phrasePulse, 0, 'phrasePulse should settle to 0');
    assert.equal(uGroupPulse[musician.sparkGroup], 0, 'group pulse should return to 0');
    assert.equal(uSize.value, baseSize, 'uSize should remain at base size');
  });
});

test('createNpcSystem.setDensity scales musicSparks drawRange evenly across all 43 musicians via layer-major index buffer', () => {
  withMockDom(({ namesContainer }) => {
    const scene = new THREE.Scene();
    const sys = createNpcSystem(scene, namesContainer, { isIndexed: () => false });
    const { musicSparks } = sys;
    const musicianCount = worldCounts.musicalNpcs;
    const totalSparks = musicianCount * 4;
    const halfSparks = musicianCount * 2;
    const total = musicSparks.geometry.attributes.position.count;
    assert.equal(total, totalSparks);

    const indexAttr = musicSparks.geometry.getIndex();
    assert.ok(indexAttr, 'expected layer-major index buffer on musicSparks geometry');
    assert.equal(indexAttr.count, totalSparks);

    const countMusicianCoverage = (activeCount) => {
      const counts = new Uint8Array(musicianCount);
      for (let i = 0; i < activeCount; i++) {
        const vertexIdx = indexAttr.array[i];
        counts[Math.floor(vertexIdx / 4)] += 1;
      }
      return counts;
    };

    assert.equal(sys.setDensity(0.5), halfSparks);
    assert.equal(musicSparks.geometry.drawRange.start, 0);
    assert.equal(musicSparks.geometry.drawRange.count, halfSparks);
    assert.equal(musicSparks.visible, true);
    const halfCounts = countMusicianCoverage(halfSparks);
    for (let m = 0; m < musicianCount; m++) {
      assert.equal(halfCounts[m], 2, `musician ${m} should have 2 sparks at 0.5 density`);
    }

    assert.equal(sys.setDensity(0.25), musicianCount);
    assert.equal(musicSparks.geometry.drawRange.count, musicianCount);
    assert.equal(musicSparks.visible, true);
    const quarterCounts = countMusicianCoverage(musicianCount);
    for (let m = 0; m < musicianCount; m++) {
      assert.equal(quarterCounts[m], 1, `musician ${m} should have 1 spark at 0.25 density`);
    }

    assert.equal(sys.setDensity(0), 0);
    assert.equal(musicSparks.geometry.drawRange.count, 0);
    assert.equal(musicSparks.visible, false);

    assert.equal(sys.setDensity(1), totalSparks);
    assert.equal(musicSparks.geometry.drawRange.count, totalSparks);
    assert.equal(musicSparks.visible, true);
    const fullCounts = countMusicianCoverage(totalSparks);
    for (let m = 0; m < musicianCount; m++) {
      assert.equal(fullCounts[m], 4, `musician ${m} should have 4 sparks at 1.0 density`);
    }
  });
});

test('moving guitar, accordion, and violin musicians keep both arms posed for instruments while legs swing and preserve right-arm instrument poses during non-talk waves', () => {
  withMockDom(({ namesContainer }) => {
    const scene = new THREE.Scene();
    const sys = createNpcSystem(scene, namesContainer, { isIndexed: () => false });

    const batches = [];
    scene.traverse((obj) => {
      if (obj.isInstancedMesh) batches.push(obj);
    });
    assert.ok(batches.length > 0 && batches.length <= 28, `expected <= 28 InstancedMeshes`);

    const agents = sys.getAgents();
    const extractSlotEuler = (agent, slot, expectedLocalPos) => {
      const piece = agent.pieces.find((p) => p.slot === slot);
      assert.ok(piece, `expected piece on slot ${slot} for ${agent.def.id}`);
      const batch = batches[piece.bucketIndex];
      const invPiece = piece.localMatrix.clone().invert();
      const bodyMat = new THREE.Matrix4().makeRotationY(agent.yaw);
      const bodyY = Math.abs(Math.sin(agent.stride)) * 0.032 + agent.phrasePulse * 0.024;
      bodyMat.setPosition(agent.x, agent.floor + bodyY, -agent.north);
      const invBody = bodyMat.clone().invert();

      const instMat = new THREE.Matrix4();
      const slotMat = new THREE.Matrix4();
      const localMat = new THREE.Matrix4();
      const pos = new THREE.Vector3();
      const euler = new THREE.Euler(0, 0, 0, 'XYZ');

      for (let k = 0; k < batch.count; k++) {
        batch.getMatrixAt(k, instMat);
        slotMat.multiplyMatrices(instMat, invPiece);
        localMat.multiplyMatrices(invBody, slotMat);
        pos.setFromMatrixPosition(localMat);
        if (pos.distanceTo(expectedLocalPos) < 1e-3) {
          euler.setFromRotationMatrix(localMat, 'XYZ');
          return euler;
        }
      }
      assert.fail(`could not locate packed slot ${slot} matrix for ${agent.def.id}`);
    };

    const leftArmPos = new THREE.Vector3(-0.23, 1.22, 0);
    const rightArmPos = new THREE.Vector3(0.23, 1.22, 0);
    const leftLegPos = new THREE.Vector3(-0.105, 0.74, 0);
    const rightLegPos = new THREE.Vector3(0.105, 0.74, 0);

    for (const prop of ['guitar', 'accordion', 'violin']) {
      const npc = agents.find((a) => a.isMoving && a.def.prop === prop);
      assert.ok(npc, `expected a moving musician with prop=${prop}`);

      // Choose a stride phase with large sin(stride) so leg swing is clearly non-zero
      npc.stride = 1.0;
      npc.dwellTimer = 0;
      npc.talkTimer = 0;
      npc.greetTimer = 0;
      npc.waveTimer = 0;
      // Suppress peer greeting during the tick
      npc.greetCooldown = 10;

      const camera = new THREE.PerspectiveCamera(45, 16 / 9, 0.1, 1400);
      camera.position.set(npc.x, npc.floor + 1.5, -npc.north + 4.0);
      camera.lookAt(npc.x, npc.floor + 1.1, -npc.north);
      camera.updateMatrixWorld();

      const time = 0.5;
      sys.update(time, 0.05, camera, 1280, 720);

      const leftArm = extractSlotEuler(npc, 3, leftArmPos);
      const rightArm = extractSlotEuler(npc, 4, rightArmPos);
      const leftLeg = extractSlotEuler(npc, 1, leftLegPos);
      const rightLeg = extractSlotEuler(npc, 2, rightLegPos);

      // Legs must still swing opposite each other with legRx = sin(stride) * side * 0.55
      const expectedLeg = Math.sin(npc.stride) * 0.55;
      assert.ok(
        Math.abs(leftLeg.x - -expectedLeg) < 1e-3 && Math.abs(rightLeg.x - expectedLeg) < 1e-3,
        `expected walking legs to swing for ${prop}, got L=${leftLeg.x} R=${rightLeg.x}`,
      );

      if (prop === 'guitar') {
        assert.ok(
          Math.abs(leftArm.x - 1.44) < 1e-3 && Math.abs(leftArm.z - 0.12) < 1e-3,
          `moving guitarist left arm must hold neck (+1.44, rz=+0.12), got rx=${leftArm.x} rz=${leftArm.z}`,
        );
        assert.ok(
          rightArm.x >= 0.64 && rightArm.x <= 0.96 && Math.abs(rightArm.z - -0.34) < 1e-3,
          `moving guitarist right arm must strum inward (+0.80 +/- 0.14, rz=-0.34), got rx=${rightArm.x} rz=${rightArm.z}`,
        );
      } else if (prop === 'accordion') {
        assert.ok(
          Math.abs(leftArm.x - 0.82) < 1e-3 && Math.abs(rightArm.x - 0.82) < 1e-3,
          `moving accordionist arms must hold accordion (+0.82), got L=${leftArm.x} R=${rightArm.x}`,
        );
        const expectedRz = -0.04 + Math.sin(npc.rhythmPhase * 0.5) * 0.11;
        assert.ok(
          Math.abs(leftArm.z - -expectedRz) < 1e-3 && Math.abs(rightArm.z - expectedRz) < 1e-3,
          `moving accordionist armRz must track SLOT_PROP bellows (${expectedRz}), got L=${leftArm.z} R=${rightArm.z}`,
        );
      } else if (prop === 'violin') {
        assert.ok(
          Math.abs(leftArm.x - 1.72) < 1e-3 && Math.abs(leftArm.z - 0.08) < 1e-3,
          `moving violinist left arm must hold violin neck (+1.72, rz=+0.08), got rx=${leftArm.x} rz=${leftArm.z}`,
        );
        assert.ok(
          rightArm.x >= 1.5 && rightArm.x <= 1.74 && rightArm.z < 0,
          `moving violinist right arm must bow inward (+1.62 +/- 0.08, rz<0), got rx=${rightArm.x} rz=${rightArm.z}`,
        );
      }

      // Non-talk waveTimer > 0 must preserve right-arm instrument pose (no wave arm override)
      npc.waveTimer = 1.5;
      const tWave = time + 0.05;
      sys.update(tWave, 0.05, camera, 1280, 720);
      const wavedRightArm = extractSlotEuler(npc, 4, rightArmPos);
      if (prop === 'guitar') {
        assert.ok(
          wavedRightArm.x >= 0.64 && wavedRightArm.x <= 0.96,
          `non-talk waveTimer > 0 must keep moving guitar strumming right-arm pose, got ${wavedRightArm.x}`,
        );
      } else if (prop === 'accordion') {
        assert.ok(
          Math.abs(wavedRightArm.x - 0.82) < 1e-3,
          `non-talk waveTimer > 0 must keep moving accordionist right-arm pose (+0.82), got ${wavedRightArm.x}`,
        );
      } else if (prop === 'violin') {
        assert.ok(
          wavedRightArm.x >= 1.5 && wavedRightArm.x <= 1.74,
          `non-talk waveTimer > 0 must keep moving violinist bowing right-arm pose, got ${wavedRightArm.x}`,
        );
      }
      npc.waveTimer = 0;
    }
  });
});

test('moving singer and marigold-prop maracas musicians animate rhythmic arm poses while legs swing and waves override right arm', () => {
  withMockDom(({ namesContainer }) => {
    const scene = new THREE.Scene();
    const sys = createNpcSystem(scene, namesContainer, { isIndexed: () => false });

    const batches = [];
    scene.traverse((obj) => {
      if (obj.isInstancedMesh) batches.push(obj);
    });
    assert.ok(batches.length > 0 && batches.length <= 28, 'expected <= 28 InstancedMeshes');

    const agents = sys.getAgents();
    const extractSlotEuler = (agent, slot, expectedLocalPos) => {
      const piece = agent.pieces.find((p) => p.slot === slot);
      assert.ok(piece, `expected piece on slot ${slot} for ${agent.def.id}`);
      const batch = batches[piece.bucketIndex];
      const invPiece = piece.localMatrix.clone().invert();
      const bodyMat = new THREE.Matrix4().makeRotationY(agent.yaw);
      const bodyY = Math.abs(Math.sin(agent.stride)) * 0.032 + agent.phrasePulse * 0.024;
      bodyMat.setPosition(agent.x, agent.floor + bodyY, -agent.north);
      const invBody = bodyMat.clone().invert();

      const instMat = new THREE.Matrix4();
      const slotMat = new THREE.Matrix4();
      const localMat = new THREE.Matrix4();
      const pos = new THREE.Vector3();
      const euler = new THREE.Euler(0, 0, 0, 'XYZ');

      for (let k = 0; k < batch.count; k++) {
        batch.getMatrixAt(k, instMat);
        slotMat.multiplyMatrices(instMat, invPiece);
        localMat.multiplyMatrices(invBody, slotMat);
        pos.setFromMatrixPosition(localMat);
        if (pos.distanceTo(expectedLocalPos) < 1e-3) {
          euler.setFromRotationMatrix(localMat, 'XYZ');
          return euler;
        }
      }
      assert.fail(`could not locate packed slot ${slot} matrix for ${agent.def.id}`);
    };

    const leftArmPos = new THREE.Vector3(-0.23, 1.22, 0);
    const rightArmPos = new THREE.Vector3(0.23, 1.22, 0);
    const leftLegPos = new THREE.Vector3(-0.105, 0.74, 0);
    const rightLegPos = new THREE.Vector3(0.105, 0.74, 0);

    const cases = [
      {
        label: 'moving singer with marigold',
        npc: agents.find(
          (a) => a.isMoving && a.def.sound === 'singer' && a.def.prop === 'marigold',
        ),
      },
      {
        label: 'moving maracas percussionist with marigold',
        npc: agents.find(
          (a) => a.isMoving && a.def.sound === 'maracas' && a.def.prop === 'marigold',
        ),
      },
    ];

    for (const { label, npc } of cases) {
      assert.ok(npc, `expected ${label}`);

      npc.stride = 1.0;
      npc.rhythmPhase = 0.8;
      npc.dwellTimer = 0;
      npc.talkTimer = 0;
      npc.greetTimer = 0;
      npc.waveTimer = 0;
      npc.greetCooldown = 10;
      npc.phrasePulse = npc.def.sound === 'singer' ? 0.7 : 0;

      const camera = new THREE.PerspectiveCamera(45, 16 / 9, 0.1, 1400);
      camera.position.set(npc.x, npc.floor + 1.5, -npc.north + 4.0);
      camera.lookAt(npc.x, npc.floor + 1.1, -npc.north);
      camera.updateMatrixWorld();

      const time = 0.5;
      sys.update(time, 0.05, camera, 1280, 720);

      const leftArm = extractSlotEuler(npc, 3, leftArmPos);
      const rightArm = extractSlotEuler(npc, 4, rightArmPos);
      const leftLeg = extractSlotEuler(npc, 1, leftLegPos);
      const rightLeg = extractSlotEuler(npc, 2, rightLegPos);

      // Legs must still swing opposite each other with legRx = sin(stride) * side * 0.55
      const expectedLeg = Math.sin(npc.stride) * 0.55;
      assert.ok(
        Math.abs(leftLeg.x - -expectedLeg) < 1e-3 && Math.abs(rightLeg.x - expectedLeg) < 1e-3,
        `expected walking legs to swing for ${label}, got L=${leftLeg.x} R=${rightLeg.x}`,
      );

      if (npc.def.sound === 'singer') {
        const expLeftRx = 0.95 + Math.sin(npc.rhythmPhase - 0.5) * 0.24 + npc.phrasePulse * 0.28;
        const expRightRx = 0.95 + Math.sin(npc.rhythmPhase + 0.5) * 0.24 + npc.phrasePulse * 0.28;
        const expRzMag = 0.28 + Math.sin(npc.rhythmPhase * 0.5) * 0.1 + npc.phrasePulse * 0.14;
        assert.ok(
          Math.abs(leftArm.x - expLeftRx) < 1e-3 && Math.abs(rightArm.x - expRightRx) < 1e-3,
          `${label} arms must match singer rhythm/pulse pose, got L=${leftArm.x} (${expLeftRx}) R=${rightArm.x} (${expRightRx})`,
        );
        assert.ok(
          Math.abs(leftArm.z - -expRzMag) < 1e-3 && Math.abs(rightArm.z - expRzMag) < 1e-3,
          `${label} arms must clear torso outward, got L=${leftArm.z} R=${rightArm.z} (expected +/-${expRzMag})`,
        );
        assert.ok(
          rightArm.z >= 0.18 && rightArm.x > 0.5,
          `${label} right arm must keep marigold prop raised and clear of torso, got rx=${rightArm.x} rz=${rightArm.z}`,
        );
      } else {
        const expLeftRx = 1.15 + Math.sin(npc.rhythmPhase * 2 - 1.4) * 0.42;
        const expRightRx = 1.15 + Math.sin(npc.rhythmPhase * 2 + 1.4) * 0.42;
        assert.ok(
          Math.abs(leftArm.x - expLeftRx) < 1e-3 && Math.abs(rightArm.x - expRightRx) < 1e-3,
          `${label} arms must match maracas shaker pose, got L=${leftArm.x} (${expLeftRx}) R=${rightArm.x} (${expRightRx})`,
        );
      }

      // waveTimer > 0 must override empty left arm while right arm keeps performance pose with held prop
      npc.waveTimer = 1.5;
      sys.update(time + 0.05, 0.05, camera, 1280, 720);
      const wavedLeftArm = extractSlotEuler(npc, 3, leftArmPos);
      const wavedRightArm = extractSlotEuler(npc, 4, rightArmPos);
      assert.ok(
        wavedLeftArm.x > 1.9 && Math.abs(wavedLeftArm.z - -0.12) < 1e-3,
        `expected waveTimer > 0 to override empty left arm for ${label}, got rx=${wavedLeftArm.x} rz=${wavedLeftArm.z}`,
      );
      assert.ok(
        wavedRightArm.x > 0.5 && wavedRightArm.x < 1.9,
        `expected right arm holding prop to keep performance pose while waving for ${label}, got ${wavedRightArm.x}`,
      );
      npc.waveTimer = 0;
    }
  });
});

test('stationary NPCs derive initial spot baseYaw while unindexed and resolve open/venue baseYaw after indexing', () => {
  withMockDom(({ namesContainer }) => {
    assert.notEqual(floorAt(0, 74, 0.9), undefined);

    let indexed = false;
    let navCalls = 0;
    const sys = createNpcSystem(new THREE.Scene(), namesContainer, {
      isIndexed: () => indexed,
      canStand: (...args) => {
        navCalls += 1;
        return canStand(...args);
      },
      floorAt: (...args) => {
        navCalls += 1;
        return floorAt(...args);
      },
      moveFloor: (...args) => {
        navCalls += 1;
        return moveFloor(...args);
      },
      findStandableOffset: (...args) => {
        navCalls += 1;
        return findStandableOffset(...args);
      },
    });

    const camera = new THREE.PerspectiveCamera(46, 1440 / 900, 0.085, 1400);
    camera.position.set(0, 10, 0);
    camera.lookAt(0, 0, -50);
    camera.updateMatrixWorld();

    const stationary = sys.getAgents().filter((a) => !a.isMoving);
    assert.equal(
      stationary.length,
      worldCounts.stationaryNpcs,
      `expected ${worldCounts.stationaryNpcs} stationary NPCs`,
    );

    // Before indexing: zero nav queries, and venue NPCs already orient toward their nearest same-floor spot
    const mariachi1 = stationary.find((a) => a.def.id === 'npc-mariachi-1');
    const cafeSummit = stationary.find((a) => a.def.id === 'npc-cafe-summit');
    assert.ok(mariachi1 && cafeSummit);
    assert.ok(
      Math.abs(mariachi1.baseYaw) > 0.5,
      `expected npc-mariachi-1 initial baseYaw toward plaza-ofrenda, got ${mariachi1.baseYaw}`,
    );
    assert.equal(mariachi1.yaw, mariachi1.baseYaw, 'stationary yaw should initialize to baseYaw');
    assert.ok(
      Math.abs(angleDiff(cafeSummit.baseYaw, Math.PI)) < 0.2,
      `expected npc-cafe-summit to face south toward summit cafe, got ${cafeSummit.baseYaw}`,
    );

    sys.update(0.1, 0.05, camera, 1440, 900);
    assert.equal(navCalls, 0, 'expected zero nav queries while isIndexed() is false');

    // Verify spots closer than 0.35m are skipped during initial spot-based facing
    const tooCloseSys = createNpcSystem(new THREE.Scene(), namesContainer, {
      isIndexed: () => false,
      spots: [
        { id: 'too-close', x: mariachi1.x + 0.1, north: mariachi1.north, floor: mariachi1.floor },
        { id: 'valid-east', x: mariachi1.x + 4.0, north: mariachi1.north, floor: mariachi1.floor },
      ],
    });
    const tooCloseMariachi = tooCloseSys.getAgents().find((a) => a.def.id === 'npc-mariachi-1');
    assert.ok(
      Math.abs(angleDiff(tooCloseMariachi.baseYaw, -Math.PI / 2)) < 0.05,
      `expected spot < 0.35m to be skipped in favor of valid-east (-PI/2), got ${tooCloseMariachi.baseYaw}`,
    );

    // Flip navigation to indexed and drain time-sliced navigation initialization
    indexed = true;
    let t = 0.2;
    let initFrames = 0;
    while (!sys.isPlanningComplete() && initFrames < 120) {
      initFrames += 1;
      sys.update(t, 0.05, camera, 1440, 900);
      t += 0.05;
    }
    assert.equal(
      sys.isPlanningComplete(),
      true,
      'expected navigation init and planning to complete',
    );
    assert.ok(navCalls > 0, 'expected nav clearance queries once indexed');

    // Every standing stationary NPC must face an unobstructed direction (>= 1.5m clearance);
    // seated stationary NPCs align baseYaw to their bench slot angle
    for (const a of stationary) {
      if (a.sitting && a.seatPose) {
        assert.ok(
          Math.abs(angleDiff(a.baseYaw, a.seatPose.angle)) < 1e-4,
          `seated NPC ${a.def.id} baseYaw=${a.baseYaw.toFixed(2)} must align to bench angle=${a.seatPose.angle.toFixed(2)}`,
        );
        continue;
      }
      const ux = -Math.sin(a.baseYaw);
      const un = Math.cos(a.baseYaw);
      const tx = a.x + ux * 1.5;
      const tn = a.north + un * 1.5;
      const mf = moveFloor(a.x, a.north, tx, tn, a.floor);
      assert.ok(
        mf !== undefined && Math.abs(mf - a.floor) <= 1.2 && canStand(tx, tn, mf),
        `stationary NPC ${a.def.id} baseYaw=${a.baseYaw.toFixed(2)} is blocked within 1.5m`,
      );
    }

    // Specifically verify npc-panteon-violin rotated away from the blocked north wall (yaw=0)
    const panteonViolin = stationary.find((a) => a.def.id === 'npc-panteon-violin');
    assert.ok(panteonViolin, 'expected npc-panteon-violin');
    assert.ok(
      Math.abs(angleDiff(panteonViolin.baseYaw, 0)) > 0.5,
      `expected npc-panteon-violin to rotate away from blocked north wall, got ${panteonViolin.baseYaw}`,
    );

    // Idle sway stays centered around baseYaw rather than pulling back toward 0
    for (let f = 1; f <= 60; f++) {
      t += 0.05;
      sys.update(t, 0.05, camera, 1440, 900);
    }
    assert.ok(
      Math.abs(angleDiff(panteonViolin.yaw, panteonViolin.baseYaw)) <= 0.3,
      `expected npc-panteon-violin idle sway around baseYaw=${panteonViolin.baseYaw.toFixed(2)}, got yaw=${panteonViolin.yaw.toFixed(2)}`,
    );

    // Talking turns toward player, then smoothly blends back toward baseYaw after talkTimer expires
    const talkX = panteonViolin.x + 2.0;
    const talkNorth = panteonViolin.north + 2.0;
    sys.talk(panteonViolin, talkX, talkNorth);
    while (panteonViolin.talkTimer > 0) {
      t += 0.1;
      sys.update(t, 0.1, camera, 1440, 900);
    }
    for (let f = 0; f < 40; f++) {
      t += 0.05;
      sys.update(t, 0.05, camera, 1440, 900);
    }
    assert.ok(
      Math.abs(angleDiff(panteonViolin.yaw, panteonViolin.baseYaw)) <= 0.3,
      `expected npc-panteon-violin to blend back to baseYaw after talkTimer, got ${panteonViolin.yaw.toFixed(2)} vs ${panteonViolin.baseYaw.toFixed(2)}`,
    );
  });
});

test('passive head tracking glances toward nearby same-floor player, respects bounds/priority, and freezes at dt === 0', () => {
  withMockDom(({ namesContainer }) => {
    const scene = new THREE.Scene();
    const sys = createNpcSystem(scene, namesContainer, { isIndexed: () => false });

    let instancedMeshes = 0;
    scene.traverse((obj) => {
      if (obj.isInstancedMesh) instancedMeshes += 1;
    });
    assert.ok(
      instancedMeshes > 0 && instancedMeshes <= 28,
      `expected <= 28 InstancedMeshes, got ${instancedMeshes}`,
    );

    const npc = sys.getAgents().find((a) => !a.isMoving && !a.isMusical);
    assert.ok(npc, 'expected a stationary non-musical NPC');
    npc.baseYaw = 0;
    npc.yaw = 0;
    npc.headYaw = 0;
    npc.headPitch = 0;

    const camera = new THREE.PerspectiveCamera(50, 16 / 9, 0.1, 1400);
    camera.position.set(npc.x, npc.floor + 1.6, -npc.north + 5);
    camera.lookAt(npc.x, npc.floor + 1.2, -npc.north);
    camera.updateMatrixWorld();

    // Place player 3m ahead and slightly to the NPC's right (east -> negative relYaw ~ -0.46 rad)
    const nearbyPlayer = { x: npc.x + 1.5, north: npc.north + 3.0, floor: npc.floor };
    const expectedRelYaw = angleDiff(
      -Math.atan2(nearbyPlayer.x - npc.x, nearbyPlayer.north - npc.north),
      npc.yaw,
    );
    let t = 0;
    for (let f = 0; f < 30; f++) {
      t += 0.05;
      sys.update(t, 0.05, camera, 1440, 900, nearbyPlayer);
    }
    assert.ok(
      Math.sign(npc.headYaw) === Math.sign(expectedRelYaw) && Math.abs(npc.headYaw) > 0.2,
      `expected headYaw to track nearby player (${expectedRelYaw.toFixed(2)}), got ${npc.headYaw.toFixed(2)}`,
    );
    assert.ok(
      Math.abs(npc.headYaw) <= 0.65 + 1e-6,
      `expected headYaw within +/-0.65 rad clamp, got ${npc.headYaw}`,
    );
    assert.ok(
      npc.headPitch > 0.01 && npc.headPitch <= 0.28 + 1e-6,
      `expected subtle positive headPitch toward player eyes, got ${npc.headPitch}`,
    );

    // Player at steep side angle (inside FOV ~1.2 rad) must clamp headYaw to +/-0.65 rad
    const steepPlayer = { x: npc.x - 2.8, north: npc.north + 1.0, floor: npc.floor };
    for (let f = 0; f < 40; f++) {
      t += 0.05;
      sys.update(t, 0.05, camera, 1440, 900, steepPlayer);
    }
    assert.ok(
      npc.headYaw > 0.5 && npc.headYaw <= 0.65 + 1e-6,
      `expected clamped positive headYaw near +0.65, got ${npc.headYaw}`,
    );

    // dt === 0 must freeze passive head tracking even when player moves to opposite side
    const frozenHeadYaw = npc.headYaw;
    const frozenHeadPitch = npc.headPitch;
    const frozenYaw = npc.yaw;
    const oppositePlayer = { x: npc.x + 2.5, north: npc.north + 1.5, floor: npc.floor };
    for (let f = 0; f < 10; f++) {
      sys.update(t, 0, camera, 1440, 900, oppositePlayer);
    }
    assert.equal(npc.headYaw, frozenHeadYaw, 'dt === 0 must freeze passive headYaw');
    assert.equal(npc.headPitch, frozenHeadPitch, 'dt === 0 must freeze passive headPitch');
    assert.equal(npc.yaw, frozenYaw, 'dt === 0 must freeze yaw');

    // Player on a different floor (> 1.6m away) is ignored and head lerps back toward idle
    const otherFloorPlayer = { x: npc.x - 2.8, north: npc.north + 1.0, floor: npc.floor + 3.0 };
    for (let f = 0; f < 40; f++) {
      t += 0.05;
      sys.update(t, 0.05, camera, 1440, 900, otherFloorPlayer);
    }
    assert.ok(
      Math.abs(npc.headYaw) < 0.12,
      `expected headYaw to return to idle when player is on another floor, got ${npc.headYaw}`,
    );

    // Track again, then move player out of range (> 6.5m) -> returns to idle
    for (let f = 0; f < 30; f++) {
      t += 0.05;
      sys.update(t, 0.05, camera, 1440, 900, steepPlayer);
    }
    assert.ok(npc.headYaw > 0.45);
    const farPlayer = { x: npc.x - 8.0, north: npc.north + 4.0, floor: npc.floor };
    for (let f = 0; f < 40; f++) {
      t += 0.05;
      sys.update(t, 0.05, camera, 1440, 900, farPlayer);
    }
    assert.ok(
      Math.abs(npc.headYaw) < 0.12,
      `expected headYaw to return to idle when player moves out of range, got ${npc.headYaw}`,
    );

    // Track again, then move player behind NPC -> returns to idle
    for (let f = 0; f < 30; f++) {
      t += 0.05;
      sys.update(t, 0.05, camera, 1440, 900, steepPlayer);
    }
    assert.ok(npc.headYaw > 0.45);
    const behindPlayer = { x: npc.x, north: npc.north - 3.0, floor: npc.floor };
    for (let f = 0; f < 40; f++) {
      t += 0.05;
      sys.update(t, 0.05, camera, 1440, 900, behindPlayer);
    }
    assert.ok(
      Math.abs(npc.headYaw) < 0.12,
      `expected headYaw to return to idle when player moves behind NPC, got ${npc.headYaw}`,
    );

    // talkTimer takes priority over passive head tracking toward another player position
    sys.talk(npc, npc.x, npc.north + 3.0);
    const sidePlayer = { x: npc.x + 2.8, north: npc.north + 1.0, floor: npc.floor };
    for (let f = 0; f < 15; f++) {
      t += 0.05;
      sys.update(t, 0.05, camera, 1440, 900, sidePlayer);
    }
    assert.ok(
      Math.abs(npc.headYaw) < 0.2,
      `expected talkTimer to override passive glance toward sidePlayer, got headYaw=${npc.headYaw}`,
    );
    npc.talkTimer = 0;

    // greetTimer takes priority over passive head tracking
    npc.greetTimer = 1.5;
    npc.greetYaw = 0;
    npc.yaw = 0;
    for (let f = 0; f < 15; f++) {
      t += 0.05;
      sys.update(t, 0.05, camera, 1440, 900, sidePlayer);
    }
    assert.ok(
      Math.abs(npc.headYaw) < 0.1,
      `expected greetTimer to override passive glance toward sidePlayer, got headYaw=${npc.headYaw}`,
    );
  });
});

test('resumable A* yields across frames under tight planTimeBudgetMs, matches synchronous findPath, and reuses reversed polylines for 2-waypoint NPCs', () => {
  withMockDom(({ namesContainer }) => {
    assert.notEqual(floorAt(0, 74, 0.9), undefined);
    assert.equal(isIndexed(), true);

    withSyntheticNpcs(makeSyntheticBlockedNpcs(), () => {
      const refPathfinder = createLocalPathfinder({
        floorAt,
        canStand,
        moveFloor,
        maxExpansions: 4000,
        padding: 10,
      });

      const basePathfinder = createLocalPathfinder({
        floorAt,
        canStand,
        moveFloor,
        maxExpansions: 4000,
        padding: 10,
      });

      let findPathCalls = 0;
      let createPathSearchCalls = 0;
      let skipDirectCheckCalls = 0;
      let stepCalls = 0;
      let yieldCount = 0;

      const scene = new THREE.Scene();
      const sys = createNpcSystem(scene, namesContainer, {
        planBudgetPerFrame: 2,
        planTimeBudgetMs: 0.1,
        pathfinder: {
          findPath: (...args) => {
            findPathCalls += 1;
            return basePathfinder.findPath(...args);
          },
          createPathSearch: (start, goal, opts) => {
            createPathSearchCalls += 1;
            if (opts?.skipDirectCheck) skipDirectCheckCalls += 1;
            const search = basePathfinder.createPathSearch(start, goal, opts);
            return {
              step: (deadlineMs) => {
                stepCalls += 1;
                const res = search.step(deadlineMs);
                if (!res.done) yieldCount += 1;
                return res;
              },
              cancel: () => search.cancel(),
              isDone: () => search.isDone(),
            };
          },
        },
      });

      const camera = new THREE.PerspectiveCamera(46, 1440 / 900, 0.085, 1400);
      camera.position.set(-13.4, 8.2, 21.5);
      camera.lookAt(2.5, 11.4, -56);
      camera.updateMatrixWorld();

      // Frame 1 runs time-sliced navigation init only and defers processPlanQueue() to later frames.
      sys.update(1 / 60, 0, camera, 1440, 900);
      assert.equal(sys.isPlanningComplete(), false, 'frame 1 must defer queue planning');
      assert.equal(createPathSearchCalls, 0, 'frame 1 must not start A* searches');
      assert.equal(stepCalls, 0, 'frame 1 must not step A* searches');

      const agents = sys.getAgents();
      assert.ok(
        agents.some((a) => a.snappedPath !== null),
        'frame 1 must make partial navigation init progress',
      );
      const bridgeNpc = agents.find((a) => a.def.id === 'npc-panteon-bridge');

      let framesToDrain = 1;
      while (!sys.isPlanningComplete() && framesToDrain < 500) {
        framesToDrain += 1;
        sys.update(framesToDrain * (1 / 60), 0, camera, 1440, 900);
      }

      assert.equal(sys.isPlanningComplete(), true, 'time-sliced queue must drain cleanly');
      assert.ok(bridgeNpc?.snappedPath, 'all NPCs must have snapped waypoints after drain');
      assert.ok(
        agents.every((a) => a.snappedPath !== null),
        'every NPC must have snappedPath after drain',
      );
      assert.equal(
        findPathCalls,
        0,
        'resumable pathfinder should use createPathSearch, not findPath',
      );
      assert.equal(
        skipDirectCheckCalls,
        createPathSearchCalls,
        'every blocked search must pass skipDirectCheck: true',
      );
      assert.ok(
        yieldCount > 0,
        `expected long blocked searches to yield across frames under 0.1ms budget, got ${yieldCount} yields`,
      );
      assert.equal(
        createPathSearchCalls,
        5,
        `expected 5 unique blocked A* searches (reusing 5 reversed 2-waypoint segments), got ${createPathSearchCalls}`,
      );

      // Resumed smoothed polyline for npc-panteon-bridge:0 must match synchronous findPath() identically.
      const [p0, p1] = bridgeNpc.snappedPath;
      const syncPath = refPathfinder.findPath(
        { x: p0[0], north: p0[1], floor: p0[2] },
        { x: p1[0], north: p1[1], floor: p1[2] },
        { skipDirectCheck: true },
      );
      assert.ok(syncPath && syncPath.length > 1, 'expected multi-point sync reference path');
      const seg0Pts = bridgeNpc.segPolylines[0].points;
      assert.equal(seg0Pts.length, syncPath.length + 1);
      assert.deepEqual(seg0Pts[0], p0);
      for (let k = 0; k < syncPath.length; k++) {
        assert.deepEqual(seg0Pts[k + 1], [syncPath[k].x, syncPath[k].north, syncPath[k].floor]);
      }

      // Segment 1 of npc-panteon-bridge must be the verified reverse of segment 0.
      const seg1Pts = bridgeNpc.segPolylines[1].points;
      assert.equal(seg1Pts.length, seg0Pts.length);
      for (let k = 0; k < seg0Pts.length; k++) {
        const fwd = seg0Pts[seg0Pts.length - 1 - k];
        const rev = seg1Pts[k];
        assert.equal(rev[0], fwd[0]);
        assert.equal(rev[1], fwd[1]);
        assert.ok(Math.abs(rev[2] - fwd[2]) <= 0.35);
      }
      for (let k = 0; k < seg1Pts.length - 1; k++) {
        const e0 = seg1Pts[k];
        const e1 = seg1Pts[k + 1];
        assert.notEqual(
          moveFloor(e0[0], e0[1], e1[0], e1[1], e0[2]),
          undefined,
          `reversed edge ${k} on npc-panteon-bridge:1 must be walkable`,
        );
      }

      // Verify district version change mid-search resets cleanly without corrupting scratch buffers.
      let version = 1;
      const versionedPf = createLocalPathfinder({
        floorAt,
        canStand,
        moveFloor,
        getDistrictVersion: () => version,
        maxExpansions: 4000,
        padding: 10,
      });
      const search = versionedPf.createPathSearch(
        { x: p0[0], north: p0[1], floor: p0[2] },
        { x: p1[0], north: p1[1], floor: p1[2] },
        { skipDirectCheck: true },
      );
      const firstSlice = search.step(performance.now());
      assert.equal(firstSlice.done, false, 'immediate deadline must suspend long search');
      version = 2;
      const resumed = search.step(Infinity);
      assert.equal(
        resumed.done,
        true,
        'search must reset and complete after district version change',
      );
      assert.deepEqual(resumed.path, syncPath);
    });
  });
});

test('time-sliced navigation initialization yields across frames under tight planTimeBudgetMs and completes cleanly', () => {
  withMockDom(({ namesContainer }) => {
    assert.notEqual(floorAt(0, 74, 0.9), undefined);
    assert.equal(isIndexed(), true);

    const camera = new THREE.PerspectiveCamera(46, 1440 / 900, 0.085, 1400);
    camera.position.set(-13.4, 8.2, 21.5);
    camera.lookAt(2.5, 11.4, -56);
    camera.updateMatrixWorld();

    // Tight budget forces navigation initialization to yield across multiple frames.
    const scene = new THREE.Scene();
    const sys = createNpcSystem(scene, namesContainer, {
      planTimeBudgetMs: 0.001,
    });
    const agents = sys.getAgents();
    assert.ok(agents.length > 1, 'expected multiple district NPCs');
    assert.equal(sys.isPlanningComplete(), false, 'must not be complete before first update');

    let frame = 0;
    let initFrames = 0;
    let prevSnapped = 0;
    while (prevSnapped < agents.length && frame < 500) {
      frame += 1;
      initFrames += 1;
      sys.update(frame * (1 / 60), 0, camera, 1440, 900);
      const snappedCount = agents.reduce((acc, a) => acc + (a.snappedPath !== null ? 1 : 0), 0);
      assert.ok(
        snappedCount > prevSnapped,
        `expected at least 1 agent initialized on frame ${frame} (${snappedCount} vs ${prevSnapped})`,
      );
      if (snappedCount < agents.length) {
        assert.equal(
          sys.isPlanningComplete(),
          false,
          `isPlanningComplete() must remain false while only ${snappedCount}/${agents.length} NPCs are initialized`,
        );
      }
      prevSnapped = snappedCount;
    }

    assert.equal(prevSnapped, agents.length, 'all NPCs must finish waypoint snapping');
    assert.ok(
      initFrames > 1,
      `expected tight planTimeBudgetMs to yield navigation init across multiple frames, got ${initFrames}`,
    );

    // Drain remaining path-planning queue and verify completion.
    while (!sys.isPlanningComplete() && frame < 1000) {
      frame += 1;
      sys.update(frame * (1 / 60), 0, camera, 1440, 900);
    }
    assert.equal(sys.isPlanningComplete(), true, 'planning must complete after all NPCs finish');
    for (const a of agents) {
      assert.ok(a.snappedPath, `expected snappedPath for ${a.def.id}`);
      if (a.isMoving) {
        assert.ok(
          a.segPolylines?.every((poly) => poly !== null),
          `expected all segment polylines resolved for ${a.def.id}`,
        );
      }
    }

    // Edge case: 0 NPCs becomes complete immediately once isIndexed() turns true.
    let emptyIndexed = false;
    const emptySys = createNpcSystem(new THREE.Scene(), namesContainer, {
      npcs: [],
      isIndexed: () => emptyIndexed,
    });
    assert.equal(emptySys.getAgents().length, 0);
    emptySys.update(1 / 60, 0, camera, 1440, 900);
    assert.equal(
      emptySys.isPlanningComplete(),
      false,
      'empty NPC system must not report complete while unindexed',
    );
    emptyIndexed = true;
    emptySys.update(2 / 60, 0, camera, 1440, 900);
    assert.equal(
      emptySys.isPlanningComplete(),
      true,
      'empty NPC system must report complete immediately once indexed',
    );
  });
});

test('2-waypoint NPC queues segment 1 for A* fallback when reversed polyline edge is not walkable', () => {
  withMockDom(({ namesContainer }) => {
    assert.notEqual(floorAt(0, 74, 0.9), undefined);
    assert.equal(isIndexed(), true);

    withSyntheticNpcs(
      [
        cloneNpcWithPath('npc-customs', [
          [-3.5, 42.5, 0],
          [3.5, 42.5, 0],
        ]),
      ],
      () => {
        const basePathfinder = createLocalPathfinder({
          floorAt,
          canStand,
          moveFloor,
          maxExpansions: 4000,
          padding: 10,
        });

        const searchedSegments = [];
        let blockedReverseOnce = false;
        const scene = new THREE.Scene();

        // First snap synthetic npc-customs endpoints so we can intercept its reverse verification edge.
        const customsRaw = createNpcSystem(new THREE.Scene(), namesContainer, {
          isIndexed: () => false,
        })
          .getAgents()
          .find((a) => a.def.id === 'npc-customs');
        const customsP1 = customsRaw.def.path[1];
        const snappedP1 = canStand(customsP1[0], customsP1[1], customsP1[2])
          ? customsP1
          : (() => {
              const off = findStandableOffset(customsP1[0], customsP1[1], customsP1[2]);
              return off ? [off.x, off.north, off.floor] : customsP1;
            })();

        const sys = createNpcSystem(scene, namesContainer, {
          planBudgetPerFrame: 4,
          planTimeBudgetMs: 10,
          moveFloor: (x0, n0, x1, n1, f0) => {
            // Force reverse-edge verification starting at npc-customs snappedP1 to fail once.
            if (
              !blockedReverseOnce &&
              Math.abs(x0 - snappedP1[0]) < 1e-4 &&
              Math.abs(n0 - snappedP1[1]) < 1e-4
            ) {
              blockedReverseOnce = true;
              return undefined;
            }
            return moveFloor(x0, n0, x1, n1, f0);
          },
          pathfinder: {
            findPath: (start, goal, opts) => {
              searchedSegments.push({ start, goal });
              return basePathfinder.findPath(start, goal, opts);
            },
          },
        });

        const camera = new THREE.PerspectiveCamera(46, 1440 / 900, 0.085, 1400);
        camera.position.set(0, 10, 0);
        camera.lookAt(0, 0, -50);
        camera.updateMatrixWorld();

        for (let f = 1; f <= 60 && !sys.isPlanningComplete(); f++) {
          sys.update(f * (1 / 60), 0, camera, 1440, 900);
        }
        assert.equal(sys.isPlanningComplete(), true);
        assert.equal(blockedReverseOnce, true, 'expected reverse edge check to be intercepted');
        const customsRevSearch = searchedSegments.find(
          (s) =>
            Math.abs(s.start.x - snappedP1[0]) < 1e-4 &&
            Math.abs(s.start.north - snappedP1[1]) < 1e-4,
        );
        assert.ok(
          customsRevSearch,
          'expected npc-customs segment 1 to fall back to A* when reversed edge failed moveFloor',
        );
      },
    );
  });
});

test('every runtime NPC agent and nearbyNpcs() result exposes top-level id matching def.id', () => {
  withMockDom(({ namesContainer }) => {
    const scene = new THREE.Scene();
    const sys = createNpcSystem(scene, namesContainer, { isIndexed: () => false });
    const agents = sys.getAgents();

    assert.equal(
      agents.length,
      worldCounts.npcs,
      `expected ${worldCounts.npcs} runtime NPC agents`,
    );
    for (const agent of agents) {
      assert.equal(typeof agent.id, 'string', `expected string id on ${agent.def.id}`);
      assert.ok(agent.id.length > 0, `expected non-empty id on ${agent.def.id}`);
      assert.equal(
        agent.id,
        agent.def.id,
        `expected agent.id === agent.def.id for ${agent.def.id}`,
      );

      const nearby = sys.nearbyNpcs(agent.x, agent.north, agent.floor, 3.6);
      assert.ok(nearby.includes(agent), `expected nearbyNpcs() to include ${agent.def.id}`);
      for (const nearAgent of nearby) {
        assert.equal(
          nearAgent.id,
          nearAgent.def.id,
          `expected nearbyNpcs() agent.id === agent.def.id for ${nearAgent.def.id}`,
        );
      }
    }
  });
});

test('musicians relax instrument arm poses and hold accordion bellows steady during talkTimer, then resume after expiry', () => {
  withMockDom(({ namesContainer }) => {
    const scene = new THREE.Scene();
    const sys = createNpcSystem(scene, namesContainer, { isIndexed: () => false });

    const batches = [];
    scene.traverse((obj) => {
      if (obj.isInstancedMesh) batches.push(obj);
    });
    assert.ok(batches.length > 0 && batches.length <= 28, 'expected <= 28 InstancedMeshes');

    const agents = sys.getAgents();
    const extractSlotTransform = (agent, slot, expectedLocalPos) => {
      const piece = agent.pieces.find((p) => p.slot === slot);
      assert.ok(piece, `expected piece on slot ${slot} for ${agent.def.id}`);
      const batch = batches[piece.bucketIndex];
      const invPiece = piece.localMatrix.clone().invert();
      const moving =
        agent.def.path.length >= 2 &&
        agent.def.speed > 0.05 &&
        agent.talkTimer <= 0 &&
        agent.greetTimer <= 0 &&
        agent.dwellTimer <= 0
          ? 1
          : 0;
      const rPhase = agent.isMusical ? agent.rhythmPhase : agent.stride;
      const sitBlend = agent.sitBlend ?? 0;
      const bodyY =
        Math.abs(Math.sin(moving ? agent.stride : rPhase)) *
          (moving ? 0.032 : agent.isMusical ? 0.02 : 0.012) *
          (1 - sitBlend) -
        (agent.sitDrop ?? 0) * sitBlend +
        agent.phrasePulse * 0.024 * (1 - 0.5 * sitBlend);
      const bodyMat = new THREE.Matrix4().makeRotationY(agent.yaw);
      bodyMat.setPosition(agent.x, agent.floor + bodyY, -agent.north);
      const invBody = bodyMat.clone().invert();

      const instMat = new THREE.Matrix4();
      const slotMat = new THREE.Matrix4();
      const localMat = new THREE.Matrix4();
      const pos = new THREE.Vector3();
      const quat = new THREE.Quaternion();
      const scale = new THREE.Vector3();
      const euler = new THREE.Euler(0, 0, 0, 'XYZ');

      for (let k = 0; k < batch.count; k++) {
        batch.getMatrixAt(k, instMat);
        slotMat.multiplyMatrices(instMat, invPiece);
        localMat.multiplyMatrices(invBody, slotMat);
        localMat.decompose(pos, quat, scale);
        if (pos.distanceTo(expectedLocalPos) < 1e-3) {
          euler.setFromRotationMatrix(localMat, 'XYZ');
          return { pos: pos.clone(), euler, scale };
        }
      }
      assert.fail(`could not locate packed slot ${slot} matrix for ${agent.def.id}`);
    };

    const leftArmPos = new THREE.Vector3(-0.23, 1.22, 0);
    const rightArmPos = new THREE.Vector3(0.23, 1.22, 0);
    const propRestPositions = {
      guitar: new THREE.Vector3(0.04, 0.88, -0.25),
      violin: new THREE.Vector3(-0.26, 0.8, -0.08),
      trumpet: new THREE.Vector3(-0.26, 0.78, -0.1),
      accordion: new THREE.Vector3(-0.03, 0.84, -0.25),
    };
    const propPlayPositions = {
      guitar: new THREE.Vector3(0.04, 0.9, -0.29),
      violin: new THREE.Vector3(-0.15, 1.28, -0.24),
      accordion: new THREE.Vector3(0, 1.04, -0.26),
    };

    for (const prop of ['guitar', 'violin', 'trumpet', 'accordion', 'maracas']) {
      const npc = agents.find((a) => a.def.prop === prop);
      assert.ok(npc, `expected an NPC with prop=${prop}`);

      npc.dwellTimer = 0;
      npc.greetTimer = 0;
      npc.greetCooldown = 20;
      npc.rhythmPhase = 0.7;

      const camera = new THREE.PerspectiveCamera(45, 16 / 9, 0.1, 1400);
      camera.position.set(npc.x, npc.floor + 1.5, -npc.north + 4.0);
      camera.lookAt(npc.x, npc.floor + 1.1, -npc.north);
      camera.updateMatrixWorld();

      // Start conversation: talkTimer = 5.0, waveTimer = 2.6
      sys.talk(npc, npc.x, npc.north + 2.0);
      assert.ok(npc.talkTimer > 0 && npc.waveTimer > 0);

      // Phase A: waveTimer > 0 during talkTimer -> wave on empty arm, accordion braces with left arm, violin/maracas suppress arm wave
      const tWave = 0.25;
      sys.update(tWave, 0.05, camera, 1280, 720);
      const waveLeft = extractSlotTransform(npc, 3, leftArmPos).euler;
      const waveRight = extractSlotTransform(npc, 4, rightArmPos).euler;
      const expectedIdleRx = Math.sin(tWave * 2.2 + npc.stride) * 0.08;
      if (prop === 'violin') {
        assert.ok(
          Math.abs(waveLeft.x - expectedIdleRx) < 1e-3 && Math.abs(waveLeft.z - -0.12) < 1e-3,
          `talking violin left arm (resting near parked violin) must stay relaxed during wave, got rx=${waveLeft.x} rz=${waveLeft.z}`,
        );
        assert.ok(
          Math.abs(waveRight.x - expectedIdleRx) < 1e-3 && Math.abs(waveRight.z - 0.12) < 1e-3,
          `talking violin right arm (holding bow) must stay relaxed during wave, got rx=${waveRight.x} rz=${waveRight.z}`,
        );
      } else if (prop === 'maracas') {
        assert.ok(
          Math.abs(waveLeft.x - expectedIdleRx) < 1e-3 && Math.abs(waveLeft.z - -0.12) < 1e-3,
          `talking maracas left arm must stay lowered during wave, got rx=${waveLeft.x} rz=${waveLeft.z}`,
        );
        assert.ok(
          Math.abs(waveRight.x - expectedIdleRx) < 1e-3 && Math.abs(waveRight.z - 0.12) < 1e-3,
          `talking maracas right arm must stay lowered during wave, got rx=${waveRight.x} rz=${waveRight.z}`,
        );
      } else if (prop === 'accordion') {
        assert.ok(
          Math.abs(waveLeft.x - 0.58) < 1e-3 && Math.abs(waveLeft.z - 0.06) < 1e-3,
          `talking accordion left arm must support lowered accordion during wave, got rx=${waveLeft.x} rz=${waveLeft.z}`,
        );
        assert.ok(
          waveRight.x > 1.9,
          `talking accordion right arm must wave while waveTimer > 0, got rx=${waveRight.x}`,
        );
      } else {
        assert.ok(
          Math.abs(waveLeft.x - expectedIdleRx) < 1e-3 && Math.abs(waveLeft.z - -0.12) < 1e-3,
          `talking ${prop} left arm must relax to idle sway during wave, got rx=${waveLeft.x} rz=${waveLeft.z}`,
        );
        assert.ok(
          waveRight.x > 1.9,
          `talking ${prop} right arm must keep waving while waveTimer > 0, got rx=${waveRight.x}`,
        );
      }

      // Phase B: waveTimer expired while talkTimer > 0 -> arms relaxed (accordion left arm supports lowered instrument), accordion bellows held at 1.0
      npc.waveTimer = 0;
      const tTalk = 0.6;
      sys.update(tTalk, 0.05, camera, 1280, 720);
      const talkLeft = extractSlotTransform(npc, 3, leftArmPos).euler;
      const talkRight = extractSlotTransform(npc, 4, rightArmPos).euler;
      const expectedTalkIdleRx = Math.sin(tTalk * 2.2 + npc.stride) * 0.08;
      if (prop === 'accordion') {
        assert.ok(
          Math.abs(talkLeft.x - 0.58) < 1e-3 && Math.abs(talkLeft.z - 0.06) < 1e-3,
          `talking accordion left arm must keep supporting lowered accordion after waveTimer expires, got rx=${talkLeft.x} rz=${talkLeft.z}`,
        );
      } else {
        assert.ok(
          Math.abs(talkLeft.x - expectedTalkIdleRx) < 1e-3 && Math.abs(talkLeft.z - -0.12) < 1e-3,
          `talking ${prop} left arm must stay relaxed after waveTimer expires, got rx=${talkLeft.x} rz=${talkLeft.z}`,
        );
      }
      assert.ok(
        Math.abs(talkRight.x - expectedTalkIdleRx) < 1e-3 && Math.abs(talkRight.z - 0.12) < 1e-3,
        `talking ${prop} right arm must relax after waveTimer expires, got rx=${talkRight.x} rz=${talkRight.z}`,
      );
      if (propRestPositions[prop]) {
        const restProp = extractSlotTransform(npc, 5, propRestPositions[prop]);
        if (prop === 'accordion') {
          assert.ok(
            Math.abs(restProp.scale.x - 1.0) < 1e-4 && restProp.pos.y < 0.9,
            `accordion bellows must hold scaleX=1.0 and lower below chest height during talkTimer, got scaleX=${restProp.scale.x} y=${restProp.pos.y}`,
          );
        } else if (prop === 'trumpet' || prop === 'violin') {
          assert.ok(
            restProp.pos.y < 0.85,
            `${prop} SLOT_PROP must lower out of mid-air during talkTimer, got y=${restProp.pos.y}`,
          );
        }
      }

      // Phase C: reduced-motion tick (dt=0) keeps talkTimer, relaxed pose, and SLOT_PROP frozen
      const talkTimerBeforeFreeze = npc.talkTimer;
      sys.update(tTalk, 0, camera, 1280, 720);
      assert.equal(npc.talkTimer, talkTimerBeforeFreeze, 'dt=0 must keep talkTimer frozen');
      const frozenLeft = extractSlotTransform(npc, 3, leftArmPos).euler;
      assert.ok(
        Math.abs(frozenLeft.x - talkLeft.x) < 1e-6,
        `dt=0 must keep talking ${prop} pose frozen`,
      );
      if (propRestPositions[prop]) {
        const frozenProp = extractSlotTransform(npc, 5, propRestPositions[prop]);
        assert.ok(
          frozenProp.pos.distanceTo(propRestPositions[prop]) < 1e-4,
          `dt=0 must keep ${prop} SLOT_PROP frozen at rest pose`,
        );
      }

      // Phase D: once talkTimer expires, instrument arm poses and SLOT_PROP playing transforms resume automatically
      npc.talkTimer = 0;
      npc.rhythmPhase = 0.4;
      const tResume = 0.2;
      sys.update(tResume, 0, camera, 1280, 720);
      const resumeLeft = extractSlotTransform(npc, 3, leftArmPos).euler;
      assert.ok(
        resumeLeft.x > 0.5,
        `${prop} must resume instrument pose once talkTimer reaches 0, got left rx=${resumeLeft.x}`,
      );
      if (prop === 'accordion') {
        const accResumed = extractSlotTransform(npc, 5, propPlayPositions.accordion);
        const expectedScaleX = 1.0 + Math.sin(npc.rhythmPhase * 0.5) * 0.24;
        assert.ok(
          Math.abs(accResumed.scale.x - expectedScaleX) < 1e-3,
          `accordion bellows must resume oscillating after talkTimer expires, got ${accResumed.scale.x} vs ${expectedScaleX}`,
        );
      } else if (prop === 'trumpet') {
        const sway = Math.sin(npc.rhythmPhase * 0.5) * 0.05;
        const expectedTrumpetPos = new THREE.Vector3(0, 1.35 + sway * 0.22, -0.34);
        const trResumed = extractSlotTransform(npc, 5, expectedTrumpetPos);
        assert.ok(
          trResumed.pos.y > 1.3,
          `trumpet SLOT_PROP must return to playing height after talkTimer expires, got y=${trResumed.pos.y}`,
        );
      } else if (propPlayPositions[prop]) {
        const resumedProp = extractSlotTransform(npc, 5, propPlayPositions[prop]);
        assert.ok(
          resumedProp.pos.distanceTo(propPlayPositions[prop]) < 1e-3,
          `${prop} SLOT_PROP must restore playing offset after talkTimer expires`,
        );
      }
    }
  });
});

test('singers (marigold and lantern) and marigold maracas percussionists relax poses during talkTimer, freeze at dt=0, and resume after expiry', () => {
  withMockDom(({ namesContainer }) => {
    const scene = new THREE.Scene();
    const sys = createNpcSystem(scene, namesContainer, { isIndexed: () => false });

    const batches = [];
    scene.traverse((obj) => {
      if (obj.isInstancedMesh) batches.push(obj);
    });
    assert.ok(batches.length > 0 && batches.length <= 28, 'expected <= 28 InstancedMeshes');

    const agents = sys.getAgents();
    const extractSlotEuler = (agent, slot, expectedLocalPos) => {
      const piece = agent.pieces.find((p) => p.slot === slot);
      assert.ok(piece, `expected piece on slot ${slot} for ${agent.def.id}`);
      const batch = batches[piece.bucketIndex];
      const invPiece = piece.localMatrix.clone().invert();
      const moving =
        agent.def.path.length >= 2 &&
        agent.def.speed > 0.05 &&
        agent.talkTimer <= 0 &&
        agent.greetTimer <= 0 &&
        agent.dwellTimer <= 0
          ? 1
          : 0;
      const rPhase = agent.isMusical ? agent.rhythmPhase : agent.stride;
      const sitBlend = agent.sitBlend ?? 0;
      const bodyY =
        Math.abs(Math.sin(moving ? agent.stride : rPhase)) *
          (moving ? 0.032 : agent.isMusical ? 0.02 : 0.012) *
          (1 - sitBlend) -
        (agent.sitDrop ?? 0) * sitBlend +
        agent.phrasePulse * 0.024 * (1 - 0.5 * sitBlend);
      const bodyMat = new THREE.Matrix4().makeRotationY(agent.yaw);
      bodyMat.setPosition(agent.x, agent.floor + bodyY, -agent.north);
      const invBody = bodyMat.clone().invert();

      const instMat = new THREE.Matrix4();
      const slotMat = new THREE.Matrix4();
      const localMat = new THREE.Matrix4();
      const pos = new THREE.Vector3();
      const quat = new THREE.Quaternion();
      const scale = new THREE.Vector3();
      const euler = new THREE.Euler(0, 0, 0, 'XYZ');

      for (let k = 0; k < batch.count; k++) {
        batch.getMatrixAt(k, instMat);
        slotMat.multiplyMatrices(instMat, invPiece);
        localMat.multiplyMatrices(invBody, slotMat);
        localMat.decompose(pos, quat, scale);
        if (pos.distanceTo(expectedLocalPos) < 1e-3) {
          euler.setFromRotationMatrix(localMat, 'XYZ');
          return euler;
        }
      }
      assert.fail(`could not locate packed slot ${slot} matrix for ${agent.def.id}`);
    };

    const leftArmPos = new THREE.Vector3(-0.23, 1.22, 0);
    const rightArmPos = new THREE.Vector3(0.23, 1.22, 0);

    const cases = [
      {
        label: 'singer with marigold',
        npc: agents.find((a) => a.def.sound === 'singer' && a.def.prop === 'marigold'),
      },
      {
        label: 'singer with lantern',
        npc: agents.find((a) => a.def.sound === 'singer' && a.def.prop === 'lantern'),
      },
      {
        label: 'maracas percussionist with marigold',
        npc: agents.find((a) => a.def.sound === 'maracas' && a.def.prop === 'marigold'),
      },
    ];

    for (const { label, npc } of cases) {
      assert.ok(npc, `expected ${label}`);

      npc.dwellTimer = 0;
      npc.greetTimer = 0;
      npc.greetCooldown = 20;
      npc.rhythmPhase = 0.7;
      npc.phrasePulse = 0;

      const camera = new THREE.PerspectiveCamera(45, 16 / 9, 0.1, 1400);
      camera.position.set(npc.x, npc.floor + 1.5, -npc.north + 4.0);
      camera.lookAt(npc.x, npc.floor + 1.1, -npc.north);
      camera.updateMatrixWorld();

      // Start conversation: talkTimer = 5.0, waveTimer = 2.6
      sys.talk(npc, npc.x, npc.north + 2.0);
      assert.ok(npc.talkTimer > 0 && npc.waveTimer > 0);

      // Phase A: waveTimer > 0 during talkTimer -> empty left arm waves, right arm keeps carry/lowered prop pose
      const tWave = 0.25;
      sys.update(tWave, 0.05, camera, 1280, 720);
      const waveLeft = extractSlotEuler(npc, 3, leftArmPos);
      const waveRight = extractSlotEuler(npc, 4, rightArmPos);
      const expectedIdleRx = Math.sin(tWave * 2.2 + npc.stride) * 0.08;
      assert.ok(
        waveLeft.x > 1.9 && Math.abs(waveLeft.z - -0.12) < 1e-3,
        `talking ${label} empty left arm must wave while waveTimer > 0, got rx=${waveLeft.x} rz=${waveLeft.z}`,
      );
      if (npc.def.prop === 'lantern') {
        const expectedLanternRx = 0.82 + Math.sin(tWave * 2.2 + npc.stride) * 0.04;
        assert.ok(
          Math.abs(waveRight.x - expectedLanternRx) < 1e-3 && Math.abs(waveRight.z - 0.14) < 1e-3,
          `talking ${label} right arm must hold lantern carry pose during left-arm wave, got rx=${waveRight.x} rz=${waveRight.z}`,
        );
      } else {
        assert.ok(
          Math.abs(waveRight.x - expectedIdleRx) < 1e-3 && Math.abs(waveRight.z - 0.12) < 1e-3,
          `talking ${label} right arm holding marigold must stay lowered during left-arm wave, got rx=${waveRight.x} rz=${waveRight.z}`,
        );
      }

      // Phase B: waveTimer expired while talkTimer > 0 -> left arm relaxed, right arm holds lantern carry or lowered marigold pose
      npc.waveTimer = 0;
      const tTalk = 0.6;
      sys.update(tTalk, 0.05, camera, 1280, 720);
      const talkLeft = extractSlotEuler(npc, 3, leftArmPos);
      const talkRight = extractSlotEuler(npc, 4, rightArmPos);
      const sitBlend = npc.sitBlend ?? 0;
      const expectedTalkIdleRx =
        Math.sin(tTalk * 2.2 + npc.stride) * 0.08 * (1 - sitBlend) + 0.42 * sitBlend;
      assert.ok(
        Math.abs(talkLeft.x - expectedTalkIdleRx) < 1e-3 && Math.abs(talkLeft.z - -0.12) < 1e-3,
        `talking ${label} left arm must stay relaxed after waveTimer expires, got rx=${talkLeft.x} rz=${talkLeft.z}`,
      );
      if (npc.def.prop === 'lantern') {
        const expectedLanternTalkRx = 0.82 + Math.sin(tTalk * 2.2 + npc.stride) * 0.04;
        assert.ok(
          Math.abs(talkRight.x - expectedLanternTalkRx) < 1e-3 &&
            Math.abs(talkRight.z - 0.14) < 1e-3,
          `talking ${label} right arm must keep lantern carry pose after waveTimer expires, got rx=${talkRight.x} rz=${talkRight.z}`,
        );
      } else {
        assert.ok(
          Math.abs(talkRight.x - expectedTalkIdleRx) < 1e-3 && Math.abs(talkRight.z - 0.12) < 1e-3,
          `talking ${label} right arm must relax after waveTimer expires, got rx=${talkRight.x} rz=${talkRight.z}`,
        );
      }

      // Phase C: reduced-motion tick (dt=0) keeps talkTimer and relaxed pose frozen
      const talkTimerBeforeFreeze = npc.talkTimer;
      sys.update(tTalk, 0, camera, 1280, 720);
      assert.equal(npc.talkTimer, talkTimerBeforeFreeze, 'dt=0 must keep talkTimer frozen');
      const frozenLeft = extractSlotEuler(npc, 3, leftArmPos);
      const frozenRight = extractSlotEuler(npc, 4, rightArmPos);
      assert.ok(
        Math.abs(frozenLeft.x - talkLeft.x) < 1e-6 && Math.abs(frozenRight.x - talkRight.x) < 1e-6,
        `dt=0 must keep talking ${label} pose frozen`,
      );

      // Phase D: once talkTimer expires, performance pose resumes and freezes cleanly at dt=0
      npc.talkTimer = 0;
      npc.rhythmPhase = 0.4;
      npc.phrasePulse = npc.def.sound === 'singer' ? 0.6 : 0;
      const tResume = 0.2;
      sys.update(tResume, 0, camera, 1280, 720);
      const resumeLeft = extractSlotEuler(npc, 3, leftArmPos);
      const resumeRight = extractSlotEuler(npc, 4, rightArmPos);
      assert.ok(
        resumeLeft.x > 0.5 && resumeRight.x > 0.5,
        `${label} must resume performance pose once talkTimer reaches 0, got L=${resumeLeft.x} R=${resumeRight.x}`,
      );
      if (npc.def.sound === 'singer') {
        assert.ok(
          resumeLeft.z <= -0.18 && resumeRight.z >= 0.18,
          `${label} resumed arms must stay clear of torso for ${npc.def.prop} prop, got Lz=${resumeLeft.z} Rz=${resumeRight.z}`,
        );
      }

      // A second dt=0 tick at the same time must keep the resumed performance pose frozen
      sys.update(tResume, 0, camera, 1280, 720);
      const resumeFrozenLeft = extractSlotEuler(npc, 3, leftArmPos);
      const resumeFrozenRight = extractSlotEuler(npc, 4, rightArmPos);
      assert.ok(
        Math.abs(resumeFrozenLeft.x - resumeLeft.x) < 1e-6 &&
          Math.abs(resumeFrozenRight.x - resumeRight.x) < 1e-6,
        `dt=0 must keep resumed performance pose frozen for ${label}`,
      );
    }
  });
});

test('non-musical pulsePhrase updates agent.phrasePulse without swelling musicSparks uGroupPulse', () => {
  withMockDom(({ namesContainer }) => {
    const scene = new THREE.Scene();
    const sys = createNpcSystem(scene, namesContainer, { isIndexed: () => false });
    const uSize = sys.musicSparks.material.uniforms.uSize;
    const uGroupPulse = sys.musicSparks.material.uniforms.uGroupPulse.value;
    const posAttr = sys.musicSparks.geometry.attributes.position;

    const nonMusical = sys.getAgents().find((a) => !a.isMusical);
    const musical = sys.getAgents().find((a) => a.isMusical);
    assert.ok(nonMusical, 'expected a non-musical NPC');
    assert.ok(musical, 'expected a musical NPC');

    const camera = new THREE.PerspectiveCamera(50, 16 / 9, 0.1, 1400);
    camera.position.set(nonMusical.x, nonMusical.floor + 2, -nonMusical.north + 6);
    camera.lookAt(nonMusical.x, nonMusical.floor + 1, -nonMusical.north);
    camera.updateMatrixWorld();

    // Warm up initial upload
    sys.update(0.1, 0, camera, 1440, 900);
    const baseSize = uSize.value;
    const posVersionBefore = posAttr.version;

    // Triggering pulsePhrase on a non-musical NPC must bounce agent.phrasePulse locally but leave all sparkle pulses at 0
    sys.pulsePhrase(nonMusical, 'coffee', 0.95);
    assert.equal(nonMusical.phrasePulse, 0.95);
    assert.equal(posAttr.version, posVersionBefore, 'pulsePhrase must not touch sparkPosAttr');

    sys.update(0.1, 0, camera, 1440, 900);
    assert.equal(uSize.value, baseSize);
    assert.ok(
      uGroupPulse.every((v) => v === 0),
      'non-musical pulsePhrase must leave all uGroupPulse entries at 0',
    );

    sys.update(0.2, 0.1, camera, 1440, 900);
    assert.ok(
      nonMusical.phrasePulse > 0 && nonMusical.phrasePulse < 0.95,
      'non-musical phrasePulse should still decay smoothly',
    );
    assert.ok(
      uGroupPulse.every((v) => v === 0),
      'non-musical phrasePulse decay must keep all uGroupPulse entries at 0',
    );

    // Musical NPC pulsePhrase must boost only its own uGroupPulse slot
    sys.pulsePhrase(musical, 'guitar', 0.9);
    sys.update(0.2, 0, camera, 1440, 900);
    assert.ok(
      uGroupPulse[musical.sparkGroup] > 0.85,
      `musical pulsePhrase must boost uGroupPulse[${musical.sparkGroup}] (got ${uGroupPulse[musical.sparkGroup]})`,
    );
  });
});

test('reactToEmote updates nearby same-floor NPCs within 10m, ignores out-of-range/other-floor NPCs, and enforces reactCooldown', () => {
  withMockDom(({ namesContainer }) => {
    const scene = new THREE.Scene();
    let navCalls = 0;
    const sys = createNpcSystem(scene, namesContainer, {
      isIndexed: () => false,
      canStand: () => {
        navCalls += 1;
        return true;
      },
      floorAt: () => {
        navCalls += 1;
        return 0;
      },
      moveFloor: () => {
        navCalls += 1;
        return 0;
      },
      findStandableOffset: () => {
        navCalls += 1;
        return null;
      },
    });

    const agents = sys.getAgents();
    const target = agents.find((a) => !a.isMoving);
    assert.ok(target, 'expected a stationary NPC');
    const farNpc = agents.find(
      (a) => Math.hypot(a.x - target.x, a.north - target.north) > 25 && a !== target,
    );
    assert.ok(farNpc, 'expected a distant NPC > 25m away');

    const camera = new THREE.PerspectiveCamera(50, 16 / 9, 0.1, 1400);
    camera.position.set(target.x, target.floor + 1.6, -target.north + 5);
    camera.lookAt(target.x, target.floor + 1.2, -target.north);
    camera.updateMatrixWorld();

    // Different floor (> 1.8m) must be ignored
    const wrongFloorCount = sys.reactToEmote(
      'wave',
      target.x + 2,
      target.north + 2,
      target.floor + 2.5,
    );
    assert.equal(target.reactTimer, 0, 'different-floor emote must be ignored');
    assert.equal(target.waveTimer, 0, 'different-floor emote must not set waveTimer');
    assert.equal(target.phrasePulse, 0, 'different-floor emote must not set phrasePulse');
    assert.ok(wrongFloorCount >= 0);

    // Same floor within 10m updates waveTimer, phrasePulse, reactTimer, reactCooldown, and target heading
    const emoteX = target.x + 3.0;
    const emoteNorth = target.north + 4.0;
    const expectedYaw = -Math.atan2(emoteX - target.x, emoteNorth - target.north);
    target.yaw = expectedYaw + Math.PI / 2;

    const reacted = sys.reactToEmote('wave', emoteX, emoteNorth, target.floor);
    assert.ok(reacted >= 1, 'expected at least target NPC to react to wave emote');
    assert.ok(target.waveTimer >= 1.5, `expected waveTimer >= 1.5, got ${target.waveTimer}`);
    assert.ok(target.phrasePulse >= 0.6, `expected phrasePulse >= 0.6, got ${target.phrasePulse}`);
    assert.ok(target.reactTimer >= 1.5, `expected reactTimer >= 1.5, got ${target.reactTimer}`);
    assert.ok(
      target.reactCooldown > target.reactTimer,
      'expected reactCooldown to exceed reactTimer',
    );
    assert.ok(
      Math.abs(angleDiff(target.reactYaw, expectedYaw)) < 1e-6,
      'expected reactYaw to point toward emoting player',
    );
    assert.equal(farNpc.reactTimer, 0, 'out-of-range NPC (> 10m) must not react to emote');
    assert.equal(farNpc.waveTimer, 0, 'out-of-range NPC (> 10m) must not wave');

    // Repeated emote from another direction during reactCooldown must not snap reactYaw
    const oppositeX = target.x + 4.0;
    const oppositeNorth = target.north - 3.0;
    sys.reactToEmote('cheer', oppositeX, oppositeNorth, target.floor);
    assert.ok(
      Math.abs(angleDiff(target.reactYaw, expectedYaw)) < 1e-6,
      'reactCooldown must prevent repeated emotes from snapping reactYaw',
    );

    // dt === 0 freezes reactTimer, reactCooldown, yaw, headYaw, and headPitch
    const frozenReactT = target.reactTimer;
    const frozenCooldown = target.reactCooldown;
    const frozenYaw = target.yaw;
    const frozenHeadYaw = target.headYaw;
    const frozenHeadPitch = target.headPitch;
    sys.update(0.1, 0, camera, 1440, 900);
    assert.equal(target.reactTimer, frozenReactT, 'dt === 0 must freeze reactTimer');
    assert.equal(target.reactCooldown, frozenCooldown, 'dt === 0 must freeze reactCooldown');
    assert.equal(target.yaw, frozenYaw, 'dt === 0 must freeze yaw');
    assert.equal(target.headYaw, frozenHeadYaw, 'dt === 0 must freeze headYaw');
    assert.equal(target.headPitch, frozenHeadPitch, 'dt === 0 must freeze headPitch');

    // Stepping with dt > 0 turns stationary NPC smoothly toward reactYaw
    const initialErr = Math.abs(angleDiff(expectedYaw, target.yaw));
    let t = 0.1;
    for (let f = 0; f < 20; f++) {
      t += 0.05;
      sys.update(t, 0.05, camera, 1440, 900);
    }
    const turnedErr = Math.abs(angleDiff(expectedYaw, target.yaw));
    assert.ok(
      turnedErr < initialErr * 0.35,
      `expected NPC yaw to turn toward emoting player (${initialErr.toFixed(2)} -> ${turnedErr.toFixed(2)})`,
    );

    // Once reactCooldown expires, another emote is accepted
    for (let f = 0; f < 50; f++) {
      t += 0.1;
      sys.update(t, 0.1, camera, 1440, 900);
    }
    assert.equal(target.reactTimer, 0, 'reactTimer must decay to 0');
    assert.equal(target.reactCooldown, 0, 'reactCooldown must decay to 0');
    sys.reactToEmote('heart', oppositeX, oppositeNorth, target.floor);
    const expectedOppYaw = -Math.atan2(oppositeX - target.x, oppositeNorth - target.north);
    assert.ok(
      Math.abs(angleDiff(target.reactYaw, expectedOppYaw)) < 1e-6,
      'after reactCooldown expires, NPC must accept new emote direction',
    );
    assert.equal(navCalls, 0, 'reaction hooks must perform 0 nav queries while !isIndexed()');
  });
});

test('reactToCelebration pitches nearby NPCs within 18m upward, triggers phrasePulse, and boosts musician sparkPulseLevel', () => {
  withMockDom(({ namesContainer }) => {
    const scene = new THREE.Scene();
    const sys = createNpcSystem(scene, namesContainer, { isIndexed: () => false });
    const uSize = sys.musicSparks.material.uniforms.uSize;

    const agents = sys.getAgents();
    const musician = agents.find((a) => a.isMusical && !a.isMoving);
    assert.ok(musician, 'expected a stationary musical NPC');
    const farNpc = agents.find((a) => Math.hypot(a.x - musician.x, a.north - musician.north) > 30);
    assert.ok(farNpc, 'expected a distant NPC > 30m away');

    const camera = new THREE.PerspectiveCamera(50, 16 / 9, 0.1, 1400);
    camera.position.set(musician.x, musician.floor + 1.6, -musician.north + 5);
    camera.lookAt(musician.x, musician.floor + 1.2, -musician.north);
    camera.updateMatrixWorld();

    // Warm up baseline spark size
    sys.update(0, 0, camera, 1440, 900);
    const baseSparkSize = uSize.value;

    const reacted = sys.reactToCelebration(
      'concert_finale',
      musician.x + 6,
      musician.north + 8,
      musician.floor,
    );
    assert.ok(reacted >= 1, 'expected nearby musician to react to concert_finale');
    assert.ok(musician.reactPitch > 0.3, `expected upward reactPitch, got ${musician.reactPitch}`);
    assert.ok(
      musician.phrasePulse >= 0.8,
      `expected strong phrasePulse, got ${musician.phrasePulse}`,
    );
    assert.equal(farNpc.reactTimer, 0, 'NPC > 18m away must not react to celebration');

    // Update frames: localized uGroupPulse boosts during the burst and headPitch rises above 0
    const uGroupPulse = sys.musicSparks.material.uniforms.uGroupPulse.value;
    let t = 0;
    let peakGroupPulse = 0;
    for (let f = 0; f < 10; f++) {
      t += 0.05;
      sys.update(t, 0.05, camera, 1440, 900);
      if (uGroupPulse[musician.sparkGroup] > peakGroupPulse) {
        peakGroupPulse = uGroupPulse[musician.sparkGroup];
      }
    }
    assert.ok(
      musician.headPitch > 0.2,
      `expected celebration to pitch nearby NPC head upward, got headPitch=${musician.headPitch}`,
    );
    assert.ok(
      peakGroupPulse > 0.5,
      `expected musician sparkPulse to boost uGroupPulse[${musician.sparkGroup}] (got ${peakGroupPulse})`,
    );
    assert.equal(uSize.value, baseSparkSize, 'global uSize must remain constant');
  });
});

test('reactToTransitArrival triggers platform NPCs within 20m and talkTimer keeps highest priority over all reaction hooks', () => {
  withMockDom(({ namesContainer }) => {
    const scene = new THREE.Scene();
    const sys = createNpcSystem(scene, namesContainer, { isIndexed: () => false });
    const agents = sys.getAgents();

    // Estación Central trolley platform: [114.5, 122, 2.7] (has npc-conductor & npc-station-violinist within 20m)
    const conductor = agents.find((a) => a.def.id === 'npc-conductor');
    const farNpc = agents.find((a) => Math.hypot(a.x - 114.5, a.north - 122) > 40);
    assert.ok(conductor && farNpc, 'expected npc-conductor and a distant NPC');

    const camera = new THREE.PerspectiveCamera(50, 16 / 9, 0.1, 1400);
    camera.position.set(conductor.x, conductor.floor + 1.6, -conductor.north + 5);
    camera.lookAt(conductor.x, conductor.floor + 1.2, -conductor.north);
    camera.updateMatrixWorld();

    const arrivedCount = sys.reactToTransitArrival('trolley', 114.5, 122, 2.7);
    assert.ok(arrivedCount >= 1, 'expected platform NPCs to react to trolley arrival');
    assert.ok(conductor.reactTimer > 0, 'expected npc-conductor to react to trolley arrival');
    assert.ok(conductor.waveTimer > 0, 'expected npc-conductor to wave at arriving trolley');
    assert.equal(farNpc.reactTimer, 0, 'distant NPC must not react to trolley arrival');

    // Starting talk() clears active reaction and gives talkTimer highest priority
    const talkX = conductor.x - 2.0;
    const talkNorth = conductor.north - 2.0;
    const talkYaw = -Math.atan2(talkX - conductor.x, talkNorth - conductor.north);
    sys.talk(conductor, talkX, talkNorth);
    assert.equal(conductor.reactTimer, 0, 'talk() must clear active reactTimer');
    assert.ok(conductor.talkTimer > 0, 'talk() must set talkTimer > 0');

    // Clear cooldown so only talkTimer protects the agent
    conductor.reactCooldown = 0;
    const prevWave = conductor.waveTimer;
    const prevPulse = conductor.phrasePulse;

    sys.reactToEmote('cheer', conductor.x + 2, conductor.north + 2, conductor.floor);
    sys.reactToCelebration('concert_finale', conductor.x + 2, conductor.north + 2, conductor.floor);
    sys.reactToTransitArrival('cablecar', conductor.x + 2, conductor.north + 2, conductor.floor);

    assert.equal(conductor.reactTimer, 0, 'talking NPC must ignore all external reaction hooks');
    assert.equal(
      conductor.waveTimer,
      prevWave,
      'talking NPC waveTimer must not be altered by hooks',
    );
    assert.equal(
      conductor.phrasePulse,
      prevPulse,
      'talking NPC phrasePulse must not be altered by hooks',
    );
    assert.ok(
      Math.abs(angleDiff(conductor.tY, talkYaw)) < 1e-6,
      'talking NPC must keep facing the talking player',
    );

    // Step update while talking: yaw remains aligned with talkYaw
    sys.update(0.1, 0.05, camera, 1440, 900);
    assert.ok(
      Math.abs(angleDiff(conductor.yaw, talkYaw)) < 1e-3,
      'talking NPC must keep facing talking player during update',
    );

    // Once talkTimer reaches 0, reactions work again
    conductor.talkTimer = 0;
    conductor.reactCooldown = 0;
    sys.reactToTransitArrival('cablecar', conductor.x + 4, conductor.north + 4, conductor.floor);
    assert.ok(
      conductor.reactTimer > 0,
      'NPC must accept reaction hooks again once talkTimer reaches 0',
    );
  });
});

test('social reaction hooks handle non-finite coordinates, zero-distance yaw/pitch fallbacks, and transit sparkPulseLevel scaling', () => {
  withMockDom(({ namesContainer }) => {
    const scene = new THREE.Scene();
    const sys = createNpcSystem(scene, namesContainer, { isIndexed: () => false });
    const agents = sys.getAgents();
    const target = agents.find((a) => !a.isMoving);
    const musician = agents.find((a) => a.isMusical && !a.isMoving);
    assert.ok(target && musician, 'expected stationary and musical NPCs');

    // Non-finite coordinates must return 0 without mutating any agent
    assert.equal(sys.reactToEmote('wave', Number.NaN, target.north, target.floor), 0);
    assert.equal(
      sys.reactToCelebration('concert_finale', target.x, Number.POSITIVE_INFINITY, target.floor),
      0,
    );
    assert.equal(sys.reactToTransitArrival('trolley', target.x, target.north, undefined), 0);
    assert.equal(target.reactTimer, 0, 'non-finite coordinates must not set reactTimer');
    assert.equal(target.reactCooldown, 0, 'non-finite coordinates must not set reactCooldown');
    assert.equal(target.waveTimer, 0, 'non-finite coordinates must not set waveTimer');
    assert.equal(target.phrasePulse, 0, 'non-finite coordinates must not set phrasePulse');

    // Zero-distance (dSq <= 1e-6) preserves agent yaw and uses close-range emote pitch (0.06 + pitchBonus)
    target.yaw = 1.234;
    const cheerCount = sys.reactToEmote('cheer', target.x, target.north, target.floor);
    assert.ok(cheerCount >= 1, 'expected zero-distance cheer emote to react');
    assert.equal(target.reactYaw, 1.234, 'zero-distance reaction must preserve agent yaw');
    assert.ok(
      Math.abs(target.reactPitch - 0.14) < 1e-9,
      `expected zero-distance cheer reactPitch to be 0.06 + 0.08 = 0.14, got ${target.reactPitch}`,
    );

    // Zero-distance wave emote uses 0.06 + 0
    target.reactCooldown = 0;
    target.yaw = -0.75;
    sys.reactToEmote('wave', target.x, target.north, target.floor);
    assert.equal(target.reactYaw, -0.75, 'zero-distance wave reaction must preserve agent yaw');
    assert.ok(
      Math.abs(target.reactPitch - 0.06) < 1e-9,
      `expected zero-distance wave reactPitch to be 0.06, got ${target.reactPitch}`,
    );

    // Musical sparkPulseLevel scaling: transit arrival scales pulse by 0.8 (0.65 * 0.8 = 0.52) vs wave emote (0.65)
    const camera = new THREE.PerspectiveCamera(50, 16 / 9, 0.1, 1400);
    camera.position.set(musician.x, musician.floor + 1.6, -musician.north + 5);
    camera.lookAt(musician.x, musician.floor + 1.2, -musician.north);
    camera.updateMatrixWorld();

    const sceneTransit = new THREE.Scene();
    const sysTransit = createNpcSystem(sceneTransit, namesContainer, { isIndexed: () => false });
    const transitMusician = sysTransit.getAgents().find((a) => a.def.id === musician.def.id);
    const transitPulses = sysTransit.musicSparks.material.uniforms.uGroupPulse.value;
    sysTransit.update(0, 0, camera, 1440, 900);
    sysTransit.reactToTransitArrival(
      'trolley',
      transitMusician.x,
      transitMusician.north,
      transitMusician.floor,
    );
    // Clear agent phrasePulse so update(0, 0, ...) exposes sparkPulse directly via uGroupPulse
    for (const a of sysTransit.getAgents()) a.phrasePulse = 0;
    sysTransit.update(0, 0, camera, 1440, 900);
    const transitSparkLevel = transitPulses[transitMusician.sparkGroup];

    const sceneWave = new THREE.Scene();
    const sysWave = createNpcSystem(sceneWave, namesContainer, { isIndexed: () => false });
    const waveMusician = sysWave.getAgents().find((a) => a.def.id === musician.def.id);
    const wavePulses = sysWave.musicSparks.material.uniforms.uGroupPulse.value;
    sysWave.update(0, 0, camera, 1440, 900);
    sysWave.reactToEmote('wave', waveMusician.x, waveMusician.north, waveMusician.floor);
    for (const a of sysWave.getAgents()) a.phrasePulse = 0;
    sysWave.update(0, 0, camera, 1440, 900);
    const waveSparkLevel = wavePulses[waveMusician.sparkGroup];

    assert.ok(
      Math.abs(transitSparkLevel - 0.65 * 0.8) < 1e-6,
      `expected transit sparkPulseLevel to equal 0.65 * 0.8 = 0.52, got ${transitSparkLevel}`,
    );
    assert.ok(
      Math.abs(waveSparkLevel - 0.65) < 1e-6,
      `expected wave sparkPulseLevel to equal 0.65, got ${waveSparkLevel}`,
    );
  });
});

test('src/world.js and src/hud-session.js forward emotes, celebrations, and transit arrivals to npcSystem lazily', async () => {
  const { readFile } = await import('node:fs/promises');
  const [worldSrc, hudSrc] = await Promise.all([
    readFile(new URL('../src/world.js', import.meta.url), 'utf8'),
    readFile(new URL('../src/hud-session.js', import.meta.url), 'utf8'),
  ]);

  assert.match(
    worldSrc,
    /npcSystem\?\.reactToEmote\?\.\(emote,\s*origin\.x,\s*origin\.north,\s*origin\.floor\)/,
    'src/world.js must lazily forward emotes to npcSystem?.reactToEmote',
  );
  assert.match(
    worldSrc,
    /npcSystem\?\.reactToCelebration\?\.\(kind,\s*x,\s*north,\s*floor\)/,
    'src/world.js must lazily forward celebrations to npcSystem?.reactToCelebration',
  );
  assert.match(
    worldSrc,
    /npcSystem\?\.reactToTransitArrival\?\.\('trolley',\s*platform\[0\],\s*platform\[1\],\s*platform\[2\]\)/,
    'src/world.js must lazily forward trolley arrivals to npcSystem?.reactToTransitArrival',
  );
  assert.match(
    worldSrc,
    /npcSystem\?\.reactToTransitArrival\?\.\('cablecar',\s*platform\[0\],\s*platform\[1\],\s*platform\[2\]\)/,
    'src/world.js must lazily forward cablecar arrivals to npcSystem?.reactToTransitArrival',
  );
  assert.match(
    hudSrc,
    /world\.triggerLocalEmote\(packet\.emote,\s*self\)/,
    'src/hud-session.js must forward self coordinates on local emote',
  );
  assert.match(
    hudSrc,
    /world\.triggerEmote\(packet\.id,\s*packet\.emote,\s*others\.get\(packet\.id\)\)/,
    'src/hud-session.js must forward remote peer coordinates on remote emote',
  );
});

test('shared social waypoints in shared/district.json give >50% peer-greeting reachability including expansion NPCs', () => {
  const expansionIds = new Set([
    'npc-acantilado-host',
    'npc-estacion-host',
    'npc-mirador-w-host',
    'npc-lower-musician',
    'npc-arco-w',
    'npc-arco-e',
    'npc-linternas',
    'npc-reloj',
    'npc-alebrijes',
    'npc-panteon',
    'npc-flores',
    'npc-ocaso',
    'npc-casa-plaza',
    'npc-casa-belfry',
    'npc-casa-balcony',
    'npc-casa-arco-w',
  ]);

  const ptSegDist = (p, a, b) => {
    const dx = b[0] - a[0];
    const dn = b[1] - a[1];
    const lenSq = dx * dx + dn * dn;
    let t = lenSq > 1e-12 ? ((p[0] - a[0]) * dx + (p[1] - a[1]) * dn) / lenSq : 0;
    t = Math.max(0, Math.min(1, t));
    return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dn));
  };

  const segSegDist2D = (p0, p1, q0, q1) => {
    const rx = p1[0] - p0[0];
    const rn = p1[1] - p0[1];
    const sx = q1[0] - q0[0];
    const sn = q1[1] - q0[1];
    const rxs = rx * sn - rn * sx;
    const qpx = q0[0] - p0[0];
    const qpn = q0[1] - p0[1];
    if (Math.abs(rxs) > 1e-12) {
      const t = (qpx * sn - qpn * sx) / rxs;
      const u = (qpx * rn - qpn * rx) / rxs;
      if (t >= 0 && t <= 1 && u >= 0 && u <= 1) return 0;
    }
    return Math.min(
      ptSegDist(p0, q0, q1),
      ptSegDist(p1, q0, q1),
      ptSegDist(q0, p0, p1),
      ptSegDist(q1, p0, p1),
    );
  };

  const npcSegments = (def) => {
    if (def.path.length < 2 || def.speed <= 0.05) return [[def.path[0], def.path[0]]];
    const segs = [];
    for (let i = 0; i < def.path.length; i += 1) {
      segs.push([def.path[i], def.path[(i + 1) % def.path.length]]);
    }
    return segs;
  };

  const minSameFloorDist = (a, b, floorTol = 0.8) => {
    let best = Number.POSITIVE_INFINITY;
    for (const [a0, a1] of npcSegments(a)) {
      for (const [b0, b1] of npcSegments(b)) {
        const minFa = Math.min(a0[2], a1[2]);
        const maxFa = Math.max(a0[2], a1[2]);
        const minFb = Math.min(b0[2], b1[2]);
        const maxFb = Math.max(b0[2], b1[2]);
        if (minFa - maxFb > floorTol || minFb - maxFa > floorTol) continue;
        if (Math.abs(a0[2] - a1[2]) < 1e-4 && Math.abs(b0[2] - b1[2]) < 1e-4) {
          best = Math.min(best, segSegDist2D(a0, a1, b0, b1));
        } else {
          for (let i = 0; i <= 20; i += 1) {
            const ta = i / 20;
            const pa = [
              a0[0] + (a1[0] - a0[0]) * ta,
              a0[1] + (a1[1] - a0[1]) * ta,
              a0[2] + (a1[2] - a0[2]) * ta,
            ];
            for (let j = 0; j <= 20; j += 1) {
              const tb = j / 20;
              const pb = [
                b0[0] + (b1[0] - b0[0]) * tb,
                b0[1] + (b1[1] - b0[1]) * tb,
                b0[2] + (b1[2] - b0[2]) * tb,
              ];
              if (Math.abs(pa[2] - pb[2]) <= floorTol) {
                best = Math.min(best, Math.hypot(pa[0] - pb[0], pa[1] - pb[1]));
              }
            }
          }
        }
      }
    }
    return best;
  };

  const isMovingDef = (def) => def.path.length >= 2 && def.speed > 0.05;
  const reached = new Set();
  const reachedExpansion = new Set();
  for (let i = 0; i < district.npcs.length; i += 1) {
    for (let j = i + 1; j < district.npcs.length; j += 1) {
      const a = district.npcs[i];
      const b = district.npcs[j];
      if (!isMovingDef(a) && !isMovingDef(b)) continue;
      if (minSameFloorDist(a, b) <= 3.2) {
        reached.add(a.id);
        reached.add(b.id);
        if (expansionIds.has(a.id)) reachedExpansion.add(a.id);
        if (expansionIds.has(b.id)) reachedExpansion.add(b.id);
      }
    }
  }

  assert.ok(
    reached.size > district.npcs.length / 2,
    `expected >50% peer-greeting reachability (>${Math.floor(district.npcs.length / 2)} of ${district.npcs.length}), got ${reached.size}/${district.npcs.length}`,
  );
  assert.ok(
    reachedExpansion.size >= 3,
    `expected multiple expansion NPCs from 8b969dd in peer-greeting reachability, got ${reachedExpansion.size} (${[...reachedExpansion].join(', ')})`,
  );
});

test('moving NPCs pause patrol and rotate body yaw toward reactYaw during reactToEmote, reactToCelebration, and reactToTransitArrival', () => {
  withMockDom(({ namesContainer }) => {
    const scene = new THREE.Scene();
    const sys = createNpcSystem(scene, namesContainer, { isIndexed: () => false });
    const agents = sys.getAgents();
    const mover = agents.find((a) => a.isMoving && a.def.id === 'npc-conductor');
    assert.ok(mover, 'expected moving npc-conductor');

    const camera = new THREE.PerspectiveCamera(50, 16 / 9, 0.1, 1400);
    camera.position.set(mover.x, mover.floor + 1.6, -mover.north + 6);
    camera.lookAt(mover.x, mover.floor + 1.1, -mover.north);
    camera.updateMatrixWorld();

    // Advance mid-segment
    let t = 0.2;
    sys.update(t, 0.2, camera, 1440, 900);

    const scenarios = [
      {
        label: 'reactToEmote',
        trigger: (x, n, f) => sys.reactToEmote('🎉', x, n, f),
      },
      {
        label: 'reactToCelebration',
        trigger: (x, n, f) => sys.reactToCelebration('concert_finale', x, n, f),
      },
      {
        label: 'reactToTransitArrival',
        trigger: (x, n, f) => sys.reactToTransitArrival('trolley', x, n, f),
      },
    ];

    for (const scenario of scenarios) {
      mover.talkTimer = 0;
      mover.greetTimer = 0;
      mover.greetCooldown = 20;
      mover.reactTimer = 0;
      mover.reactCooldown = 0;
      mover.dwellTimer = 0;

      const xBefore = mover.x;
      const nBefore = mover.north;
      const targetX = mover.x + 3.0;
      const targetNorth = mover.north - 2.0;
      const expectedYaw = -Math.atan2(targetX - mover.x, targetNorth - mover.north);
      mover.yaw = expectedYaw + Math.PI / 2;

      const count = scenario.trigger(targetX, targetNorth, mover.floor);
      assert.ok(count >= 1, `${scenario.label} must trigger moving NPC`);
      assert.ok(mover.reactTimer > 0, `${scenario.label} must set reactTimer > 0`);

      const initialYawErr = Math.abs(angleDiff(expectedYaw, mover.yaw));

      // dt === 0 freezes reactTimer, yaw, headYaw, headPitch, and position
      const frozenTimer = mover.reactTimer;
      const frozenYaw = mover.yaw;
      sys.update(t, 0, camera, 1440, 900);
      assert.equal(mover.reactTimer, frozenTimer, `${scenario.label}: dt=0 must freeze reactTimer`);
      assert.equal(mover.yaw, frozenYaw, `${scenario.label}: dt=0 must freeze yaw`);
      assert.equal(mover.x, xBefore, `${scenario.label}: dt=0 must freeze x`);
      assert.equal(mover.north, nBefore, `${scenario.label}: dt=0 must freeze north`);

      // Stepping while reactTimer > 0 holds (x, north) and turns body yaw toward reactYaw
      const dt = 0.05;
      for (let f = 0; f < 15; f += 1) {
        t += dt;
        sys.update(t, dt, camera, 1440, 900);
        assert.equal(mover.x, xBefore, `${scenario.label} must pause moving NPC x`);
        assert.equal(mover.north, nBefore, `${scenario.label} must pause moving NPC north`);
      }
      const turnedErr = Math.abs(angleDiff(expectedYaw, mover.yaw));
      assert.ok(
        turnedErr < initialYawErr * 0.4,
        `${scenario.label} must turn moving NPC body yaw toward reactYaw (${initialYawErr.toFixed(2)} -> ${turnedErr.toFixed(2)})`,
      );

      // Once reactTimer expires, moving NPC resumes walking
      while (mover.reactTimer > 0) {
        t += 0.1;
        sys.update(t, 0.1, camera, 1440, 900);
      }
      for (let f = 0; f < 6; f += 1) {
        t += 0.1;
        sys.update(t, 0.1, camera, 1440, 900);
      }
      assert.ok(
        Math.hypot(mover.x - xBefore, mover.north - nBefore) > 0.15,
        `${scenario.label}: moving NPC must resume patrol after reactTimer expires`,
      );
    }
  });
});

test('every CHAT_REACTION_EMOJIS entry triggers its mapped reactToEmote profile while legacy keys remain supported', () => {
  withMockDom(({ namesContainer }) => {
    const scene = new THREE.Scene();
    const sys = createNpcSystem(scene, namesContainer, { isIndexed: () => false });
    const agents = sys.getAgents();
    const musician = agents.find((a) => a.isMusical && !a.isMoving);
    assert.ok(musician, 'expected a stationary musical NPC');

    const camera = new THREE.PerspectiveCamera(50, 16 / 9, 0.1, 1400);
    camera.position.set(musician.x, musician.floor + 1.6, -musician.north + 5);
    camera.lookAt(musician.x, musician.floor + 1.2, -musician.north);
    camera.updateMatrixWorld();

    const fallback = { duration: 1.8, wave: 1.6, pulse: 0.6, sparkPulse: 0.6, pitchBonus: 0 };

    for (const { emoji } of CHAT_REACTION_EMOJIS) {
      const profile = NPC_EMOJI_REACTION_PROFILES[emoji];
      assert.ok(profile, `expected NPC reaction profile for ${emoji}`);
      assert.ok(
        profile.duration !== fallback.duration ||
          profile.wave !== fallback.wave ||
          profile.pulse !== fallback.pulse ||
          profile.sparkPulse !== fallback.sparkPulse ||
          profile.pitchBonus !== fallback.pitchBonus,
        `profile for ${emoji} must differ from generic fallback`,
      );

      // Reset agent timers before probing each emoji
      musician.reactTimer = 0;
      musician.reactCooldown = 0;
      musician.waveTimer = 0;
      musician.phrasePulse = 0;
      musician.talkTimer = 0;

      const reacted = sys.reactToEmote(emoji, musician.x, musician.north, musician.floor);
      assert.ok(reacted >= 1, `expected ${emoji} to trigger nearby NPC`);
      assert.equal(
        musician.reactTimer,
        profile.duration,
        `expected ${emoji} reactTimer=${profile.duration}, got ${musician.reactTimer}`,
      );
      assert.equal(
        musician.waveTimer,
        profile.wave,
        `expected ${emoji} waveTimer=${profile.wave}, got ${musician.waveTimer}`,
      );
      assert.equal(
        musician.phrasePulse,
        profile.pulse,
        `expected ${emoji} phrasePulse=${profile.pulse}, got ${musician.phrasePulse}`,
      );
      assert.ok(
        Math.abs(musician.reactPitch - (0.06 + profile.pitchBonus)) < 1e-9,
        `expected ${emoji} reactPitch=${0.06 + profile.pitchBonus}, got ${musician.reactPitch}`,
      );
    }

    // Musical and festive emojis (🎸, 🎉, 🔥) produce extra sparkle emphasis over wave (👋)
    const measureSparkLevel = (emote) => {
      const s = new THREE.Scene();
      const testSys = createNpcSystem(s, namesContainer, { isIndexed: () => false });
      const m = testSys.getAgents().find((a) => a.def.id === musician.def.id);
      const uGroupPulse = testSys.musicSparks.material.uniforms.uGroupPulse.value;
      testSys.update(0, 0, camera, 1440, 900);
      testSys.reactToEmote(emote, m.x, m.north, m.floor);
      for (const a of testSys.getAgents()) a.phrasePulse = 0;
      testSys.update(0, 0, camera, 1440, 900);
      return uGroupPulse[m.sparkGroup];
    };

    const waveSpark = measureSparkLevel('👋');
    for (const festive of ['🎸', '🎉', '🔥']) {
      const spark = measureSparkLevel(festive);
      assert.ok(
        spark > waveSpark + 0.3,
        `expected festive/musical ${festive} sparkPulseLevel (${spark.toFixed(2)}) > wave (${waveSpark.toFixed(2)})`,
      );
    }

    // Legacy string keys remain supported
    for (const [legacy, expected] of [
      ['wave', { duration: 2.0, wave: 1.8, pulse: 0.65, pitchBonus: 0 }],
      ['cheer', { duration: 2.4, wave: 2.2, pulse: 0.85, pitchBonus: 0.08 }],
      ['clap', { duration: 2.0, wave: 1.6, pulse: 0.75, pitchBonus: 0 }],
      ['heart', { duration: 2.2, wave: 1.7, pulse: 0.8, pitchBonus: 0 }],
    ]) {
      musician.reactTimer = 0;
      musician.reactCooldown = 0;
      musician.waveTimer = 0;
      musician.phrasePulse = 0;
      sys.reactToEmote(legacy, musician.x, musician.north, musician.floor);
      assert.equal(musician.reactTimer, expected.duration, `legacy ${legacy} duration`);
      assert.equal(musician.waveTimer, expected.wave, `legacy ${legacy} wave`);
      assert.equal(musician.phrasePulse, expected.pulse, `legacy ${legacy} pulse`);
      assert.ok(Math.abs(musician.reactPitch - (0.06 + expected.pitchBonus)) < 1e-9);
    }
  });
});

test('all five instrument props preserve right-arm instrument poses during non-talk waveTimer > 0 ticks', () => {
  withMockDom(({ namesContainer }) => {
    const scene = new THREE.Scene();
    const sys = createNpcSystem(scene, namesContainer, { isIndexed: () => false });
    const batches = [];
    scene.traverse((obj) => {
      if (obj.isInstancedMesh) batches.push(obj);
    });

    const agents = sys.getAgents();
    const extractRightArmEuler = (agent) => {
      const piece = agent.pieces.find((p) => p.slot === 4);
      assert.ok(piece, `expected right arm piece on ${agent.def.id}`);
      const batch = batches[piece.bucketIndex];
      const invPiece = piece.localMatrix.clone().invert();
      const moving =
        agent.isMoving &&
        agent.talkTimer <= 0 &&
        agent.greetTimer <= 0 &&
        agent.reactTimer <= 0 &&
        agent.dwellTimer <= 0;
      const rPhase = agent.isMusical ? agent.rhythmPhase : agent.stride;
      const bodyY =
        Math.abs(Math.sin(moving ? agent.stride : rPhase)) *
          (moving ? 0.032 : agent.isMusical ? 0.02 : 0.012) +
        agent.phrasePulse * 0.024;
      const bodyMat = new THREE.Matrix4().makeRotationY(agent.yaw);
      bodyMat.setPosition(agent.x, agent.floor + bodyY, -agent.north);
      const invBody = bodyMat.clone().invert();

      const instMat = new THREE.Matrix4();
      const slotMat = new THREE.Matrix4();
      const localMat = new THREE.Matrix4();
      const pos = new THREE.Vector3();
      const euler = new THREE.Euler(0, 0, 0, 'XYZ');
      const expectedPos = new THREE.Vector3(0.23, 1.22, 0);
      for (let k = 0; k < batch.count; k += 1) {
        batch.getMatrixAt(k, instMat);
        slotMat.multiplyMatrices(instMat, invPiece);
        localMat.multiplyMatrices(invBody, slotMat);
        pos.setFromMatrixPosition(localMat);
        if (pos.distanceTo(expectedPos) < 1e-3) {
          euler.setFromRotationMatrix(localMat, 'XYZ');
          return euler;
        }
      }
      assert.fail(`could not locate right arm matrix for ${agent.def.id}`);
    };

    for (const prop of ['guitar', 'violin', 'trumpet', 'accordion', 'maracas']) {
      const npc = agents.find((a) => a.def.prop === prop);
      assert.ok(npc, `expected NPC with prop=${prop}`);

      npc.talkTimer = 0;
      npc.greetTimer = 0;
      npc.greetCooldown = 20;
      npc.reactTimer = 0;
      npc.reactCooldown = 0;
      npc.dwellTimer = 0;
      npc.rhythmPhase = 0.5;

      const camera = new THREE.PerspectiveCamera(45, 16 / 9, 0.1, 1400);
      camera.position.set(npc.x, npc.floor + 1.5, -npc.north + 4.0);
      camera.lookAt(npc.x, npc.floor + 1.1, -npc.north);
      camera.updateMatrixWorld();

      // Trigger non-talk social reaction with waveTimer > 0
      sys.reactToEmote('🎉', npc.x + 2.0, npc.north + 2.0, npc.floor);
      assert.equal(npc.talkTimer, 0);
      assert.ok(npc.waveTimer > 0, `expected waveTimer > 0 on ${prop} during 🎉 reaction`);

      sys.update(0.3, 0.05, camera, 1280, 720);
      const rightArm = extractRightArmEuler(npc);
      // Wave override would have set armRx around +2.35 (+/- 0.35); instrument poses stay in [0.5, 1.8]
      assert.ok(
        rightArm.x > 0.5 && rightArm.x < 1.8,
        `non-talk waveTimer > 0 must preserve ${prop} right-arm instrument pose (not wave +2.35), got rx=${rightArm.x}`,
      );
    }
  });
});

test('getAgentById returns live NPC agent reference in O(1) and null for unknown ids', () => {
  withMockDom(({ namesContainer }) => {
    const scene = new THREE.Scene();
    const sys = createNpcSystem(scene, namesContainer);
    const agents = sys.getAgents();
    assert.ok(agents.length > 0);
    for (const agent of agents) {
      assert.equal(sys.getAgentById(agent.id), agent);
    }
    assert.equal(sys.getAgentById('npc-does-not-exist'), null);
    assert.equal(sys.getAgentById(null), null);
  });
});

test('reduced-motion ticks (ambientDt === 0, interactionDt > 0) decay talk/wave timers, hold steady wave pose, return head to neutral, and keep patrol frozen', () => {
  withMockDom(({ namesContainer }) => {
    const scene = new THREE.Scene();
    const sys = createNpcSystem(scene, namesContainer, { isIndexed: () => false });
    const posAttr = sys.musicSparks.geometry.attributes.position;
    const batches = [];
    scene.traverse((obj) => {
      if (obj.isInstancedMesh) batches.push(obj);
    });
    assert.ok(batches.length > 0 && batches.length <= 28, 'expected <= 28 InstancedMeshes');

    const mover = sys.getAgents().find((a) => a.isMoving && !a.hasInstrument);
    assert.ok(mover, 'expected a moving non-instrument NPC');

    const camera = new THREE.PerspectiveCamera(50, 16 / 9, 0.1, 1400);
    camera.position.set(mover.x, mover.floor + 2, -mover.north + 6);
    camera.lookAt(mover.x, mover.floor + 1, -mover.north);
    camera.updateMatrixWorld();

    const extractArmRx = (agent, side) => {
      const slot = side < 0 ? 3 : 4;
      const piece = agent.pieces.find((p) => p.slot === slot);
      assert.ok(piece, `expected arm slot ${slot} piece for ${agent.id}`);
      const batch = batches[piece.bucketIndex];
      const invPiece = piece.localMatrix.clone().invert();
      const moving =
        agent.isMoving &&
        agent.talkTimer <= 0 &&
        agent.greetTimer <= 0 &&
        agent.reactTimer <= 0 &&
        agent.dwellTimer <= 0;
      const rPhase = agent.isMusical ? agent.rhythmPhase : agent.stride;
      const bodyY =
        Math.abs(Math.sin(moving ? agent.stride : rPhase)) *
          (moving ? 0.032 : agent.isMusical ? 0.02 : 0.012) +
        agent.phrasePulse * 0.024;
      const bodyMat = new THREE.Matrix4().makeRotationY(agent.yaw);
      bodyMat.setPosition(agent.x, agent.floor + bodyY, -agent.north);
      const invBody = bodyMat.clone().invert();
      const instMat = new THREE.Matrix4();
      const slotMat = new THREE.Matrix4();
      const localMat = new THREE.Matrix4();
      const pos = new THREE.Vector3();
      const euler = new THREE.Euler(0, 0, 0, 'XYZ');
      const expectedPos = new THREE.Vector3(side * 0.23, 1.22, 0);
      for (let k = 0; k < batch.count; k += 1) {
        batch.getMatrixAt(k, instMat);
        slotMat.multiplyMatrices(instMat, invPiece);
        localMat.multiplyMatrices(invBody, slotMat);
        pos.setFromMatrixPosition(localMat);
        if (pos.distanceTo(expectedPos) < 1e-3) {
          euler.setFromRotationMatrix(localMat, 'XYZ');
          return euler.x;
        }
      }
      assert.fail(`could not locate arm slot ${slot} matrix for ${agent.id}`);
    };

    // Initial warmup upload
    const ambientTime = 1.23; // Non-zero ambientTime where sin(time * 14) is non-zero
    sys.update(ambientTime, 0, camera, 1440, 900, null, 0);
    const versionAfterWarmup = posAttr.version;

    const xBefore = mover.x;
    const northBefore = mover.north;
    const floorBefore = mover.floor;
    const strideBefore = mover.stride;
    const rhythmBefore = mover.rhythmPhase;

    // Talk to the resident (sets talkTimer = 5.0, waveTimer = 2.6)
    sys.talk(mover, mover.x + 2, mover.north + 1);
    assert.ok(mover.talkTimer > 0 && mover.waveTimer > 0);

    // During active wave under Reduced Motion, the free waving arm holds steady raised pose (+2.35, no sin oscillation)
    const dtReal = 1 / 60;
    sys.update(ambientTime, 0, camera, 1440, 900, null, dtReal);
    const waveArmRx = extractArmRx(mover, mover.waveSide);
    assert.ok(
      Math.abs(waveArmRx - 2.35) < 1e-3,
      `expected steady raised wave armRx=+2.35 under Reduced Motion, got ${waveArmRx}`,
    );
    if (mover.hasArmRProp) {
      const propArmRx = extractArmRx(mover, 1);
      assert.ok(
        propArmRx < 1.5,
        `prop-holding right arm must stay out of overhead wave arc under Reduced Motion, got ${propArmRx}`,
      );
    }

    // After 2.6s (156 frames total), waveTimer reaches 0 while talkTimer is still active
    for (let f = 1; f < 160; f++) {
      sys.update(ambientTime, 0, camera, 1440, 900, null, dtReal);
    }
    assert.equal(mover.waveTimer, 0, 'waveTimer must expire after 2.6s under Reduced Motion');
    assert.ok(mover.talkTimer > 0, 'talkTimer should still be active at ~2.67s');
    const loweredArmRx = extractArmRx(mover, mover.waveSide);
    assert.ok(
      loweredArmRx < 1.0,
      `waving arm must lower after waveTimer expires, got rx=${loweredArmRx}`,
    );

    // Run remaining ticks to 600 frames (10s total)
    for (let f = 160; f < 600; f++) {
      sys.update(ambientTime, 0, camera, 1440, 900, null, dtReal);
    }
    assert.equal(mover.talkTimer, 0, 'talkTimer must reach 0 after 600 Reduced Motion ticks');
    assert.equal(mover.waveTimer, 0, 'waveTimer must remain 0');
    assert.ok(
      Math.abs(mover.headYaw) < 1e-3 && Math.abs(mover.headPitch) < 1e-3,
      `head must return to neutral 0 after talk expires, got yaw=${mover.headYaw} pitch=${mover.headPitch}`,
    );
    assert.equal(mover.x, xBefore, 'Reduced Motion must not change patrol x');
    assert.equal(mover.north, northBefore, 'Reduced Motion must not change patrol north');
    assert.equal(mover.floor, floorBefore, 'Reduced Motion must not change patrol floor');
    assert.equal(mover.stride, strideBefore, 'Reduced Motion must not advance stride');
    assert.equal(mover.rhythmPhase, rhythmBefore, 'Reduced Motion must not advance rhythmPhase');
    assert.equal(
      posAttr.version,
      versionAfterWarmup,
      'Reduced Motion ticks must not upload sparkPosAttr after warmup',
    );
  });
});

test('reduced-motion ticks (ambientDt === 0, interactionDt > 0) turn reacting NPCs toward triggers, unlock repeat reactions, skip peer scans, and decay musicSparks uSize', () => {
  withMockDom(({ namesContainer }) => {
    const scene = new THREE.Scene();
    const sys = createNpcSystem(scene, namesContainer, { isIndexed: () => false });
    const posAttr = sys.musicSparks.geometry.attributes.position;
    const uSize = sys.musicSparks.material.uniforms.uSize;
    const agents = sys.getAgents();

    const stationary = agents.find((a) => !a.isMoving && !a.isMusical);
    const musician = agents.find((a) => a.isMusical && !a.isMoving);
    const mover = agents.find((a) => a.isMoving);
    assert.ok(stationary && musician && mover);

    const camera = new THREE.PerspectiveCamera(50, 16 / 9, 0.1, 1400);
    camera.position.set(stationary.x, stationary.floor + 2, -stationary.north + 6);
    camera.lookAt(stationary.x, stationary.floor + 1, -stationary.north);
    camera.updateMatrixWorld();

    // Warm up initial sparkPosAttr upload
    const ambientTime = 2.5;
    const dtReal = 1 / 60;
    sys.update(ambientTime, 0, camera, 1440, 900, null, 0);
    const versionAfterWarmup = posAttr.version;
    const baseSize = uSize.value;

    // 1. Social reactions (emote, celebration, transit arrival) turn toward reactYaw and accept repeat triggers
    for (const trigger of [
      () => sys.reactToEmote('wave', stationary.x + 3, stationary.north, stationary.floor),
      () =>
        sys.reactToCelebration(
          'confetti_swirl',
          stationary.x,
          stationary.north + 3,
          stationary.floor,
        ),
      () =>
        sys.reactToTransitArrival('trolley', stationary.x - 3, stationary.north, stationary.floor),
    ]) {
      stationary.yaw = 0;
      const reacted = trigger();
      assert.ok(reacted >= 1, 'expected stationary NPC to react');
      assert.ok(stationary.reactTimer > 0 && stationary.reactCooldown > 0);
      const targetYaw = stationary.reactYaw;

      // Turn smoothly toward reactYaw during active reaction
      for (let f = 0; f < 60; f++) {
        sys.update(ambientTime, 0, camera, 1440, 900, null, dtReal);
      }
      const yawDiff = Math.abs(angleDiff(targetYaw, stationary.yaw));
      assert.ok(
        yawDiff < 0.05,
        `expected reacting NPC to face reactYaw (${targetYaw.toFixed(2)}), got ${stationary.yaw.toFixed(2)}`,
      );

      // Finish 600 ticks so reactTimer and reactCooldown clear and head returns to neutral 0
      const yawAtEndOfTurn = stationary.yaw;
      for (let f = 60; f < 600; f++) {
        sys.update(ambientTime, 0, camera, 1440, 900, null, dtReal);
      }
      assert.equal(stationary.reactTimer, 0, 'reactTimer must clear under Reduced Motion');
      assert.equal(stationary.reactCooldown, 0, 'reactCooldown must clear under Reduced Motion');
      assert.ok(
        Math.abs(stationary.headYaw) < 1e-3 && Math.abs(stationary.headPitch) < 1e-3,
        'head must return to neutral 0 after reaction expires',
      );
      // After reaction expires, stationary NPC must NOT resume idle sway under Reduced Motion
      const settledYaw = stationary.yaw;
      for (let f = 0; f < 30; f++) {
        sys.update(ambientTime, 0, camera, 1440, 900, null, dtReal);
      }
      assert.equal(
        stationary.yaw,
        settledYaw,
        'stationary NPC must not idle-sway under Reduced Motion',
      );
      assert.ok(
        Math.abs(angleDiff(yawAtEndOfTurn, settledYaw)) < 0.05,
        'stationary NPC yaw should remain steady after reaction finishes',
      );
    }

    // Repeat emote trigger succeeds after cooldown cleared
    const secondTriggerCount = sys.reactToEmote(
      'cheer',
      stationary.x + 2,
      stationary.north + 2,
      stationary.floor,
    );
    assert.ok(secondTriggerCount >= 1, 'NPC must accept repeat reaction after cooldown expires');

    // 2. Peer-greeting scan must remain gated on ambientDt > 0
    mover.x = stationary.x + 1.0;
    mover.north = stationary.north;
    mover.floor = stationary.floor;
    mover.talkTimer = 0;
    mover.greetTimer = 0;
    mover.greetCooldown = 0;
    mover.reactTimer = 0;
    mover.dwellTimer = 1.5;
    stationary.talkTimer = 0;
    stationary.greetTimer = 0;
    stationary.greetCooldown = 0;
    stationary.reactTimer = 0;
    const dwellBefore = mover.dwellTimer;
    for (let f = 0; f < 30; f++) {
      sys.update(ambientTime, 0, camera, 1440, 900, null, dtReal);
    }
    assert.equal(mover.greetTimer, 0, 'peer-greeting scan must not trigger when ambientDt === 0');
    assert.equal(
      mover.dwellTimer,
      dwellBefore,
      'dwellTimer must not decrement when ambientDt === 0',
    );
    assert.ok(
      Math.abs(mover.headYaw) < 1e-3,
      'dwell head panning must not run when ambientDt === 0',
    );

    // 3. Musical pulsePhrase decays phrasePulse and localized uGroupPulse to 0 with 0 uploads
    const uGroupPulse = sys.musicSparks.material.uniforms.uGroupPulse.value;
    sys.pulsePhrase(musician, 'guitar', 1.0);
    assert.equal(musician.phrasePulse, 1.0);
    sys.update(ambientTime, 0, camera, 1440, 900, null, 0);
    assert.equal(uSize.value, baseSize, 'global uSize must remain at BASE_SPARK_SIZE');
    assert.ok(
      uGroupPulse[musician.sparkGroup] >= 0.99,
      `expected boosted uGroupPulse[${musician.sparkGroup}], got ${uGroupPulse[musician.sparkGroup]}`,
    );

    for (let f = 0; f < 600; f++) {
      sys.update(ambientTime, 0, camera, 1440, 900, null, dtReal);
    }
    assert.equal(musician.phrasePulse, 0, 'phrasePulse must decay to 0 under Reduced Motion');
    assert.equal(
      uGroupPulse[musician.sparkGroup],
      0,
      `uGroupPulse[${musician.sparkGroup}] must decay to 0, got ${uGroupPulse[musician.sparkGroup]}`,
    );
    assert.equal(uSize.value, baseSize, 'uSize must stay at BASE_SPARK_SIZE');
    assert.equal(
      posAttr.version,
      versionAfterWarmup,
      'musicSparks must perform 0 sparkPosAttr uploads during Reduced Motion ticks after warmup',
    );
  });
});

test('all 7 elevated landmarks have at least 1 same-floor resident within |dy| <= 2.5m', () => {
  const elevatedLandmarkIds = [
    'casa-w5-parlor',
    'casa-e5-study',
    'casa-e4-hearth',
    'station-upper-balcony',
    'spot-station-clock-footbridge',
    'station-puerta-sur',
    'station-acantilado-noroeste',
  ];

  for (const spotId of elevatedLandmarkIds) {
    const spot = district.spots.find((s) => s.id === spotId);
    assert.ok(spot, `expected elevated landmark spot ${spotId} in shared/district.json`);

    const sameFloorResidents = district.npcs.filter((npc) =>
      npc.path.some(([x, north, floor]) => {
        const horiz = Math.hypot(x - spot.x, north - spot.north);
        const dy = Math.abs(floor - spot.floor);
        return horiz <= 12 && dy <= 2.5;
      }),
    );

    assert.ok(
      sameFloorResidents.length >= 1,
      `expected >= 1 same-floor resident (|dy| <= 2.5m, horiz <= 12m) at ${spotId}, found 0`,
    );
  }
});

test('clustered musical ensembles expose stable ensembleId and ensembleCentroid while solo and non-musical NPCs leave them null', () => {
  withMockDom(({ namesContainer }) => {
    const sysA = createNpcSystem(new THREE.Scene(), namesContainer, { isIndexed: () => false });
    const sysB = createNpcSystem(new THREE.Scene(), namesContainer, { isIndexed: () => false });

    const agentsA = sysA.getAgents();
    const agentsB = sysB.getAgents();
    const ensembles = new Map();

    for (let i = 0; i < agentsA.length; i++) {
      const a = agentsA[i];
      const b = agentsB[i];
      assert.equal(a.ensembleId, b.ensembleId, `expected stable ensembleId for ${a.id}`);
      if (a.ensembleId !== null) {
        assert.ok(a.isMusical, `non-musical agent ${a.id} must not belong to an ensemble`);
        assert.equal(a.rhythmTempo, ENSEMBLE_TEMPO);
        assert.ok(a.ensembleCentroid && Object.isFrozen(a.ensembleCentroid));
        assert.deepEqual(a.ensembleCentroid, b.ensembleCentroid);
        if (!ensembles.has(a.ensembleId)) ensembles.set(a.ensembleId, []);
        ensembles.get(a.ensembleId).push(a);
      } else {
        assert.equal(a.ensembleCentroid, null, `solo/non-musical ${a.id} must have null centroid`);
        assert.equal(a.rhythmTempo, 0);
      }
    }

    assert.equal(ensembles.size, 6, `expected 6 distinct ensembles, got ${ensembles.size}`);
    for (const [ensembleId, members] of ensembles) {
      assert.ok(members.length >= 2, `ensemble ${ensembleId} must have >= 2 members`);
      const sharedCentroid = members[0].ensembleCentroid;
      let sx = 0;
      let sn = 0;
      let sf = 0;
      for (const m of members) {
        assert.equal(m.ensembleCentroid, sharedCentroid);
        const path = m.def.path;
        let mx = 0;
        let mn = 0;
        let mf = 0;
        for (const pt of path) {
          mx += pt[0];
          mn += pt[1];
          mf += pt[2];
        }
        sx += mx / path.length;
        sn += mn / path.length;
        sf += mf / path.length;
      }
      assert.ok(Math.abs(sharedCentroid.x - sx / members.length) < 1e-9);
      assert.ok(Math.abs(sharedCentroid.north - sn / members.length) < 1e-9);
      assert.ok(Math.abs(sharedCentroid.floor - sf / members.length) < 1e-9);
    }

    const byId = new Map(agentsA.map((a) => [a.id, a]));
    assert.equal(byId.get('npc-lower-stroll-2').ensembleId, null);
    assert.equal(byId.get('npc-plaza-super-musician').ensembleId, null);
  });
});

test('instrument-holding musicians apply steady 0.14 rad headPitch nod under Reduced Motion (dt === 0) without sparkPosAttr uploads', () => {
  withMockDom(({ namesContainer }) => {
    const scene = new THREE.Scene();
    const sys = createNpcSystem(scene, namesContainer, { isIndexed: () => false });
    const musician = sys.getAgents().find((a) => a.hasInstrument);
    assert.ok(musician, 'expected at least one instrument-holding NPC');

    const camera = new THREE.PerspectiveCamera(46, 1440 / 900, 0.085, 1400);
    camera.position.set(musician.x, musician.floor + 1.6, -musician.north + 5);
    camera.lookAt(musician.x, musician.floor + 1.4, -musician.north);
    camera.updateMatrixWorld();

    // Warm up once so initial sparkPos upload is complete
    sys.update(0.016, 1 / 60, camera, 1440, 900);
    const sparkPosAttr = sys.musicSparks.geometry.getAttribute('position');
    const sparkVersionBefore = sparkPosAttr.version;

    const count = sys.reactToEmote('wave', musician.x, musician.north + 2, musician.floor);
    assert.ok(count >= 1, 'expected musician to react to nearby wave emote');
    const expectedTargetPitch = Math.min(0.55, Math.max(-0.35, musician.reactPitch + 0.14));

    // Step with dt === 0 (Reduced Motion) and positive interactionDt so headPitch settles
    for (let f = 0; f < 25; f++) {
      sys.update(1.0 + f * 0.05, 0, camera, 1440, 900, null, 0.05);
    }

    assert.ok(
      Math.abs(musician.headPitch - expectedTargetPitch) < 0.02,
      `expected musician headPitch ~${expectedTargetPitch.toFixed(3)} under Reduced Motion, got ${musician.headPitch.toFixed(3)}`,
    );
    assert.equal(
      sparkPosAttr.version,
      sparkVersionBefore,
      'dt === 0 ticks must not trigger sparkPosAttr GPU uploads',
    );
  });
});

test('NPC reaction badges lazily mount aria-hidden .avatar-reaction pills with 0 steady-frame .hidden writes, steady Reduced Motion offset, peer greeting badge, talk/range clearing, and invalid emote filtering', () => {
  withMockDom((dom) => {
    const baseA = district.npcs.find((n) => n.id === 'npc-cafe-marigold-gtr');
    const baseB = district.npcs.find((n) => n.id === 'npc-customs');
    assert.ok(baseA && baseB);
    const synthDefs = [
      { ...baseA, id: 'synth-station', prop: null, sound: null, path: [[0, 10, 0]], speed: 0 },
      {
        ...baseB,
        id: 'synth-walker',
        path: [
          [1.5, 10, 0],
          [5.5, 10, 0],
        ],
        speed: 1.0,
      },
    ];

    withSyntheticNpcs(synthDefs, () => {
      const scene = new THREE.Scene();
      const sys = createNpcSystem(scene, dom.namesContainer, { isIndexed: () => false });
      const [station, walker] = sys.getAgents();

      const camera = new THREE.PerspectiveCamera(46, 1440 / 900, 0.085, 1400);
      camera.position.set(0, 1.6, -5);
      camera.lookAt(0, 1.6, -10);
      camera.updateMatrixWorld();

      // Initially no reaction pills are created
      assert.equal(station.reactionEl, null);
      assert.equal(walker.reactionEl, null);

      // Empty or unrecognized emote strings must not create blank pills
      sys.reactToEmote('', station.x, station.north, station.floor);
      sys.update(0.1, 0, camera, 1440, 900, null, 0.05);
      assert.equal(station.reactionBadge, '');
      assert.equal(station.reactionEl, null);

      // Reset cooldown and test unrecognized string
      station.reactCooldown = 0;
      station.reactTimer = 0;
      sys.reactToEmote('not-a-real-emote', station.x, station.north, station.floor);
      sys.update(0.2, 0, camera, 1440, 900, null, 0.05);
      assert.equal(station.reactionBadge, '');
      assert.equal(station.reactionEl, null);

      // Valid named emote lazily creates aria-hidden .avatar-reaction pill
      station.reactCooldown = 0;
      station.reactTimer = 0;
      const reacted = sys.reactToEmote('cheer', station.x, station.north, station.floor);
      assert.ok(reacted >= 1);
      sys.update(0.3, 0, camera, 1440, 900, null, 0.05);
      assert.ok(station.reactionEl, 'expected reactionEl to be lazily created');
      assert.equal(station.reactionEl.className, 'avatar-reaction');
      assert.equal(station.reactionEl.getAttribute('aria-hidden'), 'true');
      assert.equal(station.reactionEl.textContent, '🎉');
      assert.equal(station.reactionEl.hidden, false);

      // Reduced Motion (dt === 0) keeps floatOffset === 0 across steady frames with 0 .hidden writes
      const transformAtReduced0 = station.reactionEl.style.transform;
      dom.resetHiddenWrites();
      for (let f = 0; f < 5; f++) {
        sys.update(0.35 + f * 0.05, 0, camera, 1440, 900, null, 0.05);
      }
      assert.equal(
        dom.getHiddenWrites(),
        0,
        'expected 0 redundant .hidden writes while badge remains visible',
      );
      assert.equal(
        station.reactionEl.style.transform,
        transformAtReduced0,
        'expected floatOffset === 0 (steady transform) when dt === 0',
      );

      // Leaving 15m nameplate range hides the badge cleanly with 0 subsequent .hidden writes
      camera.position.set(0, 1.6, 20);
      camera.lookAt(0, 1.6, -10);
      camera.updateMatrixWorld();
      sys.update(0.7, 0, camera, 1440, 900, null, 0.05);
      assert.equal(station.reactionEl.hidden, true);
      dom.resetHiddenWrites();
      for (let f = 0; f < 5; f++) {
        sys.update(0.75 + f * 0.05, 0, camera, 1440, 900, null, 0.05);
      }
      assert.equal(
        dom.getHiddenWrites(),
        0,
        'expected 0 redundant .hidden writes while badge remains hidden beyond 15m',
      );

      // Returning within 15m shows badge again; talk() clears active badge immediately
      camera.position.set(0, 1.6, -5);
      camera.lookAt(0, 1.6, -10);
      camera.updateMatrixWorld();
      sys.update(1.0, 0, camera, 1440, 900, null, 0.05);
      assert.equal(station.reactionEl.hidden, false);
      sys.talk(station, 0, 8);
      assert.equal(station.reactionBadge, '');
      assert.equal(station.reactionBadgeTimer, 0);
      assert.equal(station.reactionEl.hidden, true);

      // Peer greeting assigns 👋 badge to both greeting agents on active simulation tick
      station.talkTimer = 0;
      station.greetCooldown = 0;
      walker.greetCooldown = 0;
      station.reactTimer = 0;
      walker.reactTimer = 0;
      station.reactCooldown = 0;
      walker.reactCooldown = 0;
      sys.update(2.0, 1 / 60, camera, 1440, 900);
      assert.equal(station.reactionBadge, '👋');
      assert.equal(walker.reactionBadge, '👋');
      assert.equal(station.reactionEl.textContent, '👋');
      assert.equal(station.reactionEl.hidden, false);
    });
  });
});

test('getLastEmoteReaction returns nearest reacting NPC metadata while reactToEmote preserves integer count', () => {
  withMockDom(({ namesContainer }) => {
    const baseA = district.npcs.find((n) => n.id === 'npc-cafe-marigold-gtr');
    const baseB = district.npcs.find((n) => n.id === 'npc-panteon-violin');
    assert.ok(baseA && baseB);
    const synthDefs = [
      { ...baseA, id: 'synth-far', sound: 'guitar', path: [[0, 16, 0]], speed: 0 },
      { ...baseB, id: 'synth-near', sound: 'violin', path: [[0, 12, 0]], speed: 0 },
    ];

    withSyntheticNpcs(synthDefs, () => {
      const sys = createNpcSystem(new THREE.Scene(), namesContainer, { isIndexed: () => false });
      assert.equal(sys.getLastEmoteReaction(), null);

      const count = sys.reactToEmote('heart', 0, 10, 0);
      assert.equal(count, 2);
      assert.deepEqual(sys.getLastEmoteReaction(), {
        id: 'synth-near',
        soundKind: 'violin',
        x: 0,
        north: 12,
        floor: 0,
        count: 2,
        emote: 'heart',
      });

      // Out-of-range or non-finite emote clears lastEmoteReaction to null
      assert.equal(sys.reactToEmote('wave', 500, 500, 0), 0);
      assert.equal(sys.getLastEmoteReaction(), null);

      assert.equal(sys.reactToEmote('wave', Number.NaN, 10, 0), 0);
      assert.equal(sys.getLastEmoteReaction(), null);
    });
  });
});

test('all 59 moving NPCs pause ahead of a stationary player on their longest patrol segment with >= 1.2m clearance at 60 Hz', () => {
  withMockDom((dom) => {
    const movingDefs = district.npcs.filter((d) => d.path.length >= 2 && d.speed > 0.05);
    assert.equal(
      movingDefs.length,
      worldCounts.movingNpcs,
      `expected ${worldCounts.movingNpcs} moving NPCs in shared/district.json`,
    );

    const camera = new THREE.PerspectiveCamera(46, 1440 / 900, 0.085, 1400);
    camera.position.set(0, 10, 0);
    camera.lookAt(0, 0, -50);
    camera.updateMatrixWorld();

    let navCalls = 0;
    const trackedNav = {
      isIndexed: () => false,
      canStand: (...args) => {
        navCalls += 1;
        return canStand(...args);
      },
      floorAt: (...args) => {
        navCalls += 1;
        return floorAt(...args);
      },
      moveFloor: (...args) => {
        navCalls += 1;
        return moveFloor(...args);
      },
      findStandableOffset: (...args) => {
        navCalls += 1;
        return findStandableOffset(...args);
      },
      pathfinder: {
        findPath: () => {
          navCalls += 1;
          return null;
        },
      },
    };

    const dt = 1 / 60;
    let pausedCount = 0;
    let minClearance = Infinity;

    for (const def of movingDefs) {
      // Find longest patrol segment
      let bestSeg = 0;
      let bestLen = -1;
      for (let s = 0; s < def.path.length; s++) {
        const p0 = def.path[s];
        const p1 = def.path[(s + 1) % def.path.length];
        const len = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]);
        if (len > bestLen) {
          bestLen = len;
          bestSeg = s;
        }
      }
      const p0 = def.path[bestSeg];
      const p1 = def.path[(bestSeg + 1) % def.path.length];
      // Place stationary player along the longest segment in the same enclosure as the approach
      // so un-pathfound linear segments (isIndexed: false) don't place the player behind a wall.
      const startRegion = regionAt(p0[0], p0[1], p0[2])?.[0] ?? '';
      let sampleT = 0.5;
      for (const candidateT of [0.5, 0.25, 0.75]) {
        const cx = p0[0] + (p1[0] - p0[0]) * candidateT;
        const cn = p0[1] + (p1[1] - p0[1]) * candidateT;
        const cf = p0[2] + (p1[2] - p0[2]) * candidateT;
        const candRegion = regionAt(cx, cn, cf)?.[0] ?? '';
        if (candRegion === startRegion) {
          sampleT = candidateT;
          break;
        }
      }
      const player = {
        x: p0[0] + (p1[0] - p0[0]) * sampleT,
        north: p0[1] + (p1[1] - p0[1]) * sampleT,
        floor: p0[2] + (p1[2] - p0[2]) * sampleT,
      };

      const scene = new THREE.Scene();
      const sys = createNpcSystem(scene, dom.namesContainer, {
        ...trackedNav,
        npcs: [def],
      });
      const [agent] = sys.getAgents();
      agent.seg = bestSeg;
      agent.segT = 0;
      agent.x = p0[0];
      agent.north = p0[1];
      agent.floor = p0[2];
      agent.yaw = -Math.atan2(p1[0] - p0[0], p1[1] - p0[1]);

      let yielded = false;
      let clearanceDuringYield = Infinity;
      const maxTicks = Math.ceil((bestLen / Math.max(0.1, def.speed) + 3) * 60);
      let t = 0;
      for (let f = 0; f < maxTicks; f++) {
        t += dt;
        sys.update(t, dt, camera, 1440, 900, player);
        if (agent.yieldTimer > 0) {
          yielded = true;
          const dist = Math.hypot(player.x - agent.x, player.north - agent.north);
          if (dist < clearanceDuringYield) clearanceDuringYield = dist;
          // Run 60 more ticks inside the yield window to confirm NPC stays stopped
          const holdX = agent.x;
          const holdNorth = agent.north;
          for (let h = 0; h < 60; h++) {
            t += dt;
            sys.update(t, dt, camera, 1440, 900, player);
            assert.equal(agent.x, holdX, `${def.id} must hold x while yielding`);
            assert.equal(agent.north, holdNorth, `${def.id} must hold north while yielding`);
          }
          break;
        }
      }
      assert.equal(yielded, true, `expected ${def.id} to yield ahead of stationary player`);
      assert.ok(
        clearanceDuringYield >= 1.2 - 1e-6,
        `expected ${def.id} clearance >= 1.2m during yield, got ${clearanceDuringYield.toFixed(4)}m`,
      );
      if (clearanceDuringYield < minClearance) minClearance = clearanceDuringYield;
      pausedCount += 1;
    }

    assert.equal(pausedCount, worldCounts.movingNpcs);
    assert.ok(
      minClearance >= 1.2 - 1e-6,
      `expected minClearance >= 1.2m, got ${minClearance.toFixed(4)}m`,
    );
    assert.equal(navCalls, 0, 'expected 0 nav calls while !isIndexed()');
  });
});

test('forward-cone polite yield: turn-to-face, early release, anti-deadlock cooldown, talk() transition, peer isolation, musicSparks, and Reduced Motion freeze', () => {
  withMockDom((dom) => {
    const baseWalker = district.npcs.find((n) => n.id === 'npc-alebrije-guide');
    const baseMusician = district.npcs.find(
      (n) => n.path.length >= 2 && n.speed > 0.05 && n.sound && n.sound !== 'voice',
    );
    const baseStationary = district.npcs.find((n) => n.path.length === 1);
    assert.ok(baseWalker && baseMusician && baseStationary);

    const synthDefs = [
      {
        ...baseWalker,
        id: 'synth-yield-walker',
        path: [
          [0, 0, 0],
          [0, 20, 0],
        ],
        speed: 1.0,
      },
      {
        ...baseMusician,
        id: 'synth-yield-musician',
        path: [
          [20, 0, 0],
          [20, 20, 0],
        ],
        speed: 1.0,
      },
      {
        ...baseStationary,
        id: 'synth-yield-peer',
        path: [[50, 50, 0]],
        speed: 0,
      },
    ];

    let navCalls = 0;
    const scene = new THREE.Scene();
    const sys = createNpcSystem(scene, dom.namesContainer, {
      isIndexed: () => false,
      canStand: () => {
        navCalls += 1;
        return true;
      },
      floorAt: () => {
        navCalls += 1;
        return 0;
      },
      moveFloor: () => {
        navCalls += 1;
        return 0;
      },
      findStandableOffset: () => {
        navCalls += 1;
        return null;
      },
      pathfinder: {
        findPath: () => {
          navCalls += 1;
          return null;
        },
      },
      npcs: synthDefs,
    });

    // Verify <= 28 InstancedMesh buckets
    let instancedMeshes = 0;
    scene.traverse((obj) => {
      if (obj.isInstancedMesh) instancedMeshes += 1;
    });
    assert.ok(
      instancedMeshes > 0 && instancedMeshes <= 28,
      `expected <= 28 InstancedMeshes, got ${instancedMeshes}`,
    );

    const [walker, musician, peer] = sys.getAgents();
    const sparkPosAttr = sys.musicSparks.geometry.getAttribute('position');
    let sparkUploads = 0;
    Object.defineProperty(sparkPosAttr, 'needsUpdate', {
      set(v) {
        if (v) sparkUploads += 1;
      },
      get() {
        return false;
      },
      configurable: true,
    });

    const camera = new THREE.PerspectiveCamera(50, 16 / 9, 0.1, 1400);
    camera.position.set(0, 1.6, 5);
    camera.lookAt(0, 1.2, -5);
    camera.updateMatrixWorld();

    const dt = 1 / 60;
    let t = 0;

    // 1. Player behind NPC (> 1.1m) and player on another floor (> 1.6m) must NOT trigger yield
    const behindPlayer = { x: 0, north: -1.6, floor: 0 };
    t += dt;
    sys.update(t, dt, camera, 1440, 900, behindPlayer);
    assert.equal(
      walker.yieldTimer,
      0,
      'player behind NPC outside 1.1m buffer must not trigger yield',
    );
    assert.ok(walker.segT > 0, 'walker should advance normally when player is behind');

    const otherFloorPlayer = { x: 0, north: walker.north + 1.5, floor: 2.5 };
    const segTBeforeOtherFloor = walker.segT;
    t += dt;
    sys.update(t, dt, camera, 1440, 900, otherFloorPlayer);
    assert.equal(walker.yieldTimer, 0, 'player on another floor must not trigger yield');
    assert.ok(
      walker.segT > segTBeforeOtherFloor,
      'walker should advance when player is on another floor',
    );

    // 2. Player ahead and slightly east within forward cone (<= 2.2m, |relYaw| <= 1.15 rad) triggers yield
    const conePlayer = { x: walker.x + 0.9, north: walker.north + 1.5, floor: 0 };
    const expectedYieldYaw = -Math.atan2(conePlayer.x - walker.x, conePlayer.north - walker.north);
    const segTAtYieldStart = walker.segT;
    t += dt;
    sys.update(t, dt, camera, 1440, 900, conePlayer);
    assert.ok(walker.yieldTimer > 0, 'expected forward-cone player to trigger yield');
    assert.equal(walker.segT, segTAtYieldStart, 'segT must pause immediately on yield');
    assert.ok(
      Math.abs(angleDiff(walker.yieldYaw, expectedYieldYaw)) < 1e-4,
      'expected yieldYaw to point toward player',
    );

    // Peer greeting must NOT interrupt an active player yield (isBusy includes yieldTimer > 0)
    peer.x = walker.x + 0.8;
    peer.north = walker.north;
    peer.greetCooldown = 0;
    walker.greetCooldown = 0;

    // Settle peer nameplate transition, then step 30 steady ticks while yielding
    t += dt;
    sys.update(t, dt, camera, 1440, 900, conePlayer);
    dom.resetHiddenWrites();
    const yawBeforeTurn = walker.yaw;
    for (let f = 0; f < 30; f++) {
      t += dt;
      sys.update(t, dt, camera, 1440, 900, conePlayer);
    }
    assert.equal(walker.greetTimer, 0, 'Phase 1.5 peer greeting must not interrupt active yield');
    // Move peer away so subsequent release/re-yield tests are not interrupted by peer greetings
    peer.x = 50;
    peer.north = 50;
    assert.equal(walker.segT, segTAtYieldStart, 'walker must remain paused during yield');
    assert.ok(
      Math.abs(angleDiff(walker.yaw, expectedYieldYaw)) <
        Math.abs(angleDiff(yawBeforeTurn, expectedYieldYaw)),
      'body yaw must smoothly rotate toward yieldYaw while yielding',
    );
    assert.ok(
      Math.abs(walker.headPitch) > 0.01,
      'passive head tracking must remain active during yield for eye contact',
    );
    assert.equal(
      dom.getHiddenWrites(),
      0,
      'expected 0 redundant label.hidden writes across steady frames while yielding',
    );

    // 3. Reduced Motion (dt === 0): freeze yieldTimer, body yaw, passive head tracking, and 0 sparkPosAttr uploads
    const frozenYieldTimer = walker.yieldTimer;
    const frozenYaw = walker.yaw;
    const frozenHeadYaw = walker.headYaw;
    const frozenHeadPitch = walker.headPitch;
    const movedPlayer = { x: walker.x - 1.2, north: walker.north + 1.0, floor: 0 };
    sparkUploads = 0;
    for (let f = 0; f < 10; f++) {
      sys.update(t, 0, camera, 1440, 900, movedPlayer);
    }
    assert.equal(walker.yieldTimer, frozenYieldTimer, 'dt === 0 must freeze yieldTimer countdown');
    assert.equal(walker.yaw, frozenYaw, 'dt === 0 must freeze yield body rotation');
    assert.equal(walker.headYaw, frozenHeadYaw, 'dt === 0 must freeze passive headYaw');
    assert.equal(walker.headPitch, frozenHeadPitch, 'dt === 0 must freeze passive headPitch');
    assert.equal(sparkUploads, 0, 'dt === 0 must trigger 0 sparkPosAttr uploads');

    // Also verify dt === 0 with interactionDt > 0 keeps yieldTimer and yield body yaw frozen without tracking movedPlayer
    for (let f = 0; f < 10; f++) {
      sys.update(t, 0, camera, 1440, 900, movedPlayer, dt);
    }
    assert.equal(
      walker.yieldTimer,
      frozenYieldTimer,
      'dt === 0 with interactionDt > 0 must freeze yieldTimer countdown',
    );
    assert.equal(
      walker.yaw,
      frozenYaw,
      'dt === 0 with interactionDt > 0 must freeze yield body rotation',
    );
    assert.equal(
      sparkUploads,
      0,
      'dt === 0 with interactionDt > 0 must trigger 0 sparkPosAttr uploads',
    );

    // 4. Early release: moving player beyond exit radius (> 2.6m) resumes patrol within 1 simulation tick
    const farPlayer = { x: walker.x, north: walker.north + 3.0, floor: 0 };
    t += dt;
    sys.update(t, dt, camera, 1440, 900, farPlayer);
    assert.equal(walker.yieldTimer, 0, 'moving beyond exit radius must clear yieldTimer');
    assert.equal(walker.yieldCooldown, 0, 'early release must not start anti-deadlock cooldown');
    assert.ok(
      walker.segT > segTAtYieldStart,
      'walker must resume advancing within one simulation tick after player exits radius',
    );

    // 5. Anti-deadlock cooldown: staying stationary past yield cap (3.5s) starts yieldCooldown and resumes patrol
    const blockingPlayer = { x: walker.x, north: walker.north + 1.6, floor: 0 };
    t += dt;
    sys.update(t, dt, camera, 1440, 900, blockingPlayer);
    assert.ok(walker.yieldTimer > 0, 'expected walker to yield again for blocking player');
    const segTAtBlock = walker.segT;

    // Advance 3.6s at 60 Hz (216 ticks) so 3.5s yield cap expires
    for (let f = 0; f < 216; f++) {
      t += dt;
      sys.update(t, dt, camera, 1440, 900, blockingPlayer);
    }
    assert.equal(walker.yieldTimer, 0, 'yieldTimer must expire after bounded duration');
    assert.ok(
      walker.yieldCooldown > 0,
      'anti-deadlock yieldCooldown must activate on timer expiry',
    );
    assert.ok(
      walker.segT > segTAtBlock,
      'walker must resume patrol after yield cap expires without deadlocking',
    );

    // 6. Calling talk() during yield immediately sets talkTimer = 5.0, clears yieldTimer/yieldCooldown, with 0.0000m displacement
    walker.yieldCooldown = 0;
    const talkPlayer = { x: walker.x, north: walker.north + 1.5, floor: 0 };
    t += dt;
    sys.update(t, dt, camera, 1440, 900, talkPlayer);
    assert.ok(walker.yieldTimer > 0, 'expected walker to be yielding before talk()');
    const preTalkX = walker.x;
    const preTalkNorth = walker.north;
    walker.yieldCooldown = 2.0; // verify talk() clears yieldCooldown too
    sys.talk(walker, talkPlayer.x, talkPlayer.north);
    assert.equal(walker.talkTimer, 5.0, 'talk() must immediately set talkTimer = 5.0');
    assert.equal(walker.yieldTimer, 0, 'talk() must clear yieldTimer');
    assert.equal(walker.yieldCooldown, 0, 'talk() must clear yieldCooldown');
    assert.equal(walker.x, preTalkX, 'talk() must have 0.0000m x displacement');
    assert.equal(walker.north, preTalkNorth, 'talk() must have 0.0000m north displacement');

    // talk() stays responsive under Reduced Motion (dt === 0, interactionDt > 0)
    sys.update(t, 0, camera, 1440, 900, talkPlayer, 0.5);
    assert.equal(walker.talkTimer, 4.5, 'talkTimer must decay via interactionDt when dt === 0');

    // 7. Moving musical NPC advances rhythmPhase during yield with 0 sparkPosAttr uploads while paused
    musician.yieldTimer = 0;
    musician.yieldCooldown = 0;
    const musicianPlayer = { x: musician.x, north: musician.north + 1.5, floor: musician.floor };
    t += dt;
    sys.update(t, dt, camera, 1440, 900, musicianPlayer);
    assert.ok(musician.yieldTimer > 0, 'expected moving musician to yield for player ahead');
    const rhythmBefore = musician.rhythmPhase;
    sparkUploads = 0;
    for (let f = 0; f < 20; f++) {
      t += dt;
      sys.update(t, dt, camera, 1440, 900, musicianPlayer);
    }
    assert.ok(
      musician.rhythmPhase > rhythmBefore,
      'rhythmPhase must keep advancing during yield for moving musical NPCs',
    );
    assert.equal(
      sparkUploads,
      0,
      'expected 0 sparkPosAttr GPU uploads while moving musician is paused in yield',
    );

    // 8. Zero nav calls throughout entire unindexed test
    assert.equal(navCalls, 0, 'expected 0 navigation calls while !isIndexed()');
  });
});

test('beat-locked ENSEMBLE_TEMPO matches 0.45s audio beat period, instrument strokes have zero time*K drift, and pulsePhrase gently phase-locks rhythmPhase', () => {
  assert.equal(ENSEMBLE_BEAT_INTERVAL_SEC, NPC_ENSEMBLE_BEAT_INTERVAL_SEC);
  assert.ok(
    Math.abs(ENSEMBLE_TEMPO * NPC_ENSEMBLE_BEAT_INTERVAL_SEC - Math.PI * 2) < 1e-12,
    `expected ENSEMBLE_TEMPO * 0.45s = 2*PI, got ${ENSEMBLE_TEMPO * NPC_ENSEMBLE_BEAT_INTERVAL_SEC}`,
  );

  withMockDom(({ namesContainer }) => {
    const scene = new THREE.Scene();
    const sys = createNpcSystem(scene, namesContainer, { isIndexed: () => false });
    const agents = sys.getAgents();

    const batches = [];
    scene.traverse((obj) => {
      if (obj.isInstancedMesh) batches.push(obj);
    });
    assert.ok(batches.length <= 28, `expected <= 28 InstancedMesh buckets, got ${batches.length}`);

    const camera = new THREE.PerspectiveCamera(50, 16 / 9, 0.1, 1400);
    const rightArmPos = new THREE.Vector3(0.23, 1.22, 0);
    const mat = new THREE.Matrix4();
    const bodyMat = new THREE.Matrix4();
    const invBody = new THREE.Matrix4();
    const localMat = new THREE.Matrix4();
    const localQuat = new THREE.Quaternion();
    const localPos = new THREE.Vector3();
    const localScale = new THREE.Vector3();
    const euler = new THREE.Euler(0, 0, 0, 'XYZ');

    function readRightArmRx(agent) {
      const piece = agent.pieces.find((p) => p.slot === 4);
      assert.ok(piece, `missing right arm piece for ${agent.id}`);
      const batch = batches[piece.bucketIndex];
      const invPiece = piece.localMatrix.clone().invert();
      const slotMat = new THREE.Matrix4();
      const rPhase = agent.isMusical ? agent.rhythmPhase : agent.stride;
      const bodyY = Math.abs(Math.sin(rPhase)) * 0.02 + agent.phrasePulse * 0.024;
      bodyMat.makeRotationY(agent.yaw);
      bodyMat.setPosition(agent.x, agent.floor + bodyY, -agent.north);
      invBody.copy(bodyMat).invert();
      for (let i = 0; i < batch.count; i++) {
        batch.getMatrixAt(i, mat);
        slotMat.multiplyMatrices(mat, invPiece);
        localMat.multiplyMatrices(invBody, slotMat);
        localMat.decompose(localPos, localQuat, localScale);
        if (localPos.distanceTo(rightArmPos) < 0.05) {
          euler.setFromQuaternion(localQuat, 'XYZ');
          return euler.x;
        }
      }
      assert.fail(`failed to locate right arm instance for ${agent.id}`);
    }

    // Verify stationary guitar, violin, trumpet, and maracas strokes depend strictly on rhythmPhase (no time*K drift)
    for (const prop of ['guitar', 'violin', 'trumpet', 'maracas']) {
      const npc = agents.find((a) => !a.isMoving && a.def.prop === prop);
      if (!npc) continue;
      camera.position.set(npc.x, npc.floor + 1.8, -npc.north + 5);
      camera.lookAt(npc.x, npc.floor + 1.2, -npc.north);
      camera.updateMatrixWorld();

      npc.talkTimer = 0;
      npc.waveTimer = 0;
      npc.phrasePulse = 0;
      npc.rhythmPhase = 1.1;

      sys.update(0.5, 0, camera, 1280, 720);
      const rxAtT0 = readRightArmRx(npc);

      // Jump wall-clock `time` forward by 17.3s with dt=0 (rhythmPhase unchanged): pose must be bit-identical
      sys.update(17.8, 0, camera, 1280, 720);
      const rxAtT1 = readRightArmRx(npc);
      assert.ok(
        Math.abs(rxAtT1 - rxAtT0) < 1e-6,
        `expected ${prop} stroke to be independent of unsynced time*K (t=0.5: ${rxAtT0}, t=17.8: ${rxAtT1})`,
      );
    }

    // Verify rhythmPhase advances by exactly 2*PI over one 0.45s beat period
    const mariachi = agents.find((a) => a.ensembleId === 'ensemble-npc-mariachi-1');
    assert.ok(mariachi, 'expected ensemble-npc-mariachi-1 member');
    const phaseStart = mariachi.rhythmPhase;
    const steps = 9;
    const stepDt = NPC_ENSEMBLE_BEAT_INTERVAL_SEC / steps;
    for (let s = 1; s <= steps; s++) {
      sys.update(s * stepDt, stepDt, camera, 1280, 720);
    }
    assert.ok(
      Math.abs(mariachi.rhythmPhase - phaseStart - Math.PI * 2) < 1e-9,
      `expected 2*PI phase advance over 0.45s beat, got ${mariachi.rhythmPhase - phaseStart}`,
    );

    // Verify pulsePhrase gently pulls drifted rhythmPhase toward the nearest 2*PI beat without hard snapping
    mariachi.rhythmPhase = Math.PI * 2 + 0.6;
    sys.pulsePhrase(mariachi, 'guitar', 0.8);
    const errAfter1 = mariachi.rhythmPhase - Math.PI * 2;
    assert.ok(
      errAfter1 > 0 && errAfter1 < 0.6,
      `expected gentle phase-lock contraction (0 < err < 0.6), got ${errAfter1}`,
    );
    for (let k = 0; k < 8; k++) {
      sys.pulsePhrase(mariachi, 'guitar', 0.8);
    }
    assert.ok(
      Math.abs(mariachi.rhythmPhase - Math.PI * 2) < 0.03,
      `expected repeated beat callbacks to lock rhythmPhase onto 2*PI, got err=${mariachi.rhythmPhase - Math.PI * 2}`,
    );
  });
});

test('localized musicSparks uGroupPulse isolates ensembles and solo musicians with 0 sparkPosAttr uploads when dt === 0', () => {
  withMockDom(({ namesContainer }) => {
    const scene = new THREE.Scene();
    const sys = createNpcSystem(scene, namesContainer, { isIndexed: () => false });
    const agents = sys.getAgents();
    const posAttr = sys.musicSparks.geometry.attributes.position;
    const aSpark = sys.musicSparks.geometry.attributes.aSpark;
    const uSize = sys.musicSparks.material.uniforms.uSize;
    const uGroupPulse = sys.musicSparks.material.uniforms.uGroupPulse.value;

    assert.equal(aSpark.itemSize, 3, 'aSpark must pack (phaseOffset, angleOffset, sparkGroup)');

    const plazaMembers = agents.filter((a) => a.ensembleId === 'ensemble-npc-mariachi-1');
    const fiestaMembers = agents.filter((a) => a.ensembleId === 'ensemble-npc-fiesta-star');
    const soloMusician = agents.find((a) => a.isMusical && a.ensembleId === null);
    assert.equal(plazaMembers.length, 4);
    assert.equal(fiestaMembers.length, 4);
    assert.ok(soloMusician, 'expected a solo musical NPC');

    // All members of an ensemble share one sparkGroup; distinct ensembles and solo musicians get distinct groups
    const plazaGroup = plazaMembers[0].sparkGroup;
    const fiestaGroup = fiestaMembers[0].sparkGroup;
    const soloGroup = soloMusician.sparkGroup;
    assert.ok(plazaGroup >= 0 && fiestaGroup >= 0 && soloGroup >= 0);
    assert.notEqual(plazaGroup, fiestaGroup);
    assert.notEqual(plazaGroup, soloGroup);
    assert.notEqual(fiestaGroup, soloGroup);
    for (const m of plazaMembers) assert.equal(m.sparkGroup, plazaGroup);
    for (const m of fiestaMembers) assert.equal(m.sparkGroup, fiestaGroup);

    const camera = new THREE.PerspectiveCamera(50, 16 / 9, 0.1, 1400);
    camera.position.set(plazaMembers[0].x, plazaMembers[0].floor + 2, -plazaMembers[0].north + 6);
    camera.lookAt(plazaMembers[0].x, plazaMembers[0].floor + 1, -plazaMembers[0].north);
    camera.updateMatrixWorld();

    // Warm up initial sparkPosAttr upload
    sys.update(0.1, 0, camera, 1440, 900);
    const versionAfterWarmup = posAttr.version;
    const baseSize = uSize.value;

    // 1. Pulsing Plaza Mariachi boosts only plazaGroup, leaving Fiesta Plaza and solo musicians untouched
    sys.pulsePhrase(plazaMembers[0], 'guitar', 0.9);
    sys.update(0.1, 0, camera, 1440, 900);
    assert.equal(uSize.value, baseSize, 'global uSize must stay constant');
    assert.ok(uGroupPulse[plazaGroup] > 0.85, 'expected plazaGroup pulse > 0.85');
    assert.equal(uGroupPulse[fiestaGroup], 0, 'unrelated ensemble group must remain 0');
    assert.equal(uGroupPulse[soloGroup], 0, 'unrelated solo musician group must remain 0');
    assert.equal(
      posAttr.version,
      versionAfterWarmup,
      'sparkPosAttr must perform 0 uploads when dt === 0',
    );

    // Decay back to 0
    for (let f = 0; f < 30; f++) {
      sys.update(0.1, 0, camera, 1440, 900, null, 0.05);
    }
    assert.equal(uGroupPulse[plazaGroup], 0);
    assert.equal(
      posAttr.version,
      versionAfterWarmup,
      'sparkPosAttr must perform 0 uploads during dt === 0 decay',
    );

    // 2. Pulsing a solo musician boosts only soloGroup, leaving ensembles at 0
    sys.pulsePhrase(soloMusician, 'guitar', 0.85);
    sys.update(0.1, 0, camera, 1440, 900);
    assert.ok(uGroupPulse[soloGroup] > 0.8, 'expected soloGroup pulse > 0.8');
    assert.equal(uGroupPulse[plazaGroup], 0, 'plaza ensemble must stay 0 when solo pulses');
    assert.equal(uGroupPulse[fiestaGroup], 0, 'fiesta ensemble must stay 0 when solo pulses');
    assert.equal(posAttr.version, versionAfterWarmup, '0 sparkPosAttr uploads when dt === 0');
  });
});

test('all six newly populated hearth casas host a standable interior NPC and both outer trolley platforms trigger arrival reactions', () => {
  const hearthCasaPairs = [
    ['casa-w6-hearth', 'npc-casa-w6-hearth'],
    ['casa-e6-hearth', 'npc-casa-e6-hearth'],
    ['casa-linternas-hearth', 'npc-casa-linternas-hearth'],
    ['casa-acantilado-n-hearth', 'npc-casa-acantilado-n-hearth'],
    ['casa-arco-e-hearth', 'npc-casa-arco-e-hearth'],
    ['casa-reloj-hearth', 'npc-casa-reloj-hearth'],
  ];

  for (const [spotId, npcId] of hearthCasaPairs) {
    const spot = district.spots.find((s) => s.id === spotId);
    const npc = district.npcs.find((n) => n.id === npcId);
    assert.ok(spot, `expected spot ${spotId}`);
    assert.ok(npc, `expected NPC ${npcId}`);
    assert.equal(npc.path.length, 1, `${npcId} must be stationary`);
    assert.equal(npc.speed, 0, `${npcId} must have speed 0`);
    const [x, north, floor] = npc.path[0];
    const dist = Math.hypot(x - spot.x, north - spot.north);
    assert.ok(
      dist >= 1.0 && dist <= 2.6,
      `${npcId} must stand 1.0..2.6 m from ${spotId}, got ${dist.toFixed(2)} m`,
    );
    assert.equal(canStand(x, north, floor), true, `${npcId} must stand on a walkable coordinate`);
    assert.ok(
      Math.abs(floorAt(x, north, floor) - floor) <= 1e-4,
      `${npcId} floorAt must match ${floor}`,
    );
  }

  withMockDom(({ namesContainer }) => {
    const scene = new THREE.Scene();
    const sys = createNpcSystem(scene, namesContainer);

    const outerStations = [
      ['west-mirador', 'npc-station-mirador-oeste'],
      ['lower-city', 'npc-station-ciudad-baja'],
    ];

    for (const [stationId, expectedNpcId] of outerStations) {
      const station = district.transit.trolley.stations.find((s) => s.id === stationId);
      assert.ok(station, `expected trolley station ${stationId}`);
      const [px, pn, pf] = station.platform;
      const reacted = sys.reactToTransitArrival('trolley', px, pn, pf);
      assert.ok(reacted >= 1, `expected >= 1 NPC reaction at trolley:${stationId}, got ${reacted}`);
      const conductor = sys.getAgents().find((a) => a.def.id === expectedNpcId);
      assert.ok(conductor, `expected agent ${expectedNpcId}`);
      assert.ok(
        conductor.reactTimer > 0,
        `expected ${expectedNpcId} to react on trolley arrival at ${stationId}`,
      );
    }
  });
});

test('NPCs place a grounded SLOT_ROOT contact-shadow disc at y = floor + 0.016 without walk bob', () => {
  withMockDom(({ namesContainer }) => {
    const scene = new THREE.Scene();
    const sys = createNpcSystem(scene, namesContainer, { isIndexed: () => false });
    const batches = [];
    scene.traverse((obj) => {
      if (obj.isInstancedMesh) batches.push(obj);
    });

    const mover = sys.getAgents().find((a) => a.isMoving);
    assert.ok(mover, 'expected a moving NPC');
    const shadowPiece = mover.pieces.find((p) => p.slot === 7);
    assert.ok(shadowPiece, 'expected SLOT_ROOT (slot 7) contact-shadow piece on NPC');

    const camera = new THREE.PerspectiveCamera(50, 16 / 9, 0.1, 1400);
    const mat = new THREE.Matrix4();
    const pos = new THREE.Vector3();

    // Advance several walking frames and verify contact shadow stays grounded at floor + 0.016
    for (let step = 0; step < 5; step++) {
      camera.position.set(mover.x, mover.floor + 2, -mover.north + 6);
      camera.lookAt(mover.x, mover.floor + 1, -mover.north);
      camera.updateMatrixWorld();
      sys.update(step * 0.15, 0.15, camera, 1440, 900);

      const shadowBatch = batches[shadowPiece.bucketIndex];
      assert.ok(shadowBatch && shadowBatch.count > 0, 'expected active contact-shadow batch');
      let matched = false;
      for (let i = 0; i < shadowBatch.count; i++) {
        shadowBatch.getMatrixAt(i, mat);
        pos.setFromMatrixPosition(mat);
        if (
          Math.abs(pos.x - mover.x) < 1e-3 &&
          Math.abs(pos.z - -mover.north) < 1e-3 &&
          Math.abs(pos.y - (mover.floor + 0.016)) < 1e-4
        ) {
          matched = true;
          break;
        }
      }
      assert.ok(
        matched,
        `expected contact shadow at floor (${mover.floor}) + 0.016 without walk bob`,
      );
    }
  });
});

test('NPC rig geometry anchors violin bow & clipboard to handR, grounds shoes with closed ankles, clears tophat below nameplate, and keeps npc-meeting-host clear of benches', () => {
  withMockDom(({ namesContainer }) => {
    const scene = new THREE.Scene();
    const sys = createNpcSystem(scene, namesContainer, { isIndexed: () => false });
    const batches = [];
    scene.traverse((obj) => {
      if (obj.isInstancedMesh) batches.push(obj);
    });
    assert.ok(
      batches.length > 0 && batches.length <= 28,
      `expected <= 28 InstancedMeshes, got ${batches.length}`,
    );

    const agents = sys.getAgents();
    const pieceBox = (piece) => {
      const geo = batches[piece.bucketIndex].geometry;
      if (!geo.boundingBox) geo.computeBoundingBox();
      return geo.boundingBox.clone().applyMatrix4(piece.localMatrix);
    };
    const boxGap = (a, b) => {
      let d2 = 0;
      for (const axis of ['x', 'y', 'z']) {
        if (a.max[axis] < b.min[axis]) d2 += (b.min[axis] - a.max[axis]) ** 2;
        else if (b.max[axis] < a.min[axis]) d2 += (a.min[axis] - b.max[axis]) ** 2;
      }
      return Math.sqrt(d2);
    };

    // 1. Hand-to-prop contact for violin bow and clipboard (SLOT_ARM_R = 4)
    for (const prop of ['violin', 'clipboard', 'lantern', 'marigold', 'coffee', 'briefcase']) {
      const agent = agents.find((a) => a.def.prop === prop);
      assert.ok(agent, `expected NPC with prop ${prop}`);
      const armRPieces = agent.pieces.filter((p) => p.slot === 4);
      // armRPieces: [0] sleeve, [1] handR, [2] held prop
      assert.ok(armRPieces.length >= 3, `expected sleeve, handR, and ${prop} on SLOT_ARM_R`);
      const handBox = pieceBox(armRPieces[1]);
      const propBox = pieceBox(armRPieces[2]);
      const gap = boxGap(handBox, propBox);
      assert.ok(
        gap < 1e-4,
        `expected ${prop} to contact handR without floating, got gap=${gap.toFixed(4)}m`,
      );
    }

    // 2. Articulated thigh/shin/shoe grounding at Y = 0.000m (leg pivot = 0.74m, knee = -0.33m) and closed knee/ankle joints
    const sample = agents[0];
    const legLPieces = sample.pieces.filter((p) => p.slot === 1);
    const shinLPieces = sample.pieces.filter((p) => p.slot === 8);
    assert.equal(legLPieces.length, 1, 'expected thigh piece on SLOT_LEG_L');
    assert.equal(shinLPieces.length, 2, 'expected shin and shoe pieces on SLOT_SHIN_L');
    const thighBox = pieceBox(legLPieces[0]);
    const shinBox = pieceBox(shinLPieces[0]);
    const shoeBox = pieceBox(shinLPieces[1]);
    const kneeY = 0.74 - 0.33;
    const thighWorldBottom = 0.74 + thighBox.min.y;
    const shinWorldTop = kneeY + shinBox.max.y;
    const shinWorldBottom = kneeY + shinBox.min.y;
    const shoeWorldBottom = kneeY + shoeBox.min.y;
    const shoeWorldTop = kneeY + shoeBox.max.y;
    assert.ok(
      Math.abs(shoeWorldBottom) < 1e-4,
      `expected shoe bottom grounded at Y=0.000m, got ${shoeWorldBottom.toFixed(4)}m`,
    );
    assert.ok(
      thighWorldBottom < shinWorldTop,
      `expected thigh bottom (${thighWorldBottom.toFixed(4)}m) to overlap shin top (${shinWorldTop.toFixed(4)}m)`,
    );
    assert.ok(
      shinWorldBottom < shoeWorldTop,
      `expected shin bottom (${shinWorldBottom.toFixed(4)}m) to overlap shoe top (${shoeWorldTop.toFixed(4)}m)`,
    );

    // 3. Dynamic nameplateY clears tophat (2.072m) and keeps >= 1.98m for shorter hats
    const tophatAgent = agents.find((a) => a.def.hat === 'tophat');
    const crownAgent = agents.find((a) => a.def.hat === 'crown');
    assert.ok(tophatAgent && crownAgent, 'expected tophat and crown NPCs');
    const tophatHeadPieces = tophatAgent.pieces.filter((p) => p.slot === 6);
    const tophatWorldMaxY = Math.max(...tophatHeadPieces.map((p) => 1.38 + pieceBox(p).max.y));
    assert.ok(
      tophatAgent.nameplateY > tophatWorldMaxY + 0.05,
      `expected tophat nameplateY (${tophatAgent.nameplateY.toFixed(3)}m) to clear hat top (${tophatWorldMaxY.toFixed(3)}m)`,
    );
    assert.ok(
      crownAgent.nameplateY >= 1.98,
      `expected shorter hat nameplateY >= 1.98m, got ${crownAgent.nameplateY}`,
    );

    // 4. npc-meeting-host waypoint 1 is standable and clear of meeting-consejo-seat-0-0
    const meetingHost = sys.getAgentById('npc-meeting-host');
    assert.ok(meetingHost, 'expected npc-meeting-host');
    const wp1 = meetingHost.def.path[1];
    assert.ok(wp1, 'expected npc-meeting-host waypoint 1');
    assert.equal(canStand(wp1[0], wp1[1], wp1[2]), true, 'expected waypoint 1 to be standable');
    assert.equal(floorAt(wp1[0], wp1[1], wp1[2]), -3.6, 'expected waypoint 1 floorAt === -3.6');
    const seatDist = Math.hypot(wp1[0] - 151.8, wp1[1] - 63.0);
    assert.ok(
      seatDist >= 1.0,
      `expected npc-meeting-host waypoint 1 to clear meeting-consejo-seat-0-0 by >= 1.0m, got ${seatDist.toFixed(3)}m`,
    );
  });
});

test('remote visitor buffer: strolling NPCs yield for remote actors, track nearest visitor, enforce exit radius, cooldown, priority, Reduced Motion, and 0 spark/nameplate churn', () => {
  withMockDom((dom) => {
    const baseWalker = district.npcs.find((n) => n.id === 'npc-alebrije-guide');
    const baseMusician = district.npcs.find(
      (n) => n.path.length >= 2 && n.speed > 0.05 && n.sound && n.sound !== 'voice',
    );
    assert.ok(baseWalker && baseMusician);

    const synthDefs = [
      {
        ...baseWalker,
        id: 'synth-remote-yield-walker',
        path: [
          [0, 0, 0],
          [0, 20, 0],
        ],
        speed: 1.0,
      },
      {
        ...baseMusician,
        id: 'synth-remote-yield-musician',
        path: [
          [20, 0, 0],
          [20, 20, 0],
        ],
        speed: 1.0,
      },
    ];

    const scene = new THREE.Scene();
    const sys = createNpcSystem(scene, dom.namesContainer, {
      isIndexed: () => false,
      npcs: synthDefs,
    });

    let instancedMeshes = 0;
    let uninstancedMeshes = 0;
    scene.traverse((obj) => {
      if (obj.isInstancedMesh) instancedMeshes += 1;
      else if (obj.isMesh) uninstancedMeshes += 1;
    });
    assert.ok(
      instancedMeshes > 0 && instancedMeshes <= 28,
      `expected <= 28 InstancedMeshes, got ${instancedMeshes}`,
    );
    assert.equal(uninstancedMeshes, 0, 'expected 0 uninstanced THREE.Mesh objects');

    const [walker, musician] = sys.getAgents();
    const sparkPosAttr = sys.musicSparks.geometry.getAttribute('position');
    let sparkUploads = 0;
    Object.defineProperty(sparkPosAttr, 'needsUpdate', {
      set(v) {
        if (v) sparkUploads += 1;
      },
      get() {
        return false;
      },
      configurable: true,
    });

    const camera = new THREE.PerspectiveCamera(50, 16 / 9, 0.1, 1400);
    camera.position.set(0, 1.6, 5);
    camera.lookAt(0, 1.2, -5);
    camera.updateMatrixWorld();

    const dt = 1 / 60;
    let t = 0;

    // 1. Advance 1 tick with null player and empty remoteActors so walker is facing north (yaw ~ 0)
    const emptyRemotes = new Map();
    t += dt;
    sys.update(t, dt, camera, 1440, 900, null, dt, emptyRemotes);
    assert.equal(walker.yieldTimer, 0, 'empty remoteActors must not trigger yield');
    assert.ok(walker.segT > 0, 'walker should advance when no visitors are nearby');

    // 2. Remote actor in forward cone (z = -north) triggers yield even when local player is null
    const remoteCone = new Map([
      ['r1', { x: walker.x + 0.8, y: walker.floor, z: -(walker.north + 1.5) }],
    ]);
    const expectedConeYaw = -Math.atan2(0.8, 1.5);
    const segTAtYield = walker.segT;
    t += dt;
    sys.update(t, dt, camera, 1440, 900, null, dt, remoteCone);
    assert.ok(walker.yieldTimer > 0, 'remote actor in forward cone must trigger yield');
    assert.equal(walker.segT, segTAtYield, 'walker must pause immediately for remote visitor');
    assert.ok(
      Math.abs(angleDiff(walker.yieldYaw, expectedConeYaw)) < 1e-4,
      `expected yieldYaw toward remote actor (${expectedConeYaw.toFixed(3)}), got ${walker.yieldYaw.toFixed(3)}`,
    );

    // Steady yield frames produce 0 redundant nameplate writes and rotate body yaw toward remote
    dom.resetHiddenWrites();
    const yawBeforeTurn = walker.yaw;
    for (let f = 0; f < 25; f++) {
      t += dt;
      sys.update(t, dt, camera, 1440, 900, null, dt, remoteCone);
    }
    assert.equal(walker.segT, segTAtYield, 'walker must remain paused while remote stays in cone');
    assert.ok(
      Math.abs(angleDiff(walker.yaw, expectedConeYaw)) <
        Math.abs(angleDiff(yawBeforeTurn, expectedConeYaw)),
      'body yaw must turn smoothly toward remote actor while yielding',
    );
    assert.equal(
      dom.getHiddenWrites(),
      0,
      'expected 0 redundant label.hidden writes while yielding for remote actor',
    );

    // 3. Reduced Motion (dt === 0) freezes yieldTimer, yaw, headYaw, headPitch for remote visitors
    const frozenTimer = walker.yieldTimer;
    const frozenYaw = walker.yaw;
    const frozenHeadYaw = walker.headYaw;
    const frozenHeadPitch = walker.headPitch;
    const movedRemote = new Map([
      ['r1', { x: walker.x - 1.2, y: walker.floor, z: -(walker.north + 1.0) }],
    ]);
    sparkUploads = 0;
    for (let f = 0; f < 10; f++) {
      sys.update(t, 0, camera, 1440, 900, null, 0, movedRemote);
    }
    assert.equal(walker.yieldTimer, frozenTimer, 'dt === 0 must freeze yieldTimer for remote');
    assert.equal(walker.yaw, frozenYaw, 'dt === 0 must freeze yaw for remote');
    assert.equal(walker.headYaw, frozenHeadYaw, 'dt === 0 must freeze headYaw for remote');
    assert.equal(walker.headPitch, frozenHeadPitch, 'dt === 0 must freeze headPitch for remote');
    assert.equal(sparkUploads, 0, 'dt === 0 must trigger 0 spark uploads');

    // Also verify dt === 0 with interactionDt > 0 keeps yieldTimer and yield body yaw frozen
    for (let f = 0; f < 10; f++) {
      sys.update(t, 0, camera, 1440, 900, null, dt, movedRemote);
    }
    assert.equal(
      walker.yieldTimer,
      frozenTimer,
      'dt === 0 with interactionDt > 0 must freeze yieldTimer for remote',
    );
    assert.equal(
      walker.yaw,
      frozenYaw,
      'dt === 0 with interactionDt > 0 must freeze yaw for remote',
    );
    assert.equal(sparkUploads, 0, 'dt === 0 with interactionDt > 0 must trigger 0 spark uploads');

    // 4. Multi-visitor exit radius: local player + remote both inside exit radius;
    //    when local exits, remote keeps yield active and yieldYaw switches to nearest remaining visitor;
    //    when remote also exits, yield releases early without cooldown
    const nearLocal = { x: walker.x - 0.6, north: walker.north + 0.8, floor: walker.floor };
    const fartherRemote = new Map([
      ['r1', { x: walker.x + 1.4, y: walker.floor, z: -(walker.north + 1.4) }],
    ]);
    t += dt;
    sys.update(t, dt, camera, 1440, 900, nearLocal, dt, fartherRemote);
    const expectedLocalYaw = -Math.atan2(-0.6, 0.8);
    assert.ok(
      Math.abs(angleDiff(walker.yieldYaw, expectedLocalYaw)) < 1e-4,
      'while yielding, yieldYaw must face the nearest visitor (local)',
    );

    const farLocal = { x: walker.x, north: walker.north + 10.0, floor: walker.floor };
    t += dt;
    sys.update(t, dt, camera, 1440, 900, farLocal, dt, fartherRemote);
    assert.ok(
      walker.yieldTimer > 0,
      'yieldTimer must stay active when local exits but remote remains inside YIELD_EXIT_DIST_SQ',
    );
    const expectedRemoteYaw = -Math.atan2(1.4, 1.4);
    assert.ok(
      Math.abs(angleDiff(walker.yieldYaw, expectedRemoteYaw)) < 1e-4,
      'yieldYaw must switch to remaining remote visitor inside exit radius',
    );

    const exitedRemote = new Map([
      ['r1', { x: walker.x, y: walker.floor, z: -(walker.north + 3.0) }],
    ]);
    t += dt;
    sys.update(t, dt, camera, 1440, 900, farLocal, dt, exitedRemote);
    assert.equal(walker.yieldTimer, 0, 'yieldTimer must clear once all visitors exit radius');
    assert.equal(walker.yieldCooldown, 0, 'early release must not trigger anti-deadlock cooldown');
    assert.ok(walker.segT > segTAtYield, 'walker must resume patrol after all visitors exit');

    // 5. Near-buffer (<= 1.1m behind NPC) triggers yield for remote actor and anti-deadlock expires after 3.5s
    const nearBehindRemote = new Map([
      ['r1', { x: walker.x, y: walker.floor, z: -(walker.north - 0.8) }],
    ]);
    t += dt;
    sys.update(t, dt, camera, 1440, 900, farLocal, dt, nearBehindRemote);
    assert.ok(walker.yieldTimer > 0, 'remote actor within 1.1m near buffer must trigger yield');
    const segTAtBlock = walker.segT;
    for (let f = 0; f < 216; f++) {
      t += dt;
      sys.update(t, dt, camera, 1440, 900, farLocal, dt, nearBehindRemote);
    }
    assert.equal(walker.yieldTimer, 0, 'remote yield must expire after YIELD_DURATION');
    assert.ok(walker.yieldCooldown > 0, 'anti-deadlock cooldown must activate after remote yield');
    assert.ok(walker.segT > segTAtBlock, 'walker must resume patrol after cooldown starts');

    // 6. Moving musician yields for remote actor with 0 sparkPosAttr GPU uploads while paused
    musician.yieldTimer = 0;
    musician.yieldCooldown = 0;
    const musicianRemote = new Map([
      ['rm1', { x: musician.x, y: musician.floor, z: -(musician.north + 1.4) }],
    ]);
    t += dt;
    sys.update(t, dt, camera, 1440, 900, null, dt, musicianRemote);
    assert.ok(musician.yieldTimer > 0, 'moving musician must yield for remote actor ahead');
    sparkUploads = 0;
    for (let f = 0; f < 20; f++) {
      t += dt;
      sys.update(t, dt, camera, 1440, 900, null, dt, musicianRemote);
    }
    assert.equal(sparkUploads, 0, 'expected 0 sparkPosAttr GPU uploads during remote yield');
  });
});

test('remote visitor buffer: stationary NPC head tracking tracks nearest qualifying visitor, respects bounds/priority/Reduced Motion, ignores non-finite actors, and grows capacity past 32', async () => {
  withMockDom(({ namesContainer }) => {
    const scene = new THREE.Scene();
    const sys = createNpcSystem(scene, namesContainer, { isIndexed: () => false });

    const npc = sys.getAgents().find((a) => !a.isMoving && !a.isMusical);
    assert.ok(npc, 'expected a stationary non-musical NPC');
    npc.baseYaw = 0;
    npc.yaw = 0;
    npc.headYaw = 0;
    npc.headPitch = 0;

    const camera = new THREE.PerspectiveCamera(50, 16 / 9, 0.1, 1400);
    camera.position.set(npc.x, npc.floor + 1.6, -npc.north + 5);
    camera.lookAt(npc.x, npc.floor + 1.2, -npc.north);
    camera.updateMatrixWorld();

    // 1. Remote actor ahead and east (x + 1.5, north + 3.0 -> z = -(north + 3.0)), player is null
    const eastRemote = new Map([
      ['r-east', { x: npc.x + 1.5, y: npc.floor, z: -(npc.north + 3.0) }],
    ]);
    const expectedEastYaw = angleDiff(-Math.atan2(1.5, 3.0), npc.yaw);
    let t = 0;
    for (let f = 0; f < 30; f++) {
      t += 0.05;
      sys.update(t, 0.05, camera, 1440, 900, null, 0.05, eastRemote);
    }
    assert.ok(
      Math.sign(npc.headYaw) === Math.sign(expectedEastYaw) && Math.abs(npc.headYaw) > 0.2,
      `expected headYaw to track remote actor (${expectedEastYaw.toFixed(2)}), got ${npc.headYaw.toFixed(2)}`,
    );
    assert.ok(Math.abs(npc.headYaw) <= 0.65 + 1e-6, 'headYaw must stay within +/-0.65 rad');
    assert.ok(
      npc.headPitch >= -0.25 - 1e-6 && npc.headPitch <= 0.32 + 1e-6 && npc.headPitch > 0.01,
      `expected clamped positive headPitch toward remote actor, got ${npc.headPitch}`,
    );

    // 2. Reduced Motion (dt === 0) freezes headYaw and headPitch even when remote moves to opposite side
    const frozenHeadYaw = npc.headYaw;
    const frozenHeadPitch = npc.headPitch;
    const westRemote = new Map([
      ['r-west', { x: npc.x - 2.5, y: npc.floor, z: -(npc.north + 1.5) }],
    ]);
    for (let f = 0; f < 10; f++) {
      sys.update(t, 0, camera, 1440, 900, null, 0, westRemote);
    }
    assert.equal(npc.headYaw, frozenHeadYaw, 'dt === 0 must freeze remote headYaw');
    assert.equal(npc.headPitch, frozenHeadPitch, 'dt === 0 must freeze remote headPitch');

    // 3. Multi-visitor nearest selection: closer remote west beats farther local east;
    //    closer non-qualifying remote behind NPC does NOT shadow qualifying remote in front
    const farEastLocal = { x: npc.x + 3.5, north: npc.north + 3.5, floor: npc.floor };
    const multiRemotes = new Map([
      ['r-behind-close', { x: npc.x, y: npc.floor, z: -(npc.north - 1.0) }],
      ['r-west-near', { x: npc.x - 2.0, y: npc.floor, z: -(npc.north + 1.5) }],
    ]);
    for (let f = 0; f < 35; f++) {
      t += 0.05;
      sys.update(t, 0.05, camera, 1440, 900, farEastLocal, 0.05, multiRemotes);
    }
    assert.ok(
      npc.headYaw > 0.4 && npc.headYaw <= 0.65 + 1e-6,
      `expected nearest qualifying west remote to win over behind remote and farther east local, got ${npc.headYaw}`,
    );

    // 4. Out-of-range (> 6.5m), behind NPC, and other floor (> 1.6m) return headYaw to idle
    for (const [label, map] of [
      ['out-of-range', new Map([['r', { x: npc.x - 8.0, y: npc.floor, z: -(npc.north + 4.0) }]])],
      ['behind', new Map([['r', { x: npc.x, y: npc.floor, z: -(npc.north - 3.0) }]])],
      [
        'other-floor',
        new Map([['r', { x: npc.x - 2.0, y: npc.floor + 3.0, z: -(npc.north + 1.5) }]]),
      ],
    ]) {
      for (let f = 0; f < 40; f++) {
        t += 0.05;
        sys.update(t, 0.05, camera, 1440, 900, null, 0.05, map);
      }
      assert.ok(
        Math.abs(npc.headYaw) < 0.12,
        `expected headYaw to return to idle when remote is ${label}, got ${npc.headYaw}`,
      );
      // Re-acquire before next case
      for (let f = 0; f < 30; f++) {
        t += 0.05;
        sys.update(t, 0.05, camera, 1440, 900, null, 0.05, westRemote);
      }
      assert.ok(npc.headYaw > 0.45);
    }

    // 5. talkTimer, reactTimer, and greetTimer override passive remote head tracking
    sys.talk(npc, npc.x, npc.north + 3.0);
    for (let f = 0; f < 15; f++) {
      t += 0.05;
      sys.update(t, 0.05, camera, 1440, 900, null, 0.05, westRemote);
    }
    assert.ok(Math.abs(npc.headYaw) < 0.2, 'talkTimer must override passive remote gaze');
    npc.talkTimer = 0;

    npc.reactTimer = 1.5;
    npc.reactYaw = 0;
    npc.reactPitch = 0;
    npc.yaw = 0;
    for (let f = 0; f < 15; f++) {
      t += 0.05;
      sys.update(t, 0.05, camera, 1440, 900, null, 0.05, westRemote);
    }
    assert.ok(Math.abs(npc.headYaw) < 0.1, 'reactTimer must override passive remote gaze');
    npc.reactTimer = 0;

    npc.greetTimer = 1.5;
    npc.greetYaw = 0;
    npc.yaw = 0;
    for (let f = 0; f < 15; f++) {
      t += 0.05;
      sys.update(t, 0.05, camera, 1440, 900, null, 0.05, westRemote);
    }
    assert.ok(Math.abs(npc.headYaw) < 0.1, 'greetTimer must override passive remote gaze');
    npc.greetTimer = 0;

    // 6. Coordinate safety (non-finite / null entries ignored) & buffer growth past initial 32 capacity
    const crowdedRemotes = new Map();
    crowdedRemotes.set('bad-nan', { x: Number.NaN, y: npc.floor, z: -(npc.north + 1.0) });
    crowdedRemotes.set('bad-inf', { x: npc.x, y: Number.POSITIVE_INFINITY, z: -(npc.north + 1.0) });
    crowdedRemotes.set('bad-null', null);
    for (let k = 0; k < 38; k++) {
      crowdedRemotes.set(`far-${k}`, { x: npc.x + 50 + k, y: npc.floor, z: -(npc.north + 50) });
    }
    crowdedRemotes.set('near-40th', { x: npc.x + 2.2, y: npc.floor, z: -(npc.north + 1.8) });
    for (let f = 0; f < 30; f++) {
      t += 0.05;
      sys.update(t, 0.05, camera, 1440, 900, null, 0.05, crowdedRemotes);
    }
    assert.ok(
      Number.isFinite(npc.headYaw) && npc.headYaw < -0.35,
      `expected 40th remote actor past initial buffer capacity to be tracked cleanly, got headYaw=${npc.headYaw}`,
    );
  });

  // 7. Verify src/world.js passes characters.getActors() to npcSystem?.update(...)
  const { readFile } = await import('node:fs/promises');
  const worldSrc = await readFile(new URL('../src/world.js', import.meta.url), 'utf8');
  assert.match(
    worldSrc,
    /npcSystem\?\.update\(\s*ambientTime,\s*ambientDt,\s*camera,\s*width,\s*height,\s*player,\s*dt,\s*characters\.getActors\(\)(?:,\s*sitting)?,?\s*\)/,
    'src/world.js must pass characters.getActors() to npcSystem?.update',
  );
});

test('ensemble clustering enforces enclosure/room boundaries and caches musical agent region without per-frame stationary lookups', () => {
  withMockDom(({ namesContainer }) => {
    // 1. Real district data retains all 5 ensembles with identical member counts and cached space metadata
    const districtScene = new THREE.Scene();
    const districtSys = createNpcSystem(districtScene, namesContainer, { isIndexed: () => false });
    const ensembleCounts = new Map();
    for (const agent of districtSys.getAgents()) {
      if (agent.isMusical) {
        assert.equal(typeof agent.regionName, 'string');
        assert.equal(typeof agent.enclosed, 'boolean');
      }
      if (agent.ensembleId) {
        ensembleCounts.set(agent.ensembleId, (ensembleCounts.get(agent.ensembleId) ?? 0) + 1);
      }
    }
    assert.equal(ensembleCounts.size, 6, 'expected all 6 district ensembles to remain intact');
    assert.equal(ensembleCounts.get('ensemble-npc-mariachi-1'), 4);
    assert.equal(ensembleCounts.get('ensemble-npc-palacio-host'), 2);
    assert.equal(ensembleCounts.get('ensemble-npc-panteon-violin'), 2);
    assert.equal(ensembleCounts.get('ensemble-npc-fiesta-star'), 4);
    assert.equal(ensembleCounts.get('ensemble-npc-panteon-bridge'), 2);
    assert.equal(ensembleCounts.get('ensemble-npc-wizarding-plaza-guitar'), 2);
    districtSys.dispose();

    // 2. Synthetic performers separated by enclosure boundary or distinct indoor rooms do not cluster
    const makeMusician = (id, path, speed = 0) => ({
      id,
      name: id,
      role: 'Musician',
      color: '#ff9d42',
      hat: 'sombrero',
      prop: 'guitar',
      sound: 'guitar',
      floor: path[0][2],
      speed,
      path,
      lines: ['Hola'],
    });

    const syntheticNpcs = [
      // Outdoor vs indoor within 3m on same floor -> must NOT cluster
      makeMusician('syn-outdoor', [[0, 0, 0]]),
      makeMusician('syn-shop', [[3, 0, 0]]),
      // Two distinct indoor rooms within 3m on same floor -> must NOT cluster
      makeMusician('syn-cafe', [[20, 0, 0]]),
      makeMusician('syn-palacio-other', [[23, 0, 0]]),
      // Two performers in the SAME enclosed room within 3m -> MUST cluster
      makeMusician('syn-room-a', [[40, 0, 0]]),
      makeMusician('syn-room-b', [[43, 0, 0]]),
      // Moving musician crossing from outdoor (x=60) into indoor shop (x=64)
      makeMusician(
        'syn-mover',
        [
          [60, 0, 0],
          [64, 0, 0],
        ],
        2.0,
      ),
    ];

    let regionLookups = 0;
    const mockRegionAt = (x) => {
      regionLookups += 1;
      if (x < 1.5) return ['Plaza of Memories'];
      if (x < 10) return ['Lantern Street Shop'];
      if (x < 21.5) return ['Café Marigold'];
      if (x < 30) return ['Palacio de los Recuerdos'];
      if (x < 50) return ['Mausoleo de las Velas'];
      return x < 62 ? ['Plaza of Memories'] : ['Lantern Street Shop'];
    };

    const synScene = new THREE.Scene();
    const synSys = createNpcSystem(synScene, namesContainer, {
      isIndexed: () => false,
      npcs: syntheticNpcs,
      regionAt: mockRegionAt,
    });

    const outdoor = synSys.getAgentById('syn-outdoor');
    const shop = synSys.getAgentById('syn-shop');
    const cafe = synSys.getAgentById('syn-cafe');
    const palacioOther = synSys.getAgentById('syn-palacio-other');
    const roomA = synSys.getAgentById('syn-room-a');
    const roomB = synSys.getAgentById('syn-room-b');
    const mover = synSys.getAgentById('syn-mover');

    assert.equal(outdoor.ensembleId, null, 'outdoor performer must not cluster with indoor shop');
    assert.equal(shop.ensembleId, null, 'indoor shop performer must not cluster with outdoor');
    assert.equal(cafe.ensembleId, null, 'distinct indoor rooms must not cluster together');
    assert.equal(palacioOther.ensembleId, null, 'distinct indoor rooms must not cluster together');
    assert.ok(roomA.ensembleId, 'same-room indoor performers must cluster');
    assert.equal(roomA.ensembleId, roomB.ensembleId);

    assert.equal(outdoor.regionName, 'Plaza of Memories');
    assert.equal(outdoor.enclosed, false);
    assert.equal(shop.regionName, 'Lantern Street Shop');
    assert.equal(shop.enclosed, true);
    assert.equal(mover.regionName, 'Plaza of Memories');
    assert.equal(mover.enclosed, false);

    // 3. Stationary performers incur 0 regionAt calls per frame; moving performer refreshes only when moving
    const camera = new THREE.PerspectiveCamera(50, 16 / 9, 0.1, 1400);
    camera.position.set(30, 5, 20);
    camera.lookAt(30, 1, 0);
    camera.updateMatrixWorld();

    // Freeze mover with talkTimer so all musicians are stationary during update()
    mover.talkTimer = 5.0;
    const lookupsBeforeStationary = regionLookups;
    for (let f = 1; f <= 10; f++) {
      synSys.update(f * 0.1, 0.1, camera, 1440, 900);
    }
    assert.equal(
      regionLookups,
      lookupsBeforeStationary,
      'stationary musicians must incur 0 per-frame regionAt lookups',
    );

    // Unpause mover so it walks from x=60 (outdoor) past x=62 into Lantern Street Shop (enclosed)
    mover.talkTimer = 0;
    for (let f = 1; f <= 15; f++) {
      synSys.update(1.0 + f * 0.1, 0.1, camera, 1440, 900);
    }
    assert.ok(mover.x > 62, `expected mover to advance past x=62, got ${mover.x}`);
    assert.equal(mover.regionName, 'Lantern Street Shop');
    assert.equal(mover.enclosed, true);
    synSys.dispose();
  });
});

test('every trolley station and casa-hearth overlay has local NPC coverage and musical count stays below SPARK_PULSE_GROUP_COUNT', () => {
  const TRANSIT_REACT_DIST_SQ = 20 * 20;
  const CELEBRATION_REACT_DIST_SQ = 18 * 18;
  const REACT_FLOOR_TOL = 1.8;
  const HEARTH_HOST_MAX_DIST = 2.5;
  const HEARTH_FLOOR_TOL = 0.5;
  const SPARK_PULSE_GROUP_COUNT = 48;
  const MUSICAL_SOUNDS = new Set(['guitar', 'violin', 'trumpet', 'accordion', 'maracas', 'singer']);

  const stations = district.transit?.trolley?.stations ?? [];
  assert.ok(stations.length >= 10, `expected at least 10 trolley stations, got ${stations.length}`);

  for (const station of stations) {
    const [sx, sn, sf] = station.platform;
    const reactingNpcs = district.npcs.filter((npc) =>
      npc.path.some(([nx, nn, nf]) => {
        const dx = nx - sx;
        const dn = nn - sn;
        return Math.abs(nf - sf) <= REACT_FLOOR_TOL && dx * dx + dn * dn <= TRANSIT_REACT_DIST_SQ;
      }),
    );
    assert.ok(
      reactingNpcs.length >= 1,
      `trolley station "${station.id}" at (${sx}, ${sn}, floor=${sf}) has no NPC within 20m horizontally and ${REACT_FLOOR_TOL}m vertically`,
    );
  }

  const spotById = new Map(district.spots.map((s) => [s.id, s]));
  const hearthOverlays = district.overlays.filter((ov) => ov.kind === 'casa-hearth');
  assert.ok(
    hearthOverlays.length >= 13,
    `expected at least 13 casa-hearth overlays, got ${hearthOverlays.length}`,
  );

  for (const ov of hearthOverlays) {
    const spot = spotById.get(ov.discovery?.id);
    assert.ok(spot, `casa-hearth overlay "${ov.id}" is missing matching discovery spot`);
    const stationaryHosts = district.npcs.filter((npc) => {
      const isStationary = npc.path.length === 1 || (npc.speed ?? 0) <= 0.05;
      if (!isStationary) return false;
      const [nx, nn, nf] = npc.path[0];
      return (
        Math.abs(nf - spot.floor) <= HEARTH_FLOOR_TOL &&
        Math.hypot(nx - spot.x, nn - spot.north) <= HEARTH_HOST_MAX_DIST
      );
    });
    assert.ok(
      stationaryHosts.length >= 1,
      `casa-hearth overlay "${ov.id}" (spot "${spot.id}" at ${spot.x}, ${spot.north}, floor=${spot.floor}) has no stationary host within ${HEARTH_HOST_MAX_DIST}m on the same floor`,
    );
  }

  const hearthEvents = district.events.filter(
    (evt) => evt.id.startsWith('evt-casa-') && evt.id.endsWith('-hearth'),
  );
  assert.ok(
    hearthEvents.length >= 10,
    `expected casa-hearth celebration events, got ${hearthEvents.length}`,
  );
  for (const evt of hearthEvents) {
    const reactingNpcs = district.npcs.filter((npc) =>
      npc.path.some(([nx, nn, nf]) => {
        const dx = nx - evt.x;
        const dn = nn - evt.north;
        return (
          Math.abs(nf - evt.floor) <= REACT_FLOOR_TOL &&
          dx * dx + dn * dn <= CELEBRATION_REACT_DIST_SQ
        );
      }),
    );
    assert.ok(
      reactingNpcs.length >= 1,
      `hearth event "${evt.id}" at (${evt.x}, ${evt.north}, floor=${evt.floor}) has no NPC within 18m celebration radius`,
    );
  }

  const musicalCount = district.npcs.filter((npc) => MUSICAL_SOUNDS.has(npc.sound)).length;
  assert.ok(
    musicalCount < SPARK_PULSE_GROUP_COUNT,
    `musical NPC count (${musicalCount}) must stay strictly below SPARK_PULSE_GROUP_COUNT (${SPARK_PULSE_GROUP_COUNT})`,
  );
});

test('NPC crowns hug the skull ellipsoid, multi-part props reuse existing <=28 instanced buckets, and musician/waving arms swing forward toward -Z', () => {
  withMockDom(({ namesContainer }) => {
    const scene = new THREE.Scene();
    const sys = createNpcSystem(scene, namesContainer);
    const agents = sys.getAgents();

    // Verify draw-call budget stayed at <= 28 InstancedMesh buckets
    const buckets = [];
    scene.traverse((obj) => {
      if (obj.isInstancedMesh) buckets.push(obj);
    });
    assert.ok(
      buckets.length > 0 && buckets.length <= 28,
      `expected <= 28 InstancedMesh buckets after multi-part prop upgrades, got ${buckets.length}`,
    );

    // 1. Crown inner torus ring hugs the skull ellipsoid (rx=0.20, ry=0.22, rz=0.16 at y=0.16)
    const crownAgents = agents.filter((a) => a.def.hat === 'crown');
    assert.ok(crownAgents.length > 0, 'expected crowned NPCs');
    const crownPiece = crownAgents[0].pieces.find(
      (p) => p.slot === 6 && buckets[p.bucketIndex].geometry.type === 'TorusGeometry',
    );
    assert.ok(crownPiece, 'expected TorusGeometry crown piece on SLOT_HEAD');
    const torusParams = buckets[crownPiece.bucketIndex].geometry.parameters;
    const crownPos = new THREE.Vector3();
    const crownQuat = new THREE.Quaternion();
    const crownScale = new THREE.Vector3();
    crownPiece.localMatrix.decompose(crownPos, crownQuat, crownScale);
    const dy = crownPos.y - 0.16;
    const radialFactor = Math.sqrt(Math.max(0, 1 - (dy / 0.22) ** 2));
    const skullRxAtCrown = 0.2 * radialFactor;
    const skullRzAtCrown = 0.16 * radialFactor;
    const innerRadius = torusParams.radius - torusParams.tube;
    const crownInnerX = innerRadius * crownScale.x;
    const crownInnerZ = innerRadius * crownScale.y; // rx = PI/2 maps torus local Y -> head Z
    assert.ok(
      crownInnerX <= skullRxAtCrown,
      `expected crown inner X (${crownInnerX.toFixed(4)}m) <= skull rx (${skullRxAtCrown.toFixed(4)}m)`,
    );
    assert.ok(
      crownInnerZ <= skullRzAtCrown,
      `expected crown inner Z (${crownInnerZ.toFixed(4)}m) <= skull rz (${skullRzAtCrown.toFixed(4)}m)`,
    );

    // 2. Multi-part handheld props and instruments have multiple constituent pieces
    const minArmRPieces = {
      lantern: 2 + 10,
      marigold: 2 + 4,
      coffee: 2 + 6,
      briefcase: 2 + 6,
      clipboard: 2 + 3,
    };
    for (const [prop, expectedMin] of Object.entries(minArmRPieces)) {
      const agent = agents.find((a) => a.def.prop === prop);
      assert.ok(agent, `expected NPC with prop ${prop}`);
      const armRCount = agent.pieces.filter((p) => p.slot === 4).length;
      assert.ok(
        armRCount >= expectedMin,
        `expected ${prop} NPC to have >= ${expectedMin} SLOT_ARM_R pieces, got ${armRCount}`,
      );
    }

    const guitarAgent = agents.find((a) => a.def.prop === 'guitar');
    assert.ok(guitarAgent, 'expected guitar NPC');
    assert.ok(
      guitarAgent.pieces.filter((p) => p.slot === 5).length >= 5 &&
        guitarAgent.pieces.filter((p) => p.slot === 0).length >= 4,
      'expected multi-part guitar assembly (body, soundhole, bridge, neck, headstock) on SLOT_PROP and strap on SLOT_BODY',
    );

    const maracasAgent = agents.find((a) => a.def.prop === 'maracas');
    assert.ok(maracasAgent, 'expected maracas NPC');
    assert.ok(
      maracasAgent.pieces.filter((p) => p.slot === 3).length >= 4 &&
        maracasAgent.pieces.filter((p) => p.slot === 4).length >= 4,
      'expected maracas gourds + wooden handles on both SLOT_ARM_L and SLOT_ARM_R',
    );

    // 3. Musician and waving right-hand world positions swing forward toward local -Z (in front of torso)
    const handBucketIndices = new Set(
      buckets
        .map((im, idx) => (im.geometry.type === 'SphereGeometry' ? idx : -1))
        .filter((idx) => idx >= 0),
    );
    const checkForwardHands = (agent, label) => {
      const camera = new THREE.PerspectiveCamera(65, 16 / 9, 0.1, 500);
      camera.position.set(agent.x, agent.floor + 1.6, -agent.north + 5);
      camera.lookAt(agent.x, agent.floor + 1.2, -agent.north);
      camera.updateMatrixWorld();
      camera.updateProjectionMatrix();

      sys.update(1.2, 0.016, camera, 1280, 720);
      // Local forward vector in world space for body yaw = agent.yaw is (-sin(yaw), 0, -cos(yaw))
      const fwdX = -Math.sin(agent.yaw);
      const fwdZ = -Math.cos(agent.yaw);
      const tmp = new THREE.Matrix4();
      const pos = new THREE.Vector3();
      let maxForwardDot = -Infinity;
      for (const idx of handBucketIndices) {
        const im = buckets[idx];
        for (let k = 0; k < im.count; k++) {
          im.getMatrixAt(k, tmp);
          pos.setFromMatrixPosition(tmp);
          const dx = pos.x - agent.x;
          const dz = pos.z - -agent.north;
          const distSq = dx * dx + dz * dz;
          if (distSq < 1.0 && pos.y > agent.floor + 0.5 && pos.y < agent.floor + 1.9) {
            const dot = dx * fwdX + dz * fwdZ;
            if (dot > maxForwardDot) maxForwardDot = dot;
          }
        }
      }
      assert.ok(
        maxForwardDot > 0.18,
        `expected ${label} hands in front of torso (forward dot > 0.18m), got ${maxForwardDot.toFixed(3)}m`,
      );
    };

    for (const prop of ['guitar', 'violin', 'trumpet', 'accordion', 'maracas']) {
      const musician = agents.find((a) => a.def.prop === prop);
      assert.ok(musician, `expected musician with ${prop}`);
      checkForwardHands(musician, prop);
    }

    const waver = agents.find(
      (a) => !['guitar', 'violin', 'trumpet', 'accordion', 'maracas'].includes(a.def.prop),
    );
    assert.ok(waver, 'expected non-instrument NPC for wave test');
    waver.waveTimer = 1.5;
    checkForwardHands(waver, 'waving NPC');

    sys.dispose();
  });
});

test('every trolley-infill-station has 2 runtime benches, 1 speaker, and 1 event, and zero outer corridors >= 150 m² are unpopulated', () => {
  const infillStations = district.overlays.filter((ov) => ov.kind === 'trolley-infill-station');
  assert.equal(
    infillStations.length,
    6,
    `expected 6 trolley-infill-station overlays, got ${infillStations.length}`,
  );

  for (const st of infillStations) {
    const { x0, x1, n0, n1 } = st.deck;
    const deckBenches = district.benches.filter(
      (b) =>
        b.runtime === true &&
        b.x >= x0 &&
        b.x <= x1 &&
        b.north >= n0 &&
        b.north <= n1 &&
        Math.abs(b.floor - st.floor) <= 0.5,
    );
    assert.ok(
      deckBenches.length >= 2,
      `infill station "${st.id}" expected >= 2 runtime benches inside deck, got ${deckBenches.length}`,
    );

    const deckSpeakers = district.speakers.filter(
      (s) =>
        s.theme === 'station_promenade' &&
        s.x >= x0 &&
        s.x <= x1 &&
        s.north >= n0 &&
        s.north <= n1 &&
        Math.abs(s.floor - st.floor) <= 1.0,
    );
    assert.ok(
      deckSpeakers.length >= 1,
      `infill station "${st.id}" expected >= 1 station_promenade speaker inside deck, got ${deckSpeakers.length}`,
    );

    const deckEvents = district.events.filter(
      (e) =>
        e.x >= x0 &&
        e.x <= x1 &&
        e.north >= n0 &&
        e.north <= n1 &&
        Math.abs(e.floor - st.floor) <= 1.0,
    );
    assert.ok(
      deckEvents.length >= 1,
      `infill station "${st.id}" expected >= 1 arrival path event inside deck, got ${deckEvents.length}`,
    );
  }

  const byRegion = new Map();
  const addRegionSurface = (name, area, type, raw) => {
    let rec = byRegion.get(name);
    if (!rec) {
      rec = { name, area: 0, walks: [], quads: [] };
      byRegion.set(name, rec);
    }
    rec.area += area;
    if (type === 'walk') rec.walks.push(raw);
    else rec.quads.push(raw);
  };

  for (const w of district.walks) {
    const area = Math.abs(w[2] - w[1]) * Math.abs(w[4] - w[3]);
    addRegionSurface(w[0], area, 'walk', w);
  }
  for (const q of district.quads) {
    const xs = [q[1], q[3], q[5], q[7]];
    const ns = [q[2], q[4], q[6], q[8]];
    let area = 0;
    for (let i = 0; i < 4; i++) {
      const j = (i + 1) % 4;
      area += xs[i] * ns[j] - xs[j] * ns[i];
    }
    addRegionSurface(q[0], Math.abs(area) * 0.5, 'quad', q);
  }

  const pointInPoly = (x, n, xs, ns) => {
    let inside = false;
    for (let i = 0, j = xs.length - 1; i < xs.length; j = i++) {
      const xi = xs[i];
      const ni = ns[i];
      const xj = xs[j];
      const nj = ns[j];
      if (ni > n !== nj > n && x < ((xj - xi) * (n - ni)) / (nj - ni) + xi) {
        inside = !inside;
      }
    }
    return inside;
  };

  const pointInRegion = (x, n, f, region, pad = 0.5, fTol = 2.0) => {
    for (const w of region.walks) {
      const x0 = Math.min(w[1], w[2]) - pad;
      const x1 = Math.max(w[1], w[2]) + pad;
      const n0 = Math.min(w[3], w[4]) - pad;
      const n1 = Math.max(w[3], w[4]) + pad;
      const f1 = typeof w[6] === 'number' ? w[6] : w[5];
      const fMin = Math.min(w[5], f1) - fTol;
      const fMax = Math.max(w[5], f1) + fTol;
      if (x >= x0 && x <= x1 && n >= n0 && n <= n1 && f >= fMin && f <= fMax) return true;
    }
    for (const q of region.quads) {
      const xs = [q[1], q[3], q[5], q[7]];
      const ns = [q[2], q[4], q[6], q[8]];
      const fMin = Math.min(q[9], q[10]) - fTol;
      const fMax = Math.max(q[9], q[10]) + fTol;
      if (f >= fMin && f <= fMax && pointInPoly(x, n, xs, ns)) return true;
    }
    return false;
  };

  const unpopulated = [];
  for (const region of byRegion.values()) {
    if (region.area < 150) continue;
    if (
      region.name.includes('Casa') ||
      region.name.includes('Stair') ||
      region.name.includes('Terrace')
    ) {
      continue;
    }
    const hasNpc = district.npcs.some((npc) =>
      npc.path.some(([x, n, f]) => pointInRegion(x, n, f, region)),
    );
    const hasSpeaker = district.speakers.some((s) => pointInRegion(s.x, s.north, s.floor, region));
    if (!hasNpc && !hasSpeaker) {
      unpopulated.push(`${region.name} (${region.area.toFixed(1)} m²)`);
    }
  }

  assert.deepEqual(
    unpopulated,
    [],
    `found unpopulated outer corridors >= 150 m²: ${unpopulated.join(', ')}`,
  );
});

test('articulated musician hand spheres and violin bow stay within geometric contact distance of SLOT_PROP grip targets across rhythm phases', () => {
  withMockDom(({ namesContainer }) => {
    const scene = new THREE.Scene();
    const sys = createNpcSystem(scene, namesContainer, { isIndexed: () => false });

    const batches = [];
    scene.traverse((obj) => {
      if (obj.isInstancedMesh) batches.push(obj);
    });
    assert.ok(
      batches.length > 0 && batches.length <= 28,
      `expected <= 28 InstancedMeshes, got ${batches.length}`,
    );

    const agents = sys.getAgents();
    const articulatedProps = new Set(['guitar', 'violin', 'trumpet', 'accordion']);
    const expectedArticulated = district.npcs.filter((n) => articulatedProps.has(n.prop)).length;
    const articulatedCount = agents.filter((a) => articulatedProps.has(a.def.prop)).length;
    assert.equal(
      articulatedCount,
      expectedArticulated,
      `expected ${expectedArticulated} articulated musician NPCs in district`,
    );

    const distPointToSeg = (p, a, b) => {
      const ab = b.clone().sub(a);
      const t = Math.max(0, Math.min(1, p.clone().sub(a).dot(ab) / ab.lengthSq()));
      return p.distanceTo(a.clone().addScaledVector(ab, t));
    };

    const distSegToSeg = (p1, q1, p2, q2) => {
      let best = Infinity;
      const tmp = new THREE.Vector3();
      for (let i = 0; i <= 20; i++) {
        tmp.lerpVectors(p1, q1, i / 20);
        const d = distPointToSeg(tmp, p2, q2);
        if (d < best) best = d;
      }
      return best;
    };

    const extractBodyLocalSlotMat = (agent, slot, expectedPos = null) => {
      const piece = agent.pieces.find((p) => p.slot === slot);
      assert.ok(piece, `expected piece on slot ${slot} for ${agent.def.id}`);
      const batch = batches[piece.bucketIndex];
      const invPiece = piece.localMatrix.clone().invert();
      const moving =
        agent.def.path.length >= 2 &&
        agent.def.speed > 0.05 &&
        agent.talkTimer <= 0 &&
        agent.greetTimer <= 0 &&
        agent.dwellTimer <= 0
          ? 1
          : 0;
      const rPhase = agent.isMusical ? agent.rhythmPhase : agent.stride;
      const bodyY =
        Math.abs(Math.sin(moving ? agent.stride : rPhase)) *
          (moving ? 0.032 : agent.isMusical ? 0.02 : 0.012) +
        agent.phrasePulse * 0.024;
      const bodyMat = new THREE.Matrix4().makeRotationY(agent.yaw);
      bodyMat.setPosition(agent.x, agent.floor + bodyY, -agent.north);
      const invBody = bodyMat.clone().invert();

      const instMat = new THREE.Matrix4();
      const slotMat = new THREE.Matrix4();
      const localMat = new THREE.Matrix4();
      const pos = new THREE.Vector3();

      let bestMat = null;
      let bestDist = Infinity;
      for (let k = 0; k < batch.count; k++) {
        batch.getMatrixAt(k, instMat);
        slotMat.multiplyMatrices(instMat, invPiece);
        localMat.multiplyMatrices(invBody, slotMat);
        pos.setFromMatrixPosition(localMat);
        if (expectedPos) {
          const d = pos.distanceTo(expectedPos);
          if (d < 1e-3) return localMat.clone();
        } else {
          const d = pos.length();
          if (d < 2.0 && d < bestDist) {
            bestDist = d;
            bestMat = localMat.clone();
          }
        }
      }
      assert.ok(bestMat, `could not locate packed slot ${slot} matrix for ${agent.def.id}`);
      return bestMat;
    };

    const leftArmOrigin = new THREE.Vector3(-0.23, 1.22, 0);
    const rightArmOrigin = new THREE.Vector3(0.23, 1.22, 0);
    const handLocalL = new THREE.Vector3(-0.02, -0.5, 0);
    const handLocalR = new THREE.Vector3(0.02, -0.5, 0);
    const phases = [0, Math.PI * 0.5, Math.PI, Math.PI * 1.5, Math.PI * 2, Math.PI * 3];

    for (const prop of ['guitar', 'violin', 'trumpet', 'accordion']) {
      const npc = agents.find((a) => a.def.prop === prop);
      assert.ok(npc, `expected NPC with prop=${prop}`);

      npc.talkTimer = 0;
      npc.waveTimer = 0;
      npc.greetTimer = 0;
      npc.dwellTimer = 0;
      npc.greetCooldown = 20;

      const camera = new THREE.PerspectiveCamera(45, 16 / 9, 0.1, 1400);
      camera.position.set(npc.x, npc.floor + 1.5, -npc.north + 4.0);
      camera.lookAt(npc.x, npc.floor + 1.1, -npc.north);
      camera.updateMatrixWorld();

      for (const phase of phases) {
        npc.rhythmPhase = phase;
        sys.update(0.5, 0, camera, 1280, 720);

        const armLMat = extractBodyLocalSlotMat(npc, 3, leftArmOrigin);
        const armRMat = extractBodyLocalSlotMat(npc, 4, rightArmOrigin);
        const propMat = extractBodyLocalSlotMat(npc, 5);

        const handL = handLocalL.clone().applyMatrix4(armLMat);
        const handR = handLocalR.clone().applyMatrix4(armRMat);

        if (prop === 'guitar') {
          const neckA = new THREE.Vector3(0, 0.14, 0).applyMatrix4(propMat);
          const neckB = new THREE.Vector3(0, 0.56, 0).applyMatrix4(propMat);
          const strumA = new THREE.Vector3(0, -0.1, -0.068).applyMatrix4(propMat);
          const strumB = new THREE.Vector3(0, 0.12, -0.068).applyMatrix4(propMat);
          const dL = distPointToSeg(handL, neckA, neckB);
          const dR = distPointToSeg(handR, strumA, strumB);
          assert.ok(
            dL <= 0.06,
            `guitar left hand must contact neck (<=0.06m) at phase=${phase.toFixed(2)}, got ${dL.toFixed(4)}m`,
          );
          assert.ok(
            dR <= 0.06,
            `guitar right hand must contact strum zone (<=0.06m) at phase=${phase.toFixed(2)}, got ${dR.toFixed(4)}m`,
          );
        } else if (prop === 'violin') {
          const neckA = new THREE.Vector3(0, 0.12, 0).applyMatrix4(propMat);
          const neckB = new THREE.Vector3(0, 0.36, 0).applyMatrix4(propMat);
          const bodyA = new THREE.Vector3(0, -0.14, 0).applyMatrix4(propMat);
          const bodyB = new THREE.Vector3(0, 0.14, 0).applyMatrix4(propMat);
          const bowA = new THREE.Vector3(-0.38, -0.46, -0.05).applyMatrix4(armRMat);
          const bowB = new THREE.Vector3(0.1, -0.46, -0.05).applyMatrix4(armRMat);
          const dL = distPointToSeg(handL, neckA, neckB);
          const dBow = distSegToSeg(bowA, bowB, bodyA, bodyB);
          assert.ok(
            dL <= 0.06,
            `violin left hand must contact neck (<=0.06m) at phase=${phase.toFixed(2)}, got ${dL.toFixed(4)}m`,
          );
          assert.ok(
            dBow <= 0.05,
            `violin bow must align with strings (<=0.05m) at phase=${phase.toFixed(2)}, got ${dBow.toFixed(4)}m`,
          );
        } else if (prop === 'trumpet') {
          const tubeA = new THREE.Vector3(0, -0.19, 0).applyMatrix4(propMat);
          const tubeB = new THREE.Vector3(0, 0.19, 0).applyMatrix4(propMat);
          const dL = distPointToSeg(handL, tubeA, tubeB);
          const dR = distPointToSeg(handR, tubeA, tubeB);
          assert.ok(
            dL <= 0.065 && dR <= 0.065,
            `trumpet hands must contact tube (<=0.065m) at phase=${phase.toFixed(2)}, got L=${dL.toFixed(4)}m R=${dR.toFixed(4)}m`,
          );
        } else if (prop === 'accordion') {
          const scaleX = new THREE.Vector3().setFromMatrixScale(propMat).x;
          const capL = new THREE.Box3(
            new THREE.Vector3(-0.23 * scaleX, 1.04 - 0.17, -0.26 - 0.095),
            new THREE.Vector3(-0.15 * scaleX, 1.04 + 0.17, -0.26 + 0.095),
          );
          const capR = new THREE.Box3(
            new THREE.Vector3(0.15 * scaleX, 1.04 - 0.17, -0.26 - 0.095),
            new THREE.Vector3(0.23 * scaleX, 1.04 + 0.17, -0.26 + 0.095),
          );
          const dL = capL.distanceToPoint(handL);
          const dR = capR.distanceToPoint(handR);
          assert.ok(
            dL <= 0.02 && dR <= 0.02,
            `accordion hands must track end-caps with zero air gap (<=0.02m) at phase=${phase.toFixed(2)} (scaleX=${scaleX.toFixed(2)}), got L=${dL.toFixed(4)}m R=${dR.toFixed(4)}m`,
          );
        }
      }
    }

    sys.dispose();
  });
});

test('all 95 prop-carrying and accordion NPCs route waves to empty left arm, hold carry poses, nod for maracas, and support lowered accordions during dialogue', () => {
  withMockDom(({ namesContainer }) => {
    const scene = new THREE.Scene();
    const sys = createNpcSystem(scene, namesContainer, { isIndexed: () => false });
    const agents = sys.getAgents();

    const batches = [];
    const coatBatches = [];
    scene.traverse((obj) => {
      if (obj.isInstancedMesh) {
        batches.push(obj);
        if (obj.instanceColor) coatBatches.push(obj);
      }
    });
    assert.ok(
      batches.length > 0 && batches.length <= 28,
      `expected <= 28 InstancedMesh buckets, got ${batches.length}`,
    );
    assert.equal(coatBatches.length, 3, 'expected exactly 3 coatMat InstancedMesh buckets');

    const extractSlotTransform = (agent, slot, expectedLocalPos) => {
      const piece = agent.pieces.find((p) => p.slot === slot);
      assert.ok(piece, `expected piece on slot ${slot} for ${agent.id}`);
      const batch = batches[piece.bucketIndex];
      const invPiece = piece.localMatrix.clone().invert();
      const moving =
        agent.isMoving &&
        agent.talkTimer <= 0 &&
        agent.greetTimer <= 0 &&
        agent.reactTimer <= 0 &&
        agent.dwellTimer <= 0 &&
        agent.yieldTimer <= 0
          ? 1
          : 0;
      const rPhase = agent.isMusical ? agent.rhythmPhase : agent.stride;
      const sitBlend = agent.sitBlend ?? 0;
      const bodyY =
        Math.abs(Math.sin(moving ? agent.stride : rPhase)) *
          (moving ? 0.032 : agent.isMusical ? 0.02 : 0.012) *
          (1 - sitBlend) -
        (agent.sitDrop ?? 0) * sitBlend +
        agent.phrasePulse * 0.024 * (1 - 0.5 * sitBlend);
      const bodyMat = new THREE.Matrix4().makeRotationY(agent.yaw);
      bodyMat.setPosition(agent.x, agent.floor + bodyY, -agent.north);
      const invBody = bodyMat.clone().invert();

      const instMat = new THREE.Matrix4();
      const slotMat = new THREE.Matrix4();
      const localMat = new THREE.Matrix4();
      const pos = new THREE.Vector3();
      const quat = new THREE.Quaternion();
      const scale = new THREE.Vector3();
      const euler = new THREE.Euler(0, 0, 0, 'XYZ');

      for (let k = 0; k < batch.count; k++) {
        batch.getMatrixAt(k, instMat);
        slotMat.multiplyMatrices(instMat, invPiece);
        localMat.multiplyMatrices(invBody, slotMat);
        localMat.decompose(pos, quat, scale);
        if (pos.distanceTo(expectedLocalPos) < 1e-3) {
          euler.setFromRotationMatrix(localMat, 'XYZ');
          return { pos: pos.clone(), euler, scale };
        }
      }
      assert.fail(`could not locate slot ${slot} matrix for ${agent.id}`);
    };

    const leftArmPos = new THREE.Vector3(-0.23, 1.22, 0);
    const rightArmPos = new THREE.Vector3(0.23, 1.22, 0);
    const armRPropNames = new Set(['lantern', 'coffee', 'marigold', 'clipboard', 'briefcase']);

    // 1. Verify arm occupancy classification across all district NPCs
    const expectedRightOnly = district.npcs.filter((n) => armRPropNames.has(n.prop)).length;
    const rightOnlyCarriers = agents.filter((a) => armRPropNames.has(a.def.prop));
    const violinists = agents.filter((a) => a.def.prop === 'violin');
    const maracasPlayers = agents.filter((a) => a.def.prop === 'maracas');
    const accordionPlayers = agents.filter((a) => a.def.prop === 'accordion');
    assert.equal(
      rightOnlyCarriers.length,
      expectedRightOnly,
      `expected ${expectedRightOnly} right-only prop carriers`,
    );
    assert.equal(violinists.length, 9, 'expected 9 violinists');
    assert.equal(maracasPlayers.length, 3, 'expected 3 maracas players');
    assert.equal(accordionPlayers.length, 5, 'expected 5 accordionists');

    for (const a of rightOnlyCarriers) {
      assert.equal(a.hasArmRProp, true, `${a.id} must classify hasArmRProp=true`);
      assert.equal(a.hasArmLProp, false, `${a.id} must classify hasArmLProp=false`);
      assert.equal(a.waveSide, -1, `${a.id} must route waves to left arm (-1)`);
    }
    for (const a of violinists) {
      assert.equal(a.hasArmRProp, true, `${a.id} must classify hasArmRProp=true`);
      assert.equal(a.hasArmLProp, false, `${a.id} must classify hasArmLProp=false`);
      assert.equal(a.waveSide, 0, `${a.id} must suppress overhead arm waving (0)`);
    }
    for (const a of maracasPlayers) {
      assert.equal(a.hasArmRProp, true, `${a.id} must classify hasArmRProp=true`);
      assert.equal(a.hasArmLProp, true, `${a.id} must classify hasArmLProp=true`);
      assert.equal(a.waveSide, 0, `${a.id} must suppress overhead arm waving (0)`);
    }
    for (const a of accordionPlayers) {
      assert.equal(a.hasArmRProp, false, `${a.id} must classify hasArmRProp=false`);
      assert.equal(a.hasArmLProp, false, `${a.id} must classify hasArmLProp=false`);
      assert.equal(a.waveSide, 1, `${a.id} must wave free right arm (+1)`);
      assert.ok(
        a.pieces.filter((p) => p.slot === 0).length >= 5,
        `${a.id} must include shoulder straps on SLOT_BODY`,
      );
    }

    const focusCamera = (npc) => {
      const camera = new THREE.PerspectiveCamera(45, 16 / 9, 0.1, 1400);
      camera.position.set(npc.x, npc.floor + 1.5, -npc.north + 4.0);
      camera.lookAt(npc.x, npc.floor + 1.1, -npc.north);
      camera.updateMatrixWorld();
      return camera;
    };

    // 2. All right-hand prop carriers (excluding violinists) wave SLOT_ARM_L and keep SLOT_ARM_R out of overhead wave arc
    for (const npc of rightOnlyCarriers) {
      npc.dwellTimer = 0;
      npc.greetTimer = 0;
      npc.greetCooldown = 20;
      npc.reactTimer = 0;
      npc.yieldTimer = 0;
      sys.talk(npc, npc.x, npc.north + 2.0);
      const camera = focusCamera(npc);
      sys.update(0.35, 0.05, camera, 1280, 720);
      const leftArm = extractSlotTransform(npc, 3, leftArmPos).euler;
      const rightArm = extractSlotTransform(npc, 4, rightArmPos).euler;
      assert.ok(
        leftArm.x > 1.9,
        `${npc.id} (${npc.def.prop}) must wave SLOT_ARM_L when waveTimer > 0, got L.x=${leftArm.x}`,
      );
      assert.ok(
        rightArm.x < 1.5,
        `${npc.id} (${npc.def.prop}) must keep SLOT_ARM_R out of overhead wave arc, got R.x=${rightArm.x}`,
      );
      npc.talkTimer = 0;
      npc.waveTimer = 0;
    }

    // 2b. All 8 violinists keep both arms lowered near the parked violin and apply waveNod head-nod greeting during dialogue
    const violinRestPos = new THREE.Vector3(-0.26, 0.8, -0.08);
    const leftHandOffset = new THREE.Vector3(-0.02, -0.5, 0);
    for (const npc of violinists) {
      npc.dwellTimer = 0;
      npc.greetTimer = 0;
      npc.greetCooldown = 20;
      npc.reactTimer = 0;
      npc.yieldTimer = 0;
      npc.headPitch = 0;
      sys.talk(npc, npc.x, npc.north + 2.0);
      const camera = focusCamera(npc);

      // Normal motion (dt > 0) with waveTimer > 0
      const tWave = 0.35;
      const dtWave = 0.05;
      sys.update(tWave, dtWave, camera, 1280, 720);
      const leftSlot = extractSlotTransform(npc, 3, leftArmPos);
      const rightSlot = extractSlotTransform(npc, 4, rightArmPos);
      const parkedViolin = extractSlotTransform(npc, 5, violinRestPos);
      const expectedIdleRx = Math.sin(tWave * 2.2 + npc.stride) * 0.08;
      assert.ok(
        Math.abs(leftSlot.euler.x - expectedIdleRx) < 1e-3 &&
          Math.abs(leftSlot.euler.z - -0.12) < 1e-3,
        `talking violinist ${npc.id} left arm must stay at relaxed idle sway during waveTimer > 0, got rx=${leftSlot.euler.x} rz=${leftSlot.euler.z}`,
      );
      assert.ok(
        Math.abs(rightSlot.euler.x - expectedIdleRx) < 1e-3 &&
          Math.abs(rightSlot.euler.z - 0.12) < 1e-3,
        `talking violinist ${npc.id} right arm must stay at relaxed idle sway during waveTimer > 0, got rx=${rightSlot.euler.x} rz=${rightSlot.euler.z}`,
      );
      const leftArmMat = new THREE.Matrix4()
        .makeRotationFromEuler(leftSlot.euler)
        .setPosition(leftSlot.pos);
      const leftHandPos = leftHandOffset.clone().applyMatrix4(leftArmMat);
      const handToViolinDist = leftHandPos.distanceTo(parkedViolin.pos);
      assert.ok(
        handToViolinDist < 0.2,
        `talking violinist ${npc.id} left hand must stay near parked violin (<0.20m), got ${handToViolinDist.toFixed(3)}m`,
      );
      const expectedWaveNod = Math.sin(tWave * 7.0 + npc.stride) * 0.12 + 0.08;
      const expectedTargetPitch = Math.max(
        -0.35,
        Math.min(0.55, Math.sin(tWave * 5.2 + npc.stride + 0.4) * 0.11 + 0.06 + expectedWaveNod),
      );
      const expectedHeadPitch = expectedTargetPitch * Math.min(1, dtWave * 10);
      assert.ok(
        Math.abs(npc.headPitch - expectedHeadPitch) < 1e-3,
        `talking violinist ${npc.id} must apply waveNod head-nod under normal motion, expected ${expectedHeadPitch.toFixed(4)} got ${npc.headPitch.toFixed(4)}`,
      );

      // Reduced Motion (dt = 0, interactDt = 0.05) with waveTimer > 0
      npc.headPitch = 0;
      sys.talk(npc, npc.x, npc.north + 2.0);
      for (let f = 0; f < 25; f++) {
        sys.update(1.0, 0, camera, 1280, 720, null, 0.05);
      }
      const rmLeftSlot = extractSlotTransform(npc, 3, leftArmPos);
      const rmRightSlot = extractSlotTransform(npc, 4, rightArmPos);
      const rmViolin = extractSlotTransform(npc, 5, violinRestPos);
      assert.ok(
        Math.abs(rmLeftSlot.euler.x) < 0.2 && Math.abs(rmRightSlot.euler.x) < 0.2,
        `talking violinist ${npc.id} must keep both arms lowered under Reduced Motion, got L=${rmLeftSlot.euler.x} R=${rmRightSlot.euler.x}`,
      );
      const rmLeftArmMat = new THREE.Matrix4()
        .makeRotationFromEuler(rmLeftSlot.euler)
        .setPosition(rmLeftSlot.pos);
      const rmHandDist = leftHandOffset.clone().applyMatrix4(rmLeftArmMat).distanceTo(rmViolin.pos);
      assert.ok(
        rmHandDist < 0.2,
        `talking violinist ${npc.id} left hand must stay near parked violin under Reduced Motion (<0.20m), got ${rmHandDist.toFixed(3)}m`,
      );
      assert.ok(
        Math.abs(npc.headPitch - 0.2) < 0.02,
        `talking violinist ${npc.id} must apply steady 0.20 rad head-nod under Reduced Motion (0.06 talk + 0.14 waveNod), got ${npc.headPitch.toFixed(3)}`,
      );

      // After waveTimer expires while talkTimer > 0 -> arms remain relaxed; once talkTimer = 0 -> playing pose resumes
      npc.waveTimer = 0;
      const tPostWave = 0.6;
      sys.update(tPostWave, 0.05, camera, 1280, 720);
      const postWaveLeft = extractSlotTransform(npc, 3, leftArmPos).euler;
      const postWaveRight = extractSlotTransform(npc, 4, rightArmPos).euler;
      const expectedPostIdleRx = Math.sin(tPostWave * 2.2 + npc.stride) * 0.08;
      assert.ok(
        Math.abs(postWaveLeft.x - expectedPostIdleRx) < 1e-3 &&
          Math.abs(postWaveRight.x - expectedPostIdleRx) < 1e-3,
        `talking violinist ${npc.id} arms must stay in relaxed idle sway after waveTimer expires, got L=${postWaveLeft.x} R=${postWaveRight.x}`,
      );

      npc.talkTimer = 0;
      sys.update(0.7, 0.05, camera, 1280, 720);
      const resumedLeft = extractSlotTransform(npc, 3, leftArmPos).euler;
      const resumedRight = extractSlotTransform(npc, 4, rightArmPos).euler;
      assert.ok(
        resumedLeft.x > 1.5 && resumedRight.x > 1.4,
        `violinist ${npc.id} must return to playing pose once talkTimer reaches 0, got L=${resumedLeft.x} R=${resumedRight.x}`,
      );
    }

    // 3. All 3 maracas players keep both arms lowered during dialogue and apply a head-nod greeting
    for (const npc of maracasPlayers) {
      npc.dwellTimer = 0;
      npc.greetTimer = 0;
      npc.greetCooldown = 20;
      npc.headPitch = 0;
      sys.talk(npc, npc.x, npc.north + 2.0);
      const camera = focusCamera(npc);
      for (let f = 0; f < 25; f++) {
        sys.update(1.0, 0, camera, 1280, 720, null, 0.05);
      }
      const leftArm = extractSlotTransform(npc, 3, leftArmPos).euler;
      const rightArm = extractSlotTransform(npc, 4, rightArmPos).euler;
      assert.ok(
        Math.abs(leftArm.x) < 0.2 && Math.abs(rightArm.x) < 0.2,
        `talking maracas ${npc.id} must keep both arms lowered, got L=${leftArm.x} R=${rightArm.x}`,
      );
      assert.ok(
        Math.abs(npc.headPitch - 0.2) < 0.02,
        `talking maracas ${npc.id} must apply steady 0.20 rad head-nod under Reduced Motion (0.06 talk + 0.14 waveNod), got ${npc.headPitch.toFixed(3)}`,
      );
      npc.talkTimer = 0;
      npc.waveTimer = 0;
    }

    // 4. All lantern, coffee, and clipboard carriers maintain forward carry poses while walking, idle, and after waveTimer expires during dialogue
    const carryExpectations = {
      lantern: { minRx: 0.7, maxRx: 0.94, rz: 0.14 },
      coffee: { minRx: 0.78, maxRx: 0.98, rz: -0.18 },
      clipboard: { minRx: 0.95, maxRx: 1.15, rz: -0.22 },
    };
    for (const [prop, spec] of Object.entries(carryExpectations)) {
      const expectedCount = district.npcs.filter((n) => n.prop === prop).length;
      const carriers = agents.filter((a) => a.def.prop === prop);
      assert.equal(carriers.length, expectedCount, `expected ${expectedCount} ${prop} carriers`);
      for (const npc of carriers) {
        const camera = focusCamera(npc);
        // Idle / dialogue after waveTimer expires
        sys.talk(npc, npc.x, npc.north + 2.0);
        npc.waveTimer = 0;
        sys.update(0.8, 0.05, camera, 1280, 720);
        const talkRight = extractSlotTransform(npc, 4, rightArmPos).euler;
        assert.ok(
          talkRight.x >= spec.minRx &&
            talkRight.x <= spec.maxRx &&
            Math.abs(talkRight.z - spec.rz) < 1e-3,
          `${npc.id} (${prop}) must hold forward carry pose during dialogue, got rx=${talkRight.x} rz=${talkRight.z}`,
        );
        // dt === 0 reduced-motion freeze
        sys.update(0.8, 0, camera, 1280, 720);
        const frozenRight = extractSlotTransform(npc, 4, rightArmPos).euler;
        assert.ok(
          Math.abs(frozenRight.x - talkRight.x) < 1e-6,
          `${npc.id} (${prop}) carry pose must freeze cleanly at dt=0`,
        );
        // Non-talk walk/idle state (skip singer-lantern music override check when talkT === 0)
        npc.talkTimer = 0;
        npc.dwellTimer = 0;
        npc.greetTimer = 0;
        npc.reactTimer = 0;
        npc.yieldTimer = 0;
        if (npc.def.sound !== 'singer') {
          sys.update(0.9, 0.05, camera, 1280, 720);
          const roamRight = extractSlotTransform(npc, 4, rightArmPos).euler;
          assert.ok(
            roamRight.x >= spec.minRx &&
              roamRight.x <= spec.maxRx &&
              Math.abs(roamRight.z - spec.rz) < 1e-3,
            `${npc.id} (${prop}) must hold forward carry pose while roaming/idle, got rx=${roamRight.x} rz=${roamRight.z}`,
          );
        }
      }
    }

    // 5. All briefcase and marigold carriers keep lowered carry poses clear of head when not performing music
    const expectedLowered = district.npcs.filter(
      (n) => n.prop === 'briefcase' || n.prop === 'marigold',
    ).length;
    const loweredCarriers = agents.filter(
      (a) => a.def.prop === 'briefcase' || a.def.prop === 'marigold',
    );
    assert.equal(
      loweredCarriers.length,
      expectedLowered,
      `expected ${expectedLowered} briefcase + marigold carriers`,
    );
    for (const npc of loweredCarriers) {
      const camera = focusCamera(npc);
      sys.talk(npc, npc.x, npc.north + 2.0);
      sys.update(0.45, 0.05, camera, 1280, 720);
      const rightArm = extractSlotTransform(npc, 4, rightArmPos).euler;
      assert.ok(
        Math.abs(rightArm.x) < 0.25 && Math.abs(rightArm.z - 0.12) < 1e-3,
        `${npc.id} (${npc.def.prop}) must stay in natural lowered carry pose during left-arm wave, got rx=${rightArm.x} rz=${rightArm.z}`,
      );
      npc.talkTimer = 0;
      npc.waveTimer = 0;
    }

    // 6. All 5 accordionists lower SLOT_PROP with scaleX=1.0 and brace with SLOT_ARM_L during talkTimer > 0, then restore playing pose
    const accRestPos = new THREE.Vector3(-0.03, 0.84, -0.25);
    const accPlayPos = new THREE.Vector3(0, 1.04, -0.26);
    for (const npc of accordionPlayers) {
      const camera = focusCamera(npc);
      npc.rhythmPhase = 0.7;
      sys.talk(npc, npc.x, npc.north + 2.0);
      sys.update(0.4, 0.05, camera, 1280, 720);
      const restProp = extractSlotTransform(npc, 5, accRestPos);
      const leftArm = extractSlotTransform(npc, 3, leftArmPos).euler;
      const rightArm = extractSlotTransform(npc, 4, rightArmPos).euler;
      assert.ok(
        Math.abs(restProp.scale.x - 1.0) < 1e-4 && restProp.pos.y < 0.9,
        `accordionist ${npc.id} must lower SLOT_PROP below chest height with scaleX=1.0, got y=${restProp.pos.y} scaleX=${restProp.scale.x}`,
      );
      assert.ok(
        Math.abs(leftArm.x - 0.58) < 1e-3 && Math.abs(leftArm.z - 0.06) < 1e-3,
        `accordionist ${npc.id} must brace lowered accordion with SLOT_ARM_L, got rx=${leftArm.x} rz=${leftArm.z}`,
      );
      assert.ok(
        rightArm.x > 1.9,
        `accordionist ${npc.id} must wave free SLOT_ARM_R during talkTimer, got rx=${rightArm.x}`,
      );

      // Resume playing pose when talkTimer === 0
      npc.talkTimer = 0;
      npc.waveTimer = 0;
      npc.rhythmPhase = 0.8;
      sys.update(0.5, 0, camera, 1280, 720);
      const playProp = extractSlotTransform(npc, 5, accPlayPos);
      const expectedScaleX = 1.0 + Math.sin(0.8 * 0.5) * 0.24;
      assert.ok(
        Math.abs(playProp.scale.x - expectedScaleX) < 1e-3,
        `accordionist ${npc.id} must restore bellows oscillation when talkTimer === 0, got ${playProp.scale.x} vs ${expectedScaleX}`,
      );
    }

    sys.dispose();
  });
});

test('EVENT_REACTION_BADGES is frozen and reactToCelebration / reactToTransitArrival set non-empty badges on all reacting NPCs including instrument-holding musicians', () => {
  assert.ok(Object.isFrozen(EVENT_REACTION_BADGES), 'EVENT_REACTION_BADGES must be frozen');

  const expectedKinds = [
    'firework_festive',
    'firework_warm',
    'lanterns',
    'shrine_lanterns',
    'alebrije_swoop',
    'concert_finale',
    'guitar_serenade',
    'station_bell',
    'crystal_shimmer',
    'tunnel_glow',
    'petal_whirl',
    'confetti_swirl',
    'supermarket_chime',
    'meeting_slide',
    'trolley',
    'cablecar',
  ];
  for (const kind of expectedKinds) {
    assert.ok(
      typeof EVENT_REACTION_BADGES[kind] === 'string' && EVENT_REACTION_BADGES[kind].length > 0,
      `expected non-empty badge for ${kind}`,
    );
  }
  for (const ev of district.events) {
    assert.ok(
      Object.hasOwn(EVENT_REACTION_BADGES, ev.effect),
      `missing EVENT_REACTION_BADGES entry for district event effect ${ev.effect}`,
    );
  }

  withMockDom(({ namesContainer }) => {
    const scene = new THREE.Scene();
    const sys = createNpcSystem(scene, namesContainer, { isIndexed: () => false });
    const agents = sys.getAgents();
    const instrumentProps = new Set(['guitar', 'violin', 'trumpet', 'accordion', 'maracas']);
    const expectedMusicians = district.npcs.filter((n) => instrumentProps.has(n.prop)).length;
    const musicians = agents.filter((a) => a.hasInstrument);
    assert.equal(
      musicians.length,
      expectedMusicians,
      `expected ${expectedMusicians} instrument-holding musicians`,
    );

    const musician = musicians[0];
    const camera = new THREE.PerspectiveCamera(50, 16 / 9, 0.1, 1400);
    camera.position.set(musician.x, musician.floor + 1.6, -musician.north + 5);
    camera.lookAt(musician.x, musician.floor + 1.2, -musician.north);
    camera.updateMatrixWorld();

    // Celebration sets badge without overwriting getLastEmoteReaction
    const count = sys.reactToCelebration(
      'concert_finale',
      musician.x + 2,
      musician.north + 2,
      musician.floor,
    );
    assert.ok(count >= 1, 'expected musician to react to concert_finale');
    assert.equal(musician.reactionBadge, EVENT_REACTION_BADGES.concert_finale);
    assert.ok(musician.reactionBadgeTimer > 0, 'expected positive reactionBadgeTimer');
    assert.equal(
      sys.getLastEmoteReaction(),
      null,
      'reactToCelebration must not overwrite getLastEmoteReaction',
    );

    // Reduced Motion (dt === 0) renders static badge without float offset
    sys.update(0.1, 0, camera, 1440, 900);
    assert.ok(musician.reactionEl, 'expected pooled reactionEl to mount');
    assert.equal(musician.reactionEl.textContent, EVENT_REACTION_BADGES.concert_finale);
    assert.equal(musician.reactionEl.hidden, false);

    // Transit arrival sets badge on instrument-holding musician as well
    musician.reactCooldown = 0;
    musician.reactionBadge = '';
    musician.reactionBadgeTimer = 0;
    const transitCount = sys.reactToTransitArrival(
      'cablecar',
      musician.x + 2,
      musician.north + 2,
      musician.floor,
    );
    assert.ok(transitCount >= 1, 'expected musician to react to cablecar arrival');
    assert.equal(musician.reactionBadge, EVENT_REACTION_BADGES.cablecar);
    assert.ok(musician.reactionBadgeTimer > 0, 'expected positive transit reactionBadgeTimer');

    sys.dispose();
  });
});

test('aerial and transit vertical tolerances reach adjacent balconies and terraces while keeping local bursts and emotes at 1.8m', () => {
  const probeNpc = cloneNpcWithPath('npc-cafe-marigold-gtr', [[0, 0, 5.0]]);
  withSyntheticNpcs([probeNpc], () => {
    withMockDom(({ namesContainer }) => {
      const scene = new THREE.Scene();
      const sys = createNpcSystem(scene, namesContainer, { isIndexed: () => false });
      const agent = sys.getAgents()[0];
      const resetAgent = () => {
        agent.reactCooldown = 0;
        agent.reactTimer = 0;
        agent.reactionBadge = '';
        agent.reactionBadgeTimer = 0;
      };

      // Emotes stay at 1.8m
      assert.equal(sys.reactToEmote('wave', 2, 0, 5.0 + 3.0), 0);
      resetAgent();
      assert.equal(sys.reactToEmote('wave', 2, 0, 5.0 + 1.5), 1);

      // Local ground bursts stay at 1.8m
      for (const localKind of [
        'crystal_shimmer',
        'tunnel_glow',
        'petal_whirl',
        'confetti_swirl',
        'supermarket_chime',
        'meeting_slide',
      ]) {
        resetAgent();
        assert.equal(
          sys.reactToCelebration(localKind, 2, 0, 5.0 + 3.0),
          0,
          `${localKind} must reject NPC 3.0m away vertically`,
        );
        resetAgent();
        assert.equal(
          sys.reactToCelebration(localKind, 2, 0, 5.0 + 1.5),
          1,
          `${localKind} must accept NPC 1.5m away vertically`,
        );
      }

      // Aerial sky and bell events use 15m vertical tolerance
      for (const aerialKind of [
        'firework_festive',
        'firework_warm',
        'lanterns',
        'shrine_lanterns',
        'alebrije_swoop',
        'concert_finale',
        'station_bell',
        'guitar_serenade',
      ]) {
        resetAgent();
        assert.equal(
          sys.reactToCelebration(aerialKind, 2, 0, 5.0 + 14.0),
          1,
          `${aerialKind} must reach NPC 14.0m away vertically`,
        );
        assert.equal(agent.reactionBadge, EVENT_REACTION_BADGES[aerialKind]);
        resetAgent();
        assert.equal(
          sys.reactToCelebration(aerialKind, 2, 0, 5.0 + 16.0),
          0,
          `${aerialKind} must reject NPC 16.0m away vertically`,
        );
      }

      // Transit arrivals use 10m vertical tolerance
      for (const transitKind of ['trolley', 'cablecar']) {
        resetAgent();
        assert.equal(
          sys.reactToTransitArrival(transitKind, 2, 0, 5.0 + 9.0),
          1,
          `${transitKind} must reach NPC 9.0m away vertically`,
        );
        assert.equal(agent.reactionBadge, EVENT_REACTION_BADGES[transitKind]);
        resetAgent();
        assert.equal(
          sys.reactToTransitArrival(transitKind, 2, 0, 5.0 + 11.0),
          0,
          `${transitKind} must reject NPC 11.0m away vertically`,
        );
      }

      sys.dispose();
    });
  });

  // Spatial audit: all 6 adjacent balcony and terrace events reach at least one reacting NPC across patrol waypoints
  const balconyEventIds = [
    'evt-lower-cross-north',
    'evt-hillside-climb',
    'evt-hillside-high',
    'evt-hill-east-step-t2',
    'evt-station-balcony-w-t2',
    'evt-station-balcony-e-t3',
  ];
  withMockDom(({ namesContainer }) => {
    const scene = new THREE.Scene();
    const sys = createNpcSystem(scene, namesContainer, { isIndexed: () => false });
    const agents = sys.getAgents();

    for (const id of balconyEventIds) {
      const ev = district.events.find((e) => e.id === id);
      assert.ok(ev, `expected event ${id} in shared/district.json`);
      let maxReacted = 0;
      const maxWaypoints = Math.max(...agents.map((a) => a.def.path?.length || 1));
      for (let wp = 0; wp < maxWaypoints; wp++) {
        for (const a of agents) {
          const pts = a.def.path;
          const pt = pts && pts.length > 0 ? pts[wp % pts.length] : [a.x, a.north, a.floor];
          a.x = pt[0];
          a.north = pt[1];
          a.floor = pt[2];
          a.reactCooldown = 0;
          a.reactTimer = 0;
          a.talkTimer = 0;
          a.reactionBadge = '';
          a.reactionBadgeTimer = 0;
        }
        const reacted = sys.reactToCelebration(ev.effect, ev.x, ev.north, ev.floor);
        if (reacted > maxReacted) maxReacted = reacted;
        if (maxReacted > 0) break;
      }
      assert.ok(
        maxReacted >= 1,
        `expected adjacent balcony/terrace event ${id} (${ev.effect}) to reach >= 1 reacting NPC`,
      );
    }

    sys.dispose();
  });
});

test('all NPCs track regionName/enclosed and enforce enclosure isolation across reactions, greetings, yielding, and gaze', () => {
  // 1. Shared zero-allocation enclosuresMatch truth table
  assert.equal(enclosuresMatch(false, 'Plaza of Memories', false, 'Belfry Court'), true);
  assert.equal(enclosuresMatch(0, 'Plaza of Memories', 0, 'Belfry Court'), true);
  assert.equal(enclosuresMatch(false, 'Plaza of Memories', true, 'Café Marigold'), false);
  assert.equal(enclosuresMatch(true, 'Café Marigold', false, 'Plaza of Memories'), false);
  assert.equal(enclosuresMatch(true, 'Café Marigold', true, 'Café Marigold'), true);
  assert.equal(enclosuresMatch(1, 'Café Marigold', 1, 'Café Marigold'), true);
  assert.equal(enclosuresMatch(true, 'Café Marigold', true, 'Palacio de los Recuerdos'), false);
  assert.equal(enclosuresMatch(1, 'Café Marigold', 1, 'Palacio de los Recuerdos'), false);

  withMockDom(({ namesContainer }) => {
    // 2. Every district NPC (including all non-musical NPCs) exposes accurate regionName and enclosed after indexing
    assert.notEqual(floorAt(0, 74, 0.9), undefined);
    assert.equal(isIndexed(), true);
    const districtScene = new THREE.Scene();
    const districtSys = createNpcSystem(districtScene, namesContainer, {
      planTimeBudgetMs: 1000,
    });
    const camera = new THREE.PerspectiveCamera(50, 16 / 9, 0.1, 1400);
    camera.position.set(0, 5, 20);
    camera.lookAt(0, 1, 0);
    camera.updateMatrixWorld();

    for (let f = 0; f < 20 && !districtSys.isPlanningComplete(); f++) {
      districtSys.update((f + 1) * (1 / 60), 0, camera, 1440, 900);
    }
    const districtAgents = districtSys.getAgents();
    assert.equal(districtAgents.length, district.npcs.length);
    let nonMusicalCount = 0;
    let enclosedNonMusicalCount = 0;
    for (const a of districtAgents) {
      const expectedRegion = regionAt(a.x, a.north, a.floor)?.[0] ?? '';
      const expectedEnclosed = isEnclosedLocation({ regionName: expectedRegion });
      assert.equal(
        a.regionName,
        expectedRegion,
        `expected accurate regionName for ${a.id} (isMusical=${a.isMusical})`,
      );
      assert.equal(
        a.enclosed,
        expectedEnclosed,
        `expected accurate enclosed flag for ${a.id} (isMusical=${a.isMusical})`,
      );
      if (!a.isMusical) {
        nonMusicalCount += 1;
        if (a.enclosed) enclosedNonMusicalCount += 1;
      }
    }
    assert.ok(nonMusicalCount >= 74, `expected >= 74 non-musical NPCs, got ${nonMusicalCount}`);
    assert.ok(
      enclosedNonMusicalCount > 0,
      `expected enclosed non-musical NPCs, got ${enclosedNonMusicalCount}`,
    );
    districtSys.dispose();

    // 3. Synthetic cross-wall verification for applySocialReaction, peer greetings, yielding, gaze, and moving non-musical sync
    // Layout along x at north=0, floor=0:
    //   x < 10       -> 'Plaza of Memories' (outdoor)
    //   10 <= x < 20 -> 'Café Marigold' (enclosed room A)
    //   x >= 20      -> 'Palacio de los Recuerdos' (enclosed room B)
    const mockRegionAt = (x) => {
      if (x < 10) return ['Plaza of Memories'];
      if (x < 20) return ['Café Marigold'];
      return ['Palacio de los Recuerdos'];
    };

    const makeNpc = (id, path, speed = 0) => ({
      id,
      name: id,
      role: 'Barista',
      color: '#ff9d42',
      hat: 'none',
      prop: 'coffee',
      sound: 'coffee',
      floor: path[0][2],
      speed,
      path,
      lines: ['Hola'],
    });

    const synthNpcs = [
      // Stationary outdoor NPC at x=9 (1m from Cafe wall)
      makeNpc('syn-out-static', [[9, 0, 0]]),
      // Stationary indoor Cafe NPC at x=11 (2m across wall from syn-out-static)
      makeNpc('syn-cafe-static', [[11, 0, 0]]),
      // Stationary indoor Palacio NPC at x=21 (within 10m of Cafe, different room)
      makeNpc('syn-palacio-static', [[21, 0, 0]]),
      // Moving Cafe NPC walking east from x=11.5 to x=15 (within 2.5m of outdoor x=9)
      makeNpc(
        'syn-cafe-walker',
        [
          [11.5, 0, 0],
          [15, 0, 0],
        ],
        1.2,
      ),
      // Moving non-musical NPC crossing from outdoor (x=8) into Cafe (x=12)
      makeNpc(
        'syn-border-walker',
        [
          [8, 40, 0],
          [12, 40, 0],
        ],
        2.0,
      ),
    ];

    const synScene = new THREE.Scene();
    const synSys = createNpcSystem(synScene, namesContainer, {
      isIndexed: () => false,
      npcs: synthNpcs,
      regionAt: mockRegionAt,
    });
    const outStatic = synSys.getAgentById('syn-out-static');
    const cafeStatic = synSys.getAgentById('syn-cafe-static');
    const palacioStatic = synSys.getAgentById('syn-palacio-static');
    const cafeWalker = synSys.getAgentById('syn-cafe-walker');
    const borderWalker = synSys.getAgentById('syn-border-walker');

    assert.equal(outStatic.enclosed, false);
    assert.equal(cafeStatic.enclosed, true);
    assert.equal(cafeStatic.regionName, 'Café Marigold');
    assert.equal(palacioStatic.enclosed, true);
    assert.equal(palacioStatic.regionName, 'Palacio de los Recuerdos');
    assert.equal(borderWalker.enclosed, false);

    // 3a. applySocialReaction (emote, celebration, transit): outdoor origin skips indoor NPCs
    const outdoorEmoteCount = synSys.reactToEmote('wave', 8.5, 0, 0);
    assert.equal(outdoorEmoteCount, 1, 'outdoor emote must reach only outdoor NPC');
    assert.ok(outStatic.reactTimer > 0);
    assert.equal(cafeStatic.reactTimer, 0, 'indoor Cafe NPC must ignore outdoor emote');
    assert.equal(palacioStatic.reactTimer, 0, 'indoor Palacio NPC must ignore outdoor emote');

    // Reset and trigger indoor Cafe emote -> reaches Cafe NPCs only, skips outdoor & Palacio
    for (const a of synSys.getAgents()) {
      a.reactTimer = 0;
      a.reactCooldown = 0;
    }
    const cafeEmoteCount = synSys.reactToEmote('cheer', 12, 0, 0);
    assert.equal(cafeEmoteCount, 2, 'Cafe emote must reach only the 2 Cafe NPCs');
    assert.equal(outStatic.reactTimer, 0, 'outdoor NPC must ignore Cafe emote');
    assert.ok(cafeStatic.reactTimer > 0);
    assert.ok(cafeWalker.reactTimer > 0);
    assert.equal(palacioStatic.reactTimer, 0, 'Palacio NPC must ignore Cafe emote');

    // Celebration & transit also respect enclosure boundaries
    for (const a of synSys.getAgents()) {
      a.reactTimer = 0;
      a.reactCooldown = 0;
    }
    assert.equal(synSys.reactToCelebration('meeting_slide', 12, 0, 0), 2);
    assert.equal(outStatic.reactTimer, 0, 'outdoor NPC must ignore indoor celebration');
    assert.equal(palacioStatic.reactTimer, 0, 'Palacio NPC must ignore Cafe celebration');

    for (const a of synSys.getAgents()) {
      a.reactTimer = 0;
      a.reactCooldown = 0;
    }
    assert.equal(synSys.reactToTransitArrival('trolley', 8.5, 0, 0), 1);
    assert.equal(cafeStatic.reactTimer, 0, 'indoor NPC must ignore outdoor transit arrival');

    // 3b. Phase 1.5 peer greetings: moving Cafe NPC within 2.5m of outdoor NPC must NOT greet across wall
    for (const a of synSys.getAgents()) {
      a.reactTimer = 0;
      a.reactCooldown = 0;
      a.greetTimer = 0;
      a.greetCooldown = 0;
    }
    // Keep cafeStatic far enough so only outStatic (2.5m across wall) is within GREET_DIST (3.2m)
    cafeStatic.x = 18;
    cafeWalker.x = 11.5;
    synSys.update(0.1, 0.05, camera, 1440, 900);
    assert.equal(
      outStatic.greetTimer,
      0,
      'outdoor NPC must not greet indoor Cafe walker across wall',
    );
    assert.equal(
      cafeWalker.greetTimer,
      0,
      'indoor Cafe walker must not greet outdoor NPC across wall',
    );

    // Moving CafeStatic within 2m inside the SAME Cafe -> peer greeting MUST trigger
    cafeStatic.x = 13.0;
    synSys.update(0.2, 0.05, camera, 1440, 900);
    assert.ok(cafeStatic.greetTimer > 0, 'same-room Cafe NPCs must greet each other');
    assert.ok(cafeWalker.greetTimer > 0, 'same-room Cafe NPCs must greet each other');

    // 3c. Visitor yielding: outdoor player 1.5m across wall from Cafe walker must NOT trigger yield
    cafeStatic.x = 18;
    cafeStatic.greetTimer = 0;
    cafeWalker.greetTimer = 0;
    cafeWalker.greetCooldown = 10;
    cafeWalker.yieldTimer = 0;
    cafeWalker.yieldCooldown = 0;
    cafeWalker.x = 10.8;
    cafeWalker.north = 0;
    cafeWalker.yaw = Math.PI / 2; // facing west toward x=9.5 (outdoor)
    const outdoorPlayer = { x: 9.5, north: 0, floor: 0 };
    synSys.update(0.3, 0.05, camera, 1440, 900, outdoorPlayer);
    assert.equal(
      cafeWalker.yieldTimer,
      0,
      'indoor Cafe walker must not yield to outdoor visitor across wall',
    );

    // Move visitor inside the SAME Cafe right in front of cafeWalker -> MUST yield
    const cafePlayer = { x: cafeWalker.x + 1.0, north: 0, floor: 0 };
    cafeWalker.yaw = -Math.PI / 2; // facing east toward cafePlayer
    synSys.update(0.4, 0.05, camera, 1440, 900, cafePlayer);
    assert.ok(cafeWalker.yieldTimer > 0, 'indoor Cafe walker must yield to same-room visitor');

    // 3d. Visitor gaze: stationary Cafe NPC must NOT track outdoor visitor across wall, but MUST track same-room visitor
    cafeStatic.x = 11.0;
    cafeStatic.north = 0;
    cafeStatic.baseYaw = Math.PI / 2; // facing west toward x=9.0
    cafeStatic.yaw = Math.PI / 2;
    cafeStatic.headYaw = 0;
    cafeStatic.greetTimer = 0;
    const remoteOutdoor = new Map([['r-out', { x: 9.0, y: 0, z: -2.0 }]]);
    for (let f = 0; f < 10; f++) {
      synSys.update(1.0 + f * 0.05, 0.05, camera, 1440, 900, null, 0.05, remoteOutdoor);
    }
    assert.ok(
      Math.abs(cafeStatic.headYaw) < 0.15,
      `Cafe NPC must not gaze at outdoor remote visitor across wall, got headYaw=${cafeStatic.headYaw}`,
    );

    // Now place remote visitor inside the SAME Cafe to the south-west (offset so relYaw ~ 0.6 rad)
    cafeStatic.headYaw = 0;
    const remoteCafe = new Map([['r-cafe', { x: 10.2, y: 0, z: -1.5 }]]);
    for (let f = 0; f < 20; f++) {
      synSys.update(2.0 + f * 0.05, 0.05, camera, 1440, 900, null, 0.05, remoteCafe);
    }
    assert.ok(
      Math.abs(cafeStatic.headYaw) > 0.25,
      `Cafe NPC must gaze at same-room remote visitor, got headYaw=${cafeStatic.headYaw}`,
    );

    // 3e. Moving non-musical NPC updates regionName and enclosed as it crosses into Cafe
    borderWalker.x = 8;
    borderWalker.seg = 0;
    borderWalker.segT = 0;
    borderWalker.dwellTimer = 0;
    borderWalker.yieldTimer = 0;
    for (let f = 0; f < 40; f++) {
      synSys.update(4.0 + f * 0.05, 0.05, camera, 1440, 900);
      if (borderWalker.x >= 10.2) break;
    }
    assert.ok(borderWalker.x >= 10, 'expected non-musical borderWalker to enter Cafe');
    assert.equal(borderWalker.regionName, 'Café Marigold');
    assert.equal(borderWalker.enclosed, true);

    synSys.dispose();
  });
});

test('nearbyNpcs enforces enclosure isolation across outdoor, indoor, cross-room, and fallback queries', () => {
  withMockDom(({ namesContainer }) => {
    const mockRegionAt = (x) => {
      if (x < 10) return ['Plaza of Memories'];
      if (x < 20) return ['Café Marigold'];
      return ['Palacio de los Recuerdos'];
    };

    const makeNpc = (id, path, speed = 0) => ({
      id,
      name: id,
      role: 'Barista',
      color: '#ff9d42',
      hat: 'none',
      prop: 'coffee',
      sound: 'coffee',
      floor: path[0][2],
      speed,
      path,
      lines: ['Hola'],
    });

    const synthNpcs = [
      makeNpc('nearby-out', [[9, 0, 0]]),
      makeNpc('nearby-cafe-west', [[11, 0, 0]]),
      makeNpc('nearby-cafe-east', [[18.5, 0, 0]]),
      makeNpc('nearby-palacio', [[21, 0, 0]]),
    ];

    const scene = new THREE.Scene();
    const sys = createNpcSystem(scene, namesContainer, {
      isIndexed: () => false,
      npcs: synthNpcs,
      regionAt: mockRegionAt,
    });
    const outNpc = sys.getAgentById('nearby-out');
    const cafeWest = sys.getAgentById('nearby-cafe-west');
    const cafeEast = sys.getAgentById('nearby-cafe-east');
    const palacioNpc = sys.getAgentById('nearby-palacio');

    // 1. Outdoor-to-indoor exclusion: x=9.5 is 1.5m from cafeWest (x=11) across the wall
    const fromOutdoor = sys.nearbyNpcs(9.5, 0, 0, 3.6);
    assert.deepEqual(
      fromOutdoor.map((a) => a.id),
      [outNpc.id],
      'outdoor query must include outdoor NPC and exclude indoor Cafe NPC across wall',
    );

    // 2. Indoor-to-outdoor exclusion: x=10.5 is 1.5m from outNpc (x=9) across the wall
    const fromCafeWest = sys.nearbyNpcs(10.5, 0, 0, 3.6);
    assert.deepEqual(
      fromCafeWest.map((a) => a.id),
      [cafeWest.id],
      'indoor Cafe query must include same-room Cafe NPC and exclude outdoor NPC across wall',
    );

    // 3. Cross-room exclusion: Café Marigold <-> Palacio de los Recuerdos boundary at x=20
    const fromCafeEast = sys.nearbyNpcs(19.5, 0, 0, 3.6);
    assert.deepEqual(
      fromCafeEast.map((a) => a.id),
      [cafeEast.id],
      'Cafe query near room boundary must exclude adjacent Palacio NPC',
    );
    const fromPalacio = sys.nearbyNpcs(20.5, 0, 0, 3.6);
    assert.deepEqual(
      fromPalacio.map((a) => a.id),
      [palacioNpc.id],
      'Palacio query near room boundary must exclude adjacent Cafe NPC',
    );

    // 4. Same-enclosure multi-NPC inclusion
    const wideCafe = sys.nearbyNpcs(14.75, 0, 0, 4.2);
    assert.deepEqual(
      wideCafe.map((a) => a.id).sort(),
      [cafeEast.id, cafeWest.id],
      'same-enclosure Cafe query must return all in-range NPCs in the same room',
    );

    // 5. Non-finite coordinate guard
    assert.deepEqual(sys.nearbyNpcs(Number.NaN, 0, 0, 3.6), []);
    assert.deepEqual(sys.nearbyNpcs(9, Number.POSITIVE_INFINITY, 0, 3.6), []);
    assert.deepEqual(sys.nearbyNpcs(9, 0, undefined, 3.6), []);

    sys.dispose();

    // 6. Undefined regionAt fallback keeps outdoor queries compatible
    const fallbackScene = new THREE.Scene();
    const fallbackSys = createNpcSystem(fallbackScene, namesContainer, {
      isIndexed: () => false,
      npcs: [makeNpc('fallback-out', [[9, 0, 0]])],
      regionAt: () => undefined,
    });
    const fallbackNear = fallbackSys.nearbyNpcs(9.5, 0, 0, 3.6);
    assert.deepEqual(
      fallbackNear.map((a) => a.id),
      ['fallback-out'],
      'undefined regionAt should resolve both caller and agent to outdoor and match',
    );
    fallbackSys.dispose();
  });
});

test('performer-audience listening dwells: activation, ensembleCentroid facing, ENSEMBLE_TEMPO sync, prop-safe pose, cooldown, performer protection, enclosure/floor isolation, and preemption', () => {
  withMockDom(({ namesContainer }) => {
    const baseMusicianA = district.npcs.find((n) => n.id === 'npc-cafe-marigold-gtr');
    const baseMusicianB = district.npcs.find((n) => n.id === 'npc-panteon-violin');
    const baseWalker = district.npcs.find((n) => n.id === 'npc-customs');
    assert.ok(baseMusicianA && baseMusicianB && baseWalker);

    // 1. Listening activation within 3.2m..7.0m, ensembleCentroid facing, ENSEMBLE_TEMPO sync,
    //    badge display, cooldown after expiry, and Reduced Motion freeze
    const ensembleDefs = [
      { ...baseMusicianA, id: 'ens-gtr', path: [[0, 0, 0]], speed: 0 },
      { ...baseMusicianB, id: 'ens-vln', path: [[4, 0, 0]], speed: 0 },
      {
        ...baseWalker,
        id: 'listener-open',
        prop: null,
        sound: null,
        path: [
          [0, 5.0, 0],
          [0, 20.0, 0],
        ],
        speed: 1.2,
      },
      {
        ...baseWalker,
        id: 'listener-lantern',
        prop: 'lantern',
        sound: null,
        path: [
          [4, 5.0, 0],
          [4, 20.0, 0],
        ],
        speed: 1.2,
      },
    ];

    withSyntheticNpcs(ensembleDefs, () => {
      const scene = new THREE.Scene();
      const sys = createNpcSystem(scene, namesContainer, {
        isIndexed: () => false,
        regionAt: () => ['Plaza de los Recuerdos'],
      });
      const [ensGtr, ensVln, listener, lanternListener] = sys.getAgents();
      assert.ok(ensGtr.ensembleCentroid, 'expected co-located musicians to form an ensemble');
      assert.equal(ensGtr.ensembleCentroid, ensVln.ensembleCentroid);

      const camera = new THREE.PerspectiveCamera(46, 1440 / 900, 0.085, 1400);
      camera.position.set(2, 2.2, -12);
      camera.lookAt(2, 1.2, -2);
      camera.updateMatrixWorld();

      // Reduced Motion (dt === 0) must not trigger performer-audience listening scan
      sys.update(0.1, 0, camera, 1440, 900, null, 0.1);
      assert.equal(listener.listenTimer, 0, 'listening scan must not trigger when dt === 0');

      // Active tick triggers listening dwell within 3.2m..7.0m
      let t = 0.2;
      const dt = 0.1;
      sys.update(t, dt, camera, 1440, 900);

      assert.ok(
        listener.listenTimer >= 3.5 && listener.listenTimer <= 5.5,
        `expected deterministic listenTimer in [3.5, 5.5], got ${listener.listenTimer}`,
      );
      assert.ok(
        listener.listenCooldown >= 20.0 && listener.listenCooldown <= 26.0,
        `expected deterministic listenCooldown in [20.0, 26.0], got ${listener.listenCooldown}`,
      );
      assert.ok(
        listener.reactionBadge === '🎵' || listener.reactionBadge === '👏',
        `expected musical reaction badge, got '${listener.reactionBadge}'`,
      );
      assert.ok(lanternListener.listenTimer >= 3.5 && lanternListener.listenTimer <= 5.5);
      assert.equal(lanternListener.hasArmRProp, true);
      assert.equal(lanternListener.hasArmLProp, false);

      // listenTargetYaw must point toward ensembleCentroid (2, 0) rather than only ensGtr (0, 0)
      const expectedCentroidYaw = -Math.atan2(
        ensGtr.ensembleCentroid.x - listener.x,
        ensGtr.ensembleCentroid.north - listener.north,
      );
      const yawErr = Math.abs(
        Math.atan2(
          Math.sin(listener.listenTargetYaw - expectedCentroidYaw),
          Math.cos(listener.listenTargetYaw - expectedCentroidYaw),
        ),
      );
      assert.ok(
        yawErr < 0.05,
        `expected listenTargetYaw (${listener.listenTargetYaw}) to aim at ensembleCentroid (${expectedCentroidYaw})`,
      );

      // While listening, NPC pauses movement, faces listenTargetYaw, and advances rhythmPhase at ENSEMBLE_TEMPO
      const pausedX = listener.x;
      const pausedNorth = listener.north;
      const phaseBefore = listener.rhythmPhase;
      for (let f = 0; f < 10; f++) {
        t += dt;
        sys.update(t, dt, camera, 1440, 900);
        assert.equal(listener.x, pausedX, 'listener must remain paused while listenTimer > 0');
        assert.equal(
          listener.north,
          pausedNorth,
          'listener must remain paused while listenTimer > 0',
        );
      }
      const phaseDelta = listener.rhythmPhase - phaseBefore;
      assert.ok(
        Math.abs(phaseDelta - 10 * dt * ENSEMBLE_TEMPO) < 1e-6,
        `expected rhythmPhase to advance at ENSEMBLE_TEMPO, got delta=${phaseDelta}`,
      );
      const facingErr = Math.abs(
        Math.atan2(
          Math.sin(listener.yaw - listener.listenTargetYaw),
          Math.cos(listener.yaw - listener.listenTargetYaw),
        ),
      );
      assert.ok(
        facingErr < 0.2,
        `expected listener yaw to turn toward performer, err=${facingErr}`,
      );

      // Reduced Motion freezes active listenTimer
      const frozenListen = listener.listenTimer;
      sys.update(t + 0.1, 0, camera, 1440, 900, null, 0.1);
      assert.equal(listener.listenTimer, frozenListen, 'dt === 0 must freeze listenTimer');

      // Expire listenTimer: listenCooldown remains > 0 and prevents immediate re-triggering
      while (listener.listenTimer > 0) {
        t += dt;
        sys.update(t, dt, camera, 1440, 900);
      }
      assert.equal(listener.listenTimer, 0);
      assert.ok(
        listener.listenCooldown > 0,
        'listenCooldown must remain positive after listenTimer expires',
      );
      // Step several ticks while still within 7.0m; NPC must resume patrolling without re-triggering
      for (let f = 0; f < 5; f++) {
        t += dt;
        sys.update(t, dt, camera, 1440, 900);
      }
      assert.equal(
        listener.listenTimer,
        0,
        'listenCooldown must prevent immediate re-triggering after dwell expiry',
      );
      assert.ok(
        Math.hypot(listener.x - pausedX, listener.north - pausedNorth) > 0.2,
        'listener must resume patrolling along waypoints after listenTimer expires',
      );

      sys.dispose();
    });

    // 2. Performer protection within 3.2m: performer never gets greetTimer or waveTimer,
    //    while passerby enters listening; and active listener is treated as busy against peer waves
    const protectionDefs = [
      { ...baseMusicianA, id: 'solo-gtr', path: [[0, 0, 0]], speed: 0 },
      {
        ...baseWalker,
        id: 'close-passer',
        prop: null,
        sound: null,
        path: [
          [2.0, 0, 0],
          [8.0, 0, 0],
        ],
        speed: 1.0,
      },
      {
        ...baseWalker,
        id: 'nearby-bystander',
        prop: null,
        sound: null,
        path: [[3.0, 0, 0]],
        speed: 0,
      },
    ];

    withSyntheticNpcs(protectionDefs, () => {
      const scene = new THREE.Scene();
      const sys = createNpcSystem(scene, namesContainer, {
        isIndexed: () => false,
        regionAt: () => ['Plaza de los Recuerdos'],
      });
      const [soloGtr, closePasser, bystander] = sys.getAgents();
      const camera = new THREE.PerspectiveCamera(46, 1440 / 900, 0.085, 1400);
      camera.position.set(2, 2, -8);
      camera.lookAt(2, 1, 0);
      camera.updateMatrixWorld();

      // Place bystander far initially so closePasser passes within 2.0m (< 3.2m) of soloGtr
      bystander.x = 30;
      sys.update(0.1, 0.1, camera, 1440, 900);
      assert.equal(soloGtr.greetTimer, 0, 'performer must not enter greetTimer within 3.2m');
      assert.equal(soloGtr.waveTimer, 0, 'performer must not wave when passerby is within 3.2m');
      assert.equal(closePasser.greetTimer, 0, 'passerby must not mutual-wave with performer');
      assert.ok(closePasser.listenTimer > 0, 'passerby within 3.2m should listen to performer');

      // Bring non-musical bystander within 1.0m of active listener: isBusy(listener) must block peer wave
      bystander.x = closePasser.x + 1.0;
      bystander.north = closePasser.north;
      bystander.greetCooldown = 0;
      closePasser.greetCooldown = 0;
      sys.update(0.2, 0.1, camera, 1440, 900);
      assert.equal(closePasser.greetTimer, 0, 'active listener must be busy and ignore peer waves');
      assert.equal(bystander.greetTimer, 0, 'peer must not wave at active listener');

      sys.dispose();
    });

    // 3. Spatial isolation: enclosure mismatch and vertical delta > LISTEN_FLOOR_TOL (1.5m)
    const isolationDefs = [
      { ...baseMusicianA, id: 'cafe-gtr', path: [[12, 0, 0]], speed: 0 },
      {
        ...baseWalker,
        id: 'outdoor-walker',
        prop: null,
        sound: null,
        path: [
          [8.5, 0, 0],
          [6.0, 0, 0],
        ],
        speed: 1.0,
      },
      {
        ...baseWalker,
        id: 'balcony-walker',
        prop: null,
        sound: null,
        path: [
          [12, 2.0, 2.0],
          [12, 5.0, 2.0],
        ],
        speed: 1.0,
      },
      {
        ...baseWalker,
        id: 'same-room-walker',
        prop: null,
        sound: null,
        path: [
          [15, 0, 0],
          [17, 0, 0],
        ],
        speed: 1.0,
      },
    ];

    withSyntheticNpcs(isolationDefs, () => {
      const scene = new THREE.Scene();
      const sys = createNpcSystem(scene, namesContainer, {
        isIndexed: () => false,
        regionAt: (x) => (x >= 10 ? ['Café Marigold'] : ['Plaza de los Recuerdos']),
      });
      const [, outdoorWalker, balconyWalker, sameRoomWalker] = sys.getAgents();
      const camera = new THREE.PerspectiveCamera(46, 1440 / 900, 0.085, 1400);
      camera.position.set(12, 3, -10);
      camera.lookAt(12, 1, 0);
      camera.updateMatrixWorld();

      sys.update(0.1, 0.1, camera, 1440, 900);
      assert.equal(
        outdoorWalker.listenTimer,
        0,
        'outdoor passerby must not listen to enclosed Cafe performer through wall',
      );
      assert.equal(
        balconyWalker.listenTimer,
        0,
        'elevated walker (> 1.5m floor delta) must not listen to ground-floor performer',
      );
      assert.ok(
        sameRoomWalker.listenTimer > 0,
        'same-room, same-floor walker must enter listening dwell',
      );

      // 4. Preemption: talk(), reactToEmote(), and visitor yield immediately clear listenTimer
      sys.talk(sameRoomWalker, 15, 1.5);
      assert.equal(sameRoomWalker.listenTimer, 0, 'talk() must immediately clear listenTimer');

      // Re-arm listening and preempt via reactToEmote()
      sameRoomWalker.talkTimer = 0;
      sameRoomWalker.listenCooldown = 0;
      sys.update(0.2, 0.1, camera, 1440, 900);
      assert.ok(sameRoomWalker.listenTimer > 0);
      sys.reactToEmote('wave', sameRoomWalker.x, sameRoomWalker.north, sameRoomWalker.floor);
      assert.equal(
        sameRoomWalker.listenTimer,
        0,
        'reactToEmote() must immediately clear listenTimer',
      );

      // Re-arm listening and preempt via visitor yield on next tick
      sameRoomWalker.reactTimer = 0;
      sameRoomWalker.reactCooldown = 0;
      sameRoomWalker.listenCooldown = 0;
      sameRoomWalker.yieldCooldown = 0;
      sys.update(0.3, 0.1, camera, 1440, 900);
      assert.ok(sameRoomWalker.listenTimer > 0);
      const nearVisitor = {
        x: sameRoomWalker.x + 0.6,
        north: sameRoomWalker.north,
        floor: sameRoomWalker.floor,
      };
      sys.update(0.4, 0.1, camera, 1440, 900, nearVisitor);
      assert.ok(sameRoomWalker.yieldTimer > 0, 'approaching visitor must trigger yield');
      assert.equal(
        sameRoomWalker.listenTimer,
        0,
        'visitor yield must immediately clear listenTimer on the next tick',
      );

      sys.dispose();
    });
  });
});

test('seated stationary NPCs: >= 12 district residents seated at startup with <= 28 InstancedMeshes and 0 nav calls while !isIndexed()', () => {
  withMockDom(({ namesContainer }) => {
    const scene = new THREE.Scene();
    let navCalls = 0;
    const countNav = () => {
      navCalls += 1;
      return undefined;
    };
    const sys = createNpcSystem(scene, namesContainer, {
      isIndexed: () => false,
      canStand: countNav,
      floorAt: countNav,
      moveFloor: countNav,
      findStandableOffset: countNav,
    });

    let instancedMeshes = 0;
    scene.traverse((obj) => {
      if (obj.isInstancedMesh) instancedMeshes += 1;
    });
    assert.ok(
      instancedMeshes > 0 && instancedMeshes <= 28,
      `expected <= 28 InstancedMeshes with articulated shins (0 new draw calls), got ${instancedMeshes}`,
    );

    const seated = sys.getAgents().filter((a) => a.sitting && a.seatBenchId);
    assert.ok(
      seated.length >= 12,
      `expected at least 12 seated stationary residents at startup, got ${seated.length}`,
    );

    const benchById = new Map(district.benches.map((b) => [b.id, b]));
    for (const a of seated) {
      const bench = benchById.get(a.seatBenchId);
      assert.ok(bench, `expected bench ${a.seatBenchId} for ${a.id}`);
      assert.equal(a.sitBlend, 1, `${a.id} must start fully seated`);
      assert.ok(a.sitDrop > 0.14 && a.sitDrop < 0.23, `${a.id} sitDrop=${a.sitDrop}`);
      assert.ok(
        Math.abs(a.nameplateY - (a.standingNameplateY - a.sitDrop)) < 1e-4,
        `${a.id} nameplateY must be lowered by sitDrop`,
      );
      if (a.seatSlotPoses.length >= 3) {
        assert.notEqual(
          a.seatSlotIndex,
          0,
          `${a.id} on 3-slot bench ${a.seatBenchId} must pick an outer slot to leave center slot 0 open`,
        );
      }
    }

    const camera = new THREE.PerspectiveCamera(50, 16 / 9, 0.1, 1400);
    camera.position.set(0, 10, 0);
    camera.lookAt(0, 0, -50);
    camera.updateMatrixWorld();
    for (let f = 1; f <= 5; f++) {
      sys.update(f * 0.05, 0.05, camera, 1440, 900);
    }
    assert.equal(navCalls, 0, 'expected 0 navigation queries while isIndexed() is false');
    sys.dispose();
  });
});

test('seated NPC pose matrices apply exact sitDrop, bent thigh/shin via CALAVERA_KNEE_PIVOT, SIT_ARM_PITCH, and head-only dialogue turn', async () => {
  const { CALAVERA_KNEE_PIVOT } = await import('../src/calavera.js');
  const { computeSeatedLegAngles, SIT_ARM_PITCH } = await import('../src/character.js');
  const { computeBenchSlotPose } = await import('../shared/seating.js');

  withMockDom(({ namesContainer }) => {
    const testBenches = [
      {
        id: 'test-std-bench',
        name: 'Test Standard Bench',
        x: 0,
        north: 0,
        floor: 0,
        yaw: 0.4,
        label: 'Sit on Bench',
      },
      {
        id: 'test-bistro-chair',
        name: 'Test Bistro Chair',
        x: 6,
        north: 0,
        floor: 0,
        yaw: -0.3,
        label: 'Sit at Bistro',
      },
      {
        id: 'test-conf-seat-0-0',
        name: 'Test Conference Seat',
        x: 12,
        north: 0,
        floor: 0,
        yaw: 0,
        label: 'Sit at Conference Table',
      },
    ];
    const baseNoProp = {
      id: 'synth-seated-std',
      name: 'Seated Standard',
      role: '호스트',
      color: '#e67e22',
      hat: 'crown',
      prop: 'none',
      path: [[0, 1.5, 0]],
      floor: 0,
      speed: 0,
      seatBenchId: 'test-std-bench',
      seatSlotIndex: 1,
    };
    const bistroNpc = {
      ...baseNoProp,
      id: 'synth-seated-bistro',
      prop: 'coffee',
      path: [[6, 1.5, 0]],
      seatBenchId: 'test-bistro-chair',
      seatSlotIndex: 0,
    };
    const confNpc = {
      ...baseNoProp,
      id: 'synth-seated-conf',
      path: [[12, 1.5, 0]],
      seatBenchId: 'test-conf-seat-0-0',
      seatSlotIndex: 0,
    };

    const scene = new THREE.Scene();
    const sys = createNpcSystem(scene, namesContainer, {
      isIndexed: () => false,
      npcs: [baseNoProp, bistroNpc, confNpc],
      benches: testBenches,
      spots: [],
    });

    const batches = [];
    scene.traverse((obj) => {
      if (obj.isInstancedMesh) batches.push(obj);
    });
    const camera = new THREE.PerspectiveCamera(50, 16 / 9, 0.1, 1400);
    camera.position.set(6, 2.2, 8);
    camera.lookAt(6, 1.0, 0);
    camera.updateMatrixWorld();

    sys.update(1.0, 0, camera, 1440, 900);

    const expectedDrops = [
      ['synth-seated-std', testBenches[0], 1, 0.155],
      ['synth-seated-bistro', testBenches[1], 0, 0.215],
      ['synth-seated-conf', testBenches[2], 0, 0.21],
    ];
    const instMat = new THREE.Matrix4();
    const slotMat = new THREE.Matrix4();
    const localMat = new THREE.Matrix4();
    const pos = new THREE.Vector3();
    const quat = new THREE.Quaternion();
    const scale = new THREE.Vector3();
    const euler = new THREE.Euler(0, 0, 0, 'XYZ');

    for (const [id, bench, slotIdx, expectedDrop] of expectedDrops) {
      const a = sys.getAgentById(id);
      const pose = computeBenchSlotPose(bench, slotIdx);
      assert.ok(Math.abs(a.x - pose.x) < 1e-4 && Math.abs(a.north - pose.north) < 1e-4);
      assert.ok(Math.abs(a.sitDrop - expectedDrop) < 1e-4, `${id} sitDrop=${a.sitDrop}`);
      assert.ok(
        Math.abs(a.nameplateY - (a.standingNameplateY - expectedDrop)) < 1e-4,
        `${id} nameplateY must be lowered by ${expectedDrop}`,
      );

      // Verify SLOT_BODY is lowered by -expectedDrop and SLOT_ROOT stays at floor + 0.016
      const bodyPiece = a.pieces.find((p) => p.slot === 0);
      const rootPiece = a.pieces.find((p) => p.slot === 7);
      const bodyBatch = batches[bodyPiece.bucketIndex];
      const rootBatch = batches[rootPiece.bucketIndex];
      const invBodyPiece = bodyPiece.localMatrix.clone().invert();
      let foundBodyMat = null;
      for (let k = 0; k < bodyBatch.count; k++) {
        bodyBatch.getMatrixAt(k, instMat);
        slotMat.multiplyMatrices(instMat, invBodyPiece);
        pos.setFromMatrixPosition(slotMat);
        if (Math.abs(pos.x - a.x) < 1e-3 && Math.abs(pos.z - -a.north) < 1e-3) {
          foundBodyMat = slotMat.clone();
          assert.ok(
            Math.abs(pos.y - (a.floor - expectedDrop)) < 1e-4,
            `${id} SLOT_BODY Y must equal floor - ${expectedDrop}, got ${pos.y}`,
          );
          break;
        }
      }
      assert.ok(foundBodyMat, `expected packed SLOT_BODY for ${id}`);

      let foundRoot = false;
      for (let k = 0; k < rootBatch.count; k++) {
        rootBatch.getMatrixAt(k, instMat);
        pos.setFromMatrixPosition(instMat);
        if (Math.abs(pos.x - a.x) < 1e-3 && Math.abs(pos.z - -a.north) < 1e-3) {
          assert.ok(
            Math.abs(pos.y - (a.floor + 0.016)) < 1e-4,
            `${id} SLOT_ROOT shadow must stay grounded at floor + 0.016`,
          );
          foundRoot = true;
          break;
        }
      }
      assert.ok(foundRoot, `expected grounded SLOT_ROOT for ${id}`);

      // Verify thigh (SLOT_LEG_L=1) and shin (SLOT_SHIN_L=8) bend angles & CALAVERA_KNEE_PIVOT
      const { legPitch, kneePitch } = computeSeatedLegAngles(expectedDrop);
      const invBody = foundBodyMat.clone().invert();
      const legPiece = a.pieces.find((p) => p.slot === 1);
      const legBatch = batches[legPiece.bucketIndex];
      const invLegPiece = legPiece.localMatrix.clone().invert();
      let foundLegMat = null;
      for (let k = 0; k < legBatch.count; k++) {
        legBatch.getMatrixAt(k, instMat);
        slotMat.multiplyMatrices(instMat, invLegPiece);
        localMat.multiplyMatrices(invBody, slotMat);
        localMat.decompose(pos, quat, scale);
        if (pos.distanceTo(new THREE.Vector3(-0.105, 0.74, 0)) < 1e-3) {
          euler.setFromRotationMatrix(localMat, 'XYZ');
          assert.ok(
            Math.abs(euler.x - legPitch) < 1e-3,
            `${id} thigh pitch=${euler.x.toFixed(4)} must match ${legPitch.toFixed(4)}`,
          );
          foundLegMat = slotMat.clone();
          break;
        }
      }
      assert.ok(foundLegMat, `expected thigh SLOT_LEG_L for ${id}`);

      const invLeg = foundLegMat.clone().invert();
      const shinPiece = a.pieces.find((p) => p.slot === 8);
      const shinBatch = batches[shinPiece.bucketIndex];
      const invShinPiece = shinPiece.localMatrix.clone().invert();
      let foundShin = false;
      for (let k = 0; k < shinBatch.count; k++) {
        shinBatch.getMatrixAt(k, instMat);
        slotMat.multiplyMatrices(instMat, invShinPiece);
        localMat.multiplyMatrices(invLeg, slotMat);
        localMat.decompose(pos, quat, scale);
        if (
          pos.distanceTo(
            new THREE.Vector3(CALAVERA_KNEE_PIVOT.x, CALAVERA_KNEE_PIVOT.y, CALAVERA_KNEE_PIVOT.z),
          ) < 1e-3
        ) {
          euler.setFromRotationMatrix(localMat, 'XYZ');
          assert.ok(
            Math.abs(euler.x - kneePitch) < 1e-3,
            `${id} shin knee pitch=${euler.x.toFixed(4)} must match ${kneePitch.toFixed(4)}`,
          );
          foundShin = true;
          break;
        }
      }
      assert.ok(foundShin, `expected shin SLOT_SHIN_L at CALAVERA_KNEE_PIVOT for ${id}`);

      // Verify free left arm receives SIT_ARM_PITCH
      const armLPiece = a.pieces.find((p) => p.slot === 3);
      const armLBatch = batches[armLPiece.bucketIndex];
      const invArmLPiece = armLPiece.localMatrix.clone().invert();
      let foundArmL = false;
      for (let k = 0; k < armLBatch.count; k++) {
        armLBatch.getMatrixAt(k, instMat);
        slotMat.multiplyMatrices(instMat, invArmLPiece);
        localMat.multiplyMatrices(invBody, slotMat);
        localMat.decompose(pos, quat, scale);
        if (pos.distanceTo(new THREE.Vector3(-0.23, 1.22, 0)) < 1e-3) {
          euler.setFromRotationMatrix(localMat, 'XYZ');
          assert.ok(
            Math.abs(euler.x - SIT_ARM_PITCH) < 1e-3,
            `${id} free left arm pitch=${euler.x.toFixed(4)} must match SIT_ARM_PITCH=${SIT_ARM_PITCH}`,
          );
          foundArmL = true;
          break;
        }
      }
      assert.ok(foundArmL, `expected free left arm pitch for ${id}`);
    }

    // Verify seated dialogue turns SLOT_HEAD while keeping torso yaw locked to bench angle
    const stdAgent = sys.getAgentById('synth-seated-std');
    const benchYaw = stdAgent.seatPose.angle;
    sys.talk(stdAgent, stdAgent.x + 2.5, stdAgent.north + 0.5);
    assert.ok(
      Math.abs(stdAgent.yaw - benchYaw) < 1e-4,
      'talk() must keep seated NPC torso yaw locked to bench angle',
    );
    for (let f = 1; f <= 15; f++) {
      sys.update(1.0 + f * 0.05, 0.05, camera, 1440, 900);
    }
    assert.ok(
      Math.abs(stdAgent.yaw - benchYaw) < 1e-4,
      `seated NPC torso yaw must remain locked to bench angle during dialogue, got ${stdAgent.yaw}`,
    );
    assert.ok(
      Math.abs(stdAgent.headYaw) > 0.3,
      `seated NPC must turn SLOT_HEAD toward player during dialogue, got headYaw=${stdAgent.headYaw}`,
    );

    sys.dispose();
  });
});

test('seated NPCs yield bench slot to local player or remote visitor within 0.45m and return once slot clears', async () => {
  const { computeBenchSlotPose } = await import('../shared/seating.js');

  withMockDom(({ namesContainer }) => {
    const benches = [
      {
        id: 'yield-3slot-bench',
        name: 'Yield 3-Slot Bench',
        x: 0,
        north: 0,
        floor: 0,
        yaw: 0,
        label: 'Sit on Bench',
      },
      {
        id: 'yield-bistro-chair',
        name: 'Yield Bistro Chair',
        x: 10,
        north: 0,
        floor: 0,
        yaw: 0,
        label: 'Sit at Bistro',
      },
    ];
    const npc3Slot = {
      id: 'synth-yield-3slot',
      name: 'Bench Resident',
      role: '호스트',
      color: '#e67e22',
      hat: 'crown',
      prop: 'none',
      path: [[0, 1.8, 0]],
      floor: 0,
      speed: 0,
      seatBenchId: 'yield-3slot-bench',
      seatSlotIndex: 1,
    };
    const npc1Slot = {
      id: 'synth-yield-bistro',
      name: 'Bistro Resident',
      role: '기타리스트',
      color: '#d35400',
      hat: 'sombrero',
      prop: 'guitar',
      path: [[10, 1.8, 0]],
      floor: 0,
      speed: 0,
      seatBenchId: 'yield-bistro-chair',
      seatSlotIndex: 0,
    };

    const scene = new THREE.Scene();
    const sys = createNpcSystem(scene, namesContainer, {
      isIndexed: () => false,
      npcs: [npc3Slot, npc1Slot],
      benches,
      spots: [],
    });

    const camera = new THREE.PerspectiveCamera(50, 16 / 9, 0.1, 1400);
    camera.position.set(5, 3, 10);
    camera.lookAt(5, 1, 0);
    camera.updateMatrixWorld();

    const a3 = sys.getAgentById('synth-yield-3slot');
    const a1 = sys.getAgentById('synth-yield-bistro');
    const slot1Pose = computeBenchSlotPose(benches[0], 1);
    const bistroPose = computeBenchSlotPose(benches[1], 0);

    // 1. Local player sits on 3-slot bench's slot 1 -> NPC shifts to another open slot on the same bench
    const localPlayer = { x: slot1Pose.x + 0.1, north: slot1Pose.north, floor: 0, sitting: true };
    let t = 0;
    for (let f = 0; f < 40; f++) {
      t += 0.05;
      sys.update(t, 0.05, camera, 1440, 900, localPlayer, 0.05, null, true);
    }
    assert.equal(
      a3.seatState,
      'seated',
      '3-slot NPC should settle into an open slot on same bench',
    );
    assert.notEqual(
      a3.activeSeatSlotIndex,
      1,
      '3-slot NPC must move off occupied slot 1 to an open slot',
    );
    assert.ok(
      Math.hypot(a3.x - localPlayer.x, a3.north - localPlayer.north) > 0.45,
      'shifted NPC must not overlap seated local player',
    );

    // 2. Remote visitor sits on 1-slot bistro chair -> NPC stands up smoothly and moves to standable home
    const remoteActors = new Map([
      ['remote-1', { x: bistroPose.x, y: 0, z: -bistroPose.north, sitting: true }],
    ]);
    for (let f = 0; f < 40; f++) {
      t += 0.05;
      sys.update(t, 0.05, camera, 1440, 900, null, 0.05, remoteActors, false);
    }
    assert.equal(
      a1.seatState,
      'standing-home',
      '1-slot NPC must stand at home when slot is occupied',
    );
    assert.equal(a1.sitting, false);
    assert.equal(a1.sitBlend, 0);
    assert.ok(
      Math.hypot(a1.x - 10, a1.north - 1.8) < 0.05,
      `1-slot NPC must move to home (10, 1.8), got (${a1.x.toFixed(2)}, ${a1.north.toFixed(2)})`,
    );

    // 3. Remote visitor leaves chair -> NPC returns smoothly to bench and sits back down
    remoteActors.clear();
    for (let f = 0; f < 50; f++) {
      t += 0.05;
      sys.update(t, 0.05, camera, 1440, 900, null, 0.05, remoteActors, false);
    }
    assert.equal(a1.seatState, 'seated', '1-slot NPC must return to bench once slot clears');
    assert.equal(a1.sitting, true);
    assert.equal(a1.sitBlend, 1);
    assert.ok(
      Math.hypot(a1.x - bistroPose.x, a1.north - bistroPose.north) < 0.05,
      '1-slot NPC must return to bistro slot pose',
    );

    sys.dispose();
  });
});

test('explicit facingYaw orients stationary Gothic and Wizarding NPCs before and after navigation indexing', () => {
  withMockDom(({ namesContainer }) => {
    const scene = new THREE.Scene();
    const sys = createNpcSystem(scene, namesContainer, {
      isIndexed: () => true,
      canStand,
      floorAt,
      moveFloor,
      regionAt,
      findStandableOffset,
    });

    const agentsById = new Map(sys.getAgents().map((a) => [a.id, a]));
    const stationaryExpansion = district.npcs.filter(
      (n) =>
        (n.id.startsWith('npc-wizarding-') || n.id.startsWith('npc-gothic-')) &&
        !(Array.isArray(n.path) && n.path.length >= 2 && (n.speed ?? 0) > 0.05),
    );
    assert.ok(stationaryExpansion.length >= 8, 'expected >= 8 stationary expansion NPCs');

    const angleDiff = (a, b) => {
      let d = a - b;
      while (d > Math.PI) d -= Math.PI * 2;
      while (d < -Math.PI) d += Math.PI * 2;
      return Math.abs(d);
    };

    // Before stepNavigationInit()
    for (const def of stationaryExpansion) {
      assert.ok(
        Number.isFinite(def.facingYaw),
        `expected explicit facingYaw on stationary expansion NPC ${def.id}`,
      );
      const agent = agentsById.get(def.id);
      assert.ok(agent, `expected agent ${def.id}`);
      assert.ok(
        angleDiff(agent.baseYaw, def.facingYaw) < 1e-4,
        `${def.id} pre-index baseYaw ${agent.baseYaw} must match facingYaw ${def.facingYaw}`,
      );
      assert.ok(
        angleDiff(agent.yaw, def.facingYaw) < 1e-4,
        `${def.id} pre-index yaw ${agent.yaw} must match facingYaw ${def.facingYaw}`,
      );
    }

    const guitarBefore = agentsById.get('npc-wizarding-plaza-guitar');
    assert.ok(
      angleDiff(guitarBefore.baseYaw, 0.98) <= 0.05,
      `npc-wizarding-plaza-guitar pre-index baseYaw ${guitarBefore.baseYaw} must face cauldron (~0.98 rad)`,
    );

    // Run update ticks so stepNavigationInit() completes for every agent
    const camera = new THREE.PerspectiveCamera(45, 16 / 9, 0.1, 1400);
    camera.position.set(-298, 12, -232);
    camera.lookAt(-298, 8.1, -232);
    camera.updateMatrixWorld();
    camera.updateProjectionMatrix();
    for (let i = 0; i < 60; i++) {
      sys.update(i * 0.05, 0.05, camera, 1280, 720, null, 0.05, null, false);
    }

    // After stepNavigationInit()
    for (const def of stationaryExpansion) {
      const agent = agentsById.get(def.id);
      assert.ok(
        angleDiff(agent.baseYaw, def.facingYaw) < 1e-4,
        `${def.id} post-index baseYaw ${agent.baseYaw} must honor facingYaw ${def.facingYaw}`,
      );
    }
    assert.ok(
      angleDiff(guitarBefore.baseYaw, 0.98) <= 0.05,
      `npc-wizarding-plaza-guitar post-index baseYaw ${guitarBefore.baseYaw} must face cauldron (~0.98 rad)`,
    );

    sys.dispose();
  });
});

test('West Wizarding Village has 10 NPCs, 1 cauldron ensemble sharing sparkGroup 11 (37/48 total), <= 8m square shop coverage, and >= 6 greetable pairs', () => {
  withMockDom(({ namesContainer }) => {
    const scene = new THREE.Scene();
    const sys = createNpcSystem(scene, namesContainer, { isIndexed: () => false });
    const agents = sys.getAgents();

    const wizardingAgents = agents.filter((a) => a.id.startsWith('npc-wizarding-'));
    assert.equal(wizardingAgents.length, 10, 'expected 10 West Wizarding Village NPCs');

    // Ensemble & sparkGroup budget
    const guitar = wizardingAgents.find((a) => a.id === 'npc-wizarding-plaza-guitar');
    const violin = wizardingAgents.find((a) => a.id === 'npc-wizarding-plaza-violin');
    assert.ok(guitar && violin, 'expected plaza guitar and violin NPCs');
    assert.equal(guitar.ensembleId, 'ensemble-npc-wizarding-plaza-guitar');
    assert.equal(violin.ensembleId, 'ensemble-npc-wizarding-plaza-guitar');
    assert.equal(guitar.sparkGroup, 11, 'expected plaza guitar sparkGroup === 11');
    assert.equal(violin.sparkGroup, 11, 'expected plaza violin to share sparkGroup === 11');

    const distinctSparkGroups = new Set(
      agents.filter((a) => a.sparkGroup >= 0).map((a) => a.sparkGroup),
    );
    assert.equal(
      distinctSparkGroups.size,
      37,
      `expected 37 / 48 total spark groups used, got ${distinctSparkGroups.size}`,
    );

    // Every square perimeter shop sits within 8m of a wizarding NPC waypoint or stationary position
    const squareShopIds = [
      'wizarding-square-shop-west',
      'wizarding-square-shop-north',
      'wizarding-square-shop-south',
    ];
    for (const shopId of squareShopIds) {
      const shop = district.wizardingModules.find((m) => m.id === shopId);
      assert.ok(shop, `expected ${shopId} in wizardingModules`);
      let minDist = Infinity;
      for (const a of wizardingAgents) {
        for (const wp of a.def.path) {
          const d = Math.hypot(wp[0] - shop.x, wp[1] - shop.north);
          if (d < minDist) minDist = d;
        }
      }
      assert.ok(
        minDist <= 8.0,
        `expected ${shopId} within 8.0m of an NPC, got ${minDist.toFixed(2)}m`,
      );
    }

    // Pairwise path distance analysis: >= 6 greetable wizarding pairs within GREET_DIST (3.2m)
    const ptSegDist = (px, pn, ax, an, bx, bn) => {
      const dx = bx - ax;
      const dn = bn - an;
      const lenSq = dx * dx + dn * dn;
      const t =
        lenSq > 1e-9 ? Math.max(0, Math.min(1, ((px - ax) * dx + (pn - an) * dn) / lenSq)) : 0;
      return Math.hypot(px - (ax + dx * t), pn - (an + dn * t));
    };
    const pathMinDist = (pA, pB) => {
      const segsA =
        pA.length >= 2 ? pA.map((pt, i) => [pt, pA[(i + 1) % pA.length]]) : [[pA[0], pA[0]]];
      const segsB =
        pB.length >= 2 ? pB.map((pt, i) => [pt, pB[(i + 1) % pB.length]]) : [[pB[0], pB[0]]];
      let best = Infinity;
      for (const [a0, a1] of segsA) {
        for (const [b0, b1] of segsB) {
          for (let s = 0; s <= 10; s++) {
            const u = s / 10;
            const px = a0[0] + (a1[0] - a0[0]) * u;
            const pn = a0[1] + (a1[1] - a0[1]) * u;
            const d = ptSegDist(px, pn, b0[0], b0[1], b1[0], b1[1]);
            if (d < best) best = d;
          }
        }
      }
      return best;
    };

    const greetablePairs = [];
    for (let i = 0; i < wizardingAgents.length; i++) {
      for (let j = i + 1; j < wizardingAgents.length; j++) {
        const a = wizardingAgents[i];
        const b = wizardingAgents[j];
        if (!a.isMoving && !b.isMoving) continue;
        const dist = pathMinDist(a.def.path, b.def.path);
        if (dist <= 3.2) {
          greetablePairs.push([a.id, b.id, Number(dist.toFixed(2))]);
        }
      }
    }
    assert.ok(
      greetablePairs.length >= 6,
      `expected >= 6 greetable wizarding NPC pairs within 3.2m, got ${greetablePairs.length}: ${JSON.stringify(greetablePairs)}`,
    );
    assert.ok(
      greetablePairs.some(
        ([a, b]) =>
          (a === 'npc-wizarding-alley-merchant' && b === 'npc-wizarding-alley-chandler') ||
          (b === 'npc-wizarding-alley-merchant' && a === 'npc-wizarding-alley-chandler'),
      ),
      'expected mid-alley greetable pair (alley-merchant <-> alley-chandler)',
    );
    assert.ok(
      greetablePairs.some(
        ([a, b]) =>
          (a === 'npc-wizarding-alley-merchant' &&
            (b === 'npc-wizarding-plaza-violin' || b === 'npc-wizarding-square-courier')) ||
          (b === 'npc-wizarding-alley-merchant' &&
            (a === 'npc-wizarding-plaza-violin' || a === 'npc-wizarding-square-courier')),
      ),
      'expected alley-to-plaza greetable pair',
    );

    sys.dispose();
  });
});
