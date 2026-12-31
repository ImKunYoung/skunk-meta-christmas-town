import assert from 'node:assert/strict';
import test from 'node:test';
import { createEmptyMeetingNotes } from '../shared/meeting.js';
import { spots } from '../shared/navigation.js';
import { createAnnouncer } from '../src/announcer.js';
import { setFieldErrorState, syncAriaDescribedByToken } from '../src/field-error.js';
import { MEETING_SLIDE_READER_HTML } from '../src/hud-meeting-reader.js';
import { createPrivateMeetingRuntime } from '../src/hud-meeting-runtime.js';
import {
  createHudRoomSwitcherController,
  HOST_MODERATION_CONTROLS_HTML,
} from '../src/hud-room-switcher.js';
import { localizeSpot, setLocale, t } from '../src/i18n.js';
import { setInlineStatusState } from '../src/inline-status.js';

function createMockElement(tag, id = '') {
  const attrs = new Map();
  const listeners = new Map();
  const classes = new Set();
  const el = {
    tagName: tag.toUpperCase(),
    id,
    hidden: false,
    disabled: false,
    value: '',
    textContent: '',
    dataset: {},
    children: [],
    parentNode: null,
    ownerDocument: null,
    classList: {
      toggle(name, force) {
        if (force === undefined) {
          if (classes.has(name)) {
            classes.delete(name);
            return false;
          }
          classes.add(name);
          return true;
        }
        if (force) classes.add(name);
        else classes.delete(name);
        return Boolean(force);
      },
      contains(name) {
        return classes.has(name);
      },
    },
    append(...nodes) {
      for (const node of nodes) {
        node.parentNode = el;
        el.children.push(node);
      }
    },
    appendChild(node) {
      node.parentNode = el;
      el.children.push(node);
      return node;
    },
    querySelector(selector) {
      if (!selector.startsWith('#')) return null;
      const targetId = selector.slice(1);
      const visit = (node) => {
        if (node.id === targetId) return node;
        for (const child of node.children ?? []) {
          const match = visit(child);
          if (match) return match;
        }
        return null;
      };
      return visit(el);
    },
    querySelectorAll() {
      return [];
    },
    setAttribute(name, value) {
      attrs.set(name, String(value));
    },
    getAttribute(name) {
      return attrs.has(name) ? attrs.get(name) : null;
    },
    removeAttribute(name) {
      attrs.delete(name);
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    removeEventListener(type, fn) {
      const list = listeners.get(type);
      if (!list) return;
      const idx = list.indexOf(fn);
      if (idx !== -1) list.splice(idx, 1);
    },
    dispatchEvent(event) {
      const list = listeners.get(event.type) ?? [];
      for (const fn of [...list]) fn(event);
    },
    click() {
      if (el.disabled) return;
      el.dispatchEvent({ type: 'click', preventDefault() {} });
    },
    focus() {
      if (el.ownerDocument) el.ownerDocument.activeElement = el;
      el.dispatchEvent({ type: 'focus' });
    },
    contains(other) {
      let cur = other;
      while (cur) {
        if (cur === el) return true;
        cur = cur.parentNode;
      }
      return false;
    },
    replaceChildren() {},
  };
  return el;
}

test('setInlineStatusState and setFieldErrorState preserve unrelated aria-describedby tokens and route throttled/deduped announcements', () => {
  const controlA = createMockElement('button', 'ctrl-a');
  const controlB = createMockElement('input', 'ctrl-b');
  const statusEl = createMockElement('p', 'inline-status');
  const errorEl = createMockElement('p', 'inline-error');
  statusEl.hidden = true;
  errorEl.hidden = true;
  controlA.setAttribute('aria-describedby', 'existing-hint');
  controlB.setAttribute('aria-describedby', 'existing-hint another-note');

  let nowMs = 1_000;
  const politeEl = createMockElement('div', 'hud-live-polite');
  const assertiveEl = createMockElement('div', 'hud-live-assertive');
  const scheduled = [];
  const announcer = createAnnouncer({
    politeEl,
    assertiveEl,
    scheduleFrame: (fn) => {
      scheduled.push(fn);
      return scheduled.length;
    },
    cancelFrame: () => {},
    now: () => nowMs,
  });

  // Setting inline status merges token without clobbering existing tokens and announces politely.
  assert.equal(
    setInlineStatusState({
      statusEl,
      controls: [controlA, controlB],
      message: 'Queued offline',
      state: 'offline',
      announcer,
      dedupeKey: 'inline-status',
      throttleMs: 500,
    }),
    true,
  );
  assert.equal(statusEl.hidden, false);
  assert.equal(statusEl.textContent, 'Queued offline');
  assert.equal(statusEl.dataset.state, 'offline');
  assert.equal(controlA.getAttribute('aria-describedby'), 'existing-hint inline-status');
  assert.equal(
    controlB.getAttribute('aria-describedby'),
    'existing-hint another-note inline-status',
  );
  assert.equal(scheduled.length, 1);
  scheduled.shift()();
  assert.equal(politeEl.textContent, 'Queued offline');

  // Within throttleMs window, a different message is suppressed.
  nowMs += 200;
  setInlineStatusState({
    statusEl,
    controls: [controlA, controlB],
    message: 'Conflict detected',
    state: 'conflict',
    announcer,
    dedupeKey: 'inline-status',
    throttleMs: 500,
  });
  assert.equal(statusEl.textContent, 'Conflict detected');
  assert.equal(statusEl.dataset.state, 'conflict');
  assert.equal(scheduled.length, 0);

  // After throttleMs elapses, new state announces politely.
  nowMs += 400;
  setInlineStatusState({
    statusEl,
    controls: [controlA, controlB],
    message: 'Saved',
    state: 'saved',
    announcer,
    dedupeKey: 'inline-status',
    throttleMs: 500,
  });
  assert.equal(scheduled.length, 1);
  scheduled.shift()();
  assert.equal(politeEl.textContent, 'Saved');

  // Clearing removes only the status token and preserves unrelated tokens.
  assert.equal(
    setInlineStatusState({
      statusEl,
      controls: [controlA, controlB],
      message: '',
      announcer,
      dedupeKey: 'inline-status',
    }),
    false,
  );
  assert.equal(statusEl.hidden, true);
  assert.equal(statusEl.textContent, '');
  assert.equal(statusEl.dataset.state, undefined);
  assert.equal(controlA.getAttribute('aria-describedby'), 'existing-hint');
  assert.equal(controlB.getAttribute('aria-describedby'), 'existing-hint another-note');

  // setFieldErrorState also merges and removes only its own token.
  setFieldErrorState({
    input: controlA,
    errorEl,
    message: 'Invalid file type',
    announcer,
  });
  assert.equal(controlA.getAttribute('aria-invalid'), 'true');
  assert.equal(controlA.getAttribute('aria-describedby'), 'existing-hint inline-error');
  assert.equal(scheduled.length, 1);
  scheduled.shift()();
  assert.equal(assertiveEl.textContent, 'Invalid file type');

  setFieldErrorState({
    input: controlA,
    errorEl,
    message: null,
    announcer,
  });
  assert.equal(controlA.getAttribute('aria-invalid'), null);
  assert.equal(controlA.getAttribute('aria-describedby'), 'existing-hint');

  // syncAriaDescribedByToken removes the attribute completely when last token is removed.
  syncAriaDescribedByToken(controlA, 'existing-hint', false);
  assert.equal(controlA.getAttribute('aria-describedby'), null);
});

test('MEETING_SLIDE_READER_HTML exposes ARIA22 status semantics on notes status elements without duplicate alert role on deck error', () => {
  const saveStateTag = MEETING_SLIDE_READER_HTML.match(
    /<span[^>]*\bid="meeting-notes-save-state"[^>]*>/,
  );
  assert.ok(saveStateTag, 'expected #meeting-notes-save-state');
  assert.match(saveStateTag[0], /\brole="status"/);
  assert.match(saveStateTag[0], /\baria-live="polite"/);
  assert.match(saveStateTag[0], /\baria-atomic="true"/);
  assert.doesNotMatch(saveStateTag[0], /\bhidden\b/);

  const lockNoticeTag = MEETING_SLIDE_READER_HTML.match(
    /<p[^>]*\bid="meeting-lock-banner-text"[^>]*>/,
  );
  assert.ok(lockNoticeTag, 'expected #meeting-lock-banner-text');
  assert.match(lockNoticeTag[0], /\brole="status"/);
  assert.match(lockNoticeTag[0], /\baria-live="polite"/);
  assert.match(lockNoticeTag[0], /\baria-atomic="true"/);
  assert.doesNotMatch(lockNoticeTag[0], /\bhidden\b/);

  const deckErrorTag = MEETING_SLIDE_READER_HTML.match(
    /<p[^>]*\bid="meeting-slide-deck-error"[^>]*>/,
  );
  assert.ok(deckErrorTag, 'expected #meeting-slide-deck-error');
  assert.match(deckErrorTag[0], /\bhidden\b/);
  assert.doesNotMatch(deckErrorTag[0], /\brole="(alert|status)"/);
  assert.doesNotMatch(deckErrorTag[0], /\baria-live=/);
});

test('Meeting notes expose 4 persistent states, aria-describedby links, and polite state transition announcements without moving focus', () => {
  setLocale('en');
  const consejo = spots.find((s) => s.id === 'meeting-consejo');
  assert.ok(consejo);

  const doc = { activeElement: null };
  const byId = new Map();
  const make = (id, tag = 'div') => {
    const el = createMockElement(tag, id);
    el.ownerDocument = doc;
    byId.set(id, el);
    return el;
  };

  const reader = make('meeting-slide-reader', 'div');
  const notesBody = make('meeting-notes-body', 'div');
  const notesTitle = make('meeting-notes-title-input', 'input');
  const notesBodyInput = make('meeting-notes-body-input', 'textarea');
  const notesSave = make('meeting-notes-save', 'button');
  const notesCopy = make('meeting-notes-copy', 'button');
  const notesClear = make('meeting-notes-clear', 'button');
  const notesSaveState = make('meeting-notes-save-state', 'span');
  const notesLockNotice = make('meeting-notes-lock-notice', 'p');
  make('meeting-notes-toggle', 'button');
  make('meeting-notes-summary', 'span');
  make('meeting-notes-meta', 'p');
  reader.append(
    notesBody,
    notesTitle,
    notesBodyInput,
    notesSave,
    notesCopy,
    notesClear,
    notesSaveState,
    notesLockNotice,
  );

  // Pre-existing aria-describedby tokens must be preserved.
  notesSave.setAttribute('aria-describedby', 'custom-save-hint');
  notesTitle.setAttribute('aria-describedby', 'title-help');

  let online = true;
  const politeAnnouncements = [];
  const runtime = createPrivateMeetingRuntime({
    mountSlideReader: () => reader,
    getElementById: (id) => byId.get(id) ?? null,
    getActiveZone: () => consejo,
    getSelf: () => ({ id: 'p-self', name: 'Alma' }),
    triggerMeetingNotesAction: () => online,
    announcer: {
      announcePolite: (text, opts) => politeAnnouncements.push({ text, opts }),
      announceAssertive: () => {},
      resetKey: () => {},
    },
    t,
    localizeSpot,
    setTimeoutFn: () => 1,
    clearTimeoutFn: () => {},
  });

  runtime.setActiveZone(consejo);
  assert.equal(notesSaveState.hidden, true);
  assert.equal(notesSave.getAttribute('aria-describedby'), 'custom-save-hint');

  // Focus stays on title input across all save-state transitions.
  notesTitle.focus();
  assert.equal(doc.activeElement, notesTitle);

  // 1. Unsaved state
  notesTitle.value = 'Agenda Draft';
  notesTitle.dispatchEvent({ type: 'input' });
  assert.equal(notesSaveState.hidden, false);
  assert.equal(notesSaveState.dataset.state, 'unsaved');
  assert.equal(notesSaveState.textContent, t('meeting.notesStateUnsaved'));
  assert.equal(
    notesSave.getAttribute('aria-describedby'),
    'custom-save-hint meeting-notes-save-state',
  );
  assert.equal(doc.activeElement, notesTitle);
  const saveStateAnnounces = () =>
    politeAnnouncements.filter((item) => item.opts?.dedupeKey === 'meeting-notes-save-state');
  assert.equal(saveStateAnnounces().length, 1);
  assert.equal(saveStateAnnounces().at(-1).text, t('meeting.notesStateUnsaved'));

  // Additional typing stays in unsaved without re-announcing.
  notesBodyInput.value = 'Line 1';
  notesBodyInput.dispatchEvent({ type: 'input' });
  assert.equal(saveStateAnnounces().length, 1);

  // 2. Offline state when save fails while disconnected
  online = false;
  notesSave.click();
  assert.equal(notesSaveState.dataset.state, 'offline');
  assert.equal(notesSaveState.textContent, t('meeting.notesStateOffline'));
  assert.equal(saveStateAnnounces().length, 2);
  assert.equal(saveStateAnnounces().at(-1).text, t('meeting.notesStateOffline'));
  assert.equal(doc.activeElement, notesTitle);

  // 3. Conflict state when remote revision advances before reconnect
  online = true;
  runtime.hydrateWelcomeSnapshot({
    meetingPresenters: {},
    meetingPolls: {},
    meetingTimers: {},
    meetingNotes: {
      'meeting-consejo': {
        ...createEmptyMeetingNotes(),
        title: 'Remote Edit',
        revision: 2,
      },
    },
  });
  assert.equal(notesSaveState.dataset.state, 'conflict');
  assert.equal(notesSaveState.textContent, t('meeting.notesStateConflict'));
  assert.equal(saveStateAnnounces().length, 3);
  assert.equal(saveStateAnnounces().at(-1).text, t('meeting.notesStateConflict'));
  assert.equal(doc.activeElement, notesTitle);

  // 4. Saved state after explicit save + author ack
  notesSave.click();
  runtime.applyPacket({
    type: 'meeting_notes',
    action: 'update',
    spotId: 'meeting-consejo',
    actorId: 'p-self',
    notes: {
      revision: 3,
      updatedById: 'p-self',
      updatedByName: 'Alma',
      updatedAt: Date.UTC(2026, 11, 28, 12, 0),
    },
  });
  assert.equal(notesSaveState.dataset.state, 'saved');
  assert.equal(notesSaveState.textContent, t('meeting.notesStateSaved'));
  assert.equal(saveStateAnnounces().length, 4);
  assert.equal(saveStateAnnounces().at(-1).text, t('meeting.notesStateSaved'));
  assert.equal(
    notesSave.getAttribute('aria-describedby'),
    'custom-save-hint meeting-notes-save-state',
  );

  // Presenter lock links #meeting-notes-lock-notice to both inputs and cleans up on unlock.
  runtime.applyPacket({
    type: 'meeting_presenter',
    spotId: 'meeting-consejo',
    presenterId: 'p-other',
    presenterName: 'Beto',
  });
  assert.equal(notesLockNotice.hidden, false);
  assert.equal(notesTitle.getAttribute('aria-describedby'), 'title-help meeting-notes-lock-notice');
  assert.equal(notesBodyInput.getAttribute('aria-describedby'), 'meeting-notes-lock-notice');

  runtime.applyPacket({
    type: 'meeting_presenter',
    spotId: 'meeting-consejo',
    presenterId: null,
    presenterName: '',
  });
  assert.equal(notesLockNotice.hidden, true);
  assert.equal(notesTitle.getAttribute('aria-describedby'), 'title-help');
  assert.equal(notesBodyInput.getAttribute('aria-describedby'), null);

  // Leaving spot hides save state and removes token from #meeting-notes-save.
  runtime.setActiveZone(null);
  assert.equal(notesSaveState.hidden, true);
  assert.equal(notesSave.getAttribute('aria-describedby'), 'custom-save-hint');

  // Verify Korean translations exist for offline & conflict states.
  setLocale('ko');
  assert.match(t('meeting.notesStateOffline'), /[가-힣]/);
  assert.match(t('meeting.notesStateConflict'), /[가-힣]/);
  setLocale('en');
});

test('Host gather status links aria-describedby on #hud-room-gather-all and announces coarse transitions without 1s tick spam', () => {
  setLocale('en');
  assert.doesNotMatch(HOST_MODERATION_CONTROLS_HTML, /id="hud-room-gather-status"[^>]*aria-live=/);
  assert.doesNotMatch(HOST_MODERATION_CONTROLS_HTML, /id="hud-room-gather-status"[^>]*role=/);

  const doc = { activeElement: null };
  const switcherEl = createMockElement('details', 'hud-room-switcher');
  const summaryEl = createMockElement('summary', 'hud-room-summary');
  const hostControlsEl = createMockElement('div', 'hud-room-host-controls');
  const gatherAllEl = createMockElement('button', 'hud-room-gather-all');
  const gatherStatusEl = createMockElement('p', 'hud-room-gather-status');
  const muteAllEl = createMockElement('button', 'hud-room-mute-all');
  gatherStatusEl.hidden = true;
  gatherAllEl.setAttribute('aria-describedby', 'existing-gather-note');
  for (const el of [
    switcherEl,
    summaryEl,
    hostControlsEl,
    gatherAllEl,
    gatherStatusEl,
    muteAllEl,
  ]) {
    el.ownerDocument = doc;
  }
  hostControlsEl.append(gatherAllEl, gatherStatusEl, muteAllEl);
  switcherEl.append(summaryEl, hostControlsEl);

  let nowMs = 50_000;
  const timers = new Map();
  let timerSeq = 0;
  const politeAnnouncements = [];
  let state = {
    hasSelf: true,
    sessionName: 'Elena',
    activeRoomId: 'team-room',
    roomSummary: null,
    roomFetchFailed: false,
    roomSettings: { unlisted: false, locked: false, hasPasscode: false, isHost: true, topic: '' },
    quietMode: false,
    selfStatus: 'active',
  };

  const controller = createHudRoomSwitcherController({
    switcherEl,
    summaryEl,
    formatRoomName: (id) => id,
    findNextOpenOverflowRoom: () => 'main',
    announcer: {
      announcePolite: (text, opts) => politeAnnouncements.push({ text, opts }),
      announceAssertive: () => {},
      resetKey: () => {},
    },
    now: () => nowMs,
    setTimeoutFn: (fn, delay) => {
      const id = ++timerSeq;
      timers.set(id, { fn, delay });
      return id;
    },
    clearTimeoutFn: (id) => timers.delete(id),
    getState: () => state,
  });

  const gatherAnnounces = () =>
    politeAnnouncements.filter((item) => item.opts?.dedupeKey === 'hud-room-gather-status');

  assert.equal(gatherAllEl.getAttribute('aria-describedby'), 'existing-gather-note');
  assert.equal(gatherAnnounces().length, 0);

  // Busy disables gather, links aria-describedby, and announces unavailability once.
  state = { ...state, selfStatus: 'busy' };
  controller.render();
  assert.equal(gatherAllEl.disabled, true);
  assert.equal(
    gatherAllEl.getAttribute('aria-describedby'),
    'existing-gather-note hud-room-gather-status',
  );
  assert.equal(gatherAnnounces().length, 1);
  assert.equal(gatherAnnounces()[0].text, t('room.hostGatherUnavailable'));

  // Switching to Quiet mode while already unavailable does not duplicate speech.
  state = { ...state, selfStatus: 'active', quietMode: true };
  controller.render();
  assert.equal(gatherAnnounces().length, 1);

  // Returning to available clears aria-describedby.
  state = { ...state, quietMode: false };
  controller.render();
  assert.equal(gatherAllEl.disabled, false);
  assert.equal(gatherAllEl.getAttribute('aria-describedby'), 'existing-gather-note');

  // Cooldown start announces once, intermediate 1-second ticks stay silent, completion announces once.
  controller.handleGatherCooldown(5_000);
  assert.equal(gatherAllEl.disabled, true);
  assert.equal(
    gatherAllEl.getAttribute('aria-describedby'),
    'existing-gather-note hud-room-gather-status',
  );
  assert.equal(gatherStatusEl.textContent, 'Gather available in 5s');
  assert.equal(gatherAnnounces().length, 2);
  assert.equal(gatherAnnounces().at(-1).text, 'Gather available in 5s');

  // Tick 4s, 3s, 2s, 1s -> visual countdown updates every second, ZERO new announcements.
  for (let remaining = 4; remaining >= 1; remaining -= 1) {
    nowMs += 1_000;
    const pending = Array.from(timers.values());
    timers.clear();
    for (const entry of pending) entry.fn();
    assert.equal(gatherStatusEl.textContent, `Gather available in ${remaining}s`);
    assert.equal(gatherAnnounces().length, 2);
  }

  // Final tick completes cooldown -> re-enables button, clears aria-describedby, announces completion once.
  nowMs += 1_000;
  const finalPending = Array.from(timers.values());
  timers.clear();
  for (const entry of finalPending) entry.fn();
  assert.equal(gatherAllEl.disabled, false);
  assert.equal(gatherStatusEl.hidden, true);
  assert.equal(gatherAllEl.getAttribute('aria-describedby'), 'existing-gather-note');
  assert.equal(gatherAnnounces().length, 3);
  assert.equal(gatherAnnounces().at(-1).text, t('room.hostGatherReady'));

  // Silent host control refreshes (announce: false / handleRoomSettingsUpdated) must not emit gather announcements.
  state = { ...state, selfStatus: 'busy' };
  controller.render({ announce: false });
  assert.equal(gatherAllEl.disabled, true);
  assert.equal(gatherStatusEl.textContent, t('room.hostGatherUnavailable'));
  assert.equal(
    gatherAnnounces().length,
    3,
    'render({ announce: false }) must not announce gather status transitions',
  );

  state = { ...state, selfStatus: 'active' };
  controller.handleRoomSettingsUpdated();
  assert.equal(gatherAllEl.disabled, false);
  assert.equal(gatherStatusEl.hidden, true);
  assert.equal(
    gatherAnnounces().length,
    3,
    'handleRoomSettingsUpdated() must not emit gather announcements',
  );

  setLocale('ko');
  assert.match(t('room.hostGatherReady'), /[가-힣]/);
  setLocale('en');
});

test('Slide deck upload errors set aria-invalid and aria-describedby on #meeting-slide-deck-upload, announce once assertively, and clear on recovery', async () => {
  setLocale('en');
  const consejo = spots.find((s) => s.id === 'meeting-consejo');
  assert.ok(consejo);

  const slideDeckUploadEl = createMockElement('button', 'meeting-slide-deck-upload');
  const slideDeckInputEl = createMockElement('input', 'meeting-slide-deck-input');
  const slideDeckErrorEl = createMockElement('p', 'meeting-slide-deck-error');
  slideDeckErrorEl.hidden = true;
  slideDeckUploadEl.setAttribute('aria-describedby', 'deck-upload-tip');

  const elements = new Map([
    ['meeting-slide-deck-upload', slideDeckUploadEl],
    ['meeting-slide-deck-input', slideDeckInputEl],
    ['meeting-slide-deck-error', slideDeckErrorEl],
  ]);

  const politeCalls = [];
  const assertiveCalls = [];
  const resetKeys = [];
  let allowSuccess = false;
  let resolveUpload;
  const uploadDone = new Promise((resolve) => {
    resolveUpload = resolve;
  });

  createPrivateMeetingRuntime({
    mountSlideReader: () => null,
    getElementById: (id) => elements.get(id) ?? null,
    getActiveZone: () => consejo,
    getSelf: () => ({ id: 'p1', name: 'Ana' }),
    getRoomId: () => 'main',
    getSessionToken: () => 'tok-123',
    announcer: {
      announcePolite: (text, opts) => politeCalls.push({ text, opts }),
      announceAssertive: (text, opts) => assertiveCalls.push({ text, opts }),
      resetKey: (key) => resetKeys.push(key),
    },
    fetchFn: async () => {
      if (!allowSuccess) {
        return {
          ok: false,
          status: 415,
          async json() {
            return { error: 'unsupported_media_type' };
          },
        };
      }
      resolveUpload();
      return {
        ok: true,
        status: 200,
        async json() {
          return { ok: true };
        },
      };
    },
  });

  // Trigger upload with unsupported file (SVG rejected client-side)
  slideDeckInputEl.files = [
    {
      name: 'bad.svg',
      type: 'image/svg+xml',
      async arrayBuffer() {
        return new TextEncoder().encode('<svg></svg>').buffer;
      },
    },
  ];
  slideDeckInputEl.dispatchEvent({ type: 'change' });
  await new Promise((r) => setTimeout(r, 10));

  assert.equal(slideDeckErrorEl.hidden, false);
  assert.equal(slideDeckErrorEl.textContent, t('meeting.deckErrorUnsupported'));
  assert.equal(slideDeckUploadEl.getAttribute('aria-invalid'), 'true');
  assert.equal(
    slideDeckUploadEl.getAttribute('aria-describedby'),
    'deck-upload-tip meeting-slide-deck-error',
  );
  assert.equal(assertiveCalls.length, 1);
  assert.equal(assertiveCalls[0].text, t('meeting.deckErrorUnsupported'));
  assert.equal(politeCalls.length, 0);

  // Recovery: valid Markdown upload clears aria-invalid, removes error token, and resets key.
  allowSuccess = true;
  slideDeckInputEl.files = [
    {
      name: 'valid.md',
      type: 'text/markdown',
      async text() {
        return '# Slide 1\n- Ready';
      },
    },
  ];
  slideDeckInputEl.dispatchEvent({ type: 'change' });
  await uploadDone;
  await new Promise((r) => setTimeout(r, 10));

  assert.equal(slideDeckErrorEl.hidden, true);
  assert.equal(slideDeckErrorEl.textContent, '');
  assert.equal(slideDeckUploadEl.getAttribute('aria-invalid'), null);
  assert.equal(slideDeckUploadEl.getAttribute('aria-describedby'), 'deck-upload-tip');
  assert.equal(assertiveCalls.length, 1);
  assert.ok(resetKeys.includes('meeting-deck'));
});
