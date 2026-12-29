import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { allTransitPlatforms, events, spots, transit } from '../shared/navigation.js';
import { getPrivateVoiceZones } from '../shared/voice.js';
import { createDistrictMap } from '../src/district-map.js';
import { localizeRegion as realLocalizeRegion, t as realT, setLocale } from '../src/i18n.js';
import { buildMapGeometry } from '../src/map-geometry.js';
import {
  applyRosterFilterState,
  applySinglePeerPresenceUpdate,
  applySinglePeerQuietUpdate,
  countVoiceRangePeers,
  createChatScopeRenderState,
  createRosterFilterState,
  resetRosterFilterState,
  syncChatScopeControls,
  syncRosterRowRange,
  syncRosterRowVoiceState,
} from '../src/roster-perf.js';

function createTrackedElement(tag = 'div', stats = { reads: 0, writes: 0 }) {
  const attrs = new Map();
  let hidden = false;
  let textContent = '';
  const datasetStore = {};

  const dataset = new Proxy(datasetStore, {
    get(target, prop) {
      stats.reads += 1;
      return target[prop];
    },
    set(target, prop, value) {
      stats.writes += 1;
      target[prop] = String(value);
      return true;
    },
    deleteProperty(target, prop) {
      stats.writes += 1;
      delete target[prop];
      return true;
    },
    has(target, prop) {
      return prop in target;
    },
  });

  return {
    tagName: tag.toUpperCase(),
    dataset,
    get hidden() {
      stats.reads += 1;
      return hidden;
    },
    set hidden(value) {
      stats.writes += 1;
      hidden = Boolean(value);
    },
    get textContent() {
      stats.reads += 1;
      return textContent;
    },
    set textContent(value) {
      stats.writes += 1;
      textContent = String(value);
    },
    setAttribute(name, value) {
      stats.writes += 1;
      attrs.set(name, String(value));
    },
    getAttribute(name) {
      stats.reads += 1;
      return attrs.has(name) ? attrs.get(name) : null;
    },
    removeAttribute(name) {
      stats.writes += 1;
      attrs.delete(name);
    },
    hasAttribute(name) {
      stats.reads += 1;
      return attrs.has(name);
    },
    _rawHidden: () => hidden,
    _rawAttrs: attrs,
    _rawDataset: datasetStore,
  };
}

function createRosterRowMock(player, stats) {
  const item = createTrackedElement('li', stats);
  const nameEl = createTrackedElement('span', stats);
  nameEl.textContent = player.name;
  const areaEl = createTrackedElement('span', stats);
  areaEl.textContent = player.area ?? 'Plaza de la Cruz';
  const voiceBadge = createTrackedElement('span', stats);
  const rangeBadge = createTrackedElement('span', stats);
  return { item, nameEl, areaEl, voiceBadge, rangeBadge };
}

test('empty-query applyRosterFilterState performs 0 districtOf, 0 localizeRegion, 0 DOM reads, and 0 DOM writes when already unfiltered', () => {
  setLocale('en');
  const stats = { reads: 0, writes: 0 };
  const self = { id: 'self', name: 'Miguel', x: 0, north: 0, floor: 0 };
  const others = new Map();
  const rosterRows = new Map([[self.id, createRosterRowMock(self, stats)]]);
  for (let i = 0; i < 40; i++) {
    const p = { id: `p${i}`, name: `Visitor ${i}`, x: i * 2, north: 0, floor: 0 };
    others.set(p.id, p);
    rosterRows.set(p.id, createRosterRowMock(p, stats));
  }

  const rosterSearchClear = createTrackedElement('button', stats);
  const rosterEmpty = createTrackedElement('p', stats);
  const rosterSoloEmpty = createTrackedElement('p', stats);
  const state = createRosterFilterState();

  let districtCalls = 0;
  let localizeCalls = 0;
  let filterChangedCalls = 0;

  const runFilter = (query) =>
    applyRosterFilterState({
      state,
      query,
      rosterRows,
      self,
      others,
      districtOf: () => {
        districtCalls += 1;
        return 'Marigold Bridge';
      },
      localizeRegion: (area, lang) => {
        localizeCalls += 1;
        return realLocalizeRegion(area, lang);
      },
      rosterSearchClear,
      rosterEmpty,
      rosterSoloEmpty,
      onFilterChanged: () => {
        filterChangedCalls += 1;
      },
    });

  // First empty pass primes cached visibility flags without scanning rows.
  const first = runFilter('');
  assert.deepEqual(first, { count: 41, total: 41 });
  assert.equal(districtCalls, 0);
  assert.equal(localizeCalls, 0);
  assert.equal(filterChangedCalls, 0);

  // Subsequent empty passes perform 0 districtOf, 0 localizeRegion, 0 DOM reads, 0 DOM writes.
  stats.reads = 0;
  stats.writes = 0;
  const second = runFilter('   ');
  assert.deepEqual(second, { count: 41, total: 41 });
  assert.equal(districtCalls, 0);
  assert.equal(localizeCalls, 0);
  assert.equal(stats.reads, 0, 'empty-query fast path must perform 0 DOM reads');
  assert.equal(stats.writes, 0, 'empty-query fast path must perform 0 DOM writes');
  assert.equal(filterChangedCalls, 0);

  // Non-empty bilingual query filters accurately (EN name + KO district).
  const enResult = runFilter('Visitor 7');
  assert.deepEqual(enResult, { count: 1, total: 41 });
  assert.equal(rosterRows.get('p7').item._rawHidden(), false);
  assert.equal(rosterRows.get('p0').item._rawHidden(), true);
  assert.equal(rosterSearchClear._rawHidden(), false);
  assert.equal(filterChangedCalls, 1);

  const koQuery = realLocalizeRegion('Marigold Bridge', 'ko').location;
  assert.ok(koQuery && koQuery !== 'Marigold Bridge', 'expected Korean district localization');
  const koResult = runFilter(koQuery);
  assert.deepEqual(koResult, { count: 41, total: 41 });
  assert.equal(filterChangedCalls, 2);

  // Clearing a prior non-empty filter unhides rows once and notifies onFilterChanged.
  districtCalls = 0;
  localizeCalls = 0;
  const cleared = runFilter('');
  assert.deepEqual(cleared, { count: 41, total: 41 });
  assert.equal(districtCalls, 0);
  assert.equal(localizeCalls, 0);
  assert.equal(filterChangedCalls, 3);
  assert.equal(rosterSearchClear._rawHidden(), true);
  for (const row of rosterRows.values()) {
    assert.equal(row.item._rawHidden(), false);
  }

  // Subsequent empty pass after clearing is back to 0 reads and 0 writes.
  stats.reads = 0;
  stats.writes = 0;
  runFilter('');
  assert.equal(stats.reads, 0);
  assert.equal(stats.writes, 0);

  // Resetting state clears active flag cleanly.
  resetRosterFilterState(state);
  assert.equal(state.active, false);
});

test('syncRosterRowVoiceState performs at most 1 t() call and 4 DOM writes on speaking-only toggles', () => {
  setLocale('en');
  const stats = { reads: 0, writes: 0 };
  const self = { id: 'self', name: 'Miguel', x: 0, north: 0, floor: 0 };
  const nearPeer = {
    id: 'p1',
    name: 'Marisol',
    x: 2,
    north: 0,
    floor: 0,
    mic: true,
    speaking: false,
  };
  const farPeer = {
    id: 'p2',
    name: 'Diego',
    x: 40,
    north: 0,
    floor: 0,
    mic: true,
    speaking: false,
  };
  const blockedPeers = new Set();
  const voice = { isPeerMuted: () => false };

  let tCalls = 0;
  const countedT = (key, vars) => {
    tCalls += 1;
    return realT(key, vars);
  };

  // Prime in-range peer (mic on, not speaking)
  const nearRow = createRosterRowMock(nearPeer, stats);
  syncRosterRowVoiceState({
    row: nearRow,
    player: nearPeer,
    self,
    blockedPeers,
    voice,
    t: countedT,
  });

  // Toggle speaking: false -> true (in-range)
  stats.reads = 0;
  stats.writes = 0;
  tCalls = 0;
  nearPeer.speaking = true;
  syncRosterRowVoiceState({
    row: nearRow,
    player: nearPeer,
    self,
    blockedPeers,
    voice,
    t: countedT,
  });
  assert.ok(tCalls <= 1, `expected <= 1 t() call on speaking toggle, got ${tCalls}`);
  assert.ok(stats.writes <= 4, `expected <= 4 DOM writes on speaking toggle, got ${stats.writes}`);
  assert.equal(nearRow.item._rawDataset.speaking, 'true');
  assert.equal(nearRow.item._rawDataset.outOfRangeSpeaking, 'false');
  assert.equal(nearRow.voiceBadge._rawAttrs.get('role'), 'img');
  assert.equal(nearRow.voiceBadge._rawAttrs.get('aria-label'), realT('voice.speaking'));

  // Toggle speaking: true -> false (in-range)
  stats.reads = 0;
  stats.writes = 0;
  tCalls = 0;
  nearPeer.speaking = false;
  syncRosterRowVoiceState({
    row: nearRow,
    player: nearPeer,
    self,
    blockedPeers,
    voice,
    t: countedT,
  });
  assert.ok(tCalls <= 1, `expected <= 1 t() call on speaking off, got ${tCalls}`);
  assert.ok(stats.writes <= 4, `expected <= 4 DOM writes on speaking off, got ${stats.writes}`);
  assert.equal(nearRow.item._rawDataset.speaking, 'false');
  assert.equal(nearRow.voiceBadge._rawAttrs.get('aria-label'), realT('voice.micOn'));

  // Prime out-of-range peer, then toggle speaking: false -> true
  const farRow = createRosterRowMock(farPeer, stats);
  syncRosterRowVoiceState({ row: farRow, player: farPeer, self, blockedPeers, voice, t: countedT });
  stats.reads = 0;
  stats.writes = 0;
  tCalls = 0;
  farPeer.speaking = true;
  syncRosterRowVoiceState({ row: farRow, player: farPeer, self, blockedPeers, voice, t: countedT });
  assert.ok(tCalls <= 1, `expected <= 1 t() call on out-of-range speaking toggle, got ${tCalls}`);
  assert.ok(
    stats.writes <= 4,
    `expected <= 4 DOM writes on out-of-range speaking toggle, got ${stats.writes}`,
  );
  assert.equal(farRow.item._rawDataset.speaking, 'false');
  assert.equal(farRow.item._rawDataset.outOfRangeSpeaking, 'true');
  assert.equal(farRow.voiceBadge._rawAttrs.get('aria-label'), realT('voice.speakingOutOfRange'));

  // Mic off -> 0 t() calls and aria-hidden="true"
  tCalls = 0;
  nearPeer.mic = false;
  syncRosterRowVoiceState({
    row: nearRow,
    player: nearPeer,
    self,
    blockedPeers,
    voice,
    t: countedT,
  });
  assert.equal(tCalls, 0);
  assert.equal(nearRow.voiceBadge._rawAttrs.get('aria-hidden'), 'true');
});

test('syncRosterRowRange skips redundant rangeBadge DOM writes when distance tier and locale are unchanged', () => {
  setLocale('en');
  const stats = { reads: 0, writes: 0 };
  const self = { id: 'self', name: 'Miguel', x: 0, north: 0, floor: 0 };
  const peer = { id: 'p1', name: 'Marisol', x: 2, north: 0, floor: 0 };
  const row = createRosterRowMock(peer, stats);

  let tCalls = 0;
  const countedT = (key, vars) => {
    tCalls += 1;
    return realT(key, vars);
  };

  syncRosterRowRange({ row, player: peer, self, t: countedT, locale: 'en' });
  assert.equal(row.rangeBadge._rawHidden(), false);
  assert.equal(row.item._rawDataset.voiceRange, 'full');

  // Repeating at same distance & locale writes 0 DOM mutations and 0 t() calls.
  stats.writes = 0;
  tCalls = 0;
  syncRosterRowRange({ row, player: peer, self, t: countedT, locale: 'en' });
  assert.equal(stats.writes, 0);
  assert.equal(tCalls, 0);

  // Locale change refreshes rangeBadge text and aria-label.
  setLocale('ko');
  syncRosterRowRange({ row, player: peer, self, t: countedT, locale: 'ko' });
  assert.ok(tCalls > 0);
  assert.ok(stats.writes > 0);
  setLocale('en');
});

test('applySinglePeerPresenceUpdate and applySinglePeerQuietUpdate patch only the target row in O(1) and gate map sync on modal open', () => {
  const self = { id: 'self', name: 'Miguel', status: 'active', afk: false, quietMode: false };
  const others = new Map();
  const rosterRows = new Map([[self.id, { id: self.id }]]);
  for (let i = 0; i < 50; i++) {
    const p = { id: `p${i}`, name: `Peer ${i}`, status: 'active', afk: false, quietMode: false };
    others.set(p.id, p);
    rosterRows.set(p.id, { id: p.id });
  }

  let statusPickerCalls = 0;
  let mapSyncCalls = 0;
  let mapOpen = false;
  const presencePatched = [];
  const voicePatched = [];
  const worldCalls = [];

  const world = {
    setLocalPresence: (p) => worldCalls.push(['localPresence', p.status, p.afk]),
    setPresence: (id, s) => worldCalls.push(['presence', id, s.status, s.afk]),
    setQuietMode: (id, q) => worldCalls.push(['quiet', id, q]),
  };
  const districtMap = {
    isOpen: () => mapOpen,
    syncVisitors: () => {
      mapSyncCalls += 1;
    },
  };

  // Remote peer presence change with map closed: touches 1 row, 0 statusPicker calls, 0 map syncs
  applySinglePeerPresenceUpdate({
    id: 'p12',
    status: 'busy',
    afk: false,
    self,
    others,
    world,
    rosterRows,
    updateStatusPickerUI: () => {
      statusPickerCalls += 1;
    },
    updateRosterRowPresence: (row, player) => presencePatched.push([row.id, player.status]),
    districtMap,
  });
  assert.deepEqual(presencePatched, [['p12', 'busy']]);
  assert.equal(statusPickerCalls, 0);
  assert.equal(mapSyncCalls, 0);

  // Self presence change with map open: updates statusPicker, touches 1 row, syncs open map
  mapOpen = true;
  applySinglePeerPresenceUpdate({
    id: 'self',
    status: 'away',
    afk: true,
    self,
    others,
    world,
    rosterRows,
    updateStatusPickerUI: () => {
      statusPickerCalls += 1;
    },
    updateRosterRowPresence: (row, player) => presencePatched.push([row.id, player.status]),
    districtMap,
  });
  assert.deepEqual(presencePatched, [
    ['p12', 'busy'],
    ['self', 'away'],
  ]);
  assert.equal(statusPickerCalls, 1);
  assert.equal(mapSyncCalls, 1);

  // Remote quiet toggle with map closed: touches 1 row, 0 map syncs, invokes onPeerQuiet before row update
  mapOpen = false;
  const quietEvents = [];
  applySinglePeerQuietUpdate({
    id: 'p33',
    enabled: true,
    self,
    others,
    world,
    rosterRows,
    updateRosterRowVoice: (row, player) => {
      quietEvents.push(['row', row.id, player.quietMode]);
      voicePatched.push([row.id, player.quietMode]);
    },
    districtMap,
    onPeerQuiet: (peerId, enabled) => quietEvents.push(['peerQuiet', peerId, enabled]),
  });
  assert.deepEqual(voicePatched, [['p33', true]]);
  assert.deepEqual(quietEvents, [
    ['peerQuiet', 'p33', true],
    ['row', 'p33', true],
  ]);
  assert.equal(mapSyncCalls, 1);

  // Remote quiet toggle with map open: touches 1 row, syncs open map
  mapOpen = true;
  applySinglePeerQuietUpdate({
    id: 'p33',
    enabled: false,
    self,
    others,
    world,
    rosterRows,
    updateRosterRowVoice: (row, player) => voicePatched.push([row.id, player.quietMode]),
    districtMap,
  });
  assert.deepEqual(voicePatched, [
    ['p33', true],
    ['p33', false],
  ]);
  assert.equal(mapSyncCalls, 2);
});

test('districtMap.syncVisitorBlock hides and restores a single peer pin in O(1) when modal is closed', () => {
  setLocale('en');
  const byId = new Map();
  const makeEl = (tag, id = '') => {
    const attrs = new Map();
    const classes = new Set();
    const el = {
      tagName: tag.toUpperCase(),
      id,
      hidden: false,
      disabled: false,
      value: '',
      textContent: '',
      dataset: {},
      parentElement: null,
      children: [],
      get childNodes() {
        return el.children;
      },
      classList: {
        add(...tokens) {
          for (const x of tokens) classes.add(x);
        },
        remove(...tokens) {
          for (const x of tokens) classes.delete(x);
        },
        toggle: (x, f) => {
          const on = f === undefined ? !classes.has(x) : Boolean(f);
          if (on) classes.add(x);
          else classes.delete(x);
          return on;
        },
        contains: (x) => classes.has(x),
      },
      style: { setProperty() {}, removeProperty() {} },
      setAttribute(k, v) {
        attrs.set(k, String(v));
      },
      getAttribute(k) {
        return attrs.has(k) ? attrs.get(k) : null;
      },
      removeAttribute(k) {
        attrs.delete(k);
      },
      hasAttribute(k) {
        return attrs.has(k);
      },
      append(...nodes) {
        for (const n of nodes) {
          if (n.parentElement) n.remove();
          n.parentElement = el;
          el.children.push(n);
        }
      },
      removeChild(c) {
        const i = el.children.indexOf(c);
        if (i !== -1) {
          el.children.splice(i, 1);
          c.parentElement = null;
        }
        return c;
      },
      remove() {
        el.parentElement?.removeChild(el);
      },
      replaceChildren(...nodes) {
        for (const c of el.children) c.parentElement = null;
        el.children.length = 0;
        el.append(...nodes);
      },
      contains: (t) => t === el || el.children.some((c) => c.contains(t)),
      querySelector: () => null,
      querySelectorAll: () => [],
      addEventListener() {},
      removeEventListener() {},
      focus() {},
      getBoundingClientRect: () => ({ width: 800, height: 600, left: 0, top: 0 }),
    };
    if (id) byId.set(id, el);
    return el;
  };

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
    'map-pan-north',
    'map-pan-south',
    'map-pan-west',
    'map-pan-east',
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
    'map-search',
    'map-search-clear',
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
  for (const id of ids) makeEl('div', id);
  byId.get('district-map-modal').hidden = true;
  byId.get('map-detail-card').hidden = true;

  const prevDoc = globalThis.document;
  globalThis.document = {
    body: makeEl('body'),
    activeElement: null,
    getElementById: (id) => byId.get(id) ?? null,
    createElement: (tag) => makeEl(tag),
    createElementNS: (_ns, tag) => makeEl(tag),
    addEventListener() {},
    removeEventListener() {},
  };

  try {
    const self = { id: 'self', name: 'Miguel', x: 0, north: 0, floor: 0, angle: 0, color: '#fff' };
    const others = new Map([
      ['p1', { id: 'p1', name: 'Marisol', x: 10, north: 10, floor: 0, color: '#45e3ce' }],
      ['p2', { id: 'p2', name: 'Diego', x: -10, north: 10, floor: 0, color: '#e879f9' }],
    ]);
    const blockedPeers = new Set();
    const geometry = buildMapGeometry({ spots, events, platforms: allTransitPlatforms, transit });
    const map = createDistrictMap({
      geometry,
      getSelf: () => self,
      getOthers: () => others,
      isPeerBlocked: (id) => blockedPeers.has(id),
      discoveredSpots: new Set(),
      triggeredEvents: new Set(),
    });
    map.syncVisitors();
    assert.equal(byId.get('map-visitors').children.length, 2);

    // Block p1 while modal is closed: removes only p1's minimap dot
    blockedPeers.add('p1');
    map.syncVisitorBlock('p1');
    assert.equal(byId.get('map-visitors').children.length, 1);

    // Unblock p1 while modal is closed: restores only p1's minimap dot
    blockedPeers.delete('p1');
    map.syncVisitorBlock('p1');
    assert.equal(byId.get('map-visitors').children.length, 2);
  } finally {
    globalThis.document = prevDoc;
  }
});

test('src/hud-session.js gates refreshRosterAreas on presenceCard.open, flushes on open, and avoids full updatePresence on single-peer toggles', () => {
  const hudSrc = readFileSync(new URL('../src/hud-session.js', import.meta.url), 'utf8');

  const flushFn = hudSrc.match(/function flushPendingRosterSync\(\)\s*\{([\s\S]*?)\n {2}\}/);
  assert.ok(flushFn, 'expected flushPendingRosterSync in src/hud-session.js');
  assert.match(flushFn[1], /else if\s*\(rosterAreasDirty\)/);
  assert.match(flushFn[1], /refreshRosterAreas\(\)/);

  const presenceOverlay = hudSrc.match(
    /overlayManager\.register\('room-switcher',\s*\{([\s\S]*?)\n {2}\}\);/,
  );
  assert.ok(presenceOverlay, 'expected room-switcher overlay registration in src/hud-session.js');
  assert.match(presenceOverlay[1], /onOpen:\s*\(\)\s*=>\s*\{[\s\S]*?flushPendingRosterSync\(\)/);

  const refreshFn = hudSrc.match(/function refreshRosterAreas\(\)\s*\{([\s\S]*?)\n {2}\}/);
  assert.ok(refreshFn, 'expected refreshRosterAreas in src/hud-session.js');
  assert.match(refreshFn[1], /if\s*\(!presenceCard\?\.open \|\| !rosterUi\)/);
  assert.match(refreshFn[1], /rosterAreasDirty\s*=\s*true/);
  assert.doesNotMatch(refreshFn[1], /updateRosterRowVoice\(/);

  for (const fnName of [
    'setQuietMode',
    'applyQuietState',
    'setPeerBlocked',
    'applyPresenceState',
    'sendPresenceStatus',
  ]) {
    const fnMatch = hudSrc.match(
      new RegExp(`function ${fnName}\\([^)]*\\)\\s*\\{([\\s\\S]*?)\\n  \\}`),
    );
    assert.ok(fnMatch, `expected ${fnName} in src/hud-session.js`);
    assert.doesNotMatch(
      fnMatch[1],
      /\bupdatePresence\(/,
      `${fnName} must patch only the affected row instead of calling full updatePresence()`,
    );
  }

  const applyVoiceFn = hudSrc.match(/function applyVoiceState\([^)]*\)\s*\{([\s\S]*?)\n {2}\}/);
  assert.ok(applyVoiceFn, 'expected applyVoiceState in src/hud-session.js');
  assert.match(
    applyVoiceFn[1],
    /updateRosterRowVoice:\s*\(row,\s*player\)\s*=>\s*rosterUi\?\.updateRowVoiceState\(row,\s*player\)/,
  );
});

test('src/hud-session.js refreshes existing roster rows in place on WebSocket reconnect without regressing incremental join/leave', () => {
  const hudSrc = readFileSync(new URL('../src/hud-session.js', import.meta.url), 'utf8');
  const rosterUiSrc = readFileSync(new URL('../src/hud-roster-ui.js', import.meta.url), 'utf8');

  const syncSnapshotFn = rosterUiSrc.match(
    /function syncRosterVoiceRangeSnapshot\([^)]*\)\s*\{([\s\S]*?)\n {2}\}/,
  );
  assert.ok(syncSnapshotFn, 'expected syncRosterVoiceRangeSnapshot in src/hud-roster-ui.js');
  assert.match(syncSnapshotFn[1], /for \(const player of others\.values\(\)\)/);
  assert.match(syncSnapshotFn[1], /onPeer\?\.\(player, range\)/);

  const syncPresenceFn = rosterUiSrc.match(
    /function syncPresence\(\{[\s\S]*?\}\s*=\s*\{\}\)\s*\{([\s\S]*?)\n {2}\}/,
  );
  assert.ok(syncPresenceFn, 'expected syncPresence in src/hud-roster-ui.js');
  const body = syncPresenceFn[1];
  assert.match(body, /const shouldRefreshRows = refreshStaticLabels \|\| refreshExisting;/);
  assert.match(
    body,
    /else if \(shouldRefreshRows\)\s*\{[\s\S]*?selfRow\.nameEl\.textContent[\s\S]*?selfRow\.dot && self\.color[\s\S]*?setProperty\('--avatar-color', self\.color\)[\s\S]*?updateRowArea\(self, true\)[\s\S]*?updateRowVoice\(selfRow, self\)[\s\S]*?updateRowPresence\(selfRow, self\)/,
  );
  assert.match(
    body,
    /syncRosterVoiceRangeSnapshot\(\{[\s\S]*?onPeer\(player,\s*range\)\s*\{[\s\S]*?else if \(shouldRefreshRows\)\s*\{[\s\S]*?row\.nameEl\.textContent = player\.name;[\s\S]*?row\.dot && player\.color[\s\S]*?setProperty\('--avatar-color', player\.color\)[\s\S]*?updateRowArea\(player, false\)[\s\S]*?updateRowVoice\(row, player\)[\s\S]*?updateRowPresence\(row, player\)[\s\S]*?updateRowRange\(row, player, range\)/,
  );
  assert.match(body, /if \(shouldRefreshRows\) onAfterPeers\?\.\(\);/);

  const arriveFn = hudSrc.match(/function arrive\([^)]*\)\s*\{([\s\S]*?)\n {2}\}/);
  assert.ok(arriveFn, 'expected arrive() in src/hud-session.js');
  assert.match(arriveFn[1], /updatePresence\(\{\s*refreshExisting:\s*isReconnect\s*\}\);/);

  const joinCase = hudSrc.match(/case 'join':\s*\{?([\s\S]*?)break;/);
  assert.ok(joinCase, 'expected join handler in src/hud-session.js');
  assert.match(joinCase[1], /updatePresence\(\);/);

  const leaveCase = hudSrc.match(/case 'leave':\s*\{?([\s\S]*?)break;/);
  assert.ok(leaveCase, 'expected leave handler in src/hud-session.js');
  assert.match(leaveCase[1], /updatePresence\(\);/);
});

test('reconciling existing roster rows updates voice, range, quiet, blocked, presence, and area in place while preserving row identity and active search filter', () => {
  setLocale('en');
  const stats = { reads: 0, writes: 0 };
  const self = {
    id: 'self',
    name: 'Miguel',
    x: 0,
    north: 0,
    floor: 0,
    status: 'active',
    afk: false,
  };
  const peer = {
    id: 'p1',
    name: 'Elena',
    x: 2,
    north: 0,
    floor: 0,
    mic: false,
    speaking: false,
    quietMode: false,
    status: 'active',
    afk: false,
  };
  const others = new Map([[peer.id, peer]]);
  const blockedPeers = new Set();

  const selfRow = createRosterRowMock(self, stats);
  const peerRow = createRosterRowMock(peer, stats);
  const rosterRows = new Map([
    [self.id, selfRow],
    [peer.id, peerRow],
  ]);
  const filterState = createRosterFilterState();

  // Initial sync before disconnect
  syncRosterRowRange({
    row: peerRow,
    player: peer,
    self,
    blockedPeers,
    t: realT,
    locale: 'en',
  });
  syncRosterRowVoiceState({
    row: peerRow,
    player: peer,
    self,
    blockedPeers,
    voice: null,
    t: realT,
  });
  assert.equal(peerRow.item._rawDataset.voiceRange, 'full');
  assert.equal(peerRow.item._rawDataset.mic, 'false');

  // Active search filter matching Elena
  applyRosterFilterState({
    state: filterState,
    query: 'elena',
    rosterRows,
    self,
    others,
    districtOf: () => 'Plaza de la Cruz',
    localizeRegion: realLocalizeRegion,
  });
  assert.equal(selfRow.item._rawHidden(), true);
  assert.equal(peerRow.item._rawHidden(), false);

  // Simulated reconnect welcome snapshot: peer moved out of range, turned on mic + speaking,
  // enabled quiet mode, went AFK, and changed area while keeping the same row DOM node.
  const reconnectedPeer = {
    ...peer,
    x: 40,
    north: 40,
    mic: true,
    speaking: true,
    quietMode: true,
    status: 'busy',
    afk: true,
  };
  others.set(peer.id, reconnectedPeer);

  const originalItem = peerRow.item;
  peerRow.areaEl.textContent = 'Mercado';
  const nextRange = syncRosterRowRange({
    row: peerRow,
    player: reconnectedPeer,
    self,
    blockedPeers,
    t: realT,
    locale: 'en',
  });
  const nextVoice = syncRosterRowVoiceState({
    row: peerRow,
    player: reconnectedPeer,
    self,
    blockedPeers,
    voice: null,
    t: realT,
    range: nextRange,
  });
  const presenceUpdated = applySinglePeerPresenceUpdate({
    id: peer.id,
    status: 'busy',
    afk: true,
    self,
    others: new Map([[peer.id, { ...reconnectedPeer, status: 'active', afk: false }]]),
    world: null,
    rosterRows,
    updateRosterRowPresence: (row, player) => {
      row.item.dataset.presence = player.afk ? 'afk' : player.status;
    },
  });
  const quietUpdated = applySinglePeerQuietUpdate({
    id: peer.id,
    enabled: true,
    self,
    others: new Map([[peer.id, { ...reconnectedPeer, quietMode: false }]]),
    world: null,
    rosterRows,
    updateRosterRowVoice: (row, player) => {
      row.item.dataset.quiet = String(Boolean(player.quietMode));
    },
  });

  // Re-apply active search filter after in-place refresh
  const filtered = applyRosterFilterState({
    state: filterState,
    query: 'elena',
    rosterRows,
    self,
    others,
    districtOf: () => 'Mercado',
    localizeRegion: realLocalizeRegion,
  });

  assert.equal(peerRow.item, originalItem, 'existing row DOM node must be preserved in place');
  assert.equal(peerRow.areaEl.textContent, 'Mercado');
  assert.equal(peerRow.item._rawDataset.voiceRange, 'out');
  assert.equal(peerRow.item._rawDataset.outOfRangeSpeaking, 'true');
  assert.equal(nextVoice.outOfRangeSpeaking, true);
  assert.equal(presenceUpdated, true);
  assert.equal(peerRow.item._rawDataset.presence, 'afk');
  assert.equal(quietUpdated, true);
  assert.equal(peerRow.item._rawDataset.quiet, 'true');
  assert.equal(filtered.count, 1);
  assert.equal(peerRow.item._rawHidden(), false);

  // Blocked peer on reconnect hides range badge and marks voiceRange as blocked
  blockedPeers.add(peer.id);
  const blockedRange = syncRosterRowRange({
    row: peerRow,
    player: reconnectedPeer,
    self,
    blockedPeers,
    t: realT,
    locale: 'en',
  });
  const blockedVoice = syncRosterRowVoiceState({
    row: peerRow,
    player: reconnectedPeer,
    self,
    blockedPeers,
    voice: null,
    t: realT,
    range: blockedRange,
  });
  assert.equal(peerRow.item._rawDataset.voiceRange, 'blocked');
  assert.equal(peerRow.rangeBadge._rawHidden(), true);
  assert.equal(blockedVoice.blocked, true);
});

test('applyRosterFilterState skips redundant row.item.hidden writes on repeated identical active queries and only unhides hidden rows on clear', () => {
  setLocale('en');
  const stats = { reads: 0, writes: 0 };
  const self = { id: 'self', name: 'Miguel', x: 0, north: 0, floor: 0 };
  const others = new Map();
  const rosterRows = new Map([[self.id, createRosterRowMock(self, stats)]]);
  for (let i = 0; i < 24; i++) {
    const p = { id: `p${i}`, name: `Visitor ${i}`, x: i * 2, north: 0, floor: 0 };
    others.set(p.id, p);
    rosterRows.set(p.id, createRosterRowMock(p, stats));
  }
  const state = createRosterFilterState();
  const rosterSearchClear = createTrackedElement('button', stats);
  const rosterEmpty = createTrackedElement('p', stats);
  const rosterSoloEmpty = createTrackedElement('p', stats);

  const run = (query) =>
    applyRosterFilterState({
      state,
      query,
      rosterRows,
      self,
      others,
      districtOf: () => 'Plaza de la Cruz',
      localizeRegion: realLocalizeRegion,
      rosterSearchClear,
      rosterEmpty,
      rosterSoloEmpty,
    });

  // First active query hides 24 non-matching rows (leaving Visitor 7 visible).
  const first = run('Visitor 7');
  assert.deepEqual(first, { count: 1, total: 25 });

  // Repeating the same active query performs 0 DOM writes across all 25 rows + controls.
  stats.writes = 0;
  const second = run('Visitor 7');
  assert.deepEqual(second, { count: 1, total: 25 });
  assert.equal(stats.writes, 0, 'repeated identical active query must perform 0 DOM writes');

  // Clearing the query only writes hidden = false to the 24 actually-hidden rows (+ 1 clear btn).
  stats.writes = 0;
  run('');
  assert.equal(stats.writes, 24 + 1);
});

test('src/hud-session.js uses single-pass rangeByPeer snapshots, in-place reconcileChildren, and dirty-checked mic status writes', () => {
  const mainSrc = readFileSync(new URL('../src/hud-session.js', import.meta.url), 'utf8').replace(
    /^ {2}/gm,
    '',
  );
  const rosterUiSrc = readFileSync(
    new URL('../src/hud-roster-ui.js', import.meta.url),
    'utf8',
  ).replace(/^ {2}/gm, '');

  const syncGroupsFn = rosterUiSrc.match(
    /function syncRosterGroups\(\{ rangeByPeer = null \} = \{\}\)\s*\{([\s\S]*?)\n\}/,
  );
  assert.ok(
    syncGroupsFn,
    'expected syncRosterGroups({ rangeByPeer = null } = {}) in src/hud-roster-ui.js',
  );
  assert.match(syncGroupsFn[1], /quantizeMetres:\s*true/);
  assert.match(syncGroupsFn[1], /reconcileChildren\(rosterEl, desired, doc\)/);
  assert.doesNotMatch(syncGroupsFn[1], /rosterEl\.replaceChildren\(/);
  assert.match(syncGroupsFn[1], /activeEl\.focus\(\{ preventScroll: true \}\)/);

  const indexHtml =
    readFileSync(new URL('../index.html', import.meta.url), 'utf8') +
    readFileSync(new URL('../src/hud-shell.js', import.meta.url), 'utf8') +
    readFileSync(new URL('../src/hud-room-switcher.js', import.meta.url), 'utf8');
  assert.match(
    indexHtml,
    /<div\s+id="roster"\s+role="region"\s+aria-label="Visitors in the district"\s+data-i18n-aria-label="hud\.rosterAria"><\/div>/,
    'expected #roster to be a semantic role="region" container in index.html',
  );
  assert.match(
    rosterUiSrc,
    /rosterInRangeHeading\s*=\s*doc\.createElement\('h2'\)/,
    'expected rosterInRangeHeading to be an <h2> element',
  );
  assert.match(
    rosterUiSrc,
    /rosterOutOfRangeHeading\s*=\s*doc\.createElement\('h2'\)/,
    'expected rosterOutOfRangeHeading to be an <h2> element',
  );
  assert.match(
    rosterUiSrc,
    /rosterInRangeList\.setAttribute\('aria-labelledby', rosterInRangeHeading\.id\)/,
    'expected rosterInRangeList to reference rosterInRangeHeading via aria-labelledby',
  );
  assert.match(
    rosterUiSrc,
    /rosterOutOfRangeList\.setAttribute\('aria-labelledby', rosterOutOfRangeHeading\.id\)/,
    'expected rosterOutOfRangeList to reference rosterOutOfRangeHeading via aria-labelledby',
  );
  assert.doesNotMatch(
    rosterUiSrc,
    /roster(?:InRange|OutOfRange)Heading\.setAttribute\('role',\s*'presentation'\)/,
    'roster group headings must not use role="presentation"',
  );

  const syncSnapshotFn = rosterUiSrc.match(
    /function syncRosterVoiceRangeSnapshot\([^)]*\)\s*\{([\s\S]*?)\n\}/,
  );
  assert.ok(syncSnapshotFn, 'expected syncRosterVoiceRangeSnapshot in src/hud-roster-ui.js');
  assert.match(syncSnapshotFn[1], /const rangeByPeer = new Map\(\);/);
  assert.match(syncSnapshotFn[1], /activeVoiceRangeSnapshot = rangeByPeer;/);
  assert.match(syncSnapshotFn[1], /finally\s*\{\s*activeVoiceRangeSnapshot = null;\s*\}/);
  assert.match(syncSnapshotFn[1], /syncRosterGroups\(\{ rangeByPeer \}\);/);
  assert.match(syncSnapshotFn[1], /onRenderMicStatus\(\{ announce: false, inRangeCount \}\);/);

  const snapshotAssignments = rosterUiSrc.match(/activeVoiceRangeSnapshot = rangeByPeer;/g) ?? [];
  assert.equal(
    snapshotAssignments.length,
    1,
    'expected only one activeVoiceRangeSnapshot = rangeByPeer assignment in src/hud-roster-ui.js',
  );
  const snapshotResets =
    rosterUiSrc.match(/finally\s*\{\s*activeVoiceRangeSnapshot = null;\s*\}/g) ?? [];
  assert.equal(
    snapshotResets.length,
    1,
    'expected only one finally { activeVoiceRangeSnapshot = null; } guard in src/hud-roster-ui.js',
  );

  const closedSyncFn = mainSrc.match(/function syncClosedRosterVoiceRange\(\)\s*\{([\s\S]*?)\n\}/);
  assert.ok(closedSyncFn, 'expected syncClosedRosterVoiceRange in src/hud-session.js');
  assert.match(closedSyncFn[1], /renderMicStatus\(\{ announce: false, inRangeCount \}\);/);

  const refreshFn = mainSrc.match(/function refreshRosterAreas\(\)\s*\{([\s\S]*?)\n\}/);
  assert.ok(refreshFn, 'expected refreshRosterAreas in src/hud-session.js');
  assert.match(refreshFn[1], /syncClosedRosterVoiceRange\(\);/);
  assert.match(refreshFn[1], /rosterUi\.refreshAreas\(/);

  const micFn = mainSrc.match(
    /function renderMicStatus\(\{ announce = true, inRangeCount = undefined \} = \{\}\)\s*\{([\s\S]*?)\n\}/,
  );
  assert.ok(micFn, 'expected renderMicStatus with inRangeCount option in src/hud-session.js');
  assert.match(micFn[1], /setMicStatusText\(/);
});

test('syncRosterRowVoiceState and syncRosterRowRange isolate meeting-spot participants from nearby passersby', () => {
  setLocale('en');
  const consejo = spots.find((spot) => spot.id === 'meeting-consejo');
  assert.ok(consejo);

  const stats = { reads: 0, writes: 0 };
  const self = {
    id: 'self',
    name: 'Miguel',
    x: consejo.x - 5,
    north: consejo.north,
    floor: consejo.floor,
  };
  const sameZonePeer = {
    id: 'p-in',
    name: 'Elena',
    x: consejo.x + 5,
    north: consejo.north,
    floor: consejo.floor,
    mic: true,
    speaking: true,
  };
  const outsidePeer = {
    id: 'p-out',
    name: 'Diego',
    x: consejo.x - 7.2,
    north: consejo.north,
    floor: consejo.floor,
    mic: true,
    speaking: true,
  };
  const blockedPeers = new Set();
  const voice = { isPeerMuted: () => false };

  const inRow = createRosterRowMock(sameZonePeer, stats);
  const inVoice = syncRosterRowVoiceState({
    row: inRow,
    player: sameZonePeer,
    self,
    blockedPeers,
    voice,
    t: realT,
  });
  const inRange = syncRosterRowRange({
    row: inRow,
    player: sameZonePeer,
    self,
    blockedPeers,
    t: realT,
    locale: 'en',
  });
  assert.equal(inVoice.inRange, true);
  assert.equal(inVoice.outOfRangeSpeaking, false);
  assert.equal(inRange.tier, 'full');
  assert.equal(inRow.item._rawDataset.voiceRange, 'full');

  const outRow = createRosterRowMock(outsidePeer, stats);
  const outVoice = syncRosterRowVoiceState({
    row: outRow,
    player: outsidePeer,
    self,
    blockedPeers,
    voice,
    t: realT,
  });
  const outRange = syncRosterRowRange({
    row: outRow,
    player: outsidePeer,
    self,
    blockedPeers,
    t: realT,
    locale: 'en',
  });
  assert.equal(outVoice.inRange, false);
  assert.equal(outVoice.outOfRangeSpeaking, true);
  assert.equal(outRange.tier, 'out');
  assert.equal(outRow.item._rawDataset.voiceRange, 'out');
});

test('syncChatScopeControls skips redundant DOM writes on unchanged ticks, guards hidden chat, and refreshes on count, scope, DM, private zone, or locale changes', () => {
  setLocale('en');
  const stats = { reads: 0, writes: 0 };
  const chatScopeBar = createTrackedElement('div', stats);
  const chatScopeRoomBtn = createTrackedElement('button', stats);
  const chatScopeNearbyBtn = createTrackedElement('button', stats);
  const state = createChatScopeRenderState();
  const consejo = spots.find((spot) => spot.id === 'meeting-consejo');
  assert.ok(consejo);

  let tCalls = 0;
  const countedT = (key, vars) => {
    tCalls += 1;
    return realT(key, vars);
  };

  let countGetterCalls = 0;
  const run = (overrides = {}) =>
    syncChatScopeControls({
      state,
      chatBodyHidden: false,
      chatScopeBar,
      chatScopeRoomBtn,
      chatScopeNearbyBtn,
      dmActive: false,
      isNearby: false,
      nearbyCount: 2,
      privateZone: null,
      localizeSpot: (spot) => ({ name: spot.name }),
      locale: 'en:1:1',
      t: countedT,
      silentMetres: 26,
      ...overrides,
    });

  // Initial render writes hidden, 2x aria-pressed, 2x textContent, and nearby aria-label (6 writes).
  assert.equal(run(), true);
  assert.equal(stats.writes, 6);
  assert.equal(chatScopeBar._rawHidden(), false);
  assert.equal(chatScopeRoomBtn._rawAttrs.get('aria-pressed'), 'true');
  assert.equal(chatScopeNearbyBtn._rawAttrs.get('aria-pressed'), 'false');
  assert.equal(chatScopeRoomBtn.textContent, realT('chat.scopeRoom'));
  assert.equal(chatScopeNearbyBtn.textContent, realT('chat.scopeNearby', { count: 2 }));
  assert.equal(
    chatScopeNearbyBtn._rawAttrs.get('aria-label'),
    realT('chat.scopeNearbyAria', { count: 2, metres: 26 }),
  );
  assert.ok(
    chatScopeNearbyBtn._rawAttrs.get('aria-label').startsWith(chatScopeNearbyBtn.textContent),
    'EN Nearby aria-label must start with its exact visible label',
  );

  // Unchanged steady-state movement ticks perform 0 DOM writes and 0 t() calls.
  stats.writes = 0;
  tCalls = 0;
  for (let i = 0; i < 22; i++) {
    assert.equal(run(), false);
  }
  assert.equal(stats.writes, 0, 'unchanged ticks must perform 0 DOM writes');
  assert.equal(tCalls, 0, 'unchanged ticks must perform 0 t() calls');

  // Count-only change writes only nearby textContent and aria-label (2 writes).
  stats.writes = 0;
  tCalls = 0;
  assert.equal(run({ nearbyCount: 3 }), true);
  assert.equal(stats.writes, 2);
  assert.equal(chatScopeNearbyBtn.textContent, realT('chat.scopeNearby', { count: 3 }));
  assert.equal(
    chatScopeNearbyBtn._rawAttrs.get('aria-label'),
    realT('chat.scopeNearbyAria', { count: 3, metres: 26 }),
  );

  // Scope-only toggle writes only aria-pressed on both buttons (2 writes, 0 t() calls).
  stats.writes = 0;
  tCalls = 0;
  assert.equal(run({ nearbyCount: 3, isNearby: true }), true);
  assert.equal(stats.writes, 2);
  assert.equal(tCalls, 0);
  assert.equal(chatScopeRoomBtn._rawAttrs.get('aria-pressed'), 'false');
  assert.equal(chatScopeNearbyBtn._rawAttrs.get('aria-pressed'), 'true');

  // DM-only toggle writes only chatScopeBar.hidden (1 write, 0 t() calls).
  stats.writes = 0;
  tCalls = 0;
  assert.equal(run({ nearbyCount: 3, isNearby: true, dmActive: true }), true);
  assert.equal(stats.writes, 1);
  assert.equal(tCalls, 0);
  assert.equal(chatScopeBar._rawHidden(), true);

  // Entering a private zone updates nearby button text and aria-label to private zone copy.
  stats.writes = 0;
  tCalls = 0;
  assert.equal(
    run({ nearbyCount: 3, isNearby: true, dmActive: false, privateZone: consejo }),
    true,
  );
  assert.equal(stats.writes, 3); // chatScopeBar.hidden + textContent + aria-label
  assert.equal(chatScopeNearbyBtn.textContent, realT('chat.scopePrivate', { count: 3 }));
  assert.equal(
    chatScopeNearbyBtn._rawAttrs.get('aria-label'),
    realT('chat.scopePrivateAria', { count: 3, name: consejo.name }),
  );
  assert.ok(
    chatScopeNearbyBtn._rawAttrs.get('aria-label').startsWith(chatScopeNearbyBtn.textContent),
    'EN Private aria-label must start with its exact visible label',
  );

  // Locale change refreshes room label and nearby/private labels.
  stats.writes = 0;
  tCalls = 0;
  setLocale('ko');
  assert.equal(
    run({
      nearbyCount: 3,
      isNearby: true,
      dmActive: false,
      privateZone: consejo,
      locale: 'ko:1:1',
    }),
    true,
  );
  assert.equal(stats.writes, 3); // room textContent + nearby textContent + nearby aria-label
  assert.equal(chatScopeRoomBtn.textContent, realT('chat.scopeRoom'));
  assert.ok(
    chatScopeNearbyBtn._rawAttrs.get('aria-label').startsWith(chatScopeNearbyBtn.textContent),
    'KO Private aria-label must start with its exact visible label',
  );
  setLocale('en');

  // While chat is hidden, calls perform 0 DOM writes, 0 t() calls, and skip lazy count evaluation.
  stats.writes = 0;
  tCalls = 0;
  countGetterCalls = 0;
  assert.equal(
    run({
      chatBodyHidden: true,
      nearbyCount: () => {
        countGetterCalls += 1;
        return 7;
      },
      locale: 'en:1:1',
      privateZone: null,
    }),
    false,
  );
  assert.equal(stats.writes, 0, 'hidden chat must skip DOM writes');
  assert.equal(tCalls, 0, 'hidden chat must skip t() calls');
  assert.equal(countGetterCalls, 0, 'hidden chat must skip lazy count getter');

  // Reopening chat immediately flushes changes that happened while hidden.
  stats.writes = 0;
  assert.equal(
    run({
      chatBodyHidden: false,
      nearbyCount: 7,
      isNearby: true,
      dmActive: false,
      privateZone: null,
      locale: 'en:1:1',
    }),
    true,
  );
  assert.equal(stats.writes, 3);
  assert.equal(chatScopeNearbyBtn.textContent, realT('chat.scopeNearby', { count: 7 }));
});

test('countVoiceRangePeers computes inRangeCount and nearbyChatCount in a single scan with blocked and quiet filtering', () => {
  const self = { id: 'self', x: 0, north: 0, floor: 0 };
  const nearActive = { id: 'p1', x: 2, north: 0, floor: 0, quietMode: false };
  const nearQuiet = { id: 'p2', x: 3, north: 0, floor: 0, quietMode: true };
  const nearBlocked = { id: 'p3', x: 1, north: 0, floor: 0, quietMode: false };
  const farActive = { id: 'p4', x: 60, north: 0, floor: 0, quietMode: false };

  let valuesCalls = 0;
  const peerList = [nearActive, nearQuiet, nearBlocked, farActive];
  const others = {
    values() {
      valuesCalls += 1;
      return peerList.values();
    },
  };
  const blockedPeers = new Set(['p3']);

  const counts = countVoiceRangePeers(self, others, { blockedPeers });
  assert.equal(valuesCalls, 1, 'countVoiceRangePeers must scan others exactly once');
  assert.deepEqual(counts, { inRangeCount: 2, nearbyChatCount: 1 });
});

test('src/hud-session.js dirty-checks renderChatScope and reuses single-pass voice range counts across callers', () => {
  const hudSrc = readFileSync(new URL('../src/hud-session.js', import.meta.url), 'utf8').replace(
    /^ {2}/gm,
    '',
  );
  const rosterUiSrc = readFileSync(
    new URL('../src/hud-roster-ui.js', import.meta.url),
    'utf8',
  ).replace(/^ {2}/gm, '');

  const renderScopeFn = hudSrc.match(
    /function renderChatScope\(\{ nearbyCount = undefined \} = \{\}\)\s*\{([\s\S]*?)\n\}/,
  );
  assert.ok(
    renderScopeFn,
    'expected renderChatScope({ nearbyCount = undefined } = {}) in src/hud-session.js',
  );
  assert.match(renderScopeFn[1], /if\s*\(!chatScopeBar \|\| chatBody\?\.hidden\)\s*return;/);
  assert.match(renderScopeFn[1], /syncChatScopeControls\(/);
  assert.match(renderScopeFn[1], /locale:\s*getRosterLocaleKey\(\)/);

  const syncSnapshotFn = rosterUiSrc.match(
    /function syncRosterVoiceRangeSnapshot\([^)]*\)\s*\{([\s\S]*?)\n\}/,
  );
  assert.ok(syncSnapshotFn, 'expected syncRosterVoiceRangeSnapshot in src/hud-roster-ui.js');
  assert.match(syncSnapshotFn[1], /onRenderChatScope\(\{\s*nearbyCount:\s*nearbyChatCount\s*\}\)/);
  assert.doesNotMatch(syncSnapshotFn[1], /renderChatScope\(\)/);

  const closedSyncFn = hudSrc.match(/function syncClosedRosterVoiceRange\(\)\s*\{([\s\S]*?)\n\}/);
  assert.ok(closedSyncFn, 'expected syncClosedRosterVoiceRange in src/hud-session.js');
  assert.match(
    closedSyncFn[1],
    /countVoiceRangePeers\(self,\s*others,\s*\{\s*blockedPeers,?\s*\}\)/,
  );
  assert.match(closedSyncFn[1], /renderChatScope\(\{\s*nearbyCount:\s*nearbyChatCount\s*\}\)/);
  assert.doesNotMatch(closedSyncFn[1], /renderChatScope\(\)/);

  const refreshFn = hudSrc.match(/function refreshRosterAreas\(\)\s*\{([\s\S]*?)\n\}/);
  assert.ok(refreshFn, 'expected refreshRosterAreas in src/hud-session.js');
  assert.match(refreshFn[1], /syncClosedRosterVoiceRange\(\);/);
  assert.match(refreshFn[1], /rosterUi\.refreshAreas\(/);
  assert.doesNotMatch(refreshFn[1], /renderChatScope\(\)/);

  const updatePresenceFn = hudSrc.match(
    /function updatePresence\(\{ syncMap = true, refreshExisting = false \} = \{\}\)\s*\{([\s\S]*?)\n\}/,
  );
  assert.ok(updatePresenceFn, 'expected updatePresence in src/hud-session.js');
  assert.match(updatePresenceFn[1], /syncClosedRosterVoiceRange\(\);/);
  assert.match(updatePresenceFn[1], /rosterUi\.syncPresence\(/);
  assert.doesNotMatch(updatePresenceFn[1], /renderChatScope\(\)/);

  const blockFn = hudSrc.match(/function setPeerBlocked\([^)]*\)\s*\{([\s\S]*?)\n\}/);
  assert.ok(blockFn, 'expected setPeerBlocked in src/hud-session.js');
  assert.match(blockFn[1], /countVoiceRangePeers\(self,\s*others,\s*\{\s*blockedPeers\s*\}\)/);
  assert.match(blockFn[1], /renderChatScope\(\{\s*nearbyCount:\s*counts\.nearbyChatCount\s*\}\)/);
  assert.match(
    blockFn[1],
    /renderMicStatus\(\{\s*announce:\s*false,\s*inRangeCount:\s*counts\.inRangeCount\s*\}\)/,
  );
  assert.doesNotMatch(blockFn[1], /renderChatScope\(\)/);
});

test('applySinglePeerPresenceUpdate updates, preserves on partial packets, and clears custom status fields', () => {
  const self = {
    id: 'self',
    name: 'Miguel',
    status: 'active',
    afk: false,
    statusText: '',
    statusEmoji: '',
  };
  const peer = {
    id: 'p1',
    name: 'Mateo',
    status: 'active',
    afk: false,
    statusText: '',
    statusEmoji: '',
  };
  const others = new Map([[peer.id, peer]]);
  const rosterRows = new Map([
    [self.id, { id: self.id }],
    [peer.id, { id: peer.id }],
  ]);
  const worldCalls = [];
  const world = {
    setLocalPresence: (p) =>
      worldCalls.push(['local', p.status, p.afk, p.statusEmoji, p.statusText]),
    setPresence: (id, s) =>
      worldCalls.push(['peer', id, s.status, s.afk, s.statusEmoji, s.statusText]),
  };
  const patched = [];
  let pickerCalls = 0;

  assert.equal(
    applySinglePeerPresenceUpdate({
      id: 'p1',
      status: 'busy',
      afk: false,
      statusEmoji: '📅',
      statusText: 'In a meeting',
      self,
      others,
      world,
      rosterRows,
      updateStatusPickerUI: () => {
        pickerCalls += 1;
      },
      updateRosterRowPresence: (row, player) =>
        patched.push([row.id, player.status, player.statusEmoji, player.statusText]),
    }),
    true,
  );
  assert.equal(peer.statusEmoji, '📅');
  assert.equal(peer.statusText, 'In a meeting');
  assert.equal(pickerCalls, 0);
  assert.deepEqual(worldCalls[0], ['peer', 'p1', 'busy', false, '📅', 'In a meeting']);

  // Omitting statusText/statusEmoji keeps existing custom status intact
  assert.equal(
    applySinglePeerPresenceUpdate({
      id: 'p1',
      status: 'away',
      afk: false,
      self,
      others,
      world,
      rosterRows,
      updateStatusPickerUI: () => {
        pickerCalls += 1;
      },
      updateRosterRowPresence: (row, player) =>
        patched.push([row.id, player.status, player.statusEmoji, player.statusText]),
    }),
    true,
  );
  assert.equal(peer.statusEmoji, '📅');
  assert.equal(peer.statusText, 'In a meeting');

  // Explicit empty strings clear custom status cleanly
  assert.equal(
    applySinglePeerPresenceUpdate({
      id: 'p1',
      status: 'away',
      afk: false,
      statusEmoji: '',
      statusText: '',
      self,
      others,
      world,
      rosterRows,
      updateStatusPickerUI: () => {
        pickerCalls += 1;
      },
      updateRosterRowPresence: (row, player) =>
        patched.push([row.id, player.status, player.statusEmoji, player.statusText]),
    }),
    true,
  );
  assert.equal(peer.statusEmoji, '');
  assert.equal(peer.statusText, '');
  assert.deepEqual(patched, [
    ['p1', 'busy', '📅', 'In a meeting'],
    ['p1', 'away', '📅', 'In a meeting'],
    ['p1', 'away', '', ''],
  ]);
});

test('countVoiceRangePeers hoists selfZone once per batch and skips zone scans on rangeByPeer hits', () => {
  const meetingZones = getPrivateVoiceZones(spots);
  let spotChecks = 0;
  const trackedZones = meetingZones.map((spot) => ({
    ...spot,
    get kind() {
      spotChecks += 1;
      return spot.kind;
    },
  }));

  const selfOutside = { id: 'self', x: 0, north: 0, floor: 0 };
  const others = new Map();
  for (let i = 0; i < 24; i++) {
    others.set(`p${i}`, {
      id: `p${i}`,
      name: `Peer ${i}`,
      x: i < 6 ? i + 1 : 30 + i,
      north: 0,
      floor: 0,
      quietMode: i % 2 === 0,
    });
  }

  spotChecks = 0;
  const counts = countVoiceRangePeers(selfOutside, others, { zones: trackedZones });
  assert.deepEqual(counts, countVoiceRangePeers(selfOutside, others));
  assert.equal(counts.inRangeCount, 6);
  assert.equal(counts.nearbyChatCount, 3);
  assert.equal(
    spotChecks,
    (1 + others.size) * meetingZones.length,
    'expected 1 self scan + 24 peer scans = 50 spot checks',
  );

  // Full rangeByPeer cache skips zone resolution entirely.
  const rangeByPeer = new Map();
  for (const peer of others.values()) {
    rangeByPeer.set(peer.id, { inRange: peer.x < 10 });
  }
  spotChecks = 0;
  const cachedCounts = countVoiceRangePeers(selfOutside, others, {
    rangeByPeer,
    zones: trackedZones,
  });
  assert.deepEqual(cachedCounts, { inRangeCount: 6, nearbyChatCount: 3 });
  assert.equal(spotChecks, 0);

  // Verify syncRosterVoiceRangeSnapshot hoists selfZone before iterating peers.
  const rosterUiSrc = readFileSync(
    new URL('../src/hud-roster-ui.js', import.meta.url),
    'utf8',
  ).replace(/^ {2}/gm, '');
  const syncSnapshotFn = rosterUiSrc.match(
    /function syncRosterVoiceRangeSnapshot\([^)]*\)\s*\{([\s\S]*?)\n\}/,
  );
  assert.ok(syncSnapshotFn);
  assert.match(syncSnapshotFn[1], /resolvePrivateVoiceZone\(self,\s*DEFAULT_PRIVATE_VOICE_ZONES\)/);
  assert.match(syncSnapshotFn[1], /computePeerVoiceRange\(self,\s*player,\s*rangeOpts\)/);
});

test('src/hud-session.js gates updatePresence roster DOM rebuilds behind presenceCard?.open and flushes deferred updates in onOpen', () => {
  const hudSrc = readFileSync(new URL('../src/hud-session.js', import.meta.url), 'utf8');

  assert.match(
    hudSrc,
    /let rosterAreasDirty = false;\n {2}let rosterPresenceDirty = false;\n {2}let rosterRefreshExistingDirty = false;/,
    'expected rosterPresenceDirty and rosterRefreshExistingDirty beside rosterAreasDirty',
  );
  assert.match(
    hudSrc,
    /rosterAreasDirty = false;\n {4}rosterPresenceDirty = false;\n {4}rosterRefreshExistingDirty = false;/,
    'expected session teardown to reset rosterPresenceDirty and rosterRefreshExistingDirty',
  );

  const flushFn = hudSrc.match(/function flushPendingRosterSync\(\)\s*\{([\s\S]*?)\n {2}\}/);
  assert.ok(flushFn, 'expected flushPendingRosterSync in src/hud-session.js');
  const flushBody = flushFn[1];
  const presenceDirtyIdx = flushBody.indexOf('if (rosterPresenceDirty)');
  const areasDirtyIdx = flushBody.indexOf('else if (rosterAreasDirty)');
  assert.ok(
    presenceDirtyIdx !== -1 && areasDirtyIdx !== -1 && presenceDirtyIdx < areasDirtyIdx,
    'expected flushPendingRosterSync to check rosterPresenceDirty before rosterAreasDirty',
  );
  assert.match(
    flushBody,
    /const refreshExisting = rosterRefreshExistingDirty \|\| rosterAreasDirty;/,
  );
  assert.match(flushBody, /rosterPresenceDirty = false;/);
  assert.match(flushBody, /rosterAreasDirty = false;/);
  assert.match(flushBody, /rosterRefreshExistingDirty = false;/);
  assert.match(flushBody, /updatePresence\(\{\s*syncMap:\s*false,\s*refreshExisting\s*\}\);/);

  const presenceOverlay = hudSrc.match(
    /overlayManager\.register\('room-switcher',\s*\{([\s\S]*?)\n {2}\}\);/,
  );
  assert.ok(presenceOverlay, 'expected room-switcher overlay registration in src/hud-session.js');
  assert.match(presenceOverlay[1], /flushPendingRosterSync\(\);/);

  const updatePresenceFn = hudSrc.match(
    /function updatePresence\(\{ syncMap = true, refreshExisting = false \} = \{\}\)\s*\{([\s\S]*?)\n {2}\}/,
  );
  assert.ok(updatePresenceFn, 'expected updatePresence in src/hud-session.js');
  const body = updatePresenceFn[1];

  const fastPathIdx = body.indexOf('if (!presenceCard?.open || !rosterUi)');
  const syncPresenceIdx = body.indexOf('rosterUi.syncPresence(');
  assert.ok(
    fastPathIdx !== -1,
    'expected !presenceCard?.open || !rosterUi fast path in updatePresence',
  );
  assert.ok(
    fastPathIdx < syncPresenceIdx,
    'expected !presenceCard?.open || !rosterUi early return before rosterUi.syncPresence',
  );

  const closedSyncFn = hudSrc.match(
    /function syncClosedRosterVoiceRange\(\)\s*\{([\s\S]*?)\n {2}\}/,
  );
  assert.ok(closedSyncFn, 'expected syncClosedRosterVoiceRange in src/hud-session.js');
  assert.match(
    closedSyncFn[1],
    /countVoiceRangePeers\(self,\s*others,\s*\{\s*blockedPeers,?\s*\}\)/,
  );
  assert.match(closedSyncFn[1], /renderChatScope\(\{\s*nearbyCount:\s*nearbyChatCount\s*\}\)/);
  assert.match(closedSyncFn[1], /renderMicStatus\(\{\s*announce:\s*false,\s*inRangeCount\s*\}\)/);

  const fastPathBlock = body.slice(fastPathIdx, syncPresenceIdx);
  assert.match(fastPathBlock, /rosterPresenceDirty = true;/);
  assert.match(
    fastPathBlock,
    /rosterRefreshExistingDirty = rosterRefreshExistingDirty \|\| refreshExisting;/,
  );
  assert.match(fastPathBlock, /soloBannerController\.syncPresence\(others\.size\);/);
  assert.match(fastPathBlock, /syncClosedRosterVoiceRange\(\);/);
  assert.match(fastPathBlock, /if \(isMentionPopoverOpen\(\)\) updateMentionAutocomplete\(\);/);
  assert.match(fastPathBlock, /syncOpenVisitorCard\(\);/);
  assert.match(
    fastPathBlock,
    /if \(activeSpeakerHud\.needsRangeSync\(\)\)\s*\{\s*activeSpeakerHud\.sync\(\);\s*\}/,
  );
  assert.match(fastPathBlock, /if \(syncMap\) districtMap\?\.syncVisitors\(\);/);
  assert.match(fastPathBlock, /return;/);
});

test('updatePresence closed-drawer fast path skips hidden DOM work and flushes membership, reconnect, movement, and locale changes on open', () => {
  const hudSrc = readFileSync(new URL('../src/hud-session.js', import.meta.url), 'utf8');
  const rosterUiSrc = readFileSync(new URL('../src/hud-roster-ui.js', import.meta.url), 'utf8');
  const closedSyncMatch = hudSrc.match(
    /function syncClosedRosterVoiceRange\(\)\s*\{[\s\S]*?\n {2}\}/,
  );
  const flushMatch = hudSrc.match(/function flushPendingRosterSync\(\)\s*\{[\s\S]*?\n {2}\}/);
  const updatePresenceMatch = hudSrc.match(
    /function updatePresence\(\{ syncMap = true, refreshExisting = false \} = \{\}\)\s*\{[\s\S]*?\n {2}\}/,
  );
  const syncPresenceMatch = rosterUiSrc.match(
    /function syncPresence\(\{[\s\S]*?\}\s*=\s*\{\}\)\s*\{[\s\S]*?\n {2}\}/,
  );
  const onOpenMatch = hudSrc.match(
    /overlayManager\.register\('room-switcher',\s*\{[\s\S]*?onOpen:\s*(\(\)\s*=>\s*\{[\s\S]*?\n {4}\}),/,
  );
  assert.ok(closedSyncMatch, 'expected syncClosedRosterVoiceRange source');
  assert.ok(flushMatch, 'expected flushPendingRosterSync source');
  assert.ok(updatePresenceMatch, 'expected updatePresence source');
  assert.ok(syncPresenceMatch, 'expected syncPresence source');
  assert.ok(onOpenMatch, 'expected room-switcher onOpen source');

  const self = { id: 'self', name: 'Miguel', x: 0, north: 0, floor: 0, color: '#ffffff' };
  const p1 = {
    id: 'p1',
    name: 'Elena',
    x: 2,
    north: 0,
    floor: 0,
    color: '#45e3ce',
    quietMode: false,
  };
  const p2 = {
    id: 'p2',
    name: 'Diego',
    x: 40,
    north: 0,
    floor: 0,
    color: '#e879f9',
    quietMode: false,
  };
  const others = new Map([
    [p1.id, p1],
    [p2.id, p2],
  ]);
  const blockedPeers = new Set();
  const rosterRows = new Map();
  const presenceCard = { open: false };
  const presence = { textContent: '' };
  const presenceLabel = { textContent: '' };
  const chatScopeBar = {};
  const chatBody = { hidden: true };

  let currentLocale = 'en:1:1';
  let micState = 'off';
  let mentionOpen = false;
  let speakerNeedsRangeSync = false;

  const calls = {
    statusPicker: 0,
    handBadge: 0,
    soloBanner: [],
    countVoiceRange: 0,
    chatScope: [],
    micStatus: [],
    mention: 0,
    visitorCard: 0,
    speakerSync: 0,
    mapSync: 0,
    visitorRow: [],
    snapshot: 0,
    rowArea: [],
    rowVoice: [],
    rowPresence: [],
    rowRange: [],
    refreshAreas: 0,
    clearedTimers: 0,
  };

  const makeHarness = new Function(
    'deps',
    `
      let {
        self, others, blockedPeers, rosterRows, presenceCard, presence, presenceLabel,
        chatScopeBar, chatBody, calls, countVoiceRangePeers, t,
        getLocaleKey, getMicState, isMentionPopoverOpen, getSpeakerNeedsRangeSync,
      } = deps;
      let rosterRefreshTimer = null;
      let rosterAreasDirty = false;
      let rosterPresenceDirty = false;
      let rosterRefreshExistingDirty = false;
      let lastRosterLocale = null;
      const clearTimeout = () => { calls.clearedTimers += 1; };
      const getRosterLocaleKey = () => getLocaleKey();
      const updateStatusPickerUI = () => { calls.statusPicker += 1; };
      const updatePresenceHandBadge = () => { calls.handBadge += 1; };
      const soloBannerController = { syncPresence: (n) => calls.soloBanner.push(n) };
      const renderChatScope = (opts) => calls.chatScope.push(opts);
      const renderMicStatus = (opts) => calls.micStatus.push(opts);
      const updateMentionAutocomplete = () => { calls.mention += 1; };
      const syncOpenVisitorCard = () => { calls.visitorCard += 1; };
      const activeSpeakerHud = {
        needsRangeSync: () => getSpeakerNeedsRangeSync(),
        sync: () => { calls.speakerSync += 1; },
      };
      const districtMap = { syncVisitors: () => { calls.mapSync += 1; } };
      const visitorRow = (player, own) => {
        calls.visitorRow.push([player.id, own]);
        return {
          id: player.id,
          nameEl: { textContent: player.name },
          dot: { style: { setProperty() {} } },
          item: { removed: false, remove() { this.removed = true; } },
        };
      };
      const getSelf = () => self;
      const getOthers = () => others;
      const updateRowArea = (player, own) => calls.rowArea.push([player.id, own]);
      const updateRowVoice = (_row, player) => calls.rowVoice.push(player.id);
      const updateRowPresence = (_row, player) => calls.rowPresence.push(player.id);
      const updateRowRange = (_row, player, range) => calls.rowRange.push([player.id, range.inRange]);
      const refreshRosterAreas = () => { calls.refreshAreas += 1; };
      const ensureHudRoomSwitcher = () => Promise.resolve(null);
      const startOccupancyPolling = () => {};
      const syncRosterVoiceRangeSnapshot = ({ onPeer, afterPeers, afterGroups, afterChatScope } = {}) => {
        calls.snapshot += 1;
        for (const player of others.values()) {
          const range = { inRange: Math.hypot(player.x - self.x, player.north - self.north) <= 26 };
          onPeer?.(player, range);
        }
        afterPeers?.();
        afterGroups?.();
        afterChatScope?.();
      };
      ${syncPresenceMatch[0]}
      const rosterUi = { syncPresence };
      const trackedCountVoiceRangePeers = (...args) => {
        calls.countVoiceRange += 1;
        return countVoiceRangePeers(...args);
      };
      let micState = getMicState();
      const syncEnv = () => { micState = getMicState(); };
      ${closedSyncMatch[0].replace('countVoiceRangePeers(', 'trackedCountVoiceRangePeers(')}
      ${flushMatch[0]}
      ${updatePresenceMatch[0]}
      const onOpen = ${onOpenMatch[1]};
      return {
        updatePresence: (opts) => { syncEnv(); return updatePresence(opts); },
        onOpen: () => { syncEnv(); return onOpen(); },
        setAreasDirty: (v) => { rosterAreasDirty = v; },
        setRefreshTimer: (v) => { rosterRefreshTimer = v; },
        getFlags: () => ({
          rosterAreasDirty,
          rosterPresenceDirty,
          rosterRefreshExistingDirty,
          lastRosterLocale,
          rosterRefreshTimer,
        }),
      };
    `,
  );

  const harness = makeHarness({
    self,
    others,
    blockedPeers,
    rosterRows,
    presenceCard,
    presence,
    presenceLabel,
    chatScopeBar,
    chatBody,
    calls,
    countVoiceRangePeers,
    t: realT,
    getLocaleKey: () => currentLocale,
    getMicState: () => micState,
    isMentionPopoverOpen: () => mentionOpen,
    getSpeakerNeedsRangeSync: () => speakerNeedsRangeSync,
  });

  // 1. Closed drawer with chat hidden and mic off: 0 hidden DOM/snapshot/count work.
  harness.updatePresence();
  assert.equal(presence.textContent, '3');
  assert.equal(calls.statusPicker, 1);
  assert.equal(calls.handBadge, 1);
  assert.deepEqual(calls.soloBanner, [2]);
  assert.equal(calls.countVoiceRange, 0);
  assert.equal(calls.visitorRow.length, 0);
  assert.equal(calls.snapshot, 0);
  assert.equal(rosterRows.size, 0);
  assert.equal(calls.mapSync, 1);
  assert.equal(harness.getFlags().rosterPresenceDirty, true);
  assert.equal(harness.getFlags().lastRosterLocale, null);

  // 2. Closed drawer with chat visible + mic on + mention open + active speaker needing sync:
  // updates visible badges via countVoiceRangePeers without building rosterRows.
  chatBody.hidden = false;
  micState = 'on';
  mentionOpen = true;
  speakerNeedsRangeSync = true;
  harness.updatePresence({ syncMap: false });
  assert.equal(calls.countVoiceRange, 1);
  assert.deepEqual(calls.chatScope, [{ nearbyCount: 1 }]);
  assert.deepEqual(calls.micStatus, [{ announce: false, inRangeCount: 1 }]);
  assert.equal(calls.mention, 1);
  assert.equal(calls.speakerSync, 1);
  assert.equal(calls.visitorRow.length, 0);
  assert.equal(calls.snapshot, 0);
  assert.equal(calls.mapSync, 1);

  // 3. Open drawer: flushes deferred rebuild once with syncMap: false, creating rows for self + p1 + p2.
  presenceCard.open = true;
  harness.setRefreshTimer(123);
  harness.onOpen();
  assert.equal(calls.clearedTimers, 1);
  assert.equal(calls.snapshot, 1);
  assert.equal(calls.mapSync, 1, 'onOpen flush must pass syncMap: false');
  assert.deepEqual(Array.from(rosterRows.keys()), ['self', 'p1', 'p2']);
  assert.equal(harness.getFlags().rosterPresenceDirty, false);
  assert.equal(harness.getFlags().lastRosterLocale, 'en:1:1');

  // 4. Close drawer, peer p2 leaves, peer p3 joins, p1 moves out of range, reconnect + locale change happen.
  presenceCard.open = false;
  chatBody.hidden = true;
  micState = 'off';
  const p2Row = rosterRows.get('p2');
  others.delete('p2');
  p1.x = 50;
  const p3 = {
    id: 'p3',
    name: 'Sofía',
    x: 3,
    north: 0,
    floor: 0,
    color: '#fbbf24',
    quietMode: false,
  };
  others.set(p3.id, p3);
  harness.setAreasDirty(true);
  harness.updatePresence({ refreshExisting: true });
  currentLocale = 'ko:1:1';
  harness.updatePresence({ syncMap: false });

  assert.equal(calls.snapshot, 1, 'closed updates must not run syncRosterVoiceRangeSnapshot');
  assert.equal(p2Row.item.removed, false, 'closed leave must defer row removal until open');
  assert.equal(harness.getFlags().rosterRefreshExistingDirty, true);
  assert.equal(
    harness.getFlags().lastRosterLocale,
    'en:1:1',
    'locale key must not advance while closed',
  );

  // 5. Reopen drawer: single flush removes p2, adds p3, refreshes self + p1 (including range), and updates locale.
  calls.rowRange.length = 0;
  calls.rowArea.length = 0;
  presenceCard.open = true;
  harness.onOpen();
  assert.equal(calls.snapshot, 2);
  assert.equal(
    calls.refreshAreas,
    0,
    'onOpen must not also run refreshRosterAreas when flushing presence',
  );
  assert.equal(p2Row.item.removed, true);
  assert.deepEqual(Array.from(rosterRows.keys()), ['self', 'p1', 'p3']);
  assert.deepEqual(
    calls.rowRange,
    [['p1', false]],
    'existing peer p1 must refresh moved range in the same pass',
  );
  assert.equal(harness.getFlags().rosterPresenceDirty, false);
  assert.equal(harness.getFlags().rosterAreasDirty, false);
  assert.equal(harness.getFlags().rosterRefreshExistingDirty, false);
  assert.equal(harness.getFlags().lastRosterLocale, 'ko:1:1');
});
