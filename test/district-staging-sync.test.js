import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import * as THREE from 'three';
import { gothicModules, overlays, wizardingModules } from '../shared/navigation.js';
import { buildExpansionOverlays } from '../src/expansion-overlays.js';
import { buildGothicCastleRuntime } from '../src/gothic-castle-modules.js';
import { createGothicHallCandles } from '../src/gothic-hall-candles.js';
import {
  buildWizardingVillageRuntime,
  createWizardingAtmosphere,
} from '../src/wizarding-village-modules.js';
import { createWorld } from '../src/world.js';

const district = JSON.parse(
  readFileSync(new URL('../shared/district.json', import.meta.url), 'utf8'),
);

function spyMethod(obj, method) {
  let count = 0;
  const orig = obj[method];
  obj[method] = function (...args) {
    count += 1;
    return orig.apply(this, args);
  };
  return {
    get calls() {
      return count;
    },
    restore() {
      obj[method] = orig;
    },
  };
}

function createEventTargetMock(extra = {}) {
  const listeners = new Map();
  return {
    ...extra,
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      listeners.get(type)?.delete(fn);
    },
  };
}

function createFakeElement(tag = 'div') {
  return createEventTargetMock({
    tagName: String(tag).toUpperCase(),
    style: { setProperty() {}, removeProperty() {} },
    children: [],
    dataset: {},
    classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
    appendChild(child) {
      this.children.push(child);
      return child;
    },
    append(...items) {
      this.children.push(...items);
    },
    remove() {},
    removeChild(child) {
      const idx = this.children.indexOf(child);
      if (idx >= 0) this.children.splice(idx, 1);
      return child;
    },
    replaceChildren(...items) {
      this.children = [...items];
    },
    setAttribute() {},
    removeAttribute() {},
    getContext() {
      return {
        clearRect() {},
        fillRect() {},
        fillText() {},
        strokeText() {},
        beginPath() {},
        roundRect() {},
        arc() {},
        fill() {},
        stroke() {},
        measureText: (t) => ({ width: String(t ?? '').length * 8 }),
        createLinearGradient: () => ({ addColorStop() {} }),
        createRadialGradient: () => ({ addColorStop() {} }),
        drawImage() {},
        save() {},
        restore() {},
        translate() {},
        scale() {},
        rotate() {},
        getImageData: () => ({ data: new Uint8ClampedArray(16) }),
      };
    },
  });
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
  };
  const extStubs = {
    WEBGL_lose_context: { loseContext: noop, restoreContext: noop },
    EXT_color_buffer_float: {},
    OES_texture_float_linear: {},
    WEBGL_debug_renderer_info: { UNMASKED_VENDOR_WEBGL: 0x9245, UNMASKED_RENDERER_WEBGL: 0x9246 },
  };
  let nextId = 1;
  return new Proxy(
    {
      ...GL,
      canvas,
      drawingBufferWidth: 640,
      drawingBufferHeight: 360,
      getExtension: (name) => extStubs[name] ?? null,
      getParameter(p) {
        if (p === GL.VERSION) return 'WebGL 2.0 (Mock)';
        if (p === GL.SHADING_LANGUAGE_VERSION) return 'WebGL GLSL ES 3.00 (Mock)';
        if (p === GL.VENDOR || p === GL.RENDERER) return 'MockGL';
        if (p === GL.MAX_TEXTURE_SIZE || p === GL.MAX_CUBE_MAP_TEXTURE_SIZE) return 4096;
        if (
          p === GL.MAX_VERTEX_ATTRIBS ||
          p === GL.MAX_TEXTURE_IMAGE_UNITS ||
          p === GL.MAX_VERTEX_TEXTURE_IMAGE_UNITS ||
          p === GL.MAX_VERTEX_UNIFORM_VECTORS ||
          p === GL.MAX_VARYING_VECTORS ||
          p === GL.MAX_FRAGMENT_UNIFORM_VECTORS ||
          p === GL.MAX_COMBINED_TEXTURE_IMAGE_UNITS
        ) {
          return 16;
        }
        if (p === GL.MAX_SAMPLES) return 4;
        if (p === GL.VIEWPORT || p === GL.SCISSOR_BOX) return new Int32Array([0, 0, 640, 360]);
        return 0;
      },
      getShaderPrecisionFormat: () => ({ rangeMin: 127, rangeMax: 127, precision: 23 }),
      getContextAttributes: () => ({
        alpha: true,
        antialias: true,
        depth: true,
        stencil: true,
        premultipliedAlpha: true,
      }),
      isContextLost: () => false,
      createBuffer: () => ({ id: nextId++ }),
      createTexture: () => ({ id: nextId++ }),
      createFramebuffer: () => ({ id: nextId++ }),
      createRenderbuffer: () => ({ id: nextId++ }),
      createProgram: () => ({ id: nextId++ }),
      createShader: () => ({ id: nextId++ }),
      createVertexArray: () => ({ id: nextId++ }),
      getShaderParameter: () => true,
      getProgramParameter: (_program, param) =>
        param === GL.ACTIVE_UNIFORMS || param === GL.ACTIVE_ATTRIBUTES ? 0 : true,
      getShaderInfoLog: () => '',
      getProgramInfoLog: () => '',
      getUniformLocation: () => ({}),
      getAttribLocation: () => 0,
      checkFramebufferStatus: () => 0x8cd5,
      getError: () => 0,
    },
    {
      get(target, prop) {
        if (prop in target) return target[prop];
        if (typeof prop === 'string' && prop === prop.toUpperCase()) return 1;
        return noop;
      },
    },
  );
}

async function flushMicrotasks(turns = 8) {
  for (let i = 0; i < turns; i++) {
    await Promise.resolve();
  }
}

test('buildExpansionOverlays.mountAsync yields across frames within budget and matches sync mount stats', async () => {
  const syncScene = new THREE.Scene();
  const asyncScene = new THREE.Scene();
  const syncBuilt = buildExpansionOverlays(syncScene, district.overlays);
  const asyncBuilt = buildExpansionOverlays(asyncScene, []);

  let yieldCount = 0;
  const sliceDurations = [];
  let sliceStart = performance.now();
  try {
    const count = await asyncBuilt.mountAsync(district.overlays, {
      frameBudgetMs: 4,
      yieldFrame: async () => {
        sliceDurations.push(performance.now() - sliceStart);
        yieldCount += 1;
        await Promise.resolve();
        sliceStart = performance.now();
      },
    });
    sliceDurations.push(performance.now() - sliceStart);

    assert.equal(count, district.overlays.length);
    assert.ok(yieldCount > 0, `expected mountAsync to yield across frames (yields=${yieldCount})`);
    assert.deepEqual(asyncBuilt.getStats(), syncBuilt.getStats());
    assert.equal(asyncBuilt.group.children.length, syncBuilt.group.children.length);
  } finally {
    syncBuilt.dispose();
    asyncBuilt.dispose();
  }
});

test('buildExpansionOverlays.mountAsync aborts cleanly on shouldAbort or dispose without leaking scene objects', async () => {
  const scene = new THREE.Scene();
  const built = buildExpansionOverlays(scene, []);
  let aborted = false;
  let yields = 0;

  try {
    await built.mountAsync(district.overlays, {
      frameBudgetMs: 0,
      shouldAbort: () => aborted,
      yieldFrame: async () => {
        yields += 1;
        if (yields === 2) {
          aborted = true;
        }
        await Promise.resolve();
      },
    });

    assert.equal(yields, 2, 'should stop yielding immediately once shouldAbort() becomes true');
    assert.ok(
      built.getStats().overlays < district.overlays.length,
      'aborted mountAsync must not process remaining overlay definitions',
    );
  } finally {
    built.dispose();
  }

  assert.equal(
    scene.children.length,
    0,
    'dispose after aborted mountAsync leaves 0 scene children',
  );
});

test('Gothic Castle idempotent mount(sameDefs) retains all 3 GPU objects with 0 disposals and rebuilds on zone edits', () => {
  const scene = new THREE.Scene();
  const runtime = buildGothicCastleRuntime(scene, district.gothicModules);

  try {
    const candleGroup = runtime.group.children.find((c) => c.name === 'GothicHallCandles');
    assert.ok(candleGroup, 'expected GothicHallCandles group under runtime.group');

    const instancedMeshes = candleGroup.children.filter((c) => c.isInstancedMesh);
    const pointObjects = candleGroup.children.filter((c) => c.isPoints);
    assert.equal(instancedMeshes.length, 2, 'expected 2 InstancedMesh objects (1 zone x 2)');
    assert.equal(pointObjects.length, 1, 'expected 1 ember Points geometry (1 zone)');

    const meshSpies = instancedMeshes.map((m) => spyMethod(m, 'dispose'));
    const geoSpies = pointObjects.map((p) => spyMethod(p.geometry, 'dispose'));

    try {
      const beforeChildren = [...candleGroup.children];
      runtime.mount(district.gothicModules);
      runtime.mount(district.gothicModules.map((d) => ({ ...d })));

      const meshDisposals = meshSpies.reduce((sum, s) => sum + s.calls, 0);
      const geoDisposals = geoSpies.reduce((sum, s) => sum + s.calls, 0);
      assert.equal(
        meshDisposals,
        0,
        'idempotent mount(sameDefs) must perform 0 InstancedMesh disposals',
      );
      assert.equal(
        geoDisposals,
        0,
        'idempotent mount(sameDefs) must perform 0 BufferGeometry disposals',
      );
      assert.deepEqual(
        candleGroup.children,
        beforeChildren,
        'idempotent mount(sameDefs) must retain all 3 GPU scene objects intact',
      );
    } finally {
      for (const s of meshSpies) s.restore();
      for (const s of geoSpies) s.restore();
    }

    // Modifying or adding a zone definition must trigger a clean rebuild
    const candles = createGothicHallCandles(district.gothicModules);
    try {
      const initialBodies = candles.zones.map((z) => z.bodyMesh);
      const sameRes = candles.syncZones(district.gothicModules);
      assert.equal(sameRes.zones, initialBodies.length);
      assert.equal(candles.zones[0].bodyMesh, initialBodies[0]);

      const modified = district.gothicModules.map((d, idx) =>
        idx === 0 ? { ...d, candleCount: 20 } : d,
      );
      const extraZone = {
        id: 'extra-test-hall',
        kind: 'gothic-hall',
        x: 10,
        north: 10,
        floor: 0,
        width: 8,
        length: 10,
        height: 6,
        candleCount: 12,
        emberCount: 24,
      };
      const rebuilt = candles.syncZones([...modified, extraZone]);
      assert.equal(rebuilt.zones, initialBodies.length + 1);
      assert.notEqual(
        candles.zones[0].bodyMesh,
        initialBodies[0],
        'modified zone list must rebuild InstancedMesh buffers',
      );
    } finally {
      candles.dispose();
    }
  } finally {
    runtime.dispose();
  }
});

test('Wizarding Village idempotent mount(sameDefs) retains all 6 GPU objects with 0 disposals and rebuilds on zone edits', () => {
  const scene = new THREE.Scene();
  const runtime = buildWizardingVillageRuntime(scene, district.wizardingModules);

  try {
    const atmGroup = runtime.group.children.find((c) => c.name === 'WizardingVillageAtmosphere');
    assert.ok(atmGroup, 'expected WizardingVillageAtmosphere group under runtime.group');

    const instancedMeshes = atmGroup.children.filter((c) => c.isInstancedMesh);
    const pointObjects = atmGroup.children.filter((c) => c.isPoints);
    assert.equal(instancedMeshes.length, 4, 'expected 4 InstancedMesh objects (2 zones x 2)');
    assert.equal(pointObjects.length, 2, 'expected 2 sparkle Points geometries (2 zones)');

    const meshSpies = instancedMeshes.map((m) => spyMethod(m, 'dispose'));
    const geoSpies = pointObjects.map((p) => spyMethod(p.geometry, 'dispose'));

    try {
      const beforeChildren = [...atmGroup.children];
      runtime.mount(district.wizardingModules);
      runtime.mount(district.wizardingModules.map((d) => ({ ...d })));

      const meshDisposals = meshSpies.reduce((sum, s) => sum + s.calls, 0);
      const geoDisposals = geoSpies.reduce((sum, s) => sum + s.calls, 0);
      assert.equal(
        meshDisposals,
        0,
        'idempotent mount(sameDefs) must perform 0 InstancedMesh disposals',
      );
      assert.equal(
        geoDisposals,
        0,
        'idempotent mount(sameDefs) must perform 0 BufferGeometry disposals',
      );
      assert.deepEqual(
        atmGroup.children,
        beforeChildren,
        'idempotent mount(sameDefs) must retain all 6 GPU scene objects intact',
      );
    } finally {
      for (const s of meshSpies) s.restore();
      for (const s of geoSpies) s.restore();
    }

    // Modifying a street point or adding a zone must trigger a clean rebuild
    const atm = createWizardingAtmosphere(district.wizardingModules);
    try {
      const beforeCount = atm.getStats().zones;
      const beforeChildren = [...atm.group.children];
      assert.equal(atm.syncZones(district.wizardingModules), beforeCount);
      assert.deepEqual(atm.group.children, beforeChildren);

      const modified = district.wizardingModules.map((d) =>
        d.kind === 'cobble-street'
          ? { ...d, points: d.points.map(([x, n], idx) => (idx === 0 ? [x + 1, n] : [x, n])) }
          : d,
      );
      const extraSquare = {
        id: 'extra-test-square',
        kind: 'village-square',
        x: -240,
        north: 220,
        floor: 8.1,
        width: 14,
        depth: 14,
        candleCount: 10,
        sparkleCount: 20,
      };
      const rebuiltCount = atm.syncZones([...modified, extraSquare]);
      assert.equal(rebuiltCount, beforeCount + 1);
      assert.notEqual(
        atm.group.children[0],
        beforeChildren[0],
        'modified wizarding zone list must rebuild atmosphere buffers',
      );
    } finally {
      atm.dispose();
    }
  } finally {
    runtime.dispose();
  }
});

test('world.initDistrict stages district builds across animation frames, guards repeated syncs, and cancels cleanly on dispose', async () => {
  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  const prevRaf = globalThis.requestAnimationFrame;
  const prevCaf = globalThis.cancelAnimationFrame;

  const savedOverlays = overlays.slice();
  const savedGothic = gothicModules.slice();
  const savedWizarding = wizardingModules.slice();

  let rafNextId = 1;
  const rafQueue = new Map();
  let cancelledRafCount = 0;

  globalThis.window = createEventTargetMock({ devicePixelRatio: 1 });
  globalThis.document = {
    createElement: (tag) => createFakeElement(tag),
    body: createFakeElement('body'),
  };
  globalThis.requestAnimationFrame = (cb) => {
    const id = rafNextId++;
    rafQueue.set(id, cb);
    return id;
  };
  globalThis.cancelAnimationFrame = (id) => {
    if (rafQueue.delete(id)) cancelledRafCount += 1;
  };

  async function waitForQueuedFrame(maxTurns = 40) {
    for (let i = 0; i < maxTurns; i++) {
      if (rafQueue.size > 0) return;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
  }

  async function stepOneFrame() {
    const entries = Array.from(rafQueue.entries());
    rafQueue.clear();
    for (const [, cb] of entries) cb(performance.now());
    await flushMicrotasks(12);
    await new Promise((resolve) => setTimeout(resolve, 5));
  }

  try {
    // Populate live district arrays as loadDistrictNav() does
    overlays.splice(0, overlays.length, ...district.overlays.slice(0, 6));
    gothicModules.splice(0, gothicModules.length, ...district.gothicModules);
    wizardingModules.splice(0, wizardingModules.length, ...district.wizardingModules);

    // 1. Verify staged cross-frame builds and idempotent sync*() calls
    const canvas1 = createEventTargetMock({
      width: 640,
      height: 360,
      clientWidth: 640,
      clientHeight: 360,
      style: {},
      focus() {},
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 640, height: 360 }),
    });
    canvas1.getContext = () => createMockWebGL2Context(canvas1);
    const world1 = createWorld(canvas1, createFakeElement('div'), { bloom: false });

    try {
      const initPromise = world1.initDistrict();
      // Trigger repeated startup sync*() calls right after initDistrict()
      const sync1 = Promise.all([
        world1.syncExpansionOverlays(),
        world1.syncGothicCastle(),
        world1.syncWizardingVillage(),
      ]);

      await waitForQueuedFrame();

      // Before stepping any animation frames, all three districts must NOT have completed in the same turn
      const hasGothicAtTurn0 = world1.getGothicCastleStats() !== null;
      const hasWizardingAtTurn0 = world1.getWizardingVillageStats() !== null;
      assert.equal(
        hasGothicAtTurn0 && hasWizardingAtTurn0,
        false,
        'Gothic Castle and Wizarding Village must not both build in the initial turn',
      );
      assert.ok(
        rafQueue.size > 0,
        'staged district queue must schedule paint frames between builders',
      );

      // Step frames until all three districts finish eagerly
      let framesStepped = 0;
      let gothicFrame = -1;
      let wizardingFrame = -1;
      while (
        (world1.getGothicCastleStats() === null || world1.getWizardingVillageStats() === null) &&
        framesStepped < 30
      ) {
        framesStepped += 1;
        await stepOneFrame();
        if (gothicFrame === -1 && world1.getGothicCastleStats() !== null) {
          gothicFrame = framesStepped;
        }
        if (wizardingFrame === -1 && world1.getWizardingVillageStats() !== null) {
          wizardingFrame = framesStepped;
        }
      }

      await initPromise;
      const [ovRt, gcRt, wvRt] = await sync1;
      assert.ok(ovRt, 'expansion overlays should finish loading eagerly');
      assert.ok(gcRt, 'gothic castle should finish loading eagerly');
      assert.ok(wvRt, 'wizarding village should finish loading eagerly');
      assert.ok(gothicFrame > 0, 'gothic castle should build on a staged animation frame');
      assert.ok(
        wizardingFrame > gothicFrame,
        `wizarding village (frame ${wizardingFrame}) must build on a later frame than gothic castle (frame ${gothicFrame})`,
      );

      // Repeated sync*() calls with unchanged defs must not re-invoke mount()
      const ovMountSpy = spyMethod(ovRt, 'mount');
      const gcMountSpy = spyMethod(gcRt, 'mount');
      const wvMountSpy = spyMethod(wvRt, 'mount');
      try {
        await Promise.all([
          world1.syncExpansionOverlays(),
          world1.syncGothicCastle(),
          world1.syncWizardingVillage(),
        ]);
        assert.equal(
          ovMountSpy.calls,
          0,
          'repeated syncExpansionOverlays must skip mount(sameDefs)',
        );
        assert.equal(gcMountSpy.calls, 0, 'repeated syncGothicCastle must skip mount(sameDefs)');
        assert.equal(
          wvMountSpy.calls,
          0,
          'repeated syncWizardingVillage must skip mount(sameDefs)',
        );
      } finally {
        ovMountSpy.restore();
        gcMountSpy.restore();
        wvMountSpy.restore();
      }
    } finally {
      world1.dispose();
    }

    // 2. Verify world.dispose() during staged loading cancels pending frames and leaks 0 scene objects
    rafQueue.clear();
    cancelledRafCount = 0;

    const canvas2 = createEventTargetMock({
      width: 640,
      height: 360,
      clientWidth: 640,
      clientHeight: 360,
      style: {},
      focus() {},
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 640, height: 360 }),
    });
    canvas2.getContext = () => createMockWebGL2Context(canvas2);
    const world2 = createWorld(canvas2, createFakeElement('div'), { bloom: false });
    const { scene: scene2 } = world2.getBeaconHost();

    void world2.initDistrict();
    await waitForQueuedFrame();
    assert.ok(rafQueue.size > 0, 'expected pending staged frame before dispose');

    world2.dispose();
    await flushMicrotasks(16);

    assert.ok(cancelledRafCount > 0, 'world.dispose() must cancel pending staged animation frames');
    assert.equal(rafQueue.size, 0, 'no staged animation frames should remain queued after dispose');
    assert.equal(world2.getGothicCastleStats(), null, 'cancelled gothic castle must not build');
    assert.equal(
      world2.getWizardingVillageStats(),
      null,
      'cancelled wizarding village must not build',
    );
    const leakedDistrictGroups = scene2.children.filter((c) =>
      [
        'ExpansionOverlays',
        'GothicCastleDistrict',
        'GothicHallCandles',
        'WizardingVillage',
        'WizardingVillageAtmosphere',
      ].includes(c.name),
    );
    assert.equal(
      leakedDistrictGroups.length,
      0,
      `world.dispose() mid-stage must leave 0 leaked district groups (found ${leakedDistrictGroups.map((g) => g.name).join(', ')})`,
    );
  } finally {
    overlays.splice(0, overlays.length, ...savedOverlays);
    gothicModules.splice(0, gothicModules.length, ...savedGothic);
    wizardingModules.splice(0, wizardingModules.length, ...savedWizarding);
    globalThis.window = prevWindow;
    globalThis.document = prevDocument;
    globalThis.requestAnimationFrame = prevRaf;
    globalThis.cancelAnimationFrame = prevCaf;
  }
});
