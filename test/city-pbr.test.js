import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, statSync } from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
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
import { reconstructCiudadScene } from './helpers/ciudad-scene.js';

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

function srgbByteToLinear(byte) {
  const c = byte / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

function parsePpmRgb(buf, filePath) {
  let offset = 0;
  const tokens = [];
  while (tokens.length < 4 && offset < buf.length) {
    while (offset < buf.length && (buf[offset] <= 32 || buf[offset] === 35)) {
      if (buf[offset] === 35) {
        while (offset < buf.length && buf[offset] !== 10) offset += 1;
      } else {
        offset += 1;
      }
    }
    const start = offset;
    while (offset < buf.length && buf[offset] > 32 && buf[offset] !== 35) offset += 1;
    if (offset > start) tokens.push(buf.subarray(start, offset).toString('ascii'));
  }
  assert.equal(tokens[0], 'P6', `expected binary P6 PPM output for ${filePath}`);
  const width = Number.parseInt(tokens[1], 10);
  const height = Number.parseInt(tokens[2], 10);
  assert.equal(Number.parseInt(tokens[3], 10), 255, `expected 8-bit PPM output for ${filePath}`);
  if (offset < buf.length && buf[offset] <= 32) offset += 1;
  const rgb = buf.subarray(offset, offset + width * height * 3);
  assert.equal(rgb.length, width * height * 3, `expected full RGB payload for ${filePath}`);
  return { width, height, rgb };
}

function decodeWebpViaCli(filePaths) {
  const cliDecoders = [
    (filePath) =>
      parsePpmRgb(
        execFileSync('dwebp', ['-quiet', '-ppm', '-o', '-', filePath], {
          maxBuffer: 4 * 1024 * 1024,
        }),
        filePath,
      ),
    (filePath) =>
      parsePpmRgb(
        execFileSync('magick', [filePath, '-depth', '8', 'ppm:-'], {
          maxBuffer: 4 * 1024 * 1024,
        }),
        filePath,
      ),
    (filePath) =>
      parsePpmRgb(
        execFileSync('convert', [filePath, '-depth', '8', 'ppm:-'], {
          maxBuffer: 4 * 1024 * 1024,
        }),
        filePath,
      ),
    (filePath) => {
      const rgb = execFileSync(
        'ffmpeg',
        ['-v', 'error', '-i', filePath, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'],
        { maxBuffer: 4 * 1024 * 1024 },
      );
      const side = Math.round(Math.sqrt(rgb.length / 3));
      assert.equal(side * side * 3, rgb.length, `expected square RGB buffer for ${filePath}`);
      return { width: side, height: side, rgb };
    },
  ];

  let lastError;
  for (const decodeFile of cliDecoders) {
    try {
      const result = new Map();
      for (const filePath of filePaths) {
        result.set(filePath, decodeFile(filePath));
      }
      return result;
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError;
}

function decodeWebpBatch(filePaths) {
  const pythonBin = process.env.PYTHON || 'python3';
  const pythonArgs = process.env.PYTHON_ARGS
    ? process.env.PYTHON_ARGS.split(/\s+/).filter(Boolean)
    : [];
  try {
    const script = [
      'import base64, ctypes, ctypes.util, json, sys',
      'def load_libwebp():',
      '    names = [ctypes.util.find_library("webp"), "libwebp.so.7", "libwebp.so.6", "libwebp.so", "libwebp.dylib", "libwebp.dll"]',
      '    for name in names:',
      '        if not name:',
      '            continue',
      '        try:',
      '            lib = ctypes.CDLL(name)',
      '            lib.WebPGetInfo.argtypes = [ctypes.c_char_p, ctypes.c_size_t, ctypes.POINTER(ctypes.c_int), ctypes.POINTER(ctypes.c_int)]',
      '            lib.WebPGetInfo.restype = ctypes.c_int',
      '            lib.WebPDecodeRGBInto.argtypes = [ctypes.c_char_p, ctypes.c_size_t, ctypes.c_void_p, ctypes.c_size_t, ctypes.c_int]',
      '            lib.WebPDecodeRGBInto.restype = ctypes.c_void_p',
      '            return lib',
      '        except OSError:',
      '            continue',
      '    raise RuntimeError("libwebp not available")',
      'out = {}',
      'try:',
      '    from PIL import Image',
      '    for p in sys.argv[1:]:',
      '        im = Image.open(p).convert("RGB")',
      '        out[p] = [im.width, im.height, base64.b64encode(im.tobytes()).decode("ascii")]',
      'except ImportError:',
      '    lib = load_libwebp()',
      '    for p in sys.argv[1:]:',
      '        with open(p, "rb") as f:',
      '            data = f.read()',
      '        w, h = ctypes.c_int(), ctypes.c_int()',
      '        if not lib.WebPGetInfo(data, len(data), ctypes.byref(w), ctypes.byref(h)):',
      '            raise RuntimeError(f"WebPGetInfo failed for {p}")',
      '        size = w.value * h.value * 3',
      '        buf = ctypes.create_string_buffer(size)',
      '        if not lib.WebPDecodeRGBInto(data, len(data), buf, size, w.value * 3):',
      '            raise RuntimeError(f"WebPDecodeRGBInto failed for {p}")',
      '        out[p] = [w.value, h.value, base64.b64encode(buf.raw).decode("ascii")]',
      'print(json.dumps(out))',
    ].join('\n');
    const stdout = execFileSync(pythonBin, [...pythonArgs, '-c', script, ...filePaths], {
      encoding: 'utf8',
      maxBuffer: 32 * 1024 * 1024,
    });
    const parsed = JSON.parse(stdout);
    const result = new Map();
    for (const [filePath, [width, height, b64]] of Object.entries(parsed)) {
      result.set(filePath, { width, height, rgb: Buffer.from(b64, 'base64') });
    }
    return result;
  } catch {
    return decodeWebpViaCli(filePaths);
  }
}

test('generated PBR WebP maps have upright OpenGL normals, neutral linear albedos, and high-key ORM multipliers', () => {
  const setNames = Object.keys(CITY_PBR_SETS);
  const paths = [];
  const pathFor = (setName, channel) =>
    fileURLToPath(new URL(`public/assets/textures/${setName}/${channel}.webp`, rootDir));

  for (const setName of setNames) {
    for (const channel of ['albedo', 'normal', 'orm']) {
      paths.push(pathFor(setName, channel));
    }
  }
  const decoded = decodeWebpBatch(paths);
  const ormStatsBySet = {};

  for (const setName of setNames) {
    const spec = CITY_PBR_SETS[setName];
    const albedo = decoded.get(pathFor(setName, 'albedo'));
    const normal = decoded.get(pathFor(setName, 'normal'));
    const orm = decoded.get(pathFor(setName, 'orm'));
    const pixelCount = albedo.width * albedo.height;

    // 1. Albedo linear luminance mean must be in [0.95, 1.00]
    let linLumSum = 0;
    for (let i = 0; i < albedo.rgb.length; i += 3) {
      const r = srgbByteToLinear(albedo.rgb[i]);
      const g = srgbByteToLinear(albedo.rgb[i + 1]);
      const b = srgbByteToLinear(albedo.rgb[i + 2]);
      linLumSum += 0.2126 * r + 0.7152 * g + 0.0722 * b;
    }
    const linLumMean = linLumSum / pixelCount;
    assert.ok(
      linLumMean >= 0.95 && linLumMean <= 1.0,
      `expected ${setName} linear albedo luminance mean in [0.95, 1.00], got ${linLumMean.toFixed(4)}`,
    );

    // 2. Normal map tangent-space Z must point outward on average
    let nzSum = 0;
    for (let i = 0; i < normal.rgb.length; i += 3) {
      nzSum += (normal.rgb[i + 2] / 255) * 2 - 1;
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
    for (let i = 0; i < orm.rgb.length; i += 3) {
      const g = orm.rgb[i + 1] / 255;
      const b = orm.rgb[i + 2] / 255;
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
      `expected ${setName} roughnessMapMean (${spec.roughnessMapMean}) to match decoded mean (${roughMean.toFixed(4)})`,
    );
    if (spec.useMetalnessMap) {
      assert.ok(
        metalMax >= 0.98,
        `expected ${setName} ORM metalness to peak near 1.0, got ${metalMax.toFixed(3)}`,
      );
      assert.ok(
        Math.abs(metalMean - spec.metalnessMapMean) < 0.005,
        `expected ${setName} metalnessMapMean (${spec.metalnessMapMean}) to match decoded mean (${metalMean.toFixed(4)})`,
      );
    } else {
      assert.equal(spec.metalnessMapMean, 1, `expected ${setName} metalnessMapMean to be 1`);
    }
  }

  // 4. Upright OpenGL normal polarity: top bevels encode ny > 0, bottom bevels encode ny < 0
  const bevelChecks = [
    { setName: 'masonry', x: 32, topY: 2, botY: 30 },
    { setName: 'paving', x: 21, topY: 3, botY: 39 },
    { setName: 'wood', x: 128, topY: 1, botY: 41 },
  ];
  for (const { setName, x, topY, botY } of bevelChecks) {
    const normal = decoded.get(pathFor(setName, 'normal'));
    const nyAt = (px, py) => (normal.rgb[(py * normal.width + px) * 3 + 1] / 255) * 2 - 1;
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
});

test('applyToScene compensates ORM means idempotently, preserves distinct metal values, and leaves softwareRenderer untouched', async () => {
  const manager = createCityPbrManager({
    renderer: { capabilities: { getMaxAnisotropy: () => 8 } },
    loadTexture: () => new THREE.Texture(),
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
    loadTexture: () => new THREE.Texture(),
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

test('resolveMaterialPbrSet maps split matte buckets accurately and applyToScene binds all 6 PBR sets on public/assets/ciudad.glb', async () => {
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

  const loadedSets = new Set();
  const manager = createCityPbrManager({
    renderer: { capabilities: { getMaxAnisotropy: () => 8 } },
    maxAnisotropy: 4,
    loadTexture(url) {
      const m = url.match(/\/assets\/textures\/([^/]+)\//);
      if (m) loadedSets.add(m[1]);
      return new THREE.Texture();
    },
  });

  const { city } = reconstructCiudadScene();
  const stats = await manager.applyToScene(city);
  assert.equal(stats.setsLoaded, 6, 'expected all 6 CITY_PBR_SETS to be loaded on ciudad.glb');
  assert.deepEqual(
    [...loadedSets].sort(),
    Object.keys(CITY_PBR_SETS).sort(),
    'expected plaster, masonry, paving, wood, metal, and fabric sets to bind on ciudad.glb',
  );

  let foundMarble = false;
  let foundUntexturedFoliage = false;
  let foundUntexturedNavy = false;
  city.traverse((obj) => {
    if (!obj.isMesh || !obj.material) return;
    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
    for (const mat of mats) {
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
