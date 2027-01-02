import assert from 'node:assert/strict';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import district from '../shared/district.json' with { type: 'json' };
import {
  benchCount as serverBenchCount,
  eventCount as serverEventCount,
  npcCount as serverNpcCount,
} from '../shared/navigation.js';

const rootDir = fileURLToPath(new URL('..', import.meta.url));

async function withDevNavClient(run) {
  const server = await createServer({
    root: rootDir,
    configFile: path.join(rootDir, 'vite.config.js'),
    logLevel: 'silent',
    server: { middlewareMode: true },
  });
  try {
    const mod = await server.ssrLoadModule('/shared/navigation-client.js');
    return await run({ server, mod });
  } finally {
    await server.close();
  }
}

function createMiddlewareFetcher(server) {
  return async (url) => {
    const chunks = [];
    const headers = new Map();
    let status = 200;
    await new Promise((resolve, reject) => {
      const req = { url, method: 'GET', headers: {} };
      const res = {
        setHeader(name, value) {
          headers.set(String(name).toLowerCase(), value);
        },
        getHeader(name) {
          return headers.get(String(name).toLowerCase());
        },
        writeHead(code) {
          status = code;
        },
        set statusCode(code) {
          status = code;
        },
        get statusCode() {
          return status;
        },
        write(chunk) {
          chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
        },
        end(chunk) {
          if (chunk) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
          resolve();
        },
      };
      server.middlewares(req, res, (err) => {
        if (err) reject(err);
        else {
          status = 404;
          resolve();
        }
      });
    });
    const body = Buffer.concat(chunks);
    return {
      ok: status >= 200 && status < 300,
      status,
      headers,
      json: async () => JSON.parse(body.toString('utf8')),
      arrayBuffer: async () =>
        body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength),
    };
  };
}

test('shared/navigation.js exports benchCount, eventCount, and npcCount matching district.json', () => {
  assert.equal(serverBenchCount, district.benches.length);
  assert.equal(serverEventCount, district.events.length);
  assert.equal(serverNpcCount, district.npcs.length);
});

test('loadDistrictArrival hydrates arrival exports without loading walks or quads, then loadDistrictNav hydrates full navigation', async () => {
  const prevFetch = globalThis.fetch;
  await withDevNavClient(async ({ server, mod }) => {
    const requestedUrls = [];
    const responseHeaders = new Map();
    const middlewareFetch = createMiddlewareFetcher(server);
    globalThis.fetch = async (url) => {
      const target = String(url);
      requestedUrls.push(target);
      const res = await middlewareFetch(target);
      responseHeaders.set(target, res.headers);
      return res;
    };

    try {
      const [a1, a2] = await Promise.all([mod.loadDistrictArrival(), mod.loadDistrictArrival()]);
      assert.equal(a1, a2, 'loadDistrictArrival must deduplicate concurrent calls');
      assert.deepEqual(requestedUrls, [
        '/assets/district-arrival.json',
        '/assets/district-arrival.bin',
      ]);
      assert.equal(
        responseHeaders.get('/assets/district-arrival.bin')?.get('content-type'),
        'application/octet-stream',
      );
      assert.equal(
        responseHeaders.get('/assets/district-arrival.bin')?.get('cache-control'),
        'no-store',
      );

      assert.equal(mod.spots.length, district.spots.length);
      assert.equal(mod.spots[0].id, district.spots[0].id);
      assert.equal(mod.spots[0].kind, district.spots[0].kind);
      assert.equal(mod.spots[0].event, district.spots[0].event);
      assert.equal(mod.npcs.length, 0, 'npcs must remain empty after loadDistrictArrival()');
      assert.equal(mod.fountains.length, district.fountains.length);
      assert.equal(mod.doorwayCount, district.entrances.length);
      assert.equal(mod.benchCount, district.benches.length);
      assert.equal(mod.eventCount, district.events.length);
      assert.equal(mod.npcCount, district.npcs.length);
      const navCorePath = path.join(rootDir, 'shared', 'navigation-core.js');
      const isNavCoreEvaluated = () =>
        [...(server.moduleGraph.getModulesByFile(navCorePath) ?? [])].some((m) =>
          Boolean(m.ssrModule),
        );

      assert.ok(mod.allTransitPlatforms().length >= 8, 'allTransitPlatforms works after arrival');
      assert.equal(
        isNavCoreEvaluated(),
        false,
        'loadDistrictArrival must not evaluate shared/navigation-core.js',
      );

      // Spatial query proxies must return exact empty-district defaults before loadDistrictNav().
      assert.equal(mod.isIndexed(), false);
      assert.equal(mod.canStand(0, 74, 0.9), false);
      assert.equal(mod.regionAt(0, 74, 0.9), undefined);
      assert.equal(mod.floorAt(0, 74, 0.9), undefined);
      assert.equal(mod.moveFloor(0, 74, 0, 75, 0.9), undefined);
      assert.equal(mod.resolveSlidingStep(0, 74, 0.9, 0, 1), null);
      assert.equal(mod.findStandableOffset(0, 74, 0.9), null);
      assert.equal(mod.clipCameraSegment(0, 74, 2.5, 0, 70, 2.5), 1);

      // Navigation arrays must remain empty before loadDistrictNav() runs.
      assert.equal(mod.walks.length, 0, 'walks must remain empty after loadDistrictArrival()');
      assert.equal(mod.quads.length, 0, 'quads must remain empty after loadDistrictArrival()');
      assert.equal(mod.benches.length, 0, 'benches must remain empty after loadDistrictArrival()');
      assert.equal(mod.events.length, 0, 'events must remain empty after loadDistrictArrival()');
      assert.equal(
        mod.speakers.length,
        0,
        'speakers must remain empty after loadDistrictArrival()',
      );
      assert.equal(
        mod.alebrijes.length,
        0,
        'alebrijes must remain empty after loadDistrictArrival()',
      );

      const [n1, n2] = await Promise.all([mod.loadDistrictNav(), mod.loadDistrictNav()]);
      assert.equal(n1, n2, 'loadDistrictNav must deduplicate concurrent calls');
      assert.deepEqual(requestedUrls, [
        '/assets/district-arrival.json',
        '/assets/district-arrival.bin',
        '/assets/district-nav.json',
        '/assets/district-nav.bin',
      ]);
      assert.equal(
        isNavCoreEvaluated(),
        true,
        'loadDistrictNav must dynamically evaluate shared/navigation-core.js',
      );
      assert.equal(
        mod.isIndexed(),
        false,
        'spatial index must stay lazy immediately after loadDistrictNav()',
      );

      assert.equal(mod.walks.length, district.walks.length);
      assert.equal(mod.quads.length, district.quads.length);
      assert.equal(mod.benches.length, district.benches.length);
      assert.equal(mod.events.length, district.events.length);
      assert.equal(mod.speakers.length, district.speakers.length);
      assert.equal(mod.alebrijes.length, district.alebrijes.length);
      assert.equal(mod.regionAt(0, 74, 0.9)?.[0], 'Plaza of Memories');
      assert.equal(mod.isIndexed(), true, 'first spatial query must build the spatial index');
      assert.equal(mod.floorAt(0, 74, 0.9), 0.9);
      assert.equal(mod.canStand(0, 74, 0.9), true);
      assert.ok(
        mod.allTransitPlatforms().length >= 8,
        'allTransitPlatforms must remain intact after loadDistrictNav()',
      );

      // loadDistrictNpcs() deduplicates concurrent calls and hydrates all NPCs + patrol paths.
      const [npcs1, npcs2] = await Promise.all([mod.loadDistrictNpcs(), mod.loadDistrictNpcs()]);
      assert.equal(npcs1, npcs2, 'loadDistrictNpcs must deduplicate concurrent calls');
      assert.deepEqual(requestedUrls, [
        '/assets/district-arrival.json',
        '/assets/district-arrival.bin',
        '/assets/district-nav.json',
        '/assets/district-nav.bin',
        '/assets/district-npcs.json',
        '/assets/district-npcs.bin',
      ]);
      assert.equal(
        responseHeaders.get('/assets/district-npcs.bin')?.get('content-type'),
        'application/octet-stream',
      );
      assert.equal(
        responseHeaders.get('/assets/district-npcs.bin')?.get('cache-control'),
        'no-store',
      );
      assert.equal(mod.npcs.length, district.npcs.length);
      assert.equal(mod.npcs[0].id, district.npcs[0].id);
      assert.equal(mod.npcs[0].hat, district.npcs[0].hat);
      assert.equal(mod.npcs[0].prop, district.npcs[0].prop);
      assert.ok(Array.isArray(mod.npcs[0].path[0]), 'expected expanded 3D NPC path points');

      // loadDistrict() reuses cached arrival, nav, and npcs promises without extra fetches.
      const combined = await mod.loadDistrict();
      assert.equal(requestedUrls.length, 6);
      assert.equal(combined.spots.length, district.spots.length);
      assert.equal(combined.walks.length, district.walks.length);
      assert.equal(combined.npcs.length, district.npcs.length);
    } finally {
      globalThis.fetch = prevFetch;
    }
  });
});

test('loadDistrictArrival, loadDistrictNav, and loadDistrictNpcs clear cached promises on fetch failure so retries succeed', async () => {
  const prevFetch = globalThis.fetch;
  await withDevNavClient(async ({ server, mod }) => {
    const middlewareFetch = createMiddlewareFetcher(server);
    let arrivalAttempts = 0;
    let navAttempts = 0;
    let npcsAttempts = 0;
    globalThis.fetch = async (url) => {
      const target = String(url);
      if (target === '/assets/district-arrival.json') {
        arrivalAttempts += 1;
        if (arrivalAttempts === 1) return { ok: false, status: 503 };
      }
      if (target === '/assets/district-nav.json') {
        navAttempts += 1;
        if (navAttempts === 1) return { ok: false, status: 502 };
      }
      if (target === '/assets/district-npcs.json') {
        npcsAttempts += 1;
        if (npcsAttempts === 1) return { ok: false, status: 504 };
      }
      return middlewareFetch(target);
    };

    try {
      await assert.rejects(
        () => mod.loadDistrictArrival(),
        /Failed to fetch district data \(503\)/,
      );
      await mod.loadDistrictArrival();
      assert.equal(arrivalAttempts, 2);
      assert.equal(mod.spots.length, district.spots.length);
      assert.equal(mod.npcCount, district.npcs.length);
      assert.equal(mod.npcs.length, 0);

      await assert.rejects(() => mod.loadDistrictNav(), /Failed to fetch district data \(502\)/);
      await mod.loadDistrictNav();
      assert.equal(navAttempts, 2);
      assert.equal(mod.walks.length, district.walks.length);
      assert.equal(mod.regionAt(0, 74, 0.9)?.[0], 'Plaza of Memories');

      await assert.rejects(() => mod.loadDistrictNpcs(), /Failed to fetch district data \(504\)/);
      await mod.loadDistrictNpcs();
      assert.equal(npcsAttempts, 2);
      assert.equal(mod.npcs.length, district.npcs.length);
      for (const expectedNpc of district.npcs) {
        const hydrated = mod.npcs.find((n) => n.id === expectedNpc.id);
        assert.ok(hydrated, `expected hydrated NPC ${expectedNpc.id}`);
        if (Number.isFinite(expectedNpc.facingYaw)) {
          assert.ok(
            Math.abs(hydrated.facingYaw - expectedNpc.facingYaw) <= 0.01,
            `expected facingYaw to round-trip within 0.01 rad for ${expectedNpc.id}, got ${hydrated.facingYaw} vs ${expectedNpc.facingYaw}`,
          );
        } else {
          assert.equal(
            hydrated.facingYaw,
            undefined,
            `expected facingYaw to remain omitted for ${expectedNpc.id}`,
          );
        }
      }
    } finally {
      globalThis.fetch = prevFetch;
    }
  });
});
