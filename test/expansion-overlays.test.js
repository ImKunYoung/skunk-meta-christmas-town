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
  assert.equal(overlays.length, 37, 'expected 37 expansion overlays in shared/district.json');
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

test('trolley-infill-station overlays build pooled instanced station decks, canopies, and stairs for all four infill stops', () => {
  const infillDefs = overlays.filter((o) => o.kind === 'trolley-infill-station');
  assert.equal(infillDefs.length, 4, 'expected 4 trolley-infill-station overlays in district.json');

  const scene = new THREE.Scene();
  const built = buildExpansionOverlays(scene, infillDefs);
  const stats = built.getStats();
  assert.equal(stats.overlays, 4);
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

test('casa-hearth overlays furnish bridged upper terrace and mid-tier Casas using shared InstancedMesh buckets and 3 shared materials', () => {
  const hearthDefs = overlays.filter((o) => o.kind === 'casa-hearth');
  assert.equal(hearthDefs.length, 7, 'expected 7 casa-hearth overlays in shared/district.json');

  const scene = new THREE.Scene();
  const built = buildExpansionOverlays(scene, hearthDefs);
  const stats = built.getStats();
  assert.equal(stats.overlays, 7);
  assert.equal(stats.sharedMaterials, 3, 'casa-hearth must reuse the 3 shared materials');
  assert.equal(
    stats.drawCalls,
    4,
    `expected 4 pooled draw calls for casa-hearth overlays, got ${stats.drawCalls}`,
  );
  assert.equal(stats.totalInstances, 7 * 8, 'expected 8 instanced parts per casa-hearth');

  built.dispose();
  assert.equal(built.getStats().drawCalls, 0);
  assert.equal(built.getStats().overlays, 0);
});

test('all 37 expansion overlays satisfy the spot/transit/structural discovery contract and east-overlook-pavilion is localized', () => {
  assert.equal(overlays.length, 37, 'expected 37 overlays in shared/district.json');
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
    return built.group.children.map((mesh) => {
      const items = [];
      for (let i = 0; i < mesh.count; i++) {
        mesh.getMatrixAt(i, m);
        let color = null;
        if (mesh.instanceColor) {
          mesh.getColorAt(i, c);
          color = c.getHex();
        }
        items.push({ elements: Array.from(m.elements), color });
      }
      return {
        geometryType: mesh.geometry.type,
        materialColor: mesh.material.color.getHex(),
        hasColor: mesh.instanceColor !== null,
        count: mesh.count,
        items,
      };
    });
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
    assert.equal(built.getStats().totalInstances, 16);
    const buckets = readBucketInstances(built);
    assert.equal(buckets.length, 4);
    const [pillarBucket, plinthBucket, beamBucket, lanternBucket] = buckets;
    assert.equal(pillarBucket.hasColor, false);
    assert.equal(plinthBucket.hasColor, false);
    assert.equal(beamBucket.hasColor, true);
    assert.equal(lanternBucket.hasColor, true);

    const angle0 = Math.PI / 4;
    const px0 = 10 + Math.cos(angle0) * 4;
    const pz0 = -20 + Math.sin(angle0) * 4;
    assertMatrixEqual(
      pillarBucket.items[0].elements,
      makeExpectedMatrix([px0, 3.3, pz0], [0, 0, 0], [1, 1, 1]),
      'lantern-pavilion pillar[0]',
    );
    assertMatrixEqual(
      plinthBucket.items[0].elements,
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
    assert.equal(built.getStats().totalInstances, 2);
    const [baseBucket, roofBucket] = readBucketInstances(built);
    assert.equal(baseBucket.hasColor, false);
    assert.equal(roofBucket.hasColor, true);
    assertMatrixEqual(
      baseBucket.items[0].elements,
      makeExpectedMatrix([5, 1.45, -12], [0, yaw, 0], [1, 1, 1]),
      'plaza-kiosk base',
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
    assert.equal(built.getStats().totalInstances, 22);
    const buckets = readBucketInstances(built);
    assert.equal(buckets.length, 5);
    const [pillarBucket, plinthBucket, beamBucket, lanternBucket, tableBucket] = buckets;
    assert.equal(pillarBucket.count, 4);
    assert.equal(plinthBucket.count, 6); // 4 corner plinths + 2 table pedestals
    assert.equal(beamBucket.count, 4);
    assert.equal(lanternBucket.count, 6);
    assert.equal(tableBucket.count, 2);
    assert.equal(pillarBucket.hasColor, false);
    assert.equal(plinthBucket.hasColor, false);

    const cosY = Math.cos(yaw);
    const sinY = Math.sin(yaw);
    const toWorld = (lx, lz) => [-8 + lx * cosY + lz * sinY, -30 - lx * sinY + lz * cosY];
    const [c0x, c0z] = toWorld(-width * 0.5, -depth * 0.5);

    assertMatrixEqual(
      pillarBucket.items[0].elements,
      makeExpectedMatrix([c0x, 3.5, c0z], [0, yaw, 0], [0.85, 0.84, 0.85]),
      'cafe-terrace corner pillar[0]',
    );
    assertMatrixEqual(
      plinthBucket.items[0].elements,
      makeExpectedMatrix([c0x, 2.18, c0z], [0, yaw, 0], [0.62, 0.9, 0.62]),
      'cafe-terrace rotated corner plinth[0]',
    );
    const [t0x, t0z] = toWorld(-width * 0.24, 0);
    assertMatrixEqual(
      tableBucket.items[0].elements,
      makeExpectedMatrix([t0x, 2.78, t0z], [0, yaw, 0], [1, 1, 1]),
      'cafe-terrace table[0]',
    );
    assert.equal(tableBucket.items[0].color, 0xffc845);
    assert.equal(tableBucket.items[1].color, 0x45fff4);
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
    assert.equal(trimBucket.count, 2);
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
    assert.equal(buckets.length, 4);
    const [stoneBoxBucket, trimBoxBucket, pillarBucket, lanternBucket] = buckets;
    assert.equal(stoneBoxBucket.hasColor, false);
    assert.equal(pillarBucket.hasColor, false);
    assert.equal(trimBoxBucket.hasColor, true);
    assert.equal(lanternBucket.hasColor, true);
    assert.equal(pillarBucket.count, 12);
    assert.equal(lanternBucket.count, 6);
    assertMatrixEqual(
      stoneBoxBucket.items[0].elements,
      makeExpectedMatrix([4, 5.78, -3], [0, 0, 0], [8, 0.44, 6]),
      'trolley-infill-station deck',
    );
    const pitchX = Math.atan2(3, 4);
    assertMatrixEqual(
      stoneBoxBucket.items[3].elements,
      makeExpectedMatrix([10, 1.34, -3], [0, 0, pitchX], [5, 0.3, 2]),
      'trolley-infill-station x-flight',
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
    assert.equal(built.getStats().totalInstances, 8);
    const buckets = readBucketInstances(built);
    assert.equal(buckets.length, 4);
    const [plinthBucket, pillarBucket, beamBucket, lanternBucket] = buckets;
    assert.equal(plinthBucket.hasColor, false);
    assert.equal(pillarBucket.hasColor, false);
    assert.equal(beamBucket.hasColor, true);
    assert.equal(lanternBucket.hasColor, true);
    assertMatrixEqual(
      plinthBucket.items[0].elements,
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
