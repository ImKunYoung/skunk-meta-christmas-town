import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import * as THREE from 'three';
import {
  deriveGothicColliders,
  GOTHIC_CLEARANCE,
  GOTHIC_MODULE_KINDS,
  validateGothicModule,
  validateGothicModules,
} from '../shared/gothic-colliders.js';
import { createNavigation } from '../shared/navigation-core.js';
import {
  buildGothicCastleModules,
  createGothicCastleRegistry,
  GOTHIC_DRAW_CALL_CEILING,
  GOTHIC_MATERIAL_CEILING,
  GOTHIC_TRIANGLE_CEILING,
} from '../src/gothic-castle-modules.js';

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

test('shared/gothic-colliders.js has zero Three.js dependencies and registers all 8 Gothic kinds', () => {
  const source = readFileSync(new URL('../shared/gothic-colliders.js', import.meta.url), 'utf8');
  assert.equal(
    /from\s+['"]three['"]|import\s+\*\s+as\s+THREE/.test(source),
    false,
    'shared/gothic-colliders.js must not import Three.js',
  );
  assert.equal(GOTHIC_MODULE_KINDS.length, 8);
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
  assert.equal(stats.modules, 8);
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
  assert.equal(stats.visibleTriangles, stats.triangles);
  assert.equal(stats.chunks, stats.drawCalls);
  assert.equal(stats.nearChunks, stats.chunks);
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
  assert.equal(batchedCount, stats.drawCalls);

  // Duplicate mount is a no-op
  assert.equal(built.mount(defs), 8);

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
  assert.equal(restoredStats.visibleTriangles, stats.triangles);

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
