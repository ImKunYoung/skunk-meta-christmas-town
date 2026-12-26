import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { Scene } from 'three';
import { createCharacter, createCharacterSystem, SIT_BODY_DROP } from '../src/character.js';
import { setLocale, t } from '../src/i18n.js';
import { MESSAGES_EN_HUD } from '../src/i18n-en-hud.js';
import { MESSAGES_KO_HUD } from '../src/i18n-ko-hud.js';
import { computeVisitorCardPosition, createVisitorCardElement } from '../src/visitor-card.js';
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
  const highY = VISITOR_PICK_HEIGHT - SIT_BODY_DROP + 0.25;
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
  assert.match(
    hudSessionSrc,
    /overlayManager\.register\('visitor-action-card',\s*\{[\s\S]*?triggerSelector:\s*'button\.avatar-name\[data-visitor-id\]'[\s\S]*?pausesWorldRender:\s*false[\s\S]*?syncGroundRing\(\{\s*hover:\s*null\s*\}\)/,
    'expected visitor-action-card overlay registration with nameplate triggerSelector, pausesWorldRender: false, and hover ring clearing',
  );
  assert.match(
    hudSessionSrc,
    /visitorCardOverlay\.element\s*=\s*visitorCard\.item;/,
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

test('hud-shell.css upgrades .visitor-card-close to var(--touch-min) on coarse pointers while keeping desktop fine-pointer sizing', () => {
  const hudShellCss = readFileSync(new URL('../src/hud-shell.css', import.meta.url), 'utf8');
  const coarseBlocks = [
    ...hudShellCss.matchAll(/@media\s*\(pointer:\s*coarse\)\s*\{([\s\S]*?)\n\}/g),
  ]
    .map((m) => m[1])
    .join('\n');
  const coarseCloseRule = coarseBlocks.match(/\.visitor-card-close\s*\{([^}]+)\}/);
  assert.ok(coarseCloseRule, 'expected .visitor-card-close rule inside @media (pointer: coarse)');
  assert.match(coarseCloseRule[1], /min-width:\s*var\(--touch-min\)\s*;/);
  assert.match(coarseCloseRule[1], /min-height:\s*var\(--touch-min\)\s*;/);

  const baseCss = hudShellCss.replace(/@media\s+[^{]+\{[\s\S]*?\n\}/g, '');
  const baseCloseRule = baseCss.match(/(?:^|\n)\.visitor-card-close\s*\{([^}]+)\}/);
  assert.ok(baseCloseRule, 'expected base .visitor-card-close rule');
  assert.doesNotMatch(
    baseCloseRule[1],
    /--touch-min/,
    'expected desktop fine-pointer .visitor-card-close to stay at 24x24px via .target-min',
  );
});
