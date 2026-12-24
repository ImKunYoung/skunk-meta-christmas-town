import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import { createHudOverlayManager } from '../src/hud-controls.js';
import { createMotionController, executeTickStep } from '../src/motion.js';

const styleCss = [
  '../src/style.css',
  '../src/district-map-modal.css',
  '../src/controls-help-modal.css',
  '../src/photo-mode.css',
]
  .map((rel) => fs.readFileSync(new URL(rel, import.meta.url), 'utf8'))
  .join('\n');
const indexHtml = ['../index.html', '../src/district-map-modal.js', '../src/controls-help-modal.js']
  .map((rel) => fs.readFileSync(new URL(rel, import.meta.url), 'utf8'))
  .join('\n');
const mainSrc = fs.readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
const hudSrc = fs.readFileSync(new URL('../src/hud-session.js', import.meta.url), 'utf8');
const worldSrc = fs.readFileSync(new URL('../src/world.js', import.meta.url), 'utf8');

function extractRuleBody(css, selector) {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = css.match(new RegExp(`${escaped}\\s*\\{([^}]+)\\}`));
  assert.ok(match, `expected CSS rule for ${selector}`);
  return match[1];
}

function parseHexAlpha(ruleBody, selector) {
  const match = ruleBody.match(/background:\s*#([0-9a-fA-F]{8})\b/);
  assert.ok(match, `expected 8-digit hex background color on ${selector}`);
  return Number.parseInt(match[1].slice(6, 8), 16) / 255;
}

function extractOverlayRegistration(src, id) {
  const escaped = id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = src.match(
    new RegExp(`overlayManager\\.register\\('${escaped}',\\s*\\{([\\s\\S]*?)\\n  \\}\\);`),
  );
  assert.ok(match, `expected overlayManager.register('${id}', ...) in src/hud-session.js`);
  return match[1];
}

test('Full-screen modals (District Map and Controls Help) remove all backdrop-filter blur passes and preserve dark surface contrast', () => {
  const selectors = [
    { name: '.map-modal-backdrop', minAlpha: 0.85 },
    { name: '.map-modal-shell', minAlpha: 0.98 },
    { name: '.map-zoom-controls', minAlpha: 0.92 },
    { name: '.map-detail-card', minAlpha: 0.94 },
    { name: '.help-modal-backdrop', minAlpha: 0.85 },
    { name: '.help-modal-shell', minAlpha: 0.98 },
  ];

  for (const { name, minAlpha } of selectors) {
    const body = extractRuleBody(styleCss, name);
    assert.doesNotMatch(
      body,
      /\bbackdrop-filter\s*:/i,
      `${name} must not declare backdrop-filter to avoid stacked compositor blurs`,
    );
    const alpha = parseHexAlpha(body, name);
    assert.ok(
      alpha >= minAlpha,
      `expected ${name} background opacity >= ${minAlpha}, got ${alpha.toFixed(2)}`,
    );
  }

  assert.doesNotMatch(
    styleCss,
    /\bbackdrop-filter\s*:/i,
    'src/style.css must not declare backdrop-filter on any modal or overlay',
  );
  assert.doesNotMatch(
    indexHtml,
    /\bbackdrop-filter\s*:/i,
    'index.html must not declare backdrop-filter on any modal or overlay',
  );
});

test('world exposes stepTransit and resetRenderInfo, and main gates ticks on overlayManager.hasRenderPausingOverlay without altering renderPaused', () => {
  assert.match(
    worldSrc,
    /stepTransit\s*\(\s*simTime\s*,\s*simDt\s*,\s*ambientTime\s*=\s*simTime\s*,\s*syncInstances\s*=\s*true\s*\)\s*\{\s*transitSystem\?\.update\(simTime,\s*simDt,\s*stationChimeCb,\s*ambientTime,\s*syncInstances\);\s*\}/,
    'src/world.js must expose stepTransit(simTime, simDt, ambientTime, syncInstances)',
  );
  assert.match(
    worldSrc,
    /resetRenderInfo\s*\(\s*\)\s*\{\s*renderer\.info\.reset\(\);\s*\}/,
    'src/world.js must expose resetRenderInfo()',
  );
  for (const modalId of ['district-map', 'controls-help']) {
    const configBody = extractOverlayRegistration(hudSrc, modalId);
    assert.match(
      configBody,
      /\bpausesWorldRender:\s*true\b/,
      `overlayManager.register('${modalId}') must set pausesWorldRender: true`,
    );
  }
  for (const popoverId of ['room-switcher', 'presence', 'audio-settings', 'nav-pad']) {
    const configBody = extractOverlayRegistration(hudSrc, popoverId);
    assert.doesNotMatch(
      configBody,
      /\bpausesWorldRender:\s*true\b/,
      `overlayManager.register('${popoverId}') must keep world rendering active`,
    );
  }
  assert.match(
    hudSrc,
    /modalOpen:\s*overlayManager\.hasRenderPausingOverlay\(\)/,
    'src/hud-session.js tickFrame() must gate 3D rendering on overlayManager.hasRenderPausingOverlay()',
  );
  assert.match(
    mainSrc,
    /function pauseRenderLoop\(\)\s*\{\s*renderPaused = true;/,
    'renderPaused must remain dedicated to WebGL context loss',
  );
});

function createTickHarness({ riding = null, modalOpen = false, mapOpen = false } = {}) {
  const calls = [];
  const motion = createMotionController({ matchMedia: null });
  const self = { x: 10, north: 20, floor: 0.9 };
  const npcs = [{ id: 'npc-1' }];
  const world = {
    yaw: 1.25,
    npcs: { getAgents: () => npcs },
    stepTransit(simTime, simDt, ambientTime, syncInstances) {
      calls.push(['stepTransit', simTime, simDt, ambientTime, syncInstances]);
    },
    resetRenderInfo() {
      calls.push(['resetRenderInfo']);
    },
    frame(ambientTime, ambientDt, dt, player, simTime, simDt) {
      calls.push(['frame', ambientTime, ambientDt, dt, player, simTime, simDt]);
    },
  };
  const districtMap = {
    flushVisitorMoves() {
      calls.push(['flushVisitorMoves']);
    },
  };
  const cocoAudio = {
    update(dt, listener, agents) {
      calls.push(['audio', dt, listener, agents]);
    },
  };

  let state = { riding, modalOpen, mapOpen };
  function step(dt, time, checkDue = true) {
    executeTickStep({
      dt,
      time,
      motion,
      self,
      riding: state.riding,
      modalOpen: state.modalOpen,
      mapOpen: state.mapOpen,
      world,
      districtMap,
      cocoAudio,
      applyContinuousLook: (d) => calls.push(['applyContinuousLook', d]),
      walk: (d, t) => calls.push(['walk', d, t]),
      shouldCheckInteractions: () => checkDue,
      checkInteractions: () => calls.push(['checkInteractions']),
    });
  }

  return {
    calls,
    setState(patch) {
      state = { ...state, ...patch };
    },
    step,
  };
}

test('executeTickStep skips world.frame, continuous look, walk, and interactions while District Map is open (not riding)', () => {
  const harness = createTickHarness({ mapOpen: true, riding: null });
  harness.step(0.016, 1000);

  const names = harness.calls.map(([name]) => name);
  assert.deepEqual(names, ['stepTransit', 'resetRenderInfo', 'flushVisitorMoves', 'audio']);
  assert.equal(
    harness.calls[0][4],
    false,
    'stepTransit must pass syncInstances=false while map is open',
  );
  assert.equal(names.includes('frame'), false, 'world.frame must be skipped while map is open');
  assert.equal(names.includes('applyContinuousLook'), false);
  assert.equal(names.includes('walk'), false);
  assert.equal(names.includes('checkInteractions'), false);
});

test('executeTickStep keeps walk() active while full-screen modal is open and player is riding transit', () => {
  const harness = createTickHarness({
    modalOpen: true,
    riding: { kind: 'trolley', vehicle: 0, stopRequested: false },
  });
  harness.step(0.02, 2000);

  const names = harness.calls.map(([name]) => name);
  assert.deepEqual(names, ['stepTransit', 'resetRenderInfo', 'walk', 'flushVisitorMoves', 'audio']);
  assert.equal(
    harness.calls[0][4],
    false,
    'stepTransit must pass syncInstances=false while modal is open',
  );
  assert.equal(names.includes('frame'), false);
  assert.equal(names.includes('applyContinuousLook'), false);
  assert.equal(names.includes('checkInteractions'), false);
});

test('executeTickStep resumes world.frame immediately when full-screen modal closes', () => {
  const harness = createTickHarness({ modalOpen: true, riding: null });
  harness.step(0.016, 1000);
  assert.equal(
    harness.calls.some(([name]) => name === 'frame'),
    false,
  );

  harness.calls.length = 0;
  harness.setState({ modalOpen: false });
  harness.step(0.016, 1200);

  const names = harness.calls.map(([name]) => name);
  assert.deepEqual(names, [
    'applyContinuousLook',
    'walk',
    'flushVisitorMoves',
    'checkInteractions',
    'frame',
    'audio',
  ]);
});

test('executeTickStep invokes world.frame on 0 of 60 ticks while any render-pausing overlay is open and 60 of 60 for non-pausing popovers', () => {
  let mapIsOpen = false;
  let helpIsOpen = false;
  let navPadIsOpen = false;
  const presenceDetails = { open: false };
  const audioDetails = { open: false };

  const overlayManager = createHudOverlayManager({ doc: null });
  overlayManager.register('presence', { element: presenceDetails, isDetails: true });
  overlayManager.register('audio-settings', { element: audioDetails, isDetails: true });
  overlayManager.register('nav-pad', {
    isOpen: () => navPadIsOpen,
    open: () => {
      navPadIsOpen = true;
    },
    close: () => {
      navPadIsOpen = false;
    },
  });
  overlayManager.register('district-map', {
    pausesWorldRender: true,
    isOpen: () => mapIsOpen,
    open: () => {
      mapIsOpen = true;
    },
    close: () => {
      mapIsOpen = false;
    },
  });
  overlayManager.register('controls-help', {
    pausesWorldRender: true,
    isOpen: () => helpIsOpen,
    open: () => {
      helpIsOpen = true;
    },
    close: () => {
      helpIsOpen = false;
    },
  });

  const harness = createTickHarness({ riding: null });
  const run60Ticks = () => {
    harness.calls.length = 0;
    for (let i = 0; i < 60; i += 1) {
      harness.setState({ modalOpen: overlayManager.hasRenderPausingOverlay() });
      harness.step(1 / 60, i * 16.67, true);
    }
    return {
      frames: harness.calls.filter(([name]) => name === 'frame').length,
      transitSteps: harness.calls.filter(([name]) => name === 'stepTransit').length,
      audioUpdates: harness.calls.filter(([name]) => name === 'audio').length,
    };
  };

  overlayManager.open('controls-help');
  assert.deepEqual(run60Ticks(), { frames: 0, transitSteps: 60, audioUpdates: 60 });

  overlayManager.open('district-map');
  assert.deepEqual(run60Ticks(), { frames: 0, transitSteps: 60, audioUpdates: 60 });

  overlayManager.open('nav-pad');
  assert.deepEqual(run60Ticks(), { frames: 60, transitSteps: 0, audioUpdates: 60 });

  overlayManager.open('presence');
  assert.deepEqual(run60Ticks(), { frames: 60, transitSteps: 0, audioUpdates: 60 });

  overlayManager.open('audio-settings');
  assert.deepEqual(run60Ticks(), { frames: 60, transitSteps: 0, audioUpdates: 60 });

  overlayManager.closeAll();
  assert.deepEqual(run60Ticks(), { frames: 60, transitSteps: 0, audioUpdates: 60 });

  overlayManager.destroy();
});

test('executeTickStep invokes wayfinding.syncFrame 0 of 60 ticks while modalOpen or mapOpen is true and resumes after closing', () => {
  const calls = [];
  const motion = createMotionController({ matchMedia: null });
  const self = { x: 10, north: 20, floor: 0.9 };
  const world = {
    yaw: 0,
    npcs: { getAgents: () => [] },
    stepTransit() {
      calls.push(['stepTransit']);
    },
    resetRenderInfo() {
      calls.push(['resetRenderInfo']);
    },
    frame(ambientTime) {
      calls.push(['frame', ambientTime]);
    },
  };
  const cocoAudio = { update() {} };
  const wayfinding = {
    syncFrame(ambientTime) {
      calls.push(['wayfinding.syncFrame', ambientTime]);
    },
  };

  const runTicks = (count, { modalOpen = false, mapOpen = false } = {}) => {
    calls.length = 0;
    for (let i = 0; i < count; i += 1) {
      executeTickStep({
        dt: 1 / 60,
        time: i * 16.67,
        motion,
        self,
        riding: null,
        modalOpen,
        mapOpen,
        world,
        districtMap: null,
        wayfinding,
        cocoAudio,
        applyContinuousLook: () => {},
        walk: () => {},
        shouldCheckInteractions: () => false,
        checkInteractions: () => {},
      });
    }
    return calls.filter(([name]) => name === 'wayfinding.syncFrame');
  };

  assert.equal(runTicks(60, { modalOpen: true }).length, 0);
  assert.equal(runTicks(60, { mapOpen: true }).length, 0);

  // First tick after closing resumes immediately and runs after world.frame with motion.ambientTime
  const resumed = runTicks(1, { modalOpen: false, mapOpen: false });
  assert.equal(resumed.length, 1);
  assert.equal(resumed[0][1], motion.ambientTime);
  const frameIndex = calls.findIndex(([name]) => name === 'frame');
  const syncIndex = calls.findIndex(([name]) => name === 'wayfinding.syncFrame');
  assert.ok(
    frameIndex >= 0 && syncIndex > frameIndex,
    'wayfinding.syncFrame must run after world.frame',
  );

  // While reduced motion is paused, wayfinding.syncFrame receives frozen ambientTime
  motion.setPaused(true);
  const frozenAt = motion.ambientTime;
  const pausedSyncs = runTicks(3, { modalOpen: false, mapOpen: false });
  assert.equal(pausedSyncs.length, 3);
  for (const [, ambientTime] of pausedSyncs) {
    assert.equal(ambientTime, frozenAt);
  }
});
