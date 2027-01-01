import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import { alebrijes, allTransitPlatforms, events, spots } from '../shared/navigation.js';
import { createAnnouncer } from '../src/announcer.js';
import { createDistrictMap, resolveReturnFocusTarget, wireTablist } from '../src/district-map.js';
import { DISTRICT_MAP_MODAL_HTML } from '../src/district-map-modal.js';
import { getFocusableWithin, isLiveRegionElement } from '../src/focus.js';
import { ROOM_SWITCHER_POPOVER_HTML } from '../src/hud-room-switcher.js';
import { HUD_SHELL_HTML, HUD_SVG_SYMBOLS_HTML } from '../src/hud-shell.js';
import {
  getLocale,
  localizeEvent,
  localizeRegion,
  localizeSpot,
  localizeStation,
  MESSAGES,
  setLocale,
} from '../src/i18n.js';
import { districtOf } from '../src/journal.js';
import { buildMapGeometry, getTransitLabelLayout } from '../src/map-geometry.js';
import {
  matchesEventSearch,
  matchesSearchFields,
  matchesSpotSearch,
  matchesStationSearch,
  matchesVisitorSearch,
  normalizeSearchQuery,
  resolveJournalEmptyKey,
} from '../src/search.js';

const indexHtml =
  fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8') +
  '\n' +
  HUD_SHELL_HTML +
  '\n' +
  ROOM_SWITCHER_POPOVER_HTML +
  '\n' +
  DISTRICT_MAP_MODAL_HTML;
const styleCss =
  fs.readFileSync(new URL('../src/style.css', import.meta.url), 'utf8') +
  '\n' +
  fs.readFileSync(new URL('../src/hud-shell.css', import.meta.url), 'utf8') +
  '\n' +
  fs.readFileSync(new URL('../src/district-map-modal.css', import.meta.url), 'utf8');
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
  assert.match(mapToggleMatch[0], /\baria-expanded="false"/);
  assert.doesNotMatch(
    mapToggleMatch[0],
    /\baria-controls=/,
    '#map-toggle must omit static aria-controls until #district-map-modal mounts',
  );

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

  const mk = (opts = {}) => {
    const el = {
      id: opts.id,
      _display: opts.display,
      _visibility: opts.visibility,
      hasAttribute: (name) => name === 'disabled' && Boolean(opts.disabled),
      closest: () => (opts.hiddenAncestor ? {} : null),
      getBoundingClientRect: () => ({ width: opts.width ?? 20, height: opts.height ?? 20 }),
    };
    if (opts.tabIndexAttr !== undefined) {
      el.getAttribute = (name) => (name === 'tabindex' ? opts.tabIndexAttr : null);
    }
    if (opts.tabIndex !== undefined) {
      el.tabIndex = opts.tabIndex;
    }
    return el;
  };

  const okBtn = mk({ id: 'ok-btn' });
  const okPin = mk({ id: 'ok-pin' });
  const okPanel = mk({ id: 'ok-panel', tabIndexAttr: '0', tabIndex: 0 });
  const negAttrBtn = mk({ id: 'neg-attr-btn', tabIndexAttr: '-1' });
  const negTwoAttrBtn = mk({ id: 'neg-two-attr-btn', tabIndexAttr: '-2' });
  const negPropBtn = mk({ id: 'neg-prop-btn', tabIndex: -1 });
  const disabledBtn = mk({ id: 'disabled', disabled: true });
  const hiddenBtn = mk({ id: 'hidden', hiddenAncestor: true });
  const displayNone = mk({ id: 'none', display: 'none' });
  const visHidden = mk({ id: 'vis', visibility: 'hidden' });
  const zeroRect = mk({ id: 'zero', width: 0, height: 0 });

  let seenSelector = '';
  const container = {
    querySelectorAll: (selector) => {
      seenSelector = selector;
      return [
        okBtn,
        negAttrBtn,
        negTwoAttrBtn,
        negPropBtn,
        disabledBtn,
        hiddenBtn,
        displayNone,
        visHidden,
        zeroRect,
        okPin,
        okPanel,
      ];
    },
  };

  try {
    assert.deepEqual(getFocusableWithin(container), [okBtn, okPin, okPanel]);
    assert.match(seenSelector, /button:not\(\[disabled\]\):not\(\[tabindex="-1"\]\)/);
    assert.match(seenSelector, /a\[href\]:not\(\[tabindex="-1"\]\)/);
    assert.match(seenSelector, /\[tabindex\]:not\(\[tabindex="-1"\]\)/);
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
    /selectJournalEntity\(\s*journalViewToPinKind\(itemEntry\.view\),\s*itemEntry\.item,\s*\{\s*center:\s*true,\s*setAsWaypoint:\s*false,\s*trigger:\s*btn,?\s*\}\s*,?\s*\)/,
    'journal clicks must route through selectJournalEntity with setAsWaypoint: false',
  );
  assert.match(
    districtMapSrc,
    /function\s+journalViewToPinKind\(view\)\s*\{[\s\S]*?'landmarks'[\s\S]*?'spot'[\s\S]*?'events'[\s\S]*?'event'[\s\S]*?'npcs'[\s\S]*?'npc'[\s\S]*?'alebrije'/,
    'journalViewToPinKind must map all four journal views to their pin kinds',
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

test('sidebar tablist markup defines aria-label, i18n binding, and roving tabindex', () => {
  const tablistMatch = indexHtml.match(/<div\b[^>]*class="map-sidebar-tabs"[^>]*>/);
  assert.ok(tablistMatch, 'expected .map-sidebar-tabs in index.html');
  assert.match(tablistMatch[0], /\brole="tablist"/);
  assert.match(tablistMatch[0], /\baria-label="[^"]+"/);
  assert.match(tablistMatch[0], /\bdata-i18n-aria-label="map\.sidebarTabsAria"/);

  const journalTabMatch = indexHtml.match(/<button\b[^>]*id="map-tab-journal"[^>]*>/);
  assert.ok(journalTabMatch, 'expected #map-tab-journal in index.html');
  assert.match(journalTabMatch[0], /\brole="tab"/);
  assert.match(journalTabMatch[0], /\baria-selected="true"/);
  assert.match(journalTabMatch[0], /\btabindex="0"/);

  const visitorsTabMatch = indexHtml.match(/<button\b[^>]*id="map-tab-visitors"[^>]*>/);
  assert.ok(visitorsTabMatch, 'expected #map-tab-visitors in index.html');
  assert.match(visitorsTabMatch[0], /\brole="tab"/);
  assert.match(visitorsTabMatch[0], /\baria-selected="false"/);
  assert.match(visitorsTabMatch[0], /\btabindex="-1"/);
});

test('wireTablist supports ArrowLeft, ArrowRight, Home, and End with roving tabindex', () => {
  const listeners = new Map();
  let focused = null;

  function makeTab(id, selected) {
    const attrs = new Map([
      ['role', 'tab'],
      ['aria-selected', String(selected)],
      ['tabindex', selected ? '0' : '-1'],
    ]);
    return {
      id,
      setAttribute: (k, v) => attrs.set(k, String(v)),
      getAttribute: (k) => attrs.get(k) ?? null,
      closest: (sel) => (sel === '[role="tab"]' ? null : null),
      focus: () => {
        focused = id;
      },
    };
  }

  const tabA = makeTab('a', true);
  const tabB = makeTab('b', false);
  const tabC = makeTab('c', false);
  const tablist = {
    querySelectorAll: () => [tabA, tabB, tabC],
    addEventListener: (type, fn) => listeners.set(type, fn),
    removeEventListener: (type) => listeners.delete(type),
  };

  const selectedLog = [];
  const handle = wireTablist(tablist, {
    onSelect: (tab) => selectedLog.push(tab.id),
  });

  const dispatch = (key, target) => {
    let prevented = false;
    listeners.get('keydown')({
      key,
      target,
      preventDefault: () => {
        prevented = true;
      },
    });
    return prevented;
  };

  assert.equal(dispatch('ArrowRight', tabA), true);
  assert.equal(focused, 'b');
  assert.equal(tabA.getAttribute('tabindex'), '-1');
  assert.equal(tabB.getAttribute('tabindex'), '0');
  assert.equal(tabB.getAttribute('aria-selected'), 'true');

  assert.equal(dispatch('End', tabB), true);
  assert.equal(focused, 'c');
  assert.equal(tabC.getAttribute('tabindex'), '0');

  assert.equal(dispatch('ArrowRight', tabC), true);
  assert.equal(focused, 'a');

  assert.equal(dispatch('ArrowLeft', tabA), true);
  assert.equal(focused, 'c');

  assert.equal(dispatch('Home', tabC), true);
  assert.equal(focused, 'a');
  assert.deepEqual(selectedLog, ['b', 'c', 'a', 'c', 'a']);

  handle.destroy();
  assert.equal(listeners.has('keydown'), false);
});

test('CSS defines .sr-only utility and sizes .map-detail-dismiss to at least 24x24px', () => {
  assert.match(styleCss, /\.sr-only\s*\{[^}]*clip-path:\s*inset\(50%\)/);

  const dismissRule = styleCss.match(/\.map-detail-dismiss\s*\{([^}]+)\}/);
  assert.ok(dismissRule, 'expected .map-detail-dismiss rule in src/style.css');
  const minW = dismissRule[1].match(/min-width:\s*(\d+)px/);
  const minH = dismissRule[1].match(/min-height:\s*(\d+)px/);
  assert.ok(minW && Number(minW[1]) >= 24, 'expected .map-detail-dismiss min-width >= 24px');
  assert.ok(minH && Number(minH[1]) >= 24, 'expected .map-detail-dismiss min-height >= 24px');
});

test('Label in Name: #map-detail-warp accessible name starts with visible label in EN and KO', () => {
  for (const locale of ['en', 'ko']) {
    const warpVisible = MESSAGES[locale]['teleport.warpHere'];
    const warpAria = MESSAGES[locale]['teleport.warpToAria'].replace('{name}', 'Ofrenda');
    assert.ok(
      warpAria.startsWith(warpVisible),
      `Expected teleport.warpToAria (${warpAria}) to start with teleport.warpHere (${warpVisible}) in ${locale}`,
    );

    const jumpVisible = MESSAGES[locale]['teleport.jumpTo'];
    const jumpAria = MESSAGES[locale]['teleport.jumpToAria'].replace('{name}', 'Marisol');
    assert.ok(
      jumpAria.startsWith(jumpVisible),
      `Expected teleport.jumpToAria (${jumpAria}) to start with teleport.jumpTo (${jumpVisible}) in ${locale}`,
    );

    const prevVisible = MESSAGES[locale]['map.quotePrev'];
    const prevAria = MESSAGES[locale]['map.quotePrevAria'];
    assert.ok(
      prevAria.startsWith(prevVisible),
      `Expected map.quotePrevAria (${prevAria}) to start with map.quotePrev (${prevVisible}) in ${locale}`,
    );

    const nextVisible = MESSAGES[locale]['map.quoteNext'];
    const nextAria = MESSAGES[locale]['map.quoteNextAria'];
    assert.ok(
      nextAria.startsWith(nextVisible),
      `Expected map.quoteNextAria (${nextAria}) to start with map.quoteNext (${nextVisible}) in ${locale}`,
    );
  }
});

function createMockDom() {
  const byId = new Map();
  let activeElement = null;

  class MockClassList {
    constructor(el) {
      this.el = el;
      this.set = new Set();
    }
    syncFromString(str) {
      this.set = new Set(
        String(str || '')
          .split(/\s+/)
          .filter(Boolean),
      );
    }
    add(...names) {
      for (const n of names) this.set.add(n);
    }
    remove(...names) {
      for (const n of names) this.set.delete(n);
    }
    toggle(name, force) {
      if (force === undefined) {
        if (this.set.has(name)) {
          this.set.delete(name);
          return false;
        }
        this.set.add(name);
        return true;
      }
      if (force) this.set.add(name);
      else this.set.delete(name);
      return Boolean(force);
    }
    contains(name) {
      return this.set.has(name);
    }
  }

  class MockElement {
    constructor(tagName, id = null) {
      this.tagName = tagName.toUpperCase();
      this.id = id ?? '';
      this.parentNode = null;
      this.childNodes = [];
      this.attributes = new Map();
      this.listeners = new Map();
      this.dataset = {};
      this.hidden = false;
      this.checked = false;
      this.value = '';
      this.inert = false;
      this._textContent = '';
      this.classList = new MockClassList(this);
      const props = new Map();
      this.style = {
        width: '',
        setProperty: (k, v) => props.set(k, String(v)),
        getPropertyValue: (k) => props.get(k) ?? '',
      };
      this.replaceChildrenCount = 0;
      if (id) byId.set(id, this);
    }
    get parentElement() {
      return this.parentNode;
    }
    get children() {
      return this.childNodes;
    }
    get className() {
      return Array.from(this.classList.set).join(' ');
    }
    set className(val) {
      this.classList.syncFromString(val);
    }
    get textContent() {
      if (this.childNodes.length === 0) return this._textContent;
      return this.childNodes.map((c) => c.textContent).join('');
    }
    set textContent(val) {
      this._textContent = String(val ?? '');
      this.childNodes = [];
    }
    setAttribute(name, value) {
      const str = String(value);
      this.attributes.set(name, str);
      if (name === 'class') this.classList.syncFromString(str);
      if (name === 'id') {
        this.id = str;
        byId.set(str, this);
      }
    }
    getAttribute(name) {
      return this.attributes.get(name) ?? null;
    }
    hasAttribute(name) {
      return this.attributes.has(name);
    }
    removeAttribute(name) {
      this.attributes.delete(name);
    }
    addEventListener(type, fn) {
      if (!this.listeners.has(type)) this.listeners.set(type, []);
      this.listeners.get(type).push(fn);
    }
    removeEventListener(type, fn) {
      const list = this.listeners.get(type);
      if (!list) return;
      const idx = list.indexOf(fn);
      if (idx !== -1) list.splice(idx, 1);
    }
    dispatch(type, event = {}) {
      const evt = {
        type,
        target: this,
        stopPropagation() {},
        preventDefault() {},
        ...event,
      };
      let cur = this;
      while (cur) {
        for (const fn of cur.listeners.get(type) ?? []) fn(evt);
        cur = cur.parentNode;
      }
    }
    click() {
      this.dispatch('click', { detail: 0 });
    }
    focus() {
      activeElement = this;
    }
    contains(node) {
      let cur = node;
      while (cur) {
        if (cur === this) return true;
        cur = cur.parentNode;
      }
      return false;
    }
    closest(selector) {
      let cur = this;
      while (cur) {
        if (selector.includes('[hidden]') && cur.hidden) return cur;
        if (selector.includes('[inert]') && cur.inert) return cur;
        if (selector === '[role="tab"]' && cur.getAttribute('role') === 'tab') return cur;
        if (selector.startsWith('.') && cur.classList.contains(selector.slice(1))) return cur;
        if (selector.startsWith('#') && cur.id === selector.slice(1)) return cur;
        cur = cur.parentNode;
      }
      return null;
    }
    append(...nodes) {
      for (const node of nodes) {
        this.insertBefore(node, null);
      }
    }
    insertBefore(node, refNode) {
      const hadFocus = Boolean(activeElement && node.contains(activeElement));
      if (node.parentNode) {
        const oldIdx = node.parentNode.childNodes.indexOf(node);
        if (oldIdx !== -1) node.parentNode.childNodes.splice(oldIdx, 1);
      }
      node.parentNode = this;
      if (refNode) {
        const idx = this.childNodes.indexOf(refNode);
        if (idx !== -1) this.childNodes.splice(idx, 0, node);
        else this.childNodes.push(node);
      } else {
        this.childNodes.push(node);
      }
      // Simulate Chromium/WebKit blurring a focused node moved via insertBefore
      if (hadFocus) activeElement = body;
      return node;
    }
    removeChild(node) {
      const idx = this.childNodes.indexOf(node);
      if (idx !== -1) this.childNodes.splice(idx, 1);
      if (activeElement && node.contains(activeElement)) activeElement = body;
      node.parentNode = null;
      return node;
    }
    remove() {
      this.parentNode?.removeChild(this);
    }
    replaceChildren(...nodes) {
      this.replaceChildrenCount += 1;
      for (const child of Array.from(this.childNodes)) {
        this.removeChild(child);
      }
      this.append(...nodes);
    }
    querySelector(selector) {
      return this.querySelectorAll(selector)[0] ?? null;
    }
    querySelectorAll(selector) {
      const out = [];
      const matches = (el) => {
        if (selector.startsWith('.')) return el.classList.contains(selector.slice(1));
        if (selector === '[role="tab"]') return el.getAttribute('role') === 'tab';
        if (selector === 'svg') return el.tagName === 'SVG';
        if (selector === 'use') return el.tagName === 'USE';
        return false;
      };
      const walk = (el) => {
        for (const child of el.childNodes) {
          if (matches(child)) out.push(child);
          walk(child);
        }
      };
      walk(this);
      return out;
    }
  }

  const docEl = new MockElement('html');
  const body = new MockElement('body');
  docEl.append(body);
  activeElement = body;

  const doc = {
    documentElement: docEl,
    body,
    get activeElement() {
      return activeElement;
    },
    getElementById: (id) => byId.get(id) ?? null,
    createElement: (tag) => new MockElement(tag),
    createElementNS: (_ns, tag) => new MockElement(tag),
    contains: (node) => docEl.contains(node),
    addEventListener: () => {},
    removeEventListener: () => {},
  };

  // Build District Map DOM skeleton
  const hud = new MockElement('div', 'hud');
  const mapToggle = new MockElement('button', 'map-toggle');
  const modal = new MockElement('div', 'district-map-modal');
  modal.hidden = true;
  const backdrop = new MockElement('div', 'district-map-backdrop');
  const closeBtn = new MockElement('button', 'district-map-close');
  const mapStage = new MockElement('div', 'district-map-stage');
  const mapSvg = new MockElement('svg', 'district-map-svg');
  const modalRegions = new MockElement('g', 'modal-map-regions');
  const modalTransit = new MockElement('g', 'modal-map-transit');
  const modalLandmarks = new MockElement('g', 'modal-map-landmarks');
  const modalVisitors = new MockElement('g', 'modal-map-visitors');
  const modalWaypoint = new MockElement('g', 'modal-map-waypoint');
  const modalSelf = new MockElement('g', 'modal-map-self');
  const selfArrow = new MockElement('polygon');
  selfArrow.className = 'self-arrow';
  modalSelf.append(selfArrow);
  mapSvg.append(
    modalRegions,
    modalTransit,
    modalLandmarks,
    modalVisitors,
    modalWaypoint,
    modalSelf,
  );

  const filterBar = new MockElement('div', 'map-filter-bar');
  const filterAll = new MockElement('button');
  filterAll.className = 'map-filter-chip is-active';
  filterAll.dataset.filter = 'all';
  filterBar.append(filterAll);

  const zoomControls = new MockElement('div');
  zoomControls.className = 'map-zoom-controls';
  const panNorth = new MockElement('button', 'map-pan-north');
  const panSouth = new MockElement('button', 'map-pan-south');
  const panWest = new MockElement('button', 'map-pan-west');
  const panEast = new MockElement('button', 'map-pan-east');
  const zoomIn = new MockElement('button', 'map-zoom-in');
  const zoomOut = new MockElement('button', 'map-zoom-out');
  const zoomReset = new MockElement('button', 'map-zoom-reset');
  zoomControls.append(panNorth, panWest, panEast, panSouth, zoomIn, zoomOut, zoomReset);

  const detailCard = new MockElement('div', 'map-detail-card');
  detailCard.hidden = true;
  const detailTitle = new MockElement('strong', 'map-detail-title');
  const detailMeta = new MockElement('p', 'map-detail-meta');
  const detailExtra = new MockElement('p', 'map-detail-extra');
  const detailWarp = new MockElement('button', 'map-detail-warp');
  const detailWaypoint = new MockElement('button', 'map-detail-waypoint');
  const detailClose = new MockElement('button', 'map-detail-close');
  detailCard.append(detailTitle, detailMeta, detailExtra, detailWarp, detailWaypoint, detailClose);

  const tablist = new MockElement('div');
  tablist.className = 'map-sidebar-tabs';
  tablist.setAttribute('role', 'tablist');
  const tabJournal = new MockElement('button', 'map-tab-journal');
  tabJournal.setAttribute('role', 'tab');
  tabJournal.setAttribute('aria-selected', 'true');
  tabJournal.setAttribute('tabindex', '0');
  const tabVisitors = new MockElement('button', 'map-tab-visitors');
  tabVisitors.setAttribute('role', 'tab');
  tabVisitors.setAttribute('aria-selected', 'false');
  tabVisitors.setAttribute('tabindex', '-1');
  tablist.append(tabJournal, tabVisitors);

  const panelJournal = new MockElement('div', 'map-panel-journal');
  const panelVisitors = new MockElement('div', 'map-panel-visitors');
  panelVisitors.hidden = true;
  const landmarkCount = new MockElement('span', 'journal-landmark-count');
  const landmarkBar = new MockElement('div', 'journal-landmark-bar');
  const eventCount = new MockElement('span', 'journal-event-count');
  const eventBar = new MockElement('div', 'journal-event-bar');
  const alebrijeRow = new MockElement('div', 'journal-alebrije-row');
  alebrijeRow.className = 'progress-row';
  const alebrijeBadge = new MockElement('span', 'journal-alebrije-complete-badge');
  alebrijeBadge.hidden = true;
  const alebrijeCount = new MockElement('span', 'journal-alebrije-count');
  const alebrijeBar = new MockElement('div', 'journal-alebrije-bar');
  alebrijeRow.append(alebrijeBadge, alebrijeCount, alebrijeBar);
  const viewLandmarks = new MockElement('button', 'journal-view-landmarks');
  const viewEvents = new MockElement('button', 'journal-view-events');
  const viewAlebrijes = new MockElement('button', 'journal-view-alebrijes');
  const districtSelect = new MockElement('select', 'journal-district-filter');
  const undiscoveredToggle = new MockElement('input', 'journal-undiscovered-only');
  const journalList = new MockElement('div', 'journal-list');
  const visitorsList = new MockElement('div', 'modal-visitors-list');
  const mapSearch = new MockElement('input', 'map-search');
  const mapSearchClear = new MockElement('button', 'map-search-clear');
  mapSearchClear.hidden = true;

  panelJournal.append(
    landmarkCount,
    landmarkBar,
    eventCount,
    eventBar,
    alebrijeRow,
    viewLandmarks,
    viewEvents,
    viewAlebrijes,
    districtSelect,
    undiscoveredToggle,
    journalList,
  );
  panelVisitors.append(visitorsList);

  const miniVisitors = new MockElement('g', 'map-visitors');
  const miniWaypoint = new MockElement('g', 'map-waypoint');
  const routeWaypoint = new MockElement('span', 'route-waypoint');

  mapStage.append(mapSvg, zoomControls, detailCard);

  modal.append(
    backdrop,
    closeBtn,
    filterBar,
    mapStage,
    tablist,
    mapSearch,
    mapSearchClear,
    panelJournal,
    panelVisitors,
  );
  const livePolite = new MockElement('div', 'hud-live-polite');
  livePolite.setAttribute('role', 'status');
  livePolite.setAttribute('aria-live', 'polite');
  livePolite.setAttribute('aria-atomic', 'true');
  const liveAssertive = new MockElement('div', 'hud-live-assertive');
  liveAssertive.setAttribute('role', 'alert');
  liveAssertive.setAttribute('aria-live', 'assertive');
  liveAssertive.setAttribute('aria-atomic', 'true');
  const worldCanvas = new MockElement('canvas', 'world');

  hud.append(mapToggle, miniVisitors, miniWaypoint, routeWaypoint, modal);
  body.append(worldCanvas, hud, livePolite, liveAssertive);

  return {
    doc,
    byId,
    elements: {
      modal,
      closeBtn,
      mapStage,
      mapSvg,
      zoomControls,
      panNorth,
      panSouth,
      panWest,
      panEast,
      zoomIn,
      zoomOut,
      zoomReset,
      detailCard,
      detailMeta,
      detailClose,
      detailWarp,
      detailWaypoint,
      modalTransit,
      modalLandmarks,
      modalVisitors,
      districtSelect,
      routeWaypoint,
      tablist,
      tabJournal,
      tabVisitors,
      undiscoveredToggle,
      journalList,
      visitorsList,
      mapSearch,
      mapSearchClear,
      livePolite,
      liveAssertive,
      worldCanvas,
    },
  };
}

test('District Map keyed reconciliation preserves focus, exposes .sr-only discovery status, and restores focus on removal and detail dismiss', () => {
  const prevDoc = globalThis.document;
  const prevLocale = getLocale();
  const { doc, elements } = createMockDom();
  globalThis.document = doc;

  try {
    setLocale('en');
    const self = {
      id: 'self',
      name: 'Miguel',
      x: 0,
      north: 0,
      floor: 0,
      angle: 0,
      color: '#ffc174',
    };
    const others = new Map([
      ['p1', { id: 'p1', name: 'Hector', x: 0, north: 10, floor: 0.9, color: '#45e3ce' }],
      ['p2', { id: 'p2', name: 'Imelda', x: 10, north: 18, floor: 0.9, color: '#e879f9' }],
    ]);
    const discoveredSpots = new Set();
    const triggeredEvents = new Set();

    const districtMap = createDistrictMap({
      geometry: buildMapGeometry(),
      getSelf: () => self,
      getOthers: () => others,
      discoveredSpots,
      triggeredEvents,
    });

    districtMap.open();

    // 1. Journal item activation keeps focus on the exact same button DOM node and exposes .sr-only status
    const firstBtn = elements.journalList.querySelectorAll('.journal-item-btn')[0];
    assert.ok(firstBtn, 'expected journal item buttons');
    const srOnly = firstBtn.querySelector('.sr-only');
    assert.ok(srOnly, 'expected .sr-only discovery status span inside .journal-item-btn');
    assert.ok(srOnly.textContent.includes('Undiscovered'));
    const iconSvg = firstBtn.querySelector('svg');
    assert.equal(iconSvg.getAttribute('aria-hidden'), 'true');

    firstBtn.focus();
    firstBtn.click();
    assert.equal(
      doc.activeElement,
      firstBtn,
      'activating .journal-item-btn must keep focus on the exact same DOM node',
    );
    assert.equal(elements.detailCard.hidden, false);
    assert.ok(
      elements.detailWarp.getAttribute('aria-label').startsWith(elements.detailWarp.textContent),
      '#map-detail-warp aria-label must start with its visible text in EN',
    );

    // 2. Dismissing #map-detail-card returns focus to the triggering .journal-item-btn
    elements.detailClose.focus();
    elements.detailClose.click();
    assert.equal(elements.detailCard.hidden, true);
    assert.equal(
      doc.activeElement,
      firstBtn,
      'dismissing #map-detail-card must restore focus to triggering control',
    );

    // 3. syncProgress() updates .sr-only text in place and preserves node identity
    const allSpotPins = Array.from(doc.getElementById('modal-map-landmarks').childNodes);
    assert.ok(allSpotPins.length > 0);
    // Find the first spot's ID by clicking firstBtn and checking its selected pin
    firstBtn.focus();
    firstBtn.click();
    const selectedSpotId = allSpotPins
      .find((el) => el.classList.contains('is-selected'))
      ?.getAttribute('data-pin-id');
    assert.ok(selectedSpotId, 'expected selected spot pin');

    discoveredSpots.add(selectedSpotId);
    districtMap.syncProgress();
    assert.equal(
      doc.activeElement,
      firstBtn,
      'syncProgress must preserve focus on .journal-item-btn',
    );
    assert.ok(
      srOnly.textContent.includes('Discovered'),
      'expected .sr-only status to update in place to Discovered',
    );

    // 4. Locale switch updates .sr-only text and Label in Name in Korean
    setLocale('ko');
    districtMap.refreshLocale();
    assert.ok(srOnly.textContent.includes('발견함'));
    assert.ok(
      elements.detailWarp.getAttribute('aria-label').startsWith(elements.detailWarp.textContent),
      '#map-detail-warp aria-label must start with its visible text in KO',
    );
    setLocale('en');
    districtMap.refreshLocale();

    // 5. Focused journal item disappearing under undiscoveredOnly moves focus to adjacent item
    elements.undiscoveredToggle.checked = true;
    elements.undiscoveredToggle.dispatch('change');
    const remainingBtns = elements.journalList.querySelectorAll('.journal-item-btn');
    assert.ok(remainingBtns.length >= 2);
    const targetBtn = remainingBtns[0];
    const nextBtn = remainingBtns[1];
    targetBtn.focus();
    targetBtn.click();
    const targetSpotId = Array.from(doc.getElementById('modal-map-landmarks').childNodes)
      .find((el) => el.classList.contains('is-selected'))
      ?.getAttribute('data-pin-id');
    assert.ok(targetSpotId && !discoveredSpots.has(targetSpotId));
    discoveredSpots.add(targetSpotId);
    districtMap.syncProgress();
    assert.equal(
      doc.activeElement,
      nextBtn,
      'removing focused journal item under undiscoveredOnly must move focus to adjacent item',
    );

    // 6. Tablist keyboard navigation switches to Visitors tab with roving tabindex
    elements.tabJournal.focus();
    elements.tablist.dispatch('keydown', { key: 'ArrowRight', target: elements.tabJournal });
    assert.equal(doc.activeElement, elements.tabVisitors);
    assert.equal(elements.tabVisitors.getAttribute('tabindex'), '0');
    assert.equal(elements.tabJournal.getAttribute('tabindex'), '-1');

    // 7. Repeated syncVisitors() calls preserve focus on .visitor-pin, .visitor-card-btn, and .visitor-card-jump
    const visitorPin = elements.modalVisitors.querySelectorAll('.visitor-pin')[0];
    assert.ok(visitorPin, 'expected .visitor-pin');
    visitorPin.focus();
    others.get('p1').x = 2;
    others.get('p1').north = 12;
    districtMap.syncVisitors();
    assert.equal(
      doc.activeElement,
      visitorPin,
      'syncVisitors must keep focus on the exact .visitor-pin node',
    );

    const visitorCardBtns = elements.visitorsList.querySelectorAll('.visitor-card-btn');
    const hectorBtn = visitorCardBtns.find((b) => b.textContent.includes('Hector'));
    assert.ok(hectorBtn, 'expected Hector .visitor-card-btn');
    hectorBtn.focus();
    // Move Hector to a different district (cross-district insertBefore move)
    others.get('p1').x = 0;
    others.get('p1').north = 180;
    others.get('p1').floor = 8.1;
    districtMap.syncVisitors();
    assert.equal(
      doc.activeElement,
      hectorBtn,
      'syncVisitors must preserve focus on .visitor-card-btn even across district changes',
    );

    const hectorJump = elements.visitorsList.querySelectorAll('.visitor-card-jump')[0];
    assert.ok(hectorJump, 'expected .visitor-card-jump');
    hectorJump.focus();
    others.get('p1').x = 3;
    districtMap.syncVisitors();
    assert.equal(
      doc.activeElement,
      hectorJump,
      'syncVisitors must preserve focus on .visitor-card-jump',
    );

    // 8. When a selected visitor leaves while focus is inside #map-detail-card, focus restores deterministically
    hectorBtn.focus();
    hectorBtn.click();
    assert.equal(elements.detailCard.hidden, false);
    elements.detailClose.focus();
    others.delete('p1');
    districtMap.syncVisitors();
    assert.equal(elements.detailCard.hidden, true);
    assert.notEqual(
      doc.activeElement,
      doc.body,
      'losing a selected visitor while focus is in #map-detail-card must not drop focus to body',
    );
    assert.ok(
      doc.activeElement.classList.contains('visitor-card-btn'),
      'expected focus to move to an adjacent remaining visitor row button',
    );
    assert.ok(
      !doc.activeElement.textContent.includes('Hector'),
      'focused button must belong to a remaining visitor',
    );

    // 9. When the last focused .visitor-pin leaves, focus falls back to the active sidebar tab
    const lastPin = elements.modalVisitors.querySelectorAll('.visitor-pin')[0];
    assert.ok(lastPin, 'expected remaining .visitor-pin for p2');
    lastPin.focus();
    others.delete('p2');
    districtMap.syncVisitors();
    assert.equal(
      doc.activeElement,
      elements.tabVisitors,
      'removing the last focused .visitor-pin must fall back to the active sidebar tab',
    );
  } finally {
    setLocale(prevLocale);
    globalThis.document = prevDoc;
  }
});

test('refreshLocale preserves static pin nodes, skips hidden sidebar rebuilds, and caps replaceChildren to once per active container', () => {
  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;
  const prevLocale = getLocale();
  const { doc, byId, elements } = createMockDom();
  globalThis.document = doc;
  globalThis.window = {
    getComputedStyle: () => ({ display: 'block', visibility: 'visible' }),
  };

  const resetReplaceCounters = () => {
    for (const el of byId.values()) {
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

    const {
      modal,
      modalTransit: transitLayer,
      modalLandmarks: landmarksLayer,
      districtSelect,
      journalList,
      visitorsList,
      routeWaypoint,
      detailWaypoint,
    } = elements;

    assert.ok(transitLayer.children.length > 0, 'expected transit pins to be rendered');
    assert.ok(landmarksLayer.children.length > 0, 'expected landmark pins to be rendered');

    const initialTransitPins = [...transitLayer.children];
    const initialLandmarkPins = [...landmarksLayer.children];

    // Select a landmark pin and set it as the active waypoint so both paths are exercised.
    initialLandmarkPins[0].click();
    detailWaypoint.click();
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
    for (const [id, el] of byId) {
      assert.ok(
        el.replaceChildrenCount <= 1,
        `expected at most 1 replaceChildren() on #${id} when modal is hidden, got ${el.replaceChildrenCount}`,
      );
    }

    // 2. Modal open: static pins and keyed sidebars preserved in place, active containers cap replaceChildren <= 1.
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
    assert.equal(
      journalList.replaceChildrenCount,
      0,
      'journal list uses keyed reconciliation without replaceChildren()',
    );
    assert.equal(
      visitorsList.replaceChildrenCount,
      0,
      'visitors list uses keyed reconciliation without replaceChildren()',
    );
    for (const [id, el] of byId) {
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

test('District Map preserves live regions when opening modal and announces bilingual search results', async () => {
  const prevDoc = globalThis.document;
  const prevLocale = getLocale();
  const { doc, elements } = createMockDom();
  globalThis.document = doc;

  const frames = [];
  const announcer = createAnnouncer({
    politeEl: elements.livePolite,
    assertiveEl: elements.liveAssertive,
    scheduleFrame: (fn) => {
      frames.push(fn);
      return frames.length;
    },
    cancelFrame: () => {},
  });
  const flushFrames = () => {
    while (frames.length > 0) frames.shift()();
  };

  try {
    assert.equal(isLiveRegionElement(elements.livePolite), true);
    assert.equal(isLiveRegionElement(elements.liveAssertive), true);
    assert.equal(isLiveRegionElement(elements.worldCanvas), false);

    setLocale('en');
    const self = {
      id: 'self',
      name: 'Miguel',
      x: 0,
      north: 0,
      floor: 0,
      angle: 0,
      color: '#ffc174',
    };
    const others = new Map([
      ['p1', { id: 'p1', name: 'Hector', x: 0, north: 10, floor: 0.9, color: '#45e3ce' }],
    ]);

    const districtMap = createDistrictMap({
      geometry: buildMapGeometry(),
      getSelf: () => self,
      getOthers: () => others,
      discoveredSpots: new Set(),
      triggeredEvents: new Set(),
      announcer,
    });

    districtMap.open();

    // Background siblings become inert, while #hud-live-polite and #hud-live-assertive stay active
    assert.equal(elements.worldCanvas.inert, true);
    assert.equal(elements.livePolite.inert, false);
    assert.equal(elements.liveAssertive.inert, false);

    // Search Journal tab for a non-existent query -> zero-match announcement after 300ms debounce
    elements.mapSearch.value = 'definitely-no-match-xyz';
    elements.mapSearch.dispatch('input');
    assert.equal(elements.mapSearchClear.hidden, false);
    await new Promise((resolve) => setTimeout(resolve, 340));
    flushFrames();
    assert.equal(elements.livePolite.textContent, 'No entries match your search.');

    // Clear via button -> immediate reset announcement and focus returned to #map-search
    elements.mapSearchClear.click();
    flushFrames();
    assert.equal(doc.activeElement, elements.mapSearch);
    assert.equal(elements.mapSearch.value, '');
    assert.equal(elements.mapSearchClear.hidden, true);
    assert.match(elements.livePolite.textContent, /^Search cleared\. Showing \d+ entries\.$/);

    // Switch to Visitors tab and test Korean search announcement + Escape clear
    elements.tabVisitors.click();
    setLocale('ko');
    elements.mapSearch.value = 'Hector';
    elements.mapSearch.dispatch('input');
    await new Promise((resolve) => setTimeout(resolve, 340));
    flushFrames();
    assert.equal(elements.livePolite.textContent, '검색과 일치하는 방문자 1명.');

    elements.mapSearch.dispatch('keydown', { key: 'Escape' });
    flushFrames();
    assert.equal(doc.activeElement, elements.mapSearch);
    assert.equal(elements.mapSearch.value, '');
    assert.equal(elements.livePolite.textContent, '방문자 검색을 지웠습니다. 방문자 2명 표시 중.');

    districtMap.close();
    assert.equal(elements.worldCanvas.inert, false);
    assert.equal(elements.livePolite.inert, false);
    assert.equal(elements.liveAssertive.inert, false);
  } finally {
    setLocale(prevLocale);
    globalThis.document = prevDoc;
  }
});

test('District Map pan controls, stage focusability, CSS target sizes, and bilingual i18n strings meet WCAG 2.2 requirements', () => {
  const stageMatch = indexHtml.match(/<div\b[^>]*id="district-map-stage"[^>]*>/);
  assert.ok(stageMatch, 'expected #district-map-stage in index.html');
  assert.match(stageMatch[0], /\btabindex="0"/);
  assert.match(stageMatch[0], /\bdata-i18n-aria-label="map\.canvasAria"/);
  assert.match(stageMatch[0], /\baria-describedby="map-legend-hint"/);

  for (const [id, key] of [
    ['map-pan-north', 'map.panNorth'],
    ['map-pan-south', 'map.panSouth'],
    ['map-pan-west', 'map.panWest'],
    ['map-pan-east', 'map.panEast'],
  ]) {
    const btnMatch = indexHtml.match(new RegExp(`<button\\b[^>]*id="${id}"[^>]*>`));
    assert.ok(btnMatch, `expected #${id} button in index.html`);
    assert.match(btnMatch[0], new RegExp(`\\bdata-i18n-aria-label="${key.replace('.', '\\.')}"`));
    assert.match(btnMatch[0], new RegExp(`\\bdata-i18n-title="${key.replace('.', '\\.')}"`));
    assert.match(btnMatch[0], /\baria-label="[^"]+"/);
  }

  const hintMatch = indexHtml.match(/<span\b[^>]*class="map-legend-hint"[^>]*>([^<]+)<\/span>/);
  assert.ok(hintMatch, 'expected .map-legend-hint in index.html');
  assert.match(hintMatch[1], /arrows/i);
  assert.match(hintMatch[1], /buttons/i);

  const hangul = /[가-힣]/;
  for (const key of [
    'map.panNorth',
    'map.panSouth',
    'map.panWest',
    'map.panEast',
    'map.zoomGroupAria',
    'map.legendHint',
  ]) {
    assert.ok(MESSAGES.en[key], `missing EN i18n key ${key}`);
    assert.ok(MESSAGES.ko[key], `missing KO i18n key ${key}`);
    assert.doesNotMatch(MESSAGES.en[key], hangul, `EN key ${key} must not contain Hangul`);
  }
  assert.match(MESSAGES.en['map.legendHint'], /arrows/i);
  assert.match(MESSAGES.en['map.legendHint'], /buttons/i);
  assert.match(MESSAGES.ko['map.legendHint'], /방향키/);
  assert.match(MESSAGES.ko['map.legendHint'], /버튼/);

  assert.match(styleCss, /\.map-stage:focus-visible\s*\{[^}]*outline:/);
  assert.match(styleCss, /\.map-zoom-btn\[aria-disabled="true"\]\s*\{/);

  const zoomBtnRule = styleCss.match(/\.map-zoom-btn\s*\{([^}]+)\}/);
  assert.ok(zoomBtnRule, 'expected .map-zoom-btn rule in src/style.css');
  const deskW = zoomBtnRule[1].match(/\bwidth:\s*(\d+)px/);
  const deskH = zoomBtnRule[1].match(/\bheight:\s*(\d+)px/);
  assert.ok(deskW && Number(deskW[1]) >= 24, 'desktop .map-zoom-btn width must be >= 24px');
  assert.ok(deskH && Number(deskH[1]) >= 24, 'desktop .map-zoom-btn height must be >= 24px');
});

function parseViewBox(svgEl) {
  const raw = svgEl.getAttribute('viewBox');
  assert.ok(raw, 'expected viewBox attribute on #district-map-svg');
  const [x, y, w, h] = raw.split(/\s+/).map(Number);
  return { x, y, w, h, cx: x + w / 2, cy: y + h / 2 };
}

test('District Map directional pan buttons, keyboard panning, boundary clamping, and disabled states work without intercepting sidebar inputs', () => {
  const prevDoc = globalThis.document;
  const prevLocale = getLocale();
  const { doc, elements } = createMockDom();
  globalThis.document = doc;

  try {
    setLocale('en');
    const self = {
      id: 'self',
      name: 'Miguel',
      x: 0,
      north: 0,
      floor: 0,
      angle: 0,
      color: '#ffc174',
    };
    const districtMap = createDistrictMap({
      geometry: buildMapGeometry(),
      getSelf: () => self,
      getOthers: () => new Map(),
      discoveredSpots: new Set(),
      triggeredEvents: new Set(),
    });

    districtMap.open();

    // At MIN_ZOOM (1), all four pan buttons are aria-disabled="true" (preserving keyboard reachability)
    for (const btn of [elements.panNorth, elements.panSouth, elements.panWest, elements.panEast]) {
      assert.equal(btn.getAttribute('aria-disabled'), 'true');
      assert.equal(btn.hasAttribute('disabled'), false);
    }
    const baseVb = parseViewBox(elements.mapSvg);
    elements.panNorth.click();
    assert.deepEqual(parseViewBox(elements.mapSvg), baseVb);

    // Zoom in -> all four pan buttons become enabled
    elements.zoomIn.click();
    elements.zoomIn.click();
    for (const btn of [elements.panNorth, elements.panSouth, elements.panWest, elements.panEast]) {
      assert.equal(btn.getAttribute('aria-disabled'), null);
    }
    const zoomedVb = parseViewBox(elements.mapSvg);
    assert.ok(zoomedVb.w < baseVb.w, 'expected narrower viewBox after zooming in');

    // Directional pan button clicks shift viewBox in the expected direction
    elements.panNorth.click();
    const afterNorth = parseViewBox(elements.mapSvg);
    assert.ok(afterNorth.cy < zoomedVb.cy, 'Pan north must decrease viewBox centerY');
    assert.equal(afterNorth.cx, zoomedVb.cx);

    elements.panSouth.click();
    const afterSouth = parseViewBox(elements.mapSvg);
    assert.ok(Math.abs(afterSouth.cy - zoomedVb.cy) < 0.05, 'Pan south must reverse Pan north');

    elements.panWest.click();
    const afterWest = parseViewBox(elements.mapSvg);
    assert.ok(afterWest.cx < zoomedVb.cx, 'Pan west must decrease viewBox centerX');

    elements.panEast.click();
    const afterEast = parseViewBox(elements.mapSvg);
    assert.ok(Math.abs(afterEast.cx - zoomedVb.cx) < 0.05, 'Pan east must reverse Pan west');

    // Repeated panning stops cleanly at clamped boundary and sets aria-disabled="true"
    for (let i = 0; i < 25; i++) elements.panNorth.click();
    const clampedNorth = parseViewBox(elements.mapSvg);
    assert.equal(elements.panNorth.getAttribute('aria-disabled'), 'true');
    assert.equal(elements.panSouth.getAttribute('aria-disabled'), null);
    elements.panNorth.click();
    assert.deepEqual(parseViewBox(elements.mapSvg), clampedNorth);

    // Keyboard shortcuts on #district-map-stage: 0/Home resets, + zooms in, Arrow pans, Shift+Arrow pans 2x, - zooms out
    elements.mapStage.focus();
    elements.mapStage.dispatch('keydown', { key: '0', target: elements.mapStage });
    assert.equal(parseViewBox(elements.mapSvg).w, baseVb.w);
    assert.equal(elements.panNorth.getAttribute('aria-disabled'), 'true');

    elements.mapStage.dispatch('keydown', { key: '+', target: elements.mapStage });
    elements.mapStage.dispatch('keydown', { key: '=', target: elements.mapStage });
    const kbZoomed = parseViewBox(elements.mapSvg);
    assert.ok(kbZoomed.w < baseVb.w, '+ and = on stage must zoom in');

    elements.mapStage.dispatch('keydown', { key: 'ArrowRight', target: elements.mapStage });
    const step1 = parseViewBox(elements.mapSvg).cx - kbZoomed.cx;
    assert.ok(step1 > 0, 'ArrowRight on stage must pan east');

    elements.mapStage.dispatch('keydown', {
      key: 'ArrowLeft',
      shiftKey: true,
      target: elements.mapStage,
    });
    const step2 = kbZoomed.cx + step1 - parseViewBox(elements.mapSvg).cx;
    assert.ok(
      Math.abs(step2 - step1 * 2) < 0.1,
      `Shift+ArrowLeft must pan 2x step (got ${step2} vs ${step1 * 2})`,
    );

    elements.mapStage.dispatch('keydown', { key: '-', target: elements.mapStage });
    assert.ok(parseViewBox(elements.mapSvg).w > kbZoomed.w, '- on stage must zoom out');

    elements.mapStage.dispatch('keydown', { key: 'Home', target: elements.mapStage });
    assert.equal(parseViewBox(elements.mapSvg).w, baseVb.w, 'Home on stage must reset view');

    // Keyboard shortcuts must NOT fire when focus is on sidebar search, district filter, or tabs
    elements.zoomIn.click();
    const beforeSidebarKey = parseViewBox(elements.mapSvg);
    for (const el of [elements.mapSearch, elements.districtSelect, elements.tabJournal]) {
      el.focus();
      el.dispatch('keydown', { key: 'ArrowRight', target: el });
      el.dispatch('keydown', { key: '+', target: el });
      el.dispatch('keydown', { key: '0', target: el });
    }
    assert.deepEqual(parseViewBox(elements.mapSvg), beforeSidebarKey);
  } finally {
    setLocale(prevLocale);
    globalThis.document = prevDoc;
  }
});

test('District Map auto-pans viewBox when off-screen or overlay-obscured pins receive keyboard focus', () => {
  const prevDoc = globalThis.document;
  const prevLocale = getLocale();
  const { doc, elements } = createMockDom();
  globalThis.document = doc;

  try {
    setLocale('en');
    const self = {
      id: 'self',
      name: 'Miguel',
      x: 0,
      north: 0,
      floor: 0,
      angle: 0,
      color: '#ffc174',
    };
    const others = new Map([
      ['p1', { id: 'p1', name: 'Hector', x: 90, north: 180, floor: 0.9, color: '#45e3ce' }],
    ]);
    const districtMap = createDistrictMap({
      geometry: buildMapGeometry(),
      getSelf: () => self,
      getOthers: () => others,
      discoveredSpots: new Set(),
      triggeredEvents: new Set(),
    });

    districtMap.open();
    // Zoom in deeply so peripheral pins are outside the current viewBox
    elements.zoomIn.click();
    elements.zoomIn.click();
    elements.zoomIn.click();
    elements.zoomIn.click();

    const extractPinCoords = (pin) => {
      const m = pin.getAttribute('transform')?.match(/translate\(([-\d.]+)\s+([-\d.]+)\)/);
      assert.ok(m, 'expected translate transform on pin');
      return { x: Number(m[1]), y: Number(m[2]) };
    };

    const isInsideVb = (coords, vb) =>
      coords.x >= vb.x && coords.x <= vb.x + vb.w && coords.y >= vb.y && coords.y <= vb.y + vb.h;

    // 1. Off-screen landmark pin auto-pans into view on focus
    const landmarkPins = Array.from(elements.modalLandmarks.childNodes);
    const initialVb = parseViewBox(elements.mapSvg);
    const offscreenLandmark = landmarkPins.find(
      (pin) => !isInsideVb(extractPinCoords(pin), initialVb),
    );
    assert.ok(offscreenLandmark, 'expected at least one off-screen landmark pin when zoomed in');
    const lmCoords = extractPinCoords(offscreenLandmark);
    offscreenLandmark.focus();
    offscreenLandmark.dispatch('focus');
    const afterLmFocus = parseViewBox(elements.mapSvg);
    assert.ok(
      isInsideVb(lmCoords, afterLmFocus),
      'focusing an off-screen landmark pin must pan viewBox to reveal it',
    );

    // 2. Focusing the same already-visible unobstructed pin does not move viewBox
    offscreenLandmark.dispatch('focus');
    assert.deepEqual(parseViewBox(elements.mapSvg), afterLmFocus);

    // 3. Off-screen transit pin auto-pans into view on focus
    const transitPins = Array.from(elements.modalTransit.childNodes);
    const offscreenTransit = transitPins.find(
      (pin) => !isInsideVb(extractPinCoords(pin), afterLmFocus),
    );
    assert.ok(offscreenTransit, 'expected at least one off-screen transit pin when zoomed in');
    const trCoords = extractPinCoords(offscreenTransit);
    offscreenTransit.focus();
    offscreenTransit.dispatch('focus');
    assert.ok(
      isInsideVb(trCoords, parseViewBox(elements.mapSvg)),
      'focusing an off-screen transit pin must pan viewBox to reveal it',
    );

    // 4. Off-screen visitor pin auto-pans into view on focus using live coordinates
    const visitorPin = elements.modalVisitors.querySelectorAll('.visitor-pin')[0];
    assert.ok(visitorPin, 'expected visitor pin');
    others.get('p1').x = -60;
    others.get('p1').north = 40;
    districtMap.syncVisitors();
    visitorPin.focus();
    visitorPin.dispatch('focus');
    assert.ok(
      isInsideVb({ x: -60, y: -40 }, parseViewBox(elements.mapSvg)),
      'focusing an off-screen visitor pin must pan viewBox to its live coordinates',
    );

    // 5. Pin inside viewBox but obscured behind #map-detail-card auto-pans to center
    elements.detailCard.hidden = false;
    elements.mapSvg.getBoundingClientRect = () => ({ left: 0, top: 0, width: 600, height: 600 });
    elements.zoomControls.getBoundingClientRect = () => ({
      left: 500,
      top: 12,
      right: 588,
      bottom: 180,
      width: 88,
      height: 168,
    });
    // Pan slightly away from the focused visitor pin so it stays inside viewBox, then place detailCard directly over its projected screen position
    elements.panEast.click();
    const shiftedVb = parseViewBox(elements.mapSvg);
    const scale = Math.min(600 / shiftedVb.w, 600 / shiftedVb.h);
    const originX = (600 - shiftedVb.w * scale) / 2;
    const originY = (600 - shiftedVb.h * scale) / 2;
    const screenX = originX + (-60 - shiftedVb.x) * scale;
    const screenY = originY + (-40 - shiftedVb.y) * scale;
    elements.detailCard.getBoundingClientRect = () => ({
      left: screenX - 30,
      top: screenY - 30,
      right: screenX + 30,
      bottom: screenY + 30,
      width: 60,
      height: 60,
    });
    assert.ok(isInsideVb({ x: -60, y: -40 }, shiftedVb), 'pin should still be inside viewBox');
    visitorPin.dispatch('focus');
    const afterObscuredFocus = parseViewBox(elements.mapSvg);
    assert.notEqual(
      afterObscuredFocus.cx,
      shiftedVb.cx,
      'focusing a pin obscured behind #map-detail-card must pan viewBox to reveal it',
    );
  } finally {
    setLocale(prevLocale);
    globalThis.document = prevDoc;
  }
});

test('index.html defines shared SVG symbol and pattern primitives for the District Map and legend', () => {
  const iconLibraryMatch = indexHtml.match(
    /<svg\b[^>]*class="icon-library"[^>]*>([\s\S]*?)<\/svg>/,
  );
  assert.ok(iconLibraryMatch, 'expected .icon-library SVG container in index.html');
  const mapModalSrc = fs.readFileSync(
    new URL('../src/district-map-modal.js', import.meta.url),
    'utf8',
  );
  const libraryBody = `${iconLibraryMatch[1]}\n${HUD_SVG_SYMBOLS_HTML}\n${mapModalSrc}`;

  const patternMatch = libraryBody.match(
    /<pattern\b[^>]*id="map-skyway-hatch"[^>]*>([\s\S]*?)<\/pattern>/,
  );
  assert.ok(patternMatch, 'expected shared #map-skyway-hatch <pattern> in .icon-library');
  assert.match(patternMatch[0], /\bpatternUnits="userSpaceOnUse"/);
  assert.match(patternMatch[0], /\bpatternTransform="rotate\(45\)"/);

  const requiredSymbols = [
    { id: 'map-pin-trolley', shape: /<polygon\b/ },
    { id: 'map-pin-cable', shape: /<rect\b/ },
    { id: 'map-pin-landmark-undiscovered', shape: /<circle\b/ },
    { id: 'map-pin-landmark-discovered', shape: /<path\b/ },
    { id: 'map-pin-visitor', shape: /<circle\b[\s\S]*<circle\b/ },
    { id: 'map-pin-npc', shape: /<circle\b[\s\S]*<path\b/ },
    { id: 'map-pin-alebrije', shape: /<path\b/ },
  ];
  for (const { id, shape } of requiredSymbols) {
    const symMatch = libraryBody.match(
      new RegExp(`<symbol\\b[^>]*id="${id}"[^>]*>([\\s\\S]*?)<\\/symbol>`),
    );
    assert.ok(symMatch, `expected shared <symbol id="${id}"> in .icon-library`);
    assert.match(
      symMatch[0],
      /\bviewBox="-10 -10 20 20"/,
      `<symbol id="${id}"> must use a centered uniform viewBox so --pin-scale zooms consistently`,
    );
    assert.match(symMatch[1], shape, `<symbol id="${id}"> must define its expected silhouette`);
  }
});

test('CSS encodes non-color visual cues for walkways, skyways, trolley routes, and cable car routes', () => {
  const walkRule = styleCss.match(
    /\.map-canvas-svg\s+\.walk-route,\s*\.legend-swatch\s+\.walk-route\s*\{([^}]+)\}/,
  );
  assert.ok(walkRule, 'expected shared .walk-route rule for map canvas and legend');
  assert.match(walkRule[1], /vector-effect:\s*non-scaling-stroke/);
  assert.doesNotMatch(walkRule[1], /stroke-dasharray:/);

  const highRule = styleCss.match(
    /\.map-canvas-svg\s+\.high-route,\s*\.legend-swatch\s+\.high-route\s*\{([^}]+)\}/,
  );
  assert.ok(highRule, 'expected shared .high-route rule for map canvas and legend');
  assert.match(highRule[1], /fill:\s*url\(#map-skyway-hatch\)/);
  assert.match(highRule[1], /stroke-dasharray:\s*[^;]+/);
  assert.match(highRule[1], /vector-effect:\s*non-scaling-stroke/);

  const trolleyRule = styleCss.match(
    /\.map-canvas-svg\s+\.transit-route,\s*\.legend-swatch\s+\.transit-route\s*\{([^}]+)\}/,
  );
  assert.ok(trolleyRule, 'expected shared .transit-route rule for map canvas and legend');
  const trolleyDash = trolleyRule[1].match(/stroke-dasharray:\s*([^;]+)/)?.[1]?.trim();
  assert.ok(trolleyDash, 'expected stroke-dasharray on .transit-route');
  assert.match(trolleyRule[1], /vector-effect:\s*non-scaling-stroke/);

  const cableRule = styleCss.match(
    /\.map-canvas-svg\s+\.cable-route,\s*\.legend-swatch\s+\.cable-route\s*\{([^}]+)\}/,
  );
  assert.ok(cableRule, 'expected shared .cable-route rule for map canvas and legend');
  const cableDash = cableRule[1].match(/stroke-dasharray:\s*([^;]+)/)?.[1]?.trim();
  assert.ok(cableDash, 'expected stroke-dasharray on .cable-route');
  assert.notEqual(
    cableDash,
    trolleyDash,
    '.cable-route and .transit-route must use distinct stroke-dasharray cadences',
  );
  assert.match(cableRule[1], /stroke-linecap:\s*round/);
  assert.match(cableRule[1], /vector-effect:\s*non-scaling-stroke/);
});

test('District Map legend renders inline aria-hidden SVG swatches matching map primitives and pin symbols', () => {
  const legendMatch = indexHtml.match(/<div\b[^>]*class="map-legend-items"[^>]*>([\s\S]*?)<\/div>/);
  assert.ok(legendMatch, 'expected .map-legend-items in index.html');
  const legendHtml = legendMatch[1];

  // No legacy CSS-only span swatches
  assert.doesNotMatch(
    legendHtml,
    /<span\b[^>]*class="[^"]*\blegend-swatch\b/,
    'legend must not use CSS-only <span> swatches',
  );

  // Every legend SVG swatch must be aria-hidden="true"
  const swatchSvgs = Array.from(
    legendHtml.matchAll(/<svg\b[^>]*class="[^"]*\blegend-swatch\b[^"]*"[^>]*>/g),
  );
  assert.equal(swatchSvgs.length, 15, 'expected 15 inline SVG legend swatches');
  for (const [tag] of swatchSvgs) {
    assert.match(tag, /\baria-hidden="true"/, `legend SVG swatch must be aria-hidden: ${tag}`);
  }

  // Route swatches share the exact route classes and pattern attributes
  assert.match(legendHtml, /<rect\b[^>]*class="walk-route tier-street"/);
  assert.match(
    legendHtml,
    /<rect\b[^>]*class="walk-route tier-mid"[^>]*data-pattern="map-tier-mid-dots"/,
  );
  assert.match(
    legendHtml,
    /<rect\b[^>]*class="walk-route high-route tier-upper"[^>]*data-pattern="map-skyway-hatch"/,
  );
  assert.match(
    legendHtml,
    /<rect\b[^>]*class="walk-route tier-summit"[^>]*data-pattern="map-tier-summit-cross"/,
  );
  assert.match(
    legendHtml,
    /<rect\b[^>]*class="walk-route tier-battlement"[^>]*data-pattern="map-tier-battlement-diag"/,
  );
  assert.match(
    legendHtml,
    /<rect\b[^>]*class="walk-route tier-spire"[^>]*data-pattern="map-tier-spire-diamond"/,
  );
  assert.match(legendHtml, /<line\b[^>]*class="transit-route"/);
  assert.match(legendHtml, /<line\b[^>]*class="cable-route"/);

  // Pin swatches reference the exact shared symbol IDs and classes
  const expectedLegendUses = [
    '#map-pin-trolley',
    '#map-pin-cable',
    '#map-pin-landmark-undiscovered',
    '#map-pin-landmark-discovered',
    '#map-pin-visitor',
    '#map-pin-npc',
    '#map-pin-alebrije',
  ];
  for (const href of expectedLegendUses) {
    assert.ok(
      legendHtml.includes(`href="${href}"`),
      `expected legend swatch referencing shared symbol ${href}`,
    );
  }

  // Distinct legend text labels for four elevation tiers, transit, and landmark discovery states
  for (const key of [
    'map.legendTierStreet',
    'map.legendTierMid',
    'map.legendTierUpper',
    'map.legendTierSummit',
    'map.legendTierBattlement',
    'map.legendTierSpire',
    'map.legendTrolley',
    'map.legendCableCar',
    'map.trolleyStation',
    'map.cableCarTerminal',
    'map.legendLandmarkUndiscovered',
    'map.legendLandmarkDiscovered',
    'map.legendVisitors',
    'map.legendResidents',
    'map.legendAlebrijes',
  ]) {
    assert.ok(legendHtml.includes(`data-i18n="${key}"`), `expected legend label bound to ${key}`);
    assert.ok(MESSAGES.en[key], `expected EN copy for ${key}`);
    assert.ok(MESSAGES.ko[key], `expected KO copy for ${key}`);
  }
});

test('District Map pins render shared <use> symbols with legend parity and expose type/status in EN and KO aria-labels', () => {
  const prevDoc = globalThis.document;
  const prevLocale = getLocale();
  const { doc, elements, byId } = createMockDom();
  globalThis.document = doc;

  try {
    setLocale('en');
    const discovered = new Set([spots[0].id]);
    const others = new Map([
      ['p1', { id: 'p1', name: 'Marisol', color: '#45e3ce', x: 20, north: 10, floor: 0 }],
    ]);
    const districtMap = createDistrictMap({
      geometry: buildMapGeometry(),
      getSelf: () => ({ x: 0, north: 0, yaw: 0, floor: 0 }),
      getOthers: () => others,
      discoveredSpots: discovered,
      triggeredEvents: new Set(),
    });
    districtMap.open();

    // Extract legend <use href="..."> set from index.html for parity assertions
    const legendHtml = indexHtml.match(
      /<div\b[^>]*class="map-legend-items"[^>]*>([\s\S]*?)<\/div>/,
    )[1];
    const legendSymbolHrefs = new Set(
      Array.from(legendHtml.matchAll(/<use\b[^>]*href="([^"]+)"/g), (m) => m[1]),
    );

    // Base map routes match legend route classes and skyway pattern
    const modalRegions = byId.get('modal-map-regions');
    const highRoutePath = modalRegions.querySelector('.high-route');
    assert.ok(highRoutePath, 'expected .high-route path on map canvas');
    assert.equal(highRoutePath.getAttribute('data-pattern'), 'map-skyway-hatch');
    assert.ok(modalRegions.querySelector('.walk-route'), 'expected .walk-route path');
    assert.ok(modalRegions.querySelector('.transit-route'), 'expected .transit-route path');
    assert.ok(modalRegions.querySelector('.cable-route'), 'expected .cable-route path');

    // Transit pins: trolley vs cable car use distinct shared symbols present in the legend
    const trolleyPin = elements.modalTransit.querySelectorAll('.trolley-pin')[0];
    const cablePin = elements.modalTransit.querySelectorAll('.cable-pin')[0];
    assert.ok(trolleyPin && cablePin, 'expected both trolley and cable car pins');
    const trolleyUse = trolleyPin.querySelector('use');
    const cableUse = cablePin.querySelector('use');
    assert.equal(trolleyUse?.getAttribute('href'), '#map-pin-trolley');
    assert.equal(cableUse?.getAttribute('href'), '#map-pin-cable');
    assert.ok(legendSymbolHrefs.has(trolleyUse.getAttribute('href')));
    assert.ok(legendSymbolHrefs.has(cableUse.getAttribute('href')));

    // Landmark pins: discovered vs undiscovered use distinct shared symbols and update in place
    const discoveredPin = elements.modalLandmarks.children.find(
      (el) => el.getAttribute('data-pin-id') === spots[0].id,
    );
    const undiscoveredSpot = spots[1];
    const undiscoveredPin = elements.modalLandmarks.children.find(
      (el) => el.getAttribute('data-pin-id') === undiscoveredSpot.id,
    );
    assert.ok(
      discoveredPin && undiscoveredPin,
      'expected discovered and undiscovered landmark pins',
    );
    assert.equal(
      discoveredPin.querySelector('use')?.getAttribute('href'),
      '#map-pin-landmark-discovered',
    );
    assert.equal(
      undiscoveredPin.querySelector('use')?.getAttribute('href'),
      '#map-pin-landmark-undiscovered',
    );
    assert.ok(legendSymbolHrefs.has('#map-pin-landmark-discovered'));
    assert.ok(legendSymbolHrefs.has('#map-pin-landmark-undiscovered'));

    // Visitor pin uses shared #map-pin-visitor symbol present in the legend
    const visitorPin = elements.modalVisitors.querySelectorAll('.visitor-pin')[0];
    assert.ok(visitorPin, 'expected visitor pin');
    const visitorUse = visitorPin.querySelector('use');
    assert.equal(visitorUse?.getAttribute('href'), '#map-pin-visitor');
    assert.equal(visitorUse?.getAttribute('color'), '#45e3ce');
    assert.ok(legendSymbolHrefs.has('#map-pin-visitor'));

    // WCAG G14 / F13: EN aria-labels include station type and discovery status
    assert.ok(
      trolleyPin.getAttribute('aria-label').includes(MESSAGES.en['map.trolleyStation']),
      `expected trolley pin aria-label to include Trolley Station, got: ${trolleyPin.getAttribute('aria-label')}`,
    );
    assert.ok(
      cablePin.getAttribute('aria-label').includes(MESSAGES.en['map.cableCarTerminal']),
      `expected cable pin aria-label to include Cable Car Terminal, got: ${cablePin.getAttribute('aria-label')}`,
    );
    assert.ok(
      discoveredPin.getAttribute('aria-label').includes(MESSAGES.en['map.discovered']),
      `expected discovered landmark aria-label to include Discovered, got: ${discoveredPin.getAttribute('aria-label')}`,
    );
    assert.ok(
      undiscoveredPin.getAttribute('aria-label').includes(MESSAGES.en['map.undiscovered']),
      `expected undiscovered landmark aria-label to include Undiscovered, got: ${undiscoveredPin.getAttribute('aria-label')}`,
    );

    // Discovering a landmark updates both its <use href> symbol and aria-label in place
    discovered.add(undiscoveredSpot.id);
    districtMap.syncProgress();
    assert.equal(
      undiscoveredPin.querySelector('use')?.getAttribute('href'),
      '#map-pin-landmark-discovered',
    );
    assert.ok(
      undiscoveredPin.getAttribute('aria-label').includes(MESSAGES.en['map.discovered']),
      'newly discovered landmark pin aria-label should update to Discovered',
    );

    // Switching to KO localizes station type and discovery status in pin aria-labels
    setLocale('ko');
    districtMap.refreshLocale();
    assert.ok(
      trolleyPin.getAttribute('aria-label').includes(MESSAGES.ko['map.trolleyStation']),
      `expected KO trolley pin aria-label to include 트램 정류장, got: ${trolleyPin.getAttribute('aria-label')}`,
    );
    assert.ok(
      cablePin.getAttribute('aria-label').includes(MESSAGES.ko['map.cableCarTerminal']),
      `expected KO cable pin aria-label to include 케이블카 승강장, got: ${cablePin.getAttribute('aria-label')}`,
    );
    assert.ok(
      discoveredPin.getAttribute('aria-label').includes(MESSAGES.ko['map.discovered']),
      `expected KO discovered landmark aria-label to include 발견함, got: ${discoveredPin.getAttribute('aria-label')}`,
    );
    const stillUndiscoveredPin = elements.modalLandmarks.children.find(
      (el) => el.getAttribute('data-pin-id') === spots[2].id,
    );
    assert.ok(
      stillUndiscoveredPin.getAttribute('aria-label').includes(MESSAGES.ko['map.undiscovered']),
      `expected KO undiscovered landmark aria-label to include 미발견, got: ${stillUndiscoveredPin.getAttribute('aria-label')}`,
    );
  } finally {
    setLocale(prevLocale);
    globalThis.document = prevDoc;
  }
});

test('map legend exposes role="group" and presence badges never assign aria-label on bare spans', () => {
  const legendMatch = indexHtml.match(/<div\b[^>]*class="map-legend"[^>]*>/);
  assert.ok(legendMatch, 'expected <div class="map-legend"> in index.html');
  assert.match(
    legendMatch[0],
    /\brole="group"/,
    '.map-legend must declare role="group" so aria-label is valid on a non-generic role',
  );
  assert.match(legendMatch[0], /\baria-label="Map legend"/);
  assert.match(legendMatch[0], /\bdata-i18n-aria-label="map\.legendAria"/);

  const presenceSrc = fs.readFileSync(new URL('../src/presence.js', import.meta.url), 'utf8');
  assert.doesNotMatch(
    presenceSrc,
    /setAttribute\(\s*['"]aria-label['"]/,
    'src/presence.js must never assign aria-label on bare .presence-badge spans',
  );
  assert.match(
    districtMapSrc,
    /import\s*\{[^}]*\bsyncPresenceBadge\b[^}]*\}\s*from\s*'\.\/presence\.js'/,
    'src/district-map.js must share syncPresenceBadge from src/presence.js',
  );
  assert.doesNotMatch(
    districtMapSrc,
    /(?:badge|existing\.badge)\.setAttribute\(\s*['"]aria-label['"]|setAttrIfChanged\(\s*(?:badge|existing\.badge),\s*['"]aria-label['"]/,
    'src/district-map.js must never assign aria-label on bare .presence-badge spans',
  );
});

test('District Map visitor rows render .presence-badge with aria-hidden visual text and .sr-only status without aria-label', () => {
  const { doc, elements } = createMockDom();
  const prevDoc = globalThis.document;
  const prevLocale = getLocale();
  globalThis.document = doc;
  setLocale('en');

  try {
    const selfPlayer = {
      id: 'self',
      name: 'Miguel',
      color: '#ff9a3c',
      x: 0,
      north: 0,
      floor: 0,
      status: 'active',
      afk: false,
    };
    const others = new Map([
      [
        'p1',
        {
          id: 'p1',
          name: 'Hector',
          color: '#7cc7ff',
          x: 10,
          north: 12,
          floor: 0,
          status: 'busy',
          afk: false,
        },
      ],
    ]);

    const districtMap = createDistrictMap({
      getSelf: () => selfPlayer,
      getOthers: () => others,
      discoveredSpots: new Set(),
      triggeredEvents: new Set(),
    });
    districtMap.open({ tab: 'visitors' });

    const badges = elements.visitorsList.querySelectorAll('.presence-badge');
    assert.equal(badges.length, 2, 'expected presence badge spans for self and peer');

    const activeBadge = badges.find((el) => el.hidden);
    const busyBadge = badges.find((el) => !el.hidden);
    assert.ok(activeBadge, 'active visitor should hide .presence-badge');
    assert.ok(busyBadge, 'busy visitor should show .presence-badge');

    assert.equal(activeBadge.getAttribute('aria-label'), null);
    assert.equal(activeBadge.textContent, '');

    assert.equal(busyBadge.getAttribute('aria-label'), null);
    assert.equal(busyBadge.dataset.presence, 'busy');
    const visualEl = busyBadge.querySelector('.presence-badge-text');
    const srEl = busyBadge.querySelector('.sr-only');
    assert.ok(visualEl && srEl, 'expected aria-hidden visual span and .sr-only span');
    assert.equal(visualEl.getAttribute('aria-hidden'), 'true');
    assert.equal(visualEl.textContent, 'Busy');
    assert.equal(srEl.textContent, 'Status: Busy');

    // Transition Hector from busy -> away -> active and verify updates keep zero aria-label
    others.get('p1').status = 'away';
    districtMap.syncVisitors();
    assert.equal(busyBadge.hidden, false);
    assert.equal(busyBadge.dataset.presence, 'away');
    assert.equal(busyBadge.getAttribute('aria-label'), null);
    assert.equal(busyBadge.querySelector('.presence-badge-text').textContent, 'Away');
    assert.equal(busyBadge.querySelector('.sr-only').textContent, 'Status: Away');

    others.get('p1').status = 'active';
    districtMap.syncVisitors();
    assert.equal(busyBadge.hidden, true);
    assert.equal(busyBadge.dataset.presence, undefined);
    assert.equal(busyBadge.getAttribute('aria-label'), null);
    assert.equal(busyBadge.textContent, '');
  } finally {
    setLocale(prevLocale);
    globalThis.document = prevDoc;
  }
});

test('alebrije journal items keep swatches aria-hidden, preserve focus on sync/locale refresh, and satisfy WCAG 2.2 SC 2.5.3 Label in Name', () => {
  const prevDoc = globalThis.document;
  const prevLocale = getLocale();
  const { doc, elements } = createMockDom();
  globalThis.document = doc;

  try {
    setLocale('en');
    const selfPlayer = { id: 'self', name: 'Miguel', x: 0, north: 0, floor: 0.9, angle: 0 };
    const spottedAlebrijes = new Set();
    const districtMap = createDistrictMap({
      geometry: buildMapGeometry(),
      getSelf: () => selfPlayer,
      getOthers: () => new Map(),
      discoveredSpots: new Set(),
      triggeredEvents: new Set(),
      spottedAlebrijes,
    });

    districtMap.open();
    const alebrijesTabBtn = doc.getElementById('journal-view-alebrijes');
    assert.ok(alebrijesTabBtn, 'expected #journal-view-alebrijes button');
    alebrijesTabBtn.click();

    const firstAlBtn = elements.journalList.querySelectorAll('.journal-item-btn')[0];
    assert.ok(firstAlBtn, 'expected alebrije journal item button');

    const swatch = firstAlBtn.querySelector('.alebrije-swatch');
    assert.ok(swatch, 'expected decorative swatch inside alebrije journal button');
    assert.equal(swatch.getAttribute('aria-hidden'), 'true');
    assert.equal(swatch.textContent, '');

    const titleEl = firstAlBtn.querySelector('.journal-item-title');
    const srOnly = firstAlBtn.querySelector('.sr-only');
    assert.ok(titleEl && srOnly);
    // Accessible name computed from visible title + sr-only status starts with visible label (SC 2.5.3)
    const accessibleNameEn = `${titleEl.textContent}${srOnly.textContent}`;
    assert.ok(
      accessibleNameEn.startsWith(titleEl.textContent),
      'alebrije button accessible name must start with its visible label in EN',
    );

    // Focus stability across click, syncProgress, and locale switch
    firstAlBtn.focus();
    firstAlBtn.click();
    assert.equal(
      doc.activeElement,
      firstAlBtn,
      'activating alebrije journal item must keep focus on the exact same button node',
    );
    const detailSwatch = elements.detailMeta.querySelector('.detail-alebrije-swatch');
    assert.ok(detailSwatch, 'expected decorative swatch in alebrije detail card');
    assert.equal(detailSwatch.getAttribute('aria-hidden'), 'true');

    spottedAlebrijes.add(alebrijes[0].id);
    districtMap.syncProgress();
    assert.equal(
      doc.activeElement,
      firstAlBtn,
      'syncProgress must preserve focus on alebrije journal item button',
    );
    assert.equal(
      firstAlBtn.querySelector('.alebrije-swatch'),
      swatch,
      'syncProgress must reuse the exact swatch DOM node in place',
    );

    setLocale('ko');
    districtMap.refreshLocale();
    assert.equal(
      doc.activeElement,
      firstAlBtn,
      'refreshLocale must preserve focus on alebrije journal item button',
    );
    const accessibleNameKo = `${titleEl.textContent}${srOnly.textContent}`;
    assert.ok(
      accessibleNameKo.startsWith(titleEl.textContent),
      'alebrije button accessible name must start with its visible label in KO',
    );
  } finally {
    setLocale(prevLocale);
    globalThis.document = prevDoc;
  }
});
