import { readFileSync } from 'node:fs';
import { collectTransitPlatforms } from '../../shared/navigation-shared.js';
import { getTrolleyInfillLandingPiers } from '../../shared/overlay-specs.js';

const HANGUL_RE = /[가-힣]/;
const MUSICAL_SOUNDS = new Set(['guitar', 'violin', 'trumpet', 'accordion', 'maracas', 'singer']);

function deepFreeze(value) {
  if (value === null || typeof value !== 'object') return value;
  if (Object.isFrozen(value)) return value;
  Object.freeze(value);
  for (const key of Object.keys(value)) {
    deepFreeze(value[key]);
  }
  return value;
}

function isMovingNpc(npc) {
  return Array.isArray(npc.path) && npc.path.length >= 2 && (npc.speed ?? 0) > 0.05;
}

function isMusicalNpc(npc) {
  return MUSICAL_SOUNDS.has(npc.sound) || MUSICAL_SOUNDS.has(npc.prop);
}

/**
 * Formats UI progress counters such as "0 / 78" or "1 / 107" from live totals.
 */
export function formatProgress(done, total) {
  return `${done} / ${total}`;
}

/**
 * Computes the expected number of solid overlay prop collider footprints
 * derived from `shared/overlay-colliders.js` for a list of overlays.
 */
export function countSolidOverlayProps(overlayList) {
  let count = 0;
  for (const overlay of overlayList) {
    if (overlay.kind === 'lantern-pavilion') {
      count += 4;
    } else if (overlay.kind === 'plaza-kiosk') {
      count += 1;
    } else if (overlay.kind === 'cafe-terrace') {
      count += 6;
    } else if (overlay.kind === 'trolley-infill-station') {
      count += 8 + (overlay.towerBounds ? 4 : 0) + getTrolleyInfillLandingPiers(overlay).length;
    } else if (overlay.kind === 'casa-hearth') {
      count += 3;
    }
  }
  return count;
}

/**
 * Builds a frozen world manifest from a parsed `shared/district.json` payload.
 */
export function buildWorldManifest(rawDistrict) {
  const district = deepFreeze(structuredClone(rawDistrict));

  const spots = district.spots ?? [];
  const nonStationSpots = spots.filter((s) => s.kind !== 'station');
  const stationSpots = spots.filter((s) => s.kind === 'station');
  const shrineSpots = spots.filter((s) => s.kind === 'shrine');
  const shopSpots = spots.filter((s) => s.kind === 'shop');

  const events = district.events ?? [];
  const swoopEvents = events.filter((e) => e.effect === 'alebrije_swoop');
  const bellEvents = events.filter((e) => e.effect === 'station_bell');

  const npcs = district.npcs ?? [];
  const movingNpcs = npcs.filter(isMovingNpc);
  const stationaryNpcs = npcs.filter((n) => !isMovingNpc(n));
  const musicalNpcs = npcs.filter(isMusicalNpc);
  const movingMusicalNpcs = musicalNpcs.filter(isMovingNpc);
  const stationaryMusicalNpcs = musicalNpcs.filter((n) => !isMovingNpc(n));

  let npcWaypoints = 0;
  let npcMovingSegments = 0;
  for (const npc of npcs) {
    if (Array.isArray(npc.path)) {
      npcWaypoints += npc.path.length;
      if (isMovingNpc(npc)) {
        npcMovingSegments += npc.path.length;
      }
    }
  }

  const overlays = district.overlays ?? [];
  const overlaysByKind = {};
  const overlayCountsByKind = {};
  for (const overlay of overlays) {
    if (!overlaysByKind[overlay.kind]) {
      overlaysByKind[overlay.kind] = [];
    }
    overlaysByKind[overlay.kind].push(overlay);
  }
  for (const kind of Object.keys(overlaysByKind).sort()) {
    overlayCountsByKind[kind] = overlaysByKind[kind].length;
  }

  const benches = district.benches ?? [];
  const runtimeBenches = benches.filter((b) => Boolean(b.runtime));
  const koreanNamedBenches = benches.filter(
    (b) => typeof b.name === 'string' && HANGUL_RE.test(b.name),
  );

  const alebrijes = district.alebrijes ?? [];
  const alebrijeArchetypes = [...new Set(alebrijes.map((a) => a.archetype).filter(Boolean))].sort();

  const trolleyStations = district.transit?.trolley?.stations ?? [];
  const transitPlatforms = collectTransitPlatforms(district.transit);

  const walks = district.walks ?? [];
  const boxes = district.boxes ?? [];
  const speakers = district.speakers ?? [];

  const entities = deepFreeze({
    spots,
    nonStationSpots,
    stationSpots,
    shrineSpots,
    shopSpots,
    events,
    swoopEvents,
    bellEvents,
    npcs,
    stationaryNpcs,
    movingNpcs,
    musicalNpcs,
    stationaryMusicalNpcs,
    movingMusicalNpcs,
    overlays,
    overlaysByKind,
    benches,
    runtimeBenches,
    koreanNamedBenches,
    alebrijes,
    alebrijeArchetypes,
    trolleyStations,
    transitPlatforms,
    walks,
    boxes,
    speakers,
  });

  const ids = deepFreeze({
    spots: spots.map((s) => s.id).sort(),
    stationSpots: stationSpots.map((s) => s.id).sort(),
    events: events.map((e) => e.id).sort(),
    npcs: npcs.map((n) => n.id).sort(),
    overlays: overlays.map((o) => o.id).sort(),
    benches: benches.map((b) => b.id).sort(),
    runtimeBenches: runtimeBenches.map((b) => b.id).sort(),
    alebrijes: alebrijes.map((a) => a.id).sort(),
    trolleyStations: trolleyStations.map((s) => s.id).sort(),
    transitPlatforms: transitPlatforms.map((p) => p.id).sort(),
  });

  const counts = deepFreeze({
    spots: spots.length,
    nonStationSpots: nonStationSpots.length,
    stationSpots: stationSpots.length,
    shrineSpots: shrineSpots.length,
    shopSpots: shopSpots.length,
    events: events.length,
    swoopEvents: swoopEvents.length,
    bellEvents: bellEvents.length,
    npcs: npcs.length,
    stationaryNpcs: stationaryNpcs.length,
    movingNpcs: movingNpcs.length,
    musicalNpcs: musicalNpcs.length,
    stationaryMusicalNpcs: stationaryMusicalNpcs.length,
    movingMusicalNpcs: movingMusicalNpcs.length,
    npcWaypoints,
    npcMovingSegments,
    overlays: overlays.length,
    overlaysByKind: overlayCountsByKind,
    solidOverlayProps: countSolidOverlayProps(overlays),
    benches: benches.length,
    runtimeBenches: runtimeBenches.length,
    koreanNamedBenches: koreanNamedBenches.length,
    alebrijes: alebrijes.length,
    alebrijeArchetypes: alebrijeArchetypes.length,
    trolleyStations: trolleyStations.length,
    transitPlatforms: transitPlatforms.length,
    walks: walks.length,
    boxes: boxes.length,
    speakers: speakers.length,
  });

  return Object.freeze({
    district,
    entities,
    ids,
    counts,
  });
}

const rawDistrict = JSON.parse(
  readFileSync(new URL('../../shared/district.json', import.meta.url), 'utf8'),
);

export const worldManifest = buildWorldManifest(rawDistrict);
export const { counts: worldCounts, entities: worldEntities, ids: worldIds } = worldManifest;

const EMPTY_LIST = Object.freeze([]);

export function countOverlaysByKind(kind) {
  return worldManifest.counts.overlaysByKind[kind] ?? 0;
}

export function getOverlaysByKind(kind) {
  return worldManifest.entities.overlaysByKind[kind] ?? EMPTY_LIST;
}
