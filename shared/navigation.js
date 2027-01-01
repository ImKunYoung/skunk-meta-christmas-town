import district from './district.json' with { type: 'json' };
import { createNavigation, RUN_SPEED, WALK_SPEED } from './navigation-core.js';

export const { spawns, walks } = district;
export const quads = district.quads ?? [];
const entrances = district.entrances ?? [];
export const doorwayCount = entrances.length;
export const benches = district.benches ?? [];
export const benchCount = benches.length;
export const spots = district.spots ?? [];
export const events = district.events ?? [];
export const eventCount = events.length;
export const npcs = district.npcs ?? [];
export const npcCount = npcs.length;
export const speakers = district.speakers ?? [];
export const fountains = district.fountains ?? [];
export const alebrijes = district.alebrijes ?? [];
export const meetingScreens = district.meetingScreens ?? [];
export const overlays = district.overlays ?? [];
export const gothicModules = district.gothicModules ?? [];
export const wizardingModules = district.wizardingModules ?? [];
export const transit = district.transit ?? { trolley: null, cablecars: [] };

export { RUN_SPEED, WALK_SPEED };

const navigation = createNavigation(district);

export const {
  allTransitPlatforms,
  canStand,
  clipCameraSegment,
  findStandableOffset,
  floorAt,
  getFloorBounds,
  isIndexed,
  moveFloor,
  regionAt,
  resolveSlidingStep,
  surfaceNormalAt,
} = navigation;

export async function loadDistrictArrival() {
  return district;
}

export async function loadDistrictNav() {
  return district;
}

export async function loadDistrictNpcs() {
  return district;
}

export async function loadDistrict() {
  return district;
}
