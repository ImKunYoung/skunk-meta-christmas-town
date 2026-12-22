import test from 'node:test';
import assert from 'node:assert/strict';
import { MeshStandardMaterial, PerspectiveCamera, Scene, Vector3 } from 'three';
import {
  addPiece,
  boneMat,
  boxGeo,
  buildCalaveraRig,
  cheekMat,
  eyeMat,
  headGeo,
  pantsMat,
  projectNameplate,
  shoeMat,
  torsoGeo,
} from '../src/calavera.js';
import { createCharacter } from '../src/character.js';
import { createNpcSystem } from '../src/npcs.js';

function createFakeDom() {
  const appended = [];
  const fakeDocument = {
    createElement(tag) {
      const el = {
        tagName: tag.toUpperCase(),
        className: '',
        textContent: '',
        hidden: false,
        removed: false,
        style: {
          transform: '',
          props: new Map(),
          setProperty(k, v) {
            this.props.set(k, v);
          },
        },
        remove() {
          this.removed = true;
        },
      };
      return el;
    },
  };
  const namesContainer = {
    appended,
    append(el) {
      appended.push(el);
    },
  };
  return { fakeDocument, namesContainer, appended };
}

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
    get hidden() { return hidden; },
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
  const prevDoc = globalThis.document;
  const { fakeDocument, namesContainer, appended } = createFakeDom();
  globalThis.document = fakeDocument;

  try {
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
  } finally {
    globalThis.document = prevDoc;
  }
});

test('createNpcSystem reuses shared geometries and projects nameplates within 15m', () => {
  const prevDoc = globalThis.document;
  const { fakeDocument, namesContainer, appended } = createFakeDom();
  globalThis.document = fakeDocument;

  try {
    const scene = new Scene();
    const npcSystem = createNpcSystem(scene, namesContainer);
    const agents = npcSystem.getAgents();

    assert.ok(agents.length > 0);
    assert.equal(appended.length, agents.length);
    assert.equal(appended[0].className, 'npc-tag');

    // Verify NPC instanced batches reuse shared headGeo, boxGeo, torsoGeo
    const foundGeos = new Set();
    scene.traverse((obj) => {
      if (obj.isMesh && (obj.geometry === headGeo || obj.geometry === boxGeo || obj.geometry === torsoGeo)) {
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
  } finally {
    globalThis.document = prevDoc;
  }
});
