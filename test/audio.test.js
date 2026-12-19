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
});
