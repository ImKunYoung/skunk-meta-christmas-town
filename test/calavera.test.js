import assert from 'node:assert/strict';
import test from 'node:test';
import {
  Box3,
  Color,
  DoubleSide,
  Euler,
  Matrix4,
  MeshStandardMaterial,
  PerspectiveCamera,
  Scene,
  Vector3,
} from 'three';
import {
  BISTRO_CHAIR_SEAT_HEIGHT,
  BISTRO_SIT_BODY_DROP,
  STANDARD_BENCH_SEAT_HEIGHT,
} from '../shared/seating.js';
import {
  addPiece,
  boneMat,
  boxGeo,
  buildCalaveraRig,
  CALAVERA_ARM_PIVOT,
  CALAVERA_KNEE_PIVOT,
  CALAVERA_LEG_PIVOT,
  cheekMat,
  createInstancedBatcher,
  eyeMat,
  getCalaveraRigDescriptors,
  headGeo,
  makePieceMatrix,
  pantsMat,
  projectNameplate,
  shoeMat,
  torsoGeo,
} from '../src/calavera.js';
import {
  computeAvatarPose,
  computeSeatedLegAngles,
  createCharacter,
  createCharacterSystem,
  NAMEPLATE_BASE_Y,
  SIT_ARM_PITCH,
  SIT_BODY_DROP,
  stepAvatarMotion,
} from '../src/character.js';
import {
  beginNameplateFrame,
  flushNameplateFrame,
  invalidateNameplateSize,
  positionNameplate,
} from '../src/nameplate.js';
import { createNpcSystem } from '../src/npcs.js';
import { withMockDom } from './helpers/mock-dom.js';
import { worldCounts } from './helpers/world-manifest.js';

test('buildCalaveraRig assembles torso, head, and symmetric limbs using shared primitive geometries', () => {
  const coat = new MeshStandardMaterial({ color: 0xff66aa });
  const { root, body, limbs } = buildCalaveraRig(coat);

  assert.equal(root.children.length, 1);
  assert.equal(root.children[0], body);
  assert.equal(limbs.length, 2);
  assert.equal(limbs[0][2], -1);
  assert.equal(limbs[1][2], 1);

  const geometries = new Set();
  const materials = new Set();
  root.traverse((obj) => {
    if (obj.isMesh) {
      geometries.add(obj.geometry);
      materials.add(obj.material);
    }
  });

  assert.ok(geometries.has(headGeo));
  assert.ok(geometries.has(boxGeo));
  assert.ok(geometries.has(torsoGeo));
  assert.equal(geometries.size, 3);

  assert.ok(materials.has(coat));
  assert.ok(materials.has(boneMat));
  assert.ok(materials.has(pantsMat));
  assert.ok(materials.has(eyeMat));
  assert.ok(materials.has(shoeMat));
  assert.ok(materials.has(cheekMat));

  coat.dispose();
});

test('getCalaveraRigDescriptors and limb pivot constants expose all 20 pieces, pivots, and material overrides', () => {
  assert.deepEqual(CALAVERA_LEG_PIVOT, { x: 0.106, y: 0.741, z: 0 });
  assert.deepEqual(CALAVERA_KNEE_PIVOT, { x: 0, y: -0.33, z: 0 });
  assert.deepEqual(CALAVERA_ARM_PIVOT, { x: 0.229, y: 1.227, z: 0 });

  const coat = new MeshStandardMaterial({ color: 0xee4488 });
  const customBone = new MeshStandardMaterial({ color: 0xffffff });
  const customPants = new MeshStandardMaterial({ color: 0x111111 });
  const customEye = new MeshStandardMaterial({ color: 0x222222 });
  const customShoe = new MeshStandardMaterial({ color: 0x333333 });
  const customCheek = new MeshStandardMaterial({ color: 0x444444 });

  try {
    const defaults = getCalaveraRigDescriptors(coat);
    assert.equal(defaults.length, 20);

    const slotCounts = { body: 0, legL: 0, legR: 0, shinL: 0, shinR: 0, armL: 0, armR: 0 };
    for (const d of defaults) {
      assert.ok(d.slot in slotCounts, `unexpected slot ${d.slot}`);
      slotCounts[d.slot] += 1;
      assert.ok(d.geo === headGeo || d.geo === boxGeo || d.geo === torsoGeo);
      assert.ok(d.mat);
      assert.equal(d.position.length, 3);
      assert.equal(d.scale.length, 3);
    }
    assert.deepEqual(slotCounts, {
      body: 10,
      legL: 1,
      legR: 1,
      shinL: 2,
      shinR: 2,
      armL: 2,
      armR: 2,
    });

    const overrides = {
      bone: customBone,
      pants: customPants,
      eye: customEye,
      shoe: customShoe,
      cheek: customCheek,
    };
    const overriddenDescriptors = getCalaveraRigDescriptors(coat, overrides);
    const overriddenMaterials = new Set(overriddenDescriptors.map((d) => d.mat));
    assert.deepEqual(
      overriddenMaterials,
      new Set([coat, customBone, customPants, customEye, customShoe, customCheek]),
    );

    const { root, limbs } = buildCalaveraRig(coat, overrides);
    const rigMaterials = new Set();
    let meshCount = 0;
    root.traverse((obj) => {
      if (obj.isMesh) {
        meshCount += 1;
        rigMaterials.add(obj.material);
      }
    });
    assert.equal(meshCount, 20);
    assert.deepEqual(
      rigMaterials,
      new Set([coat, customBone, customPants, customEye, customShoe, customCheek]),
    );

    for (const [leg, arm, side, shin] of limbs) {
      assert.deepEqual(leg.position.toArray(), [
        side * CALAVERA_LEG_PIVOT.x,
        CALAVERA_LEG_PIVOT.y,
        CALAVERA_LEG_PIVOT.z,
      ]);
      assert.deepEqual(shin.position.toArray(), [
        CALAVERA_KNEE_PIVOT.x,
        CALAVERA_KNEE_PIVOT.y,
        CALAVERA_KNEE_PIVOT.z,
      ]);
      assert.equal(shin.parent, leg);
      assert.deepEqual(arm.position.toArray(), [
        side * CALAVERA_ARM_PIVOT.x,
        CALAVERA_ARM_PIVOT.y,
        CALAVERA_ARM_PIVOT.z,
      ]);
      assert.equal(arm.rotation.z, side * 0.12);
    }
  } finally {
    coat.dispose();
    customBone.dispose();
    customPants.dispose();
    customEye.dispose();
    customShoe.dispose();
    customCheek.dispose();
  }
});

test('addPiece applies default scale of 1 and attaches mesh to parent', () => {
  const coat = new MeshStandardMaterial({ color: 0x3366ff });
  const { body } = buildCalaveraRig(coat);
  const before = body.children.length;
  const piece = addPiece(body, boxGeo, coat, 1, 2, 3);
  assert.equal(body.children.length, before + 1);
  assert.deepEqual(piece.position.toArray(), [1, 2, 3]);
  assert.deepEqual(piece.scale.toArray(), [1, 1, 1]);
  coat.dispose();
});

test('projectNameplate skips projection when beyond maxDistSq and projects on-screen labels', () => {
  const camera = new PerspectiveCamera(65, 16 / 9, 0.1, 500);
  camera.position.set(0, 1.64, 0);
  camera.lookAt(0, 1.64, -10);
  camera.updateMatrixWorld();
  camera.updateProjectionMatrix();

  const label = { hidden: false, style: { transform: '' } };
  const scratch = new Vector3();
  let projectCalls = 0;
  const origProject = scratch.project.bind(scratch);
  scratch.project = (cam) => {
    projectCalls += 1;
    return origProject(cam);
  };

  // Beyond maxDistSq (distance 20, maxDistSq = 15^2 = 225) -> skips project()
  projectNameplate(label, 0, 1.64, -20, camera, 1280, 720, 15 ** 2, scratch);
  assert.equal(label.hidden, true);
  assert.equal(projectCalls, 0);

  // Within range and centered in front of camera -> visible and centered
  projectNameplate(label, 0, 1.64, -5, camera, 1280, 720, 15 ** 2, scratch);
  assert.equal(label.hidden, false);
  assert.equal(projectCalls, 1);
  assert.match(label.style.transform, /^translate3d\(640px,360px,0\) translate\(-50%,-100%\)$/);

  // Within range but behind camera -> hidden
  projectNameplate(label, 0, 1.64, 5, camera, 1280, 720, 15 ** 2, scratch);
  assert.equal(label.hidden, true);
  assert.equal(projectCalls, 2);
});

test('projectNameplate skips redundant label.hidden writes when visibility is unchanged', () => {
  const camera = new PerspectiveCamera(65, 16 / 9, 0.1, 500);
  camera.position.set(0, 1.64, 0);
  camera.lookAt(0, 1.64, -10);
  camera.updateMatrixWorld();
  camera.updateProjectionMatrix();

  let hidden = true;
  let hiddenWrites = 0;
  const label = {
    style: { transform: '' },
    get hidden() {
      return hidden;
    },
    set hidden(v) {
      hiddenWrites += 1;
      hidden = Boolean(v);
    },
  };
  const scratch = new Vector3();

  // Already hidden and beyond maxDistSq -> 0 writes
  projectNameplate(label, 0, 1.64, -20, camera, 1280, 720, 15 ** 2, scratch);
  projectNameplate(label, 0, 1.64, -25, camera, 1280, 720, 15 ** 2, scratch);
  assert.equal(label.hidden, true);
  assert.equal(hiddenWrites, 0);

  // Transition to visible -> 1 write, subsequent steady visible frames -> 0 additional writes
  projectNameplate(label, 0, 1.64, -5, camera, 1280, 720, 15 ** 2, scratch);
  assert.equal(label.hidden, false);
  assert.equal(hiddenWrites, 1);

  projectNameplate(label, 0, 1.64, -6, camera, 1280, 720, 15 ** 2, scratch);
  projectNameplate(label, 0, 1.64, -7, camera, 1280, 720, 15 ** 2, scratch);
  assert.equal(label.hidden, false);
  assert.equal(hiddenWrites, 1);

  // Transition back to hidden (behind camera) -> 1 write, steady hidden frames -> 0 additional writes
  projectNameplate(label, 0, 1.64, 5, camera, 1280, 720, 15 ** 2, scratch);
  assert.equal(label.hidden, true);
  assert.equal(hiddenWrites, 2);

  projectNameplate(label, 0, 1.64, 6, camera, 1280, 720, 15 ** 2, scratch);
  projectNameplate(label, 0, 1.64, -20, camera, 1280, 720, 15 ** 2, scratch);
  assert.equal(label.hidden, true);
  assert.equal(hiddenWrites, 2);
});

test('createCharacter uses shared geometries, projects at 1.91m within 30m, and disposes only coat', () => {
  withMockDom(({ namesContainer, appended }) => {
    const scene = new Scene();
    const character = createCharacter(scene, namesContainer, {
      id: 'p1',
      name: 'Miguel',
      color: '#e64980',
      x: 0,
      north: 10,
      floor: 0,
      angle: 0,
    });

    assert.equal(scene.children.length, 1);
    assert.equal(appended.length, 1);
    assert.equal(appended[0].className, 'avatar-name');

    const root = scene.children[0];
    const sharedGeos = new Set();
    let coatMat = null;
    root.traverse((obj) => {
      if (obj.isMesh) {
        if (obj.geometry === headGeo || obj.geometry === boxGeo || obj.geometry === torsoGeo) {
          sharedGeos.add(obj.geometry);
        }
        if (obj.geometry === torsoGeo) coatMat = obj.material;
      }
    });
    assert.equal(sharedGeos.size, 3);
    assert.ok(coatMat && coatMat !== boneMat && coatMat !== pantsMat);

    // Track dispose calls on coat vs shared resources
    let coatDisposed = false;
    const origCoatDispose = coatMat.dispose.bind(coatMat);
    coatMat.dispose = () => {
      coatDisposed = true;
      origCoatDispose();
    };
    let sharedDisposed = false;
    for (const res of [headGeo, boxGeo, torsoGeo, boneMat, cheekMat, pantsMat, eyeMat, shoeMat]) {
      const orig = res.dispose.bind(res);
      res.dispose = () => {
        sharedDisposed = true;
        orig();
      };
    }

    const camera = new PerspectiveCamera(65, 16 / 9, 0.1, 500);
    camera.position.set(0, 1.64, 0);
    camera.lookAt(0, 1.64, -10);
    camera.updateMatrixWorld();
    camera.updateProjectionMatrix();

    character.animate(camera, 1000, 600, 0.016);
    assert.equal(appended[0].hidden, false);
    assert.ok(appended[0].style.transform.startsWith('translate3d('));

    // Move camera > 30m away -> nameplate culled
    camera.position.set(0, 1.64, 30);
    camera.updateMatrixWorld();
    character.animate(camera, 1000, 600, 0.016);
    assert.equal(appended[0].hidden, true);

    character.dispose();
    assert.equal(scene.children.length, 0);
    assert.equal(appended[0].removed, true);
    assert.equal(coatDisposed, true);
    assert.equal(sharedDisposed, false);
  });
});

test('createNpcSystem reuses shared geometries and projects nameplates within 15m', () => {
  withMockDom(({ namesContainer, appended }) => {
    const scene = new Scene();
    const npcSystem = createNpcSystem(scene, namesContainer);
    const agents = npcSystem.getAgents();

    assert.ok(agents.length > 0);
    assert.equal(appended.length, agents.length);
    assert.equal(appended[0].className, 'npc-tag');

    // Verify NPC instanced batches reuse shared headGeo, boxGeo, torsoGeo
    const foundGeos = new Set();
    scene.traverse((obj) => {
      if (
        obj.isMesh &&
        (obj.geometry === headGeo || obj.geometry === boxGeo || obj.geometry === torsoGeo)
      ) {
        foundGeos.add(obj.geometry);
      }
    });
    const hasAccordion = agents.some((agent) => agent.hasAccordion);
    assert.equal(foundGeos.size, 3);
    assert.equal(hasAccordion, true);

    // Position camera 5m in front of first NPC -> visible
    const first = agents[0];
    const camera = new PerspectiveCamera(65, 16 / 9, 0.1, 500);
    camera.position.set(first.x, first.floor + 1.64, -first.north + 5);
    camera.lookAt(first.x, first.floor + 1.98, -first.north);
    camera.updateMatrixWorld();
    camera.updateProjectionMatrix();

    npcSystem.update(0.5, 0.016, camera, 1200, 800);
    assert.equal(first.label.hidden, false);
    assert.ok(first.label.style.transform.startsWith('translate3d('));

    // Move camera 20m away -> beyond 15m cull radius -> hidden
    camera.position.set(first.x, first.floor + 1.64, -first.north + 20);
    camera.lookAt(first.x, first.floor + 1.98, -first.north);
    camera.updateMatrixWorld();

    npcSystem.update(0.6, 0.016, camera, 1200, 800);
    assert.equal(first.label.hidden, true);
  });
});

function makeVisitor(index, overrides = {}) {
  const palette = ['#e64980', '#22b8cf', '#fab005', '#40c057', '#7950f2', '#fd7e14'];
  return {
    id: `v-${index}`,
    name: `Visitor ${index}`,
    color: palette[index % palette.length],
    x: (index % 6) * 2 - 5,
    north: 8 + Math.floor(index / 6) * 2,
    floor: 0,
    angle: (index * 0.35) % (Math.PI * 2),
    ...overrides,
  };
}

test('createCharacterSystem batches 23 remote visitors into 12 InstancedMeshes, 0 uninstanced Meshes, and 8 materials', () => {
  withMockDom(({ namesContainer }) => {
    const scene = new Scene();
    const sys = createCharacterSystem(scene, namesContainer);

    for (let i = 0; i < 23; i++) {
      sys.add(makeVisitor(i));
    }

    const camera = new PerspectiveCamera(65, 16 / 9, 0.1, 1400);
    camera.position.set(0, 1.64, 5);
    camera.lookAt(0, 1.2, -10);
    camera.updateMatrixWorld();
    camera.updateProjectionMatrix();

    sys.animate(camera, 1280, 720, 1 / 60);

    let instancedMeshes = 0;
    let uninstancedMeshes = 0;
    let totalInstances = 0;
    const materials = new Set();

    scene.traverse((obj) => {
      if (obj === scene) return;
      if (obj.isInstancedMesh) {
        instancedMeshes += 1;
        assert.equal(
          obj.frustumCulled,
          false,
          'InstancedMesh batches must have frustumCulled = false',
        );
        materials.add(obj.material);
        totalInstances += obj.count;
      } else if (obj.isMesh) {
        uninstancedMeshes += 1;
      }
    });

    assert.equal(instancedMeshes, 12, 'expected exactly 12 InstancedMesh draw calls');
    assert.equal(uninstancedMeshes, 0, 'expected 0 uninstanced THREE.Mesh objects');
    assert.equal(materials.size, 8, 'expected 8 distinct materials across all remote visitors');
    assert.equal(
      totalInstances,
      23 * 26,
      'expected 26 pieces * 23 visible visitors = 598 packed instances',
    );
  });
});

test('createCharacterSystem applies 180m distance and frustum culling while continuing position interpolation', () => {
  withMockDom(({ namesContainer }) => {
    const scene = new Scene();
    const sys = createCharacterSystem(scene, namesContainer);

    const batches = [];
    scene.traverse((obj) => {
      if (obj.isInstancedMesh) batches.push(obj);
    });

    const visitor = sys.add(makeVisitor(0, { x: 0, north: 10, floor: 0, angle: 0 }));
    sys.update({ id: 'v-0', x: 10, north: 20, floor: 0, angle: 1.0 });

    const camera = new PerspectiveCamera(65, 16 / 9, 0.1, 1400);
    // Distance > 180m away
    camera.position.set(500, 10, 500);
    camera.lookAt(500, 10, 400);
    camera.updateMatrixWorld();
    camera.updateProjectionMatrix();

    const x0 = visitor.x;
    const z0 = visitor.z;
    const rot0 = visitor.rotY;
    sys.animate(camera, 1280, 720, 0.1);

    assert.equal(
      batches.reduce((s, im) => s + im.count, 0),
      0,
      'expected 0 active instances beyond 180m',
    );
    assert.ok(
      batches.every((im) => !im.visible),
      'expected all empty batches hidden',
    );
    assert.ok(visitor.x > x0 + 1, 'culled visitor must continue interpolating x toward target');
    assert.ok(visitor.z < z0 - 1, 'culled visitor must continue interpolating z toward target');
    assert.notEqual(visitor.rotY, rot0, 'culled visitor must continue interpolating heading');

    // Move camera near visitor, facing directly at them
    camera.position.set(visitor.x, visitor.y + 1.6, visitor.z + 5);
    camera.lookAt(visitor.x, visitor.y + 1.0, visitor.z);
    camera.updateMatrixWorld();
    sys.animate(camera, 1280, 720, 1 / 60);

    assert.equal(
      batches.reduce((s, im) => s + im.count, 0),
      26,
      'expected 26 active instances when in view',
    );
    assert.ok(
      batches.every((im) => im.visible),
      'expected all batches visible',
    );

    // Turn camera 180 degrees away (off-frustum)
    camera.lookAt(visitor.x, visitor.y + 1.6, visitor.z + 50);
    camera.updateMatrixWorld();
    sys.animate(camera, 1280, 720, 1 / 60);

    assert.equal(
      batches.reduce((s, im) => s + im.count, 0),
      0,
      'expected 0 active instances when off-frustum',
    );
    assert.ok(
      batches.every((im) => !im.visible),
      'expected all empty batches hidden when off-frustum',
    );
  });
});

test('createCharacterSystem keeps coat instanceColor synchronized across culling shifts', () => {
  withMockDom(({ namesContainer }) => {
    const scene = new Scene();
    const sys = createCharacterSystem(scene, namesContainer);

    const colorBatches = [];
    scene.traverse((obj) => {
      if (obj.isInstancedMesh && obj.instanceColor) colorBatches.push(obj);
    });
    assert.equal(
      colorBatches.length,
      3,
      'expected 3 coat-tinted InstancedMesh buckets (torso, arms, head accent)',
    );

    sys.add(makeVisitor(0, { id: 'a', color: '#ff2244', x: -100, north: 0, floor: 0, angle: 0 }));
    sys.add(makeVisitor(1, { id: 'b', color: '#22ccff', x: 100, north: 0, floor: 0, angle: 0 }));

    const camera = new PerspectiveCamera(35, 1, 0.1, 1400);
    const readColor = new Color();
    const expectedA = new Color('#ff2244');
    const expectedB = new Color('#22ccff');

    // Focus tightly on visitor A
    camera.position.set(-100, 1.4, 4);
    camera.lookAt(-100, 1.1, 0);
    camera.updateMatrixWorld();
    camera.updateProjectionMatrix();
    sys.animate(camera, 800, 800, 1 / 60);

    for (const im of colorBatches) {
      assert.ok(im.count > 0);
      for (let k = 0; k < im.count; k++) {
        im.getColorAt(k, readColor);
        assert.ok(
          Math.abs(readColor.r - expectedA.r) < 1e-4 &&
            Math.abs(readColor.g - expectedA.g) < 1e-4 &&
            Math.abs(readColor.b - expectedA.b) < 1e-4,
          'expected visitor A coat color in packed slot',
        );
      }
    }

    // Switch focus tightly to visitor B
    camera.position.set(100, 1.4, 4);
    camera.lookAt(100, 1.1, 0);
    camera.updateMatrixWorld();
    sys.animate(camera, 800, 800, 1 / 60);

    for (const im of colorBatches) {
      assert.ok(im.count > 0);
      for (let k = 0; k < im.count; k++) {
        im.getColorAt(k, readColor);
        assert.ok(
          Math.abs(readColor.r - expectedB.r) < 1e-4 &&
            Math.abs(readColor.g - expectedB.g) < 1e-4 &&
            Math.abs(readColor.b - expectedB.b) < 1e-4,
          'expected visitor B coat color in packed slot after focus switch',
        );
      }
    }
  });
});

test('createCharacterSystem grows instance buffers safely when occupancy exceeds initial capacity', () => {
  withMockDom(({ namesContainer }) => {
    const scene = new Scene();
    const sys = createCharacterSystem(scene, namesContainer, { initialCapacity: 2 });
    assert.equal(sys.capacity, 2);

    for (let i = 0; i < 5; i++) {
      sys.add(makeVisitor(i, { x: i - 2, north: 10, floor: 0, angle: 0 }));
    }
    assert.ok(sys.capacity >= 5);

    const camera = new PerspectiveCamera(65, 16 / 9, 0.1, 1400);
    camera.position.set(0, 1.64, 5);
    camera.lookAt(0, 1.2, -10);
    camera.updateMatrixWorld();
    camera.updateProjectionMatrix();

    sys.animate(camera, 1280, 720, 1 / 60);

    let batchCount = 0;
    let totalInstances = 0;
    scene.traverse((obj) => {
      if (obj.isInstancedMesh) {
        batchCount += 1;
        totalInstances += obj.count;
      }
    });
    assert.equal(batchCount, 12, 'expected still 12 InstancedMesh batches after capacity growth');
    assert.equal(totalInstances, 5 * 26, 'expected all 5 visitors * 26 pieces packed after growth');
  });
});

test('createCharacterSystem matches createCharacter piece world matrices across walk and all 4 emotes', () => {
  const emotes = [null, 'wave', 'clap', 'cheer', 'heart'];

  for (const emote of emotes) {
    withMockDom(({ namesContainer }) => {
      const refScene = new Scene();
      const batchScene = new Scene();
      const player = {
        id: 'p1',
        name: 'Hector',
        color: '#ff8800',
        x: 2.5,
        north: 9.0,
        floor: 0.5,
        angle: 0.7,
      };

      const origNow = performance.now;
      let fakeNow = 1000;
      performance.now = () => fakeNow;
      try {
        const refChar = createCharacter(refScene, namesContainer, player);
        const batchSys = createCharacterSystem(batchScene, namesContainer);
        batchSys.add(player);

        if (emote) {
          refChar.triggerEmote(emote);
          batchSys.triggerEmote('p1', emote);
        }

        // Move target slightly so walk cycle is active too
        const nextPose = { id: 'p1', x: 4.0, north: 11.0, floor: 0.5, angle: 1.1 };
        refChar.update(nextPose);
        batchSys.update(nextPose);

        const camera = new PerspectiveCamera(65, 16 / 9, 0.1, 1400);
        camera.position.set(3, 2, 0);
        camera.lookAt(3, 1.5, -10);
        camera.updateMatrixWorld();
        camera.updateProjectionMatrix();

        // Advance several frames into the emote curve
        for (let step = 0; step < 8; step++) {
          fakeNow += 50;
          refChar.animate(camera, 1280, 720, 0.05);
          batchSys.animate(camera, 1280, 720, 0.05);
        }

        refScene.updateMatrixWorld(true);
        const refMatrices = [];
        refScene.traverse((obj) => {
          if (obj.isMesh) refMatrices.push(obj.matrixWorld.clone());
        });

        const batchMatrices = [];
        const tmp = new Matrix4();
        batchScene.traverse((obj) => {
          if (obj.isInstancedMesh) {
            for (let k = 0; k < obj.count; k++) {
              obj.getMatrixAt(k, tmp);
              batchMatrices.push(tmp.clone());
            }
          }
        });

        assert.equal(refMatrices.length, 26);
        assert.equal(batchMatrices.length, 26);

        // Every reference mesh world matrix must match a unique batched instance matrix
        const used = new Set();
        for (const rm of refMatrices) {
          const matchIdx = batchMatrices.findIndex((bm, idx) => {
            if (used.has(idx)) return false;
            for (let e = 0; e < 16; e++) {
              if (Math.abs(rm.elements[e] - bm.elements[e]) > 1e-5) return false;
            }
            return true;
          });
          assert.ok(matchIdx !== -1, `expected matching world matrix for emote=${emote}`);
          used.add(matchIdx);
        }
      } finally {
        performance.now = origNow;
      }
    });
  }
});

test('createCharacter and createCharacterSystem handle dt === 0 without NaN and preserve matrix parity', () => {
  withMockDom(({ namesContainer }) => {
    const refScene = new Scene();
    const batchScene = new Scene();
    const player = {
      id: 'p-zero-dt',
      name: 'Miguel',
      color: '#33aaee',
      x: 1.5,
      north: 8.0,
      floor: 0.25,
      angle: 0.4,
    };

    const origNow = performance.now;
    let fakeNow = 2000;
    performance.now = () => fakeNow;
    try {
      const refChar = createCharacter(refScene, namesContainer, player);
      const batchSys = createCharacterSystem(batchScene, namesContainer);
      const actor = batchSys.add(player);

      // Set a distinct target so dx/dz are non-zero when dt === 0
      const targetPose = { id: 'p-zero-dt', x: 6.5, north: 12.0, floor: 1.0, angle: 1.2 };
      refChar.update(targetPose);
      batchSys.update(targetPose);
      refChar.triggerEmote('wave');
      batchSys.triggerEmote('p-zero-dt', 'wave');

      const camera = new PerspectiveCamera(65, 16 / 9, 0.1, 1400);
      camera.position.set(1.5, 2, 0);
      camera.lookAt(1.5, 1.5, -8);
      camera.updateMatrixWorld();
      camera.updateProjectionMatrix();

      fakeNow += 250;
      refChar.animate(camera, 1280, 720, 0);
      batchSys.animate(camera, 1280, 720, 0);

      // Position, heading, pace, and stride must remain finite and unchanged at dt === 0
      assert.equal(actor.x, player.x);
      assert.equal(actor.y, player.floor);
      assert.equal(actor.z, -player.north);
      assert.equal(actor.rotY, -player.angle);
      assert.equal(actor.pace, 0);
      assert.equal(actor.stride, 0);

      refScene.updateMatrixWorld(true);
      const refMatrices = [];
      refScene.traverse((obj) => {
        if (obj.isMesh) refMatrices.push(obj.matrixWorld.clone());
      });

      const batchMatrices = [];
      const tmp = new Matrix4();
      batchScene.traverse((obj) => {
        if (obj.isInstancedMesh) {
          for (let k = 0; k < obj.count; k++) {
            obj.getMatrixAt(k, tmp);
            batchMatrices.push(tmp.clone());
          }
        }
      });

      assert.equal(refMatrices.length, 26);
      assert.equal(batchMatrices.length, 26);

      const used = new Set();
      for (const rm of refMatrices) {
        for (let e = 0; e < 16; e++) {
          assert.ok(Number.isFinite(rm.elements[e]), 'ref matrix must not contain NaN/Infinity');
        }
        const matchIdx = batchMatrices.findIndex((bm, idx) => {
          if (used.has(idx)) return false;
          for (let e = 0; e < 16; e++) {
            if (Math.abs(rm.elements[e] - bm.elements[e]) > 1e-5) return false;
          }
          return true;
        });
        assert.ok(matchIdx !== -1, 'expected matching world matrix at dt === 0');
        used.add(matchIdx);
      }
    } finally {
      performance.now = origNow;
    }
  });
});

test('emotes expire past EMOTE_DURATION in both createCharacter and createCharacterSystem', () => {
  withMockDom(({ namesContainer }) => {
    const refScene = new Scene();
    const neutralScene = new Scene();
    const batchScene = new Scene();
    const player = {
      id: 'p-emote-exp',
      name: 'Imelda',
      color: '#cc55ff',
      x: 0,
      north: 8,
      floor: 0,
      angle: 0,
    };

    const origNow = performance.now;
    let fakeNow = 5000;
    performance.now = () => fakeNow;
    try {
      const refChar = createCharacter(refScene, namesContainer, player);
      const neutralChar = createCharacter(neutralScene, namesContainer, player);
      const batchSys = createCharacterSystem(batchScene, namesContainer);
      const actor = batchSys.add(player);

      refChar.triggerEmote('cheer');
      batchSys.triggerEmote('p-emote-exp', 'cheer');
      assert.equal(actor.activeEmote, 'cheer');

      const camera = new PerspectiveCamera(65, 16 / 9, 0.1, 1400);
      camera.position.set(0, 2, 0);
      camera.lookAt(0, 1.2, -8);
      camera.updateMatrixWorld();
      camera.updateProjectionMatrix();

      // Mid-emote (0.5s): emote is active
      fakeNow += 500;
      refChar.animate(camera, 1280, 720, 0.05);
      neutralChar.animate(camera, 1280, 720, 0.05);
      batchSys.animate(camera, 1280, 720, 0.05);
      assert.equal(actor.activeEmote, 'cheer');

      // Advance past EMOTE_DURATION (2.0s total -> 2.1s elapsed)
      fakeNow += 1600;
      refChar.animate(camera, 1280, 720, 0.05);
      neutralChar.animate(camera, 1280, 720, 0.05);
      batchSys.animate(camera, 1280, 720, 0.05);
      assert.equal(actor.activeEmote, null, 'expected emote to expire past EMOTE_DURATION');

      refScene.updateMatrixWorld(true);
      neutralScene.updateMatrixWorld(true);
      const refMatrices = [];
      const neutralMatrices = [];
      refScene.traverse((obj) => {
        if (obj.isMesh) refMatrices.push(obj.matrixWorld.clone());
      });
      neutralScene.traverse((obj) => {
        if (obj.isMesh) neutralMatrices.push(obj.matrixWorld.clone());
      });

      const batchMatrices = [];
      const tmp = new Matrix4();
      batchScene.traverse((obj) => {
        if (obj.isInstancedMesh) {
          for (let k = 0; k < obj.count; k++) {
            obj.getMatrixAt(k, tmp);
            batchMatrices.push(tmp.clone());
          }
        }
      });

      assert.equal(refMatrices.length, 26);
      assert.equal(neutralMatrices.length, 26);
      assert.equal(batchMatrices.length, 26);

      // Both createCharacter and createCharacterSystem must return to the exact neutral pose
      for (let i = 0; i < 26; i++) {
        for (let e = 0; e < 16; e++) {
          assert.ok(
            Math.abs(refMatrices[i].elements[e] - neutralMatrices[i].elements[e]) <= 1e-5,
            'expected createCharacter to return to neutral pose after emote expiration',
          );
        }
      }
      const used = new Set();
      for (const nm of neutralMatrices) {
        const matchIdx = batchMatrices.findIndex((bm, idx) => {
          if (used.has(idx)) return false;
          for (let e = 0; e < 16; e++) {
            if (Math.abs(nm.elements[e] - bm.elements[e]) > 1e-5) return false;
          }
          return true;
        });
        assert.ok(
          matchIdx !== -1,
          'expected createCharacterSystem to match neutral pose after emote expiration',
        );
        used.add(matchIdx);
      }
    } finally {
      performance.now = origNow;
    }
  });
});

test('culled remote visitors continue locomotion and emote decay while off-screen', () => {
  withMockDom(({ namesContainer }) => {
    const refScene = new Scene();
    const batchScene = new Scene();
    const player = {
      id: 'p-culled',
      name: 'Ernesto',
      color: '#ffaa22',
      x: 0,
      north: 10,
      floor: 0,
      angle: 0,
    };

    const origNow = performance.now;
    let fakeNow = 10_000;
    performance.now = () => fakeNow;
    try {
      const refChar = createCharacter(refScene, namesContainer, player);
      const batchSys = createCharacterSystem(batchScene, namesContainer);
      const actor = batchSys.add(player);

      const batches = [];
      batchScene.traverse((obj) => {
        if (obj.isInstancedMesh) batches.push(obj);
      });

      const nextPose = { id: 'p-culled', x: 5, north: 14, floor: 0.5, angle: 0.9 };
      refChar.update(nextPose);
      batchSys.update(nextPose);
      refChar.triggerEmote('heart');
      batchSys.triggerEmote('p-culled', 'heart');

      // Camera > 180m away so remote visitor is culled
      const camera = new PerspectiveCamera(65, 16 / 9, 0.1, 1400);
      camera.position.set(500, 10, 500);
      camera.lookAt(500, 10, 400);
      camera.updateMatrixWorld();
      camera.updateProjectionMatrix();

      // Step through and past EMOTE_DURATION while culled
      for (let step = 0; step < 5; step++) {
        fakeNow += 500;
        refChar.animate(camera, 1280, 720, 0.1);
        batchSys.animate(camera, 1280, 720, 0.1);
      }

      assert.equal(
        batches.reduce((s, im) => s + im.count, 0),
        0,
        'expected culled visitor to produce 0 instances',
      );
      assert.equal(actor.activeEmote, null, 'culled visitor emote must expire past EMOTE_DURATION');
      assert.ok(actor.x > 4, 'culled visitor must continue interpolating x');
      assert.ok(actor.z < -13, 'culled visitor must continue interpolating z');
      assert.ok(actor.stride > 0, 'culled visitor must continue advancing stride');

      // Move camera back into view and step once more
      camera.position.set(actor.x, actor.y + 1.6, actor.z + 5);
      camera.lookAt(actor.x, actor.y + 1.1, actor.z);
      camera.updateMatrixWorld();
      fakeNow += 50;
      refChar.animate(camera, 1280, 720, 0.05);
      batchSys.animate(camera, 1280, 720, 0.05);

      refScene.updateMatrixWorld(true);
      const refMatrices = [];
      refScene.traverse((obj) => {
        if (obj.isMesh) refMatrices.push(obj.matrixWorld.clone());
      });

      const batchMatrices = [];
      const tmp = new Matrix4();
      batchScene.traverse((obj) => {
        if (obj.isInstancedMesh) {
          for (let k = 0; k < obj.count; k++) {
            obj.getMatrixAt(k, tmp);
            batchMatrices.push(tmp.clone());
          }
        }
      });

      assert.equal(batchMatrices.length, 26);
      const used = new Set();
      for (const rm of refMatrices) {
        const matchIdx = batchMatrices.findIndex((bm, idx) => {
          if (used.has(idx)) return false;
          for (let e = 0; e < 16; e++) {
            if (Math.abs(rm.elements[e] - bm.elements[e]) > 1e-5) return false;
          }
          return true;
        });
        assert.ok(
          matchIdx !== -1,
          'expected culled visitor to match reference pose once back in view',
        );
        used.add(matchIdx);
      }
    } finally {
      performance.now = origNow;
    }
  });
});

test('23 stationary remote visitors produce 0 steady-state DOM writes across all 4 nameplate and bubble scenarios', () => {
  withMockDom((dom) => {
    const scene = new Scene();
    const sys = createCharacterSystem(scene, dom.namesContainer);
    for (let i = 0; i < 23; i++) {
      sys.add(makeVisitor(i));
    }

    const camera = new PerspectiveCamera(65, 16 / 9, 0.1, 1400);
    camera.updateProjectionMatrix();

    const origNow = performance.now;
    let fakeNow = 10_000;
    performance.now = () => fakeNow;
    try {
      // Scenario 1: On-screen within 30m (no bubbles)
      camera.position.set(0, 1.64, 5);
      camera.lookAt(0, 1.2, -10);
      camera.updateMatrixWorld();
      sys.animate(camera, 1280, 720, 1 / 60);
      dom.resetDomWrites();
      for (let f = 0; f < 10; f++) {
        fakeNow += 16;
        sys.animate(camera, 1280, 720, 1 / 60);
      }
      assert.equal(
        dom.getTotalDomWrites(),
        0,
        'Scenario 1 (on-screen): expected 0 steady-state DOM writes',
      );

      // Scenario 2: Beyond 30m (labels hidden)
      camera.position.set(0, 1.64, 45);
      camera.lookAt(0, 1.2, -10);
      camera.updateMatrixWorld();
      sys.animate(camera, 1280, 720, 1 / 60);
      dom.resetDomWrites();
      for (let f = 0; f < 10; f++) {
        fakeNow += 16;
        sys.animate(camera, 1280, 720, 1 / 60);
      }
      assert.equal(
        dom.getTotalDomWrites(),
        0,
        'Scenario 2 (beyond 30m): expected 0 steady-state DOM writes',
      );

      // Scenario 3: Active chat bubbles on-screen (well before fade window)
      camera.position.set(0, 1.64, 5);
      camera.lookAt(0, 1.2, -10);
      camera.updateMatrixWorld();
      for (let i = 0; i < 23; i++) {
        sys.showBubble(`v-${i}`, `Hola ${i}`, 'chat');
      }
      sys.animate(camera, 1280, 720, 1 / 60);
      dom.resetDomWrites();
      for (let f = 0; f < 10; f++) {
        fakeNow += 16;
        sys.animate(camera, 1280, 720, 1 / 60);
      }
      assert.equal(
        dom.getTotalDomWrites(),
        0,
        'Scenario 3 (active bubbles): expected 0 steady-state DOM writes',
      );

      // Scenario 4: Expired chat bubbles on-screen
      fakeNow += 6000;
      sys.animate(camera, 1280, 720, 1 / 60); // transitions bubbles to expired/hidden
      dom.resetDomWrites();
      for (let f = 0; f < 10; f++) {
        fakeNow += 16;
        sys.animate(camera, 1280, 720, 1 / 60);
      }
      assert.equal(
        dom.getTotalDomWrites(),
        0,
        'Scenario 4 (expired bubbles): expected 0 steady-state DOM writes',
      );
    } finally {
      performance.now = origNow;
    }
  });
});

test('createCharacterSystem remove() and clear() clean up DOM nodes, hide empty batches, and preserve shared resources', () => {
  withMockDom(({ namesContainer, appended }) => {
    const scene = new Scene();
    const sys = createCharacterSystem(scene, namesContainer);

    const sharedResources = [
      headGeo,
      boxGeo,
      torsoGeo,
      boneMat,
      cheekMat,
      pantsMat,
      eyeMat,
      shoeMat,
    ];
    const origDisposes = sharedResources.map((r) => r.dispose.bind(r));
    let sharedDisposed = false;
    sharedResources.forEach((r, idx) => {
      r.dispose = () => {
        sharedDisposed = true;
        origDisposes[idx]();
      };
    });

    try {
      sys.add(makeVisitor(0, { id: 'p0' }));
      sys.add(makeVisitor(1, { id: 'p1' }));
      sys.showBubble('p0', 'Hello!');
      sys.showBubble('p1', 'Hi there!');

      const camera = new PerspectiveCamera(65, 16 / 9, 0.1, 1400);
      camera.position.set(0, 1.64, 5);
      camera.lookAt(0, 1.2, -10);
      camera.updateMatrixWorld();
      camera.updateProjectionMatrix();
      sys.animate(camera, 1280, 720, 1 / 60);

      assert.equal(appended.length, 4, 'expected 2 labels + 2 bubbles');

      // Remove p0 -> its label and bubble are removed
      sys.remove('p0');
      assert.equal(sys.size, 1);
      assert.equal(appended[0].removed, true);
      assert.equal(appended[2].removed, true);
      assert.equal(appended[1].removed, false);
      assert.equal(appended[3].removed, false);

      // Clear -> remaining DOM nodes removed and all batches reset to count = 0, visible = false
      sys.clear();
      assert.equal(sys.size, 0);
      assert.equal(appended[1].removed, true);
      assert.equal(appended[3].removed, true);

      const batches = [];
      scene.traverse((obj) => {
        if (obj.isInstancedMesh) batches.push(obj);
      });
      assert.equal(batches.length, 12);
      assert.ok(
        batches.every((im) => im.count === 0 && !im.visible),
        'clear() must hide all empty batches',
      );
      assert.equal(sharedDisposed, false, 'shared geometries and materials must never be disposed');
    } finally {
      sharedResources.forEach((r, idx) => {
        r.dispose = origDisposes[idx];
      });
    }
  });
});

test('createCharacterSystem initializes and updates voice dataset attributes via setVoice()', () => {
  withMockDom(({ namesContainer, appended }) => {
    const scene = new Scene();
    const sys = createCharacterSystem(scene, namesContainer);

    sys.add(makeVisitor(0, { id: 'speaker-1', mic: true, speaking: true, muted: false }));
    const label = appended[0];
    assert.equal(label.dataset.visitorId, 'speaker-1');
    assert.equal(label.dataset.mic, 'true');
    assert.equal(label.dataset.muted, 'false');
    assert.equal(label.dataset.speaking, 'true');

    sys.setVoice('speaker-1', { mic: true, speaking: true, muted: true });
    assert.equal(label.dataset.mic, 'true');
    assert.equal(label.dataset.muted, 'true');
    assert.equal(label.dataset.speaking, 'false');

    sys.setVoice('speaker-1', { mic: false, speaking: true, muted: false });
    assert.equal(label.dataset.mic, 'false');
    assert.equal(label.dataset.muted, 'false');
    assert.equal(label.dataset.speaking, 'false');

    // Unknown id is a safe no-op
    assert.doesNotThrow(() =>
      sys.setVoice('missing-id', { mic: true, speaking: true, muted: false }),
    );
  });
});

test('cached nameplate dimensions eliminate steady-state layout reads and forced reflows across moving frames', () => {
  withMockDom({ offsetWidth: 140, offsetHeight: 24 }, (dom) => {
    const scene = new Scene();
    const npcSys = createNpcSystem(scene, dom.namesContainer);
    const charSys = createCharacterSystem(scene, dom.namesContainer);

    // Pick 4 stationary NPCs and place them at an isolated cluster within 15m in front of camera
    const agents = npcSys.getAgents();
    const stationaryAgents = agents.filter((a) => a.def.path.length < 2 || a.def.speed <= 0.05);
    assert.ok(stationaryAgents.length >= 4, 'expected at least 4 stationary NPCs');
    const visibleNpcs = new Set(stationaryAgents.slice(0, 4));
    const camBaseX = 500;
    const camBaseY = 1.64;
    const camBaseZ = 500;

    let visibleIdx = 0;
    for (const a of visibleNpcs) {
      a.x = camBaseX + (visibleIdx - 1.5) * 1.4;
      a.north = -(camBaseZ - 6);
      a.floor = 0;
      visibleIdx += 1;
    }

    // Add 12 remote visitors within 30m in front of camera, 4 with active chat bubbles
    for (let i = 0; i < 12; i++) {
      charSys.add({
        id: `plaza-v-${i}`,
        name: `Visitor ${i}`,
        color: '#f59e0b',
        x: camBaseX + ((i % 4) - 1.5) * 1.5,
        north: -(camBaseZ - 8 - Math.floor(i / 4) * 2),
        floor: 0,
        angle: 0,
      });
      if (i < 4) {
        charSys.showBubble(`plaza-v-${i}`, `Hola ${i}`, 'chat');
      }
    }

    const camera = new PerspectiveCamera(65, 16 / 9, 0.1, 1400);
    camera.position.set(camBaseX, camBaseY, camBaseZ);
    camera.lookAt(camBaseX, 1.5, camBaseZ - 10);
    camera.updateMatrixWorld();
    camera.updateProjectionMatrix();

    // Frame 1: first visible frame measures each of the 16 visible nameplates once
    dom.resetLayoutMetrics();
    dom.resetDomWrites();
    npcSys.update(0.016, 0, camera, 1280, 720);
    charSys.animate(camera, 1280, 720, 1 / 60);

    const visibleNpcLabels = agents.filter((a) => !a.label.hidden).length;
    const visibleVisitorLabels = [...charSys.getActors().values()].filter(
      (a) => !a.label.hidden,
    ).length;
    assert.equal(visibleNpcLabels, 4, 'expected 4 visible NPC nameplates');
    assert.equal(visibleVisitorLabels, 12, 'expected 12 visible visitor nameplates');
    assert.equal(
      dom.getLayoutReads(),
      36,
      'Frame 1 should measure 16 visible labels (32 reads) and 4 visible chat bubbles (4 reads)',
    );
    assert.equal(
      dom.getForcedReflows(),
      2,
      'Frame 1 should trigger 2 batched forced reflows (1 for NPCs, 1 for visitors)',
    );

    // Frames 2..10: camera moves every frame so transforms are actively rewritten,
    // yet cached dimensions must produce 0 layout reads and 0 forced reflows.
    dom.resetLayoutMetrics();
    dom.resetDomWrites();
    for (let f = 1; f <= 9; f++) {
      camera.position.set(camBaseX + f * 0.15, camBaseY, camBaseZ - f * 0.05);
      camera.lookAt(camBaseX, 1.5, camBaseZ - 10);
      camera.updateMatrixWorld();
      npcSys.update(0.016 * (f + 1), 0, camera, 1280, 720);
      charSys.animate(camera, 1280, 720, 1 / 60);
    }

    assert.ok(
      dom.getTransformWrites() > 0,
      'moving camera frames must still update nameplate transforms',
    );
    assert.equal(
      dom.getLayoutReads(),
      0,
      'steady moving frames must perform 0 offsetWidth/offsetHeight reads',
    );
    assert.equal(
      dom.getForcedReflows(),
      0,
      'steady moving frames must trigger 0 forced synchronous layouts',
    );
  });
});

test('NPC refreshLocale() invalidates cached nameplate dimensions and re-measures on next visible frame', () => {
  withMockDom({ offsetWidth: 100, offsetHeight: 24 }, (dom) => {
    const scene = new Scene();
    const npcSys = createNpcSystem(scene, dom.namesContainer);
    const target = npcSys.getAgents().find((a) => a.def.path.length < 2 || a.def.speed <= 0.05);
    assert.ok(target, 'expected a stationary NPC');

    // Place target at an isolated coordinate so only this NPC is within 15m of the camera
    target.x = 500;
    target.north = -500;
    target.floor = 0;

    // Place camera so target is near the left edge of the viewport where width affects clamping
    const camera = new PerspectiveCamera(65, 16 / 9, 0.1, 1400);
    camera.position.set(target.x + 5.4, target.floor + 1.64, -target.north + 5);
    camera.lookAt(target.x + 5.4, target.floor + 1.64, -target.north);
    camera.updateMatrixWorld();
    camera.updateProjectionMatrix();

    // Frame 1: measure initial 100x24 width -> clamped minX = 8 + 50 = 58
    dom.resetLayoutMetrics();
    npcSys.update(0.016, 0, camera, 1280, 720);
    assert.equal(target.label.hidden, false);
    assert.match(target.label.style.transform, /^translate3d\(58px,/);

    // Subsequent frame without locale refresh -> 0 reads
    dom.resetLayoutMetrics();
    npcSys.update(0.032, 0, camera, 1280, 720);
    assert.equal(dom.getLayoutReads(), 0);

    // Locale refresh invalidates cached dimensions; simulate wider translated label (180px)
    npcSys.refreshLocale();
    target.label.offsetWidth = 180;
    dom.resetLayoutMetrics();
    npcSys.update(0.048, 0, camera, 1280, 720);
    assert.equal(dom.getLayoutReads(), 2, 'expected re-measurement after refreshLocale()');
    // New clamped minX = 8 + 90 = 98
    assert.match(target.label.style.transform, /^translate3d\(98px,/);

    // Following frame uses newly cached 180px width with 0 reads
    dom.resetLayoutMetrics();
    npcSys.update(0.064, 0, camera, 1280, 720);
    assert.equal(dom.getLayoutReads(), 0);
  });
});

test('visitor setVoice() invalidates cached nameplate dimensions only when voice dataset changes', () => {
  withMockDom({ offsetWidth: 100, offsetHeight: 24 }, (dom) => {
    const scene = new Scene();
    const charSys = createCharacterSystem(scene, dom.namesContainer);
    const singleChar = createCharacter(
      scene,
      dom.namesContainer,
      makeVisitor(1, { id: 'solo', x: -5.4, north: 5, floor: 0 }),
    );
    charSys.add(makeVisitor(0, { id: 'batched', x: -5.4, north: 5, floor: 0 }));

    const batchedLabel = charSys.getActors().get('batched').label;
    const soloLabel = dom.appended[0];

    const camera = new PerspectiveCamera(65, 16 / 9, 0.1, 1400);
    camera.position.set(0, 1.64, 0);
    camera.lookAt(0, 1.64, -5);
    camera.updateMatrixWorld();
    camera.updateProjectionMatrix();

    // Frame 1: measure both labels (100x24 -> left-edge clamped minX = 8 + 50 = 58)
    dom.resetLayoutMetrics();
    charSys.animate(camera, 1280, 720, 1 / 60);
    singleChar.animate(camera, 1280, 720, 1 / 60);
    assert.equal(dom.getLayoutReads(), 4);
    assert.match(batchedLabel.style.transform, /^translate3d\(58px,/);
    assert.match(soloLabel.style.transform, /^translate3d\(58px,/);

    // Calling setVoice() with unchanged state must NOT invalidate cached sizes
    charSys.setVoice('batched', { mic: false, speaking: false, muted: false });
    singleChar.setVoice({ mic: false, speaking: false, muted: false });
    dom.resetLayoutMetrics();
    charSys.animate(camera, 1280, 720, 1 / 60);
    singleChar.animate(camera, 1280, 720, 1 / 60);
    assert.equal(dom.getLayoutReads(), 0, 'no-op setVoice() must not invalidate cached size');

    // Enabling mic changes dataset.mic -> invalidates cache -> re-measures wider label (140px)
    batchedLabel.offsetWidth = 140;
    soloLabel.offsetWidth = 140;
    charSys.setVoice('batched', { mic: true, speaking: false, muted: false });
    singleChar.setVoice({ mic: true, speaking: false, muted: false });
    dom.resetLayoutMetrics();
    charSys.animate(camera, 1280, 720, 1 / 60);
    singleChar.animate(camera, 1280, 720, 1 / 60);
    assert.equal(dom.getLayoutReads(), 4, 'changed setVoice() must re-measure both labels');
    // New clamped minX = 8 + 70 = 78
    assert.match(batchedLabel.style.transform, /^translate3d\(78px,/);
    assert.match(soloLabel.style.transform, /^translate3d\(78px,/);

    // Subsequent frame reuses newly cached 140px width with 0 reads
    dom.resetLayoutMetrics();
    charSys.animate(camera, 1280, 720, 1 / 60);
    singleChar.animate(camera, 1280, 720, 1 / 60);
    assert.equal(dom.getLayoutReads(), 0);
  });
});

test('positionNameplate does not cache zero dimensions and preserves fallback and edge clamping', () => {
  withMockDom((dom) => {
    const label = document.createElement('span');

    // With 0x0 mock metrics, fallback 190x24 applies: minX = 8 + 95 = 103, minY = 8 + 24 = 32
    positionNameplate(label, { x: -0.99, y: 0.99, z: 0 }, 1280, 720);
    assert.equal(label.style.transform, 'translate3d(103px,32px,0) translate(-50%,-100%)');

    // Because 0x0 was NOT cached, once real positive dimensions appear they are measured and cached
    label.offsetWidth = 120;
    label.offsetHeight = 28;
    dom.resetLayoutMetrics();
    positionNameplate(label, { x: -0.99, y: 0.99, z: 0 }, 1280, 720);
    assert.equal(dom.getLayoutReads(), 2);
    // Clamped with 120x28: minX = 8 + 60 = 68, minY = 8 + 28 = 36
    assert.equal(label.style.transform, 'translate3d(68px,36px,0) translate(-50%,-100%)');

    // Bottom-right clamping with cached 120x28: maxX = 1280 - 8 - 60 = 1212, maxY = 720 - 8 = 712
    dom.resetLayoutMetrics();
    positionNameplate(label, { x: 0.99, y: -0.99, z: 0 }, 1280, 720);
    assert.equal(dom.getLayoutReads(), 0, 'cached positive dimensions should not re-read layout');
    assert.equal(label.style.transform, 'translate3d(1212px,712px,0) translate(-50%,-100%)');

    // Explicit invalidation forces a single re-measurement on next visible frame
    invalidateNameplateSize(label);
    label.offsetWidth = 160;
    dom.resetLayoutMetrics();
    positionNameplate(label, { x: 0.99, y: -0.99, z: 0 }, 1280, 720);
    assert.equal(dom.getLayoutReads(), 2);
    // maxX = 1280 - 8 - 80 = 1192
    assert.equal(label.style.transform, 'translate3d(1192px,712px,0) translate(-50%,-100%)');
  });
});

test('makePieceMatrix composes translation, scale, and XYZ Euler rotation with sensible defaults', () => {
  const posOnly = makePieceMatrix(1, 2, 3);
  const pos = new Vector3();
  pos.setFromMatrixPosition(posOnly);
  assert.deepEqual(pos.toArray(), [1, 2, 3]);
  // Default scale is (1, 1, 1) and rotation is identity
  assert.equal(posOnly.elements[0], 1);
  assert.equal(posOnly.elements[5], 1);
  assert.equal(posOnly.elements[10], 1);

  const transformed = makePieceMatrix(0.5, -1.25, 2.0, 2, 3, 4, -Math.PI / 2, 0, 0);
  const expected = new Matrix4()
    .makeTranslation(0.5, -1.25, 2.0)
    .multiply(new Matrix4().makeRotationX(-Math.PI / 2))
    .multiply(new Matrix4().makeScale(2, 3, 4));
  for (let i = 0; i < 16; i++) {
    assert.ok(
      Math.abs(transformed.elements[i] - expected.elements[i]) < 1e-6,
      `element ${i} mismatch`,
    );
  }
});

test('createInstancedBatcher deduplicates buckets, dirty-checks uploads, culls, grows capacity, and disposes safely', () => {
  const scene = new Scene();
  const coatMat = new MeshStandardMaterial({ color: 0xffffff });
  const batcher = createInstancedBatcher(scene, { colorMaterial: coatMat });

  const b0 = batcher.registerBucket(boxGeo, boneMat);
  const b0Dup = batcher.registerBucket(boxGeo, boneMat);
  const b1 = batcher.registerBucket(torsoGeo, coatMat);
  assert.equal(b0, b0Dup, 'identical (geo, mat) must share one bucket');
  assert.notEqual(b0, b1);
  assert.equal(batcher.bucketCount, 2);

  batcher.allocate(1);
  assert.equal(batcher.capacity, 1);
  assert.equal(scene.children.length, 2);

  const plainMesh = scene.children[b0];
  const colorMesh = scene.children[b1];
  assert.equal(plainMesh.isInstancedMesh, true);
  assert.equal(plainMesh.frustumCulled, false);
  assert.equal(plainMesh.instanceColor, null);
  assert.equal(colorMesh.frustumCulled, false);
  assert.ok(colorMesh.instanceColor, 'colorMaterial bucket must pre-allocate instanceColor');
  assert.equal(colorMesh.instanceColor.count, 1);

  const camera = new PerspectiveCamera(60, 16 / 9, 0.1, 1000);
  camera.position.set(0, 1.6, 5);
  camera.lookAt(0, 1.05, 0);
  camera.updateMatrixWorld();
  camera.updateProjectionMatrix();

  const pieces = [
    { bucketIndex: b0, slot: 0, localMatrix: makePieceMatrix(0, 1, 0) },
    { bucketIndex: b0, slot: 0, localMatrix: makePieceMatrix(0, 2, 0) },
    { bucketIndex: b1, slot: 0, localMatrix: makePieceMatrix(0, 0.5, 0) },
  ];
  const slotMats = [new Matrix4().makeTranslation(0, 0, 0)];
  const red = new Color('#ff2244');
  const blue = new Color('#2266ff');

  // Frame 1: in view -> visible and uploads matrix & color buffers
  batcher.beginFrame(camera);
  assert.equal(batcher.isVisible(0, 0, 0), true, 'actor in front within 180m should be visible');
  assert.equal(batcher.isVisible(0, 0, -200), false, 'actor beyond 180m should be distance-culled');
  assert.equal(batcher.isVisible(0, 0, 20), false, 'actor behind camera should be frustum-culled');

  const matVer0 = plainMesh.instanceMatrix.version;
  const colVer0 = colorMesh.instanceColor.version;
  batcher.packPieces(pieces, slotMats, red);
  batcher.endFrame();

  assert.equal(plainMesh.count, 2);
  assert.equal(plainMesh.visible, true);
  assert.equal(colorMesh.count, 1);
  assert.equal(colorMesh.visible, true);
  assert.equal(plainMesh.instanceMatrix.version, matVer0 + 1);
  assert.equal(colorMesh.instanceColor.version, colVer0 + 1);

  // Frame 2: identical matrices & colors -> 0 GPU buffer uploads
  batcher.beginFrame(camera);
  batcher.packPieces(pieces, slotMats, red);
  batcher.endFrame();
  assert.equal(plainMesh.instanceMatrix.version, matVer0 + 1, 'steady matrix must not re-upload');
  assert.equal(colorMesh.instanceColor.version, colVer0 + 1, 'steady color must not re-upload');

  // Frame 3: color changes -> only color buffer uploads
  batcher.beginFrame(camera);
  batcher.packPieces(pieces, slotMats, blue);
  batcher.endFrame();
  assert.equal(plainMesh.instanceMatrix.version, matVer0 + 1);
  assert.equal(colorMesh.instanceColor.version, colVer0 + 2);

  // hideAll() hides meshes and resets counts
  batcher.hideAll();
  assert.equal(plainMesh.count, 0);
  assert.equal(plainMesh.visible, false);
  assert.equal(colorMesh.count, 0);
  assert.equal(colorMesh.visible, false);

  // Track shared resource disposal across ensureCapacity() and dispose()
  const sharedResources = [boxGeo, torsoGeo, boneMat, coatMat];
  const origDisposes = sharedResources.map((r) => r.dispose.bind(r));
  let sharedDisposed = false;
  sharedResources.forEach((r, idx) => {
    r.dispose = () => {
      sharedDisposed = true;
      origDisposes[idx]();
    };
  });

  try {
    batcher.ensureCapacity(3);
    assert.ok(batcher.capacity >= 3);
    assert.equal(scene.children.length, 2, 'capacity growth must replace meshes without leaking');
    assert.equal(sharedDisposed, false, 'ensureCapacity must not dispose shared geo/mat');

    batcher.dispose();
    assert.equal(scene.children.length, 0, 'dispose must remove all InstancedMeshes from scene');
    assert.equal(sharedDisposed, false, 'dispose must not dispose shared geo/mat');
    assert.doesNotThrow(() => batcher.dispose(), 'dispose must be idempotent');
  } finally {
    sharedResources.forEach((r, idx) => {
      r.dispose = origDisposes[idx];
    });
    coatMat.dispose();
  }
});

test('computeAvatarPose lowers torso, bends legs forward, relaxes arms, suppresses stride, and preserves emotes while seated', () => {
  const { legPitch } = computeSeatedLegAngles(SIT_BODY_DROP);
  const pose = { bodyY: 0, bodyTilt: 0, legX: [0, 0], armX: [0, 0], armZ: [0, 0] };
  const noEmote = { elapsed: 0, env: 0 };

  // Seated with non-zero pace/stride -> walking stride is suppressed when sitBlend === 1
  computeAvatarPose(
    { activeEmote: null, stride: Math.PI / 2, pace: 1, sitBlend: 1 },
    noEmote,
    pose,
  );
  assert.ok(Math.abs(pose.bodyY + SIT_BODY_DROP) < 1e-6, `expected bodyY -${SIT_BODY_DROP}`);
  assert.ok(Math.abs(pose.legX[0] - legPitch) < 1e-6);
  assert.ok(Math.abs(pose.legX[1] - legPitch) < 1e-6);
  assert.ok(Math.abs(pose.armX[0] - SIT_ARM_PITCH) < 1e-6);
  assert.ok(Math.abs(pose.armX[1] - SIT_ARM_PITCH) < 1e-6);

  // Mid-transition sitBlend === 0.5 blends linearly between standing and seated
  computeAvatarPose({ activeEmote: null, stride: 0, pace: 0, sitBlend: 0.5 }, noEmote, pose);
  assert.ok(Math.abs(pose.bodyY + SIT_BODY_DROP * 0.5) < 1e-6);
  assert.ok(Math.abs(pose.legX[0] - legPitch * 0.5) < 1e-6);
  assert.ok(Math.abs(pose.armX[0] - SIT_ARM_PITCH * 0.5) < 1e-6);

  // Upper-body emotes (wave, clap) remain active while seated
  const fullEmote = { elapsed: 0.5, env: 1 };
  computeAvatarPose({ activeEmote: 'wave', stride: 0, pace: 0, sitBlend: 1 }, fullEmote, pose);
  assert.ok(Math.abs(pose.armX[1] - 2.55) < 1e-6, 'right arm must wave while seated');
  assert.ok(Math.abs(pose.armX[0] - SIT_ARM_PITCH) < 1e-6, 'left arm stays relaxed while waving');
  assert.ok(Math.abs(pose.legX[0] - legPitch) < 1e-6, 'legs remain seated during wave');

  computeAvatarPose({ activeEmote: 'clap', stride: 0, pace: 0, sitBlend: 1 }, fullEmote, pose);
  assert.ok(Math.abs(pose.armX[0] - 1.55) < 1e-6, 'left arm must clap while seated');
  assert.ok(Math.abs(pose.armX[1] - 1.55) < 1e-6, 'right arm must clap while seated');
});

test('createCharacter and createCharacterSystem render seated pose, snap under reducedMotion, and lower nameplate anchor', () => {
  withMockDom(({ namesContainer, appended }) => {
    const scene = new Scene();
    const camera = new PerspectiveCamera(65, 16 / 9, 0.1, 500);
    camera.position.set(0, 1.64, 0);
    camera.lookAt(0, 1.64, -10);
    camera.updateMatrixWorld();
    camera.updateProjectionMatrix();

    // Local avatar created standing, then transitions to sitting
    const local = createCharacter(scene, namesContainer, {
      id: 'local-1',
      name: 'Local',
      color: '#e66559',
      x: 0,
      north: 6,
      floor: 0,
      angle: 0,
      sitting: false,
    });
    const localRoot = scene.children[0];
    const localBody = localRoot.children[0];
    const localLabel = appended[0];

    local.animate(camera, 1000, 600, 0.016, false);
    const standingTransform = localLabel.style.transform;
    const standingMatch = standingTransform.match(/translate3d\([^,]+,(\d+)px,0\)/);
    assert.ok(standingMatch, 'expected standing nameplate transform');
    const standingScreenY = Number(standingMatch[1]);
    assert.ok(Math.abs(localBody.position.y) < 1e-4);

    // Smoothly begin sitting
    local.update({ x: 0, north: 6, floor: 0, angle: 0, sitting: true });
    local.animate(camera, 1000, 600, 0.05, false);
    assert.ok(
      localBody.position.y < -0.05 && localBody.position.y > -SIT_BODY_DROP,
      'sitBlend should ease smoothly without snapping when reducedMotion is false',
    );

    // Snap immediately under reducedMotion
    local.animate(camera, 1000, 600, 0.016, true);
    assert.ok(Math.abs(localBody.position.y + SIT_BODY_DROP) < 1e-6);
    const seatedMatch = localLabel.style.transform.match(/translate3d\([^,]+,(\d+)px,0\)/);
    assert.ok(seatedMatch, 'expected seated nameplate transform');
    const seatedScreenY = Number(seatedMatch[1]);
    assert.ok(
      seatedScreenY > standingScreenY,
      `expected seated nameplate screen Y (${seatedScreenY}) lower on screen than standing (${standingScreenY})`,
    );

    // Remote system: visitor added already seated renders with sitBlend === 1 immediately
    const system = createCharacterSystem(scene, namesContainer, { initialCapacity: 4 });
    const seatedActor = system.add({
      id: 'remote-seated',
      name: 'SeatedPeer',
      color: '#52c6b2',
      x: 1,
      north: 6,
      floor: 0,
      angle: 0,
      sitting: true,
    });
    assert.equal(seatedActor.sitting, true);
    assert.equal(seatedActor.sitBlend, 1);

    system.animate(camera, 1000, 600, 0.016, false);
    const seatedRemoteLabelY = Number(
      seatedActor.label.style.transform.match(/translate3d\([^,]+,(\d+)px,0\)/)?.[1],
    );

    // Stand up under reducedMotion -> snaps back to standing
    system.update({
      id: 'remote-seated',
      x: 1,
      north: 6,
      floor: 0,
      angle: 0,
      sitting: false,
    });
    system.animate(camera, 1000, 600, 0.016, true);
    assert.equal(seatedActor.sitting, false);
    assert.equal(seatedActor.sitBlend, 0);
    const standingRemoteLabelY = Number(
      seatedActor.label.style.transform.match(/translate3d\([^,]+,(\d+)px,0\)/)?.[1],
    );
    assert.ok(
      seatedRemoteLabelY > standingRemoteLabelY,
      `expected remote seated nameplate (${seatedRemoteLabelY}) lower than standing (${standingRemoteLabelY})`,
    );
    assert.ok(NAMEPLATE_BASE_Y > SIT_BODY_DROP);

    local.dispose();
    system.dispose();
  });
});

test('createInstancedBatcher uploads only dirty float subranges and skips uploads when count shrinks', () => {
  const scene = new Scene();
  const coatMat = new MeshStandardMaterial({ color: 0xffffff });
  const batcher = createInstancedBatcher(scene, { colorMaterial: coatMat });

  const b0 = batcher.registerBucket(boxGeo, boneMat);
  batcher.registerBucket(boxGeo, boneMat); // 2 pieces per unit in b0
  const b1 = batcher.registerBucket(torsoGeo, coatMat); // 1 piece per unit in b1

  batcher.allocate(5);
  const plainMesh = scene.children[b0];
  const colorMesh = scene.children[b1];

  const camera = new PerspectiveCamera(60, 16 / 9, 0.1, 1000);
  camera.position.set(0, 1.6, 5);
  camera.lookAt(0, 1.05, 0);
  camera.updateMatrixWorld();
  camera.updateProjectionMatrix();

  const pieces = [
    { bucketIndex: b0, slot: 0, localMatrix: makePieceMatrix(0, 1, 0) },
    { bucketIndex: b0, slot: 0, localMatrix: makePieceMatrix(0, 2, 0) },
    { bucketIndex: b1, slot: 0, localMatrix: makePieceMatrix(0, 0.5, 0) },
  ];
  const slot0 = [new Matrix4().makeTranslation(-2, 0, 0)];
  const slot1 = [new Matrix4().makeTranslation(0, 0, 0)];
  const slot2 = [new Matrix4().makeTranslation(2, 0, 0)];
  const red = new Color('#ff2244');
  const green = new Color('#22cc66');
  const blue = new Color('#2266ff');
  const gold = new Color('#ffbb22');

  try {
    // Frame 1: initial pack of 3 units into capacity 5 -> uploads only active range [0, 3 units)
    batcher.beginFrame(camera);
    batcher.packPieces(pieces, slot0, red);
    batcher.packPieces(pieces, slot1, green);
    batcher.packPieces(pieces, slot2, blue);
    batcher.endFrame();

    assert.equal(plainMesh.count, 6);
    assert.equal(colorMesh.count, 3);
    assert.deepEqual(plainMesh.instanceMatrix.updateRanges, [{ start: 0, count: 6 * 16 }]);
    assert.deepEqual(colorMesh.instanceMatrix.updateRanges, [{ start: 0, count: 3 * 16 }]);
    assert.deepEqual(colorMesh.instanceColor.updateRanges, [{ start: 0, count: 3 * 3 }]);

    const plainVer1 = plainMesh.instanceMatrix.version;
    const colorMatVer1 = colorMesh.instanceMatrix.version;
    const colorColVer1 = colorMesh.instanceColor.version;

    // Frame 2: only middle unit (unit 1) moves -> only unit 1 float subrange uploaded, 0 color uploads
    const slot1Moved = [new Matrix4().makeTranslation(0.5, 0, 0)];
    batcher.beginFrame(camera);
    batcher.packPieces(pieces, slot0, red);
    batcher.packPieces(pieces, slot1Moved, green);
    batcher.packPieces(pieces, slot2, blue);
    batcher.endFrame();

    assert.equal(plainMesh.instanceMatrix.version, plainVer1 + 1);
    assert.equal(colorMesh.instanceMatrix.version, colorMatVer1 + 1);
    assert.equal(colorMesh.instanceColor.version, colorColVer1, 'unchanged colors must not upload');
    assert.deepEqual(plainMesh.instanceMatrix.updateRanges, [{ start: 2 * 16, count: 2 * 16 }]);
    assert.deepEqual(colorMesh.instanceMatrix.updateRanges, [{ start: 1 * 16, count: 1 * 16 }]);

    // Frame 3: only unit 2 changes color -> 0 matrix uploads, only unit 2 color subrange uploaded
    const plainVer2 = plainMesh.instanceMatrix.version;
    const colorMatVer2 = colorMesh.instanceMatrix.version;
    batcher.beginFrame(camera);
    batcher.packPieces(pieces, slot0, red);
    batcher.packPieces(pieces, slot1Moved, green);
    batcher.packPieces(pieces, slot2, gold);
    batcher.endFrame();

    assert.equal(plainMesh.instanceMatrix.version, plainVer2);
    assert.equal(colorMesh.instanceMatrix.version, colorMatVer2);
    assert.equal(colorMesh.instanceColor.version, colorColVer1 + 1);
    assert.deepEqual(colorMesh.instanceColor.updateRanges, [{ start: 2 * 3, count: 1 * 3 }]);

    // Frame 4: shrink active count from 3 to 2 without changing units 0 & 1 -> 0 GPU uploads
    const colorColVer3 = colorMesh.instanceColor.version;
    batcher.beginFrame(camera);
    batcher.packPieces(pieces, slot0, red);
    batcher.packPieces(pieces, slot1Moved, green);
    batcher.endFrame();

    assert.equal(plainMesh.count, 4);
    assert.equal(plainMesh.visible, true);
    assert.equal(colorMesh.count, 2);
    assert.equal(colorMesh.visible, true);
    assert.equal(
      plainMesh.instanceMatrix.version,
      plainVer2,
      'shrinking count must not upload matrices',
    );
    assert.equal(
      colorMesh.instanceMatrix.version,
      colorMatVer2,
      'shrinking count must not upload matrices',
    );
    assert.equal(
      colorMesh.instanceColor.version,
      colorColVer3,
      'shrinking count must not upload colors',
    );

    // Frame 5: grow active count from 2 back to 3 (units 0 & 1 unchanged) -> only newly active unit 2 uploaded
    batcher.beginFrame(camera);
    batcher.packPieces(pieces, slot0, red);
    batcher.packPieces(pieces, slot1Moved, green);
    batcher.packPieces(pieces, slot2, gold);
    batcher.endFrame();

    assert.equal(plainMesh.count, 6);
    assert.equal(colorMesh.count, 3);
    assert.equal(plainMesh.instanceMatrix.version, plainVer2 + 1);
    assert.equal(colorMesh.instanceMatrix.version, colorMatVer2 + 1);
    assert.equal(colorMesh.instanceColor.version, colorColVer3 + 1);
    assert.deepEqual(plainMesh.instanceMatrix.updateRanges, [{ start: 4 * 16, count: 2 * 16 }]);
    assert.deepEqual(colorMesh.instanceMatrix.updateRanges, [{ start: 2 * 16, count: 1 * 16 }]);
    assert.deepEqual(colorMesh.instanceColor.updateRanges, [{ start: 2 * 3, count: 1 * 3 }]);

    // Frame 6: ensureCapacity reallocates buffers -> generation increments and active range uploads
    const genBefore = batcher.generation;
    batcher.ensureCapacity(8);
    assert.equal(batcher.generation, genBefore + 1);
    const grownPlain = scene.children[b0];
    const grownColor = scene.children[b1];

    batcher.beginFrame(camera);
    batcher.packPieces(pieces, slot0, red);
    batcher.packPieces(pieces, slot1Moved, green);
    batcher.endFrame();

    assert.equal(grownPlain.count, 4);
    assert.equal(grownColor.count, 2);
    assert.deepEqual(grownPlain.instanceMatrix.updateRanges, [{ start: 0, count: 4 * 16 }]);
    assert.deepEqual(grownColor.instanceMatrix.updateRanges, [{ start: 0, count: 2 * 16 }]);
    assert.deepEqual(grownColor.instanceColor.updateRanges, [{ start: 0, count: 2 * 3 }]);
  } finally {
    batcher.dispose();
    coatMat.dispose();
  }
});

test('createCharacterSystem settles idle visitors, skips rig recomputation on steady frames, and repacks on state or order changes', () => {
  withMockDom(({ namesContainer }) => {
    const scene = new Scene();
    const camera = new PerspectiveCamera(65, 16 / 9, 0.1, 500);
    camera.position.set(0, 1.64, 0);
    camera.lookAt(0, 1.64, -10);
    camera.updateMatrixWorld();
    camera.updateProjectionMatrix();

    const system = createCharacterSystem(scene, namesContainer, { initialCapacity: 4 });
    const p0 = system.add({
      id: 'v0',
      name: 'V0',
      color: '#e66559',
      x: -2,
      north: 8,
      floor: 0,
      angle: 0,
    });
    const p1 = system.add({
      id: 'v1',
      name: 'V1',
      color: '#52c6b2',
      x: 0,
      north: 8,
      floor: 0,
      angle: 0,
    });
    const p2 = system.add({
      id: 'v2',
      name: 'V2',
      color: '#f2b84b',
      x: 2,
      north: 8,
      floor: 0,
      angle: 0,
    });

    // Frame 1: initial pack of all 3 visible visitors
    system.animate(camera, 1000, 600, 0.016, false);
    const meshes = scene.children.filter((c) => c.isInstancedMesh);
    assert.ok(meshes.length > 0);
    // Find a 1-piece-per-unit bucket (e.g., torso coat bucket with instanceColor and count === 3)
    const coatMesh = meshes.find((m) => m.instanceColor && m.count === 3);
    assert.ok(coatMesh, 'expected a 1-piece-per-unit coat InstancedMesh bucket');

    const matVersionsAfterFrame1 = meshes.map((m) => m.instanceMatrix.version);
    const colVerAfterFrame1 = coatMesh.instanceColor.version;

    // Frame 2: all 3 settled and idle -> 0 GPU uploads
    system.animate(camera, 1000, 600, 0.016, false);
    assert.deepEqual(
      meshes.map((m) => m.instanceMatrix.version),
      matVersionsAfterFrame1,
      'settled idle visitors must produce 0 matrix uploads',
    );
    assert.equal(coatMesh.instanceColor.version, colVerAfterFrame1);

    // Plant sentinel values in v0 (index 0) and v2 (index 2) to prove packPieces is skipped
    const origV0M12 = coatMesh.instanceMatrix.array[0 * 16 + 12];
    coatMesh.instanceMatrix.array[0 * 16 + 12] = 999.25;
    coatMesh.instanceMatrix.array[2 * 16 + 12] = -999.25;

    // Frame 3: still settled -> sentinels remain untouched (rig recomputation & packPieces skipped)
    system.animate(camera, 1000, 600, 0.016, false);
    assert.equal(
      coatMesh.instanceMatrix.array[0 * 16 + 12],
      999.25,
      'settled visitor v0 must skip packPieces',
    );
    assert.equal(
      coatMesh.instanceMatrix.array[2 * 16 + 12],
      -999.25,
      'settled visitor v2 must skip packPieces',
    );
    assert.deepEqual(
      meshes.map((m) => m.instanceMatrix.version),
      matVersionsAfterFrame1,
    );

    // Frame 4: move only v2 -> v2 repacks and only v2's matrix subrange uploads; v0 stays skipped
    system.update({ id: 'v2', x: 3.5, north: 8, floor: 0, angle: 0.4, sitting: false });
    system.animate(camera, 1000, 600, 0.016, false);
    assert.equal(
      coatMesh.instanceMatrix.array[0 * 16 + 12],
      999.25,
      'unmoved v0 must remain on fast path while v2 moves',
    );
    assert.notEqual(
      coatMesh.instanceMatrix.array[2 * 16 + 12],
      -999.25,
      'moving v2 must immediately repack',
    );
    assert.deepEqual(coatMesh.instanceMatrix.updateRanges, [{ start: 2 * 16, count: 16 }]);
    assert.equal(
      coatMesh.instanceColor.version,
      colVerAfterFrame1,
      'moving v2 without color change must not upload instanceColor',
    );

    // Step until v2 settles deterministically via epsilon snapping
    for (let i = 0; i < 120; i++) {
      system.animate(camera, 1000, 600, 0.016, false);
    }
    assert.equal(p2.x, p2.targetX, 'x must snap to exact targetX');
    assert.equal(p2.z, p2.targetZ, 'z must snap to exact targetZ');
    assert.equal(p2.rotY, -p2.targetAngle, 'rotY must snap to exact -targetAngle');
    assert.equal(p2.pace, 0, 'pace must snap to exact 0');

    // One more frame after settling -> 0 uploads
    const settledVersions = meshes.map((m) => m.instanceMatrix.version);
    system.animate(camera, 1000, 600, 0.016, false);
    assert.deepEqual(
      meshes.map((m) => m.instanceMatrix.version),
      settledVersions,
      'newly settled visitor must stop uploading',
    );

    // Restore v0 sentinel and verify sitting, handRaised, and emote each trigger immediate repack
    coatMesh.instanceMatrix.array[0 * 16 + 12] = origV0M12;
    coatMesh.instanceMatrix.array[1 * 16 + 12] = 777.5;
    system.update({ id: 'v1', x: 0, north: 8, floor: 0, angle: 0, sitting: true });
    system.animate(camera, 1000, 600, 0.016, true);
    assert.notEqual(
      coatMesh.instanceMatrix.array[1 * 16 + 12],
      777.5,
      'sitting must trigger repack',
    );
    assert.equal(p1.sitBlend, 1);

    coatMesh.instanceMatrix.array[1 * 16 + 12] = 777.5;
    system.setHandRaised('v1', true);
    system.animate(camera, 1000, 600, 0.016, false);
    assert.notEqual(
      coatMesh.instanceMatrix.array[1 * 16 + 12],
      777.5,
      'handRaised must trigger repack',
    );

    coatMesh.instanceMatrix.array[1 * 16 + 12] = 777.5;
    system.triggerEmote('v1', 'wave');
    system.animate(camera, 1000, 600, 0.016, false);
    assert.notEqual(
      coatMesh.instanceMatrix.array[1 * 16 + 12],
      777.5,
      'triggerEmote must trigger repack',
    );

    // Clearing emote repacks back to resting pose and then settles
    system.clearBubble('v1');
    system.animate(camera, 1000, 600, 0.016, false);
    const afterEmoteVersions = meshes.map((m) => m.instanceMatrix.version);
    system.animate(camera, 1000, 600, 0.016, false);
    assert.deepEqual(
      meshes.map((m) => m.instanceMatrix.version),
      afterEmoteVersions,
      'visitor must re-settle after emote clears',
    );

    // Frustum / packing order shift: move v0 behind camera so v1 shifts from slot 1 to slot 0
    p0.x = 0;
    p0.z = 25;
    p0.targetX = 0;
    p0.targetZ = 25;
    system.animate(camera, 1000, 600, 0.016, false);
    assert.equal(coatMesh.count, 2, 'culled v0 must shrink active count to 2');
    // Slot 0 must now hold v1's coat color (#52c6b2)
    const expectedV1Color = new Color('#52c6b2');
    assert.ok(
      Math.abs(coatMesh.instanceColor.array[0] - expectedV1Color.r) < 1e-4 &&
        Math.abs(coatMesh.instanceColor.array[1] - expectedV1Color.g) < 1e-4 &&
        Math.abs(coatMesh.instanceColor.array[2] - expectedV1Color.b) < 1e-4,
      'shifted packing order must immediately repack v1 into slot 0',
    );

    system.dispose();
  });
});

test('batched nameplate projection executes 92 uncached NPCs in 1 forced reflow with strict 3-phase ordering and batches locale re-measures', () => {
  withMockDom({ offsetWidth: 140, offsetHeight: 24 }, (dom) => {
    const scene = new Scene();
    const npcSys = createNpcSystem(scene, dom.namesContainer);
    const agents = npcSys.getAgents();
    assert.equal(agents.length, worldCounts.npcs, `expected ${worldCounts.npcs} NPC agents`);

    // Place all NPCs stationary within 15m in front of camera
    for (let i = 0; i < agents.length; i++) {
      agents[i].def = { ...agents[i].def, speed: 0 };
      agents[i].x = (i % 16) * 0.3 - 2.25;
      agents[i].north = 5 + Math.floor(i / 16) * 0.3;
      agents[i].floor = 0;
    }

    // Instrument operation order across all 57 NPC labels to verify strict 3-phase execution
    const phases = [];
    for (const a of agents) {
      const lbl = a.label;
      const hiddenDesc = Object.getOwnPropertyDescriptor(lbl, 'hidden');
      const wDesc = Object.getOwnPropertyDescriptor(lbl, 'offsetWidth');
      const hDesc = Object.getOwnPropertyDescriptor(lbl, 'offsetHeight');
      const tDesc = Object.getOwnPropertyDescriptor(lbl.style, 'transform');

      Object.defineProperty(lbl, 'hidden', {
        get: hiddenDesc.get,
        set(v) {
          phases.push('hidden');
          hiddenDesc.set.call(this, v);
        },
        configurable: true,
      });
      Object.defineProperty(lbl, 'offsetWidth', {
        get() {
          phases.push('read');
          return wDesc.get.call(this);
        },
        set: wDesc.set,
        configurable: true,
      });
      Object.defineProperty(lbl, 'offsetHeight', {
        get() {
          phases.push('read');
          return hDesc.get.call(this);
        },
        set: hDesc.set,
        configurable: true,
      });
      Object.defineProperty(lbl.style, 'transform', {
        get: tDesc.get,
        set(v) {
          phases.push('transform');
          tDesc.set.call(this, v);
        },
        configurable: true,
      });
    }

    const camera = new PerspectiveCamera(65, 16 / 9, 0.1, 1400);
    camera.position.set(0, 1.64, 5);
    camera.lookAt(0, 1.64, -10);
    camera.updateMatrixWorld();
    camera.updateProjectionMatrix();

    dom.resetLayoutMetrics();
    npcSys.update(0.1, 0.016, camera, 1280, 720);

    assert.equal(
      agents.filter((a) => !a.label.hidden).length,
      worldCounts.npcs,
      `all ${worldCounts.npcs} NPC labels should be visible`,
    );
    assert.equal(
      dom.getLayoutReads(),
      worldCounts.npcs * 2,
      `${worldCounts.npcs} uncached NPCs should perform ${worldCounts.npcs * 2} offset reads`,
    );
    assert.equal(
      dom.getForcedReflows(),
      1,
      '92 uncached NPCs must trigger at most 1 forced synchronous layout',
    );

    // Verify strict phase ordering: all hidden writes < all reads < all transform writes
    const lastHidden = phases.lastIndexOf('hidden');
    const firstRead = phases.indexOf('read');
    const lastRead = phases.lastIndexOf('read');
    const firstTransform = phases.indexOf('transform');
    assert.ok(lastHidden >= 0 && firstRead > lastHidden, 'all hidden writes must precede reads');
    assert.ok(
      lastRead >= firstRead && firstTransform > lastRead,
      'all offset reads must precede transform writes',
    );

    // Locale switch invalidates all 57 NPC labels -> re-measures in 1 batched forced layout
    dom.resetLayoutMetrics();
    npcSys.refreshLocale();
    for (const a of agents) {
      a.label.offsetWidth = 170;
    }
    npcSys.update(0.2, 0.016, camera, 1280, 720);
    assert.equal(
      dom.getLayoutReads(),
      worldCounts.npcs * 2,
      `refreshLocale must re-measure all ${worldCounts.npcs} visible NPCs`,
    );
    assert.equal(
      dom.getForcedReflows(),
      1,
      'refreshLocale re-measurement must execute in 1 batched forced layout',
    );
  });
});

test('beginNameplateFrame shares a single batched read pass across 24 remote players, local avatar, and NPCs with synchronized bubbles', () => {
  withMockDom({ offsetWidth: 130, offsetHeight: 24 }, (dom) => {
    const scene = new Scene();
    const npcSys = createNpcSystem(scene, dom.namesContainer);
    const charSys = createCharacterSystem(scene, dom.namesContainer);
    const localAvatar = createCharacter(scene, dom.namesContainer, {
      id: 'local-player',
      name: 'LocalHero',
      color: '#22b8cf',
      x: 0,
      north: 4,
      floor: 0,
      angle: 0,
    });

    const agents = npcSys.getAgents();
    for (let i = 0; i < agents.length; i++) {
      agents[i].def = { ...agents[i].def, speed: 0 };
      agents[i].x = (i % 16) * 0.3 - 2.25;
      agents[i].north = 5 + Math.floor(i / 16) * 0.3;
      agents[i].floor = 0;
    }

    for (let i = 0; i < 24; i++) {
      charSys.add({
        id: `remote-${i}`,
        name: `Player ${i}`,
        color: '#e64980',
        x: (i % 6) * 0.5 - 1.5,
        north: 5 + Math.floor(i / 6) * 0.5,
        floor: 0,
        angle: 0,
      });
    }
    charSys.showBubble('remote-0', 'Hola!', 'chat');
    localAvatar.showBubble('Hello!', 'chat');

    const camera = new PerspectiveCamera(65, 16 / 9, 0.1, 1400);
    camera.position.set(0, 1.64, 5);
    camera.lookAt(0, 1.64, -10);
    camera.updateMatrixWorld();
    camera.updateProjectionMatrix();

    dom.resetLayoutMetrics();
    beginNameplateFrame();
    try {
      npcSys.update(0.1, 0.016, camera, 1280, 720);
      localAvatar.animate(camera, 1280, 720, 0.016);
      charSys.animate(camera, 1280, 720, 0.016);
    } finally {
      flushNameplateFrame();
    }

    const totalVisible = agents.length + 24 + 1;
    assert.equal(
      dom.getLayoutReads(),
      totalVisible * 2 + 2,
      `expected ${totalVisible * 2 + 2} offset reads across NPCs, remote players, local avatar, and 2 active chat bubbles`,
    );
    assert.equal(
      dom.getForcedReflows(),
      1,
      `all ${agents.length} NPCs + 24 remote players + local avatar must share 1 forced synchronous layout`,
    );

    // Chat bubble visibility and transform stay synchronized on the same frame
    const remote0 = charSys.getActors().get('remote-0');
    assert.equal(remote0.label.hidden, false);
    assert.equal(remote0.bubble.hidden, false);
    assert.ok(remote0.bubble.style.transform.startsWith('translate3d('));

    // Steady-state next frame with camera pan performs 0 layout reads and 0 forced reflows
    camera.position.set(0.3, 1.64, 5);
    camera.updateMatrixWorld();
    dom.resetLayoutMetrics();
    beginNameplateFrame();
    try {
      npcSys.update(0.2, 0.016, camera, 1280, 720);
      localAvatar.animate(camera, 1280, 720, 0.016);
      charSys.animate(camera, 1280, 720, 0.016);
    } finally {
      flushNameplateFrame();
    }
    assert.equal(dom.getLayoutReads(), 0);
    assert.equal(dom.getForcedReflows(), 0);

    localAvatar.dispose();
    charSys.dispose();
  });
});

test('beginNameplateFrame batches concurrent chat bubbles and emoji reactions across 92 NPCs, 24 remote players, and local avatar with 1 onset reflow and 0 steady-state reflows', () => {
  const parseTranslateY = (transform) => {
    const match = /translate3d\(-?\d+px,(-?\d+)px,0\)/.exec(transform);
    return match ? Number(match[1]) : NaN;
  };

  withMockDom({ offsetWidth: 130, offsetHeight: 24 }, (dom) => {
    const scene = new Scene();
    const npcSys = createNpcSystem(scene, dom.namesContainer);
    const charSys = createCharacterSystem(scene, dom.namesContainer);
    const localAvatar = createCharacter(scene, dom.namesContainer, {
      id: 'local-player',
      name: 'LocalHero',
      color: '#22b8cf',
      x: 0,
      north: 4,
      floor: 0,
      angle: 0,
    });

    const agents = npcSys.getAgents();
    for (let i = 0; i < agents.length; i++) {
      agents[i].def = { ...agents[i].def, speed: 0 };
      agents[i].x = (i % 16) * 0.3 - 2.25;
      agents[i].north = 5 + Math.floor(i / 16) * 0.3;
      agents[i].floor = 0;
    }

    for (let i = 0; i < 24; i++) {
      charSys.add({
        id: `remote-${i}`,
        name: `Player ${i}`,
        color: '#e64980',
        x: (i % 6) * 0.5 - 1.5,
        north: 5 + Math.floor(i / 6) * 0.5,
        floor: 0,
        angle: 0,
      });
      charSys.showBubble(`remote-${i}`, `Hola ${i}!`, 'chat');
      charSys.triggerEmote(`remote-${i}`, i % 2 === 0 ? '🔥' : 'wave');
    }
    localAvatar.showBubble('Hello plaza!', 'chat');
    localAvatar.triggerEmote('🎉');

    // Give chat bubbles a distinct height to verify exact bubble-height measurement
    const remoteActors = [...charSys.getActors().values()];
    for (const actor of remoteActors) {
      actor.bubble.offsetHeight = 36;
    }
    const localBubble = dom.appended.findLast((el) => el.className === 'avatar-bubble');
    const localReaction = dom.appended.findLast((el) => el.className === 'avatar-reaction');
    localBubble.offsetHeight = 36;

    const camera = new PerspectiveCamera(65, 16 / 9, 0.1, 1400);
    camera.position.set(0, 1.64, 5);
    camera.lookAt(0, 1.64, -10);
    camera.updateMatrixWorld();
    camera.updateProjectionMatrix();

    const runFrame = (elapsed, frameW = 1280, frameH = 720) => {
      beginNameplateFrame();
      try {
        npcSys.update(elapsed, 0.016, camera, frameW, frameH);
        localAvatar.animate(camera, frameW, frameH, 0.016);
        charSys.animate(camera, frameW, frameH, 0.016);
      } finally {
        flushNameplateFrame();
      }
    };

    // Onset frame: NPCs + 24 remote players + 1 local avatar (2 reads each) + 25 chat bubbles (1 read each) in 1 shared reflow
    dom.resetLayoutMetrics();
    runFrame(0.1);

    const totalNameplates = agents.length + 24 + 1;
    const totalActiveChatBubbles = 24 + 1;
    assert.equal(
      dom.getLayoutReads(),
      totalNameplates * 2 + totalActiveChatBubbles,
      'onset frame must measure each uncached nameplate (width+height) and active chat bubble (height) once',
    );
    assert.equal(
      dom.getForcedReflows(),
      1,
      `onset frame with ${agents.length} NPCs, 24 remote visitors, and local avatar with concurrent chat bubbles and reactions must share 1 forced reflow`,
    );

    // Reactions must be visible and positioned strictly above their chat bubbles on onset
    for (const actor of remoteActors) {
      assert.equal(actor.bubble.hidden, false);
      assert.equal(actor.reaction.hidden, false);
      const bubbleY = parseTranslateY(actor.bubble.style.transform);
      const reactionY = parseTranslateY(actor.reaction.style.transform);
      assert.ok(
        reactionY < bubbleY,
        `expected remote reaction (${reactionY}) strictly above bubble (${bubbleY})`,
      );
    }
    assert.equal(localBubble.hidden, false);
    assert.equal(localReaction.hidden, false);
    assert.ok(
      parseTranslateY(localReaction.style.transform) < parseTranslateY(localBubble.style.transform),
      'expected local reaction strictly above local chat bubble',
    );

    // Steady-state panning and reaction float/fade frames must perform 0 layout reads and 0 forced reflows
    const remote0 = charSys.getActors().get('remote-0');
    const onsetReactionY = parseTranslateY(remote0.reaction.style.transform);
    const originalNow = performance.now.bind(performance);
    const baseNow = originalNow();
    try {
      const floatOffsetsMs = [250, 800, 1500, 2200];
      for (let idx = 0; idx < floatOffsetsMs.length; idx++) {
        const fakeNow = baseNow + floatOffsetsMs[idx];
        performance.now = () => fakeNow;
        camera.position.set(0.15 * (idx + 1), 1.64, 5);
        camera.updateMatrixWorld();
        dom.resetLayoutMetrics();
        runFrame(0.2 + idx * 0.1);
        assert.equal(
          dom.getLayoutReads(),
          0,
          `steady-state pan/float frame at +${floatOffsetsMs[idx]}ms must perform 0 layout reads`,
        );
        assert.equal(
          dom.getForcedReflows(),
          0,
          `steady-state pan/float frame at +${floatOffsetsMs[idx]}ms must perform 0 forced reflows`,
        );
      }
      assert.ok(
        Number(remote0.reaction.style.opacity) < 1,
        'expected reaction opacity to fade during the last 0.45s of its 2.5s lifetime',
      );
    } finally {
      performance.now = originalNow;
    }

    // Re-center camera and verify reaction floats upward over its lifetime without layout reads
    camera.position.set(0, 1.64, 5);
    camera.updateMatrixWorld();
    remote0.reactionStartedAt = performance.now() - 1500;
    dom.resetLayoutMetrics();
    runFrame(0.7);
    assert.equal(dom.getLayoutReads(), 0);
    assert.equal(dom.getForcedReflows(), 0);
    assert.ok(
      parseTranslateY(remote0.reaction.style.transform) < onsetReactionY,
      'expected reaction to float higher as its lifetime progresses',
    );

    // Chat text update invalidates only that bubble's cached height and re-measures once
    const prevRemote0ReactionY = parseTranslateY(remote0.reaction.style.transform);
    dom.resetLayoutMetrics();
    charSys.showBubble('remote-0', 'Updated multi-line chat bubble message', 'chat');
    remote0.bubble.offsetHeight = 60;
    runFrame(0.8);
    assert.equal(dom.getLayoutReads(), 1, 'updating one chat bubble must re-measure only 1 bubble');
    assert.equal(dom.getForcedReflows(), 1, 'bubble text update must trigger at most 1 reflow');
    assert.ok(
      parseTranslateY(remote0.reaction.style.transform) < prevRemote0ReactionY,
      'taller chat bubble must shift reaction strictly higher',
    );

    // Viewport width resize invalidates cached chat bubble heights and re-measures in 1 shared reflow
    for (const actor of remoteActors) {
      actor.bubble.offsetHeight = 48;
    }
    localBubble.offsetHeight = 48;
    dom.resetLayoutMetrics();
    runFrame(0.9, 960, 720);
    assert.equal(
      dom.getLayoutReads(),
      totalActiveChatBubbles,
      'viewport width change must re-measure each active chat bubble once',
    );
    assert.ok(
      dom.getForcedReflows() <= 1,
      'viewport width change re-measurement must trigger at most 1 forced reflow',
    );

    // Next frame at the new viewport width returns to 0 reads and 0 reflows
    dom.resetLayoutMetrics();
    runFrame(1.0, 960, 720);
    assert.equal(dom.getLayoutReads(), 0);
    assert.equal(dom.getForcedReflows(), 0);

    // clearBubble() invalidates the bubble height cache so subsequent bubble+reaction re-measures once
    dom.resetLayoutMetrics();
    charSys.clearBubble('remote-0');
    charSys.showBubble('remote-0', 'Fresh message after clear', 'chat');
    charSys.triggerEmote('remote-0', '👏');
    remote0.bubble.offsetHeight = 42;
    runFrame(1.1, 960, 720);
    assert.equal(dom.getLayoutReads(), 1);
    assert.equal(dom.getForcedReflows(), 1);

    localAvatar.dispose();
    charSys.dispose();
  });
});

test('createCharacterSystem batches local avatar with remote visitors in 12 InstancedMeshes and 0 uninstanced meshes, including solo third-person', () => {
  withMockDom(({ namesContainer }) => {
    const scene = new Scene();
    const camera = new PerspectiveCamera(65, 16 / 9, 0.1, 500);
    camera.position.set(0, 2, 0);
    camera.lookAt(0, 1.5, -10);
    camera.updateMatrixWorld();
    camera.updateProjectionMatrix();

    const sys = createCharacterSystem(scene, namesContainer, { initialCapacity: 2 });
    const local = sys.createLocalAvatar({
      id: 'local-solo',
      name: 'Marisol',
      color: '#ff9238',
      x: 0,
      north: 8,
      floor: 0,
      angle: 0,
    });
    local.setVisible(true, { showNameplate: false });

    // Solo third-person (0 remote visitors) must render 24 instanced pieces and 0 uninstanced meshes
    assert.equal(sys.size, 0, 'local avatar must stay outside remote actors size');
    assert.equal(sys.getActors().size, 0, 'local avatar must stay outside getActors()');
    sys.animate(camera, 1280, 720, 0.016, false);

    let instancedMeshes = 0;
    let regularMeshes = 0;
    let totalInstances = 0;
    scene.traverse((obj) => {
      if (obj.isInstancedMesh) {
        instancedMeshes += 1;
        totalInstances += obj.count;
      } else if (obj.isMesh) {
        regularMeshes += 1;
      }
    });
    assert.equal(instancedMeshes, 12, 'expected exactly 12 InstancedMesh buckets');
    assert.equal(regularMeshes, 0, 'expected 0 uninstanced THREE.Mesh objects');
    assert.equal(totalInstances, 26, 'expected 26 instanced pieces for solo local avatar');

    // Adding 2 remote visitors grows capacity to fit 2 remotes + 1 local = 3 units (72 instances)
    sys.add({
      id: 'r1',
      name: 'Hector',
      color: '#33aaff',
      x: -2,
      north: 9,
      floor: 0,
      angle: 0,
    });
    sys.add({
      id: 'r2',
      name: 'Imelda',
      color: '#cc55ff',
      x: 2,
      north: 9,
      floor: 0,
      angle: 0,
    });
    assert.equal(sys.size, 2);
    assert.ok(sys.capacity >= 3, `expected batcher capacity >= 3, got ${sys.capacity}`);

    sys.animate(camera, 1280, 720, 0.016, false);
    instancedMeshes = 0;
    regularMeshes = 0;
    totalInstances = 0;
    scene.traverse((obj) => {
      if (obj.isInstancedMesh) {
        instancedMeshes += 1;
        totalInstances += obj.count;
      } else if (obj.isMesh) {
        regularMeshes += 1;
      }
    });
    assert.equal(instancedMeshes, 12);
    assert.equal(regularMeshes, 0);
    assert.equal(totalInstances, 3 * 26, 'expected 2 remotes + 1 local = 78 instanced pieces');

    // Disposing only local slot must keep remote visitors intact
    local.dispose();
    assert.equal(sys.size, 2);
    sys.animate(camera, 1280, 720, 0.016, false);
    totalInstances = 0;
    scene.traverse((obj) => {
      if (obj.isInstancedMesh) totalInstances += obj.count;
    });
    assert.equal(totalInstances, 2 * 26);

    sys.dispose();
  });
});

test('toggling local setVisible(false) hides local instance, preserves remote canSkipPack stability, and skips hidden work', () => {
  withMockDom(({ namesContainer }) => {
    const scene = new Scene();
    const camera = new PerspectiveCamera(65, 16 / 9, 0.1, 500);
    camera.position.set(0, 2, 0);
    camera.lookAt(0, 1.5, -10);
    camera.updateMatrixWorld();
    camera.updateProjectionMatrix();

    const sys = createCharacterSystem(scene, namesContainer, { initialCapacity: 4 });
    sys.add({
      id: 'r0',
      name: 'Remote0',
      color: '#44bb88',
      x: -2,
      north: 8,
      floor: 0,
      angle: 0,
    });
    sys.add({
      id: 'r1',
      name: 'Remote1',
      color: '#ee7744',
      x: 2,
      north: 8,
      floor: 0,
      angle: 0,
    });
    const local = sys.createLocalAvatar({
      id: 'local-1',
      name: 'Local',
      color: '#ff9900',
      x: 0,
      north: 8,
      floor: 0,
      angle: 0,
    });
    local.setVisible(true, { showNameplate: false });

    // Frame 1: pack 2 remotes (indices 0, 1) + local (index 2)
    sys.animate(camera, 1280, 720, 0.016, false);
    const meshes = scene.children.filter((c) => c.isInstancedMesh);
    const coatMesh = meshes.find((m) => m.instanceColor && m.count === 3);
    assert.ok(coatMesh, 'expected 1-piece coat InstancedMesh with count === 3');

    // Frame 2: steady state -> plant sentinels in remote slots 0 and 1
    sys.animate(camera, 1280, 720, 0.016, false);
    coatMesh.instanceMatrix.array[0 * 16 + 12] = 123.5;
    coatMesh.instanceMatrix.array[1 * 16 + 12] = -456.5;
    const versionsBeforeHide = meshes.map((m) => m.instanceMatrix.version);

    // Hide local avatar -> count drops from 3 to 2, remote sentinels untouched, 0 matrix uploads
    local.setVisible(false, { showNameplate: false });
    local.update({ x: 9, north: 15, floor: 0, angle: 1.2, sitting: false });
    sys.animate(camera, 1280, 720, 0.016, false);
    assert.equal(coatMesh.count, 2, 'hiding local avatar must shrink bucket count to remotes only');
    assert.equal(
      coatMesh.instanceMatrix.array[0 * 16 + 12],
      123.5,
      'remote 0 must remain on canSkipPack fast path when local hides',
    );
    assert.equal(
      coatMesh.instanceMatrix.array[1 * 16 + 12],
      -456.5,
      'remote 1 must remain on canSkipPack fast path when local hides',
    );
    assert.deepEqual(
      meshes.map((m) => m.instanceMatrix.version),
      versionsBeforeHide,
      'hiding local avatar must not trigger GPU matrix uploads for settled remotes',
    );

    // Show local avatar again -> remote slots 0 & 1 still untouched; only local slot 2 packs
    local.setVisible(true, { showNameplate: false });
    sys.animate(camera, 1280, 720, 0.016, false);
    assert.equal(coatMesh.count, 3);
    assert.equal(
      coatMesh.instanceMatrix.array[0 * 16 + 12],
      123.5,
      'remote 0 must remain on canSkipPack fast path when local reappears',
    );
    assert.equal(
      coatMesh.instanceMatrix.array[1 * 16 + 12],
      -456.5,
      'remote 1 must remain on canSkipPack fast path when local reappears',
    );
    assert.deepEqual(coatMesh.instanceMatrix.updateRanges, [{ start: 2 * 16, count: 16 }]);

    // Verify standalone createCharacter skips transform writes while hidden
    const standaloneScene = new Scene();
    const standalone = createCharacter(standaloneScene, namesContainer, {
      id: 'standalone-1',
      name: 'Solo',
      color: '#ff9900',
      x: 0,
      north: 8,
      floor: 0,
      angle: 0,
    });
    const root = standaloneScene.children[0];
    const initialRotY = root.rotation.y;
    standalone.setVisible(false, { showNameplate: false });
    standalone.update({ x: 10, north: 20, floor: 2, angle: 1.5, sitting: true });
    standalone.triggerEmote('cheer');
    standalone.animate(camera, 1280, 720, 0.05, false);
    assert.equal(root.position.x, 0, 'hidden createCharacter must not mutate root.position.x');
    assert.equal(root.position.z, -8, 'hidden createCharacter must not mutate root.position.z');
    assert.equal(
      root.rotation.y,
      initialRotY,
      'hidden createCharacter must not mutate root.rotation.y',
    );

    // Transitioning standalone to visible snaps directly to latest target
    standalone.setVisible(true, { showNameplate: false });
    assert.equal(root.position.x, 10);
    assert.equal(root.position.y, 2);
    assert.equal(root.position.z, -20);
    assert.equal(root.rotation.y, -1.5);

    standalone.dispose();
    sys.dispose();
  });
});

test('createCharacterSystem local avatar snaps on hidden-to-visible transition and projects emote bubbles with nameplate hidden', () => {
  withMockDom(({ namesContainer, appended }) => {
    const scene = new Scene();
    const camera = new PerspectiveCamera(65, 16 / 9, 0.1, 500);
    camera.position.set(5, 2.0, -6.5);
    camera.lookAt(5, 1.5, -12);
    camera.updateMatrixWorld();
    camera.updateProjectionMatrix();

    const sys = createCharacterSystem(scene, namesContainer, { initialCapacity: 2 });
    const local = sys.createLocalAvatar({
      id: 'local-snap',
      name: 'Elena',
      color: '#ff8822',
      x: 0,
      north: 2,
      floor: 0,
      angle: 0,
    });
    const label = appended[0];
    assert.ok(label, 'expected local nameplate element');

    // Hidden first-person: move player far away and trigger emote while hidden
    local.setVisible(false, { showNameplate: false });
    local.update({ x: 5, north: 12, floor: 0.5, angle: 0.75, sitting: true });
    local.triggerEmote('wave');
    const bubble = appended[1];
    assert.ok(bubble, 'expected emote bubble element');

    sys.animate(camera, 1280, 720, 0.05, false);
    assert.equal(label.hidden, true);
    assert.equal(bubble.hidden, true);
    const meshes = scene.children.filter((c) => c.isInstancedMesh);
    for (const im of meshes) {
      assert.equal(im.count, 0, 'hidden solo local avatar must keep all batcher buckets empty');
      assert.equal(im.visible, false);
    }

    // Switch to visible third-person: must snap to target (5, 0.5, -12), keep nameplate hidden, project bubble
    local.setVisible(true, { showNameplate: false });
    sys.animate(camera, 1280, 720, 0.016, false);

    assert.equal(label.hidden, true, 'local nameplate must stay hidden in third-person');
    assert.equal(
      bubble.hidden,
      false,
      'emote bubble triggered while hidden must project when visible',
    );
    assert.equal(bubble.dataset.kind, 'emote');
    assert.ok(bubble.style.transform.startsWith('translate3d('));

    // Verify snapped world X/Z position in the 1-piece root ring bucket
    const ringMesh = meshes.find((m) => m.geometry.type === 'RingGeometry');
    assert.ok(ringMesh, 'expected root RingGeometry InstancedMesh bucket');
    const mat = new Matrix4();
    ringMesh.getMatrixAt(0, mat);
    assert.ok(
      Math.abs(mat.elements[12] - 5) < 1e-4,
      `expected snapped x=5, got ${mat.elements[12]}`,
    );
    assert.ok(
      Math.abs(mat.elements[14] - -12) < 1e-4,
      `expected snapped z=-12, got ${mat.elements[14]}`,
    );

    // clear() removes local label and bubble DOM nodes and hides batches
    sys.clear();
    assert.equal(label.removed, true);
    assert.equal(bubble.removed, true);
    for (const im of meshes) {
      assert.equal(im.count, 0);
      assert.equal(im.visible, false);
    }
    sys.dispose();
  });
});

test('calavera rig grounds shoe soles at y=0.000m, closes ankle/knee seams, rests seated pelvis on 0.545m cushion, and matches seated local/remote matrices', () => {
  const coat = new MeshStandardMaterial({ color: 0xff8800 });
  try {
    const descriptors = getCalaveraRigDescriptors(coat);
    const pelvis = descriptors.find((d) => d.slot === 'body' && d.mat === pantsMat);
    const thighL = descriptors.find((d) => d.slot === 'legL' && d.mat === pantsMat);
    const shinL = descriptors.find((d) => d.slot === 'shinL' && d.mat === pantsMat);
    const shoeL = descriptors.find((d) => d.slot === 'shinL' && d.mat === shoeMat);
    assert.ok(pelvis && thighL && shinL && shoeL, 'expected pelvis, thighL, shinL, and shoeL');

    // Standing world vertical bounds (knee at CALAVERA_LEG_PIVOT.y + CALAVERA_KNEE_PIVOT.y)
    const kneeY = CALAVERA_LEG_PIVOT.y + CALAVERA_KNEE_PIVOT.y;
    const thighBottomY = CALAVERA_LEG_PIVOT.y + thighL.position[1] - thighL.scale[1] * 0.5;
    const shinTopY = kneeY + shinL.position[1] + shinL.scale[1] * 0.5;
    const shinBottomY = kneeY + shinL.position[1] - shinL.scale[1] * 0.5;
    const shoeTopY = kneeY + shoeL.position[1] + shoeL.scale[1] * 0.5;
    const shoeBottomY = kneeY + shoeL.position[1] - shoeL.scale[1] * 0.5;

    assert.ok(
      Math.abs(shoeBottomY) < 1e-4,
      `expected standing shoe sole at y=0.000m, got ${shoeBottomY.toFixed(4)}m`,
    );
    assert.ok(
      shinBottomY < shoeTopY,
      `expected shin bottom (${shinBottomY.toFixed(4)}m) to overlap shoe top (${shoeTopY.toFixed(4)}m)`,
    );
    assert.ok(
      thighBottomY < shinTopY,
      `expected thigh bottom (${thighBottomY.toFixed(4)}m) to overlap shin top (${shinTopY.toFixed(4)}m)`,
    );

    // Seated pelvis bottom rests flush on runtime bench cushion top (y = 0.545m)
    const pelvisBottomStanding = pelvis.position[1] - pelvis.scale[1] * 0.5;
    const pelvisBottomSeated = pelvisBottomStanding - SIT_BODY_DROP;
    assert.ok(
      Math.abs(pelvisBottomSeated - 0.545) < 1e-4,
      `expected seated pelvis bottom at y=0.545m, got ${pelvisBottomSeated.toFixed(4)}m`,
    );

    // computeAvatarPose bends knees smoothly with sitBlend while preserving standing walk stride
    const pose = {
      bodyY: 0,
      emoteBounce: 0,
      bodyTilt: 0,
      legX: [0, 0],
      kneeX: [0, 0],
      armX: [0, 0],
      armZ: [0, 0],
    };
    const noEmote = { elapsed: 0, env: 0 };
    computeAvatarPose(
      { activeEmote: null, stride: Math.PI / 2, pace: 1, sitBlend: 0 },
      noEmote,
      pose,
    );
    assert.equal(pose.kneeX[0], 0);
    assert.equal(pose.kneeX[1], 0);
    assert.ok(Math.abs(pose.legX[0] + 0.58) < 1e-6);

    const { kneePitch } = computeSeatedLegAngles(SIT_BODY_DROP);
    computeAvatarPose({ activeEmote: null, stride: 0, pace: 0, sitBlend: 0.5 }, noEmote, pose);
    assert.ok(Math.abs(pose.kneeX[0] - kneePitch * 0.5) < 1e-6);
    assert.ok(Math.abs(pose.kneeX[1] - kneePitch * 0.5) < 1e-6);

    computeAvatarPose({ activeEmote: null, stride: 0, pace: 0, sitBlend: 1 }, noEmote, pose);
    assert.ok(Math.abs(pose.kneeX[0] - kneePitch) < 1e-6);
    assert.ok(pose.kneeX[0] < -1.0, 'expected knees to bend downward when seated');
  } finally {
    coat.dispose();
  }

  // Local and remote seated world matrices must match bit-for-bit across all 26 pieces
  withMockDom(({ namesContainer }) => {
    const refScene = new Scene();
    const batchScene = new Scene();
    const player = {
      id: 'p-seated-parity',
      name: 'Abuelita',
      color: '#ff66aa',
      x: 1.2,
      north: 7.5,
      floor: 0,
      angle: 0.5,
      sitting: true,
    };
    const refChar = createCharacter(refScene, namesContainer, player);
    const batchSys = createCharacterSystem(batchScene, namesContainer);
    batchSys.add(player);

    const camera = new PerspectiveCamera(65, 16 / 9, 0.1, 1400);
    camera.position.set(1.2, 2, 0);
    camera.lookAt(1.2, 1.2, -7.5);
    camera.updateMatrixWorld();
    camera.updateProjectionMatrix();

    refChar.animate(camera, 1280, 720, 0.016, true);
    batchSys.animate(camera, 1280, 720, 0.016, true);

    refScene.updateMatrixWorld(true);
    const refMatrices = [];
    refScene.traverse((obj) => {
      if (obj.isMesh) refMatrices.push(obj.matrixWorld.clone());
    });
    const batchMatrices = [];
    const tmp = new Matrix4();
    batchScene.traverse((obj) => {
      if (obj.isInstancedMesh) {
        for (let k = 0; k < obj.count; k++) {
          obj.getMatrixAt(k, tmp);
          batchMatrices.push(tmp.clone());
        }
      }
    });
    assert.equal(refMatrices.length, 26);
    assert.equal(batchMatrices.length, 26);
    const used = new Set();
    for (const rm of refMatrices) {
      const matchIdx = batchMatrices.findIndex((bm, idx) => {
        if (used.has(idx)) return false;
        for (let e = 0; e < 16; e++) {
          if (Math.abs(rm.elements[e] - bm.elements[e]) > 1e-5) return false;
        }
        return true;
      });
      assert.ok(matchIdx !== -1, 'expected matching seated world matrix between local and remote');
      used.add(matchIdx);
    }

    refChar.dispose();
    batchSys.dispose();
  });
});

test('seated shoe soles rest flush at y=0.000m on standard benches (0.545m) and bistro chairs (0.485m) for local and remote avatars', () => {
  const cases = [
    {
      label: 'standard bench',
      sitDrop: SIT_BODY_DROP,
      expectedSeatTop: STANDARD_BENCH_SEAT_HEIGHT,
    },
    {
      label: 'bistro chair',
      sitDrop: BISTRO_SIT_BODY_DROP,
      expectedSeatTop: BISTRO_CHAIR_SEAT_HEIGHT,
    },
  ];

  for (const { label, sitDrop, expectedSeatTop } of cases) {
    withMockDom(({ namesContainer }) => {
      const refScene = new Scene();
      const batchScene = new Scene();
      const floor = 1.5;
      const player = {
        id: `p-seated-${label}`,
        name: 'Abuelita',
        color: '#ff66aa',
        x: 2.0,
        north: 8.0,
        floor,
        angle: 0.75,
        sitting: true,
        sitDrop,
      };
      const refChar = createCharacter(refScene, namesContainer, player);
      const batchSys = createCharacterSystem(batchScene, namesContainer);
      batchSys.add(player);

      const camera = new PerspectiveCamera(65, 16 / 9, 0.1, 1400);
      camera.position.set(2.0, floor + 2.0, -2.0);
      camera.lookAt(2.0, floor + 1.0, -8.0);
      camera.updateMatrixWorld();
      camera.updateProjectionMatrix();

      refChar.animate(camera, 1280, 720, 0.016, true);
      batchSys.animate(camera, 1280, 720, 0.016, true);
      refScene.updateMatrixWorld(true);

      const shoeMinYs = [];
      let pelvisMinY = null;
      const box = new Box3();
      refScene.traverse((obj) => {
        if (!obj.isMesh) return;
        box.setFromObject(obj);
        if (obj.material === shoeMat) {
          shoeMinYs.push(box.min.y - floor);
        } else if (
          obj.material === pantsMat &&
          Math.abs(obj.scale.x - 0.34) < 1e-4 &&
          Math.abs(obj.scale.y - 0.17) < 1e-4
        ) {
          pelvisMinY = box.min.y - floor;
        }
      });

      assert.equal(shoeMinYs.length, 2, `${label}: expected both left and right seated shoes`);
      for (const soleY of shoeMinYs) {
        assert.ok(
          Math.abs(soleY) < 1e-3,
          `${label}: expected seated shoe sole at y=0.000m within 1e-3m, got ${soleY.toFixed(5)}m`,
        );
      }
      assert.ok(pelvisMinY !== null, `${label}: expected seated pelvis mesh`);
      assert.ok(
        Math.abs(pelvisMinY - expectedSeatTop) < 1e-4,
        `${label}: expected seated pelvis bottom at y=${expectedSeatTop}m, got ${pelvisMinY.toFixed(5)}m`,
      );

      // Verify remote instanced shoe meshes also rest flush at y=0.000m and match local bit-for-bit
      const refMatrices = [];
      refScene.traverse((obj) => {
        if (obj.isMesh) refMatrices.push(obj.matrixWorld.clone());
      });
      const batchMatrices = [];
      const tmp = new Matrix4();
      batchScene.traverse((obj) => {
        if (obj.isInstancedMesh) {
          for (let k = 0; k < obj.count; k++) {
            obj.getMatrixAt(k, tmp);
            batchMatrices.push(tmp.clone());
          }
        }
      });
      assert.equal(batchMatrices.length, refMatrices.length);
      const used = new Set();
      for (const rm of refMatrices) {
        const matchIdx = batchMatrices.findIndex((bm, idx) => {
          if (used.has(idx)) return false;
          for (let e = 0; e < 16; e++) {
            if (Math.abs(rm.elements[e] - bm.elements[e]) > 1e-5) return false;
          }
          return true;
        });
        assert.ok(
          matchIdx !== -1,
          `${label}: expected remote seated world matrix to match local avatar`,
        );
        used.add(matchIdx);
      }

      refChar.dispose();
      batchSys.dispose();
    });
  }
});

test('clap and heart emotes clear the torso across their full cycle and floor ring uses DoubleSide', () => {
  const torsoBox = new Box3(new Vector3(-0.235, 0.757, -0.1692), new Vector3(0.235, 1.287, 0.1692));
  const pose = {
    bodyY: 0,
    emoteBounce: 0,
    bodyTilt: 0,
    legX: [0, 0],
    kneeX: [0, 0],
    armX: [0, 0],
    armZ: [0, 0],
  };

  for (const emote of ['clap', 'heart']) {
    for (let step = 0; step <= 16; step++) {
      const elapsed = (step / 16) * 2.0;
      computeAvatarPose(
        { activeEmote: emote, stride: 0, pace: 0, sitBlend: 0 },
        { elapsed, env: 1 },
        pose,
      );
      for (let li = 0; li < 2; li++) {
        const side = li === 0 ? -1 : 1;
        assert.ok(
          side * pose.armZ[li] > 0,
          `expected ${emote} armZ (${pose.armZ[li]}) to abduct outward for side=${side}`,
        );
        const armMat = new Matrix4().makeRotationFromEuler(
          new Euler(pose.armX[li], 0, pose.armZ[li], 'XYZ'),
        );
        armMat.setPosition(side * CALAVERA_ARM_PIVOT.x, CALAVERA_ARM_PIVOT.y, CALAVERA_ARM_PIVOT.z);
        const armWorld = new Matrix4().multiplyMatrices(
          armMat,
          makePieceMatrix(side * 0.022, -0.222, 0, 0.124, 0.49, 0.141),
        );
        const armBox = new Box3()
          .setFromBufferAttribute(boxGeo.attributes.position)
          .applyMatrix4(armWorld);
        const overlap = armBox.clone().intersect(torsoBox);
        const overlapX = overlap.isEmpty() ? 0 : overlap.max.x - overlap.min.x;
        assert.ok(
          overlapX <= 0.06,
          `expected ${emote} arm torso overlapX <= 0.06m (shoulder socket only), got ${overlapX.toFixed(4)}m`,
        );
      }
    }
  }

  withMockDom(({ namesContainer }) => {
    const scene = new Scene();
    const local = createCharacter(scene, namesContainer, {
      id: 'ring-check',
      name: 'RingCheck',
      color: '#ff9933',
      x: 0,
      north: 0,
      floor: 0,
      angle: 0,
    });
    let ringMesh = null;
    scene.traverse((obj) => {
      if (obj.isMesh && obj.geometry.type === 'RingGeometry') ringMesh = obj;
    });
    assert.ok(ringMesh, 'expected floor RingGeometry mesh');
    assert.equal(
      ringMesh.material.side,
      DoubleSide,
      'expected floor ring material to be DoubleSide',
    );
    local.dispose();
  });
});

test('createCharacterSystem local avatar binds x, y, z, rotY directly in one frame while remote actors smooth at rate 17/16', () => {
  withMockDom(({ namesContainer }) => {
    const scene = new Scene();
    const camera = new PerspectiveCamera(65, 16 / 9, 0.1, 500);
    camera.position.set(0, 2.5, 6);
    camera.lookAt(0, 1.2, -12);
    camera.updateMatrixWorld();
    camera.updateProjectionMatrix();

    const sys = createCharacterSystem(scene, namesContainer, { initialCapacity: 4 });
    const remote = sys.add({
      id: 'remote-smooth',
      name: 'Remote',
      color: '#33aaff',
      x: 0,
      north: 8,
      floor: 0,
      angle: 0,
    });
    const local = sys.createLocalAvatar({
      id: 'local-direct',
      name: 'Local',
      color: '#ff9900',
      x: 0,
      north: 8,
      floor: 0,
      angle: 0,
    });
    local.setVisible(true, { showNameplate: false });

    const meshes = scene.children.filter((c) => c.isInstancedMesh);
    const ringMesh = meshes.find((m) => m.geometry.type === 'RingGeometry');
    assert.ok(ringMesh, 'expected root RingGeometry InstancedMesh bucket');

    // Advance both local and remote by the same target delta across 30, 60, 120, and 240 Hz
    const dtValues = [1 / 30, 1 / 60, 1 / 120, 1 / 240];
    let targetX = 0;
    let targetNorth = 8;
    let targetFloor = 0;
    let targetAngle = 0;
    const mat = new Matrix4();

    for (const dt of dtValues) {
      const prevRemoteX = remote.x;
      const prevRemoteY = remote.y;
      const prevRemoteZ = remote.z;
      const prevRemoteRotY = remote.rotY;

      targetX += 5.1 * dt;
      targetNorth += 1.5 * dt;
      targetFloor += 0.25 * dt;
      targetAngle += 0.35;

      sys.update({
        id: 'remote-smooth',
        x: targetX,
        north: targetNorth,
        floor: targetFloor,
        angle: targetAngle,
        sitting: false,
      });
      local.update({
        x: targetX,
        north: targetNorth,
        floor: targetFloor,
        angle: targetAngle,
        sitting: false,
        riding: false,
      });

      sys.animate(camera, 1280, 720, dt, false);

      // Local avatar is packed at index 1 (after remote at index 0)
      ringMesh.getMatrixAt(1, mat);
      const localX = mat.elements[12];
      const localY = mat.elements[13] - 0.027;
      const localZ = mat.elements[14];
      const localRotY = Math.atan2(-mat.elements[2], mat.elements[0]);
      const expectedRotY = Math.atan2(Math.sin(-targetAngle), Math.cos(-targetAngle));

      assert.ok(
        Math.abs(localX - targetX) < 1e-6,
        `dt=${dt}: expected local x=${targetX}, got ${localX}`,
      );
      assert.ok(
        Math.abs(localY - targetFloor) < 1e-4,
        `dt=${dt}: expected local y=${targetFloor}, got ${localY}`,
      );
      assert.ok(
        Math.abs(localZ - -targetNorth) < 1e-6,
        `dt=${dt}: expected local z=${-targetNorth}, got ${localZ}`,
      );
      assert.ok(
        Math.abs(
          Math.atan2(Math.sin(localRotY - expectedRotY), Math.cos(localRotY - expectedRotY)),
        ) < 1e-5,
        `dt=${dt}: expected local rotY=${expectedRotY}, got ${localRotY}`,
      );

      // Remote actor must still smooth at rate = 17 (position) and rate = 16 (turn)
      const expectedFollow = 1 - Math.exp(-dt * 17);
      const expectedTurnFollow = 1 - Math.exp(-dt * 16);
      const expectedRemoteX = prevRemoteX + (targetX - prevRemoteX) * expectedFollow;
      const expectedRemoteY = prevRemoteY + (targetFloor - prevRemoteY) * expectedFollow;
      const expectedRemoteZ = prevRemoteZ + (-targetNorth - prevRemoteZ) * expectedFollow;
      const da = -targetAngle - prevRemoteRotY;
      const shortestDa = Math.atan2(Math.sin(da), Math.cos(da));
      const expectedRemoteRotY = prevRemoteRotY + shortestDa * expectedTurnFollow;

      assert.ok(
        Math.abs(remote.x - expectedRemoteX) < 1e-6,
        `dt=${dt}: expected remote x=${expectedRemoteX}, got ${remote.x}`,
      );
      assert.ok(
        Math.abs(remote.y - expectedRemoteY) < 1e-6,
        `dt=${dt}: expected remote y=${expectedRemoteY}, got ${remote.y}`,
      );
      assert.ok(
        Math.abs(remote.z - expectedRemoteZ) < 1e-6,
        `dt=${dt}: expected remote z=${expectedRemoteZ}, got ${remote.z}`,
      );
      assert.ok(
        Math.abs(remote.rotY - expectedRemoteRotY) < 1e-6,
        `dt=${dt}: expected remote rotY=${expectedRemoteRotY}, got ${remote.rotY}`,
      );
    }

    // Standalone createCharacter fallback: { isLocal: true } binds directly, default smooths at rate 17
    const localScene = new Scene();
    const soloLocal = createCharacter(
      localScene,
      namesContainer,
      { id: 'solo-local', name: 'SoloLocal', color: '#ff9900', x: 0, north: 8, floor: 0, angle: 0 },
      { isLocal: true },
    );
    const soloRemoteScene = new Scene();
    const soloRemote = createCharacter(soloRemoteScene, namesContainer, {
      id: 'solo-remote',
      name: 'SoloRemote',
      color: '#33aaff',
      x: 0,
      north: 8,
      floor: 0,
      angle: 0,
    });
    const dt = 1 / 60;
    soloLocal.update({
      x: 2.5,
      north: 10.5,
      floor: 0.75,
      angle: 0.6,
      sitting: false,
      riding: false,
    });
    soloRemote.update({
      x: 2.5,
      north: 10.5,
      floor: 0.75,
      angle: 0.6,
      sitting: false,
      riding: false,
    });
    soloLocal.animate(camera, 1280, 720, dt, false);
    soloRemote.animate(camera, 1280, 720, dt, false);

    const localRoot = localScene.children[0];
    assert.equal(localRoot.position.x, 2.5);
    assert.equal(localRoot.position.y, 0.75);
    assert.equal(localRoot.position.z, -10.5);
    assert.equal(localRoot.rotation.y, -0.6);

    const remoteRoot = soloRemoteScene.children[0];
    const follow17 = 1 - Math.exp(-dt * 17);
    assert.ok(Math.abs(remoteRoot.position.x - 2.5 * follow17) < 1e-6);
    assert.ok(Math.abs(remoteRoot.position.y - 0.75 * follow17) < 1e-6);

    soloLocal.dispose();
    soloRemote.dispose();
    sys.dispose();
  });
});

test('riding: true suppresses gait pace during 12.0 m/s transit travel and produces idle computeAvatarPose angles', () => {
  const dt = 1 / 60;
  const paceFollow = 1 - Math.exp(-dt * 13);
  const sitFollow = 1 - Math.exp(-dt * 10);
  const emoteScratch = { elapsed: 0, env: 0 };
  const pose = {
    bodyY: 0,
    emoteBounce: 0,
    bodyTilt: 0,
    legX: [0, 0],
    kneeX: [0, 0],
    armX: [0, 0],
    armZ: [0, 0],
  };

  // Starting idle and boarding a trolley moving at 12.0 m/s keeps pace === 0 and idle limb angles
  const state = {
    x: 0,
    y: 0.5,
    z: 0,
    rotY: 0,
    targetX: 0,
    targetY: 0.5,
    targetZ: 0,
    targetAngle: 0,
    sitting: false,
    riding: true,
    sitBlend: 0,
    sitDrop: SIT_BODY_DROP,
    stride: 0,
    pace: 0,
    handRaised: false,
    activeEmote: null,
    emoteStartAt: 0,
  };

  for (let frame = 1; frame <= 60; frame++) {
    state.targetX = 12.0 * dt * frame;
    stepAvatarMotion(state, dt, frame * 16.67, 1, 1, paceFollow, sitFollow, false, emoteScratch);
    assert.equal(state.x, state.targetX, 'direct local binding must have 0m trolley lag');
    assert.equal(state.pace, 0, 'pace must remain 0 while riding at 12.0 m/s');

    computeAvatarPose(state, emoteScratch, pose);
    assert.equal(pose.bodyY, 0);
    assert.equal(pose.legX[0], 0);
    assert.equal(pose.legX[1], 0);
    assert.equal(pose.kneeX[0], 0);
    assert.equal(pose.kneeX[1], 0);
    assert.equal(pose.armX[0], 0);
    assert.equal(pose.armX[1], 0);
    assert.ok(Math.abs(pose.armZ[0] - -0.12) < 1e-6);
    assert.ok(Math.abs(pose.armZ[1] - 0.12) < 1e-6);
  }

  // Boarding while running (pace = 1) decays pace smoothly to 0 via paceFollow while keeping emotes active
  state.pace = 1;
  state.activeEmote = 'wave';
  state.emoteStartAt = 1000;
  for (let frame = 1; frame <= 60; frame++) {
    state.targetX += 12.0 * dt;
    stepAvatarMotion(
      state,
      dt,
      1000 + frame * 16.67,
      1,
      1,
      paceFollow,
      sitFollow,
      false,
      emoteScratch,
    );
  }
  assert.equal(state.pace, 0, 'pace must decay smoothly to 0 while riding');
  assert.ok(emoteScratch.env > 0, 'active emote must remain active while riding');
  computeAvatarPose(state, emoteScratch, pose);
  assert.equal(pose.legX[0], 0);
  assert.equal(pose.legX[1], 0);
  assert.ok(pose.armX[1] > 2.0, 'wave emote right arm raise must remain active while riding');
});
