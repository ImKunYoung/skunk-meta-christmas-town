import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import * as THREE from 'three';
import {
  deriveGothicColliders,
  GOTHIC_CLEARANCE,
  GOTHIC_MODULE_KINDS,
} from '../shared/gothic-colliders.js';
import * as serverNav from '../shared/navigation.js';
import { createNavigation, resolveSlidingStep } from '../shared/navigation-core.js';
import { clearGothicCastleCorridor } from '../src/city-batching.js';
import {
  buildGothicCastleModules,
  buildGothicCastleRuntime,
  createGothicCastleRegistry,
  GOTHIC_DRAW_CALL_CEILING,
  GOTHIC_LOD_HYSTERESIS,
  GOTHIC_MATERIAL_CEILING,
  GOTHIC_MAX_CHUNKS,
  GOTHIC_SPATIAL_CELL_SIZE,
  GOTHIC_TRIANGLE_CEILING,
} from '../src/gothic-castle-modules.js';
import { GRAPHICS_PRESETS } from '../src/graphics.js';
import { validateGothicModule, validateGothicModules } from './helpers/collider-validators.js';

function createSampleCastleDistrict() {
  return [
    {
      id: 'castle-entry-arch',
      kind: 'pointed-archway',
      x: 0,
      north: 0,
      floor: 0,
      openingWidth: 3.4,
      height: 5.0,
      depth: 2.0,
    },
    {
      id: 'castle-ribbed-viaduct',
      kind: 'ribbed-corridor',
      x: 0,
      north: 7.0,
      floor: 0,
      width: 4.4,
      length: 12.0,
      height: 4.8,
      glassColor: '#d9487b',
    },
    {
      id: 'castle-grand-stair',
      kind: 'gothic-staircase',
      x: 0,
      north: 18.2,
      floor: 0,
      width: 2.8,
      run: 7.2,
      rise: 3.6,
      landingDepth: 1.6,
    },
    {
      id: 'castle-upper-balcony',
      kind: 'gothic-balcony',
      x: 0,
      north: 24.8,
      floor: 3.6,
      width: 5.4,
      depth: 2.8,
    },
    {
      id: 'castle-west-turret',
      kind: 'conical-turret',
      x: -10,
      north: 20,
      floor: 0,
      radius: 2.8,
      shaftHeight: 7.2,
      spireHeight: 5.4,
      entrySide: 'south',
    },
    {
      id: 'castle-rampart-wall',
      kind: 'crenellated-parapet',
      x: 12,
      north: 20,
      floor: 3.6,
      length: 10.0,
      height: 1.5,
      walkwayWidth: 2.4,
    },
    {
      id: 'castle-rose-window',
      kind: 'stained-glass-window',
      x: 10,
      north: 8,
      floor: 0,
      width: 2.6,
      height: 4.4,
      glassColor: '#d9487b',
      secondaryColor: '#5c8cff',
    },
    {
      id: 'castle-clock-tower',
      kind: 'clock-astronomy-tower',
      x: 0,
      north: 36,
      floor: 0,
      width: 6.4,
      shaftHeight: 10.8,
      entrySide: 'south',
    },
    {
      id: 'castle-arched-viaduct',
      kind: 'arched-viaduct',
      x: 0,
      north: -30,
      floor: 0,
      width: 6.8,
      length: 42,
      pierBase: -20.25,
      archBays: 3,
    },
    {
      id: 'castle-courtyard-plaza',
      kind: 'castle-courtyard',
      x: 0,
      north: 56,
      floor: 0,
      width: 24,
      depth: 20,
      pierBase: -20.25,
    },
    {
      id: 'castle-candlelit-nave',
      kind: 'candlelit-hall',
      x: 0,
      north: 78,
      floor: 0,
      width: 10,
      length: 20,
      height: 8,
      pierBase: -20.25,
    },
  ];
}

function countGroupTriangles(group) {
  let tris = 0;
  group.traverse((obj) => {
    if (obj.isBatchedMesh) {
      for (let i = 0; i < obj.instanceCount; i++) {
        const range = obj.getGeometryRangeAt(obj.getGeometryIdAt(i));
        if (range) tris += range.count / 3;
      }
    } else if (obj.isInstancedMesh) {
      const geo = obj.geometry;
      const perInst = geo.index ? geo.index.count / 3 : geo.attributes.position.count / 3;
      tris += perInst * obj.count;
    } else if (obj.isMesh && obj.geometry) {
      const geo = obj.geometry;
      tris += geo.index ? geo.index.count / 3 : geo.attributes.position.count / 3;
    }
  });
  return tris;
}

test('shared/gothic-colliders.js has zero Three.js dependencies and registers all 11 Gothic kinds', () => {
  const source = readFileSync(new URL('../shared/gothic-colliders.js', import.meta.url), 'utf8');
  assert.equal(
    /from\s+['"]three['"]|import\s+\*\s+as\s+THREE/.test(source),
    false,
    'shared/gothic-colliders.js must not import Three.js',
  );
  assert.equal(GOTHIC_MODULE_KINDS.length, 11);
  const registry = createGothicCastleRegistry();
  for (const kind of GOTHIC_MODULE_KINDS) {
    assert.ok(registry.get(kind), `expected visual builder for Gothic kind "${kind}"`);
  }
});

test('validateGothicModule and validateGothicModules accept valid definitions and reject unknown kinds or clearance violations', () => {
  const sample = createSampleCastleDistrict();
  const result = validateGothicModules(sample);
  assert.equal(
    result.valid,
    true,
    `expected valid sample district, got: ${result.errors.join('; ')}`,
  );
  assert.deepEqual(result.errors, []);

  // Reject unknown kind
  const unknownErrors = validateGothicModule({
    id: 'bad-1',
    kind: 'crystal-spire',
    x: 0,
    north: 0,
  });
  assert.ok(
    unknownErrors.some((e) => e.includes('unsupported kind')),
    `expected unsupported kind error, got: ${unknownErrors.join('; ')}`,
  );

  // Reject missing id and non-finite coordinates
  const coordErrors = validateGothicModule({ id: '', kind: 'pointed-archway', x: Number.NaN });
  assert.ok(coordErrors.length >= 2);

  // Reject player-scale clearance violations
  const narrowArch = validateGothicModule({
    id: 'narrow-arch',
    kind: 'pointed-archway',
    openingWidth: GOTHIC_CLEARANCE.MIN_ARCH_WIDTH - 0.5,
  });
  assert.ok(narrowArch.some((e) => e.includes('openingWidth')));

  const steepStair = validateGothicModule({
    id: 'steep-stair',
    kind: 'gothic-staircase',
    run: 2.0,
    rise: 4.0,
  });
  assert.ok(steepStair.some((e) => e.includes('stair slope')));

  // Reject duplicate IDs
  const dupResult = validateGothicModules([sample[0], { ...sample[0] }]);
  assert.equal(dupResult.valid, false);
  assert.ok(dupResult.errors.some((e) => e.includes('duplicate gothic module id')));
});

test('buildGothicCastleModules builds all 8 primitive categories into pooled BatchedMesh buckets within isolated ceilings', () => {
  const scene = new THREE.Scene();
  const defs = createSampleCastleDistrict();
  const built = buildGothicCastleModules(scene, defs);

  const stats = built.getStats();
  assert.equal(stats.modules, 11);
  assert.ok(
    stats.totalInstances >= 80,
    `expected rich instanced Gothic parts, got ${stats.totalInstances}`,
  );
  assert.ok(
    stats.sharedMaterials > 0 && stats.sharedMaterials <= GOTHIC_MATERIAL_CEILING,
    `expected Gothic shared materials in (0, ${GOTHIC_MATERIAL_CEILING}], got ${stats.sharedMaterials}`,
  );
  assert.ok(
    stats.drawCalls > 0 && stats.drawCalls <= GOTHIC_DRAW_CALL_CEILING,
    `expected Gothic draw calls in (0, ${GOTHIC_DRAW_CALL_CEILING}], got ${stats.drawCalls}`,
  );
  assert.ok(
    stats.triangles > 0 && stats.triangles <= GOTHIC_TRIANGLE_CEILING,
    `expected Gothic triangles in (0, ${GOTHIC_TRIANGLE_CEILING}], got ${stats.triangles}`,
  );
  assert.equal(
    stats.triangles,
    countGroupTriangles(built.group),
    'getStats().triangles must match actual BatchedMesh triangle count',
  );
  assert.ok(
    stats.visibleTriangles > 0 && stats.visibleTriangles < stats.triangles,
    'expected visible near triangles strictly below total (near + far) triangles',
  );
  assert.ok(
    stats.chunks > stats.drawCalls,
    'expected hidden far chunks in addition to near draw calls',
  );
  assert.equal(stats.nearChunks, stats.drawCalls);
  assert.equal(stats.farChunks, 0);
  assert.equal(stats.culledChunks, 0);

  // Verify every BatchedMesh uses MeshStandardMaterial with static flags and tight boundingSphere
  let batchedCount = 0;
  built.group.traverse((obj) => {
    if (obj.isBatchedMesh) {
      batchedCount += 1;
      assert.ok(obj.material instanceof THREE.MeshStandardMaterial);
      assert.equal(obj.matrixAutoUpdate, false);
      assert.equal(obj.frustumCulled, true);
      assert.equal(obj.perObjectFrustumCulled, false);
      assert.ok(obj.boundingSphere && obj.boundingSphere.radius > 0);
    }
  });
  assert.equal(batchedCount, stats.chunks);

  // Duplicate mount is a no-op
  assert.equal(built.mount(defs), 11);

  // Distance culling via updateLod hides distant chunks and restores them when camera approaches
  built.updateLod(new THREE.Vector3(2000, 0, -2000), 'low');
  const culledStats = built.getStats();
  assert.equal(culledStats.drawCalls, 0);
  assert.equal(culledStats.culledChunks, culledStats.chunks);
  assert.equal(culledStats.visibleTriangles, 0);

  built.updateLod(new THREE.Vector3(0, 0, -10), 'high');
  const restoredStats = built.getStats();
  assert.equal(restoredStats.drawCalls, stats.drawCalls);
  assert.equal(restoredStats.culledChunks, 0);
  assert.equal(restoredStats.visibleTriangles, stats.visibleTriangles);

  // Clean disposal resets all stats and detaches group
  built.dispose();
  const disposedStats = built.getStats();
  assert.equal(disposedStats.modules, 0);
  assert.equal(disposedStats.drawCalls, 0);
  assert.equal(disposedStats.totalInstances, 0);
  assert.equal(disposedStats.triangles, 0);
  assert.equal(disposedStats.visibleTriangles, 0);
  assert.equal(disposedStats.sharedGeometries, 0);
  assert.equal(disposedStats.sharedMaterials, 0);
  assert.equal(disposedStats.chunks, 0);
  assert.equal(scene.children.includes(built.group), false);
});

test('deriveGothicColliders emits boxes, obbs, circles, walks, and sloped quads aligned with visual geometry', () => {
  const rotatedArch = {
    id: 'rotated-arch',
    kind: 'pointed-archway',
    x: 30,
    north: 40,
    floor: 2.0,
    yaw: Math.PI / 6,
    openingWidth: 3.2,
  };
  const defs = [...createSampleCastleDistrict(), rotatedArch];
  const derived = deriveGothicColliders(defs);

  assert.ok(derived.boxes.length > 0, 'expected axis-aligned obstacle boxes');
  assert.ok(derived.obbs.length > 0, 'expected rotated OBB obstacles');
  assert.ok(derived.circles.length > 0, 'expected turret cylindrical circles');
  assert.ok(derived.walks.length > 0, 'expected axis-aligned walkable decks');
  assert.ok(derived.quads.length > 0, 'expected sloped staircase and rotated walkable quads');

  // Visual-to-collider alignment: every derived box/circle/walk must lie inside the rendered group bounds
  const scene = new THREE.Scene();
  const built = buildGothicCastleModules(scene, defs);
  const worldBounds = new THREE.Box3();
  built.group.traverse((obj) => {
    if (obj.isBatchedMesh && obj.boundingBox) {
      worldBounds.union(obj.boundingBox);
    }
  });
  for (const box of derived.boxes) {
    assert.ok(box[0] >= worldBounds.min.x - 0.6 && box[1] <= worldBounds.max.x + 0.6);
    assert.ok(-box[3] >= worldBounds.min.z - 0.6 && -box[2] <= worldBounds.max.z + 0.6);
  }
  built.dispose();
});

test('shared/navigation-core.js indexes derived Gothic obstacles and walkable floors, balconies, tower decks, and staircases', () => {
  const gothicModules = createSampleCastleDistrict();
  const nav = createNavigation({
    walks: [],
    quads: [],
    boxes: [],
    obbs: [],
    circles: [],
    gothicModules,
  });

  // 1. Walk through pointed archway opening (clear) vs blocked by flanking piers
  assert.equal(nav.floorAt(0, 0, 0), 0);
  assert.equal(
    nav.canStand(0, 0, 0),
    true,
    'player must stand cleanly inside pointed-archway opening',
  );
  assert.equal(nav.canStand(2.0, 0, 0), false, 'flanking archway pier must block player');

  // 2. Walk along ribbed corridor center vs blocked by side buttress walls
  assert.equal(nav.floorAt(0, 7.0, 0), 0);
  assert.equal(nav.canStand(0, 7.0, 0), true, 'player must walk along ribbed corridor floor');
  assert.equal(nav.canStand(2.4, 7.0, 0), false, 'ribbed corridor side wall must block player');

  // 3. Climb Gothic staircase (sloped quad from north=14.6 at floor=0 to north=21.8 at floor=3.6)
  const midStairFloor = nav.floorAt(0, 18.2, 1.8);
  assert.ok(
    Math.abs(midStairFloor - 1.8) < 1e-4,
    `expected mid-stair elevation 1.8m, got ${midStairFloor}`,
  );
  assert.equal(nav.canStand(0, 18.2, midStairFloor), true, 'player must stand on mid-staircase');
  assert.equal(nav.canStand(1.6, 18.2, midStairFloor), false, 'stair balustrade must block player');

  // Continuous upward traversal via moveFloor from corridor across staircase to upper balcony
  let curN = 13.5;
  let curF = 0;
  for (let step = 0; step < 30; step++) {
    const nextN = curN + 0.35;
    const nextF = nav.moveFloor(0, curN, 0, nextN, curF);
    assert.ok(
      nextF !== undefined,
      `expected continuous climb at step ${step} (north=${nextN.toFixed(2)}, from floor=${curF.toFixed(2)})`,
    );
    curN = nextN;
    curF = nextF;
  }
  assert.ok(
    Math.abs(curF - 3.6) < 0.05,
    `expected player to reach upper balcony floor 3.6m, ended at ${curF}`,
  );

  // 4. Stand on elevated balcony and verify front parapet blocks falling off
  assert.equal(nav.floorAt(0, 24.8, 3.6), 3.6);
  assert.equal(nav.canStand(0, 24.8, 3.6), true, 'player must stand on elevated balcony');
  assert.equal(nav.canStand(0, 26.3, 3.6), false, 'balcony front railing must block player');

  // 5. Stand on elevated conical turret observation deck (deckFloor = 7.2) while shaft blocks below
  assert.equal(nav.canStand(-10, 20, 0), false, 'turret shaft must block ground-level entry');
  assert.equal(nav.floorAt(-10, 20, 7.2), 7.2);
  assert.equal(nav.canStand(-10, 20, 7.2), true, 'player must stand on turret observation deck');
  assert.equal(
    nav.canStand(-10, 20 + 2.8 * 0.96, 7.2),
    false,
    'turret north battlement at radius * 0.96 must block player',
  );
  assert.equal(
    nav.canStand(-10, 22.1, 7.2),
    true,
    'turret deck inboard of visual battlements must be walkable',
  );
  const turretPostOffset = 2.8 * 0.86 * 0.7;
  for (const sx of [-1, 1]) {
    for (const sn of [-1, 1]) {
      assert.equal(
        nav.canStand(-10 + sx * turretPostOffset, 20 + sn * turretPostOffset, 7.2),
        false,
        `turret canopy post (${sx}, ${sn}) must block player`,
      );
    }
  }

  // 6. Stand on elevated clock & astronomy tower deck (deckFloor = 10.8) while base blocks below
  assert.equal(nav.canStand(0, 36, 0), false, 'clock tower base must block ground-level entry');
  assert.equal(nav.floorAt(0, 36, 10.8), 10.8);
  assert.equal(nav.canStand(0, 36, 10.8), true, 'player must stand on astronomy observatory deck');
  assert.equal(
    nav.canStand(0, 39.0, 10.8),
    false,
    'observatory deck north parapet must block player',
  );

  // 7. Walk on crenellated parapet rampart ledge while parapet wall blocks outer edge
  assert.equal(nav.floorAt(12, 18.5, 3.6), 3.6);
  assert.equal(nav.canStand(12, 18.5, 3.6), true, 'player must walk behind crenellated parapet');
  assert.equal(nav.canStand(12, 20.0, 3.6), false, 'crenellated parapet wall must block player');
});

test('tower observation decks support flush-docked staircase entry, aligned turret battlements/posts, rotations, and entrySide edge cases', () => {
  const stepWalk = (nav, x0, n0, x1, n1, startFloor, label) => {
    const dist = Math.hypot(x1 - x0, n1 - n0);
    const steps = Math.max(1, Math.ceil(dist / 0.25));
    let cx = x0;
    let cn = n0;
    let cf = startFloor;
    for (let i = 1; i <= steps; i++) {
      const nx = x0 + ((x1 - x0) * i) / steps;
      const nn = n0 + ((n1 - n0) * i) / steps;
      const nf = nav.moveFloor(cx, cn, nx, nn, cf);
      assert.ok(
        nf !== undefined,
        `expected unobstructed flush traversal on "${label}" at (${nx.toFixed(2)}, ${nn.toFixed(2)}, floor=${cf.toFixed(2)})`,
      );
      cx = nx;
      cn = nn;
      cf = nf;
    }
    return cf;
  };

  // 1. Flush-docked staircases onto clock-astronomy-tower (outer south face at n = 32.8)
  //    and conical-turret (outer south face at n = 17.2).
  const flushNav = createNavigation({
    walks: [],
    quads: [],
    boxes: [],
    obbs: [],
    circles: [],
    gothicModules: [
      {
        id: 'clock-stair',
        kind: 'gothic-staircase',
        x: 0,
        north: 27.6,
        floor: 7.2,
        width: 2.6,
        run: 7.2,
        rise: 3.6,
        landingDepth: 1.6,
      },
      {
        id: 'clock-tower',
        kind: 'clock-astronomy-tower',
        x: 0,
        north: 36,
        floor: 0,
        width: 6.4,
        shaftHeight: 10.8,
        entrySide: 'south',
      },
      {
        id: 'turret-stair',
        kind: 'gothic-staircase',
        x: -10,
        north: 12.0,
        floor: 3.6,
        width: 2.4,
        run: 7.2,
        rise: 3.6,
        landingDepth: 1.6,
      },
      {
        id: 'turret-tower',
        kind: 'conical-turret',
        x: -10,
        north: 20,
        floor: 0,
        radius: 2.8,
        shaftHeight: 7.2,
        entrySide: 'south',
      },
    ],
  });

  const clockFloor = stepWalk(flushNav, 0, 31.5, 0, 36.0, 10.8, 'clock-tower south flush entry');
  assert.equal(clockFloor, 10.8);
  assert.equal(flushNav.canStand(2.94, 33.5, 10.8), false, 'clock tower east parapet must block');
  assert.equal(flushNav.canStand(-2.94, 33.5, 10.8), false, 'clock tower west parapet must block');
  assert.equal(flushNav.canStand(0, 38.94, 10.8), false, 'clock tower north parapet must block');

  const turretFloor = stepWalk(
    flushNav,
    -10,
    16.0,
    -10,
    20.0,
    7.2,
    'conical-turret south flush entry',
  );
  assert.equal(turretFloor, 7.2);
  const battlementR = 2.8 * 0.96;
  assert.equal(
    flushNav.canStand(-10, 20 + battlementR, 7.2),
    false,
    'turret north battlement must block',
  );
  assert.equal(
    flushNav.canStand(-10 + battlementR, 20, 7.2),
    false,
    'turret east battlement must block',
  );
  assert.equal(
    flushNav.canStand(-10 - battlementR, 20, 7.2),
    false,
    'turret west battlement must block',
  );
  const postCoord = 2.8 * 0.86 * 0.7;
  for (const sx of [-1, 1]) {
    for (const sn of [-1, 1]) {
      assert.equal(
        flushNav.canStand(-10 + sx * postCoord, 20 + sn * postCoord, 7.2),
        false,
        `turret canopy post (${sx}, ${sn}) must block`,
      );
    }
  }

  // 2. Alternate entrySide values (north, south, east, west) on both towers.
  const sideConfigs = [
    { side: 'south', dx: 0, dn: -1, stairYaw: 0 },
    { side: 'north', dx: 0, dn: 1, stairYaw: Math.PI },
    { side: 'east', dx: 1, dn: 0, stairYaw: Math.PI / 2 },
    { side: 'west', dx: -1, dn: 0, stairYaw: -Math.PI / 2 },
  ];
  for (const { side, dx, dn, stairYaw } of sideConfigs) {
    const outerHalfClock = 3.2;
    const outerRTurret = 2.8;
    const sideNav = createNavigation({
      walks: [],
      quads: [],
      boxes: [],
      obbs: [],
      circles: [],
      gothicModules: [
        {
          id: `clock-${side}`,
          kind: 'clock-astronomy-tower',
          x: 0,
          north: 0,
          floor: 0,
          width: 6.4,
          shaftHeight: 6.0,
          entrySide: side,
        },
        {
          id: `clock-stair-${side}`,
          kind: 'gothic-staircase',
          x: dx * (outerHalfClock + 4.4),
          north: dn * (outerHalfClock + 4.4),
          floor: 3.0,
          yaw: stairYaw,
          width: 2.4,
          run: 6.0,
          rise: 3.0,
          landingDepth: 1.4,
        },
        {
          id: `turret-${side}`,
          kind: 'conical-turret',
          x: 30,
          north: 0,
          floor: 0,
          radius: outerRTurret,
          shaftHeight: 6.0,
          entrySide: side,
        },
        {
          id: `turret-stair-${side}`,
          kind: 'gothic-staircase',
          x: 30 + dx * (outerRTurret + 4.4),
          north: dn * (outerRTurret + 4.4),
          floor: 3.0,
          yaw: stairYaw,
          width: 2.4,
          run: 6.0,
          rise: 3.0,
          landingDepth: 1.4,
        },
      ],
    });

    stepWalk(
      sideNav,
      dx * (outerHalfClock + 1.0),
      dn * (outerHalfClock + 1.0),
      0,
      0,
      6.0,
      `clock-tower ${side} entry`,
    );
    assert.equal(
      sideNav.canStand(-dx * 2.94, -dn * 2.94, 6.0),
      false,
      `clock-tower opposite parapet must block for entrySide=${side}`,
    );

    stepWalk(
      sideNav,
      30 + dx * (outerRTurret + 1.0),
      dn * (outerRTurret + 1.0),
      30,
      0,
      6.0,
      `conical-turret ${side} entry`,
    );
    assert.equal(
      sideNav.canStand(30 - dx * (outerRTurret * 0.96), -dn * (outerRTurret * 0.96), 6.0),
      false,
      `conical-turret opposite battlement must block for entrySide=${side}`,
    );
  }

  // 3. Non-zero yaw rotation (Math.PI / 4) transforms entry apron, parapets, and turret posts without axis swaps.
  const rotYaw = Math.PI / 4;
  const cosY = Math.cos(rotYaw);
  const sinY = Math.sin(rotYaw);
  const toWorld = (cx, cn, lx, ln) => [cx + lx * cosY - ln * sinY, cn + lx * sinY + ln * cosY];
  const [rotClockStairX, rotClockStairN] = toWorld(0, 0, 0, -(3.2 + 4.4));
  const [rotTurretStairX, rotTurretStairN] = toWorld(30, 0, 0, -(2.8 + 4.4));

  const rotNav = createNavigation({
    walks: [],
    quads: [],
    boxes: [],
    obbs: [],
    circles: [],
    gothicModules: [
      {
        id: 'rot-clock',
        kind: 'clock-astronomy-tower',
        x: 0,
        north: 0,
        floor: 0,
        yaw: rotYaw,
        width: 6.4,
        shaftHeight: 6.0,
        entrySide: 'south',
      },
      {
        id: 'rot-clock-stair',
        kind: 'gothic-staircase',
        x: rotClockStairX,
        north: rotClockStairN,
        floor: 3.0,
        yaw: rotYaw,
        width: 2.4,
        run: 6.0,
        rise: 3.0,
        landingDepth: 1.4,
      },
      {
        id: 'rot-turret',
        kind: 'conical-turret',
        x: 30,
        north: 0,
        floor: 0,
        yaw: rotYaw,
        radius: 2.8,
        shaftHeight: 6.0,
        entrySide: 'south',
      },
      {
        id: 'rot-turret-stair',
        kind: 'gothic-staircase',
        x: rotTurretStairX,
        north: rotTurretStairN,
        floor: 3.0,
        yaw: rotYaw,
        width: 2.4,
        run: 6.0,
        rise: 3.0,
        landingDepth: 1.4,
      },
    ],
  });

  const [rcStartX, rcStartN] = toWorld(0, 0, 0, -4.2);
  stepWalk(rotNav, rcStartX, rcStartN, 0, 0, 6.0, 'rotated clock-tower flush entry');
  const [rtStartX, rtStartN] = toWorld(30, 0, 0, -3.8);
  stepWalk(rotNav, rtStartX, rtStartN, 30, 0, 6.0, 'rotated conical-turret flush entry');
  for (const sx of [-1, 1]) {
    for (const sn of [-1, 1]) {
      const [px, pn] = toWorld(30, 0, sx * postCoord, sn * postCoord);
      assert.equal(
        rotNav.canStand(px, pn, 6.0),
        false,
        `rotated turret canopy post (${sx}, ${sn}) must block`,
      );
    }
  }

  // 4. Edge cases: entrySide 'none' / unrecognized closes all four parapets with no extended apron;
  //    walkableDeck === false or radius < 1.8 skips deck, parapet, and post colliders.
  for (const closedSide of ['none', 'diagonal']) {
    const closedClock = deriveGothicColliders([
      {
        id: `closed-clock-${closedSide}`,
        kind: 'clock-astronomy-tower',
        x: 0,
        north: 0,
        width: 6.4,
        shaftHeight: 6.0,
        entrySide: closedSide,
      },
    ]);
    assert.equal(closedClock.boxes.length, 5, '1 lower shaft + 4 closed parapets');
    assert.deepEqual(closedClock.walks[0].slice(1, 5), [-2.68, 2.68, -2.68, 2.68]);

    const closedTurret = deriveGothicColliders([
      {
        id: `closed-turret-${closedSide}`,
        kind: 'conical-turret',
        x: 0,
        north: 0,
        radius: 2.8,
        shaftHeight: 6.0,
        entrySide: closedSide,
      },
    ]);
    assert.equal(closedTurret.boxes.length, 4, '4 canopy posts');
    assert.equal(closedTurret.obbs.length, 8, '8 closed octagonal parapets');
    assert.equal(closedTurret.quads.length, 4, '4 inscribed octagonal deck quads');
    const expectedInnerApothem =
      2.8 * 0.96 * Math.cos(Math.PI / 8) - GOTHIC_CLEARANCE.PARAPET_THICKNESS * 0.5;
    for (const q of closedTurret.quads) {
      for (let vi = 1; vi <= 7; vi += 2) {
        const vx = q[vi];
        const vn = q[vi + 1];
        for (let fi = 0; fi < 8; fi++) {
          const fa = ((fi + 0.5) * Math.PI * 2) / 8;
          const proj = vx * Math.sin(fa) + vn * Math.cos(fa);
          assert.ok(
            proj <= expectedInnerApothem + 1e-6,
            `closed turret deck quad vertex (${vx.toFixed(3)}, ${vn.toFixed(3)}) must stay inside innerApothem`,
          );
        }
      }
    }
  }

  const nonWalkableTurret = deriveGothicColliders([
    {
      id: 'non-walkable-turret',
      kind: 'conical-turret',
      x: 0,
      north: 0,
      radius: 2.8,
      shaftHeight: 6.0,
      walkableDeck: false,
    },
  ]);
  assert.equal(nonWalkableTurret.circles.length, 1);
  assert.equal(nonWalkableTurret.walks.length, 0);
  assert.equal(nonWalkableTurret.quads.length, 0);
  assert.equal(nonWalkableTurret.boxes.length, 0);
  assert.equal(nonWalkableTurret.obbs.length, 0);

  const smallTurret = deriveGothicColliders([
    {
      id: 'small-turret',
      kind: 'conical-turret',
      x: 0,
      north: 0,
      radius: 1.5,
      shaftHeight: 6.0,
    },
  ]);
  assert.equal(smallTurret.circles.length, 1);
  assert.equal(smallTurret.walks.length, 0);
  assert.equal(smallTurret.quads.length, 0);
  assert.equal(smallTurret.boxes.length, 0);
  assert.equal(smallTurret.obbs.length, 0);
});

test('src/world.js lazily mounts gothic-castle-modules via createSingleFlightLoader with disposal and telemetry', () => {
  const worldSrc = readFileSync(new URL('../src/world.js', import.meta.url), 'utf8');
  assert.ok(
    worldSrc.includes('const ensureGothicCastle = createSingleFlightLoader('),
    'src/world.js must mount gothic-castle-modules via createSingleFlightLoader',
  );
  assert.ok(
    worldSrc.includes("import('./gothic-castle-modules.js')"),
    'src/world.js must dynamically import ./gothic-castle-modules.js',
  );
  assert.ok(
    worldSrc.includes('getGothicCastleStats()'),
    'src/world.js must expose getGothicCastleStats() telemetry',
  );
  assert.ok(
    worldSrc.includes('gothicCastle?.dispose()'),
    'src/world.js must dispose gothicCastle cleanly on world teardown',
  );
});

test('src/world.js and src/main.js wire syncGothicCastle after loadDistrictNav()', () => {
  const worldSrc = readFileSync(new URL('../src/world.js', import.meta.url), 'utf8');
  const mainSrc = readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');

  assert.ok(
    worldSrc.includes('syncGothicCastle(defs = gothicModuleDefs)'),
    'src/world.js must expose syncGothicCastle(defs = gothicModuleDefs)',
  );

  const hudSessionMatch = mainSrc.match(
    /const ensureHudSession = createSingleFlightLoader\([\s\S]*?createHudSession\(/,
  );
  assert.ok(hudSessionMatch, 'expected ensureHudSession in src/main.js');
  assert.ok(
    hudSessionMatch[0].includes('world?.syncGothicCastle?.()'),
    'ensureHudSession() must call world?.syncGothicCastle?.() before createHudSession()',
  );

  const inviteMatch = mainSrc.match(/function preloadInviteNav\(\)\s*\{[\s\S]*?\n\}/);
  assert.ok(inviteMatch, 'expected preloadInviteNav() in src/main.js');
  assert.ok(
    inviteMatch[0].includes('world?.syncGothicCastle?.()'),
    'preloadInviteNav() must call world?.syncGothicCastle?.() after loadDistrictNav()',
  );
});

test('mount(defs) deduplicates by builtIds so repeated calls keep module and instance counts unchanged', () => {
  const scene = new THREE.Scene();
  const defs = createSampleCastleDistrict();
  const built = buildGothicCastleModules(scene, []);
  try {
    const firstCount = built.mount(defs);
    const firstStats = built.getStats();
    assert.equal(firstCount, defs.length);
    assert.equal(firstStats.modules, defs.length);
    assert.ok(firstStats.totalInstances > 0, 'expected instances after initial mount');

    const secondCount = built.mount(defs);
    const secondStats = built.getStats();
    assert.equal(secondCount, firstCount);
    assert.equal(secondStats.modules, firstStats.modules);
    assert.equal(secondStats.totalInstances, firstStats.totalInstances);
    assert.equal(secondStats.drawCalls, firstStats.drawCalls);
    assert.equal(secondStats.triangles, firstStats.triangles);
  } finally {
    built.dispose();
  }
});

test('live shared/district.json Gothic castle & viaduct provide continuous multi-level navigation north of Mirador de las Estrellas with client/server parity', () => {
  const district = JSON.parse(
    readFileSync(new URL('../shared/district.json', import.meta.url), 'utf8'),
  );
  assert.ok(
    Array.isArray(district.gothicModules) && district.gothicModules.length >= 15,
    'shared/district.json must populate the northern Gothic castle & viaduct district',
  );
  const validation = validateGothicModules(district.gothicModules);
  assert.equal(
    validation.valid,
    true,
    `live district gothicModules must be valid, got: ${validation.errors.join('; ')}`,
  );

  // Measure walkable area strictly north of Mirador de las Estrellas (north > 490 m).
  const derived = deriveGothicColliders(district.gothicModules);
  let northWalkArea = 0;
  for (const w of derived.walks) {
    if (w[4] > 490) {
      northWalkArea += (w[2] - w[1]) * (w[4] - Math.max(490, w[3]));
    }
  }
  assert.ok(
    northWalkArea > 1_500,
    `expected substantial Gothic walkable area north of 490m, got ${northWalkArea.toFixed(1)} m²`,
  );
  assert.ok(derived.quads.length >= 3, 'expected sloped Gothic staircases in derived quads');

  // Verify continuous multi-level walk from Mirador de las Estrellas -> Viaduct -> Courtyard -> Candlelit Hall -> Level 2 -> Balconies -> Clock Tower.
  const walkSegment = (x0, n0, x1, n1, startFloor, label) => {
    const steps = Math.max(1, Math.ceil(Math.hypot(x1 - x0, n1 - n0) / 0.35));
    let cx = x0;
    let cn = n0;
    let cf = startFloor;
    for (let i = 1; i <= steps; i++) {
      const nx = x0 + ((x1 - x0) * i) / steps;
      const nn = n0 + ((n1 - n0) * i) / steps;
      const nf = serverNav.moveFloor(cx, cn, nx, nn, cf);
      assert.ok(
        nf !== undefined,
        `expected unobstructed movement on "${label}" at (${nx.toFixed(2)}, ${nn.toFixed(2)}, floor=${cf.toFixed(2)})`,
      );
      cx = nx;
      cn = nn;
      cf = nf;
    }
    return cf;
  };

  let f = walkSegment(0, 474, 0, 604, 18.9, 'Mirador -> Viaduct -> Courtyard -> Candlelit Hall');
  assert.ok(Math.abs(f - 18.9) < 0.05);
  f = walkSegment(0, 566, -13.5, 566, 18.9, 'Courtyard -> West Stair');
  f = walkSegment(-13.5, 566, -13.5, 608.1, f, 'West Stair -> West Gallery -> North Rampart');
  assert.ok(Math.abs(f - 23.7) < 0.05);
  f = walkSegment(-13.5, 608.1, -17.0, 608.1, f, 'North Rampart -> West Balcony');
  f = walkSegment(-17.0, 608.1, 0, 608.1, f, 'West Balcony -> Tower Stair Base');
  f = walkSegment(0, 608.1, 0, 625.0, f, 'Tower Stair -> Clock & Astronomy Observatory Deck');
  assert.ok(Math.abs(f - 29.7) < 0.05);
  f = walkSegment(0, 608.1, 17.0, 608.1, 23.7, 'Tower Stair Base -> East Balcony');
  f = walkSegment(13.5, 608.1, 13.5, 566, 23.7, 'East Gallery -> East Stair -> Courtyard');
  assert.ok(Math.abs(f - 18.9) < 0.05);

  // Client vs server navigation parity across every viaduct and castle surface.
  const clientNav = createNavigation(district);
  const probePoints = [
    [0, 490.0, 18.9],
    [0, 518.0, 18.9],
    [3.8, 518.0, 18.9],
    [0, 547.0, 18.9],
    [0, 563.0, 18.9],
    [0, 595.0, 18.9],
    [-13.5, 584.8, 21.3],
    [-13.5, 599.2, 23.7],
    [-17.0, 608.1, 23.7],
    [17.0, 608.1, 23.7],
    [0, 613.5, 26.7],
    [0, 625.0, 29.7],
    [0, 630.5, 29.7],
  ];
  for (const [px, pn, pf] of probePoints) {
    assert.equal(
      clientNav.floorAt(px, pn, pf),
      serverNav.floorAt(px, pn, pf),
      `floorAt mismatch at (${px}, ${pn}, ${pf})`,
    );
    assert.equal(
      clientNav.canStand(px, pn, pf),
      serverNav.canStand(px, pn, pf),
      `canStand mismatch at (${px}, ${pn}, ${pf})`,
    );
    const camClient = clientNav.clipCameraSegment(px, pn, pf + 1.6, px, pn - 3.2, pf + 2.1);
    const camServer = serverNav.clipCameraSegment(px, pn, pf + 1.6, px, pn - 3.2, pf + 2.1);
    assert.equal(camClient, camServer, `clipCameraSegment mismatch at (${px}, ${pn}, ${pf})`);
  }
});

test('all Gothic builders emit lightweight farInstances by default and omit them when farLod is false', () => {
  const registry = createGothicCastleRegistry();
  const defs = createSampleCastleDistrict();

  const geoPool = new Map();
  const matPool = new Map();
  const geometries = {
    get(key, factory) {
      if (!geoPool.has(key)) geoPool.set(key, factory());
      return geoPool.get(key);
    },
  };
  const materials = {
    get(key, opts) {
      if (!matPool.has(key)) matPool.set(key, new THREE.MeshStandardMaterial(opts));
      return matPool.get(key);
    },
  };

  try {
    for (const def of defs) {
      const builder = registry.get(def.kind);
      const built = builder(def, { geometries, materials });
      assert.ok(
        Array.isArray(built.farInstances) && built.farInstances.length > 0,
        `expected non-empty farInstances for ${def.kind}`,
      );
      assert.ok(
        built.farInstances.length < built.instances.length,
        `expected fewer farInstances (${built.farInstances.length}) than near instances (${built.instances.length}) for ${def.kind}`,
      );
      const disabledFar = builder({ ...def, farLod: false }, { geometries, materials });
      assert.equal(
        disabledFar.farInstances,
        undefined,
        `expected ${def.kind} with farLod: false to omit farInstances`,
      );
    }
    assert.ok(
      matPool.size <= GOTHIC_MATERIAL_CEILING,
      `expected shared materials <= ${GOTHIC_MATERIAL_CEILING}, got ${matPool.size}`,
    );
  } finally {
    for (const geo of geoPool.values()) geo.dispose();
    for (const mat of matPool.values()) mat.dispose();
  }
});

test('updateLod transitions Gothic modules near -> far -> culled -> near across low, medium, and high presets and keeps near-only cells culling at overlayCullDistance', () => {
  const scene = new THREE.Scene();
  const defs = createSampleCastleDistrict();
  const built = buildGothicCastleModules(scene, defs);

  try {
    // Compute world center and horizontal radius of the sample district.
    const bounds = new THREE.Box3();
    built.group.traverse((obj) => {
      if (obj.isBatchedMesh && obj.boundingBox) {
        bounds.union(obj.boundingBox);
      }
    });
    const centerX = (bounds.min.x + bounds.max.x) * 0.5;
    const centerZ = (bounds.min.z + bounds.max.z) * 0.5;
    const radiusXZ = Math.hypot(
      (bounds.max.x - bounds.min.x) * 0.5,
      (bounds.max.z - bounds.min.z) * 0.5,
    );

    built.updateLod(new THREE.Vector3(centerX, 5, centerZ), 'high');
    const nearStats = built.getStats();
    assert.ok(nearStats.nearChunks > 0);
    assert.equal(nearStats.farChunks, 0);
    assert.ok(nearStats.visibleTriangles > 0);
    assert.ok(nearStats.drawCalls <= GOTHIC_DRAW_CALL_CEILING);
    assert.ok(nearStats.sharedMaterials <= GOTHIC_MATERIAL_CEILING);

    // Explicitly verify 450m on low preset (past 360m overlayCullDistance, inside 720m drawDistance).
    built.updateLod(new THREE.Vector3(centerX, 5, centerZ + 450), 'low');
    const low450 = built.getStats();
    assert.ok(low450.farChunks > 0, 'expected farChunks > 0 at 450m on low preset');
    assert.equal(low450.nearChunks, 0, 'expected nearChunks === 0 at 450m on low preset');
    assert.ok(
      low450.visibleTriangles > 0 && low450.visibleTriangles < nearStats.visibleTriangles,
      `expected 0 < far visibleTriangles (${low450.visibleTriangles}) < near (${nearStats.visibleTriangles}) at 450m on low`,
    );
    assert.ok(low450.drawCalls <= GOTHIC_DRAW_CALL_CEILING);
    assert.ok(low450.sharedMaterials <= GOTHIC_MATERIAL_CEILING);

    // Test near -> far -> culled -> near across low, medium, and high presets.
    for (const presetName of ['low', 'medium', 'high']) {
      const preset = GRAPHICS_PRESETS[presetName];
      const midDist = (preset.overlayLodDistance + preset.drawDistance) * 0.5;
      const cullDist = preset.drawDistance + GOTHIC_LOD_HYSTERESIS + radiusXZ + 10;

      // Start in near state
      built.updateLod(new THREE.Vector3(centerX, 5, centerZ), presetName);
      const startNear = built.getStats();
      assert.ok(startNear.nearChunks > 0, `${presetName}: expected nearChunks > 0 close up`);
      assert.equal(startNear.farChunks, 0, `${presetName}: expected farChunks === 0 close up`);

      // Intermediate distance -> far silhouette
      built.updateLod(new THREE.Vector3(centerX, 5, centerZ + radiusXZ + midDist), presetName);
      const farState = built.getStats();
      assert.ok(farState.farChunks > 0, `${presetName}: expected farChunks > 0 at ${midDist}m`);
      assert.equal(
        farState.nearChunks,
        0,
        `${presetName}: expected nearChunks === 0 at ${midDist}m`,
      );
      assert.ok(
        farState.visibleTriangles > 0 && farState.visibleTriangles < startNear.visibleTriangles,
        `${presetName}: expected far triangles (${farState.visibleTriangles}) < near (${startNear.visibleTriangles})`,
      );
      assert.ok(farState.drawCalls <= GOTHIC_DRAW_CALL_CEILING);
      assert.ok(farState.sharedMaterials <= GOTHIC_MATERIAL_CEILING);

      // Beyond drawDistance + hysteresis -> culled
      built.updateLod(new THREE.Vector3(centerX, 5, centerZ + cullDist), presetName);
      const culled = built.getStats();
      assert.equal(culled.drawCalls, 0, `${presetName}: expected 0 drawCalls beyond drawDistance`);
      assert.equal(
        culled.visibleTriangles,
        0,
        `${presetName}: expected 0 visibleTriangles beyond drawDistance`,
      );
      assert.equal(culled.culledChunks, culled.chunks, `${presetName}: expected all chunks culled`);

      // Return to intermediate distance -> far restored
      built.updateLod(new THREE.Vector3(centerX, 5, centerZ + radiusXZ + midDist), presetName);
      const restoredFar = built.getStats();
      assert.ok(restoredFar.farChunks > 0, `${presetName}: expected farChunks restored`);
      assert.equal(restoredFar.nearChunks, 0);

      // Return close -> near restored
      built.updateLod(new THREE.Vector3(centerX, 5, centerZ), presetName);
      const restoredNear = built.getStats();
      assert.equal(restoredNear.nearChunks, startNear.nearChunks);
      assert.equal(restoredNear.farChunks, 0);
      assert.equal(restoredNear.visibleTriangles, startNear.visibleTriangles);
    }

    // Custom gothicFarCullDistance override takes precedence over drawDistance.
    built.updateLod(new THREE.Vector3(centerX, 5, centerZ + radiusXZ + 450), {
      preset: 'low',
      gothicFarCullDistance: 400,
    });
    assert.equal(built.getStats().drawCalls, 0, 'expected custom gothicFarCullDistance to cull');
  } finally {
    built.dispose();
  }

  // Near-only cell (modules with farLod: false) still culls early at overlayCullDistance.
  const propScene = new THREE.Scene();
  const propOnly = buildGothicCastleModules(propScene, [
    {
      id: 'isolated-stair',
      kind: 'gothic-staircase',
      x: 0,
      north: 0,
      floor: 0,
      width: 2.8,
      run: 7.2,
      rise: 3.6,
      landingDepth: 1.6,
      farLod: false,
    },
    {
      id: 'isolated-balcony',
      kind: 'gothic-balcony',
      x: 0,
      north: 6,
      floor: 3.6,
      width: 5.4,
      depth: 2.8,
      farLod: false,
    },
  ]);
  try {
    propOnly.updateLod(new THREE.Vector3(0, 0, 0), 'low');
    assert.ok(propOnly.getStats().nearChunks > 0);
    assert.equal(propOnly.getStats().farChunks, 0);

    // At 450m on low (> 360m overlayCullDistance, < 720m drawDistance), near-only cell culls early.
    propOnly.updateLod(new THREE.Vector3(0, 0, 450), 'low');
    const propCulled = propOnly.getStats();
    assert.equal(
      propCulled.drawCalls,
      0,
      'expected near-only cell to cull past overlayCullDistance',
    );
    assert.equal(propCulled.visibleTriangles, 0);
  } finally {
    propOnly.dispose();
  }
});

test('live Gothic castle chunks switch to far LOD silhouettes from southern plazas and stay visible past overlayCullDistance on low preset within budgets', () => {
  const district = JSON.parse(
    readFileSync(new URL('../shared/district.json', import.meta.url), 'utf8'),
  );
  const scene = new THREE.Scene();
  const built = buildGothicCastleModules(scene, district.gothicModules, undefined, {
    cellSize: 48,
  });
  try {
    built.updateLod(new THREE.Vector3(0, 18.9, -560), 'high');
    const nearStats = built.getStats();
    assert.ok(
      nearStats.chunks > 0 && nearStats.chunks <= GOTHIC_MAX_CHUNKS,
      `chunks (${nearStats.chunks}) must stay <= ${GOTHIC_MAX_CHUNKS}`,
    );
    assert.ok(nearStats.triangles > 0 && nearStats.triangles <= GOTHIC_TRIANGLE_CEILING);
    assert.ok(nearStats.drawCalls > 0 && nearStats.drawCalls <= GOTHIC_DRAW_CALL_CEILING);
    assert.ok(nearStats.sharedMaterials <= GOTHIC_MATERIAL_CEILING);
    assert.ok(nearStats.nearChunks > 0, 'expected near chunks active when standing inside castle');

    // From southern town plaza (north = 60m -> z = -60m, ~458-565m from castle):
    // high, medium, and low all keep distant castle silhouettes visible in far LOD.
    const plazaCam = new THREE.Vector3(0, 5, -60);
    built.updateLod(plazaCam, 'high');
    const highPlaza = built.getStats();
    assert.ok(highPlaza.farChunks > 0, 'expected far LOD tower silhouettes from plaza on high');
    assert.ok(highPlaza.visibleTriangles < nearStats.visibleTriangles);

    built.updateLod(plazaCam, 'medium');
    const medPlaza = built.getStats();
    assert.ok(medPlaza.farChunks > 0, 'expected far LOD silhouettes from plaza on medium');
    assert.ok(medPlaza.visibleTriangles <= highPlaza.visibleTriangles);

    built.updateLod(plazaCam, 'low');
    const lowPlaza = built.getStats();
    assert.ok(
      lowPlaza.farChunks > 0,
      'expected far LOD silhouettes to remain visible from southern plaza on low (past 360m overlayCullDistance)',
    );
    assert.equal(lowPlaza.nearChunks, 0, 'expected 0 near chunks from southern plaza on low');
    assert.ok(
      lowPlaza.visibleTriangles > 0 && lowPlaza.visibleTriangles < nearStats.visibleTriangles,
      'expected reduced far visible triangles from southern plaza on low',
    );
    assert.ok(lowPlaza.drawCalls <= GOTHIC_DRAW_CALL_CEILING);

    // Beyond low drawDistance (720m) + hysteresis, all chunks cull cleanly.
    built.updateLod(new THREE.Vector3(0, 5, 300), 'low');
    const lowCulled = built.getStats();
    assert.equal(lowCulled.drawCalls, 0, 'expected 0 castle draw calls beyond low drawDistance');
    assert.equal(lowCulled.visibleTriangles, 0);
    assert.equal(lowCulled.culledChunks, lowCulled.chunks);
  } finally {
    built.dispose();
  }
});

test('clearGothicCastleCorridor trims overlapping Mirador rails to +-3.88, preserves outer split nodes, closes flanking gaps, and removes blocking northern CocoSpires', () => {
  const makeRailNode = (tx, sx, localMinX, localMaxX) => {
    const group = new THREE.Group();
    group.position.set(tx, 18.899, -489.96);
    group.scale.set(sx, 1, 1);
    const geo = new THREE.BoxGeometry(localMaxX - localMinX, 0.96, 0.27);
    geo.translate((localMinX + localMaxX) * 0.5, 0.48, 0);
    group.add(new THREE.Mesh(geo, new THREE.MeshBasicMaterial()));
    return group;
  };

  // 1. Overlapping rail runs are trimmed to [-3.88, +3.88] with outer edges anchored, and central north spires are removed.
  const overlapCity = new THREE.Group();
  const westOverlap = makeRailNode(-16.7813, 1.3319, 0, 14.4); // worldX [-16.7813, +2.398]
  const eastOverlap = makeRailNode(2.3973, 1.3319, 0, 14.4); // worldX [+2.3973, +21.577]
  const blockingSpire = new THREE.Group();
  blockingSpire.position.set(26.3, -20, -542);
  const flankingSpire = new THREE.Group();
  flankingSpire.position.set(150, -20, -542);
  overlapCity.add(westOverlap, eastOverlap, blockingSpire, flankingSpire);

  const overlapRes = clearGothicCastleCorridor(overlapCity);
  assert.equal(overlapRes.trimmedRails, 2);
  assert.equal(overlapRes.clearedSpires, 1);
  const westOverlapBox = new THREE.Box3().setFromObject(westOverlap);
  const eastOverlapBox = new THREE.Box3().setFromObject(eastOverlap);
  assert.ok(
    Math.abs(westOverlapBox.max.x - -3.88) < 1e-3,
    `west overlapping rail must stop at x=-3.88, got ${westOverlapBox.max.x}`,
  );
  assert.ok(
    Math.abs(eastOverlapBox.min.x - 3.88) < 1e-3,
    `east overlapping rail must start at x=+3.88, got ${eastOverlapBox.min.x}`,
  );
  assert.equal(blockingSpire.parent, null, 'central north spire must be removed from the city');
  assert.equal(
    overlapCity.children.includes(blockingSpire),
    false,
    'central north spire must leave the scene graph',
  );
  assert.equal(flankingSpire.parent, overlapCity, 'outer flanking spire must remain attached');
  assert.equal(flankingSpire.visible, true, 'outer flanking spire must remain visible');

  // 2. Real ciudad.glb Mirador north railing layout (pre-split around +-4.62) plus continuous horizontal bar:
  //    outer split node (node 3280 / 3583) stays untouched, flanking 0.74 m gaps close to +-3.88,
  //    and horizontal rail bars split at |x| = 3.88.
  const glbCity = new THREE.Group();
  const nodeWestOuter = makeRailNode(-35.96, 1.332, -0.136, 12.735);
  const nodeWestSplit = makeRailNode(-16.785, 1.332, -0.136, 5.535); // former node 3280 / 3583
  const nodeWestFlank = makeRailNode(-7.197, 1.332, -0.136, 1.935); // former node 3281 / 3584
  const nodeEastFlank = makeRailNode(4.8, 1.332, -0.136, 12.735); // former node 3282 / 3585
  const nodeEastSplit = makeRailNode(23.975, 1.332, -0.136, 5.535);
  const nodeEastOuter = makeRailNode(33.563, 1.332, -0.136, 1.935);
  const railBarGeo = new THREE.BufferGeometry();
  railBarGeo.setAttribute(
    'position',
    new THREE.BufferAttribute(
      new Float32Array([
        -35.9, 19.8, -489.96, 35.9, 19.8, -489.96, 35.9, 19.9, -489.96, -35.9, 19.8, -489.96, 35.9,
        19.9, -489.96, -35.9, 19.9, -489.96,
      ]),
      3,
    ),
  );
  const consolidatedBars = new THREE.Mesh(railBarGeo, new THREE.MeshBasicMaterial());
  glbCity.add(
    nodeWestOuter,
    nodeWestSplit,
    nodeWestFlank,
    nodeEastFlank,
    nodeEastSplit,
    nodeEastOuter,
    consolidatedBars,
  );

  const westSplitScaleBefore = nodeWestSplit.scale.x;
  const westSplitPosBefore = nodeWestSplit.position.x;
  const westFlankMinBefore = new THREE.Box3().setFromObject(nodeWestFlank).min.x;
  const eastFlankMaxBefore = new THREE.Box3().setFromObject(nodeEastFlank).max.x;

  const glbRes = clearGothicCastleCorridor(glbCity);
  assert.equal(glbRes.trimmedRails, 2, 'only the two flanking rail runs should be adjusted');
  assert.equal(glbRes.splitRailTris, 2, 'continuous horizontal rail bar triangles must split');
  assert.equal(
    nodeWestSplit.scale.x,
    westSplitScaleBefore,
    'already-split node 3280/3583 must remain unscaled',
  );
  assert.equal(
    nodeWestSplit.position.x,
    westSplitPosBefore,
    'already-split node 3280/3583 must remain unshifted',
  );

  const westFlankBox = new THREE.Box3().setFromObject(nodeWestFlank);
  const eastFlankBox = new THREE.Box3().setFromObject(nodeEastFlank);
  assert.ok(
    Math.abs(westFlankBox.min.x - westFlankMinBefore) < 1e-3,
    'west flanking rail outer edge must stay anchored',
  );
  assert.ok(
    Math.abs(westFlankBox.max.x - -3.88) <= 0.05,
    `west flanking rail must meet viaduct parapet at x=-3.88, got ${westFlankBox.max.x}`,
  );
  assert.ok(
    Math.abs(eastFlankBox.max.x - eastFlankMaxBefore) < 1e-3,
    'east flanking rail outer edge must stay anchored',
  );
  assert.ok(
    Math.abs(eastFlankBox.min.x - 3.88) <= 0.05,
    `east flanking rail must meet viaduct parapet at x=+3.88, got ${eastFlankBox.min.x}`,
  );

  // Verify split horizontal rail bar vertices stop at +-3.88 with zero vertices inside (-3.88, +3.88).
  const splitPos = consolidatedBars.geometry.getAttribute('position');
  const xs = [];
  for (let i = 0; i < splitPos.count; i++) xs.push(splitPos.getX(i));
  assert.ok(
    xs.every((vx) => Math.abs(vx) >= 3.88 - 1e-4),
    'split horizontal rail bars must stay clear of (-3.88, +3.88)',
  );
  assert.ok(
    xs.some((vx) => Math.abs(vx - -3.88) < 1e-4) && xs.some((vx) => Math.abs(vx - 3.88) < 1e-4),
    'split horizontal rail bars must terminate at x = +-3.88',
  );

  // Second invocation is an idempotent no-op.
  const secondRes = clearGothicCastleCorridor(glbCity);
  assert.equal(secondRes.trimmedRails, 0);
  assert.equal(secondRes.splitRailTris, 0);

  // 3. Pre-split horizontal rail bars ending at +-4.78 (as in current ciudad.glb) extend flush to +-3.88.
  const preSplitCity = new THREE.Group();
  const preSplitGeo = new THREE.BufferGeometry();
  preSplitGeo.setAttribute(
    'position',
    new THREE.BufferAttribute(
      new Float32Array([
        -35.9, 19.8, -489.96, -4.78, 19.8, -489.96, -4.78, 19.9, -489.96, 4.78, 19.8, -489.96, 35.9,
        19.8, -489.96, 35.9, 19.9, -489.96,
      ]),
      3,
    ),
  );
  const preSplitBars = new THREE.Mesh(preSplitGeo, new THREE.MeshBasicMaterial());
  preSplitCity.add(preSplitBars);
  const preSplitRes = clearGothicCastleCorridor(preSplitCity);
  assert.equal(preSplitRes.splitRailTris, 3, 'all 3 inner pre-split rail bar vertices must extend');
  const prePos = preSplitBars.geometry.getAttribute('position');
  const preXs = Array.from({ length: prePos.count }, (_, i) => prePos.getX(i));
  assert.ok(
    preXs.some((vx) => Math.abs(vx - -3.88) < 1e-4) &&
      preXs.some((vx) => Math.abs(vx - 3.88) < 1e-4),
    'pre-split horizontal rail bars must extend flush to x = +-3.88',
  );
  assert.equal(
    clearGothicCastleCorridor(preSplitCity).splitRailTris,
    0,
    'pre-split rail bar extension must be idempotent',
  );
});

function buildSingleModuleParts(def) {
  const registry = createGothicCastleRegistry();
  const builder = registry.get(def.kind);
  const geoPool = new Map();
  const matPool = new Map();
  const geometries = {
    get(key, factory) {
      if (!geoPool.has(key)) {
        const geo = factory();
        geo.userData.gothicKey = key;
        geoPool.set(key, geo);
      }
      return geoPool.get(key);
    },
  };
  const materials = {
    get(key, opts) {
      if (!matPool.has(key)) {
        const mat = new THREE.MeshStandardMaterial(opts);
        mat.userData.gothicKey = key;
        matPool.set(key, mat);
      }
      return matPool.get(key);
    },
  };
  const built = builder(def, { geometries, materials });
  const parts = built.instances.map((inst) => {
    const pos = inst.geometry.attributes.position;
    const box = new THREE.Box3();
    const v = new THREE.Vector3();
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i).applyMatrix4(inst.matrix);
      box.expandByPoint(v);
    }
    const center = new THREE.Vector3();
    box.getCenter(center);
    return {
      geoKey: inst.geometry.userData.gothicKey,
      matKey: inst.material.userData.gothicKey,
      box,
      center,
    };
  });
  for (const geo of geoPool.values()) geo.dispose();
  for (const mat of matPool.values()) mat.dispose();
  return parts;
}

function boxesTouchOrOverlap(a, b, eps = 1e-3) {
  return (
    a.min.x <= b.max.x + eps &&
    a.max.x >= b.min.x - eps &&
    a.min.y <= b.max.y + eps &&
    a.max.y >= b.min.y - eps &&
    a.min.z <= b.max.z + eps &&
    a.max.z >= b.min.z - eps
  );
}

test('buildClockAstronomyTower connects corner columns, ring beam, diagonal struts, spire, and axial spindle armillary with zero air gaps', () => {
  for (const def of [
    { id: 'clock-default', kind: 'clock-astronomy-tower' },
    {
      id: 'clock-custom',
      kind: 'clock-astronomy-tower',
      width: 10.4,
      shaftHeight: 10.8,
      spireHeight: 16,
      floor: 18.9,
    },
  ]) {
    const floor = def.floor ?? 0;
    const shaftHeight = def.shaftHeight ?? 12.0;
    const deckFloor = floor + shaftHeight;
    const domeBaseY = deckFloor + 3.4;
    const parts = buildSingleModuleParts(def);

    const ironBoxes = parts.filter((p) => p.geoKey === 'unit-box' && p.matKey === 'wrought-iron');
    const columns = ironBoxes.filter(
      (p) => Math.abs(p.box.min.y - deckFloor) < 0.05 && Math.abs(p.box.max.y - domeBaseY) < 0.05,
    );
    assert.equal(columns.length, 4, `${def.id}: expected 4 corner canopy columns`);

    const ringBeams = ironBoxes.filter(
      (p) =>
        Math.abs(p.box.min.y - domeBaseY) < 0.02 &&
        p.box.max.y - p.box.min.y > 0.2 &&
        p.box.max.y - p.box.min.y < 0.3 &&
        Math.max(p.box.max.x - p.box.min.x, p.box.max.z - p.box.min.z) > 3.0,
    );
    assert.ok(ringBeams.length >= 4, `${def.id}: expected 4 perimeter ring beams at domeBaseY`);
    for (const col of columns) {
      assert.ok(
        ringBeams.some((b) => boxesTouchOrOverlap(col.box, b.box)),
        `${def.id}: every corner column must contact the perimeter ring beam`,
      );
    }

    const spire = parts.find((p) => p.geoKey === 'conical-spire');
    const finial = parts.find((p) => p.geoKey === 'spire-finial');
    assert.ok(spire && finial, `${def.id}: expected conical spire and finial`);
    const ringTopY = Math.max(...ringBeams.map((b) => b.box.max.y));
    assert.ok(
      Math.abs(spire.box.min.y - ringTopY) < 0.01,
      `${def.id}: spire base (${spire.box.min.y.toFixed(3)}) must seat directly on ring beam (${ringTopY.toFixed(3)})`,
    );
    assert.ok(
      boxesTouchOrOverlap(spire.box, finial.box),
      `${def.id}: finial must contact spire apex`,
    );

    const spindle = ironBoxes.find(
      (p) =>
        Math.abs(p.center.x) < 0.05 &&
        Math.abs(p.center.z) < 0.05 &&
        p.box.max.y >= domeBaseY &&
        p.box.min.y < domeBaseY - 0.5,
    );
    assert.ok(spindle, `${def.id}: expected central axial spindle below domeBaseY`);

    const armillaryRings = parts.filter(
      (p) => p.geoKey === 'rose-ring' && p.matKey === 'wrought-iron' && p.center.y > deckFloor,
    );
    assert.equal(armillaryRings.length, 2, `${def.id}: expected 2 observatory armillary rings`);
    for (const ring of armillaryRings) {
      assert.ok(
        boxesTouchOrOverlap(spindle.box, ring.box),
        `${def.id}: armillary ring must mount onto central axial spindle`,
      );
    }
    const centralDisc = parts.find(
      (p) => p.geoKey === 'clock-disc' && p.matKey === 'stained-glass' && p.center.y > deckFloor,
    );
    assert.ok(centralDisc, `${def.id}: expected central observatory disc`);
    assert.ok(
      boxesTouchOrOverlap(spindle.box, centralDisc.box),
      `${def.id}: central disc must mount onto central axial spindle`,
    );
  }
});

test('buildGothicStaircase and deriveGothicStaircase connect handrails, stringers, landing piers, and landing side barriers', () => {
  for (const def of [
    { id: 'stair-default', kind: 'gothic-staircase' },
    {
      id: 'stair-custom',
      kind: 'gothic-staircase',
      width: 3.0,
      run: 9.6,
      rise: 4.8,
      landingDepth: 2.0,
      floor: 18.9,
    },
  ]) {
    const floor = def.floor ?? 0;
    const width = def.width ?? 2.6;
    const run = def.run ?? 7.2;
    const rise = def.rise ?? 3.6;
    const topFloor = floor + rise;
    const landingDepth = def.landingDepth ?? 1.6;
    const railThickness = def.railThickness ?? 0.28;
    const railHeight = def.railHeight ?? GOTHIC_CLEARANCE.PARAPET_HEIGHT;
    const railOffset = width * 0.5 + railThickness * 0.5;
    const halfRun = run * 0.5;
    const parts = buildSingleModuleParts(def);

    // 1. Wrought-iron stanchions bridge sloped balustrades and iron handrails on both sides.
    const ironStanchions = parts.filter(
      (p) =>
        p.geoKey === 'unit-box' &&
        p.matKey === 'wrought-iron' &&
        p.box.max.x - p.box.min.x < 0.1 &&
        p.box.max.z - p.box.min.z < 0.1,
    );
    const leftFlightStanchions = ironStanchions.filter(
      (p) => p.center.x < 0 && -p.center.z >= -halfRun && -p.center.z <= halfRun,
    );
    const rightFlightStanchions = ironStanchions.filter(
      (p) => p.center.x > 0 && -p.center.z >= -halfRun && -p.center.z <= halfRun,
    );
    assert.ok(
      leftFlightStanchions.length >= 3 && rightFlightStanchions.length >= 3,
      `${def.id}: expected wrought-iron stanchions along both flight sides`,
    );
    for (const st of [...leftFlightStanchions, ...rightFlightStanchions]) {
      const t = (-st.center.z + halfRun) / run;
      const stairY = floor + t * rise;
      assert.ok(
        st.box.min.y <= stairY + railHeight * 0.7 && st.box.max.y >= stairY + railHeight - 0.05,
        `${def.id}: stanchion must bridge balustrade top and handrail bottom`,
      );
    }

    // 2. Twin sloped stone stringer beams under treads.
    const stoneBoxes = parts.filter(
      (p) => p.geoKey === 'unit-box' && p.matKey === 'weathered-stone',
    );
    const stringers = stoneBoxes.filter(
      (p) =>
        Math.abs(Math.abs(p.center.x) - (width * 0.5 - 0.14)) < 0.05 &&
        p.box.max.z - p.box.min.z > run * 0.8 &&
        p.box.max.y < topFloor,
    );
    assert.equal(stringers.length, 2, `${def.id}: expected 2 sloped stone stringer beams`);

    // 3. Vertical support piers under the elevated top landing connecting floor to landing slab underside.
    const landingPiers = stoneBoxes.filter(
      (p) =>
        Math.abs(p.box.min.y - floor) < 0.02 &&
        Math.abs(p.box.max.y - (topFloor - 0.32)) < 0.02 &&
        -p.center.z > halfRun,
    );
    assert.equal(landingPiers.length, 2, `${def.id}: expected 2 top landing support piers`);

    // 4. Visual top-landing side railings & stanchions.
    const landingIronRails = parts.filter(
      (p) =>
        p.geoKey === 'unit-box' &&
        p.matKey === 'wrought-iron' &&
        -p.center.z > halfRun &&
        Math.abs(p.center.y - (topFloor + railHeight)) < 0.05,
    );
    assert.equal(landingIronRails.length, 2, `${def.id}: expected 2 top-landing side handrails`);

    // 5. Derived colliders emit side barriers along both flight and top landing.
    const nav = createNavigation({
      walks: [],
      quads: [],
      boxes: [],
      obbs: [],
      circles: [],
      gothicModules: [def],
    });
    const landingMidN = halfRun + landingDepth * 0.5;
    assert.equal(
      nav.canStand(0, landingMidN, topFloor),
      true,
      `${def.id}: top landing center must remain walkable`,
    );
    assert.equal(
      nav.canStand(railOffset, landingMidN, topFloor),
      false,
      `${def.id}: east top landing side barrier must block player`,
    );
    assert.equal(
      nav.canStand(-railOffset, landingMidN, topFloor),
      false,
      `${def.id}: west top landing side barrier must block player`,
    );
  }
});

test('buildGothicBalcony completes both side railings with wrought-iron balusters and rear corner stone posts', () => {
  for (const def of [
    { id: 'balcony-default', kind: 'gothic-balcony' },
    { id: 'balcony-custom', kind: 'gothic-balcony', width: 3.2, depth: 3.2, floor: 23.7 },
  ]) {
    const floor = def.floor ?? 0;
    const width = def.width ?? 5.2;
    const depth = def.depth ?? 2.8;
    const railThickness = def.railThickness ?? 0.28;
    const railHeight = def.railHeight ?? GOTHIC_CLEARANCE.PARAPET_HEIGHT;
    const sideX = width * 0.5 + railThickness * 0.5;
    const halfD = depth * 0.5;
    const parts = buildSingleModuleParts(def);

    for (const side of [-1, 1]) {
      const sideBalusters = parts.filter(
        (p) =>
          p.geoKey === 'unit-box' &&
          p.matKey === 'wrought-iron' &&
          Math.abs(p.center.x - side * sideX) < 0.05 &&
          p.box.max.x - p.box.min.x < 0.1 &&
          p.box.max.z - p.box.min.z < 0.1,
      );
      assert.ok(
        sideBalusters.length >= 2,
        `${def.id}: expected side wrought-iron balusters on side ${side}`,
      );
      for (const b of sideBalusters) {
        assert.ok(
          b.box.min.y <= floor + 0.48 + 1e-3 && b.box.max.y >= floor + railHeight - 0.045 - 1e-3,
          `${def.id}: side baluster must bridge stone plinth (0.48) and iron top rail`,
        );
      }

      const rearPost = parts.find(
        (p) =>
          p.geoKey === 'unit-box' &&
          p.matKey === 'weathered-stone' &&
          Math.abs(p.center.x - side * sideX) < 0.05 &&
          Math.abs(-p.center.z - -halfD) < 0.05 &&
          p.box.min.y <= floor + 1e-3 &&
          p.box.max.y >= floor + railHeight,
      );
      assert.ok(rearPost, `${def.id}: expected rear corner stone post on side ${side}`);
    }
  }
});

test('buildRibbedCorridor keeps clerestory stained-glass panels unoccluded from interior and exterior views', () => {
  for (const def of [
    { id: 'corridor-default', kind: 'ribbed-corridor' },
    { id: 'corridor-custom', kind: 'ribbed-corridor', width: 3.6, length: 16.0, height: 4.2 },
  ]) {
    const parts = buildSingleModuleParts(def);
    const glassPanels = parts.filter((p) => p.matKey === 'stained-glass');
    const opaqueBoxes = parts.filter(
      (p) => p.geoKey === 'unit-box' && p.matKey !== 'stained-glass',
    );
    assert.ok(glassPanels.length >= 4, `${def.id}: expected clerestory glass panels on both sides`);

    for (const glass of glassPanels) {
      const innerY0 = glass.box.min.y + 0.02;
      const innerY1 = glass.box.max.y - 0.02;
      const innerZ0 = glass.box.min.z + 0.02;
      const innerZ1 = glass.box.max.z - 0.02;
      for (const wall of opaqueBoxes) {
        const overlapsY = wall.box.min.y < innerY1 && wall.box.max.y > innerY0;
        const overlapsZ = wall.box.min.z < innerZ1 && wall.box.max.z > innerZ0;
        const overlapsX = wall.box.min.x < glass.box.max.x && wall.box.max.x > glass.box.min.x;
        assert.equal(
          overlapsX && overlapsY && overlapsZ,
          false,
          `${def.id}: opaque wall must not occlude clerestory glass panel`,
        );
      }
    }
  }
});

test('buildCandlelitHall frames stained-glass lancets with non-overlapping stone and centers panes in wall openings', () => {
  for (const def of [
    { id: 'hall-default', kind: 'candlelit-hall' },
    {
      id: 'hall-live',
      kind: 'candlelit-hall',
      width: 10.0,
      length: 26.0,
      height: 8.4,
      floor: 18.9,
      southOpening: 6.0,
    },
    { id: 'hall-short', kind: 'candlelit-hall', width: 8.0, length: 16.0, height: 3.2 },
  ]) {
    const width = def.width ?? 10.0;
    const wallT = def.wallThickness ?? 0.56;
    const expectedWallOffset = width * 0.5 + wallT * 0.5;
    const parts = buildSingleModuleParts(def);
    const lancetPanels = parts.filter(
      (p) => p.geoKey === 'unit-box' && p.matKey === 'stained-glass',
    );
    const opaqueBoxes = parts.filter(
      (p) => p.geoKey === 'unit-box' && p.matKey !== 'stained-glass',
    );
    assert.ok(lancetPanels.length >= 6, `${def.id}: expected stained-glass lancets on both sides`);

    for (const glass of lancetPanels) {
      const centerX = (glass.box.min.x + glass.box.max.x) * 0.5;
      assert.ok(
        Math.abs(Math.abs(centerX) - expectedWallOffset) < 1e-3,
        `${def.id}: expected lancet centered at +/-${expectedWallOffset}, got x=${centerX.toFixed(4)}`,
      );
      assert.ok(
        glass.box.max.y - glass.box.min.y >= 0.5 - 1e-3,
        `${def.id}: expected positive clamped lancet height`,
      );

      const innerY0 = glass.box.min.y + 0.02;
      const innerY1 = glass.box.max.y - 0.02;
      const innerZ0 = glass.box.min.z + 0.02;
      const innerZ1 = glass.box.max.z - 0.02;
      for (const wall of opaqueBoxes) {
        const overlapsY = wall.box.min.y < innerY1 && wall.box.max.y > innerY0;
        const overlapsZ = wall.box.min.z < innerZ1 && wall.box.max.z > innerZ0;
        const overlapsX = wall.box.min.x < glass.box.max.x && wall.box.max.x > glass.box.min.x;
        assert.equal(
          overlapsX && overlapsY && overlapsZ,
          false,
          `${def.id}: opaque stone box must not overlap stained-glass lancet pane`,
        );
      }
    }
  }
});

test('buildStainedGlassWindow contains the rose medallion strictly between lancets, jambs, and crown lintel', () => {
  for (const def of [
    { id: 'window-default', kind: 'stained-glass-window' },
    { id: 'window-tall', kind: 'stained-glass-window', width: 3.0, height: 5.2, floor: 18.9 },
    { id: 'window-short', kind: 'stained-glass-window', width: 3.0, height: 2.4 },
  ]) {
    const floor = def.floor ?? 0;
    const width = def.width ?? 2.4;
    const height = def.height ?? 4.2;
    const parts = buildSingleModuleParts(def);

    const roseRing = parts.find((p) => p.geoKey === 'rose-ring');
    const roseDisc = parts.find((p) => p.geoKey === 'clock-disc');
    const lancets = parts.filter((p) => p.geoKey === 'unit-box' && p.matKey === 'stained-glass');
    const lintel = parts.find(
      (p) =>
        p.geoKey === 'unit-box' &&
        p.matKey === 'weathered-stone' &&
        Math.abs(p.box.max.y - (floor + height)) < 0.01 &&
        p.box.max.x - p.box.min.x > width,
    );
    assert.ok(roseRing && roseDisc && lintel && lancets.length === 2, `${def.id}: missing parts`);

    const lancetTopY = Math.max(...lancets.map((l) => l.box.max.y));
    const innerHalfW = (width - 0.56) * 0.5;
    assert.ok(
      roseRing.box.max.y <= lintel.box.min.y + 1e-3,
      `${def.id}: rose ring top (${roseRing.box.max.y.toFixed(3)}) must not exceed crown lintel bottom (${lintel.box.min.y.toFixed(3)})`,
    );
    assert.ok(
      roseRing.box.min.y >= lancetTopY - 1e-3,
      `${def.id}: rose ring bottom (${roseRing.box.min.y.toFixed(3)}) must not clip into lancet panes (${lancetTopY.toFixed(3)})`,
    );
    assert.ok(
      roseRing.box.min.x >= -innerHalfW - 1e-3 && roseRing.box.max.x <= innerHalfW + 1e-3,
      `${def.id}: rose ring must stay within horizontal jamb opening`,
    );
    assert.ok(
      roseDisc.box.max.y <= roseRing.box.max.y + 1e-3 &&
        roseDisc.box.min.y >= roseRing.box.min.y - 1e-3,
      `${def.id}: rose glass disc must stay inside rose iron ring`,
    );
  }
});

test('buildConicalTurret seats merlon coping caps flush, adds octagonal breastwork, and aligns with deriveConicalTurret colliders', () => {
  for (const def of [
    { id: 'turret-default', kind: 'conical-turret' },
    {
      id: 'turret-closed',
      kind: 'conical-turret',
      radius: 3.2,
      shaftHeight: 14,
      walkableDeck: false,
    },
  ]) {
    const floor = def.floor ?? 0;
    const radius = def.radius ?? 2.8;
    const shaftHeight = def.shaftHeight ?? 8.0;
    const parapetH = def.parapetHeight ?? GOTHIC_CLEARANCE.PARAPET_HEIGHT;
    const deckFloor = floor + shaftHeight;
    const parts = buildSingleModuleParts(def);

    const copingCaps = parts.filter(
      (p) =>
        p.geoKey === 'unit-box' &&
        p.matKey === 'dark-slate' &&
        p.box.min.y >= deckFloor + parapetH - 0.05 &&
        p.box.max.y <= deckFloor + parapetH + 0.2,
    );
    const expectedMerlons = def.walkableDeck === false ? 8 : 7;
    assert.equal(
      copingCaps.length,
      expectedMerlons,
      `${def.id}: expected ${expectedMerlons} coping caps`,
    );
    for (const cap of copingCaps) {
      assert.ok(
        Math.abs(cap.box.min.y - (deckFloor + parapetH)) < 1e-3,
        `${def.id}: coping cap bottom (${cap.box.min.y.toFixed(4)}) must sit flush on merlon top (${(deckFloor + parapetH).toFixed(4)})`,
      );
    }

    const breastworkSegs = parts.filter(
      (p) =>
        p.geoKey === 'unit-box' &&
        p.matKey === 'weathered-stone' &&
        Math.abs(p.box.min.y - deckFloor) < 0.01 &&
        Math.abs(p.box.max.y - (deckFloor + parapetH * 0.62)) < 0.02,
    );
    const expectedSegs = def.walkableDeck === false ? 8 : 6;
    assert.equal(
      breastworkSegs.length,
      expectedSegs,
      `${def.id}: expected ${expectedSegs} octagonal breastwork wall segments`,
    );

    if (def.walkableDeck !== false) {
      const derived = deriveGothicColliders([def]);
      const parapetObbs = derived.obbs.filter(
        (o) => Math.abs(o[6] - deckFloor) < 0.01 && Math.abs(o[7] - (deckFloor + parapetH)) < 0.01,
      );
      assert.equal(
        parapetObbs.length,
        6,
        `${def.id}: expected 6 non-entry octagonal breastwork OBB colliders`,
      );
      const visualSegR = radius * 0.96 * Math.cos(Math.PI / 8);
      for (const obb of parapetObbs) {
        const radialOffset = Math.hypot(obb[0], obb[1]);
        assert.ok(
          Math.abs(radialOffset - visualSegR) <= 0.02,
          `${def.id}: parapet OBB center (${radialOffset.toFixed(3)}) must align within 0.02m of visual breastwork segR (${visualSegR.toFixed(3)})`,
        );
      }
    }
  }
});

function buildSingleModuleWithFar(def) {
  const registry = createGothicCastleRegistry();
  const builder = registry.get(def.kind);
  const geoPool = new Map();
  const matPool = new Map();
  const geometries = {
    get(key, factory) {
      if (!geoPool.has(key)) {
        const geo = factory();
        geo.userData.gothicKey = key;
        geoPool.set(key, geo);
      }
      return geoPool.get(key);
    },
  };
  const materials = {
    get(key, opts) {
      if (!matPool.has(key)) {
        const mat = new THREE.MeshStandardMaterial(opts);
        mat.userData.gothicKey = key;
        matPool.set(key, mat);
      }
      return matPool.get(key);
    },
  };
  const toPart = (inst) => {
    const pos = inst.geometry.attributes.position;
    const box = new THREE.Box3();
    const v = new THREE.Vector3();
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i).applyMatrix4(inst.matrix);
      box.expandByPoint(v);
    }
    const center = new THREE.Vector3();
    box.getCenter(center);
    return {
      geoKey: inst.geometry.userData.gothicKey,
      matKey: inst.material.userData.gothicKey,
      box,
      center,
    };
  };
  const built = builder(def, { geometries, materials });
  const parts = built.instances.map(toPart);
  const farParts = Array.isArray(built.farInstances) ? built.farInstances.map(toPart) : null;
  for (const geo of geoPool.values()) geo.dispose();
  for (const mat of matPool.values()) mat.dispose();
  return { parts, farParts };
}

test('opt-in pierBase grounds ribbed-corridor, crenellated-parapet, gothic-staircase, and gothic-balcony while preserving default geometry when omitted', () => {
  // 1. buildRibbedCorridor: opt-in piers + dark-slate footings + far-LOD pier boxes.
  const corridorBase = {
    id: 'test-corridor',
    kind: 'ribbed-corridor',
    x: -13.5,
    north: 599.2,
    floor: 23.7,
    width: 3.6,
    length: 16.4,
    height: 4.8,
    openArcade: true,
  };
  const corridorDefault = buildSingleModuleWithFar(corridorBase);
  assert.ok(
    corridorDefault.parts.every((p) => p.box.min.y >= 23.7 - 0.32 - 1e-3),
    'ribbed-corridor without pierBase must not emit geometry below slab underside',
  );
  const corridorGrounded = buildSingleModuleWithFar({ ...corridorBase, pierBase: -20.25 });
  const corridorPiers = corridorGrounded.parts.filter(
    (p) =>
      p.geoKey === 'unit-box' &&
      p.matKey === 'weathered-stone' &&
      Math.abs(p.box.min.y - -20.25) < 0.02 &&
      Math.abs(p.box.max.y - (23.7 - 0.32)) < 0.02,
  );
  const corridorFootings = corridorGrounded.parts.filter(
    (p) =>
      p.geoKey === 'unit-box' && p.matKey === 'dark-slate' && Math.abs(p.box.min.y - -20.25) < 0.02,
  );
  const corridorFarPiers = corridorGrounded.farParts.filter(
    (p) =>
      p.geoKey === 'unit-box' &&
      p.matKey === 'weathered-stone' &&
      Math.abs(p.box.min.y - -20.25) < 0.02,
  );
  assert.equal(corridorPiers.length, 6, 'expected 6 bay-interval stone piers under 5-bay corridor');
  assert.equal(corridorFootings.length, 6, 'expected 6 dark-slate abyss footings under corridor');
  assert.equal(corridorFarPiers.length, 6, 'expected 6 matching far-LOD pier boxes');
  assert.ok(
    corridorGrounded.farParts.length > corridorDefault.farParts.length,
    'expected grounded corridor to include far-LOD pier boxes',
  );

  // 2. buildCrenellatedParapet: opt-in curtain wall + dark-slate footing + far-LOD box.
  const parapetBase = {
    id: 'test-rampart',
    kind: 'crenellated-parapet',
    x: -8.69,
    north: 610.2,
    floor: 23.7,
    length: 13.82,
    height: 1.45,
    thickness: 0.56,
    walkwayWidth: 3.6,
  };
  const parapetDefault = buildSingleModuleWithFar(parapetBase);
  assert.ok(
    parapetDefault.parts.every((p) => p.box.min.y >= 23.7 - 0.32 - 1e-3),
    'crenellated-parapet without pierBase must not emit geometry below walkway slab',
  );
  const parapetGrounded = buildSingleModuleWithFar({ ...parapetBase, pierBase: -20.25 });
  const curtainWalls = parapetGrounded.parts.filter(
    (p) =>
      p.geoKey === 'unit-box' &&
      p.matKey === 'weathered-stone' &&
      Math.abs(p.box.min.y - -20.25) < 0.02 &&
      Math.abs(p.box.max.y - (23.7 - 0.32)) < 0.02,
  );
  const curtainFootings = parapetGrounded.parts.filter(
    (p) =>
      p.geoKey === 'unit-box' && p.matKey === 'dark-slate' && Math.abs(p.box.min.y - -20.25) < 0.02,
  );
  const farCurtainWalls = parapetGrounded.farParts.filter(
    (p) =>
      p.geoKey === 'unit-box' &&
      p.matKey === 'weathered-stone' &&
      Math.abs(p.box.min.y - -20.25) < 0.02,
  );
  assert.equal(curtainWalls.length, 1, 'expected continuous stone curtain wall beneath rampart');
  assert.equal(
    curtainFootings.length,
    1,
    'expected dark-slate footing beneath rampart curtain wall',
  );
  assert.equal(farCurtainWalls.length, 1, 'expected matching far-LOD curtain wall box');

  // 3. buildGothicStaircase: top-landing pierBase and bottom-landing groundBottomLanding / bottomPierBase.
  const stairBase = {
    id: 'test-stair',
    kind: 'gothic-staircase',
    x: 0,
    north: 613.5,
    floor: 23.7,
    width: 3.8,
    run: 9.0,
    rise: 6.0,
    landingDepth: 2.8,
  };
  const stairDefault = buildSingleModuleWithFar(stairBase);
  assert.ok(
    Array.isArray(stairDefault.farParts) &&
      stairDefault.farParts.length > 0 &&
      stairDefault.farParts.length < stairDefault.parts.length,
    'gothic-staircase should emit lightweight far-LOD silhouette parts',
  );
  assert.ok(
    stairDefault.farParts.every((p) => p.box.min.y >= 23.7 - 1.0),
    'gothic-staircase far-LOD without pierBase must not descend into abyss below stringer soffit',
  );
  assert.ok(
    stairDefault.parts.every((p) => p.box.min.y >= 23.7 - 1.0),
    'gothic-staircase without pierBase must not descend into abyss below stringer soffit',
  );
  const stairTopOnly = buildSingleModuleWithFar({ ...stairBase, pierBase: -20.25 });
  const topOnlyGroundedPiers = stairTopOnly.parts.filter(
    (p) =>
      p.geoKey === 'unit-box' &&
      p.matKey === 'weathered-stone' &&
      Math.abs(p.box.min.y - -20.25) < 0.02 &&
      Math.abs(p.box.max.y - (29.7 - 0.32)) < 0.02,
  );
  assert.equal(topOnlyGroundedPiers.length, 2, 'expected 2 grounded top-landing piers');
  const topOnlyBottomPiers = stairTopOnly.parts.filter(
    (p) =>
      p.geoKey === 'unit-box' &&
      p.matKey === 'weathered-stone' &&
      Math.abs(p.box.min.y - -20.25) < 0.02 &&
      Math.abs(p.box.max.y - (23.7 - 0.32)) < 0.02,
  );
  assert.equal(
    topOnlyBottomPiers.length,
    0,
    'expected no bottom-landing piers unless groundBottomLanding or bottomPierBase is set',
  );

  for (const extra of [
    { pierBase: -20.25, groundBottomLanding: true },
    { pierBase: -20.25, bottomPierBase: -20.25 },
  ]) {
    const stairBoth = buildSingleModuleWithFar({ ...stairBase, ...extra });
    const bottomPiers = stairBoth.parts.filter(
      (p) =>
        p.geoKey === 'unit-box' &&
        p.matKey === 'weathered-stone' &&
        Math.abs(p.box.min.y - -20.25) < 0.02 &&
        Math.abs(p.box.max.y - (23.7 - 0.32)) < 0.02,
    );
    assert.equal(
      bottomPiers.length,
      2,
      `expected 2 grounded bottom-landing piers for ${JSON.stringify(extra)}`,
    );
  }

  // 4. buildGothicBalcony: opt-in rear vertical support bracket + extended corbels.
  const balconyBase = {
    id: 'test-balcony',
    kind: 'gothic-balcony',
    x: -17.0,
    north: 608.1,
    floor: 23.7,
    yaw: Math.PI / 2,
    width: 3.2,
    depth: 3.2,
  };
  const balconyDefault = buildSingleModuleWithFar(balconyBase);
  assert.ok(
    Array.isArray(balconyDefault.farParts) &&
      balconyDefault.farParts.length > 0 &&
      balconyDefault.farParts.length < balconyDefault.parts.length,
    'gothic-balcony should emit lightweight far-LOD silhouette parts',
  );
  assert.ok(
    balconyDefault.farParts.every((p) => p.box.min.y >= 23.7 - 0.95),
    'gothic-balcony far-LOD without pierBase must not emit geometry below corbels',
  );
  assert.ok(
    balconyDefault.parts.every((p) => p.box.min.y >= 23.7 - 0.95),
    'gothic-balcony without pierBase must not emit geometry below corbels',
  );
  const balconyGrounded = buildSingleModuleWithFar({ ...balconyBase, pierBase: -20.25 });
  const balconyPier = balconyGrounded.parts.filter(
    (p) =>
      p.geoKey === 'unit-box' &&
      p.matKey === 'weathered-stone' &&
      Math.abs(p.box.min.y - -20.25) < 0.02 &&
      Math.abs(p.box.max.y - (23.7 - 0.44)) < 0.02,
  );
  const balconyFooting = balconyGrounded.parts.filter(
    (p) =>
      p.geoKey === 'unit-box' && p.matKey === 'dark-slate' && Math.abs(p.box.min.y - -20.25) < 0.02,
  );
  assert.equal(balconyPier.length, 1, 'expected grounded vertical support bracket under balcony');
  assert.equal(balconyFooting.length, 1, 'expected dark-slate abyss footing under balcony');
  // Rear edge of corbels seats into west rampart curtain wall at x = -15.60.
  const seatedCorbels = balconyGrounded.parts.filter(
    (p) =>
      p.geoKey === 'unit-box' &&
      p.matKey === 'weathered-stone' &&
      Math.abs(p.center.y - (23.7 - 0.68)) < 0.05 &&
      p.box.max.x >= -15.6,
  );
  assert.ok(
    seatedCorbels.length >= 2,
    'expected west balcony corbels to seat into north-west rampart curtain wall (x >= -15.60)',
  );
});

test('live shared/district.json grounds all nine upper-wing Gothic modules to -20.25m within budgets without occluding hall lancets', () => {
  const district = JSON.parse(
    readFileSync(new URL('../shared/district.json', import.meta.url), 'utf8'),
  );
  const upperWingIds = [
    'gothic-gallery-west',
    'gothic-gallery-east',
    'gothic-rampart-north-west',
    'gothic-rampart-north-east',
    'gothic-stair-west',
    'gothic-stair-east',
    'gothic-stair-tower',
    'gothic-balcony-west',
    'gothic-balcony-east',
  ];

  const hallLancetBoxWest = new THREE.Box3(
    new THREE.Vector3(-5.16, 21.0, -605.5),
    new THREE.Vector3(-5.0, 26.0, -579.5),
  );
  const hallLancetBoxEast = new THREE.Box3(
    new THREE.Vector3(5.0, 21.0, -605.5),
    new THREE.Vector3(5.16, 26.0, -579.5),
  );

  for (const id of upperWingIds) {
    const def = district.gothicModules.find((m) => m.id === id);
    assert.ok(def, `expected ${id} in shared/district.json`);
    assert.equal(def.pierBase, -20.25, `${id} must set pierBase: -20.25`);
    const { parts } = buildSingleModuleWithFar(def);
    const minY = Math.min(...parts.map((p) => p.box.min.y));
    assert.ok(
      Math.abs(minY - -20.25) < 0.02,
      `${id}: expected grounded geometry reaching -20.25m, got minY=${minY.toFixed(3)}`,
    );
    for (const p of parts) {
      assert.equal(
        p.box.intersectsBox(hallLancetBoxWest) || p.box.intersectsBox(hallLancetBoxEast),
        false,
        `${id}: geometry must not occlude gothic-candlelit-hall stained-glass lancets`,
      );
    }
  }

  for (const stairId of ['gothic-stair-west', 'gothic-stair-east']) {
    const def = district.gothicModules.find((m) => m.id === stairId);
    const { parts } = buildSingleModuleWithFar(def);
    const topPiers = parts.filter(
      (p) =>
        p.geoKey === 'unit-box' &&
        p.matKey === 'weathered-stone' &&
        Math.abs(p.box.min.y - -20.25) < 0.02 &&
        Math.abs(p.box.max.y - (def.floor + def.rise - 0.32)) < 0.02,
    );
    assert.equal(
      topPiers.length,
      2,
      `${stairId}: expected 2 top-landing piers descending continuously to -20.25m`,
    );
  }

  const towerStair = district.gothicModules.find((m) => m.id === 'gothic-stair-tower');
  const towerStairParts = buildSingleModuleWithFar(towerStair).parts;
  const towerBottomPiers = towerStairParts.filter(
    (p) =>
      p.geoKey === 'unit-box' &&
      p.matKey === 'weathered-stone' &&
      Math.abs(p.box.min.y - -20.25) < 0.02 &&
      Math.abs(p.box.max.y - (towerStair.floor - 0.32)) < 0.02,
  );
  assert.equal(
    towerBottomPiers.length,
    2,
    'gothic-stair-tower: expected 2 grounded bottom-landing piers reaching -20.25m',
  );

  const scene = new THREE.Scene();
  const built = buildGothicCastleModules(scene, district.gothicModules);
  try {
    const stats = built.getStats();
    assert.ok(
      stats.chunks <= GOTHIC_MAX_CHUNKS,
      `chunks (${stats.chunks}) must stay <= ${GOTHIC_MAX_CHUNKS}`,
    );
    assert.ok(
      stats.triangles <= GOTHIC_TRIANGLE_CEILING,
      `triangles (${stats.triangles}) must stay <= ${GOTHIC_TRIANGLE_CEILING}`,
    );
    assert.ok(
      stats.drawCalls <= GOTHIC_DRAW_CALL_CEILING,
      `drawCalls (${stats.drawCalls}) must stay <= ${GOTHIC_DRAW_CALL_CEILING}`,
    );
    assert.ok(
      stats.sharedMaterials <= GOTHIC_MATERIAL_CEILING,
      `sharedMaterials (${stats.sharedMaterials}) must stay <= ${GOTHIC_MATERIAL_CEILING}`,
    );
  } finally {
    built.dispose();
  }
});

function polygonArea2D(poly) {
  let sum = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    sum += a[0] * b[1] - b[0] * a[1];
  }
  return Math.abs(sum) * 0.5;
}

function ensureCCW2D(poly) {
  let sum = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    sum += a[0] * b[1] - b[0] * a[1];
  }
  return sum < 0 ? poly.slice().reverse() : poly;
}

function clipPolygon2D(subject, clip) {
  let output = subject;
  for (let i = 0; i < clip.length; i++) {
    const a = clip[i];
    const b = clip[(i + 1) % clip.length];
    const ex = b[0] - a[0];
    const ey = b[1] - a[1];
    const input = output;
    output = [];
    if (input.length === 0) break;
    let s = input[input.length - 1];
    let sIn = ex * (s[1] - a[1]) - ey * (s[0] - a[0]) >= -1e-9;
    for (const e of input) {
      const eIn = ex * (e[1] - a[1]) - ey * (e[0] - a[0]) >= -1e-9;
      if (eIn) {
        if (!sIn) {
          const dx = e[0] - s[0];
          const dy = e[1] - s[1];
          const denom = ex * dy - ey * dx;
          if (Math.abs(denom) > 1e-12) {
            const t = (ex * (a[1] - s[1]) - ey * (a[0] - s[0])) / denom;
            output.push([s[0] + t * dx, s[1] + t * dy]);
          }
        }
        output.push(e);
      } else if (sIn) {
        const dx = e[0] - s[0];
        const dy = e[1] - s[1];
        const denom = ex * dy - ey * dx;
        if (Math.abs(denom) > 1e-12) {
          const t = (ex * (a[1] - s[1]) - ey * (a[0] - s[0])) / denom;
          output.push([s[0] + t * dx, s[1] + t * dy]);
        }
      }
      s = e;
      sIn = eIn;
    }
  }
  return output;
}

test('live shared/district.json Gothic Castle near-tier BatchedMesh triangles have zero exposed different-material coplanar overlaps', () => {
  const district = JSON.parse(
    readFileSync(new URL('../shared/district.json', import.meta.url), 'utf8'),
  );
  assert.equal(district.gothicModules.length, 35);

  const scene = new THREE.Scene();
  const built = buildGothicCastleModules(scene, district.gothicModules);
  try {
    const stats = built.getStats();
    assert.ok(
      stats.chunks <= GOTHIC_MAX_CHUNKS,
      `chunks (${stats.chunks}) must stay <= ${GOTHIC_MAX_CHUNKS}`,
    );
    assert.ok(
      stats.triangles <= GOTHIC_TRIANGLE_CEILING,
      `triangles (${stats.triangles}) must stay <= ${GOTHIC_TRIANGLE_CEILING}`,
    );
    assert.ok(
      stats.drawCalls <= GOTHIC_DRAW_CALL_CEILING,
      `drawCalls (${stats.drawCalls}) must stay <= ${GOTHIC_DRAW_CALL_CEILING}`,
    );
    assert.ok(
      stats.sharedMaterials <= GOTHIC_MATERIAL_CEILING,
      `sharedMaterials (${stats.sharedMaterials}) must stay <= ${GOTHIC_MATERIAL_CEILING}`,
    );

    const tris = [];
    const matIds = new Map();
    const matrix = new THREE.Matrix4();
    const v0 = new THREE.Vector3();
    const v1 = new THREE.Vector3();
    const v2 = new THREE.Vector3();
    const e1 = new THREE.Vector3();
    const e2 = new THREE.Vector3();
    const normal = new THREE.Vector3();

    built.group.traverse((obj) => {
      if (!obj.isBatchedMesh || !obj.visible) return;
      let matId = matIds.get(obj.material);
      if (matId === undefined) {
        matId = matIds.size;
        matIds.set(obj.material, matId);
      }
      const posAttr = obj.geometry.getAttribute('position');
      const idxAttr = obj.geometry.getIndex();
      for (let i = 0; i < obj.instanceCount; i++) {
        const range = obj.getGeometryRangeAt(obj.getGeometryIdAt(i));
        if (!range) continue;
        obj.getMatrixAt(i, matrix);
        const instKey = `${obj.uuid}:${i}`;
        for (let k = range.start; k < range.start + range.count; k += 3) {
          const i0 = idxAttr ? idxAttr.getX(k) : k;
          const i1 = idxAttr ? idxAttr.getX(k + 1) : k + 1;
          const i2 = idxAttr ? idxAttr.getX(k + 2) : k + 2;
          v0.fromBufferAttribute(posAttr, i0).applyMatrix4(matrix);
          v1.fromBufferAttribute(posAttr, i1).applyMatrix4(matrix);
          v2.fromBufferAttribute(posAttr, i2).applyMatrix4(matrix);
          e1.subVectors(v1, v0);
          e2.subVectors(v2, v0);
          normal.crossVectors(e1, e2);
          if (normal.lengthSq() < 1e-12) continue;
          normal.normalize();
          tris.push({
            a: v0.clone(),
            b: v1.clone(),
            c: v2.clone(),
            n: normal.clone(),
            d: normal.dot(v0),
            matId,
            instKey,
            minX: Math.min(v0.x, v1.x, v2.x),
            maxX: Math.max(v0.x, v1.x, v2.x),
            minY: Math.min(v0.y, v1.y, v2.y),
            maxY: Math.max(v0.y, v1.y, v2.y),
            minZ: Math.min(v0.z, v1.z, v2.z),
            maxZ: Math.max(v0.z, v1.z, v2.z),
          });
        }
      }
    });

    // Sweep-and-prune on X for exact coplanar pair detection.
    tris.sort((p, q) => p.minX - q.minX);
    const maxSep = 0.004;
    const minArea = 0.05;
    const refAxis = new THREE.Vector3();
    const uAxis = new THREE.Vector3();
    const vAxis = new THREE.Vector3();

    let exposedDiffMatPairs = 0;
    let exposedTotalPairs = 0;

    for (let i = 0; i < tris.length; i++) {
      const t1 = tris[i];
      for (let j = i + 1; j < tris.length; j++) {
        const t2 = tris[j];
        if (t2.minX > t1.maxX + maxSep) break;
        if (t1.instKey === t2.instKey) continue;
        if (t1.maxY + maxSep < t2.minY || t2.maxY + maxSep < t1.minY) continue;
        if (t1.maxZ + maxSep < t2.minZ || t2.maxZ + maxSep < t1.minZ) continue;
        if (t1.n.dot(t2.n) < 0.999) continue;
        if (Math.abs(t1.d - t2.d) > maxSep) continue;

        // Buried abyss footing undersides resting on the abyss floor (y = -20.25) are never exposed.
        if (t1.n.y < -0.99 && Math.max(t1.maxY, t2.maxY) <= -20.24) continue;

        if (Math.abs(t1.n.x) < 0.9) refAxis.set(1, 0, 0);
        else refAxis.set(0, 1, 0);
        uAxis.crossVectors(t1.n, refAxis).normalize();
        vAxis.crossVectors(t1.n, uAxis).normalize();

        const p1 = ensureCCW2D([
          [t1.a.dot(uAxis), t1.a.dot(vAxis)],
          [t1.b.dot(uAxis), t1.b.dot(vAxis)],
          [t1.c.dot(uAxis), t1.c.dot(vAxis)],
        ]);
        const p2 = ensureCCW2D([
          [t2.a.dot(uAxis), t2.a.dot(vAxis)],
          [t2.b.dot(uAxis), t2.b.dot(vAxis)],
          [t2.c.dot(uAxis), t2.c.dot(vAxis)],
        ]);
        const inter = clipPolygon2D(p1, p2);
        if (inter.length < 3) continue;
        if (polygonArea2D(inter) < minArea) continue;

        exposedTotalPairs += 1;
        if (t1.matId !== t2.matId) exposedDiffMatPairs += 1;
      }
    }

    assert.equal(
      exposedDiffMatPairs,
      0,
      `expected 0 exposed different-material coplanar pairs (area >= 0.05m², Δd <= 4mm), got ${exposedDiffMatPairs}`,
    );
    assert.ok(
      exposedTotalPairs <= 260,
      `expected exposed total coplanar pairs <= 260 (reduced from 531 baseline), got ${exposedTotalPairs}`,
    );
  } finally {
    built.dispose();
  }
});

test('live shared/district.json seals clock tower south flanks, Almena Norte south railings, hall portal flanks, and courtyard lantern plinths with client/server parity', () => {
  const district = JSON.parse(
    readFileSync(new URL('../shared/district.json', import.meta.url), 'utf8'),
  );
  const clientNav = createNavigation(district);

  // 1. Clock tower south parapet flanks block cliff edges while central stair entry stays open.
  for (const x of [-3.2, 3.2]) {
    assert.equal(
      clientNav.canStand(x, 620.3, 29.7),
      false,
      `client canStand must be false on clock tower south flank (${x}, 620.3, 29.7)`,
    );
    assert.equal(
      serverNav.canStand(x, 620.3, 29.7),
      false,
      `server canStand must be false on clock tower south flank (${x}, 620.3, 29.7)`,
    );
  }
  assert.equal(
    clientNav.canStand(0, 620.3, 29.7),
    true,
    'client canStand must remain true on clock tower central stair entry (0, 620.3, 29.7)',
  );
  assert.equal(
    serverNav.canStand(0, 620.3, 29.7),
    true,
    'server canStand must remain true on clock tower central stair entry (0, 620.3, 29.7)',
  );

  // 2. Almena Norte south railings block exposed south cliff edge while gallery entrances stay open.
  for (const x of [-8.4, 8.4]) {
    assert.equal(
      clientNav.canStand(x, 606.8, 23.7),
      false,
      `client canStand must be false on Almena Norte south railing (${x}, 606.8, 23.7)`,
    );
    assert.equal(
      serverNav.canStand(x, 606.8, 23.7),
      false,
      `server canStand must be false on Almena Norte south railing (${x}, 606.8, 23.7)`,
    );
  }
  for (const x of [-13.5, 13.5]) {
    assert.equal(
      clientNav.canStand(x, 606.8, 23.7),
      true,
      `client canStand must stay true at gallery transition (${x}, 606.8, 23.7)`,
    );
    assert.equal(
      serverNav.canStand(x, 606.8, 23.7),
      true,
      `server canStand must stay true at gallery transition (${x}, 606.8, 23.7)`,
    );
    assert.equal(
      serverNav.moveFloor(x, 605.5, x, 608.1, 23.7),
      23.7,
      `gallery transition into Almena Norte must remain unobstructed at x=${x}`,
    );
  }

  // 3. Candlelit hall south spandrels block flanking portal bypasses while central archway stays open.
  for (const x of [-4.45, 4.45]) {
    assert.equal(
      clientNav.moveFloor(x, 578.5, x, 581.5, 18.9),
      undefined,
      `client moveFloor must block hall portal flank bypass at x=${x}`,
    );
    assert.equal(
      serverNav.moveFloor(x, 578.5, x, 581.5, 18.9),
      undefined,
      `server moveFloor must block hall portal flank bypass at x=${x}`,
    );
  }
  assert.equal(
    clientNav.moveFloor(0, 578.5, 0, 581.5, 18.9),
    18.9,
    'client moveFloor must keep central hall portal passage open at x=0',
  );
  assert.equal(
    serverNav.moveFloor(0, 578.5, 0, 581.5, 18.9),
    18.9,
    'server moveFloor must keep central hall portal passage open at x=0',
  );

  // 4. All six Grand Courtyard stone lantern plinths block player walk-through in client and server nav.
  for (const x of [-5.2, 5.2]) {
    for (const north of [553.65, 563.0, 572.35]) {
      assert.equal(
        clientNav.canStand(x, north, 18.9),
        false,
        `client canStand must be false on courtyard lantern plinth (${x}, ${north}, 18.9)`,
      );
      assert.equal(
        serverNav.canStand(x, north, 18.9),
        false,
        `server canStand must be false on courtyard lantern plinth (${x}, ${north}, 18.9)`,
      );
    }
  }
});

test('opt-in clock tower entryWidth, crenellated-parapet southParapet, and candlelit-hall southOpening preserve default behavior when omitted', () => {
  // Default clock-astronomy-tower without entryWidth leaves entrySide open.
  const towerDefault = {
    id: 'test-tower-default',
    kind: 'clock-astronomy-tower',
    x: 0,
    north: 100,
    floor: 0,
    width: 10.4,
    shaftHeight: 10,
    entrySide: 'south',
  };
  const towerSplit = { ...towerDefault, id: 'test-tower-split', entryWidth: 3.8 };
  const towerDefaultColliders = deriveGothicColliders([towerDefault]);
  const towerSplitColliders = deriveGothicColliders([towerSplit]);
  assert.equal(towerSplitColliders.boxes.length, towerDefaultColliders.boxes.length + 2);
  const towerDefaultBuilt = buildSingleModuleWithFar(towerDefault);
  const towerSplitBuilt = buildSingleModuleWithFar(towerSplit);
  assert.equal(towerSplitBuilt.parts.length, towerDefaultBuilt.parts.length + 4);

  // Default crenellated-parapet without southParapet emits only the north wall.
  const parapetDefault = {
    id: 'test-parapet-default',
    kind: 'crenellated-parapet',
    x: 0,
    north: 100,
    floor: 0,
    length: 12,
    walkwayWidth: 3.6,
  };
  const parapetRailed = {
    ...parapetDefault,
    id: 'test-parapet-railed',
    southParapet: true,
    southOpening: 3.6,
    southOpeningOffset: -2,
  };
  const parapetDefaultColliders = deriveGothicColliders([parapetDefault]);
  const parapetRailedColliders = deriveGothicColliders([parapetRailed]);
  assert.equal(parapetRailedColliders.boxes.length, parapetDefaultColliders.boxes.length + 2);
  const parapetDefaultBuilt = buildSingleModuleWithFar(parapetDefault);
  const parapetRailedBuilt = buildSingleModuleWithFar(parapetRailed);
  assert.equal(parapetRailedBuilt.parts.length, parapetDefaultBuilt.parts.length + 4);

  // Default candlelit-hall without southOpening omits south spandrels.
  const hallDefault = {
    id: 'test-hall-default',
    kind: 'candlelit-hall',
    x: 0,
    north: 100,
    floor: 0,
    width: 10,
    length: 20,
    height: 8,
  };
  const hallSpandrels = { ...hallDefault, id: 'test-hall-spandrels', southOpening: 6 };
  const hallDefaultColliders = deriveGothicColliders([hallDefault]);
  const hallSpandrelsColliders = deriveGothicColliders([hallSpandrels]);
  assert.equal(hallSpandrelsColliders.boxes.length, hallDefaultColliders.boxes.length + 2);
  const hallDefaultBuilt = buildSingleModuleWithFar(hallDefault);
  const hallSpandrelsBuilt = buildSingleModuleWithFar(hallSpandrels);
  // Adding southOpening emits 2 south spandrel walls, 1 south header lintel, and 1 south gable prism.
  assert.equal(hallSpandrelsBuilt.parts.length, hallDefaultBuilt.parts.length + 4);
});

test('far-LOD Gothic builders ground Clock Tower spire, openArcade gallery roofs, and Candlelit Hall piers with zero vertical gaps', () => {
  const district = JSON.parse(
    readFileSync(new URL('../shared/district.json', import.meta.url), 'utf8'),
  );
  const gothicModules = district.gothicModules ?? [];

  // 1. gothic-clock-tower: 4 iron observatory columns + iron ring beam bridge deckFloor to spireBaseY
  const clockDef = gothicModules.find((m) => m.id === 'gothic-clock-tower');
  assert.ok(clockDef, 'expected gothic-clock-tower in shared/district.json');
  const clockBuilt = buildSingleModuleWithFar(clockDef);
  assert.ok(
    clockBuilt.farParts.length < clockBuilt.parts.length,
    `clock tower farParts (${clockBuilt.farParts.length}) must stay below near parts (${clockBuilt.parts.length})`,
  );
  const deckFloor =
    clockDef.floor + (clockDef.shaftHeight ?? 14.0) + (clockDef.upperDeckHeight ?? 0);
  const domeBaseY = deckFloor + 3.4;
  const spireBaseY = domeBaseY + 0.24;
  const farClockIron = clockBuilt.farParts.filter(
    (p) => p.geoKey === 'unit-box' && p.matKey === 'wrought-iron',
  );
  const farClockCols = farClockIron.filter(
    (p) => Math.abs(p.box.min.y - deckFloor) < 0.02 && Math.abs(p.box.max.y - domeBaseY) < 0.02,
  );
  assert.equal(farClockCols.length, 4, 'expected 4 far-LOD observatory columns on Clock Tower');
  const farRingBeam = farClockIron.find(
    (p) => Math.abs(p.box.min.y - domeBaseY) < 0.02 && Math.abs(p.box.max.y - spireBaseY) < 0.02,
  );
  assert.ok(farRingBeam, 'expected far-LOD ring beam bridging domeBaseY to spireBaseY');
  const farSpire = clockBuilt.farParts.find((p) => p.geoKey === 'conical-spire');
  assert.ok(farSpire, 'expected far-LOD conical spire on Clock Tower');
  assert.ok(
    farSpire.box.min.y <= farRingBeam.box.max.y + 0.02,
    `Clock Tower far spire bottom (${farSpire.box.min.y}) must rest on ring beam top (${farRingBeam.box.max.y})`,
  );

  // 2. gothic-gallery-west and gothic-gallery-east (openArcade): vertical bay columns bridge floor to springY
  for (const galleryId of ['gothic-gallery-west', 'gothic-gallery-east']) {
    const def = gothicModules.find((m) => m.id === galleryId);
    assert.ok(def?.openArcade, `expected openArcade gallery ${galleryId}`);
    const built = buildSingleModuleWithFar(def);
    assert.ok(
      built.farParts.length < built.parts.length,
      `${galleryId}: farParts (${built.farParts.length}) must stay below near parts (${built.parts.length})`,
    );
    const springY = def.floor + def.height * 0.65;
    const colBaseY = def.floor + 1.1;
    const bayCount = Math.max(2, Math.min(8, Math.round(def.length / 3.6)));
    const farBayCols = built.farParts.filter(
      (p) =>
        p.geoKey === 'unit-box' &&
        p.matKey === 'weathered-stone' &&
        Math.abs(p.box.min.y - colBaseY) < 0.02 &&
        Math.abs(p.box.max.y - springY) < 0.02,
    );
    assert.equal(
      farBayCols.length,
      (bayCount + 1) * 2,
      `${galleryId}: expected ${(bayCount + 1) * 2} far-LOD bay columns bridging parapet top to springY`,
    );
    const farRoofs = built.farParts.filter((p) => p.matKey === 'dark-slate');
    assert.equal(farRoofs.length, 2, `${galleryId}: expected 2 far-LOD pitched roof planes`);
    for (const roof of farRoofs) {
      assert.ok(
        roof.box.min.y <= springY + 0.02,
        `${galleryId}: far roof bottom (${roof.box.min.y}) must meet column tops at springY (${springY})`,
      );
    }
  }

  // Non-openArcade ribbed-corridor already has full-height walls and omits extra bay columns in farInstances
  const closedCorridor = buildSingleModuleWithFar({
    id: 'test-closed-corridor',
    kind: 'ribbed-corridor',
    x: 0,
    north: 100,
    floor: 0,
    length: 12,
    height: 4.8,
    openArcade: false,
  });
  assert.equal(
    closedCorridor.farParts.length,
    4,
    'closed ribbed-corridor should emit only 2 walls + 2 roof planes in farInstances',
  );

  // 3. gothic-candlelit-hall: 4 undercroft piers reach pierBase and meet hall volume with zero gap
  const hallDef = gothicModules.find((m) => m.id === 'gothic-candlelit-hall');
  assert.ok(hallDef, 'expected gothic-candlelit-hall in shared/district.json');
  const hallBuilt = buildSingleModuleWithFar(hallDef);
  assert.ok(
    hallBuilt.farParts.length < hallBuilt.parts.length,
    `candlelit hall farParts (${hallBuilt.farParts.length}) must stay below near parts (${hallBuilt.parts.length})`,
  );
  const farStoneParts = hallBuilt.farParts.filter(
    (p) => p.geoKey === 'unit-box' && p.matKey === 'weathered-stone',
  );
  const farPiers = farStoneParts.filter((p) => Math.abs(p.box.min.y - hallDef.pierBase) < 0.02);
  assert.equal(
    farPiers.length,
    4,
    `expected 4 far-LOD undercroft piers reaching pierBase=${hallDef.pierBase}`,
  );
  const farHallBody = farStoneParts.find(
    (p) => p.box.max.y >= hallDef.floor + hallDef.height - 0.1,
  );
  assert.ok(farHallBody, 'expected far-LOD hall massing box');
  for (const pier of farPiers) {
    assert.ok(
      pier.box.max.y >= farHallBody.box.min.y - 0.02,
      `Candlelit Hall far pier top (${pier.box.max.y}) must meet hall bottom (${farHallBody.box.min.y})`,
    );
  }
});

function countConnectedComponents(parts, eps = 1e-3) {
  const parent = parts.map((_, i) => i);
  const find = (i) => {
    let cur = i;
    while (parent[cur] !== cur) {
      parent[cur] = parent[parent[cur]];
      cur = parent[cur];
    }
    return cur;
  };
  for (let i = 0; i < parts.length; i++) {
    for (let j = i + 1; j < parts.length; j++) {
      const a = parts[i].box;
      const b = parts[j].box;
      if (
        a.min.x <= b.max.x + eps &&
        a.max.x >= b.min.x - eps &&
        a.min.y <= b.max.y + eps &&
        a.max.y >= b.min.y - eps &&
        a.min.z <= b.max.z + eps &&
        a.max.z >= b.min.z - eps
      ) {
        parent[find(i)] = find(j);
      }
    }
  }
  return new Set(parts.map((_, i) => find(i))).size;
}

function findCrossMaterialCoplanarBoxPairs(parts, eps = 1e-3) {
  const axes = ['x', 'y', 'z'];
  const pairs = [];
  for (let i = 0; i < parts.length; i++) {
    if (parts[i].geoKey !== 'unit-box') continue;
    for (let j = i + 1; j < parts.length; j++) {
      if (parts[j].geoKey !== 'unit-box') continue;
      if (parts[i].matKey === parts[j].matKey) continue;
      const a = parts[i].box;
      const b = parts[j].box;
      for (let ax = 0; ax < 3; ax++) {
        const k = axes[ax];
        const o1 = axes[(ax + 1) % 3];
        const o2 = axes[(ax + 2) % 3];
        for (const side of ['min', 'max']) {
          if (Math.abs(a[side][k] - b[side][k]) < eps) {
            const ov1 = Math.min(a.max[o1], b.max[o1]) - Math.max(a.min[o1], b.min[o1]);
            const ov2 = Math.min(a.max[o2], b.max[o2]) - Math.max(a.min[o2], b.min[o2]);
            if (ov1 > eps && ov2 > eps) {
              pairs.push({
                i,
                j,
                matA: parts[i].matKey,
                matB: parts[j].matKey,
                plane: `${side}.${k}=${a[side][k].toFixed(3)}`,
                area: ov1 * ov2,
              });
            }
          }
        }
      }
    }
  }
  return pairs;
}

test('buildArchedViaduct seats parapet coping flush, stacks piers between footings and capitals, and offsets cornice ends', () => {
  const district = JSON.parse(
    readFileSync(new URL('../shared/district.json', import.meta.url), 'utf8'),
  );
  const liveViaduct = district.gothicModules.find((m) => m.id === 'gothic-viaduct-north');
  assert.ok(liveViaduct, 'expected gothic-viaduct-north in shared/district.json');

  for (const def of [
    liveViaduct,
    { id: 'viaduct-default', kind: 'arched-viaduct' },
    {
      id: 'viaduct-compact',
      kind: 'arched-viaduct',
      floor: 4.0,
      pierBase: 0.5,
      length: 24.0,
      parapetHeight: 1.35,
    },
  ]) {
    const parts = buildSingleModuleParts(def);
    assert.equal(
      countConnectedComponents(parts),
      1,
      `${def.id}: viaduct deck, parapets, coping, and lantern assemblies must form 1 connected component`,
    );

    const floor = def.floor ?? 0;
    const width = def.width ?? 6.8;
    const length = def.length ?? 56.0;
    const railThickness = def.railThickness ?? 0.48;
    const railOffset = width * 0.5 + railThickness * 0.5;

    for (const side of [-1, 1]) {
      const parapetWall = parts.find(
        (p) =>
          p.geoKey === 'unit-box' &&
          p.matKey === 'weathered-stone' &&
          Math.abs(p.center.x - side * railOffset) < 0.05 &&
          Math.abs(p.box.max.z - p.box.min.z - length) < 0.05,
      );
      const parapetCoping = parts.find(
        (p) =>
          p.geoKey === 'unit-box' &&
          p.matKey === 'dark-slate' &&
          Math.abs(p.center.x - side * railOffset) < 0.05 &&
          Math.abs(p.box.max.z - p.box.min.z - length) < 0.05,
      );
      assert.ok(
        parapetWall && parapetCoping,
        `${def.id}: expected parapet wall and coping on side ${side}`,
      );
      assert.ok(
        Math.abs(parapetCoping.box.min.y - parapetWall.box.max.y) < 1e-3,
        `${def.id}: coping bottom (${parapetCoping.box.min.y.toFixed(4)}) must sit flush on wall top (${parapetWall.box.max.y.toFixed(4)})`,
      );
    }

    const deckSlab = parts.find(
      (p) =>
        p.geoKey === 'unit-box' &&
        p.matKey === 'weathered-stone' &&
        Math.abs(p.box.max.z - p.box.min.z - length) < 0.05 &&
        p.box.max.y <= floor + 1e-3 &&
        p.box.min.y >= floor - 1.0,
    );
    const deckCornice = parts.find(
      (p) =>
        p.geoKey === 'unit-box' &&
        p.matKey === 'dark-slate' &&
        p.box.max.z - p.box.min.z >= length - 0.1 &&
        p.box.max.y <= floor - 0.4,
    );
    assert.ok(deckSlab && deckCornice, `${def.id}: expected viaduct deck slab and slate cornice`);
    assert.ok(
      deckCornice.box.min.z > deckSlab.box.min.z + 1e-3 &&
        deckCornice.box.max.z < deckSlab.box.max.z - 1e-3,
      `${def.id}: viaduct cornice end faces must be inset from deck end faces`,
    );

    const coplanarPairs = findCrossMaterialCoplanarBoxPairs(parts);
    assert.equal(
      coplanarPairs.length,
      0,
      `${def.id}: expected zero cross-material coplanar box faces, found ${JSON.stringify(coplanarPairs)}`,
    );
  }
});

test('buildCastleCourtyard seats perimeter coping flush and stacks foundation piers above slate footings', () => {
  const district = JSON.parse(
    readFileSync(new URL('../shared/district.json', import.meta.url), 'utf8'),
  );
  const liveCourtyard = district.gothicModules.find((m) => m.id === 'gothic-grand-courtyard');
  assert.ok(liveCourtyard, 'expected gothic-grand-courtyard in shared/district.json');

  for (const def of [
    liveCourtyard,
    { id: 'courtyard-default', kind: 'castle-courtyard' },
    {
      id: 'courtyard-compact',
      kind: 'castle-courtyard',
      floor: 5.0,
      pierBase: 1.0,
      parapetHeight: 1.5,
    },
  ]) {
    const parts = buildSingleModuleParts(def);
    assert.equal(
      countConnectedComponents(parts),
      1,
      `${def.id}: courtyard deck, parapets, coping, and lanterns must form 1 connected component`,
    );

    const floor = def.floor ?? 0;
    const parapetH = def.parapetHeight ?? 1.35;
    const copingStrips = parts.filter(
      (p) =>
        p.geoKey === 'unit-box' &&
        p.matKey === 'dark-slate' &&
        Math.abs(p.box.max.y - p.box.min.y - 0.14) < 1e-3 &&
        p.box.min.y > floor + 0.5,
    );
    const parapetWalls = parts.filter(
      (p) =>
        p.geoKey === 'unit-box' &&
        p.matKey === 'weathered-stone' &&
        Math.abs(p.box.min.y - floor) < 1e-3 &&
        p.box.max.y <= floor + parapetH + 0.1,
    );
    assert.ok(copingStrips.length >= 4, `${def.id}: expected perimeter coping strips`);
    assert.equal(
      copingStrips.length,
      parapetWalls.length,
      `${def.id}: expected 1 coping strip per parapet wall`,
    );

    for (const coping of copingStrips) {
      const matchingWall = parapetWalls.find(
        (w) =>
          Math.abs(w.center.x - coping.center.x) < 1e-3 &&
          Math.abs(w.center.z - coping.center.z) < 1e-3,
      );
      assert.ok(matchingWall, `${def.id}: expected stone parapet wall directly beneath coping`);
      assert.ok(
        Math.abs(coping.box.min.y - matchingWall.box.max.y) < 1e-3,
        `${def.id}: courtyard coping bottom (${coping.box.min.y.toFixed(4)}) must sit flush on wall top (${matchingWall.box.max.y.toFixed(4)})`,
      );
    }

    const coplanarPairs = findCrossMaterialCoplanarBoxPairs(parts);
    assert.equal(
      coplanarPairs.length,
      0,
      `${def.id}: expected zero cross-material coplanar box faces, found ${JSON.stringify(coplanarPairs)}`,
    );
  }
});

test('gothic-candlelit-hall keeps all 10 stained-glass lancets unoccluded with zero cross-material Z-fighting', () => {
  const district = JSON.parse(
    readFileSync(new URL('../shared/district.json', import.meta.url), 'utf8'),
  );
  const liveHall = district.gothicModules.find((m) => m.id === 'gothic-candlelit-hall');
  assert.ok(liveHall, 'expected gothic-candlelit-hall in shared/district.json');

  const parts = buildSingleModuleParts(liveHall);
  const lancets = parts.filter((p) => p.geoKey === 'unit-box' && p.matKey === 'stained-glass');
  assert.equal(lancets.length, 10, 'gothic-candlelit-hall must emit 10 stained-glass lancets');

  const coplanarPairs = findCrossMaterialCoplanarBoxPairs(parts);
  assert.equal(
    coplanarPairs.length,
    0,
    `gothic-candlelit-hall: expected zero cross-material coplanar box faces, found ${JSON.stringify(coplanarPairs)}`,
  );
});

test('buildGothicCastleRuntime enforces GOTHIC_MAX_CHUNKS and near/far draw-call budgets on live shared/district.json across presets', () => {
  const district = JSON.parse(
    readFileSync(new URL('../shared/district.json', import.meta.url), 'utf8'),
  );
  assert.equal(district.gothicModules.length, 35);

  const scene = new THREE.Scene();
  const runtime = buildGothicCastleRuntime(scene, district.gothicModules);
  try {
    // Default cellSize matches GOTHIC_SPATIAL_CELL_SIZE (120) and stays within chunk budget.
    const baseStats = runtime.getStats();
    assert.equal(GOTHIC_SPATIAL_CELL_SIZE, 120);
    assert.ok(
      baseStats.chunks <= GOTHIC_MAX_CHUNKS,
      `default runtime chunks (${baseStats.chunks}) must stay <= ${GOTHIC_MAX_CHUNKS}`,
    );
    assert.ok(
      baseStats.chunks <= 29,
      `expected default runtime chunks (${baseStats.chunks}) <= 29 on live district data`,
    );
    assert.ok(baseStats.triangles <= GOTHIC_TRIANGLE_CEILING);
    assert.ok(baseStats.sharedMaterials <= GOTHIC_MATERIAL_CEILING);

    // Inside the castle: near-LOD draw calls stay at 16 (down from 20) and within ceiling.
    runtime.updateLod(new THREE.Vector3(0, 18.9, -560), 'high');
    const nearStats = runtime.getStats();
    assert.equal(nearStats.drawCalls, 16, 'expected 16 near-LOD draw calls inside castle');
    assert.equal(nearStats.nearChunks, 16);
    assert.equal(nearStats.farChunks, 0);
    assert.ok(nearStats.drawCalls <= GOTHIC_DRAW_CALL_CEILING);

    // From main plaza (0, 2, 0) and southern plaza (0, 5, -60) across all presets:
    // renders far-LOD silhouettes with 0 near chunks within chunk and draw-call ceilings.
    const viewpoints = [
      { label: 'main plaza', pos: new THREE.Vector3(0, 2, 0) },
      { label: 'southern plaza', pos: new THREE.Vector3(0, 5, -60) },
    ];
    for (const { label, pos } of viewpoints) {
      for (const preset of ['low', 'medium', 'high']) {
        runtime.updateLod(pos, preset);
        const st = runtime.getStats();
        assert.ok(
          st.chunks <= GOTHIC_MAX_CHUNKS,
          `${label} (${preset}): chunks (${st.chunks}) must stay <= ${GOTHIC_MAX_CHUNKS}`,
        );
        assert.equal(st.nearChunks, 0, `${label} (${preset}): expected 0 near chunks`);
        assert.ok(st.farChunks > 0, `${label} (${preset}): expected far-LOD silhouette chunks`);
        assert.equal(st.drawCalls, st.farChunks);
        assert.ok(
          st.drawCalls <= GOTHIC_DRAW_CALL_CEILING,
          `${label} (${preset}): drawCalls (${st.drawCalls}) must stay <= ${GOTHIC_DRAW_CALL_CEILING}`,
        );
        assert.ok(
          st.visibleTriangles > 0 && st.visibleTriangles < nearStats.visibleTriangles,
          `${label} (${preset}): expected reduced far-LOD silhouette triangles`,
        );
      }
    }
  } finally {
    runtime.dispose();
  }
});

test('buildGothicCastleRuntime with explicit cellSize: 48 converges within GOTHIC_MAX_CHUNKS with zero stranded sparse-level chunks', () => {
  const district = JSON.parse(
    readFileSync(new URL('../shared/district.json', import.meta.url), 'utf8'),
  );
  const scene = new THREE.Scene();
  const runtime = buildGothicCastleRuntime(scene, district.gothicModules, { cellSize: 48 });
  try {
    const stats = runtime.getStats();
    assert.ok(
      stats.chunks > 0 && stats.chunks <= GOTHIC_MAX_CHUNKS,
      `cellSize=48 chunks (${stats.chunks}) must converge <= ${GOTHIC_MAX_CHUNKS}`,
    );
    assert.ok(stats.drawCalls <= GOTHIC_DRAW_CALL_CEILING);
    assert.ok(stats.triangles <= GOTHIC_TRIANGLE_CEILING);
    assert.ok(stats.sharedMaterials <= GOTHIC_MATERIAL_CEILING);

    // Every coarsened chunk must share the same coarsening level prefix (no stranded c2/c3 sparse chunks).
    const levelPrefixes = new Set(
      runtime.group.children
        .filter((child) => child.isBatchedMesh)
        .map((child) => {
          const match = /^Gothic_(c\d+)_/.exec(child.name);
          return match ? match[1] : 'level0';
        }),
    );
    assert.equal(
      levelPrefixes.size,
      1,
      `expected all coarsened chunks at a single level, got ${Array.from(levelPrefixes).join(', ')}`,
    );
  } finally {
    runtime.dispose();
  }
});

test('live shared/district.json eliminates cross-module overlaps across courtyard windows, wing stairs, upper galleries, balconies, and north ramparts', () => {
  const district = JSON.parse(
    readFileSync(new URL('../shared/district.json', import.meta.url), 'utf8'),
  );
  const byId = new Map(district.gothicModules.map((m) => [m.id, m]));
  const clientNav = createNavigation(district);

  // 1. Courtyard stained-glass windows sit on the 1.35 m parapet (floor=20.25, |x|=18.28),
  // expose 100% of lancet glass above courtyard parapets/coping, and include enclosing masonry surround piers.
  const courtyardDef = byId.get('gothic-grand-courtyard');
  assert.ok(courtyardDef, 'expected gothic-grand-courtyard in shared/district.json');
  const courtyardParts = buildSingleModuleParts(courtyardDef);
  const courtyardParapets = courtyardParts.filter(
    (p) =>
      p.geoKey === 'unit-box' &&
      (p.matKey === 'weathered-stone' || p.matKey === 'dark-slate') &&
      p.box.min.y >= courtyardDef.floor - 0.01 &&
      p.box.max.y <= courtyardDef.floor + 1.5 &&
      Math.abs(p.center.x) >= 17.5,
  );
  assert.ok(courtyardParapets.length >= 4, 'expected east/west courtyard parapet walls and coping');
  const parapetMaxY = Math.max(...courtyardParapets.map((p) => p.box.max.y));

  for (const winId of [
    'gothic-window-w1',
    'gothic-window-w2',
    'gothic-window-e1',
    'gothic-window-e2',
  ]) {
    const winDef = byId.get(winId);
    assert.ok(winDef, `expected ${winId} in shared/district.json`);
    assert.equal(winDef.floor, 20.25, `${winId} must sit at floor=20.25 on top of parapet`);
    assert.equal(
      Math.abs(winDef.x),
      18.28,
      `${winId} must center on the 0.56 m courtyard parapet (|x|=18.28)`,
    );

    const winParts = buildSingleModuleParts(winDef);
    const masonryParts = winParts.filter(
      (p) => p.matKey === 'weathered-stone' || p.matKey === 'dark-slate',
    );
    assert.equal(
      countConnectedComponents(masonryParts),
      1,
      `${winId}: sill, jambs, lintel, surround piers, and caps must form 1 connected masonry frame`,
    );

    const lancets = winParts.filter((p) => p.geoKey === 'unit-box' && p.matKey === 'stained-glass');
    assert.equal(lancets.length, 2, `${winId}: expected 2 stained-glass lancet panes`);
    for (const lancet of lancets) {
      assert.ok(
        lancet.box.min.y > parapetMaxY + 0.05,
        `${winId}: lancet bottom (${lancet.box.min.y.toFixed(3)}) must clear parapet/coping top (${parapetMaxY.toFixed(3)})`,
      );
      for (const parapet of courtyardParapets) {
        assert.equal(
          lancet.box.intersectsBox(parapet.box),
          false,
          `${winId}: stained-glass lancet must not intersect courtyard parapet`,
        );
      }
    }

    const surroundPiers = winParts.filter(
      (p) =>
        p.geoKey === 'unit-box' &&
        p.matKey === 'weathered-stone' &&
        Math.abs(p.box.min.y - winDef.floor) < 1e-3 &&
        Math.abs(p.box.max.y - (winDef.floor + winDef.height)) < 1e-3,
    );
    assert.equal(
      surroundPiers.length,
      2,
      `${winId}: expected 2 full-height enclosing masonry surround piers`,
    );
    const pierCaps = winParts.filter(
      (p) =>
        p.geoKey === 'unit-box' &&
        p.matKey === 'dark-slate' &&
        Math.abs(p.box.min.y - (winDef.floor + winDef.height)) < 1e-3,
    );
    assert.equal(pierCaps.length, 2, `${winId}: expected 2 dark-slate caps on surround piers`);
  }

  // 2. Wing staircases terminate top landings, end posts, and colliders at north <= 591.00.
  for (const [stairId, galleryId, sideX] of [
    ['gothic-stair-west', 'gothic-gallery-west', -13.5],
    ['gothic-stair-east', 'gothic-gallery-east', 13.5],
  ]) {
    const stairDef = byId.get(stairId);
    const galleryDef = byId.get(galleryId);
    assert.ok(stairDef && galleryDef, `expected ${stairId} and ${galleryId}`);
    const galleryMinNorth = galleryDef.north - galleryDef.length * 0.5;
    assert.ok(
      Math.abs(galleryMinNorth - 591.0) < 1e-3,
      `${galleryId}: expected south start at north=591.00, got ${galleryMinNorth}`,
    );

    const stairParts = buildSingleModuleParts(stairDef);
    const stairWalkwayParts = stairParts.filter((p) => p.box.max.y >= galleryDef.floor - 0.5);
    const stairMaxNorth = Math.max(...stairWalkwayParts.map((p) => -p.box.min.z));
    assert.ok(
      stairMaxNorth <= galleryMinNorth + 1e-3,
      `${stairId}: landing and end-post max north (${stairMaxNorth.toFixed(4)}) must terminate <= ${galleryMinNorth.toFixed(2)}`,
    );

    const stairColliders = deriveGothicColliders([stairDef]);
    for (const b of stairColliders.boxes) {
      assert.ok(
        b[3] <= galleryMinNorth + 1e-3,
        `${stairId}: collider box max north (${b[3].toFixed(4)}) must terminate <= ${galleryMinNorth.toFixed(2)}`,
      );
    }
    const topLandingWalk = stairColliders.walks.find((w) => Math.abs(w[5] - 23.7) < 1e-3);
    assert.ok(topLandingWalk, `${stairId}: expected top landing walk surface at floor=23.7`);
    assert.ok(
      Math.abs(topLandingWalk[4] - galleryMinNorth) < 1e-3,
      `${stairId}: top landing north edge (${topLandingWalk[4]}) must meet ${galleryId} flush at ${galleryMinNorth}`,
    );

    // Continuous stair-to-gallery transition across north=591.00 with client/server parity.
    assert.equal(clientNav.moveFloor(sideX, 590.2, sideX, 591.8, 23.7), 23.7);
    assert.equal(serverNav.moveFloor(sideX, 590.2, sideX, 591.8, 23.7), 23.7);
  }

  // 3. Upper galleries stay clear of the 3.2 m balcony entrances (north=606.50..609.70)
  // while connecting continuously to north ramparts at north=606.32.
  for (const [galleryId, balconyId, rampartId, sideSign] of [
    ['gothic-gallery-west', 'gothic-balcony-west', 'gothic-rampart-north-west', -1],
    ['gothic-gallery-east', 'gothic-balcony-east', 'gothic-rampart-north-east', 1],
  ]) {
    const galleryDef = byId.get(galleryId);
    const balconyDef = byId.get(balconyId);
    const rampartDef = byId.get(rampartId);
    assert.ok(galleryDef && balconyDef && rampartDef);

    const entranceMinNorth = balconyDef.north - balconyDef.width * 0.5;
    const entranceMaxNorth = balconyDef.north + balconyDef.width * 0.5;
    assert.ok(
      Math.abs(entranceMinNorth - 606.5) < 1e-3 && Math.abs(entranceMaxNorth - 609.7) < 1e-3,
      `${balconyId}: expected 3.2 m entrance at north=606.50..609.70`,
    );

    const { parts: galleryParts, farParts: galleryFarParts } = buildSingleModuleWithFar(galleryDef);
    const galleryDeckParts = [...galleryParts, ...galleryFarParts].filter(
      (p) => p.box.max.y >= galleryDef.floor - 0.5,
    );
    const galleryVisualMaxNorth = Math.max(...galleryDeckParts.map((p) => -p.box.min.z));
    assert.ok(
      galleryVisualMaxNorth < entranceMinNorth - 1e-3,
      `${galleryId}: near/far visual max north (${galleryVisualMaxNorth.toFixed(4)}) must stay south of ${balconyId} entrance (${entranceMinNorth.toFixed(2)})`,
    );

    const galleryColliders = deriveGothicColliders([galleryDef]);
    for (const b of galleryColliders.boxes) {
      assert.ok(
        b[3] < entranceMinNorth - 1e-3,
        `${galleryId}: parapet collider max north (${b[3].toFixed(4)}) must stay south of ${balconyId} entrance (${entranceMinNorth.toFixed(2)})`,
      );
    }

    // Gallery walkable deck connects flush to north rampart walkable deck with zero gap.
    const rampartColliders = deriveGothicColliders([rampartDef]);
    const galleryWalk = galleryColliders.walks[0];
    const rampartWalk = rampartColliders.walks[0];
    assert.ok(galleryWalk && rampartWalk);
    assert.ok(
      Math.abs(galleryWalk[4] - rampartWalk[3]) < 1e-3,
      `${galleryId} north walk edge (${galleryWalk[4]}) must meet ${rampartId} south walk edge (${rampartWalk[3]}) with zero gap`,
    );
    assert.equal(clientNav.moveFloor(sideSign * 13.5, 605.8, sideSign * 13.5, 607.0, 23.7), 23.7);
    assert.equal(serverNav.moveFloor(sideSign * 13.5, 605.8, sideSign * 13.5, 607.0, 23.7), 23.7);

    // Full 3.2 m balcony entrance (accounting for 0.35 m player radius) is unobstructed in client & server nav.
    for (const probeN of [606.9, 607.5, 608.1, 608.7, 609.3]) {
      assert.equal(
        clientNav.moveFloor(sideSign * 14.5, probeN, sideSign * 16.5, probeN, 23.7),
        23.7,
        `${balconyId}: client balcony entry must be unobstructed at north=${probeN}`,
      );
      assert.equal(
        serverNav.moveFloor(sideSign * 14.5, probeN, sideSign * 16.5, probeN, 23.7),
        23.7,
        `${balconyId}: server balcony entry must be unobstructed at north=${probeN}`,
      );
    }
  }

  // 4. Total Gothic Castle stays within triangle, draw-call, and material ceilings.
  const scene = new THREE.Scene();
  const built = buildGothicCastleModules(scene, district.gothicModules);
  try {
    const stats = built.getStats();
    assert.ok(
      stats.triangles <= GOTHIC_TRIANGLE_CEILING,
      `triangles (${stats.triangles}) must stay <= ${GOTHIC_TRIANGLE_CEILING}`,
    );
    assert.ok(
      stats.drawCalls <= GOTHIC_DRAW_CALL_CEILING,
      `drawCalls (${stats.drawCalls}) must stay <= ${GOTHIC_DRAW_CALL_CEILING}`,
    );
    assert.ok(
      stats.sharedMaterials <= GOTHIC_MATERIAL_CEILING,
      `sharedMaterials (${stats.sharedMaterials}) must stay <= ${GOTHIC_MATERIAL_CEILING}`,
    );
  } finally {
    built.dispose();
  }
});

test('buildCandlelitHall seals north/south gables and south portal header without static dummy candles or Z-fighting', () => {
  const district = JSON.parse(
    readFileSync(new URL('../shared/district.json', import.meta.url), 'utf8'),
  );
  const liveHall = district.gothicModules.find((m) => m.id === 'gothic-candlelit-hall');
  assert.ok(liveHall, 'expected gothic-candlelit-hall in shared/district.json');

  const parts = buildSingleModuleParts(liveHall);

  // Zero obsolete static dummy candles (lantern-orb instances).
  const orbs = parts.filter((p) => p.geoKey === 'lantern-orb');
  assert.equal(orbs.length, 0, 'buildCandlelitHall must emit zero static lantern-orb instances');

  // Two weathered-stone gable prisms sealing north and south gable triangles up to roof underside.
  const gables = parts.filter((p) => p.geoKey === 'gable-prism');
  assert.equal(gables.length, 2, 'gothic-candlelit-hall must emit north and south gable prisms');
  const wallTopY = liveHall.floor + liveHall.height;
  for (const gable of gables) {
    assert.equal(gable.matKey, 'weathered-stone');
    assert.ok(
      Math.abs(gable.box.min.y - wallTopY) < 1e-3,
      `gable base (${gable.box.min.y.toFixed(4)}) must sit at floor + height (${wallTopY})`,
    );
    assert.ok(
      gable.box.max.y > wallTopY + 2.5 && gable.box.max.y < wallTopY + 2.9,
      `gable apex (${gable.box.max.y.toFixed(4)}) must reach roof underside without poking through roof top`,
    );
  }

  // South header lintel closes the 0.60 m strip above gothic-hall-portal (apex y = 26.70).
  const southLintels = parts.filter(
    (p) =>
      p.geoKey === 'unit-box' &&
      p.matKey === 'weathered-stone' &&
      Math.abs(p.box.max.y - wallTopY) < 1e-3 &&
      p.box.min.y > wallTopY - 0.7 &&
      p.box.min.y <= liveHall.floor + 7.8 + 1e-3 &&
      Math.abs(p.center.x - liveHall.x) < 1e-3,
  );
  assert.equal(
    southLintels.length,
    1,
    'gothic-candlelit-hall must emit 1 south header lintel closing the strip above gothic-hall-portal',
  );

  // All 10 stained-glass lancets remain intact and zero cross-material coplanar box faces exist.
  const lancets = parts.filter((p) => p.geoKey === 'unit-box' && p.matKey === 'stained-glass');
  assert.equal(lancets.length, 10, 'gothic-candlelit-hall must preserve 10 stained-glass lancets');
  const coplanarPairs = findCrossMaterialCoplanarBoxPairs(parts);
  assert.equal(
    coplanarPairs.length,
    0,
    `gothic-candlelit-hall: expected zero cross-material coplanar box faces, found ${JSON.stringify(coplanarPairs)}`,
  );

  // Short hall clamps south header lintel so archway clearance stays >= GOTHIC_CLEARANCE.MIN_ARCH_HEIGHT.
  const shortHall = {
    id: 'hall-short-opening',
    kind: 'candlelit-hall',
    x: 0,
    north: 0,
    floor: 5.0,
    width: 8.0,
    length: 16.0,
    height: 3.2,
    southOpening: 4.0,
  };
  const shortParts = buildSingleModuleParts(shortHall);
  const shortHeight = Math.max(GOTHIC_CLEARANCE.MIN_CORRIDOR_HEIGHT, shortHall.height);
  const shortTopY = shortHall.floor + shortHeight;
  const shortLintel = shortParts.find(
    (p) =>
      p.geoKey === 'unit-box' &&
      p.matKey === 'weathered-stone' &&
      Math.abs(p.box.max.y - shortTopY) < 1e-3 &&
      p.box.min.y > shortHall.floor + 2.5 &&
      Math.abs(p.center.x) < 1e-3 &&
      p.center.z > 0,
  );
  assert.ok(shortLintel, 'short hall with southOpening must still emit a clamped header lintel');
  assert.ok(
    shortLintel.box.min.y >= shortHall.floor + GOTHIC_CLEARANCE.MIN_ARCH_HEIGHT - 1e-3,
    `short hall lintel bottom (${shortLintel.box.min.y.toFixed(4)}) must stay >= floor + MIN_ARCH_HEIGHT (${shortHall.floor + GOTHIC_CLEARANCE.MIN_ARCH_HEIGHT})`,
  );

  // Non-zero yaw rotates both gable prisms and respects closeNorth: false.
  const rotatedHall = {
    id: 'hall-rotated',
    kind: 'candlelit-hall',
    x: 12,
    north: 40,
    floor: 2,
    yaw: 0.65,
    width: 10,
    length: 20,
    height: 8,
    closeNorth: false,
    southOpening: 5,
  };
  const rotatedParts = buildSingleModuleParts(rotatedHall);
  const rotatedGables = rotatedParts.filter((p) => p.geoKey === 'gable-prism');
  assert.equal(
    rotatedGables.length,
    1,
    'closeNorth: false with southOpening > 0 must emit only the south gable prism',
  );
  assert.equal(
    rotatedParts.filter((p) => p.geoKey === 'lantern-orb').length,
    0,
    'rotated hall must emit zero lantern-orb instances',
  );

  // Full Gothic district stays well under GOTHIC_TRIANGLE_CEILING with gable-prism batched into weathered-stone.
  const scene = new THREE.Scene();
  const built = buildGothicCastleModules(scene, district.gothicModules);
  try {
    const stats = built.getStats();
    assert.ok(
      stats.triangles <= GOTHIC_TRIANGLE_CEILING,
      `triangles (${stats.triangles}) must stay <= ${GOTHIC_TRIANGLE_CEILING}`,
    );
    assert.ok(
      stats.sharedMaterials <= GOTHIC_MATERIAL_CEILING,
      `sharedMaterials (${stats.sharedMaterials}) must stay <= ${GOTHIC_MATERIAL_CEILING}`,
    );
  } finally {
    built.dispose();
  }
});

test('deriveCandlelitHall emits overhead roof collider that clips upward roof and gable camera rays without blocking hall walking', () => {
  const district = JSON.parse(
    readFileSync(new URL('../shared/district.json', import.meta.url), 'utf8'),
  );
  const nav = createNavigation(district);

  // Player can still stand on the hall floor and through the south portal.
  assert.equal(nav.canStand(0, 592.5, 18.9), true, 'canStand must stay true at hall center');
  assert.equal(nav.canStand(0, 580.0, 18.9), true, 'canStand must stay true at south portal');

  // Upward ceiling ray and north/south gable rays are clipped (< 1).
  const ceilingClip = nav.clipCameraSegment(0, 592.5, 20.55, 0, 590.5, 30.0, 0.24);
  assert.ok(
    ceilingClip < 1,
    `expected upward ceiling camera ray to clip (< 1), got ${ceilingClip}`,
  );
  const northGableClip = nav.clipCameraSegment(0, 604, 28.0, 0, 607, 28.5, 0.24);
  assert.ok(
    northGableClip < 1,
    `expected north gable camera ray to clip (< 1), got ${northGableClip}`,
  );
  const southGableClip = nav.clipCameraSegment(0, 581, 28.0, 0, 578, 28.5, 0.24);
  assert.ok(
    southGableClip < 1,
    `expected south gable camera ray to clip (< 1), got ${southGableClip}`,
  );

  // Rotated candlelit-hall emits a valid OBB roof collider that also clips upward camera rays.
  const rotatedDef = {
    id: 'hall-rotated-collider',
    kind: 'candlelit-hall',
    x: 20,
    north: 80,
    floor: 4,
    yaw: 0.7,
    width: 10,
    length: 20,
    height: 8,
    southOpening: 5,
  };
  const rotatedColliders = deriveGothicColliders([rotatedDef]);
  assert.ok(
    rotatedColliders.obbs.some((obb) => Math.abs(obb[6] - 12) < 1e-3 && obb[7] > 14.5),
    'rotated candlelit-hall must emit an OBB roof collider from floor + height to roof ridge top',
  );
  const rotNav = createNavigation({
    gothicModules: [rotatedDef],
    walks: [],
    boxes: [],
    obbs: [],
    circles: [],
    quads: [],
  });
  assert.equal(rotNav.canStand(20, 80, 4), true, 'canStand must stay true on rotated hall floor');
  const rotCeilingClip = rotNav.clipCameraSegment(20, 80, 5.65, 20, 80, 15.0, 0.24);
  assert.ok(
    rotCeilingClip < 1,
    `expected rotated hall upward ceiling camera ray to clip (< 1), got ${rotCeilingClip}`,
  );
});

test('deriveGothicStaircase and buildGothicStaircase support independent topLandingDepth and bottomLandingDepth with fallback to landingDepth', () => {
  const stairDef = {
    id: 'stair-asymmetric',
    kind: 'gothic-staircase',
    x: 0,
    north: 100,
    floor: 10,
    width: 3.8,
    run: 9.0,
    rise: 6.0,
    landingDepth: 2.8,
    topLandingDepth: 1.8,
    bottomLandingDepth: 2.4,
    pierBase: -5,
    groundBottomLanding: true,
  };
  const derived = deriveGothicColliders([stairDef]);
  const bottomWalk = derived.walks.find((w) => Math.abs(w[5] - 10) < 1e-3);
  const topWalk = derived.walks.find((w) => Math.abs(w[5] - 16) < 1e-3);
  assert.ok(bottomWalk && topWalk, 'expected both bottom and top landing walk surfaces');
  assert.ok(
    Math.abs(bottomWalk[3] - (100 - 4.5 - 2.4)) < 1e-3 &&
      Math.abs(bottomWalk[4] - (100 - 4.5)) < 1e-3,
    `bottom landing walk N bounds must respect bottomLandingDepth=2.4, got [${bottomWalk[3]}, ${bottomWalk[4]}]`,
  );
  assert.ok(
    Math.abs(bottomWalk[1] - -2.18) < 1e-3 && Math.abs(bottomWalk[2] - 2.18) < 1e-3,
    `bottom landing walk X bounds must match full slab width +-2.18, got [${bottomWalk[1]}, ${bottomWalk[2]}]`,
  );
  assert.ok(
    Math.abs(topWalk[3] - (100 + 4.5)) < 1e-3 && Math.abs(topWalk[4] - (100 + 4.5 + 1.8)) < 1e-3,
    `top landing walk N bounds must respect topLandingDepth=1.8, got [${topWalk[3]}, ${topWalk[4]}]`,
  );

  const parts = buildSingleModuleParts(stairDef);
  const deckParts = parts.filter((p) => p.box.max.y >= stairDef.floor - 0.5);
  const maxNorth = Math.max(...deckParts.map((p) => -p.box.min.z));
  const minNorth = Math.min(...deckParts.map((p) => -p.box.max.z));
  assert.ok(
    Math.abs(maxNorth - (100 + 4.5 + 1.8)) < 1e-3,
    `visual top landing must end at north=106.30, got ${maxNorth.toFixed(3)}`,
  );
  assert.ok(
    Math.abs(minNorth - (100 - 4.5 - 2.4)) < 1e-3,
    `visual bottom landing must reach north=93.10, got ${minNorth.toFixed(3)}`,
  );
});

test('live shared/district.json aligns Almena Norte ramparts, stair tower landings, and north corner turrets with zero clips or air gaps', () => {
  const district = JSON.parse(
    readFileSync(new URL('../shared/district.json', import.meta.url), 'utf8'),
  );
  const byId = new Map(district.gothicModules.map((m) => [m.id, m]));
  const clientNav = createNavigation(district);

  // 1. Ramparts stop flush at |x| = 2.18 (outer face of gothic-stair-tower balustrades),
  //    unblocking full 3.80 m stair width at x = +-1.5 and continuous Almena Norte walking.
  const rw = byId.get('gothic-rampart-north-west');
  const re = byId.get('gothic-rampart-north-east');
  assert.ok(rw && re);
  assert.ok(Math.abs(rw.x + rw.length * 0.5 - -2.18) < 1e-3, 'west rampart must stop at x=-2.18');
  assert.ok(Math.abs(re.x - re.length * 0.5 - 2.18) < 1e-3, 'east rampart must stop at x=+2.18');

  for (const sx of [-1.5, 1.5]) {
    const cf = clientNav.moveFloor(sx, 608.0, sx, 611.0, 23.7);
    const sf = serverNav.moveFloor(sx, 608.0, sx, 611.0, 23.7);
    assert.ok(cf !== undefined && sf !== undefined, `stair entry at x=${sx} must be unobstructed`);
    assert.equal(cf, sf, `client/server stair moveFloor parity at x=${sx}`);
  }

  // Continuous walking along Almena Norte from x = -17.0 to x = +17.0 at north = 608.1.
  let cx = -17.0;
  for (let step = 1; step <= 120; step++) {
    const nx = -17.0 + (34.0 * step) / 120;
    const cf = clientNav.moveFloor(cx, 608.1, nx, 608.1, 23.7);
    const sf = serverNav.moveFloor(cx, 608.1, nx, 608.1, 23.7);
    assert.equal(cf, 23.7, `client Almena Norte walk blocked at x=${nx.toFixed(2)}`);
    assert.equal(sf, 23.7, `server Almena Norte walk blocked at x=${nx.toFixed(2)}`);
    cx = nx;
  }

  // 2. gothic-stair-tower top landing terminates flush at gothic-clock-tower south edge (north = 619.80).
  const stairTower = byId.get('gothic-stair-tower');
  const clockTower = byId.get('gothic-clock-tower');
  assert.ok(stairTower && clockTower);
  const clockSouthEdge = clockTower.north - clockTower.width * 0.5;
  assert.ok(Math.abs(clockSouthEdge - 619.8) < 1e-3);

  const towerStairColliders = deriveGothicColliders([stairTower]);
  const towerTopWalk = towerStairColliders.walks.find((w) => Math.abs(w[5] - 29.7) < 1e-3);
  assert.ok(towerTopWalk, 'expected gothic-stair-tower top landing walk at floor=29.7');
  assert.ok(
    Math.abs(towerTopWalk[4] - clockSouthEdge) < 1e-3,
    `gothic-stair-tower top landing (${towerTopWalk[4]}) must meet clock tower flush at ${clockSouthEdge}`,
  );
  for (const box of towerStairColliders.boxes) {
    assert.ok(
      box[3] <= clockSouthEdge + 1e-3,
      `gothic-stair-tower collider max north (${box[3]}) must not protrude past ${clockSouthEdge}`,
    );
  }
  const towerStairParts = buildSingleModuleParts(stairTower);
  const towerStairDeckParts = towerStairParts.filter((p) => p.box.max.y >= 29.0);
  const towerStairMaxN = Math.max(...towerStairDeckParts.map((p) => -p.box.min.z));
  assert.ok(
    towerStairMaxN <= clockSouthEdge + 1e-3,
    `gothic-stair-tower visual top landing max north (${towerStairMaxN.toFixed(4)}) must terminate <= ${clockSouthEdge}`,
  );

  // 3. gothic-turret-nw and gothic-turret-ne dock flush against balcony outer north parapets (north = 609.98).
  for (const [turretId, balconyId] of [
    ['gothic-turret-nw', 'gothic-balcony-west'],
    ['gothic-turret-ne', 'gothic-balcony-east'],
  ]) {
    const turret = byId.get(turretId);
    const balcony = byId.get(balconyId);
    assert.ok(turret && balcony);
    const balconyOuterNorth = balcony.north + balcony.width * 0.5 + (balcony.railThickness ?? 0.28);
    const turretSouthPerimeter = turret.north - turret.radius;
    assert.ok(
      Math.abs(turretSouthPerimeter - balconyOuterNorth) < 1e-3,
      `${turretId} south perimeter (${turretSouthPerimeter.toFixed(3)}) must contact ${balconyId} outer north parapet (${balconyOuterNorth.toFixed(3)}) with 0.00 m gap`,
    );
  }
});

test('deriveClockAstronomyTower and buildClockAstronomyTower support multi-tier upperDeckHeight belfry traversal, parapets, headroom, and farLod', () => {
  const towerDef = {
    id: 'multi-tier-clock',
    kind: 'clock-astronomy-tower',
    x: 0,
    north: 40,
    floor: 18.9,
    foundationBase: -20.25,
    width: 10.4,
    shaftHeight: 10.8,
    upperDeckHeight: 15.3,
    spireHeight: 16,
    entrySide: 'south',
    entryWidth: 3.8,
    region: 'Torre del Reloj y Astronomía',
  };
  assert.deepEqual(validateGothicModule(towerDef), []);

  // Reject invalid upperDeckHeight or too-narrow tower width for helical stair.
  assert.ok(
    validateGothicModule({ ...towerDef, upperDeckHeight: -2 }).some((e) =>
      e.includes('upperDeckHeight'),
    ),
  );
  assert.ok(
    validateGothicModule({ ...towerDef, width: 4.8 }).some((e) => e.includes('too narrow')),
  );

  const nav = createNavigation({
    walks: [],
    quads: [],
    boxes: [],
    obbs: [],
    circles: [],
    gothicModules: [towerDef],
  });

  // Flood-fill on 0.5 m grid from lower deck center (0, 40, 29.70) must climb helical stairs to 45.00 m.
  const key = (x, n, f) => `${Math.round(x * 2)},${Math.round(n * 2)},${Math.round(f * 2)}`;
  const start = [0, 40, 29.7];
  const visited = new Map([[key(...start), start]]);
  const queue = [start];
  let maxY = 29.7;
  const dirs = [
    [0.5, 0],
    [-0.5, 0],
    [0, 0.5],
    [0, -0.5],
  ];
  while (queue.length > 0) {
    const [cx, cn, cf] = queue.shift();
    if (cf > maxY) maxY = cf;
    for (const [dx, dn] of dirs) {
      const nx = cx + dx;
      const nn = cn + dn;
      const nf = nav.moveFloor(cx, cn, nx, nn, cf);
      if (nf === undefined) continue;
      const k = key(nx, nn, nf);
      if (!visited.has(k)) {
        visited.set(k, [nx, nn, nf]);
        queue.push([nx, nn, nf]);
      }
    }
  }
  assert.ok(
    maxY >= 45.0 - 1e-3,
    `expected multi-tier clock tower flood-fill to reach 45.00 m, got ${maxY.toFixed(2)} m`,
  );

  // Upper 45.00 m deck perimeter parapets block falling off all 4 sides.
  assert.equal(nav.canStand(0, 40, 45.0), true, 'center of 45.00 m belfry deck must be walkable');
  assert.equal(nav.canStand(0, 45.0, 45.0), false, 'upper north parapet must block player');
  assert.equal(nav.canStand(0, 35.0, 45.0), false, 'upper south parapet must block player');
  assert.equal(nav.canStand(5.0, 40, 45.0), false, 'upper east parapet must block player');
  assert.equal(nav.canStand(-5.0, 40, 45.0), false, 'upper west parapet must block player');

  // Visual canopy and spire seat cleanly on upperDeckFloor (45.00 m) in both near and far LOD.
  const { parts, farParts } = buildSingleModuleWithFar(towerDef);
  const nearSpire = parts.find((p) => p.geoKey === 'conical-spire');
  const farSpire = farParts.find((p) => p.geoKey === 'conical-spire');
  assert.ok(nearSpire && farSpire, 'expected near and far conical spire');
  assert.ok(
    Math.abs(nearSpire.box.min.y - (45.0 + 3.4 + 0.24)) < 0.02,
    `expected near spire base at 48.64 m, got ${nearSpire.box.min.y.toFixed(3)}`,
  );
  assert.ok(
    Math.abs(farSpire.box.min.y - (45.0 + 3.4 + 0.24)) < 0.02,
    `expected far spire base at 48.64 m, got ${farSpire.box.min.y.toFixed(3)}`,
  );

  // Wrought-iron stanchions bridge stone balustrades and iron handrails on every sloped flight
  // and on the upper stairwell guardrail across all four entrySide orientations, non-zero yaw,
  // all lastWall orientations (0..3), and custom parapetHeight values.
  const verifyBelfryStanchions = (cfg, label) => {
    const builtParts = buildSingleModuleParts(cfg);
    const cfgYaw = cfg.yaw ?? 0;
    const cosY = Math.cos(cfgYaw);
    const sinY = Math.sin(cfgYaw);
    const toLocal = (wx, wz) => {
      const dx = wx - cfg.x;
      const dn = -wz - cfg.north;
      return [dx * cosY + dn * sinY, -dx * sinY + dn * cosY];
    };

    const wallT = cfg.wallThickness ?? 0.52;
    const halfW = cfg.width * 0.5;
    const innerHalf = Math.max(1.4, halfW - wallT);
    const parapetH = cfg.parapetHeight ?? GOTHIC_CLEARANCE.PARAPET_HEIGHT;
    const deckFloor = cfg.floor + cfg.shaftHeight;
    const upperDeckFloor = deckFloor + cfg.upperDeckHeight;
    const stairW = Math.max(GOTHIC_CLEARANCE.MIN_STAIR_WIDTH, Math.min(2.0, innerHalf * 0.45));
    const atriumHalf = Math.max(0.5, innerHalf - stairW);
    const flightRun = atriumHalf * 2;
    const flightCount = Math.max(4, Math.ceil(cfg.upperDeckHeight / (flightRun * 0.65)));
    const risePerFlight = cfg.upperDeckHeight / flightCount;
    const startWall = cfg.entrySide === 'west' ? 2 : 0;
    const innerRailT = 0.24;
    const innerRailOffset = atriumHalf - innerRailT * 0.5;
    const expectedFlightStanchions = Math.max(3, Math.min(10, Math.round(flightRun / 1.1)));
    const guardSpan = innerHalf + atriumHalf;
    const expectedGuardStanchions = Math.max(2, Math.min(10, Math.round(guardSpan / 1.1)));
    const expectedStanchionH = parapetH * 0.5;

    const stanchions = builtParts.filter(
      (p) =>
        p.geoKey === 'unit-box' &&
        p.matKey === 'wrought-iron' &&
        p.center.y >= deckFloor &&
        p.center.y <= upperDeckFloor + parapetH + 0.1 &&
        Math.abs(p.box.max.y - p.box.min.y - expectedStanchionH) < 0.01 &&
        p.box.max.x - p.box.min.x < 0.12 &&
        p.box.max.z - p.box.min.z < 0.12,
    );

    const guardStanchions = stanchions.filter(
      (p) => Math.abs(p.center.y - (upperDeckFloor + parapetH * 0.75)) < 0.01,
    );
    const flightStanchions = stanchions.filter(
      (p) => Math.abs(p.center.y - (upperDeckFloor + parapetH * 0.75)) >= 0.01,
    );

    assert.equal(
      flightStanchions.length,
      flightCount * expectedFlightStanchions,
      `${label}: expected ${flightCount * expectedFlightStanchions} sloped flight stanchions, got ${flightStanchions.length}`,
    );
    assert.equal(
      guardStanchions.length,
      expectedGuardStanchions,
      `${label}: expected ${expectedGuardStanchions} upper guardrail stanchions, got ${guardStanchions.length}`,
    );

    for (let i = 0; i < flightCount; i++) {
      const wallIdx = (startWall + i) % 4;
      const y0 = deckFloor + i * risePerFlight;
      const y1 = i === flightCount - 1 ? upperDeckFloor : deckFloor + (i + 1) * risePerFlight;
      const perFlight = flightStanchions.filter((p) => {
        const [lx, ln] = toLocal(p.center.x, p.center.z);
        const onCenterline =
          (wallIdx === 0 && Math.abs(lx + innerRailOffset) < 0.02) ||
          (wallIdx === 1 && Math.abs(ln - innerRailOffset) < 0.02) ||
          (wallIdx === 2 && Math.abs(lx - innerRailOffset) < 0.02) ||
          (wallIdx === 3 && Math.abs(ln + innerRailOffset) < 0.02);
        return onCenterline && p.center.y >= y0 + parapetH * 0.5 && p.center.y <= y1 + parapetH;
      });
      assert.equal(
        perFlight.length,
        expectedFlightStanchions,
        `${label}: flight ${i} (wallIdx=${wallIdx}) expected ${expectedFlightStanchions} stanchions, got ${perFlight.length}`,
      );
      for (const st of perFlight) {
        const [lx, ln] = toLocal(st.center.x, st.center.z);
        const along = wallIdx === 0 ? ln : wallIdx === 1 ? lx : wallIdx === 2 ? -ln : -lx;
        const t = (along + atriumHalf) / flightRun;
        const stairY = y0 + t * (y1 - y0);
        assert.ok(
          st.box.min.y <= stairY + parapetH * 0.64 + 1e-4,
          `${label}: flight ${i} stanchion bottom (${st.box.min.y.toFixed(3)}) must embed in stone balustrade`,
        );
        assert.ok(
          st.box.max.y >= stairY + parapetH - 0.05 - 1e-4 &&
            st.box.max.y <= stairY + parapetH + 0.05 + 1e-4,
          `${label}: flight ${i} stanchion top (${st.box.max.y.toFixed(3)}) must embed in iron handrail`,
        );
      }
    }

    const lastWall = (startWall + flightCount - 1) % 4;
    for (const st of guardStanchions) {
      const [lx, ln] = toLocal(st.center.x, st.center.z);
      if (lastWall === 0) {
        assert.ok(
          Math.abs(lx + innerRailOffset) < 0.02 && ln >= -innerHalf && ln <= atriumHalf,
          `${label}: lastWall=0 guardrail stanchion off centerline (${lx.toFixed(3)}, ${ln.toFixed(3)})`,
        );
      } else if (lastWall === 1) {
        assert.ok(
          Math.abs(ln - innerRailOffset) < 0.02 && lx >= -innerHalf && lx <= atriumHalf,
          `${label}: lastWall=1 guardrail stanchion off centerline (${lx.toFixed(3)}, ${ln.toFixed(3)})`,
        );
      } else if (lastWall === 2) {
        assert.ok(
          Math.abs(lx - innerRailOffset) < 0.02 && ln >= -atriumHalf && ln <= innerHalf,
          `${label}: lastWall=2 guardrail stanchion off centerline (${lx.toFixed(3)}, ${ln.toFixed(3)})`,
        );
      } else {
        assert.ok(
          Math.abs(ln + innerRailOffset) < 0.02 && lx >= -atriumHalf && lx <= innerHalf,
          `${label}: lastWall=3 guardrail stanchion off centerline (${lx.toFixed(3)}, ${ln.toFixed(3)})`,
        );
      }
      assert.ok(
        st.box.min.y <= upperDeckFloor + parapetH * 0.7 + 1e-4,
        `${label}: upper guardrail stanchion bottom must embed in stone curb`,
      );
      assert.ok(
        st.box.max.y >= upperDeckFloor + parapetH - 0.05 - 1e-4 &&
          st.box.max.y <= upperDeckFloor + parapetH + 0.05 + 1e-4,
        `${label}: upper guardrail stanchion top must embed in iron handrail`,
      );
    }
  };

  for (const entrySide of ['south', 'north', 'east', 'west']) {
    verifyBelfryStanchions({ ...towerDef, entrySide }, `entrySide=${entrySide}`);
    verifyBelfryStanchions(
      { ...towerDef, entrySide, yaw: Math.PI / 5 },
      `entrySide=${entrySide},yaw=PI/5`,
    );
  }
  // 4-flight towers exercise lastWall=3 (south) and lastWall=1 (west), plus custom parapetHeight.
  verifyBelfryStanchions(
    { ...towerDef, entrySide: 'south', upperDeckHeight: 12.0, parapetHeight: 0.9, yaw: -0.35 },
    'lastWall=3,parapetH=0.9',
  );
  verifyBelfryStanchions(
    { ...towerDef, entrySide: 'west', upperDeckHeight: 12.0, parapetHeight: 1.4, yaw: 0.6 },
    'lastWall=1,parapetH=1.4',
  );
});

test('live shared/district.json 1.0 m grid flood-fill reaches 45.00 m clock tower belfry and all four corner turret decks within budgets', () => {
  const district = JSON.parse(
    readFileSync(new URL('../shared/district.json', import.meta.url), 'utf8'),
  );
  const validation = validateGothicModules(district.gothicModules);
  assert.equal(
    validation.valid,
    true,
    `expected valid gothicModules, got errors: ${validation.errors.join('; ')}`,
  );
  assert.deepEqual(validation.errors, []);

  const nav = createNavigation(district);
  const start = [0, 486, 18.9];
  const cellKey = (x, n, f) => `${x},${n},${Math.round(f * 2)}`;
  const visited = new Map([[cellKey(...start), start]]);
  const queue = [start];
  let maxY = 18.9;
  const dirs = [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
  ];

  const byId = new Map(district.gothicModules.map((m) => [m.id, m]));
  const turrets = [
    { id: 'gothic-turret-sw', expectedY: 32.9, expectedRegion: 'Torreón Suroeste', hits: 0 },
    { id: 'gothic-turret-se', expectedY: 32.9, expectedRegion: 'Torreón Sureste', hits: 0 },
    { id: 'gothic-turret-nw', expectedY: 35.4, expectedRegion: 'Torreón Noroeste', hits: 0 },
    { id: 'gothic-turret-ne', expectedY: 35.4, expectedRegion: 'Torreón Noreste', hits: 0 },
  ];
  for (const t of turrets) {
    const def = byId.get(t.id);
    assert.ok(def, `expected ${t.id} in shared/district.json`);
    assert.equal(def.walkableDeck, true, `${t.id} must set walkableDeck: true`);
    assert.ok(typeof def.entrySide === 'string', `${t.id} must specify entrySide`);
    assert.equal(def.region, t.expectedRegion, `${t.id} must specify localized region`);
    t.def = def;
  }

  let upperBelfryHits = 0;
  const clockDef = byId.get('gothic-clock-tower');
  assert.ok(
    clockDef && clockDef.upperDeckHeight > 0,
    'gothic-clock-tower must define upperDeckHeight',
  );

  while (queue.length > 0) {
    const [cx, cn, cf] = queue.shift();
    if (cf > maxY) maxY = cf;

    if (
      cf >= 45.0 - 1e-3 &&
      Math.abs(cx - clockDef.x) <= clockDef.width * 0.5 &&
      Math.abs(cn - clockDef.north) <= clockDef.width * 0.5
    ) {
      upperBelfryHits += 1;
    }

    for (const t of turrets) {
      if (
        Math.abs(cf - t.expectedY) < 0.05 &&
        Math.hypot(cx - t.def.x, cn - t.def.north) <= t.def.radius
      ) {
        t.hits += 1;
      }
    }

    for (const [dx, dn] of dirs) {
      const nx = cx + dx;
      const nn = cn + dn;
      if (nn < 484 || nn > 640 || Math.abs(nx) > 35) continue;
      const nf = nav.moveFloor(cx, cn, nx, nn, cf);
      if (nf === undefined) continue;
      const k = cellKey(nx, nn, nf);
      if (!visited.has(k)) {
        visited.set(k, [nx, nn, nf]);
        queue.push([nx, nn, nf]);
      }
    }
  }

  assert.ok(
    maxY >= 45.0,
    `expected 1.0 m flood-fill from Mirador de las Estrellas to reach >= 45.00 m, got ${maxY.toFixed(2)} m`,
  );
  assert.ok(
    upperBelfryHits >= 20,
    `expected >= 20 reachable 1.0 m cells on 45.00 m upper belfry deck, got ${upperBelfryHits}`,
  );
  for (const t of turrets) {
    assert.ok(
      t.hits >= 10,
      `expected >= 10 reachable 1.0 m cells on ${t.id} (${t.expectedY} m), got ${t.hits}`,
    );
  }

  const scene = new THREE.Scene();
  const built = buildGothicCastleModules(scene, district.gothicModules);
  try {
    const stats = built.getStats();
    assert.ok(
      stats.triangles <= GOTHIC_TRIANGLE_CEILING,
      `triangles (${stats.triangles}) must stay <= ${GOTHIC_TRIANGLE_CEILING}`,
    );
    assert.ok(
      stats.drawCalls <= GOTHIC_DRAW_CALL_CEILING,
      `drawCalls (${stats.drawCalls}) must stay <= ${GOTHIC_DRAW_CALL_CEILING}`,
    );
    assert.ok(
      stats.sharedMaterials <= GOTHIC_MATERIAL_CEILING,
      `sharedMaterials (${stats.sharedMaterials}) must stay <= ${GOTHIC_MATERIAL_CEILING}`,
    );
    assert.ok(
      stats.chunks <= GOTHIC_MAX_CHUNKS,
      `chunks (${stats.chunks}) must stay <= ${GOTHIC_MAX_CHUNKS}`,
    );
  } finally {
    built.dispose();
  }
});

test('conical-turret opt-in entryWidth and entryOffset split entry parapet colliders and visuals with backward-compatible default', () => {
  const baseDef = {
    id: 'test-turret-base',
    kind: 'conical-turret',
    x: 0,
    north: 100,
    floor: 10,
    radius: 3.2,
    shaftHeight: 10,
    spireHeight: 8,
    walkableDeck: true,
    entrySide: 'east',
  };
  const splitDef = {
    ...baseDef,
    id: 'test-turret-split',
    entryWidth: 2,
    entryOffset: 0.4,
  };

  assert.deepEqual(validateGothicModule(baseDef), []);
  assert.deepEqual(validateGothicModule(splitDef), []);
  assert.ok(
    validateGothicModule({ ...baseDef, entryWidth: -1 }).some((e) => e.includes('entryWidth')),
    'negative entryWidth must fail validation',
  );
  assert.ok(
    validateGothicModule({ ...baseDef, entryOffset: Number.NaN }).some((e) =>
      e.includes('entryOffset'),
    ),
    'non-finite entryOffset must fail validation',
  );

  const baseCol = deriveGothicColliders([baseDef]);
  const splitCol = deriveGothicColliders([splitDef]);
  // Default omits entry-side split parapet; split adds 2 angled octagonal flank OBBs.
  assert.equal(splitCol.obbs.length, baseCol.obbs.length + 2);

  const segR = baseDef.radius * 0.96 * Math.cos(Math.PI / 8);
  const entryFlankObbs = splitCol.obbs.slice(baseCol.obbs.length);
  assert.equal(entryFlankObbs.length, 2, 'expected 2 entry-side octagonal flank OBBs');
  entryFlankObbs.sort((a, b) => a[1] - b[1]);
  // Opening centered at north = 100 + 0.4 = 100.4 with width 2 -> [99.4, 101.4] clear.
  for (const obb of entryFlankObbs) {
    const [cx, cn, halfW, halfD, c, s] = obb;
    const radialDist = Math.hypot(cx, cn - 100);
    assert.ok(
      radialDist <= baseDef.radius * 1.12 * Math.cos(Math.PI / 8),
      `flank OBB center (${radialDist.toFixed(3)}) must sit inside octagonal corbel`,
    );
    const minN = cn - (Math.abs(s) * halfW + Math.abs(c) * halfD);
    const maxN = cn + (Math.abs(s) * halfW + Math.abs(c) * halfD);
    assert.ok(
      maxN <= 99.4 + 1e-3 || minN >= 101.4 - 1e-3,
      `flank OBB north span [${minN.toFixed(3)}, ${maxN.toFixed(3)}] must not intrude into opening [99.4, 101.4]`,
    );
  }

  const baseParts = buildSingleModuleParts(baseDef);
  const splitParts = buildSingleModuleParts(splitDef);
  // Each split flank emits 1 weathered-stone wall + 1 dark-slate coping = 4 extra box instances.
  assert.equal(splitParts.length, baseParts.length + 4);

  // Confirm visual masonry is clear across the 2.00 m opening [99.4, 101.4] at waist height.
  const openingClips = splitParts.filter((p) => {
    const minN = -p.box.max.z;
    const maxN = -p.box.min.z;
    return (
      p.box.max.x > segR - 0.15 &&
      p.box.min.x < baseDef.radius * 0.96 + 0.15 &&
      p.box.max.y > 20.35 &&
      p.box.min.y < 21.05 &&
      maxN > 99.45 &&
      minN < 101.35
    );
  });
  assert.equal(openingClips.length, 0, 'entry opening must have zero waist-height visual clips');
});

test('gothic-staircase opt-in bottomLandingRailSides trims walk surface and emits matching colliders and visuals with backward-compatible default', () => {
  const baseDef = {
    id: 'test-stair-base',
    kind: 'gothic-staircase',
    x: 0,
    north: 100,
    floor: 20,
    yaw: 0,
    width: 2.0,
    run: 6.0,
    rise: 4.0,
    bottomLandingDepth: 2.0,
    topLandingDepth: 0.6,
  };
  const railedDef = {
    ...baseDef,
    id: 'test-stair-railed',
    bottomLandingRailSides: ['left', 'back'],
  };

  assert.deepEqual(validateGothicModule(baseDef), []);
  assert.deepEqual(validateGothicModule(railedDef), []);
  assert.ok(
    validateGothicModule({ ...baseDef, bottomLandingRailSides: 'left' }).some((e) =>
      e.includes('bottomLandingRailSides'),
    ),
    'non-array bottomLandingRailSides must fail validation',
  );
  assert.ok(
    validateGothicModule({ ...baseDef, bottomLandingRailSides: ['front'] }).some((e) =>
      e.includes('bottomLandingRailSides'),
    ),
    'invalid bottomLandingRailSides entry must fail validation',
  );

  const baseCol = deriveGothicColliders([baseDef]);
  const railedCol = deriveGothicColliders([railedDef]);
  assert.equal(railedCol.boxes.length, baseCol.boxes.length + 2);

  // Default bottom landing walk spans [-1.28, +1.28] x [95.0, 97.0].
  const baseWalk = baseCol.walks.find((w) => Math.abs(w[5] - 20) < 1e-3);
  const railedWalk = railedCol.walks.find((w) => Math.abs(w[5] - 20) < 1e-3);
  assert.ok(baseWalk && railedWalk);
  assert.ok(Math.abs(baseWalk[1] - -1.28) < 1e-4 && Math.abs(baseWalk[2] - 1.28) < 1e-4);
  assert.ok(Math.abs(baseWalk[3] - 95.0) < 1e-4 && Math.abs(baseWalk[4] - 97.0) < 1e-4);
  // Railed ['left', 'back'] trims left inward to -1.0 and back inward to 95.28, leaving right +1.28 open.
  assert.ok(Math.abs(railedWalk[1] - -1.0) < 1e-4, 'left rail must trim walkLx0 to -halfW');
  assert.ok(Math.abs(railedWalk[2] - 1.28) < 1e-4, 'unrailed right edge must stay at +bottomHalfW');
  assert.ok(Math.abs(railedWalk[3] - 95.28) < 1e-4, 'back rail must trim walkLn0 by railThickness');

  const baseParts = buildSingleModuleParts(baseDef);
  const railedParts = buildSingleModuleParts(railedDef);
  assert.ok(
    railedParts.length > baseParts.length,
    'railed bottom landing must emit stone balustrade, iron handrail, stanchions, and slate posts',
  );
  // Verify exact default preservation when bottomLandingRailSides is empty array.
  const emptyParts = buildSingleModuleParts({ ...baseDef, bottomLandingRailSides: [] });
  assert.equal(emptyParts.length, baseParts.length);
});

test('live shared/district.json guards all 16 turret entry flanks and switchback bottom-landing edges with collider, visual, and client/server navigation parity', () => {
  const district = JSON.parse(
    readFileSync(new URL('../shared/district.json', import.meta.url), 'utf8'),
  );
  const clientNav = createNavigation(district);
  const derived = deriveGothicColliders(district.gothicModules);
  const allParts = [];
  for (const mod of district.gothicModules) {
    for (const part of buildSingleModuleParts(mod)) {
      allParts.push(part);
    }
  }

  const tol = 0.05;
  const probeWaist = (px, pn, floorY) => {
    const yMin = floorY + 0.35;
    const yMax = floorY + 1.05;
    const hasBoxCol = derived.boxes.some(
      (b) =>
        b[0] - tol <= px &&
        px <= b[1] + tol &&
        b[2] - tol <= pn &&
        pn <= b[3] + tol &&
        b[4] <= yMax &&
        b[5] >= yMin,
    );
    const hasObbCol = derived.obbs.some((o) => {
      if (o[6] > yMax || o[7] < yMin) return false;
      const dx = px - o[0];
      const dn = pn - o[1];
      const lx = dx * o[4] + dn * o[5];
      const ln = -dx * o[5] + dn * o[4];
      return Math.abs(lx) <= o[2] + tol && Math.abs(ln) <= o[3] + tol;
    });
    const hasCol = hasBoxCol || hasObbCol;
    const hasVis = allParts.some(
      (p) =>
        p.box.min.x - tol <= px &&
        px <= p.box.max.x + tol &&
        -p.box.max.z - tol <= pn &&
        pn <= -p.box.min.z + tol &&
        p.box.min.y <= yMax &&
        p.box.max.y >= yMin,
    );
    return { hasCol, hasVis };
  };

  // 16 guarded edges: 8 octagonal turret entry flanks + 8 elevated switchback bottom-landing outer edges.
  const guardedEdges = [
    // 8 octagonal turret entry flanks (south and north of each 2.00 m opening)
    {
      label: 'gothic-turret-sw south flank',
      px: -16.334,
      pn: 545.538,
      floorY: 32.9,
      fromX: -17.0,
      fromN: 545.8,
      toX: -15.6,
      toN: 545.2,
    },
    {
      label: 'gothic-turret-sw north flank',
      px: -16.499,
      pn: 548.862,
      floorY: 32.9,
      fromX: -17.1,
      fromN: 548.5,
      toX: -15.8,
      toN: 549.2,
    },
    {
      label: 'gothic-turret-se south flank',
      px: 16.334,
      pn: 545.538,
      floorY: 32.9,
      fromX: 17.0,
      fromN: 545.8,
      toX: 15.6,
      toN: 545.2,
    },
    {
      label: 'gothic-turret-se north flank',
      px: 16.499,
      pn: 548.862,
      floorY: 32.9,
      fromX: 17.1,
      fromN: 548.5,
      toX: 15.8,
      toN: 549.2,
    },
    {
      label: 'gothic-turret-nw south flank',
      px: -16.05,
      pn: 612.14,
      floorY: 35.4,
      fromX: -16.8,
      fromN: 612.4,
      toX: -15.3,
      toN: 611.8,
    },
    {
      label: 'gothic-turret-nw north flank',
      px: -16.456,
      pn: 615.6,
      floorY: 35.4,
      fromX: -17.1,
      fromN: 615.3,
      toX: -15.8,
      toN: 616.0,
    },
    {
      label: 'gothic-turret-ne south flank',
      px: 16.05,
      pn: 612.14,
      floorY: 35.4,
      fromX: 16.8,
      fromN: 612.4,
      toX: 15.3,
      toN: 611.8,
    },
    {
      label: 'gothic-turret-ne north flank',
      px: 16.456,
      pn: 615.6,
      floorY: 35.4,
      fromX: 17.1,
      fromN: 615.3,
      toX: 15.8,
      toN: 616.0,
    },
    // 8 elevated switchback bottom-landing outer edges
    {
      label: 'gothic-stair-turret-sw-2 left (south)',
      px: -9.8,
      pn: 546.26,
      floorY: 29.8,
      fromX: -9.8,
      fromN: 547.2,
      toX: -9.8,
      toN: 545.6,
    },
    {
      label: 'gothic-stair-turret-sw-2 back (east)',
      px: -8.94,
      pn: 547.4,
      floorY: 29.8,
      fromX: -9.8,
      fromN: 547.4,
      toX: -8.2,
      toN: 547.4,
    },
    {
      label: 'gothic-stair-turret-se-2 right (south)',
      px: 9.8,
      pn: 546.26,
      floorY: 29.8,
      fromX: 9.8,
      fromN: 547.2,
      toX: 9.8,
      toN: 545.6,
    },
    {
      label: 'gothic-stair-turret-se-2 back (west)',
      px: 8.94,
      pn: 547.4,
      floorY: 29.8,
      fromX: 9.8,
      fromN: 547.4,
      toX: 8.2,
      toN: 547.4,
    },
    {
      label: 'gothic-stair-turret-nw-1 left (north)',
      px: -13.5,
      pn: 612.9,
      floorY: 23.7,
      fromX: -13.5,
      fromN: 611.8,
      toX: -13.5,
      toN: 613.5,
    },
    {
      label: 'gothic-stair-turret-nw-1 back (west)',
      px: -14.46,
      pn: 611.76,
      floorY: 23.7,
      fromX: -13.5,
      fromN: 611.76,
      toX: -15.2,
      toN: 611.76,
    },
    {
      label: 'gothic-stair-turret-ne-1 right (north)',
      px: 13.5,
      pn: 612.9,
      floorY: 23.7,
      fromX: 13.5,
      fromN: 611.8,
      toX: 13.5,
      toN: 613.5,
    },
    {
      label: 'gothic-stair-turret-ne-1 back (east)',
      px: 14.46,
      pn: 611.76,
      floorY: 23.7,
      fromX: 13.5,
      fromN: 611.76,
      toX: 15.2,
      toN: 611.76,
    },
  ];

  for (const edge of guardedEdges) {
    const { hasCol, hasVis } = probeWaist(edge.px, edge.pn, edge.floorY);
    assert.equal(hasCol, true, `${edge.label} must have waist-height obstacle collider`);
    assert.equal(hasVis, true, `${edge.label} must have waist-height visual masonry`);

    const cf = clientNav.moveFloor(edge.fromX, edge.fromN, edge.toX, edge.toN, edge.floorY);
    const sf = serverNav.moveFloor(edge.fromX, edge.fromN, edge.toX, edge.toN, edge.floorY);
    assert.equal(cf, undefined, `client must block stepping off ${edge.label}`);
    assert.equal(sf, undefined, `server must block stepping off ${edge.label}`);
  }

  // Confirm all four 2.00 m turret entry openings and switchback landing approaches stay open
  // with identical client and server moveFloor results.
  const openTransitions = [
    // Turret entry openings
    {
      label: 'gothic-turret-sw entry',
      fromX: -15.2,
      fromN: 547.4,
      toX: -16.8,
      toN: 547.4,
      floorY: 32.9,
    },
    {
      label: 'gothic-turret-se entry',
      fromX: 15.2,
      fromN: 547.4,
      toX: 16.8,
      toN: 547.4,
      floorY: 32.9,
    },
    {
      label: 'gothic-turret-nw entry',
      fromX: -14.8,
      fromN: 614.36,
      toX: -16.8,
      toN: 614.36,
      floorY: 35.4,
    },
    {
      label: 'gothic-turret-ne entry',
      fromX: 14.8,
      fromN: 614.36,
      toX: 16.8,
      toN: 614.36,
      floorY: 35.4,
    },
    // Switchback bottom-landing open approach sides
    {
      label: 'gothic-stair-turret-sw-2 approach',
      fromX: -9.8,
      fromN: 549.0,
      toX: -9.8,
      toN: 547.4,
      floorY: 29.8,
    },
    {
      label: 'gothic-stair-turret-se-2 approach',
      fromX: 9.8,
      fromN: 549.0,
      toX: 9.8,
      toN: 547.4,
      floorY: 29.8,
    },
    {
      label: 'gothic-stair-turret-nw-1 approach',
      fromX: -13.5,
      fromN: 609.6,
      toX: -13.5,
      toN: 611.76,
      floorY: 23.7,
    },
    {
      label: 'gothic-stair-turret-ne-1 approach',
      fromX: 13.5,
      fromN: 609.6,
      toX: 13.5,
      toN: 611.76,
      floorY: 23.7,
    },
  ];

  for (const t of openTransitions) {
    const cf = clientNav.moveFloor(t.fromX, t.fromN, t.toX, t.toN, t.floorY);
    const sf = serverNav.moveFloor(t.fromX, t.fromN, t.toX, t.toN, t.floorY);
    assert.ok(cf !== undefined, `client must allow unobstructed step across ${t.label}`);
    assert.equal(cf, sf, `client/server moveFloor parity on ${t.label}`);
  }
});

test('live shared/district.json unlocked turrets enforce octagonal diagonal corner containment, zero battlement clipping, and OBB/quad parity', () => {
  const district = JSON.parse(
    readFileSync(new URL('../shared/district.json', import.meta.url), 'utf8'),
  );
  const clientNav = createNavigation(district);
  const turrets = district.gothicModules.filter(
    (m) => m.kind === 'conical-turret' && m.walkableDeck !== false,
  );
  assert.equal(turrets.length, 4, 'expected 4 unlocked Gothic corner turrets');

  const octDist = (lx, ln) => {
    let maxD = -Infinity;
    for (let i = 0; i < 8; i++) {
      const a = ((i + 0.5) * Math.PI * 2) / 8;
      const proj = lx * Math.sin(a) + ln * Math.cos(a);
      if (proj > maxD) maxD = proj;
    }
    return maxD;
  };

  for (const turret of turrets) {
    const deckY = turret.floor + turret.shaftHeight;
    const ringR = turret.radius * 0.96;
    const segR = ringR * Math.cos(Math.PI / 8);
    const innerApothem = segR - GOTHIC_CLEARANCE.PARAPET_THICKNESS * 0.5;
    const corbelApothem = turret.radius * 1.12 * Math.cos(Math.PI / 8);
    const sign = turret.entrySide === 'east' ? 1 : -1;
    const openStart = turret.entryOffset - turret.entryWidth * 0.5;
    const openEnd = turret.entryOffset + turret.entryWidth * 0.5;

    // 1. OBB & quad collider structure parity per turret.
    const single = deriveGothicColliders([turret]);
    assert.equal(single.quads.length, 4, `${turret.id}: expected 4 octagonal deck quads`);
    assert.equal(single.walks.length, 1, `${turret.id}: expected 1 doorway threshold walk strip`);
    assert.equal(
      single.obbs.length,
      8,
      `${turret.id}: expected 6 non-entry breastwork + 2 clipped entry-flank OBBs`,
    );

    // 2. 0.25 m walk-surface grid: 0 clipping standable points and 0 off-flat-deck points.
    let clippingCount = 0;
    let offDeckCount = 0;
    for (let lx = -turret.radius - 0.5; lx <= turret.radius + 0.5; lx += 0.25) {
      for (let ln = -turret.radius - 0.5; ln <= turret.radius + 0.5; ln += 0.25) {
        const wx = turret.x + lx;
        const wn = turret.north + ln;
        if (!clientNav.canStand(wx, wn, deckY)) continue;
        const f = clientNav.floorAt(wx, wn, deckY);
        if (f === undefined || Math.abs(f - deckY) > 0.05) continue;
        // Exclude points already on the connecting staircase landing outside the turret radius.
        if (lx * sign >= turret.radius - 1e-6 && ln >= openStart - 0.05 && ln <= openEnd + 0.05) {
          continue;
        }
        const od = octDist(lx, ln);
        if (od > corbelApothem) offDeckCount++;
        const inDoorway = lx * sign > 0 && ln >= openStart && ln <= openEnd;
        if (od > innerApothem && !inDoorway) clippingCount++;
      }
    }
    assert.equal(clippingCount, 0, `${turret.id}: expected 0 battlement-clipping standable points`);
    assert.equal(offDeckCount, 0, `${turret.id}: expected 0 off-flat-deck standable points`);

    // 3. resolveSlidingStep cannot push a player through any octagonal battlement or diagonal corner.
    for (let k = 0; k < 16; k++) {
      const ang = (k * Math.PI * 2) / 16;
      const clientStep = resolveSlidingStep(
        turret.x,
        turret.north,
        deckY,
        ang,
        6.0,
        clientNav.moveFloor,
      );
      const serverStep = resolveSlidingStep(
        turret.x,
        turret.north,
        deckY,
        ang,
        6.0,
        serverNav.moveFloor,
      );
      if (!clientStep) {
        assert.equal(serverStep, null, `${turret.id}: client/server sliding parity at dir ${k}`);
        continue;
      }
      assert.ok(serverStep, `${turret.id}: server sliding step must match client at dir ${k}`);
      const lx = clientStep.x - turret.x;
      const ln = clientStep.north - turret.north;
      const inDoorway = lx * sign > 0 && ln >= openStart && ln <= openEnd;
      if (!inDoorway) {
        assert.ok(
          octDist(lx, ln) <= innerApothem + 1e-3,
          `${turret.id}: resolveSlidingStep dir ${k} breached octagonal battlement (octDist=${octDist(lx, ln).toFixed(3)} > ${innerApothem.toFixed(3)})`,
        );
      }
    }
  }
});

test('deriveGothicStaircase emits stepped under-flight colliders blocking low headroom while preserving climbing, >= 2.0 m headroom, rotation, and negative/near-zero rise', () => {
  // 1. Standard axis-aligned staircase above a continuous courtyard floor.
  const stairDef = {
    id: 'under-stair-standard',
    kind: 'gothic-staircase',
    x: 0,
    north: 10,
    floor: 0,
    width: 2.4,
    run: 12.0,
    rise: 8.4,
    bottomLandingDepth: 1.6,
    topLandingDepth: 1.6,
  };
  const nav = createNavigation({
    walks: [['courtyard', -12, 12, 0, 24, 0]],
    quads: [],
    boxes: [],
    obbs: [],
    circles: [],
    gothicModules: [stairDef],
  });

  // Low-clearance section beneath the rising flight (d = 1.0 m..3.0 m, stair surface 0.7 m..2.1 m) must block.
  for (const n of [5.0, 5.5, 6.0, 6.5, 7.0]) {
    assert.equal(
      nav.canStand(0, n, 0),
      false,
      `low-clearance point under stair at north=${n} must be blocked`,
    );
  }
  // Pass-through from high end (north=15) toward foot (north=3) at floor=0 must be blocked.
  assert.equal(
    nav.moveFloor(0, 15.0, 0, 3.0, 0),
    undefined,
    'walking under staircase through low-clearance masonry must be blocked',
  );
  // High-clearance section (>= 2.0 m clear headroom beneath underside) must stay open.
  for (const n of [10.0, 12.0, 14.0]) {
    assert.equal(
      nav.canStand(0, n, 0),
      true,
      `high-clearance point under stair at north=${n} must remain walkable`,
    );
  }
  assert.equal(
    nav.moveFloor(0, 15.0, 0, 10.0, 0),
    0,
    'walking beneath high-clearance (>= 2.0 m headroom) flight section must succeed',
  );

  // Continuous climbing from bottom landing across lowest tread to top landing, then descending back.
  let curN = 2.8;
  let curF = 0;
  for (let s = 0; s < 48; s++) {
    const nextN = Math.min(17.2, curN + 0.3);
    const nextF = nav.moveFloor(0, curN, 0, nextN, curF);
    assert.ok(nextF !== undefined, `upward climb blocked at north=${nextN.toFixed(2)}`);
    curN = nextN;
    curF = nextF;
  }
  assert.ok(Math.abs(curF - 8.4) < 1e-3, `expected top landing floor 8.4, got ${curF}`);
  for (let s = 0; s < 48; s++) {
    const nextN = Math.max(2.8, curN - 0.3);
    const nextF = nav.moveFloor(0, curN, 0, nextN, curF);
    assert.ok(nextF !== undefined, `downward descent blocked at north=${nextN.toFixed(2)}`);
    curN = nextN;
    curF = nextF;
  }
  assert.ok(Math.abs(curF - 0) < 1e-3, `expected bottom landing floor 0, got ${curF}`);

  // 2. Rotated staircase (yaw not a multiple of pi / 2) emits OBBs via pushLocalBox.
  const yaw = Math.PI / 6;
  const cosY = Math.cos(yaw);
  const sinY = Math.sin(yaw);
  const rotatedDef = {
    id: 'under-stair-rotated',
    kind: 'gothic-staircase',
    x: 0,
    north: 0,
    floor: 0,
    yaw,
    width: 2.4,
    run: 10.0,
    rise: 7.0,
    bottomLandingDepth: 1.6,
    topLandingDepth: 1.6,
  };
  const rotatedCol = deriveGothicColliders([rotatedDef]);
  assert.equal(rotatedCol.boxes.length, 0, 'rotated staircase must emit OBBs rather than AABBs');
  assert.ok(
    rotatedCol.obbs.length > 4,
    `rotated staircase must emit stepped under-flight OBBs, got ${rotatedCol.obbs.length}`,
  );
  const rotNav = createNavigation({
    walks: [['rot-courtyard', -20, 20, -20, 20, 0]],
    quads: [],
    boxes: [],
    obbs: [],
    circles: [],
    gothicModules: [rotatedDef],
  });
  const toWorld = (lx, ln) => [lx * cosY - ln * sinY, lx * sinY + ln * cosY];
  const [lowX, lowN] = toWorld(0, -3.5);
  assert.equal(rotNav.canStand(lowX, lowN, 0), false, 'rotated low-clearance point must block');
  const [highX, highN] = toWorld(0, 3.0);
  assert.equal(rotNav.canStand(highX, highN, 0), true, 'rotated >= 2.0 m headroom must stay open');
  let rotLn = -6.0;
  let rotF = 0;
  while (rotLn < 6.0) {
    const nextLn = Math.min(6.0, rotLn + 0.3);
    const [x0, n0] = toWorld(0, rotLn);
    const [x1, n1] = toWorld(0, nextLn);
    const nf = rotNav.moveFloor(x0, n0, x1, n1, rotF);
    assert.ok(nf !== undefined, `rotated climb blocked at ln=${nextLn.toFixed(2)}`);
    rotLn = nextLn;
    rotF = nf;
  }
  assert.ok(Math.abs(rotF - 7.0) < 1e-3, `rotated climb should reach 7.0, got ${rotF}`);

  // 3. Negative rise staircase (descending in +ln from floor=6.0 to topFloor=0.0).
  const negDef = {
    id: 'under-stair-negative-rise',
    kind: 'gothic-staircase',
    x: 0,
    north: 10,
    floor: 6.0,
    width: 2.4,
    run: 8.0,
    rise: -6.0,
    bottomLandingDepth: 1.4,
    topLandingDepth: 1.4,
  };
  const negNav = createNavigation({
    walks: [['neg-courtyard', -12, 12, 0, 22, 0]],
    quads: [],
    boxes: [],
    obbs: [],
    circles: [],
    gothicModules: [negDef],
  });
  // Low end is at north = 14 (topFloor = 0); north = 12.5 has stair surface at 1.125 m -> blocked.
  assert.equal(
    negNav.canStand(0, 12.5, 0),
    false,
    'negative-rise low-clearance point must be blocked',
  );
  // High end is at north = 6 (floor = 6.0); north = 7.5 has stair surface at 4.875 m -> open.
  assert.equal(
    negNav.canStand(0, 7.5, 0),
    true,
    'negative-rise high-clearance point must stay open',
  );
  // Climb up from north=15.0 (floor=0) to north=5.0 (floor=6.0).
  let negN = 15.0;
  let negF = 0;
  while (negN > 5.0) {
    const nextN = Math.max(5.0, negN - 0.3);
    const nf = negNav.moveFloor(0, negN, 0, nextN, negF);
    assert.ok(nf !== undefined, `negative-rise upward climb blocked at north=${nextN.toFixed(2)}`);
    negN = nextN;
    negF = nf;
  }
  assert.ok(Math.abs(negF - 6.0) < 1e-3, `negative-rise climb should reach 6.0, got ${negF}`);

  // 4. Near-zero / zero rise emits zero under-flight obstacle boxes (only the 2 flight balustrades).
  for (const rise of [0, 0.05, -0.05]) {
    const flatCol = deriveGothicColliders([
      {
        id: `stair-flat-${rise}`,
        kind: 'gothic-staircase',
        x: 0,
        north: 0,
        floor: 2.0,
        run: 6.0,
        rise,
        bottomLandingDepth: 0,
        topLandingDepth: 0,
      },
    ]);
    assert.equal(
      flatCol.boxes.length,
      2,
      `near-zero rise (${rise}) must emit only the 2 side balustrade boxes`,
    );
  }
});

test('live shared/district.json blocks under-stair pass-through on Patio del Castillo while keeping all 11 Gothic staircases climbable and >= 2.0 m headroom open', () => {
  const district = JSON.parse(
    readFileSync(new URL('../shared/district.json', import.meta.url), 'utf8'),
  );
  const clientNav = createNavigation(district);
  const stairs = district.gothicModules.filter((m) => m.kind === 'gothic-staircase');
  assert.equal(stairs.length, 11, 'expected 11 gothic-staircase modules in shared/district.json');

  // 1. Patio del Castillo under-stair audit for gothic-stair-turret-sw-1 and gothic-stair-turret-se-1.
  for (const id of ['gothic-stair-turret-sw-1', 'gothic-stair-turret-se-1']) {
    const st = stairs.find((m) => m.id === id);
    assert.ok(st, `expected ${id} in shared/district.json`);
    const courtyardFloor = st.floor; // 18.9
    const halfRun = st.run * 0.5;
    const footN = st.north + halfRun; // yaw = pi -> bottom is at north + halfRun
    const steps = Math.max(6, Math.min(24, Math.round(st.run / 0.42)));
    const treadThick = Math.max(0.14, Math.abs(st.rise) / steps + 0.08);
    const cosPitch = st.run / Math.hypot(st.run, st.rise);
    const underThick = Math.max(treadThick, treadThick * 0.5 + 0.14 + 0.17 / cosPitch);

    // 0.25 m grid under low-clearance masonry (past the 0.30 m step-on zone): 0 standable points.
    let clippedPoints = 0;
    for (let x = st.x - st.width * 0.5; x <= st.x + st.width * 0.5; x += 0.25) {
      for (let n = st.north - halfRun; n <= footN; n += 0.25) {
        const d = footN - n;
        if (d <= 0.3 || d > st.run) continue;
        const undersideY = courtyardFloor + (d / st.run) * st.rise - underThick;
        if (undersideY >= courtyardFloor + 1.76) continue;
        if (clientNav.canStand(x, n, courtyardFloor) || serverNav.canStand(x, n, courtyardFloor)) {
          clippedPoints += 1;
        }
      }
    }
    assert.equal(clippedPoints, 0, `${id}: expected 0 clipped low-headroom courtyard points`);

    // Direct moveFloor pass-through from south (north=547) to north (north=565) at f=18.9 must fail.
    assert.equal(
      clientNav.moveFloor(st.x, 547, st.x, 565, courtyardFloor),
      undefined,
      `${id}: client moveFloor must block S->N under-stair pass-through`,
    );
    assert.equal(
      serverNav.moveFloor(st.x, 547, st.x, 565, courtyardFloor),
      undefined,
      `${id}: server moveFloor must block S->N under-stair pass-through`,
    );

    // Iterative resolveSlidingStep walking north (angle=0) from north=547 at f=18.9 must stop
    // before entering low-clearance masonry (never reaching footN).
    for (const [label, moveFn] of [
      ['client', clientNav.moveFloor],
      ['server', serverNav.moveFloor],
    ]) {
      let curX = st.x;
      let curN = 547.0;
      let curF = courtyardFloor;
      for (let iter = 0; iter < 40; iter++) {
        const step = resolveSlidingStep(curX, curN, curF, 0, 0.5, moveFn);
        if (!step || (Math.abs(step.x - curX) < 1e-4 && Math.abs(step.north - curN) < 1e-4)) break;
        curX = step.x;
        curN = step.north;
        curF = step.floor;
      }
      assert.ok(
        curN < footN - 2.0,
        `${id} (${label}): resolveSlidingStep must stop before low-clearance masonry, reached north=${curN.toFixed(2)}`,
      );
    }

    // Elevated sections with >= 2.0 m clear headroom beneath underside must remain open on Patio del Castillo.
    for (const n of [550.0, 553.0, 556.0, 558.0]) {
      assert.equal(
        clientNav.canStand(st.x, n, courtyardFloor),
        true,
        `${id}: client must allow standing under >= 2.0 m headroom at north=${n}`,
      );
      assert.equal(
        serverNav.canStand(st.x, n, courtyardFloor),
        true,
        `${id}: server must allow standing under >= 2.0 m headroom at north=${n}`,
      );
    }
    assert.equal(
      clientNav.moveFloor(st.x, 547.0, st.x, 558.0, courtyardFloor),
      courtyardFloor,
      `${id}: client must allow walking under >= 2.0 m headroom section`,
    );
    assert.equal(
      serverNav.moveFloor(st.x, 547.0, st.x, 558.0, courtyardFloor),
      courtyardFloor,
      `${id}: server must allow walking under >= 2.0 m headroom section`,
    );
  }

  // 2. All 11 Gothic staircases in shared/district.json remain smoothly climbable and descendable.
  for (const st of stairs) {
    const yaw = st.yaw ?? 0;
    const cosY = Math.cos(yaw);
    const sinY = Math.sin(yaw);
    const halfRun = st.run * 0.5;
    const toWorld = (lx, ln) => [st.x + lx * cosY - ln * sinY, st.north + lx * sinY + ln * cosY];
    const startLn = -halfRun + 0.05;
    const endLn = halfRun - 0.05;
    const startF = st.floor + ((startLn + halfRun) / st.run) * st.rise;

    let ln = startLn;
    let cf = startF;
    let sf = startF;
    while (ln < endLn) {
      const nextLn = Math.min(endLn, ln + 0.25);
      const [x0, n0] = toWorld(0, ln);
      const [x1, n1] = toWorld(0, nextLn);
      cf = clientNav.moveFloor(x0, n0, x1, n1, cf);
      sf = serverNav.moveFloor(x0, n0, x1, n1, sf);
      assert.ok(cf !== undefined, `${st.id}: client climb blocked at ln=${nextLn.toFixed(2)}`);
      assert.equal(cf, sf, `${st.id}: client/server climb parity at ln=${nextLn.toFixed(2)}`);
      ln = nextLn;
    }
    const expectedTop = st.floor + ((endLn + halfRun) / st.run) * st.rise;
    assert.ok(
      Math.abs(cf - expectedTop) < 0.05,
      `${st.id}: expected climb to reach ${expectedTop.toFixed(2)}, got ${cf.toFixed(2)}`,
    );

    // Descend back down to the bottom of the flight.
    while (ln > startLn) {
      const nextLn = Math.max(startLn, ln - 0.25);
      const [x0, n0] = toWorld(0, ln);
      const [x1, n1] = toWorld(0, nextLn);
      cf = clientNav.moveFloor(x0, n0, x1, n1, cf);
      sf = serverNav.moveFloor(x0, n0, x1, n1, sf);
      assert.ok(cf !== undefined, `${st.id}: client descent blocked at ln=${nextLn.toFixed(2)}`);
      assert.equal(cf, sf, `${st.id}: client/server descent parity at ln=${nextLn.toFixed(2)}`);
      ln = nextLn;
    }
    assert.ok(
      Math.abs(cf - startF) < 0.05,
      `${st.id}: expected descent to reach ${startF.toFixed(2)}, got ${cf.toFixed(2)}`,
    );
  }
});

test('deriveClockAstronomyTower belfry slabs and deriveConicalTurret spires clip camera rays without blocking climbing or deck walking', () => {
  const district = JSON.parse(
    readFileSync(new URL('../shared/district.json', import.meta.url), 'utf8'),
  );
  const nav = createNavigation(district);
  const byId = new Map(district.gothicModules.map((m) => [m.id, m]));

  // 1. Live Clock Tower (gothic-clock-tower): Slab A and Slab B clip camera rays
  //    from flights 4 and 5 while keeping the stairwell opening clear and Flight 5 climbable.
  const clockDef = byId.get('gothic-clock-tower');
  assert.ok(clockDef, 'expected gothic-clock-tower in shared/district.json');
  const clockDeckY = clockDef.floor + clockDef.shaftHeight;
  const clockUpperY = clockDeckY + clockDef.upperDeckHeight;
  assert.ok(Math.abs(clockUpperY - 45.0) < 1e-6);

  assert.equal(
    nav.canStand(clockDef.x, clockDef.north, clockUpperY),
    true,
    'canStand must stay true on Clock Tower Slab A',
  );
  assert.equal(
    nav.canStand(clockDef.x - 3.68, clockDef.north + 3.68, clockUpperY),
    true,
    'canStand must stay true on Clock Tower Slab B',
  );

  // Upward camera ray from Flight 4 (south wall) into Slab A clips (< 1).
  const slabAClip = nav.clipCameraSegment(
    clockDef.x,
    clockDef.north - 3.68,
    42.05,
    clockDef.x,
    clockDef.north - 3.68,
    45.6,
    0.24,
  );
  assert.ok(
    slabAClip < 1,
    `expected Flight 4 upward ray through Slab A to clip (< 1), got ${slabAClip}`,
  );

  // Diagonal/upward camera ray from Flight 5 (west wall) into Slab B clips (< 1).
  const slabBClip = nav.clipCameraSegment(
    clockDef.x - 3.68,
    clockDef.north + 1.4,
    43.9,
    clockDef.x - 3.68,
    clockDef.north + 3.68,
    45.2,
    0.24,
  );
  assert.ok(slabBClip < 1, `expected Flight 5 ray through Slab B to clip (< 1), got ${slabBClip}`);

  // Vertical ray straight up through the open stairwell above Flight 5 stays unclipped.
  const stairwellClear = nav.clipCameraSegment(
    clockDef.x - 3.68,
    clockDef.north,
    43.5,
    clockDef.x - 3.68,
    clockDef.north,
    46.5,
    0.24,
  );
  assert.equal(
    stairwellClear,
    1,
    `expected stairwell opening ray above Flight 5 to remain clear (1), got ${stairwellClear}`,
  );

  // Fine-step moveFloor across the top of Flight 5 onto Slab B clears PLAYER_RADIUS without stalling.
  let f5Floor = 41.94 + ((1.8 + 2.68) / 5.36) * 3.06;
  for (let ln = 1.8; ln < 3.6; ln += 0.05) {
    const nextLn = Math.min(3.6, ln + 0.05);
    f5Floor = nav.moveFloor(
      clockDef.x - 3.68,
      clockDef.north + ln,
      clockDef.x - 3.68,
      clockDef.north + nextLn,
      f5Floor,
    );
    assert.ok(
      f5Floor !== undefined,
      `Flight 5 top-step moveFloor must not block at ln=${nextLn.toFixed(2)}`,
    );
  }
  assert.ok(
    Math.abs(f5Floor - clockUpperY) < 1e-3,
    `expected Flight 5 top-step sweep to reach ${clockUpperY}, got ${f5Floor}`,
  );

  // 2. All four live corner turrets clip upward camera rays into their conical spires
  //    while keeping deck walking unobstructed.
  for (const turretId of [
    'gothic-turret-sw',
    'gothic-turret-se',
    'gothic-turret-nw',
    'gothic-turret-ne',
  ]) {
    const t = byId.get(turretId);
    assert.ok(t, `expected ${turretId} in shared/district.json`);
    const deckY = t.floor + t.shaftHeight;
    const spireBaseY = deckY + 3.0;
    assert.equal(
      nav.canStand(t.x, t.north, deckY),
      true,
      `${turretId}: canStand must stay true on turret deck`,
    );
    for (const offset of [0.4, 0.9, t.spireHeight * 0.5]) {
      const clip = nav.clipCameraSegment(
        t.x,
        t.north,
        deckY + 1.64,
        t.x,
        t.north,
        spireBaseY + offset,
        0.24,
      );
      assert.ok(
        clip < 1,
        `${turretId}: expected upward camera ray to spireBaseY+${offset.toFixed(2)} to clip (< 1), got ${clip}`,
      );
    }
    const belowSpire = nav.clipCameraSegment(
      t.x,
      t.north,
      deckY + 1.64,
      t.x + 0.5,
      t.north,
      deckY + 2.4,
      0.24,
    );
    assert.equal(
      belowSpire,
      1,
      `${turretId}: camera ray below spire canopy must stay clear (1), got ${belowSpire}`,
    );
  }

  // 3. All four lastWall orientations (0..3) and rotated Clock Towers (yaw !== 0)
  //    emit valid slab colliders (OBBs when rotated), clip Slab A/B rays, and stay climbable.
  const towerCases = [
    { label: 'lastWall=0', entrySide: 'south', upperDeckHeight: 15.3, yaw: 0 },
    { label: 'lastWall=1', entrySide: 'west', upperDeckHeight: 12.0, yaw: 0 },
    { label: 'lastWall=2', entrySide: 'west', upperDeckHeight: 15.3, yaw: 0 },
    { label: 'lastWall=3', entrySide: 'south', upperDeckHeight: 12.0, yaw: 0 },
    { label: 'rotated', entrySide: 'south', upperDeckHeight: 15.3, yaw: 0.65 },
  ];
  for (const tc of towerCases) {
    const def = {
      id: `clock-slab-${tc.label}`,
      kind: 'clock-astronomy-tower',
      x: 30,
      north: 90,
      floor: 10,
      width: 10.4,
      shaftHeight: 10.8,
      upperDeckHeight: tc.upperDeckHeight,
      entrySide: tc.entrySide,
      entryWidth: 3.8,
      yaw: tc.yaw,
    };
    const derived = deriveGothicColliders([def]);
    const upperY = def.floor + def.shaftHeight + def.upperDeckHeight;
    if (tc.yaw !== 0) {
      const slabObbs = derived.obbs.filter(
        (obb) => Math.abs(obb[6] - (upperY - 0.32)) < 1e-3 && obb[7] <= upperY + 1e-3,
      );
      assert.equal(slabObbs.length, 2, `${tc.label}: rotated tower must emit 2 OBB belfry slabs`);
    } else {
      const slabBoxes = derived.boxes.filter(
        (box) => Math.abs(box[4] - (upperY - 0.32)) < 1e-3 && box[5] <= upperY + 1e-3,
      );
      assert.equal(
        slabBoxes.length,
        2,
        `${tc.label}: axis-aligned tower must emit 2 AABB belfry slabs`,
      );
    }

    const tNav = createNavigation({
      gothicModules: [def],
      walks: [],
      boxes: [],
      obbs: [],
      circles: [],
      quads: [],
    });
    const cosY = Math.cos(tc.yaw);
    const sinY = Math.sin(tc.yaw);
    const toWorld = (lx, ln) => [def.x + lx * cosY - ln * sinY, def.north + lx * sinY + ln * cosY];
    const [cx, cn] = toWorld(0, 0);
    assert.equal(
      tNav.canStand(cx, cn, upperY),
      true,
      `${tc.label}: canStand must stay true at upper belfry center`,
    );
    const slabRay = tNav.clipCameraSegment(cx, cn, upperY - 1.2, cx, cn, upperY + 0.6, 0.24);
    assert.ok(
      slabRay < 1,
      `${tc.label}: expected upward ray through Slab A at center to clip (< 1), got ${slabRay}`,
    );
  }

  // 4. Rotated conical turret emits yaw-invariant spire circles that clip upward rays.
  const rotTurret = {
    id: 'turret-rotated-spire',
    kind: 'conical-turret',
    x: -40,
    north: 120,
    floor: 5,
    yaw: 0.85,
    radius: 3.2,
    shaftHeight: 10,
    spireHeight: 9.0,
    walkableDeck: true,
    entrySide: 'east',
    entryWidth: 2.0,
  };
  const rotTurretNav = createNavigation({
    gothicModules: [rotTurret],
    walks: [],
    boxes: [],
    obbs: [],
    circles: [],
    quads: [],
  });
  assert.equal(
    rotTurretNav.canStand(rotTurret.x, rotTurret.north, 15),
    true,
    'rotated turret deck must stay standable',
  );
  const rotSpireClip = rotTurretNav.clipCameraSegment(
    rotTurret.x,
    rotTurret.north,
    16.64,
    rotTurret.x,
    rotTurret.north,
    20.0,
    0.24,
  );
  assert.ok(
    rotSpireClip < 1,
    `expected rotated turret upward spire ray to clip (< 1), got ${rotSpireClip}`,
  );
});
