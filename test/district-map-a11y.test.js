import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import { allTransitPlatforms, events, spots } from '../shared/navigation.js';
import {
  buildMapGeometry,
  createDistrictMap,
  getFocusableWithin,
  matchesEventSearch,
  matchesSearchFields,
  matchesSpotSearch,
  matchesStationSearch,
  matchesVisitorSearch,
  normalizeSearchQuery,
  resolveJournalEmptyKey,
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

test('search inputs in index.html provide accessible labels, clear buttons, and i18n bindings', () => {
  const rosterSearchMatch = indexHtml.match(/<input\b[^>]*id="roster-search"[^>]*>/);
  assert.ok(rosterSearchMatch, 'expected #roster-search in index.html');
  assert.match(rosterSearchMatch[0], /\btype="search"/);
  assert.match(rosterSearchMatch[0], /\bdata-i18n-placeholder="roster\.searchPlaceholder"/);
  assert.match(rosterSearchMatch[0], /\bdata-i18n-aria-label="roster\.searchAria"/);

  const rosterClearMatch = indexHtml.match(/<button\b[^>]*id="roster-search-clear"[^>]*>/);
  assert.ok(rosterClearMatch, 'expected #roster-search-clear in index.html');
  assert.match(rosterClearMatch[0], /\bdata-i18n-aria-label="roster\.searchClearAria"/);
  assert.match(rosterClearMatch[0], /\bhidden\b/);

  const rosterEmptyMatch = indexHtml.match(/<p\b[^>]*id="roster-empty"[^>]*>/);
  assert.ok(rosterEmptyMatch, 'expected #roster-empty in index.html');
  assert.match(rosterEmptyMatch[0], /\bdata-i18n="roster\.noMatches"/);
  assert.match(rosterEmptyMatch[0], /\bhidden\b/);

  const mapSearchMatch = indexHtml.match(/<input\b[^>]*id="map-search"[^>]*>/);
  assert.ok(mapSearchMatch, 'expected #map-search in index.html');
  assert.match(mapSearchMatch[0], /\btype="search"/);
  assert.match(mapSearchMatch[0], /\bdata-i18n-placeholder="map\.searchPlaceholder"/);
  assert.match(mapSearchMatch[0], /\bdata-i18n-aria-label="map\.searchAria"/);

  const mapClearMatch = indexHtml.match(/<button\b[^>]*id="map-search-clear"[^>]*>/);
  assert.ok(mapClearMatch, 'expected #map-search-clear in index.html');
  assert.match(mapClearMatch[0], /\bdata-i18n-aria-label="map\.searchClearAria"/);
  assert.match(mapClearMatch[0], /\bhidden\b/);
});

test('search helpers match case-insensitively across EN and KO landmarks, events, stations, and visitors', () => {
  assert.equal(normalizeSearchQuery('  Marigold  '), 'marigold');
  assert.equal(normalizeSearchQuery(null), '');
  assert.equal(matchesSearchFields('', ['anything']), true);
  assert.equal(matchesSearchFields('  ', []), true);

  const sampleSpot = {
    ...spots[0],
    district: districtOf(spots[0].x, spots[0].north, spots[0].floor),
  };
  const spotEn = localizeSpot(sampleSpot, 'en').name;
  const spotKo = localizeSpot(sampleSpot, 'ko').name;
  assert.equal(matchesSpotSearch(sampleSpot, spotEn.toUpperCase()), true);
  assert.equal(matchesSpotSearch(sampleSpot, spotKo), true);
  assert.equal(
    matchesSpotSearch(sampleSpot, localizeRegion(sampleSpot.district, 'en').location),
    true,
  );
  assert.equal(matchesSpotSearch(sampleSpot, 'definitely-nonexistent-query-xyz'), false);

  const sampleEvent = {
    ...events[0],
    district: districtOf(events[0].x, events[0].north, events[0].floor),
  };
  const eventEn = localizeEvent(sampleEvent, 'en').title;
  const eventKo = localizeEvent(sampleEvent, 'ko').title;
  assert.equal(matchesEventSearch(sampleEvent, eventEn.slice(0, 6).toUpperCase()), true);
  assert.equal(matchesEventSearch(sampleEvent, eventKo.slice(0, 4)), true);
  assert.equal(matchesEventSearch(sampleEvent, 'definitely-nonexistent-query-xyz'), false);

  const platforms = allTransitPlatforms();
  const sampleStation = {
    ...platforms[0],
    district: districtOf(platforms[0].x, platforms[0].north, platforms[0].floor),
  };
  const stationEn = localizeStation(sampleStation, 'en');
  const stationKo = localizeStation(sampleStation, 'ko');
  assert.equal(matchesStationSearch(sampleStation, stationEn.toLowerCase()), true);
  assert.equal(matchesStationSearch(sampleStation, stationKo), true);
  assert.equal(matchesStationSearch(sampleStation, 'definitely-nonexistent-query-xyz'), false);

  const visitor = { name: 'Marisol', district: sampleSpot.district };
  assert.equal(matchesVisitorSearch(visitor, 'MARI'), true);
  assert.equal(
    matchesVisitorSearch(visitor, localizeRegion(sampleSpot.district, 'ko').location),
    true,
  );
  assert.equal(matchesVisitorSearch(visitor, 'unknown-friend'), false);
});

test('combined filtering and empty-state key selection prioritize search queries', () => {
  const enriched = spots.map((s) => ({
    ...s,
    district: districtOf(s.x, s.north, s.floor),
  }));
  const target = enriched[0];
  const discovered = new Set([target.id]);
  const query = localizeSpot(target, 'en').name;

  const matchingAll = enriched.filter(
    (s) => s.district === target.district && matchesSpotSearch(s, query),
  );
  assert.ok(matchingAll.some((s) => s.id === target.id));

  const matchingUndiscovered = matchingAll.filter((s) => !discovered.has(s.id));
  assert.ok(!matchingUndiscovered.some((s) => s.id === target.id));

  assert.equal(
    resolveJournalEmptyKey({ undiscoveredOnly: true, hasSearchQuery: true }),
    'map.searchNoMatches',
  );
  assert.equal(
    resolveJournalEmptyKey({ undiscoveredOnly: false, hasSearchQuery: true }),
    'map.searchNoMatches',
  );
  assert.equal(
    resolveJournalEmptyKey({ undiscoveredOnly: true, hasSearchQuery: false }),
    'map.journalAllDiscovered',
  );
  assert.equal(
    resolveJournalEmptyKey({ undiscoveredOnly: false, hasSearchQuery: false }),
    'map.journalNoMatches',
  );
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
