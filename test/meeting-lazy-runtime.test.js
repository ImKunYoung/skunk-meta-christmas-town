import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { spots } from '../shared/navigation.js';
import { FULL_VOLUME_METRES, SILENT_METRES } from '../shared/voice.js';
import {
  createMeetingPacketBuffer,
  createPrivateMeetingRuntime,
} from '../src/hud-meeting-runtime.js';
import { createVoiceZoneShellController } from '../src/hud-session.js';
import { localizeSpot, setLocale, t } from '../src/i18n.js';

const root = new URL('../', import.meta.url);
const rootDir = fileURLToPath(root);

function createFakeEl(id = '', tag = 'div') {
  const attrs = new Map();
  const listeners = new Map();
  const children = [];
  const el = {
    id,
    tagName: tag.toUpperCase(),
    hidden: false,
    disabled: false,
    textContent: '',
    value: '',
    className: '',
    dataset: {},
    style: {},
    children,
    ownerDocument: null,
    setAttribute(name, value) {
      attrs.set(name, String(value));
    },
    getAttribute(name) {
      return attrs.get(name) ?? null;
    },
    removeAttribute(name) {
      attrs.delete(name);
    },
    appendChild(child) {
      children.push(child);
      return child;
    },
    replaceChildren(...nodes) {
      children.splice(0, children.length, ...nodes);
    },
    addEventListener(type, fn) {
      const list = listeners.get(type) ?? [];
      list.push(fn);
      listeners.set(type, list);
    },
    dispatchEvent(event) {
      const list = listeners.get(event.type) ?? [];
      for (const fn of list) fn(event);
    },
    click() {
      this.dispatchEvent({ type: 'click', preventDefault() {} });
    },
    querySelector() {
      return null;
    },
    querySelectorAll() {
      return [];
    },
    focus() {},
  };
  return el;
}

function createFakeMeetingDom() {
  const byId = new Map();
  const doc = {
    createElement(tag) {
      const el = createFakeEl('', tag);
      el.ownerDocument = doc;
      return el;
    },
    getElementById(id) {
      return byId.get(id) ?? null;
    },
  };
  const register = (id, tag = 'div') => {
    const el = createFakeEl(id, tag);
    el.ownerDocument = doc;
    byId.set(id, el);
    return el;
  };

  const ids = [
    'meeting-slide-reader',
    'meeting-slide-toggle',
    'meeting-slide-body',
    'meeting-slide-counter',
    'meeting-slide-summary-title',
    'meeting-slide-title',
    'meeting-slide-subtitle',
    'meeting-slide-bullets',
    'meeting-slide-footer',
    'meeting-slide-prev',
    'meeting-slide-next',
    'meeting-slide-presenter-badge',
    'meeting-slide-lock-toggle',
    'meeting-timer-toggle',
    'meeting-timer-body',
    'meeting-timer-display',
    'meeting-timer-status',
    'meeting-timer-start',
    'meeting-timer-pause',
    'meeting-timer-reset',
    'meeting-timer-custom-min',
    'meeting-timer-custom-sec',
    'meeting-poll-toggle',
    'meeting-poll-body',
    'meeting-poll-summary',
    'meeting-poll-active',
    'meeting-poll-question',
    'meeting-poll-status-badge',
    'meeting-poll-meta',
    'meeting-poll-options',
    'meeting-poll-close',
    'meeting-poll-clear',
    'meeting-poll-new',
    'meeting-poll-form',
    'meeting-poll-question-input',
    'meeting-poll-add-option',
    'meeting-poll-cancel',
    'meeting-poll-error',
  ];
  for (const id of ids) register(id);
  byId.get('meeting-slide-reader').hidden = true;
  byId.get('meeting-slide-body').hidden = true;
  byId.get('meeting-timer-body').hidden = true;
  byId.get('meeting-poll-body').hidden = true;

  return { doc, byId, getElementById: (id) => byId.get(id) ?? null };
}

test('createVoiceZoneShellController tracks public, spotlight, and private zones synchronously without meeting runtime', () => {
  setLocale('en');
  const consejo = spots.find((s) => s.id === 'meeting-consejo');
  const fiesta = spots.find((s) => s.id === 'fiesta-concert');
  assert.ok(consejo && fiesta);

  const badgeEl = createFakeEl('private-zone-badge');
  const labelEl = createFakeEl('private-zone-label');
  const spotlightBadgeEl = createFakeEl('spotlight-zone-badge');
  const spotlightLabelEl = createFakeEl('spotlight-zone-label');
  const voiceRangeHintEl = createFakeEl('voice-range-hint');

  const announcements = [];
  const resetKeys = [];
  const zoneChanges = [];
  const spotlightChanges = [];
  let lazyLoads = 0;

  const shell = createVoiceZoneShellController({
    badgeEl,
    labelEl,
    spotlightBadgeEl,
    spotlightLabelEl,
    voiceRangeHintEl,
    announcer: {
      announcePolite(text, opts) {
        announcements.push({ text, opts });
      },
      resetKey(key) {
        resetKeys.push(key);
      },
    },
    t,
    localizeSpot,
    onZoneChange(nextZone, prevZone) {
      zoneChanges.push({ next: nextZone?.id ?? null, prev: prevZone?.id ?? null });
      if (nextZone) lazyLoads += 1;
    },
    onSpotlightZoneChange(nextZone, prevZone) {
      spotlightChanges.push({ next: nextZone?.id ?? null, prev: prevZone?.id ?? null });
    },
  });

  // Public area: badges hidden, range hint shows default metres, zero lazy loads
  shell.sync({ x: 0, north: 0, floor: 0 });
  assert.equal(shell.getActiveZone(), null);
  assert.equal(shell.getActiveSpotlightZone(), null);
  assert.equal(badgeEl.hidden, true);
  assert.equal(spotlightBadgeEl.hidden, true);
  assert.equal(
    voiceRangeHintEl.textContent,
    t('voice.rangeHint', { full: FULL_VOLUME_METRES, silent: SILENT_METRES }),
  );
  assert.equal(lazyLoads, 0);

  // Spotlight zone: spotlight badge shown, still zero private meeting lazy loads
  shell.sync({ x: fiesta.x, north: fiesta.north, floor: fiesta.floor });
  assert.equal(shell.getActiveZone(), null);
  assert.equal(shell.getActiveSpotlightZone()?.id, fiesta.id);
  assert.equal(badgeEl.hidden, true);
  assert.equal(spotlightBadgeEl.hidden, false);
  assert.equal(lazyLoads, 0);
  assert.equal(spotlightChanges.length, 1);

  // Private meeting zone: private badge shown synchronously and triggers lazy load once
  shell.sync({ x: consejo.x, north: consejo.north, floor: consejo.floor });
  assert.equal(shell.getActiveZone()?.id, consejo.id);
  assert.equal(shell.getActiveSpotlightZone(), null);
  assert.equal(badgeEl.hidden, false);
  assert.equal(badgeEl.dataset.zoneId, consejo.id);
  assert.equal(spotlightBadgeEl.hidden, true);
  assert.equal(lazyLoads, 1);
  assert.equal(zoneChanges.length, 1);
  assert.ok(announcements.some((a) => a.opts?.dedupeKey === 'private-zone'));

  // Reset clears both zones and resets announcer keys
  shell.reset();
  assert.equal(shell.getActiveZone(), null);
  assert.equal(shell.getActiveSpotlightZone(), null);
  assert.equal(badgeEl.hidden, true);
  assert.ok(resetKeys.includes('private-zone'));
  assert.ok(resetKeys.includes('spotlight-zone'));
});

test('createMeetingPacketBuffer replaces welcome snapshots, caps per-spot queue, tracks buffered presenter lock, and clears on reset', () => {
  const buffer = createMeetingPacketBuffer({ maxPacketsPerSpot: 3 });

  buffer.setWelcomeSnapshot(
    {
      meetingPresenters: {
        'meeting-consejo': { presenterId: 'p1', presenterName: 'Alice' },
      },
      meetingPolls: {},
      meetingTimers: {},
      serverNow: 1000,
    },
    1000,
  );
  assert.equal(buffer.hasPending(), true);
  assert.equal(buffer.getBufferedPresenterId('meeting-consejo'), 'p1');
  assert.equal(buffer.getBufferedPresenterId('meeting-mirador'), null);

  // Enqueue 4 packets for meeting-consejo (cap = 3) and 1 for meeting-mirador
  buffer.enqueue(
    { type: 'meeting_slide', spotId: 'meeting-consejo', slideIndex: 0 },
    { receivedAt: 1010, allowFeedback: false },
  );
  buffer.enqueue(
    { type: 'meeting_slide', spotId: 'meeting-consejo', slideIndex: 1 },
    { receivedAt: 1020, allowFeedback: true },
  );
  buffer.enqueue(
    { type: 'meeting_slide', spotId: 'meeting-mirador', slideIndex: 2 },
    { receivedAt: 1025, allowFeedback: false },
  );
  buffer.enqueue(
    {
      type: 'meeting_presenter',
      spotId: 'meeting-consejo',
      presenterId: 'p2',
      presenterName: 'Bob',
    },
    { receivedAt: 1030, allowFeedback: true },
  );
  buffer.enqueue(
    { type: 'meeting_slide', spotId: 'meeting-consejo', slideIndex: 3 },
    { receivedAt: 1040, allowFeedback: true },
  );

  // Oldest meeting-consejo packet (slideIndex: 0) was evicted; mirador packet preserved
  assert.equal(buffer.size(), 4);
  assert.equal(buffer.getBufferedPresenterId('meeting-consejo'), 'p2');

  const drained = buffer.drain();
  assert.equal(buffer.hasPending(), false);
  assert.equal(buffer.size(), 0);
  assert.equal(drained.welcomeSnapshot.serverNow, 1000);
  assert.deepEqual(
    drained.packets.map(
      (e) => `${e.spotId}:${e.packet.type}:${e.packet.slideIndex ?? e.packet.presenterId}`,
    ),
    [
      'meeting-consejo:meeting_slide:1',
      'meeting-mirador:meeting_slide:2',
      'meeting-consejo:meeting_presenter:p2',
      'meeting-consejo:meeting_slide:3',
    ],
  );

  // New welcome snapshot supersedes prior queued packets on reconnect/resync
  buffer.enqueue({ type: 'meeting_slide', spotId: 'meeting-consejo', slideIndex: 1 });
  buffer.setWelcomeSnapshot({ meetingPresenters: {}, meetingPolls: {}, meetingTimers: {} }, 2000);
  assert.equal(buffer.size(), 0);
  assert.equal(buffer.getBufferedPresenterId('meeting-consejo'), null);

  // Clear discards everything on room reset
  buffer.clear();
  assert.equal(buffer.hasPending(), false);
});

test('createPrivateMeetingRuntime replays buffered welcome snapshot and live packets in order without spurious toasts for distant packets', () => {
  setLocale('en');
  const consejo = spots.find((s) => s.id === 'meeting-consejo');
  assert.ok(consejo);

  const dom = createFakeMeetingDom();
  const self = {
    id: 'self-1',
    name: 'Elena',
    x: consejo.x,
    north: consejo.north,
    floor: consejo.floor,
  };
  const activeZone = consejo;
  let currentSlide = {
    spotId: consejo.id,
    index: 0,
    total: 4,
    title: 'Opening Slide',
    subtitle: 'Agenda',
    bullets: ['Item 1'],
    footer: '1 / 4',
  };
  const toasts = [];
  const bells = [];
  const announcements = [];
  const now = 10_000;

  const world = {
    getMeetingSlide: (spotId) => (spotId === consejo.id ? currentSlide : null),
    setMeetingSlide: (spotId, slideIndex) => {
      if (spotId !== consejo.id) return null;
      currentSlide = {
        spotId,
        index: slideIndex,
        total: 4,
        title: `Slide ${slideIndex + 1}`,
        subtitle: '',
        bullets: [],
        footer: `${slideIndex + 1} / 4`,
      };
      return currentSlide;
    },
    celebrate() {},
  };

  const buffer = createMeetingPacketBuffer();
  buffer.setWelcomeSnapshot(
    {
      meetingPresenters: {
        [consejo.id]: { presenterId: 'peer-1', presenterName: 'Mateo' },
      },
      meetingPolls: {},
      meetingTimers: {
        [consejo.id]: {
          status: 'running',
          durationMs: 120_000,
          remainingMs: 120_000,
          endsAt: 130_000,
        },
      },
      serverNow: 10_000,
    },
    10_000,
  );

  // Packet 1 arrived while visitor was far away (allowFeedback: false) -> state updates, NO toast/bell
  buffer.enqueue(
    {
      type: 'meeting_slide',
      spotId: consejo.id,
      slideIndex: 1,
      presenterId: 'peer-1',
      presenterName: 'Mateo',
    },
    { receivedAt: 10_100, allowFeedback: false },
  );

  // Packet 2 arrived while visitor was inside the meeting room (allowFeedback: true) -> toast + announcement
  buffer.enqueue(
    {
      type: 'meeting_poll',
      spotId: consejo.id,
      action: 'create',
      actorId: 'peer-1',
      actorName: 'Mateo',
      poll: {
        id: 'poll-1',
        question: 'Coffee break?',
        options: [
          { id: 'opt-0', label: 'Yes', votes: 1 },
          { id: 'opt-1', label: 'No', votes: 0 },
        ],
        totalVotes: 1,
        votesByPlayer: { 'peer-1': 0 },
        status: 'open',
        createdById: 'peer-1',
        createdByName: 'Mateo',
      },
    },
    { receivedAt: 10_200, allowFeedback: true },
  );

  const runtime = createPrivateMeetingRuntime({
    mountSlideReader: () => dom.getElementById('meeting-slide-reader'),
    getElementById: dom.getElementById,
    getActiveZone: () => activeZone,
    getSelf: () => self,
    getOthers: () => new Map(),
    getBlockedPeers: () => new Set(),
    getQuietMode: () => false,
    getIsRoomHost: () => false,
    getWorld: () => world,
    playBell: () => bells.push(true),
    showToast: (title, detail) => toasts.push({ title, detail }),
    announcer: {
      announcePolite: (text, opts) => announcements.push({ text, opts }),
      resetKey() {},
    },
    spots,
    t,
    localizeSpot,
    nowFn: () => now,
    setIntervalFn: () => 1,
    clearIntervalFn: () => {},
  });

  runtime.setActiveZone(activeZone);
  runtime.replayBufferedState(buffer.drain());

  // Slide updated to Slide 2, presenter locked by Mateo, poll open & rendered, timer running
  assert.equal(dom.getElementById('meeting-slide-reader').hidden, false);
  assert.equal(dom.getElementById('meeting-slide-title').textContent, 'Slide 2');
  assert.equal(dom.getElementById('meeting-slide-presenter-badge').hidden, false);
  assert.equal(dom.getElementById('meeting-poll-question').textContent, 'Coffee break?');
  assert.equal(dom.getElementById('meeting-poll-body').hidden, false);
  assert.equal(dom.getElementById('meeting-timer-display').textContent, '02:00');
  assert.equal(runtime.isSlideLockedByOther(consejo.id), true);

  // Only Packet 2 (allowFeedback: true) produced a toast; Packet 1 (allowFeedback: false) was silent
  assert.equal(bells.length, 0);
  assert.equal(toasts.length, 1);
  assert.match(toasts[0].detail, /Coffee break\?/);

  runtime.reset();
  assert.equal(runtime.isSlideLockedByOther(consejo.id), false);
  assert.equal(dom.getElementById('meeting-slide-reader').hidden, true);
});

test('src/hud-session.js and production dist/assets/hud-session-*.js exclude shared/meeting.js and meeting runtime code', () => {
  const hudSessionSrc = readFileSync(new URL('src/hud-session.js', root), 'utf8');
  const voiceZoneShellSrc = readFileSync(new URL('src/voice-zone-shell.js', root), 'utf8');
  const meetingRuntimeSrc = readFileSync(new URL('src/hud-meeting-runtime.js', root), 'utf8');

  assert.doesNotMatch(
    hudSessionSrc,
    /from '\.\.\/shared\/meeting\.js'/,
    'src/hud-session.js must not statically import shared/meeting.js',
  );
  assert.doesNotMatch(
    hudSessionSrc,
    /from '\.\/hud-meeting-runtime\.js'/,
    'src/hud-session.js must not statically import or re-export hud-meeting-runtime.js',
  );
  assert.doesNotMatch(
    hudSessionSrc,
    /createPrivateZoneHudController/,
    'src/hud-session.js must not bundle createPrivateZoneHudController',
  );
  assert.doesNotMatch(
    voiceZoneShellSrc,
    /from '\.\.\/shared\/meeting\.js'|from '\.\/hud-meeting-runtime\.js'/,
    'src/voice-zone-shell.js must stay free of meeting dependencies',
  );
  assert.doesNotMatch(
    meetingRuntimeSrc,
    /from '\.\/hud-session\.js'/,
    'src/hud-meeting-runtime.js must not import src/hud-session.js',
  );
  assert.match(
    meetingRuntimeSrc,
    /from '\.\/voice-zone-shell\.js'/,
    'src/hud-meeting-runtime.js must reuse src/voice-zone-shell.js',
  );
  assert.doesNotMatch(
    meetingRuntimeSrc,
    /voice\.privateZoneBadge|voice\.rangeHintPrivate|resolvePrivateVoiceZone/,
    'src/hud-meeting-runtime.js must delegate voice-zone badge and sync logic to src/voice-zone-shell.js',
  );

  const distAssetsDir = path.join(rootDir, 'dist', 'assets');
  if (!existsSync(distAssetsDir)) {
    if (process.env.CI) {
      assert.fail('expected dist/assets to exist in CI (run `npm run build` before `npm test`)');
    }
    return;
  }

  const assetFiles = readdirSync(distAssetsDir);
  const hudSessionChunk = assetFiles.find((name) => /^hud-session-.*\.js$/.test(name));
  const meetingReaderChunk = assetFiles.find((name) => /^hud-meeting-reader-.*\.js$/.test(name));
  assert.ok(hudSessionChunk, 'expected dist/assets/hud-session-*.js');
  assert.ok(meetingReaderChunk, 'expected dist/assets/hud-meeting-reader-*.js');

  const hudSessionBundle = readFileSync(path.join(distAssetsDir, hudSessionChunk), 'utf8');
  const meetingReaderBundle = readFileSync(path.join(distAssetsDir, meetingReaderChunk), 'utf8');

  const forbiddenInEagerHud = [
    'question_required',
    'options_count',
    'meeting.pollCreatedToast',
    'meeting.timerStartedToast',
    'meeting.presenterClaimedAnnounce',
    'meeting.slideSyncedAnnounce',
    'meeting.timerFinishedAnnounce',
  ];
  for (const marker of forbiddenInEagerHud) {
    assert.equal(
      hudSessionBundle.includes(marker),
      false,
      `Eager ${hudSessionChunk} must not contain private meeting runtime marker "${marker}"`,
    );
    assert.equal(
      meetingReaderBundle.includes(marker),
      true,
      `Lazy ${meetingReaderChunk} should contain private meeting runtime marker "${marker}"`,
    );
  }
});
