import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import { allTransitPlatforms, events, spots } from '../shared/navigation.js';
import {
  buildMapGeometry,
  createDistrictMap,
  getFocusableWithin,
  getTransitLabelLayout,
  resolveReturnFocusTarget,
} from '../src/district-map.js';
import {
  getLocale,
  localizeEvent,
  localizeRegion,
  localizeSpot,
  localizeStation,
  setLocale,
} from '../src/i18n.js';
import { districtOf } from '../src/journal.js';

const indexHtml = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const districtMapSrc = fs.readFileSync(new URL('../src/district-map.js', import.meta.url), 'utf8');

test('district map markup avoids nested-interactive violations and provides dialog semantics', () => {
  const svgTagMatch = indexHtml.match(/<svg\b[^>]*id="district-map-svg"[^>]*>/);
  assert.ok(svgTagMatch, 'expected #district-map-svg in index.html');
  assert.match(
    svgTagMatch[0],
    /\brole="group"/,
    '#district-map-svg must use role="group" instead of role="img" so descendant pins are exposed',
  );
  assert.doesNotMatch(svgTagMatch[0], /\brole="img"/, '#district-map-svg must not use role="img"');
  assert.match(svgTagMatch[0], /\baria-label="[^"]+"/);

  const routeCardMatch = indexHtml.match(/<aside\b[^>]*id="route-card"[^>]*>/);
  assert.ok(routeCardMatch, 'expected #route-card in index.html');
  assert.doesNotMatch(
    routeCardMatch[0],
    /\brole="button"/,
    '#route-card must not use role="button" while containing #map-toggle',
  );
  assert.doesNotMatch(
    routeCardMatch[0],
    /\btabindex=/,
    '#route-card must not be focusable while containing #map-toggle',
  );

  const mapToggleMatch = indexHtml.match(/<button\b[^>]*id="map-toggle"[^>]*>/);
  assert.ok(mapToggleMatch, 'expected #map-toggle in index.html');
  assert.match(mapToggleMatch[0], /\baria-haspopup="dialog"/);
  assert.match(mapToggleMatch[0], /\baria-controls="district-map-modal"/);

  const modalMatch = indexHtml.match(/<div\b[^>]*id="district-map-modal"[^>]*>/);
  assert.ok(modalMatch, 'expected #district-map-modal in index.html');
  assert.match(modalMatch[0], /\brole="dialog"/);
  assert.match(modalMatch[0], /\baria-modal="true"/);
  assert.match(modalMatch[0], /\baria-labelledby="district-map-title"/);
});

test('resolveReturnFocusTarget skips document.body, detached, disabled, and hidden elements', () => {
  const body = { focus() {} };
  const docEl = { focus() {} };
  const connected = new Set();

  function makeEl({ disabled = false, hidden = false } = {}) {
    const el = {
      focus() {},
      hasAttribute: (name) => name === 'disabled' && disabled,
      closest: (selector) => (hidden && selector.includes('[hidden]') ? {} : null),
    };
    connected.add(el);
    return el;
  }

  const prevDoc = globalThis.document;
  globalThis.document = {
    body,
    documentElement: docEl,
    contains: (el) => connected.has(el),
  };

  try {
    const fallback = makeEl();
    const opener = makeEl();
    const disabledOpener = makeEl({ disabled: true });
    const hiddenOpener = makeEl({ hidden: true });
    const detached = { focus() {}, hasAttribute: () => false, closest: () => null };

    assert.equal(resolveReturnFocusTarget(opener, body, fallback), opener);
    assert.equal(resolveReturnFocusTarget(null, body, fallback), fallback);
    assert.equal(resolveReturnFocusTarget(null, docEl, fallback), fallback);
    assert.equal(resolveReturnFocusTarget(detached, body, fallback), fallback);
    assert.equal(resolveReturnFocusTarget(disabledOpener, body, fallback), fallback);
    assert.equal(resolveReturnFocusTarget(hiddenOpener, body, fallback), fallback);
    assert.equal(resolveReturnFocusTarget(null, opener, fallback), opener);
  } finally {
    globalThis.document = prevDoc;
  }
});

test('getFocusableWithin excludes disabled, hidden, aria-hidden, and zero-size elements', () => {
  const prevWin = globalThis.window;
  globalThis.window = {
    getComputedStyle: (el) => ({
      display: el._display ?? 'block',
      visibility: el._visibility ?? 'visible',
    }),
  };

  const mk = (opts = {}) => ({
    id: opts.id,
    _display: opts.display,
    _visibility: opts.visibility,
    hasAttribute: (name) => name === 'disabled' && Boolean(opts.disabled),
    closest: () => (opts.hiddenAncestor ? {} : null),
    getBoundingClientRect: () => ({ width: opts.width ?? 20, height: opts.height ?? 20 }),
  });

  const okBtn = mk({ id: 'ok-btn' });
  const okPin = mk({ id: 'ok-pin' });
  const disabledBtn = mk({ id: 'disabled', disabled: true });
  const hiddenBtn = mk({ id: 'hidden', hiddenAncestor: true });
  const displayNone = mk({ id: 'none', display: 'none' });
  const visHidden = mk({ id: 'vis', visibility: 'hidden' });
  const zeroRect = mk({ id: 'zero', width: 0, height: 0 });

  const container = {
    querySelectorAll: () => [
      okBtn,
      disabledBtn,
      hiddenBtn,
      displayNone,
      visHidden,
      zeroRect,
      okPin,
    ],
  };

  try {
    assert.deepEqual(getFocusableWithin(container), [okBtn, okPin]);
  } finally {
    globalThis.window = prevWin;
  }
});

test('buildMapGeometry provides expanded horizontal and top padding for station labels', () => {
  const { bounds } = buildMapGeometry();
  const padLeft = bounds.west - bounds.vbX;
  const padRight = bounds.vbX + bounds.vbW - bounds.east;
  const padTop = -bounds.north - bounds.vbY;
  const padBottom = bounds.vbY + bounds.vbH - -bounds.south;

  assert.ok(padLeft >= 30, `expected left padding >= 30, got ${padLeft}`);
  assert.ok(padRight >= 30, `expected right padding >= 30, got ${padRight}`);
  assert.ok(padTop >= 24, `expected top padding >= 24, got ${padTop}`);
  assert.ok(padBottom >= 16, `expected bottom padding >= 16, got ${padBottom}`);
});

test('getTransitLabelLayout anchors eastern edge labels inward and clears shared hub diamonds', () => {
  const { bounds } = buildMapGeometry();
  const platforms = allTransitPlatforms();
  const eastStation = platforms.find((p) => p.id === 'trolley:east');
  const northStation = platforms.find((p) => p.id === 'trolley:north');
  const crownHub = platforms.find((p) => p.id === 'teleferico-norte:start');
  assert.ok(eastStation && northStation && crownHub);

  const eastLayout = getTransitLabelLayout({ vx: eastStation.x, totalSame: 1 }, bounds);
  assert.equal(eastLayout.anchor, 'end');
  assert.ok(eastLayout.x < 0, 'eastern station label should sit left of its pin');

  const crownLayout = getTransitLabelLayout({ vx: crownHub.x - 4.5, totalSame: 2 }, bounds);
  assert.equal(crownLayout.anchor, 'start');
  assert.ok(crownLayout.x >= 18, 'shared hub label should clear its sibling diamond pin');

  const northLayout = getTransitLabelLayout({ vx: northStation.x, totalSame: 1 }, bounds);
  assert.equal(northLayout.anchor, 'start');
  assert.equal(northLayout.x, 9);
});

test('journal sidebar clicks preview entries without overwriting the active waypoint', () => {
  assert.match(
    districtMapSrc,
    /selectSpot\(item,\s*\{\s*center:\s*true,\s*setAsWaypoint:\s*false\s*\}\)/,
    'landmark journal clicks must pass setAsWaypoint: false',
  );
  assert.match(
    districtMapSrc,
    /selectEvent\(item,\s*\{\s*center:\s*true,\s*setAsWaypoint:\s*false\s*\}\)/,
    'event journal clicks must pass setAsWaypoint: false',
  );
});

test('English-mode district map localization emits zero Hangul characters across spots, events, stations, and districts', () => {
  const hangul = /[가-힣]/;
  for (const s of spots) {
    const loc = localizeSpot(s, 'en');
    const dist = localizeRegion(districtOf(s.x, s.north, s.floor), 'en').location;
    assert.doesNotMatch(loc.name, hangul, `spot ${s.id} leaked Hangul in EN: ${loc.name}`);
    assert.doesNotMatch(dist, hangul, `spot ${s.id} district leaked Hangul in EN: ${dist}`);
  }
  for (const e of events) {
    const loc = localizeEvent(e, 'en');
    const dist = localizeRegion(districtOf(e.x, e.north, e.floor), 'en').location;
    assert.doesNotMatch(loc.title, hangul, `event ${e.id} title leaked Hangul in EN: ${loc.title}`);
    assert.doesNotMatch(
      loc.detail,
      hangul,
      `event ${e.id} detail leaked Hangul in EN: ${loc.detail}`,
    );
    assert.doesNotMatch(dist, hangul, `event ${e.id} district leaked Hangul in EN: ${dist}`);
  }
  for (const p of allTransitPlatforms()) {
    const loc = localizeStation(p, 'en');
    assert.doesNotMatch(loc, hangul, `station ${p.id} leaked Hangul in EN: ${loc}`);
  }
});

test('refreshLocale preserves static pin nodes, skips hidden sidebar rebuilds, and caps replaceChildren to once per active container', () => {
  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;
  const prevLocale = getLocale();
  const elementsById = new Map();

  function makeStubEl(tag, id = '') {
    const attrs = new Map();
    const classes = new Set();
    const listeners = new Map();
    const el = {
      tagName: tag.toUpperCase(),
      id,
      children: [],
      textContent: '',
      value: 'all',
      hidden: id === 'district-map-modal' || id === 'map-detail-card',
      checked: false,
      inert: false,
      parentElement: null,
      dataset: {},
      replaceChildrenCount: 0,
      style: {
        width: '',
        setProperty() {},
      },
      classList: {
        add(...names) {
          for (const name of names) {
            if (name) classes.add(name);
          }
        },
        remove(...names) {
          for (const name of names) classes.delete(name);
        },
        toggle(name, force) {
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
        contains(name) {
          return classes.has(name);
        },
      },
      get className() {
        return Array.from(classes).join(' ');
      },
      set className(val) {
        classes.clear();
        for (const name of String(val).split(/\s+/)) {
          if (name) classes.add(name);
        }
      },
      setAttribute(name, value) {
        const str = String(value);
        attrs.set(name, str);
        if (name === 'class') el.className = str;
      },
      getAttribute(name) {
        return attrs.get(name) ?? null;
      },
      removeAttribute(name) {
        attrs.delete(name);
      },
      hasAttribute(name) {
        return attrs.has(name);
      },
      append(...nodes) {
        for (const node of nodes) {
          node.parentElement = el;
          el.children.push(node);
        }
      },
      replaceChildren(...nodes) {
        el.replaceChildrenCount += 1;
        el.children = [];
        el.append(...nodes);
      },
      addEventListener(type, fn) {
        const list = listeners.get(type) ?? [];
        list.push(fn);
        listeners.set(type, list);
      },
      trigger(type, event = {}) {
        const evt = {
          stopPropagation() {},
          preventDefault() {},
          ...event,
        };
        for (const fn of listeners.get(type) ?? []) fn(evt);
      },
      querySelector(selector) {
        const cls = selector.startsWith('.') ? selector.slice(1) : null;
        for (const child of el.children) {
          if (cls && child.classList.contains(cls)) return child;
          const nested = child.querySelector(selector);
          if (nested) return nested;
        }
        return null;
      },
      querySelectorAll() {
        return [];
      },
      closest() {
        return null;
      },
      focus() {},
      getBoundingClientRect() {
        return { width: 520, height: 520 };
      },
    };
    return el;
  }

  const getById = (id) => {
    let el = elementsById.get(id);
    if (!el) {
      el = makeStubEl('div', id);
      elementsById.set(id, el);
    }
    return el;
  };

  const body = makeStubEl('body');
  const documentElement = makeStubEl('html');
  globalThis.document = {
    body,
    documentElement,
    activeElement: body,
    getElementById: getById,
    createElement: (tag) => makeStubEl(tag),
    createElementNS: (_ns, tag) => makeStubEl(tag),
    addEventListener() {},
    contains: () => true,
  };
  globalThis.window = {
    getComputedStyle: () => ({ display: 'block', visibility: 'visible' }),
  };

  const resetReplaceCounters = () => {
    for (const el of elementsById.values()) {
      el.replaceChildrenCount = 0;
    }
  };

  try {
    setLocale('en');
    const selfPlayer = {
      id: 'self',
      name: 'Miguel',
      x: 0,
      north: 0,
      floor: 0,
      angle: 0,
      color: '#f90',
    };
    const otherPlayers = new Map([
      ['p2', { id: 'p2', name: 'Hector', x: 20, north: 30, floor: 0, color: '#0cf' }],
    ]);

    const map = createDistrictMap({
      geometry: buildMapGeometry(),
      getSelf: () => selfPlayer,
      getOthers: () => otherPlayers,
      discoveredSpots: new Set(),
      triggeredEvents: new Set(),
    });

    const modal = getById('district-map-modal');
    const transitLayer = getById('modal-map-transit');
    const landmarksLayer = getById('modal-map-landmarks');
    const districtSelect = getById('journal-district-filter');
    const journalList = getById('journal-list');
    const visitorsList = getById('modal-visitors-list');
    const routeWaypoint = getById('route-waypoint');

    assert.ok(transitLayer.children.length > 0, 'expected transit pins to be rendered');
    assert.ok(landmarksLayer.children.length > 0, 'expected landmark pins to be rendered');

    const initialTransitPins = [...transitLayer.children];
    const initialLandmarkPins = [...landmarksLayer.children];

    // Select a landmark pin and set it as the active waypoint so both paths are exercised.
    initialLandmarkPins[0].trigger('click');
    getById('map-detail-waypoint').trigger('click');
    const enPinLabel = initialLandmarkPins[0].querySelector('.pin-label').textContent;
    const enPinAria = initialLandmarkPins[0].getAttribute('aria-label');
    const enWaypointText = routeWaypoint.textContent;

    // 1. Modal hidden: static pins preserved, labels updated in place, hidden sidebars skipped.
    modal.hidden = true;
    resetReplaceCounters();
    setLocale('ko');
    map.refreshLocale();

    assert.equal(transitLayer.replaceChildrenCount, 0, 'modal-map-transit must not be rebuilt');
    assert.equal(landmarksLayer.replaceChildrenCount, 0, 'modal-map-landmarks must not be rebuilt');
    assert.deepEqual(transitLayer.children, initialTransitPins);
    assert.deepEqual(landmarksLayer.children, initialLandmarkPins);
    assert.notEqual(
      initialLandmarkPins[0].querySelector('.pin-label').textContent,
      enPinLabel,
      'landmark pin label should update in place for KO',
    );
    assert.notEqual(
      initialLandmarkPins[0].getAttribute('aria-label'),
      enPinAria,
      'landmark pin aria-label should update in place for KO',
    );
    assert.notEqual(
      routeWaypoint.textContent,
      enWaypointText,
      'visible corner HUD waypoint label must localize even when modal is hidden',
    );
    assert.equal(districtSelect.replaceChildrenCount, 0, 'hidden district filter must be skipped');
    assert.equal(journalList.replaceChildrenCount, 0, 'hidden journal list must be skipped');
    assert.equal(visitorsList.replaceChildrenCount, 0, 'hidden visitors list must be skipped');
    for (const [id, el] of elementsById) {
      assert.ok(
        el.replaceChildrenCount <= 1,
        `expected at most 1 replaceChildren() on #${id} when modal is hidden, got ${el.replaceChildrenCount}`,
      );
    }

    // 2. Modal open: static pins still preserved, active containers rebuild at most once.
    modal.hidden = false;
    resetReplaceCounters();
    setLocale('en');
    map.refreshLocale();

    assert.equal(transitLayer.replaceChildrenCount, 0, 'modal-map-transit must not be rebuilt');
    assert.equal(landmarksLayer.replaceChildrenCount, 0, 'modal-map-landmarks must not be rebuilt');
    assert.deepEqual(transitLayer.children, initialTransitPins);
    assert.deepEqual(landmarksLayer.children, initialLandmarkPins);
    assert.equal(initialLandmarkPins[0].querySelector('.pin-label').textContent, enPinLabel);
    assert.equal(initialLandmarkPins[0].getAttribute('aria-label'), enPinAria);
    assert.equal(routeWaypoint.textContent, enWaypointText);
    assert.equal(districtSelect.replaceChildrenCount, 1);
    assert.equal(journalList.replaceChildrenCount, 1);
    assert.equal(visitorsList.replaceChildrenCount, 1);
    for (const [id, el] of elementsById) {
      assert.ok(
        el.replaceChildrenCount <= 1,
        `expected at most 1 replaceChildren() on #${id} when modal is open, got ${el.replaceChildrenCount}`,
      );
    }
  } finally {
    setLocale(prevLocale);
    globalThis.document = prevDoc;
    globalThis.window = prevWin;
  }
});
