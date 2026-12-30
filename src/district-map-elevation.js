import { transit } from '../shared/navigation.js';
import { resolveMapSurfaces } from './map-geometry.js';

const SVG_NS = 'http://www.w3.org/2000/svg';

export const ELEVATION_TIER_THRESHOLDS = Object.freeze({
  streetMax: 2.7,
  midMax: 10.0,
  upperMax: 20.0,
  summitMax: 35.0,
  battlementMax: 50.0,
});

export const ELEVATION_TIERS = Object.freeze([
  Object.freeze({
    id: 'street',
    className: 'walk-route elevation-tier-path tier-street',
    patternId: null,
    labelKey: 'map.tierStreet',
    legendKey: 'map.legendTierStreet',
  }),
  Object.freeze({
    id: 'mid',
    className: 'walk-route elevation-tier-path tier-mid',
    patternId: 'map-tier-mid-dots',
    labelKey: 'map.tierMid',
    legendKey: 'map.legendTierMid',
  }),
  Object.freeze({
    id: 'upper',
    className: 'walk-route high-route elevation-tier-path tier-upper',
    patternId: 'map-skyway-hatch',
    labelKey: 'map.tierUpper',
    legendKey: 'map.legendTierUpper',
  }),
  Object.freeze({
    id: 'summit',
    className: 'walk-route elevation-tier-path tier-summit',
    patternId: 'map-tier-summit-cross',
    labelKey: 'map.tierSummit',
    legendKey: 'map.legendTierSummit',
  }),
  Object.freeze({
    id: 'battlement',
    className: 'walk-route elevation-tier-path tier-battlement',
    patternId: 'map-tier-battlement-diag',
    labelKey: 'map.tierBattlement',
    legendKey: 'map.legendTierBattlement',
  }),
  Object.freeze({
    id: 'spire',
    className: 'walk-route elevation-tier-path tier-spire',
    patternId: 'map-tier-spire-diamond',
    labelKey: 'map.tierSpire',
    legendKey: 'map.legendTierSpire',
  }),
]);

export const VALID_ELEVATION_TIERS = new Set(['all', ...ELEVATION_TIERS.map((tier) => tier.id)]);

export function classifyElevationTier(z) {
  const elev = Number.isFinite(z) ? z : 0;
  if (elev <= ELEVATION_TIER_THRESHOLDS.streetMax) return 'street';
  if (elev <= ELEVATION_TIER_THRESHOLDS.midMax) return 'mid';
  if (elev <= ELEVATION_TIER_THRESHOLDS.upperMax) return 'upper';
  if (elev <= ELEVATION_TIER_THRESHOLDS.summitMax) return 'summit';
  if (elev <= ELEVATION_TIER_THRESHOLDS.battlementMax) return 'battlement';
  return 'spire';
}

export function matchesElevationTier(z, activeTier = 'all') {
  if (!activeTier || activeTier === 'all') return true;
  return classifyElevationTier(z) === activeTier;
}

function svgEl(tag, attrs = {}) {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    el.setAttribute(k, String(v));
  }
  return el;
}

export function buildElevationMapGeometry(baseGeometry = null, surfaceOptions = undefined) {
  const { walks: mergedWalks, quads: mergedQuads } = resolveMapSurfaces(surfaceOptions);
  const sourceTransit =
    surfaceOptions && typeof surfaceOptions === 'object' && surfaceOptions.transit !== undefined
      ? surfaceOptions.transit
      : transit;
  let west = Infinity;
  let east = -Infinity;
  let south = Infinity;
  let north = -Infinity;

  const outlinesByTier = Object.fromEntries(ELEVATION_TIERS.map((tier) => [tier.id, new Set()]));

  for (const [, x0, x1, n0, n1, floor, end = floor] of mergedWalks) {
    if (!baseGeometry?.bounds) {
      west = Math.min(west, x0);
      east = Math.max(east, x1);
      south = Math.min(south, n0);
      north = Math.max(north, n1);
    }
    const outline = `M${x0},${n0}H${x1}V${n1}H${x0}Z`;
    const tierId = classifyElevationTier(Math.max(floor, end));
    outlinesByTier[tierId].add(outline);
  }

  for (const [, ax, ay, bx, by, cx, cy, dx, dy, h0, h1 = h0] of mergedQuads) {
    if (!baseGeometry?.bounds) {
      west = Math.min(west, ax, bx, cx, dx);
      east = Math.max(east, ax, bx, cx, dx);
      south = Math.min(south, ay, by, cy, dy);
      north = Math.max(north, ay, by, cy, dy);
    }
    const outline = `M${ax},${ay}L${bx},${by}L${cx},${cy}L${dx},${dy}Z`;
    const tierId = classifyElevationTier(Math.max(h0, h1));
    outlinesByTier[tierId].add(outline);
  }

  let bounds = baseGeometry?.bounds ?? null;
  if (!bounds) {
    const padX = 36;
    const padTop = 28;
    const padBottom = 20;
    const vbX = west - padX;
    const vbY = -north - padTop;
    const vbW = east - west + padX * 2;
    const vbH = north - south + padTop + padBottom;
    bounds = { west, east, south, north, vbX, vbY, vbW, vbH };
  }

  const trolleyPath =
    typeof baseGeometry?.trolleyPath === 'string'
      ? baseGeometry.trolleyPath
      : sourceTransit?.trolley?.points?.length
        ? `${sourceTransit.trolley.points.map((p, i) => `${i === 0 ? 'M' : 'L'}${p[0]},${p[1]}`).join('')}Z`
        : '';

  const cablePaths = Array.isArray(baseGeometry?.cablePaths)
    ? [...baseGeometry.cablePaths]
    : (sourceTransit?.cablecars ?? [])
        .filter((line) => line.points?.length)
        .map((line) => line.points.map((p, i) => `${i === 0 ? 'M' : 'L'}${p[0]},${p[1]}`).join(''));

  const tiers = {};
  const tierCounts = {};
  for (const tier of ELEVATION_TIERS) {
    const outlines = outlinesByTier[tier.id];
    tierCounts[tier.id] = outlines.size;
    tiers[tier.id] = Array.from(outlines).join('');
  }

  return {
    bounds,
    tiers,
    tierCounts,
    trolleyPath,
    cablePaths,
  };
}

export function renderElevationMapPaths(container, elevationGeometry) {
  container.replaceChildren();
  for (const tier of ELEVATION_TIERS) {
    const d = elevationGeometry.tiers?.[tier.id];
    if (!d) continue;
    const attrs = {
      d,
      class: tier.className,
      'data-elevation-tier': tier.id,
    };
    if (tier.patternId) {
      attrs['data-pattern'] = tier.patternId;
    }
    container.append(svgEl('path', attrs));
  }
  if (elevationGeometry.trolleyPath) {
    container.append(svgEl('path', { d: elevationGeometry.trolleyPath, class: 'transit-route' }));
  }
  for (const d of elevationGeometry.cablePaths ?? []) {
    container.append(svgEl('path', { d, class: 'cable-route' }));
  }
}

export function syncElevationMapPathStates(container, activeTier = 'all') {
  if (!container) return;
  const isAll = !activeTier || activeTier === 'all';
  for (const child of container.children ?? []) {
    const tierId = child.getAttribute?.('data-elevation-tier');
    if (!tierId) continue;
    const isActive = !isAll && tierId === activeTier;
    const isDimmed = !isAll && tierId !== activeTier;
    child.classList?.toggle?.('is-tier-active', isActive);
    child.classList?.toggle?.('is-tier-dimmed', isDimmed);
  }
}
