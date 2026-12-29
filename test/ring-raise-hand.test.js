import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import vm from 'node:vm';
import { PerspectiveCamera, Scene } from 'three';
import { WebSocket } from 'ws';
import { createCityServer } from '../server/index.js';
import { projectVisitorAvailability } from '../shared/presence.js';
import { createCocoAudio } from '../src/audio.js';
import { createCharacter } from '../src/character.js';
import { createShortcutDispatcher } from '../src/hud-controls.js';
import { setLocale, t } from '../src/i18n.js';

async function start(t, options) {
  const { http, stop } = createCityServer(undefined, options);
  http.listen(0, '127.0.0.1');
  await once(http, 'listening');
  t.after(() => {
    if (http.listening) return stop();
  });
  return { origin: `http://127.0.0.1:${http.address().port}` };
}

async function connect(origin, name, resumeToken) {
  const wire = new WebSocket(`${origin.replace('http:', 'ws:')}/room`, { origin });
  const inbox = [];
  wire.on('message', (data, binary) => {
    if (!binary) inbox.push(JSON.parse(data.toString()));
  });
  await once(wire, 'open');
  const send = (packet) => wire.send(JSON.stringify(packet));
  async function take(type, timeoutMs = 2_000) {
    const signal = AbortSignal.timeout(timeoutMs);
    for (;;) {
      const idx = inbox.findIndex((packet) => packet.type === type);
      if (idx >= 0) return inbox.splice(idx, 1)[0];
      await once(wire, 'message', { signal });
    }
  }
  const joinPacket = { type: 'join', name };
  if (resumeToken) joinPacket.resumeToken = resumeToken;
  send(joinPacket);
  return { wire, inbox, send, take, welcome: await take('welcome') };
}

test('raise_hand broadcasts to peers, includes handRaised and handRaisedAt in welcome/join, restores on resume, and clears on lower or explicit leave', async (t) => {
  const { origin } = await start(t);
  const a = await connect(origin, 'Marisol');
  assert.equal(a.welcome.self.handRaised, false);
  assert.equal(a.welcome.self.handRaisedAt, null);

  const b = await connect(origin, 'Mateo');
  assert.equal(b.welcome.players[0].handRaised, false);
  assert.equal(b.welcome.players[0].handRaisedAt, null);
  const joinForA = await a.take('join');
  assert.equal(joinForA.player.handRaised, false);
  assert.equal(joinForA.player.handRaisedAt, null);

  // Marisol raises hand
  const beforeRaise = Date.now();
  a.send({ type: 'raise_hand', raised: true });
  const aEvt = await a.take('raise_hand');
  const bEvt = await b.take('raise_hand');
  const afterRaise = Date.now();
  assert.equal(aEvt.type, 'raise_hand');
  assert.equal(aEvt.id, a.welcome.self.id);
  assert.equal(aEvt.raised, true);
  assert.equal(typeof aEvt.handRaisedAt, 'number');
  assert.ok(
    aEvt.handRaisedAt >= beforeRaise && aEvt.handRaisedAt <= afterRaise,
    `expected handRaisedAt within [${beforeRaise}, ${afterRaise}], got ${aEvt.handRaisedAt}`,
  );
  assert.deepEqual(bEvt, aEvt);
  const originalRaisedAt = aEvt.handRaisedAt;

  // Newly joining visitor sees handRaised: true and matching handRaisedAt in welcome.players
  const c = await connect(origin, 'Elena');
  const marisolInC = c.welcome.players.find((p) => p.id === a.welcome.self.id);
  assert.equal(marisolInC?.handRaised, true);
  assert.equal(marisolInC?.handRaisedAt, originalRaisedAt);
  await b.take('join');

  // Unexpected disconnect + resume restores handRaised: true and original handRaisedAt
  const resumeToken = a.welcome.resumeToken;
  a.wire.terminate();
  await b.take('leave');

  const aResumed = await connect(origin, 'Marisol', resumeToken);
  assert.equal(aResumed.welcome.resumed, true);
  assert.equal(aResumed.welcome.self.handRaised, true);
  assert.equal(aResumed.welcome.self.handRaisedAt, originalRaisedAt);
  const resumeJoinForB = await b.take('join');
  assert.equal(resumeJoinForB.player.handRaised, true);
  assert.equal(resumeJoinForB.player.handRaisedAt, originalRaisedAt);

  // Lowering hand clears handRaisedAt to null
  aResumed.send({ type: 'raise_hand', raised: false });
  const lowerA = await aResumed.take('raise_hand');
  const lowerB = await b.take('raise_hand');
  assert.deepEqual(lowerA, {
    type: 'raise_hand',
    id: aResumed.welcome.self.id,
    raised: false,
    handRaisedAt: null,
  });
  assert.deepEqual(lowerB, lowerA);

  // Raise again, then explicit leave clears resume session so next join starts with handRaised: false, handRaisedAt: null
  aResumed.send({ type: 'raise_hand', raised: true });
  await aResumed.take('raise_hand');
  await b.take('raise_hand');
  const nextToken = aResumed.welcome.resumeToken;
  aResumed.send({ type: 'leave' });
  await once(aResumed.wire, 'close');
  await b.take('leave');

  const aFresh = await connect(origin, 'Marisol', nextToken);
  assert.equal(aFresh.welcome.resumed, false);
  assert.equal(aFresh.welcome.self.handRaised, false);
  assert.equal(aFresh.welcome.self.handRaisedAt, null);

  aFresh.wire.close();
  b.wire.close();
  c.wire.close();
});

test('ring delivers only to target, enforces per-target and global cooldowns, and respects quietMode and blockedIds', async (t) => {
  const { origin } = await start(t, {
    ringGlobalCooldownMs: 120,
    ringTargetCooldownMs: 360,
  });
  const alice = await connect(origin, 'Marisol');
  const bob = await connect(origin, 'Mateo');
  const carol = await connect(origin, 'Elena');

  // Successful ring to Mateo (Elena should NOT receive it)
  alice.send({ type: 'ring', targetId: bob.welcome.self.id });
  const sent = await alice.take('ring_sent');
  assert.equal(sent.targetId, bob.welcome.self.id);
  assert.equal(sent.targetName, 'Mateo');

  const incoming = await bob.take('ring');
  assert.equal(incoming.fromId, alice.welcome.self.id);
  assert.equal(incoming.fromName, 'Marisol');
  assert.equal(typeof incoming.x, 'number');
  assert.equal(typeof incoming.north, 'number');
  assert.equal(typeof incoming.floor, 'number');

  // Global cooldown blocks ringing a different peer immediately
  alice.send({ type: 'ring', targetId: carol.welcome.self.id });
  const globalRejected = await alice.take('ring_rejected');
  assert.equal(globalRejected.reason, 'cooldown');
  assert.ok(globalRejected.retryAfterMs > 0);
  await delay(30);
  assert.equal(
    carol.inbox.some((m) => m.type === 'ring'),
    false,
    'bystander must not receive rings meant for others or rejected by cooldown',
  );

  // After global cooldown passes, per-target cooldown still blocks ringing Mateo again
  await delay(110);
  alice.send({ type: 'ring', targetId: bob.welcome.self.id });
  const targetRejected = await alice.take('ring_rejected');
  assert.equal(targetRejected.reason, 'cooldown');
  assert.equal(targetRejected.targetId, bob.welcome.self.id);

  // Meanwhile ringing Elena succeeds once global cooldown has elapsed
  alice.send({ type: 'ring', targetId: carol.welcome.self.id });
  const carolRing = await carol.take('ring');
  assert.equal(carolRing.fromId, alice.welcome.self.id);
  await alice.take('ring_sent');

  // Quiet mode rejects incoming rings
  await delay(130);
  carol.send({ type: 'quiet_mode', enabled: true });
  await alice.take('quiet_mode');
  await delay(260);
  alice.send({ type: 'ring', targetId: carol.welcome.self.id });
  const quietRejected = await alice.take('ring_rejected');
  assert.equal(quietRejected.reason, 'target_unavailable');

  // Block list rejects incoming rings
  bob.send({ type: 'block_peer', targetId: alice.welcome.self.id, blocked: true });
  await bob.take('block_peer');
  alice.send({ type: 'ring', targetId: bob.welcome.self.id });
  const blockedRejected = await alice.take('ring_rejected');
  assert.equal(blockedRejected.reason, 'target_unavailable');

  // Self-ring and unknown target reject cleanly
  alice.send({ type: 'ring', targetId: alice.welcome.self.id });
  assert.equal((await alice.take('ring_rejected')).reason, 'invalid_target');
  alice.send({ type: 'ring', targetId: 'non-existent-id' });
  assert.equal((await alice.take('ring_rejected')).reason, 'player_not_found');

  alice.wire.close();
  bob.wire.close();
  carol.wire.close();
});

test('raised hand persists on avatar pose and nameplate across transient 2.0s emotes', (t) => {
  const createdElements = [];
  const fakeDoc = {
    createElement(tag) {
      const attrs = new Map();
      const children = [];
      const el = {
        tagName: tag.toUpperCase(),
        className: '',
        hidden: false,
        title: '',
        textContent: '',
        dataset: {},
        style: { setProperty() {}, transform: '', opacity: '' },
        children,
        setAttribute(k, v) {
          attrs.set(k, String(v));
        },
        getAttribute(k) {
          return attrs.get(k) ?? null;
        },
        append(...nodes) {
          children.push(...nodes);
        },
        querySelector(sel) {
          const cls = sel.startsWith('.') ? sel.slice(1) : sel;
          for (const child of children) {
            if (
              String(child.className || '')
                .split(/\s+/)
                .includes(cls)
            )
              return child;
            const nested = child.querySelector?.(sel);
            if (nested) return nested;
          }
          return null;
        },
        remove() {},
      };
      createdElements.push(el);
      return el;
    },
    createElementNS(_ns, tag) {
      return fakeDoc.createElement(tag);
    },
  };
  const prevDoc = globalThis.document;
  globalThis.document = fakeDoc;
  t.after(() => {
    globalThis.document = prevDoc;
  });

  const scene = new Scene();
  const names = fakeDoc.createElement('div');
  const camera = new PerspectiveCamera(60, 1, 0.1, 100);
  camera.position.set(0, 1.6, 5);
  camera.lookAt(0, 1, 0);
  camera.updateMatrixWorld();

  const avatar = createCharacter(scene, names, {
    id: 'p-hand',
    name: 'Elena',
    color: '#ffc174',
    x: 0,
    north: 0,
    floor: 0,
    angle: 0,
    handRaised: false,
  });

  const label = names.children[0];
  assert.equal(label.dataset.handRaised, 'false');

  avatar.setHandRaised(true);
  assert.equal(label.dataset.handRaised, 'true');
  const handBadge = label.querySelector('.avatar-hand-badge');
  assert.ok(handBadge);
  assert.equal(handBadge.hidden, false);

  avatar.animate(camera, 800, 600, 0.016);
  const root = scene.children[0];
  const body = root.children[0];
  // Right arm is the last limb added with positive x pivot
  const rightArm = body.children.find((c) => c.position.x > 0.15 && c.position.y > 1.0);
  assert.ok(rightArm, 'expected right arm mesh group');
  assert.ok(rightArm.rotation.x > 2.4, `expected raised arm pose, got ${rightArm.rotation.x}`);

  // Trigger transient emote; handRaised must remain active after emote completes
  avatar.triggerEmote('wave');
  const origNow = performance.now;
  const start = origNow.call(performance);
  performance.now = () => start + 2500;
  try {
    avatar.animate(camera, 800, 600, 0.016);
  } finally {
    performance.now = origNow;
  }
  assert.equal(label.dataset.handRaised, 'true');
  assert.equal(handBadge.hidden, false);
  assert.ok(
    rightArm.rotation.x > 2.4,
    `expected raised arm pose to persist after emote, got ${rightArm.rotation.x}`,
  );

  avatar.setHandRaised(false);
  assert.equal(label.dataset.handRaised, 'false');
  assert.equal(handBadge.hidden, true);
  avatar.animate(camera, 800, 600, 0.016);
  assert.ok(Math.abs(rightArm.rotation.x) < 0.5, 'arm should lower when handRaised is false');
  avatar.dispose();
});

test('playRingAlert routes through alertBus when music is muted and stays silent when locked', (t) => {
  const scheduledOscs = [];
  class MockAudioContext {
    constructor() {
      this.state = 'running';
      this.currentTime = 1;
      this.destination = { kind: 'destination' };
    }
    createGain() {
      return {
        gain: {
          value: 1,
          setValueAtTime() {},
          linearRampToValueAtTime() {},
          exponentialRampToValueAtTime() {},
          setTargetAtTime() {},
        },
        connect(dest) {
          return dest;
        },
        disconnect() {},
      };
    }
    createOscillator() {
      const osc = {
        type: 'sine',
        frequency: { value: 0, setValueAtTime() {} },
        connect(dest) {
          return dest;
        },
        start() {
          scheduledOscs.push(osc);
        },
        stop() {},
        disconnect() {},
      };
      return osc;
    }
    createDynamicsCompressor() {
      return {
        threshold: { value: 0 },
        knee: { value: 0 },
        ratio: { value: 1 },
        attack: { value: 0 },
        release: { value: 0 },
        connect(dest) {
          return dest;
        },
      };
    }
    createBiquadFilter() {
      return {
        type: 'lowpass',
        frequency: { value: 0 },
        Q: { value: 1 },
        connect(dest) {
          return dest;
        },
      };
    }
    createDelay() {
      return { delayTime: { value: 0 }, connect: (d) => d };
    }
    resume() {
      this.state = 'running';
      return Promise.resolve();
    }
  }
  const prevWindow = globalThis.window;
  let lastCtx = null;
  globalThis.window = {
    AudioContext: class extends MockAudioContext {
      constructor() {
        super();
        lastCtx = this;
      }
    },
  };
  t.after(() => {
    globalThis.window = prevWindow;
  });

  const audio = createCocoAudio();
  // Before unlock, context does not exist -> silent
  assert.equal(audio.playRingAlert(), false);

  audio.unlock();
  audio.setMuted(true);
  assert.equal(
    audio.playRingAlert(),
    true,
    'ring chime should still play when park music is muted',
  );
  assert.ok(scheduledOscs.length >= 3, 'expected celesta oscillators scheduled on alertBus');

  // Suspended/locked context -> silent
  lastCtx.state = 'suspended';
  assert.equal(audio.playRingAlert(), false);
});

test('Digit5 shortcut invokes toggleRaiseHand including in photo mode and ignores repeat or disabled shortcuts', () => {
  let toggles = 0;
  let photoMode = false;
  let shortcutsAllowed = true;
  const dispatch = createShortcutDispatcher({
    isInWorld: () => true,
    isEditableTarget: () => false,
    hasShortcutModifier: () => false,
    canUseCharacterShortcuts: () => shortcutsAllowed,
    isCharacterShortcutsEnabled: () => shortcutsAllowed,
    isPhotoMode: () => photoMode,
    overlayManager: { handleEscape: () => false, hasOpenOverlay: () => false },
    getActionCount: () => 0,
    cycleAction: () => {},
    emoteKeys: { Digit1: 'wave' },
    sendEmote: () => {},
    toggleRaiseHand: () => {
      toggles += 1;
    },
    toggleMic: () => {},
    hasActiveAction: () => false,
    triggerInteraction: () => {},
    openDistrictMap: () => {},
    isDistrictMapOpen: () => false,
    closeDistrictMap: () => {},
    canOpenChatWithEnter: () => false,
    openChat: () => {},
    lookKeys: new Set(),
    resetCameraPitch: () => {},
    handleLookKeyTap: () => {},
    characterWalkKeys: new Set(),
    navigationKeys: new Set(),
    addKey: () => {},
    hasKey: () => false,
    releaseLook: () => {},
    focusWorld: () => {},
  });

  const makeEvt = (overrides = {}) => ({
    code: 'Digit5',
    key: '5',
    repeat: false,
    preventDefault() {},
    ...overrides,
  });

  assert.equal(dispatch(makeEvt()), true);
  assert.equal(toggles, 1);

  assert.equal(dispatch(makeEvt({ repeat: true })), false);
  assert.equal(toggles, 1);

  photoMode = true;
  assert.equal(dispatch(makeEvt()), true);
  assert.equal(toggles, 2);

  assert.equal(dispatch(makeEvt({ repeat: true })), false);
  assert.equal(toggles, 2);

  shortcutsAllowed = false;
  assert.equal(dispatch(makeEvt()), false);
  assert.equal(toggles, 2);
});

test('showRingToast includes primary Jump to beside secondary Locate for available callers and guards against disconnect, Quiet mode, or block', () => {
  const hudSrc = readFileSync(new URL('../src/hud-session.js', import.meta.url), 'utf8');
  const fnMatch = hudSrc.match(
    /function showRingToast\(\{ fromId = '', fromName = '', rawArea = '' \}\)\s*\{[\s\S]*?\n {2}\}/,
  );
  assert.ok(fnMatch, 'Expected showRingToast in src/hud-session.js');

  setLocale('en');
  const others = new Map();
  const blockedPeers = new Set();
  const teleportCalls = [];
  const locateCalls = [];
  const toastCalls = [];

  const sandbox = {
    others,
    blockedPeers,
    projectVisitorAvailability,
    localizeRegion: (raw) => ({ location: raw }),
    t,
    requestTeleport: (payload) => teleportCalls.push({ ...payload }),
    locateVisitor: (id) => locateCalls.push(id),
    showToast: (title, detail, opts) => toastCalls.push({ title, detail, opts }),
  };

  const showRingToast = vm.runInNewContext(`(${fnMatch[0]})`, sandbox);

  // 1. Live available caller -> primary Jump to + secondary Locate, clicking Jump to dispatches teleport
  others.set('peer-sol', { id: 'peer-sol', name: 'Sol', quietMode: false });
  showRingToast({ fromId: 'peer-sol', fromName: 'Sol', rawArea: 'Lantern Street' });

  assert.equal(toastCalls.length, 1);
  const firstCall = toastCalls[0];
  assert.equal(firstCall.title, 'Sol rang you');
  assert.equal(firstCall.detail, 'From Lantern Street');
  assert.equal(firstCall.opts.actions.length, 2);
  assert.equal(firstCall.opts.actions[0].label, t('teleport.jumpTo'));
  assert.equal(firstCall.opts.actions[0].ariaLabel, t('teleport.jumpToAria', { name: 'Sol' }));
  assert.equal(Boolean(firstCall.opts.actions[0].secondary), false);
  assert.equal(firstCall.opts.actions[1].label, t('ring.locate'));
  assert.equal(firstCall.opts.actions[1].ariaLabel, t('ring.locateAria', { name: 'Sol' }));
  assert.equal(firstCall.opts.actions[1].secondary, true);

  firstCall.opts.actions[0].onAction();
  assert.deepEqual(teleportCalls, [{ targetType: 'player', playerId: 'peer-sol' }]);
  firstCall.opts.actions[1].onAction();
  assert.deepEqual(locateCalls, ['peer-sol']);

  // 2. Caller enters Quiet mode AFTER toast renders -> clicking Jump to shows Quiet rejection toast
  others.get('peer-sol').quietMode = true;
  firstCall.opts.actions[0].onAction();
  assert.equal(teleportCalls.length, 1, 'must not teleport when caller entered Quiet mode');
  assert.equal(toastCalls.at(-1).title, t('teleport.rejectedTitle'));
  assert.equal(toastCalls.at(-1).detail, t('teleport.targetQuietDetail'));

  // 2b. Caller switches to Busy (without Quiet mode) AFTER toast renders -> shows Busy rejection toast
  others.get('peer-sol').quietMode = false;
  others.get('peer-sol').status = 'busy';
  firstCall.opts.actions[0].onAction();
  assert.equal(teleportCalls.length, 1, 'must not teleport when caller switched to Busy');
  assert.equal(toastCalls.at(-1).title, t('teleport.rejectedTitle'));
  assert.equal(toastCalls.at(-1).detail, t('teleport.targetBusyDetail'));

  // 2c. Caller is both Busy and Quiet -> Quiet takes precedence in rejection toast
  others.get('peer-sol').quietMode = true;
  firstCall.opts.actions[0].onAction();
  assert.equal(toastCalls.at(-1).title, t('teleport.rejectedTitle'));
  assert.equal(toastCalls.at(-1).detail, t('teleport.targetQuietDetail'));

  // 3. Caller is blocked AFTER toast renders -> shows unavailable rejection toast
  others.get('peer-sol').quietMode = false;
  others.get('peer-sol').status = 'active';
  blockedPeers.add('peer-sol');
  firstCall.opts.actions[0].onAction();
  assert.equal(teleportCalls.length, 1, 'must not teleport when caller was blocked');
  assert.equal(toastCalls.at(-1).title, t('teleport.rejectedTitle'));
  assert.equal(toastCalls.at(-1).detail, t('teleport.targetUnavailableDetail'));
  blockedPeers.delete('peer-sol');

  // 4. Caller disconnects AFTER toast renders -> shows departed rejection toast
  others.delete('peer-sol');
  firstCall.opts.actions[0].onAction();
  assert.equal(teleportCalls.length, 1, 'must not teleport when caller disconnected');
  assert.equal(toastCalls.at(-1).title, t('teleport.rejectedTitle'));
  assert.equal(toastCalls.at(-1).detail, t('teleport.playerUnavailableDetail'));

  // 4b. Verify Korean localized rejection toasts for stale ring clicks
  try {
    setLocale('ko');
    others.set('peer-sol', { id: 'peer-sol', name: 'Sol', status: 'busy', quietMode: false });
    firstCall.opts.actions[0].onAction();
    assert.equal(toastCalls.at(-1).title, t('teleport.rejectedTitle'));
    assert.equal(toastCalls.at(-1).detail, t('teleport.targetBusyDetail'));

    others.get('peer-sol').quietMode = true;
    firstCall.opts.actions[0].onAction();
    assert.equal(toastCalls.at(-1).detail, t('teleport.targetQuietDetail'));

    others.delete('peer-sol');
    firstCall.opts.actions[0].onAction();
    assert.equal(toastCalls.at(-1).detail, t('teleport.playerUnavailableDetail'));
  } finally {
    setLocale('en');
  }

  // 5. Caller already disconnected at render time (e.g. background replay) -> omits Jump to, Locate is primary
  showRingToast({ fromId: 'peer-sol', fromName: 'Sol', rawArea: 'Lantern Street' });
  const offlineCall = toastCalls.at(-1);
  assert.equal(offlineCall.opts.actions.length, 1);
  assert.equal(offlineCall.opts.actions[0].label, t('ring.locate'));
  assert.equal(offlineCall.opts.actions[0].secondary, false);

  // 6. Caller already in Quiet mode at render time -> omits Jump to, Locate is primary
  others.set('peer-quiet', { id: 'peer-quiet', name: 'Elena', quietMode: true });
  showRingToast({ fromId: 'peer-quiet', fromName: 'Elena', rawArea: 'Plaza' });
  const quietCall = toastCalls.at(-1);
  assert.equal(quietCall.opts.actions.length, 1);
  assert.equal(quietCall.opts.actions[0].label, t('ring.locate'));
  assert.equal(quietCall.opts.actions[0].secondary, false);

  // 7. Empty fromId -> non-interactive status toast (actions: null)
  showRingToast({ fromId: '', fromName: 'Mystery', rawArea: '' });
  assert.equal(toastCalls.at(-1).opts.actions, null);
});
