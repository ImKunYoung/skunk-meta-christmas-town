import assert from 'node:assert/strict';
import fs from 'node:fs';
import { register } from 'node:module';
import { test } from 'node:test';
import { spots } from '../shared/navigation.js';
import {
  decodeSample,
  directionalVoiceVolume,
  encodeSample,
  getPrivateVoiceZones,
  getSpotlightVoiceZones,
  PRIVATE_ZONE_FLOOR_TOLERANCE,
  resolvePrivateVoiceZone,
  resolveSpotlightVoiceZone,
  SPOTLIGHT_PODIUM_RADIUS,
  VOICE_HEADER_BYTES,
  VOICE_ID_BYTES,
  VOICE_RATE,
  VOICE_SAMPLES,
  voiceVolume,
} from '../shared/voice.js';
import { createMicLevelRenderer } from '../src/audio-check-ui.js';
import { setLocale, t } from '../src/i18n.js';
import { createMotionController, executeTickStep } from '../src/motion.js';

register(
  `data:text/javascript,${encodeURIComponent(
    `export async function load(url, context, nextLoad) {
      if (url.includes('?worker&url')) {
        const mockUrl = url.includes('voice-playback')
          ? 'mock-voice-playback.js'
          : 'mock-voice-capture.js';
        return { format: 'module', shortCircuit: true, source: 'export default ' + JSON.stringify(mockUrl) + ';' };
      }
      return nextLoad(url, context);
    }`,
  )}`,
);

function createVoiceTestEnv({
  supportSetSinkId = true,
  failSinkIds = new Set(),
  pannerMode = 'hrtf', // 'hrtf' | 'none'
  supportAudioWorklet = true,
  supportAudioWorkletNode = true,
} = {}) {
  const sinkCalls = [];
  const gumConstraints = [];
  const createdTracks = [];
  const createdGains = [];
  const createdDelays = [];
  const createdPanners = [];
  const createdBuffers = [];
  const createdSources = [];
  const createdBufferSources = createdSources;
  const workletNodes = [];
  const addModuleCalls = [];
  let ctxInstance = null;

  class MockNode {
    constructor(kind) {
      this.kind = kind;
      this.connections = new Set();
      this.disconnected = false;
    }
    connect(dest) {
      this.connections.add(dest);
      return dest;
    }
    disconnect() {
      this.disconnected = true;
      this.connections.clear();
    }
  }

  function createMockListener() {
    return {
      positionX: { value: 0 },
      positionY: { value: 0 },
      positionZ: { value: 0 },
      forwardX: { value: 0 },
      forwardY: { value: 0 },
      forwardZ: { value: -1 },
      upX: { value: 0 },
      upY: { value: 1 },
      upZ: { value: 0 },
    };
  }

  class MockAudioContext {
    constructor() {
      this.state = 'running';
      this.currentTime = 0;
      this.destination = { kind: 'AudioDestinationNode' };
      this.listener = createMockListener();
      this.closed = false;
      this.audioWorklet = supportAudioWorklet
        ? {
            addModule: async (url) => {
              addModuleCalls.push(url);
              if (addModuleHook) return addModuleHook(url);
            },
          }
        : undefined;
      ctxInstance = this;
    }
    addEventListener() {}
    resume() {
      this.state = 'running';
      return Promise.resolve();
    }
    close() {
      this.closed = true;
      return Promise.resolve();
    }
    createGain() {
      const node = new MockNode('GainNode');
      node.gain = { value: 1 };
      createdGains.push(node);
      return node;
    }
    createDelay() {
      const node = new MockNode('DelayNode');
      node.delayTime = { value: 0 };
      createdDelays.push(node);
      return node;
    }
    createBuffer(channels, length, sampleRate) {
      const data = Array.from({ length: channels }, () => new Float32Array(length));
      const buffer = {
        numberOfChannels: channels,
        length,
        sampleRate,
        getChannelData(index) {
          return data[index];
        },
      };
      createdBuffers.push(buffer);
      return buffer;
    }
    createBufferSource() {
      const node = new MockNode('AudioBufferSourceNode');
      node.buffer = null;
      node.startedAt = null;
      node.startSnapshot = null;
      node.start = (at) => {
        node.startedAt = at;
        let firstDest = [...node.connections][0];
        if (firstDest?.kind === 'GainNode') firstDest = [...firstDest.connections][0];
        if (firstDest?.kind === 'PannerNode') {
          node.startSnapshot = {
            x: firstDest.positionX.value,
            y: firstDest.positionY.value,
            z: firstDest.positionZ.value,
          };
        }
      };
      createdSources.push(node);
      return node;
    }
    createMediaStreamSource(stream) {
      const node = new MockNode('MediaStreamAudioSourceNode');
      node.stream = stream;
      return node;
    }
  }

  if (pannerMode === 'hrtf') {
    MockAudioContext.prototype.createPanner = () => {
      const node = new MockNode('PannerNode');
      node.panningModel = 'equalpower';
      node.rolloffFactor = 1;
      node.positionX = { value: 0 };
      node.positionY = { value: 0 };
      node.positionZ = { value: 0 };
      createdPanners.push(node);
      return node;
    };
  }

  if (supportSetSinkId) {
    MockAudioContext.prototype.setSinkId = async function (id) {
      sinkCalls.push(id);
      if (failSinkIds.has(id)) {
        const err = new Error('Output device unavailable');
        err.name = 'NotFoundError';
        throw err;
      }
      this.sinkId = id;
    };
  }

  class MockAudioWorkletNode extends MockNode {
    constructor(_ctx, name, options) {
      super(`AudioWorkletNode:${name}`);
      this.name = name;
      this.options = options;
      this.portClosed = false;
      this.postedMessages = [];
      this.port = {
        onmessage: null,
        postMessage: (data, transfer) => {
          this.postedMessages.push({ data, transfer });
        },
        close: () => {
          this.portClosed = true;
        },
      };
      workletNodes.push(this);
    }
  }

  class MockTrack {
    constructor() {
      this.readyState = 'live';
      this.listeners = new Map();
    }
    addEventListener(type, fn) {
      this.listeners.set(type, fn);
    }
    stop() {
      this.readyState = 'ended';
    }
  }

  const prevGlobals = {
    AudioContext: globalThis.AudioContext,
    AudioWorkletNode: globalThis.AudioWorkletNode,
    WebSocket: globalThis.WebSocket,
    navigator: globalThis.navigator,
  };

  let mockDevices = [
    { kind: 'audioinput', deviceId: 'default', label: '' },
    { kind: 'audioinput', deviceId: 'mic-1', label: 'USB Headset' },
    { kind: 'audiooutput', deviceId: 'default', label: '' },
    { kind: 'audiooutput', deviceId: 'spk-bt', label: 'Bluetooth Headphones' },
    { kind: 'audiooutput', deviceId: 'spk-2', label: '' },
  ];
  let getUserMediaError = null;
  let getUserMediaHook = null;
  let addModuleHook = null;
  let enumerateDevicesError = null;

  globalThis.AudioContext = MockAudioContext;
  globalThis.AudioWorkletNode = supportAudioWorkletNode ? MockAudioWorkletNode : undefined;
  globalThis.WebSocket = { OPEN: 1 };
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: {
      mediaDevices: {
        enumerateDevices: async () => {
          if (enumerateDevicesError) throw enumerateDevicesError;
          return mockDevices;
        },
        getUserMedia: async (constraints) => {
          gumConstraints.push(structuredClone(constraints));
          if (getUserMediaHook) await getUserMediaHook(constraints);
          if (getUserMediaError) throw getUserMediaError;
          const track = new MockTrack();
          createdTracks.push(track);
          return {
            getTracks: () => [track],
            getAudioTracks: () => [track],
          };
        },
      },
    },
  });

  function restore() {
    globalThis.AudioContext = prevGlobals.AudioContext;
    globalThis.AudioWorkletNode = prevGlobals.AudioWorkletNode;
    globalThis.WebSocket = prevGlobals.WebSocket;
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: prevGlobals.navigator,
    });
  }

  return {
    get ctx() {
      return ctxInstance;
    },
    sinkCalls,
    gumConstraints,
    createdTracks,
    createdGains,
    createdDelays,
    createdPanners,
    createdBuffers,
    createdSources,
    createdBufferSources,
    workletNodes,
    addModuleCalls,
    setDevices(next) {
      mockDevices = next;
    },
    setEnumerateDevicesError(error) {
      enumerateDevicesError = error;
    },
    setGetUserMediaError(error) {
      getUserMediaError = error;
    },
    setGetUserMediaHook(fn) {
      getUserMediaHook = fn;
    },
    setAddModuleHook(fn) {
      addModuleHook = fn;
    },
    restore,
  };
}

test('voice-capture processor emits normalized RMS level alongside speaking flag', async () => {
  const prevProcessor = globalThis.AudioWorkletProcessor;
  const prevRegister = globalThis.registerProcessor;
  const prevSampleRate = globalThis.sampleRate;
  let RegisteredCtor = null;
  globalThis.AudioWorkletProcessor = class {
    constructor() {
      this.posted = [];
      this.port = {
        postMessage: (msg) => this.posted.push(msg),
      };
    }
  };
  globalThis.registerProcessor = (_name, ctor) => {
    RegisteredCtor = ctor;
  };
  globalThis.sampleRate = VOICE_RATE;
  try {
    await import(`../src/voice-capture.js?test=${Date.now()}`);
    assert.ok(RegisteredCtor, 'expected voice-capture processor to register');
    const proc = new RegisteredCtor();

    // Silent frame -> level === 0, speaking === false, frame === null.
    const silence = new Float32Array(VOICE_SAMPLES);
    proc.process([[silence]]);
    assert.equal(proc.posted.length, 1);
    assert.equal(proc.posted[0].frame, null);
    assert.equal(proc.posted[0].level, 0);
    assert.equal(proc.posted[0].speaking, false);

    // Speech frame (0.0625 amplitude -> rms 0.0625 -> perceptual level sqrt(0.0625 / 0.25) = 0.5).
    // Onset emits the buffered 40 ms pre-roll frame immediately before the speech frame.
    const speech = new Float32Array(VOICE_SAMPLES).fill(0.0625);
    proc.process([[speech]]);
    assert.equal(proc.posted.length, 3);
    assert.ok(proc.posted[1].frame instanceof ArrayBuffer);
    assert.equal(proc.posted[1].speaking, true);
    assert.ok(proc.posted[2].frame instanceof ArrayBuffer);
    assert.ok(Math.abs(proc.posted[2].level - 0.5) < 1e-6);
    assert.equal(proc.posted[2].speaking, true);

    // Loud frame (0.9 amplitude -> clamped to 1.0).
    const loud = new Float32Array(VOICE_SAMPLES).fill(0.9);
    proc.process([[loud]]);
    assert.equal(proc.posted.length, 4);
    assert.equal(proc.posted[3].level, 1);
    assert.equal(proc.posted[3].speaking, true);
  } finally {
    globalThis.AudioWorkletProcessor = prevProcessor;
    globalThis.registerProcessor = prevRegister;
    globalThis.sampleRate = prevSampleRate;
  }
});

test('createVoice local loopback test never sends WS packets, caps loopback gain, drives meter, and stops cleanly on live capture or close', async () => {
  const env = createVoiceTestEnv({ supportSetSinkId: true, failSinkIds: new Set(['spk-dead']) });
  const sentPackets = [];
  const micStates = [];
  const levels = [];
  const testStates = [];
  const fakeSocket = {
    readyState: 1,
    bufferedAmount: 0,
    send(payload) {
      sentPackets.push(payload);
    },
  };

  try {
    setLocale('en');
    const { createVoice } = await import('../src/voice.js');
    const voice = createVoice(fakeSocket, (state) => micStates.push(state), {
      onInputLevel: (lvl) => levels.push(lvl),
      onTestStateChange: (state) => testStates.push(state),
    });

    // Output device enumeration & fallback labels.
    const outputs = await voice.listOutputDevices();
    assert.deepEqual(outputs, [
      { deviceId: 'default', label: 'Default speaker' },
      { deviceId: 'spk-bt', label: 'Bluetooth Headphones' },
      { deviceId: 'spk-2', label: 'Speaker 3' },
    ]);

    // Output routing via setSinkId + fallback on NotFoundError.
    assert.equal(voice.supportsOutputDevice, true);
    const okSink = await voice.setOutputDevice('spk-bt');
    assert.deepEqual(okSink, { supported: true, deviceId: 'spk-bt', fallback: false });
    assert.equal(voice.outputDeviceId, 'spk-bt');
    const fallbackSink = await voice.setOutputDevice('spk-dead');
    assert.equal(fallbackSink.fallback, true);
    assert.equal(fallbackSink.deviceId, '');
    assert.equal(voice.outputDeviceId, '');
    assert.deepEqual(env.sinkCalls, ['spk-bt', 'spk-dead', '']);

    // Local loopback test starts without touching WS or live mic state.
    const started = await voice.startTest();
    assert.equal(started, true);
    assert.equal(voice.testing, true);
    assert.deepEqual(testStates, ['pending', 'on']);
    assert.deepEqual(micStates, []);
    assert.equal(env.gumConstraints.at(-1).audio.echoCancellation, true);

    // Loopback gain is strictly capped at <= 0.45 and routed to destination.
    const loopbackGain = env.createdGains.at(-1);
    assert.ok(loopbackGain.gain.value > 0 && loopbackGain.gain.value <= 0.45);
    assert.ok(loopbackGain.connections.has(env.ctx.destination));

    // Worklet frames drive meter without sending any WS frames or speaking signals.
    const testWorklet = env.workletNodes.at(-1);
    testWorklet.port.onmessage({
      data: { frame: new ArrayBuffer(VOICE_SAMPLES), speaking: true, level: 0.64 },
    });
    assert.equal(levels.at(-1), 0.64);
    assert.deepEqual(sentPackets, [], 'local loopback test must never transmit over WebSocket');

    // Enabling live capture automatically stops local loopback test and releases its track.
    const testTrack = env.createdTracks.at(-1);
    await voice.toggle();
    assert.equal(voice.testing, false);
    assert.equal(testTrack.readyState, 'ended');
    assert.equal(loopbackGain.disconnected, true);
    assert.equal(testWorklet.portClosed, true);
    assert.equal(micStates.at(-1), 'on');

    // Stopping live capture and starting local test again, then close() stops test cleanly.
    await voice.toggle();
    await voice.startTest();
    assert.equal(voice.testing, true);
    const secondTestTrack = env.createdTracks.at(-1);
    voice.close();
    assert.equal(voice.testing, false);
    assert.equal(secondTestTrack.readyState, 'ended');
    assert.equal(levels.at(-1), 0);
  } finally {
    env.restore();
  }
});

test('createVoice degrades cleanly when AudioContext.setSinkId is unavailable', async () => {
  const env = createVoiceTestEnv({ supportSetSinkId: false });
  try {
    const { createVoice } = await import('../src/voice.js');
    const voice = createVoice(null, () => {});
    assert.equal(voice.supportsOutputDevice, false);
    const res = await voice.setOutputDevice('spk-bt');
    assert.deepEqual(res, { supported: false, deviceId: '', fallback: false });
    assert.equal(voice.outputDeviceId, '');
    voice.close();
  } finally {
    env.restore();
  }
});

test('createVoice startTest maps NotAllowedError, NotFoundError, generic errors, and emits hud.micTestTimedOut on auto-stop', async (ctx) => {
  const env = createVoiceTestEnv();
  const events = [];
  ctx.mock.timers.enable({ apis: ['setTimeout'] });
  try {
    setLocale('en');
    const { createVoice } = await import('../src/voice.js');
    const voice = createVoice(null, () => {}, {
      onTestStateChange: (state, message, messageKey) => {
        events.push({ state, message, messageKey });
      },
    });

    const denied = new Error('Permission denied');
    denied.name = 'NotAllowedError';
    env.setGetUserMediaError(denied);
    assert.equal(await voice.startTest(), false);
    assert.deepEqual(events.at(-1), {
      state: 'off',
      message: t('voice.denied'),
      messageKey: 'voice.denied',
    });

    const noDevice = new Error('Requested device not found');
    noDevice.name = 'NotFoundError';
    env.setGetUserMediaError(noDevice);
    assert.equal(await voice.startTest(), false);
    assert.deepEqual(events.at(-1), {
      state: 'off',
      message: t('voice.noDevice'),
      messageKey: 'voice.noDevice',
    });

    const generic = new Error('Hardware busy');
    generic.name = 'NotReadableError';
    env.setGetUserMediaError(generic);
    assert.equal(await voice.startTest(), false);
    assert.deepEqual(events.at(-1), {
      state: 'off',
      message: t('voice.failed'),
      messageKey: 'voice.failed',
    });

    env.setGetUserMediaError(null);
    assert.equal(await voice.startTest(), true);
    assert.equal(voice.testing, true);
    const track = env.createdTracks.at(-1);
    ctx.mock.timers.tick(10_000);
    assert.equal(voice.testing, false);
    assert.equal(track.readyState, 'ended');
    assert.deepEqual(events.at(-1), {
      state: 'off',
      message: t('hud.micTestTimedOut'),
      messageKey: 'hud.micTestTimedOut',
    });

    voice.close();
  } finally {
    env.restore();
  }
});

function makeVoiceFrame(peerId, gainByte = 255) {
  const paddedId = peerId.padEnd(VOICE_ID_BYTES, '0').slice(0, VOICE_ID_BYTES);
  const frame = new Uint8Array(VOICE_HEADER_BYTES + VOICE_SAMPLES);
  new TextEncoder().encodeInto(paddedId, frame);
  frame[VOICE_ID_BYTES] = gainByte;
  frame.fill(0x91, VOICE_HEADER_BYTES);
  return { id: paddedId, buffer: frame.buffer };
}

test('createVoice routes each peer through an HRTF PannerNode with rolloffFactor 0 and syncs 3D pose', async () => {
  const env = createVoiceTestEnv({ pannerMode: 'hrtf' });
  try {
    const { createVoice } = await import('../src/voice.js');
    const voice = createVoice(null, () => {});
    const voiceGain = env.createdGains[0];

    const peerA = makeVoiceFrame('peer-alpha-0000-0000-0000-0000000001');
    const peerB = makeVoiceFrame('peer-bravo-0000-0000-0000-0000000002');
    const peers = new Map([
      [peerA.id, { x: 4, north: 10, floor: 1.5 }],
      [peerB.id, { x: -3, north: 2, floor: 0 }],
    ]);

    // Sync listener pose (facing East: yaw = pi/2) and peers before receiving audio.
    voice.updateSpatial({ x: 1, north: 6, floor: 0.5, yaw: Math.PI / 2 }, peers);

    const listener = env.ctx.listener;
    assert.equal(listener.positionX.value, 1);
    assert.equal(listener.positionY.value, 0.5);
    assert.equal(listener.positionZ.value, -6);
    assert.ok(Math.abs(listener.forwardX.value - 1) < 1e-6);
    assert.equal(listener.forwardY.value, 0);
    assert.ok(Math.abs(listener.forwardZ.value) < 1e-6);
    assert.equal(listener.upX.value, 0);
    assert.equal(listener.upY.value, 1);
    assert.equal(listener.upZ.value, 0);

    // Receive audio from peerA -> lazily creates HRTF panner initialized BEFORE source.start().
    voice.receive(peerA.buffer);
    assert.equal(env.createdPanners.length, 1);
    const pannerA = env.createdPanners[0];
    assert.equal(pannerA.panningModel, 'HRTF');
    assert.equal(pannerA.rolloffFactor, 0);
    assert.ok(pannerA.connections.has(voiceGain));
    const [peerGainA] = [...env.createdSources[0].connections];
    assert.notEqual(peerGainA, voiceGain);
    assert.ok(peerGainA.connections.has(pannerA));
    assert.deepEqual(env.createdSources[0].startSnapshot, { x: 4, y: 1.5, z: -10 });

    // Receive a second frame from peerA -> reuses the same gain and panner nodes.
    voice.receive(peerA.buffer);
    assert.equal(env.createdPanners.length, 1);
    const [peerGainA2] = [...env.createdSources[1].connections];
    assert.equal(peerGainA2, peerGainA);
    assert.ok(peerGainA2.connections.has(pannerA));

    // Receive from peerB -> creates a distinct panner for peerB.
    voice.receive(peerB.buffer);
    assert.equal(env.createdPanners.length, 2);
    const pannerB = env.createdPanners[1];
    assert.equal(pannerB.panningModel, 'HRTF');
    assert.equal(pannerB.rolloffFactor, 0);
    assert.deepEqual(env.createdSources[2].startSnapshot, { x: -3, y: 0, z: -2 });

    // Moving peerA updates pannerA on next updateSpatial call, and yaw = 0 faces -Z (North).
    peers.get(peerA.id).x = 9;
    peers.get(peerA.id).north = -4;
    peers.get(peerA.id).floor = 3;
    voice.updateSpatial({ x: 0, north: 0, floor: 0, yaw: 0 }, peers);
    assert.equal(pannerA.positionX.value, 9);
    assert.equal(pannerA.positionY.value, 3);
    assert.equal(pannerA.positionZ.value, 4);
    assert.ok(Math.abs(listener.forwardX.value) < 1e-6);
    assert.ok(Math.abs(listener.forwardZ.value - -1) < 1e-6);

    voice.close();
  } finally {
    env.restore();
  }
});

test('createVoice falls back to direct voiceGain when createPanner is unavailable', async () => {
  const noPannerEnv = createVoiceTestEnv({ pannerMode: 'none' });
  try {
    const { createVoice } = await import('../src/voice.js');
    const voice = createVoice(null, () => {});
    const voiceGain = noPannerEnv.createdGains[0];
    const peer = makeVoiceFrame('peer-plain-0000-0000-0000-0000000001');
    voice.receive(peer.buffer);
    assert.equal(noPannerEnv.createdPanners.length, 0);
    const [plainGain] = [...noPannerEnv.createdSources[0].connections];
    assert.notEqual(plainGain, voiceGain);
    assert.ok(plainGain.connections.has(voiceGain));
    voice.close();
  } finally {
    noPannerEnv.restore();
  }
});

test('createVoice guards against missing or non-finite peer coordinates and cleans up panners on forget, prune, disconnect, rebind, and close', async () => {
  const env = createVoiceTestEnv({ pannerMode: 'hrtf' });
  try {
    const { createVoice } = await import('../src/voice.js');
    const voice = createVoice(null, () => {});
    const peerA = makeVoiceFrame('peer-guard-a-00-0000-0000-0000000001');
    const peerB = makeVoiceFrame('peer-guard-b-00-0000-0000-0000000002');
    const peers = new Map([
      [peerA.id, { x: Number.NaN, north: 5, floor: 0 }],
      [peerB.id, { x: 3, north: 4, floor: 1 }],
    ]);

    voice.updateSpatial({ x: 7, north: 8, floor: 2, yaw: Number.NaN }, peers);
    assert.equal(env.ctx.listener.positionX.value, 7);
    assert.equal(env.ctx.listener.positionY.value, 2);
    assert.equal(env.ctx.listener.positionZ.value, -8);
    assert.equal(Number.isFinite(env.ctx.listener.forwardX.value), true);

    // peerA has NaN x -> panner defaults to listener position (7, 2, -8).
    voice.receive(peerA.buffer);
    const pannerA = env.createdPanners[0];
    assert.deepEqual(env.createdSources[0].startSnapshot, { x: 7, y: 2, z: -8 });

    // peerB has valid coordinates.
    voice.receive(peerB.buffer);
    const pannerB = env.createdPanners[1];
    assert.deepEqual(env.createdSources[1].startSnapshot, { x: 3, y: 1, z: -4 });

    // forget(peerA) disconnects pannerA without affecting pannerB.
    voice.forget(peerA.id);
    assert.equal(pannerA.disconnected, true);
    assert.equal(pannerB.disconnected, false);

    // Pruning in updateSpatial disconnects panners absent from peers.
    peers.delete(peerB.id);
    voice.updateSpatial({ x: 7, north: 8, floor: 2, yaw: 0 }, peers);
    assert.equal(pannerB.disconnected, true);

    // disconnect() clears all active panners.
    peers.set(peerB.id, { x: 3, north: 4, floor: 1 });
    voice.updateSpatial({ x: 0, north: 0, floor: 0, yaw: 0 }, peers);
    voice.receive(peerB.buffer);
    const pannerAfterPrune = env.createdPanners[2];
    assert.equal(pannerAfterPrune.disconnected, false);
    voice.disconnect();
    assert.equal(pannerAfterPrune.disconnected, true);

    // rebind() clears all active panners.
    voice.receive(peerB.buffer);
    const pannerBeforeRebind = env.createdPanners[3];
    assert.equal(pannerBeforeRebind.disconnected, false);
    voice.rebind(null);
    assert.equal(pannerBeforeRebind.disconnected, true);

    // close() clears all active panners and ignores subsequent updateSpatial calls.
    voice.receive(peerB.buffer);
    const pannerBeforeClose = env.createdPanners[4];
    assert.equal(pannerBeforeClose.disconnected, false);
    voice.close();
    assert.equal(pannerBeforeClose.disconnected, true);
    assert.doesNotThrow(() => voice.updateSpatial({ x: 1, north: 2, floor: 3, yaw: 1 }, peers));
  } finally {
    env.restore();
  }
});

test('createVoice per-peer volume defaults to 1, clamps to [0, 2], and routes each peer through an independent GainNode ahead of its panner', async () => {
  const env = createVoiceTestEnv({ pannerMode: 'hrtf' });
  const peerA = '00000000-0000-4000-8000-000000000001';
  const peerB = '00000000-0000-4000-8000-000000000002';
  try {
    const { createVoice } = await import('../src/voice.js');
    const voice = createVoice(null, () => {});
    const sharedVoiceGain = env.createdGains[0];
    assert.ok(sharedVoiceGain, 'expected shared voiceGain node');

    // Default peer volume is 1.
    assert.equal(voice.getPeerVolume(peerA), 1);
    assert.equal(voice.getPeerVolume(''), 1);

    // Clamping out-of-range and non-finite inputs to [0, 2].
    assert.equal(voice.setPeerVolume(peerA, -0.5), 0);
    assert.equal(voice.getPeerVolume(peerA), 0);
    assert.equal(voice.setPeerVolume(peerA, 3.2), 2);
    assert.equal(voice.getPeerVolume(peerA), 2);
    assert.equal(voice.setPeerVolume(peerA, Number.NEGATIVE_INFINITY), 0);
    assert.equal(voice.setPeerVolume(peerA, Number.POSITIVE_INFINITY), 2);
    assert.equal(voice.setPeerVolume(peerA, 0.65), 0.65);
    assert.equal(voice.setPeerVolume(peerA, Number.NaN), 0.65);
    assert.equal(voice.setPeerVolume(peerB, 1.45), 1.45);

    // Receiving frames creates one lazy GainNode per peer feeding its own panner into voiceGain.
    voice.receive(makeVoiceFrame(peerA).buffer);
    voice.receive(makeVoiceFrame(peerB).buffer);
    assert.equal(env.createdBufferSources.length, 2);
    assert.equal(env.createdGains.length, 3);
    assert.equal(env.createdPanners.length, 2);

    const [sourceA, sourceB] = env.createdBufferSources;
    const [peerGainA] = [...sourceA.connections];
    const [peerGainB] = [...sourceB.connections];
    assert.notEqual(peerGainA, sharedVoiceGain);
    assert.notEqual(peerGainB, sharedVoiceGain);
    assert.notEqual(peerGainA, peerGainB);
    const [pannerA] = [...peerGainA.connections];
    const [pannerB] = [...peerGainB.connections];
    assert.notEqual(pannerA, pannerB);
    assert.ok(pannerA.connections.has(sharedVoiceGain));
    assert.ok(pannerB.connections.has(sharedVoiceGain));
    assert.equal(peerGainA.gain.value, 0.65);
    assert.equal(peerGainB.gain.value, 1.45);

    // Subsequent frames reuse the existing per-peer GainNode and setPeerVolume updates it live.
    voice.setPeerVolume(peerA, 1.8);
    assert.equal(peerGainA.gain.value, 1.8);
    assert.equal(peerGainB.gain.value, 1.45);
    voice.receive(makeVoiceFrame(peerA).buffer);
    assert.equal(env.createdGains.length, 3);
    assert.equal(env.createdPanners.length, 2);
    assert.ok(env.createdBufferSources[2].connections.has(peerGainA));

    voice.close();
  } finally {
    env.restore();
  }
});

test('createVoice mute and block drop frames while preserving saved peer volume, and forget/close disconnect and clear peer gain nodes', async () => {
  const env = createVoiceTestEnv({ pannerMode: 'hrtf' });
  const peerA = '00000000-0000-4000-8000-000000000003';
  const peerB = '00000000-0000-4000-8000-000000000004';
  try {
    const { createVoice } = await import('../src/voice.js');
    const voice = createVoice(null, () => {});

    voice.setPeerVolume(peerA, 1.35);
    voice.setPeerVolume(peerB, 0.55);

    // Muted peer frames are dropped, but saved peer volume survives mute/unmute.
    voice.setPeerMuted(peerA, true);
    voice.receive(makeVoiceFrame(peerA).buffer);
    assert.equal(env.createdBufferSources.length, 0);
    assert.equal(voice.getPeerVolume(peerA), 1.35);

    voice.setPeerMuted(peerA, false);
    voice.receive(makeVoiceFrame(peerA).buffer);
    assert.equal(env.createdBufferSources.length, 1);
    const [peerGainA] = [...env.createdBufferSources[0].connections];
    const pannerA = env.createdPanners[0];
    assert.equal(peerGainA.gain.value, 1.35);
    assert.ok(peerGainA.connections.has(pannerA));

    // Blocked peer frames are dropped even with a custom peer volume.
    voice.setPeerBlocked(peerB, true);
    voice.receive(makeVoiceFrame(peerB).buffer);
    assert.equal(env.createdBufferSources.length, 1);

    voice.setPeerBlocked(peerB, false);
    voice.receive(makeVoiceFrame(peerB).buffer);
    assert.equal(env.createdBufferSources.length, 2);
    const [peerGainB] = [...env.createdBufferSources[1].connections];
    assert.equal(peerGainB.gain.value, 0.55);

    // forget(peerA) disconnects and removes peerA's gain and panner without affecting peerB.
    voice.forget(peerA);
    assert.equal(peerGainA.disconnected, true);
    assert.equal(pannerA.disconnected, true);
    assert.equal(voice.getPeerVolume(peerA), 1);
    assert.equal(peerGainB.disconnected, false);
    assert.equal(voice.getPeerVolume(peerB), 0.55);

    // close() disconnects and clears remaining peer gain nodes and saved levels.
    voice.close();
    assert.equal(peerGainB.disconnected, true);
    assert.equal(voice.getPeerVolume(peerB), 1);
  } finally {
    env.restore();
  }
});

test('executeTickStep forwards listener pose and remote peers to voice.updateSpatial beside cocoAudio.update', () => {
  const motion = createMotionController({ matchMedia: null });
  const self = { x: 12, north: -5, floor: 1.5 };
  const others = new Map([['p1', { x: 14, north: -5, floor: 1.5 }]]);
  const calls = [];
  const world = {
    yaw: 0.75,
    npcs: { getAgents: () => [] },
    stepTransit() {},
    resetRenderInfo() {},
    frame() {},
  };
  const cocoAudio = {
    update(_dt, listener) {
      calls.push(['audio', listener]);
    },
  };
  const voice = {
    updateSpatial(listener, peers) {
      calls.push(['voice', listener, peers]);
    },
  };

  executeTickStep({
    dt: 0.016,
    time: 1000,
    motion,
    self,
    riding: null,
    mapOpen: false,
    world,
    districtMap: null,
    cocoAudio,
    voice,
    others,
    applyContinuousLook() {},
    walk() {},
    shouldCheckInteractions: () => false,
    checkInteractions() {},
  });

  assert.equal(calls.length, 2);
  assert.deepEqual(calls[0], ['audio', { x: 12, north: -5, floor: 1.5, yaw: 0.75 }]);
  assert.deepEqual(calls[1], ['voice', { x: 12, north: -5, floor: 1.5, yaw: 0.75 }, others]);
});

test('createVoice deduplicates repeated 0 callbacks in Push-to-Talk standby and repeated levels during capture and mic test', async () => {
  const env = createVoiceTestEnv();
  const levels = [];
  const micStates = [];
  const fakeSocket = {
    readyState: 1,
    bufferedAmount: 0,
    send() {},
  };

  try {
    const { createVoice } = await import('../src/voice.js');
    const voice = createVoice(fakeSocket, (state) => micStates.push(state), {
      onInputLevel: (lvl) => levels.push(lvl),
    });

    // Switch to Push-to-Talk and start capture in standby (pttActive === false).
    voice.setMode('ptt');
    await voice.toggle();
    assert.equal(micStates.at(-1), 'standby');

    const worklet = env.workletNodes.at(-1);
    const frame = new ArrayBuffer(VOICE_SAMPLES);

    // 10 consecutive standby frames should emit 0 only once.
    for (let i = 0; i < 10; i++) {
      worklet.port.onmessage({ data: { frame, speaking: false, level: 0.4 } });
    }
    assert.deepEqual(levels, [0]);

    // Hold Push-to-Talk: duplicate non-zero levels are deduplicated, distinct levels emit.
    voice.setPushToTalk(true);
    worklet.port.onmessage({ data: { frame, speaking: true, level: 0.5 } });
    worklet.port.onmessage({ data: { frame, speaking: true, level: 0.5 } });
    worklet.port.onmessage({ data: { frame, speaking: true, level: 0.75 } });
    assert.deepEqual(levels, [0, 0.5, 0.75]);

    // Release Push-to-Talk: subsequent standby frames emit 0 once.
    voice.setPushToTalk(false);
    for (let i = 0; i < 5; i++) {
      worklet.port.onmessage({ data: { frame, speaking: false, level: 0.3 } });
    }
    assert.deepEqual(levels, [0, 0.5, 0.75, 0]);

    // Stopping capture when already at 0 does not emit a redundant 0.
    await voice.toggle();
    assert.deepEqual(levels, [0, 0.5, 0.75, 0]);

    // Mic test also deduplicates identical consecutive levels and resets cleanly on stopTest.
    await voice.startTest();
    const testWorklet = env.workletNodes.at(-1);
    testWorklet.port.onmessage({ data: { frame, speaking: true, level: 0.6 } });
    testWorklet.port.onmessage({ data: { frame, speaking: true, level: 0.6 } });
    testWorklet.port.onmessage({ data: { frame, speaking: true, level: 0.2 } });
    voice.stopTest();
    voice.stopTest();
    assert.deepEqual(levels, [0, 0.5, 0.75, 0, 0.6, 0.2, 0]);

    voice.close();
  } finally {
    env.restore();
  }
});

test('createMicLevelRenderer skips hidden and unchanged DOM writes, uses transform scaleX, flushes on open, and resets on force close', () => {
  const createMockMeterTarget = () => {
    const writes = { width: 0, transform: 0, aria: 0 };
    let transformVal = '';
    let widthVal = '';
    let ariaVal = '0';
    const container = { open: false };
    const fill = {
      style: {
        get width() {
          return widthVal;
        },
        set width(v) {
          writes.width++;
          widthVal = v;
        },
        get transform() {
          return transformVal;
        },
        set transform(v) {
          writes.transform++;
          transformVal = v;
        },
      },
    };
    const meter = {
      setAttribute(name, value) {
        if (name === 'aria-valuenow') {
          writes.aria++;
          ariaVal = value;
        }
      },
      getAttribute(name) {
        return name === 'aria-valuenow' ? ariaVal : null;
      },
    };
    return { container, fill, meter, writes };
  };

  const settings = createMockMeterTarget();
  const arrival = createMockMeterTarget();
  const renderer = createMicLevelRenderer([
    { container: settings.container, fill: settings.fill, meter: settings.meter },
    { container: arrival.container, fill: arrival.fill, meter: arrival.meter },
  ]);

  // Closed containers: 0 DOM writes even as levels vary.
  renderer.render(0.25);
  renderer.render(0.64);
  assert.equal(renderer.latestPct, 64);
  assert.deepEqual(settings.writes, { width: 0, transform: 0, aria: 0 });
  assert.deepEqual(arrival.writes, { width: 0, transform: 0, aria: 0 });

  // Opening Settings flushes latestPct immediately using transform: scaleX(...) without touching width.
  settings.container.open = true;
  renderer.flush();
  assert.equal(settings.fill.style.transform, 'scaleX(0.64)');
  assert.equal(settings.meter.getAttribute('aria-valuenow'), '64');
  assert.deepEqual(settings.writes, { width: 0, transform: 1, aria: 1 });
  assert.deepEqual(arrival.writes, { width: 0, transform: 0, aria: 0 });

  // Unchanged rounded percentage skips DOM writes.
  renderer.render(0.641);
  renderer.render(0.639);
  assert.deepEqual(settings.writes, { width: 0, transform: 1, aria: 1 });

  // Distinct percentage writes once.
  renderer.render(0.8);
  assert.equal(settings.fill.style.transform, 'scaleX(0.8)');
  assert.equal(settings.meter.getAttribute('aria-valuenow'), '80');
  assert.deepEqual(settings.writes, { width: 0, transform: 2, aria: 2 });

  // Closing Settings and forcing reset writes scaleX(0) and aria-valuenow="0" so reopen doesn't flash stale level.
  settings.container.open = false;
  renderer.render(0, { force: true });
  assert.equal(settings.fill.style.transform, 'scaleX(0)');
  assert.equal(settings.meter.getAttribute('aria-valuenow'), '0');
  assert.deepEqual(settings.writes, { width: 0, transform: 3, aria: 3 });
  // Arrival meter was already at 0, so force reset does not perform a redundant write on it.
  assert.deepEqual(arrival.writes, { width: 0, transform: 0, aria: 0 });

  // CSS regression check: .mic-meter-fill transitions transform instead of layout-triggering width.
  const css = fs.readFileSync(new URL('../src/style.css', import.meta.url), 'utf8');
  const fillRule = css.match(/\.mic-meter-fill\s*\{([^}]+)\}/);
  assert.ok(fillRule, 'expected .mic-meter-fill rule in src/style.css');
  assert.match(fillRule[1], /width:\s*100%/);
  assert.match(fillRule[1], /transform-origin:\s*left center/);
  assert.match(fillRule[1], /transform:\s*scaleX\(0\)/);
  assert.match(fillRule[1], /transition:\s*transform\s+60ms\s+linear/);
  assert.doesNotMatch(fillRule[1], /transition:\s*width/);
});

test('createVoice listInputDevices maps fallback labels and returns [] on error or missing API', async () => {
  const env = createVoiceTestEnv();
  try {
    setLocale('en');
    env.setDevices([
      { kind: 'audioinput', deviceId: 'default', label: '' },
      { kind: 'audioinput', deviceId: 'mic-1', label: 'USB Headset' },
      { kind: 'audioinput', deviceId: 'mic-2', label: '' },
      { kind: 'audiooutput', deviceId: 'spk-1', label: 'Ignored Speaker' },
    ]);
    const { createVoice } = await import('../src/voice.js');
    const voice = createVoice(null, () => {});

    const inputs = await voice.listInputDevices();
    assert.deepEqual(inputs, [
      { deviceId: 'default', label: t('hud.defaultMic') },
      { deviceId: 'mic-1', label: 'USB Headset' },
      { deviceId: 'mic-2', label: t('hud.micNumbered', { index: 3 }) },
    ]);

    env.setEnumerateDevicesError(new Error('enumerate failed'));
    assert.deepEqual(await voice.listInputDevices(), []);

    env.setEnumerateDevicesError(null);
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: {},
    });
    assert.deepEqual(await voice.listInputDevices(), []);
    assert.deepEqual(await voice.listOutputDevices(), []);

    voice.close();
  } finally {
    env.restore();
  }
});

test('createVoice stops tracks and skips worklet wiring on stale async attempts during openStream and worklet loading', async () => {
  const env = createVoiceTestEnv();
  const micStates = [];
  const testStates = [];
  const fakeSocket = {
    readyState: 1,
    bufferedAmount: 0,
    send() {},
  };

  try {
    const { createVoice } = await import('../src/voice.js');
    const voice = createVoice(fakeSocket, (state) => micStates.push(state), {
      onTestStateChange: (state) => testStates.push(state),
    });

    // 1. startTest cancelled while openStream is pending.
    let resolveTestStream;
    env.setGetUserMediaHook(
      () =>
        new Promise((resolve) => {
          resolveTestStream = resolve;
        }),
    );
    const pendingTest = voice.startTest();
    assert.equal(voice.testing, true);
    voice.stopTest();
    assert.equal(voice.testing, false);
    resolveTestStream();
    assert.equal(await pendingTest, false);
    assert.equal(env.createdTracks.at(-1).readyState, 'ended');
    assert.equal(env.workletNodes.length, 0);
    assert.deepEqual(testStates, ['pending', 'off']);

    // 2. startCapture cancelled while openStream is pending.
    let resolveCaptureStream;
    env.setGetUserMediaHook(
      () =>
        new Promise((resolve) => {
          resolveCaptureStream = resolve;
        }),
    );
    const pendingCapture = voice.toggle();
    await voice.toggle(); // stops pending capture
    resolveCaptureStream();
    await pendingCapture;
    assert.equal(env.createdTracks.at(-1).readyState, 'ended');
    assert.equal(env.workletNodes.length, 0);
    assert.deepEqual(micStates, ['pending', 'off']);

    // 3. startCapture cancelled while audioWorklet.addModule is pending.
    env.setGetUserMediaHook(null);
    let resolveCaptureWorklet;
    let captureWorkletStarted;
    const captureWorkletPending = new Promise((resolve) => {
      captureWorkletStarted = resolve;
    });
    env.setAddModuleHook(
      () =>
        new Promise((resolve) => {
          captureWorkletStarted();
          resolveCaptureWorklet = resolve;
        }),
    );
    const pendingWorkletCapture = voice.toggle();
    await captureWorkletPending;
    const captureTrack = env.createdTracks.at(-1);
    assert.equal(captureTrack.readyState, 'live');
    voice.disconnect();
    assert.equal(captureTrack.readyState, 'ended');
    resolveCaptureWorklet();
    await pendingWorkletCapture;
    assert.equal(env.workletNodes.length, 0);
    assert.equal(micStates.includes('on'), false);

    // 4. startTest cancelled by close() while audioWorklet.addModule is pending.
    env.setAddModuleHook(null);
    const voice2 = createVoice(fakeSocket, () => {}, {
      onTestStateChange: (state) => testStates.push(state),
    });
    let resolveTestWorklet;
    let testWorkletStarted;
    const testWorkletPending = new Promise((resolve) => {
      testWorkletStarted = resolve;
    });
    env.setAddModuleHook(
      () =>
        new Promise((resolve) => {
          testWorkletStarted();
          resolveTestWorklet = resolve;
        }),
    );
    const pendingWorkletTest = voice2.startTest();
    await testWorkletPending;
    const testTrack = env.createdTracks.at(-1);
    assert.equal(testTrack.readyState, 'live');
    voice2.close();
    assert.equal(testTrack.readyState, 'ended');
    resolveTestWorklet();
    assert.equal(await pendingWorkletTest, false);
    assert.equal(env.workletNodes.length, 0);

    voice.close();
  } finally {
    env.restore();
  }
});

test('createVoice falls back once to default mic on track ended, preserves PTT state, stops on fallback failure, and ignores stale tracks', async () => {
  const env = createVoiceTestEnv();
  const micEvents = [];
  const testEvents = [];
  const fallbackEvents = [];
  const sentPackets = [];
  const fakeSocket = {
    readyState: 1,
    bufferedAmount: 0,
    send(payload) {
      sentPackets.push(payload);
    },
  };

  try {
    setLocale('en');
    const { createVoice } = await import('../src/voice.js');
    const voice = createVoice(
      fakeSocket,
      (state, message, messageKey) => micEvents.push({ state, message, messageKey }),
      {
        onTestStateChange: (state, message, messageKey) =>
          testEvents.push({ state, message, messageKey }),
        onMicFallback: (info) => fallbackEvents.push(info),
      },
    );

    // 1. Track ended during mic test clears selectedDeviceId and falls back once to default mic.
    await voice.setInputDevice('mic-1');
    assert.equal(voice.inputDeviceId, 'mic-1');
    assert.equal(await voice.startTest(), true);
    const firstTestTrack = env.createdTracks.at(-1);
    const constraintsBeforeTestFallback = env.gumConstraints.length;
    firstTestTrack.listeners.get('ended')();
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.equal(voice.testing, true);
    assert.equal(voice.inputDeviceId, '');
    assert.equal(firstTestTrack.readyState, 'ended');
    assert.equal(env.gumConstraints.length, constraintsBeforeTestFallback + 1);
    assert.equal(env.gumConstraints.at(-1).audio.deviceId, undefined);
    assert.deepEqual(fallbackEvents.at(-1), { kind: 'test', previousDeviceId: 'mic-1' });

    // Firing ended on the fallback test track must NOT retry again; it stops with voice.disconnected.
    const fallbackTestTrack = env.createdTracks.at(-1);
    const constraintsBeforeSecondTestEnd = env.gumConstraints.length;
    fallbackTestTrack.listeners.get('ended')();
    assert.equal(voice.testing, false);
    assert.equal(env.gumConstraints.length, constraintsBeforeSecondTestEnd);
    assert.deepEqual(testEvents.at(-1), {
      state: 'off',
      message: t('voice.disconnected'),
      messageKey: 'voice.disconnected',
    });

    // Firing ended on a stale test track does not stop a newer test.
    assert.equal(await voice.startTest(), true);
    firstTestTrack.listeners.get('ended')();
    assert.equal(voice.testing, true);

    // 2. Track ended during live capture falls back once to default mic and keeps transmission active.
    await voice.setInputDevice('mic-1');
    await voice.toggle();
    assert.equal(voice.testing, false);
    assert.equal(voice.inputDeviceId, 'mic-1');
    const firstCaptureTrack = env.createdTracks.at(-1);
    firstCaptureTrack.listeners.get('ended')();
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.equal(firstCaptureTrack.readyState, 'ended');
    assert.equal(voice.inputDeviceId, '');
    assert.equal(micEvents.at(-1).state, 'on');
    assert.deepEqual(fallbackEvents.at(-1), { kind: 'capture', previousDeviceId: 'mic-1' });

    // Single-retry guard: if the fallback live track also ends, stop cleanly with voice.disconnected.
    const fallbackCaptureTrack = env.createdTracks.at(-1);
    const constraintsBeforeSecondLiveEnd = env.gumConstraints.length;
    fallbackCaptureTrack.listeners.get('ended')();
    assert.equal(env.gumConstraints.length, constraintsBeforeSecondLiveEnd);
    assert.deepEqual(micEvents.at(-1), {
      state: 'off',
      message: t('voice.disconnected'),
      messageKey: 'voice.disconnected',
    });

    // Firing ended on a stale capture track does not affect a newer live capture.
    await voice.toggle();
    const freshCaptureTrack = env.createdTracks.at(-1);
    firstCaptureTrack.listeners.get('ended')();
    assert.equal(freshCaptureTrack.readyState, 'live');
    assert.equal(micEvents.at(-1).state, 'on');

    // 3. PTT standby is preserved across automatic mic fallback (no accidental transmission).
    voice.setMode('ptt');
    assert.equal(micEvents.at(-1).state, 'standby');
    sentPackets.length = 0;
    freshCaptureTrack.listeners.get('ended')();
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.equal(micEvents.at(-1).state, 'standby');
    assert.equal(
      sentPackets.some((p) => p === JSON.stringify({ type: 'mic', enabled: true })),
      false,
      'fallback in PTT standby must not transmit mic:true',
    );

    // 4. Disconnecting the only microphone fails cleanly with voice.noDevice and no retry loop.
    voice.setMode('toggle');
    await voice.toggle();
    const onlyMicTrack = env.createdTracks.at(-1);
    const notFound = new Error('No microphone');
    notFound.name = 'NotFoundError';
    env.setGetUserMediaError(notFound);
    const constraintsBeforeNoDevice = env.gumConstraints.length;
    onlyMicTrack.listeners.get('ended')();
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.equal(env.gumConstraints.length, constraintsBeforeNoDevice + 1);
    assert.deepEqual(micEvents.at(-1), {
      state: 'off',
      message: t('voice.noDevice'),
      messageKey: 'voice.noDevice',
    });

    voice.close();
  } finally {
    env.restore();
  }
});

test('createVoice startCapture enforces WebSocket pre-flight order and maps NotAllowedError, NotFoundError, and generic errors', async () => {
  const env = createVoiceTestEnv();
  const micEvents = [];
  const fakeSocket = {
    readyState: 0,
    bufferedAmount: 0,
    send() {},
  };

  try {
    setLocale('en');
    const { createVoice } = await import('../src/voice.js');
    const voice = createVoice(fakeSocket, (state, message, messageKey) => {
      micEvents.push({ state, message, messageKey });
    });

    // When WebSocket is not OPEN, startCapture stops an active test first and reports unavailableReconnecting.
    assert.equal(await voice.startTest(), true);
    const gumCallsBefore = env.gumConstraints.length;
    await voice.toggle();
    assert.equal(voice.testing, false);
    assert.equal(env.gumConstraints.length, gumCallsBefore);
    assert.deepEqual(micEvents.at(-1), {
      state: 'off',
      message: t('voice.unavailableReconnecting'),
      messageKey: 'voice.unavailableReconnecting',
    });

    // Once WebSocket is OPEN, capture errors map to voice.denied, voice.noDevice, and voice.failed.
    fakeSocket.readyState = 1;

    const denied = new Error('Permission denied');
    denied.name = 'NotAllowedError';
    env.setGetUserMediaError(denied);
    await voice.toggle();
    assert.deepEqual(micEvents.at(-1), {
      state: 'off',
      message: t('voice.denied'),
      messageKey: 'voice.denied',
    });

    const noDevice = new Error('Requested device not found');
    noDevice.name = 'NotFoundError';
    env.setGetUserMediaError(noDevice);
    await voice.toggle();
    assert.deepEqual(micEvents.at(-1), {
      state: 'off',
      message: t('voice.noDevice'),
      messageKey: 'voice.noDevice',
    });

    const generic = new Error('Hardware busy');
    generic.name = 'NotReadableError';
    env.setGetUserMediaError(generic);
    await voice.toggle();
    assert.deepEqual(micEvents.at(-1), {
      state: 'off',
      message: t('voice.failed'),
      messageKey: 'voice.failed',
    });

    voice.close();
  } finally {
    env.restore();
  }
});

test('createVoice defaults audio processing constraints to true, updates via setAudioProcessing, restarts active streams, and falls back on OverconstrainedError', async () => {
  const env = createVoiceTestEnv();
  const micEvents = [];
  const fakeSocket = {
    readyState: 1,
    bufferedAmount: 0,
    send() {},
  };

  try {
    setLocale('en');
    const { createVoice } = await import('../src/voice.js');
    const voice = createVoice(fakeSocket, (state, message, messageKey) => {
      micEvents.push({ state, message, messageKey });
    });

    // Fresh controller defaults all three processing flags to true.
    assert.equal(voice.echoCancellation, true);
    assert.equal(voice.noiseSuppression, true);
    assert.equal(voice.autoGainControl, true);
    assert.deepEqual(voice.audioProcessing, {
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
    });

    // startCapture requests explicit processing constraints on first visit.
    await voice.toggle();
    assert.deepEqual(env.gumConstraints.at(-1), {
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
    });
    const firstLiveTrack = env.createdTracks.at(-1);
    assert.equal(firstLiveTrack.readyState, 'live');

    // Updating a processing flag during live capture restarts capture with the new constraints without dropping socket.
    await voice.setAudioProcessing({ noiseSuppression: false });
    assert.equal(voice.echoCancellation, true);
    assert.equal(voice.noiseSuppression, false);
    assert.equal(voice.autoGainControl, true);
    assert.equal(firstLiveTrack.readyState, 'ended');
    assert.deepEqual(env.gumConstraints.at(-1), {
      audio: {
        echoCancellation: true,
        noiseSuppression: false,
        autoGainControl: true,
      },
    });
    assert.equal(micEvents.at(-1).state, 'on');

    // No-op update does not restart the active stream.
    const callsBeforeNoop = env.gumConstraints.length;
    await voice.setAudioProcessing({ noiseSuppression: false });
    assert.equal(env.gumConstraints.length, callsBeforeNoop);

    // Stop live capture and start mic test: test inherits updated processing flags.
    await voice.toggle();
    assert.equal(await voice.startTest(), true);
    assert.deepEqual(env.gumConstraints.at(-1), {
      audio: {
        echoCancellation: true,
        noiseSuppression: false,
        autoGainControl: true,
      },
    });
    const firstTestTrack = env.createdTracks.at(-1);

    // Updating processing flags during active mic test restarts mic test with updated constraints.
    await voice.setAudioProcessing({ echoCancellation: false, autoGainControl: false });
    assert.equal(firstTestTrack.readyState, 'ended');
    assert.equal(voice.testing, true);
    assert.deepEqual(env.gumConstraints.at(-1), {
      audio: {
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
      },
    });
    voice.stopTest();

    // OverconstrainedError on exact deviceId falls back to default device while preserving processing flags.
    await voice.setInputDevice('mic-missing');
    env.setGetUserMediaHook((constraints) => {
      if (constraints?.audio?.deviceId?.exact === 'mic-missing') {
        const err = new Error('Device overconstrained');
        err.name = 'OverconstrainedError';
        throw err;
      }
    });
    const callsBeforeDeviceFallback = env.gumConstraints.length;
    await voice.toggle();
    const deviceFallbackCalls = env.gumConstraints.slice(callsBeforeDeviceFallback);
    assert.deepEqual(deviceFallbackCalls, [
      {
        audio: {
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false,
          deviceId: { exact: 'mic-missing' },
        },
      },
      {
        audio: {
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false,
        },
      },
    ]);
    assert.equal(voice.inputDeviceId, '');
    assert.equal(micEvents.at(-1).state, 'on');
    voice.disconnect();
    voice.rebind(fakeSocket);

    // OverconstrainedError on processing constraints themselves falls back to standard { audio: true }.
    env.setGetUserMediaHook((constraints) => {
      if (typeof constraints?.audio === 'object') {
        const err = new Error('Processing constraints rejected');
        err.name = 'OverconstrainedError';
        throw err;
      }
    });
    const callsBeforeAudioFallback = env.gumConstraints.length;
    await voice.toggle();
    const audioFallbackCalls = env.gumConstraints.slice(callsBeforeAudioFallback);
    assert.deepEqual(audioFallbackCalls, [
      {
        audio: {
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false,
        },
      },
      { audio: true },
    ]);
    assert.equal(micEvents.at(-1).state, 'on');

    voice.close();
  } finally {
    env.restore();
  }
});

test('HUD micTestToggle click handler awaits pending voiceInitPromise before toggling test', () => {
  const hudSettingsSource = fs.readFileSync(
    new URL('../src/hud-settings-popover.js', import.meta.url),
    'utf8',
  );
  assert.match(
    hudSettingsSource,
    /micTestToggle\??\.addEventListener\('click',\s*async\s*\(\)\s*=>\s*\{[\s\S]*?voiceInitPromise[\s\S]*?\.toggleTest\(\)/,
  );
});

test('createVoice dirty-checks listener pose and peer panner AudioParam writes across updateSpatial and receive', async () => {
  function spyParam(param) {
    let val = param.value;
    let writes = 0;
    Object.defineProperty(param, 'value', {
      configurable: true,
      get() {
        return val;
      },
      set(next) {
        writes++;
        val = next;
      },
    });
    return {
      get writes() {
        return writes;
      },
      reset() {
        writes = 0;
      },
    };
  }

  const env = createVoiceTestEnv({ pannerMode: 'hrtf' });
  try {
    const { createVoice } = await import('../src/voice.js');
    const voice = createVoice(null, () => {});
    const listener = env.ctx.listener;
    const listenerSpies = {
      positionX: spyParam(listener.positionX),
      positionY: spyParam(listener.positionY),
      positionZ: spyParam(listener.positionZ),
      forwardX: spyParam(listener.forwardX),
      forwardY: spyParam(listener.forwardY),
      forwardZ: spyParam(listener.forwardZ),
      upX: spyParam(listener.upX),
      upY: spyParam(listener.upY),
      upZ: spyParam(listener.upZ),
    };
    const totalListenerWrites = () =>
      Object.values(listenerSpies).reduce((sum, s) => sum + s.writes, 0);
    const resetListenerSpies = () => {
      for (const s of Object.values(listenerSpies)) s.reset();
    };

    const peerA = makeVoiceFrame('peer-dirty-a-00-0000-0000-0000000001');
    const peers = new Map([[peerA.id, { x: 4, north: 10, floor: 1.5 }]]);

    // First updateSpatial writes all 9 listener params even with 0 active panners.
    voice.updateSpatial({ x: 2, north: 5, floor: 1, yaw: 0.4 }, peers);
    assert.equal(totalListenerWrites(), 9);
    assert.equal(listenerSpies.upX.writes, 1);
    assert.equal(listenerSpies.upY.writes, 1);
    assert.equal(listenerSpies.upZ.writes, 1);
    assert.equal(listenerSpies.forwardY.writes, 1);
    resetListenerSpies();

    // Repeated stationary updateSpatial calls perform 0 listener AudioParam writes.
    for (let i = 0; i < 10; i++) {
      voice.updateSpatial({ x: 2, north: 5, floor: 1, yaw: 0.4 }, peers);
    }
    assert.equal(totalListenerWrites(), 0);

    // Moving only X writes only positionX; up-vector and forward params are untouched.
    voice.updateSpatial({ x: 3, north: 5, floor: 1, yaw: 0.4 }, peers);
    assert.equal(listenerSpies.positionX.writes, 1);
    assert.equal(totalListenerWrites(), 1);
    resetListenerSpies();

    // Turning yaw writes only forwardX and forwardZ; up-vector and forwardY are never rewritten.
    voice.updateSpatial({ x: 3, north: 5, floor: 1, yaw: 1.2 }, peers);
    assert.equal(listenerSpies.forwardX.writes, 1);
    assert.equal(listenerSpies.forwardZ.writes, 1);
    assert.equal(listenerSpies.forwardY.writes, 0);
    assert.equal(listenerSpies.upX.writes, 0);
    assert.equal(listenerSpies.upY.writes, 0);
    assert.equal(listenerSpies.upZ.writes, 0);
    assert.equal(totalListenerWrites(), 2);
    resetListenerSpies();

    // First receive creates panner and initializes coordinates before source.start().
    voice.receive(peerA.buffer);
    const pannerA = env.createdPanners[0];
    assert.deepEqual(env.createdSources[0].startSnapshot, { x: 4, y: 1.5, z: -10 });

    const pannerSpies = {
      positionX: spyParam(pannerA.positionX),
      positionY: spyParam(pannerA.positionY),
      positionZ: spyParam(pannerA.positionZ),
    };
    const totalPannerWrites = () =>
      pannerSpies.positionX.writes + pannerSpies.positionY.writes + pannerSpies.positionZ.writes;

    // Subsequent 25 Hz packets and 60 Hz updateSpatial calls while stationary perform 0 panner writes.
    for (let i = 0; i < 10; i++) {
      voice.receive(peerA.buffer);
      voice.updateSpatial({ x: 3, north: 5, floor: 1, yaw: 1.2 }, peers);
    }
    assert.equal(totalPannerWrites(), 0);
    assert.equal(totalListenerWrites(), 0);

    // Moving only peerA.x writes only positionX on the panner.
    peers.get(peerA.id).x = 8;
    voice.updateSpatial({ x: 3, north: 5, floor: 1, yaw: 1.2 }, peers);
    assert.equal(pannerSpies.positionX.writes, 1);
    assert.equal(pannerSpies.positionY.writes, 0);
    assert.equal(pannerSpies.positionZ.writes, 0);

    voice.close();
  } finally {
    env.restore();
  }
});

test('createVoice reclaims idle HRTF panners after grace window, reclaims on mute/block/quiet mode, and recreates with saved peerGains', async () => {
  const env = createVoiceTestEnv({ pannerMode: 'hrtf' });
  try {
    const { createVoice } = await import('../src/voice.js');
    const voice = createVoice(null, () => {});
    const peerA = makeVoiceFrame('peer-idle-a-000-0000-0000-0000000001');
    const peerB = makeVoiceFrame('peer-idle-b-000-0000-0000-0000000002');
    const peers = new Map([
      [peerA.id, { x: 4, north: 2, floor: 0 }],
      [peerB.id, { x: -4, north: 2, floor: 0 }],
    ]);

    voice.setPeerVolume(peerA.id, 1.45);
    voice.setPeerVolume(peerB.id, 0.6);

    env.ctx.currentTime = 1.0;
    voice.updateSpatial({ x: 0, north: 0, floor: 0, yaw: 0 }, peers);
    voice.receive(peerA.buffer);
    voice.receive(peerB.buffer);

    assert.equal(voice.activePannerCount, 2);
    const pannerA1 = env.createdPanners[0];
    const pannerB1 = env.createdPanners[1];
    const [gainA1] = [...env.createdSources[0].connections];
    assert.equal(pannerA1.disconnected, false);
    assert.equal(gainA1.disconnected, false);

    // Within 1.5s grace window after scheduled playback end (~1.10s), neither panner is reclaimed.
    env.ctx.currentTime = 2.0;
    voice.updateSpatial({ x: 0, north: 0, floor: 0, yaw: 0 }, peers);
    assert.equal(voice.activePannerCount, 2);
    assert.equal(pannerA1.disconnected, false);
    assert.equal(pannerB1.disconnected, false);

    // Keep peerB speaking while peerA stays silent past the 1.5s grace window.
    env.ctx.currentTime = 2.5;
    voice.receive(peerB.buffer);
    env.ctx.currentTime = 2.65;
    voice.updateSpatial({ x: 0, north: 0, floor: 0, yaw: 0 }, peers);

    assert.equal(voice.activePannerCount, 1);
    assert.equal(pannerA1.disconnected, true);
    assert.equal(gainA1.disconnected, true);
    assert.equal(pannerB1.disconnected, false);
    assert.equal(voice.getPeerVolume(peerA.id), 1.45);

    // When peerA resumes speaking at a new position, panner and gain recreate cleanly before source.start().
    peers.get(peerA.id).x = 11;
    peers.get(peerA.id).north = -7;
    peers.get(peerA.id).floor = 2.5;
    voice.updateSpatial({ x: 0, north: 0, floor: 0, yaw: 0 }, peers);
    voice.receive(peerA.buffer);

    assert.equal(voice.activePannerCount, 2);
    const pannerA2 = env.createdPanners[2];
    const resumedSource = env.createdSources.at(-1);
    const [gainA2] = [...resumedSource.connections];
    assert.notEqual(pannerA2, pannerA1);
    assert.equal(pannerA2.disconnected, false);
    assert.equal(gainA2.gain.value, 1.45);
    assert.deepEqual(resumedSource.startSnapshot, { x: 11, y: 2.5, z: 7 });

    // Muting peerA immediately reclaims its panner and gain node while keeping saved volume.
    voice.setPeerMuted(peerA.id, true);
    assert.equal(pannerA2.disconnected, true);
    assert.equal(gainA2.disconnected, true);
    assert.equal(voice.activePannerCount, 1);
    assert.equal(voice.getPeerVolume(peerA.id), 1.45);

    // Blocking peerB immediately reclaims its panner while keeping saved volume.
    voice.setPeerBlocked(peerB.id, true);
    assert.equal(pannerB1.disconnected, true);
    assert.equal(voice.activePannerCount, 0);
    assert.equal(voice.getPeerVolume(peerB.id), 0.6);

    // Unmuting/unblocking and enabling quiet mode reclaims all panners while preserving lastPeers and peerGains.
    voice.setPeerMuted(peerA.id, false);
    voice.setPeerBlocked(peerB.id, false);
    voice.receive(peerA.buffer);
    voice.receive(peerB.buffer);
    assert.equal(voice.activePannerCount, 2);

    const pannerA3 = env.createdPanners[3];
    const pannerB2 = env.createdPanners[4];
    voice.setQuietMode(true);
    assert.equal(voice.activePannerCount, 0);
    assert.equal(pannerA3.disconnected, true);
    assert.equal(pannerB2.disconnected, true);
    assert.equal(voice.getPeerVolume(peerA.id), 1.45);
    assert.equal(voice.getPeerVolume(peerB.id), 0.6);

    // Disabling quiet mode and receiving audio restores latest coordinates without needing another updateSpatial.
    voice.setQuietMode(false);
    voice.receive(peerA.buffer);
    assert.equal(voice.activePannerCount, 1);
    const afterQuietSource = env.createdSources.at(-1);
    const [gainAfterQuiet] = [...afterQuietSource.connections];
    assert.equal(gainAfterQuiet.gain.value, 1.45);
    assert.deepEqual(afterQuietSource.startSnapshot, { x: 11, y: 2.5, z: 7 });

    voice.close();
  } finally {
    env.restore();
  }
});

test('shared/voice.js private meeting zones give full volume inside and zero across boundaries', () => {
  const meetingZones = getPrivateVoiceZones(spots);
  assert.deepEqual(meetingZones.map((spot) => spot.id).sort(), [
    'meeting-consejo',
    'meeting-mirador',
  ]);

  const consejo = meetingZones.find((spot) => spot.id === 'meeting-consejo');
  const mirador = meetingZones.find((spot) => spot.id === 'meeting-mirador');
  assert.ok(consejo && mirador);

  // Two visitors 10 m apart on opposite sides of meeting-consejo hear each other at full volume (255).
  const insideWest = { x: consejo.x - 5, north: consejo.north, floor: consejo.floor };
  const insideEast = { x: consejo.x + 5, north: consejo.north, floor: consejo.floor };
  assert.equal(resolvePrivateVoiceZone(insideWest, spots)?.id, 'meeting-consejo');
  assert.equal(resolvePrivateVoiceZone(insideEast, spots)?.id, 'meeting-consejo');
  assert.equal(voiceVolume(insideWest, insideEast, 0, spots), 255);

  // One visitor inside and one visitor 1 m outside the 6.2 m boundary hear zero (0), even though they are < 3 m apart.
  const justOutside = {
    x: consejo.x + consejo.radius + 1,
    north: consejo.north,
    floor: consejo.floor,
  };
  assert.equal(resolvePrivateVoiceZone(justOutside, spots), null);
  assert.equal(voiceVolume(insideEast, justOutside, 0, spots), 0);
  assert.equal(voiceVolume(justOutside, insideEast, 0, spots), 0);

  // Vertical floor tolerance (2.4 m): within tolerance stays in zone, beyond tolerance is outside.
  const withinFloor = {
    x: consejo.x,
    north: consejo.north,
    floor: consejo.floor + PRIVATE_ZONE_FLOOR_TOLERANCE,
  };
  const aboveFloor = {
    x: consejo.x,
    north: consejo.north,
    floor: consejo.floor + PRIVATE_ZONE_FLOOR_TOLERANCE + 0.1,
  };
  assert.equal(resolvePrivateVoiceZone(withinFloor, spots)?.id, 'meeting-consejo');
  assert.equal(voiceVolume(insideWest, withinFloor, PRIVATE_ZONE_FLOOR_TOLERANCE, spots), 255);
  assert.equal(resolvePrivateVoiceZone(aboveFloor, spots), null);
  assert.equal(voiceVolume(insideWest, aboveFloor, PRIVATE_ZONE_FLOOR_TOLERANCE + 0.1, spots), 0);

  // Visitors in different meeting spots hear zero (0).
  const inMirador = { x: mirador.x, north: mirador.north, floor: mirador.floor };
  assert.equal(resolvePrivateVoiceZone(inMirador, spots)?.id, 'meeting-mirador');
  assert.equal(voiceVolume(insideWest, inMirador, mirador.floor - consejo.floor, spots), 0);

  // Two passersby outside meeting spots retain standard 3 m full / 12 m silent attenuation.
  const passerbyA = {
    x: consejo.x,
    north: consejo.north + consejo.radius + 1,
    floor: consejo.floor,
  };
  const passerbyB = {
    x: consejo.x,
    north: consejo.north + consejo.radius + 3,
    floor: consejo.floor,
  };
  const passerbyC = {
    x: consejo.x,
    north: consejo.north + consejo.radius + 8,
    floor: consejo.floor,
  };
  assert.equal(voiceVolume(passerbyA, passerbyB, 0, spots), 255);
  const fadingVol = voiceVolume(passerbyA, passerbyC, 0, spots);
  assert.ok(
    fadingVol > 0 && fadingVol < 255,
    `expected fading volume between 1 and 254, got ${fadingVol}`,
  );

  // Non-meeting spots (e.g. cafes) are not treated as private voice zones.
  const cafe = spots.find((spot) => spot.kind === 'cafe');
  assert.ok(cafe, 'expected a cafe spot in shared/district.json');
  assert.equal(
    resolvePrivateVoiceZone({ x: cafe.x, north: cafe.north, floor: cafe.floor }, spots),
    null,
  );
});

test('createVoice warns on sustained muted speech in PTT standby, tears down tracks on toggle mute and Quiet mode, and blocks capture in Quiet mode', async () => {
  const env = createVoiceTestEnv();
  const micStates = [];
  const micEvents = [];
  const mutedSpeechEvents = [];
  const sentPackets = [];
  const levels = [];
  const fakeSocket = {
    readyState: 1,
    bufferedAmount: 0,
    send(payload) {
      sentPackets.push(payload);
    },
  };

  let fakeNow = 10_000;
  const origPerfNow = performance.now.bind(performance);
  performance.now = () => fakeNow;

  try {
    const { createVoice } = await import('../src/voice.js');
    const voice = createVoice(
      fakeSocket,
      (state, message = '', messageKey = null) => {
        micStates.push(state);
        micEvents.push({ state, message, messageKey });
      },
      {
        onMutedSpeech: (info) => mutedSpeechEvents.push(info),
        onInputLevel: (lvl) => levels.push(lvl),
      },
    );

    const frame = new ArrayBuffer(VOICE_SAMPLES);

    // 1. Push-to-Talk standby: brief spikes (< 12 frames) do not trigger warning.
    voice.setMode('ptt');
    await voice.toggle();
    assert.equal(micStates.at(-1), 'standby');
    const pttWorklet = env.workletNodes.at(-1);
    sentPackets.length = 0;

    for (let i = 0; i < 8; i++) {
      pttWorklet.port.onmessage({ data: { frame, speaking: true, level: 0.4 } });
    }
    pttWorklet.port.onmessage({ data: { frame, speaking: false, level: 0 } });
    for (let i = 0; i < 11; i++) {
      pttWorklet.port.onmessage({ data: { frame, speaking: true, level: 0.4 } });
    }
    assert.deepEqual(mutedSpeechEvents, []);
    assert.deepEqual(sentPackets, [], 'PTT standby must transmit zero frames');
    assert.deepEqual(levels, [0], 'emitInputLevel(0) deduplication must hold in standby');

    // 12th consecutive speaking frame triggers onMutedSpeech({ mode: 'ptt' }).
    pttWorklet.port.onmessage({ data: { frame, speaking: true, level: 0.4 } });
    assert.deepEqual(mutedSpeechEvents, [{ mode: 'ptt' }]);

    // Within 12s cooldown, another sustained burst does NOT re-trigger.
    fakeNow += 11_999;
    for (let i = 0; i < 15; i++) {
      pttWorklet.port.onmessage({ data: { frame, speaking: true, level: 0.4 } });
    }
    assert.equal(mutedSpeechEvents.length, 1);

    // After 12s cooldown elapses, sustained speech triggers again.
    fakeNow += 1;
    for (let i = 0; i < 12; i++) {
      pttWorklet.port.onmessage({ data: { frame, speaking: true, level: 0.4 } });
    }
    assert.deepEqual(mutedSpeechEvents, [{ mode: 'ptt' }, { mode: 'ptt' }]);
    assert.deepEqual(sentPackets, []);

    // Switching back to toggle mode stops the PTT capture and ends its track.
    const pttTrack = env.createdTracks.at(-1);
    voice.setMode('toggle');
    assert.equal(pttTrack.readyState, 'ended');

    // 2. Toggle mode mute tears down the track immediately and sends mic:false.
    const gumBeforeToggle = env.gumConstraints.length;
    await voice.toggle();
    assert.equal(micStates.at(-1), 'on');
    assert.equal(env.gumConstraints.length, gumBeforeToggle + 1);
    const toggleTrack = env.createdTracks.at(-1);
    const toggleWorklet = env.workletNodes.at(-1);

    // Muting via toggle() ends the audio track, sends mic:false, and transitions state to 'off'.
    sentPackets.length = 0;
    await voice.toggle();
    assert.equal(micStates.at(-1), 'off');
    assert.equal(toggleTrack.readyState, 'ended');
    assert.deepEqual(sentPackets, [JSON.stringify({ type: 'mic', enabled: false })]);

    // Late messages from a torn-down worklet emit neither frames nor muted-speech warnings.
    sentPackets.length = 0;
    fakeNow += 12_000;
    for (let i = 0; i < 15; i++) {
      toggleWorklet.port.onmessage({ data: { frame, speaking: true, level: 0.5 } });
    }
    assert.equal(mutedSpeechEvents.length, 2);
    assert.deepEqual(sentPackets, [], 'muted toggle mode must transmit zero frames');

    // 3. Changing input device or audio processing while muted in toggle mode does not call getUserMedia.
    const gumWhileMuted = env.gumConstraints.length;
    await voice.setInputDevice('mic-2');
    assert.equal(env.gumConstraints.length, gumWhileMuted);
    assert.equal(micStates.at(-1), 'off');

    await voice.setAudioProcessing({ noiseSuppression: false });
    assert.equal(env.gumConstraints.length, gumWhileMuted);
    assert.equal(micStates.at(-1), 'off');
    assert.deepEqual(sentPackets, []);

    // Re-enabling via toggle() reopens capture via startCapture(), sends mic:true, and transmits frames.
    await voice.toggle();
    assert.equal(env.gumConstraints.length, gumWhileMuted + 1);
    assert.equal(micStates.at(-1), 'on');
    const resumedTrack = env.createdTracks.at(-1);
    const resumedWorklet = env.workletNodes.at(-1);
    assert.equal(resumedTrack.readyState, 'live');
    assert.equal(sentPackets.at(-1), JSON.stringify({ type: 'mic', enabled: true }));

    resumedWorklet.port.onmessage({ data: { frame, speaking: true, level: 0.6 } });
    assert.equal(sentPackets.includes(frame), true);

    // 4. Enabling Quiet mode while transmitting in toggle mode ends the track, sends mic:false, and stops outbound frames.
    sentPackets.length = 0;
    voice.setQuietMode(true);
    assert.equal(resumedTrack.readyState, 'ended');
    assert.equal(micStates.at(-1), 'off');
    assert.deepEqual(sentPackets, [JSON.stringify({ type: 'mic', enabled: false })]);
    sentPackets.length = 0;
    resumedWorklet.port.onmessage({ data: { frame, speaking: true, level: 0.6 } });
    assert.deepEqual(sentPackets, []);

    // Attempting to start capture while Quiet mode is active does not call getUserMedia and leaves capture off.
    const gumInQuiet = env.gumConstraints.length;
    await voice.toggle();
    assert.equal(env.gumConstraints.length, gumInQuiet);
    assert.equal(micEvents.at(-1).state, 'off');

    // Push-to-Talk activation while Quiet mode is active is also blocked without calling getUserMedia.
    voice.setMode('ptt');
    assert.equal(voice.setPushToTalk(true), false);
    assert.equal(env.gumConstraints.length, gumInQuiet);
    assert.equal(micEvents.at(-1).state, 'off');

    // 5. Disabling Quiet mode allows PTT standby and live transmission, and Quiet mode tears down both.
    voice.setQuietMode(false);
    await voice.toggle();
    assert.equal(micStates.at(-1), 'standby');
    const standbyTrack = env.createdTracks.at(-1);
    const standbyWorklet = env.workletNodes.at(-1);
    assert.equal(standbyTrack.readyState, 'live');

    // PTT standby still emits muted-speech warnings outside Quiet mode.
    fakeNow += 12_000;
    for (let i = 0; i < 12; i++) {
      standbyWorklet.port.onmessage({ data: { frame, speaking: true, level: 0.5 } });
    }
    assert.equal(mutedSpeechEvents.length, 3);
    assert.deepEqual(mutedSpeechEvents.at(-1), { mode: 'ptt' });

    // Enabling Quiet mode while in PTT standby ends the track and transitions to 'off'.
    voice.setQuietMode(true);
    assert.equal(standbyTrack.readyState, 'ended');
    assert.equal(micStates.at(-1), 'off');

    // Enabling Quiet mode while actively transmitting in PTT mode sends mic:false, ends the track, and blocks outbound frames.
    voice.setQuietMode(false);
    voice.setPushToTalk(true);
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.equal(micStates.at(-1), 'on');
    const livePttTrack = env.createdTracks.at(-1);
    const livePttWorklet = env.workletNodes.at(-1);
    assert.equal(livePttTrack.readyState, 'live');

    sentPackets.length = 0;
    voice.setQuietMode(true);
    assert.equal(livePttTrack.readyState, 'ended');
    assert.equal(micStates.at(-1), 'off');
    assert.deepEqual(sentPackets, [JSON.stringify({ type: 'mic', enabled: false })]);
    sentPackets.length = 0;
    livePttWorklet.port.onmessage({ data: { frame, speaking: true, level: 0.6 } });
    assert.deepEqual(sentPackets, []);

    voice.close();
  } finally {
    performance.now = origPerfNow;
    env.restore();
  }
});

test('createVoice invokes onBackpressure during sustained VOICE_BACKLOG drops and emits recovery after clean frames resume', async () => {
  const env = createVoiceTestEnv();
  let fakeNow = 10_000;
  const origPerfNow = performance.now;
  performance.now = () => fakeNow;

  try {
    const { createVoice } = await import('../src/voice.js');
    const { VOICE_BACKLOG } = await import('../shared/voice.js');
    const sent = [];
    const backpressureEvents = [];
    const mockSocket = {
      readyState: WebSocket.OPEN,
      bufferedAmount: 0,
      send(payload) {
        sent.push(payload);
      },
    };

    const voice = createVoice(mockSocket, () => {}, {
      onBackpressure: (info) => backpressureEvents.push(info),
      backpressureWindowMs: 2_000,
      backpressureThreshold: 3,
      backpressureRecoveryMs: 3_000,
      now: () => fakeNow,
    });

    await voice.toggle();
    const worklet = env.workletNodes.at(-1);
    const frame = new Uint8Array(VOICE_SAMPLES);

    // 1. Isolated drops below threshold (< 3 in 2 s) must not trigger degraded warning.
    // First active frame under backlog drops 1 binary frame + 1 speaking update = 2 drops (< 3).
    mockSocket.bufferedAmount = VOICE_BACKLOG;
    worklet.port.onmessage({ data: { frame, speaking: true, level: 0.2 } });
    assert.equal(backpressureEvents.length, 0, '2 drops must not trigger degraded state');

    // Waiting past the 2 s rolling window expires earlier drops.
    fakeNow += 2_500;
    worklet.port.onmessage({ data: { frame, speaking: true, level: 0.2 } });
    assert.equal(backpressureEvents.length, 0, 'expired window drops must not accumulate');

    // 2. Sustained drops across frame + speaking updates (>= 3 in 2 s) enter degraded state.
    fakeNow += 100;
    worklet.port.onmessage({ data: { frame, speaking: true, level: 0.6 } });
    fakeNow += 100;
    worklet.port.onmessage({ data: { frame: null, speaking: false, level: 0.1 } });
    // That emitted 1 earlier frame drop + 1 frame drop + 1 speaking:false drop -> total 3 in window.
    assert.equal(backpressureEvents.length, 1);
    assert.equal(backpressureEvents[0].degraded, true);
    assert.ok(backpressureEvents[0].droppedInWindow >= 3);

    // Additional drops while degraded do not re-emit degraded: true.
    fakeNow += 200;
    worklet.port.onmessage({ data: { frame, speaking: true, level: 0.6 } });
    assert.equal(backpressureEvents.length, 1);

    // 3. Clean frames resuming before 3 s elapse do not clear degraded early.
    mockSocket.bufferedAmount = 0;
    fakeNow += 1_500;
    worklet.port.onmessage({ data: { frame, speaking: true, level: 0.5 } });
    assert.equal(backpressureEvents.length, 1, 'must wait full recovery window before clearing');

    // 4. Clean frames after 3 s without drops emit recovery (degraded: false).
    fakeNow += 1_600;
    worklet.port.onmessage({ data: { frame, speaking: true, level: 0.4 } });
    assert.equal(backpressureEvents.length, 2);
    assert.equal(backpressureEvents[1].degraded, false);
    assert.equal(backpressureEvents[1].droppedInWindow, 0);

    voice.close();
  } finally {
    performance.now = origPerfNow;
    env.restore();
  }
});

test('voiceVolume reuses pre-resolved zoneA and zoneB options (including null) without rescanning zones', () => {
  const meetingZones = getPrivateVoiceZones(spots);
  const consejo = meetingZones.find((spot) => spot.id === 'meeting-consejo');
  const mirador = meetingZones.find((spot) => spot.id === 'meeting-mirador');
  assert.ok(consejo && mirador);

  let spotChecks = 0;
  const trackedZones = meetingZones.map((spot) => ({
    ...spot,
    get kind() {
      spotChecks += 1;
      return spot.kind;
    },
  }));

  const insideWest = { x: consejo.x - 5, north: consejo.north, floor: consejo.floor };
  const insideEast = { x: consejo.x + 5, north: consejo.north, floor: consejo.floor };
  const outsideA = {
    x: consejo.x + consejo.radius + 1,
    north: consejo.north,
    floor: consejo.floor,
  };
  const outsideB = {
    x: consejo.x + consejo.radius + 6,
    north: consejo.north,
    floor: consejo.floor,
  };
  const inMirador = { x: mirador.x, north: mirador.north, floor: mirador.floor };

  // Both zones pre-resolved (same zone, different zones, inside/outside, both null): 0 spot checks.
  spotChecks = 0;
  assert.equal(
    voiceVolume(insideWest, insideEast, 0, trackedZones, { zoneA: consejo, zoneB: consejo }),
    voiceVolume(insideWest, insideEast, 0, meetingZones),
  );
  assert.equal(
    voiceVolume(insideWest, inMirador, mirador.floor - consejo.floor, trackedZones, {
      zoneA: consejo,
      zoneB: mirador,
    }),
    voiceVolume(insideWest, inMirador, mirador.floor - consejo.floor, meetingZones),
  );
  assert.equal(
    voiceVolume(insideEast, outsideA, 0, trackedZones, { zoneA: consejo, zoneB: null }),
    voiceVolume(insideEast, outsideA, 0, meetingZones),
  );
  assert.equal(
    voiceVolume(outsideA, outsideB, 0, trackedZones, { zoneA: null, zoneB: null }),
    voiceVolume(outsideA, outsideB, 0, meetingZones),
  );
  assert.equal(spotChecks, 0, 'pre-resolved zoneA and zoneB (including null) must skip zone scans');

  // Single pre-resolved zoneA (as in server/room.js): resolves only zoneB once.
  spotChecks = 0;
  assert.equal(
    voiceVolume(outsideA, outsideB, 0, trackedZones, { zoneA: null }),
    voiceVolume(outsideA, outsideB, 0, meetingZones),
  );
  assert.equal(
    spotChecks,
    meetingZones.length,
    'pre-resolved null zoneA must scan zones only once for zoneB',
  );

  spotChecks = 0;
  assert.equal(voiceVolume(insideWest, insideEast, 0, trackedZones, { zoneA: consejo }), 255);
  assert.equal(
    spotChecks,
    meetingZones.length,
    'pre-resolved meeting zoneA must scan zones only once for zoneB',
  );
});

test('shared/voice.js spotlight podium zones broadcast room-wide inside 2.5 m podium, keep wider plaza in proximity mode, respect floor tolerance, and preserve private meeting isolation', () => {
  const spotlightZones = getSpotlightVoiceZones(spots);
  assert.deepEqual(spotlightZones.map((z) => z.id).sort(), ['fiesta-concert', 'starlight-summit']);
  for (const zone of spotlightZones) {
    assert.equal(zone.radius, SPOTLIGHT_PODIUM_RADIUS);
    assert.equal(zone.podiumRadius, SPOTLIGHT_PODIUM_RADIUS);
    assert.equal(zone.spotlight, true);
  }

  const fiesta = spotlightZones.find((z) => z.id === 'fiesta-concert');
  const summit = spotlightZones.find((z) => z.id === 'starlight-summit');
  const meetingZones = getPrivateVoiceZones(spots);
  const consejo = meetingZones.find((z) => z.id === 'meeting-consejo');
  assert.ok(fiesta && summit && consejo);
  assert.equal(fiesta.x, 118);
  assert.equal(fiesta.north, 400.5);
  assert.equal(fiesta.floor, 12.8);

  // Standing on the wider plaza deck off-stage stays in proximity mode (null).
  assert.equal(
    resolveSpotlightVoiceZone({ x: 118, north: 390, floor: 11.7 }, spotlightZones),
    null,
  );

  // Inside podium radius and floor tolerance -> resolves spotlight zone.
  const onFiestaPodium = { x: fiesta.x + 2.4, north: fiesta.north, floor: fiesta.floor };
  const onSummitPodium = { x: summit.x, north: summit.north - 2.0, floor: summit.floor + 2.0 };
  assert.equal(resolveSpotlightVoiceZone(onFiestaPodium, spotlightZones)?.id, 'fiesta-concert');
  assert.equal(resolveSpotlightVoiceZone(onSummitPodium, spotlightZones)?.id, 'starlight-summit');

  // Outside 2.5 m podium radius (even inside the wider 8.5 m plaza) -> null.
  const inWiderPlaza = { x: fiesta.x + 4.0, north: fiesta.north, floor: fiesta.floor };
  assert.equal(resolveSpotlightVoiceZone(inWiderPlaza, spotlightZones), null);

  // Outside PRIVATE_ZONE_FLOOR_TOLERANCE -> null.
  const wrongFloor = {
    x: fiesta.x,
    north: fiesta.north,
    floor: fiesta.floor + PRIVATE_ZONE_FLOOR_TOLERANCE + 0.5,
  };
  assert.equal(resolveSpotlightVoiceZone(wrongFloor, spotlightZones), null);

  // Speaker on fiesta podium reaches listener > 12 m away on another floor at full volume (255).
  const farListener = { x: 0, north: 74, floor: 0.9 };
  assert.equal(
    voiceVolume(
      onFiestaPodium,
      farListener,
      onFiestaPodium.floor - farListener.floor,
      meetingZones,
      {
        spotlightZones,
      },
    ),
    255,
  );

  // Speaker outside podium radius (inside wider plaza) follows normal 3-12 m proximity cutoff.
  assert.equal(
    voiceVolume(inWiderPlaza, farListener, inWiderPlaza.floor - farListener.floor, meetingZones, {
      spotlightZones,
    }),
    0,
  );
  const nearbyAudience = { x: fiesta.x + 10.0, north: fiesta.north, floor: fiesta.floor };
  const expectedFading = voiceVolume(inWiderPlaza, nearbyAudience, 0);
  assert.ok(expectedFading > 0 && expectedFading < 255);
  assert.equal(
    voiceVolume(inWiderPlaza, nearbyAudience, 0, meetingZones, { spotlightZones }),
    expectedFading,
  );

  // Spotlight is directional from speaker: far speaker does NOT reach a listener standing on stage.
  assert.equal(
    voiceVolume(
      farListener,
      onFiestaPodium,
      farListener.floor - onFiestaPodium.floor,
      meetingZones,
      {
        spotlightZones,
      },
    ),
    0,
  );

  // Private meeting zones remain isolated: listener inside meeting-consejo hears 0 from stage spotlight.
  const inMeeting = { x: consejo.x, north: consejo.north, floor: consejo.floor };
  assert.equal(
    voiceVolume(onFiestaPodium, inMeeting, onFiestaPodium.floor - inMeeting.floor, meetingZones, {
      spotlightZones,
    }),
    0,
  );
});

test('directionalVoiceVolume enforces sender-only spotlight routing, private zone precedence, and pre-resolved zone caching', () => {
  const spotlightZones = getSpotlightVoiceZones(spots);
  const meetingZones = getPrivateVoiceZones(spots);
  const fiesta = spotlightZones.find((z) => z.id === 'fiesta-concert');
  const consejo = meetingZones.find((z) => z.id === 'meeting-consejo');
  assert.ok(fiesta && consejo);

  const onStage = { x: fiesta.x, north: fiesta.north, floor: fiesta.floor };
  const farAudience = { x: 0, north: 74, floor: 0.9 };
  const nearStage = { x: fiesta.x + 2, north: fiesta.north, floor: fiesta.floor };
  const inMeetingA = { x: consejo.x - 1, north: consejo.north, floor: consejo.floor };
  const inMeetingB = { x: consejo.x + 1, north: consejo.north, floor: consejo.floor };

  // Null/missing guard.
  assert.equal(directionalVoiceVolume(null, farAudience), 0);
  assert.equal(directionalVoiceVolume(onStage, null), 0);

  // Asymmetric spotlight routing: stage -> far audience is 255, far audience -> stage is 0.
  assert.equal(
    directionalVoiceVolume(onStage, farAudience, {
      zones: meetingZones,
      spotlightZones,
    }),
    255,
  );
  assert.equal(
    directionalVoiceVolume(farAudience, onStage, {
      zones: meetingZones,
      spotlightZones,
    }),
    0,
  );

  // Nearby audience -> stage still uses 3D proximity attenuation when within range.
  assert.equal(
    directionalVoiceVolume(nearStage, onStage, {
      zones: meetingZones,
      spotlightZones,
    }),
    255,
  );

  // Private zone precedence: isolated from spotlight stages in both directions, full volume within same private zone.
  assert.equal(
    directionalVoiceVolume(onStage, inMeetingA, {
      zones: meetingZones,
      spotlightZones,
    }),
    0,
  );
  assert.equal(
    directionalVoiceVolume(inMeetingA, onStage, {
      zones: meetingZones,
      spotlightZones,
      senderSpotlight: fiesta,
    }),
    0,
  );
  assert.equal(
    directionalVoiceVolume(inMeetingA, inMeetingB, {
      zones: meetingZones,
      spotlightZones,
    }),
    255,
  );

  // Pre-resolved senderZone, listenerZone, and senderSpotlight avoid rescanning zones/spotlightZones.
  let privateChecks = 0;
  let spotlightChecks = 0;
  const trackedPrivate = meetingZones.map((zone) => ({
    ...zone,
    get kind() {
      privateChecks += 1;
      return zone.kind;
    },
  }));
  const trackedSpotlight = spotlightZones.map((zone) => ({
    ...zone,
    get spotlight() {
      spotlightChecks += 1;
      return zone.spotlight;
    },
  }));

  assert.equal(
    directionalVoiceVolume(onStage, farAudience, {
      zones: trackedPrivate,
      senderZone: null,
      listenerZone: null,
      spotlightZones: trackedSpotlight,
      senderSpotlight: fiesta,
    }),
    255,
  );
  assert.equal(
    privateChecks,
    0,
    'pre-resolved senderZone/listenerZone must not rescan private zones',
  );
  assert.equal(spotlightChecks, 0, 'pre-resolved senderSpotlight must not rescan spotlight zones');
});

test('voice-capture gates silent frames without allocating outgoing buffers, emits onset pre-roll, and applies 10 ms tail fade-out', async () => {
  const prevProcessor = globalThis.AudioWorkletProcessor;
  const prevRegister = globalThis.registerProcessor;
  const prevSampleRate = globalThis.sampleRate;
  let RegisteredCtor = null;
  globalThis.AudioWorkletProcessor = class {
    constructor() {
      this.posted = [];
      this.transfers = [];
      this.port = {
        postMessage: (msg, transfer) => {
          this.posted.push(msg);
          this.transfers.push(transfer ?? null);
        },
      };
    }
  };
  globalThis.registerProcessor = (_name, ctor) => {
    RegisteredCtor = ctor;
  };
  globalThis.sampleRate = VOICE_RATE;

  try {
    await import(`../src/voice-capture.js?dtx=${Date.now()}`);
    assert.ok(RegisteredCtor, 'expected voice-capture processor to register');
    const proc = new RegisteredCtor();

    // 1. Repeated silent frames reuse internal buffers and allocate zero outgoing ArrayBuffers.
    const initialFrameBuf = proc.frame.buffer;
    const initialPreRollBuf = proc.preRoll.buffer;
    const quietConsonant = new Float32Array(VOICE_SAMPLES).fill(0.01); // Below SPEECH_THRESHOLD (0.015).
    for (let i = 0; i < 6; i++) {
      proc.process([[quietConsonant]]);
    }
    assert.equal(proc.posted.length, 6);
    for (let i = 0; i < 6; i++) {
      assert.equal(proc.posted[i].frame, null);
      assert.equal(proc.posted[i].speaking, false);
      assert.ok(proc.posted[i].level > 0, 'quiet sub-threshold audio still drives mic meter');
      assert.equal(proc.transfers[i], null, 'silent ticks must not transfer ArrayBuffers');
    }
    assert.ok(
      (proc.frame.buffer === initialFrameBuf && proc.preRoll.buffer === initialPreRollBuf) ||
        (proc.frame.buffer === initialPreRollBuf && proc.preRoll.buffer === initialFrameBuf),
      'silent ticks must reuse the same two Uint8Array buffers without reallocating',
    );

    // 2. Speech onset flushes the 1-frame pre-roll immediately before the current speech frame.
    const speech = new Float32Array(VOICE_SAMPLES).fill(0.1);
    proc.posted.length = 0;
    proc.transfers.length = 0;
    proc.process([[speech]]);
    assert.equal(proc.posted.length, 2, 'onset must emit pre-roll frame followed by speech frame');
    assert.equal(proc.posted[0].speaking, true);
    assert.equal(proc.posted[1].speaking, true);
    assert.ok(proc.posted[0].frame instanceof ArrayBuffer);
    assert.ok(proc.posted[1].frame instanceof ArrayBuffer);
    assert.equal(proc.posted[0].frame.byteLength, VOICE_SAMPLES);
    assert.equal(proc.posted[1].frame.byteLength, VOICE_SAMPLES);
    assert.deepEqual(proc.transfers[0], [proc.posted[0].frame]);
    assert.deepEqual(proc.transfers[1], [proc.posted[1].frame]);

    const preRollBytes = new Uint8Array(proc.posted[0].frame);
    const speechBytes = new Uint8Array(proc.posted[1].frame);
    assert.equal(
      preRollBytes[0],
      encodeSample(0.01),
      'pre-roll frame must preserve the preceding 40 ms sub-threshold audio',
    );
    assert.equal(
      speechBytes[0],
      encodeSample(0.1),
      'second onset frame must be the current speech',
    );

    // 3. Release holdover streams 7 frames (silentFrames 1..7), fading the last 80 samples of frame 7,
    //    and transitions to speaking:false with frame:null on the 8th silent frame.
    const releaseTail = new Float32Array(VOICE_SAMPLES).fill(0.012); // Below SPEECH_THRESHOLD, audible.
    proc.posted.length = 0;
    proc.transfers.length = 0;
    for (let i = 0; i < 8; i++) {
      proc.process([[releaseTail]]);
    }
    assert.equal(proc.posted.length, 8);
    for (let i = 0; i < 7; i++) {
      assert.equal(proc.posted[i].speaking, true, `release frame ${i + 1} stays speaking`);
      assert.ok(proc.posted[i].frame instanceof ArrayBuffer);
    }

    // Frame 6 (silentFrames === 6) has no fade-out applied yet.
    const penultimateRelease = new Uint8Array(proc.posted[5].frame);
    assert.equal(penultimateRelease[VOICE_SAMPLES - 1], encodeSample(0.012));

    // Frame 7 (silentFrames === RELEASE_FRAMES - 1 === 7) keeps samples 0..239 intact and
    // linearly fades samples 240..319 down to exact silence (0).
    const finalRelease = new Uint8Array(proc.posted[6].frame);
    const fadeStart = VOICE_SAMPLES - 80;
    assert.equal(finalRelease[fadeStart - 1], encodeSample(0.012));
    assert.equal(finalRelease[fadeStart], encodeSample(0.012));
    const midDecoded = Math.abs(decodeSample(finalRelease[fadeStart + 40]));
    const startDecoded = Math.abs(decodeSample(finalRelease[fadeStart]));
    const endDecoded = Math.abs(decodeSample(finalRelease[VOICE_SAMPLES - 1]));
    assert.ok(
      midDecoded > 0 && midDecoded < startDecoded,
      `mid-fade sample (${midDecoded}) should be attenuated below start (${startDecoded})`,
    );
    assert.equal(endDecoded, 0, 'final sample of release frame must fade to exact silence');
    assert.equal(finalRelease[VOICE_SAMPLES - 1], encodeSample(0));

    // 8th silent frame clears speaking state and emits frame: null without transferring a buffer.
    assert.equal(proc.posted[7].speaking, false);
    assert.equal(proc.posted[7].frame, null);
    assert.equal(proc.transfers[7], null);

    // 4. Fresh processor starting directly with speech emits only the current frame (no bogus pre-roll).
    const fresh = new RegisteredCtor();
    fresh.process([[speech]]);
    assert.equal(fresh.posted.length, 1);
    assert.equal(fresh.posted[0].speaking, true);
    assert.equal(new Uint8Array(fresh.posted[0].frame)[0], encodeSample(0.1));
  } finally {
    globalThis.AudioWorkletProcessor = prevProcessor;
    globalThis.registerProcessor = prevRegister;
    globalThis.sampleRate = prevSampleRate;
  }
});

test('createVoice suppresses silent binary frames while transmitting and still updates input level and speaking state', async () => {
  const env = createVoiceTestEnv();
  const sentBinary = [];
  const sentText = [];
  const levels = [];
  const speakingEvents = [];
  const mockSocket = {
    readyState: 1,
    bufferedAmount: 0,
    send(payload) {
      if (typeof payload === 'string') sentText.push(JSON.parse(payload));
      else sentBinary.push(payload);
    },
  };

  try {
    const { createVoice } = await import('../src/voice.js');
    const voice = createVoice(mockSocket, () => {}, {
      onInputLevel: (level) => levels.push(level),
      onSpeaking: (active) => speakingEvents.push(active),
    });

    await voice.toggle();
    const worklet = env.workletNodes.at(-1);
    const frame = new Uint8Array(VOICE_SAMPLES).buffer;
    sentText.length = 0;

    // Silent worklet messages (both frame: null and even a non-null frame with speaking: false)
    // must send zero binary WebSocket frames while still updating the local input meter.
    worklet.port.onmessage({ data: { frame: null, speaking: false, level: 0.12 } });
    worklet.port.onmessage({ data: { frame, speaking: false, level: 0.18 } });
    assert.equal(sentBinary.length, 0, 'silent frames must never be sent over WebSocket');
    assert.deepEqual(levels, [0.12, 0.18]);
    assert.deepEqual(speakingEvents, []);

    // Active speech sends binary frames and emits speaking: true.
    worklet.port.onmessage({ data: { frame, speaking: true, level: 0.65 } });
    assert.equal(sentBinary.length, 1);
    assert.equal(sentBinary[0], frame);
    assert.deepEqual(speakingEvents, [true]);
    assert.ok(sentText.some((msg) => msg.type === 'speaking' && msg.speaking === true));

    // Returning to silence suppresses binary sends while updating level and clearing speaking.
    worklet.port.onmessage({ data: { frame: null, speaking: false, level: 0.04 } });
    assert.equal(sentBinary.length, 1, 'returning to silence must not send binary frames');
    assert.equal(levels.at(-1), 0.04);
    assert.deepEqual(speakingEvents, [true, false]);

    voice.close();
  } finally {
    env.restore();
  }
});

test('createVoice reclaims idle HRTF panners when silent open-mic peers stop transmitting', async () => {
  const env = createVoiceTestEnv({ pannerMode: 'hrtf' });
  try {
    const { createVoice } = await import('../src/voice.js');
    const voice = createVoice(null, () => {});
    const peerFrames = Array.from({ length: 16 }, (_, i) =>
      makeVoiceFrame(`peer-dtx-${String(i).padStart(2, '0')}-0000-0000-000000000000`),
    );
    const peers = new Map(
      peerFrames.map((peer, i) => [
        peer.id,
        { x: (i % 4) * 2 - 3, north: Math.floor(i / 4) * 2, floor: 0 },
      ]),
    );

    // Initial burst: all 16 open-mic peers speak briefly, creating 16 HRTF panners.
    env.ctx.currentTime = 1.0;
    voice.updateSpatial({ x: 0, north: 0, floor: 0, yaw: 0 }, peers);
    for (const peer of peerFrames) {
      voice.receive(peer.buffer);
    }
    assert.equal(voice.activePannerCount, 16);

    // Steady state with client-side DTX: only 2 peers stay active while 14 open-mic peers go silent
    // and send zero frames for 2 seconds (50 ticks at 25 Hz).
    const sourcesBeforeSteadyState = env.createdSources.length;
    for (let tick = 1; tick <= 50; tick++) {
      env.ctx.currentTime = 1.0 + tick * 0.04;
      voice.receive(peerFrames[0].buffer);
      voice.receive(peerFrames[1].buffer);
      voice.updateSpatial({ x: 0, north: 0, floor: 0, yaw: 0 }, peers);
    }

    const steadySources = env.createdSources.length - sourcesBeforeSteadyState;
    assert.equal(
      steadySources,
      100,
      'only 2 active speakers allocate AudioBufferSourceNodes (2 * 50)',
    );
    assert.equal(
      voice.activePannerCount,
      2,
      '14 of 16 idle HRTF panners must be reclaimed within 2 s',
    );

    voice.close();
  } finally {
    env.restore();
  }
});

test('voice-playback processor mu-law lookup table matches decodeSample(byte) * scale across all 256 byte values', async () => {
  const prevProcessor = globalThis.AudioWorkletProcessor;
  const prevRegister = globalThis.registerProcessor;
  const prevSampleRate = globalThis.sampleRate;
  let RegisteredCtor = null;
  globalThis.AudioWorkletProcessor = class {
    constructor() {
      this.port = { onmessage: null };
    }
  };
  globalThis.registerProcessor = (name, ctor) => {
    if (name === 'voice-playback') RegisteredCtor = ctor;
  };
  globalThis.sampleRate = VOICE_RATE;

  try {
    await import(`../src/voice-playback.js?lut=${Date.now()}`);
    assert.ok(RegisteredCtor, 'expected voice-playback processor to register');
    const processor = new RegisteredCtor();

    const scaleByte = 191;
    const scale = scaleByte / 255;

    const frame1 = new Uint8Array(VOICE_HEADER_BYTES + VOICE_SAMPLES);
    frame1[VOICE_ID_BYTES] = scaleByte;
    for (let i = 0; i < 256; i++) {
      frame1[VOICE_HEADER_BYTES + i] = i;
    }
    for (let i = 256; i < VOICE_SAMPLES; i++) {
      frame1[VOICE_HEADER_BYTES + i] = 0xff;
    }

    const frame2 = new Uint8Array(VOICE_HEADER_BYTES + VOICE_SAMPLES);
    frame2[VOICE_ID_BYTES] = scaleByte;
    frame2.fill(0xff, VOICE_HEADER_BYTES);

    // Enqueue 2 frames (640 samples >= 480-sample 60 ms pre-buffer).
    processor.port.onmessage({ data: frame1.buffer });
    processor.port.onmessage({ data: frame2.buffer });

    const out = new Float32Array(256);
    assert.equal(processor.process([], [[out]]), true);

    for (let byte = 0; byte < 256; byte++) {
      const expected = Math.fround(decodeSample(byte) * scale);
      assert.ok(
        Math.abs(out[byte] - expected) <= 1e-6,
        `byte ${byte}: expected ${expected}, got ${out[byte]}`,
      );
    }
  } finally {
    globalThis.AudioWorkletProcessor = prevProcessor;
    globalThis.registerProcessor = prevRegister;
    globalThis.sampleRate = prevSampleRate;
  }
});

test('voice-playback processor enforces 60 ms pre-buffer, drops packets beyond 120 ms cap, outputs silence on underrun, and resamples cleanly at 44.1 kHz and 48 kHz', async () => {
  const prevProcessor = globalThis.AudioWorkletProcessor;
  const prevRegister = globalThis.registerProcessor;
  const prevSampleRate = globalThis.sampleRate;
  let RegisteredCtor = null;
  globalThis.AudioWorkletProcessor = class {
    constructor() {
      this.port = { onmessage: null };
    }
  };
  globalThis.registerProcessor = (name, ctor) => {
    if (name === 'voice-playback') RegisteredCtor = ctor;
  };

  function makeTonePacket(phaseStart, scaleByte = 255) {
    const bytes = new Uint8Array(VOICE_HEADER_BYTES + VOICE_SAMPLES);
    bytes[VOICE_ID_BYTES] = scaleByte;
    for (let i = 0; i < VOICE_SAMPLES; i++) {
      const sample = 0.5 * Math.sin((2 * Math.PI * 400 * (phaseStart + i)) / VOICE_RATE);
      bytes[VOICE_HEADER_BYTES + i] = encodeSample(sample);
    }
    return bytes.buffer;
  }

  try {
    await import(`../src/voice-playback.js?jitter=${Date.now()}`);
    assert.ok(RegisteredCtor, 'expected voice-playback processor to register');

    for (const rate of [44_100, 48_000]) {
      globalThis.sampleRate = rate;
      const processor = new RegisteredCtor();

      // 1 packet = 320 samples (40 ms) < 480 samples (60 ms pre-buffer) -> silence.
      processor.port.onmessage({ data: makeTonePacket(0) });
      assert.equal(processor.buffered, 320);
      const preOut = new Float32Array(128);
      assert.equal(processor.process([], [[preOut]]), true);
      assert.equal(
        preOut.every((s) => s === 0),
        true,
        `expected silence during 60 ms pre-buffer at ${rate} Hz`,
      );
      assert.equal(processor.buffered, 320, 'pre-buffer must not consume samples before 60 ms');

      // 2nd and 3rd packets bring queue to 960 samples (120 ms cap); 4th packet is dropped.
      processor.port.onmessage({ data: makeTonePacket(320) });
      processor.port.onmessage({ data: makeTonePacket(640) });
      assert.equal(processor.buffered, 960);
      processor.port.onmessage({ data: makeTonePacket(960) });
      assert.equal(
        processor.buffered,
        960,
        `4th packet exceeding 120 ms cap must be dropped at ${rate} Hz`,
      );

      // Drain all 960 samples (120 ms) plus extra quanta into underrun.
      const totalQuanta = Math.ceil((0.16 * rate) / 128);
      const rendered = [];
      let nonZeroCount = 0;
      for (let q = 0; q < totalQuanta; q++) {
        const chunk = new Float32Array(128);
        assert.equal(processor.process([], [[chunk]]), true);
        for (let i = 0; i < chunk.length; i++) {
          assert.equal(Number.isFinite(chunk[i]), true);
          assert.ok(Math.abs(chunk[i]) <= 1, 'resampled output must stay within [-1, 1]');
          if (Math.abs(chunk[i]) > 1e-4) nonZeroCount++;
          rendered.push(chunk[i]);
        }
      }
      const expectedSamples = Math.round(0.12 * rate);
      assert.ok(
        nonZeroCount > expectedSamples * 0.7,
        `expected audible resampled audio (~${expectedSamples} samples) at ${rate} Hz, got ${nonZeroCount}`,
      );

      // Tail after underrun must be pure silence and re-arm the 60 ms pre-buffer.
      const tail = rendered.slice(-128);
      assert.equal(
        tail.every((s) => s === 0),
        true,
        `expected silence after underrun at ${rate} Hz`,
      );
      assert.equal(processor.playing, false);
      assert.equal(processor.buffered, 0);

      // New talkspurt after underrun waits for 60 ms pre-buffer again.
      processor.port.onmessage({ data: makeTonePacket(0) });
      const postUnderrun = new Float32Array(128);
      processor.process([], [[postUnderrun]]);
      assert.equal(
        postUnderrun.every((s) => s === 0),
        true,
        `expected pre-buffer silence on new talkspurt at ${rate} Hz`,
      );

      // Stop signal (null) terminates the processor cleanly.
      processor.port.onmessage({ data: null });
      assert.equal(processor.process([], [[new Float32Array(128)]]), false);
    }
  } finally {
    globalThis.AudioWorkletProcessor = prevProcessor;
    globalThis.registerProcessor = prevRegister;
    globalThis.sampleRate = prevSampleRate;
  }
});

test('createVoice streams peer voice through persistent AudioWorkletNodes with zero per-packet Web Audio allocations and byte-level peer ID caching', async () => {
  const env = createVoiceTestEnv({ pannerMode: 'hrtf' });
  const origDecode = TextDecoder.prototype.decode;
  let decodeCalls = 0;
  TextDecoder.prototype.decode = function (...args) {
    decodeCalls++;
    return origDecode.apply(this, args);
  };

  try {
    const { createVoice } = await import('../src/voice.js');
    const voice = createVoice(null, () => {});
    // Let the non-blocking playback worklet module load resolve.
    await Promise.resolve();
    await Promise.resolve();

    assert.ok(
      env.addModuleCalls.includes('mock-voice-playback.js'),
      'expected playback worklet module to load once per AudioContext',
    );

    const peerIds = [
      '00000000-0000-4000-8000-000000000101',
      '00000000-0000-4000-8000-000000000102',
      '00000000-0000-4000-8000-000000000103',
      '00000000-0000-4000-8000-000000000104',
    ];
    const peers = new Map(peerIds.map((id, i) => [id, { x: i * 2, north: 3, floor: 0 }]));
    voice.updateSpatial({ x: 0, north: 0, floor: 0, yaw: 0 }, peers);

    // Send 25 packets per peer (100 packets total).
    for (let tick = 0; tick < 25; tick++) {
      env.ctx.currentTime = 1.0 + tick * 0.04;
      for (const id of peerIds) {
        const frame = makeVoiceFrame(id);
        voice.receive(frame.buffer);
      }
    }

    const playbackNodes = env.workletNodes.filter((n) => n.name === 'voice-playback');
    assert.equal(playbackNodes.length, 4, 'at most one persistent AudioWorkletNode per peer');
    assert.equal(env.createdBuffers.length, 0, 'zero AudioBuffer allocations in worklet mode');
    assert.equal(
      env.createdBufferSources.length,
      0,
      'zero AudioBufferSourceNode allocations in worklet mode',
    );
    assert.equal(
      decodeCalls,
      4,
      'TextDecoder.decode must be called only once per unseen peer (0 steady-state calls)',
    );

    // Verify AudioWorkletNode -> per-peer GainNode -> HRTF PannerNode -> voiceGain chain and ArrayBuffer transfer.
    const voiceGain = env.createdGains[0];
    for (const node of playbackNodes) {
      assert.equal(node.postedMessages.length, 25);
      for (const msg of node.postedMessages) {
        assert.ok(msg.data instanceof ArrayBuffer);
        assert.deepEqual(msg.transfer, [msg.data]);
      }
      const [peerGain] = [...node.connections];
      assert.equal(peerGain.kind, 'GainNode');
      const [panner] = [...peerGain.connections];
      assert.equal(panner.kind, 'PannerNode');
      assert.ok(panner.connections.has(voiceGain));
    }

    // Forgetting a peer evicts its cached ID so a later packet decodes once again.
    voice.forget(peerIds[0]);
    voice.receive(makeVoiceFrame(peerIds[0]).buffer);
    assert.equal(decodeCalls, 5);

    voice.close();
  } finally {
    TextDecoder.prototype.decode = origDecode;
    env.restore();
  }
});

test('createVoice disconnects and closes playback AudioWorkletNodes across all lifecycle cleanup paths', async () => {
  const env = createVoiceTestEnv({ pannerMode: 'hrtf' });
  try {
    const { createVoice } = await import('../src/voice.js');
    const voice = createVoice(null, () => {});
    await Promise.resolve();
    await Promise.resolve();

    const peerA = '00000000-0000-4000-8000-000000000201';
    const peerB = '00000000-0000-4000-8000-000000000202';
    const peers = new Map([
      [peerA, { x: 2, north: 1, floor: 0 }],
      [peerB, { x: -2, north: 1, floor: 0 }],
    ]);
    env.ctx.currentTime = 1.0;
    voice.updateSpatial({ x: 0, north: 0, floor: 0, yaw: 0 }, peers);

    const latestPlaybackNode = () =>
      env.workletNodes.filter((n) => n.name === 'voice-playback').at(-1);

    // 1. setPeerMuted
    voice.receive(makeVoiceFrame(peerA).buffer);
    const nodeMute = latestPlaybackNode();
    voice.setPeerMuted(peerA, true);
    assert.equal(nodeMute.disconnected, true);
    assert.equal(nodeMute.portClosed, true);
    assert.equal(nodeMute.postedMessages.at(-1).data, null);
    voice.setPeerMuted(peerA, false);

    // 2. setPeerBlocked
    voice.receive(makeVoiceFrame(peerA).buffer);
    const nodeBlock = latestPlaybackNode();
    voice.setPeerBlocked(peerA, true);
    assert.equal(nodeBlock.disconnected, true);
    assert.equal(nodeBlock.portClosed, true);
    voice.setPeerBlocked(peerA, false);

    // 3. setBlockedPeers
    voice.receive(makeVoiceFrame(peerA).buffer);
    const nodeBlockedList = latestPlaybackNode();
    voice.setBlockedPeers([peerA]);
    assert.equal(nodeBlockedList.disconnected, true);
    assert.equal(nodeBlockedList.portClosed, true);
    voice.setBlockedPeers([]);

    // 4. setQuietMode
    voice.receive(makeVoiceFrame(peerA).buffer);
    const nodeQuiet = latestPlaybackNode();
    voice.setQuietMode(true);
    assert.equal(nodeQuiet.disconnected, true);
    assert.equal(nodeQuiet.portClosed, true);
    voice.setQuietMode(false);

    // 5. forget
    voice.receive(makeVoiceFrame(peerA).buffer);
    const nodeForget = latestPlaybackNode();
    voice.forget(peerA);
    assert.equal(nodeForget.disconnected, true);
    assert.equal(nodeForget.portClosed, true);

    // 6. updateSpatial idle timeout (IDLE_PANNER_GRACE_SECONDS = 1.5 s)
    env.ctx.currentTime = 10.0;
    voice.receive(makeVoiceFrame(peerA).buffer);
    const nodeIdle = latestPlaybackNode();
    env.ctx.currentTime = 11.0;
    voice.updateSpatial({ x: 0, north: 0, floor: 0, yaw: 0 }, peers);
    assert.equal(nodeIdle.disconnected, false);
    env.ctx.currentTime = 12.0;
    voice.updateSpatial({ x: 0, north: 0, floor: 0, yaw: 0 }, peers);
    assert.equal(nodeIdle.disconnected, true);
    assert.equal(nodeIdle.portClosed, true);

    // 7. disconnect
    voice.receive(makeVoiceFrame(peerA).buffer);
    const nodeDisconnect = latestPlaybackNode();
    voice.disconnect();
    assert.equal(nodeDisconnect.disconnected, true);
    assert.equal(nodeDisconnect.portClosed, true);

    // 8. rebind
    voice.receive(makeVoiceFrame(peerA).buffer);
    const nodeRebind = latestPlaybackNode();
    voice.rebind(null);
    assert.equal(nodeRebind.disconnected, true);
    assert.equal(nodeRebind.portClosed, true);

    // 9. close
    voice.receive(makeVoiceFrame(peerB).buffer);
    const nodeClose = latestPlaybackNode();
    voice.close();
    assert.equal(nodeClose.disconnected, true);
    assert.equal(nodeClose.portClosed, true);
  } finally {
    env.restore();
  }
});

test('createVoice falls back to AudioBufferSourceNode when audioWorklet is missing, AudioWorkletNode is missing, or addModule fails', async () => {
  const peerId = '00000000-0000-4000-8000-000000000301';
  const { createVoice } = await import('../src/voice.js');

  // 1. Missing context.audioWorklet
  const noWorkletEnv = createVoiceTestEnv({ supportAudioWorklet: false });
  try {
    const voice = createVoice(null, () => {});
    await Promise.resolve();
    voice.receive(makeVoiceFrame(peerId).buffer);
    assert.equal(noWorkletEnv.workletNodes.length, 0);
    assert.equal(noWorkletEnv.createdBufferSources.length, 1);
    voice.close();
  } finally {
    noWorkletEnv.restore();
  }

  // 2. Missing global AudioWorkletNode
  const noNodeEnv = createVoiceTestEnv({ supportAudioWorkletNode: false });
  try {
    const voice = createVoice(null, () => {});
    await Promise.resolve();
    voice.receive(makeVoiceFrame(peerId).buffer);
    assert.equal(noNodeEnv.workletNodes.length, 0);
    assert.equal(noNodeEnv.createdBufferSources.length, 1);
    voice.close();
  } finally {
    noNodeEnv.restore();
  }

  // 3. addModule rejects for playback worklet
  const failModuleEnv = createVoiceTestEnv();
  try {
    failModuleEnv.setAddModuleHook(async (url) => {
      if (url === 'mock-voice-playback.js') {
        throw new Error('worklet load failed');
      }
    });
    const voice = createVoice(null, () => {});
    await Promise.resolve();
    await Promise.resolve();
    voice.receive(makeVoiceFrame(peerId).buffer);
    assert.equal(failModuleEnv.workletNodes.length, 0);
    assert.equal(failModuleEnv.createdBufferSources.length, 1);
    voice.close();
  } finally {
    failModuleEnv.restore();
  }
});

test('setGhostMode suppresses inbound and outbound voice without stopping capture and resumes on release', async () => {
  const peerId = '00000000-0000-4000-8000-000000000399';
  const { createVoice } = await import('../src/voice.js');
  const env = createVoiceTestEnv();
  const sentPackets = [];
  const inputLevels = [];
  const micStates = [];
  const speakingChanges = [];
  const socket = {
    readyState: 1,
    bufferedAmount: 0,
    send(payload) {
      sentPackets.push(payload);
    },
  };
  const prevWebSocket = globalThis.WebSocket;
  globalThis.WebSocket = { OPEN: 1 };
  try {
    const voice = createVoice(socket, (state) => micStates.push(state), {
      onInputLevel: (level) => inputLevels.push(level),
      onSpeaking: (speaking) => speakingChanges.push(speaking),
    });
    await Promise.resolve();
    await voice.toggle();
    assert.equal(micStates.at(-1), 'on');
    const track = env.createdTracks.at(-1);
    const captureWorklet = env.workletNodes.find((n) => n.name === 'voice-capture');
    assert.ok(captureWorklet, 'expected voice-capture worklet node');
    assert.equal(track.readyState, 'live');

    // Outbound and inbound work normally before ghost mode.
    const outboundFrame = new Uint8Array([1, 2, 3, 4]);
    sentPackets.length = 0;
    captureWorklet.port.onmessage({ data: { frame: outboundFrame, speaking: true, level: 0.7 } });
    assert.equal(sentPackets.includes(outboundFrame), true);
    assert.equal(speakingChanges.at(-1), true);

    voice.receive(makeVoiceFrame(peerId).buffer);
    const playbackWorklet = env.workletNodes.find((n) => n.name === 'voice-playback');
    assert.ok(playbackWorklet, 'expected voice-playback worklet node');
    assert.equal(playbackWorklet.postedMessages.length, 1);

    // Activating ghost mode keeps capture live, clears speaking/input level, and drops inbound & outbound audio.
    sentPackets.length = 0;
    inputLevels.length = 0;
    assert.equal(voice.setGhostMode(true), true);
    assert.equal(track.readyState, 'live', 'ghost mode must not stop mic capture track');
    assert.equal(micStates.at(-1), 'on', 'ghost mode must not turn mic off');
    assert.equal(inputLevels.at(-1), 0);
    assert.equal(speakingChanges.at(-1), false);

    captureWorklet.port.onmessage({ data: { frame: outboundFrame, speaking: true, level: 0.8 } });
    assert.equal(sentPackets.includes(outboundFrame), false);
    assert.equal(inputLevels.at(-1), 0);

    const postedBeforeGhostReceive = playbackWorklet.postedMessages.length;
    voice.receive(makeVoiceFrame(peerId).buffer);
    assert.equal(playbackWorklet.postedMessages.length, postedBeforeGhostReceive);

    // Releasing ghost mode resumes inbound and outbound without reopening getUserMedia.
    const gumCountBeforeRelease = env.gumConstraints.length;
    assert.equal(voice.setGhostMode(false), false);
    assert.equal(env.gumConstraints.length, gumCountBeforeRelease);

    sentPackets.length = 0;
    captureWorklet.port.onmessage({ data: { frame: outboundFrame, speaking: true, level: 0.65 } });
    assert.equal(sentPackets.includes(outboundFrame), true);

    voice.receive(makeVoiceFrame(peerId).buffer);
    const activePlaybackWorklets = env.workletNodes.filter((n) => n.name === 'voice-playback');
    assert.equal(activePlaybackWorklets.at(-1).postedMessages.length >= 1, true);

    // When persistent quietMode is on, releasing ghostMode keeps quietMode suppression active.
    voice.setQuietMode(true);
    voice.setGhostMode(true);
    voice.setGhostMode(false);
    const playbackCountInQuiet = env.workletNodes.filter((n) => n.name === 'voice-playback').length;
    voice.receive(makeVoiceFrame(peerId).buffer);
    assert.equal(
      env.workletNodes.filter((n) => n.name === 'voice-playback').length,
      playbackCountInQuiet,
    );

    voice.close();
  } finally {
    globalThis.WebSocket = prevWebSocket;
    env.restore();
  }
});

test('Push-to-Mute mode pauses transmission while held without stopping capture, never opens capture when off, and suppresses muted-speech toasts', async () => {
  const env = createVoiceTestEnv();
  const prevWebSocket = globalThis.WebSocket;
  globalThis.WebSocket = { OPEN: 1 };
  try {
    const { createVoice } = await import('../src/voice.js');
    const sentPackets = [];
    const micStates = [];
    const mutedSpeechEvents = [];
    const connection = {
      readyState: 1,
      bufferedAmount: 0,
      send(payload) {
        sentPackets.push(payload);
      },
    };
    const voice = createVoice(connection, (state) => micStates.push(state), {
      onMutedSpeech: (info) => mutedSpeechEvents.push(info),
    });

    assert.equal(voice.setMode('ptm'), 'ptm');

    // Pressing hold key while mic is off must NOT open capture
    voice.setPushToMute(true);
    assert.equal(env.gumConstraints.length, 0, 'PTM hold while off must not call getUserMedia');
    assert.equal(voice.transmitting, false);
    voice.setPushToMute(false);

    // Open mic in ptm mode -> starts transmitting
    await voice.toggle();
    assert.equal(micStates.at(-1), 'on');
    assert.equal(voice.transmitting, true);
    const track = env.createdTracks.at(-1);
    const captureWorklet = env.workletNodes.find((n) => n.name === 'voice-capture');
    assert.ok(captureWorklet, 'expected voice-capture worklet node');
    assert.equal(track.readyState, 'live');

    // Hold PTM key -> pauses transmission, emits hold-muted, keeps capture track live
    sentPackets.length = 0;
    voice.setPushToMute(true);
    assert.equal(voice.transmitting, false);
    assert.equal(micStates.at(-1), 'hold-muted');
    assert.equal(track.readyState, 'live');
    assert.ok(
      sentPackets.includes(JSON.stringify({ type: 'mic', enabled: false })),
      'expected mic:false signal on hold-mute',
    );

    // Speech frames while hold-muted must NOT be sent and must NOT trigger muted-speech toast
    const outboundFrame = new Uint8Array([9, 8, 7, 6]);
    sentPackets.length = 0;
    for (let i = 0; i < 30; i++) {
      captureWorklet.port.onmessage({ data: { frame: outboundFrame, speaking: true, level: 0.9 } });
    }
    assert.equal(sentPackets.includes(outboundFrame), false);
    assert.equal(mutedSpeechEvents.length, 0);

    // Release PTM key -> resumes transmission without reopening getUserMedia
    const gumCountBeforeRelease = env.gumConstraints.length;
    sentPackets.length = 0;
    voice.setPushToMute(false);
    assert.equal(env.gumConstraints.length, gumCountBeforeRelease);
    assert.equal(voice.transmitting, true);
    assert.equal(micStates.at(-1), 'on');
    assert.ok(
      sentPackets.includes(JSON.stringify({ type: 'mic', enabled: true })),
      'expected mic:true signal on release',
    );

    // Switching mode while holding PTM clears hold-mute so mic never sticks muted
    voice.setPushToMute(true);
    assert.equal(micStates.at(-1), 'hold-muted');
    assert.equal(voice.setMode('ptt'), 'ptt');
    assert.equal(micStates.at(-1), 'standby');

    // Switching from ptt standby to ptm resumes transmitting cleanly
    assert.equal(voice.setMode('ptm'), 'ptm');
    assert.equal(voice.transmitting, true);
    assert.equal(micStates.at(-1), 'on');

    voice.close();
  } finally {
    globalThis.WebSocket = prevWebSocket;
    env.restore();
  }
});
