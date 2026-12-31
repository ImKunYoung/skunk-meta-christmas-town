import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import * as THREE from 'three';
import {
  createTwilightEnvDataTexture,
  createTwilightEnvironmentController,
  ENV_HEIGHT,
  ENV_WIDTH,
} from '../src/twilight-env.js';

function createDeferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function createMockRawTexture() {
  let disposed = 0;
  return {
    mapping: null,
    dispose() {
      disposed += 1;
    },
    get disposeCount() {
      return disposed;
    },
  };
}

function createMockRenderTarget(id = 1) {
  let disposed = 0;
  const texture = { id: `pmrem-tex-${id}`, isTexture: true };
  return {
    texture,
    dispose() {
      disposed += 1;
    },
    get disposeCount() {
      return disposed;
    },
  };
}

test('twilight environment synthesizes in-memory HDR DataTexture with valid radiance invariants and no static .hdr file', () => {
  const hdrUrl = new URL('../public/assets/twilight-env.hdr', import.meta.url);
  assert.equal(
    existsSync(hdrUrl),
    false,
    'public/assets/twilight-env.hdr must not exist now that twilight IBL is synthesized at runtime',
  );

  for (const type of [THREE.HalfFloatType, THREE.FloatType]) {
    const tex = createTwilightEnvDataTexture({ type });
    try {
      assert.ok(tex.isDataTexture, 'expected THREE.DataTexture');
      assert.equal(tex.mapping, THREE.EquirectangularReflectionMapping);
      assert.equal(tex.colorSpace, THREE.LinearSRGBColorSpace);
      assert.equal(tex.flipY, false);
      assert.equal(tex.image.width, ENV_WIDTH);
      assert.equal(tex.image.height, ENV_HEIGHT);
      const data = tex.image.data;
      assert.ok(
        type === THREE.FloatType ? data instanceof Float32Array : data instanceof Uint16Array,
        'expected typed RGBA buffer matching texture type',
      );
      assert.equal(data.length, ENV_WIDTH * ENV_HEIGHT * 4);

      const decode = (v) => (type === THREE.FloatType ? v : THREE.DataUtils.fromHalfFloat(v));

      let maxChannel = 0;
      let horizonRedSum = 0;
      let zenithRedSum = 0;
      const horizonRow = Math.floor(ENV_HEIGHT / 2);
      const zenithRow = ENV_HEIGHT - 2;

      for (let i = 0; i < data.length; i += 4) {
        const r = decode(data[i]);
        const g = decode(data[i + 1]);
        const b = decode(data[i + 2]);
        assert.ok(
          Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b),
          'synthesized HDR channels must be finite',
        );
        if (r > maxChannel) maxChannel = r;
        if (g > maxChannel) maxChannel = g;
        if (b > maxChannel) maxChannel = b;
      }

      for (let x = 0; x < ENV_WIDTH; x++) {
        horizonRedSum += decode(data[(horizonRow * ENV_WIDTH + x) * 4]);
        zenithRedSum += decode(data[(zenithRow * ENV_WIDTH + x) * 4]);
      }

      assert.ok(maxChannel > 1.0, `expected HDR peak > 1.0, got ${maxChannel}`);
      assert.ok(
        maxChannel <= 3.0,
        `expected HDR peak <= 3.0 to prevent bloom blowout, got ${maxChannel}`,
      );
      assert.ok(
        horizonRedSum > zenithRedSum * 2,
        'warm marigold/orchid horizon band should be significantly warmer than indigo zenith',
      );
    } finally {
      tex.dispose();
    }
  }
});

test('createTwilightEnvironmentController prefilters synthesized HDR once, disposes source texture and PMREMGenerator immediately, and disposes render target on teardown', async () => {
  const scene = new THREE.Scene();
  const renderTarget = createMockRenderTarget(1);
  let pmremDisposed = 0;
  let compiledEquirect = 0;
  let fromEquirectCalls = 0;
  let capturedRawTexture = null;
  let rawDisposed = 0;
  const warnings = [];

  const controller = createTwilightEnvironmentController({
    renderer: {},
    scene,
    createEnvTexture() {
      const tex = createTwilightEnvDataTexture();
      const origDispose = tex.dispose.bind(tex);
      tex.dispose = () => {
        rawDisposed += 1;
        origDispose();
      };
      capturedRawTexture = tex;
      return tex;
    },
    createPmremGenerator: () => ({
      compileEquirectangularShader() {
        compiledEquirect += 1;
      },
      fromEquirectangular(tex) {
        fromEquirectCalls += 1;
        assert.equal(tex, capturedRawTexture);
        assert.equal(tex.mapping, THREE.EquirectangularReflectionMapping);
        return renderTarget;
      },
      dispose() {
        pmremDisposed += 1;
      },
    }),
    onWarn: (msg, err) => warnings.push([msg, err]),
  });

  const rt = await controller.load();
  assert.equal(rt, renderTarget);
  assert.equal(compiledEquirect, 1);
  assert.equal(fromEquirectCalls, 1);
  assert.equal(scene.environment, renderTarget.texture);
  assert.equal(rawDisposed, 1, 'raw equirectangular texture must dispose immediately');
  assert.equal(pmremDisposed, 1, 'PMREMGenerator must dispose immediately');
  assert.equal(renderTarget.disposeCount, 0, 'final WebGLRenderTarget must stay retained');
  assert.deepEqual(warnings, []);

  controller.dispose();
  assert.equal(controller.disposed, true);
  assert.equal(renderTarget.disposeCount, 1, 'retained WebGLRenderTarget must dispose on teardown');
  assert.equal(scene.environment, null, 'scene.environment must clear on teardown');
});

test('late-resolving env synthesis after dispose() disposes DataTexture without leaking or assigning scene.environment', async () => {
  const scene = new THREE.Scene();
  const deferred = createDeferred();
  const synthStarted = createDeferred();
  const rawTexture = createMockRawTexture();
  let pmremConstructed = 0;
  const warnings = [];

  const controller = createTwilightEnvironmentController({
    renderer: {},
    scene,
    createEnvTexture() {
      synthStarted.resolve();
      return deferred.promise;
    },
    createPmremGenerator: () => {
      pmremConstructed += 1;
      return {
        fromEquirectangular: () => createMockRenderTarget(),
        dispose() {},
      };
    },
    onWarn: (msg, err) => warnings.push([msg, err]),
  });

  const loadPromise = controller.load();
  await synthStarted.promise;
  controller.dispose();
  deferred.resolve(rawTexture);

  const result = await loadPromise;
  assert.equal(result, null);
  assert.equal(
    rawTexture.disposeCount,
    1,
    'late-resolving raw texture must be disposed immediately on cancelled load',
  );
  assert.equal(pmremConstructed, 0, 'PMREMGenerator must not be created after dispose()');
  assert.equal(scene.environment, null);
  assert.deepEqual(warnings, []);
});

test('reload() disposes previous WebGLRenderTarget before regenerating and discards stale in-flight loads', async () => {
  const scene = new THREE.Scene();
  const firstLoad = createDeferred();
  const secondLoad = createDeferred();
  const raw1 = createMockRawTexture();
  const raw2 = createMockRawTexture();
  const rt1 = createMockRenderTarget(1);
  const rt2 = createMockRenderTarget(2);
  let loadIndex = 0;
  let rtIndex = 0;

  const controller = createTwilightEnvironmentController({
    renderer: {},
    scene,
    createEnvTexture() {
      loadIndex += 1;
      return loadIndex === 1 ? firstLoad.promise : secondLoad.promise;
    },
    createPmremGenerator: () => ({
      fromEquirectangular() {
        rtIndex += 1;
        return rtIndex === 1 ? rt1 : rt2;
      },
      dispose() {},
    }),
    onWarn: () => {
      assert.fail('unexpected warning during reload');
    },
  });

  // First load completes normally
  const p1 = controller.load();
  firstLoad.resolve(raw1);
  await p1;
  assert.equal(scene.environment, rt1.texture);
  assert.equal(rt1.disposeCount, 0);

  // Trigger reload (simulating webglcontextrestored)
  const p2 = controller.reload();
  assert.equal(
    rt1.disposeCount,
    1,
    'previous WebGLRenderTarget must dispose immediately on reload()',
  );
  assert.equal(scene.environment, null);

  secondLoad.resolve(raw2);
  await p2;
  assert.equal(scene.environment, rt2.texture);
  assert.equal(raw2.disposeCount, 1);
  assert.equal(rt2.disposeCount, 0);

  controller.dispose();
  assert.equal(rt2.disposeCount, 1);
  assert.equal(scene.environment, null);
});

test('synthesis failure and PMREMGenerator error log non-fatal warnings and dispose partial GPU resources', async () => {
  const scene = new THREE.Scene();
  const warnings = [];

  // 1. Synthesis failure
  const synthController = createTwilightEnvironmentController({
    renderer: {},
    scene,
    createEnvTexture() {
      throw new Error('synthesis failed');
    },
    onWarn: (msg, err) => warnings.push([msg, err]),
  });

  const synthResult = await synthController.load();
  assert.equal(synthResult, null);
  assert.equal(scene.environment, null);
  assert.equal(warnings.length, 1);
  assert.match(warnings[0][1].message, /synthesis failed/);

  // 2. Unsupported half-float / PMREM failure disposes rawTexture and pmrem cleanly
  const rawTexture = createMockRawTexture();
  let pmremDisposed = 0;
  const pmremController = createTwilightEnvironmentController({
    renderer: {},
    scene,
    createEnvTexture: () => rawTexture,
    createPmremGenerator: () => ({
      compileEquirectangularShader() {},
      fromEquirectangular() {
        throw new Error('EXT_color_buffer_half_float unsupported');
      },
      dispose() {
        pmremDisposed += 1;
      },
    }),
    onWarn: (msg, err) => warnings.push([msg, err]),
  });

  const pmremResult = await pmremController.load();
  assert.equal(pmremResult, null);
  assert.equal(scene.environment, null);
  assert.equal(rawTexture.disposeCount, 1, 'raw texture must dispose even when PMREM fails');
  assert.equal(pmremDisposed, 1, 'PMREMGenerator must dispose even when PMREM fails');
  assert.equal(warnings.length, 2);
});

test('src/world.js wires twilight environment loading, intensity scaling, context restore, and disposal without HDRLoader', () => {
  const worldSource = readFileSync(new URL('../src/world.js', import.meta.url), 'utf8');
  assert.match(worldSource, /scene\.environmentIntensity\s*=\s*graphics\.environmentIntensity;/);
  assert.match(worldSource, /twilightEnv\.load\(\);/);
  assert.match(
    worldSource,
    /(?:webglcontextrestored[\s\S]*?twilightEnv\.reload\(\);|function onContextRestored\(\)\s*\{[\s\S]*?twilightEnv\.reload\(\);)/,
  );
  assert.match(worldSource, /dispose\(\)\s*\{[\s\S]*?twilightEnv\.dispose\(\);/);

  const envSource = readFileSync(new URL('../src/twilight-env.js', import.meta.url), 'utf8');
  assert.doesNotMatch(
    envSource,
    /HDRLoader/,
    'src/twilight-env.js must not import or reference HDRLoader',
  );
  assert.doesNotMatch(
    envSource,
    /twilight-env\.hdr/,
    'src/twilight-env.js must not reference static twilight-env.hdr',
  );
});
