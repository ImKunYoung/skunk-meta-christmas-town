import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import * as THREE from 'three';
import { benches, gothicModules, overlays, wizardingModules } from '../shared/navigation.js';
import { boneMat, cheekMat, eyeMat, pantsMat, shoeMat } from '../src/calavera.js';
import { getCharacterPbrLifecycleRefCount } from '../src/character-pbr-lifecycle.js';
import {
  contactShadowMat,
  disposeCharacterPbrTextures,
  getCharacterPbrTextures,
  getContactShadowResources,
} from '../src/character-pbr-textures.js';
import { optimizeInstancingAsync } from '../src/city-batching.js';
import { getCityTriplanarLuts } from '../src/city-triplanar.js';
import { buildExpansionOverlays, createRuntimeBenches } from '../src/expansion-overlays.js';
import { buildGothicCastleModules } from '../src/gothic-castle-modules.js';
import { createNpcSystem } from '../src/npcs.js';
import {
  createFireworks,
  createFountainSparkles,
  createSkyLanterns,
  createWonderlandFireflies,
} from '../src/particles.js';
import { createPresentationScreens } from '../src/presentation-screens.js';
import { createSlideImageLoader } from '../src/slide-image-loader.js';
import { createTransitSystem } from '../src/transit.js';
import { createWayfindingController } from '../src/wayfinding.js';
import { buildWizardingVillageModules } from '../src/wizarding-village-modules.js';
import {
  createDistrictSystemsLoader,
  createLazyCharacterController,
  createLazyPresentationScreens,
  createWorld,
} from '../src/world.js';

function spyMethod(obj, method) {
  const original = obj[method].bind(obj);
  let calls = 0;
  obj[method] = (...args) => {
    calls += 1;
    return original(...args);
  };
  return () => calls;
}

function createFakeCanvas2d() {
  const noop = () => {};
  const ctx = {
    createLinearGradient: () => ({ addColorStop: noop }),
    fillRect: noop,
    strokeRect: noop,
    fillText: noop,
    measureText: (text) => ({ width: String(text ?? '').length * 10 }),
    drawImage: noop,
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    font: '',
  };
  return {
    width: 0,
    height: 0,
    getContext: () => ctx,
  };
}

function createFakeElement(tag = 'div') {
  const children = [];
  const el = {
    tagName: tag.toUpperCase(),
    className: '',
    textContent: '',
    hidden: false,
    parentNode: null,
    style: {
      setProperty() {},
      removeProperty() {},
    },
    dataset: {},
    classList: {
      add() {},
      remove() {},
      toggle() {},
      contains: () => false,
    },
    setAttribute() {},
    removeAttribute() {},
    append(...nodes) {
      for (const n of nodes) {
        if (n && typeof n === 'object') {
          n.parentNode = el;
          children.push(n);
        }
      }
    },
    remove() {
      if (!el.parentNode) return;
      const idx = el.parentNode._children.indexOf(el);
      if (idx >= 0) el.parentNode._children.splice(idx, 1);
      el.parentNode = null;
    },
    _children: children,
  };
  return el;
}

async function withFakeDocument(fn) {
  const prevDoc = globalThis.document;
  globalThis.document = {
    activeElement: null,
    getElementById: () => null,
    createElement(tag) {
      if (tag === 'canvas') return createFakeCanvas2d();
      return createFakeElement(tag);
    },
  };
  try {
    return await fn();
  } finally {
    if (prevDoc === undefined) delete globalThis.document;
    else globalThis.document = prevDoc;
  }
}

function createMockWebGL2Context(canvas) {
  const noop = () => {};
  const GL = {
    VERSION: 0x1f02,
    SHADING_LANGUAGE_VERSION: 0x8b8c,
    VENDOR: 0x1f00,
    RENDERER: 0x1f01,
    MAX_TEXTURE_IMAGE_UNITS: 0x8872,
    MAX_VERTEX_TEXTURE_IMAGE_UNITS: 0x8b4c,
    MAX_TEXTURE_SIZE: 0x0d33,
    MAX_CUBE_MAP_TEXTURE_SIZE: 0x851c,
    MAX_VERTEX_ATTRIBS: 0x8869,
    MAX_VERTEX_UNIFORM_VECTORS: 0x8dfb,
    MAX_VARYING_VECTORS: 0x8dfc,
    MAX_FRAGMENT_UNIFORM_VECTORS: 0x8dfd,
    MAX_SAMPLES: 0x8d57,
    MAX_COMBINED_TEXTURE_IMAGE_UNITS: 0x8b4d,
    SCISSOR_BOX: 0x0c10,
    VIEWPORT: 0x0ba2,
    COMPILE_STATUS: 0x8b81,
    LINK_STATUS: 0x8b82,
    ACTIVE_UNIFORMS: 0x8b86,
    ACTIVE_ATTRIBUTES: 0x8b89,
    FRAMEBUFFER_COMPLETE: 0x8cd5,
    HIGH_FLOAT: 0x8df2,
    MEDIUM_FLOAT: 0x8df1,
    LOW_FLOAT: 0x8df0,
    RGBA: 0x1908,
    UNSIGNED_BYTE: 0x1401,
    FLOAT: 0x1406,
    HALF_FLOAT: 0x140b,
    RED: 0x1903,
    R8: 0x8229,
    RGBA8: 0x8058,
    RGBA16F: 0x881a,
    TEXTURE_2D: 0x0de1,
    ARRAY_BUFFER: 0x8892,
    ELEMENT_ARRAY_BUFFER: 0x8893,
    STATIC_DRAW: 0x88e4,
    FRAMEBUFFER: 0x8d40,
    RENDERBUFFER: 0x8d41,
  };

  let nextId = 1;
  const base = {
    canvas,
    drawingBufferWidth: canvas.width || 640,
    drawingBufferHeight: canvas.height || 360,
    getContextAttributes: () => ({
      alpha: true,
      antialias: false,
      depth: true,
      stencil: true,
      powerPreference: 'high-performance',
    }),
    getParameter(param) {
      if (param === GL.VERSION) return 'WebGL 2.0 (Mock)';
      if (param === GL.SHADING_LANGUAGE_VERSION) return 'WebGL GLSL ES 3.00';
      if (param === GL.VENDOR) return 'Mock';
      if (param === GL.RENDERER) return 'MockGL';
      if (param === GL.SCISSOR_BOX || param === GL.VIEWPORT)
        return new Int32Array([0, 0, 640, 360]);
      if (param === GL.MAX_TEXTURE_SIZE || param === GL.MAX_CUBE_MAP_TEXTURE_SIZE) return 4096;
      return 16;
    },
    getExtension(name) {
      if (name === 'EXT_color_buffer_float' || name === 'EXT_color_buffer_half_float') return {};
      if (name === 'WEBGL_lose_context') return { loseContext: noop, restoreContext: noop };
      return null;
    },
    getShaderPrecisionFormat: () => ({ rangeMin: 127, rangeMax: 127, precision: 23 }),
    createBuffer: () => ({ id: nextId++ }),
    createTexture: () => ({ id: nextId++ }),
    createFramebuffer: () => ({ id: nextId++ }),
    createRenderbuffer: () => ({ id: nextId++ }),
    createProgram: () => ({ id: nextId++ }),
    createShader: () => ({ id: nextId++ }),
    createVertexArray: () => ({ id: nextId++ }),
    getShaderParameter: () => true,
    getProgramParameter(_prog, param) {
      if (param === GL.LINK_STATUS) return true;
      if (param === GL.ACTIVE_UNIFORMS) return 1;
      return 0;
    },
    getActiveUniform: () => ({ name: 'noiseLut', size: 1, type: 0x8b5e }),
    getShaderInfoLog: () => '',
    getProgramInfoLog: () => '',
    getUniformLocation: () => ({ id: nextId++ }),
    getAttribLocation: () => 0,
    checkFramebufferStatus: () => GL.FRAMEBUFFER_COMPLETE,
    isContextLost: () => false,
  };

  return new Proxy(base, {
    get(target, prop) {
      if (prop in target) return target[prop];
      if (prop in GL) return GL[prop];
      return noop;
    },
  });
}

function createEventTargetMock(extra = {}) {
  const listeners = new Map();
  return {
    ...extra,
    addEventListener(type, fn) {
      let set = listeners.get(type);
      if (!set) {
        set = new Set();
        listeners.set(type, set);
      }
      set.add(fn);
    },
    removeEventListener(type, fn) {
      listeners.get(type)?.delete(fn);
    },
    listenerCount(type) {
      return listeners.get(type)?.size ?? 0;
    },
  };
}

test('optimizeInstancingAsync disposes unshared replaced geometries and superseded materials while preserving shared and unbatched references', async () => {
  const root = new THREE.Group();

  const unsharedGeoA = new THREE.BoxGeometry(1, 1, 1);
  const unsharedGeoB = new THREE.BoxGeometry(2, 2, 2);
  const sharedReplacedGeo = new THREE.BoxGeometry(1, 2, 1);
  const sharedWithUnbatchedGeo = new THREE.BoxGeometry(1, 1, 2);

  // Mergeable source materials with distinct colors -> superseded by createMergedBatchMaterial
  const mergedSrcMatA = new THREE.MeshStandardMaterial({
    name: 'srcA',
    color: 0xff0000,
    roughness: 0.5,
  });
  const mergedSrcMatB = new THREE.MeshStandardMaterial({
    name: 'srcB',
    color: 0x00ff00,
    roughness: 0.5,
  });
  // Mergeable material ALSO used by an unbatched (hidden) mesh -> must survive
  const sharedSrcMatC = new THREE.MeshStandardMaterial({
    name: 'srcC',
    color: 0x0000ff,
    roughness: 0.5,
  });
  // Non-mergeable material (transparent) -> reused directly by BatchedMesh, must survive
  const transparentMat = new THREE.MeshStandardMaterial({
    name: 'glass',
    color: 0x44ffff,
    transparent: true,
    opacity: 0.5,
  });

  const m1 = new THREE.Mesh(unsharedGeoA, mergedSrcMatA);
  const m2 = new THREE.Mesh(unsharedGeoB, mergedSrcMatB);
  const m3 = new THREE.Mesh(sharedReplacedGeo, mergedSrcMatA);
  const m4 = new THREE.Mesh(sharedReplacedGeo, mergedSrcMatB);
  const m5 = new THREE.Mesh(sharedWithUnbatchedGeo, sharedSrcMatC);
  const m6 = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.5, 0.5), transparentMat);
  const hiddenSurvivor = new THREE.Mesh(sharedWithUnbatchedGeo, sharedSrcMatC);
  hiddenSurvivor.visible = false;

  root.add(m1, m2, m3, m4, m5, m6, hiddenSurvivor);

  const spies = {
    unsharedGeoA: spyMethod(unsharedGeoA, 'dispose'),
    unsharedGeoB: spyMethod(unsharedGeoB, 'dispose'),
    sharedReplacedGeo: spyMethod(sharedReplacedGeo, 'dispose'),
    sharedWithUnbatchedGeo: spyMethod(sharedWithUnbatchedGeo, 'dispose'),
    m6Geo: spyMethod(m6.geometry, 'dispose'),
    mergedSrcMatA: spyMethod(mergedSrcMatA, 'dispose'),
    mergedSrcMatB: spyMethod(mergedSrcMatB, 'dispose'),
    sharedSrcMatC: spyMethod(sharedSrcMatC, 'dispose'),
    transparentMat: spyMethod(transparentMat, 'dispose'),
  };

  await optimizeInstancingAsync(root, { cellSize: 0 });

  assert.equal(spies.unsharedGeoA(), 1, 'unshared replaced geometry A should be disposed once');
  assert.equal(spies.unsharedGeoB(), 1, 'unshared replaced geometry B should be disposed once');
  assert.equal(
    spies.sharedReplacedGeo(),
    1,
    'geometry shared only among replaced meshes should be disposed once',
  );
  assert.equal(spies.m6Geo(), 1, 'transparent replaced mesh geometry should be disposed once');
  assert.equal(
    spies.sharedWithUnbatchedGeo(),
    0,
    'geometry still referenced by unbatched mesh must not be disposed',
  );
  assert.equal(spies.mergedSrcMatA(), 1, 'superseded source material A should be disposed once');
  assert.equal(spies.mergedSrcMatB(), 1, 'superseded source material B should be disposed once');
  assert.equal(
    spies.sharedSrcMatC(),
    0,
    'source material still referenced by surviving unbatched mesh must not be disposed',
  );
  assert.equal(
    spies.transparentMat(),
    0,
    'non-merged material reused by BatchedMesh must not be disposed',
  );
});

test('createPresentationScreens and createLazyPresentationScreens expose idempotent dispose() and guard late async loads', async () => {
  await withFakeDocument(async () => {
    const scene = new THREE.Scene();
    const loader = createSlideImageLoader({
      createImage: () => ({ naturalWidth: 0, naturalHeight: 0, src: '' }),
    });
    const mounts = [
      { spotId: 'meeting-a', x: 10, y: 2, north: 20 },
      { spotId: 'meeting-b', x: 30, y: 4, north: 40 },
    ];
    const screens = createPresentationScreens(scene, mounts, { imageLoader: loader });
    assert.equal(scene.children.length, 2);

    screens.setDeck('meeting-a', {
      id: 'deck-1',
      title: 'Deck 1',
      slides: [{ kind: 'image', url: 'https://example.test/slide-1.png', title: 'S1' }],
    });
    assert.equal(loader.size(), 1, 'image slide should populate loader cache');

    const meshes = [...scene.children];
    const sharedGeoSpy = spyMethod(meshes[0].geometry, 'dispose');
    const matSpies = meshes.map((m) => spyMethod(m.material, 'dispose'));
    const texSpies = meshes.map((m) => spyMethod(m.material.map, 'dispose'));

    screens.dispose();
    screens.dispose();

    assert.equal(scene.children.length, 0, 'dispose should remove all screen meshes from scene');
    assert.equal(
      loader.size(),
      0,
      'dispose should clear loader cache entries for disposed screens',
    );
    assert.equal(sharedGeoSpy(), 1, 'shared PlaneGeometry should be disposed once');
    for (const spy of matSpies) {
      assert.equal(spy(), 1, 'each screen MeshBasicMaterial should be disposed once');
    }
    for (const spy of texSpies) {
      assert.equal(spy(), 1, 'each screen CanvasTexture should be disposed once');
    }

    // In-flight async load resolving after lazy screens dispose() must not create resources
    let resolveLoad;
    let factoryCalls = 0;
    const lazyScene = new THREE.Scene();
    const lazy = createLazyPresentationScreens(lazyScene, {
      loadModule: () =>
        new Promise((resolve) => {
          resolveLoad = resolve;
        }),
    });
    const pending = lazy.ensure();
    lazy.dispose();
    lazy.dispose();
    resolveLoad({
      createPresentationScreens() {
        factoryCalls += 1;
        return { dispose() {} };
      },
    });
    const resolved = await pending;
    assert.equal(resolved, null);
    assert.equal(factoryCalls, 0, 'late-resolving module must not allocate screens after dispose');
    assert.equal(lazyScene.children.length, 0);
  });
});

test('all four particle factories expose idempotent dispose() detaching points and freeing geometry and material', () => {
  const factories = [
    ['createSkyLanterns', createSkyLanterns],
    ['createFountainSparkles', createFountainSparkles],
    ['createWonderlandFireflies', createWonderlandFireflies],
    ['createFireworks', createFireworks],
  ];

  for (const [name, factory] of factories) {
    const scene = new THREE.Scene();
    const system = factory();
    scene.add(system.points);
    assert.equal(system.points.parent, scene, `${name}: points should be attached to scene`);

    const geoSpy = spyMethod(system.points.geometry, 'dispose');
    const matSpy = spyMethod(system.points.material, 'dispose');

    system.dispose();
    system.dispose();

    assert.equal(system.points.parent, null, `${name}: dispose should detach points from parent`);
    assert.equal(
      scene.children.length,
      0,
      `${name}: scene should have no remaining particle points`,
    );
    assert.equal(geoSpy(), 1, `${name}: BufferGeometry should be disposed once`);
    assert.equal(matSpy(), 1, `${name}: ShaderMaterial should be disposed once`);
  }
});

test('createNpcSystem dispose() removes instanced meshes and musicSparks and disposes all owned GPU assets idempotently', async () => {
  await withFakeDocument(() => {
    const scene = new THREE.Scene();
    const names = createFakeElement('div');
    const sampleNpcs = [
      {
        id: 'npc-guitar',
        name: 'Hector',
        role: 'Mariachi',
        color: '#ff9900',
        hat: 'sombrero',
        prop: 'guitar',
        floor: 0,
        speed: 0,
        path: [[0, 0, 0]],
      },
      {
        id: 'npc-trumpet',
        name: 'Rosa',
        role: 'Trumpeter',
        color: '#45fff4',
        hat: 'crown',
        prop: 'trumpet',
        floor: 0,
        speed: 0,
        path: [[4, 0, 0]],
      },
      {
        id: 'npc-accordion',
        name: 'Mateo',
        role: 'Accordionist',
        color: '#ff40c8',
        hat: 'fedora',
        prop: 'accordion',
        floor: 0,
        speed: 0,
        path: [[8, 0, 0]],
      },
    ];

    const npcSystem = createNpcSystem(scene, names, {
      npcs: sampleNpcs,
      spots: [],
      isIndexed: () => false,
    });

    const instancedMeshes = scene.children.filter((c) => c.isInstancedMesh);
    assert.ok(instancedMeshes.length > 0, 'expected NPC InstancedMeshes in scene');
    assert.equal(npcSystem.musicSparks.parent, scene, 'expected musicSparks in scene');
    assert.equal(names._children.length, sampleNpcs.length, 'expected NPC labels mounted');

    const instancedSpies = instancedMeshes.map((im) => spyMethod(im, 'dispose'));
    const sparkGeoSpy = spyMethod(npcSystem.musicSparks.geometry, 'dispose');
    const sparkMatSpy = spyMethod(npcSystem.musicSparks.material, 'dispose');

    // Capture NPC-owned geometries (cone, brim, crown) and coat/gold/brass/wood/etc. materials
    const ownedGeoSpies = [];
    const seenGeos = new Set();
    for (const im of instancedMeshes) {
      if (
        !seenGeos.has(im.geometry) &&
        (im.geometry.type === 'ConeGeometry' ||
          im.geometry.type === 'CylinderGeometry' ||
          im.geometry.type === 'TorusGeometry') &&
        im.geometry.parameters?.radiusTop !== 0.235
      ) {
        seenGeos.add(im.geometry);
        ownedGeoSpies.push(spyMethod(im.geometry, 'dispose'));
      }
    }
    assert.equal(ownedGeoSpies.length, 3, 'expected coneGeo, brimGeo, and crownGeo');

    npcSystem.dispose();
    npcSystem.dispose();

    assert.equal(scene.children.length, 0, 'dispose should remove all NPC meshes and musicSparks');
    assert.equal(names._children.length, 0, 'dispose should remove NPC nameplate DOM nodes');
    for (const spy of instancedSpies) {
      assert.equal(spy(), 1, 'each NPC InstancedMesh should be disposed once');
    }
    for (const spy of ownedGeoSpies) {
      assert.equal(spy(), 1, 'each NPC-owned shared geometry should be disposed once');
    }
    assert.equal(sparkGeoSpy(), 1, 'sparkGeo should be disposed once');
    assert.equal(sparkMatSpy(), 1, 'sparkMat should be disposed once');

    // Calling update after dispose must be a safe no-op
    const camera = new THREE.PerspectiveCamera();
    assert.doesNotThrow(() => npcSystem.update(1, 0.016, camera, 640, 360));
  });
});

test('createTransitSystem dispose() removes vehicle instanced and stripe meshes and disposes all geometries and materials idempotently', () => {
  const scene = new THREE.Scene();
  const transitSystem = createTransitSystem(scene);
  assert.ok(scene.children.length > 0, 'expected transit vehicle meshes in scene');

  const instancedSpies = [];
  const uniqueGeos = new Set();
  const uniqueMats = new Set();
  scene.traverse((obj) => {
    if (obj.isInstancedMesh) instancedSpies.push(spyMethod(obj, 'dispose'));
    if (obj.geometry) uniqueGeos.add(obj.geometry);
    if (obj.material) uniqueMats.add(obj.material);
  });

  const geoSpies = [...uniqueGeos].map((g) => spyMethod(g, 'dispose'));
  const matSpies = [...uniqueMats].map((m) => spyMethod(m, 'dispose'));
  assert.ok(geoSpies.length >= 9, 'expected merged trolley and gondola template geometries');
  assert.ok(matSpies.length >= 8, 'expected transit MeshStandardMaterials');

  transitSystem.dispose();
  transitSystem.dispose();

  assert.equal(scene.children.length, 0, 'dispose should remove all transit meshes from scene');
  for (const spy of instancedSpies) {
    assert.equal(spy(), 1, 'each transit InstancedMesh should be disposed once');
  }
  for (const spy of geoSpies) {
    assert.equal(spy(), 1, 'each merged transit template geometry should be disposed once');
  }
  for (const spy of matSpies) {
    assert.equal(spy(), 1, 'each transit MeshStandardMaterial should be disposed once');
  }

  assert.doesNotThrow(() => transitSystem.update(1, 0.016));
});

test('createWayfindingController keeps reset() lightweight and disposes all four beacon geometries and materials on dispose()', async () => {
  await withFakeDocument(() => {
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(65, 16 / 9, 0.1, 1000);
    camera.updateMatrixWorld();

    const controller = createWayfindingController({
      getWorld: () => ({
        getBeaconHost: () => ({ scene, camera, getViewport: () => ({ width: 800, height: 600 }) }),
      }),
      getSelf: () => ({ x: 0, north: 0, floor: 0 }),
      getOthers: () => new Map(),
      getDistrictMap: () => null,
      isPhotoMode: () => false,
      isRiding: () => false,
      isBlocked: () => false,
      announcePolite: () => {},
      showInteractiveToast: () => {},
      wayfindingPill: createFakeElement('div'),
      wayfindingTitle: createFakeElement('span'),
      wayfindingMeta: createFakeElement('span'),
      wayfindingAction: createFakeElement('button'),
      wayfindingJump: createFakeElement('button'),
      wayfindingEdgeArrow: createFakeElement('div'),
      wayfindingEdgeLabel: createFakeElement('span'),
      worldCanvas: createFakeElement('canvas'),
    });

    controller.handleWaypointChange({
      kind: 'spot',
      id: 'plaza',
      name: 'Plaza',
      x: 20,
      north: 30,
      floor: 0,
    });
    controller.syncFrame(1.0);

    const beaconGroup = scene.getObjectByName('waypoint-beacon');
    assert.ok(beaconGroup, 'expected waypoint-beacon group in scene');
    assert.equal(beaconGroup.children.length, 4, 'expected 4 beacon meshes');

    const geoSpies = beaconGroup.children.map((m) => spyMethod(m.geometry, 'dispose'));
    const matSpies = beaconGroup.children.map((m) => spyMethod(m.material, 'dispose'));

    // reset() must remain lightweight and keep the beacon attached & undisposed
    controller.reset();
    assert.equal(beaconGroup.parent, scene, 'reset() must keep waypoint-beacon in scene');
    assert.equal(beaconGroup.visible, false, 'reset() should hide beacon');
    for (const spy of [...geoSpies, ...matSpies]) {
      assert.equal(spy(), 0, 'reset() must not dispose beacon resources');
    }

    // dispose() removes waypoint-beacon and disposes all 4 geometries and 4 materials once
    controller.dispose();
    controller.dispose();

    assert.equal(beaconGroup.parent, null, 'dispose() must remove waypoint-beacon from scene');
    assert.equal(scene.getObjectByName('waypoint-beacon'), undefined);
    for (const spy of geoSpies) {
      assert.equal(spy(), 1, 'each beacon geometry should be disposed once');
    }
    for (const spy of matSpies) {
      assert.equal(spy(), 1, 'each beacon MeshBasicMaterial should be disposed once');
    }

    // Subsequent syncFrame must not recreate beacon after dispose()
    controller.handleWaypointChange({
      kind: 'spot',
      id: 'plaza',
      name: 'Plaza',
      x: 20,
      north: 30,
      floor: 0,
    });
    controller.syncFrame(2.0);
    assert.equal(scene.getObjectByName('waypoint-beacon'), undefined);
  });
});

test('lazy character and district loaders guard against late-resolving async imports after dispose()', async () => {
  const scene = new THREE.Scene();
  const names = createFakeElement('div');

  let resolveCharMod;
  let charSystemCreated = 0;
  const lazyChars = createLazyCharacterController(scene, names, {
    loadModule: () =>
      new Promise((resolve) => {
        resolveCharMod = resolve;
      }),
  });
  lazyChars.add({ id: 'peer-1', x: 0, north: 0, floor: 0, angle: 0 });
  lazyChars.dispose();
  lazyChars.dispose();
  resolveCharMod({
    createCharacterSystem() {
      charSystemCreated += 1;
      return { dispose() {}, clear() {} };
    },
  });
  await lazyChars.whenPendingLoad();
  assert.equal(
    charSystemCreated,
    0,
    'late character module load must not instantiate after dispose',
  );

  let resolveTransit;
  let resolveNpcs;
  let transitCreated = 0;
  let npcsCreated = 0;
  const districtLoader = createDistrictSystemsLoader(scene, names, {
    loadTransit: () =>
      new Promise((resolve) => {
        resolveTransit = resolve;
      }),
    loadNpcs: () =>
      new Promise((resolve) => {
        resolveNpcs = resolve;
      }),
  });
  const pendingDistrict = districtLoader.init();
  const pendingNpcs = districtLoader.syncNpcs();
  districtLoader.dispose();
  districtLoader.dispose();
  resolveTransit({
    createTransitSystem() {
      transitCreated += 1;
      return { dispose() {} };
    },
  });
  resolveNpcs({
    createNpcSystem() {
      npcsCreated += 1;
      return { setScale() {}, setDensity() {}, refreshLocale() {}, dispose() {} };
    },
  });
  const [result, npcsResult] = await Promise.all([pendingDistrict, pendingNpcs]);
  assert.equal(result.transit, null);
  assert.equal(result.npcs, null);
  assert.equal(npcsResult, null);
  assert.equal(transitCreated, 0, 'late transit load must not instantiate after dispose');
  assert.equal(npcsCreated, 0, 'late npcs load must not instantiate after dispose');
});

test('createWorld dispose() detaches listeners, disposes firmament/petals/subsystems/post-processing/city, resets WebGL memory to zero, and is idempotent', async () => {
  const prevWindow = globalThis.window;
  const fakeWindow = createEventTargetMock({ devicePixelRatio: 1 });
  globalThis.window = fakeWindow;

  try {
    await withFakeDocument(async () => {
      const canvas = createEventTargetMock({
        width: 640,
        height: 360,
        clientWidth: 640,
        clientHeight: 360,
        style: {},
        focus() {},
        getBoundingClientRect: () => ({ left: 0, top: 0, width: 640, height: 360 }),
      });
      const mockGl = createMockWebGL2Context(canvas);
      canvas.getContext = () => mockGl;

      const names = createFakeElement('div');
      const world = createWorld(canvas, names, { bloom: true });

      assert.equal(fakeWindow.listenerCount('resize'), 1, 'window resize listener attached');
      // Both THREE.WebGLRenderer and createWorld register context listeners on canvas; both must be removed on dispose()
      assert.equal(
        canvas.listenerCount('webglcontextlost'),
        2,
        'renderer + world webglcontextlost listeners attached',
      );
      assert.equal(
        canvas.listenerCount('webglcontextrestored'),
        2,
        'renderer + world webglcontextrestored listeners attached',
      );

      // Load a small synthetic city so world.load() exercises city batching + cityRoot disposal
      const cityGroup = new THREE.Group();
      const matA = new THREE.MeshStandardMaterial({ color: 0xffaa00, roughness: 0.6 });
      const matB = new THREE.MeshStandardMaterial({ color: 0x00aaff, roughness: 0.6 });
      cityGroup.add(new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), matA));
      cityGroup.add(new THREE.Mesh(new THREE.BoxGeometry(2, 2, 2), matB));
      let dracoDisposed = 0;
      await world.load({
        draco: {
          dispose() {
            dracoDisposed += 1;
          },
        },
        promise: Promise.resolve({ scene: cityGroup }),
      });
      assert.equal(dracoDisposed, 1);

      // Initialize district subsystems (fountainSparkles, screens, transit, npcs, etc.)
      await world.initDistrict();
      await world.syncNpcs();

      // Render one frame to upload geometries & textures into WebGLRenderer memory tracking
      world.frame(1.0, 0.016, 0.016, { x: 0, north: 0, floor: 0, angle: 0 });

      const { scene } = world.getBeaconHost();
      const initialRenderables = scene.children.filter(
        (c) => c.isMesh || c.isPoints || c.isGroup,
      ).length;
      assert.ok(initialRenderables > 0, 'expected active scene objects before dispose');

      // Find sky (firmament) and petals in scene to spy on noiseLut DataTexture + geometries/materials
      const sky = scene.children.find((c) => c.isMesh && c.geometry?.type === 'SphereGeometry');
      const petals = scene.children.find(
        (c) => c.isPoints && c.material?.uniforms?.elapsed !== undefined,
      );
      assert.ok(sky, 'expected firmament mesh in scene');
      assert.ok(petals, 'expected driftingPetals points in scene');
      const noiseLut = sky.material.uniforms.noiseLut.value;
      assert.ok(noiseLut?.isDataTexture, 'expected firmament noiseLut DataTexture');

      const skyGeoSpy = spyMethod(sky.geometry, 'dispose');
      const skyMatSpy = spyMethod(sky.material, 'dispose');
      const noiseLutSpy = spyMethod(noiseLut, 'dispose');
      const petalsGeoSpy = spyMethod(petals.geometry, 'dispose');
      const petalsMatSpy = spyMethod(petals.material, 'dispose');

      // world.clear() must remain lightweight and non-destructive
      world.clear();
      assert.equal(skyGeoSpy(), 0, 'world.clear() must not dispose firmament');
      assert.equal(noiseLutSpy(), 0, 'world.clear() must not dispose noiseLut');
      assert.equal(fakeWindow.listenerCount('resize'), 1, 'world.clear() must keep listeners');

      // world.dispose() tears down everything and is idempotent
      world.dispose();
      world.dispose();

      assert.equal(fakeWindow.listenerCount('resize'), 0, 'window resize listener removed');
      assert.equal(
        canvas.listenerCount('webglcontextlost'),
        0,
        'canvas webglcontextlost listener removed',
      );
      assert.equal(
        canvas.listenerCount('webglcontextrestored'),
        0,
        'canvas webglcontextrestored listener removed',
      );
      assert.equal(skyGeoSpy(), 1, 'firmament SphereGeometry disposed once');
      assert.equal(skyMatSpy(), 1, 'firmament ShaderMaterial disposed once');
      assert.equal(noiseLutSpy(), 1, 'firmament noiseLut DataTexture disposed once');
      assert.equal(petalsGeoSpy(), 1, 'driftingPetals BufferGeometry disposed once');
      assert.equal(petalsMatSpy(), 1, 'driftingPetals ShaderMaterial disposed once');
      assert.equal(
        scene.children.filter((c) => c.isMesh || c.isPoints || c.isGroup).length,
        0,
        'all renderable meshes, points, and groups should be removed from scene',
      );

      // Post-dispose calls must be safe no-ops
      assert.doesNotThrow(() => world.frame(2.0, 0.016, 0.016, null));
      assert.equal(await world.captureFrame(), null);

      // Late-resolving world.load() after dispose must dispose incoming city immediately
      const lateCity = new THREE.Group();
      const lateGeo = new THREE.BoxGeometry(1, 1, 1);
      const lateMat = new THREE.MeshStandardMaterial({ color: 0xffffff });
      lateCity.add(new THREE.Mesh(lateGeo, lateMat));
      const lateGeoSpy = spyMethod(lateGeo, 'dispose');
      const lateMatSpy = spyMethod(lateMat, 'dispose');
      await world.load({
        draco: { dispose() {} },
        promise: Promise.resolve({ scene: lateCity }),
      });
      assert.equal(lateGeoSpy(), 1, 'late city geometry must be disposed immediately');
      assert.equal(lateMatSpy(), 1, 'late city material must be disposed immediately');
      assert.equal(lateCity.parent, null, 'late city must not be attached to scene');
    });
  } finally {
    if (prevWindow === undefined) delete globalThis.window;
    else globalThis.window = prevWindow;
  }
});

test('renderer.info.memory.geometries and textures return to zero after world.dispose()', async () => {
  const prevWindow = globalThis.window;
  const fakeWindow = createEventTargetMock({ devicePixelRatio: 1 });
  globalThis.window = fakeWindow;

  try {
    await withFakeDocument(async () => {
      const canvas = createEventTargetMock({
        width: 320,
        height: 180,
        clientWidth: 320,
        clientHeight: 180,
        style: {},
        focus() {},
        getBoundingClientRect: () => ({ left: 0, top: 0, width: 320, height: 180 }),
      });
      const mockGl = createMockWebGL2Context(canvas);
      canvas.getContext = () => mockGl;

      // Track every geometry & texture created while world runs using Three's WebGLRenderer memory logic
      const renderer = new THREE.WebGLRenderer({ canvas, antialias: false });
      const names = createFakeElement('div');
      const world = createWorld(canvas, names, { bloom: false });
      const { scene, camera } = world.getBeaconHost();

      // Upload all scene geometries & textures into our inspected WebGLRenderer
      renderer.compile(scene, camera);
      renderer.render(scene, camera);
      assert.ok(
        renderer.info.memory.geometries > 0,
        `expected >0 uploaded geometries before dispose, got ${renderer.info.memory.geometries}`,
      );
      assert.ok(
        renderer.info.memory.textures > 0,
        `expected >0 uploaded textures before dispose, got ${renderer.info.memory.textures}`,
      );

      world.dispose();

      assert.equal(
        renderer.info.memory.geometries,
        0,
        'renderer.info.memory.geometries must return to 0 after world.dispose()',
      );
      assert.equal(
        renderer.info.memory.textures,
        0,
        'renderer.info.memory.textures must return to 0 after world.dispose()',
      );
      renderer.dispose();
    });
  } finally {
    if (prevWindow === undefined) delete globalThis.window;
    else globalThis.window = prevWindow;
  }
});

test('hud-session.js invokes wayfinding?.dispose?.() on controller dispose while keeping world.clear() and wayfinding?.reset() on room leave', () => {
  const source = readFileSync(new URL('../src/hud-session.js', import.meta.url), 'utf8');
  const disposeMatch = source.match(/dispose\(\)\s*\{[\s\S]*?\n {4}\},/);
  assert.ok(disposeMatch, 'expected dispose() on session controller in src/hud-session.js');
  assert.match(
    disposeMatch[0],
    /wayfinding\?\.dispose\?\.\(\);/,
    'session controller dispose() must call wayfinding?.dispose?.()',
  );
  assert.match(
    source,
    /wayfinding\?\.reset\(\);\s*\n\s*world\.clear\(/,
    'room reset path must continue calling wayfinding?.reset() and world.clear()',
  );
});

test('world.dispose() releases all character PBR textures and contact shadow resources and rebinds cleanly on subsequent worlds', async () => {
  disposeCharacterPbrTextures();
  const prevWindow = globalThis.window;
  globalThis.window = createEventTargetMock({ devicePixelRatio: 1 });

  try {
    await withFakeDocument(async () => {
      const makeCanvas = () => {
        const canvas = createEventTargetMock({
          width: 320,
          height: 180,
          clientWidth: 320,
          clientHeight: 180,
          style: {},
          focus() {},
          getBoundingClientRect: () => ({ left: 0, top: 0, width: 320, height: 180 }),
        });
        const mockGl = createMockWebGL2Context(canvas);
        canvas.getContext = () => mockGl;
        return canvas;
      };

      const canvas = makeCanvas();
      const renderer = new THREE.WebGLRenderer({ canvas, antialias: false });
      const names = createFakeElement('div');
      const world1 = createWorld(canvas, names, { bloom: false });
      assert.equal(getCharacterPbrLifecycleRefCount(), 1);

      const bundle1 = getCharacterPbrTextures();
      const shadow1 = getContactShadowResources();
      assert.equal(boneMat.map, bundle1.bone.map);
      assert.equal(pantsMat.map, bundle1.fabric.map);
      assert.equal(shoeMat.roughnessMap, bundle1.leather.roughnessMap);

      const { scene, camera } = world1.getBeaconHost();
      const transitHandle = createTransitSystem(scene);
      const benchHandle = createRuntimeBenches(scene, benches);
      const overlayHandle = buildExpansionOverlays(scene, overlays.slice(0, 2));
      const gothicHandle = buildGothicCastleModules(scene, gothicModules.slice(0, 1));
      const wizardingHandle = buildWizardingVillageModules(scene, wizardingModules.slice(0, 1));
      const shadowMesh = new THREE.Mesh(shadow1.geo, shadow1.mat);
      scene.add(shadowMesh);

      renderer.compile(scene, camera);
      renderer.render(scene, camera);
      assert.ok(renderer.info.memory.geometries > 0);
      assert.ok(renderer.info.memory.textures > 0);

      scene.remove(shadowMesh);
      transitHandle.dispose();
      benchHandle.dispose();
      overlayHandle.dispose();
      gothicHandle.dispose();
      wizardingHandle.dispose();

      world1.dispose();
      // Calling dispose() twice must be idempotent and not underflow ref-count
      world1.dispose();

      assert.equal(getCharacterPbrLifecycleRefCount(), 0);
      assert.equal(
        renderer.info.memory.geometries,
        0,
        'renderer.info.memory.geometries must return to 0 including contactShadowGeo',
      );
      assert.equal(
        renderer.info.memory.textures,
        0,
        'renderer.info.memory.textures must return to 0 including all 17 character PBR DataTextures',
      );
      assert.equal(boneMat.map, null);
      assert.equal(cheekMat.roughnessMap, null);
      assert.equal(pantsMat.map, null);
      assert.equal(eyeMat.roughnessMap, null);
      assert.equal(shoeMat.roughnessMap, null);
      assert.equal(contactShadowMat.alphaMap, null);

      // Recreate world: textures, contact shadows, and consumer materials must rebind cleanly
      const world2 = createWorld(makeCanvas(), createFakeElement('div'), { bloom: false });
      assert.equal(getCharacterPbrLifecycleRefCount(), 1);
      const bundle2 = getCharacterPbrTextures();
      const shadow2 = getContactShadowResources();
      assert.notEqual(bundle2, bundle1);
      assert.notEqual(shadow2.geo, shadow1.geo);
      assert.notEqual(shadow2.mat, shadow1.mat);
      assert.equal(shadow2.mat.alphaMap, bundle2.contactShadow);
      assert.equal(boneMat.map, bundle2.bone.map);
      assert.equal(pantsMat.map, bundle2.fabric.map);
      assert.equal(shoeMat.roughnessMap, bundle2.leather.roughnessMap);

      world2.dispose();
      assert.equal(getCharacterPbrLifecycleRefCount(), 0);
      renderer.dispose();
    });
  } finally {
    if (prevWindow === undefined) delete globalThis.window;
    else globalThis.window = prevWindow;
  }
});

test('two concurrent createWorld() instances keep character PBR textures alive until the last world disposes', async () => {
  disposeCharacterPbrTextures();
  const prevWindow = globalThis.window;
  globalThis.window = createEventTargetMock({ devicePixelRatio: 1 });

  try {
    await withFakeDocument(async () => {
      const makeCanvas = () => {
        const canvas = createEventTargetMock({
          width: 320,
          height: 180,
          clientWidth: 320,
          clientHeight: 180,
          style: {},
          focus() {},
          getBoundingClientRect: () => ({ left: 0, top: 0, width: 320, height: 180 }),
        });
        const mockGl = createMockWebGL2Context(canvas);
        canvas.getContext = () => mockGl;
        return canvas;
      };

      const worldA = createWorld(makeCanvas(), createFakeElement('div'), { bloom: false });
      const worldB = createWorld(makeCanvas(), createFakeElement('div'), { bloom: false });
      assert.equal(getCharacterPbrLifecycleRefCount(), 2);

      const activeBundle = getCharacterPbrTextures();
      const activeShadow = getContactShadowResources();

      // Disposing worldA twice must only decrement once and keep worldB textures alive
      worldA.dispose();
      worldA.dispose();
      assert.equal(getCharacterPbrLifecycleRefCount(), 1);
      assert.equal(getCharacterPbrTextures(), activeBundle);
      assert.equal(boneMat.map, activeBundle.bone.map);
      assert.equal(activeShadow.mat.alphaMap, activeBundle.contactShadow);

      // Disposing worldB drops ref-count to 0 and releases everything
      worldB.dispose();
      assert.equal(getCharacterPbrLifecycleRefCount(), 0);
      assert.equal(boneMat.map, null);
      assert.equal(activeShadow.mat.alphaMap, null);
    });
  } finally {
    if (prevWindow === undefined) delete globalThis.window;
    else globalThis.window = prevWindow;
  }
});

test('world.dispose() disposes cached CocoCityTriplanarNoiseLut and CocoCityTriplanarNormalLut and allows fresh recreation', async () => {
  const prevWindow = globalThis.window;
  globalThis.window = createEventTargetMock({ devicePixelRatio: 1 });

  try {
    await withFakeDocument(async () => {
      const canvas = createEventTargetMock({
        width: 320,
        height: 180,
        clientWidth: 320,
        clientHeight: 180,
        style: {},
        focus() {},
        getBoundingClientRect: () => ({ left: 0, top: 0, width: 320, height: 180 }),
      });
      const mockGl = createMockWebGL2Context(canvas);
      canvas.getContext = () => mockGl;

      const world = createWorld(canvas, createFakeElement('div'), { bloom: false });
      const lutsBefore = getCityTriplanarLuts();
      assert.equal(lutsBefore.noiseLut.name, 'CocoCityTriplanarNoiseLut');
      assert.equal(lutsBefore.normalLut.name, 'CocoCityTriplanarNormalLut');

      const noiseDisposeSpy = spyMethod(lutsBefore.noiseLut, 'dispose');
      const normalDisposeSpy = spyMethod(lutsBefore.normalLut, 'dispose');

      world.dispose();

      assert.equal(
        noiseDisposeSpy(),
        1,
        'CocoCityTriplanarNoiseLut must be disposed by world.dispose()',
      );
      assert.equal(
        normalDisposeSpy(),
        1,
        'CocoCityTriplanarNormalLut must be disposed by world.dispose()',
      );

      const lutsAfter = getCityTriplanarLuts();
      assert.notEqual(lutsAfter, lutsBefore);
      assert.notEqual(lutsAfter.noiseLut, lutsBefore.noiseLut);
      assert.notEqual(lutsAfter.normalLut, lutsBefore.normalLut);
    });
  } finally {
    if (prevWindow === undefined) delete globalThis.window;
    else globalThis.window = prevWindow;
  }
});
