import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
import district from '../shared/district.json' with { type: 'json' };
import { allTransitPlatforms, meetingScreens, overlays, spots } from '../shared/navigation.js';
import { OVERLAY_COLLIDER_KINDS, validateOverlayDiscovery } from '../shared/overlay-colliders.js';
import { getTrolleySpecs, normalizeTrolleySpecs } from '../shared/transit.js';
import {
  buildExpansionOverlays,
  createExpansionOverlayRegistry,
} from '../src/expansion-overlays.js';
import '../src/i18n.js';
import { SPOT_EN } from '../src/locale-data-en.js';
import { SPOT_KO } from '../src/locale-data-ko.js';
import { CABLE_CAR_ACCENT_PALETTE, resolveCableCarAccentColor } from '../src/transit.js';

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
  assert.equal(overlays.length, 31, 'expected 31 expansion overlays in shared/district.json');
  const kinds = new Set(overlays.map((o) => o.kind));
  assert.ok(kinds.has('lantern-pavilion'), 'expected lantern-pavilion overlay');
  assert.ok(kinds.has('plaza-kiosk'), 'expected plaza-kiosk overlay');
  assert.ok(kinds.has('cafe-terrace'), 'expected cafe-terrace overlay');
  assert.ok(kinds.has('casa-hearth'), 'expected casa-hearth overlay');
  assert.ok(kinds.has('station-stair'), 'expected station-stair overlay');
  assert.ok(kinds.has('terrace-bridge'), 'expected terrace-bridge overlay');
  assert.ok(kinds.has('trolley-infill-station'), 'expected trolley-infill-station overlay');
});

test('buildExpansionOverlays builds instanced meshes with shared MeshStandardMaterial pools and bounded draw calls', () => {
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
  assert.ok(stats.drawCalls > 0 && stats.drawCalls <= stats.overlays * 6);
  assert.ok(stats.totalInstances >= 10);
  assert.ok(
    stats.sharedMaterials <= 4,
    `expected shared material pool <= 4, got ${stats.sharedMaterials}`,
  );

  const instanced = [];
  built.group.traverse((obj) => {
    if (obj.isInstancedMesh) {
      instanced.push(obj);
      assert.ok(obj.material instanceof THREE.MeshStandardMaterial);
      assert.equal(obj.matrixAutoUpdate, false);
    }
  });
  assert.equal(instanced.length, stats.drawCalls);

  // Mounting duplicate IDs is a no-op
  const prevCount = built.mount(overlays);
  assert.equal(prevCount, stats.overlays);

  // Custom overlay builder registration works dynamically
  registry.register('custom-arch', (def, { geometries, materials }) => {
    const geo = geometries.get('arch-box', () => new THREE.BoxGeometry(1, 2, 1));
    const mat = materials.get('stone', { color: 0x3b2854, roughness: 0.72 });
    const mesh = new THREE.InstancedMesh(geo, mat, 2);
    mesh.matrixAutoUpdate = false;
    return { id: def.id, meshes: [mesh], instanceCount: 2 };
  });
  built.mount([{ id: 'arch-1', kind: 'custom-arch' }]);
  assert.equal(built.getStats().overlays, stats.overlays + 1);

  built.dispose();
  assert.equal(built.getStats().overlays, 0);
  assert.equal(scene.children.includes(built.group), false);
});

test('buildExpansionOverlays pools lantern-pavilion and plaza-kiosk instances with constant draw calls (<= 6) across 1, 5, and 20 overlays', () => {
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
    assert.equal(
      stats.drawCalls,
      6,
      `expected exactly 6 pooled draw calls for ${pairs} pavilions + ${pairs} kiosks, got ${stats.drawCalls}`,
    );
    assert.equal(stats.totalInstances, pairs * (4 * 3 + 8 + 2));
    assert.equal(built.group.children.length, 6);

    built.dispose();
    assert.equal(built.getStats().drawCalls, 0);
    assert.equal(built.getStats().totalInstances, 0);
    assert.equal(built.group.children.length, 0);
  }
});

test('buildExpansionOverlays supports incremental mount rebuilding, per-instance color attributes, and pooled custom builders', () => {
  const scene = new THREE.Scene();
  const registry = createExpansionOverlayRegistry();
  const built = buildExpansionOverlays(
    scene,
    [
      {
        id: 'kiosk-a',
        kind: 'plaza-kiosk',
        x: 0,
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
  assert.equal(built.getStats().totalInstances, 4);
  assert.equal(built.group.children.length, 2);
  for (const oldMesh of initialMeshes) {
    assert.equal(
      built.group.children.includes(oldMesh),
      false,
      'old bucket InstancedMesh must be removed on rebuild',
    );
  }

  // Verify per-instance color attribute on the kiosk roof bucket (hasColor = true)
  const coloredMesh = built.group.children.find((m) => m.instanceColor !== null);
  assert.ok(coloredMesh, 'expected colored InstancedMesh for kiosk roofs');
  assert.equal(coloredMesh.count, 2);
  const colorA = new THREE.Color();
  const colorB = new THREE.Color();
  coloredMesh.getColorAt(0, colorA);
  coloredMesh.getColorAt(1, colorB);
  assert.equal(colorA.getHex(), 0xff0000);
  assert.equal(colorB.getHex(), 0x00ff00);

  // Mounting a lantern-pavilion adds 4 pavilion buckets without disturbing the 2 kiosk meshes
  const kioskMeshesBeforePavilion = [...built.group.children];
  built.mount([
    {
      id: 'pav-a',
      kind: 'lantern-pavilion',
      x: -10,
      north: 30,
      floor: 0.9,
      lanternCount: 6,
      accent: '#ffc845',
      secondary: '#45fff4',
    },
  ]);
  assert.equal(built.getStats().drawCalls, 6);
  for (const km of kioskMeshesBeforePavilion) {
    assert.equal(
      built.group.children.includes(km),
      true,
      'unaffected kiosk buckets should not be unnecessarily rebuilt when mounting a pavilion',
    );
  }

  // Custom pooled builder shares a single bucket across multiple mounted overlays
  registry.register('pooled-banner', (def, { geometries, materials }) => {
    const geo = geometries.get('banner-geo', () => new THREE.BoxGeometry(0.4, 2.0, 0.1));
    const mat = materials.get('trim', { color: 0xffffff, roughness: 0.45 });
    const dummy = new THREE.Object3D();
    dummy.position.set(def.x ?? 0, 1, -(def.north ?? 0));
    dummy.updateMatrix();
    return {
      id: def.id,
      instances: [{ geometry: geo, material: mat, matrix: dummy.matrix.clone(), color: def.color }],
    };
  });

  built.mount([
    { id: 'banner-1', kind: 'pooled-banner', x: 1, north: 2, color: '#112233' },
    { id: 'banner-2', kind: 'pooled-banner', x: 3, north: 4, color: '#445566' },
  ]);
  assert.equal(built.getStats().drawCalls, 7);
  assert.equal(built.getStats().overlays, 5);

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
  assert.ok(
    terraceBridges.length >= 12,
    `expected >= 12 terrace-bridge overlays, got ${terraceBridges.length}`,
  );

  const scene = new THREE.Scene();
  const built = buildExpansionOverlays(scene, overlays);
  const stats = built.getStats();

  assert.equal(stats.overlays, overlays.length);
  assert.ok(
    stats.sharedMaterials <= 4,
    `expected shared materials <= 4 across all overlays, got ${stats.sharedMaterials}`,
  );
  assert.ok(
    stats.drawCalls > 0 && stats.drawCalls <= 12,
    `expected tightly pooled draw calls <= 12 for ${overlays.length} overlays, got ${stats.drawCalls}`,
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

test('trolley-infill-station overlays build pooled instanced station decks, canopies, and stairs for both infill stops', () => {
  const infillDefs = overlays.filter((o) => o.kind === 'trolley-infill-station');
  assert.equal(infillDefs.length, 2, 'expected 2 trolley-infill-station overlays in district.json');

  const scene = new THREE.Scene();
  const built = buildExpansionOverlays(scene, infillDefs);
  const stats = built.getStats();
  assert.equal(stats.overlays, 2);
  assert.ok(stats.totalInstances >= 40, 'expected decks, canopies, lanterns, piers, and stairs');
  assert.ok(
    stats.drawCalls > 0 && stats.drawCalls <= 6,
    `expected <= 6 pooled draw calls, got ${stats.drawCalls}`,
  );
  assert.ok(
    stats.sharedMaterials <= 4,
    `expected sharedMaterials <= 4, got ${stats.sharedMaterials}`,
  );

  built.dispose();
  assert.equal(built.getStats().overlays, 0);
  assert.equal(built.getStats().drawCalls, 0);
});

test('buildExpansionOverlays pools cafe-terrace with lantern-pavilion and plaza-kiosk in <= 7 draw calls and <= 3 shared materials', () => {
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
  assert.equal(
    stats.drawCalls,
    7,
    `expected 7 pooled draw calls across all 3 overlay kinds, got ${stats.drawCalls}`,
  );
  assert.ok(stats.drawCalls <= stats.overlays * 6);
  assert.equal(stats.sharedMaterials, 3, 'cafe-terrace must reuse the 3 shared materials');
  assert.ok(stats.totalInstances > 100);

  built.dispose();
  assert.equal(built.getStats().drawCalls, 0);
  assert.equal(built.getStats().overlays, 0);
});

test('casa-hearth overlays furnish bridged upper terrace Casas using shared InstancedMesh buckets and 3 shared materials', () => {
  const hearthDefs = overlays.filter((o) => o.kind === 'casa-hearth');
  assert.equal(hearthDefs.length, 3, 'expected 3 casa-hearth overlays in shared/district.json');

  const scene = new THREE.Scene();
  const built = buildExpansionOverlays(scene, hearthDefs);
  const stats = built.getStats();
  assert.equal(stats.overlays, 3);
  assert.equal(stats.sharedMaterials, 3, 'casa-hearth must reuse the 3 shared materials');
  assert.equal(
    stats.drawCalls,
    4,
    `expected 4 pooled draw calls for casa-hearth overlays, got ${stats.drawCalls}`,
  );
  assert.equal(stats.totalInstances, 3 * 8, 'expected 8 instanced parts per casa-hearth');

  built.dispose();
  assert.equal(built.getStats().drawCalls, 0);
  assert.equal(built.getStats().overlays, 0);
});

test('all 31 expansion overlays satisfy the spot/transit/structural discovery contract and east-overlook-pavilion is localized', () => {
  assert.equal(overlays.length, 31, 'expected 31 overlays in shared/district.json');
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
