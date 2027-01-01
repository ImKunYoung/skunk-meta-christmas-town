import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import test from 'node:test';
import * as THREE from 'three';

import { optimizeInstancingAsync } from '../src/city-batching.js';
import {
  applyPbrMacroVariationShader,
  applyPbrWorldSpaceShader,
  CITY_PBR_SETS,
  CITY_PBR_TEXTURE_SIZE,
  clampTextureAnisotropy,
  clearCityPbrBufferCache,
  configurePbrTexture,
  createCityPbrManager,
  resolveMaterialPbrSet,
  synthesizeCityPbrSet,
  synthesizeCityPbrSetAsync,
} from '../src/city-pbr.js';
import { isSoftwareWebglRenderer } from '../src/diagnostics.js';
import { getGraphicsPreset } from '../src/graphics.js';
import { preloadCity } from '../src/world.js';
import { reconstructCiudadScene } from './helpers/ciudad-scene.js';

const rootDir = new URL('../', import.meta.url);

test('public/assets/textures is removed and src/city-pbr.js synthesizes procedural DataTextures without TextureLoader', () => {
  assert.equal(
    existsSync(new URL('public/assets/textures', rootDir)),
    false,
    'public/assets/textures must not exist now that city PBR maps are synthesized at runtime',
  );
  const source = readFileSync(new URL('src/city-pbr.js', rootDir), 'utf8');
  assert.doesNotMatch(
    source,
    /TextureLoader/,
    'src/city-pbr.js must not use THREE.TextureLoader for network fetches',
  );
  assert.doesNotMatch(
    source,
    /\.webp/,
    'src/city-pbr.js must not reference static .webp texture files',
  );
  assert.ok(
    Object.keys(CITY_PBR_SETS).length >= 6,
    `expected at least 6 PBR texture sets, got ${Object.keys(CITY_PBR_SETS).length}`,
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

test('createCityPbrManager applies shared procedural DataTexture sets, updates anisotropy across presets, and disposes textures', async () => {
  const manager = createCityPbrManager({
    renderer: { capabilities: { getMaxAnisotropy: () => 8 } },
    maxAnisotropy: 4,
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

  const loadedTextures = manager.getLoadedTextures();
  assert.equal(loadedTextures.length, 6);
  for (const tex of loadedTextures) {
    assert.ok(tex.isDataTexture, `expected ${tex.name} to be a runtime THREE.DataTexture`);
  }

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
  for (const tex of loadedTextures) {
    const origDispose = tex.dispose.bind(tex);
    tex.dispose = () => {
      disposedCount += 1;
      origDispose();
    };
  }
  manager.dispose();
  assert.equal(disposedCount, 6, 'expected all 6 synthesized PBR DataTextures to be disposed');
  assert.equal(manager.getLoadedTextures().length, 0);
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

test('preloadCity().dispose() disposes DRACOLoader workers and omits unused KTX2Loader', async () => {
  const origFetch = globalThis.fetch;
  globalThis.fetch = () => new Promise(() => {});
  let preloaded;
  try {
    preloaded = preloadCity();
    assert.equal('ktx2' in preloaded, false, 'preloadCity() must not expose an unused ktx2 loader');
    let dracoDisposed = 0;
    const origDracoDispose = preloaded.draco.dispose.bind(preloaded.draco);
    preloaded.draco.dispose = () => {
      dracoDisposed += 1;
      return origDracoDispose();
    };
    preloaded.dispose();
    assert.ok(dracoDisposed >= 1, 'expected DRACOLoader.dispose() to be invoked');
  } finally {
    globalThis.fetch = origFetch;
  }

  const root = new THREE.Group();
  const box = new THREE.BoxGeometry(1, 1, 1);
  const mA = new THREE.MeshStandardMaterial({ color: 0xff0000, roughness: 0.8, metalness: 0 });
  const mB = new THREE.MeshStandardMaterial({ color: 0x00ff00, roughness: 0.8, metalness: 0 });
  root.add(new THREE.Mesh(box, mA), new THREE.Mesh(box, mB));
  await optimizeInstancingAsync(root, { frameBudgetMs: 12, yieldFrame: () => Promise.resolve() });

  let batchCount = 0;
  root.traverse((obj) => {
    if (obj.isBatchedMesh) {
      batchCount += 1;
      obj.dispose();
      obj.material?.dispose?.();
    }
  });
  box.dispose();
  mA.dispose();
  mB.dispose();
  assert.equal(batchCount, 1, 'expected BatchedMesh to be created and disposed');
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

test('createCityPbrManager softwareRenderer mode synthesizes albedo-only with 1x anisotropy and tolerates synthesis failures', async () => {
  const manager = createCityPbrManager({
    renderer: { capabilities: { getMaxAnisotropy: () => 16 } },
    maxAnisotropy: 8,
    softwareRenderer: true,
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
  assert.equal(
    manager.getLoadedTextures().length,
    1,
    'expected albedo-only texture in softwareRenderer mode',
  );
  assert.ok(stoneMat.map.isDataTexture);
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
  for (const batch of batches) {
    batch.dispose();
    batch.material.dispose();
  }

  assert.equal(manager.setMaxAnisotropy(8), 1);
  assert.equal(stoneMat.map.anisotropy, 1);
  manager.dispose();

  const directSwMat = new THREE.MeshStandardMaterial({ name: 'direct-world-uv' });
  applyPbrWorldSpaceShader(directSwMat, { macroVariation: false });
  assert.equal(directSwMat.userData.pbrWorldSpaceShaderApplied, true);
  assert.equal(directSwMat.userData.pbrMacroShaderApplied, undefined);
  directSwMat.dispose();

  const failingManager = createCityPbrManager({
    synthesizeSet: () => Promise.reject(new Error('synthesis error')),
  });
  const failScene = new THREE.Group();
  const failMat = new THREE.MeshStandardMaterial({ name: 'Coco | bronze' });
  failScene.add(new THREE.Mesh(geo, failMat));
  const failStats = await failingManager.applyToScene(failScene);
  assert.deepEqual(failStats, { setsLoaded: 0, materialsBound: 0 });
  assert.equal(failMat.map, null);
  failingManager.dispose();
});

function srgbByteToLinear(byte) {
  const c = byte / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

test('synthesized runtime PBR DataTextures have upright OpenGL normals, neutral linear albedos, and high-key ORM multipliers', () => {
  const setNames = Object.keys(CITY_PBR_SETS);
  const synthesizedBySet = new Map();
  const ormStatsBySet = {};

  try {
    for (const setName of setNames) {
      const spec = CITY_PBR_SETS[setName];
      const set = synthesizeCityPbrSet(setName);
      assert.ok(set, `expected synthesizeCityPbrSet(${setName}) to return texture bundle`);
      synthesizedBySet.set(setName, set);

      const { albedo, normal, orm } = set;
      for (const [label, tex] of [
        ['albedo', albedo],
        ['normal', normal],
        ['orm', orm],
      ]) {
        assert.ok(tex?.isDataTexture, `expected ${setName}/${label} to be a DataTexture`);
        assert.equal(tex.image.width, CITY_PBR_TEXTURE_SIZE);
        assert.equal(tex.image.height, CITY_PBR_TEXTURE_SIZE);
        assert.equal(tex.flipY, true);
        assert.equal(tex.image.data.length, CITY_PBR_TEXTURE_SIZE * CITY_PBR_TEXTURE_SIZE * 4);
      }

      const pixelCount = CITY_PBR_TEXTURE_SIZE * CITY_PBR_TEXTURE_SIZE;
      const albedoRgba = albedo.image.data;
      const normalRgba = normal.image.data;
      const ormRgba = orm.image.data;

      // 1. Albedo linear luminance mean must be in [0.95, 1.00]
      let linLumSum = 0;
      for (let i = 0; i < albedoRgba.length; i += 4) {
        const r = srgbByteToLinear(albedoRgba[i]);
        const g = srgbByteToLinear(albedoRgba[i + 1]);
        const b = srgbByteToLinear(albedoRgba[i + 2]);
        linLumSum += 0.2126 * r + 0.7152 * g + 0.0722 * b;
      }
      const linLumMean = linLumSum / pixelCount;
      assert.ok(
        linLumMean >= 0.95 && linLumMean <= 1.0,
        `expected ${setName} linear albedo luminance mean in [0.95, 1.00], got ${linLumMean.toFixed(4)}`,
      );

      // 2. Normal map tangent-space Z must point outward on average
      let nzSum = 0;
      for (let i = 0; i < normalRgba.length; i += 4) {
        nzSum += (normalRgba[i + 2] / 255) * 2 - 1;
      }
      assert.ok(
        nzSum / pixelCount > 0.4,
        `expected ${setName} normal map mean nz > 0.4, got ${(nzSum / pixelCount).toFixed(3)}`,
      );

      // 3. ORM roughness (and metalness for metal) must be high-key multipliers peaking near 1.0
      let roughSum = 0;
      let roughMin = 1;
      let roughMax = 0;
      let metalSum = 0;
      let metalMin = 1;
      let metalMax = 0;
      for (let i = 0; i < ormRgba.length; i += 4) {
        const g = ormRgba[i + 1] / 255;
        const b = ormRgba[i + 2] / 255;
        roughSum += g;
        if (g < roughMin) roughMin = g;
        if (g > roughMax) roughMax = g;
        metalSum += b;
        if (b < metalMin) metalMin = b;
        if (b > metalMax) metalMax = b;
      }
      const roughMean = roughSum / pixelCount;
      const metalMean = metalSum / pixelCount;
      ormStatsBySet[setName] = { roughMin, roughMean, roughMax, metalMin, metalMean, metalMax };

      assert.ok(
        roughMax >= 0.98,
        `expected ${setName} ORM roughness to peak near 1.0, got ${roughMax.toFixed(3)}`,
      );
      assert.ok(
        Math.abs(roughMean - spec.roughnessMapMean) < 0.005,
        `expected ${setName} roughnessMapMean (${spec.roughnessMapMean}) to match synthesized mean (${roughMean.toFixed(4)})`,
      );
      if (spec.useMetalnessMap) {
        assert.ok(
          metalMax >= 0.98,
          `expected ${setName} ORM metalness to peak near 1.0, got ${metalMax.toFixed(3)}`,
        );
        assert.ok(
          Math.abs(metalMean - spec.metalnessMapMean) < 0.005,
          `expected ${setName} metalnessMapMean (${spec.metalnessMapMean}) to match synthesized mean (${metalMean.toFixed(4)})`,
        );
      } else {
        assert.equal(spec.metalnessMapMean, 1, `expected ${setName} metalnessMapMean to be 1`);
      }

      // 3b. Periodic wrap continuity: u=0 vs u=255 and v=0 vs v=255 deltas must not exceed adjacent interior steps
      const rgbDelta = (buf, a, b) =>
        Math.hypot(buf[a] - buf[b], buf[a + 1] - buf[b + 1], buf[a + 2] - buf[b + 2]);
      const size = CITY_PBR_TEXTURE_SIZE;
      for (const [label, buf] of [
        ['albedo', albedoRgba],
        ['normal', normalRgba],
        ['orm', ormRgba],
      ]) {
        let uWrapSum = 0;
        let uEdgeSum = 0;
        let uIntSum = 0;
        for (let y = 0; y < size; y++) {
          const row = y * size;
          uWrapSum += rgbDelta(buf, row * 4, (row + size - 1) * 4);
          uEdgeSum += Math.max(
            rgbDelta(buf, (row + 1) * 4, row * 4),
            rgbDelta(buf, (row + size - 1) * 4, (row + size - 2) * 4),
          );
          for (let x = 0; x < size - 1; x++) {
            uIntSum += rgbDelta(buf, (row + x) * 4, (row + x + 1) * 4);
          }
        }
        let vWrapSum = 0;
        let vEdgeSum = 0;
        let vIntSum = 0;
        for (let x = 0; x < size; x++) {
          vWrapSum += rgbDelta(buf, x * 4, ((size - 1) * size + x) * 4);
          vEdgeSum += Math.max(
            rgbDelta(buf, (size + x) * 4, x * 4),
            rgbDelta(buf, ((size - 1) * size + x) * 4, ((size - 2) * size + x) * 4),
          );
          for (let y = 0; y < size - 1; y++) {
            vIntSum += rgbDelta(buf, (y * size + x) * 4, ((y + 1) * size + x) * 4);
          }
        }
        const uWrapMean = uWrapSum / size;
        const uEdgeMean = uEdgeSum / size;
        const vWrapMean = vWrapSum / size;
        const vEdgeMean = vEdgeSum / size;
        assert.ok(
          uWrapMean <= Math.max(uEdgeMean * 1.25, 0.5),
          `expected ${setName}/${label} u-wrap delta (${uWrapMean.toFixed(2)}) <= 1.25x adjacent interior (${uEdgeMean.toFixed(2)})`,
        );
        assert.ok(
          vWrapMean <= Math.max(vEdgeMean * 1.25, 0.5),
          `expected ${setName}/${label} v-wrap delta (${vWrapMean.toFixed(2)}) <= 1.25x adjacent interior (${vEdgeMean.toFixed(2)})`,
        );
        if (setName === 'fabric' && label === 'normal') {
          const uIntMean = uIntSum / (size * (size - 1));
          const vIntMean = vIntSum / (size * (size - 1));
          assert.ok(
            uIntMean < 35 && vIntMean < 35,
            `expected fabric adjacent normal deltas < 35 (sub-Nyquist smooth weave), got u=${uIntMean.toFixed(2)}, v=${vIntMean.toFixed(2)}`,
          );
        }
      }

      // 3c. Staggered odd rows in masonry/paving must wrap cleanly mid-unit across u=0/255
      const staggeredRows = setName === 'masonry' ? 8 : setName === 'paving' ? 6 : 0;
      if (staggeredRows > 0) {
        for (const [label, buf] of [
          ['albedo', albedoRgba],
          ['normal', normalRgba],
        ]) {
          let oddWrapSum = 0;
          let oddEdgeSum = 0;
          let oddCount = 0;
          for (let y = 0; y < size; y++) {
            if ((Math.floor((y / size) * staggeredRows) & 1) !== 1) continue;
            const row = y * size;
            oddWrapSum += rgbDelta(buf, row * 4, (row + size - 1) * 4);
            oddEdgeSum += Math.max(
              rgbDelta(buf, (row + 1) * 4, row * 4),
              rgbDelta(buf, (row + size - 1) * 4, (row + size - 2) * 4),
            );
            oddCount += 1;
          }
          const oddWrapMean = oddWrapSum / oddCount;
          const oddEdgeMean = oddEdgeSum / oddCount;
          assert.ok(
            oddWrapMean <= Math.max(oddEdgeMean * 1.25, 0.5),
            `expected ${setName}/${label} staggered odd-row u-wrap delta (${oddWrapMean.toFixed(2)}) <= 1.25x adjacent interior (${oddEdgeMean.toFixed(2)})`,
          );
        }
      }
    }

    // 4. Upright OpenGL normal polarity: top bevels encode ny > 0, bottom bevels encode ny < 0
    const bevelChecks = [
      { setName: 'masonry', x: 32, topY: 2, botY: 30 },
      { setName: 'paving', x: 21, topY: 3, botY: 39 },
      { setName: 'wood', x: 128, topY: 1, botY: 41 },
    ];
    for (const { setName, x, topY, botY } of bevelChecks) {
      const normal = synthesizedBySet.get(setName).normal;
      const nyAt = (px, py) =>
        (normal.image.data[(py * normal.image.width + px) * 4 + 1] / 255) * 2 - 1;
      const topNy = nyAt(x, topY);
      const botNy = nyAt(x, botY);
      assert.ok(
        topNy > 0.5,
        `expected ${setName} top bevel (${x},${topY}) ny > 0.5 for upright OpenGL normals, got ${topNy.toFixed(3)}`,
      );
      assert.ok(
        botNy < -0.5,
        `expected ${setName} bottom bevel (${x},${botY}) ny < -0.5, got ${botNy.toFixed(3)}`,
      );
    }

    // 5. Effective roughness & metalness across all 10 ciudad.glb PBR-bound materials stay calibrated
    const ciudadMaterials = [
      { name: 'Coco | bronze', set: 'metal', r: 0.52, m: 0.85 },
      { name: 'Coco | verdigris', set: 'metal', r: 0.55, m: 0.75 },
      { name: 'Coco | iron', set: 'metal', r: 0.48, m: 0.85 },
      { name: 'Coco | gold', set: 'metal', r: 0.42, m: 0.95 },
      { name: 'Coco | wood-dark', set: 'wood', r: 0.58, m: 0 },
      { name: 'Coco | wood-floor', set: 'wood', r: 0.62, m: 0 },
      { name: 'Coco | carpet', set: 'fabric', r: 0.88, m: 0 },
      { name: 'Coco | VCol_PBR_Front_plaster_r80_m0', set: 'plaster', r: 0.8, m: 0 },
      { name: 'Coco | VCol_PBR_Front_paving_r80_m0', set: 'paving', r: 0.8, m: 0 },
      { name: 'Coco | VCol_PBR_Front_masonry_r80_m0', set: 'masonry', r: 0.8, m: 0 },
    ];
    for (const item of ciudadMaterials) {
      const spec = CITY_PBR_SETS[item.set];
      const stats = ormStatsBySet[item.set];
      const compR = Math.min(1, item.r / spec.roughnessMapMean);
      const effRoughMean = compR * stats.roughMean;
      assert.ok(
        Math.abs(effRoughMean - item.r) < 0.01,
        `expected ${item.name} effective roughness mean (~${item.r}), got ${effRoughMean.toFixed(4)}`,
      );
      if (spec.useMetalnessMap) {
        const compM = Math.min(1, item.m / spec.metalnessMapMean);
        const effMetalMean = compM * stats.metalMean;
        assert.ok(
          Math.abs(effMetalMean - item.m) < 0.02,
          `expected ${item.name} effective metalness mean (~${item.m}), got ${effMetalMean.toFixed(4)}`,
        );
      }
    }
  } finally {
    for (const set of synthesizedBySet.values()) {
      set.albedo?.dispose?.();
      set.normal?.dispose?.();
      set.orm?.dispose?.();
    }
  }
});

test('applyToScene compensates ORM means idempotently, preserves distinct metal values, and leaves softwareRenderer untouched', async () => {
  const manager = createCityPbrManager({
    renderer: { capabilities: { getMaxAnisotropy: () => 8 } },
  });

  const geo = new THREE.BoxGeometry(1, 1, 1);
  const iron = new THREE.MeshStandardMaterial({
    name: 'Coco | iron',
    roughness: 0.48,
    metalness: 0.85,
  });
  const bronze = new THREE.MeshStandardMaterial({
    name: 'Coco | bronze',
    roughness: 0.52,
    metalness: 0.85,
  });
  const verdigris = new THREE.MeshStandardMaterial({
    name: 'Coco | verdigris',
    roughness: 0.55,
    metalness: 0.75,
  });
  const gold = new THREE.MeshStandardMaterial({
    name: 'Coco | gold',
    roughness: 0.42,
    metalness: 0.95,
  });
  const masonry = new THREE.MeshStandardMaterial({
    name: 'Coco | VCol_PBR_Front_masonry_r80_m0',
    roughness: 0.8,
    metalness: 0,
  });

  const scene = new THREE.Group();
  for (const mat of [iron, bronze, verdigris, gold, masonry]) {
    scene.add(new THREE.Mesh(geo, mat));
  }

  await manager.applyToScene(scene);

  const { roughnessMapMean: metalRMean, metalnessMapMean: metalMMean } = CITY_PBR_SETS.metal;
  assert.ok(Math.abs(gold.roughness * metalRMean - 0.42) < 1e-6);
  assert.ok(Math.abs(iron.roughness * metalRMean - 0.48) < 1e-6);
  assert.ok(Math.abs(bronze.roughness * metalRMean - 0.52) < 1e-6);
  assert.ok(Math.abs(verdigris.roughness * metalRMean - 0.55) < 1e-6);
  assert.ok(
    gold.roughness < iron.roughness &&
      iron.roughness < bronze.roughness &&
      bronze.roughness < verdigris.roughness,
    'metal materials must retain distinct roughness ordering',
  );

  assert.equal(
    gold.metalness,
    1,
    'high-metalness gold (0.95) must clamp compensated scalar to 1.0',
  );
  assert.ok(Math.abs(iron.metalness * metalMMean - 0.85) < 1e-6);
  assert.ok(Math.abs(bronze.metalness * metalMMean - 0.85) < 1e-6);
  assert.ok(Math.abs(verdigris.metalness * metalMMean - 0.75) < 1e-6);
  assert.ok(
    verdigris.metalness < iron.metalness && iron.metalness < gold.metalness,
    'metal materials must retain distinct metalness tiers',
  );
  assert.ok(
    Math.abs(masonry.roughness * CITY_PBR_SETS.masonry.roughnessMapMean - 0.8) < 1e-6,
    'masonry roughness must be compensated by masonry roughnessMapMean',
  );
  assert.equal(masonry.metalness, 0);

  // Repeated applyToScene calls must be strictly idempotent
  const snapshot = [iron, bronze, verdigris, gold, masonry].map((m) => ({
    name: m.name,
    roughness: m.roughness,
    metalness: m.metalness,
    baseRoughness: m.userData.pbrBaseRoughness,
    baseMetalness: m.userData.pbrBaseMetalness,
  }));
  await manager.applyToScene(scene);
  for (const [idx, mat] of [iron, bronze, verdigris, gold, masonry].entries()) {
    assert.equal(
      mat.roughness,
      snapshot[idx].roughness,
      `${mat.name} roughness must be idempotent`,
    );
    assert.equal(
      mat.metalness,
      snapshot[idx].metalness,
      `${mat.name} metalness must be idempotent`,
    );
    assert.equal(mat.userData.pbrBaseRoughness, snapshot[idx].baseRoughness);
    assert.equal(mat.userData.pbrBaseMetalness, snapshot[idx].baseMetalness);
  }
  manager.dispose();

  // softwareRenderer mode does not bind ORM maps and must not rescale scalars
  const swManager = createCityPbrManager({
    softwareRenderer: true,
  });
  const swGold = new THREE.MeshStandardMaterial({
    name: 'Coco | gold',
    roughness: 0.42,
    metalness: 0.95,
  });
  const swMasonry = new THREE.MeshStandardMaterial({
    name: 'Coco | VCol_PBR_Front_masonry_r80_m0',
    roughness: 0.8,
    metalness: 0,
  });
  const swScene = new THREE.Group();
  swScene.add(new THREE.Mesh(geo, swGold), new THREE.Mesh(geo, swMasonry));
  await swManager.applyToScene(swScene);
  assert.equal(swGold.roughness, 0.42);
  assert.equal(swGold.metalness, 0.95);
  assert.equal(swMasonry.roughness, 0.8);
  assert.equal(swMasonry.metalness, 0);
  swManager.dispose();
});

test('resolveMaterialPbrSet maps split matte buckets accurately and applyToScene binds all 6 procedural PBR DataTexture sets on public/assets/ciudad.glb', async () => {
  for (const [name, expected] of [
    ['Coco | VCol_PBR_Front_plaster_r84_m0', 'plaster'],
    ['Coco | VCol_PBR_Front_paving_r72_m0', 'paving'],
    ['Coco | VCol_PBR_Front_masonry_r88_m0', 'masonry'],
    ['Coco | VCol_PBR_Front_plaster_r80_m0', 'plaster'],
    ['Coco | VCol_PBR_Front_paving_r80_m0', 'paving'],
    ['Coco | VCol_PBR_Front_masonry_r80_m0', 'masonry'],
    ['Coco | VCol_PBR_Front_r36_m0', null],
    ['Coco | VCol_PBR_Front_r36_m100', null],
    ['Coco | VCol_PBR_Front_r80_m0', null],
    ['Coco | VCol_PBR_Front_r80_m100', null],
  ]) {
    const mat = new THREE.MeshStandardMaterial({ name });
    assert.equal(
      resolveMaterialPbrSet(mat),
      expected,
      `expected resolveMaterialPbrSet(${name}) === ${expected}`,
    );
  }

  const manager = createCityPbrManager({
    renderer: { capabilities: { getMaxAnisotropy: () => 8 } },
    maxAnisotropy: 4,
  });

  const { city } = reconstructCiudadScene();
  const stats = await manager.applyToScene(city);
  assert.equal(stats.setsLoaded, 6, 'expected all 6 CITY_PBR_SETS to be synthesized on ciudad.glb');
  assert.equal(
    manager.getLoadedTextures().length,
    18,
    'expected 18 runtime DataTextures (6 sets x 3 maps)',
  );

  const boundSets = new Set();
  let foundMarble = false;
  let foundUntexturedFoliage = false;
  let foundUntexturedNavy = false;
  city.traverse((obj) => {
    if (!obj.isMesh || !obj.material) return;
    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
    for (const mat of mats) {
      if (mat.userData?.pbrSet) {
        boundSets.add(mat.userData.pbrSet);
        assert.ok(mat.map?.isDataTexture, `expected ${mat.name} map to be a DataTexture`);
        assert.ok(
          mat.normalMap?.isDataTexture,
          `expected ${mat.name} normalMap to be a DataTexture`,
        );
        assert.ok(
          mat.roughnessMap?.isDataTexture,
          `expected ${mat.name} roughnessMap to be a DataTexture`,
        );
      }
      if (mat.name === 'Coco | VCol_PBR_Front_r36_m0') {
        foundMarble = true;
        assert.equal(mat.userData?.pbrSet, undefined, 'marble r36_m0 must remain untextured');
      } else if (mat.name === 'Coco | leaf') {
        foundUntexturedFoliage = true;
        assert.equal(mat.userData?.pbrSet, undefined, 'foliage leaf must remain untextured');
      } else if (mat.name === 'Coco | navy') {
        foundUntexturedNavy = true;
        assert.equal(mat.userData?.pbrSet, undefined, 'navy window glass must remain untextured');
      }
    }
  });
  assert.deepEqual(
    [...boundSets].sort(),
    Object.keys(CITY_PBR_SETS).sort(),
    'expected plaster, masonry, paving, wood, metal, and fabric sets to bind on ciudad.glb',
  );
  assert.ok(foundMarble, 'expected marble r36_m0 material in ciudad.glb scene');
  assert.ok(
    foundUntexturedFoliage,
    'expected untextured foliage leaf material in ciudad.glb scene',
  );
  assert.ok(
    foundUntexturedNavy,
    'expected untextured dark glass navy material in ciudad.glb scene',
  );
  manager.dispose();
});

test('synthesizeCityPbrSetAsync matches synchronous synthesizeCityPbrSet byte-for-byte across all 6 sets', async () => {
  for (const setId of Object.keys(CITY_PBR_SETS)) {
    clearCityPbrBufferCache();
    const syncSet = synthesizeCityPbrSet(setId, { includePbrMaps: true });
    clearCityPbrBufferCache();
    let yields = 0;
    const asyncSet = await synthesizeCityPbrSetAsync(setId, {
      includePbrMaps: true,
      sliceBudgetMs: 8,
      yieldSlice: () => {
        yields += 1;
        return new Promise((resolve) => setTimeout(resolve, 0));
      },
    });
    try {
      assert.ok(asyncSet?.albedo && asyncSet?.normal && asyncSet?.orm);
      assert.ok(yields >= 1, `expected ${setId} async synthesis to yield at least once`);
      assert.deepEqual(
        asyncSet.albedo.image.data,
        syncSet.albedo.image.data,
        `${setId} albedo mismatch`,
      );
      assert.deepEqual(
        asyncSet.normal.image.data,
        syncSet.normal.image.data,
        `${setId} normal mismatch`,
      );
      assert.deepEqual(asyncSet.orm.image.data, syncSet.orm.image.data, `${setId} orm mismatch`);
    } finally {
      syncSet?.albedo?.dispose?.();
      syncSet?.normal?.dispose?.();
      syncSet?.orm?.dispose?.();
      asyncSet?.albedo?.dispose?.();
      asyncSet?.normal?.dispose?.();
      asyncSet?.orm?.dispose?.();
    }
  }
});

test('createCityPbrManager.applyToScene yields cooperatively within row loops and cancels cleanly on dispose() or context loss', async () => {
  clearCityPbrBufferCache();
  const scene = new THREE.Group();
  const geo = new THREE.BoxGeometry(1, 1, 1);
  const materials = [];
  for (const setId of Object.keys(CITY_PBR_SETS)) {
    const mat = new THREE.MeshStandardMaterial({ name: `test-${setId}` });
    mat.userData = { pbrSet: setId };
    materials.push(mat);
    scene.add(new THREE.Mesh(geo, mat));
  }

  const slices = [];
  let sliceStart = performance.now();
  const manager = createCityPbrManager({
    renderer: { capabilities: { getMaxAnisotropy: () => 8 } },
    maxAnisotropy: 4,
    yieldSlice: () => {
      slices.push(performance.now() - sliceStart);
      return new Promise((resolve) =>
        setTimeout(() => {
          sliceStart = performance.now();
          resolve();
        }, 0),
      );
    },
  });

  const stats = await manager.applyToScene(scene);
  slices.push(performance.now() - sliceStart);
  assert.equal(stats.setsLoaded, 6);
  assert.equal(stats.materialsBound, 6);
  assert.ok(
    slices.length > Object.keys(CITY_PBR_SETS).length,
    `expected intra-set row yields (>6 slices), got ${slices.length}`,
  );
  const longTasks = slices.filter((ms) => ms >= 50);
  assert.equal(
    longTasks.length,
    0,
    `expected zero >=50 ms Long Task slices, got ${longTasks.map((ms) => ms.toFixed(2)).join(', ')}`,
  );
  manager.dispose();

  // Mid-synthesis dispose cancels remaining rows and leaves zero leaked DataTextures
  clearCityPbrBufferCache();
  const disposeScene = new THREE.Group();
  const disposeMat = new THREE.MeshStandardMaterial({ name: 'dispose-test' });
  disposeMat.userData = { pbrSet: 'masonry' };
  disposeScene.add(new THREE.Mesh(geo, disposeMat));

  let disposeYields = 0;
  const disposingManager = createCityPbrManager({
    sliceBudgetMs: 0,
    yieldSlice: () => {
      disposeYields += 1;
      if (disposeYields === 2) {
        disposingManager.dispose();
      }
      return Promise.resolve();
    },
  });
  const disposeStats = await disposingManager.applyToScene(disposeScene);
  assert.deepEqual(disposeStats, { setsLoaded: 0, materialsBound: 0 });
  assert.equal(disposeYields, 2, 'expected row loop to stop immediately after dispose()');
  assert.equal(disposingManager.getLoadedTextures().length, 0);
  assert.equal(disposeMat.map, null);

  // Mid-synthesis context loss cancels remaining rows cleanly and allows retry after restore
  clearCityPbrBufferCache();
  let contextLost = false;
  let lostYields = 0;
  const ctxScene = new THREE.Group();
  const ctxMat = new THREE.MeshStandardMaterial({ name: 'ctx-test' });
  ctxMat.userData = { pbrSet: 'plaster' };
  ctxScene.add(new THREE.Mesh(geo, ctxMat));

  const ctxManager = createCityPbrManager({
    sliceBudgetMs: 0,
    isContextLost: () => contextLost,
    yieldSlice: () => {
      lostYields += 1;
      if (lostYields === 2) {
        contextLost = true;
      }
      return Promise.resolve();
    },
  });
  const lostStats = await ctxManager.applyToScene(ctxScene);
  assert.deepEqual(lostStats, { setsLoaded: 0, materialsBound: 0 });
  assert.equal(lostYields, 2, 'expected row loop to stop immediately after context loss');
  assert.equal(ctxManager.getLoadedTextures().length, 0);
  assert.equal(ctxMat.map, null);

  contextLost = false;
  const restoredStats = await ctxManager.applyToScene(ctxScene);
  assert.equal(restoredStats.setsLoaded, 1);
  assert.equal(restoredStats.materialsBound, 1);
  assert.equal(ctxManager.getLoadedTextures().length, 3);
  ctxManager.dispose();
  geo.dispose();
  for (const mat of [...materials, disposeMat, ctxMat]) {
    mat.dispose();
  }
});
