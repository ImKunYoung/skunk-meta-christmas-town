import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import * as THREE from 'three';
import district from '../shared/district.json' with { type: 'json' };
import {
  allTransitPlatforms,
  floorAt,
  meetingScreens,
  overlays,
  spots,
} from '../shared/navigation.js';
import { deriveOverlayColliders, OVERLAY_COLLIDER_KINDS } from '../shared/overlay-colliders.js';
import {
  getTrolleyInfillLandingPiers,
  TROLLEY_INFILL_STATION_SPEC,
} from '../shared/overlay-specs.js';
import { getTrolleySpecs, normalizeTrolleySpecs } from '../shared/transit.js';
import {
  buildExpansionOverlays,
  createExpansionOverlayRegistry,
  OVERLAY_MAX_CHUNKS,
} from '../src/expansion-overlays.js';
import { GRAPHICS_PRESETS } from '../src/graphics.js';
import '../src/i18n.js';
import { SPOT_EN } from '../src/locale-data-en.js';
import { SPOT_KO } from '../src/locale-data-ko.js';
import { CABLE_CAR_ACCENT_PALETTE, resolveCableCarAccentColor } from '../src/transit.js';
import { validateOverlayDiscovery } from './helpers/collider-validators.js';
import { countOverlaysByKind, worldCounts } from './helpers/world-manifest.js';

test('normalizeTrolleySpecs computes evenly spaced route offsets when entries omit offset', () => {
  const specs = normalizeTrolleySpecs([
    { id: 'trolley-1', name: 'One', body: 0x112233, trim: '#445566', stripe: '0x778899' },
    { id: 'trolley-2', name: 'Two' },
    { id: 'trolley-3', name: 'Three', offset: 0.75 },
    { id: 'trolley-4', name: 'Four' },
  ]);
  assert.equal(specs.length, 4);
  assert.equal(specs[0].offset, 0);
  assert.equal(specs[0].body, 0x112233);
  assert.equal(specs[0].trim, 0x445566);
  assert.equal(specs[0].stripe, 0x778899);
  assert.equal(specs[1].offset, 0.25);
  assert.equal(specs[2].offset, 0.75);
  assert.equal(specs[3].offset, 0.75);
});

test('getTrolleySpecs reads district.json transit.trolley.vehicles and falls back safely when empty', () => {
  const fromDistrict = getTrolleySpecs(district.transit.trolley);
  assert.equal(fromDistrict.length, district.transit.trolley.vehicles.length);
  const fallback = getTrolleySpecs(null);
  assert.ok(
    fallback.length >= 3,
    'expected safe fallback trolley specs when district data missing',
  );
});

test('resolveCableCarAccentColor supports palette names, numeric hex, hex strings, and fallback', () => {
  assert.equal(resolveCableCarAccentColor('aqua'), CABLE_CAR_ACCENT_PALETTE.aqua);
  assert.equal(resolveCableCarAccentColor('GOLD'), CABLE_CAR_ACCENT_PALETTE.gold);
  assert.equal(resolveCableCarAccentColor('emerald'), CABLE_CAR_ACCENT_PALETTE.emerald);
  assert.equal(resolveCableCarAccentColor(0x123456), 0x123456);
  assert.equal(resolveCableCarAccentColor('#abcdef'), 0xabcdef);
  assert.equal(resolveCableCarAccentColor('0x00ff88'), 0x00ff88);
  assert.equal(resolveCableCarAccentColor('#f0a'), 0xff00aa);
  assert.equal(resolveCableCarAccentColor('unknown-line'), CABLE_CAR_ACCENT_PALETTE.fuchsia);
});

test('shared/district.json provides meetingScreens and expansion overlay metadata across plazas and Lower City', () => {
  assert.ok(meetingScreens.length >= 2, 'expected meetingScreens in shared/district.json');
  assert.equal(
    overlays.length,
    worldCounts.overlays,
    `expected ${worldCounts.overlays} expansion overlays in shared/district.json`,
  );
  const kinds = new Set(overlays.map((o) => o.kind));
  assert.ok(kinds.has('lantern-pavilion'), 'expected lantern-pavilion overlay');
  assert.ok(kinds.has('plaza-kiosk'), 'expected plaza-kiosk overlay');
  assert.ok(kinds.has('cafe-terrace'), 'expected cafe-terrace overlay');
  assert.ok(kinds.has('casa-hearth'), 'expected casa-hearth overlay');
  assert.ok(kinds.has('station-stair'), 'expected station-stair overlay');
  assert.ok(kinds.has('terrace-bridge'), 'expected terrace-bridge overlay');
  assert.ok(kinds.has('trolley-infill-station'), 'expected trolley-infill-station overlay');
});

test('buildExpansionOverlays builds BatchedMesh pools with shared MeshStandardMaterial pools and bounded draw calls', () => {
  const scene = new THREE.Scene();
  const registry = createExpansionOverlayRegistry();
  const built = buildExpansionOverlays(
    scene,
    [
      ...overlays,
      { id: 'sample-kiosk', kind: 'plaza-kiosk', x: 20, north: 80, floor: 0.9, accent: '#45fff4' },
    ],
    registry,
  );

  const stats = built.getStats();
  assert.equal(stats.overlays, overlays.length + 1);
  assert.ok(
    stats.drawCalls > 4 && stats.drawCalls <= OVERLAY_MAX_CHUNKS,
    `expected spatially chunked BatchedMesh draw calls in (4, ${OVERLAY_MAX_CHUNKS}], got ${stats.drawCalls}`,
  );
  assert.ok(
    stats.chunks > stats.drawCalls && stats.chunks <= OVERLAY_MAX_CHUNKS,
    `expected total near+far chunks in (${stats.drawCalls}, ${OVERLAY_MAX_CHUNKS}], got ${stats.chunks}`,
  );
  assert.equal(stats.nearChunks, stats.drawCalls);
  assert.equal(stats.farChunks, 0);
  assert.equal(stats.culledChunks, 0);
  assert.ok(stats.totalInstances >= 10);
  assert.ok(
    stats.sharedMaterials <= 4,
    `expected shared material pool <= 4, got ${stats.sharedMaterials}`,
  );

  const batched = [];
  built.group.traverse((obj) => {
    if (obj.isBatchedMesh) {
      batched.push(obj);
      assert.ok(obj.material instanceof THREE.MeshStandardMaterial);
      assert.equal(obj.matrixAutoUpdate, false);
      assert.equal(obj.frustumCulled, true);
      assert.equal(obj.perObjectFrustumCulled, false);
      assert.ok(obj.boundingSphere && obj.boundingSphere.radius > 0);
    }
  });
  assert.equal(batched.length, stats.chunks);

  // Mounting duplicate IDs is a no-op
  const prevCount = built.mount(overlays);
  assert.equal(prevCount, stats.overlays);

  // Custom overlay builder registration works dynamically with direct meshes
  registry.register('custom-arch', (def, { geometries, materials }) => {
    const geo = geometries.get('arch-box', () => new THREE.BoxGeometry(1, 2, 1));
    const mat = materials.get('stone', { color: 0x3b2854, roughness: 0.72 });
    const mesh = new THREE.InstancedMesh(geo, mat, 2);
    mesh.matrixAutoUpdate = false;
    return { id: def.id, meshes: [mesh], instanceCount: 2 };
  });
  built.mount([{ id: 'arch-1', kind: 'custom-arch' }]);
  assert.equal(built.getStats().overlays, stats.overlays + 1);
  assert.equal(built.getStats().drawCalls, stats.drawCalls + 1);

  built.dispose();
  assert.equal(built.getStats().overlays, 0);
  assert.equal(built.getStats().drawCalls, 0);
  assert.equal(built.getStats().chunks, 0);
  assert.equal(built.getStats().nearChunks, 0);
  assert.equal(built.getStats().farChunks, 0);
  assert.equal(built.getStats().culledChunks, 0);
  assert.equal(built.getStats().totalInstances, 0);
  assert.equal(built.getStats().sharedGeometries, 0);
  assert.equal(built.getStats().sharedMaterials, 0);
  assert.equal(scene.children.includes(built.group), false);
});

test('buildExpansionOverlays pools lantern-pavilion and plaza-kiosk instances with constant draw calls (3) across 1, 5, and 20 overlays', () => {
  for (const pairs of [1, 5, 20]) {
    const scene = new THREE.Scene();
    const defs = [];
    for (let i = 0; i < pairs; i++) {
      defs.push({
        id: `pav-${i}`,
        kind: 'lantern-pavilion',
        x: i * 12,
        north: 60 + i * 4,
        floor: 0.9,
        lanternCount: 8,
        accent: i % 2 === 0 ? '#ffc845' : '#ff5e8a',
        secondary: '#45fff4',
      });
      defs.push({
        id: `kiosk-${i}`,
        kind: 'plaza-kiosk',
        x: i * 12 + 5,
        north: 65 + i * 4,
        floor: 0.9,
        yaw: i * 0.25,
        accent: i % 2 === 0 ? '#45fff4' : '#a8ff60',
      });
    }

    const built = buildExpansionOverlays(scene, defs);
    const stats = built.getStats();
    assert.equal(stats.overlays, pairs * 2);
    const expectedMaxDrawCalls = pairs <= 5 ? 6 : 12;
    assert.ok(
      stats.drawCalls >= 3 && stats.drawCalls <= expectedMaxDrawCalls,
      `expected 3..${expectedMaxDrawCalls} spatially chunked BatchedMesh draw calls for ${pairs} pavilions + ${pairs} kiosks, got ${stats.drawCalls}`,
    );
    // Near: pavilion (4*3 + 8*2 = 28) + kiosk (6) = 34; Far: pavilion (8) + kiosk (6) = 14 -> 48 per pair
    assert.equal(stats.totalInstances, pairs * (4 * 3 + 8 * 2 + 6 + 8 + 6));
    assert.equal(built.group.children.length, stats.chunks);

    built.dispose();
    assert.equal(built.getStats().drawCalls, 0);
    assert.equal(built.getStats().totalInstances, 0);
    assert.equal(built.group.children.length, 0);
  }
});

test('buildExpansionOverlays supports incremental mount rebuilding, per-instance colors, mixed uncolored defaults, and compatible attribute buckets', () => {
  const scene = new THREE.Scene();
  const registry = createExpansionOverlayRegistry();
  const built = buildExpansionOverlays(
    scene,
    [
      {
        id: 'kiosk-a',
        kind: 'plaza-kiosk',
        x: 10,
        north: 10,
        floor: 0,
        accent: '#ff0000',
      },
    ],
    registry,
  );

  assert.equal(built.getStats().drawCalls, 2);
  const initialMeshes = [...built.group.children];

  // Incremental mount of a second kiosk rebuilds the 2 kiosk buckets in-place without increasing draw calls
  built.mount([
    {
      id: 'kiosk-b',
      kind: 'plaza-kiosk',
      x: 10,
      north: 20,
      floor: 0,
      accent: '#00ff00',
    },
  ]);

  assert.equal(built.getStats().overlays, 2);
  assert.equal(built.getStats().drawCalls, 2);
  // 2 kiosks x (6 near + 6 far) = 24 total instances; 2 near + 1 far = 3 chunks
  assert.equal(built.getStats().totalInstances, 24);
  assert.equal(built.group.children.length, 3);
  for (const oldMesh of initialMeshes) {
    assert.equal(
      built.group.children.includes(oldMesh),
      false,
      'old bucket BatchedMesh must be removed on rebuild',
    );
  }

  // Verify per-instance color texture on the trim BatchedMesh (hasColor = true)
  const coloredMesh = built.group.children.find(
    (m) => m.isBatchedMesh && m._colorsTexture !== null,
  );
  assert.ok(coloredMesh, 'expected colored BatchedMesh for kiosk roofs');
  assert.equal(coloredMesh.instanceCount, 2);
  const colorA = new THREE.Color();
  const colorB = new THREE.Color();
  coloredMesh.getColorAt(0, colorA);
  coloredMesh.getColorAt(1, colorB);
  assert.equal(colorA.getHex(), 0xff0000);
  assert.equal(colorB.getHex(), 0x00ff00);

  // Mounting a lantern-pavilion in the same 140m cell shares stone & trim buckets and adds only the lantern-glow bucket (3 total)
  built.mount([
    {
      id: 'pav-a',
      kind: 'lantern-pavilion',
      x: 20,
      north: 30,
      floor: 0.9,
      lanternCount: 6,
      accent: '#ffc845',
      secondary: '#45fff4',
    },
  ]);
  assert.equal(built.getStats().drawCalls, 3);

  // Custom pooled builder reusing trim adds 0 draw calls and only rebuilds the dirty trim bucket
  const meshesBeforeBanner = [...built.group.children];
  const unaffectedMeshes = meshesBeforeBanner.filter(
    (m) => m.material.color.getHex() !== 0xffffff || m.material.emissiveIntensity === 1.25,
  );
  assert.equal(
    unaffectedMeshes.length,
    3,
    'expected stone (near + far) and lantern-glow buckets to remain untouched',
  );

  registry.register('pooled-banner', (def, { geometries, materials }) => {
    const geo = geometries.get('banner-geo', () => new THREE.BoxGeometry(0.4, 2.0, 0.1));
    const mat = materials.get('trim', { color: 0xffffff, roughness: 0.45 });
    const dummy = new THREE.Object3D();
    dummy.position.set(def.x ?? 0, 1, -(def.north ?? 0));
    dummy.updateMatrix();
    const inst = { geometry: geo, material: mat, matrix: dummy.matrix.clone() };
    if (def.color !== undefined) inst.color = def.color;
    return {
      id: def.id,
      instances: [inst],
    };
  });

  built.mount([
    { id: 'banner-1', kind: 'pooled-banner', x: 1, north: 2, color: '#112233' },
    { id: 'banner-2', kind: 'pooled-banner', x: 3, north: 4 },
  ]);
  assert.equal(
    built.getStats().drawCalls,
    3,
    'new indexed prop reusing shared material must add 0 draw calls',
  );
  assert.equal(built.getStats().overlays, 5);
  for (const um of unaffectedMeshes) {
    assert.equal(
      built.group.children.includes(um),
      true,
      'unaffected material buckets must not be unnecessarily rebuilt when mounting a trim-only overlay',
    );
  }

  // Uncolored instance in a colored bucket defaults to 0xffffff
  const trimBatch = built.group.children.find(
    (m) => m.isBatchedMesh && m.material.emissive.getHex() === 0x3a2040,
  );
  assert.ok(trimBatch, 'expected trim BatchedMesh');
  const lastColor = new THREE.Color();
  const prevColor = new THREE.Color();
  trimBatch.getColorAt(trimBatch.instanceCount - 2, prevColor);
  trimBatch.getColorAt(trimBatch.instanceCount - 1, lastColor);
  assert.equal(prevColor.getHex(), 0x112233);
  assert.equal(lastColor.getHex(), 0xffffff);

  // Non-indexed custom geometry falls into a separate compatible BatchedMesh without throwing
  registry.register('nonindexed-prop', (def, { geometries, materials }) => {
    const geo = geometries.get('nonidx-box', () => new THREE.BoxGeometry(1, 1, 1).toNonIndexed());
    const mat = materials.get('trim', { color: 0xffffff, roughness: 0.45 });
    const dummy = new THREE.Object3D();
    dummy.position.set(def.x ?? 0, 1, -(def.north ?? 0));
    dummy.updateMatrix();
    return {
      id: def.id,
      instances: [{ geometry: geo, material: mat, matrix: dummy.matrix.clone(), color: '#778899' }],
    };
  });
  built.mount([{ id: 'nonidx-1', kind: 'nonindexed-prop', x: 5, north: 6 }]);
  assert.equal(
    built.getStats().drawCalls,
    4,
    'non-indexed geometry should isolate into its own compatible batch',
  );

  built.dispose();
  assert.equal(built.getStats().overlays, 0);
  assert.equal(built.getStats().drawCalls, 0);
  assert.equal(built.getStats().sharedGeometries, 0);
  assert.equal(built.getStats().sharedMaterials, 0);
  assert.equal(built.group.children.length, 0);
});

test('station-stair and terrace-bridge overlays pool into bounded draw calls with <= 4 shared materials', () => {
  const stationStairs = overlays.filter((o) => o.kind === 'station-stair');
  const terraceBridges = overlays.filter((o) => o.kind === 'terrace-bridge');
  assert.ok(
    stationStairs.length >= 8,
    `expected >= 8 station-stair overlays, got ${stationStairs.length}`,
  );
  const expectedBridgeCount = countOverlaysByKind('terrace-bridge');
  assert.equal(
    terraceBridges.length,
    expectedBridgeCount,
    `expected ${expectedBridgeCount} terrace-bridge overlays including 4 Terrace 6 skywalks, got ${terraceBridges.length}`,
  );
  for (const id of [
    'bridge-west-x34-s-t6',
    'bridge-west-x34-n-t6',
    'bridge-east-x44-s-t6',
    'bridge-east-x44-n-t6',
    'bridge-east-x44-south-t6',
  ]) {
    assert.ok(
      terraceBridges.some(
        (b) => b.id === id && b.floor === 23.4 && b.discovery?.type === 'structural',
      ),
      `expected Terrace 6 terrace-bridge overlay ${id} at floor 23.4 with structural discovery`,
    );
  }
  for (const [id, floor] of [
    ['bridge-west-y45-t2', 1.8],
    ['bridge-west-y123-t2', 1.8],
    ['bridge-west-y201-t2', 1.8],
    ['bridge-west-x39-s-t2', 1.8],
    ['bridge-west-y240-t2', 1.8],
    ['bridge-east-x39-s-t2', 1.8],
    ['bridge-east-y201-t2', 1.8],
    ['bridge-east-y240-t2', 1.8],
    ['bridge-east-x39-s-t3', 7.2],
    ['bridge-east-y201-t3', 7.2],
    ['bridge-east-y240-t3', 7.2],
    ['bridge-west-x39-s-t3', 7.2],
    ['bridge-west-y240-t3', 7.2],
    ['bridge-west-y45-t5', 18],
    ['bridge-west-y123-t5', 18],
  ]) {
    assert.ok(
      terraceBridges.some(
        (b) => b.id === id && b.floor === floor && b.discovery?.type === 'structural',
      ),
      `expected terrace-bridge overlay ${id} at floor ${floor} with structural discovery`,
    );
  }

  const scene = new THREE.Scene();
  const built = buildExpansionOverlays(scene, overlays);
  const stats = built.getStats();

  assert.equal(stats.overlays, overlays.length);
  assert.ok(
    stats.sharedMaterials <= 4,
    `expected shared materials <= 4 across all overlays, got ${stats.sharedMaterials}`,
  );
  assert.ok(
    stats.drawCalls > 4 && stats.drawCalls <= OVERLAY_MAX_CHUNKS,
    `expected spatially chunked BatchedMesh draw calls in (4, ${OVERLAY_MAX_CHUNKS}] for ${overlays.length} overlays, got ${stats.drawCalls}`,
  );
  assert.ok(stats.drawCalls <= stats.overlays * 6);
  assert.ok(
    stats.totalInstances >= 200,
    `expected rich instanced stair & bridge geometry, got ${stats.totalInstances}`,
  );

  built.dispose();
  assert.equal(built.getStats().overlays, 0);
  assert.equal(built.group.children.length, 0);
});

test('trolley-infill-station overlays build pooled instanced station decks, canopies, and stairs for all six infill stops', () => {
  const infillDefs = overlays.filter((o) => o.kind === 'trolley-infill-station');
  const expectedInfillCount = countOverlaysByKind('trolley-infill-station');
  assert.equal(
    infillDefs.length,
    expectedInfillCount,
    `expected ${expectedInfillCount} trolley-infill-station overlays in district.json`,
  );

  const scene = new THREE.Scene();
  const built = buildExpansionOverlays(scene, infillDefs);
  const stats = built.getStats();
  assert.equal(stats.overlays, infillDefs.length);
  assert.ok(stats.totalInstances >= 40, 'expected decks, canopies, lanterns, piers, and stairs');
  assert.ok(
    stats.drawCalls > 0 && stats.drawCalls <= 24,
    `expected <= 24 spatially chunked draw calls for infill stops, got ${stats.drawCalls}`,
  );
  assert.ok(
    stats.sharedMaterials <= 4,
    `expected sharedMaterials <= 4, got ${stats.sharedMaterials}`,
  );

  built.dispose();
  assert.equal(built.getStats().overlays, 0);
  assert.equal(built.getStats().drawCalls, 0);
});

test('buildExpansionOverlays pools cafe-terrace with lantern-pavilion and plaza-kiosk in 3 draw calls and 3 shared materials', () => {
  const scene = new THREE.Scene();
  const defs = [];
  for (let i = 0; i < 4; i++) {
    defs.push({
      id: `terrace-${i}`,
      kind: 'cafe-terrace',
      x: i * 14,
      north: 120 + i * 5,
      floor: 2.7,
      width: 4.8,
      depth: 3.4,
      yaw: i * 0.2,
      accent: '#ffc845',
      secondary: '#45fff4',
    });
    defs.push({
      id: `pav-mix-${i}`,
      kind: 'lantern-pavilion',
      x: i * 14 + 6,
      north: 130 + i * 5,
      floor: 2.7,
      lanternCount: 8,
    });
    defs.push({
      id: `kiosk-mix-${i}`,
      kind: 'plaza-kiosk',
      x: i * 14 - 6,
      north: 110 + i * 5,
      floor: 2.7,
    });
  }

  const built = buildExpansionOverlays(scene, defs);
  const stats = built.getStats();
  assert.equal(stats.overlays, 12);
  assert.ok(
    stats.drawCalls >= 3 && stats.drawCalls <= 9,
    `expected 3..9 spatially chunked BatchedMesh draw calls across all 3 overlay kinds, got ${stats.drawCalls}`,
  );
  assert.ok(stats.drawCalls <= stats.overlays * 6);
  assert.equal(stats.sharedMaterials, 3, 'cafe-terrace must reuse the 3 shared materials');
  assert.ok(stats.totalInstances > 100);

  built.dispose();
  assert.equal(built.getStats().drawCalls, 0);
  assert.equal(built.getStats().overlays, 0);
});

test('casa-hearth overlays furnish bridged upper terrace and mid-tier Casas using shared BatchedMesh buckets and 3 shared materials', () => {
  const hearthDefs = overlays.filter((o) => o.kind === 'casa-hearth');
  const expectedHearthCount = countOverlaysByKind('casa-hearth');
  assert.equal(
    hearthDefs.length,
    expectedHearthCount,
    `expected ${expectedHearthCount} casa-hearth overlays in shared/district.json`,
  );

  const scene = new THREE.Scene();
  const built = buildExpansionOverlays(scene, hearthDefs);
  const stats = built.getStats();
  assert.equal(stats.overlays, hearthDefs.length);
  assert.equal(stats.sharedMaterials, 3, 'casa-hearth must reuse the 3 shared materials');
  assert.ok(
    stats.drawCalls >= 3 && stats.drawCalls <= 24,
    `expected 3..24 spatially chunked BatchedMesh draw calls for casa-hearth overlays, got ${stats.drawCalls}`,
  );
  assert.equal(
    stats.totalInstances,
    hearthDefs.length * (11 + 4),
    'expected 11 near + 4 far instanced parts per casa-hearth',
  );

  built.dispose();
  assert.equal(built.getStats().drawCalls, 0);
  assert.equal(built.getStats().overlays, 0);
});

test('all expansion overlays satisfy the spot/transit/structural discovery contract and east-overlook-pavilion is localized', () => {
  assert.equal(
    overlays.length,
    worldCounts.overlays,
    `expected ${worldCounts.overlays} overlays in shared/district.json`,
  );
  const registry = createExpansionOverlayRegistry();
  for (const kind of OVERLAY_COLLIDER_KINDS) {
    assert.ok(registry.get(kind), `expected overlay builder for kind "${kind}"`);
  }

  const spotIds = new Set(spots.map((s) => s.id));
  const transitPlatformIds = new Set(allTransitPlatforms().map((p) => p.id));

  assert.ok(
    spotIds.has('east-overlook-pavilion'),
    'expected east-overlook-pavilion in district.spots',
  );
  assert.ok(
    SPOT_EN['east-overlook-pavilion']?.name &&
      SPOT_EN['east-overlook-pavilion']?.subtitle &&
      SPOT_EN['east-overlook-pavilion']?.action,
    'expected complete EN locale entry for east-overlook-pavilion',
  );
  assert.ok(
    SPOT_KO['east-overlook-pavilion']?.name &&
      SPOT_KO['east-overlook-pavilion']?.subtitle &&
      SPOT_KO['east-overlook-pavilion']?.action,
    'expected complete KO locale entry for east-overlook-pavilion',
  );

  for (const overlay of overlays) {
    const errors = validateOverlayDiscovery(overlay, { spotIds, transitPlatformIds });
    assert.deepEqual(
      errors,
      [],
      `overlay "${overlay.id}" failed discovery contract: ${errors.join('; ')}`,
    );
    if (overlay.discovery.type === 'spot') {
      assert.ok(
        SPOT_EN[overlay.discovery.id]?.name,
        `overlay "${overlay.id}" spot "${overlay.discovery.id}" must have EN localization`,
      );
      assert.ok(
        SPOT_KO[overlay.discovery.id]?.name,
        `overlay "${overlay.id}" spot "${overlay.discovery.id}" must have KO localization`,
      );
    }
  }
});

test('all seven overlay builders produce exact transform matrices, instance counts, and colors including rotated cafe-terrace plinths', () => {
  const makeExpectedMatrix = (pos, rot = [0, 0, 0], scale = [1, 1, 1]) => {
    const obj = new THREE.Object3D();
    obj.position.set(pos[0], pos[1], pos[2]);
    obj.rotation.set(rot[0], rot[1], rot[2]);
    obj.scale.set(scale[0], scale[1], scale[2]);
    obj.updateMatrix();
    return Array.from(obj.matrix.elements);
  };

  const readBucketInstances = (built) => {
    const m = new THREE.Matrix4();
    const c = new THREE.Color();
    const byMaterial = new Map();
    for (const mesh of built.group.children) {
      if (mesh.name.endsWith('_far')) continue;
      const matKey = mesh.material.uuid;
      let entry = byMaterial.get(matKey);
      const count = mesh.isBatchedMesh ? mesh.instanceCount : mesh.count;
      const hasColor = mesh.isBatchedMesh
        ? mesh._colorsTexture !== null
        : mesh.instanceColor !== null;
      if (!entry) {
        entry = {
          isBatchedMesh: Boolean(mesh.isBatchedMesh),
          materialColor: mesh.material.color.getHex(),
          hasColor,
          count: 0,
          items: [],
        };
        byMaterial.set(matKey, entry);
      } else {
        entry.hasColor = entry.hasColor || hasColor;
      }
      entry.count += count;
      for (let i = 0; i < count; i++) {
        mesh.getMatrixAt(i, m);
        let color = null;
        if (hasColor) {
          mesh.getColorAt(i, c);
          color = c.getHex();
        }
        entry.items.push({ elements: Array.from(m.elements), color });
      }
    }
    return [...byMaterial.values()];
  };

  const assertMatrixEqual = (actual, expected, label) => {
    for (let i = 0; i < 16; i++) {
      assert.ok(
        Math.abs(actual[i] - expected[i]) < 1e-6,
        `${label} matrix[${i}] mismatch: expected ${expected[i]}, got ${actual[i]}`,
      );
    }
  };

  // 1. lantern-pavilion: verify plinths keep rotation [0, 0, 0] and scale [1, 1, 1]
  {
    const scene = new THREE.Scene();
    const built = buildExpansionOverlays(scene, [
      {
        id: 'reg-pav',
        kind: 'lantern-pavilion',
        x: 10,
        north: 20,
        floor: 1.5,
        radius: 4,
        lanternCount: 4,
        accent: '#ffc845',
        secondary: '#45fff4',
      },
    ]);
    // 20 near + 8 far = 28 total instances
    assert.equal(built.getStats().totalInstances, 28);
    const buckets = readBucketInstances(built);
    assert.equal(buckets.length, 3);
    const [stoneBucket, beamBucket, lanternBucket] = buckets;
    assert.equal(stoneBucket.hasColor, false);
    assert.equal(stoneBucket.count, 12); // 4 interleaved (pillar, plinth) pairs + 4 lantern cords
    assert.equal(beamBucket.hasColor, true);
    assert.equal(lanternBucket.hasColor, true);

    // Low-poly lantern geometry uses SphereGeometry(0.24, 6, 4) = 36 triangles
    const lanternMesh = built.group.children[2];
    const lanternRange = lanternMesh.getGeometryRangeAt(lanternMesh.getGeometryIdAt(0));
    assert.equal(lanternRange.count / 3, 36, 'expected 36 triangles per low-poly lantern sphere');

    const angle0 = Math.PI / 4;
    const px0 = 10 + Math.cos(angle0) * 4;
    const pz0 = -20 + Math.sin(angle0) * 4;
    assertMatrixEqual(
      stoneBucket.items[0].elements,
      makeExpectedMatrix([px0, 3.3, pz0], [0, 0, 0], [1, 1, 1]),
      'lantern-pavilion pillar[0]',
    );
    assertMatrixEqual(
      stoneBucket.items[1].elements,
      makeExpectedMatrix([px0, 1.7, pz0], [0, 0, 0], [1, 1, 1]),
      'lantern-pavilion plinth[0]',
    );
    assert.equal(beamBucket.items[0].color, 0xffc845);
    assert.equal(beamBucket.items[1].color, 0x45fff4);
    assert.equal(lanternBucket.items[0].color, 0xffc845);
    assert.equal(lanternBucket.items[1].color, 0x45fff4);
    built.dispose();
  }

  // 2. plaza-kiosk: verify roof keeps explicit scale [1, 1, 1] and rotation [0, yaw + PI/4, 0]
  {
    const scene = new THREE.Scene();
    const yaw = 0.6;
    const built = buildExpansionOverlays(scene, [
      {
        id: 'reg-kiosk',
        kind: 'plaza-kiosk',
        x: 5,
        north: 12,
        floor: 0.9,
        yaw,
        accent: '#ff5e8a',
      },
    ]);
    // 6 near + 6 far = 12 total instances
    assert.equal(built.getStats().totalInstances, 12);
    const [baseBucket, roofBucket] = readBucketInstances(built);
    assert.equal(baseBucket.hasColor, false);
    assert.equal(baseBucket.count, 5); // 1 counter base + 4 corner columns
    assert.equal(roofBucket.hasColor, true);
    assertMatrixEqual(
      baseBucket.items[0].elements,
      makeExpectedMatrix([5, 1.45, -12], [0, yaw, 0], [1, 1, 1]),
      'plaza-kiosk base',
    );
    const cosY = Math.cos(yaw);
    const sinY = Math.sin(yaw);
    const col0x = 5 + -1.18 * cosY + -0.78 * sinY;
    const col0z = -12 - -1.18 * sinY + -0.78 * cosY;
    assertMatrixEqual(
      baseBucket.items[1].elements,
      makeExpectedMatrix([col0x, 0.9 + 1.565, col0z], [0, yaw, 0], [0.65, 1.03 / 3.6, 0.65]),
      'plaza-kiosk corner column[0]',
    );
    assertMatrixEqual(
      roofBucket.items[0].elements,
      makeExpectedMatrix([5, 3.5, -12], [0, yaw + Math.PI / 4, 0], [1, 1, 1]),
      'plaza-kiosk roof',
    );
    assert.equal(roofBucket.items[0].color, 0xff5e8a);
    built.dispose();
  }

  // 3. cafe-terrace: verify corner plinths preserve explicit rotation [0, yaw, 0]
  {
    const scene = new THREE.Scene();
    const yaw = 0.75;
    const width = 4.8;
    const depth = 3.6;
    const built = buildExpansionOverlays(scene, [
      {
        id: 'reg-cafe',
        kind: 'cafe-terrace',
        x: -8,
        north: 30,
        floor: 2.0,
        yaw,
        width,
        depth,
        accent: '#ffc845',
        secondary: '#45fff4',
      },
    ]);
    // 22 near + 8 far = 30 total instances
    assert.equal(built.getStats().totalInstances, 30);
    const buckets = readBucketInstances(built);
    assert.equal(buckets.length, 3);
    const [stoneBucket, trimBucket, lanternBucket] = buckets;
    assert.equal(stoneBucket.count, 10); // 4 corner (pillar, plinth) pairs + 2 table pedestals
    assert.equal(trimBucket.count, 6); // 4 beams + 2 tables
    assert.equal(lanternBucket.count, 6);
    assert.equal(stoneBucket.hasColor, false);
    assert.equal(trimBucket.hasColor, true);
    assert.equal(lanternBucket.hasColor, true);

    const cosY = Math.cos(yaw);
    const sinY = Math.sin(yaw);
    const toWorld = (lx, lz) => [-8 + lx * cosY + lz * sinY, -30 - lx * sinY + lz * cosY];
    const [c0x, c0z] = toWorld(-width * 0.5, -depth * 0.5);

    assertMatrixEqual(
      stoneBucket.items[0].elements,
      makeExpectedMatrix([c0x, 3.512, c0z], [0, yaw, 0], [0.85, 0.84, 0.85]),
      'cafe-terrace corner pillar[0]',
    );
    assertMatrixEqual(
      stoneBucket.items[1].elements,
      makeExpectedMatrix([c0x, 2.18, c0z], [0, yaw, 0], [0.62, 0.9, 0.62]),
      'cafe-terrace rotated corner plinth[0]',
    );
    const [t0x, t0z] = toWorld(-width * 0.24, 0);
    assertMatrixEqual(
      trimBucket.items[4].elements,
      makeExpectedMatrix([t0x, 2.755, t0z], [0, yaw, 0], [1, 1, 1]),
      'cafe-terrace table[0]',
    );
    assert.equal(trimBucket.items[4].color, 0xffc845);
    assert.equal(trimBucket.items[5].color, 0x45fff4);
    built.dispose();
  }

  // 4. station-stair: verify sloped stringers, handrails, posts, lanterns, and landings
  {
    const scene = new THREE.Scene();
    const built = buildExpansionOverlays(scene, [
      {
        id: 'reg-stair',
        kind: 'station-stair',
        x0: 0,
        x1: 2,
        n0: 0,
        n1: 4,
        z0: 0,
        z1: 2,
        axis: 'y',
        accent: '#a8ff60',
        landings: [{ x0: 0, x1: 2, n0: 4, n1: 5.5, floor: 2 }],
      },
    ]);
    const buckets = readBucketInstances(built);
    assert.equal(buckets.length, 3);
    const [ironBucket, trimBucket, lanternBucket] = buckets;
    assert.equal(ironBucket.hasColor, false);
    assert.equal(trimBucket.hasColor, true);
    assert.equal(lanternBucket.hasColor, true);
    assert.equal(trimBucket.count, 4); // 2 flight handrails + 2 landing side guardrails
    assert.equal(lanternBucket.count, 4);
    const pitch = Math.atan2(2, 4);
    const slopeLen = Math.hypot(4, 2);
    assertMatrixEqual(
      trimBucket.items[0].elements,
      makeExpectedMatrix([1 - (2 * 0.5 - 0.06), 1.94, -2], [pitch, 0, 0], [0.1, 0.08, slopeLen]),
      'station-stair handrail[0]',
    );
    assert.equal(trimBucket.items[0].color, 0xa8ff60);
    assert.equal(lanternBucket.items[0].color, 0xa8ff60);
    built.dispose();
  }

  // 5. terrace-bridge: verify deck, edge trim, posts, and alternating lantern colors
  {
    const scene = new THREE.Scene();
    const built = buildExpansionOverlays(scene, [
      {
        id: 'reg-bridge',
        kind: 'terrace-bridge',
        x0: 0,
        x1: 9,
        n0: 10,
        n1: 12,
        floor: 3,
        accent: '#ffc845',
        secondary: '#45fff4',
      },
    ]);
    const buckets = readBucketInstances(built);
    assert.equal(buckets.length, 3);
    const [ironBucket, trimBucket, lanternBucket] = buckets;
    assert.equal(ironBucket.hasColor, false);
    assert.equal(trimBucket.hasColor, true);
    assert.equal(lanternBucket.hasColor, true);
    assertMatrixEqual(
      ironBucket.items[0].elements,
      makeExpectedMatrix([4.5, 2.86, -11], [0, 0, 0], [9, 0.28, 2]),
      'terrace-bridge deck',
    );
    assert.equal(trimBucket.items[0].color, 0xffc845);
    assert.equal(lanternBucket.items[0].color, 0xffc845);
    assert.equal(lanternBucket.items[2].color, 0x45fff4);
    built.dispose();
  }

  // 6. trolley-infill-station: verify deck, canopy, piers, landings, flights, and tower posts
  {
    const scene = new THREE.Scene();
    const built = buildExpansionOverlays(scene, [
      {
        id: 'reg-infill',
        kind: 'trolley-infill-station',
        deck: { x0: 0, x1: 8, n0: 0, n1: 6 },
        floor: 6,
        groundFloor: 0,
        accent: '#ffc845',
        secondary: '#45fff4',
        landings: [[8, 10, 0, 2, 3]],
        flights: [
          [8, 12, 2, 4, 0, 3, 'x'],
          [8, 10, 2, 6, 3, 6, 'y'],
        ],
        towerBounds: [8, 12, 0, 6],
      },
    ]);
    const buckets = readBucketInstances(built);
    assert.equal(buckets.length, 3);
    const [stoneBucket, trimBoxBucket, lanternBucket] = buckets;
    assert.equal(stoneBucket.hasColor, false);
    assert.equal(trimBoxBucket.hasColor, true);
    assert.equal(lanternBucket.hasColor, true);
    assert.equal(lanternBucket.count, 6);
    assertMatrixEqual(
      stoneBucket.items[0].elements,
      makeExpectedMatrix([4, 5.78, -3], [0, 0, 0], [8, 0.44, 6]),
      'trolley-infill-station deck',
    );
    const pitchX = Math.atan2(3, 4);
    // Verify stepped treads and sloped stringers replace the legacy single tilted ramp box on the x-flight
    const slopedXStringers = stoneBucket.items.filter((item) => {
      const m = new THREE.Matrix4().fromArray(item.elements);
      const pos = new THREE.Vector3();
      const quat = new THREE.Quaternion();
      const scl = new THREE.Vector3();
      m.decompose(pos, quat, scl);
      return (
        Math.abs(pos.x - 10) < 1e-4 &&
        Math.abs(pos.y - 1.34) < 1e-4 &&
        Math.abs(scl.x - 5) < 1e-4 &&
        Math.abs(scl.y - 0.26) < 1e-4 &&
        Math.abs(scl.z - 0.12) < 1e-4
      );
    });
    assert.equal(slopedXStringers.length, 2, 'expected twin sloped stringers on x-flight');
    assertMatrixEqual(
      slopedXStringers[0].elements,
      makeExpectedMatrix([10, 1.34, -2.08], [0, 0, pitchX], [5, 0.26, 0.12]),
      'trolley-infill-station x-flight stringer[0]',
    );
    assert.equal(trimBoxBucket.items[0].color, 0xffc845);
    assert.equal(trimBoxBucket.items[1].color, 0x45fff4);
    built.dispose();
  }

  // 7. casa-hearth: verify rotated hearth plinth, jambs, beams, and lanterns
  {
    const scene = new THREE.Scene();
    const yaw = 0.5;
    const built = buildExpansionOverlays(scene, [
      {
        id: 'reg-hearth',
        kind: 'casa-hearth',
        x: 12,
        north: 40,
        floor: 4,
        yaw,
        accent: '#ff8a3d',
        secondary: '#45fff4',
      },
    ]);
    // 11 near + 4 far = 15 total instances
    assert.equal(built.getStats().totalInstances, 15);
    const buckets = readBucketInstances(built);
    assert.equal(buckets.length, 3);
    const [stoneBucket, beamBucket, lanternBucket] = buckets;
    assert.equal(stoneBucket.hasColor, false);
    assert.equal(stoneBucket.count, 6); // plinth + 2 jambs + 2 chimney piers + ember grate
    assert.equal(beamBucket.hasColor, true);
    assert.equal(lanternBucket.hasColor, true);
    assertMatrixEqual(
      stoneBucket.items[0].elements,
      makeExpectedMatrix([12, 4.24, -40], [0, -yaw, 0], [1.15, 1.2, 0.58]),
      'casa-hearth plinth',
    );
    assert.equal(beamBucket.items[0].color, 0xff8a3d);
    assert.equal(beamBucket.items[1].color, 0x45fff4);
    assert.equal(lanternBucket.items[0].color, 0xff8a3d);
    assert.equal(lanternBucket.items[1].color, 0x45fff4);
    built.dispose();
  }
});

test('shared lantern-glow and trim materials inject BatchedMesh emissive color hook while stone and iron stay unpatched', () => {
  const scene = new THREE.Scene();
  const built = buildExpansionOverlays(scene, [
    {
      id: 'shader-pavilion',
      kind: 'lantern-pavilion',
      x: 0,
      north: 10,
      floor: 0,
      lanternCount: 4,
      accent: '#45fff4',
      secondary: '#ff5e8a',
    },
    {
      id: 'shader-stair',
      kind: 'station-stair',
      bounds: [10, 14, 10, 16],
      z0: 0,
      z1: 3,
      axis: 'y',
      accent: '#ff968a',
    },
  ]);

  const materials = [...new Set(built.group.children.map((m) => m.material))];
  assert.equal(
    materials.length,
    4,
    'expected 4 shared overlay materials (stone, iron, trim, lantern-glow)',
  );

  const lanternMat = materials.find((m) => m.emissiveIntensity === 1.25);
  const trimMat = materials.find((m) => m.emissive.getHex() === 0x3a2040);
  const stoneMat = materials.find((m) => m.color.getHex() === 0x3b2854);
  const ironMat = materials.find((m) => m.color.getHex() === 0x262936);

  assert.ok(lanternMat && trimMat && stoneMat && ironMat, 'expected all 4 shared materials');
  assert.equal(
    lanternMat.emissive.getHex(),
    0xffffff,
    'expected lantern-glow to use white emissive base so instance color tints emission',
  );
  assert.equal(lanternMat.emissiveIntensity, 1.25);

  for (const mat of [lanternMat, trimMat]) {
    const cacheKey = mat.customProgramCacheKey();
    assert.equal(typeof cacheKey, 'string');
    assert.ok(cacheKey.length > 0, 'expected non-empty customProgramCacheKey');

    const mockShader = {
      fragmentShader: THREE.ShaderLib.standard.fragmentShader,
    };
    mat.onBeforeCompile(mockShader, null);
    assert.match(
      mockShader.fragmentShader,
      /#include <emissivemap_fragment>\s*#if defined\( USE_BATCHING_COLOR \).*defined\( USE_COLOR \).*defined\( USE_COLOR_ALPHA \).*defined\( USE_INSTANCING_COLOR \)\s*totalEmissiveRadiance \*= vColor\.rgb;\s*#endif/,
      'expected emissive radiance to be multiplied by vColor.rgb under BatchedMesh/color defines',
    );
  }

  for (const mat of [stoneMat, ironMat]) {
    const cacheKey = mat.customProgramCacheKey();
    assert.equal(
      cacheKey,
      'city-pbr-macro|coco-contact-ao-wear-v1:world-terrace:prim|coco-atmospheric-fog-v1|fresnel-rim:arch:270:3100:440',
      'expected stone and iron to share composed world-space PBR, contact AO/edge wear, atmospheric fog, and Fresnel rim cache key without emissive vColor',
    );
    const mockShader = {
      fragmentShader: THREE.ShaderLib.standard.fragmentShader,
    };
    mat.onBeforeCompile(mockShader, null);
    assert.doesNotMatch(
      mockShader.fragmentShader,
      /totalEmissiveRadiance \*= vColor\.rgb;/,
      'expected stone and iron not to inject emissive vColor radiance modulation',
    );
    assert.match(
      mockShader.fragmentShader,
      /uFogHeightFalloff/,
      'expected stone and iron to include atmospheric height fog shader',
    );
    assert.match(
      mockShader.fragmentShader,
      /cocoRimRadiance/,
      'expected stone and iron to include Fresnel rim shader',
    );
  }

  built.dispose();
});

test('terrace-bridge overlays have zero 3D overlaps, unobstructed perpendicular junction mouths, and deduplicated collinear seam posts', () => {
  const bridges = overlays.filter((o) => o.kind === 'terrace-bridge');
  assert.equal(bridges.length, 33);

  // 1. Zero 3D bounding-box volume overlap between any terrace-bridge pair
  for (let i = 0; i < bridges.length; i++) {
    const a = bridges[i];
    const ax0 = Math.min(a.x0, a.x1);
    const ax1 = Math.max(a.x0, a.x1);
    const an0 = Math.min(a.n0, a.n1);
    const an1 = Math.max(a.n0, a.n1);
    const ay0 = a.floor - 0.28;
    const ay1 = a.floor + 1.24;
    for (let j = i + 1; j < bridges.length; j++) {
      const b = bridges[j];
      const bx0 = Math.min(b.x0, b.x1);
      const bx1 = Math.max(b.x0, b.x1);
      const bn0 = Math.min(b.n0, b.n1);
      const bn1 = Math.max(b.n0, b.n1);
      const by0 = b.floor - 0.28;
      const by1 = b.floor + 1.24;
      const ox = Math.max(0, Math.min(ax1, bx1) - Math.max(ax0, bx0));
      const on = Math.max(0, Math.min(an1, bn1) - Math.max(an0, bn0));
      const oy = Math.max(0, Math.min(ay1, by1) - Math.max(ay0, by0));
      assert.equal(
        ox * on * oy,
        0,
        `terrace-bridge pair ${a.id} <-> ${b.id} must not overlap in 3D`,
      );
    }
  }

  // 2. Build all terrace-bridges and extract world-space AABBs for every rendered instance above deck level
  const scene = new THREE.Scene();
  const built = buildExpansionOverlays(scene, bridges);
  const aboveDeckBoxes = [];
  const mat = new THREE.Matrix4();
  const pos = new THREE.Vector3();
  const quat = new THREE.Quaternion();
  const scale = new THREE.Vector3();

  for (const mesh of built.group.children) {
    if (!mesh.isBatchedMesh) continue;
    const isLantern = mesh.material.emissiveIntensity === 1.25;
    for (let i = 0; i < mesh.instanceCount; i++) {
      mesh.getMatrixAt(i, mat);
      mat.decompose(pos, quat, scale);
      const size = isLantern ? scale.clone().multiplyScalar(0.48) : scale;
      const box = new THREE.Box3().setFromCenterAndSize(pos, size);
      aboveDeckBoxes.push({ pos: pos.clone(), scale: scale.clone(), box });
    }
  }

  // 3. Verify zero railings, posts, or lanterns cross the interior of the 3 perpendicular junction mouths
  const junctionMouths = [
    {
      label: 'West Terrace 5 T-junction (-40.15, 18.0, -198.3)',
      floor: 18.0,
      // Interior of mouth along z = -199.1, inset inside side rails/lanterns at x = -41.14 and -39.06
      minX: -40.9,
      maxX: -39.3,
      minZ: -199.2,
      maxZ: -198.9,
    },
    {
      label: 'East Terrace 4 T-junction (75.85, 12.6, -198.3)',
      floor: 12.6,
      minX: 75.1,
      maxX: 76.65,
      minZ: -199.2,
      maxZ: -198.9,
    },
    {
      label: 'West Terrace 2 T-junction (-40.15, 1.8, -198.05)',
      floor: 1.8,
      // Interior of mouth along x = -41.2, inset inside side rails/lanterns at z = -199.04 and -197.06
      minX: -41.3,
      maxX: -41.0,
      minZ: -198.8,
      maxZ: -197.3,
    },
  ];

  for (const mouth of junctionMouths) {
    const mouthBox = new THREE.Box3(
      new THREE.Vector3(mouth.minX, mouth.floor + 0.05, mouth.minZ),
      new THREE.Vector3(mouth.maxX, mouth.floor + 1.5, mouth.maxZ),
    );
    const hits = aboveDeckBoxes.filter(({ box }) => box.intersectsBox(mouthBox));
    assert.equal(
      hits.length,
      0,
      `${mouth.label} must have 0 railings/posts/lanterns crossing the walkable mouth, found ${hits.length}`,
    );
  }

  // 4. Verify collinear Terrace 6 seams have exactly 2 posts (one per side, no duplicates)
  const collinearSeams = [
    { label: 'West T6 seam (-35.05, 23.4, -199.05)', x: -35.05, floor: 23.4, z: -199.05 },
    { label: 'East T6 north seam (42.95, 23.4, -199.05)', x: 42.95, floor: 23.4, z: -199.05 },
    { label: 'East T6 south seam (42.95, 23.4, -160.05)', x: 42.95, floor: 23.4, z: -160.05 },
  ];
  for (const seam of collinearSeams) {
    const postsAtSeam = aboveDeckBoxes.filter(
      ({ pos: p, scale: s }) =>
        Math.abs(s.y - 1.04) < 0.02 &&
        Math.abs(p.y - (seam.floor + 0.52)) < 0.05 &&
        Math.abs(p.x - seam.x) < 1.3 &&
        Math.abs(p.z - seam.z) < 0.08,
    );
    assert.equal(
      postsAtSeam.length,
      2,
      `${seam.label} must have exactly 2 posts (1 per side), got ${postsAtSeam.length}`,
    );
  }

  built.dispose();
});

test('deriveOverlayColliders matches buildExpansionOverlays visual stone jamb coordinates within 0.01m for all 13 casa-hearth overlays', () => {
  const hearthDefs = overlays.filter((o) => o.kind === 'casa-hearth');
  assert.equal(hearthDefs.length, 13, `expected 13 casa-hearth overlays, got ${hearthDefs.length}`);

  const mat = new THREE.Matrix4();
  const pos = new THREE.Vector3();
  const quat = new THREE.Quaternion();
  const scale = new THREE.Vector3();

  for (const def of hearthDefs) {
    const scene = new THREE.Scene();
    const built = buildExpansionOverlays(scene, [def]);
    const stoneMesh = built.group.children.find(
      (m) => m.isBatchedMesh && m.material.color.getHex() === 0x3b2854,
    );
    assert.ok(stoneMesh, `expected stone BatchedMesh for ${def.id}`);
    assert.equal(
      stoneMesh.instanceCount,
      6,
      `expected plinth + 2 jambs + 2 chimney piers + ember grate for ${def.id}`,
    );

    const visualJambs = [];
    for (let i = 1; i <= 2; i++) {
      stoneMesh.getMatrixAt(i, mat);
      mat.decompose(pos, quat, scale);
      visualJambs.push([pos.x, -pos.z]);
    }
    built.dispose();

    const derived = deriveOverlayColliders([def]);
    assert.equal(
      derived.boxes.length + derived.obbs.length,
      1,
      `expected 1 rotated plinth box/OBB for ${def.id}`,
    );
    assert.equal(derived.circles.length, 2, `expected 2 jamb collider circles for ${def.id}`);
    const colliderJambs = derived.circles.map(([cx, cn]) => [cx, cn]);

    for (let k = 0; k < 2; k++) {
      const [vx, vn] = visualJambs[k];
      const [cx, cn] = colliderJambs[k];
      const dist = Math.hypot(vx - cx, vn - cn);
      assert.ok(
        dist < 0.01,
        `${def.id} jamb[${k}] visual (${vx.toFixed(4)}, ${vn.toFixed(4)}) vs collider (${cx.toFixed(4)}, ${cn.toFixed(4)}) diverged by ${dist.toFixed(4)}m`,
      );
    }
  }
});

test('pierFloor extends lantern-pavilion and trolley-infill-station piers to canyon floor while preserving draw calls and navigation colliders', () => {
  const pavDef = overlays.find((o) => o.id === 'lower-city-lantern-pavilion');
  assert.ok(pavDef, 'expected lower-city-lantern-pavilion');
  assert.equal(pavDef.pierFloor, -20);

  const pavScene = new THREE.Scene();
  const pavBuilt = buildExpansionOverlays(pavScene, [pavDef]);
  assert.equal(pavBuilt.getStats().drawCalls, 3);
  assert.equal(pavBuilt.getStats().sharedMaterials, 3);
  // Near: 4 pillars + 4 plinths + 4 under-piers + 4 beams + 8 lanterns + 8 cords = 32; Far: 4 pillars + 4 under-piers + 4 beams = 12
  assert.equal(pavBuilt.getStats().totalInstances, 44);
  pavBuilt.dispose();

  const stationDef = overlays.find((o) => o.id === 'trolley-station-south');
  assert.ok(stationDef, 'expected trolley-station-south');
  assert.equal(stationDef.pierFloor, -20);
  const colliders = deriveOverlayColliders([stationDef]);
  // All viaduct and tower pier colliders stay bounded by groundFloor (0), not pierFloor (-20)
  for (const [, , , bottom] of colliders.circles) {
    assert.ok(
      bottom >= stationDef.groundFloor - 1e-6,
      `expected station collider bottom >= groundFloor (${stationDef.groundFloor}), got ${bottom}`,
    );
  }
});

test('spatially chunked runtime overlays produce compact bounding spheres (< 120m), cut visible triangles by >= 55%, and trigger zero per-frame _indirectTexture uploads', () => {
  const scene = new THREE.Scene();
  const built = buildExpansionOverlays(scene, overlays);

  const batches = [];
  built.group.traverse((obj) => {
    if (obj.isBatchedMesh) batches.push(obj);
  });

  assert.ok(batches.length > 4, `expected spatially chunked buckets (> 4), got ${batches.length}`);

  let maxRadius = 0;
  for (const batch of batches) {
    assert.equal(batch.frustumCulled, true);
    assert.equal(batch.perObjectFrustumCulled, false);
    assert.ok(batch.boundingSphere && batch.boundingSphere.radius > 0);
    if (batch.boundingSphere.radius > maxRadius) {
      maxRadius = batch.boundingSphere.radius;
    }
  }
  assert.ok(
    maxRadius < 120,
    `expected spatial cell bounding sphere radii far smaller than prior 282.34m town-wide buckets, got max ${maxRadius.toFixed(2)}m`,
  );

  const initCam = new THREE.PerspectiveCamera(65, 16 / 9, 0.25, 1600);
  initCam.position.set(0, 8, 20);
  initCam.lookAt(0, 8, -100);
  initCam.updateMatrixWorld(true);
  const mockRenderer = {};

  const batchTriangles = new Map();
  let totalTriangles = 0;
  for (const batch of batches) {
    batch.onBeforeRender(mockRenderer, scene, initCam, batch.geometry, batch.material);
    let tris = 0;
    for (let i = 0; i < batch._multiDrawCount; i++) {
      tris += batch._multiDrawCounts[i] / 3;
    }
    batchTriangles.set(batch, tris);
    totalTriangles += tris;
  }

  // Consecutive moving and stationary camera frames must trigger zero _indirectTexture uploads
  const initialVersions = batches.map((b) => b._indirectTexture.version);
  for (let f = 0; f < 40; f++) {
    initCam.position.x = Math.sin(f * 0.15) * 12;
    initCam.updateMatrixWorld(true);
    for (const batch of batches) {
      batch.onBeforeRender(mockRenderer, scene, initCam, batch.geometry, batch.material);
    }
  }
  for (let f = 0; f < 15; f++) {
    for (const batch of batches) {
      batch.onBeforeRender(mockRenderer, scene, initCam, batch.geometry, batch.material);
    }
  }
  for (let i = 0; i < batches.length; i++) {
    assert.equal(
      batches[i]._indirectTexture.version - initialVersions[i],
      0,
      `expected zero _indirectTexture.version increments on ${batches[i].name}`,
    );
  }

  // Frustum culling across interior and edge viewpoints must cut visible triangles by >= 55%
  const projScreenMatrix = new THREE.Matrix4();
  const frustum = new THREE.Frustum();
  const viewpoints = [
    { name: 'Zocalo South', pos: [0, 2.54, -65], look: [0, 2.54, 35], fov: 65 },
    { name: 'East Alley', pos: [150, 4.34, -125], look: [250, 4.34, -125], fov: 65 },
    { name: 'Starlight Summit North', pos: [0, 20.54, -474], look: [0, 20.54, -574], fov: 65 },
    { name: 'West Plaza Looking West', pos: [-60, 4, -80], look: [-200, 4, -80], fov: 65 },
  ];

  for (const vp of viewpoints) {
    const cam = new THREE.PerspectiveCamera(vp.fov, 16 / 9, 0.25, 1600);
    cam.position.set(vp.pos[0], vp.pos[1], vp.pos[2]);
    cam.lookAt(vp.look[0], vp.look[1], vp.look[2]);
    cam.updateMatrixWorld(true);
    projScreenMatrix.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
    frustum.setFromProjectionMatrix(projScreenMatrix);

    let visibleTriangles = 0;
    for (const batch of batches) {
      if (batch.visible && frustum.intersectsObject(batch)) {
        visibleTriangles += batchTriangles.get(batch);
      }
    }
    const reduction = 1 - visibleTriangles / totalTriangles;
    assert.ok(
      reduction >= 0.55,
      `expected >= 55% overlay triangle reduction in ${vp.name}, got ${(reduction * 100).toFixed(1)}% (${visibleTriangles} / ${totalTriangles})`,
    );
  }

  built.dispose();
});

test('updateLod switches two-tier castle tower chunks between near, far, and culled with hysteresis across low/medium/high presets', () => {
  const scene = new THREE.Scene();
  const registry = createExpansionOverlayRegistry();
  registry.register('gothic-tower', (def, { geometries, materials }) => {
    const detailGeo = geometries.get(
      'tower-detail',
      () => new THREE.CylinderGeometry(2, 2.5, 24, 12),
    );
    const proxyGeo = geometries.get('tower-proxy', () => new THREE.BoxGeometry(4, 24, 4));
    const stoneMat = materials.get('stone', { color: 0x3b2854, roughness: 0.72 });
    const dummy = new THREE.Object3D();
    dummy.position.set(def.x, 12, -def.north);
    dummy.updateMatrix();
    const mat = dummy.matrix.clone();
    return {
      id: def.id,
      instances: [{ geometry: detailGeo, material: stoneMat, matrix: mat }],
      farInstances: [{ geometry: proxyGeo, material: stoneMat, matrix: mat }],
    };
  });

  const built = buildExpansionOverlays(
    scene,
    [
      { id: 'castle-spire', kind: 'gothic-tower', x: 200, north: 500 },
      { id: 'plaza-kiosk-only', kind: 'plaza-kiosk', x: -200, north: 500, floor: 0 },
    ],
    registry,
  );

  let stats = built.getStats();
  // tower: 1 near + 1 far; plaza-kiosk: 2 near + 1 far -> 5 chunks total, 3 near active
  assert.equal(stats.chunks, 5);
  assert.equal(stats.nearChunks, 3);
  assert.equal(stats.farChunks, 0);
  assert.equal(stats.culledChunks, 0);

  const towerNear = built.group.children.find(
    (m) => m.name.endsWith('_near') && m.boundingBox.max.y > 20,
  );
  const towerFar = built.group.children.find(
    (m) => m.name.endsWith('_far') && m.boundingBox.max.y > 20,
  );
  assert.ok(
    towerNear && towerFar,
    'expected separate near and far BatchedMesh chunks for gothic-tower',
  );
  assert.equal(towerNear.visible, true);
  assert.equal(towerFar.visible, false);

  const towerCenterZ = (towerNear.boundingBox.min.z + towerNear.boundingBox.max.z) * 0.5;
  const towerRadiusXZ = Math.hypot(
    (towerNear.boundingBox.max.x - towerNear.boundingBox.min.x) * 0.5,
    (towerNear.boundingBox.max.z - towerNear.boundingBox.min.z) * 0.5,
  );

  const lowLod = GRAPHICS_PRESETS.low.overlayLodDistance;
  const lowCull = GRAPHICS_PRESETS.low.overlayCullDistance;

  // At 100m away from tower edge -> near
  built.updateLod({ x: 200, y: 5, z: towerCenterZ + towerRadiusXZ + 100 }, GRAPHICS_PRESETS.low);
  assert.equal(towerNear.visible, true);
  assert.equal(towerFar.visible, false);

  // At lowLod + 5m (inside 7.5m hysteresis band) -> stays near (no flicker)
  built.updateLod(
    { x: 200, y: 5, z: towerCenterZ + towerRadiusXZ + lowLod + 5 },
    GRAPHICS_PRESETS.low,
  );
  assert.equal(towerNear.visible, true);
  assert.equal(towerFar.visible, false);

  // Past lowLod + 8m -> swaps to far silhouette
  built.updateLod(
    { x: 200, y: 5, z: towerCenterZ + towerRadiusXZ + lowLod + 8 },
    GRAPHICS_PRESETS.low,
  );
  assert.equal(towerNear.visible, false);
  assert.equal(towerFar.visible, true);
  stats = built.getStats();
  assert.ok(stats.farChunks >= 1);

  // Moving back to lowLod - 5m (inside hysteresis band) -> stays far (no flicker)
  built.updateLod(
    { x: 200, y: 5, z: towerCenterZ + towerRadiusXZ + lowLod - 5 },
    GRAPHICS_PRESETS.low,
  );
  assert.equal(towerNear.visible, false);
  assert.equal(towerFar.visible, true);

  // Moving closer than lowLod - 8m -> swaps back to near
  built.updateLod(
    { x: 200, y: 5, z: towerCenterZ + towerRadiusXZ + lowLod - 8 },
    GRAPHICS_PRESETS.low,
  );
  assert.equal(towerNear.visible, true);
  assert.equal(towerFar.visible, false);

  // Moving past lowCull + 10m -> culled on low preset
  built.updateLod(
    { x: 200, y: 5, z: towerCenterZ + towerRadiusXZ + lowCull + 10 },
    GRAPHICS_PRESETS.low,
  );
  assert.equal(towerNear.visible, false);
  assert.equal(towerFar.visible, false);
  stats = built.getStats();
  assert.ok(
    stats.culledChunks >= 2,
    `expected tower chunks culled beyond low preset limit, got ${stats.culledChunks}`,
  );

  // Switching to medium preset at same position -> far silhouette
  built.updateLod(
    { x: 200, y: 5, z: towerCenterZ + towerRadiusXZ + lowCull + 10 },
    GRAPHICS_PRESETS.medium,
  );
  assert.equal(towerNear.visible, false);
  assert.equal(towerFar.visible, true);

  // Switching to high preset at same position -> near detail
  built.updateLod(
    { x: 200, y: 5, z: towerCenterZ + towerRadiusXZ + lowCull + 10 },
    GRAPHICS_PRESETS.high,
  );
  assert.equal(towerNear.visible, true);
  assert.equal(towerFar.visible, false);

  // Far away (> highCull + 50m) -> both tower and kiosk are culled
  const highCull = GRAPHICS_PRESETS.high.overlayCullDistance;
  built.updateLod(
    { x: 200, y: 5, z: towerCenterZ + towerRadiusXZ + highCull + 50 },
    GRAPHICS_PRESETS.high,
  );
  stats = built.getStats();
  assert.equal(stats.nearChunks, 0);
  assert.equal(stats.farChunks, 0);
  assert.equal(stats.culledChunks, 5);
  assert.equal(stats.drawCalls, 0);

  built.dispose();
  assert.equal(built.getStats().chunks, 0);
});

test('buildExpansionOverlays merges sparse neighboring cells into coarse cells when total chunk count exceeds maxChunks', () => {
  const scene = new THREE.Scene();
  const defs = [];
  for (let gx = 0; gx < 4; gx++) {
    for (let gz = 0; gz < 4; gz++) {
      defs.push({
        id: `sparse-kiosk-${gx}-${gz}`,
        kind: 'plaza-kiosk',
        x: gx * 140 + 20,
        north: gz * 140 + 20,
        floor: 0,
      });
    }
  }

  const uncapped = buildExpansionOverlays(scene, defs, undefined, { maxChunks: 64 });
  // 16 kiosks x (2 near + 1 far) = 48 chunks
  assert.equal(uncapped.getStats().chunks, 48);
  uncapped.dispose();

  const capped = buildExpansionOverlays(scene, defs, undefined, { maxChunks: 10 });
  const cappedStats = capped.getStats();
  assert.ok(
    cappedStats.chunks > 0 && cappedStats.chunks <= 10,
    `expected coarse cell merging to bound chunk count <= 10, got ${cappedStats.chunks}`,
  );
  // 16 kiosks x (6 near + 6 far) = 192 total instances
  assert.equal(cappedStats.totalInstances, 16 * (6 + 6));
  capped.dispose();
});

test('all 7 built-in builders emit simplified farInstances, sparse cells merge, updateLod skips stationary frames, and 84 playable spots activate far+culled LOD on every preset', () => {
  const district = JSON.parse(
    readFileSync(new URL('../shared/district.json', import.meta.url), 'utf8'),
  );
  const registry = createExpansionOverlayRegistry();
  const sampleDefs = {
    'lantern-pavilion': district.overlays.find((o) => o.kind === 'lantern-pavilion'),
    'plaza-kiosk': district.overlays.find((o) => o.kind === 'plaza-kiosk'),
    'station-stair': district.overlays.find((o) => o.kind === 'station-stair'),
    'terrace-bridge': district.overlays.find((o) => o.kind === 'terrace-bridge'),
    'trolley-infill-station': district.overlays.find((o) => o.kind === 'trolley-infill-station'),
    'cafe-terrace': district.overlays.find((o) => o.kind === 'cafe-terrace'),
    'casa-hearth': district.overlays.find((o) => o.kind === 'casa-hearth'),
  };

  const triCount = (instances) => {
    let tris = 0;
    for (const inst of instances) {
      const geo = inst.geometry;
      tris += geo.index ? geo.index.count / 3 : geo.attributes.position.count / 3;
    }
    return tris;
  };

  const poolGeos = {
    map: new Map(),
    get(k, f) {
      if (!this.map.has(k)) this.map.set(k, f());
      return this.map.get(k);
    },
  };
  const poolMats = {
    map: new Map(),
    get(k) {
      if (!this.map.has(k)) this.map.set(k, { key: k });
      return this.map.get(k);
    },
  };
  const terraceBridges = district.overlays.filter((o) => o.kind === 'terrace-bridge');

  for (const [kind, def] of Object.entries(sampleDefs)) {
    assert.ok(def, `expected sample overlay for ${kind}`);
    const res = registry.get(kind)(def, {
      geometries: poolGeos,
      materials: poolMats,
      terraceBridges,
    });
    assert.ok(
      Array.isArray(res.farInstances) && res.farInstances.length > 0,
      `expected non-empty farInstances for ${kind}`,
    );
    const farMaterials = new Set(res.farInstances.map((i) => i.material.key));
    assert.ok(
      farMaterials.size <= 2,
      `expected <= 2 far materials for ${kind}, got ${farMaterials.size}`,
    );
    const nearTris = triCount(res.instances);
    const farTris = triCount(res.farInstances);
    assert.ok(
      farTris > 0 && farTris < nearTris,
      `expected ${kind} far triangles (${farTris}) < near triangles (${nearTris})`,
    );
  }
  for (const g of poolGeos.map.values()) g.dispose();

  const scene = new THREE.Scene();
  const built = buildExpansionOverlays(scene, district.overlays);
  const initStats = built.getStats();
  assert.ok(
    initStats.chunks <= OVERLAY_MAX_CHUNKS,
    `expected total chunks <= ${OVERLAY_MAX_CHUNKS}, got ${initStats.chunks}`,
  );

  // Sparse outlier cells Overlay_0,-3 and Overlay_1,-3 must be merged into adjacent populated cells
  const farMeshesByCell = new Map();
  for (const child of built.group.children) {
    if (!child.isBatchedMesh) continue;
    assert.ok(
      !child.name.startsWith('Overlay_0,-3_') && !child.name.startsWith('Overlay_1,-3_'),
      `expected sparse outlier cell to be merged, found ${child.name}`,
    );
    if (child.name.endsWith('_far')) {
      const cellKey = child.name.slice('Overlay_'.length, -'_far'.length);
      farMeshesByCell.set(cellKey, (farMeshesByCell.get(cellKey) ?? 0) + 1);
    }
  }
  for (const [cellKey, farCount] of farMeshesByCell) {
    assert.ok(
      farCount >= 1 && farCount <= 2,
      `expected 1..2 far material chunks in cell ${cellKey}, got ${farCount}`,
    );
  }

  // Camera-movement (< 2m) and preset dirty check skips redundant per-cell checks
  assert.equal(built.updateLod({ x: 0, y: 2, z: -50 }, 'medium'), true);
  assert.equal(built.updateLod({ x: 0.5, y: 2, z: -50.5 }, 'medium'), false);
  assert.equal(built.updateLod({ x: 0.5, y: 2, z: -50.5 }, 'low'), true);
  assert.equal(built.updateLod({ x: 3.0, y: 2, z: -50.5 }, 'low'), true);

  // Evaluate across all 84 playable spots on low, medium, and high presets
  assert.equal(district.spots.length, 84, 'expected 84 playable spots in shared/district.json');
  const baselines = { low: 35.88, medium: 37.0, high: 37.0 };
  for (const presetName of ['low', 'medium', 'high']) {
    let totalDrawCalls = 0;
    let maxFarChunks = 0;
    let maxCulledChunks = 0;
    for (const spot of district.spots) {
      built.updateLod(
        { x: spot.x, y: spot.floor + 1.64, z: -spot.north },
        GRAPHICS_PRESETS[presetName],
        { force: true },
      );
      const s = built.getStats();
      totalDrawCalls += s.drawCalls;
      if (s.farChunks > maxFarChunks) maxFarChunks = s.farChunks;
      if (s.culledChunks > maxCulledChunks) maxCulledChunks = s.culledChunks;
    }
    const avgDrawCalls = totalDrawCalls / district.spots.length;
    assert.ok(
      maxFarChunks > 0,
      `${presetName}: expected farChunks > 0 across 84 playable spots, got ${maxFarChunks}`,
    );
    assert.ok(
      maxCulledChunks > 0,
      `${presetName}: expected culledChunks > 0 across 84 playable spots, got ${maxCulledChunks}`,
    );
    assert.ok(
      avgDrawCalls < baselines[presetName],
      `${presetName}: expected avg draw calls (${avgDrawCalls.toFixed(2)}) < baseline (${baselines[presetName]})`,
    );
  }

  built.dispose();
});

test('src/world.js invokes expansionOverlays.updateLod in render loop and setGraphicsQuality', () => {
  const worldSource = readFileSync(new URL('../src/world.js', import.meta.url), 'utf8');
  const setQualityMatch = worldSource.match(
    /setGraphicsQuality\([\s\S]*?return \{ \.\.\.graphics \};/,
  );
  assert.ok(setQualityMatch, 'expected setGraphicsQuality in src/world.js');
  assert.ok(
    setQualityMatch[0].includes('expansionOverlays?.updateLod?.(camera.position, graphics)'),
    'expected setGraphicsQuality to immediately call expansionOverlays.updateLod',
  );

  const renderLoopIdx = worldSource.indexOf('renderScene(dt);');
  const updateLodIdx = worldSource.lastIndexOf(
    'expansionOverlays?.updateLod?.(camera.position, graphics);',
  );
  assert.ok(
    renderLoopIdx !== -1 && updateLodIdx !== -1 && updateLodIdx < renderLoopIdx,
    'expected frame loop in src/world.js to call expansionOverlays.updateLod before renderScene(dt)',
  );
});

test('procedural overlay builders avoid coplanar face overlaps on landings, bridges, stairs, and pergola beams', () => {
  const registry = createExpansionOverlayRegistry();
  const makePools = () => {
    const geometries = {
      map: new Map(),
      get(key, factory) {
        if (!this.map.has(key)) this.map.set(key, factory());
        return this.map.get(key);
      },
    };
    const materials = {
      map: new Map(),
      get(key) {
        if (!this.map.has(key)) this.map.set(key, { key });
        return this.map.get(key);
      },
    };
    return { geometries, materials };
  };

  // 1. Trolley infill station landing trim top clears stone landing slab top (ly)
  {
    const pools = makePools();
    const res = registry.get('trolley-infill-station')(
      {
        id: 'test-station',
        deck: { x0: 0, x1: 8, n0: 0, n1: 6 },
        floor: 19.2,
        landings: [[0, 4, 0, 3, 19.2]],
      },
      pools,
    );
    const box = new THREE.Box3();
    const landingTrim = res.instances.find((inst) => {
      if (inst.material.key !== 'trim') return false;
      box.setFromCenterAndSize(new THREE.Vector3(0, 0, 0), new THREE.Vector3(1, 1, 1));
      box.applyMatrix4(inst.matrix);
      return Math.abs(box.max.x - box.min.x - 4.1) < 1e-3;
    });
    assert.ok(landingTrim, 'expected landing trim box');
    box.setFromCenterAndSize(new THREE.Vector3(0, 0, 0), new THREE.Vector3(1, 1, 1));
    box.applyMatrix4(landingTrim.matrix);
    assert.ok(
      box.max.y < 19.2 - 0.01,
      `expected landing trim top (${box.max.y}) below landing slab top (19.2)`,
    );
  }

  // 2. Terrace bridge edge trim clears deck side faces and end faces
  {
    const pools = makePools();
    const res = registry.get('terrace-bridge')(
      { id: 'test-bridge', x0: -61.16, x1: -39.1, n0: 41, n1: 43.1, floor: 7.2 },
      pools,
    );
    const box = new THREE.Box3();
    const edgeTrims = res.instances.filter((inst) => {
      if (inst.material.key !== 'trim') return false;
      box.setFromCenterAndSize(new THREE.Vector3(0, 0, 0), new THREE.Vector3(1, 1, 1));
      box.applyMatrix4(inst.matrix);
      return box.min.y < 7.2;
    });
    assert.equal(edgeTrims.length, 2, 'expected 2 edge trim strips');
    for (const trim of edgeTrims) {
      box.setFromCenterAndSize(new THREE.Vector3(0, 0, 0), new THREE.Vector3(1, 1, 1));
      box.applyMatrix4(trim.matrix);
      assert.ok(box.min.x > -61.16 + 0.005 && box.max.x < -39.1 - 0.005);
      const outerCleared = box.min.z < -43.1 - 0.005 || box.max.z > -41 + 0.005;
      assert.ok(outerCleared, 'expected bridge edge trim outer face to clear deck side face');
    }
  }

  // 3. Station stair treads sit inside stringer outer faces
  {
    const pools = makePools();
    const res = registry.get('station-stair')(
      { id: 'test-stair', x0: 105, x1: 106.8, n0: 101, n1: 109, z0: 2.7, z1: 7.1, axis: 'y' },
      pools,
    );
    const box = new THREE.Box3();
    const treads = res.instances.filter((inst) => {
      if (inst.material.key !== 'iron') return false;
      box.setFromCenterAndSize(new THREE.Vector3(0, 0, 0), new THREE.Vector3(1, 1, 1));
      box.applyMatrix4(inst.matrix);
      return box.max.x - box.min.x > 1.0 && box.max.x - box.min.x < 1.8;
    });
    assert.ok(treads.length >= 4, 'expected inset stair treads');
    for (const tread of treads) {
      box.setFromCenterAndSize(new THREE.Vector3(0, 0, 0), new THREE.Vector3(1, 1, 1));
      box.applyMatrix4(tread.matrix);
      assert.ok(box.min.x > 105 + 0.01 && box.max.x < 106.8 - 0.01);
    }
  }

  // 4. Lantern pavilion and cafe terrace alternating perimeter beams are shortened by 0.18
  for (const [kind, def] of [
    ['lantern-pavilion', { id: 'test-pav', x: 0, north: 0, floor: 0, radius: 4 }],
    ['cafe-terrace', { id: 'test-cafe', x: 0, north: 0, floor: 0, width: 4.8, depth: 3.6 }],
  ]) {
    const pools = makePools();
    const res = registry.get(kind)(def, pools);
    const beamGeo = pools.geometries.map.get('beam');
    const beams = res.instances.filter((inst) => inst.geometry === beamGeo);
    assert.equal(beams.length, 4, `expected 4 perimeter beams for ${kind}`);
    const scale = new THREE.Vector3();
    const lengths = beams.map((b) => {
      scale.setFromMatrixScale(b.matrix);
      return scale.x;
    });
    if (kind === 'lantern-pavilion') {
      const fullSpan = 4 * Math.SQRT2;
      assert.ok(Math.abs(lengths[0] - fullSpan) < 1e-6);
      assert.ok(Math.abs(lengths[1] - (fullSpan - 0.18)) < 1e-6);
      assert.ok(Math.abs(lengths[2] - fullSpan) < 1e-6);
      assert.ok(Math.abs(lengths[3] - (fullSpan - 0.18)) < 1e-6);
    } else {
      assert.ok(Math.abs(lengths[0] - 4.8) < 1e-6);
      assert.ok(Math.abs(lengths[1] - (3.6 - 0.18)) < 1e-6);
      assert.ok(Math.abs(lengths[2] - 4.8) < 1e-6);
      assert.ok(Math.abs(lengths[3] - (3.6 - 0.18)) < 1e-6);
    }
  }
});

test('all seven runtime overlay builders have grounded supports with zero vertical air gaps and preserve the 4-material / 4-draw-call unchunked budget', () => {
  const registry = createExpansionOverlayRegistry();
  const makePools = () => {
    const geometries = {
      map: new Map(),
      keys: new Map(),
      get(key, factory) {
        if (!this.map.has(key)) {
          const geo = factory();
          geo.computeBoundingBox();
          this.map.set(key, geo);
          this.keys.set(geo, key);
        }
        return this.map.get(key);
      },
    };
    const materials = {
      map: new Map(),
      get(key) {
        if (!this.map.has(key)) this.map.set(key, { key });
        return this.map.get(key);
      },
    };
    return { geometries, materials };
  };

  const getWorldBox = (inst) => {
    if (!inst.geometry.boundingBox) inst.geometry.computeBoundingBox();
    return inst.geometry.boundingBox.clone().applyMatrix4(inst.matrix);
  };

  // 0. All 65 district overlays stay within 4 shared materials and OVERLAY_MAX_CHUNKS, and all 7 kinds in one spatial cell use 4 BatchedMesh draw calls
  {
    const scene = new THREE.Scene();
    const built = buildExpansionOverlays(scene, overlays, registry);
    const stats = built.getStats();
    assert.equal(stats.overlays, 65, 'expected all 65 overlays from shared/district.json');
    assert.equal(stats.sharedMaterials, 4, 'expected exactly 4 shared materials');
    assert.ok(
      stats.drawCalls <= OVERLAY_MAX_CHUNKS,
      `expected drawCalls <= ${OVERLAY_MAX_CHUNKS}, got ${stats.drawCalls}`,
    );
    built.dispose();

    const singleCellScene = new THREE.Scene();
    const singleCell = buildExpansionOverlays(
      singleCellScene,
      [
        { id: 'c-pav', kind: 'lantern-pavilion', x: 10, north: 10, floor: 0 },
        { id: 'c-kiosk', kind: 'plaza-kiosk', x: 20, north: 10, floor: 0 },
        { id: 'c-cafe', kind: 'cafe-terrace', x: 30, north: 10, floor: 0 },
        { id: 'c-hearth', kind: 'casa-hearth', x: 40, north: 10, floor: 0 },
        {
          id: 'c-stair',
          kind: 'station-stair',
          x0: 50,
          x1: 52,
          n0: 10,
          n1: 16,
          z0: 0,
          z1: 3,
          axis: 'y',
          landings: [{ x0: 50, x1: 52, n0: 16, n1: 18, floor: 3 }],
        },
        { id: 'c-bridge', kind: 'terrace-bridge', x0: 60, x1: 82, n0: 10, n1: 12.2, floor: 5 },
        {
          id: 'c-infill',
          kind: 'trolley-infill-station',
          deck: { x0: 90, x1: 98, n0: 10, n1: 16 },
          floor: 6,
          groundFloor: 0,
          landings: [[98, 100, 10, 12, 3]],
          flights: [[98, 102, 12, 14, 0, 3, 'x']],
        },
      ],
      registry,
    );
    assert.equal(singleCell.getStats().sharedMaterials, 4);
    assert.equal(singleCell.getStats().drawCalls, 4);
    singleCell.dispose();
  }

  // 1. plaza-kiosk: 4 corner columns bridge kiosk-base top to kiosk-roof bottom with zero air gap
  for (const def of overlays.filter((o) => o.kind === 'plaza-kiosk')) {
    const pools = makePools();
    const res = registry.get('plaza-kiosk')(def, pools);
    const base = res.instances.find((i) => pools.geometries.keys.get(i.geometry) === 'kiosk-base');
    const roof = res.instances.find((i) => pools.geometries.keys.get(i.geometry) === 'kiosk-roof');
    const cols = res.instances.filter((i) => pools.geometries.keys.get(i.geometry) === 'pillar');
    assert.ok(base && roof, `expected base and roof for ${def.id}`);
    assert.equal(cols.length, 4, `expected 4 corner columns for ${def.id}`);
    const baseBox = getWorldBox(base);
    const roofBox = getWorldBox(roof);
    for (const col of cols) {
      const colBox = getWorldBox(col);
      assert.ok(
        colBox.min.y <= baseBox.max.y + 1e-4,
        `${def.id} column bottom (${colBox.min.y}) must contact base top (${baseBox.max.y})`,
      );
      assert.ok(
        colBox.max.y >= roofBox.min.y - 1e-4,
        `${def.id} column top (${colBox.max.y}) must contact roof bottom (${roofBox.min.y})`,
      );
    }
  }

  // 2. lantern-pavilion: every lantern lies on a perimeter beam and has a hanging rod closing the vertical gap
  for (const def of overlays.filter((o) => o.kind === 'lantern-pavilion')) {
    const pools = makePools();
    const res = registry.get('lantern-pavilion')(def, pools);
    const beams = res.instances.filter((i) => pools.geometries.keys.get(i.geometry) === 'beam');
    const lanterns = res.instances.filter(
      (i) => pools.geometries.keys.get(i.geometry) === 'lantern',
    );
    const rods = res.instances.filter(
      (i) => pools.geometries.keys.get(i.geometry) === 'post-prism',
    );
    assert.equal(beams.length, 4, `expected 4 perimeter beams for ${def.id}`);
    assert.equal(rods.length, lanterns.length, `expected 1 hanging rod per lantern for ${def.id}`);
    const beamBottom = Math.min(...beams.map((b) => getWorldBox(b).min.y));
    const beamBoxes = beams.map((b) => getWorldBox(b));
    for (let i = 0; i < lanterns.length; i++) {
      const lBox = getWorldBox(lanterns[i]);
      const rBox = getWorldBox(rods[i]);
      const lCenter = lBox.getCenter(new THREE.Vector3());
      const underBeam = beamBoxes.some(
        (bb) =>
          lCenter.x >= bb.min.x - 0.12 &&
          lCenter.x <= bb.max.x + 0.12 &&
          lCenter.z >= bb.min.z - 0.12 &&
          lCenter.z <= bb.max.z + 0.12,
      );
      assert.ok(underBeam, `${def.id} lantern[${i}] must sit directly beneath a perimeter beam`);
      assert.ok(
        rBox.min.y <= lBox.max.y + 1e-4 && rBox.max.y >= beamBottom - 1e-4,
        `${def.id} hanging rod[${i}] must bridge lantern top (${lBox.max.y}) to beam bottom (${beamBottom})`,
      );
    }
  }

  // 3. casa-hearth: chimney piers bridge mantel to crown beam and grate seats brazier onto plinth
  for (const def of overlays.filter((o) => o.kind === 'casa-hearth')) {
    const pools = makePools();
    const res = registry.get('casa-hearth')(def, pools);
    const plinth = res.instances.find((i) => pools.geometries.keys.get(i.geometry) === 'plinth');
    const beams = res.instances
      .filter((i) => pools.geometries.keys.get(i.geometry) === 'beam')
      .map(getWorldBox)
      .sort((a, b) => a.min.y - b.min.y);
    const boxes = res.instances
      .filter((i) => {
        const key = pools.geometries.keys.get(i.geometry);
        return key === 'unit-box' || key === 'post-prism';
      })
      .map(getWorldBox);
    const lanterns = res.instances
      .filter((i) => pools.geometries.keys.get(i.geometry) === 'lantern')
      .map(getWorldBox)
      .sort((a, b) => a.min.y - b.min.y);
    assert.equal(beams.length, 2, `expected mantel + crown beam for ${def.id}`);
    const [mantelBox, crownBox] = beams;
    const plinthBox = getWorldBox(plinth);
    const brazierBox = lanterns[0];

    const chimneyPiers = boxes.filter(
      (b) => b.min.y <= mantelBox.max.y + 1e-4 && b.max.y >= crownBox.min.y - 1e-4,
    );
    assert.equal(
      chimneyPiers.length,
      2,
      `${def.id} must have 2 chimney piers bridging mantel (${mantelBox.max.y}) to crown (${crownBox.min.y})`,
    );

    const grates = boxes.filter(
      (b) => b.min.y <= plinthBox.max.y + 1e-4 && b.max.y >= brazierBox.min.y - 1e-4,
    );
    assert.equal(
      grates.length,
      1,
      `${def.id} must have a grounded grate bridging plinth (${plinthBox.max.y}) to brazier (${brazierBox.min.y})`,
    );
  }

  // 4. cafe-terrace: all bistro tabletops rest flush on their pedestals with zero air gap
  for (const def of overlays.filter((o) => o.kind === 'cafe-terrace')) {
    const pools = makePools();
    const res = registry.get('cafe-terrace')(def, pools);
    const tables = res.instances
      .filter((i) => pools.geometries.keys.get(i.geometry) === 'cafe-table')
      .map(getWorldBox);
    const plinths = res.instances
      .filter((i) => pools.geometries.keys.get(i.geometry) === 'plinth')
      .map(getWorldBox);
    assert.equal(tables.length, 2, `expected 2 bistro tables for ${def.id}`);
    for (const tBox of tables) {
      const tc = tBox.getCenter(new THREE.Vector3());
      const pedestal = plinths.find((p) => {
        const pc = p.getCenter(new THREE.Vector3());
        return Math.hypot(pc.x - tc.x, pc.z - tc.z) < 0.05;
      });
      assert.ok(pedestal, `expected pedestal under table in ${def.id}`);
      assert.ok(
        tBox.min.y <= pedestal.max.y + 1e-4,
        `${def.id} tabletop bottom (${tBox.min.y}) must rest flush on pedestal top (${pedestal.max.y})`,
      );
    }
  }

  // 5. station-stair: all 6 landings have 4 vertical piers contacting underside + open-edge guardrails
  let checkedStairLandings = 0;
  let checkedUpperStairPiers = 0;
  for (const def of overlays.filter((o) => o.kind === 'station-stair' && o.landings?.length)) {
    if (def.id === 'station-stair-west-upper' || def.id === 'station-stair-east-upper') {
      assert.equal(
        def.groundFloor,
        2.7,
        `${def.id} must specify groundFloor = 2.7 so landing piers descend to the concourse floor`,
      );
    }
    const pools = makePools();
    const res = registry.get('station-stair')(def, pools);
    const ironBoxes = res.instances.filter((i) => i.material.key === 'iron').map(getWorldBox);
    const trimBoxes = res.instances.filter((i) => i.material.key === 'trim').map(getWorldBox);
    for (const land of def.landings) {
      checkedStairLandings += 1;
      const minLx = Math.min(land.x0, land.x1);
      const maxLx = Math.max(land.x0, land.x1);
      const minLn = Math.min(land.n0, land.n1);
      const maxLn = Math.max(land.n0, land.n1);
      const lz = land.floor;
      const piers = ironBoxes.filter((b) => {
        const c = b.getCenter(new THREE.Vector3());
        const size = b.getSize(new THREE.Vector3());
        return (
          size.x < 0.25 &&
          size.z < 0.25 &&
          size.y >= 0.39 &&
          c.x >= minLx &&
          c.x <= maxLx &&
          -c.z >= minLn &&
          -c.z <= maxLn &&
          b.max.y >= lz - 0.24 - 1e-3 &&
          b.min.y < lz - 0.24
        );
      });
      assert.equal(
        piers.length,
        4,
        `${def.id} landing at floor ${lz} must have 4 supporting vertical piers`,
      );
      const expectedPierBottom = Number.isFinite(land.groundFloor)
        ? land.groundFloor
        : Number.isFinite(def.groundFloor)
          ? def.groundFloor
          : lz > def.z0 + 0.3
            ? def.z0
            : null;
      if (expectedPierBottom !== null) {
        for (const p of piers) {
          assert.ok(
            Math.abs(p.min.y - expectedPierBottom) <= 1e-3,
            `${def.id} pier bottom (${p.min.y}) must descend flush to ${expectedPierBottom}`,
          );
          if (def.id === 'station-stair-west-upper' || def.id === 'station-stair-east-upper') {
            checkedUpperStairPiers += 1;
          }
        }
      }
      const guardRails = trimBoxes.filter((b) => {
        const c = b.getCenter(new THREE.Vector3());
        return (
          Math.abs(c.y - (lz + 0.94)) < 0.05 &&
          c.x >= minLx - 0.05 &&
          c.x <= maxLx + 0.05 &&
          -c.z >= minLn - 0.05 &&
          -c.z <= maxLn + 0.05
        );
      });
      assert.ok(
        guardRails.length >= 2,
        `${def.id} landing at floor ${lz} must have perimeter guardrails on open edges, got ${guardRails.length}`,
      );
    }
  }
  assert.equal(checkedStairLandings, 6, 'expected all 6 station-stair landings verified');
  assert.equal(checkedUpperStairPiers, 16, 'expected all 16 upper station-stair piers grounded');

  // 6. terrace-bridge: all 33 bridges have underside girders, cross-bracing, end abutments, and intermediate piers
  const bridgeDefs = overlays.filter((o) => o.kind === 'terrace-bridge');
  assert.equal(bridgeDefs.length, 33);
  for (const def of bridgeDefs) {
    const pools = makePools();
    const res = registry.get('terrace-bridge')(def, pools);
    const ironInstances = res.instances
      .filter((i) => i.material.key === 'iron')
      .map((inst) => ({ inst, box: getWorldBox(inst) }));
    const ironBoxes = ironInstances.map((entry) => entry.box);
    const deckUnderside = def.floor - 0.28;
    const span = Math.max(Math.abs(def.x1 - def.x0), Math.abs(def.n1 - def.n0));

    const girders = ironBoxes.filter((b) => {
      const size = b.getSize(new THREE.Vector3());
      const longDim = Math.max(size.x, size.z);
      return (
        Math.abs(longDim - (span - 0.04)) < 0.1 &&
        b.max.y >= deckUnderside - 1e-3 &&
        b.min.y < deckUnderside - 0.2
      );
    });
    assert.equal(girders.length, 2, `${def.id} must have 2 underside longitudinal girders`);

    const subDeckSupports = ironInstances.filter(({ box }) => box.min.y < def.floor - 1.2);
    assert.ok(
      subDeckSupports.length >= 3,
      `${def.id} (span ${span.toFixed(1)}m) must have end abutment corbels and intermediate piers`,
    );
    for (const { inst } of subDeckSupports) {
      assert.equal(
        pools.geometries.keys.get(inst.geometry),
        'unit-box',
        `${def.id} exposed underside corbels and intermediate bents must use closed unit-box geometry`,
      );
    }
  }
  // Explicit groundFloor extends bridge piers all the way to groundFloor
  {
    const pools = makePools();
    const res = registry.get('terrace-bridge')(
      { id: 'grounded-bridge', x0: 0, x1: 24, n0: 0, n1: 2.2, floor: 10, groundFloor: 0 },
      pools,
    );
    const minY = Math.min(...res.instances.map((i) => getWorldBox(i).min.y));
    assert.ok(minY <= 0.05, `expected explicit groundFloor bridge piers to reach 0, got ${minY}`);
  }

  // 7. trolley-infill-station: stepped treads, stanchioned handrails, and deck/landing guardrails across all 6 stations
  let totalCheckedFlights = 0;
  let totalCheckedLandings = 0;
  for (const def of overlays.filter((o) => o.kind === 'trolley-infill-station')) {
    const pools = makePools();
    const res = registry.get('trolley-infill-station')(def, pools);
    const stoneBoxes = res.instances.filter((i) => i.material.key === 'stone').map(getWorldBox);
    const trimBoxes = res.instances.filter((i) => i.material.key === 'trim').map(getWorldBox);

    // Deck perimeter guardrails
    const deckRails = trimBoxes.filter((b) => {
      const c = b.getCenter(new THREE.Vector3());
      return (
        Math.abs(c.y - (def.floor + 0.94)) < 0.05 &&
        c.x >= Math.min(def.deck.x0, def.deck.x1) - 0.05 &&
        c.x <= Math.max(def.deck.x0, def.deck.x1) + 0.05 &&
        -c.z >= Math.min(def.deck.n0, def.deck.n1) - 0.05 &&
        -c.z <= Math.max(def.deck.n0, def.deck.n1) + 0.05
      );
    });
    assert.ok(deckRails.length >= 2, `${def.id} platform deck must have perimeter guardrails`);

    // Landing perimeter guardrails
    for (const l of def.landings ?? []) {
      totalCheckedLandings += 1;
      const lMinX = Math.min(l[0], l[1]);
      const lMaxX = Math.max(l[0], l[1]);
      const lMinN = Math.min(l[2], l[3]);
      const lMaxN = Math.max(l[2], l[3]);
      const ly = l[4];
      const landRails = trimBoxes.filter((b) => {
        const c = b.getCenter(new THREE.Vector3());
        return (
          Math.abs(c.y - (ly + 0.94)) < 0.05 &&
          c.x >= lMinX - 0.05 &&
          c.x <= lMaxX + 0.05 &&
          -c.z >= lMinN - 0.05 &&
          -c.z <= lMaxN + 0.05
        );
      });
      assert.ok(
        landRails.length >= 1,
        `${def.id} landing at floor ${ly} must have perimeter guardrails on closed edges`,
      );
    }

    // Stepped treads and handrail stanchions on every flight
    for (const f of def.flights ?? []) {
      totalCheckedFlights += 1;
      const fMinX = Math.min(f[0], f[1]);
      const fMaxX = Math.max(f[0], f[1]);
      const fMinN = Math.min(f[2], f[3]);
      const fMaxN = Math.max(f[2], f[3]);
      const loY = Math.min(f[4], f[5]);
      const hiY = Math.max(f[4], f[5]);

      const stanchions = stoneBoxes.filter((b) => {
        const c = b.getCenter(new THREE.Vector3());
        const size = b.getSize(new THREE.Vector3());
        return (
          Math.abs(size.x - 0.08) < 1e-3 &&
          Math.abs(size.z - 0.08) < 1e-3 &&
          Math.abs(size.y - 0.94) < 1e-3 &&
          c.x >= fMinX - 0.05 &&
          c.x <= fMaxX + 0.05 &&
          -c.z >= fMinN - 0.05 &&
          -c.z <= fMaxN + 0.05 &&
          c.y >= loY - 0.5 &&
          c.y <= hiY + 1.0
        );
      });
      assert.ok(
        stanchions.length >= 4,
        `${def.id} flight must have >= 4 vertical handrail stanchions (2 per side), got ${stanchions.length}`,
      );

      const fAxis = f[6] === 'x' ? 'x' : 'y';
      const fWidth = fAxis === 'x' ? fMaxN - fMinN : fMaxX - fMinX;
      const treads = stoneBoxes.filter((b) => {
        const c = b.getCenter(new THREE.Vector3());
        const size = b.getSize(new THREE.Vector3());
        const widthDim = fAxis === 'x' ? size.z : size.x;
        const runDim = fAxis === 'x' ? size.x : size.z;
        return (
          Math.abs(widthDim - (fWidth - 0.06)) < 0.05 &&
          runDim >= 0.1 &&
          runDim < (fAxis === 'x' ? fMaxX - fMinX : fMaxN - fMinN) * 0.5 &&
          c.x >= fMinX - 0.05 &&
          c.x <= fMaxX + 0.05 &&
          -c.z >= fMinN - 0.05 &&
          -c.z <= fMaxN + 0.05 &&
          c.y >= loY - 1.2 &&
          c.y <= hiY + 0.1
        );
      });
      assert.ok(
        treads.length >= 4,
        `${def.id} flight must have >= 4 stepped treads, got ${treads.length}`,
      );
    }
  }
  assert.equal(totalCheckedFlights, 27, 'expected all 27 trolley infill flights verified');
  assert.equal(totalCheckedLandings, 33, 'expected all 33 trolley infill landings verified');
});

test('all 65 overlays and 38 runtime benches satisfy anchor clearance, flushness, overhang, and finite matrix invariants', async () => {
  const { createRuntimeBenches } = await import('../src/expansion-overlays.js');
  const { benches } = await import('../shared/navigation.js');
  const registry = createExpansionOverlayRegistry();
  const makePools = () => {
    const geometries = {
      map: new Map(),
      get(key, factory) {
        if (!this.map.has(key)) this.map.set(key, factory());
        return this.map.get(key);
      },
    };
    const materials = {
      map: new Map(),
      get(key) {
        if (!this.map.has(key)) this.map.set(key, { key });
        return this.map.get(key);
      },
    };
    return { geometries, materials };
  };

  const pos = new THREE.Vector3();
  const quat = new THREE.Quaternion();
  const scale = new THREE.Vector3();
  const box = new THREE.Box3();
  const unitMin = new THREE.Vector3(-0.5, -0.5, -0.5);
  const unitMax = new THREE.Vector3(0.5, 0.5, 0.5);

  const checkFinitePositiveMatrix = (matrix, label) => {
    for (let i = 0; i < 16; i++) {
      assert.ok(Number.isFinite(matrix.elements[i]), `${label} matrix[${i}] must be finite`);
    }
    assert.ok(matrix.determinant() > 0, `${label} matrix determinant must be positive`);
  };

  // 1. Validate every matrix across all 65 overlays
  const fullScene = new THREE.Scene();
  const allBuilt = buildExpansionOverlays(fullScene, overlays);
  const mat = new THREE.Matrix4();
  allBuilt.group.traverse((obj) => {
    if (!obj.isBatchedMesh) return;
    for (let i = 0; i < obj.instanceCount; i++) {
      obj.getMatrixAt(i, mat);
      checkFinitePositiveMatrix(mat, `${obj.name}[${i}]`);
    }
  });
  allBuilt.dispose();

  // 2. cafe-terrace: corner pillars sit flush on floor
  for (const cafe of overlays.filter((o) => o.kind === 'cafe-terrace')) {
    const pools = makePools();
    const res = registry.get('cafe-terrace')(cafe, pools);
    const pillarGeo = pools.geometries.map.get('pillar');
    const pillars = res.instances.filter((inst) => inst.geometry === pillarGeo);
    assert.equal(pillars.length, 4, `${cafe.id} expected 4 corner pillars`);
    for (const p of pillars) {
      p.matrix.decompose(pos, quat, scale);
      const bottomY = pos.y - scale.y * 1.8;
      assert.ok(
        Math.abs(bottomY - cafe.floor) < 1e-4,
        `${cafe.id} pillar base (${bottomY.toFixed(4)}) must be flush with floor (${cafe.floor})`,
      );
    }
  }

  // 3. trolley-infill-station: deck trim recessed >= 0.02m, corner lanterns clear columns and contact fascia underside
  for (const st of overlays.filter((o) => o.kind === 'trolley-infill-station')) {
    const pools = makePools();
    const res = registry.get('trolley-infill-station')(st, pools);
    const lanternGeo = pools.geometries.map.get('lantern');
    const pillarGeo = pools.geometries.map.get('pillar');
    const trimBoxes = res.instances.filter((inst) => inst.material.key === 'trim');

    box.set(unitMin, unitMax).applyMatrix4(trimBoxes[0].matrix);
    assert.ok(
      box.max.y <= st.floor - 0.02 + 1e-5,
      `${st.id} deck trim top (${box.max.y.toFixed(4)}) must be recessed >= 0.02m below floor (${st.floor})`,
    );

    const canopyPillars = res.instances
      .filter((inst) => inst.geometry === pillarGeo)
      .map((inst) => {
        inst.matrix.decompose(pos, quat, scale);
        return { x: pos.x, y: pos.y, z: pos.z, bottom: pos.y - scale.y * 1.8 };
      })
      .filter((p) => p.bottom >= st.floor - 0.05);
    const lanterns = res.instances.filter((inst) => inst.geometry === lanternGeo);
    assert.equal(lanterns.length, 6, `${st.id} expected 6 canopy lanterns`);
    const fasciaBottom = st.floor + 3.6 - 0.08;
    for (let i = 0; i < lanterns.length; i++) {
      lanterns[i].matrix.decompose(pos, quat, scale);
      const lanternTop = pos.y + 0.24 * scale.y;
      assert.ok(
        lanternTop >= fasciaBottom - 1e-4,
        `${st.id} lantern[${i}] top (${lanternTop.toFixed(3)}) floats below canopy fascia (${fasciaBottom.toFixed(3)})`,
      );
      for (const col of canopyPillars) {
        const dist = Math.hypot(pos.x - col.x, pos.z - col.z);
        assert.ok(
          dist > 0.18 + 0.24 + 0.02,
          `${st.id} lantern[${i}] overlaps canopy column (dist=${dist.toFixed(3)}m)`,
        );
      }
    }
  }

  // 4. terrace-bridge: edge trim >= 0.02m outward, end posts inset 0.05m onto deck (zero overhang)
  const terraceBridges = overlays.filter((o) => o.kind === 'terrace-bridge');
  for (const br of terraceBridges) {
    const pools = makePools();
    const res = registry.get('terrace-bridge')(br, { ...pools, terraceBridges });
    const minX = Math.min(br.x0, br.x1);
    const maxX = Math.max(br.x0, br.x1);
    const minN = Math.min(br.n0, br.n1);
    const maxN = Math.max(br.n0, br.n1);
    const alongX = maxX - minX >= maxN - minN;

    const edgeTrims = res.instances.filter((inst) => {
      if (inst.material.key !== 'trim') return false;
      box.set(unitMin, unitMax).applyMatrix4(inst.matrix);
      return box.min.y < br.floor;
    });
    for (const trim of edgeTrims) {
      box.set(unitMin, unitMax).applyMatrix4(trim.matrix);
      const outwardClear = alongX
        ? box.min.z <= -maxN - 0.02 + 1e-5 || box.max.z >= -minN + 0.02 - 1e-5
        : box.min.x <= minX - 0.02 + 1e-5 || box.max.x >= maxX + 0.02 - 1e-5;
      assert.ok(outwardClear, `${br.id} edge trim must offset >= 0.02m outward from deck side`);
    }

    const posts = res.instances.filter((inst) => {
      if (inst.material.key !== 'iron') return false;
      inst.matrix.decompose(pos, quat, scale);
      return Math.abs(scale.y - 1.04) < 1e-4;
    });
    for (const post of posts) {
      box.set(unitMin, unitMax).applyMatrix4(post.matrix);
      if (alongX) {
        assert.ok(
          box.min.x >= minX - 1e-5 && box.max.x <= maxX + 1e-5,
          `${br.id} railing post overhangs X deck bounds [${minX}, ${maxX}]`,
        );
      } else {
        assert.ok(
          box.min.z >= -maxN - 1e-5 && box.max.z <= -minN + 1e-5,
          `${br.id} railing post overhangs Z deck bounds [${-maxN}, ${-minN}]`,
        );
      }
    }
  }

  // 5. RUNTIME_BENCH_PARTS: 1 InstancedMesh draw call, 17 parts, and finite positive-determinant matrices
  const benchScene = new THREE.Scene();
  const benchHandle = createRuntimeBenches(benchScene, benches);
  assert.ok(benchHandle);
  assert.equal(benchScene.children.length, 1);
  assert.equal(
    benchHandle.mesh.geometry.attributes.position.count,
    17 * 24,
    'expected 17 boxes (including 2 front armrest support posts) in runtime bench geometry',
  );
  for (let i = 0; i < benchHandle.count; i++) {
    benchHandle.mesh.getMatrixAt(i, mat);
    checkFinitePositiveMatrix(mat, `runtime-bench[${i}]`);
  }
  benchHandle.dispose();
});

const ALIGNMENT_TOLERANCE_M = 0.05;

function sampleBatchedMeshWorldBoxes(group, { includeFar = false } = {}) {
  const instanceMatrix = new THREE.Matrix4();
  const vertex = new THREE.Vector3();
  const boxes = [];

  for (const mesh of group.children) {
    if (!mesh.isBatchedMesh) continue;
    if (!includeFar && mesh.name.endsWith('_far')) continue;
    const posAttr = mesh.geometry?.attributes?.position;
    if (!posAttr) continue;
    const matHex = mesh.material.color.getHex();
    const isLantern = mesh.material.emissiveIntensity === 1.4;
    const isTrim = !isLantern && mesh.material.emissive.getHex() === 0x3a2040;
    const bucket = isLantern ? 'lantern' : isTrim ? 'trim' : matHex === 0x3b2854 ? 'stone' : 'iron';

    // Cache local-space bounding box per geometryId inside this BatchedMesh
    const localBoxByGeomId = new Map();
    const getLocalBox = (geomId) => {
      const cached = localBoxByGeomId.get(geomId);
      if (cached) return cached;
      const range = mesh.getGeometryRangeAt(geomId);
      const localBox = new THREE.Box3();
      const start = range.vertexStart;
      const end = start + range.vertexCount;
      for (let v = start; v < end; v++) {
        vertex.fromBufferAttribute(posAttr, v);
        localBox.expandByPoint(vertex);
      }
      localBoxByGeomId.set(geomId, localBox);
      return localBox;
    };

    for (let i = 0; i < mesh.instanceCount; i++) {
      const geomId = mesh.getGeometryIdAt(i);
      const localBox = getLocalBox(geomId);
      mesh.getMatrixAt(i, instanceMatrix);
      const worldBox = localBox.clone().applyMatrix4(instanceMatrix);
      const center = new THREE.Vector3();
      const size = new THREE.Vector3();
      worldBox.getCenter(center);
      worldBox.getSize(size);
      boxes.push({
        bucket,
        box: worldBox,
        center,
        size,
        matrix: instanceMatrix.clone(),
      });
    }
  }
  return boxes;
}

function mergeAxisIntervals(intervals, eps = 1e-3) {
  if (intervals.length <= 1) return intervals.map(([a, b]) => [a, b]);
  const sorted = intervals
    .map(([a, b]) => [Math.min(a, b), Math.max(a, b)])
    .sort((a, b) => a[0] - b[0]);
  const merged = [sorted[0].slice()];
  for (let i = 1; i < sorted.length; i++) {
    const prev = merged[merged.length - 1];
    const curr = sorted[i];
    if (curr[0] <= prev[1] + eps) {
      if (curr[1] > prev[1]) prev[1] = curr[1];
    } else {
      merged.push(curr.slice());
    }
  }
  return merged;
}

function subtractAxisIntervals(start, end, openings) {
  if (openings.length === 0) return [[start, end]];
  const merged = mergeAxisIntervals(openings, 1e-4);
  const segments = [];
  let cursor = start;
  for (const [o0, o1] of merged) {
    const c0 = Math.max(start, o0);
    const c1 = Math.min(end, o1);
    if (c1 <= c0) continue;
    if (c0 - cursor > 0.05) segments.push([cursor, c0]);
    cursor = Math.max(cursor, c1);
  }
  if (end - cursor > 0.05) segments.push([cursor, end]);
  return segments;
}

test('all production overlays ground every pillar, plinth, pier, and deck within 0.05 m of shared/district.json floorAt', () => {
  // First verify the combined production build produces non-empty world-space BatchedMesh bounds.
  const fullScene = new THREE.Scene();
  const fullBuilt = buildExpansionOverlays(fullScene, overlays);
  const allBoxes = sampleBatchedMeshWorldBoxes(fullBuilt.group, { includeFar: true });
  assert.equal(
    allBoxes.length,
    fullBuilt.getStats().totalInstances,
    'every production BatchedMesh instance must have a finite world-space bounding box',
  );
  fullBuilt.dispose();

  const checkedKinds = new Set();

  for (const def of overlays) {
    checkedKinds.add(def.kind);
    const scene = new THREE.Scene();
    const built = buildExpansionOverlays(scene, [def]);
    const items = sampleBatchedMeshWorldBoxes(built.group);
    built.dispose();

    assert.ok(items.length > 0, `overlay ${def.id} (${def.kind}) produced zero BatchedMesh boxes`);

    if (def.kind === 'lantern-pavilion') {
      const supportFloor = floorAt(def.x, def.north, def.floor);
      assert.ok(
        supportFloor !== undefined,
        `${def.id}: missing supporting floorAt at (${def.x}, ${def.north}, ${def.floor})`,
      );
      assert.ok(
        Math.abs(def.floor - supportFloor) <= ALIGNMENT_TOLERANCE_M,
        `${def.id}: authored floor ${def.floor} deviates from floorAt ${supportFloor}`,
      );

      // Upper corner pillars & plinths rest flush on supporting floor (def.floor).
      const groundedStone = items.filter(
        (it) => it.bucket === 'stone' && it.box.min.y >= def.floor - 0.1 && it.size.y >= 0.35,
      );
      assert.equal(
        groundedStone.length,
        8,
        `${def.id}: expected 4 corner pillars + 4 plinths on deck floor`,
      );
      for (const part of groundedStone) {
        const cornerFloor = floorAt(part.center.x, -part.center.z, def.floor) ?? supportFloor;
        assert.ok(
          Math.abs(part.box.min.y - cornerFloor) <= ALIGNMENT_TOLERANCE_M,
          `${def.id}: pillar/plinth base y=${part.box.min.y.toFixed(3)} exceeds 0.05 m tolerance from floorAt=${cornerFloor.toFixed(3)}`,
        );
      }

      // If pavilion overhangs lower ground (pierFloor < floor), verify under-piers descend from deck to pierFloor.
      if (Number.isFinite(def.pierFloor) && def.pierFloor < def.floor) {
        const underPiers = items.filter(
          (it) => it.bucket === 'stone' && it.box.min.y < def.floor - 0.5,
        );
        assert.equal(underPiers.length, 4, `${def.id}: expected 4 under-deck piers`);
        for (const pier of underPiers) {
          assert.ok(
            Math.abs(pier.box.min.y - def.pierFloor) <= ALIGNMENT_TOLERANCE_M,
            `${def.id}: under-pier base ${pier.box.min.y.toFixed(3)} must reach pierFloor ${def.pierFloor}`,
          );
          assert.ok(
            Math.abs(pier.box.max.y - supportFloor) <= ALIGNMENT_TOLERANCE_M,
            `${def.id}: under-pier top ${pier.box.max.y.toFixed(3)} must contact deck floor ${supportFloor}`,
          );
        }
      }
    } else if (def.kind === 'cafe-terrace') {
      // 4 corner pillars, 4 corner plinths, and 2 table pedestals must rest on floorAt within 0.05 m.
      const stoneBases = items.filter((it) => it.bucket === 'stone');
      assert.equal(
        stoneBases.length,
        10,
        `${def.id}: expected 4 pillars + 4 plinths + 2 table pedestals`,
      );
      for (const part of stoneBases) {
        const supportFloor = floorAt(part.center.x, -part.center.z, def.floor);
        assert.ok(
          supportFloor !== undefined,
          `${def.id}: missing floorAt under stone support at (${part.center.x.toFixed(2)}, ${(-part.center.z).toFixed(2)})`,
        );
        assert.ok(
          Math.abs(part.box.min.y - supportFloor) <= ALIGNMENT_TOLERANCE_M,
          `${def.id}: stone base y=${part.box.min.y.toFixed(3)} deviates from floorAt=${supportFloor.toFixed(3)}`,
        );
      }
    } else if (def.kind === 'plaza-kiosk') {
      const supportFloor = floorAt(def.x, def.north, def.floor);
      assert.ok(
        supportFloor !== undefined,
        `${def.id}: missing floorAt at (${def.x}, ${def.north})`,
      );
      const stoneParts = items.filter((it) => it.bucket === 'stone');
      const counterBase = stoneParts.find((it) => it.size.x >= 2.0);
      assert.ok(counterBase, `${def.id}: expected kiosk counter base`);
      assert.ok(
        Math.abs(counterBase.box.min.y - supportFloor) <= ALIGNMENT_TOLERANCE_M,
        `${def.id}: counter base y=${counterBase.box.min.y.toFixed(3)} deviates from floorAt=${supportFloor.toFixed(3)}`,
      );
      const cornerCols = stoneParts.filter((it) => it !== counterBase);
      assert.equal(cornerCols.length, 4, `${def.id}: expected 4 corner columns on counter`);
      for (const col of cornerCols) {
        assert.ok(
          Math.abs(col.box.min.y - (counterBase.box.max.y - 0.05)) <= ALIGNMENT_TOLERANCE_M,
          `${def.id}: corner column base y=${col.box.min.y.toFixed(3)} must seat on counter top ${counterBase.box.max.y.toFixed(3)}`,
        );
      }
    } else if (def.kind === 'casa-hearth') {
      const supportFloor = floorAt(def.x, def.north, def.floor);
      assert.ok(
        supportFloor !== undefined,
        `${def.id}: missing floorAt at (${def.x}, ${def.north})`,
      );
      const stoneParts = items.filter((it) => it.bucket === 'stone');
      assert.equal(
        stoneParts.length,
        6,
        `${def.id}: expected plinth + 2 jambs + 2 chimney flue piers + ember grate`,
      );
      const baseY = (part) => part.box.min.y;
      const floorGrounded = [];
      const elevated = [];
      for (const part of stoneParts) {
        const localFloor = floorAt(part.center.x, -part.center.z, def.floor) ?? supportFloor;
        if (baseY(part) - localFloor <= ALIGNMENT_TOLERANCE_M) {
          floorGrounded.push(part);
          assert.ok(
            Math.abs(baseY(part) - localFloor) <= ALIGNMENT_TOLERANCE_M,
            `${def.id}: hearth stone base y=${baseY(part).toFixed(3)} deviates from floorAt=${localFloor.toFixed(3)}`,
          );
        } else {
          elevated.push(part);
        }
      }
      assert.equal(
        floorGrounded.length,
        3,
        `${def.id}: expected 3 floor-grounded stone pieces (plinth + 2 jambs)`,
      );
      assert.equal(elevated.length, 3, `${def.id}: expected 2 flue piers + ember grate`);
      const emberGrate = elevated.filter((part) => part.size.y <= 0.1);
      assert.equal(emberGrate.length, 1, `${def.id}: expected 1 ember grate`);
      const plinth = floorGrounded.find(
        (part) =>
          part.box.min.x <= emberGrate[0].center.x &&
          part.box.max.x >= emberGrate[0].center.x &&
          part.box.min.z <= emberGrate[0].center.z &&
          part.box.max.z >= emberGrate[0].center.z,
      );
      assert.ok(plinth, `${def.id}: expected an ember grate footprint over the plinth`);
      const plinthTop = plinth.box.max.y;
      assert.ok(
        emberGrate[0].box.min.y <= plinthTop + ALIGNMENT_TOLERANCE_M &&
          emberGrate[0].box.max.y >= plinthTop - ALIGNMENT_TOLERANCE_M,
        `${def.id}: ember grate y=[${emberGrate[0].box.min.y.toFixed(3)}, ${emberGrate[0].box.max.y.toFixed(3)}] must seat on plinth top ${plinthTop.toFixed(3)}`,
      );
      const trimParts = items.filter((it) => it.bucket === 'trim');
      const fluePiers = elevated.filter((part) => part.size.y > 0.1);
      assert.equal(fluePiers.length, 2, `${def.id}: expected 2 chimney flue piers`);
      for (const pier of fluePiers) {
        const onMantel = trimParts.some(
          (trim) => Math.abs(trim.box.max.y - pier.box.min.y) <= ALIGNMENT_TOLERANCE_M,
        );
        const intoCrown = trimParts.some(
          (trim) => Math.abs(trim.box.min.y - pier.box.max.y) <= ALIGNMENT_TOLERANCE_M,
        );
        assert.ok(
          onMantel,
          `${def.id}: flue pier base y=${pier.box.min.y.toFixed(3)} must seat on the mantel`,
        );
        assert.ok(
          intoCrown,
          `${def.id}: flue pier top y=${pier.box.max.y.toFixed(3)} must meet the crown beam`,
        );
      }
    } else if (def.kind === 'trolley-infill-station') {
      const deckCx = (def.deck.x0 + def.deck.x1) * 0.5;
      const deckCn = (def.deck.n0 + def.deck.n1) * 0.5;
      const upperFloor = floorAt(deckCx, deckCn, def.floor);
      assert.ok(upperFloor !== undefined, `${def.id}: missing floorAt on upper station deck`);

      // Upper deck slab top must match upperFloor within 0.05 m.
      const deckSlab = items.find(
        (it) =>
          it.bucket === 'stone' &&
          Math.abs(it.center.x - deckCx) < 0.1 &&
          Math.abs(-it.center.z - deckCn) < 0.1 &&
          Math.abs(it.box.max.y - def.floor) < 0.1,
      );
      assert.ok(deckSlab, `${def.id}: missing platform deck slab`);
      assert.ok(
        Math.abs(deckSlab.box.max.y - upperFloor) <= ALIGNMENT_TOLERANCE_M,
        `${def.id}: deck top ${deckSlab.box.max.y.toFixed(3)} deviates from floorAt ${upperFloor.toFixed(3)}`,
      );

      // Canopy pillars rest flush on the upper deck surface.
      const canopyPillars = items.filter(
        (it) =>
          it.bucket === 'stone' &&
          Math.abs(it.box.min.y - def.floor) <= 0.1 &&
          it.size.y >= 3.0 &&
          it.size.x < 1.0,
      );
      assert.equal(canopyPillars.length, 4, `${def.id}: expected 4 canopy pillars on upper deck`);
      for (const pillar of canopyPillars) {
        const localDeckFloor = floorAt(pillar.center.x, -pillar.center.z, def.floor) ?? upperFloor;
        assert.ok(
          Math.abs(pillar.box.min.y - localDeckFloor) <= ALIGNMENT_TOLERANCE_M,
          `${def.id}: canopy pillar base y=${pillar.box.min.y.toFixed(3)} deviates from deck floorAt=${localDeckFloor.toFixed(3)}`,
        );
      }

      // Viaduct and stair-tower piers extend down to the lower ground/canyon floor (not the upper deck).
      const lowerSupport = Number.isFinite(def.pierFloor)
        ? Math.min(def.groundFloor, def.pierFloor)
        : def.groundFloor;
      const deepPiers = items.filter(
        (it) =>
          it.bucket === 'stone' &&
          it.box.min.y < def.groundFloor + 0.1 &&
          it.size.y > 4.0 &&
          it.size.x < 1.0 &&
          it.size.z < 1.0,
      );
      const expectedPierCount =
        4 + (def.towerBounds ? 4 : 0) + getTrolleyInfillLandingPiers(def).length;
      assert.equal(
        deepPiers.length,
        expectedPierCount,
        `${def.id}: expected ${expectedPierCount} viaduct/tower/landing piers`,
      );
      for (const pier of deepPiers) {
        assert.ok(
          pier.box.min.y <= def.groundFloor + ALIGNMENT_TOLERANCE_M,
          `${def.id}: pier base y=${pier.box.min.y.toFixed(3)} floats above groundFloor=${def.groundFloor}`,
        );
        assert.ok(
          Math.abs(pier.box.min.y - lowerSupport) <= ALIGNMENT_TOLERANCE_M,
          `${def.id}: pier base y=${pier.box.min.y.toFixed(3)} deviates from lower support=${lowerSupport}`,
        );
      }

      // Landing slabs must match floorAt within 0.05 m.
      for (const landing of def.landings ?? []) {
        const lcx = (landing[0] + landing[1]) * 0.5;
        const lcn = (landing[2] + landing[3]) * 0.5;
        const ly = landing[4];
        const lFloor = floorAt(lcx, lcn, ly);
        assert.ok(
          lFloor !== undefined && Math.abs(lFloor - ly) <= ALIGNMENT_TOLERANCE_M,
          `${def.id}: landing at (${lcx.toFixed(1)}, ${lcn.toFixed(1)}, ${ly}) deviates from floorAt=${lFloor}`,
        );
      }
    } else if (def.kind === 'terrace-bridge') {
      const cx = (def.x0 + def.x1) * 0.5;
      const cn = (def.n0 + def.n1) * 0.5;
      const deckFloor = floorAt(cx, cn, def.floor);
      assert.ok(deckFloor !== undefined, `${def.id}: missing floorAt at bridge center`);
      const deckSlab = items.find(
        (it) =>
          it.bucket === 'iron' &&
          Math.abs(it.center.x - cx) < 0.05 &&
          Math.abs(-it.center.z - cn) < 0.05 &&
          it.box.max.y <= def.floor + 0.05 &&
          it.size.y >= 0.2,
      );
      assert.ok(deckSlab, `${def.id}: missing bridge deck slab`);
      assert.ok(
        Math.abs(deckSlab.box.max.y - deckFloor) <= ALIGNMENT_TOLERANCE_M,
        `${def.id}: deck top ${deckSlab.box.max.y.toFixed(3)} deviates from floorAt ${deckFloor.toFixed(3)}`,
      );
    } else if (def.kind === 'station-stair') {
      const midX = (def.x0 + def.x1) * 0.5;
      const midN = (def.n0 + def.n1) * 0.5;
      const startFloor =
        def.axis === 'x' ? floorAt(def.x0, midN, def.z0) : floorAt(midX, def.n0, def.z0);
      const endFloor =
        def.axis === 'x' ? floorAt(def.x1, midN, def.z1) : floorAt(midX, def.n1, def.z1);
      assert.ok(
        startFloor !== undefined && Math.abs(startFloor - def.z0) <= ALIGNMENT_TOLERANCE_M,
        `${def.id}: stair bottom z0=${def.z0} deviates from floorAt=${startFloor}`,
      );
      assert.ok(
        endFloor !== undefined && Math.abs(endFloor - def.z1) <= ALIGNMENT_TOLERANCE_M,
        `${def.id}: stair top z1=${def.z1} deviates from floorAt=${endFloor}`,
      );
      for (const land of def.landings ?? []) {
        const lcx = (land.x0 + land.x1) * 0.5;
        const lcn = (land.n0 + land.n1) * 0.5;
        const lFloor = floorAt(lcx, lcn, land.floor);
        assert.ok(
          lFloor !== undefined && Math.abs(lFloor - land.floor) <= ALIGNMENT_TOLERANCE_M,
          `${def.id}: landing at (${lcx}, ${lcn}) floor=${land.floor} deviates from floorAt=${lFloor}`,
        );
      }
    }
  }

  assert.equal(checkedKinds.size, 7, 'expected all 7 production overlay kinds to be verified');
});

test('every terrace-bridge, station-stair, and trolley-infill-station railing spans exposed edges continuously and attaches flush', () => {
  const bridges = overlays.filter((o) => o.kind === 'terrace-bridge');
  assert.ok(bridges.length > 0, 'expected production terrace-bridge overlays');

  // 1. Terrace bridges: verify continuous handrails, mid-rails, edge trim, and flush railing posts.
  const ABUT_EPS = 0.08;
  const FLOOR_EPS = 0.05;
  const MIN_OVERLAP = 0.1;

  const bridgeScene = new THREE.Scene();
  // Pass all bridges together so T-junction openings are computed identically to production.
  const bridgeBuilt = buildExpansionOverlays(bridgeScene, bridges);
  const allItems = sampleBatchedMeshWorldBoxes(bridgeBuilt.group);
  bridgeBuilt.dispose();

  for (const def of bridges) {
    // Filter instances belonging to this bridge's footprint & elevation band.
    const minX = Math.min(def.x0, def.x1);
    const maxX = Math.max(def.x0, def.x1);
    const minN = Math.min(def.n0, def.n1);
    const maxN = Math.max(def.n0, def.n1);
    const dx = maxX - minX;
    const dn = maxN - minN;
    const alongX = dx >= dn;
    const width = alongX ? dn : dx;
    const halfW = width * 0.5 - 0.06;
    const cx = (minX + maxX) * 0.5;
    const cz = -(minN + maxN) * 0.5;
    const spanMin = alongX ? minX : minN;
    const spanMax = alongX ? maxX : maxN;

    const openingsBySide = new Map([
      [-1, []],
      [1, []],
    ]);
    for (const other of bridges) {
      if (other.id === def.id) continue;
      if (Math.abs(other.floor - def.floor) > FLOOR_EPS) continue;
      const oMinX = Math.min(other.x0, other.x1);
      const oMaxX = Math.max(other.x0, other.x1);
      const oMinN = Math.min(other.n0, other.n1);
      const oMaxN = Math.max(other.n0, other.n1);
      const oAlongX = oMaxX - oMinX >= oMaxN - oMinN;
      if (oAlongX === alongX) continue;
      if (alongX) {
        const ov0 = Math.max(minX, oMinX);
        const ov1 = Math.min(maxX, oMaxX);
        if (ov1 - ov0 > MIN_OVERLAP) {
          if (Math.abs(oMinN - maxN) <= ABUT_EPS) openingsBySide.get(-1).push([ov0, ov1]);
          if (Math.abs(oMaxN - minN) <= ABUT_EPS) openingsBySide.get(1).push([ov0, ov1]);
        }
      } else {
        const ov0 = Math.max(minN, oMinN);
        const ov1 = Math.min(maxN, oMaxN);
        if (ov1 - ov0 > MIN_OVERLAP) {
          if (Math.abs(oMaxX - minX) <= ABUT_EPS) openingsBySide.get(-1).push([ov0, ov1]);
          if (Math.abs(oMinX - maxX) <= ABUT_EPS) openingsBySide.get(1).push([ov0, ov1]);
        }
      }
    }

    const inBridgeBand = (it) =>
      it.center.x >= minX - 0.15 &&
      it.center.x <= maxX + 0.15 &&
      -it.center.z >= minN - 0.15 &&
      -it.center.z <= maxN + 0.15 &&
      it.box.min.y >= def.floor - 0.35 &&
      it.box.max.y <= def.floor + 1.6;

    const localItems = allItems.filter(inBridgeBand);

    for (const side of [-1, 1]) {
      const expectedSegments = subtractAxisIntervals(spanMin, spanMax, openingsBySide.get(side));
      const railPos = alongX ? cz + side * halfW : cx + side * halfW;

      const handrails = localItems.filter(
        (it) =>
          it.bucket === 'trim' &&
          Math.abs(it.center.y - (def.floor + 0.96)) < 0.05 &&
          Math.abs((alongX ? it.center.z : it.center.x) - railPos) < 0.06,
      );
      const midrails = localItems.filter(
        (it) =>
          it.bucket === 'iron' &&
          Math.abs(it.center.y - (def.floor + 0.5)) < 0.05 &&
          Math.abs((alongX ? it.center.z : it.center.x) - railPos) < 0.06 &&
          (alongX ? it.size.x : it.size.z) > 0.2,
      );

      for (const [label, rails] of [
        ['handrail', handrails],
        ['midrail', midrails],
      ]) {
        const covered = mergeAxisIntervals(
          rails.map((r) => (alongX ? [r.box.min.x, r.box.max.x] : [-r.box.max.z, -r.box.min.z])),
          0.02,
        );
        assert.equal(
          covered.length,
          expectedSegments.length,
          `${def.id} side=${side} ${label}: expected ${expectedSegments.length} continuous segments, got ${covered.length}`,
        );
        for (let i = 0; i < expectedSegments.length; i++) {
          assert.ok(
            Math.abs(covered[i][0] - expectedSegments[i][0]) <= ALIGNMENT_TOLERANCE_M &&
              Math.abs(covered[i][1] - expectedSegments[i][1]) <= ALIGNMENT_TOLERANCE_M,
            `${def.id} side=${side} ${label} seg[${i}]: got [${covered[i].map((v) => v.toFixed(2)).join(', ')}], expected [${expectedSegments[i].map((v) => v.toFixed(2)).join(', ')}]`,
          );
        }
      }

      // Every railing post on this side must attach flush to deck top (def.floor) and reach the handrail.
      const posts = localItems.filter(
        (it) =>
          it.bucket === 'iron' &&
          it.size.y >= 0.95 &&
          it.size.y <= 1.15 &&
          Math.abs((alongX ? it.center.z : it.center.x) - railPos) < 0.06,
      );
      assert.ok(
        posts.length >= 2,
        `${def.id} side=${side}: expected at least 2 railing posts, got ${posts.length}`,
      );
      for (const post of posts) {
        assert.ok(
          Math.abs(post.box.min.y - def.floor) <= ALIGNMENT_TOLERANCE_M,
          `${def.id} side=${side}: post base y=${post.box.min.y.toFixed(3)} not flush with deck floor=${def.floor}`,
        );
        assert.ok(
          post.box.max.y >= def.floor + 0.96 - ALIGNMENT_TOLERANCE_M,
          `${def.id} side=${side}: post top y=${post.box.max.y.toFixed(3)} fails to reach handrail`,
        );
      }
    }
  }

  // 2. Station stairs: verify continuous twin sloped handrails, stringers, and flush posts.
  const stairs = overlays.filter((o) => o.kind === 'station-stair');
  assert.ok(stairs.length > 0, 'expected production station-stair overlays');
  for (const def of stairs) {
    const scene = new THREE.Scene();
    const built = buildExpansionOverlays(scene, [def]);
    const items = sampleBatchedMeshWorldBoxes(built.group);
    built.dispose();

    const alongX = def.axis === 'x';
    const minY = Math.min(def.z0, def.z1);
    const maxY = Math.max(def.z0, def.z1);
    const run = alongX ? Math.abs(def.x1 - def.x0) : Math.abs(def.n1 - def.n0);

    // 2 continuous sloped handrails spanning the full stair run and rise (excluding landing guardrails).
    const handrails = items.filter(
      (it) => it.bucket === 'trim' && (alongX ? it.size.x : it.size.z) >= run - 0.15,
    );
    assert.equal(handrails.length, 2, `${def.id}: expected 2 continuous sloped handrails`);
    for (const hr of handrails) {
      const span = alongX ? hr.size.x : hr.size.z;
      assert.ok(
        span >= run - 0.15,
        `${def.id}: handrail horizontal span ${span.toFixed(2)} shorter than stair run ${run.toFixed(2)}`,
      );
      assert.ok(
        hr.box.min.y <= minY + 0.98 && hr.box.max.y >= maxY + 0.88,
        `${def.id}: handrail vertical envelope [${hr.box.min.y.toFixed(2)}, ${hr.box.max.y.toFixed(2)}] misses stair rise [${minY}, ${maxY}]`,
      );
    }

    // Railing posts must sit flush on the stair slope line (z0 + t * rise) within 0.05 m.
    const posts = items.filter(
      (it) =>
        it.bucket === 'iron' &&
        Math.abs(it.size.y - 0.96) < 0.02 &&
        it.size.x < 0.12 &&
        it.size.z < 0.12,
    );
    assert.ok(posts.length >= 4, `${def.id}: expected >= 4 vertical stair railing posts`);
    for (const post of posts) {
      const t = alongX
        ? (post.center.x - def.x0) / (def.x1 - def.x0)
        : (-post.center.z - def.n0) / (def.n1 - def.n0);
      const expectedBaseY = def.z0 + t * (def.z1 - def.z0);
      assert.ok(
        Math.abs(post.box.min.y - expectedBaseY) <= ALIGNMENT_TOLERANCE_M,
        `${def.id}: stair post base y=${post.box.min.y.toFixed(3)} deviates from stair slope y=${expectedBaseY.toFixed(3)}`,
      );
    }
  }

  // 3. Trolley infill station switchback flights: verify paired continuous handrails on every flight.
  const stations = overlays.filter((o) => o.kind === 'trolley-infill-station');
  assert.ok(stations.length > 0, 'expected production trolley-infill-station overlays');
  for (const def of stations) {
    const scene = new THREE.Scene();
    const built = buildExpansionOverlays(scene, [def]);
    const items = sampleBatchedMeshWorldBoxes(built.group);
    built.dispose();

    const trimItems = items.filter((it) => it.bucket === 'trim');
    for (const flight of def.flights ?? []) {
      const [fx0, fx1, fn0, fn1, hStart, hEnd, axis] = flight;
      const alongX = axis === 'x';
      const fcx = (fx0 + fx1) * 0.5;
      const fcn = (fn0 + fn1) * 0.5;
      const fcy = (hStart + hEnd) * 0.5 - 0.16 + 0.92;
      const run = alongX ? Math.abs(fx1 - fx0) : Math.abs(fn1 - fn0);
      const matchingRails = trimItems.filter(
        (it) =>
          Math.abs(it.center.y - fcy) < 0.08 &&
          (alongX
            ? Math.abs(it.center.x - fcx) < 0.1 && -it.center.z >= fn0 && -it.center.z <= fn1
            : Math.abs(-it.center.z - fcn) < 0.1 && it.center.x >= fx0 && it.center.x <= fx1),
      );
      assert.equal(
        matchingRails.length,
        2,
        `${def.id}: flight [${flight.join(',')}] expected 2 continuous handrails, got ${matchingRails.length}`,
      );
      for (const rail of matchingRails) {
        const span = alongX ? rail.size.x : rail.size.z;
        assert.ok(
          span >= run - 0.15,
          `${def.id}: flight handrail span ${span.toFixed(2)} shorter than run ${run.toFixed(2)}`,
        );
      }
    }
  }
});

test('all trolley-infill-station elevated landings have grounded piers, capped tower pillars, stringer-contained treads, proportional stanchions, far ramp slabs, and groundFloor-bounded colliders', () => {
  const stations = overlays.filter((o) => o.kind === 'trolley-infill-station');
  assert.equal(stations.length, 6, 'expected 6 trolley-infill-station overlays');

  const registry = createExpansionOverlayRegistry();
  const makePools = () => {
    const geometries = {
      map: new Map(),
      get(key, factory) {
        if (!this.map.has(key)) this.map.set(key, factory());
        return this.map.get(key);
      },
    };
    const materials = {
      map: new Map(),
      get(key, spec) {
        if (!this.map.has(key)) this.map.set(key, { key, spec });
        return this.map.get(key);
      },
    };
    return { geometries, materials };
  };

  let totalElevatedLandings = 0;
  let totalCheckedFlights = 0;
  let towerStationCount = 0;

  for (const def of stations) {
    const pools = makePools();
    const res = registry.get('trolley-infill-station')(def, pools);
    const pillarGeo = pools.geometries.map.get('pillar');
    const boxGeo = pools.geometries.map.get('unit-box');
    const postGeo = pools.geometries.map.get('post-prism');
    const barXGeo = pools.geometries.map.get('bar-prism-x');
    const barZGeo = pools.geometries.map.get('bar-prism-z');

    const groundFloor = Number.isFinite(def.groundFloor) ? def.groundFloor : def.floor - 6;
    const pierFloor = Number.isFinite(def.pierFloor)
      ? Math.min(groundFloor, def.pierFloor)
      : groundFloor;

    const pos = new THREE.Vector3();
    const quat = new THREE.Quaternion();
    const scl = new THREE.Vector3();

    const pillars = res.instances
      .filter((inst) => inst.geometry === pillarGeo)
      .map((inst) => {
        inst.matrix.decompose(pos, quat, scl);
        const halfH = scl.y * 1.8;
        return { x: pos.x, n: -pos.z, minY: pos.y - halfH, maxY: pos.y + halfH };
      });

    // 1. Every elevated landing must have vertical support piers at all 4 corners from slab underside down to pierFloor
    const expectedLandingPiers = getTrolleyInfillLandingPiers(def);
    for (let i = 0; i < expectedLandingPiers.length; i++) {
      for (let j = i + 1; j < expectedLandingPiers.length; j++) {
        const dist = Math.hypot(
          expectedLandingPiers[i].x - expectedLandingPiers[j].x,
          expectedLandingPiers[i].north - expectedLandingPiers[j].north,
        );
        assert.ok(
          dist > TROLLEY_INFILL_STATION_SPEC.landingPierDedupeEps,
          `${def.id}: duplicate stacked landing pier at (${expectedLandingPiers[i].x.toFixed(2)}, ${expectedLandingPiers[i].north.toFixed(2)})`,
        );
      }
    }

    for (const l of def.landings ?? []) {
      const ly = l[4];
      const slabUnderside = ly - TROLLEY_INFILL_STATION_SPEC.landingSlabThickness;
      if (ly <= groundFloor + TROLLEY_INFILL_STATION_SPEC.landingElevatedEps) continue;
      totalElevatedLandings += 1;
      const lMinX = Math.min(l[0], l[1]);
      const lMaxX = Math.max(l[0], l[1]);
      const lMinN = Math.min(l[2], l[3]);
      const lMaxN = Math.max(l[2], l[3]);
      const insetX = Math.min(
        TROLLEY_INFILL_STATION_SPEC.landingPierInset,
        Math.max(0.5, lMaxX - lMinX) * 0.25,
      );
      const insetN = Math.min(
        TROLLEY_INFILL_STATION_SPEC.landingPierInset,
        Math.max(0.5, lMaxN - lMinN) * 0.25,
      );
      for (const cx of [lMinX + insetX, lMaxX - insetX]) {
        for (const cn of [lMinN + insetN, lMaxN - insetN]) {
          const support = pillars.find(
            (p) =>
              Math.hypot(p.x - cx, p.n - cn) <= TROLLEY_INFILL_STATION_SPEC.landingPierDedupeEps &&
              Math.abs(p.minY - pierFloor) <= 0.05 &&
              p.maxY >= slabUnderside - 0.05,
          );
          assert.ok(
            support,
            `${def.id}: elevated landing at y=${ly} corner (${cx.toFixed(2)}, ${cn.toFixed(2)}) lacks vertical pier to pierFloor=${pierFloor}`,
          );
        }
      }
    }

    // 2. All towerBounds corner pillars must have a top stone cap closing the open cylinder rim
    if (Array.isArray(def.towerBounds) && def.towerBounds.length >= 4) {
      towerStationCount += 1;
      const [tx0, tx1, tn0, tn1] = def.towerBounds;
      const inset = TROLLEY_INFILL_STATION_SPEC.towerCornerInset;
      const pillarTopY = def.floor + TROLLEY_INFILL_STATION_SPEC.towerPillarTopOffset;
      const capBoxes = res.instances
        .filter((inst) => inst.geometry === boxGeo && inst.material.key === 'stone')
        .map((inst) => {
          inst.matrix.decompose(pos, quat, scl);
          return { x: pos.x, y: pos.y, n: -pos.z, sx: scl.x, sy: scl.y, sz: scl.z };
        });
      for (const tx of [tx0 + inset, tx1 - inset]) {
        for (const tn of [tn0 + inset, tn1 - inset]) {
          const cap = capBoxes.find(
            (b) =>
              Math.hypot(b.x - tx, b.n - tn) < 0.02 &&
              b.y - b.sy * 0.5 <= pillarTopY + 1e-4 &&
              b.y + b.sy * 0.5 >= pillarTopY + 0.04 &&
              b.sx >= 0.28 &&
              b.sz >= 0.28,
          );
          assert.ok(
            cap,
            `${def.id}: towerBounds pillar at (${tx.toFixed(2)}, ${tn.toFixed(2)}) missing top cap at y=${pillarTopY}`,
          );
        }
      }
    }

    // 3. Every stair flight must keep treads strictly inside the 0.26m sloped stringer envelope,
    //    scale stanchions proportionally to run, and emit a simplified far-LOD ramp slab
    const stoneInstances = res.instances.filter((inst) => inst.material.key === 'stone');
    const farStoneBars = res.farInstances.filter(
      (inst) =>
        inst.material.key === 'stone' && (inst.geometry === barXGeo || inst.geometry === barZGeo),
    );
    assert.equal(
      farStoneBars.length,
      (def.flights ?? []).length,
      `${def.id}: expected 1 far-LOD ramp slab per flight`,
    );

    for (let fi = 0; fi < (def.flights ?? []).length; fi++) {
      totalCheckedFlights += 1;
      const f = def.flights[fi];
      const fMinX = Math.min(f[0], f[1]);
      const fMaxX = Math.max(f[0], f[1]);
      const fMinN = Math.min(f[2], f[3]);
      const fMaxN = Math.max(f[2], f[3]);
      const hStart = f[4];
      const hEnd = f[5];
      const dh = hEnd - hStart;
      const fAxis = f[6] === 'x' ? 'x' : 'y';
      const run = fAxis === 'x' ? fMaxX - fMinX : fMaxN - fMinN;
      const width = fAxis === 'x' ? fMaxN - fMinN : fMaxX - fMinX;
      const slopeLen = Math.hypot(run, dh);
      const cosPitch = run / slopeLen;
      const stringerHalfVert = 0.13 / cosPitch;

      const treadGeo = fAxis === 'x' ? barZGeo : barXGeo;
      const treads = stoneInstances
        .filter((inst) => inst.geometry === treadGeo)
        .map((inst) => {
          inst.matrix.decompose(pos, quat, scl);
          return { x: pos.x, y: pos.y, n: -pos.z, sx: scl.x, sy: scl.y, sz: scl.z };
        })
        .filter((t) => {
          const widthDim = fAxis === 'x' ? t.sz : t.sx;
          return (
            Math.abs(widthDim - Math.max(0.2, width - 0.06)) < 0.05 &&
            t.x >= fMinX - 0.05 &&
            t.x <= fMaxX + 0.05 &&
            t.n >= fMinN - 0.05 &&
            t.n <= fMaxN + 0.05 &&
            t.y >= Math.min(hStart, hEnd) - 0.5 &&
            t.y <= Math.max(hStart, hEnd) + 0.1
          );
        });
      assert.ok(
        treads.length >= Math.ceil(Math.abs(dh) / 0.18),
        `${def.id} F${fi}: expected rise-proportional step count, got ${treads.length}`,
      );

      for (const tread of treads) {
        const treadHalfRun = (fAxis === 'x' ? tread.sx : tread.sz) * 0.5;
        const coord = fAxis === 'x' ? tread.x : tread.n;
        const startCoord = fAxis === 'x' ? f[0] : f[2];
        const treadBottom = tread.y - tread.sy * 0.5;
        for (const endCoord of [coord - treadHalfRun, coord + treadHalfRun]) {
          const tParam = (endCoord - startCoord) / run;
          const stringerBottomAtEnd = hStart + tParam * dh - 0.16 - stringerHalfVert;
          assert.ok(
            treadBottom >= stringerBottomAtEnd - 1e-4,
            `${def.id} F${fi}: tread bottom (${treadBottom.toFixed(3)}) protrudes below stringer bottom (${stringerBottomAtEnd.toFixed(3)})`,
          );
        }
      }

      const stanchions = stoneInstances
        .filter((inst) => inst.geometry === postGeo)
        .map((inst) => {
          inst.matrix.decompose(pos, quat, scl);
          return { x: pos.x, y: pos.y, n: -pos.z, sx: scl.x, sy: scl.y, sz: scl.z };
        })
        .filter(
          (p) =>
            Math.abs(p.sx - 0.08) < 1e-3 &&
            Math.abs(p.sz - 0.08) < 1e-3 &&
            Math.abs(p.sy - 0.94) < 1e-3 &&
            p.x >= fMinX - 0.05 &&
            p.x <= fMaxX + 0.05 &&
            p.n >= fMinN - 0.05 &&
            p.n <= fMaxN + 0.05 &&
            p.y >= Math.min(hStart, hEnd) - 0.5 &&
            p.y <= Math.max(hStart, hEnd) + 1.0,
        );
      const expectedPerSide = Math.max(2, Math.ceil(run / 2.8) + 1);
      assert.equal(
        stanchions.length,
        expectedPerSide * 2,
        `${def.id} F${fi}: expected ${expectedPerSide * 2} proportional stanchions for run=${run.toFixed(2)}m, got ${stanchions.length}`,
      );
      if (def.id === 'trolley-station-lower-city' && fi === 1) {
        assert.ok(
          stanchions.length >= 16,
          `trolley-station-lower-city F1 (20.9m run) expected >= 16 stanchions, got ${stanchions.length}`,
        );
      }
    }

    // 4. Navigation colliders include every generated landing pier bounded below by groundFloor
    const colliders = deriveOverlayColliders([def]);
    for (const pier of expectedLandingPiers) {
      const match = colliders.circles.find(
        ([cx, cn, r, bottom, top]) =>
          Math.hypot(cx - pier.x, cn - pier.north) < 1e-4 &&
          Math.abs(r - TROLLEY_INFILL_STATION_SPEC.landingPierRadius) < 1e-4 &&
          Math.abs(bottom - groundFloor) < 1e-4 &&
          Math.abs(top - pier.yTop) < 1e-4,
      );
      assert.ok(
        match,
        `${def.id}: missing groundFloor-bounded collider for landing pier at (${pier.x.toFixed(2)}, ${pier.north.toFixed(2)})`,
      );
    }
    for (const [, , , bottom] of colliders.circles) {
      assert.ok(
        bottom >= groundFloor - 1e-6,
        `${def.id}: collider bottom ${bottom} drops below groundFloor=${groundFloor}`,
      );
    }
  }

  assert.equal(towerStationCount, 4, 'expected 4 towerBounds stations verified');
  assert.equal(totalCheckedFlights, 27, 'expected all 27 flights verified');
  assert.ok(
    totalElevatedLandings >= 25,
    `expected all elevated landings verified, got ${totalElevatedLandings}`,
  );
});

test('far-LOD builders emit grounded structural support proxies for plaza-kiosk, station-stair landings, and trolley-infill-station flights and tower pillars', () => {
  const registry = createExpansionOverlayRegistry();
  const geoPool = new Map();
  const geometries = {
    get(key, factory) {
      if (!geoPool.has(key)) geoPool.set(key, factory());
      return geoPool.get(key);
    },
  };
  const matPool = new Map();
  const materials = {
    get(key) {
      if (!matPool.has(key)) matPool.set(key, { key });
      return matPool.get(key);
    },
  };

  const toBox = (inst) => {
    const posAttr = inst.geometry.attributes.position;
    const box = new THREE.Box3();
    const v = new THREE.Vector3();
    for (let i = 0; i < posAttr.count; i++) {
      v.fromBufferAttribute(posAttr, i).applyMatrix4(inst.matrix);
      box.expandByPoint(v);
    }
    return box;
  };

  try {
    // 1. estacion-plaza-kiosk: 4 corner post-prism columns bridge baseTop to roofBottom with zero gap
    const kioskDef = overlays.find((o) => o.id === 'estacion-plaza-kiosk');
    assert.ok(kioskDef, 'expected estacion-plaza-kiosk in shared/district.json');
    const kioskBuilt = registry.get('plaza-kiosk')(kioskDef, { geometries, materials });
    const postGeo = geoPool.get('post-prism');
    const kioskBaseGeo = geoPool.get('kiosk-base');
    const kioskRoofGeo = geoPool.get('kiosk-roof');
    const kioskFarCols = kioskBuilt.farInstances.filter(
      (i) => i.geometry === postGeo && i.material.key === 'stone',
    );
    assert.equal(kioskFarCols.length, 4, 'expected 4 far-LOD corner columns on plaza-kiosk');
    const kioskBaseBox = toBox(kioskBuilt.farInstances.find((i) => i.geometry === kioskBaseGeo));
    const kioskRoofBox = toBox(kioskBuilt.farInstances.find((i) => i.geometry === kioskRoofGeo));
    for (const col of kioskFarCols) {
      const colBox = toBox(col);
      assert.ok(
        colBox.min.y <= kioskBaseBox.max.y + 1e-4,
        `plaza-kiosk far column bottom ${colBox.min.y} must meet base top ${kioskBaseBox.max.y}`,
      );
      assert.ok(
        colBox.max.y >= kioskRoofBox.min.y - 1e-4,
        `plaza-kiosk far column top ${colBox.max.y} must meet roof bottom ${kioskRoofBox.min.y}`,
      );
    }

    // 2. station-stair: all 6 landings across district have 4 grounded far-LOD iron post-prism piers each
    const stairDefs = overlays.filter((o) => o.kind === 'station-stair');
    let checkedStairLandings = 0;
    for (const def of stairDefs) {
      if (!Array.isArray(def.landings) || def.landings.length === 0) continue;
      const built = registry.get('station-stair')(def, { geometries, materials });
      const farPiers = built.farInstances.filter(
        (i) => i.geometry === postGeo && i.material.key === 'iron',
      );
      assert.equal(
        farPiers.length,
        def.landings.length * 4,
        `${def.id}: expected ${def.landings.length * 4} far-LOD landing piers, got ${farPiers.length}`,
      );
      const z0 = Number.isFinite(def.z0) ? def.z0 : 0;
      const z1 = Number.isFinite(def.z1) ? def.z1 : z0 + 4.0;
      for (const land of def.landings) {
        checkedStairLandings += 1;
        const lz = Number.isFinite(land.floor) ? land.floor : z1;
        const slabThick = 0.24;
        const pierBottom = Number.isFinite(land.groundFloor)
          ? land.groundFloor
          : Number.isFinite(def.groundFloor)
            ? def.groundFloor
            : lz > z0 + 0.3
              ? z0
              : lz - 0.8;
        const pierTop = lz - slabThick + 0.04;
        const pierH = Math.max(0.4, pierTop - pierBottom);
        const expectedMinY = pierTop - pierH;
        const minLx = Math.min(land.x0, land.x1);
        const maxLx = Math.max(land.x0, land.x1);
        const minLn = Math.min(land.n0, land.n1);
        const maxLn = Math.max(land.n0, land.n1);
        const matchingPiers = farPiers.filter((p) => {
          const box = toBox(p);
          const cx = (box.min.x + box.max.x) * 0.5;
          const cn = -((box.min.z + box.max.z) * 0.5);
          return (
            cx >= minLx - 0.05 &&
            cx <= maxLx + 0.05 &&
            cn >= minLn - 0.05 &&
            cn <= maxLn + 0.05 &&
            Math.abs(box.min.y - expectedMinY) < 0.02 &&
            box.max.y >= lz - slabThick - 1e-4
          );
        });
        assert.equal(
          matchingPiers.length,
          4,
          `${def.id}: expected 4 grounded far-LOD piers under landing at y=${lz}`,
        );
      }
    }
    assert.equal(checkedStairLandings, 6, 'expected all 6 station stair landings verified');

    // 3. trolley-infill-station: all 27 flight ramps and all 16 towerBounds corner pillars in farInstances
    const trolleyDefs = overlays.filter((o) => o.kind === 'trolley-infill-station');
    assert.equal(
      trolleyDefs.length,
      6,
      'expected 6 trolley infill stations in shared/district.json',
    );
    const barXGeo = geoPool.get('bar-prism-x');
    const barZGeo = geoPool.get('bar-prism-z');
    let totalFarRamps = 0;
    let totalFarTowerPillars = 0;
    for (const def of trolleyDefs) {
      const built = registry.get('trolley-infill-station')(def, { geometries, materials });
      const farRamps = built.farInstances.filter(
        (i) => i.material.key === 'stone' && (i.geometry === barXGeo || i.geometry === barZGeo),
      );
      assert.equal(
        farRamps.length,
        (def.flights ?? []).length,
        `${def.id}: expected ${(def.flights ?? []).length} far-LOD flight ramps, got ${farRamps.length}`,
      );
      totalFarRamps += farRamps.length;

      const farPosts = built.farInstances.filter(
        (i) => i.material.key === 'stone' && i.geometry === postGeo,
      );
      const expectedPosts = 4 + (def.towerBounds ? 4 : 0);
      assert.equal(
        farPosts.length,
        expectedPosts,
        `${def.id}: expected ${expectedPosts} far-LOD stone post-prism columns (4 deck + ${def.towerBounds ? 4 : 0} tower), got ${farPosts.length}`,
      );
      if (def.towerBounds) {
        const [tx0, tx1, tn0, tn1] = def.towerBounds;
        const inset = TROLLEY_INFILL_STATION_SPEC.towerCornerInset;
        const floor = Number.isFinite(def.floor) ? def.floor : 0;
        const groundFloor = Number.isFinite(def.groundFloor) ? def.groundFloor : floor - 6;
        const pierFloor = Number.isFinite(def.pierFloor) ? def.pierFloor : groundFloor;
        const pillarTopY = floor + TROLLEY_INFILL_STATION_SPEC.towerPillarTopOffset;
        for (const tx of [tx0 + inset, tx1 - inset]) {
          for (const tn of [tn0 + inset, tn1 - inset]) {
            const match = farPosts.find((p) => {
              const box = toBox(p);
              const cx = (box.min.x + box.max.x) * 0.5;
              const cn = -((box.min.z + box.max.z) * 0.5);
              return (
                Math.hypot(cx - tx, cn - tn) < 0.05 &&
                Math.abs(box.min.y - pierFloor) < 0.05 &&
                Math.abs(box.max.y - pillarTopY) < 0.05
              );
            });
            assert.ok(
              match,
              `${def.id}: missing far-LOD towerBounds corner pillar at (${tx.toFixed(2)}, ${tn.toFixed(2)}) spanning [${pierFloor}, ${pillarTopY}]`,
            );
            totalFarTowerPillars += 1;
          }
        }
      }
    }
    assert.equal(totalFarRamps, 27, 'expected all 27 far-LOD stair flight ramps');
    assert.equal(totalFarTowerPillars, 16, 'expected all 16 far-LOD towerBounds corner pillars');
  } finally {
    for (const geo of geoPool.values()) geo.dispose();
  }
});

test('all 6 trolley-infill-station overlays align stair treads within +/-0.10m, hit far-LOD raycasts, cap tower pillars, and avoid coplanar deck-to-landing curb seams', () => {
  const registry = createExpansionOverlayRegistry();
  const stations = overlays.filter((o) => o.kind === 'trolley-infill-station');
  assert.equal(stations.length, 6, 'expected 6 trolley-infill-station overlays');

  const geoPool = new Map();
  const geometries = {
    get(key, factory) {
      if (!geoPool.has(key)) geoPool.set(key, factory());
      return geoPool.get(key);
    },
  };
  const matPool = new Map();
  const materials = {
    get(key) {
      if (!matPool.has(key)) matPool.set(key, { key });
      return matPool.get(key);
    },
  };

  const toBox = (inst) => {
    const posAttr = inst.geometry.attributes.position;
    const box = new THREE.Box3();
    const v = new THREE.Vector3();
    for (let i = 0; i < posAttr.count; i++) {
      v.fromBufferAttribute(posAttr, i).applyMatrix4(inst.matrix);
      box.expandByPoint(v);
    }
    return box;
  };

  try {
    let totalFlights = 0;
    let totalFarFlightHits = 0;
    let totalFarTowerHits = 0;
    let totalTowerCaps = 0;
    let totalAbuttingSeams = 0;
    let totalLandingTreadSeams = 0;
    const raycaster = new THREE.Raycaster();
    const rayMat = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });

    for (const def of stations) {
      const built = registry.get('trolley-infill-station')(def, { geometries, materials });
      const barXGeo = geoPool.get('bar-prism-x');
      const barZGeo = geoPool.get('bar-prism-z');
      const boxGeo = geoPool.get('unit-box');
      const pillarGeo = geoPool.get('pillar');
      assert.equal(
        pillarGeo.parameters.openEnded,
        true,
        'shared pillar cylinder geometry must stay open-ended for roof-embedded columns',
      );

      // 1. Every flight has rise-derived step count (<= 0.20m riser) and treads within +/-0.10m of walkable ramp
      const stoneInsts = built.instances.filter((i) => i.material.key === 'stone');
      const stationTreads = [];
      for (let fi = 0; fi < (def.flights ?? []).length; fi++) {
        totalFlights += 1;
        const [fx0, fx1, fn0, fn1, hStart, hEnd, axisRaw] = def.flights[fi];
        const axis = axisRaw === 'x' ? 'x' : 'y';
        const minX = Math.min(fx0, fx1);
        const maxX = Math.max(fx0, fx1);
        const minN = Math.min(fn0, fn1);
        const maxN = Math.max(fn0, fn1);
        const dh = hEnd - hStart;
        const treadGeo = axis === 'x' ? barZGeo : barXGeo;
        const treads = stoneInsts
          .filter((i) => i.geometry === treadGeo)
          .map((i) => toBox(i))
          .filter((b) => {
            const c = b.getCenter(new THREE.Vector3());
            return (
              c.x >= minX - 0.05 &&
              c.x <= maxX + 0.05 &&
              -c.z >= minN - 0.05 &&
              -c.z <= maxN + 0.05 &&
              c.y >= Math.min(hStart, hEnd) - 0.5 &&
              c.y <= Math.max(hStart, hEnd) + 0.1
            );
          });
        const minRiseSteps = Math.ceil(Math.abs(dh) / 0.2);
        stationTreads.push(...treads);
        assert.ok(
          treads.length >= minRiseSteps,
          `${def.id} flight[${fi}]: expected >= ${minRiseSteps} steps for rise=${Math.abs(dh).toFixed(2)}m, got ${treads.length}`,
        );

        let maxAbsDiff = 0;
        for (let s = 1; s < 40; s++) {
          const t = s / 40;
          const sx = axis === 'x' ? fx0 + t * (fx1 - fx0) : (minX + maxX) * 0.5;
          const sn = axis === 'y' ? fn0 + t * (fn1 - fn0) : (minN + maxN) * 0.5;
          const expectedY = hStart + t * dh;
          const navY = floorAt(sx, sn, expectedY);
          const refY = Math.abs(navY - expectedY) <= 0.15 ? navY : expectedY;
          let bestTop = -Infinity;
          for (const b of treads) {
            if (
              sx >= b.min.x - 1e-4 &&
              sx <= b.max.x + 1e-4 &&
              -sn >= b.min.z - 1e-4 &&
              -sn <= b.max.z + 1e-4 &&
              b.max.y > bestTop
            ) {
              bestTop = b.max.y;
            }
          }
          assert.ok(
            Number.isFinite(bestTop),
            `${def.id} flight[${fi}]: missing tread coverage at t=${t.toFixed(2)}`,
          );
          const absDiff = Math.abs(bestTop - refY);
          if (absDiff > maxAbsDiff) maxAbsDiff = absDiff;
        }
        assert.ok(
          maxAbsDiff <= 0.1,
          `${def.id} flight[${fi}]: max tread mismatch ${maxAbsDiff.toFixed(4)}m exceeds 0.10m`,
        );
      }

      // 2. Far-LOD meshes hit downward raycasts on every flight and horizontal raycasts on every towerBounds pillar
      const farMeshes = built.farInstances.map((inst) => {
        const m = new THREE.Mesh(inst.geometry, rayMat);
        m.matrixAutoUpdate = false;
        m.matrix.copy(inst.matrix);
        m.matrixWorld.copy(inst.matrix);
        return m;
      });
      for (let fi = 0; fi < (def.flights ?? []).length; fi++) {
        const [fx0, fx1, fn0, fn1, hStart, hEnd] = def.flights[fi];
        const midX = (fx0 + fx1) * 0.5;
        const midN = (fn0 + fn1) * 0.5;
        const midY = (hStart + hEnd) * 0.5;
        raycaster.set(new THREE.Vector3(midX, midY + 2, -midN), new THREE.Vector3(0, -1, 0));
        const hits = raycaster.intersectObjects(farMeshes, false);
        assert.ok(
          hits.length > 0,
          `${def.id} flight[${fi}]: expected non-zero far-LOD raycast hits at midpoint`,
        );
        totalFarFlightHits += 1;
      }

      if (Array.isArray(def.towerBounds) && def.towerBounds.length >= 4) {
        const [tx0, tx1, tn0, tn1] = def.towerBounds;
        const inset = TROLLEY_INFILL_STATION_SPEC.towerCornerInset;
        const pillarTopY = def.floor + TROLLEY_INFILL_STATION_SPEC.towerPillarTopOffset;
        const groundFloor = Number.isFinite(def.groundFloor) ? def.groundFloor : def.floor - 6;
        const sampleY = (groundFloor + pillarTopY) * 0.5;
        const stoneCaps = built.instances
          .filter((i) => i.geometry === boxGeo && i.material.key === 'stone')
          .map((i) => toBox(i));

        for (const tx of [tx0 + inset, tx1 - inset]) {
          for (const tn of [tn0 + inset, tn1 - inset]) {
            raycaster.set(new THREE.Vector3(tx - 1.5, sampleY, -tn), new THREE.Vector3(1, 0, 0));
            const hits = raycaster.intersectObjects(farMeshes, false);
            assert.ok(
              hits.length > 0,
              `${def.id}: expected far-LOD raycast hit on tower pillar at (${tx.toFixed(2)}, ${tn.toFixed(2)})`,
            );
            totalFarTowerHits += 1;

            const cap = stoneCaps.find(
              (b) =>
                Math.hypot((b.min.x + b.max.x) * 0.5 - tx, -((b.min.z + b.max.z) * 0.5) - tn) <
                  0.02 &&
                b.min.y <= pillarTopY + 1e-4 &&
                b.max.y >= pillarTopY + 0.04,
            );
            assert.ok(
              cap,
              `${def.id}: expected closed top stone cap on waist-height tower pillar at (${tx.toFixed(2)}, ${tn.toFixed(2)})`,
            );
            totalTowerCaps += 1;
          }
        }
      }

      // 3. Deck gold curb (top <= floor - 0.02m) and abutting same-floor landing cyan curbs never share coplanar horizontal faces
      const trimBoxes = built.instances
        .filter((i) => i.material.key === 'trim' && i.geometry === boxGeo)
        .map((i) => toBox(i))
        .filter((b) => {
          const s = b.getSize(new THREE.Vector3());
          return s.y <= 0.105 && s.x >= 0.5 && s.z >= 0.5;
        });
      const deckCurb = trimBoxes[0];
      assert.ok(deckCurb, `${def.id}: expected deck gold curb`);
      assert.ok(
        deckCurb.max.y <= def.floor - 0.02 + 1e-5,
        `${def.id}: deck curb top (${deckCurb.max.y.toFixed(4)}) must stay <= floor - 0.02`,
      );
      for (let i = 1; i < trimBoxes.length; i++) {
        const landCurb = trimBoxes[i];
        const ovX =
          Math.min(deckCurb.max.x, landCurb.max.x) - Math.max(deckCurb.min.x, landCurb.min.x);
        const ovZ =
          Math.min(deckCurb.max.z, landCurb.max.z) - Math.max(deckCurb.min.z, landCurb.min.z);
        if (ovX > 1e-4 && ovZ > 1e-4 && Math.abs(deckCurb.max.y - landCurb.max.y) < 0.5) {
          totalAbuttingSeams += 1;
          assert.ok(
            Math.abs(deckCurb.max.y - landCurb.max.y) >= 0.02 - 1e-5,
            `${def.id}: deck curb top (${deckCurb.max.y.toFixed(3)}) and landing curb top (${landCurb.max.y.toFixed(3)}) must not be coplanar`,
          );
          assert.ok(
            Math.abs(deckCurb.min.y - landCurb.min.y) >= 0.02 - 1e-5,
            `${def.id}: deck curb bottom (${deckCurb.min.y.toFixed(3)}) and landing curb bottom (${landCurb.min.y.toFixed(3)}) must not be coplanar`,
          );
          assert.ok(
            landCurb.max.y <= deckCurb.min.y - 0.01,
            `${def.id}: abutting landing curb top (${landCurb.max.y.toFixed(3)}) must sit cleanly below deck curb bottom (${deckCurb.min.y.toFixed(3)})`,
          );
        }
        for (const tread of stationTreads) {
          const treadOvX =
            Math.min(landCurb.max.x, tread.max.x) - Math.max(landCurb.min.x, tread.min.x);
          const treadOvZ =
            Math.min(landCurb.max.z, tread.max.z) - Math.max(landCurb.min.z, tread.min.z);
          if (treadOvX > 1e-4 && treadOvZ > 1e-4 && Math.abs(landCurb.max.y - tread.max.y) < 0.5) {
            totalLandingTreadSeams += 1;
            for (const [curbFace, curbY] of [
              ['bottom', landCurb.min.y],
              ['top', landCurb.max.y],
            ]) {
              for (const [treadFace, treadY] of [
                ['bottom', tread.min.y],
                ['top', tread.max.y],
              ]) {
                assert.ok(
                  Math.abs(curbY - treadY) >= 0.01 - 1e-5,
                  `${def.id}: landing curb ${curbFace} (${curbY.toFixed(4)}) and abutting stair tread ${treadFace} (${treadY.toFixed(4)}) must keep >= 0.01m vertical separation`,
                );
              }
            }
          }
        }
      }
    }

    rayMat.dispose();
    assert.equal(totalFlights, 27, 'expected all 27 infill flights checked');
    assert.equal(totalFarFlightHits, 27, 'expected far-LOD raycast hits on all 27 flights');
    assert.equal(totalFarTowerHits, 16, 'expected far-LOD raycast hits on all 16 tower pillars');
    assert.equal(totalTowerCaps, 16, 'expected closed stone caps on all 16 tower pillars');
    assert.equal(totalAbuttingSeams, 6, 'expected all 6 deck-to-landing curb seams verified');
    assert.ok(
      totalLandingTreadSeams > 0,
      'expected abutting landing-curb-to-stair-tread seams to be verified',
    );

    // 4. Full production overlay build stays within chunk and shared material budgets
    const fullScene = new THREE.Scene();
    const builtAll = buildExpansionOverlays(fullScene, overlays);
    const stats = builtAll.getStats();
    assert.ok(
      stats.chunks <= OVERLAY_MAX_CHUNKS,
      `expected chunks <= ${OVERLAY_MAX_CHUNKS}, got ${stats.chunks}`,
    );
    assert.ok(
      stats.sharedMaterials <= 4,
      `expected shared materials <= 4, got ${stats.sharedMaterials}`,
    );
    builtAll.dispose();
  } finally {
    for (const geo of geoPool.values()) geo.dispose();
  }
});

test('terrace-bridge far-LOD emits 66 end abutment corbels, 36 intermediate pier bents, and grounded explicit groundFloor piers within chunk and material budgets', () => {
  const registry = createExpansionOverlayRegistry();
  const bridgeDefs = overlays.filter((o) => o.kind === 'terrace-bridge');
  assert.equal(
    bridgeDefs.length,
    33,
    'expected 33 terrace-bridge overlays in shared/district.json',
  );

  const geoPool = new Map();
  const geometries = {
    get(key, factory) {
      if (!geoPool.has(key)) geoPool.set(key, factory());
      return geoPool.get(key);
    },
  };
  const matPool = new Map();
  const materials = {
    get(key) {
      if (!matPool.has(key)) matPool.set(key, { key });
      return matPool.get(key);
    },
  };

  const toBox = (inst) => {
    const posAttr = inst.geometry.attributes.position;
    const box = new THREE.Box3();
    const v = new THREE.Vector3();
    for (let i = 0; i < posAttr.count; i++) {
      v.fromBufferAttribute(posAttr, i).applyMatrix4(inst.matrix);
      box.expandByPoint(v);
    }
    return box;
  };

  const triCount = (instances) =>
    instances.reduce((sum, inst) => {
      const idx = inst.geometry.index;
      if (idx) return sum + idx.count / 3;
      return sum + inst.geometry.attributes.position.count / 3;
    }, 0);

  try {
    let totalCorbels = 0;
    let totalIntermediateBents = 0;

    for (const def of bridgeDefs) {
      const built = registry.get('terrace-bridge')(def, {
        geometries,
        materials,
        terraceBridges: bridgeDefs,
      });
      const boxGeo = geoPool.get('unit-box');
      const barXGeo = geoPool.get('bar-prism-x');
      const barZGeo = geoPool.get('bar-prism-z');
      const dx = Math.abs(def.x1 - def.x0);
      const dn = Math.abs(def.n1 - def.n0);
      const alongX = dx >= dn;
      const span = alongX ? dx : dn;
      const expectedBents = span >= 18 ? Math.max(2, Math.min(5, Math.round(span / 24))) - 1 : 0;

      const farMaterials = new Set(built.farInstances.map((i) => i.material.key));
      assert.deepEqual(
        [...farMaterials],
        ['iron'],
        `${def.id}: farInstances should only use iron material`,
      );

      const farTris = triCount(built.farInstances);
      const nearTris = triCount(built.instances);
      assert.ok(
        farTris > 0 && farTris < nearTris,
        `${def.id}: expected farTris (${farTris}) < nearTris (${nearTris})`,
      );

      // Transverse cross-bracing must stay out of farInstances (only 2 longitudinal girders)
      const farBars = built.farInstances.filter(
        (i) => i.geometry === barXGeo || i.geometry === barZGeo,
      );
      assert.equal(
        farBars.length,
        2,
        `${def.id}: expected only 2 longitudinal girders in farInstances, got ${farBars.length}`,
      );

      const farSubDeckSupports = built.farInstances
        .map((inst) => ({ inst, box: toBox(inst) }))
        .filter(({ box }) => box.min.y < def.floor - 1.2);

      assert.equal(
        farSubDeckSupports.length,
        2 + expectedBents,
        `${def.id}: expected ${2 + expectedBents} far-LOD supports (2 corbels + ${expectedBents} bents), got ${farSubDeckSupports.length}`,
      );

      let corbelCount = 0;
      let bentCount = 0;
      for (const { inst, box } of farSubDeckSupports) {
        assert.equal(
          inst.geometry,
          boxGeo,
          `${def.id}: far-LOD corbels and pier bents must use closed unit-box geometry`,
        );
        assert.equal(inst.material.key, 'iron', `${def.id}: far-LOD supports must use iron`);
        const size = box.getSize(new THREE.Vector3());
        const alongDim = alongX ? size.x : size.z;
        if (Math.abs(alongDim - 0.9) < 0.02) {
          corbelCount += 1;
        } else if (Math.abs(alongDim - 0.28) < 0.02) {
          bentCount += 1;
        }
        assert.ok(
          box.min.y >= def.floor - 1.9,
          `${def.id}: bounded far-LOD support bottom (${box.min.y.toFixed(2)}) must stay clear of lower terraces`,
        );
      }
      assert.equal(corbelCount, 2, `${def.id}: expected 2 far-LOD end abutment corbels`);
      assert.equal(
        bentCount,
        expectedBents,
        `${def.id}: expected ${expectedBents} far-LOD intermediate pier bents`,
      );
      totalCorbels += corbelCount;
      totalIntermediateBents += bentCount;
    }

    assert.equal(
      totalCorbels,
      66,
      'expected 66 total far-LOD end abutment corbels across district',
    );
    assert.equal(
      totalIntermediateBents,
      36,
      'expected 36 total far-LOD intermediate pier bents across district',
    );

    // Short bridge (< 18m) without groundFloor emits only 2 corbels and 0 intermediate bents
    {
      const shortBridge = registry.get('terrace-bridge')(
        { id: 'short-bridge', x0: 0, x1: 12, n0: 0, n1: 2.2, floor: 10 },
        { geometries, materials, terraceBridges: [] },
      );
      const boxGeo = geoPool.get('unit-box');
      const farSupports = shortBridge.farInstances
        .map((inst) => ({ inst, box: toBox(inst) }))
        .filter(({ box }) => box.min.y < 10 - 1.2);
      assert.equal(farSupports.length, 2, 'short bridge (< 18m) must emit exactly 2 far corbels');
      for (const { inst } of farSupports) {
        assert.equal(inst.geometry, boxGeo);
      }
      assert.ok(triCount(shortBridge.farInstances) < triCount(shortBridge.instances));
    }

    // Bridge with groundFloor >= floor - 0.6 falls back to bounded corbels in farInstances
    {
      const shallowGround = registry.get('terrace-bridge')(
        { id: 'shallow-ground-bridge', x0: 0, x1: 12, n0: 0, n1: 2.2, floor: 10, groundFloor: 9.6 },
        { geometries, materials, terraceBridges: [] },
      );
      const postGeo = geoPool.get('post-prism');
      const farPosts = shallowGround.farInstances.filter((i) => i.geometry === postGeo);
      assert.equal(
        farPosts.length,
        0,
        'groundFloor >= floor - 0.6 must use bounded corbels, not post piers',
      );
      const farSupports = shallowGround.farInstances
        .map((inst) => ({ inst, box: toBox(inst) }))
        .filter(({ box }) => box.min.y < 10 - 1.2);
      assert.equal(farSupports.length, 2);
    }

    // Explicit groundFloor (< floor - 0.6) emits grounded post-prism piers in farInstances and omits cap beams
    for (const def of [
      { id: 'grounded-x', x0: 0, x1: 24, n0: 0, n1: 2.2, floor: 10, groundFloor: 0 },
      { id: 'grounded-n', x0: 0, x1: 2.2, n0: 0, n1: 24, floor: 10, groundFloor: 1.5 },
    ]) {
      const built = registry.get('terrace-bridge')(def, {
        geometries,
        materials,
        terraceBridges: [],
      });
      const postGeo = geoPool.get('post-prism');
      const barXGeo = geoPool.get('bar-prism-x');
      const barZGeo = geoPool.get('bar-prism-z');
      const farPiers = built.farInstances.filter(
        (i) => i.geometry === postGeo && i.material.key === 'iron',
      );
      // span = 24 -> pierBays = 2 -> 3 bents * 2 sides = 6 vertical piers
      assert.equal(farPiers.length, 6, `${def.id}: expected 6 far-LOD grounded post-prism piers`);
      for (const pier of farPiers) {
        const box = toBox(pier);
        assert.ok(
          Math.abs(box.min.y - def.groundFloor) <= 0.05,
          `${def.id}: far-LOD pier bottom (${box.min.y.toFixed(3)}) must reach groundFloor (${def.groundFloor})`,
        );
        assert.ok(
          box.max.y >= def.floor - 0.6,
          `${def.id}: far-LOD pier top (${box.max.y.toFixed(3)}) must embed into underside girder`,
        );
      }
      // Cap beams and cross-bracing must stay out of farInstances (only 2 longitudinal girders)
      const farBars = built.farInstances.filter(
        (i) => i.geometry === barXGeo || i.geometry === barZGeo,
      );
      assert.equal(
        farBars.length,
        2,
        `${def.id}: cap beams and cross-bracing must be omitted from farInstances`,
      );
      assert.ok(triCount(built.farInstances) < triCount(built.instances));
    }

    // Full district build remains within OVERLAY_MAX_CHUNKS (48) and <= 4 shared materials
    const fullScene = new THREE.Scene();
    const builtAll = buildExpansionOverlays(fullScene, overlays);
    const stats = builtAll.getStats();
    assert.ok(
      stats.chunks <= OVERLAY_MAX_CHUNKS,
      `expected chunks <= ${OVERLAY_MAX_CHUNKS}, got ${stats.chunks}`,
    );
    assert.ok(
      stats.sharedMaterials <= 4,
      `expected sharedMaterials <= 4, got ${stats.sharedMaterials}`,
    );
    builtAll.dispose();
  } finally {
    for (const geo of geoPool.values()) geo.dispose();
  }
});
