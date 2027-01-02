import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import * as THREE from 'three';
import { createServer } from 'vite';
import district from '../shared/district.json' with { type: 'json' };
import { canStand, floorAt, npcs as navNpcs, regionAt, speakers } from '../shared/navigation.js';
import { isEnclosedLocation } from '../shared/navigation-shared.js';
import { createSoaringAlebrijes } from '../src/alebrijes.js';
import {
  ALEBRIJE_FLYBY_MAX_DIST,
  ALEBRIJE_FLYBY_MAX_HORIZ_DIST,
  ALEBRIJE_SCAN_CADENCE_SEC,
  ALEBRIJE_VOICE_PALETTES,
  AMBIENT_BED_GAIN,
  alebrijeFlybyAttenuation,
  createCocoAudio,
  createSpeakerEvalState,
  DEFAULT_ALEBRIJE_VOICE,
  DERIVED_SPEAKER_MIN_PRESENCE,
  ENSEMBLE_DUCK_ATTACK_SEC,
  ENSEMBLE_DUCK_MIN_GAIN,
  ENSEMBLE_DUCK_RELEASE_SEC,
  evaluateSpeakersInto,
  mergeDistrictSpeakers,
  NPC_AUDIO_MAX_DIST,
  NPC_AUDIO_REF_DIST,
  NPC_ENSEMBLE_AUDIO_MAX_DIST,
  NPC_ENSEMBLE_AUDIO_REF_DIST,
  NPC_ENSEMBLE_BEAT_INTERVAL_SEC,
  NPC_ENSEMBLE_MAX_FLOOR_DELTA,
  npcAttenuation,
  resolveDistrictAmbientTheme,
  resolveEventTheme,
  resolveLandmarkTheme,
  speakerAttenuation,
  THEME_KEYS,
  VOICE_DUCK_ATTACK_SEC,
  VOICE_DUCK_GAIN,
  VOICE_DUCK_RELEASE_SEC,
} from '../src/audio.js';
import { playFeedbackAudio, resolveStreetEventFeedback } from '../src/spot-feedback.js';
import { countOverlaysByKind, worldCounts } from './helpers/world-manifest.js';

function evalSpeakers(listener, speakerList) {
  const res = evaluateSpeakersInto(listener, speakerList, createSpeakerEvalState());
  const top2 = [];
  if (res.topIdx0 >= 0) top2.push([THEME_KEYS[res.topIdx0], res.topWeight0]);
  if (res.topIdx1 >= 0) top2.push([THEME_KEYS[res.topIdx1], res.topWeight1]);
  const themePanSum = {};
  for (let i = 0; i < THEME_KEYS.length; i++) {
    if (res.weights[i] > 0) {
      themePanSum[THEME_KEYS[i]] = res.panSums[i];
    }
  }
  return {
    top2,
    totalW: res.totalW,
    presence: res.presence,
    themePanSum,
    activeSpeaker: res.activeSpeaker,
    activeTheme: res.activeTheme,
  };
}

test('all spatial speakers use very narrow radii on standable locations', () => {
  assert.ok(speakers.length >= 30, `expected 30+ speakers, got ${speakers.length}`);
  for (const spk of speakers) {
    assert.ok(spk.radius <= 8.0, `${spk.id} radius ${spk.radius}m should be <= 8.0m`);
    assert.ok(spk.refDist <= 1.8, `${spk.id} refDist ${spk.refDist}m should be <= 1.8m`);
    assert.ok(spk.refDist < spk.radius, `${spk.id} refDist must be smaller than radius`);
    const fl = floorAt(spk.x, spk.north, spk.floor);
    assert.ok(
      fl !== undefined && Math.abs(fl - spk.floor) < 0.25 && canStand(spk.x, spk.north, fl),
      `${spk.id} at (${spk.x}, ${spk.north}, ${spk.floor}) should sit on a standable spot`,
    );
  }
});

test('speaker attenuation drops steeply and hits exact silence outside the narrow radius', () => {
  assert.equal(speakerAttenuation(0, 7.0, 1.5), 1);
  assert.equal(speakerAttenuation(1.5, 7.0, 1.5), 1);
  const mid = speakerAttenuation(4.25, 7.0, 1.5);
  assert.ok(mid > 0 && mid < 0.25, `expected steep midpoint rolloff (<0.25), got ${mid}`);
  assert.equal(speakerAttenuation(7.0, 7.0, 1.5), 0);
  assert.equal(speakerAttenuation(12.0, 7.0, 1.5), 0);
});

test('evaluateSpeakersInto plays right next to a speaker and goes completely silent once outside range', () => {
  const bridge = speakers.find((s) => s.id === 'spk-bridge-south');
  assert.ok(bridge, 'expected spk-bridge-south');

  const atSpeaker = evalSpeakers(
    {
      x: bridge.x,
      north: bridge.north,
      floor: bridge.floor,
      yaw: 0,
    },
    speakers,
  );
  assert.equal(atSpeaker.activeTheme, bridge.theme);
  assert.equal(atSpeaker.activeSpeaker, bridge.name);
  assert.ok(
    atSpeaker.presence >= 0.95,
    `expected strong presence at speaker, got ${atSpeaker.presence}`,
  );

  // Walking just past the narrow radius along Marigold Bridge must be completely silent (no global echo)
  const justOutside = evalSpeakers(
    {
      x: bridge.x,
      north: bridge.north + bridge.radius + 0.5,
      floor: bridge.floor,
      yaw: 0,
    },
    speakers,
  );
  assert.equal(justOutside.presence, 0);
  assert.equal(justOutside.totalW, 0);
  assert.deepEqual(justOutside.top2, []);
  assert.equal(justOutside.activeSpeaker, '');
  assert.equal(justOutside.activeTheme, '');

  // Different vertical terrace above/below must not bleed through
  const differentFloor = evalSpeakers(
    {
      x: bridge.x,
      north: bridge.north,
      floor: bridge.floor + 4.0,
      yaw: 0,
    },
    speakers,
  );
  assert.equal(differentFloor.presence, 0);
});

test('NPC proximity music range is tightly localized within 4.5 metres', () => {
  assert.ok(
    NPC_AUDIO_MAX_DIST <= 4.5,
    `expected NPC_AUDIO_MAX_DIST <= 4.5m, got ${NPC_AUDIO_MAX_DIST}`,
  );
  assert.equal(npcAttenuation(0), 1);
  assert.equal(npcAttenuation(NPC_AUDIO_REF_DIST), 1);
  const near = npcAttenuation(2.5);
  assert.ok(near > 0 && near < 0.35, `expected fast rolloff at 2.5m, got ${near}`);
  assert.equal(npcAttenuation(NPC_AUDIO_MAX_DIST), 0);
  assert.equal(npcAttenuation(8.0), 0);
});

test('audio engine initializes without forcing a theme active before approaching a speaker', () => {
  const audio = createCocoAudio();
  assert.equal(audio.activeSpeaker, '');
  assert.equal(audio.activeTheme, '');
  assert.equal(audio.speakerCount, speakers.length);
  assert.equal(audio.musicVolume, 1);
});

function createMockAudioEnv({ initialState = 'running', resumeMode = 'resolve' } = {}) {
  const instances = [];
  const gainNodes = [];
  const nodes = [];
  const panners = [];
  const scheduled = [];
  const pannerUsageEvents = [];
  const activeSourcesByPanner = new Map();

  function makeParam(initial = 0, onSet = null) {
    let val = initial;
    const targets = [];
    const events = [];
    return {
      targets,
      events,
      get value() {
        return val;
      },
      set value(v) {
        val = v;
        events.push({ method: 'set', value: v });
        if (onSet) onSet(v);
      },
      setValueAtTime(v, t) {
        val = v;
        events.push({ method: 'setValueAtTime', value: v, time: t });
        if (onSet) onSet(v);
      },
      linearRampToValueAtTime(v, t) {
        val = v;
        events.push({ method: 'linearRampToValueAtTime', value: v, time: t });
      },
      exponentialRampToValueAtTime(v, t) {
        val = v;
        events.push({ method: 'exponentialRampToValueAtTime', value: v, time: t });
      },
      setTargetAtTime(target, time, constant) {
        targets.push({ target, time, constant });
        val = target;
        events.push({ method: 'setTargetAtTime', value: target, time, timeConstant: constant });
      },
    };
  }

  class MockNode {
    constructor(kind, props = {}) {
      this.kind = kind;
      this.connections = new Set();
      this.disconnectCalls = 0;
      Object.assign(this, props);
      nodes.push(this);
    }
    connect(dest) {
      this.connections.add(dest);
      return dest;
    }
    disconnect() {
      this.disconnectCalls += 1;
      this.connections.clear();
    }
  }

  let ctxInstance = null;

  class MockAudioContext {
    constructor() {
      this.currentTime = 0;
      this.sampleRate = 48000;
      this.state = initialState;
      this.destination = { kind: 'AudioDestinationNode' };
      this.suspendCalls = 0;
      this.resumeCalls = 0;
      this.oscillatorStarts = 0;
      this._listeners = new Map();
      ctxInstance = this;
      instances.push(this);
    }
    addEventListener(type, fn) {
      if (!this._listeners.has(type)) this._listeners.set(type, new Set());
      this._listeners.get(type).add(fn);
    }
    dispatchStateChange(nextState) {
      if (nextState !== undefined) this.state = nextState;
      for (const fn of this._listeners.get('statechange') ?? []) fn();
    }
    suspend() {
      this.suspendCalls += 1;
      this.state = 'suspended';
      return Promise.resolve();
    }
    resume() {
      this.resumeCalls += 1;
      if (resumeMode === 'reject') return Promise.reject(new Error('Autoplay blocked'));
      if (resumeMode === 'stay-suspended') return Promise.resolve();
      if (resumeMode === 'async-resolve')
        return Promise.resolve().then(() => {
          this.dispatchStateChange('running');
        });
      this.state = 'running';
      return Promise.resolve();
    }
    createBuffer(channels, length, rate) {
      const data = Array.from({ length: channels }, () => new Float32Array(length));
      return {
        numberOfChannels: channels,
        length,
        sampleRate: rate,
        getChannelData: (ch) => data[ch],
      };
    }
    createDynamicsCompressor() {
      return new MockNode('DynamicsCompressorNode', {
        threshold: makeParam(-24),
        knee: makeParam(30),
        ratio: makeParam(12),
        attack: makeParam(0.003),
        release: makeParam(0.25),
      });
    }
    createConvolver() {
      return new MockNode('ConvolverNode', { buffer: null });
    }
    createGain() {
      const n = new MockNode('GainNode', { gain: makeParam(1) });
      gainNodes.push(n);
      return n;
    }
    createBiquadFilter() {
      return new MockNode('BiquadFilterNode', {
        type: 'lowpass',
        frequency: makeParam(350),
        Q: makeParam(1),
        gain: makeParam(0),
      });
    }
    createOscillator() {
      const n = new MockNode('OscillatorNode', {
        type: 'sine',
        frequency: makeParam(440),
        detune: makeParam(0),
        onended: null,
        ended: false,
      });
      n.start = (t = this.currentTime) => {
        this.oscillatorStarts += 1;
        n.startTime = t;
      };
      n.stop = (t = this.currentTime) => {
        n.stopTime = t;
        scheduled.push(n);
      };
      return n;
    }
    createBufferSource() {
      const n = new MockNode('AudioBufferSourceNode', {
        buffer: null,
        playbackRate: makeParam(1),
        onended: null,
        ended: false,
      });
      n.start = (t = this.currentTime, _offset = 0, dur = 0.1) => {
        n.startTime = t;
        n.stopTime = t + dur;
        scheduled.push(n);
      };
      n.stop = (t = this.currentTime) => {
        n.stopTime = t;
      };
      return n;
    }
    createStereoPanner() {
      const n = new MockNode('StereoPannerNode');
      n.pan = makeParam(0, (v) => {
        // Verify panner is never reassigned while an attached source is still active
        const activeCount = activeSourcesByPanner.get(n) ?? 0;
        assert.equal(
          activeCount,
          0,
          'pooled panner must not be reassigned while voices are still active',
        );
        pannerUsageEvents.push({ panner: n, pan: v, time: this.currentTime });
      });
      panners.push(n);
      activeSourcesByPanner.set(n, 0);
      return n;
    }
  }

  function findTargetPanner(node, visited = new Set()) {
    if (!node || visited.has(node)) return null;
    visited.add(node);
    if (node.kind === 'StereoPannerNode') return node;
    for (const next of node.connections ?? []) {
      const found = findTargetPanner(next, visited);
      if (found) return found;
    }
    return null;
  }

  function trackStartedSources() {
    for (const src of scheduled) {
      if (src._tracked) continue;
      src._tracked = true;
      const panner = findTargetPanner(src);
      src._panner = panner;
      if (panner) {
        activeSourcesByPanner.set(panner, (activeSourcesByPanner.get(panner) ?? 0) + 1);
      }
    }
  }

  function advanceTo(nextTime, { fireEnded = true } = {}) {
    trackStartedSources();
    ctxInstance.currentTime = nextTime;
    for (const src of scheduled) {
      if (!src.ended && src.stopTime !== undefined && src.stopTime <= nextTime) {
        src.ended = true;
        if (src._panner) {
          activeSourcesByPanner.set(
            src._panner,
            Math.max(0, (activeSourcesByPanner.get(src._panner) ?? 1) - 1),
          );
        }
        if (fireEnded && typeof src.onended === 'function') {
          src.onended();
        }
      }
    }
  }

  function withMockWindow(fn) {
    const prevWindow = globalThis.window;
    const restore = () => {
      if (prevWindow === undefined) delete globalThis.window;
      else globalThis.window = prevWindow;
    };
    globalThis.window = { AudioContext: MockAudioContext };
    let isAsync = false;
    try {
      const result = fn({
        get ctx() {
          return ctxInstance;
        },
        instances,
        gainNodes,
        nodes,
        panners,
        scheduled,
        pannerUsageEvents,
        advanceTo,
        trackStartedSources,
      });
      if (result && typeof result.finally === 'function') {
        isAsync = true;
        return result.finally(restore);
      }
      return result;
    } finally {
      if (!isAsync) restore();
    }
  }

  return { withMockWindow };
}

test('setMusicVolume clamps input to [0, 1] and setMuted scales only BGM dry and reverb buses', () => {
  const { withMockWindow } = createMockAudioEnv();
  withMockWindow(({ gainNodes }) => {
    const audio = createCocoAudio();
    assert.equal(audio.musicVolume, 1);
    assert.equal(audio.sfxVolume, 1);
    assert.equal(audio.setMusicVolume(-0.4), 0);
    assert.equal(audio.setMusicVolume(1.8), 1);
    assert.equal(audio.setMusicVolume(0.4), 0.4);
    assert.equal(audio.setMusicVolume(Number.NaN), 0.4);

    // Unlocking keeps master fixed at 0.85 and initializes BGM dry & reverb gains to 0.34 * musicVolume.
    audio.unlock();
    const master = gainNodes[0];
    const bgmBus = gainNodes[1];
    const npcBus = gainNodes[2];
    const sfxBus = gainNodes[3];
    const bgmReverbSend = gainNodes[5];
    const sfxReverbSend = gainNodes[6];
    assert.ok(master && bgmBus && npcBus && sfxBus && bgmReverbSend && sfxReverbSend);
    assert.ok(Math.abs(master.gain.value - 0.85) < 1e-6);
    assert.ok(Math.abs(bgmBus.gain.value - 0.34 * 0.4) < 1e-6);
    assert.ok(Math.abs(bgmReverbSend.gain.value - 0.34 * 0.4) < 1e-6);
    assert.ok(Math.abs(npcBus.gain.value - 0.56) < 1e-6);
    assert.ok(Math.abs(sfxBus.gain.value - 0.72) < 1e-6);
    assert.ok(Math.abs(sfxReverbSend.gain.value - 0.34) < 1e-6);

    // Muting ramps only BGM buses to 0; changing musicVolume while muted keeps BGM at 0 until unmuted.
    audio.setMuted(true);
    assert.equal(master.gain.targets.length, 0);
    assert.equal(bgmBus.gain.targets.at(-1).target, 0);
    assert.equal(bgmReverbSend.gain.targets.at(-1).target, 0);
    assert.equal(sfxBus.gain.targets.length, 0);
    assert.equal(npcBus.gain.targets.length, 0);
    assert.equal(sfxReverbSend.gain.targets.length, 0);
    assert.equal(audio.setMusicVolume(0.6), 0.6);
    assert.equal(bgmBus.gain.targets.at(-1).target, 0);
    assert.equal(bgmReverbSend.gain.targets.at(-1).target, 0);

    // Unmuting restores 0.34 * updated musicVolume on BGM dry and reverb sends.
    audio.setMuted(false);
    assert.ok(Math.abs(bgmBus.gain.targets.at(-1).target - 0.34 * 0.6) < 1e-6);
    assert.ok(Math.abs(bgmReverbSend.gain.targets.at(-1).target - 0.34 * 0.6) < 1e-6);

    // Updating volume while unmuted immediately targets 0.34 * new level on BGM buses only.
    audio.setMusicVolume(0.25);
    assert.ok(Math.abs(bgmBus.gain.targets.at(-1).target - 0.34 * 0.25) < 1e-6);
    assert.ok(Math.abs(bgmReverbSend.gain.targets.at(-1).target - 0.34 * 0.25) < 1e-6);
    assert.equal(master.gain.targets.length, 0);
  });
});

test('setSfxVolume clamps input to [0, 1] and scales dry and reverb SFX/NPC buses independently', () => {
  const { withMockWindow } = createMockAudioEnv();
  withMockWindow(({ gainNodes }) => {
    const audio = createCocoAudio();
    assert.equal(audio.sfxVolume, 1);
    assert.equal(audio.setSfxVolume(-0.5), 0);
    assert.equal(audio.setSfxVolume(2.2), 1);
    assert.equal(audio.setSfxVolume(0.45), 0.45);
    assert.equal(audio.setSfxVolume(Number.NaN), 0.45);
    assert.equal(audio.setMusicVolume(0.8), 0.8);
    assert.equal(audio.setMusicVolume(Number.NaN), 0.8);
    assert.equal(audio.sfxVolume, 0.45);

    audio.unlock();
    const master = gainNodes[0];
    const bgmBus = gainNodes[1];
    const npcBus = gainNodes[2];
    const sfxBus = gainNodes[3];
    const bgmReverbSend = gainNodes[5];
    const sfxReverbSend = gainNodes[6];

    assert.ok(Math.abs(master.gain.value - 0.85) < 1e-6);
    assert.ok(Math.abs(bgmBus.gain.value - 0.34 * 0.8) < 1e-6);
    assert.ok(Math.abs(bgmReverbSend.gain.value - 0.34 * 0.8) < 1e-6);
    assert.ok(Math.abs(npcBus.gain.value - 0.56 * 0.45) < 1e-6);
    assert.ok(Math.abs(sfxBus.gain.value - 0.72 * 0.45) < 1e-6);
    assert.ok(Math.abs(sfxReverbSend.gain.value - 0.34 * 0.45) < 1e-6);

    audio.setSfxVolume(0.75);
    assert.ok(Math.abs(sfxBus.gain.targets.at(-1).target - 0.72 * 0.75) < 1e-6);
    assert.ok(Math.abs(npcBus.gain.targets.at(-1).target - 0.56 * 0.75) < 1e-6);
    assert.ok(Math.abs(sfxReverbSend.gain.targets.at(-1).target - 0.34 * 0.75) < 1e-6);
    assert.equal(bgmBus.gain.targets.length, 0);
    assert.equal(bgmReverbSend.gain.targets.length, 0);
    assert.equal(master.gain.targets.length, 0);
  });
});

test('suspend() stops running AudioContext, resets active theme state, and unlock() resumes it', () => {
  const { withMockWindow } = createMockAudioEnv();
  withMockWindow(({ instances }) => {
    const audio = createCocoAudio();
    const bridge = speakers.find((s) => s.id === 'spk-bridge-south');
    assert.ok(bridge, 'expected spk-bridge-south');

    // Suspending before unlock should be a safe no-op and must not construct an AudioContext.
    audio.suspend();
    assert.equal(instances.length, 0);

    // Unlocking creates a running context and allows spatial updates to activate a theme.
    audio.unlock();
    assert.equal(instances.length, 1);
    const ctx = instances[0];
    assert.equal(ctx.state, 'running');

    audio.update(0.05, { x: bridge.x, north: bridge.north, floor: bridge.floor, yaw: 0 }, []);
    assert.equal(audio.activeSpeaker, bridge.name);
    assert.equal(audio.activeTheme, bridge.theme);
    const startsWhileActive = ctx.oscillatorStarts;
    assert.ok(
      startsWhileActive > 0,
      'expected notes to be scheduled while unlocked near a speaker',
    );

    // Suspending stops the context, clears active speaker/theme, and halts further scheduling.
    audio.suspend();
    assert.equal(ctx.suspendCalls, 1);
    assert.equal(ctx.state, 'suspended');
    assert.equal(audio.activeSpeaker, '');
    assert.equal(audio.activeTheme, '');

    ctx.currentTime += 1.0;
    audio.update(0.05, { x: bridge.x, north: bridge.north, floor: bridge.floor, yaw: 0 }, []);
    assert.equal(
      ctx.oscillatorStarts,
      startsWhileActive,
      'no notes should schedule while suspended',
    );
    assert.equal(audio.activeSpeaker, '');
    assert.equal(audio.activeTheme, '');

    // Re-unlocking resumes the same context and allows playback again.
    audio.unlock();
    assert.equal(instances.length, 1, 're-unlock should reuse the existing AudioContext');
    assert.equal(ctx.resumeCalls, 1);
    assert.equal(ctx.state, 'running');

    for (let i = 0; i < 4; i++) {
      ctx.currentTime += 0.25;
      audio.update(0.05, { x: bridge.x, north: bridge.north, floor: bridge.floor, yaw: 0 }, []);
    }
    assert.equal(audio.activeSpeaker, bridge.name);
    assert.equal(audio.activeTheme, bridge.theme);
    assert.ok(ctx.oscillatorStarts > startsWhileActive, 'notes should resume after re-unlock');
  });
});

test('muted state is preserved across suspend() and subsequent unlock()', () => {
  const { withMockWindow } = createMockAudioEnv();
  withMockWindow(({ instances }) => {
    const audio = createCocoAudio();
    const bridge = speakers.find((s) => s.id === 'spk-bridge-south');
    audio.unlock();
    audio.toggleMute();
    assert.equal(audio.muted, true);

    audio.suspend();
    assert.equal(audio.muted, true);
    assert.equal(instances[0].state, 'suspended');

    audio.unlock();
    assert.equal(audio.muted, true);
    assert.equal(instances[0].state, 'running');

    const startsBefore = instances[0].oscillatorStarts;
    instances[0].currentTime += 0.5;
    audio.update(0.05, { x: bridge.x, north: bridge.north, floor: bridge.floor, yaw: 0 }, []);
    assert.equal(
      instances[0].oscillatorStarts,
      startsBefore,
      'muted audio must not schedule notes after rejoin',
    );
  });
});

test('pooled panned destinations reuse nodes, preserve exact pan/reverb values, and disconnect finished voices onended', () => {
  const { withMockWindow } = createMockAudioEnv();
  withMockWindow((env) => {
    const audio = createCocoAudio();
    audio.unlock();

    const spk = speakers.find((s) => s.theme === 'plaza_fiesta') || speakers[0];
    const agents = [
      {
        def: { id: 'npc-guitar', prop: 'guitar' },
        x: spk.x + 1.1,
        north: spk.north + 0.4,
        floor: spk.floor,
      },
      {
        def: { id: 'npc-coffee', prop: 'coffee' },
        x: spk.x - 1.2,
        north: spk.north + 0.6,
        floor: spk.floor,
      },
    ];

    const dt = 1 / 60;
    for (let f = 0; f < 60 * 6; f++) {
      const t = f * dt;
      env.advanceTo(t);
      const listener = {
        x: spk.x + Math.sin(t) * 0.4,
        north: spk.north,
        floor: spk.floor,
        yaw: t * 0.25,
      };
      audio.update(dt, listener, agents);
      audio.stepMovement(3.25 * dt, f % 120 < 60 ? 'Cenote Cave' : 'Plaza of Memories', false);
      if (f === 60 || f === 180 || f === 300) {
        audio.playBell();
      }
      env.trackStartedSources();
    }

    // Drain all scheduled voices
    env.advanceTo(12.0);

    // Total panners created must stay bounded and far smaller than total panner leases
    assert.ok(
      env.pannerUsageEvents.length >= 40,
      `expected 40+ panned events, got ${env.pannerUsageEvents.length}`,
    );
    assert.ok(env.panners.length < 32, `expected live panners < 32, got ${env.panners.length}`);
    assert.ok(
      env.panners.length < env.pannerUsageEvents.length / 2,
      'expected panner-send pairs to be reused',
    );

    // Verify exact unquantized pan values (clamped to [-0.85, 0.85]) and reverb send gains
    for (const evt of env.pannerUsageEvents) {
      assert.ok(
        evt.pan >= -0.85 && evt.pan <= 0.85,
        `pan ${evt.pan} must stay within [-0.85, 0.85]`,
      );
    }
    const distinctPans = new Set(env.pannerUsageEvents.map((e) => Number(e.pan.toFixed(4))));
    assert.ok(
      distinctPans.size >= 5,
      `expected continuous unquantized pan values, got ${distinctPans.size}`,
    );

    // Verify cave vs stone footstep reverb amounts were applied on sfxBus send gain
    const sendGains = new Set();
    for (const p of env.panners) {
      for (const target of p.connections) {
        if (target.kind === 'GainNode' && target.connections.size === 1) {
          sendGains.add(target.gain.value);
        }
      }
    }
    assert.ok(sendGains.size > 0, 'expected connected reverb-send gain nodes');

    // Every ephemeral voice node (excluding 9 static graph nodes + 2 * pooled panners) must be disconnected
    const totalDisconnects = env.nodes.reduce((sum, n) => sum + n.disconnectCalls, 0);
    const livePanners = env.panners.filter((p) => p.disconnectCalls === 0).length;
    assert.ok(totalDisconnects > 0, 'expected non-zero .disconnect() calls');
    assert.equal(
      env.nodes.length - totalDisconnects,
      9 + 2 * livePanners,
      'every finished voice node and overflow panner-send pair must be disconnected',
    );
  });
});

test('overflow panner-send pairs disconnect both nodes when bursts exceed per-bus pool cap', () => {
  const { withMockWindow } = createMockAudioEnv();
  withMockWindow((env) => {
    const audio = createCocoAudio();
    audio.unlock();

    // Burst 15 overlapping chimes on sfxBus before any voices end
    for (let i = 0; i < 15; i++) {
      audio.playNotes([440], 'celesta', 0.05, 0.4);
      env.trackStartedSources();
    }
    assert.equal(env.panners.length, 15, 'expected 15 concurrent panners during burst');

    // Finish all chimes; excess pairs beyond the per-bus cap (10) must be disconnected
    env.advanceTo(2.0);
    const disconnectedPanners = env.panners.filter((p) => p.disconnectCalls === 1);
    const retainedPanners = env.panners.filter((p) => p.disconnectCalls === 0);
    assert.equal(retainedPanners.length, 10, 'expected per-bus pool to retain at most 10 pairs');
    assert.equal(disconnectedPanners.length, 5, 'expected 5 overflow panners to disconnect');

    // Subsequent chime must reuse one of the 10 retained panners without allocating
    audio.playNotes([523.25], 'celesta', 0.05, 0.3);
    env.trackStartedSources();
    assert.equal(env.panners.length, 15, 'expected reuse of pooled panner after burst');
    env.advanceTo(4.0);
  });
});

test('fallback reclamation reclaims panner-send pairs and disconnects voices when onended does not fire', () => {
  const { withMockWindow } = createMockAudioEnv();
  withMockWindow((env) => {
    const audio = createCocoAudio();
    audio.unlock();

    // Schedule chimes whose onended callbacks will be skipped (simulating suspended AudioContext)
    audio.playNotes([440, 554.37], 'celesta', 0.05, 0.4);
    env.trackStartedSources();
    assert.equal(env.panners.length, 1);

    const leakedSources = [...env.scheduled];
    const cachedHandlers = leakedSources.map((s) => s.onended);
    assert.ok(
      cachedHandlers.every((fn) => typeof fn === 'function'),
      'expected onended handlers attached',
    );

    // Advance past scheduled end + grace period WITHOUT firing onended
    env.advanceTo(2.0, { fireEnded: false });

    // Next allocation should reclaim the stale lease and reuse the same panner instead of allocating a new one
    audio.playNotes([659.25], 'celesta', 0.05, 0.3);
    env.trackStartedSources();
    assert.equal(env.panners.length, 1, 'stale panner-send pair must be reclaimed and reused');
    for (const src of leakedSources) {
      assert.equal(
        src.disconnectCalls,
        1,
        'stale voice source must be disconnected during fallback reclamation',
      );
      assert.equal(src.onended, null, 'stale onended handler must be cleared');
    }

    // Invoking a delayed cached onended handler must be a safe no-op
    const disconnectsBeforeLateEvent = leakedSources[0].disconnectCalls;
    cachedHandlers[0]();
    assert.equal(
      leakedSources[0].disconnectCalls,
      disconnectsBeforeLateEvent,
      'late onended must not double-disconnect',
    );

    env.advanceTo(4.0);
  });
});

test('audio.active and onStateChange track AudioContext running state and mute toggles', () => {
  const { withMockWindow } = createMockAudioEnv({ initialState: 'running' });
  withMockWindow(() => {
    const audio = createCocoAudio();
    const states = [];
    const unsubscribe = audio.onStateChange((active) => states.push(active));

    assert.equal(audio.active, false, 'audio must be inactive before unlock()');

    audio.unlock();
    assert.equal(audio.active, true, 'audio must be active once unlocked and running');
    assert.deepEqual(states, [true]);

    audio.toggleMute();
    assert.equal(audio.muted, true);
    assert.equal(audio.active, false);
    assert.deepEqual(states, [true, false]);

    audio.toggleMute();
    assert.equal(audio.muted, false);
    assert.equal(audio.active, true);
    assert.deepEqual(states, [true, false, true]);

    unsubscribe();
    audio.toggleMute();
    assert.deepEqual(states, [true, false, true], 'unsubscribed listener must not be notified');
  });
});

test('audio.active stays false when AudioContext.resume() rejects or stays suspended until running', async () => {
  const rejectedEnv = createMockAudioEnv({ initialState: 'suspended', resumeMode: 'reject' });
  await rejectedEnv.withMockWindow(async (env) => {
    const audio = createCocoAudio();
    const states = [];
    audio.onStateChange((active) => states.push(active));

    audio.unlock();
    await Promise.resolve();
    assert.equal(audio.active, false, 'rejected resume must leave audio inactive');
    assert.deepEqual(states, []);

    // Clicking toggleMute while suspended should try to unlock rather than permanently muting.
    audio.toggleMute();
    await Promise.resolve();
    assert.equal(audio.muted, false);
    assert.equal(audio.active, false);

    // Once the context later transitions to running, audio becomes active and notifies listeners.
    env.ctx.dispatchStateChange('running');
    assert.equal(audio.active, true);
    assert.deepEqual(states, [true]);
  });

  const asyncEnv = createMockAudioEnv({ initialState: 'suspended', resumeMode: 'async-resolve' });
  await asyncEnv.withMockWindow(async () => {
    const audio = createCocoAudio();
    const states = [];
    audio.onStateChange((active) => states.push(active));

    audio.unlock();
    assert.equal(audio.active, false, 'audio stays inactive while resume promise is pending');
    await Promise.resolve();
    await Promise.resolve();
    assert.equal(audio.active, true, 'audio becomes active once async resume resolves');
    assert.deepEqual(states, [true]);
  });
});

test('coffee NPC steam puff schedules bandpass filter sweep and createGainEnvelope ramp', () => {
  const { withMockWindow } = createMockAudioEnv();
  const originalRandom = Math.random;
  Math.random = () => 0;
  try {
    withMockWindow((env) => {
      const audio = createCocoAudio();
      audio.unlock();
      env.ctx.currentTime = 2.0;

      // Place listener and coffee NPC far from any spatial speaker so only the NPC voice fires.
      const listener = { x: 999, north: 999, floor: 0, yaw: 0 };
      const dist = 1.8;
      const expectedGainAmt = npcAttenuation(dist);
      const agents = [
        { def: { id: 'npc-coffee-steam', prop: 'coffee' }, x: 999 + dist, north: 999, floor: 0 },
      ];

      const nodesBefore = env.nodes.length;
      audio.update(1 / 60, listener, agents);

      const created = env.nodes.slice(nodesBefore);
      const src = created.find((n) => n.kind === 'AudioBufferSourceNode');
      const bp = created.find((n) => n.kind === 'BiquadFilterNode');
      assert.ok(src, 'expected noise buffer source for coffee steam');
      assert.ok(bp, 'expected bandpass filter for coffee steam');

      assert.equal(bp.type, 'bandpass');
      assert.equal(bp.Q.value, 1.8);
      assert.deepEqual(bp.frequency.events, [
        { method: 'setValueAtTime', value: 2800, time: 2.0 },
        { method: 'linearRampToValueAtTime', value: 1900, time: 2.55 },
      ]);

      const steamGain = [...bp.connections].find((n) => n.kind === 'GainNode');
      assert.ok(steamGain, 'expected bandpass filter connected to steam gain envelope');
      assert.equal(steamGain.gain.events.length, 3);
      assert.deepEqual(steamGain.gain.events[0], {
        method: 'setValueAtTime',
        value: 0.0001,
        time: 2.0,
      });
      assert.equal(steamGain.gain.events[1].method, 'linearRampToValueAtTime');
      assert.ok(Math.abs(steamGain.gain.events[1].value - 0.075 * expectedGainAmt) < 1e-9);
      assert.ok(Math.abs(steamGain.gain.events[1].time - 2.12) < 1e-9);
      assert.equal(steamGain.gain.events[2].method, 'exponentialRampToValueAtTime');
      assert.equal(steamGain.gain.events[2].value, 0.0001);
      assert.ok(Math.abs(steamGain.gain.events[2].time - 2.62) < 1e-9);
    });
  } finally {
    Math.random = originalRandom;
  }
});

test('playFootstep applies surface table filter settings, gain envelopes, heel thump, and reverb across all surfaces', () => {
  const { withMockWindow } = createMockAudioEnv();
  const originalRandom = Math.random;
  // 0.5 yields (0.96 + 0.5 * 0.08) === 1.0 so pitchVar is deterministically 0.96 (left) or 1.04 (right).
  Math.random = () => 0.5;
  try {
    withMockWindow((env) => {
      const audio = createCocoAudio();
      audio.unlock();

      const cases = [
        {
          label: 'marigold',
          placeName: 'Marigold Bridge',
          filterType: 'bandpass',
          freq: 2600,
          q: 1.4,
          gainScale: 0.85,
          attackDur: 0.012,
          endDur: 0.095,
          thumpBaseFreq: 155,
          reverbSend: 0.08,
        },
        {
          label: 'wood',
          placeName: 'Café de la Abuela',
          filterType: 'lowpass',
          freq: 680,
          q: undefined,
          gainScale: 0.72,
          attackDur: 0.007,
          endDur: 0.068,
          thumpBaseFreq: 128,
          reverbSend: 0.08,
        },
        {
          label: 'marble',
          placeName: 'Estación Central',
          filterType: 'bandpass',
          freq: 1850,
          q: 2.0,
          gainScale: 0.82,
          attackDur: 0.005,
          endDur: 0.055,
          thumpBaseFreq: 210,
          reverbSend: 0.08,
        },
        {
          label: 'cave',
          placeName: 'Cenote Cave',
          filterType: 'bandpass',
          freq: 1150,
          q: 1.3,
          gainScale: 0.78,
          attackDur: 0.008,
          endDur: 0.065,
          thumpBaseFreq: 155,
          reverbSend: 0.42,
        },
        {
          label: 'stone',
          placeName: 'Plaza of Memories',
          filterType: 'bandpass',
          freq: 1280,
          q: 1.3,
          gainScale: 0.78,
          attackDur: 0.008,
          endDur: 0.065,
          thumpBaseFreq: 155,
          reverbSend: 0.08,
        },
        {
          label: 'empty fallback to stone',
          placeName: '',
          filterType: 'bandpass',
          freq: 1280,
          q: 1.3,
          gainScale: 0.78,
          attackDur: 0.008,
          endDur: 0.065,
          thumpBaseFreq: 155,
          reverbSend: 0.08,
        },
      ];

      const vol = 0.038;
      cases.forEach((tc, idx) => {
        const now = 1.0 + idx;
        env.advanceTo(now);
        const nodesBefore = env.nodes.length;

        audio.stepMovement(0.75, tc.placeName, false);
        env.trackStartedSources();

        const created = env.nodes.slice(nodesBefore);
        const filt = created.find((n) => n.kind === 'BiquadFilterNode');
        const thump = created.find((n) => n.kind === 'OscillatorNode');
        assert.ok(filt, `${tc.label}: expected contact brush filter`);
        assert.ok(thump, `${tc.label}: expected heel thump oscillator`);

        const footLeft = idx % 2 === 1;
        const pitchVar = footLeft ? 0.96 : 1.04;

        assert.equal(filt.type, tc.filterType, `${tc.label}: filter type`);
        assert.ok(
          Math.abs(filt.frequency.value - tc.freq * pitchVar) < 1e-9,
          `${tc.label}: filter frequency ${filt.frequency.value} !== ${tc.freq * pitchVar}`,
        );
        if (tc.q === undefined) {
          assert.equal(filt.Q.value, 1, `${tc.label}: wood must keep default Q`);
          assert.equal(
            filt.Q.events.length,
            0,
            `${tc.label}: wood must not overwrite filt.Q.value`,
          );
        } else {
          assert.equal(filt.Q.value, tc.q, `${tc.label}: filter Q`);
        }

        const brushGain = [...filt.connections].find((n) => n.kind === 'GainNode');
        assert.ok(brushGain, `${tc.label}: expected contact brush gain envelope`);
        assert.equal(brushGain.gain.events.length, 3);
        assert.deepEqual(brushGain.gain.events[0], {
          method: 'setValueAtTime',
          value: 0.0001,
          time: now,
        });
        assert.equal(brushGain.gain.events[1].method, 'linearRampToValueAtTime');
        assert.ok(Math.abs(brushGain.gain.events[1].value - vol * tc.gainScale) < 1e-9);
        assert.ok(Math.abs(brushGain.gain.events[1].time - (now + tc.attackDur)) < 1e-9);
        assert.equal(brushGain.gain.events[2].method, 'exponentialRampToValueAtTime');
        assert.equal(brushGain.gain.events[2].value, 0.0001);
        assert.ok(Math.abs(brushGain.gain.events[2].time - (now + tc.endDur)) < 1e-9);

        assert.equal(thump.type, 'sine', `${tc.label}: heel thump oscillator type`);
        assert.equal(thump.frequency.events.length, 2);
        assert.equal(thump.frequency.events[0].method, 'setValueAtTime');
        assert.ok(Math.abs(thump.frequency.events[0].value - tc.thumpBaseFreq * pitchVar) < 1e-9);
        assert.equal(thump.frequency.events[0].time, now);
        assert.deepEqual(thump.frequency.events[1], {
          method: 'exponentialRampToValueAtTime',
          value: 52,
          time: now + 0.05,
        });

        const thumpGain = [...thump.connections].find((n) => n.kind === 'GainNode');
        assert.ok(thumpGain, `${tc.label}: expected heel thump gain envelope`);
        assert.equal(thumpGain.gain.events.length, 3);
        assert.deepEqual(thumpGain.gain.events[0], {
          method: 'setValueAtTime',
          value: 0.0001,
          time: now,
        });
        assert.equal(thumpGain.gain.events[1].method, 'linearRampToValueAtTime');
        assert.ok(Math.abs(thumpGain.gain.events[1].value - vol * 0.65) < 1e-9);
        assert.ok(Math.abs(thumpGain.gain.events[1].time - (now + 0.005)) < 1e-9);
        assert.equal(thumpGain.gain.events[2].method, 'exponentialRampToValueAtTime');
        assert.equal(thumpGain.gain.events[2].value, 0.0001);
        assert.ok(Math.abs(thumpGain.gain.events[2].time - (now + 0.052)) < 1e-9);

        const dest = [...brushGain.connections].find((n) => n.kind === 'StereoPannerNode');
        assert.ok(dest, `${tc.label}: expected brush gain connected to StereoPannerNode`);
        const reverbSendNode = [...dest.connections].find(
          (n) =>
            n.kind === 'GainNode' &&
            [...n.connections].some((bus) =>
              [...(bus.connections ?? [])].some((c) => c.kind === 'ConvolverNode'),
            ),
        );
        assert.ok(reverbSendNode, `${tc.label}: expected reverb send GainNode on panner`);
        assert.equal(reverbSendNode.gain.value, tc.reverbSend, `${tc.label}: reverb send gain`);
      });
    });
  } finally {
    Math.random = originalRandom;
  }
});

test('setOutputDevice routes AudioContext via setSinkId, falls back on NotFoundError, and degrades cleanly when unsupported', async () => {
  const { withMockWindow } = createMockAudioEnv();
  await withMockWindow(async (env) => {
    // Initially MockAudioContext has no setSinkId -> unsupported browser degradation.
    const unsupportedAudio = createCocoAudio();
    assert.equal(unsupportedAudio.supportsOutputDevice, false);
    const noSupport = await unsupportedAudio.setOutputDevice('spk-bt');
    assert.deepEqual(noSupport, { supported: false, deviceId: '', fallback: false });

    // Add setSinkId to MockAudioContext prototype to simulate Chrome/Edge.
    const sinkCalls = [];
    const MockCtor = globalThis.window.AudioContext;
    MockCtor.prototype.setSinkId = async function (id) {
      sinkCalls.push(id);
      if (id === 'spk-missing') {
        const err = new Error('Requested output device not found');
        err.name = 'NotFoundError';
        throw err;
      }
      this.sinkId = id;
    };

    const audio = createCocoAudio();
    assert.equal(audio.supportsOutputDevice, true);

    // Setting output device before unlock stores it and applies it once unlock() creates ctx.
    const preUnlock = await audio.setOutputDevice('spk-bt');
    assert.deepEqual(preUnlock, { supported: true, deviceId: 'spk-bt', fallback: false });
    assert.equal(audio.outputDeviceId, 'spk-bt');
    audio.unlock();
    await Promise.resolve();
    assert.deepEqual(sinkCalls, ['spk-bt']);
    assert.equal(env.ctx.sinkId, 'spk-bt');

    // Selecting a disconnected device falls back cleanly to default ('').
    const fallback = await audio.setOutputDevice('spk-missing');
    assert.equal(fallback.supported, true);
    assert.equal(fallback.deviceId, '');
    assert.equal(fallback.fallback, true);
    assert.equal(audio.outputDeviceId, '');
    assert.deepEqual(sinkCalls, ['spk-bt', 'spk-missing', '']);
    assert.equal(env.ctx.sinkId, '');
  });
});

test('playTestTone schedules an audible chime directly to destination even when park music is muted and cleans up nodes', async () => {
  const { withMockWindow } = createMockAudioEnv();
  await withMockWindow(async (env) => {
    const audio = createCocoAudio();
    audio.unlock();
    audio.setMuted(true);
    assert.equal(audio.muted, true);

    const startsBefore = env.ctx.oscillatorStarts;
    const nodesBefore = env.nodes.length;
    const played = await audio.playTestTone();
    assert.equal(played, true);
    assert.equal(
      env.ctx.oscillatorStarts,
      startsBefore + 3,
      'expected 3 chime oscillators to start even while park music is muted',
    );

    const created = env.nodes.slice(nodesBefore);
    const oscs = created.filter((n) => n.kind === 'OscillatorNode');
    const gains = created.filter((n) => n.kind === 'GainNode');
    assert.equal(oscs.length, 3);
    assert.equal(gains.length, 3);
    for (const g of gains) {
      assert.ok(
        g.connections.has(env.ctx.destination),
        'test tone must bypass muted master bus and connect to ctx.destination',
      );
    }

    // Advancing past the chime cleans up all ephemeral oscillators and gain nodes.
    env.advanceTo(2.0);
    for (const node of [...oscs, ...gains]) {
      assert.equal(node.disconnectCalls, 1, 'ephemeral test tone node must disconnect onended');
    }
  });
});

let cachedCreateVoice;
async function loadCreateVoice() {
  if (cachedCreateVoice) return cachedCreateVoice;
  const { register } = await import('node:module');
  const loaderSource = `
    export async function load(url, context, nextLoad) {
      if (url.includes('?worker&url')) {
        return {
          format: 'module',
          shortCircuit: true,
          source: "export default 'mock-voice-capture.js';",
        };
      }
      return nextLoad(url, context);
    }
  `;
  register(`data:text/javascript;base64,${Buffer.from(loaderSource).toString('base64')}`);
  const mod = await import('../src/voice.js');
  cachedCreateVoice = mod.createVoice;
  return cachedCreateVoice;
}

async function withMockVoiceGlobals({ getUserMedia, permissions } = {}, fn) {
  const prevAudioContext = globalThis.AudioContext;
  const prevWebSocket = globalThis.WebSocket;
  const prevNavigatorDesc = Object.getOwnPropertyDescriptor(globalThis, 'navigator');

  class MockVoiceAudioContext {
    constructor() {
      this.state = 'running';
      this.destination = { kind: 'destination' };
      this.audioWorklet = {
        addModule: async () => {},
      };
    }
    addEventListener() {}
    createGain() {
      return { gain: { value: 1 }, connect() {} };
    }
    resume() {
      return Promise.resolve();
    }
    close() {
      return Promise.resolve();
    }
  }

  globalThis.AudioContext = MockVoiceAudioContext;
  globalThis.WebSocket = { OPEN: 1 };
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: {
      mediaDevices: getUserMedia ? { getUserMedia } : undefined,
      ...(permissions !== undefined ? { permissions } : {}),
    },
  });

  try {
    return await fn();
  } finally {
    if (prevAudioContext === undefined) delete globalThis.AudioContext;
    else globalThis.AudioContext = prevAudioContext;
    if (prevWebSocket === undefined) delete globalThis.WebSocket;
    else globalThis.WebSocket = prevWebSocket;
    if (prevNavigatorDesc) Object.defineProperty(globalThis, 'navigator', prevNavigatorDesc);
    else delete globalThis.navigator;
  }
}

test('createVoice distinguishes NotAllowedError, NotFoundError, and generic capture errors', async () => {
  const createVoice = await loadCreateVoice();
  const errorsToThrow = [
    new DOMException('Permission denied', 'NotAllowedError'),
    new DOMException('Requested device not found', 'NotFoundError'),
    new DOMException('Device busy', 'NotReadableError'),
  ];
  let idx = 0;

  await withMockVoiceGlobals(
    {
      getUserMedia: async () => {
        throw errorsToThrow[idx++];
      },
    },
    async () => {
      const updates = [];
      const connection = { readyState: 1, send() {} };
      const voice = createVoice(connection, (state, message, key) => {
        updates.push({ state, message, key });
      });

      await voice.toggle();
      assert.equal(updates.at(-1).state, 'off');
      assert.equal(updates.at(-1).key, 'voice.denied');

      await voice.toggle();
      assert.equal(updates.at(-1).state, 'off');
      assert.equal(updates.at(-1).key, 'voice.noDevice');

      await voice.toggle();
      assert.equal(updates.at(-1).state, 'off');
      assert.equal(updates.at(-1).key, 'voice.failed');

      voice.close();
    },
  );
});

test('createVoice watches navigator.permissions onchange and detaches listener on close()', async () => {
  const createVoice = await loadCreateVoice();
  const status = { state: 'denied', onchange: null };
  const observed = [];

  await withMockVoiceGlobals(
    {
      permissions: {
        query: async (descriptor) => {
          assert.deepEqual(descriptor, { name: 'microphone' });
          return status;
        },
      },
    },
    async () => {
      const voice = createVoice({ readyState: 1, send() {} }, () => {}, {
        onPermissionChange(nextState) {
          observed.push(nextState);
        },
      });
      await Promise.resolve();
      await Promise.resolve();

      assert.equal(typeof status.onchange, 'function');
      status.state = 'granted';
      status.onchange();
      assert.deepEqual(observed, ['granted']);

      voice.close();
      assert.equal(status.onchange, null, 'close() must detach permissionStatus.onchange');
    },
  );
});

test('createVoice degrades safely when Permissions API is missing, throws, or rejects, and ignores late query resolution after close()', async () => {
  const createVoice = await loadCreateVoice();

  // Missing navigator.permissions
  await withMockVoiceGlobals({}, async () => {
    const voice = createVoice({ readyState: 1, send() {} }, () => {}, {
      onPermissionChange() {},
    });
    voice.close();
  });

  // Synchronously throwing permissions.query
  await withMockVoiceGlobals(
    {
      permissions: {
        query() {
          throw new TypeError('Unsupported permission descriptor');
        },
      },
    },
    async () => {
      const voice = createVoice({ readyState: 1, send() {} }, () => {}, {
        onPermissionChange() {},
      });
      voice.close();
    },
  );

  // Rejecting permissions.query (e.g., Safari / older Firefox)
  await withMockVoiceGlobals(
    {
      permissions: {
        query: () => Promise.reject(new TypeError('microphone query unsupported')),
      },
    },
    async () => {
      const voice = createVoice({ readyState: 1, send() {} }, () => {}, {
        onPermissionChange() {},
      });
      await Promise.resolve();
      await Promise.resolve();
      voice.close();
    },
  );

  // close() before permissions.query resolves must not attach onchange
  let resolveQuery;
  const lateStatus = { state: 'denied', onchange: null };
  await withMockVoiceGlobals(
    {
      permissions: {
        query: () =>
          new Promise((resolve) => {
            resolveQuery = resolve;
          }),
      },
    },
    async () => {
      const voice = createVoice({ readyState: 1, send() {} }, () => {}, {
        onPermissionChange() {},
      });
      voice.close();
      resolveQuery(lateStatus);
      await Promise.resolve();
      await Promise.resolve();
      assert.equal(
        lateStatus.onchange,
        null,
        'late permissions.query resolution after close() must not attach onchange',
      );
    },
  );
});

test('playChatAlert routes through alertBus bypassing park music mute and respects autoplay policy', () => {
  const { withMockWindow } = createMockAudioEnv();
  withMockWindow((env) => {
    const audio = createCocoAudio();

    // Must not construct AudioContext or play before unlock (autoplay policy)
    assert.equal(audio.playChatAlert('dm'), false);
    assert.equal(env.instances.length, 0);

    audio.unlock();
    assert.equal(env.instances.length, 1);

    // alertBus is connected directly to the compressor, bypassing master
    const comp = env.nodes.find((n) => n.kind === 'DynamicsCompressorNode');
    const master = env.gainNodes[0];
    const alertBus = env.gainNodes[4];
    assert.ok(comp && master && alertBus, 'expected compressor, master, and alertBus');
    assert.ok(alertBus.connections.has(comp), 'alertBus must connect directly to compressor');
    assert.ok(!alertBus.connections.has(master), 'alertBus must bypass master gain');

    // Mute park music and zero music volume; chat alerts must still play
    const bgmBus = env.gainNodes[1];
    const bgmReverbSend = env.gainNodes[5];
    audio.setMuted(true);
    audio.setMusicVolume(0);
    assert.equal(bgmBus.gain.targets.at(-1).target, 0);
    assert.equal(bgmReverbSend.gain.targets.at(-1).target, 0);

    const startsBeforeDm = env.ctx.oscillatorStarts;
    assert.equal(audio.playChatAlert('dm'), true);
    // Two-note celesta chime = 2 notes * 2 oscillators (fundamental + 3rd harmonic) = 4
    assert.equal(env.ctx.oscillatorStarts - startsBeforeDm, 4);

    const startsBeforeMention = env.ctx.oscillatorStarts;
    assert.equal(audio.playChatAlert('mention'), true);
    assert.equal(env.ctx.oscillatorStarts - startsBeforeMention, 4);

    const startsBeforePublic = env.ctx.oscillatorStarts;
    assert.equal(audio.playChatAlert('public'), true);
    // Single soft ping = 1 note * 2 oscillators = 2
    assert.equal(env.ctx.oscillatorStarts - startsBeforePublic, 2);

    // Drain all alert voices and confirm every ephemeral node disconnects
    env.advanceTo(2.0);
    const totalDisconnects = env.nodes.reduce((sum, n) => sum + n.disconnectCalls, 0);
    assert.equal(
      env.nodes.length - totalDisconnects,
      9,
      'all ephemeral chat alert voice nodes must disconnect onended',
    );

    // Suspending AudioContext suppresses chat alerts until resumed
    audio.suspend();
    const startsWhileSuspended = env.ctx.oscillatorStarts;
    assert.equal(audio.playChatAlert('dm'), false);
    assert.equal(env.ctx.oscillatorStarts, startsWhileSuspended);
  });
});

test('footsteps, chimes, and NPC ambience remain audible when Park music is muted and route reverb per bus', () => {
  const { withMockWindow } = createMockAudioEnv();
  withMockWindow((env) => {
    const audio = createCocoAudio();
    const bridge = speakers.find((s) => s.id === 'spk-bridge-south');
    assert.ok(bridge, 'expected spk-bridge-south');
    const listener = { x: bridge.x, north: bridge.north, floor: bridge.floor, yaw: 0 };
    const nearbyNpc = {
      def: { id: 'npc-guitar-1', role: 'guitarist', name: 'Hector' },
      x: bridge.x + 1,
      north: bridge.north,
      floor: bridge.floor,
    };

    audio.unlock();
    const bgmBus = env.gainNodes[1];
    const npcBus = env.gainNodes[2];
    const sfxBus = env.gainNodes[3];
    const bgmReverbSend = env.gainNodes[5];
    const sfxReverbSend = env.gainNodes[6];

    // Muting Park music prevents BGM theme step scheduling.
    audio.setMuted(true);
    const startsBeforeMutedBgm = env.ctx.oscillatorStarts;
    audio.update(0.1, listener, []);
    assert.equal(
      env.ctx.oscillatorStarts,
      startsBeforeMutedBgm,
      'muted Park music must not schedule theme oscillators',
    );

    // Footsteps still play while Park music is muted and connect to sfxBus + sfxReverbSend.
    const countBufferSources = () =>
      env.nodes.filter((n) => n.kind === 'AudioBufferSourceNode').length;
    const startsBeforeStep = env.ctx.oscillatorStarts;
    const buffersBeforeStep = countBufferSources();
    audio.stepMovement(1.0, 'Plaza', false);
    assert.ok(env.ctx.oscillatorStarts > startsBeforeStep, 'footstep thump must play while muted');
    assert.ok(countBufferSources() > buffersBeforeStep, 'footstep noise must play while muted');

    // Chimes and bells still play while Park music is muted.
    const startsBeforeBell = env.ctx.oscillatorStarts;
    audio.playBell();
    assert.ok(env.ctx.oscillatorStarts > startsBeforeBell, 'playBell must play while muted');

    // NPC ambience still plays while Park music is muted.
    const startsBeforeNpc = env.ctx.oscillatorStarts;
    audio.update(0.1, listener, [nearbyNpc]);
    env.advanceTo(0.5);
    audio.update(0.1, listener, [nearbyNpc]);
    assert.ok(env.ctx.oscillatorStarts > startsBeforeNpc, 'NPC ambience must play while muted');

    // Verify SFX and NPC panners send reverb to sfxReverbSend, not bgmReverbSend.
    const sfxOrNpcPanners = env.panners.filter(
      (p) => p.connections.has(sfxBus) || p.connections.has(npcBus),
    );
    assert.ok(sfxOrNpcPanners.length >= 2, 'expected both sfxBus and npcBus panners');
    for (const p of sfxOrNpcPanners) {
      const sendNode = [...p.connections].find(
        (n) => n.kind === 'GainNode' && n !== sfxBus && n !== npcBus,
      );
      assert.ok(sendNode?.connections.has(sfxReverbSend), 'SFX/NPC reverb must hit sfxReverbSend');
      assert.ok(
        !sendNode?.connections.has(bgmReverbSend),
        'SFX/NPC reverb must not hit bgmReverbSend',
      );
    }

    // Unmute Park music: BGM schedules oscillators and routes reverb through bgmReverbSend.
    audio.setMuted(false);
    const startsBeforeUnmutedBgm = env.ctx.oscillatorStarts;
    env.advanceTo(1.0);
    audio.update(0.2, listener, []);
    assert.ok(
      env.ctx.oscillatorStarts > startsBeforeUnmutedBgm,
      'unmuted Park music must schedule theme oscillators',
    );
    const bgmPanners = env.panners.filter((p) => p.connections.has(bgmBus));
    assert.ok(bgmPanners.length >= 1, 'expected bgmBus panner');
    for (const p of bgmPanners) {
      const sendNode = [...p.connections].find((n) => n.kind === 'GainNode' && n !== bgmBus);
      assert.ok(sendNode?.connections.has(bgmReverbSend), 'BGM reverb must hit bgmReverbSend');
      assert.ok(!sendNode?.connections.has(sfxReverbSend), 'BGM reverb must not hit sfxReverbSend');
    }

    // Zeroing musicVolume skips BGM scheduling; zeroing sfxVolume skips SFX and NPC scheduling.
    audio.setMusicVolume(0);
    env.advanceTo(2.0);
    const startsWithZeroMusic = env.ctx.oscillatorStarts;
    audio.update(0.2, listener, []);
    assert.equal(
      env.ctx.oscillatorStarts,
      startsWithZeroMusic,
      'musicVolume=0 must skip BGM theme oscillator scheduling',
    );

    audio.setSfxVolume(0);
    const startsWithZeroSfx = env.ctx.oscillatorStarts;
    const buffersWithZeroSfx = countBufferSources();
    audio.stepMovement(1.0, 'Plaza', false);
    audio.playBell();
    env.advanceTo(5.0);
    audio.update(0.2, listener, [nearbyNpc]);
    assert.equal(
      env.ctx.oscillatorStarts,
      startsWithZeroSfx,
      'sfxVolume=0 must skip SFX and NPC oscillator scheduling',
    );
    assert.equal(
      countBufferSources(),
      buffersWithZeroSfx,
      'sfxVolume=0 must skip footstep buffer source scheduling',
    );
  });
});

test('marimba NPC ambience schedules dual-partial waveforms, 3.98 harmonic ratio, and full onended disconnection', () => {
  const { withMockWindow } = createMockAudioEnv();
  withMockWindow((env) => {
    const audio = createCocoAudio();
    const listener = { x: 0, north: 0, floor: 0, yaw: 0 };
    const meetingNpc = {
      def: { id: 'npc-meeting-marimba', role: 'planner', name: 'Elena' },
      x: 1,
      north: 0,
      floor: 0,
    };

    audio.unlock();
    audio.setMuted(true);

    // First update initializes the NPC timer in [0, 0.35); advancing to 0.4 guarantees
    // triggerNpcPhrase fires exactly once (meeting phrase interval is 2.2s).
    audio.update(0.1, listener, [meetingNpc]);
    env.advanceTo(0.4);
    audio.update(0.1, listener, [meetingNpc]);

    const oscs = env.nodes.filter((n) => n.kind === 'OscillatorNode');
    assert.equal(oscs.length, 2, 'playMarimba must allocate fundamental and overtone oscillators');

    const [fundamental, overtone] = oscs;
    assert.equal(fundamental.type, 'sine', 'marimba fundamental must use sine waveform');
    assert.equal(overtone.type, 'triangle', 'marimba overtone must use triangle waveform');

    const f1 = fundamental.frequency.events.find((e) => e.method === 'setValueAtTime')?.value;
    const f2 = overtone.frequency.events.find((e) => e.method === 'setValueAtTime')?.value;
    assert.ok(f1 > 0, 'expected positive fundamental frequency');
    assert.ok(
      Math.abs(f2 / f1 - 3.98) < 1e-9,
      `expected 3.98 harmonic ratio, got ${f2 / f1} (${f2} / ${f1})`,
    );

    // Overtone ends earlier (startTime + 0.09) than fundamental (startTime + 0.35 + 0.03)
    // and must disconnect independently before the fundamental finishes.
    assert.ok(
      overtone.stopTime < fundamental.stopTime,
      'overtone partial must stop before fundamental partial',
    );
    env.advanceTo(overtone.stopTime + 0.01);
    assert.equal(overtone.disconnectCalls, 1, 'overtone oscillator must disconnect onended');
    assert.equal(
      fundamental.disconnectCalls,
      0,
      'fundamental oscillator must remain connected until its own stopTime',
    );

    // Advance past fundamental end and verify every ephemeral voice node is disconnected.
    env.advanceTo(fundamental.stopTime + 0.1);
    assert.equal(fundamental.disconnectCalls, 1, 'fundamental oscillator must disconnect onended');
    const totalDisconnects = env.nodes.reduce((sum, n) => sum + n.disconnectCalls, 0);
    const livePanners = env.panners.filter((p) => p.disconnectCalls === 0).length;
    assert.equal(
      env.nodes.length - totalDisconnects,
      9 + 2 * livePanners,
      'all ephemeral marimba voice nodes must disconnect onended',
    );
  });
});

test('playHandRaiseAlert plays a two-note celesta chime on alertBus when running and returns false when locked or suspended', () => {
  const { withMockWindow } = createMockAudioEnv();
  withMockWindow((env) => {
    const audio = createCocoAudio();

    // Before unlock, AudioContext and alertBus do not exist -> returns false.
    assert.equal(audio.playHandRaiseAlert(), false);

    audio.unlock();
    audio.setMuted(true);
    const oscCountBefore = env.ctx.oscillatorStarts;
    assert.equal(
      audio.playHandRaiseAlert(),
      true,
      'hand-raise chime should play on alertBus even when park music is muted',
    );
    assert.ok(
      env.ctx.oscillatorStarts > oscCountBefore,
      'expected celesta oscillators scheduled for two-note hand-raise chime',
    );

    const oscs = env.nodes.filter((n) => n.kind === 'OscillatorNode');
    const freqs = oscs.map(
      (n) => n.frequency.events.find((e) => e.method === 'setValueAtTime')?.value,
    );
    assert.ok(freqs.includes(523.25), 'expected first celesta note (523.25 Hz)');
    assert.ok(freqs.includes(659.25), 'expected second celesta note (659.25 Hz)');

    // When AudioContext is suspended, playHandRaiseAlert returns false without scheduling.
    audio.suspend();
    const oscCountWhileSuspended = env.ctx.oscillatorStarts;
    assert.equal(audio.playHandRaiseAlert(), false);
    assert.equal(env.ctx.oscillatorStarts, oscCountWhileSuspended);
  });
});

test('playPresenceAlert plays a soft celesta chime on alertBus for join and leave while respecting autoplay and mute', () => {
  const { withMockWindow } = createMockAudioEnv();
  withMockWindow((env) => {
    const audio = createCocoAudio();

    // Before unlock, AudioContext and alertBus do not exist -> returns false.
    assert.equal(audio.playPresenceAlert('join'), false);
    assert.equal(audio.playPresenceAlert('leave'), false);

    audio.unlock();
    audio.setMuted(true);

    const oscCountBeforeJoin = env.ctx.oscillatorStarts;
    assert.equal(
      audio.playPresenceAlert('join'),
      true,
      'presence join chime should play on alertBus even when park music is muted',
    );
    assert.ok(env.ctx.oscillatorStarts > oscCountBeforeJoin);

    const oscCountBeforeLeave = env.ctx.oscillatorStarts;
    assert.equal(
      audio.playPresenceAlert('leave'),
      true,
      'presence leave chime should play on alertBus even when park music is muted',
    );
    assert.ok(env.ctx.oscillatorStarts > oscCountBeforeLeave);

    const oscs = env.nodes.filter((n) => n.kind === 'OscillatorNode');
    const freqs = oscs.map(
      (n) => n.frequency.events.find((e) => e.method === 'setValueAtTime')?.value,
    );
    assert.ok(freqs.includes(783.99), 'expected join celesta note (783.99 Hz)');
    assert.ok(freqs.includes(523.25), 'expected leave celesta note (523.25 Hz)');

    // When AudioContext is suspended, playPresenceAlert returns false without scheduling.
    audio.suspend();
    const oscCountWhileSuspended = env.ctx.oscillatorStarts;
    assert.equal(audio.playPresenceAlert('join'), false);
    assert.equal(audio.playPresenceAlert('leave'), false);
    assert.equal(env.ctx.oscillatorStarts, oscCountWhileSuspended);
  });
});

test('evaluateSpeakersInto matches reference projection across speaker positions, yaws, floor offsets, and overlapping themes', () => {
  function referenceEvaluateSpeakers(listener, speakerList) {
    const angle = listener.yaw ?? 0;
    const rightX = Math.cos(angle);
    const rightN = -Math.sin(angle);
    const themeWeight = {};
    const themePanSum = {};
    let nearestDist = Infinity;
    let nearestSpk = null;

    for (const spk of speakerList) {
      const dx = spk.x - listener.x;
      const dn = spk.north - listener.north;
      const df = (spk.floor - listener.floor) * 2.0;
      const d = Math.hypot(dx, dn, df);
      const radius = spk.radius ?? 7.0;
      const refDist = spk.refDist ?? 1.5;
      const atten = speakerAttenuation(d, radius, refDist);
      if (atten <= 0) continue;

      if (d < nearestDist) {
        nearestDist = d;
        nearestSpk = spk;
      }

      const horiz = Math.max(0.01, Math.hypot(dx, dn));
      const panRatio = (dx * rightX + dn * rightN) / horiz;
      const w = atten * (spk.volume ?? 1.0);
      const pan = panRatio * Math.min(0.65, (d / Math.max(0.5, refDist * 1.6)) * 0.65);
      themeWeight[spk.theme] = (themeWeight[spk.theme] ?? 0) + w;
      themePanSum[spk.theme] = (themePanSum[spk.theme] ?? 0) + pan * w;
    }

    const ranked = Object.entries(themeWeight).sort((a, b) => b[1] - a[1]);
    const top2 = ranked.slice(0, 2);
    const totalW = top2.reduce((acc, [, w]) => acc + w, 0);
    return {
      top2,
      totalW,
      presence: Math.min(1.0, totalW),
      themePanSum,
      activeSpeaker: nearestSpk?.name ?? '',
      activeTheme: nearestSpk?.theme ?? '',
    };
  }

  function assertEvalParity(actual, expected, label) {
    assert.equal(actual.activeSpeaker, expected.activeSpeaker, `${label}: activeSpeaker`);
    assert.equal(actual.activeTheme, expected.activeTheme, `${label}: activeTheme`);
    assert.ok(
      Math.abs(actual.totalW - expected.totalW) < 1e-12,
      `${label}: totalW ${actual.totalW} !== ${expected.totalW}`,
    );
    assert.ok(
      Math.abs(actual.presence - expected.presence) < 1e-12,
      `${label}: presence ${actual.presence} !== ${expected.presence}`,
    );
    assert.equal(actual.top2.length, expected.top2.length, `${label}: top2 length`);
    for (let i = 0; i < expected.top2.length; i++) {
      assert.equal(actual.top2[i][0], expected.top2[i][0], `${label}: top2[${i}] theme`);
      assert.ok(
        Math.abs(actual.top2[i][1] - expected.top2[i][1]) < 1e-12,
        `${label}: top2[${i}] weight`,
      );
    }
    const actualPanKeys = Object.keys(actual.themePanSum).sort();
    const expectedPanKeys = Object.keys(expected.themePanSum).sort();
    assert.deepEqual(actualPanKeys, expectedPanKeys, `${label}: themePanSum keys`);
    for (const k of expectedPanKeys) {
      assert.ok(
        Math.abs(actual.themePanSum[k] - expected.themePanSum[k]) < 1e-12,
        `${label}: themePanSum[${k}]`,
      );
    }
  }

  // Test across real park speakers with offsets, yaws, and vertical floor deltas
  const sampleSpeakers = [speakers[0], speakers[Math.floor(speakers.length / 2)], speakers.at(-1)];
  const offsets = [
    { dx: 0, dn: 0, df: 0, yaw: 0 },
    { dx: 2.1, dn: -1.3, df: 0, yaw: Math.PI / 3 },
    { dx: -3.4, dn: 1.9, df: 0.75, yaw: -Math.PI * 0.7 },
    { dx: 1.0, dn: 0.5, df: 3.6, yaw: 0.5 },
    { dx: 12.0, dn: 0, df: 0, yaw: 0 },
  ];
  for (const spk of sampleSpeakers) {
    for (const off of offsets) {
      const listener = {
        x: spk.x + off.dx,
        north: spk.north + off.dn,
        floor: spk.floor + off.df,
        yaw: off.yaw,
      };
      assertEvalParity(
        evalSpeakers(listener, speakers),
        referenceEvaluateSpeakers(listener, speakers),
        `${spk.id} (${off.dx},${off.dn},${off.df})`,
      );
    }
  }

  // Test overlapping speakers across 3 known themes + duplicate theme aggregation
  const syntheticKnown = [
    { name: 'Plaza A', theme: 'plaza_fiesta', x: 1.5, north: 0, floor: 0, radius: 7, refDist: 1.5 },
    {
      name: 'Plaza B',
      theme: 'plaza_fiesta',
      x: -2.0,
      north: 1.0,
      floor: 0,
      radius: 7,
      refDist: 1.5,
    },
    { name: 'Cafe A', theme: 'cafe_bolero', x: 0.5, north: 2.2, floor: 0, radius: 7, refDist: 1.5 },
    {
      name: 'Cenote A',
      theme: 'cenote_mystic',
      x: -3.5,
      north: -1.5,
      floor: 0.5,
      radius: 7,
      refDist: 1.5,
    },
  ];
  const centerListener = { x: 0, north: 0, floor: 0, yaw: 0.4 };
  assertEvalParity(
    evalSpeakers(centerListener, syntheticKnown),
    referenceEvaluateSpeakers(centerListener, syntheticKnown),
    'overlapping 3 known themes',
  );

  // Unknown theme keys are ignored for weight/pan accumulation without throwing,
  // while still reporting the nearest speaker name and theme.
  const unknownThemeSpeakers = [
    {
      name: 'Unknown 1',
      theme: 'unknown_theme_alpha',
      x: 1.2,
      north: 0.4,
      floor: 0,
      radius: 7,
      refDist: 1.5,
    },
  ];
  const unknownResult = evalSpeakers(centerListener, unknownThemeSpeakers);
  assert.deepEqual(unknownResult.top2, []);
  assert.equal(unknownResult.totalW, 0);
  assert.equal(unknownResult.presence, 0);
  assert.deepEqual(unknownResult.themePanSum, {});
  assert.equal(unknownResult.activeSpeaker, 'Unknown 1');
  assert.equal(unknownResult.activeTheme, 'unknown_theme_alpha');
});

test('update() preserves stationary crossfade smoothing, stereo pan, moving-NPC 0.08s cadence, top-3 NPC limit, and post-suspend pose reset', () => {
  const { withMockWindow } = createMockAudioEnv();
  const originalRandom = Math.random;
  Math.random = () => 0;
  try {
    withMockWindow((env) => {
      const audio = createCocoAudio();
      audio.unlock();

      const spk = speakers.find((s) => s.theme === 'plaza_fiesta') || speakers[0];
      // Stand stationary to the left of the speaker so speaker is to the listener's right (+pan)
      const stationaryListener = {
        x: spk.x - 2.2,
        north: spk.north,
        floor: spk.floor,
        yaw: 0,
      };
      const dt = 1 / 60;

      // Run 20 stationary frames: pose is unchanged after frame 0, yet gain smoothing & note scheduling must continue
      for (let f = 0; f < 20; f++) {
        env.advanceTo(f * dt);
        audio.update(dt, stationaryListener, []);
      }
      assert.equal(audio.activeSpeaker, spk.name);
      assert.equal(audio.activeTheme, spk.theme);
      assert.ok(
        env.pannerUsageEvents.length > 0,
        'stationary listener near speaker must smooth gain up and schedule notes',
      );
      assert.ok(
        env.pannerUsageEvents.some((e) => e.pan > 0.1),
        'speaker to the right of stationary listener must produce positive stereo pan',
      );

      // Suspend and unlock at the EXACT same coordinates -> must immediately re-evaluate speaker on next update
      audio.suspend();
      assert.equal(audio.activeSpeaker, '');
      assert.equal(audio.activeTheme, '');
      audio.unlock();
      env.advanceTo(2.0);
      audio.update(dt, stationaryListener, []);
      assert.equal(
        audio.activeSpeaker,
        spk.name,
        'activeSpeaker must be restored immediately after suspend/unlock at identical coordinates',
      );
      assert.equal(audio.activeTheme, spk.theme);

      // Mute BGM so only NPC proximity voices schedule oscillators/buffers
      audio.setMuted(true);
      const quietListener = { x: 999, north: 999, floor: 0, yaw: 0 };
      const movingNpc = {
        def: { id: 'npc-walker', prop: 'guitar' },
        x: 999 + 10.0, // starts outside 4.5m bubble
        north: 999,
        floor: 0,
      };
      env.advanceTo(3.0);
      audio.update(dt, quietListener, [movingNpc]);
      const oscBeforeNpcApproach = env.ctx.oscillatorStarts;

      // Move NPC inside 4.5m bubble while listener remains completely stationary
      movingNpc.x = 999 + 1.5;
      for (let f = 1; f <= 6; f++) {
        env.advanceTo(3.0 + f * dt);
        audio.update(dt, quietListener, [movingNpc]);
      }
      assert.ok(
        env.ctx.oscillatorStarts > oscBeforeNpcApproach,
        'moving NPC entering 4.5m bubble must trigger within 0.08s cadence even when listener is stationary',
      );

      // Verify only the 3 nearest of 5 in-range NPCs trigger
      const fiveNpcs = [
        { def: { id: 'npc-far-5', prop: 'coffee' }, x: 999 + 3.2, north: 999, floor: 0 },
        { def: { id: 'npc-near-2', role: 'planner' }, x: 999 + 1.2, north: 999, floor: 0 },
        { def: { id: 'npc-far-4', prop: 'coffee' }, x: 999 + 2.8, north: 999, floor: 0 },
        { def: { id: 'npc-near-1', role: 'planner' }, x: 999 + 0.7, north: 999, floor: 0 },
        { def: { id: 'npc-near-3', role: 'planner' }, x: 999 + 1.8, north: 999, floor: 0 },
      ];
      // Clear previous NPC timers by moving listener slightly (fresh pose)
      const countBuffers = () => env.nodes.filter((n) => n.kind === 'AudioBufferSourceNode').length;
      const buffersBefore = countBuffers();
      env.advanceTo(5.0);
      audio.update(dt, { x: 999.01, north: 999, floor: 0, yaw: 0 }, fiveNpcs);
      assert.equal(
        countBuffers(),
        buffersBefore,
        '4th and 5th farther coffee NPCs must not trigger when 3 closer NPCs fill the top-3 slots',
      );
    });
  } finally {
    Math.random = originalRandom;
  }
});

test('600 stationary update() frames with activeLeases and 57 NPCs allocate near-zero steady-state heap bytes', () => {
  // Run in an isolated --expose-gc --no-concurrent-recompilation subprocess so GC and V8 JIT
  // compilation are deterministic and earlier mock-AudioContext tests do not pollute V8 inline
  // caches across 20+ distinct mock classes.
  const audioUrl = new URL('../src/audio.js', import.meta.url).href;
  const script = `
    import { createCocoAudio } from ${JSON.stringify(audioUrl)};

    function makeParam(initial = 0) {
      let val = initial;
      return {
        get value() { return val; },
        set value(v) { val = v; },
        setValueAtTime(v) { val = v; },
        linearRampToValueAtTime(v) { val = v; },
        exponentialRampToValueAtTime(v) { val = v; },
        setTargetAtTime(v) { val = v; },
      };
    }
    class MockNode {
      connect(dest) { return dest; }
      disconnect() {}
    }
    let ctxRef = null;
    class MockAudioContext {
      constructor() {
        this.currentTime = 0;
        this.sampleRate = 48000;
        this.state = 'running';
        this.destination = new MockNode();
        ctxRef = this;
      }
      addEventListener() {}
      resume() { this.state = 'running'; return Promise.resolve(); }
      suspend() { this.state = 'suspended'; return Promise.resolve(); }
      createBuffer(channels, length, rate) {
        const data = Array.from({ length: channels }, () => new Float32Array(length));
        return { numberOfChannels: channels, length, sampleRate: rate, getChannelData: (ch) => data[ch] };
      }
      createDynamicsCompressor() {
        const n = new MockNode();
        n.threshold = makeParam(-24); n.knee = makeParam(30); n.ratio = makeParam(12);
        n.attack = makeParam(0.003); n.release = makeParam(0.25);
        return n;
      }
      createConvolver() { const n = new MockNode(); n.buffer = null; return n; }
      createGain() { const n = new MockNode(); n.gain = makeParam(1); return n; }
      createBiquadFilter() {
        const n = new MockNode();
        n.type = 'lowpass'; n.frequency = makeParam(350); n.Q = makeParam(1); n.gain = makeParam(0);
        return n;
      }
      createOscillator() {
        const n = new MockNode();
        n.type = 'sine'; n.frequency = makeParam(440); n.detune = makeParam(0);
        n.onended = null; n.start = () => {}; n.stop = () => {};
        return n;
      }
      createBufferSource() {
        const n = new MockNode();
        n.buffer = null; n.playbackRate = makeParam(1);
        n.onended = null; n.start = () => {}; n.stop = () => {};
        return n;
      }
      createStereoPanner() { const n = new MockNode(); n.pan = makeParam(0); return n; }
    }
    globalThis.window = { AudioContext: MockAudioContext };

    const audio = createCocoAudio();
    audio.unlock();
    // Keep one active lease alive throughout the stationary measurement to exercise reclaimStaleLeases()
    audio.playNotes([440], 'celesta', 0.05, 10000);

    const agents = Array.from({ length: 57 }, (_, i) => ({
      def: { id: 'npc-bench-' + i, prop: i % 2 === 0 ? 'guitar' : 'coffee', role: 'villager' },
      x: 500 + i * 3,
      north: 500 + (i % 7) * 4,
      floor: 0,
    }));
    const listener = { x: 999, north: 999, floor: 0, yaw: 0 };
    const dt = 1 / 60;

    for (let i = 0; i < 6000; i++) {
      ctxRef.currentTime += dt;
      audio.update(dt, listener, agents);
    }

    globalThis.gc();
    const heapBefore = process.memoryUsage().heapUsed;
    for (let i = 0; i < 600; i++) {
      ctxRef.currentTime += dt;
      audio.update(dt, listener, agents);
    }
    const heapAfter = process.memoryUsage().heapUsed;
    process.stdout.write(String(heapAfter - heapBefore));
  `;

  const output = execFileSync(
    process.execPath,
    ['--expose-gc', '--no-concurrent-recompilation', '--input-type=module', '-e', script],
    {
      encoding: 'utf8',
    },
  );
  const heapDelta = Number(output.trim());
  assert.ok(Number.isFinite(heapDelta), `expected finite heap delta, got ${output}`);
  assert.ok(
    heapDelta < 256 * 1024,
    `expected near-zero steady-state heap churn over 600 stationary frames (< 256 KB), got ${heapDelta} B`,
  );
});

test('setVoiceDucking ramps only BGM dry and reverb buses with fast attack and gentle release', () => {
  const { withMockWindow } = createMockAudioEnv();
  withMockWindow(({ gainNodes }) => {
    const audio = createCocoAudio();
    assert.equal(audio.voiceDucking, false);
    audio.unlock();

    const master = gainNodes[0];
    const bgmBus = gainNodes[1];
    const npcBus = gainNodes[2];
    const sfxBus = gainNodes[3];
    const alertBus = gainNodes[4];
    const bgmReverbSend = gainNodes[5];
    const sfxReverbSend = gainNodes[6];

    // Engage ducking -> fast 0.08 s attack to 0.34 * 1 * VOICE_DUCK_GAIN
    assert.equal(audio.setVoiceDucking(true), true);
    assert.equal(audio.voiceDucking, true);
    assert.equal(bgmBus.gain.targets.length, 1);
    assert.equal(bgmReverbSend.gain.targets.length, 1);
    assert.ok(Math.abs(bgmBus.gain.targets[0].target - 0.34 * VOICE_DUCK_GAIN) < 1e-6);
    assert.equal(bgmBus.gain.targets[0].constant, VOICE_DUCK_ATTACK_SEC);
    assert.ok(Math.abs(bgmReverbSend.gain.targets[0].target - 0.34 * VOICE_DUCK_GAIN) < 1e-6);
    assert.equal(bgmReverbSend.gain.targets[0].constant, VOICE_DUCK_ATTACK_SEC);

    // Calling setVoiceDucking(true) again is a no-op
    assert.equal(audio.setVoiceDucking(true), true);
    assert.equal(bgmBus.gain.targets.length, 1);

    // Non-BGM buses remain untouched
    assert.equal(master.gain.targets.length, 0);
    assert.equal(npcBus.gain.targets.length, 0);
    assert.equal(sfxBus.gain.targets.length, 0);
    assert.equal(alertBus.gain.targets.length, 0);
    assert.equal(sfxReverbSend.gain.targets.length, 0);

    // Release ducking -> gentle 0.35 s release back to full 0.34
    assert.equal(audio.setVoiceDucking(false), false);
    assert.equal(audio.voiceDucking, false);
    assert.equal(bgmBus.gain.targets.length, 2);
    assert.equal(bgmReverbSend.gain.targets.length, 2);
    assert.ok(Math.abs(bgmBus.gain.targets[1].target - 0.34) < 1e-6);
    assert.equal(bgmBus.gain.targets[1].constant, VOICE_DUCK_RELEASE_SEC);
    assert.ok(Math.abs(bgmReverbSend.gain.targets[1].target - 0.34) < 1e-6);
    assert.equal(bgmReverbSend.gain.targets[1].constant, VOICE_DUCK_RELEASE_SEC);
  });
});

test('setVoiceDucking respects setMuted, setMusicVolume, zero volume, and pre-unlock state', () => {
  const { withMockWindow } = createMockAudioEnv();
  withMockWindow(({ gainNodes }) => {
    // Ducking enabled before unlock initializes BGM buses directly at ducked gain
    const audio = createCocoAudio();
    audio.setMusicVolume(0.5);
    assert.equal(audio.setVoiceDucking(true), true);
    audio.unlock();

    const bgmBus = gainNodes[1];
    const bgmReverbSend = gainNodes[5];
    assert.ok(Math.abs(bgmBus.gain.value - 0.34 * 0.5 * VOICE_DUCK_GAIN) < 1e-6);
    assert.ok(Math.abs(bgmReverbSend.gain.value - 0.34 * 0.5 * VOICE_DUCK_GAIN) < 1e-6);

    // Adjusting music volume while ducked keeps ducking multiplier applied
    audio.setMusicVolume(0.8);
    assert.ok(Math.abs(bgmBus.gain.value - 0.34 * 0.8 * VOICE_DUCK_GAIN) < 1e-6);
    assert.ok(Math.abs(bgmReverbSend.gain.value - 0.34 * 0.8 * VOICE_DUCK_GAIN) < 1e-6);

    // Muting while ducked drops BGM to 0; releasing ducking while muted must NOT unmute
    audio.setMuted(true);
    assert.equal(bgmBus.gain.value, 0);
    assert.equal(bgmReverbSend.gain.value, 0);
    const targetsWhileMuted = bgmBus.gain.targets.length;
    audio.setVoiceDucking(false);
    assert.equal(audio.voiceDucking, false);
    assert.equal(bgmBus.gain.value, 0);
    assert.equal(bgmReverbSend.gain.value, 0);
    assert.equal(bgmBus.gain.targets.length, targetsWhileMuted);

    // Unmuting restores full unducked volume
    audio.setMuted(false);
    assert.ok(Math.abs(bgmBus.gain.value - 0.34 * 0.8) < 1e-6);
    assert.ok(Math.abs(bgmReverbSend.gain.value - 0.34 * 0.8) < 1e-6);

    // Re-engaging ducking while muted then unmuting restores ducked volume
    audio.setMuted(true);
    audio.setVoiceDucking(true);
    audio.setMuted(false);
    assert.ok(Math.abs(bgmBus.gain.value - 0.34 * 0.8 * VOICE_DUCK_GAIN) < 1e-6);
    assert.ok(Math.abs(bgmReverbSend.gain.value - 0.34 * 0.8 * VOICE_DUCK_GAIN) < 1e-6);

    // With musicVolume === 0, releasing ducking keeps BGM at 0.0
    audio.setMusicVolume(0);
    assert.equal(bgmBus.gain.value, 0);
    audio.setVoiceDucking(false);
    assert.equal(bgmBus.gain.value, 0);
    assert.equal(bgmReverbSend.gain.value, 0);
  });
});

test('playNpcTalkChime synthesizes all 13 NPC sound kinds and releases pooled panners cleanly on ended', () => {
  const { withMockWindow } = createMockAudioEnv();
  const allKinds = [
    'guitar',
    'violin',
    'trumpet',
    'accordion',
    'singer',
    'maracas',
    'coffee',
    'conductor',
    'market',
    'crystal',
    'lantern',
    'coach',
    'meeting',
  ];

  withMockWindow(({ nodes, panners, scheduled, advanceTo }) => {
    const audio = createCocoAudio();
    audio.unlock();
    let t = 0;

    const signatures = new Map();
    for (const kind of allKinds) {
      const nodesBefore = nodes.length;
      const scheduledBefore = scheduled.length;
      audio.playNpcTalkChime(kind, 0.25);

      const addedSources = scheduled.slice(scheduledBefore);
      assert.ok(addedSources.length > 0, `expected audio sources scheduled for ${kind}`);

      const addedNodes = nodes.slice(nodesBefore);
      const oscTypes = addedNodes
        .filter((n) => n.kind === 'OscillatorNode')
        .map((n) => `${n.type}@${Math.round(n.frequency.events[0]?.value ?? n.frequency.value)}`);
      const bufCount = addedNodes.filter((n) => n.kind === 'AudioBufferSourceNode').length;
      signatures.set(kind, `${bufCount}:${oscTypes.join(',')}`);

      // Advance past voice duration so onended disconnects and returns the panner to the pool
      t += 2.5;
      advanceTo(t, { fireEnded: true });
      for (const src of addedSources) {
        assert.equal(src.disconnectCalls, 1, `expected ${kind} source to disconnect on ended`);
      }
    }

    // All 13 kinds should produce distinct synthesis signatures
    assert.equal(
      new Set(signatures.values()).size,
      allKinds.length,
      `expected 13 distinct talk chime signatures, got: ${JSON.stringify([...signatures.entries()])}`,
    );
    // Pooled panner reuse: sequential chimes should reuse a single panner
    assert.equal(panners.length, 1, 'sequential talk chimes must reuse the pooled sfx panner');
  });
});

test('playNpcTalkChime scales peak gains across all 13 sound kinds, clamps edge gainScale inputs, and skips allocation at zero gain', () => {
  const { withMockWindow } = createMockAudioEnv();
  const allKinds = [
    'guitar',
    'violin',
    'trumpet',
    'accordion',
    'singer',
    'maracas',
    'coffee',
    'conductor',
    'market',
    'crystal',
    'lantern',
    'coach',
    'meeting',
  ];

  withMockWindow(({ nodes, panners, scheduled, pannerUsageEvents, advanceTo }) => {
    const audio = createCocoAudio();
    audio.unlock();

    const extractPeakGains = (addedNodes) =>
      addedNodes
        .filter((n) => n.kind === 'GainNode')
        .flatMap((n) =>
          n.gain.events.filter((e) => e.method === 'linearRampToValueAtTime').map((e) => e.value),
        );

    let time = 0;

    // Zero and negative gainScale return early before allocating nodes or pooled panners
    const nodesBeforeZero = nodes.length;
    const schedBeforeZero = scheduled.length;
    const panBeforeZero = pannerUsageEvents.length;
    for (const kind of ['guitar', 'maracas', 'coffee', 'coach']) {
      audio.playNpcTalkChime(kind, 0.25, 0);
      audio.playNpcTalkChime(kind, -0.25, -0.5);
    }
    assert.equal(nodes.length, nodesBeforeZero, 'zero/negative gainScale must allocate zero nodes');
    assert.equal(
      scheduled.length,
      schedBeforeZero,
      'zero/negative gainScale must schedule zero sources',
    );
    assert.equal(
      pannerUsageEvents.length,
      panBeforeZero,
      'zero/negative gainScale must not acquire panners',
    );
    assert.equal(panners.length, 0, 'zero/negative gainScale must not allocate pooled panners');

    // Verify proportional peak gain scaling across all 13 sound kinds
    for (const kind of allKinds) {
      const fullStart = nodes.length;
      audio.playNpcTalkChime(kind, 0.25, 1);
      const fullPeaks = extractPeakGains(nodes.slice(fullStart));
      assert.ok(fullPeaks.length > 0, `expected gain envelopes for ${kind}`);
      time += 2.5;
      advanceTo(time, { fireEnded: true });

      const scaledStart = nodes.length;
      audio.playNpcTalkChime(kind, 0.25, 0.4);
      const scaledPeaks = extractPeakGains(nodes.slice(scaledStart));
      assert.equal(scaledPeaks.length, fullPeaks.length, `same envelope count for ${kind}`);
      for (let i = 0; i < fullPeaks.length; i++) {
        assert.ok(
          Math.abs(scaledPeaks[i] - fullPeaks[i] * 0.4) < 1e-6,
          `${kind} peak[${i}] expected ${fullPeaks[i] * 0.4}, got ${scaledPeaks[i]}`,
        );
      }
      time += 2.5;
      advanceTo(time, { fireEnded: true });
    }

    // Clamping (>1 -> 1) and non-finite fallback (NaN, +/-Infinity, undefined -> 1)
    const refStart = nodes.length;
    audio.playNpcTalkChime('coffee', 0.1, 1);
    const refPeaks = extractPeakGains(nodes.slice(refStart));
    time += 2.5;
    advanceTo(time, { fireEnded: true });

    for (const edgeScale of [
      2.5,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      undefined,
    ]) {
      const start = nodes.length;
      audio.playNpcTalkChime('coffee', 0.1, edgeScale);
      const peaks = extractPeakGains(nodes.slice(start));
      assert.equal(peaks.length, refPeaks.length);
      for (let i = 0; i < refPeaks.length; i++) {
        assert.ok(Number.isFinite(peaks[i]), `peak[${i}] must be finite for ${edgeScale}`);
        assert.ok(
          Math.abs(peaks[i] - refPeaks[i]) < 1e-6,
          `edge gainScale=${edgeScale} must resolve to 1`,
        );
      }
      time += 2.5;
      advanceTo(time, { fireEnded: true });
    }

    // Sequential chimes across all 13 kinds + edge cases must reuse a single pooled panner
    assert.equal(panners.length, 1, 'sequential chimes must reuse a single pooled panner');
  });
});

test('playAlebrijeSwoop pans wing sweep + celesta glide and cleans up nodes on ended', () => {
  const { withMockWindow } = createMockAudioEnv();
  withMockWindow(({ nodes, panners, scheduled, pannerUsageEvents, advanceTo }) => {
    const audio = createCocoAudio();
    audio.unlock();

    const nodesBefore = nodes.length;
    const scheduledBefore = scheduled.length;
    audio.playAlebrijeSwoop(-0.62);

    const addedNodes = nodes.slice(nodesBefore);
    const addedSources = scheduled.slice(scheduledBefore);
    const bufferSources = addedNodes.filter((n) => n.kind === 'AudioBufferSourceNode');
    const oscillators = addedNodes.filter((n) => n.kind === 'OscillatorNode');
    const filters = addedNodes.filter((n) => n.kind === 'BiquadFilterNode');

    assert.equal(bufferSources.length, 1, 'expected filtered noise wing sweep');
    assert.equal(filters.length, 1, 'expected bandpass filter on wing sweep');
    assert.equal(filters[0].type, 'bandpass');
    assert.ok(oscillators.length >= 4, 'expected bright celesta glide oscillators');
    assert.equal(panners.length, 1);
    assert.ok(
      Math.abs(pannerUsageEvents.at(-1).pan - -0.62) < 1e-6,
      'expected panner to receive requested stereo pan',
    );

    advanceTo(2.0, { fireEnded: true });
    for (const src of addedSources) {
      assert.equal(src.disconnectCalls, 1, 'expected swoop source to disconnect on ended');
    }

    // Subsequent swoop reuses the released panner with clamped pan
    audio.playAlebrijeSwoop(1.5);
    assert.equal(panners.length, 1, 'expected pooled panner reuse after cleanup');
    assert.ok(Math.abs(pannerUsageEvents.at(-1).pan - 0.85) < 1e-6, 'expected pan clamped to 0.85');
  });
});

test('playNpcTalkChime and playAlebrijeSwoop respect sfxVolume independently of BGM muted and handle locked AudioContext or null noiseBuffer', () => {
  // Locked / unavailable AudioContext must return cleanly without throwing
  const prevWindow = globalThis.window;
  globalThis.window = {};
  try {
    const lockedAudio = createCocoAudio();
    assert.doesNotThrow(() => lockedAudio.playNpcTalkChime('guitar', 0.2));
    assert.doesNotThrow(() => lockedAudio.playAlebrijeSwoop(-0.4));
  } finally {
    if (prevWindow === undefined) delete globalThis.window;
    else globalThis.window = prevWindow;
  }

  const { withMockWindow } = createMockAudioEnv();
  withMockWindow(({ scheduled, advanceTo }) => {
    const audio = createCocoAudio();
    audio.unlock();

    // BGM muted = true must NOT block SFX when sfxVolume > 0
    audio.setMuted(true);
    const beforeMuted = scheduled.length;
    audio.playNpcTalkChime('trumpet');
    audio.playAlebrijeSwoop(0.3);
    assert.ok(
      scheduled.length > beforeMuted,
      'SFX chimes and swoops must still play when BGM is muted and sfxVolume > 0',
    );
    advanceTo(3.0, { fireEnded: true });

    // sfxVolume = 0 must silence both even when BGM is unmuted
    audio.setMuted(false);
    audio.setSfxVolume(0);
    const beforeZeroSfx = scheduled.length;
    audio.playNpcTalkChime('guitar');
    audio.playAlebrijeSwoop(0.3);
    assert.equal(scheduled.length, beforeZeroSfx, 'sfxVolume=0 must suppress talk chime and swoop');
  });

  // Null noiseBuffer (mono noise createBuffer returns null) must not throw or leak panner leases
  const envNullNoise = createMockAudioEnv();
  envNullNoise.withMockWindow((env) => {
    const origCreateBuffer = globalThis.window.AudioContext.prototype.createBuffer;
    globalThis.window.AudioContext.prototype.createBuffer = function (channels, length, rate) {
      if (channels === 1) return null;
      return origCreateBuffer.call(this, channels, length, rate);
    };
    try {
      const audio = createCocoAudio();
      audio.unlock();
      assert.doesNotThrow(() => audio.playNpcTalkChime('coffee'));
      assert.doesNotThrow(() => audio.playNpcTalkChime('maracas'));
      assert.doesNotThrow(() => audio.playNpcTalkChime('coach'));
      assert.doesNotThrow(() => audio.playAlebrijeSwoop(-0.2));
      assert.ok(
        env.scheduled.length > 0,
        'celesta fallback should still play when noiseBuffer is null',
      );
      env.advanceTo(3.0, { fireEnded: true });
      // Verify panner was released and can be reused cleanly
      const pannerCountBefore = env.panners.length;
      audio.playAlebrijeSwoop(0.2);
      assert.equal(
        env.panners.length,
        pannerCountBefore,
        'panner lease must not leak when noiseBuffer is null',
      );
      assert.ok(env.ctx);
    } finally {
      globalThis.window.AudioContext.prototype.createBuffer = origCreateBuffer;
    }
  });
});

test('onNpcPhrase fires with (agent, soundKind, gainAmt), supports unsubscribe, and preserves zero steady-state allocations', () => {
  const { withMockWindow } = createMockAudioEnv();
  withMockWindow(({ advanceTo }) => {
    const audio = createCocoAudio();
    audio.unlock();

    const received = [];
    const unsubscribe = audio.onNpcPhrase((agent, kind, gain) => {
      received.push({ id: agent.def.id, kind, gain });
    });

    const npc = {
      def: { id: 'npc-phrase-1', sound: 'violin', prop: 'violin' },
      x: 999.5,
      north: 999,
      floor: 0,
    };
    const listener = { x: 999, north: 999, floor: 0, yaw: 0 };
    advanceTo(1.0);
    audio.update(0.1, listener, [npc]);
    advanceTo(2.0);
    audio.update(0.1, listener, [npc]);

    assert.ok(received.length >= 1, 'expected onNpcPhrase callback to fire for nearby NPC');
    assert.equal(received[0].id, 'npc-phrase-1');
    assert.equal(received[0].kind, 'violin');
    assert.ok(received[0].gain > 0.5 && received[0].gain <= 1);

    const countBeforeUnsub = received.length;
    unsubscribe();
    advanceTo(4.0);
    audio.update(0.1, listener, [npc]);
    assert.equal(received.length, countBeforeUnsub, 'unsubscribed listener must not fire');
  });

  // Verify near-zero steady-state heap allocations with onNpcPhrase attached
  const audioUrl = new URL('../src/audio.js', import.meta.url).href;
  const script = `
    import { createCocoAudio } from ${JSON.stringify(audioUrl)};

    function makeParam(initial = 0) {
      let val = initial;
      return {
        get value() { return val; },
        set value(v) { val = v; },
        setValueAtTime(v) { val = v; },
        linearRampToValueAtTime(v) { val = v; },
        exponentialRampToValueAtTime(v) { val = v; },
        setTargetAtTime(v) { val = v; },
      };
    }
    class MockNode {
      connect(dest) { return dest; }
      disconnect() {}
    }
    let ctxRef = null;
    class MockAudioContext {
      constructor() {
        this.currentTime = 0;
        this.sampleRate = 48000;
        this.state = 'running';
        this.destination = new MockNode();
        ctxRef = this;
      }
      addEventListener() {}
      resume() { this.state = 'running'; return Promise.resolve(); }
      suspend() { this.state = 'suspended'; return Promise.resolve(); }
      createBuffer(channels, length, rate) {
        const data = Array.from({ length: channels }, () => new Float32Array(length));
        return { numberOfChannels: channels, length, sampleRate: rate, getChannelData: (ch) => data[ch] };
      }
      createDynamicsCompressor() {
        const n = new MockNode();
        n.threshold = makeParam(-24); n.knee = makeParam(30); n.ratio = makeParam(12);
        n.attack = makeParam(0.003); n.release = makeParam(0.25);
        return n;
      }
      createConvolver() { const n = new MockNode(); n.buffer = null; return n; }
      createGain() { const n = new MockNode(); n.gain = makeParam(1); return n; }
      createBiquadFilter() {
        const n = new MockNode();
        n.type = 'lowpass'; n.frequency = makeParam(350); n.Q = makeParam(1); n.gain = makeParam(0);
        return n;
      }
      createOscillator() {
        const n = new MockNode();
        n.type = 'sine'; n.frequency = makeParam(440); n.detune = makeParam(0);
        n.onended = null; n.start = () => {}; n.stop = () => {};
        return n;
      }
      createBufferSource() {
        const n = new MockNode();
        n.buffer = null; n.playbackRate = makeParam(1);
        n.onended = null; n.start = () => {}; n.stop = () => {};
        return n;
      }
      createStereoPanner() { const n = new MockNode(); n.pan = makeParam(0); return n; }
    }
    globalThis.window = { AudioContext: MockAudioContext };

    const audio = createCocoAudio();
    audio.unlock();
    let pulses = 0;
    audio.onNpcPhrase((agent, _kind, gain) => {
      agent.phrasePulse = gain;
      pulses += 1;
    });

    const agents = Array.from({ length: 57 }, (_, i) => ({
      def: { id: 'npc-bench-' + i, prop: i % 2 === 0 ? 'guitar' : 'coffee', role: 'villager' },
      x: 500 + i * 3,
      north: 500 + (i % 7) * 4,
      floor: 0,
      phrasePulse: 0,
    }));
    const listener = { x: 999, north: 999, floor: 0, yaw: 0 };
    const dt = 1 / 60;

    for (let i = 0; i < 6000; i++) {
      ctxRef.currentTime += dt;
      audio.update(dt, listener, agents);
    }

    globalThis.gc();
    const heapBefore = process.memoryUsage().heapUsed;
    for (let i = 0; i < 600; i++) {
      ctxRef.currentTime += dt;
      audio.update(dt, listener, agents);
    }
    const heapAfter = process.memoryUsage().heapUsed;
    process.stdout.write(String(heapAfter - heapBefore + pulses * 0));
  `;

  const output = execFileSync(
    process.execPath,
    ['--expose-gc', '--no-concurrent-recompilation', '--input-type=module', '-e', script],
    { encoding: 'utf8' },
  );
  const heapDelta = Number(output.trim());
  assert.ok(Number.isFinite(heapDelta), `expected finite heap delta, got ${output}`);
  assert.ok(
    heapDelta < 256 * 1024,
    `expected near-zero steady-state heap churn with onNpcPhrase attached (< 256 KB), got ${heapDelta} B`,
  );
});

test('checkInteractions decouples station_bell and alebrije_swoop from ev.notes, replays cues after 42s, and pans sky sightings', () => {
  const hudSrc = readFileSync(new URL('../src/hud-session.js', import.meta.url), 'utf8');
  const fnMatch = hudSrc.match(/function checkInteractions\(\)\s*\{[\s\S]*?\n {2}\}/);
  assert.ok(fnMatch, 'expected checkInteractions() in src/hud-session.js');

  const swoopEvents = district.events.filter((ev) => ev.effect === 'alebrije_swoop');
  const bellEvents = district.events.filter((ev) => ev.effect === 'station_bell');
  assert.equal(swoopEvents.length, worldCounts.swoopEvents);
  assert.equal(bellEvents.length, worldCounts.bellEvents);

  let nowMs = 1000;
  const triggeredEvents = new Set();
  const eventCooldowns = new Map();
  const discoveredSpots = new Set();
  const spottedAlebrijes = new Set();
  const celebrations = [];
  const notesCalls = [];
  let bellCalls = 0;
  const swoopCalls = [];
  let nextSighting = null;

  const sandbox = {
    self: { x: 0, north: 0, floor: 0 },
    riding: null,
    sitting: false,
    photoMode: false,
    place: 'Plaza of Memories',
    events: district.events,
    spots: [],
    alebrijes: district.alebrijes,
    triggeredEvents,
    eventCooldowns,
    discoveredSpots,
    spottedAlebrijes,
    lastAlebrijeSpotCheckAt: -Infinity,
    manualSelectionOrigin: null,
    manualSelectionId: null,
    performance: { now: () => nowMs },
    regionAt: () => ['Plaza of Memories', 'Central plaza'],
    isEnclosedLocation,
    localizeEvent: (ev) => ({ title: ev.id, detail: ev.id }),
    localizeAlebrije: (def) => ({ name: def.name ?? def.id, lore: def.lore ?? '' }),
    persistJournalProgress: () => {},
    districtMap: { syncProgress: () => {} },
    world: {
      yaw: 0,
      pitch: 0,
      celebrate: (...args) => celebrations.push(args),
      setMood: () => {},
      alebrijes: {
        querySighting: () => nextSighting,
      },
      transit: { nearestBoardable: () => [] },
      npcs: { nearest: () => null, getAgents: () => [] },
    },
    playNotes: (...args) => notesCalls.push(args),
    playBell: () => {
      bellCalls += 1;
    },
    resolveStreetEventFeedback,
    playFeedbackAudio,
    ensureSpotFeedback: () =>
      Object.defineProperty({}, 'then', {
        value: (cb) => cb({ resolveStreetEventFeedback, playFeedbackAudio }),
      }),
    cocoAudio: {
      playNotes: (...args) => notesCalls.push(args),
      playBell: () => {
        bellCalls += 1;
      },
      playAlebrijeSwoop: (pan) => swoopCalls.push(pan),
    },
    showToast: () => {},
    announcer: { announcePolite: () => {} },
    t: (k) => k,
    nearestBench: () => null,
    setPrompt: () => {},
    benches: [],
    updatePlaceBadge: () => {},
    Math,
    Number,
    Set,
    Map,
    Infinity,
  };

  // Run only up to the end of section 3b (before candidate collection) by wrapping or running full function
  // Provide minimal stubs for section 4 candidate collection
  sandbox.world.npcs.nearestInRange = () => [];
  sandbox.world.npcs.getInRange = () => [];
  sandbox.benchesInRange = () => [];
  sandbox.findBenchesInRange = () => [];
  sandbox.getPlatformWarpCandidates = () => [];
  sandbox.syncActiveAction = () => {};
  sandbox.hudEl = {};
  sandbox.el = () => null;

  // Extract sections 2 and 3b by running checkInteractions with a short-circuit before section 4
  const recordMatch = hudSrc.match(/function recordAlebrijeSighting\([\s\S]*?\n {2}\}/);
  assert.ok(recordMatch, 'expected recordAlebrijeSighting() in src/hud-session.js');
  const idxSection4 = fnMatch[0].indexOf('// 4. Collect all in-range interaction candidates');
  assert.ok(idxSection4 > 0, 'expected section 4 marker in checkInteractions');
  const trimmedFn = `${fnMatch[0].slice(0, idxSection4)}\n  }`;
  const checkInteractions = vm.runInNewContext(
    `(() => {\n${recordMatch[0]}\nreturn (${trimmedFn});\n})()`,
    sandbox,
  );

  // Trigger all 7 alebrije_swoop events on first visit (including the 3 with ev.notes)
  for (const ev of swoopEvents) {
    const swoopsBefore = swoopCalls.length;
    const notesBefore = notesCalls.length;
    sandbox.self.x = ev.x - 1;
    sandbox.self.north = ev.north;
    sandbox.self.floor = ev.floor;
    nowMs += 100;
    checkInteractions();
    assert.equal(
      swoopCalls.length,
      swoopsBefore + 1,
      `first visit to ${ev.id} must invoke playAlebrijeSwoop(pan)`,
    );
    assert.ok(
      Number.isFinite(swoopCalls.at(-1)) && Math.abs(swoopCalls.at(-1)) <= 0.85,
      `expected bounded pan for ${ev.id}`,
    );
    if (ev.notes) {
      assert.equal(notesCalls.length, notesBefore + 1, `${ev.id} should still play ev.notes`);
    }
  }

  // Trigger all 5 station_bell events on first visit
  for (const ev of bellEvents) {
    const bellsBefore = bellCalls;
    const notesBefore = notesCalls.length;
    sandbox.self.x = ev.x;
    sandbox.self.north = ev.north;
    sandbox.self.floor = ev.floor;
    nowMs += 100;
    checkInteractions();
    assert.equal(bellsBefore + 1, bellCalls, `first visit to ${ev.id} must invoke playBell()`);
    assert.equal(notesCalls.length, notesBefore + 1, `${ev.id} should still play ev.notes`);
  }

  // Re-trigger one alebrije_swoop (with notes) and one station_bell after > 42s cooldown
  nowMs += 43_000;
  const revisitSwoop = swoopEvents.find((e) => e.id === 'evt-cuesta-flores');
  assert.ok(revisitSwoop);
  const celebBeforeSwoop = celebrations.length;
  const swoopsBeforeRevisit = swoopCalls.length;
  sandbox.self.x = revisitSwoop.x - 1;
  sandbox.self.north = revisitSwoop.north;
  sandbox.self.floor = revisitSwoop.floor;
  checkInteractions();
  assert.equal(celebrations.length, celebBeforeSwoop + 1, 'revisit swoop must celebrate');
  assert.equal(
    swoopCalls.length,
    swoopsBeforeRevisit + 1,
    'revisit swoop after 42s must replay playAlebrijeSwoop(pan)',
  );

  const revisitBell = bellEvents[0];
  const celebBeforeBell = celebrations.length;
  const bellsBeforeRevisit = bellCalls;
  sandbox.self.x = revisitBell.x;
  sandbox.self.north = revisitBell.north;
  sandbox.self.floor = revisitBell.floor;
  checkInteractions();
  assert.equal(celebrations.length, celebBeforeBell + 1, 'revisit bell must celebrate');
  assert.equal(bellsBeforeRevisit + 1, bellCalls, 'revisit bell after 42s must replay playBell()');

  // Sky sighting plays panned playAlebrijeSwoop instead of generic sine playNotes
  const notesBeforeSighting = notesCalls.length;
  const swoopsBeforeSighting = swoopCalls.length;
  sandbox.self.x = 5000;
  sandbox.self.north = 5000;
  sandbox.self.floor = 0;
  nextSighting = {
    id: district.alebrijes[0].id,
    def: district.alebrijes[0],
    x: 5010,
    north: 5000,
    y: 30,
    z: -5000,
  };
  nowMs += 500;
  checkInteractions();
  assert.equal(notesCalls.length, notesBeforeSighting, 'sky sighting must not play generic notes');
  assert.equal(
    swoopCalls.length,
    swoopsBeforeSighting + 1,
    'sky sighting must play panned alebrije cue',
  );
  assert.ok(swoopCalls.at(-1) > 0, 'sky sighting to the east at yaw=0 must pan right (> 0)');
});

test('createLazyCocoAudio forwards onNpcPhrase unsubscribes to the loaded audio engine before and after load', async () => {
  const mainSrc = readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
  const fnMatch = mainSrc.match(/function createLazyCocoAudio\(\)\s*\{[\s\S]*?\n\}/);
  assert.ok(fnMatch, 'expected createLazyCocoAudio() in src/main.js');

  const engineListeners = new Set();
  const fakeEngine = {
    setMusicVolume() {},
    setSfxVolume() {},
    setOutputDevice: async () => ({ supported: false, deviceId: '', fallback: false }),
    setVoiceDucking() {},
    onStateChange() {},
    unlock() {},
    suspend() {},
    onNpcPhrase(fn) {
      engineListeners.add(fn);
      return () => engineListeners.delete(fn);
    },
  };

  let resolveLoad;
  const loadPromise = new Promise((resolve) => {
    resolveLoad = resolve;
  });

  const rewritten = fnMatch[0].replace("import('./audio.js')", 'mockImportAudio()');
  const createLazyCocoAudio = vm.runInNewContext(`(${rewritten})`, {
    createSingleFlightLoader(loader) {
      let pending = null;
      const fn = () => {
        if (!pending) pending = loader();
        return pending;
      };
      fn.peek = () => pending;
      return fn;
    },
    mockImportAudio: () => loadPromise.then(() => ({ createCocoAudio: () => fakeEngine })),
    clampUnit: (v, fb = 1) => (Number.isFinite(Number(v)) ? Number(v) : fb),
    supportsAudioOutputSelection: () => false,
    console,
    Map,
    Set,
    Promise,
  });

  const lazy = createLazyCocoAudio();
  const preLoadUnsubBefore = () => {};
  const preLoadUnsubAfter = () => {};
  const postLoadListener = () => {};

  const unsub1 = lazy.onNpcPhrase(preLoadUnsubBefore);
  const unsub2 = lazy.onNpcPhrase(preLoadUnsubAfter);
  unsub1(); // unsubscribed before engine loads

  lazy.unlock();
  resolveLoad();
  await lazy.whenPendingLoad();

  assert.equal(engineListeners.has(preLoadUnsubBefore), false);
  assert.equal(engineListeners.has(preLoadUnsubAfter), true);

  // Unsubscribing a listener registered before load must remove it from the loaded engine
  unsub2();
  assert.equal(engineListeners.has(preLoadUnsubAfter), false);

  // Subscribing and unsubscribing after load must also forward to the loaded engine
  const unsub3 = lazy.onNpcPhrase(postLoadListener);
  assert.equal(engineListeners.has(postLoadListener), true);
  unsub3();
  assert.equal(engineListeners.has(postLoadListener), false);
});

test('updateNpcs skips talking NPCs, frees npcNearSlots for non-talking neighbors, and resumes once talkTimer expires', () => {
  const { withMockWindow } = createMockAudioEnv();
  withMockWindow((env) => {
    const audio = createCocoAudio();
    audio.unlock();

    const phrases = [];
    const unsub = audio.onNpcPhrase((agent, kind, gain) => {
      phrases.push({ id: agent.def.id, kind, gain });
    });

    const listener = { x: 500, north: 500, floor: 0, yaw: 0 };
    const talkingGuitarist = {
      def: { id: 'npc-talk-guitar', prop: 'guitar', role: 'guitarist' },
      x: 500.5,
      north: 500,
      floor: 0,
      talkTimer: 5.0,
    };
    const neighbor1 = {
      def: { id: 'npc-near-1', prop: 'violin', role: 'violinist' },
      x: 501.0,
      north: 500,
      floor: 0,
      talkTimer: 0,
    };
    const neighbor2 = {
      def: { id: 'npc-near-2', prop: 'trumpet', role: 'trumpeter' },
      x: 501.5,
      north: 500,
      floor: 0,
      // Intentionally omit talkTimer to verify missing talkTimer is treated as non-talking
    };
    const neighbor3 = {
      def: { id: 'npc-near-3', prop: 'accordion', role: 'accordionist' },
      x: 502.0,
      north: 500,
      floor: 0,
      talkTimer: 0,
    };
    const agents = [talkingGuitarist, neighbor1, neighbor2, neighbor3];

    // Step across a 3.0s window while talkingGuitarist has talkTimer > 0
    const dt = 0.05;
    let t = 0;
    for (let f = 0; f < 60; f++) {
      t += dt;
      env.advanceTo(t);
      audio.update(dt, listener, agents);
      env.trackStartedSources();
    }

    const heardIdsWhileTalking = new Set(phrases.map((p) => p.id));
    assert.equal(
      heardIdsWhileTalking.has(talkingGuitarist.def.id),
      false,
      'talking NPC (talkTimer > 0) must not trigger proximity phrases',
    );
    assert.equal(
      heardIdsWhileTalking.has(neighbor1.def.id) &&
        heardIdsWhileTalking.has(neighbor2.def.id) &&
        heardIdsWhileTalking.has(neighbor3.def.id),
      true,
      'skipping talking NPC must free all 3 npcNearSlots for nearby non-talking NPCs',
    );

    // Expire talkTimer and step forward; talkingGuitarist (nearest at 0.5m) must resume playing
    talkingGuitarist.talkTimer = 0;
    const phrasesBeforeResume = phrases.length;
    for (let f = 0; f < 30; f++) {
      t += dt;
      env.advanceTo(t);
      audio.update(dt, listener, agents);
      env.trackStartedSources();
    }
    const resumedIds = new Set(phrases.slice(phrasesBeforeResume).map((p) => p.id));
    assert.equal(
      resumedIds.has(talkingGuitarist.def.id),
      true,
      'proximity phrases must resume automatically once talkTimer reaches 0',
    );

    unsub();
  });
});

test('resolveLandmarkTheme maps every spot kind and point overlay kind to a valid theme', () => {
  const validThemes = new Set(THEME_KEYS);
  const spotKinds = new Set(district.spots.map((s) => s.kind));
  assert.ok(spotKinds.size >= 11, `expected >= 11 spot kinds, got ${spotKinds.size}`);
  for (const kind of spotKinds) {
    const theme = resolveLandmarkTheme(kind, false);
    assert.ok(validThemes.has(theme), `spot kind "${kind}" mapped to invalid theme "${theme}"`);
  }
  assert.equal(resolveLandmarkTheme('concert', false), 'carnival_mercado');
  assert.equal(resolveLandmarkTheme('shrine', false), 'panteon_serenade');
  assert.equal(resolveLandmarkTheme('station', false), 'station_promenade');
  assert.equal(resolveLandmarkTheme('cafe', false), 'cafe_bolero');
  assert.ok(
    validThemes.has(resolveLandmarkTheme('future-unknown-kind', false)),
    'unknown future spot kinds must fall back to a valid theme',
  );

  assert.equal(resolveLandmarkTheme('lantern-pavilion', true), 'sky_carousel');
  assert.equal(resolveLandmarkTheme('cafe-terrace', true), 'cafe_bolero');
  assert.equal(resolveLandmarkTheme('casa-hearth', true), 'cafe_bolero');
  assert.equal(resolveLandmarkTheme('plaza-kiosk', true), 'plaza_fiesta');
  assert.equal(resolveLandmarkTheme('terrace-bridge', true), 'bridge_overture');
  assert.equal(resolveLandmarkTheme('trolley-infill-station', true), 'station_promenade');
  assert.equal(
    resolveLandmarkTheme('station-stair', true),
    null,
    'structural non-point overlays must not map to a derived speaker theme',
  );

  for (const ev of district.events) {
    const theme = resolveEventTheme(ev.effect);
    assert.ok(
      validThemes.has(theme),
      `event effect "${ev.effect}" (${ev.id}) mapped to invalid theme "${theme}"`,
    );
  }
  assert.equal(resolveEventTheme('station_bell'), 'station_promenade');
  assert.equal(resolveEventTheme('shrine_lanterns'), 'panteon_serenade');
  assert.equal(resolveEventTheme('lanterns'), 'sky_carousel');
  assert.equal(resolveEventTheme('guitar_serenade'), 'cafe_bolero');
  assert.ok(
    validThemes.has(resolveEventTheme('future-unknown-effect')),
    'unknown event effect must fall back to a valid theme',
  );
});

test('mergeDistrictSpeakers covers all spots, events, and infill overlays while preserving explicit precedence and narrow radii', () => {
  const merged = mergeDistrictSpeakers(
    district.speakers,
    district.spots,
    district.overlays,
    district.events,
  );
  assert.ok(
    merged.length > district.speakers.length,
    'expected derived speakers to be appended for uncovered landmarks and events',
  );

  // Explicit speakers keep their exact leading entries unchanged
  for (let i = 0; i < district.speakers.length; i++) {
    assert.equal(merged[i], district.speakers[i]);
  }

  // Every derived speaker must obey narrow-radius guardrails
  const derived = merged.slice(district.speakers.length);
  const validThemes = new Set(THEME_KEYS);
  for (const spk of derived) {
    assert.ok(validThemes.has(spk.theme), `${spk.id} has invalid theme ${spk.theme}`);
    assert.ok(spk.radius <= 7.0, `${spk.id} radius ${spk.radius}m must be <= 7.0m`);
    assert.ok(spk.refDist <= 1.5, `${spk.id} refDist ${spk.refDist}m must be <= 1.5m`);
    assert.ok(spk.refDist < spk.radius, `${spk.id} refDist must be smaller than radius`);
    assert.ok(spk.volume > 0 && spk.volume <= 1.0, `${spk.id} volume must be in (0, 1]`);
  }

  // Every spot in district.json must now have presence >= DERIVED_SPEAKER_MIN_PRESENCE, and every
  // spot already covered at >= DERIVED_SPEAKER_MIN_PRESENCE by explicit speakers must retain its
  // exact original activeSpeaker and activeTheme without spawning a duplicate derived speaker
  let explicitCoveredCount = 0;
  const derivedIds = new Set(derived.map((s) => s.id));
  for (const spot of district.spots) {
    const pose = { x: spot.x, north: spot.north, floor: spot.floor, yaw: 0 };
    const before = evalSpeakers(pose, district.speakers);
    const after = evalSpeakers(pose, merged);
    assert.ok(
      after.presence >= DERIVED_SPEAKER_MIN_PRESENCE,
      `spot ${spot.id} (${spot.kind}) must receive presence >= ${DERIVED_SPEAKER_MIN_PRESENCE}, got ${after.presence}`,
    );
    if (before.presence >= DERIVED_SPEAKER_MIN_PRESENCE) {
      explicitCoveredCount += 1;
      assert.equal(
        after.activeSpeaker,
        before.activeSpeaker,
        `explicitly covered spot ${spot.id} must retain activeSpeaker`,
      );
      assert.equal(
        after.activeTheme,
        before.activeTheme,
        `explicitly covered spot ${spot.id} must retain activeTheme`,
      );
      assert.equal(
        derivedIds.has(`derived-${spot.id}`),
        false,
        `explicitly covered spot ${spot.id} must not spawn a duplicate derived speaker`,
      );
    }
  }
  assert.ok(explicitCoveredCount > 0, 'expected spots covered by explicit speakers');

  // east-overlook-pavilion (and every coordinate-bearing mapped overlay) must receive >= DERIVED_SPEAKER_MIN_PRESENCE
  const eastPavilion = district.overlays.find((o) => o.id === 'east-overlook-pavilion');
  assert.ok(eastPavilion, 'expected east-overlook-pavilion overlay');
  const pavilionAfter = evalSpeakers(
    { x: eastPavilion.x, north: eastPavilion.north, floor: eastPavilion.floor, yaw: 0 },
    merged,
  );
  assert.ok(
    pavilionAfter.presence >= DERIVED_SPEAKER_MIN_PRESENCE,
    `east-overlook-pavilion must receive presence >= ${DERIVED_SPEAKER_MIN_PRESENCE}`,
  );
  assert.equal(pavilionAfter.activeTheme, 'sky_carousel');

  for (const overlay of district.overlays) {
    if (resolveLandmarkTheme(overlay.kind, true) === null) continue;
    let ox = overlay.x;
    let onorth = overlay.north;
    if (
      (!Number.isFinite(ox) || !Number.isFinite(onorth)) &&
      overlay.deck &&
      Number.isFinite(overlay.deck.x0) &&
      Number.isFinite(overlay.deck.x1) &&
      Number.isFinite(overlay.deck.n0) &&
      Number.isFinite(overlay.deck.n1)
    ) {
      ox = (overlay.deck.x0 + overlay.deck.x1) * 0.5;
      onorth = (overlay.deck.n0 + overlay.deck.n1) * 0.5;
    } else if (
      (!Number.isFinite(ox) || !Number.isFinite(onorth)) &&
      Number.isFinite(overlay.x0) &&
      Number.isFinite(overlay.x1) &&
      Number.isFinite(overlay.n0) &&
      Number.isFinite(overlay.n1)
    ) {
      ox = (overlay.x0 + overlay.x1) * 0.5;
      onorth = (overlay.n0 + overlay.n1) * 0.5;
    }
    if (!Number.isFinite(ox) || !Number.isFinite(onorth) || !Number.isFinite(overlay.floor)) {
      continue;
    }
    const res = evalSpeakers({ x: ox, north: onorth, floor: overlay.floor, yaw: 0 }, merged);
    assert.ok(
      res.presence >= DERIVED_SPEAKER_MIN_PRESENCE,
      `overlay ${overlay.id} (${overlay.kind}) must receive presence >= ${DERIVED_SPEAKER_MIN_PRESENCE}, got ${res.presence}`,
    );
  }

  // All 33 terrace-bridge overlays must evaluate to >= DERIVED_SPEAKER_MIN_PRESENCE at midpoint
  // and derive bridge_overture speakers from flat {x0, x1, n0, n1} bounds when evaluated alone
  const bridgeOverlays = district.overlays.filter((o) => o.kind === 'terrace-bridge');
  const expectedBridgeCount = countOverlaysByKind('terrace-bridge');
  assert.equal(
    bridgeOverlays.length,
    expectedBridgeCount,
    `expected ${expectedBridgeCount} terrace-bridge overlays`,
  );
  const bridgeOnlyMerged = mergeDistrictSpeakers([], [], bridgeOverlays, []);
  for (const ov of bridgeOverlays) {
    const cx = (ov.x0 + ov.x1) * 0.5;
    const cn = (ov.n0 + ov.n1) * 0.5;
    const mergedRes = evalSpeakers({ x: cx, north: cn, floor: ov.floor, yaw: 0 }, merged);
    assert.ok(
      mergedRes.presence >= DERIVED_SPEAKER_MIN_PRESENCE,
      `terrace-bridge ${ov.id} must receive presence >= ${DERIVED_SPEAKER_MIN_PRESENCE} at midpoint, got ${mergedRes.presence}`,
    );
    const soloRes = evalSpeakers({ x: cx, north: cn, floor: ov.floor, yaw: 0 }, bridgeOnlyMerged);
    assert.ok(
      soloRes.presence >= DERIVED_SPEAKER_MIN_PRESENCE,
      `terrace-bridge ${ov.id} must derive presence >= ${DERIVED_SPEAKER_MIN_PRESENCE} from flat bounds`,
    );
    assert.equal(soloRes.activeTheme, 'bridge_overture');
  }

  // All 13 casa-hearth overlays must evaluate to >= DERIVED_SPEAKER_MIN_PRESENCE at center
  const hearthOverlays = district.overlays.filter((o) => o.kind === 'casa-hearth');
  const expectedHearthCount = countOverlaysByKind('casa-hearth');
  assert.equal(
    hearthOverlays.length,
    expectedHearthCount,
    `expected ${expectedHearthCount} casa-hearth overlays`,
  );
  for (const ov of hearthOverlays) {
    const res = evalSpeakers({ x: ov.x, north: ov.north, floor: ov.floor, yaw: 0 }, merged);
    assert.ok(
      res.presence >= DERIVED_SPEAKER_MIN_PRESENCE,
      `casa-hearth ${ov.id} must receive presence >= ${DERIVED_SPEAKER_MIN_PRESENCE} at center, got ${res.presence}`,
    );
  }

  // All six trolley-infill-station overlays must derive station_promenade speakers from deck center
  // even when evaluated without spots
  const infillOverlays = district.overlays.filter((o) => o.kind === 'trolley-infill-station');
  const expectedInfillCount = countOverlaysByKind('trolley-infill-station');
  assert.equal(
    infillOverlays.length,
    expectedInfillCount,
    `expected ${expectedInfillCount} trolley-infill-station overlays`,
  );
  const infillOnlyMerged = mergeDistrictSpeakers([], [], infillOverlays, []);
  assert.equal(
    infillOnlyMerged.length,
    infillOverlays.length,
    `expected ${infillOverlays.length} derived speakers for trolley-infill-station overlays`,
  );
  for (const ov of infillOverlays) {
    const cx = (ov.deck.x0 + ov.deck.x1) * 0.5;
    const cn = (ov.deck.n0 + ov.deck.n1) * 0.5;
    const res = evalSpeakers({ x: cx, north: cn, floor: ov.floor, yaw: 0 }, infillOnlyMerged);
    assert.ok(res.presence > 0, `infill overlay ${ov.id} must derive presence > 0 at deck center`);
    assert.equal(res.activeTheme, 'station_promenade');
  }

  // Every discovery event in district.json must evaluate to presence >= DERIVED_SPEAKER_MIN_PRESENCE under merged speakers
  assert.equal(
    district.events.length,
    worldCounts.events,
    `expected ${worldCounts.events} discovery events`,
  );
  for (const ev of district.events) {
    const res = evalSpeakers({ x: ev.x, north: ev.north, floor: ev.floor, yaw: 0 }, merged);
    assert.ok(
      res.presence >= DERIVED_SPEAKER_MIN_PRESENCE,
      `event ${ev.id} (${ev.effect}) must receive presence >= ${DERIVED_SPEAKER_MIN_PRESENCE} from merged speakers, got ${res.presence}`,
    );
  }

  // East Hills · Terrace 5 must hold a standable spot, event, and active speaker coverage,
  // and all 12 hillside terraces must contain at least one event with active speaker coverage
  const eastT5Spot = district.spots.find((s) => s.id === 'spot-east-hills-north-terrace');
  assert.ok(eastT5Spot, 'expected spot-east-hills-north-terrace on East Hills · Terrace 5');
  assert.equal(eastT5Spot.floor, 18.0);
  assert.equal(
    regionAt(eastT5Spot.x, eastT5Spot.north, eastT5Spot.floor)?.[0],
    'East Hills · Terrace 5',
  );
  assert.ok(canStand(eastT5Spot.x, eastT5Spot.north, eastT5Spot.floor));

  const eastT5Event = district.events.find((e) => e.id === 'evt-hill-east-skybridge-t5');
  assert.ok(eastT5Event, 'expected evt-hill-east-skybridge-t5 on East Hills · Terrace 5');
  assert.equal(eastT5Event.floor, 18.0);
  assert.equal(
    regionAt(eastT5Event.x, eastT5Event.north, eastT5Event.floor)?.[0],
    'East Hills · Terrace 5',
  );

  for (const side of ['West', 'East']) {
    for (let tier = 1; tier <= 6; tier++) {
      const label = `${side} Hills · Terrace ${tier}`;
      const terraceEvents = district.events.filter(
        (e) => regionAt(e.x, e.north, e.floor)?.[0] === label,
      );
      assert.ok(terraceEvents.length >= 1, `${label} must contain at least one discovery event`);
      for (const ev of terraceEvents) {
        const res = evalSpeakers({ x: ev.x, north: ev.north, floor: ev.floor, yaw: 0 }, merged);
        assert.ok(res.presence > 0, `${label} event ${ev.id} must have active speaker coverage`);
      }
    }
  }
});

test('createCocoAudio invalidates cached merged speakers across loadDistrictArrival and loadDistrictNav', async () => {
  const rootDir = fileURLToPath(new URL('..', import.meta.url));
  const server = await createServer({
    root: rootDir,
    configFile: path.join(rootDir, 'vite.config.js'),
    logLevel: 'silent',
    server: { middlewareMode: true },
  });
  const prevFetch = globalThis.fetch;
  try {
    globalThis.fetch = async (url) => {
      const chunks = [];
      let status = 200;
      await new Promise((resolve, reject) => {
        const req = { url: String(url), method: 'GET', headers: {} };
        const res = {
          setHeader() {},
          getHeader() {},
          writeHead(code) {
            status = code;
          },
          set statusCode(code) {
            status = code;
          },
          get statusCode() {
            return status;
          },
          write(chunk) {
            chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
          },
          end(chunk) {
            if (chunk) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
            resolve();
          },
        };
        server.middlewares(req, res, (err) => {
          if (err) reject(err);
          else {
            status = 404;
            resolve();
          }
        });
      });
      const body = Buffer.concat(chunks);
      return {
        ok: status >= 200 && status < 300,
        status,
        json: async () => JSON.parse(body.toString('utf8')),
        arrayBuffer: async () =>
          body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength),
      };
    };

    const navMod = await server.ssrLoadModule('/shared/navigation-client.js');
    const audioMod = await server.ssrLoadModule('/src/audio.js');
    const { withMockWindow } = createMockAudioEnv();

    await withMockWindow(async (env) => {
      const audio = audioMod.createCocoAudio();
      audio.unlock();

      // Stage 1: Arrival-only state (spots loaded, explicit speakers not yet loaded).
      // Derived speakers must wait until loadDistrictNav populates explicit speakers.
      await navMod.loadDistrictArrival();
      assert.equal(navMod.spots.length, district.spots.length);
      assert.equal(navMod.speakers.length, 0);

      const fiesta = district.spots.find((s) => s.id === 'fiesta-concert');
      assert.ok(fiesta, 'expected fiesta-concert spot');
      const stationaryPose = { x: fiesta.x, north: fiesta.north, floor: fiesta.floor, yaw: 0 };

      audio.update(0.05, stationaryPose, []);
      assert.equal(
        audio.activeTheme,
        '',
        'arrival-only state must not activate derived speakers before explicit speakers load',
      );

      // Stage 2: Deferred nav resolves (populates explicit speakers and overlays).
      // Next update at the exact same stationary pose must invalidate cache and activate theme.
      await navMod.loadDistrictNav();
      assert.equal(navMod.speakers.length, district.speakers.length);

      env.advanceTo(0.2);
      audio.update(0.05, stationaryPose, []);
      assert.equal(
        audio.activeTheme,
        'carnival_mercado',
        'stationary listener at fiesta-concert must activate derived theme immediately after loadDistrictNav',
      );

      // Verify explicit speaker precedence at plaza-ofrenda after split load
      const ofrenda = district.spots.find((s) => s.id === 'plaza-ofrenda');
      assert.ok(ofrenda, 'expected plaza-ofrenda spot');
      const expectedOfrenda = evalSpeakers(
        { x: ofrenda.x, north: ofrenda.north, floor: ofrenda.floor, yaw: 0 },
        district.speakers,
      );
      env.advanceTo(0.4);
      audio.update(0.05, { x: ofrenda.x, north: ofrenda.north, floor: ofrenda.floor, yaw: 0 }, []);
      assert.equal(audio.activeSpeaker, expectedOfrenda.activeSpeaker);
      assert.equal(audio.activeTheme, expectedOfrenda.activeTheme);

      // Verify overlay coverage at east-overlook-pavilion after split load
      const pavilion = district.overlays.find((o) => o.id === 'east-overlook-pavilion');
      assert.ok(pavilion, 'expected east-overlook-pavilion overlay');
      env.advanceTo(0.6);
      audio.update(
        0.05,
        { x: pavilion.x, north: pavilion.north, floor: pavilion.floor, yaw: 0 },
        [],
      );
      assert.equal(audio.activeTheme, 'sky_carousel');

      // Verify previously silent discovery event activates derived speaker after loadDistrictNav
      const corridorEvent = district.events.find((e) => e.id === 'evt-lower-west-north');
      assert.ok(corridorEvent, 'expected evt-lower-west-north discovery event');
      env.advanceTo(0.8);
      audio.update(
        0.05,
        { x: corridorEvent.x, north: corridorEvent.north, floor: corridorEvent.floor, yaw: 0 },
        [],
      );
      assert.equal(audio.activeTheme, resolveEventTheme(corridorEvent.effect));
    });
  } finally {
    globalThis.fetch = prevFetch;
    await server.close();
  }
});

test('playAlebrijeSwoop produces 10 distinct archetype voices and preserves default celesta fallback when archetype is omitted', () => {
  const archetypes = [
    'jaguar',
    'owl',
    'hummingbird',
    'serpent',
    'dragonfly',
    'moth',
    'eagle',
    'quetzal',
    'falcon',
    'xolo',
  ];
  assert.deepEqual(Object.keys(ALEBRIJE_VOICE_PALETTES).sort(), [...archetypes].sort());

  const { withMockWindow } = createMockAudioEnv();
  withMockWindow(({ nodes, scheduled, advanceTo }) => {
    const audio = createCocoAudio();
    audio.unlock();

    const signatures = new Set();
    let time = 0;
    for (const arch of archetypes) {
      const nodesBefore = nodes.length;
      const schedBefore = scheduled.length;
      audio.playAlebrijeSwoop(0.15, arch);

      const addedNodes = nodes.slice(nodesBefore);
      const addedSources = scheduled.slice(schedBefore);
      const bp = addedNodes.find((n) => n.kind === 'BiquadFilterNode' && n.type === 'bandpass');
      const oscs = addedNodes.filter((n) => n.kind === 'OscillatorNode');
      assert.ok(bp, `expected bandpass wing sweep for ${arch}`);
      assert.ok(oscs.length >= 4, `expected melodic oscillators for ${arch}`);
      assert.ok(addedSources.length >= 5, `expected scheduled sources for ${arch}`);

      const palette = ALEBRIJE_VOICE_PALETTES[arch];
      assert.equal(bp.Q.value, palette.sweep[3], `expected bandpass Q for ${arch}`);

      const oscTypes = [...new Set(oscs.map((o) => o.type))].sort().join(',');
      const oscFreqs = oscs
        .slice(0, 4)
        .map((o) => Math.round(o.frequency.value))
        .join(',');
      const sig = `${palette.voice}|${palette.sweep.join(',')}|${oscTypes}|${oscFreqs}`;
      signatures.add(sig);

      time += 2.5;
      advanceTo(time, { fireEnded: true });
    }

    assert.equal(
      signatures.size,
      10,
      'all 10 alebrije archetypes must produce distinct synthesis parameter signatures',
    );

    // Omitting archetype (or passing unknown string) preserves default celesta + bandpass sweep (420 -> 1850 -> 520, Q=1.6)
    const beforeDefault = nodes.length;
    audio.playAlebrijeSwoop(0);
    const defaultNodes = nodes.slice(beforeDefault);
    const defaultBp = defaultNodes.find((n) => n.kind === 'BiquadFilterNode');
    assert.ok(defaultBp);
    assert.equal(defaultBp.type, 'bandpass');
    assert.equal(defaultBp.Q.value, DEFAULT_ALEBRIJE_VOICE.sweep[3]);
    const defaultOscs = defaultNodes.filter((n) => n.kind === 'OscillatorNode');
    assert.ok(
      defaultOscs.length >= 8,
      'default celesta 4-note arpeggio uses 2 oscillators per note',
    );
    assert.ok(
      defaultOscs.every((o) => o.type === 'sine'),
      'default celesta fallback uses sine oscillators',
    );
  });
});

test('update(dt, listener, agents, alebrijes) schedules panned overhead flybys on cadence, respects cooldowns and wingBeatRate, releases panners, and resets on suspend', () => {
  assert.ok(ALEBRIJE_SCAN_CADENCE_SEC >= 0.16);
  assert.ok(alebrijeFlybyAttenuation(18) === 1);
  assert.ok(alebrijeFlybyAttenuation(30) > 0 && alebrijeFlybyAttenuation(30) < 1);
  assert.equal(alebrijeFlybyAttenuation(ALEBRIJE_FLYBY_MAX_DIST), 0);

  const { withMockWindow } = createMockAudioEnv();
  withMockWindow(({ nodes, panners, scheduled, pannerUsageEvents, advanceTo }) => {
    const audio = createCocoAudio();
    audio.unlock();

    // Place listener far from any district speakers so only alebrije flyby schedules nodes
    const listener = { x: 5000, north: 5000, floor: 0, yaw: 0 };

    // 1. alebrijes == null is a safe no-op
    advanceTo(0.2);
    const beforeNull = scheduled.length;
    audio.update(0.2, listener, [], null);
    assert.equal(scheduled.length, beforeNull, 'alebrijes=null must not schedule flyby audio');

    // Mock flock returning an overhead hummingbird to the right (x + 15)
    let mockTarget = {
      id: 'alebrije-terrace-hummingbird',
      archetype: 'hummingbird',
      wingBeatRate: 7.4,
      x: 5015,
      y: 28,
      z: -5000,
      north: 5000,
      horizDist: 15,
      dist: Math.hypot(15, 28 - 1.65),
      swooping: false,
    };
    let queryCalls = 0;
    const mockFlock = {
      queryNearestAudioTarget(_x, _north, _floor, maxHorizDist, out) {
        queryCalls += 1;
        assert.equal(maxHorizDist, ALEBRIJE_FLYBY_MAX_HORIZ_DIST);
        if (!mockTarget) return null;
        Object.assign(out, mockTarget);
        return out;
      },
    };

    // 2. Sub-cadence dt does not scan yet
    advanceTo(0.28);
    audio.update(0.08, listener, [], mockFlock);
    assert.equal(queryCalls, 0, 'must not scan alebrijes before cadence interval');

    // 3. Crossing cadence triggers a right-panned overhead flyby
    const nodesBefore = nodes.length;
    const schedBefore = scheduled.length;
    advanceTo(0.4);
    audio.update(0.1, listener, [], mockFlock);
    assert.equal(queryCalls, 1, 'must scan alebrijes once cadence elapses');

    const addedNodes = nodes.slice(nodesBefore);
    const addedSources = scheduled.slice(schedBefore);
    const wingSources = addedNodes.filter((n) => n.kind === 'AudioBufferSourceNode');
    assert.equal(wingSources.length, 2, 'expected 2 wingbeat noise pulses per flyby');
    assert.ok(addedSources.length >= 4, 'expected wingbeat pulses + harmonic shimmer');
    assert.ok(pannerUsageEvents.at(-1).pan > 0.5, 'alebrije to the east at yaw=0 must pan right');

    // 4. Per-alebrije cooldown blocks re-triggering within 4 seconds
    advanceTo(4.0, { fireEnded: true });
    for (const src of addedSources) {
      assert.equal(src.disconnectCalls, 1, 'flyby sources must disconnect on ended');
    }
    const schedDuringCooldown = scheduled.length;
    audio.update(0.2, listener, [], mockFlock);
    assert.equal(
      scheduled.length,
      schedDuringCooldown,
      'per-alebrije cooldown (5-8s) must suppress repeat flyby at 4s',
    );

    // 5. After > 8s cooldown, flyby re-triggers and reuses pooled panner
    const pannersBeforeReuse = panners.length;
    advanceTo(9.0, { fireEnded: true });
    const schedAfterCooldown = scheduled.length;
    audio.update(0.2, listener, [], mockFlock);
    assert.ok(
      scheduled.length > schedAfterCooldown,
      'flyby must re-trigger after 5-8s cooldown expires',
    );
    assert.equal(panners.length, pannersBeforeReuse, 'flyby must reuse pooled sfx panner');

    // 6. sfxVolume === 0 suppresses flyby triggers completely
    audio.setSfxVolume(0);
    advanceTo(18.0, { fireEnded: true });
    const queriesBeforeMute = queryCalls;
    const schedBeforeMute = scheduled.length;
    audio.update(0.2, listener, [], mockFlock);
    assert.equal(queryCalls, queriesBeforeMute, 'sfxVolume=0 must skip alebrije flyby scan');
    assert.equal(scheduled.length, schedBeforeMute, 'sfxVolume=0 must not schedule flyby audio');
    audio.setSfxVolume(1);

    // 7. suspend() clears flyby timers so immediate flyby can trigger after resume
    advanceTo(20.0, { fireEnded: true });
    audio.update(0.2, listener, [], mockFlock); // triggers and sets cooldown until ~25-28s
    audio.suspend();
    audio.unlock();
    advanceTo(21.0, { fireEnded: true });
    const schedAfterSuspend = scheduled.length;
    audio.update(0.2, listener, [], mockFlock);
    assert.ok(
      scheduled.length > schedAfterSuspend,
      'suspend() must clear alebrije flyby cooldown timers',
    );

    // 8. Slow wingBeatRate (eagle 3.5) spaces wing pulses wider than fast wingBeatRate (hummingbird 7.4)
    mockTarget = {
      ...mockTarget,
      id: 'alebrije-summit-eagle',
      archetype: 'eagle',
      wingBeatRate: 3.5,
      x: 4985, // west -> negative pan
    };
    advanceTo(22.0, { fireEnded: true });
    const eagleBefore = nodes.length;
    audio.update(0.2, listener, [], mockFlock);
    const eagleAdded = nodes.slice(eagleBefore);
    const eagleWings = eagleAdded.filter((n) => n.kind === 'AudioBufferSourceNode');
    assert.equal(eagleWings.length, 2);
    assert.ok(pannerUsageEvents.at(-1).pan < -0.5, 'alebrije to the west at yaw=0 must pan left');
    assert.ok(
      eagleWings[1].startTime - eagleWings[0].startTime >
        wingSources[1].startTime - wingSources[0].startTime,
      'slower eagle wingBeatRate (3.5) must space wingbeat pulses wider than hummingbird (7.4)',
    );
  });
});

test('all spots in shared/district.json can trigger alebrije flyby audio with attenuation >= 0.03', () => {
  const scene = new THREE.Scene();
  const alebrijes = createSoaringAlebrijes(scene);
  const defs = alebrijes.getDefinitions();
  assert.equal(defs.length, worldCounts.alebrijes);

  const reachable = new Set();
  const targetScratch = {
    id: '',
    archetype: null,
    wingBeatRate: 5.2,
    x: 0,
    y: 0,
    z: 0,
    north: 0,
    horizDist: 0,
    dist: 0,
    swooping: false,
  };

  // Sample orbits over a full cycle (period <= 2*pi/0.18 ~= 35s) at 0.25s steps
  for (let t = 0; t <= 40; t += 0.25) {
    alebrijes.update(t);
    for (const spot of district.spots) {
      if (reachable.has(spot.id)) continue;
      const target = alebrijes.queryNearestAudioTarget(
        spot.x,
        spot.north,
        spot.floor,
        ALEBRIJE_FLYBY_MAX_HORIZ_DIST,
        targetScratch,
      );
      if (target && alebrijeFlybyAttenuation(target.dist) >= 0.03) {
        reachable.add(spot.id);
      }
    }
    if (reachable.size === district.spots.length) break;
  }

  const unreachable = district.spots.filter((s) => !reachable.has(s.id)).map((s) => s.id);
  assert.deepEqual(
    unreachable,
    [],
    `expected 100% of ${district.spots.length} spots to trigger alebrije flyby audio (>= 0.03), missed: ${unreachable.join(', ')}`,
  );
});

test('playAlebrijeChime plays panned archetype voices without wing sweep, respects sfxVolume, and is forwarded by src/main.js', () => {
  // Locked AudioContext must return cleanly without throwing
  const prevWindow = globalThis.window;
  globalThis.window = {};
  try {
    const lockedAudio = createCocoAudio();
    assert.doesNotThrow(() => lockedAudio.playAlebrijeChime(-0.4, 'jaguar'));
  } finally {
    if (prevWindow === undefined) delete globalThis.window;
    else globalThis.window = prevWindow;
  }

  const archetypes = Object.keys(ALEBRIJE_VOICE_PALETTES);
  const { withMockWindow } = createMockAudioEnv();
  withMockWindow(({ nodes, panners, scheduled, pannerUsageEvents, advanceTo }) => {
    const audio = createCocoAudio();
    audio.unlock();

    const signatures = new Set();
    let time = 0;
    for (const arch of archetypes) {
      const nodesBefore = nodes.length;
      const schedBefore = scheduled.length;
      audio.playAlebrijeChime(-0.45, arch);

      const addedNodes = nodes.slice(nodesBefore);
      const addedSources = scheduled.slice(schedBefore);
      const bufferSources = addedNodes.filter((n) => n.kind === 'AudioBufferSourceNode');
      const oscs = addedNodes.filter((n) => n.kind === 'OscillatorNode');

      assert.equal(bufferSources.length, 0, `playAlebrijeChime must omit wing sweep for ${arch}`);
      assert.ok(oscs.length >= 3, `expected melodic oscillators for ${arch}`);
      assert.ok(addedSources.length >= 3, `expected scheduled sources for ${arch}`);
      assert.ok(Math.abs(pannerUsageEvents.at(-1).pan - -0.45) < 1e-6);

      const palette = ALEBRIJE_VOICE_PALETTES[arch];
      const oscTypes = [...new Set(oscs.map((o) => o.type))].sort().join(',');
      const oscFreqs = oscs
        .slice(0, 3)
        .map((o) => Math.round(o.frequency.value))
        .join(',');
      signatures.add(`${palette.voice}|${oscTypes}|${oscFreqs}`);

      time += 2.0;
      advanceTo(time, { fireEnded: true });
      for (const src of addedSources) {
        assert.equal(
          src.disconnectCalls,
          1,
          `expected chime source to disconnect on ended (${arch})`,
        );
      }
    }

    assert.equal(
      signatures.size,
      archetypes.length,
      `all ${archetypes.length} archetypes must produce distinct chime signatures`,
    );
    assert.equal(panners.length, 1, 'expected pooled panner reuse across chimes');

    // Default fallback when archetype is omitted + pan clamping
    const beforeDefault = nodes.length;
    audio.playAlebrijeChime(1.5);
    const defaultNodes = nodes.slice(beforeDefault);
    assert.equal(
      defaultNodes.filter((n) => n.kind === 'AudioBufferSourceNode').length,
      0,
      'default chime must omit wing sweep',
    );
    const defaultOscs = defaultNodes.filter((n) => n.kind === 'OscillatorNode');
    assert.ok(defaultOscs.length >= 6, 'default celesta 3-note chime uses 2 oscillators per note');
    assert.ok(Math.abs(pannerUsageEvents.at(-1).pan - 0.85) < 1e-6, 'pan must clamp to 0.85');
    time += 2.0;
    advanceTo(time, { fireEnded: true });

    // BGM muted must not block chime when sfxVolume > 0; sfxVolume = 0 must silence it
    audio.setMuted(true);
    const beforeMuted = scheduled.length;
    audio.playAlebrijeChime(0.2, 'owl');
    assert.ok(
      scheduled.length > beforeMuted,
      'chime must play when BGM is muted and sfxVolume > 0',
    );
    time += 2.0;
    advanceTo(time, { fireEnded: true });

    audio.setMuted(false);
    audio.setSfxVolume(0);
    const beforeZero = scheduled.length;
    audio.playAlebrijeChime(0.2, 'owl');
    assert.equal(scheduled.length, beforeZero, 'sfxVolume=0 must silence playAlebrijeChime');
  });

  const mainSrc = readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
  assert.match(
    mainSrc,
    /playAlebrijeChime\(pan = 0, archetype = null, gainScale = 1\) \{\s*return engine\?\.playAlebrijeChime\(pan, archetype, gainScale\);/,
    'expected lazy cocoAudio facade in src/main.js to forward playAlebrijeChime',
  );
});

test('playAlebrijeSwoop and playAlebrijeChime scale gains, clamp edge inputs, and skip allocation at zero gain', () => {
  const { withMockWindow } = createMockAudioEnv();
  withMockWindow(({ nodes, panners, scheduled, pannerUsageEvents, advanceTo }) => {
    const audio = createCocoAudio();
    audio.unlock();

    const extractPeakGains = (addedNodes) =>
      addedNodes
        .filter((n) => n.kind === 'GainNode')
        .flatMap((n) =>
          n.gain.events.filter((e) => e.method === 'linearRampToValueAtTime').map((e) => e.value),
        );

    let time = 0;

    // Zero and negative gainScale return early before allocating nodes or panners
    const nodesBeforeZero = nodes.length;
    const schedBeforeZero = scheduled.length;
    const panBeforeZero = pannerUsageEvents.length;
    audio.playAlebrijeSwoop(0.2, 'jaguar', 0);
    audio.playAlebrijeSwoop(0.2, 'jaguar', -0.5);
    audio.playAlebrijeChime(-0.2, 'owl', 0);
    audio.playAlebrijeChime(-0.2, 'owl', -1);
    assert.equal(nodes.length, nodesBeforeZero, 'zero/negative gainScale must allocate zero nodes');
    assert.equal(
      scheduled.length,
      schedBeforeZero,
      'zero/negative gainScale must schedule zero sources',
    );
    assert.equal(
      pannerUsageEvents.length,
      panBeforeZero,
      'zero/negative gainScale must not acquire panners',
    );
    assert.equal(panners.length, 0, 'zero/negative gainScale must not allocate pooled panners');

    // Swoop: compare gainScale=1 vs 0.4, clamped >1, and non-finite fallback to 1
    const swoopFullStart = nodes.length;
    audio.playAlebrijeSwoop(0.25, 'jaguar', 1);
    const swoopFullPeaks = extractPeakGains(nodes.slice(swoopFullStart));
    assert.ok(swoopFullPeaks.length >= 5, 'expected wing sweep + voice gain envelopes for swoop');
    time += 2.0;
    advanceTo(time, { fireEnded: true });

    const swoopScaledStart = nodes.length;
    audio.playAlebrijeSwoop(0.25, 'jaguar', 0.4);
    const swoopScaledPeaks = extractPeakGains(nodes.slice(swoopScaledStart));
    assert.equal(swoopScaledPeaks.length, swoopFullPeaks.length);
    for (let i = 0; i < swoopFullPeaks.length; i++) {
      assert.ok(
        Math.abs(swoopScaledPeaks[i] - swoopFullPeaks[i] * 0.4) < 1e-6,
        `swoop peak[${i}] expected ${swoopFullPeaks[i] * 0.4}, got ${swoopScaledPeaks[i]}`,
      );
    }
    time += 2.0;
    advanceTo(time, { fireEnded: true });

    for (const edgeScale of [2.5, Number.NaN, Number.POSITIVE_INFINITY, undefined]) {
      const start = nodes.length;
      audio.playAlebrijeSwoop(0.25, 'jaguar', edgeScale);
      const peaks = extractPeakGains(nodes.slice(start));
      assert.equal(peaks.length, swoopFullPeaks.length);
      for (let i = 0; i < swoopFullPeaks.length; i++) {
        assert.ok(Number.isFinite(peaks[i]), `swoop peak[${i}] must be finite for ${edgeScale}`);
        assert.ok(
          Math.abs(peaks[i] - swoopFullPeaks[i]) < 1e-6,
          `swoop edge gainScale=${edgeScale} must resolve to 1`,
        );
      }
      time += 2.0;
      advanceTo(time, { fireEnded: true });
    }

    // Chime: compare gainScale=1 vs 0.25, clamped >1, and non-finite fallback to 1
    const chimeFullStart = nodes.length;
    audio.playAlebrijeChime(-0.3, 'owl', 1);
    const chimeFullPeaks = extractPeakGains(nodes.slice(chimeFullStart));
    assert.ok(chimeFullPeaks.length >= 3, 'expected voice gain envelopes for chime');
    time += 2.0;
    advanceTo(time, { fireEnded: true });

    const chimeScaledStart = nodes.length;
    audio.playAlebrijeChime(-0.3, 'owl', 0.25);
    const chimeScaledPeaks = extractPeakGains(nodes.slice(chimeScaledStart));
    assert.equal(chimeScaledPeaks.length, chimeFullPeaks.length);
    for (let i = 0; i < chimeFullPeaks.length; i++) {
      assert.ok(
        Math.abs(chimeScaledPeaks[i] - chimeFullPeaks[i] * 0.25) < 1e-6,
        `chime peak[${i}] expected ${chimeFullPeaks[i] * 0.25}, got ${chimeScaledPeaks[i]}`,
      );
    }
    time += 2.0;
    advanceTo(time, { fireEnded: true });

    for (const edgeScale of [1.8, Number.NaN, Number.NEGATIVE_INFINITY]) {
      const start = nodes.length;
      audio.playAlebrijeChime(-0.3, 'owl', edgeScale);
      const peaks = extractPeakGains(nodes.slice(start));
      assert.equal(peaks.length, chimeFullPeaks.length);
      for (let i = 0; i < chimeFullPeaks.length; i++) {
        assert.ok(Number.isFinite(peaks[i]), `chime peak[${i}] must be finite for ${edgeScale}`);
        assert.ok(
          Math.abs(peaks[i] - chimeFullPeaks[i]) < 1e-6,
          `chime edge gainScale=${edgeScale} must resolve to 1`,
        );
      }
      time += 2.0;
      advanceTo(time, { fireEnded: true });
    }
  });
});

function buildClusteredEnsembleAgents() {
  const musicalSounds = new Set(['guitar', 'violin', 'trumpet', 'accordion', 'maracas', 'singer']);
  const musicians = navNpcs.filter(
    (def) => musicalSounds.has(def.sound) || musicalSounds.has(def.prop),
  );
  const centroids = musicians.map((def) => {
    let sx = 0;
    let sn = 0;
    let sf = 0;
    for (const pt of def.path) {
      sx += pt[0];
      sn += pt[1];
      sf += pt[2];
    }
    return [sx / def.path.length, sn / def.path.length, sf / def.path.length];
  });
  const visited = new Uint8Array(musicians.length);
  const clusters = [];
  for (let i = 0; i < musicians.length; i++) {
    if (visited[i]) continue;
    visited[i] = 1;
    const cluster = [i];
    for (let head = 0; head < cluster.length; head++) {
      const c0 = centroids[cluster[head]];
      for (let j = 0; j < musicians.length; j++) {
        if (visited[j]) continue;
        const c1 = centroids[j];
        if (Math.abs(c0[2] - c1[2]) <= 1.5 && Math.hypot(c0[0] - c1[0], c0[1] - c1[1]) <= 12) {
          visited[j] = 1;
          cluster.push(j);
        }
      }
    }
    if (cluster.length >= 2) {
      const ensembleId = `ensemble-${musicians[cluster[0]].id}`;
      let cx = 0;
      let cn = 0;
      let cf = 0;
      for (const idx of cluster) {
        cx += centroids[idx][0];
        cn += centroids[idx][1];
        cf += centroids[idx][2];
      }
      const ensembleCentroid = Object.freeze({
        x: cx / cluster.length,
        north: cn / cluster.length,
        floor: cf / cluster.length,
      });
      const members = cluster.map((idx) => {
        const def = musicians[idx];
        const start = def.path[0];
        return {
          id: def.id,
          def,
          x: start[0],
          north: start[1],
          floor: start[2],
          talkTimer: 0,
          ensembleId,
          ensembleCentroid,
        };
      });
      clusters.push({ ensembleId, centroid: ensembleCentroid, members });
    }
  }
  return clusters;
}

test('Plaza of Memories and Fiesta Plaza ensembles are all audible simultaneously at their centroids while solo NPCs outside 4.5m stay silent', () => {
  const clusters = buildClusteredEnsembleAgents();
  assert.equal(clusters.length, 6, 'expected 6 clustered ensembles in shared/navigation.js');

  const plazaCluster = clusters.find((c) => c.members.some((m) => m.id === 'npc-mariachi-1'));
  const fiestaCluster = clusters.find((c) => c.members.some((m) => m.id === 'npc-fiesta-star'));
  assert.ok(plazaCluster && fiestaCluster);
  assert.equal(plazaCluster.members.length, 4);
  assert.equal(fiestaCluster.members.length, 4);

  const { withMockWindow } = createMockAudioEnv();
  withMockWindow((env) => {
    const audio = createCocoAudio();
    audio.unlock();
    audio.setMuted(true); // isolate NPC proximity audio from BGM

    const events = [];
    const unsub = audio.onNpcPhrase((agent, kind, gain) => {
      events.push({ id: agent.def.id, kind, gain, time: env.ctx.currentTime });
    });

    // 1. Plaza of Memories trio centroid & cluster centroid: all 4 members audible with atten >= 0.03
    const soloOutside = {
      id: 'npc-solo-far',
      def: { id: 'npc-solo-far', sound: 'guitar', prop: 'guitar' },
      x: plazaCluster.centroid.x + 5.0,
      north: plazaCluster.centroid.north,
      floor: plazaCluster.centroid.floor,
      talkTimer: 0,
      ensembleId: null,
      ensembleCentroid: null,
    };

    const plazaTrioCentroid = {
      x: 0,
      north: (73.5 + 73.5 + 69.2) / 3,
      floor: 0.9,
      yaw: 0,
    };
    env.advanceTo(1.0);
    audio.update(0.1, plazaTrioCentroid, [...plazaCluster.members, soloOutside]);
    env.trackStartedSources();

    const plazaHeard = new Map(events.map((e) => [e.id, e]));
    for (const member of plazaCluster.members) {
      const evt = plazaHeard.get(member.id);
      assert.ok(evt, `expected ${member.id} to trigger at Plaza of Memories trio centroid`);
      assert.ok(
        evt.gain >= 0.03,
        `expected ${member.id} atten >= 0.03 at Plaza of Memories centroid, got ${evt.gain}`,
      );
    }
    assert.equal(
      plazaHeard.has('npc-solo-far'),
      false,
      'solo NPC at 5.0m (> 4.5m) must remain completely silent',
    );

    // 2. Fiesta Plaza band centroid: all 4 members audible concurrently with distinct stereo pans
    events.length = 0;
    const pansBefore = env.pannerUsageEvents.length;
    const fiestaListener = {
      x: fiestaCluster.centroid.x,
      north: fiestaCluster.centroid.north,
      floor: fiestaCluster.centroid.floor,
      yaw: 0,
    };
    env.advanceTo(2.0);
    audio.update(0.1, fiestaListener, fiestaCluster.members);
    env.trackStartedSources();

    const fiestaHeard = new Map(events.map((e) => [e.id, e]));
    for (const member of fiestaCluster.members) {
      const evt = fiestaHeard.get(member.id);
      assert.ok(evt, `expected ${member.id} to trigger at Fiesta Plaza band centroid`);
      assert.ok(
        evt.gain >= 0.03,
        `expected ${member.id} atten >= 0.03 at Fiesta Plaza centroid, got ${evt.gain}`,
      );
    }
    const fiestaPans = env.pannerUsageEvents.slice(pansBefore).map((e) => e.pan);
    assert.equal(fiestaPans.length, 4, 'expected 4 distinct panner leases for 4-piece band');
    assert.ok(
      fiestaPans.some((p) => p < -0.1) && fiestaPans.some((p) => p > 0.1),
      `expected left and right stereo placement across Fiesta Plaza band, got ${JSON.stringify(fiestaPans)}`,
    );

    // Verify expanded ensemble hearing range constant covers 11.65m span with atten >= 0.03
    assert.ok(
      npcAttenuation(11.65, NPC_ENSEMBLE_AUDIO_MAX_DIST, NPC_ENSEMBLE_AUDIO_REF_DIST) >= 0.03,
      'ensemble attenuation must remain >= 0.03 across 11.65m plaza span',
    );

    env.advanceTo(5.0);
    unsub();
  });
});

test('all 6 clustered ensembles trigger co-located members on identical beat timestamps with 0.00s drift over 8+ steps', () => {
  const clusters = buildClusteredEnsembleAgents();
  assert.equal(clusters.length, 6);

  const { withMockWindow } = createMockAudioEnv();
  withMockWindow((env) => {
    const audio = createCocoAudio();
    audio.unlock();
    audio.setMuted(true);

    const triggersById = new Map();
    const unsub = audio.onNpcPhrase((agent) => {
      let arr = triggersById.get(agent.def.id);
      if (!arr) {
        arr = [];
        triggersById.set(agent.def.id, arr);
      }
      arr.push(env.ctx.currentTime);
    });

    const dt = 0.05;
    let t = 0;

    for (const cluster of clusters) {
      triggersById.clear();
      // Place members co-located near their cluster centroid (simulating active ensemble performance)
      const activeMembers = cluster.members.map((m, idx) => ({
        ...m,
        x: cluster.centroid.x + (idx - (cluster.members.length - 1) / 2) * 2.5,
        north: cluster.centroid.north + (idx % 2 === 0 ? 1.5 : -1.5),
        floor: cluster.centroid.floor,
        talkTimer: 0,
      }));
      const listener = {
        x: cluster.centroid.x,
        north: cluster.centroid.north,
        floor: cluster.centroid.floor,
        yaw: 0,
      };

      // Step through 10+ ensemble beats
      const totalSteps = Math.ceil((NPC_ENSEMBLE_BEAT_INTERVAL_SEC * 10) / dt);
      for (let f = 0; f < totalSteps; f++) {
        t += dt;
        env.advanceTo(t);
        audio.update(dt, listener, activeMembers);
        env.trackStartedSources();
      }

      const referenceTimes = triggersById.get(activeMembers[0].id) ?? [];
      assert.ok(
        referenceTimes.length >= 8,
        `expected >= 8 consecutive beats for ${cluster.ensembleId}, got ${referenceTimes.length}`,
      );

      for (let m = 1; m < activeMembers.length; m++) {
        const memberTimes = triggersById.get(activeMembers[m].id) ?? [];
        assert.equal(
          memberTimes.length,
          referenceTimes.length,
          `expected identical beat count for ${activeMembers[m].id} in ${cluster.ensembleId}`,
        );
        for (let step = 0; step < 8; step++) {
          const drift = Math.abs(memberTimes[step] - referenceTimes[step]);
          assert.equal(
            drift,
            0,
            `expected 0.00s drift at step ${step} for ${activeMembers[m].id} in ${cluster.ensembleId}, got ${drift}s`,
          );
        }
      }
    }

    // Drain all scheduled voices and verify panner pool bounds and zero leaked nodes
    t += 3.0;
    env.advanceTo(t);
    assert.ok(env.panners.length < 32, `expected live panners < 32, got ${env.panners.length}`);
    const totalDisconnects = env.nodes.reduce((sum, n) => sum + n.disconnectCalls, 0);
    const livePanners = env.panners.filter((p) => p.disconnectCalls === 0).length;
    assert.equal(
      env.nodes.length - totalDisconnects,
      9 + 2 * livePanners,
      'every finished ensemble voice node must be disconnected with zero leaks',
    );

    unsub();
  });
});

test('talking to one ensemble member silences only that musician and resumes on the shared ensemble beat', () => {
  const clusters = buildClusteredEnsembleAgents();
  const fiestaCluster = clusters.find((c) => c.members.some((m) => m.id === 'npc-fiesta-star'));
  assert.ok(fiestaCluster && fiestaCluster.members.length === 4);

  const { withMockWindow } = createMockAudioEnv();
  withMockWindow((env) => {
    const audio = createCocoAudio();
    audio.unlock();
    audio.setMuted(true);

    const events = [];
    const unsub = audio.onNpcPhrase((agent) => {
      events.push({ id: agent.def.id, time: env.ctx.currentTime });
    });

    const members = fiestaCluster.members.map((m) => ({ ...m, talkTimer: 0 }));
    const talkingMember = members.find((m) => m.id === 'npc-fiesta-trumpet');
    assert.ok(talkingMember);
    const listener = {
      x: fiestaCluster.centroid.x,
      north: fiestaCluster.centroid.north,
      floor: fiestaCluster.centroid.floor,
      yaw: 0,
    };

    const dt = 0.05;
    let t = 0;

    // 1. Silence only the trumpeter via talkTimer > 0
    talkingMember.talkTimer = 5.0;
    for (let f = 0; f < 40; f++) {
      t += dt;
      env.advanceTo(t);
      audio.update(dt, listener, members);
      env.trackStartedSources();
    }

    assert.equal(
      events.some((e) => e.id === talkingMember.id),
      false,
      'talking ensemble member must remain silent while talkTimer > 0',
    );
    const remainingIds = members.filter((m) => m.id !== talkingMember.id).map((m) => m.id);
    const timesById = new Map(remainingIds.map((id) => [id, []]));
    for (const evt of events) {
      timesById.get(evt.id)?.push(evt.time);
    }
    const baseTimes = timesById.get(remainingIds[0]);
    assert.ok(baseTimes.length >= 4, `expected >= 4 beats while talking, got ${baseTimes.length}`);
    for (const id of remainingIds.slice(1)) {
      assert.deepEqual(
        timesById.get(id),
        baseTimes,
        'remaining 3 ensemble members must stay locked to identical beat timestamps',
      );
    }

    // 2. Expire talkTimer and verify trumpeter resumes on the exact shared beat with the other 3
    talkingMember.talkTimer = 0;
    const beforeResume = events.length;
    for (let f = 0; f < 30; f++) {
      t += dt;
      env.advanceTo(t);
      audio.update(dt, listener, members);
      env.trackStartedSources();
    }

    const resumedEvents = events.slice(beforeResume);
    const resumedTrumpetTimes = resumedEvents
      .filter((e) => e.id === talkingMember.id)
      .map((e) => e.time);
    const resumedStarTimes = resumedEvents
      .filter((e) => e.id === 'npc-fiesta-star')
      .map((e) => e.time);
    assert.ok(resumedTrumpetTimes.length >= 2, 'trumpeter must resume after talkTimer reaches 0');
    assert.deepEqual(
      resumedTrumpetTimes,
      resumedStarTimes,
      'resumed ensemble member must re-enter on the exact shared ensemble beat timestamps',
    );

    t += 3.0;
    env.advanceTo(t);
    unsub();
  });
});

test('resolveDistrictAmbientTheme deterministically maps every district region and elevation fallback to a valid theme', () => {
  assert.ok(
    AMBIENT_BED_GAIN >= 0.2 && AMBIENT_BED_GAIN <= 0.28,
    `expected AMBIENT_BED_GAIN in [0.20, 0.28], got ${AMBIENT_BED_GAIN}`,
  );
  const validThemes = new Set(THEME_KEYS);

  // Every walk and quad surface in shared/district.json resolves to a valid theme
  const seenRegions = new Set();
  for (const w of district.walks) {
    seenRegions.add(w[0]);
    const midFloor = ((w[5] ?? 0) + (w[6] ?? w[5] ?? 0)) * 0.5;
    const theme = resolveDistrictAmbientTheme(w[0], midFloor);
    assert.ok(
      validThemes.has(theme),
      `walk region "${w[0]}" at floor ${midFloor} mapped to invalid theme "${theme}"`,
    );
  }
  for (const q of district.quads ?? []) {
    seenRegions.add(q[0]);
    const midFloor = ((q[9] ?? 0) + (q[10] ?? 0)) * 0.5;
    const theme = resolveDistrictAmbientTheme(q[0], midFloor);
    assert.ok(
      validThemes.has(theme),
      `quad region "${q[0]}" at floor ${midFloor} mapped to invalid theme "${theme}"`,
    );
  }
  assert.ok(
    seenRegions.size >= 100,
    `expected 100+ unique district regions, got ${seenRegions.size}`,
  );

  // Specific previously silent and major regions map to culturally matching themes
  assert.equal(resolveDistrictAmbientTheme('Marigold Bridge', 0), 'bridge_overture');
  assert.equal(resolveDistrictAmbientTheme('Plaza of Memories', 0.9), 'plaza_fiesta');
  assert.equal(resolveDistrictAmbientTheme('Barrio de los Artistas', 11.7), 'cafe_bolero');
  assert.equal(resolveDistrictAmbientTheme('Estación Central', 2.7), 'station_promenade');
  assert.equal(resolveDistrictAmbientTheme('Crown Stair', 5.4), 'sky_carousel');
  assert.equal(resolveDistrictAmbientTheme('Gallery Casa', 5.4), 'sky_carousel');
  assert.equal(resolveDistrictAmbientTheme('Gallery Balcony Casa', 13.5), 'sky_carousel');
  assert.equal(resolveDistrictAmbientTheme('Puente del Ocaso Casa', 6.5), 'sky_carousel');
  assert.equal(resolveDistrictAmbientTheme('Mirador de las Estrellas', 18.9), 'panteon_serenade');
  assert.equal(resolveDistrictAmbientTheme('Cenote Crystal Cave', 5.4), 'cenote_mystic');
  assert.equal(resolveDistrictAmbientTheme('Lower City', -3.6), 'carnival_mercado');

  // Elevation fallback for multi-elevation stairs and unknown/empty region names
  assert.equal(resolveDistrictAmbientTheme('Hillside Stair', -3.6), 'carnival_mercado');
  assert.equal(resolveDistrictAmbientTheme('Hillside Stair', 2.7), 'plaza_fiesta');
  assert.equal(resolveDistrictAmbientTheme('Hillside Stair', 8.1), 'sky_carousel');
  assert.equal(resolveDistrictAmbientTheme('Hillside Stair', 18.9), 'panteon_serenade');
  assert.ok(validThemes.has(resolveDistrictAmbientTheme('', 0)));
  assert.ok(validThemes.has(resolveDistrictAmbientTheme('Unknown Future District', 12)));
});

test('district ambient bed plays centered music across previously silent regions and Casa interiors while respecting voice ducking, mute, volume, and suspend', () => {
  const merged = mergeDistrictSpeakers(
    district.speakers,
    district.spots,
    district.overlays,
    district.events,
  );
  const silentTargets = [
    'Crown Stair',
    'Lantern Balcony Casa',
    'Gallery Balcony Casa',
    'Puente del Ocaso Casa',
  ];
  const targetPoses = [];
  for (const label of silentTargets) {
    let pose = null;
    for (const w of district.walks) {
      if (w[0] !== label) continue;
      for (const frac of [0.2, 0.5, 0.8]) {
        const candidate = {
          label,
          x: (w[1] + w[2]) * 0.5,
          north: w[3] + (w[4] - w[3]) * frac,
          floor: (w[5] ?? 0) + ((w[6] ?? w[5] ?? 0) - (w[5] ?? 0)) * frac,
          yaw: 0,
        };
        if (evalSpeakers(candidate, merged).presence === 0) {
          pose = candidate;
          break;
        }
      }
      if (pose) break;
    }
    if (!pose) {
      for (const q of district.quads ?? []) {
        if (q[0] !== label) continue;
        const candidate = {
          label,
          x: (q[1] + q[3] + q[5] + q[7]) * 0.25,
          north: (q[2] + q[4] + q[6] + q[8]) * 0.25,
          floor: ((q[9] ?? 0) + (q[10] ?? 0)) * 0.5,
          yaw: 0,
        };
        if (evalSpeakers(candidate, merged).presence === 0) {
          pose = candidate;
          break;
        }
      }
    }
    assert.ok(pose, `expected speaker-free walkable surface for ${label}`);
    targetPoses.push(pose);
  }

  const { withMockWindow } = createMockAudioEnv();
  withMockWindow((env) => {
    const audio = createCocoAudio();
    assert.equal(audio.activeSpeaker, '');
    assert.equal(audio.activeTheme, '');
    audio.unlock();

    const bgmBus = env.gainNodes[1];
    const bgmReverbSend = env.gainNodes[5];
    const dt = 1 / 60;
    let t = 0;

    // 1. Every previously silent region & Casa interior plays centered ambient bed notes
    for (const pose of targetPoses) {
      const startsBefore = env.ctx.oscillatorStarts;
      const panEventsBefore = env.pannerUsageEvents.length;
      for (let f = 0; f < 30; f++) {
        t += dt;
        env.advanceTo(t, { fireEnded: true });
        audio.update(dt, pose, []);
      }
      const expectedTheme = resolveDistrictAmbientTheme(
        regionAt(pose.x, pose.north, pose.floor)?.[0] ?? pose.label,
        pose.floor,
      );
      assert.equal(audio.activeSpeaker, '', `${pose.label} must not report a spatial speaker`);
      assert.equal(audio.activeTheme, expectedTheme, `${pose.label} must activate ambient theme`);
      assert.ok(
        env.ctx.oscillatorStarts > startsBefore,
        `${pose.label} must schedule ambient bed notes above the 0.015 cutoff`,
      );
      const addedPans = env.pannerUsageEvents.slice(panEventsBefore);
      assert.ok(addedPans.length > 0, `${pose.label} must route ambient bed through panners`);
      for (const ev of addedPans) {
        assert.ok(
          Math.abs(ev.pan) < 1e-6,
          `${pose.label} ambient bed must be centered at pan 0, got ${ev.pan}`,
        );
      }
    }

    // 2. Voice ducking ducks bgmBus & bgmReverbSend by VOICE_DUCK_GAIN while ambient bed plays
    const targetsBeforeDuck = bgmBus.gain.targets.length;
    assert.equal(audio.setVoiceDucking(true), true);
    assert.equal(bgmBus.gain.targets.length, targetsBeforeDuck + 1);
    assert.ok(
      Math.abs(bgmBus.gain.targets.at(-1).target - 0.34 * VOICE_DUCK_GAIN) < 1e-6,
      'setVoiceDucking(true) must duck ambient bed on bgmBus by VOICE_DUCK_GAIN',
    );
    assert.ok(
      Math.abs(bgmReverbSend.gain.targets.at(-1).target - 0.34 * VOICE_DUCK_GAIN) < 1e-6,
      'setVoiceDucking(true) must duck ambient bed reverb send by VOICE_DUCK_GAIN',
    );
    audio.setVoiceDucking(false);

    // 3. setMuted(true) and setMusicVolume(0) silence ambient bed note scheduling completely
    const activePose = targetPoses[0];
    audio.setMuted(true);
    const startsMuted = env.ctx.oscillatorStarts;
    for (let f = 0; f < 20; f++) {
      t += dt;
      env.advanceTo(t, { fireEnded: true });
      audio.update(dt, activePose, []);
    }
    assert.equal(
      env.ctx.oscillatorStarts,
      startsMuted,
      'setMuted(true) must stop ambient bed note scheduling',
    );
    audio.setMuted(false);

    audio.setMusicVolume(0);
    const startsZeroVol = env.ctx.oscillatorStarts;
    for (let f = 0; f < 20; f++) {
      t += dt;
      env.advanceTo(t, { fireEnded: true });
      audio.update(dt, activePose, []);
    }
    assert.equal(
      env.ctx.oscillatorStarts,
      startsZeroVol,
      'setMusicVolume(0) must stop ambient bed note scheduling',
    );
    audio.setMusicVolume(1);

    // 4. suspend() resets theme gains and activeTheme cleanly; unlock() resumes smoothly
    audio.suspend();
    assert.equal(audio.activeSpeaker, '');
    assert.equal(audio.activeTheme, '');
    audio.unlock();

    // First small frame after unlock should ramp smoothly from 0 (not spike immediately to full bed)
    const startsRightAfterUnlock = env.ctx.oscillatorStarts;
    t += 0.005;
    env.advanceTo(t, { fireEnded: true });
    audio.update(0.005, activePose, []);
    assert.equal(
      audio.activeTheme,
      resolveDistrictAmbientTheme(activePose.label, activePose.floor),
    );
    // At dt = 0.005, smooth = 1 - exp(-0.018) ~= 0.0178, gain ~= 0.24 * 0.0178 = 0.0043 < 0.015 (no stale spike!)
    assert.equal(
      env.ctx.oscillatorStarts,
      startsRightAfterUnlock,
      'unlock() must ramp ambient bed smoothly from 0 without a stale gain spike',
    );
    for (let f = 0; f < 30; f++) {
      t += dt;
      env.advanceTo(t, { fireEnded: true });
      audio.update(dt, activePose, []);
    }
    assert.ok(
      env.ctx.oscillatorStarts > startsRightAfterUnlock,
      'ambient bed must resume scheduling notes cleanly after unlock()',
    );
  });
});

test('walking from outside a landmark speaker into its radius smoothly blends from centered ambient bed to directional speaker', () => {
  const bridge = speakers.find((s) => s.id === 'spk-bridge-south');
  assert.ok(bridge, 'expected spk-bridge-south');
  const merged = mergeDistrictSpeakers(
    district.speakers,
    district.spots,
    district.overlays,
    district.events,
  );

  const { withMockWindow } = createMockAudioEnv();
  withMockWindow((env) => {
    const audio = createCocoAudio();
    audio.unlock();

    const dt = 1 / 60;
    let t = 0;

    // 1. Outside all merged speakers along Marigold Bridge -> centered ambient bed (pan === 0)
    const outsidePose = {
      x: bridge.x,
      north: 28.4,
      floor: bridge.floor,
      yaw: 0,
    };
    assert.equal(evalSpeakers(outsidePose, merged).presence, 0);
    for (let f = 0; f < 30; f++) {
      t += dt;
      env.advanceTo(t, { fireEnded: true });
      audio.update(dt, outsidePose, []);
    }
    assert.equal(audio.activeSpeaker, '');
    assert.equal(audio.activeTheme, 'bridge_overture');
    const outsidePans = env.pannerUsageEvents.slice();
    assert.ok(outsidePans.length > 0, 'expected ambient bed notes outside spk-bridge-south');
    assert.ok(
      outsidePans.every((e) => Math.abs(e.pan) < 1e-6),
      'ambient bed outside speaker radius must stay centered at pan 0',
    );

    // 2. Step inside speaker radius to the left of speaker -> directional positive pan dominates
    const insidePose = {
      x: bridge.x - 2.0,
      north: bridge.north,
      floor: bridge.floor,
      yaw: 0,
    };
    const panBeforeInside = env.pannerUsageEvents.length;
    for (let f = 0; f < 40; f++) {
      t += dt;
      env.advanceTo(t, { fireEnded: true });
      audio.update(dt, insidePose, []);
    }
    assert.equal(audio.activeSpeaker, bridge.name);
    assert.equal(audio.activeTheme, bridge.theme);
    const insidePans = env.pannerUsageEvents.slice(panBeforeInside);
    assert.ok(
      insidePans.some((e) => e.pan > 0.15),
      'approaching speaker from the left must blend smoothly to positive stereo pan',
    );

    // 3. Step back outside speaker radius -> returns smoothly to centered ambient bed
    const panBeforeReturn = env.pannerUsageEvents.length;
    for (let f = 0; f < 90; f++) {
      t += dt;
      env.advanceTo(t, { fireEnded: true });
      audio.update(dt, outsidePose, []);
    }
    assert.equal(audio.activeSpeaker, '');
    assert.equal(audio.activeTheme, 'bridge_overture');
    const returnPans = env.pannerUsageEvents.slice(panBeforeReturn);
    assert.ok(returnPans.length > 0, 'expected ambient bed notes after leaving speaker radius');
    assert.ok(
      Math.abs(returnPans.at(-1).pan) < 0.05,
      `leaving speaker radius must crossfade pan smoothly back to 0, got ${returnPans.at(-1).pan}`,
    );
  });
});

test('unmuted BGM ducks smoothly near active ensembles, honors VOICE_DUCK_GAIN precedence, and recovers on range exit, empty agents, or sfxVolume === 0', () => {
  const clusters = buildClusteredEnsembleAgents();
  const plazaCluster = clusters.find((c) => c.ensembleId === 'ensemble-npc-mariachi-1');
  assert.ok(plazaCluster && plazaCluster.members.length === 4);

  const { withMockWindow } = createMockAudioEnv();
  withMockWindow((env) => {
    const audio = createCocoAudio();
    audio.unlock();

    const bgmBus = env.gainNodes[1];
    const bgmReverbSend = env.gainNodes[5];
    assert.ok(Math.abs(bgmBus.gain.value - 0.34) < 1e-6);

    // 1. Approach Plaza Mariachi unmuted -> bgmBus and bgmReverbSend duck smoothly below 0.34
    const nearPose = {
      x: plazaCluster.centroid.x,
      north: plazaCluster.centroid.north,
      floor: plazaCluster.centroid.floor,
      yaw: 0,
    };
    let t = 0.2;
    env.advanceTo(t);
    audio.update(0.1, nearPose, plazaCluster.members);
    const duckedTarget = bgmBus.gain.value;
    assert.ok(
      duckedTarget < 0.34 && duckedTarget >= 0.34 * ENSEMBLE_DUCK_MIN_GAIN - 1e-6,
      `expected bgmBus to duck below 0.34 near ensemble, got ${duckedTarget}`,
    );
    assert.ok(
      Math.abs(bgmReverbSend.gain.value - duckedTarget) < 1e-6,
      'bgmReverbSend must track ensemble-ducked bgmBus gain',
    );
    assert.equal(bgmBus.gain.targets.at(-1).constant, ENSEMBLE_DUCK_ATTACK_SEC);

    // 2. Voice chat takes strict precedence (VOICE_DUCK_GAIN) over ensemble ducking
    audio.setVoiceDucking(true);
    const voiceTarget = 0.34 * VOICE_DUCK_GAIN;
    assert.ok(
      Math.abs(bgmBus.gain.value - voiceTarget) < 1e-6,
      `expected VOICE_DUCK_GAIN precedence (${voiceTarget}), got ${bgmBus.gain.value}`,
    );
    t += 0.2;
    env.advanceTo(t);
    audio.update(0.1, nearPose, plazaCluster.members);
    assert.ok(
      Math.abs(bgmBus.gain.value - voiceTarget) < 1e-6,
      'ensemble update must not override active voice ducking',
    );

    // Releasing voice ducking while still near ensemble returns to ensemble-ducked level
    audio.setVoiceDucking(false);
    assert.ok(
      Math.abs(bgmBus.gain.value - duckedTarget) < 1e-6,
      `expected return to ensemble-ducked gain (${duckedTarget}) after voice ends, got ${bgmBus.gain.value}`,
    );

    // 3. Leaving ensemble range (> 20m) recovers smoothly to 0.34
    const farPose = {
      x: plazaCluster.centroid.x + 35,
      north: plazaCluster.centroid.north + 35,
      floor: plazaCluster.centroid.floor,
      yaw: 0,
    };
    t += 0.2;
    env.advanceTo(t);
    audio.update(0.1, farPose, plazaCluster.members);
    assert.ok(
      Math.abs(bgmBus.gain.value - 0.34) < 1e-6,
      `expected bgmBus to recover to 0.34 after leaving range, got ${bgmBus.gain.value}`,
    );
    assert.ok(Math.abs(bgmReverbSend.gain.value - 0.34) < 1e-6);
    assert.equal(bgmBus.gain.targets.at(-1).constant, ENSEMBLE_DUCK_RELEASE_SEC);

    // 4. Empty agents releases ducking back to 0.34
    t += 0.2;
    env.advanceTo(t);
    audio.update(0.1, nearPose, plazaCluster.members);
    assert.ok(bgmBus.gain.value < 0.34);
    t += 0.2;
    env.advanceTo(t);
    audio.update(0.1, nearPose, []);
    assert.ok(
      Math.abs(bgmBus.gain.value - 0.34) < 1e-6,
      `expected empty agents to release ducking to 0.34, got ${bgmBus.gain.value}`,
    );

    // 5. Setting sfxVolume === 0 releases ensemble ducking back to 0.34
    t += 0.2;
    env.advanceTo(t);
    audio.update(0.1, nearPose, plazaCluster.members);
    assert.ok(bgmBus.gain.value < 0.34);
    audio.setSfxVolume(0);
    assert.ok(
      Math.abs(bgmBus.gain.value - 0.34) < 1e-6,
      `expected sfxVolume=0 to release ensemble ducking to 0.34, got ${bgmBus.gain.value}`,
    );
  });
});

test('suspend() restores ensemble-ducked BGM gains via applyEnsembleDuck and preserves muted and voiceDucking states', () => {
  const clusters = buildClusteredEnsembleAgents();
  const plazaCluster = clusters.find((c) => c.ensembleId === 'ensemble-npc-mariachi-1');
  assert.ok(plazaCluster && plazaCluster.members.length === 4);

  const nearPose = {
    x: plazaCluster.centroid.x,
    north: plazaCluster.centroid.north,
    floor: plazaCluster.centroid.floor,
    yaw: 0,
  };
  const farPose = {
    x: plazaCluster.centroid.x + 100,
    north: plazaCluster.centroid.north + 100,
    floor: plazaCluster.centroid.floor,
    yaw: 0,
  };

  const { withMockWindow } = createMockAudioEnv();
  withMockWindow((env) => {
    const audio = createCocoAudio();

    // 1. Calling suspend() before unlock() is a safe no-op
    audio.suspend();
    assert.equal(env.ctx, null, 'suspend() before unlock() must not create an AudioContext');

    audio.unlock();
    const bgmBus = env.gainNodes[1];
    const bgmReverbSend = env.gainNodes[5];
    assert.ok(Math.abs(bgmBus.gain.value - 0.34) < 1e-6);

    // 2. Suspend near an ensemble -> restores bgmBus & bgmReverbSend to 0.34 and stays at 0.34 after unlock() away from ensembles
    let t = 0.2;
    env.advanceTo(t);
    audio.update(0.1, nearPose, plazaCluster.members);
    const duckedTarget = bgmBus.gain.value;
    assert.ok(
      duckedTarget < 0.34 && duckedTarget >= 0.34 * ENSEMBLE_DUCK_MIN_GAIN - 1e-6,
      `expected bgmBus to duck below 0.34 near ensemble, got ${duckedTarget}`,
    );
    assert.ok(Math.abs(bgmReverbSend.gain.value - duckedTarget) < 1e-6);

    audio.suspend();
    assert.ok(
      Math.abs(bgmBus.gain.value - 0.34) < 1e-6,
      `expected suspend() to restore bgmBus gain to 0.34, got ${bgmBus.gain.value}`,
    );
    assert.ok(
      Math.abs(bgmReverbSend.gain.value - 0.34) < 1e-6,
      `expected suspend() to restore bgmReverbSend gain to 0.34, got ${bgmReverbSend.gain.value}`,
    );
    assert.equal(bgmBus.gain.targets.at(-1).constant, ENSEMBLE_DUCK_RELEASE_SEC);
    assert.equal(bgmReverbSend.gain.targets.at(-1).constant, ENSEMBLE_DUCK_RELEASE_SEC);

    audio.unlock();
    for (let f = 0; f < 10; f++) {
      t += 0.1;
      env.advanceTo(t);
      audio.update(0.1, farPose, plazaCluster.members);
    }
    assert.ok(
      Math.abs(bgmBus.gain.value - 0.34) < 1e-6,
      `expected bgmBus to remain at 0.34 after resume away from ensembles, got ${bgmBus.gain.value}`,
    );
    assert.ok(
      Math.abs(bgmReverbSend.gain.value - 0.34) < 1e-6,
      `expected bgmReverbSend to remain at 0.34 after resume away from ensembles, got ${bgmReverbSend.gain.value}`,
    );

    // Resuming near an ensemble re-ducks on the first update frame
    t += 0.1;
    env.advanceTo(t);
    audio.update(0.1, nearPose, plazaCluster.members);
    assert.ok(
      bgmBus.gain.value < 0.34,
      `expected bgmBus to re-duck when resuming near ensemble, got ${bgmBus.gain.value}`,
    );
    audio.suspend();
    audio.unlock();
    t += 0.1;
    env.advanceTo(t);
    audio.update(0.1, nearPose, plazaCluster.members);
    assert.ok(
      Math.abs(bgmBus.gain.value - duckedTarget) < 1e-6,
      `expected immediate re-duck to ${duckedTarget} on first update near ensemble, got ${bgmBus.gain.value}`,
    );

    // 3. Muted state is preserved across suspend(), while ensembleDuckGain resets for later unmute away from ensembles
    audio.setMuted(true);
    assert.equal(bgmBus.gain.value, 0);
    assert.equal(bgmReverbSend.gain.value, 0);
    const mutedBgmTargets = bgmBus.gain.targets.length;
    const mutedReverbTargets = bgmReverbSend.gain.targets.length;
    audio.suspend();
    assert.equal(bgmBus.gain.value, 0, 'suspend() while muted must preserve bgmBus silence');
    assert.equal(
      bgmReverbSend.gain.value,
      0,
      'suspend() while muted must preserve bgmReverbSend silence',
    );
    assert.equal(
      bgmBus.gain.targets.length,
      mutedBgmTargets,
      'suspend() while muted must not schedule bgmBus gain updates',
    );
    assert.equal(
      bgmReverbSend.gain.targets.length,
      mutedReverbTargets,
      'suspend() while muted must not schedule bgmReverbSend gain updates',
    );
    audio.unlock();
    audio.setMuted(false);
    assert.ok(
      Math.abs(bgmBus.gain.value - 0.34) < 1e-6,
      `expected unmuting after suspend() to restore 0.34, got ${bgmBus.gain.value}`,
    );
    assert.ok(Math.abs(bgmReverbSend.gain.value - 0.34) < 1e-6);

    // 4. Active voice ducking is preserved across suspend(), while ensembleDuckGain resets for later voice release
    t += 0.2;
    env.advanceTo(t);
    audio.update(0.1, nearPose, plazaCluster.members);
    assert.ok(bgmBus.gain.value < 0.34);
    audio.setVoiceDucking(true);
    const voiceTarget = 0.34 * VOICE_DUCK_GAIN;
    assert.ok(Math.abs(bgmBus.gain.value - voiceTarget) < 1e-6);
    const voiceBgmTargets = bgmBus.gain.targets.length;
    const voiceReverbTargets = bgmReverbSend.gain.targets.length;
    audio.suspend();
    assert.ok(
      Math.abs(bgmBus.gain.value - voiceTarget) < 1e-6,
      `suspend() during voice ducking must preserve VOICE_DUCK_GAIN (${voiceTarget}), got ${bgmBus.gain.value}`,
    );
    assert.ok(
      Math.abs(bgmReverbSend.gain.value - voiceTarget) < 1e-6,
      `suspend() during voice ducking must preserve bgmReverbSend VOICE_DUCK_GAIN (${voiceTarget}), got ${bgmReverbSend.gain.value}`,
    );
    assert.equal(
      bgmBus.gain.targets.length,
      voiceBgmTargets,
      'suspend() during voice ducking must not override bgmBus gain',
    );
    assert.equal(
      bgmReverbSend.gain.targets.length,
      voiceReverbTargets,
      'suspend() during voice ducking must not override bgmReverbSend gain',
    );
    audio.unlock();
    audio.setVoiceDucking(false);
    assert.ok(
      Math.abs(bgmBus.gain.value - 0.34) < 1e-6,
      `expected releasing voice ducking after suspend() to restore 0.34, got ${bgmBus.gain.value}`,
    );
    assert.ok(Math.abs(bgmReverbSend.gain.value - 0.34) < 1e-6);
  });
});

test('guitarist holds each NPC_RIFFS.guitar chord riff for 8 consecutive ensemble steps', () => {
  const chord0PitchClasses = new Set([2, 6, 9]); // D, F#, A (D major riff [62,66,69,74,78,74,69,66])
  const chord1PitchClasses = new Set([7, 11, 2, 6]); // G, B, D, F# (G major riff [67,71,74,79,78,74,71,67])
  const midiFromFreq = (f) => Math.round(69 + 12 * Math.log2(f / 440));
  const pc = (m) => ((m % 12) + 12) % 12;

  const { withMockWindow } = createMockAudioEnv();
  withMockWindow((env) => {
    const audio = createCocoAudio();
    audio.unlock();
    audio.setMuted(true); // isolate guitar oscillators from BGM

    const centroid = Object.freeze({ x: 0, north: 70, floor: 0.9 });
    const guitarist = {
      id: 'npc-mariachi-1',
      def: { id: 'npc-mariachi-1', sound: 'guitar', prop: 'guitar' },
      x: 0,
      north: 70,
      floor: 0.9,
      talkTimer: 0,
      ensembleId: 'ensemble-npc-mariachi-1',
      ensembleCentroid: centroid,
    };
    const listener = { x: 0, north: 71, floor: 0.9, yaw: 0 };

    const stepMidis = [];
    let t = 0;
    const dt = 0.05;
    for (let f = 0; f < 100 && stepMidis.length < 10; f++) {
      const nodesBefore = env.nodes.length;
      t += dt;
      env.advanceTo(t, { fireEnded: true });
      audio.update(dt, listener, [guitarist]);
      env.trackStartedSources();
      const newOscs = env.nodes
        .slice(nodesBefore)
        .filter((n) => n.kind === 'OscillatorNode' && n.frequency?.value > 100);
      if (newOscs.length > 0) {
        stepMidis.push(newOscs.map((o) => midiFromFreq(o.frequency.value)));
      }
    }

    assert.ok(stepMidis.length >= 10, `expected >= 10 guitar steps, got ${stepMidis.length}`);
    // Steps 0..7 must all belong to chord 0 (D major: D, F#, A)
    for (let s = 0; s < 8; s++) {
      for (const m of stepMidis[s]) {
        assert.ok(
          chord0PitchClasses.has(pc(m)),
          `step ${s} played MIDI ${m} (pc ${pc(m)}) outside D-major chord 0 riff (all notes: ${JSON.stringify(stepMidis[s])})`,
        );
      }
    }
    // Step 8 must switch to chord 1 (G major: starts on G=67, pc 7)
    assert.ok(
      stepMidis[8].some((m) => pc(m) === 7) &&
        stepMidis[8].every((m) => chord1PitchClasses.has(pc(m))),
      `expected step 8 to transition to G-major chord 1 riff, got MIDI ${JSON.stringify(stepMidis[8])}`,
    );
  });
});

test('updateNpcs reserves all 4 quartet slots for ensemble-npc-mariachi-1 even when solo npc-plaza-walker-1 is 1.5m from the listener', () => {
  const clusters = buildClusteredEnsembleAgents();
  const plazaCluster = clusters.find((c) => c.ensembleId === 'ensemble-npc-mariachi-1');
  assert.ok(plazaCluster && plazaCluster.members.length === 4);

  const walkerDef = navNpcs.find((n) => n.id === 'npc-plaza-walker-1');
  assert.ok(walkerDef, 'expected npc-plaza-walker-1 in shared/navigation.js');

  const { withMockWindow } = createMockAudioEnv();
  withMockWindow((env) => {
    const audio = createCocoAudio();
    audio.unlock();

    const listener = {
      x: plazaCluster.centroid.x,
      north: plazaCluster.centroid.north,
      floor: plazaCluster.centroid.floor,
      yaw: 0,
    };

    // Place solo walker 1.5m from listener (closer than every quartet member)
    const soloWalker = {
      id: walkerDef.id,
      def: walkerDef,
      x: listener.x + 1.5,
      north: listener.north,
      floor: listener.floor,
      talkTimer: 0,
      ensembleId: null,
      ensembleCentroid: null,
    };

    const triggered = new Set();
    const unsub = audio.onNpcPhrase((agent) => {
      triggered.add(agent.def.id);
    });

    env.advanceTo(1.0);
    audio.update(0.1, listener, [soloWalker, ...plazaCluster.members]);
    env.trackStartedSources();

    for (const member of plazaCluster.members) {
      assert.ok(
        triggered.has(member.id),
        `expected quartet member ${member.id} to trigger without eviction by npc-plaza-walker-1`,
      );
    }
    assert.equal(
      triggered.has('npc-plaza-walker-1'),
      false,
      'solo walker must not evict 4th quartet member when all 4 ensemble slots are active',
    );
    unsub();
  });
});

test('audio.update suppresses alebrije flyby audio in caves, tunnels, gyms, and enclosed buildings while playing in outdoor plazas and streets', () => {
  const { withMockWindow } = createMockAudioEnv();
  withMockWindow(({ advanceTo, scheduled }) => {
    const audio = createCocoAudio();
    audio.unlock();
    audio.setMusicVolume(0);

    let queryCalls = 0;
    const mockFlock = {
      queryNearestAudioTarget(x, north, floor, _maxHorizDist, out) {
        queryCalls += 1;
        Object.assign(out, {
          id: 'alebrije-plaza-eagle',
          archetype: 'eagle',
          wingBeatRate: 4.0,
          x: x + 10,
          y: floor + 22,
          z: -north,
          north,
          horizDist: 10,
          dist: Math.hypot(10, 22 - 1.65),
          swooping: false,
        });
        return out;
      },
    };

    const interiorRegionSet = new Set();
    for (const pt of district.interiors) {
      const [x, north, floor] = Array.isArray(pt) ? pt : [pt.x, pt.north, pt.floor];
      const name = regionAt(x, north, floor)?.[0];
      if (name && name !== 'Estación Central') interiorRegionSet.add(name);
    }
    const enclosedSpots = district.spots.filter((s) => {
      const reg = regionAt(s.x, s.north, s.floor)?.[0] ?? '';
      return (
        interiorRegionSet.has(reg) ||
        s.kind === 'cave' ||
        s.kind === 'tunnel' ||
        s.kind === 'fitness'
      );
    });
    assert.equal(enclosedSpots.length, 40, 'expected 40 strictly enclosed/underground spots');

    let t = 1.0;
    for (const spot of enclosedSpots) {
      t += 10.0;
      advanceTo(t, { fireEnded: true });
      const queriesBefore = queryCalls;
      const schedBefore = scheduled.length;
      audio.update(
        ALEBRIJE_SCAN_CADENCE_SEC + 0.05,
        { x: spot.x, north: spot.north, floor: spot.floor, yaw: 0 },
        [],
        mockFlock,
      );
      assert.equal(
        queryCalls,
        queriesBefore,
        `expected 0 flyby queries at enclosed spot ${spot.id}`,
      );
      assert.equal(
        scheduled.length,
        schedBefore,
        `expected 0 flyby audio events at enclosed spot ${spot.id}`,
      );
    }

    // Outdoor plazas and streets sharing interior vocabulary must play flyby audio
    const outdoorLocations = [
      district.spots.find((s) => s.id === 'spot-plaza-supermercado'),
      district.spots.find((s) => s.id === 'plaza-mirador-w'),
      district.spots.find((s) => s.id === 'plaza-acantilado'),
      district.spots.find((s) => s.id === 'plaza-estacion'),
      district.spots.find((s) => s.id === 'plaza-ofrenda'),
    ];
    const panaderiaQuad = district.quads.find((q) => q[0] === 'Callejón de la Panadería');
    assert.ok(panaderiaQuad, 'expected Callejón de la Panadería quad');
    outdoorLocations.push({
      id: 'callejon-panaderia',
      x: (panaderiaQuad[1] + panaderiaQuad[3] + panaderiaQuad[5] + panaderiaQuad[7]) / 4,
      north: (panaderiaQuad[2] + panaderiaQuad[4] + panaderiaQuad[6] + panaderiaQuad[8]) / 4,
      floor: (panaderiaQuad[9] + panaderiaQuad[10]) / 2,
    });

    for (const loc of outdoorLocations) {
      assert.ok(loc, 'expected outdoor test location');
      t += 10.0;
      advanceTo(t, { fireEnded: true });
      const queriesBefore = queryCalls;
      const schedBefore = scheduled.length;
      audio.update(
        ALEBRIJE_SCAN_CADENCE_SEC + 0.05,
        { x: loc.x, north: loc.north, floor: loc.floor, yaw: 0 },
        [],
        mockFlock,
      );
      assert.equal(
        queryCalls,
        queriesBefore + 1,
        `expected flyby query at outdoor location ${loc.id}`,
      );
      assert.ok(
        scheduled.length > schedBefore,
        `expected flyby audio events at outdoor location ${loc.id}`,
      );
    }
  });
});

test('ensemble audio isolates across enclosures, distinct indoor rooms, and >= 1.5m floor deltas while releasing BGM ducking', () => {
  assert.equal(NPC_ENSEMBLE_MAX_FLOOR_DELTA, 1.5);
  const clusters = buildClusteredEnsembleAgents();
  const plazaCluster = clusters.find((c) => c.ensembleId === 'ensemble-npc-mariachi-1');
  const palacioCluster = clusters.find((c) => c.ensembleId === 'ensemble-npc-palacio-host');
  assert.ok(plazaCluster && palacioCluster);

  const annotateSpace = (members) =>
    members.map((m) => {
      const regionName = regionAt(m.x, m.north, m.floor)?.[0] ?? '';
      return { ...m, regionName, enclosed: isEnclosedLocation({ regionName }) };
    });

  const plazaMembers = annotateSpace(plazaCluster.members);
  const palacioMembers = annotateSpace(palacioCluster.members);
  const allEnsembleMembers = [...plazaMembers, ...palacioMembers];

  const { withMockWindow } = createMockAudioEnv();
  withMockWindow(({ gainNodes, advanceTo, trackStartedSources }) => {
    const audio = createCocoAudio();
    audio.unlock();
    const bgmBus = gainNodes[1];
    const fullBgmGain = 0.34;

    const heard = [];
    const unsub = audio.onNpcPhrase((agent, kind, gain) => {
      heard.push({ id: agent.def.id, ensembleId: agent.ensembleId, kind, gain });
    });

    const latestBgmTarget = () =>
      bgmBus.gain.targets.length > 0
        ? bgmBus.gain.targets[bgmBus.gain.targets.length - 1].target
        : bgmBus.gain.value;

    let t = 1.0;

    // 1. Outdoor Plaza of Memories -> outdoor mariachi ensemble plays and ducks BGM
    heard.length = 0;
    advanceTo(t);
    audio.update(0.1, { x: 0, north: 72, floor: 0.9, yaw: 0 }, allEnsembleMembers);
    trackStartedSources();
    assert.ok(
      heard.some((e) => e.ensembleId === 'ensemble-npc-mariachi-1'),
      'expected outdoor mariachi ensemble to play in Plaza of Memories',
    );
    assert.ok(
      latestBgmTarget() < fullBgmGain - 0.02,
      `expected BGM to duck in Plaza of Memories, got target=${latestBgmTarget()}`,
    );

    // 2. Move into enclosed Lantern Street Shop (Papel Picado Atelier) -> mariachi silenced and BGM returns to 1.0
    const atelierSpot = district.spots.find((s) => s.name === 'Papel Picado Atelier');
    assert.ok(atelierSpot, 'expected Papel Picado Atelier spot');
    assert.equal(
      regionAt(atelierSpot.x, atelierSpot.north, atelierSpot.floor)?.[0],
      'Lantern Street Shop',
    );
    heard.length = 0;
    t += 1.0;
    advanceTo(t, { fireEnded: true });
    audio.update(
      0.1,
      { x: atelierSpot.x, north: atelierSpot.north, floor: atelierSpot.floor, yaw: 0 },
      allEnsembleMembers,
    );
    trackStartedSources();
    assert.equal(
      heard.length,
      0,
      `expected outdoor mariachi to be silent inside Lantern Street Shop, got ${JSON.stringify(heard)}`,
    );
    assert.ok(
      Math.abs(latestBgmTarget() - fullBgmGain) < 1e-6,
      `expected BGM gain to restore to ${fullBgmGain} inside Lantern Street Shop, got ${latestBgmTarget()}`,
    );

    // 3. Standing inside Palacio de los Recuerdos -> indoor palacio ensemble plays and ducks BGM
    heard.length = 0;
    t += 1.0;
    advanceTo(t, { fireEnded: true });
    audio.update(0.1, { x: 0, north: 104.5, floor: 2.7, yaw: 0 }, allEnsembleMembers);
    trackStartedSources();
    assert.ok(
      heard.some((e) => e.ensembleId === 'ensemble-npc-palacio-host'),
      'expected indoor palacio ensemble to play inside Palacio de los Recuerdos',
    );
    assert.ok(
      latestBgmTarget() < fullBgmGain - 0.02,
      `expected BGM to duck inside Palacio de los Recuerdos, got ${latestBgmTarget()}`,
    );

    // 4. Move outdoors to Belfry Court (4.3m away on same floor) -> indoor palacio ensemble silenced and BGM un-ducked
    assert.equal(regionAt(0, 100.2, 2.7)?.[0], 'Belfry Court');
    heard.length = 0;
    t += 1.0;
    advanceTo(t, { fireEnded: true });
    audio.update(0.1, { x: 0, north: 100.2, floor: 2.7, yaw: 0 }, allEnsembleMembers);
    trackStartedSources();
    assert.equal(
      heard.length,
      0,
      `expected indoor palacio ensemble to be silent in outdoor Belfry Court, got ${JSON.stringify(heard)}`,
    );
    assert.ok(
      Math.abs(latestBgmTarget() - fullBgmGain) < 1e-6,
      `expected BGM un-ducked (${fullBgmGain}) in Belfry Court, got ${latestBgmTarget()}`,
    );

    // 5. Indoor-room-to-indoor-room isolation: Belfry Court Casa vs Palacio de los Recuerdos (same floor, ~7m apart)
    const palacioHostOnly = palacioMembers.filter((m) => m.id === 'npc-palacio-host');
    assert.equal(palacioHostOnly[0].regionName, 'Palacio de los Recuerdos');
    assert.equal(regionAt(-10, 103.5, 2.7)?.[0], 'Belfry Court Casa');
    heard.length = 0;
    t += 1.0;
    advanceTo(t, { fireEnded: true });
    audio.update(0.1, { x: -10, north: 103.5, floor: 2.7, yaw: 0 }, palacioHostOnly);
    trackStartedSources();
    assert.equal(
      heard.length,
      0,
      'expected indoor ensemble in Palacio de los Recuerdos to stay silent inside Belfry Court Casa',
    );
    assert.ok(Math.abs(latestBgmTarget() - fullBgmGain) < 1e-6);

    // 6. Cross-floor isolation: >= 1.5m above or below an active same-enclosure ensemble stays silent & un-ducked
    const flatEnsemble = [
      {
        id: 'syn-floor-1',
        def: { id: 'syn-floor-1', sound: 'guitar', prop: 'guitar' },
        x: 999,
        north: 999,
        floor: 5.0,
        talkTimer: 0,
        ensembleId: 'ensemble-syn-floor',
        ensembleCentroid: { x: 999, north: 999, floor: 5.0 },
        regionName: '',
        enclosed: false,
      },
      {
        id: 'syn-floor-2',
        def: { id: 'syn-floor-2', sound: 'violin', prop: 'violin' },
        x: 1001,
        north: 999,
        floor: 5.0,
        talkTimer: 0,
        ensembleId: 'ensemble-syn-floor',
        ensembleCentroid: { x: 999, north: 999, floor: 5.0 },
        regionName: '',
        enclosed: false,
      },
    ];

    for (const listenerFloor of [6.5, 3.5]) {
      heard.length = 0;
      t += 1.0;
      advanceTo(t, { fireEnded: true });
      audio.update(0.1, { x: 999, north: 999, floor: listenerFloor, yaw: 0 }, flatEnsemble);
      trackStartedSources();
      assert.equal(
        heard.length,
        0,
        `expected ensemble at floor=5.0 to be silent at listenerFloor=${listenerFloor}`,
      );
      assert.ok(
        Math.abs(latestBgmTarget() - fullBgmGain) < 1e-6,
        `expected BGM un-ducked at listenerFloor=${listenerFloor}, got ${latestBgmTarget()}`,
      );
    }

    // Within floor band (< 1.5m) -> audible and ducks BGM
    heard.length = 0;
    t += 1.0;
    advanceTo(t, { fireEnded: true });
    audio.update(0.1, { x: 999, north: 999, floor: 6.4, yaw: 0 }, flatEnsemble);
    trackStartedSources();
    assert.equal(heard.length, 2, 'expected both ensemble members audible at 1.4m floor delta');
    assert.ok(
      latestBgmTarget() < fullBgmGain - 0.02,
      `expected BGM to duck at 1.4m floor delta, got ${latestBgmTarget()}`,
    );

    // 7. Upper Lantern Balcony above Plaza of Memories -> silent and un-ducked
    heard.length = 0;
    t += 1.0;
    advanceTo(t, { fireEnded: true });
    audio.update(0.1, { x: 0, north: 58, floor: 9.0, yaw: 0 }, allEnsembleMembers);
    trackStartedSources();
    assert.equal(heard.length, 0, 'expected Plaza of Memories ensemble silent on Lantern Balcony');
    assert.ok(Math.abs(latestBgmTarget() - fullBgmGain) < 1e-6);

    unsub();
  });
});

test('solo NPC proximity audio enforces enclosure isolation for enclosed cafes and distinct indoor rooms', () => {
  const miradorDef = district.npcs.find((n) => n.id === 'npc-cafe-mirador');
  const acantiladoDef = district.npcs.find((n) => n.id === 'npc-cafe-acantilado');
  assert.ok(miradorDef && acantiladoDef, 'expected npc-cafe-mirador and npc-cafe-acantilado');

  const makeSoloAgent = (def) => {
    const [x, north, floor] = def.path[0];
    const regionName = regionAt(x, north, floor)?.[0] ?? '';
    return {
      def,
      x,
      north,
      floor,
      talkTimer: 0,
      ensembleId: null,
      ensembleCentroid: null,
      regionName,
      enclosed: isEnclosedLocation({ regionName }),
    };
  };

  const miradorAgent = makeSoloAgent(miradorDef);
  const acantiladoAgent = makeSoloAgent(acantiladoDef);
  assert.equal(miradorAgent.enclosed, true, 'npc-cafe-mirador must be enclosed');
  assert.equal(acantiladoAgent.enclosed, true, 'npc-cafe-acantilado must be enclosed');

  const { withMockWindow } = createMockAudioEnv();
  withMockWindow(({ advanceTo, trackStartedSources }) => {
    const audio = createCocoAudio();
    audio.unlock();

    const heard = [];
    const unsub = audio.onNpcPhrase((agent, kind, gain) => {
      heard.push({ id: agent.def.id, kind, gain });
    });

    let t = 1.0;
    const stepAudio = (listener, agents, steps = 5, dtStep = 0.6) => {
      heard.length = 0;
      for (let s = 0; s < steps; s++) {
        t += dtStep;
        advanceTo(t, { fireEnded: true });
        audio.update(0.1, listener, agents);
        trackStartedSources();
      }
    };

    // 1. Outdoor listener 0.5m from npc-cafe-mirador -> 0 solo audio slots
    const miradorOutdoor = { x: -198, north: 216.5, floor: 8.1, yaw: 0 };
    const miradorOutdoorRegion = regionAt(
      miradorOutdoor.x,
      miradorOutdoor.north,
      miradorOutdoor.floor,
    )?.[0];
    assert.equal(isEnclosedLocation({ regionName: miradorOutdoorRegion }), false);
    assert.ok(
      Math.hypot(miradorOutdoor.x - miradorAgent.x, miradorOutdoor.north - miradorAgent.north) <=
        0.5 + 1e-6,
    );
    stepAudio(miradorOutdoor, [miradorAgent]);
    assert.equal(
      heard.length,
      0,
      `expected 0 solo audio slots outside npc-cafe-mirador, got ${JSON.stringify(heard)}`,
    );

    // 2. Step inside Café del Mirador (same room) -> npc-cafe-mirador plays normally
    stepAudio({ x: miradorAgent.x, north: miradorAgent.north, floor: miradorAgent.floor, yaw: 0 }, [
      miradorAgent,
    ]);
    assert.ok(
      heard.some((e) => e.id === 'npc-cafe-mirador'),
      'expected npc-cafe-mirador to play when listener is inside the same cafe',
    );

    // 3. Outdoor listener 1.5m from npc-cafe-acantilado -> 0 solo audio slots
    const acantiladoOutdoor = { x: -166, north: 286.5, floor: 10.2, yaw: 0 };
    const acantiladoOutdoorRegion = regionAt(
      acantiladoOutdoor.x,
      acantiladoOutdoor.north,
      acantiladoOutdoor.floor,
    )?.[0];
    assert.equal(isEnclosedLocation({ regionName: acantiladoOutdoorRegion }), false);
    assert.ok(
      Math.hypot(
        acantiladoOutdoor.x - acantiladoAgent.x,
        acantiladoOutdoor.north - acantiladoAgent.north,
      ) <=
        1.5 + 1e-6,
    );
    stepAudio(acantiladoOutdoor, [acantiladoAgent]);
    assert.equal(
      heard.length,
      0,
      `expected 0 solo audio slots outside npc-cafe-acantilado, got ${JSON.stringify(heard)}`,
    );

    // 4. Step inside Chocolatería del Acantilado -> npc-cafe-acantilado plays normally
    stepAudio(
      { x: acantiladoAgent.x, north: acantiladoAgent.north, floor: acantiladoAgent.floor, yaw: 0 },
      [acantiladoAgent],
    );
    assert.ok(
      heard.some((e) => e.id === 'npc-cafe-acantilado'),
      'expected npc-cafe-acantilado to play when listener is inside the same cafe',
    );

    // 5. Distinct enclosed rooms within 2m -> 0 solo audio slots
    const otherRoomSolo = {
      def: { id: 'npc-other-room', prop: 'coffee', sound: 'coffee', role: 'Barista' },
      x: miradorAgent.x + 1.0,
      north: miradorAgent.north,
      floor: miradorAgent.floor,
      talkTimer: 0,
      ensembleId: null,
      ensembleCentroid: null,
      regionName: 'Palacio de los Recuerdos',
      enclosed: true,
    };
    stepAudio({ x: miradorAgent.x, north: miradorAgent.north, floor: miradorAgent.floor, yaw: 0 }, [
      otherRoomSolo,
    ]);
    assert.equal(heard.length, 0, 'expected solo NPC in a distinct enclosed room to remain silent');

    unsub();
  });
});
