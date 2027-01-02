import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { getNodeInstanceCount, parseGlb } from '../scripts/optimize-city-glb.js';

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
      meshInstanceCounts.set(
        node.mesh,
        (meshInstanceCounts.get(node.mesh) ?? 0) + getNodeInstanceCount(gltf, node),
      );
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

test('Marigold Bridge piers, Teleferico gantries, station sign portals, alley foundations, and Fiesta Concert Stage reuse instanced plinth, corbel, and rail archetypes', () => {
  assert.match(cocoGeomSrc, /def place_pier_plinth\(/);

  // 1. Alley house foundations
  assert.match(
    cocoWorldSrc,
    /mesh\.box\(hx,\s*hy,\s*\(emz - 0\.70 - 20\.0\) \* 0\.5,\s*2\.2,\s*2\.2,[\s\S]*?place_pier_plinth\(mesh,\s*hx,\s*hy,\s*-20\.0,\s*2\.2,\s*2\.2[\s\S]*?place_corbel\(/,
    'winding alley house foundations must spawn instanced PierPlinth_basalt and underside Corbel brackets',
  );

  // 2. Estacion Mirador Este and Estacion Panteon Norte sign portals
  assert.match(
    cocoWorldSrc,
    /ESTACION ESTE[\s\S]*?place_pier_plinth\(mesh,\s*px_sign,\s*224\.16,\s*8\.1[\s\S]*?place_corbel\(/,
    'Estacion Mirador Este sign portal must use instanced PierPlinth_basalt and Corbel brackets',
  );
  assert.match(
    cocoWorldSrc,
    /ESTACION NORTE[\s\S]*?place_pier_plinth\(mesh,\s*76\.36,\s*py_sign,\s*11\.7[\s\S]*?place_corbel\(/,
    'Estacion Panteon Norte sign portal must use instanced PierPlinth_basalt and Corbel brackets',
  );
  assert.doesNotMatch(
    cocoWorldSrc,
    /mesh\.box\(px_sign,\s*224\.16,\s*8\.1 \+ 0\.24,\s*0\.48,\s*0\.48,\s*0\.48,\s*'bronze'\)/,
    'Estacion Mirador Este sign portal must replace bare 0.48m bronze base cubes',
  );
  assert.doesNotMatch(
    cocoWorldSrc,
    /mesh\.box\(76\.36,\s*py_sign,\s*11\.7 \+ 0\.24,\s*0\.48,\s*0\.48,\s*0\.48,\s*'bronze'\)/,
    'Estacion Panteon Norte sign portal must replace bare 0.48m bronze base cubes',
  );

  // 3. Marigold Bridge arch piers
  assert.match(
    cocoWorldSrc,
    /mesh\.box\(px,\s*12\.0,\s*\(shaft_bot \+ shaft_top\) \* 0\.5,\s*2\.4,\s*4\.4,[\s\S]*?place_pier_plinth\(mesh,\s*px,\s*12\.0,\s*-20\.0,\s*2\.4,\s*4\.4[\s\S]*?place_corbel\(/,
    'Marigold Bridge arch piers must spawn instanced PierPlinth_basalt bases and cap Corbel brackets',
  );

  // 4. Teleferico passenger boarding portal gantries
  assert.match(
    cocoWorldSrc,
    /pylon\['kind'\] == 'portal'[\s\S]*?place_pier_plinth\(mesh,\s*lx,\s*ly,\s*z_base[\s\S]*?place_corbel\(/,
    'Teleferico boarding gantries must use instanced PierPlinth_basalt bases and crossbeam Corbel braces',
  );
  assert.doesNotMatch(
    cocoWorldSrc,
    /mesh\.box\(px \+ side,\s*py,\s*z_base \+ 0\.35,\s*0\.72,\s*0\.72,\s*0\.70,\s*'bronze'\)/,
    'Teleferico boarding gantries must replace bare 0.72m bronze base cubes',
  );

  // 5. Fiesta Concert Stage arch spring plinths and rear/side guardrails
  assert.match(
    cocoLandmarksSrc,
    /def fiesta_concert_stage\([\s\S]*?place_pier_plinth\(mesh,\s*cx \+ side \* 8\.025,\s*cy \+ 13\.0,\s*stage_z[\s\S]*?rail\(mesh,\s*cx - 7\.85,\s*cy \+ 16\.35,\s*cx \+ 7\.85,\s*cy \+ 16\.35,\s*stage_z,\s*lamp_color='fuchsia',\s*sparse=True\)/,
    'Fiesta Concert Stage must spawn instanced arch spring plinths and visible fuchsia rear guardrail',
  );

  // Verify increased instanced archetype counts in exported ciudad.glb
  const gltf = loadCiudadGltf();
  const instanceCounts = new Map();
  for (const node of gltf.nodes ?? []) {
    if (node.mesh === undefined) continue;
    const meshName = gltf.meshes?.[node.mesh]?.name ?? '';
    instanceCounts.set(
      meshName,
      (instanceCounts.get(meshName) ?? 0) + getNodeInstanceCount(gltf, node),
    );
  }
  assert.ok(
    (instanceCounts.get('Archetype | PierPlinth_basalt') ?? 0) >= 460,
    `expected >= 460 Archetype | PierPlinth_basalt instances, got ${instanceCounts.get('Archetype | PierPlinth_basalt') ?? 0}`,
  );
  assert.ok(
    (instanceCounts.get('Archetype | PierPlinth_wine') ?? 0) >= 52,
    `expected >= 52 Archetype | PierPlinth_wine instances, got ${instanceCounts.get('Archetype | PierPlinth_wine') ?? 0}`,
  );
  assert.ok(
    (instanceCounts.get('Archetype | Corbel') ?? 0) >= 340,
    `expected >= 340 Archetype | Corbel instances, got ${instanceCounts.get('Archetype | Corbel') ?? 0}`,
  );
  assert.ok(
    (instanceCounts.get('Archetype | RailRun8_fuchsia') ?? 0) >= 31,
    `expected >= 31 Archetype | RailRun8_fuchsia instances, got ${instanceCounts.get('Archetype | RailRun8_fuchsia') ?? 0}`,
  );
  assert.ok(
    (instanceCounts.get('Archetype | RailRun2_fuchsia') ?? 0) >= 12,
    `expected >= 12 Archetype | RailRun2_fuchsia instances, got ${instanceCounts.get('Archetype | RailRun2_fuchsia') ?? 0}`,
  );
});

test('landmark interiors anchor ceiling pendants with inline iron rods and fiesta_concert_stage grounds sign and bunting spans', () => {
  // 1. All 6 landmark builders connect interior pendants/chandeliers to ceiling slabs with inline iron box rods
  assert.match(
    cocoLandmarksSrc,
    /def arrival\([\s\S]*?mesh\.box\(x,\s*cy,\s*story - 0\.29,\s*0\.06,\s*0\.06,\s*0\.34,\s*'iron'\)\s*\n\s*mesh\.drum\(x,\s*cy,\s*story - 0\.56,/,
    'arrival checkpoint pendants must hang from inline iron ceiling rods',
  );
  assert.match(
    cocoLandmarksSrc,
    /def district\([\s\S]*?mesh\.box\(px \+ s \* 3\.2,\s*py,\s*pz \+ 4\.60,\s*0\.08,\s*0\.08,\s*0\.70,\s*'iron'\)\s*\n\s*mesh\.drum\(px \+ s \* 3\.2,\s*py,\s*pz \+ 4\.15,[\s\S]*?mesh\.box\(px,\s*py,\s*pz \+ 4\.615,\s*0\.10,\s*0\.10,\s*0\.67,\s*'iron'\)\s*\n\s*mesh\.drum\(px,\s*py,\s*pz \+ 4\.15,/,
    'district Palacio chandeliers must hang from inline iron ceiling rods',
  );
  assert.match(
    cocoLandmarksSrc,
    /def upper_district\([\s\S]*?mesh\.box\(a,\s*tc_y,\s*crest \+ 2\.64,\s*0\.06,\s*0\.06,\s*0\.42,\s*'iron'\)\s*\n\s*mesh\.drum\(a,\s*tc_y,\s*crest \+ 2\.35,/,
    'upper_district Crown Tower pendants must hang from inline iron ceiling rods',
  );
  assert.match(
    cocoLandmarksSrc,
    /def meeting_center\([\s\S]*?mesh\.box\(\*pt\(cu,\s*0\.6,\s*z \+ h - 0\.435\),\s*0\.08,\s*0\.08,\s*0\.63,\s*'iron',\s*angle\)\s*\n\s*mesh\.drum\(\*pt\(cu,\s*0\.6,\s*z \+ h - 0\.85\),/,
    'meeting_center chandeliers must hang from inline iron ceiling rods',
  );
  assert.match(
    cocoLandmarksSrc,
    /def bespoke_cafe\([\s\S]*?mesh\.box\(\*pt\(lu,\s*0\.2,\s*z \+ h - 0\.46\),\s*0\.06,\s*0\.06,\s*0\.68,\s*'iron',\s*angle\)\s*\n\s*mesh\.drum\(\*pt\(lu,\s*0\.2,\s*z \+ h - 0\.9\),/,
    'bespoke_cafe pendants must hang from inline iron ceiling rods',
  );
  assert.match(
    cocoLandmarksSrc,
    /def candlelit_panteon\([\s\S]*?mesh\.box\(mx,\s*my,\s*mz \+ 6\.02,\s*0\.10,\s*0\.10,\s*0\.78,\s*'iron'\)\s*\n\s*mesh\.drum\(mx,\s*my,\s*mz \+ 5\.5,/,
    'candlelit_panteon mausoleum chandelier must hang from an inline iron ceiling rod',
  );

  // 2. bunting() supports optional end_z while preserving its original positional signature
  assert.match(
    cocoGeomSrc,
    /def bunting\(mesh,\s*x0,\s*y0,\s*x1,\s*y1,\s*z,\s*sway=0\.9,\s*end_z=None\):/,
    'bunting() must preserve its original signature with optional end_z=None',
  );

  // 3. fiesta_concert_stage mounts FIESTA DE LA MUSICA flush on an arch-mounted dark-iron backing bar
  assert.match(
    cocoLandmarksSrc,
    /def fiesta_concert_stage\([\s\S]*?mesh\.box\(cx,\s*cy \+ 11\.12,\s*z \+ 8\.58,\s*7\.2,\s*0\.22,\s*0\.68,\s*'iron'\)[\s\S]*?sign\(collection,\s*materials,\s*'FIESTA DE LA MUSICA',\s*cx,\s*cy \+ 11\.0,\s*z \+ 8\.36,\s*0\.65,\s*'neon-gold'\)/,
    'FIESTA DE LA MUSICA must mount flush against a dark-iron arch backing bar',
  );
  assert.doesNotMatch(
    cocoLandmarksSrc,
    /sign\(collection,\s*materials,\s*'FIESTA DE LA MUSICA',\s*cx,\s*cy \+ 10\.9,/,
    'floating FIESTA DE LA MUSICA sign offset at cy + 10.9 must be removed',
  );

  // 4. fiesta_concert_stage re-anchors both bunting strings to stage arch piers, cantina pergola, and east gazebo
  assert.match(
    cocoLandmarksSrc,
    /def fiesta_concert_stage\([\s\S]*?bunting\(mesh,\s*cx \+ 7\.0,\s*cy \+ 11\.15,\s*cx - 16\.8,\s*cy - 9\.6,\s*z \+ 5\.0,\s*0\.38,\s*end_z=z \+ 3\.32\)\s*\n\s*bunting\(mesh,\s*cx - 7\.2,\s*cy \+ 11\.15,\s*cx \+ 14\.38,\s*cy - 12\.5,\s*z \+ 4\.8,\s*0\.30,\s*end_z=z \+ 3\.22\)/,
    'fiesta_concert_stage bunting spans must terminate on stage arch piers, cantina pergola roof, and east gazebo roof',
  );
  assert.doesNotMatch(
    cocoLandmarksSrc,
    /bunting\(mesh,\s*cx - 18,\s*cy \+ 2,\s*cx \+ 18,\s*cy \+ 2,/,
    'midair 36m fiesta bunting span at cy + 2 must be removed',
  );
  assert.doesNotMatch(
    cocoLandmarksSrc,
    /bunting\(mesh,\s*cx - 18,\s*cy - 8,\s*cx \+ 18,\s*cy - 8,/,
    'midair 36m fiesta bunting span at cy - 8 must be removed',
  );
});

test('grand_central_station uses a Y-extruded clock bezel, grounded stained-glass window frames, and corbel-braced west sign cornice', () => {
  const stationStart = cocoLandmarksSrc.indexOf('def grand_central_station(');
  const stationEnd = cocoLandmarksSrc.indexOf('def supermarket(', stationStart);
  assert.ok(
    stationStart >= 0 && stationEnd > stationStart,
    'expected grand_central_station definition',
  );
  const stationSrc = cocoLandmarksSrc.slice(stationStart, stationEnd);

  // 1. Bridge clock uses a 12-sided Y-extruded prism bezel clear of the south railing, plus mounting struts
  assert.doesNotMatch(
    stationSrc,
    /mesh\.drum\(cx,\s*cy - 1\.85,\s*bz \+ 0\.8,/,
    'vertical Z-extruded mesh.drum clock bezel must be replaced with a Y-extruded prism',
  );
  assert.match(
    stationSrc,
    /clock_front\s*=\s*\[[\s\S]*?cy - 2\.07[\s\S]*?\]\s*\n\s*clock_back\s*=\s*\[[\s\S]*?cy - 1\.72[\s\S]*?\]\s*\n\s*mesh\.prism\(clock_front,\s*clock_back,\s*'bronze',\s*smooth_sides=True\)/,
    'bridge clock bezel must extrude along Y from cy - 2.07 to cy - 1.72 with mesh.prism',
  );
  assert.match(
    stationSrc,
    /for sx in \(-0\.72,\s*0\.72\):\s*\n\s*mesh\.box\(cx \+ sx,\s*cy - 1\.65,\s*bz - 0\.10,\s*0\.16,\s*0\.24,\s*0\.12,\s*'bronze'\)/,
    'bridge clock bezel must anchor back to the bridge fascia with two horizontal bronze mounting struts',
  );
  assert.match(
    stationSrc,
    /mesh\.gem\(cx,\s*cy - 2\.08,\s*bz \+ 0\.8,\s*1\.25,\s*0\.14,\s*1\.25,\s*'cream',\s*12,\s*4\)/,
    'clock dial must sit at cy - 2.08 with ry = 0.14 inside the Y-extruded bezel',
  );
  assert.match(
    stationSrc,
    /mesh\.box\(cx,\s*cy - 2\.25,\s*bz \+ 1\.05,[\s\S]*?mesh\.box\(cx \+ 0\.32,\s*cy - 2\.25,\s*bz \+ 0\.8,/,
    'both clock hands must be shifted forward to cy - 2.25',
  );

  // 2. All seven non-portal stained-glass windows are framed by basalt sill, jamb piers, header lintel, and spandrel wall
  assert.match(
    stationSrc,
    /mesh\.box\(wx,\s*wy,\s*z \+ 4\.45,\s*0\.50,\s*6\.8,\s*0\.50,\s*'basalt'\)/,
    'stained-glass window bays must include a 0.50m basalt sill closing the gap above the lower wall',
  );
  assert.match(
    stationSrc,
    /for dy in \(-2\.85,\s*2\.85\):\s*\n\s*mesh\.box\(wx,\s*wy \+ dy,\s*z \+ 6\.8,\s*0\.42,\s*1\.10,\s*4\.2,\s*'basalt'\)/,
    'stained-glass window bays must include flanking 1.10m basalt jamb piers at wy +/- 2.85',
  );
  assert.match(
    stationSrc,
    /mesh\.box\(wx,\s*wy,\s*z \+ 9\.15,\s*0\.50,\s*6\.8,\s*0\.50,\s*'basalt'\)/,
    'stained-glass window bays must include a basalt header lintel from z + 8.9 to z + 9.4',
  );
  assert.match(
    stationSrc,
    /mesh\.box\(wx,\s*wy,\s*z \+ 10\.7,\s*0\.42,\s*6\.8,\s*2\.6,\s*'basalt'\)/,
    'stained-glass window bays must include an upper basalt spandrel wall from z + 9.4 to z + 12.0',
  );

  // 3. West sign cornice seats inward into the west iron columns and is braced by three instanced corbels
  assert.doesNotMatch(
    stationSrc,
    /mesh\.box\(cx - hw - 0\.12,\s*cy,\s*z \+ 9\.95,\s*0\.34,\s*11\.4,\s*1\.35,\s*'basalt'\)/,
    'floating 0.34m-deep west sign cornice must be deepened inward to seat into the columns',
  );
  assert.match(
    stationSrc,
    /mesh\.box\(cx - hw \+ 0\.06,\s*cy,\s*z \+ 9\.95,\s*0\.70,\s*11\.4,\s*1\.35,\s*'basalt'\)/,
    'west sign cornice must span inward to x = cx - hw + 0.06 with 0.70m depth',
  );
  assert.match(
    stationSrc,
    /for sy in \(-5\.5,\s*0\.0,\s*5\.5\):\s*\n\s*place_corbel\(mesh,\s*cx - hw \+ 0\.28,\s*cy \+ sy,\s*z \+ 9\.28,\s*angle=-pi \/ 2,/,
    'west sign cornice must be braced by three instanced place_corbel brackets along the west column face',
  );

  // 4. Exported ciudad.glb reflects the 3 added instanced corbel nodes
  const gltf = loadCiudadGltf();
  const corbelIdx = gltf.meshes.findIndex((m) => m.name === 'Archetype | Corbel');
  assert.ok(corbelIdx >= 0, 'expected Archetype | Corbel mesh in ciudad.glb');
  const corbelInstances = (gltf.nodes ?? [])
    .filter((n) => n.mesh === corbelIdx)
    .reduce((sum, n) => sum + getNodeInstanceCount(gltf, n), 0);
  assert.ok(
    corbelInstances >= 354,
    `expected >= 354 Archetype | Corbel instances including 3 station west cornice corbels, got ${corbelInstances}`,
  );
});
