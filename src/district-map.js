import {
  alebrijes,
  allTransitPlatforms,
  canStand,
  events,
  findStandableOffset,
  floorAt,
  npcs,
  regionAt,
  spots,
} from '../shared/navigation.js';
import { isEnclosedLocation } from '../shared/navigation-shared.js';
import { projectVisitorAvailability, resolveEffectivePresence } from '../shared/presence.js';

export { mountDistrictMapModal } from './district-map-modal.js';

import {
  buildElevationMapGeometry,
  classifyElevationTier,
  ELEVATION_TIERS,
  matchesElevationTier,
  renderElevationMapPaths,
  syncElevationMapPathStates,
  VALID_ELEVATION_TIERS,
} from './district-map-elevation.js';
import {
  createBackgroundInertController,
  findAdjacentEntry,
  isFocusableElement,
  reconcileChildren,
  resolveTablistNavigationIndex,
  setElementDisabled,
  setElementHidden,
  syncTabElementState,
  wireFocusTrap,
} from './focus.js';
import {
  getLocale,
  hasDistrictKoData,
  hasLocaleData,
  hasNpcDialogue,
  loadAllLocaleData,
  loadDistrictKo,
  loadNpcDialogue,
  localizeAlebrije,
  localizeEvent,
  localizeNpc,
  localizeRegion,
  localizeSpot,
  localizeStation,
  t,
} from './i18n-core.js';
import {
  buildResidentDistrictOptions,
  districtOf,
  groupByDistrict,
  nearestTransitPlatform,
  resolveResidentParentDistrict,
  spotCategory,
} from './journal.js';
import { getTransitLabelLayout } from './map-geometry.js';
import { createRemotePinCoalescer } from './minimap.js';
import { formatMinimapWaypointLabel } from './navigation-helpers.js';
import { isMusicalPerformer, resolveNpcSoundCategory } from './npc-performers.js';
import { syncPresenceBadge } from './presence.js';
import {
  matchesAlebrijeSearch,
  matchesEventSearch,
  matchesNpcSearch,
  matchesSpotSearch,
  matchesStationSearch,
  matchesVisitorSearch,
  normalizeSearchQuery,
  resolveJournalEmptyKey,
} from './search.js';
import { createSearchFieldController } from './search-field.js';

function localizedDistrict(rawDistrict) {
  return localizeRegion(rawDistrict).location || t('hud.brandTitle');
}

function localizedResidentNeighborhood(parentKey) {
  if (parentKey === 'East Hills') return t('map.neighborhoodEastHills');
  if (parentKey === 'West Hills') return t('map.neighborhoodWestHills');
  if (parentKey === 'West Cliffs') return t('map.neighborhoodWestCliffs');
  if (parentKey === 'Casa del Consejo') return t('map.neighborhoodCasaDelConsejo');
  return localizedDistrict(parentKey);
}

const NPC_QUOTE_CONTEXT_ENTRIES = [
  ['repeat', 'map.quoteTagRepeat'],
  ['district', 'map.quoteTagDistrict'],
  ['discovered', 'map.quoteTagDiscovered'],
  ['alebrije', 'map.quoteTagAlebrije'],
];

function collectNpcQuotes(loc) {
  const quotes = [];
  if (Array.isArray(loc?.lines)) {
    for (const line of loc.lines) {
      const text = typeof line === 'string' ? line.trim() : '';
      if (text) quotes.push({ text, tagKey: 'map.quoteTagCore' });
    }
  }
  const ctx = loc?.context;
  if (ctx && typeof ctx === 'object') {
    for (const [key, tagKey] of NPC_QUOTE_CONTEXT_ENTRIES) {
      const text = typeof ctx[key] === 'string' ? ctx[key].trim() : '';
      if (text) quotes.push({ text, tagKey });
    }
  }
  return quotes;
}

function localizedCategoryLabel(category) {
  return t(`map.category.${category}`);
}

function formatLocalizedElevation(floor) {
  const num = Number.isFinite(floor) ? floor : 0;
  const rounded = Math.abs(num) < 0.05 ? 0 : Math.round(num * 10) / 10;
  const sign = rounded > 0 ? '+' : '';
  return t('map.elevation', { value: `${sign}${rounded.toFixed(1)}` });
}

const DEFAULT_ALEBRIJE_COLOR_A = '#c4a8ff';
const DEFAULT_ALEBRIJE_COLOR_B = '#ffc174';

export function formatAlebrijeColor(value, fallback = DEFAULT_ALEBRIJE_COLOR_A) {
  if (typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 0xffffff) {
    return `#${Math.round(value).toString(16).padStart(6, '0')}`;
  }
  return fallback;
}

function syncAlebrijeSwatch(el, colA, colB) {
  const hexA = formatAlebrijeColor(colA, DEFAULT_ALEBRIJE_COLOR_A);
  const hexB = formatAlebrijeColor(colB, DEFAULT_ALEBRIJE_COLOR_B);
  if (el.dataset.colorA !== hexA) {
    el.dataset.colorA = hexA;
    if (typeof el.style?.setProperty === 'function') {
      el.style.setProperty('--swatch-a', hexA);
    } else if (el.style) {
      el.style['--swatch-a'] = hexA;
    }
  }
  if (el.dataset.colorB !== hexB) {
    el.dataset.colorB = hexB;
    if (typeof el.style?.setProperty === 'function') {
      el.style.setProperty('--swatch-b', hexB);
    } else if (el.style) {
      el.style['--swatch-b'] = hexB;
    }
  }
}

function formatLocalizedSkyAltitude(orbitFloor) {
  const num = Number.isFinite(orbitFloor) ? orbitFloor : 0;
  const rounded = Math.abs(num) < 0.05 ? 0 : Math.round(num * 10) / 10;
  return t('map.skyAltitude', { value: rounded.toFixed(1) });
}

function visitorPresenceInfo(player) {
  const effective = resolveEffectivePresence(player?.status, player?.afk);
  if (effective === 'busy') {
    return {
      effective,
      badgeText: t('presence.busy'),
      detailText: t('map.visitorStatusBusy'),
      detailTone: 'visitor-busy',
    };
  }
  if (effective === 'away') {
    return {
      effective,
      badgeText: t('presence.away'),
      detailText: t('map.visitorStatusAway'),
      detailTone: 'visitor-away',
    };
  }
  if (effective === 'afk') {
    return {
      effective,
      badgeText: t('presence.afk'),
      detailText: t('map.visitorStatusAfk'),
      detailTone: 'visitor-afk',
    };
  }
  return {
    effective: 'active',
    badgeText: '',
    detailText: t('map.visitorStatusActive'),
    detailTone: 'visitor',
  };
}

const SVG_NS = 'http://www.w3.org/2000/svg';
const MIN_ZOOM = 1;
const MAX_ZOOM = 6;
const PAN_STEP_RATIO = 0.2;
const PAN_BOUNDARY_EPS = 0.01;
const NPC_WAYPOINT_SVG_MOVE_EPS = 0.05;
const NPC_WAYPOINT_SVG_MOVE_EPS_SQ = NPC_WAYPOINT_SVG_MOVE_EPS * NPC_WAYPOINT_SVG_MOVE_EPS;
const PIN_VISIBILITY_MARGIN_RATIO = 0.08;
const PIN_OVERLAY_BUFFER_PX = 14;
const MIN_PIN_TARGET_PX = 24;
const MIN_PIN_TOUCH_TARGET_PX = 44;
const MIN_PIN_HIT_RADIUS = 11;
const LANDMARK_HIT_RADIUS = 11;
const NPC_HIT_RADIUS = 11;
const TRANSIT_HIT_RADIUS = 12;
const CO_LOCATED_LANDMARK_EPS = 0.01;
const LANDMARK_OFFSET_RADIUS = 4.5;
const WAYPOINT_REACH_DIST = 5.5;
const WAYPOINT_REACH_FLOOR = 3.2;
const CHARACTER_WAYPOINT_MOVE_EPS = 0.25;
const CHARACTER_SNAPSHOT_EPS = 0.005;
const CHARACTER_PIN_REFRESH_MS = 250;
const SELECTION_RETICLE_KINDS = new Set(['event', 'npc', 'alebrije']);

export function computeCoLocatedLandmarkOffsets(rawSpots) {
  const offsets = new Map();
  const nonStations = rawSpots.filter((s) => s.kind !== 'station');
  const visited = new Set();

  for (let i = 0; i < nonStations.length; i += 1) {
    if (visited.has(i)) continue;
    const seed = nonStations[i];
    const group = [seed];
    visited.add(i);
    for (let j = i + 1; j < nonStations.length; j += 1) {
      if (visited.has(j)) continue;
      const other = nonStations[j];
      if (Math.hypot(other.x - seed.x, other.north - seed.north) <= CO_LOCATED_LANDMARK_EPS) {
        visited.add(j);
        group.push(other);
      }
    }
    if (group.length <= 1) continue;
    group.sort((a, b) => {
      const floorDiff = (b.floor ?? 0) - (a.floor ?? 0);
      if (Math.abs(floorDiff) > 1e-6) return floorDiff;
      return String(a.id).localeCompare(String(b.id));
    });
    for (let idx = 0; idx < group.length; idx += 1) {
      const angle = -Math.PI * 0.75 + (idx * Math.PI * 2) / group.length;
      offsets.set(group[idx].id, {
        x: Number((Math.cos(angle) * LANDMARK_OFFSET_RADIUS).toFixed(2)),
        y: Number((Math.sin(angle) * LANDMARK_OFFSET_RADIUS).toFixed(2)),
      });
    }
  }

  return offsets;
}

function isAerialTarget(target) {
  return Boolean(target && (target.kind === 'alebrije' || Number.isFinite(target.orbitFloor)));
}

const ALEBRIJE_LOCAL_RADII = [0, 1.0, 1.5, 2.2, 3.0];
const ALEBRIJE_EXPAND_RADII = [4.5, 6.5, 9.0, 12.0, 16.0, 20.0, 24.0, 28.0, 32.0];

function isOutdoorGroundPoint(point) {
  if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.north)) return false;
  const floor = Number.isFinite(point.floor) ? point.floor : 0;
  const region = regionAt(point.x, point.north, floor);
  const regionName = region?.[0] ?? '';
  return !isEnclosedLocation({ regionName });
}

function collectAlebrijeProbeFloors(rawX, rawNorth, orbitFloor) {
  const probeY = Number.isFinite(orbitFloor) ? orbitFloor : 0;
  const upperFloor = floorAt(rawX, rawNorth, probeY);
  const zeroFloor = floorAt(rawX, rawNorth, 0);
  const probeFloors = [];
  if (Number.isFinite(upperFloor)) probeFloors.push(upperFloor);
  if (Number.isFinite(zeroFloor) && !probeFloors.some((f) => Math.abs(f - zeroFloor) < 0.5)) {
    probeFloors.push(zeroFloor);
  }
  if (probeFloors.length === 0) probeFloors.push(0);
  return probeFloors;
}

export function projectAlebrijeGroundPoint(rawX, rawNorth, orbitFloor = 0, fallback = null) {
  const probeFloors = collectAlebrijeProbeFloors(rawX, rawNorth, orbitFloor);

  for (const refFloor of probeFloors) {
    const candidate = findStandableOffset(rawX, rawNorth, refFloor, {
      radii: ALEBRIJE_LOCAL_RADII,
      angles: 16,
      maxFloorDelta: 1.5,
      prefer: isOutdoorGroundPoint,
    });
    if (isOutdoorGroundPoint(candidate)) {
      return {
        x: candidate.x,
        north: candidate.north,
        floor: candidate.floor,
        orbitFloor,
      };
    }
  }

  for (const refFloor of probeFloors) {
    const candidate = findStandableOffset(rawX, rawNorth, refFloor, {
      radii: ALEBRIJE_EXPAND_RADII,
      angles: 16,
      maxFloorDelta: 24,
      prefer: isOutdoorGroundPoint,
    });
    if (isOutdoorGroundPoint(candidate)) {
      return {
        x: candidate.x,
        north: candidate.north,
        floor: candidate.floor,
        orbitFloor,
      };
    }
  }

  if (
    fallback &&
    Number.isFinite(fallback.x) &&
    Number.isFinite(fallback.north) &&
    Number.isFinite(fallback.floor) &&
    canStand(fallback.x, fallback.north, fallback.floor) &&
    isOutdoorGroundPoint(fallback)
  ) {
    return {
      x: fallback.x,
      north: fallback.north,
      floor: fallback.floor,
      orbitFloor,
    };
  }
  return {
    x: rawX,
    north: rawNorth,
    floor: probeFloors[0],
    orbitFloor,
  };
}

export function resolveAlebrijeGroundPoint(alebrije) {
  const rawX = alebrije?.cx ?? 0;
  const rawNorth = -(alebrije?.cz ?? 0);
  const orbitFloor = alebrije?.cy ?? 0;
  return projectAlebrijeGroundPoint(rawX, rawNorth, orbitFloor);
}

export function resolveReturnFocusTarget(opener, activeElement, fallback) {
  const candidates = [opener, activeElement, fallback];
  for (const el of candidates) {
    if (!el || typeof el.focus !== 'function') continue;
    if (el === document.body || el === document.documentElement) continue;
    if (!document.contains(el)) continue;
    if (el.hasAttribute('disabled')) continue;
    if (el.closest('[hidden], [inert]')) continue;
    return el;
  }
  return null;
}

export function wireTablist(tablistEl, { tabs = null, onSelect = null } = {}) {
  const tabList = tabs ?? Array.from(tablistEl?.querySelectorAll?.('[role="tab"]') ?? []);

  function sync(activeTab) {
    for (const tab of tabList) {
      syncTabElementState(tab, tab === activeTab, { toggleActiveClass: false });
    }
  }

  function onKeyDown(e) {
    const target = e.target;
    const currentTab =
      target?.closest?.('[role="tab"]') ?? (tabList.includes(target) ? target : null);
    const idx = tabList.indexOf(currentTab);
    const nextIdx = resolveTablistNavigationIndex(e, idx, tabList.length);
    if (nextIdx === -1) return;

    e.preventDefault();
    const nextTab = tabList[nextIdx];
    sync(nextTab);
    onSelect?.(nextTab, nextIdx);
    nextTab.focus?.({ preventScroll: true });
  }

  tablistEl?.addEventListener?.('keydown', onKeyDown);
  return {
    sync,
    destroy: () => tablistEl?.removeEventListener?.('keydown', onKeyDown),
  };
}

function setTextIfChanged(el, value) {
  if (el.textContent !== value) el.textContent = value;
}

function setAttrIfChanged(el, name, value) {
  const str = String(value);
  if (el.getAttribute(name) !== str) el.setAttribute(name, str);
}

function svgEl(tag, attrs = {}) {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    el.setAttribute(k, String(v));
  }
  return el;
}

export function createDistrictMap({
  geometry = null,
  getSelf,
  getOthers,
  getNpcs = null,
  getNpcById = null,
  getAlebrijes = null,
  getAlebrijeById = null,
  projectAlebrijeGround = projectAlebrijeGroundPoint,
  isPeerBlocked = null,
  blockedPeers = null,
  discoveredSpots,
  triggeredEvents,
  metNpcs = new Set(),
  spottedAlebrijes = new Set(),
  onOpen,
  onClose,
  onWaypointReached,
  onWaypointChange = null,
  onTeleport,
  onCopyLandmarkLink = null,
  isFollowingVisitor = null,
  onToggleFollow = null,
  loadNpcDialogue: loadNpcDialogueFn = loadNpcDialogue,
  announcer = null,
}) {
  const isBlocked = (id) =>
    Boolean(
      id !== undefined &&
        id !== null &&
        ((typeof isPeerBlocked === 'function' && isPeerBlocked(id)) || blockedPeers?.has?.(id)),
    );
  const get = (id) => document.getElementById(id);
  const modal = get('district-map-modal');
  const backdrop = get('district-map-backdrop');
  const closeBtn = get('district-map-close');
  const mapStage = get('district-map-stage');
  const mapSvg = get('district-map-svg');
  const modalRegions = get('modal-map-regions');
  const modalTransitLayer = get('modal-map-transit');
  const modalLandmarksLayer = get('modal-map-landmarks');
  let modalClustersLayer = get('modal-map-clusters');
  const modalNpcsLayer = get('modal-map-npcs');
  const modalAlebrijesLayer = get('modal-map-alebrijes');
  const modalVisitorsLayer = get('modal-map-visitors');
  let modalSelectionLayer = get('modal-map-selection');
  const modalWaypointLayer = get('modal-map-waypoint');
  const modalSelfGroup = get('modal-map-self');
  const modalSelfArrow = modalSelfGroup?.querySelector('.self-arrow') ?? null;
  const filterBar = get('map-filter-bar');
  const elevationBar = get('map-elevation-bar');
  const elevationMyLevelBtn = get('map-elevation-my-level');
  const elevationStatusEl = get('map-elevation-status');
  const elevationSearchHint = get('map-elevation-search-hint');
  const elevationSearchHintText = get('map-elevation-search-hint-text');
  const elevationShowAllBtn = get('map-elevation-show-all');
  const panNorthBtn = get('map-pan-north');
  const panSouthBtn = get('map-pan-south');
  const panWestBtn = get('map-pan-west');
  const panEastBtn = get('map-pan-east');
  const zoomInBtn = get('map-zoom-in');
  const zoomOutBtn = get('map-zoom-out');
  const zoomResetBtn = get('map-zoom-reset');
  const zoomControls = mapStage?.querySelector?.('.map-zoom-controls') ?? null;
  const pinPicker = get('map-pin-picker');
  const pinPickerTitle = get('map-pin-picker-title');
  const pinPickerCloseBtn = get('map-pin-picker-close');
  const pinPickerList = get('map-pin-picker-list');
  const detailCard = get('map-detail-card');
  const detailTitle = get('map-detail-title');
  const detailMeta = get('map-detail-meta');
  const detailExtra = get('map-detail-extra');
  const detailQuoteStepper = get('map-detail-quote-stepper');
  const detailQuoteTag = get('map-detail-quote-tag');
  const detailQuoteCounter = get('map-detail-quote-counter');
  const detailQuotePrevBtn = get('map-detail-quote-prev');
  const detailQuoteNextBtn = get('map-detail-quote-next');
  const detailFollowBtn = get('map-detail-follow');
  const detailWarpBtn = get('map-detail-warp');
  const detailCopyLinkBtn = get('map-detail-copy-link');
  const detailCopyStatus = get('map-detail-copy-status');
  const detailWaypointBtn = get('map-detail-waypoint');
  const detailCloseBtn = get('map-detail-close');

  const tabJournalBtn = get('map-tab-journal');
  const tabVisitorsBtn = get('map-tab-visitors');
  const mapSearchInput = get('map-search');
  const mapSearchClearBtn = get('map-search-clear');
  const panelJournal = get('map-panel-journal');
  const panelVisitors = get('map-panel-visitors');
  const landmarkCountEl = get('journal-landmark-count');
  const landmarkBarEl = get('journal-landmark-bar');
  const eventCountEl = get('journal-event-count');
  const eventBarEl = get('journal-event-bar');
  const npcCountEl = get('journal-npc-count');
  const npcBarEl = get('journal-npc-bar');
  const npcRowEl = get('journal-npc-row') ?? npcCountEl?.closest?.('.progress-row') ?? null;
  const npcCompleteBadgeEl = get('journal-npc-complete-badge');
  const alebrijeCountEl = get('journal-alebrije-count');
  const alebrijeBarEl = get('journal-alebrije-bar');
  const alebrijeRowEl =
    get('journal-alebrije-row') ?? alebrijeCountEl?.closest?.('.progress-row') ?? null;
  const alebrijeCompleteBadgeEl = get('journal-alebrije-complete-badge');
  const journalViewLandmarksBtn = get('journal-view-landmarks');
  const journalViewEventsBtn = get('journal-view-events');
  const journalViewNpcsBtn = get('journal-view-npcs');
  const journalViewAlebrijesBtn = get('journal-view-alebrijes');
  const journalDistrictSelect = get('journal-district-filter');
  const journalPerformersToggle = get('journal-performers-toggle');
  const journalPerformersOnly = get('journal-performers-only');
  const journalUndiscoveredToggle = get('journal-undiscovered-only');
  const journalList = get('journal-list');
  const visitorsList = get('modal-visitors-list');

  // Minimap overlays
  const miniVisitors = get('map-visitors');
  const miniWaypoint = get('map-waypoint');
  const routeWaypointLabel = get('route-waypoint');

  let vbX = -260;
  let vbY = -440;
  let vbW = 520;
  let vbH = 520;
  let mapBounds = null;
  let platforms = [];
  let enrichedSpots = [];
  let enrichedEvents = [];
  let enrichedNpcs = [];
  let enrichedAlebrijes = [];

  let activeFilter = 'all';
  let activeElevationTier = 'all';
  let occupiedElevationTiers = null;
  let activeTab = 'journal';
  let journalView = 'landmarks';
  let selectedDistrictFilter = 'all';
  let residentDistrictMatcher = null;
  let performersOnly = false;
  let undiscoveredOnly = false;
  let searchQuery = '';
  let selectedPin = null; // { kind: 'spot'|'transit'|'visitor'|'event', id, title, x, north, floor, district, ... }
  let selectedNpcQuoteIndex = 0;
  let waypoint = null; // { kind, id, title, x, north, floor }
  let zoom = 1;
  let centerX = vbX + vbW / 2;
  let centerY = vbY + vbH / 2;
  let lastPinScaleZoom = null;
  let lastPinScaleNum = 1;
  let lastPinHitScaleValue = '';
  let lastPinHitScaleDesktopValue = '';
  let lastPinHitScaleNum = 1;
  let lastPinHitScaleDesktopNum = 1;
  let lastPinHitScaleZoom = null;
  let lastPinHitRectW = null;
  let lastPinHitRectH = null;
  let lastPointerType = 'mouse';
  let lastClusterSignature = '';
  let lastClusterUseTouchScale = null;
  let cachedSvgRect = null;
  let viewBoxRafId = 0;
  let cachedMapRect = null;
  let districtInitialized = false;
  let panDrag = null;
  let returnFocusTo = null;
  let detailReturnFocusTo = null;
  let lastDetailMetaKey = '';
  let lastDetailRenderKey = '';
  let lastHasDetailCard = null;
  let lastDetailCardHeight = '';
  let waypointModalGroup = null;
  let selectionReticleGroup = null;
  let lastSelectionReticleTransform = '';
  let lastSelectionReticleKind = '';
  let waypointMiniRing = null;
  let waypointMiniDot = null;
  let lastWaypointModalTransform = '';
  let lastWaypointMiniX = '';
  let lastWaypointMiniY = '';
  let lastWaypointSvgX = Number.NaN;
  let lastWaypointSvgNorth = Number.NaN;
  let trackedNpcAgent = null;
  let trackedNpcSource = null;
  let lastProjectedAlebrijeId = null;
  let lastProjectedAlebrijeRawX = Number.NaN;
  let lastProjectedAlebrijeRawNorth = Number.NaN;
  let lastProjectedAlebrijeOrbitFloor = Number.NaN;
  const backgroundInert = createBackgroundInertController(modal, { levels: 2 });

  function resetAlebrijeProjectionCache() {
    lastProjectedAlebrijeId = null;
    lastProjectedAlebrijeRawX = Number.NaN;
    lastProjectedAlebrijeRawNorth = Number.NaN;
    lastProjectedAlebrijeOrbitFloor = Number.NaN;
  }

  const spotPinEls = new Map();
  const transitPinEls = new Map();
  const pinStackCounts = new Map();
  const pinStackResidentOnly = new Set();
  const mountedNpcPinIds = new Set();
  const clusterBadgePool = [];
  const pickerItemPool = [];
  let openPickerState = null;
  const npcPinEls = new Map();
  const alebrijePinEls = new Map();
  const visitorPins = new Map();
  const visitorGroupEls = new Map();
  const visitorRowEls = new Map();
  const journalGroupEls = new Map();
  const journalItemEls = new Map();
  let journalEmptyEl = null;
  let lastSidebarKey = '';
  let pendingSidebarRefresh = false;
  let lastCharacterPinRefreshAt = -Infinity;
  let visitorsEmptyEl = null;
  let localeRevision = 0;

  function getActiveTabBtn() {
    return activeTab === 'journal' ? tabJournalBtn : tabVisitorsBtn;
  }

  function setBackgroundInert(active) {
    backgroundInert.setActive(active);
  }

  function initDistrict(nextGeometry = buildElevationMapGeometry()) {
    if (!nextGeometry) return;
    const elevationGeometry = nextGeometry.tiers
      ? nextGeometry
      : buildElevationMapGeometry(nextGeometry);
    mapBounds = elevationGeometry.bounds;
    ({ vbX, vbY, vbW, vbH } = elevationGeometry.bounds);
    centerX = vbX + vbW / 2;
    centerY = vbY + vbH / 2;
    const landmarkOffsets = computeCoLocatedLandmarkOffsets(spots);
    enrichedSpots = spots.map((s) => {
      const offset = landmarkOffsets.get(s.id) ?? { x: 0, y: 0 };
      return {
        ...s,
        category: spotCategory(s.kind),
        district: districtOf(s.x, s.north, s.floor),
        visualOffsetX: offset.x,
        visualOffsetY: offset.y,
        vx: Number((s.x + offset.x).toFixed(2)),
        vy: Number((-s.north + offset.y).toFixed(2)),
      };
    });
    const stationSpots = enrichedSpots.filter((s) => s.kind === 'station');
    platforms = allTransitPlatforms().map((p, idx, all) => {
      const sameSpotCount = all
        .slice(0, idx)
        .filter((o) => o.x === p.x && o.north === p.north).length;
      const totalSame = all.filter((o) => o.x === p.x && o.north === p.north).length;
      const visualOffsetX = totalSame > 1 ? (sameSpotCount === 0 ? -4.5 : 4.5) : 0;
      const linkedSpot =
        stationSpots.find((s) => Math.hypot(s.x - p.x, s.north - p.north) <= 0.01) ?? null;
      return {
        ...p,
        spotId: linkedSpot?.id ?? null,
        isCable: !p.id.startsWith('trolley:'),
        district: districtOf(p.x, p.north, p.floor),
        vx: p.x + visualOffsetX,
        vy: -p.north,
        totalSame,
        showLabel: sameSpotCount === 0,
      };
    });
    enrichedEvents = events.map((e) => ({
      ...e,
      district: districtOf(e.x, e.north, e.floor),
      vx: e.x,
      vy: -e.north,
    }));
    enrichedNpcs = npcs.map((n) => {
      const home = n.path?.[0] ?? [0, 0, n.floor ?? 0];
      const staticX = home[0] ?? 0;
      const staticNorth = home[1] ?? 0;
      const staticFloor = n.floor ?? home[2] ?? 0;
      return {
        ...n,
        staticX,
        staticNorth,
        staticFloor,
        x: staticX,
        north: staticNorth,
        floor: staticFloor,
        district: districtOf(staticX, staticNorth, staticFloor),
        vx: staticX,
        vy: -staticNorth,
      };
    });
    enrichedAlebrijes = alebrijes.map((a) => {
      const { x, north, floor, orbitFloor } = resolveAlebrijeGroundPoint(a);
      const staticDistrict = a.district || districtOf(x, north, floor);
      return {
        ...a,
        staticX: x,
        staticNorth: north,
        staticFloor: floor,
        staticOrbitFloor: orbitFloor,
        staticDistrict,
        x,
        north,
        floor,
        orbitFloor,
        district: staticDistrict,
        vx: x,
        vy: -north,
      };
    });
    npcPinEls.clear();
    alebrijePinEls.clear();
    if ((modalNpcsLayer?.children?.length ?? 0) > 0) modalNpcsLayer.replaceChildren();
    if ((modalAlebrijesLayer?.children?.length ?? 0) > 0) modalAlebrijesLayer.replaceChildren();
    districtInitialized = true;
    occupiedElevationTiers = new Set();
    for (const tier of ELEVATION_TIERS) {
      const count = elevationGeometry.tierCounts?.[tier.id] ?? 0;
      const hasPath = Boolean(elevationGeometry.tiers?.[tier.id]);
      if (count > 0 || hasPath) occupiedElevationTiers.add(tier.id);
    }
    renderElevationMapPaths(modalRegions, elevationGeometry);
    syncElevationMapPathStates(modalRegions, activeElevationTier);
    syncElevationBarUI();
    renderStaticPins();
    applyViewBox();
    updatePinStates();
    renderSelectionReticle();
    syncProgress();
  }

  function buildLivePositionMap(raw) {
    const map = new Map();
    if (!raw || typeof raw[Symbol.iterator] !== 'function') return map;
    for (const item of raw) {
      if (!item?.id || !Number.isFinite(item.x) || !Number.isFinite(item.north)) continue;
      map.set(item.id, item);
    }
    return map;
  }

  function findLivePositionById(raw, id) {
    if (!id || !raw || typeof raw[Symbol.iterator] !== 'function') return null;
    for (const item of raw) {
      if (item?.id === id && Number.isFinite(item.x) && Number.isFinite(item.north)) {
        return item;
      }
    }
    return null;
  }

  function refreshNpcSnapshot() {
    if (!districtInitialized || enrichedNpcs.length === 0) return false;
    const rawNpcs = typeof getNpcs === 'function' ? getNpcs() : null;
    const liveById = rawNpcs ? buildLivePositionMap(rawNpcs) : null;
    let changed = false;
    for (const npc of enrichedNpcs) {
      const live = liveById?.get(npc.id);
      const nextX = live ? live.x : npc.staticX;
      const nextNorth = live ? live.north : npc.staticNorth;
      const nextFloor = live && Number.isFinite(live.floor) ? live.floor : npc.staticFloor;
      const nextDistrict = districtOf(nextX, nextNorth, nextFloor);
      if (
        Math.abs(npc.x - nextX) >= CHARACTER_SNAPSHOT_EPS ||
        Math.abs(npc.north - nextNorth) >= CHARACTER_SNAPSHOT_EPS ||
        Math.abs(npc.floor - nextFloor) >= CHARACTER_SNAPSHOT_EPS ||
        npc.district !== nextDistrict
      ) {
        changed = true;
      }
      npc.x = nextX;
      npc.north = nextNorth;
      npc.floor = nextFloor;
      npc.vx = nextX;
      npc.vy = -nextNorth;
      npc.district = nextDistrict;
    }
    trackedNpcAgent = waypoint?.kind === 'npc' ? (liveById?.get(waypoint.id) ?? null) : null;
    trackedNpcSource = trackedNpcAgent ? rawNpcs : null;
    return changed;
  }

  function resolveLiveNpc(id) {
    if (typeof getNpcById === 'function') {
      return getNpcById(id) ?? null;
    }
    if (typeof getNpcs !== 'function') return null;
    const raw = getNpcs();
    if (!raw) {
      trackedNpcAgent = null;
      trackedNpcSource = null;
      return null;
    }
    if (trackedNpcAgent && trackedNpcAgent.id === id && trackedNpcSource === raw) {
      return trackedNpcAgent;
    }
    trackedNpcAgent = null;
    trackedNpcSource = null;
    if (Array.isArray(raw)) {
      for (let i = 0; i < raw.length; i++) {
        const item = raw[i];
        if (item && item.id === id) {
          trackedNpcAgent = item;
          trackedNpcSource = raw;
          return item;
        }
      }
      return null;
    }
    if (typeof raw[Symbol.iterator] === 'function') {
      for (const item of raw) {
        if (item && item.id === id) {
          trackedNpcAgent = item;
          trackedNpcSource = raw;
          return item;
        }
      }
    }
    return null;
  }

  function resolveLiveAlebrije(id) {
    if (!id) return null;
    if (typeof getAlebrijeById === 'function') {
      const live = getAlebrijeById(id);
      if (live && Number.isFinite(live.x) && Number.isFinite(live.north)) {
        return live;
      }
      return null;
    }
    if (typeof getAlebrijes !== 'function') return null;
    return findLivePositionById(getAlebrijes(), id);
  }

  function refreshAlebrijeSnapshot() {
    if (!districtInitialized || enrichedAlebrijes.length === 0) return false;
    const liveById =
      typeof getAlebrijes === 'function' ? buildLivePositionMap(getAlebrijes()) : null;
    let changed = false;
    for (const al of enrichedAlebrijes) {
      const live = liveById?.get(al.id);
      let nextX;
      let nextNorth;
      let nextFloor;
      let nextOrbitFloor;
      if (live) {
        const orbitFloor = Number.isFinite(live.floor) ? live.floor : al.staticOrbitFloor;
        const projected = projectAlebrijeGroundPoint(live.x, live.north, orbitFloor, {
          x: al.staticX,
          north: al.staticNorth,
          floor: al.staticFloor,
        });
        nextX = projected.x;
        nextNorth = projected.north;
        nextFloor = projected.floor;
        nextOrbitFloor = projected.orbitFloor;
      } else {
        nextX = al.staticX;
        nextNorth = al.staticNorth;
        nextFloor = al.staticFloor;
        nextOrbitFloor = al.staticOrbitFloor;
      }
      if (
        Math.abs(al.x - nextX) >= CHARACTER_SNAPSHOT_EPS ||
        Math.abs(al.north - nextNorth) >= CHARACTER_SNAPSHOT_EPS ||
        Math.abs(al.floor - nextFloor) >= CHARACTER_SNAPSHOT_EPS ||
        Math.abs((al.orbitFloor ?? 0) - (nextOrbitFloor ?? 0)) >= CHARACTER_SNAPSHOT_EPS
      ) {
        changed = true;
      }
      al.x = nextX;
      al.north = nextNorth;
      al.floor = nextFloor;
      al.orbitFloor = nextOrbitFloor;
      al.district = al.staticDistrict;
      al.vx = nextX;
      al.vy = -nextNorth;
    }
    return changed;
  }

  function ensureDistrictInitialized() {
    if (districtInitialized) return;
    initDistrict(geometry || buildElevationMapGeometry());
  }

  function getJournalSource(view = journalView) {
    if (view === 'landmarks') return enrichedSpots;
    if (view === 'events') return enrichedEvents;
    if (view === 'npcs') return enrichedNpcs;
    return enrichedAlebrijes;
  }

  // Build district filter dropdown options
  function populateDistrictOptions() {
    const items = getJournalSource();
    const prev = selectedDistrictFilter;
    journalDistrictSelect.replaceChildren();
    if (journalView === 'npcs') {
      const { options, matchDistrict } = buildResidentDistrictOptions(
        items,
        localizedResidentNeighborhood,
      );
      residentDistrictMatcher = matchDistrict;
      const allOpt = document.createElement('option');
      allOpt.value = 'all';
      allOpt.textContent = t('map.allDistricts', { count: options.length });
      journalDistrictSelect.append(allOpt);
      for (const entry of options) {
        const opt = document.createElement('option');
        opt.value = entry.value;
        opt.textContent = entry.isOther
          ? t('map.otherNeighborhoods', { count: entry.count })
          : `${entry.label} (${entry.count})`;
        journalDistrictSelect.append(opt);
      }
      const validValues = new Set(options.map((entry) => entry.value));
      selectedDistrictFilter = validValues.has(prev) ? prev : 'all';
      journalDistrictSelect.value = selectedDistrictFilter;
      return;
    }
    if (journalView === 'alebrijes') {
      residentDistrictMatcher = null;
      const districts = Array.from(
        new Set(items.map((i) => resolveResidentParentDistrict(i.district))),
      ).sort((a, b) =>
        localizedResidentNeighborhood(a).localeCompare(localizedResidentNeighborhood(b)),
      );
      const allOpt = document.createElement('option');
      allOpt.value = 'all';
      allOpt.textContent = t('map.allDistricts', { count: districts.length });
      journalDistrictSelect.append(allOpt);
      for (const d of districts) {
        const opt = document.createElement('option');
        opt.value = d;
        opt.textContent = localizedResidentNeighborhood(d);
        journalDistrictSelect.append(opt);
      }
      selectedDistrictFilter = districts.includes(prev) ? prev : 'all';
      journalDistrictSelect.value = selectedDistrictFilter;
      return;
    }
    residentDistrictMatcher = null;
    const districts = Array.from(new Set(items.map((i) => i.district))).sort((a, b) =>
      localizedDistrict(a).localeCompare(localizedDistrict(b)),
    );
    const allOpt = document.createElement('option');
    allOpt.value = 'all';
    allOpt.textContent = t('map.allDistricts', { count: districts.length });
    journalDistrictSelect.append(allOpt);
    for (const d of districts) {
      const opt = document.createElement('option');
      opt.value = d;
      opt.textContent = localizedDistrict(d);
      journalDistrictSelect.append(opt);
    }
    selectedDistrictFilter = districts.includes(prev) ? prev : 'all';
    journalDistrictSelect.value = selectedDistrictFilter;
  }

  function matchesJournalDistrict(view, item) {
    if (selectedDistrictFilter === 'all') return true;
    if (view === 'npcs' && typeof residentDistrictMatcher === 'function') {
      return residentDistrictMatcher(item.district, selectedDistrictFilter);
    }
    if (view === 'alebrijes') {
      return resolveResidentParentDistrict(item.district) === selectedDistrictFilter;
    }
    return item.district === selectedDistrictFilter;
  }

  function syncPerformersToggleVisibility() {
    if (!journalPerformersToggle) return;
    const shouldHide = journalView !== 'npcs';
    if (shouldHide) {
      setElementHidden(journalPerformersToggle, true, {
        candidates: [journalDistrictSelect, journalUndiscoveredToggle, journalViewNpcsBtn],
      });
    } else if (journalPerformersToggle.hidden) {
      journalPerformersToggle.hidden = false;
    }
  }

  function cancelScheduledViewBox() {
    if (!viewBoxRafId) return;
    if (typeof globalThis.cancelAnimationFrame === 'function') {
      globalThis.cancelAnimationFrame(viewBoxRafId);
    } else {
      clearTimeout(viewBoxRafId);
    }
    viewBoxRafId = 0;
  }

  function scheduleViewBox() {
    if (viewBoxRafId) return;
    const schedule =
      typeof globalThis.requestAnimationFrame === 'function'
        ? globalThis.requestAnimationFrame
        : (cb) => setTimeout(cb, 0);
    viewBoxRafId = schedule(() => {
      viewBoxRafId = 0;
      applyViewBox();
    });
  }

  function setButtonDisabled(btn, disabled) {
    if (!btn) return;
    if (disabled) {
      if (btn.getAttribute('aria-disabled') !== 'true') {
        btn.setAttribute('aria-disabled', 'true');
      }
    } else if (btn.hasAttribute('aria-disabled')) {
      btn.removeAttribute('aria-disabled');
    }
  }

  function syncPanButtonStates(minCx, maxCx, minCy, maxCy) {
    const canPan = zoom > MIN_ZOOM;
    setButtonDisabled(panNorthBtn, !canPan || centerY <= minCy + PAN_BOUNDARY_EPS);
    setButtonDisabled(panSouthBtn, !canPan || centerY >= maxCy - PAN_BOUNDARY_EPS);
    setButtonDisabled(panWestBtn, !canPan || centerX <= minCx + PAN_BOUNDARY_EPS);
    setButtonDisabled(panEastBtn, !canPan || centerX >= maxCx - PAN_BOUNDARY_EPS);
  }

  function syncPinHitScale(w, h) {
    let rect = cachedMapRect;
    if (!rect || rect.width <= 0 || rect.height <= 0) {
      rect = cachedSvgRect;
    }
    if (!rect || rect.width <= 0 || rect.height <= 0) {
      if (typeof mapSvg.getBoundingClientRect === 'function') {
        const measured = mapSvg.getBoundingClientRect();
        if (measured && measured.width > 0 && measured.height > 0) {
          rect = { width: measured.width, height: measured.height };
          cachedSvgRect = rect;
        }
      }
    }

    const rectW = rect && rect.width > 0 ? rect.width : 0;
    const rectH = rect && rect.height > 0 ? rect.height : 0;
    if (
      zoom === lastPinHitScaleZoom &&
      rectW === lastPinHitRectW &&
      rectH === lastPinHitRectH &&
      lastPinHitScaleValue !== '' &&
      lastPinHitScaleDesktopValue !== ''
    ) {
      return;
    }

    lastPinHitScaleZoom = zoom;
    lastPinHitRectW = rectW;
    lastPinHitRectH = rectH;

    let nextScale = 1;
    let nextDesktopScale = 1;
    if (rectW > 0 && rectH > 0 && w > 0 && h > 0) {
      const pxPerUnit = Math.min(rectW / w, rectH / h);
      const pinScale = 1 / zoom ** 0.55;
      const denom = 2 * MIN_PIN_HIT_RADIUS * pinScale * pxPerUnit;
      if (Number.isFinite(denom) && denom > 0) {
        nextScale = Math.max(1, MIN_PIN_TOUCH_TARGET_PX / denom);
        nextDesktopScale = Math.max(1, MIN_PIN_TARGET_PX / denom);
      }
    }

    lastPinHitScaleNum = nextScale;
    lastPinHitScaleDesktopNum = nextDesktopScale;

    const nextValue = String(nextScale);
    if (nextValue !== lastPinHitScaleValue) {
      lastPinHitScaleValue = nextValue;
      mapSvg.style.setProperty('--pin-hit-scale', nextValue);
    }

    const nextDesktopValue = String(nextDesktopScale);
    if (nextDesktopValue !== lastPinHitScaleDesktopValue) {
      lastPinHitScaleDesktopValue = nextDesktopValue;
      mapSvg.style.setProperty('--pin-hit-scale-desktop', nextDesktopValue);
    }
  }

  function applyViewBox() {
    cancelScheduledViewBox();
    const w = vbW / zoom;
    const h = vbH / zoom;
    const minCx = vbX + w / 2;
    const maxCx = vbX + vbW - w / 2;
    const minCy = vbY + h / 2;
    const maxCy = vbY + vbH - h / 2;
    centerX = Math.max(minCx, Math.min(maxCx, centerX));
    centerY = Math.max(minCy, Math.min(maxCy, centerY));
    mapSvg.setAttribute(
      'viewBox',
      `${(centerX - w / 2).toFixed(2)} ${(centerY - h / 2).toFixed(2)} ${w.toFixed(2)} ${h.toFixed(2)}`,
    );
    if (zoom !== lastPinScaleZoom) {
      lastPinScaleZoom = zoom;
      lastPinScaleNum = 1 / zoom ** 0.55;
      mapSvg.style.setProperty('--pin-scale', String(lastPinScaleNum));
    }
    syncPinHitScale(w, h);
    syncPinClusters();
    syncPanButtonStates(minCx, maxCx, minCy, maxCy);
  }

  function zoomIn() {
    closePinPicker();
    zoom = Math.min(MAX_ZOOM, Number((zoom * 1.4).toFixed(2)));
    applyViewBox();
  }

  function zoomOut() {
    closePinPicker();
    zoom = Math.max(MIN_ZOOM, Number((zoom / 1.4).toFixed(2)));
    applyViewBox();
  }

  function panBy(dxSteps, dySteps, multiplier = 1) {
    if (zoom <= MIN_ZOOM) return;
    closePinPicker();
    const w = vbW / zoom;
    const h = vbH / zoom;
    centerX += dxSteps * w * PAN_STEP_RATIO * multiplier;
    centerY += dySteps * h * PAN_STEP_RATIO * multiplier;
    applyViewBox();
  }

  function isPointObscuredByOverlay(px, py, left, top, w, h) {
    if (typeof mapSvg.getBoundingClientRect !== 'function') return false;
    const svgRect = mapSvg.getBoundingClientRect();
    if (!svgRect || svgRect.width <= 0 || svgRect.height <= 0) return false;
    const scale = Math.min(svgRect.width / w, svgRect.height / h);
    if (!Number.isFinite(scale) || scale <= 0) return false;
    const originX = (svgRect.left ?? 0) + (svgRect.width - w * scale) / 2;
    const originY = (svgRect.top ?? 0) + (svgRect.height - h * scale) / 2;
    const screenX = originX + (px - left) * scale;
    const screenY = originY + (py - top) * scale;

    const overlays = [];
    if (
      detailCard &&
      !detailCard.hidden &&
      typeof detailCard.getBoundingClientRect === 'function'
    ) {
      overlays.push(detailCard.getBoundingClientRect());
    }
    if (zoomControls && typeof zoomControls.getBoundingClientRect === 'function') {
      overlays.push(zoomControls.getBoundingClientRect());
    }
    for (const rect of overlays) {
      if (!rect || rect.width <= 0 || rect.height <= 0) continue;
      const rLeft = rect.left ?? 0;
      const rTop = rect.top ?? 0;
      const rRight = rect.right ?? rLeft + rect.width;
      const rBottom = rect.bottom ?? rTop + rect.height;
      if (
        screenX + PIN_OVERLAY_BUFFER_PX >= rLeft &&
        screenX - PIN_OVERLAY_BUFFER_PX <= rRight &&
        screenY + PIN_OVERLAY_BUFFER_PX >= rTop &&
        screenY - PIN_OVERLAY_BUFFER_PX <= rBottom
      ) {
        return true;
      }
    }
    return false;
  }

  function ensurePinVisible(px, py) {
    if (!Number.isFinite(px) || !Number.isFinite(py) || zoom <= MIN_ZOOM) return;
    const w = vbW / zoom;
    const h = vbH / zoom;
    const left = centerX - w / 2;
    const right = centerX + w / 2;
    const top = centerY - h / 2;
    const bottom = centerY + h / 2;
    const padX = w * PIN_VISIBILITY_MARGIN_RATIO;
    const padY = h * PIN_VISIBILITY_MARGIN_RATIO;

    const outsideView =
      px < left + padX || px > right - padX || py < top + padY || py > bottom - padY;
    if (outsideView || isPointObscuredByOverlay(px, py, left, top, w, h)) {
      centerX = px;
      centerY = py;
      applyViewBox();
    }
  }

  function focusCoordinates(x, north, targetZoom = Math.max(zoom, 2.4)) {
    zoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, targetZoom));
    centerX = x;
    centerY = -north;
    applyViewBox();
  }

  function resetView() {
    closePinPicker();
    zoom = 1;
    centerX = vbX + vbW / 2;
    centerY = vbY + vbH / 2;
    applyViewBox();
  }

  function createInteractivePin({
    className,
    x,
    y,
    getCoords = null,
    category,
    idAttr,
    idValue,
    ariaLabel,
    hitRadius,
    selected = false,
    interactive = true,
    children,
    onActivate,
  }) {
    const g = svgEl('g', {
      class: className,
      transform: `translate(${x.toFixed(2)} ${y.toFixed(2)})`,
      'data-category': category,
      [idAttr]: idValue,
      role: 'button',
      tabindex: interactive ? '0' : '-1',
      'aria-label': ariaLabel,
    });
    if (!interactive) g.setAttribute('aria-hidden', 'true');
    if (selected) g.classList.add('is-selected');
    const inner = svgEl('g', { class: 'pin-scale-group' });
    inner.append(
      svgEl('circle', { class: 'pin-hit', r: String(hitRadius), cx: '0', cy: '0' }),
      ...children,
    );
    g.append(inner);
    const activate = (e) => {
      e.stopPropagation();
      onActivate(g);
    };
    g.addEventListener('click', activate);
    g.addEventListener('focus', () => {
      const coords = getCoords ? getCoords() : { x, y };
      ensurePinVisible(coords.x, coords.y);
    });
    g.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        activate(e);
      }
    });
    return g;
  }

  function formatNearestTransit(x, north, floor, fallback = '') {
    const near = nearestTransitPlatform(x, north, floor, platforms);
    return near
      ? t('map.nearestTransit', { station: localizeStation(near), distance: near.distance })
      : fallback;
  }

  function discoveryStatus(found) {
    return {
      status: found ? t('map.discovered') : t('map.undiscovered'),
      statusTone: found ? 'discovered' : 'undiscovered',
    };
  }

  function renderDistrictSidebarGroups({
    container,
    items,
    getDistrict,
    groupMap,
    itemMap,
    getKey,
    syncItem,
  }) {
    const activeEl = document.activeElement;
    const wasFocusedInList = Boolean(activeEl && container.contains(activeEl));
    const previousItemKeys = Array.from(itemMap.keys());
    let focusedItemKey = null;
    if (wasFocusedInList) {
      for (const [key, entry] of itemMap) {
        if (entry.btn === activeEl || entry.jumpBtn === activeEl || entry.li.contains(activeEl)) {
          focusedItemKey = key;
          break;
        }
      }
    }

    const groups = groupByDistrict(items, getDistrict);
    const nextDistricts = new Set();
    const nextItemKeys = new Set();
    const desiredSections = [];

    for (const group of groups) {
      nextDistricts.add(group.district);
      let groupEntry = groupMap.get(group.district);
      if (!groupEntry) {
        const section = document.createElement('div');
        section.className = 'sidebar-group';
        const heading = document.createElement('h3');
        heading.className = 'sidebar-group-title';
        const ul = document.createElement('ul');
        ul.className = 'sidebar-items';
        section.append(heading, ul);
        groupEntry = { section, heading, ul };
        groupMap.set(group.district, groupEntry);
      }
      setTextIfChanged(groupEntry.heading, localizedDistrict(group.district));

      const desiredLis = [];
      for (const entry of group.entries) {
        const key = getKey(entry);
        nextItemKeys.add(key);
        const itemEntry = syncItem(entry, key, itemMap.get(key));
        itemMap.set(key, itemEntry);
        desiredLis.push(itemEntry.li);
      }

      reconcileChildren(groupEntry.ul, desiredLis);
      desiredSections.push(groupEntry.section);
    }

    reconcileChildren(container, desiredSections);

    for (const [key] of itemMap) {
      if (!nextItemKeys.has(key)) itemMap.delete(key);
    }
    for (const [district] of groupMap) {
      if (!nextDistricts.has(district)) groupMap.delete(district);
    }

    if (wasFocusedInList) {
      if (focusedItemKey !== null && itemMap.has(focusedItemKey)) {
        if (document.activeElement !== activeEl && isFocusableElement(activeEl)) {
          activeEl.focus({ preventScroll: true });
        }
      } else {
        const adjacentBtn =
          (focusedItemKey !== null
            ? findAdjacentEntry(previousItemKeys, focusedItemKey, itemMap)?.btn
            : null) ??
          itemMap.values().next().value?.btn ??
          null;
        const target = resolveReturnFocusTarget(adjacentBtn, null, getActiveTabBtn());
        target?.focus({ preventScroll: true });
      }
    }
  }

  function isPlatformDiscovered(p) {
    return Boolean(p?.spotId && discoveredSpots.has(p.spotId));
  }

  function findPlatformForStationSpot(spotId) {
    if (!spotId) return null;
    return (
      platforms.find((p) => p.spotId === spotId && p.showLabel) ??
      platforms.find((p) => p.spotId === spotId) ??
      null
    );
  }

  function formatPinStackSuffix(key) {
    const stackCount = pinStackCounts.get(key) ?? 0;
    if (stackCount <= 0) return '';
    const residentsOnly = pinStackResidentOnly.has(key);
    const singularKey = residentsOnly
      ? 'map.residentStackBadgeAriaSingular'
      : 'map.stackBadgeAriaSingular';
    const pluralKey = residentsOnly
      ? 'map.residentStackBadgeAriaPlural'
      : 'map.stackBadgeAriaPlural';
    return `, ${stackCount === 1 ? t(singularKey) : t(pluralKey, { count: stackCount })}`;
  }

  function transitPinAriaLabel(p) {
    const locName = localizeStation(p);
    const locDistrict = localizedDistrict(p.district);
    const stationType = p.isCable ? t('map.cableCarTerminal') : t('map.trolleyStation');
    const elev = formatLocalizedElevation(p.floor);
    const stackSuffix = formatPinStackSuffix(`transit:${p.id}`);
    if (p.spotId) {
      const status = isPlatformDiscovered(p) ? t('map.discovered') : t('map.undiscovered');
      return `${locName}, ${stationType}, ${status}, ${locDistrict}, ${elev}${stackSuffix}`;
    }
    return `${locName}, ${stationType}, ${locDistrict}, ${elev}${stackSuffix}`;
  }

  function spotPinAriaLabel(s) {
    const locSpot = localizeSpot(s);
    const locDistrict = localizedDistrict(s.district);
    const status = discoveredSpots.has(s.id) ? t('map.discovered') : t('map.undiscovered');
    const elev = formatLocalizedElevation(s.floor);
    const stackSuffix = formatPinStackSuffix(`spot:${s.id}`);
    return `${locSpot.name}, ${status}, ${locDistrict}, ${elev}${stackSuffix}`;
  }

  function npcPinAriaLabel(n) {
    const locNpc = localizeNpc(n);
    const locDistrict = localizedDistrict(n.district);
    const status = metNpcs.has(n.id) ? t('map.discovered') : t('map.undiscovered');
    const stackSuffix = formatPinStackSuffix(`npc:${n.id}`);
    return `${t('map.residentPinAria', { name: locNpc.name, status, district: locDistrict })}${stackSuffix}`;
  }

  function alebrijePinAriaLabel(a) {
    const locAl = localizeAlebrije(a);
    const locDistrict = localizedDistrict(a.district);
    const status = spottedAlebrijes.has(a.id) ? t('map.discovered') : t('map.undiscovered');
    return t('map.alebrijePinAria', { name: locAl.name, status, district: locDistrict });
  }

  function ensureCharacterPin(
    entity,
    {
      pinMap,
      localize,
      labelX,
      className,
      category,
      getAriaLabel,
      hitRadius,
      haloRadius,
      symbolHref,
      entityKind,
    },
  ) {
    let g = pinMap.get(entity.id);
    if (g) return g;
    const loc = localize(entity);
    const label = svgEl('text', { class: 'pin-label', x: String(labelX), y: '3' });
    label.textContent = loc.name;
    g = createInteractivePin({
      className,
      x: entity.vx,
      y: entity.vy,
      getCoords: () => ({ x: entity.vx, y: entity.vy }),
      category,
      idAttr: 'data-pin-id',
      idValue: entity.id,
      ariaLabel: getAriaLabel(entity),
      hitRadius,
      children: [
        svgEl('circle', { class: 'pin-halo', r: String(haloRadius), cx: '0', cy: '0' }),
        svgEl('use', {
          class: 'pin-shape',
          href: symbolHref,
          x: '-10',
          y: '-10',
          width: '20',
          height: '20',
        }),
        label,
      ],
      onActivate: (el) =>
        entityKind === 'npc'
          ? activateClusterPin('npc', entity, el)
          : selectJournalEntity(entityKind, entity, { center: false, trigger: el }),
    });
    pinMap.set(entity.id, g);
    return g;
  }

  const npcPinConfig = {
    pinMap: npcPinEls,
    localize: localizeNpc,
    labelX: '8',
    className: 'map-pin npc-pin',
    category: 'npcs',
    getAriaLabel: npcPinAriaLabel,
    hitRadius: NPC_HIT_RADIUS,
    haloRadius: '10',
    symbolHref: '#map-pin-npc',
    entityKind: 'npc',
  };

  const alebrijePinConfig = {
    pinMap: alebrijePinEls,
    localize: localizeAlebrije,
    labelX: '9',
    className: 'map-pin alebrije-pin',
    category: 'alebrijes',
    getAriaLabel: alebrijePinAriaLabel,
    hitRadius: 12,
    haloRadius: '11',
    symbolHref: '#map-pin-alebrije',
    entityKind: 'alebrije',
  };

  function shouldUseTouchHitScale(pointerType = lastPointerType) {
    if (pointerType === 'touch' || pointerType === 'pen') return true;
    const mediaMatch = globalThis.window?.matchMedia?.(
      '(pointer: coarse), (max-width: 900px)',
    )?.matches;
    if (typeof mediaMatch === 'boolean') return mediaMatch;
    const rectW = cachedMapRect?.width ?? cachedSvgRect?.width ?? lastPinHitRectW ?? 0;
    return rectW > 0 && rectW <= 480;
  }

  function getEffectivePinHitRadius(baseRadius, useTouchScale) {
    const hitScale = useTouchScale ? lastPinHitScaleNum : lastPinHitScaleDesktopNum;
    return baseRadius * lastPinScaleNum * hitScale;
  }

  function resolveAlebrijeElevationTier(al) {
    const elev = Number.isFinite(al?.orbitFloor)
      ? al.orbitFloor
      : Number.isFinite(al?.staticOrbitFloor)
        ? al.staticOrbitFloor
        : al?.floor;
    const tier = classifyElevationTier(elev);
    if (
      occupiedElevationTiers &&
      occupiedElevationTiers.size > 0 &&
      !occupiedElevationTiers.has(tier)
    ) {
      for (let i = ELEVATION_TIERS.length - 1; i >= 0; i -= 1) {
        const candidate = ELEVATION_TIERS[i].id;
        if (occupiedElevationTiers.has(candidate)) return candidate;
      }
    }
    return tier;
  }

  function matchesAlebrijeElevationTier(al, activeTier = activeElevationTier) {
    if (!activeTier || activeTier === 'all') return true;
    return resolveAlebrijeElevationTier(al) === activeTier;
  }

  function getVisibleClusterPinEntries() {
    const entries = [];
    for (const s of enrichedSpots) {
      if (s.kind === 'station') continue;
      if (!matchesElevationTier(s.floor, activeElevationTier)) continue;
      const el = spotPinEls.get(s.id);
      if (!el || el.classList.contains('is-dimmed')) continue;
      entries.push({
        key: `spot:${s.id}`,
        kind: 'spot',
        id: s.id,
        item: s,
        el,
        vx: s.vx,
        vy: s.vy,
        floor: s.floor ?? 0,
        hitRadius: LANDMARK_HIT_RADIUS,
      });
    }
    for (const p of platforms) {
      if (!matchesElevationTier(p.floor, activeElevationTier)) continue;
      const el = transitPinEls.get(p.id);
      if (!el || el.classList.contains('is-dimmed')) continue;
      entries.push({
        key: `transit:${p.id}`,
        kind: 'transit',
        id: p.id,
        item: p,
        el,
        vx: p.vx,
        vy: p.vy,
        floor: p.floor ?? 0,
        hitRadius: TRANSIT_HIT_RADIUS,
      });
    }
    if (mountedNpcPinIds.size > 0) {
      for (const n of enrichedNpcs) {
        if (!mountedNpcPinIds.has(n.id)) continue;
        if (!matchesElevationTier(n.floor, activeElevationTier)) continue;
        const el = npcPinEls.get(n.id);
        if (!el || el.classList.contains('is-dimmed')) continue;
        entries.push({
          key: `npc:${n.id}`,
          kind: 'npc',
          id: n.id,
          item: n,
          el,
          vx: n.vx,
          vy: n.vy,
          floor: n.floor ?? 0,
          hitRadius: NPC_HIT_RADIUS,
        });
      }
    }
    return entries;
  }

  function getPinEntryTitle(entry) {
    if (entry.kind === 'transit') return localizeStation(entry.item);
    if (entry.kind === 'npc') return localizeNpc(entry.item).name;
    return localizeSpot(entry.item).name;
  }

  function sortPinEntries(entries) {
    return [...entries].sort((a, b) => {
      const floorDiff = (b.floor ?? 0) - (a.floor ?? 0);
      if (Math.abs(floorDiff) > 1e-6) return floorDiff;
      return getPinEntryTitle(a).localeCompare(getPinEntryTitle(b));
    });
  }

  function collectOverlappingClusterPins(
    clickedKind,
    clickedId,
    { useTouchScale = shouldUseTouchHitScale() } = {},
  ) {
    const visible = getVisibleClusterPinEntries();
    const clicked = visible.find((entry) => entry.kind === clickedKind && entry.id === clickedId);
    if (!clicked) return [];
    const clickedR = getEffectivePinHitRadius(clicked.hitRadius, useTouchScale);
    const overlapping = [];
    for (const entry of visible) {
      if (entry === clicked) {
        overlapping.push(entry);
        continue;
      }
      const entryR = getEffectivePinHitRadius(entry.hitRadius, useTouchScale);
      if (Math.hypot(entry.vx - clicked.vx, entry.vy - clicked.vy) <= clickedR + entryR) {
        overlapping.push(entry);
      }
    }
    return sortPinEntries(overlapping);
  }

  function ensureClusterBadgeNode(index) {
    let badge = clusterBadgePool[index];
    if (badge) return badge;
    const g = svgEl('g', { class: 'map-cluster-badge', 'aria-hidden': 'true' });
    const inner = svgEl('g', { class: 'pin-scale-group' });
    const pill = svgEl('rect', {
      class: 'map-cluster-badge-pill',
      x: '3',
      y: '-17',
      width: '18',
      height: '14',
      rx: '7',
    });
    const text = svgEl('text', {
      class: 'map-cluster-badge-text',
      x: '12',
      y: '-10',
    });
    inner.append(pill, text);
    g.append(inner);
    badge = { g, pill, text };
    clusterBadgePool[index] = badge;
    return badge;
  }

  function syncPinClusters({ force = false, reuseTouchScale = false } = {}) {
    if (
      !districtInitialized ||
      (spotPinEls.size === 0 && transitPinEls.size === 0 && npcPinEls.size === 0)
    ) {
      return;
    }
    const useTouchScale =
      reuseTouchScale && typeof lastClusterUseTouchScale === 'boolean'
        ? lastClusterUseTouchScale
        : shouldUseTouchHitScale();
    lastClusterUseTouchScale = useTouchScale;
    const hitScale = useTouchScale ? lastPinHitScaleNum : lastPinHitScaleDesktopNum;
    const selectedNpcKey = selectedPin?.kind === 'npc' ? selectedPin.id : '';
    const signature = `${zoom}|${hitScale.toFixed(4)}|${useTouchScale ? 1 : 0}|${activeFilter}|${activeElevationTier}|${searchQuery}|${mountedNpcPinIds.size}|${selectedNpcKey}`;
    if (!force && signature === lastClusterSignature) return;
    lastClusterSignature = signature;

    const visible = getVisibleClusterPinEntries();
    const radii = visible.map((entry) => getEffectivePinHitRadius(entry.hitRadius, useTouchScale));
    const visited = new Uint8Array(visible.length);
    const prevCounts = new Map(pinStackCounts);
    const prevResidentOnly = new Set(pinStackResidentOnly);
    pinStackCounts.clear();
    pinStackResidentOnly.clear();

    const clusters = [];
    for (let i = 0; i < visible.length; i += 1) {
      if (visited[i]) continue;
      const queue = [i];
      visited[i] = 1;
      const members = [];
      while (queue.length > 0) {
        const cur = queue.pop();
        members.push(visible[cur]);
        for (let j = 0; j < visible.length; j += 1) {
          if (visited[j]) continue;
          const dist = Math.hypot(visible[cur].vx - visible[j].vx, visible[cur].vy - visible[j].vy);
          if (dist <= radii[cur] + radii[j]) {
            visited[j] = 1;
            queue.push(j);
          }
        }
      }
      if (members.length >= 2) {
        const extraCount = members.length - 1;
        const residentsOnly = members.every((member) => member.kind === 'npc');
        for (const member of members) {
          pinStackCounts.set(member.key, extraCount);
          if (residentsOnly) pinStackResidentOnly.add(member.key);
        }
        // Anchor badge to the top-painted member in this cluster (residents/transit after landmarks)
        const anchor = members[members.length - 1];
        clusters.push({ anchor, extraCount, size: members.length });
      }
    }

    if (!modalClustersLayer) {
      modalClustersLayer = get('modal-map-clusters');
    }
    if (modalClustersLayer) {
      const desiredBadges = [];
      for (let i = 0; i < clusters.length; i += 1) {
        const { anchor, extraCount, size } = clusters[i];
        const badge = ensureClusterBadgeNode(i);
        setAttrIfChanged(
          badge.g,
          'transform',
          `translate(${anchor.vx.toFixed(2)} ${anchor.vy.toFixed(2)})`,
        );
        setAttrIfChanged(badge.g, 'data-cluster-size', String(size));
        const label = `+${extraCount}`;
        const width = label.length >= 3 ? '23' : '18';
        const textX = label.length >= 3 ? '14.5' : '12';
        setAttrIfChanged(badge.pill, 'width', width);
        setAttrIfChanged(badge.text, 'x', textX);
        setTextIfChanged(badge.text, label);
        desiredBadges.push(badge.g);
      }
      if (desiredBadges.length > 0 || (modalClustersLayer.children?.length ?? 0) > 0) {
        reconcileChildren(modalClustersLayer, desiredBadges);
      }
    }

    const stackChanged = (key) =>
      (prevCounts.get(key) ?? 0) !== (pinStackCounts.get(key) ?? 0) ||
      prevResidentOnly.has(key) !== pinStackResidentOnly.has(key);

    for (const s of enrichedSpots) {
      if (s.kind === 'station') continue;
      if (stackChanged(`spot:${s.id}`)) {
        const el = spotPinEls.get(s.id);
        if (el) setAttrIfChanged(el, 'aria-label', spotPinAriaLabel(s));
      }
    }
    for (const p of platforms) {
      if (stackChanged(`transit:${p.id}`)) {
        const el = transitPinEls.get(p.id);
        if (el) setAttrIfChanged(el, 'aria-label', transitPinAriaLabel(p));
      }
    }
    for (const n of enrichedNpcs) {
      if (stackChanged(`npc:${n.id}`)) {
        const el = npcPinEls.get(n.id);
        if (el) setAttrIfChanged(el, 'aria-label', npcPinAriaLabel(n));
      }
    }
  }

  function selectClusterPinEntry(kind, item, triggerEl) {
    if (kind === 'transit') {
      selectTransitPlatform(item, { center: false, trigger: triggerEl });
    } else if (kind === 'npc') {
      selectJournalEntity('npc', item, { center: false, trigger: triggerEl });
    } else {
      selectJournalEntity('spot', item, { center: false, trigger: triggerEl });
    }
  }

  function formatPickerEntryMeta(entry) {
    if (entry.kind === 'transit') {
      const p = entry.item;
      const typeLabel = p.isCable ? t('map.cableCarTerminal') : t('map.trolleyStation');
      if (!p.spotId) return typeLabel;
      const statusLabel = isPlatformDiscovered(p) ? t('map.discovered') : t('map.undiscovered');
      return `${typeLabel} · ${statusLabel}`;
    }
    if (entry.kind === 'npc') {
      const n = entry.item;
      const roleLabel = localizeNpc(n).role || t('map.legendResidents');
      const statusLabel = metNpcs.has(n.id) ? t('map.discovered') : t('map.undiscovered');
      return `${roleLabel} · ${statusLabel}`;
    }
    const s = entry.item;
    const categoryLabel = localizedCategoryLabel(s.category);
    const statusLabel = discoveredSpots.has(s.id) ? t('map.discovered') : t('map.undiscovered');
    return `${categoryLabel} · ${statusLabel}`;
  }

  function ensurePickerItemButton(index) {
    let pooled = pickerItemPool[index];
    if (pooled) return pooled;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'map-pin-picker-item';
    const main = document.createElement('span');
    main.className = 'map-pin-picker-item-main';
    const nameEl = document.createElement('span');
    nameEl.className = 'map-pin-picker-item-name';
    const metaEl = document.createElement('span');
    metaEl.className = 'map-pin-picker-item-meta';
    main.append(nameEl, metaEl);
    const elevEl = document.createElement('span');
    elevEl.className = 'map-pin-picker-item-elev';
    btn.append(main, elevEl);
    pooled = { btn, nameEl, metaEl, elevEl, entry: null };
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const targetEntry = pooled.entry;
      const trigger = openPickerState?.triggerEl ?? null;
      closePinPicker({ restoreFocus: false, announce: false });
      if (!targetEntry) return;
      selectClusterPinEntry(targetEntry.kind, targetEntry.item, trigger);
    });
    pickerItemPool[index] = pooled;
    return pooled;
  }

  function positionPinPicker(anchorX, anchorY) {
    if (!pinPicker || typeof mapSvg?.getBoundingClientRect !== 'function') return;
    const svgRect = mapSvg.getBoundingClientRect();
    const stageRect =
      typeof mapStage?.getBoundingClientRect === 'function'
        ? mapStage.getBoundingClientRect()
        : svgRect;
    if (!svgRect || svgRect.width <= 0 || svgRect.height <= 0 || !stageRect) return;
    const w = vbW / zoom;
    const h = vbH / zoom;
    if (w <= 0 || h <= 0) return;
    const left = centerX - w / 2;
    const top = centerY - h / 2;
    const scale = Math.min(svgRect.width / w, svgRect.height / h);
    if (!Number.isFinite(scale) || scale <= 0) return;
    const originX = (svgRect.left ?? 0) - (stageRect.left ?? 0) + (svgRect.width - w * scale) / 2;
    const originY = (svgRect.top ?? 0) - (stageRect.top ?? 0) + (svgRect.height - h * scale) / 2;
    const screenX = originX + (anchorX - left) * scale;
    const screenY = originY + (anchorY - top) * scale;

    const pad = 12;
    const pickerW = Math.min(286, Math.max(180, stageRect.width - pad * 2));
    const measuredH = pinPicker.offsetHeight > 0 ? pinPicker.offsetHeight : 168;
    const pickerH = Math.min(280, measuredH);

    let nextLeft = screenX + 20;
    if (nextLeft + pickerW > stageRect.width - pad) {
      nextLeft = screenX - pickerW - 20;
    }
    nextLeft = Math.max(pad, Math.min(stageRect.width - pickerW - pad, nextLeft));

    let nextTop = screenY - pickerH * 0.45;
    nextTop = Math.max(pad, Math.min(stageRect.height - pickerH - pad, nextTop));

    pinPicker.style?.setProperty?.('--picker-left', `${Math.round(nextLeft)}px`);
    pinPicker.style?.setProperty?.('--picker-top', `${Math.round(nextTop)}px`);
  }

  function renderPinPickerEntries(entries) {
    if (!pinPicker || !pinPickerList) return;
    if (pinPickerTitle) {
      const residentsOnly = entries.length > 0 && entries.every((entry) => entry.kind === 'npc');
      setTextIfChanged(
        pinPickerTitle,
        t(residentsOnly ? 'map.pickerResidentsHeading' : 'map.pickerHeading', {
          count: entries.length,
        }),
      );
    }
    const desiredButtons = [];
    for (let i = 0; i < entries.length; i += 1) {
      const entry = entries[i];
      const pooled = ensurePickerItemButton(i);
      pooled.entry = entry;
      setTextIfChanged(pooled.nameEl, getPinEntryTitle(entry));
      setTextIfChanged(pooled.metaEl, formatPickerEntryMeta(entry));
      setTextIfChanged(pooled.elevEl, formatLocalizedElevation(entry.floor));
      pooled.btn.dataset.pinKind = entry.kind;
      pooled.btn.dataset.pinId = entry.id;
      desiredButtons.push(pooled.btn);
    }
    reconcileChildren(pinPickerList, desiredButtons);
  }

  function closePinPicker({ restoreFocus = false, announce = false } = {}) {
    const wasOpen = Boolean(openPickerState) || Boolean(pinPicker && !pinPicker.hidden);
    if (!wasOpen) return false;
    const triggerEl = openPickerState?.triggerEl ?? null;
    openPickerState = null;
    triggerEl?.removeAttribute?.('aria-expanded');
    if (pinPicker) {
      pinPicker.hidden = true;
    }
    if (announce) {
      announcer?.announce?.(t('map.pickerClosedAnnounce'), { dedupeKey: 'map-pin-picker' });
    }
    if (restoreFocus) {
      const target = resolveReturnFocusTarget(triggerEl, null, mapStage);
      target?.focus?.({ preventScroll: true });
    }
    return true;
  }

  function openPinPicker(entries, { triggerEl = null, anchorX, anchorY } = {}) {
    if (!pinPicker || !pinPickerList || entries.length === 0) {
      const first = entries[0];
      if (!first) return;
      selectClusterPinEntry(first.kind, first.item, triggerEl);
      return;
    }
    if (openPickerState?.triggerEl && openPickerState.triggerEl !== triggerEl) {
      openPickerState.triggerEl.removeAttribute?.('aria-expanded');
    }
    openPickerState = { entries, anchorX, anchorY, triggerEl };
    triggerEl?.setAttribute?.('aria-expanded', 'true');
    renderPinPickerEntries(entries);
    pinPicker.hidden = false;
    positionPinPicker(anchorX, anchorY);
    pinPickerList.children?.[0]?.focus?.({ preventScroll: true });
    const residentsOnly = entries.every((entry) => entry.kind === 'npc');
    announcer?.announce?.(
      t(residentsOnly ? 'map.pickerResidentsOpenedAnnounce' : 'map.pickerOpenedAnnounce', {
        count: entries.length,
      }),
      {
        dedupeKey: 'map-pin-picker',
      },
    );
  }

  function activateClusterPin(kind, item, triggerEl) {
    if (!pinPicker || !pinPickerList) {
      selectClusterPinEntry(kind, item, triggerEl);
      return;
    }
    const overlapping = collectOverlappingClusterPins(kind, item.id);
    if (overlapping.length <= 1) {
      closePinPicker({ restoreFocus: false, announce: false });
      selectClusterPinEntry(kind, item, triggerEl);
      return;
    }
    openPinPicker(overlapping, {
      triggerEl,
      anchorX: item.vx,
      anchorY: item.vy,
    });
  }

  function renderStaticPins() {
    modalTransitLayer.replaceChildren();
    transitPinEls.clear();
    for (const p of platforms) {
      const locName = localizeStation(p);
      const symbolId = p.isCable ? '#map-pin-cable' : '#map-pin-trolley';
      const children = [
        svgEl('use', {
          class: 'pin-shape',
          href: symbolId,
          x: '-10',
          y: '-10',
          width: '20',
          height: '20',
        }),
      ];
      if (p.showLabel) {
        const layout = getTransitLabelLayout(p, mapBounds);
        const label = svgEl('text', {
          class: 'pin-label',
          x: String(layout.x),
          y: String(layout.y),
          'text-anchor': layout.anchor,
        });
        label.textContent = locName;
        children.push(label);
      }
      const g = createInteractivePin({
        className: `map-pin transit-pin ${p.isCable ? 'cable-pin' : 'trolley-pin'}${isPlatformDiscovered(p) ? ' is-discovered' : ''}`,
        x: p.vx,
        y: p.vy,
        category: 'transit',
        idAttr: 'data-pin-id',
        idValue: p.id,
        ariaLabel: transitPinAriaLabel(p),
        hitRadius: TRANSIT_HIT_RADIUS,
        children,
        onActivate: (el) => activateClusterPin('transit', p, el),
      });
      modalTransitLayer.append(g);
      transitPinEls.set(p.id, g);
    }

    modalLandmarksLayer.replaceChildren();
    spotPinEls.clear();
    for (const s of enrichedSpots) {
      if (s.kind === 'station') continue;
      const locSpot = localizeSpot(s);
      const isDiscovered = discoveredSpots.has(s.id);
      const label = svgEl('text', { class: 'pin-label', x: '8', y: '3' });
      label.textContent = locSpot.name;
      const g = createInteractivePin({
        className: 'map-pin landmark-pin',
        x: s.vx,
        y: s.vy,
        category: s.category,
        idAttr: 'data-pin-id',
        idValue: s.id,
        ariaLabel: spotPinAriaLabel(s),
        hitRadius: LANDMARK_HIT_RADIUS,
        children: [
          svgEl('circle', { class: 'pin-halo', r: '10', cx: '0', cy: '0' }),
          svgEl('use', {
            class: 'pin-dot',
            href: isDiscovered ? '#map-pin-landmark-discovered' : '#map-pin-landmark-undiscovered',
            x: '-10',
            y: '-10',
            width: '20',
            height: '20',
          }),
          label,
        ],
        onActivate: (el) => activateClusterPin('spot', s, el),
      });
      if (s.visualOffsetX || s.visualOffsetY) {
        const anchorDx = (-s.visualOffsetX).toFixed(2);
        const anchorDy = (-s.visualOffsetY).toFixed(2);
        const tick = svgEl('line', {
          class: 'pin-anchor-tick',
          x1: anchorDx,
          y1: anchorDy,
          x2: '0',
          y2: '0',
          'aria-hidden': 'true',
        });
        const dot = svgEl('circle', {
          class: 'pin-anchor-dot',
          cx: anchorDx,
          cy: anchorDy,
          r: '1.6',
          'aria-hidden': 'true',
        });
        const scaleGroup = g.children[0];
        if (scaleGroup && typeof g.insertBefore === 'function') {
          g.insertBefore(dot, scaleGroup);
          g.insertBefore(tick, scaleGroup);
        } else if (scaleGroup) {
          g.children.unshift(dot, tick);
          dot.parentElement = g;
          tick.parentElement = g;
        }
      }
      modalLandmarksLayer.append(g);
      spotPinEls.set(s.id, g);
    }
    lastClusterSignature = '';
  }

  function refreshCategoryPinLabels(entities, pinMap, localize, getAriaLabel) {
    for (const entity of entities) {
      const g = pinMap.get(entity.id);
      if (!g) continue;
      const loc = localize(entity);
      g.setAttribute('aria-label', getAriaLabel(entity));
      const label = g.querySelector('.pin-label');
      if (label) label.textContent = loc.name;
    }
  }

  function updateStaticPinLabels() {
    if (
      (platforms.length > 0 && transitPinEls.size === 0) ||
      (enrichedSpots.some((s) => s.kind !== 'station') && spotPinEls.size === 0)
    ) {
      renderStaticPins();
      updatePinStates();
      return;
    }
    for (const p of platforms) {
      const g = transitPinEls.get(p.id);
      if (!g) continue;
      const locName = localizeStation(p);
      g.setAttribute('aria-label', transitPinAriaLabel(p));
      if (p.showLabel) {
        const label = g.querySelector('.pin-label');
        if (label) label.textContent = locName;
      }
    }
    refreshCategoryPinLabels(enrichedSpots, spotPinEls, localizeSpot, spotPinAriaLabel);
    refreshCategoryPinLabels(enrichedNpcs, npcPinEls, localizeNpc, npcPinAriaLabel);
    refreshCategoryPinLabels(
      enrichedAlebrijes,
      alebrijePinEls,
      localizeAlebrije,
      alebrijePinAriaLabel,
    );
  }

  function setPinInteractive(el, interactive) {
    const nextTabindex = interactive ? '0' : '-1';
    if (el.getAttribute('tabindex') !== nextTabindex) {
      el.setAttribute('tabindex', nextTabindex);
    }
    if (interactive) {
      if (el.hasAttribute('aria-hidden')) el.removeAttribute('aria-hidden');
    } else if (el.getAttribute('aria-hidden') !== 'true') {
      el.setAttribute('aria-hidden', 'true');
    }
  }

  function syncModalVisitorPinState(entry, { selected, interactive, dimmed, searchMatch }) {
    if (entry.lastSelected !== selected) {
      entry.lastSelected = selected;
      entry.modalGroup.classList.toggle('is-selected', selected);
    }
    if (entry.lastInteractive !== interactive) {
      entry.lastInteractive = interactive;
      setPinInteractive(entry.modalGroup, interactive);
    }
    if (entry.lastDimmed !== dimmed) {
      entry.lastDimmed = dimmed;
      entry.modalGroup.classList.toggle('is-dimmed', dimmed);
    }
    if (entry.lastSearchMatch !== searchMatch) {
      entry.lastSearchMatch = searchMatch;
      entry.modalGroup.classList.toggle('is-search-match', searchMatch);
    }
  }

  function updatePinStates() {
    const hasSearch = searchQuery.length > 0;
    for (const s of enrichedSpots) {
      const el = spotPinEls.get(s.id);
      if (!el) continue;
      const found = discoveredSpots.has(s.id);
      el.classList.toggle('is-discovered', found);
      const pinDot = el.querySelector('.pin-dot');
      if (pinDot) {
        setAttrIfChanged(
          pinDot,
          'href',
          found ? '#map-pin-landmark-discovered' : '#map-pin-landmark-undiscovered',
        );
      }
      setAttrIfChanged(el, 'aria-label', spotPinAriaLabel(s));
      el.classList.toggle('is-selected', selectedPin?.kind === 'spot' && selectedPin.id === s.id);
      const visible =
        (activeFilter === 'all' || activeFilter === s.category) &&
        matchesElevationTier(s.floor, activeElevationTier) &&
        matchesSpotSearch(s, searchQuery);
      el.classList.toggle('is-dimmed', !visible);
      el.classList.toggle('is-search-match', hasSearch && visible);
      setPinInteractive(el, visible);
    }
    for (const p of platforms) {
      const el = transitPinEls.get(p.id);
      if (!el) continue;
      el.classList.toggle('is-discovered', isPlatformDiscovered(p));
      setAttrIfChanged(el, 'aria-label', transitPinAriaLabel(p));
      el.classList.toggle(
        'is-selected',
        selectedPin?.kind === 'transit' && selectedPin.id === p.id,
      );
      const visible =
        (activeFilter === 'all' || activeFilter === 'transit') &&
        matchesElevationTier(p.floor, activeElevationTier) &&
        matchesStationSearch(p, searchQuery);
      el.classList.toggle('is-dimmed', !visible);
      el.classList.toggle('is-search-match', hasSearch && visible);
      setPinInteractive(el, visible);
    }
    const visitorsVisible = activeFilter === 'all' || activeFilter === 'visitors';
    modalVisitorsLayer.classList.toggle('is-dimmed', !visitorsVisible);
    const others = getOthers();
    for (const entry of visitorPins.values()) {
      if (!entry.modalGroup) continue;
      const player = others.get(entry.id);
      let pinVisible =
        visitorsVisible && (!player || matchesElevationTier(player.floor, activeElevationTier));
      if (pinVisible && searchQuery && player) {
        const rawDistrict = districtOf(player.x, player.north, player.floor);
        pinVisible = matchesVisitorSearch(
          { name: player.name, district: rawDistrict },
          searchQuery,
        );
      }
      syncModalVisitorPinState(entry, {
        selected: selectedPin?.kind === 'visitor' && selectedPin.id === entry.id,
        interactive: pinVisible,
        dimmed: !pinVisible,
        searchMatch: hasSearch && pinVisible,
      });
    }
    syncNpcPinLayer(hasSearch);
    syncAlebrijePinLayer(hasSearch);
    syncPinClusters();
    syncElevationSearchHint();
  }

  function syncNpcPinLayer(hasSearch = searchQuery.length > 0) {
    syncCharacterLayer({
      layer: modalNpcsLayer,
      entities: enrichedNpcs,
      kind: 'npc',
      filterKey: 'npcs',
      discoveredSet: metNpcs,
      matchesSearch: matchesNpcSearch,
      ensurePin: (n) => ensureCharacterPin(n, npcPinConfig),
      getAriaLabel: npcPinAriaLabel,
      getLabelText: (n) => localizeNpc(n).name,
      hasSearch,
      mountedIds: mountedNpcPinIds,
    });
  }

  function syncAlebrijePinLayer(hasSearch = searchQuery.length > 0) {
    syncCharacterLayer({
      layer: modalAlebrijesLayer,
      entities: enrichedAlebrijes,
      kind: 'alebrije',
      filterKey: 'alebrijes',
      discoveredSet: spottedAlebrijes,
      matchesSearch: matchesAlebrijeSearch,
      matchesTier: matchesAlebrijeElevationTier,
      ensurePin: (a) => ensureCharacterPin(a, alebrijePinConfig),
      getAriaLabel: alebrijePinAriaLabel,
      getLabelText: (a) => localizeAlebrije(a).name,
      hasSearch,
    });
  }

  function syncCharacterLayer({
    layer,
    entities,
    kind,
    filterKey,
    discoveredSet,
    matchesSearch,
    matchesTier = (entity, tier) => matchesElevationTier(entity.floor, tier),
    ensurePin,
    getAriaLabel,
    getLabelText,
    hasSearch,
    mountedIds = null,
  }) {
    if (!layer || !districtInitialized || modal.hidden) return;
    mountedIds?.clear();
    const desiredPins = [];
    for (const entity of entities) {
      const isSelected = selectedPin?.kind === kind && selectedPin.id === entity.id;
      const searchMatch = hasSearch && matchesSearch(entity, searchQuery);
      const tierMatch = matchesTier(entity, activeElevationTier);
      const filterMatch =
        (activeFilter === filterKey && (!hasSearch || searchMatch)) ||
        (activeFilter === 'all' && searchMatch);
      const onTierVisible = tierMatch && (filterMatch || isSelected);
      if (!onTierVisible && !isSelected) continue;
      const dimmed = !tierMatch;
      const el = ensurePin(entity);
      setAttrIfChanged(
        el,
        'transform',
        `translate(${entity.vx.toFixed(2)} ${entity.vy.toFixed(2)})`,
      );
      el.classList.toggle('is-discovered', discoveredSet.has(entity.id));
      el.classList.toggle('is-selected', isSelected);
      el.classList.toggle('is-dimmed', dimmed);
      el.classList.toggle('is-search-match', searchMatch && !dimmed);
      setAttrIfChanged(el, 'aria-label', getAriaLabel(entity));
      const label = el.querySelector('.pin-label');
      if (label) setTextIfChanged(label, getLabelText(entity));
      setPinInteractive(el, !dimmed);
      desiredPins.push(el);
      if (mountedIds && !dimmed) mountedIds.add(entity.id);
    }
    if (desiredPins.length > 0 || (layer.children?.length ?? 0) > 0) {
      reconcileChildren(layer, desiredPins);
    }
  }

  function selectTransitPlatform(
    p,
    { center = false, trigger = null, preserveTrigger = false } = {},
  ) {
    const stationType = p.isCable ? t('map.cableCarTerminal') : t('map.trolleyStation');
    const hasLinkedSpot = Boolean(p.spotId);
    selectPin(
      {
        kind: 'transit',
        id: p.id,
        spotId: p.spotId ?? null,
        title: localizeStation(p),
        district: localizedDistrict(p.district),
        floor: p.floor,
        x: p.x,
        north: p.north,
        ...(hasLinkedSpot
          ? {
              ...discoveryStatus(isPlatformDiscovered(p)),
              extra: stationType,
            }
          : {
              status: stationType,
              statusTone: 'transit',
            }),
      },
      { center, trigger, preserveTrigger },
    );
  }

  function syncDetailCardOffset({ forceMeasure = false } = {}) {
    const hasCard = Boolean(selectedPin) && !detailCard.hidden;
    if (lastHasDetailCard !== hasCard) {
      lastHasDetailCard = hasCard;
      mapStage.classList.toggle('has-detail-card', hasCard);
    }
    if (!hasCard) {
      if (lastDetailCardHeight !== '') {
        lastDetailCardHeight = '';
        mapStage.style.removeProperty?.('--detail-card-height');
      }
      return;
    }
    if (!forceMeasure && lastDetailCardHeight !== '') return;
    const height = detailCard.offsetHeight;
    if (height > 0) {
      const nextHeight = `${height}px`;
      if (lastDetailCardHeight !== nextHeight) {
        lastDetailCardHeight = nextHeight;
        mapStage.style.setProperty('--detail-card-height', nextHeight);
      }
    } else if (lastDetailCardHeight !== '') {
      lastDetailCardHeight = '';
      mapStage.style.removeProperty?.('--detail-card-height');
    }
  }

  function renderDetailCard({ forceMeasure = false } = {}) {
    if (!selectedPin) {
      if (!detailCard.hidden || lastDetailRenderKey !== '' || lastHasDetailCard !== false) {
        setElementHidden(detailCard, true, {
          candidates: [getActiveTabBtn(), tabVisitorsBtn, tabJournalBtn, mapSearchInput, closeBtn],
        });
        lastDetailMetaKey = '';
        lastDetailRenderKey = '';
        syncDetailCardOffset();
      }
      return;
    }

    const elevText =
      selectedPin.kind === 'alebrije' && Number.isFinite(selectedPin.orbitFloor)
        ? formatLocalizedSkyAltitude(selectedPin.orbitFloor)
        : formatLocalizedElevation(selectedPin.floor);
    const statusTone = selectedPin.statusTone || 'muted';
    const isQuietVisitor = selectedPin.kind === 'visitor' && Boolean(selectedPin.quiet);
    const unavailableReason =
      selectedPin.kind === 'visitor'
        ? (selectedPin.unavailableReason ?? (isQuietVisitor ? 'quiet' : null))
        : null;
    const unavailableTitle =
      unavailableReason === 'quiet'
        ? t('quiet.unavailableTitle')
        : unavailableReason === 'busy'
          ? t('presence.busyUnavailableTitle')
          : '';
    const quietBadgeText = isQuietVisitor ? t('hud.quietBadge') : '';
    const isAlebrije = selectedPin.kind === 'alebrije';
    const archetypeText = isAlebrije && selectedPin.archetype ? selectedPin.archetype : '';
    const swatchA = isAlebrije
      ? formatAlebrijeColor(selectedPin.colA, DEFAULT_ALEBRIJE_COLOR_A)
      : '';
    const swatchB = isAlebrije
      ? formatAlebrijeColor(selectedPin.colB, DEFAULT_ALEBRIJE_COLOR_B)
      : '';
    const isNpc = selectedPin.kind === 'npc';
    const npcRoleText = isNpc && selectedPin.role ? selectedPin.role : '';
    const npcSoundText = isNpc && selectedPin.soundLabel ? selectedPin.soundLabel : '';
    const isMusicalNpc = isNpc && Boolean(selectedPin.isMusical);
    const performerBadgeLabel = isMusicalNpc ? t('map.residentPerformerBadgeAria') : '';
    const metaKey = `${selectedPin.district}|${elevText}|${selectedPin.status}|${statusTone}|${quietBadgeText}|${archetypeText}|${swatchA}|${swatchB}|${npcRoleText}|${npcSoundText}|${isMusicalNpc ? '1' : '0'}|${performerBadgeLabel}`;

    const extraText = unavailableTitle
      ? selectedPin.extra
        ? `${unavailableTitle} · ${selectedPin.extra}`
        : unavailableTitle
      : (selectedPin.extra ?? '');

    const isCurrentWaypoint = Boolean(
      waypoint && waypoint.kind === selectedPin.kind && waypoint.id === selectedPin.id,
    );
    const waypointBtnText = isCurrentWaypoint ? t('map.clearWaypoint') : t('map.setWaypoint');

    const followVisible = Boolean(
      detailFollowBtn && selectedPin.kind === 'visitor' && !isBlocked(selectedPin.id),
    );
    const following = followVisible ? Boolean(isFollowingVisitor?.(selectedPin.id)) : false;
    const canFollow =
      selectedPin.kind === 'visitor'
        ? selectedPin.canFollow !== false && !isQuietVisitor && !isBlocked(selectedPin.id)
        : false;
    const followDisabled = followVisible && !canFollow && !following;
    const followBtnText = followVisible
      ? following
        ? t('follow.active')
        : t('follow.action')
      : '';
    const followBtnTitle = followDisabled ? unavailableTitle : '';
    const followBtnAria = followVisible
      ? following
        ? t('follow.activeAria', { name: selectedPin.title })
        : canFollow
          ? t('follow.actionAria', { name: selectedPin.title })
          : t(unavailableReason === 'busy' ? 'follow.actionBusyAria' : 'follow.actionQuietAria', {
              name: selectedPin.title,
            })
      : '';

    const canJump =
      selectedPin.kind === 'visitor'
        ? selectedPin.canJump !== false && !isQuietVisitor
        : selectedPin.kind === 'spot' || selectedPin.kind === 'transit';
    const warpBtnText = detailWarpBtn
      ? selectedPin.kind === 'spot' || selectedPin.kind === 'transit'
        ? t('teleport.warpHere')
        : selectedPin.kind === 'visitor'
          ? t('teleport.jumpTo')
          : ''
      : '';
    const warpBtnTitle =
      detailWarpBtn && selectedPin.kind === 'visitor' && !canJump ? unavailableTitle : '';
    const warpBtnAria = detailWarpBtn
      ? selectedPin.kind === 'spot' || selectedPin.kind === 'transit'
        ? t('teleport.warpToAria', { name: selectedPin.title })
        : selectedPin.kind === 'visitor'
          ? canJump
            ? t('teleport.jumpToAria', { name: selectedPin.title })
            : t(
                unavailableReason === 'busy'
                  ? 'teleport.jumpToBusyAria'
                  : 'teleport.jumpToQuietAria',
                { name: selectedPin.title },
              )
          : ''
      : '';

    const copyLinkSpotId =
      selectedPin.kind === 'spot'
        ? selectedPin.id
        : selectedPin.kind === 'transit'
          ? (selectedPin.spotId ?? null)
          : null;
    const copyLinkVisible = Boolean(detailCopyLinkBtn && copyLinkSpotId);
    const copyLinkBtnText = copyLinkVisible ? t('map.copyLink') : '';
    const copyLinkBtnAria = copyLinkVisible
      ? t('map.copyLinkAria', { name: selectedPin.title })
      : '';

    const npcQuotes =
      isNpc && Array.isArray(selectedPin.quotes) && selectedPin.quotes.length > 1
        ? selectedPin.quotes
        : null;
    const npcQuoteIndex = npcQuotes
      ? Math.max(0, Math.min(selectedPin.quoteIndex ?? 0, npcQuotes.length - 1))
      : 0;
    const activeNpcQuote = npcQuotes ? npcQuotes[npcQuoteIndex] : null;
    const quoteTagText = activeNpcQuote ? t(activeNpcQuote.tagKey) : '';
    const quoteCounterText = npcQuotes
      ? t('map.quoteCounter', { index: npcQuoteIndex + 1, total: npcQuotes.length })
      : '';
    const quotePrevText = npcQuotes ? t('map.quotePrev') : '';
    const quotePrevAria = npcQuotes ? t('map.quotePrevAria') : '';
    const quoteNextText = npcQuotes ? t('map.quoteNext') : '';
    const quoteNextAria = npcQuotes ? t('map.quoteNextAria') : '';

    const detailRenderKey = `${selectedPin.kind}|${selectedPin.id}|${selectedPin.title}|${metaKey}|${extraText}|${quoteTagText}|${quoteCounterText}|${quotePrevText}|${quotePrevAria}|${quoteNextText}|${quoteNextAria}|${isCurrentWaypoint ? '1' : '0'}|${waypointBtnText}|${followVisible ? '1' : '0'}|${following ? '1' : '0'}|${canFollow ? '1' : '0'}|${followBtnText}|${followBtnTitle}|${followBtnAria}|${canJump ? '1' : '0'}|${warpBtnText}|${warpBtnTitle}|${warpBtnAria}|${copyLinkVisible ? '1' : '0'}|${copyLinkBtnText}|${copyLinkBtnAria}`;
    if (!detailCard.hidden && detailRenderKey === lastDetailRenderKey) {
      if (forceMeasure) syncDetailCardOffset({ forceMeasure: true });
      return;
    }
    lastDetailRenderKey = detailRenderKey;

    if (detailCard.hidden) detailCard.hidden = false;
    setTextIfChanged(detailTitle, selectedPin.title);

    if (metaKey !== lastDetailMetaKey) {
      lastDetailMetaKey = metaKey;
      detailMeta.replaceChildren();
      const districtSpan = document.createElement('span');
      const prefixParts = [];
      if (archetypeText) prefixParts.push(archetypeText);
      if (npcRoleText) prefixParts.push(npcRoleText);
      if (npcSoundText) prefixParts.push(npcSoundText);
      const metaPrefix = prefixParts.length > 0 ? `${prefixParts.join(' · ')} · ` : '';
      districtSpan.textContent = `${metaPrefix}${selectedPin.district} · ${elevText} · `;
      const statusSpan = document.createElement('span');
      statusSpan.className = `detail-status detail-status-${statusTone}`;
      statusSpan.textContent = selectedPin.status;
      if (isQuietVisitor) {
        const quietBadge = document.createElement('span');
        quietBadge.className = 'detail-quiet-badge';
        quietBadge.textContent = quietBadgeText;
        detailMeta.append(districtSpan, statusSpan, quietBadge);
      } else if (isAlebrije) {
        const swatchSpan = document.createElement('span');
        swatchSpan.className = 'alebrije-swatch detail-alebrije-swatch';
        swatchSpan.setAttribute('aria-hidden', 'true');
        syncAlebrijeSwatch(swatchSpan, selectedPin.colA, selectedPin.colB);
        detailMeta.append(districtSpan, statusSpan, swatchSpan);
      } else if (isMusicalNpc) {
        const performerBadge = document.createElement('span');
        performerBadge.className = 'performer-badge detail-performer-badge';
        performerBadge.setAttribute('title', performerBadgeLabel);
        const noteGlyph = document.createElement('span');
        noteGlyph.setAttribute('aria-hidden', 'true');
        noteGlyph.textContent = '♪';
        const noteSr = document.createElement('span');
        noteSr.className = 'sr-only';
        noteSr.textContent = ` ${performerBadgeLabel}`;
        performerBadge.append(noteGlyph, noteSr);
        detailMeta.append(districtSpan, statusSpan, performerBadge);
      } else {
        detailMeta.append(districtSpan, statusSpan);
      }
    }

    if (extraText) {
      setTextIfChanged(detailExtra, extraText);
      detailExtra.hidden = false;
    } else {
      setTextIfChanged(detailExtra, '');
      detailExtra.hidden = true;
    }

    if (detailQuoteStepper) {
      if (npcQuotes) {
        if (detailQuoteStepper.hidden) detailQuoteStepper.hidden = false;
        if (detailQuoteTag) setTextIfChanged(detailQuoteTag, quoteTagText);
        if (detailQuoteCounter) setTextIfChanged(detailQuoteCounter, quoteCounterText);
        if (detailQuotePrevBtn) {
          setTextIfChanged(detailQuotePrevBtn, quotePrevText);
          setAttrIfChanged(detailQuotePrevBtn, 'aria-label', quotePrevAria);
        }
        if (detailQuoteNextBtn) {
          setTextIfChanged(detailQuoteNextBtn, quoteNextText);
          setAttrIfChanged(detailQuoteNextBtn, 'aria-label', quoteNextAria);
        }
      } else {
        setElementHidden(detailQuoteStepper, true, {
          candidates: [
            detailWaypointBtn,
            detailWarpBtn,
            detailFollowBtn,
            detailCopyLinkBtn,
            detailCloseBtn,
          ],
        });
      }
    }

    setTextIfChanged(detailWaypointBtn, waypointBtnText);
    detailWaypointBtn.classList.toggle('is-active', isCurrentWaypoint);

    const warpVisible = Boolean(
      detailWarpBtn &&
        (selectedPin.kind === 'spot' ||
          selectedPin.kind === 'transit' ||
          selectedPin.kind === 'visitor'),
    );
    const warpDisabled = selectedPin.kind === 'visitor' ? !canJump : false;

    // Reveal or enable detail controls first so they are focusable candidates before hiding/disabling siblings.
    if (detailFollowBtn && followVisible) {
      setElementHidden(detailFollowBtn, false);
      if (!followDisabled) setElementDisabled(detailFollowBtn, false);
    }
    if (detailWarpBtn && warpVisible) {
      setElementHidden(detailWarpBtn, false);
      if (!warpDisabled) setElementDisabled(detailWarpBtn, false);
    }
    if (detailCopyLinkBtn && copyLinkVisible) {
      setElementHidden(detailCopyLinkBtn, false);
    }

    if (detailFollowBtn) {
      if (followVisible) {
        if (followDisabled) {
          setElementDisabled(detailFollowBtn, true, {
            candidates: [detailWaypointBtn, detailWarpBtn, detailCopyLinkBtn, detailCloseBtn],
          });
        }
        detailFollowBtn.classList.toggle('is-active', following);
        setAttrIfChanged(detailFollowBtn, 'aria-pressed', String(following));
        setTextIfChanged(detailFollowBtn, followBtnText);
        if (followDisabled) {
          setAttrIfChanged(detailFollowBtn, 'title', followBtnTitle);
        } else {
          detailFollowBtn.removeAttribute('title');
        }
        setAttrIfChanged(detailFollowBtn, 'aria-label', followBtnAria);
      } else {
        setElementHidden(detailFollowBtn, true, {
          candidates: [detailWaypointBtn, detailWarpBtn, detailCopyLinkBtn, detailCloseBtn],
        });
        setElementDisabled(detailFollowBtn, false);
        detailFollowBtn.removeAttribute('title');
        detailFollowBtn.classList.remove('is-active');
        setAttrIfChanged(detailFollowBtn, 'aria-pressed', 'false');
      }
    }

    if (detailWarpBtn) {
      if (selectedPin.kind === 'spot' || selectedPin.kind === 'transit') {
        detailWarpBtn.removeAttribute('title');
        setTextIfChanged(detailWarpBtn, warpBtnText);
        setAttrIfChanged(detailWarpBtn, 'aria-label', warpBtnAria);
      } else if (selectedPin.kind === 'visitor') {
        if (warpDisabled) {
          setElementDisabled(detailWarpBtn, true, {
            candidates: [detailWaypointBtn, detailFollowBtn, detailCopyLinkBtn, detailCloseBtn],
          });
        }
        setTextIfChanged(detailWarpBtn, warpBtnText);
        if (!canJump) {
          setAttrIfChanged(detailWarpBtn, 'title', warpBtnTitle);
          setAttrIfChanged(detailWarpBtn, 'aria-label', warpBtnAria);
        } else {
          detailWarpBtn.removeAttribute('title');
          setAttrIfChanged(detailWarpBtn, 'aria-label', warpBtnAria);
        }
      } else {
        setElementHidden(detailWarpBtn, true, {
          candidates: [detailWaypointBtn, detailFollowBtn, detailCopyLinkBtn, detailCloseBtn],
        });
        setElementDisabled(detailWarpBtn, false);
        detailWarpBtn.removeAttribute('title');
      }
    }
    if (detailCopyLinkBtn) {
      if (copyLinkVisible) {
        setTextIfChanged(detailCopyLinkBtn, copyLinkBtnText);
        setAttrIfChanged(detailCopyLinkBtn, 'aria-label', copyLinkBtnAria);
      } else {
        setElementHidden(detailCopyLinkBtn, true, {
          candidates: [detailWaypointBtn, detailWarpBtn, detailFollowBtn, detailCloseBtn],
        });
      }
    }
    syncDetailCardOffset({ forceMeasure: true });
  }

  let copyStatusRequestId = 0;
  let npcDialogueRequestId = 0;

  function formatCopyStatusResult(result, pinTitle) {
    if (!result || typeof result !== 'object') return '';
    if (typeof result.statusText === 'string' && result.statusText.trim()) {
      return result.statusText.trim();
    }
    if (result.copied) {
      return `${t('toast.landmarkCopiedTitle')} — ${t('toast.landmarkCopiedDetail', { name: pinTitle })}`;
    }
    if (typeof result.url === 'string' && result.url.trim()) {
      return `${t('toast.landmarkCopyFallbackTitle')}: ${result.url.trim()}`;
    }
    return t('toast.landmarkCopyFallbackTitle');
  }

  function clearDetailCopyStatus({ measure = false } = {}) {
    copyStatusRequestId += 1;
    if (!detailCopyStatus) return;
    const wasVisible = !detailCopyStatus.hidden || detailCopyStatus.textContent !== '';
    setTextIfChanged(detailCopyStatus, '');
    detailCopyStatus.hidden = true;
    if (measure && wasVisible) {
      syncDetailCardOffset({ forceMeasure: true });
    }
  }

  function dismissDetailCard({ restoreFocus = true } = {}) {
    const active = document.activeElement;
    const shouldRestore =
      restoreFocus && Boolean(active) && (detailCard.contains(active) || active === detailCloseBtn);
    const opener = detailReturnFocusTo;
    npcDialogueRequestId += 1;
    selectedNpcQuoteIndex = 0;
    selectedPin = null;
    detailReturnFocusTo = null;
    clearDetailCopyStatus();
    updatePinStates();
    renderSelectionReticle();
    renderDetailCard();
    for (const entry of journalItemEls.values()) {
      entry.btn.classList.remove('is-selected');
    }
    if (shouldRestore) {
      const target =
        resolveReturnFocusTarget(opener, null, getActiveTabBtn()) ??
        resolveReturnFocusTarget(closeBtn, null, null);
      target?.focus({ preventScroll: true });
    }
  }

  function selectPin(pin, { center = false, trigger = null, preserveTrigger = false } = {}) {
    closePinPicker({ restoreFocus: false, announce: false });
    if (!preserveTrigger) {
      const active = document.activeElement;
      const candidateTrigger =
        trigger ??
        (active && modal.contains(active) && !detailCard.contains(active) ? active : null);
      if (candidateTrigger) {
        detailReturnFocusTo = candidateTrigger;
      }
    }
    npcDialogueRequestId += 1;
    selectedNpcQuoteIndex = 0;
    selectedPin = pin;
    clearDetailCopyStatus();
    if (center) focusCoordinates(pin.x, pin.north, Math.max(zoom, 2.3));
    updatePinStates();
    renderSelectionReticle();
    renderDetailCard();
  }

  function ensureSelectedMetNpcDialogue(npcId) {
    const locale = getLocale();
    if (!npcId || !metNpcs.has(npcId) || hasNpcDialogue(locale)) return;
    const requestId = ++npcDialogueRequestId;
    void loadNpcDialogueFn(locale)
      .then(() => {
        if (requestId !== npcDialogueRequestId) return;
        if (getLocale() !== locale) return;
        if (selectedPin?.kind !== 'npc' || selectedPin.id !== npcId) return;
        if (!metNpcs.has(npcId)) return;
        const npc = enrichedNpcs.find((n) => n.id === npcId);
        if (!npc) return;
        selectedNpcQuoteIndex = 0;
        const { title, role, soundLabel, isMusical, extra, quotes, quoteIndex } =
          JOURNAL_ENTITY_DESCRIPTORS.npc.resolve(npc, selectedNpcQuoteIndex);
        Object.assign(selectedPin, {
          title,
          role,
          soundLabel,
          isMusical,
          extra,
          quotes,
          quoteIndex,
        });
        renderDetailCard({ forceMeasure: true });
      })
      .catch(() => {});
  }

  const JOURNAL_ENTITY_DESCRIPTORS = {
    spot: {
      discoveredSet: discoveredSpots,
      resolve(spot) {
        const loc = localizeSpot(spot);
        return {
          title: loc.name,
          extra: formatNearestTransit(
            spot.x,
            spot.north,
            spot.floor,
            localizedCategoryLabel(spot.category),
          ),
        };
      },
    },
    event: {
      discoveredSet: triggeredEvents,
      resolve(ev) {
        const loc = localizeEvent(ev);
        return {
          title: loc.title,
          extra: loc.detail,
        };
      },
    },
    npc: {
      discoveredSet: metNpcs,
      resolve(npc, quoteIndex = 0) {
        const loc = localizeNpc(npc);
        const met = metNpcs.has(npc.id);
        const isMusical = isMusicalPerformer(npc);
        const soundCategory = resolveNpcSoundCategory(npc);
        const soundLabel = soundCategory ? t(`map.residentSound.${soundCategory}`) : '';
        const transitText = formatNearestTransit(npc.x, npc.north, npc.floor, '');
        let storyText = '';
        let quotes = [];
        let safeIndex = 0;
        if (!met) {
          storyText = t('map.residentLockedHint');
        } else if (hasNpcDialogue(getLocale())) {
          quotes = collectNpcQuotes(loc);
          if (quotes.length > 0) {
            safeIndex = ((quoteIndex % quotes.length) + quotes.length) % quotes.length;
            storyText = `“${quotes[safeIndex].text}”`;
          }
        }
        const extra =
          transitText && storyText
            ? `${transitText}\n${storyText}`
            : transitText || storyText || loc.role;
        return {
          title: loc.name,
          role: loc.role,
          soundLabel,
          isMusical,
          extra,
          quotes,
          quoteIndex: safeIndex,
        };
      },
    },
    alebrije: {
      discoveredSet: spottedAlebrijes,
      resolve(al) {
        const loc = localizeAlebrije(al);
        return {
          title: loc.name,
          archetype: loc.archetype,
          colA: al.colA,
          colB: al.colB,
          extra: formatNearestTransit(al.x, al.north, al.floor, loc.lore),
        };
      },
    },
  };

  function selectJournalEntity(
    kind,
    entity,
    { center = true, setAsWaypoint = false, trigger = null, preserveTrigger = false } = {},
  ) {
    const descriptor = JOURNAL_ENTITY_DESCRIPTORS[kind];
    if (!descriptor || !entity) return;
    if (kind === 'npc') refreshNpcSnapshot();
    else if (kind === 'alebrije') refreshAlebrijeSnapshot();
    const { title, extra, archetype, colA, colB, role, soundLabel, isMusical, quotes, quoteIndex } =
      descriptor.resolve(entity, 0);
    selectPin(
      {
        kind,
        id: entity.id,
        title,
        district: localizedDistrict(entity.district),
        floor: entity.floor,
        ...(kind === 'alebrije' && Number.isFinite(entity.orbitFloor)
          ? { orbitFloor: entity.orbitFloor }
          : {}),
        ...(kind === 'alebrije' ? { archetype, colA, colB } : {}),
        ...(kind === 'npc' ? { role, soundLabel, isMusical, quotes, quoteIndex } : {}),
        x: entity.x,
        north: entity.north,
        ...discoveryStatus(descriptor.discoveredSet.has(entity.id)),
        extra,
      },
      { center, trigger, preserveTrigger },
    );
    if (kind === 'npc' && metNpcs.has(entity.id)) {
      ensureSelectedMetNpcDialogue(entity.id);
    }
    if (setAsWaypoint) {
      setWaypoint({
        kind,
        id: entity.id,
        title,
        x: entity.x,
        north: entity.north,
        floor: entity.floor,
        ...(kind === 'alebrije' && Number.isFinite(entity.orbitFloor)
          ? { orbitFloor: entity.orbitFloor }
          : {}),
      });
    }
  }

  function selectVisitor(player, { center = true, trigger = null, preserveTrigger = false } = {}) {
    if (!player || isBlocked(player.id)) return;
    const dist = localizedDistrict(districtOf(player.x, player.north, player.floor));
    const presenceInfo = visitorPresenceInfo(player);
    const availability = projectVisitorAvailability(player, { isBlocked });
    selectPin(
      {
        kind: 'visitor',
        id: player.id,
        title: player.name,
        district: dist,
        floor: player.floor,
        x: player.x,
        north: player.north,
        status: presenceInfo.detailText,
        statusTone: presenceInfo.detailTone,
        quiet: availability.quiet,
        unavailableReason: availability.unavailableReason,
        canFollow: availability.canFollow,
        canJump: availability.canJump,
        extra: formatNearestTransit(player.x, player.north, player.floor, ''),
      },
      { center, trigger, preserveTrigger },
    );
  }

  function syncRouteWaypointLabel() {
    if (!routeWaypointLabel) return;
    if (!waypoint) {
      setTextIfChanged(routeWaypointLabel, '');
      routeWaypointLabel.hidden = true;
      return;
    }
    const self = getSelf();
    const dist = self ? Math.hypot(waypoint.x - self.x, waypoint.north - self.north) : Number.NaN;
    setTextIfChanged(routeWaypointLabel, formatMinimapWaypointLabel(waypoint.title, dist));
    routeWaypointLabel.hidden = false;
  }

  function setWaypoint(target) {
    if (!target) {
      clearWaypoint();
      return;
    }
    trackedNpcAgent = null;
    trackedNpcSource = null;
    resetAlebrijeProjectionCache();
    waypoint = { ...target };
    renderWaypoint();
    renderDetailCard();
    onWaypointChange?.(waypoint);
  }

  function clearWaypoint() {
    if (!waypoint) return;
    waypoint = null;
    trackedNpcAgent = null;
    trackedNpcSource = null;
    resetAlebrijeProjectionCache();
    renderWaypoint();
    renderDetailCard();
    onWaypointChange?.(null);
  }

  function renderSelectionReticle() {
    const showReticle = Boolean(
      selectedPin &&
        SELECTION_RETICLE_KINDS.has(selectedPin.kind) &&
        Number.isFinite(selectedPin.x) &&
        Number.isFinite(selectedPin.north),
    );
    if (!showReticle) {
      if (selectionReticleGroup) {
        if (modalSelectionLayer) modalSelectionLayer.replaceChildren();
        else removeNode(selectionReticleGroup);
        selectionReticleGroup = null;
        lastSelectionReticleTransform = '';
        lastSelectionReticleKind = '';
      }
      return;
    }
    if (!modalSelectionLayer) {
      modalSelectionLayer = get('modal-map-selection');
      if (!modalSelectionLayer && mapSvg) {
        modalSelectionLayer = svgEl('g', {
          id: 'modal-map-selection',
          class: 'map-selection-layer',
        });
        mapSvg.append(modalSelectionLayer);
      }
    }
    if (!modalSelectionLayer) return;

    const transform = `translate(${selectedPin.x.toFixed(2)} ${(-selectedPin.north).toFixed(2)})`;
    if (!selectionReticleGroup) {
      selectionReticleGroup = svgEl('g', {
        class: 'map-selection-reticle',
        'data-selection-kind': selectedPin.kind,
        'aria-hidden': 'true',
        transform,
      });
      const inner = svgEl('g', { class: 'pin-scale-group' });
      inner.append(
        svgEl('circle', { class: 'selection-reticle-pulse', r: '15', cx: '0', cy: '0' }),
        svgEl('circle', { class: 'selection-reticle-ring', r: '10.5', cx: '0', cy: '0' }),
        svgEl('path', {
          class: 'selection-reticle-ticks',
          d: 'M 0 -17 L 0 -12 M 0 12 L 0 17 M -17 0 L -12 0 M 12 0 L 17 0',
        }),
      );
      selectionReticleGroup.append(inner);
      modalSelectionLayer.append(selectionReticleGroup);
      lastSelectionReticleTransform = transform;
      lastSelectionReticleKind = selectedPin.kind;
    } else {
      if (lastSelectionReticleTransform !== transform) {
        lastSelectionReticleTransform = transform;
        selectionReticleGroup.setAttribute('transform', transform);
      }
      if (lastSelectionReticleKind !== selectedPin.kind) {
        lastSelectionReticleKind = selectedPin.kind;
        selectionReticleGroup.setAttribute('data-selection-kind', selectedPin.kind);
      }
    }
  }

  function renderWaypoint() {
    if (!waypoint) {
      if (waypointModalGroup) {
        modalWaypointLayer.replaceChildren();
        waypointModalGroup = null;
      }
      if (waypointMiniRing || waypointMiniDot) {
        miniWaypoint.replaceChildren();
        waypointMiniRing = null;
        waypointMiniDot = null;
      }
      lastWaypointModalTransform = '';
      lastWaypointMiniX = '';
      lastWaypointMiniY = '';
      lastWaypointSvgX = Number.NaN;
      lastWaypointSvgNorth = Number.NaN;
      syncRouteWaypointLabel();
      return;
    }
    lastWaypointSvgX = waypoint.x;
    lastWaypointSvgNorth = waypoint.north;
    const xStr = waypoint.x.toFixed(2);
    const northStr = waypoint.north.toFixed(2);
    const modalTransform = `translate(${xStr} ${(-waypoint.north).toFixed(2)})`;

    // Modal waypoint beacon (non-flipped coordinates)
    if (!waypointModalGroup) {
      waypointModalGroup = svgEl('g', {
        class: 'map-waypoint-marker',
        transform: modalTransform,
      });
      const inner = svgEl('g', { class: 'pin-scale-group' });
      inner.append(
        svgEl('circle', { class: 'waypoint-pulse', r: '12', cx: '0', cy: '0' }),
        svgEl('polygon', { class: 'waypoint-diamond', points: '0,-8 6,0 0,8 -6,0' }),
      );
      waypointModalGroup.append(inner);
      modalWaypointLayer.append(waypointModalGroup);
      lastWaypointModalTransform = modalTransform;
    } else if (lastWaypointModalTransform !== modalTransform) {
      lastWaypointModalTransform = modalTransform;
      waypointModalGroup.setAttribute('transform', modalTransform);
    }

    // Minimap waypoint marker (inside scale(1 -1) group, so y = +north)
    if (!waypointMiniRing || !waypointMiniDot) {
      waypointMiniRing = svgEl('circle', {
        class: 'mini-waypoint-ring',
        cx: xStr,
        cy: northStr,
        r: '10',
      });
      waypointMiniDot = svgEl('circle', {
        class: 'mini-waypoint-dot',
        cx: xStr,
        cy: northStr,
        r: '4.5',
      });
      miniWaypoint.append(waypointMiniRing, waypointMiniDot);
      lastWaypointMiniX = xStr;
      lastWaypointMiniY = northStr;
    } else {
      if (lastWaypointMiniX !== xStr) {
        lastWaypointMiniX = xStr;
        waypointMiniRing.setAttribute('cx', xStr);
        waypointMiniDot.setAttribute('cx', xStr);
      }
      if (lastWaypointMiniY !== northStr) {
        lastWaypointMiniY = northStr;
        waypointMiniRing.setAttribute('cy', northStr);
        waypointMiniDot.setAttribute('cy', northStr);
      }
    }
    syncRouteWaypointLabel();
  }

  function checkWaypointReached({ syncCharacter = true } = {}) {
    if (syncCharacter && waypoint && (waypoint.kind === 'npc' || waypoint.kind === 'alebrije')) {
      syncTrackedCharacterWaypoint();
    }
    const self = getSelf();
    if (!waypoint || !self) return false;
    if (isAerialTarget(waypoint)) {
      return false;
    }
    if (waypoint.kind === 'visitor' && isFollowingVisitor?.(waypoint.id)) {
      return false;
    }
    const dist = Math.hypot(self.x - waypoint.x, self.north - waypoint.north);
    const floorDiff = Math.abs((self.floor ?? 0) - (waypoint.floor ?? 0));
    const floorReached = floorDiff <= WAYPOINT_REACH_FLOOR;
    if (dist <= WAYPOINT_REACH_DIST && floorReached) {
      const reached = waypoint;
      clearWaypoint();
      onWaypointReached?.(reached);
      return true;
    }
    return false;
  }

  function syncSelf({ positionChanged = true } = {}) {
    const self = getSelf();
    if (!self) return;
    if (districtInitialized && !modal.hidden) {
      const deg = ((self.angle * 180) / Math.PI).toFixed(1);
      modalSelfGroup.setAttribute(
        'transform',
        `translate(${self.x.toFixed(2)} ${(-self.north).toFixed(2)})`,
      );
      if (modalSelfArrow) modalSelfArrow.setAttribute('transform', `rotate(${deg})`);
      syncElevationBarUI();
    }
    if (positionChanged) {
      if (!checkWaypointReached() && waypoint) {
        syncRouteWaypointLabel();
      }
    }
  }

  function createVisitorEntry(player) {
    const x = player.x.toFixed(2);
    const north = player.north.toFixed(2);
    const miniDot = svgEl('circle', {
      class: 'mini-visitor-dot',
      cx: x,
      cy: north,
      r: '4',
      fill: player.color,
    });
    miniVisitors.append(miniDot);
    const entry = {
      id: player.id,
      miniDot,
      lastTransform: `translate(${x} ${north})`,
      lastCx: x,
      lastCy: north,
      lastColor: player.color,
      modalGroup: null,
      modalDot: null,
      modalTagText: null,
      lastModalTransform: '',
      lastModalColor: '',
      lastModalName: '',
      lastAriaLabel: '',
      lastDistrict: '',
      lastFloor: Number.NaN,
      lastElevation: '',
      lastLocaleRevision: -1,
      lastSelected: false,
      lastInteractive: true,
      lastDimmed: false,
      lastSearchMatch: false,
    };
    visitorPins.set(player.id, entry);
    return entry;
  }

  function updateVisitorMiniPin(
    entry,
    player,
    x = player.x.toFixed(2),
    north = player.north.toFixed(2),
  ) {
    if (entry.lastCx !== x) {
      entry.lastCx = x;
      entry.miniDot.setAttribute('cx', x);
    }
    if (entry.lastCy !== north) {
      entry.lastCy = north;
      entry.miniDot.setAttribute('cy', north);
    }
    if (entry.lastColor !== player.color) {
      entry.lastColor = player.color;
      entry.miniDot.setAttribute('fill', player.color);
    }
  }

  function visitorPinVisible(player, visitorsVisible, district = null) {
    if (!visitorsVisible) return false;
    if (!matchesElevationTier(player.floor, activeElevationTier)) return false;
    if (!searchQuery) return true;
    const resolvedDistrict = district ?? districtOf(player.x, player.north, player.floor);
    return matchesVisitorSearch({ name: player.name, district: resolvedDistrict }, searchQuery);
  }

  function ensureModalVisitorPin(
    entry,
    player,
    pinVisible,
    { district = null, modalTransform = null } = {},
  ) {
    const resolvedDistrict = district ?? districtOf(player.x, player.north, player.floor);
    const floor = Number.isFinite(player.floor) ? player.floor : 0;

    const isSelected = selectedPin?.kind === 'visitor' && selectedPin.id === player.id;
    const isDimmed = !pinVisible;
    const isSearchMatch = searchQuery.length > 0 && pinVisible;

    if (!entry.modalGroup) {
      const resolvedTransform =
        modalTransform ?? `translate(${player.x.toFixed(2)} ${(-player.north).toFixed(2)})`;
      const ariaLabel = `${player.name}, ${localizedDistrict(resolvedDistrict)}`;
      const elevation = formatLocalizedElevation(floor);
      const modalDot = svgEl('use', {
        class: 'visitor-dot',
        href: '#map-pin-visitor',
        x: '-10',
        y: '-10',
        width: '20',
        height: '20',
        color: player.color,
      });
      const tagText = svgEl('text', {
        class: 'visitor-tag-text',
        x: '9',
        y: '3.5',
        fill: player.color,
      });
      tagText.textContent = player.name;
      const g = createInteractivePin({
        className: 'map-pin visitor-pin',
        x: player.x,
        y: -player.north,
        getCoords: () => {
          const live = getOthers().get(entry.id);
          return live ? { x: live.x, y: -live.north } : { x: player.x, y: -player.north };
        },
        category: 'visitors',
        idAttr: 'data-visitor-id',
        idValue: player.id,
        ariaLabel,
        hitRadius: 12,
        selected: isSelected,
        interactive: pinVisible,
        children: [modalDot, tagText],
        onActivate: (el) => {
          const live = getOthers().get(entry.id);
          if (live && !isBlocked(live.id)) selectVisitor(live, { center: false, trigger: el });
        },
      });
      if (isDimmed) g.classList.add('is-dimmed');
      if (isSearchMatch) g.classList.add('is-search-match');
      modalVisitorsLayer.append(g);
      entry.modalGroup = g;
      entry.modalDot = modalDot;
      entry.modalTagText = tagText;
      entry.lastModalTransform = resolvedTransform;
      entry.lastModalColor = player.color;
      entry.lastModalName = player.name;
      entry.lastAriaLabel = ariaLabel;
      entry.lastDistrict = resolvedDistrict;
      entry.lastFloor = floor;
      entry.lastElevation = elevation;
      entry.lastLocaleRevision = localeRevision;
      entry.lastSelected = isSelected;
      entry.lastInteractive = pinVisible;
      entry.lastDimmed = isDimmed;
      entry.lastSearchMatch = isSearchMatch;
      return true;
    }

    let sidebarChanged = false;
    const resolvedTransform =
      modalTransform ?? `translate(${player.x.toFixed(2)} ${(-player.north).toFixed(2)})`;
    if (entry.lastModalTransform !== resolvedTransform) {
      entry.lastModalTransform = resolvedTransform;
      entry.modalGroup.setAttribute('transform', resolvedTransform);
    }
    const localeChanged = entry.lastLocaleRevision !== localeRevision;
    const districtChanged = entry.lastDistrict !== resolvedDistrict;
    const nameChanged = entry.lastModalName !== player.name;
    const floorChanged = entry.lastFloor !== floor;

    if (localeChanged || districtChanged || nameChanged) {
      const ariaLabel = `${player.name}, ${localizedDistrict(resolvedDistrict)}`;
      if (entry.lastAriaLabel !== ariaLabel) {
        entry.lastAriaLabel = ariaLabel;
        entry.modalGroup.setAttribute('aria-label', ariaLabel);
      }
    }
    if (entry.lastModalColor !== player.color) {
      entry.lastModalColor = player.color;
      entry.modalDot.setAttribute('color', player.color);
      entry.modalTagText.setAttribute('fill', player.color);
      sidebarChanged = true;
    }
    if (nameChanged) {
      entry.lastModalName = player.name;
      entry.modalTagText.textContent = player.name;
      sidebarChanged = true;
    }
    syncModalVisitorPinState(entry, {
      selected: isSelected,
      interactive: pinVisible,
      dimmed: isDimmed,
      searchMatch: isSearchMatch,
    });
    if (districtChanged) {
      entry.lastDistrict = resolvedDistrict;
      sidebarChanged = true;
    }
    if (localeChanged || floorChanged) {
      entry.lastFloor = floor;
      const elevation = formatLocalizedElevation(floor);
      if (entry.lastElevation !== elevation) {
        entry.lastElevation = elevation;
        sidebarChanged = true;
      }
    }
    if (localeChanged) {
      entry.lastLocaleRevision = localeRevision;
    }
    return sidebarChanged;
  }

  function syncTrackedVisitorWaypoint(player) {
    if (waypoint?.kind !== 'visitor' || waypoint.id !== player.id) return;
    if (
      waypoint.x === player.x &&
      waypoint.north === player.north &&
      waypoint.floor === player.floor &&
      waypoint.title === player.name
    ) {
      return;
    }
    waypoint.x = player.x;
    waypoint.north = player.north;
    waypoint.floor = player.floor;
    waypoint.title = player.name;
    renderWaypoint();
    onWaypointChange?.(waypoint);
  }

  function syncTrackedCharacterWaypoint() {
    if (!waypoint || (waypoint.kind !== 'npc' && waypoint.kind !== 'alebrije')) return false;
    let nextX;
    let nextNorth;
    let nextFloor;
    let nextOrbitFloor;
    if (waypoint.kind === 'npc') {
      const live = resolveLiveNpc(waypoint.id);
      if (!live || !Number.isFinite(live.x) || !Number.isFinite(live.north)) return false;
      nextX = live.x;
      nextNorth = live.north;
      nextFloor = Number.isFinite(live.floor) ? live.floor : (waypoint.floor ?? 0);
    } else {
      const live = resolveLiveAlebrije(waypoint.id);
      if (!live) return false;
      const al = enrichedAlebrijes.find((a) => a.id === waypoint.id);
      const orbitFloor = Number.isFinite(live.floor)
        ? live.floor
        : (al?.staticOrbitFloor ?? waypoint.orbitFloor ?? 0);
      if (
        lastProjectedAlebrijeId === waypoint.id &&
        Math.hypot(live.x - lastProjectedAlebrijeRawX, live.north - lastProjectedAlebrijeRawNorth) <
          CHARACTER_WAYPOINT_MOVE_EPS &&
        Math.abs(orbitFloor - lastProjectedAlebrijeOrbitFloor) < CHARACTER_WAYPOINT_MOVE_EPS
      ) {
        return false;
      }
      const fallback = al
        ? { x: al.staticX, north: al.staticNorth, floor: al.staticFloor }
        : { x: waypoint.x, north: waypoint.north, floor: waypoint.floor ?? 0 };
      const projected = projectAlebrijeGround(live.x, live.north, orbitFloor, fallback);
      lastProjectedAlebrijeId = waypoint.id;
      lastProjectedAlebrijeRawX = live.x;
      lastProjectedAlebrijeRawNorth = live.north;
      lastProjectedAlebrijeOrbitFloor = orbitFloor;
      nextX = projected.x;
      nextNorth = projected.north;
      nextFloor = projected.floor;
      nextOrbitFloor = projected.orbitFloor;
    }
    const movedHorizontally =
      Math.hypot(nextX - waypoint.x, nextNorth - waypoint.north) >= CHARACTER_WAYPOINT_MOVE_EPS;
    const movedVertically =
      Math.abs(nextFloor - (waypoint.floor ?? 0)) >= CHARACTER_WAYPOINT_MOVE_EPS;
    const movedOrbit =
      waypoint.kind === 'alebrije' &&
      Number.isFinite(nextOrbitFloor) &&
      Math.abs(nextOrbitFloor - (waypoint.orbitFloor ?? 0)) >= CHARACTER_WAYPOINT_MOVE_EPS;
    if (!movedHorizontally && !movedVertically && !movedOrbit) return false;
    waypoint.x = nextX;
    waypoint.north = nextNorth;
    waypoint.floor = nextFloor;
    if (waypoint.kind === 'alebrije' && Number.isFinite(nextOrbitFloor)) {
      waypoint.orbitFloor = nextOrbitFloor;
    }
    renderWaypoint();
    onWaypointChange?.(waypoint);
    return true;
  }

  function syncSelectedCharacterPin() {
    if (selectedPin?.kind === 'npc') {
      const npc = enrichedNpcs.find((n) => n.id === selectedPin.id);
      if (!npc) return false;
      const { title, role, soundLabel, isMusical, extra } =
        JOURNAL_ENTITY_DESCRIPTORS.npc.resolve(npc);
      const nextDistrict = localizedDistrict(npc.district);
      const detailChanged =
        selectedPin.title !== title ||
        selectedPin.role !== role ||
        selectedPin.soundLabel !== soundLabel ||
        selectedPin.isMusical !== isMusical ||
        selectedPin.district !== nextDistrict ||
        selectedPin.floor !== npc.floor ||
        selectedPin.extra !== extra;
      Object.assign(selectedPin, {
        title,
        role,
        soundLabel,
        isMusical,
        district: nextDistrict,
        floor: npc.floor,
        x: npc.x,
        north: npc.north,
        extra,
      });
      return detailChanged;
    }
    if (selectedPin?.kind === 'alebrije') {
      const al = enrichedAlebrijes.find((a) => a.id === selectedPin.id);
      if (!al) return false;
      const { title, extra, archetype, colA, colB } =
        JOURNAL_ENTITY_DESCRIPTORS.alebrije.resolve(al);
      const nextDistrict = localizedDistrict(al.district);
      const detailChanged =
        selectedPin.title !== title ||
        selectedPin.archetype !== archetype ||
        selectedPin.colA !== colA ||
        selectedPin.colB !== colB ||
        selectedPin.district !== nextDistrict ||
        selectedPin.floor !== al.floor ||
        selectedPin.orbitFloor !== al.orbitFloor ||
        selectedPin.extra !== extra;
      Object.assign(selectedPin, {
        title,
        archetype,
        colA,
        colB,
        district: nextDistrict,
        floor: al.floor,
        orbitFloor: al.orbitFloor,
        x: al.x,
        north: al.north,
        extra,
      });
      return detailChanged;
    }
    return false;
  }

  function syncTrackedNpcWaypoint(forceRender = false) {
    if (waypoint?.kind === 'alebrije') {
      const updated = syncTrackedCharacterWaypoint();
      if (updated && checkWaypointReached({ syncCharacter: false })) return true;
      if (forceRender && waypoint) {
        renderWaypoint();
        return true;
      }
      return updated;
    }
    if (waypoint?.kind !== 'npc') return false;
    const live = resolveLiveNpc(waypoint.id);
    if (!live || !Number.isFinite(live.x) || !Number.isFinite(live.north)) {
      return false;
    }
    const nextFloor = Number.isFinite(live.floor) ? live.floor : waypoint.floor;
    const moved =
      waypoint.x !== live.x || waypoint.north !== live.north || waypoint.floor !== nextFloor;
    if (moved) {
      waypoint.x = live.x;
      waypoint.north = live.north;
      waypoint.floor = nextFloor;
      if (checkWaypointReached({ syncCharacter: false })) return true;
    }
    const dx = waypoint.x - lastWaypointSvgX;
    const dn = waypoint.north - lastWaypointSvgNorth;
    if (
      forceRender ||
      !Number.isFinite(dx) ||
      !Number.isFinite(dn) ||
      dx * dx + dn * dn >= NPC_WAYPOINT_SVG_MOVE_EPS_SQ
    ) {
      renderWaypoint();
      return true;
    }
    return false;
  }

  function refreshOpenCharacterPins(now = performance.now()) {
    if (modal.hidden || !districtInitialized) return false;
    const npcsActive =
      activeFilter === 'npcs' ||
      selectedPin?.kind === 'npc' ||
      (modalNpcsLayer?.children?.length ?? 0) > 0;
    const alebrijesActive =
      activeFilter === 'alebrijes' ||
      selectedPin?.kind === 'alebrije' ||
      (modalAlebrijesLayer?.children?.length ?? 0) > 0;
    if (!npcsActive && !alebrijesActive) return false;
    if (now - lastCharacterPinRefreshAt < CHARACTER_PIN_REFRESH_MS) return false;
    lastCharacterPinRefreshAt = now;
    const npcChanged = npcsActive && refreshNpcSnapshot();
    const alebrijeChanged = alebrijesActive && refreshAlebrijeSnapshot();
    if (!npcChanged && !alebrijeChanged) return false;
    const selectedDetailChanged = syncSelectedCharacterPin();
    const hasSearch = searchQuery.length > 0;
    if (npcChanged) {
      syncNpcPinLayer(hasSearch);
      syncPinClusters({ force: true, reuseTouchScale: true });
    }
    if (alebrijeChanged) syncAlebrijePinLayer(hasSearch);
    renderSelectionReticle();
    if (selectedDetailChanged) renderDetailCard();
    return true;
  }

  function syncTrackedVisitorDetail(player, precomputedDistrict = null) {
    if (modal.hidden || selectedPin?.kind !== 'visitor' || selectedPin.id !== player.id) return;
    const nextDistrict = localizedDistrict(
      precomputedDistrict ?? districtOf(player.x, player.north, player.floor),
    );
    const nextExtra = formatNearestTransit(player.x, player.north, player.floor, '');
    const availability = projectVisitorAvailability(player, { isBlocked });
    const presenceInfo = visitorPresenceInfo(player);
    const prevElevation = formatLocalizedElevation(selectedPin.floor);
    const nextElevation = formatLocalizedElevation(player.floor);
    const changed =
      selectedPin.title !== player.name ||
      selectedPin.district !== nextDistrict ||
      prevElevation !== nextElevation ||
      selectedPin.status !== presenceInfo.detailText ||
      selectedPin.statusTone !== presenceInfo.detailTone ||
      Boolean(selectedPin.quiet) !== Boolean(availability.quiet) ||
      (selectedPin.unavailableReason ?? null) !== (availability.unavailableReason ?? null) ||
      Boolean(selectedPin.canFollow) !== Boolean(availability.canFollow) ||
      Boolean(selectedPin.canJump) !== Boolean(availability.canJump) ||
      (selectedPin.extra ?? '') !== (nextExtra ?? '');
    selectedPin.x = player.x;
    selectedPin.north = player.north;
    selectedPin.floor = player.floor;
    if (!changed) return;
    selectedPin.title = player.name;
    selectedPin.district = nextDistrict;
    selectedPin.status = presenceInfo.detailText;
    selectedPin.statusTone = presenceInfo.detailTone;
    selectedPin.quiet = availability.quiet;
    selectedPin.unavailableReason = availability.unavailableReason;
    selectedPin.canFollow = availability.canFollow;
    selectedPin.canJump = availability.canJump;
    selectedPin.extra = nextExtra;
    renderDetailCard();
  }

  const pinCoalescer = createRemotePinCoalescer({
    getPlayer: (id) => (isBlocked(id) ? undefined : getOthers().get(id)),
    getPin: (id) => visitorPins.get(id),
    onMissingPin: (player) => {
      if (isBlocked(player.id)) return;
      const entry = createVisitorEntry(player);
      if (!modal.hidden && districtInitialized) {
        const visitorsVisible = activeFilter === 'all' || activeFilter === 'visitors';
        const district = districtOf(player.x, player.north, player.floor);
        const pinVisible = visitorPinVisible(player, visitorsVisible, district);
        if (ensureModalVisitorPin(entry, player, pinVisible, { district })) {
          pendingSidebarRefresh = true;
        }
      }
    },
    applyTransform: (entry, _transform, coords) => {
      updateVisitorMiniPin(entry, coords.player, coords.x, coords.north);
      if (!modal.hidden && entry.modalGroup && entry.lastModalTransform !== coords.modalTransform) {
        entry.lastModalTransform = coords.modalTransform;
        entry.modalGroup.setAttribute('transform', coords.modalTransform);
      }
    },
    onFlushPlayer: (player, entry) => {
      if (isBlocked(player.id)) return;
      let district = null;
      if (!modal.hidden && districtInitialized && entry) {
        const visitorsVisible = activeFilter === 'all' || activeFilter === 'visitors';
        district = districtOf(player.x, player.north, player.floor);
        const pinVisible = visitorPinVisible(player, visitorsVisible, district);
        if (
          ensureModalVisitorPin(entry, player, pinVisible, {
            district,
            modalTransform: entry.modalGroup ? entry.lastModalTransform : null,
          })
        ) {
          pendingSidebarRefresh = true;
        }
      }
      syncTrackedVisitorWaypoint(player);
      syncTrackedVisitorDetail(player, district);
    },
  });

  function removeNode(el) {
    if (!el) return;
    if (typeof el.remove === 'function') el.remove();
    else el.parentNode?.removeChild(el);
  }

  function removeVisitorPin(id) {
    const entry = visitorPins.get(id);
    if (!entry) return;
    removeNode(entry.miniDot);
    removeNode(entry.modalGroup);
    visitorPins.delete(id);
    pinCoalescer.remove(id);
  }

  function markVisitorDirty(id) {
    pinCoalescer.markDirty(id);
  }

  function flushVisitorMoves(nowOrOptions = performance.now(), options = null) {
    let now = nowOrOptions;
    let opts = options;
    if (nowOrOptions && typeof nowOrOptions === 'object') {
      opts = nowOrOptions;
      now = Number.isFinite(opts.now) ? opts.now : performance.now();
    }
    const syncCharacterWaypoint = opts?.syncCharacterWaypoint ?? true;
    pendingSidebarRefresh = false;
    const writes = pinCoalescer.flush();
    if (syncCharacterWaypoint) {
      syncTrackedCharacterWaypoint();
    }
    refreshOpenCharacterPins(now);
    if (!modal.hidden && pendingSidebarRefresh) {
      pendingSidebarRefresh = false;
      renderVisitorsSidebar();
    }
    return writes;
  }

  function upsertVisitorPin(player, modalReady, visitorsVisible) {
    let entry = visitorPins.get(player.id);
    let modalTransform = null;
    if (!entry) {
      entry = createVisitorEntry(player);
    } else {
      const x = player.x.toFixed(2);
      const north = player.north.toFixed(2);
      entry.lastTransform = `translate(${x} ${north})`;
      updateVisitorMiniPin(entry, player, x, north);
      if (modalReady) {
        modalTransform = `translate(${x} ${(-player.north).toFixed(2)})`;
      }
    }
    if (modalReady) {
      const district = districtOf(player.x, player.north, player.floor);
      const pinVisible = visitorPinVisible(player, visitorsVisible, district);
      ensureModalVisitorPin(entry, player, pinVisible, { district, modalTransform });
    }
  }

  function clearSelectedVisitorDetail() {
    if (!modal.hidden) {
      dismissDetailCard({ restoreFocus: true });
    } else {
      selectedPin = null;
    }
  }

  function finalizeModalVisitorSync(previousPinIds, focusedPinId, { renderSidebar = true } = {}) {
    if (focusedPinId !== null && !visitorPins.has(focusedPinId)) {
      const adjacentPin =
        findAdjacentEntry(previousPinIds, focusedPinId, visitorPins)?.modalGroup ?? null;
      const target = resolveReturnFocusTarget(adjacentPin, null, getActiveTabBtn());
      target?.focus({ preventScroll: true });
    }

    // Update Visitors tab count and grouped list
    const counts = computeSearchCounts();
    updateSearchTabCounts(counts);
    if (renderSidebar) renderVisitorsSidebar(counts);
  }

  function syncVisitors({ renderSidebar = true } = {}) {
    const others = getOthers();
    const modalReady = districtInitialized && !modal.hidden;

    // Track focused modal visitor pin so we can move focus deterministically if they leave
    const previousPinIds = modalReady ? Array.from(visitorPins.keys()) : null;
    const activeEl = modalReady ? document.activeElement : null;
    let focusedPinId = null;
    if (activeEl && modalVisitorsLayer.contains(activeEl)) {
      for (const [id, entry] of visitorPins) {
        if (
          entry.modalGroup &&
          (entry.modalGroup === activeEl || entry.modalGroup.contains(activeEl))
        ) {
          focusedPinId = id;
          break;
        }
      }
    }

    // Remove pins for visitors who have left or are blocked
    for (const id of visitorPins.keys()) {
      if (!others.has(id) || isBlocked(id)) removeVisitorPin(id);
    }

    // If waypoint tracks a visitor, keep coordinates synced or clear if they left/were blocked
    if (waypoint?.kind === 'visitor') {
      const tracked = isBlocked(waypoint.id) ? null : others.get(waypoint.id);
      if (tracked) {
        syncTrackedVisitorWaypoint(tracked);
      } else {
        clearWaypoint();
      }
    }

    // If detail card is inspecting a visitor, keep it synced or dismiss if they left/were blocked
    if (selectedPin?.kind === 'visitor') {
      const tracked = isBlocked(selectedPin.id) ? null : others.get(selectedPin.id);
      if (tracked) {
        syncTrackedVisitorDetail(tracked);
      } else {
        clearSelectedVisitorDetail();
      }
    }

    const visitorsVisible = activeFilter === 'all' || activeFilter === 'visitors';
    for (const player of others.values()) {
      if (isBlocked(player.id)) continue;
      upsertVisitorPin(player, modalReady, visitorsVisible);
    }

    pinCoalescer.clear();

    if (!modalReady) return;

    finalizeModalVisitorSync(previousPinIds, focusedPinId, { renderSidebar });
  }

  function syncVisitorBlock(id) {
    if (!id) return;
    const modalReady = districtInitialized && !modal.hidden;
    const blocked = isBlocked(id);

    let previousPinIds = null;
    let focusedPinId = null;
    if (modalReady && blocked) {
      const entry = visitorPins.get(id);
      const activeEl = document.activeElement;
      if (
        entry?.modalGroup &&
        activeEl &&
        (entry.modalGroup === activeEl || entry.modalGroup.contains(activeEl))
      ) {
        previousPinIds = Array.from(visitorPins.keys());
        focusedPinId = id;
      }
    }

    if (blocked) {
      removeVisitorPin(id);
      if (waypoint?.kind === 'visitor' && waypoint.id === id) {
        clearWaypoint();
      }
      if (selectedPin?.kind === 'visitor' && selectedPin.id === id) {
        clearSelectedVisitorDetail();
      }
    } else {
      const player = getOthers().get(id);
      if (player) {
        const visitorsVisible = activeFilter === 'all' || activeFilter === 'visitors';
        upsertVisitorPin(player, modalReady, visitorsVisible);
      }
    }

    if (!modalReady) return;

    finalizeModalVisitorSync(previousPinIds, focusedPinId);
  }

  function renderVisitorsSidebar(searchCounts = null) {
    const self = getSelf();
    const others = getOthers();
    const all = [];
    if (self) {
      all.push({
        ...self,
        own: true,
        district: districtOf(self.x, self.north, self.floor),
        elevation: formatLocalizedElevation(self.floor),
      });
    }
    for (const p of others.values()) {
      if (isBlocked(p.id)) continue;
      all.push({
        ...p,
        own: false,
        district: districtOf(p.x, p.north, p.floor),
        elevation: formatLocalizedElevation(p.floor),
      });
    }
    const activeEl = document.activeElement;
    const wasFocusedInList = Boolean(activeEl && visitorsList.contains(activeEl));
    const filtered = all.filter((p) => matchesVisitorSearch(p, searchQuery));
    const summary = { count: filtered.length, total: all.length };
    if (filtered.length === 0 && searchQuery) {
      const emptyMessage = formatSearchEmptyMessage(
        'visitors',
        searchCounts ?? computeSearchCounts(),
      );
      const emptyKey = `empty:${searchQuery}:${emptyMessage}`;
      if (emptyKey === lastSidebarKey) return summary;
      lastSidebarKey = emptyKey;
      if (!visitorsEmptyEl) {
        visitorsEmptyEl = document.createElement('p');
        visitorsEmptyEl.className = 'journal-empty';
      }
      setTextIfChanged(visitorsEmptyEl, emptyMessage);
      reconcileChildren(visitorsList, [visitorsEmptyEl]);
      visitorGroupEls.clear();
      visitorRowEls.clear();
      if (wasFocusedInList) {
        const target = resolveReturnFocusTarget(null, null, getActiveTabBtn());
        target?.focus({ preventScroll: true });
      }
      return summary;
    }
    const groups = groupByDistrict(filtered, (p) => p.district);
    const youSuffix = t('hud.youSuffix');
    const hereLabel = t('map.here');
    const locateLabel = t('hud.locate');
    const jumpLabel = t('teleport.jumpTo');
    const quietBadgeLabel = t('hud.quietBadge');
    const quietUnavailableLabel = t('quiet.unavailableTitle');
    const busyUnavailableLabel = t('presence.busyUnavailableTitle');
    const sidebarKey = groups
      .map(
        (group) =>
          `${localizedDistrict(group.district)}:${group.entries
            .map(
              (p) =>
                `${p.id}|${p.own ? '1' : '0'}|${p.name}|${p.color}|${p.elevation}|${visitorPresenceInfo(p).effective}|${p.quietMode ? '1' : '0'}|${p.own ? youSuffix : ''}|${p.own ? hereLabel : locateLabel}|${jumpLabel}|${quietBadgeLabel}|${quietUnavailableLabel}|${busyUnavailableLabel}`,
            )
            .join(',')}`,
      )
      .join(';');
    if (sidebarKey === lastSidebarKey) return summary;
    lastSidebarKey = sidebarKey;

    renderDistrictSidebarGroups({
      container: visitorsList,
      items: filtered,
      getDistrict: (p) => p.district,
      groupMap: visitorGroupEls,
      itemMap: visitorRowEls,
      getKey: (player) => (player.own ? '__self__' : String(player.id)),
      syncItem: (player, _key, existing) => {
        const presenceInfo = visitorPresenceInfo(player);
        const availability = projectVisitorAvailability(player, {
          own: player.own,
          isBlocked,
        });
        const nameText = `${player.name}${player.own ? t('hud.youSuffix') : ''}`;
        const elevText = formatLocalizedElevation(player.floor);
        const statusText = player.own ? t('map.here') : t('hud.locate');

        const syncJumpButton = (btnEl, primaryBtn = null) => {
          setElementDisabled(btnEl, !availability.canJump, {
            candidates: [primaryBtn, tabVisitorsBtn, mapSearchInput, closeBtn],
          });
          setTextIfChanged(btnEl, t('teleport.jumpTo'));
          if (
            availability.unavailableReason === 'quiet' ||
            availability.unavailableReason === 'busy'
          ) {
            const isBusy = availability.unavailableReason === 'busy';
            setAttrIfChanged(
              btnEl,
              'title',
              isBusy ? t('presence.busyUnavailableTitle') : t('quiet.unavailableTitle'),
            );
            setAttrIfChanged(
              btnEl,
              'aria-label',
              t(isBusy ? 'teleport.jumpToBusyAria' : 'teleport.jumpToQuietAria', {
                name: player.name,
              }),
            );
          } else {
            btnEl.removeAttribute('title');
            setAttrIfChanged(btnEl, 'aria-label', t('teleport.jumpToAria', { name: player.name }));
          }
        };

        if (!existing) {
          const li = document.createElement('li');
          li.dataset.presence = presenceInfo.effective;
          li.dataset.quiet = String(availability.quiet);
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'visitor-card-btn';
          btn.dataset.presence = presenceInfo.effective;
          const left = document.createElement('span');
          left.className = 'visitor-card-main';
          const dot = document.createElement('span');
          dot.className = 'roster-dot';
          dot.dataset.presence = presenceInfo.effective;
          dot.style.setProperty('--avatar-color', player.color);
          const info = document.createElement('span');
          info.className = 'visitor-card-info';
          const nameRow = document.createElement('span');
          nameRow.className = 'visitor-card-name-row';
          const nameEl = document.createElement('span');
          nameEl.className = 'visitor-card-name';
          nameEl.textContent = nameText;
          nameRow.append(nameEl);
          const badge = document.createElement('span');
          badge.className = 'presence-badge';
          badge.hidden = true;
          syncPresenceBadge(
            badge,
            presenceInfo.effective,
            presenceInfo.badgeText,
            presenceInfo.badgeText
              ? t('presence.badgeAria', { status: presenceInfo.badgeText })
              : '',
          );
          nameRow.append(badge);
          let quietBadge = null;
          if (availability.quiet) {
            quietBadge = document.createElement('span');
            quietBadge.className = 'visitor-quiet-badge';
            quietBadge.textContent = t('hud.quietBadge');
            nameRow.append(quietBadge);
          }
          const elevEl = document.createElement('span');
          elevEl.className = 'visitor-card-sub';
          elevEl.textContent = elevText;
          info.append(nameRow, elevEl);
          left.append(dot, info);
          const statusEl = document.createElement('span');
          statusEl.className = 'visitor-card-status';
          statusEl.textContent = statusText;
          btn.append(left, statusEl);

          let jumpBtn = null;
          const rowEntry = {
            li,
            btn,
            dot,
            nameRow,
            nameEl,
            badge,
            quietBadge,
            elevEl,
            statusEl,
            jumpBtn,
            player,
            availability,
          };
          btn.addEventListener('click', () => {
            const current = rowEntry.player;
            if (current.own) {
              const liveSelf = getSelf() ?? current;
              focusCoordinates(liveSelf.x, liveSelf.north, Math.max(zoom, 2.3));
            } else {
              const live = getOthers().get(current.id) ?? current;
              if (!isBlocked(live.id)) selectVisitor(live, { center: true, trigger: btn });
            }
          });
          li.append(btn);
          if (!player.own) {
            li.className = 'visitor-card-row';
            jumpBtn = document.createElement('button');
            jumpBtn.type = 'button';
            jumpBtn.className = 'visitor-card-jump';
            syncJumpButton(jumpBtn, rowEntry.btn);
            jumpBtn.addEventListener('click', () => {
              if (!rowEntry.availability?.canJump) return;
              onTeleport?.({ targetType: 'player', playerId: rowEntry.player.id });
            });
            rowEntry.jumpBtn = jumpBtn;
            li.append(jumpBtn);
          }
          return rowEntry;
        }

        existing.player = player;
        existing.availability = availability;
        existing.li.dataset.presence = presenceInfo.effective;
        existing.li.dataset.quiet = String(availability.quiet);
        existing.btn.dataset.presence = presenceInfo.effective;
        existing.dot.dataset.presence = presenceInfo.effective;
        if (existing.dot.style.getPropertyValue?.('--avatar-color') !== player.color) {
          existing.dot.style.setProperty('--avatar-color', player.color);
        }
        setTextIfChanged(existing.nameEl, nameText);
        syncPresenceBadge(
          existing.badge,
          presenceInfo.effective,
          presenceInfo.badgeText,
          presenceInfo.badgeText ? t('presence.badgeAria', { status: presenceInfo.badgeText }) : '',
        );
        if (availability.quiet) {
          if (!existing.quietBadge) {
            const quietBadge = document.createElement('span');
            quietBadge.className = 'visitor-quiet-badge';
            existing.nameRow.append(quietBadge);
            existing.quietBadge = quietBadge;
          }
          setTextIfChanged(existing.quietBadge, t('hud.quietBadge'));
        } else if (existing.quietBadge) {
          existing.quietBadge.remove();
          existing.quietBadge = null;
        }
        setTextIfChanged(existing.elevEl, elevText);
        setTextIfChanged(existing.statusEl, statusText);
        if (existing.jumpBtn) {
          syncJumpButton(existing.jumpBtn, existing.btn);
        }
        return existing;
      },
    });
    return summary;
  }

  function isJournalItemFound(view, id) {
    if (view === 'landmarks') return discoveredSpots.has(id);
    if (view === 'events') return triggeredEvents.has(id);
    if (view === 'npcs') return metNpcs.has(id);
    return spottedAlebrijes.has(id);
  }

  function matchesJournalItemSearch(view, item, query) {
    if (view === 'landmarks') return matchesSpotSearch(item, query);
    if (view === 'events') return matchesEventSearch(item, query);
    if (view === 'npcs') return matchesNpcSearch(item, query);
    return matchesAlebrijeSearch(item, query);
  }

  function journalItemTitle(view, item) {
    if (view === 'landmarks') return localizeSpot(item).name;
    if (view === 'events') return localizeEvent(item).title;
    if (view === 'npcs') {
      const loc = localizeNpc(item);
      return loc.role ? `${loc.name} · ${loc.role}` : loc.name;
    }
    const loc = localizeAlebrije(item);
    return loc.archetype ? `${loc.name} · ${loc.archetype}` : loc.name;
  }

  function journalViewToPinKind(view) {
    if (view === 'landmarks') return 'spot';
    if (view === 'events') return 'event';
    if (view === 'npcs') return 'npc';
    return 'alebrije';
  }

  function renderJournalSidebar(searchCounts = null) {
    const foundSpots = discoveredSpots.size;
    const totalSpots = enrichedSpots.length;
    const foundEvents = triggeredEvents.size;
    const totalEvents = enrichedEvents.length;
    const foundNpcs = metNpcs.size;
    const totalNpcs = enrichedNpcs.length;
    const foundAlebrijes = spottedAlebrijes.size;
    const totalAlebrijes = enrichedAlebrijes.length;

    setTextIfChanged(landmarkCountEl, `${foundSpots} / ${totalSpots}`);
    landmarkBarEl.style.width = `${totalSpots ? Math.round((foundSpots / totalSpots) * 100) : 0}%`;
    setTextIfChanged(eventCountEl, `${foundEvents} / ${totalEvents}`);
    eventBarEl.style.width = `${totalEvents ? Math.round((foundEvents / totalEvents) * 100) : 0}%`;
    const npcsComplete = totalNpcs > 0 && foundNpcs === totalNpcs;
    const alebrijesComplete = totalAlebrijes > 0 && foundAlebrijes === totalAlebrijes;
    const completeBadgeText = t('map.journalCompleteBadge');

    if (npcCountEl) setTextIfChanged(npcCountEl, `${foundNpcs} / ${totalNpcs}`);
    if (npcBarEl) {
      npcBarEl.style.width = `${totalNpcs ? Math.round((foundNpcs / totalNpcs) * 100) : 0}%`;
    }
    npcRowEl?.classList?.toggle('is-complete', npcsComplete);
    if (npcCompleteBadgeEl) {
      npcCompleteBadgeEl.hidden = !npcsComplete;
      setTextIfChanged(npcCompleteBadgeEl, completeBadgeText);
    }
    if (alebrijeCountEl) setTextIfChanged(alebrijeCountEl, `${foundAlebrijes} / ${totalAlebrijes}`);
    if (alebrijeBarEl) {
      alebrijeBarEl.style.width = `${totalAlebrijes ? Math.round((foundAlebrijes / totalAlebrijes) * 100) : 0}%`;
    }
    alebrijeRowEl?.classList?.toggle('is-complete', alebrijesComplete);
    if (alebrijeCompleteBadgeEl) {
      alebrijeCompleteBadgeEl.hidden = !alebrijesComplete;
      setTextIfChanged(alebrijeCompleteBadgeEl, completeBadgeText);
    }

    const counts = searchCounts ?? computeSearchCounts();
    updateSearchTabCounts(counts);
    syncPerformersToggleVisibility();
    const subtabs = [
      [journalViewLandmarksBtn, journalView === 'landmarks'],
      [journalViewEventsBtn, journalView === 'events'],
      [journalViewNpcsBtn, journalView === 'npcs'],
      [journalViewAlebrijesBtn, journalView === 'alebrijes'],
    ];
    for (const [btn, active] of subtabs) {
      if (!btn) continue;
      btn.classList.toggle('is-active', active);
      setAttrIfChanged(btn, 'aria-pressed', active);
    }

    const activeEl = document.activeElement;
    const wasFocusedInJournal = Boolean(activeEl && journalList.contains(activeEl));

    const source = getJournalSource();
    const filtered = source.filter((item) => {
      if (!matchesJournalDistrict(journalView, item)) return false;
      if (journalView === 'npcs' && performersOnly && !isMusicalPerformer(item)) {
        return false;
      }
      if (undiscoveredOnly && isJournalItemFound(journalView, item.id)) {
        return false;
      }
      if (searchQuery) {
        return matchesJournalItemSearch(journalView, item, searchQuery);
      }
      return true;
    });

    const summary = { count: filtered.length, total: source.length };
    if (filtered.length === 0) {
      if (!journalEmptyEl) {
        journalEmptyEl = document.createElement('p');
        journalEmptyEl.className = 'journal-empty';
      }
      const emptyText = searchQuery
        ? formatSearchEmptyMessage(journalView, counts)
        : t(resolveJournalEmptyKey({ undiscoveredOnly, hasSearchQuery: false }));
      setTextIfChanged(journalEmptyEl, emptyText);
      reconcileChildren(journalList, [journalEmptyEl]);
      journalGroupEls.clear();
      journalItemEls.clear();
      if (wasFocusedInJournal) {
        const target = resolveReturnFocusTarget(null, null, getActiveTabBtn());
        target?.focus({ preventScroll: true });
      }
      return summary;
    }

    const pinKind = journalViewToPinKind(journalView);
    renderDistrictSidebarGroups({
      container: journalList,
      items: filtered,
      getDistrict: (item) => item.district,
      groupMap: journalGroupEls,
      itemMap: journalItemEls,
      getKey: (item) => `${journalView}:${item.id}`,
      syncItem: (item, _key, existing) => {
        const found = isJournalItemFound(journalView, item.id);
        const isSelected =
          (selectedPin?.kind === pinKind && selectedPin.id === item.id) ||
          (pinKind === 'spot' && selectedPin?.kind === 'transit' && selectedPin.spotId === item.id);
        const titleText = journalItemTitle(journalView, item);
        const isMusicalNpc = journalView === 'npcs' && isMusicalPerformer(item);
        const performerLabel = isMusicalNpc ? t('map.residentPerformerBadgeAria') : '';
        const statusText = `${performerLabel ? `, ${performerLabel}` : ''}, ${found ? t('map.discovered') : t('map.undiscovered')}`;
        const iconHref = found ? '#icon-check' : '#icon-circle';

        let itemEntry = existing;
        if (!itemEntry) {
          const li = document.createElement('li');
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = `journal-item-btn ${found ? 'is-discovered' : 'is-undiscovered'}`;

          let swatchSpan = null;
          if (journalView === 'alebrijes') {
            swatchSpan = document.createElement('span');
            swatchSpan.className = 'alebrije-swatch';
            swatchSpan.setAttribute('aria-hidden', 'true');
            syncAlebrijeSwatch(swatchSpan, item.colA, item.colB);
          }

          let performerBadge = null;
          if (isMusicalNpc) {
            performerBadge = document.createElement('span');
            performerBadge.className = 'performer-badge journal-performer-badge';
            performerBadge.setAttribute('aria-hidden', 'true');
            performerBadge.setAttribute('title', performerLabel);
            performerBadge.textContent = '♪';
          }

          const titleSpan = document.createElement('span');
          titleSpan.className = 'journal-item-title';
          titleSpan.textContent = titleText;

          const statusSpan = document.createElement('span');
          statusSpan.className = 'sr-only';
          statusSpan.textContent = statusText;

          const iconSvg = svgEl('svg', { class: 'journal-item-icon', 'aria-hidden': 'true' });
          const iconUse = svgEl('use', { href: iconHref });
          iconSvg.append(iconUse);

          if (swatchSpan) {
            btn.append(swatchSpan, titleSpan, statusSpan, iconSvg);
          } else if (performerBadge) {
            btn.append(performerBadge, titleSpan, statusSpan, iconSvg);
          } else {
            btn.append(titleSpan, statusSpan, iconSvg);
          }
          itemEntry = {
            li,
            btn,
            swatchSpan,
            performerBadge,
            titleSpan,
            statusSpan,
            iconSvg,
            iconUse,
            item,
            view: journalView,
          };
          btn.addEventListener('click', () => {
            if (
              itemEntry.view === 'landmarks' &&
              activeFilter !== 'all' &&
              activeFilter !== itemEntry.item.category
            ) {
              setFilter('all');
            }
            const matchesTier =
              itemEntry.view === 'alebrijes'
                ? matchesAlebrijeElevationTier(itemEntry.item, activeElevationTier)
                : matchesElevationTier(itemEntry.item.floor, activeElevationTier);
            if (activeElevationTier !== 'all' && !matchesTier) {
              setElevationTier('all', { announce: false });
            }
            const linkedPlatform =
              itemEntry.view === 'landmarks' && itemEntry.item.kind === 'station'
                ? findPlatformForStationSpot(itemEntry.item.id)
                : null;
            if (linkedPlatform) {
              selectTransitPlatform(linkedPlatform, { center: true, trigger: btn });
            } else {
              selectJournalEntity(journalViewToPinKind(itemEntry.view), itemEntry.item, {
                center: true,
                setAsWaypoint: false,
                trigger: btn,
              });
            }
            renderJournalSidebar();
          });
          li.append(btn);
        } else {
          itemEntry.item = item;
          itemEntry.view = journalView;
          if (itemEntry.swatchSpan) {
            syncAlebrijeSwatch(itemEntry.swatchSpan, item.colA, item.colB);
          }
          if (itemEntry.performerBadge) {
            setAttrIfChanged(itemEntry.performerBadge, 'title', performerLabel);
          }
          setTextIfChanged(itemEntry.titleSpan, titleText);
          setTextIfChanged(itemEntry.statusSpan, statusText);
          setAttrIfChanged(itemEntry.iconUse, 'href', iconHref);
        }

        itemEntry.btn.classList.toggle('is-discovered', found);
        itemEntry.btn.classList.toggle('is-undiscovered', !found);
        itemEntry.btn.classList.toggle('is-selected', isSelected);
        return itemEntry;
      },
    });
    return summary;
  }

  function syncProgress() {
    if (!districtInitialized || modal.hidden) return;
    updatePinStates();
    if (
      selectedPin?.kind === 'spot' ||
      selectedPin?.kind === 'event' ||
      selectedPin?.kind === 'npc' ||
      selectedPin?.kind === 'alebrije' ||
      (selectedPin?.kind === 'transit' && selectedPin.spotId)
    ) {
      const found =
        selectedPin.kind === 'spot'
          ? discoveredSpots.has(selectedPin.id)
          : selectedPin.kind === 'transit'
            ? discoveredSpots.has(selectedPin.spotId)
            : selectedPin.kind === 'event'
              ? triggeredEvents.has(selectedPin.id)
              : selectedPin.kind === 'npc'
                ? metNpcs.has(selectedPin.id)
                : spottedAlebrijes.has(selectedPin.id);
      Object.assign(selectedPin, discoveryStatus(found));
      if (selectedPin.kind === 'npc') {
        const npc = enrichedNpcs.find((n) => n.id === selectedPin.id);
        if (npc) {
          const { title, role, soundLabel, isMusical, extra, quotes, quoteIndex } =
            JOURNAL_ENTITY_DESCRIPTORS.npc.resolve(npc, selectedNpcQuoteIndex);
          selectedNpcQuoteIndex = quoteIndex;
          Object.assign(selectedPin, {
            title,
            role,
            soundLabel,
            isMusical,
            extra,
            quotes,
            quoteIndex,
          });
        }
        renderDetailCard({ forceMeasure: true });
        if (found) ensureSelectedMetNpcDialogue(selectedPin.id);
      } else {
        renderDetailCard();
      }
    }
    renderJournalSidebar();
  }

  function refreshLocale() {
    localeRevision += 1;
    clearDetailCopyStatus({ measure: !modal.hidden && Boolean(selectedPin) });
    if (!districtInitialized) {
      syncVisitors();
      return;
    }
    if (platforms.length > 0 || enrichedSpots.length > 0) {
      updateStaticPinLabels();
      if (!modal.hidden) populateDistrictOptions();
    }
    if (waypoint && waypoint.kind !== 'visitor') {
      if (waypoint.kind === 'spot') {
        const spot = enrichedSpots.find((s) => s.id === waypoint.id);
        if (spot) waypoint.title = localizeSpot(spot).name;
      } else if (waypoint.kind === 'event') {
        const ev = enrichedEvents.find((e) => e.id === waypoint.id);
        if (ev) waypoint.title = localizeEvent(ev).title;
      } else if (waypoint.kind === 'npc') {
        const npc = enrichedNpcs.find((n) => n.id === waypoint.id);
        if (npc) waypoint.title = localizeNpc(npc).name;
      } else if (waypoint.kind === 'alebrije') {
        const al = enrichedAlebrijes.find((a) => a.id === waypoint.id);
        if (al) waypoint.title = localizeAlebrije(al).name;
      } else if (waypoint.kind === 'transit') {
        const p = platforms.find((item) => item.id === waypoint.id);
        if (p) waypoint.title = localizeStation(p);
      }
      renderWaypoint();
    }
    if (selectedPin && selectedPin.kind !== 'visitor') {
      if (selectedPin.kind === 'spot') {
        const spot = enrichedSpots.find((s) => s.id === selectedPin.id);
        if (spot) selectJournalEntity('spot', spot, { center: false, preserveTrigger: true });
      } else if (selectedPin.kind === 'event') {
        const ev = enrichedEvents.find((e) => e.id === selectedPin.id);
        if (ev) selectJournalEntity('event', ev, { center: false, preserveTrigger: true });
      } else if (selectedPin.kind === 'npc') {
        const npc = enrichedNpcs.find((n) => n.id === selectedPin.id);
        if (npc) selectJournalEntity('npc', npc, { center: false, preserveTrigger: true });
      } else if (selectedPin.kind === 'alebrije') {
        const al = enrichedAlebrijes.find((a) => a.id === selectedPin.id);
        if (al) selectJournalEntity('alebrije', al, { center: false, preserveTrigger: true });
      } else if (selectedPin.kind === 'transit') {
        const p = platforms.find((item) => item.id === selectedPin.id);
        if (p) selectTransitPlatform(p, { center: false, preserveTrigger: true });
      }
    }
    syncVisitors();
    if (openPickerState) {
      openPickerState.entries = sortPinEntries(openPickerState.entries);
      renderPinPickerEntries(openPickerState.entries);
    }
    syncElevationSearchHint();
    if (!modal.hidden) renderJournalSidebar();
  }

  function getSelfElevationTier() {
    const self = getSelf();
    return classifyElevationTier(self?.floor ?? 0);
  }

  function localizedElevationTierLabel(tierId) {
    const meta = ELEVATION_TIERS.find((tier) => tier.id === tierId);
    return meta ? t(meta.legendKey) : t('map.tierAll');
  }

  function syncElevationBarUI() {
    if (!elevationBar) return;
    for (const btn of elevationBar.querySelectorAll?.('[data-elevation-tier]') ?? []) {
      const tierId = btn.dataset.elevationTier;
      if (occupiedElevationTiers && (tierId === 'battlement' || tierId === 'spire')) {
        btn.hidden = !occupiedElevationTiers.has(tierId);
      }
      const active = tierId === activeElevationTier;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', String(active));
    }
    if (occupiedElevationTiers && modal?.querySelectorAll) {
      for (const legendItem of modal.querySelectorAll('[data-elevation-legend-tier]') ?? []) {
        const tierId = legendItem.dataset?.elevationLegendTier;
        if (tierId === 'battlement' || tierId === 'spire') {
          legendItem.hidden = !occupiedElevationTiers.has(tierId);
        }
      }
    }
    const myLevelBtn =
      elevationMyLevelBtn ?? elevationBar.querySelector?.('[data-elevation-action="my-level"]');
    if (myLevelBtn) {
      const myLevelActive =
        activeElevationTier !== 'all' && activeElevationTier === getSelfElevationTier();
      myLevelBtn.classList.toggle('is-active', myLevelActive);
      myLevelBtn.setAttribute('aria-pressed', String(myLevelActive));
    }
  }

  function announceElevationTier(tierId, { fromMyLevel = false } = {}) {
    const message =
      tierId === 'all'
        ? t('map.elevationAnnounceAll')
        : t(fromMyLevel ? 'map.elevationAnnounceMyLevel' : 'map.elevationAnnounceTier', {
            tier: localizedElevationTierLabel(tierId),
          });
    if (elevationStatusEl) {
      setTextIfChanged(elevationStatusEl, message);
    }
    announcer?.announce?.(message, { dedupeKey: 'map-elevation-tier' });
  }

  function countOtherElevationSearchMatches() {
    if (!searchQuery || activeElevationTier === 'all') return 0;
    let count = 0;
    for (const s of enrichedSpots) {
      if (s.kind === 'station') continue;
      if (activeFilter !== 'all' && activeFilter !== s.category) continue;
      if (matchesElevationTier(s.floor, activeElevationTier)) continue;
      if (matchesSpotSearch(s, searchQuery)) count += 1;
    }
    if (activeFilter === 'all' || activeFilter === 'transit') {
      for (const p of platforms) {
        if (matchesElevationTier(p.floor, activeElevationTier)) continue;
        if (matchesStationSearch(p, searchQuery)) count += 1;
      }
    }
    if (activeFilter === 'all' || activeFilter === 'npcs') {
      for (const n of enrichedNpcs) {
        if (matchesElevationTier(n.floor, activeElevationTier)) continue;
        if (matchesNpcSearch(n, searchQuery)) count += 1;
      }
    }
    if (activeFilter === 'all' || activeFilter === 'alebrijes') {
      for (const a of enrichedAlebrijes) {
        if (matchesAlebrijeElevationTier(a, activeElevationTier)) continue;
        if (matchesAlebrijeSearch(a, searchQuery)) count += 1;
      }
    }
    if (activeFilter === 'all' || activeFilter === 'visitors') {
      const others = getOthers();
      for (const p of others.values()) {
        if (isBlocked(p.id)) continue;
        if (matchesElevationTier(p.floor, activeElevationTier)) continue;
        const pDistrict = districtOf(p.x, p.north, p.floor);
        if (matchesVisitorSearch({ name: p.name, district: pDistrict }, searchQuery)) {
          count += 1;
        }
      }
    }
    return count;
  }

  function syncElevationSearchHint() {
    if (!elevationSearchHint) return;
    const otherCount = countOtherElevationSearchMatches();
    if (otherCount <= 0) {
      setElementHidden(elevationSearchHint, true, {
        candidates: [
          elevationBar?.querySelector?.('[data-elevation-tier="all"]'),
          mapStage,
          mapSearchInput,
          closeBtn,
        ],
      });
      if (elevationSearchHintText) setTextIfChanged(elevationSearchHintText, '');
      return;
    }
    const hintText =
      otherCount === 1
        ? t('map.elevationSearchHintSingular')
        : t('map.elevationSearchHintPlural', { count: otherCount });
    if (elevationSearchHintText) setTextIfChanged(elevationSearchHintText, hintText);
    setElementHidden(elevationSearchHint, false);
  }

  function setElevationTier(tierId, { announce = true, fromMyLevel = false } = {}) {
    const nextTier = VALID_ELEVATION_TIERS.has(tierId) ? tierId : 'all';
    closePinPicker({ restoreFocus: false, announce: false });
    activeElevationTier = nextTier;
    syncElevationBarUI();
    syncElevationMapPathStates(modalRegions, activeElevationTier);
    updatePinStates();
    if (announce) {
      announceElevationTier(activeElevationTier, { fromMyLevel });
    }
  }

  function selectMyElevationTier() {
    const selfTier = getSelfElevationTier();
    if (activeElevationTier === selfTier) {
      setElevationTier('all', { announce: true, fromMyLevel: false });
    } else {
      setElevationTier(selfTier, { announce: true, fromMyLevel: true });
    }
  }

  function setFilter(filterId) {
    closePinPicker({ restoreFocus: false, announce: false });
    activeFilter = filterId;
    if (filterId === 'npcs') refreshNpcSnapshot();
    else if (filterId === 'alebrijes') refreshAlebrijeSnapshot();
    for (const btn of filterBar.querySelectorAll('.map-filter-chip')) {
      const active = btn.dataset.filter === filterId;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', String(active));
    }
    updatePinStates();
  }

  function syncTabUI(tab) {
    activeTab = tab;
    const isJournal = tab === 'journal';
    syncTabElementState(tabJournalBtn, isJournal, { panel: panelJournal });
    syncTabElementState(tabVisitorsBtn, !isJournal, { panel: panelVisitors });
  }

  function setTab(tab) {
    syncTabUI(tab);
    if (tab === 'journal') renderJournalSidebar();
    else renderVisitorsSidebar();
  }

  function open({ focusVisitorId = null, tab = null, opener = null } = {}) {
    if (!getSelf()) return;
    const wasOpen = !modal.hidden;
    if (!wasOpen) {
      returnFocusTo = resolveReturnFocusTarget(opener, document.activeElement, get('map-toggle'));
      onOpen?.();
      modal.hidden = false;
      setBackgroundInert(true);
    }
    ensureDistrictInitialized();
    refreshNpcSnapshot();
    syncTrackedNpcWaypoint(true);
    refreshAlebrijeSnapshot();
    syncSelectedCharacterPin();
    renderSelectionReticle();
    cachedSvgRect = null;
    lastClusterSignature = '';
    populateDistrictOptions();
    const focusTarget =
      focusVisitorId && !isBlocked(focusVisitorId) ? getOthers().get(focusVisitorId) : null;
    const targetTab = focusTarget ? 'visitors' : (tab ?? activeTab);
    syncTabUI(targetTab);
    clearDetailCopyStatus();
    syncSelf();
    syncVisitors({ renderSidebar: !focusTarget });
    syncProgress();

    if (focusTarget) {
      selectVisitor(focusTarget, { center: true });
      renderVisitorsSidebar();
    } else if (!selectedPin) {
      resetView();
      renderDetailCard();
    } else {
      applyViewBox();
      renderDetailCard({ forceMeasure: true });
    }
    closeBtn.focus({ preventScroll: true });
  }

  function close({ reason = 'keyboard', restoreFocus = true } = {}) {
    if (modal.hidden) return;
    closePinPicker({ restoreFocus: false, announce: false });
    if (searchQuery || mapSearchInput?.value) {
      mapSearchController.clear({ focusInput: false, announce: false });
    } else {
      mapSearchController.cancel();
    }
    cancelScheduledViewBox();
    clearDetailCopyStatus();
    panDrag = null;
    cachedMapRect = null;
    cachedSvgRect = null;
    lastDetailCardHeight = '';
    modal.hidden = true;
    setBackgroundInert(false);
    const opener = returnFocusTo;
    returnFocusTo = null;
    onClose?.({ reason, returnFocusTo: opener });
    if (!restoreFocus || reason === 'pointer') return;
    const fallback = get('map-toggle');
    const target = resolveReturnFocusTarget(opener, null, fallback);
    if (target) {
      target.focus({ preventScroll: true });
    }
    if (
      document.activeElement === document.body &&
      fallback &&
      fallback !== target &&
      !fallback.closest('[hidden], [inert]')
    ) {
      fallback.focus({ preventScroll: true });
    }
  }

  function toggle(options) {
    if (modal.hidden) open(options);
    else close(options);
  }

  function isOpen() {
    return !modal.hidden;
  }

  wireFocusTrap(modal, { isOpen });

  // Event wiring
  closeBtn.addEventListener('click', (event) => {
    close({ reason: event.detail > 0 ? 'pointer' : 'keyboard' });
  });
  backdrop.addEventListener('click', () => {
    close({ reason: 'pointer' });
  });

  filterBar.addEventListener('click', (e) => {
    const btn = e.target.closest('.map-filter-chip');
    if (!btn) return;
    setFilter(btn.dataset.filter);
  });

  elevationBar?.addEventListener('click', (e) => {
    const btn = e.target?.closest?.('.map-elevation-chip');
    if (!btn) return;
    if (btn.dataset?.elevationAction === 'my-level') {
      selectMyElevationTier();
      return;
    }
    if (btn.dataset?.elevationTier) {
      setElevationTier(btn.dataset.elevationTier);
    }
  });

  elevationShowAllBtn?.addEventListener('click', () => {
    setElevationTier('all');
  });

  function wirePanButton(btn, dxSteps, dySteps) {
    btn?.addEventListener('click', () => {
      if (btn.getAttribute('aria-disabled') === 'true') return;
      panBy(dxSteps, dySteps);
    });
  }
  wirePanButton(panNorthBtn, 0, -1);
  wirePanButton(panSouthBtn, 0, 1);
  wirePanButton(panWestBtn, -1, 0);
  wirePanButton(panEastBtn, 1, 0);

  zoomInBtn.addEventListener('click', zoomIn);
  zoomOutBtn.addEventListener('click', zoomOut);
  zoomResetBtn.addEventListener('click', resetView);

  mapStage.addEventListener('keydown', (e) => {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    const target = e.target;
    const isStageOrPin =
      target === mapStage || target === mapSvg || Boolean(target?.closest?.('.map-pin'));
    if (!isStageOrPin) return;
    const stepMultiplier = e.shiftKey ? 2 : 1;
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      panBy(0, -1, stepMultiplier);
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      panBy(0, 1, stepMultiplier);
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      panBy(-1, 0, stepMultiplier);
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      panBy(1, 0, stepMultiplier);
    } else if (e.key === '+' || e.key === '=') {
      e.preventDefault();
      zoomIn();
    } else if (e.key === '-' || e.key === '_') {
      e.preventDefault();
      zoomOut();
    } else if (e.key === '0' || e.key === 'Home') {
      e.preventDefault();
      resetView();
    }
  });

  pinPickerCloseBtn?.addEventListener('click', (e) => {
    e.stopPropagation();
    closePinPicker({ restoreFocus: true, announce: true });
  });

  pinPicker?.addEventListener('keydown', (e) => {
    if (!openPickerState || pinPicker.hidden) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      closePinPicker({ restoreFocus: true, announce: true });
      return;
    }
    const items = Array.from(pinPickerList?.children ?? []);
    if (items.length === 0) return;
    const currentIdx = items.indexOf(document.activeElement);
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      const nextIdx = currentIdx < 0 ? 0 : (currentIdx + 1) % items.length;
      items[nextIdx]?.focus?.({ preventScroll: true });
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      const nextIdx = currentIdx <= 0 ? items.length - 1 : currentIdx - 1;
      items[nextIdx]?.focus?.({ preventScroll: true });
    } else if (e.key === 'Home') {
      e.preventDefault();
      items[0]?.focus?.({ preventScroll: true });
    } else if (e.key === 'End') {
      e.preventDefault();
      items[items.length - 1]?.focus?.({ preventScroll: true });
    }
  });

  modal.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (openPickerState) {
      e.preventDefault();
      e.stopPropagation();
      closePinPicker({ restoreFocus: true, announce: true });
      return;
    }
    if (selectedPin && !detailCard.hidden) {
      e.preventDefault();
      e.stopPropagation();
      dismissDetailCard({ restoreFocus: true });
    }
  });

  modal.addEventListener('click', (e) => {
    if (!openPickerState) return;
    if (e.target?.closest?.('#map-pin-picker') || e.target?.closest?.('.map-pin')) return;
    closePinPicker({ restoreFocus: false, announce: false });
  });

  function invalidateMapRect() {
    cachedMapRect = null;
    cachedSvgRect = null;
  }

  globalThis.window?.addEventListener?.('resize', invalidateMapRect);

  mapStage.addEventListener(
    'wheel',
    (e) => {
      if (e.target?.closest?.('#map-pin-picker')) return;
      e.preventDefault();
      closePinPicker({ restoreFocus: false, announce: false });
      const factor = e.deltaY < 0 ? 1.2 : 1 / 1.2;
      zoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, Number((zoom * factor).toFixed(2))));
      scheduleViewBox();
    },
    { passive: false },
  );

  // Pointer drag panning (mouse + touch) with threshold so pin clicks stay crisp
  mapStage.addEventListener('pointerdown', (e) => {
    if (e.pointerType) lastPointerType = e.pointerType;
    if (
      e.button !== 0 ||
      e.target.closest('button') ||
      e.target.closest('.map-zoom-controls') ||
      e.target.closest('#map-pin-picker') ||
      e.target.closest('#map-detail-card')
    )
      return;
    cachedMapRect = mapSvg.getBoundingClientRect();
    panDrag = {
      id: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      lastX: e.clientX,
      lastY: e.clientY,
      dragging: false,
    };
  });

  mapStage.addEventListener('pointermove', (e) => {
    if (!panDrag || panDrag.id !== e.pointerId) return;
    const dx = e.clientX - panDrag.lastX;
    const dy = e.clientY - panDrag.lastY;
    if (!panDrag.dragging) {
      if (Math.hypot(e.clientX - panDrag.startX, e.clientY - panDrag.startY) < 5) return;
      panDrag.dragging = true;
      closePinPicker({ restoreFocus: false, announce: false });
      mapStage.setPointerCapture(e.pointerId);
      mapStage.classList.add('is-dragging');
    }
    const rect = cachedMapRect;
    if (rect && rect.width > 0 && rect.height > 0) {
      const scaleX = vbW / zoom / rect.width;
      const scaleY = vbH / zoom / rect.height;
      centerX -= dx * scaleX;
      centerY -= dy * scaleY;
      scheduleViewBox();
    }
    panDrag.lastX = e.clientX;
    panDrag.lastY = e.clientY;
  });

  const endPan = (e) => {
    if (!panDrag || panDrag.id !== e.pointerId) return;
    if (panDrag.dragging && mapStage.hasPointerCapture(e.pointerId)) {
      mapStage.releasePointerCapture(e.pointerId);
    }
    mapStage.classList.remove('is-dragging');
    panDrag = null;
    cachedMapRect = null;
  };
  mapStage.addEventListener('pointerup', endPan);
  mapStage.addEventListener('pointercancel', endPan);

  detailFollowBtn?.addEventListener('click', () => {
    if (selectedPin?.kind !== 'visitor' || detailFollowBtn.disabled || isBlocked(selectedPin.id)) {
      return;
    }
    const following = Boolean(isFollowingVisitor?.(selectedPin.id));
    if (!following && (selectedPin.canFollow === false || selectedPin.quiet)) return;
    onToggleFollow?.(selectedPin.id);
    renderDetailCard();
  });

  detailWarpBtn?.addEventListener('click', () => {
    if (!selectedPin || detailWarpBtn.disabled) return;
    if (selectedPin.kind === 'spot') {
      onTeleport?.({ targetType: 'spot', spotId: selectedPin.id });
    } else if (selectedPin.kind === 'transit') {
      onTeleport?.({ targetType: 'transit', platformId: selectedPin.id });
    } else if (selectedPin.kind === 'visitor') {
      if (!selectedPin.canJump || isBlocked(selectedPin.id)) return;
      onTeleport?.({ targetType: 'player', playerId: selectedPin.id });
    }
  });

  detailCopyLinkBtn?.addEventListener('click', async () => {
    const spotId =
      selectedPin?.kind === 'spot'
        ? selectedPin.id
        : selectedPin?.kind === 'transit'
          ? (selectedPin.spotId ?? null)
          : null;
    if (!spotId) return;
    const selectedKind = selectedPin.kind;
    const selectedId = selectedPin.id;
    const title = selectedPin.title;
    const requestId = ++copyStatusRequestId;
    let result;
    try {
      result = await onCopyLandmarkLink?.({ spotId, title });
    } catch {
      return;
    }
    if (
      requestId !== copyStatusRequestId ||
      modal.hidden ||
      selectedPin?.kind !== selectedKind ||
      selectedPin.id !== selectedId
    ) {
      return;
    }
    const statusText = formatCopyStatusResult(result, title);
    if (!detailCopyStatus || !statusText) return;
    setTextIfChanged(detailCopyStatus, statusText);
    detailCopyStatus.hidden = false;
    syncDetailCardOffset({ forceMeasure: true });
  });

  detailWaypointBtn.addEventListener('click', () => {
    if (!selectedPin) return;
    const isCurrent =
      waypoint && waypoint.kind === selectedPin.kind && waypoint.id === selectedPin.id;
    if (isCurrent) {
      clearWaypoint();
    } else {
      setWaypoint({
        kind: selectedPin.kind,
        id: selectedPin.id,
        title: selectedPin.title,
        x: selectedPin.x,
        north: selectedPin.north,
        floor: selectedPin.floor,
        ...(Number.isFinite(selectedPin.orbitFloor) ? { orbitFloor: selectedPin.orbitFloor } : {}),
      });
    }
  });

  detailCloseBtn.addEventListener('click', () => {
    dismissDetailCard({ restoreFocus: true });
  });

  function stepSelectedNpcQuote(delta) {
    if (selectedPin?.kind !== 'npc' || !Array.isArray(selectedPin.quotes)) return;
    const total = selectedPin.quotes.length;
    if (total < 2) return;
    const npc = enrichedNpcs.find((n) => n.id === selectedPin.id);
    if (!npc) return;
    selectedNpcQuoteIndex = (((selectedNpcQuoteIndex + delta) % total) + total) % total;
    const { title, role, soundLabel, isMusical, extra, quotes, quoteIndex } =
      JOURNAL_ENTITY_DESCRIPTORS.npc.resolve(npc, selectedNpcQuoteIndex);
    selectedNpcQuoteIndex = quoteIndex;
    Object.assign(selectedPin, {
      title,
      role,
      soundLabel,
      isMusical,
      extra,
      quotes,
      quoteIndex,
    });
    renderDetailCard({ forceMeasure: true });
    const activeQuote = quotes[quoteIndex];
    if (activeQuote) {
      announcer?.announce?.(
        t('map.quoteAnnounce', {
          tag: t(activeQuote.tagKey),
          index: quoteIndex + 1,
          total: quotes.length,
          quote: activeQuote.text,
        }),
        { dedupeKey: 'map-npc-quote' },
      );
    }
  }

  detailQuotePrevBtn?.addEventListener('click', () => stepSelectedNpcQuote(-1));
  detailQuoteNextBtn?.addEventListener('click', () => stepSelectedNpcQuote(1));

  tabJournalBtn.addEventListener('click', () => setTab('journal'));
  tabVisitorsBtn.addEventListener('click', () => setTab('visitors'));
  wireTablist(tabJournalBtn.parentElement, {
    tabs: [tabJournalBtn, tabVisitorsBtn],
    onSelect: (tabEl) => setTab(tabEl === tabJournalBtn ? 'journal' : 'visitors'),
  });

  function countCategorySearchMatches(entities, matchesSearch, discoveredSet, view = null) {
    let filtered = 0;
    let unfiltered = 0;
    for (const item of entities) {
      if (!matchesSearch(item, searchQuery)) continue;
      unfiltered += 1;
      if (view && !matchesJournalDistrict(view, item)) continue;
      if (!view && selectedDistrictFilter !== 'all' && item.district !== selectedDistrictFilter) {
        continue;
      }
      if (
        view === 'npcs' &&
        journalView === 'npcs' &&
        performersOnly &&
        !isMusicalPerformer(item)
      ) {
        continue;
      }
      if (undiscoveredOnly && discoveredSet.has(item.id)) continue;
      filtered += 1;
    }
    return { filtered, unfiltered };
  }

  function computeSearchCounts() {
    const self = getSelf();
    const others = getOthers();
    let visibleOthersCount = 0;
    for (const p of others.values()) {
      if (!isBlocked(p.id)) visibleOthersCount += 1;
    }
    const totalVisitors = (self ? 1 : 0) + visibleOthersCount;
    const totalLandmarks = enrichedSpots.length;
    const totalEvents = enrichedEvents.length;
    const totalNpcs = enrichedNpcs.length;
    const totalAlebrijes = enrichedAlebrijes.length;

    if (!searchQuery) {
      return {
        landmarks: totalLandmarks,
        events: totalEvents,
        npcs: totalNpcs,
        alebrijes: totalAlebrijes,
        visitors: totalVisitors,
        transit: platforms.length,
        unfilteredLandmarks: totalLandmarks,
        unfilteredEvents: totalEvents,
        unfilteredNpcs: totalNpcs,
        unfilteredAlebrijes: totalAlebrijes,
        totalLandmarks,
        totalEvents,
        totalNpcs,
        totalAlebrijes,
        totalVisitors,
      };
    }

    const { filtered: landmarks, unfiltered: unfilteredLandmarks } = countCategorySearchMatches(
      enrichedSpots,
      matchesSpotSearch,
      discoveredSpots,
      'landmarks',
    );
    const { filtered: eventsCount, unfiltered: unfilteredEvents } = countCategorySearchMatches(
      enrichedEvents,
      matchesEventSearch,
      triggeredEvents,
      'events',
    );
    const { filtered: npcsCount, unfiltered: unfilteredNpcs } = countCategorySearchMatches(
      enrichedNpcs,
      matchesNpcSearch,
      metNpcs,
      'npcs',
    );
    const { filtered: alebrijesCount, unfiltered: unfilteredAlebrijes } =
      countCategorySearchMatches(
        enrichedAlebrijes,
        matchesAlebrijeSearch,
        spottedAlebrijes,
        'alebrijes',
      );

    let visitors = 0;
    if (self) {
      const selfDistrict = districtOf(self.x, self.north, self.floor);
      if (matchesVisitorSearch({ name: self.name, district: selfDistrict }, searchQuery)) {
        visitors += 1;
      }
    }
    for (const p of others.values()) {
      if (isBlocked(p.id)) continue;
      const pDistrict = districtOf(p.x, p.north, p.floor);
      if (matchesVisitorSearch({ name: p.name, district: pDistrict }, searchQuery)) {
        visitors += 1;
      }
    }

    let transitCount = 0;
    for (const p of platforms) {
      if (matchesStationSearch(p, searchQuery)) transitCount += 1;
    }

    return {
      landmarks,
      events: eventsCount,
      npcs: npcsCount,
      alebrijes: alebrijesCount,
      visitors,
      transit: transitCount,
      unfilteredLandmarks,
      unfilteredEvents,
      unfilteredNpcs,
      unfilteredAlebrijes,
      totalLandmarks,
      totalEvents,
      totalNpcs,
      totalAlebrijes,
      totalVisitors,
    };
  }

  function updateSearchTabCounts(counts = computeSearchCounts()) {
    const hasSearch = searchQuery.length > 0;
    setTextIfChanged(
      tabVisitorsBtn,
      t('map.tabVisitors', { count: hasSearch ? counts.visitors : counts.totalVisitors }),
    );
    setTextIfChanged(
      journalViewLandmarksBtn,
      t('map.journalLandmarksCount', {
        count: hasSearch ? counts.landmarks : counts.totalLandmarks,
      }),
    );
    setTextIfChanged(
      journalViewEventsBtn,
      t('map.journalEventsCount', { count: hasSearch ? counts.events : counts.totalEvents }),
    );
    if (journalViewNpcsBtn) {
      setTextIfChanged(
        journalViewNpcsBtn,
        t('map.journalResidentsCount', { count: hasSearch ? counts.npcs : counts.totalNpcs }),
      );
    }
    if (journalViewAlebrijesBtn) {
      setTextIfChanged(
        journalViewAlebrijesBtn,
        t('map.journalAlebrijesCount', {
          count: hasSearch ? counts.alebrijes : counts.totalAlebrijes,
        }),
      );
    }
  }

  function formatSearchEmptyMessage(view, counts = computeSearchCounts()) {
    const targets = [];
    if (view !== 'landmarks' && counts.landmarks > 0) {
      targets.push(t('map.journalLandmarksCount', { count: counts.landmarks }));
    }
    if (view !== 'events' && counts.events > 0) {
      targets.push(t('map.journalEventsCount', { count: counts.events }));
    }
    if (view !== 'npcs' && counts.npcs > 0) {
      targets.push(t('map.journalResidentsCount', { count: counts.npcs }));
    }
    if (view !== 'alebrijes' && counts.alebrijes > 0) {
      targets.push(t('map.journalAlebrijesCount', { count: counts.alebrijes }));
    }
    if (view !== 'visitors' && counts.visitors > 0) {
      targets.push(t('map.tabVisitors', { count: counts.visitors }));
    }
    if (counts.transit > 0) {
      targets.push(
        counts.transit === 1
          ? t('map.searchMatchTransitSingular')
          : t('map.searchMatchTransitPlural', { count: counts.transit }),
      );
    }
    if (targets.length > 0) {
      const joined = targets.join(', ');
      return view === 'visitors'
        ? t('map.visitorsNoMatchesOther', { targets: joined })
        : t('map.searchNoMatchesOther', { targets: joined });
    }
    const hiddenJournalMatches =
      counts.unfilteredLandmarks -
      counts.landmarks +
      (counts.unfilteredEvents - counts.events) +
      (counts.unfilteredNpcs - counts.npcs) +
      (counts.unfilteredAlebrijes - counts.alebrijes);
    if (view !== 'visitors' && hiddenJournalMatches > 0) {
      return hiddenJournalMatches === 1
        ? t('map.searchNoMatchesFilteredSingular')
        : t('map.searchNoMatchesFilteredPlural', { count: hiddenJournalMatches });
    }
    return view === 'visitors' ? t('map.visitorsNoMatches') : t('map.searchNoMatches');
  }

  function setSearchQuery(nextValue) {
    closePinPicker({ restoreFocus: false, announce: false });
    searchQuery = normalizeSearchQuery(nextValue);
    if (mapSearchInput && mapSearchInput.value !== nextValue) {
      mapSearchInput.value = nextValue;
    }
    if (mapSearchClearBtn) {
      mapSearchClearBtn.hidden = searchQuery.length === 0;
    }
    if (searchQuery && !hasLocaleData('all')) {
      void loadAllLocaleData()
        .then(() => {
          if (searchQuery) {
            setSearchQuery(searchQuery);
          }
        })
        .catch(() => {});
    }
    if (/[가-힣]/.test(searchQuery) && !hasDistrictKoData()) {
      void loadDistrictKo()
        .then((data) => {
          if (data && searchQuery) {
            setSearchQuery(searchQuery);
          }
        })
        .catch(() => {});
    }

    const counts = computeSearchCounts();
    if (searchQuery) {
      const journalOrder = ['landmarks', 'events', 'npcs', 'alebrijes'];
      if (activeTab === 'journal') {
        if ((counts[journalView] ?? 0) === 0) {
          const nextView = journalOrder.find((v) => v !== journalView && (counts[v] ?? 0) > 0);
          if (nextView) {
            journalView = nextView;
            populateDistrictOptions();
          } else if (counts.visitors > 0) {
            syncTabUI('visitors');
          }
        }
      } else if (counts.visitors === 0) {
        const nextView = journalOrder.find((v) => (counts[v] ?? 0) > 0);
        if (nextView) {
          if (journalView !== nextView) {
            journalView = nextView;
            populateDistrictOptions();
          }
          syncTabUI('journal');
        }
      }
    }

    updatePinStates();
    updateSearchTabCounts(counts);
    if (activeTab === 'journal') return renderJournalSidebar(counts);
    return renderVisitorsSidebar(counts);
  }

  mapSearchInput?.addEventListener('focus', () => {
    if (!hasLocaleData('all')) {
      void loadAllLocaleData()
        .then(() => {
          if (searchQuery) {
            setSearchQuery(searchQuery);
          }
        })
        .catch(() => {});
    }
  });

  const mapSearchController = createSearchFieldController({
    input: mapSearchInput,
    clearBtn: mapSearchClearBtn,
    announcer,
    dedupeKey: 'map-search',
    onQueryChange: (nextValue) => setSearchQuery(nextValue),
    formatStatus: ({ count, cleared }) => {
      if (activeTab === 'visitors') {
        if (cleared) {
          return count === 1
            ? t('roster.searchClearedSingular')
            : t('roster.searchClearedPlural', { count });
        }
        if (count === 0) return formatSearchEmptyMessage('visitors');
        return count === 1
          ? t('roster.searchResultsSingular')
          : t('roster.searchResultsPlural', { count });
      }
      if (cleared) {
        return count === 1
          ? t('map.searchClearedSingular')
          : t('map.searchClearedPlural', { count });
      }
      if (count === 0) return formatSearchEmptyMessage(journalView);
      return count === 1 ? t('map.searchResultsSingular') : t('map.searchResultsPlural', { count });
    },
  });

  function setJournalView(nextView) {
    if (journalView === nextView) return;
    journalView = nextView;
    syncPerformersToggleVisibility();
    populateDistrictOptions();
    renderJournalSidebar();
  }

  journalViewLandmarksBtn.addEventListener('click', () => setJournalView('landmarks'));
  journalViewEventsBtn.addEventListener('click', () => setJournalView('events'));
  journalViewNpcsBtn?.addEventListener('click', () => setJournalView('npcs'));
  journalViewAlebrijesBtn?.addEventListener('click', () => setJournalView('alebrijes'));
  journalDistrictSelect.addEventListener('change', () => {
    selectedDistrictFilter = journalDistrictSelect.value;
    renderJournalSidebar();
  });
  journalPerformersOnly?.addEventListener('change', () => {
    performersOnly = Boolean(journalPerformersOnly.checked);
    renderJournalSidebar();
  });
  journalUndiscoveredToggle.addEventListener('change', () => {
    undiscoveredOnly = journalUndiscoveredToggle.checked;
    renderJournalSidebar();
  });

  globalThis.window?.addEventListener?.('resize', () => {
    if (modal.hidden) return;
    scheduleViewBox();
    if (selectedPin) syncDetailCardOffset({ forceMeasure: true });
  });

  // Initialize static map pins and default viewBox if geometry was provided eagerly
  if (geometry) initDistrict(geometry);

  return {
    initDistrict,
    open,
    close,
    toggle,
    isOpen,
    syncSelf,
    syncVisitors,
    syncVisitorBlock,
    markVisitorDirty,
    flushVisitorMoves,
    syncTrackedNpcWaypoint,
    syncProgress,
    refreshLocale,
    refreshFollowState() {
      if (selectedPin) renderDetailCard();
    },
    setWaypoint,
    clearWaypoint,
    getWaypoint: () => waypoint,
    checkWaypointReached,
    setElevationTier,
    getElevationTier: () => activeElevationTier,
  };
}
