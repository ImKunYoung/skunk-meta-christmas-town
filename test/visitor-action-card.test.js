import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { Scene } from 'three';
import { createCharacter, createCharacterSystem, SIT_BODY_DROP } from '../src/character.js';
import { validateProfileLinkRows } from '../src/hud-room-switcher.js';
import { setLocale, t } from '../src/i18n.js';
import { MESSAGES_EN_HUD } from '../src/i18n-en-hud.js';
import { MESSAGES_KO_HUD } from '../src/i18n-ko-hud.js';
import {
  bindVisitorControlHandlers,
  computeVisitorCardPosition,
  createVisitorActionRows,
  createVisitorBadges,
  createVisitorCardElement,
  createVisitorVolumeRow,
  updateVisitorCardProfile,
} from '../src/visitor-card.js';
import {
  pickVisitorFromRay,
  VISITOR_PICK_HALF_WIDTH,
  VISITOR_PICK_HEIGHT,
} from '../src/visitor-pick.js';

const HANGUL = /[가-힣]/;

function makeMockElement(tagName) {
  const attrs = new Map();
  const children = [];
  const styleProps = new Map();
  const listeners = new Map();
  const el = {
    tagName: String(tagName).toUpperCase(),
    type: '',
    className: '',
    id: '',
    textContent: '',
    title: '',
    hidden: false,
    disabled: false,
    tabIndex: 0,
    value: '',
    min: '',
    max: '',
    step: '',
    dataset: {},
    children,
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
      return attrs.has(k) ? attrs.get(k) : null;
    },
    hasAttribute(k) {
      return attrs.has(k);
    },
    removeAttribute(k) {
      attrs.delete(k);
    },
    append(...nodes) {
      children.push(...nodes);
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    dispatchEvent(event) {
      for (const fn of listeners.get(event.type) ?? []) fn(event);
    },
    click() {
      el.dispatchEvent({ type: 'click', target: el });
    },
    querySelector() {
      return null;
    },
    remove() {},
  };
  return el;
}

function withMockDocument(fn) {
  const prevDoc = globalThis.document;
  globalThis.document = {
    createElement: (tag) => makeMockElement(tag),
  };
  try {
    return fn();
  } finally {
    if (prevDoc === undefined) delete globalThis.document;
    else globalThis.document = prevDoc;
  }
}

test('pickVisitorFromRay hits standing remote actor and misses empty ground beside it', () => {
  const actors = new Map([
    [
      'alice',
      {
        id: 'alice',
        x: 0,
        y: 0,
        z: -5,
        sitBlend: 0,
        sitting: false,
        packedIndex: 0,
      },
    ],
  ]);

  const hit = pickVisitorFromRay({
    origin: { x: 0, y: 1.2, z: 0 },
    direction: { x: 0, y: 0, z: -1 },
    actors,
    clipCameraSegment: () => 1,
  });
  assert.ok(hit, 'expected ray toward actor center to hit');
  assert.equal(hit.id, 'alice');
  assert.ok(Math.abs(hit.distance - (5 - VISITOR_PICK_HALF_WIDTH)) < 1e-4);

  // Aim beside the actor onto empty ground (beyond VISITOR_PICK_HALF_WIDTH)
  const miss = pickVisitorFromRay({
    origin: { x: 0, y: 1.2, z: 0 },
    direction: { x: 1.0, y: -0.2, z: -5 },
    actors,
    clipCameraSegment: () => 1,
  });
  assert.equal(miss, null, 'expected ray beside actor to miss and fall through to ground');
});

test('pickVisitorFromRay lowers vertical bounds by SIT_BODY_DROP when sitting', () => {
  const standingActor = {
    id: 'bob',
    x: 0,
    y: 0,
    z: -4,
    sitBlend: 0,
    sitting: false,
    packedIndex: 0,
  };
  const sittingActor = {
    ...standingActor,
    sitBlend: 1,
    sitting: true,
  };

  // Ray passing through upper standing head height (above seated height)
  const highY = VISITOR_PICK_HEIGHT - SIT_BODY_DROP * 0.5;
  const standingHit = pickVisitorFromRay({
    origin: { x: 0, y: highY, z: 0 },
    direction: { x: 0, y: 0, z: -1 },
    actors: [standingActor],
    clipCameraSegment: () => 1,
  });
  assert.equal(
    standingHit?.id,
    'bob',
    'expected ray at standing head height to hit standing actor',
  );

  const sittingMiss = pickVisitorFromRay({
    origin: { x: 0, y: highY, z: 0 },
    direction: { x: 0, y: 0, z: -1 },
    actors: [sittingActor],
    clipCameraSegment: () => 1,
  });
  assert.equal(sittingMiss, null, 'expected ray above seated height to miss sitting actor');

  // Ray passing through seated torso height hits sitting actor
  const seatedHit = pickVisitorFromRay({
    origin: { x: 0, y: 0.9, z: 0 },
    direction: { x: 0, y: 0, z: -1 },
    actors: [sittingActor],
    clipCameraSegment: () => 1,
  });
  assert.equal(seatedHit?.id, 'bob', 'expected ray at seated torso height to hit sitting actor');
});

test('pickVisitorFromRay skips culled actors, picks nearest actor, and rejects occluded hits', () => {
  const actors = [
    { id: 'culled', x: 0, y: 0, z: -2, sitBlend: 0, packedIndex: -1 },
    { id: 'far', x: 0, y: 0, z: -8, sitBlend: 0, packedIndex: 0 },
    { id: 'near', x: 0, y: 0, z: -5, sitBlend: 0, packedIndex: 1 },
  ];

  const nearest = pickVisitorFromRay({
    origin: { x: 0, y: 1.0, z: 0 },
    direction: { x: 0, y: 0, z: -1 },
    actors,
    clipCameraSegment: () => 1,
  });
  assert.equal(nearest?.id, 'near');

  // Terrain/wall blocks line of sight (< 0.96)
  const occluded = pickVisitorFromRay({
    origin: { x: 0, y: 1.0, z: 0 },
    direction: { x: 0, y: 0, z: -1 },
    actors,
    clipCameraSegment: () => 0.5,
  });
  assert.equal(occluded, null, 'expected terrain-occluded visitor hit to be rejected');
});

test('computeVisitorCardPosition clamps within viewport for both point and nameplate rect anchors', () => {
  // Near right edge: flips left and stays within margins
  const rightEdge = computeVisitorCardPosition({
    anchorX: 1240,
    anchorY: 300,
    cardWidth: 300,
    cardHeight: 220,
    viewportWidth: 1280,
    viewportHeight: 720,
    margin: 12,
    offset: 12,
  });
  assert.ok(rightEdge.left >= 12);
  assert.ok(rightEdge.left + 300 <= 1280 - 12);
  assert.ok(rightEdge.top >= 12);
  assert.ok(rightEdge.top + 220 <= 720 - 12);

  // Near bottom-left corner with nameplate rect anchor
  const bottomLeft = computeVisitorCardPosition({
    anchorRect: { left: 8, right: 90, top: 670, bottom: 696 },
    cardWidth: 300,
    cardHeight: 240,
    viewportWidth: 360,
    viewportHeight: 700,
    margin: 12,
    offset: 12,
  });
  assert.ok(bottomLeft.left >= 12);
  assert.ok(bottomLeft.left + 300 <= 360 - 12);
  assert.ok(bottomLeft.top >= 12);
  assert.ok(bottomLeft.top + 240 <= 700 - 12);
});

test('remote nameplates render as interactive dialog buttons while local nameplates stay non-interactive spans', () => {
  setLocale('en');
  withMockDocument(() => {
    const scene = new Scene();
    const names = {
      nodes: [],
      append(...els) {
        this.nodes.push(...els);
      },
    };

    const sys = createCharacterSystem(scene, names, { initialCapacity: 2 });
    const actor = sys.add({
      id: 'remote-1',
      name: 'Hector',
      color: '#ffaa44',
      x: 1,
      north: 2,
      floor: 0,
      angle: 0,
    });
    assert.equal(actor.label.tagName, 'BUTTON');
    assert.equal(actor.label.type, 'button');
    assert.equal(actor.label.getAttribute('aria-hidden'), null);
    assert.equal(actor.label.getAttribute('aria-haspopup'), 'dialog');
    assert.equal(actor.label.getAttribute('aria-expanded'), 'false');
    assert.equal(actor.label.dataset.interactive, 'true');
    assert.equal(actor.label.getAttribute('aria-label'), 'Open actions for Hector');

    sys.showBubble('remote-1', 'Hola');
    assert.equal(actor.bubble.tagName, 'DIV');
    assert.equal(actor.bubble.className, 'avatar-bubble');
    assert.equal(actor.bubble.getAttribute('aria-hidden'), 'true');

    sys.setNameplateExpanded('remote-1');
    assert.equal(actor.label.getAttribute('aria-expanded'), 'true');
    sys.setNameplateExpanded(null);
    assert.equal(actor.label.getAttribute('aria-expanded'), 'false');

    setLocale('ko');
    sys.refreshLocale();
    assert.equal(actor.label.getAttribute('aria-label'), 'Hector 방문자 작업 열기');

    const localChar = createCharacter(scene, names, {
      id: 'local-1',
      name: 'Miguel',
      color: '#44aaff',
      x: 0,
      north: 0,
      floor: 0,
      angle: 0,
    });
    const localLabel = names.nodes[names.nodes.length - 1];
    assert.equal(localLabel.tagName, 'SPAN');
    assert.equal(localLabel.getAttribute('aria-hidden'), 'true');
    assert.equal(localLabel.getAttribute('aria-haspopup'), null);
    assert.equal(localLabel.dataset.interactive, undefined);

    localChar.showBubble('Hola');
    const localBubble = names.nodes[names.nodes.length - 1];
    assert.equal(localBubble.tagName, 'DIV');
    assert.equal(localBubble.className, 'avatar-bubble');
    assert.equal(localBubble.getAttribute('aria-hidden'), 'true');

    localChar.dispose();
    sys.dispose();
  });
  setLocale('en');
});

test('createVisitorCardElement renders dialog with all eight roster controls and close button', () => {
  setLocale('en');
  withMockDocument(() => {
    const card = createVisitorCardElement(document, {
      t,
      createVoiceIcon: (id, cls) => {
        const el = makeMockElement('svg');
        el.className = cls;
        el.dataset.icon = id;
        return el;
      },
      createVoiceIconGroup: () => [makeMockElement('svg')],
    });
    assert.equal(card.item.id, 'visitor-action-card');
    assert.equal(card.item.getAttribute('role'), 'dialog');
    assert.equal(card.item.getAttribute('aria-modal'), 'false');
    assert.equal(card.item.hidden, true);
    for (const key of [
      'locateBtn',
      'followBtn',
      'jumpBtn',
      'messageBtn',
      'ringBtn',
      'muteButton',
      'blockButton',
      'volumeSlider',
      'volumeReset',
      'closeBtn',
    ]) {
      assert.ok(card[key], `expected visitor card to expose ${key}`);
    }
  });
});

test('visitorCard localization keys exist in EN and KO HUD catalogs without leakage', () => {
  const keys = [
    'visitorCard.dialogAria',
    'visitorCard.closeAria',
    'visitorCard.openNameplateAria',
    'visitorCard.openedAnnounce',
    'visitorCard.closedAnnounce',
  ];
  for (const key of keys) {
    assert.ok(MESSAGES_EN_HUD[key], `Missing EN key ${key}`);
    assert.ok(MESSAGES_KO_HUD[key], `Missing KO key ${key}`);
    assert.ok(!HANGUL.test(MESSAGES_EN_HUD[key]), `Hangul leaked in EN key ${key}`);
    assert.ok(HANGUL.test(MESSAGES_KO_HUD[key]), `Expected Hangul in KO key ${key}`);
  }
});

test('hud-session registers visitor-action-card in overlayManager without manual Escape or pointerdown dismissal', () => {
  const hudSessionSrc = readFileSync(new URL('../src/hud-session.js', import.meta.url), 'utf8');
  const visitorCardSrc = readFileSync(new URL('../src/visitor-card.js', import.meta.url), 'utf8');
  assert.match(
    hudSessionSrc,
    /overlayManager\.register\('visitor-action-card',\s*\{[\s\S]*?triggerSelector:\s*'button\.avatar-name\[data-visitor-id\]'[\s\S]*?pausesWorldRender:\s*false/,
    'expected visitor-action-card overlay registration with nameplate triggerSelector and pausesWorldRender: false',
  );
  assert.match(
    visitorCardSrc,
    /syncGroundRing\(\{\s*hover:\s*null\s*\}\)/,
    'expected visitor card showLoaded to clear hover ring',
  );
  assert.match(
    visitorCardSrc,
    /overlay\.element\s*=\s*visitorCard\.item;/,
    'expected visitorCardOverlay.element to bind to visitorCard.item',
  );
  assert.match(
    hudSessionSrc,
    /function openVisitorCard\([\s\S]*?return overlayManager\.open\('visitor-action-card',/,
    'expected openVisitorCard to route through overlayManager.open',
  );
  assert.match(
    hudSessionSrc,
    /function closeVisitorCard\([\s\S]*?return overlayManager\.close\('visitor-action-card',/,
    'expected closeVisitorCard to route through overlayManager.close',
  );
  assert.doesNotMatch(
    hudSessionSrc,
    /if\s*\(event\.key\s*===\s*'Escape'\s*&&\s*isVisitorCardOpen\(\)\)/,
    'expected manual visitor card Escape branch to be removed so overlayManager.handleEscape owns Escape priority',
  );
  assert.doesNotMatch(
    hudSessionSrc,
    /closedVisitorCardIdOnPointerDown/,
    'expected manual visitor card outside-pointer dismissal state to be removed',
  );
});

test('visitor-card.css upgrades .visitor-card-close to var(--touch-min) on coarse pointers while keeping desktop fine-pointer sizing', () => {
  const visitorCardCss = readFileSync(new URL('../src/visitor-card.css', import.meta.url), 'utf8');
  const coarseBlocks = [
    ...visitorCardCss.matchAll(/@media\s*\(pointer:\s*coarse\)\s*\{([\s\S]*?)\n\}/g),
  ]
    .map((m) => m[1])
    .join('\n');
  const coarseCloseRule = coarseBlocks.match(/\.visitor-card-close\s*\{([^}]+)\}/);
  assert.ok(coarseCloseRule, 'expected .visitor-card-close rule inside @media (pointer: coarse)');
  assert.match(coarseCloseRule[1], /min-width:\s*var\(--touch-min\)\s*;/);
  assert.match(coarseCloseRule[1], /min-height:\s*var\(--touch-min\)\s*;/);

  const baseCss = visitorCardCss.replace(/@media\s+[^{]+\{[\s\S]*?\n\}/g, '');
  const baseCloseRule = baseCss.match(/(?:^|\n)\.visitor-card-close\s*\{([^}]+)\}/);
  assert.ok(baseCloseRule, 'expected base .visitor-card-close rule');
  assert.doesNotMatch(
    baseCloseRule[1],
    /--touch-min/,
    'expected desktop fine-pointer .visitor-card-close to stay at 24x24px via .target-min',
  );
});

test('shared visitor control builders support surface CSS classes, range/hand options, and per-player ARIA labels', () => {
  setLocale('en');
  withMockDocument(() => {
    const createVoiceIcon = (id, cls) => {
      const el = makeMockElement('svg');
      el.className = cls;
      el.dataset.icon = id;
      return el;
    };
    const createVoiceIconGroup = () => [makeMockElement('svg')];

    const selfBadges = createVisitorBadges(document, {
      t,
      createVoiceIcon,
      createVoiceIconGroup,
      includeRange: false,
      handRaised: true,
    });
    assert.equal(selfBadges.rangeBadge, null);
    assert.equal(selfBadges.handBadge.hidden, false);
    assert.equal(selfBadges.quietBadge.hidden, true);
    assert.equal(selfBadges.voiceBadge.className, 'roster-voice');

    const peerBadges = createVisitorBadges(document, {
      t,
      createVoiceIcon,
      createVoiceIconGroup,
    });
    assert.ok(peerBadges.rangeBadge);
    assert.equal(peerBadges.rangeBadge.className, 'roster-range-badge');
    assert.equal(peerBadges.handBadge.hidden, true);

    const rowActions = createVisitorActionRows(document, {
      t,
      createVoiceIcon,
      playerName: 'Marisol',
    });
    assert.equal(rowActions.actions.className, 'roster-actions');
    assert.equal(rowActions.safetyActionsRow.className, 'roster-actions-safety');
    assert.equal(
      rowActions.locateBtn.getAttribute('aria-label'),
      t('hud.locateAria', { name: 'Marisol' }),
    );
    assert.equal(
      rowActions.followBtn.getAttribute('aria-label'),
      t('follow.actionAria', { name: 'Marisol' }),
    );
    assert.equal(
      rowActions.jumpBtn.getAttribute('aria-label'),
      t('teleport.jumpToAria', { name: 'Marisol' }),
    );
    assert.equal(
      rowActions.messageBtn.getAttribute('aria-label'),
      t('roster.messageAria', { name: 'Marisol' }),
    );
    assert.equal(
      rowActions.ringBtn.getAttribute('aria-label'),
      t('roster.ringAria', { name: 'Marisol' }),
    );

    const cardActions = createVisitorActionRows(document, {
      t,
      createVoiceIcon,
      actionsClassName: 'visitor-card-actions',
      safetyClassName: 'visitor-card-safety',
    });
    assert.equal(cardActions.actions.className, 'roster-actions visitor-card-actions');
    assert.equal(
      cardActions.safetyActionsRow.className,
      'roster-actions-safety visitor-card-safety',
    );
    assert.equal(cardActions.locateBtn.getAttribute('aria-label'), null);
    assert.equal(cardActions.ringBtn.getAttribute('aria-label'), null);

    const rowVolume = createVisitorVolumeRow(document, {
      t,
      createVoiceIcon,
      playerName: 'Marisol',
    });
    assert.equal(rowVolume.volumeRow.className, 'roster-volume');
    assert.equal(
      rowVolume.volumeSlider.getAttribute('aria-label'),
      t('roster.volumeAria', { name: 'Marisol' }),
    );
    assert.equal(
      rowVolume.volumeReset.getAttribute('aria-label'),
      t('roster.volumeResetAria', { name: 'Marisol' }),
    );
    assert.equal(rowVolume.volumeSlider.getAttribute('aria-valuetext'), '100%');
    assert.equal(rowVolume.volumeValue.textContent, '100%');

    const cardVolume = createVisitorVolumeRow(document, {
      t,
      createVoiceIcon,
      volumeClassName: 'visitor-card-volume',
    });
    assert.equal(cardVolume.volumeRow.className, 'roster-volume visitor-card-volume');
    assert.equal(cardVolume.volumeSlider.getAttribute('aria-label'), null);
    assert.equal(cardVolume.volumeReset.getAttribute('aria-label'), null);
  });
});

test('createVisitorCardElement exposes exact 30-property shape and hud-session reuses shared builders and handler binder', () => {
  setLocale('en');
  withMockDocument(() => {
    const card = createVisitorCardElement(document, {
      t,
      createVoiceIcon: (id, cls) => {
        const el = makeMockElement('svg');
        el.className = cls;
        el.dataset.icon = id;
        return el;
      },
      createVoiceIconGroup: () => [makeMockElement('svg')],
    });
    const expectedSharedKeys = [
      'item',
      'dot',
      'nameEl',
      'hostBadge',
      'coHostBadge',
      'presenceBadge',
      'customStatusEl',
      'areaEl',
      'voiceBadge',
      'rangeBadge',
      'handBadge',
      'handBadgeText',
      'quietBadge',
      'quietBadgeText',
      'blockedBadge',
      'socialActionsRow',
      'quietNote',
      'safetyActionsRow',
      'muteButton',
      'muteLabel',
      'blockButton',
      'hostActionsRow',
      'hostMuteButton',
      'hostSpotlightButton',
      'hostLowerHandButton',
      'hostCoHostButton',
      'hostTransferButton',
      'hostKickButton',
      'hostBanButton',
      'locateBtn',
      'followBtn',
      'inviteFollowBtn',
      'jumpBtn',
      'messageBtn',
      'ringBtn',
      'ringLabel',
      'volumeRow',
      'volumeSlider',
      'volumeValue',
      'volumeReset',
    ];
    assert.deepEqual(Object.keys(card), [
      ...expectedSharedKeys,
      'closeBtn',
      'roleEl',
      'profileSection',
      'bioEl',
      'linksEl',
    ]);

    const rosterUiSrc = readFileSync(new URL('../src/hud-roster-ui.js', import.meta.url), 'utf8');
    const visitorRowMatch = rosterUiSrc.match(
      /function visitorRow\(player, own\)\s*\{[\s\S]*?\n {2}\}/,
    );
    assert.ok(visitorRowMatch, 'expected visitorRow(player, own) in src/hud-roster-ui.js');
    const visitorRowBody = visitorRowMatch[0];
    assert.match(visitorRowBody, /createVisitorBadges\(/);
    assert.match(visitorRowBody, /createVisitorActionRows\(/);
    assert.match(visitorRowBody, /createVisitorVolumeRow\(/);
    assert.match(visitorRowBody, /bindVisitorControlHandlers\(row,/);

    const rowLiteralMatch = visitorRowBody.match(/const row = \{([\s\S]*?)\};/);
    assert.ok(rowLiteralMatch, 'expected row object literal in visitorRow');
    const rowKeys = rowLiteralMatch[1]
      .split(',')
      .map((entry) => entry.trim())
      .filter(Boolean);
    assert.deepEqual(rowKeys, expectedSharedKeys);
  });
});

test('bindVisitorControlHandlers preserves availability checks, volume clamping, auto-unmute, and surface close hooks', () => {
  setLocale('en');
  withMockDocument(() => {
    const createVoiceIcon = (id, cls) => {
      const el = makeMockElement('svg');
      el.className = cls;
      el.dataset.icon = id;
      return el;
    };
    const controls = createVisitorCardElement(document, {
      t,
      createVoiceIcon,
      createVoiceIconGroup: () => [makeMockElement('svg')],
    });

    const eventsLog = [];
    const peer = { id: 'peer-1', name: 'Marisol', quietMode: false };
    const others = new Map([[peer.id, peer]]);
    const blockedPeers = new Set();
    let activePeerId = peer.id;
    let following = false;
    let muted = false;
    const voice = {
      togglePeerMuted(id) {
        muted = !muted;
        eventsLog.push(['togglePeerMuted', id, muted]);
      },
      isPeerMuted() {
        return muted;
      },
      setPeerMuted(id, next) {
        muted = next;
        eventsLog.push(['setPeerMuted', id, next]);
      },
      setPeerVolume(id, gain) {
        eventsLog.push(['setPeerVolume', id, gain]);
      },
    };

    bindVisitorControlHandlers(controls, {
      getPeerId: () => activePeerId,
      others,
      blockedPeers,
      getVoice: () => voice,
      isFollowing: () => following,
      locateVisitor: (id) => eventsLog.push(['locate', id]),
      toggleFollowVisitor: (id) => {
        following = !following;
        eventsLog.push(['follow', id, following]);
      },
      requestTeleport: (payload) => eventsLog.push(['teleport', payload]),
      startDirectMessage: (id) => eventsLog.push(['message', id]),
      requestRing: (id) => eventsLog.push(['ring', id]),
      syncVisitorMute: (id) => eventsLog.push(['syncVisitorMute', id]),
      setPeerBlocked: (id, next) => {
        if (next) blockedPeers.add(id);
        else blockedPeers.delete(id);
        eventsLog.push(['block', id, next]);
      },
      syncVisitorVolume: (id) => eventsLog.push(['syncVisitorVolume', id]),
      onBeforeJump: (id) => eventsLog.push(['onBeforeJump', id]),
      onAfterMessage: (id) => eventsLog.push(['onAfterMessage', id]),
    });

    // Basic actions and surface hook ordering
    controls.locateBtn.click();
    controls.followBtn.click();
    controls.jumpBtn.click();
    controls.messageBtn.click();
    controls.ringBtn.click();
    controls.muteButton.click();
    assert.deepEqual(eventsLog, [
      ['locate', 'peer-1'],
      ['follow', 'peer-1', true],
      ['onBeforeJump', 'peer-1'],
      ['teleport', { targetType: 'player', playerId: 'peer-1' }],
      ['message', 'peer-1'],
      ['onAfterMessage', 'peer-1'],
      ['ring', 'peer-1'],
      ['togglePeerMuted', 'peer-1', true],
      ['syncVisitorMute', 'peer-1'],
    ]);

    // Volume slider clamping: 0% while muted stays muted and syncs volume UI
    eventsLog.length = 0;
    controls.volumeSlider.value = '-25';
    controls.volumeSlider.dispatchEvent({ type: 'input' });
    assert.deepEqual(eventsLog, [
      ['setPeerVolume', 'peer-1', 0],
      ['syncVisitorVolume', 'peer-1'],
    ]);
    assert.equal(muted, true);

    // Positive volume > 200 clamps to 200% (2.0) and auto-unmutes
    eventsLog.length = 0;
    controls.volumeSlider.value = '260';
    controls.volumeSlider.dispatchEvent({ type: 'input' });
    assert.deepEqual(eventsLog, [
      ['setPeerVolume', 'peer-1', 2],
      ['setPeerMuted', 'peer-1', false],
      ['syncVisitorMute', 'peer-1'],
    ]);
    assert.equal(muted, false);

    // Volume reset while unmuted sets gain=1 and calls syncVisitorVolume
    eventsLog.length = 0;
    controls.volumeReset.click();
    assert.deepEqual(eventsLog, [
      ['setPeerVolume', 'peer-1', 1],
      ['syncVisitorVolume', 'peer-1'],
    ]);

    // Volume reset while muted sets gain=1 and auto-unmutes
    muted = true;
    eventsLog.length = 0;
    controls.volumeReset.click();
    assert.deepEqual(eventsLog, [
      ['setPeerVolume', 'peer-1', 1],
      ['setPeerMuted', 'peer-1', false],
      ['syncVisitorMute', 'peer-1'],
    ]);

    // Quiet mode blocks jump and starting a new follow, but still allows stopping an active follow
    peer.quietMode = true;
    eventsLog.length = 0;
    controls.jumpBtn.click();
    assert.deepEqual(eventsLog, []);
    // Currently following=true, so clicking follow stops following
    controls.followBtn.click();
    assert.deepEqual(eventsLog, [['follow', 'peer-1', false]]);
    // Now following=false, so clicking follow while quiet is ignored
    eventsLog.length = 0;
    controls.followBtn.click();
    assert.deepEqual(eventsLog, []);

    // Block toggles blockedPeers
    peer.quietMode = false;
    eventsLog.length = 0;
    controls.blockButton.click();
    assert.deepEqual(eventsLog, [['block', 'peer-1', true]]);
    assert.equal(blockedPeers.has('peer-1'), true);

    // Null peer ID is a safe no-op across all controls
    activePeerId = null;
    eventsLog.length = 0;
    controls.locateBtn.click();
    controls.followBtn.click();
    controls.jumpBtn.click();
    controls.messageBtn.click();
    controls.ringBtn.click();
    controls.muteButton.click();
    controls.blockButton.click();
    controls.volumeSlider.value = '150';
    controls.volumeSlider.dispatchEvent({ type: 'input' });
    controls.volumeReset.click();
    assert.deepEqual(eventsLog, []);
  });
});

test('updateVisitorCardProfile renders role, bio, and safe HTTPS links, hides empty fields, and hides bio/links for blocked peers', () => {
  setLocale('en');
  withMockDocument(() => {
    const createVoiceIcon = (id, cls) => {
      const el = makeMockElement('svg');
      el.className = cls;
      el.dataset.icon = id;
      return el;
    };
    const card = createVisitorCardElement(document, {
      t,
      createVoiceIcon,
      createVoiceIconGroup: () => [makeMockElement('svg')],
    });

    // Empty profile keeps role, bio, links, and profile section hidden for compact layout
    const initialChanged = updateVisitorCardProfile(
      card,
      { id: 'peer-1', name: 'Maya', profile: { role: '', bio: '', links: [] } },
      { blocked: false, t, doc: document, createVoiceIcon },
    );
    assert.equal(initialChanged, false);
    assert.equal(card.roleEl.hidden, true);
    assert.equal(card.bioEl.hidden, true);
    assert.equal(card.linksEl.hidden, true);
    assert.equal(card.profileSection.hidden, true);

    // Populated profile renders role & bio via textContent and only sanitized HTTPS links with target/rel
    const populatedChanged = updateVisitorCardProfile(
      card,
      {
        id: 'peer-1',
        name: 'Maya',
        profile: {
          role: '<b>Product Designer</b>',
          bio: '<script>alert(1)</script> Building 3D galleries',
          links: [
            { label: 'Evil', url: 'javascript:alert(1)' },
            { label: 'Portfolio', url: 'https://maya.design' },
            { label: 'GitHub', url: 'https://github.com/maya' },
          ],
        },
      },
      { blocked: false, t, doc: document, createVoiceIcon },
    );
    assert.equal(populatedChanged, true);
    assert.equal(card.roleEl.hidden, false);
    assert.equal(card.roleEl.textContent, '<b>Product Designer</b>');
    assert.equal(card.bioEl.hidden, false);
    assert.equal(card.bioEl.textContent, '<script>alert(1)</script> Building 3D galleries');
    assert.equal(card.linksEl.hidden, false);
    assert.equal(card.profileSection.hidden, false);
    assert.equal(card.linksEl.children.length, 2);
    const [firstLink, secondLink] = card.linksEl.children;
    assert.equal(firstLink.tagName, 'A');
    assert.equal(firstLink.getAttribute('href'), 'https://maya.design/');
    assert.equal(firstLink.getAttribute('target'), '_blank');
    assert.equal(firstLink.getAttribute('rel'), 'noopener noreferrer');
    assert.equal(firstLink.getAttribute('title'), 'https://maya.design/');
    assert.equal(
      firstLink.getAttribute('aria-label'),
      'Portfolio, maya.design (opens in a new tab)',
    );
    assert.equal(firstLink.children[0].textContent, 'Portfolio');
    assert.equal(firstLink.children[1].className, 'visitor-card-link-host');
    assert.equal(firstLink.children[1].textContent, '· maya.design');
    assert.equal(secondLink.getAttribute('href'), 'https://github.com/maya');
    assert.equal(secondLink.getAttribute('title'), 'https://github.com/maya');
    assert.equal(secondLink.getAttribute('aria-label'), 'GitHub, github.com (opens in a new tab)');
    assert.equal(secondLink.children[1].textContent, '· github.com');

    // Re-syncing identical profile returns false (no redundant layout/position work)
    const unchanged = updateVisitorCardProfile(
      card,
      {
        id: 'peer-1',
        name: 'Maya',
        profile: {
          role: '<b>Product Designer</b>',
          bio: '<script>alert(1)</script> Building 3D galleries',
          links: [
            { label: 'Portfolio', url: 'https://maya.design' },
            { label: 'GitHub', url: 'https://github.com/maya' },
          ],
        },
      },
      { blocked: false, t, doc: document, createVoiceIcon },
    );
    assert.equal(unchanged, false);

    // Blocked peers hide bio and links cleanly
    const blockedChanged = updateVisitorCardProfile(
      card,
      {
        id: 'peer-1',
        name: 'Maya',
        profile: {
          role: 'Product Designer',
          bio: 'Building 3D galleries',
          links: [{ label: 'Portfolio', url: 'https://maya.design' }],
        },
      },
      { blocked: true, t, doc: document, createVoiceIcon },
    );
    assert.equal(blockedChanged, true);
    assert.equal(card.roleEl.hidden, true);
    assert.equal(card.roleEl.textContent, '');
    assert.equal(card.bioEl.hidden, true);
    assert.equal(card.bioEl.textContent, '');
    assert.equal(card.linksEl.hidden, true);
    assert.equal(card.linksEl.children.length, 0);
    assert.equal(card.profileSection.hidden, true);

    // Profile i18n keys exist in both EN and KO HUD catalogs
    for (const key of [
      'visitorCard.linksAria',
      'visitorCard.linkOpensNewTabAria',
      'visitorCard.linkWithHostOpensNewTabAria',
      'profile.sectionTitle',
      'profile.roleLabel',
      'profile.bioLabel',
      'profile.linksLabel',
      'profile.saveButton',
      'profile.invalidLinkUrl',
      'profile.missingLinkUrl',
      'profile.duplicateLinkUrl',
      'profile.statusSaved',
      'profile.statusPendingSync',
      'profile.statusSynced',
      'profile.savedAnnounce',
    ]) {
      assert.ok(MESSAGES_EN_HUD[key], `Missing EN key: ${key}`);
      assert.ok(MESSAGES_KO_HUD[key], `Missing KO key: ${key}`);
      assert.match(MESSAGES_KO_HUD[key], HANGUL, `Expected Korean copy for ${key}`);
    }
  });
});

test('updateVisitorCardProfile includes hostname in EN and KO link aria-label and preserves or rescues focus on link updates and blocking', () => {
  const createFocusDoc = () => {
    const doc = {
      body: null,
      activeElement: null,
      contains(node) {
        let cur = node;
        while (cur) {
          if (cur === doc.body) return true;
          cur = cur.parentElement ?? null;
        }
        return false;
      },
      createElement(tag) {
        const el = makeMockElement(tag);
        el.ownerDocument = doc;
        el.parentElement = null;
        Object.defineProperty(el, 'isConnected', {
          get() {
            return doc.contains(el);
          },
        });
        el.contains = (target) => {
          let cur = target;
          while (cur) {
            if (cur === el) return true;
            cur = cur.parentElement ?? null;
          }
          return false;
        };
        el.append = (...nodes) => {
          for (const node of nodes) {
            if (node && typeof node === 'object') node.parentElement = el;
            el.children.push(node);
          }
        };
        el.replaceChildren = (...nodes) => {
          for (const child of el.children) {
            if (child && typeof child === 'object') child.parentElement = null;
          }
          el.children.length = 0;
          el.append(...nodes);
          if (doc.activeElement && !doc.contains(doc.activeElement)) {
            doc.activeElement = doc.body;
          }
        };
        el.focus = () => {
          doc.activeElement = el;
        };
        return el;
      },
    };
    doc.body = doc.createElement('body');
    doc.activeElement = doc.body;
    return doc;
  };

  const doc = createFocusDoc();
  const createVoiceIcon = (id, cls) => {
    const el = doc.createElement('svg');
    el.className = cls;
    el.dataset.icon = id;
    return el;
  };
  const card = createVisitorCardElement(doc, {
    t,
    createVoiceIcon,
    createVoiceIconGroup: () => [doc.createElement('svg')],
  });
  card.item.hidden = false;
  doc.body.append(card.item);

  // Korean locale includes both label and host in aria-label
  setLocale('ko');
  try {
    updateVisitorCardProfile(
      card,
      {
        id: 'peer-1',
        name: 'Maya',
        profile: {
          role: 'Designer',
          bio: '3D worlds',
          links: [
            { label: '포트폴리오', url: 'https://www.maya.design/work' },
            { label: 'GitHub', url: 'https://github.com/maya' },
          ],
        },
      },
      { blocked: false, t, doc, createVoiceIcon },
    );
    assert.equal(
      card.linksEl.children[0].getAttribute('aria-label'),
      '포트폴리오, maya.design (새 탭에서 열림)',
    );
    assert.equal(
      card.linksEl.children[1].getAttribute('aria-label'),
      'GitHub, github.com (새 탭에서 열림)',
    );

    // Focusing second link and reordering preserves focus on the matching rebuilt anchor by href
    const secondBefore = card.linksEl.children[1];
    secondBefore.focus();
    assert.equal(doc.activeElement, secondBefore);

    updateVisitorCardProfile(
      card,
      {
        id: 'peer-1',
        name: 'Maya',
        profile: {
          role: 'Designer',
          bio: '3D worlds',
          links: [
            { label: 'Code', url: 'https://github.com/maya' },
            { label: '포트폴리오', url: 'https://www.maya.design/work' },
          ],
        },
      },
      { blocked: false, t, doc, createVoiceIcon },
    );
    assert.notEqual(doc.activeElement, doc.body);
    assert.equal(doc.activeElement, card.linksEl.children[0]);
    assert.equal(doc.activeElement.getAttribute('href'), 'https://github.com/maya');

    // Removing the focused second link clamps focus to the surviving sibling link
    card.linksEl.children[1].focus();
    updateVisitorCardProfile(
      card,
      {
        id: 'peer-1',
        name: 'Maya',
        profile: {
          role: 'Designer',
          bio: '3D worlds',
          links: [{ label: 'Code', url: 'https://github.com/maya' }],
        },
      },
      { blocked: false, t, doc, createVoiceIcon },
    );
    assert.equal(doc.activeElement, card.linksEl.children[0]);
    assert.equal(doc.activeElement.getAttribute('href'), 'https://github.com/maya');

    // Clearing all links rescues focus before replaceChildren() to a surviving card control
    card.linksEl.children[0].focus();
    updateVisitorCardProfile(
      card,
      {
        id: 'peer-1',
        name: 'Maya',
        profile: { role: 'Designer', bio: '3D worlds', links: [] },
      },
      { blocked: false, t, doc, createVoiceIcon },
    );
    assert.equal(card.linksEl.hidden, true);
    assert.equal(doc.activeElement, card.locateBtn);

    // Blocking a peer while a link is focused (with social/mute controls hidden) rescues focus to blockButton
    setLocale('en');
    updateVisitorCardProfile(
      card,
      {
        id: 'peer-1',
        name: 'Maya',
        profile: {
          role: 'Designer',
          bio: '3D worlds',
          links: [{ label: 'Portfolio', url: 'https://maya.design' }],
        },
      },
      { blocked: false, t, doc, createVoiceIcon },
    );
    assert.equal(
      card.linksEl.children[0].getAttribute('aria-label'),
      'Portfolio, maya.design (opens in a new tab)',
    );
    card.linksEl.children[0].focus();
    card.socialActionsRow.hidden = true;
    card.muteButton.hidden = true;
    updateVisitorCardProfile(
      card,
      {
        id: 'peer-1',
        name: 'Maya',
        profile: {
          role: 'Designer',
          bio: '3D worlds',
          links: [{ label: 'Portfolio', url: 'https://maya.design' }],
        },
      },
      { blocked: true, t, doc, createVoiceIcon },
    );
    assert.equal(card.linksEl.hidden, true);
    assert.equal(card.profileSection.hidden, true);
    assert.equal(doc.activeElement, card.blockButton);

    // Falls back to focusWorld when no card controls are focusable
    card.socialActionsRow.hidden = false;
    card.muteButton.hidden = false;
    updateVisitorCardProfile(
      card,
      {
        id: 'peer-1',
        name: 'Maya',
        profile: {
          role: '',
          bio: '',
          links: [{ label: 'Portfolio', url: 'https://maya.design' }],
        },
      },
      { blocked: false, t, doc, createVoiceIcon },
    );
    card.linksEl.children[0].focus();
    card.socialActionsRow.hidden = true;
    card.muteButton.hidden = true;
    card.blockButton.hidden = true;
    card.closeBtn.hidden = true;
    card.item.focus = null;
    let worldFocused = 0;
    updateVisitorCardProfile(
      card,
      {
        id: 'peer-1',
        name: 'Maya',
        profile: { role: '', bio: '', links: [] },
      },
      {
        blocked: false,
        t,
        doc,
        createVoiceIcon,
        focusWorld: () => {
          worldFocused += 1;
        },
      },
    );
    assert.equal(worldFocused, 1);
  } finally {
    setLocale('en');
  }
});

test('visitor-card.css gives .visitor-card-link var(--touch-min) height on coarse pointers', () => {
  const visitorCardCss = readFileSync(new URL('../src/visitor-card.css', import.meta.url), 'utf8');
  const coarseBlock = visitorCardCss.match(/@media\s*\(pointer:\s*coarse\)\s*\{([\s\S]*?)\n\}/);
  assert.ok(coarseBlock, 'expected @media (pointer: coarse) block in src/visitor-card.css');
  const coarseLinkRule = coarseBlock[1].match(/\.visitor-card-link\s*\{([^}]+)\}/);
  assert.ok(coarseLinkRule, 'expected .visitor-card-link rule inside @media (pointer: coarse)');
  assert.match(coarseLinkRule[1], /min-height:\s*var\(--touch-min\)/);
});

test('validateProfileLinkRows catches missing URLs for labels, invalid URLs, and duplicate normalized URLs', () => {
  assert.deepEqual(
    validateProfileLinkRows([
      { label: '', url: '' },
      { label: '   ', url: '   ' },
    ]),
    { ok: true, links: [] },
  );

  assert.deepEqual(
    validateProfileLinkRows([
      { label: 'Portfolio', url: 'https://marisol.dev' },
      { label: 'GitHub', url: '' },
    ]),
    { ok: false, errorKey: 'profile.missingLinkUrl', rowIndex: 1 },
  );

  assert.deepEqual(validateProfileLinkRows([{ label: 'Blog', url: 'http://insecure.example' }]), {
    ok: false,
    errorKey: 'profile.invalidLinkUrl',
    rowIndex: 0,
  });

  assert.deepEqual(
    validateProfileLinkRows([
      { label: 'Portfolio', url: 'https://marisol.dev' },
      { label: 'Mirror', url: 'https://marisol.dev/' },
    ]),
    { ok: false, errorKey: 'profile.duplicateLinkUrl', rowIndex: 1 },
  );

  assert.deepEqual(
    validateProfileLinkRows([
      { label: 'Portfolio', url: 'https://marisol.dev' },
      { label: 'GitHub', url: 'https://github.com/marisol' },
    ]),
    {
      ok: true,
      links: [
        { label: 'Portfolio', url: 'https://marisol.dev/' },
        { label: 'GitHub', url: 'https://github.com/marisol' },
      ],
    },
  );
});
