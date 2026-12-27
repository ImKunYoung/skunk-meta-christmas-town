import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
import district from '../shared/district.json' with { type: 'json' };
import { meetingScreens, overlays } from '../shared/navigation.js';
import { getTrolleySpecs, normalizeTrolleySpecs } from '../shared/transit.js';
import {
  buildExpansionOverlays,
  createExpansionOverlayRegistry,
} from '../src/expansion-overlays.js';
import '../src/i18n.js';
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

test('shared/district.json provides meetingScreens and sample expansion overlay metadata', () => {
  assert.ok(meetingScreens.length >= 2, 'expected meetingScreens in shared/district.json');
  assert.ok(overlays.length >= 1, 'expected at least one sample overlay in shared/district.json');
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
