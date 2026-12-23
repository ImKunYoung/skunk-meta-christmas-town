import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import { allTransitPlatforms, events, spots } from '../shared/navigation.js';
import {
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
import { localizeEvent, localizeRegion, localizeSpot, localizeStation } from '../src/i18n.js';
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
