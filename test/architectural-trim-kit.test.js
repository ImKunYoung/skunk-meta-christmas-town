import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { parseGlb } from '../scripts/optimize-city-glb.js';

const rootDir = new URL('../', import.meta.url);
const cocoGeomSrc = readFileSync(new URL('art/coco_geom.py', rootDir), 'utf8');
const cocoLandmarksSrc = readFileSync(new URL('art/coco_landmarks.py', rootDir), 'utf8');
const cocoWorldSrc = readFileSync(new URL('art/coco_world.py', rootDir), 'utf8');

function loadCiudadGltf() {
  const buf = readFileSync(new URL('public/assets/ciudad.glb', rootDir));
  return parseGlb(buf).gltf;
}

function getMeshBounds(gltf, mesh) {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  let totalVerts = 0;
  let totalTris = 0;
  for (const prim of mesh.primitives ?? []) {
    const posAcc = gltf.accessors[prim.attributes.POSITION];
    const idxAcc = gltf.accessors[prim.indices];
    totalVerts += posAcc?.count ?? 0;
    totalTris += (idxAcc?.count ?? 0) / 3;
    if (posAcc?.min && posAcc?.max) {
      for (let i = 0; i < 3; i++) {
        if (posAcc.min[i] < min[i]) min[i] = posAcc.min[i];
        if (posAcc.max[i] > max[i]) max[i] = posAcc.max[i];
      }
    }
  }
  return {
    totalVerts,
    totalTris,
    size: [max[0] - min[0], max[1] - min[1], max[2] - min[2]],
  };
}

test('ciudad.glb preserves instanced Corbel, RailPost_*, and RailRun* archetypes with non-collapsed geometry', () => {
  const gltf = loadCiudadGltf();
  const meshInstanceCounts = new Map();
  for (const node of gltf.nodes ?? []) {
    if (node.mesh !== undefined) {
      meshInstanceCounts.set(node.mesh, (meshInstanceCounts.get(node.mesh) ?? 0) + 1);
    }
  }

  const corbelIdx = gltf.meshes.findIndex((m) => m.name === 'Archetype | Corbel');
  assert.ok(corbelIdx >= 0, 'expected instanced Archetype | Corbel mesh in ciudad.glb');
  const corbelBounds = getMeshBounds(gltf, gltf.meshes[corbelIdx]);
  assert.ok(
    corbelBounds.totalTris >= 24,
    `expected Archetype | Corbel to have >= 24 triangles (flange + backplate + brace), got ${corbelBounds.totalTris}`,
  );
  for (let axis = 0; axis < 3; axis++) {
    assert.ok(
      corbelBounds.size[axis] >= 0.07,
      `expected Archetype | Corbel axis ${axis} extent >= 0.07m, got ${corbelBounds.size[axis]}`,
    );
  }
  const corbelInstances = meshInstanceCounts.get(corbelIdx) ?? 0;
  assert.ok(
    corbelInstances >= 80,
    `expected >= 80 instanced corbel placements across balconies, station, and awnings, got ${corbelInstances}`,
  );

  const railPosts = gltf.meshes
    .map((m, idx) => ({ m, idx }))
    .filter(({ m }) => m.name?.startsWith('Archetype | RailPost_'));
  assert.ok(railPosts.length >= 2, `expected RailPost_* archetypes, found ${railPosts.length}`);
  for (const { m } of railPosts) {
    const b = getMeshBounds(gltf, m);
    assert.ok(
      b.totalTris >= 30,
      `expected ${m.name} to include stepped plinth + shaft (>= 30 tris), got ${b.totalTris}`,
    );
    assert.ok(
      b.size[0] >= 0.25 && b.size[2] >= 0.25,
      `expected ${m.name} footprint >= 0.25m for grounded plinth, got ${b.size.join('x')}`,
    );
  }

  const railRuns = gltf.meshes
    .map((m, idx) => ({ m, idx }))
    .filter(({ m }) => m.name?.startsWith('Archetype | RailRun'));
  assert.ok(railRuns.length >= 5, `expected RailRun* archetypes, found ${railRuns.length}`);
  for (const { m } of railRuns) {
    const b = getMeshBounds(gltf, m);
    assert.ok(
      b.totalTris >= 70,
      `expected ${m.name} to include plinths and intermediate balusters (>= 70 tris), got ${b.totalTris}`,
    );
  }
});

test('all 10 vertical support families invoke shared column_plinth() helper across art modules', () => {
  assert.match(cocoGeomSrc, /def column_plinth\(/);
  assert.match(cocoGeomSrc, /def aqueduct\([\s\S]*?column_plinth\(/);
  assert.match(cocoGeomSrc, /def _add_market_stall_parts\([\s\S]*?column_plinth\(/);

  assert.match(cocoLandmarksSrc, /def market_stall\([\s\S]*?column_plinth\(/);
  assert.match(cocoLandmarksSrc, /def lantern_balcony\([\s\S]*?column_plinth\(/);
  assert.match(cocoLandmarksSrc, /def gallery_balcony\([\s\S]*?column_plinth\(/);
  assert.match(
    cocoLandmarksSrc,
    /def grand_central_station\([\s\S]*?column_plinth\([\s\S]*?column_plinth\(/,
  );
  assert.match(cocoLandmarksSrc, /def candlelit_panteon\([\s\S]*?column_plinth\(/);

  assert.match(cocoWorldSrc, /def winding_alley\([\s\S]*?column_plinth\([\s\S]*?column_plinth\(/);
  assert.match(cocoWorldSrc, /def hillside\([\s\S]*?column_plinth\(/);
  assert.match(cocoWorldSrc, /Plaza Fit Gym[\s\S]*?column_plinth\(/);
  assert.match(
    cocoWorldSrc,
    /def build_transit_network\([\s\S]*?column_plinth\([\s\S]*?column_plinth\(/,
  );
});

test('slab(), deck(), Juliet balconies, station galleries, and awnings include fascia, corbels, and open balusters', () => {
  assert.match(cocoGeomSrc, /def slab\([^)]*fascia\s*=\s*True[^)]*beams\s*=\s*False/);
  assert.match(cocoGeomSrc, /def deck\([^)]*fascia\s*=\s*True[^)]*beams\s*=\s*False/);
  assert.match(cocoGeomSrc, /def build_corbel_datablock\(/);
  assert.match(cocoGeomSrc, /def place_corbel\(/);
  assert.match(cocoGeomSrc, /_add_corbel_parts\(m, cx_c, -d \/ 2, tz/);
  assert.doesNotMatch(
    cocoGeomSrc,
    /m\.box\(0,\s*-d \/ 2 - 0\.82,\s*tz \+ 0\.56,\s*w \* 0\.64,\s*0\.07,\s*0\.82,\s*'iron'\)/,
    'solid Juliet balcony iron box should be replaced with open baluster railing',
  );
  assert.doesNotMatch(
    cocoLandmarksSrc,
    /mesh\.box\(cx \+ side \* \(hw - 3\.0\),\s*ry \+ 2\.75,\s*gz \+ 0\.52,\s*0\.12,\s*5\.4,\s*0\.9,\s*'bronze'\)/,
    'solid station gallery bronze slab should be replaced with open baluster railing',
  );
  assert.match(cocoLandmarksSrc, /def supermarket\([\s\S]*?place_corbel\(/);
  assert.match(cocoLandmarksSrc, /def bespoke_cafe\([\s\S]*?place_corbel\(/);
});
