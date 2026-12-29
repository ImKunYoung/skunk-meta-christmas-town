import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isIndexed } from '../shared/navigation.js';
import { createDistrictMap } from '../src/district-map.js';
import { buildMapGeometry } from '../src/map-geometry.js';
import { formatProgress, worldCounts } from './helpers/world-manifest.js';

function createFakeElement(tag = 'div', id = '') {
  const attrs = new Map();
  const listeners = new Map();
  const classes = new Set();
  const styleProps = new Map();
  const capturedPointers = new Set();

  const el = {
    tagName: tag.toUpperCase(),
    id,
    hidden: false,
    inert: false,
    value: '',
    checked: false,
    textContent: '',
    dataset: {},
    children: [],
    parentElement: null,
    styleSetCalls: [],
    attrSetCalls: [],
    replaceChildrenCalls: 0,
    getBoundingClientRectCalls: 0,
    rect: { width: 500, height: 500 },
    classList: {
      add: (...names) => {
        for (const name of names) classes.add(name);
      },
      remove: (...names) => {
        for (const name of names) classes.delete(name);
      },
      toggle: (name, force) => {
        if (force === undefined) {
          if (classes.has(name)) {
            classes.delete(name);
            return false;
          }
          classes.add(name);
          return true;
        }
        if (force) classes.add(name);
        else classes.delete(name);
        return Boolean(force);
      },
      contains: (name) => classes.has(name),
    },
    style: {
      width: '',
      setProperty: (name, value) => {
        el.styleSetCalls.push([name, value]);
        styleProps.set(name, value);
      },
      getPropertyValue: (name) => styleProps.get(name) ?? '',
    },
    setAttribute: (name, value) => {
      el.attrSetCalls.push([name, String(value)]);
      attrs.set(name, String(value));
    },
    getAttribute: (name) => attrs.get(name) ?? null,
    removeAttribute: (name) => {
      attrs.delete(name);
    },
    hasAttribute: (name) => attrs.has(name),
    append: (...nodes) => {
      for (const node of nodes) {
        if (node && typeof node === 'object') node.parentElement = el;
        el.children.push(node);
      }
    },
    replaceChildren: (...nodes) => {
      el.replaceChildrenCalls += 1;
      el.children = [];
      el.append(...nodes);
    },
    addEventListener: (type, handler) => {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(handler);
    },
    dispatchEvent: (type, event = {}) => {
      for (const handler of listeners.get(type) ?? []) {
        handler(event);
      }
    },
    querySelector: (selector) => {
      if (selector === '.self-arrow') return el._selfArrow ?? null;
      return null;
    },
    querySelectorAll: () => [],
    closest: () => null,
    contains: (node) => node === el || el.children.includes(node),
    focus: () => {},
    getBoundingClientRect: () => {
      el.getBoundingClientRectCalls += 1;
      return el.rect;
    },
    setPointerCapture: (pointerId) => {
      capturedPointers.add(pointerId);
    },
    hasPointerCapture: (pointerId) => capturedPointers.has(pointerId),
    releasePointerCapture: (pointerId) => {
      capturedPointers.delete(pointerId);
    },
  };
  return el;
}

function setupFakeDom() {
  const byId = new Map();
  const ids = [
    'district-map-modal',
    'district-map-backdrop',
    'district-map-close',
    'district-map-stage',
    'district-map-svg',
    'modal-map-regions',
    'modal-map-transit',
    'modal-map-landmarks',
    'modal-map-visitors',
    'modal-map-waypoint',
    'modal-map-self',
    'map-filter-bar',
    'map-zoom-in',
    'map-zoom-out',
    'map-zoom-reset',
    'map-detail-card',
    'map-detail-title',
    'map-detail-meta',
    'map-detail-extra',
    'map-detail-warp',
    'map-detail-waypoint',
    'map-detail-close',
    'map-tab-journal',
    'map-tab-visitors',
    'map-panel-journal',
    'map-panel-visitors',
    'journal-landmark-count',
    'journal-landmark-bar',
    'journal-event-count',
    'journal-event-bar',
    'journal-view-landmarks',
    'journal-view-events',
    'journal-district-filter',
    'journal-undiscovered-only',
    'journal-list',
    'modal-visitors-list',
    'map-visitors',
    'map-waypoint',
    'route-waypoint',
    'map-toggle',
  ];
  for (const id of ids) {
    byId.set(id, createFakeElement('div', id));
  }
  byId.get('district-map-modal').hidden = true;
  byId.get('modal-map-self')._selfArrow = createFakeElement('path', 'self-arrow');

  const docListeners = new Map();
  const winListeners = new Map();
  const rafQueue = new Map();
  let nextRafId = 1;

  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;
  const prevRaf = globalThis.requestAnimationFrame;
  const prevCancelRaf = globalThis.cancelAnimationFrame;

  globalThis.document = {
    body: createFakeElement('body'),
    documentElement: createFakeElement('html'),
    activeElement: null,
    getElementById: (id) => byId.get(id) ?? null,
    createElement: (tag) => createFakeElement(tag),
    createElementNS: (_ns, tag) => createFakeElement(tag),
    contains: () => true,
    addEventListener: (type, handler) => {
      if (!docListeners.has(type)) docListeners.set(type, []);
      docListeners.get(type).push(handler);
    },
  };
  globalThis.window = {
    addEventListener: (type, handler) => {
      if (!winListeners.has(type)) winListeners.set(type, []);
      winListeners.get(type).push(handler);
    },
    dispatchResize: () => {
      for (const handler of winListeners.get('resize') ?? []) handler();
    },
  };
  globalThis.requestAnimationFrame = (cb) => {
    const id = nextRafId++;
    rafQueue.set(id, cb);
    return id;
  };
  globalThis.cancelAnimationFrame = (id) => {
    rafQueue.delete(id);
  };

  function flushRaf() {
    const callbacks = Array.from(rafQueue.values());
    rafQueue.clear();
    for (const cb of callbacks) cb();
    return callbacks.length;
  }

  function restore() {
    globalThis.document = prevDoc;
    globalThis.window = prevWin;
    globalThis.requestAnimationFrame = prevRaf;
    globalThis.cancelAnimationFrame = prevCancelRaf;
  }

  return { byId, flushRaf, restore };
}

test('arrival boot keeps spatial index unbuilt and defers modal paths/pins until first open(), and coalesces pan/wheel updates', () => {
  const { byId, flushRaf, restore } = setupFakeDom();
  try {
    // 1. Arrival boot: createDistrictMap without open() must not build the spatial index
    assert.equal(isIndexed(), false, 'arrival boot must not build the spatial index');

    let selfState = {
      id: 'self',
      name: 'Visitor',
      x: 0,
      north: 74,
      floor: 0.9,
      angle: 0,
      color: '#fff',
    };
    const others = new Map([
      ['p1', { id: 'p1', name: 'Elena', x: 4, north: 80, floor: 0.9, color: '#ff88aa' }],
    ]);
    const discoveredSpots = new Set();
    const triggeredEvents = new Set();
    const reachedWaypoints = [];

    const districtMap = createDistrictMap({
      getSelf: () => selfState,
      getOthers: () => others,
      discoveredSpots,
      triggeredEvents,
      onWaypointReached: (target) => reachedWaypoints.push(target),
    });

    assert.equal(isIndexed(), false, 'createDistrictMap must not trigger ensureSpatialIndex');
    assert.equal(
      byId.get('modal-map-regions').children.length,
      0,
      '#modal-map-regions must have 0 paths before open()',
    );
    assert.equal(
      byId.get('modal-map-transit').children.length,
      0,
      '#modal-map-transit must have 0 pins before open()',
    );
    assert.equal(
      byId.get('modal-map-landmarks').children.length,
      0,
      '#modal-map-landmarks must have 0 pins before open()',
    );

    // 2. Guarded syncs while hidden/uninitialized
    districtMap.syncSelf();
    districtMap.syncVisitors();
    districtMap.syncProgress();
    districtMap.refreshLocale();

    assert.equal(
      isIndexed(),
      false,
      'syncSelf, syncVisitors, syncProgress, and refreshLocale must not trigger ensureSpatialIndex while hidden',
    );
    assert.equal(
      byId.get('map-visitors').children.length,
      1,
      'corner minimap #map-visitors must still update while modal is hidden',
    );
    assert.equal(
      byId.get('modal-map-visitors').replaceChildrenCalls,
      0,
      'hidden modal must skip #modal-map-visitors DOM writes',
    );
    assert.equal(
      byId.get('modal-map-self').attrSetCalls.length,
      0,
      'hidden modal must skip #modal-map-self DOM writes',
    );
    assert.equal(
      byId.get('journal-list').replaceChildrenCalls,
      0,
      'hidden modal must skip #journal-list DOM writes',
    );

    // 3. First open() builds modal base paths and static pins once
    districtMap.open();

    assert.equal(
      isIndexed(),
      true,
      'first open() must initialize spatial index for district grouping',
    );
    assert.ok(
      byId.get('modal-map-regions').children.length > 0,
      'first open() must populate #modal-map-regions paths',
    );
    assert.equal(
      byId.get('modal-map-transit').children.length,
      worldCounts.transitPlatforms,
      `expected all ${worldCounts.transitPlatforms} transit platforms`,
    );
    assert.equal(
      byId.get('modal-map-landmarks').children.length,
      worldCounts.nonStationSpots,
      `expected all ${worldCounts.nonStationSpots} non-station landmark spots (${worldCounts.stationSpots} stations unified into transit hub pins)`,
    );
    assert.equal(
      byId.get('journal-landmark-count').textContent,
      formatProgress(0, worldCounts.spots),
      `expected all ${worldCounts.spots} landmarks in journal count`,
    );
    assert.equal(
      byId.get('journal-event-count').textContent,
      formatProgress(0, worldCounts.events),
      `expected all ${worldCounts.events} events`,
    );

    // Second open() must NOT rebuild base paths or static pins
    const regionsBuildsAfterFirstOpen = byId.get('modal-map-regions').replaceChildrenCalls;
    const landmarksBuildsAfterFirstOpen = byId.get('modal-map-landmarks').replaceChildrenCalls;
    const transitBuildsAfterFirstOpen = byId.get('modal-map-transit').replaceChildrenCalls;

    districtMap.close({ restoreFocus: false });
    districtMap.open();

    assert.equal(
      byId.get('modal-map-regions').replaceChildrenCalls,
      regionsBuildsAfterFirstOpen,
      'subsequent open() must not rebuild modal base map paths',
    );
    assert.equal(
      byId.get('modal-map-landmarks').replaceChildrenCalls,
      landmarksBuildsAfterFirstOpen,
      'subsequent open() must not rebuild static landmark pins',
    );
    assert.equal(
      byId.get('modal-map-transit').replaceChildrenCalls,
      transitBuildsAfterFirstOpen,
      'subsequent open() must not rebuild static transit pins',
    );

    // 4. Waypoint arrival check still runs while modal is hidden
    byId.get('modal-map-landmarks').children[0].dispatchEvent('click', {
      stopPropagation() {},
    });
    byId.get('map-detail-waypoint').dispatchEvent('click');
    const wp = districtMap.getWaypoint();
    assert.ok(wp, 'expected active waypoint');
    districtMap.close({ restoreFocus: false });

    const selfAttrWritesBeforeHiddenSync = byId.get('modal-map-self').attrSetCalls.length;
    selfState = { ...selfState, x: wp.x, north: wp.north, floor: wp.floor };
    districtMap.syncSelf();
    assert.equal(
      reachedWaypoints.length,
      1,
      'syncSelf must still detect waypoint arrival while hidden',
    );
    assert.equal(
      byId.get('modal-map-self').attrSetCalls.length,
      selfAttrWritesBeforeHiddenSync,
      'syncSelf must still skip #modal-map-self DOM writes while hidden',
    );

    // 5. Pan and wheel rAF coalescing + getBoundingClientRect caching + --pin-scale dirty check
    districtMap.open();
    // Zoom in so panning moves center within viewBox bounds
    byId.get('map-zoom-in').dispatchEvent('click');
    byId.get('map-zoom-in').dispatchEvent('click');

    const mapStage = byId.get('district-map-stage');
    const mapSvg = byId.get('district-map-svg');
    mapSvg.getBoundingClientRectCalls = 0;
    mapSvg.attrSetCalls.length = 0;
    mapSvg.styleSetCalls.length = 0;

    mapStage.dispatchEvent('pointerdown', {
      button: 0,
      pointerId: 1,
      clientX: 100,
      clientY: 100,
      target: { closest: () => null },
    });
    assert.equal(
      mapSvg.getBoundingClientRectCalls,
      1,
      'pointerdown must cache mapSvg bounding rect once',
    );

    // Burst 5 pointermove events in a single animation frame
    for (let i = 1; i <= 5; i++) {
      mapStage.dispatchEvent('pointermove', {
        pointerId: 1,
        clientX: 100 + i * 10,
        clientY: 100 + i * 6,
      });
    }
    assert.equal(
      mapSvg.getBoundingClientRectCalls,
      1,
      'pointermove must not call getBoundingClientRect',
    );
    assert.equal(
      mapSvg.attrSetCalls.filter(([k]) => k === 'viewBox').length,
      0,
      'pointermove must defer applyViewBox to requestAnimationFrame',
    );

    flushRaf();
    assert.equal(
      mapSvg.attrSetCalls.filter(([k]) => k === 'viewBox').length,
      1,
      'burst of 5 pointermove events must coalesce into 1 applyViewBox call per frame',
    );
    assert.equal(
      mapSvg.styleSetCalls.filter(([k]) => k === '--pin-scale').length,
      0,
      'pure panning must not rewrite --pin-scale when zoom is unchanged',
    );

    // Resize invalidates cached rect
    globalThis.window.dispatchResize();
    mapStage.dispatchEvent('pointermove', {
      pointerId: 1,
      clientX: 180,
      clientY: 140,
    });
    assert.equal(
      mapSvg.getBoundingClientRectCalls,
      1,
      'pointermove after resize must still not call getBoundingClientRect',
    );
    flushRaf();

    mapStage.dispatchEvent('pointerup', { pointerId: 1 });

    // Burst 4 wheel events in a single animation frame
    mapSvg.attrSetCalls.length = 0;
    mapSvg.styleSetCalls.length = 0;
    for (let i = 0; i < 4; i++) {
      mapStage.dispatchEvent('wheel', {
        deltaY: -100,
        preventDefault() {},
      });
    }
    assert.equal(
      mapSvg.attrSetCalls.filter(([k]) => k === 'viewBox').length,
      0,
      'wheel events must defer applyViewBox to requestAnimationFrame',
    );
    flushRaf();
    assert.equal(
      mapSvg.attrSetCalls.filter(([k]) => k === 'viewBox').length,
      1,
      'burst of 4 wheel events must coalesce into 1 applyViewBox call per frame',
    );
    assert.equal(
      mapSvg.styleSetCalls.filter(([k]) => k === '--pin-scale').length,
      1,
      'zoom change must update --pin-scale once per frame',
    );
  } finally {
    restore();
  }
});

test('createDistrictMap reuses pre-built cached geometry without mutating it and skips rebuilding paths on open()', () => {
  const { byId, restore } = setupFakeDom();
  try {
    const cachedGeometry = buildMapGeometry();
    const geometrySnapshot = structuredClone(cachedGeometry);
    Object.freeze(cachedGeometry);
    Object.freeze(cachedGeometry.bounds);
    Object.freeze(cachedGeometry.cablePaths);

    const districtMap = createDistrictMap({
      geometry: cachedGeometry,
      getSelf: () => ({
        id: 'self',
        name: 'Visitor',
        x: 0,
        north: 74,
        floor: 0.9,
        angle: 0,
        color: '#fff',
      }),
      getOthers: () => new Map(),
      discoveredSpots: new Set(),
      triggeredEvents: new Set(),
    });

    const regionsAfterCreate = byId.get('modal-map-regions').replaceChildrenCalls;
    assert.ok(
      byId.get('modal-map-regions').children.length > 0,
      'passing cached geometry must populate #modal-map-regions paths',
    );
    assert.equal(
      byId.get('modal-map-landmarks').children.length,
      worldCounts.nonStationSpots,
      `passing cached geometry must populate all ${worldCounts.nonStationSpots} non-station landmark pins`,
    );

    districtMap.open();
    assert.equal(
      byId.get('modal-map-regions').replaceChildrenCalls,
      regionsAfterCreate,
      'open() must not rebuild base map paths when cached geometry was already provided',
    );
    assert.deepEqual(
      cachedGeometry,
      geometrySnapshot,
      'createDistrictMap must not mutate the shared cached geometry object',
    );
  } finally {
    restore();
  }
});
