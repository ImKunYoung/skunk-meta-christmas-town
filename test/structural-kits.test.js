import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { parseGlb } from '../scripts/optimize-city-glb.js';

const rootDir = new URL('../', import.meta.url);

test('public/assets/ciudad.glb includes instanced structural archetypes for bridges, arches, plinths, and sky-bridge hangers', () => {
  const buf = readFileSync(new URL('public/assets/ciudad.glb', rootDir));
  const { gltf } = parseGlb(buf);

  const instanceCounts = new Map();
  for (const node of gltf.nodes ?? []) {
    if (node.mesh === undefined) continue;
    const meshName = gltf.meshes?.[node.mesh]?.name ?? '';
    instanceCounts.set(meshName, (instanceCounts.get(meshName) ?? 0) + 1);
  }

  const expectedMinimums = [
    ['Archetype | BridgeTruss', 13], // 5 Lantern Sky-Bridge + 8 Grand Central Clock Footbridge
    ['Archetype | BridgeBracket', 4], // 2 Lantern Sky-Bridge + 2 Grand Central Clock Footbridge
    ['Archetype | ArchCol_iron', 13], // 7 Estacion Mercado Oeste + 6 Estacion Panteon Norte
    ['Archetype | ArchCol_basalt', 4], // 4 Cenote Crystal Cave vault piers
    ['Archetype | ArchCol_indigo', 2], // 2 Mirador de las Estrellas wishing arch legs
    ['Archetype | ArchCol_bronze', 2], // 2 Lantern Sky-Bridge decorative arch legs
    ['Archetype | PierPlinth_wine', 40], // Marigold Bridge + flanking marigold aqueducts
    ['Archetype | PierPlinth_basalt', 100], // City & hillside stone aqueduct piers
    ['Archetype | SkybridgeHangerPair', 70], // 10 sky-bridges x 7 vertical hanger stations
    ['Archetype | SkybridgeRailSpan', 36], // 10 sky-bridges instanced side railing spans
  ];

  for (const [archetypeName, minInstances] of expectedMinimums) {
    const actual = instanceCounts.get(archetypeName) ?? 0;
    assert.ok(
      actual >= minInstances,
      `expected ${archetypeName} to have at least ${minInstances} instances in ciudad.glb, got ${actual}`,
    );
  }
});

test('art scripts ground arches, equip bridges with railings/trusses, and remove overlapping clock footbridge slab', () => {
  const geomSrc = readFileSync(new URL('art/coco_geom.py', rootDir), 'utf8');
  const landmarksSrc = readFileSync(new URL('art/coco_landmarks.py', rootDir), 'utf8');
  const worldSrc = readFileSync(new URL('art/coco_world.py', rootDir), 'utf8');

  assert.match(
    geomSrc,
    /def arch\(mesh, point, x, spring, rx, rz, width, depth, shade, segs=16, base=None\):/,
    'arch() must accept optional base elevation for grounded vertical legs',
  );
  assert.match(
    geomSrc,
    /self\.pier_plinths\s*=/,
    'Archetypes must register reusable pier plinth datablocks',
  );
  assert.match(
    landmarksSrc,
    /rail\(mesh, x, -7\.91, x, 37\.5, 0, lamp_color='peach', sparse=True\)/,
    'Marigold Bridge must include continuous side railings along its 45.4m span',
  );
  assert.doesNotMatch(
    landmarksSrc,
    /mesh\.box\(cx, cy, bz, hw \* 2 - 2\.0, 3\.2, 0\.42, 'iron'\)/,
    'Grand Central Clock Footbridge must not overlap its basalt deck() slab with an iron box',
  );
  assert.match(
    landmarksSrc,
    /rail\(mesh, cx - 19\.0, cy \+ sy, cx \+ 19\.0, cy \+ sy, bz, lamp_color='neon-gold', sparse=True\)/,
    'Grand Central Clock Footbridge must use posted rail() spans instead of solid bronze slabs',
  );
  assert.match(
    worldSrc,
    /skybridge_hanger_pair/,
    'High-altitude sky-bridges must spawn instanced vertical hangers',
  );
  assert.match(
    worldSrc,
    /skybridge_rail_span/,
    'High-altitude sky-bridges must spawn instanced side railings',
  );
});
