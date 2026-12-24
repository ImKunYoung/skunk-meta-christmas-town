import districtUrl from 'virtual:district-client-url';
import { createNavigation, RUN_SPEED, WALK_SPEED } from './navigation-core.js';

export { RUN_SPEED, WALK_SPEED };

export let walks = [];
export let quads = [];
export let benches = [];
export let spots = [];
export let events = [];
export let npcs = [];
export let speakers = [];
export let fountains = [];
export let transit = { trolley: null, cablecars: [] };
export let doorwayCount = 0;

const navigation = createNavigation();

export const {
  allTransitPlatforms,
  canStand,
  clipCameraSegment,
  findStandableOffset,
  floorAt,
  isIndexed,
  moveFloor,
  regionAt,
  resolveSlidingStep,
} = navigation;

let loadPromise = null;

export function expandDistrictRegions(district) {
  const regions = district?.regions;
  if (!Array.isArray(regions)) return district;
  if (Array.isArray(district.walks)) {
    for (let i = 0; i < district.walks.length; i++) {
      const walk = district.walks[i];
      if (typeof walk[0] === 'number') {
        walk[0] = regions[walk[0]];
      }
    }
  }
  if (Array.isArray(district.quads)) {
    for (let q = 0; q < district.quads.length; q++) {
      const quad = district.quads[q];
      if (typeof quad[0] === 'number') {
        quad[0] = regions[quad[0]];
      }
    }
  }
  return district;
}

export function loadDistrict() {
  if (!loadPromise) {
    loadPromise = fetch(districtUrl)
      .then((response) => {
        if (!response.ok) {
          throw new Error(`Failed to fetch district data (${response.status})`);
        }
        return response.json();
      })
      .then((district) => {
        expandDistrictRegions(district);
        walks = district.walks ?? [];
        quads = district.quads ?? [];
        benches = district.benches ?? [];
        spots = district.spots ?? [];
        events = district.events ?? [];
        npcs = district.npcs ?? [];
        speakers = district.speakers ?? [];
        fountains = district.fountains ?? [];
        transit = district.transit ?? { trolley: null, cablecars: [] };
        doorwayCount = district.doorwayCount ?? 0;
        navigation.setDistrict(district);
        return district;
      })
      .catch((error) => {
        loadPromise = null;
        throw error;
      });
  }
  return loadPromise;
}
