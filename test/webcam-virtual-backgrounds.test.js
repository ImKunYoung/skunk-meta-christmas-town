import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import {
  isWebcamBackgroundPreset,
  normalizeWebcamBlurMode,
  WEBCAM_BACKGROUND_MODES,
  WEBCAM_BACKGROUND_PRESETS,
  WEBCAM_BLUR_MODES,
  WEBCAM_DEFAULT_HEIGHT,
  WEBCAM_DEFAULT_WIDTH,
  WEBCAM_LOW_BW_FPS,
  WEBCAM_LOW_BW_HEIGHT,
  WEBCAM_LOW_BW_WIDTH,
} from '../shared/webcam.js';
import { MESSAGES, setLocale, t } from '../src/i18n.js';
import {
  getWebcamBackgroundPresetLabelKey,
  renderWebcamBackgroundPreset,
  WEBCAM_BACKGROUND_PRESET_SPECS,
} from '../src/webcam-backgrounds.js';
import { createWebcamBlurProcessor } from '../src/webcam-blur.js';
import { createWebcamBubblesHudController } from '../src/webcam-bubbles-hud.js';
import { createProximityWebcamController } from '../src/webcam-rtc.js';

function createFakeTrack(id = 'track-1', kind = 'video') {
  return {
    id,
    kind,
    readyState: 'live',
    stopped: false,
    onended: null,
    getSettings() {
      return { deviceId: 'cam-1' };
    },
    stop() {
      this.stopped = true;
      this.readyState = 'ended';
    },
  };
}

function createFakeStream(id = 'stream-1', tracks = [createFakeTrack(`${id}-video`)]) {
  return {
    id,
    _tracks: tracks,
    getTracks() {
      return [...this._tracks];
    },
    getVideoTracks() {
      return this._tracks.filter((tr) => tr.kind === 'video');
    },
  };
}

function createMock2DContext() {
  const ops = [];
  const ctx = {
    ops,
    filter: 'none',
    fillStyle: '#000',
    strokeStyle: '#000',
    lineWidth: 1,
    globalCompositeOperation: 'source-over',
    save() {
      ops.push({ type: 'save' });
    },
    restore() {
      ops.push({ type: 'restore' });
    },
    clearRect(x, y, w, h) {
      ops.push({ type: 'clearRect', x, y, w, h });
    },
    fillRect(x, y, w, h) {
      ops.push({ type: 'fillRect', x, y, w, h, fillStyle: ctx.fillStyle });
    },
    beginPath() {},
    closePath() {},
    moveTo() {},
    lineTo() {},
    quadraticCurveTo() {},
    arc() {},
    fill() {
      ops.push({ type: 'fill' });
    },
    stroke() {
      ops.push({ type: 'stroke' });
    },
    createLinearGradient() {
      return { addColorStop() {} };
    },
    createRadialGradient() {
      return { addColorStop() {} };
    },
    drawImage(src, x, y, w, h) {
      ops.push({
        type: 'drawImage',
        src,
        x,
        y,
        w,
        h,
        gco: ctx.globalCompositeOperation,
      });
    },
    createImageData(w, h) {
      return { width: w, height: h, data: new Uint8ClampedArray(w * h * 4) };
    },
    putImageData(imageData, x, y) {
      ops.push({ type: 'putImageData', width: imageData.width, height: imageData.height, x, y });
    },
  };
  return ctx;
}

function createMockCanvas2DEnv({ failPreset2D = false } = {}) {
  const canvases = [];
  const scheduledTimers = new Map();
  let nextTimerId = 1;
  const outputTrack = createFakeTrack('preset-2d-track');
  const outputStream = createFakeStream('preset-2d-stream', [outputTrack]);

  const doc = {
    createElement(tag) {
      if (tag === 'canvas') {
        const index = canvases.length;
        const ctx2d = createMock2DContext();
        const canvas = {
          index,
          width: 0,
          height: 0,
          ctx2d,
          getContext(type) {
            if (type !== '2d') return null;
            if (failPreset2D && index >= 3) return null;
            return ctx2d;
          },
          captureStream() {
            return outputStream;
          },
          addEventListener() {},
          removeEventListener() {},
        };
        canvases.push(canvas);
        return canvas;
      }
      if (tag === 'video') {
        return {
          readyState: 4,
          videoWidth: 640,
          videoHeight: 360,
          play: async () => {},
          pause() {},
          addEventListener() {},
          removeEventListener() {},
        };
      }
      return {};
    },
  };

  const win = {
    addEventListener() {},
    removeEventListener() {},
  };

  return {
    doc,
    win,
    canvases,
    outputStream,
    scheduledTimers,
    setTimeoutFn(fn, delay = 0) {
      const id = nextTimerId++;
      scheduledTimers.set(id, { fn, delay });
      return id;
    },
    clearTimeoutFn(id) {
      scheduledTimers.delete(id);
    },
  };
}

function createMockWebGL2Env() {
  const canvases = [];
  const scheduledTimers = new Map();
  let nextTimerId = 1;
  const outputTrack = createFakeTrack('preset-gl-track');
  const outputStream = createFakeStream('preset-gl-stream', [outputTrack]);

  let nextId = 1;
  const created = { programs: [], framebuffers: [], textures: [], vaos: [], buffers: [] };
  const deleted = { programs: [], framebuffers: [], textures: [], vaos: [], buffers: [] };
  const drawCalls = [];
  const texUploads = [];
  let activeTextureUnit = 0;
  let boundFramebuffer = null;
  let currentProgram = null;
  let viewport = [0, 0, 640, 360];
  let boundVao = null;
  let flipY = false;
  const boundTextures = [null, null, null];
  const uniforms = {};

  const gl = {
    VERTEX_SHADER: 0x8b31,
    FRAGMENT_SHADER: 0x8b30,
    COMPILE_STATUS: 0x8b81,
    LINK_STATUS: 0x8b82,
    TEXTURE_2D: 0x0de1,
    TEXTURE0: 0x84c0,
    TEXTURE1: 0x84c1,
    TEXTURE2: 0x84c2,
    TEXTURE_WRAP_S: 0x2802,
    TEXTURE_WRAP_T: 0x2803,
    TEXTURE_MIN_FILTER: 0x2801,
    TEXTURE_MAG_FILTER: 0x2800,
    CLAMP_TO_EDGE: 0x812f,
    LINEAR: 0x2601,
    ARRAY_BUFFER: 0x8892,
    STATIC_DRAW: 0x88e4,
    FLOAT: 0x1406,
    FRAMEBUFFER: 0x8d40,
    COLOR_ATTACHMENT0: 0x8ce0,
    RGBA: 0x1908,
    UNSIGNED_BYTE: 0x1401,
    TRIANGLE_STRIP: 0x0005,
    BLEND: 0x0be2,
    SCISSOR_TEST: 0x0c11,
    ACTIVE_TEXTURE: 0x84e0,
    FRAMEBUFFER_BINDING: 0x8ca6,
    CURRENT_PROGRAM: 0x8b8d,
    VIEWPORT: 0x0ba2,
    VERTEX_ARRAY_BINDING: 0x85b5,
    UNPACK_FLIP_Y_WEBGL: 0x9240,
    TEXTURE_BINDING_2D: 0x8069,
    _created: created,
    _deleted: deleted,
    _drawCalls: drawCalls,
    _texUploads: texUploads,
    isContextLost: () => false,
    createShader: (type) => ({ id: nextId++, type }),
    shaderSource() {},
    compileShader() {},
    getShaderParameter: () => true,
    deleteShader() {},
    createProgram() {
      const p = { id: nextId++ };
      created.programs.push(p);
      return p;
    },
    attachShader() {},
    linkProgram() {},
    getProgramParameter: () => true,
    deleteProgram(p) {
      deleted.programs.push(p);
    },
    createVertexArray() {
      const v = { id: nextId++ };
      created.vaos.push(v);
      return v;
    },
    bindVertexArray(v) {
      boundVao = v;
    },
    deleteVertexArray(v) {
      deleted.vaos.push(v);
    },
    createBuffer() {
      const b = { id: nextId++ };
      created.buffers.push(b);
      return b;
    },
    bindBuffer() {},
    bufferData() {},
    enableVertexAttribArray() {},
    vertexAttribPointer() {},
    deleteBuffer(b) {
      deleted.buffers.push(b);
    },
    createTexture() {
      const tex = { id: nextId++ };
      created.textures.push(tex);
      return tex;
    },
    deleteTexture(tex) {
      deleted.textures.push(tex);
    },
    activeTexture(unit) {
      activeTextureUnit = unit - gl.TEXTURE0;
    },
    bindTexture(_target, tex) {
      boundTextures[activeTextureUnit] = tex;
    },
    texParameteri() {},
    texImage2D(_target, _level, _internalformat, ...rest) {
      const source = rest[rest.length - 1];
      texUploads.push({
        unit: activeTextureUnit,
        tex: boundTextures[activeTextureUnit],
        source,
      });
    },
    createFramebuffer() {
      const fbo = { id: nextId++ };
      created.framebuffers.push(fbo);
      return fbo;
    },
    bindFramebuffer(_target, fbo) {
      boundFramebuffer = fbo;
    },
    framebufferTexture2D() {},
    deleteFramebuffer(fbo) {
      deleted.framebuffers.push(fbo);
    },
    useProgram(p) {
      currentProgram = p;
    },
    viewport(x, y, w, h) {
      viewport = [x, y, w, h];
    },
    getUniformLocation(_p, name) {
      return name;
    },
    uniform1f(loc, val) {
      uniforms[loc] = val;
    },
    uniform1i(loc, val) {
      uniforms[loc] = val;
    },
    uniform2f(loc, x, y) {
      uniforms[loc] = [x, y];
    },
    disable() {},
    enable() {},
    isEnabled: () => false,
    pixelStorei(_pname, val) {
      flipY = val;
    },
    getParameter(pname) {
      if (pname === gl.ACTIVE_TEXTURE) return gl.TEXTURE0 + activeTextureUnit;
      if (pname === gl.FRAMEBUFFER_BINDING) return boundFramebuffer;
      if (pname === gl.CURRENT_PROGRAM) return currentProgram;
      if (pname === gl.VIEWPORT) return viewport;
      if (pname === gl.VERTEX_ARRAY_BINDING) return boundVao;
      if (pname === gl.UNPACK_FLIP_Y_WEBGL) return flipY;
      if (pname === gl.TEXTURE_BINDING_2D) return boundTextures[activeTextureUnit];
      return null;
    },
    drawArrays() {
      drawCalls.push({
        program: currentProgram,
        framebuffer: boundFramebuffer,
        viewport: [...viewport],
        tex0: boundTextures[0],
        tex1: boundTextures[1],
        tex2: boundTextures[2],
        uniforms: { ...uniforms },
      });
    },
  };

  const doc = {
    createElement(tag) {
      if (tag === 'canvas') {
        const index = canvases.length;
        const ctx2d = createMock2DContext();
        const canvas = {
          index,
          width: 0,
          height: 0,
          ctx2d,
          getContext(type) {
            if (index === 0 && type === 'webgl2') return gl;
            if (type === '2d') return ctx2d;
            return null;
          },
          captureStream() {
            return outputStream;
          },
          addEventListener() {},
          removeEventListener() {},
        };
        canvases.push(canvas);
        return canvas;
      }
      if (tag === 'video') {
        return {
          readyState: 4,
          videoWidth: 640,
          videoHeight: 360,
          play: async () => {},
          pause() {},
          addEventListener() {},
          removeEventListener() {},
        };
      }
      return {};
    },
  };

  const win = {
    addEventListener() {},
    removeEventListener() {},
  };

  return {
    doc,
    win,
    gl,
    canvases,
    outputStream,
    scheduledTimers,
    setTimeoutFn(fn, delay = 0) {
      const id = nextTimerId++;
      scheduledTimers.set(id, { fn, delay });
      return id;
    },
    clearTimeoutFn(id) {
      scheduledTimers.delete(id);
    },
  };
}

function createMockConfidenceMask(width = 4, height = 4) {
  const data = new Float32Array(width * height).fill(0.85);
  return {
    width,
    height,
    getAsFloat32Array: () => data,
    close() {},
  };
}

test('shared/webcam schema exposes curated presets and normalizes valid and invalid IDs safely', () => {
  assert.deepEqual(WEBCAM_BLUR_MODES, ['off', 'light', 'strong']);
  assert.deepEqual(WEBCAM_BACKGROUND_PRESETS, [
    'plaza-de-flores',
    'candlelit-courtyard',
    'marigold-bridge',
    'warm-studio',
  ]);
  assert.deepEqual(WEBCAM_BACKGROUND_MODES, [...WEBCAM_BLUR_MODES, ...WEBCAM_BACKGROUND_PRESETS]);

  for (const preset of WEBCAM_BACKGROUND_PRESETS) {
    assert.equal(isWebcamBackgroundPreset(preset), true);
    assert.equal(normalizeWebcamBlurMode(`  ${preset.toUpperCase()}  `), preset);
  }

  assert.equal(isWebcamBackgroundPreset('off'), false);
  assert.equal(isWebcamBackgroundPreset('light'), false);
  assert.equal(isWebcamBackgroundPreset('strong'), false);
  assert.equal(isWebcamBackgroundPreset('custom-upload'), false);
  assert.equal(isWebcamBackgroundPreset(null), false);

  assert.equal(normalizeWebcamBlurMode('unknown-preset'), 'off');
  assert.equal(normalizeWebcamBlurMode(''), 'off');
  assert.equal(normalizeWebcamBlurMode(42), 'off');
});

test('renderWebcamBackgroundPreset draws all curated presets at 640x360 and 320x180 and has EN/KO labels', () => {
  assert.equal(WEBCAM_BACKGROUND_PRESET_SPECS.length, WEBCAM_BACKGROUND_PRESETS.length);
  for (const presetId of WEBCAM_BACKGROUND_PRESETS) {
    const labelKey = getWebcamBackgroundPresetLabelKey(presetId);
    assert.ok(labelKey, `expected label key for ${presetId}`);
    assert.ok(MESSAGES.en[labelKey], `expected EN translation for ${labelKey}`);
    assert.ok(MESSAGES.ko[labelKey], `expected KO translation for ${labelKey}`);

    const ctx = createMock2DContext();
    assert.equal(
      renderWebcamBackgroundPreset(ctx, presetId, WEBCAM_DEFAULT_WIDTH, WEBCAM_DEFAULT_HEIGHT),
      true,
    );
    assert.ok(ctx.ops.some((op) => op.type === 'fillRect'));

    const ctxLow = createMock2DContext();
    assert.equal(
      renderWebcamBackgroundPreset(ctxLow, presetId, WEBCAM_LOW_BW_WIDTH, WEBCAM_LOW_BW_HEIGHT),
      true,
    );
    assert.ok(ctxLow.ops.some((op) => op.type === 'fillRect'));
  }

  assert.equal(renderWebcamBackgroundPreset(createMock2DContext(), 'light', 640, 360), false);
  assert.equal(renderWebcamBackgroundPreset(createMock2DContext(), 'invalid', 640, 360), false);
  assert.equal(getWebcamBackgroundPresetLabelKey('light'), null);
});

test('Canvas 2D processor caches preset canvas, composites via destination-over, rescales on setProfile, and fails closed without mask', async () => {
  const env = createMockCanvas2DEnv();
  const rawStream = createFakeStream('raw-2d-preset');
  let omitMask = false;
  let segmenterCreates = 0;

  const processor = createWebcamBlurProcessor({
    rawStream,
    blurMode: 'plaza-de-flores',
    doc: env.doc,
    win: env.win,
    setTimeoutFn: env.setTimeoutFn,
    clearTimeoutFn: env.clearTimeoutFn,
    createSegmenter: async () => {
      segmenterCreates += 1;
      return {
        segmentForVideo(_video, _ts, callback) {
          if (omitMask) {
            callback({ confidenceMasks: [], close() {} });
            return;
          }
          const mask = createMockConfidenceMask();
          callback({ confidenceMasks: [mask], close: () => mask.close() });
        },
        async close() {},
      };
    },
  });

  const stream = await processor.start();
  assert.equal(stream, env.outputStream);
  assert.equal(segmenterCreates, 1);

  // Canvases: [0]=outputCanvas, [1]=blurCanvas, [2]=maskCanvas, [3]=presetCanvas
  const outputCanvas = env.canvases[0];
  const presetCanvas = env.canvases[3];
  assert.ok(presetCanvas, 'expected offscreen presetCanvas to be created');
  assert.equal(presetCanvas.width, WEBCAM_DEFAULT_WIDTH);
  assert.equal(presetCanvas.height, WEBCAM_DEFAULT_HEIGHT);

  const initialPresetClearCount = presetCanvas.ctx2d.ops.filter(
    (op) => op.type === 'clearRect',
  ).length;
  assert.equal(initialPresetClearCount, 1, 'preset canvas must render once during startup');

  // Verify destination-over draw with cached presetCanvas
  const destOverDraws = outputCanvas.ctx2d.ops.filter(
    (op) => op.type === 'drawImage' && op.gco === 'destination-over',
  );
  assert.equal(destOverDraws.length, 1);
  assert.equal(destOverDraws[0].src, presetCanvas);

  // Next frame with same preset + profile -> zero redraws of presetCanvas
  const [[timerId1, timer1]] = [...env.scheduledTimers.entries()];
  env.scheduledTimers.delete(timerId1);
  timer1.fn();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(
    presetCanvas.ctx2d.ops.filter((op) => op.type === 'clearRect').length,
    1,
    'steady-state frames must reuse cached presetCanvas without redrawing',
  );

  // Switch preset in-place -> redraws once without restarting segmenter
  processor.setBlurMode('marigold-bridge');
  assert.equal(segmenterCreates, 1);
  assert.equal(
    presetCanvas.ctx2d.ops.filter((op) => op.type === 'clearRect').length,
    2,
    'switching preset must re-render cached presetCanvas once',
  );

  // Switch to low-bandwidth profile -> rescales cached presetCanvas to 320x180
  processor.setProfile({
    width: WEBCAM_LOW_BW_WIDTH,
    height: WEBCAM_LOW_BW_HEIGHT,
    frameRate: WEBCAM_LOW_BW_FPS,
  });
  assert.equal(presetCanvas.width, WEBCAM_LOW_BW_WIDTH);
  assert.equal(presetCanvas.height, WEBCAM_LOW_BW_HEIGHT);
  assert.equal(
    presetCanvas.ctx2d.ops.filter((op) => op.type === 'clearRect').length,
    3,
    'rescaling profile must re-render cached presetCanvas once at new size',
  );

  // Missing mask -> privacy-safe preset-only draw (no raw video drawn)
  omitMask = true;
  outputCanvas.ctx2d.ops.length = 0;
  const [[timerId2, timer2]] = [...env.scheduledTimers.entries()];
  env.scheduledTimers.delete(timerId2);
  timer2.fn();
  await new Promise((resolve) => setTimeout(resolve, 0));
  const drawsWithoutMask = outputCanvas.ctx2d.ops.filter((op) => op.type === 'drawImage');
  assert.equal(drawsWithoutMask.length, 1);
  assert.equal(drawsWithoutMask[0].src, presetCanvas);

  processor.stop();
});

test('Canvas 2D processor fails closed during first-frame privacy gate if preset canvas 2D context is unavailable', async () => {
  const env = createMockCanvas2DEnv({ failPreset2D: true });
  const processor = createWebcamBlurProcessor({
    rawStream: createFakeStream('raw-preset-fail'),
    blurMode: 'warm-studio',
    doc: env.doc,
    win: env.win,
    setTimeoutFn: env.setTimeoutFn,
    clearTimeoutFn: env.clearTimeoutFn,
    createSegmenter: async () => ({
      segmentForVideo() {},
      async close() {},
    }),
  });

  await assert.rejects(() => processor.start(), /webcam_blur_canvas_unsupported/);
  assert.equal(processor.outputStream, null);
  assert.equal(processor.stopped, true);
});

test('WebGL2 processor skips Gaussian blur passes for presets, uploads preset texture only on version change, rescales, and disposes presetTex', async () => {
  const env = createMockWebGL2Env();
  const maskTexture = { id: 999 };

  const processor = createWebcamBlurProcessor({
    rawStream: createFakeStream('raw-gl-preset'),
    blurMode: 'candlelit-courtyard',
    doc: env.doc,
    win: env.win,
    setTimeoutFn: env.setTimeoutFn,
    clearTimeoutFn: env.clearTimeoutFn,
    createSegmenter: async () => ({
      segmentForVideo(_video, _ts, callback) {
        callback({
          confidenceMasks: [
            {
              width: 256,
              height: 144,
              hasWebGLTexture: () => true,
              getAsWebGLTexture: () => maskTexture,
              close() {},
            },
          ],
          close() {},
        });
      },
      async close() {},
    }),
  });

  await processor.start();

  // Only 1 composite draw call (Gaussian blur passes skipped!)
  assert.equal(env.gl._drawCalls.length, 1);
  assert.equal(env.gl._drawCalls[0].framebuffer, null);
  assert.equal(env.gl._drawCalls[0].uniforms.uHasMask, 1);
  assert.equal(env.gl._drawCalls[0].tex2, maskTexture);

  const presetCanvas = env.canvases[1];
  const presetUploads1 = env.gl._texUploads.filter((u) => u.source === presetCanvas);
  assert.equal(presetUploads1.length, 1, 'must upload presetCanvas once on first frame');

  // Second frame with same preset -> zero additional preset texture uploads
  env.gl._drawCalls.length = 0;
  const [[timerId1, timer1]] = [...env.scheduledTimers.entries()];
  env.scheduledTimers.delete(timerId1);
  timer1.fn();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(env.gl._drawCalls.length, 1);
  assert.equal(
    env.gl._texUploads.filter((u) => u.source === presetCanvas).length,
    1,
    'steady-state frames must not re-upload preset texture',
  );

  // Switch to low-bandwidth profile -> rescales presetCanvas and re-uploads once
  processor.setProfile({
    width: WEBCAM_LOW_BW_WIDTH,
    height: WEBCAM_LOW_BW_HEIGHT,
    frameRate: WEBCAM_LOW_BW_FPS,
  });
  assert.equal(presetCanvas.width, WEBCAM_LOW_BW_WIDTH);
  assert.equal(presetCanvas.height, WEBCAM_LOW_BW_HEIGHT);

  const [[timerId2, timer2]] = [...env.scheduledTimers.entries()];
  env.scheduledTimers.delete(timerId2);
  timer2.fn();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(
    env.gl._texUploads.filter((u) => u.source === presetCanvas).length,
    2,
    'profile resize must re-upload rescaled preset texture once',
  );

  // Switch back to light blur in-place -> runs all 3 blur+composite passes
  processor.setBlurMode('light');
  env.gl._drawCalls.length = 0;
  const [[timerId3, timer3]] = [...env.scheduledTimers.entries()];
  env.scheduledTimers.delete(timerId3);
  timer3.fn();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(env.gl._drawCalls.length, 3);

  processor.stop();
  assert.equal(env.gl._deleted.textures.length, env.gl._created.textures.length);
});

test('createProximityWebcamController switches between blur and presets in-place and toggleBlur restores last preset', async () => {
  const rawStream = createFakeStream('raw-rtc');
  const processedStream = createFakeStream('processed-rtc');
  const createdProcessors = [];

  const controller = createProximityWebcamController({
    getSelf: () => ({ id: 'self-1', x: 0, y: 0, z: 0 }),
    others: new Map(),
    win: { isSecureContext: true },
    mediaDevices: {
      getUserMedia: async () => rawStream,
    },
    loadBlurProcessor: async () => {
      return ({ blurMode }) => {
        const proc = {
          blurMode,
          stopped: false,
          outputStream: null,
          setModeCalls: [],
          async start() {
            this.outputStream = processedStream;
            return processedStream;
          },
          setBlurMode(next) {
            this.blurMode = next;
            this.setModeCalls.push(next);
            return next;
          },
          stop() {
            this.stopped = true;
          },
        };
        createdProcessors.push(proc);
        return proc;
      };
    },
  });

  await controller.setBlurMode('plaza-de-flores');
  assert.equal(controller.blurMode, 'plaza-de-flores');
  assert.equal(controller.preferredBlurMode, 'plaza-de-flores');

  const enableRes = await controller.enable();
  assert.equal(enableRes.ok, true);
  assert.equal(createdProcessors.length, 1);
  assert.equal(controller.localStream, processedStream);

  // Switch between presets and blur modes in-place without restarting processor
  await controller.setBlurMode('warm-studio');
  await controller.setBlurMode('strong');
  await controller.setBlurMode('marigold-bridge');
  assert.equal(createdProcessors.length, 1, 'must switch modes in-place without new processor');
  assert.deepEqual(createdProcessors[0].setModeCalls, ['warm-studio', 'strong', 'marigold-bridge']);
  assert.equal(controller.blurMode, 'marigold-bridge');
  assert.equal(controller.preferredBlurMode, 'marigold-bridge');

  // Toggle off -> stops processor and publishes rawStream
  await controller.toggleBlur();
  assert.equal(controller.blurMode, 'off');
  assert.equal(controller.preferredBlurMode, 'marigold-bridge');
  assert.equal(controller.localStream, rawStream);

  // Toggle back on -> restores last selected preset ('marigold-bridge')
  await controller.toggleBlur();
  assert.equal(controller.blurMode, 'marigold-bridge');
  assert.equal(createdProcessors.length, 2);
  assert.equal(createdProcessors[1].blurMode, 'marigold-bridge');
  assert.equal(controller.localStream, processedStream);

  controller.reset();
});

test('self-view tile quick toggle reflects active and preferred preset labels in EN and KO', () => {
  const prevLocale = MESSAGES ? 'en' : 'en';
  setLocale('en');

  const createEl = (tag) => {
    const attrs = new Map();
    const classes = new Set();
    const listeners = new Map();
    const el = {
      tagName: tag.toUpperCase(),
      className: '',
      textContent: '',
      title: '',
      hidden: false,
      disabled: false,
      dataset: {},
      children: [],
      style: { setProperty() {} },
      classList: {
        add: (...c) => {
          for (const x of c) classes.add(x);
        },
        remove: (...c) => {
          for (const x of c) classes.delete(x);
        },
        toggle: (c, force) => {
          const on = force === undefined ? !classes.has(c) : Boolean(force);
          if (on) classes.add(c);
          else classes.delete(c);
        },
        contains: (c) => classes.has(c),
      },
      setAttribute(k, v) {
        attrs.set(k, String(v));
      },
      getAttribute(k) {
        return attrs.get(k) ?? null;
      },
      addEventListener(type, fn) {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type).add(fn);
      },
      append(...nodes) {
        this.children.push(...nodes);
      },
      replaceChildren(...nodes) {
        this.children = [...nodes];
      },
      click() {
        for (const fn of listeners.get('click') ?? []) fn({ stopPropagation() {} });
      },
    };
    return el;
  };

  const doc = {
    createElement: createEl,
    createElementNS: (_ns, tag) => createEl(tag),
    addEventListener() {},
  };
  const strip = createEl('div');
  let blurMode = 'plaza-de-flores';
  const preferredBlurMode = 'plaza-de-flores';
  const webcam = {
    enabled: true,
    localStream: createFakeStream('self-stream'),
    mirrored: true,
    get blurMode() {
      return blurMode;
    },
    get preferredBlurMode() {
      return preferredBlurMode;
    },
    blurPending: false,
    blurPaused: false,
    blurState: 'active',
    getRemoteStreams: () => new Map(),
  };

  const hud = createWebcamBubblesHudController({
    strip,
    getSelf: () => ({ id: 'self-1', name: 'Alex', mic: true, speaking: false }),
    others: new Map(),
    getWebcam: () => webcam,
    onToggleBlur: () => {
      blurMode = blurMode === 'off' ? preferredBlurMode : 'off';
      hud.sync();
    },
    t,
    doc,
  });

  hud.sync();
  const selfTile = strip.children[0];
  const actions = selfTile.children[2];
  const blurBtn = actions.children[1];

  assert.equal(blurBtn.getAttribute('aria-pressed'), 'true');
  assert.equal(blurBtn.dataset.backgroundKind, 'preset');
  assert.match(blurBtn.getAttribute('aria-label'), /Plaza de Flores/);

  // Toggle off -> restores preferred preset label
  blurBtn.click();
  assert.equal(blurMode, 'off');
  assert.equal(blurBtn.getAttribute('aria-pressed'), 'false');
  assert.equal(blurBtn.dataset.backgroundKind, 'off');
  assert.match(blurBtn.getAttribute('aria-label'), /Turn on virtual background: Plaza de Flores/);

  // Toggle back on -> restores preset
  blurBtn.click();
  assert.equal(blurMode, 'plaza-de-flores');
  assert.equal(blurBtn.getAttribute('aria-pressed'), 'true');
  assert.equal(blurBtn.dataset.backgroundKind, 'preset');

  setLocale(prevLocale);
});

test('pre-join index.html and in-room hud-settings-popover.js expose all 4 curated preset buttons with accessible markup and no upload slot', () => {
  const indexHtml = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const popoverJs = fs.readFileSync(
    new URL('../src/hud-settings-popover.js', import.meta.url),
    'utf8',
  );

  for (const [label, source] of [
    ['index.html', indexHtml],
    ['src/hud-settings-popover.js', popoverJs],
  ]) {
    assert.match(source, /class="webcam-preset-strip"/, `${label} must include preset strip`);
    assert.doesNotMatch(
      source,
      /type="file"/,
      `${label} must not include custom upload file input`,
    );
    for (const presetId of WEBCAM_BACKGROUND_PRESETS) {
      const pattern = new RegExp(`data-blur-mode="${presetId}"`);
      assert.match(source, pattern, `${label} must include preset button for ${presetId}`);
    }
  }
});
