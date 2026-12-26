import assert from 'node:assert/strict';
import { test } from 'node:test';
import { canStand, floorAt, speakers } from '../shared/navigation.js';
import {
  createCocoAudio,
  evaluateSpeakers,
  NPC_AUDIO_MAX_DIST,
  NPC_AUDIO_REF_DIST,
  npcAttenuation,
  speakerAttenuation,
} from '../src/audio.js';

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

test('evaluateSpeakers plays right next to a speaker and goes completely silent once outside range', () => {
  const bridge = speakers.find((s) => s.id === 'spk-bridge-south');
  assert.ok(bridge, 'expected spk-bridge-south');

  const atSpeaker = evaluateSpeakers({
    x: bridge.x,
    north: bridge.north,
    floor: bridge.floor,
    yaw: 0,
  });
  assert.equal(atSpeaker.activeTheme, bridge.theme);
  assert.equal(atSpeaker.activeSpeaker, bridge.name);
  assert.ok(
    atSpeaker.presence >= 0.95,
    `expected strong presence at speaker, got ${atSpeaker.presence}`,
  );

  // Walking just past the narrow radius along Marigold Bridge must be completely silent (no global echo)
  const justOutside = evaluateSpeakers({
    x: bridge.x,
    north: bridge.north + bridge.radius + 0.5,
    floor: bridge.floor,
    yaw: 0,
  });
  assert.equal(justOutside.presence, 0);
  assert.equal(justOutside.totalW, 0);
  assert.deepEqual(justOutside.top2, []);
  assert.equal(justOutside.activeSpeaker, '');
  assert.equal(justOutside.activeTheme, '');

  // Different vertical terrace above/below must not bleed through
  const differentFloor = evaluateSpeakers({
    x: bridge.x,
    north: bridge.north,
    floor: bridge.floor + 4.0,
    yaw: 0,
  });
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
