import districtArrivalBinUrl from 'virtual:district-arrival-bin-url';
import districtArrivalUrl from 'virtual:district-arrival-url';
import districtNavBinUrl from 'virtual:district-nav-bin-url';
import districtNavUrl from 'virtual:district-nav-url';
import districtNpcsBinUrl from 'virtual:district-npcs-bin-url';
import districtNpcsUrl from 'virtual:district-npcs-url';
import {
  collectTransitPlatforms,
  EMPTY_TRANSIT,
  expandDistrictArrival,
  expandDistrictNpcs,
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
export let meetingScreens = [];
export let overlays = [];
export let gothicModules = [];
export let wizardingModules = [];
export let transit = EMPTY_TRANSIT;
export let doorwayCount = 0;
export let benchCount = 0;
export let eventCount = 0;
export let npcCount = 0;

let navigationEngine = null;

const UNINDEXED_FLOOR_BOUNDS = Object.freeze({
  minH: 0,
  maxH: -1,
  minFloor: Infinity,
  maxFloor: -Infinity,
});

const UNINDEXED_SURFACE_NORMAL = Object.freeze({ x: 0, y: 1, z: 0 });

const navigation = {
  allTransitPlatforms: () => collectTransitPlatforms(transit),
};
for (const [method, fallback] of [
  ['canStand', false],
  ['clipCameraSegment', 1],
  ['findStandableOffset', null],
  ['floorAt'],
  ['getFloorBounds', UNINDEXED_FLOOR_BOUNDS],
  ['isIndexed', false],
  ['moveFloor'],
  ['regionAt'],
  ['surfaceNormalAt', UNINDEXED_SURFACE_NORMAL],
]) {
  navigation[method] = (...args) =>
    navigationEngine ? navigationEngine[method](...args) : fallback;
}
navigation.resolveSlidingStep = (x, north, floor, angle, distance, moveFloorFn) =>
  navigationEngine
    ? navigationEngine.resolveSlidingStep(
        x,
        north,
        floor,
        angle,
        distance,
        moveFloorFn === undefined || moveFloorFn === navigation.moveFloor ? undefined : moveFloorFn,
      )
    : null;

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

let navData = null;

function fetchAsset(url, type = 'json') {
  return fetch(url).then((res) => {
    if (!res.ok) throw new Error(`Failed to fetch district data (${res.status})`);
    return res[type]();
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
  Promise.all([
    fetchAsset(districtArrivalUrl),
    fetchAsset(districtArrivalBinUrl, 'arrayBuffer'),
  ]).then(([arrival, arrivalBin]) => {
    ({
      spots = [],
      fountains = [],
      meetingScreens = [],
      transit = EMPTY_TRANSIT,
      doorwayCount = 0,
      benchCount = 0,
      eventCount = 0,
      npcCount = 0,
    } = expandDistrictArrival(arrival, arrivalBin));
    syncDistrict();
    return arrival;
  }),
);

export const loadDistrictNpcs = createCachedLoader(() =>
  Promise.all([fetchAsset(districtNpcsUrl), fetchAsset(districtNpcsBinUrl, 'arrayBuffer')]).then(
    ([npcsData, npcsBin]) => {
      ({ npcs = [] } = expandDistrictNpcs(npcsData, npcsBin));
      npcCount ||= npcs.length;
      return npcsData;
    },
  ),
);

export const loadDistrictNav = createCachedLoader(() =>
  Promise.all([
    fetchAsset(districtNavUrl),
    fetchAsset(districtNavBinUrl, 'arrayBuffer'),
    import('./navigation-core.js'),
  ]).then(([nav, navBin, { createNavigation, expandDistrictNav }]) => {
    expandDistrictNav(nav, navBin);
    navData = nav;
    ({
      walks = [],
      quads = [],
      benches = [],
      events = [],
      speakers = [],
      alebrijes = [],
      overlays = [],
      gothicModules = [],
      wizardingModules = [],
    } = nav);
    benchCount ||= benches.length;
    eventCount ||= events.length;
    if (navigationEngine) syncDistrict();
    else navigationEngine = createNavigation({ ...navData, transit });
    return nav;
  }),
);

export function loadDistrict() {
  return Promise.all([loadDistrictArrival(), loadDistrictNav(), loadDistrictNpcs()]).then(
    ([arrival, nav, npcsData]) => ({
      ...arrival,
      ...nav,
      ...npcsData,
    }),
  );
}
