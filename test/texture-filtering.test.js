import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import * as THREE from 'three';
import { GRAPHICS_PRESETS, resolveGraphicsSettings } from '../src/graphics.js';
import {
  applyMaterialTextureFiltering,
  applyObjectTextureFiltering,
  applySurfaceTextureFiltering,
  clampAnisotropy,
  getRendererMaxAnisotropy,
  SURFACE_TEXTURE_SLOTS,
} from '../src/texture-filtering.js';
import { createLazyPresentationScreens, firmament } from '../src/world.js';

function createFakeScreenCanvas() {
  const scaleCalls = [];
  const drawCalls = [];
  const ctx = {
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 0,
    font: '',
    scale(x, y) {
      scaleCalls.push([x, y]);
    },
    createLinearGradient() {
      return { addColorStop() {} };
    },
    fillRect(...args) {
      drawCalls.push(['fillRect', ...args]);
    },
    strokeRect(...args) {
      drawCalls.push(['strokeRect', ...args]);
    },
    measureText(text) {
      return { width: String(text).length * 8 };
    },
    fillText(text, ...rest) {
      drawCalls.push(['fillText', String(text), ...rest]);
    },
    drawImage(...args) {
      drawCalls.push(['drawImage', ...args]);
    },
  };
  return {
    width: 0,
    height: 0,
    scaleCalls,
    drawCalls,
    getContext(kind) {
      assert.equal(kind, '2d');
      return ctx;
    },
  };
}

test('getRendererMaxAnisotropy and clampAnisotropy guard hardware capabilities and missing renderers', () => {
  assert.equal(getRendererMaxAnisotropy(null), 1);
  assert.equal(getRendererMaxAnisotropy({}), 1);
  assert.equal(getRendererMaxAnisotropy({ capabilities: {} }), 1);
  assert.equal(
    getRendererMaxAnisotropy({
      capabilities: {
        getMaxAnisotropy() {
          throw new Error('headless context lost');
        },
      },
    }),
    1,
  );
  assert.equal(
    getRendererMaxAnisotropy({
      capabilities: { getMaxAnisotropy: () => 0 },
    }),
    1,
  );
  assert.equal(
    getRendererMaxAnisotropy({
      capabilities: { getMaxAnisotropy: () => Number.NaN },
    }),
    1,
  );
  assert.equal(
    getRendererMaxAnisotropy({
      capabilities: { getMaxAnisotropy: () => 16 },
    }),
    16,
  );

  assert.equal(clampAnisotropy(GRAPHICS_PRESETS.low.anisotropy, 16), 2);
  assert.equal(clampAnisotropy(GRAPHICS_PRESETS.medium.anisotropy, 16), 4);
  assert.equal(clampAnisotropy(GRAPHICS_PRESETS.high.anisotropy, 16), 8);
  assert.equal(clampAnisotropy(GRAPHICS_PRESETS.high.anisotropy, 4), 4);
  assert.equal(clampAnisotropy(GRAPHICS_PRESETS.medium.anisotropy, 1), 1);
  assert.equal(clampAnisotropy(0, 8), 1);
  assert.equal(clampAnisotropy(-4, 8), 1);
  assert.equal(clampAnisotropy(Number.NaN, 8), 1);
  assert.equal(clampAnisotropy(8, Number.NaN), 1);
});

test('applySurfaceTextureFiltering enables trilinear mipmaps and marks needsUpdate only when values change', () => {
  const tex = new THREE.Texture();
  tex.generateMipmaps = false;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.NearestFilter;
  tex.anisotropy = 1;
  const initialVersion = tex.version;

  assert.equal(applySurfaceTextureFiltering(tex, 8, 4), true);
  assert.equal(tex.generateMipmaps, true);
  assert.equal(tex.minFilter, THREE.LinearMipmapLinearFilter);
  assert.equal(tex.magFilter, THREE.LinearFilter);
  assert.equal(tex.anisotropy, 4);
  assert.equal(tex.version, initialVersion + 1);

  // Calling again with identical effective settings must not trigger redundant GPU upload
  assert.equal(applySurfaceTextureFiltering(tex, 8, 4), false);
  assert.equal(tex.version, initialVersion + 1);

  // Lowering anisotropy to 2 updates texture and marks needsUpdate once
  assert.equal(applySurfaceTextureFiltering(tex, 2, 4), true);
  assert.equal(tex.anisotropy, 2);
  assert.equal(tex.version, initialVersion + 2);

  // Safe no-op on null/undefined
  assert.equal(applySurfaceTextureFiltering(null, 4), false);
});

test('applyMaterialTextureFiltering and applyObjectTextureFiltering traverse all PBR slots, material arrays, and Object3D hierarchies with deduplication', () => {
  assert.deepEqual(SURFACE_TEXTURE_SLOTS, [
    'map',
    'normalMap',
    'roughnessMap',
    'metalnessMap',
    'aoMap',
    'emissiveMap',
    'bumpMap',
    'alphaMap',
  ]);

  const sharedMap = new THREE.Texture();
  const slotTextures = {};
  for (const slot of SURFACE_TEXTURE_SLOTS) {
    slotTextures[slot] = slot === 'map' ? sharedMap : new THREE.Texture();
    slotTextures[slot].generateMipmaps = false;
    slotTextures[slot].minFilter = THREE.LinearFilter;
    slotTextures[slot].anisotropy = 1;
  }

  const pbrMat = new THREE.MeshStandardMaterial(slotTextures);
  const sharedMat = new THREE.MeshBasicMaterial({ map: sharedMap });
  const extraTex = new THREE.Texture();
  extraTex.generateMipmaps = false;
  extraTex.minFilter = THREE.LinearFilter;
  const arrayMat = new THREE.MeshStandardMaterial({ roughnessMap: extraTex });

  const root = new THREE.Group();
  const childA = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), pbrMat);
  const childB = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), [sharedMat, arrayMat]);
  root.add(childA, childB);

  const updatedFirst = applyObjectTextureFiltering(root, 8, 16);
  assert.equal(updatedFirst, SURFACE_TEXTURE_SLOTS.length + 1);

  for (const slot of SURFACE_TEXTURE_SLOTS) {
    const tex = slotTextures[slot];
    assert.equal(tex.generateMipmaps, true, `${slot} generateMipmaps`);
    assert.equal(tex.minFilter, THREE.LinearMipmapLinearFilter, `${slot} minFilter`);
    assert.equal(tex.magFilter, THREE.LinearFilter, `${slot} magFilter`);
    assert.equal(tex.anisotropy, 8, `${slot} anisotropy`);
  }
  assert.equal(extraTex.anisotropy, 8);
  assert.equal(extraTex.minFilter, THREE.LinearMipmapLinearFilter);

  // Shared map was deduplicated across pbrMat and sharedMat (only incremented once)
  const sharedVersion = sharedMap.version;
  assert.equal(applyObjectTextureFiltering(root, 8, 16), 0);
  assert.equal(sharedMap.version, sharedVersion);

  // Live quality switch to low updates all textures once each
  const updatedLow = applyObjectTextureFiltering(
    root,
    resolveGraphicsSettings({ preset: 'low' }).anisotropy,
    16,
  );
  assert.equal(updatedLow, SURFACE_TEXTURE_SLOTS.length + 1);
  assert.equal(sharedMap.anisotropy, 2);
  assert.equal(extraTex.anisotropy, 2);
  assert.equal(sharedMap.version, sharedVersion + 1);

  // Single material helper works directly too
  const singleTex = new THREE.Texture();
  singleTex.minFilter = THREE.LinearFilter;
  const singleMat = new THREE.MeshBasicMaterial({ map: singleTex });
  assert.equal(applyMaterialTextureFiltering(singleMat, 4, 4), 1);
  assert.equal(singleTex.anisotropy, 4);
});

test('createPresentationScreens uses 1536x708 aspect-matched canvas without ctx.scale, trilinear filtering, and live setAnisotropy', async () => {
  const prevDoc = globalThis.document;
  const canvases = [];
  globalThis.document = {
    createElement(tag) {
      assert.equal(tag, 'canvas');
      const canvas = createFakeScreenCanvas();
      canvases.push(canvas);
      return canvas;
    },
  };

  try {
    const { createPresentationScreens } = await import('../src/presentation-screens.js');
    const scene = new THREE.Scene();
    let currentAnisotropy = 8;
    const screens = createPresentationScreens(scene, undefined, {
      getAnisotropy: () => currentAnisotropy,
    });

    assert.equal(canvases.length, 2);
    for (const canvas of canvases) {
      assert.equal(canvas.width, 1536);
      assert.equal(canvas.height, 708);
      assert.deepEqual(canvas.scaleCalls, []);
      assert.ok(
        canvas.drawCalls.some((c) => c[0] === 'fillRect' && c[3] === 1536 && c[4] === 708),
        'expected native 1536x708 slide coordinates',
      );
    }

    for (const mesh of scene.children) {
      const tex = mesh.material.map;
      assert.equal(tex.generateMipmaps, true);
      assert.equal(tex.minFilter, THREE.LinearMipmapLinearFilter);
      assert.equal(tex.magFilter, THREE.LinearFilter);
      assert.equal(tex.anisotropy, 8);
    }

    const prevVersions = scene.children.map((m) => m.material.map.version);
    // Setting the same anisotropy does not mark textures dirty
    assert.equal(screens.setAnisotropy(8), 0);
    assert.deepEqual(
      scene.children.map((m) => m.material.map.version),
      prevVersions,
    );

    // Switching to low preset updates both screen textures live
    assert.equal(screens.setAnisotropy(2), 2);
    for (let i = 0; i < scene.children.length; i++) {
      const tex = scene.children[i].material.map;
      assert.equal(tex.anisotropy, 2);
      assert.equal(tex.version, prevVersions[i] + 1);
    }

    // Switching back to high via getter works when called without arguments
    currentAnisotropy = 8;
    assert.equal(screens.setAnisotropy(), 2);
    for (const mesh of scene.children) {
      assert.equal(mesh.material.map.anisotropy, 8);
    }
  } finally {
    globalThis.document = prevDoc;
  }
});

test('createLazyPresentationScreens buffers setAnisotropy before hydration without eager loading and applies active tier on mount', async () => {
  const { createPresentationScreens } = await import('../src/presentation-screens.js');
  const prevDoc = globalThis.document;
  globalThis.document = {
    createElement() {
      return createFakeScreenCanvas();
    },
  };

  try {
    const scene = new THREE.Scene();
    let loadCalls = 0;
    let activeTier = 8;
    const screens = createLazyPresentationScreens(scene, {
      getAnisotropy: () => activeTier,
      loadModule: async () => {
        loadCalls += 1;
        return { createPresentationScreens };
      },
    });

    // Quality change before hydration must not trigger eager chunk load
    activeTier = 2;
    screens.setAnisotropy(2);
    assert.equal(loadCalls, 0);

    await screens.ensure();
    assert.equal(loadCalls, 1);
    assert.equal(scene.children.length, 2);
    for (const mesh of scene.children) {
      assert.equal(mesh.material.map.anisotropy, 2);
      assert.equal(mesh.material.map.minFilter, THREE.LinearMipmapLinearFilter);
      assert.equal(mesh.material.map.magFilter, THREE.LinearFilter);
      assert.equal(mesh.material.map.generateMipmaps, true);
    }

    // Live quality update after hydration forwards immediately
    activeTier = 8;
    assert.equal(screens.setAnisotropy(8), 2);
    for (const mesh of scene.children) {
      assert.equal(mesh.material.map.anisotropy, 8);
    }
  } finally {
    globalThis.document = prevDoc;
  }
});

test('world.js wires hardware anisotropy clamping, city load filtering before compile, live quality switching, and preserves sky noise LUT', () => {
  const worldSource = readFileSync(new URL('../src/world.js', import.meta.url), 'utf8');
  const createWorldStart = worldSource.indexOf('export function createWorld(');
  assert.ok(createWorldStart !== -1, 'expected createWorld in src/world.js');
  const createWorldBody = worldSource.slice(createWorldStart);

  assert.match(
    createWorldBody,
    /const maxAnisotropy = getRendererMaxAnisotropy\(renderer\);/,
    'createWorld must query hardware max anisotropy safely',
  );
  assert.match(
    createWorldBody,
    /anisotropy:\s*effectiveAnisotropy,/,
    'canvas.__renderInfo() must expose active effective anisotropy',
  );
  assert.match(
    createWorldBody,
    /createLazyPresentationScreens\(uiScene,\s*\{[\s\S]*?getAnisotropy:\s*\(\)\s*=>\s*effectiveAnisotropy/,
    'createWorld must pass effective anisotropy getter into createLazyPresentationScreens',
  );
  assert.match(
    createWorldBody,
    /const mountAlebrijes =[\s\S]*?createAlebrijesFlock\([\s\S]*?anisotropy:\s*effectiveAnisotropy[\s\S]*?maxAnisotropy:\s*effectiveMaxAnisotropy/,
    'mountAlebrijes must pass effectiveAnisotropy and effectiveMaxAnisotropy when creating the flock',
  );
  assert.match(
    createWorldBody,
    /function applyTextureFiltering\(\)\s*\{[\s\S]*?alebrijes\?\.setAnisotropy\?\.\(effectiveAnisotropy,\s*effectiveMaxAnisotropy\);/,
    'applyTextureFiltering must update alebrije texture anisotropy live',
  );

  const loadIdx = createWorldBody.indexOf('async load(');
  const filterIdx = createWorldBody.indexOf('applyObjectTextureFiltering(city,', loadIdx);
  const compileIdx = createWorldBody.indexOf('renderer.compile(scene, camera);', loadIdx);
  assert.ok(filterIdx > loadIdx, 'load() must apply texture filtering to loaded city');
  assert.ok(
    filterIdx < compileIdx,
    'load() must apply texture filtering before renderer.compile(scene, camera)',
  );

  const setQualityMatch = createWorldBody.match(
    /setGraphicsQuality\(next = \{\}\)\s*\{[\s\S]*?\n {4}\},/,
  );
  assert.ok(setQualityMatch, 'expected setGraphicsQuality() in createWorld');
  assert.match(
    setQualityMatch[0],
    /applyTextureFiltering\(\);/,
    'setGraphicsQuality() must recompute and apply texture filtering live',
  );

  // Sky noise LUT must preserve LinearFilter and generateMipmaps = false
  const sky = firmament();
  const lut = sky.material.uniforms.noiseLut.value;
  assert.equal(lut.generateMipmaps, false);
  assert.equal(lut.minFilter, THREE.LinearFilter);
  assert.equal(lut.magFilter, THREE.LinearFilter);
  assert.equal(lut.anisotropy, 1);
});
