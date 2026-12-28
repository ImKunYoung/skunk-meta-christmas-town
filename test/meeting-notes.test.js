import assert from 'node:assert/strict';
import { once } from 'node:events';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { WebSocket } from 'ws';
import { createCityServer } from '../server/index.js';
import {
  createEmptyMeetingNotes,
  formatMeetingNotesMarkdown,
  MEETING_NOTES_AUTOSAVE_DEBOUNCE_MS,
  MEETING_NOTES_BODY_MAX_LENGTH,
  MEETING_NOTES_TITLE_MAX_LENGTH,
  normalizeMeetingNoteBody,
  normalizeMeetingNoteTitle,
  validateMeetingNotesDraft,
} from '../shared/meeting.js';
import { spots } from '../shared/navigation.js';
import { MEETING_SLIDE_READER_HTML } from '../src/hud-meeting-reader.js';
import {
  applyMeetingNotesPacket,
  createPrivateMeetingRuntime,
  MEETING_NOTES_ANNOUNCE_KEY,
  normalizeMeetingNotes,
} from '../src/hud-meeting-runtime.js';
import { createMeetingPacketBuffer } from '../src/hud-session.js';
import { localizeSpot, setLocale, t } from '../src/i18n.js';

async function startServer(testCtx, options = {}) {
  const { http, stop } = createCityServer(undefined, {
    teleportIntervalMs: 0,
    ...options,
  });
  http.listen(0, '127.0.0.1');
  await once(http, 'listening');
  testCtx.after(() => {
    if (http.listening) return stop();
  });
  return { origin: `http://127.0.0.1:${http.address().port}`, stop };
}

async function connectClient(origin, name) {
  const wire = new WebSocket(`${origin.replace('http:', 'ws:')}/room`, { origin });
  const inbox = [];
  wire.on('message', (data, binary) => {
    if (!binary) inbox.push(JSON.parse(data.toString()));
  });
  await once(wire, 'open');
  const send = (packet) => wire.send(JSON.stringify(packet));
  async function take(type) {
    const signal = AbortSignal.timeout(2_000);
    for (;;) {
      const idx = inbox.findIndex((p) => p.type === type);
      if (idx >= 0) return inbox.splice(idx, 1)[0];
      await once(wire, 'message', { signal });
    }
  }
  send({ type: 'join', name });
  return { wire, inbox, send, take, welcome: await take('welcome') };
}

async function teleportToSpot(client, spotId) {
  client.send({ type: 'teleport', targetType: 'spot', spotId });
  return client.take('teleport');
}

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
      if (el.disabled) return;
      this.dispatchEvent({ type: 'click', preventDefault() {} });
    },
    querySelector() {
      return null;
    },
    querySelectorAll() {
      return [];
    },
    focus() {
      this.dispatchEvent({ type: 'focus' });
    },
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
  byId.get('meeting-slide-reader').hidden = true;
  byId.get('meeting-slide-body').hidden = true;
  byId.get('meeting-timer-body').hidden = true;
  byId.get('meeting-poll-body').hidden = true;
  byId.get('meeting-notes-body').hidden = true;
  return { doc, byId, getElementById: (id) => byId.get(id) ?? null };
}

test('shared/meeting notes helpers enforce limits, strip control chars while preserving newlines, and format Markdown', () => {
  assert.equal(MEETING_NOTES_TITLE_MAX_LENGTH, 100);
  assert.equal(MEETING_NOTES_BODY_MAX_LENGTH, 2_000);
  assert.ok(MEETING_NOTES_AUTOSAVE_DEBOUNCE_MS >= 800);

  const longTitle = `  ${'A'.repeat(MEETING_NOTES_TITLE_MAX_LENGTH + 25)}  `;
  assert.equal(normalizeMeetingNoteTitle(longTitle).length, MEETING_NOTES_TITLE_MAX_LENGTH);
  assert.equal(
    normalizeMeetingNoteTitle('Sprint\u0000\u0007\nSync\u200B  Notes'),
    'Sprint Sync Notes',
  );

  const bodyWithControls = 'Line 1\u0000\r\n- Item A\u0007\r- Item B\u200B\n\tIndented';
  assert.equal(normalizeMeetingNoteBody(bodyWithControls), 'Line 1\n- Item A\n- Item B\n Indented');

  const longBody = 'B'.repeat(MEETING_NOTES_BODY_MAX_LENGTH + 150);
  assert.equal(normalizeMeetingNoteBody(longBody).length, MEETING_NOTES_BODY_MAX_LENGTH);

  assert.deepEqual(validateMeetingNotesDraft({ title: '   ', body: '\n  ' }), {
    ok: false,
    error: 'notes_empty',
  });
  assert.deepEqual(validateMeetingNotesDraft({ title: 123, body: 'ok' }), {
    ok: false,
    error: 'notes_invalid',
  });
  assert.deepEqual(
    validateMeetingNotesDraft({
      title: '  Q4 Kickoff  ',
      body: '  - Confirm dates\n- Assign leads  ',
    }),
    {
      ok: true,
      title: 'Q4 Kickoff',
      body: '- Confirm dates\n- Assign leads',
    },
  );

  const empty = createEmptyMeetingNotes();
  assert.equal(empty.revision, 0);
  assert.equal(empty.title, '');
  assert.equal(empty.body, '');

  assert.equal(
    formatMeetingNotesMarkdown({
      spotName: 'Casa del Consejo',
      title: 'Weekly Sync',
      body: '- Item 1\n- Item 2',
    }),
    '# Casa del Consejo\n\n## Weekly Sync\n\n- Item 1\n- Item 2',
  );
});

test('MEETING_SLIDE_READER_HTML includes the collapsible notes toggle, inputs, and action buttons', () => {
  assert.match(MEETING_SLIDE_READER_HTML, /id="meeting-notes-toggle"/);
  assert.match(MEETING_SLIDE_READER_HTML, /aria-controls="meeting-notes-body"/);
  assert.match(MEETING_SLIDE_READER_HTML, /id="meeting-notes-body"/);
  assert.match(MEETING_SLIDE_READER_HTML, /id="meeting-notes-title-input"[^>]*maxlength="100"/);
  assert.match(MEETING_SLIDE_READER_HTML, /id="meeting-notes-body-input"[^>]*maxlength="2000"/);
  assert.match(MEETING_SLIDE_READER_HTML, /id="meeting-notes-save"/);
  assert.match(MEETING_SLIDE_READER_HTML, /id="meeting-notes-copy"/);
  assert.match(MEETING_SLIDE_READER_HTML, /id="meeting-notes-clear"/);
});

test('meeting_notes syncs per spot, enforces proximity, presenter lock, revisions, rate limits, clear, and late-joiner welcome', async (testCtx) => {
  const { origin } = await startServer(testCtx);
  const a = await connectClient(origin, 'Alma');
  const b = await connectClient(origin, 'Beto');

  assert.deepEqual(a.welcome.meetingNotes, {
    'meeting-consejo': createEmptyMeetingNotes(),
    'meeting-mirador': createEmptyMeetingNotes(),
  });

  // Outside any meeting zone, notes update is rejected.
  a.send({
    type: 'meeting_notes',
    action: 'update',
    spotId: 'meeting-consejo',
    title: 'Outside',
    body: 'Should fail',
    baseRevision: 0,
  });
  await delay(60);
  assert.equal(b.inbox.filter((m) => m.type === 'meeting_notes').length, 0);

  // Move Alma and Beto into Casa del Consejo.
  await teleportToSpot(a, 'meeting-consejo');
  await teleportToSpot(b, 'meeting-consejo');

  // Alma saves notes -> broadcasts to both with revision 1.
  a.send({
    type: 'meeting_notes',
    action: 'update',
    spotId: 'meeting-consejo',
    title: 'Agenda',
    body: '- Launch plan\n- Owners',
    baseRevision: 0,
  });
  const updateA = await a.take('meeting_notes');
  const updateB = await b.take('meeting_notes');
  assert.equal(updateA.action, 'update');
  assert.equal(updateA.spotId, 'meeting-consejo');
  assert.equal(updateA.notes.revision, 1);
  assert.equal(updateA.notes.title, 'Agenda');
  assert.equal(updateA.notes.body, '- Launch plan\n- Owners');
  assert.equal(updateA.notes.updatedByName, 'Alma');
  assert.deepEqual(updateB.notes, updateA.notes);

  // Stale baseRevision (0 != 1) does NOT overwrite and sends conflict sync back to Beto only.
  b.send({
    type: 'meeting_notes',
    action: 'update',
    spotId: 'meeting-consejo',
    title: 'Stale Overwrite',
    body: 'Old draft',
    baseRevision: 0,
  });
  const conflictB = await b.take('meeting_notes');
  assert.equal(conflictB.action, 'sync');
  assert.equal(conflictB.conflict, true);
  assert.equal(conflictB.notes.revision, 1);
  assert.equal(conflictB.notes.title, 'Agenda');
  await delay(50);
  assert.equal(a.inbox.filter((m) => m.type === 'meeting_notes').length, 0);

  // Presenter lock: Alma locks Casa del Consejo -> Beto's update and clear are rejected.
  a.send({ type: 'meeting_slide', action: 'claim', spotId: 'meeting-consejo' });
  await a.take('meeting_presenter');
  await b.take('meeting_presenter');

  b.send({
    type: 'meeting_notes',
    action: 'update',
    spotId: 'meeting-consejo',
    title: 'Blocked Edit',
    body: 'Should not sync',
    baseRevision: 1,
  });
  b.send({
    type: 'meeting_notes',
    action: 'clear',
    spotId: 'meeting-consejo',
    baseRevision: 1,
  });
  await delay(60);
  assert.equal(a.inbox.filter((m) => m.type === 'meeting_notes').length, 0);

  // Alma (the presenter) can still edit -> revision increments to 2.
  a.send({
    type: 'meeting_notes',
    action: 'update',
    spotId: 'meeting-consejo',
    title: 'Agenda v2',
    body: '- Launch plan\n- Owners\n- Timeline',
    baseRevision: 1,
  });
  const update2A = await a.take('meeting_notes');
  await b.take('meeting_notes');
  assert.equal(update2A.notes.revision, 2);
  assert.equal(update2A.notes.title, 'Agenda v2');

  // Independent per-spot notes: Beto teleports to meeting-mirador and writes separate notes.
  await teleportToSpot(b, 'meeting-mirador');
  b.send({
    type: 'meeting_notes',
    action: 'update',
    spotId: 'meeting-mirador',
    title: 'Mirador Notes',
    body: '- Rooftop music',
    baseRevision: 0,
  });
  const miradorB = await b.take('meeting_notes');
  await a.take('meeting_notes');
  assert.equal(miradorB.spotId, 'meeting-mirador');
  assert.equal(miradorB.notes.revision, 1);
  assert.equal(miradorB.notes.title, 'Mirador Notes');

  // Late joiner receives both spots' latest notes in welcome.
  const c = await connectClient(origin, 'Clara');
  assert.equal(c.welcome.meetingNotes['meeting-consejo'].title, 'Agenda v2');
  assert.equal(c.welcome.meetingNotes['meeting-consejo'].revision, 2);
  assert.equal(c.welcome.meetingNotes['meeting-mirador'].title, 'Mirador Notes');
  assert.equal(c.welcome.meetingNotes['meeting-mirador'].revision, 1);

  // Release presenter lock and clear meeting-consejo notes -> revision increments to 3.
  a.send({ type: 'meeting_slide', action: 'release', spotId: 'meeting-consejo' });
  await a.take('meeting_presenter');
  await b.take('meeting_presenter');
  await c.take('meeting_presenter');

  a.send({
    type: 'meeting_notes',
    action: 'clear',
    spotId: 'meeting-consejo',
    baseRevision: 2,
  });
  const clearedA = await a.take('meeting_notes');
  await b.take('meeting_notes');
  await c.take('meeting_notes');
  assert.equal(clearedA.action, 'clear');
  assert.equal(clearedA.notes.revision, 3);
  assert.equal(clearedA.notes.title, '');
  assert.equal(clearedA.notes.body, '');

  // Rate limiting: burst of 8 rapid updates in meeting-mirador is capped by token bucket.
  c.inbox.length = 0;
  for (let i = 0; i < 8; i += 1) {
    b.send({
      type: 'meeting_notes',
      action: 'update',
      spotId: 'meeting-mirador',
      title: `Burst ${i}`,
      body: `Line ${i}`,
    });
  }
  await delay(120);
  const burstPackets = c.inbox.filter(
    (m) => m.type === 'meeting_notes' && m.spotId === 'meeting-mirador',
  );
  assert.ok(burstPackets.length >= 1 && burstPackets.length <= 4);

  a.wire.close();
  b.wire.close();
  c.wire.close();
});

test('createPrivateMeetingRuntime handles notes accordion, presenter lock, debounced autosave, clipboard export in en/ko, and buffer replay', async () => {
  setLocale('en');
  const consejo = spots.find((s) => s.id === 'meeting-consejo');
  const mirador = spots.find((s) => s.id === 'meeting-mirador');
  assert.ok(consejo && mirador);

  const { byId, getElementById } = createFakeMeetingDom();
  let activeZone = consejo;
  const self = {
    id: 'p-self',
    name: 'Clara',
    x: consejo.x,
    north: consejo.north,
    floor: consejo.floor,
  };
  const actions = [];
  const toasts = [];
  const announcements = [];
  const copied = [];
  let clearInputCalls = 0;

  let nextTimerId = 1;
  const timers = new Map();
  const fakeSetTimeout = (fn, ms) => {
    const id = nextTimerId++;
    timers.set(id, { fn, ms });
    return id;
  };
  const fakeClearTimeout = (id) => {
    timers.delete(id);
  };

  const runtime = createPrivateMeetingRuntime({
    mountSlideReader: () => byId.get('meeting-slide-reader'),
    getElementById,
    getActiveZone: () => activeZone,
    getSelf: () => self,
    getWorld: () => ({
      getMeetingSlide: (spotId) => ({
        spotId,
        index: 0,
        total: 4,
        title: 'Welcome',
        subtitle: '',
        bullets: [],
        footer: '1 / 4',
      }),
    }),
    triggerMeetingNotesAction: (spotId, payload) => actions.push({ spotId, payload }),
    clearInput: () => {
      clearInputCalls += 1;
    },
    showToast: (title, detail) => toasts.push({ title, detail }),
    announcer: {
      announcePolite: (text, opts) => announcements.push({ text, opts }),
      resetKey: () => {},
    },
    copyText: async (text) => {
      copied.push(text);
    },
    t,
    localizeSpot,
    setTimeoutFn: fakeSetTimeout,
    clearTimeoutFn: fakeClearTimeout,
  });

  // Replay buffered welcome snapshot with existing notes in meeting-consejo.
  const buffer = createMeetingPacketBuffer();
  buffer.setWelcomeSnapshot(
    {
      meetingPresenters: {},
      meetingPolls: {},
      meetingTimers: {},
      meetingNotes: {
        'meeting-consejo': {
          title: '<b>Kickoff</b>',
          body: '- Item 1\n- Item 2',
          revision: 2,
          updatedById: 'p-other',
          updatedByName: 'Alma',
          updatedAt: Date.UTC(2026, 11, 27, 14, 30),
        },
      },
      serverNow: 1000,
    },
    1000,
  );
  runtime.replayBufferedState(buffer.drain());

  // Notes summary shows title, inputs populated via .value (no HTML interpretation).
  assert.equal(byId.get('meeting-notes-summary').textContent, '<b>Kickoff</b>');
  assert.equal(byId.get('meeting-notes-summary').dataset.state, 'present');
  assert.equal(byId.get('meeting-notes-title-input').value, '<b>Kickoff</b>');
  assert.equal(byId.get('meeting-notes-body-input').value, '- Item 1\n- Item 2');
  assert.match(byId.get('meeting-notes-meta').textContent, /Alma/);

  // Toggle Notes panel open -> closes Timer/Poll if open.
  byId.get('meeting-notes-toggle').click();
  assert.equal(byId.get('meeting-notes-body').hidden, false);
  assert.equal(byId.get('meeting-notes-toggle').getAttribute('aria-selected'), 'true');
  byId.get('meeting-timer-toggle').click();
  assert.equal(byId.get('meeting-notes-body').hidden, true);
  assert.equal(byId.get('meeting-timer-body').hidden, false);
  byId.get('meeting-notes-toggle').click();
  assert.equal(byId.get('meeting-notes-body').hidden, false);

  // Focusing notes inputs clears held movement input.
  byId.get('meeting-notes-title-input').focus();
  byId.get('meeting-notes-body-input').focus();
  assert.equal(clearInputCalls, 2);

  // Typing triggers debounced auto-save (>= 800 ms), not immediate emit per keystroke.
  byId.get('meeting-notes-title-input').value = 'Updated Agenda';
  byId.get('meeting-notes-title-input').dispatchEvent({ type: 'input' });
  byId.get('meeting-notes-body-input').value = '- Item 1\n- Item 3';
  byId.get('meeting-notes-body-input').dispatchEvent({ type: 'input' });
  assert.equal(actions.length, 0);
  assert.equal(timers.size, 1);
  const [pendingTimer] = [...timers.values()];
  assert.equal(pendingTimer.ms, MEETING_NOTES_AUTOSAVE_DEBOUNCE_MS);

  pendingTimer.fn();
  assert.equal(actions.length, 1);
  assert.deepEqual(actions[0], {
    spotId: 'meeting-consejo',
    payload: {
      action: 'update',
      title: 'Updated Agenda',
      body: '- Item 1\n- Item 3',
      baseRevision: 2,
    },
  });

  // Copy Markdown in English -> formats spot name, title, body, and announces.
  byId.get('meeting-notes-copy').click();
  await Promise.resolve();
  assert.equal(copied.length, 1);
  assert.match(copied[0], /^# /);
  assert.match(copied[0], /## Updated Agenda/);
  assert.match(copied[0], /- Item 3/);
  assert.equal(toasts.at(-1).detail, t('meeting.notesCopiedToast'));
  assert.equal(announcements.at(-1).opts.dedupeKey, MEETING_NOTES_ANNOUNCE_KEY);

  // Copy Markdown in Korean -> localized feedback.
  setLocale('ko');
  runtime.refreshLocale();
  byId.get('meeting-notes-copy').click();
  await Promise.resolve();
  assert.equal(toasts.at(-1).detail, t('meeting.notesCopiedToast'));
  assert.match(toasts.at(-1).detail, /[가-힣]/);
  setLocale('en');
  runtime.refreshLocale();

  // Presenter lock by another user disables edit controls and shows lock notice, keeping Copy enabled.
  runtime.applyPacket({
    type: 'meeting_presenter',
    spotId: 'meeting-consejo',
    presenterId: 'p-other',
    presenterName: 'Alma',
  });
  assert.equal(byId.get('meeting-notes-title-input').disabled, true);
  assert.equal(byId.get('meeting-notes-body-input').disabled, true);
  assert.equal(byId.get('meeting-notes-save').disabled, true);
  assert.equal(byId.get('meeting-notes-clear').disabled, true);
  assert.equal(byId.get('meeting-notes-copy').disabled, false);
  assert.equal(byId.get('meeting-notes-lock-notice').hidden, false);
  assert.match(byId.get('meeting-notes-lock-notice').textContent, /Alma/);

  // Switching to meeting-mirador shows independent empty notes.
  activeZone = mirador;
  runtime.setActiveZone(mirador);
  assert.equal(byId.get('meeting-notes-summary').dataset.state, 'empty');
  assert.equal(byId.get('meeting-notes-title-input').value, '');
  assert.equal(byId.get('meeting-notes-body-input').value, '');

  // Conflict sync packet refreshes local state and notifies user.
  const notesMap = new Map();
  const conflictToasts = [];
  const applied = applyMeetingNotesPacket(
    {
      type: 'meeting_notes',
      action: 'sync',
      spotId: 'meeting-consejo',
      conflict: true,
      notes: normalizeMeetingNotes({ title: 'Server Latest', body: 'Fresh', revision: 5 }),
    },
    {
      self,
      meetingNotes: notesMap,
      showToast: (title, detail) => conflictToasts.push({ title, detail }),
      t,
    },
  );
  assert.equal(applied, true);
  assert.equal(notesMap.get('meeting-consejo').revision, 5);
  assert.equal(conflictToasts[0].detail, t('meeting.notesConflictToast'));

  runtime.reset();
});

test('Meeting Notes preserves keyboard focus on save, clear, presenter lock, and fallback', () => {
  setLocale('en');
  const consejo = spots.find((s) => s.id === 'meeting-consejo');
  assert.ok(consejo);

  const byId = new Map();
  const doc = {
    body: null,
    activeElement: null,
    contains(node) {
      return Boolean(node && node.isConnected !== false);
    },
    createElement(tag) {
      return register('', tag);
    },
    getElementById(id) {
      return byId.get(id) ?? null;
    },
  };

  function register(id, tag = 'div') {
    const attrs = new Map();
    const listeners = new Map();
    const children = [];
    const el = {
      id,
      tagName: tag.toUpperCase(),
      hidden: false,
      disabled: false,
      inert: false,
      isConnected: true,
      parentElement: null,
      textContent: '',
      value: '',
      className: '',
      dataset: {},
      style: {},
      children,
      ownerDocument: doc,
      lastFocusOptions: null,
      contains(node) {
        if (!node) return false;
        if (node === el) return true;
        return children.some((child) => child.contains(node));
      },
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
        child.parentElement = el;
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
        if (el.disabled) return;
        this.dispatchEvent({ type: 'click', preventDefault() {} });
      },
      querySelector() {
        return null;
      },
      querySelectorAll() {
        return [];
      },
      focus(opts) {
        el.lastFocusOptions = opts ?? null;
        doc.activeElement = el;
        this.dispatchEvent({ type: 'focus' });
      },
    };
    if (id) byId.set(id, el);
    return el;
  }

  doc.body = register('body', 'body');
  doc.activeElement = doc.body;

  const reader = register('meeting-slide-reader', 'div');
  const notesToggle = register('meeting-notes-toggle', 'button');
  const notesBody = register('meeting-notes-body', 'div');
  const notesTitle = register('meeting-notes-title-input', 'input');
  const notesBodyInput = register('meeting-notes-body-input', 'textarea');
  const notesSave = register('meeting-notes-save', 'button');
  const notesCopy = register('meeting-notes-copy', 'button');
  const notesClear = register('meeting-notes-clear', 'button');
  register('meeting-notes-summary', 'span');
  register('meeting-notes-meta', 'p');
  register('meeting-notes-save-state', 'span');
  register('meeting-notes-lock-notice', 'p');
  register('meeting-slide-toggle', 'button');
  register('meeting-slide-body', 'div');
  register('meeting-timer-toggle', 'button');
  register('meeting-timer-body', 'div');
  register('meeting-poll-toggle', 'button');
  register('meeting-poll-body', 'div');

  reader.appendChild(notesToggle);
  reader.appendChild(notesBody);
  notesBody.appendChild(notesTitle);
  notesBody.appendChild(notesBodyInput);
  notesBody.appendChild(notesSave);
  notesBody.appendChild(notesCopy);
  notesBody.appendChild(notesClear);
  byId.get('meeting-slide-body').hidden = true;
  byId.get('meeting-timer-body').hidden = true;
  byId.get('meeting-poll-body').hidden = true;
  notesBody.hidden = true;

  let focusWorldCalls = 0;
  const worldCanvas = register('world-canvas', 'canvas');
  const focusWorld = () => {
    focusWorldCalls += 1;
    worldCanvas.focus({ preventScroll: true });
  };

  const self = {
    id: 'p-self',
    name: 'Clara',
    x: consejo.x,
    north: consejo.north,
    floor: consejo.floor,
  };

  const runtime = createPrivateMeetingRuntime({
    mountSlideReader: () => reader,
    getElementById: (id) => byId.get(id) ?? null,
    getActiveZone: () => consejo,
    getSelf: () => self,
    getWorld: () => ({
      getMeetingSlide: (spotId) => ({
        spotId,
        index: 0,
        total: 4,
        title: 'Welcome',
        subtitle: '',
        bullets: [],
        footer: '1 / 4',
      }),
    }),
    focusWorld,
    t,
    localizeSpot,
    setTimeoutFn: () => 1,
    clearTimeoutFn: () => {},
  });

  runtime.setActiveZone(consejo);
  notesToggle.click();
  assert.equal(notesBody.hidden, false);

  // 1. Save button disables after save completes -> focus moves from Save to Copy Markdown
  notesTitle.value = 'Sprint Notes';
  notesTitle.dispatchEvent({ type: 'input' });
  assert.equal(notesSave.disabled, false);
  notesSave.focus();
  assert.equal(doc.activeElement, notesSave);

  runtime.applyPacket({
    type: 'meeting_notes',
    action: 'update',
    spotId: 'meeting-consejo',
    actorId: 'p-self',
    notes: {
      title: 'Sprint Notes',
      body: '',
      revision: 1,
      updatedById: 'p-self',
      updatedByName: 'Clara',
      updatedAt: Date.UTC(2026, 11, 27, 15, 0),
    },
  });
  assert.equal(notesSave.disabled, true);
  assert.equal(notesCopy.disabled, false);
  assert.equal(notesClear.disabled, false);
  assert.equal(doc.activeElement, notesCopy);
  assert.notEqual(doc.activeElement, doc.body);

  // 2. Presenter lock while focused on Title input (with saved notes) -> moves focus to Copy Markdown
  notesTitle.focus();
  assert.equal(doc.activeElement, notesTitle);
  runtime.applyPacket({
    type: 'meeting_presenter',
    spotId: 'meeting-consejo',
    presenterId: 'p-other',
    presenterName: 'Alma',
  });
  assert.equal(notesTitle.disabled, true);
  assert.equal(notesBodyInput.disabled, true);
  assert.equal(notesCopy.disabled, false);
  assert.equal(doc.activeElement, notesCopy);

  // Release presenter lock so Clara can clear notes
  runtime.applyPacket({
    type: 'meeting_presenter',
    spotId: 'meeting-consejo',
    presenterId: null,
    presenterName: '',
  });
  assert.equal(notesTitle.disabled, false);
  assert.equal(notesClear.disabled, false);

  // 3. Clear button disables after clear completes -> focus moves from Clear to Title input
  notesClear.focus();
  assert.equal(doc.activeElement, notesClear);
  runtime.applyPacket({
    type: 'meeting_notes',
    action: 'clear',
    spotId: 'meeting-consejo',
    notes: createEmptyMeetingNotes(),
  });
  assert.equal(notesClear.disabled, true);
  assert.equal(notesCopy.disabled, true);
  assert.equal(notesSave.disabled, true);
  assert.equal(doc.activeElement, notesTitle);
  assert.notEqual(doc.activeElement, doc.body);

  // 4. Presenter lock while focused on Body input (with empty notes) -> Copy is disabled, moves focus to notesToggle
  notesBodyInput.focus();
  assert.equal(doc.activeElement, notesBodyInput);
  runtime.applyPacket({
    type: 'meeting_presenter',
    spotId: 'meeting-consejo',
    presenterId: 'p-other',
    presenterName: 'Alma',
  });
  assert.equal(notesBodyInput.disabled, true);
  assert.equal(notesCopy.disabled, true);
  assert.equal(doc.activeElement, notesToggle);
  assert.notEqual(doc.activeElement, doc.body);

  // 5. Fallback to focusWorld when no in-panel candidates are focusable
  runtime.applyPacket({
    type: 'meeting_presenter',
    spotId: 'meeting-consejo',
    presenterId: null,
    presenterName: '',
  });
  notesToggle.disabled = true;
  notesTitle.focus();
  runtime.applyPacket({
    type: 'meeting_presenter',
    spotId: 'meeting-consejo',
    presenterId: 'p-other',
    presenterName: 'Alma',
  });
  assert.equal(focusWorldCalls, 1);
  assert.equal(doc.activeElement, worldCanvas);

  runtime.reset();
});
