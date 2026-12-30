import assert from 'node:assert/strict';
import { once } from 'node:events';
import { access, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import {
  brotliCompressSync,
  brotliDecompressSync,
  gunzipSync,
  constants as zlibConstants,
} from 'node:zlib';
import { compressDist } from '../scripts/compress-dist.js';
import { createCityServer } from '../server/index.js';

function request(port, path, { method = 'GET', headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path, method, headers }, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () =>
        resolve({
          status: res.statusCode,
          headers: res.headers,
          body: Buffer.concat(chunks),
        }),
      );
    });
    req.on('error', reject);
    req.end();
  });
}

async function exists(filePath) {
  try {
    await access(filePath);
    return true;
  } catch {
    return false;
  }
}

async function createFixtureServer(t) {
  const distDir = await mkdtemp(join(tmpdir(), 'coco-static-test-'));
  t.after(() => rm(distDir, { recursive: true, force: true }));
  await mkdir(join(distDir, 'assets'), { recursive: true });

  const fixtures = {
    'index.html': Buffer.from(
      `<!doctype html><html><body>${'Land of the Dead '.repeat(60)}</body></html>`,
    ),
    'favicon.svg': Buffer.from(
      `<svg xmlns="http://www.w3.org/2000/svg">${'<circle cx="10" cy="10" r="5"/>'.repeat(20)}</svg>`,
    ),
    'assets/index-CiOP5aQ1.css': Buffer.from(`body { color: #ffbe55; }\n`.repeat(80)),
    'assets/index-z-xezBay.js': Buffer.from(`export const city = "${'marigold '.repeat(120)}";\n`),
    'assets/district-client-34900999.json': Buffer.from(
      JSON.stringify({
        zones: Array.from({ length: 40 }, (_, i) => ({
          id: `plaza-${i}`,
          name: 'Santa Cecilia',
          walkable: true,
        })),
      }),
    ),
    'assets/draco_decoder-Z1_iN-Ht.wasm': Buffer.concat([
      Buffer.from([0x00, 0x61, 0x73, 0x6d]),
      Buffer.alloc(1024, 0x42),
    ]),
    'assets/ciudad.glb': Buffer.concat([Buffer.from('glTF'), Buffer.alloc(2048, 0x2a)]),
    'assets/twilight-env.hdr': Buffer.concat([
      Buffer.from('#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n-Y 16 +X 32\n'),
      Buffer.alloc(2048, 0x3b),
    ]),
    'assets/pdf.worker.min-CIqJB0yW.mjs': Buffer.from(
      `export const worker = "${'pdfjs-worker '.repeat(120)}";\n`,
    ),
    'assets/selfie-segmentation-a1b2c3d4/selfie_segmentation.js': Buffer.from(
      `globalThis.SelfieSegmentation = function () { return "${'mediapipe '.repeat(80)}"; };\n`,
    ),
    'assets/selfie-segmentation-a1b2c3d4/selfie_segmentation_landscape.tflite': Buffer.concat([
      Buffer.from('TFL3'),
      Buffer.alloc(2048, 0x19),
    ]),
    'assets/selfie-segmentation-a1b2c3d4/selfie_segmentation.binarypb': Buffer.concat([
      Buffer.from('node { calculator: "SelfieSegmentation" }\n'),
      Buffer.alloc(512, 0x0a),
    ]),
    'assets/selfie-segmentation/selfie_segmentation.js': Buffer.from(
      `globalThis.SelfieSegmentation = function () { return "${'unhashed '.repeat(40)}"; };\n`,
    ),
    'assets/tiny-AbCd1234.js': Buffer.from('1;'),
  };

  for (const [rel, content] of Object.entries(fixtures)) {
    const fullPath = join(distDir, rel);
    await mkdir(dirname(fullPath), { recursive: true });
    await writeFile(fullPath, content);
  }

  await compressDist(distDir);

  const server = createCityServer(null, { distDir });
  server.http.listen(0, '127.0.0.1');
  await once(server.http, 'listening');
  t.after(() => {
    if (server.http.listening) return server.stop();
  });

  return { distDir, fixtures, port: server.http.address().port };
}

test('compressDist creates .br and .gz sidecars only when smaller than raw files', async (t) => {
  const { distDir } = await createFixtureServer(t);

  for (const rel of [
    'index.html',
    'favicon.svg',
    'assets/index-CiOP5aQ1.css',
    'assets/index-z-xezBay.js',
    'assets/district-client-34900999.json',
    'assets/draco_decoder-Z1_iN-Ht.wasm',
    'assets/ciudad.glb',
    'assets/twilight-env.hdr',
    'assets/pdf.worker.min-CIqJB0yW.mjs',
    'assets/selfie-segmentation-a1b2c3d4/selfie_segmentation.js',
    'assets/selfie-segmentation-a1b2c3d4/selfie_segmentation_landscape.tflite',
    'assets/selfie-segmentation-a1b2c3d4/selfie_segmentation.binarypb',
  ]) {
    assert.equal(await exists(join(distDir, `${rel}.br`)), true, `${rel}.br should exist`);
    assert.equal(await exists(join(distDir, `${rel}.gz`)), true, `${rel}.gz should exist`);
  }

  assert.equal(
    await exists(join(distDir, 'assets/tiny-AbCd1234.js.br')),
    false,
    'incompressible file should not have .br sidecar',
  );
  assert.equal(
    await exists(join(distDir, 'assets/tiny-AbCd1234.js.gz')),
    false,
    'incompressible file should not have .gz sidecar',
  );
});

test('compressDist compresses text assets at maximum Brotli quality (11)', async (t) => {
  const distDir = await mkdtemp(join(tmpdir(), 'coco-brotli-quality-test-'));
  t.after(() => rm(distDir, { recursive: true, force: true }));

  const districts = [
    'Santa Cecilia Plaza',
    'Marigold Grand Bridge',
    'Rivera Workshop',
    'Ernesto Concert Tower',
    'Alebrije Courtyard',
    'Trolley Station North',
  ];
  const lines = [];
  for (let i = 0; i < 160; i += 1) {
    const district = districts[i % districts.length];
    const x = ((i * 37) % 240) - 120;
    const z = ((i * 53) % 180) - 90;
    const height = 4 + ((i * 19) % 28);
    lines.push(
      `export function buildLandmark${i}(scene, options = {}) {`,
      `  const label = "${district} Sector ${i}";`,
      `  const coords = { x: ${x}, y: ${(i % 7) * 1.5}, z: ${z}, height: ${height} };`,
      `  const palette = options.warm ? ["#ffbe55", "#f26b3a", "#3c1b52"] : ["#7ad0f5", "#f5d76e", "#2b1644"];`,
      `  return scene.register({ id: "landmark-${i}", label, coords, palette, walkable: ${i % 3 !== 0} });`,
      `}`,
    );
  }
  const raw = Buffer.from(`${lines.join('\n')}\n`);
  const assetPath = join(distDir, 'bundle.js');
  await writeFile(assetPath, raw);

  await compressDist(distDir);

  const actualBr = await readFile(`${assetPath}.br`);
  const expectedQ11 = brotliCompressSync(raw, {
    params: {
      [zlibConstants.BROTLI_PARAM_QUALITY]: zlibConstants.BROTLI_MAX_QUALITY,
      [zlibConstants.BROTLI_PARAM_MODE]: zlibConstants.BROTLI_MODE_TEXT,
      [zlibConstants.BROTLI_PARAM_SIZE_HINT]: raw.length,
    },
  });
  const q9Br = brotliCompressSync(raw, {
    params: {
      [zlibConstants.BROTLI_PARAM_QUALITY]: 9,
      [zlibConstants.BROTLI_PARAM_MODE]: zlibConstants.BROTLI_MODE_TEXT,
      [zlibConstants.BROTLI_PARAM_SIZE_HINT]: raw.length,
    },
  });

  assert.deepEqual(actualBr, expectedQ11, 'generated .br should match BROTLI_MAX_QUALITY (11)');
  assert.ok(
    actualBr.length < q9Br.length,
    `expected quality 11 (${actualBr.length} B) to be smaller than quality 9 (${q9Br.length} B)`,
  );
  assert.deepEqual(brotliDecompressSync(actualBr), raw);
});

test('negotiates br, gzip, and identity with original Content-Type and Vary: Accept-Encoding', async (t) => {
  const { port, fixtures } = await createFixtureServer(t);

  const cases = [
    { url: '/', key: 'index.html', type: /^text\/html\b/ },
    { url: '/favicon.svg', key: 'favicon.svg', type: /^image\/svg\+xml\b/ },
    { url: '/assets/index-CiOP5aQ1.css', key: 'assets/index-CiOP5aQ1.css', type: /^text\/css\b/ },
    {
      url: '/assets/index-z-xezBay.js',
      key: 'assets/index-z-xezBay.js',
      type: /^text\/javascript\b/,
    },
    {
      url: '/assets/district-client-34900999.json',
      key: 'assets/district-client-34900999.json',
      type: /^application\/json\b/,
    },
    {
      url: '/assets/draco_decoder-Z1_iN-Ht.wasm',
      key: 'assets/draco_decoder-Z1_iN-Ht.wasm',
      type: /^application\/wasm\b/,
    },
    {
      url: '/assets/ciudad.glb?v=20261220-coco-wonderland',
      key: 'assets/ciudad.glb',
      type: /^model\/gltf-binary\b/,
    },
    {
      url: '/assets/pdf.worker.min-CIqJB0yW.mjs',
      key: 'assets/pdf.worker.min-CIqJB0yW.mjs',
      type: /^text\/javascript\b/,
    },
    {
      url: '/assets/selfie-segmentation-a1b2c3d4/selfie_segmentation_landscape.tflite',
      key: 'assets/selfie-segmentation-a1b2c3d4/selfie_segmentation_landscape.tflite',
      type: /^application\/octet-stream\b/,
    },
    {
      url: '/assets/selfie-segmentation-a1b2c3d4/selfie_segmentation.binarypb',
      key: 'assets/selfie-segmentation-a1b2c3d4/selfie_segmentation.binarypb',
      type: /^application\/octet-stream\b/,
    },
  ];

  for (const { url, key, type } of cases) {
    const raw = fixtures[key];

    const brRes = await request(port, url, { headers: { 'Accept-Encoding': 'br, gzip, deflate' } });
    assert.equal(brRes.status, 200);
    assert.equal(brRes.headers['content-encoding'], 'br');
    assert.match(brRes.headers.vary ?? '', /\bAccept-Encoding\b/i);
    assert.match(brRes.headers['content-type'] ?? '', type);
    assert.ok(brRes.body.length < raw.length, `${url} br response should be smaller than raw`);
    assert.deepEqual(brotliDecompressSync(brRes.body), raw);

    const gzRes = await request(port, url, { headers: { 'Accept-Encoding': 'gzip' } });
    assert.equal(gzRes.status, 200);
    assert.equal(gzRes.headers['content-encoding'], 'gzip');
    assert.match(gzRes.headers.vary ?? '', /\bAccept-Encoding\b/i);
    assert.match(gzRes.headers['content-type'] ?? '', type);
    assert.ok(gzRes.body.length < raw.length, `${url} gzip response should be smaller than raw`);
    assert.deepEqual(gunzipSync(gzRes.body), raw);

    const idRes = await request(port, url, { headers: { 'Accept-Encoding': 'identity' } });
    assert.equal(idRes.status, 200);
    assert.equal(idRes.headers['content-encoding'], undefined);
    assert.match(idRes.headers.vary ?? '', /\bAccept-Encoding\b/i);
    assert.match(idRes.headers['content-type'] ?? '', type);
    assert.deepEqual(idRes.body, raw);
  }

  // Priority order: br preferred over gzip when both are equally weighted, q=0 disables br
  const reverseOrder = await request(port, '/', { headers: { 'Accept-Encoding': 'gzip, br' } });
  assert.equal(reverseOrder.headers['content-encoding'], 'br');

  const brDisabled = await request(port, '/', {
    headers: { 'Accept-Encoding': 'br;q=0, gzip;q=1' },
  });
  assert.equal(brDisabled.headers['content-encoding'], 'gzip');

  const bothDisabled = await request(port, '/', {
    headers: { 'Accept-Encoding': 'br;q=0, gzip;q=0' },
  });
  assert.equal(bothDisabled.headers['content-encoding'], undefined);
  assert.deepEqual(bothDisabled.body, fixtures['index.html']);
});

test('emits immutable, no-cache, and short-lived Cache-Control headers per asset class', async (t) => {
  const { port } = await createFixtureServer(t);

  const checks = [
    ['/', 'no-cache'],
    ['/index.html', 'no-cache'],
    ['/assets/index-CiOP5aQ1.css', 'public, max-age=31536000, immutable'],
    ['/assets/index-z-xezBay.js', 'public, max-age=31536000, immutable'],
    ['/assets/district-client-34900999.json', 'public, max-age=31536000, immutable'],
    ['/assets/draco_decoder-Z1_iN-Ht.wasm', 'public, max-age=31536000, immutable'],
    ['/assets/ciudad.glb?v=20261220-coco-wonderland', 'public, max-age=31536000, immutable'],
    ['/assets/ciudad.glb', 'no-cache'],
    ['/assets/ciudad.glb?v=', 'no-cache'],
    ['/assets/pdf.worker.min-CIqJB0yW.mjs', 'public, max-age=31536000, immutable'],
    [
      '/assets/selfie-segmentation-a1b2c3d4/selfie_segmentation.js',
      'public, max-age=31536000, immutable',
    ],
    [
      '/assets/selfie-segmentation-a1b2c3d4/selfie_segmentation_landscape.tflite',
      'public, max-age=31536000, immutable',
    ],
    [
      '/assets/selfie-segmentation-a1b2c3d4/selfie_segmentation.binarypb',
      'public, max-age=31536000, immutable',
    ],
    ['/assets/selfie-segmentation/selfie_segmentation.js', 'public, max-age=3600'],
    ['/favicon.svg', 'public, max-age=3600'],
  ];

  for (const [url, expectedCacheControl] of checks) {
    const res = await request(port, url, { headers: { 'Accept-Encoding': 'br, gzip' } });
    assert.equal(res.status, 200, `${url} should return 200`);
    assert.equal(
      res.headers['cache-control'],
      expectedCacheControl,
      `${url} Cache-Control mismatch`,
    );
  }
});

test('blocks direct .br/.gz requests and preserves security headers, HEAD, and Range behavior', async (t) => {
  const { port, fixtures } = await createFixtureServer(t);

  for (const blocked of [
    '/index.html.br',
    '/index.html.gz',
    '/assets/district-client-34900999.json.br',
    '/assets/district-client-34900999.json.gz',
    '/assets/ciudad.glb.br',
    '/assets/ciudad.glb.GZ',
  ]) {
    const res = await request(port, blocked);
    assert.equal(res.status, 404, `${blocked} must not be served directly`);
  }

  const headRes = await request(port, '/assets/index-z-xezBay.js', {
    method: 'HEAD',
    headers: { 'Accept-Encoding': 'br, gzip' },
  });
  assert.equal(headRes.status, 200);
  assert.equal(headRes.body.length, 0);
  assert.equal(headRes.headers['content-encoding'], 'br');
  assert.equal(headRes.headers['cache-control'], 'public, max-age=31536000, immutable');
  assert.match(headRes.headers['content-security-policy'] ?? '', /default-src 'self'/);
  assert.equal(headRes.headers['x-content-type-options'], 'nosniff');

  const rangeRes = await request(port, '/assets/ciudad.glb?v=20261220-coco-wonderland', {
    headers: { 'Accept-Encoding': 'br, gzip', Range: 'bytes=0-15' },
  });
  assert.equal(rangeRes.status, 206);
  assert.equal(rangeRes.headers['content-encoding'], undefined);
  assert.equal(
    rangeRes.headers['content-range'],
    `bytes 0-15/${fixtures['assets/ciudad.glb'].length}`,
  );
  assert.deepEqual(rangeRes.body, fixtures['assets/ciudad.glb'].subarray(0, 16));
});

test('createCityServer starts cleanly even if dist directory does not exist yet', async (t) => {
  const server = createCityServer(null, { distDir: join(tmpdir(), 'nonexistent-coco-dist-dir') });
  server.http.listen(0, '127.0.0.1');
  await once(server.http, 'listening');
  t.after(() => {
    if (server.http.listening) return server.stop();
  });

  const res = await request(server.http.address().port, '/');
  assert.equal(res.status, 404);
});

test('index.html exposes #names container without aria-hidden="true"', async () => {
  const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
  const match = html.match(/<div\b[^>]*\bid=["']names["'][^>]*>/i);
  assert.ok(match, 'expected <div id="names"> in index.html');
  assert.doesNotMatch(
    match[0],
    /\baria-hidden=["']true["']/i,
    '#names must not set aria-hidden="true" so remote visitor nameplate buttons stay accessible',
  );
});
