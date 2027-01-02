import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import {
  getNodeInstanceCount,
  getNodeInstanceTransforms,
  parseGlb,
} from '../scripts/optimize-city-glb.js';

const rootDir = new URL('../', import.meta.url);

test('public/assets/ciudad.glb includes instanced structural archetypes for bridges, arches, plinths, and sky-bridge hangers', () => {
  const buf = readFileSync(new URL('public/assets/ciudad.glb', rootDir));
  const { gltf } = parseGlb(buf);

  const instanceCounts = new Map();
  for (const node of gltf.nodes ?? []) {
    if (node.mesh === undefined) continue;
    const meshName = gltf.meshes?.[node.mesh]?.name ?? '';
    instanceCounts.set(
      meshName,
      (instanceCounts.get(meshName) ?? 0) + getNodeInstanceCount(gltf, node),
    );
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

test('public/assets/ciudad.glb grounds all canyon PierPlinth_basalt and PierPlinth_wine nodes at canyon floor elevation (y <= -19.95)', () => {
  const buf = readFileSync(new URL('public/assets/ciudad.glb', rootDir));
  const { gltf, bin } = parseGlb(buf);

  const plinthArchetypes = new Set([
    'Archetype | PierPlinth_basalt',
    'Archetype | PierPlinth_wine',
  ]);
  const groundedCounts = new Map([
    ['Archetype | PierPlinth_basalt', 0],
    ['Archetype | PierPlinth_wine', 0],
  ]);
  const floatingCanyonPlinths = [];

  for (const [nodeIndex, node] of (gltf.nodes ?? []).entries()) {
    if (node.mesh === undefined) continue;
    const meshName = gltf.meshes?.[node.mesh]?.name ?? '';
    if (!plinthArchetypes.has(meshName)) continue;

    const instTransforms = getNodeInstanceTransforms(gltf, bin, node);
    const placements = instTransforms ?? [node];
    for (let instIdx = 0; instIdx < placements.length; instIdx += 1) {
      const y = placements[instIdx].translation?.[1] ?? 0;
      // Deck/stage/signpost plinths placed via place_pier_plinth() sit on elevated decks (y >= 0).
      // All canyon aqueduct and hillside pier plinths (y < 0) must seat on the abyss floor at y = -20.
      if (y >= 0) continue;

      if (y <= -19.95) {
        groundedCounts.set(meshName, (groundedCounts.get(meshName) ?? 0) + 1);
      } else {
        floatingCanyonPlinths.push({ nodeIndex, instIdx, meshName, y });
      }
    }
  }

  assert.deepEqual(
    floatingCanyonPlinths,
    [],
    `expected zero floating canyon PierPlinth nodes above y = -19.95, found ${floatingCanyonPlinths.length}: ${JSON.stringify(floatingCanyonPlinths.slice(0, 10))}`,
  );
  assert.ok(
    (groundedCounts.get('Archetype | PierPlinth_wine') ?? 0) >= 50,
    `expected at least 50 grounded canyon PierPlinth_wine nodes at y <= -19.95, got ${groundedCounts.get('Archetype | PierPlinth_wine') ?? 0}`,
  );
  assert.ok(
    (groundedCounts.get('Archetype | PierPlinth_basalt') ?? 0) >= 461,
    `expected at least 461 grounded canyon PierPlinth_basalt nodes at y <= -19.95, got ${groundedCounts.get('Archetype | PierPlinth_basalt') ?? 0}`,
  );
});

test('art scripts ground arches, equip bridges with railings/trusses, and remove overlapping clock footbridge slab', () => {
  const geomSrc = readFileSync(new URL('art/coco_geom.py', rootDir), 'utf8');
  const landmarksSrc = readFileSync(new URL('art/coco_landmarks.py', rootDir), 'utf8');
  const worldSrc = readFileSync(new URL('art/coco_world.py', rootDir), 'utf8');

  assert.match(
    geomSrc,
    /def arch\(mesh, point, x, spring, rx, rz, width, depth, shade, segs=16, base=None, collide=True\):/,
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
