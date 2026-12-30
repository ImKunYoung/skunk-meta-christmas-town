import assert from 'node:assert/strict';
import { readFileSync, statSync } from 'node:fs';
import test from 'node:test';
import * as THREE from 'three';

import { disposeBatchedCity, optimizeInstancingAsync } from '../src/city-batching.js';
import {
  applyPbrMacroVariationShader,
  applyPbrWorldSpaceShader,
  CITY_PBR_SETS,
  clampTextureAnisotropy,
  configurePbrTexture,
  createCityPbrManager,
  resolveMaterialPbrSet,
} from '../src/city-pbr.js';
import { isSoftwareWebglRenderer } from '../src/diagnostics.js';
import { getGraphicsPreset } from '../src/graphics.js';
import { preloadCity } from '../src/world.js';

const rootDir = new URL('../', import.meta.url);

test('public/assets/textures contains valid WebP PBR texture sets within compact transfer budget', () => {
  let totalBytes = 0;
  const setNames = Object.keys(CITY_PBR_SETS);
  assert.ok(setNames.length >= 6, `expected at least 6 PBR texture sets, got ${setNames.length}`);

  for (const setName of setNames) {
    for (const channel of ['albedo', 'normal', 'orm']) {
      const relPath = `assets/textures/${setName}/${channel}.webp`;
      const fileUrl = new URL(`public/${relPath}`, rootDir);
      const stat = statSync(fileUrl);
      assert.ok(stat.size > 100, `expected non-empty WebP texture for ${setName}/${channel}`);
      totalBytes += stat.size;

      const header = readFileSync(fileUrl).subarray(0, 12);
      assert.equal(
        header.subarray(0, 4).toString('ascii'),
        'RIFF',
        `${relPath} must start with RIFF container header`,
      );
      assert.equal(
        header.subarray(8, 12).toString('ascii'),
        'WEBP',
        `${relPath} must be a valid WebP image`,
      );
    }
  }

  assert.ok(
    totalBytes < 250_000,
    `expected combined shared PBR WebP texture sets < 250 KB, got ${totalBytes} B`,
  );
});

test('configurePbrTexture sets sRGB vs NoColorSpace, trilinear mipmaps, repeat wrapping, and preset-clamped anisotropy', () => {
  const cap4Renderer = { capabilities: { getMaxAnisotropy: () => 4 } };
  const cap16Renderer = { capabilities: { getMaxAnisotropy: () => 16 } };
  const cap2Renderer = { capabilities: { getMaxAnisotropy: () => 2 } };

  const albedo = configurePbrTexture(new THREE.Texture(), {
    colorSpace: THREE.SRGBColorSpace,
    anisotropy: clampTextureAnisotropy(8, cap4Renderer),
  });
  assert.equal(albedo.colorSpace, THREE.SRGBColorSpace);
  assert.equal(albedo.wrapS, THREE.RepeatWrapping);
  assert.equal(albedo.wrapT, THREE.RepeatWrapping);
  assert.equal(albedo.generateMipmaps, true);
  assert.equal(albedo.minFilter, THREE.LinearMipmapLinearFilter);
  assert.equal(albedo.magFilter, THREE.LinearFilter);
  assert.equal(albedo.anisotropy, 4);

  const normal = configurePbrTexture(new THREE.Texture(), {
    colorSpace: THREE.NoColorSpace,
    anisotropy: clampTextureAnisotropy(8, cap16Renderer),
  });
  assert.equal(normal.colorSpace, THREE.NoColorSpace);
  assert.equal(normal.anisotropy, 8);

  assert.equal(clampTextureAnisotropy(getGraphicsPreset('low').anisotropy, cap16Renderer), 2);
  assert.equal(clampTextureAnisotropy(getGraphicsPreset('medium').anisotropy, cap16Renderer), 4);
  assert.equal(clampTextureAnisotropy(getGraphicsPreset('high').anisotropy, cap16Renderer), 8);
  assert.equal(clampTextureAnisotropy(getGraphicsPreset('high').anisotropy, cap2Renderer), 2);
});

test('createCityPbrManager applies shared PBR texture sets, updates anisotropy across presets, and disposes textures', async () => {
  const loadedUrls = [];
  const createdTextures = [];
  const manager = createCityPbrManager({
    renderer: { capabilities: { getMaxAnisotropy: () => 8 } },
    maxAnisotropy: 4,
    loadTexture(url) {
      loadedUrls.push(url);
      const tex = new THREE.Texture();
      createdTextures.push(tex);
      return tex;
    },
  });

  const scene = new THREE.Group();
  const geo = new THREE.BoxGeometry(2, 2, 2);
  const stoneMat = new THREE.MeshStandardMaterial({
    name: 'Coco | VCol_PBR_Front_r80_m100',
    roughness: 0.8,
    metalness: 0,
  });
  stoneMat.userData = { pbrSet: 'masonry' };
  const metalMat = new THREE.MeshStandardMaterial({
    name: 'Coco | bronze',
    roughness: 0.52,
    metalness: 0.8,
  });
  const emissiveMat = new THREE.MeshStandardMaterial({
    name: 'Coco | neon-gold',
    emissive: new THREE.Color(0xffaa00),
    emissiveIntensity: 2,
  });

  assert.equal(resolveMaterialPbrSet(stoneMat), 'masonry');
  assert.equal(resolveMaterialPbrSet(metalMat), 'metal');
  assert.equal(resolveMaterialPbrSet(emissiveMat), null);

  scene.add(
    new THREE.Mesh(geo, stoneMat),
    new THREE.Mesh(geo, metalMat),
    new THREE.Mesh(geo, emissiveMat),
  );

  const stats = await manager.applyToScene(scene);
  assert.equal(stats.materialsBound, 2);
  assert.equal(stats.setsLoaded, 2);
  assert.equal(loadedUrls.length, 6);

  assert.equal(stoneMat.map.colorSpace, THREE.SRGBColorSpace);
  assert.equal(stoneMat.normalMap.colorSpace, THREE.NoColorSpace);
  assert.equal(stoneMat.roughnessMap.colorSpace, THREE.NoColorSpace);
  assert.equal(stoneMat.aoMap, stoneMat.roughnessMap);
  assert.equal(stoneMat.aoMap.channel, 0);
  assert.equal(stoneMat.metalnessMap, null);
  assert.equal(stoneMat.map.anisotropy, 4);
  assert.equal(stoneMat.userData.pbrMacroShaderApplied, true);

  assert.equal(metalMat.metalnessMap, metalMat.roughnessMap);
  assert.equal(emissiveMat.map, null);

  manager.setMaxAnisotropy(1);
  assert.equal(stoneMat.map.anisotropy, 1);
  assert.equal(metalMat.normalMap.anisotropy, 1);

  manager.setMaxAnisotropy(8);
  assert.equal(stoneMat.map.anisotropy, 8);

  let disposedCount = 0;
  for (const tex of createdTextures) {
    const origDispose = tex.dispose.bind(tex);
    tex.dispose = () => {
      disposedCount += 1;
      origDispose();
    };
  }
  manager.dispose();
  assert.equal(disposedCount, 6, 'expected all 6 loaded PBR textures to be disposed');
});

test('applyPbrMacroVariationShader injects world-space box-projected UVs, analytic tangent basis, and macro modulation', () => {
  const mat = new THREE.MeshStandardMaterial({ name: 'macro-test' });
  applyPbrMacroVariationShader(mat);
  assert.equal(mat.userData.pbrWorldSpaceShaderApplied, true);
  assert.equal(mat.userData.pbrMacroShaderApplied, true);
  assert.match(mat.customProgramCacheKey(), /city-pbr-macro/);

  const shader = {
    vertexShader: THREE.ShaderLib.standard.vertexShader,
    fragmentShader: THREE.ShaderLib.standard.fragmentShader,
  };
  mat.onBeforeCompile(shader, null);
  assert.match(shader.vertexShader, /varying vec3 vCocoWorldPos;/);
  assert.match(shader.vertexShader, /batchingMatrix \* cocoWorldPos/);
  assert.match(shader.vertexShader, /vCocoWorldPos = cocoWorldPos\.xyz;/);
  assert.match(shader.fragmentShader, /varying vec3 vCocoWorldPos;/);
  assert.match(shader.fragmentShader, /cocoWorldUv/);
  assert.match(shader.fragmentShader, /texture2D\( map, cocoWorldUv \)/);
  assert.match(shader.fragmentShader, /texture2D\( roughnessMap, cocoWorldUv \)/);
  assert.match(shader.fragmentShader, /texture2D\( metalnessMap, cocoWorldUv \)/);
  assert.match(shader.fragmentShader, /texture2D\( normalMap, cocoWorldUv \)/);
  assert.match(shader.fragmentShader, /texture2D\( aoMap, cocoWorldUv \)/);
  assert.match(shader.fragmentShader, /mat3\( cocoViewT, cocoViewB, normal \) \* mapN/);
  assert.match(shader.fragmentShader, /cocoMacroMod/);
});

test('preloadCity().dispose() disposes both DRACOLoader and KTX2Loader workers and disposeBatchedCity cleans up GPU buffers', async () => {
  const origFetch = globalThis.fetch;
  globalThis.fetch = () => new Promise(() => {});
  let preloaded;
  try {
    preloaded = preloadCity();
    let dracoDisposed = 0;
    let ktx2Disposed = 0;
    const origDracoDispose = preloaded.draco.dispose.bind(preloaded.draco);
    const origKtx2Dispose = preloaded.ktx2.dispose.bind(preloaded.ktx2);
    preloaded.draco.dispose = () => {
      dracoDisposed += 1;
      return origDracoDispose();
    };
    preloaded.ktx2.dispose = () => {
      ktx2Disposed += 1;
      return origKtx2Dispose();
    };
    preloaded.dispose();
    assert.ok(dracoDisposed >= 1, 'expected DRACOLoader.dispose() to be invoked');
    assert.ok(ktx2Disposed >= 1, 'expected KTX2Loader.dispose() to be invoked');
  } finally {
    globalThis.fetch = origFetch;
  }

  const root = new THREE.Group();
  const box = new THREE.BoxGeometry(1, 1, 1);
  const mA = new THREE.MeshStandardMaterial({ color: 0xff0000, roughness: 0.8, metalness: 0 });
  const mB = new THREE.MeshStandardMaterial({ color: 0x00ff00, roughness: 0.8, metalness: 0 });
  root.add(new THREE.Mesh(box, mA), new THREE.Mesh(box, mB));
  await optimizeInstancingAsync(root, { frameBudgetMs: 12, yieldFrame: () => Promise.resolve() });

  let batchDisposed = 0;
  let matDisposed = 0;
  root.traverse((obj) => {
    if (obj.isBatchedMesh) {
      const origB = obj.dispose.bind(obj);
      obj.dispose = () => {
        batchDisposed += 1;
        origB();
      };
      const origM = obj.material.dispose.bind(obj.material);
      obj.material.dispose = () => {
        matDisposed += 1;
        origM();
      };
    }
  });
  disposeBatchedCity(root);
  assert.equal(batchDisposed, 1, 'expected BatchedMesh.dispose() to be called');
  assert.equal(matDisposed, 1, 'expected merged batch material.dispose() to be called');
});

test('isSoftwareWebglRenderer detects software rasterizers without matching hardware GPUs', () => {
  assert.equal(
    isSoftwareWebglRenderer({
      renderer:
        'ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) (0x0000C0DE)), SwiftShader driver)',
    }),
    true,
  );
  assert.equal(isSoftwareWebglRenderer('llvmpipe (LLVM 15.0.7, 256 bits)'), true);
  assert.equal(isSoftwareWebglRenderer({ renderer: 'Microsoft Basic Render Driver' }), true);
  assert.equal(isSoftwareWebglRenderer({ renderer: 'Apple M3 Pro' }), false);
  assert.equal(isSoftwareWebglRenderer({ renderer: 'ANGLE (NVIDIA, GeForce RTX 4080)' }), false);
  assert.equal(isSoftwareWebglRenderer({ renderer: 'unknown' }), false);
  assert.equal(isSoftwareWebglRenderer(null), false);
});

test('createCityPbrManager softwareRenderer mode loads albedo-only with 1x anisotropy and tolerates load failures', async () => {
  const loadedUrls = [];
  const manager = createCityPbrManager({
    renderer: { capabilities: { getMaxAnisotropy: () => 16 } },
    maxAnisotropy: 8,
    softwareRenderer: true,
    loadTexture(url) {
      loadedUrls.push(url);
      return new THREE.Texture();
    },
  });

  const scene = new THREE.Group();
  const geo = new THREE.BoxGeometry(1, 1, 1);
  const stoneMat = new THREE.MeshStandardMaterial({
    name: 'Coco | VCol_PBR_Front_r80_m100',
    roughness: 0.8,
    metalness: 0,
  });
  stoneMat.userData = { pbrSet: 'masonry' };
  scene.add(new THREE.Mesh(geo, stoneMat));

  const stats = await manager.applyToScene(scene);
  assert.equal(stats.setsLoaded, 1);
  assert.equal(stats.materialsBound, 1);
  assert.deepEqual(loadedUrls, ['/assets/textures/masonry/albedo.webp']);
  assert.equal(stoneMat.map.colorSpace, THREE.SRGBColorSpace);
  assert.equal(stoneMat.map.anisotropy, 1);
  assert.equal(stoneMat.normalMap, null);
  assert.equal(stoneMat.roughnessMap, null);
  assert.equal(stoneMat.aoMap, null);
  assert.equal(stoneMat.metalnessMap, null);
  assert.equal(stoneMat.userData.pbrWorldSpaceShaderApplied, true);
  assert.equal(stoneMat.userData.pbrMacroShaderApplied, undefined);
  assert.match(stoneMat.customProgramCacheKey(), /city-pbr-world-uv/);
  const swShader = {
    vertexShader: THREE.ShaderLib.standard.vertexShader,
    fragmentShader: THREE.ShaderLib.standard.fragmentShader,
  };
  stoneMat.onBeforeCompile(swShader, null);
  assert.match(swShader.vertexShader, /vCocoWorldPos = cocoWorldPos\.xyz;/);
  assert.match(swShader.fragmentShader, /texture2D\( map, cocoWorldUv \)/);
  assert.doesNotMatch(swShader.fragmentShader, /cocoMacroMod/);

  // Verify static batch merging preserves world-space PBR shader in softwareRenderer mode.
  const stoneMat2 = new THREE.MeshStandardMaterial({
    name: 'Coco | VCol_PBR_Front_r80_m0',
    color: 0xccbb99,
    roughness: 0.8,
    metalness: 0,
  });
  stoneMat2.userData = { pbrSet: 'masonry' };
  const batchRoot = new THREE.Group();
  batchRoot.add(new THREE.Mesh(geo, stoneMat), new THREE.Mesh(geo, stoneMat2));
  await manager.applyToScene(batchRoot);
  await optimizeInstancingAsync(batchRoot, {
    frameBudgetMs: 12,
    yieldFrame: () => Promise.resolve(),
  });
  const batches = [];
  batchRoot.traverse((obj) => {
    if (obj.isBatchedMesh) batches.push(obj);
  });
  assert.equal(batches.length, 1, 'expected softwareRenderer PBR materials to merge into 1 batch');
  assert.equal(batches[0].material.userData.pbrWorldSpaceShaderApplied, true);
  assert.equal(batches[0].material.userData.pbrMacroShaderApplied, undefined);
  assert.match(batches[0].material.customProgramCacheKey(), /city-pbr-world-uv/);
  disposeBatchedCity(batchRoot);

  assert.equal(manager.setMaxAnisotropy(8), 1);
  assert.equal(stoneMat.map.anisotropy, 1);
  manager.dispose();

  const directSwMat = new THREE.MeshStandardMaterial({ name: 'direct-world-uv' });
  applyPbrWorldSpaceShader(directSwMat, { macroVariation: false });
  assert.equal(directSwMat.userData.pbrWorldSpaceShaderApplied, true);
  assert.equal(directSwMat.userData.pbrMacroShaderApplied, undefined);
  directSwMat.dispose();

  const failingManager = createCityPbrManager({
    loadTexture: () => Promise.reject(new Error('network error')),
  });
  const failScene = new THREE.Group();
  const failMat = new THREE.MeshStandardMaterial({ name: 'Coco | bronze' });
  failScene.add(new THREE.Mesh(geo, failMat));
  const failStats = await failingManager.applyToScene(failScene);
  assert.deepEqual(failStats, { setsLoaded: 0, materialsBound: 0 });
  assert.equal(failMat.map, null);
  failingManager.dispose();
});
