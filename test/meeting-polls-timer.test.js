import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import {
  clampMeetingTimerDurationMs,
  computeMeetingTimerRemainingMs,
  createIdleMeetingTimer,
  formatMeetingPollMarkdown,
  formatMeetingTimerClock,
  MEETING_POLL_OPTION_MAX_LENGTH,
  MEETING_POLL_QUESTION_MAX_LENGTH,
  MEETING_TIMER_DEFAULT_DURATION_MS,
  MEETING_TIMER_MAX_DURATION_MS,
  MEETING_TIMER_MIN_DURATION_MS,
  validatePollDraft,
} from '../shared/meeting.js';
import { spots } from '../shared/navigation.js';
import { MEETING_SLIDE_READER_HTML } from '../src/hud-meeting-reader.js';
import {
  applyMeetingPollPacket,
  applyMeetingTimerPacket,
  createPrivateMeetingRuntime,
  createPrivateZoneHudController,
  dispatchMeetingActionPacket,
  MEETING_POLL_ANNOUNCE_KEY,
  MEETING_TIMER_ANNOUNCE_KEY,
} from '../src/hud-meeting-runtime.js';
import { shouldIgnoreWorldWheelTarget } from '../src/hud-session.js';
import { localizeSpot, setLocale, t } from '../src/i18n.js';
import { joinRoomClient, startRoomServer } from './helpers/room-ws-harness.js';

async function teleportToSpot(client, spotId) {
  client.send({ type: 'teleport', targetType: 'spot', spotId });
  return client.nextPacket('teleport');
}

function createFakeElement(tag = 'div') {
  const attrs = new Map();
  const listeners = new Map();
  const children = [];
  const el = {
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
    click() {
      if (el.disabled) return;
      for (const fn of listeners.get('click') ?? []) fn();
    },
  };
  return el;
}

test('shared/meeting helpers validate poll drafts, clamp timer bounds, and format clocks', () => {
  assert.equal(validatePollDraft({ question: '   ', options: ['A', 'B'] }).ok, false);
  assert.equal(validatePollDraft({ question: 'Best cafe?', options: ['Only one'] }).ok, false);
  assert.equal(
    validatePollDraft({ question: 'Best cafe?', options: ['A', 'B', 'C', 'D', 'E'] }).ok,
    false,
  );

  const longQuestion = 'Q'.repeat(MEETING_POLL_QUESTION_MAX_LENGTH + 30);
  const longOption = 'O'.repeat(MEETING_POLL_OPTION_MAX_LENGTH + 20);
  const valid = validatePollDraft({
    question: `  ${longQuestion}  `,
    options: [` ${longOption} `, 'Plaza Bench', '   '],
  });
  assert.equal(valid.ok, true);
  assert.equal(valid.question.length, MEETING_POLL_QUESTION_MAX_LENGTH);
  assert.equal(valid.options.length, 2);
  assert.equal(valid.options[0].length, MEETING_POLL_OPTION_MAX_LENGTH);
  assert.equal(valid.options[1], 'Plaza Bench');

  assert.equal(clampMeetingTimerDurationMs('bad'), null);
  assert.equal(clampMeetingTimerDurationMs(Number.NaN), null);
  assert.equal(clampMeetingTimerDurationMs(2_000), MEETING_TIMER_MIN_DURATION_MS);
  assert.equal(clampMeetingTimerDurationMs(9_999_999), MEETING_TIMER_MAX_DURATION_MS);
  assert.equal(clampMeetingTimerDurationMs(180_000), 180_000);

  const idle = createIdleMeetingTimer();
  assert.equal(idle.status, 'idle');
  assert.equal(idle.durationMs, MEETING_TIMER_DEFAULT_DURATION_MS);
  assert.equal(computeMeetingTimerRemainingMs(idle, 1000), MEETING_TIMER_DEFAULT_DURATION_MS);

  assert.equal(
    computeMeetingTimerRemainingMs({ status: 'running', endsAt: 5000, remainingMs: 4000 }, 3500),
    1500,
  );
  assert.equal(
    computeMeetingTimerRemainingMs({ status: 'running', endsAt: 5000, remainingMs: 4000 }, 6000),
    0,
  );
  assert.equal(formatMeetingTimerClock(0), '00:00');
  assert.equal(formatMeetingTimerClock(100), '00:01');
  assert.equal(formatMeetingTimerClock(65_000), '01:05');
  assert.equal(formatMeetingTimerClock(3_600_000), '60:00');
});

test('meeting_poll syncs create, vote, vote change, close, replace-closed, clear, proximity, zone isolation, and welcome hydration', async (testCtx) => {
  const { origin } = await startRoomServer(testCtx, { teleportIntervalMs: 0 });
  const a = await joinRoomClient(testCtx, origin, 'Alma');
  const b = await joinRoomClient(testCtx, origin, 'Beto');

  assert.deepEqual(a.welcome.meetingPolls, {
    'meeting-consejo': null,
    'meeting-mirador': null,
  });

  // Outside any meeting zone, poll creation is rejected silently.
  a.send({
    type: 'meeting_poll',
    action: 'create',
    spotId: 'meeting-consejo',
    question: 'Should fail outside zone',
    options: ['Yes', 'No'],
  });
  await delay(60);
  assert.equal(b.inbox.filter((m) => m.type === 'meeting_poll').length, 0);

  // Move both Alma and Beto into Casa del Consejo.
  await teleportToSpot(a, 'meeting-consejo');
  await teleportToSpot(b, 'meeting-consejo');

  // Invalid poll (only 1 option) is rejected.
  a.send({
    type: 'meeting_poll',
    action: 'create',
    spotId: 'meeting-consejo',
    question: 'Best cafe?',
    options: ['Cafe Marigold'],
  });
  await delay(60);
  assert.equal(b.inbox.filter((m) => m.type === 'meeting_poll').length, 0);

  // Alma creates a valid poll in Casa del Consejo.
  a.send({
    type: 'meeting_poll',
    action: 'create',
    spotId: 'meeting-consejo',
    question: 'Best cafe & bench spot?',
    options: ['Cafe Marigold', 'Plaza Bench', 'Overlook Terrace'],
  });
  const createdA = await a.nextPacket('meeting_poll');
  const createdB = await b.nextPacket('meeting_poll');
  assert.equal(createdA.action, 'create');
  assert.equal(createdA.spotId, 'meeting-consejo');
  assert.equal(createdA.poll.status, 'open');
  assert.equal(createdA.poll.totalVotes, 0);
  assert.deepEqual(createdB.poll, createdA.poll);

  // Replacing an open poll is rejected until closed or cleared.
  b.send({
    type: 'meeting_poll',
    action: 'create',
    spotId: 'meeting-consejo',
    question: 'Hijack poll?',
    options: ['A', 'B'],
  });
  await delay(60);
  assert.equal(a.inbox.filter((m) => m.type === 'meeting_poll').length, 0);

  // Alma votes option 0, Beto votes option 1, then Alma changes vote to option 1 (no double count).
  a.send({
    type: 'meeting_poll',
    action: 'vote',
    spotId: 'meeting-consejo',
    optionIndex: 0,
    pollId: createdA.poll.id,
  });
  const vote1A = await a.nextPacket('meeting_poll');
  await b.nextPacket('meeting_poll');
  assert.equal(vote1A.poll.totalVotes, 1);
  assert.equal(vote1A.poll.options[0].votes, 1);
  assert.equal(vote1A.poll.votesByPlayer[a.welcome.self.id], 0);

  b.send({
    type: 'meeting_poll',
    action: 'vote',
    spotId: 'meeting-consejo',
    optionIndex: 1,
  });
  await a.nextPacket('meeting_poll');
  const vote2B = await b.nextPacket('meeting_poll');
  assert.equal(vote2B.poll.totalVotes, 2);
  assert.equal(vote2B.poll.options[0].votes, 1);
  assert.equal(vote2B.poll.options[1].votes, 1);

  a.send({
    type: 'meeting_poll',
    action: 'vote',
    spotId: 'meeting-consejo',
    optionIndex: 1,
  });
  const vote3A = await a.nextPacket('meeting_poll');
  await b.nextPacket('meeting_poll');
  assert.equal(vote3A.poll.totalVotes, 2);
  assert.equal(vote3A.poll.options[0].votes, 0);
  assert.equal(vote3A.poll.options[1].votes, 2);
  assert.equal(vote3A.poll.votesByPlayer[a.welcome.self.id], 1);

  // Third client joining receives active poll in welcome, while Sala Mirador stays null.
  const c = await joinRoomClient(testCtx, origin, 'Clara');
  assert.equal(c.welcome.meetingPolls['meeting-consejo']?.question, 'Best cafe & bench spot?');
  assert.equal(c.welcome.meetingPolls['meeting-consejo']?.totalVotes, 2);
  assert.equal(c.welcome.meetingPolls['meeting-mirador'], null);

  // Closing poll locks further votes while keeping final tallies visible.
  a.send({ type: 'meeting_poll', action: 'close', spotId: 'meeting-consejo' });
  const closedA = await a.nextPacket('meeting_poll');
  await b.nextPacket('meeting_poll');
  await c.nextPacket('meeting_poll');
  assert.equal(closedA.poll.status, 'closed');
  assert.equal(closedA.poll.totalVotes, 2);

  b.send({ type: 'meeting_poll', action: 'vote', spotId: 'meeting-consejo', optionIndex: 2 });
  await delay(60);
  assert.equal(a.inbox.filter((m) => m.type === 'meeting_poll').length, 0);

  // Creating a new poll replaces the closed poll.
  b.send({
    type: 'meeting_poll',
    action: 'create',
    spotId: 'meeting-consejo',
    question: 'Next topic?',
    options: ['Trolley', 'Lanterns'],
  });
  const replaced = await a.nextPacket('meeting_poll');
  await b.nextPacket('meeting_poll');
  await c.nextPacket('meeting_poll');
  assert.equal(replaced.poll.status, 'open');
  assert.equal(replaced.poll.question, 'Next topic?');
  assert.equal(replaced.poll.totalVotes, 0);

  // Clearing removes the poll (after waiting for token refill).
  await delay(420);
  a.send({ type: 'meeting_poll', action: 'clear', spotId: 'meeting-consejo' });
  const cleared = await b.nextPacket('meeting_poll');
  assert.equal(cleared.action, 'clear');
  assert.equal(cleared.poll, null);
});

test('meeting_timer syncs start, pause, resume, reset, bounds, zone isolation, rate limits, and welcome/reconnect hydration', async (testCtx) => {
  const { origin } = await startRoomServer(testCtx, { teleportIntervalMs: 0 });
  const a = await joinRoomClient(testCtx, origin, 'Alma');
  const b = await joinRoomClient(testCtx, origin, 'Beto');

  assert.equal(a.welcome.meetingTimers['meeting-consejo'].status, 'idle');
  assert.equal(a.welcome.meetingTimers['meeting-mirador'].status, 'idle');
  assert.ok(Number.isFinite(a.welcome.serverNow));

  await teleportToSpot(a, 'meeting-consejo');
  await teleportToSpot(b, 'meeting-consejo');

  // Clamps sub-minimum duration to 10s.
  a.send({
    type: 'meeting_timer',
    action: 'start',
    spotId: 'meeting-consejo',
    durationMs: 2_000,
  });
  const startedA = await a.nextPacket('meeting_timer');
  const startedB = await b.nextPacket('meeting_timer');
  assert.equal(startedA.action, 'start');
  assert.equal(startedA.timer.status, 'running');
  assert.equal(startedA.timer.durationMs, MEETING_TIMER_MIN_DURATION_MS);
  assert.ok(startedA.timer.endsAt > startedA.serverNow);
  assert.equal(startedB.timer.endsAt, startedA.timer.endsAt);

  // Late joiner and reconnecting client receive the running timer in welcome, while Mirador stays idle.
  const late = await joinRoomClient(testCtx, origin, 'Diego');
  assert.equal(late.welcome.meetingTimers['meeting-consejo'].status, 'running');
  assert.equal(late.welcome.meetingTimers['meeting-consejo'].endsAt, startedA.timer.endsAt);
  assert.equal(late.welcome.meetingTimers['meeting-mirador'].status, 'idle');

  const bResumeToken = b.welcome.resumeToken;
  b.ws.close();
  await once(b.ws, 'close');
  const reconnectedB = await joinRoomClient(testCtx, origin, 'Beto', { resumeToken: bResumeToken });
  assert.equal(reconnectedB.welcome.resumed, true);
  assert.equal(reconnectedB.welcome.meetingTimers['meeting-consejo'].status, 'running');

  await delay(80);
  // Pause freezes remainingMs cleanly.
  a.send({ type: 'meeting_timer', action: 'pause', spotId: 'meeting-consejo' });
  const paused = await reconnectedB.nextPacket('meeting_timer');
  assert.equal(paused.action, 'pause');
  assert.equal(paused.timer.status, 'paused');
  assert.equal(paused.timer.endsAt, null);
  assert.ok(
    paused.timer.remainingMs > 0 && paused.timer.remainingMs < MEETING_TIMER_MIN_DURATION_MS,
  );

  // Resume without durationMs keeps paused remainingMs.
  a.send({ type: 'meeting_timer', action: 'start', spotId: 'meeting-consejo' });
  const resumed = await reconnectedB.nextPacket('meeting_timer');
  assert.equal(resumed.action, 'start');
  assert.equal(resumed.timer.status, 'running');
  assert.ok(resumed.timer.remainingMs <= paused.timer.remainingMs);

  // Reset returns to idle.
  a.send({ type: 'meeting_timer', action: 'reset', spotId: 'meeting-consejo' });
  const reset = await reconnectedB.nextPacket('meeting_timer');
  assert.equal(reset.action, 'reset');
  assert.equal(reset.timer.status, 'idle');
  assert.equal(reset.timer.endsAt, null);
  assert.equal(reset.timer.remainingMs, MEETING_TIMER_MIN_DURATION_MS);
});

test('applyMeetingPollPacket and applyMeetingTimerPacket follow quietMode and blockedPeers guardrails', () => {
  setLocale('en');
  const consejo = spots.find((s) => s.id === 'meeting-consejo');
  assert.ok(consejo);

  const pollPacket = {
    type: 'meeting_poll',
    action: 'create',
    spotId: 'meeting-consejo',
    actorId: 'peer-1',
    actorName: 'Mateo',
    poll: {
      id: 'poll-1',
      question: 'Pick a cafe',
      options: [
        { id: 'opt-0', label: 'A', votes: 0 },
        { id: 'opt-1', label: 'B', votes: 0 },
      ],
      totalVotes: 0,
      votesByPlayer: {},
      status: 'open',
      createdById: 'peer-1',
      createdByName: 'Mateo',
    },
  };

  // Nearby non-quiet visitor gets toast + polite announcement.
  const pollsMap = new Map();
  const toasts = [];
  const announces = [];
  assert.equal(
    applyMeetingPollPacket(pollPacket, {
      spots: [consejo],
      self: {
        id: 'self-1',
        name: 'Elena',
        x: consejo.x,
        north: consejo.north,
        floor: consejo.floor,
      },
      quietMode: false,
      meetingPolls: pollsMap,
      showToast: (title, detail, opts) => toasts.push({ title, detail, opts }),
      announcer: { announcePolite: (msg, opts) => announces.push({ msg, opts }) },
      t,
    }),
    true,
  );
  assert.equal(pollsMap.get('meeting-consejo')?.question, 'Pick a cafe');
  assert.equal(toasts.length, 1);
  assert.equal(announces.length, 1);
  assert.equal(announces[0].opts.dedupeKey, MEETING_POLL_ANNOUNCE_KEY);

  // Blocked peer suppresses toast and announcement while still syncing poll state.
  const blockedToasts = [];
  const blockedAnnounces = [];
  applyMeetingPollPacket(pollPacket, {
    spots: [consejo],
    self: { id: 'self-1', name: 'Elena', x: consejo.x, north: consejo.north, floor: consejo.floor },
    blockedPeers: new Set(['peer-1']),
    quietMode: false,
    meetingPolls: new Map(),
    showToast: (...args) => blockedToasts.push(args),
    announcer: { announcePolite: (...args) => blockedAnnounces.push(args) },
    t,
  });
  assert.equal(blockedToasts.length, 0);
  assert.equal(blockedAnnounces.length, 0);

  // Timer packet under quietMode suppresses remote toast/announcement while updating map.
  const timersMap = new Map();
  const quietTimerToasts = [];
  assert.equal(
    applyMeetingTimerPacket(
      {
        type: 'meeting_timer',
        action: 'start',
        spotId: 'meeting-consejo',
        actorId: 'peer-1',
        actorName: 'Mateo',
        serverNow: 10_000,
        timer: {
          status: 'running',
          durationMs: 60_000,
          remainingMs: 60_000,
          endsAt: 70_000,
          updatedById: 'peer-1',
          updatedByName: 'Mateo',
        },
      },
      {
        spots: [consejo],
        self: {
          id: 'self-1',
          name: 'Elena',
          x: consejo.x,
          north: consejo.north,
          floor: consejo.floor,
        },
        quietMode: true,
        meetingTimers: timersMap,
        showToast: (...args) => quietTimerToasts.push(args),
        nowFn: () => 20_000,
        t,
      },
    ),
    true,
  );
  assert.equal(timersMap.get('meeting-consejo')?.status, 'running');
  // Clock-skew adjustment: localNow (20_000) + (endsAt 70_000 - serverNow 10_000) = 80_000
  assert.equal(timersMap.get('meeting-consejo')?.endsAt, 80_000);
  assert.equal(quietTimerToasts.length, 0);
});

test('createPrivateZoneHudController renders polls, ticks countdown locally, chimes once at zero, and localizes EN/KO', () => {
  setLocale('en');
  const consejo = spots.find((s) => s.id === 'meeting-consejo');
  const mirador = spots.find((s) => s.id === 'meeting-mirador');
  assert.ok(consejo && mirador);

  const fakeDoc = {
    createElement(tag) {
      const node = createFakeElement(tag);
      node.ownerDocument = fakeDoc;
      return node;
    },
  };

  const slideReaderEl = createFakeElement('div');
  const timerToggleEl = createFakeElement('button');
  const timerBodyEl = createFakeElement('div');
  const timerDisplayEl = createFakeElement('span');
  const timerStatusEl = createFakeElement('span');
  const timerStartEl = createFakeElement('button');
  const timerPauseEl = createFakeElement('button');
  const timerResetEl = createFakeElement('button');
  const pollToggleEl = createFakeElement('button');
  const pollBodyEl = createFakeElement('div');
  const pollSummaryEl = createFakeElement('span');
  const pollActiveEl = createFakeElement('div');
  const pollQuestionEl = createFakeElement('h3');
  const pollStatusBadgeEl = createFakeElement('span');
  const pollMetaEl = createFakeElement('p');
  const pollOptionsEl = createFakeElement('div');
  pollOptionsEl.ownerDocument = fakeDoc;
  const pollCloseEl = createFakeElement('button');
  const pollClearEl = createFakeElement('button');
  const pollNewEl = createFakeElement('button');
  const pollFormEl = createFakeElement('form');

  const polls = new Map();
  const timers = new Map();
  let now = 1_000;
  let tickCallback = null;
  let clearedIntervals = 0;
  const votes = [];
  const completedTimers = [];
  const resetKeys = [];

  polls.set('meeting-consejo', {
    id: 'poll-1',
    question: 'Which cafe spot?',
    options: [
      { id: 'opt-0', label: 'Cafe Marigold', votes: 1 },
      { id: 'opt-1', label: 'Plaza Bench', votes: 0 },
    ],
    totalVotes: 1,
    votesByPlayer: { 'self-1': 0 },
    status: 'open',
    createdById: 'self-1',
    createdByName: 'Alma',
  });
  timers.set('meeting-consejo', {
    status: 'running',
    durationMs: 10_000,
    remainingMs: 2_000,
    endsAt: 3_000,
    updatedById: 'self-1',
    updatedByName: 'Alma',
  });

  const controller = createPrivateZoneHudController({
    slideReaderEl,
    timerToggleEl,
    timerBodyEl,
    timerDisplayEl,
    timerStatusEl,
    timerStartEl,
    timerPauseEl,
    timerResetEl,
    pollToggleEl,
    pollBodyEl,
    pollSummaryEl,
    pollActiveEl,
    pollQuestionEl,
    pollStatusBadgeEl,
    pollMetaEl,
    pollOptionsEl,
    pollCloseEl,
    pollClearEl,
    pollNewEl,
    pollFormEl,
    getSlide: (spotId) => ({
      spotId,
      index: 0,
      total: 4,
      title: 'Slide 1',
      bullets: [],
      footer: '1/4',
    }),
    getPoll: (spotId) => polls.get(spotId) ?? null,
    getTimer: (spotId) => timers.get(spotId) ?? createIdleMeetingTimer(),
    getSelfId: () => 'self-1',
    onVoteOption: (spotId, optionIndex, pollId) => votes.push({ spotId, optionIndex, pollId }),
    onTimerComplete: (zone, timer) => completedTimers.push({ zoneId: zone.id, timer }),
    nowFn: () => now,
    setIntervalFn: (fn) => {
      tickCallback = fn;
      return 42;
    },
    clearIntervalFn: () => {
      clearedIntervals += 1;
      tickCallback = null;
    },
    announcer: {
      announcePolite() {},
      resetKey(key) {
        resetKeys.push(key);
      },
    },
    t,
    localizeSpot,
    getZones: () => spots,
  });

  // Entering Casa del Consejo auto-expands the open poll and starts local countdown tick.
  controller.sync({ x: consejo.x, north: consejo.north, floor: consejo.floor });
  assert.equal(pollToggleEl.getAttribute('aria-selected'), 'true');
  assert.equal(pollActiveEl.hidden, false);
  assert.equal(pollFormEl.hidden, true);
  assert.equal(pollQuestionEl.textContent, 'Which cafe spot?');
  assert.equal(pollOptionsEl.children.length, 2);
  assert.equal(pollOptionsEl.children[0].getAttribute('aria-pressed'), 'true');
  assert.equal(pollOptionsEl.children[1].getAttribute('aria-pressed'), 'false');

  // Clicking second option invokes onVoteOption.
  pollOptionsEl.children[1].click();
  assert.deepEqual(votes, [{ spotId: 'meeting-consejo', optionIndex: 1, pollId: 'poll-1' }]);

  // Countdown displays 00:02 and ticks down to 00:00, firing onTimerComplete once.
  assert.equal(timerDisplayEl.textContent, '00:02');
  assert.equal(timerStatusEl.textContent, 'Running');
  assert.ok(tickCallback, 'Expected local countdown interval to start');

  now = 2_000;
  tickCallback();
  assert.equal(timerDisplayEl.textContent, '00:01');
  assert.equal(completedTimers.length, 0);

  now = 3_000;
  tickCallback();
  assert.equal(timerDisplayEl.textContent, '00:00');
  assert.equal(timerStatusEl.textContent, "Time's up");
  assert.equal(completedTimers.length, 1);
  assert.equal(completedTimers[0].zoneId, 'meeting-consejo');
  assert.equal(tickCallback, null, 'Interval must stop once timer finishes');

  // Locale refresh updates status labels to Korean.
  setLocale('ko');
  controller.refreshLocale();
  assert.equal(timerStatusEl.textContent, '시간 종료');
  assert.equal(pollStatusBadgeEl.textContent, '진행 중');

  // Switching to Sala Mirador shows empty poll form and idle 05:00 timer.
  controller.sync({ x: mirador.x, north: mirador.north, floor: mirador.floor });
  assert.equal(pollActiveEl.hidden, true);
  assert.equal(pollFormEl.hidden, false);
  assert.equal(timerDisplayEl.textContent, '05:00');
  assert.equal(timerStatusEl.textContent, '대기');

  // Resetting clears keys and cleans up intervals.
  controller.reset();
  assert.ok(clearedIntervals > 0);
  assert.ok(resetKeys.includes(MEETING_POLL_ANNOUNCE_KEY));
  assert.ok(resetKeys.includes(MEETING_TIMER_ANNOUNCE_KEY));
  setLocale('en');
});

test('meeting_poll prunes departed voters on open polls, bounds votes to room capacity, and omits departed UUIDs in welcome', async (testCtx) => {
  const { origin } = await startRoomServer(testCtx, {
    teleportIntervalMs: 0,
    joinRateIntervalMs: 0,
    maxPlayersPerIp: 32,
  });

  const host = await joinRoomClient(testCtx, origin, 'Host');
  await teleportToSpot(host, 'meeting-consejo');

  host.send({
    type: 'meeting_poll',
    action: 'create',
    spotId: 'meeting-consejo',
    question: 'Evening activity?',
    options: ['Lantern Walk', 'Trolley Tour'],
  });
  const created = await host.nextPacket('meeting_poll');
  assert.equal(created.poll.status, 'open');

  // Host casts a vote that should remain intact across churn cycles.
  host.send({
    type: 'meeting_poll',
    action: 'vote',
    spotId: 'meeting-consejo',
    optionIndex: 0,
    pollId: created.poll.id,
  });
  const hostVoted = await host.nextPacket('meeting_poll');
  assert.equal(hostVoted.poll.totalVotes, 1);

  const departedIds = new Set();
  for (let i = 0; i < 30; i += 1) {
    const voter = await joinRoomClient(testCtx, origin, `Voter-${i}`);
    departedIds.add(voter.welcome.self.id);
    await teleportToSpot(voter, 'meeting-consejo');
    voter.send({
      type: 'meeting_poll',
      action: 'vote',
      spotId: 'meeting-consejo',
      optionIndex: 1,
      pollId: created.poll.id,
    });
    const afterVote = await host.nextPacket('meeting_poll');
    assert.equal(afterVote.poll.totalVotes, 2);

    voter.ws.close();
    await once(voter.ws, 'close');
    const afterLeave = await host.nextPacket('meeting_poll');
    assert.equal(afterLeave.poll.totalVotes, 1);
    assert.equal(afterLeave.poll.options[1].votes, 0);
    assert.equal(afterLeave.poll.votesByPlayer[voter.welcome.self.id], undefined);
  }

  const observer = await joinRoomClient(testCtx, origin, 'Observer');
  const welcomePoll = observer.welcome.meetingPolls['meeting-consejo'];
  const votesByPlayerKeys = Object.keys(welcomePoll.votesByPlayer ?? {});
  assert.ok(welcomePoll.totalVotes <= 24);
  assert.ok(votesByPlayerKeys.length <= 24);
  assert.equal(welcomePoll.totalVotes, 1);
  assert.deepEqual(welcomePoll.votesByPlayer, { [host.welcome.self.id]: 0 });
  for (const departedId of departedIds) {
    assert.equal(Object.hasOwn(welcomePoll.votesByPlayer, departedId), false);
  }
});

test('meeting_poll preserves closed poll tallies while omitting departed voter UUIDs from votesByPlayer', async (testCtx) => {
  const { origin } = await startRoomServer(testCtx, {
    teleportIntervalMs: 0,
    joinRateIntervalMs: 0,
  });
  const host = await joinRoomClient(testCtx, origin, 'Host');
  const guest = await joinRoomClient(testCtx, origin, 'Guest');

  await teleportToSpot(host, 'meeting-consejo');
  await teleportToSpot(guest, 'meeting-consejo');

  host.send({
    type: 'meeting_poll',
    action: 'create',
    spotId: 'meeting-consejo',
    question: 'Best music?',
    options: ['Mariachi', 'Guitar'],
  });
  await host.nextPacket('meeting_poll');
  await guest.nextPacket('meeting_poll');

  host.send({ type: 'meeting_poll', action: 'vote', spotId: 'meeting-consejo', optionIndex: 0 });
  await host.nextPacket('meeting_poll');
  await guest.nextPacket('meeting_poll');

  guest.send({ type: 'meeting_poll', action: 'vote', spotId: 'meeting-consejo', optionIndex: 1 });
  await host.nextPacket('meeting_poll');
  await guest.nextPacket('meeting_poll');

  host.send({ type: 'meeting_poll', action: 'close', spotId: 'meeting-consejo' });
  const closed = await host.nextPacket('meeting_poll');
  assert.equal(closed.poll.status, 'closed');
  assert.equal(closed.poll.totalVotes, 2);

  const guestId = guest.welcome.self.id;
  guest.ws.close();
  await once(guest.ws, 'close');
  await host.nextPacket('leave');

  const observer = await joinRoomClient(testCtx, origin, 'Observer');
  const welcomePoll = observer.welcome.meetingPolls['meeting-consejo'];
  assert.equal(welcomePoll.status, 'closed');
  assert.equal(welcomePoll.totalVotes, 2);
  assert.equal(welcomePoll.options[0].votes, 1);
  assert.equal(welcomePoll.options[1].votes, 1);
  assert.equal(welcomePoll.votesByPlayer[host.welcome.self.id], 0);
  assert.equal(Object.hasOwn(welcomePoll.votesByPlayer, guestId), false);
});

function createTrackedTimerElements() {
  const counts = {
    total: 0,
    display: 0,
    status: 0,
    start: 0,
    pause: 0,
    reset: 0,
  };

  function trackElement(bucket) {
    let text = '';
    let disabled = false;
    let hidden = false;
    const datasetBacking = {};
    const dataset = new Proxy(datasetBacking, {
      set(target, prop, value) {
        counts.total += 1;
        counts[bucket] += 1;
        target[prop] = value;
        return true;
      },
      deleteProperty(target, prop) {
        counts.total += 1;
        counts[bucket] += 1;
        return delete target[prop];
      },
    });
    return {
      dataset,
      get textContent() {
        return text;
      },
      set textContent(value) {
        counts.total += 1;
        counts[bucket] += 1;
        text = value;
      },
      get disabled() {
        return disabled;
      },
      set disabled(value) {
        counts.total += 1;
        counts[bucket] += 1;
        disabled = value;
      },
      get hidden() {
        return hidden;
      },
      set hidden(value) {
        counts.total += 1;
        counts[bucket] += 1;
        hidden = value;
      },
    };
  }

  return {
    counts,
    resetCounts() {
      counts.total = 0;
      counts.display = 0;
      counts.status = 0;
      counts.start = 0;
      counts.pause = 0;
      counts.reset = 0;
    },
    timerToggleEl: createFakeElement('button'),
    timerBodyEl: createFakeElement('div'),
    timerDisplayEl: trackElement('display'),
    timerStatusEl: trackElement('status'),
    timerStartEl: trackElement('start'),
    timerPauseEl: trackElement('pause'),
    timerResetEl: trackElement('reset'),
  };
}

test('createPrivateZoneHudController dirty-checks 1 Hz timer updates, skips hidden buttons while collapsed, and clamps short final ticks', () => {
  setLocale('en');
  const consejo = spots.find((s) => s.id === 'meeting-consejo');
  assert.ok(consejo);

  const tracked = createTrackedTimerElements();
  const timers = new Map();
  let now = 10_000;
  let tickCallback = null;
  const scheduledIntervals = [];
  let clearedIntervals = 0;
  let timerTranslateCalls = 0;

  const countingTranslate = (key, params) => {
    if (key.startsWith('meeting.timer')) {
      timerTranslateCalls += 1;
    }
    return t(key, params);
  };

  // Start a 5-minute running timer and step through a 60-second active countdown window.
  timers.set('meeting-consejo', {
    status: 'running',
    durationMs: 300_000,
    remainingMs: 300_000,
    endsAt: now + 300_000,
    updatedById: 'self-1',
    updatedByName: 'Alma',
  });

  const controller = createPrivateZoneHudController({
    timerToggleEl: tracked.timerToggleEl,
    timerBodyEl: tracked.timerBodyEl,
    timerDisplayEl: tracked.timerDisplayEl,
    timerStatusEl: tracked.timerStatusEl,
    timerStartEl: tracked.timerStartEl,
    timerPauseEl: tracked.timerPauseEl,
    timerResetEl: tracked.timerResetEl,
    getTimer: (spotId) => timers.get(spotId) ?? createIdleMeetingTimer(),
    nowFn: () => now,
    setIntervalFn: (fn, ms) => {
      tickCallback = fn;
      scheduledIntervals.push(ms);
      return scheduledIntervals.length;
    },
    clearIntervalFn: () => {
      clearedIntervals += 1;
      tickCallback = null;
    },
    t: countingTranslate,
    localizeSpot,
    getZones: () => spots,
  });

  // Entering the room starts a 1 Hz interval with the timer drawer collapsed.
  controller.sync({ x: consejo.x, north: consejo.north, floor: consejo.floor });
  assert.equal(scheduledIntervals.at(-1), 1000);
  assert.equal(tracked.timerDisplayEl.textContent, '05:00');
  assert.equal(tracked.timerStatusEl.textContent, 'Running');
  assert.equal(tracked.timerStatusEl.dataset.state, 'running');
  assert.equal(tracked.counts.start, 0, 'Hidden Start button must not be written while collapsed');
  assert.equal(tracked.counts.pause, 0, 'Hidden Pause button must not be written while collapsed');
  assert.equal(tracked.counts.reset, 0, 'Hidden Reset button must not be written while collapsed');

  // Redundant sub-second ticks within the same whole second cause zero DOM writes and zero translate calls.
  const writesBeforeSameSecond = tracked.counts.total;
  const translatesBeforeSameSecond = timerTranslateCalls;
  now += 250;
  tickCallback();
  now += 250;
  tickCallback();
  assert.equal(tracked.counts.total, writesBeforeSameSecond);
  assert.equal(timerTranslateCalls, translatesBeforeSameSecond);

  // Advance across 60 whole seconds (from 05:00 down to 04:00) at 1 Hz.
  now = 10_000;
  for (let sec = 1; sec <= 60; sec += 1) {
    now = 10_000 + sec * 1000;
    tickCallback();
  }
  assert.equal(tracked.timerDisplayEl.textContent, '04:00');
  assert.ok(
    tracked.counts.total <= 64,
    `Expected <= 64 DOM writes over 60s countdown, got ${tracked.counts.total}`,
  );
  assert.equal(timerTranslateCalls, 1, 'Expected exactly 1 timer translate() call over 60s');
  assert.equal(tracked.counts.start + tracked.counts.pause + tracked.counts.reset, 0);

  // Expanding the timer drawer mid-countdown immediately flushes action button states.
  controller.toggleTimerExpanded();
  assert.equal(tracked.timerBodyEl.hidden, false);
  assert.equal(tracked.timerStartEl.disabled, true);
  assert.equal(tracked.timerStartEl.textContent, 'Start');
  assert.equal(tracked.timerPauseEl.disabled, false);
  assert.equal(tracked.timerResetEl.disabled, false);

  // Subsequent ticks while expanded update only the clock text, not buttons or status.
  tracked.resetCounts();
  const translatesBeforeExpandedTick = timerTranslateCalls;
  now += 1000;
  tickCallback();
  assert.equal(tracked.timerDisplayEl.textContent, '03:59');
  assert.equal(tracked.counts.display, 1);
  assert.equal(tracked.counts.status, 0);
  assert.equal(tracked.counts.start, 0);
  assert.equal(tracked.counts.pause, 0);
  assert.equal(tracked.counts.reset, 0);
  assert.equal(timerTranslateCalls, translatesBeforeExpandedTick);

  // Pausing shows Resume; changing duration via selectTimerDuration() updates the Start label immediately.
  timers.set('meeting-consejo', {
    status: 'paused',
    durationMs: 300_000,
    remainingMs: 239_000,
    endsAt: null,
    updatedById: 'self-1',
    updatedByName: 'Alma',
  });
  controller.syncTimer('meeting-consejo');
  assert.equal(tracked.timerStatusEl.textContent, 'Paused');
  assert.equal(tracked.timerStartEl.disabled, false);
  assert.equal(tracked.timerStartEl.textContent, 'Resume');
  assert.equal(tracked.timerPauseEl.disabled, true);

  controller.selectTimerDuration(180_000, { userInitiated: true });
  assert.equal(tracked.timerStartEl.textContent, 'Start');

  // Short final remaining times clamp tick cadence to Math.min(1000, Math.max(50, remainingMs)).
  timers.set('meeting-consejo', {
    status: 'running',
    durationMs: 10_000,
    remainingMs: 300,
    endsAt: now + 300,
    updatedById: 'self-1',
    updatedByName: 'Alma',
  });
  controller.syncTimer('meeting-consejo');
  assert.equal(scheduledIntervals.at(-1), 300);

  timers.set('meeting-consejo', {
    status: 'running',
    durationMs: 10_000,
    remainingMs: 10,
    endsAt: now + 10,
    updatedById: 'self-1',
    updatedByName: 'Alma',
  });
  controller.syncTimer('meeting-consejo');
  assert.equal(scheduledIntervals.at(-1), 50);

  // Resetting clears the active interval cleanly.
  const clearedBeforeReset = clearedIntervals;
  controller.reset();
  assert.ok(clearedIntervals > clearedBeforeReset);
  assert.equal(tickCallback, null);
});

test('createPrivateZoneHudController invalidates timer cache on collapsed refreshLocale(), late bindMeetingElements(), and dispose() calls privateZoneHud.reset()', () => {
  setLocale('en');
  const consejo = spots.find((s) => s.id === 'meeting-consejo');
  assert.ok(consejo);

  const timers = new Map();
  const now = 5_000;
  timers.set('meeting-consejo', {
    status: 'paused',
    durationMs: 120_000,
    remainingMs: 90_000,
    endsAt: null,
    updatedById: 'self-1',
    updatedByName: 'Alma',
  });

  // Start without timer DOM elements bound to exercise late bindMeetingElements().
  const controller = createPrivateZoneHudController({
    getTimer: (spotId) => timers.get(spotId) ?? createIdleMeetingTimer(),
    nowFn: () => now,
    setIntervalFn: () => 1,
    clearIntervalFn: () => {},
    t,
    localizeSpot,
    getZones: () => spots,
  });

  controller.sync({ x: consejo.x, north: consejo.north, floor: consejo.floor });

  // Bind fresh timer elements late while collapsed.
  const tracked = createTrackedTimerElements();
  controller.bindMeetingElements({
    timerToggleEl: tracked.timerToggleEl,
    timerBodyEl: tracked.timerBodyEl,
    timerDisplayEl: tracked.timerDisplayEl,
    timerStatusEl: tracked.timerStatusEl,
    timerStartEl: tracked.timerStartEl,
    timerPauseEl: tracked.timerPauseEl,
    timerResetEl: tracked.timerResetEl,
  });
  assert.equal(tracked.timerDisplayEl.textContent, '01:30');
  assert.equal(tracked.timerStatusEl.textContent, 'Paused');
  assert.equal(tracked.counts.start, 0, 'Buttons remain skipped while collapsed');

  // Switch locale while collapsed: status updates immediately; buttons stay skipped until opened.
  setLocale('ko');
  controller.refreshLocale();
  assert.equal(tracked.timerStatusEl.textContent, '일시정지');
  assert.equal(tracked.counts.start, 0);

  // Opening the drawer flushes localized button labels.
  controller.toggleTimerExpanded();
  assert.equal(tracked.timerStartEl.textContent, '재개');
  assert.equal(tracked.timerStartEl.disabled, false);
  assert.equal(tracked.timerPauseEl.disabled, true);
  assert.equal(tracked.timerResetEl.disabled, false);

  // Re-binding a new set of elements invalidates cached state and populates the new nodes.
  const rebound = createTrackedTimerElements();
  controller.bindMeetingElements({
    timerToggleEl: rebound.timerToggleEl,
    timerBodyEl: rebound.timerBodyEl,
    timerDisplayEl: rebound.timerDisplayEl,
    timerStatusEl: rebound.timerStatusEl,
    timerStartEl: rebound.timerStartEl,
    timerPauseEl: rebound.timerPauseEl,
    timerResetEl: rebound.timerResetEl,
  });
  assert.equal(rebound.timerDisplayEl.textContent, '01:30');
  assert.equal(rebound.timerStatusEl.textContent, '일시정지');
  assert.equal(rebound.timerStartEl.textContent, '재개');

  // Verify hudSession.dispose() resets privateZoneHud so running timer intervals do not leak.
  const hudSrc = readFileSync(new URL('../src/hud-session.js', import.meta.url), 'utf8');
  const disposeMatch = hudSrc.match(/dispose\(\)\s*\{[\s\S]*?\n\s*\},/);
  assert.ok(disposeMatch, 'Expected dispose() method in src/hud-session.js');
  assert.match(disposeMatch[0], /privateZoneHud\.reset\(\);/);

  setLocale('en');
});

test('presenter lock guards poll management and timer controls while allowing voting, releases on AFK, rejects AFK claims, and supports custom room host override', async (testCtx) => {
  const { origin } = await startRoomServer(testCtx, {
    teleportIntervalMs: 0,
    joinRateIntervalMs: 0,
  });

  // Custom room: host joins first (isHost: true), presenter joins second, attendee joins third.
  const host = await joinRoomClient(testCtx, origin, 'Host', { roomId: 'boardroom' });
  const presenter = await joinRoomClient(testCtx, origin, 'Presenter', { roomId: 'boardroom' });
  const attendee = await joinRoomClient(testCtx, origin, 'Attendee', { roomId: 'boardroom' });
  assert.equal(host.welcome.roomSettings.isHost, true);
  assert.equal(presenter.welcome.roomSettings.isHost, false);
  assert.equal(attendee.welcome.roomSettings.isHost, false);

  await teleportToSpot(host, 'meeting-consejo');
  await teleportToSpot(presenter, 'meeting-consejo');
  await teleportToSpot(attendee, 'meeting-consejo');

  // Presenter claims lock.
  presenter.send({ type: 'meeting_slide', action: 'claim', spotId: 'meeting-consejo' });
  const claimed = await attendee.nextPacket('meeting_presenter');
  await host.nextPacket('meeting_presenter');
  await presenter.nextPacket('meeting_presenter');
  assert.equal(claimed.presenterId, presenter.welcome.self.id);

  // Attendee cannot create a poll or start/pause/reset the timer while locked.
  attendee.send({
    type: 'meeting_poll',
    action: 'create',
    spotId: 'meeting-consejo',
    question: 'Blocked poll?',
    options: ['Yes', 'No'],
  });
  attendee.send({
    type: 'meeting_timer',
    action: 'start',
    spotId: 'meeting-consejo',
    durationMs: 60_000,
  });
  attendee.send({ type: 'meeting_timer', action: 'reset', spotId: 'meeting-consejo' });
  await delay(60);
  assert.equal(presenter.inbox.filter((m) => m.type === 'meeting_poll').length, 0);
  assert.equal(presenter.inbox.filter((m) => m.type === 'meeting_timer').length, 0);

  // Presenter CAN create a poll and start the timer while holding the lock.
  presenter.send({
    type: 'meeting_poll',
    action: 'create',
    spotId: 'meeting-consejo',
    question: 'Next agenda item?',
    options: ['Demo', 'Q&A'],
  });
  const createdPoll = await attendee.nextPacket('meeting_poll');
  await presenter.nextPacket('meeting_poll');
  await host.nextPacket('meeting_poll');
  assert.equal(createdPoll.action, 'create');

  presenter.send({
    type: 'meeting_timer',
    action: 'start',
    spotId: 'meeting-consejo',
    durationMs: 60_000,
  });
  const startedTimer = await attendee.nextPacket('meeting_timer');
  await presenter.nextPacket('meeting_timer');
  await host.nextPacket('meeting_timer');
  assert.equal(startedTimer.action, 'start');

  // Attendee CAN vote and change vote on the open poll while locked.
  attendee.send({
    type: 'meeting_poll',
    action: 'vote',
    spotId: 'meeting-consejo',
    optionIndex: 0,
    pollId: createdPoll.poll.id,
  });
  const vote1 = await presenter.nextPacket('meeting_poll');
  await attendee.nextPacket('meeting_poll');
  await host.nextPacket('meeting_poll');
  assert.equal(vote1.poll.options[0].votes, 1);

  attendee.send({
    type: 'meeting_poll',
    action: 'vote',
    spotId: 'meeting-consejo',
    optionIndex: 1,
    pollId: createdPoll.poll.id,
  });
  const vote2 = await presenter.nextPacket('meeting_poll');
  await attendee.nextPacket('meeting_poll');
  await host.nextPacket('meeting_poll');
  assert.equal(vote2.poll.options[0].votes, 0);
  assert.equal(vote2.poll.options[1].votes, 1);

  // Attendee CANNOT close or clear the poll or pause/reset the running timer.
  attendee.send({ type: 'meeting_poll', action: 'close', spotId: 'meeting-consejo' });
  attendee.send({ type: 'meeting_poll', action: 'clear', spotId: 'meeting-consejo' });
  attendee.send({ type: 'meeting_timer', action: 'pause', spotId: 'meeting-consejo' });
  attendee.send({ type: 'meeting_timer', action: 'reset', spotId: 'meeting-consejo' });
  await delay(60);
  assert.equal(presenter.inbox.filter((m) => m.type === 'meeting_poll').length, 0);
  assert.equal(presenter.inbox.filter((m) => m.type === 'meeting_timer').length, 0);

  // Presenter goes AFK: lock automatically clears and broadcasts meeting_presenter(null).
  presenter.send({ type: 'status', afk: true });
  const afkStatus = await attendee.nextPacket('status');
  assert.equal(afkStatus.afk, true);
  const afkReleased = await attendee.nextPacket('meeting_presenter');
  await host.nextPacket('meeting_presenter');
  await presenter.nextPacket('meeting_presenter');
  assert.equal(afkReleased.spotId, 'meeting-consejo');
  assert.equal(afkReleased.presenterId, null);
  assert.equal(afkReleased.presenterName, null);

  // While AFK, presenter cannot claim the lock.
  await delay(420);
  presenter.send({ type: 'meeting_slide', action: 'claim', spotId: 'meeting-consejo' });
  await delay(60);
  assert.equal(attendee.inbox.filter((m) => m.type === 'meeting_presenter').length, 0);

  // Once active again, presenter can claim the lock; custom room host can override and release it.
  presenter.send({ type: 'status', afk: false });
  await attendee.nextPacket('status');
  presenter.send({ type: 'meeting_slide', action: 'claim', spotId: 'meeting-consejo' });
  const reclaimed = await host.nextPacket('meeting_presenter');
  await presenter.nextPacket('meeting_presenter');
  await attendee.nextPacket('meeting_presenter');
  assert.equal(reclaimed.presenterId, presenter.welcome.self.id);

  // Non-host attendee still cannot release presenter's lock.
  attendee.send({ type: 'meeting_slide', action: 'release', spotId: 'meeting-consejo' });
  await delay(60);
  assert.equal(host.inbox.filter((m) => m.type === 'meeting_presenter').length, 0);

  // Custom room host CAN release presenter's lock.
  host.send({ type: 'meeting_slide', action: 'release', spotId: 'meeting-consejo' });
  const hostUnlocked = await attendee.nextPacket('meeting_presenter');
  await presenter.nextPacket('meeting_presenter');
  await host.nextPacket('meeting_presenter');
  assert.equal(hostUnlocked.spotId, 'meeting-consejo');
  assert.equal(hostUnlocked.presenterId, null);
  assert.equal(hostUnlocked.presenterName, null);

  // Now that the lock is cleared, attendee can pause the timer and close the poll.
  attendee.send({ type: 'meeting_timer', action: 'pause', spotId: 'meeting-consejo' });
  const paused = await presenter.nextPacket('meeting_timer');
  assert.equal(paused.action, 'pause');
  attendee.send({ type: 'meeting_poll', action: 'close', spotId: 'meeting-consejo' });
  const closed = await presenter.nextPacket('meeting_poll');
  assert.equal(closed.action, 'close');
});

test('createPrivateZoneHudController locks timer and poll management for non-presenters, keeps voting enabled, and shows unlock for custom room host', () => {
  setLocale('en');
  const consejo = spots.find((s) => s.id === 'meeting-consejo');
  assert.ok(consejo);

  const fakeDoc = {
    createElement(tag) {
      const node = createFakeElement(tag);
      node.ownerDocument = fakeDoc;
      return node;
    },
  };

  const slideReaderEl = createFakeElement('div');
  const slidePresenterBadgeEl = createFakeElement('span');
  const slideLockToggleEl = createFakeElement('button');
  const slidePrevEl = createFakeElement('button');
  const slideNextEl = createFakeElement('button');
  const timerToggleEl = createFakeElement('button');
  const timerBodyEl = createFakeElement('div');
  const timerDisplayEl = createFakeElement('span');
  const timerStatusEl = createFakeElement('span');
  const timerStartEl = createFakeElement('button');
  const timerPauseEl = createFakeElement('button');
  const timerResetEl = createFakeElement('button');
  const timerCustomMinEl = createFakeElement('input');
  const timerCustomSecEl = createFakeElement('input');
  const preset1 = createFakeElement('button');
  preset1.dataset.timerPresetMs = '60000';
  const preset5 = createFakeElement('button');
  preset5.dataset.timerPresetMs = '300000';
  const pollToggleEl = createFakeElement('button');
  const pollBodyEl = createFakeElement('div');
  const pollSummaryEl = createFakeElement('span');
  const pollActiveEl = createFakeElement('div');
  const pollQuestionEl = createFakeElement('h3');
  const pollStatusBadgeEl = createFakeElement('span');
  const pollMetaEl = createFakeElement('p');
  const pollOptionsEl = createFakeElement('div');
  pollOptionsEl.ownerDocument = fakeDoc;
  const pollCloseEl = createFakeElement('button');
  const pollClearEl = createFakeElement('button');
  const pollNewEl = createFakeElement('button');
  const pollFormEl = createFakeElement('form');

  const presenters = new Map();
  const polls = new Map();
  const timers = new Map();
  const votes = [];
  let isRoomHost = false;

  polls.set('meeting-consejo', {
    id: 'poll-1',
    question: 'Pick a topic',
    options: [
      { id: 'opt-0', label: 'Slides', votes: 1 },
      { id: 'opt-1', label: 'Timer', votes: 0 },
    ],
    totalVotes: 1,
    votesByPlayer: { 'other-1': 0 },
    status: 'open',
    createdById: 'other-1',
    createdByName: 'Mateo',
  });
  timers.set('meeting-consejo', {
    status: 'paused',
    durationMs: 300_000,
    remainingMs: 120_000,
    endsAt: null,
    updatedById: 'other-1',
    updatedByName: 'Mateo',
  });
  presenters.set('meeting-consejo', { presenterId: 'other-1', presenterName: 'Mateo' });

  const controller = createPrivateZoneHudController({
    slideReaderEl,
    slidePresenterBadgeEl,
    slideLockToggleEl,
    slidePrevEl,
    slideNextEl,
    timerToggleEl,
    timerBodyEl,
    timerDisplayEl,
    timerStatusEl,
    timerStartEl,
    timerPauseEl,
    timerResetEl,
    timerCustomMinEl,
    timerCustomSecEl,
    timerPresetEls: [preset1, preset5],
    pollToggleEl,
    pollBodyEl,
    pollSummaryEl,
    pollActiveEl,
    pollQuestionEl,
    pollStatusBadgeEl,
    pollMetaEl,
    pollOptionsEl,
    pollCloseEl,
    pollClearEl,
    pollNewEl,
    pollFormEl,
    getSlide: (spotId) => ({
      spotId,
      index: 0,
      total: 4,
      title: 'Slide 1',
      bullets: [],
      footer: '1/4',
    }),
    getPresenter: (spotId) => presenters.get(spotId) ?? null,
    getPoll: (spotId) => polls.get(spotId) ?? null,
    getTimer: (spotId) => timers.get(spotId) ?? createIdleMeetingTimer(),
    getSelfId: () => 'self-1',
    getIsRoomHost: () => isRoomHost,
    onVoteOption: (spotId, optionIndex, pollId) => votes.push({ spotId, optionIndex, pollId }),
    t,
    localizeSpot,
    getZones: () => spots,
  });

  // Non-host attendee enters locked meeting spot and expands timer.
  controller.sync({ x: consejo.x, north: consejo.north, floor: consejo.floor });
  controller.toggleTimerExpanded();

  // Slide, timer, and poll management controls are locked/hidden, while poll voting remains active.
  assert.equal(slideLockToggleEl.hidden, true);
  assert.equal(slidePrevEl.disabled, true);
  assert.equal(slideNextEl.disabled, true);
  assert.equal(preset1.disabled, true);
  assert.equal(preset5.disabled, true);
  assert.equal(timerCustomMinEl.disabled, true);
  assert.equal(timerCustomSecEl.disabled, true);
  assert.equal(timerStartEl.disabled, true);
  assert.equal(timerPauseEl.disabled, true);
  assert.equal(timerResetEl.disabled, true);
  assert.equal(pollCloseEl.hidden, true);
  assert.equal(pollCloseEl.disabled, true);
  assert.equal(pollClearEl.hidden, true);
  assert.equal(pollClearEl.disabled, true);
  assert.equal(pollNewEl.hidden, true);
  assert.equal(pollOptionsEl.children[1].disabled, false);
  pollOptionsEl.children[1].click();
  assert.deepEqual(votes, [{ spotId: 'meeting-consejo', optionIndex: 1, pollId: 'poll-1' }]);

  // When no poll exists while locked, poll composer form stays hidden.
  polls.delete('meeting-consejo');
  controller.syncPoll('meeting-consejo');
  assert.equal(pollFormEl.hidden, true);

  // Custom room host sees active unlock button even while another peer holds the lock.
  isRoomHost = true;
  controller.syncPresenter('meeting-consejo');
  assert.equal(slideLockToggleEl.hidden, false);
  assert.equal(slideLockToggleEl.disabled, false);
  assert.equal(slideLockToggleEl.textContent, 'Unlock');
  assert.equal(slideLockToggleEl.getAttribute('aria-label'), 'Unlock presenter controls');
  assert.equal(slideLockToggleEl.getAttribute('aria-pressed'), 'true');

  // Releasing the lock re-enables timer, slides, and poll composer form.
  presenters.delete('meeting-consejo');
  controller.syncPresenter('meeting-consejo');
  assert.equal(slideLockToggleEl.textContent, 'Lock');
  assert.equal(slideLockToggleEl.getAttribute('aria-label'), 'Lock presenter controls');
  assert.equal(slidePrevEl.disabled, false);
  assert.equal(slideNextEl.disabled, false);
  assert.equal(preset1.disabled, false);
  assert.equal(timerCustomMinEl.disabled, false);
  assert.equal(timerStartEl.disabled, false);
  assert.equal(timerResetEl.disabled, false);
  assert.equal(pollFormEl.hidden, false);
});

function createRuntimeTestDom() {
  const byId = new Map();
  const state = { focusedEl: null };
  const doc = {
    createElement(tag) {
      const node = createFakeElement(tag);
      node.ownerDocument = doc;
      return node;
    },
  };
  const register = (id, tag = 'div') => {
    const el = createFakeElement(tag);
    el.id = id;
    el.ownerDocument = doc;
    const listeners = new Map();
    el.addEventListener = (type, fn) => {
      const list = listeners.get(type) ?? [];
      list.push(fn);
      listeners.set(type, list);
    };
    el.dispatchEvent = (event) => {
      const list = listeners.get(event.type) ?? [];
      for (const fn of list) fn(event);
    };
    el.click = () => {
      if (el.disabled) return;
      el.dispatchEvent({ type: 'click', preventDefault() {} });
    };
    el.focus = () => {
      state.focusedEl = el;
    };
    el.querySelector = () => null;
    el.querySelectorAll = () => [];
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
    'meeting-notes-toggle',
    'meeting-notes-body',
    'meeting-notes-summary',
    'meeting-notes-meta',
    'meeting-notes-save-state',
    'meeting-notes-lock-notice',
    'meeting-notes-title-input',
    'meeting-notes-body-input',
    'meeting-notes-save',
    'meeting-notes-copy',
    'meeting-notes-clear',
  ];
  for (const id of ids) register(id);

  const optionInputs = [0, 1, 2, 3].map((idx) => {
    const row = register(`meeting-poll-option-row-${idx}`, 'div');
    const label = register(`meeting-poll-option-label-${idx}`, 'label');
    const input = register(`meeting-poll-option-${idx}`, 'input');
    const removeBtn = register(`meeting-poll-remove-${idx}`, 'button');
    row.hidden = idx >= 2;
    row.querySelector = (selector) => {
      if (selector === 'label') return label;
      if (selector === 'input') return input;
      if (selector === 'button[data-remove-option]') return removeBtn;
      return null;
    };
    return { row, label, input, removeBtn };
  });

  const pollFormEl = byId.get('meeting-poll-form');
  pollFormEl.querySelectorAll = (selector) =>
    selector === '.meeting-poll-option-row' ? optionInputs.map((o) => o.row) : [];
  byId.get('meeting-poll-error').hidden = true;

  return {
    byId,
    optionInputs,
    state,
    getElementById: (id) => byId.get(id) ?? null,
  };
}

test('dispatchMeetingActionPacket returns send status, surfaces localized offline notices, and stays quiet when presenter-locked', () => {
  setLocale('en');
  const sentPackets = [];
  const toasts = [];
  const announcements = [];
  const openSocket = {
    readyState: 1,
    send: (raw) => sentPackets.push(JSON.parse(raw)),
  };
  const closedSocket = {
    readyState: 3,
    send: () => {
      throw new Error('Should not send when disconnected');
    },
  };

  // Connected socket sends packet and returns true with no offline notice.
  assert.equal(
    dispatchMeetingActionPacket({
      type: 'meeting_poll',
      spotId: 'meeting-consejo',
      payload: { action: 'create', question: 'Next?', options: ['A', 'B'] },
      socket: openSocket,
      openReadyState: 1,
      offlineTitleKey: 'meeting.pollLabel',
      offlineDedupeKey: MEETING_POLL_ANNOUNCE_KEY,
      showToast: (...args) => toasts.push(args),
      announcer: { announcePolite: (...args) => announcements.push(args) },
      t,
    }),
    true,
  );
  assert.equal(sentPackets.length, 1);
  assert.equal(sentPackets[0].type, 'meeting_poll');
  assert.equal(toasts.length, 0);
  assert.equal(announcements.length, 0);

  // Disconnected socket returns false and shows localized offline toast + polite announcement.
  assert.equal(
    dispatchMeetingActionPacket({
      type: 'meeting_timer',
      spotId: 'meeting-consejo',
      payload: { action: 'start', durationMs: 60_000 },
      socket: closedSocket,
      openReadyState: 1,
      offlineTitleKey: 'meeting.timerLabel',
      offlineDedupeKey: MEETING_TIMER_ANNOUNCE_KEY,
      showToast: (...args) => toasts.push(args),
      announcer: { announcePolite: (...args) => announcements.push(args) },
      t,
    }),
    false,
  );
  assert.equal(toasts.length, 1);
  assert.equal(toasts[0][0], t('meeting.timerLabel'));
  assert.equal(toasts[0][1], t('meeting.offlineDetail'));
  assert.deepEqual(toasts[0][2], { announce: false });
  assert.equal(announcements.length, 1);
  assert.equal(announcements[0][0], t('meeting.offlineDetail'));
  assert.equal(announcements[0][1].dedupeKey, MEETING_TIMER_ANNOUNCE_KEY);

  // Korean locale uses localized Korean offline notice.
  setLocale('ko');
  assert.equal(
    dispatchMeetingActionPacket({
      type: 'meeting_poll',
      spotId: 'meeting-consejo',
      payload: { action: 'clear' },
      socket: null,
      openReadyState: 1,
      offlineTitleKey: 'meeting.pollLabel',
      offlineDedupeKey: MEETING_POLL_ANNOUNCE_KEY,
      showToast: (...args) => toasts.push(args),
      announcer: { announcePolite: (...args) => announcements.push(args) },
      t,
    }),
    false,
  );
  assert.match(toasts[1][1], /[가-힣]/);
  assert.equal(toasts[1][1], t('meeting.offlineDetail'));

  // Presenter lock returns false without showing an offline notice.
  const lockedToastCount = toasts.length;
  assert.equal(
    dispatchMeetingActionPacket({
      type: 'meeting_poll',
      spotId: 'meeting-consejo',
      payload: { action: 'clear' },
      allowWhenLocked: false,
      isLockedByOther: true,
      socket: closedSocket,
      openReadyState: 1,
      offlineTitleKey: 'meeting.pollLabel',
      showToast: (...args) => toasts.push(args),
      announcer: { announcePolite: (...args) => announcements.push(args) },
      t,
    }),
    false,
  );
  assert.equal(toasts.length, lockedToastCount);
  setLocale('en');
});

test('createPrivateMeetingRuntime preserves poll drafts on offline submit and clear without duplicate announcements', () => {
  setLocale('en');
  const consejo = spots.find((s) => s.id === 'meeting-consejo');
  assert.ok(consejo);

  const { byId, optionInputs, getElementById } = createRuntimeTestDom();
  const sentPackets = [];
  const toasts = [];
  const politeAnnouncements = [];
  const assertiveAnnouncements = [];
  let socketReadyState = 3; // CLOSED
  const fakeSocket = {
    get readyState() {
      return socketReadyState;
    },
    send: (raw) => sentPackets.push(JSON.parse(raw)),
  };

  const announcer = {
    announcePolite: (text, opts) => politeAnnouncements.push({ text, opts }),
    announceAssertive: (text, opts) => assertiveAnnouncements.push({ text, opts }),
    resetKey: () => {},
  };
  const showToast = (title, detail, opts) => toasts.push({ title, detail, opts });

  const runtime = createPrivateMeetingRuntime({
    mountSlideReader: () => byId.get('meeting-slide-reader'),
    getElementById,
    getActiveZone: () => consejo,
    getSelf: () => ({
      id: 'self-1',
      name: 'Elena',
      x: consejo.x,
      north: consejo.north,
      floor: consejo.floor,
    }),
    triggerMeetingPollAction: (spotId, payload) =>
      dispatchMeetingActionPacket({
        type: 'meeting_poll',
        spotId,
        payload,
        allowWhenLocked: payload?.action === 'vote',
        socket: fakeSocket,
        openReadyState: 1,
        offlineTitleKey: 'meeting.pollLabel',
        offlineDedupeKey: MEETING_POLL_ANNOUNCE_KEY,
        showToast,
        announcer,
        t,
      }),
    showToast,
    announcer,
    t,
    localizeSpot,
  });

  runtime.setActiveZone(consejo);

  // Fill out a valid poll draft and submit while offline.
  byId.get('meeting-poll-question-input').value = 'Which plaza next?';
  optionInputs[0].input.value = 'Zocalo';
  optionInputs[1].input.value = 'Mirador';
  byId.get('meeting-poll-form').dispatchEvent({ type: 'submit', preventDefault() {} });

  // Draft inputs remain intact, inline error shows offline detail, and only one announcement fires.
  assert.equal(sentPackets.length, 0);
  assert.equal(byId.get('meeting-poll-question-input').value, 'Which plaza next?');
  assert.equal(optionInputs[0].input.value, 'Zocalo');
  assert.equal(optionInputs[1].input.value, 'Mirador');
  assert.equal(byId.get('meeting-poll-error').hidden, false);
  assert.equal(byId.get('meeting-poll-error').textContent, t('meeting.offlineDetail'));
  assert.equal(toasts.length, 1);
  assert.equal(politeAnnouncements.length, 1);
  assert.equal(assertiveAnnouncements.length, 0);

  // Clicking Clear while offline also preserves the draft.
  byId.get('meeting-poll-clear').click();
  assert.equal(byId.get('meeting-poll-question-input').value, 'Which plaza next?');
  assert.equal(optionInputs[0].input.value, 'Zocalo');

  // Reconnecting and submitting sends the packet and clears the form + error.
  socketReadyState = 1; // OPEN
  byId.get('meeting-poll-form').dispatchEvent({ type: 'submit', preventDefault() {} });
  assert.equal(sentPackets.length, 1);
  assert.equal(sentPackets[0].action, 'create');
  assert.equal(byId.get('meeting-poll-question-input').value, '');
  assert.equal(optionInputs[0].input.value, '');
  assert.equal(optionInputs[1].input.value, '');
  assert.equal(byId.get('meeting-poll-error').hidden, true);

  // Clicking Clear while online sends the packet and clears the form.
  byId.get('meeting-poll-question-input').value = 'Temp draft';
  byId.get('meeting-poll-clear').click();
  assert.equal(sentPackets.length, 2);
  assert.equal(sentPackets[1].action, 'clear');
  assert.equal(byId.get('meeting-poll-question-input').value, '');
});

test('createPrivateMeetingRuntime switches Resume to Start on custom timer input without overwriting mid-keystroke and clamps on change', () => {
  setLocale('en');
  const consejo = spots.find((s) => s.id === 'meeting-consejo');
  assert.ok(consejo);

  const { byId, getElementById } = createRuntimeTestDom();
  const runtime = createPrivateMeetingRuntime({
    mountSlideReader: () => byId.get('meeting-slide-reader'),
    getElementById,
    getActiveZone: () => consejo,
    getSelf: () => ({
      id: 'self-1',
      name: 'Elena',
      x: consejo.x,
      north: consejo.north,
      floor: consejo.floor,
    }),
    t,
    localizeSpot,
  });

  runtime.setActiveZone(consejo);
  byId.get('meeting-timer-toggle').click();
  runtime.applyPacket({
    type: 'meeting_timer',
    action: 'pause',
    spotId: consejo.id,
    actorId: 'self-1',
    actorName: 'Elena',
    serverNow: 10_000,
    timer: {
      status: 'paused',
      durationMs: 300_000,
      remainingMs: 120_000,
      endsAt: null,
      updatedById: 'self-1',
      updatedByName: 'Elena',
    },
  });

  const minInput = byId.get('meeting-timer-custom-min');
  const secInput = byId.get('meeting-timer-custom-sec');
  const startBtn = byId.get('meeting-timer-start');
  assert.equal(startBtn.textContent, 'Resume');

  // Clearing a field during `input` switches Resume -> Start without overwriting the empty field.
  minInput.value = '';
  secInput.value = '';
  minInput.dispatchEvent({ type: 'input' });
  assert.equal(startBtn.textContent, 'Start');
  assert.equal(minInput.value, '');
  assert.equal(secInput.value, '');

  // Committing 0m 0s on `change` snaps inputs to the minimum clamped duration (0m 10s).
  minInput.value = '0';
  secInput.value = '0';
  secInput.dispatchEvent({ type: 'change' });
  assert.equal(minInput.value, '0');
  assert.equal(secInput.value, '10');

  // Typing 60m 30s preserves raw text on `input`, then snaps to 60m 0s on `change`.
  minInput.value = '60';
  secInput.value = '30';
  secInput.dispatchEvent({ type: 'input' });
  assert.equal(minInput.value, '60');
  assert.equal(secInput.value, '30');

  secInput.dispatchEvent({ type: 'change' });
  assert.equal(minInput.value, '60');
  assert.equal(secInput.value, '0');
});

test('createPrivateMeetingRuntime delivers Quiet Mode timer completion alerts for self-started timers while suppressing peer-started and blocked-peer timers', () => {
  setLocale('en');
  const consejo = spots.find((s) => s.id === 'meeting-consejo');
  assert.ok(consejo);

  const { byId, getElementById } = createRuntimeTestDom();
  let now = 1_000;
  let tickCallback = null;
  let quietMode = true;
  const blockedPeers = new Set();
  let bellCalls = 0;
  const toasts = [];
  const announcements = [];

  const runtime = createPrivateMeetingRuntime({
    mountSlideReader: () => byId.get('meeting-slide-reader'),
    getElementById,
    getActiveZone: () => consejo,
    getSelf: () => ({
      id: 'self-1',
      name: 'Elena',
      x: consejo.x,
      north: consejo.north,
      floor: consejo.floor,
    }),
    getQuietMode: () => quietMode,
    getBlockedPeers: () => blockedPeers,
    playBell: () => {
      bellCalls += 1;
    },
    showToast: (title, detail, opts) => toasts.push({ title, detail, opts }),
    announcer: {
      announcePolite: (text, opts) => announcements.push({ text, opts }),
      resetKey: () => {},
    },
    nowFn: () => now,
    setIntervalFn: (fn) => {
      tickCallback = fn;
      return 1;
    },
    clearIntervalFn: () => {
      tickCallback = null;
    },
    t,
    localizeSpot,
  });

  runtime.setActiveZone(consejo);

  // Self-started timer completes in Quiet Mode -> bell, toast, and announcement fire.
  runtime.applyPacket(
    {
      type: 'meeting_timer',
      action: 'start',
      spotId: consejo.id,
      actorId: 'self-1',
      actorName: 'Elena',
      serverNow: 1_000,
      timer: {
        status: 'running',
        durationMs: 10_000,
        remainingMs: 2_000,
        endsAt: 3_000,
        updatedById: 'self-1',
        updatedByName: 'Elena',
      },
    },
    { allowFeedback: false },
  );
  assert.ok(tickCallback);
  now = 3_000;
  tickCallback();
  assert.equal(bellCalls, 1);
  assert.equal(toasts.length, 1);
  assert.equal(toasts[0].detail, t('meeting.timerFinishedToast'));
  assert.equal(announcements.length, 1);

  // Peer-started timer completes in Quiet Mode -> silent.
  now = 10_000;
  runtime.applyPacket(
    {
      type: 'meeting_timer',
      action: 'start',
      spotId: consejo.id,
      actorId: 'peer-2',
      actorName: 'Mateo',
      serverNow: 10_000,
      timer: {
        status: 'running',
        durationMs: 10_000,
        remainingMs: 2_000,
        endsAt: 12_000,
        updatedById: 'peer-2',
        updatedByName: 'Mateo',
      },
    },
    { allowFeedback: false },
  );
  assert.ok(tickCallback);
  now = 12_000;
  tickCallback();
  assert.equal(bellCalls, 1);
  assert.equal(toasts.length, 1);
  assert.equal(announcements.length, 1);

  // Blocked peer timer completes with Quiet Mode off -> still silent.
  quietMode = false;
  blockedPeers.add('peer-3');
  now = 20_000;
  runtime.applyPacket(
    {
      type: 'meeting_timer',
      action: 'start',
      spotId: consejo.id,
      actorId: 'peer-3',
      actorName: 'Diego',
      serverNow: 20_000,
      timer: {
        status: 'running',
        durationMs: 10_000,
        remainingMs: 2_000,
        endsAt: 22_000,
        updatedById: 'peer-3',
        updatedByName: 'Diego',
      },
    },
    { allowFeedback: false },
  );
  assert.ok(tickCallback);
  now = 22_000;
  tickCallback();
  assert.equal(bellCalls, 1);
  assert.equal(toasts.length, 1);
  assert.equal(announcements.length, 1);
});

test('poll option labels are visible, aligned across EN/KO strings, and styled for invalid state', () => {
  for (let idx = 0; idx < 4; idx += 1) {
    const num = idx + 1;
    assert.match(
      MEETING_SLIDE_READER_HTML,
      new RegExp(
        `<label for="meeting-poll-option-${idx}" class="meeting-poll-field-label">Option ${num}</label>`,
      ),
    );
    assert.match(
      MEETING_SLIDE_READER_HTML,
      new RegExp(`<input id="meeting-poll-option-${idx}"[^>]*placeholder="Option ${num}"`),
    );
  }
  assert.doesNotMatch(MEETING_SLIDE_READER_HTML, /for="meeting-poll-option-\d"[^>]*sr-only/);
  assert.doesNotMatch(MEETING_SLIDE_READER_HTML, /placeholder="Choice \d"/);

  setLocale('en');
  assert.equal(t('meeting.pollOptionLabel', { index: 1 }), 'Option 1');
  assert.equal(t('meeting.pollOptionPlaceholder', { index: 1 }), 'Option 1');

  setLocale('ko');
  assert.equal(t('meeting.pollOptionLabel', { index: 1 }), '선택지 1');
  assert.equal(t('meeting.pollOptionPlaceholder', { index: 1 }), '선택지 1');
  setLocale('en');

  const css = readFileSync(new URL('../src/hud-meeting-reader.css', import.meta.url), 'utf8');
  assert.match(css, /\.meeting-poll-input\[aria-invalid="true"\]\s*\{[^}]*border-color:/);
});

test('meeting poll question uses an h2 heading to match slide title and avoid skipped heading levels', () => {
  assert.match(
    MEETING_SLIDE_READER_HTML,
    /<h2 id="meeting-poll-question" class="meeting-poll-question"><\/h2>/,
  );
  assert.doesNotMatch(MEETING_SLIDE_READER_HTML, /<h3\b[^>]*id="meeting-poll-question"/);
});

test('createPrivateMeetingRuntime links poll validation errors via setFieldErrorState, moves focus, and clears on edit, remove, and reset', () => {
  setLocale('en');
  const consejo = spots.find((s) => s.id === 'meeting-consejo');
  assert.ok(consejo);

  const { byId, optionInputs, state, getElementById } = createRuntimeTestDom();
  const assertiveAnnouncements = [];
  const resetKeys = [];
  const announcer = {
    announcePolite: () => {},
    announceAssertive: (text, opts) => assertiveAnnouncements.push({ text, opts }),
    resetKey: (key) => resetKeys.push(key),
  };

  const runtime = createPrivateMeetingRuntime({
    mountSlideReader: () => byId.get('meeting-slide-reader'),
    getElementById,
    getActiveZone: () => consejo,
    getSelf: () => ({
      id: 'self-1',
      name: 'Elena',
      x: consejo.x,
      north: consejo.north,
      floor: consejo.floor,
    }),
    triggerMeetingPollAction: () => true,
    announcer,
    t,
    localizeSpot,
  });

  runtime.setActiveZone(consejo);

  const formEl = byId.get('meeting-poll-form');
  const questionInput = byId.get('meeting-poll-question-input');
  const errorEl = byId.get('meeting-poll-error');
  const cancelBtn = byId.get('meeting-poll-cancel');
  const addOptionBtn = byId.get('meeting-poll-add-option');

  // 1. Submitting empty question marks #meeting-poll-question-input invalid, links error, announces, and focuses it.
  formEl.dispatchEvent({ type: 'submit', preventDefault() {} });
  assert.equal(errorEl.hidden, false);
  assert.equal(errorEl.textContent, t('meeting.pollErrorQuestion'));
  assert.equal(questionInput.getAttribute('aria-invalid'), 'true');
  assert.equal(questionInput.getAttribute('aria-describedby'), 'meeting-poll-error');
  assert.equal(state.focusedEl, questionInput);
  assert.equal(assertiveAnnouncements.length, 1);
  assert.equal(assertiveAnnouncements[0].text, t('meeting.pollErrorQuestion'));
  assert.equal(assertiveAnnouncements[0].opts.dedupeKey, MEETING_POLL_ANNOUNCE_KEY);

  // 2. Typing into the question input clears the error and ARIA attributes.
  questionInput.value = 'Which plaza next?';
  questionInput.dispatchEvent({ type: 'input' });
  assert.equal(errorEl.hidden, true);
  assert.equal(errorEl.textContent, '');
  assert.equal(questionInput.getAttribute('aria-invalid'), null);
  assert.equal(questionInput.getAttribute('aria-describedby'), null);
  assert.ok(resetKeys.includes(MEETING_POLL_ANNOUNCE_KEY));

  // 3. Re-trigger question error, then fill question without firing input and submit with only 1 option:
  // stale ARIA on question input is cleared and focus moves to the first empty visible option (slot 1, not hidden slot 2).
  questionInput.value = '';
  formEl.dispatchEvent({ type: 'submit', preventDefault() {} });
  assert.equal(questionInput.getAttribute('aria-invalid'), 'true');

  questionInput.value = 'Which plaza next?';
  optionInputs[0].input.value = 'Zocalo';
  optionInputs[1].input.value = '';
  formEl.dispatchEvent({ type: 'submit', preventDefault() {} });
  assert.equal(questionInput.getAttribute('aria-invalid'), null);
  assert.equal(questionInput.getAttribute('aria-describedby'), null);
  assert.equal(optionInputs[0].input.getAttribute('aria-invalid'), null);
  assert.equal(optionInputs[1].input.getAttribute('aria-invalid'), 'true');
  assert.equal(optionInputs[1].input.getAttribute('aria-describedby'), 'meeting-poll-error');
  assert.equal(optionInputs[2].input.getAttribute('aria-invalid'), null);
  assert.equal(optionInputs[3].input.getAttribute('aria-invalid'), null);
  assert.equal(state.focusedEl, optionInputs[1].input);
  assert.equal(errorEl.hidden, false);
  assert.equal(errorEl.textContent, t('meeting.pollErrorOptions'));

  // 4. Editing an option input clears the active option error.
  optionInputs[1].input.value = 'Mirador';
  optionInputs[1].input.dispatchEvent({ type: 'input' });
  assert.equal(errorEl.hidden, true);
  assert.equal(optionInputs[1].input.getAttribute('aria-invalid'), null);
  assert.equal(optionInputs[1].input.getAttribute('aria-describedby'), null);

  // 5. Removing an extra option clears active field errors.
  addOptionBtn.click();
  assert.equal(optionInputs[2].row.hidden, false);
  optionInputs[1].input.value = '';
  formEl.dispatchEvent({ type: 'submit', preventDefault() {} });
  assert.equal(optionInputs[1].input.getAttribute('aria-invalid'), 'true');
  optionInputs[2].removeBtn.click();
  assert.equal(optionInputs[2].row.hidden, true);
  assert.equal(errorEl.hidden, true);
  assert.equal(optionInputs[1].input.getAttribute('aria-invalid'), null);
  assert.equal(optionInputs[1].input.getAttribute('aria-describedby'), null);

  // 6. Cancelling / resetting the poll form clears ARIA error attributes and error text.
  formEl.dispatchEvent({ type: 'submit', preventDefault() {} });
  assert.equal(optionInputs[1].input.getAttribute('aria-invalid'), 'true');
  cancelBtn.click();
  assert.equal(errorEl.hidden, true);
  assert.equal(errorEl.textContent, '');
  assert.equal(questionInput.getAttribute('aria-invalid'), null);
  assert.equal(optionInputs[1].input.getAttribute('aria-invalid'), null);
  assert.equal(optionInputs[1].input.getAttribute('aria-describedby'), null);
});

test('shouldIgnoreWorldWheelTarget guards visible #meeting-timer-body and #meeting-poll-body drawers and ignores hidden or null ones', () => {
  const timerChild = { id: 'timer-preset' };
  const pollChild = { id: 'poll-option' };
  const outsideNode = { id: 'canvas' };

  const meetingTimerBody = {
    hidden: false,
    contains: (node) => node === meetingTimerBody || node === timerChild,
  };
  const meetingPollBody = {
    hidden: false,
    contains: (node) => node === meetingPollBody || node === pollChild,
  };
  const hudStack = {
    scrollHeight: 160,
    clientHeight: 160,
    contains: (node) =>
      node === hudStack ||
      node === meetingTimerBody ||
      node === timerChild ||
      node === meetingPollBody ||
      node === pollChild,
  };

  // Visible drawers isolate wheel scrolling even when #hud-stack is not overflowing.
  assert.equal(
    shouldIgnoreWorldWheelTarget(timerChild, { meetingTimerBody, meetingPollBody, hudStack }),
    true,
    'Wheel inside visible #meeting-timer-body must not trigger world zoom',
  );
  assert.equal(
    shouldIgnoreWorldWheelTarget(pollChild, { meetingTimerBody, meetingPollBody, hudStack }),
    true,
    'Wheel inside visible #meeting-poll-body must not trigger world zoom',
  );
  assert.equal(
    shouldIgnoreWorldWheelTarget(outsideNode, { meetingTimerBody, meetingPollBody, hudStack }),
    false,
  );

  // Hidden drawers fall through to normal world wheel handling.
  meetingTimerBody.hidden = true;
  meetingPollBody.hidden = true;
  assert.equal(
    shouldIgnoreWorldWheelTarget(timerChild, { meetingTimerBody, meetingPollBody, hudStack }),
    false,
    'Wheel inside hidden #meeting-timer-body must fall through',
  );
  assert.equal(
    shouldIgnoreWorldWheelTarget(pollChild, { meetingTimerBody, meetingPollBody, hudStack }),
    false,
    'Wheel inside hidden #meeting-poll-body must fall through',
  );

  // Null drawers before runtime mount fall through safely.
  assert.equal(
    shouldIgnoreWorldWheelTarget(timerChild, {
      meetingTimerBody: null,
      meetingPollBody: null,
      hudStack,
    }),
    false,
  );

  // createPrivateMeetingRuntime exposes getTimerBodyEl() and getPollBodyEl().
  const { byId, getElementById } = createRuntimeTestDom();
  const runtime = createPrivateMeetingRuntime({
    mountSlideReader: () => byId.get('meeting-slide-reader'),
    getElementById,
    t,
    localizeSpot,
  });
  assert.equal(runtime.getTimerBodyEl(), byId.get('meeting-timer-body'));
  assert.equal(runtime.getPollBodyEl(), byId.get('meeting-poll-body'));
});

test('src/hud-meeting-reader.css upgrades all timer and poll controls to 44px touch targets on coarse pointers', () => {
  const css = readFileSync(new URL('../src/hud-meeting-reader.css', import.meta.url), 'utf8');
  const coarseBlockMatch = css.match(/@media \(pointer: coarse\)\s*\{([\s\S]*?)\n\}/);
  assert.ok(
    coarseBlockMatch,
    'Expected @media (pointer: coarse) block in src/hud-meeting-reader.css',
  );
  const coarseCss = coarseBlockMatch[1];

  const touchMinRule = coarseCss.match(
    /([^{}]+)\{\s*min-width:\s*var\(--touch-min\);\s*min-height:\s*var\(--touch-min\);\s*\}/,
  );
  assert.ok(touchMinRule, 'Expected var(--touch-min) rule inside @media (pointer: coarse)');
  const touchMinSelectors = touchMinRule[1]
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  for (const selector of [
    '.meeting-section-toggle',
    '.meeting-timer-preset-btn',
    '.meeting-timer-input',
    '.meeting-tool-btn',
    '.meeting-poll-option-btn',
    '.meeting-poll-input',
    '.meeting-poll-remove-btn',
  ]) {
    assert.ok(
      touchMinSelectors.includes(selector),
      `Expected ${selector} in @media (pointer: coarse) var(--touch-min) rule`,
    );
  }

  const touchGapRule = coarseCss.match(/([^{}]+)\{\s*gap:\s*var\(--touch-gap\);\s*\}/);
  assert.ok(touchGapRule, 'Expected var(--touch-gap) rule inside @media (pointer: coarse)');
  const touchGapSelectors = touchGapRule[1]
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  for (const selector of [
    '.meeting-tools-bar',
    '.meeting-timer-presets',
    '.meeting-timer-actions',
    '.meeting-poll-manage',
    '.meeting-poll-form-actions',
    '.meeting-poll-options',
    '.meeting-poll-option-inputs',
    '.meeting-poll-option-row',
  ]) {
    assert.ok(
      touchGapSelectors.includes(selector),
      `Expected ${selector} in @media (pointer: coarse) var(--touch-gap) rule`,
    );
  }
});

function createFocusAwareMeetingDom() {
  const doc = {
    body: null,
    activeElement: null,
    contains(node) {
      return Boolean(doc.body?.contains(node));
    },
    createElement(tag) {
      return makeEl(tag);
    },
  };

  function makeEl(tag, id = '') {
    const attrs = new Map();
    const listeners = new Map();
    const el = {
      tagName: tag.toUpperCase(),
      id,
      type: '',
      value: '',
      className: '',
      hidden: false,
      disabled: false,
      inert: false,
      isConnected: true,
      dataset: {},
      style: {},
      parentNode: null,
      parentElement: null,
      childNodes: [],
      ownerDocument: doc,
      focusCalls: [],
      textContent: '',
      get children() {
        return el.childNodes;
      },
      setAttribute(name, value) {
        attrs.set(name, String(value));
      },
      getAttribute(name) {
        return attrs.get(name) ?? null;
      },
      hasAttribute(name) {
        return attrs.has(name);
      },
      removeAttribute(name) {
        attrs.delete(name);
      },
      focus(opts) {
        el.focusCalls.push(opts ?? null);
        doc.activeElement = el;
      },
      contains(node) {
        if (!node) return false;
        if (node === el) return true;
        return el.childNodes.some((child) => child.contains(node));
      },
      removeChild(child) {
        const idx = el.childNodes.indexOf(child);
        if (idx !== -1) {
          el.childNodes.splice(idx, 1);
          child.parentNode = null;
          child.parentElement = null;
          if (doc.activeElement && child.contains(doc.activeElement)) {
            doc.activeElement = doc.body;
          }
        }
        return child;
      },
      remove() {
        if (el.parentNode) el.parentNode.removeChild(el);
      },
      insertBefore(node, ref) {
        if (node.parentNode) node.parentNode.removeChild(node);
        node.parentNode = el;
        node.parentElement = el;
        const refIdx = ref ? el.childNodes.indexOf(ref) : -1;
        if (refIdx === -1) el.childNodes.push(node);
        else el.childNodes.splice(refIdx, 0, node);
        return node;
      },
      appendChild(node) {
        return el.insertBefore(node, null);
      },
      replaceChildren(...nodes) {
        for (const child of Array.from(el.childNodes)) el.removeChild(child);
        for (const node of nodes) el.insertBefore(node, null);
      },
      addEventListener(type, fn) {
        const list = listeners.get(type) ?? [];
        list.push(fn);
        listeners.set(type, list);
      },
      click() {
        if (el.disabled || el.hidden) return;
        for (const fn of listeners.get('click') ?? []) fn({ target: el });
      },
      dispatch(type, event = {}) {
        for (const fn of listeners.get(type) ?? []) {
          fn({ preventDefault() {}, target: el, ...event });
        }
      },
      querySelector(selector) {
        const match = (node) => {
          if (selector.startsWith('#')) return node.id === selector.slice(1);
          if (selector === 'button[data-remove-option]') {
            return node.tagName === 'BUTTON' && node.dataset.removeOption !== undefined;
          }
          if (selector === 'input') return node.tagName === 'INPUT';
          if (selector === 'label') return node.tagName === 'LABEL';
          return false;
        };
        const visit = (node) => {
          for (const child of node.childNodes) {
            if (match(child)) return child;
            const nested = visit(child);
            if (nested) return nested;
          }
          return null;
        };
        return visit(el);
      },
      querySelectorAll(selector) {
        const results = [];
        const visit = (node) => {
          for (const child of node.childNodes) {
            if (
              selector === '.meeting-poll-option-row' &&
              child.className.includes('meeting-poll-option-row')
            ) {
              results.push(child);
            } else if (
              selector === '[data-timer-preset-ms]' &&
              child.dataset.timerPresetMs !== undefined
            ) {
              results.push(child);
            }
            visit(child);
          }
        };
        visit(el);
        return results;
      },
    };
    return el;
  }

  doc.body = makeEl('body', 'body');
  doc.activeElement = doc.body;
  return { doc, makeEl };
}

test('createPrivateZoneHudController reconciles poll option buttons in place and transfers focus across timer and poll transitions', () => {
  setLocale('en');
  const consejo = spots.find((s) => s.id === 'meeting-consejo');
  assert.ok(consejo);

  const { doc, makeEl } = createFocusAwareMeetingDom();
  const canvas = makeEl('canvas', 'world');
  const focusWorld = () => canvas.focus({ preventScroll: true });

  const slideReaderEl = makeEl('div', 'meeting-slide-reader');
  const timerToggleEl = makeEl('button', 'meeting-timer-toggle');
  const timerBodyEl = makeEl('div', 'meeting-timer-body');
  const timerDisplayEl = makeEl('span', 'meeting-timer-display');
  const timerStatusEl = makeEl('span', 'meeting-timer-status');
  const timerStartEl = makeEl('button', 'meeting-timer-start');
  const timerPauseEl = makeEl('button', 'meeting-timer-pause');
  const timerResetEl = makeEl('button', 'meeting-timer-reset');
  timerBodyEl.appendChild(timerStartEl);
  timerBodyEl.appendChild(timerPauseEl);
  timerBodyEl.appendChild(timerResetEl);

  const pollToggleEl = makeEl('button', 'meeting-poll-toggle');
  const pollBodyEl = makeEl('div', 'meeting-poll-body');
  const pollSummaryEl = makeEl('span', 'meeting-poll-summary');
  const pollActiveEl = makeEl('div', 'meeting-poll-active');
  const pollQuestionEl = makeEl('h2', 'meeting-poll-question');
  const pollStatusBadgeEl = makeEl('span', 'meeting-poll-status-badge');
  const pollMetaEl = makeEl('p', 'meeting-poll-meta');
  const pollOptionsEl = makeEl('div', 'meeting-poll-options');
  const pollCloseEl = makeEl('button', 'meeting-poll-close');
  const pollClearEl = makeEl('button', 'meeting-poll-clear');
  const pollNewEl = makeEl('button', 'meeting-poll-new');
  pollActiveEl.appendChild(pollQuestionEl);
  pollActiveEl.appendChild(pollStatusBadgeEl);
  pollActiveEl.appendChild(pollMetaEl);
  pollActiveEl.appendChild(pollOptionsEl);
  pollActiveEl.appendChild(pollCloseEl);
  pollActiveEl.appendChild(pollNewEl);
  pollActiveEl.appendChild(pollClearEl);

  const pollFormEl = makeEl('form', 'meeting-poll-form');
  const pollQuestionInputEl = makeEl('input', 'meeting-poll-question-input');
  const pollCancelEl = makeEl('button', 'meeting-poll-cancel');
  const pollSubmitEl = makeEl('button', 'meeting-poll-submit');
  pollFormEl.appendChild(pollQuestionInputEl);
  pollFormEl.appendChild(pollCancelEl);
  pollFormEl.appendChild(pollSubmitEl);

  pollBodyEl.appendChild(pollActiveEl);
  pollBodyEl.appendChild(pollFormEl);

  slideReaderEl.appendChild(timerToggleEl);
  slideReaderEl.appendChild(timerBodyEl);
  slideReaderEl.appendChild(pollToggleEl);
  slideReaderEl.appendChild(pollBodyEl);
  doc.body.appendChild(canvas);
  doc.body.appendChild(slideReaderEl);

  let activePoll = null;
  let activeTimer = createIdleMeetingTimer();
  let activePresenter = null;
  const now = 10_000;

  const controller = createPrivateZoneHudController({
    slideReaderEl,
    timerToggleEl,
    timerBodyEl,
    timerDisplayEl,
    timerStatusEl,
    timerStartEl,
    timerPauseEl,
    timerResetEl,
    pollToggleEl,
    pollBodyEl,
    pollSummaryEl,
    pollActiveEl,
    pollQuestionEl,
    pollStatusBadgeEl,
    pollMetaEl,
    pollOptionsEl,
    pollCloseEl,
    pollClearEl,
    pollNewEl,
    pollFormEl,
    pollQuestionInputEl,
    pollCancelEl,
    getSlide: (spotId) => ({
      spotId,
      index: 0,
      total: 4,
      title: 'Slide 1',
      bullets: [],
      footer: '1/4',
    }),
    getPresenter: () => activePresenter,
    getPoll: () => activePoll,
    getTimer: () => activeTimer,
    getSelfId: () => 'self-1',
    nowFn: () => now,
    setIntervalFn: () => 1,
    clearIntervalFn: () => {},
    focusWorld,
    t,
    localizeSpot,
    getZones: () => spots,
  });

  controller.sync({ x: consejo.x, north: consejo.north, floor: consejo.floor });

  // 1. Timer Start -> Pause -> Start -> Reset -> Start -> Presenter Lock -> Toggle
  controller.toggleTimerExpanded();
  assert.equal(timerStartEl.disabled, false);
  assert.equal(timerPauseEl.disabled, true);
  assert.equal(timerResetEl.disabled, true);

  timerStartEl.focus();
  activeTimer = {
    status: 'running',
    durationMs: 60_000,
    remainingMs: 60_000,
    endsAt: now + 60_000,
  };
  controller.syncTimer('meeting-consejo');
  assert.equal(timerStartEl.disabled, true);
  assert.equal(timerPauseEl.disabled, false);
  assert.equal(doc.activeElement, timerPauseEl);

  activeTimer = {
    status: 'paused',
    durationMs: 60_000,
    remainingMs: 45_000,
    endsAt: null,
  };
  controller.syncTimer('meeting-consejo');
  assert.equal(timerPauseEl.disabled, true);
  assert.equal(timerStartEl.disabled, false);
  assert.equal(doc.activeElement, timerStartEl);

  timerResetEl.focus();
  activeTimer = createIdleMeetingTimer();
  controller.syncTimer('meeting-consejo');
  assert.equal(timerResetEl.disabled, true);
  assert.equal(doc.activeElement, timerStartEl);

  // Remote presenter lock disables all timer buttons -> moves focus to #meeting-timer-toggle
  activePresenter = { presenterId: 'peer-2', presenterName: 'Mateo' };
  controller.syncPresenter('meeting-consejo');
  assert.equal(timerStartEl.disabled, true);
  assert.equal(doc.activeElement, timerToggleEl);
  activePresenter = null;
  controller.syncPresenter('meeting-consejo');

  // 2. Submitting poll form moves focus from #meeting-poll-submit to first enabled option button
  controller.togglePollExpanded();
  pollSubmitEl.focus();
  activePoll = {
    id: 'poll-1',
    question: 'Best cafe?',
    options: [
      { id: 'opt-0', label: 'Marigold', votes: 0 },
      { id: 'opt-1', label: 'Plaza', votes: 0 },
    ],
    totalVotes: 0,
    votesByPlayer: {},
    status: 'open',
    createdById: 'self-1',
    createdByName: 'Alma',
  };
  controller.syncPoll('meeting-consejo');
  const firstBtn = pollOptionsEl.childNodes[0];
  const secondBtn = pollOptionsEl.childNodes[1];
  assert.ok(firstBtn && secondBtn);
  assert.equal(doc.activeElement, firstBtn);

  // 3. Local & remote votes preserve exact DOM node identity and focus on the voted option button
  secondBtn.focus();
  activePoll = {
    ...activePoll,
    options: [
      { id: 'opt-0', label: 'Marigold', votes: 0 },
      { id: 'opt-1', label: 'Plaza', votes: 1 },
    ],
    totalVotes: 1,
    votesByPlayer: { 'self-1': 1 },
  };
  controller.syncPoll('meeting-consejo');
  assert.equal(pollOptionsEl.childNodes[1], secondBtn);
  assert.equal(doc.activeElement, secondBtn);
  assert.equal(secondBtn.getAttribute('aria-pressed'), 'true');
  assert.equal(secondBtn.childNodes[2].textContent, '1 (100%)');

  // Remote vote arrives while secondBtn is focused
  activePoll = {
    ...activePoll,
    options: [
      { id: 'opt-0', label: 'Marigold', votes: 1 },
      { id: 'opt-1', label: 'Plaza', votes: 1 },
    ],
    totalVotes: 2,
    votesByPlayer: { 'self-1': 1, 'peer-2': 0 },
  };
  controller.syncPoll('meeting-consejo');
  assert.equal(pollOptionsEl.childNodes[0], firstBtn);
  assert.equal(pollOptionsEl.childNodes[1], secondBtn);
  assert.equal(doc.activeElement, secondBtn);
  assert.equal(secondBtn.childNodes[2].textContent, '1 (50%)');

  // 4. Closing poll while focused on #meeting-poll-close moves focus to #meeting-poll-new
  pollCloseEl.focus();
  activePoll = { ...activePoll, status: 'closed' };
  controller.syncPoll('meeting-consejo');
  assert.equal(pollCloseEl.hidden, true);
  assert.equal(pollNewEl.hidden, false);
  assert.equal(doc.activeElement, pollNewEl);

  // 5. Opening new poll composer then canceling moves focus from #meeting-poll-cancel to #meeting-poll-new
  controller.setPollComposerOpen(true);
  assert.equal(pollFormEl.hidden, false);
  assert.equal(pollCancelEl.hidden, false);
  pollCancelEl.focus();
  controller.setPollComposerOpen(false);
  assert.equal(pollFormEl.hidden, true);
  assert.equal(doc.activeElement, pollNewEl);

  // 6. Clearing poll while focused on #meeting-poll-clear moves focus to #meeting-poll-question-input
  pollClearEl.focus();
  activePoll = null;
  controller.syncPoll('meeting-consejo');
  assert.equal(pollActiveEl.hidden, true);
  assert.equal(pollFormEl.hidden, false);
  assert.equal(doc.activeElement, pollQuestionInputEl);

  // 7. Collapsing #meeting-poll-body while focused inside moves focus to #meeting-poll-toggle
  controller.togglePollExpanded();
  assert.equal(pollBodyEl.hidden, true);
  assert.equal(doc.activeElement, pollToggleEl);
});

test('createPrivateMeetingRuntime transfers focus when removing poll option rows', () => {
  setLocale('en');
  const consejo = spots.find((s) => s.id === 'meeting-consejo');
  assert.ok(consejo);

  const { doc, makeEl } = createFocusAwareMeetingDom();
  const elements = new Map();
  const reg = (el) => {
    if (el.id) elements.set(el.id, el);
    return el;
  };

  const slideReaderEl = reg(makeEl('div', 'meeting-slide-reader'));
  const pollToggleEl = reg(makeEl('button', 'meeting-poll-toggle'));
  const pollBodyEl = reg(makeEl('div', 'meeting-poll-body'));
  const pollFormEl = reg(makeEl('form', 'meeting-poll-form'));
  const pollQuestionInputEl = reg(makeEl('input', 'meeting-poll-question-input'));
  const pollAddOptionEl = reg(makeEl('button', 'meeting-poll-add-option'));
  const pollCancelEl = reg(makeEl('button', 'meeting-poll-cancel'));
  const pollSubmitEl = reg(makeEl('button', 'meeting-poll-submit'));
  const pollErrorEl = reg(makeEl('p', 'meeting-poll-error'));

  const rows = [0, 1, 2, 3].map((slot) => {
    const row = makeEl('div');
    row.className = 'meeting-poll-option-row';
    row.hidden = slot >= 2;
    const label = makeEl('label');
    const input = makeEl('input', `meeting-poll-option-${slot}`);
    row.appendChild(label);
    row.appendChild(input);
    if (slot >= 2) {
      const removeBtn = makeEl('button');
      removeBtn.dataset.removeOption = String(slot);
      row.appendChild(removeBtn);
    }
    pollFormEl.appendChild(row);
    return row;
  });

  pollFormEl.appendChild(pollQuestionInputEl);
  pollFormEl.appendChild(pollAddOptionEl);
  pollFormEl.appendChild(pollCancelEl);
  pollFormEl.appendChild(pollSubmitEl);
  pollFormEl.appendChild(pollErrorEl);
  pollBodyEl.appendChild(pollFormEl);
  slideReaderEl.appendChild(pollToggleEl);
  slideReaderEl.appendChild(pollBodyEl);
  doc.body.appendChild(slideReaderEl);

  const runtime = createPrivateMeetingRuntime({
    mountSlideReader: () => slideReaderEl,
    getElementById: (id) => elements.get(id) ?? null,
    getActiveZone: () => consejo,
    getWorld: () => ({
      getMeetingSlide: (spotId) => ({
        spotId,
        index: 0,
        total: 4,
        title: 'Slide 1',
        bullets: [],
        footer: '1/4',
      }),
    }),
    t,
    localizeSpot,
  });

  runtime.setActiveZone(consejo);
  runtime.controller.togglePollExpanded();

  // Add option 3 (slot 2) and option 4 (slot 3); pollAddOptionEl hides at max options
  pollAddOptionEl.focus();
  pollAddOptionEl.click();
  assert.equal(rows[2].hidden, false);
  pollAddOptionEl.focus();
  pollAddOptionEl.click();
  assert.equal(rows[3].hidden, false);
  assert.equal(pollAddOptionEl.hidden, true);
  assert.notEqual(doc.activeElement, doc.body);

  // Removing option 4 while focused on its remove button moves focus to option 3's input
  const removeBtn3 = rows[3].querySelector('button[data-remove-option]');
  const input2 = rows[2].querySelector('input');
  removeBtn3.focus();
  removeBtn3.click();
  assert.equal(rows[3].hidden, true);
  assert.equal(pollAddOptionEl.hidden, false);
  assert.equal(doc.activeElement, input2);

  // Removing option 3 while focused on its remove button moves focus to option 2's input
  const removeBtn2 = rows[2].querySelector('button[data-remove-option]');
  const input1 = rows[1].querySelector('input');
  removeBtn2.focus();
  removeBtn2.click();
  assert.equal(rows[2].hidden, true);
  assert.equal(doc.activeElement, input1);
});

test('validatePollDraft flags and formatMeetingPollMarkdown handle single-select, multi-select, anonymous, and zero-vote polls', () => {
  const defaultFlags = validatePollDraft({
    question: 'Pick a slot',
    options: ['10am', '2pm'],
  });
  assert.equal(defaultFlags.ok, true);
  assert.equal(defaultFlags.allowMultiple, false);
  assert.equal(defaultFlags.anonymous, false);

  const customFlags = validatePollDraft({
    question: 'Which retro topics?',
    options: ['Deploy speed', 'On-call', 'Flaky tests'],
    allowMultiple: true,
    anonymous: true,
  });
  assert.equal(customFlags.ok, true);
  assert.equal(customFlags.allowMultiple, true);
  assert.equal(customFlags.anonymous, true);

  const mdMultiAnon = formatMeetingPollMarkdown({
    spotName: 'Casa del Consejo',
    poll: {
      question: 'Which sprint retro topics should we cover first?',
      status: 'open',
      allowMultiple: true,
      anonymous: true,
      totalVoters: 6,
      totalVotes: 12,
      createdByName: 'Mina',
      options: [
        { label: 'Deployment speed', votes: 4 },
        { label: 'On-call handoffs', votes: 5 },
        { label: 'Test flakiness', votes: 2 },
        { label: 'Design review cadence', votes: 1 },
      ],
    },
  });
  assert.ok(mdMultiAnon.includes('# Casa del Consejo'));
  assert.ok(mdMultiAnon.includes('## Which sprint retro topics should we cover first?'));
  assert.ok(mdMultiAnon.includes('Open · 6 voters · Multi-select · Anonymous · by Mina'));
  assert.ok(mdMultiAnon.includes('- Deployment speed: 4 (67%)'));
  assert.ok(mdMultiAnon.includes('- On-call handoffs: 5 (83%)'));
  assert.ok(mdMultiAnon.includes('- Test flakiness: 2 (33%)'));
  assert.ok(mdMultiAnon.includes('- Design review cadence: 1 (17%)'));

  const mdZero = formatMeetingPollMarkdown({
    poll: {
      question: 'Empty poll?',
      status: 'closed',
      allowMultiple: true,
      anonymous: false,
      totalVoters: 0,
      totalVotes: 0,
      options: [
        { label: 'Yes', votes: 0 },
        { label: 'No', votes: 0 },
      ],
    },
  });
  assert.ok(mdZero.includes('Closed · 0 voters · Multi-select'));
  assert.ok(mdZero.includes('- Yes: 0 (0%)'));
  assert.ok(mdZero.includes('- No: 0 (0%)'));
  assert.equal(formatMeetingPollMarkdown({ poll: null }), '');
});

test('meeting_poll supports multi-select toggling and deletes voter entry when unvoting last option', async (testCtx) => {
  const { origin } = await startRoomServer(testCtx, { teleportIntervalMs: 0 });
  const a = await joinRoomClient(testCtx, origin, 'Alma');
  const b = await joinRoomClient(testCtx, origin, 'Beto');

  await teleportToSpot(a, 'meeting-consejo');
  await teleportToSpot(b, 'meeting-consejo');

  a.send({
    type: 'meeting_poll',
    action: 'create',
    spotId: 'meeting-consejo',
    question: 'Available days?',
    options: ['Mon', 'Tue', 'Wed'],
    allowMultiple: true,
    anonymous: false,
  });
  const createdA = await a.nextPacket('meeting_poll');
  const createdB = await b.nextPacket('meeting_poll');
  assert.equal(createdA.poll.allowMultiple, true);
  assert.equal(createdA.poll.anonymous, false);
  assert.equal(createdA.poll.totalVoters, 0);
  assert.deepEqual(createdA.poll.selfVotes, []);
  assert.deepEqual(createdB.poll, createdA.poll);

  // Alma toggles options 0 and 1 on.
  a.send({ type: 'meeting_poll', action: 'vote', spotId: 'meeting-consejo', optionIndex: 0 });
  const voteA1 = await a.nextPacket('meeting_poll');
  const voteB1 = await b.nextPacket('meeting_poll');
  assert.equal(voteA1.poll.totalVoters, 1);
  assert.equal(voteA1.poll.totalVotes, 1);
  assert.deepEqual(voteA1.poll.selfVotes, [0]);
  assert.deepEqual(voteB1.poll.selfVotes, []);

  a.send({ type: 'meeting_poll', action: 'vote', spotId: 'meeting-consejo', optionIndex: 1 });
  const voteA2 = await a.nextPacket('meeting_poll');
  await b.nextPacket('meeting_poll');
  assert.equal(voteA2.poll.totalVoters, 1);
  assert.equal(voteA2.poll.totalVotes, 2);
  assert.deepEqual(voteA2.poll.selfVotes, [0, 1]);
  assert.deepEqual(voteA2.poll.votesByPlayer[a.welcome.self.id], [0, 1]);

  // Beto toggles option 1 on.
  b.send({ type: 'meeting_poll', action: 'vote', spotId: 'meeting-consejo', optionIndex: 1 });
  const voteA3 = await a.nextPacket('meeting_poll');
  const voteB3 = await b.nextPacket('meeting_poll');
  assert.equal(voteA3.poll.totalVoters, 2);
  assert.equal(voteA3.poll.totalVotes, 3);
  assert.equal(voteA3.poll.options[1].votes, 2);
  assert.deepEqual(voteA3.poll.selfVotes, [0, 1]);
  assert.deepEqual(voteB3.poll.selfVotes, [1]);

  // Alma unvotes option 0, then unvotes option 1 (last option) -> totalVoters drops to 1.
  await delay(420);
  a.send({ type: 'meeting_poll', action: 'vote', spotId: 'meeting-consejo', optionIndex: 0 });
  const unvoteA1 = await a.nextPacket('meeting_poll');
  await b.nextPacket('meeting_poll');
  assert.equal(unvoteA1.poll.totalVoters, 2);
  assert.deepEqual(unvoteA1.poll.selfVotes, [1]);

  a.send({ type: 'meeting_poll', action: 'vote', spotId: 'meeting-consejo', optionIndex: 1 });
  const unvoteA2 = await a.nextPacket('meeting_poll');
  await b.nextPacket('meeting_poll');
  assert.equal(unvoteA2.poll.totalVoters, 1);
  assert.equal(unvoteA2.poll.totalVotes, 1);
  assert.deepEqual(unvoteA2.poll.selfVotes, []);
  assert.equal(Object.hasOwn(unvoteA2.poll.votesByPlayer, a.welcome.self.id), false);
});

test('meeting_poll anonymous mode redacts votesByPlayer and actor identity across vote, welcome, and disconnect events', async (testCtx) => {
  const { origin } = await startRoomServer(testCtx, { teleportIntervalMs: 0 });
  const a = await joinRoomClient(testCtx, origin, 'Alma');
  const b = await joinRoomClient(testCtx, origin, 'Beto');

  await teleportToSpot(a, 'meeting-consejo');
  await teleportToSpot(b, 'meeting-consejo');

  a.send({
    type: 'meeting_poll',
    action: 'create',
    spotId: 'meeting-consejo',
    question: 'Candid feedback?',
    options: ['Great', 'Needs work'],
    allowMultiple: true,
    anonymous: true,
  });
  const createdA = await a.nextPacket('meeting_poll');
  const createdB = await b.nextPacket('meeting_poll');
  assert.equal(createdA.poll.anonymous, true);
  assert.equal(Object.hasOwn(createdA.poll, 'votesByPlayer'), false);
  assert.equal(Object.hasOwn(createdB.poll, 'votesByPlayer'), false);
  assert.equal(createdA.actorId, a.welcome.self.id);

  // Alma votes: neither Alma nor Beto sees actorId/actorName or votesByPlayer; only Alma gets selfVotes=[0].
  a.send({ type: 'meeting_poll', action: 'vote', spotId: 'meeting-consejo', optionIndex: 0 });
  const voteA = await a.nextPacket('meeting_poll');
  const voteB = await b.nextPacket('meeting_poll');
  assert.equal(Object.hasOwn(voteA, 'actorId'), false);
  assert.equal(Object.hasOwn(voteA, 'actorName'), false);
  assert.equal(Object.hasOwn(voteB, 'actorId'), false);
  assert.equal(Object.hasOwn(voteB, 'actorName'), false);
  assert.equal(Object.hasOwn(voteA.poll, 'votesByPlayer'), false);
  assert.equal(Object.hasOwn(voteB.poll, 'votesByPlayer'), false);
  assert.deepEqual(voteA.poll.selfVotes, [0]);
  assert.deepEqual(voteB.poll.selfVotes, []);

  // Beto votes: Beto gets selfVotes=[1], Alma keeps selfVotes=[0].
  b.send({ type: 'meeting_poll', action: 'vote', spotId: 'meeting-consejo', optionIndex: 1 });
  const voteA2 = await a.nextPacket('meeting_poll');
  const voteB2 = await b.nextPacket('meeting_poll');
  assert.deepEqual(voteA2.poll.selfVotes, [0]);
  assert.deepEqual(voteB2.poll.selfVotes, [1]);
  assert.equal(voteA2.poll.totalVoters, 2);

  // Late joiner receives redacted anonymous poll in welcome.
  const observer = await joinRoomClient(testCtx, origin, 'Clara');
  const welcomePoll = observer.welcome.meetingPolls['meeting-consejo'];
  assert.equal(welcomePoll.anonymous, true);
  assert.equal(welcomePoll.totalVoters, 2);
  assert.deepEqual(welcomePoll.selfVotes, []);
  assert.equal(Object.hasOwn(welcomePoll, 'votesByPlayer'), false);

  // When Alma disconnects on an open anonymous poll, her ballot is retained with no correlated poll broadcast.
  a.ws.close();
  await once(a.ws, 'close');
  await b.nextPacket((p) => p.type === 'leave' && p.id === a.welcome.self.id);
  await observer.nextPacket((p) => p.type === 'leave' && p.id === a.welcome.self.id);
  await b.expectNone('meeting_poll');
  await observer.expectNone('meeting_poll');

  // Newly joining observer still sees both cast ballots with no votesByPlayer disclosure.
  const lateJoiner = await joinRoomClient(testCtx, origin, 'Diego');
  const retainedPoll = lateJoiner.welcome.meetingPolls['meeting-consejo'];
  assert.equal(retainedPoll.anonymous, true);
  assert.equal(retainedPoll.totalVoters, 2);
  assert.equal(retainedPoll.totalVotes, 2);
  assert.equal(retainedPoll.options[0].votes, 1);
  assert.equal(retainedPoll.options[1].votes, 1);
  assert.deepEqual(retainedPoll.selfVotes, []);
  assert.equal(Object.hasOwn(retainedPoll, 'votesByPlayer'), false);

  // Closing the poll preserves all retained ballots and keeps Beto's selfVotes intact.
  b.send({ type: 'meeting_poll', action: 'close', spotId: 'meeting-consejo' });
  const closedB = await b.nextPacket('meeting_poll');
  assert.equal(closedB.action, 'close');
  assert.equal(closedB.poll.status, 'closed');
  assert.equal(closedB.poll.totalVoters, 2);
  assert.equal(closedB.poll.options[0].votes, 1);
  assert.equal(closedB.poll.options[1].votes, 1);
  assert.deepEqual(closedB.poll.selfVotes, [1]);
  assert.equal(Object.hasOwn(closedB.poll, 'votesByPlayer'), false);
});

test('meeting_poll anonymous mode retains votes when a voter is kicked and compacts departed ballots under churn', async (testCtx) => {
  const { origin } = await startRoomServer(testCtx, {
    teleportIntervalMs: 0,
    joinRateIntervalMs: 0,
    maxPlayersPerIp: 32,
  });

  const roomId = 'anon-kick-churn';
  const host = await joinRoomClient(testCtx, origin, 'Host', { roomId });
  const voter = await joinRoomClient(testCtx, origin, 'Voter', { roomId });
  const observer = await joinRoomClient(testCtx, origin, 'Observer', { roomId });

  await teleportToSpot(host, 'meeting-consejo');
  await teleportToSpot(voter, 'meeting-consejo');
  await teleportToSpot(observer, 'meeting-consejo');

  host.send({
    type: 'meeting_poll',
    action: 'create',
    spotId: 'meeting-consejo',
    question: 'Feedback?',
    options: ['Alpha', 'Beta', 'Gamma'],
    allowMultiple: true,
    anonymous: true,
  });
  const created = await host.nextPacket('meeting_poll');
  await voter.nextPacket('meeting_poll');
  await observer.nextPacket('meeting_poll');

  // Host votes option 0; voter votes options 1 and 2.
  host.send({
    type: 'meeting_poll',
    action: 'vote',
    spotId: 'meeting-consejo',
    optionIndex: 0,
    pollId: created.poll.id,
  });
  await host.nextPacket('meeting_poll');
  await voter.nextPacket('meeting_poll');
  await observer.nextPacket('meeting_poll');

  voter.send({
    type: 'meeting_poll',
    action: 'vote',
    spotId: 'meeting-consejo',
    optionIndex: 1,
    pollId: created.poll.id,
  });
  await host.nextPacket('meeting_poll');
  await voter.nextPacket('meeting_poll');
  await observer.nextPacket('meeting_poll');

  voter.send({
    type: 'meeting_poll',
    action: 'vote',
    spotId: 'meeting-consejo',
    optionIndex: 2,
    pollId: created.poll.id,
  });
  await host.nextPacket('meeting_poll');
  await voter.nextPacket('meeting_poll');
  const beforeKick = await observer.nextPacket('meeting_poll');
  assert.deepEqual(
    beforeKick.poll.options.map((opt) => opt.votes),
    [1, 1, 1],
  );
  assert.equal(beforeKick.poll.totalVoters, 2);

  // Kicking voter emits leave without any correlated meeting_poll vote update.
  host.send({ type: 'kick', targetId: voter.welcome.self.id });
  await observer.nextPacket((p) => p.type === 'leave' && p.id === voter.welcome.self.id);
  await host.nextPacket((p) => p.type === 'leave' && p.id === voter.welcome.self.id);
  await observer.expectNone('meeting_poll');
  await host.expectNone('meeting_poll');

  // Churn 28 more join-vote-leave cycles (> ROOM_CAPACITY) in a fresh public room to verify compaction.
  const churnHost = await joinRoomClient(testCtx, origin, 'ChurnHost');
  await teleportToSpot(churnHost, 'meeting-consejo');
  churnHost.send({
    type: 'meeting_poll',
    action: 'create',
    spotId: 'meeting-consejo',
    question: 'Churn poll?',
    options: ['Yes', 'No'],
    anonymous: true,
  });
  const churnCreated = await churnHost.nextPacket('meeting_poll');

  churnHost.send({
    type: 'meeting_poll',
    action: 'vote',
    spotId: 'meeting-consejo',
    optionIndex: 0,
    pollId: churnCreated.poll.id,
  });
  await churnHost.nextPacket('meeting_poll');

  for (let i = 0; i < 28; i += 1) {
    const tempVoter = await joinRoomClient(testCtx, origin, `Anon-${i}`);
    await teleportToSpot(tempVoter, 'meeting-consejo');
    tempVoter.send({
      type: 'meeting_poll',
      action: 'vote',
      spotId: 'meeting-consejo',
      optionIndex: 1,
      pollId: churnCreated.poll.id,
    });
    const afterVote = await churnHost.nextPacket('meeting_poll');
    assert.equal(afterVote.poll.totalVoters, i + 2);
    assert.equal(afterVote.poll.options[1].votes, i + 1);

    tempVoter.ws.close();
    await once(tempVoter.ws, 'close');
    await churnHost.nextPacket((p) => p.type === 'leave' && p.id === tempVoter.welcome.self.id);
  }
  await churnHost.expectNone('meeting_poll');

  // Active member joining after > ROOM_CAPACITY departed ballots is not blocked from voting.
  const activeVoter = await joinRoomClient(testCtx, origin, 'ActiveAfterChurn');
  await teleportToSpot(activeVoter, 'meeting-consejo');
  activeVoter.send({
    type: 'meeting_poll',
    action: 'vote',
    spotId: 'meeting-consejo',
    optionIndex: 0,
    pollId: churnCreated.poll.id,
  });
  const afterActiveVote = await activeVoter.nextPacket('meeting_poll');
  assert.equal(afterActiveVote.poll.totalVoters, 30);
  assert.equal(afterActiveVote.poll.totalVotes, 30);
  assert.equal(afterActiveVote.poll.options[0].votes, 2);
  assert.equal(afterActiveVote.poll.options[1].votes, 28);
  assert.deepEqual(afterActiveVote.poll.selfVotes, [0]);
  assert.equal(Object.hasOwn(afterActiveVote.poll, 'votesByPlayer'), false);
});

test('meeting poll HUD renders multi-select/anonymous UI, submits mode flags, resets toggles, and copies Markdown with failure guard', async () => {
  setLocale('en');
  const consejo = spots.find((s) => s.id === 'meeting-consejo');
  assert.ok(consejo);

  const elements = new Map();
  const fakeDoc = {
    activeElement: null,
    createElement(tag) {
      const node = createFakeElement(tag);
      node.ownerDocument = fakeDoc;
      return node;
    },
  };
  function reg(id, tag = 'div') {
    const el = fakeDoc.createElement(tag);
    el.id = id;
    elements.set(id, el);
    return el;
  }

  const slideReaderEl = reg('meeting-slide-reader', 'div');
  reg('meeting-poll-toggle', 'button');
  reg('meeting-poll-body', 'div');
  reg('meeting-poll-summary', 'span');
  const pollActiveEl = reg('meeting-poll-active', 'div');
  const pollQuestionEl = reg('meeting-poll-question', 'h2');
  const pollStatusBadgeEl = reg('meeting-poll-status-badge', 'span');
  const pollMetaEl = reg('meeting-poll-meta', 'p');
  const pollOptionsEl = reg('meeting-poll-options', 'div');
  const pollPrivacyNoteEl = reg('meeting-poll-privacy-note', 'p');
  const pollCopyEl = reg('meeting-poll-copy', 'button');
  reg('meeting-poll-close', 'button');
  reg('meeting-poll-clear', 'button');
  reg('meeting-poll-new', 'button');
  const pollFormEl = reg('meeting-poll-form', 'form');
  reg('meeting-poll-question-input', 'input');
  const pollMultiSelectEl = reg('meeting-poll-multiselect', 'input');
  pollMultiSelectEl.checked = false;
  const pollAnonymousEl = reg('meeting-poll-anonymous', 'input');
  pollAnonymousEl.checked = false;
  reg('meeting-poll-add-option', 'button');
  reg('meeting-poll-cancel', 'button');
  reg('meeting-poll-submit', 'button');
  reg('meeting-poll-error', 'p');

  const optionInputs = [0, 1].map((idx) => {
    const input = reg(`meeting-poll-option-${idx}`, 'input');
    const row = fakeDoc.createElement('div');
    row.className = 'meeting-poll-option-row';
    row.hidden = false;
    row.querySelector = (sel) => (sel === 'input' ? input : null);
    return { row, input };
  });
  pollFormEl.querySelectorAll = (sel) =>
    sel === '.meeting-poll-option-row' ? optionInputs.map((entry) => entry.row) : [];

  const sentActions = [];
  const toasts = [];
  let copiedMarkdown = '';
  let failCopy = false;

  const runtime = createPrivateMeetingRuntime({
    mountSlideReader: () => slideReaderEl,
    getElementById: (id) => elements.get(id) ?? null,
    getActiveZone: () => consejo,
    getSelf: () => ({
      id: 'self-1',
      name: 'Mina',
      x: consejo.x,
      north: consejo.north,
      floor: consejo.floor,
    }),
    getWorld: () => ({
      getMeetingSlide: (spotId) => ({
        spotId,
        index: 0,
        total: 4,
        title: 'Slide 1',
        bullets: [],
        footer: '1/4',
      }),
    }),
    triggerMeetingPollAction: (spotId, payload) => {
      sentActions.push({ spotId, payload });
      return true;
    },
    copyText: (text) => {
      if (failCopy) return Promise.reject(new Error('Clipboard denied'));
      copiedMarkdown = text;
      return Promise.resolve();
    },
    showToast: (title, detail) => toasts.push({ title, detail }),
    t,
    localizeSpot,
  });

  runtime.setActiveZone(consejo);

  // Hydrate an active multi-select anonymous poll and verify rendering + percentages + copy.
  runtime.hydrateWelcomeSnapshot({
    meetingPolls: {
      'meeting-consejo': {
        id: 'poll-ma-1',
        question: 'Which sprint retro topics?',
        options: [
          { id: 'opt-0', label: 'Deployment speed', votes: 4 },
          { id: 'opt-1', label: 'On-call handoffs', votes: 5 },
          { id: 'opt-2', label: 'Test flakiness', votes: 2 },
        ],
        allowMultiple: true,
        anonymous: true,
        totalVotes: 11,
        totalVoters: 6,
        selfVotes: [0, 1],
        status: 'open',
        createdById: 'self-1',
        createdByName: 'Mina',
      },
    },
  });
  runtime.controller.sync({ x: consejo.x, north: consejo.north, floor: consejo.floor });

  assert.equal(pollActiveEl.hidden, false);
  assert.equal(pollQuestionEl.textContent, 'Which sprint retro topics?');
  assert.equal(pollStatusBadgeEl.textContent, 'Open');
  assert.equal(pollMetaEl.textContent, '6 voters · Multi-select · Anonymous · by Mina');
  assert.equal(pollPrivacyNoteEl.hidden, false);
  assert.equal(pollPrivacyNoteEl.textContent, t('meeting.pollAnonymousNote'));
  assert.equal(pollOptionsEl.dataset.multiselect, 'true');
  assert.equal(pollOptionsEl.children[0].getAttribute('aria-pressed'), 'true');
  assert.equal(pollOptionsEl.children[1].getAttribute('aria-pressed'), 'true');
  assert.equal(pollOptionsEl.children[2].getAttribute('aria-pressed'), 'false');
  assert.equal(pollOptionsEl.children[0].children[2].textContent, '4 (67%)');
  assert.equal(pollOptionsEl.children[1].children[2].textContent, '5 (83%)');
  assert.equal(pollOptionsEl.children[2].children[2].textContent, '2 (33%)');

  // Copy results succeeds and shows toast.
  pollCopyEl.click();
  await delay(10);
  assert.ok(copiedMarkdown.includes('## Which sprint retro topics?'));
  assert.ok(copiedMarkdown.includes('Multi-select · Anonymous'));
  assert.ok(copiedMarkdown.includes('- Deployment speed: 4 (67%)'));
  assert.equal(toasts.at(-1)?.detail, t('meeting.pollCopiedToast'));

  // Copy results failure shows failure toast without clearing active poll.
  failCopy = true;
  pollCopyEl.click();
  await delay(10);
  assert.equal(toasts.at(-1)?.detail, t('meeting.pollCopyFailedToast'));
  assert.equal(pollActiveEl.hidden, false);
  assert.equal(pollQuestionEl.textContent, 'Which sprint retro topics?');
  assert.equal(sentActions.length, 0);
});

test('meeting poll form submit sends allowMultiple and anonymous flags and resets both checkboxes', () => {
  setLocale('en');
  const consejo = spots.find((s) => s.id === 'meeting-consejo');
  assert.ok(consejo);

  const elements = new Map();
  let formSubmitHandler = null;
  function makeFormEl(id, tag = 'div') {
    const el = createFakeElement(tag);
    el.id = id;
    const origAdd = el.addEventListener;
    el.addEventListener = (type, fn) => {
      if (id === 'meeting-poll-form' && type === 'submit') {
        formSubmitHandler = fn;
      }
      origAdd(type, fn);
    };
    elements.set(id, el);
    return el;
  }

  const slideReaderEl = makeFormEl('meeting-slide-reader', 'div');
  const pollFormEl = makeFormEl('meeting-poll-form', 'form');
  const pollQuestionInputEl = makeFormEl('meeting-poll-question-input', 'input');
  const pollMultiSelectEl = makeFormEl('meeting-poll-multiselect', 'input');
  pollMultiSelectEl.checked = false;
  const pollAnonymousEl = makeFormEl('meeting-poll-anonymous', 'input');
  pollAnonymousEl.checked = false;
  makeFormEl('meeting-poll-add-option', 'button');
  makeFormEl('meeting-poll-cancel', 'button');
  makeFormEl('meeting-poll-submit', 'button');
  makeFormEl('meeting-poll-error', 'p');

  const optionInputs = [0, 1].map((idx) => {
    const input = makeFormEl(`meeting-poll-option-${idx}`, 'input');
    const row = createFakeElement('div');
    row.className = 'meeting-poll-option-row';
    row.hidden = false;
    row.querySelector = (sel) => (sel === 'input' ? input : null);
    return { row, input };
  });
  pollFormEl.querySelectorAll = (sel) =>
    sel === '.meeting-poll-option-row' ? optionInputs.map((entry) => entry.row) : [];

  const sentActions = [];
  const runtime = createPrivateMeetingRuntime({
    mountSlideReader: () => slideReaderEl,
    getElementById: (id) => elements.get(id) ?? null,
    getActiveZone: () => consejo,
    getWorld: () => ({
      getMeetingSlide: (spotId) => ({
        spotId,
        index: 0,
        total: 4,
        title: 'Slide 1',
        bullets: [],
        footer: '1/4',
      }),
    }),
    triggerMeetingPollAction: (spotId, payload) => {
      sentActions.push({ spotId, payload });
      return true;
    },
    t,
    localizeSpot,
  });

  runtime.setActiveZone(consejo);
  assert.ok(typeof formSubmitHandler === 'function');

  pollQuestionInputEl.value = 'Best meeting time?';
  optionInputs[0].input.value = 'Morning';
  optionInputs[1].input.value = 'Afternoon';
  pollMultiSelectEl.checked = true;
  pollAnonymousEl.checked = true;

  formSubmitHandler({ preventDefault() {} });

  assert.equal(sentActions.length, 1);
  assert.deepEqual(sentActions[0], {
    spotId: 'meeting-consejo',
    payload: {
      action: 'create',
      question: 'Best meeting time?',
      options: ['Morning', 'Afternoon'],
      allowMultiple: true,
      anonymous: true,
    },
  });
  assert.equal(pollMultiSelectEl.checked, false);
  assert.equal(pollAnonymousEl.checked, false);
  assert.equal(pollQuestionInputEl.value, '');
});

test('MEETING_SLIDE_READER_HTML places #meeting-lock-banner between tabs and panels and includes #meeting-poll-empty', () => {
  const tabsIdx = MEETING_SLIDE_READER_HTML.indexOf('id="meeting-drawer-tabs"');
  const bannerIdx = MEETING_SLIDE_READER_HTML.indexOf('id="meeting-lock-banner"');
  const slideBodyIdx = MEETING_SLIDE_READER_HTML.indexOf('id="meeting-slide-body"');
  const pollBodyIdx = MEETING_SLIDE_READER_HTML.indexOf('id="meeting-poll-body"');
  const pollEmptyIdx = MEETING_SLIDE_READER_HTML.indexOf('id="meeting-poll-empty"');
  const pollActiveIdx = MEETING_SLIDE_READER_HTML.indexOf('id="meeting-poll-active"');

  assert.ok(tabsIdx >= 0 && bannerIdx > tabsIdx && slideBodyIdx > bannerIdx);
  assert.ok(pollBodyIdx >= 0 && pollEmptyIdx > pollBodyIdx && pollActiveIdx > pollEmptyIdx);
  assert.match(MEETING_SLIDE_READER_HTML, /id="meeting-lock-banner-text"/);
  assert.match(MEETING_SLIDE_READER_HTML, /id="meeting-poll-empty-title"/);
  assert.match(MEETING_SLIDE_READER_HTML, /id="meeting-poll-empty-detail"/);
  assert.doesNotMatch(MEETING_SLIDE_READER_HTML, /id="meeting-notes-lock-notice"/);
  assert.doesNotMatch(MEETING_SLIDE_READER_HTML, /id="meeting-board-lock-notice"/);
});

test('shared lock banner and Poll empty state synchronize across tabs, poll launch, unlock, and locale refresh', () => {
  setLocale('en');
  const { byId, getElementById } = createRuntimeTestDom();
  const extraIds = [
    'meeting-lock-banner',
    'meeting-lock-banner-text',
    'meeting-poll-empty',
    'meeting-poll-empty-title',
    'meeting-poll-empty-detail',
    'meeting-board-toggle',
    'meeting-board-body',
  ];
  for (const id of extraIds) {
    const el = {
      id,
      hidden: id !== 'meeting-board-toggle',
      disabled: false,
      textContent: '',
      dataset: {},
      attributes: new Map(),
      listeners: new Map(),
      setAttribute(name, value) {
        this.attributes.set(name, String(value));
      },
      getAttribute(name) {
        return this.attributes.get(name) ?? null;
      },
      addEventListener(type, fn) {
        const list = this.listeners.get(type) ?? [];
        list.push(fn);
        this.listeners.set(type, list);
      },
      dispatchEvent(evt) {
        for (const fn of this.listeners.get(evt.type) ?? []) fn(evt);
      },
      click() {
        this.dispatchEvent({ type: 'click', preventDefault() {} });
      },
      focus() {},
      querySelector() {
        return null;
      },
      querySelectorAll() {
        return [];
      },
    };
    byId.set(id, el);
  }

  const consejo = spots.find((s) => s.id === 'meeting-consejo');
  let isHost = false;
  const runtime = createPrivateMeetingRuntime({
    mountSlideReader: () => byId.get('meeting-slide-reader'),
    getElementById,
    getSelf: () => ({
      id: 'self-1',
      name: 'Mina',
      x: consejo.x,
      north: consejo.north,
      floor: consejo.floor,
    }),
    getIsRoomHost: () => isHost,
    getActiveZone: () => consejo,
    getWorld: () => ({
      getMeetingSlide: (spotId) => ({
        spotId,
        index: 0,
        total: 4,
        title: 'Slide 1',
        bullets: [],
        footer: '1/4',
      }),
    }),
    t,
    localizeSpot,
  });

  runtime.setActiveZone(consejo);

  // Another user claims presenter lock while all tabs are collapsed -> banner stays hidden.
  runtime.applyPacket({
    type: 'meeting_presenter',
    spotId: consejo.id,
    presenterId: 'other-1',
    presenterName: 'Alma',
  });
  assert.equal(byId.get('meeting-lock-banner').hidden, true);

  // Opening Poll tab with no active poll shows shared banner and Poll empty state (not blank).
  byId.get('meeting-poll-toggle').click();
  assert.equal(byId.get('meeting-poll-body').hidden, false);
  assert.equal(byId.get('meeting-lock-banner').hidden, false);
  assert.equal(byId.get('meeting-lock-banner').dataset.tab, 'poll');
  assert.match(byId.get('meeting-lock-banner-text').textContent, /Alma/);
  assert.match(byId.get('meeting-lock-banner-text').textContent, /polls/i);
  assert.equal(byId.get('meeting-poll-empty').hidden, false);
  assert.equal(byId.get('meeting-poll-empty-title').textContent, t('meeting.pollEmptyTitle'));
  assert.match(byId.get('meeting-poll-empty-detail').textContent, /Alma/);
  assert.equal(byId.get('meeting-poll-form').hidden, true);
  assert.equal(byId.get('meeting-poll-active').hidden, true);

  // Switching to Timer, Slides, Notes, and Board updates banner copy per tab.
  byId.get('meeting-timer-toggle').click();
  assert.equal(byId.get('meeting-lock-banner').hidden, false);
  assert.equal(byId.get('meeting-lock-banner').dataset.tab, 'timer');
  assert.match(byId.get('meeting-lock-banner-text').textContent, /timer/i);
  assert.equal(byId.get('meeting-timer-start').disabled, true);

  byId.get('meeting-slide-toggle').click();
  assert.equal(byId.get('meeting-lock-banner').dataset.tab, 'slide');
  assert.match(byId.get('meeting-lock-banner-text').textContent, /slides/i);

  byId.get('meeting-notes-toggle').click();
  assert.equal(byId.get('meeting-lock-banner').dataset.tab, 'notes');
  assert.match(byId.get('meeting-lock-banner-text').textContent, /Notes are read-only/);

  byId.get('meeting-board-toggle').click();
  assert.equal(byId.get('meeting-lock-banner').dataset.tab, 'board');
  assert.match(byId.get('meeting-lock-banner-text').textContent, /Board is read-only/);

  isHost = true;
  runtime.syncPresenter(consejo.id);
  assert.match(byId.get('meeting-lock-banner-text').textContent, /host/i);
  isHost = false;
  runtime.syncPresenter(consejo.id);

  // Collapsing the active tab hides the shared banner.
  byId.get('meeting-board-toggle').click();
  assert.equal(byId.get('meeting-lock-banner').hidden, true);

  // Re-open Poll tab in Korean -> localized banner & empty state.
  byId.get('meeting-poll-toggle').click();
  setLocale('ko');
  runtime.refreshLocale();
  assert.match(byId.get('meeting-lock-banner-text').textContent, /[가-힣]/);
  assert.match(byId.get('meeting-poll-empty-title').textContent, /[가-힣]/);
  assert.match(byId.get('meeting-poll-empty-detail').textContent, /Alma/);
  setLocale('en');
  runtime.refreshLocale();

  // Launching an open poll while locked hides empty state, shows active poll, keeps voting enabled, hides management buttons.
  const pollOptionsEl = byId.get('meeting-poll-options');
  const createdButtons = [];
  pollOptionsEl.ownerDocument = {
    createElement(tag) {
      const node = {
        tagName: tag.toUpperCase(),
        type: '',
        className: '',
        textContent: '',
        disabled: false,
        hidden: false,
        style: {},
        dataset: {},
        children: [],
        attributes: new Map(),
        setAttribute(k, v) {
          this.attributes.set(k, String(v));
        },
        getAttribute(k) {
          return this.attributes.get(k) ?? null;
        },
        appendChild(child) {
          this.children.push(child);
        },
        addEventListener() {},
      };
      if (tag === 'button') createdButtons.push(node);
      return node;
    },
  };
  pollOptionsEl.replaceChildren = (...nodes) => {
    pollOptionsEl.children = nodes;
  };

  runtime.applyPacket({
    type: 'meeting_poll',
    action: 'create',
    spotId: consejo.id,
    actorId: 'other-1',
    actorName: 'Alma',
    poll: {
      id: 'poll-locked-1',
      question: 'Next stop?',
      options: [
        { id: 'opt-0', label: 'Cafe', votes: 0 },
        { id: 'opt-1', label: 'Plaza', votes: 0 },
      ],
      totalVotes: 0,
      votesByPlayer: {},
      status: 'open',
      createdById: 'other-1',
      createdByName: 'Alma',
    },
  });
  assert.equal(byId.get('meeting-poll-empty').hidden, true);
  assert.equal(byId.get('meeting-poll-active').hidden, false);
  assert.equal(byId.get('meeting-lock-banner').hidden, false);
  assert.equal(createdButtons.length, 2);
  assert.equal(createdButtons[0].disabled, false);
  assert.equal(createdButtons[1].disabled, false);
  assert.equal(byId.get('meeting-poll-close').hidden, true);
  assert.equal(byId.get('meeting-poll-new').hidden, true);
  assert.equal(byId.get('meeting-poll-clear').hidden, true);

  // Clearing the poll while still locked restores the empty state.
  runtime.applyPacket({
    type: 'meeting_poll',
    action: 'clear',
    spotId: consejo.id,
    actorId: 'other-1',
    actorName: 'Alma',
    poll: null,
  });
  assert.equal(byId.get('meeting-poll-empty').hidden, false);
  assert.equal(byId.get('meeting-poll-form').hidden, true);

  // Releasing presenter lock hides banner and empty state, reveals Poll composer, and re-enables Timer controls.
  runtime.applyPacket({
    type: 'meeting_presenter',
    spotId: consejo.id,
    presenterId: null,
    presenterName: '',
  });
  assert.equal(byId.get('meeting-lock-banner').hidden, true);
  assert.equal(byId.get('meeting-poll-empty').hidden, true);
  assert.equal(byId.get('meeting-poll-form').hidden, false);

  byId.get('meeting-timer-toggle').click();
  assert.equal(byId.get('meeting-lock-banner').hidden, true);
  assert.equal(byId.get('meeting-timer-start').disabled, false);

  runtime.reset();
});
