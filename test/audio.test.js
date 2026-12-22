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
  const bridge = speakers.find(s => s.id === 'spk-bridge-south');
  assert.ok(bridge, 'expected spk-bridge-south');

  const atSpeaker = evaluateSpeakers({ x: bridge.x, north: bridge.north, floor: bridge.floor, yaw: 0 });
  assert.equal(atSpeaker.activeTheme, bridge.theme);
  assert.equal(atSpeaker.activeSpeaker, bridge.name);
  assert.ok(atSpeaker.presence >= 0.95, `expected strong presence at speaker, got ${atSpeaker.presence}`);

  // Walking just past the narrow radius along Marigold Bridge must be completely silent (no global echo)
  const justOutside = evaluateSpeakers({ x: bridge.x, north: bridge.north + bridge.radius + 0.5, floor: bridge.floor, yaw: 0 });
  assert.equal(justOutside.presence, 0);
  assert.equal(justOutside.totalW, 0);
  assert.deepEqual(justOutside.top2, []);
  assert.equal(justOutside.activeSpeaker, '');
  assert.equal(justOutside.activeTheme, '');

  // Different vertical terrace above/below must not bleed through
  const differentFloor = evaluateSpeakers({ x: bridge.x, north: bridge.north, floor: bridge.floor + 4.0, yaw: 0 });
  assert.equal(differentFloor.presence, 0);
});

test('NPC proximity music range is tightly localized within 4.5 metres', () => {
  assert.ok(NPC_AUDIO_MAX_DIST <= 4.5, `expected NPC_AUDIO_MAX_DIST <= 4.5m, got ${NPC_AUDIO_MAX_DIST}`);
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
  assert.equal(audio.unlocked, false);
});

function createFakeAudioEnv() {
  const instances = [];
  const makeParam = (initial = 0) => ({
    value: initial,
    setValueAtTime(v) { this.value = v; },
    linearRampToValueAtTime(v) { this.value = v; },
    exponentialRampToValueAtTime(v) { this.value = v; },
    setTargetAtTime(v) { this.value = v; },
  });
  const makeNode = (extra = {}) => ({
    ...extra,
    connect(dest) { return dest; },
  });

  class FakeAudioContext {
    constructor() {
      this.sampleRate = 1000;
      this.currentTime = 0;
      this.state = 'running';
      this.destination = {};
      this.suspendCalls = 0;
      this.resumeCalls = 0;
      this.oscillatorStarts = 0;
      instances.push(this);
    }
    createDynamicsCompressor() {
      return makeNode({
        threshold: makeParam(-14),
        knee: makeParam(18),
        ratio: makeParam(4),
        attack: makeParam(0.008),
        release: makeParam(0.18),
      });
    }
    createGain() {
      return makeNode({ gain: makeParam(1) });
    }
    createConvolver() {
      return makeNode({ buffer: null });
    }
    createBuffer(channels, length) {
      const data = Array.from({ length: channels }, () => new Float32Array(length));
      return { getChannelData: ch => data[ch] };
    }
    createStereoPanner() {
      return makeNode({ pan: makeParam(0) });
    }
    createBiquadFilter() {
      return makeNode({ type: 'lowpass', frequency: makeParam(1000), Q: makeParam(1) });
    }
    createOscillator() {
      const ctx = this;
      return makeNode({
        type: 'sine',
        frequency: makeParam(440),
        detune: makeParam(0),
        start() { ctx.oscillatorStarts += 1; },
        stop() {},
      });
    }
    createBufferSource() {
      return makeNode({ buffer: null, playbackRate: makeParam(1), start() {}, stop() {} });
    }
    suspend() {
      this.suspendCalls += 1;
      this.state = 'suspended';
      return Promise.resolve();
    }
    resume() {
      this.resumeCalls += 1;
      this.state = 'running';
      return Promise.resolve();
    }
  }

  return { FakeAudioContext, instances };
}

test('suspend() stops running AudioContext, resets active theme state, and unlock() resumes it', () => {
  const previousWindow = globalThis.window;
  const { FakeAudioContext, instances } = createFakeAudioEnv();
  globalThis.window = { AudioContext: FakeAudioContext };
  try {
    const audio = createCocoAudio();
    const bridge = speakers.find(s => s.id === 'spk-bridge-south');
    assert.ok(bridge, 'expected spk-bridge-south');

    // Suspending before unlock should be a safe no-op and must not construct an AudioContext.
    audio.suspend();
    assert.equal(instances.length, 0);
    assert.equal(audio.unlocked, false);

    // Unlocking creates a running context and allows spatial updates to activate a theme.
    audio.unlock();
    assert.equal(instances.length, 1);
    const ctx = instances[0];
    assert.equal(audio.unlocked, true);
    assert.equal(ctx.state, 'running');

    audio.update(0.05, { x: bridge.x, north: bridge.north, floor: bridge.floor, yaw: 0 }, []);
    assert.equal(audio.activeSpeaker, bridge.name);
    assert.equal(audio.activeTheme, bridge.theme);
    const startsWhileActive = ctx.oscillatorStarts;
    assert.ok(startsWhileActive > 0, 'expected notes to be scheduled while unlocked near a speaker');

    // Suspending stops the context, clears active speaker/theme, and halts further scheduling.
    audio.suspend();
    assert.equal(ctx.suspendCalls, 1);
    assert.equal(ctx.state, 'suspended');
    assert.equal(audio.unlocked, false);
    assert.equal(audio.activeSpeaker, '');
    assert.equal(audio.activeTheme, '');

    ctx.currentTime += 1.0;
    audio.update(0.05, { x: bridge.x, north: bridge.north, floor: bridge.floor, yaw: 0 }, []);
    assert.equal(ctx.oscillatorStarts, startsWhileActive, 'no notes should schedule while suspended');
    assert.equal(audio.activeSpeaker, '');
    assert.equal(audio.activeTheme, '');

    // Re-unlocking resumes the same context and allows playback again.
    audio.unlock();
    assert.equal(instances.length, 1, 're-unlock should reuse the existing AudioContext');
    assert.equal(ctx.resumeCalls, 1);
    assert.equal(ctx.state, 'running');
    assert.equal(audio.unlocked, true);

    for (let i = 0; i < 4; i++) {
      ctx.currentTime += 0.25;
      audio.update(0.05, { x: bridge.x, north: bridge.north, floor: bridge.floor, yaw: 0 }, []);
    }
    assert.equal(audio.activeSpeaker, bridge.name);
    assert.equal(audio.activeTheme, bridge.theme);
    assert.ok(ctx.oscillatorStarts > startsWhileActive, 'notes should resume after re-unlock');
  } finally {
    if (previousWindow === undefined) delete globalThis.window;
    else globalThis.window = previousWindow;
  }
});

test('muted state is preserved across suspend() and subsequent unlock()', () => {
  const previousWindow = globalThis.window;
  const { FakeAudioContext, instances } = createFakeAudioEnv();
  globalThis.window = { AudioContext: FakeAudioContext };
  try {
    const audio = createCocoAudio();
    const bridge = speakers.find(s => s.id === 'spk-bridge-south');
    audio.unlock();
    audio.setMuted(true);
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
    assert.equal(instances[0].oscillatorStarts, startsBefore, 'muted audio must not schedule notes after rejoin');
  } finally {
    if (previousWindow === undefined) delete globalThis.window;
    else globalThis.window = previousWindow;
  }
});
