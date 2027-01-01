import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { VOICE_ID_BYTES, VOICE_SAMPLES } from '../shared/voice.js';
import { createActiveSpeakerHudController } from '../src/active-speaker-hud.js';
import {
  createHudRoomModerationController,
  createHudRoomSwitcherController,
  HOST_MODERATION_CONTROLS_HTML,
} from '../src/hud-room-switcher.js';
import { MESSAGES, setLocale, t } from '../src/i18n.js';

const MESSAGES_EN_HUD = MESSAGES.en;
const MESSAGES_KO_HUD = MESSAGES.ko;

import { createVisitorActionRows, syncVisitorHostActions } from '../src/visitor-card.js';
import {
  classifyRosterVoiceGroups,
  computePeerVoiceRange,
  countVisitorsInVoiceRange,
  DEFAULT_PRIVATE_VOICE_ZONES,
} from '../src/voice-range.js';
import { createVoiceZoneShellController } from '../src/voice-zone-shell.js';
import { joinRoomClient, startRoomServer } from './helpers/room-ws-harness.js';

const HANGUL = /[가-힣]/;
const SERVER_OPTIONS = {
  maxConnectionsPerIp: 32,
  maxPlayersPerIp: 32,
  joinRateBurst: 64,
  joinRateIntervalMs: 500,
};

const PRIVATE_ZONE = DEFAULT_PRIVATE_VOICE_ZONES[0];

async function expectNoBinaryFrame(client, waitMs = 120) {
  client.binaryFrames.length = 0;
  await new Promise((r) => setTimeout(r, waitMs));
  assert.equal(
    client.binaryFrames.length,
    0,
    `Expected no binary voice frame, got ${client.binaryFrames.length}`,
  );
}

function makeMockElement(tagName, id = '', ownerDocument = null) {
  const attrs = new Map();
  const children = [];
  const listeners = new Map();
  const classes = new Set();
  const styleProps = new Map();
  const el = {
    tagName: String(tagName).toUpperCase(),
    id,
    ownerDocument,
    type: '',
    className: '',
    textContent: '',
    title: '',
    hidden: false,
    disabled: false,
    inert: false,
    isConnected: true,
    dataset: {},
    children,
    parent: null,
    style: {
      setProperty(k, v) {
        styleProps.set(k, String(v));
      },
      getPropertyValue(k) {
        return styleProps.get(k) ?? '';
      },
    },
    classList: {
      add: (...c) => {
        for (const item of c) classes.add(item);
      },
      remove: (...c) => {
        for (const item of c) classes.delete(item);
      },
      toggle: (c, force) => {
        if (force === undefined) {
          if (classes.has(c)) classes.delete(c);
          else classes.add(c);
        } else if (force) {
          classes.add(c);
        } else {
          classes.delete(c);
        }
      },
      contains: (c) => classes.has(c) || String(el.className).split(/\s+/).includes(c),
    },
    setAttribute(k, v) {
      attrs.set(k, String(v));
    },
    getAttribute(k) {
      return attrs.has(k) ? attrs.get(k) : null;
    },
    hasAttribute(k) {
      return attrs.has(k);
    },
    removeAttribute(k) {
      attrs.delete(k);
    },
    append(...nodes) {
      for (const n of nodes) {
        if (n && typeof n === 'object') {
          n.parent = el;
          children.push(n);
        }
      }
    },
    replaceChildren(...nodes) {
      children.length = 0;
      el.append(...nodes);
    },
    contains(target) {
      if (!target) return false;
      if (target === el) return true;
      return children.some((c) => typeof c?.contains === 'function' && c.contains(target));
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      listeners.get(type)?.delete(fn);
    },
    dispatchEvent(event) {
      const evt = { target: el, ...event };
      for (const fn of [...(listeners.get(evt.type) ?? [])]) {
        fn(evt);
      }
    },
    click() {
      el.dispatchEvent({ type: 'click', preventDefault() {}, stopPropagation() {} });
    },
    focus() {
      if (el.ownerDocument) {
        el.ownerDocument.activeElement = el;
      }
    },
    blur() {
      if (el.ownerDocument?.activeElement === el) {
        el.ownerDocument.activeElement = null;
      }
    },
    getBoundingClientRect() {
      return { left: 100, top: 40, width: 120, height: 28, right: 220, bottom: 68 };
    },
  };
  return el;
}

function makeMockDoc() {
  return {
    activeElement: null,
    createElement(tag) {
      return makeMockElement(tag);
    },
    createElementNS(_ns, tag) {
      return makeMockElement(tag);
    },
  };
}

test('server: host megaphone and guest spotlight deliver room-wide voice and captions while preserving private zone isolation and listener autonomy', async (tCtx) => {
  const srv = await startRoomServer(tCtx, SERVER_OPTIONS);

  const host = await joinRoomClient(tCtx, srv.origin, 'Marisol', { roomId: 'townhall' });
  const guest = await joinRoomClient(tCtx, srv.origin, 'Mateo', { roomId: 'townhall' });
  const farListener = await joinRoomClient(tCtx, srv.origin, 'Elena', { roomId: 'townhall' });
  const privateListener = await joinRoomClient(tCtx, srv.origin, 'Sofia', { roomId: 'townhall' });
  const quietListener = await joinRoomClient(tCtx, srv.origin, 'Diego', { roomId: 'townhall' });

  // Keep host & guest at arrival; teleport farListener and quietListener to guitar-bazaar (>12m away),
  // and privateListener into a private meeting zone.
  host.send({ type: 'mic', enabled: true });
  guest.send({ type: 'mic', enabled: true });
  farListener.send({ type: 'teleport', targetType: 'spot', spotId: 'guitar-bazaar' });
  await farListener.nextPacket('teleport');
  quietListener.send({ type: 'teleport', targetType: 'spot', spotId: 'guitar-bazaar' });
  await quietListener.nextPacket('teleport');
  quietListener.send({ type: 'quiet', quietMode: true });
  privateListener.send({ type: 'teleport', targetType: 'spot', spotId: PRIVATE_ZONE.id });
  await privateListener.nextPacket('teleport');
  // Ensure privateListener is centered inside the private meeting zone.
  privateListener.send({
    type: 'move',
    x: PRIVATE_ZONE.x,
    north: PRIVATE_ZONE.north,
    floor: PRIVATE_ZONE.floor ?? 0,
    yaw: 0,
  });
  await new Promise((r) => setTimeout(r, 80));

  // Before megaphone, host speaking at arrival does NOT reach farListener at guitar-bazaar.
  const frame = Buffer.alloc(VOICE_SAMPLES, 0x55);
  host.sendBinary(frame);
  await expectNoBinaryFrame(farListener, 120);

  // Host enables megaphone.
  farListener.inbox.length = 0;
  host.inbox.length = 0;
  host.send({ type: 'set_megaphone', enabled: true });

  const [farSettings, hostResult] = await Promise.all([
    farListener.nextPacket((p) => p.type === 'room_settings'),
    host.nextPacket((p) => p.type === 'host_moderation_result' && p.action === 'set_megaphone'),
  ]);
  assert.equal(hostResult.enabled, true);
  assert.deepEqual(farSettings.roomSettings.spotlightSpeakerIds, [host.id]);

  // Now host voice frame reaches farListener at full volume (255),
  // but NOT privateListener (inside private zone) and NOT quietListener (quiet mode).
  farListener.binaryFrames.length = 0;
  privateListener.binaryFrames.length = 0;
  quietListener.binaryFrames.length = 0;
  host.sendBinary(frame);
  const farFrame = await farListener.nextBinary();
  assert.equal(farFrame.subarray(0, VOICE_ID_BYTES).toString('ascii'), host.id);
  assert.equal(farFrame[VOICE_ID_BYTES], 255);
  await expectNoBinaryFrame(privateListener, 100);
  await expectNoBinaryFrame(quietListener, 100);

  // Host caption reaches farListener with spotlightMode: 'megaphone'.
  host.send({ type: 'voice_caption', text: 'Welcome everyone!', final: true, seq: 1 });
  const farCaption = await farListener.nextPacket(
    (p) => p.type === 'voice_caption' && p.id === host.id,
  );
  assert.equal(farCaption.spotlightMode, 'megaphone');
  assert.equal(farCaption.text, 'Welcome everyone!');

  // If megaphone host enters a private meeting zone, megaphone is suppressed for outside listeners
  // and voice stays isolated to the private zone.
  host.send({ type: 'teleport', targetType: 'spot', spotId: PRIVATE_ZONE.id });
  await host.nextPacket('teleport');
  host.send({
    type: 'move',
    x: PRIVATE_ZONE.x,
    north: PRIVATE_ZONE.north,
    floor: PRIVATE_ZONE.floor ?? 0,
    yaw: 0,
  });
  await new Promise((r) => setTimeout(r, 80));

  farListener.binaryFrames.length = 0;
  privateListener.binaryFrames.length = 0;
  host.sendBinary(frame);
  const privFrame = await privateListener.nextBinary();
  assert.equal(privFrame.subarray(0, VOICE_ID_BYTES).toString('ascii'), host.id);
  assert.equal(privFrame[VOICE_ID_BYTES], 255);
  await expectNoBinaryFrame(farListener, 120);

  // Spotlight guest Mateo (still at arrival, >12m from farListener at guitar-bazaar).
  farListener.inbox.length = 0;
  guest.inbox.length = 0;
  host.send({ type: 'set_spotlight', targetId: guest.id, enabled: true });
  const [grantPkt, guestSettings] = await Promise.all([
    guest.nextPacket((p) => p.type === 'host_moderation' && p.action === 'spotlight_granted'),
    farListener.nextPacket(
      (p) =>
        p.type === 'room_settings' &&
        Array.isArray(p.roomSettings?.spotlightSpeakerIds) &&
        p.roomSettings.spotlightSpeakerIds.includes(guest.id),
    ),
  ]);
  assert.equal(grantPkt.byName, 'Marisol');
  assert.deepEqual(guestSettings.roomSettings.spotlightSpeakerIds, [host.id, guest.id]);

  // Guest voice reaches farListener at volume 255 and guest caption has spotlightMode: 'spotlight'.
  farListener.binaryFrames.length = 0;
  guest.sendBinary(frame);
  const guestFrame = await farListener.nextBinary();
  assert.equal(guestFrame.subarray(0, VOICE_ID_BYTES).toString('ascii'), guest.id);
  assert.equal(guestFrame[VOICE_ID_BYTES], 255);

  guest.send({ type: 'voice_caption', text: 'Thanks for having me!', final: true, seq: 1 });
  const guestCaption = await farListener.nextPacket(
    (p) => p.type === 'voice_caption' && p.id === guest.id,
  );
  assert.equal(guestCaption.spotlightMode, 'spotlight');

  // If farListener blocks guest, farListener no longer receives guest's spotlighted audio.
  farListener.send({ type: 'block_peer', targetId: guest.id, blocked: true });
  await new Promise((r) => setTimeout(r, 60));
  farListener.binaryFrames.length = 0;
  guest.sendBinary(frame);
  await expectNoBinaryFrame(farListener, 120);

  // Host ends guest spotlight -> guest receives spotlight_revoked.
  guest.inbox.length = 0;
  host.send({ type: 'set_spotlight', targetId: guest.id, enabled: false });
  await guest.nextPacket((p) => p.type === 'host_moderation' && p.action === 'spotlight_revoked');
});

test('server: enforces moderator permissions, Main District restriction, 3-speaker limit, and lifecycle cleanup', async (tCtx) => {
  const srv = await startRoomServer(tCtx, SERVER_OPTIONS);

  // Main District ignores megaphone requests (no room_settings or moderation result).
  const mainVisitor = await joinRoomClient(tCtx, srv.origin, 'MainGuest', { roomId: 'main' });
  mainVisitor.inbox.length = 0;
  mainVisitor.send({ type: 'set_megaphone', enabled: true });
  await mainVisitor.expectNone(
    (p) => p.type === 'room_settings' || p.type === 'host_moderation_result',
  );

  // Custom room with host + 4 guests.
  const host = await joinRoomClient(tCtx, srv.origin, 'Host', { roomId: 'panel' });
  const g1 = await joinRoomClient(tCtx, srv.origin, 'Guest1', { roomId: 'panel' });
  const g2 = await joinRoomClient(tCtx, srv.origin, 'Guest2', { roomId: 'panel' });
  const g3 = await joinRoomClient(tCtx, srv.origin, 'Guest3', { roomId: 'panel' });
  const g4 = await joinRoomClient(tCtx, srv.origin, 'Guest4', { roomId: 'panel' });

  // Non-moderator cannot enable megaphone.
  g1.inbox.length = 0;
  g1.send({ type: 'set_megaphone', enabled: true });
  await g1.expectNone((p) => p.type === 'room_settings' || p.type === 'host_moderation_result');

  // Promote g1 to co-host -> co-host can toggle own megaphone and spotlight g2.
  g1.inbox.length = 0;
  host.send({ type: 'set_cohost', targetId: g1.id, enabled: true });
  await g1.nextPacket((p) => p.type === 'room_settings' && p.roomSettings?.isCoHost === true);

  g1.inbox.length = 0;
  g1.send({ type: 'set_megaphone', enabled: true });
  const cohostMegaRes = await g1.nextPacket(
    (p) => p.type === 'host_moderation_result' && p.action === 'set_megaphone',
  );
  assert.equal(cohostMegaRes.enabled, true);

  // Co-host spotlights g2, host spotlights g3 -> 3 speakers active (g1, g2, g3).
  host.inbox.length = 0;
  g1.send({ type: 'set_spotlight', targetId: g2.id, enabled: true });
  await host.nextPacket(
    (p) =>
      p.type === 'room_settings' &&
      p.roomSettings?.spotlightSpeakerIds?.length === 2 &&
      p.roomSettings.spotlightSpeakerIds.includes(g2.id),
  );
  host.send({ type: 'set_spotlight', targetId: g3.id, enabled: true });
  await host.nextPacket(
    (p) =>
      p.type === 'room_settings' &&
      p.roomSettings?.spotlightSpeakerIds?.length === 3 &&
      p.roomSettings.spotlightSpeakerIds.includes(g3.id),
  );

  // 4th speaker (g4) hits the 3-speaker cap.
  host.send({ type: 'set_spotlight', targetId: g4.id, enabled: true });
  const limitResult = await host.nextPacket(
    (p) => p.type === 'host_moderation_result' && p.action === 'set_spotlight_limit',
  );
  assert.equal(limitResult.maxSpotlightSpeakers, 3);

  // Demoting co-host g1 clears g1's megaphone automatically.
  host.inbox.length = 0;
  host.send({ type: 'set_cohost', targetId: g1.id, enabled: false });
  await host.nextPacket(
    (p) =>
      p.type === 'room_settings' &&
      !p.roomSettings?.spotlightSpeakerIds?.includes(g1.id) &&
      !p.roomSettings?.coHostIds?.includes(g1.id),
  );

  // Disconnecting spotlighted guest g3 clears g3 automatically.
  host.inbox.length = 0;
  await g3.close(true);
  await host.nextPacket(
    (p) => p.type === 'room_settings' && !p.roomSettings?.spotlightSpeakerIds?.includes(g3.id),
  );

  // Host enables own megaphone, then transfers host to g2 -> former host's megaphone is cleared.
  host.inbox.length = 0;
  host.send({ type: 'set_megaphone', enabled: true });
  await host.nextPacket(
    (p) => p.type === 'room_settings' && p.roomSettings?.spotlightSpeakerIds?.includes(host.id),
  );
  g2.inbox.length = 0;
  host.send({ type: 'transfer_host', targetId: g2.id });
  await g2.nextPacket(
    (p) =>
      p.type === 'room_settings' &&
      p.roomSettings?.isHost === true &&
      !p.roomSettings?.spotlightSpeakerIds?.includes(host.id),
  );
});

test('client: voice-range computes megaphone and guest spotlight while isolating private zones', () => {
  const self = { id: 'host-1', x: 0, north: 0, floor: 0 };
  const farGuest = { id: 'guest-1', x: 60, north: 0, floor: 0 };
  const privGuest = {
    id: 'priv-1',
    x: PRIVATE_ZONE.x,
    north: PRIVATE_ZONE.north,
    floor: PRIVATE_ZONE.floor ?? 0,
  };
  const spotlightSpeakerIds = ['host-1', 'guest-1'];
  const isPeerModerator = (id) => id === 'host-1';

  const farRange = computePeerVoiceRange(self, farGuest, {
    spotlightSpeakerIds,
    isPeerModerator,
  });
  assert.equal(farRange.tier, 'full');
  assert.equal(farRange.isSpotlight, true);
  assert.equal(farRange.spotlightSource, 'spotlight');

  const hostRangeFromFar = computePeerVoiceRange(farGuest, self, {
    spotlightSpeakerIds,
    isPeerModerator,
  });
  assert.equal(hostRangeFromFar.tier, 'full');
  assert.equal(hostRangeFromFar.isSpotlight, true);
  assert.equal(hostRangeFromFar.spotlightSource, 'megaphone');

  const privRange = computePeerVoiceRange(self, privGuest, {
    spotlightSpeakerIds,
    isPeerModerator,
  });
  assert.equal(privRange.tier, 'out');
  assert.equal(privRange.isSpotlight, false);

  const others = new Map([
    [farGuest.id, farGuest],
    [privGuest.id, privGuest],
  ]);
  assert.equal(countVisitorsInVoiceRange(self, others, { spotlightSpeakerIds }), 1);

  const groups = classifyRosterVoiceGroups(self, [farGuest, privGuest], {
    spotlightSpeakerIds,
    isPeerModerator,
  });
  assert.equal(groups.inRange.length, 1);
  assert.equal(groups.inRange[0].player.id, farGuest.id);
  assert.equal(groups.outOfRange.length, 1);
  assert.equal(groups.outOfRange[0].player.id, privGuest.id);
});

test('client: voice-zone-shell displays megaphone/spotlight badge and hides it inside private zones', () => {
  setLocale('en');
  let mode = 'megaphone';
  const badgeEl = makeMockElement('div', 'private-zone-badge');
  const labelEl = makeMockElement('span', 'private-zone-label');
  const spotlightBadgeEl = makeMockElement('div', 'spotlight-zone-badge');
  const spotlightLabelEl = makeMockElement('span', 'spotlight-zone-label');

  const ctrl = createVoiceZoneShellController({
    badgeEl,
    labelEl,
    spotlightBadgeEl,
    spotlightLabelEl,
    t,
    localizeSpot: (s) => s,
    getSelfBroadcastMode: () => mode,
  });

  ctrl.render();
  assert.equal(spotlightBadgeEl.hidden, false);
  assert.equal(spotlightBadgeEl.dataset.mode, 'megaphone');
  assert.equal(spotlightLabelEl.textContent, t('voice.megaphoneActiveBadge'));

  mode = 'spotlight';
  ctrl.render();
  assert.equal(spotlightBadgeEl.hidden, false);
  assert.equal(spotlightBadgeEl.dataset.mode, 'spotlight');
  assert.equal(spotlightLabelEl.textContent, t('voice.spotlightActiveBadge'));

  // Entering a private zone hides the spotlight/megaphone badge.
  ctrl.sync({
    x: PRIVATE_ZONE.x,
    north: PRIVATE_ZONE.north,
    floor: PRIVATE_ZONE.floor ?? 0,
  });
  assert.equal(badgeEl.hidden, false);
  assert.equal(spotlightBadgeEl.hidden, true);
});

test('client: voice-zone-shell renders inline Leave spotlight button only for guest spotlight and triggers callback', () => {
  setLocale('en');
  let mode = 'megaphone';
  let leaveClicks = 0;
  const badgeEl = makeMockElement('div', 'private-zone-badge');
  const labelEl = makeMockElement('span', 'private-zone-label');
  const spotlightBadgeEl = makeMockElement('div', 'spotlight-zone-badge');
  const spotlightLabelEl = makeMockElement('span', 'spotlight-zone-label');
  const spotlightLeaveButtonEl = makeMockElement('button', 'spotlight-leave-btn');

  const ctrl = createVoiceZoneShellController({
    badgeEl,
    labelEl,
    spotlightBadgeEl,
    spotlightLabelEl,
    spotlightLeaveButtonEl,
    t,
    localizeSpot: (s) => s,
    getSelfBroadcastMode: () => mode,
    onLeaveSpotlight: () => {
      leaveClicks += 1;
    },
  });

  // Moderator megaphone hides the guest leave-spotlight button.
  ctrl.render();
  assert.equal(spotlightBadgeEl.hidden, false);
  assert.equal(spotlightLeaveButtonEl.hidden, true);

  // Guest spotlight shows the inline Leave spotlight button and invokes onLeaveSpotlight on click.
  mode = 'spotlight';
  ctrl.render();
  assert.equal(spotlightBadgeEl.hidden, false);
  assert.equal(spotlightLeaveButtonEl.hidden, false);
  assert.equal(spotlightLeaveButtonEl.textContent, t('voice.leaveSpotlight'));
  assert.equal(spotlightLeaveButtonEl.getAttribute('aria-label'), t('voice.leaveSpotlightAria'));
  spotlightLeaveButtonEl.click();
  assert.equal(leaveClicks, 1);

  // Entering a private zone hides both the spotlight badge and Leave spotlight button.
  ctrl.sync({
    x: PRIVATE_ZONE.x,
    north: PRIVATE_ZONE.north,
    floor: PRIVATE_ZONE.floor ?? 0,
  });
  assert.equal(spotlightBadgeEl.hidden, true);
  assert.equal(spotlightLeaveButtonEl.hidden, true);
});

test('client: voice-zone-shell restores focus to HUD candidates or fallback before hiding Leave spotlight button and meets target-min sizing', () => {
  setLocale('en');
  const doc = makeMockDoc();
  let mode = 'spotlight';
  let fallbackCalls = 0;

  const badgeEl = makeMockElement('div', 'private-zone-badge', doc);
  const labelEl = makeMockElement('span', 'private-zone-label', doc);
  const spotlightBadgeEl = makeMockElement('div', 'spotlight-zone-badge', doc);
  const spotlightLabelEl = makeMockElement('span', 'spotlight-zone-label', doc);
  const spotlightLeaveButtonEl = makeMockElement('button', 'spotlight-leave-btn', doc);
  spotlightBadgeEl.append(spotlightLabelEl, spotlightLeaveButtonEl);

  const micButton = makeMockElement('button', 'mic-toggle', doc);
  const voiceButton = makeMockElement('button', 'voice-toggle', doc);
  const hudTitle = makeMockElement('button', 'hud-title', doc);

  const ctrl = createVoiceZoneShellController({
    badgeEl,
    labelEl,
    spotlightBadgeEl,
    spotlightLabelEl,
    spotlightLeaveButtonEl,
    spotlightLeaveFocusCandidates: [micButton, voiceButton, hudTitle],
    spotlightLeaveFocusFallback: () => {
      fallbackCalls += 1;
      doc.activeElement = null;
    },
    t,
    localizeSpot: (s) => s,
    getSelfBroadcastMode: () => mode,
    onLeaveSpotlight: () => {
      mode = null;
      ctrl.render();
    },
  });

  // 1. Clicking Leave spotlight while focused moves focus to the first focusable candidate.
  ctrl.render();
  assert.equal(spotlightBadgeEl.hidden, false);
  assert.equal(spotlightLeaveButtonEl.hidden, false);
  spotlightLeaveButtonEl.focus();
  assert.equal(doc.activeElement, spotlightLeaveButtonEl);

  spotlightLeaveButtonEl.click();
  assert.equal(spotlightLeaveButtonEl.hidden, true);
  assert.equal(spotlightBadgeEl.hidden, true);
  assert.equal(doc.activeElement, micButton);
  assert.equal(fallbackCalls, 0);

  // 2. Switching from spotlight to megaphone hides only the button and skips disabled candidates.
  mode = 'spotlight';
  ctrl.render();
  spotlightLeaveButtonEl.focus();
  assert.equal(doc.activeElement, spotlightLeaveButtonEl);
  micButton.disabled = true;

  mode = 'megaphone';
  ctrl.render();
  assert.equal(spotlightBadgeEl.hidden, false);
  assert.equal(spotlightLeaveButtonEl.hidden, true);
  assert.equal(doc.activeElement, voiceButton);
  assert.equal(fallbackCalls, 0);

  // 3. Entering a private zone when all candidates are unavailable invokes fallback instead of dropping focus.
  mode = 'spotlight';
  ctrl.render();
  spotlightLeaveButtonEl.focus();
  assert.equal(doc.activeElement, spotlightLeaveButtonEl);
  voiceButton.hidden = true;
  hudTitle.hidden = true;

  ctrl.sync({
    x: PRIVATE_ZONE.x,
    north: PRIVATE_ZONE.north,
    floor: PRIVATE_ZONE.floor ?? 0,
  });
  assert.equal(spotlightLeaveButtonEl.hidden, true);
  assert.equal(spotlightBadgeEl.hidden, true);
  assert.equal(fallbackCalls, 1);

  // 4. Verify .target-min markup, coarse-pointer --touch-min CSS, and hud-session focus wiring.
  const hudShellSrc = readFileSync(new URL('../src/hud-shell.js', import.meta.url), 'utf8');
  const leaveBtnMatch = hudShellSrc.match(/<button\b[^>]*id="spotlight-leave-btn"[^>]*>/);
  assert.ok(leaveBtnMatch, 'expected #spotlight-leave-btn in src/hud-shell.js');
  assert.match(leaveBtnMatch[0], /\bclass="[^"]*\btarget-min\b[^"]*"/);

  const hudShellCss = readFileSync(new URL('../src/hud-shell.css', import.meta.url), 'utf8');
  const coarseStart = hudShellCss.indexOf('@media (pointer: coarse) {');
  assert.ok(coarseStart >= 0, 'expected @media (pointer: coarse) block in src/hud-shell.css');
  const coarseBlock = hudShellCss.slice(coarseStart, coarseStart + 2000);
  assert.match(
    coarseBlock,
    /\.spotlight-leave-btn\s*\{[^}]*min-width:\s*var\(--touch-min\)[^}]*min-height:\s*var\(--touch-min\)/s,
  );

  const hudSessionSrc = readFileSync(new URL('../src/hud-session.js', import.meta.url), 'utf8');
  assert.match(
    hudSessionSrc,
    /spotlightLeaveFocusCandidates:\s*\[micButton,\s*voiceButton,\s*hudTitle\]/,
  );
  assert.match(hudSessionSrc, /spotlightLeaveFocusFallback:\s*focusWorld/);
});

test('client: active-speaker-hud renders Megaphone and Spotlight tags and passes chip element on click', () => {
  setLocale('en');
  const doc = makeMockDoc();
  const pill = makeMockElement('div', 'active-speaker-pill');
  const self = { id: 'listener-1', name: 'Elena', x: 50, north: 0, floor: 0, speaking: false };
  const host = {
    id: 'host-1',
    name: 'Marisol',
    x: 0,
    north: 0,
    floor: 0,
    mic: true,
    speaking: true,
  };
  const guest = {
    id: 'guest-1',
    name: 'Mateo',
    x: 1,
    north: 0,
    floor: 0,
    mic: true,
    speaking: true,
  };
  const others = new Map([
    [host.id, host],
    [guest.id, guest],
  ]);
  const clicked = [];

  const hud = createActiveSpeakerHudController({
    pill,
    getSelf: () => self,
    others,
    getVoice: () => ({ isPeerMuted: () => false }),
    blockedPeers: new Set(),
    isQuietMode: () => false,
    isVoiceMuted: () => false,
    getSpotlightSpeakerIds: () => ['host-1', 'guest-1'],
    isPeerModerator: (id) => id === 'host-1',
    onLocateVisitor: (id, chipEl) => clicked.push({ id, chipEl }),
    onOpenRoster: () => {},
    t,
    getLocale: () => 'en',
    localizeSpot: (s) => s,
    doc,
  });

  hud.sync({ force: true });
  assert.equal(pill.hidden, false);
  assert.equal(pill.children.length, 2);

  const hostChip = pill.children.find((c) => c.dataset.peerId === 'host-1');
  const guestChip = pill.children.find((c) => c.dataset.peerId === 'guest-1');
  assert.ok(hostChip);
  assert.ok(guestChip);
  assert.equal(hostChip.dataset.spotlightSource, 'megaphone');
  assert.equal(guestChip.dataset.spotlightSource, 'spotlight');
  assert.equal(hostChip.children[3].textContent, 'Megaphone');
  assert.equal(guestChip.children[3].textContent, 'Spotlight');

  guestChip.click();
  assert.equal(clicked.length, 1);
  assert.equal(clicked[0].id, 'guest-1');
  assert.equal(clicked[0].chipEl, guestChip);
});

test('client: visitor-card syncVisitorHostActions toggles Spotlight Speaker / End Spotlight and enforces limit', () => {
  setLocale('en');
  const doc = makeMockDoc();
  const rows = createVisitorActionRows(doc, {
    t,
    createVoiceIcon: () => makeMockElement('svg'),
  });
  const peer = { id: 'guest-1', name: 'Mateo', speaking: false, handRaised: false };

  syncVisitorHostActions(rows, peer, {
    isHost: true,
    isModerator: true,
    targetIsHost: false,
    targetIsCoHost: false,
    targetIsSpotlight: false,
    spotlightCount: 1,
    maxSpotlightSpeakers: 3,
    t,
  });

  assert.equal(rows.hostActionsRow.hidden, false);
  assert.equal(rows.hostSpotlightButton.hidden, false);
  assert.equal(rows.hostSpotlightButton.textContent, 'Spotlight Speaker');
  assert.equal(rows.hostSpotlightButton.getAttribute('aria-pressed'), 'false');
  assert.equal(rows.hostSpotlightButton.disabled, false);

  // Active spotlight state shows End Spotlight and aria-pressed="true".
  syncVisitorHostActions(rows, peer, {
    isHost: true,
    isModerator: true,
    targetIsHost: false,
    targetIsCoHost: false,
    targetIsSpotlight: true,
    spotlightCount: 3,
    maxSpotlightSpeakers: 3,
    t,
  });
  assert.equal(rows.hostSpotlightButton.textContent, 'End Spotlight');
  assert.equal(rows.hostSpotlightButton.getAttribute('aria-pressed'), 'true');
  assert.equal(rows.hostSpotlightButton.dataset.spotlight, 'true');
  assert.equal(rows.hostSpotlightButton.disabled, false);

  // When 3 other speakers are spotlighted, Spotlight Speaker is disabled with limit tooltip.
  syncVisitorHostActions(rows, peer, {
    isHost: true,
    isModerator: true,
    targetIsHost: false,
    targetIsCoHost: false,
    targetIsSpotlight: false,
    spotlightCount: 3,
    maxSpotlightSpeakers: 3,
    t,
  });
  assert.equal(rows.hostSpotlightButton.disabled, true);
  assert.ok(rows.hostSpotlightButton.title.includes('3'));
});

test('client: Room Host Controls disable Megaphone at 3-speaker spotlight cap with inline note, tooltip, focus safety, and click guard', () => {
  setLocale('en');
  assert.match(HOST_MODERATION_CONTROLS_HTML, /id="hud-room-spotlight-limit-note"/);
  assert.doesNotMatch(
    HOST_MODERATION_CONTROLS_HTML,
    /id="hud-room-spotlight-limit-note"[^>]*aria-live=/,
  );
  assert.doesNotMatch(
    HOST_MODERATION_CONTROLS_HTML,
    /id="hud-room-spotlight-limit-note"[^>]*role=/,
  );

  const doc = { activeElement: null };
  function makeHostEl(tagName, id = '') {
    const el = makeMockElement(tagName, id);
    el.ownerDocument = doc;
    el.disabled = false;
    el.title = '';
    el.focus = () => {
      doc.activeElement = el;
    };
    el.contains = (target) => target === el || el.children.some((c) => c.contains?.(target));
    el.querySelector = (selector) => {
      if (!selector.startsWith('#')) return null;
      const targetId = selector.slice(1);
      if (el.id === targetId) return el;
      for (const child of el.children) {
        const found = child.querySelector?.(selector);
        if (found) return found;
      }
      return null;
    };
    return el;
  }

  const switcherEl = makeHostEl('details', 'hud-room-switcher');
  switcherEl.open = true;
  const summaryEl = makeHostEl('summary', 'hud-room-summary');
  const hostControlsEl = makeHostEl('div', 'hud-room-host-controls');
  const megaphoneToggleEl = makeHostEl('button', 'hud-room-megaphone-toggle');
  const spotlightLimitNoteEl = makeHostEl('p', 'hud-room-spotlight-limit-note');
  spotlightLimitNoteEl.hidden = true;
  const gatherAllEl = makeHostEl('button', 'hud-room-gather-all');
  const muteAllEl = makeHostEl('button', 'hud-room-mute-all');
  hostControlsEl.append(megaphoneToggleEl, spotlightLimitNoteEl, gatherAllEl, muteAllEl);
  switcherEl.append(summaryEl, hostControlsEl);

  const megaphoneCalls = [];
  let state = {
    selfId: 'host-1',
    activeRoomId: 'studio-a',
    roomSettings: {
      unlisted: false,
      locked: false,
      hasPasscode: false,
      isHost: true,
      topic: '',
      spotlightSpeakerIds: ['guest-1', 'guest-2'],
    },
    roomSummary: null,
    roomFetchFailed: false,
  };

  const ctrl = createHudRoomSwitcherController({
    switcherEl,
    summaryEl,
    formatRoomName: (id) => id,
    getState: () => state,
    onSetMegaphone: (enabled) => megaphoneCalls.push(enabled),
  });

  // Below cap (2/3): enabled, no tooltip, limit note hidden, click toggles on.
  assert.equal(megaphoneToggleEl.disabled, false);
  assert.equal(megaphoneToggleEl.title, '');
  assert.equal(spotlightLimitNoteEl.hidden, true);
  assert.equal(megaphoneToggleEl.getAttribute('aria-describedby'), null);
  megaphoneToggleEl.click();
  assert.deepEqual(megaphoneCalls, [true]);

  // At cap (3/3 other speakers): focus moves safely, button disables with tooltip + inline note, clicks ignored.
  megaphoneToggleEl.focus();
  assert.equal(doc.activeElement, megaphoneToggleEl);
  state = {
    ...state,
    roomSettings: {
      ...state.roomSettings,
      spotlightSpeakerIds: ['guest-1', 'guest-2', 'guest-3'],
    },
  };
  ctrl.handleRoomSettingsUpdated();

  assert.equal(megaphoneToggleEl.disabled, true);
  assert.equal(
    doc.activeElement,
    gatherAllEl,
    'focus must move to sibling when Megaphone disables',
  );
  assert.equal(megaphoneToggleEl.title, t('moderation.spotlightLimitReached', { max: 3 }));
  assert.equal(spotlightLimitNoteEl.hidden, false);
  assert.equal(spotlightLimitNoteEl.textContent, 'Spotlight limit reached (3/3)');
  assert.equal(megaphoneToggleEl.getAttribute('aria-describedby'), 'hud-room-spotlight-limit-note');
  megaphoneToggleEl.click();
  assert.deepEqual(megaphoneCalls, [true], 'clicks must be ignored at 3-speaker spotlight cap');

  // If host is one of the 3 spotlighted speakers: Megaphone stays enabled so host can turn it off.
  state = {
    ...state,
    roomSettings: {
      ...state.roomSettings,
      spotlightSpeakerIds: ['host-1', 'guest-1', 'guest-2'],
    },
  };
  ctrl.handleRoomSettingsUpdated();

  assert.equal(megaphoneToggleEl.disabled, false);
  assert.equal(megaphoneToggleEl.getAttribute('aria-pressed'), 'true');
  assert.equal(megaphoneToggleEl.title, '');
  assert.equal(spotlightLimitNoteEl.hidden, true);
  assert.equal(megaphoneToggleEl.getAttribute('aria-describedby'), null);
  megaphoneToggleEl.click();
  assert.deepEqual(megaphoneCalls, [true, false]);
});

test('i18n: all megaphone and speaker spotlight keys have English and Korean translations', () => {
  const keys = [
    'hud.megaphone',
    'hud.megaphoneAria',
    'hud.megaphonePaused',
    'hud.megaphonePausedAria',
    'room.hostMegaphoneToggle',
    'room.hostSpotlightLimitNote',
    'activeSpeakers.megaphoneTag',
    'activeSpeakers.guestSpotlightTag',
    'voice.megaphoneActiveBadge',
    'voice.spotlightActiveBadge',
    'voice.leaveSpotlight',
    'voice.leaveSpotlightAria',
    'voice.rangeHintMegaphone',
    'voice.rangeHintGuestSpotlight',
    'voice.micOnMegaphoneCount',
    'voice.micOnGuestSpotlightCount',
    'voice.pttStandbyMegaphoneCount',
    'voice.pttStandbyGuestSpotlightCount',
    'voice.pttStandbyTouchMegaphoneCount',
    'voice.pttStandbyTouchGuestSpotlightCount',
    'roster.megaphoneBadge',
    'roster.megaphoneAria',
    'roster.guestSpotlightBadge',
    'roster.guestSpotlightAria',
    'moderation.spotlightMicsLockedBanner',
    'moderation.spotlightMicsAndChatBanner',
    'moderation.spotlightSpeaker',
    'moderation.spotlightSpeakerAria',
    'moderation.endSpotlight',
    'moderation.endSpotlightAria',
    'moderation.spotlightLimitReached',
    'moderation.spotlightLimitToast',
    'moderation.megaphoneEnabledToast',
    'moderation.megaphonePausedPrivateZoneToast',
    'moderation.megaphoneDisabledToast',
    'moderation.spotlightLeftToast',
    'moderation.hostSpotlightedPeer',
    'moderation.hostEndedSpotlightPeer',
    'moderation.spotlightGrantedTitle',
    'moderation.spotlightGrantedDetail',
    'moderation.spotlightRevokedTitle',
    'moderation.spotlightRevokedDetail',
  ];
  for (const key of keys) {
    assert.equal(typeof MESSAGES_EN_HUD[key], 'string', `Missing EN key: ${key}`);
    assert.ok(MESSAGES_EN_HUD[key].length > 0, `Empty EN key: ${key}`);
    assert.equal(typeof MESSAGES_KO_HUD[key], 'string', `Missing KO key: ${key}`);
    assert.ok(HANGUL.test(MESSAGES_KO_HUD[key]), `KO key should contain Hangul: ${key}`);
  }
});

test('server: spotlighted guest can speak under locked audience mics, stays unmuted on lock, auto-mutes on revoke, and can self-revoke', async (tCtx) => {
  const srv = await startRoomServer(tCtx, SERVER_OPTIONS);

  const host = await joinRoomClient(tCtx, srv.origin, 'HostAna', { roomId: 'qa-lock' });
  const guest = await joinRoomClient(tCtx, srv.origin, 'GuestLuis', { roomId: 'qa-lock' });
  const audience = await joinRoomClient(tCtx, srv.origin, 'AudienceMia', { roomId: 'qa-lock' });

  // 1. Host locks audience mics first, then spotlights guest.
  host.send({ type: 'room_settings', micsLocked: true });
  await Promise.all([
    guest.nextPacket((p) => p.type === 'room_settings' && p.roomSettings?.micsLocked === true),
    audience.nextPacket((p) => p.type === 'room_settings' && p.roomSettings?.micsLocked === true),
  ]);

  // Audience member cannot unmute while mics are locked.
  audience.inbox.length = 0;
  audience.send({ type: 'mic', enabled: true });
  const lockedNotice = await audience.nextPacket(
    (p) => p.type === 'host_moderation' && p.action === 'mic_locked',
  );
  assert.equal(lockedNotice.action, 'mic_locked');

  // Host spotlights guest while mics are locked.
  guest.inbox.length = 0;
  host.send({ type: 'set_spotlight', targetId: guest.id, enabled: true });
  await Promise.all([
    guest.nextPacket((p) => p.type === 'host_moderation' && p.action === 'spotlight_granted'),
    guest.nextPacket(
      (p) => p.type === 'room_settings' && p.roomSettings?.spotlightSpeakerIds?.includes(guest.id),
    ),
  ]);

  // Spotlighted guest can unmute, set speaking, transmit audio frames, and send live captions.
  audience.inbox.length = 0;
  guest.send({ type: 'mic', enabled: true });
  const guestVoiceOn = await audience.nextPacket(
    (p) => p.type === 'voice' && p.id === guest.id && p.mic === true,
  );
  assert.equal(guestVoiceOn.mic, true);

  guest.send({ type: 'speaking', speaking: true });
  const guestSpeakingOn = await audience.nextPacket(
    (p) => p.type === 'voice' && p.id === guest.id && p.speaking === true,
  );
  assert.equal(guestSpeakingOn.speaking, true);

  const frame = Buffer.alloc(VOICE_SAMPLES, 0x44);
  audience.binaryFrames.length = 0;
  guest.sendBinary(frame);
  const relayed = await audience.nextBinary();
  assert.equal(relayed.subarray(0, VOICE_ID_BYTES).toString('ascii'), guest.id);
  assert.equal(relayed[VOICE_ID_BYTES], 255);

  guest.send({ type: 'voice_caption', text: 'Can everyone hear me?', final: true, seq: 1 });
  const caption = await audience.nextPacket((p) => p.type === 'voice_caption' && p.id === guest.id);
  assert.equal(caption.text, 'Can everyone hear me?');
  assert.equal(caption.spotlightMode, 'spotlight');

  // 2. Host ends guest spotlight while mics are locked -> server immediately mutes guest and blocks re-unmute.
  guest.inbox.length = 0;
  audience.inbox.length = 0;
  host.send({ type: 'set_spotlight', targetId: guest.id, enabled: false });
  const [mutedVoice, mutedNotice, revokedNotice] = await Promise.all([
    audience.nextPacket((p) => p.type === 'voice' && p.id === guest.id && p.mic === false),
    guest.nextPacket(
      (p) => p.type === 'host_moderation' && p.action === 'muted' && p.locked === true,
    ),
    guest.nextPacket((p) => p.type === 'host_moderation' && p.action === 'spotlight_revoked'),
  ]);
  assert.equal(mutedVoice.speaking, false);
  assert.equal(mutedNotice.locked, true);
  assert.equal(revokedNotice.action, 'spotlight_revoked');

  guest.inbox.length = 0;
  guest.send({ type: 'mic', enabled: true });
  await guest.nextPacket((p) => p.type === 'host_moderation' && p.action === 'mic_locked');

  // 3. Unlock mics, unmute both guest & audience, spotlight guest, then re-lock mics:
  //    spotlighted guest stays unmuted while non-spotlighted audience member is muted.
  host.send({ type: 'room_settings', micsLocked: false });
  await Promise.all([
    guest.nextPacket((p) => p.type === 'room_settings' && p.roomSettings?.micsLocked === false),
    audience.nextPacket((p) => p.type === 'room_settings' && p.roomSettings?.micsLocked === false),
  ]);

  guest.send({ type: 'mic', enabled: true });
  await host.nextPacket((p) => p.type === 'voice' && p.id === guest.id && p.mic === true);
  audience.send({ type: 'mic', enabled: true });
  await host.nextPacket((p) => p.type === 'voice' && p.id === audience.id && p.mic === true);

  host.send({ type: 'set_spotlight', targetId: guest.id, enabled: true });
  await guest.nextPacket(
    (p) => p.type === 'room_settings' && p.roomSettings?.spotlightSpeakerIds?.includes(guest.id),
  );

  guest.inbox.length = 0;
  audience.inbox.length = 0;
  host.send({ type: 'room_settings', micsLocked: true });
  await audience.nextPacket(
    (p) => p.type === 'host_moderation' && p.action === 'muted' && p.locked === true,
  );
  // Guest should NOT be muted and can still relay audio.
  audience.binaryFrames.length = 0;
  guest.sendBinary(frame);
  const stillRelayed = await audience.nextBinary();
  assert.equal(stillRelayed.subarray(0, VOICE_ID_BYTES).toString('ascii'), guest.id);

  // 4. Non-moderator cannot grant spotlight to self or modify another peer's spotlight.
  audience.inbox.length = 0;
  audience.send({ type: 'set_spotlight', targetId: audience.id, enabled: true });
  audience.send({ type: 'set_spotlight', targetId: guest.id, enabled: false });
  await audience.expectNone(
    (p) => p.type === 'room_settings' || p.type === 'host_moderation_result',
  );

  // 5. Spotlighted guest self-revokes spotlight -> removed from spotlight, muted under mic lock, receives leave_spotlight result.
  guest.inbox.length = 0;
  host.inbox.length = 0;
  guest.send({ type: 'set_spotlight', targetId: guest.id, enabled: false });
  const [leaveResult, updatedSettings, selfMutedVoice] = await Promise.all([
    guest.nextPacket((p) => p.type === 'host_moderation_result' && p.action === 'leave_spotlight'),
    host.nextPacket(
      (p) => p.type === 'room_settings' && !p.roomSettings?.spotlightSpeakerIds?.includes(guest.id),
    ),
    host.nextPacket((p) => p.type === 'voice' && p.id === guest.id && p.mic === false),
  ]);
  assert.equal(leaveResult.enabled, false);
  assert.equal(updatedSettings.roomSettings.spotlightSpeakerIds.includes(guest.id), false);
  assert.equal(selfMutedVoice.mic, false);
});

test('server: enabling megaphone inside a private voice zone reports pausedInPrivateZone and preserves audio isolation', async (tCtx) => {
  const srv = await startRoomServer(tCtx, SERVER_OPTIONS);

  const host = await joinRoomClient(tCtx, srv.origin, 'HostVera', { roomId: 'private-mega' });
  const outside = await joinRoomClient(tCtx, srv.origin, 'OutsideNora', { roomId: 'private-mega' });

  host.send({ type: 'mic', enabled: true });
  await outside.nextPacket((p) => p.type === 'voice' && p.id === host.id && p.mic === true);

  // Move host into a private meeting zone.
  host.send({ type: 'teleport', targetType: 'spot', spotId: PRIVATE_ZONE.id });
  await host.nextPacket('teleport');
  host.send({
    type: 'move',
    x: PRIVATE_ZONE.x,
    north: PRIVATE_ZONE.north,
    floor: PRIVATE_ZONE.floor ?? 0,
    yaw: 0,
  });
  await new Promise((r) => setTimeout(r, 80));

  // Enable megaphone while inside private zone -> result reports pausedInPrivateZone: true.
  host.inbox.length = 0;
  host.send({ type: 'set_megaphone', enabled: true });
  const megaResult = await host.nextPacket(
    (p) => p.type === 'host_moderation_result' && p.action === 'set_megaphone',
  );
  assert.equal(megaResult.enabled, true);
  assert.equal(megaResult.pausedInPrivateZone, true);

  // Audio must NOT leak to outside listener while inside private zone.
  const frame = Buffer.alloc(VOICE_SAMPLES, 0x66);
  host.sendBinary(frame);
  await expectNoBinaryFrame(outside, 120);

  // Turning megaphone off reports pausedInPrivateZone: false.
  host.inbox.length = 0;
  host.send({ type: 'set_megaphone', enabled: false });
  const megaOffResult = await host.nextPacket(
    (p) => p.type === 'host_moderation_result' && p.action === 'set_megaphone',
  );
  assert.equal(megaOffResult.enabled, false);
  assert.equal(megaOffResult.pausedInPrivateZone, false);
});

test('client: room moderation controller exempts spotlighted guest from mic lock, updates banner, and shows private-zone megaphone pause toast', () => {
  setLocale('en');
  const doc = makeMockDoc();
  const hudStack = makeMockElement('div', 'hud-stack');
  const spotlightZoneBadge = makeMockElement('div', 'spotlight-zone-badge');
  const activeSpeakerPill = makeMockElement('div', 'active-speaker-pill');
  hudStack.append(spotlightZoneBadge, activeSpeakerPill);
  const micButton = makeMockElement('button', 'mic-toggle');
  const touchPttButton = makeMockElement('button', 'touch-ptt');
  const toasts = [];
  const announced = [];
  let stopLocalMicCalls = 0;

  let roomSettings = {
    isHost: false,
    isCoHost: false,
    hostId: 'host-1',
    coHostIds: [],
    spotlightSpeakerIds: ['guest-1'],
    micsLocked: true,
    camerasLocked: false,
    chatPaused: false,
    topic: '',
  };

  const ctrl = createHudRoomModerationController({
    doc,
    maxCoHosts: 2,
    maxSpotlightSpeakers: 3,
    hudStack,
    spotlightZoneBadge,
    activeSpeakerPill,
    chatBody: null,
    chatOutboxBar: null,
    chatForm: null,
    micButton,
    touchPttButton,
    voiceButton: null,
    audioButton: null,
    hudTitle: null,
    blockedPeers: new Set(),
    getSelf: () => ({ id: 'guest-1', name: 'Mateo' }),
    getSocket: () => null,
    getRoomSettings: () => roomSettings,
    getActiveRoomId: () => 'townhall',
    getQuietMode: () => false,
    getMicState: () => 'on',
    getVoice: () => ({ micOn: true }),
    isHostInCustomRoom: () => false,
    isModeratorInCustomRoom: () => false,
    isRoomMicsLockedForSelf: () =>
      Boolean(roomSettings.micsLocked) &&
      !roomSettings.isHost &&
      !roomSettings.isCoHost &&
      !roomSettings.spotlightSpeakerIds.includes('guest-1'),
    formatRoomName: (id) => id,
    markLocalActivity: () => {},
    stopLocalMicForHostLock: () => {
      stopLocalMicCalls += 1;
    },
    notifyMicLockedByHost: () => {},
    showToast: (title, detail) => toasts.push({ title, detail }),
    toastController: { dismissByKey: () => {} },
    announcer: {
      announcePolite: (msg) => announced.push(msg),
    },
    cocoAudio: null,
    roomTopicNotice: { sync: () => {} },
    getHudRoomController: () => null,
    getMeetingRuntime: () => null,
    inviteShareModal: { isOpen: () => false },
    refreshVisibleChatControls: () => {},
    renderPinnedMessagesBar: () => {},
    refreshHostModerationUI: () => {},
  });

  // Spotlighted guest under locked mics: mic controls stay enabled and banner states they can speak.
  ctrl.syncRoomModerationUI();
  assert.equal(micButton.disabled, false);
  assert.equal(touchPttButton.disabled, false);
  const banner = hudStack.children.find((c) => c.id === 'room-moderation-banner');
  assert.ok(banner);
  assert.equal(banner.hidden, false);
  assert.equal(banner.textContent, t('moderation.spotlightMicsLockedBanner'));
  assert.equal(banner.dataset.spotlightOverride, 'true');

  // When spotlight ends while mics remain locked, mic controls disable and local mic stops.
  const prev = {
    micsLocked: true,
    camerasLocked: false,
    chatPaused: false,
    isHost: false,
    isCoHost: false,
    hostId: 'host-1',
    coHostKey: '',
    spotlightKey: 'guest-1',
  };
  roomSettings = { ...roomSettings, spotlightSpeakerIds: [] };
  ctrl.handleRoomSettingsPacket({ type: 'room_settings', roomSettings }, prev);
  assert.equal(micButton.disabled, true);
  assert.equal(touchPttButton.disabled, true);
  assert.equal(stopLocalMicCalls, 1);
  assert.equal(banner.textContent, t('moderation.micsLockedBanner'));
  assert.equal(banner.dataset.spotlightOverride, undefined);

  // Private-zone megaphone pause toast vs active room-wide toast and self-leave spotlight toast.
  ctrl.handleSocketPacket({
    type: 'host_moderation_result',
    action: 'set_megaphone',
    enabled: true,
    pausedInPrivateZone: true,
  });
  assert.equal(toasts.at(-1).title, t('moderation.megaphonePausedPrivateZoneToast'));

  ctrl.handleSocketPacket({
    type: 'host_moderation_result',
    action: 'set_megaphone',
    enabled: true,
    pausedInPrivateZone: false,
  });
  assert.equal(toasts.at(-1).title, t('moderation.megaphoneEnabledToast'));

  ctrl.handleSocketPacket({
    type: 'host_moderation_result',
    action: 'leave_spotlight',
    enabled: false,
  });
  assert.equal(toasts.at(-1).title, t('moderation.spotlightLeftToast'));
});
