import assert from 'node:assert/strict';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';
import district from '../shared/district.json' with { type: 'json' };
import { createNavigation } from '../shared/navigation-core.js';

const rootDir = fileURLToPath(new URL('..', import.meta.url));
const DEAD_CLIENT_KEYS = ['entrances', 'interiors', 'spawns'];
const EXPECTED_CLIENT_KEYS = [
  'walks',
  'quads',
  'boxes',
  'obbs',
  'circles',
  'benches',
  'spots',
  'events',
  'npcs',
  'speakers',
  'fountains',
  'transit',
];

test('production build emits a pruned district JSON asset and excludes district.json and dead keys from index bundle', async () => {
  const outDir = await mkdtemp(path.join(tmpdir(), 'coco-dist-'));
  try {
    await build({
      root: rootDir,
      configFile: path.join(rootDir, 'vite.config.js'),
      logLevel: 'silent',
      build: {
        outDir,
        emptyOutDir: true,
      },
    });

    const assetsDir = path.join(outDir, 'assets');
    const assetFiles = await readdir(assetsDir);

    const indexBundleName = assetFiles.find((name) => /^index-.*\.js$/.test(name));
    assert.ok(indexBundleName, `expected index-*.js in ${assetsDir}`);

    const districtAssetName = assetFiles.find((name) =>
      /^district-client-[0-9a-f]+\.json$/.test(name),
    );
    assert.ok(districtAssetName, `expected hashed district-client-*.json asset in ${assetsDir}`);

    const indexJs = await readFile(path.join(assetsDir, indexBundleName), 'utf8');
    const districtJsonText = await readFile(path.join(assetsDir, districtAssetName), 'utf8');

    // Main JS bundle must not inline shared/district.json (~422 KB literal)
    assert.ok(
      Buffer.byteLength(indexJs, 'utf8') < 850_000,
      `index bundle (${Buffer.byteLength(indexJs, 'utf8')} bytes) is unexpectedly large; district.json may be inlined`,
    );
    assert.ok(
      indexJs.includes(districtAssetName),
      `expected index bundle to reference emitted ${districtAssetName}`,
    );

    // Neither the main JS bundle nor the emitted client JSON may contain client-dead keys
    for (const key of DEAD_CLIENT_KEYS) {
      assert.equal(
        indexJs.includes(key),
        false,
        `index bundle must not contain dead client key "${key}"`,
      );
      assert.equal(
        districtJsonText.includes(`"${key}"`),
        false,
        `client JSON must not contain dead key "${key}"`,
      );
    }

    const parsed = JSON.parse(districtJsonText);
    for (const key of DEAD_CLIENT_KEYS) {
      assert.equal(Object.hasOwn(parsed, key), false, `parsed client JSON must not have "${key}"`);
    }
    for (const key of EXPECTED_CLIENT_KEYS) {
      assert.equal(Object.hasOwn(parsed, key), true, `parsed client JSON must include "${key}"`);
    }
    assert.equal(parsed.walks.length, district.walks.length);
    assert.equal(parsed.quads.length, district.quads.length);
    assert.equal(parsed.npcs.length, district.npcs.length);
    assert.equal(parsed.speakers.length, district.speakers.length);
    assert.equal(parsed.fountains.length, district.fountains.length);
  } finally {
    await rm(outDir, { recursive: true, force: true });
  }
});

test('navigation-core builds the spatial index lazily on first spatial query', () => {
  const nav = createNavigation(district);
  assert.equal(
    nav.isIndexed(),
    false,
    'spatial index must not be built before first spatial query',
  );

  // allTransitPlatforms reads transit metadata without building the spatial grid
  const platforms = nav.allTransitPlatforms();
  assert.ok(platforms.length >= 8, `expected 8+ transit platforms, got ${platforms.length}`);
  assert.equal(nav.isIndexed(), false, 'allTransitPlatforms must not trigger spatial indexing');

  // First spatial query builds the index and returns exact geometry
  const region = nav.regionAt(0, 74, 0.9);
  assert.equal(nav.isIndexed(), true, 'first spatial query must build the spatial index');
  assert.equal(region?.[0], 'Plaza of Memories');
  assert.equal(nav.floorAt(0, 74, 0.9), 0.9);
});
