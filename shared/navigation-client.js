import districtArrivalUrl from 'virtual:district-arrival-url';
import districtNavUrl from 'virtual:district-nav-url';
import { createNavigation, RUN_SPEED, WALK_SPEED } from './navigation-core.js';

export { RUN_SPEED, WALK_SPEED };

const EMPTY_TRANSIT = { trolley: null, cablecars: [] };

export let walks = [];
export let quads = [];
export let benches = [];
export let spots = [];
export let events = [];
export let npcs = [];
export let speakers = [];
export let fountains = [];
export let transit = EMPTY_TRANSIT;
export let doorwayCount = 0;
export let benchCount = 0;
export let eventCount = 0;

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

function createJsonLoader(url, hydrate) {
  let promise = null;
  return () =>
    (promise ??= fetch(url)
      .then((res) => {
        if (!res.ok) throw new Error(`Failed to fetch district data (${res.status})`);
        return res.json();
      })
      .then(hydrate)
      .catch((error) => {
        promise = null;
        throw error;
      }));
}

const syncDistrict = () => navigation.setDistrict({ ...navData, transit });

export const loadDistrictArrival = createJsonLoader(districtArrivalUrl, (arrival) => {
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
});

export const loadDistrictNav = createJsonLoader(districtNavUrl, (nav) => {
  expandDistrictRegions(nav);
  navData = nav;
  ({ walks = [], quads = [], benches = [], events = [], speakers = [] } = nav);
  benchCount ||= benches.length;
  eventCount ||= events.length;
  syncDistrict();
  return nav;
});

export function loadDistrict() {
  return Promise.all([loadDistrictArrival(), loadDistrictNav()]).then(([arrival, nav]) => ({
    ...arrival,
    ...nav,
  }));
}
