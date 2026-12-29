import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, statSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import district from '../shared/district.json' with { type: 'json' };

const buildCitySrc = readFileSync(new URL('../art/build_city.py', import.meta.url), 'utf8');
const cocoGeomSrc = readFileSync(new URL('../art/coco_geom.py', import.meta.url), 'utf8');
const dryRunScriptPath = fileURLToPath(
  new URL('../art/export_district_dry_run.py', import.meta.url),
);
const trackedArtifactPaths = [
  fileURLToPath(new URL('../art/ciudad.blend', import.meta.url)),
  fileURLToPath(new URL('../public/assets/ciudad.glb', import.meta.url)),
  fileURLToPath(new URL('../shared/district.json', import.meta.url)),
];

const ID_KEYED_TOP_LEVEL = new Set([
  'benches',
  'spots',
  'events',
  'npcs',
  'speakers',
  'alebrijes',
  'meetingScreens',
  'overlays',
]);

function deepEqual(a, b) {
  if (Object.is(a, b)) return true;
  if (typeof a !== typeof b || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i += 1) {
      if (!deepEqual(a[i], b[i])) return false;
    }
    return true;
  }
  if (typeof a === 'object') {
    const keysA = Object.keys(a);
    const keysB = Object.keys(b);
    if (keysA.length !== keysB.length) return false;
    for (const key of keysA) {
      if (!Object.hasOwn(b, key) || !deepEqual(a[key], b[key])) return false;
    }
    return true;
  }
  return false;
}

function diffIdKeyedArray(label, actualList, expectedList) {
  const diffs = [];
  const actualById = new Map(actualList.map((item) => [item.id, item]));
  const expectedById = new Map(expectedList.map((item) => [item.id, item]));

  const missing = [...expectedById.keys()].filter((id) => !actualById.has(id));
  const extra = [...actualById.keys()].filter((id) => !expectedById.has(id));
  const changed = [];

  for (const [id, expectedItem] of expectedById) {
    const actualItem = actualById.get(id);
    if (!actualItem || deepEqual(actualItem, expectedItem)) continue;
    const allFields = new Set([...Object.keys(expectedItem), ...Object.keys(actualItem)]);
    const changedFields = [...allFields].filter((f) => !deepEqual(actualItem[f], expectedItem[f]));
    changed.push(`${id} (${changedFields.join(', ')})`);
  }

  if (missing.length > 0) {
    diffs.push(`${label}: missing ${missing.length} ID(s) in art/: ${missing.join(', ')}`);
  }
  if (extra.length > 0) {
    diffs.push(`${label}: extra ${extra.length} ID(s) in art/: ${extra.join(', ')}`);
  }
  if (changed.length > 0) {
    diffs.push(`${label}: changed ${changed.length} ID(s): ${changed.join('; ')}`);
  }
  if (diffs.length === 0 && !deepEqual(actualList, expectedList)) {
    const firstIdx = actualList.findIndex((item, idx) => item.id !== expectedList[idx]?.id);
    diffs.push(
      `${label}: ordering mismatch at index ${firstIdx} (art=${actualList[firstIdx]?.id}, district=${expectedList[firstIdx]?.id})`,
    );
  }
  return diffs;
}

function diffPlainArray(label, actualList, expectedList) {
  if (deepEqual(actualList, expectedList)) return [];
  const diffs = [];
  if (actualList.length !== expectedList.length) {
    diffs.push(
      `${label}: length mismatch (art=${actualList.length}, district=${expectedList.length})`,
    );
  }
  const minLen = Math.min(actualList.length, expectedList.length);
  for (let i = 0; i < minLen; i += 1) {
    if (!deepEqual(actualList[i], expectedList[i])) {
      diffs.push(
        `${label}[${i}]: mismatch (art=${JSON.stringify(actualList[i])}, district=${JSON.stringify(expectedList[i])})`,
      );
      break;
    }
  }
  return diffs;
}

function diffTransit(actualTransit, expectedTransit) {
  const diffs = [];
  if (!actualTransit || !expectedTransit) {
    diffs.push('transit: missing transit object');
    return diffs;
  }
  diffs.push(
    ...diffIdKeyedArray(
      'transit.trolley.stations',
      actualTransit.trolley?.stations ?? [],
      expectedTransit.trolley?.stations ?? [],
    ),
  );
  diffs.push(
    ...diffIdKeyedArray(
      'transit.trolley.vehicles',
      actualTransit.trolley?.vehicles ?? [],
      expectedTransit.trolley?.vehicles ?? [],
    ),
  );
  diffs.push(
    ...diffPlainArray(
      'transit.trolley.points',
      actualTransit.trolley?.points ?? [],
      expectedTransit.trolley?.points ?? [],
    ),
  );
  diffs.push(
    ...diffIdKeyedArray(
      'transit.cablecars',
      actualTransit.cablecars ?? [],
      expectedTransit.cablecars ?? [],
    ),
  );
  return diffs;
}

function diffDistrictPayloads(actual, expected) {
  const diffs = [];
  const actualKeys = Object.keys(actual);
  const expectedKeys = Object.keys(expected);

  if (!deepEqual(actualKeys, expectedKeys)) {
    diffs.push(
      `top-level keys mismatch (art=[${actualKeys.join(', ')}], district=[${expectedKeys.join(', ')}])`,
    );
  }

  for (const key of expectedKeys) {
    if (!Object.hasOwn(actual, key)) continue;
    if (key === 'transit') {
      diffs.push(...diffTransit(actual.transit, expected.transit));
    } else if (ID_KEYED_TOP_LEVEL.has(key)) {
      diffs.push(...diffIdKeyedArray(key, actual[key], expected[key]));
    } else if (Array.isArray(expected[key]) && Array.isArray(actual[key])) {
      diffs.push(...diffPlainArray(key, actual[key], expected[key]));
    } else if (!deepEqual(actual[key], expected[key])) {
      diffs.push(`${key}: value mismatch`);
    }
  }
  return diffs;
}

function extractNavPayloadKeys(source) {
  const fnIdx = source.indexOf('def build_nav_payload(');
  assert.ok(fnIdx >= 0, 'expected def build_nav_payload(...) in art/build_city.py');
  const dictMatch = source.slice(fnIdx).match(/return\s*\{([\s\S]*?)\n {4}\}/);
  assert.ok(dictMatch, 'expected return { ... } dict in build_nav_payload() of art/build_city.py');
  const keys = [];
  for (const m of dictMatch[1].matchAll(/^\s*['"]([A-Za-z0-9_]+)['"]\s*:/gm)) {
    keys.push(m[1]);
  }
  return keys;
}

function runHeadlessExporterDryRun() {
  const pythonBin = process.env.PYTHON || 'python3';
  const stdout = execFileSync(pythonBin, [dryRunScriptPath], {
    encoding: 'utf8',
    maxBuffer: 32 * 1024 * 1024,
  });
  return JSON.parse(stdout);
}

test('art/build_city.py serializes all 18 top-level keys present in shared/district.json', () => {
  const exportedKeys = extractNavPayloadKeys(buildCitySrc);
  const districtKeys = Object.keys(district);

  assert.equal(
    exportedKeys.length,
    18,
    `expected art/build_city.py to serialize 18 top-level keys, got ${exportedKeys.length}`,
  );
  assert.deepEqual(
    exportedKeys,
    districtKeys,
    'top-level keys serialized by art/build_city.py must match shared/district.json',
  );
  assert.match(
    buildCitySrc,
    /def export\([\s\S]*?nav\s*=\s*build_nav_payload\(layout\)/,
    'export() must delegate 18-key serialization to build_nav_payload(layout)',
  );
  for (const requiredKey of ['alebrijes', 'meetingScreens', 'overlays']) {
    assert.ok(
      exportedKeys.includes(requiredKey),
      `missing "${requiredKey}" in art/build_city.py export dictionary`,
    );
  }
});

test('art/coco_geom.py Layout stores expansion metadata and supports runtime benches without static mesh instancing', () => {
  const initMatch = cocoGeomSrc.match(
    /class Layout:[\s\S]*?def __init__\(self\):([\s\S]*?)\n {4}def /,
  );
  assert.ok(initMatch, 'expected Layout.__init__ in art/coco_geom.py');
  for (const field of ['alebrijes', 'meetingScreens', 'overlays']) {
    assert.match(
      initMatch[1],
      new RegExp(`self\\.${field}\\s*=\\s*\\[\\]`),
      `Layout.__init__ must initialize self.${field} = []`,
    );
  }

  const addBenchMatch = cocoGeomSrc.match(/def add_bench\(([^)]+)\):([\s\S]*?)\n {4}def /);
  assert.ok(addBenchMatch, 'expected Layout.add_bench in art/coco_geom.py');
  assert.match(addBenchMatch[1], /runtime\s*=\s*False/, 'add_bench must default runtime=False');
  assert.match(
    addBenchMatch[2],
    /if\s+runtime\s*:[\s\S]*?['"]runtime['"]\s*\]\s*=\s*True/,
    'add_bench must only emit "runtime": True when runtime is truthy',
  );

  const placeBenchMatch = cocoGeomSrc.match(/def place_bench\(([^)]+)\):([\s\S]*?)\ndef /);
  assert.ok(placeBenchMatch, 'expected place_bench in art/coco_geom.py');
  assert.match(placeBenchMatch[1], /runtime\s*=\s*False/, 'place_bench must default runtime=False');
  assert.match(
    placeBenchMatch[2],
    /if\s+runtime\s*:[\s\S]*?layout\.add_bench\([\s\S]*?runtime\s*=\s*True[\s\S]*?\)\s*else\s*:[\s\S]*?_place_seat\([\s\S]*?layout\.block_obb\(/,
    'place_bench must bypass _place_seat and block_obb when runtime=True',
  );
});

test('headless art/build_city.py:build() matches shared/district.json across all 18 keys without writing files', () => {
  const mtimesBefore = trackedArtifactPaths.map((p) => statSync(p).mtimeMs);
  const exported = runHeadlessExporterDryRun();
  const mtimesAfter = trackedArtifactPaths.map((p) => statSync(p).mtimeMs);

  assert.deepEqual(
    mtimesAfter,
    mtimesBefore,
    'headless dry-run must not write to art/ciudad.blend, public/assets/ciudad.glb, or shared/district.json',
  );

  assert.equal(exported.spots.length, 62, 'expected 62 spots');
  assert.equal(exported.npcs.length, 85, 'expected 85 NPCs');
  assert.equal(exported.transit.trolley.stations.length, 6, 'expected 6 trolley stations');
  assert.equal(exported.walks.length, 865, 'expected 865 walkable surfaces');
  assert.equal(exported.benches.length, 197, 'expected 197 benches');
  assert.equal(exported.boxes.length, 1719, 'expected 1719 collision boxes');

  const clockBridgeBench = exported.benches.find((b) => b.id === 'station-clock-bridge-bench');
  assert.ok(clockBridgeBench, 'expected station-clock-bridge-bench');
  assert.equal(clockBridgeBench.runtime, true);
  assert.equal(clockBridgeBench.yaw, Number(Math.PI.toFixed(4)));

  const arcoBench = exported.benches.find((b) => b.id === 'casa-arco-oeste-bench');
  assert.ok(arcoBench, 'expected casa-arco-oeste-bench');
  assert.equal(arcoBench.floor, 11.9335);

  const diffs = diffDistrictPayloads(exported, district);
  assert.deepEqual(
    diffs,
    [],
    `art/build_city.py headless output diverged from shared/district.json:\n${diffs.join('\n')}`,
  );
});

test('diffDistrictPayloads reports actionable diffs for synthetic mismatches across spots, NPCs, stations, walks, benches, and boxes', () => {
  const spotMut = structuredClone(district);
  spotMut.spots = spotMut.spots.filter((s) => s.id !== 'casa-arco-w');
  const spotDiffs = diffDistrictPayloads(spotMut, district);
  assert.ok(
    spotDiffs.some((d) => d.includes('spots') && d.includes('casa-arco-w')),
    `expected actionable spot diff, got: ${spotDiffs.join('; ')}`,
  );

  const npcMut = structuredClone(district);
  npcMut.npcs = npcMut.npcs.filter((n) => n.id !== 'npc-acantilado-host');
  const npcDiffs = diffDistrictPayloads(npcMut, district);
  assert.ok(
    npcDiffs.some((d) => d.includes('npcs') && d.includes('npc-acantilado-host')),
    `expected actionable NPC diff, got: ${npcDiffs.join('; ')}`,
  );

  const stationMut = structuredClone(district);
  stationMut.transit.trolley.stations = stationMut.transit.trolley.stations.filter(
    (s) => s.id !== 'northwest',
  );
  const stationDiffs = diffDistrictPayloads(stationMut, district);
  assert.ok(
    stationDiffs.some((d) => d.includes('transit.trolley.stations') && d.includes('northwest')),
    `expected actionable trolley station diff, got: ${stationDiffs.join('; ')}`,
  );

  const walkMut = structuredClone(district);
  walkMut.walks.pop();
  const walkDiffs = diffDistrictPayloads(walkMut, district);
  assert.ok(
    walkDiffs.some((d) => d.includes('walks') && d.includes('length mismatch')),
    `expected actionable walk diff, got: ${walkDiffs.join('; ')}`,
  );

  const benchMut = structuredClone(district);
  const targetBench = benchMut.benches.find((b) => b.id === 'station-clock-bridge-bench');
  targetBench.yaw = 0.0;
  const benchDiffs = diffDistrictPayloads(benchMut, district);
  assert.ok(
    benchDiffs.some(
      (d) => d.includes('benches') && d.includes('station-clock-bridge-bench') && d.includes('yaw'),
    ),
    `expected actionable bench field diff, got: ${benchDiffs.join('; ')}`,
  );

  const boxMut = structuredClone(district);
  boxMut.boxes.push([0, 1, 0, 1, 0, 1]);
  const boxDiffs = diffDistrictPayloads(boxMut, district);
  assert.ok(
    boxDiffs.some((d) => d.includes('boxes') && d.includes('length mismatch')),
    `expected actionable collision box diff, got: ${boxDiffs.join('; ')}`,
  );
});

test('art/build_city.py automatically runs scripts/optimize-city-glb.js via Node with missing-Node error and skip flag', () => {
  assert.match(
    buildCitySrc,
    /scripts\/optimize-city-glb\.js/,
    'art/build_city.py must reference scripts/optimize-city-glb.js',
  );
  assert.match(
    buildCitySrc,
    /shutil\.which\(\s*['"]node['"]\s*\)/,
    'art/build_city.py must check for node on PATH before invoking optimizer',
  );
  assert.match(
    buildCitySrc,
    /raise\s+RuntimeError\([\s\S]*?Node\.js/,
    'art/build_city.py must raise a clear RuntimeError if Node.js is missing',
  );
  assert.match(
    buildCitySrc,
    /subprocess\.run\(/,
    'art/build_city.py must invoke scripts/optimize-city-glb.js via subprocess.run',
  );
  assert.match(
    buildCitySrc,
    /def export\([^)]*skip_optimize/,
    'export() must support an optional skip_optimize flag for offline debugging',
  );
  assert.match(
    buildCitySrc,
    /SKIP_GLB_OPTIMIZE/,
    'export() must support SKIP_GLB_OPTIMIZE env var for offline debugging',
  );
  assert.match(
    buildCitySrc,
    /--skip-optimize/,
    'CLI entrypoint must support --skip-optimize flag for offline debugging',
  );
});
