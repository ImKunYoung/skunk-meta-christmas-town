import assert from 'node:assert/strict';
import { test } from 'node:test';
import { deriveGothicColliders } from '../shared/gothic-colliders.js';
import {
  alebrijes,
  allTransitPlatforms,
  canStand,
  events,
  findStandableOffset,
  floorAt,
  gothicModules,
  npcs,
  quads,
  regionAt,
  spots,
  transit,
  walks,
} from '../shared/navigation.js';
import { isEnclosedLocation } from '../shared/navigation-shared.js';
import {
  createDistrictMap,
  formatAlebrijeColor,
  projectAlebrijeGroundPoint,
  resolveAlebrijeGroundPoint,
} from '../src/district-map.js';
import {
  buildElevationMapGeometry,
  classifyElevationTier,
  ELEVATION_TIERS,
  matchesElevationTier,
  renderElevationMapPaths,
} from '../src/district-map-elevation.js';
import { buildDistrictMapModalHtml, DISTRICT_MAP_MODAL_HTML } from '../src/district-map-modal.js';
import {
  localizeAlebrije,
  localizeEvent,
  localizeNpc,
  localizeRegion,
  localizeSpot,
  localizeStation,
  MESSAGES,
  NPC_DIALOGUE_EN,
  NPC_DIALOGUE_KO,
  registerNpcDialogue,
  setLocale,
  t,
} from '../src/i18n.js';
import {
  districtOf,
  RESIDENT_OTHER_DISTRICT_KEY,
  resolveResidentParentDistrict,
} from '../src/journal.js';
import { buildMapGeometry } from '../src/map-geometry.js';
import { isMusicalPerformer, resolveNpcSoundCategory } from '../src/npc-performers.js';
import { matchesAlebrijeSearch, matchesNpcSearch } from '../src/search.js';
import { worldCounts } from './helpers/world-manifest.js';

function createMockElement(tagName, { id = '', ns = null } = {}) {
  const attrs = new Map();
  const listeners = new Map();
  const classes = new Set();
  const styles = new Map();

  function syncClassAttr() {
    if (classes.size === 0) attrs.delete('class');
    else attrs.set('class', Array.from(classes).join(' '));
  }

  const el = {
    tagName: ns ? tagName : tagName.toUpperCase(),
    namespaceURI: ns,
    id,
    hidden: false,
    checked: false,
    value: '',
    type: '',
    textContent: '',
    inert: false,
    dataset: {},
    parentElement: null,
    children: [],
    classList: {
      add(...tokens) {
        for (const token of tokens) {
          for (const part of String(token).split(/\s+/).filter(Boolean)) classes.add(part);
        }
        syncClassAttr();
      },
      remove(...tokens) {
        for (const token of tokens) classes.delete(token);
        syncClassAttr();
      },
      toggle(token, force) {
        const shouldAdd = force === undefined ? !classes.has(token) : Boolean(force);
        if (shouldAdd) classes.add(token);
        else classes.delete(token);
        syncClassAttr();
        return shouldAdd;
      },
      contains(token) {
        return classes.has(token);
      },
    },
    style: {
      width: '',
      setProperty(name, value) {
        styles.set(name, String(value));
      },
      getPropertyValue(name) {
        return styles.get(name) ?? '';
      },
    },
    get className() {
      return Array.from(classes).join(' ');
    },
    set className(value) {
      classes.clear();
      for (const part of String(value || '')
        .split(/\s+/)
        .filter(Boolean)) {
        classes.add(part);
      }
      syncClassAttr();
    },
    setAttribute(name, value) {
      const str = String(value);
      attrs.set(name, str);
      if (name === 'class') {
        classes.clear();
        for (const part of str.split(/\s+/).filter(Boolean)) classes.add(part);
      } else if (name.startsWith('data-')) {
        const key = name.slice(5).replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
        el.dataset[key] = str;
      }
    },
    getAttribute(name) {
      return attrs.has(name) ? attrs.get(name) : null;
    },
    removeAttribute(name) {
      attrs.delete(name);
      if (name === 'class') classes.clear();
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
      for (const child of el.children) child.parentElement = null;
      el.children.length = 0;
      el.append(...nodes);
    },
    contains(target) {
      if (!target) return false;
      if (target === el) return true;
      return el.children.some((child) => child.contains(target));
    },
    matches(selector) {
      if (selector.startsWith('.')) return classes.has(selector.slice(1));
      if (selector.startsWith('#')) return el.id === selector.slice(1);
      const attrMatch = selector.match(/^\[([a-zA-Z0-9_-]+)(?:="([^"]*)")?\]$/);
      if (attrMatch) {
        const [, attrName, expected] = attrMatch;
        if (expected === undefined) return attrs.has(attrName);
        return attrs.get(attrName) === expected;
      }
      return el.tagName.toLowerCase() === selector.toLowerCase();
    },
    closest(selector) {
      const parts = selector.split(',').map((s) => s.trim());
      let cur = el;
      while (cur) {
        if (parts.some((p) => cur.matches(p))) return cur;
        cur = cur.parentElement;
      }
      return null;
    },
    querySelectorAll(selector) {
      const results = [];
      const visit = (node) => {
        for (const child of node.children) {
          if (child.matches(selector)) results.push(child);
          visit(child);
        }
      };
      visit(el);
      return results;
    },
    querySelector(selector) {
      return el.querySelectorAll(selector)[0] ?? null;
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      listeners.get(type)?.delete(fn);
    },
    dispatchEvent(event) {
      const ev = {
        type: '',
        target: el,
        defaultPrevented: false,
        propagationStopped: false,
        preventDefault() {
          this.defaultPrevented = true;
        },
        stopPropagation() {
          this.propagationStopped = true;
        },
        ...event,
      };
      for (const fn of listeners.get(ev.type) ?? []) fn(ev);
      return ev;
    },
    focus() {
      if (globalThis.document) {
        globalThis.document.activeElement = el;
      }
    },
    getBoundingClientRect() {
      return { width: 400, height: 400 };
    },
  };

  if (id) attrs.set('id', id);
  return el;
}

function setupDistrictMapHarness({
  withGeometry = true,
  self = { id: 'self', name: 'Miguel', color: '#ffd166', x: 0, north: 0, floor: 0, angle: 0 },
  others = new Map(),
  getNpcs = null,
  getNpcById = null,
  getAlebrijes = null,
  getAlebrijeById = null,
  projectAlebrijeGround = undefined,
  discoveredSpots = new Set(),
  triggeredEvents = new Set(),
  metNpcs = new Set(),
  spottedAlebrijes = new Set(),
  onTeleport = null,
  onCopyLandmarkLink = null,
  onWaypointReached = null,
  onWaypointChange = null,
  loadNpcDialogue = undefined,
  announcer = null,
  withPinPicker = false,
} = {}) {
  const byId = new Map();
  const register = (tag, id, ns = null) => {
    const el = createMockElement(tag, { id, ns });
    byId.set(id, el);
    return el;
  };

  const modal = register('div', 'district-map-modal');
  modal.hidden = true;
  const hud = createMockElement('div', { id: 'hud' });
  hud.append(modal);
  register('div', 'district-map-backdrop');
  register('button', 'district-map-close');
  register('div', 'district-map-stage');
  register('svg', 'district-map-svg', 'http://www.w3.org/2000/svg');
  register('g', 'modal-map-regions', 'http://www.w3.org/2000/svg');
  register('g', 'modal-map-transit', 'http://www.w3.org/2000/svg');
  register('g', 'modal-map-landmarks', 'http://www.w3.org/2000/svg');
  register('g', 'modal-map-clusters', 'http://www.w3.org/2000/svg');
  register('g', 'modal-map-npcs', 'http://www.w3.org/2000/svg');
  register('g', 'modal-map-alebrijes', 'http://www.w3.org/2000/svg');
  register('g', 'modal-map-visitors', 'http://www.w3.org/2000/svg');
  register('g', 'modal-map-selection', 'http://www.w3.org/2000/svg');
  register('g', 'modal-map-waypoint', 'http://www.w3.org/2000/svg');
  const selfGroup = register('g', 'modal-map-self', 'http://www.w3.org/2000/svg');
  selfGroup.append(createMockElement('polygon', { ns: 'http://www.w3.org/2000/svg' }));
  selfGroup.children[0].className = 'self-arrow';

  const filterBar = register('div', 'map-filter-bar');
  for (const filterId of [
    'all',
    'transit',
    'cafes',
    'shrines',
    'shops',
    'npcs',
    'alebrijes',
    'visitors',
  ]) {
    const chip = createMockElement('button');
    chip.className = 'map-filter-chip';
    chip.setAttribute('data-filter', filterId);
    filterBar.append(chip);
  }

  const elevationBar = register('div', 'map-elevation-bar');
  for (const tierId of ['all', 'street', 'mid', 'upper', 'summit', 'battlement', 'spire']) {
    const chip = createMockElement('button');
    chip.className = tierId === 'all' ? 'map-elevation-chip is-active' : 'map-elevation-chip';
    chip.setAttribute('data-elevation-tier', tierId);
    chip.setAttribute('aria-pressed', tierId === 'all' ? 'true' : 'false');
    if (tierId === 'battlement' || tierId === 'spire') chip.hidden = true;
    elevationBar.append(chip);
  }
  const myLevelBtn = register('button', 'map-elevation-my-level');
  myLevelBtn.className = 'map-elevation-chip map-elevation-my-level';
  myLevelBtn.setAttribute('data-elevation-action', 'my-level');
  myLevelBtn.setAttribute('aria-pressed', 'false');
  elevationBar.append(myLevelBtn);

  const elevationStatus = register('p', 'map-elevation-status');
  elevationStatus.setAttribute('role', 'status');
  elevationStatus.setAttribute('aria-live', 'polite');

  const elevationSearchHint = register('div', 'map-elevation-search-hint');
  elevationSearchHint.hidden = true;
  const elevationSearchHintText = register('span', 'map-elevation-search-hint-text');
  const elevationShowAllBtn = register('button', 'map-elevation-show-all');
  elevationSearchHint.append(elevationSearchHintText, elevationShowAllBtn);

  register('button', 'map-zoom-in');
  register('button', 'map-zoom-out');
  register('button', 'map-zoom-reset');
  const detailCard = register('div', 'map-detail-card');
  detailCard.hidden = true;
  register('h3', 'map-detail-title');
  register('div', 'map-detail-meta');
  register('p', 'map-detail-extra');
  const detailQuoteStepper = register('div', 'map-detail-quote-stepper');
  detailQuoteStepper.hidden = true;
  const detailQuoteTag = register('span', 'map-detail-quote-tag');
  const detailQuoteCounter = register('span', 'map-detail-quote-counter');
  const detailQuotePrev = register('button', 'map-detail-quote-prev');
  const detailQuoteNext = register('button', 'map-detail-quote-next');
  detailQuoteStepper.append(detailQuoteTag, detailQuoteCounter, detailQuotePrev, detailQuoteNext);
  detailCard.append(detailQuoteStepper);
  register('button', 'map-detail-warp');
  const detailCopyLink = register('button', 'map-detail-copy-link');
  detailCopyLink.hidden = true;
  const detailCopyStatus = register('p', 'map-detail-copy-status');
  detailCopyStatus.hidden = true;
  detailCopyStatus.setAttribute('role', 'status');
  detailCopyStatus.setAttribute('aria-live', 'polite');
  register('button', 'map-detail-waypoint');
  register('button', 'map-detail-close');
  if (withPinPicker) {
    const pinPicker = register('div', 'map-pin-picker');
    pinPicker.hidden = true;
    const pinPickerTitle = register('h3', 'map-pin-picker-title');
    const pinPickerClose = register('button', 'map-pin-picker-close');
    const pinPickerList = register('div', 'map-pin-picker-list');
    pinPicker.append(pinPickerTitle, pinPickerClose, pinPickerList);
  }

  register('button', 'map-tab-journal');
  register('button', 'map-tab-visitors');
  register('input', 'map-search');
  const mapSearchClear = register('button', 'map-search-clear');
  mapSearchClear.hidden = true;
  register('div', 'map-panel-journal');
  register('div', 'map-panel-visitors');
  register('span', 'journal-landmark-count');
  register('div', 'journal-landmark-bar');
  register('span', 'journal-event-count');
  register('div', 'journal-event-bar');
  register('div', 'journal-npc-row').className = 'progress-row';
  const npcBadge = register('span', 'journal-npc-complete-badge');
  npcBadge.hidden = true;
  register('span', 'journal-npc-count');
  register('div', 'journal-npc-bar');
  register('div', 'journal-alebrije-row').className = 'progress-row';
  const alebrijeBadge = register('span', 'journal-alebrije-complete-badge');
  alebrijeBadge.hidden = true;
  register('span', 'journal-alebrije-count');
  register('div', 'journal-alebrije-bar');
  register('button', 'journal-view-landmarks');
  register('button', 'journal-view-events');
  register('button', 'journal-view-npcs');
  register('button', 'journal-view-alebrijes');
  register('select', 'journal-district-filter');
  const performersToggle = register('label', 'journal-performers-toggle');
  performersToggle.hidden = true;
  const performersOnlyInput = register('input', 'journal-performers-only');
  performersToggle.append(performersOnlyInput);
  register('input', 'journal-undiscovered-only');
  register('div', 'journal-list');
  register('div', 'modal-visitors-list');

  register('g', 'map-visitors', 'http://www.w3.org/2000/svg');
  register('g', 'map-waypoint', 'http://www.w3.org/2000/svg');
  register('span', 'route-waypoint');
  register('button', 'map-toggle');

  const body = createMockElement('body');
  const docEl = createMockElement('html');
  const docListeners = new Map();

  const prevDoc = globalThis.document;
  globalThis.document = {
    body,
    documentElement: docEl,
    activeElement: body,
    getElementById: (id) => byId.get(id) ?? null,
    createElement: (tag) => createMockElement(tag),
    createElementNS: (ns, tag) => createMockElement(tag, { ns }),
    contains: (target) => Array.from(byId.values()).some((el) => el.contains(target)),
    addEventListener(type, fn) {
      if (!docListeners.has(type)) docListeners.set(type, new Set());
      docListeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      docListeners.get(type)?.delete(fn);
    },
  };

  setLocale('en');
  let currentSelf = self;

  const map = createDistrictMap({
    geometry: withGeometry ? buildMapGeometry() : null,
    getSelf: () => currentSelf,
    getOthers: () => others,
    getNpcs,
    getNpcById,
    getAlebrijes,
    getAlebrijeById,
    ...(projectAlebrijeGround ? { projectAlebrijeGround } : {}),
    discoveredSpots,
    triggeredEvents,
    metNpcs,
    spottedAlebrijes,
    onTeleport,
    onCopyLandmarkLink,
    onWaypointReached,
    onWaypointChange,
    ...(loadNpcDialogue ? { loadNpcDialogue } : {}),
    ...(announcer ? { announcer } : {}),
  });

  return {
    map,
    byId,
    setSelf(next) {
      currentSelf = next;
    },
    cleanup() {
      globalThis.document = prevDoc;
    },
  };
}

test('interactive SVG pins preserve attributes, hit radii, and click/Enter/Space activation', () => {
  const others = new Map([
    ['v-1', { id: 'v-1', name: 'Hector', color: '#ff9f1c', x: 10, north: 20, floor: 0.9 }],
  ]);
  const harness = setupDistrictMapHarness({ others });
  const { map, byId } = harness;

  try {
    const transitPins = byId.get('modal-map-transit').children;
    assert.ok(transitPins.length > 0, 'expected transit pins');
    const firstTransit = transitPins[0];
    assert.equal(firstTransit.getAttribute('role'), 'button');
    assert.equal(firstTransit.getAttribute('tabindex'), '0');
    assert.equal(firstTransit.getAttribute('data-category'), 'transit');
    assert.ok(firstTransit.getAttribute('data-pin-id'));
    assert.equal(firstTransit.getAttribute('data-visitor-id'), null);
    assert.equal(firstTransit.querySelector('.pin-hit').getAttribute('r'), '12');

    // Overlapping platforms only render a text label on the first platform at the same coordinates
    const allPlatforms = allTransitPlatforms();
    const coordCounts = new Map();
    for (const p of allPlatforms) {
      const key = `${p.x},${p.north}`;
      coordCounts.set(key, (coordCounts.get(key) ?? 0) + 1);
    }
    const overlapKey = Array.from(coordCounts.entries()).find(([, count]) => count > 1)?.[0];
    if (overlapKey) {
      const matchingIds = allPlatforms
        .filter((p) => `${p.x},${p.north}` === overlapKey)
        .map((p) => p.id);
      const firstOverlapEl = transitPins.find(
        (el) => el.getAttribute('data-pin-id') === matchingIds[0],
      );
      const secondOverlapEl = transitPins.find(
        (el) => el.getAttribute('data-pin-id') === matchingIds[1],
      );
      assert.ok(firstOverlapEl.querySelector('.pin-label'));
      assert.equal(secondOverlapEl.querySelector('.pin-label'), null);
    }

    // Landmark pin uses data-pin-id and hit radius 11
    const landmarkPins = byId.get('modal-map-landmarks').children;
    assert.ok(landmarkPins.length > 0, 'expected landmark pins');
    const firstLandmark = landmarkPins[0];
    assert.equal(firstLandmark.getAttribute('role'), 'button');
    assert.equal(firstLandmark.getAttribute('tabindex'), '0');
    assert.ok(firstLandmark.getAttribute('data-pin-id'));
    assert.equal(firstLandmark.querySelector('.pin-hit').getAttribute('r'), '11');

    // Non-activation key does not preventDefault or activate
    const ignoredKey = firstLandmark.dispatchEvent({ type: 'keydown', key: 'a' });
    assert.equal(ignoredKey.defaultPrevented, false);
    assert.equal(ignoredKey.propagationStopped, false);
    assert.equal(byId.get('map-detail-card').hidden, true);

    // Enter activates landmark pin
    const enterEv = firstLandmark.dispatchEvent({ type: 'keydown', key: 'Enter' });
    assert.equal(enterEv.defaultPrevented, true);
    assert.equal(enterEv.propagationStopped, true);
    assert.equal(byId.get('map-detail-card').hidden, false);
    assert.ok(firstLandmark.classList.contains('is-selected'));

    // Space activates transit pin
    const spaceEv = firstTransit.dispatchEvent({ type: 'keydown', key: ' ' });
    assert.equal(spaceEv.defaultPrevented, true);
    assert.equal(spaceEv.propagationStopped, true);
    assert.ok(firstTransit.classList.contains('is-selected'));
    assert.equal(firstLandmark.classList.contains('is-selected'), false);

    // Visitor pin uses data-visitor-id, hit radius 12, and inline is-selected
    map.open();
    map.syncVisitors();
    const visitorPin = byId.get('modal-map-visitors').children[0];
    assert.equal(visitorPin.getAttribute('data-visitor-id'), 'v-1');
    assert.equal(visitorPin.getAttribute('data-pin-id'), null);
    assert.equal(visitorPin.getAttribute('data-category'), 'visitors');
    assert.equal(visitorPin.getAttribute('tabindex'), '0');
    assert.equal(visitorPin.getAttribute('aria-hidden'), null);
    assert.equal(visitorPin.querySelector('.pin-hit').getAttribute('r'), '12');
    assert.equal(visitorPin.classList.contains('is-selected'), false);

    const clickEv = visitorPin.dispatchEvent({ type: 'click' });
    assert.equal(clickEv.propagationStopped, true);
    assert.equal(byId.get('map-detail-title').textContent, 'Hector');

    // Re-syncing visitors preserves inline is-selected class and respects active filter
    map.syncVisitors();
    const syncedVisitorPin = byId.get('modal-map-visitors').children[0];
    assert.equal(syncedVisitorPin.classList.contains('is-selected'), true);

    // Filtering to transit hides visitor pins from accessibility tree
    const transitFilterChip = byId
      .get('map-filter-bar')
      .querySelectorAll('.map-filter-chip')
      .find((c) => c.dataset.filter === 'transit');
    byId.get('map-filter-bar').dispatchEvent({ type: 'click', target: transitFilterChip });
    map.syncVisitors();
    const dimmedVisitorPin = byId.get('modal-map-visitors').children[0];
    assert.equal(dimmedVisitorPin.getAttribute('tabindex'), '-1');
    assert.equal(dimmedVisitorPin.getAttribute('aria-hidden'), 'true');
  } finally {
    harness.cleanup();
  }
});

test('sidebar grouping renders visitors and journal groups and preserves empty-state behavior', () => {
  const teleportCalls = [];
  const others = new Map([
    ['v-2', { id: 'v-2', name: 'Imelda', color: '#4cc9f0', x: 5, north: 15, floor: 0.9 }],
  ]);
  const allSpotIds = new Set(spots.map((s) => s.id));
  const harness = setupDistrictMapHarness({
    others,
    discoveredSpots: allSpotIds,
    onTeleport: (payload) => teleportCalls.push(payload),
  });
  const { map, byId, setSelf } = harness;

  try {
    map.open({ tab: 'visitors' });

    // Visitors sidebar groups self and others by district with jump button only on non-own rows
    const visitorsList = byId.get('modal-visitors-list');
    const visitorGroups = visitorsList.querySelectorAll('.sidebar-group');
    assert.ok(visitorGroups.length >= 1);
    assert.ok(visitorGroups[0].querySelector('.sidebar-group-title').textContent.length > 0);
    const visitorRows = visitorsList.querySelectorAll('li');
    assert.equal(visitorRows.length, 2);

    const ownRow = visitorRows.find((li) => !li.classList.contains('visitor-card-row'));
    const otherRow = visitorRows.find((li) => li.classList.contains('visitor-card-row'));
    assert.ok(ownRow, 'expected own visitor row without visitor-card-row class');
    assert.equal(ownRow.querySelector('.visitor-card-jump'), null);
    assert.ok(otherRow, 'expected other visitor row with visitor-card-row class');
    const jumpBtn = otherRow.querySelector('.visitor-card-jump');
    assert.ok(jumpBtn);
    jumpBtn.dispatchEvent({ type: 'click' });
    assert.deepEqual(teleportCalls, [{ targetType: 'player', playerId: 'v-2' }]);

    // Empty visitors list renders no groups and no .journal-empty node
    setSelf(null);
    others.clear();
    map.syncVisitors();
    assert.equal(visitorsList.children.length, 0);
    assert.equal(visitorsList.querySelector('.journal-empty'), null);

    // Journal sidebar groups items by district
    byId.get('map-tab-journal').dispatchEvent({ type: 'click' });
    const journalList = byId.get('journal-list');
    assert.ok(journalList.querySelectorAll('.sidebar-group').length > 0);
    assert.equal(journalList.querySelector('.journal-empty'), null);

    // Undiscovered-only filter with all spots discovered shows .journal-empty
    const toggle = byId.get('journal-undiscovered-only');
    toggle.checked = true;
    toggle.dispatchEvent({ type: 'change' });
    const emptyAllDiscovered = journalList.querySelector('.journal-empty');
    assert.ok(emptyAllDiscovered);
    assert.equal(emptyAllDiscovered.textContent, t('map.journalAllDiscovered'));

    // Non-matching district filter with undiscoveredOnly=false shows journalNoMatches
    toggle.checked = false;
    toggle.dispatchEvent({ type: 'change' });
    const select = byId.get('journal-district-filter');
    select.value = '__nonexistent_district__';
    select.dispatchEvent({ type: 'change' });
    const emptyNoMatches = journalList.querySelector('.journal-empty');
    assert.ok(emptyNoMatches);
    assert.equal(emptyNoMatches.textContent, t('map.journalNoMatches'));
  } finally {
    harness.cleanup();
  }
});

test('nearest-transit formatting handles platform matches and fallbacks for spots and visitors', () => {
  const others = new Map([
    ['v-3', { id: 'v-3', name: 'Ernesto', color: '#f72585', x: 0, north: 10, floor: 0 }],
  ]);

  // 1. With no transit platforms available, visitor selection and syncVisitors fall back to ""
  const prevTrolley = transit.trolley;
  const prevCablecars = transit.cablecars;
  transit.trolley = null;
  transit.cablecars = [];
  const noPlatformHarness = setupDistrictMapHarness({ withGeometry: true, others });
  try {
    noPlatformHarness.map.open();
    noPlatformHarness.map.syncVisitors();
    const visitorPin = noPlatformHarness.byId.get('modal-map-visitors').children[0];
    visitorPin.dispatchEvent({ type: 'click' });
    assert.equal(noPlatformHarness.byId.get('map-detail-extra').textContent, '');
    assert.equal(noPlatformHarness.byId.get('map-detail-extra').hidden, true);

    others.get('v-3').x = 12;
    noPlatformHarness.map.syncVisitors();
    assert.equal(noPlatformHarness.byId.get('map-detail-extra').textContent, '');
    assert.equal(noPlatformHarness.byId.get('map-detail-extra').hidden, true);
  } finally {
    transit.trolley = prevTrolley;
    transit.cablecars = prevCablecars;
    noPlatformHarness.cleanup();
  }

  // 2. With transit platforms temporarily absent during initDistrict, spot selection falls back to category label
  transit.trolley = null;
  transit.cablecars = [];
  const spotFallbackHarness = setupDistrictMapHarness({ withGeometry: true });
  try {
    const firstLandmark = spotFallbackHarness.byId.get('modal-map-landmarks').children[0];
    const category = firstLandmark.getAttribute('data-category');
    firstLandmark.dispatchEvent({ type: 'click' });
    assert.equal(
      spotFallbackHarness.byId.get('map-detail-extra').textContent,
      t(`map.category.${category}`),
    );
    assert.equal(spotFallbackHarness.byId.get('map-detail-extra').hidden, false);
  } finally {
    transit.trolley = prevTrolley;
    transit.cablecars = prevCablecars;
    spotFallbackHarness.cleanup();
  }

  // 3. With platforms present, both spot and visitor detail cards show formatted nearest transit
  const fullHarness = setupDistrictMapHarness({ withGeometry: true, others });
  try {
    fullHarness.map.open();
    const firstLandmark = fullHarness.byId.get('modal-map-landmarks').children[0];
    firstLandmark.dispatchEvent({ type: 'click' });
    assert.match(fullHarness.byId.get('map-detail-extra').textContent, /^Nearest transit: /);

    fullHarness.map.open();
    const visitorPin = fullHarness.byId.get('modal-map-visitors').children[0];
    visitorPin.dispatchEvent({ type: 'click' });
    assert.match(fullHarness.byId.get('map-detail-extra').textContent, /^Nearest transit: /);

    others.get('v-3').north = 25;
    fullHarness.map.syncVisitors();
    assert.match(fullHarness.byId.get('map-detail-extra').textContent, /^Nearest transit: /);
  } finally {
    fullHarness.cleanup();
  }
});

test('discoveryStatus and syncProgress update spot and event detail cards and journal sidebar', () => {
  const discoveredSpots = new Set();
  const triggeredEvents = new Set();
  const harness = setupDistrictMapHarness({ discoveredSpots, triggeredEvents });
  const { map, byId } = harness;

  try {
    map.open({ tab: 'journal' });

    // Select an undiscovered spot and verify syncProgress updates pin, detail card, and sidebar
    const firstLandmark = byId.get('modal-map-landmarks').children[0];
    const spotId = firstLandmark.getAttribute('data-pin-id');
    firstLandmark.dispatchEvent({ type: 'click' });

    const detailMeta = byId.get('map-detail-meta');
    assert.equal(detailMeta.querySelector('.detail-status').textContent, t('map.undiscovered'));
    assert.ok(
      detailMeta.querySelector('.detail-status').classList.contains('detail-status-undiscovered'),
    );
    assert.equal(firstLandmark.classList.contains('is-discovered'), false);

    discoveredSpots.add(spotId);
    map.syncProgress();

    assert.equal(firstLandmark.classList.contains('is-discovered'), true);
    assert.equal(detailMeta.querySelector('.detail-status').textContent, t('map.discovered'));
    assert.ok(
      detailMeta.querySelector('.detail-status').classList.contains('detail-status-discovered'),
    );
    assert.equal(byId.get('journal-landmark-count').textContent, `1 / ${spots.length}`);

    // Switch journal to events, select first event, and verify syncProgress updates it
    byId.get('journal-view-events').dispatchEvent({ type: 'click' });
    const firstEventBtn = byId.get('journal-list').querySelector('.journal-item-btn');
    assert.ok(firstEventBtn, 'expected at least one event button in journal');
    firstEventBtn.dispatchEvent({ type: 'click' });

    assert.equal(detailMeta.querySelector('.detail-status').textContent, t('map.undiscovered'));
    assert.ok(
      detailMeta.querySelector('.detail-status').classList.contains('detail-status-undiscovered'),
    );

    assert.equal(
      map.getWaypoint(),
      null,
      'clicking event in journal should preview without setting waypoint',
    );
    byId.get('map-detail-waypoint').dispatchEvent({ type: 'click' });
    const selectedEventId = map.getWaypoint()?.id;
    assert.ok(selectedEventId, 'expected clicking Set Waypoint on previewed event to set waypoint');
    triggeredEvents.add(selectedEventId);
    map.syncProgress();

    assert.equal(detailMeta.querySelector('.detail-status').textContent, t('map.discovered'));
    assert.ok(
      detailMeta.querySelector('.detail-status').classList.contains('detail-status-discovered'),
    );
    assert.equal(byId.get('journal-event-count').textContent, `1 / ${events.length}`);
  } finally {
    harness.cleanup();
  }
});

test('cross-tab search updates tab counts, auto-switches without losing input focus, and restores totals on clear', () => {
  const others = new Map([
    [
      'v-1',
      { id: 'v-1', name: 'XochitlUniqueVisitor', color: '#ff9f1c', x: 10, north: 20, floor: 0.9 },
    ],
  ]);
  const harness = setupDistrictMapHarness({ others });
  const { map, byId } = harness;

  try {
    map.open({ tab: 'journal' });

    const searchInput = byId.get('map-search');
    const clearBtn = byId.get('map-search-clear');
    const tabVisitors = byId.get('map-tab-visitors');
    const tabJournal = byId.get('map-tab-journal');
    const landmarksBtn = byId.get('journal-view-landmarks');
    const eventsBtn = byId.get('journal-view-events');
    const panelJournal = byId.get('map-panel-journal');
    const panelVisitors = byId.get('map-panel-visitors');

    // Initial total counts
    assert.equal(tabVisitors.textContent, t('map.tabVisitors', { count: 2 }));
    assert.equal(landmarksBtn.textContent, t('map.journalLandmarksCount', { count: spots.length }));
    assert.equal(eventsBtn.textContent, t('map.journalEventsCount', { count: events.length }));

    // Focus search input and search for a visitor name -> auto-switches to Visitors tab while keeping focus
    searchInput.focus();
    assert.equal(document.activeElement, searchInput);
    searchInput.value = 'XochitlUniqueVisitor';
    searchInput.dispatchEvent({ type: 'input' });

    assert.equal(clearBtn.hidden, false);
    assert.equal(tabVisitors.textContent, t('map.tabVisitors', { count: 1 }));
    assert.equal(landmarksBtn.textContent, t('map.journalLandmarksCount', { count: 0 }));
    assert.equal(eventsBtn.textContent, t('map.journalEventsCount', { count: 0 }));
    assert.equal(panelVisitors.hidden, false);
    assert.equal(panelJournal.hidden, true);
    assert.equal(tabVisitors.getAttribute('aria-selected'), 'true');
    assert.equal(document.activeElement, searchInput);

    // Manually switching back to empty Journal tab shows cross-tab match hint
    tabJournal.dispatchEvent({ type: 'click' });
    const journalEmpty = byId.get('journal-list').querySelector('.journal-empty');
    assert.ok(journalEmpty, 'expected empty hint in journal sidebar');
    assert.equal(
      journalEmpty.textContent,
      t('map.searchNoMatchesOther', { targets: t('map.tabVisitors', { count: 1 }) }),
    );

    // Search for an event title that does not match any landmark -> auto-switches Journal to Events
    const uniqueEvent = events.find((ev) => {
      const title = localizeEvent(ev, 'en').title.toLowerCase();
      return !spots.some((s) => localizeSpot(s, 'en').name.toLowerCase().includes(title));
    });
    assert.ok(uniqueEvent, 'expected an event whose title does not match any landmark');
    const eventTitle = localizeEvent(uniqueEvent, 'en').title;

    searchInput.focus();
    searchInput.value = eventTitle;
    searchInput.dispatchEvent({ type: 'input' });

    assert.equal(panelJournal.hidden, false);
    assert.equal(eventsBtn.getAttribute('aria-pressed'), 'true');
    assert.equal(landmarksBtn.getAttribute('aria-pressed'), 'false');
    assert.equal(document.activeElement, searchInput);

    // Manually switching to Landmarks (0) while event query is active shows Events hint
    landmarksBtn.dispatchEvent({ type: 'click' });
    const landmarksEmpty = byId.get('journal-list').querySelector('.journal-empty');
    assert.ok(landmarksEmpty);
    assert.ok(landmarksEmpty.textContent.includes('Events ('));

    // Switch to Visitors tab (0 matches) -> shows cross-tab hint for Events
    tabVisitors.dispatchEvent({ type: 'click' });
    const visitorsEmpty = byId.get('modal-visitors-list').querySelector('.journal-empty');
    assert.ok(visitorsEmpty);
    assert.ok(visitorsEmpty.textContent.includes('Events ('));

    // Search for a landmark while on Visitors tab -> auto-switches to Journal Landmarks
    const spotName = localizeSpot(spots[0], 'en').name;
    searchInput.focus();
    searchInput.value = spotName;
    searchInput.dispatchEvent({ type: 'input' });
    assert.equal(panelJournal.hidden, false);
    assert.equal(landmarksBtn.getAttribute('aria-pressed'), 'true');
    assert.equal(document.activeElement, searchInput);

    // Clearing search restores total counts across all tabs/subtabs
    clearBtn.dispatchEvent({ type: 'click' });
    assert.equal(searchInput.value, '');
    assert.equal(clearBtn.hidden, true);
    assert.equal(tabVisitors.textContent, t('map.tabVisitors', { count: 2 }));
    assert.equal(landmarksBtn.textContent, t('map.journalLandmarksCount', { count: spots.length }));
    assert.equal(eventsBtn.textContent, t('map.journalEventsCount', { count: events.length }));
  } finally {
    harness.cleanup();
  }
});

test('transit-only matches and journal-filter-hidden matches keep current tab and show localized hints', () => {
  const allSpotIds = new Set(spots.map((s) => s.id));
  const harness = setupDistrictMapHarness({ discoveredSpots: allSpotIds });
  const { map, byId } = harness;

  try {
    map.open({ tab: 'journal' });
    const searchInput = byId.get('map-search');
    const panelJournal = byId.get('map-panel-journal');
    const panelVisitors = byId.get('map-panel-visitors');
    const landmarksBtn = byId.get('journal-view-landmarks');

    // 1. Transit-only match: with undiscoveredOnly active (all spots discovered), searching a
    // station whose name matches no events matches only on the map's transit layer
    const toggle = byId.get('journal-undiscovered-only');
    toggle.checked = true;
    toggle.dispatchEvent({ type: 'change' });

    const transitOnlyStation = allTransitPlatforms().find((p) => {
      const name = localizeStation(p, 'en').toLowerCase();
      return !events.some((e) => localizeEvent(e, 'en').title.toLowerCase().includes(name));
    });
    assert.ok(transitOnlyStation, 'expected a transit station name unique from events');
    const stationQuery = localizeStation(transitOnlyStation, 'en');

    searchInput.focus();
    searchInput.value = stationQuery;
    searchInput.dispatchEvent({ type: 'input' });

    // Stays on Journal Landmarks and displays transit match hint
    assert.equal(panelJournal.hidden, false);
    assert.equal(panelVisitors.hidden, true);
    assert.equal(landmarksBtn.getAttribute('aria-pressed'), 'true');
    const transitHint = byId.get('journal-list').querySelector('.journal-empty');
    assert.ok(transitHint, 'expected transit match hint');
    assert.match(transitHint.textContent, /transit station/i);

    // 2. Journal filter (undiscoveredOnly) hiding matching landmarks keeps tab and shows filter hint
    const firstSpotName = localizeSpot(spots[0], 'en').name;
    searchInput.value = firstSpotName;
    searchInput.dispatchEvent({ type: 'input' });

    assert.equal(panelJournal.hidden, false);
    assert.equal(landmarksBtn.getAttribute('aria-pressed'), 'true');
    const filteredHint = byId.get('journal-list').querySelector('.journal-empty');
    assert.ok(filteredHint, 'expected filter-hidden hint');
    assert.match(filteredHint.textContent, /hidden by your journal filters/i);

    // Korean locale produces Korean hint
    setLocale('ko');
    map.refreshLocale();
    const koHint = byId.get('journal-list').querySelector('.journal-empty');
    assert.ok(koHint);
    assert.match(koHint.textContent, /일지 필터/);
  } finally {
    setLocale('en');
    harness.cleanup();
  }
});

test('close() resets searchQuery, hides clear button, clears pin search classes, and restores counts on reopen', () => {
  const others = new Map([
    ['v-1', { id: 'v-1', name: 'Hector', color: '#ff9f1c', x: 10, north: 20, floor: 0.9 }],
  ]);
  const harness = setupDistrictMapHarness({ others });
  const { map, byId } = harness;

  try {
    map.open({ tab: 'journal' });
    const searchInput = byId.get('map-search');
    const clearBtn = byId.get('map-search-clear');
    const landmarkPins = byId.get('modal-map-landmarks').children;
    const targetName = localizeSpot(spots[0], 'en').name;

    searchInput.value = targetName;
    searchInput.dispatchEvent({ type: 'input' });

    assert.equal(clearBtn.hidden, false);
    assert.ok(
      landmarkPins.some((pin) => pin.classList.contains('is-dimmed')),
      'expected non-matching pins to be dimmed while searching',
    );
    assert.ok(
      landmarkPins.some((pin) => pin.classList.contains('is-search-match')),
      'expected matching pin to carry is-search-match while searching',
    );

    // Close modal -> clears search state and pin classes
    map.close();
    assert.equal(searchInput.value, '');
    assert.equal(clearBtn.hidden, true);
    assert.ok(
      landmarkPins.every((pin) => !pin.classList.contains('is-dimmed')),
      'expected is-dimmed to be cleared on close',
    );
    assert.ok(
      landmarkPins.every((pin) => !pin.classList.contains('is-search-match')),
      'expected is-search-match to be cleared on close',
    );

    // Reopen modal -> counts and lists are completely unfiltered
    map.open();
    assert.equal(searchInput.value, '');
    assert.equal(clearBtn.hidden, true);
    assert.equal(byId.get('map-tab-visitors').textContent, t('map.tabVisitors', { count: 2 }));
    assert.equal(
      byId.get('journal-view-landmarks').textContent,
      t('map.journalLandmarksCount', { count: spots.length }),
    );
    assert.equal(
      byId.get('journal-view-events').textContent,
      t('map.journalEventsCount', { count: events.length }),
    );
  } finally {
    harness.cleanup();
  }
});

test('--pin-hit-scale and --pin-hit-scale-desktop scale inversely with zoom and viewport size, stay dirty-checked on pure pan, and refresh on open and resize', () => {
  const prevWindow = globalThis.window;
  const prevRaf = globalThis.requestAnimationFrame;
  const prevCancelRaf = globalThis.cancelAnimationFrame;
  const resizeListeners = [];
  const rafQueue = new Map();
  let nextRafId = 1;

  globalThis.window = {
    addEventListener(type, fn) {
      if (type === 'resize') resizeListeners.push(fn);
    },
    removeEventListener() {},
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
  }

  const harness = setupDistrictMapHarness();
  const { map, byId } = harness;

  try {
    const mapSvg = byId.get('district-map-svg');
    let svgRect = { width: 0, height: 0 };
    mapSvg.getBoundingClientRect = () => svgRect;

    const styleWrites = [];
    const origSetProperty = mapSvg.style.setProperty.bind(mapSvg.style);
    mapSvg.style.setProperty = (name, value) => {
      styleWrites.push([name, String(value)]);
      origSetProperty(name, value);
    };

    // Zero rect before layout keeps --pin-hit-scale and --pin-hit-scale-desktop at 1
    map.open();
    assert.equal(mapSvg.style.getPropertyValue('--pin-hit-scale'), '1');
    assert.equal(mapSvg.style.getPropertyValue('--pin-hit-scale-desktop'), '1');

    // Phone-sized SVG viewport on open() computes --pin-hit-scale (>= 44px) and --pin-hit-scale-desktop (>= 24px)
    svgRect = { width: 340, height: 280 };
    map.open();
    const [, , vbW1, vbH1] = mapSvg.getAttribute('viewBox').split(' ').map(Number);
    const pinScale1 = Number(mapSvg.style.getPropertyValue('--pin-scale'));
    const hitScale1 = Number(mapSvg.style.getPropertyValue('--pin-hit-scale'));
    const desktopScale1 = Number(mapSvg.style.getPropertyValue('--pin-hit-scale-desktop'));
    const pxPerUnit1 = Math.min(340 / vbW1, 280 / vbH1);
    const expected1 = Math.max(1, 44 / (2 * 11 * pinScale1 * pxPerUnit1));
    const expectedDesktop1 = Math.max(1, 24 / (2 * 11 * pinScale1 * pxPerUnit1));
    assert.ok(
      Math.abs(hitScale1 - expected1) < 1e-9,
      `expected --pin-hit-scale ${expected1}, got ${hitScale1}`,
    );
    assert.ok(
      Math.abs(desktopScale1 - expectedDesktop1) < 1e-9,
      `expected --pin-hit-scale-desktop ${expectedDesktop1}, got ${desktopScale1}`,
    );
    assert.ok(hitScale1 > 1, 'narrow viewport at 1x zoom should scale up .pin-hit');
    assert.ok(desktopScale1 > 1, 'narrow viewport at 1x zoom should scale up desktop .pin-hit');
    assert.ok(2 * 11 * pinScale1 * hitScale1 * pxPerUnit1 >= 44 - 1e-6);
    assert.ok(2 * 11 * pinScale1 * desktopScale1 * pxPerUnit1 >= 24 - 1e-6);

    // Base .pin-hit r attributes stay intact (11 for landmarks, 12 for transit)
    assert.equal(
      byId.get('modal-map-landmarks').children[0].querySelector('.pin-hit').getAttribute('r'),
      '11',
    );
    assert.equal(
      byId.get('modal-map-transit').children[0].querySelector('.pin-hit').getAttribute('r'),
      '12',
    );

    // Zooming in reduces both hit scales inversely while keeping rendered hit boxes >= 44px and >= 24px
    byId.get('map-zoom-in').dispatchEvent({ type: 'click' });
    const [, , vbW2, vbH2] = mapSvg.getAttribute('viewBox').split(' ').map(Number);
    const pinScale2 = Number(mapSvg.style.getPropertyValue('--pin-scale'));
    const hitScale2 = Number(mapSvg.style.getPropertyValue('--pin-hit-scale'));
    const desktopScale2 = Number(mapSvg.style.getPropertyValue('--pin-hit-scale-desktop'));
    const pxPerUnit2 = Math.min(340 / vbW2, 280 / vbH2);
    assert.ok(
      hitScale2 < hitScale1,
      `expected --pin-hit-scale to decrease on zoom in (${hitScale2} < ${hitScale1})`,
    );
    assert.ok(
      desktopScale2 < desktopScale1,
      `expected --pin-hit-scale-desktop to decrease on zoom in (${desktopScale2} < ${desktopScale1})`,
    );
    assert.ok(2 * 11 * pinScale2 * hitScale2 * pxPerUnit2 >= 44 - 1e-6);
    assert.ok(2 * 11 * pinScale2 * desktopScale2 * pxPerUnit2 >= 24 - 1e-6);

    // Pure panning does not rewrite --pin-hit-scale, --pin-hit-scale-desktop, or --pin-scale
    const mapStage = byId.get('district-map-stage');
    mapStage.setPointerCapture = () => {};
    mapStage.hasPointerCapture = () => false;
    mapStage.releasePointerCapture = () => {};
    styleWrites.length = 0;
    const viewBoxBeforePan = mapSvg.getAttribute('viewBox');
    mapStage.dispatchEvent({
      type: 'pointerdown',
      button: 0,
      pointerId: 1,
      clientX: 120,
      clientY: 120,
      target: { closest: () => null },
    });
    mapStage.dispatchEvent({
      type: 'pointermove',
      pointerId: 1,
      clientX: 150,
      clientY: 140,
    });
    flushRaf();
    mapStage.dispatchEvent({ type: 'pointerup', pointerId: 1 });
    assert.notEqual(
      mapSvg.getAttribute('viewBox'),
      viewBoxBeforePan,
      'expected pointer drag to pan the viewBox',
    );
    assert.equal(
      styleWrites.filter(([k]) => k === '--pin-hit-scale').length,
      0,
      'pure panning must not rewrite --pin-hit-scale',
    );
    assert.equal(
      styleWrites.filter(([k]) => k === '--pin-hit-scale-desktop').length,
      0,
      'pure panning must not rewrite --pin-hit-scale-desktop',
    );
    assert.equal(
      styleWrites.filter(([k]) => k === '--pin-scale').length,
      0,
      'pure panning must not rewrite --pin-scale',
    );

    // Window resize recalculates both scales for new SVG viewport dimensions (and clamps desktop scale at 1 when >= 24px)
    svgRect = { width: 720, height: 520 };
    for (const fn of resizeListeners) fn();
    flushRaf();
    const hitScaleResized = Number(mapSvg.style.getPropertyValue('--pin-hit-scale'));
    const desktopScaleResized = Number(mapSvg.style.getPropertyValue('--pin-hit-scale-desktop'));
    const pxPerUnitResized = Math.min(720 / vbW2, 520 / vbH2);
    const expectedResized = Math.max(1, 44 / (2 * 11 * pinScale2 * pxPerUnitResized));
    const expectedDesktopResized = Math.max(1, 24 / (2 * 11 * pinScale2 * pxPerUnitResized));
    assert.ok(
      Math.abs(hitScaleResized - expectedResized) < 1e-4,
      `expected resized --pin-hit-scale ${expectedResized}, got ${hitScaleResized}`,
    );
    assert.ok(
      Math.abs(desktopScaleResized - expectedDesktopResized) < 1e-4,
      `expected resized --pin-hit-scale-desktop ${expectedDesktopResized}, got ${desktopScaleResized}`,
    );
    assert.ok(
      hitScaleResized < hitScale2,
      'larger viewport after resize should reduce --pin-hit-scale',
    );
    assert.ok(
      desktopScaleResized <= desktopScale2 && desktopScaleResized >= 1,
      'larger viewport after resize should reduce --pin-hit-scale-desktop without shrinking below 1',
    );
    assert.ok(2 * 11 * pinScale2 * desktopScaleResized * pxPerUnitResized >= 24 - 1e-6);
  } finally {
    globalThis.window = prevWindow;
    globalThis.requestAnimationFrame = prevRaf;
    globalThis.cancelAnimationFrame = prevCancelRaf;
    harness.cleanup();
  }
});

test('detail card shows Copy link only for spot pins and invokes onCopyLandmarkLink on click', () => {
  const copiedTargets = [];
  const others = new Map([
    ['v-1', { id: 'v-1', name: 'Hector', color: '#ff9f1c', x: 10, north: 20, floor: 0.9 }],
  ]);
  const harness = setupDistrictMapHarness({
    others,
    onCopyLandmarkLink: (target) => copiedTargets.push(target),
  });
  const { map, byId } = harness;

  try {
    map.open();
    map.syncVisitors();

    const copyBtn = byId.get('map-detail-copy-link');
    const landmarkPins = byId.get('modal-map-landmarks').children;
    const visitorPins = byId.get('modal-map-visitors').children;
    const transitPins = byId.get('modal-map-transit').children;

    assert.ok(landmarkPins.length > 0, 'expected landmark pins');
    assert.ok(visitorPins.length > 0, 'expected visitor pins');
    assert.ok(transitPins.length > 0, 'expected transit pins');

    // Selecting a landmark pin shows Copy link with localized Label-in-Name aria-label
    landmarkPins[0].dispatchEvent({ type: 'click' });
    assert.equal(copyBtn.hidden, false, 'Copy link must be visible for spot pins');
    assert.equal(copyBtn.textContent, t('map.copyLink'));
    assert.ok(
      copyBtn.getAttribute('aria-label').startsWith(copyBtn.textContent),
      'Copy link aria-label must start with its visible label in EN',
    );

    copyBtn.dispatchEvent({ type: 'click' });
    assert.equal(copiedTargets.length, 1);
    assert.equal(copiedTargets[0].spotId, landmarkPins[0].dataset.pinId);
    assert.ok(copiedTargets[0].title.length > 0);

    // Korean locale updates label and maintains Label-in-Name
    setLocale('ko');
    map.refreshLocale();
    assert.equal(copyBtn.textContent, t('map.copyLink'));
    assert.ok(
      copyBtn.getAttribute('aria-label').startsWith(copyBtn.textContent),
      'Copy link aria-label must start with its visible label in KO',
    );
    setLocale('en');
    map.refreshLocale();

    // Selecting a visitor pin hides Copy link and ignores clicks
    visitorPins[0].dispatchEvent({ type: 'click' });
    assert.equal(copyBtn.hidden, true, 'Copy link must be hidden for visitor pins');
    copyBtn.dispatchEvent({ type: 'click' });
    assert.equal(copiedTargets.length, 1, 'clicking hidden Copy link on visitor must not fire');

    // Selecting a transit hub pin shows Copy link linked to its co-located station spotId
    transitPins[0].dispatchEvent({ type: 'click' });
    assert.equal(copyBtn.hidden, false, 'Copy link must be visible for unified transit hub pins');
    copyBtn.dispatchEvent({ type: 'click' });
    assert.equal(copiedTargets.length, 2, 'clicking Copy link on transit hub pin must fire');
    assert.equal(
      copiedTargets[1].spotId,
      'grand-central-station',
      'transit hub pin Copy link must use the linked station spotId',
    );
  } finally {
    setLocale('en');
    harness.cleanup();
  }
});

test('District Map renders inline copy status, clears on navigation/close, and ignores stale async results', async () => {
  const { readFileSync } = await import('node:fs');
  const { DISTRICT_MAP_MODAL_HTML } = await import('../src/district-map-modal.js');
  const cssSrc = readFileSync(new URL('../src/district-map-modal.css', import.meta.url), 'utf8');

  // Verify markup places #map-detail-copy-status inside #map-detail-card and outside .map-detail-text
  const cardStart = DISTRICT_MAP_MODAL_HTML.indexOf('id="map-detail-card"');
  const textEnd = DISTRICT_MAP_MODAL_HTML.indexOf('<div class="map-detail-actions', cardStart);
  const statusIdx = DISTRICT_MAP_MODAL_HTML.indexOf('id="map-detail-copy-status"', cardStart);
  assert.ok(cardStart !== -1 && textEnd !== -1 && statusIdx > textEnd);
  assert.match(
    DISTRICT_MAP_MODAL_HTML,
    /<p id="map-detail-copy-status"[^>]*role="status"[^>]*aria-live="polite"[^>]*hidden><\/p>/,
  );
  assert.match(
    cssSrc,
    /\.map-copy-link-btn\s*\{[^}]*border:\s*1px solid var\(--control-border\);/,
    '.map-copy-link-btn must use var(--control-border) for >= 3:1 contrast',
  );
  assert.match(
    cssSrc,
    /\.map-detail-copy-status\s*\{[^}]*color:\s*#ffc174;[^}]*overflow-wrap:\s*anywhere;/,
    '.map-detail-copy-status must use #ffc174 and overflow-wrap: anywhere',
  );

  let nextResult = null;
  let pendingResolve = null;
  const harness = setupDistrictMapHarness({
    onCopyLandmarkLink: () => {
      if (nextResult === 'defer') {
        return new Promise((resolve) => {
          pendingResolve = resolve;
        });
      }
      return Promise.resolve(nextResult);
    },
  });
  const { map, byId } = harness;

  try {
    map.open();
    const copyBtn = byId.get('map-detail-copy-link');
    const copyStatus = byId.get('map-detail-copy-status');
    const detailClose = byId.get('map-detail-close');
    const landmarkPins = byId.get('modal-map-landmarks').children;
    assert.ok(landmarkPins.length >= 2, 'expected at least 2 landmark pins');

    // 1. Copy confirmation renders inline
    landmarkPins[0].dispatchEvent({ type: 'click' });
    assert.equal(copyStatus.hidden, true);
    nextResult = {
      copied: true,
      url: 'https://example.test/?landmark=plaza',
      statusText: 'Landmark link copied — Share this link to meet at Plaza.',
    };
    copyBtn.dispatchEvent({ type: 'click' });
    await Promise.resolve();
    await Promise.resolve();
    assert.equal(copyStatus.hidden, false);
    assert.equal(copyStatus.textContent, nextResult.statusText);

    // 2. Fallback URL renders inline when clipboard fails
    nextResult = {
      copied: false,
      url: 'https://example.test/?room=main&landmark=plaza',
      statusText: 'Copy landmark URL: https://example.test/?room=main&landmark=plaza',
    };
    copyBtn.dispatchEvent({ type: 'click' });
    await Promise.resolve();
    await Promise.resolve();
    assert.equal(copyStatus.hidden, false);
    assert.equal(copyStatus.textContent, nextResult.statusText);

    // 3. Switching pins clears inline status
    landmarkPins[1].dispatchEvent({ type: 'click' });
    assert.equal(copyStatus.hidden, true);
    assert.equal(copyStatus.textContent, '');

    // 4. Refreshing locale clears inline status
    nextResult = {
      copied: true,
      url: 'https://example.test/?landmark=other',
      statusText: 'Landmark link copied',
    };
    copyBtn.dispatchEvent({ type: 'click' });
    await Promise.resolve();
    await Promise.resolve();
    assert.equal(copyStatus.hidden, false);
    setLocale('ko');
    map.refreshLocale();
    assert.equal(copyStatus.hidden, true);
    assert.equal(copyStatus.textContent, '');
    setLocale('en');
    map.refreshLocale();

    // 5. Dismissing detail card clears inline status
    copyBtn.dispatchEvent({ type: 'click' });
    await Promise.resolve();
    await Promise.resolve();
    assert.equal(copyStatus.hidden, false);
    detailClose.dispatchEvent({ type: 'click' });
    assert.equal(copyStatus.hidden, true);
    assert.equal(copyStatus.textContent, '');

    // 6. Stale async copy result is ignored after switching pins
    landmarkPins[0].dispatchEvent({ type: 'click' });
    nextResult = 'defer';
    copyBtn.dispatchEvent({ type: 'click' });
    assert.equal(typeof pendingResolve, 'function');
    const resolvePin0 = pendingResolve;
    pendingResolve = null;

    landmarkPins[1].dispatchEvent({ type: 'click' });
    resolvePin0({
      copied: true,
      url: 'https://example.test/?landmark=pin0',
      statusText: 'Stale pin 0 status',
    });
    await Promise.resolve();
    await Promise.resolve();
    assert.equal(copyStatus.hidden, true);
    assert.equal(copyStatus.textContent, '');

    // 7. Stale async copy result is ignored after closing modal
    nextResult = 'defer';
    copyBtn.dispatchEvent({ type: 'click' });
    assert.equal(typeof pendingResolve, 'function');
    const resolveBeforeClose = pendingResolve;
    pendingResolve = null;

    map.close({ restoreFocus: false });
    resolveBeforeClose({
      copied: true,
      url: 'https://example.test/?landmark=pin1',
      statusText: 'Stale closed modal status',
    });
    await Promise.resolve();
    await Promise.resolve();
    assert.equal(copyStatus.hidden, true);
    assert.equal(copyStatus.textContent, '');
  } finally {
    setLocale('en');
    harness.cleanup();
  }
});

test('District Map tracks Residents and Alebrijes progress, subtabs, selection, waypoints, and EN/KO search', () => {
  const metNpcs = new Set([npcs[0].id]);
  const spottedAlebrijes = new Set([alebrijes[0].id]);
  const harness = setupDistrictMapHarness({ metNpcs, spottedAlebrijes });
  const { map, byId } = harness;

  try {
    map.open({ tab: 'journal' });

    const npcCount = byId.get('journal-npc-count');
    const alebrijeCount = byId.get('journal-alebrije-count');
    const npcsBtn = byId.get('journal-view-npcs');
    const alebrijesBtn = byId.get('journal-view-alebrijes');
    const searchInput = byId.get('map-search');

    assert.equal(npcCount.textContent, `1 / ${npcs.length}`);
    assert.equal(alebrijeCount.textContent, `1 / ${alebrijes.length}`);
    assert.equal(npcsBtn.textContent, t('map.journalResidentsCount', { count: npcs.length }));
    assert.equal(
      alebrijesBtn.textContent,
      t('map.journalAlebrijesCount', { count: alebrijes.length }),
    );

    // Switch to Residents subtab and verify entries and undiscovered filter
    npcsBtn.dispatchEvent({ type: 'click' });
    assert.equal(npcsBtn.getAttribute('aria-pressed'), 'true');
    const npcButtons = byId.get('journal-list').querySelectorAll('.journal-item-btn');
    assert.equal(npcButtons.length, npcs.length);

    // Click first resident entry to inspect detail card and set a waypoint
    npcButtons[0].dispatchEvent({ type: 'click' });
    assert.equal(byId.get('map-detail-card').hidden, false);
    byId.get('map-detail-waypoint').dispatchEvent({ type: 'click' });
    assert.equal(map.getWaypoint()?.kind, 'npc');

    // Switch to Alebrijes subtab and verify all 8 entries + live syncProgress update
    alebrijesBtn.dispatchEvent({ type: 'click' });
    assert.equal(alebrijesBtn.getAttribute('aria-pressed'), 'true');
    const alebrijeButtons = byId.get('journal-list').querySelectorAll('.journal-item-btn');
    assert.equal(alebrijeButtons.length, alebrijes.length);

    spottedAlebrijes.add(alebrijes[1].id);
    map.syncProgress();
    assert.equal(alebrijeCount.textContent, `2 / ${alebrijes.length}`);

    // Search for an alebrije by English name while on Landmarks -> auto-switches to Alebrijes
    byId.get('journal-view-landmarks').dispatchEvent({ type: 'click' });
    const alEnName = localizeAlebrije(alebrijes[0], 'en').name;
    searchInput.value = alEnName;
    searchInput.dispatchEvent({ type: 'input' });
    assert.equal(alebrijesBtn.getAttribute('aria-pressed'), 'true');
    assert.equal(byId.get('journal-list').querySelectorAll('.journal-item-btn').length, 1);

    // Search for an NPC by Korean role -> matches in Residents
    const npcKoRole = localizeNpc(npcs[0], 'ko').role;
    searchInput.value = npcKoRole;
    searchInput.dispatchEvent({ type: 'input' });
    assert.ok(
      Number(npcsBtn.textContent.match(/\d+/)?.[0] ?? 0) >= 1,
      'expected Korean NPC role search to match at least one resident',
    );
  } finally {
    setLocale('en');
    harness.cleanup();
  }
});

test('District Map enables Warp button on all 14 transit pins and invokes onTeleport with targetType transit', async () => {
  const { allTransitPlatforms } = await import('../shared/navigation.js');
  const expectedPlatforms = allTransitPlatforms();
  assert.equal(expectedPlatforms.length, worldCounts.transitPlatforms);

  const teleports = [];
  const harness = setupDistrictMapHarness({
    onTeleport: (payload) => teleports.push(payload),
  });
  const { map, byId } = harness;

  try {
    setLocale('en');
    map.open();

    const warpBtn = byId.get('map-detail-warp');
    const copyBtn = byId.get('map-detail-copy-link');
    const transitPins = byId.get('modal-map-transit').children;
    assert.equal(transitPins.length, expectedPlatforms.length);

    for (const pin of transitPins) {
      const platformId = pin.getAttribute('data-pin-id');
      pin.dispatchEvent({ type: 'click' });
      assert.equal(warpBtn.hidden, false, `Warp button must be visible for ${platformId}`);
      assert.equal(warpBtn.disabled, false, `Warp button must be enabled for ${platformId}`);
      assert.equal(warpBtn.textContent, t('teleport.warpHere'));
      assert.ok(
        warpBtn.getAttribute('aria-label').startsWith(warpBtn.textContent),
        `Warp aria-label must start with visible label for ${platformId} in EN`,
      );
      assert.equal(
        copyBtn.hidden,
        false,
        `Copy link button must be visible for linked transit pin ${platformId}`,
      );
      warpBtn.dispatchEvent({ type: 'click' });
    }

    assert.deepEqual(
      teleports,
      expectedPlatforms.map((platform) => ({
        targetType: 'transit',
        platformId: platform.id,
      })),
    );

    // Korean locale refreshes Warp button label and preserves Label-in-Name
    setLocale('ko');
    map.refreshLocale();
    assert.equal(warpBtn.hidden, false);
    assert.equal(warpBtn.disabled, false);
    assert.equal(warpBtn.textContent, t('teleport.warpHere'));
    assert.ok(
      warpBtn.getAttribute('aria-label').startsWith(warpBtn.textContent),
      'Warp aria-label must start with visible label for transit pin in KO',
    );
  } finally {
    setLocale('en');
    harness.cleanup();
  }
});

test('all alebrije waypoints resolve to standable ground with orbitFloor preserved and stay active on ground proximity', () => {
  const reached = [];
  const harness = setupDistrictMapHarness({
    onWaypointReached: (target) => reached.push(target),
  });
  const { map, byId } = harness;

  try {
    setLocale('en');
    map.open();

    // Verify helper resolves every alebrije to standable outdoor ground within overhead sighting range
    // while keeping orbit altitude in orbitFloor.
    for (const al of alebrijes) {
      const resolved = resolveAlebrijeGroundPoint(al);
      assert.equal(
        resolved.orbitFloor,
        al.cy ?? 0,
        `${al.id} must preserve orbit altitude in orbitFloor`,
      );
      assert.equal(
        canStand(resolved.x, resolved.north, resolved.floor),
        true,
        `${al.id} must resolve to standable ground`,
      );
      const regionName = regionAt(resolved.x, resolved.north, resolved.floor)?.[0] ?? '';
      assert.equal(
        isEnclosedLocation({ regionName }),
        false,
        `${al.id} must resolve to an outdoor surface (got enclosed region "${regionName}")`,
      );
      const ground = floorAt(resolved.x, resolved.north, resolved.floor);
      assert.ok(
        Math.abs(resolved.floor - ground) <= 3.2,
        `${al.id} floor ${resolved.floor} must stay within 3.2m of floorAt (${ground})`,
      );
      const maxOverheadRange = Math.max(36, Math.max(al.rx || 0, al.rz || 0) + 2);
      const offsetDist = Math.hypot(resolved.x - (al.cx ?? 0), resolved.north - -(al.cz ?? 0));
      assert.ok(
        offsetDist <= maxOverheadRange,
        `${al.id} standable outdoor offset ${offsetDist.toFixed(2)}m must stay within ${maxOverheadRange}m overhead sighting range`,
      );
    }

    // Specifically verify the 3 unwalkable/enclosed orbit centers snap cleanly onto standable outdoor terrain
    for (const unwalkableId of [
      'alebrije-plaza-jaguar',
      'alebrije-station-owl',
      'alebrije-terrace-hummingbird',
      'alebrije-west-hills-moth',
    ]) {
      const al = alebrijes.find((entry) => entry.id === unwalkableId);
      assert.ok(al, `expected ${unwalkableId} in district alebrijes`);
      const resolved = resolveAlebrijeGroundPoint(al);
      assert.equal(canStand(resolved.x, resolved.north, resolved.floor), true);
      const regionName = regionAt(resolved.x, resolved.north, resolved.floor)?.[0] ?? '';
      assert.equal(
        isEnclosedLocation({ regionName }),
        false,
        `${unwalkableId} must resolve outside enclosed regions (got "${regionName}")`,
      );
      const maxOverheadRange = Math.max(36, Math.max(al.rx || 0, al.rz || 0) + 2);
      assert.ok(
        Math.hypot(resolved.x - al.cx, resolved.north - -al.cz) <= maxOverheadRange,
        `expected ${unwalkableId} to snap within ${maxOverheadRange}m overhead sighting range`,
      );
    }

    // Track every alebrije via the journal UI, verify ground coordinates, and complete arrival
    byId.get('journal-view-alebrijes').dispatchEvent({ type: 'click' });
    const buttons = byId.get('journal-list').querySelectorAll('.journal-item-btn');
    assert.equal(buttons.length, alebrijes.length);

    const waypointBtn = byId.get('map-detail-waypoint');
    for (const btn of buttons) {
      // Move player far away before tracking so waypoint isn't immediately cleared
      harness.setSelf({
        id: 'self',
        name: 'Miguel',
        color: '#ffd166',
        x: -999,
        north: -999,
        floor: 0,
        angle: 0,
      });
      btn.dispatchEvent({ type: 'click' });
      waypointBtn.dispatchEvent({ type: 'click' });

      const wp = map.getWaypoint();
      assert.equal(wp?.kind, 'alebrije');
      assert.equal(
        canStand(wp.x, wp.north, wp.floor),
        true,
        `active waypoint for ${wp.id} must be standable`,
      );
      const ground = floorAt(wp.x, wp.north, wp.floor);
      assert.ok(
        Math.abs(wp.floor - ground) <= 3.2,
        `active waypoint for ${wp.id} must be at ground floor, got ${wp.floor} vs ${ground}`,
      );

      // Stand at the resolved ground waypoint -> checkWaypointReached keeps aerial waypoint active until sighting or manual clear
      harness.setSelf({
        id: 'self',
        name: 'Miguel',
        color: '#ffd166',
        x: wp.x,
        north: wp.north,
        floor: wp.floor,
        angle: 0,
      });
      assert.equal(
        map.checkWaypointReached(),
        false,
        `standing at ${wp.id} ground point must not auto-clear aerial waypoint`,
      );
      assert.equal(
        map.getWaypoint()?.id,
        wp.id,
        `${wp.id} waypoint must stay active on ground proximity`,
      );
    }

    assert.equal(reached.length, 0);
  } finally {
    setLocale('en');
    harness.cleanup();
  }
});

test('alebrije live orbit projection yields zero enclosed waypoints across 72 angles, hills metadata is clean, and modal count is dynamic', () => {
  // 1. Hills alebrije district metadata assigns West Hills / East Hills cleanly
  const expectedHillsDistricts = new Map([
    ['alebrije-terrace-hummingbird', 'West Hills'],
    ['alebrije-west-hills-moth', 'West Hills'],
    ['alebrije-east-hills-quetzal', 'East Hills'],
  ]);
  for (const [id, expectedDistrict] of expectedHillsDistricts) {
    const al = alebrijes.find((entry) => entry.id === id);
    assert.ok(al, `expected ${id} in district alebrijes`);
    assert.equal(al.district, expectedDistrict, `${id} must be assigned to ${expectedDistrict}`);
  }

  // 2. Sampling 72 orbit angles per alebrije with static fallback yields 0 enclosed and 0 unstandable waypoints
  for (const al of alebrijes) {
    const staticFallback = resolveAlebrijeGroundPoint(al);
    const maxOverheadRange = Math.max(36, Math.max(al.rx || 0, al.rz || 0) + 2);
    for (let i = 0; i < 72; i += 1) {
      const theta = (i * Math.PI * 2) / 72;
      const rawX = al.cx + Math.cos(theta) * al.rx;
      const rawNorth = -(al.cz + Math.sin(theta) * al.rz);
      const projected = projectAlebrijeGroundPoint(rawX, rawNorth, al.cy, staticFallback);
      assert.equal(
        canStand(projected.x, projected.north, projected.floor),
        true,
        `${al.id} angle ${i} must project to standable ground`,
      );
      const regionName = regionAt(projected.x, projected.north, projected.floor)?.[0] ?? '';
      assert.equal(
        isEnclosedLocation({ regionName }),
        false,
        `${al.id} angle ${i} must not project into enclosed region "${regionName}"`,
      );
      const distToCreature = Math.hypot(projected.x - rawX, projected.north - rawNorth);
      assert.ok(
        distToCreature <= maxOverheadRange,
        `${al.id} angle ${i} projected offset ${distToCreature.toFixed(2)}m exceeds overhead sighting range ${maxOverheadRange}m`,
      );
    }
  }

  // 3. Alebrijes journal dropdown normalizes districts and omits enclosed casa names
  const harness = setupDistrictMapHarness();
  try {
    setLocale('en');
    harness.map.open();
    harness.byId.get('journal-view-alebrijes').dispatchEvent({ type: 'click' });
    const select = harness.byId.get('journal-district-filter');
    const optionValues = select.children.map((opt) => opt.value);
    const optionLabels = select.children.map((opt) => opt.textContent);
    for (const label of optionLabels) {
      assert.equal(
        /\bcasa\b/i.test(label),
        false,
        `Alebrijes district dropdown must not contain enclosed casa label "${label}"`,
      );
    }
    assert.ok(optionValues.includes('West Hills'), 'expected West Hills in Alebrijes dropdown');
    assert.ok(optionValues.includes('East Hills'), 'expected East Hills in Alebrijes dropdown');

    select.value = 'West Hills';
    select.dispatchEvent({ type: 'change' });
    const westHillsItems = harness.byId.get('journal-list').querySelectorAll('.journal-item-btn');
    assert.equal(westHillsItems.length, 2, 'West Hills filter must list both West Hills alebrijes');

    select.value = 'East Hills';
    select.dispatchEvent({ type: 'change' });
    const eastHillsItems = harness.byId.get('journal-list').querySelectorAll('.journal-item-btn');
    assert.equal(eastHillsItems.length, 1, 'East Hills filter must list the East Hills alebrije');
  } finally {
    setLocale('en');
    harness.cleanup();
  }

  // 4. Modal markup uses dynamic alebrijes.length instead of stale hardcoded 10
  assert.ok(
    DISTRICT_MAP_MODAL_HTML.includes(`0 / ${alebrijes.length}`),
    `expected DISTRICT_MAP_MODAL_HTML to include "0 / ${alebrijes.length}"`,
  );
  assert.ok(
    DISTRICT_MAP_MODAL_HTML.includes(`Alebrijes (${alebrijes.length})`),
    `expected DISTRICT_MAP_MODAL_HTML to include "Alebrijes (${alebrijes.length})"`,
  );
  assert.equal(DISTRICT_MAP_MODAL_HTML.includes('0 / 10'), false);
  assert.equal(DISTRICT_MAP_MODAL_HTML.includes('Alebrijes (10)'), false);
  const dynamicHtml = buildDistrictMapModalHtml(alebrijes.length + 3);
  assert.ok(dynamicHtml.includes(`0 / ${alebrijes.length + 3}`));
  assert.ok(dynamicHtml.includes(`Alebrijes (${alebrijes.length + 3})`));
});

test('unified transit hub pins show discovery status, station type, Warp, Waypoint, Copy link, and route Exploration Journal station clicks', () => {
  const teleports = [];
  const copiedLinks = [];
  const discoveredSpots = new Set();
  const harness = setupDistrictMapHarness({
    discoveredSpots,
    onTeleport: (payload) => teleports.push(payload),
    onCopyLandmarkLink: (payload) => {
      copiedLinks.push(payload);
      return { copied: true, url: `https://example.test/?landmark=${payload.spotId}` };
    },
  });
  const { map, byId } = harness;

  try {
    setLocale('en');
    map.open();

    const landmarkPins = byId.get('modal-map-landmarks').children;
    const transitPins = byId.get('modal-map-transit').children;
    assert.equal(landmarkPins.length, worldCounts.nonStationSpots);
    assert.equal(transitPins.length, worldCounts.transitPlatforms);

    // Transit filter dims all 71 non-station landmarks and leaves all 14 transit hub pins unobstructed
    const filterBar = byId.get('map-filter-bar');
    const transitChip = filterBar
      .querySelectorAll('.map-filter-chip')
      .find((btn) => btn.getAttribute('data-filter') === 'transit');
    assert.ok(transitChip);
    filterBar.dispatchEvent({ type: 'click', target: transitChip });
    assert.equal(
      landmarkPins.every((pin) => pin.classList.contains('is-dimmed')),
      true,
      'Transit filter must dim all 71 non-station landmark pins',
    );
    assert.equal(
      transitPins.every((pin) => !pin.classList.contains('is-dimmed')),
      true,
      'Transit filter must keep all 14 transit hub pins visible and unobstructed',
    );

    // Clicking each of the 14 transit pins shows station type, discovery status, Warp, Waypoint, and Copy link
    const expectedStationByPlatform = {
      'trolley:central': 'grand-central-station',
      'trolley:east': 'station-mirador-este',
      'trolley:north': 'station-panteon-norte',
      'trolley:velas': 'station-mirador-velas',
      'trolley:northwest': 'station-acantilado-noroeste',
      'trolley:west-mirador': 'station-mirador-oeste',
      'trolley:west': 'station-mercado-oeste',
      'trolley:west-hills': 'station-terrazas-oeste',
      'trolley:south': 'station-puerta-sur',
      'trolley:lower-city': 'station-ciudad-baja',
      'teleferico-norte:start': 'station-crown-hub',
      'teleferico-norte:end': 'station-mirador-estrellas',
      'teleferico-este:start': 'station-crown-hub',
      'teleferico-este:end': 'station-sala-mirador',
    };
    const warpBtn = byId.get('map-detail-warp');
    const copyBtn = byId.get('map-detail-copy-link');
    const waypointBtn = byId.get('map-detail-waypoint');
    const detailMeta = byId.get('map-detail-meta');
    const detailExtra = byId.get('map-detail-extra');

    for (const pin of transitPins) {
      const platformId = pin.getAttribute('data-pin-id');
      const linkedStationId = expectedStationByPlatform[platformId];
      assert.ok(linkedStationId, `expected linked station spot for ${platformId}`);
      pin.dispatchEvent({ type: 'click' });
      assert.equal(byId.get('map-detail-card').hidden, false);
      assert.equal(warpBtn.hidden, false);
      assert.equal(waypointBtn.hidden, false);
      assert.equal(copyBtn.hidden, false);
      assert.ok(detailMeta.children.some((c) => c.textContent === t('map.undiscovered')));
      assert.ok(
        detailExtra.textContent === t('map.trolleyStation') ||
          detailExtra.textContent === t('map.cableCarTerminal'),
        `expected station type in detailExtra, got: ${detailExtra.textContent}`,
      );
      copyBtn.dispatchEvent({ type: 'click' });
      assert.equal(
        copiedLinks.at(-1)?.spotId,
        linkedStationId,
        `Copy link for ${platformId} must use linked station spotId`,
      );
    }

    // Discovering the currently selected hub updates both detail card and .transit-pin state
    const crownPin = transitPins.find(
      (pin) => pin.getAttribute('data-pin-id') === 'teleferico-norte:start',
    );
    crownPin.dispatchEvent({ type: 'click' });
    discoveredSpots.add('station-crown-hub');
    map.syncProgress();
    assert.ok(detailMeta.children.some((c) => c.textContent === t('map.discovered')));
    assert.equal(crownPin.classList.contains('is-discovered'), true);

    // Clicking a kind === "station" row in the Exploration Journal selects and highlights the linked .transit-pin
    const crownSpot = spots.find((s) => s.id === 'station-crown-hub');
    const crownTitle = localizeSpot(crownSpot).name;
    const journalBtns = byId.get('journal-list').querySelectorAll('.journal-item-btn');
    assert.equal(
      journalBtns.length,
      worldCounts.spots,
      `Exploration Journal must keep all ${worldCounts.spots} landmarks`,
    );
    assert.ok(
      landmarkPins.some((pin) => pin.getAttribute('data-pin-id') === 'east-overlook-pavilion'),
      'expected east-overlook-pavilion landmark pin on district map',
    );
    const crownJournalBtn = journalBtns.find(
      (btn) => btn.querySelector('.journal-item-title')?.textContent === crownTitle,
    );
    assert.ok(crownJournalBtn, 'expected Crown Hub row in Exploration Journal');

    // Deselect first by selecting a non-station pin, then click the journal station row
    landmarkPins[0].dispatchEvent({ type: 'click' });
    assert.equal(crownPin.classList.contains('is-selected'), false);

    crownJournalBtn.dispatchEvent({ type: 'click' });
    assert.equal(
      crownPin.classList.contains('is-selected'),
      true,
      'clicking a station row in Exploration Journal must highlight its linked .transit-pin',
    );
    assert.equal(crownJournalBtn.classList.contains('is-selected'), true);
    assert.equal(warpBtn.hidden, false);
    assert.equal(copyBtn.hidden, false);
    warpBtn.dispatchEvent({ type: 'click' });
    assert.deepEqual(teleports.at(-1), {
      targetType: 'transit',
      platformId: 'teleferico-norte:start',
    });
  } finally {
    setLocale('en');
    harness.cleanup();
  }
});

test('Resident and Alebrije map pins are opt-in, refresh live snapshot coordinates, and support keyboard/progress/locale sync', () => {
  const patrollingNpc = npcs.find((n) => n.id === 'npc-lower-stroll-1') ?? npcs[0];
  const staticStart = patrollingNpc.path?.[0] ?? [0, 0, patrollingNpc.floor ?? 0];
  let liveNpcPos = {
    id: patrollingNpc.id,
    x: staticStart[0] + 62.5,
    north: staticStart[1] + 44.25,
    floor: patrollingNpc.floor ?? 0,
  };
  let liveAlebrijes = [
    {
      id: alebrijes[0].id,
      x: (alebrijes[0].cx ?? 0) + 28.5,
      north: -(alebrijes[0].cz ?? 0) + 19.75,
      floor: (alebrijes[0].cy ?? 26) + 3,
    },
  ];

  const metNpcs = new Set();
  const spottedAlebrijes = new Set();
  const harness = setupDistrictMapHarness({
    getNpcs: () => [liveNpcPos],
    getAlebrijes: () => liveAlebrijes,
    metNpcs,
    spottedAlebrijes,
  });
  const { map, byId } = harness;

  try {
    const npcsLayer = byId.get('modal-map-npcs');
    const alebrijesLayer = byId.get('modal-map-alebrijes');
    const landmarksLayer = byId.get('modal-map-landmarks');
    const filterBar = byId.get('map-filter-bar');
    const filterChips = filterBar.querySelectorAll('.map-filter-chip');
    const clickFilter = (id) => {
      const chip = filterChips.find((c) => c.dataset.filter === id);
      filterBar.dispatchEvent({ type: 'click', target: chip });
    };

    // Before open(): character layers must remain unhydrated
    assert.equal(npcsLayer.children.length, 0);
    assert.equal(alebrijesLayer.children.length, 0);

    // On open() under default All filter with empty search and no selection: 0 character pins clutter the canvas
    map.open();
    assert.equal(npcsLayer.children.length, 0);
    assert.equal(alebrijesLayer.children.length, 0);

    // Activating Residents filter renders all 69 resident pins at live snapshot positions and dims landmarks
    clickFilter('npcs');
    assert.equal(npcsLayer.children.length, npcs.length);
    assert.equal(alebrijesLayer.children.length, 0);
    assert.equal(landmarksLayer.children[0].classList.contains('is-dimmed'), true);

    const npcPin = npcsLayer.children.find((el) => el.dataset.pinId === patrollingNpc.id);
    assert.ok(npcPin, 'expected patrolling resident pin');
    assert.equal(
      npcPin.getAttribute('transform'),
      `translate(${liveNpcPos.x.toFixed(2)} ${(-liveNpcPos.north).toFixed(2)})`,
    );
    assert.equal(npcPin.querySelector('use')?.getAttribute('href'), '#map-pin-npc');
    assert.equal(npcPin.classList.contains('is-discovered'), false);

    // Keyboard activation (Enter) opens detail card with live coordinates, nearest transit, and highlights pin
    npcPin.dispatchEvent({ type: 'keydown', key: 'Enter' });
    assert.equal(byId.get('map-detail-card').hidden, false);
    assert.equal(npcPin.classList.contains('is-selected'), true);
    assert.equal(byId.get('map-detail-title').textContent, localizeNpc(patrollingNpc, 'en').name);
    assert.match(byId.get('map-detail-extra').textContent, /^Nearest transit: /);

    // Setting waypoint uses live snapshot coordinates rather than static path[0]
    byId.get('map-detail-waypoint').dispatchEvent({ type: 'click' });
    assert.equal(map.getWaypoint()?.kind, 'npc');
    assert.equal(map.getWaypoint()?.x, liveNpcPos.x);
    assert.equal(map.getWaypoint()?.north, liveNpcPos.north);

    // syncProgress updates met state and aria-label on the resident pin
    metNpcs.add(patrollingNpc.id);
    map.syncProgress();
    assert.equal(npcPin.classList.contains('is-discovered'), true);
    assert.ok(npcPin.getAttribute('aria-label').includes(t('map.discovered')));

    // Dismissing detail card and returning to All filter clears unselected resident pins
    byId.get('map-detail-close').dispatchEvent({ type: 'click' });
    clickFilter('all');
    assert.equal(npcsLayer.children.length, 0);

    // Selecting patrolling resident from Journal refreshes live position, pans to it, and reveals/highlights its pin
    liveNpcPos = {
      id: patrollingNpc.id,
      x: staticStart[0] + 85.0,
      north: staticStart[1] - 12.5,
      floor: patrollingNpc.floor ?? 0,
    };
    byId.get('journal-view-npcs').dispatchEvent({ type: 'click' });
    const npcJournalBtns = byId.get('journal-list').querySelectorAll('.journal-item-btn');
    const targetName = localizeNpc(patrollingNpc, 'en').name;
    const targetBtn = npcJournalBtns.find((b) =>
      b.querySelector('.journal-item-title')?.textContent.includes(targetName),
    );
    assert.ok(targetBtn, 'expected patrolling resident button in Journal');
    targetBtn.dispatchEvent({ type: 'click' });

    assert.equal(
      npcsLayer.children.length,
      1,
      'Journal selection under All filter must reveal only the selected resident pin',
    );
    const highlightedNpcPin = npcsLayer.children[0];
    assert.equal(highlightedNpcPin.dataset.pinId, patrollingNpc.id);
    assert.equal(highlightedNpcPin.classList.contains('is-selected'), true);
    assert.equal(
      highlightedNpcPin.getAttribute('transform'),
      `translate(${liveNpcPos.x.toFixed(2)} ${(-liveNpcPos.north).toFixed(2)})`,
    );

    // Focus visibility (ensurePinVisible) keeps focused character pin inside viewBox when zoomed in
    const svg = byId.get('district-map-svg');
    byId.get('map-zoom-in').dispatchEvent({ type: 'click' });
    highlightedNpcPin.dispatchEvent({ type: 'focus' });
    const vbParts = svg.getAttribute('viewBox').split(' ').map(Number);
    const vbCenterX = vbParts[0] + vbParts[2] / 2;
    const vbCenterY = vbParts[1] + vbParts[3] / 2;
    assert.ok(Math.abs(vbCenterX - liveNpcPos.x) < 100);
    assert.ok(Math.abs(vbCenterY - -liveNpcPos.north) < 100);

    // Activating Alebrijes filter renders all alebrije pins at live positions (and orbit fallback for others)
    byId.get('map-detail-close').dispatchEvent({ type: 'click' });
    clickFilter('alebrijes');
    assert.equal(alebrijesLayer.children.length, alebrijes.length);
    const liveAlPin = alebrijesLayer.children.find((el) => el.dataset.pinId === alebrijes[0].id);
    assert.ok(liveAlPin, 'expected live alebrije pin');
    assert.equal(liveAlPin.querySelector('use')?.getAttribute('href'), '#map-pin-alebrije');
    const staticAlFallback = resolveAlebrijeGroundPoint(alebrijes[0]);
    const expectedLiveAl = projectAlebrijeGroundPoint(
      liveAlebrijes[0].x,
      liveAlebrijes[0].north,
      liveAlebrijes[0].floor,
      staticAlFallback,
    );
    assert.equal(
      liveAlPin.getAttribute('transform'),
      `translate(${expectedLiveAl.x.toFixed(2)} ${(-expectedLiveAl.north).toFixed(2)})`,
    );

    // Spacebar activation + syncProgress spotted update + KO locale refresh
    liveAlPin.dispatchEvent({ type: 'keydown', key: ' ' });
    assert.equal(liveAlPin.classList.contains('is-selected'), true);
    spottedAlebrijes.add(alebrijes[0].id);
    map.syncProgress();
    assert.equal(liveAlPin.classList.contains('is-discovered'), true);

    setLocale('ko');
    map.refreshLocale();
    assert.ok(liveAlPin.getAttribute('aria-label').includes('알레브리헤'));
    setLocale('en');
    map.refreshLocale();

    // Unloaded alebrije fallback: when getAlebrijes returns [], selecting from Journal falls back to orbit center
    byId.get('map-detail-close').dispatchEvent({ type: 'click' });
    clickFilter('all');
    assert.equal(alebrijesLayer.children.length, 0);
    liveAlebrijes = [];
    byId.get('journal-view-alebrijes').dispatchEvent({ type: 'click' });
    const alBtns = byId.get('journal-list').querySelectorAll('.journal-item-btn');
    const firstAlName = localizeAlebrije(alebrijes[0], 'en').name;
    const firstAlBtn = alBtns.find((b) =>
      b.querySelector('.journal-item-title')?.textContent.includes(firstAlName),
    );
    firstAlBtn.dispatchEvent({ type: 'click' });

    const fallbackPoint = resolveAlebrijeGroundPoint(alebrijes[0]);
    assert.equal(alebrijesLayer.children.length, 1);
    assert.equal(alebrijesLayer.children[0].classList.contains('is-selected'), true);
    assert.equal(
      alebrijesLayer.children[0].getAttribute('transform'),
      `translate(${fallbackPoint.x.toFixed(2)} ${(-fallbackPoint.north).toFixed(2)})`,
    );

    // Search query under All filter reveals matching resident pins with is-search-match
    byId.get('map-detail-close').dispatchEvent({ type: 'click' });
    const searchInput = byId.get('map-search');
    searchInput.value = targetName;
    searchInput.dispatchEvent({ type: 'input' });
    assert.ok(
      npcsLayer.children.some(
        (el) => el.dataset.pinId === patrollingNpc.id && el.classList.contains('is-search-match'),
      ),
      'search match under All filter must reveal matching resident pin with is-search-match',
    );
  } finally {
    setLocale('en');
    harness.cleanup();
  }
});

test('alebrije detail card shows localized sky altitude, sets orbitFloor on waypoint, and keeps aerial waypoint active on ground proximity', () => {
  const reached = [];
  const harness = setupDistrictMapHarness({
    onWaypointReached: (target) => reached.push(target),
  });
  const { map, byId } = harness;

  try {
    setLocale('en');
    map.open();
    byId.get('journal-view-alebrijes').dispatchEvent({ type: 'click' });
    const targetAl = alebrijes[0];
    const targetAlName = localizeAlebrije(targetAl, 'en').name;
    const firstAlBtn = byId
      .get('journal-list')
      .querySelectorAll('.journal-item-btn')
      .find((btn) => btn.querySelector('.journal-item-title')?.textContent.includes(targetAlName));
    assert.ok(firstAlBtn);
    firstAlBtn.dispatchEvent({ type: 'click' });

    const detailMeta = byId.get('map-detail-meta');
    const expectedEnSky = t('map.skyAltitude', { value: (targetAl.cy ?? 0).toFixed(1) });
    assert.ok(
      detailMeta.children[0].textContent.includes(expectedEnSky),
      `expected English sky altitude "${expectedEnSky}" in detail meta, got: ${detailMeta.children[0].textContent}`,
    );
    assert.ok(
      !detailMeta.children[0].textContent.includes('Elev.'),
      'alebrije detail card must not display terrace Elev. label',
    );

    setLocale('ko');
    map.refreshLocale();
    const expectedKoSky = t('map.skyAltitude', { value: (targetAl.cy ?? 0).toFixed(1) });
    assert.ok(
      detailMeta.children[0].textContent.includes(expectedKoSky),
      `expected Korean sky altitude "${expectedKoSky}" in detail meta, got: ${detailMeta.children[0].textContent}`,
    );
    setLocale('en');
    map.refreshLocale();

    byId.get('map-detail-waypoint').dispatchEvent({ type: 'click' });
    const wp = map.getWaypoint();
    assert.equal(wp?.kind, 'alebrije');
    assert.equal(wp?.orbitFloor, targetAl.cy);
    assert.ok(wp.floor < wp.orbitFloor - 10, 'waypoint floor must remain ground viewing floor');

    // Standing within 5.5m horizontally keeps the aerial waypoint active (regardless of floor delta)
    harness.setSelf({
      id: 'self',
      name: 'Miguel',
      color: '#ffd166',
      x: wp.x + 2,
      north: wp.north,
      floor: wp.floor + 6.5,
      angle: 0,
    });
    assert.equal(
      map.checkWaypointReached(),
      false,
      'aerial waypoint must stay active on ground proximity even within 5.5m horizontally',
    );
    assert.equal(map.getWaypoint()?.id, wp.id);
    assert.equal(reached.length, 0);

    // Ground landmark waypoint still enforces WAYPOINT_REACH_FLOOR (3.2m)
    const landmarkPin = byId.get('modal-map-landmarks').children[0];
    landmarkPin.dispatchEvent({ type: 'click' });
    byId.get('map-detail-waypoint').dispatchEvent({ type: 'click' });
    const groundWp = map.getWaypoint();
    assert.equal(groundWp?.kind, 'spot');
    harness.setSelf({
      id: 'self',
      name: 'Miguel',
      color: '#ffd166',
      x: groundWp.x,
      north: groundWp.north,
      floor: groundWp.floor + 5.0,
      angle: 0,
    });
    assert.equal(
      map.checkWaypointReached(),
      false,
      'ground landmark waypoint must still require floorDiff <= 3.2m',
    );
    assert.ok(
      map.getWaypoint(),
      'ground landmark waypoint must remain active when floorDiff > 3.2m',
    );
  } finally {
    setLocale('en');
    harness.cleanup();
  }
});

test('transient SVG selection reticle renders for Event, Resident, and Alebrije selections, preserves active waypoint, and clears on dismiss or static pin selection', () => {
  const harness = setupDistrictMapHarness();
  const { map, byId } = harness;

  try {
    setLocale('en');
    map.open();
    const selectionLayer = byId.get('modal-map-selection');
    assert.equal(selectionLayer.children.length, 0, 'selection reticle starts empty');

    // Set an active landmark waypoint first to verify journal inspection leaves it intact
    const firstLandmark = byId.get('modal-map-landmarks').children[0];
    firstLandmark.dispatchEvent({ type: 'click' });
    assert.equal(
      selectionLayer.children.length,
      0,
      'selecting a static landmark pin must not render transient selection reticle',
    );
    byId.get('map-detail-waypoint').dispatchEvent({ type: 'click' });
    const initialWaypointId = map.getWaypoint()?.id;
    assert.ok(initialWaypointId);

    // 1. Selecting a Walking Event renders a single selection reticle at event coordinates without replacing waypoint
    byId.get('journal-view-events').dispatchEvent({ type: 'click' });
    const firstEventBtn = byId.get('journal-list').querySelector('.journal-item-btn');
    assert.ok(firstEventBtn);
    firstEventBtn.dispatchEvent({ type: 'click' });

    assert.equal(selectionLayer.children.length, 1);
    const reticle = selectionLayer.children[0];
    assert.ok(reticle.classList.contains('map-selection-reticle'));
    assert.equal(reticle.getAttribute('data-selection-kind'), 'event');
    assert.ok(reticle.querySelector('.pin-scale-group'), 'reticle must scale via .pin-scale-group');
    assert.equal(
      map.getWaypoint()?.id,
      initialWaypointId,
      'inspecting an event must keep existing active waypoint intact',
    );

    // 2. Switching to a Resident reuses the single reticle and updates its kind/transform
    byId.get('journal-view-npcs').dispatchEvent({ type: 'click' });
    const firstNpcBtn = byId.get('journal-list').querySelector('.journal-item-btn');
    assert.ok(firstNpcBtn);
    firstNpcBtn.dispatchEvent({ type: 'click' });
    assert.equal(selectionLayer.children.length, 1);
    assert.equal(selectionLayer.children[0], reticle);
    assert.equal(reticle.getAttribute('data-selection-kind'), 'npc');
    assert.equal(map.getWaypoint()?.id, initialWaypointId);

    // 3. Switching to an Alebrije moves the reticle to the alebrije coordinates
    byId.get('journal-view-alebrijes').dispatchEvent({ type: 'click' });
    const firstAlBtn = byId.get('journal-list').querySelector('.journal-item-btn');
    assert.ok(firstAlBtn);
    firstAlBtn.dispatchEvent({ type: 'click' });
    assert.equal(selectionLayer.children.length, 1);
    assert.equal(selectionLayer.children[0], reticle);
    assert.equal(reticle.getAttribute('data-selection-kind'), 'alebrije');

    // 4. Selecting a static transit pin removes the transient selection reticle
    const firstTransit = byId.get('modal-map-transit').children[0];
    firstTransit.dispatchEvent({ type: 'click' });
    assert.equal(
      selectionLayer.children.length,
      0,
      'selecting a static transit pin must remove the transient selection reticle',
    );

    // 5. Re-selecting an Event and dismissing the detail card removes the reticle
    firstEventBtn.dispatchEvent({ type: 'click' });
    assert.equal(selectionLayer.children.length, 1);
    byId.get('map-detail-close').dispatchEvent({ type: 'click' });
    assert.equal(
      selectionLayer.children.length,
      0,
      'dismissing the detail card must remove the transient selection reticle',
    );
  } finally {
    setLocale('en');
    harness.cleanup();
  }
});

test('formatAlebrijeColor converts 24-bit numeric colors and falls back safely for invalid values', () => {
  assert.equal(formatAlebrijeColor(0), '#000000');
  assert.equal(formatAlebrijeColor(3538932), '#35fff4');
  assert.equal(formatAlebrijeColor(0xffffff), '#ffffff');
  assert.equal(formatAlebrijeColor(undefined, '#c4a8ff'), '#c4a8ff');
  assert.equal(formatAlebrijeColor(null, '#ffc174'), '#ffc174');
  assert.equal(formatAlebrijeColor(Number.NaN, '#c4a8ff'), '#c4a8ff');
  assert.equal(formatAlebrijeColor(-1, '#c4a8ff'), '#c4a8ff');
  assert.equal(formatAlebrijeColor(0x1000000, '#ffc174'), '#ffc174');
});

test('alebrije journal rows and detail card render swatches, localized archetypes, sky altitude, and completion badges', () => {
  const metNpcs = new Set(npcs.slice(0, -1).map((n) => n.id));
  const spottedAlebrijes = new Set(alebrijes.slice(0, -1).map((a) => a.id));
  const harness = setupDistrictMapHarness({ metNpcs, spottedAlebrijes });
  const { map, byId } = harness;

  try {
    setLocale('en');
    map.open();

    // Progress rows are not yet complete
    const npcRow = byId.get('journal-npc-row');
    const npcBadge = byId.get('journal-npc-complete-badge');
    const alRow = byId.get('journal-alebrije-row');
    const alBadge = byId.get('journal-alebrije-complete-badge');
    assert.equal(npcRow.classList.contains('is-complete'), false);
    assert.equal(npcBadge.hidden, true);
    assert.equal(alRow.classList.contains('is-complete'), false);
    assert.equal(alBadge.hidden, true);

    // Switch to Alebrijes tab and inspect swatch + archetype title
    byId.get('journal-view-alebrijes').dispatchEvent({ type: 'click' });
    const targetAl = alebrijes[0];
    const enLoc = localizeAlebrije(targetAl, 'en');
    const targetBtn = byId
      .get('journal-list')
      .querySelectorAll('.journal-item-btn')
      .find((btn) => btn.querySelector('.journal-item-title')?.textContent.includes(enLoc.name));
    assert.ok(targetBtn, 'expected alebrije journal button');
    assert.equal(
      targetBtn.querySelector('.journal-item-title').textContent,
      `${enLoc.name} · ${enLoc.archetype}`,
    );

    const rowSwatch = targetBtn.querySelector('.alebrije-swatch');
    assert.ok(rowSwatch, 'expected decorative dual-color swatch in alebrije row');
    assert.equal(rowSwatch.getAttribute('aria-hidden'), 'true');
    assert.equal(rowSwatch.dataset.colorA, formatAlebrijeColor(targetAl.colA));
    assert.equal(rowSwatch.dataset.colorB, formatAlebrijeColor(targetAl.colB));

    // Clicking the alebrije row shows swatch, localized archetype, and orbitFloor sky altitude in detail card
    targetBtn.dispatchEvent({ type: 'click' });
    const detailMeta = byId.get('map-detail-meta');
    assert.ok(detailMeta.children[0].textContent.includes(enLoc.archetype));
    assert.ok(
      detailMeta.children[0].textContent.includes(
        t('map.skyAltitude', { value: (targetAl.cy ?? 0).toFixed(1) }),
      ),
    );
    const detailSwatch = detailMeta.querySelector('.detail-alebrije-swatch');
    assert.ok(detailSwatch, 'expected decorative dual-color swatch in alebrije detail card');
    assert.equal(detailSwatch.getAttribute('aria-hidden'), 'true');
    assert.equal(detailSwatch.dataset.colorA, formatAlebrijeColor(targetAl.colA));
    assert.equal(detailSwatch.dataset.colorB, formatAlebrijeColor(targetAl.colB));

    // Complete both collections -> .is-complete and completion badges appear in EN
    metNpcs.add(npcs[npcs.length - 1].id);
    spottedAlebrijes.add(alebrijes[alebrijes.length - 1].id);
    map.syncProgress();
    assert.equal(npcRow.classList.contains('is-complete'), true);
    assert.equal(npcBadge.hidden, false);
    assert.equal(npcBadge.textContent, t('map.journalCompleteBadge'));
    assert.equal(alRow.classList.contains('is-complete'), true);
    assert.equal(alBadge.hidden, false);
    assert.equal(alBadge.textContent, t('map.journalCompleteBadge'));

    // Switching to KO refreshes row title, detail card archetype/altitude, and completion badges in place
    setLocale('ko');
    map.refreshLocale();
    const koLoc = localizeAlebrije(targetAl, 'ko');
    assert.equal(
      targetBtn.querySelector('.journal-item-title').textContent,
      `${koLoc.name} · ${koLoc.archetype}`,
    );
    assert.equal(
      targetBtn.querySelector('.alebrije-swatch'),
      rowSwatch,
      'expected swatch DOM node to be reused in place across locale refresh',
    );
    assert.ok(detailMeta.children[0].textContent.includes(koLoc.archetype));
    assert.equal(npcBadge.textContent, t('map.journalCompleteBadge'));
    assert.equal(alBadge.textContent, t('map.journalCompleteBadge'));
  } finally {
    setLocale('en');
    harness.cleanup();
  }
});

test('live Alebrije snapshots snap onto standable ground and fall back to static standable point over void while preserving orbitFloor', () => {
  const targetAl = alebrijes[0];
  const staticPoint = resolveAlebrijeGroundPoint(targetAl);

  // Find a point near a known standable spot that is not directly standable at radius 0
  // but snaps to a nearby standable offset via findStandableOffset.
  let nearUnstandable = null;
  const anchor = spots[0];
  outer: for (let dx = -30; dx <= 30; dx += 0.5) {
    for (let dn = -30; dn <= 30; dn += 0.5) {
      const rx = anchor.x + dx;
      const rn = anchor.north + dn;
      const gf = floorAt(rx, rn, 0);
      if (canStand(rx, rn, gf ?? 0)) continue;
      const snapped = findStandableOffset(rx, rn, gf ?? 0);
      if (snapped && Math.hypot(snapped.x - rx, snapped.north - rn) > 0.25) {
        nearUnstandable = { rx, rn, snapped };
        break outer;
      }
    }
  }
  assert.ok(nearUnstandable, 'expected to find a near-standable unstandable coordinate in world');

  let liveAlebrijes = [
    {
      id: targetAl.id,
      x: nearUnstandable.rx,
      north: nearUnstandable.rn,
      floor: 38.5,
    },
  ];

  const harness = setupDistrictMapHarness({
    getAlebrijes: () => liveAlebrijes,
  });
  const { map, byId } = harness;

  try {
    map.open();
    const filterBar = byId.get('map-filter-bar');
    const alebrijesChip = filterBar
      .querySelectorAll('.map-filter-chip')
      .find((c) => c.dataset.filter === 'alebrijes');
    filterBar.dispatchEvent({ type: 'click', target: alebrijesChip });

    const alebrijesLayer = byId.get('modal-map-alebrijes');
    const pin = alebrijesLayer.children.find((el) => el.dataset.pinId === targetAl.id);
    assert.ok(pin, 'expected live alebrije pin');
    assert.equal(
      pin.getAttribute('transform'),
      `translate(${nearUnstandable.snapped.x.toFixed(2)} ${(-nearUnstandable.snapped.north).toFixed(2)})`,
      'pin over unstandable edge must snap to standable offset',
    );
    assert.equal(
      canStand(
        nearUnstandable.snapped.x,
        nearUnstandable.snapped.north,
        nearUnstandable.snapped.floor,
      ),
      true,
    );

    // Selecting and setting waypoint preserves snapped ground coordinates and live orbitFloor
    pin.dispatchEvent({ type: 'click' });
    byId.get('map-detail-waypoint').dispatchEvent({ type: 'click' });
    const wp = map.getWaypoint();
    assert.equal(wp.kind, 'alebrije');
    assert.equal(wp.x, nearUnstandable.snapped.x);
    assert.equal(wp.north, nearUnstandable.snapped.north);
    assert.equal(wp.floor, nearUnstandable.snapped.floor);
    assert.equal(wp.orbitFloor, 38.5);

    // Moving Alebrije over deep void (no standable point anywhere nearby) falls back to static standable coordinates while keeping live orbitFloor
    liveAlebrijes = [{ id: targetAl.id, x: 9999, north: 9999, floor: 44.2 }];
    assert.equal(findStandableOffset(9999, 9999, floorAt(9999, 9999, 0) ?? 0), null);
    map.flushVisitorMoves(1000);
    const fallbackWp = map.getWaypoint();
    assert.equal(fallbackWp.x, staticPoint.x);
    assert.equal(fallbackWp.north, staticPoint.north);
    assert.equal(fallbackWp.floor, staticPoint.floor);
    assert.equal(fallbackWp.orbitFloor, 44.2);
    assert.equal(
      pin.getAttribute('transform'),
      `translate(${staticPoint.x.toFixed(2)} ${(-staticPoint.north).toFixed(2)})`,
    );
  } finally {
    harness.cleanup();
  }
});

test('live Resident and Alebrije waypoints sync on movement, ignore sub-threshold jitter, preserve last valid point when omitted, and verify arrival at live coordinates', () => {
  const targetNpc = npcs.find((n) => Array.isArray(n.path) && n.path.length > 1) ?? npcs[0];
  const targetAl = alebrijes[0];
  const spotA = spots[0];
  const spotB =
    spots.find((s) => Math.hypot(s.x - spotA.x, s.north - spotA.north) > 30) ?? spots[1];

  const self = { id: 'self', name: 'Miguel', color: '#ffd166', x: 0, north: 0, floor: 0, angle: 0 };
  let liveNpcs = [{ id: targetNpc.id, x: spotA.x, north: spotA.north, floor: spotA.floor }];
  let liveAlebrijes = [{ id: targetAl.id, x: spotA.x, north: spotA.north, floor: 32 }];
  const waypointChanges = [];
  const waypointReaches = [];

  const harness = setupDistrictMapHarness({
    self,
    getNpcs: () => liveNpcs,
    getAlebrijes: () => liveAlebrijes,
    onWaypointChange: (wp) => waypointChanges.push(wp ? { ...wp } : null),
    onWaypointReached: (wp) => waypointReaches.push({ ...wp }),
  });
  const { map, byId } = harness;

  try {
    map.open();
    // Select Resident from Journal and set waypoint
    byId.get('journal-view-npcs').dispatchEvent({ type: 'click' });
    const npcName = localizeNpc(targetNpc, 'en').name;
    const npcBtn = byId
      .get('journal-list')
      .querySelectorAll('.journal-item-btn')
      .find((b) => b.querySelector('.journal-item-title')?.textContent.includes(npcName));
    npcBtn.dispatchEvent({ type: 'click' });
    byId.get('map-detail-waypoint').dispatchEvent({ type: 'click' });
    map.close();

    assert.equal(waypointChanges.length, 1);
    assert.equal(map.getWaypoint().x, spotA.x);
    assert.equal(map.getWaypoint().north, spotA.north);

    // Sub-threshold movement does not fire onWaypointChange
    liveNpcs = [
      { id: targetNpc.id, x: spotA.x + 0.05, north: spotA.north + 0.05, floor: spotA.floor },
    ];
    map.flushVisitorMoves(1000);
    assert.equal(
      waypointChanges.length,
      1,
      'sub-threshold Resident jitter must not fire onWaypointChange',
    );

    // Significant Resident movement updates waypoint and fires onWaypointChange
    liveNpcs = [{ id: targetNpc.id, x: spotA.x + 12, north: spotA.north - 8, floor: spotA.floor }];
    map.flushVisitorMoves(1100);
    assert.equal(waypointChanges.length, 2);
    assert.equal(map.getWaypoint().x, spotA.x + 12);
    assert.equal(map.getWaypoint().north, spotA.north - 8);

    // Omitting tracked Resident keeps last valid coordinates instead of clearing waypoint
    liveNpcs = [];
    map.flushVisitorMoves(1200);
    assert.equal(waypointChanges.length, 2);
    assert.ok(map.getWaypoint(), 'omitting tracked Resident must not clear waypoint');
    assert.equal(map.getWaypoint().x, spotA.x + 12);
    assert.equal(map.getWaypoint().north, spotA.north - 8);

    // Resident moves to spotB before checkWaypointReached runs; player walking to stale spotA+12 must NOT trigger arrival
    liveNpcs = [{ id: targetNpc.id, x: spotB.x, north: spotB.north, floor: spotB.floor }];
    self.x = spotA.x + 12;
    self.north = spotA.north - 8;
    self.floor = spotA.floor;
    map.syncSelf();
    assert.equal(
      waypointReaches.length,
      0,
      'arriving at stale Resident coordinates after target leaves must not fire onWaypointReached',
    );
    assert.equal(
      map.getWaypoint().x,
      spotB.x,
      'checkWaypointReached must sync live Resident coordinates',
    );
    assert.equal(map.getWaypoint().north, spotB.north);

    // Player reaching live spotB triggers arrival
    self.x = spotB.x;
    self.north = spotB.north;
    self.floor = spotB.floor;
    map.syncSelf();
    assert.equal(waypointReaches.length, 1);
    assert.equal(waypointReaches[0].kind, 'npc');
    assert.equal(waypointReaches[0].x, spotB.x);
    assert.equal(map.getWaypoint(), null);

    // Now test Alebrije live waypoint tracking and arrival
    waypointChanges.length = 0;
    waypointReaches.length = 0;
    self.x = 0;
    self.north = 0;
    self.floor = 0;

    map.open();
    byId.get('journal-view-alebrijes').dispatchEvent({ type: 'click' });
    const alName = localizeAlebrije(targetAl, 'en').name;
    const alBtn = byId
      .get('journal-list')
      .querySelectorAll('.journal-item-btn')
      .find((b) => b.querySelector('.journal-item-title')?.textContent.includes(alName));
    alBtn.dispatchEvent({ type: 'click' });
    byId.get('map-detail-waypoint').dispatchEvent({ type: 'click' });
    map.close();

    const staticFallback = resolveAlebrijeGroundPoint(targetAl);
    const expectedA = projectAlebrijeGroundPoint(spotA.x, spotA.north, 32, staticFallback);
    assert.equal(waypointChanges.length, 1);
    assert.equal(map.getWaypoint().x, expectedA.x);
    assert.equal(map.getWaypoint().north, expectedA.north);
    assert.equal(map.getWaypoint().orbitFloor, 32);

    // Move Alebrije to spotB; player arriving at stale expectedA must not trigger arrival
    liveAlebrijes = [{ id: targetAl.id, x: spotB.x, north: spotB.north, floor: 39 }];
    const expectedB = projectAlebrijeGroundPoint(spotB.x, spotB.north, 39, staticFallback);
    self.x = expectedA.x;
    self.north = expectedA.north;
    self.floor = expectedA.floor;
    map.syncSelf();
    assert.equal(waypointReaches.length, 0);
    assert.equal(waypointChanges.length, 2);
    assert.equal(map.getWaypoint().x, expectedB.x);
    assert.equal(map.getWaypoint().north, expectedB.north);
    assert.equal(map.getWaypoint().orbitFloor, 39);

    // Omitting tracked Alebrije preserves last valid standable coordinates
    liveAlebrijes = [];
    map.flushVisitorMoves(1500);
    assert.ok(map.getWaypoint());
    assert.equal(map.getWaypoint().x, expectedB.x);
    assert.equal(map.getWaypoint().north, expectedB.north);

    // Player reaching live snapped ground point under Alebrije keeps aerial waypoint active until sighting or manual clear
    self.x = expectedB.x;
    self.north = expectedB.north;
    self.floor = expectedB.floor;
    map.syncSelf();
    assert.equal(waypointReaches.length, 0);
    assert.equal(map.getWaypoint()?.kind, 'alebrije');
    assert.equal(map.getWaypoint()?.id, targetAl.id);
  } finally {
    harness.cleanup();
  }
});

test('open character map pins and selection reticle refresh on a throttled cadence and skip DOM writes when unchanged', () => {
  const targetNpc = npcs.find((n) => Array.isArray(n.path) && n.path.length > 1) ?? npcs[0];
  const start = targetNpc.path[0];
  let liveNpc = { id: targetNpc.id, x: start[0], north: start[1], floor: targetNpc.floor ?? 0 };

  const harness = setupDistrictMapHarness({
    getNpcs: () => [liveNpc],
  });
  const { map, byId } = harness;

  try {
    map.open();
    // Select Resident so its pin and selection reticle are visible
    byId.get('journal-view-npcs').dispatchEvent({ type: 'click' });
    const npcName = localizeNpc(targetNpc, 'en').name;
    const npcBtn = byId
      .get('journal-list')
      .querySelectorAll('.journal-item-btn')
      .find((b) => b.querySelector('.journal-item-title')?.textContent.includes(npcName));
    npcBtn.dispatchEvent({ type: 'click' });

    const npcsLayer = byId.get('modal-map-npcs');
    const pin = npcsLayer.children[0];
    const selectionLayer = byId.get('modal-map-selection');
    const reticle = selectionLayer.children[0];
    assert.ok(pin && reticle, 'expected visible resident pin and selection reticle');

    // First flush after movement updates pin transform and reticle
    liveNpc = {
      id: targetNpc.id,
      x: start[0] + 10,
      north: start[1] - 5,
      floor: targetNpc.floor ?? 0,
    };
    map.flushVisitorMoves(1000);
    const expectedT1 = `translate(${liveNpc.x.toFixed(2)} ${(-liveNpc.north).toFixed(2)})`;
    assert.equal(pin.getAttribute('transform'), expectedT1);
    assert.equal(reticle.getAttribute('transform'), expectedT1);

    // Movement within 250ms throttle window does not update pin yet
    liveNpc = {
      id: targetNpc.id,
      x: start[0] + 22,
      north: start[1] - 11,
      floor: targetNpc.floor ?? 0,
    };
    map.flushVisitorMoves(1100);
    assert.equal(
      pin.getAttribute('transform'),
      expectedT1,
      'character pin refresh must be throttled within refresh cadence',
    );

    // Flush past throttle window updates pin and reticle
    map.flushVisitorMoves(1300);
    const expectedT2 = `translate(${liveNpc.x.toFixed(2)} ${(-liveNpc.north).toFixed(2)})`;
    assert.equal(pin.getAttribute('transform'), expectedT2);
    assert.equal(reticle.getAttribute('transform'), expectedT2);

    // Spy on setAttribute to confirm unchanged coordinates cause 0 DOM writes
    let pinAttrWrites = 0;
    const origSetAttr = pin.setAttribute.bind(pin);
    pin.setAttribute = (...args) => {
      pinAttrWrites += 1;
      return origSetAttr(...args);
    };
    map.flushVisitorMoves(1700);
    assert.equal(
      pinAttrWrites,
      0,
      'unchanged character coordinates must skip DOM writes during throttled refresh',
    );
  } finally {
    harness.cleanup();
  }
});

test('Active NPC waypoint live-tracks patrolling residents with SVG threshold guard, arrival while standing still, static fallback, and modal open refresh', () => {
  const patrollingNpc = npcs.find((n) => n.id === 'npc-lower-stroll-1') ?? npcs[0];
  const staticStart = patrollingNpc.path?.[0] ?? [0, 0, patrollingNpc.floor ?? 0];
  const self = {
    id: 'self',
    name: 'Miguel',
    color: '#ffd166',
    x: staticStart[0] + 40,
    north: staticStart[1],
    floor: staticStart[2],
    angle: 0,
  };
  let liveAgent = {
    id: patrollingNpc.id,
    x: staticStart[0],
    north: staticStart[1],
    floor: staticStart[2],
  };
  let lookupCalls = 0;
  const reachedEvents = [];
  const waypointChanges = [];

  const harness = setupDistrictMapHarness({
    self,
    getNpcs: () => (liveAgent ? [liveAgent] : []),
    getNpcById: (id) => {
      lookupCalls += 1;
      return liveAgent && liveAgent.id === id ? liveAgent : null;
    },
    onWaypointReached: (target) => reachedEvents.push(target),
    onWaypointChange: (next) => waypointChanges.push(next),
  });
  const { map, byId } = harness;

  try {
    // No active waypoint: single guard with zero lookups
    assert.equal(map.syncTrackedNpcWaypoint(), false);
    assert.equal(lookupCalls, 0);

    // Non-NPC waypoint: single kind guard with zero lookups
    map.setWaypoint({
      kind: 'spot',
      id: 'plaza',
      title: 'Plaza',
      x: staticStart[0] + 100,
      north: staticStart[1] + 100,
      floor: 0,
    });
    assert.equal(map.syncTrackedNpcWaypoint(), false);
    assert.equal(lookupCalls, 0);

    // Set NPC waypoint on patrolling resident
    map.setWaypoint({
      kind: 'npc',
      id: patrollingNpc.id,
      title: localizeNpc(patrollingNpc, 'en').name,
      x: liveAgent.x,
      north: liveAgent.north,
      floor: liveAgent.floor,
    });
    const modalWaypoint = byId.get('modal-map-waypoint').children[0];
    const miniRing = byId.get('map-waypoint').children[0];
    const miniDot = byId.get('map-waypoint').children[1];
    assert.ok(modalWaypoint && miniRing && miniDot);

    let svgAttrWrites = 0;
    for (const el of [modalWaypoint, miniRing, miniDot]) {
      const origSetAttr = el.setAttribute.bind(el);
      el.setAttribute = (name, value) => {
        svgAttrWrites += 1;
        return origSetAttr(name, value);
      };
    }

    // Stationary resident triggers zero SVG DOM writes
    assert.equal(map.syncTrackedNpcWaypoint(), false);
    assert.equal(svgAttrWrites, 0);
    assert.equal(lookupCalls, 1);

    // Sub-threshold movement (< 0.05 m) updates waypoint coords but triggers zero SVG writes
    liveAgent.x += 0.02;
    assert.equal(map.syncTrackedNpcWaypoint(), false);
    assert.equal(map.getWaypoint().x, liveAgent.x);
    assert.equal(svgAttrWrites, 0);

    // Above-threshold movement updates modal transform, minimap dot/ring, and route waypoint label
    liveAgent.x = staticStart[0] + 15.25;
    liveAgent.north = staticStart[1] + 6.5;
    assert.equal(map.syncTrackedNpcWaypoint(), true);
    assert.equal(map.getWaypoint().x, liveAgent.x);
    assert.equal(map.getWaypoint().north, liveAgent.north);
    assert.equal(
      modalWaypoint.getAttribute('transform'),
      `translate(${liveAgent.x.toFixed(2)} ${(-liveAgent.north).toFixed(2)})`,
    );
    assert.equal(miniDot.getAttribute('cx'), liveAgent.x.toFixed(2));
    assert.equal(miniDot.getAttribute('cy'), liveAgent.north.toFixed(2));
    assert.ok(svgAttrWrites > 0);

    // Temporarily unavailable live NPC data falls back gracefully to last known coordinates
    const prevX = liveAgent.x;
    const prevNorth = liveAgent.north;
    const savedAgent = liveAgent;
    liveAgent = null;
    assert.equal(map.syncTrackedNpcWaypoint(), false);
    assert.equal(map.getWaypoint()?.x, prevX);
    assert.equal(map.getWaypoint()?.north, prevNorth);

    // Reopening District Map refreshes modal waypoint diamond to live coordinates
    liveAgent = savedAgent;
    liveAgent.x = staticStart[0] + 22.0;
    liveAgent.north = staticStart[1] - 4.5;
    map.open();
    assert.equal(map.getWaypoint()?.x, liveAgent.x);
    assert.equal(map.getWaypoint()?.north, liveAgent.north);
    assert.equal(
      modalWaypoint.getAttribute('transform'),
      `translate(${liveAgent.x.toFixed(2)} ${(-liveAgent.north).toFixed(2)})`,
    );
    map.close();

    // Resident walking within 5.5m on a DIFFERENT floor (> 3.2m) does not clear waypoint
    liveAgent.x = self.x - 2.0;
    liveAgent.north = self.north;
    liveAgent.floor = self.floor + 4.5;
    map.syncTrackedNpcWaypoint();
    assert.ok(map.getWaypoint(), 'different floor must not trigger arrival');
    assert.equal(reachedEvents.length, 0);

    // Standing still while resident walks within 5.5m on the SAME floor clears waypoint and fires arrival
    liveAgent.floor = self.floor + 1.0;
    const changeCountBeforeArrival = waypointChanges.length;
    assert.equal(map.syncTrackedNpcWaypoint(), true);
    assert.equal(map.getWaypoint(), null);
    assert.equal(reachedEvents.length, 1);
    assert.equal(reachedEvents[0].id, patrollingNpc.id);
    assert.equal(waypointChanges.length, changeCountBeforeArrival + 1);
    assert.equal(waypointChanges.at(-1), null);
  } finally {
    setLocale('en');
    harness.cleanup();
  }
});

test('exploration frame waypoint sync performs 1 getNpcById and 0 getNpcs calls per frame for Residents', () => {
  const patrollingNpc = npcs.find((n) => Array.isArray(n.path) && n.path.length > 1) ?? npcs[0];
  const staticStart = patrollingNpc.path?.[0] ?? [patrollingNpc.x, patrollingNpc.north];
  const self = {
    id: 'self',
    name: 'Miguel',
    color: '#ffd166',
    x: staticStart[0] + 120,
    north: staticStart[1] + 120,
    floor: 0,
    angle: 0,
  };
  const liveAgent = {
    id: patrollingNpc.id,
    x: staticStart[0],
    north: staticStart[1],
    floor: patrollingNpc.floor ?? 0,
  };
  let getNpcsCalls = 0;
  let getNpcByIdCalls = 0;

  const harness = setupDistrictMapHarness({
    self,
    getNpcs: () => {
      getNpcsCalls += 1;
      return [liveAgent];
    },
    getNpcById: (id) => {
      getNpcByIdCalls += 1;
      return liveAgent.id === id ? liveAgent : null;
    },
  });
  const { map } = harness;

  try {
    map.setWaypoint({
      kind: 'npc',
      id: patrollingNpc.id,
      title: localizeNpc(patrollingNpc, 'en').name,
      x: liveAgent.x,
      north: liveAgent.north,
      floor: liveAgent.floor,
    });
    getNpcsCalls = 0;
    getNpcByIdCalls = 0;

    // Simulate 10 exploration frames: flushVisitorMoves({ syncCharacterWaypoint: false }), world moves NPC, syncTrackedNpcWaypoint()
    for (let f = 0; f < 10; f += 1) {
      map.flushVisitorMoves({ syncCharacterWaypoint: false });
      liveAgent.x += 0.4;
      map.syncTrackedNpcWaypoint();
    }

    assert.equal(getNpcsCalls, 0, 'exploration frames must make 0 getNpcs() scans');
    assert.equal(
      getNpcByIdCalls,
      10,
      'exploration frames must make exactly 1 getNpcById() call per frame',
    );
  } finally {
    harness.cleanup();
  }
});

test('tracked Alebrije waypoint uses getAlebrijeById with 0 getAlebrijes calls, skips sub-threshold projection, projects cumulative slow movement, and updates orbitFloor over void', () => {
  const targetAl = alebrijes[0];
  const staticPoint = resolveAlebrijeGroundPoint(targetAl);
  const spotA = spots[0];
  const self = {
    id: 'self',
    name: 'Miguel',
    color: '#ffd166',
    x: spotA.x + 150,
    north: spotA.north + 150,
    floor: 0,
    angle: 0,
  };
  const liveAl = {
    id: targetAl.id,
    x: spotA.x,
    north: spotA.north,
    floor: 32.0,
  };

  let getAlebrijesCalls = 0;
  let getAlebrijeByIdCalls = 0;
  let projectCalls = 0;

  const harness = setupDistrictMapHarness({
    self,
    getAlebrijes: () => {
      getAlebrijesCalls += 1;
      return [liveAl];
    },
    getAlebrijeById: (id) => {
      getAlebrijeByIdCalls += 1;
      return liveAl.id === id ? liveAl : null;
    },
    projectAlebrijeGround: (rx, rn, orbitFloor, fallback) => {
      projectCalls += 1;
      return projectAlebrijeGroundPoint(rx, rn, orbitFloor, fallback);
    },
  });
  const { map } = harness;

  try {
    map.setWaypoint({
      kind: 'alebrije',
      id: targetAl.id,
      title: localizeAlebrije(targetAl, 'en').name,
      x: staticPoint.x,
      north: staticPoint.north,
      floor: staticPoint.floor,
      orbitFloor: targetAl.cy,
    });

    // First exploration sync projects once via getAlebrijeById (0 getAlebrijes calls)
    map.flushVisitorMoves({ syncCharacterWaypoint: false });
    map.syncTrackedNpcWaypoint();
    assert.equal(
      getAlebrijesCalls,
      0,
      'must make 0 getAlebrijes() calls when getAlebrijeById is provided',
    );
    assert.equal(getAlebrijeByIdCalls, 1);
    assert.equal(projectCalls, 1);

    // Sub-threshold slow movements (< 0.25 m cumulative) skip projectAlebrijeGroundPoint
    liveAl.x += 0.1;
    map.flushVisitorMoves({ syncCharacterWaypoint: false });
    map.syncTrackedNpcWaypoint();
    assert.equal(projectCalls, 1, '0.1 m delta must skip ground projection');

    liveAl.x += 0.1;
    map.flushVisitorMoves({ syncCharacterWaypoint: false });
    map.syncTrackedNpcWaypoint();
    assert.equal(projectCalls, 1, '0.2 m cumulative delta must still skip ground projection');

    // Crossing 0.25 m cumulative delta from last projected raw coordinates triggers projection
    liveAl.x += 0.1;
    map.flushVisitorMoves({ syncCharacterWaypoint: false });
    map.syncTrackedNpcWaypoint();
    assert.equal(projectCalls, 2, '0.3 m cumulative delta must trigger ground projection');
    assert.equal(getAlebrijesCalls, 0);

    // Moving over unstandable void falls back to static standable coordinates while updating orbitFloor
    liveAl.x = 9999;
    liveAl.north = 9999;
    liveAl.floor = 41.5;
    map.flushVisitorMoves({ syncCharacterWaypoint: false });
    map.syncTrackedNpcWaypoint();
    assert.equal(projectCalls, 3);
    assert.equal(map.getWaypoint().x, staticPoint.x);
    assert.equal(map.getWaypoint().north, staticPoint.north);
    assert.equal(map.getWaypoint().floor, staticPoint.floor);
    assert.equal(map.getWaypoint().orbitFloor, 41.5);

    // Subsequent altitude-only change over void still updates orbitFloor once >= 0.25 m
    liveAl.floor = 44.0;
    map.flushVisitorMoves({ syncCharacterWaypoint: false });
    map.syncTrackedNpcWaypoint();
    assert.equal(projectCalls, 4);
    assert.equal(map.getWaypoint().x, staticPoint.x);
    assert.equal(map.getWaypoint().north, staticPoint.north);
    assert.equal(map.getWaypoint().floor, staticPoint.floor);
    assert.equal(map.getWaypoint().orbitFloor, 44.0);
    assert.equal(getAlebrijesCalls, 0);
  } finally {
    harness.cleanup();
  }
});

test('Residents journal displays performer badges, localized sound roles, locked hints, and lazy-loads met resident quotes with stale-response guard', async () => {
  const musicalNpc = npcs.find((n) => isMusicalPerformer(n));
  const nonMusicalNpc = npcs.find((n) => !isMusicalPerformer(n));
  const secondMetNpc = npcs.find((n) => n.id !== musicalNpc.id && n.id !== nonMusicalNpc.id);
  assert.ok(musicalNpc && nonMusicalNpc && secondMetNpc);

  const metNpcs = new Set([secondMetNpc.id]);
  const pendingLoads = [];
  const loadCalls = [];
  const loadNpcDialogueStub = (locale) => {
    loadCalls.push(locale);
    let resolveLoad;
    const promise = new Promise((resolve) => {
      resolveLoad = resolve;
    });
    pendingLoads.push({ locale, resolve: resolveLoad });
    return promise;
  };

  registerNpcDialogue('en', null);
  registerNpcDialogue('ko', null);

  const harness = setupDistrictMapHarness({
    metNpcs,
    loadNpcDialogue: loadNpcDialogueStub,
  });
  const { map, byId } = harness;

  const findNpcRowButton = (npc) => {
    const targetName = localizeNpc(npc).name;
    const buttons = byId.get('journal-list').querySelectorAll('.journal-item-btn');
    return buttons.find((btn) =>
      btn.querySelector('.journal-item-title')?.textContent.includes(targetName),
    );
  };

  const getTextDeep = (el) => {
    if (!el) return '';
    let out = el.textContent || '';
    for (const child of el.children ?? []) {
      out += getTextDeep(child);
    }
    return out;
  };

  try {
    map.open({ tab: 'journal' });
    byId.get('journal-view-npcs').dispatchEvent({ type: 'click' });

    const allNpcBtns = byId.get('journal-list').querySelectorAll('.journal-item-btn');
    const expectedMusicalCount = npcs.filter((n) => isMusicalPerformer(n)).length;
    const renderedBadges = allNpcBtns.filter((btn) =>
      btn.querySelector('.journal-performer-badge'),
    );
    assert.equal(renderedBadges.length, expectedMusicalCount);

    const musicalBtn = findNpcRowButton(musicalNpc);
    const nonMusicalBtn = findNpcRowButton(nonMusicalNpc);
    const secondMetBtn = findNpcRowButton(secondMetNpc);
    assert.ok(musicalBtn && nonMusicalBtn && secondMetBtn);

    assert.equal(musicalBtn.querySelector('.journal-performer-badge')?.textContent, '♪');
    assert.ok(
      musicalBtn
        .querySelector('.sr-only')
        ?.textContent.includes(t('map.residentPerformerBadgeAria')),
    );
    assert.equal(nonMusicalBtn.querySelector('.journal-performer-badge'), null);

    // 1. Selecting an unmet performer shows role, sound label, performer badge, and locked hint with 0 dialogue fetches
    musicalBtn.dispatchEvent({ type: 'click' });
    assert.equal(loadCalls.length, 0, 'unmet resident must not trigger loadNpcDialogue');
    const detailMeta = byId.get('map-detail-meta');
    const detailExtra = byId.get('map-detail-extra');
    const musicalMetaText = getTextDeep(detailMeta);
    const musicalSoundKey = `map.residentSound.${resolveNpcSoundCategory(musicalNpc)}`;
    assert.ok(musicalMetaText.includes(localizeNpc(musicalNpc, 'en').role));
    assert.ok(musicalMetaText.includes(t(musicalSoundKey)));
    assert.ok(musicalMetaText.includes('♪'));
    assert.ok(musicalMetaText.includes(t('map.residentPerformerBadgeAria')));
    assert.ok(detailExtra.textContent.includes(t('map.residentLockedHint')));

    // 2. Selecting a met resident lazily requests EN dialogue; switching away before it resolves guards against stale overwrite
    secondMetBtn.dispatchEvent({ type: 'click' });
    assert.deepEqual(loadCalls, ['en']);
    assert.equal(
      detailExtra.textContent.includes(NPC_DIALOGUE_EN[secondMetNpc.id].lines[0]),
      false,
      'quote must not appear before dialogue chunk resolves',
    );

    // Switch to unmet non-performer before EN dialogue resolves
    nonMusicalBtn.dispatchEvent({ type: 'click' });
    assert.equal(getTextDeep(detailMeta).includes('♪'), false);
    assert.ok(detailExtra.textContent.includes(t('map.residentLockedHint')));

    // Resolve stale EN dialogue request -> must NOT overwrite nonMusicalNpc's locked detail card
    registerNpcDialogue('en', NPC_DIALOGUE_EN);
    pendingLoads[0].resolve(NPC_DIALOGUE_EN);
    await Promise.resolve();
    await Promise.resolve();
    assert.equal(byId.get('map-detail-title').textContent, localizeNpc(nonMusicalNpc, 'en').name);
    assert.ok(detailExtra.textContent.includes(t('map.residentLockedHint')));

    // 3. Meeting the currently selected unmet resident immediately updates detail card via syncProgress()
    metNpcs.add(nonMusicalNpc.id);
    map.syncProgress();
    assert.ok(
      detailExtra.textContent.includes(NPC_DIALOGUE_EN[nonMusicalNpc.id].lines[0]),
      'syncProgress must immediately show unlocked EN quote when dialogue is loaded',
    );

    // 4. Switching locale to KO while viewing a met resident lazily requests KO dialogue without showing stale EN text
    setLocale('ko');
    map.refreshLocale();
    assert.deepEqual(loadCalls, ['en', 'ko']);
    const koMetaText = getTextDeep(detailMeta);
    const nonMusicalSoundKey = `map.residentSound.${resolveNpcSoundCategory(nonMusicalNpc)}`;
    assert.ok(koMetaText.includes(localizeNpc(nonMusicalNpc, 'ko').role));
    assert.ok(koMetaText.includes(t(nonMusicalSoundKey)));
    assert.equal(
      detailExtra.textContent.includes(NPC_DIALOGUE_EN[nonMusicalNpc.id].lines[0]),
      false,
      'must not display stale EN quote while KO dialogue chunk is loading',
    );

    registerNpcDialogue('ko', NPC_DIALOGUE_KO);
    pendingLoads[1].resolve(NPC_DIALOGUE_KO);
    await Promise.resolve();
    await Promise.resolve();
    assert.ok(
      detailExtra.textContent.includes(NPC_DIALOGUE_KO[nonMusicalNpc.id].lines[0]),
      'detail card must update in place with KO primary quote once chunk resolves',
    );
  } finally {
    setLocale('en');
    registerNpcDialogue('en', NPC_DIALOGUE_EN);
    registerNpcDialogue('ko', NPC_DIALOGUE_KO);
    harness.cleanup();
  }
});

test('live Alebrije orbit drift moves pins and waypoints while preserving staticDistrict across journal, detail card, ARIA, and search', () => {
  const targetAl = alebrijes.find((a) => a.id === 'alebrije-plaza-jaguar');
  assert.ok(targetAl, 'expected alebrije-plaza-jaguar in shared/district.json');
  const homeDistrict = targetAl.district;
  assert.ok(homeDistrict, 'expected declared home district on alebrije-plaza-jaguar');

  const staticPoint = resolveAlebrijeGroundPoint(targetAl);
  let driftedOrbit = null;
  for (let i = 0; i < 72; i++) {
    const angle = (i / 72) * Math.PI * 2;
    const x = targetAl.cx + Math.cos(angle) * targetAl.rx;
    const north = -(targetAl.cz + Math.sin(angle) * targetAl.rz);
    const floor = targetAl.cy + 1.5;
    const projected = projectAlebrijeGroundPoint(x, north, floor, staticPoint);
    const projectedDistrict = districtOf(projected.x, projected.north, projected.floor);
    if (
      projectedDistrict !== homeDistrict &&
      Math.hypot(projected.x - staticPoint.x, projected.north - staticPoint.north) > 2
    ) {
      driftedOrbit = { x, north, floor, projected, projectedDistrict };
      break;
    }
  }
  assert.ok(driftedOrbit, 'expected at least one drifted orbit sample for alebrije-plaza-jaguar');

  let liveAlebrijes = [
    {
      id: targetAl.id,
      x: staticPoint.x,
      north: staticPoint.north,
      floor: targetAl.cy,
    },
  ];

  const harness = setupDistrictMapHarness({
    getAlebrijes: () => liveAlebrijes,
  });
  const { map, byId } = harness;

  try {
    map.open();

    // Activate Alebrijes map filter and Alebrijes journal view
    const filterBar = byId.get('map-filter-bar');
    const alebrijesChip = filterBar
      .querySelectorAll('.map-filter-chip')
      .find((c) => c.dataset.filter === 'alebrijes');
    filterBar.dispatchEvent({ type: 'click', target: alebrijesChip });
    byId.get('journal-view-alebrijes').dispatchEvent({ type: 'click' });

    const districtSelect = byId.get('journal-district-filter');
    const expectedDistrictOptions = Array.from(
      new Set(alebrijes.map((a) => resolveResidentParentDistrict(a.district))),
    ).sort((a, b) =>
      localizeRegion(a, 'en').location.localeCompare(localizeRegion(b, 'en').location),
    );
    districtSelect.value = homeDistrict;
    districtSelect.dispatchEvent({ type: 'change' });

    const alebrijesLayer = byId.get('modal-map-alebrijes');
    const pin = alebrijesLayer.children.find((el) => el.dataset.pinId === targetAl.id);
    assert.ok(pin, 'expected live alebrije pin');
    pin.dispatchEvent({ type: 'click' });
    byId.get('map-detail-waypoint').dispatchEvent({ type: 'click' });

    const homeEn = localizeRegion(homeDistrict, 'en').location;
    const homeKo = localizeRegion(homeDistrict, 'ko').location;
    const driftedEn = localizeRegion(driftedOrbit.projectedDistrict, 'en').location;
    const targetEnName = localizeAlebrije(targetAl, 'en').name;

    // Move live alebrije onto the drifted orbit point over a neighboring district
    liveAlebrijes = [
      {
        id: targetAl.id,
        x: driftedOrbit.x,
        north: driftedOrbit.north,
        floor: driftedOrbit.floor,
      },
    ];
    map.flushVisitorMoves(1000);

    // 1. Live SVG pin and active waypoint track the projected drifted coordinates
    assert.equal(
      pin.getAttribute('transform'),
      `translate(${driftedOrbit.projected.x.toFixed(2)} ${(-driftedOrbit.projected.north).toFixed(2)})`,
      'SVG pin must move to live projected coordinates',
    );
    const wp = map.getWaypoint();
    assert.equal(wp?.kind, 'alebrije');
    assert.equal(wp?.x, driftedOrbit.projected.x);
    assert.equal(wp?.north, driftedOrbit.projected.north);
    assert.equal(wp?.floor, driftedOrbit.projected.floor);
    assert.equal(wp?.orbitFloor, driftedOrbit.floor);

    // 2. Pin ARIA label keeps the declared home district
    const pinAria = pin.getAttribute('aria-label') ?? '';
    assert.ok(
      pinAria.includes(homeEn),
      `expected pin ARIA label to include "${homeEn}", got "${pinAria}"`,
    );
    assert.equal(
      pinAria.includes(driftedEn),
      false,
      `expected pin ARIA label not to drift to "${driftedEn}", got "${pinAria}"`,
    );

    // 3. Open detail card keeps the declared home district
    const detailMeta = byId.get('map-detail-meta');
    const detailMetaText = detailMeta.children.map((c) => c.textContent).join(' ');
    assert.ok(
      detailMetaText.includes(homeEn),
      `expected detail card to include "${homeEn}", got "${detailMetaText}"`,
    );
    assert.equal(
      detailMetaText.includes(driftedEn),
      false,
      `expected detail card not to drift to "${driftedEn}", got "${detailMetaText}"`,
    );

    // 4. Re-populating district options and rendering journal sidebar keeps homeDistrict and filter selection
    byId.get('journal-view-landmarks').dispatchEvent({ type: 'click' });
    byId.get('journal-view-alebrijes').dispatchEvent({ type: 'click' });
    const optionValues = districtSelect.children
      .map((opt) => opt.value)
      .filter((val) => val !== 'all');
    assert.deepEqual(optionValues, expectedDistrictOptions);

    districtSelect.value = homeDistrict;
    districtSelect.dispatchEvent({ type: 'change' });
    assert.equal(districtSelect.value, homeDistrict);
    const journalList = byId.get('journal-list');
    const hasTargetRow = () =>
      journalList
        .querySelectorAll('.journal-item-btn')
        .some((btn) =>
          btn.querySelector('.journal-item-title')?.textContent.includes(targetEnName),
        );
    assert.equal(
      hasTargetRow(),
      true,
      'alebrije must remain visible under its declared home district filter',
    );
    const groupHeadings = journalList
      .querySelectorAll('.sidebar-group-title')
      .map((el) => el.textContent);
    assert.deepEqual(groupHeadings, [homeEn]);

    // 5. Journal search still finds the alebrije by its EN and KO home district after drift
    const searchInput = byId.get('map-search');
    searchInput.value = homeEn;
    searchInput.dispatchEvent({ type: 'input' });
    assert.equal(
      hasTargetRow(),
      true,
      'journal search must match declared EN home district after live drift',
    );
    searchInput.value = homeKo;
    searchInput.dispatchEvent({ type: 'input' });
    assert.equal(
      hasTargetRow(),
      true,
      'journal search must match declared KO home district after live drift',
    );

    // 6. matchesAlebrijeSearch matches staticDistrict in EN and KO even when district differs,
    // and continues working when staticDistrict equals district or is omitted
    const mismatched = {
      ...targetAl,
      district: driftedOrbit.projectedDistrict,
      staticDistrict: homeDistrict,
    };
    assert.equal(matchesAlebrijeSearch(mismatched, homeEn), true);
    assert.equal(matchesAlebrijeSearch(mismatched, homeKo), true);
    assert.equal(matchesAlebrijeSearch(mismatched, driftedEn), true);
    assert.equal(
      matchesAlebrijeSearch({ ...targetAl, staticDistrict: homeDistrict }, homeEn),
      true,
    );
    assert.equal(matchesAlebrijeSearch({ ...targetAl, staticDistrict: undefined }, homeEn), true);
  } finally {
    harness.cleanup();
  }
});

test('District Map docks #map-detail-card below #district-map-stage on <= 900px without zoom-control offsets', async () => {
  const { readFileSync } = await import('node:fs');
  const { DISTRICT_MAP_MODAL_HTML } = await import('../src/district-map-modal.js');
  const cssSrc = readFileSync(new URL('../src/district-map-modal.css', import.meta.url), 'utf8');

  const wrapStart = DISTRICT_MAP_MODAL_HTML.indexOf('<div class="map-stage-wrap">');
  const stageStart = DISTRICT_MAP_MODAL_HTML.indexOf('id="district-map-stage"');
  const pickerStart = DISTRICT_MAP_MODAL_HTML.indexOf('id="map-pin-picker"');
  const cardStart = DISTRICT_MAP_MODAL_HTML.indexOf('id="map-detail-card"');
  const legendStart = DISTRICT_MAP_MODAL_HTML.indexOf('<div class="map-legend"');
  assert.ok(wrapStart !== -1, 'expected .map-stage-wrap wrapper in District Map markup');
  assert.ok(
    wrapStart < stageStart &&
      stageStart < pickerStart &&
      pickerStart < cardStart &&
      cardStart < legendStart,
    'expected .map-stage-wrap -> #district-map-stage -> #map-pin-picker -> #map-detail-card -> .map-legend order',
  );

  // Confirm #map-detail-card is a sibling after #district-map-stage (not inside it)
  const stageToCard = DISTRICT_MAP_MODAL_HTML.slice(pickerStart, cardStart);
  assert.match(
    stageToCard,
    /<\/div>\s*<\/div>\s*<div\s*$/,
    'expected #district-map-stage to close before #map-detail-card begins',
  );

  // Confirm mobile media query docks .map-detail-card and removes --detail-card-height offsets
  const mobileBlockMatch = cssSrc.match(/@media\s*\(max-width:\s*900px\)\s*\{([\s\S]*?)\n\}/);
  assert.ok(mobileBlockMatch, 'expected @media (max-width: 900px) block in district-map-modal.css');
  const mobileCss = mobileBlockMatch[1];
  assert.match(
    mobileCss,
    /\.map-detail-card\s*\{[^}]*position:\s*static;/,
    'mobile .map-detail-card must use position: static to dock below #district-map-stage',
  );
  assert.match(
    mobileCss,
    /\.map-zoom-controls\s*\{[^}]*bottom:\s*12px;[^}]*right:\s*12px;/,
    'mobile .map-zoom-controls must anchor at bottom: 12px; right: 12px',
  );
  assert.doesNotMatch(
    cssSrc,
    /--detail-card-height/,
    'district-map-modal.css must not offset zoom controls or pin picker by --detail-card-height',
  );
});

test('District Map modal Escape dismisses open #map-detail-card before allowing modal close and preserves focus rules', () => {
  const harness = setupDistrictMapHarness();
  try {
    const { map, byId } = harness;
    const modal = byId.get('district-map-modal');
    const stage = byId.get('district-map-stage');
    const detailCard = byId.get('map-detail-card');
    const detailClose = byId.get('map-detail-close');
    const detailWaypoint = byId.get('map-detail-waypoint');
    const tabJournal = byId.get('map-tab-journal');
    const journalList = byId.get('journal-list');

    // Wire parent relationships so contains() reflects real DOM hierarchy
    modal.append(stage, detailCard, tabJournal, journalList);
    detailCard.append(detailClose, detailWaypoint);

    map.open();
    assert.equal(modal.hidden, false);

    // Select a landmark via journal item button so detailReturnFocusTo is captured
    const journalBtn = journalList.querySelectorAll('.journal-item-btn')[0];
    assert.ok(journalBtn, 'expected at least one journal item button');
    journalBtn.focus = () => {
      document.activeElement = journalBtn;
    };
    stage.focus = () => {
      document.activeElement = stage;
    };
    document.activeElement = journalBtn;
    journalBtn.dispatchEvent({ type: 'click', target: journalBtn });
    assert.equal(detailCard.hidden, false, 'clicking journal item must open #map-detail-card');

    // 1. Escape while focus is inside #map-detail-card dismisses card, stops propagation, keeps modal open, and restores focus
    document.activeElement = detailWaypoint;
    let prevented = false;
    let stopped = false;
    modal.dispatchEvent({
      type: 'keydown',
      key: 'Escape',
      preventDefault() {
        prevented = true;
      },
      stopPropagation() {
        stopped = true;
      },
    });
    assert.equal(prevented, true, 'Escape must call preventDefault when dismissing detail card');
    assert.equal(stopped, true, 'Escape must call stopPropagation when dismissing detail card');
    assert.equal(detailCard.hidden, true, 'Escape must hide #map-detail-card');
    assert.equal(modal.hidden, false, 'Escape dismissing detail card must keep modal open');
    assert.equal(
      document.activeElement,
      journalBtn,
      'Escape from inside #map-detail-card must restore focus to triggering control',
    );

    // 2. Escape when detail card is closed does NOT intercept, allowing overlayManager.handleEscape() to close modal
    prevented = false;
    stopped = false;
    modal.dispatchEvent({
      type: 'keydown',
      key: 'Escape',
      preventDefault() {
        prevented = true;
      },
      stopPropagation() {
        stopped = true;
      },
    });
    assert.equal(prevented, false, 'Escape must not preventDefault when no sub-panel is open');
    assert.equal(stopped, false, 'Escape must not stopPropagation when no sub-panel is open');

    // 3. Escape while focus is on another element inside #district-map-modal dismisses card without moving focus
    document.activeElement = journalBtn;
    journalBtn.dispatchEvent({ type: 'click', target: journalBtn });
    assert.equal(detailCard.hidden, false);
    document.activeElement = stage;
    prevented = false;
    stopped = false;
    modal.dispatchEvent({
      type: 'keydown',
      key: 'Escape',
      preventDefault() {
        prevented = true;
      },
      stopPropagation() {
        stopped = true;
      },
    });
    assert.equal(prevented, true);
    assert.equal(stopped, true);
    assert.equal(detailCard.hidden, true, 'Escape from stage must still hide #map-detail-card');
    assert.equal(modal.hidden, false, 'Escape from stage must keep modal open');
    assert.equal(
      document.activeElement,
      stage,
      'Escape from another modal element must keep focus unchanged',
    );
  } finally {
    harness.cleanup();
  }
});

test('buildElevationMapGeometry buckets all walks and quads into non-overwriting elevation tiers', () => {
  assert.equal(classifyElevationTier(-3.6), 'street');
  assert.equal(classifyElevationTier(0), 'street');
  assert.equal(classifyElevationTier(2.7), 'street');
  assert.equal(classifyElevationTier(2.71), 'mid');
  assert.equal(classifyElevationTier(10.0), 'mid');
  assert.equal(classifyElevationTier(10.01), 'upper');
  assert.equal(classifyElevationTier(20.0), 'upper');
  assert.equal(classifyElevationTier(20.01), 'summit');
  assert.equal(classifyElevationTier(25.16), 'summit');
  assert.equal(classifyElevationTier(35.0), 'summit');
  assert.equal(classifyElevationTier(35.01), 'battlement');
  assert.equal(classifyElevationTier(50.0), 'battlement');
  assert.equal(classifyElevationTier(50.01), 'spire');
  assert.equal(classifyElevationTier(64.0), 'spire');
  assert.equal(matchesElevationTier(18, 'all'), true);
  assert.equal(matchesElevationTier(18, 'upper'), true);
  assert.equal(matchesElevationTier(18, 'summit'), false);
  assert.equal(matchesElevationTier(42, 'battlement'), true);
  assert.equal(matchesElevationTier(42, 'spire'), false);
  assert.equal(matchesElevationTier(58, 'spire'), true);

  const elevGeom = buildElevationMapGeometry();
  const baseGeom = buildMapGeometry();
  assert.deepEqual(elevGeom.bounds, baseGeom.bounds);
  assert.equal(elevGeom.trolleyPath, baseGeom.trolleyPath);
  assert.deepEqual(elevGeom.cablePaths, baseGeom.cablePaths);

  const occupiedDefaultTiers = new Set(['street', 'mid', 'upper', 'summit']);
  for (const tier of ELEVATION_TIERS) {
    if (occupiedDefaultTiers.has(tier.id)) {
      assert.ok(
        elevGeom.tiers[tier.id].length > 0,
        `expected non-empty SVG path for elevation tier "${tier.id}"`,
      );
      assert.ok(
        elevGeom.tierCounts[tier.id] > 0,
        `expected positive outline count for elevation tier "${tier.id}"`,
      );
    } else {
      assert.equal(typeof elevGeom.tiers[tier.id], 'string');
      assert.ok(elevGeom.tierCounts[tier.id] >= 0);
    }
  }

  // Verify stacked walk footprints are preserved on every tier they occupy instead of overwritten globally
  const walkTiersByOutline = new Map();
  for (const [, x0, x1, n0, n1, floor, end = floor] of walks) {
    const outline = `M${x0},${n0}H${x1}V${n1}H${x0}Z`;
    const tierId = classifyElevationTier(Math.max(floor, end));
    if (!walkTiersByOutline.has(outline)) walkTiersByOutline.set(outline, new Set());
    walkTiersByOutline.get(outline).add(tierId);
  }
  let multiTierOutlineCount = 0;
  for (const [outline, tierSet] of walkTiersByOutline) {
    if (tierSet.size < 2) continue;
    multiTierOutlineCount += 1;
    for (const tierId of tierSet) {
      assert.ok(
        elevGeom.tiers[tierId].includes(outline),
        `stacked walk outline ${outline} must be preserved on tier "${tierId}"`,
      );
    }
  }
  assert.ok(
    multiTierOutlineCount >= 100,
    `expected >= 100 stacked multi-tier walk outlines in shared/district.json, got ${multiTierOutlineCount}`,
  );
  assert.ok(walks.length > 0 && quads.length > 0);
});

test('District Map elevation switcher highlights active tier paths, filters all pin categories, and separates stacked landmark pairs', () => {
  const streetVisitor = {
    id: 'v-street',
    name: 'Luna',
    color: '#45e3ce',
    x: 10,
    north: 10,
    floor: 0,
  };
  const summitVisitor = {
    id: 'v-summit',
    name: 'Mateo',
    color: '#ffc174',
    x: -30,
    north: 200,
    floor: 23.4,
  };
  const harness = setupDistrictMapHarness({
    others: new Map([
      [streetVisitor.id, streetVisitor],
      [summitVisitor.id, summitVisitor],
    ]),
  });
  try {
    const { map, byId } = harness;
    map.open();

    const regions = byId.get('modal-map-regions');
    const tierPaths = regions.children.filter((c) => c.getAttribute('data-elevation-tier'));
    assert.deepEqual(
      tierPaths.map((p) => p.getAttribute('data-elevation-tier')),
      ['street', 'mid', 'upper', 'summit', 'battlement'],
      'modal map regions must render all occupied elevation tiers in ascending order',
    );
    const elevationBar = byId.get('map-elevation-bar');
    const battlementChip = elevationBar
      .querySelectorAll('[data-elevation-tier]')
      .find((b) => b.dataset.elevationTier === 'battlement');
    const spireChip = elevationBar
      .querySelectorAll('[data-elevation-tier]')
      .find((b) => b.dataset.elevationTier === 'spire');
    assert.equal(battlementChip?.hidden, false, 'occupied battlement tier chip must be visible');
    assert.equal(spireChip?.hidden, true, 'empty spire tier chip must stay hidden');

    const landmarksLayer = byId.get('modal-map-landmarks');
    const transitLayer = byId.get('modal-map-transit');
    const findSpotPin = (id) =>
      landmarksLayer.children.find((el) => el.getAttribute('data-pin-id') === id);

    // Verify exact 0.0m-XY stacked pairs exist and collide when viewing All levels
    const w5Parlor = findSpotPin('casa-w5-parlor'); // 18m (upper)
    const w6Hearth = findSpotPin('casa-w6-hearth'); // 23.4m (summit)
    const e5Study = findSpotPin('casa-e5-study'); // 18m (upper)
    const e6Hearth = findSpotPin('casa-e6-hearth'); // 23.4m (summit)
    const overlook = findSpotPin('spot-east-hills-central-overlook'); // 12.6m (upper)
    const lanternStep = findSpotPin('spot-east-hills-lantern-step'); // 1.8m (street)
    assert.ok(w5Parlor && w6Hearth && e5Study && e6Hearth && overlook && lanternStep);
    assert.equal(w5Parlor.classList.contains('is-dimmed'), false);
    assert.equal(w6Hearth.classList.contains('is-dimmed'), false);

    // Zoom in so only nearby/stacked pins collide in All levels
    const zoomInBtn = byId.get('map-zoom-in');
    for (let i = 0; i < 5; i += 1) {
      zoomInBtn.dispatchEvent({ type: 'click', target: zoomInBtn });
    }
    const allLevelsOverlapMatch = w5Parlor
      .getAttribute('aria-label')
      .match(/\+(\d+) overlapping place/);
    assert.ok(
      allLevelsOverlapMatch,
      'casa-w5-parlor must report overlapping stacked places in All levels view',
    );
    const allLevelsOverlapCount = Number(allLevelsOverlapMatch[1]);
    assert.match(
      w6Hearth.getAttribute('aria-label'),
      /\+\d+ overlapping place/,
      'casa-w6-hearth must report overlapping stacked places in All levels view',
    );

    // Switch to Upper Terraces (10-20m) via elevation bar click
    const upperBtn = elevationBar.children.find((c) => c.dataset.elevationTier === 'upper');
    elevationBar.dispatchEvent({ type: 'click', target: upperBtn });

    assert.equal(map.getElevationTier(), 'upper');
    assert.equal(upperBtn.getAttribute('aria-pressed'), 'true');
    assert.equal(
      regions.children
        .find((c) => c.getAttribute('data-elevation-tier') === 'upper')
        .classList.contains('is-tier-active'),
      true,
    );
    assert.equal(
      regions.children
        .find((c) => c.getAttribute('data-elevation-tier') === 'street')
        .classList.contains('is-tier-dimmed'),
      true,
    );

    // Upper pins visible, Summit and Street pins dimmed
    assert.equal(w5Parlor.classList.contains('is-dimmed'), false);
    assert.equal(w6Hearth.classList.contains('is-dimmed'), true);
    assert.equal(e5Study.classList.contains('is-dimmed'), false);
    assert.equal(e6Hearth.classList.contains('is-dimmed'), true);
    assert.equal(overlook.classList.contains('is-dimmed'), false);
    assert.equal(lanternStep.classList.contains('is-dimmed'), true);

    // Cluster count drops on Upper Terraces when Summit/Street/Mid partners are filtered out
    const upperOverlapMatch = w5Parlor
      .getAttribute('aria-label')
      .match(/\+(\d+) overlapping place/);
    const upperOverlapCount = upperOverlapMatch ? Number(upperOverlapMatch[1]) : 0;
    assert.ok(
      upperOverlapCount < allLevelsOverlapCount,
      `expected casa-w5-parlor overlap count (${upperOverlapCount}) to drop below All levels (${allLevelsOverlapCount})`,
    );

    // Transit platforms filter by elevation
    const platforms = allTransitPlatforms();
    for (const p of platforms) {
      const pin = transitLayer.children.find((el) => el.getAttribute('data-pin-id') === p.id);
      assert.ok(pin);
      const expectedVisible = classifyElevationTier(p.floor) === 'upper';
      assert.equal(
        pin.classList.contains('is-dimmed'),
        !expectedVisible,
        `transit platform ${p.id} (floor ${p.floor}) visibility mismatch on upper tier`,
      );
    }

    // Switch to Summit (>20m): casa-w6-hearth overlap count drops below All levels; summit visitor visible, street visitor dimmed
    const summitBtn = elevationBar.children.find((c) => c.dataset.elevationTier === 'summit');
    elevationBar.dispatchEvent({ type: 'click', target: summitBtn });
    assert.equal(w6Hearth.classList.contains('is-dimmed'), false);
    assert.equal(w5Parlor.classList.contains('is-dimmed'), true);
    const summitOverlapMatch = w6Hearth
      .getAttribute('aria-label')
      .match(/\+(\d+) overlapping place/);
    const summitOverlapCount = summitOverlapMatch ? Number(summitOverlapMatch[1]) : 0;
    assert.ok(
      summitOverlapCount < allLevelsOverlapCount,
      `expected casa-w6-hearth overlap count (${summitOverlapCount}) to drop below All levels (${allLevelsOverlapCount})`,
    );
    const visitorsLayer = byId.get('modal-map-visitors');
    const streetVisitorPin = visitorsLayer.children.find(
      (el) => el.getAttribute('data-visitor-id') === streetVisitor.id,
    );
    const summitVisitorPin = visitorsLayer.children.find(
      (el) => el.getAttribute('data-visitor-id') === summitVisitor.id,
    );
    assert.equal(streetVisitorPin.classList.contains('is-dimmed'), true);
    assert.equal(summitVisitorPin.classList.contains('is-dimmed'), false);

    // Residents & Alebrijes also respect activeElevationTier
    const filterBar = byId.get('map-filter-bar');
    const npcsChip = filterBar.children.find((c) => c.dataset.filter === 'npcs');
    filterBar.dispatchEvent({ type: 'click', target: npcsChip });
    for (const pin of byId.get('modal-map-npcs').children) {
      const npc = npcs.find((n) => n.id === pin.getAttribute('data-pin-id'));
      assert.equal(
        classifyElevationTier(npc.floor),
        'summit',
        `rendered resident ${npc.id} must belong to summit tier`,
      );
    }

    const alebrijesChip = filterBar.children.find((c) => c.dataset.filter === 'alebrijes');
    filterBar.dispatchEvent({ type: 'click', target: alebrijesChip });
    const expectedSummitAlebrijes = alebrijes.filter(
      (al) => classifyElevationTier(al.cy) === 'summit',
    );
    const summitAlebrijePins = byId.get('modal-map-alebrijes').children;
    assert.equal(
      summitAlebrijePins.length,
      expectedSummitAlebrijes.length,
      `expected all ${expectedSummitAlebrijes.length} Summit-tier alebrijes to render on Summit tier`,
    );
    for (const pin of summitAlebrijePins) {
      const al = alebrijes.find((a) => a.id === pin.getAttribute('data-pin-id'));
      assert.ok(al, `unexpected alebrije pin ${pin.getAttribute('data-pin-id')}`);
      const ground = resolveAlebrijeGroundPoint(al);
      assert.ok(
        ground.orbitFloor > 20,
        `rendered alebrije ${al.id} must have sky orbitFloor above upper tier (got ${ground.orbitFloor})`,
      );
      assert.equal(pin.classList.contains('is-dimmed'), false);
    }

    const streetBtn = elevationBar.children.find((c) => c.dataset.elevationTier === 'street');
    elevationBar.dispatchEvent({ type: 'click', target: streetBtn });
    assert.equal(
      byId.get('modal-map-alebrijes').children.length,
      0,
      'unselected sky-tier alebrijes must stay unmounted on Street tier',
    );
  } finally {
    harness.cleanup();
  }
});

test('District Map My level toggle selects player floor tier, announces via polite live region, and supports cross-tier search reset in EN and KO', () => {
  const announcements = [];
  const harness = setupDistrictMapHarness({
    self: {
      id: 'self',
      name: 'Miguel',
      color: '#ffd166',
      x: -30,
      north: 200,
      floor: 23.4,
      angle: 0,
    },
    announcer: {
      announce(msg, opts) {
        announcements.push({ msg, opts });
      },
    },
  });
  try {
    const { map, byId } = harness;
    map.open();

    const elevationBar = byId.get('map-elevation-bar');
    const myLevelBtn = byId.get('map-elevation-my-level');
    const statusEl = byId.get('map-elevation-status');

    // Click "My level" while standing at 23.4m (Summit)
    elevationBar.dispatchEvent({ type: 'click', target: myLevelBtn });
    assert.equal(map.getElevationTier(), 'summit');
    assert.equal(myLevelBtn.getAttribute('aria-pressed'), 'true');
    const summitBtn = elevationBar.children.find((c) => c.dataset.elevationTier === 'summit');
    assert.equal(summitBtn.getAttribute('aria-pressed'), 'true');
    assert.ok(
      statusEl.textContent.includes('Summit'),
      `expected Summit announcement in #map-elevation-status, got "${statusEl.textContent}"`,
    );
    assert.equal(announcements.at(-1)?.msg, statusEl.textContent);

    // Search for a landmark on Upper Terraces (casa-w5-parlor) while Summit is active -> cross-tier hint appears
    const searchInput = byId.get('map-search');
    const hintBox = byId.get('map-elevation-search-hint');
    const hintText = byId.get('map-elevation-search-hint-text');
    const showAllBtn = byId.get('map-elevation-show-all');

    const parlorSpot = spots.find((s) => s.id === 'casa-w5-parlor');
    const parlorName = localizeSpot(parlorSpot).name;
    searchInput.value = parlorName;
    searchInput.dispatchEvent({ type: 'input', target: searchInput });

    assert.equal(
      hintBox.hidden,
      false,
      'cross-tier search hint must appear when search matches a pin on another elevation tier',
    );
    assert.ok(hintText.textContent.length > 0);

    // Switch locale to Korean and verify hint & announcements update cleanly without missing keys
    setLocale('ko');
    map.refreshLocale();
    assert.match(
      hintText.textContent,
      /[가-힣]/,
      `expected Korean cross-tier search hint, got "${hintText.textContent}"`,
    );

    // Clicking "Show all levels" resets elevation tier to all and hides the hint
    showAllBtn.dispatchEvent({ type: 'click', target: showAllBtn });
    assert.equal(map.getElevationTier(), 'all');
    assert.equal(hintBox.hidden, true);
    assert.match(
      statusEl.textContent,
      /[가-힣]/,
      `expected Korean announcement when resetting to all levels, got "${statusEl.textContent}"`,
    );

    // Clicking "My level" again in KO selects Summit and announces in Korean
    elevationBar.dispatchEvent({ type: 'click', target: myLevelBtn });
    assert.equal(map.getElevationTier(), 'summit');
    assert.match(statusEl.textContent, /정상층/);

    // Verify all elevation i18n keys exist in both EN and KO and KO contains Hangul
    const elevationKeys = [
      'map.elevationFilterAria',
      'map.tierAll',
      'map.tierStreet',
      'map.tierMid',
      'map.tierUpper',
      'map.tierSummit',
      'map.tierBattlement',
      'map.tierSpire',
      'map.tierMyLevel',
      'map.legendTierStreet',
      'map.legendTierMid',
      'map.legendTierUpper',
      'map.legendTierSummit',
      'map.legendTierBattlement',
      'map.legendTierSpire',
      'map.elevationAnnounceAll',
      'map.elevationAnnounceTier',
      'map.elevationAnnounceMyLevel',
      'map.elevationSearchHintSingular',
      'map.elevationSearchHintPlural',
      'map.elevationShowAll',
    ];
    for (const key of elevationKeys) {
      assert.ok(MESSAGES.en[key], `missing EN key ${key}`);
      assert.ok(MESSAGES.ko[key], `missing KO key ${key}`);
      assert.match(MESSAGES.ko[key], /[가-힣]/, `KO key ${key} must contain Hangul`);
      assert.ok(
        !key.startsWith('map.tier') || DISTRICT_MAP_MODAL_HTML.includes(`data-i18n="${key}"`),
        `expected ${key} bound in DISTRICT_MAP_MODAL_HTML`,
      );
    }
  } finally {
    setLocale('en');
    harness.cleanup();
  }
});

test('District Map elevation search hint restores focus inside modal when hiding and preserves external focus', () => {
  const harness = setupDistrictMapHarness();
  try {
    const { map, byId } = harness;
    map.open();

    const elevationBar = byId.get('map-elevation-bar');
    const allLevelsBtn = elevationBar.querySelector('[data-elevation-tier="all"]');
    const summitBtn = elevationBar.querySelector('[data-elevation-tier="summit"]');
    const mapStage = byId.get('district-map-stage');
    const searchInput = byId.get('map-search');
    const hintBox = byId.get('map-elevation-search-hint');
    const showAllBtn = byId.get('map-elevation-show-all');

    const parlorSpot = spots.find((s) => s.id === 'casa-w5-parlor');
    const parlorName = localizeSpot(parlorSpot).name;

    // 1. Trigger cross-tier search hint on Summit tier, focus #map-elevation-show-all, and activate it
    elevationBar.dispatchEvent({ type: 'click', target: summitBtn });
    searchInput.value = parlorName;
    searchInput.dispatchEvent({ type: 'input', target: searchInput });
    assert.equal(hintBox.hidden, false);

    showAllBtn.focus();
    assert.equal(document.activeElement, showAllBtn);

    showAllBtn.dispatchEvent({ type: 'click', target: showAllBtn });
    assert.equal(map.getElevationTier(), 'all');
    assert.equal(hintBox.hidden, true);
    assert.equal(allLevelsBtn.getAttribute('aria-pressed'), 'true');
    assert.equal(
      document.activeElement,
      allLevelsBtn,
      'activating #map-elevation-show-all must move focus to [data-elevation-tier="all"] instead of document.body',
    );
    assert.notEqual(document.activeElement, document.body);

    // 2. Clearing #map-search while focus is on #map-search hides the hint without stealing focus
    elevationBar.dispatchEvent({ type: 'click', target: summitBtn });
    assert.equal(hintBox.hidden, false);

    searchInput.focus();
    assert.equal(document.activeElement, searchInput);

    searchInput.value = '';
    searchInput.dispatchEvent({ type: 'input', target: searchInput });
    assert.equal(hintBox.hidden, true);
    assert.equal(
      document.activeElement,
      searchInput,
      'hiding the hint while #map-search has focus must not steal focus from #map-search',
    );

    // 3. When [data-elevation-tier="all"] is not focusable, fallback moves focus to mapStage
    searchInput.value = parlorName;
    searchInput.dispatchEvent({ type: 'input', target: searchInput });
    assert.equal(hintBox.hidden, false);

    allLevelsBtn.hidden = true;
    showAllBtn.focus();
    showAllBtn.dispatchEvent({ type: 'click', target: showAllBtn });
    assert.equal(hintBox.hidden, true);
    assert.equal(
      document.activeElement,
      mapStage,
      'when All levels chip is unavailable, focus must fall back to #district-map-stage',
    );
  } finally {
    harness.cleanup();
  }
});

test('District Map keeps selected off-tier resident and alebrije pins dimmed while unmounting unselected off-tier pins', () => {
  const harness = setupDistrictMapHarness();
  try {
    const { map, byId } = harness;
    map.open();

    const filterBar = byId.get('map-filter-bar');
    const elevationBar = byId.get('map-elevation-bar');
    const npcsLayer = byId.get('modal-map-npcs');
    const alebrijesLayer = byId.get('modal-map-alebrijes');
    const detailCard = byId.get('map-detail-card');
    const reticleLayer = byId.get('modal-map-selection');

    const streetBtn = elevationBar.children.find((c) => c.dataset.elevationTier === 'street');
    const summitBtn = elevationBar.children.find((c) => c.dataset.elevationTier === 'summit');
    const npcsChip = filterBar.children.find((c) => c.dataset.filter === 'npcs');
    const alebrijesChip = filterBar.children.find((c) => c.dataset.filter === 'alebrijes');

    // Select a Street-tier resident and switch to Summit tier
    filterBar.dispatchEvent({ type: 'click', target: npcsChip });
    elevationBar.dispatchEvent({ type: 'click', target: streetBtn });
    const streetNpc = npcs.find((n) => classifyElevationTier(n.floor) === 'street');
    assert.ok(streetNpc, 'expected at least one Street-tier resident');
    const streetNpcPin = npcsLayer.children.find(
      (el) => el.getAttribute('data-pin-id') === streetNpc.id,
    );
    assert.ok(streetNpcPin, 'selected resident pin must be mounted on Street tier');
    streetNpcPin.dispatchEvent({ type: 'click', target: streetNpcPin });
    assert.equal(detailCard.hidden, false);
    assert.ok(reticleLayer.children.length > 0, 'selection reticle must render for resident');

    // Switch to Summit tier: selected Street resident stays mounted & dimmed; unselected Street residents unmount
    elevationBar.dispatchEvent({ type: 'click', target: summitBtn });
    assert.equal(detailCard.hidden, false, 'detail card must stay open on tier switch');
    assert.ok(
      reticleLayer.children.length > 0,
      'selection reticle must stay anchored on tier switch',
    );
    const selectedPinOnSummit = npcsLayer.children.find(
      (el) => el.getAttribute('data-pin-id') === streetNpc.id,
    );
    assert.ok(selectedPinOnSummit, 'selected off-tier resident pin must remain mounted');
    assert.equal(selectedPinOnSummit.classList.contains('is-selected'), true);
    assert.equal(selectedPinOnSummit.classList.contains('is-dimmed'), true);
    assert.equal(selectedPinOnSummit.getAttribute('tabindex'), '-1');
    assert.equal(selectedPinOnSummit.getAttribute('aria-hidden'), 'true');
    for (const pin of npcsLayer.children) {
      const id = pin.getAttribute('data-pin-id');
      if (id === streetNpc.id) continue;
      const npc = npcs.find((n) => n.id === id);
      assert.equal(
        classifyElevationTier(npc.floor),
        'summit',
        `unselected off-tier resident ${id} must not stay mounted on Summit tier`,
      );
      assert.equal(pin.classList.contains('is-dimmed'), false);
    }

    // Switching back to Street restores active styling and interactivity
    elevationBar.dispatchEvent({ type: 'click', target: streetBtn });
    assert.equal(selectedPinOnSummit.classList.contains('is-dimmed'), false);
    assert.equal(selectedPinOnSummit.getAttribute('tabindex'), '0');
    assert.equal(selectedPinOnSummit.hasAttribute('aria-hidden'), false);

    // Now select a sky-tier alebrije on Summit and switch to Street tier
    const summitAlebrijes = alebrijes.filter((al) => classifyElevationTier(al.cy) === 'summit');
    filterBar.dispatchEvent({ type: 'click', target: alebrijesChip });
    elevationBar.dispatchEvent({ type: 'click', target: summitBtn });
    assert.equal(alebrijesLayer.children.length, summitAlebrijes.length);
    const firstAlebrijePin = alebrijesLayer.children[0];
    const selectedAlebrijeId = firstAlebrijePin.getAttribute('data-pin-id');
    firstAlebrijePin.dispatchEvent({ type: 'click', target: firstAlebrijePin });
    assert.equal(detailCard.hidden, false);
    assert.ok(reticleLayer.children.length > 0, 'selection reticle must render for alebrije');

    elevationBar.dispatchEvent({ type: 'click', target: streetBtn });
    assert.equal(detailCard.hidden, false, 'alebrije detail card must stay open on tier switch');
    assert.ok(
      reticleLayer.children.length > 0,
      'alebrije reticle must stay visible on tier switch',
    );
    assert.equal(
      alebrijesLayer.children.length,
      1,
      'only the selected off-tier alebrije pin should remain mounted on Street tier',
    );
    const dimmedAlebrijePin = alebrijesLayer.children[0];
    assert.equal(dimmedAlebrijePin.getAttribute('data-pin-id'), selectedAlebrijeId);
    assert.equal(dimmedAlebrijePin.classList.contains('is-selected'), true);
    assert.equal(dimmedAlebrijePin.classList.contains('is-dimmed'), true);
    assert.equal(dimmedAlebrijePin.getAttribute('tabindex'), '-1');
    assert.equal(dimmedAlebrijePin.getAttribute('aria-hidden'), 'true');
  } finally {
    harness.cleanup();
  }
});

test('District Map keeps all 12 alebrijes stably on Summit tier across full live orbits while preserving ground-projected routing', () => {
  let orbitPhase = 0;
  const liveAlebrijes = () =>
    alebrijes.map((al, i) => {
      const a = orbitPhase + i * 1.13;
      return {
        id: al.id,
        x: al.cx + Math.cos(a) * (al.rx ?? 24),
        north: -(al.cz + Math.sin(a) * (al.rz ?? 24)),
        floor: al.cy + Math.sin(a * 2.0 + i * 1.13) * 3.8,
      };
    });

  let recordedWaypoint = null;
  const harness = setupDistrictMapHarness({
    getAlebrijes: liveAlebrijes,
    onWaypointChange(wp) {
      recordedWaypoint = wp;
    },
  });
  try {
    const { map, byId } = harness;
    map.open();

    const filterBar = byId.get('map-filter-bar');
    const elevationBar = byId.get('map-elevation-bar');
    const alebrijesLayer = byId.get('modal-map-alebrijes');
    const alebrijesChip = filterBar.children.find((c) => c.dataset.filter === 'alebrijes');
    const summitBtn = elevationBar.children.find((c) => c.dataset.elevationTier === 'summit');
    const streetBtn = elevationBar.children.find((c) => c.dataset.elevationTier === 'street');

    const summitAlebrijes = alebrijes.filter((al) => classifyElevationTier(al.cy) === 'summit');
    filterBar.dispatchEvent({ type: 'click', target: alebrijesChip });
    elevationBar.dispatchEvent({ type: 'click', target: summitBtn });
    assert.equal(alebrijesLayer.children.length, summitAlebrijes.length);

    // Advance across full orbit (8 steps around 2*PI) and verify zero drops across Summit & Battlement tiers
    const battlementBtn = elevationBar.children.find(
      (c) => c.dataset.elevationTier === 'battlement',
    );
    for (let step = 1; step <= 8; step += 1) {
      orbitPhase = (step * Math.PI) / 4;
      map.flushVisitorMoves(step * 1000);
      elevationBar.dispatchEvent({ type: 'click', target: summitBtn });
      const summitCount = alebrijesLayer.children.length;
      for (const pin of alebrijesLayer.children) {
        assert.equal(pin.classList.contains('is-dimmed'), false);
      }
      elevationBar.dispatchEvent({ type: 'click', target: battlementBtn });
      const battlementCount = alebrijesLayer.children.length;
      for (const pin of alebrijesLayer.children) {
        assert.equal(pin.classList.contains('is-dimmed'), false);
      }
      assert.equal(
        summitCount + battlementCount,
        alebrijes.length,
        `all ${alebrijes.length} alebrijes must stay rendered across Summit+Battlement tiers at orbit step ${step}`,
      );
    }
    elevationBar.dispatchEvent({ type: 'click', target: summitBtn });

    // Select an alebrije and verify detail card shows sky altitude while waypoint uses ground-projected floor
    const targetPin = alebrijesLayer.children[0];
    targetPin.dispatchEvent({ type: 'click', target: targetPin });
    const detailMeta = byId.get('map-detail-meta');
    const detailMetaText = detailMeta.children.map((c) => c.textContent).join(' ');
    assert.match(detailMetaText, /Sky alt\./);
    const waypointBtn = byId.get('map-detail-waypoint');
    waypointBtn.dispatchEvent({ type: 'click', target: waypointBtn });
    assert.ok(recordedWaypoint, 'expected waypoint to be set for selected alebrije');
    assert.ok(
      recordedWaypoint.orbitFloor > 20,
      `expected sky orbitFloor > 20m, got ${recordedWaypoint.orbitFloor}`,
    );
    assert.ok(
      recordedWaypoint.floor < recordedWaypoint.orbitFloor,
      `expected ground-projected floor (${recordedWaypoint.floor}) below sky orbitFloor (${recordedWaypoint.orbitFloor})`,
    );

    // Searching for an alebrije on Street tier must report it in cross-tier search hint
    elevationBar.dispatchEvent({ type: 'click', target: streetBtn });
    const searchInput = byId.get('map-search');
    const hintBox = byId.get('map-elevation-search-hint');
    searchInput.value = localizeAlebrije(alebrijes[0]).name;
    searchInput.dispatchEvent({ type: 'input', target: searchInput });
    assert.equal(
      hintBox.hidden,
      false,
      'alebrije on Summit sky tier must count as an off-tier search match when viewing Street tier',
    );
  } finally {
    harness.cleanup();
  }
});

test('District Map clusters overlapping Street-tier resident pins, opens #map-pin-picker in EN and KO, and refreshes clusters on live movement', () => {
  const streetNpcs = npcs.filter((n) => classifyElevationTier(n.floor) === 'street');
  assert.ok(streetNpcs.length >= 2, 'expected at least two Street-tier residents');
  const [npcA, npcB] = streetNpcs;
  let liveNpcPositions = [
    { id: npcA.id, x: 10, north: 20, floor: 0.2 },
    { id: npcB.id, x: 11.5, north: 20.5, floor: 1.4 },
  ];
  const announcements = [];
  const harness = setupDistrictMapHarness({
    withPinPicker: true,
    getNpcs: () => liveNpcPositions,
    announcer: {
      announce(msg, opts) {
        announcements.push({ msg, opts });
      },
    },
  });
  try {
    const { map, byId } = harness;
    map.open();

    const filterBar = byId.get('map-filter-bar');
    const elevationBar = byId.get('map-elevation-bar');
    const npcsLayer = byId.get('modal-map-npcs');
    const clustersLayer = byId.get('modal-map-clusters');
    const pinPicker = byId.get('map-pin-picker');
    const pinPickerTitle = byId.get('map-pin-picker-title');
    const pinPickerList = byId.get('map-pin-picker-list');
    const detailCard = byId.get('map-detail-card');
    const detailTitle = byId.get('map-detail-title');

    const npcsChip = filterBar.children.find((c) => c.dataset.filter === 'npcs');
    const streetBtn = elevationBar.children.find((c) => c.dataset.elevationTier === 'street');
    filterBar.dispatchEvent({ type: 'click', target: npcsChip });
    elevationBar.dispatchEvent({ type: 'click', target: streetBtn });

    // Verify cluster badge renders in #modal-map-clusters and resident ARIA labels include overlap count
    assert.ok(
      clustersLayer.children.length > 0,
      'expected +N cluster badges for overlapping Street-tier residents',
    );
    const pinA = npcsLayer.children.find((el) => el.getAttribute('data-pin-id') === npcA.id);
    const pinB = npcsLayer.children.find((el) => el.getAttribute('data-pin-id') === npcB.id);
    assert.ok(pinA && pinB, 'overlapping Street-tier resident pins must be mounted');
    assert.match(
      pinA.getAttribute('aria-label'),
      /\+\d+ overlapping resident/,
      `expected EN resident overlap count in aria-label, got "${pinA.getAttribute('aria-label')}"`,
    );

    // Keyboard activation (Enter) opens #map-pin-picker sorted by elevation descending
    pinA.dispatchEvent({
      type: 'keydown',
      key: 'Enter',
      preventDefault() {},
      stopPropagation() {},
    });
    assert.equal(
      pinPicker.hidden,
      false,
      '#map-pin-picker must open on overlapping resident activation',
    );
    assert.equal(pinA.getAttribute('aria-expanded'), 'true');
    assert.match(pinPickerTitle.textContent, /residents here · By elevation/);
    assert.ok(pinPickerList.children.length >= 2);
    assert.equal(
      globalThis.document.activeElement,
      pinPickerList.children[0],
      'first resident picker option must receive keyboard focus',
    );
    assert.match(announcements.at(-1)?.msg ?? '', /overlapping residents/);

    // Verify sorting (higher elevation npcB at 1.4m before npcA at 0.2m) and metadata (name, role, status, elevation)
    const pickerIds = pinPickerList.children.map((btn) => btn.dataset.pinId);
    assert.ok(
      pickerIds.indexOf(npcB.id) < pickerIds.indexOf(npcA.id),
      `expected higher-elevation ${npcB.id} before ${npcA.id} in picker, got ${pickerIds.join(', ')}`,
    );
    const optionB = pinPickerList.children.find((btn) => btn.dataset.pinId === npcB.id);
    assert.equal(optionB.dataset.pinKind, 'npc');
    assert.equal(
      optionB.querySelector('.map-pin-picker-item-name')?.textContent,
      localizeNpc(npcB).name,
    );
    assert.equal(
      optionB.querySelector('.map-pin-picker-item-meta')?.textContent,
      `${localizeNpc(npcB).role} · Undiscovered`,
    );
    assert.equal(optionB.querySelector('.map-pin-picker-item-elev')?.textContent, 'Elev. +1.4m');

    // Switch locale to KO while picker is open and verify localized picker heading, metadata, and pin ARIA
    setLocale('ko');
    map.refreshLocale();
    assert.match(pinPickerTitle.textContent, /이 위치 주민 \d+명 · 고도순/);
    assert.match(pinA.getAttribute('aria-label'), /겹치는 주민 \d+명 더 있음/);
    assert.equal(
      optionB.querySelector('.map-pin-picker-item-name')?.textContent,
      localizeNpc(npcB).name,
    );
    assert.ok(optionB.querySelector('.map-pin-picker-item-meta')?.textContent.includes('미발견'));
    assert.equal(optionB.querySelector('.map-pin-picker-item-elev')?.textContent, '고도 +1.4m');

    // Choosing a resident from #map-pin-picker closes the picker and opens their detail card
    optionB.dispatchEvent({ type: 'click', target: optionB, stopPropagation() {} });
    assert.equal(pinPicker.hidden, true, '#map-pin-picker must close after choosing a resident');
    assert.equal(detailCard.hidden, false, 'detail card must open for chosen resident');
    assert.equal(detailTitle.textContent, localizeNpc(npcB).name);

    // Re-open picker in KO to verify Korean live-region announcement
    pinA.dispatchEvent({ type: 'click', target: pinA });
    assert.equal(pinPicker.hidden, false);
    assert.match(announcements.at(-1)?.msg ?? '', /겹치는 주민 \d+명이 있습니다/);

    // Move live residents far apart and call flushVisitorMoves -> overlap suffix clears
    liveNpcPositions = [
      { id: npcA.id, x: -230, north: -5, floor: 0.2 },
      { id: npcB.id, x: 160, north: 20, floor: 1.4 },
    ];
    map.flushVisitorMoves(5000);
    assert.doesNotMatch(
      pinA.getAttribute('aria-label'),
      /겹치는 주민/,
      'overlap suffix must clear after live resident pins move apart',
    );
  } finally {
    setLocale('en');
    harness.cleanup();
  }
});

test('matchesNpcSearch indexes all 6 musical instruments and EN/KO performer keywords without loading dialogue', () => {
  registerNpcDialogue(null);
  try {
    const enriched = npcs.map((n) => {
      const home = n.path?.[0] ?? [0, 0, n.floor ?? 0];
      return {
        ...n,
        district: districtOf(home[0] ?? 0, home[1] ?? 0, n.floor ?? home[2] ?? 0),
      };
    });
    const expectedCounts = [
      ['guitar', 15],
      ['maracas', 9],
      ['violin', 9],
      ['trumpet', 5],
      ['accordion', 5],
      ['singer', 4],
      ['performer', 47],
      ['바이올린', 9],
      ['음악가', 47],
    ];
    for (const [query, expected] of expectedCounts) {
      const matches = enriched.filter((npc) => matchesNpcSearch(npc, query));
      assert.equal(
        matches.length,
        expected,
        `expected matchesNpcSearch("${query}") to return ${expected} residents, got ${matches.length}`,
      );
    }
  } finally {
    registerNpcDialogue('en', NPC_DIALOGUE_EN);
    registerNpcDialogue('ko', NPC_DIALOGUE_KO);
  }
});

test('Residents Performers filter, grouped district dropdown, and met resident quote stepper work end to end', async () => {
  const metNpcs = new Set(['npc-hector']);
  const loadCalls = [];
  const pendingLoads = [];
  const announcements = [];

  registerNpcDialogue(null);
  const harness = setupDistrictMapHarness({
    metNpcs,
    announcer: {
      announce(msg, opts) {
        announcements.push({ msg, opts });
      },
    },
    loadNpcDialogue: (locale) => {
      loadCalls.push(locale);
      return new Promise((resolve) => {
        pendingLoads.push({ locale, resolve });
      });
    },
  });
  const { map, byId } = harness;

  try {
    map.open({ tab: 'journal' });

    const performersToggle = byId.get('journal-performers-toggle');
    const performersCheckbox = byId.get('journal-performers-only');
    const districtSelect = byId.get('journal-district-filter');
    const undiscoveredCheckbox = byId.get('journal-undiscovered-only');
    const searchInput = byId.get('map-search');

    // Performers toggle is hidden on non-Residents subtabs
    assert.equal(performersToggle.hidden, true, 'Performers toggle must be hidden on Landmarks');
    byId.get('journal-view-events').dispatchEvent({ type: 'click' });
    assert.equal(performersToggle.hidden, true, 'Performers toggle must be hidden on Events');
    byId.get('journal-view-alebrijes').dispatchEvent({ type: 'click' });
    assert.equal(performersToggle.hidden, true, 'Performers toggle must be hidden on Alebrijes');

    // Switching to Residents reveals Performers toggle and populates compact grouped districts
    byId.get('journal-view-npcs').dispatchEvent({ type: 'click' });
    assert.equal(performersToggle.hidden, false, 'Performers toggle must show on Residents');

    const optionValues = districtSelect.children.map((opt) => opt.value);
    assert.ok(
      optionValues.length <= 35,
      `expected compact grouped district dropdown (<=35 options), got ${optionValues.length}`,
    );
    assert.ok(
      optionValues.includes(RESIDENT_OTHER_DISTRICT_KEY),
      'expected grouped fallback bucket in Residents district dropdown',
    );

    // Selecting Performers isolates exactly the musical performers
    performersCheckbox.checked = true;
    performersCheckbox.dispatchEvent({ type: 'change' });
    const performerRows = byId.get('journal-list').querySelectorAll('.journal-item-btn');
    assert.equal(performerRows.length, 47, 'Performers toggle must show exactly 47 performers');

    // Combines cleanly with Undiscovered (Héctor is met, so 46 remain)
    undiscoveredCheckbox.checked = true;
    undiscoveredCheckbox.dispatchEvent({ type: 'change' });
    assert.equal(
      byId.get('journal-list').querySelectorAll('.journal-item-btn').length,
      46,
      'Performers + Undiscovered must exclude met Héctor',
    );

    // Combines cleanly with search ("trumpet" -> 5 unmet trumpeters)
    searchInput.value = 'trumpet';
    searchInput.dispatchEvent({ type: 'input' });
    assert.equal(
      byId.get('journal-list').querySelectorAll('.journal-item-btn').length,
      5,
      'Performers + Undiscovered + "trumpet" search must match 5 trumpeters',
    );

    // Reset filters and verify grouped district dropdown filters accurately
    searchInput.value = '';
    searchInput.dispatchEvent({ type: 'input' });
    performersCheckbox.checked = false;
    performersCheckbox.dispatchEvent({ type: 'change' });
    undiscoveredCheckbox.checked = false;
    undiscoveredCheckbox.dispatchEvent({ type: 'change' });

    districtSelect.value = RESIDENT_OTHER_DISTRICT_KEY;
    districtSelect.dispatchEvent({ type: 'change' });
    const otherRows = byId.get('journal-list').querySelectorAll('.journal-item-btn');
    assert.ok(otherRows.length > 0 && otherRows.length < npcs.length);

    districtSelect.value = 'all';
    districtSelect.dispatchEvent({ type: 'change' });

    // Unmet resident: 0 dialogue fetches, quote stepper hidden
    const stepper = byId.get('map-detail-quote-stepper');
    const quoteTag = byId.get('map-detail-quote-tag');
    const quoteCounter = byId.get('map-detail-quote-counter');
    const quotePrev = byId.get('map-detail-quote-prev');
    const quoteNext = byId.get('map-detail-quote-next');
    const detailExtra = byId.get('map-detail-extra');

    const unmetNpc = npcs.find((n) => n.id !== 'npc-hector');
    const unmetRow = byId
      .get('journal-list')
      .querySelectorAll('.journal-item-btn')
      .find((btn) =>
        btn.querySelector('.journal-item-title')?.textContent?.startsWith(unmetNpc.name),
      );
    assert.ok(unmetRow);
    unmetRow.dispatchEvent({ type: 'click' });
    assert.equal(loadCalls.length, 0, 'unmet resident must not call loadNpcDialogue');
    assert.equal(stepper.hidden, true, 'quote stepper must stay hidden for unmet resident');

    // Met resident (Héctor): lazy-loads EN dialogue, reveals 1 / 7 quote stepper
    const hectorRow = byId
      .get('journal-list')
      .querySelectorAll('.journal-item-btn')
      .find((btn) => btn.querySelector('.journal-item-title')?.textContent?.startsWith('Héctor'));
    assert.ok(hectorRow);
    hectorRow.dispatchEvent({ type: 'click' });
    assert.deepEqual(loadCalls, ['en']);
    assert.equal(stepper.hidden, true, 'stepper stays hidden until dialogue chunk resolves');

    registerNpcDialogue('en', NPC_DIALOGUE_EN);
    pendingLoads[0].resolve(NPC_DIALOGUE_EN);
    await Promise.resolve();
    await Promise.resolve();

    assert.equal(stepper.hidden, false, 'stepper must appear once met resident dialogue loads');
    assert.equal(quoteCounter.textContent, '1 / 7');
    assert.equal(quoteTag.textContent, t('map.quoteTagCore'));
    assert.ok(detailExtra.textContent.includes(NPC_DIALOGUE_EN['npc-hector'].lines[0]));

    // Step forward through all 7 quotes, keeping focus on Next button and announcing politely
    quoteNext.focus();
    const expectedQuotes = [
      [NPC_DIALOGUE_EN['npc-hector'].lines[1], '2 / 7', 'map.quoteTagCore'],
      [NPC_DIALOGUE_EN['npc-hector'].lines[2], '3 / 7', 'map.quoteTagCore'],
      [NPC_DIALOGUE_EN['npc-hector'].context.repeat, '4 / 7', 'map.quoteTagRepeat'],
      [NPC_DIALOGUE_EN['npc-hector'].context.district, '5 / 7', 'map.quoteTagDistrict'],
      [NPC_DIALOGUE_EN['npc-hector'].context.discovered, '6 / 7', 'map.quoteTagDiscovered'],
      [NPC_DIALOGUE_EN['npc-hector'].context.alebrije, '7 / 7', 'map.quoteTagAlebrije'],
      [NPC_DIALOGUE_EN['npc-hector'].lines[0], '1 / 7', 'map.quoteTagCore'],
    ];
    for (const [text, counter, tagKey] of expectedQuotes) {
      quoteNext.dispatchEvent({ type: 'click' });
      assert.ok(detailExtra.textContent.includes(text));
      assert.equal(quoteCounter.textContent, counter);
      assert.equal(quoteTag.textContent, t(tagKey));
      assert.equal(
        document.activeElement,
        quoteNext,
        'focus must stay on Next button across steps',
      );
      assert.equal(announcements.at(-1)?.opts?.dedupeKey, 'map-npc-quote');
    }

    // Step backward wraps from 1 / 7 to 7 / 7
    quotePrev.focus();
    quotePrev.dispatchEvent({ type: 'click' });
    assert.equal(quoteCounter.textContent, '7 / 7');
    assert.equal(quoteTag.textContent, t('map.quoteTagAlebrije'));
    assert.equal(document.activeElement, quotePrev, 'focus must stay on Previous button');

    // Locale switch to KO resets quote index safely, hides stepper while loading, and updates in place on resolve
    setLocale('ko');
    map.refreshLocale();
    assert.deepEqual(loadCalls, ['en', 'ko']);
    assert.equal(stepper.hidden, true, 'stepper must hide while KO dialogue chunk is loading');
    assert.equal(
      detailExtra.textContent.includes(NPC_DIALOGUE_EN['npc-hector'].context.alebrije),
      false,
      'stale EN quote must not remain visible after switching to KO',
    );

    registerNpcDialogue('ko', NPC_DIALOGUE_KO);
    pendingLoads[1].resolve(NPC_DIALOGUE_KO);
    await Promise.resolve();
    await Promise.resolve();

    assert.equal(stepper.hidden, false);
    assert.equal(quoteCounter.textContent, t('map.quoteCounter', { index: 1, total: 7 }));
    assert.equal(quoteTag.textContent, t('map.quoteTagCore'));
    assert.ok(detailExtra.textContent.includes(NPC_DIALOGUE_KO['npc-hector'].lines[0]));
  } finally {
    setLocale('en');
    registerNpcDialogue('en', NPC_DIALOGUE_EN);
    registerNpcDialogue('ko', NPC_DIALOGUE_KO);
    harness.cleanup();
  }
});

test('buildMapGeometry and buildElevationMapGeometry merge derived Gothic surfaces and expand bounds', () => {
  const defaultMap = buildMapGeometry();
  const defaultElev = buildElevationMapGeometry();
  assert.deepEqual(defaultElev.bounds, defaultMap.bounds);

  // Raw bounds without gothicModules stay identical to raw walks/quads bounds.
  const rawMap = buildMapGeometry({ walks, quads, gothicModules: [] });
  const rawElev = buildElevationMapGeometry(null, { walks, quads, gothicModules: [] });
  assert.deepEqual(rawElev.bounds, rawMap.bounds);

  const derivedDefault = deriveGothicColliders(gothicModules);
  assert.ok(
    derivedDefault.walks.length > 0 || derivedDefault.quads.length > 0,
    'expected shared/district.json gothicModules to produce walkable surfaces',
  );
  assert.ok(
    defaultMap.bounds.north > rawMap.bounds.north,
    `expected Gothic modules to expand north bound (${defaultMap.bounds.north} > ${rawMap.bounds.north})`,
  );
  for (const [, x0, x1, n0, n1, floor, end = floor] of derivedDefault.walks) {
    const outline = `M${x0},${n0}H${x1}V${n1}H${x0}Z`;
    const tierId = classifyElevationTier(Math.max(floor, end));
    assert.ok(
      defaultMap.raisedPath.includes(outline) || defaultMap.streetPath.includes(outline),
      `expected derived Gothic walk ${outline} in buildMapGeometry() paths`,
    );
    assert.ok(
      defaultElev.tiers[tierId].includes(outline),
      `expected derived Gothic walk ${outline} in elevation tier "${tierId}"`,
    );
  }

  // Partial options objects (e.g. { spots, events, platforms, transit }) must fall back to defaults.
  const partialOptsMap = buildMapGeometry({
    spots,
    events,
    platforms: allTransitPlatforms,
    transit,
  });
  assert.deepEqual(partialOptsMap, defaultMap);
});

test('buildMapGeometry and buildElevationMapGeometry render battlement and spire tiers for synthetic Gothic modules', () => {
  const syntheticModules = [
    {
      id: 'test-battlement-balcony',
      kind: 'gothic-balcony',
      x: 310,
      north: 700,
      floor: 42,
      width: 6,
      depth: 4,
      yaw: 0,
      region: 'Test Battlement Balcony',
    },
    {
      id: 'test-spire-viaduct',
      kind: 'arched-viaduct',
      x: -320,
      north: 740,
      floor: 58,
      width: 6,
      length: 20,
      yaw: 0,
      region: 'Test Spire Viaduct',
    },
    {
      id: 'test-spire-stair',
      kind: 'gothic-staircase',
      x: -320,
      north: 755,
      floor: 54,
      width: 4,
      run: 10,
      rise: 5,
      yaw: 0,
      region: 'Test Spire Stair',
    },
  ];

  const derived = deriveGothicColliders(syntheticModules);
  assert.ok(derived.walks.length >= 2, 'expected synthetic modules to derive axis-aligned walks');
  assert.ok(derived.quads.length >= 1, 'expected sloped staircase to derive a walkable quad');

  const rawMap = buildMapGeometry({ walks, quads, gothicModules: [] });
  const synthMap = buildMapGeometry({ walks, quads, gothicModules: syntheticModules });
  const synthElev = buildElevationMapGeometry(null, {
    walks,
    quads,
    gothicModules: syntheticModules,
  });

  assert.deepEqual(synthElev.bounds, synthMap.bounds);
  assert.ok(synthMap.bounds.west < rawMap.bounds.west, 'west bound must expand to spire viaduct');
  assert.ok(
    synthMap.bounds.east > rawMap.bounds.east,
    'east bound must expand to battlement balcony',
  );
  assert.ok(
    synthMap.bounds.north > rawMap.bounds.north,
    'north bound must expand to spire staircase',
  );
  assert.ok(synthMap.bounds.vbW > rawMap.bounds.vbW, 'viewBox width must expand');
  assert.ok(synthMap.bounds.vbH > rawMap.bounds.vbH, 'viewBox height must expand');

  assert.ok(
    synthElev.tierCounts.battlement >= 1,
    `expected battlement tierCount >= 1, got ${synthElev.tierCounts.battlement}`,
  );
  assert.ok(
    synthElev.tierCounts.spire >= 2,
    `expected spire tierCount >= 2 (walk + quad), got ${synthElev.tierCounts.spire}`,
  );

  for (const [, x0, x1, n0, n1, floor, end = floor] of derived.walks) {
    const outline = `M${x0},${n0}H${x1}V${n1}H${x0}Z`;
    const tierId = classifyElevationTier(Math.max(floor, end));
    assert.ok(synthMap.raisedPath.includes(outline), `raisedPath must include ${outline}`);
    assert.ok(synthElev.tiers[tierId].includes(outline), `tier ${tierId} must include ${outline}`);
  }
  for (const [, ax, ay, bx, by, cx, cy, dx, dy, h0, h1 = h0] of derived.quads) {
    const outline = `M${ax},${ay}L${bx},${by}L${cx},${cy}L${dx},${dy}Z`;
    const tierId = classifyElevationTier(Math.max(h0, h1));
    assert.ok(synthMap.raisedPath.includes(outline), `raisedPath must include quad ${outline}`);
    assert.ok(
      synthElev.tiers[tierId].includes(outline),
      `tier ${tierId} must include quad ${outline}`,
    );
  }

  // Preserving baseGeometry argument keeps baseGeometry.bounds while bucketing synthetic surfaces.
  const elevWithBase = buildElevationMapGeometry(synthMap, {
    walks,
    quads,
    gothicModules: syntheticModules,
  });
  assert.deepEqual(elevWithBase.bounds, synthMap.bounds);
  assert.equal(elevWithBase.tierCounts.battlement, synthElev.tierCounts.battlement);
  assert.equal(elevWithBase.tierCounts.spire, synthElev.tierCounts.spire);

  // Verify renderElevationMapPaths renders battlement and spire tier <path> elements.
  const prevDoc = globalThis.document;
  globalThis.document = {
    createElementNS: (ns, tag) => createMockElement(tag, { ns }),
  };
  try {
    const container = createMockElement('g', { ns: 'http://www.w3.org/2000/svg' });
    renderElevationMapPaths(container, synthElev);
    const renderedTiers = new Map(
      container.children
        .filter((child) => child.getAttribute('data-elevation-tier'))
        .map((child) => [child.getAttribute('data-elevation-tier'), child]),
    );
    assert.ok(renderedTiers.has('battlement'), 'expected rendered battlement tier path');
    assert.ok(renderedTiers.has('spire'), 'expected rendered spire tier path');
    assert.equal(
      renderedTiers.get('battlement').getAttribute('data-pattern'),
      'map-tier-battlement-diag',
    );
    assert.equal(renderedTiers.get('spire').getAttribute('data-pattern'), 'map-tier-spire-diamond');
  } finally {
    globalThis.document = prevDoc;
  }
});
