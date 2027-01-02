import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import * as THREE from 'three';
import { meetingScreens as meetingScreenDefs } from '../shared/navigation.js';
import { getZoneAtmospherePreset } from '../src/atmosphere-presets.js';
import { createMoodAtmosphereController } from '../src/city-batching.js';
import { GRAPHICS_PRESETS } from '../src/graphics.js';
import { createGroundRing } from '../src/ground-ring.js';
import { createPresentationScreens } from '../src/presentation-screens.js';
import { createVoiceRangeHalo } from '../src/voice-range-halo.js';
import { createWayfindingController } from '../src/wayfinding.js';
import {
  BLOOM_CONFIG,
  blitDepthToCanvas,
  createPostProcessing,
  firmament,
  hasVisibleMesh,
  RENDERER_OPTIONS,
  renderUiOverlayPass,
} from '../src/world.js';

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

  const { post, renderPass, bloomPass, outputPass, setSize } = createPostProcessing(
    renderer,
    scene,
    camera,
  );

  // Composer stays at 3 passes (RenderPass, UnrealBloomPass, OutputPass)
  assert.deepEqual(post.passes, [renderPass, bloomPass, outputPass]);

  // Calibrated bloom parameters: higher threshold, lower strength, tighter radius, wider soft knee
  assert.equal(bloomPass.strength, BLOOM_CONFIG.strength);
  assert.equal(bloomPass.radius, BLOOM_CONFIG.radius);
  assert.equal(bloomPass.threshold, BLOOM_CONFIG.threshold);
  assert.equal(bloomPass.highPassUniforms.smoothWidth.value, BLOOM_CONFIG.smoothWidth);
  assert.ok(bloomPass.threshold > 1.2, 'threshold should exceed legacy 1.20');
  assert.ok(bloomPass.strength < 0.28, 'strength should be reduced below legacy 0.28');
  assert.ok(bloomPass.radius < 0.38, 'radius should be tighter than legacy 0.38');
  assert.ok(
    bloomPass.highPassUniforms.smoothWidth.value > 0.01,
    'highPassUniforms.smoothWidth should widen the soft knee above Three.js default 0.01',
  );

  // Wide Gaussian mips (mips 3-5, indices 2-4) are attenuated to prevent full-frame bloom haze
  assert.equal(bloomPass.bloomTintColors.length, BLOOM_CONFIG.mipWeights.length);
  for (let i = 0; i < BLOOM_CONFIG.mipWeights.length; i++) {
    const expected = BLOOM_CONFIG.mipWeights[i];
    const tint = bloomPass.bloomTintColors[i];
    assert.ok(Math.abs(tint.x - expected) < 1e-9, `mip ${i} tint.x`);
    assert.ok(Math.abs(tint.y - expected) < 1e-9, `mip ${i} tint.y`);
    assert.ok(Math.abs(tint.z - expected) < 1e-9, `mip ${i} tint.z`);
  }
  assert.ok(
    bloomPass.bloomTintColors[2].x < 0.5 &&
      bloomPass.bloomTintColors[3].x < bloomPass.bloomTintColors[2].x &&
      bloomPass.bloomTintColors[4].x < bloomPass.bloomTintColors[3].x,
    'wide mips 3-5 must be progressively attenuated below 0.5',
  );
  assert.equal(
    bloomPass.compositeMaterial.uniforms.bloomTintColors.value,
    bloomPass.bloomTintColors,
    'compositeMaterial must reference attenuated bloomTintColors',
  );

  // Resize to 1920x1080 at dpr = 1.4
  setSize(1920, 1080);

  // EffectComposer targets remain DPR-scaled (2688x1512) with 0 MSAA samples and packed depth-stencil
  assert.equal(post.renderTarget1.width, 2688);
  assert.equal(post.renderTarget1.height, 1512);
  assert.equal(post.renderTarget2.width, 2688);
  assert.equal(post.renderTarget2.height, 1512);
  assert.equal(post.renderTarget1.samples, 0);
  assert.equal(post.renderTarget2.samples, 0);
  assert.equal(post.renderTarget1.stencilBuffer, true);
  assert.equal(post.renderTarget2.stencilBuffer, true);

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

test('createPostProcessing syncs EffectComposer pixelRatio across high, medium, low, and low-to-high preset transitions', () => {
  const renderer = createMockRenderer(1.4);
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(58, 16 / 9, 0.085, 1400);

  const { post, bloomPass, setSize } = createPostProcessing(renderer, scene, camera);

  // Start at high (1.4 DPR)
  setSize(1920, 1080);
  assert.equal(post.renderTarget1.width, 2688);
  assert.equal(post.renderTarget1.height, 1512);
  assert.equal(post.renderTarget2.width, 2688);
  assert.equal(post.renderTarget2.height, 1512);
  assert.equal(bloomPass.renderTargetBright.width, 960);
  assert.equal(bloomPass.renderTargetBright.height, 540);

  // high -> medium (1.0 DPR): composer shrinks from 2688x1512 to 1920x1080, bloom stays 960x540
  renderer.setPixelRatio(1.0);
  setSize(1920, 1080);
  assert.equal(post.renderTarget1.width, 1920);
  assert.equal(post.renderTarget1.height, 1080);
  assert.equal(post.renderTarget2.width, 1920);
  assert.equal(post.renderTarget2.height, 1080);
  assert.equal(bloomPass.renderTargetBright.width, 960);
  assert.equal(bloomPass.renderTargetBright.height, 540);
  assert.equal(bloomPass.renderTargetsHorizontal[0].width, 960);
  assert.equal(bloomPass.renderTargetsHorizontal[0].height, 540);
  assert.equal(bloomPass.renderTargetsVertical[0].width, 960);
  assert.equal(bloomPass.renderTargetsVertical[0].height, 540);

  // medium -> low (0.75 DPR, e.g. low preset with bloom override): composer 1440x810, bloom 720x405
  renderer.setPixelRatio(0.75);
  setSize(1920, 1080);
  assert.equal(post.renderTarget1.width, 1440);
  assert.equal(post.renderTarget1.height, 810);
  assert.equal(post.renderTarget2.width, 1440);
  assert.equal(post.renderTarget2.height, 810);
  assert.equal(bloomPass.renderTargetBright.width, 720);
  assert.equal(bloomPass.renderTargetBright.height, 405);
  assert.equal(bloomPass.renderTargetsHorizontal[0].width, 720);
  assert.equal(bloomPass.renderTargetsHorizontal[0].height, 405);
  assert.equal(bloomPass.renderTargetsVertical[0].width, 720);
  assert.equal(bloomPass.renderTargetsVertical[0].height, 405);
  const lowInvSize = bloomPass.separableBlurMaterials[0].uniforms.invSize.value;
  assert.ok(Math.abs(lowInvSize.x - 1 / 720) < 1e-9);
  assert.ok(Math.abs(lowInvSize.y - 1 / 405) < 1e-9);

  // low -> high (1.4 DPR): composer scales back up to 2688x1512, bloom restores to 960x540
  renderer.setPixelRatio(1.4);
  setSize(1920, 1080);
  assert.equal(post.renderTarget1.width, 2688);
  assert.equal(post.renderTarget1.height, 1512);
  assert.equal(post.renderTarget2.width, 2688);
  assert.equal(post.renderTarget2.height, 1512);
  assert.equal(bloomPass.renderTargetBright.width, 960);
  assert.equal(bloomPass.renderTargetBright.height, 540);

  // Direct EffectComposer.setSize still must not re-scale bloom targets by pixelRatio
  post.setSize(1920, 1080);
  assert.equal(bloomPass.renderTargetBright.width, 960);
  assert.equal(bloomPass.renderTargetBright.height, 540);
});

test('createPostProcessing.dispose frees composer, passes, and all 13 render targets', () => {
  const renderer = createMockRenderer(1.4);
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(58, 16 / 9, 0.085, 1400);

  const pp = createPostProcessing(renderer, scene, camera);
  const { post, renderPass, bloomPass, outputPass, setSize, dispose } = pp;
  assert.equal(typeof dispose, 'function');

  setSize(1920, 1080);

  const allTargets = [
    post.renderTarget1,
    post.renderTarget2,
    bloomPass.renderTargetBright,
    ...bloomPass.renderTargetsHorizontal,
    ...bloomPass.renderTargetsVertical,
  ];
  assert.equal(allTargets.length, 13);

  let disposedTargets = 0;
  for (const rt of allTargets) {
    rt.addEventListener('dispose', () => {
      disposedTargets += 1;
    });
  }

  const calls = [];
  const origPostDispose = post.dispose.bind(post);
  post.dispose = () => {
    calls.push('post');
    origPostDispose();
  };
  const origBloomDispose = bloomPass.dispose.bind(bloomPass);
  bloomPass.dispose = () => {
    calls.push('bloomPass');
    origBloomDispose();
  };
  const origOutputDispose = outputPass.dispose.bind(outputPass);
  outputPass.dispose = () => {
    calls.push('outputPass');
    origOutputDispose();
  };
  const origRenderDispose = renderPass.dispose?.bind(renderPass);
  renderPass.dispose = () => {
    calls.push('renderPass');
    origRenderDispose?.();
  };

  dispose();

  assert.deepEqual(calls, ['post', 'bloomPass', 'outputPass', 'renderPass']);
  assert.equal(disposedTargets, 13, 'all 13 post-processing render targets must be disposed');
});

test('createWorld manages postProcessing lazily and disposes targets when bloom is disabled', () => {
  const source = readFileSync(new URL('../src/world.js', import.meta.url), 'utf8');
  const createWorldStart = source.indexOf('export function createWorld(');
  assert.ok(createWorldStart !== -1, 'expected createWorld in src/world.js');
  const createWorldBody = source.slice(createWorldStart);

  // Must not eagerly allocate postProcessing on startup
  assert.doesNotMatch(
    createWorldBody,
    /const\s+postProcessing\s*=\s*createPostProcessing\(/,
    'createWorld must not eagerly construct postProcessing unconditionally',
  );
  assert.match(createWorldBody, /let\s+postProcessing\s*=\s*null;/);

  // resize() must guard postProcessing creation/sizing behind graphics.bloom
  const resizeMatch = createWorldBody.match(/function resize\(\)\s*\{[\s\S]*?\n {2}\}/);
  assert.ok(resizeMatch, 'expected resize() in createWorld');
  assert.match(
    resizeMatch[0],
    /if\s*\(\s*graphics\.bloom\s*\)\s*\{[\s\S]*?postProcessing\.setSize\(width,\s*height\)/,
    'resize() must only size postProcessing when graphics.bloom is true',
  );

  // setGraphicsQuality() must dispose postProcessing when bloom is turned off and sync active bloom settings
  const setQualityMatch = createWorldBody.match(
    /setGraphicsQuality\(next = \{\}\)\s*\{[\s\S]*?\n {4}\},/,
  );
  assert.ok(setQualityMatch, 'expected setGraphicsQuality() in createWorld');
  assert.match(
    setQualityMatch[0],
    /if\s*\(\s*!graphics\.bloom\s*\)\s*\{[\s\S]*?disposePostProcessing\(\)/,
    'setGraphicsQuality() must dispose postProcessing when bloom is disabled',
  );
  assert.match(
    setQualityMatch[0],
    /postProcessing\.setBloomSettings\(graphics\)/,
    'setGraphicsQuality() must sync per-preset bloom parameters on an active bloomPass',
  );

  // personalLight must use calibrated close-range intensity (< 3.2) and steeper decay (> 1.6)
  const personalLightMatch = createWorldBody.match(
    /const\s+personalLight\s*=\s*new\s+THREE\.PointLight\(\s*['"]#ffb652['"]\s*,\s*([0-9.]+)\s*,\s*([0-9.]+)\s*,\s*([0-9.]+)\s*\)/,
  );
  assert.ok(personalLightMatch, 'expected personalLight PointLight in createWorld');
  assert.ok(
    Number(personalLightMatch[1]) < 3.2,
    `expected calibrated personalLight intensity < 3.2, got ${personalLightMatch[1]}`,
  );
  assert.ok(
    Number(personalLightMatch[3]) > 1.6,
    `expected calibrated personalLight decay > 1.6, got ${personalLightMatch[3]}`,
  );

  // renderScene() and captureFrame() must lazily ensure postProcessing when bloom is true
  const renderSceneMatch = createWorldBody.match(/function renderScene\(dt\)\s*\{[\s\S]*?\n {2}\}/);
  assert.ok(renderSceneMatch, 'expected renderScene() in createWorld');
  assert.match(
    renderSceneMatch[0],
    /if\s*\(\s*graphics\.bloom\s*\)\s*\{\s*ensurePostProcessing\(\)\.post\.render\(dt\);/,
  );
  assert.match(renderSceneMatch[0], /renderer\.render\(scene,\s*camera\)/);

  const captureFrameMatch = createWorldBody.match(/captureFrame\(\)\s*\{[\s\S]*?\n {4}\},/);
  assert.ok(captureFrameMatch, 'expected captureFrame() in createWorld');
  assert.match(
    captureFrameMatch[0],
    /if\s*\(\s*graphics\.bloom\s*\)\s*\{\s*ensurePostProcessing\(\)\.post\.render\(0\);/,
  );
  assert.match(captureFrameMatch[0], /renderer\.render\(scene,\s*camera\)/);
});

test('firmament sky dome enables ACESFilmic tone mapping for bloom-on and bloom-off parity', () => {
  const sky = firmament();
  assert.equal(sky.material.toneMapped, true, 'firmament ShaderMaterial must set toneMapped: true');

  const fs = sky.material.fragmentShader;
  const toneIdx = fs.indexOf('#include <tonemapping_fragment>');
  const colorIdx = fs.indexOf('#include <colorspace_fragment>');
  assert.ok(toneIdx !== -1, 'firmament fragmentShader must include tonemapping_fragment');
  assert.ok(colorIdx !== -1, 'firmament fragmentShader must include colorspace_fragment');
  assert.ok(
    toneIdx < colorIdx,
    'firmament fragmentShader must apply tonemapping_fragment before colorspace_fragment',
  );

  const source = readFileSync(new URL('../src/world.js', import.meta.url), 'utf8');
  assert.match(
    source,
    /renderer\.toneMapping\s*=\s*THREE\.ACESFilmicToneMapping\s*;/,
    'createWorld must keep THREE.ACESFilmicToneMapping for direct and OutputPass parity',
  );
});

test('createPostProcessing applies per-preset bloom parameters and updates active bloomPass via setBloomSettings', () => {
  const renderer = createMockRenderer(1.0);
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(58, 16 / 9, 0.25, 1400);

  const { bloomPass, setBloomSettings, dispose } = createPostProcessing(
    renderer,
    scene,
    camera,
    GRAPHICS_PRESETS.medium,
  );

  assert.equal(bloomPass.strength, GRAPHICS_PRESETS.medium.bloomStrength);
  assert.equal(bloomPass.radius, GRAPHICS_PRESETS.medium.bloomRadius);
  assert.equal(bloomPass.threshold, GRAPHICS_PRESETS.medium.bloomThreshold);
  assert.ok(
    GRAPHICS_PRESETS.medium.bloomThreshold > GRAPHICS_PRESETS.high.bloomThreshold,
    'medium preset should use a stricter bloom threshold than high',
  );

  setBloomSettings(GRAPHICS_PRESETS.high);
  assert.equal(bloomPass.strength, GRAPHICS_PRESETS.high.bloomStrength);
  assert.equal(bloomPass.radius, GRAPHICS_PRESETS.high.bloomRadius);
  assert.equal(bloomPass.threshold, GRAPHICS_PRESETS.high.bloomThreshold);

  setBloomSettings(GRAPHICS_PRESETS.low);
  assert.equal(bloomPass.strength, GRAPHICS_PRESETS.low.bloomStrength);
  assert.equal(bloomPass.radius, GRAPHICS_PRESETS.low.bloomRadius);
  assert.equal(bloomPass.threshold, GRAPHICS_PRESETS.low.bloomThreshold);

  dispose();
});

test('Gothic hall mood scales active bloomPass relative to medium/high presets and restores exact outdoor values on exit', () => {
  const renderer = createMockRenderer(1.0);
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(58, 16 / 9, 0.25, 1400);
  const hemiLight = new THREE.HemisphereLight('#c4a0f5', '#7e3b76', 1.14);
  const personalLight = new THREE.PointLight('#ffb652', 2.1, 16, 1.85);

  const { bloomPass, dispose } = createPostProcessing(
    renderer,
    scene,
    camera,
    GRAPHICS_PRESETS.medium,
  );

  const controller = createMoodAtmosphereController({
    scene: { fog: new THREE.FogExp2('#251858', 0.0024) },
    hemiLight,
    personalLight,
    altitudeFogStrength: { value: 0 },
    updateAtmosphericFogUniforms: () => {},
    sharedFogUniforms: {},
  });
  const cameraDir = new THREE.Vector3(0, 0, -1);
  const gothicBloom = getZoneAtmospherePreset('gothic_hall').bloom;
  const expectedGothicBloom = (preset) => ({
    strength: preset.bloomStrength * gothicBloom.strengthScale,
    radius: preset.bloomRadius * gothicBloom.radiusScale,
    threshold: Math.max(
      gothicBloom.minThreshold,
      preset.bloomThreshold + gothicBloom.thresholdOffset,
    ),
  });

  // Entering Gothic Hall on medium vs high yields distinct preset-relative indoor targets
  const mediumTarget = expectedGothicBloom(GRAPHICS_PRESETS.medium);
  controller.step('gothic_hall', { floor: 0.9 }, cameraDir, 1, bloomPass, GRAPHICS_PRESETS.medium);
  const mediumIndoor = {
    strength: bloomPass.strength,
    radius: bloomPass.radius,
    threshold: bloomPass.threshold,
  };
  assert.equal(mediumIndoor.strength, mediumTarget.strength);
  assert.equal(mediumIndoor.radius, mediumTarget.radius);
  assert.equal(mediumIndoor.threshold, mediumTarget.threshold);

  const highTarget = expectedGothicBloom(GRAPHICS_PRESETS.high);
  controller.step('gothic_hall', { floor: 0.9 }, cameraDir, 1, bloomPass, GRAPHICS_PRESETS.high);
  const highIndoor = {
    strength: bloomPass.strength,
    radius: bloomPass.radius,
    threshold: bloomPass.threshold,
  };
  assert.equal(highIndoor.strength, highTarget.strength);
  assert.equal(highIndoor.radius, highTarget.radius);
  assert.equal(highIndoor.threshold, highTarget.threshold);

  assert.ok(mediumIndoor.threshold > highIndoor.threshold);
  assert.ok(mediumIndoor.strength < highIndoor.strength);

  // Exiting restores exact outdoor preset values for both medium and high
  controller.step('outdoor', { floor: 0.9 }, cameraDir, 1, bloomPass, GRAPHICS_PRESETS.medium);
  assert.equal(bloomPass.strength, GRAPHICS_PRESETS.medium.bloomStrength);
  assert.equal(bloomPass.radius, GRAPHICS_PRESETS.medium.bloomRadius);
  assert.equal(bloomPass.threshold, GRAPHICS_PRESETS.medium.bloomThreshold);

  controller.step('outdoor', { floor: 0.9 }, cameraDir, 1, bloomPass, GRAPHICS_PRESETS.high);
  assert.equal(bloomPass.strength, GRAPHICS_PRESETS.high.bloomStrength);
  assert.equal(bloomPass.radius, GRAPHICS_PRESETS.high.bloomRadius);
  assert.equal(bloomPass.threshold, GRAPHICS_PRESETS.high.bloomThreshold);

  // Low preset keeps bloom disabled by default and tolerates a null bloomPass
  assert.equal(GRAPHICS_PRESETS.low.bloom, false);
  assert.doesNotThrow(() =>
    controller.step('gothic_hall', { floor: 0.9 }, cameraDir, 1, null, GRAPHICS_PRESETS.low),
  );

  dispose();
});

test('createPostProcessing injects inline IGN dithering into OutputPass after sRGBTransferOETF with zero extra passes or targets', () => {
  const renderer = createMockRenderer(1.4);
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(58, 16 / 9, 0.085, 1400);

  const { post, renderPass, bloomPass, outputPass, setSize } = createPostProcessing(
    renderer,
    scene,
    camera,
  );
  setSize(1920, 1080);

  // Zero extra passes or render targets
  assert.equal(post.passes.length, 3);
  assert.deepEqual(post.passes, [renderPass, bloomPass, outputPass]);
  const allTargets = [
    post.renderTarget1,
    post.renderTarget2,
    bloomPass.renderTargetBright,
    ...bloomPass.renderTargetsHorizontal,
    ...bloomPass.renderTargetsVertical,
  ];
  assert.equal(allTargets.length, 13);

  const fs = outputPass.material.fragmentShader;
  assert.match(
    fs,
    /float\s+ignDither\s*\(\s*vec2\s+p\s*\)/,
    'OutputPass fragmentShader must define self-contained ignDither(vec2 p)',
  );
  assert.ok(
    !fs.includes('#include <dithering_pars_fragment>') &&
      !fs.includes('#include <dithering_fragment>'),
    'OutputPass RawShaderMaterial must not rely on Three.js dithering chunks or defines',
  );
  assert.equal(
    outputPass.material.defines?.DITHERING,
    undefined,
    'OutputPass must not rely on material.defines.DITHERING (reset on tone-mapping updates)',
  );

  const srgbIdx = fs.indexOf('sRGBTransferOETF');
  const ditherApplyMatch = fs.match(
    /gl_FragColor\.rgb\s*=\s*clamp\(\s*gl_FragColor\.rgb\s*\+\s*\(\s*ignDither\(\s*gl_FragCoord\.xy\s*\)\s*-\s*0\.5\s*\)\s*\/\s*255\.0\s*,\s*0\.0\s*,\s*1\.0\s*\)\s*;/,
  );
  assert.ok(srgbIdx !== -1, 'OutputPass fragmentShader must retain sRGBTransferOETF');
  assert.ok(
    ditherApplyMatch,
    'OutputPass fragmentShader must apply clamped +-0.5/255.0 IGN dithering',
  );
  assert.ok(
    ditherApplyMatch.index > srgbIdx,
    'OutputPass IGN dithering must execute after sRGBTransferOETF',
  );
  const srgbEndifIdx = fs.indexOf('#endif', srgbIdx);
  assert.ok(
    srgbEndifIdx !== -1 && ditherApplyMatch.index > srgbEndifIdx,
    'OutputPass IGN dithering must execute after the #ifdef SRGB_TRANSFER block closes',
  );
});

test('createMergedBatchMaterial and createWorld enable direct-path dithering on opaque fogged city materials', async () => {
  const { optimizeInstancingAsync } = await import('../src/city-batching.js');
  const root = new THREE.Group();
  const matA = new THREE.MeshStandardMaterial({ color: 0x334455, roughness: 0.7, metalness: 0.1 });
  const matB = new THREE.MeshStandardMaterial({ color: 0x664477, roughness: 0.7, metalness: 0.1 });
  const geo = new THREE.BoxGeometry(1, 1, 1);
  root.add(new THREE.Mesh(geo, matA), new THREE.Mesh(geo, matB));

  await optimizeInstancingAsync(root);
  const mergedMaterials = [];
  root.traverse((obj) => {
    if (obj.isMesh && obj.material?.userData?.mergedBatchMaterial) {
      mergedMaterials.push(obj.material);
    }
  });
  assert.ok(mergedMaterials.length > 0, 'expected at least one merged batch material');
  for (const mat of mergedMaterials) {
    assert.equal(mat.dithering, true, 'merged batch material must enable dithering');
  }

  const worldSource = readFileSync(new URL('../src/world.js', import.meta.url), 'utf8');
  const compileIdx = worldSource.indexOf('renderer.compile(scene, camera);');
  const syncIdx = worldSource.lastIndexOf('syncDirectDithering();', compileIdx);
  assert.ok(
    syncIdx !== -1 && compileIdx !== -1 && syncIdx < compileIdx,
    'createWorld must sync direct-path dithering on city materials before renderer.compile',
  );
});

test('hasVisibleMesh detects visible meshes and skips empty or hidden subtrees', () => {
  const uiScene = new THREE.Scene();
  assert.equal(hasVisibleMesh(uiScene), false, 'empty uiScene has no visible meshes');

  const hiddenGroup = new THREE.Group();
  hiddenGroup.visible = false;
  const hiddenChild = new THREE.Mesh(
    new THREE.PlaneGeometry(1, 1),
    new THREE.MeshBasicMaterial({ toneMapped: false, fog: false }),
  );
  hiddenGroup.add(hiddenChild);
  uiScene.add(hiddenGroup);
  assert.equal(hasVisibleMesh(uiScene), false, 'hidden ancestor group skips child mesh');

  hiddenGroup.visible = true;
  hiddenChild.visible = false;
  assert.equal(hasVisibleMesh(uiScene), false, 'hidden leaf mesh is skipped');

  hiddenChild.visible = true;
  assert.equal(hasVisibleMesh(uiScene), true, 'visible leaf mesh under visible group is detected');

  hiddenChild.geometry.dispose();
  hiddenChild.material.dispose();
});

test('renderUiOverlayPass skips when empty, blits depth when bloom is on, orders after OutputPass, and restores autoClear in finally', () => {
  const uiScene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(58, 16 / 9, 0.085, 1400);
  const events = [];
  const srcFb = { id: 'rt-fb' };
  const readTarget = new THREE.WebGLRenderTarget(1280, 720);
  const writeTarget = new THREE.WebGLRenderTarget(1280, 720);

  const gl = {
    READ_FRAMEBUFFER: 0x8ca8,
    DRAW_FRAMEBUFFER: 0x8ca9,
    FRAMEBUFFER: 0x8d40,
    DEPTH_BUFFER_BIT: 0x0100,
    NEAREST: 0x2600,
    drawingBufferWidth: 1280,
    drawingBufferHeight: 720,
    bindFramebuffer(target, fb) {
      events.push(['gl.bindFramebuffer', target, fb]);
    },
    blitFramebuffer(sx0, sy0, sx1, sy1, dx0, dy0, dx1, dy1, mask, filter) {
      events.push(['gl.blitFramebuffer', sx0, sy0, sx1, sy1, dx0, dy0, dx1, dy1, mask, filter]);
    },
  };

  let renderAutoClearValue = null;
  let shouldThrow = false;
  const renderer = {
    autoClear: true,
    capabilities: { isWebGL2: true },
    getContext: () => gl,
    properties: {
      get: (target) => (target === writeTarget ? { __webglFramebuffer: srcFb } : {}),
    },
    state: {
      setScissorTest(enabled) {
        events.push(['setScissorTest', enabled]);
      },
      bindFramebuffer(target, fb) {
        events.push(['state.bindFramebuffer', target, fb]);
      },
    },
    setRenderTarget(target) {
      events.push(['setRenderTarget', target]);
    },
    render(sceneArg, camArg) {
      renderAutoClearValue = renderer.autoClear;
      events.push(['render', sceneArg, camArg]);
      if (shouldThrow) throw new Error('simulated overlay render failure');
    },
  };

  const postProcessing = {
    post: { readBuffer: readTarget, writeBuffer: writeTarget },
    outputPass: { needsSwap: true },
  };

  // 1. Empty uiScene skips overlay pass completely
  assert.equal(
    renderUiOverlayPass({ renderer, uiScene, camera, bloom: true, postProcessing }),
    false,
  );
  assert.equal(events.length, 0);
  assert.equal(renderer.autoClear, true);

  // Add a visible mesh to uiScene
  const mesh = new THREE.Mesh(
    new THREE.PlaneGeometry(1, 1),
    new THREE.MeshBasicMaterial({ toneMapped: false, fog: false }),
  );
  uiScene.add(mesh);

  // 2. Bloom on: blits depth from post.writeBuffer to default framebuffer, then renders uiScene with autoClear=false
  assert.equal(
    renderUiOverlayPass({ renderer, uiScene, camera, bloom: true, postProcessing }),
    true,
  );
  assert.equal(renderAutoClearValue, false, 'renderer.autoClear must be false during overlay draw');
  assert.equal(renderer.autoClear, true, 'renderer.autoClear must be restored to true after draw');
  assert.deepEqual(events, [
    ['setRenderTarget', null],
    ['setScissorTest', false],
    ['state.bindFramebuffer', gl.READ_FRAMEBUFFER, srcFb],
    ['state.bindFramebuffer', gl.DRAW_FRAMEBUFFER, null],
    ['gl.blitFramebuffer', 0, 0, 1280, 720, 0, 0, 1280, 720, gl.DEPTH_BUFFER_BIT, gl.NEAREST],
    ['state.bindFramebuffer', gl.FRAMEBUFFER, null],
    ['render', uiScene, camera],
  ]);

  // 3. Bloom off: renders uiScene directly without depth blit
  events.length = 0;
  renderAutoClearValue = null;
  assert.equal(
    renderUiOverlayPass({ renderer, uiScene, camera, bloom: false, postProcessing: null }),
    true,
  );
  assert.equal(renderAutoClearValue, false);
  assert.equal(renderer.autoClear, true);
  assert.deepEqual(events, [
    ['setRenderTarget', null],
    ['render', uiScene, camera],
  ]);

  // 4. Error in renderer.render still restores renderer.autoClear = true via finally
  shouldThrow = true;
  assert.throws(
    () => renderUiOverlayPass({ renderer, uiScene, camera, bloom: false, postProcessing: null }),
    /simulated overlay render failure/,
  );
  assert.equal(renderer.autoClear, true, 'autoClear must restore to true even when render throws');

  // 5. blitDepthToCanvas safely returns false when WebGL2 or framebuffer is unavailable
  assert.equal(blitDepthToCanvas({ capabilities: { isWebGL2: false } }, writeTarget), false);
  assert.equal(blitDepthToCanvas(renderer, readTarget), false);

  mesh.geometry.dispose();
  mesh.material.dispose();
  readTarget.dispose();
  writeTarget.dispose();
});

test('all four 3D UI modules disable toneMapped and fog on every MeshBasicMaterial and wayfinding mounts beacons onto uiScene', () => {
  // 1. Ground ring (including chevron)
  const groundRing = createGroundRing();
  let groundRingMeshes = 0;
  groundRing.group.traverse((obj) => {
    if (obj.isMesh) {
      groundRingMeshes += 1;
      assert.equal(obj.material.toneMapped, false, `${obj.name} must disable toneMapped`);
      assert.equal(obj.material.fog, false, `${obj.name} must disable fog`);
    }
  });
  assert.equal(groundRingMeshes, 2, 'expected consolidated ground ring disc + chevron (2 meshes)');
  groundRing.dispose();

  // 2. Voice range halo
  const halo = createVoiceRangeHalo();
  let haloMeshes = 0;
  halo.group.traverse((obj) => {
    if (obj.isMesh) {
      haloMeshes += 1;
      assert.equal(obj.material.toneMapped, false, `${obj.name} must disable toneMapped`);
      assert.equal(obj.material.fog, false, `${obj.name} must disable fog`);
    }
  });
  assert.equal(haloMeshes, 1, 'expected consolidated 1-mesh voice range halo');
  halo.dispose();

  // 3. Presentation screens
  const prevDoc = globalThis.document;
  globalThis.document = {
    createElement() {
      const noop = () => {};
      return {
        width: 0,
        height: 0,
        getContext: () => ({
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
        }),
      };
    },
  };
  try {
    const screenScene = new THREE.Scene();
    const screens = createPresentationScreens(screenScene, [
      { spotId: 'council-room', x: 0, y: 2, north: 10 },
    ]);
    assert.equal(screenScene.children.length, 1);
    const screenMesh = screenScene.children[0];
    assert.equal(
      screenMesh.material.toneMapped,
      false,
      'presentation screen must disable toneMapped',
    );
    assert.equal(screenMesh.material.fog, false, 'presentation screen must disable fog');
    screens.dispose();
  } finally {
    if (prevDoc === undefined) delete globalThis.document;
    else globalThis.document = prevDoc;
  }

  // 4. Wayfinding beacon mounts onto uiScene and disables toneMapped + fog on all 4 meshes
  const mainScene = new THREE.Scene();
  const uiScene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(58, 16 / 9, 0.085, 1400);
  const wayfinding = createWayfindingController({
    doc: { getElementById: () => null },
    getSelf: () => ({ x: 0, north: 0, floor: 0 }),
    getOthers: () => new Map(),
    blockedPeers: new Set(),
    getWorld: () => ({
      getBeaconHost: () => ({
        scene: mainScene,
        uiScene,
        camera,
        getViewport: () => ({ width: 800, height: 600 }),
      }),
    }),
    getDistrictMap: () => null,
    ensureDistrictMap: () => Promise.resolve(null),
    isPhotoMode: () => false,
    isRiding: () => false,
    isSitting: () => false,
    clearSitting: () => {},
    areaFor: () => null,
    showToast: () => {},
    announcer: { announcePolite() {} },
    requestTeleport: () => {},
    onFollowUIUpdate: () => {},
    onAngleChanged: () => {},
    onPlaceUpdate: () => {},
  });
  wayfinding.handleWaypointChange({
    kind: 'place',
    id: 'plaza',
    title: 'Plaza',
    x: 5,
    north: 12,
    floor: 0,
  });
  assert.equal(mainScene.children.length, 0, 'beacon must not mount onto main scene');
  assert.equal(uiScene.children.length, 1, 'beacon must mount onto uiScene');
  let beaconMeshes = 0;
  uiScene.children[0].traverse((obj) => {
    if (obj.isMesh) {
      beaconMeshes += 1;
      assert.equal(obj.material.toneMapped, false, 'beacon mesh must disable toneMapped');
      assert.equal(obj.material.fog, false, 'beacon mesh must disable fog');
    }
  });
  assert.equal(beaconMeshes, 4, 'expected beam, core, ring, and diamond beacon meshes');
  wayfinding.dispose();
  assert.equal(uiScene.children.length, 0, 'disposing wayfinding removes beacon from uiScene');
});

test('createWorld wires uiScene overlay pass in renderScene, captureFrame, and webglcontextrestored', () => {
  const source = readFileSync(new URL('../src/world.js', import.meta.url), 'utf8');
  const createWorldBody = source.slice(source.indexOf('export function createWorld('));

  assert.match(createWorldBody, /const\s+uiScene\s*=\s*new\s+THREE\.Scene\(\)/);
  assert.match(createWorldBody, /createLazyPresentationScreens\(\s*uiScene,/);
  assert.match(createWorldBody, /uiScene\.add\(\s*voiceRangeHalo\.group\s*\)/);
  assert.match(createWorldBody, /uiScene\.add\(\s*groundRing\.group\s*\)/);
  assert.match(createWorldBody, /return\s*\{\s*scene,\s*uiScene,\s*camera,/);

  const renderSceneMatch = createWorldBody.match(/function renderScene\(dt\)\s*\{[\s\S]*?\n {2}\}/);
  assert.ok(renderSceneMatch);
  assert.match(renderSceneMatch[0], /renderUiOverlay\(\)/);

  const captureFrameMatch = createWorldBody.match(/captureFrame\(\)\s*\{[\s\S]*?\n {4}\},/);
  assert.ok(captureFrameMatch);
  assert.match(captureFrameMatch[0], /renderUiOverlay\(\)/);

  const restoreMatch = createWorldBody.match(/function onContextRestored\(\)\s*\{[\s\S]*?\n {2}\}/);
  assert.ok(restoreMatch);
  assert.match(restoreMatch[0], /renderer\.compile\(\s*uiScene,\s*camera\s*\)/);
});

test('createPresentationScreens culls mesh.visible by viewer range and active spot so renderUiOverlayPass skips out-of-range frames', () => {
  const prevDoc = globalThis.document;
  const drawCounts = [];
  globalThis.document = {
    createElement(tag) {
      assert.equal(tag, 'canvas');
      const idx = drawCounts.length;
      drawCounts.push(0);
      const noop = () => {};
      return {
        width: 0,
        height: 0,
        getContext: () => ({
          createLinearGradient: () => ({ addColorStop: noop }),
          fillRect() {
            drawCounts[idx] += 1;
          },
          strokeRect: noop,
          fillText: noop,
          measureText: (text) => ({ width: String(text ?? '').length * 10 }),
          drawImage: noop,
          fillStyle: '',
          strokeStyle: '',
          lineWidth: 1,
          font: '',
        }),
      };
    },
  };

  try {
    // 1. Default (deferOffscreen omitted) preserves always-visible behavior
    const defaultScene = new THREE.Scene();
    const defaultScreens = createPresentationScreens(defaultScene, meetingScreenDefs);
    assert.equal(defaultScene.children.length, 2);
    assert.equal(
      defaultScene.children.every((mesh) => mesh.visible === true),
      true,
      'default presentation screens without deferOffscreen must initialize visible',
    );
    assert.equal(hasVisibleMesh(defaultScene), true);
    defaultScreens.dispose();

    // 2. deferOffscreen: true initializes both screen meshes hidden before adding to uiScene
    const uiScene = new THREE.Scene();
    const addVisibilitySnapshots = [];
    const origAdd = uiScene.add.bind(uiScene);
    uiScene.add = (...objects) => {
      for (const obj of objects) addVisibilitySnapshots.push(obj.visible);
      return origAdd(...objects);
    };

    const camera = new THREE.PerspectiveCamera(58, 16 / 9, 0.085, 1400);
    const srcFb = { id: 'rt-fb' };
    const readTarget = new THREE.WebGLRenderTarget(2688, 1512);
    const writeTarget = new THREE.WebGLRenderTarget(2688, 1512);
    let blitCalls = 0;
    let renderCalls = 0;
    const gl = {
      READ_FRAMEBUFFER: 0x8ca8,
      DRAW_FRAMEBUFFER: 0x8ca9,
      FRAMEBUFFER: 0x8d40,
      DEPTH_BUFFER_BIT: 0x0100,
      NEAREST: 0x2600,
      drawingBufferWidth: 2688,
      drawingBufferHeight: 1512,
      bindFramebuffer() {},
      blitFramebuffer() {
        blitCalls += 1;
      },
    };
    const renderer = {
      autoClear: true,
      capabilities: { isWebGL2: true },
      getContext: () => gl,
      properties: {
        get: (target) => (target === writeTarget ? { __webglFramebuffer: srcFb } : {}),
      },
      state: { setScissorTest() {}, bindFramebuffer() {} },
      setRenderTarget() {},
      render() {
        renderCalls += 1;
      },
    };
    const postProcessing = {
      post: { readBuffer: readTarget, writeBuffer: writeTarget },
      outputPass: { needsSwap: true },
    };

    const drawOffset = drawCounts.length;
    const screens = createPresentationScreens(uiScene, meetingScreenDefs, {
      deferOffscreen: true,
    });
    assert.equal(uiScene.children.length, 2);
    assert.deepEqual(
      addVisibilitySnapshots,
      [false, false],
      'deferOffscreen screens must set mesh.visible = false before scene.add(mesh)',
    );
    const [consejoMesh, miradorMesh] = uiScene.children;
    const consejoMount = meetingScreenDefs[0];
    const consejoFloor = consejoMount.y - 2.55;
    assert.equal(consejoMesh.visible, false);
    assert.equal(miradorMesh.visible, false);
    assert.equal(drawCounts[drawOffset], 0, 'deferred consejo canvas must not draw while hidden');
    assert.equal(
      drawCounts[drawOffset + 1],
      0,
      'deferred mirador canvas must not draw while hidden',
    );
    assert.equal(hasVisibleMesh(uiScene), false);
    assert.equal(
      renderUiOverlayPass({ renderer, uiScene, camera, bloom: true, postProcessing }),
      false,
    );
    assert.equal(
      renderUiOverlayPass({ renderer, uiScene, camera, bloom: false, postProcessing: null }),
      false,
    );
    assert.equal(blitCalls, 0);
    assert.equal(renderCalls, 0);

    const hiddenSlideMeta = screens.getSlide(consejoMount.spotId);

    // 3. Out-of-range viewer positions (spawn, >40m horizontal same floor, >2.4m vertical same x/north)
    const outOfRangePositions = [
      { x: 0, north: 3, floor: 0 },
      { x: consejoMount.x, north: consejoMount.north - 50.14, floor: consejoFloor },
      { x: consejoMount.x, north: consejoMount.north, floor: consejoFloor + 8.6 },
    ];
    for (const pos of outOfRangePositions) {
      screens.setViewer(pos);
      assert.equal(consejoMesh.visible, false);
      assert.equal(miradorMesh.visible, false);
      assert.equal(hasVisibleMesh(uiScene), false);
      assert.equal(
        renderUiOverlayPass({ renderer, uiScene, camera, bloom: true, postProcessing }),
        false,
      );
      assert.equal(
        renderUiOverlayPass({ renderer, uiScene, camera, bloom: false, postProcessing: null }),
        false,
      );
    }
    assert.equal(blitCalls, 0, 'out-of-range viewer must trigger 0 depth blits');
    assert.equal(renderCalls, 0, 'out-of-range viewer must trigger 0 uiScene renders');
    assert.equal(drawCounts[drawOffset], 0);
    assert.equal(drawCounts[drawOffset + 1], 0);

    // 4. Entering Casa del Consejo range unhides only consejoMesh, flushes dirty canvas, and renders overlay pass
    screens.setViewer({ x: consejoMount.x, north: consejoMount.north - 5, floor: consejoFloor });
    assert.equal(consejoMesh.visible, true);
    assert.equal(miradorMesh.visible, false);
    assert.equal(
      drawCounts[drawOffset],
      1,
      'entering range must flush pending dirty canvas redraw',
    );
    assert.equal(drawCounts[drawOffset + 1], 0, 'out-of-range mirador canvas must stay deferred');
    assert.deepEqual(
      screens.getSlide(consejoMount.spotId),
      hiddenSlideMeta,
      'getSlide metadata must be identical whether hidden or visible',
    );
    assert.equal(hasVisibleMesh(uiScene), true);
    assert.equal(
      renderUiOverlayPass({ renderer, uiScene, camera, bloom: true, postProcessing }),
      true,
    );
    assert.equal(blitCalls, 1);
    assert.equal(renderCalls, 1);
    assert.equal(
      renderUiOverlayPass({ renderer, uiScene, camera, bloom: false, postProcessing: null }),
      true,
    );
    assert.equal(blitCalls, 1, 'Low preset (bloom: false) skips depth blit');
    assert.equal(renderCalls, 2);

    // 5. Activating mirador spot while viewer is out of range unhides mirador and flushes its canvas
    screens.setViewer({ x: 0, north: 3, floor: 0 });
    assert.equal(consejoMesh.visible, false);
    assert.equal(miradorMesh.visible, false);
    assert.equal(hasVisibleMesh(uiScene), false);

    screens.setActiveSpot(meetingScreenDefs[1].spotId);
    assert.equal(consejoMesh.visible, false);
    assert.equal(miradorMesh.visible, true);
    assert.equal(drawCounts[drawOffset + 1], 1, 'setActiveSpot must flush pending dirty canvas');
    assert.equal(hasVisibleMesh(uiScene), true);
    assert.equal(
      renderUiOverlayPass({ renderer, uiScene, camera, bloom: true, postProcessing }),
      true,
    );
    assert.equal(blitCalls, 2);
    assert.equal(renderCalls, 3);

    // 6. setViewer(null) hides non-active screens while keeping the active spot visible
    screens.setViewer({ x: consejoMount.x, north: consejoMount.north - 5, floor: consejoFloor });
    assert.equal(consejoMesh.visible, true);
    assert.equal(miradorMesh.visible, true);

    screens.setViewer(null);
    assert.equal(consejoMesh.visible, false, 'setViewer(null) must hide non-active screens');
    assert.equal(miradorMesh.visible, true, 'setViewer(null) must keep the active spot visible');

    screens.setActiveSpot(null);
    assert.equal(consejoMesh.visible, false);
    assert.equal(miradorMesh.visible, false);
    assert.equal(hasVisibleMesh(uiScene), false);
    assert.equal(
      renderUiOverlayPass({ renderer, uiScene, camera, bloom: true, postProcessing }),
      false,
    );
    assert.equal(blitCalls, 2);
    assert.equal(renderCalls, 3);

    screens.dispose();
    readTarget.dispose();
    writeTarget.dispose();
  } finally {
    if (prevDoc === undefined) delete globalThis.document;
    else globalThis.document = prevDoc;
  }
});
