import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import * as THREE from 'three';
import district from '../shared/district.json' with { type: 'json' };
import { canStand, floorAt, moveFloor, regionAt, wizardingModules } from '../shared/navigation.js';
import { createNavigation } from '../shared/navigation-core.js';
import {
  deriveWizardingColliders,
  validateWizardingModule,
  validateWizardingModules,
  WIZARDING_CLEARANCE,
  WIZARDING_MODULE_KINDS,
} from '../shared/wizarding-colliders.js';
import { buildElevationMapGeometry, classifyElevationTier } from '../src/district-map-elevation.js';
import { buildMapGeometry } from '../src/map-geometry.js';
import {
  buildWizardingVillageModules,
  buildWizardingVillageRuntime,
  createWizardingAtmosphere,
  deriveWizardingAtmosphereZones,
  WIZARDING_DRAW_CALL_CEILING,
  WIZARDING_MATERIAL_CEILING,
  WIZARDING_TRIANGLE_CEILING,
} from '../src/wizarding-village-modules.js';

test('shared/wizarding-colliders.js has zero Three.js dependencies and registers all 5 wizarding kinds', () => {
  const source = readFileSync(new URL('../shared/wizarding-colliders.js', import.meta.url), 'utf8');
  assert.equal(
    /from\s+['"]three['"]|require\(\s*['"]three['"]\s*\)/.test(source),
    false,
    'shared/wizarding-colliders.js must not import Three.js',
  );
  assert.deepEqual(
    [...WIZARDING_MODULE_KINDS],
    ['village-gateway', 'cobble-street', 'crooked-storefront', 'village-square', 'lantern-post'],
  );
});

test('validateWizardingModules rejects invalid kinds, duplicate IDs, and sub-clearance dimensions', () => {
  assert.equal(validateWizardingModules(null).valid, false);
  assert.ok(validateWizardingModule(null).length > 0);
  assert.ok(validateWizardingModule({ id: 'bad-kind', kind: 'unknown-hut' }).length > 0);
  assert.ok(
    validateWizardingModule({
      id: 'narrow-gate',
      kind: 'village-gateway',
      openingWidth: WIZARDING_CLEARANCE.MIN_GATEWAY_WIDTH - 0.5,
    }).length > 0,
  );
  assert.ok(
    validateWizardingModule({
      id: 'narrow-lane',
      kind: 'cobble-street',
      width: WIZARDING_CLEARANCE.MIN_STREET_WIDTH - 0.5,
    }).length > 0,
  );
  assert.ok(
    validateWizardingModule({
      id: 'bad-pts',
      kind: 'cobble-street',
      points: [[0, 0]],
    }).length > 0,
  );

  const dup = validateWizardingModules([
    { id: 'dup-1', kind: 'lantern-post', x: -220, north: 220, floor: 8.1 },
    { id: 'dup-1', kind: 'lantern-post', x: -225, north: 220, floor: 8.1 },
  ]);
  assert.equal(dup.valid, false);
  assert.ok(dup.errors.some((e) => e.includes('duplicate wizarding module id')));
});

test('live shared/district.json wizardingModules are valid and continuously walkable from Mirador del Café Oeste', () => {
  assert.ok(
    Array.isArray(district.wizardingModules) && district.wizardingModules.length >= 10,
    'expected shared/district.json to contain wizardingModules',
  );
  assert.equal(wizardingModules.length, district.wizardingModules.length);

  const validation = validateWizardingModules(district.wizardingModules);
  assert.equal(
    validation.valid,
    true,
    `live district wizardingModules must be valid: ${validation.errors.join('; ')}`,
  );

  const derived = deriveWizardingColliders(district.wizardingModules);
  assert.ok(derived.walks.length >= 2, 'expected gateway and village square walks');
  assert.ok(derived.quads.length >= 5, 'expected curved cobblestone high street quads');
  assert.ok(
    derived.boxes.length + derived.obbs.length >= 15,
    'expected storefront & curb colliders',
  );
  assert.ok(
    derived.circles.length >= 3,
    'expected central monument and lantern post circle colliders',
  );

  // Mirador del Café Oeste northern west edge remains standable
  for (let n = 217.5; n <= 231.5; n += 0.5) {
    assert.equal(
      canStand(-215.5, n, 8.1),
      true,
      `Mirador del Café Oeste west edge must remain standable at (-215.5, ${n}, 8.1)`,
    );
  }

  // Cuesta de las Flores exit remains unobstructed
  assert.equal(canStand(-216.0, 215.0, 8.1), true, 'Cuesta de las Flores exit must remain clear');
  const cuestaUpperFloor = floorAt(-218.7, 215.0, 7.84);
  assert.ok(cuestaUpperFloor !== undefined, 'Cuesta de las Flores upper ramp must have a floor');
  assert.equal(
    canStand(-218.7, 215.0, cuestaUpperFloor),
    true,
    'Cuesta de las Flores upper ramp must remain clear',
  );

  // Mirador del Café Oeste terrace overlay area remains unobstructed
  assert.equal(
    canStand(-206.0, 209.0, 8.1),
    true,
    'Mirador del Café Oeste terrace spot must remain standable',
  );

  // Walk continuously from Mirador del Café Oeste -> gateway -> curved high street -> village square
  const streetDef = district.wizardingModules.find((m) => m.kind === 'cobble-street');
  const squareDef = district.wizardingModules.find((m) => m.kind === 'village-square');
  assert.ok(streetDef && squareDef, 'expected cobble-street and village-square modules');

  const route = [
    [-210.0, 221.0],
    [-215.5, 221.0],
    [-216.9, 221.0],
    ...streetDef.points,
    [squareDef.x + 8.0, squareDef.north],
    [squareDef.x, squareDef.north + 6.0],
    [squareDef.x - 6.0, squareDef.north],
    [squareDef.x, squareDef.north - 6.0],
  ];

  let curX = route[0][0];
  let curN = route[0][1];
  let curFloor = floorAt(curX, curN, 8.1);
  assert.equal(curFloor, 8.1);

  let prevX = curX;
  let prevN = curN;
  for (let i = 1; i < route.length; i++) {
    const [tx, tn] = route[i];
    const dist = Math.hypot(tx - curX, tn - curN);
    const steps = Math.max(4, Math.ceil(dist / 0.4));
    for (let s = 1; s <= steps; s++) {
      const nx = curX + ((tx - curX) * s) / steps;
      const nn = curN + ((tn - curN) * s) / steps;
      const nextFloor = moveFloor(prevX, prevN, nx, nn, curFloor);
      assert.ok(
        nextFloor !== undefined && Math.abs(nextFloor - 8.1) < 0.05,
        `expected continuous walkability at (${nx.toFixed(2)}, ${nn.toFixed(2)}), got floor=${nextFloor}`,
      );
      curFloor = nextFloor;
      prevX = nx;
      prevN = nn;
    }
    curX = tx;
    curN = tn;
  }

  assert.equal(regionAt(squareDef.x - 6.0, squareDef.north, 8.1)?.[0], squareDef.region);

  // Storefront walls and central square monument must block pass-through
  const shop = district.wizardingModules.find((m) => m.kind === 'crooked-storefront');
  assert.equal(canStand(shop.x, shop.north, 8.1), false, 'storefront interior must block player');
  assert.equal(
    canStand(squareDef.x, squareDef.north, 8.1),
    false,
    'village square central monument must block player',
  );
});

test('buildMapGeometry and buildElevationMapGeometry expand westward bounds for wizardingModules at mid tier', () => {
  const defaultMap = buildMapGeometry();
  const defaultElev = buildElevationMapGeometry();
  const withoutWizarding = buildMapGeometry({ wizardingModules: [] });

  assert.deepEqual(defaultElev.bounds, defaultMap.bounds);
  assert.ok(
    defaultMap.bounds.west < withoutWizarding.bounds.west,
    `expected wizardingModules to expand west bound (${defaultMap.bounds.west} < ${withoutWizarding.bounds.west})`,
  );
  assert.equal(classifyElevationTier(8.1), 'mid');

  const derived = deriveWizardingColliders(district.wizardingModules);
  for (const [, x0, x1, n0, n1] of derived.walks) {
    const outline = `M${x0},${n0}H${x1}V${n1}H${x0}Z`;
    assert.ok(
      defaultMap.raisedPath.includes(outline),
      `expected wizarding walk ${outline} in buildMapGeometry() raisedPath`,
    );
    assert.ok(
      defaultElev.tiers.mid.includes(outline),
      `expected wizarding walk ${outline} in elevation mid tier`,
    );
  }
});

test('src/wizarding-village-modules.js stays within isolated render budgets, supports LOD culling, candles/sparkles, and clean disposal', () => {
  const scene = new THREE.Scene();
  const runtime = buildWizardingVillageRuntime(scene, district.wizardingModules, {
    pointScale: 1.5,
    particleDensity: 1,
  });

  const stats = runtime.getStats();
  assert.equal(stats.modules, district.wizardingModules.length);
  assert.ok(
    stats.triangles > 0 && stats.triangles <= WIZARDING_TRIANGLE_CEILING,
    `wizarding triangles (${stats.triangles}) must stay <= ${WIZARDING_TRIANGLE_CEILING}`,
  );
  assert.ok(
    stats.drawCalls > 0 && stats.drawCalls <= WIZARDING_DRAW_CALL_CEILING,
    `wizarding drawCalls (${stats.drawCalls}) must stay <= ${WIZARDING_DRAW_CALL_CEILING}`,
  );
  assert.ok(
    stats.sharedMaterials > 0 && stats.sharedMaterials <= WIZARDING_MATERIAL_CEILING,
    `wizarding sharedMaterials (${stats.sharedMaterials}) must stay <= ${WIZARDING_MATERIAL_CEILING}`,
  );

  // Atmosphere zones (floating candles + ambient sparkle particles)
  const zones = deriveWizardingAtmosphereZones(district.wizardingModules);
  assert.ok(zones.length >= 2, 'expected street and square atmosphere zones');
  const atmStats = runtime.getAtmosphereStats();
  assert.ok(atmStats.candles >= 40, `expected >= 40 floating candles, got ${atmStats.candles}`);
  assert.ok(atmStats.sparkles >= 120, `expected >= 120 ambient sparkles, got ${atmStats.sparkles}`);

  runtime.updateAtmosphere(2.5, false);
  runtime.setAtmosphereDensity(0.5);
  assert.ok(runtime.getAtmosphereStats().candles < atmStats.candles);
  runtime.setAtmosphereDensity(1);

  // Spatial LOD culling near vs far vs culled
  runtime.updateLod(new THREE.Vector3(-250, 9.7, -225), 'high');
  const nearStats = runtime.getStats();
  assert.ok(nearStats.nearChunks > 0, 'expected nearChunks when standing in wizarding village');

  runtime.updateLod(new THREE.Vector3(600, 9.7, 600), 'low');
  const culledStats = runtime.getStats();
  assert.equal(culledStats.nearChunks, 0, 'expected nearChunks = 0 when far away on low preset');
  assert.ok(culledStats.culledChunks > 0, 'expected culledChunks > 0 when far away');

  // Disposal resets stats and removes scene groups
  runtime.dispose();
  assert.equal(runtime.getStats().modules, 0);
  assert.equal(scene.children.length, 0);
});

test('src/world.js lazily mounts wizarding-village-modules via createSingleFlightLoader with disposal', () => {
  const worldSrc = readFileSync(new URL('../src/world.js', import.meta.url), 'utf8');
  assert.ok(
    worldSrc.includes('ensureWizardingVillage = createSingleFlightLoader'),
    'src/world.js must mount wizarding-village-modules via createSingleFlightLoader',
  );
  assert.ok(
    worldSrc.includes("import('./wizarding-village-modules.js')"),
    'src/world.js must dynamically import ./wizarding-village-modules.js',
  );
  assert.ok(
    worldSrc.includes('wizardingVillage?.dispose()'),
    'src/world.js must dispose wizardingVillage on teardown',
  );
});

test('isolated buildWizardingVillageModules and createWizardingAtmosphere work with empty or partial inputs', () => {
  const scene = new THREE.Scene();
  const built = buildWizardingVillageModules(scene, []);
  assert.equal(built.getStats().modules, 0);
  built.dispose();

  const atm = createWizardingAtmosphere([]);
  assert.equal(atm.getStats().zones, 0);
  atm.dispose();

  const nav = createNavigation({ walks: [], wizardingModules: [] });
  assert.equal(nav.canStand(-250, 225, 8.1), false);
});
