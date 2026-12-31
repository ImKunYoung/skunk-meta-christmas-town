import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, statSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import district from '../shared/district.json' with { type: 'json' };
import { allTransitPlatforms } from '../shared/navigation.js';
import {
  deriveOverlayColliders,
  OVERLAY_COLLIDER_KINDS,
  validateOverlayDiscovery,
} from '../shared/overlay-colliders.js';
import { createExpansionOverlayRegistry } from '../src/expansion-overlays.js';
import { countOverlaysByKind, getOverlaysByKind, worldCounts } from './helpers/world-manifest.js';

const buildCitySrc = readFileSync(new URL('../art/build_city.py', import.meta.url), 'utf8');
const cocoGeomSrc = readFileSync(new URL('../art/coco_geom.py', import.meta.url), 'utf8');
const cocoLandmarksSrc = readFileSync(new URL('../art/coco_landmarks.py', import.meta.url), 'utf8');
const cocoWorldSrc = readFileSync(new URL('../art/coco_world.py', import.meta.url), 'utf8');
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

function parsePythonLiteral(source, startIndex) {
  let i = startIndex;
  const len = source.length;

  function skipWhitespaceAndComments() {
    while (i < len) {
      const ch = source[i];
      if (ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n') {
        i += 1;
      } else if (ch === '#') {
        while (i < len && source[i] !== '\n') i += 1;
      } else {
        break;
      }
    }
  }

  function parseString() {
    const quote = source[i];
    i += 1;
    let out = '';
    while (i < len) {
      const ch = source[i];
      if (ch === '\\') {
        i += 1;
        const esc = source[i];
        if (esc === 'n') out += '\n';
        else if (esc === 't') out += '\t';
        else if (esc === 'r') out += '\r';
        else if (esc === '\\' || esc === "'" || esc === '"') out += esc;
        else out += esc;
        i += 1;
      } else if (ch === quote) {
        i += 1;
        return out;
      } else {
        out += ch;
        i += 1;
      }
    }
    throw new Error('Unterminated Python string literal');
  }

  function parseNumber() {
    const start = i;
    if (source[i] === '-') i += 1;
    if (source[i] === '0' && (source[i + 1] === 'x' || source[i + 1] === 'X')) {
      i += 2;
      while (i < len && /[0-9a-fA-F_]/.test(source[i])) i += 1;
      return Number.parseInt(source.slice(start, i).replaceAll('_', ''), 16);
    }
    while (i < len && /[0-9_]/.test(source[i])) i += 1;
    if (source[i] === '.') {
      i += 1;
      while (i < len && /[0-9_]/.test(source[i])) i += 1;
    }
    return Number(source.slice(start, i).replaceAll('_', ''));
  }

  function parseSequence(closeChar) {
    i += 1;
    const items = [];
    skipWhitespaceAndComments();
    while (i < len && source[i] !== closeChar) {
      items.push(parseValue());
      skipWhitespaceAndComments();
      if (source[i] === ',') {
        i += 1;
        skipWhitespaceAndComments();
      } else {
        break;
      }
    }
    if (source[i] !== closeChar) {
      throw new Error(`Expected '${closeChar}' at offset ${i}`);
    }
    i += 1;
    return items;
  }

  function parseDict() {
    i += 1;
    const entries = [];
    skipWhitespaceAndComments();
    while (i < len && source[i] !== '}') {
      const key = parseValue();
      skipWhitespaceAndComments();
      if (source[i] !== ':') {
        throw new Error(`Expected ':' at offset ${i}`);
      }
      i += 1;
      const val = parseValue();
      entries.push([key, val]);
      skipWhitespaceAndComments();
      if (source[i] === ',') {
        i += 1;
        skipWhitespaceAndComments();
      } else {
        break;
      }
    }
    if (source[i] !== '}') {
      throw new Error(`Expected '}' at offset ${i}`);
    }
    i += 1;
    if (entries.every(([k]) => typeof k === 'string')) {
      return Object.fromEntries(entries);
    }
    return entries;
  }

  function parseValue() {
    skipWhitespaceAndComments();
    const ch = source[i];
    if (ch === "'" || ch === '"') return parseString();
    if (ch === '[') return parseSequence(']');
    if (ch === '(') return parseSequence(')');
    if (ch === '{') return parseDict();
    if (ch === '-' || (ch >= '0' && ch <= '9')) return parseNumber();
    if (source.startsWith('True', i)) {
      i += 4;
      return true;
    }
    if (source.startsWith('False', i)) {
      i += 5;
      return false;
    }
    if (source.startsWith('None', i)) {
      i += 4;
      return null;
    }
    throw new Error(`Unexpected token at offset ${i}: ${source.slice(i, i + 24)}`);
  }

  return parseValue();
}

function extractAssignedLiteral(source, name) {
  const match = source.match(new RegExp(`^${name}\\s*=\\s*`, 'm'));
  assert.ok(match, `expected top-level assignment "${name} =" in Python source`);
  return parsePythonLiteral(source, match.index + match[0].length);
}

test('art/build_city.py serializes all 20 top-level keys present in shared/district.json', () => {
  const exportedKeys = extractNavPayloadKeys(buildCitySrc);
  const districtKeys = Object.keys(district);

  assert.equal(
    exportedKeys.length,
    20,
    `expected art/build_city.py to serialize 20 top-level keys, got ${exportedKeys.length}`,
  );
  assert.deepEqual(
    exportedKeys,
    districtKeys,
    'top-level keys serialized by art/build_city.py must match shared/district.json',
  );
  assert.match(
    buildCitySrc,
    /def export\([\s\S]*?nav\s*=\s*build_nav_payload\(layout\)/,
    'export() must delegate 20-key serialization to build_nav_payload(layout)',
  );
  for (const requiredKey of [
    'alebrijes',
    'meetingScreens',
    'overlays',
    'gothicModules',
    'wizardingModules',
  ]) {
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

  assert.equal(exported.spots.length, worldCounts.spots, `expected ${worldCounts.spots} spots`);
  assert.equal(exported.npcs.length, worldCounts.npcs, `expected ${worldCounts.npcs} NPCs`);
  assert.equal(
    exported.transit.trolley.stations.length,
    worldCounts.trolleyStations,
    `expected ${worldCounts.trolleyStations} trolley stations`,
  );
  assert.equal(
    exported.walks.length,
    worldCounts.walks,
    `expected ${worldCounts.walks} walkable surfaces`,
  );
  assert.equal(
    exported.benches.length,
    worldCounts.benches,
    `expected ${worldCounts.benches} benches`,
  );
  assert.equal(
    exported.boxes.length,
    worldCounts.boxes,
    `expected ${worldCounts.boxes} collision boxes`,
  );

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

test('art/coco_world.py emits all transit.trolley.vehicles entries matching shared/district.json', () => {
  const trolleyVehicles = extractAssignedLiteral(cocoWorldSrc, 'TROLLEY_VEHICLES');
  assert.deepEqual(
    trolleyVehicles,
    district.transit.trolley.vehicles,
    'TROLLEY_VEHICLES in art/coco_world.py must match shared/district.json transit.trolley.vehicles',
  );

  const trolleyAssignMatch = cocoWorldSrc.match(
    /mesh\.layout\.transit\['trolley'\]\s*=\s*\{([\s\S]*?)\n {4}\}/,
  );
  assert.ok(trolleyAssignMatch, "expected mesh.layout.transit['trolley'] assignment");
  assert.match(
    trolleyAssignMatch[1],
    /['"]vehicles['"]\s*:[\s\S]*?TROLLEY_VEHICLES/,
    "mesh.layout.transit['trolley'] must include 'vehicles' populated from TROLLEY_VEHICLES",
  );
});

test('art/coco_world.py populates alebrijes, meetingScreens, and overlays matching shared/district.json', () => {
  const alebrijes = extractAssignedLiteral(cocoWorldSrc, 'ALEBRIJES');
  const meetingScreens = extractAssignedLiteral(cocoWorldSrc, 'MEETING_SCREENS');
  const overlays = extractAssignedLiteral(cocoWorldSrc, 'OVERLAYS');

  assert.deepEqual(
    alebrijes,
    district.alebrijes,
    'ALEBRIJES in art/coco_world.py must match shared/district.json alebrijes',
  );
  assert.deepEqual(
    meetingScreens,
    district.meetingScreens,
    'MEETING_SCREENS in art/coco_world.py must match shared/district.json meetingScreens',
  );
  assert.deepEqual(
    overlays,
    district.overlays,
    'OVERLAYS in art/coco_world.py must match shared/district.json overlays',
  );

  const populateIdx = cocoWorldSrc.indexOf('def populate_npcs_and_path_events(');
  assert.ok(populateIdx >= 0, 'expected populate_npcs_and_path_events in art/coco_world.py');
  const populateBody = cocoWorldSrc.slice(populateIdx);
  assert.match(populateBody, /layout\.alebrijes\.extend\([\s\S]*?ALEBRIJES/);
  assert.match(populateBody, /layout\.meetingScreens\.extend\([\s\S]*?MEETING_SCREENS/);
  assert.match(populateBody, /layout\.overlays\.extend\([\s\S]*?OVERLAYS/);
});

test('art/coco_world.py and art/coco_landmarks.py register all 38 runtime=True benches (12 hillside + 25 expansion + station-clock-bridge-bench) with exact ID parity against shared/district.json', () => {
  const hillsideEntries = extractAssignedLiteral(cocoWorldSrc, 'HILLSIDE_OVERLOOK_BENCHES');
  const hillsideBenches = hillsideEntries.map(([, [id, name]]) => ({ id, name }));
  const expansionEntries = extractAssignedLiteral(cocoWorldSrc, 'EXPANSION_RUNTIME_BENCHES');
  const expansionBenches = expansionEntries.map(({ id, name }) => ({ id, name }));

  const clockBridgeMatch = cocoLandmarksSrc.match(
    /place_bench\(\s*inst_col,\s*mesh\.layout,\s*archetypes,\s*['"](station-clock-bridge-bench)['"],\s*['"]([^'"]+)['"],[\s\S]*?runtime\s*=\s*True\s*,?\s*\)/,
  );
  assert.ok(
    clockBridgeMatch,
    'expected station-clock-bridge-bench to be placed with runtime=True in art/coco_landmarks.py',
  );
  const landmarkRuntimeBenches = [{ id: clockBridgeMatch[1], name: clockBridgeMatch[2] }];

  const districtRuntimeBenchesById = new Map(
    district.benches.filter((b) => b.runtime).map((b) => [b.id, b.name]),
  );

  assert.ok(hillsideBenches.length > 0, 'expected hillside overlook benches');
  assert.ok(expansionBenches.length > 0, 'expected expansion runtime benches');
  assert.equal(
    landmarkRuntimeBenches.length,
    1,
    'expected 1 landmark runtime bench (station-clock-bridge-bench)',
  );
  assert.equal(
    hillsideBenches.length + expansionBenches.length + landmarkRuntimeBenches.length,
    worldCounts.runtimeBenches,
    `expected Python runtime=True benches to total ${worldCounts.runtimeBenches}`,
  );
  assert.equal(
    districtRuntimeBenchesById.size,
    worldCounts.runtimeBenches,
    `expected ${worldCounts.runtimeBenches} runtime: true benches in shared/district.json, got ${districtRuntimeBenchesById.size}`,
  );

  const allPythonRuntimeBenches = [
    ...hillsideBenches,
    ...expansionBenches,
    ...landmarkRuntimeBenches,
  ];
  const pythonRuntimeIds = new Set(allPythonRuntimeBenches.map((b) => b.id));
  assert.equal(
    pythonRuntimeIds.size,
    allPythonRuntimeBenches.length,
    'expected unique IDs across all Python runtime=True benches',
  );

  const sortedPythonIds = [...pythonRuntimeIds].sort();
  const sortedDistrictIds = [...districtRuntimeBenchesById.keys()].sort();
  assert.deepEqual(
    sortedPythonIds,
    sortedDistrictIds,
    'Python runtime=True bench ID set must exactly match runtime: true benches in shared/district.json',
  );

  for (const bench of allPythonRuntimeBenches) {
    assert.equal(
      districtRuntimeBenchesById.get(bench.id),
      bench.name,
      `runtime bench ${bench.id} must match a runtime=true bench in shared/district.json`,
    );
  }

  const overlookCallMatch = cocoWorldSrc.match(
    /overlook_bench\s*=\s*HILLSIDE_OVERLOOK_BENCHES\.get\([^)]+\)[\s\S]*?place_bench\(([\s\S]*?)\)/,
  );
  assert.ok(overlookCallMatch, 'expected hillside() to place HILLSIDE_OVERLOOK_BENCHES');
  assert.match(
    overlookCallMatch[1],
    /runtime\s*=\s*True/,
    'hillside() must pass runtime=True when placing HILLSIDE_OVERLOOK_BENCHES',
  );

  const populateIdx = cocoWorldSrc.indexOf('def populate_npcs_and_path_events(');
  assert.ok(populateIdx >= 0, 'expected populate_npcs_and_path_events in art/coco_world.py');
  const populateBody = cocoWorldSrc.slice(populateIdx);
  assert.match(
    populateBody,
    /for\s+bench\s+in\s+EXPANSION_RUNTIME_BENCHES:[\s\S]*?layout\.add_bench\([\s\S]*?runtime\s*=\s*True/,
    'populate_npcs_and_path_events() must register EXPANSION_RUNTIME_BENCHES with runtime=True',
  );
});

test('every OVERLAYS kind in art/coco_world.py has both a registered Three.js builder and a collider derivation rule', () => {
  const overlays = extractAssignedLiteral(cocoWorldSrc, 'OVERLAYS');
  assert.equal(
    overlays.length,
    worldCounts.overlays,
    `expected ${worldCounts.overlays} overlays in art/coco_world.py OVERLAYS`,
  );

  const registry = createExpansionOverlayRegistry();
  const colliderKinds = new Set(OVERLAY_COLLIDER_KINDS);
  const overlayKinds = new Set();

  for (const overlay of overlays) {
    overlayKinds.add(overlay.kind);
    assert.equal(
      typeof registry.get(overlay.kind),
      'function',
      `art/coco_world.py overlay "${overlay.id}" uses kind "${overlay.kind}" missing from createExpansionOverlayRegistry() in src/expansion-overlays.js`,
    );
    assert.ok(
      colliderKinds.has(overlay.kind),
      `art/coco_world.py overlay "${overlay.id}" uses kind "${overlay.kind}" missing from OVERLAY_COLLIDER_KINDS in shared/overlay-colliders.js`,
    );
    const derived = deriveOverlayColliders([overlay]);
    assert.ok(
      Array.isArray(derived.boxes) && Array.isArray(derived.obbs) && Array.isArray(derived.circles),
      `deriveOverlayColliders must return collider arrays for overlay "${overlay.id}" (${overlay.kind})`,
    );
  }

  for (const kind of colliderKinds) {
    assert.equal(
      typeof registry.get(kind),
      'function',
      `collider kind "${kind}" in shared/overlay-colliders.js is missing from createExpansionOverlayRegistry()`,
    );
  }
  assert.deepEqual(
    [...overlayKinds].sort(),
    [...colliderKinds].sort(),
    'OVERLAYS kinds in art/coco_world.py must match OVERLAY_COLLIDER_KINDS in shared/overlay-colliders.js',
  );

  // Guardrail: an unregistered kind must be rejected by both the Three.js registry and collider schema.
  const unknownKind = 'unregistered-overlay-kind';
  assert.equal(registry.get(unknownKind), null, 'unknown kind must not resolve a Three.js builder');
  assert.equal(
    colliderKinds.has(unknownKind),
    false,
    'unknown kind must not be present in OVERLAY_COLLIDER_KINDS',
  );
  const unknownErrors = validateOverlayDiscovery({
    id: 'synthetic-unknown',
    kind: unknownKind,
    discovery: { type: 'structural' },
  });
  assert.ok(
    unknownErrors.some((msg) => msg.includes('unsupported kind')),
    `expected validateOverlayDiscovery to reject unsupported kind, got: ${unknownErrors.join('; ')}`,
  );
});

test('art/build_city.py opt-in include_runtime_previews populates preview collection without mutating nav payload or glTF export', () => {
  const mtimesBefore = trackedArtifactPaths.map((p) => statSync(p).mtimeMs);
  const pythonBin = process.env.PYTHON || 'python3';
  const artDir = fileURLToPath(new URL('../art', import.meta.url));
  const script = `
import contextlib, io, json, sys, tempfile
from pathlib import Path
sys.path.insert(0, ${JSON.stringify(artDir)})
import export_district_dry_run as dry_run
bpy = dry_run.install_bpy_stub()
with contextlib.redirect_stdout(io.StringIO()):
    import build_city
    layout_default = build_city.build()
    scene_default = bpy.context.window_manager.windows[0].scene
    default_cols = [c.name for c in scene_default.collection.children]

    layout_preview = build_city.build(include_runtime_previews=True)
    scene_preview = bpy.context.window_manager.windows[0].scene
    bpy.context.scene = scene_preview
    preview_cols = [c for c in scene_preview.collection.children if c.name == build_city.RUNTIME_PREVIEW_COLLECTION]
    preview_objs = [o.name for o in preview_cols[0].objects] if preview_cols else []

    observed = {}
    def fake_save_blend(filepath):
        observed['blend_has_preview'] = any(
            c.name == build_city.RUNTIME_PREVIEW_COLLECTION for c in scene_preview.collection.children
        )
        Path(filepath).write_bytes(b'BLEND')
        return {'FINISHED'}

    def fake_export_gltf(**kwargs):
        observed['gltf_has_preview'] = any(
            c.name == build_city.RUNTIME_PREVIEW_COLLECTION for c in scene_preview.collection.children
        )
        Path(kwargs['filepath']).write_bytes(b'GLB')
        return {'FINISHED'}

    bpy.ops.wm.save_as_mainfile = fake_save_blend
    bpy.ops.export_scene.gltf = fake_export_gltf
    with tempfile.TemporaryDirectory() as tmpdir:
        build_city.export(layout_preview, root=tmpdir, skip_optimize=True)

    observed['after_export_has_preview'] = any(
        c.name == build_city.RUNTIME_PREVIEW_COLLECTION for c in scene_preview.collection.children
    )

print(json.dumps({
    'preview_collection_name': build_city.RUNTIME_PREVIEW_COLLECTION,
    'default_has_preview': build_city.RUNTIME_PREVIEW_COLLECTION in default_cols,
    'preview_collection_count': len(preview_cols),
    'preview_overlay_count': sum(1 for n in preview_objs if n.startswith('PreviewOverlay_')),
    'preview_bench_count': sum(1 for n in preview_objs if n.startswith('PreviewBench_')),
    'nav_equal': build_city.build_nav_payload(layout_default) == build_city.build_nav_payload(layout_preview),
    'observed': observed,
}))
`;
  const stdout = execFileSync(pythonBin, ['-c', script], { encoding: 'utf8' });
  const mtimesAfter = trackedArtifactPaths.map((p) => statSync(p).mtimeMs);
  assert.deepEqual(
    mtimesAfter,
    mtimesBefore,
    'headless preview verification must not modify tracked art/ or public/assets/ files',
  );

  const report = JSON.parse(stdout);
  assert.equal(report.default_has_preview, false, 'default build() must omit preview collection');
  assert.equal(
    report.preview_collection_count,
    1,
    'build(include_runtime_previews=True) must create one preview collection',
  );
  assert.equal(
    report.preview_overlay_count,
    worldCounts.overlays,
    `preview collection must include all ${worldCounts.overlays} overlay proxies`,
  );
  assert.equal(
    report.preview_bench_count,
    worldCounts.runtimeBenches,
    `preview collection must include all ${worldCounts.runtimeBenches} runtime bench preview instances`,
  );
  assert.equal(
    report.nav_equal,
    true,
    'include_runtime_previews=True must not mutate build_nav_payload(layout)',
  );
  assert.equal(
    report.observed.blend_has_preview,
    true,
    'art/ciudad.blend save must retain the runtime preview collection for artists',
  );
  assert.equal(
    report.observed.gltf_has_preview,
    false,
    'export_scene.gltf must exclude the runtime preview collection from public/assets/ciudad.glb',
  );
  assert.equal(
    report.observed.after_export_has_preview,
    true,
    'export() must re-link the runtime preview collection after glTF export finishes',
  );
});

test('art/coco_world.py defines east-overlook-pavilion spot and every OVERLAYS entry satisfies the discovery contract', () => {
  const districtSpot = district.spots.find((s) => s.id === 'east-overlook-pavilion');
  assert.ok(districtSpot, 'expected east-overlook-pavilion spot in shared/district.json');
  assert.match(
    cocoWorldSrc,
    /\(\s*['"]east-overlook-pavilion['"]\s*,\s*['"]East Overlook Lantern Pavilion['"]/,
    'expected east-overlook-pavilion spot definition in art/coco_world.py',
  );

  const overlays = extractAssignedLiteral(cocoWorldSrc, 'OVERLAYS');
  assert.equal(
    overlays.length,
    worldCounts.overlays,
    `expected ${worldCounts.overlays} overlays in art/coco_world.py OVERLAYS`,
  );
  const spotIds = new Set(district.spots.map((s) => s.id));
  const transitPlatformIds = new Set(allTransitPlatforms().map((p) => p.id));
  for (const overlay of overlays) {
    const errors = validateOverlayDiscovery(overlay, { spotIds, transitPlatformIds });
    assert.deepEqual(
      errors,
      [],
      `art/coco_world.py overlay "${overlay.id}" failed discovery contract: ${errors.join('; ')}`,
    );
  }
});

test('bridge and station stair walks are derived from OVERLAYS without HILLSIDE_TERRACE_BRIDGES and match shared/district.json', () => {
  assert.doesNotMatch(
    cocoWorldSrc,
    /\bHILLSIDE_TERRACE_BRIDGES\b/,
    'HILLSIDE_TERRACE_BRIDGES must be removed from art/coco_world.py',
  );
  assert.doesNotMatch(
    cocoLandmarksSrc,
    /\bcoco_world\b/,
    'art/coco_landmarks.py must not introduce a circular import from coco_world',
  );
  assert.match(
    cocoLandmarksSrc,
    /def grand_central_station\([\s\S]*?stair_overlays\s*=\s*\(\)/,
    'grand_central_station must accept optional stair_overlays=() for backward compatibility',
  );

  const overlays = extractAssignedLiteral(cocoWorldSrc, 'OVERLAYS');
  const LOWER_CITY = -3.6;
  const HILL_RISE = 5.4;

  const derivedBridgeWalks = overlays
    .filter((item) => item.kind === 'terrace-bridge')
    .map((item) => {
      const side = item.x0 < 0 ? 'West' : 'East';
      const terrace = Math.round((item.floor - LOWER_CITY) / HILL_RISE) + 1;
      return [`${side} Hills · Terrace ${terrace}`, item.x0, item.x1, item.n0, item.n1, item.floor];
    });
  const expectedBridgeWalks = countOverlaysByKind('terrace-bridge');
  assert.equal(
    derivedBridgeWalks.length,
    expectedBridgeWalks,
    `expected ${expectedBridgeWalks} terrace-bridge walks derived from OVERLAYS`,
  );

  const derivedStationStairWalks = [];
  for (const stair of overlays.filter((item) => item.kind === 'station-stair')) {
    const landings = stair.landings ?? [];
    for (const landing of landings) {
      if (landing.n0 < stair.n0) {
        derivedStationStairWalks.push([
          'Estación Central',
          landing.x0,
          landing.x1,
          landing.n0,
          landing.n1,
          landing.floor,
        ]);
      }
    }
    derivedStationStairWalks.push([
      'Estación Central',
      stair.x0,
      stair.x1,
      stair.n0,
      stair.n1,
      stair.z0,
      stair.z1,
      stair.axis ?? 'y',
    ]);
    for (const landing of landings) {
      if (landing.n0 >= stair.n0) {
        derivedStationStairWalks.push([
          'Estación Central',
          landing.x0,
          landing.x1,
          landing.n0,
          landing.n1,
          landing.floor,
        ]);
      }
    }
  }
  const stationStairOverlays = getOverlaysByKind('station-stair');
  const expectedStairFlights = stationStairOverlays.length;
  const expectedStairLandings = stationStairOverlays.reduce(
    (sum, s) => sum + (s.landings?.length ?? 0),
    0,
  );
  assert.equal(
    derivedStationStairWalks.length,
    expectedStairFlights + expectedStairLandings,
    `expected ${expectedStairFlights + expectedStairLandings} station stair and landing walks derived from OVERLAYS`,
  );
  assert.equal(
    derivedStationStairWalks.filter((w) => w.length === 8).length,
    expectedStairFlights,
    `expected ${expectedStairFlights} sloped station stair flights`,
  );
  assert.equal(
    derivedStationStairWalks.filter((w) => w.length === 6).length,
    expectedStairLandings,
    `expected ${expectedStairLandings} flat station stair landings`,
  );

  function findContiguousSequence(haystack, needle) {
    for (let i = 0; i <= haystack.length - needle.length; i += 1) {
      if (deepEqual(haystack.slice(i, i + needle.length), needle)) {
        return i;
      }
    }
    return -1;
  }

  assert.ok(
    findContiguousSequence(district.walks, derivedBridgeWalks) >= 0,
    'derived terrace-bridge walks must appear in shared/district.json walks in exact order',
  );
  assert.ok(
    findContiguousSequence(district.walks, derivedStationStairWalks) >= 0,
    'derived station-stair walks must appear in shared/district.json walks in exact order',
  );
});

test('art/build_city.py and art/coco_geom.py enable glTF UV/tangent export and bind shared PBR texture sets with proper color spaces', () => {
  const buildCitySrc = readFileSync(new URL('../art/build_city.py', import.meta.url), 'utf8');
  const cocoGeomSrc = readFileSync(new URL('../art/coco_geom.py', import.meta.url), 'utf8');

  assert.match(buildCitySrc, /export_texcoords\s*=\s*True/);
  assert.match(buildCitySrc, /export_tangents\s*=\s*True/);
  assert.match(buildCitySrc, /export_normals\s*=\s*True/);
  assert.match(buildCitySrc, /export_extras\s*=\s*True/);

  assert.match(cocoGeomSrc, /def _assign_box_projected_uvs\(/);
  assert.match(cocoGeomSrc, /uv_layers\.new\(name=['"]UVMap['"]\)/);
  assert.match(cocoGeomSrc, /uv_layers\.new\(name=['"]UVMap_AO['"]\)/);
  assert.match(cocoGeomSrc, /PBR_TEXTURE_SETS\s*=/);
  assert.match(cocoGeomSrc, /PALETTE_PBR_SET\s*=/);
  assert.match(cocoGeomSrc, /colorspace_settings\.name\s*=\s*colorspace/);
  assert.match(cocoGeomSrc, /_load_pbr_image\(pbr_set,\s*'albedo',\s*'sRGB'\)/);
  assert.match(cocoGeomSrc, /_load_pbr_image\(pbr_set,\s*'normal',\s*'Non-Color'\)/);
  assert.match(cocoGeomSrc, /_load_pbr_image\(pbr_set,\s*'orm',\s*'Non-Color'\)/);
  assert.match(cocoGeomSrc, /mat\[['"]pbrSet['"]\]\s*=\s*pbr_set/);
});
