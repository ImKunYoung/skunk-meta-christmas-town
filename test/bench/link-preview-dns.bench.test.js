import assert from 'node:assert/strict';
import dgram from 'node:dgram';
import { Resolver } from 'node:dns/promises';
import { once } from 'node:events';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { test } from 'node:test';
import express from 'express';
import {
  createLinkPreviewService,
  LINK_PREVIEW_MAX_CONCURRENT,
} from '../../server/link-preview.js';
import { hashPasscode } from '../../server/room.js';
import { createStaticMiddleware } from '../../server/static.js';

test('16 hung c-ares link preview lookups keep express.static and hashPasscode responsive and cancel at timeout', async (t) => {
  const dnsSocket = dgram.createSocket('udp4');
  await new Promise((resolve) => dnsSocket.bind(0, '127.0.0.1', resolve));
  const { port: dnsPort } = dnsSocket.address();
  t.after(
    () =>
      new Promise((resolve) => {
        try {
          dnsSocket.close(() => resolve());
        } catch {
          resolve();
        }
      }),
  );

  const staticDir = mkdtempSync(join(tmpdir(), 'coco-dns-bench-'));
  writeFileSync(join(staticDir, 'asset.txt'), 'x'.repeat(16 * 1024), 'utf8');
  t.after(() => rmSync(staticDir, { recursive: true, force: true }));

  const app = express();
  app.use(createStaticMiddleware(staticDir));
  const staticServer = http.createServer(app);
  staticServer.listen(0, '127.0.0.1');
  await once(staticServer, 'listening');
  const { port: staticPort } = staticServer.address();
  t.after(() => new Promise((resolve) => staticServer.close(resolve)));

  const timeoutMs = 350;
  const service = createLinkPreviewService({
    createResolver: () => {
      const resolver = new Resolver();
      resolver.setServers([`127.0.0.1:${dnsPort}`]);
      return resolver;
    },
    timeoutMs,
    maxConcurrent: LINK_PREVIEW_MAX_CONCURRENT,
    httpRequest: () => {
      throw new Error('httpRequest must not run for hung DNS lookups');
    },
  });
  t.after(() => service.close());

  // Warm up static endpoint once before measuring.
  const warmup = await fetch(`http://127.0.0.1:${staticPort}/asset.txt`);
  assert.equal(warmup.status, 200);
  await warmup.text();

  // Launch 16 concurrent hung link preview lookups (32 c-ares A/AAAA queries).
  const lookupStart = performance.now();
  const hungPromises = [];
  for (let i = 0; i < LINK_PREVIEW_MAX_CONCURRENT; i += 1) {
    hungPromises.push(service.resolve(`http://hung-${i}.example.test/page`));
  }
  assert.equal(service.inFlightCount, LINK_PREVIEW_MAX_CONCURRENT);

  // Measure express.static GET latency while all 16 lookups are hung.
  const staticLatencies = [];
  for (let i = 0; i < 4; i += 1) {
    const t0 = performance.now();
    const res = await fetch(`http://127.0.0.1:${staticPort}/asset.txt`);
    assert.equal(res.status, 200);
    await res.text();
    staticLatencies.push(performance.now() - t0);
  }
  const maxStaticMs = Math.max(...staticLatencies);

  // Measure hashPasscode (crypto.scrypt on libuv threadpool) while all 16 lookups are hung.
  const scryptStart = performance.now();
  const hashed = await hashPasscode('bench-passcode');
  const scryptMs = performance.now() - scryptStart;
  assert.ok(Buffer.isBuffer(hashed.hash) && hashed.hash.length === 32);

  // Verify all 16 hung lookups cancel cleanly at timeoutMs and free all in-flight slots.
  const results = await Promise.all(hungPromises);
  const totalLookupMs = performance.now() - lookupStart;

  assert.deepEqual(results, new Array(LINK_PREVIEW_MAX_CONCURRENT).fill(null));
  assert.equal(service.inFlightCount, 0);
  assert.ok(
    maxStaticMs < 100,
    `expected express.static max latency < 100ms during 16 hung DNS queries, got ${maxStaticMs.toFixed(1)}ms`,
  );
  assert.ok(
    scryptMs < 250,
    `expected hashPasscode latency < 250ms during 16 hung DNS queries, got ${scryptMs.toFixed(1)}ms`,
  );
  assert.ok(
    totalLookupMs < 1_500,
    `expected all 16 hung DNS queries to abort near ${timeoutMs}ms, took ${totalLookupMs.toFixed(1)}ms`,
  );
});
