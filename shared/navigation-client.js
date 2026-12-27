import districtArrivalUrl from 'virtual:district-arrival-url';
import districtNavUrl from 'virtual:district-nav-url';
import {
  collectTransitPlatforms,
  EMPTY_TRANSIT,
  RUN_SPEED,
  WALK_SPEED,
} from './navigation-shared.js';

export { RUN_SPEED, WALK_SPEED };

export let walks = [];
export let quads = [];
export let benches = [];
export let spots = [];
export let events = [];
export let npcs = [];
export let speakers = [];
export let fountains = [];
export let alebrijes = [];
export let transit = EMPTY_TRANSIT;
export let doorwayCount = 0;
export let benchCount = 0;
export let eventCount = 0;

let navigationEngine = null;

const navigation = {
  allTransitPlatforms: () => collectTransitPlatforms(transit),
  canStand: (...args) => (navigationEngine ? navigationEngine.canStand(...args) : false),
  clipCameraSegment: (...args) =>
    navigationEngine ? navigationEngine.clipCameraSegment(...args) : 1,
  findStandableOffset: (...args) =>
    navigationEngine ? navigationEngine.findStandableOffset(...args) : null,
  floorAt: (...args) => (navigationEngine ? navigationEngine.floorAt(...args) : undefined),
  isIndexed: () => (navigationEngine ? navigationEngine.isIndexed() : false),
  moveFloor: (...args) => (navigationEngine ? navigationEngine.moveFloor(...args) : undefined),
  regionAt: (...args) => (navigationEngine ? navigationEngine.regionAt(...args) : undefined),
  resolveSlidingStep: (...args) =>
    navigationEngine ? navigationEngine.resolveSlidingStep(...args) : null,
};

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

let navData = null;

function expandDistrictRegions(district) {
  const regions = district?.regions;
  if (Array.isArray(regions)) {
    for (const list of [district.walks, district.quads]) {
      if (Array.isArray(list)) {
        for (const item of list) {
          if (typeof item[0] === 'number') item[0] = regions[item[0]];
        }
      }
    }
  }
  return district;
}

function fetchJson(url) {
  return fetch(url).then((res) => {
    if (!res.ok) throw new Error(`Failed to fetch district data (${res.status})`);
    return res.json();
  });
}

function createCachedLoader(load) {
  let promise = null;
  return () =>
    (promise ??= load().catch((error) => {
      promise = null;
      throw error;
    }));
}

const syncDistrict = () => {
  if (navigationEngine) {
    navigationEngine.setDistrict({ ...navData, transit });
  }
};

export const loadDistrictArrival = createCachedLoader(() =>
  fetchJson(districtArrivalUrl).then((arrival) => {
    ({
      spots = [],
      npcs = [],
      fountains = [],
      transit = EMPTY_TRANSIT,
      doorwayCount = 0,
      benchCount = 0,
      eventCount = 0,
    } = arrival);
    syncDistrict();
    return arrival;
  }),
);

export const loadDistrictNav = createCachedLoader(() =>
  Promise.all([fetchJson(districtNavUrl), import('./navigation-core.js')]).then(
    ([nav, { createNavigation }]) => {
      expandDistrictRegions(nav);
      navData = nav;
      ({ walks = [], quads = [], benches = [], events = [], speakers = [], alebrijes = [] } = nav);
      benchCount ||= benches.length;
      eventCount ||= events.length;
      if (navigationEngine) {
        navigationEngine.setDistrict({ ...navData, transit });
      } else {
        navigationEngine = createNavigation({ ...navData, transit });
      }
      return nav;
    },
  ),
);

export function loadDistrict() {
  return Promise.all([loadDistrictArrival(), loadDistrictNav()]).then(([arrival, nav]) => ({
    ...arrival,
    ...nav,
  }));
}
