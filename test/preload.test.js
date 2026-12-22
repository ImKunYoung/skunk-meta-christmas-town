import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';

const root = new URL('../', import.meta.url);
const read = rel => readFileSync(new URL(rel, root), 'utf8');

function extractGlbUrl(worldSource) {
  const match = worldSource.match(/GLB_URL\s*=\s*['"]([^'"]+)['"]/);
  assert.ok(match, 'expected GLB_URL constant in src/world.js');
  return match[1];
}

function assertPreloadLink(html, glbUrl, label) {
  const links = html.match(/<link\b[^>]*>/gi) ?? [];
  const preload = links.find(tag =>
    /\brel=["']preload["']/i.test(tag) &&
    tag.includes(`href="${glbUrl}"`) &&
    /\bas=["']fetch["']/i.test(tag) &&
    /\bcrossorigin=["']anonymous["']/i.test(tag),
  );
  assert.ok(preload, `expected ${label} to preload ${glbUrl} with as="fetch" and crossorigin="anonymous"`);
}

test('index.html (and built dist/index.html when present) preloads ciudad.glb matching GLB_URL', () => {
  const glbUrl = extractGlbUrl(read('src/world.js'));
  assertPreloadLink(read('index.html'), glbUrl, 'index.html');
  const distHtmlUrl = new URL('dist/index.html', root);
  if (existsSync(distHtmlUrl)) {
    assertPreloadLink(readFileSync(distHtmlUrl, 'utf8'), glbUrl, 'dist/index.html');
  } else if (process.env.CI) {
    assert.fail('expected dist/index.html to exist in CI (run `npm run build` before `npm test`)');
  }
});

test('src/world.js warms DRACOLoader with DRACO_GLTF_CONFIG and disposes workers in finally', () => {
  const worldSource = read('src/world.js');
  assert.match(worldSource, /import\s*\{[^}]*\bDRACO_GLTF_CONFIG\b[^}]*\}\s*from\s*['"]three\/addons\/loaders\/DRACOLoader\.js['"]/);
  assert.doesNotMatch(worldSource, /draco_decoder\.wasm\?url|draco_wasm_wrapper\.js\?url/);
  assert.match(worldSource, /new DRACOLoader\(\)\.setDecoderPath\(DRACO_GLTF_CONFIG\)\.setWorkerLimit\(2\)\.preload\(\)/);
  assert.match(worldSource, /finally\s*\{[\s\S]*?draco\.dispose\(\)/);
});

test('src/main.js starts city preload before createWorld() and passes it to world.load()', () => {
  const mainSource = read('src/main.js');
  const openDistrictMatch = mainSource.match(/async function openDistrict\(\)[\s\S]*?\n\}/);
  assert.ok(openDistrictMatch, 'expected openDistrict() in src/main.js');
  const body = openDistrictMatch[0];
  const preloadIdx = body.indexOf('preloadCity()');
  const createWorldIdx = body.indexOf('createWorld(canvas, names)');
  assert.ok(preloadIdx !== -1 && createWorldIdx !== -1 && preloadIdx < createWorldIdx,
    'expected preloadCity() to run before createWorld(canvas, names)');
  assert.match(body, /await world\.load\([^)]+\)/);
});
