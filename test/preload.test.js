import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { build, createServer } from 'vite';
import { GLB_BYTES, GLB_URL, getDracoWorkerLimit } from '../src/world.js';

const root = new URL('../', import.meta.url);
const rootDir = fileURLToPath(root);
const read = (rel) => readFileSync(new URL(rel, root), 'utf8');

function getActualGlbMeta(base = '/') {
  const buf = readFileSync(new URL('public/assets/ciudad.glb', root));
  const bytes = buf.byteLength;
  const hash = createHash('sha256').update(buf).digest('hex').slice(0, 8);
  const normalizedBase = base.endsWith('/') ? base : `${base}/`;
  return {
    bytes,
    hash,
    url: `${normalizedBase}assets/ciudad.glb?v=${hash}`,
    megabytesText: `${(bytes / (1024 * 1024)).toFixed(1)} MB`,
  };
}

function getPreloadLinks(html) {
  const links = html.match(/<link\b[^>]*>/gi) ?? [];
  return links.filter((tag) => /\brel=["']preload["']/i.test(tag));
}

function getModulePreloadLinks(html) {
  const links = html.match(/<link\b[^>]*>/gi) ?? [];
  return links.filter((tag) => /\brel=["']modulepreload["']/i.test(tag));
}

function assertPreloadLink(html, href, label) {
  const preload = getPreloadLinks(html).find(
    (tag) =>
      tag.includes(`href="${href}"`) &&
      /\bas=["']fetch["']/i.test(tag) &&
      /\bcrossorigin=["']anonymous["']/i.test(tag),
  );
  assert.ok(
    preload,
    `expected ${label} to preload ${href} with as="fetch" and crossorigin="anonymous"`,
  );
}

function readEmittedJsChunks(assetsDir, assetFiles) {
  return assetFiles
    .filter((name) => name.endsWith('.js') && !/^draco_wasm_wrapper-/.test(name))
    .map((name) => readFileSync(path.join(assetsDir, name), 'utf8'));
}

function extractBuiltPreloadTargets(jsChunks, assetFiles, base = '/') {
  const districtArrivalMatch = jsChunks
    .map((src) => src.match(/(['"`])([^'"`]*district-arrival-[0-9a-f]+\.json)\1/))
    .find(Boolean);
  assert.ok(
    districtArrivalMatch,
    'expected built JS chunks to reference hashed district-arrival-*.json',
  );

  const districtArrivalBinMatch = jsChunks
    .map((src) => src.match(/(['"`])([^'"`]*district-arrival-[0-9a-f]+\.bin)\1/))
    .find(Boolean);
  assert.ok(
    districtArrivalBinMatch,
    'expected built JS chunks to reference hashed district-arrival-*.bin',
  );

  const districtNavMatch = jsChunks
    .map((src) => src.match(/(['"`])([^'"`]*district-nav-[0-9a-f]+\.json)\1/))
    .find(Boolean);
  assert.ok(districtNavMatch, 'expected built JS chunks to reference hashed district-nav-*.json');

  const gltfConfigMatch = jsChunks
    .map((src) =>
      src.match(
        /js:\s*new URL\(\s*(['"`])([^'"`]*draco_wasm_wrapper-[^'"`]+\.js)\1[^)]*\)\.toString\(\)\s*,\s*wasm:\s*new URL\(\s*(['"`])([^'"`]*draco_decoder-[^'"`]+\.wasm)\3/,
      ),
    )
    .find(Boolean);
  assert.ok(
    gltfConfigMatch,
    'expected built JS chunks to reference DRACO_GLTF_CONFIG js and wasm URLs',
  );

  const districtArrivalUrl = districtArrivalMatch[2];
  const districtArrivalBinUrl = districtArrivalBinMatch[2];
  const districtNavUrl = districtNavMatch[2];
  const dracoWrapperUrl = gltfConfigMatch[2];
  const dracoWasmUrl = gltfConfigMatch[4];

  assert.ok(
    districtArrivalUrl.startsWith(base),
    `expected district arrival URL ${districtArrivalUrl} to start with ${base}`,
  );
  assert.ok(
    districtArrivalBinUrl.startsWith(base),
    `expected district arrival binary URL ${districtArrivalBinUrl} to start with ${base}`,
  );
  assert.ok(
    districtNavUrl.startsWith(base),
    `expected district nav URL ${districtNavUrl} to start with ${base}`,
  );
  assert.ok(
    dracoWrapperUrl.startsWith(base),
    `expected Draco wrapper URL ${dracoWrapperUrl} to start with ${base}`,
  );
  assert.ok(
    dracoWasmUrl.startsWith(base),
    `expected Draco wasm URL ${dracoWasmUrl} to start with ${base}`,
  );

  const gltfDracoFileNames = new Set([
    path.posix.basename(dracoWrapperUrl),
    path.posix.basename(dracoWasmUrl),
  ]);
  const nonGltfDracoFiles = assetFiles.filter(
    (name) => /^draco_/.test(name) && !/\.(br|gz)$/.test(name) && !gltfDracoFileNames.has(name),
  );

  return {
    districtArrivalUrl,
    districtArrivalBinUrl,
    districtNavUrl,
    dracoWasmUrl,
    dracoWrapperUrl,
    nonGltfDracoFiles,
  };
}

function assertBuiltHtmlPreloads(html, jsChunks, assetFiles, label, base = '/') {
  const actualGlb = getActualGlbMeta(base);
  const {
    districtArrivalUrl,
    districtArrivalBinUrl,
    districtNavUrl,
    dracoWasmUrl,
    dracoWrapperUrl,
    nonGltfDracoFiles,
  } = extractBuiltPreloadTargets(jsChunks, assetFiles, base);

  assertPreloadLink(html, actualGlb.url, label);
  assert.ok(
    html.includes(`0% · 0.0 / ${actualGlb.megabytesText}`),
    `expected ${label} initial progress meta to display 0% · 0.0 / ${actualGlb.megabytesText}`,
  );
  assert.ok(
    jsChunks.some((chunk) => chunk.includes(actualGlb.url)),
    `expected built JS chunks to embed ${actualGlb.url} from virtual:city-glb-meta`,
  );
  assertPreloadLink(html, districtArrivalUrl, label);
  assertPreloadLink(html, districtArrivalBinUrl, label);
  assertPreloadLink(html, dracoWasmUrl, label);
  assertPreloadLink(html, dracoWrapperUrl, label);
  assert.equal(
    html.includes(districtNavUrl),
    false,
    `${label} must not reference or preload deferred ${districtNavUrl}`,
  );
  assert.equal(
    /district-nav-[0-9a-f]+\.bin/.test(html),
    false,
    `${label} must not reference or preload deferred district-nav binary sidecar`,
  );
  assert.equal(
    /district-npcs-[0-9a-f]+\.json/.test(html),
    false,
    `${label} must not reference or preload deferred district-npcs JSON`,
  );
  assert.equal(
    /district-npcs-[0-9a-f]+\.bin/.test(html),
    false,
    `${label} must not reference or preload deferred district-npcs binary sidecar`,
  );
  assert.equal(
    /district-ko-[0-9a-f]+\.json/.test(html),
    false,
    `${label} must not reference or preload deferred district-ko JSON`,
  );
  const localeModulePreloads = getModulePreloadLinks(html).filter((tag) =>
    /locale-data|i18n-(?:en-hud|ko)/.test(tag),
  );
  assert.deepEqual(
    localeModulePreloads,
    [],
    `${label} must not inject modulepreload tags for deferred locale chunks, got ${localeModulePreloads.join(', ')}`,
  );

  assert.deepEqual(
    nonGltfDracoFiles,
    [],
    `expected no non-glTF Draco files in assets dir, got ${nonGltfDracoFiles.join(', ')}`,
  );
  const dracoPreloadTags = getPreloadLinks(html).filter((tag) => /draco_/.test(tag));
  assert.equal(
    dracoPreloadTags.length,
    2,
    `${label} must preload only the 2 glTF Draco assets, got ${dracoPreloadTags.length}`,
  );
}

test('index.html (and built dist/index.html when present) preloads ciudad.glb and built district/glTF Draco assets', () => {
  assertPreloadLink(read('index.html'), '/assets/ciudad.glb', 'index.html');
  const distHtmlUrl = new URL('dist/index.html', root);
  if (existsSync(distHtmlUrl)) {
    const distAssetsDir = fileURLToPath(new URL('dist/assets', root));
    const assetFiles = readdirSync(distAssetsDir);
    const indexBundleName = assetFiles.find((name) => /^index-.*\.js$/.test(name));
    assert.ok(indexBundleName, 'expected index-*.js in dist/assets');
    const threeBundleName = assetFiles.find((name) => /^three-.*\.js$/.test(name));
    assert.ok(threeBundleName, 'expected three-*.js in dist/assets');
    const jsChunks = readEmittedJsChunks(distAssetsDir, assetFiles);
    assertBuiltHtmlPreloads(
      readFileSync(distHtmlUrl, 'utf8'),
      jsChunks,
      assetFiles,
      'dist/index.html',
    );
  } else if (process.env.CI) {
    assert.fail('expected dist/index.html to exist in CI (run `npm run build` before `npm test`)');
  }
});

test('vite production build injects hashed district JSON and glTF Draco preloads with base prefix and excludes non-glTF duplicates', async () => {
  for (const base of ['/', '/coco/']) {
    const outDir = await mkdtemp(path.join(tmpdir(), 'coco-preload-'));
    try {
      await build({
        root: rootDir,
        base,
        configFile: path.join(rootDir, 'vite.config.js'),
        logLevel: 'silent',
        build: {
          outDir,
          emptyOutDir: true,
        },
      });

      const html = await readFile(path.join(outDir, 'index.html'), 'utf8');
      const assetsDir = path.join(outDir, 'assets');
      const assetFiles = await readdir(assetsDir);
      const indexBundleName = assetFiles.find((name) => /^index-.*\.js$/.test(name));
      assert.ok(indexBundleName, `expected index-*.js in ${assetsDir}`);
      const threeBundleName = assetFiles.find((name) => /^three-.*\.js$/.test(name));
      assert.ok(threeBundleName, `expected three-*.js in ${assetsDir}`);
      const jsChunks = readEmittedJsChunks(assetsDir, assetFiles);

      assertBuiltHtmlPreloads(html, jsChunks, assetFiles, `built index.html (base=${base})`, base);
    } finally {
      await rm(outDir, { recursive: true, force: true });
    }
  }
});

test('vite dev server skips hashed district, Draco, and locale-data preload injection', async () => {
  const server = await createServer({
    root: rootDir,
    configFile: path.join(rootDir, 'vite.config.js'),
    logLevel: 'silent',
    server: { middlewareMode: true },
  });
  try {
    const devHtml = await server.transformIndexHtml('/', read('index.html'));
    const preloadTags = [...getPreloadLinks(devHtml), ...getModulePreloadLinks(devHtml)];
    assert.equal(
      preloadTags.some((tag) => /district-(?:arrival|nav|client)-|draco_|locale-data-/.test(tag)),
      false,
      'dev server HTML must not inject hashed district, Draco, or locale-data preload links',
    );
  } finally {
    await server.close();
  }
});

test('getDracoWorkerLimit derives a bounded worker pool between 2 and 4 from hardwareConcurrency', () => {
  const defaultLimit = getDracoWorkerLimit();
  assert.ok(
    Number.isInteger(defaultLimit) && defaultLimit >= 2 && defaultLimit <= 4,
    `expected default worker limit in [2, 4], got ${defaultLimit}`,
  );
  assert.equal(getDracoWorkerLimit(null), 2);
  assert.equal(getDracoWorkerLimit(Number.NaN), 2);
  assert.equal(getDracoWorkerLimit(Number.POSITIVE_INFINITY), 2);
  assert.equal(getDracoWorkerLimit(0), 2);
  assert.equal(getDracoWorkerLimit(1), 2);
  assert.equal(getDracoWorkerLimit(2), 2);
  assert.equal(getDracoWorkerLimit(3), 3);
  assert.equal(getDracoWorkerLimit(4), 4);
  assert.equal(getDracoWorkerLimit(8), 4);
  assert.equal(getDracoWorkerLimit(16), 4);
});

test('src/world.js warms DRACOLoader with DRACO_GLTF_CONFIG, adaptive worker limit, and disposes workers in finally', () => {
  const worldSource = read('src/world.js');
  assert.match(
    worldSource,
    /import\s*\{[^}]*\bDRACO_GLTF_CONFIG\b[^}]*\}\s*from\s*['"]three\/addons\/loaders\/DRACOLoader\.js['"]/,
  );
  assert.doesNotMatch(worldSource, /draco_decoder\.wasm\?url|draco_wasm_wrapper\.js\?url/);
  assert.doesNotMatch(
    worldSource,
    /\.setWorkerLimit\(\s*2\s*\)/,
    'preloadCity() must not hardcode a 2-worker Draco cap',
  );
  assert.match(
    worldSource,
    /new DRACOLoader\(\)\s*\.setDecoderPath\(DRACO_GLTF_CONFIG\)\s*\.setWorkerLimit\(getDracoWorkerLimit\(\)\)\s*\.preload\(\)/,
  );
  assert.match(worldSource, /finally\s*\{[\s\S]*?draco\.dispose\(\)/);
});

test('GLB_BYTES, GLB_URL, and Vite-injected index.html metadata match public/assets/ciudad.glb', async () => {
  const actual = getActualGlbMeta('/');
  const actualBytes = statSync(new URL('public/assets/ciudad.glb', root)).size;
  assert.equal(GLB_BYTES, actualBytes, 'GLB_BYTES must match public/assets/ciudad.glb byte length');
  assert.equal(
    GLB_URL,
    actual.url,
    'GLB_URL must include content hash for public/assets/ciudad.glb',
  );

  const server = await createServer({
    root: rootDir,
    configFile: path.join(rootDir, 'vite.config.js'),
    logLevel: 'silent',
    server: { middlewareMode: true },
  });
  try {
    const devHtml = await server.transformIndexHtml('/', read('index.html'));
    assertPreloadLink(devHtml, actual.url, 'dev transformed index.html');
    assert.ok(
      devHtml.includes(`0% · 0.0 / ${actual.megabytesText}`),
      `expected dev transformed index.html to display 0% · 0.0 / ${actual.megabytesText}`,
    );
    const virtualMeta = await server.ssrLoadModule('virtual:city-glb-meta');
    assert.equal(virtualMeta.GLB_BYTES, actual.bytes);
    assert.equal(virtualMeta.GLB_URL, actual.url);
    assert.equal(virtualMeta.GLB_MB_TEXT, actual.megabytesText);
  } finally {
    await server.close();
  }
});

test('src/main.js starts city preload before createWorld() and passes it to world.load()', () => {
  const mainSource = read('src/main.js');
  const openDistrictMatch = mainSource.match(/async function openDistrict\(\)[\s\S]*?\n\}/);
  assert.ok(openDistrictMatch, 'expected openDistrict() in src/main.js');
  const body = openDistrictMatch[0];
  const preloadIdx = body.indexOf('preloadCity()');
  const createWorldIdx = body.indexOf('createWorld(canvas, names, graphicsSettings)');
  assert.ok(
    preloadIdx !== -1 && createWorldIdx !== -1 && preloadIdx < createWorldIdx,
    'expected preloadCity() to run before createWorld(canvas, names, graphicsSettings)',
  );
  assert.ok(
    !body.includes('world.setGraphicsQuality(graphicsSettings)'),
    'expected openDistrict() to pass graphicsSettings into createWorld() without a redundant setGraphicsQuality() call',
  );
  assert.match(body, /await world\.load\([^)]+\)/);
});
