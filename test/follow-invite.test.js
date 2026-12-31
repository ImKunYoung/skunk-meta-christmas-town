import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { createBackgroundAlertController } from '../src/background-alerts.js';
import { createFollowInviteController } from '../src/follow-invite.js';
import { createHudToastController } from '../src/hud-toasts.js';
import { MESSAGES, setLocale, t } from '../src/i18n.js';
import {
  bindVisitorControlHandlers,
  createVisitorActionRows,
  updateVisitorRowVoice,
} from '../src/visitor-card.js';
import { joinRoomClient, startRoomServer } from './helpers/room-ws-harness.js';

function makeMockElement(tagName) {
  const attrs = new Map();
  const children = [];
  const listeners = new Map();
  const classes = new Set();
  const el = {
    tagName: String(tagName).toUpperCase(),
    type: '',
    get className() {
      return [...classes].join(' ');
    },
    set className(val) {
      classes.clear();
      for (const cls of String(val).split(/\s+/).filter(Boolean)) classes.add(cls);
    },
    classList: {
      add(...items) {
        for (const cls of items) classes.add(cls);
      },
      remove(...items) {
        for (const cls of items) classes.delete(cls);
      },
      contains(cls) {
        return classes.has(cls);
      },
    },
    id: '',
    textContent: '',
    title: '',
    hidden: false,
    disabled: false,
    dataset: {},
    children,
    style: { setProperty() {} },
    setAttribute(k, v) {
      attrs.set(k, String(v));
    },
    getAttribute(k) {
      return attrs.has(k) ? attrs.get(k) : null;
    },
    removeAttribute(k) {
      attrs.delete(k);
    },
    append(...nodes) {
      for (const node of nodes) {
        if (node && typeof node === 'object') node.parentElement = el;
        children.push(node);
      }
    },
    replaceChildren(...nodes) {
      children.length = 0;
      el.append(...nodes);
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    click() {
      for (const fn of listeners.get('click') ?? []) {
        fn({ type: 'click', target: el, stopPropagation() {} });
      }
    },
    querySelector(sel) {
      const cls = sel.startsWith('.') ? sel.slice(1) : sel;
      for (const child of children) {
        if (!child || typeof child !== 'object') continue;
        if (child.classList?.contains(cls)) return child;
        const found = child.querySelector?.(sel);
        if (found) return found;
      }
      return null;
    },
    querySelectorAll(sel) {
      const cls = sel.startsWith('.') ? sel.slice(1) : sel;
      const out = [];
      for (const child of children) {
        if (!child || typeof child !== 'object') continue;
        if (child.classList?.contains(cls)) out.push(child);
        if (child.querySelectorAll) out.push(...child.querySelectorAll(sel));
      }
      return out;
    },
    contains(target) {
      if (target === el) return true;
      return children.some(
        (child) => child && typeof child === 'object' && child.contains?.(target),
      );
    },
  };
  return el;
}

test('server follow_invite delivers to target only for non-host visitors, enforces cooldowns/availability/blocks, and relays follow_invite_response', async (tc) => {
  const { origin } = await startRoomServer(tc, {
    followInviteGlobalCooldownMs: 120,
    followInviteTargetCooldownMs: 360,
  });
  const alice = await joinRoomClient(tc, origin, 'Marisol');
  const bob = await joinRoomClient(tc, origin, 'Mateo');
  const carol = await joinRoomClient(tc, origin, 'Elena');

  // Non-host visitor (bob) invites carol; alice (bystander) receives nothing
  bob.send({ type: 'follow_invite', targetId: carol.welcome.self.id });
  const sent = await bob.nextPacket('follow_invite_sent');
  assert.equal(sent.targetId, carol.welcome.self.id);
  assert.equal(sent.targetName, 'Elena');
  assert.equal(sent.cooldownMs, 360);

  const incoming = await carol.nextPacket('follow_invite');
  assert.equal(incoming.fromId, bob.welcome.self.id);
  assert.equal(incoming.fromName, 'Mateo');
  assert.equal(typeof incoming.x, 'number');
  assert.equal(typeof incoming.north, 'number');
  assert.equal(typeof incoming.floor, 'number');

  // Recipient responds with 'follow' -> only sender receives follow_invite_response
  carol.send({ type: 'follow_invite_response', fromId: bob.welcome.self.id, action: 'follow' });
  const response = await bob.nextPacket('follow_invite_response');
  assert.equal(response.byId, carol.welcome.self.id);
  assert.equal(response.byName, 'Elena');
  assert.equal(response.action, 'follow');

  // Duplicate / spoofed response is ignored (invite token was consumed)
  carol.send({ type: 'follow_invite_response', fromId: bob.welcome.self.id, action: 'decline' });
  await delay(30);
  assert.equal(
    bob.inbox.some((m) => m.type === 'follow_invite_response'),
    false,
    'duplicate follow_invite_response must be ignored',
  );
  assert.equal(
    alice.inbox.some((m) => m.type === 'follow_invite' || m.type === 'follow_invite_response'),
    false,
    'bystander must never receive targeted follow_invite packets',
  );

  // Global cooldown blocks inviting another peer immediately
  bob.send({ type: 'follow_invite', targetId: alice.welcome.self.id });
  const globalRej = await bob.nextPacket('follow_invite_rejected');
  assert.equal(globalRej.reason, 'cooldown');
  assert.ok(globalRej.retryAfterMs > 0);

  // After global cooldown, per-target cooldown still blocks carol
  await delay(130);
  bob.send({ type: 'follow_invite', targetId: carol.welcome.self.id });
  const targetRej = await bob.nextPacket('follow_invite_rejected');
  assert.equal(targetRej.reason, 'cooldown');
  assert.equal(targetRej.targetId, carol.welcome.self.id);

  // Meanwhile inviting alice succeeds once global cooldown passes
  bob.send({ type: 'follow_invite', targetId: alice.welcome.self.id });
  const aliceIncoming = await alice.nextPacket('follow_invite');
  assert.equal(aliceIncoming.fromId, bob.welcome.self.id);
  await bob.nextPacket('follow_invite_sent');

  // Alice declines -> bob receives decline feedback
  alice.send({ type: 'follow_invite_response', fromId: bob.welcome.self.id, action: 'decline' });
  const declineResp = await bob.nextPacket('follow_invite_response');
  assert.equal(declineResp.byId, alice.welcome.self.id);
  assert.equal(declineResp.action, 'decline');

  // Self-invite and offline target reject cleanly
  alice.send({ type: 'follow_invite', targetId: alice.welcome.self.id });
  assert.equal((await alice.nextPacket('follow_invite_rejected')).reason, 'invalid_target');
  alice.send({ type: 'follow_invite', targetId: 'missing-peer' });
  assert.equal((await alice.nextPacket('follow_invite_rejected')).reason, 'player_not_found');

  // Busy target rejects
  carol.send({ type: 'status', status: 'busy' });
  await alice.nextPacket('status');
  alice.send({ type: 'follow_invite', targetId: carol.welcome.self.id });
  assert.equal((await alice.nextPacket('follow_invite_rejected')).reason, 'target_unavailable');

  // Quiet target rejects
  carol.send({ type: 'status', status: 'active' });
  await alice.nextPacket('status');
  carol.send({ type: 'quiet_mode', enabled: true });
  await alice.nextPacket('quiet_mode');
  alice.send({ type: 'follow_invite', targetId: carol.welcome.self.id });
  assert.equal((await alice.nextPacket('follow_invite_rejected')).reason, 'target_unavailable');

  // Busy/Quiet sender rejects with sender_unavailable
  carol.send({ type: 'follow_invite', targetId: alice.welcome.self.id });
  assert.equal((await carol.nextPacket('follow_invite_rejected')).reason, 'sender_unavailable');

  // Blocked target rejects
  bob.send({ type: 'block_peer', targetId: alice.welcome.self.id, blocked: true });
  await bob.nextPacket('block_peer');
  alice.send({ type: 'follow_invite', targetId: bob.welcome.self.id });
  assert.equal((await alice.nextPacket('follow_invite_rejected')).reason, 'target_unavailable');

  alice.ws.close();
  bob.ws.close();
  carol.ws.close();
});

test('ring and follow_invite keep independent cooldowns and enforce sender_unavailable between invalid_target and player_not_found', async (tc) => {
  const { origin } = await startRoomServer(tc, {
    ringGlobalCooldownMs: 400,
    ringTargetCooldownMs: 800,
    followInviteGlobalCooldownMs: 400,
    followInviteTargetCooldownMs: 800,
  });
  const alice = await joinRoomClient(tc, origin, 'Marisol');
  const bob = await joinRoomClient(tc, origin, 'Mateo');

  // Sending a ring must not trigger follow_invite global or target cooldown
  alice.send({ type: 'ring', targetId: bob.welcome.self.id });
  const ringSent = await alice.nextPacket('ring_sent');
  assert.equal(ringSent.targetId, bob.welcome.self.id);
  assert.equal('cooldownMs' in ringSent, false);
  await bob.nextPacket('ring');

  alice.send({ type: 'follow_invite', targetId: bob.welcome.self.id });
  const inviteSent = await alice.nextPacket('follow_invite_sent');
  assert.equal(inviteSent.targetId, bob.welcome.self.id);
  assert.equal(inviteSent.cooldownMs, 800);
  await bob.nextPacket('follow_invite');

  // Conversely, sending a follow_invite must not trigger ring global or target cooldown
  bob.send({ type: 'follow_invite', targetId: alice.welcome.self.id });
  await bob.nextPacket('follow_invite_sent');
  await alice.nextPacket('follow_invite');

  bob.send({ type: 'ring', targetId: alice.welcome.self.id });
  await bob.nextPacket('ring_sent');
  await alice.nextPacket('ring');

  // Both cooldowns remain active independently for their own alert types
  alice.send({ type: 'ring', targetId: bob.welcome.self.id });
  assert.equal((await alice.nextPacket('ring_rejected')).reason, 'cooldown');
  alice.send({ type: 'follow_invite', targetId: bob.welcome.self.id });
  assert.equal((await alice.nextPacket('follow_invite_rejected')).reason, 'cooldown');

  // For follow_invite, sender_unavailable runs after invalid_target and before player_not_found
  alice.send({ type: 'quiet_mode', enabled: true });
  await bob.nextPacket('quiet_mode');

  alice.send({ type: 'follow_invite', targetId: alice.welcome.self.id });
  assert.equal((await alice.nextPacket('follow_invite_rejected')).reason, 'invalid_target');

  alice.send({ type: 'follow_invite', targetId: '   ' });
  assert.equal((await alice.nextPacket('follow_invite_rejected')).reason, 'invalid_target');

  alice.send({ type: 'follow_invite', targetId: 'missing-peer' });
  assert.equal((await alice.nextPacket('follow_invite_rejected')).reason, 'sender_unavailable');

  // Ring does not enforce sender_unavailable for Quiet/Busy senders
  alice.send({ type: 'ring', targetId: 'missing-peer' });
  assert.equal((await alice.nextPacket('ring_rejected')).reason, 'player_not_found');

  alice.ws.close();
  bob.ws.close();
});

test('createFollowInviteController handles opt-in Follow, Jump to, Decline, and sender going Busy/Quiet/offline before acceptance', () => {
  setLocale('en');
  const sentPackets = [];
  const toasts = [];
  const startedFollows = [];
  const teleports = [];
  const syncedPeers = [];
  let quietMode = false;
  const self = { id: 'self-1', name: 'Mina', status: 'active', x: 0, north: 0, floor: 0 };
  const others = new Map([
    [
      'peer-1',
      { id: 'peer-1', name: 'Mateo', status: 'active', quietMode: false, x: 3, north: 4, floor: 0 },
    ],
  ]);
  const blockedPeers = new Set();
  const fakeSocket = {
    readyState: WebSocket.OPEN,
    send(raw) {
      sentPackets.push(JSON.parse(raw));
    },
  };

  const ctrl = createFollowInviteController({
    getSelf: () => self,
    getOthers: () => others,
    blockedPeers,
    getSocket: () => fakeSocket,
    isQuietMode: () => quietMode,
    getWayfinding: () => ({
      startFollowing(id) {
        startedFollows.push(id);
        return true;
      },
    }),
    t,
    localizeRegion: (raw) => ({ location: raw }),
    showToast: (title, detail, opts) => {
      toasts.push({ title, detail, opts });
    },
    markLocalActivity: () => {},
    requestTeleport: (req) => teleports.push(req),
    handleIncomingAlert: (packet, opts) => {
      opts.showVisible({
        senderId: packet.fromId,
        senderName: packet.fromName,
        rawArea: 'Plaza of Memories',
      });
    },
    onSyncPeer: (id) => syncedPeers.push(id),
  });

  // Outbound invite
  ctrl.requestFollowInvite('peer-1');
  assert.deepEqual(sentPackets.at(-1), { type: 'follow_invite', targetId: 'peer-1' });

  // Server confirms -> sets cooldown and syncs peer
  ctrl.handleSocketPacket({
    type: 'follow_invite_sent',
    targetId: 'peer-1',
    targetName: 'Mateo',
    cooldownMs: 15_000,
  });
  assert.ok(ctrl.getCooldownRemaining('peer-1') > 0);
  assert.equal(syncedPeers.at(-1), 'peer-1');

  // Cooldown suppresses duplicate outbound click
  const countBefore = sentPackets.length;
  ctrl.requestFollowInvite('peer-1');
  assert.equal(sentPackets.length, countBefore);
  ctrl.clearAllCooldowns();

  // Sender in Quiet mode gets unavailable notice without sending packet
  quietMode = true;
  ctrl.requestFollowInvite('peer-1');
  assert.equal(sentPackets.length, countBefore);
  assert.equal(toasts.at(-1).title, t('followInvite.senderUnavailableTitle'));
  quietMode = false;

  // Incoming invite renders 60s auto-dismiss toast with Follow (primary) + Jump to (secondary)
  ctrl.handleSocketPacket({
    type: 'follow_invite',
    fromId: 'peer-1',
    fromName: 'Mateo',
    x: 3,
    north: 4,
    floor: 0,
  });
  const inviteToast = toasts.at(-1);
  assert.equal(inviteToast.title, 'Mateo invited you to follow');
  assert.equal(inviteToast.detail, 'At Plaza of Memories · 5m away');
  assert.equal(inviteToast.opts.durationMs, 60_000);
  assert.equal(inviteToast.opts.autoDismiss, true);
  assert.equal(inviteToast.opts.actions.length, 2);
  assert.equal(inviteToast.opts.actions[0].label, 'Follow');
  assert.equal(inviteToast.opts.actions[0].secondary, false);
  assert.equal(inviteToast.opts.actions[1].label, 'Jump to');
  assert.equal(inviteToast.opts.actions[1].secondary, true);

  // Clicking Follow starts Follow Mode and sends follow response
  inviteToast.opts.actions[0].onAction();
  assert.deepEqual(startedFollows, ['peer-1']);
  assert.deepEqual(sentPackets.at(-1), {
    type: 'follow_invite_response',
    fromId: 'peer-1',
    action: 'follow',
  });

  // Clicking Jump to passes followInviteFromId on teleport and does NOT emit client follow_invite_response
  const sentBeforeJump = sentPackets.length;
  inviteToast.opts.actions[1].onAction();
  assert.deepEqual(teleports, [
    { targetType: 'player', playerId: 'peer-1', followInviteFromId: 'peer-1' },
  ]);
  assert.equal(
    sentPackets.length,
    sentBeforeJump,
    'client must not emit follow_invite_response jump directly',
  );

  // Server expired response notice displays localized expired toast
  ctrl.handleSocketPacket({
    type: 'follow_invite_response_expired',
    fromId: 'peer-1',
    action: 'follow',
    reason: 'expired',
  });
  assert.equal(toasts.at(-1).title, t('followInvite.expiredTitle'));
  assert.equal(toasts.at(-1).detail, t('followInvite.expiredDetail'));

  // Dismissing sends decline response
  inviteToast.opts.onDismiss();
  assert.deepEqual(sentPackets.at(-1), {
    type: 'follow_invite_response',
    fromId: 'peer-1',
    action: 'decline',
  });

  // If sender goes Busy before acceptance, clicking Follow or Jump shows unavailable notice
  others.get('peer-1').status = 'busy';
  inviteToast.opts.actions[0].onAction();
  assert.equal(startedFollows.length, 1);
  assert.equal(toasts.at(-1).title, t('followInvite.unavailableTitle'));
  assert.equal(toasts.at(-1).detail, t('teleport.targetBusyDetail'));

  // If sender disconnects before acceptance, clicking Follow shows offline notice
  others.delete('peer-1');
  inviteToast.opts.actions[0].onAction();
  assert.equal(toasts.at(-1).detail, t('followInvite.offlineDetail'));
  inviteToast.opts.actions[1].onAction();
  assert.equal(toasts.at(-1).detail, t('teleport.playerUnavailableDetail'));
});

test('visitor action rows render Invite to follow, disable with accessible reason for Busy/Quiet/cooldown, and bind click handler', () => {
  setLocale('en');
  const doc = { createElement: (tag) => makeMockElement(tag), activeElement: null };
  const prevDoc = globalThis.document;
  globalThis.document = doc;
  try {
    const controls = createVisitorActionRows(doc, {
      t,
      createVoiceIcon: (id, cls) => {
        const el = makeMockElement('svg');
        el.className = cls;
        el.dataset.icon = id;
        return el;
      },
      playerName: 'Mateo',
    });

    assert.ok(controls.inviteFollowBtn, 'expected inviteFollowBtn in createVisitorActionRows');
    assert.equal(controls.inviteFollowBtn.textContent, 'Invite to follow');
    assert.equal(controls.inviteFollowBtn.getAttribute('aria-label'), 'Invite to follow, Mateo');
    assert.equal(controls.socialActionsRow.children[2], controls.inviteFollowBtn);

    const invited = [];
    const peer = { id: 'p1', name: 'Mateo', status: 'active', quietMode: false };
    const others = new Map([['p1', peer]]);
    const blockedPeers = new Set();
    bindVisitorControlHandlers(
      {
        ...controls,
        volumeSlider: makeMockElement('input'),
        volumeReset: makeMockElement('button'),
      },
      {
        getPeerId: () => 'p1',
        others,
        blockedPeers,
        getVoice: () => null,
        isFollowing: () => false,
        locateVisitor: () => {},
        toggleFollowVisitor: () => {},
        requestFollowInvite: (id) => invited.push(id),
        requestTeleport: () => {},
        startDirectMessage: () => {},
        requestRing: () => {},
        syncVisitorMute: () => {},
        setPeerBlocked: () => {},
        syncVisitorVolume: () => {},
      },
    );

    controls.inviteFollowBtn.click();
    assert.deepEqual(invited, ['p1']);

    const row = { item: makeMockElement('li'), ...controls };
    const baseOpts = {
      self: { id: 'self', name: 'Mina', x: 0, north: 0, floor: 0 },
      blockedPeers,
      voice: null,
      t,
      locale: 'en',
      isPlayerRoomHost: () => false,
      isHostInCustomRoom: () => false,
      isFollowing: () => false,
      focusWorld: () => {},
    };

    // Active cooldown disables button with live countdown text, title, and aria-label
    updateVisitorRowVoice(row, peer, {
      ...baseOpts,
      getFollowInviteCooldownRemaining: () => 8400,
    });
    assert.equal(row.inviteFollowBtn.disabled, true);
    assert.equal(row.inviteFollowBtn.textContent, 'Invite in 9s');
    assert.equal(row.inviteFollowBtn.title, 'Wait 9s before inviting again.');
    assert.equal(
      row.inviteFollowBtn.getAttribute('aria-label'),
      'Invite to follow, Mateo — Invite in 9s',
    );

    // Cooldown completion restores visible label and removes title
    updateVisitorRowVoice(row, peer, {
      ...baseOpts,
      getFollowInviteCooldownRemaining: () => 0,
    });
    assert.equal(row.inviteFollowBtn.disabled, false);
    assert.equal(row.inviteFollowBtn.textContent, 'Invite to follow');
    assert.equal(row.inviteFollowBtn.getAttribute('aria-label'), 'Invite to follow, Mateo');

    // Busy peer disables button with Busy aria-label
    peer.status = 'busy';
    updateVisitorRowVoice(row, peer, baseOpts);
    assert.equal(row.inviteFollowBtn.disabled, true);
    assert.equal(
      row.inviteFollowBtn.getAttribute('aria-label'),
      'Invite to follow, Mateo — unavailable while Busy',
    );

    // Quiet peer disables button with Quiet aria-label
    peer.status = 'active';
    peer.quietMode = true;
    updateVisitorRowVoice(row, peer, baseOpts);
    assert.equal(row.inviteFollowBtn.disabled, true);
    assert.equal(
      row.inviteFollowBtn.getAttribute('aria-label'),
      'Invite to follow, Mateo — unavailable in Quiet mode',
    );

    // Blocked peer hides social action row and button
    peer.quietMode = false;
    blockedPeers.add('p1');
    updateVisitorRowVoice(row, peer, baseOpts);
    assert.equal(row.inviteFollowBtn.hidden, true);
  } finally {
    if (prevDoc === undefined) delete globalThis.document;
    else globalThis.document = prevDoc;
  }
});

test('background-alerts records and replays follow_invite on visibility return and hud-toasts fires onDismiss only on dismiss click', () => {
  setLocale('en');
  const replayed = [];
  const doc = { hidden: true, title: 'Coco' };
  const ctrl = createBackgroundAlertController({
    doc,
    win: {},
    getBaseTitle: () => 'Coco',
    t,
    onReplayFollowInvite: (invite) => replayed.push(invite),
  });

  const recorded = ctrl.recordBackgroundFollowInvite({
    fromId: 'p1',
    fromName: 'Mateo',
    rawArea: 'Plaza of Memories',
    area: 'Plaza of Memories',
    x: 2,
    north: 3,
    floor: 0,
  });
  assert.equal(recorded, true);
  assert.equal(doc.title, '(1) Coco');

  doc.hidden = false;
  const res = ctrl.handleVisibilityChange({ hidden: false });
  assert.equal(res.replayedFollowInvite, true);
  assert.equal(replayed.length, 1);
  assert.equal(replayed[0].fromId, 'p1');
  assert.equal(doc.title, 'Coco');

  // Toast onDismiss fires on dismiss button click, not on action click
  const toastDoc = { createElement: (tag) => makeMockElement(tag), activeElement: null };
  const interactiveToast = makeMockElement('div');
  const toastCtrl = createHudToastController({
    statusToast: makeMockElement('div'),
    interactiveToast,
    doc: toastDoc,
    t,
    buildLangNodes: (segs) => segs.map((s) => s.text),
    segmentText: (str) => [{ text: str }],
    createVoiceIcon: () => makeMockElement('svg'),
    restoreFocusBeforeHide: () => false,
    isTrackableToastReturnFocus: () => false,
    focusWorld: () => {},
  });

  let dismissCount = 0;
  let actionCount = 0;
  toastCtrl.showToast('Mateo invited you to follow', 'At Plaza', {
    actions: [{ label: 'Follow', onAction: () => (actionCount += 1) }],
    onDismiss: () => (dismissCount += 1),
  });
  interactiveToast.querySelector('.event-toast-action').click();
  assert.equal(actionCount, 1);
  assert.equal(dismissCount, 0);

  toastCtrl.showToast('Mateo invited you to follow', 'At Plaza', {
    actions: [{ label: 'Follow', onAction: () => (actionCount += 1) }],
    onDismiss: () => (dismissCount += 1),
  });
  interactiveToast.querySelector('.event-toast-dismiss').click();
  assert.equal(dismissCount, 1);
});

test('followInvite i18n keys exist in EN/KO with Hangul and satisfy WCAG SC 2.5.3 label-in-name', () => {
  const keys = Object.keys(MESSAGES.en).filter((k) => k.startsWith('followInvite.'));
  assert.ok(keys.length >= 15);
  for (const key of keys) {
    assert.ok(typeof MESSAGES.ko[key] === 'string' && /[가-힣]/.test(MESSAGES.ko[key]), key);
  }
  for (const locale of ['en', 'ko']) {
    const visible = MESSAGES[locale]['followInvite.action'];
    for (const ariaKey of [
      'followInvite.actionAria',
      'followInvite.actionQuietAria',
      'followInvite.actionBusyAria',
      'followInvite.actionCooldownAria',
    ]) {
      assert.ok(
        MESSAGES[locale][ariaKey].startsWith(visible),
        `${locale} ${ariaKey} must start with "${visible}"`,
      );
    }
  }
});

test('createFollowInviteController supports compact tuple-array bridge from hud-session', () => {
  const sent = [];
  const synced = [];
  const toasts = [];
  const others = new Map([
    ['p2', { id: 'p2', name: 'Sofia', status: 'available', x: 5, north: 0 }],
  ]);
  const socket = {
    readyState: WebSocket.OPEN,
    send: (raw) => sent.push(JSON.parse(raw)),
  };
  const ctrl = createFollowInviteController([
    () => ({ id: 'p1', name: 'Mateo', status: 'available', x: 0, north: 0 }),
    others,
    new Set(),
    () => socket,
    () => false,
    () => ({ startFollowing: () => true }),
    t,
    (area) => ({ location: area }),
    (title, detail, opts) => toasts.push({ title, detail, opts }),
    () => {},
    () => {},
    (_pkt, h) => h.showVisible({ senderId: 'p2', senderName: 'Sofia', rawArea: 'Plaza' }),
    async () => ({ recordBackgroundFollowInvite: () => {} }),
    (id) => synced.push(id),
  ]);
  ctrl.req('p2');
  assert.deepEqual(sent, [{ type: 'follow_invite', targetId: 'p2' }]);
  ctrl.pkt({ type: 'follow_invite_sent', targetId: 'p2', targetName: 'Sofia', cooldownMs: 5000 });
  assert.ok(ctrl.cd('p2') > 0);
  assert.deepEqual(synced, ['p2']);
  assert.equal(toasts.length, 1);
  ctrl.clrAll();
});

test('server handleTeleport confirms follow_invite jump atomically on success and suppresses response on rejection or missing followInviteFromId', async (tc) => {
  const { origin } = await startRoomServer(tc, {
    followInviteGlobalCooldownMs: 0,
    followInviteTargetCooldownMs: 0,
    teleportIntervalMs: 400,
  });
  const inviter = await joinRoomClient(tc, origin, 'Marisol');
  const guest = await joinRoomClient(tc, origin, 'Mateo');

  // 1. Standard teleport without followInviteFromId stays backward compatible and sends no jump response
  inviter.send({ type: 'follow_invite', targetId: guest.welcome.self.id });
  await inviter.nextPacket('follow_invite_sent');
  const invite1 = await guest.nextPacket('follow_invite');
  assert.equal(invite1.ttlMs, 60_000);

  guest.send({ type: 'teleport', targetType: 'player', playerId: inviter.welcome.self.id });
  await guest.nextPacket('teleport');
  await delay(30);
  assert.equal(
    inviter.inbox.some((m) => m.type === 'follow_invite_response'),
    false,
    'standard teleport without followInviteFromId must not emit follow_invite_response',
  );

  // 2. Teleport rejected by cooldown sends only teleport_rejected and zero follow_invite_response
  guest.send({
    type: 'teleport',
    targetType: 'player',
    playerId: inviter.welcome.self.id,
    followInviteFromId: inviter.welcome.self.id,
  });
  const cooldownRej = await guest.nextPacket('teleport_rejected');
  assert.equal(cooldownRej.reason, 'cooldown');
  await delay(30);
  assert.equal(
    inviter.inbox.some((m) => m.type === 'follow_invite_response'),
    false,
    'rejected teleport must not emit follow_invite_response',
  );

  // 3. After cooldown, teleport with followInviteFromId succeeds and atomically notifies inviter
  await delay(420);
  guest.send({
    type: 'teleport',
    targetType: 'player',
    playerId: inviter.welcome.self.id,
    followInviteFromId: inviter.welcome.self.id,
  });
  const tp = await guest.nextPacket('teleport');
  assert.equal(tp.playerId, inviter.welcome.self.id);
  const jumpResp = await inviter.nextPacket('follow_invite_response');
  assert.equal(jumpResp.byId, guest.welcome.self.id);
  assert.equal(jumpResp.byName, 'Mateo');
  assert.equal(jumpResp.action, 'jump');

  // Consumed token cannot be replayed
  guest.send({
    type: 'follow_invite_response',
    fromId: inviter.welcome.self.id,
    action: 'decline',
  });
  await delay(30);
  assert.equal(
    inviter.inbox.some((m) => m.type === 'follow_invite_response'),
    false,
    'consumed follow invite must not accept follow-up response',
  );

  // 4. Target becoming busy before jump rejects teleport with target_unavailable and sends no response
  await delay(420);
  inviter.send({ type: 'follow_invite', targetId: guest.welcome.self.id });
  await inviter.nextPacket('follow_invite_sent');
  await guest.nextPacket('follow_invite');
  inviter.send({ type: 'status', status: 'busy' });
  await guest.nextPacket('status');
  guest.send({
    type: 'teleport',
    targetType: 'player',
    playerId: inviter.welcome.self.id,
    followInviteFromId: inviter.welcome.self.id,
  });
  const busyRej = await guest.nextPacket('teleport_rejected');
  assert.equal(busyRej.reason, 'target_unavailable');
  await delay(30);
  assert.equal(
    inviter.inbox.some((m) => m.type === 'follow_invite_response'),
    false,
    'target_unavailable teleport must not emit follow_invite_response',
  );

  inviter.ws.close();
  guest.ws.close();
});

test('server returns follow_invite_response_expired when a late follow_invite_response arrives after TTL', async (tc) => {
  const { origin } = await startRoomServer(tc, {
    followInviteGlobalCooldownMs: 0,
    followInviteTargetCooldownMs: 0,
    followInviteResponseTtlMs: 60,
  });
  const inviter = await joinRoomClient(tc, origin, 'Marisol');
  const guest = await joinRoomClient(tc, origin, 'Mateo');

  inviter.send({ type: 'follow_invite', targetId: guest.welcome.self.id });
  await inviter.nextPacket('follow_invite_sent');
  const incoming = await guest.nextPacket('follow_invite');
  assert.equal(incoming.ttlMs, 60);

  await delay(90);
  guest.send({
    type: 'follow_invite_response',
    fromId: inviter.welcome.self.id,
    action: 'follow',
  });
  const expired = await guest.nextPacket('follow_invite_response_expired');
  assert.equal(expired.fromId, inviter.welcome.self.id);
  assert.equal(expired.action, 'follow');
  assert.equal(expired.reason, 'expired');

  await delay(30);
  assert.equal(
    inviter.inbox.some((m) => m.type === 'follow_invite_response'),
    false,
    'expired response must not be forwarded to inviter',
  );

  inviter.ws.close();
  guest.ws.close();
});

test('createFollowInviteController runs a 1-second cooldown interval updating visitor card countdown and clears interval on expiry or disconnect', () => {
  setLocale('en');
  let now = 10_000;
  let nextTimerId = 1;
  const timeouts = new Map();
  const intervals = new Map();

  const doc = { createElement: (tag) => makeMockElement(tag), activeElement: null };
  const prevDoc = globalThis.document;
  globalThis.document = doc;
  try {
    const controls = createVisitorActionRows(doc, {
      t,
      createVoiceIcon: (id, cls) => {
        const el = makeMockElement('svg');
        el.className = cls;
        el.dataset.icon = id;
        return el;
      },
      playerName: 'Mateo',
    });
    const peer = { id: 'p1', name: 'Mateo', status: 'active', quietMode: false };
    const row = { item: makeMockElement('li'), ...controls };
    const baseOpts = {
      self: { id: 'self', name: 'Mina', x: 0, north: 0, floor: 0 },
      blockedPeers: new Set(),
      voice: null,
      t,
      locale: 'en',
      isPlayerRoomHost: () => false,
      isHostInCustomRoom: () => false,
      isFollowing: () => false,
      focusWorld: () => {},
    };

    const ctrl = createFollowInviteController({
      getSelf: () => baseOpts.self,
      getOthers: () => new Map([['p1', peer]]),
      blockedPeers: baseOpts.blockedPeers,
      getSocket: () => ({ readyState: WebSocket.OPEN, send() {} }),
      isQuietMode: () => false,
      getWayfinding: () => null,
      t,
      localizeRegion: (raw) => ({ location: raw }),
      showToast: () => {},
      markLocalActivity: () => {},
      requestTeleport: () => true,
      handleIncomingAlert: () => {},
      onSyncPeer: () => {
        updateVisitorRowVoice(row, peer, {
          ...baseOpts,
          getFollowInviteCooldownRemaining: (id) => ctrl.getCooldownRemaining(id),
        });
      },
      nowFn: () => now,
      setTimeoutFn: (fn, ms) => {
        const id = nextTimerId++;
        timeouts.set(id, { fn, ms });
        return id;
      },
      clearTimeoutFn: (id) => timeouts.delete(id),
      setIntervalFn: (fn, ms) => {
        const id = nextTimerId++;
        intervals.set(id, { fn, ms });
        return id;
      },
      clearIntervalFn: (id) => intervals.delete(id),
    });

    ctrl.handleSocketPacket({
      type: 'follow_invite_sent',
      targetId: 'p1',
      targetName: 'Mateo',
      cooldownMs: 15_000,
    });
    assert.equal(intervals.size, 1);
    const intervalEntry = [...intervals.values()][0];
    assert.equal(intervalEntry.ms, 1000);
    assert.equal(row.inviteFollowBtn.textContent, 'Invite in 15s');
    assert.equal(row.inviteFollowBtn.title, 'Wait 15s before inviting again.');
    assert.equal(
      row.inviteFollowBtn.getAttribute('aria-label'),
      'Invite to follow, Mateo — Invite in 15s',
    );

    // Tick down every second from 14s to 1s
    for (let sec = 14; sec >= 1; sec -= 1) {
      now += 1000;
      intervalEntry.fn();
      assert.equal(row.inviteFollowBtn.textContent, `Invite in ${sec}s`);
      assert.equal(row.inviteFollowBtn.title, `Wait ${sec}s before inviting again.`);
      assert.equal(
        row.inviteFollowBtn.getAttribute('aria-label'),
        `Invite to follow, Mateo — Invite in ${sec}s`,
      );
    }

    // Final tick expires cooldown, restores label, and clears interval
    now += 1000;
    intervalEntry.fn();
    assert.equal(row.inviteFollowBtn.disabled, false);
    assert.equal(row.inviteFollowBtn.textContent, 'Invite to follow');
    assert.equal(row.inviteFollowBtn.getAttribute('aria-label'), 'Invite to follow, Mateo');
    assert.equal(intervals.size, 0, 'interval must clear on expiry');

    // Disconnect (clearAllCooldowns) also clears active interval
    ctrl.handleSocketPacket({
      type: 'follow_invite_sent',
      targetId: 'p1',
      targetName: 'Mateo',
      cooldownMs: 15_000,
    });
    assert.equal(intervals.size, 1);
    ctrl.clearAllCooldowns();
    assert.equal(intervals.size, 0, 'interval must clear on disconnect');
  } finally {
    if (prevDoc === undefined) delete globalThis.document;
    else globalThis.document = prevDoc;
  }
});
