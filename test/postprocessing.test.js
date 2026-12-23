import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import * as THREE from 'three';
import { createPostProcessing, RENDERER_OPTIONS } from '../src/world.js';

function createMockRenderer(pixelRatio = 1.4, width = 1, height = 1) {
  let pr = pixelRatio;
  let w = width;
  let h = height;
  return {
    getPixelRatio() {
      return pr;
    },
    setPixelRatio(next) {
      pr = next;
    },
    getSize(target) {
      return target.set(w, h);
    },
    setSize(nextW, nextH) {
      w = nextW;
      h = nextH;
    },
    capabilities: { isWebGL2: true },
  };
}

test('WebGLRenderer disables unused canvas MSAA when EffectComposer renders offscreen', () => {
  assert.equal(RENDERER_OPTIONS.antialias, false);
  assert.equal(RENDERER_OPTIONS.powerPreference, 'high-performance');

  const source = readFileSync(new URL('../src/world.js', import.meta.url), 'utf8');
  assert.doesNotMatch(
    source,
    /new\s+THREE\.WebGLRenderer\s*\(\s*\{[^}]*antialias\s*:\s*true/,
    'createWorld must not enable canvas antialias',
  );
  assert.match(
    source,
    /new\s+THREE\.WebGLRenderer\s*\(\s*\{\s*canvas,\s*\.\.\.RENDERER_OPTIONS,?\s*\}\s*\)/,
    'createWorld should construct THREE.WebGLRenderer with RENDERER_OPTIONS',
  );
});

test('createPostProcessing keeps EffectComposer at DPR resolution and UnrealBloomPass at half CSS resolution', () => {
  const dpr = 1.4;
  const renderer = createMockRenderer(dpr);
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(58, 16 / 9, 0.085, 1400);

  const { post, bloomPass, setSize } = createPostProcessing(renderer, scene, camera);

  // Preserve existing bloom parameters
  assert.equal(bloomPass.strength, 0.28);
  assert.equal(bloomPass.radius, 0.38);
  assert.equal(bloomPass.threshold, 1.2);

  // Resize to 1920x1080 at dpr = 1.4
  setSize(1920, 1080);

  // EffectComposer targets remain DPR-scaled (2688x1512) with 0 MSAA samples
  assert.equal(post.renderTarget1.width, 2688);
  assert.equal(post.renderTarget1.height, 1512);
  assert.equal(post.renderTarget2.width, 2688);
  assert.equal(post.renderTarget2.height, 1512);
  assert.equal(post.renderTarget1.samples, 0);
  assert.equal(post.renderTarget2.samples, 0);

  // UnrealBloomPass targets stay at half CSS resolution (960x540), NOT DPR-scaled (1344x756)
  assert.equal(bloomPass.renderTargetBright.width, 960);
  assert.equal(bloomPass.renderTargetBright.height, 540);

  const expectedMips = [
    [960, 540],
    [480, 270],
    [240, 135],
    [120, 68],
    [60, 34],
  ];
  assert.equal(bloomPass.nMips, expectedMips.length);
  for (let i = 0; i < expectedMips.length; i++) {
    const [expW, expH] = expectedMips[i];
    assert.equal(bloomPass.renderTargetsHorizontal[i].width, expW, `h[${i}] width`);
    assert.equal(bloomPass.renderTargetsHorizontal[i].height, expH, `h[${i}] height`);
    assert.equal(bloomPass.renderTargetsVertical[i].width, expW, `v[${i}] width`);
    assert.equal(bloomPass.renderTargetsVertical[i].height, expH, `v[${i}] height`);
    const invSize = bloomPass.separableBlurMaterials[i].uniforms.invSize.value;
    assert.ok(Math.abs(invSize.x - 1 / expW) < 1e-9, `mip ${i} invSize.x`);
    assert.ok(Math.abs(invSize.y - 1 / expH) < 1e-9, `mip ${i} invSize.y`);
  }

  // Calling EffectComposer.setSize directly must not re-scale bloom targets by pixelRatio
  post.setSize(1920, 1080);
  assert.equal(bloomPass.renderTargetBright.width, 960);
  assert.equal(bloomPass.renderTargetBright.height, 540);

  // Subsequent resizes (e.g. window resize or webglcontextrestored) update both cleanly
  setSize(1280, 720);
  assert.equal(Math.round(post.renderTarget1.width), 1792);
  assert.equal(Math.round(post.renderTarget1.height), 1008);
  assert.equal(bloomPass.renderTargetBright.width, 640);
  assert.equal(bloomPass.renderTargetBright.height, 360);
});

test('createPostProcessing never upscales bloom above the drawing buffer when devicePixelRatio is below 1', () => {
  const renderer = createMockRenderer(0.25);
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(58, 16 / 9, 0.085, 1400);

  const { post, bloomPass, setSize } = createPostProcessing(renderer, scene, camera);
  setSize(1440, 900);

  assert.equal(post.renderTarget1.width, 360);
  assert.equal(post.renderTarget1.height, 225);
  assert.equal(bloomPass.renderTargetBright.width, 180);
  assert.equal(bloomPass.renderTargetBright.height, 113);
});
