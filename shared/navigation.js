import district from './district.json' with { type: 'json' };
import { createNavigation, RUN_SPEED, WALK_SPEED } from './navigation-core.js';

export const { spawns, walks } = district;
export const quads = district.quads ?? [];
export const entrances = district.entrances ?? [];
export const interiors = district.interiors ?? [];
export const doorwayCount = entrances.length;
export const benches = district.benches ?? [];
export const spots = district.spots ?? [];
export const events = district.events ?? [];
export const npcs = district.npcs ?? [];
export const speakers = district.speakers ?? [];
export const fountains = district.fountains ?? [];
export const transit = district.transit ?? { trolley: null, cablecars: [] };

export { RUN_SPEED, WALK_SPEED };

const navigation = createNavigation(district);

export const {
  allTransitPlatforms,
  canStand,
  floorAt,
  moveFloor,
  regionAt,
} = navigation;

export async function loadDistrict() {
  return district;
}
