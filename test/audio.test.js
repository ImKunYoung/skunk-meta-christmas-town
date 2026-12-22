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
  assert.equal(audio.musicVolume, 1);
});

test('setMusicVolume clamps input to [0, 1] and setMuted restores scaled master gain', t => {
  const previousWindow = globalThis.window;
  const gainNodes = [];

  class FakeAudioParam {
    constructor(initial = 1) {
      this.value = initial;
      this.targets = [];
    }
    setTargetAtTime(target, time, constant) {
      this.targets.push({ target, time, constant });
      this.value = target;
    }
  }

  class FakeNode {
    connect(dest) { return dest; }
  }

  class FakeGainNode extends FakeNode {
    constructor() {
      super();
      this.gain = new FakeAudioParam(1);
      gainNodes.push(this);
    }
  }

  class FakeAudioContext {
    constructor() {
      this.currentTime = 1.5;
      this.sampleRate = 44100;
      this.state = 'running';
      this.destination = new FakeNode();
    }
    createDynamicsCompressor() {
      const node = new FakeNode();
      node.threshold = new FakeAudioParam();
      node.knee = new FakeAudioParam();
      node.ratio = new FakeAudioParam();
      node.attack = new FakeAudioParam();
      node.release = new FakeAudioParam();
      return node;
    }
    createGain() { return new FakeGainNode(); }
    createConvolver() { return new FakeNode(); }
    createBuffer(channels, length) {
      const data = new Float32Array(length);
      return { getChannelData: () => data };
    }
    resume() { return Promise.resolve(); }
  }

  globalThis.window = { AudioContext: FakeAudioContext };
  t.after(() => {
    if (previousWindow === undefined) delete globalThis.window;
    else globalThis.window = previousWindow;
  });

  const audio = createCocoAudio();
  assert.equal(audio.musicVolume, 1);
  assert.equal(audio.setMusicVolume(-0.4), 0);
  assert.equal(audio.setMusicVolume(1.8), 1);
  assert.equal(audio.setMusicVolume(0.4), 0.4);
  assert.equal(audio.setMusicVolume(Number.NaN), 0.4);

  // Unlocking initializes master gain to 0.85 * saved musicVolume.
  audio.unlock();
  const master = gainNodes[0];
  assert.ok(master, 'expected master gain node to be created');
  assert.ok(Math.abs(master.gain.value - 0.85 * 0.4) < 1e-6);

  // Muting ramps to 0; changing volume while muted keeps gain at 0 until unmuted.
  audio.setMuted(true);
  assert.equal(master.gain.targets.at(-1).target, 0);
  assert.equal(audio.setMusicVolume(0.6), 0.6);
  assert.equal(master.gain.targets.at(-1).target, 0);

  // Unmuting restores 0.85 * updated musicVolume.
  audio.setMuted(false);
  assert.ok(Math.abs(master.gain.targets.at(-1).target - 0.85 * 0.6) < 1e-6);

  // Updating volume while unmuted immediately targets 0.85 * new level.
  audio.setMusicVolume(0.25);
  assert.ok(Math.abs(master.gain.targets.at(-1).target - 0.85 * 0.25) < 1e-6);
});
