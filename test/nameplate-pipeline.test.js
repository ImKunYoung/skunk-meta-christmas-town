import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { PerspectiveCamera, Scene } from 'three';
import {
  computeAvatarPose,
  createCharacter,
  createCharacterSystem,
  NAMEPLATE_BASE_Y,
  SIT_BODY_DROP,
} from '../src/character.js';
import { setLocale } from '../src/i18n-core.js';
import {
  beginNameplateFrame,
  flushNameplateFrame,
  getNameplateInsets,
  positionBubble,
  positionNameplate,
  positionReaction,
  setNameplateInsets,
} from '../src/nameplate.js';
import { observeNameplateViewport } from '../src/nameplate-viewport.js';
import { createNpcSystem } from '../src/npcs.js';
import { withMockDom } from './helpers/mock-dom.js';

function parseTranslate(transform) {
  const match = /translate3d\((-?\d+)px,(-?\d+)px,0\)/.exec(transform);
  assert.ok(match, `expected translate3d transform, got: ${transform}`);
  return { x: Number(match[1]), y: Number(match[2]) };
}

test('style.css enforces overflow clipping, .npc-tag-text ellipsis, .avatar-custom-status flex shrink, and #names isolation', () => {
  const css = readFileSync(new URL('../src/style.css', import.meta.url), 'utf8');

  assert.match(css, /--safe-inset-top:\s*env\(safe-area-inset-top,\s*0px\)/);
  assert.match(css, /#names\s*\{[^}]*isolation:\s*isolate;/s);
  assert.match(css, /\.avatar-name,\s*\.npc-tag\s*\{[^}]*overflow:\s*hidden;/s);
  assert.match(css, /\.avatar-custom-status\s*\{[^}]*min-width:\s*0;[^}]*flex-shrink:\s*1;/s);
  assert.match(
    css,
    /\.npc-tag-text\s*\{[^}]*overflow:\s*hidden;[^}]*text-overflow:\s*ellipsis;[^}]*white-space:\s*nowrap;[^}]*min-width:\s*0;/s,
  );
});

test('NPC labels wrap text in .npc-tag-text when append is supported and keep mock-DOM refreshLocale fallback', () => {
  const prevDoc = globalThis.document;
  const created = [];
  const makeNode = (tag) => {
    const children = [];
    const attrs = new Map();
    const node = {
      tagName: String(tag).toUpperCase(),
      className: '',
      textContent: '',
      hidden: false,
      children,
      style: {
        props: new Map(),
        setProperty(k, v) {
          this.props.set(k, v);
        },
      },
      setAttribute(k, v) {
        attrs.set(k, String(v));
      },
      getAttribute(k) {
        return attrs.get(k) ?? null;
      },
      append(...nodes) {
        children.push(...nodes);
      },
      remove() {},
    };
    created.push(node);
    return node;
  };
  globalThis.document = { createElement: makeNode };
  try {
    setLocale('en');
    const scene = new Scene();
    const names = makeNode('div');
    const npcSys = createNpcSystem(scene, names);
    const agents = npcSys.getAgents();
    assert.ok(agents.length > 0);
    for (const a of agents) {
      assert.equal(a.label.className, 'npc-tag');
      assert.equal(a.label.children.length, 1);
      assert.equal(a.label.children[0].className, 'npc-tag-text');
      assert.equal(a.labelText, a.label.children[0]);
      assert.ok(a.labelText.textContent.length > 0);
    }

    const expectedText = agents[0].labelText.textContent;
    agents[0].labelText.textContent = 'stale-text';
    npcSys.refreshLocale();
    assert.equal(agents[0].labelText.textContent, expectedText);
    assert.equal(agents[0].label.children.length, 1);

    // Simulate missing inner span fallback
    agents[0].labelText = null;
    agents[0].label.textContent = 'stale-fallback';
    npcSys.refreshLocale();
    assert.equal(agents[0].label.textContent, expectedText);

    npcSys.dispose();
  } finally {
    setLocale('en');
    globalThis.document = prevDoc;
  }
});

test('NPC per-hat nameplateY clears tophat (>= 2.18m), sombrero (>= 2.06m), and defaults to >= 1.98m', () => {
  withMockDom(() => {
    const scene = new Scene();
    const npcSys = createNpcSystem(scene, { append() {} });
    const agents = npcSys.getAgents();

    const tophats = agents.filter((a) => a.def.hat === 'tophat');
    const sombreros = agents.filter((a) => a.def.hat === 'sombrero');
    const others = agents.filter((a) => a.def.hat !== 'tophat' && a.def.hat !== 'sombrero');

    assert.ok(tophats.length > 0, 'expected tophat NPCs');
    assert.ok(sombreros.length > 0, 'expected sombrero NPCs');
    assert.ok(others.length > 0, 'expected non-tall-hat NPCs');

    for (const a of tophats) {
      const drop = (a.sitDrop ?? 0) * (a.sitBlend ?? 0);
      assert.ok(
        a.nameplateY >= 2.18 - drop,
        `expected tophat ${a.id} nameplateY >= ${(2.18 - drop).toFixed(3)}m, got ${a.nameplateY}`,
      );
    }
    for (const a of sombreros) {
      const drop = (a.sitDrop ?? 0) * (a.sitBlend ?? 0);
      assert.ok(
        a.nameplateY >= 2.06 - drop,
        `expected sombrero ${a.id} nameplateY >= ${(2.06 - drop).toFixed(3)}m, got ${a.nameplateY}`,
      );
    }
    for (const a of others) {
      const drop = (a.sitDrop ?? 0) * (a.sitBlend ?? 0);
      assert.ok(
        a.nameplateY >= 1.98 - drop,
        `expected ${a.id} nameplateY >= ${(1.98 - drop).toFixed(3)}m, got ${a.nameplateY}`,
      );
    }

    npcSys.dispose();
  });
});

test('visitor emote bounce lifts cheer (> 2.10m) and heart nameplates without double-subtracting SIT_BODY_DROP', () => {
  const pose = { bodyY: 0, emoteBounce: 0, bodyTilt: 0, legX: [0, 0], armX: [0, 0], armZ: [0, 0] };

  // Standing cheer peak: sin(elapsed * 7.5) = 1 at elapsed = pi / 15 ≈ 0.2094s
  const cheerPeak = Math.PI / 15;
  computeAvatarPose(
    { activeEmote: 'cheer', stride: 0, pace: 0, sitBlend: 0 },
    { elapsed: cheerPeak, env: 1 },
    pose,
  );
  assert.ok(
    NAMEPLATE_BASE_Y + pose.emoteBounce > 2.1,
    `expected standing cheer labelY > 2.10m, got ${(NAMEPLATE_BASE_Y + pose.emoteBounce).toFixed(3)}m`,
  );

  // Standing heart peak: sin(elapsed * 5.5) = 1 at elapsed = pi / 11 ≈ 0.2856s
  const heartPeak = Math.PI / 11;
  computeAvatarPose(
    { activeEmote: 'heart', stride: 0, pace: 0, sitBlend: 0 },
    { elapsed: heartPeak, env: 1 },
    pose,
  );
  assert.ok(
    pose.emoteBounce > 0.075 && pose.emoteBounce <= 0.081,
    `expected heart emoteBounce ~0.08m, got ${pose.emoteBounce.toFixed(4)}m`,
  );

  // Seated cheer must attenuate bounce by 0.5 and NOT double-subtract SIT_BODY_DROP
  computeAvatarPose(
    { activeEmote: 'cheer', stride: 0, pace: 0, sitBlend: 1 },
    { elapsed: cheerPeak, env: 1 },
    pose,
  );
  const seatedLabelY = NAMEPLATE_BASE_Y - SIT_BODY_DROP + pose.emoteBounce;
  assert.ok(
    Math.abs(seatedLabelY - (NAMEPLATE_BASE_Y - SIT_BODY_DROP + 0.12)) < 1e-4,
    `expected seated cheer labelY = ${(NAMEPLATE_BASE_Y - SIT_BODY_DROP + 0.12).toFixed(3)}m, got ${seatedLabelY.toFixed(3)}m`,
  );

  // Verify live projection lifts screen Y (smaller pixel Y) during cheer in both CharacterSystem and createCharacter
  withMockDom({ offsetWidth: 120, offsetHeight: 24 }, (dom) => {
    const scene = new Scene();
    const charSys = createCharacterSystem(scene, dom.namesContainer);
    charSys.add({
      id: 'v1',
      name: 'CheerVisitor',
      color: '#ff8844',
      x: 0,
      north: 5,
      floor: 0,
      angle: 0,
    });
    const singleChar = createCharacter(scene, dom.namesContainer, {
      id: 'v2',
      name: 'SingleCheer',
      color: '#44aaff',
      x: 1,
      north: 5,
      floor: 0,
      angle: 0,
    });

    const camera = new PerspectiveCamera(65, 16 / 9, 0.1, 1400);
    camera.position.set(0, 1.64, 0);
    camera.lookAt(0, 1.64, -10);
    camera.updateMatrixWorld();
    camera.updateProjectionMatrix();

    const originalNow = performance.now.bind(performance);
    const t0 = originalNow();
    try {
      performance.now = () => t0;
      charSys.animate(camera, 1280, 720, 0.016);
      singleChar.animate(camera, 1280, 720, 0.016);
      const actor = charSys.getActors().get('v1');
      const singleLabel = dom.appended.find(
        (el) => el.className === 'avatar-name' && el !== actor.label,
      );
      const idleSysY = parseTranslate(actor.label.style.transform).y;
      const idleSingleY = parseTranslate(singleLabel.style.transform).y;

      charSys.triggerEmote('v1', 'cheer');
      singleChar.triggerEmote('cheer');
      performance.now = () => t0 + cheerPeak * 1000;
      charSys.animate(camera, 1280, 720, 0.016);
      singleChar.animate(camera, 1280, 720, 0.016);

      const cheerSysY = parseTranslate(actor.label.style.transform).y;
      const cheerSingleY = parseTranslate(singleLabel.style.transform).y;
      assert.ok(
        cheerSysY < idleSysY,
        `expected CharacterSystem cheer label Y (${cheerSysY}) above idle (${idleSysY})`,
      );
      assert.ok(
        cheerSingleY < idleSingleY,
        `expected createCharacter cheer label Y (${cheerSingleY}) above idle (${idleSingleY})`,
      );
    } finally {
      performance.now = originalNow;
      singleChar.dispose();
      charSys.dispose();
    }
  });
});

test('observeNameplateViewport caches HUD and safe-area insets on resize/ResizeObserver and clamps labels, bubbles, and reactions', () => {
  const resizeListeners = [];
  let roCallback = null;
  let observedCount = 0;
  let disconnected = false;
  let topBarBottom = 68;
  let safeTop = '12px';

  class FakeResizeObserver {
    constructor(cb) {
      roCallback = cb;
    }
    observe() {
      observedCount += 1;
    }
    disconnect() {
      disconnected = true;
    }
  }

  const fakeWin = {
    getComputedStyle() {
      return {
        getPropertyValue(prop) {
          if (prop === '--safe-inset-top') return safeTop;
          if (prop === '--safe-inset-right') return '10px';
          if (prop === '--safe-inset-bottom') return '16px';
          if (prop === '--safe-inset-left') return '14px';
          return '0px';
        },
      };
    },
    addEventListener(type, fn) {
      if (type === 'resize') resizeListeners.push(fn);
    },
    removeEventListener(_type, fn) {
      const idx = resizeListeners.indexOf(fn);
      if (idx >= 0) resizeListeners.splice(idx, 1);
    },
  };
  const fakeDoc = { documentElement: {} };
  const fakeTopBar = {
    getBoundingClientRect() {
      return { bottom: topBarBottom, height: topBarBottom > 0 ? 46 : 0 };
    },
  };

  const dispose = observeNameplateViewport({
    win: fakeWin,
    doc: fakeDoc,
    topBar: fakeTopBar,
    ResizeObserverCtor: FakeResizeObserver,
  });

  try {
    assert.deepEqual(getNameplateInsets(), { top: 68, right: 10, bottom: 16, left: 14 });
    assert.equal(observedCount, 1);

    // ResizeObserver updates insets when .top-bar height changes
    topBarBottom = 84;
    roCallback();
    assert.equal(getNameplateInsets().top, 84);

    // Window resize falls back to safe-area-inset-top when .top-bar is hidden (height 0)
    topBarBottom = 0;
    safeTop = '24px';
    resizeListeners[0]();
    assert.equal(getNameplateInsets().top, 24);

    // Restore visible top bar and verify clamping of label, bubble, and reaction near top-left edge
    topBarBottom = 72;
    roCallback();

    withMockDom({ offsetWidth: 140, offsetHeight: 24 }, () => {
      const label = document.createElement('span');
      const bubble = document.createElement('div');
      bubble.offsetHeight = 40;
      const reaction = document.createElement('div');

      const projected = { x: -0.99, y: 0.99, z: 0.5 };
      const frameW = 1280;
      const frameH = 720;
      beginNameplateFrame();
      try {
        positionNameplate(label, projected, frameW, frameH);
        positionBubble(bubble, projected, '1', frameW, frameH, { anchorLabel: label });
        positionReaction(reaction, projected, '1', frameW, frameH, {
          anchorLabel: label,
          bubble,
          bubbleGap: 8,
          floatOffset: 18,
        });
      } finally {
        flushNameplateFrame();
      }

      const topBound = 72 + 8; // topBarBottom + EDGE_MARGIN
      const leftBound = 14 + 8; // safeLeft + EDGE_MARGIN
      const labelPos = parseTranslate(label.style.transform);
      const bubblePos = parseTranslate(bubble.style.transform);
      const reactionPos = parseTranslate(reaction.style.transform);

      assert.ok(labelPos.y - 24 >= topBound, `label top ${labelPos.y - 24} < ${topBound}`);
      assert.ok(labelPos.x - 70 >= leftBound, `label left ${labelPos.x - 70} < ${leftBound}`);
      assert.ok(bubblePos.y - 40 >= topBound, `bubble top ${bubblePos.y - 40} < ${topBound}`);
      assert.ok(bubblePos.x - 120 >= leftBound, `bubble left ${bubblePos.x - 120} < ${leftBound}`);
      assert.ok(reactionPos.y - 36 >= topBound, `reaction top ${reactionPos.y - 36} < ${topBound}`);
      assert.ok(
        reactionPos.x - 24 >= leftBound,
        `reaction left ${reactionPos.x - 24} < ${leftBound}`,
      );
    });
  } finally {
    dispose();
    setNameplateInsets();
    assert.equal(disconnected, true);
    assert.equal(resizeListeners.length, 0);
  }
});

test('flushNameplateFrame assigns higher integer z-index to closer NDC targets and stacks reactions above bubbles above labels', () => {
  withMockDom({ offsetWidth: 120, offsetHeight: 24 }, () => {
    const nearLabel = document.createElement('span');
    const nearBubble = document.createElement('div');
    nearBubble.offsetHeight = 36;
    const nearReaction = document.createElement('div');
    const farLabel = document.createElement('span');

    const nearProj = { x: 0, y: 0, z: 0.92 };
    const farProj = { x: 0, y: 0, z: 0.985 };

    beginNameplateFrame();
    try {
      positionNameplate(nearLabel, nearProj, 1280, 720);
      positionBubble(nearBubble, nearProj, '1', 1280, 720, { anchorLabel: nearLabel });
      positionReaction(nearReaction, nearProj, '1', 1280, 720, {
        anchorLabel: nearLabel,
        bubble: nearBubble,
        bubbleGap: 8,
      });
      positionNameplate(farLabel, farProj, 1280, 720);
    } finally {
      flushNameplateFrame();
    }

    const nearLabelZ = Number(nearLabel.style.zIndex);
    const nearBubbleZ = Number(nearBubble.style.zIndex);
    const nearReactionZ = Number(nearReaction.style.zIndex);
    const farLabelZ = Number(farLabel.style.zIndex);

    assert.ok(Number.isInteger(nearLabelZ) && Number.isInteger(farLabelZ));
    assert.ok(
      nearLabelZ > farLabelZ,
      `expected closer label zIndex (${nearLabelZ}) > distant label zIndex (${farLabelZ})`,
    );
    assert.ok(nearBubbleZ > nearLabelZ, 'expected bubble zIndex above its own nameplate');
    assert.ok(nearReactionZ > nearBubbleZ, 'expected reaction zIndex above its own bubble');
  });
});
