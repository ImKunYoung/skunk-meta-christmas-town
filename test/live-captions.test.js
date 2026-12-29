import assert from 'node:assert/strict';
import { once } from 'node:events';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { WebSocket } from 'ws';
import { createCityServer } from '../server/index.js';
import { spots } from '../shared/navigation.js';
import { getPrivateVoiceZones, getSpotlightVoiceZones } from '../shared/voice.js';
import {
  CAPTION_MAX_LENGTH,
  createVoiceCaptionCapture,
  getSpeechRecognitionConstructor,
  resolveCaptionLocale,
  sanitizeCaptionText,
} from '../src/live-captions-capture.js';
import {
  CAPTION_HOLD_MS,
  createLiveCaptionsHudController,
  MAX_CAPTION_LINES,
} from '../src/live-captions-hud.js';

const MEETING_SPOT = getPrivateVoiceZones(spots)[0];
const SPOTLIGHT_SPOT = getSpotlightVoiceZones(spots).find((s) => s.id === 'fiesta-concert');

async function startServer(t) {
  const { http, stop } = createCityServer(undefined, { teleportIntervalMs: 0 });
  http.listen(0, '127.0.0.1');
  await once(http, 'listening');
  t.after(() => {
    if (http.listening) return stop();
  });
  return `http://127.0.0.1:${http.address().port}`;
}

async function joinClient(t, origin, name, roomId = 'main') {
  const ws = new WebSocket(`${origin.replace('http:', 'ws:')}/room?room=${roomId}`, { origin });
  ws.on('error', () => {});
  const messages = [];
  const waiters = [];
  ws.on('message', (raw, isBinary) => {
    if (isBinary) return;
    const packet = JSON.parse(String(raw));
    for (let i = 0; i < waiters.length; i++) {
      if (waiters[i].predicate(packet)) {
        const { resolve } = waiters.splice(i, 1)[0];
        resolve(packet);
        return;
      }
    }
    messages.push(packet);
  });
  await once(ws, 'open');
  t.after(() => {
    if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
      ws.close();
    }
  });
  ws.send(JSON.stringify({ type: 'join', name }));
  const welcome = await nextMessage(ws, messages, waiters, (p) => p.type === 'welcome');
  return {
    ws,
    id: welcome.self?.id ?? welcome.id,
    messages,
    waitFor: (predicate, timeoutMs = 1500) =>
      nextMessage(ws, messages, waiters, predicate, timeoutMs),
    send: (obj) => ws.send(JSON.stringify(obj)),
  };
}

function nextMessage(ws, messages, waiters, predicate, timeoutMs = 1500) {
  const existingIdx = messages.findIndex(predicate);
  if (existingIdx !== -1) {
    return Promise.resolve(messages.splice(existingIdx, 1)[0]);
  }
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      const idx = waiters.findIndex((w) => w.resolve === wrappedResolve);
      if (idx !== -1) waiters.splice(idx, 1);
      reject(new Error(`Timed out waiting for message (${timeoutMs}ms)`));
    }, timeoutMs);
    const wrappedResolve = (packet) => {
      clearTimeout(timer);
      resolve(packet);
    };
    waiters.push({ predicate, resolve: wrappedResolve });
    if (ws.readyState === WebSocket.CLOSED) {
      clearTimeout(timer);
      reject(new Error('WebSocket closed before expected message'));
    }
  });
}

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
      for (const child of nodes) {
        if (child) node.children.push(child);
      }
    },
    replaceChildren(...nodes) {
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
  const origin = await startServer(t);
  const speaker = await joinClient(t, origin, 'Marisol');
  const nearby = await joinClient(t, origin, 'Hector');
  const far = await joinClient(t, origin, 'Miguel');

  // Move far visitor to a distant spot (> 12 m away from spawn)
  assert.ok(SPOTLIGHT_SPOT, 'Expected fiesta-concert spotlight spot');
  far.send({ type: 'teleport', targetType: 'spot', spotId: SPOTLIGHT_SPOT.id });
  await far.waitFor((p) => p.type === 'teleport');

  // Captions while mic is off are ignored
  speaker.send({ type: 'voice_caption', text: 'Should not relay while muted', isFinal: true });
  await delay(60);
  assert.equal(
    nearby.messages.some((p) => p.type === 'voice_caption'),
    false,
    'Captions must not relay while speaker mic is off',
  );

  // Enable speaker mic and send caption
  speaker.send({ type: 'mic', enabled: true });
  await nearby.waitFor((p) => p.type === 'voice' && p.id === speaker.id && p.mic === true);

  speaker.send({
    type: 'voice_caption',
    text: '  Hello\u0007   nearby\nfriends!  ',
    isFinal: true,
    seq: 1,
  });
  const received = await nearby.waitFor((p) => p.type === 'voice_caption');
  assert.equal(received.id, speaker.id);
  assert.equal(received.text, 'Hello nearby friends!');
  assert.equal(received.isFinal, true);
  assert.equal(received.seq, 1);

  await delay(60);
  assert.equal(
    far.messages.some((p) => p.type === 'voice_caption'),
    false,
    'Far visitor beyond 12 m must not receive proximity caption',
  );

  // Quiet mode suppresses incoming captions
  nearby.send({ type: 'quiet_mode', enabled: true });
  await nearby.waitFor((p) => p.type === 'quiet_mode' && p.id === nearby.id && p.enabled === true);
  speaker.send({ type: 'voice_caption', text: 'Hidden in quiet mode', isFinal: true, seq: 2 });
  await delay(60);
  assert.equal(
    nearby.messages.some((p) => p.type === 'voice_caption' && p.text === 'Hidden in quiet mode'),
    false,
    'Quiet-mode listener must not receive captions',
  );

  // Turn off quiet mode, then block speaker
  nearby.send({ type: 'quiet_mode', enabled: false });
  await nearby.waitFor((p) => p.type === 'quiet_mode' && p.id === nearby.id && p.enabled === false);
  nearby.send({ type: 'block_peer', targetId: speaker.id, blocked: true });
  await nearby.waitFor((p) => p.type === 'block_peer' && p.targetId === speaker.id && p.blocked);
  speaker.send({ type: 'voice_caption', text: 'Hidden when blocked', isFinal: true, seq: 3 });
  await delay(60);
  assert.equal(
    nearby.messages.some((p) => p.type === 'voice_caption' && p.text === 'Hidden when blocked'),
    false,
    'Blocked speaker captions must not be relayed',
  );
});

test('server enforces private meeting zones, spotlight broadcast, 240-char cap, rate limiting, and non-persistence', async (t) => {
  const origin = await startServer(t);
  const speaker = await joinClient(t, origin, 'Marisol');
  const listenerA = await joinClient(t, origin, 'Hector');
  const listenerB = await joinClient(t, origin, 'Miguel');

  assert.ok(MEETING_SPOT, 'Expected a private meeting spot');
  assert.ok(SPOTLIGHT_SPOT, 'Expected fiesta-concert spotlight spot');

  speaker.send({ type: 'mic', enabled: true });
  await listenerA.waitFor((p) => p.type === 'voice' && p.id === speaker.id && p.mic === true);

  // Move speaker and listenerA into the same private meeting zone; listenerB stays at spawn
  speaker.send({ type: 'teleport', targetType: 'spot', spotId: MEETING_SPOT.id });
  await speaker.waitFor((p) => p.type === 'teleport');
  listenerA.send({ type: 'teleport', targetType: 'spot', spotId: MEETING_SPOT.id });
  await listenerA.waitFor((p) => p.type === 'teleport');

  const overlong = 'A'.repeat(300);
  speaker.send({ type: 'voice_caption', text: overlong, isFinal: true, seq: 1 });
  const capped = await listenerA.waitFor((p) => p.type === 'voice_caption');
  assert.equal(capped.text.length, 240, 'Caption text must be capped at 240 chars');
  await delay(60);
  assert.equal(
    listenerB.messages.some((p) => p.type === 'voice_caption'),
    false,
    'Visitor outside private meeting zone must not receive private captions',
  );

  // Move speaker onto spotlight podium: listenerB across the room must receive with spotlightZoneId
  speaker.send({ type: 'teleport', targetType: 'spot', spotId: SPOTLIGHT_SPOT.id });
  await speaker.waitFor((p) => p.type === 'teleport');
  speaker.send({ type: 'voice_caption', text: 'Welcome to the concert!', isFinal: true, seq: 2 });
  const spotlightCaption = await listenerB.waitFor(
    (p) => p.type === 'voice_caption' && p.text === 'Welcome to the concert!',
  );
  assert.equal(spotlightCaption.spotlightZoneId, SPOTLIGHT_SPOT.id);

  // Rate limit burst (VOICE_CAPTION_BURST = 6): sending 10 immediately drops excess
  listenerB.messages.length = 0;
  for (let i = 0; i < 10; i++) {
    speaker.send({ type: 'voice_caption', text: `Burst line ${i}`, isFinal: false, seq: 10 + i });
  }
  await delay(80);
  const burstCount = listenerB.messages.filter((p) => p.type === 'voice_caption').length;
  assert.ok(
    burstCount > 0 && burstCount <= 6,
    `Expected 1..6 captions in burst, got ${burstCount}`,
  );

  // Late-joining visitor must receive zero historical captions
  const lateJoiner = await joinClient(t, origin, 'Elena');
  await delay(60);
  assert.equal(
    lateJoiner.messages.some((p) => p.type === 'voice_caption'),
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
