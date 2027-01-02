import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  normalizeWebcamBlurMode,
  WEBCAM_BLUR_MODES,
  WEBCAM_DEFAULT_FPS,
  WEBCAM_DEFAULT_HEIGHT,
  WEBCAM_DEFAULT_WIDTH,
  WEBCAM_LOW_BW_FPS,
  WEBCAM_LOW_BW_HEIGHT,
  WEBCAM_LOW_BW_WIDTH,
} from '../shared/webcam.js';
import {
  bindBlurPrefetchIntent,
  prefetchWebcamBlurAssets,
  resetWebcamBlurPrefetchForTests,
} from '../src/blur-prefetch.js';
import {
  configureWarmSegmenterCache,
  createWebcamBlurProcessor,
  defaultCreateSegmenter,
  evictWarmSegmenterCache,
  WEBCAM_BLUR_RADIUS_PX,
} from '../src/webcam-blur.js';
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
      return this._tracks.filter((t) => t.kind === 'video');
    },
  };
}

class FakeRTCPeerConnection {
  constructor() {
    this.signalingState = 'stable';
    this.connectionState = 'connected';
    this.senders = [];
    this.closed = false;
    this.replaceTrackCalls = [];
    this.addTrackCalls = [];
  }

  addTrack(track, stream) {
    let params = { encodings: [{}] };
    const sender = {
      track,
      stream,
      getParameters: () => params,
      setParameters: async (next) => {
        params = next;
      },
      replaceTrack: async (nextTrack) => {
        this.replaceTrackCalls.push(nextTrack);
        sender.track = nextTrack;
      },
    };
    this.addTrackCalls.push({ track, stream });
    this.senders.push(sender);
    return sender;
  }

  async createOffer() {
    return { type: 'offer', sdp: 'v=0\r\ns=offer\r\n' };
  }

  async createAnswer() {
    return { type: 'answer', sdp: 'v=0\r\ns=answer\r\n' };
  }

  async setLocalDescription(desc) {
    this.localDescription = desc;
  }

  async setRemoteDescription(desc) {
    this.remoteDescription = desc;
  }

  close() {
    this.closed = true;
  }
}

function createMockCanvasEnv({ withVideoFrameCallback = false } = {}) {
  const canvases = [];
  const videos = [];
  const winListeners = new Map();
  let capturedFps = null;
  const outputTrack = createFakeTrack('blur-canvas-track');
  const outputStream = createFakeStream('blur-canvas-stream', [outputTrack]);
  const scheduledTimers = new Map();
  const pendingVfc = new Map();
  const cancelledVfcIds = [];
  let rafCalls = 0;
  let nextTimerId = 1;
  let nextVfcId = 1;

  const doc = {
    createElement(tag) {
      if (tag === 'canvas') {
        const ops = [];
        const ctx = {
          filter: 'none',
          globalCompositeOperation: 'source-over',
          ops,
          save() {
            ops.push('save');
          },
          restore() {
            ops.push('restore');
          },
          clearRect(x, y, w, h) {
            ops.push(['clearRect', x, y, w, h]);
          },
          drawImage(img, x, y, w, h) {
            ops.push(['drawImage', img, x, y, w, h, this.filter, this.globalCompositeOperation]);
          },
          createImageData(w, h) {
            return {
              width: w,
              height: h,
              data: new Uint8ClampedArray(w * h * 4),
            };
          },
          putImageData(imageData, x, y) {
            ops.push(['putImageData', imageData, x, y]);
          },
        };
        const canvas = {
          width: 0,
          height: 0,
          ctx,
          getContext(kind) {
            return kind === '2d' ? ctx : null;
          },
          captureStream(fps) {
            capturedFps = fps;
            return outputStream;
          },
        };
        canvases.push(canvas);
        return canvas;
      }
      if (tag === 'video') {
        const video = {
          muted: false,
          autoplay: false,
          playsInline: false,
          srcObject: null,
          readyState: 4,
          videoWidth: 640,
          videoHeight: 360,
          paused: false,
          play() {
            return Promise.resolve();
          },
          pause() {
            this.paused = true;
          },
          addEventListener() {},
          removeEventListener() {},
        };
        if (withVideoFrameCallback) {
          video.requestVideoFrameCallback = (cb) => {
            const id = nextVfcId++;
            pendingVfc.set(id, cb);
            return id;
          };
          video.cancelVideoFrameCallback = (id) => {
            cancelledVfcIds.push(id);
            pendingVfc.delete(id);
          };
        }
        videos.push(video);
        return video;
      }
      return {};
    },
  };

  const win = {
    requestAnimationFrame() {
      rafCalls += 1;
      return rafCalls;
    },
    cancelAnimationFrame() {},
    addEventListener(type, fn) {
      if (!winListeners.has(type)) winListeners.set(type, new Set());
      winListeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      winListeners.get(type)?.delete(fn);
    },
    dispatch(type, event = {}) {
      for (const fn of winListeners.get(type) ?? []) {
        fn(event);
      }
    },
  };

  const setTimeoutFn = (fn, delay = 0) => {
    const id = nextTimerId++;
    scheduledTimers.set(id, { fn, delay });
    return id;
  };
  const clearTimeoutFn = (id) => {
    scheduledTimers.delete(id);
  };

  return {
    doc,
    win,
    canvases,
    videos,
    outputStream,
    outputTrack,
    scheduledTimers,
    pendingVfc,
    cancelledVfcIds,
    setTimeoutFn,
    clearTimeoutFn,
    getCapturedFps: () => capturedFps,
    getRafCalls: () => rafCalls,
  };
}

function createMockDomElement(tagName = 'div') {
  const attrs = new Map();
  const classes = new Set();
  const listeners = new Map();
  const el = {
    tagName: tagName.toUpperCase(),
    className: '',
    textContent: '',
    title: '',
    hidden: false,
    srcObject: null,
    dataset: {},
    children: [],
    classList: {
      add(...names) {
        for (const n of names) classes.add(n);
      },
      remove(...names) {
        for (const n of names) classes.delete(n);
      },
      toggle(name, force) {
        if (force === undefined) {
          if (classes.has(name)) {
            classes.delete(name);
            return false;
          }
          classes.add(name);
          return true;
        }
        if (force) classes.add(name);
        else classes.delete(name);
        return Boolean(force);
      },
      contains(name) {
        return classes.has(name) || el.className.split(/\s+/).includes(name);
      },
    },
    setAttribute(name, value) {
      attrs.set(name, String(value));
    },
    getAttribute(name) {
      return attrs.get(name) ?? null;
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
    },
    dispatch(type, event = {}) {
      for (const fn of listeners.get(type) ?? []) {
        fn({ stopPropagation() {}, preventDefault() {}, ...event });
      }
    },
    append(...nodes) {
      for (const n of nodes) el.children.push(n);
    },
    replaceChildren(...nodes) {
      el.children = [...nodes];
    },
    play() {
      return Promise.resolve();
    },
  };
  return el;
}

test('normalizeWebcamBlurMode validates off, light, and strong modes', () => {
  assert.deepEqual(WEBCAM_BLUR_MODES, ['off', 'light', 'strong']);
  assert.equal(normalizeWebcamBlurMode('off'), 'off');
  assert.equal(normalizeWebcamBlurMode('LIGHT'), 'light');
  assert.equal(normalizeWebcamBlurMode(' strong '), 'strong');
  assert.equal(normalizeWebcamBlurMode('virtual'), 'off');
  assert.equal(normalizeWebcamBlurMode(null), 'off');
  assert.equal(normalizeWebcamBlurMode(undefined), 'off');
});

function createMockConfidenceMask({
  width = 2,
  height = 2,
  values = [0, 0.5, 1, 1],
  onClose = null,
} = {}) {
  const floatValues = Float32Array.from(values);
  let closed = false;
  return {
    width,
    height,
    get closed() {
      return closed;
    },
    getAsFloat32Array() {
      return floatValues;
    },
    close() {
      closed = true;
      onClose?.();
    },
  };
}

test('defaultCreateSegmenter configures VIDEO confidence masks and falls back from GPU to CPU delegate', async () => {
  const calls = [];
  const fakeVision = { wasmLoaderPath: '/assets/tasks-vision/vision_wasm_internal.js' };
  const fakeSegmenter = { segmentForVideo() {}, close() {} };
  let resolvedWasmPath = null;

  const segmenter = await defaultCreateSegmenter({
    assetBaseUrl: '/assets/tasks-vision-deadbeef/',
    filesetResolver: {
      async forVisionTasks(basePath) {
        resolvedWasmPath = basePath;
        return fakeVision;
      },
    },
    imageSegmenterClass: {
      async createFromOptions(vision, options) {
        calls.push({ vision, options });
        if (options.baseOptions.delegate === 'GPU') {
          throw new Error('gpu_delegate_unavailable');
        }
        return fakeSegmenter;
      },
    },
  });

  assert.equal(segmenter, fakeSegmenter);
  assert.equal(resolvedWasmPath, '/assets/tasks-vision-deadbeef');
  assert.equal(calls.length, 2);
  assert.equal(calls[0].vision, fakeVision);
  assert.equal(calls[0].options.runningMode, 'VIDEO');
  assert.equal(calls[0].options.outputConfidenceMasks, true);
  assert.equal(calls[0].options.outputCategoryMask, false);
  assert.equal(
    calls[0].options.baseOptions.modelAssetPath,
    '/assets/tasks-vision-deadbeef/selfie_segmenter_landscape.tflite',
  );
  assert.equal(calls[0].options.baseOptions.delegate, 'GPU');
  assert.equal(calls[1].options.baseOptions.delegate, 'CPU');
});

test('createWebcamBlurProcessor matches active profile, composites mask+blur, disposes masks, handles WebGL context loss, and cleans up timers/tracks', async () => {
  const env = createMockCanvasEnv();
  const rawStream = createFakeStream('raw');
  const errors = [];
  const timestamps = [];
  let closedSegmenter = false;
  let closedResults = 0;
  let closedMasks = 0;
  const nowMs = 100;

  const processor = createWebcamBlurProcessor({
    rawStream,
    blurMode: 'light',
    lowBandwidth: false,
    doc: env.doc,
    win: env.win,
    setTimeoutFn: env.setTimeoutFn,
    clearTimeoutFn: env.clearTimeoutFn,
    nowFn: () => nowMs,
    onError: (reason) => errors.push(reason),
    createSegmenter: async () => ({
      segmentForVideo(_video, timestampMs) {
        timestamps.push(timestampMs);
        const mask = createMockConfidenceMask({
          onClose: () => {
            closedMasks += 1;
          },
        });
        return {
          confidenceMasks: [mask],
          close() {
            closedResults += 1;
            mask.close();
          },
        };
      },
      async close() {
        closedSegmenter = true;
      },
    }),
  });

  const stream = await processor.start();
  assert.equal(stream, env.outputStream);
  assert.deepEqual(WEBCAM_BLUR_RADIUS_PX, { off: 0, light: 7, strong: 16 });
  assert.equal(env.canvases[0].width, WEBCAM_DEFAULT_WIDTH);
  assert.equal(env.canvases[0].height, WEBCAM_DEFAULT_HEIGHT);
  assert.equal(env.canvases[1].width, 160, 'blurCanvas width must be quarter-scale (160)');
  assert.equal(env.canvases[1].height, 90, 'blurCanvas height must be quarter-scale (90)');
  assert.equal(env.canvases[2].width, 2, 'maskCanvas width must match confidence mask width');
  assert.equal(env.canvases[2].height, 2, 'maskCanvas height must match confidence mask height');
  assert.equal(env.getCapturedFps(), WEBCAM_DEFAULT_FPS);
  assert.equal(env.scheduledTimers.size, 1, 'should schedule frame pacing timer');
  assert.equal(env.getRafCalls(), 0, 'must not chain requestAnimationFrame');
  assert.equal(closedResults, 1, 'first segmentation result must be closed after compositing');
  assert.equal(closedMasks, 1, 'first confidence mask must be disposed after compositing');

  // Verify confidence mask alpha values were written to maskCanvas
  const putOp = env.canvases[2].ctx.ops.find((op) => Array.isArray(op) && op[0] === 'putImageData');
  assert.ok(putOp, 'expected confidence mask to be rasterized onto maskCanvas');
  assert.deepEqual(
    [putOp[1].data[3], putOp[1].data[7], putOp[1].data[11], putOp[1].data[15]],
    [0, 128, 255, 255],
  );

  // Verify blur filter used quarter-scaled light radius on quarter-scale blurCanvas and upscaled onto outputCanvas
  const blurDraw = env.canvases[1].ctx.ops.find((op) => Array.isArray(op) && op[0] === 'drawImage');
  assert.equal(blurDraw[4], 160);
  assert.equal(blurDraw[5], 90);
  assert.equal(blurDraw[6], 'blur(1.75px)');
  const maskDraw = env.canvases[0].ctx.ops.find(
    (op) => Array.isArray(op) && op[0] === 'drawImage' && op[1] === env.canvases[2],
  );
  assert.ok(maskDraw, 'expected outputCanvas to draw alpha maskCanvas');
  const outputUpscaleDraw = env.canvases[0].ctx.ops.find(
    (op) => Array.isArray(op) && op[0] === 'drawImage' && op[1] === env.canvases[1],
  );
  assert.ok(outputUpscaleDraw, 'expected outputCanvas to upscale blurCanvas');
  assert.equal(outputUpscaleDraw[4], WEBCAM_DEFAULT_WIDTH);
  assert.equal(outputUpscaleDraw[5], WEBCAM_DEFAULT_HEIGHT);
  assert.equal(outputUpscaleDraw[7], 'destination-over');

  // Switch to strong blur & low-bandwidth dimensions in-place
  assert.equal(processor.setBlurMode('strong'), 'strong');
  processor.setProfile({
    width: WEBCAM_LOW_BW_WIDTH,
    height: WEBCAM_LOW_BW_HEIGHT,
    frameRate: WEBCAM_LOW_BW_FPS,
  });
  assert.equal(env.canvases[0].width, WEBCAM_LOW_BW_WIDTH);
  assert.equal(env.canvases[0].height, WEBCAM_LOW_BW_HEIGHT);
  assert.equal(env.canvases[1].width, 80, 'blurCanvas width must update to 80 for 320x180');
  assert.equal(env.canvases[1].height, 45, 'blurCanvas height must update to 45 for 320x180');

  // Verify strong blur radius scales to 4px on 80x45 blurCanvas and timestamps strictly increase
  env.canvases[1].ctx.ops.length = 0;
  const [[nextTimerId, nextTimer]] = [...env.scheduledTimers.entries()];
  env.scheduledTimers.delete(nextTimerId);
  nextTimer.fn();
  await new Promise((resolve) => setTimeout(resolve, 0));
  const strongBlurDraw = env.canvases[1].ctx.ops.find(
    (op) => Array.isArray(op) && op[0] === 'drawImage',
  );
  assert.equal(strongBlurDraw[4], 80);
  assert.equal(strongBlurDraw[5], 45);
  assert.equal(strongBlurDraw[6], 'blur(4px)');
  assert.equal(timestamps.length, 2);
  assert.ok(
    timestamps[1] > timestamps[0],
    `expected strictly increasing timestamps, got ${timestamps.join(', ')}`,
  );
  assert.equal(closedResults, 2, 'second segmentation result must be disposed');
  assert.equal(closedMasks, 2, 'second confidence mask must be disposed');

  // Simulate WebGL context loss -> stops cleanly and notifies error callback
  env.win.dispatch('webglcontextlost', { preventDefault() {} });
  assert.deepEqual(errors, ['webgl_context_lost']);
  assert.equal(processor.stopped, true);
  assert.equal(env.outputTrack.stopped, true);
  assert.equal(env.scheduledTimers.size, 0, 'timers must be cleared on stop');
  assert.equal(closedSegmenter, true);
});

test('createWebcamBlurProcessor routes mask-missing privacy fallback through quarter-scale blurCanvas, disposes empty results, and clamps minimum dimensions to 1px', async () => {
  const env = createMockCanvasEnv();
  const rawStream = createFakeStream('raw-fallback-mask');
  let closedResults = 0;

  const processor = createWebcamBlurProcessor({
    rawStream,
    blurMode: 'light',
    lowBandwidth: false,
    doc: env.doc,
    win: env.win,
    setTimeoutFn: env.setTimeoutFn,
    clearTimeoutFn: env.clearTimeoutFn,
    createSegmenter: async () => ({
      segmentForVideo() {
        // Omit confidenceMasks to exercise full-frame blur privacy fallback
        return {
          confidenceMasks: [],
          close() {
            closedResults += 1;
          },
        };
      },
      async close() {},
    }),
  });

  await processor.start();
  assert.equal(closedResults, 1, 'empty segmentation result must still be disposed');

  // blurCanvas must receive the quarter-scale blur(1.75px) draw
  const blurDraw = env.canvases[1].ctx.ops.find((op) => Array.isArray(op) && op[0] === 'drawImage');
  assert.equal(blurDraw[4], 160);
  assert.equal(blurDraw[5], 90);
  assert.equal(blurDraw[6], 'blur(1.75px)');

  // outputCanvas must upscale blurCanvas without running a full-res filter on outputCtx
  const outputDraws = env.canvases[0].ctx.ops.filter(
    (op) => Array.isArray(op) && op[0] === 'drawImage',
  );
  assert.equal(outputDraws.length, 1);
  assert.equal(outputDraws[0][1], env.canvases[1]);
  assert.equal(outputDraws[0][4], WEBCAM_DEFAULT_WIDTH);
  assert.equal(outputDraws[0][5], WEBCAM_DEFAULT_HEIGHT);
  assert.equal(outputDraws[0][6], 'none', 'outputCtx must not run full-resolution CSS blur filter');

  // Verify minimum 1px clamp for tiny profile dimensions
  processor.setProfile({ width: 2, height: 1, frameRate: 15 });
  assert.equal(env.canvases[1].width, 1);
  assert.equal(env.canvases[1].height, 1);

  processor.stop();
});

test('createWebcamBlurProcessor uses requestVideoFrameCallback with deadline throttling and cancels pending handles cleanly on stop', async () => {
  const env = createMockCanvasEnv({ withVideoFrameCallback: true });
  const rawStream = createFakeStream('raw-rvfc');
  let nowMs = 0;
  let sendCount = 0;

  const processor = createWebcamBlurProcessor({
    rawStream,
    blurMode: 'light',
    lowBandwidth: false,
    doc: env.doc,
    win: env.win,
    setTimeoutFn: env.setTimeoutFn,
    clearTimeoutFn: env.clearTimeoutFn,
    nowFn: () => nowMs,
    createSegmenter: async () => ({
      segmentForVideo() {
        sendCount += 1;
        nowMs += 25;
        const mask = createMockConfidenceMask();
        return {
          confidenceMasks: [mask],
          close() {
            mask.close();
          },
        };
      },
      async close() {},
    }),
  });

  await processor.start();
  assert.equal(sendCount, 1);
  assert.equal(env.pendingVfc.size, 1, 'should register requestVideoFrameCallback after start');
  assert.equal(
    env.scheduledTimers.size,
    0,
    'should not schedule fallback timer when rVFC is active',
  );
  assert.equal(env.getRafCalls(), 0, 'must not call requestAnimationFrame');

  // Camera delivers an early frame at 33ms (< 42ms deadline for 24fps): must throttle for remaining 9ms
  nowMs = 33;
  const [[firstVfcId, firstVfcCb]] = [...env.pendingVfc.entries()];
  env.pendingVfc.delete(firstVfcId);
  firstVfcCb(nowMs);
  assert.equal(sendCount, 1, 'early video frame must be throttled until profile deadline');
  assert.equal(env.scheduledTimers.size, 1, 'should schedule deadline-compensated throttle timer');
  const [[throttleTimerId, throttleTimer]] = [...env.scheduledTimers.entries()];
  assert.equal(
    throttleTimer.delay,
    9,
    'throttle delay must compensate for elapsed 33ms of 42ms interval',
  );

  // Fire throttle timer at 42ms -> triggers segmentation and re-arms rVFC
  nowMs = 42;
  env.scheduledTimers.delete(throttleTimerId);
  throttleTimer.fn();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(sendCount, 2);
  assert.equal(env.pendingVfc.size, 1, 'should re-arm requestVideoFrameCallback after frame');
  assert.equal(env.getRafCalls(), 0, 'must never call requestAnimationFrame');

  // Stop while rVFC is pending -> cancels handle cleanly with zero leaked callbacks
  const [pendingHandle] = [...env.pendingVfc.keys()];
  processor.stop();
  assert.equal(env.pendingVfc.size, 0, 'rVFC handle must be cleared on stop');
  assert.deepEqual(env.cancelledVfcIds, [pendingHandle]);
  assert.equal(env.scheduledTimers.size, 0, 'timers must be cleared on stop');
});

test('createWebcamBlurProcessor fallback uses deadline-compensated setTimeout without rAF and skips duplicate frames via currentTime', async () => {
  async function runVirtualClockBenchmark({
    profileFps,
    cameraFps,
    inferenceMs,
    durationMs = 1000,
  }) {
    const env = createMockCanvasEnv({ withVideoFrameCallback: false });
    const rawStream = createFakeStream('raw-fallback-pacing');
    let nowMs = 0;
    const segmentedTimes = [];
    const timerQueue = [];
    let nextId = 1;

    const setTimeoutFn = (fn, delay = 0) => {
      const id = nextId++;
      timerQueue.push({ id, dueMs: nowMs + Math.max(0, delay), fn, delay, cancelled: false });
      return id;
    };
    const clearTimeoutFn = (id) => {
      for (const item of timerQueue) {
        if (item.id === id) item.cancelled = true;
      }
    };

    const cameraFrameIntervalMs = 1000 / cameraFps;
    const updateVideoTime = () => {
      const video = env.videos[0];
      if (!video) return;
      const frameIndex = Math.floor(nowMs / cameraFrameIntervalMs);
      video.currentTime = (frameIndex * cameraFrameIntervalMs) / 1000;
    };

    const processor = createWebcamBlurProcessor({
      rawStream,
      blurMode: 'light',
      profile: {
        width: profileFps === 15 ? WEBCAM_LOW_BW_WIDTH : WEBCAM_DEFAULT_WIDTH,
        height: profileFps === 15 ? WEBCAM_LOW_BW_HEIGHT : WEBCAM_DEFAULT_HEIGHT,
        frameRate: profileFps,
      },
      doc: env.doc,
      win: env.win,
      setTimeoutFn,
      clearTimeoutFn,
      nowFn: () => nowMs,
      createSegmenter: async () => {
        updateVideoTime();
        return {
          segmentForVideo(image) {
            segmentedTimes.push(image.currentTime);
            nowMs += inferenceMs;
            updateVideoTime();
            const mask = createMockConfidenceMask();
            return {
              confidenceMasks: [mask],
              close() {
                mask.close();
              },
            };
          },
          async close() {},
        };
      },
    });

    await processor.start();

    while (true) {
      const pending = timerQueue.filter((item) => !item.cancelled && item.dueMs <= durationMs);
      if (pending.length === 0) break;
      pending.sort((a, b) => a.dueMs - b.dueMs || a.id - b.id);
      const next = pending[0];
      next.cancelled = true;
      nowMs = next.dueMs;
      updateVideoTime();
      next.fn();
      // Flush microtasks for async processSingleFrame
      await Promise.resolve();
      await Promise.resolve();
    }

    processor.stop();
    const uniqueFrames = new Set(segmentedTimes).size;
    return {
      totalPasses: segmentedTimes.length,
      uniqueFrames,
      duplicates: segmentedTimes.length - uniqueFrames,
      rafCalls: env.getRafCalls(),
    };
  }

  // 24 fps profile under 25 ms inference on 30 fps camera -> near 23.8 fps, zero rAF
  const default24 = await runVirtualClockBenchmark({
    profileFps: 24,
    cameraFps: 30,
    inferenceMs: 25,
    durationMs: 1000,
  });
  assert.equal(default24.rafCalls, 0, 'fallback loop must not call requestAnimationFrame');
  assert.ok(
    default24.totalPasses >= 23 && default24.totalPasses <= 25,
    `expected ~23.8 fps (23-25 frames/s), got ${default24.totalPasses}`,
  );
  assert.equal(default24.duplicates, 0);

  // 15 fps profile under 25 ms inference on 30 fps camera -> near 14.9 fps, zero rAF
  const lowBw15 = await runVirtualClockBenchmark({
    profileFps: 15,
    cameraFps: 30,
    inferenceMs: 25,
    durationMs: 1000,
  });
  assert.equal(lowBw15.rafCalls, 0);
  assert.ok(
    lowBw15.totalPasses >= 14 && lowBw15.totalPasses <= 16,
    `expected ~14.9 fps (14-16 frames/s), got ${lowBw15.totalPasses}`,
  );
  assert.equal(lowBw15.duplicates, 0);

  // 10 fps camera under 24 fps profile -> 0 duplicate segmentation passes
  const slowCam10 = await runVirtualClockBenchmark({
    profileFps: 24,
    cameraFps: 10,
    inferenceMs: 25,
    durationMs: 1000,
  });
  assert.equal(slowCam10.rafCalls, 0);
  assert.equal(slowCam10.duplicates, 0, 'must skip unchanged frames and produce 0 duplicates');
  assert.ok(
    slowCam10.uniqueFrames >= 10 && slowCam10.uniqueFrames <= 11,
    `expected 10-11 unique frames on 10 fps camera, got ${slowCam10.uniqueFrames}`,
  );
});

test('createProximityWebcamController keeps Off zero-overhead, lazy-loads blur, avoids raw leaks, swaps via replaceTrack, and stops both raw & blurred tracks', async () => {
  const selfId = '00000000-0000-4000-8000-000000000001';
  const peerId = '00000000-0000-4000-8000-000000000002';
  const others = new Map([
    [peerId, { id: peerId, name: 'Elena', x: 1, north: 0, floor: 0, camera: true }],
  ]);
  const signals = [];
  const cameraStates = [];
  const pcs = [];

  let loadCalls = 0;
  const createdProcessors = [];
  const rawStreams = [];

  const controller = createProximityWebcamController({
    getSelf: () => ({ id: selfId, x: 0, north: 0, floor: 0 }),
    others,
    sendCameraState: (enabled) => {
      cameraStates.push({ enabled, streamId: controller.localStream?.id ?? null });
      return true;
    },
    sendRtcSignal: (payload) => {
      signals.push(payload);
      return true;
    },
    mediaDevices: {
      async getUserMedia() {
        const stream = createFakeStream(`raw-${rawStreams.length + 1}`);
        rawStreams.push(stream);
        return stream;
      },
    },
    PeerConnection: class extends FakeRTCPeerConnection {
      constructor() {
        super();
        pcs.push(this);
      }
    },
    win: { isSecureContext: true, location: { hostname: '127.0.0.1' } },
    loadBlurProcessor: async () => {
      loadCalls += 1;
      return ({ rawStream, blurMode, profile, onError }) => {
        const outStream = createFakeStream(`blur-${createdProcessors.length + 1}`);
        const proc = {
          rawStream,
          blurMode,
          profile,
          onError,
          outputStream: outStream,
          stopped: false,
          modeChanges: [],
          async start() {
            return outStream;
          },
          setBlurMode(next) {
            this.blurMode = next;
            this.modeChanges.push(next);
          },
          stop() {
            this.stopped = true;
            for (const track of outStream.getTracks()) track.stop();
          },
        };
        createdProcessors.push(proc);
        return proc;
      };
    },
  });

  // 1. Start with blur Off -> zero segmentation assets loaded
  const enableOff = await controller.enable();
  assert.equal(enableOff.ok, true);
  assert.equal(loadCalls, 0, 'blur loader must not run when blur is Off');
  assert.equal(controller.localStream, rawStreams[0]);
  assert.equal(pcs.length, 1);
  // Flush the initial async offer started by reconcilePeers() during enable().
  await new Promise((resolve) => setTimeout(resolve, 0));
  const initialOfferCount = signals.filter((s) => s.type === 'rtc_offer').length;
  assert.equal(initialOfferCount, 1, 'initial enable should send one offer');

  // 2. Toggle blur on during live call -> lazy loads & swaps via replaceTrack without SDP renegotiation
  const toggleOn = await controller.toggleBlur();
  assert.equal(toggleOn.ok, true);
  assert.equal(controller.blurMode, 'light');
  assert.equal(loadCalls, 1);
  assert.equal(controller.localStream, createdProcessors[0].outputStream);
  assert.equal(pcs[0].replaceTrackCalls.length, 1);
  assert.equal(pcs[0].replaceTrackCalls[0], createdProcessors[0].outputStream.getVideoTracks()[0]);
  assert.equal(
    signals.filter((s) => s.type === 'rtc_offer').length,
    initialOfferCount,
    'blur toggle must not trigger SDP renegotiation',
  );

  // 3. Switch Light -> Strong updates in-place without restarting processor
  const toStrong = await controller.setBlurMode('strong');
  assert.equal(toStrong.ok, true);
  assert.equal(controller.blurMode, 'strong');
  assert.equal(controller.preferredBlurMode, 'strong');
  assert.equal(createdProcessors.length, 1);
  assert.deepEqual(createdProcessors[0].modeChanges, ['strong']);

  // 4. Toggle blur Off -> replaceTrack back to raw track and stop blur processor
  const toggleOff = await controller.toggleBlur();
  assert.equal(toggleOff.ok, true);
  assert.equal(controller.blurMode, 'off');
  assert.equal(controller.localStream, rawStreams[0]);
  assert.equal(pcs[0].replaceTrackCalls.at(-1), rawStreams[0].getVideoTracks()[0]);
  assert.equal(createdProcessors[0].stopped, true);

  // 5. Disable camera, enable blur BEFORE starting camera -> zero raw frame leaks on start
  controller.disable();
  assert.equal(rawStreams[0].getVideoTracks()[0].stopped, true);
  await controller.setBlurMode('strong');
  await controller.enable();
  assert.equal(controller.localStream, createdProcessors[1].outputStream);
  assert.equal(cameraStates.at(-1).streamId, createdProcessors[1].outputStream.id);

  // 6. Switching to Low-bandwidth scales blur processor profile to 320x180 @ 15fps
  await controller.setLowBandwidth(true);
  assert.equal(createdProcessors.at(-1).profile.width, WEBCAM_LOW_BW_WIDTH);
  assert.equal(createdProcessors.at(-1).profile.height, WEBCAM_LOW_BW_HEIGHT);
  assert.equal(createdProcessors.at(-1).profile.frameRate, WEBCAM_LOW_BW_FPS);

  // 7. Disabling camera stops both raw camera track and processed canvas stream track
  const activeRawTrack = rawStreams.at(-1).getVideoTracks()[0];
  const activeBlurTrack = createdProcessors.at(-1).outputStream.getVideoTracks()[0];
  controller.disable();
  assert.equal(activeRawTrack.stopped, true);
  assert.equal(activeBlurTrack.stopped, true);
  assert.equal(createdProcessors.at(-1).stopped, true);
});

test('createProximityWebcamController fails closed to blur_failed_paused on startup and live toggle failure until explicit user choice', async () => {
  const selfId = '00000000-0000-4000-8000-000000000001';
  const peerId = '00000000-0000-4000-8000-000000000002';
  const others = new Map([
    [peerId, { id: peerId, name: 'Elena', x: 1, north: 0, floor: 0, camera: true }],
  ]);
  const fallbacks = [];
  const cameraStates = [];
  const pcs = [];
  let rawCount = 0;
  const rawStreams = [];
  let resolveBlurStart = null;

  const controller = createProximityWebcamController({
    getSelf: () => ({ id: selfId, x: 0, north: 0, floor: 0 }),
    others,
    sendCameraState: (enabled) => {
      cameraStates.push(enabled);
      return true;
    },
    onBlurFallback: (reason) => fallbacks.push(reason),
    mediaDevices: {
      async getUserMedia() {
        const s = createFakeStream(`raw-fallback-${++rawCount}`);
        rawStreams.push(s);
        return s;
      },
    },
    PeerConnection: class extends FakeRTCPeerConnection {
      constructor() {
        super();
        pcs.push(this);
      }
    },
    win: { isSecureContext: true, location: { hostname: '127.0.0.1' } },
    loadBlurProcessor: async () => () => ({
      async start() {
        if (resolveBlurStart) {
          await new Promise((resolve) => {
            resolveBlurStart = resolve;
          });
        }
        throw new Error('simulated_model_load_failure');
      },
      stop() {},
    }),
  });

  // 1. Hold blur startup in flight: pending stays true, camera is not published
  resolveBlurStart = () => {};
  await controller.setBlurMode('light');
  const pendingEnable = controller.enable();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(controller.pending, true, 'pending must remain true during blur initialization');
  assert.equal(controller.blurPending, true, 'blurPending must be true during blur initialization');
  assert.equal(controller.blurState, 'preparing');
  assert.equal(controller.enabled, false, 'camera must not publish before blur resolves');
  assert.equal(controller.localStream, null, 'localStream must stay null before blur resolves');
  assert.equal(
    controller.rawStream,
    rawStreams[0],
    'rawStream is available for local-only preview',
  );
  assert.deepEqual(cameraStates, [], 'sendCameraState(true) must not fire during blur startup');
  assert.equal(pcs.length, 0, 'no RTCPeerConnection should attach raw track during blur startup');

  // Resolve blur failure -> enters blur_failed_paused without publishing raw track
  const release = resolveBlurStart;
  resolveBlurStart = null;
  release();
  const res = await pendingEnable;
  assert.equal(res.ok, false);
  assert.equal(res.reason, 'blur_failed_paused');
  assert.equal(res.paused, true);
  assert.equal(controller.enabled, false);
  assert.equal(controller.pending, false);
  assert.equal(controller.blurPending, false);
  assert.equal(controller.blurState, 'blur_failed_paused');
  assert.equal(controller.blurPaused, true);
  assert.equal(
    controller.localStream,
    null,
    'raw track must not become localStream on blur failure',
  );
  assert.equal(controller.rawStream, rawStreams[0], 'local preview stays open until user chooses');
  assert.deepEqual(cameraStates, [], 'sendCameraState(true) must never fire on blur failure');
  assert.equal(pcs.length, 0, 'no peer track may be attached on blur failure');
  assert.deepEqual(fallbacks, ['simulated_model_load_failure']);

  // 2. Explicit "Stream without blur" clears blurMode and publishes raw track
  const confirmed = controller.confirmStreamWithoutBlur();
  assert.equal(confirmed.ok, true);
  assert.equal(controller.enabled, true);
  assert.equal(controller.blurMode, 'off');
  assert.equal(controller.blurState, 'idle');
  assert.equal(controller.localStream, rawStreams[0]);
  assert.deepEqual(cameraStates, [true]);
  assert.equal(pcs.length, 1);
  assert.equal(pcs[0].addTrackCalls[0].track, rawStreams[0].getVideoTracks()[0]);

  // 3. Live toggle to blur that fails -> pauses outbound peer track (replaceTrack(null)) and notifies camera off
  const liveBlurRes = await controller.setBlurMode('strong');
  assert.equal(liveBlurRes.ok, false);
  assert.equal(liveBlurRes.reason, 'blur_failed_paused');
  assert.equal(controller.enabled, false);
  assert.equal(controller.blurState, 'blur_failed_paused');
  assert.equal(controller.localStream, null);
  assert.equal(
    pcs[0].replaceTrackCalls.at(-1),
    null,
    'live blur failure must pause outbound peer video track',
  );
  assert.deepEqual(cameraStates, [true, false]);

  // 4. Choosing "Keep camera off" (disable) stops hardware camera immediately
  controller.disable();
  assert.equal(rawStreams[0].getVideoTracks()[0].stopped, true);
  assert.equal(controller.blurState, 'idle');
  assert.equal(controller.rawStream, null);
});

test('createWebcamBubblesHudController renders blurPending, blurPaused, aria-pressed, and tap-to-reveal self controls', () => {
  const strip = createMockDomElement('div');
  const doc = {
    createElement: (tag) => createMockDomElement(tag),
    createElementNS: (_ns, tag) => createMockDomElement(tag),
  };
  let blurMode = 'off';
  let blurPending = false;
  let blurPaused = false;
  const webcam = {
    enabled: true,
    mirrored: true,
    localStream: createFakeStream('self-stream'),
    get blurMode() {
      return blurMode;
    },
    get blurPending() {
      return blurPending;
    },
    get blurPaused() {
      return blurPaused;
    },
    getRemoteStreams: () => new Map(),
  };

  const hud = createWebcamBubblesHudController({
    strip,
    getSelf: () => ({ id: 'self', name: 'You', x: 0, z: 0, mic: false, speaking: false }),
    others: new Map(),
    getWebcam: () => webcam,
    onToggleBlur: () => {
      blurMode = blurMode === 'off' ? 'light' : 'off';
      hud.sync();
    },
    doc,
  });

  hud.sync();
  const selfTile = strip.children[0];
  const actions = selfTile.children.find((c) => c.className === 'webcam-bubble-actions');
  assert.ok(actions, 'expected .webcam-bubble-actions container on self tile');
  const flipBtn = actions.children.find((c) => c.className.includes('webcam-bubble-flip'));
  const blurBtn = actions.children.find((c) => c.className.includes('webcam-bubble-blur'));
  assert.ok(flipBtn, 'expected mirror flip button');
  assert.ok(blurBtn, 'expected background blur toggle button');
  assert.equal(selfTile.dataset.controlsOpen, 'false');
  assert.equal(blurBtn.getAttribute('aria-pressed'), 'false');
  assert.equal(blurBtn.getAttribute('aria-busy'), 'false');
  assert.equal(blurBtn.dataset.blurState, 'off');
  assert.equal(blurBtn.getAttribute('aria-label'), 'webcam.blurToggleOn');
  assert.equal(blurBtn.title, 'webcam.blurToggleOn');

  // Pending blur must keep aria-pressed="false", set aria-busy="true", and disable duplicate clicks
  blurPending = true;
  hud.sync();
  assert.equal(blurBtn.getAttribute('aria-pressed'), 'false');
  assert.equal(blurBtn.getAttribute('aria-busy'), 'true');
  assert.equal(blurBtn.dataset.blurState, 'pending');
  assert.equal(blurBtn.disabled, true);
  assert.equal(blurBtn.getAttribute('aria-label'), 'webcam.blurPreparing');

  // Paused blur must keep aria-pressed="false" and reflect paused state
  blurPending = false;
  blurPaused = true;
  hud.sync();
  assert.equal(blurBtn.getAttribute('aria-pressed'), 'false');
  assert.equal(blurBtn.getAttribute('aria-busy'), 'false');
  assert.equal(blurBtn.dataset.blurState, 'paused');
  assert.equal(blurBtn.disabled, false);
  assert.equal(blurBtn.getAttribute('aria-label'), 'webcam.blurPaused');

  // Active blur sets aria-pressed="true"
  blurPaused = false;
  blurBtn.dispatch('click');
  assert.equal(blurBtn.getAttribute('aria-pressed'), 'true');
  assert.equal(blurBtn.dataset.blurState, 'on');
  assert.equal(blurBtn.getAttribute('aria-label'), 'webcam.blurToggleOff');
  assert.equal(blurBtn.title, 'webcam.blurToggleOff');

  blurBtn.dispatch('click');
  assert.equal(blurBtn.getAttribute('aria-pressed'), 'false');
  assert.equal(blurBtn.dataset.blurState, 'off');
  assert.equal(blurBtn.getAttribute('aria-label'), 'webcam.blurToggleOn');

  // Clicking plain self-bubble wrapper div must not toggle controls; native disclosure button toggles tray
  selfTile.dispatch('click');
  assert.equal(selfTile.dataset.controlsOpen, 'false');
  const toggleBtn = selfTile.children.find((c) => c.className.includes('webcam-bubble-hit'));
  assert.ok(toggleBtn, 'expected native disclosure button with .webcam-bubble-hit');
  assert.equal(toggleBtn.tagName, 'BUTTON');
  assert.equal(toggleBtn.type, 'button');
  assert.equal(toggleBtn.getAttribute('aria-expanded'), 'false');
  toggleBtn.dispatch('click');
  assert.equal(selfTile.dataset.controlsOpen, 'true');
  assert.equal(toggleBtn.getAttribute('aria-expanded'), 'true');
  toggleBtn.dispatch('click');
  assert.equal(selfTile.dataset.controlsOpen, 'false');
  assert.equal(toggleBtn.getAttribute('aria-expanded'), 'false');
});

test('createProximityWebcamController fails closed into blur_failed_paused when blur module load rejects', async () => {
  const rawStream = createFakeStream('raw-chunk-fail');
  const sentStates = [];
  const fallbacks = [];

  const rtc = createProximityWebcamController({
    getSelf: () => ({ id: 'self', x: 0, y: 0, z: 0, camera: false }),
    others: new Map(),
    sendCameraState: (enabled) => sentStates.push(enabled),
    sendSignal: () => {},
    mediaDevices: { getUserMedia: async () => rawStream },
    PeerConnection: FakeRTCPeerConnection,
    win: { isSecureContext: true, location: { hostname: '127.0.0.1' } },
    onBlurFallback: (reason) => fallbacks.push(reason),
    loadBlurProcessor: async () => {
      throw new Error('Failed to fetch dynamically imported module');
    },
  });

  await rtc.setBlurMode('light');
  const result = await rtc.enable();
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'blur_failed_paused');
  assert.equal(rtc.pending, false);
  assert.equal(rtc.enabled, false);
  assert.equal(rtc.blurPaused, true);
  assert.equal(rtc.blurState, 'blur_failed_paused');
  assert.equal(rtc.localStream, null);
  assert.equal(rtc.rawStream, rawStream);
  assert.deepEqual(sentStates, []);
  assert.deepEqual(fallbacks, ['Failed to fetch dynamically imported module']);

  rtc.disable();
  assert.equal(rawStream.getTracks()[0].stopped, true);
});

function createMockWebGL2Context({ omitTexSubImage2D = false } = {}) {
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
    RGBA: 0x1908,
    UNSIGNED_BYTE: 0x1401,
    FLOAT: 0x1406,
    ARRAY_BUFFER: 0x8892,
    STATIC_DRAW: 0x88e4,
    FRAMEBUFFER: 0x8d40,
    READ_FRAMEBUFFER: 0x8ca8,
    DRAW_FRAMEBUFFER: 0x8ca9,
    COLOR_ATTACHMENT0: 0x8ce0,
    TRIANGLE_STRIP: 0x0005,
    BLEND: 0x0be2,
    SCISSOR_TEST: 0x0c11,
    UNPACK_FLIP_Y_WEBGL: 0x9240,
    ACTIVE_TEXTURE: 0x84e0,
    FRAMEBUFFER_BINDING: 0x8ca6,
    CURRENT_PROGRAM: 0x8b8d,
    VIEWPORT: 0x0ba2,
    VERTEX_ARRAY_BINDING: 0x85b5,
    TEXTURE_BINDING_2D: 0x8069,
  };

  let nextId = 1;
  const created = {
    shaders: [],
    programs: [],
    textures: [],
    framebuffers: [],
    vaos: [],
    buffers: [],
  };
  const deleted = {
    shaders: [],
    programs: [],
    textures: [],
    framebuffers: [],
    vaos: [],
    buffers: [],
  };
  const texImage2DCalls = [];
  const texSubImage2DCalls = [];
  const drawCalls = [];
  const uniforms = new Map();
  const queryCounts = {
    getParameter: 0,
    isEnabled: 0,
    viewportAllocations: 0,
  };

  const state = {
    activeTexture: gl.TEXTURE0,
    framebuffer: null,
    program: null,
    viewport: Int32Array.from([0, 0, 640, 360]),
    vao: null,
    unpackFlipY: false,
    blend: false,
    scissor: false,
    texturesByUnit: new Map([
      [gl.TEXTURE0, null],
      [gl.TEXTURE1, null],
      [gl.TEXTURE2, null],
    ]),
  };

  Object.assign(gl, {
    _state: state,
    _created: created,
    _deleted: deleted,
    _texImage2DCalls: texImage2DCalls,
    _texSubImage2DCalls: texSubImage2DCalls,
    _drawCalls: drawCalls,
    _queryCounts: queryCounts,
    isContextLost: () => false,
    createShader(type) {
      const s = { id: nextId++, kind: 'shader', type };
      created.shaders.push(s);
      return s;
    },
    shaderSource() {},
    compileShader() {},
    getShaderParameter(_shader, pname) {
      return pname === gl.COMPILE_STATUS ? true : null;
    },
    getShaderInfoLog: () => '',
    deleteShader(shader) {
      deleted.shaders.push(shader);
    },
    createProgram() {
      const p = { id: nextId++, kind: 'program' };
      created.programs.push(p);
      return p;
    },
    attachShader() {},
    linkProgram() {},
    getProgramParameter(_program, pname) {
      return pname === gl.LINK_STATUS ? true : null;
    },
    getProgramInfoLog: () => '',
    deleteProgram(program) {
      deleted.programs.push(program);
    },
    getUniformLocation(program, name) {
      return { program, name };
    },
    useProgram(program) {
      state.program = program;
    },
    createVertexArray() {
      const v = { id: nextId++, kind: 'vao' };
      created.vaos.push(v);
      return v;
    },
    bindVertexArray(vao) {
      state.vao = vao;
    },
    deleteVertexArray(vao) {
      deleted.vaos.push(vao);
      if (state.vao === vao) state.vao = null;
    },
    createBuffer() {
      const b = { id: nextId++, kind: 'buffer' };
      created.buffers.push(b);
      return b;
    },
    bindBuffer() {},
    bufferData() {},
    enableVertexAttribArray() {},
    vertexAttribPointer() {},
    deleteBuffer(buffer) {
      deleted.buffers.push(buffer);
    },
    createTexture() {
      const t = { id: nextId++, kind: 'texture' };
      created.textures.push(t);
      return t;
    },
    activeTexture(unit) {
      state.activeTexture = unit;
    },
    bindTexture(_target, texture) {
      state.texturesByUnit.set(state.activeTexture, texture);
    },
    texParameteri() {},
    texImage2D(...args) {
      texImage2DCalls.push({
        texture: state.texturesByUnit.get(state.activeTexture),
        args,
      });
    },
    ...(omitTexSubImage2D
      ? {}
      : {
          texSubImage2D(...args) {
            texSubImage2DCalls.push({
              texture: state.texturesByUnit.get(state.activeTexture),
              args,
            });
          },
        }),
    deleteTexture(texture) {
      deleted.textures.push(texture);
      for (const [unit, bound] of state.texturesByUnit.entries()) {
        if (bound === texture) state.texturesByUnit.set(unit, null);
      }
    },
    createFramebuffer() {
      const f = { id: nextId++, kind: 'framebuffer' };
      created.framebuffers.push(f);
      return f;
    },
    bindFramebuffer(target, framebuffer) {
      if (target === gl.FRAMEBUFFER || target === gl.DRAW_FRAMEBUFFER) {
        state.framebuffer = framebuffer;
      }
    },
    framebufferTexture2D() {},
    deleteFramebuffer(framebuffer) {
      deleted.framebuffers.push(framebuffer);
      if (state.framebuffer === framebuffer) state.framebuffer = null;
    },
    viewport(x, y, w, h) {
      state.viewport = Int32Array.from([x, y, w, h]);
    },
    pixelStorei(pname, value) {
      if (pname === gl.UNPACK_FLIP_Y_WEBGL) {
        state.unpackFlipY = Boolean(value);
      }
    },
    enable(cap) {
      if (cap === gl.BLEND) state.blend = true;
      if (cap === gl.SCISSOR_TEST) state.scissor = true;
    },
    disable(cap) {
      if (cap === gl.BLEND) state.blend = false;
      if (cap === gl.SCISSOR_TEST) state.scissor = false;
    },
    isEnabled(cap) {
      queryCounts.isEnabled += 1;
      if (cap === gl.BLEND) return state.blend;
      if (cap === gl.SCISSOR_TEST) return state.scissor;
      return false;
    },
    getParameter(pname) {
      queryCounts.getParameter += 1;
      switch (pname) {
        case gl.ACTIVE_TEXTURE:
          return state.activeTexture;
        case gl.FRAMEBUFFER_BINDING:
          return state.framebuffer;
        case gl.CURRENT_PROGRAM:
          return state.program;
        case gl.VIEWPORT:
          queryCounts.viewportAllocations += 1;
          return Int32Array.from(state.viewport);
        case gl.VERTEX_ARRAY_BINDING:
          return state.vao;
        case gl.UNPACK_FLIP_Y_WEBGL:
          return state.unpackFlipY;
        case gl.TEXTURE_BINDING_2D:
          return state.texturesByUnit.get(state.activeTexture) ?? null;
        default:
          return null;
      }
    },
    uniform1f(loc, v) {
      if (loc) uniforms.set(`${loc.program.id}:${loc.name}`, v);
    },
    uniform1i(loc, v) {
      if (loc) uniforms.set(`${loc.program.id}:${loc.name}`, v);
    },
    uniform2f(loc, x, y) {
      if (loc) uniforms.set(`${loc.program.id}:${loc.name}`, [x, y]);
    },
    drawArrays(mode, first, count) {
      const programUniforms = {};
      if (state.program) {
        const prefix = `${state.program.id}:`;
        for (const [k, v] of uniforms.entries()) {
          if (k.startsWith(prefix)) {
            programUniforms[k.slice(prefix.length)] = v;
          }
        }
      }
      drawCalls.push({
        mode,
        first,
        count,
        framebuffer: state.framebuffer,
        program: state.program,
        viewport: [...state.viewport],
        tex0: state.texturesByUnit.get(gl.TEXTURE0),
        tex1: state.texturesByUnit.get(gl.TEXTURE1),
        tex2: state.texturesByUnit.get(gl.TEXTURE2),
        uniforms: programUniforms,
      });
    },
  });

  return gl;
}

function createMockWebGL2CanvasEnv({ omitTexSubImage2D = false, freezeGl = false } = {}) {
  const baseEnv = createMockCanvasEnv();
  const gl = createMockWebGL2Context({ omitTexSubImage2D });
  if (freezeGl) {
    Object.freeze(gl);
  }
  const canvasListeners = new Map();
  let webgl2Canvas = null;

  const origCreateElement = baseEnv.doc.createElement.bind(baseEnv.doc);
  baseEnv.doc.createElement = (tag) => {
    const el = origCreateElement(tag);
    if (tag === 'canvas') {
      const listeners = new Map();
      canvasListeners.set(el, listeners);
      el.addEventListener = (type, fn) => {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type).add(fn);
      };
      el.removeEventListener = (type, fn) => {
        listeners.get(type)?.delete(fn);
      };
      el.dispatch = (type, event = {}) => {
        for (const fn of listeners.get(type) ?? []) {
          fn(event);
        }
      };
      if (!webgl2Canvas) {
        webgl2Canvas = el;
        let boundContext = null;
        const origGetContext = el.getContext.bind(el);
        el.getContext = (kind) => {
          if (kind === 'webgl2') {
            if (boundContext && boundContext !== 'webgl2') return null;
            boundContext = 'webgl2';
            return gl;
          }
          if (boundContext === 'webgl2') return null;
          boundContext = kind;
          return origGetContext(kind);
        };
      }
    }
    return el;
  };

  return {
    ...baseEnv,
    gl,
    getCanvasListeners: (canvas) => canvasListeners.get(canvas) ?? new Map(),
  };
}

test('defaultCreateSegmenter passes optional canvas via VisionTaskOptions.canvas on GPU delegate and omits it on CPU fallback', async () => {
  const gpuCalls = [];
  const fakeVision = { wasmLoaderPath: '/assets/tasks-vision/vision_wasm_internal.js' };
  const fakeCanvas = { tagName: 'CANVAS' };
  const fakeSegmenter = { segmentForVideo() {}, close() {} };

  const gpuSegmenter = await defaultCreateSegmenter({
    canvas: fakeCanvas,
    filesetResolver: {
      async forVisionTasks() {
        return fakeVision;
      },
    },
    imageSegmenterClass: {
      async createFromOptions(_vision, options) {
        gpuCalls.push(options);
        return fakeSegmenter;
      },
    },
  });

  assert.equal(gpuSegmenter, fakeSegmenter);
  assert.equal(gpuCalls.length, 1);
  assert.equal(gpuCalls[0].baseOptions.delegate, 'GPU');
  assert.equal(gpuCalls[0].canvas, fakeCanvas);

  const fallbackCalls = [];
  await defaultCreateSegmenter({
    canvas: fakeCanvas,
    filesetResolver: {
      async forVisionTasks() {
        return fakeVision;
      },
    },
    imageSegmenterClass: {
      async createFromOptions(_vision, options) {
        fallbackCalls.push(options);
        if (options.baseOptions.delegate === 'GPU') {
          throw new Error('gpu_delegate_unavailable');
        }
        return fakeSegmenter;
      },
    },
  });

  assert.equal(fallbackCalls.length, 2);
  assert.equal(fallbackCalls[0].canvas, fakeCanvas);
  assert.equal(fallbackCalls[1].baseOptions.delegate, 'CPU');
  assert.equal('canvas' in fallbackCalls[1], false);
});

test('createWebcamBlurProcessor composites on shared WebGL2 canvas via callback-mode segmentForVideo with zero getAsFloat32Array/putImageData calls, restores GL state, resizes in-place, and disposes resources', async () => {
  const env = createMockWebGL2CanvasEnv();
  const rawStream = createFakeStream('raw-webgl2');
  const errors = [];
  const segmenterOptionsSeen = [];
  let callbackModeCalls = 0;
  let floatReadbackCalls = 0;
  let getAsWebGLTextureCalls = 0;
  let closedSegmenter = false;

  const maskTexture = { id: 999, kind: 'mp-mask-texture' };
  const externalFbo = { id: 701, kind: 'mp-fbo' };
  const externalProgram = { id: 702, kind: 'mp-program' };
  const externalVao = { id: 703, kind: 'mp-vao' };
  const externalTex0 = { id: 704, kind: 'mp-tex0' };
  const externalTex1 = { id: 705, kind: 'mp-tex1' };
  const externalTex2 = { id: 706, kind: 'mp-tex2' };

  const setExternalMediaPipeState = () => {
    env.gl.bindFramebuffer(env.gl.FRAMEBUFFER, externalFbo);
    env.gl.useProgram(externalProgram);
    env.gl.viewport(4, 8, 256, 144);
    env.gl.bindVertexArray(externalVao);
    env.gl.activeTexture(env.gl.TEXTURE0);
    env.gl.bindTexture(env.gl.TEXTURE_2D, externalTex0);
    env.gl.activeTexture(env.gl.TEXTURE1);
    env.gl.bindTexture(env.gl.TEXTURE_2D, externalTex1);
    env.gl.activeTexture(env.gl.TEXTURE2);
    env.gl.bindTexture(env.gl.TEXTURE_2D, externalTex2);
    env.gl.activeTexture(env.gl.TEXTURE1);
    env.gl.pixelStorei(env.gl.UNPACK_FLIP_Y_WEBGL, true);
    env.gl.enable(env.gl.BLEND);
    env.gl.enable(env.gl.SCISSOR_TEST);
  };

  const assertExternalMediaPipeStateRestored = () => {
    assert.equal(env.gl._state.framebuffer, externalFbo);
    assert.equal(env.gl._state.program, externalProgram);
    assert.deepEqual([...env.gl._state.viewport], [4, 8, 256, 144]);
    assert.equal(env.gl._state.vao, externalVao);
    assert.equal(env.gl._state.activeTexture, env.gl.TEXTURE1);
    assert.equal(env.gl._state.texturesByUnit.get(env.gl.TEXTURE0), externalTex0);
    assert.equal(env.gl._state.texturesByUnit.get(env.gl.TEXTURE1), externalTex1);
    assert.equal(env.gl._state.texturesByUnit.get(env.gl.TEXTURE2), externalTex2);
    assert.equal(env.gl._state.unpackFlipY, true);
    assert.equal(env.gl._state.blend, true);
    assert.equal(env.gl._state.scissor, true);
  };

  let omitMaskOnNextFrame = false;

  const processor = createWebcamBlurProcessor({
    rawStream,
    blurMode: 'light',
    lowBandwidth: false,
    doc: env.doc,
    win: env.win,
    setTimeoutFn: env.setTimeoutFn,
    clearTimeoutFn: env.clearTimeoutFn,
    onError: (reason) => errors.push(reason),
    createSegmenter: async (options) => {
      segmenterOptionsSeen.push(options);
      return {
        segmentForVideo(_video, _timestampMs, callback) {
          assert.equal(typeof callback, 'function', 'must invoke segmentForVideo in callback mode');
          callbackModeCalls += 1;
          setExternalMediaPipeState();
          const result = omitMaskOnNextFrame
            ? { confidenceMasks: [], close() {} }
            : {
                confidenceMasks: [
                  {
                    width: 256,
                    height: 144,
                    hasWebGLTexture: () => true,
                    getAsWebGLTexture() {
                      getAsWebGLTextureCalls += 1;
                      return maskTexture;
                    },
                    getAsFloat32Array() {
                      floatReadbackCalls += 1;
                      throw new Error('must not call getAsFloat32Array on WebGL2 path');
                    },
                    close() {},
                  },
                ],
                close() {},
              };
          callback(result);
          assertExternalMediaPipeStateRestored();
        },
        async close() {
          closedSegmenter = true;
        },
      };
    },
  });

  const stream = await processor.start();
  assert.equal(stream, env.outputStream);
  assert.equal(segmenterOptionsSeen.length, 1);
  assert.equal(
    segmenterOptionsSeen[0].canvas,
    env.canvases[0],
    'must share outputCanvas with ImageSegmenter',
  );
  assert.equal(env.canvases.length, 1, 'WebGL2 path must not allocate 2D blur/mask canvases');
  assert.equal(callbackModeCalls, 1);
  assert.equal(getAsWebGLTextureCalls, 1);
  assert.equal(floatReadbackCalls, 0, 'zero getAsFloat32Array() calls on WebGL2 path');

  // Verify 3-pass WebGL2 draw sequence: horiz blur (160x90), vert blur (160x90), composite (640x360)
  assert.equal(env.gl._drawCalls.length, 3);
  assert.deepEqual(env.gl._drawCalls[0].viewport, [0, 0, 160, 90]);
  assert.equal(env.gl._drawCalls[0].uniforms.uSigma, 1.75);
  assert.deepEqual(env.gl._drawCalls[0].uniforms.uDirection, [1 / 160, 0]);
  assert.deepEqual(env.gl._drawCalls[1].viewport, [0, 0, 160, 90]);
  assert.deepEqual(env.gl._drawCalls[1].uniforms.uDirection, [0, 1 / 90]);
  assert.equal(env.gl._drawCalls[2].framebuffer, null);
  assert.deepEqual(env.gl._drawCalls[2].viewport, [0, 0, 640, 360]);
  assert.equal(env.gl._drawCalls[2].uniforms.uHasMask, 1);
  assert.equal(env.gl._drawCalls[2].tex2, maskTexture);

  // Switch to strong blur & low-bandwidth dimensions in-place without restarting segmenter or creating new GL objects
  const initialPrograms = env.gl._created.programs.length;
  const initialFbos = env.gl._created.framebuffers.length;
  const initialTextures = env.gl._created.textures.length;
  processor.setBlurMode('strong');
  processor.setProfile({
    width: WEBCAM_LOW_BW_WIDTH,
    height: WEBCAM_LOW_BW_HEIGHT,
    frameRate: WEBCAM_LOW_BW_FPS,
  });
  assert.equal(segmenterOptionsSeen.length, 1, 'profile resize must not restart segmenter');
  assert.equal(env.gl._created.programs.length, initialPrograms);
  assert.equal(env.gl._created.framebuffers.length, initialFbos);
  assert.equal(env.gl._created.textures.length, initialTextures);

  env.gl._drawCalls.length = 0;
  const [[timerId1, timer1]] = [...env.scheduledTimers.entries()];
  env.scheduledTimers.delete(timerId1);
  timer1.fn();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(env.gl._drawCalls.length, 3);
  assert.deepEqual(env.gl._drawCalls[0].viewport, [0, 0, 80, 45]);
  assert.equal(env.gl._drawCalls[0].uniforms.uSigma, 4);
  assert.deepEqual(env.gl._drawCalls[2].viewport, [0, 0, 320, 180]);
  assert.equal(env.gl._drawCalls[2].uniforms.uHasMask, 1);
  assert.equal(floatReadbackCalls, 0);

  // Missing mask -> privacy-safe full-frame blur (uHasMask = 0)
  omitMaskOnNextFrame = true;
  env.gl._drawCalls.length = 0;
  const [[timerId2, timer2]] = [...env.scheduledTimers.entries()];
  env.scheduledTimers.delete(timerId2);
  timer2.fn();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(env.gl._drawCalls.length, 3);
  assert.equal(env.gl._drawCalls[2].uniforms.uHasMask, 0);
  assert.equal(env.gl._drawCalls[2].tex2, null);

  // Trigger webglcontextlost directly on outputCanvas -> stops cleanly, disposes all GL resources, and detaches listeners
  const canvasListeners = env.getCanvasListeners(env.canvases[0]);
  assert.equal(canvasListeners.get('webglcontextlost')?.size, 1);
  env.canvases[0].dispatch('webglcontextlost', { preventDefault() {} });
  assert.deepEqual(errors, ['webgl_context_lost']);
  assert.equal(processor.stopped, true);
  assert.equal(closedSegmenter, true);
  assert.equal(canvasListeners.get('webglcontextlost')?.size, 0);
  assert.equal(env.gl._deleted.programs.length, env.gl._created.programs.length);
  assert.equal(env.gl._deleted.framebuffers.length, env.gl._created.framebuffers.length);
  assert.equal(env.gl._deleted.textures.length, env.gl._created.textures.length);
  assert.equal(env.gl._deleted.vaos.length, env.gl._created.vaos.length);
  assert.equal(env.gl._deleted.buffers.length, env.gl._created.buffers.length);
});

test('createWebcamBlurProcessor falls back to Canvas 2D when WebGL2 is available but segmenter returns a CPU-only mask without getAsWebGLTexture', async () => {
  const env = createMockWebGL2CanvasEnv();
  const rawStream = createFakeStream('raw-cpu-fallback');

  const processor = createWebcamBlurProcessor({
    rawStream,
    blurMode: 'light',
    doc: env.doc,
    win: env.win,
    setTimeoutFn: env.setTimeoutFn,
    clearTimeoutFn: env.clearTimeoutFn,
    createSegmenter: async () => ({
      segmentForVideo(_video, _timestampMs, callback) {
        const mask = createMockConfidenceMask();
        callback({
          confidenceMasks: [mask],
          close() {
            mask.close();
          },
        });
      },
      async close() {},
    }),
  });

  const stream = await processor.start();
  assert.equal(stream, env.outputStream);
  // WebGL2 resources were disposed upon falling back to Canvas 2D
  assert.equal(env.gl._deleted.programs.length, env.gl._created.programs.length);
  assert.equal(env.gl._deleted.framebuffers.length, env.gl._created.framebuffers.length);
  assert.equal(env.gl._deleted.textures.length, env.gl._created.textures.length);
  // A fresh 2D outputCanvas + blurCanvas + maskCanvas were created and used
  assert.equal(env.canvases.length, 4);
  const putOp = env.canvases[3].ctx.ops.find((op) => Array.isArray(op) && op[0] === 'putImageData');
  assert.ok(putOp, 'expected Canvas 2D fallback to rasterize CPU mask via putImageData');

  processor.stop();
});

test('createWebcamBlurProcessor WebGL2 steady-state frames perform zero GL queries, reuse videoTex via texSubImage2D, reallocate on video resize, and preserve MediaPipe state across blur and preset modes', async () => {
  for (const mode of ['light', 'plaza-de-flores']) {
    const env = createMockWebGL2CanvasEnv();
    // Preset rendering uses 2D canvas drawing primitives on a separate preset canvas.
    const origCreateElement = env.doc.createElement.bind(env.doc);
    env.doc.createElement = (tag) => {
      const el = origCreateElement(tag);
      if (tag === 'canvas' && el.ctx) {
        const stubGrad = { addColorStop() {} };
        Object.assign(el.ctx, {
          createLinearGradient: () => stubGrad,
          createRadialGradient: () => stubGrad,
          fillRect() {},
          strokeRect() {},
          beginPath() {},
          closePath() {},
          moveTo() {},
          lineTo() {},
          arc() {},
          ellipse() {},
          quadraticCurveTo() {},
          bezierCurveTo() {},
          fill() {},
          stroke() {},
          translate() {},
          rotate() {},
          scale() {},
        });
      }
      return el;
    };

    const rawStream = createFakeStream(`raw-webgl2-${mode}`);
    const maskTexture = { id: 900, kind: 'mp-mask-texture' };
    const externalFbo = { id: 801, kind: 'mp-fbo' };
    const externalReadFbo = { id: 802, kind: 'mp-read-fbo' };
    const externalProgram = { id: 803, kind: 'mp-program' };
    const externalVao = { id: 804, kind: 'mp-vao' };
    const externalTex0 = { id: 805, kind: 'mp-tex0' };
    const externalTex1 = { id: 806, kind: 'mp-tex1' };
    const externalTex2 = { id: 807, kind: 'mp-tex2' };
    const tempFbo = { id: 808, kind: 'mp-temp-fbo' };
    const tempVao = { id: 809, kind: 'mp-temp-vao' };
    const tempTex = { id: 810, kind: 'mp-temp-tex' };

    let deleteBoundObjectsOnFrame = false;

    const processor = createWebcamBlurProcessor({
      rawStream,
      blurMode: mode,
      lowBandwidth: false,
      doc: env.doc,
      win: env.win,
      setTimeoutFn: env.setTimeoutFn,
      clearTimeoutFn: env.clearTimeoutFn,
      createSegmenter: async () => ({
        segmentForVideo(_video, _timestampMs, callback) {
          if (deleteBoundObjectsOnFrame) {
            env.gl.bindFramebuffer(env.gl.DRAW_FRAMEBUFFER, tempFbo);
            env.gl.bindVertexArray(tempVao);
            env.gl.activeTexture(env.gl.TEXTURE0);
            env.gl.bindTexture(env.gl.TEXTURE_2D, tempTex);
            env.gl.deleteFramebuffer(tempFbo);
            env.gl.deleteVertexArray(tempVao);
            env.gl.deleteTexture(tempTex);
          } else {
            env.gl.bindFramebuffer(env.gl.DRAW_FRAMEBUFFER, externalFbo);
            env.gl.bindFramebuffer(env.gl.READ_FRAMEBUFFER, externalReadFbo);
            env.gl.useProgram(externalProgram);
            env.gl.viewport(4, 8, 256, 144);
            env.gl.bindVertexArray(externalVao);
            env.gl.activeTexture(env.gl.TEXTURE0);
            env.gl.bindTexture(env.gl.TEXTURE_2D, externalTex0);
            env.gl.activeTexture(env.gl.TEXTURE1);
            env.gl.bindTexture(env.gl.TEXTURE_2D, externalTex1);
            env.gl.activeTexture(env.gl.TEXTURE2);
            env.gl.bindTexture(env.gl.TEXTURE_2D, externalTex2);
            env.gl.activeTexture(env.gl.TEXTURE1);
            env.gl.pixelStorei(env.gl.UNPACK_FLIP_Y_WEBGL, true);
            env.gl.enable(env.gl.BLEND);
            env.gl.enable(env.gl.SCISSOR_TEST);
          }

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

          if (deleteBoundObjectsOnFrame) {
            assert.equal(env.gl._state.framebuffer, null);
            assert.equal(env.gl._state.vao, null);
            assert.equal(env.gl._state.texturesByUnit.get(env.gl.TEXTURE0), null);
          } else {
            assert.equal(env.gl._state.framebuffer, externalFbo);
            assert.equal(env.gl._state.program, externalProgram);
            assert.deepEqual([...env.gl._state.viewport], [4, 8, 256, 144]);
            assert.equal(env.gl._state.vao, externalVao);
            assert.equal(env.gl._state.activeTexture, env.gl.TEXTURE1);
            assert.equal(env.gl._state.texturesByUnit.get(env.gl.TEXTURE0), externalTex0);
            assert.equal(env.gl._state.texturesByUnit.get(env.gl.TEXTURE1), externalTex1);
            assert.equal(env.gl._state.texturesByUnit.get(env.gl.TEXTURE2), externalTex2);
            assert.equal(env.gl._state.unpackFlipY, true);
            assert.equal(env.gl._state.blend, true);
            assert.equal(env.gl._state.scissor, true);
          }
        },
        async close() {},
      }),
    });

    await processor.start();
    const videoTex = env.gl._created.textures[0];
    const video = env.videos[0];

    // Frame 1 allocated videoTex via texImage2D once
    assert.equal(
      env.gl._texImage2DCalls.filter((c) => c.texture === videoTex).length,
      1,
      `${mode}: first frame should allocate videoTex with texImage2D`,
    );
    assert.equal(
      env.gl._texSubImage2DCalls.filter((c) => c.texture === videoTex).length,
      0,
      `${mode}: first frame should not call texSubImage2D`,
    );

    // Reset counters and run steady-state frames at 640x360
    const runNextFrame = async () => {
      const [[id, entry]] = [...env.scheduledTimers.entries()];
      env.scheduledTimers.delete(id);
      entry.fn();
      await new Promise((resolve) => setTimeout(resolve, 0));
    };

    env.gl._queryCounts.getParameter = 0;
    env.gl._queryCounts.isEnabled = 0;
    env.gl._queryCounts.viewportAllocations = 0;
    env.gl._texImage2DCalls.length = 0;
    env.gl._texSubImage2DCalls.length = 0;

    await runNextFrame();
    await runNextFrame();
    await runNextFrame();

    assert.equal(env.gl._queryCounts.getParameter, 0, `${mode}: zero steady-state getParameter`);
    assert.equal(env.gl._queryCounts.isEnabled, 0, `${mode}: zero steady-state isEnabled`);
    assert.equal(
      env.gl._queryCounts.viewportAllocations,
      0,
      `${mode}: zero steady-state VIEWPORT allocations`,
    );
    assert.equal(
      env.gl._texImage2DCalls.filter((c) => c.texture === videoTex).length,
      0,
      `${mode}: zero steady-state videoTex texImage2D reallocations`,
    );
    assert.equal(
      env.gl._texSubImage2DCalls.filter((c) => c.texture === videoTex).length,
      3,
      `${mode}: steady-state frames should upload videoTex via texSubImage2D`,
    );

    // Dynamic video resolution switch (640x360 -> 320x180) reallocates videoTex once, then resumes texSubImage2D
    video.videoWidth = WEBCAM_LOW_BW_WIDTH;
    video.videoHeight = WEBCAM_LOW_BW_HEIGHT;
    processor.setProfile({
      width: WEBCAM_LOW_BW_WIDTH,
      height: WEBCAM_LOW_BW_HEIGHT,
      frameRate: WEBCAM_LOW_BW_FPS,
    });
    env.gl._texImage2DCalls.length = 0;
    env.gl._texSubImage2DCalls.length = 0;

    await runNextFrame();
    assert.equal(
      env.gl._texImage2DCalls.filter((c) => c.texture === videoTex).length,
      1,
      `${mode}: video dimension change must reallocate videoTex via texImage2D`,
    );
    assert.equal(
      env.gl._texSubImage2DCalls.filter((c) => c.texture === videoTex).length,
      0,
      `${mode}: resize frame should not call texSubImage2D`,
    );

    await runNextFrame();
    assert.equal(
      env.gl._texImage2DCalls.filter((c) => c.texture === videoTex).length,
      1,
      `${mode}: post-resize steady frame must not reallocate videoTex`,
    );
    assert.equal(
      env.gl._texSubImage2DCalls.filter((c) => c.texture === videoTex).length,
      1,
      `${mode}: post-resize steady frame must resume texSubImage2D`,
    );
    assert.equal(
      env.gl._queryCounts.getParameter,
      0,
      `${mode}: resize must not trigger GL queries`,
    );
    assert.equal(env.gl._queryCounts.isEnabled, 0, `${mode}: resize must not trigger isEnabled`);

    // Deleting bound framebuffer/VAO/texture clears tracked bindings cleanly
    deleteBoundObjectsOnFrame = true;
    await runNextFrame();
    assert.equal(env.gl._queryCounts.getParameter, 0);
    assert.equal(env.gl._queryCounts.isEnabled, 0);

    processor.stop();
  }
});

test('createWebcamBlurProcessor WebGL2 falls back cleanly when texSubImage2D is missing or context cannot be wrapped', async () => {
  // 1. Missing texSubImage2D falls back to texImage2D without throwing
  {
    const env = createMockWebGL2CanvasEnv({ omitTexSubImage2D: true });
    const maskTexture = { id: 910, kind: 'mp-mask-texture' };
    const processor = createWebcamBlurProcessor({
      rawStream: createFakeStream('raw-no-subimage'),
      blurMode: 'light',
      doc: env.doc,
      win: env.win,
      setTimeoutFn: env.setTimeoutFn,
      clearTimeoutFn: env.clearTimeoutFn,
      createSegmenter: async () => ({
        segmentForVideo(_video, _timestampMs, callback) {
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
    const videoTex = env.gl._created.textures[0];
    env.gl._texImage2DCalls.length = 0;

    const [[id, entry]] = [...env.scheduledTimers.entries()];
    env.scheduledTimers.delete(id);
    entry.fn();
    await new Promise((resolve) => setTimeout(resolve, 0));

    assert.equal(
      env.gl._texImage2DCalls.filter((c) => c.texture === videoTex).length,
      1,
      'missing texSubImage2D should fall back to texImage2D',
    );
    processor.stop();
  }

  // 2. Frozen/unwrappable GL context falls back to direct getParameter/isEnabled queries and still restores state
  {
    const env = createMockWebGL2CanvasEnv({ freezeGl: true });
    const maskTexture = { id: 911, kind: 'mp-mask-texture' };
    const externalFbo = { id: 912, kind: 'mp-fbo' };
    const externalProgram = { id: 913, kind: 'mp-program' };
    const processor = createWebcamBlurProcessor({
      rawStream: createFakeStream('raw-frozen-gl'),
      blurMode: 'light',
      doc: env.doc,
      win: env.win,
      setTimeoutFn: env.setTimeoutFn,
      clearTimeoutFn: env.clearTimeoutFn,
      createSegmenter: async () => ({
        segmentForVideo(_video, _timestampMs, callback) {
          env.gl.bindFramebuffer(env.gl.FRAMEBUFFER, externalFbo);
          env.gl.useProgram(externalProgram);
          env.gl.viewport(2, 4, 128, 72);
          env.gl.enable(env.gl.BLEND);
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
          assert.equal(env.gl._state.framebuffer, externalFbo);
          assert.equal(env.gl._state.program, externalProgram);
          assert.deepEqual([...env.gl._state.viewport], [2, 4, 128, 72]);
          assert.equal(env.gl._state.blend, true);
        },
        async close() {},
      }),
    });

    await processor.start();
    env.gl._queryCounts.getParameter = 0;
    env.gl._queryCounts.isEnabled = 0;

    const [[id, entry]] = [...env.scheduledTimers.entries()];
    env.scheduledTimers.delete(id);
    entry.fn();
    await new Promise((resolve) => setTimeout(resolve, 0));

    assert.ok(
      env.gl._queryCounts.getParameter > 0 && env.gl._queryCounts.isEnabled > 0,
      'unwrappable GL context should fall back to direct getParameter/isEnabled queries',
    );
    processor.stop();
  }
});

test('createWebcamBlurProcessor().start() invokes createSegmenter before waitForVideoReady resolves and cleans up on early stop()', async () => {
  const env = createMockCanvasEnv();
  const origCreateElement = env.doc.createElement.bind(env.doc);
  let videoReadyResolved = false;
  let triggerVideoLoadedData = null;

  env.doc.createElement = (tag) => {
    const el = origCreateElement(tag);
    if (tag === 'video') {
      el.readyState = 0;
      el.videoWidth = 0;
      el.videoHeight = 0;
      const listeners = new Map();
      el.addEventListener = (type, fn) => {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type).add(fn);
      };
      el.removeEventListener = (type, fn) => {
        listeners.get(type)?.delete(fn);
      };
      triggerVideoLoadedData = () => {
        el.readyState = 4;
        el.videoWidth = 640;
        el.videoHeight = 360;
        videoReadyResolved = true;
        for (const fn of [...(listeners.get('loadeddata') ?? [])]) {
          listeners.get('loadeddata')?.delete(fn);
          fn();
        }
      };
    }
    return el;
  };

  let createSegmenterCalledBeforeVideoReady = false;
  let createSegmenterCalls = 0;
  let resolveSegmenter = null;

  const processor = createWebcamBlurProcessor({
    rawStream: createFakeStream('raw-parallel'),
    blurMode: 'light',
    doc: env.doc,
    win: env.win,
    setTimeoutFn: env.setTimeoutFn,
    clearTimeoutFn: env.clearTimeoutFn,
    createSegmenter: () => {
      createSegmenterCalls += 1;
      createSegmenterCalledBeforeVideoReady = !videoReadyResolved;
      return new Promise((resolve) => {
        resolveSegmenter = resolve;
      });
    },
  });

  const startPromise = processor.start();
  // Yield microtasks so play() and createSegmenter() initiate while waitForVideoReady is still pending.
  await Promise.resolve();
  await Promise.resolve();

  assert.equal(createSegmenterCalls, 1, 'createSegmenter must be invoked immediately');
  assert.equal(
    createSegmenterCalledBeforeVideoReady,
    true,
    'createSegmenter must start before waitForVideoReady resolves (no sequential serialization)',
  );

  // Resolve both in parallel
  resolveSegmenter({
    segmentForVideo() {
      const mask = createMockConfidenceMask();
      return {
        confidenceMasks: [mask],
        close() {
          mask.close();
        },
      };
    },
    async close() {},
  });
  triggerVideoLoadedData();

  const stream = await startPromise;
  assert.equal(stream, env.outputStream);
  processor.stop();

  // Verify safe cancellation when stop() runs before both settle: late-resolving custom segmenter is closed.
  videoReadyResolved = false;
  let lateResolveSegmenter = null;
  let lateClosed = false;
  const cancelledProcessor = createWebcamBlurProcessor({
    rawStream: createFakeStream('raw-parallel-cancel'),
    blurMode: 'light',
    doc: env.doc,
    win: env.win,
    setTimeoutFn: env.setTimeoutFn,
    clearTimeoutFn: env.clearTimeoutFn,
    createSegmenter: () =>
      new Promise((resolve) => {
        lateResolveSegmenter = resolve;
      }),
  });

  const cancelledStart = cancelledProcessor.start();
  await Promise.resolve();
  await Promise.resolve();
  cancelledProcessor.stop();
  await assert.rejects(cancelledStart, /webcam_blur_cancelled/);

  lateResolveSegmenter({
    segmentForVideo() {},
    async close() {
      lateClosed = true;
    },
  });
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(lateClosed, true, 'late-resolving segmenter must be closed after early stop()');
});

test('warm segmenter cache reuses FilesetResolver and ImageSegmenter across stop/start and evicts on webglcontextlost, runtime error, idle timeout, and pagehide', async () => {
  evictWarmSegmenterCache({ resetConfig: true });
  try {
    const env = createMockCanvasEnv();
    let visionLoads = 0;
    let segmenterCreates = 0;
    let failNextSegmentation = false;
    const createdSegmenters = [];
    const seenTimestamps = [];
    const warmTimers = new Map();
    let nextWarmTimerId = 1;

    configureWarmSegmenterCache({
      idleTimeoutMs: 5000,
      setTimeoutFn: (fn, delay) => {
        const id = nextWarmTimerId++;
        warmTimers.set(id, { fn, delay });
        return id;
      },
      clearTimeoutFn: (id) => {
        warmTimers.delete(id);
      },
      filesetResolver: {
        async forVisionTasks(basePath) {
          visionLoads += 1;
          return { basePath, id: visionLoads };
        },
      },
      imageSegmenterClass: {
        async createFromOptions(_vision, _options) {
          segmenterCreates += 1;
          const seg = {
            id: segmenterCreates,
            closed: false,
            segmentForVideo(_video, timestampMs) {
              seenTimestamps.push(timestampMs);
              if (failNextSegmentation) {
                throw new Error('simulated_segmentation_runtime_error');
              }
              const mask = createMockConfidenceMask();
              return {
                confidenceMasks: [mask],
                close() {
                  mask.close();
                },
              };
            },
            async close() {
              this.closed = true;
            },
          };
          createdSegmenters.push(seg);
          return seg;
        },
      },
    });

    // 1. First start -> creates vision handle & segmenter (no custom createSegmenter override)
    const p1 = createWebcamBlurProcessor({
      rawStream: createFakeStream('raw-warm-1'),
      blurMode: 'light',
      doc: env.doc,
      win: env.win,
      setTimeoutFn: env.setTimeoutFn,
      clearTimeoutFn: env.clearTimeoutFn,
      nowFn: () => 500,
    });
    await p1.start();
    assert.equal(visionLoads, 1);
    assert.equal(segmenterCreates, 1);
    assert.equal(createdSegmenters[0].closed, false);

    // 2. Normal stop() keeps warm segmenter open and schedules idle eviction
    p1.stop();
    assert.equal(createdSegmenters[0].closed, false, 'normal stop() must keep warm segmenter open');
    assert.equal(warmTimers.size, 1, 'stop() must schedule idle eviction timer');

    // 3. Second start (e.g. preview -> live call) reuses warm segmenter with 0 repeat creations and monotonic timestamps
    const p2 = createWebcamBlurProcessor({
      rawStream: createFakeStream('raw-warm-2'),
      blurMode: 'strong',
      doc: env.doc,
      win: env.win,
      setTimeoutFn: env.setTimeoutFn,
      clearTimeoutFn: env.clearTimeoutFn,
      nowFn: () => 100, // Lower clock value must still produce strictly greater timestamp
    });
    await p2.start();
    assert.equal(visionLoads, 1, 'FilesetResolver handle must be reused');
    assert.equal(segmenterCreates, 1, 'ImageSegmenter must be reused without repeat instantiation');
    assert.equal(warmTimers.size, 0, 'reusing warm segmenter must clear idle eviction timer');
    assert.ok(
      seenTimestamps[1] > seenTimestamps[0],
      `expected monotonic timestamps across warm reuse, got ${seenTimestamps.join(', ')}`,
    );

    // 4. webglcontextlost invalidates and closes the cached segmenter
    env.win.dispatch('webglcontextlost', { preventDefault() {} });
    assert.equal(
      createdSegmenters[0].closed,
      true,
      'webglcontextlost must evict and close cached segmenter',
    );

    // 5. Next start after webglcontextlost recreates segmenter (reusing cached vision handle)
    const p3 = createWebcamBlurProcessor({
      rawStream: createFakeStream('raw-warm-3'),
      blurMode: 'light',
      doc: env.doc,
      win: env.win,
      setTimeoutFn: env.setTimeoutFn,
      clearTimeoutFn: env.clearTimeoutFn,
    });
    await p3.start();
    assert.equal(visionLoads, 1, 'FilesetResolver vision handle remains warm');
    assert.equal(segmenterCreates, 2, 'must create a fresh ImageSegmenter after context loss');
    assert.equal(createdSegmenters[1].closed, false);

    // 6. Runtime segmentation error invalidates and closes the cached segmenter
    failNextSegmentation = true;
    const [[frameTimerId, frameTimer]] = [...env.scheduledTimers.entries()];
    env.scheduledTimers.delete(frameTimerId);
    frameTimer.fn();
    await new Promise((resolve) => setTimeout(resolve, 0));
    failNextSegmentation = false;
    assert.equal(
      createdSegmenters[1].closed,
      true,
      'segmentation runtime error must evict and close cached segmenter',
    );

    // 7. Configurable idle timeout evicts and closes the cached segmenter after stop()
    const p4 = createWebcamBlurProcessor({
      rawStream: createFakeStream('raw-warm-4'),
      blurMode: 'light',
      doc: env.doc,
      win: env.win,
      setTimeoutFn: env.setTimeoutFn,
      clearTimeoutFn: env.clearTimeoutFn,
    });
    await p4.start();
    assert.equal(segmenterCreates, 3);
    p4.stop();
    assert.equal(createdSegmenters[2].closed, false);
    assert.equal(warmTimers.size, 1);
    const [[idleId, idleEntry]] = [...warmTimers.entries()];
    assert.equal(idleEntry.delay, 5000);
    warmTimers.delete(idleId);
    idleEntry.fn();
    assert.equal(
      createdSegmenters[2].closed,
      true,
      'idle timeout must evict and close cached segmenter',
    );

    // 8. pagehide evicts and closes the cached segmenter
    const p5 = createWebcamBlurProcessor({
      rawStream: createFakeStream('raw-warm-5'),
      blurMode: 'light',
      doc: env.doc,
      win: env.win,
      setTimeoutFn: env.setTimeoutFn,
      clearTimeoutFn: env.clearTimeoutFn,
    });
    await p5.start();
    assert.equal(segmenterCreates, 4);
    p5.stop();
    assert.equal(createdSegmenters[3].closed, false);
    env.win.dispatch('pagehide');
    assert.equal(
      createdSegmenters[3].closed,
      true,
      'pagehide must evict and close cached segmenter',
    );
  } finally {
    evictWarmSegmenterCache({ resetConfig: true });
  }
});

test('createProximityWebcamController().enable() begins loadBlurProcessor() before openWebcamStream() settles when blur mode is not off', async () => {
  let gumSettled = false;
  let resolveGum = null;
  let loadStartedBeforeGumSettled = false;
  let loadCalls = 0;

  const controller = createProximityWebcamController({
    getSelf: () => ({ id: 'self', x: 0, north: 0, floor: 0 }),
    others: new Map(),
    sendCameraState: () => true,
    sendRtcSignal: () => true,
    mediaDevices: {
      getUserMedia() {
        return new Promise((resolve) => {
          resolveGum = () => {
            gumSettled = true;
            resolve(createFakeStream('raw-concurrent'));
          };
        });
      },
    },
    PeerConnection: FakeRTCPeerConnection,
    win: { isSecureContext: true, location: { hostname: '127.0.0.1' } },
    loadBlurProcessor: async () => {
      loadCalls += 1;
      loadStartedBeforeGumSettled = !gumSettled;
      return () => ({
        async start() {
          return createFakeStream('blurred-concurrent');
        },
        stop() {},
      });
    },
  });

  await controller.setBlurMode('light');
  const enablePromise = controller.enable();

  // Yield microtasks while getUserMedia is still pending
  await Promise.resolve();
  await Promise.resolve();

  assert.equal(loadCalls, 1, 'loadBlurProcessor must be invoked while openWebcamStream is pending');
  assert.equal(
    loadStartedBeforeGumSettled,
    true,
    'loadBlurProcessor must start before openWebcamStream settles',
  );

  resolveGum();
  const res = await enablePromise;
  assert.equal(res.ok, true);
  assert.equal(controller.enabled, true);
  assert.equal(controller.blurState, 'active');
  controller.disable();
});

test('prefetchWebcamBlurAssets() runs at most once per session, skips when saveData is true, and triggers on hover/focus intent', () => {
  resetWebcamBlurPrefetchForTests();
  try {
    const appendedLinks = [];
    const mockDoc = {
      head: {
        appendChild(el) {
          appendedLinks.push(el);
        },
      },
      createElement(tag) {
        return { tagName: tag.toUpperCase(), rel: '', href: '' };
      },
    };
    let moduleLoads = 0;
    const loadBlurModule = () => {
      moduleLoads += 1;
      return Promise.resolve({});
    };

    // 1. Skipped completely when navigator.connection.saveData is true
    const skipped = prefetchWebcamBlurAssets({
      assetBaseUrl: '/assets/tasks-vision-12345678/',
      doc: mockDoc,
      nav: { connection: { saveData: true } },
      loadBlurModule,
    });
    assert.equal(skipped, false);
    assert.equal(appendedLinks.length, 0, 'saveData must not inject prefetch links');
    assert.equal(moduleLoads, 0, 'saveData must not prefetch webcam-blur chunk');

    // 2. Runs once when saveData is false
    const first = prefetchWebcamBlurAssets({
      assetBaseUrl: '/assets/tasks-vision-12345678/',
      doc: mockDoc,
      nav: { connection: { saveData: false } },
      loadBlurModule,
    });
    assert.equal(first, true);
    assert.equal(moduleLoads, 1);
    assert.deepEqual(
      appendedLinks.map((l) => ({ rel: l.rel, href: l.href })),
      [
        { rel: 'prefetch', href: '/assets/tasks-vision-12345678/vision_wasm_internal.js' },
        { rel: 'prefetch', href: '/assets/tasks-vision-12345678/vision_wasm_internal.wasm' },
        {
          rel: 'prefetch',
          href: '/assets/tasks-vision-12345678/selfie_segmenter_landscape.tflite',
        },
      ],
    );

    // 3. Subsequent calls in the same session are no-ops
    const second = prefetchWebcamBlurAssets({
      assetBaseUrl: '/assets/tasks-vision-12345678/',
      doc: mockDoc,
      nav: { connection: { saveData: false } },
      loadBlurModule,
    });
    assert.equal(second, false);
    assert.equal(appendedLinks.length, 3, 'prefetch links must only be injected once per session');
    assert.equal(moduleLoads, 1, 'webcam-blur chunk prefetch must run at most once per session');

    // 4. bindBlurPrefetchIntent triggers on pointerenter / focus
    resetWebcamBlurPrefetchForTests();
    appendedLinks.length = 0;
    moduleLoads = 0;
    const btn = createMockDomElement('button');
    bindBlurPrefetchIntent(btn, {
      assetBaseUrl: '/assets/tasks-vision-abcdef01/',
      doc: mockDoc,
      nav: { connection: { saveData: false } },
      loadBlurModule,
    });
    assert.equal(moduleLoads, 0, 'binding intent must not prefetch eagerly');
    btn.dispatch('pointerenter');
    assert.equal(moduleLoads, 1, 'pointerenter must trigger prefetch');
    assert.equal(appendedLinks.length, 3);
    btn.dispatch('focus');
    assert.equal(moduleLoads, 1, 'subsequent focus must not duplicate prefetch');
  } finally {
    resetWebcamBlurPrefetchForTests();
  }
});
