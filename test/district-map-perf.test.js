import assert from 'node:assert/strict';
import fs from 'node:fs';
import { performance } from 'node:perf_hooks';
import { test } from 'node:test';
import { loadDistrict } from '../shared/navigation.js';
import '../src/i18n.js';
import { createDistrictMap } from '../src/district-map.js';
import { createHudOverlayManager } from '../src/hud-controls.js';
import { buildMapGeometry } from '../src/map-geometry.js';
import { createMotionController, executeTickStep } from '../src/motion.js';

const districtData = JSON.parse(
  fs.readFileSync(new URL('../shared/district.json', import.meta.url), 'utf8'),
);
loadDistrict(districtData);

const styleCss = [
  '../src/style.css',
  '../src/hud-modal-chrome.css',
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
  const bodies = [];
  for (const [, rawSelectors, body] of css.matchAll(/([^{}@]+)\{([^{}]+)\}/g)) {
    const cleaned = rawSelectors.replace(/\/\*[\s\S]*?\*\//g, '').trim();
    const unwrapped = cleaned.replace(/:where\(([^)]+)\)/g, '$1');
    const selectors = unwrapped.split(',').map((part) => part.trim());
    if (selectors.includes(selector)) {
      bodies.push(body);
    }
  }
  assert.ok(bodies.length > 0, `expected CSS rule for ${selector}`);
  return bodies.join('\n');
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

test('District Map modal visitor pin hot path avoids redundant districtOf/localization and executes exact O(moved) attribute writes for 24 visitors', () => {
  const mapSrc = fs.readFileSync(new URL('../src/district-map.js', import.meta.url), 'utf8');
  const pinVisibleFn = mapSrc.match(/function visitorPinVisible\([\s\S]*?\n {2}\}/)?.[0] ?? '';
  assert.ok(
    pinVisibleFn.includes('if (!searchQuery) return true;'),
    'visitorPinVisible must short-circuit when searchQuery is empty',
  );
  const ensurePinFn = mapSrc.match(/function ensureModalVisitorPin\([\s\S]*?\n {2}\}/)?.[0] ?? '';
  assert.ok(
    ensurePinFn.includes('lastLocaleRevision') && ensurePinFn.includes('lastFloor'),
    'ensureModalVisitorPin must dirty-gate localization on lastLocaleRevision and lastFloor',
  );
  const onFlushFn = mapSrc.match(/onFlushPlayer:\s*\([\s\S]*?\n {4}\},/)?.[0] ?? '';
  assert.equal(
    (onFlushFn.match(/\bdistrictOf\s*\(/g) ?? []).length,
    1,
    'pinCoalescer.onFlushPlayer must call districtOf at most once per moving visitor',
  );

  // Build a lightweight mock DOM to benchmark and count exact attribute writes for 23 moving peers
  const counters = {
    createElementNS: 0,
    setAttribute: 0,
    modalAriaWrites: 0,
    modalTransformWrites: 0,
    classListToggle: 0,
    replaceChildren: 0,
  };
  const byId = new Map();
  function makeClassList() {
    const set = new Set();
    return {
      add(...names) {
        for (const n of names) set.add(n);
      },
      remove(...names) {
        for (const n of names) set.delete(n);
      },
      toggle(name, force) {
        counters.classListToggle += 1;
        if (force === undefined) {
          if (set.has(name)) {
            set.delete(name);
            return false;
          }
          set.add(name);
          return true;
        }
        if (force) set.add(name);
        else set.delete(name);
        return Boolean(force);
      },
      contains(name) {
        return set.has(name);
      },
      get value() {
        return Array.from(set).join(' ');
      },
      set value(str) {
        set.clear();
        for (const part of String(str).split(/\s+/).filter(Boolean)) set.add(part);
      },
    };
  }
  function createEl(tag, ns = null) {
    const attrs = new Map();
    const children = [];
    const styleProps = new Map();
    const el = {
      tagName: tag.toUpperCase(),
      namespaceURI: ns,
      id: '',
      hidden: false,
      inert: false,
      value: '',
      checked: false,
      textContent: '',
      dataset: {},
      parentElement: null,
      children,
      get offsetHeight() {
        return el.hidden ? 0 : 120;
      },
      style: {
        width: '',
        setProperty(k, v) {
          styleProps.set(k, String(v));
        },
        removeProperty(k) {
          styleProps.delete(k);
        },
        getPropertyValue(k) {
          return styleProps.get(k) ?? '';
        },
      },
      classList: makeClassList(),
      get className() {
        return el.classList.value;
      },
      set className(v) {
        el.classList.value = v;
      },
      setAttribute(name, val) {
        counters.setAttribute += 1;
        if (el.classList.contains('visitor-pin')) {
          if (name === 'aria-label') counters.modalAriaWrites += 1;
          if (name === 'transform') counters.modalTransformWrites += 1;
        }
        const str = String(val);
        attrs.set(name, str);
        if (name === 'class') el.classList.value = str;
        if (name === 'id') {
          el.id = str;
          byId.set(str, el);
        }
      },
      getAttribute(name) {
        return attrs.has(name) ? attrs.get(name) : null;
      },
      hasAttribute(name) {
        return attrs.has(name);
      },
      removeAttribute(name) {
        attrs.delete(name);
      },
      append(...nodes) {
        for (const node of nodes) {
          if (node.parentElement) node.remove();
          node.parentElement = el;
          children.push(node);
        }
      },
      replaceChildren(...nodes) {
        counters.replaceChildren += 1;
        for (const c of children) c.parentElement = null;
        children.length = 0;
        if (nodes.length) el.append(...nodes);
      },
      remove() {
        if (!el.parentElement) return;
        const idx = el.parentElement.children.indexOf(el);
        if (idx >= 0) el.parentElement.children.splice(idx, 1);
        el.parentElement = null;
      },
      addEventListener() {},
      focus() {},
      contains(target) {
        return target === el || children.some((c) => c.contains(target));
      },
      closest() {
        return null;
      },
      querySelector(sel) {
        return sel === '.self-arrow'
          ? (children.find((c) => c.classList.contains('self-arrow')) ?? null)
          : null;
      },
      querySelectorAll() {
        return [];
      },
      getBoundingClientRect() {
        return { width: 400, height: 300 };
      },
    };
    return el;
  }
  const body = createEl('body');
  const doc = {
    body,
    documentElement: createEl('html'),
    activeElement: body,
    getElementById: (id) => byId.get(id) ?? null,
    createElement: (tag) => createEl(tag),
    createElementNS: (ns, tag) => {
      counters.createElementNS += 1;
      return createEl(tag, ns);
    },
    contains: (target) => body.contains(target),
    addEventListener() {},
  };
  const requiredIds = [
    ['district-map-modal', 'div', true],
    ['district-map-backdrop', 'div', false],
    ['district-map-close', 'button', false],
    ['district-map-stage', 'div', false],
    ['district-map-svg', 'svg', false],
    ['modal-map-regions', 'g', false],
    ['modal-map-transit', 'g', false],
    ['modal-map-landmarks', 'g', false],
    ['modal-map-visitors', 'g', false],
    ['modal-map-waypoint', 'g', false],
    ['modal-map-self', 'g', false],
    ['map-filter-bar', 'div', false],
    ['map-zoom-in', 'button', false],
    ['map-zoom-out', 'button', false],
    ['map-zoom-reset', 'button', false],
    ['map-detail-card', 'div', true],
    ['map-detail-title', 'h3', false],
    ['map-detail-meta', 'div', false],
    ['map-detail-extra', 'p', false],
    ['map-detail-warp', 'button', true],
    ['map-detail-waypoint', 'button', false],
    ['map-detail-close', 'button', false],
    ['map-tab-journal', 'button', false],
    ['map-tab-visitors', 'button', false],
    ['map-panel-journal', 'div', false],
    ['map-panel-visitors', 'div', true],
    ['journal-landmark-count', 'span', false],
    ['journal-landmark-bar', 'div', false],
    ['journal-event-count', 'span', false],
    ['journal-event-bar', 'div', false],
    ['journal-view-landmarks', 'button', false],
    ['journal-view-events', 'button', false],
    ['journal-district-filter', 'select', false],
    ['journal-undiscovered-only', 'input', false],
    ['journal-list', 'div', false],
    ['modal-visitors-list', 'div', false],
    ['map-visitors', 'g', false],
    ['map-waypoint', 'g', false],
    ['route-waypoint', 'span', true],
    ['map-toggle', 'button', false],
  ];
  for (const [id, tag, hidden] of requiredIds) {
    const el = createEl(tag);
    el.id = id;
    el.hidden = hidden;
    byId.set(id, el);
    body.append(el);
  }
  const arrow = createEl('polygon');
  arrow.classList.add('self-arrow');
  byId.get('modal-map-self').append(arrow);

  const prevDoc = globalThis.document;
  globalThis.document = doc;
  try {
    const self = {
      id: 'self',
      name: 'Self',
      color: '#ffcb47',
      x: 0,
      north: 74,
      floor: 0.9,
      angle: 0,
    };
    const others = new Map();
    for (let i = 1; i <= 23; i += 1) {
      others.set(`v${i}`, {
        id: `v${i}`,
        name: `Visitor ${i}`,
        color: '#aabbcc',
        x: -10 + (i % 5) * 2,
        north: 70 + Math.floor(i / 5) * 2,
        floor: 0.9,
        angle: 0,
      });
    }
    const map = createDistrictMap({
      geometry: buildMapGeometry(),
      getSelf: () => self,
      getOthers: () => others,
      discoveredSpots: new Set(),
      triggeredEvents: new Set(),
    });
    map.syncVisitors();
    map.open({ tab: 'visitors' });

    const ids = Array.from(others.keys());
    // Warmup
    for (let f = 0; f < 20; f += 1) {
      const delta = f % 2 === 0 ? 0.05 : -0.05;
      for (const id of ids) {
        const p = others.get(id);
        p.x += delta;
        p.north += delta;
        map.markVisitorDirty(id);
      }
      map.flushVisitorMoves();
    }

    counters.createElementNS = 0;
    counters.setAttribute = 0;
    counters.modalAriaWrites = 0;
    counters.modalTransformWrites = 0;
    counters.classListToggle = 0;
    counters.replaceChildren = 0;

    const frames = 200;
    const t0 = performance.now();
    for (let f = 0; f < frames; f += 1) {
      const delta = f % 2 === 0 ? 0.05 : -0.05;
      for (const id of ids) {
        const p = others.get(id);
        p.x += delta;
        p.north += delta;
        map.markVisitorDirty(id);
      }
      map.flushVisitorMoves();
    }
    const elapsedMs = performance.now() - t0;
    const msPerFrame = elapsedMs / frames;

    assert.equal(counters.createElementNS, 0, 'steady-state flush must create 0 SVG elements');
    assert.equal(
      counters.replaceChildren,
      0,
      'same-district moves must trigger 0 sidebar rebuilds',
    );
    assert.equal(
      counters.classListToggle,
      0,
      'unchanged pin states must trigger 0 classList.toggle',
    );
    assert.equal(
      counters.modalAriaWrites,
      0,
      'same-district moves must trigger 0 aria-label writes',
    );
    assert.equal(
      counters.modalTransformWrites,
      frames * ids.length,
      'each moving visitor modal pin must receive exactly 1 transform write per frame',
    );
    assert.equal(
      counters.setAttribute,
      frames * ids.length * 3,
      'each moving visitor must trigger exactly 3 setAttribute writes per frame (cx, cy, transform)',
    );
    assert.ok(
      msPerFrame < 5,
      `expected < 5 ms/frame for 23 moving peers, got ${msPerFrame.toFixed(3)} ms/frame`,
    );
  } finally {
    globalThis.document = prevDoc;
  }
});
