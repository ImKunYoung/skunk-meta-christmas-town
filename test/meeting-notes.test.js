import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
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
import { createMeetingPacketBuffer, dispatchMeetingActionPacket } from '../src/hud-session.js';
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
    'meeting-notes-conflict-banner',
    'meeting-notes-conflict-text',
    'meeting-notes-load-latest',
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
  byId.get('meeting-notes-conflict-banner').hidden = true;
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
  assert.match(MEETING_SLIDE_READER_HTML, /id="meeting-notes-conflict-banner"[^>]*hidden/);
  assert.match(MEETING_SLIDE_READER_HTML, /id="meeting-notes-conflict-text"/);
  assert.match(MEETING_SLIDE_READER_HTML, /id="meeting-notes-load-latest"/);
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

  // Alma saves notes -> author gets compact revision ack; nearby Beto gets full note.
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
  assert.equal(updateA.notes.title, undefined);
  assert.equal(updateA.notes.body, undefined);
  assert.equal(updateA.notes.updatedByName, 'Alma');
  assert.equal(updateB.notes.revision, 1);
  assert.equal(updateB.notes.title, 'Agenda');
  assert.equal(updateB.notes.body, '- Launch plan\n- Owners');
  assert.equal(updateB.notes.updatedByName, 'Alma');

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
  const update2B = await b.take('meeting_notes');
  assert.equal(update2A.notes.revision, 2);
  assert.equal(update2A.notes.title, undefined);
  assert.equal(update2B.notes.revision, 2);
  assert.equal(update2B.notes.title, 'Agenda v2');

  // Independent per-spot notes: Beto teleports to meeting-mirador and writes separate notes.
  // Distant Alma (in meeting-consejo) does NOT receive meeting-mirador updates.
  await teleportToSpot(b, 'meeting-mirador');
  a.inbox.length = 0;
  b.send({
    type: 'meeting_notes',
    action: 'update',
    spotId: 'meeting-mirador',
    title: 'Mirador Notes',
    body: '- Rooftop music',
    baseRevision: 0,
  });
  const miradorB = await b.take('meeting_notes');
  assert.equal(miradorB.spotId, 'meeting-mirador');
  assert.equal(miradorB.notes.revision, 1);
  assert.equal(miradorB.notes.title, undefined);
  await delay(60);
  assert.equal(a.inbox.filter((m) => m.type === 'meeting_notes').length, 0);

  // Late joiner receives both spots' latest notes in welcome.
  const c = await connectClient(origin, 'Clara');
  assert.equal(c.welcome.meetingNotes['meeting-consejo'].title, 'Agenda v2');
  assert.equal(c.welcome.meetingNotes['meeting-consejo'].revision, 2);
  assert.equal(c.welcome.meetingNotes['meeting-mirador'].title, 'Mirador Notes');
  assert.equal(c.welcome.meetingNotes['meeting-mirador'].revision, 1);

  // Release presenter lock and clear meeting-consejo notes -> revision increments to 3.
  // Distant Beto (meeting-mirador) and Clara (spawn) do not receive the clear broadcast.
  a.send({ type: 'meeting_slide', action: 'release', spotId: 'meeting-consejo' });
  await a.take('meeting_presenter');
  await b.take('meeting_presenter');
  await c.take('meeting_presenter');

  b.inbox.length = 0;
  c.inbox.length = 0;
  a.send({
    type: 'meeting_notes',
    action: 'clear',
    spotId: 'meeting-consejo',
    baseRevision: 2,
  });
  const clearedA = await a.take('meeting_notes');
  assert.equal(clearedA.action, 'clear');
  assert.equal(clearedA.notes.revision, 3);
  assert.equal(clearedA.notes.title, '');
  assert.equal(clearedA.notes.body, '');
  await delay(60);
  assert.equal(b.inbox.filter((m) => m.type === 'meeting_notes').length, 0);
  assert.equal(c.inbox.filter((m) => m.type === 'meeting_notes').length, 0);

  // Rate limiting: burst of 8 rapid updates in meeting-mirador is capped by token bucket.
  // Move Clara into meeting-mirador so she receives the scoped broadcasts.
  await teleportToSpot(c, 'meeting-mirador');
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

test('meeting_notes isolates out-of-spot peers, hydrates on walk/teleport entry without redundant resync, and preserves 8 m bystander parity', async (testCtx) => {
  const { origin } = await startServer(testCtx, { moveFlushIntervalMs: 10 });
  const consejo = spots.find((s) => s.id === 'meeting-consejo');
  assert.ok(consejo);

  const author = await connectClient(origin, 'Alma');
  const bystander = await connectClient(origin, 'Beto');
  const distant = await connectClient(origin, 'Clara');

  await teleportToSpot(author, 'meeting-consejo');
  const bystanderTp = await teleportToSpot(bystander, 'meeting-consejo');

  // Walk along an unobstructed ray (255 deg) from meeting-consejo in small server-accepted steps.
  const rayRad = (255 * Math.PI) / 180;
  let bystanderPos = { x: bystanderTp.x, north: bystanderTp.north };
  async function walkToRayDist(client, targetDist) {
    const targetX = Number((consejo.x + Math.cos(rayRad) * targetDist).toFixed(2));
    const targetNorth = Number((consejo.north + Math.sin(rayRad) * targetDist).toFixed(2));
    for (;;) {
      const dx = targetX - bystanderPos.x;
      const dn = targetNorth - bystanderPos.north;
      const rem = Math.hypot(dx, dn);
      if (rem <= 1e-3) break;
      const isFinal = rem <= 0.45;
      const nextX = isFinal ? targetX : Number((bystanderPos.x + (dx / rem) * 0.45).toFixed(2));
      const nextNorth = isFinal
        ? targetNorth
        : Number((bystanderPos.north + (dn / rem) * 0.45).toFixed(2));
      client.send({ type: 'move', x: nextX, north: nextNorth, angle: 0, sitting: false });
      bystanderPos = { x: nextX, north: nextNorth };
      await delay(100);
      if (isFinal) break;
    }
  }

  // Move bystander to 8 m from consejo center (outside 6.2 m spot radius, inside 10.2 m halo).
  await walkToRayDist(bystander, 8);
  bystander.inbox.length = 0;
  distant.inbox.length = 0;

  // Author sends 3 updates while Clara is distant (at spawn, >> 10.2 m away).
  for (let rev = 1; rev <= 3; rev += 1) {
    author.send({
      type: 'meeting_notes',
      action: 'update',
      spotId: 'meeting-consejo',
      title: `Rev ${rev} Title`,
      body: `Body for revision ${rev}`,
      baseRevision: rev - 1,
    });
    const ack = await author.take('meeting_notes');
    assert.equal(ack.action, 'update');
    assert.equal(ack.notes.revision, rev);
    assert.equal(ack.notes.title, undefined);
    assert.equal(ack.notes.body, undefined);

    const bystanderPkt = await bystander.take('meeting_notes');
    assert.equal(bystanderPkt.action, 'update');
    assert.equal(bystanderPkt.notes.revision, rev);
    assert.equal(bystanderPkt.notes.title, `Rev ${rev} Title`);
    assert.equal(bystanderPkt.notes.body, `Body for revision ${rev}`);
  }

  // Distant peer receives 0 meeting_notes packets during all 3 updates.
  await delay(60);
  assert.equal(distant.inbox.filter((m) => m.type === 'meeting_notes').length, 0);

  // Distant peer teleports into meeting-consejo -> receives a single non-conflict sync at revision 3.
  distant.inbox.length = 0;
  await teleportToSpot(distant, 'meeting-consejo');
  const syncPkt = await distant.take('meeting_notes');
  assert.equal(syncPkt.action, 'sync');
  assert.equal(syncPkt.conflict, false);
  assert.equal(syncPkt.spotId, 'meeting-consejo');
  assert.equal(syncPkt.notes.revision, 3);
  assert.equal(syncPkt.notes.title, 'Rev 3 Title');
  assert.equal(syncPkt.notes.body, 'Body for revision 3');

  // Leaving and re-entering without new edits does NOT send a redundant sync packet.
  await teleportToSpot(distant, 'meeting-mirador');
  distant.inbox.length = 0;
  await teleportToSpot(distant, 'meeting-consejo');
  await delay(60);
  assert.equal(distant.inbox.filter((m) => m.type === 'meeting_notes').length, 0);

  // Walk bystander outside the 10.2 m halo (to 11.2 m) -> receives 0 packets on update & clear.
  await walkToRayDist(bystander, 11.2);
  bystander.inbox.length = 0;

  author.send({
    type: 'meeting_notes',
    action: 'update',
    spotId: 'meeting-consejo',
    title: 'Rev 4 Title',
    body: 'Body 4',
    baseRevision: 3,
  });
  await author.take('meeting_notes');
  await distant.take('meeting_notes');

  author.send({
    type: 'meeting_notes',
    action: 'clear',
    spotId: 'meeting-consejo',
    baseRevision: 4,
  });
  await author.take('meeting_notes');
  await distant.take('meeting_notes');

  await delay(60);
  assert.equal(bystander.inbox.filter((m) => m.type === 'meeting_notes').length, 0);

  // Walking back inside the 10.2 m halo (to 9.6 m) hydrates bystander with a single sync at rev 5.
  await walkToRayDist(bystander, 9.6);
  const walkSync = await bystander.take('meeting_notes');
  assert.equal(walkSync.action, 'sync');
  assert.equal(walkSync.conflict, false);
  assert.equal(walkSync.spotId, 'meeting-consejo');
  assert.equal(walkSync.notes.revision, 5);
  assert.equal(walkSync.notes.title, '');
  assert.equal(walkSync.notes.body, '');

  // Walking further into the spot does not send another sync packet.
  bystander.inbox.length = 0;
  await walkToRayDist(bystander, 8);
  await delay(60);
  assert.equal(bystander.inbox.filter((m) => m.type === 'meeting_notes').length, 0);

  author.wire.close();
  bystander.wire.close();
  distant.wire.close();
});

test('compact author ack merges committed local draft, clears dirty state, and preserves saved toast while 8 m bystander gets update toast', () => {
  setLocale('en');
  const consejo = spots.find((s) => s.id === 'meeting-consejo');
  assert.ok(consejo);

  const { byId, getElementById } = createFakeMeetingDom();
  const self = {
    id: 'p-author',
    name: 'Alma',
    x: consejo.x,
    north: consejo.north,
    floor: consejo.floor,
  };
  const actions = [];
  const toasts = [];
  const runtime = createPrivateMeetingRuntime({
    mountSlideReader: () => byId.get('meeting-slide-reader'),
    getElementById,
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
    triggerMeetingNotesAction: (spotId, payload) => actions.push({ spotId, payload }),
    showToast: (title, detail) => toasts.push({ title, detail }),
    t,
    localizeSpot,
    setTimeoutFn: () => 1,
    clearTimeoutFn: () => {},
  });

  runtime.setActiveZone(consejo);
  byId.get('meeting-notes-title-input').value = 'Compact Ack Title';
  byId.get('meeting-notes-title-input').dispatchEvent({ type: 'input' });
  byId.get('meeting-notes-body-input').value = '- Bullet 1\n- Bullet 2';
  byId.get('meeting-notes-body-input').dispatchEvent({ type: 'input' });
  assert.equal(runtime.controller.isNotesDirty(), true);

  byId.get('meeting-notes-save').click();
  assert.equal(actions.length, 1);

  // Server replies with compact metadata-only ack (no title/body).
  const applied = runtime.applyPacket({
    type: 'meeting_notes',
    action: 'update',
    spotId: 'meeting-consejo',
    actorId: 'p-author',
    actorName: 'Alma',
    notes: {
      revision: 1,
      updatedById: 'p-author',
      updatedByName: 'Alma',
      updatedAt: Date.UTC(2026, 11, 27, 15, 0),
    },
  });
  assert.equal(applied, true);
  assert.equal(runtime.controller.isNotesDirty(), false);
  assert.equal(byId.get('meeting-notes-title-input').value, 'Compact Ack Title');
  assert.equal(byId.get('meeting-notes-body-input').value, '- Bullet 1\n- Bullet 2');
  assert.equal(byId.get('meeting-notes-summary').textContent, 'Compact Ack Title');
  assert.equal(byId.get('meeting-notes-save').disabled, true);
  assert.equal(toasts.length, 1);
  assert.equal(toasts[0].detail, t('meeting.notesUpdatedToast', { name: 'Alma' }));

  // Next edit uses advanced revision 1 as baseRevision.
  byId.get('meeting-notes-title-input').value = 'Compact Ack Title v2';
  byId.get('meeting-notes-title-input').dispatchEvent({ type: 'input' });
  byId.get('meeting-notes-save').click();
  assert.equal(actions.length, 2);
  assert.equal(actions[1].payload.baseRevision, 1);

  // Bystander standing 8 m away receives update toast on full update packet.
  const bystanderToasts = [];
  const bystanderNotes = new Map();
  const bystanderSelf = {
    id: 'p-bystander',
    name: 'Beto',
    x: consejo.x + 8,
    north: consejo.north,
    floor: consejo.floor,
  };
  const bystanderApplied = applyMeetingNotesPacket(
    {
      type: 'meeting_notes',
      action: 'update',
      spotId: 'meeting-consejo',
      actorId: 'p-author',
      actorName: 'Alma',
      notes: {
        title: 'Compact Ack Title',
        body: '- Bullet 1\n- Bullet 2',
        revision: 1,
        updatedById: 'p-author',
        updatedByName: 'Alma',
        updatedAt: Date.UTC(2026, 11, 27, 15, 0),
      },
    },
    {
      self: bystanderSelf,
      meetingNotes: bystanderNotes,
      showToast: (title, detail) => bystanderToasts.push({ title, detail }),
      t,
    },
  );
  assert.equal(bystanderApplied, true);
  assert.equal(bystanderNotes.get('meeting-consejo').title, 'Compact Ack Title');
  assert.equal(bystanderToasts.length, 1);
  assert.equal(bystanderToasts[0].detail, t('meeting.notesUpdatedToast', { name: 'Alma' }));

  runtime.reset();
});

test('createMeetingPacketBuffer coalesces meeting_notes packets per spotId while preserving other packet types', () => {
  const buffer = createMeetingPacketBuffer({ maxPacketsPerSpot: 24 });
  buffer.enqueue(
    { type: 'meeting_slide', spotId: 'meeting-consejo', slideIndex: 1 },
    { receivedAt: 100 },
  );
  for (let rev = 1; rev <= 10; rev += 1) {
    buffer.enqueue(
      {
        type: 'meeting_notes',
        action: 'update',
        spotId: 'meeting-consejo',
        notes: { title: `Consejo ${rev}`, body: `Body ${rev}`, revision: rev },
      },
      { receivedAt: 100 + rev },
    );
  }
  for (let rev = 1; rev <= 5; rev += 1) {
    buffer.enqueue(
      {
        type: 'meeting_notes',
        action: 'update',
        spotId: 'meeting-mirador',
        notes: { title: `Mirador ${rev}`, body: `Body ${rev}`, revision: rev },
      },
      { receivedAt: 200 + rev },
    );
  }

  // Only 1 slide + 1 latest meeting_notes per spot (3 total, not 16).
  assert.equal(buffer.size(), 3);
  const drained = buffer.drain();
  assert.equal(drained.packets.length, 3);
  assert.equal(drained.packets[0].packet.type, 'meeting_slide');
  assert.equal(drained.packets[1].spotId, 'meeting-consejo');
  assert.equal(drained.packets[1].packet.notes.revision, 10);
  assert.equal(drained.packets[2].spotId, 'meeting-mirador');
  assert.equal(drained.packets[2].packet.notes.revision, 5);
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

test('Meeting Notes tracks draft baseRevision for concurrent conflict detection, pauses autosave on conflict, and advances baseRevision only on explicit save', async (testCtx) => {
  setLocale('en');
  const { origin } = await startServer(testCtx);
  const consejo = spots.find((s) => s.id === 'meeting-consejo');
  assert.ok(consejo);

  const userA = await connectClient(origin, 'Alma');
  const userB = await connectClient(origin, 'Beto');
  await teleportToSpot(userA, 'meeting-consejo');
  await teleportToSpot(userB, 'meeting-consejo');

  const { byId, getElementById } = createFakeMeetingDom();
  const toasts = [];
  const announcements = [];
  const sentPayloads = [];
  let nextTimerId = 1;
  const timers = new Map();

  const runtime = createPrivateMeetingRuntime({
    mountSlideReader: () => byId.get('meeting-slide-reader'),
    getElementById,
    getActiveZone: () => consejo,
    getSelf: () => ({
      id: userA.welcome.self.id,
      name: 'Alma',
      x: consejo.x,
      north: consejo.north,
      floor: consejo.floor,
    }),
    triggerMeetingNotesAction: (spotId, payload) => {
      sentPayloads.push({ spotId, payload });
      userA.send({ type: 'meeting_notes', spotId, ...payload });
      return true;
    },
    showToast: (title, detail) => toasts.push({ title, detail }),
    announcer: {
      announcePolite: (text, opts) => announcements.push({ text, opts }),
      resetKey: () => {},
    },
    t,
    localizeSpot,
    setTimeoutFn: (fn, ms) => {
      const id = nextTimerId++;
      timers.set(id, { fn, ms });
      return id;
    },
    clearTimeoutFn: (id) => timers.delete(id),
  });

  runtime.hydrateWelcomeSnapshot(userA.welcome);
  runtime.setActiveZone(consejo);

  // User A starts editing at revision 0.
  byId.get('meeting-notes-title-input').value = 'Alma Draft';
  byId.get('meeting-notes-title-input').dispatchEvent({ type: 'input' });
  byId.get('meeting-notes-body-input').value = 'Alma local edits';
  byId.get('meeting-notes-body-input').dispatchEvent({ type: 'input' });
  assert.equal(timers.size, 1);

  // User B saves revision 1 concurrently -> User A receives the remote update packet.
  userB.send({
    type: 'meeting_notes',
    action: 'update',
    spotId: 'meeting-consejo',
    title: 'Beto Saved',
    body: 'Beto server text',
    baseRevision: 0,
  });
  await userB.take('meeting_notes');
  const remoteUpdateForA = await userA.take('meeting_notes');
  assert.equal(remoteUpdateForA.notes.revision, 1);

  runtime.applyPacket(remoteUpdateForA);

  // Remote update must NOT overwrite User A's dirty inputs.
  assert.equal(byId.get('meeting-notes-title-input').value, 'Alma Draft');
  assert.equal(byId.get('meeting-notes-body-input').value, 'Alma local edits');
  assert.equal(runtime.controller.isNotesDirty(), true);

  // User A's autosave fires -> sends captured baseRevision: 0 (NOT overwritten cache revision 1).
  const [autosaveTimer] = [...timers.values()];
  timers.clear();
  autosaveTimer.fn();
  assert.equal(sentPayloads.length, 1);
  assert.equal(sentPayloads[0].payload.baseRevision, 0);

  // Server detects revision mismatch (0 !== 1) and sends conflict sync without overwriting User B.
  const conflictPacket = await userA.take('meeting_notes');
  assert.equal(conflictPacket.action, 'sync');
  assert.equal(conflictPacket.conflict, true);
  assert.equal(conflictPacket.notes.revision, 1);
  assert.equal(conflictPacket.notes.title, 'Beto Saved');

  runtime.applyPacket(conflictPacket);

  // Local inputs stay intact, conflict badge/banner and conflict toast show, autosave stays paused.
  assert.equal(byId.get('meeting-notes-title-input').value, 'Alma Draft');
  assert.equal(byId.get('meeting-notes-body-input').value, 'Alma local edits');
  assert.equal(byId.get('meeting-notes-save-state').dataset.state, 'conflict');
  assert.equal(byId.get('meeting-notes-save-state').textContent, t('meeting.notesStateConflict'));
  assert.equal(byId.get('meeting-notes-conflict-banner').hidden, false);
  assert.match(byId.get('meeting-notes-conflict-text').textContent, /Beto/);
  assert.equal(byId.get('meeting-notes-save').disabled, false);
  assert.equal(byId.get('meeting-notes-save').textContent, t('meeting.notesOverwrite'));
  assert.equal(byId.get('meeting-notes-save').dataset.conflict, 'true');
  assert.equal(byId.get('meeting-notes-clear').disabled, true);
  assert.equal(byId.get('meeting-notes-copy').disabled, false);
  assert.equal(toasts.at(-1).detail, t('meeting.notesConflictToast'));
  assert.equal(announcements.at(-1).opts.dedupeKey, MEETING_NOTES_ANNOUNCE_KEY);
  assert.equal(timers.size, 0);

  // Further typing during conflict keeps autosave paused.
  byId.get('meeting-notes-body-input').value = 'Alma merged edits';
  byId.get('meeting-notes-body-input').dispatchEvent({ type: 'input' });
  assert.equal(timers.size, 0);

  // Explicit Save (Overwrite shared notes) advances baseRevision to 1 and succeeds.
  byId.get('meeting-notes-save').click();
  assert.equal(sentPayloads.length, 2);
  assert.equal(sentPayloads[1].payload.baseRevision, 1);
  assert.equal(sentPayloads[1].payload.body, 'Alma merged edits');

  const ackForA = await userA.take('meeting_notes');
  const updateForB = await userB.take('meeting_notes');
  assert.equal(ackForA.action, 'update');
  assert.equal(ackForA.notes.revision, 2);
  assert.equal(updateForB.notes.body, 'Alma merged edits');

  runtime.applyPacket(ackForA);
  assert.equal(runtime.controller.isNotesDirty(), false);
  assert.equal(byId.get('meeting-notes-save-state').dataset.state, 'saved');
  assert.equal(byId.get('meeting-notes-conflict-banner').hidden, true);
  assert.equal(byId.get('meeting-notes-save').textContent, t('meeting.notesSave'));
  assert.equal(byId.get('meeting-notes-save').dataset.conflict, undefined);
  assert.equal(byId.get('meeting-notes-clear').disabled, false);

  userA.wire.close();
  userB.wire.close();
  runtime.reset();
});

test('Meeting Notes preserves characters typed while autosave is in flight and schedules one follow-up autosave', () => {
  setLocale('en');
  const consejo = spots.find((s) => s.id === 'meeting-consejo');
  assert.ok(consejo);

  const { byId, getElementById } = createFakeMeetingDom();
  const actions = [];
  let nextTimerId = 1;
  const timers = new Map();

  const runtime = createPrivateMeetingRuntime({
    mountSlideReader: () => byId.get('meeting-slide-reader'),
    getElementById,
    getActiveZone: () => consejo,
    getSelf: () => ({
      id: 'p-self',
      name: 'Alma',
      x: consejo.x,
      north: consejo.north,
      floor: consejo.floor,
    }),
    triggerMeetingNotesAction: (spotId, payload) => {
      actions.push({ spotId, payload });
      return true;
    },
    t,
    localizeSpot,
    setTimeoutFn: (fn, ms) => {
      const id = nextTimerId++;
      timers.set(id, { fn, ms });
      return id;
    },
    clearTimeoutFn: (id) => timers.delete(id),
  });

  runtime.setActiveZone(consejo);

  // Type initial text and let autosave fire.
  byId.get('meeting-notes-title-input').value = 'Sprint';
  byId.get('meeting-notes-title-input').dispatchEvent({ type: 'input' });
  byId.get('meeting-notes-body-input').value = 'Line 1';
  byId.get('meeting-notes-body-input').dispatchEvent({ type: 'input' });
  assert.equal(timers.size, 1);

  const [firstTimer] = [...timers.values()];
  timers.clear();
  firstTimer.fn();
  assert.equal(actions.length, 1);
  assert.equal(actions[0].payload.baseRevision, 0);
  assert.equal(actions[0].payload.title, 'Sprint');

  // While autosave #1 is in flight, user continues typing extra characters.
  byId.get('meeting-notes-title-input').value = 'Sprint Plan';
  byId.get('meeting-notes-title-input').dispatchEvent({ type: 'input' });
  byId.get('meeting-notes-body-input').value = 'Line 1\nLine 2';
  byId.get('meeting-notes-body-input').dispatchEvent({ type: 'input' });

  // Self-echo compact ack for autosave #1 arrives.
  runtime.applyPacket({
    type: 'meeting_notes',
    action: 'update',
    spotId: 'meeting-consejo',
    actorId: 'p-self',
    actorName: 'Alma',
    notes: {
      revision: 1,
      updatedById: 'p-self',
      updatedByName: 'Alma',
      updatedAt: Date.UTC(2026, 11, 27, 15, 0),
    },
  });

  // Extra characters remain untouched, dirty stays true, and exactly one follow-up autosave is scheduled.
  assert.equal(byId.get('meeting-notes-title-input').value, 'Sprint Plan');
  assert.equal(byId.get('meeting-notes-body-input').value, 'Line 1\nLine 2');
  assert.equal(runtime.controller.isNotesDirty(), true);
  assert.equal(byId.get('meeting-notes-save-state').dataset.state, 'unsaved');
  assert.equal(timers.size, 1);

  // Follow-up autosave uses advanced baseRevision: 1.
  const [followUpTimer] = [...timers.values()];
  timers.clear();
  followUpTimer.fn();
  assert.equal(actions.length, 2);
  assert.equal(actions[1].payload.baseRevision, 1);
  assert.equal(actions[1].payload.title, 'Sprint Plan');
  assert.equal(actions[1].payload.body, 'Line 1\nLine 2');

  // Ack for follow-up autosave clears dirty state because inputs now match.
  runtime.applyPacket({
    type: 'meeting_notes',
    action: 'update',
    spotId: 'meeting-consejo',
    actorId: 'p-self',
    actorName: 'Alma',
    notes: {
      revision: 2,
      updatedById: 'p-self',
      updatedByName: 'Alma',
      updatedAt: Date.UTC(2026, 11, 27, 15, 1),
    },
  });
  assert.equal(runtime.controller.isNotesDirty(), false);
  assert.equal(byId.get('meeting-notes-save-state').dataset.state, 'saved');
  assert.equal(timers.size, 0);

  runtime.reset();
});

test('Meeting Notes surfaces offline toast/announcer and preserves unsaved state when WebSocket is closed', () => {
  setLocale('en');
  const hudSessionSource = readFileSync(new URL('../src/hud-session.js', import.meta.url), 'utf8');
  assert.match(
    hudSessionSource,
    /function triggerMeetingNotesAction\(spotId, payload\) \{\s*return sendMeetingActionPacket\('meeting_notes', spotId, payload, \{\s*offlineTitleKey: 'meeting\.notesLabel',\s*offlineDedupeKey: 'meeting-notes',\s*\}\);\s*\}/,
  );

  const consejo = spots.find((s) => s.id === 'meeting-consejo');
  assert.ok(consejo);

  const { byId, getElementById } = createFakeMeetingDom();
  const sentPackets = [];
  const toasts = [];
  const announcements = [];
  const closedSocket = {
    readyState: 3, // CLOSED
    send: (raw) => sentPackets.push(JSON.parse(raw)),
  };
  const showToast = (title, detail, opts) => toasts.push({ title, detail, opts });
  const announcer = {
    announcePolite: (text, opts) => announcements.push({ text, opts }),
    resetKey: () => {},
  };

  const runtime = createPrivateMeetingRuntime({
    mountSlideReader: () => byId.get('meeting-slide-reader'),
    getElementById,
    getActiveZone: () => consejo,
    getSelf: () => ({
      id: 'p-self',
      name: 'Alma',
      x: consejo.x,
      north: consejo.north,
      floor: consejo.floor,
    }),
    triggerMeetingNotesAction: (spotId, payload) =>
      dispatchMeetingActionPacket({
        type: 'meeting_notes',
        spotId,
        payload,
        socket: closedSocket,
        openReadyState: 1,
        offlineTitleKey: 'meeting.notesLabel',
        offlineDedupeKey: MEETING_NOTES_ANNOUNCE_KEY,
        showToast,
        announcer,
        t,
      }),
    showToast,
    announcer,
    t,
    localizeSpot,
    setTimeoutFn: () => 1,
    clearTimeoutFn: () => {},
  });

  runtime.setActiveZone(consejo);
  byId.get('meeting-notes-title-input').value = 'Offline Title';
  byId.get('meeting-notes-title-input').dispatchEvent({ type: 'input' });
  byId.get('meeting-notes-body-input').value = 'Offline Body';
  byId.get('meeting-notes-body-input').dispatchEvent({ type: 'input' });

  byId.get('meeting-notes-save').click();

  assert.equal(sentPackets.length, 0);
  assert.equal(toasts.length, 1);
  assert.equal(toasts[0].title, t('meeting.notesLabel'));
  assert.equal(toasts[0].detail, t('meeting.offlineDetail'));
  const offlineToastAnnouncement = announcements.find(
    (entry) => entry.opts?.dedupeKey === MEETING_NOTES_ANNOUNCE_KEY,
  );
  assert.ok(offlineToastAnnouncement);
  assert.equal(offlineToastAnnouncement.text, t('meeting.offlineDetail'));
  assert.equal(runtime.controller.isNotesDirty(), true);
  assert.equal(byId.get('meeting-notes-save-state').dataset.state, 'offline');
  assert.equal(byId.get('meeting-notes-save-state').textContent, t('meeting.notesStateOffline'));
  assert.equal(byId.get('meeting-notes-title-input').value, 'Offline Title');
  assert.equal(byId.get('meeting-notes-body-input').value, 'Offline Body');

  runtime.reset();
});

test('Meeting Notes preserves offline drafts across hydrateWelcomeSnapshot, replays on matching revision, and alerts on revision conflict', () => {
  setLocale('en');
  const consejo = spots.find((s) => s.id === 'meeting-consejo');
  assert.ok(consejo);

  const { byId, getElementById } = createFakeMeetingDom();
  let online = false;
  const actions = [];
  const toasts = [];
  const announcements = [];

  const runtime = createPrivateMeetingRuntime({
    mountSlideReader: () => byId.get('meeting-slide-reader'),
    getElementById,
    getActiveZone: () => consejo,
    getSelf: () => ({
      id: 'p-self',
      name: 'Alma',
      x: consejo.x,
      north: consejo.north,
      floor: consejo.floor,
    }),
    triggerMeetingNotesAction: (spotId, payload) => {
      if (!online) return false;
      actions.push({ spotId, payload });
      return true;
    },
    showToast: (title, detail) => toasts.push({ title, detail }),
    announcer: {
      announcePolite: (text, opts) => announcements.push({ text, opts }),
      resetKey: () => {},
    },
    t,
    localizeSpot,
    setTimeoutFn: () => 1,
    clearTimeoutFn: () => {},
  });

  runtime.setActiveZone(consejo);

  // Edit and attempt save while offline at baseRevision 0.
  byId.get('meeting-notes-title-input').value = 'Reconnect Draft';
  byId.get('meeting-notes-title-input').dispatchEvent({ type: 'input' });
  byId.get('meeting-notes-save').click();
  assert.equal(actions.length, 0);

  // Reconnect with matching server revision (0) -> preserves draft and replays automatically.
  online = true;
  runtime.hydrateWelcomeSnapshot({
    meetingPresenters: {},
    meetingPolls: {},
    meetingTimers: {},
    meetingNotes: {
      'meeting-consejo': createEmptyMeetingNotes(),
    },
  });
  assert.equal(byId.get('meeting-notes-title-input').value, 'Reconnect Draft');
  assert.equal(actions.length, 1);
  assert.deepEqual(actions[0], {
    spotId: 'meeting-consejo',
    payload: {
      action: 'update',
      title: 'Reconnect Draft',
      body: '',
      baseRevision: 0,
    },
  });

  // Acknowledge that save so revision becomes 1.
  runtime.applyPacket({
    type: 'meeting_notes',
    action: 'update',
    spotId: 'meeting-consejo',
    actorId: 'p-self',
    notes: {
      revision: 1,
      updatedById: 'p-self',
      updatedByName: 'Alma',
      updatedAt: Date.UTC(2026, 11, 27, 15, 5),
    },
  });
  assert.equal(runtime.controller.isNotesDirty(), false);

  // Edit again offline at baseRevision 1.
  online = false;
  byId.get('meeting-notes-title-input').value = 'Offline Conflict Draft';
  byId.get('meeting-notes-title-input').dispatchEvent({ type: 'input' });
  byId.get('meeting-notes-save').click();
  assert.equal(actions.length, 1);

  // Reconnect with advanced server revision (2) -> preserves draft, does NOT auto-overwrite, alerts conflict.
  online = true;
  runtime.hydrateWelcomeSnapshot({
    meetingPresenters: {},
    meetingPolls: {},
    meetingTimers: {},
    meetingNotes: {
      'meeting-consejo': {
        title: 'Remote Updated While Offline',
        body: 'Server text',
        revision: 2,
        updatedById: 'p-other',
        updatedByName: 'Beto',
        updatedAt: Date.UTC(2026, 11, 27, 15, 6),
      },
    },
  });

  assert.equal(actions.length, 1);
  assert.equal(byId.get('meeting-notes-title-input').value, 'Offline Conflict Draft');
  assert.equal(byId.get('meeting-notes-save-state').dataset.state, 'conflict');
  assert.equal(byId.get('meeting-notes-save-state').textContent, t('meeting.notesStateConflict'));
  assert.equal(byId.get('meeting-notes-conflict-banner').hidden, false);
  assert.match(byId.get('meeting-notes-conflict-text').textContent, /Beto/);
  assert.equal(byId.get('meeting-notes-save').textContent, t('meeting.notesOverwrite'));
  assert.equal(byId.get('meeting-notes-clear').disabled, true);
  assert.equal(toasts.at(-1).detail, t('meeting.notesConflictToast'));
  assert.equal(announcements.at(-1).opts.dedupeKey, MEETING_NOTES_ANNOUNCE_KEY);

  // Explicit Save advances baseRevision to 2 and sends.
  byId.get('meeting-notes-save').click();
  assert.equal(actions.length, 2);
  assert.equal(actions[1].payload.baseRevision, 2);
  assert.equal(actions[1].payload.title, 'Offline Conflict Draft');

  runtime.reset();
});

test('Meeting Notes flushes immediately on spot switch when online, restores offline drafts on return, and preserves dirty drafts across presenter lock toggles', () => {
  setLocale('en');
  const consejo = spots.find((s) => s.id === 'meeting-consejo');
  const mirador = spots.find((s) => s.id === 'meeting-mirador');
  assert.ok(consejo && mirador);

  const { byId, getElementById } = createFakeMeetingDom();
  let activeZone = consejo;
  let online = true;
  const actions = [];
  const timers = new Map();
  let nextTimerId = 1;

  const runtime = createPrivateMeetingRuntime({
    mountSlideReader: () => byId.get('meeting-slide-reader'),
    getElementById,
    getActiveZone: () => activeZone,
    getSelf: () => ({
      id: 'p-self',
      name: 'Alma',
      x: (activeZone ?? consejo).x,
      north: (activeZone ?? consejo).north,
      floor: (activeZone ?? consejo).floor,
    }),
    triggerMeetingNotesAction: (spotId, payload) => {
      if (!online) return false;
      actions.push({ spotId, payload });
      return true;
    },
    t,
    localizeSpot,
    setTimeoutFn: (fn, ms) => {
      const id = nextTimerId++;
      timers.set(id, { fn, ms });
      return id;
    },
    clearTimeoutFn: (id) => timers.delete(id),
  });

  runtime.setActiveZone(consejo);

  // Type and leave spot within 800ms while online -> flushes immediately without waiting for timer.
  byId.get('meeting-notes-title-input').value = 'Quick Exit Note';
  byId.get('meeting-notes-title-input').dispatchEvent({ type: 'input' });
  assert.equal(timers.size, 1);
  assert.equal(actions.length, 0);

  activeZone = null;
  runtime.setActiveZone(null);
  assert.equal(timers.size, 0);
  assert.equal(actions.length, 1);
  assert.deepEqual(actions[0], {
    spotId: 'meeting-consejo',
    payload: {
      action: 'update',
      title: 'Quick Exit Note',
      body: '',
      baseRevision: 0,
    },
  });

  // Ack arrives after leaving.
  runtime.applyPacket({
    type: 'meeting_notes',
    action: 'update',
    spotId: 'meeting-consejo',
    actorId: 'p-self',
    notes: {
      revision: 1,
      updatedById: 'p-self',
      updatedByName: 'Alma',
      updatedAt: Date.UTC(2026, 11, 27, 15, 10),
    },
  });

  // Enter mirador while offline, type a draft, switch back to consejo, then return to mirador.
  online = false;
  activeZone = mirador;
  runtime.setActiveZone(mirador);
  byId.get('meeting-notes-title-input').value = 'Mirador Offline Draft';
  byId.get('meeting-notes-title-input').dispatchEvent({ type: 'input' });
  byId.get('meeting-notes-body-input').value = 'Keep me safe';
  byId.get('meeting-notes-body-input').dispatchEvent({ type: 'input' });

  activeZone = consejo;
  runtime.setActiveZone(consejo);
  assert.equal(byId.get('meeting-notes-title-input').value, 'Quick Exit Note');
  assert.equal(runtime.controller.isNotesDirty(), false);

  // Return to mirador -> offline draft is restored intact.
  activeZone = mirador;
  runtime.setActiveZone(mirador);
  assert.equal(byId.get('meeting-notes-title-input').value, 'Mirador Offline Draft');
  assert.equal(byId.get('meeting-notes-body-input').value, 'Keep me safe');
  assert.equal(runtime.controller.isNotesDirty(), true);
  assert.equal(byId.get('meeting-notes-save-state').dataset.state, 'offline');

  // Presenter lock toggled on and off while draft is dirty -> must NOT overwrite dirty inputs.
  runtime.applyPacket({
    type: 'meeting_presenter',
    spotId: 'meeting-mirador',
    presenterId: 'p-other',
    presenterName: 'Beto',
  });
  assert.equal(byId.get('meeting-notes-title-input').disabled, true);
  assert.equal(byId.get('meeting-notes-title-input').value, 'Mirador Offline Draft');

  runtime.applyPacket({
    type: 'meeting_presenter',
    spotId: 'meeting-mirador',
    presenterId: null,
    presenterName: '',
  });
  assert.equal(byId.get('meeting-notes-title-input').disabled, false);
  assert.equal(byId.get('meeting-notes-title-input').value, 'Mirador Offline Draft');
  assert.equal(byId.get('meeting-notes-body-input').value, 'Keep me safe');
  assert.equal(runtime.controller.isNotesDirty(), true);

  runtime.reset();
});

test('shared #meeting-lock-banner displays localized Notes lock copy while expanded and keeps Copy Markdown enabled', () => {
  setLocale('en');
  const { byId, getElementById } = createFakeMeetingDom();
  const makeSimpleEl = (id, hidden = true) => ({
    id,
    hidden,
    textContent: '',
    dataset: {},
    querySelector() {
      return null;
    },
  });
  byId.set('meeting-lock-banner', makeSimpleEl('meeting-lock-banner', true));
  byId.set('meeting-lock-banner-text', makeSimpleEl('meeting-lock-banner-text', false));

  const consejo = spots.find((s) => s.id === 'meeting-consejo');
  const runtime = createPrivateMeetingRuntime({
    mountSlideReader: () => byId.get('meeting-slide-reader'),
    getElementById,
    getSelf: () => ({
      id: 'p-self',
      name: 'Mina',
      x: consejo.x,
      north: consejo.north,
      floor: consejo.floor,
    }),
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
  runtime.applyPacket({
    type: 'meeting_notes',
    action: 'update',
    spotId: consejo.id,
    actorId: 'p-other',
    actorName: 'Alma',
    notes: {
      title: 'Agenda',
      body: '- Review',
      revision: 1,
      updatedById: 'p-other',
      updatedByName: 'Alma',
      updatedAt: Date.UTC(2026, 11, 27, 15, 0),
    },
  });

  // Lock applied while collapsed -> shared banner remains hidden.
  runtime.applyPacket({
    type: 'meeting_presenter',
    spotId: consejo.id,
    presenterId: 'p-other',
    presenterName: 'Alma',
  });
  assert.equal(byId.get('meeting-lock-banner').hidden, true);

  // Expanding Notes shows shared lock banner with Alma and keeps Copy Markdown enabled.
  byId.get('meeting-notes-toggle').click();
  assert.equal(byId.get('meeting-lock-banner').hidden, false);
  assert.equal(byId.get('meeting-lock-banner').dataset.tab, 'notes');
  assert.equal(
    byId.get('meeting-lock-banner-text').textContent,
    t('meeting.notesLockedNotice', { name: 'Alma' }),
  );
  assert.equal(byId.get('meeting-notes-copy').disabled, false);
  assert.equal(byId.get('meeting-notes-save').disabled, true);
  assert.equal(byId.get('meeting-notes-clear').disabled, true);

  // Releasing lock hides the shared banner and re-enables Notes inputs.
  runtime.applyPacket({
    type: 'meeting_presenter',
    spotId: consejo.id,
    presenterId: null,
    presenterName: '',
  });
  assert.equal(byId.get('meeting-lock-banner').hidden, true);
  assert.equal(byId.get('meeting-notes-title-input').disabled, false);
  assert.equal(byId.get('meeting-notes-body-input').disabled, false);

  runtime.reset();
});

test('Meeting Notes conflict banner supports Load latest recovery, Copy Markdown of local draft, zone re-entry persistence, presenter lock hiding, and Korean locale', async () => {
  setLocale('en');
  const consejo = spots.find((s) => s.id === 'meeting-consejo');
  assert.ok(consejo);

  const { byId, getElementById } = createFakeMeetingDom();
  let activeZone = consejo;
  const actions = [];
  const toasts = [];
  const announcements = [];
  const copied = [];
  const timers = new Map();
  let nextTimerId = 1;

  const runtime = createPrivateMeetingRuntime({
    mountSlideReader: () => byId.get('meeting-slide-reader'),
    getElementById,
    getActiveZone: () => activeZone,
    getSelf: () => ({
      id: 'p-self',
      name: 'Alma',
      x: consejo.x,
      north: consejo.north,
      floor: consejo.floor,
    }),
    triggerMeetingNotesAction: (spotId, payload) => {
      actions.push({ spotId, payload });
      return true;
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
    setTimeoutFn: (fn, ms) => {
      const id = nextTimerId++;
      timers.set(id, { fn, ms });
      return id;
    },
    clearTimeoutFn: (id) => timers.delete(id),
  });

  runtime.setActiveZone(consejo);

  // User starts editing a local draft.
  byId.get('meeting-notes-title-input').value = 'Alma Local Title';
  byId.get('meeting-notes-title-input').dispatchEvent({ type: 'input' });
  byId.get('meeting-notes-body-input').value = 'Alma local bullets';
  byId.get('meeting-notes-body-input').dispatchEvent({ type: 'input' });
  timers.clear();

  // Server sends conflict sync with Marisol's newer revision.
  runtime.applyPacket({
    type: 'meeting_notes',
    action: 'sync',
    conflict: true,
    spotId: 'meeting-consejo',
    notes: {
      title: 'Marisol Server Title',
      body: 'Marisol server notes',
      revision: 3,
      updatedById: 'p-marisol',
      updatedByName: 'Marisol',
      updatedAt: Date.UTC(2026, 11, 27, 14, 14),
    },
  });

  assert.equal(byId.get('meeting-notes-save-state').dataset.state, 'conflict');
  assert.equal(byId.get('meeting-notes-conflict-banner').hidden, false);
  assert.match(byId.get('meeting-notes-conflict-text').textContent, /Marisol/);
  assert.equal(byId.get('meeting-notes-load-latest').disabled, false);
  assert.equal(byId.get('meeting-notes-save').textContent, t('meeting.notesOverwrite'));
  assert.equal(byId.get('meeting-notes-clear').disabled, true);
  assert.equal(byId.get('meeting-notes-copy').disabled, false);

  // Copy Markdown copies the local draft while Clear is disabled.
  byId.get('meeting-notes-copy').click();
  await Promise.resolve();
  assert.equal(copied.length, 1);
  assert.match(copied[0], /## Alma Local Title/);
  assert.match(copied[0], /Alma local bullets/);

  // Clicking Clear during conflict is ignored and sends no clear packet.
  byId.get('meeting-notes-clear').click();
  assert.equal(actions.length, 0);

  // Presenter lock by another participant hides the conflict banner while locked, then restores it on unlock.
  runtime.applyPacket({
    type: 'meeting_presenter',
    spotId: 'meeting-consejo',
    presenterId: 'p-marisol',
    presenterName: 'Marisol',
  });
  assert.equal(byId.get('meeting-notes-lock-notice').hidden, false);
  assert.equal(byId.get('meeting-notes-conflict-banner').hidden, true);
  assert.equal(byId.get('meeting-notes-save-state').dataset.state, 'conflict');

  runtime.applyPacket({
    type: 'meeting_presenter',
    spotId: 'meeting-consejo',
    presenterId: null,
    presenterName: '',
  });
  assert.equal(byId.get('meeting-notes-lock-notice').hidden, true);
  assert.equal(byId.get('meeting-notes-conflict-banner').hidden, false);

  // Leaving and re-entering the meeting zone while unresolved still shows Conflict badge and banner.
  activeZone = null;
  runtime.setActiveZone(null);
  assert.equal(byId.get('meeting-notes-conflict-banner').hidden, true);
  assert.equal(actions.length, 0);

  activeZone = consejo;
  runtime.setActiveZone(consejo);
  assert.equal(byId.get('meeting-notes-title-input').value, 'Alma Local Title');
  assert.equal(byId.get('meeting-notes-body-input').value, 'Alma local bullets');
  assert.equal(byId.get('meeting-notes-save-state').dataset.state, 'conflict');
  assert.equal(byId.get('meeting-notes-conflict-banner').hidden, false);
  assert.equal(byId.get('meeting-notes-save').textContent, t('meeting.notesOverwrite'));

  // Korean locale renders localized conflict badge, banner, Load latest, and Overwrite labels.
  setLocale('ko');
  runtime.refreshLocale();
  assert.equal(byId.get('meeting-notes-save-state').textContent, t('meeting.notesStateConflict'));
  assert.equal(byId.get('meeting-notes-load-latest').textContent, t('meeting.notesLoadLatest'));
  assert.equal(byId.get('meeting-notes-save').textContent, t('meeting.notesOverwrite'));
  assert.match(byId.get('meeting-notes-conflict-text').textContent, /Marisol/);

  setLocale('en');
  runtime.refreshLocale();

  // Clicking Load latest replaces inputs with server notes, hides banner, sets Saved badge, and restores autosave.
  byId.get('meeting-notes-load-latest').click();
  assert.equal(byId.get('meeting-notes-title-input').value, 'Marisol Server Title');
  assert.equal(byId.get('meeting-notes-body-input').value, 'Marisol server notes');
  assert.equal(byId.get('meeting-notes-conflict-banner').hidden, true);
  assert.equal(byId.get('meeting-notes-save-state').dataset.state, 'saved');
  assert.equal(byId.get('meeting-notes-save-state').textContent, t('meeting.notesStateSaved'));
  assert.equal(byId.get('meeting-notes-save').textContent, t('meeting.notesSave'));
  assert.equal(byId.get('meeting-notes-save').dataset.conflict, undefined);
  assert.equal(byId.get('meeting-notes-clear').disabled, false);
  assert.equal(runtime.controller.isNotesDirty(), false);
  assert.equal(toasts.at(-1).detail, t('meeting.notesLoadedLatestToast'));
  assert.equal(announcements.at(-1).text, t('meeting.notesLoadedLatestToast'));
  assert.equal(announcements.at(-1).opts.dedupeKey, MEETING_NOTES_ANNOUNCE_KEY);

  // Future edits resume autosave automatically based on revision 3.
  byId.get('meeting-notes-body-input').value = 'Marisol server notes\n+ Alma follow-up';
  byId.get('meeting-notes-body-input').dispatchEvent({ type: 'input' });
  assert.equal(timers.size, 1);
  assert.equal(byId.get('meeting-notes-save-state').dataset.state, 'unsaved');
  const [resumedTimer] = [...timers.values()];
  timers.clear();
  resumedTimer.fn();
  assert.equal(actions.length, 1);
  assert.equal(actions[0].payload.baseRevision, 3);
  assert.equal(actions[0].payload.body, 'Marisol server notes\n+ Alma follow-up');

  runtime.reset();
});
