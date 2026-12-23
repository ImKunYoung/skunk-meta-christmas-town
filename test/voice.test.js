import assert from 'node:assert/strict';
import { register } from 'node:module';
import { test } from 'node:test';
import { VOICE_HEADER_BYTES, VOICE_ID_BYTES, VOICE_RATE, VOICE_SAMPLES } from '../shared/voice.js';
import { setLocale, t } from '../src/i18n.js';

register(
  `data:text/javascript,${encodeURIComponent(
    `export async function load(url, context, nextLoad) {
      if (url.includes('?worker&url')) {
        return { format: 'module', shortCircuit: true, source: 'export default "mock-voice-capture.js";' };
      }
      return nextLoad(url, context);
    }`,
  )}`,
);

function createVoiceTestEnv({ supportSetSinkId = true, failSinkIds = new Set() } = {}) {
  const sinkCalls = [];
  const gumConstraints = [];
  const createdTracks = [];
  const createdGains = [];
  const createdDelays = [];
  const createdBufferSources = [];
  const workletNodes = [];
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

  class MockAudioContext {
    constructor() {
      this.state = 'running';
      this.currentTime = 0;
      this.destination = { kind: 'AudioDestinationNode' };
      this.closed = false;
      this.audioWorklet = {
        addModule: async () => {},
      };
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
    createMediaStreamSource(stream) {
      const node = new MockNode('MediaStreamAudioSourceNode');
      node.stream = stream;
      return node;
    }
    createBuffer(_channels, length, sampleRate) {
      const channelData = new Float32Array(length);
      return {
        length,
        sampleRate,
        getChannelData: () => channelData,
      };
    }
    createBufferSource() {
      const node = new MockNode('AudioBufferSourceNode');
      node.buffer = null;
      node.startedAt = null;
      node.start = (at) => {
        node.startedAt = at;
      };
      createdBufferSources.push(node);
      return node;
    }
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
    constructor(_ctx, name) {
      super(`AudioWorkletNode:${name}`);
      this.portClosed = false;
      this.port = {
        onmessage: null,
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

  globalThis.AudioContext = MockAudioContext;
  globalThis.AudioWorkletNode = MockAudioWorkletNode;
  globalThis.WebSocket = { OPEN: 1 };
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: {
      mediaDevices: {
        enumerateDevices: async () => mockDevices,
        getUserMedia: async (constraints) => {
          gumConstraints.push(structuredClone(constraints));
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
    createdBufferSources,
    workletNodes,
    setDevices(next) {
      mockDevices = next;
    },
    setGetUserMediaError(error) {
      getUserMediaError = error;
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

    // Silent frame -> level === 0, speaking === false.
    const silence = new Float32Array(VOICE_SAMPLES);
    proc.process([[silence]]);
    assert.equal(proc.posted.length, 1);
    assert.equal(proc.posted[0].level, 0);
    assert.equal(proc.posted[0].speaking, false);

    // Speech frame (0.0625 amplitude -> rms 0.0625 -> perceptual level sqrt(0.0625 / 0.25) = 0.5).
    const speech = new Float32Array(VOICE_SAMPLES).fill(0.0625);
    proc.process([[speech]]);
    assert.equal(proc.posted.length, 2);
    assert.ok(Math.abs(proc.posted[1].level - 0.5) < 1e-6);
    assert.equal(proc.posted[1].speaking, true);

    // Loud frame (0.9 amplitude -> clamped to 1.0).
    const loud = new Float32Array(VOICE_SAMPLES).fill(0.9);
    proc.process([[loud]]);
    assert.equal(proc.posted[2].level, 1);
    assert.equal(proc.posted[2].speaking, true);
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

function makeVoiceFrame(peerId, attenuation = 255) {
  const frame = new Uint8Array(VOICE_HEADER_BYTES + VOICE_SAMPLES);
  const encodedId = new TextEncoder().encode(peerId);
  assert.equal(encodedId.length, VOICE_ID_BYTES, `peerId must be ${VOICE_ID_BYTES} ASCII bytes`);
  frame.set(encodedId, 0);
  frame[VOICE_ID_BYTES] = attenuation;
  frame.fill(0x80, VOICE_HEADER_BYTES);
  return frame.buffer;
}

test('createVoice per-peer volume defaults to 1, clamps to [0, 2], and routes each peer through an independent GainNode into voiceGain', async () => {
  const env = createVoiceTestEnv();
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

    // Receiving frames creates one lazy GainNode per peer connected into shared voiceGain.
    voice.receive(makeVoiceFrame(peerA));
    voice.receive(makeVoiceFrame(peerB));
    assert.equal(env.createdBufferSources.length, 2);
    assert.equal(env.createdGains.length, 3);

    const [sourceA, sourceB] = env.createdBufferSources;
    const [peerGainA] = [...sourceA.connections];
    const [peerGainB] = [...sourceB.connections];
    assert.notEqual(peerGainA, sharedVoiceGain);
    assert.notEqual(peerGainB, sharedVoiceGain);
    assert.notEqual(peerGainA, peerGainB);
    assert.ok(peerGainA.connections.has(sharedVoiceGain));
    assert.ok(peerGainB.connections.has(sharedVoiceGain));
    assert.equal(peerGainA.gain.value, 0.65);
    assert.equal(peerGainB.gain.value, 1.45);

    // Subsequent frames reuse the existing per-peer GainNode and setPeerVolume updates it live.
    voice.setPeerVolume(peerA, 1.8);
    assert.equal(peerGainA.gain.value, 1.8);
    assert.equal(peerGainB.gain.value, 1.45);
    voice.receive(makeVoiceFrame(peerA));
    assert.equal(env.createdGains.length, 3);
    assert.ok(env.createdBufferSources[2].connections.has(peerGainA));

    voice.close();
  } finally {
    env.restore();
  }
});

test('createVoice mute and block drop frames while preserving saved peer volume, and forget/close disconnect and clear peer gain nodes', async () => {
  const env = createVoiceTestEnv();
  const peerA = '00000000-0000-4000-8000-000000000003';
  const peerB = '00000000-0000-4000-8000-000000000004';
  try {
    const { createVoice } = await import('../src/voice.js');
    const voice = createVoice(null, () => {});

    voice.setPeerVolume(peerA, 1.35);
    voice.setPeerVolume(peerB, 0.55);

    // Muted peer frames are dropped, but saved peer volume survives mute/unmute.
    voice.setPeerMuted(peerA, true);
    voice.receive(makeVoiceFrame(peerA));
    assert.equal(env.createdBufferSources.length, 0);
    assert.equal(voice.getPeerVolume(peerA), 1.35);

    voice.setPeerMuted(peerA, false);
    voice.receive(makeVoiceFrame(peerA));
    assert.equal(env.createdBufferSources.length, 1);
    const [peerGainA] = [...env.createdBufferSources[0].connections];
    assert.equal(peerGainA.gain.value, 1.35);

    // Blocked peer frames are dropped even with a custom peer volume.
    voice.setPeerBlocked(peerB, true);
    voice.receive(makeVoiceFrame(peerB));
    assert.equal(env.createdBufferSources.length, 1);

    voice.setPeerBlocked(peerB, false);
    voice.receive(makeVoiceFrame(peerB));
    assert.equal(env.createdBufferSources.length, 2);
    const [peerGainB] = [...env.createdBufferSources[1].connections];
    assert.equal(peerGainB.gain.value, 0.55);

    // forget(peerA) disconnects and removes peerA's gain state without affecting peerB.
    voice.forget(peerA);
    assert.equal(peerGainA.disconnected, true);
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
