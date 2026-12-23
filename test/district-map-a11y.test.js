import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import { allTransitPlatforms, events, spots } from '../shared/navigation.js';
import {
  buildMapGeometry,
  getFocusableWithin,
  getTransitLabelLayout,
  resolveReturnFocusTarget,
} from '../src/district-map.js';
import { localizeEvent, localizeRegion, localizeSpot, localizeStation } from '../src/i18n.js';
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
