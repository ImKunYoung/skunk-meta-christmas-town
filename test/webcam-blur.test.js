import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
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
import { createWebcamBlurProcessor, WEBCAM_BLUR_RADIUS_PX } from '../src/webcam-blur.js';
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

function createMockCanvasEnv() {
  const canvases = [];
  const winListeners = new Map();
  let capturedFps = null;
  const outputTrack = createFakeTrack('blur-canvas-track');
  const outputStream = createFakeStream('blur-canvas-stream', [outputTrack]);
  const scheduledTimers = new Set();
  let nextTimerId = 1;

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
        return {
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
      }
      return {};
    },
  };

  const win = {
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

  const setTimeoutFn = (_fn) => {
    const id = nextTimerId++;
    scheduledTimers.add(id);
    return id;
  };
  const clearTimeoutFn = (id) => {
    scheduledTimers.delete(id);
  };

  return {
    doc,
    win,
    canvases,
    outputStream,
    outputTrack,
    scheduledTimers,
    setTimeoutFn,
    clearTimeoutFn,
    getCapturedFps: () => capturedFps,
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

test('createWebcamBlurProcessor matches active profile, composites mask+blur, handles WebGL context loss, and cleans up timers/tracks', async () => {
  const env = createMockCanvasEnv();
  const rawStream = createFakeStream('raw');
  const errors = [];
  let closedSegmenter = false;
  let onResultsCb = null;

  const processor = createWebcamBlurProcessor({
    rawStream,
    blurMode: 'light',
    lowBandwidth: false,
    doc: env.doc,
    win: env.win,
    setTimeoutFn: env.setTimeoutFn,
    clearTimeoutFn: env.clearTimeoutFn,
    onError: (reason) => errors.push(reason),
    createSegmenter: async () => ({
      onResults(cb) {
        onResultsCb = cb;
      },
      async initialize() {},
      async send({ image }) {
        onResultsCb?.({ image, segmentationMask: 'mock-mask' });
      },
      async close() {
        closedSegmenter = true;
      },
    }),
  });

  const stream = await processor.start();
  assert.equal(stream, env.outputStream);
  assert.equal(env.canvases[0].width, WEBCAM_DEFAULT_WIDTH);
  assert.equal(env.canvases[0].height, WEBCAM_DEFAULT_HEIGHT);
  assert.equal(env.getCapturedFps(), WEBCAM_DEFAULT_FPS);
  assert.equal(env.scheduledTimers.size, 1, 'should schedule frame pacing timer');

  // Verify blur filter used light radius
  const blurDraw = env.canvases[1].ctx.ops.find((op) => Array.isArray(op) && op[0] === 'drawImage');
  assert.equal(blurDraw[6], `blur(${WEBCAM_BLUR_RADIUS_PX.light}px)`);

  // Switch to strong blur & low-bandwidth dimensions in-place
  assert.equal(processor.setBlurMode('strong'), 'strong');
  processor.setProfile({
    width: WEBCAM_LOW_BW_WIDTH,
    height: WEBCAM_LOW_BW_HEIGHT,
    frameRate: WEBCAM_LOW_BW_FPS,
  });
  assert.equal(env.canvases[0].width, WEBCAM_LOW_BW_WIDTH);
  assert.equal(env.canvases[0].height, WEBCAM_LOW_BW_HEIGHT);

  // Simulate WebGL context loss -> stops cleanly and notifies error callback
  env.win.dispatch('webglcontextlost', { preventDefault() {} });
  assert.deepEqual(errors, ['webgl_context_lost']);
  assert.equal(processor.stopped, true);
  assert.equal(env.outputTrack.stopped, true);
  assert.equal(env.scheduledTimers.size, 0, 'timers must be cleared on stop');
  assert.equal(closedSegmenter, true);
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

test('createProximityWebcamController falls back cleanly to raw stream on segmentation load failure', async () => {
  const selfId = randomUUID();
  const fallbacks = [];
  const rawStream = createFakeStream('raw-fallback');

  const controller = createProximityWebcamController({
    getSelf: () => ({ id: selfId, x: 0, z: 0 }),
    others: new Map(),
    onBlurFallback: (reason) => fallbacks.push(reason),
    mediaDevices: {
      async getUserMedia() {
        return rawStream;
      },
    },
    win: { isSecureContext: true, location: { hostname: '127.0.0.1' } },
    loadBlurProcessor: async () => () => ({
      async start() {
        throw new Error('simulated_model_load_failure');
      },
      stop() {},
    }),
  });

  await controller.setBlurMode('light');
  const res = await controller.enable();
  assert.equal(res.ok, true);
  assert.equal(controller.blurMode, 'off', 'blur mode must reset to off on failure');
  assert.equal(controller.localStream, rawStream, 'must fall back cleanly to raw camera stream');
  assert.deepEqual(fallbacks, ['simulated_model_load_failure']);
  controller.disable();
});

test('createWebcamBubblesHudController renders quick blur toggle on self tile with aria-pressed and tooltip sync', () => {
  const strip = createMockDomElement('div');
  const doc = {
    createElement: (tag) => createMockDomElement(tag),
    createElementNS: (_ns, tag) => createMockDomElement(tag),
  };
  let blurMode = 'off';
  const webcam = {
    enabled: true,
    mirrored: true,
    localStream: createFakeStream('self-stream'),
    get blurMode() {
      return blurMode;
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
  assert.equal(blurBtn.getAttribute('aria-pressed'), 'false');
  assert.equal(blurBtn.getAttribute('aria-label'), 'webcam.blurToggleOn');
  assert.equal(blurBtn.title, 'webcam.blurToggleOn');

  blurBtn.dispatch('click');
  assert.equal(blurBtn.getAttribute('aria-pressed'), 'true');
  assert.equal(blurBtn.getAttribute('aria-label'), 'webcam.blurToggleOff');
  assert.equal(blurBtn.title, 'webcam.blurToggleOff');

  blurBtn.dispatch('click');
  assert.equal(blurBtn.getAttribute('aria-pressed'), 'false');
  assert.equal(blurBtn.getAttribute('aria-label'), 'webcam.blurToggleOn');
});
