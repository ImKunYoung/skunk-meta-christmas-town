import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import * as THREE from 'three';
import district from '../shared/district.json' with { type: 'json' };
import { canStand, floorAt, moveFloor, regionAt, wizardingModules } from '../shared/navigation.js';
import { createNavigation } from '../shared/navigation-core.js';
import {
  deriveWizardingColliders,
  WIZARDING_CLEARANCE,
  WIZARDING_MODULE_KINDS,
} from '../shared/wizarding-colliders.js';
import { getDirectDitheringEnabled, setDirectDitheringEnabled } from '../src/direct-dithering.js';
import { buildElevationMapGeometry, classifyElevationTier } from '../src/district-map-elevation.js';
import { buildFresnelRimCacheKey, FRESNEL_RIM_PRESETS } from '../src/fresnel-rim.js';
import { GRAPHICS_PRESETS } from '../src/graphics.js';
import { buildMapGeometry } from '../src/map-geometry.js';
import {
  buildWizardingVillageModules,
  buildWizardingVillageRuntime,
  createWizardingAtmosphere,
  deriveWizardingAtmosphereZones,
  WIZARDING_DRAW_CALL_CEILING,
  WIZARDING_LOD_HYSTERESIS,
  WIZARDING_MATERIAL_CEILING,
  WIZARDING_TRIANGLE_CEILING,
} from '../src/wizarding-village-modules.js';
import {
  validateWizardingModule,
  validateWizardingModules,
} from './helpers/collider-validators.js';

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
  assert.deepEqual(Object.keys(stats).sort(), [
    'chunks',
    'culledChunks',
    'drawCalls',
    'farChunks',
    'modules',
    'nearChunks',
    'sharedGeometries',
    'sharedMaterials',
    'totalInstances',
    'triangles',
    'visibleTriangles',
  ]);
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

  // Verify shared spatial runtime preserves chunk naming, shadow flags, emissive fog tag, and architectural Fresnel rim
  const archRimKey = buildFresnelRimCacheKey(FRESNEL_RIM_PRESETS.architecture);
  const uniqueMaterials = new Set();
  let emissiveMatFound = false;
  const chunkChildren = runtime.group.children.filter(
    (child) => child.name !== 'WizardingVillageAtmosphere',
  );
  assert.ok(chunkChildren.length > 0, 'expected BatchedMesh children in WizardingVillageModules');
  for (const child of chunkChildren) {
    assert.ok(child.isBatchedMesh, 'expected BatchedMesh children in WizardingVillageModules');
    assert.match(
      child.name,
      /^wizarding-chunk:.*:(near|far)$/,
      `chunk name "${child.name}" must match wizarding-chunk:<spatialKey>:<tier>`,
    );
    assert.equal(child.castShadow, false, 'wizarding chunk must have castShadow === false');
    assert.equal(child.receiveShadow, false, 'wizarding chunk must have receiveShadow === false');
    const cacheKey = child.material.customProgramCacheKey?.() ?? '';
    assert.equal(
      child.material.userData?.fresnelRimApplied,
      true,
      'wizarding village material must apply architectural Fresnel rim',
    );
    assert.ok(
      cacheKey.includes(archRimKey),
      `wizarding village material cache key "${cacheKey}" must include "${archRimKey}"`,
    );
    uniqueMaterials.add(child.material);
    if (child.material.userData?.wizardingBatchedEmissiveApplied) {
      emissiveMatFound = true;
      assert.equal(
        child.material.userData.altitudeFogEmissive,
        true,
        'bay-window-glow must preserve userData.altitudeFogEmissive === true',
      );
      assert.ok(
        cacheKey.includes('wizarding-batched-emissive-vcolor'),
        'bay-window-glow must preserve wizarding-batched-emissive-vcolor cache key',
      );
    }
  }
  assert.equal(emissiveMatFound, true, 'expected bay-window-glow emissive material in chunks');
  for (const mat of uniqueMaterials) {
    const shader = {
      uniforms: {},
      vertexShader: THREE.ShaderLib.standard.vertexShader,
      fragmentShader: THREE.ShaderLib.standard.fragmentShader,
    };
    mat.onBeforeCompile(shader, null);
    const rimMatches = shader.fragmentShader.match(/outgoingLight \+= cocoRimRadiance;/g) ?? [];
    assert.equal(
      rimMatches.length,
      1,
      'each wizarding village material must inject Fresnel rim exactly once',
    );
    const rimIdx = shader.fragmentShader.indexOf('outgoingLight += cocoRimRadiance;');
    const opaqueIdx = shader.fragmentShader.indexOf('#include <opaque_fragment>');
    const fogIdx = shader.fragmentShader.indexOf('atmosFogColor');
    assert.ok(
      rimIdx !== -1 && opaqueIdx !== -1 && rimIdx < opaqueIdx,
      'Fresnel rim must be injected before #include <opaque_fragment>',
    );
    assert.ok(
      fogIdx !== -1 && rimIdx < fogIdx,
      'Fresnel rim must be injected before atmospheric fog attenuation',
    );
  }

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

function clipPolygonAgainstEdge(poly, ax, ay, bx, by) {
  const out = [];
  const ex = bx - ax;
  const ey = by - ay;
  for (let i = 0; i < poly.length; i++) {
    const p1 = poly[i];
    const p2 = poly[(i + 1) % poly.length];
    const c1 = ex * (p1[1] - ay) - ey * (p1[0] - ax);
    const c2 = ex * (p2[1] - ay) - ey * (p2[0] - ax);
    if (c1 >= -1e-9) out.push(p1);
    if (c1 >= 0 !== c2 >= 0) {
      const t = c1 / (c1 - c2);
      out.push([p1[0] + t * (p2[0] - p1[0]), p1[1] + t * (p2[1] - p1[1])]);
    }
  }
  return out;
}

function coplanarOverlapArea(t1, t2) {
  const [nx, ny, nz] = t1.n;
  let ux;
  let uy;
  let uz;
  if (Math.abs(nx) < 0.9) {
    ux = 0;
    uy = nz;
    uz = -ny;
  } else {
    ux = -nz;
    uy = 0;
    uz = nx;
  }
  const ul = Math.hypot(ux, uy, uz);
  ux /= ul;
  uy /= ul;
  uz /= ul;
  const vx = ny * uz - nz * uy;
  const vy = nz * ux - nx * uz;
  const vz = nx * uy - ny * ux;
  const proj = (p) => [p[0] * ux + p[1] * uy + p[2] * uz, p[0] * vx + p[1] * vy + p[2] * vz];

  let p1 = [proj(t1.a), proj(t1.b), proj(t1.c)];
  const cross =
    (p1[1][0] - p1[0][0]) * (p1[2][1] - p1[0][1]) - (p1[1][1] - p1[0][1]) * (p1[2][0] - p1[0][0]);
  if (cross < 0) p1 = [p1[0], p1[2], p1[1]];

  let poly = [proj(t2.a), proj(t2.b), proj(t2.c)];
  for (let i = 0; i < 3; i++) {
    poly = clipPolygonAgainstEdge(poly, p1[i][0], p1[i][1], p1[(i + 1) % 3][0], p1[(i + 1) % 3][1]);
    if (poly.length < 3) return 0;
  }
  let doubleArea = 0;
  for (let i = 0; i < poly.length; i++) {
    const q1 = poly[i];
    const q2 = poly[(i + 1) % poly.length];
    doubleArea += q1[0] * q2[1] - q2[0] * q1[1];
  }
  return Math.abs(doubleArea) * 0.5;
}

test('buildWizardingVillageModules produces zero coplanar near-LOD triangle pairs (area >= 0.05 m², Δd <= 4 mm)', () => {
  const MIN_OVERLAP_AREA = 0.05;
  const MAX_PLANE_DELTA = 0.004;
  const MIN_NORMAL_DOT = 0.999;

  const scene = new THREE.Scene();
  const built = buildWizardingVillageModules(scene, district.wizardingModules);
  const triangles = [];
  const matrix = new THREE.Matrix4();
  const vA = new THREE.Vector3();
  const vB = new THREE.Vector3();
  const vC = new THREE.Vector3();
  const e1 = new THREE.Vector3();
  const e2 = new THREE.Vector3();
  const normal = new THREE.Vector3();

  let meshIdx = 0;
  for (const child of built.group.children) {
    if (!child.isBatchedMesh || !child.name.endsWith(':near')) continue;
    meshIdx += 1;
    const pos = child.geometry.getAttribute('position');
    const idx = child.geometry.getIndex();
    for (let instId = 0; instId < child.instanceCount; instId++) {
      const geoId = child.getGeometryIdAt(instId);
      const range = child.getGeometryRangeAt(geoId);
      child.getMatrixAt(instId, matrix);
      const instKey = meshIdx * 100_000 + instId;
      for (let k = range.start; k < range.start + range.count; k += 3) {
        const i0 = idx ? idx.getX(k) : k;
        const i1 = idx ? idx.getX(k + 1) : k + 1;
        const i2 = idx ? idx.getX(k + 2) : k + 2;
        vA.fromBufferAttribute(pos, i0).applyMatrix4(matrix);
        vB.fromBufferAttribute(pos, i1).applyMatrix4(matrix);
        vC.fromBufferAttribute(pos, i2).applyMatrix4(matrix);
        e1.subVectors(vB, vA);
        e2.subVectors(vC, vA);
        normal.crossVectors(e1, e2);
        if (normal.length() * 0.5 < MIN_OVERLAP_AREA) continue;
        normal.normalize();
        triangles.push({
          instKey,
          a: [vA.x, vA.y, vA.z],
          b: [vB.x, vB.y, vB.z],
          c: [vC.x, vC.y, vC.z],
          n: [normal.x, normal.y, normal.z],
          d: normal.dot(vA),
          minX: Math.min(vA.x, vB.x, vC.x),
          maxX: Math.max(vA.x, vB.x, vC.x),
          minY: Math.min(vA.y, vB.y, vC.y),
          maxY: Math.max(vA.y, vB.y, vC.y),
          minZ: Math.min(vA.z, vB.z, vC.z),
          maxZ: Math.max(vA.z, vB.z, vC.z),
        });
      }
    }
  }

  assert.ok(triangles.length > 0, 'expected near-LOD triangles from wizarding village modules');

  const coplanarPairs = [];
  for (let i = 0; i < triangles.length; i++) {
    const t1 = triangles[i];
    for (let j = i + 1; j < triangles.length; j++) {
      const t2 = triangles[j];
      if (t1.instKey === t2.instKey) continue;
      if (t1.maxX + MAX_PLANE_DELTA < t2.minX || t2.maxX + MAX_PLANE_DELTA < t1.minX) continue;
      if (t1.maxY + MAX_PLANE_DELTA < t2.minY || t2.maxY + MAX_PLANE_DELTA < t1.minY) continue;
      if (t1.maxZ + MAX_PLANE_DELTA < t2.minZ || t2.maxZ + MAX_PLANE_DELTA < t1.minZ) continue;
      const dot = t1.n[0] * t2.n[0] + t1.n[1] * t2.n[1] + t1.n[2] * t2.n[2];
      if (dot < MIN_NORMAL_DOT) continue;
      const deltaD = Math.abs(t1.d - t2.d);
      if (deltaD > MAX_PLANE_DELTA) continue;
      const area = coplanarOverlapArea(t1, t2);
      if (area >= MIN_OVERLAP_AREA) {
        coplanarPairs.push({ deltaD, area, y: [t1.minY, t1.maxY] });
      }
    }
  }

  built.dispose();
  assert.equal(
    coplanarPairs.length,
    0,
    `expected zero coplanar near-LOD triangle pairs (area >= ${MIN_OVERLAP_AREA} m², Δd <= ${MAX_PLANE_DELTA} m), found ${coplanarPairs.length}: ${JSON.stringify(coplanarPairs.slice(0, 5))}`,
  );
});

function obbCorners2D(cx, cn, yaw, halfX, halfN) {
  const cosY = Math.cos(yaw);
  const sinY = Math.sin(yaw);
  return [
    [-halfX, -halfN],
    [halfX, -halfN],
    [halfX, halfN],
    [-halfX, halfN],
  ].map(([lx, ln]) => [cx + lx * cosY - ln * sinY, cn + lx * sinY + ln * cosY]);
}

function satSeparation2D(polyA, polyB) {
  let maxSep = -Infinity;
  for (const poly of [polyA, polyB]) {
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i];
      const b = poly[(i + 1) % poly.length];
      const ex = b[0] - a[0];
      const en = b[1] - a[1];
      const len = Math.hypot(ex, en);
      if (len < 1e-9) continue;
      const nx = -en / len;
      const nn = ex / len;
      let minA = Infinity;
      let maxA = -Infinity;
      for (const p of polyA) {
        const d = p[0] * nx + p[1] * nn;
        if (d < minA) minA = d;
        if (d > maxA) maxA = d;
      }
      let minB = Infinity;
      let maxB = -Infinity;
      for (const p of polyB) {
        const d = p[0] * nx + p[1] * nn;
        if (d < minB) minB = d;
        if (d > maxB) maxB = d;
      }
      const sep = Math.max(minA - maxB, minB - maxA);
      if (sep > maxSep) maxSep = sep;
    }
  }
  return maxSep;
}

function pointToSegmentDist2D(px, pn, ax, an, bx, bn) {
  const dx = bx - ax;
  const dn = bn - an;
  const len2 = dx * dx + dn * dn;
  const t = len2 > 1e-9 ? Math.max(0, Math.min(1, ((px - ax) * dx + (pn - an) * dn) / len2)) : 0;
  return Math.hypot(px - (ax + t * dx), pn - (an + t * dn));
}

test('wizarding storefronts clear street curbs and square parapets with open square facades and cliff safety', () => {
  const streetDef = district.wizardingModules.find((m) => m.id === 'wizarding-high-street');
  const squareDef = district.wizardingModules.find((m) => m.id === 'wizarding-village-square');
  const storefronts = district.wizardingModules.filter((m) => m.kind === 'crooked-storefront');
  assert.ok(streetDef && squareDef, 'expected wizarding-high-street and wizarding-village-square');
  assert.equal(storefronts.length, 11, 'expected 11 crooked-storefront modules');

  // Collect all street curb stone & timber coping OBBs matching buildCobbleStreet
  const masonryObstacles = [];
  const halfStreetW = streetDef.width * 0.5;
  const curbT = streetDef.curbThickness ?? WIZARDING_CLEARANCE.CURB_THICKNESS;
  const curbOuterDist = halfStreetW + curbT;
  const pts = streetDef.points;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i];
    const p1 = pts[i + 1];
    const dx = p1[0] - p0[0];
    const dn = p1[1] - p0[1];
    const segLen = Math.hypot(dx, dn);
    const segYaw = Math.atan2(-dx / segLen, dn / segLen);
    const midX = (p0[0] + p1[0]) * 0.5;
    const midN = (p0[1] + p1[1]) * 0.5;
    const cosY = Math.cos(segYaw);
    const sinY = Math.sin(segYaw);
    const curbOffset = halfStreetW + curbT * 0.5;
    for (const side of [-1, 1]) {
      const bx = midX + side * curbOffset * cosY;
      const bn = midN + side * curbOffset * sinY;
      masonryObstacles.push({
        label: `curb-${i}-${side}`,
        stone: obbCorners2D(bx, bn, segYaw, curbT * 0.5, (segLen + 0.28) * 0.5),
        coping: obbCorners2D(bx, bn, segYaw, (curbT + 0.1) * 0.5, (segLen + 0.3) * 0.5),
      });
    }
  }

  // Collect all village-square split parapet stone & coping OBBs matching buildVillageSquare
  const sqHalfW = squareDef.width * 0.5;
  const sqHalfD = squareDef.depth * 0.5;
  const wallT = squareDef.parapetThickness ?? WIZARDING_CLEARANCE.PARAPET_THICKNESS;
  const parapetSpecs = [
    ['north', 'x', sqHalfD + wallT * 0.5, sqHalfW + wallT, squareDef.northOpening ?? 0],
    ['south', 'x', -(sqHalfD + wallT * 0.5), sqHalfW + wallT, squareDef.southOpening ?? 0],
    ['east', 'n', sqHalfW + wallT * 0.5, sqHalfD, squareDef.eastOpening ?? 0],
    ['west', 'n', -(sqHalfW + wallT * 0.5), sqHalfD, squareDef.westOpening ?? 0],
  ];
  const squareParapets = [];
  for (const [sideName, axis, fixedCoord, spanHalf, opening] of parapetSpecs) {
    const halfOpen = opening > 0 ? Math.min(spanHalf - 0.5, opening * 0.5) : 0;
    const segments =
      halfOpen > 0
        ? [
            [-spanHalf, -halfOpen],
            [halfOpen, spanHalf],
          ]
        : [[-spanHalf, spanHalf]];
    for (const [a, b] of segments) {
      const segLen = b - a;
      if (segLen <= 0.1) continue;
      const mid = (a + b) * 0.5;
      const wx = squareDef.x + (axis === 'x' ? mid : fixedCoord);
      const wn = squareDef.north + (axis === 'x' ? fixedCoord : mid);
      const sx = axis === 'x' ? segLen : wallT;
      const sn = axis === 'x' ? wallT : segLen;
      const entry = {
        label: `parapet-${sideName}[${a.toFixed(1)},${b.toFixed(1)}]`,
        stone: obbCorners2D(wx, wn, 0, sx * 0.5, sn * 0.5),
        coping: obbCorners2D(wx, wn, 0, (sx + 0.08) * 0.5, (sn + 0.08) * 0.5),
      };
      masonryObstacles.push(entry);
      squareParapets.push(entry);
    }
  }

  // 1. Every storefront bay window and timber sill must clear all curbs and parapets
  for (const shop of storefronts) {
    const cosY = Math.cos(shop.yaw);
    const sinY = Math.sin(shop.yaw);
    const frontLn = shop.depth * 0.5;
    const bayW = Math.min(shop.width * 0.48, 2.8);
    const bayD = 0.6;
    const bayLx = -shop.width * 0.16;
    const bayLn = frontLn + bayD * 0.45;
    const bwx = shop.x + bayLx * cosY - bayLn * sinY;
    const bwn = shop.north + bayLx * sinY + bayLn * cosY;
    const sillPoly = obbCorners2D(bwx, bwn, shop.yaw, (bayW + 0.18) * 0.5, (bayD + 0.14) * 0.5);

    for (const obs of masonryObstacles) {
      const stoneSep = satSeparation2D(sillPoly, obs.stone);
      const copingSep = satSeparation2D(sillPoly, obs.coping);
      assert.ok(
        stoneSep > 0,
        `expected ${shop.id} timber sill to clear ${obs.label} stone (sep=${stoneSep.toFixed(4)}m)`,
      );
      assert.ok(
        copingSep > 0,
        `expected ${shop.id} timber sill to clear ${obs.label} coping (sep=${copingSep.toFixed(4)}m)`,
      );
    }

    // High-street front brick faces must sit >= 0.70 m behind the outer curb face
    if (!shop.id.includes('square')) {
      let minBrickDist = Infinity;
      for (const lx of [-shop.width * 0.5, 0, shop.width * 0.5]) {
        const fx = shop.x + lx * cosY - frontLn * sinY;
        const fn = shop.north + lx * sinY + frontLn * cosY;
        for (let i = 0; i < pts.length - 1; i++) {
          const d = pointToSegmentDist2D(
            fx,
            fn,
            pts[i][0],
            pts[i][1],
            pts[i + 1][0],
            pts[i + 1][1],
          );
          if (d < minBrickDist) minBrickDist = d;
        }
      }
      assert.ok(
        minBrickDist - curbOuterDist >= 0.7,
        `expected ${shop.id} front brick face >= 0.70m behind outer curb (${(minBrickDist - curbOuterDist).toFixed(4)}m)`,
      );
    }
  }

  // 2. Square parapet openings match the 3 square shop widths and leave clear sightlines to doors
  const squareShops = [
    {
      id: 'wizarding-square-shop-west',
      openingKey: 'westOpening',
      insidePos: [squareDef.x - sqHalfW + 0.6, squareDef.north],
      outsidePos: [squareDef.x - sqHalfW - 0.3, squareDef.north],
    },
    {
      id: 'wizarding-square-shop-north',
      openingKey: 'northOpening',
      insidePos: [squareDef.x, squareDef.north + sqHalfD - 0.6],
      outsidePos: [squareDef.x, squareDef.north + sqHalfD + 0.3],
    },
    {
      id: 'wizarding-square-shop-south',
      openingKey: 'southOpening',
      insidePos: [squareDef.x, squareDef.north - sqHalfD + 0.6],
      outsidePos: [squareDef.x, squareDef.north - sqHalfD - 0.3],
    },
  ];

  for (const spec of squareShops) {
    const shop = storefronts.find((m) => m.id === spec.id);
    assert.ok(shop, `expected ${spec.id} in district.wizardingModules`);
    assert.equal(
      squareDef[spec.openingKey],
      shop.width,
      `expected wizarding-village-square.${spec.openingKey} (${squareDef[spec.openingKey]}) to match ${shop.id} width (${shop.width})`,
    );

    // Door sightline corridor from inside the plaza edge to the shop door must not hit any parapet
    const cosY = Math.cos(shop.yaw);
    const sinY = Math.sin(shop.yaw);
    const doorLx = shop.width * 0.28;
    const doorLn = shop.depth * 0.5 + 0.05;
    const doorX = shop.x + doorLx * cosY - doorLn * sinY;
    const doorN = shop.north + doorLx * sinY + doorLn * cosY;
    const plazaX = shop.x + doorLx * cosY - (shop.depth * 0.5 + 2.0) * sinY;
    const plazaN = shop.north + doorLx * sinY + (shop.depth * 0.5 + 2.0) * cosY;
    const midX = (doorX + plazaX) * 0.5;
    const midN = (doorN + plazaN) * 0.5;
    const sightLen = Math.hypot(plazaX - doorX, plazaN - doorN);
    const doorCorridor = obbCorners2D(midX, midN, shop.yaw, 0.59, sightLen * 0.5);
    for (const p of squareParapets) {
      assert.ok(
        satSeparation2D(doorCorridor, p.coping) > 0,
        `expected unobstructed sightline to ${shop.id} door past ${p.label}`,
      );
    }

    // 3. Cliff-edge safety: standable inside the square opening, blocked stepping past the edge
    const [ix, inorth] = spec.insidePos;
    const [ox, onorth] = spec.outsidePos;
    assert.equal(
      canStand(ix, inorth, 8.1),
      true,
      `expected standable plaza edge in front of ${shop.id} at (${ix}, ${inorth})`,
    );
    assert.equal(
      canStand(ox, onorth, 8.1),
      false,
      `expected cliff-edge outside ${shop.id} opening to be non-standable at (${ox}, ${onorth})`,
    );
    assert.equal(
      moveFloor(ix, inorth, ox, onorth, 8.1),
      undefined,
      `expected moveFloor to prevent walking off cliff edge at ${shop.id} opening`,
    );
  }
});

function pointInConvexPoly2D(px, pn, poly) {
  let sign = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    const cross = (b[0] - a[0]) * (pn - a[1]) - (b[1] - a[1]) * (px - a[0]);
    if (Math.abs(cross) < 1e-9) continue;
    const s = cross > 0 ? 1 : -1;
    if (sign === 0) sign = s;
    else if (sign !== s) return false;
  }
  return true;
}

test('wizarding storefront aprons bridge all 11 thresholds, east junction closes without blocking street, and square corner lanterns block movement', () => {
  const streetDef = district.wizardingModules.find((m) => m.id === 'wizarding-high-street');
  const squareDef = district.wizardingModules.find((m) => m.id === 'wizarding-village-square');
  const storefronts = district.wizardingModules.filter((m) => m.kind === 'crooked-storefront');
  assert.ok(streetDef && squareDef, 'expected wizarding-high-street and wizarding-village-square');
  assert.equal(storefronts.length, 11, 'expected 11 crooked-storefront modules');

  // Collect 2D ground-slab footprints from street roadbed segments and square plaza slab
  const groundSlabPolys = [];
  const halfStreetW = streetDef.width * 0.5;
  const curbT = streetDef.curbThickness ?? WIZARDING_CLEARANCE.CURB_THICKNESS;
  const pts = streetDef.points;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i];
    const p1 = pts[i + 1];
    const dx = p1[0] - p0[0];
    const dn = p1[1] - p0[1];
    const segLen = Math.hypot(dx, dn);
    const segYaw = Math.atan2(-dx / segLen, dn / segLen);
    const midX = (p0[0] + p1[0]) * 0.5;
    const midN = (p0[1] + p1[1]) * 0.5;
    groundSlabPolys.push(
      obbCorners2D(midX, midN, segYaw, halfStreetW + curbT, (segLen + 0.65) * 0.5),
    );
  }
  const sqHalfW = squareDef.width * 0.5;
  const sqHalfD = squareDef.depth * 0.5;
  const wallT = squareDef.parapetThickness ?? WIZARDING_CLEARANCE.PARAPET_THICKNESS;
  const parapetH = squareDef.parapetHeight ?? WIZARDING_CLEARANCE.PARAPET_HEIGHT;
  groundSlabPolys.push(
    obbCorners2D(
      squareDef.x,
      squareDef.north,
      squareDef.yaw ?? 0,
      sqHalfW + wallT + 0.01,
      sqHalfD + wallT + 0.01,
    ),
  );

  // 1. All 11 storefronts emit front cobblestone aprons at [floor - 0.446, floor - 0.006]
  //    and continuously bridge from plinth to street/plaza slab across the full storefront width.
  for (const shop of storefronts) {
    const instances = inspectSingleWizardingModuleInstances(shop);
    const frontLn = shop.depth * 0.5;
    const cosY = Math.cos(shop.yaw);
    const sinY = Math.sin(shop.yaw);

    const apronInst = instances.find(
      (inst) =>
        inst.matKind === 'stone' &&
        Math.abs(inst.box.max.y - (shop.floor - 0.006)) < 0.002 &&
        Math.abs(inst.box.min.y - (shop.floor - 0.446)) < 0.002,
    );
    assert.ok(
      apronInst,
      `${shop.id}: expected front cobblestone apron with Y in [floor-0.446, floor-0.006]`,
    );

    const plinthPoly = obbCorners2D(
      shop.x,
      shop.north,
      shop.yaw,
      (shop.width + 0.24) * 0.5,
      (shop.depth + 0.24) * 0.5,
    );
    const apronCenterLn = frontLn + 0.44;
    const apronPoly = obbCorners2D(
      shop.x - apronCenterLn * sinY,
      shop.north + apronCenterLn * cosY,
      shop.yaw,
      (shop.width + 0.16) * 0.5,
      0.4,
    );
    const shopSlabs = [plinthPoly, apronPoly, ...groundSlabPolys];

    for (const lxFrac of [-0.48, -0.25, 0, 0.25, 0.48]) {
      const lx = lxFrac * shop.width;
      for (let offset = 0; offset <= 0.85; offset += 0.05) {
        const ln = frontLn + offset;
        const wx = shop.x + lx * cosY - ln * sinY;
        const wn = shop.north + lx * sinY + ln * cosY;
        const covered = shopSlabs.some((poly) => pointInConvexPoly2D(wx, wn, poly));
        assert.ok(
          covered,
          `${shop.id}: uncovered threshold void at lx=${lx.toFixed(2)}, offset=${offset.toFixed(2)}m (world ${wx.toFixed(2)}, ${wn.toFixed(2)})`,
        );
      }
    }
  }

  // 2. East junction is tightened to 6.8 m, east parapets meet both outer street curbs,
  //    parapet bases drop 0.03 m into the plaza slab, and the 6.2 m street lane remains open.
  assert.equal(
    squareDef.eastOpening,
    6.8,
    `expected wizarding-village-square.eastOpening === 6.8, got ${squareDef.eastOpening}`,
  );
  const lastIdx = pts.length - 2;
  const lp0 = pts[lastIdx];
  const lp1 = pts[lastIdx + 1];
  const ldx = lp1[0] - lp0[0];
  const ldn = lp1[1] - lp0[1];
  const lSegLen = Math.hypot(ldx, ldn);
  const lYaw = Math.atan2(-ldx / lSegLen, ldn / lSegLen);
  const lMidX = (lp0[0] + lp1[0]) * 0.5;
  const lMidN = (lp0[1] + lp1[1]) * 0.5;
  const lCos = Math.cos(lYaw);
  const lSin = Math.sin(lYaw);
  const curbOffset = halfStreetW + curbT * 0.5;
  const lastStreetCurbs = [-1, 1].map((side) =>
    obbCorners2D(
      lMidX + side * curbOffset * lCos,
      lMidN + side * curbOffset * lSin,
      lYaw,
      curbT * 0.5,
      (lSegLen + 0.28) * 0.5,
    ),
  );
  const eastHalfOpen = squareDef.eastOpening * 0.5;
  const eastParapetPolys = [
    [-sqHalfD, -eastHalfOpen],
    [eastHalfOpen, sqHalfD],
  ].map(([a, b]) =>
    obbCorners2D(
      squareDef.x + sqHalfW + wallT * 0.5,
      squareDef.north + (a + b) * 0.5,
      0,
      wallT * 0.5,
      (b - a) * 0.5,
    ),
  );
  for (const eastParapet of eastParapetPolys) {
    const meetsCurb = lastStreetCurbs.some((curb) => satSeparation2D(eastParapet, curb) < 0);
    assert.ok(meetsCurb, 'expected each east square parapet to meet its adjacent street curb');
  }

  // Verify the full 6.2 m walkable street lane stays passable across the east junction
  for (const dn of [-2.5, -1.25, 0, 1.25, 2.5]) {
    assert.equal(
      canStand(squareDef.x + sqHalfW + 0.2, squareDef.north + dn, squareDef.floor),
      true,
      `expected walkable east junction lane at north=${(squareDef.north + dn).toFixed(2)}`,
    );
  }

  // Verify buildVillageSquare lowers all stone parapet bases by 0.03 m while keeping top at floor + parapetH
  const squareInstances = inspectSingleWizardingModuleInstances(squareDef);
  const stoneParapets = squareInstances.filter(
    (inst) =>
      inst.matKind === 'stone' &&
      Math.abs(inst.box.max.y - (squareDef.floor + parapetH)) < 0.002 &&
      Math.abs(inst.box.min.y - (squareDef.floor - 0.03)) < 0.002,
  );
  assert.equal(
    stoneParapets.length,
    8,
    `expected 8 split square stone parapet segments with base at floor-0.03 and top at floor+${parapetH}, got ${stoneParapets.length}`,
  );

  // 3. All 4 square corner lantern posts emit r=0.24 circle colliders and block movement
  const squareDerived = deriveWizardingColliders([squareDef]);
  const cornerCoords = [];
  for (const sx of [-1, 1]) {
    for (const sn of [-1, 1]) {
      cornerCoords.push([
        squareDef.x + sx * (sqHalfW - 0.8),
        squareDef.north + sn * (sqHalfD - 0.8),
        sx,
        sn,
      ]);
    }
  }
  for (const [lx, ln, sx, sn] of cornerCoords) {
    const matchedCircle = squareDerived.circles.find(
      ([cx, cn, r, bottom, top]) =>
        Math.abs(cx - lx) < 1e-4 &&
        Math.abs(cn - ln) < 1e-4 &&
        Math.abs(r - 0.24) < 1e-4 &&
        Math.abs(bottom - squareDef.floor) < 1e-4 &&
        Math.abs(top - (squareDef.floor + 4.2)) < 1e-4,
    );
    assert.ok(
      matchedCircle,
      `expected r=0.24 corner lantern collider at (${lx.toFixed(2)}, ${ln.toFixed(2)})`,
    );
    assert.equal(
      canStand(lx, ln, squareDef.floor),
      false,
      `expected canStand === false at corner lantern (${lx.toFixed(2)}, ${ln.toFixed(2)})`,
    );
    const approachX = lx - sx * 1.2;
    const approachN = ln - sn * 1.2;
    assert.equal(
      canStand(approachX, approachN, squareDef.floor),
      true,
      `expected standable approach point (${approachX.toFixed(2)}, ${approachN.toFixed(2)})`,
    );
    assert.equal(
      moveFloor(approachX, approachN, lx, ln, squareDef.floor),
      undefined,
      `expected moveFloor === undefined walking into corner lantern (${lx.toFixed(2)}, ${ln.toFixed(2)})`,
    );
  }

  // Verify Wizarding Village NPC patrol routes keep >= 8.09 m clearance from corner lanterns
  const wizardingNpcs = (district.npcs ?? []).filter(
    (npc) =>
      Array.isArray(npc.path) && npc.path.some(([px, pn]) => px <= -215 && pn >= 210 && pn <= 255),
  );
  assert.ok(wizardingNpcs.length >= 4, `expected >= 4 wizarding NPCs, got ${wizardingNpcs.length}`);
  for (const npc of wizardingNpcs) {
    for (let i = 0; i < npc.path.length; i++) {
      const a = npc.path[i];
      const b = npc.path[(i + 1) % npc.path.length];
      for (const [lx, ln] of cornerCoords) {
        const dist = pointToSegmentDist2D(lx, ln, a[0], a[1], b[0], b[1]);
        assert.ok(
          dist >= 8.09,
          `expected NPC ${npc.id} patrol route >= 8.09m from corner lantern (${lx}, ${ln}), got ${dist.toFixed(3)}m`,
        );
      }
    }
  }
});

function inspectSingleWizardingModuleBounds(def) {
  const scene = new THREE.Scene();
  const built = buildWizardingVillageModules(scene, [def]);
  const matrix = new THREE.Matrix4();
  const v = new THREE.Vector3();
  const nearBoxes = [];
  const farBoxes = [];

  for (const child of built.group.children) {
    if (!child.isBatchedMesh) continue;
    const target = child.name.endsWith(':near')
      ? nearBoxes
      : child.name.endsWith(':far')
        ? farBoxes
        : null;
    if (!target) continue;

    const pos = child.geometry.getAttribute('position');
    const idx = child.geometry.getIndex();
    for (let instId = 0; instId < child.instanceCount; instId++) {
      const geoId = child.getGeometryIdAt(instId);
      const range = child.getGeometryRangeAt(geoId);
      child.getMatrixAt(instId, matrix);
      const box = new THREE.Box3();
      for (let k = range.start; k < range.start + range.count; k++) {
        const vi = idx ? idx.getX(k) : k;
        v.fromBufferAttribute(pos, vi).applyMatrix4(matrix);
        box.expandByPoint(v);
      }
      target.push(box);
    }
  }

  built.dispose();
  return { nearBoxes, farBoxes };
}

test('far-LOD structural Wizarding Village modules ground to foundationBase with zero vertical gap', () => {
  const STRUCTURAL_KINDS = new Set([
    'village-gateway',
    'cobble-street',
    'crooked-storefront',
    'village-square',
  ]);
  const structuralModules = district.wizardingModules.filter(
    (m) =>
      STRUCTURAL_KINDS.has(m.kind) &&
      typeof m.foundationBase === 'number' &&
      Number.isFinite(m.foundationBase) &&
      m.foundationBase < m.floor,
  );
  assert.ok(
    structuralModules.length >= 14,
    `expected >= 14 grounded structural wizarding modules, got ${structuralModules.length}`,
  );

  for (const def of structuralModules) {
    const { nearBoxes, farBoxes } = inspectSingleWizardingModuleBounds(def);
    assert.ok(
      farBoxes.length > 0 && farBoxes.length < nearBoxes.length,
      `${def.id}: far instances (${farBoxes.length}) must be > 0 and < near instances (${nearBoxes.length})`,
    );

    const farMinY = Math.min(...farBoxes.map((b) => b.min.y));
    assert.ok(
      Math.abs(farMinY - def.foundationBase) < 0.02,
      `${def.id}: far-LOD min Y (${farMinY.toFixed(4)}) must reach foundationBase (${def.foundationBase}) within 0.02 m`,
    );

    if (def.kind === 'village-gateway') {
      const farPiers = farBoxes.filter((b) => Math.abs(b.min.y - def.foundationBase) < 0.02);
      assert.equal(
        farPiers.length,
        2,
        `${def.id}: expected 2 far-LOD foundation piers reaching foundationBase=${def.foundationBase}`,
      );
      const thresholdUndersideY = def.floor - 0.36;
      for (const pier of farPiers) {
        assert.ok(
          pier.max.y >= thresholdUndersideY - 0.02,
          `${def.id}: far-LOD pier top (${pier.max.y.toFixed(4)}) must meet far-LOD threshold underside (${thresholdUndersideY.toFixed(4)})`,
        );
      }
    }
  }

  // Synthetic village-gateway without foundationBase must emit no far-LOD foundation piers
  const gatewayDef = district.wizardingModules.find((m) => m.kind === 'village-gateway');
  assert.ok(gatewayDef, 'expected a village-gateway module in shared/district.json');
  const { foundationBase: _omitted, ...gatewayWithoutFoundation } = gatewayDef;
  const withFoundation = inspectSingleWizardingModuleBounds(gatewayDef);
  const withoutFoundation = inspectSingleWizardingModuleBounds({
    ...gatewayWithoutFoundation,
    id: 'test-gateway-no-foundation',
  });
  assert.equal(
    withoutFoundation.farBoxes.length,
    withFoundation.farBoxes.length - 2,
    'synthetic village-gateway without foundationBase must emit 2 fewer far-LOD instances (no piers)',
  );
  const ungroundedMinY = Math.min(...withoutFoundation.farBoxes.map((b) => b.min.y));
  const expectedThresholdUnderside = gatewayDef.floor - 0.36;
  assert.ok(
    Math.abs(ungroundedMinY - expectedThresholdUnderside) < 0.02,
    `synthetic village-gateway without foundationBase far min Y (${ungroundedMinY.toFixed(4)}) should stop at threshold underside (${expectedThresholdUnderside.toFixed(4)})`,
  );
});

function inspectSingleWizardingModuleInstances(def) {
  const scene = new THREE.Scene();
  const built = buildWizardingVillageModules(scene, [def]);
  const matrix = new THREE.Matrix4();
  const v = new THREE.Vector3();
  const nearInstances = [];

  for (const child of built.group.children) {
    if (!child.isBatchedMesh || !child.name.endsWith(':near')) continue;
    const mat = child.material;
    const matKind = mat.userData?.wizardingBatchedEmissiveApplied
      ? 'glow'
      : mat.metalness > 0.7
        ? 'iron'
        : mat.color.getHex() === 0x3a2820
          ? 'timber'
          : mat.color.getHex() === 0x736b7b
            ? 'stone'
            : mat.color.getHex() === 0x262e42
              ? 'slate'
              : 'brick';
    const pos = child.geometry.getAttribute('position');
    const idx = child.geometry.getIndex();
    for (let instId = 0; instId < child.instanceCount; instId++) {
      const geoId = child.getGeometryIdAt(instId);
      const range = child.getGeometryRangeAt(geoId);
      child.getMatrixAt(instId, matrix);
      const box = new THREE.Box3();
      const verts = [];
      for (let k = range.start; k < range.start + range.count; k++) {
        const vi = idx ? idx.getX(k) : k;
        v.fromBufferAttribute(pos, vi).applyMatrix4(matrix);
        box.expandByPoint(v);
        verts.push([v.x, v.y, v.z]);
      }
      const center = new THREE.Vector3();
      const size = new THREE.Vector3();
      box.getCenter(center);
      box.getSize(size);
      nearInstances.push({
        matKind,
        box,
        center,
        size,
        triCount: range.count / 3,
        verts,
      });
    }
  }

  built.dispose();
  return nearInstances;
}

function worldToModuleLocal(def, wx, wy, wz) {
  const cosY = Math.cos(def.yaw ?? 0);
  const sinY = Math.sin(def.yaw ?? 0);
  const dx = wx - (def.x ?? 0);
  const dz = wz - -(def.north ?? 0);
  const lx = dx * cosY - dz * sinY;
  const ln = -dx * sinY - dz * cosY;
  return [lx, wy, ln];
}

test('buildVillageGateway anchors all 4 lantern brackets into stone piers and connects stems/hoods to orbs', () => {
  const gatewayDef = district.wizardingModules.find((m) => m.id === 'wizarding-gateway-east');
  assert.ok(gatewayDef, 'expected wizarding-gateway-east');
  const instances = inspectSingleWizardingModuleInstances(gatewayDef);

  const piers = instances.filter(
    (inst) =>
      inst.matKind === 'stone' &&
      Math.abs(inst.size.y - gatewayDef.height) < 0.05 &&
      Math.abs(inst.box.min.y - gatewayDef.floor) < 0.05,
  );
  assert.equal(piers.length, 2, 'expected 2 stone masonry piers');

  const hangingOrbs = instances.filter(
    (inst) => inst.matKind === 'glow' && Math.abs(inst.center.y - (gatewayDef.floor + 3.16)) < 0.1,
  );
  assert.equal(hangingOrbs.length, 4, 'expected 4 hanging gateway lantern orbs');

  const brackets = instances.filter(
    (inst) =>
      inst.matKind === 'iron' &&
      Math.abs(inst.center.y - (gatewayDef.floor + 3.45)) < 0.03 &&
      Math.max(inst.size.x, inst.size.z) > 0.3,
  );
  assert.equal(brackets.length, 4, 'expected 4 wrought-iron gateway lantern brackets');

  for (const bracket of brackets) {
    const hostPier = piers.find((p) => p.box.intersectsBox(bracket.box));
    assert.ok(hostPier, 'every gateway lantern bracket must intersect its stone pier');

    const matchedOrb = hangingOrbs.find(
      (orb) => Math.hypot(orb.center.x - bracket.center.x, orb.center.z - bracket.center.z) < 0.35,
    );
    assert.ok(matchedOrb, 'every gateway lantern bracket must have a paired glowing orb');

    const connectors = instances.filter(
      (inst) =>
        inst.matKind === 'iron' &&
        inst !== bracket &&
        inst.box.intersectsBox(bracket.box) &&
        inst.box.intersectsBox(matchedOrb.box),
    );
    assert.ok(
      connectors.length >= 2,
      `expected stem + hood iron connectors bridging bracket and orb, found ${connectors.length}`,
    );
  }
});

test('buildCobbleStreet seats every streetlamp plinth flush on top of the timber curb coping', () => {
  const streetDef = district.wizardingModules.find((m) => m.id === 'wizarding-high-street');
  assert.ok(streetDef, 'expected wizarding-high-street');
  const instances = inspectSingleWizardingModuleInstances(streetDef);
  const curbH = streetDef.curbHeight ?? WIZARDING_CLEARANCE.CURB_HEIGHT;
  const curbT = streetDef.curbThickness ?? WIZARDING_CLEARANCE.CURB_THICKNESS;
  const halfW = streetDef.width * 0.5;
  const pts = streetDef.points;

  const ironPlinths = instances.filter(
    (inst) => inst.matKind === 'iron' && Math.abs(inst.size.y - 0.44) < 0.02,
  );
  assert.equal(
    ironPlinths.length,
    pts.length - 1,
    `expected ${pts.length - 1} cast-iron streetlamp plinths`,
  );

  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i];
    const p1 = pts[i + 1];
    const midY = ((p0[2] ?? streetDef.floor) + (p1[2] ?? streetDef.floor)) * 0.5;
    const dx = p1[0] - p0[0];
    const dn = p1[1] - p0[1];
    const segLen = Math.hypot(dx, dn);
    const segYaw = Math.atan2(-dx / segLen, dn / segLen);
    const midX = (p0[0] + p1[0]) * 0.5;
    const midN = (p0[1] + p1[1]) * 0.5;
    const lanternSide = i % 2 === 0 ? -1 : 1;
    const offset = lanternSide * (halfW + curbT * 0.5);
    const lx = midX + offset * Math.cos(segYaw);
    const lz = -midN - offset * Math.sin(segYaw);

    const expectedCopingTop = midY + (i % 2 === 0 ? 0 : 0.012) + curbH + 0.12;
    const plinth = ironPlinths.find((p) => Math.hypot(p.center.x - lx, p.center.z - lz) < 0.15);
    assert.ok(plinth, `expected cast-iron streetlamp plinth on segment ${i}`);
    assert.ok(
      Math.abs(plinth.box.min.y - expectedCopingTop) < 0.005,
      `segment ${i}: plinth bottom (${plinth.box.min.y.toFixed(4)}) must rest flush on coping top (${expectedCopingTop.toFixed(4)})`,
    );
  }
});

test('buildCrookedStorefront anchors shop signs, adds underside corbels, and keeps leaning upper studs flush', () => {
  const storefronts = district.wizardingModules.filter((m) => m.kind === 'crooked-storefront');
  assert.equal(storefronts.length, 11, 'expected 11 crooked-storefront modules');

  for (const shop of storefronts) {
    const instances = inspectSingleWizardingModuleInstances(shop);
    const frontLn = shop.depth * 0.5;
    const storyHeight = shop.storyHeight ?? 3.3;
    const stories = shop.stories ?? 2;
    const lean = shop.lean ?? 0.045;

    const toLocalBounds = (inst) => {
      let minLx = Infinity;
      let maxLx = -Infinity;
      let minY = Infinity;
      let maxY = -Infinity;
      let minLn = Infinity;
      let maxLn = -Infinity;
      for (const [vx, vy, vz] of inst.verts) {
        const [lx, y, ln] = worldToModuleLocal(shop, vx, vy, vz);
        if (lx < minLx) minLx = lx;
        if (lx > maxLx) maxLx = lx;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
        if (ln < minLn) minLn = ln;
        if (ln > maxLn) maxLn = ln;
      }
      return { minLx, maxLx, minY, maxY, minLn, maxLn };
    };

    // 1. Wall-anchored shop sign bracket, twin hangers, and connected lantern hood + stem
    const signBracket = instances.find(
      (inst) =>
        inst.matKind === 'iron' &&
        Math.abs(inst.center.y - (shop.floor + 2.95)) < 0.02 &&
        Math.max(inst.size.x, inst.size.z) > 1.0,
    );
    assert.ok(signBracket, `${shop.id}: expected wrought-iron shop sign bracket`);
    const bracketLocal = toLocalBounds(signBracket);
    assert.ok(
      bracketLocal.minLn <= frontLn - 0.08,
      `${shop.id}: sign bracket inner end (${bracketLocal.minLn.toFixed(3)}) must embed into frontLn (${frontLn.toFixed(3)})`,
    );

    const signBoard = instances.find(
      (inst) =>
        inst.matKind === 'timber' &&
        Math.abs(inst.center.y - (shop.floor + 2.52)) < 0.02 &&
        Math.abs(inst.size.y - 0.58) < 0.02,
    );
    assert.ok(signBoard, `${shop.id}: expected timber shop sign board`);
    const hangers = instances.filter(
      (inst) =>
        inst.matKind === 'iron' &&
        inst !== signBracket &&
        inst.box.intersectsBox(signBracket.box) &&
        inst.box.intersectsBox(signBoard.box),
    );
    assert.equal(hangers.length, 2, `${shop.id}: expected twin iron hangers connecting sign board`);

    const signOrb = instances.find(
      (inst) => inst.matKind === 'glow' && Math.abs(inst.center.y - (shop.floor + 2.7)) < 0.05,
    );
    assert.ok(signOrb, `${shop.id}: expected hanging shop lantern orb`);
    const orbConnectors = instances.filter(
      (inst) =>
        inst.matKind === 'iron' &&
        inst !== signBracket &&
        inst.box.intersectsBox(signBracket.box) &&
        inst.box.intersectsBox(signOrb.box),
    );
    assert.ok(
      orbConnectors.length >= 2,
      `${shop.id}: expected stem + hood connecting bracket to shop lantern orb`,
    );

    // 2. Underside timber corbels under bay window and upper-story overhangs
    const bayCorbels = instances.filter((inst) => {
      if (inst.matKind !== 'timber' || Math.abs(inst.size.y - 0.3) > 0.02) return false;
      const b = toLocalBounds(inst);
      return b.minLn < frontLn && b.maxLn > frontLn + 0.35 && b.maxY >= shop.floor + 0.47;
    });
    assert.equal(bayCorbels.length, 2, `${shop.id}: expected 2 bay-window underside corbels`);

    const overhangCorbels = instances.filter((inst) => {
      if (inst.matKind !== 'timber' || Math.abs(inst.size.y - 0.28) > 0.02) return false;
      const b = toLocalBounds(inst);
      return b.maxLx - b.minLx < 0.2 && b.maxLn - b.minLn > 0.3 && b.minY > shop.floor + 2.5;
    });
    assert.equal(
      overhangCorbels.length,
      3 * (stories - 1),
      `${shop.id}: expected ${3 * (stories - 1)} upper-story overhang corbels`,
    );

    // 3. Leaning upper-story studs stay flush between tilted sill and top plate
    let topY = shop.floor + storyHeight;
    for (let s = 1; s < stories; s++) {
      const overhang = 0.28 * s;
      const rearOffset = 0.03 * s;
      const storyD = shop.depth + overhang - rearOffset;
      const storyLn = overhang * 0.5 + rearOffset * 0.5;
      const uFrontLn = storyLn + storyD * 0.5 + 0.04;
      const storyLean = lean * (s % 2 === 1 ? 1 : -0.85);
      const storyCenterLx = storyLean * 1.4;
      const centerY = topY + storyHeight * 0.5;
      const cosL = Math.cos(storyLean);
      const sinL = Math.sin(storyLean);

      const studs = instances.filter((inst) => {
        if (inst.matKind !== 'timber' || inst.size.y < storyHeight * 0.8) return false;
        const b = toLocalBounds(inst);
        const midLn = (b.minLn + b.maxLn) * 0.5;
        return Math.abs(midLn - uFrontLn) < 0.05 && Math.abs(inst.center.y - centerY) < 0.5;
      });
      assert.equal(studs.length, 4, `${shop.id} story ${s}: expected 4 front half-timber studs`);

      for (const stud of studs) {
        for (const [vx, vy, vz] of stud.verts) {
          const [lx, y] = worldToModuleLocal(shop, vx, vy, vz);
          const dx = lx - storyCenterLx;
          const dy = y - centerY;
          const storyLocalY = -dx * sinL + dy * cosL;
          assert.ok(
            Math.abs(storyLocalY) <= storyHeight * 0.5 + 0.005,
            `${shop.id} story ${s}: stud vertex storyLocalY (${storyLocalY.toFixed(4)}) exceeds ±${(storyHeight * 0.5).toFixed(4)}`,
          );
        }
      }

      topY += storyHeight;
    }
  }
});

test('createWizardingAtmosphere short-circuits reducedMotion after one static pose and gates updates by camera distance with hysteresis', () => {
  const atm = createWizardingAtmosphere(district.wizardingModules);
  try {
    const bodyMeshes = atm.group.children.filter(
      (c) => c.isInstancedMesh && c.name.startsWith('wizarding-candles-body:'),
    );
    const flameMeshes = atm.group.children.filter(
      (c) => c.isInstancedMesh && c.name.startsWith('wizarding-candles-flame:'),
    );
    const sparkleClouds = atm.group.children.filter((c) => c.isPoints);
    assert.equal(bodyMeshes.length, 2);
    assert.equal(flameMeshes.length, 2);
    assert.equal(sparkleClouds.length, 2);

    // 1. Reduced motion writes static pose at most once on transition, then 0 times on later calls
    const vBeforeRm = bodyMeshes.map((m) => m.instanceMatrix.version);
    const fBeforeRm = flameMeshes.map((m) => m.instanceMatrix.version);
    atm.update(1.5, { reducedMotion: true });
    assert.deepEqual(
      bodyMeshes.map((m) => m.instanceMatrix.version),
      vBeforeRm.map((v) => v + 1),
      'first reducedMotion call should apply static pose once',
    );
    assert.deepEqual(
      flameMeshes.map((m) => m.instanceMatrix.version),
      fBeforeRm.map((v) => v + 1),
    );
    assert.equal(sparkleClouds[0].material.uniforms.uTime.value, 0);

    const vAfterFirstRm = bodyMeshes.map((m) => m.instanceMatrix.version);
    const fAfterFirstRm = flameMeshes.map((m) => m.instanceMatrix.version);
    atm.update(2.5, { reducedMotion: true });
    atm.update(3.5, { reducedMotion: true });
    assert.deepEqual(
      bodyMeshes.map((m) => m.instanceMatrix.version),
      vAfterFirstRm,
      'subsequent reducedMotion calls must trigger 0 body matrix uploads',
    );
    assert.deepEqual(
      flameMeshes.map((m) => m.instanceMatrix.version),
      fAfterFirstRm,
      'subsequent reducedMotion calls must trigger 0 flame matrix uploads',
    );

    // Returning to normal motion resumes per-frame updates
    atm.update(4.0, { reducedMotion: false });
    assert.deepEqual(
      bodyMeshes.map((m) => m.instanceMatrix.version),
      vAfterFirstRm.map((v) => v + 1),
    );
    assert.ok(Math.abs(sparkleClouds[0].material.uniforms.uTime.value - 4.0) < 1e-6);

    // 2. Camera distance culling with hysteresis
    const targetBody = bodyMeshes[0];
    const targetFlame = flameMeshes[0];
    const { center, radius } = targetBody.boundingSphere;
    const cullDist = GRAPHICS_PRESETS.low.overlayCullDistance;
    const halfHyst = WIZARDING_LOD_HYSTERESIS * 0.5;

    const farCam = new THREE.Vector3(0, 1.65, -3);
    const vBeforeFar = bodyMeshes.map((m) => m.instanceMatrix.version);
    const uTimeBeforeFar = sparkleClouds[0].material.uniforms.uTime.value;
    atm.update(5.0, { reducedMotion: false, cameraPosition: farCam, cullDistance: cullDist });
    assert.deepEqual(
      bodyMeshes.map((m) => m.instanceMatrix.version),
      vBeforeFar,
      'all wizarding candle zones at Plaza spawn on low preset must trigger 0 GPU uploads',
    );
    for (const m of bodyMeshes) assert.equal(m.visible, false);
    for (const m of flameMeshes) assert.equal(m.visible, false);
    for (const p of sparkleClouds) assert.equal(p.visible, false);
    assert.equal(sparkleClouds[0].material.uniforms.uTime.value, uTimeBeforeFar);

    // Hysteresis band keeps culled zone culled
    const bandCam = new THREE.Vector3(center.x + cullDist + radius, 1.65, center.z);
    atm.update(6.0, { reducedMotion: false, cameraPosition: bandCam, cullDistance: cullDist });
    assert.equal(targetBody.visible, false);
    assert.equal(targetBody.instanceMatrix.version, vBeforeFar[0]);

    // Growing density while culled defers upload until re-entry
    atm.setDensity(0.25);
    atm.setDensity(1.0);
    assert.equal(targetBody.visible, false);
    assert.equal(targetBody.instanceMatrix.version, vBeforeFar[0]);

    // Crossing inside overlayCullDistance + radius - halfHysteresis restores visibility and updates
    const nearCam = new THREE.Vector3(center.x + cullDist + radius - halfHyst - 2, 1.65, center.z);
    atm.update(7.0, { reducedMotion: false, cameraPosition: nearCam, cullDistance: cullDist });
    assert.equal(targetBody.visible, true);
    assert.equal(targetFlame.visible, true);
    assert.equal(targetBody.instanceMatrix.version, vBeforeFar[0] + 1);
    assert.ok(Math.abs(sparkleClouds[0].material.uniforms.uTime.value - 7.0) < 1e-6);

    // Omitting cameraPosition un-culls all zones and updates normally
    atm.update(8.0, { reducedMotion: false, cameraPosition: farCam, cullDistance: cullDist });
    assert.equal(targetBody.visible, false);
    const vBeforeUnbounded = bodyMeshes.map((m) => m.instanceMatrix.version);
    atm.update(9.0, { reducedMotion: false });
    for (const m of bodyMeshes) assert.equal(m.visible, true);
    assert.deepEqual(
      bodyMeshes.map((m) => m.instanceMatrix.version),
      vBeforeUnbounded.map((v) => v + 1),
    );
  } finally {
    atm.dispose();
  }
});

test('buildWizardingVillageRuntime gates distant atmosphere updates via updateLod cache and explicit camera args', () => {
  const scene = new THREE.Scene();
  const runtime = buildWizardingVillageRuntime(scene, district.wizardingModules);
  try {
    const atmGroup = runtime.group.children.find((c) => c.name === 'WizardingVillageAtmosphere');
    assert.ok(atmGroup);
    const bodyMeshes = atmGroup.children.filter(
      (c) => c.isInstancedMesh && c.name.startsWith('wizarding-candles-body:'),
    );
    const spawn = new THREE.Vector3(0, 1.65, -3);
    const v0 = bodyMeshes.map((m) => m.instanceMatrix.version);

    runtime.updateLod(spawn, GRAPHICS_PRESETS.low);
    runtime.updateAtmosphere(1.0, false);
    assert.deepEqual(
      bodyMeshes.map((m) => m.instanceMatrix.version),
      v0,
      'distant wizarding atmosphere must trigger 0 uploads on low preset after updateLod',
    );
    assert.equal(runtime.getAtmosphereStats().drawCalls, 0);

    // Moving camera into the village restores visibility and updates matrices
    const villageCam = new THREE.Vector3(-250, 9.7, -225);
    runtime.updateAtmosphere(2.0, false, villageCam, GRAPHICS_PRESETS.low);
    assert.equal(bodyMeshes[0].visible, true);
    assert.equal(bodyMeshes[0].instanceMatrix.version, v0[0] + 1);
    assert.ok(runtime.getAtmosphereStats().drawCalls > 0);
  } finally {
    runtime.dispose();
  }
});

test('Wizarding Village candle materials apply atmospheric fog, altitude fog, direct dithering, and ACES tone mapping while keeping sparkles additive', () => {
  const prevDither = getDirectDitheringEnabled();
  const sharedAltitudeUniform = { value: 0.85 };
  const scene = new THREE.Scene();
  const runtime = buildWizardingVillageRuntime(scene, district.wizardingModules, {
    altitudeFogStrengthUniform: sharedAltitudeUniform,
  });

  try {
    const atmGroup = runtime.group.children.find((c) => c.name === 'WizardingVillageAtmosphere');
    assert.ok(atmGroup, 'expected WizardingVillageAtmosphere group under runtime.group');

    const bodyMesh = atmGroup.children.find(
      (c) => c.isInstancedMesh && c.name.startsWith('wizarding-candles-body:'),
    );
    const flameMesh = atmGroup.children.find(
      (c) => c.isInstancedMesh && c.name.startsWith('wizarding-candles-flame:'),
    );
    const sparklePoints = atmGroup.children.find(
      (c) => c.isPoints && c.name.startsWith('wizarding-sparkles:'),
    );
    assert.ok(bodyMesh, 'expected instanced candle body mesh');
    assert.ok(flameMesh, 'expected instanced candle flame mesh');
    assert.ok(sparklePoints, 'expected sparkle Points object');

    const bodyMaterial = bodyMesh.material;
    const flameMaterial = flameMesh.material;
    const sparkleMaterial = sparklePoints.material;

    assert.equal(flameMaterial.toneMapped, true, 'flameMaterial must enable ACES tone mapping');
    assert.equal(bodyMaterial.toneMapped, true, 'bodyMaterial must keep tone mapping enabled');

    for (const [label, mat, shaderLibKey] of [
      ['bodyMaterial', bodyMaterial, 'standard'],
      ['flameMaterial', flameMaterial, 'basic'],
    ]) {
      assert.equal(
        mat.userData?.atmosphericFogApplied,
        true,
        `${label} must have atmosphericFogApplied === true`,
      );
      assert.equal(
        mat.userData?.altitudeFogShaderApplied,
        true,
        `${label} must have altitudeFogShaderApplied === true`,
      );
      assert.equal(
        mat.userData?.altitudeFogEmissive,
        true,
        `${label} must have altitudeFogEmissive === true`,
      );
      const cacheKey = mat.customProgramCacheKey?.() ?? '';
      assert.ok(
        cacheKey.includes('coco-atmospheric-fog-v1') && cacheKey.includes('city-alt-fog-emissive'),
        `${label} cacheKey "${cacheKey}" must include both atmospheric fog and emissive altitude fog`,
      );

      const shader = {
        uniforms: {},
        vertexShader: THREE.ShaderLib[shaderLibKey].vertexShader,
        fragmentShader: THREE.ShaderLib[shaderLibKey].fragmentShader,
      };
      mat.onBeforeCompile(shader, null);
      assert.equal(
        shader.uniforms.uAltitudeFogStrength,
        sharedAltitudeUniform,
        `${label} must bind the shared altitudeFogStrengthUniform`,
      );
      assert.ok(
        shader.fragmentShader.includes('atmosFogColor'),
        `${label} fragment shader must include atmospheric fog`,
      );
      assert.ok(
        shader.fragmentShader.includes('uAltitudeFogStrength') &&
          shader.fragmentShader.includes('cocoDensityScale'),
        `${label} fragment shader must fold altitude fog into atmospheric fog`,
      );
    }

    // Direct dithering registration toggles both candle materials when bloom is disabled/enabled
    setDirectDitheringEnabled(true);
    assert.equal(bodyMaterial.dithering, true, 'bodyMaterial must enable dithering when bloom off');
    assert.equal(
      flameMaterial.dithering,
      true,
      'flameMaterial must enable dithering when bloom off',
    );
    setDirectDitheringEnabled(false);
    assert.equal(
      bodyMaterial.dithering,
      false,
      'bodyMaterial must disable dithering when bloom on',
    );
    assert.equal(
      flameMaterial.dithering,
      false,
      'flameMaterial must disable dithering when bloom on',
    );

    // Sparkle Points keep additive glow behavior untouched
    assert.equal(sparkleMaterial.blending, THREE.AdditiveBlending);
    assert.equal(sparkleMaterial.userData?.atmosphericFogApplied, undefined);
    assert.equal(sparkleMaterial.userData?.altitudeFogShaderApplied, undefined);
  } finally {
    setDirectDitheringEnabled(prevDither);
    runtime.dispose();
  }
});
