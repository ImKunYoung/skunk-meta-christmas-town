import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import { createMotionController, executeTickStep } from '../src/motion.js';

const styleCss = fs.readFileSync(new URL('../src/style.css', import.meta.url), 'utf8');
const mainSrc = fs.readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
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

test('District Map modal removes all four stacked backdrop-filter blur passes and preserves dark surface contrast', () => {
  const selectors = [
    { name: '.map-modal-backdrop', minAlpha: 0.8 },
    { name: '.map-modal-shell', minAlpha: 0.94 },
    { name: '.map-zoom-controls', minAlpha: 0.92 },
    { name: '.map-detail-card', minAlpha: 0.94 },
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
});

test('world exposes stepTransit and resetRenderInfo, and main gates ticks on districtMap.isOpen without altering renderPaused', () => {
  assert.match(
    worldSrc,
    /stepTransit\s*\(\s*simTime\s*,\s*simDt\s*,\s*ambientTime\s*=\s*simTime\s*\)\s*\{\s*transitSystem\?\.update\(simTime,\s*simDt,\s*stationChimeCb,\s*ambientTime\);\s*\}/,
    'src/world.js must expose stepTransit(simTime, simDt, ambientTime)',
  );
  assert.match(
    worldSrc,
    /resetRenderInfo\s*\(\s*\)\s*\{\s*renderer\.info\.reset\(\);\s*\}/,
    'src/world.js must expose resetRenderInfo()',
  );
  assert.match(
    mainSrc,
    /mapOpen:\s*Boolean\(districtMap\?\.isOpen\(\)\)/,
    'src/main.js tick() must gate 3D rendering on districtMap?.isOpen()',
  );
  assert.match(
    mainSrc,
    /function pauseRenderLoop\(\)\s*\{\s*renderPaused = true;/,
    'renderPaused must remain dedicated to WebGL context loss',
  );
});

function createTickHarness({ riding = null, mapOpen = false } = {}) {
  const calls = [];
  const motion = createMotionController({ matchMedia: null });
  const self = { x: 10, north: 20, floor: 0.9 };
  const npcs = [{ id: 'npc-1' }];
  const world = {
    yaw: 1.25,
    npcs: { getAgents: () => npcs },
    stepTransit(simTime, simDt, ambientTime) {
      calls.push(['stepTransit', simTime, simDt, ambientTime]);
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

  let state = { riding, mapOpen };
  function step(dt, time, checkDue = true) {
    executeTickStep({
      dt,
      time,
      motion,
      self,
      riding: state.riding,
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
  assert.equal(names.includes('frame'), false, 'world.frame must be skipped while map is open');
  assert.equal(names.includes('applyContinuousLook'), false);
  assert.equal(names.includes('walk'), false);
  assert.equal(names.includes('checkInteractions'), false);
});

test('executeTickStep keeps walk() active while District Map is open and player is riding transit', () => {
  const harness = createTickHarness({
    mapOpen: true,
    riding: { kind: 'trolley', vehicle: 0, stopRequested: false },
  });
  harness.step(0.02, 2000);

  const names = harness.calls.map(([name]) => name);
  assert.deepEqual(names, ['stepTransit', 'resetRenderInfo', 'walk', 'flushVisitorMoves', 'audio']);
  assert.equal(names.includes('frame'), false);
  assert.equal(names.includes('applyContinuousLook'), false);
  assert.equal(names.includes('checkInteractions'), false);
});

test('executeTickStep resumes world.frame immediately when District Map closes', () => {
  const harness = createTickHarness({ mapOpen: true, riding: null });
  harness.step(0.016, 1000);
  assert.equal(
    harness.calls.some(([name]) => name === 'frame'),
    false,
  );

  harness.calls.length = 0;
  harness.setState({ mapOpen: false });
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
