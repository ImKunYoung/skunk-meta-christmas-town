import districtUrl from 'virtual:district-client-url';
import { createNavigation, PLAYER_RADIUS, RUN_SPEED, WALK_SPEED } from './navigation-core.js';

export { PLAYER_RADIUS, RUN_SPEED, WALK_SPEED };

export let walks = [];
export let quads = [];
export let obbs = [];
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
  floorAt,
  moveFloor,
  regionAt,
} = navigation;

let loadPromise = null;

export function loadDistrict() {
  if (!loadPromise) {
    loadPromise = fetch(districtUrl)
      .then(response => {
        if (!response.ok) {
          throw new Error(`Failed to fetch district data (${response.status})`);
        }
        return response.json();
      })
      .then(district => {
        walks = district.walks ?? [];
        quads = district.quads ?? [];
        obbs = district.obbs ?? [];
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
      .catch(error => {
        loadPromise = null;
        throw error;
      });
  }
  return loadPromise;
}
