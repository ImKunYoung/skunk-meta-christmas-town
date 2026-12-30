import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { spots } from '../shared/navigation.js';
import { getPrivateVoiceZones, getSpotlightVoiceZones } from '../shared/voice.js';
import { MESSAGES_EN_CAPTIONS } from '../src/i18n-en-captions.js';
import { MESSAGES_EN_HUD } from '../src/i18n-en-hud.js';
import { MESSAGES_KO_CAPTIONS } from '../src/i18n-ko-captions.js';
import { MESSAGES_KO_HUD } from '../src/i18n-ko-hud.js';

const MESSAGES_EN_CAPTIONS_ALL = { ...MESSAGES_EN_HUD, ...MESSAGES_EN_CAPTIONS };
const MESSAGES_KO_CAPTIONS_ALL = { ...MESSAGES_KO_HUD, ...MESSAGES_KO_CAPTIONS };

import {
  CAPTION_LANGUAGE_AUTO,
  CAPTION_MAX_LENGTH,
  CAPTURE_MAX_RETRIES,
  CAPTURE_RETRY_DELAYS_MS,
  createVoiceCaptionCapture,
  getSpeechRecognitionConstructor,
  normalizeCaptionLanguage,
  resolveCaptionLocale,
  sanitizeCaptionText,
} from '../src/live-captions-capture.js';
import {
  CAPTION_HOLD_MS,
  createLiveCaptionsHudController,
  createLiveCaptionsSession,
  downloadTranscriptFile,
  formatTranscriptText,
  MAX_CAPTION_LINES,
  MAX_TRANSCRIPT_ENTRIES,
} from '../src/live-captions-hud.js';
import { joinRoomClient, startRoomServer } from './helpers/room-ws-harness.js';

const MEETING_SPOT = getPrivateVoiceZones(spots)[0];
const SPOTLIGHT_SPOT = getSpotlightVoiceZones(spots).find((s) => s.id === 'fiesta-concert');

function createMockElement(tagName = 'div') {
  const attrs = new Map();
  const styleProps = new Map();
  const node = {
    tagName: tagName.toUpperCase(),
    className: '',
    textContent: '',
    hidden: false,
    dataset: {},
    children: [],
    appendCalls: 0,
    replaceChildrenCalls: 0,
    removeChildCalls: 0,
    get firstElementChild() {
      return node.children[0] ?? null;
    },
    style: {
      setProperty(k, v) {
        styleProps.set(k, v);
      },
      getPropertyValue(k) {
        return styleProps.get(k) ?? '';
      },
    },
    setAttribute(k, v) {
      attrs.set(k, String(v));
    },
    getAttribute(k) {
      return attrs.get(k) ?? null;
    },
    append(...nodes) {
      node.appendCalls += 1;
      for (const child of nodes) {
        if (child) node.children.push(child);
      }
    },
    removeChild(child) {
      node.removeChildCalls += 1;
      const idx = node.children.indexOf(child);
      if (idx >= 0) {
        node.children.splice(idx, 1);
        if (child && 'parentElement' in child && child.parentElement === node) {
          child.parentElement = null;
        }
      }
      return child;
    },
    remove() {
      if (node.parentElement?.removeChild) {
        node.parentElement.removeChild(node);
      }
    },
    replaceChildren(...nodes) {
      node.replaceChildrenCalls += 1;
      node.children = nodes.filter(Boolean);
    },
  };
  return node;
}

function createMockDoc() {
  return {
    createElement: (tag) => createMockElement(tag),
  };
}

function createFakeClock(start = 1_000) {
  let current = start;
  let nextId = 1;
  const timers = new Map();
  return {
    now: () => current,
    setTimer(fn, ms) {
      const id = nextId++;
      timers.set(id, { fn, runAt: current + Math.max(0, ms) });
      return id;
    },
    clearTimer(id) {
      timers.delete(id);
    },
    advance(ms) {
      const target = current + ms;
      while (true) {
        let earliestId = null;
        let earliestAt = Infinity;
        for (const [id, item] of timers) {
          if (item.runAt <= target && item.runAt < earliestAt) {
            earliestAt = item.runAt;
            earliestId = id;
          }
        }
        if (earliestId === null) break;
        const item = timers.get(earliestId);
        timers.delete(earliestId);
        current = item.runAt;
        item.fn();
      }
      current = target;
    },
  };
}

test('server relays voice_caption within 12 m proximity and suppresses beyond range, quiet mode, and blocked peers', async (t) => {
  const { origin } = await startRoomServer(t, { teleportIntervalMs: 0 });
  const speaker = await joinRoomClient(t, origin, 'Marisol');
  const nearby = await joinRoomClient(t, origin, 'Hector');
  const far = await joinRoomClient(t, origin, 'Miguel');

  // Move far visitor to a distant spot (> 12 m away from spawn)
  assert.ok(SPOTLIGHT_SPOT, 'Expected fiesta-concert spotlight spot');
  far.send({ type: 'teleport', targetType: 'spot', spotId: SPOTLIGHT_SPOT.id });
  await far.nextPacket((p) => p.type === 'teleport');

  // Captions while mic is off are ignored
  speaker.send({ type: 'voice_caption', text: 'Should not relay while muted', isFinal: true });
  await delay(60);
  assert.equal(
    nearby.inbox.some((p) => p.type === 'voice_caption'),
    false,
    'Captions must not relay while speaker mic is off',
  );

  // Enable speaker mic and send caption
  speaker.send({ type: 'mic', enabled: true });
  await nearby.nextPacket((p) => p.type === 'voice' && p.id === speaker.id && p.mic === true);

  speaker.send({
    type: 'voice_caption',
    text: '  Hello\u0007   nearby\nfriends!  ',
    isFinal: true,
    seq: 1,
  });
  const received = await nearby.nextPacket((p) => p.type === 'voice_caption');
  assert.equal(received.id, speaker.id);
  assert.equal(received.text, 'Hello nearby friends!');
  assert.equal(received.isFinal, true);
  assert.equal(received.seq, 1);

  await delay(60);
  assert.equal(
    far.inbox.some((p) => p.type === 'voice_caption'),
    false,
    'Far visitor beyond 12 m must not receive proximity caption',
  );

  // Quiet mode suppresses incoming captions
  nearby.send({ type: 'quiet_mode', enabled: true });
  await nearby.nextPacket(
    (p) => p.type === 'quiet_mode' && p.id === nearby.id && p.enabled === true,
  );
  speaker.send({ type: 'voice_caption', text: 'Hidden in quiet mode', isFinal: true, seq: 2 });
  await delay(60);
  assert.equal(
    nearby.inbox.some((p) => p.type === 'voice_caption' && p.text === 'Hidden in quiet mode'),
    false,
    'Quiet-mode listener must not receive captions',
  );

  // Turn off quiet mode, then block speaker
  nearby.send({ type: 'quiet_mode', enabled: false });
  await nearby.nextPacket(
    (p) => p.type === 'quiet_mode' && p.id === nearby.id && p.enabled === false,
  );
  nearby.send({ type: 'block_peer', targetId: speaker.id, blocked: true });
  await nearby.nextPacket((p) => p.type === 'block_peer' && p.targetId === speaker.id && p.blocked);
  speaker.send({ type: 'voice_caption', text: 'Hidden when blocked', isFinal: true, seq: 3 });
  await delay(60);
  assert.equal(
    nearby.inbox.some((p) => p.type === 'voice_caption' && p.text === 'Hidden when blocked'),
    false,
    'Blocked speaker captions must not be relayed',
  );
});

test('server enforces private meeting zones, spotlight broadcast, 240-char cap, rate limiting, and non-persistence', async (t) => {
  const { origin } = await startRoomServer(t, { teleportIntervalMs: 0 });
  const speaker = await joinRoomClient(t, origin, 'Marisol');
  const listenerA = await joinRoomClient(t, origin, 'Hector');
  const listenerB = await joinRoomClient(t, origin, 'Miguel');

  assert.ok(MEETING_SPOT, 'Expected a private meeting spot');
  assert.ok(SPOTLIGHT_SPOT, 'Expected fiesta-concert spotlight spot');

  speaker.send({ type: 'mic', enabled: true });
  await listenerA.nextPacket((p) => p.type === 'voice' && p.id === speaker.id && p.mic === true);

  // Move speaker and listenerA into the same private meeting zone; listenerB stays at spawn
  speaker.send({ type: 'teleport', targetType: 'spot', spotId: MEETING_SPOT.id });
  await speaker.nextPacket((p) => p.type === 'teleport');
  listenerA.send({ type: 'teleport', targetType: 'spot', spotId: MEETING_SPOT.id });
  await listenerA.nextPacket((p) => p.type === 'teleport');

  const overlong = 'A'.repeat(300);
  speaker.send({ type: 'voice_caption', text: overlong, isFinal: true, seq: 1 });
  const capped = await listenerA.nextPacket((p) => p.type === 'voice_caption');
  assert.equal(capped.text.length, 240, 'Caption text must be capped at 240 chars');
  await delay(60);
  assert.equal(
    listenerB.inbox.some((p) => p.type === 'voice_caption'),
    false,
    'Visitor outside private meeting zone must not receive private captions',
  );

  // Move speaker onto spotlight podium: listenerB across the room must receive with spotlightZoneId
  speaker.send({ type: 'teleport', targetType: 'spot', spotId: SPOTLIGHT_SPOT.id });
  await speaker.nextPacket((p) => p.type === 'teleport');
  speaker.send({ type: 'voice_caption', text: 'Welcome to the concert!', isFinal: true, seq: 2 });
  const spotlightCaption = await listenerB.nextPacket(
    (p) => p.type === 'voice_caption' && p.text === 'Welcome to the concert!',
  );
  assert.equal(spotlightCaption.spotlightZoneId, SPOTLIGHT_SPOT.id);

  // Rate limit burst (VOICE_CAPTION_BURST = 6): sending 10 immediately drops excess
  listenerB.inbox.length = 0;
  for (let i = 0; i < 10; i++) {
    speaker.send({ type: 'voice_caption', text: `Burst line ${i}`, isFinal: false, seq: 10 + i });
  }
  await delay(80);
  const burstCount = listenerB.inbox.filter((p) => p.type === 'voice_caption').length;
  assert.ok(
    burstCount > 0 && burstCount <= 6,
    `Expected 1..6 captions in burst, got ${burstCount}`,
  );

  // Late-joining visitor must receive zero historical captions
  const lateJoiner = await joinRoomClient(t, origin, 'Elena');
  await delay(60);
  assert.equal(
    lateJoiner.inbox.some((p) => p.type === 'voice_caption'),
    false,
    'Late joiner must never receive replayed historical voice captions',
  );
});

test('live captions HUD renders up to 3 lines, expires after 6s, filters muted/blocked/quiet, and announces finals politely', () => {
  const doc = createMockDoc();
  const tray = createMockElement('div');
  tray.hidden = true;
  const list = createMockElement('div');
  const liveRegion = createMockElement('div');
  const clock = createFakeClock(10_000);

  const self = { id: 'self-1', name: 'Alex', x: 0, north: 0, floor: 0 };
  const others = new Map([
    ['p1', { id: 'p1', name: 'Marisol', color: '#ffb866', x: 1, north: 0, floor: 0 }],
    ['p2', { id: 'p2', name: 'Hector', color: '#6feee1', x: 2, north: 0, floor: 0 }],
    ['p3', { id: 'p3', name: 'Miguel', color: '#a488e6', x: 3, north: 0, floor: 0 }],
    ['p4', { id: 'p4', name: 'Elena', color: '#df79b1', x: 4, north: 0, floor: 0 }],
  ]);
  const mutedPeers = new Set();
  const blockedPeers = new Set();
  let quietMode = false;
  let enabled = true;
  let locale = 'en';

  const voice = {
    muted: true, // Muted-office listener: speakers muted, captions still work!
    isPeerMuted: (id) => mutedPeers.has(id),
  };

  const t = (key, vars = {}) => {
    if (key === 'activeSpeakers.spotlightTag') return `Spotlight · ${vars.name}`;
    if (key === 'captions.announce') return `${vars.name}: ${vars.text}`;
    if (key === 'captions.announceSpotlight') return `${vars.name} (${vars.tag}): ${vars.text}`;
    if (key === 'captions.regionAria')
      return locale === 'ko' ? '실시간 음성 자막' : 'Live voice captions';
    return key;
  };

  const hud = createLiveCaptionsHudController({
    tray,
    list,
    liveRegion,
    getSelf: () => self,
    others,
    getVoice: () => voice,
    blockedPeers,
    isQuietMode: () => quietMode,
    isEnabled: () => enabled,
    t,
    getLocale: () => locale,
    localizeSpot: (spot) => ({ name: spot?.name ?? 'Fiesta Concert' }),
    spotlightZones: SPOTLIGHT_SPOT ? [SPOTLIGHT_SPOT] : [],
    now: clock.now,
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
    doc,
  });

  // 1. Interim caption renders without aria-live announcement
  hud.handleCaption({
    id: 'p1',
    text: 'Welcome everyone',
    isFinal: false,
    spotlightZoneId: SPOTLIGHT_SPOT?.id ?? null,
  });
  assert.equal(tray.hidden, false);
  assert.equal(list.children.length, 1);
  assert.equal(liveRegion.textContent, '', 'Interim caption must not spam aria-live');
  const firstRow = list.children[0];
  assert.equal(firstRow.children[1].className.includes('is-interim'), true);

  // 2. Final caption updates line and announces politely
  clock.advance(500);
  hud.handleCaption({
    id: 'p1',
    text: 'Welcome everyone to the plaza!',
    isFinal: true,
    spotlightZoneId: SPOTLIGHT_SPOT?.id ?? null,
  });
  assert.equal(list.children.length, 1);
  assert.equal(list.children[0].children[1].className.includes('is-interim'), false);
  assert.ok(liveRegion.textContent.includes('Marisol'));
  assert.ok(liveRegion.textContent.includes('Welcome everyone to the plaza!'));

  // 3. Cap at MAX_CAPTION_LINES (3)
  clock.advance(100);
  hud.handleCaption({ id: 'p2', text: 'Heading over now...', isFinal: false });
  clock.advance(100);
  hud.handleCaption({ id: 'p3', text: 'See you by the bridge', isFinal: true });
  clock.advance(100);
  hud.handleCaption({ id: 'p4', text: 'On my way!', isFinal: true });
  assert.equal(list.children.length, MAX_CAPTION_LINES);
  assert.deepEqual(
    list.children.map((n) => n.dataset.peerId),
    ['p2', 'p3', 'p4'],
  );

  // 4. Muting a peer immediately removes their line
  mutedPeers.add('p3');
  hud.sync();
  assert.deepEqual(
    list.children.map((n) => n.dataset.peerId),
    ['p2', 'p4'],
  );

  // 5. Blocking a peer immediately removes their line
  blockedPeers.add('p2');
  hud.sync();
  assert.deepEqual(
    list.children.map((n) => n.dataset.peerId),
    ['p4'],
  );

  // 6. Hold & 6s expiry hides tray
  clock.advance(CAPTION_HOLD_MS - 100);
  assert.equal(tray.hidden, false);
  assert.equal(list.children[0].className.includes('is-fading'), true);
  clock.advance(100);
  assert.equal(tray.hidden, true);
  assert.equal(list.children.length, 0);

  // 7. Quiet mode hides tray and suppresses incoming captions
  hud.handleCaption({ id: 'p1', text: 'Before quiet', isFinal: true });
  assert.equal(tray.hidden, false);
  quietMode = true;
  hud.sync();
  assert.equal(tray.hidden, true);
  assert.equal(hud.handleCaption({ id: 'p1', text: 'During quiet', isFinal: true }), false);

  // 8. Disabling hides tray, locale switch updates aria-label
  quietMode = false;
  locale = 'ko';
  hud.refreshLocale();
  assert.equal(tray.getAttribute('aria-label'), '실시간 음성 자막');
  enabled = false;
  assert.equal(hud.handleCaption({ id: 'p1', text: 'While off', isFinal: true }), false);
});

test('voice caption capture supports webkitSpeechRecognition, maps EN/KO locales, and restarts on locale switch or fallback', () => {
  assert.equal(resolveCaptionLocale('en'), 'en-US');
  assert.equal(resolveCaptionLocale('ko'), 'ko-KR');
  assert.equal(sanitizeCaptionText('  hi\u0000  there  '), 'hi there');
  assert.equal(sanitizeCaptionText('x'.repeat(300)).length, CAPTION_MAX_LENGTH);
  assert.equal(getSpeechRecognitionConstructor({}), null);

  const instances = [];
  class FakeSpeechRecognition {
    constructor() {
      this.started = false;
      this.stopped = false;
      this.aborted = false;
      instances.push(this);
    }
    start() {
      this.started = true;
    }
    stop() {
      this.stopped = true;
    }
    abort() {
      this.aborted = true;
    }
  }

  assert.equal(
    getSpeechRecognitionConstructor({ webkitSpeechRecognition: FakeSpeechRecognition }),
    FakeSpeechRecognition,
  );

  let locale = 'en';
  let enabled = false;
  let transmitting = false;
  const sent = [];
  const clock = createFakeClock();

  const capture = createVoiceCaptionCapture({
    getSpeechRecognition: () => FakeSpeechRecognition,
    getLocale: () => locale,
    isEnabled: () => enabled,
    isTransmitting: () => transmitting,
    sendCaption: (payload) => sent.push(payload),
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
  });

  assert.equal(capture.isSupported(), true);
  capture.sync();
  assert.equal(instances.length, 0);

  // Enable captions and start transmitting
  enabled = true;
  transmitting = true;
  capture.sync();
  assert.equal(instances.length, 1);
  assert.equal(instances[0].started, true);
  assert.equal(instances[0].lang, 'en-US');
  assert.equal(instances[0].continuous, true);
  assert.equal(instances[0].interimResults, true);

  // Emit interim (deduplicated) and final transcripts
  instances[0].onresult({
    resultIndex: 0,
    results: [{ isFinal: false, 0: { transcript: 'hello world' } }],
  });
  instances[0].onresult({
    resultIndex: 0,
    results: [{ isFinal: false, 0: { transcript: 'hello world' } }],
  });
  instances[0].onresult({
    resultIndex: 0,
    results: [{ isFinal: true, 0: { transcript: 'hello world!' } }],
  });
  assert.equal(sent.length, 2);
  assert.deepEqual(sent[0], { text: 'hello world', isFinal: false, seq: 1 });
  assert.deepEqual(sent[1], { text: 'hello world!', isFinal: true, seq: 2 });

  // Switch locale EN -> KO restarts cleanly with ko-KR
  locale = 'ko';
  capture.refreshLocale();
  assert.equal(instances.length, 2);
  assert.equal(instances[0].aborted, true);
  assert.equal(instances[1].lang, 'ko-KR');

  // Mic fallback restart creates fresh recognition instance
  capture.restart();
  assert.equal(instances.length, 3);
  assert.equal(instances[1].aborted, true);
  assert.equal(instances[2].lang, 'ko-KR');

  // PTT release stops capture
  transmitting = false;
  capture.sync();
  assert.equal(instances[2].stopped, true);
  assert.equal(capture.active, false);

  capture.close();
});

test('transcript buffer caps at 500 finalized entries, survives 6s overlay fade, respects filters, and supports copy/download/clear/reset', async () => {
  const doc = createMockDoc();
  const tray = createMockElement('div');
  tray.hidden = true;
  const list = createMockElement('div');
  const liveRegion = createMockElement('div');
  const drawer = createMockElement('section');
  drawer.hidden = true;
  const drawerList = createMockElement('div');
  const drawerEmpty = createMockElement('p');
  const drawerInterim = createMockElement('div');
  drawerInterim.hidden = true;
  const drawerError = createMockElement('p');
  drawerError.hidden = true;
  const drawerStatus = createMockElement('p');
  drawerStatus.hidden = true;
  const drawerCopyBtn = createMockElement('button');
  const drawerDownloadBtn = createMockElement('button');
  const drawerClearBtn = createMockElement('button');
  const trayToggleBtn = createMockElement('button');
  const trayToggleCount = createMockElement('span');
  const pillBtn = createMockElement('button');
  pillBtn.hidden = true;
  const pillCount = createMockElement('span');

  const clock = createFakeClock(10_000);
  const self = { id: 'self-1', name: 'Alex', color: '#ffffff', x: 0, north: 0, floor: 0 };
  const others = new Map([
    ['p1', { id: 'p1', name: 'Marisol', color: '#ffb866', x: 1, north: 0, floor: 0 }],
    ['p2', { id: 'p2', name: 'Jin', color: '#6feee1', x: 2, north: 0, floor: 0 }],
    ['p3', { id: 'p3', name: 'MutedPeer', color: '#a488e6', x: 2, north: 0, floor: 0 }],
    ['p4', { id: 'p4', name: 'BlockedPeer', color: '#df79b1', x: 2, north: 0, floor: 0 }],
  ]);
  const mutedPeers = new Set(['p3']);
  const blockedPeers = new Set(['p4']);
  let quietMode = false;
  const enabled = true;
  const voice = { isPeerMuted: (id) => mutedPeers.has(id) };

  const copied = [];
  const downloaded = [];
  const announcements = [];

  const t = (key, vars = {}) => {
    if (key === 'activeSpeakers.spotlightTag') return `Spotlight · ${vars.name}`;
    if (key === 'captions.announce') return `${vars.name}: ${vars.text}`;
    if (key === 'captions.announceSpotlight') return `${vars.name} (${vars.tag}): ${vars.text}`;
    return key;
  };

  const hud = createLiveCaptionsHudController({
    tray,
    list,
    liveRegion,
    drawer,
    drawerList,
    drawerEmpty,
    drawerInterim,
    drawerError,
    drawerCopyBtn,
    drawerDownloadBtn,
    drawerClearBtn,
    drawerStatus,
    trayToggleBtn,
    trayToggleCount,
    pillBtn,
    pillCount,
    getSelf: () => self,
    others,
    getVoice: () => voice,
    blockedPeers,
    isQuietMode: () => quietMode,
    isEnabled: () => enabled,
    t,
    getLocale: () => 'en',
    localizeSpot: (spot) => ({ name: spot?.name ?? 'Main Stage' }),
    spotlightZones: SPOTLIGHT_SPOT ? [SPOTLIGHT_SPOT] : [],
    now: clock.now,
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
    formatTime: () => '09:42',
    copyText: async (value) => {
      copied.push(value);
      return true;
    },
    downloadText: (value, filename) => {
      downloaded.push({ value, filename });
      return true;
    },
    onAnnounce: (msg) => announcements.push(msg),
    doc,
  });

  // Excluded speakers (muted, blocked, quiet mode) must never enter transcript
  assert.equal(hud.handleCaption({ id: 'p3', text: 'Should be muted', isFinal: true }), false);
  assert.equal(hud.handleCaption({ id: 'p4', text: 'Should be blocked', isFinal: true }), false);
  quietMode = true;
  assert.equal(hud.handleCaption({ id: 'p1', text: 'Should be quieted', isFinal: true }), false);
  quietMode = false;
  assert.equal(hud.transcriptCount, 0);

  // Interim captions do not enter finalized transcript, only finals do
  hud.handleCaption({ id: 'p1', text: 'Interim draft...', isFinal: false });
  assert.equal(hud.transcriptCount, 0);

  hud.handleCaption({
    id: 'p1',
    text: 'Welcome to the plaza!',
    isFinal: true,
    spotlightZoneId: SPOTLIGHT_SPOT?.id ?? null,
  });
  clock.advance(500);
  hud.handleCaption({ id: 'p2', text: '안녕하세요, 회의 시작할게요.', isFinal: true });
  assert.equal(hud.transcriptCount, 2);

  // After 6s overlay fade expires, tray hides, pill appears, and finalized transcript persists
  clock.advance(CAPTION_HOLD_MS);
  assert.equal(tray.hidden, true);
  assert.equal(pillBtn.hidden, false);
  assert.equal(hud.transcriptCount, 2);

  // Opening drawer shows finalized entries and hides pill
  hud.setDrawerOpen(true);
  assert.equal(drawer.hidden, false);
  assert.equal(pillBtn.hidden, true);
  assert.equal(drawerEmpty.hidden, true);
  assert.equal(drawerList.children.length, 2);
  assert.equal(drawerCopyBtn.disabled, false);
  assert.equal(drawerDownloadBtn.disabled, false);
  assert.equal(drawerClearBtn.disabled, false);

  // Export formatting includes timestamps, speaker names, and optional spotlight tags
  const formatted = hud.formatTranscript();
  assert.equal(
    formatted,
    `[09:42] Marisol (Spotlight · ${SPOTLIGHT_SPOT.name}): Welcome to the plaza!\n[09:42] Jin: 안녕하세요, 회의 시작할게요.`,
  );

  // Copy and Download .txt actions operate on local session buffer
  assert.equal(await hud.copyTranscript(), true);
  assert.equal(copied.length, 1);
  assert.equal(copied[0], formatted);

  assert.equal(hud.downloadTranscript(), true);
  assert.equal(downloaded.length, 1);
  assert.equal(downloaded[0].value, formatted);
  assert.match(downloaded[0].filename, /^coco-transcript-\d{8}-\d{4}\.txt$/);

  // Ring-buffer capping at MAX_TRANSCRIPT_ENTRIES (500)
  for (let i = 1; i <= MAX_TRANSCRIPT_ENTRIES + 25; i++) {
    clock.advance(10);
    hud.handleCaption({ id: 'p2', text: `Line #${i}`, isFinal: true });
  }
  assert.equal(hud.transcriptCount, MAX_TRANSCRIPT_ENTRIES);
  const kept = hud.getTranscript();
  assert.equal(kept[0].text, 'Line #26');
  assert.equal(kept[kept.length - 1].text, `Line #${MAX_TRANSCRIPT_ENTRIES + 25}`);

  // Clear action empties buffer and disables export buttons
  assert.equal(hud.clearTranscript(), true);
  assert.equal(hud.transcriptCount, 0);
  assert.equal(drawerEmpty.hidden, false);
  assert.equal(drawerCopyBtn.disabled, true);
  assert.equal(drawerDownloadBtn.disabled, true);
  assert.equal(drawerClearBtn.disabled, true);

  // Reset (leaving room) clears transcript and collapses drawer automatically
  hud.handleCaption({ id: 'p1', text: 'Before leaving room', isFinal: true });
  assert.equal(hud.transcriptCount, 1);
  hud.reset();
  assert.equal(hud.transcriptCount, 0);
  assert.equal(hud.isDrawerOpen(), false);
  assert.equal(drawer.hidden, true);

  // Pure formatTranscriptText and downloadTranscriptFile helpers
  assert.equal(formatTranscriptText([]), '');
  let createdBlob = null;
  let revokedUrl = '';
  let clickedLink = null;
  const mockDownloadDoc = {
    body: { append() {} },
    createElement(tag) {
      const el = createMockElement(tag);
      el.click = () => {
        clickedLink = el;
      };
      el.remove = () => {};
      return el;
    },
  };
  const okDownload = downloadTranscriptFile('[09:42] Jin: Hi', 'test.txt', {
    doc: mockDownloadDoc,
    urlApi: {
      createObjectURL(blob) {
        createdBlob = blob;
        return 'blob:mock-transcript';
      },
      revokeObjectURL(url) {
        revokedUrl = url;
      },
    },
  });
  assert.equal(okDownload, true);
  assert.equal(clickedLink.download, 'test.txt');
  assert.equal(revokedUrl, 'blob:mock-transcript');
  assert.equal(createdBlob.type, 'text/plain;charset=utf-8');
  assert.equal(await createdBlob.text(), '[09:42] Jin: Hi\n');
});

test('spoken language picker resolves BCP-47 independently of UI locale and recovers cleanly after language-not-supported error', () => {
  assert.equal(normalizeCaptionLanguage(null), CAPTION_LANGUAGE_AUTO);
  assert.equal(normalizeCaptionLanguage('auto'), CAPTION_LANGUAGE_AUTO);
  assert.equal(normalizeCaptionLanguage('ko-kr'), 'ko-KR');
  assert.equal(normalizeCaptionLanguage('ja-JP'), 'ja-JP');
  assert.equal(normalizeCaptionLanguage('invalid tag!'), CAPTION_LANGUAGE_AUTO);

  // Auto follows UI locale; explicit BCP-47 overrides UI locale
  assert.equal(resolveCaptionLocale('en', 'auto'), 'en-US');
  assert.equal(resolveCaptionLocale('ko', 'auto'), 'ko-KR');
  assert.equal(resolveCaptionLocale('en', 'ko-KR'), 'ko-KR');
  assert.equal(resolveCaptionLocale('en', 'ja-JP'), 'ja-JP');
  assert.equal(resolveCaptionLocale('ko', 'es-MX'), 'es-MX');

  const instances = [];
  class FakeSpeechRecognition {
    constructor() {
      this.started = false;
      this.stopped = false;
      this.aborted = false;
      instances.push(this);
    }
    start() {
      this.started = true;
    }
    stop() {
      this.stopped = true;
    }
    abort() {
      this.aborted = true;
    }
  }

  let uiLocale = 'en';
  let spokenLanguage = 'ja-JP';
  const errors = [];
  const clock = createFakeClock();

  const capture = createVoiceCaptionCapture({
    getSpeechRecognition: () => FakeSpeechRecognition,
    getLocale: () => uiLocale,
    getLanguage: () => spokenLanguage,
    isEnabled: () => true,
    isTransmitting: () => true,
    onError: (evt) => errors.push(evt),
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
  });

  // Starts with explicit spoken language despite English UI locale
  capture.sync();
  assert.equal(instances.length, 1);
  assert.equal(instances[0].lang, 'ja-JP');

  // Changing UI locale while an explicit spoken language is set does not override SpeechRecognition.lang
  uiLocale = 'ko';
  capture.refreshLocale();
  assert.equal(instances.length, 1);
  assert.equal(capture.lang, 'ja-JP');

  // Browser fires language-not-supported error -> capture stops and records errorCode
  instances[0].onerror({ error: 'language-not-supported' });
  assert.equal(capture.active, false);
  assert.equal(capture.errorCode, 'language-not-supported');
  assert.equal(errors.length, 1);

  // Switching to a supported language clears the error state and resumes capture without reload
  spokenLanguage = 'ko-KR';
  assert.equal(capture.refreshLanguage(), true);
  assert.equal(capture.errorCode, '');
  assert.equal(capture.active, true);
  assert.equal(instances.length, 2);
  assert.equal(instances[1].lang, 'ko-KR');

  // Switching back to auto follows current UI locale (ko -> ko-KR, then en -> en-US)
  spokenLanguage = 'auto';
  capture.refreshLanguage();
  assert.equal(capture.lang, 'ko-KR');
  uiLocale = 'en';
  capture.refreshLocale();
  assert.equal(instances.length, 3);
  assert.equal(instances[2].lang, 'en-US');

  capture.close();
});

test('voice caption capture applies capped exponential backoff (500..4000ms, max 4 retries) on network and audio-capture errors', () => {
  assert.deepEqual(CAPTURE_RETRY_DELAYS_MS, [500, 1000, 2000, 4000]);
  assert.equal(CAPTURE_MAX_RETRIES, 4);

  const instances = [];
  class FakeSpeechRecognition {
    constructor() {
      this.started = false;
      this.stopped = false;
      this.aborted = false;
      instances.push(this);
    }
    start() {
      this.started = true;
    }
    stop() {
      this.stopped = true;
    }
    abort() {
      this.aborted = true;
    }
  }

  const clock = createFakeClock(0);
  const statuses = [];
  const errors = [];
  const capture = createVoiceCaptionCapture({
    getSpeechRecognition: () => FakeSpeechRecognition,
    getLocale: () => 'en',
    isEnabled: () => true,
    isTransmitting: () => true,
    onError: (evt) => errors.push(evt),
    onStatusChange: (info) => statuses.push(info),
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
  });

  capture.sync();
  assert.equal(capture.status, 'active');
  assert.equal(instances.length, 1);

  // Trigger 4 repeated network errors -> schedules retries at 500, 1000, 2000, 4000 ms
  for (let i = 0; i < CAPTURE_MAX_RETRIES; i++) {
    const inst = instances[instances.length - 1];
    inst.onerror({ error: 'network' });
    inst.onend();
    assert.equal(capture.status, 'retrying');
    assert.equal(capture.retryCount, i + 1);
    const lastStatus = statuses[statuses.length - 1];
    assert.equal(lastStatus.status, 'retrying');
    assert.equal(lastStatus.errorCode, 'network');
    assert.equal(lastStatus.retryAttempt, i + 1);
    assert.equal(lastStatus.retryDelayMs, CAPTURE_RETRY_DELAYS_MS[i]);

    // Must not restart before backoff elapses
    clock.advance(CAPTURE_RETRY_DELAYS_MS[i] - 1);
    assert.equal(instances.length, i + 1);
    clock.advance(1);
    assert.equal(instances.length, i + 2);
  }

  // 5th error exhausts retries and stops retrying
  const finalInst = instances[instances.length - 1];
  finalInst.onerror({ error: 'audio-capture' });
  finalInst.onend();
  assert.equal(capture.status, 'fatal');
  assert.equal(capture.errorCode, 'audio-capture');
  assert.equal(statuses[statuses.length - 1].exhausted, true);

  // Advancing time must not create any further instances
  const countAtExhaustion = instances.length;
  clock.advance(60_000);
  assert.equal(instances.length, countAtExhaustion);

  // Calling restart() clears fatal state and retryCount and resumes capture
  assert.equal(capture.restart(), true);
  assert.equal(capture.status, 'active');
  assert.equal(capture.retryCount, 0);
  assert.equal(capture.errorCode, '');
  assert.equal(instances.length, countAtExhaustion + 1);

  capture.close();
});

test('inline capture recovery renders fatal/backoff/unsupported notices in EN and KO, announces via #voice-captions-live, and recovers via Retry or CC toggle', () => {
  function makeInteractiveMockElement(tagName = 'div') {
    const el = createMockElement(tagName);
    const listeners = new Map();
    el.addEventListener = (type, fn) => {
      const list = listeners.get(type) ?? [];
      list.push(fn);
      listeners.set(type, list);
    };
    el.click = () => {
      for (const fn of listeners.get('click') ?? []) fn({ currentTarget: el });
    };
    return el;
  }

  const tray = makeInteractiveMockElement('div');
  tray.hidden = true;
  const list = makeInteractiveMockElement('div');
  const liveRegion = makeInteractiveMockElement('div');
  const statusBar = makeInteractiveMockElement('div');
  statusBar.hidden = true;
  const statusText = makeInteractiveMockElement('span');
  const retryBtn = makeInteractiveMockElement('button');
  retryBtn.hidden = true;
  const dismissBtn = makeInteractiveMockElement('button');
  const doc = createMockDoc();

  const instances = [];
  class FakeSpeechRecognition {
    constructor() {
      this.started = false;
      this.aborted = false;
      instances.push(this);
    }
    start() {
      this.started = true;
    }
    stop() {}
    abort() {
      this.aborted = true;
    }
  }

  let locale = 'en';
  let enabled = true;
  let transmitting = true;
  let recognitionCtor = FakeSpeechRecognition;
  const clock = createFakeClock(1_000);
  const self = { id: 'self-1', name: 'Alex', x: 0, north: 0, floor: 0 };
  const others = new Map([
    ['p1', { id: 'p1', name: 'Marisol', color: '#ffb866', x: 1, north: 0, floor: 0 }],
  ]);

  const t = (key, vars = {}) => {
    const dict = locale === 'ko' ? MESSAGES_KO_CAPTIONS_ALL : MESSAGES_EN_CAPTIONS_ALL;
    let out = dict[key] ?? key;
    for (const [k, v] of Object.entries(vars)) {
      out = out.replaceAll(`{${k}}`, String(v));
    }
    return out;
  };

  const session = createLiveCaptionsSession({
    tray,
    list,
    liveRegion,
    statusBar,
    statusText,
    retryBtn,
    dismissBtn,
    getSelf: () => self,
    others,
    getVoice: () => ({ transmitting, isPeerMuted: () => false }),
    getSocket: () => ({ readyState: WebSocket.OPEN, send() {} }),
    blockedPeers: new Set(),
    isQuietMode: () => false,
    isEnabled: () => enabled,
    getLanguage: () => CAPTION_LANGUAGE_AUTO,
    getSpeechRecognition: () => recognitionCtor,
    t,
    getLocale: () => locale,
    localizeSpot: (spot) => ({ name: spot?.name ?? '' }),
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
    doc,
  });

  // 1. Fatal errors (not-allowed, service-not-allowed, language-not-supported) render inline & announce
  session.capture.sync();
  assert.equal(instances.length, 1);

  instances[0].onerror({ error: 'not-allowed' });
  assert.equal(tray.hidden, false);
  assert.equal(statusBar.hidden, false);
  assert.equal(statusBar.dataset.state, 'fatal');
  assert.equal(statusText.textContent, MESSAGES_EN_CAPTIONS_ALL['captions.errorNotAllowed']);
  assert.equal(retryBtn.hidden, false);
  assert.equal(liveRegion.textContent, MESSAGES_EN_CAPTIONS_ALL['captions.errorNotAllowed']);

  // Korean locale refresh updates inline status message and retry button text
  locale = 'ko';
  session.hud.refreshLocale();
  assert.equal(statusText.textContent, MESSAGES_KO_CAPTIONS_ALL['captions.errorNotAllowed']);
  assert.equal(retryBtn.textContent, MESSAGES_KO_CAPTIONS_ALL['captions.retry']);

  // Clicking inline Retry recovers without page reload and announces recovery via #voice-captions-live
  retryBtn.click();
  assert.equal(session.capture.status, 'active');
  assert.equal(statusBar.hidden, true);
  assert.equal(tray.hidden, true);
  assert.equal(liveRegion.textContent, MESSAGES_KO_CAPTIONS_ALL['captions.recovered']);

  // service-not-allowed + CC toggle off/on recovery
  locale = 'en';
  instances[instances.length - 1].onerror({ error: 'service-not-allowed' });
  assert.equal(statusBar.hidden, false);
  assert.equal(statusText.textContent, MESSAGES_EN_CAPTIONS_ALL['captions.errorServiceNotAllowed']);
  enabled = false;
  session.hud.sync();
  session.capture.sync();
  assert.equal(tray.hidden, true);
  enabled = true;
  session.hud.clearDismissedNotice();
  session.capture.restart();
  session.hud.sync();
  assert.equal(session.capture.status, 'active');
  assert.equal(statusBar.hidden, true);

  // language-not-supported displays localized inline message with language tag
  instances[instances.length - 1].onerror({ error: 'language-not-supported' });
  assert.equal(statusBar.hidden, false);
  assert.ok(statusText.textContent.includes('en-US'));
  assert.equal(liveRegion.textContent, statusText.textContent);

  // Dismiss hides the inline notice while allowing remote captions to display
  dismissBtn.click();
  assert.equal(statusBar.hidden, true);
  assert.equal(tray.hidden, true);
  session.hud.handleCaption({ id: 'p1', text: 'Remote speaker line', isFinal: true });
  assert.equal(tray.hidden, false);
  assert.equal(statusBar.hidden, true);
  assert.equal(list.children.length, 1);

  // 2. Unsupported browser shows dismissible inline notice in EN and KO even when mic is off
  transmitting = false;
  recognitionCtor = null;
  session.hud.reset();
  session.hud.clearDismissedNotice();
  session.capture.restart();
  session.hud.sync();
  assert.equal(session.capture.status, 'unsupported');
  assert.equal(tray.hidden, false);
  assert.equal(statusBar.hidden, false);
  assert.equal(statusBar.dataset.state, 'unsupported');
  assert.equal(retryBtn.hidden, true);
  assert.equal(statusText.textContent, MESSAGES_EN_HUD['hud.liveCaptionsUnsupportedCapture']);
  assert.equal(liveRegion.textContent, MESSAGES_EN_HUD['hud.liveCaptionsUnsupportedCapture']);

  locale = 'ko';
  session.hud.refreshLocale();
  assert.equal(statusText.textContent, MESSAGES_KO_HUD['hud.liveCaptionsUnsupportedCapture']);

  dismissBtn.click();
  assert.equal(statusBar.hidden, true);
  assert.equal(tray.hidden, true);

  session.capture.close();
});

test('transcript drawer sets role="log" aria-live="off" on list, syncs locale aria-label, and visually hides mobile labels without display: none', async () => {
  const { readFileSync } = await import('node:fs');
  const css = readFileSync(new URL('../src/live-captions-hud.css', import.meta.url), 'utf8');
  const js = readFileSync(new URL('../src/live-captions-hud.js', import.meta.url), 'utf8');

  const mobileMatch = css.match(/@media\s*\(max-width:\s*640px\)\s*\{([\s\S]*?)\n\}/);
  assert.ok(mobileMatch, 'Expected @media (max-width: 640px) block in src/live-captions-hud.css');
  const mobileBlock = mobileMatch[1];
  assert.match(mobileBlock, /\.voice-transcript-lang-label/);
  assert.match(mobileBlock, /\.voice-transcript-action-btn span/);
  assert.match(mobileBlock, /clip-path:\s*inset\(50%\)/);
  assert.equal(
    /\.voice-transcript-(?:lang-label|action-btn\s+span)[^{]*\{[^}]*display:\s*none/.test(
      mobileBlock,
    ),
    false,
    'Mobile transcript labels must stay in the accessibility tree instead of using display: none',
  );

  assert.match(
    js,
    /<div id="voice-transcript-list"[^>]*role="log"[^>]*aria-live="off"/,
    'Expected #voice-transcript-list to have role="log" and aria-live="off"',
  );

  const doc = createMockDoc();
  const tray = createMockElement('div');
  const list = createMockElement('div');
  const drawer = createMockElement('section');
  const drawerList = createMockElement('div');
  let locale = 'en';
  const hud = createLiveCaptionsHudController({
    tray,
    list,
    drawer,
    drawerList,
    getSelf: () => ({ id: 'self-1', name: 'Alex', x: 0, north: 0, floor: 0 }),
    others: new Map(),
    isEnabled: () => true,
    t: (key) => {
      if (key === 'captions.regionAria')
        return locale === 'ko' ? '실시간 음성 자막' : 'Live voice captions';
      if (key === 'captions.transcriptRegionAria') {
        return locale === 'ko' ? '실시간 음성 자막 기록' : 'Live voice captions transcript';
      }
      return key;
    },
    getLocale: () => locale,
    doc,
  });

  hud.refreshLocale();
  assert.equal(drawer.getAttribute('aria-label'), 'Live voice captions transcript');
  assert.equal(drawerList.getAttribute('aria-label'), 'Live voice captions transcript');

  locale = 'ko';
  hud.refreshLocale();
  assert.equal(drawer.getAttribute('aria-label'), '실시간 음성 자막 기록');
  assert.equal(drawerList.getAttribute('aria-label'), '실시간 음성 자막 기록');
});

test('transcript drawer preserves keyboard focus across open, close, clear, live-caption swap, disable, quiet mode, and reset transitions', () => {
  function createFocusableDoc() {
    const doc = {
      activeElement: null,
      elements: new Set(),
      contains(target) {
        return Boolean(target && doc.elements.has(target));
      },
      createElement(tag) {
        return makeNode(tag);
      },
    };
    function makeNode(tagName = 'div', id = '') {
      const node = createMockElement(tagName);
      node.id = id;
      node.disabled = false;
      node.inert = false;
      node.isConnected = true;
      node.parentElement = null;
      node.ownerDocument = doc;
      node.contains = (target) => {
        let cur = target;
        while (cur) {
          if (cur === node) return true;
          cur = cur.parentElement ?? null;
        }
        return false;
      };
      node.focus = () => {
        doc.activeElement = node;
      };
      const origAppend = node.append;
      node.append = (...children) => {
        for (const child of children) {
          if (child) child.parentElement = node;
        }
        origAppend(...children);
      };
      doc.elements.add(node);
      return node;
    }
    return { doc, makeNode };
  }

  const { doc, makeNode } = createFocusableDoc();
  const tray = makeNode('div', 'voice-captions-tray');
  tray.hidden = true;
  const list = makeNode('div', 'voice-captions-list');
  const trayToggleBtn = makeNode('button', 'voice-captions-transcript-toggle');
  const trayToggleCount = makeNode('span', 'voice-captions-transcript-count');
  tray.append(list, trayToggleBtn, trayToggleCount);

  const drawer = makeNode('section', 'voice-transcript-drawer');
  drawer.hidden = true;
  const drawerLanguageSelect = makeNode('select', 'voice-transcript-language');
  const drawerCopyBtn = makeNode('button', 'voice-transcript-copy');
  const drawerDownloadBtn = makeNode('button', 'voice-transcript-download');
  const drawerClearBtn = makeNode('button', 'voice-transcript-clear');
  const drawerCloseBtn = makeNode('button', 'voice-transcript-close');
  const drawerList = makeNode('div', 'voice-transcript-list');
  const drawerEmpty = makeNode('p', 'voice-transcript-empty');
  const drawerInterim = makeNode('div', 'voice-transcript-interim');
  drawerInterim.hidden = true;
  drawer.append(
    drawerLanguageSelect,
    drawerCopyBtn,
    drawerDownloadBtn,
    drawerClearBtn,
    drawerCloseBtn,
    drawerList,
    drawerEmpty,
    drawerInterim,
  );

  const pillBtn = makeNode('button', 'voice-transcript-pill');
  pillBtn.hidden = true;
  const pillCount = makeNode('span', 'voice-transcript-pill-count');
  pillBtn.append(pillCount);

  const clock = createFakeClock(1_000);
  const self = { id: 'self-1', name: 'Alex', color: '#ffffff', x: 0, north: 0, floor: 0 };
  const others = new Map([
    ['p1', { id: 'p1', name: 'Marisol', color: '#ffb866', x: 1, north: 0, floor: 0 }],
  ]);
  let enabled = true;
  let quietMode = false;
  let restoreFocusCalls = 0;

  const hud = createLiveCaptionsHudController({
    tray,
    list,
    drawer,
    drawerList,
    drawerEmpty,
    drawerInterim,
    drawerCopyBtn,
    drawerDownloadBtn,
    drawerClearBtn,
    drawerCloseBtn,
    drawerLanguageSelect,
    trayToggleBtn,
    trayToggleCount,
    pillBtn,
    pillCount,
    getSelf: () => self,
    others,
    isEnabled: () => enabled,
    isQuietMode: () => quietMode,
    now: clock.now,
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
    onRestoreFocus: () => {
      restoreFocusCalls += 1;
      doc.activeElement = null;
    },
    doc,
  });

  // Initial sync shows pill when idle
  hud.sync();
  assert.equal(pillBtn.hidden, false);
  assert.equal(drawer.hidden, true);
  assert.equal(tray.hidden, true);

  // 1. Opening drawer from pillBtn transfers focus to drawerCloseBtn
  pillBtn.focus();
  hud.setDrawerOpen(true);
  assert.equal(drawer.hidden, false);
  assert.equal(pillBtn.hidden, true);
  assert.equal(doc.activeElement, drawerCloseBtn);

  // 2. Closing drawer while idle transfers focus back to pillBtn
  hud.setDrawerOpen(false);
  assert.equal(drawer.hidden, true);
  assert.equal(pillBtn.hidden, false);
  assert.equal(doc.activeElement, pillBtn);

  // 3. Live caption arrival while pillBtn is focused swaps focus to trayToggleBtn
  hud.handleCaption({ id: 'p1', text: 'Hello from the plaza!', isFinal: true });
  assert.equal(tray.hidden, false);
  assert.equal(pillBtn.hidden, true);
  assert.equal(doc.activeElement, trayToggleBtn);

  // 4. Opening drawer from trayToggleBtn transfers focus to drawerCloseBtn
  hud.setDrawerOpen(true);
  assert.equal(drawer.hidden, false);
  assert.equal(tray.hidden, true);
  assert.equal(doc.activeElement, drawerCloseBtn);

  // 5. Clearing transcript while drawerClearBtn is focused moves focus to drawerCloseBtn before disabling
  assert.equal(drawerClearBtn.disabled, false);
  drawerClearBtn.focus();
  assert.equal(hud.clearTranscript(), true);
  assert.equal(drawerClearBtn.disabled, true);
  assert.equal(doc.activeElement, drawerCloseBtn);

  // 6. Closing drawer while live caption is still active transfers focus to trayToggleBtn
  hud.setDrawerOpen(false);
  assert.equal(drawer.hidden, true);
  assert.equal(tray.hidden, false);
  assert.equal(doc.activeElement, trayToggleBtn);

  // 7. Live caption expiry while trayToggleBtn is focused transfers focus to pillBtn
  clock.advance(CAPTION_HOLD_MS);
  assert.equal(tray.hidden, true);
  assert.equal(pillBtn.hidden, false);
  assert.equal(doc.activeElement, pillBtn);

  // 8. Disabling captions while focused inside drawer invokes onRestoreFocus
  hud.setDrawerOpen(true);
  assert.equal(doc.activeElement, drawerCloseBtn);
  enabled = false;
  hud.sync();
  assert.equal(drawer.hidden, true);
  assert.equal(pillBtn.hidden, true);
  assert.equal(restoreFocusCalls, 1);

  // 9. Enabling quiet mode while focused inside drawer invokes onRestoreFocus
  enabled = true;
  hud.sync();
  drawerCloseBtn.focus();
  quietMode = true;
  hud.sync();
  assert.equal(drawer.hidden, true);
  assert.equal(restoreFocusCalls, 2);

  // 10. Calling reset() while focused inside drawer invokes onRestoreFocus
  quietMode = false;
  hud.sync();
  drawerLanguageSelect.focus();
  hud.reset();
  assert.equal(drawer.hidden, true);
  assert.equal(restoreFocusCalls, 3);
});

test('transcript drawer incrementally appends and prunes rows, reuses preformatted timestamps, and falls back when removeChild is missing', () => {
  const doc = createMockDoc();
  const tray = createMockElement('div');
  tray.hidden = true;
  const list = createMockElement('div');
  const drawer = createMockElement('section');
  drawer.hidden = true;
  const drawerList = createMockElement('div');
  const drawerEmpty = createMockElement('p');
  const drawerInterim = createMockElement('div');
  drawerInterim.hidden = true;
  const clock = createFakeClock(10_000);
  const self = { id: 'self-1', name: 'Alex', x: 0, north: 0, floor: 0 };
  const others = new Map([
    ['p1', { id: 'p1', name: 'Marisol', color: '#ffb866', x: 1, north: 0, floor: 0 }],
    ['p2', { id: 'p2', name: 'Jin', color: '#6feee1', x: 2, north: 0, floor: 0 }],
  ]);

  let formatTimeCalls = 0;
  const hud = createLiveCaptionsHudController({
    tray,
    list,
    drawer,
    drawerList,
    drawerEmpty,
    drawerInterim,
    getSelf: () => self,
    others,
    isEnabled: () => true,
    maxTranscriptEntries: 4,
    now: clock.now,
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
    formatTime: () => {
      formatTimeCalls += 1;
      return '09:42';
    },
    doc,
  });

  hud.setDrawerOpen(true);
  assert.equal(drawerList.replaceChildrenCalls, 1);
  assert.equal(drawerList.appendCalls, 0);
  assert.equal(drawerList.removeChildCalls, 0);

  // Finalized appends reuse existing DOM rows without calling replaceChildren
  hud.handleCaption({ id: 'p1', text: 'First', isFinal: true });
  clock.advance(100);
  hud.handleCaption({ id: 'p2', text: 'Second', isFinal: true });
  clock.advance(100);
  hud.handleCaption({ id: 'p1', text: 'Third', isFinal: true });
  clock.advance(100);
  hud.handleCaption({ id: 'p2', text: 'Fourth', isFinal: true });

  assert.equal(drawerList.replaceChildrenCalls, 1);
  assert.equal(drawerList.appendCalls, 4);
  assert.equal(drawerList.removeChildCalls, 0);
  assert.equal(drawerList.children.length, 4);
  assert.equal(formatTimeCalls, 4);

  const [row1, row2, row3, row4] = drawerList.children;

  // Ring-buffer overflow removes oldest row via removeChild and preserves remaining DOM rows
  clock.advance(100);
  hud.handleCaption({ id: 'p1', text: 'Fifth', isFinal: true });
  assert.equal(drawerList.replaceChildrenCalls, 1);
  assert.equal(drawerList.removeChildCalls, 1);
  assert.equal(drawerList.appendCalls, 5);
  assert.equal(drawerList.children.length, 4);
  assert.strictEqual(drawerList.children[0], row2);
  assert.strictEqual(drawerList.children[1], row3);
  assert.strictEqual(drawerList.children[2], row4);
  assert.notStrictEqual(drawerList.children[0], row1);
  assert.equal(formatTimeCalls, 5);

  // formatTranscript reuses preformatted timestamps without calling formatTime again
  const exported = hud.formatTranscript();
  assert.equal(formatTimeCalls, 5);
  assert.ok(exported.includes('[09:42] Marisol: Fifth'));

  // Minimal mock DOM without removeChild falls back cleanly to replaceChildren on prune
  const minimalDrawerList = {
    children: [],
    appendCalls: 0,
    replaceChildrenCalls: 0,
    append(...nodes) {
      this.appendCalls += 1;
      for (const child of nodes) {
        if (child) this.children.push(child);
      }
    },
    replaceChildren(...nodes) {
      this.replaceChildrenCalls += 1;
      this.children = nodes.filter(Boolean);
    },
  };
  const fallbackHud = createLiveCaptionsHudController({
    tray: createMockElement('div'),
    list: createMockElement('div'),
    drawer: createMockElement('section'),
    drawerList: minimalDrawerList,
    getSelf: () => self,
    others,
    isEnabled: () => true,
    maxTranscriptEntries: 2,
    now: clock.now,
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
    formatTime: () => '09:43',
    doc,
  });
  fallbackHud.setDrawerOpen(true);
  fallbackHud.handleCaption({ id: 'p1', text: 'A', isFinal: true });
  fallbackHud.handleCaption({ id: 'p2', text: 'B', isFinal: true });
  const replaceCountBeforePrune = minimalDrawerList.replaceChildrenCalls;
  fallbackHud.handleCaption({ id: 'p1', text: 'C', isFinal: true });
  assert.equal(minimalDrawerList.replaceChildrenCalls, replaceCountBeforePrune + 1);
  assert.equal(minimalDrawerList.children.length, 2);
  assert.deepEqual(
    fallbackHud.getTranscript().map((entry) => entry.text),
    ['B', 'C'],
  );
});

test('transcript drawer skips closed-drawer filter scans, avoids interim drawer rebuilds, and batches scrollHeight reads', () => {
  const doc = createMockDoc();
  const tray = createMockElement('div');
  tray.hidden = true;
  const list = createMockElement('div');
  const drawer = createMockElement('section');
  drawer.hidden = true;
  const drawerList = createMockElement('div');
  const drawerEmpty = createMockElement('p');
  const drawerInterim = createMockElement('div');
  drawerInterim.hidden = true;
  const pillBtn = createMockElement('button');
  const pillCount = createMockElement('span');
  const trayToggleCount = createMockElement('span');

  let scrollHeightVal = 0;
  let scrollTopVal = 0;
  let scrollHeightReads = 0;
  Object.defineProperties(drawerList, {
    clientHeight: { value: 200, writable: true, configurable: true },
    scrollHeight: {
      get() {
        scrollHeightReads += 1;
        return scrollHeightVal;
      },
      set(v) {
        scrollHeightVal = v;
      },
      configurable: true,
    },
    scrollTop: {
      get() {
        return scrollTopVal;
      },
      set(v) {
        scrollTopVal = v;
      },
      configurable: true,
    },
  });
  const baseAppend = drawerList.append;
  drawerList.append = (...nodes) => {
    baseAppend(...nodes);
    scrollHeightVal += nodes.length * 40;
  };
  const baseReplace = drawerList.replaceChildren;
  drawerList.replaceChildren = (...nodes) => {
    baseReplace(...nodes);
    scrollHeightVal = nodes.length * 40;
  };

  const clock = createFakeClock(10_000);
  const self = { id: 'self-1', name: 'Alex', x: 0, north: 0, floor: 0 };
  const others = new Map([
    ['p1', { id: 'p1', name: 'Marisol', color: '#ffb866', x: 1, north: 0, floor: 0 }],
    ['p2', { id: 'p2', name: 'Jin', color: '#6feee1', x: 2, north: 0, floor: 0 }],
  ]);

  let muteChecks = 0;
  let blockChecks = 0;
  const mutedPeers = new Set();
  const blockedBacking = new Set();
  const blockedPeers = {
    has(id) {
      blockChecks += 1;
      return blockedBacking.has(id);
    },
  };
  const voice = {
    isPeerMuted(id) {
      muteChecks += 1;
      return mutedPeers.has(id);
    },
  };

  const hud = createLiveCaptionsHudController({
    tray,
    list,
    drawer,
    drawerList,
    drawerEmpty,
    drawerInterim,
    pillBtn,
    pillCount,
    trayToggleCount,
    getSelf: () => self,
    others,
    getVoice: () => voice,
    blockedPeers,
    isEnabled: () => true,
    now: clock.now,
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
    formatTime: () => '10:00',
    doc,
  });

  // Seed 20 finalized captions while drawer is closed
  for (let i = 0; i < 20; i++) {
    clock.advance(50);
    hud.handleCaption({ id: 'p1', text: `Closed line ${i}`, isFinal: true });
  }
  assert.equal(pillCount.textContent, '20');
  assert.equal(trayToggleCount.textContent, '20');

  // Verify closed-drawer interim and final caption ticks do not scan all 20 transcript entries
  muteChecks = 0;
  blockChecks = 0;
  clock.advance(50);
  hud.handleCaption({ id: 'p1', text: 'Interim while closed', isFinal: false });
  assert.ok(
    muteChecks <= 2 && blockChecks <= 2,
    `Expected O(1) filter checks on closed-drawer interim, got mute=${muteChecks}, block=${blockChecks}`,
  );

  muteChecks = 0;
  blockChecks = 0;
  clock.advance(50);
  hud.handleCaption({ id: 'p1', text: 'Final while closed', isFinal: true });
  assert.ok(
    muteChecks <= 2 && blockChecks <= 2,
    `Expected O(1) filter checks on closed-drawer final, got mute=${muteChecks}, block=${blockChecks}`,
  );
  assert.equal(pillCount.textContent, '21');

  // Open drawer and pin near bottom
  hud.setDrawerOpen(true);
  scrollTopVal = scrollHeightVal - drawerList.clientHeight;
  scrollHeightReads = 0;
  const replaceBeforeAppend = drawerList.replaceChildrenCalls;

  // Finalized append when near bottom reads scrollHeight at most 2 times and pins scrollTop
  clock.advance(50);
  hud.handleCaption({ id: 'p2', text: 'Near bottom line', isFinal: true });
  assert.equal(drawerList.replaceChildrenCalls, replaceBeforeAppend);
  assert.ok(
    scrollHeightReads <= 2,
    `Expected <= 2 scrollHeight reads on near-bottom append, got ${scrollHeightReads}`,
  );
  assert.equal(scrollTopVal, scrollHeightVal);

  // Interim update while drawer is open performs 0 drawerList mutations and 0 scrollHeight reads
  scrollHeightReads = 0;
  const appendBeforeInterim = drawerList.appendCalls;
  clock.advance(50);
  hud.handleCaption({ id: 'p2', text: 'Interim while open...', isFinal: false });
  assert.equal(drawerList.replaceChildrenCalls, replaceBeforeAppend);
  assert.equal(drawerList.appendCalls, appendBeforeInterim);
  assert.equal(scrollHeightReads, 0);

  // Finalized append when scrolled up reads scrollHeight at most once and preserves scrollTop
  scrollTopVal = 0;
  scrollHeightReads = 0;
  clock.advance(50);
  hud.handleCaption({ id: 'p2', text: 'Scrolled up line', isFinal: true });
  assert.equal(scrollHeightReads, 1);
  assert.equal(scrollTopVal, 0);
});

test('transcript drawer reconciles rows on peer mute/block sync and rebuilds localized spotlight tags on locale switch', () => {
  const doc = createMockDoc();
  const tray = createMockElement('div');
  const list = createMockElement('div');
  const drawer = createMockElement('section');
  drawer.hidden = true;
  const drawerList = createMockElement('div');
  const pillCount = createMockElement('span');
  const clock = createFakeClock(10_000);
  const self = { id: 'self-1', name: 'Alex', x: 0, north: 0, floor: 0 };
  const others = new Map([
    ['p1', { id: 'p1', name: 'Marisol', color: '#ffb866', x: 1, north: 0, floor: 0 }],
    ['p2', { id: 'p2', name: 'Jin', color: '#6feee1', x: 2, north: 0, floor: 0 }],
  ]);
  const mutedPeers = new Set();
  const blockedPeers = new Set();
  let locale = 'en';

  const hud = createLiveCaptionsHudController({
    tray,
    list,
    drawer,
    drawerList,
    pillCount,
    getSelf: () => self,
    others,
    getVoice: () => ({ isPeerMuted: (id) => mutedPeers.has(id) }),
    blockedPeers,
    isEnabled: () => true,
    getLocale: () => locale,
    t: (key, vars = {}) => {
      if (key === 'activeSpeakers.spotlightTag') {
        return locale === 'ko' ? `스포트라이트 · ${vars.name}` : `Spotlight · ${vars.name}`;
      }
      return key;
    },
    localizeSpot: (spot) => ({
      name: locale === 'ko' ? '피에스타 콘서트' : (spot?.name ?? 'Fiesta Concert'),
    }),
    spotlightZones: SPOTLIGHT_SPOT ? [SPOTLIGHT_SPOT] : [],
    now: clock.now,
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
    formatTime: () => '10:05',
    doc,
  });

  hud.setDrawerOpen(true);
  hud.handleCaption({
    id: 'p1',
    text: 'Stage line',
    isFinal: true,
    spotlightZoneId: SPOTLIGHT_SPOT?.id ?? null,
  });
  clock.advance(50);
  hud.handleCaption({ id: 'p2', text: 'Audience line', isFinal: true });
  assert.equal(drawerList.children.length, 2);

  // Muting p1 while drawer is open reconciles rows via hud.sync()
  mutedPeers.add('p1');
  hud.sync();
  assert.equal(drawerList.children.length, 1);
  assert.equal(drawerList.children[0].dataset.peerId, 'p2');
  assert.equal(pillCount.textContent, '1');

  // Unmuting p1 restores their row
  mutedPeers.delete('p1');
  hud.sync();
  assert.equal(drawerList.children.length, 2);
  assert.equal(pillCount.textContent, '2');

  // Locale switch rebuilds rows with localized spotlight tag
  locale = 'ko';
  hud.refreshLocale();
  const stageTagEl = drawerList.children[0].children[2].children[1];
  assert.equal(stageTagEl.textContent, '스포트라이트 · 피에스타 콘서트');

  // Blocking p2 while drawer is closed updates badge count and reconciles when drawer reopens
  hud.setDrawerOpen(false);
  blockedPeers.add('p2');
  hud.sync();
  assert.equal(pillCount.textContent, '1');
  hud.setDrawerOpen(true);
  assert.equal(drawerList.children.length, 1);
  assert.equal(drawerList.children[0].dataset.peerId, 'p1');
});

test('shouldIgnoreWorldWheelTarget excludes visible #voice-transcript-drawer and #voice-transcript-list', async () => {
  const { shouldIgnoreWorldWheelTarget } = await import('../src/hud-session.js');

  const drawerChild = {};
  const listChild = {};
  const outsideNode = {};
  const voiceTranscriptDrawer = {
    hidden: false,
    contains: (target) =>
      target === voiceTranscriptDrawer || target === drawerChild || target === listChild,
  };
  const voiceTranscriptList = {
    hidden: false,
    contains: (target) => target === voiceTranscriptList || target === listChild,
  };

  assert.equal(
    shouldIgnoreWorldWheelTarget(drawerChild, { voiceTranscriptDrawer, voiceTranscriptList }),
    true,
  );
  assert.equal(
    shouldIgnoreWorldWheelTarget(listChild, { voiceTranscriptDrawer, voiceTranscriptList }),
    true,
  );
  assert.equal(
    shouldIgnoreWorldWheelTarget(outsideNode, { voiceTranscriptDrawer, voiceTranscriptList }),
    false,
  );

  // Hidden drawer must not block world wheel zoom
  voiceTranscriptDrawer.hidden = true;
  assert.equal(
    shouldIgnoreWorldWheelTarget(drawerChild, { voiceTranscriptDrawer, voiceTranscriptList }),
    false,
  );
  assert.equal(
    shouldIgnoreWorldWheelTarget(listChild, { voiceTranscriptDrawer, voiceTranscriptList }),
    false,
  );
});

test('transcript drawer integrates with overlayManager for Escape dismissal, mutual exclusion, and focus restoration', async () => {
  const { createHudOverlayManager } = await import('../src/hud-controls.js');

  const doc = {
    activeElement: null,
    elements: new Set(),
    contains(target) {
      return Boolean(target && doc.elements.has(target));
    },
    createElement(tag) {
      return makeNode(tag);
    },
  };
  function makeNode(tagName = 'div', id = '') {
    const node = createMockElement(tagName);
    node.id = id;
    node.disabled = false;
    node.inert = false;
    node.isConnected = true;
    node.parentElement = null;
    node.ownerDocument = doc;
    node.contains = (target) => {
      let cur = target;
      while (cur) {
        if (cur === node) return true;
        cur = cur.parentElement ?? null;
      }
      return false;
    };
    node.focus = () => {
      doc.activeElement = node;
    };
    const origAppend = node.append;
    node.append = (...children) => {
      for (const child of children) {
        if (child) child.parentElement = node;
      }
      origAppend(...children);
    };
    doc.elements.add(node);
    return node;
  }

  const canvas = makeNode('canvas', 'world');
  const tray = makeNode('div', 'voice-captions-tray');
  tray.hidden = true;
  const list = makeNode('div', 'voice-captions-list');
  const trayToggleBtn = makeNode('button', 'voice-captions-transcript-toggle');
  tray.append(list, trayToggleBtn);
  const drawer = makeNode('section', 'voice-transcript-drawer');
  drawer.hidden = true;
  const drawerCloseBtn = makeNode('button', 'voice-transcript-close');
  const drawerList = makeNode('div', 'voice-transcript-list');
  drawer.append(drawerCloseBtn, drawerList);
  const pillBtn = makeNode('button', 'voice-transcript-pill');
  pillBtn.hidden = false;

  const otherModal = makeNode('div', 'other-modal');
  let otherOpen = true;
  const overlayManager = createHudOverlayManager({
    doc,
    canvas,
    focusWorld: () => canvas.focus(),
  });
  overlayManager.register('other-modal', {
    element: otherModal,
    isOpen: () => otherOpen,
    open: () => {
      otherOpen = true;
    },
    close: () => {
      otherOpen = false;
    },
  });

  const hud = createLiveCaptionsHudController({
    tray,
    list,
    drawer,
    drawerList,
    drawerCloseBtn,
    trayToggleBtn,
    pillBtn,
    getSelf: () => ({ id: 'self-1', name: 'Alex', x: 0, north: 0, floor: 0 }),
    others: new Map(),
    isEnabled: () => true,
    isQuietMode: () => false,
    doc,
  });

  overlayManager.register('voice-transcript-drawer', {
    element: drawer,
    trigger: trayToggleBtn,
    triggers: [trayToggleBtn, pillBtn],
    expandedTriggers: [trayToggleBtn, pillBtn],
    fallbackTrigger: pillBtn,
    isOpen: () => Boolean(!drawer.hidden && hud.isDrawerOpen()),
    open: () => hud.setDrawerOpen(true),
    close: () => hud.setDrawerOpen(false),
  });

  // Opening transcript drawer closes other overlays (mutual exclusion) and moves focus inside drawer
  doc.activeElement = canvas;
  overlayManager.open('voice-transcript-drawer', { opener: pillBtn });
  assert.equal(otherOpen, false, 'Opening transcript drawer must close other open overlays');
  assert.equal(drawer.hidden, false);
  assert.equal(overlayManager.getOpenId(), 'voice-transcript-drawer');
  assert.equal(doc.activeElement, drawerCloseBtn, 'Opening drawer must move focus inside drawer');

  // Pressing Escape closes drawer and restores focus to opener
  assert.equal(overlayManager.handleEscape(), true);
  assert.equal(drawer.hidden, true);
  assert.equal(overlayManager.hasOpenOverlay(), false);
  assert.equal(doc.activeElement, pillBtn, 'Escape must restore focus to opener');
});

test('transcript action buttons have localized aria-label/title, 44px mobile touch targets, persistent triggers, and direct language error sync', async () => {
  const { readFileSync } = await import('node:fs');
  const css = readFileSync(new URL('../src/live-captions-hud.css', import.meta.url), 'utf8');
  const js = readFileSync(new URL('../src/live-captions-hud.js', import.meta.url), 'utf8');
  const hudSession = readFileSync(new URL('../src/hud-session.js', import.meta.url), 'utf8');

  // 1. Copy, Download, Clear, and tray toggle expose localized aria-label and title attributes
  assert.match(
    js,
    /id="voice-transcript-copy"[^>]*aria-label="Copy"[^>]*data-i18n-aria-label="captions\.transcriptCopy"[^>]*title="Copy"[^>]*data-i18n-title="captions\.transcriptCopy"/,
  );
  assert.match(
    js,
    /id="voice-transcript-download"[^>]*aria-label="Download \.txt"[^>]*data-i18n-aria-label="captions\.transcriptDownload"[^>]*title="Download \.txt"[^>]*data-i18n-title="captions\.transcriptDownload"/,
  );
  assert.match(
    js,
    /id="voice-transcript-clear"[^>]*aria-label="Clear"[^>]*data-i18n-aria-label="captions\.transcriptClear"[^>]*title="Clear"[^>]*data-i18n-title="captions\.transcriptClear"/,
  );
  assert.match(
    js,
    /id="voice-captions-transcript-toggle"[^>]*aria-label="Open live captions transcript"[^>]*data-i18n-aria-label="captions\.transcriptOpenAria"/,
  );

  // 2. Narrow and coarse-pointer CSS enforces var(--touch-min) and keeps trigger visible during status notices & meeting slides
  const mobileMatch = css.match(/@media\s*\(max-width:\s*640px\)\s*\{([\s\S]*?)\n\}/);
  assert.ok(mobileMatch, 'Expected @media (max-width: 640px) block');
  assert.match(
    mobileMatch[1],
    /\.voice-transcript-action-btn,\s*\.voice-transcript-close-btn\s*\{[^}]*min-width:\s*var\(--touch-min\)[^}]*min-height:\s*var\(--touch-min\)/,
  );

  const coarseMatch = css.match(/@media\s*\(pointer:\s*coarse\)\s*\{([\s\S]*?)\n\}/);
  assert.ok(coarseMatch, 'Expected @media (pointer: coarse) block');
  assert.match(coarseMatch[1], /\.voice-transcript-action-btn/);
  assert.doesNotMatch(
    coarseMatch[1],
    /#hud:has\(#meeting-slide-reader:not\(\[hidden\]\)\)\s+#voice-captions-tray\s+\.voice-captions-tray-actions\s*\{\s*display:\s*none;/,
    'Meeting slide reader must not hide .voice-captions-tray-actions on coarse-pointer devices',
  );
  assert.match(
    css,
    /\.voice-captions-list:empty\s*~\s*\.voice-captions-status\[hidden\]\s*~\s*\.voice-captions-tray-actions\s*\{\s*display:\s*none;/,
    'Tray actions should only hide when both live list is empty and status bar is hidden',
  );

  // 3. hud-session.js registers voice-transcript-drawer with overlayManager, syncs language errors directly, and guards wheel events
  assert.match(hudSession, /overlayManager\.register\('voice-transcript-drawer'/);
  assert.match(
    hudSession,
    /function updateLiveCaptionsUI\(\)\s*\{[\s\S]*?liveCaptions\?\.syncLanguageSelect\(captionLanguage\);[\s\S]*?liveCaptions\?\.hud\.setLanguageError\(errorMsg\);/,
  );
  assert.match(hudSession, /voiceTranscriptDrawer\.contains\?\.\(event\.target\)/);

  // 4. refreshLocale updates localized aria-label and title on action buttons
  const doc = createMockDoc();
  const drawerCopyBtn = createMockElement('button');
  const drawerDownloadBtn = createMockElement('button');
  const drawerClearBtn = createMockElement('button');
  const drawerCloseBtn = createMockElement('button');
  const trayToggleBtn = createMockElement('button');
  const locale = 'ko';
  const hud = createLiveCaptionsHudController({
    tray: createMockElement('div'),
    list: createMockElement('div'),
    drawer: createMockElement('section'),
    drawerList: createMockElement('div'),
    drawerCopyBtn,
    drawerDownloadBtn,
    drawerClearBtn,
    drawerCloseBtn,
    trayToggleBtn,
    getSelf: () => ({ id: 'self-1', name: 'Alex', x: 0, north: 0, floor: 0 }),
    others: new Map(),
    isEnabled: () => true,
    t: (key) => (locale === 'ko' ? MESSAGES_KO_CAPTIONS[key] : MESSAGES_EN_CAPTIONS[key]) ?? key,
    getLocale: () => locale,
    doc,
  });
  hud.refreshLocale();
  assert.equal(
    drawerCopyBtn.getAttribute('aria-label'),
    MESSAGES_KO_CAPTIONS['captions.transcriptCopy'],
  );
  assert.equal(
    drawerCopyBtn.getAttribute('title'),
    MESSAGES_KO_CAPTIONS['captions.transcriptCopy'],
  );
  assert.equal(
    drawerDownloadBtn.getAttribute('aria-label'),
    MESSAGES_KO_CAPTIONS['captions.transcriptDownload'],
  );
  assert.equal(
    drawerClearBtn.getAttribute('aria-label'),
    MESSAGES_KO_CAPTIONS['captions.transcriptClear'],
  );
  assert.equal(
    trayToggleBtn.getAttribute('aria-label'),
    MESSAGES_KO_CAPTIONS['captions.transcriptOpenAria'],
  );
});
