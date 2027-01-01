import assert from 'node:assert/strict';
import dgram from 'node:dgram';
import { Resolver } from 'node:dns/promises';
import http from 'node:http';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import {
  createLinkPreviewService,
  decodeHtmlEntities,
  extractHtmlMetadata,
  isBlockedHostname,
  isBlockedIp,
  LINK_PREVIEW_MAX_CONCURRENT,
} from '../server/link-preview.js';
import {
  extractFirstExternalUrl,
  isAllowedLinkPreviewPort,
  normalizeLinkPreview,
} from '../shared/chat-link-preview.js';
import { createChatChannelStore } from '../src/chat-channels.js';
import { populateChatLine } from '../src/chat-format.js';
import { createChatFakeDom } from './helpers/chat-fake-dom.js';
import { joinRoomClient, startRoomServer } from './helpers/room-ws-harness.js';

async function startMockMetadataServer(t, handler) {
  const server = http.createServer(handler);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  t.after(() => new Promise((resolve) => server.close(resolve)));
  return { server, port };
}

function createRoutedHttpRequest(localPort) {
  return (options, cb) => {
    const routedOptions = {
      ...options,
      hostname: '127.0.0.1',
      port: localPort,
      lookup(_host, opts, lookupCb) {
        const callback = typeof opts === 'function' ? opts : lookupCb;
        if (typeof opts === 'object' && opts?.all) {
          callback(null, [{ address: '127.0.0.1', family: 4 }]);
        } else {
          callback(null, '127.0.0.1', 4);
        }
      },
    };
    return http.request(routedOptions, cb);
  };
}

test('extractFirstExternalUrl skips same-origin landmark links and trims punctuation', () => {
  const sameOrigins = ['http://localhost:4173', 'https://coco.example.com'];
  assert.equal(
    extractFirstExternalUrl('Warp here http://localhost:4173/?room=main&spot=fountain', {
      sameOrigins,
    }),
    null,
  );
  assert.equal(
    extractFirstExternalUrl(
      'Meet at https://coco.example.com/?room=main&spot=plaza then check (https://github.com/team/world-app/pull/412).',
      { sameOrigins },
    ),
    'https://github.com/team/world-app/pull/412',
  );
  assert.equal(extractFirstExternalUrl('javascript:alert(1) data:text/html,hi'), null);
});

test('extractFirstExternalUrl and normalizeLinkPreview restrict URLs to standard web ports', () => {
  assert.equal(isAllowedLinkPreviewPort(new URL('http://example.test/')), true);
  assert.equal(isAllowedLinkPreviewPort(new URL('http://example.test:80/')), true);
  assert.equal(isAllowedLinkPreviewPort(new URL('https://example.test/')), true);
  assert.equal(isAllowedLinkPreviewPort(new URL('https://example.test:443/')), true);
  assert.equal(isAllowedLinkPreviewPort({ protocol: 'http:', port: '80' }), true);
  assert.equal(isAllowedLinkPreviewPort({ protocol: 'https:', port: '443' }), true);
  assert.equal(isAllowedLinkPreviewPort(new URL('http://example.test:443/')), false);
  assert.equal(isAllowedLinkPreviewPort(new URL('https://example.test:80/')), false);
  assert.equal(isAllowedLinkPreviewPort(new URL('http://example.test:6379/ping')), false);
  assert.equal(isAllowedLinkPreviewPort(new URL('https://example.test:8443/')), false);
  assert.equal(isAllowedLinkPreviewPort({ protocol: 'ftp:', port: '' }), false);
  assert.equal(isAllowedLinkPreviewPort(null), false);

  assert.equal(
    extractFirstExternalUrl('Check http://example.test/path'),
    'http://example.test/path',
  );
  assert.equal(
    extractFirstExternalUrl('Check http://example.test:80/path'),
    'http://example.test/path',
  );
  assert.equal(
    extractFirstExternalUrl('Check https://example.test/path'),
    'https://example.test/path',
  );
  assert.equal(
    extractFirstExternalUrl('Check https://example.test:443/path'),
    'https://example.test/path',
  );

  for (const blocked of [
    'http://example.test:443/',
    'https://example.test:80/',
    'http://example.test:6379/ping',
    'https://example.test:8443/probe',
  ]) {
    assert.equal(extractFirstExternalUrl(`Check ${blocked}`), null, `expected ${blocked} rejected`);
    assert.equal(
      normalizeLinkPreview({ url: blocked, title: 'Blocked' }),
      null,
      `expected normalizeLinkPreview to reject ${blocked}`,
    );
  }

  assert.equal(
    extractFirstExternalUrl('Skip http://example.test:6379/ping then https://example.test:443/ok'),
    'https://example.test/ok',
  );
});

test('normalizeLinkPreview validates protocol, trims whitespace, and falls back title to domain', () => {
  assert.equal(normalizeLinkPreview({ url: 'javascript:alert(1)', title: 'Bad' }), null);
  const normalized = normalizeLinkPreview({
    url: 'https://www.github.com/team/world-app/pull/412',
    title: '  Tune\n\tmarigold   bloom  ',
    description: 'Adjusts lantern\nfalloff around the fountain.',
    siteName: '  GitHub  ',
  });
  assert.deepEqual(normalized, {
    url: 'https://www.github.com/team/world-app/pull/412',
    domain: 'github.com',
    siteName: 'GitHub',
    title: 'Tune marigold bloom',
    description: 'Adjusts lantern falloff around the fountain.',
  });
  const fallback = normalizeLinkPreview({
    url: 'https://docs.example.org/guide',
    title: '   ',
  });
  assert.equal(fallback.title, 'docs.example.org');
  assert.equal(fallback.domain, 'docs.example.org');
});

test('SSRF guards block loopback, RFC 1918, link-local, metadata, multicast, and IPv6 private ranges', () => {
  for (const blocked of [
    '0.0.0.0',
    '10.0.0.1',
    '100.64.0.1',
    '127.0.0.1',
    '127.255.255.254',
    '169.254.169.254',
    '172.16.0.1',
    '172.31.255.255',
    '192.168.1.10',
    '224.0.0.1',
    '255.255.255.255',
    '::',
    '::1',
    'fc00::1',
    'fd12:3456::1',
    'fe80::1',
    'ff02::1',
    '::ffff:127.0.0.1',
    '::ffff:169.254.169.254',
    '::ffff:10.0.0.5',
    '64:ff9b::192.168.1.1',
    '64:ff9b::93.184.216.34',
    '64:ff9b:1::a9fe:a9fe',
    '2002:7f00:0001::1',
    '2001:0000:4136:e378:8000:63bf:3fff:fdd2',
    '::ffff:0:127.0.0.1',
    '::93.184.216.34',
    '2001:2::1',
    '2001:10::1',
    '2001:20::1',
    '2001:db8::1',
    '3fff::1',
    '3fff:0fff::1',
    'fe80::1%eth0',
    '2606:2800:220:1::1%lo0',
  ]) {
    assert.equal(isBlockedIp(blocked), true, `expected ${blocked} to be blocked`);
  }

  for (const allowed of [
    '1.1.1.1',
    '93.184.216.34',
    '140.82.121.4',
    '2606:2800:220:1::1',
    '2001:4860:4860::8888',
    '::ffff:93.184.216.34',
  ]) {
    assert.equal(isBlockedIp(allowed), false, `expected ${allowed} to be allowed`);
  }

  for (const host of [
    'localhost',
    'sub.localhost',
    'printer.local',
    'metadata.google.internal',
    '127.0.0.1',
    '169.254.169.254',
    '[::1]',
    '[64:ff9b:1::a9fe:a9fe]',
    '[2002:7f00:0001::1]',
    '[fe80::1%eth0]',
  ]) {
    assert.equal(isBlockedHostname(host), true, `expected ${host} to be blocked`);
  }
  assert.equal(isBlockedHostname('github.com'), false);
});

test('createLinkPreviewService blocks special-use IPv6 literals and DNS results before httpRequest', async (t) => {
  const blockedIpv6Cases = [
    { host: 'nat64-local.example.test', address: '64:ff9b:1::a9fe:a9fe' },
    { host: 'sixtofour.example.test', address: '2002:7f00:0001::1' },
    { host: 'teredo.example.test', address: '2001:0000:4136:e378:8000:63bf:3fff:fdd2' },
    { host: 'v4translated.example.test', address: '::ffff:0:127.0.0.1' },
    { host: 'benchmark.example.test', address: '2001:2::1' },
    { host: 'orchid.example.test', address: '2001:10::1' },
    { host: 'orchid2.example.test', address: '2001:20::1' },
    { host: 'doc3fff.example.test', address: '3fff::1' },
  ];
  const dnsMap = new Map(blockedIpv6Cases.map((entry) => [entry.host, entry.address]));

  let outboundCalls = 0;
  const service = createLinkPreviewService({
    lookup: async (hostname) => {
      const address = dnsMap.get(hostname);
      if (address) return [{ address, family: 6 }];
      return [{ address: '2606:2800:220:1::1', family: 6 }];
    },
    httpRequest: () => {
      outboundCalls += 1;
      throw new Error('httpRequest must not be called for blocked IPv6 ranges');
    },
    httpsRequest: () => {
      outboundCalls += 1;
      throw new Error('httpsRequest must not be called for blocked IPv6 ranges');
    },
  });
  t.after(() => service.close());

  for (const { host, address } of blockedIpv6Cases) {
    assert.equal(
      await service.resolve(`http://${host}/canary`),
      null,
      `expected DNS result ${address} for ${host} to be blocked`,
    );
    assert.equal(
      await service.resolve(`http://[${address}]/canary`),
      null,
      `expected literal IPv6 ${address} to be blocked`,
    );
  }
  assert.equal(outboundCalls, 0);

  // End-to-end check over /room WebSocket for both literal and DNS-resolved NAT64 IPv6
  let wsOutboundCalls = 0;
  const { origin } = await startRoomServer(t, {
    linkPreviewOptions: {
      lookup: async () => [{ address: '64:ff9b:1::a9fe:a9fe', family: 6 }],
      httpRequest: () => {
        wsOutboundCalls += 1;
        throw new Error('httpRequest must not be called for blocked IPv6');
      },
      httpsRequest: () => {
        wsOutboundCalls += 1;
        throw new Error('httpsRequest must not be called for blocked IPv6');
      },
    },
  });
  const alice = await joinRoomClient(t, origin, 'Alice');
  t.after(() => alice.ws.close());

  alice.send({ type: 'chat', text: 'Check http://[64:ff9b:1::a9fe:a9fe]/canary' });
  await alice.nextPacket('chat');
  await alice.expectNone('chat_link_preview', 100);

  await delay(450);
  alice.send({ type: 'chat', text: 'Check http://nat64-local.example.test/canary' });
  await alice.nextPacket('chat');
  await alice.expectNone('chat_link_preview', 100);
  assert.equal(wsOutboundCalls, 0);
});

test('extractHtmlMetadata parses Open Graph, falls back to title/meta description/hostname, and decodes entities', () => {
  assert.equal(decodeHtmlEntities('A &amp; B &mdash; &#39;ok&#39; &#x2192;'), "A & B — 'ok' →");

  const ogHtml = `<!doctype html><html><head>
    <meta property="og:site_name" content="GitHub" />
    <meta content="Tune marigold &amp; lantern bloom (#412)" property="og:title" />
    <meta property="og:description" content="Adjusts falloff &amp; trims cost by 18%." />
    <title>Fallback title</title>
  </head><body></body></html>`;
  const og = extractHtmlMetadata(ogHtml, 'https://github.com/team/world-app/pull/412');
  assert.deepEqual(og, {
    url: 'https://github.com/team/world-app/pull/412',
    domain: 'github.com',
    siteName: 'GitHub',
    title: 'Tune marigold & lantern bloom (#412)',
    description: 'Adjusts falloff & trims cost by 18%.',
  });

  const fallbackHtml = `<html><head>
    <title>Design Doc &#8212; Plaza</title>
    <meta name="description" content="Lighting spec for the central fountain." />
  </head></html>`;
  const fallback = extractHtmlMetadata(fallbackHtml, 'https://www.example.org/spec');
  assert.deepEqual(fallback, {
    url: 'https://www.example.org/spec',
    domain: 'example.org',
    title: 'Design Doc — Plaza',
    description: 'Lighting spec for the central fountain.',
  });

  const bare = extractHtmlMetadata(
    '<html><head></head><body>Hello</body></html>',
    'https://example.net/x',
  );
  assert.deepEqual(bare, {
    url: 'https://example.net/x',
    domain: 'example.net',
    title: 'example.net',
  });
});

test('createLinkPreviewService enforces redirects, SSRF redirect blocking, content-type, 64 KiB cap, timeout, and LRU cache', async (t) => {
  let requestCount = 0;
  const { port } = await startMockMetadataServer(t, (req, res) => {
    requestCount += 1;
    if (req.url === '/ok') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(
        '<html><head><meta property="og:title" content="Plaza PR #412"><meta property="og:description" content="Marigold lighting pass."></head><body></body></html>',
      );
      return;
    }
    if (req.url === '/r1') {
      res.writeHead(302, { Location: '/r2' });
      res.end();
      return;
    }
    if (req.url === '/r2') {
      res.writeHead(302, { Location: '/r3' });
      res.end();
      return;
    }
    if (req.url === '/r3') {
      res.writeHead(302, { Location: '/ok' });
      res.end();
      return;
    }
    if (req.url === '/r4') {
      res.writeHead(302, { Location: '/r1' });
      res.end();
      return;
    }
    if (req.url === '/ssrf-redirect') {
      res.writeHead(302, { Location: 'http://169.254.169.254/latest/meta-data/' });
      res.end();
      return;
    }
    if (req.url === '/image') {
      res.writeHead(200, { 'Content-Type': 'image/png' });
      res.end(Buffer.alloc(128));
      return;
    }
    if (req.url === '/huge') {
      res.writeHead(200, { 'Content-Type': 'text/html' });
      const padding = 'a'.repeat(70 * 1024);
      res.end(
        `<html><head><title>Before Cap</title>${padding}<meta property="og:title" content="After Cap"></head></html>`,
      );
      return;
    }
    if (req.url === '/slow') {
      // Never respond before timeout
      return;
    }
    res.writeHead(404, { 'Content-Type': 'text/html' });
    res.end('Not found');
  });

  let clock = 10_000;
  const service = createLinkPreviewService({
    lookup: async (hostname) => {
      if (hostname === 'rebind.test') return [{ address: '127.0.0.1', family: 4 }];
      return [{ address: '93.184.216.34', family: 4 }];
    },
    httpRequest: createRoutedHttpRequest(port),
    timeoutMs: 250,
    maxCacheEntries: 3,
    cacheTtlMs: 1_000,
    now: () => clock,
  });
  t.after(() => service.close());

  // Positive fetch + cache hit
  const p1 = await service.resolve('http://example.test/ok');
  assert.equal(p1.title, 'Plaza PR #412');
  assert.equal(p1.domain, 'example.test');
  const countAfterFirst = requestCount;
  const p1Cached = await service.resolve('http://example.test/ok');
  assert.deepEqual(p1Cached, p1);
  assert.equal(requestCount, countAfterFirst, 'expected second resolve to hit cache');

  // 3 redirects succeed, 4th redirect fails
  const r3 = await service.resolve('http://example.test/r1');
  assert.equal(r3?.title, 'Plaza PR #412');
  const r4 = await service.resolve('http://example.test/r4');
  assert.equal(r4, null);

  // SSRF blocked via DNS and via redirect hop
  assert.equal(await service.resolve('http://rebind.test/ok'), null);
  assert.equal(await service.resolve('http://example.test/ssrf-redirect'), null);

  // Non-HTML rejected and negative-cached
  assert.equal(await service.resolve('http://example.test/image'), null);
  const countAfterImage = requestCount;
  assert.equal(await service.resolve('http://example.test/image'), null);
  assert.equal(requestCount, countAfterImage, 'expected non-HTML negative result to be cached');

  // 64 KiB body cap prevents reading past limit
  const huge = await service.resolve('http://example.test/huge');
  assert.equal(huge?.title, 'Before Cap');

  // Timeout aborts cleanly
  assert.equal(await service.resolve('http://example.test/slow'), null);

  // LRU cache cap (maxCacheEntries = 3)
  assert.ok(service.cacheSize <= 3);

  // TTL expiry triggers re-fetch
  clock += 2_000;
  const countBeforeExpiry = requestCount;
  const refreshed = await service.resolve('http://example.test/ok');
  assert.equal(refreshed?.title, 'Plaza PR #412');
  assert.equal(requestCount, countBeforeExpiry + 1);
});

test('createLinkPreviewService enforces global maxConcurrent cap, coalesces in-flight duplicates, and skips negative caching on drop', async (t) => {
  let activeRequests = 0;
  let peakConcurrent = 0;
  let totalRequests = 0;
  const pendingResponses = [];

  const { port } = await startMockMetadataServer(t, (req, res) => {
    totalRequests += 1;
    activeRequests += 1;
    peakConcurrent = Math.max(peakConcurrent, activeRequests);
    const urlPath = req.url ?? '/';
    const finish = () => {
      activeRequests -= 1;
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(`<html><head><title>Preview ${urlPath}</title></head><body></body></html>`);
    };
    if (urlPath === '/timeout') {
      res.on('close', () => {
        activeRequests = Math.max(0, activeRequests - 1);
      });
      return;
    }
    pendingResponses.push(finish);
  });

  const defaultService = createLinkPreviewService();
  t.after(() => defaultService.close());
  assert.equal(defaultService.maxConcurrent, LINK_PREVIEW_MAX_CONCURRENT);
  assert.equal(defaultService.inFlightCount, 0);

  const clampedZero = createLinkPreviewService({ maxConcurrent: 0 });
  t.after(() => clampedZero.close());
  assert.equal(clampedZero.maxConcurrent, 1);

  const clampedNegative = createLinkPreviewService({ maxConcurrent: -5 });
  t.after(() => clampedNegative.close());
  assert.equal(clampedNegative.maxConcurrent, 1);

  const service = createLinkPreviewService({
    lookup: async () => [{ address: '93.184.216.34', family: 4 }],
    httpRequest: createRoutedHttpRequest(port),
    maxConcurrent: 3,
    timeoutMs: 200,
  });
  t.after(() => service.close());
  assert.equal(service.maxConcurrent, 3);

  // Launch 3 unique URLs to saturate the global cap, plus 2 duplicates of /a and 3 excess unique URLs.
  const pA1 = service.resolve('http://example.test/a');
  const pB = service.resolve('http://example.test/b');
  const pC = service.resolve('http://example.test/c');
  const pA2 = service.resolve('http://example.test/a');
  const pA3 = service.resolve('http://example.test/a');
  const pDrop1 = service.resolve('http://example.test/drop-1');
  const pDrop2 = service.resolve('http://example.test/drop-2');
  const pDrop3 = service.resolve('http://example.test/drop-3');

  assert.equal(service.inFlightCount, 3);

  // Excess unique URLs drop immediately without negative caching.
  assert.deepEqual(await Promise.all([pDrop1, pDrop2, pDrop3]), [null, null, null]);
  assert.equal(service.hasCached('http://example.test/drop-1'), false);
  assert.equal(service.hasCached('http://example.test/drop-2'), false);
  assert.equal(service.hasCached('http://example.test/drop-3'), false);

  // Wait for the 3 admitted HTTP requests to reach the mock server.
  const deadline = Date.now() + 2_000;
  while (pendingResponses.length < 3 && Date.now() < deadline) {
    await delay(10);
  }
  assert.equal(pendingResponses.length, 3);
  assert.equal(peakConcurrent, 3);
  assert.equal(totalRequests, 3);

  // Release all 3 admitted responses.
  while (pendingResponses.length > 0) {
    pendingResponses.shift()();
  }

  const [rA1, rA2, rA3, rB, rC] = await Promise.all([pA1, pA2, pA3, pB, pC]);
  assert.equal(rA1?.title, 'Preview /a');
  assert.deepEqual(rA2, rA1);
  assert.deepEqual(rA3, rA1);
  assert.equal(rB?.title, 'Preview /b');
  assert.equal(rC?.title, 'Preview /c');
  assert.equal(service.inFlightCount, 0);

  // Dropped URL succeeds once slots free up.
  const retryPromise = service.resolve('http://example.test/drop-1');
  const retryDeadline = Date.now() + 2_000;
  while (pendingResponses.length < 1 && Date.now() < retryDeadline) {
    await delay(10);
  }
  assert.equal(pendingResponses.length, 1);
  pendingResponses.shift()();
  const retried = await retryPromise;
  assert.equal(retried?.title, 'Preview /drop-1');
  assert.equal(service.inFlightCount, 0);

  // Timed-out fetch releases its slot cleanly.
  assert.equal(await service.resolve('http://example.test/timeout'), null);
  assert.equal(service.inFlightCount, 0);
});

test('createLinkPreviewService restricts initial URLs and 3xx redirects to standard web ports', async (t) => {
  const { port } = await startMockMetadataServer(t, (req, res) => {
    if (req.url === '/ok') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end('<html><head><title>Standard Port OK</title></head><body></body></html>');
      return;
    }
    if (req.url === '/redirect-port') {
      res.writeHead(302, { Location: 'http://example.test:9200/probe' });
      res.end();
      return;
    }
    if (req.url === '/redirect-cross-scheme') {
      res.writeHead(302, { Location: 'https://example.test:80/probe' });
      res.end();
      return;
    }
    if (req.url === '/redirect-standard') {
      res.writeHead(302, { Location: 'https://example.test:443/ok' });
      res.end();
      return;
    }
    res.writeHead(404, { 'Content-Type': 'text/html' });
    res.end('Not found');
  });

  const observedRequests = [];
  const routedRequest = createRoutedHttpRequest(port);
  const trackingRequest = (options, cb) => {
    observedRequests.push({
      protocol: options.protocol,
      port: options.port,
      path: options.path,
    });
    return routedRequest({ ...options, protocol: 'http:' }, cb);
  };

  let lookupCalls = 0;
  const service = createLinkPreviewService({
    lookup: async () => {
      lookupCalls += 1;
      return [{ address: '93.184.216.34', family: 4 }];
    },
    httpRequest: trackingRequest,
    httpsRequest: trackingRequest,
  });
  t.after(() => service.close());

  // Non-standard initial URLs and mismatched scheme-port pairs are rejected before lookup or fetch
  for (const blocked of [
    'http://example.test:6379/ping',
    'http://example.test:443/ok',
    'https://example.test:80/ok',
    'https://example.test:8443/ok',
  ]) {
    assert.equal(await service.resolve(blocked), null, `expected ${blocked} to be rejected`);
    assert.equal(service.hasCached(blocked), false, `expected ${blocked} not to be cached`);
  }
  assert.equal(lookupCalls, 0);
  assert.equal(observedRequests.length, 0);

  // Implicit and explicit standard ports succeed
  const httpExplicit = await service.resolve('http://example.test:80/ok');
  assert.equal(httpExplicit?.title, 'Standard Port OK');
  const httpsExplicit = await service.resolve('https://example.test:443/ok');
  assert.equal(httpsExplicit?.title, 'Standard Port OK');
  assert.deepEqual(observedRequests, [
    { protocol: 'http:', port: 80, path: '/ok' },
    { protocol: 'https:', port: 443, path: '/ok' },
  ]);

  // 3xx redirects to non-standard or mismatched ports are blocked before the second hop
  observedRequests.length = 0;
  assert.equal(await service.resolve('http://example.test/redirect-port'), null);
  assert.equal(await service.resolve('http://example.test/redirect-cross-scheme'), null);
  assert.deepEqual(observedRequests, [
    { protocol: 'http:', port: 80, path: '/redirect-port' },
    { protocol: 'http:', port: 80, path: '/redirect-cross-scheme' },
  ]);

  // 3xx redirect to explicit standard port succeeds
  observedRequests.length = 0;
  const redirected = await service.resolve('http://example.test/redirect-standard');
  assert.equal(redirected?.title, 'Standard Port OK');
  assert.deepEqual(observedRequests, [
    { protocol: 'http:', port: 80, path: '/redirect-standard' },
    { protocol: 'https:', port: 443, path: '/ok' },
  ]);

  // End-to-end WebSocket check over /room matching initial non-standard port and 302 redirect port
  const wsObservedRequests = [];
  const { origin } = await startRoomServer(t, {
    linkPreviewOptions: {
      lookup: async () => [{ address: '93.184.216.34', family: 4 }],
      httpRequest: (options, cb) => {
        wsObservedRequests.push({
          protocol: options.protocol,
          port: options.port,
          path: options.path,
        });
        return routedRequest(options, cb);
      },
      httpsRequest: (options, cb) => {
        wsObservedRequests.push({
          protocol: options.protocol,
          port: options.port,
          path: options.path,
        });
        return routedRequest(options, cb);
      },
    },
  });
  const alice = await joinRoomClient(t, origin, 'Alice');
  t.after(() => alice.ws.close());

  alice.send({ type: 'chat', text: 'Check http://example.test:6379/ping' });
  await alice.nextPacket('chat');
  await alice.expectNone('chat_link_preview', 100);

  await delay(450);
  alice.send({ type: 'chat', text: 'Check http://example.test/redirect-port' });
  await alice.nextPacket('chat');
  await alice.expectNone('chat_link_preview', 150);

  assert.deepEqual(wsObservedRequests, [{ protocol: 'http:', port: 80, path: '/redirect-port' }]);
});

test('server: global link preview concurrency cap bounds peak simultaneous fetches across 8 default rooms', async (t) => {
  let activeRequests = 0;
  let peakConcurrent = 0;
  let totalRequests = 0;

  const { port } = await startMockMetadataServer(t, (req, res) => {
    totalRequests += 1;
    activeRequests += 1;
    peakConcurrent = Math.max(peakConcurrent, activeRequests);
    const urlPath = req.url ?? '/';
    const timer = setTimeout(() => {
      activeRequests = Math.max(0, activeRequests - 1);
      if (!res.writableEnded) {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(`<html><head><title>Room Preview ${urlPath}</title></head><body></body></html>`);
      }
    }, 250);
    timer.unref?.();
    res.on('close', () => {
      clearTimeout(timer);
      if (!res.writableEnded) {
        activeRequests = Math.max(0, activeRequests - 1);
      }
    });
  });

  const { origin } = await startRoomServer(t, {
    maxPlayersPerIp: 64,
    maxConnectionsPerIp: 64,
    linkPreviewOptions: {
      lookup: async () => [{ address: '93.184.216.34', family: 4 }],
      httpRequest: createRoutedHttpRequest(port),
    },
  });

  const roomIds = ['main', 'room-1', 'room-2', 'room-3', 'room-4', 'room-5', 'room-6', 'room-7'];
  const clients = [];
  let idx = 0;
  for (const roomId of roomIds) {
    for (let j = 0; j < 5; j += 1) {
      idx += 1;
      const client = await joinRoomClient(t, origin, `Visitor${idx}`, { roomId });
      clients.push({ idx, roomId, client });
    }
  }
  t.after(() => {
    for (const entry of clients) {
      entry.client.ws.close();
    }
  });

  // Send 40 unique URLs simultaneously across the 8 default rooms.
  for (const entry of clients) {
    entry.client.send({
      type: 'chat',
      text: `Check http://preview.example.com/item/${entry.idx}`,
    });
  }

  // Wait for the delayed mock fetches to finish.
  await delay(500);

  assert.ok(totalRequests >= 1, `expected at least 1 outbound request, got ${totalRequests}`);
  assert.ok(
    peakConcurrent <= LINK_PREVIEW_MAX_CONCURRENT,
    `expected peakConcurrent (${peakConcurrent}) <= ${LINK_PREVIEW_MAX_CONCURRENT}`,
  );
  assert.ok(
    totalRequests <= LINK_PREVIEW_MAX_CONCURRENT,
    `expected burst totalRequests (${totalRequests}) <= ${LINK_PREVIEW_MAX_CONCURRENT}`,
  );

  // Verify no client received a chat_error and at least some previews were delivered.
  let previewCount = 0;
  for (const entry of clients) {
    for (const packet of entry.client.inbox) {
      assert.notEqual(packet.type, 'chat_error');
      if (packet.type === 'chat_link_preview') {
        previewCount += 1;
      }
    }
  }
  assert.ok(previewCount >= 1, 'expected admitted link previews to be delivered');
});

test('server: Room, Nearby, and DM chat unfurl previews, isolate audiences, handle edit/delete, and replay history', async (t) => {
  const fetchCalls = [];
  const stubPreviews = new Map([
    [
      'https://github.com/team/world-app/pull/412',
      {
        url: 'https://github.com/team/world-app/pull/412',
        domain: 'github.com',
        siteName: 'GitHub',
        title: 'Tune marigold lantern bloom (#412)',
        description: 'Adjusts lantern falloff around the central fountain.',
      },
    ],
    [
      'https://docs.example.org/lighting',
      {
        url: 'https://docs.example.org/lighting',
        domain: 'docs.example.org',
        title: 'Lighting Architecture Spec',
        description: 'Twilight fog and lantern targets.',
      },
    ],
  ]);

  const fakeLinkPreviewService = {
    hasCached: () => false,
    async resolve(url) {
      fetchCalls.push(url);
      return stubPreviews.get(url) ?? null;
    },
    close() {},
  };

  const { origin } = await startRoomServer(t, {
    maxPlayersPerIp: 8,
    maxConnectionsPerIp: 8,
    linkPreviewService: fakeLinkPreviewService,
  });
  const alice = await joinRoomClient(t, origin, 'Alice');
  const bob = await joinRoomClient(t, origin, 'Bob');
  const carol = await joinRoomClient(t, origin, 'Carol');
  t.after(() => {
    alice.ws.close();
    bob.ws.close();
    carol.ws.close();
  });

  // 1. Room chat external URL
  alice.send({
    type: 'chat',
    text: 'Check https://github.com/team/world-app/pull/412',
  });
  const roomChat = await alice.nextPacket('chat');
  await bob.nextPacket('chat');
  await carol.nextPacket('chat');
  const roomPreviewAlice = await alice.nextPacket('chat_link_preview');
  const roomPreviewBob = await bob.nextPacket('chat_link_preview');
  assert.equal(roomPreviewAlice.messageId, roomChat.messageId);
  assert.equal(roomPreviewAlice.linkPreview.title, 'Tune marigold lantern bloom (#412)');
  assert.equal(roomPreviewBob.linkPreview.domain, 'github.com');

  // 2. Late joiner gets stored linkPreview from welcome.history without re-fetching
  const fetchCountBeforeJoin = fetchCalls.length;
  const dave = await joinRoomClient(t, origin, 'Dave');
  t.after(() => dave.ws.close());
  const replayed = dave.welcome.history.find((h) => h.messageId === roomChat.messageId);
  assert.ok(replayed?.linkPreview, 'expected linkPreview in welcome.history');
  assert.equal(replayed.linkPreview.title, 'Tune marigold lantern bloom (#412)');
  assert.equal(fetchCalls.length, fetchCountBeforeJoin, 'late joiner must not re-fetch');

  // 3. Same-origin landmark warp URL does NOT trigger unfurl
  await delay(450);
  alice.send({
    type: 'chat',
    text: `Warp to fountain ${origin}/?room=main&spot=fountain`,
  });
  await alice.nextPacket('chat');
  await alice.expectNone('chat_link_preview', 80);
  assert.equal(fetchCalls.length, fetchCountBeforeJoin);

  // 4. Editing URL clears old preview and unfurls new URL
  alice.send({
    type: 'chat_edit',
    messageId: roomChat.messageId,
    text: 'Updated spec https://docs.example.org/lighting',
  });
  await alice.nextPacket('chat_edit');
  await bob.nextPacket('chat_edit');
  const clearedPreview = await alice.nextPacket('chat_link_preview');
  assert.equal(clearedPreview.messageId, roomChat.messageId);
  assert.equal(clearedPreview.linkPreview, null);
  const newPreview = await alice.nextPacket('chat_link_preview');
  assert.equal(newPreview.messageId, roomChat.messageId);
  assert.equal(newPreview.linkPreview.title, 'Lighting Architecture Spec');

  // 5. Deleting message removes linkPreview from history
  alice.send({ type: 'chat_delete', messageId: roomChat.messageId });
  await alice.nextPacket('chat_delete');
  const eve = await joinRoomClient(t, origin, 'Eve');
  t.after(() => eve.ws.close());
  const deletedReplayed = eve.welcome.history.find((h) => h.messageId === roomChat.messageId);
  assert.equal(deletedReplayed.deleted, true);
  assert.equal(deletedReplayed.linkPreview, undefined);

  // 6. DM link preview is scoped only to sender & recipient
  await delay(450);
  alice.send({
    type: 'chat',
    to: bob.welcome.self.id,
    text: 'DM link https://docs.example.org/lighting',
  });
  const dmChat = await alice.nextPacket('chat');
  await bob.nextPacket('chat');
  const dmPreviewBob = await bob.nextPacket(
    (p) => p.type === 'chat_link_preview' && p.messageId === dmChat.messageId,
  );
  assert.equal(dmPreviewBob.linkPreview.domain, 'docs.example.org');
  await carol.expectNone(
    (p) => p.type === 'chat_link_preview' && p.messageId === dmChat.messageId,
    80,
  );
});

test('server: per-peer link preview rate limit suppresses excess unfurls without chat_error', async (t) => {
  let calls = 0;
  const { origin } = await startRoomServer(t, {
    chatLinkPreviewPeerBurst: 1,
    chatLinkPreviewPeerIntervalMs: 60_000,
    linkPreviewService: {
      hasCached: () => false,
      async resolve(url) {
        calls += 1;
        return { url, domain: 'example.com', title: `Title ${calls}` };
      },
      close() {},
    },
  });
  const alice = await joinRoomClient(t, origin, 'Alice');
  t.after(() => alice.ws.close());

  alice.send({ type: 'chat', text: 'First https://example.com/1' });
  await alice.nextPacket('chat');
  const firstPreview = await alice.nextPacket('chat_link_preview');
  assert.equal(firstPreview.linkPreview.title, 'Title 1');

  await delay(450);
  alice.send({ type: 'chat', text: 'Second https://example.com/2' });
  await alice.nextPacket('chat');
  await alice.expectNone('chat_link_preview', 80);
  await alice.expectNone('chat_error', 80);
  assert.equal(calls, 1);
});

test('client: chatChannels store and populateChatLine render safe compact text-only preview cards', () => {
  const store = createChatChannelStore();
  store.addMessage({
    messageId: 'm1',
    id: 'p1',
    name: 'Elena',
    color: '#ffb95f',
    text: 'Check https://github.com/team/world-app/pull/412',
    timestamp: 1_700_000_000_000,
    scope: 'room',
  });

  const updated = store.setLinkPreview('m1', {
    url: 'https://github.com/team/world-app/pull/412',
    domain: 'github.com',
    title: '<script>alert(1)</script> Marigold PR',
    description: 'Adjusts lantern falloff around the fountain.',
  });
  assert.equal(updated.updated, true);
  assert.equal(store.matchesMessage(updated.entry, { query: 'marigold' }), true);

  const doc = createChatFakeDom();
  const line = doc.createElement('li');
  populateChatLine(line, updated.entry, {
    selfId: 'p2',
    selfName: 'Mateo',
    others: new Map(),
    t: (k) => k,
    formatChatTime: () => '10:14',
    doc,
  });

  const cards = line.querySelectorAll('.chat-link-preview');
  assert.equal(cards.length, 1);
  const card = cards[0];
  assert.equal(card.href, 'https://github.com/team/world-app/pull/412');
  assert.equal(card.target, '_blank');
  assert.equal(card.rel, 'noopener noreferrer');
  assert.equal(card.querySelectorAll('.chat-link-preview-domain')[0].textContent, 'github.com');
  assert.equal(
    card.querySelectorAll('.chat-link-preview-title')[0].textContent,
    '<script>alert(1)</script> Marigold PR',
  );
  assert.equal(
    card.querySelectorAll('.chat-link-preview-desc')[0].textContent,
    'Adjusts lantern falloff around the fountain.',
  );

  // Editing URL away clears preview in store
  store.editMessage('m1', { text: 'No link anymore', editedAt: 1_700_000_005_000 });
  assert.equal(store.getMessageById('m1').linkPreview, undefined);

  // Re-adding and deleting clears preview
  store.setLinkPreview('m1', {
    url: 'https://example.org',
    domain: 'example.org',
    title: 'Example',
  });
  store.deleteMessage('m1');
  assert.equal(store.getMessageById('m1').linkPreview, undefined);
});

async function startBlackholeDnsServer(t) {
  const socket = dgram.createSocket('udp4');
  await new Promise((resolve) => socket.bind(0, '127.0.0.1', resolve));
  const { port } = socket.address();
  t.after(
    () =>
      new Promise((resolve) => {
        try {
          socket.close(() => resolve());
        } catch {
          resolve();
        }
      }),
  );
  return { socket, port };
}

test('createLinkPreviewService aborts slow custom lookup at timeoutMs and releases inFlightCount', async (t) => {
  let lookupInvocations = 0;
  const service = createLinkPreviewService({
    lookup: () => {
      lookupInvocations += 1;
      return new Promise((resolve) => {
        const timer = setTimeout(() => {
          resolve([{ address: '93.184.216.34', family: 4 }]);
        }, 2_000);
        t.after(() => clearTimeout(timer));
      });
    },
    timeoutMs: 120,
    httpRequest: () => {
      throw new Error('httpRequest must not run after lookup timeout');
    },
  });
  t.after(() => service.close());

  const start = performance.now();
  const pending = service.resolve('http://slow-lookup.example.test/page');
  assert.equal(service.inFlightCount, 1);

  const result = await pending;
  const elapsedMs = performance.now() - start;

  assert.equal(result, null);
  assert.equal(lookupInvocations, 1);
  assert.equal(service.inFlightCount, 0);
  assert.ok(
    elapsedMs >= 90,
    `expected timeout to wait ~120ms, settled in ${elapsedMs.toFixed(1)}ms`,
  );
  assert.ok(elapsedMs < 800, `expected timeout to settle promptly, took ${elapsedMs.toFixed(1)}ms`);
});

test('createLinkPreviewService cancels c-ares Resolver queries on timeout and service.close()', async (t) => {
  const { port: dnsPort } = await startBlackholeDnsServer(t);
  const createBlackholeResolver = () => {
    const resolver = new Resolver();
    resolver.setServers([`127.0.0.1:${dnsPort}`]);
    return resolver;
  };

  // 1. Timeout cancels pending resolve4/resolve6 and drops inFlightCount back to 0.
  const timeoutService = createLinkPreviewService({
    createResolver: createBlackholeResolver,
    timeoutMs: 150,
    httpRequest: () => {
      throw new Error('httpRequest must not run when DNS times out');
    },
  });
  t.after(() => timeoutService.close());

  const t0 = performance.now();
  const pTimeout = timeoutService.resolve('http://hung-dns.example.test/page');
  assert.equal(timeoutService.inFlightCount, 1);
  const timeoutResult = await pTimeout;
  const timeoutElapsed = performance.now() - t0;

  assert.equal(timeoutResult, null);
  assert.equal(timeoutService.inFlightCount, 0);
  assert.ok(
    timeoutElapsed < 1_000,
    `expected hung c-ares lookup to cancel near 150ms, took ${timeoutElapsed.toFixed(1)}ms`,
  );

  // 2. service.close() cancels active c-ares queries immediately.
  const closeService = createLinkPreviewService({
    createResolver: createBlackholeResolver,
    timeoutMs: 10_000,
    httpRequest: () => {
      throw new Error('httpRequest must not run after close()');
    },
  });

  const t1 = performance.now();
  const pClose = closeService.resolve('http://close-dns.example.test/page');
  assert.equal(closeService.inFlightCount, 1);
  await delay(25);
  closeService.close();
  const closeResult = await pClose;
  const closeElapsed = performance.now() - t1;

  assert.equal(closeResult, null);
  assert.equal(closeService.inFlightCount, 0);
  assert.ok(
    closeElapsed < 1_000,
    `expected service.close() to cancel hung c-ares lookup immediately, took ${closeElapsed.toFixed(1)}ms`,
  );
});

test('createLinkPreviewService caches validated public hosts with clamped TTL, LRU eviction, and no caching of failures or literals', async (t) => {
  const { port } = await startMockMetadataServer(t, (req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(`<html><head><title>Page ${req.url}</title></head><body></body></html>`);
  });

  let clock = 50_000;
  const resolveCounts = new Map();
  const ttlByHost = new Map([
    ['long-ttl.example.test', { v4: [{ address: '93.184.216.34', ttl: 300 }] }],
    ['short-ttl.example.test', { v4: [{ address: '93.184.216.34', ttl: 5 }] }],
    ['zero-ttl.example.test', { v4: [{ address: '93.184.216.34', ttl: 0 }] }],
    ['lru-a.example.test', { v4: [{ address: '93.184.216.34', ttl: 120 }] }],
    ['lru-b.example.test', { v4: [{ address: '93.184.216.34', ttl: 120 }] }],
    ['lru-c.example.test', { v4: [{ address: '93.184.216.34', ttl: 120 }] }],
  ]);

  const service = createLinkPreviewService({
    createResolver: () => ({
      async resolve4(host) {
        resolveCounts.set(host, (resolveCounts.get(host) ?? 0) + 1);
        const entry = ttlByHost.get(host);
        if (!entry?.v4) {
          const err = new Error('ENODATA');
          err.code = 'ENODATA';
          throw err;
        }
        return entry.v4;
      },
      async resolve6() {
        const err = new Error('ENODATA');
        err.code = 'ENODATA';
        throw err;
      },
      cancel() {},
    }),
    httpRequest: createRoutedHttpRequest(port),
    maxHostCacheEntries: 2,
    now: () => clock,
  });
  t.after(() => service.close());

  // Two distinct URLs on the same host share one DNS resolution while fresh.
  const first = await service.resolve('http://long-ttl.example.test/one');
  assert.equal(first?.title, 'Page /one');
  assert.equal(resolveCounts.get('long-ttl.example.test'), 1);

  const second = await service.resolve('http://long-ttl.example.test/two');
  assert.equal(second?.title, 'Page /two');
  assert.equal(resolveCounts.get('long-ttl.example.test'), 1);

  // Record TTL of 300s is clamped to 60_000ms.
  clock += 59_999;
  const third = await service.resolve('http://long-ttl.example.test/three');
  assert.equal(third?.title, 'Page /three');
  assert.equal(resolveCounts.get('long-ttl.example.test'), 1);

  clock += 2;
  const fourth = await service.resolve('http://long-ttl.example.test/four');
  assert.equal(fourth?.title, 'Page /four');
  assert.equal(resolveCounts.get('long-ttl.example.test'), 2);

  // Shorter record TTL (5s) expires at 5_000ms.
  await service.resolve('http://short-ttl.example.test/a');
  assert.equal(resolveCounts.get('short-ttl.example.test'), 1);
  clock += 4_999;
  await service.resolve('http://short-ttl.example.test/b');
  assert.equal(resolveCounts.get('short-ttl.example.test'), 1);
  clock += 2;
  await service.resolve('http://short-ttl.example.test/c');
  assert.equal(resolveCounts.get('short-ttl.example.test'), 2);

  // Zero-TTL records are not cached.
  await service.resolve('http://zero-ttl.example.test/a');
  await service.resolve('http://zero-ttl.example.test/b');
  assert.equal(resolveCounts.get('zero-ttl.example.test'), 2);

  // Failed DNS lookups are not cached.
  assert.equal(await service.resolve('http://missing.example.test/a'), null);
  assert.equal(await service.resolve('http://missing.example.test/b'), null);
  assert.equal(resolveCounts.get('missing.example.test'), 2);

  // Literal IP addresses skip DNS resolution and are not placed in the host cache.
  const literalRes = await service.resolve('http://93.184.216.34/lit');
  assert.equal(literalRes?.title, 'Page /lit');
  assert.equal(resolveCounts.get('93.184.216.34'), undefined);

  // LRU eviction at maxHostCacheEntries = 2 evicts least-recently-used host.
  await service.resolve('http://lru-a.example.test/1');
  await service.resolve('http://lru-b.example.test/1');
  // Touch lru-a so lru-b becomes least recently used.
  await service.resolve('http://lru-a.example.test/2');
  assert.equal(resolveCounts.get('lru-a.example.test'), 1);
  // Insert lru-c -> evicts lru-b, keeps lru-a.
  await service.resolve('http://lru-c.example.test/1');
  await service.resolve('http://lru-a.example.test/3');
  assert.equal(resolveCounts.get('lru-a.example.test'), 1);
  await service.resolve('http://lru-b.example.test/2');
  assert.equal(resolveCounts.get('lru-b.example.test'), 2);
});

test('createLinkPreviewService handles single-stack ENODATA/ENOTFOUND and rejects dual-stack hosts with any blocked IP', async (t) => {
  const { port } = await startMockMetadataServer(t, (req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(`<html><head><title>OK ${req.url}</title></head><body></body></html>`);
  });

  const makeDnsError = (code) => {
    const err = new Error(code);
    err.code = code;
    return err;
  };

  let outboundCalls = 0;
  const routed = createRoutedHttpRequest(port);
  const trackingHttpRequest = (options, cb) => {
    outboundCalls += 1;
    return routed(options, cb);
  };

  const dnsTable = {
    'v4-only-nodata.example.test': {
      v4: [{ address: '93.184.216.34', ttl: 60 }],
      v6Error: 'ENODATA',
    },
    'v6-only-notfound.example.test': {
      v4Error: 'ENOTFOUND',
      v6: [{ address: '2606:2800:220:1::1', ttl: 60 }],
    },
    'dual-mixed-v6-blocked.example.test': {
      v4: [{ address: '93.184.216.34', ttl: 60 }],
      v6: [{ address: '::1', ttl: 60 }],
    },
    'dual-mixed-v4-blocked.example.test': {
      v4: [{ address: '127.0.0.1', ttl: 60 }],
      v6: [{ address: '2606:2800:220:1::1', ttl: 60 }],
    },
  };

  const service = createLinkPreviewService({
    createResolver: () => ({
      async resolve4(host) {
        const entry = dnsTable[host];
        if (entry?.v4) return entry.v4;
        throw makeDnsError(entry?.v4Error ?? 'ENOTFOUND');
      },
      async resolve6(host) {
        const entry = dnsTable[host];
        if (entry?.v6) return entry.v6;
        throw makeDnsError(entry?.v6Error ?? 'ENODATA');
      },
      cancel() {},
    }),
    httpRequest: trackingHttpRequest,
    httpsRequest: trackingHttpRequest,
  });
  t.after(() => service.close());

  // Dual-stack hosts with one public IP and one blocked IP are rejected before any HTTP request.
  assert.equal(await service.resolve('http://dual-mixed-v6-blocked.example.test/page'), null);
  assert.equal(await service.resolve('https://dual-mixed-v4-blocked.example.test/page'), null);
  assert.equal(outboundCalls, 0);

  // Single-stack public hosts succeed when the other family returns ENODATA or ENOTFOUND.
  const v4Only = await service.resolve('http://v4-only-nodata.example.test/v4');
  assert.equal(v4Only?.title, 'OK /v4');
  const v6Only = await service.resolve('http://v6-only-notfound.example.test/v6');
  assert.equal(v6Only?.title, 'OK /v6');
  assert.equal(outboundCalls, 2);
});

test('createLinkPreviewService coalesces concurrent cold-host DNS lookups and pools idle resolvers', async (t) => {
  const { port } = await startMockMetadataServer(t, (req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(`<html><head><title>Coalesced ${req.url}</title></head><body></body></html>`);
  });

  let resolversCreated = 0;
  let resolve4Calls = 0;
  let resolve6Calls = 0;
  let releaseBurstDns;
  const burstDnsGate = new Promise((resolve) => {
    releaseBurstDns = resolve;
  });

  const makeNoRecordError = (code) => {
    const err = new Error(code);
    err.code = code;
    return err;
  };

  const service = createLinkPreviewService({
    createResolver: () => {
      resolversCreated += 1;
      return {
        async resolve4(host) {
          resolve4Calls += 1;
          if (host === 'burst.example.test') {
            await burstDnsGate;
          }
          if (host === 'missing.example.test') {
            throw makeNoRecordError('ENOTFOUND');
          }
          return [{ address: '93.184.216.34', ttl: 60 }];
        },
        async resolve6(host) {
          resolve6Calls += 1;
          if (host === 'burst.example.test') {
            await burstDnsGate;
          }
          throw makeNoRecordError('ENODATA');
        },
        cancel() {},
      };
    },
    httpRequest: createRoutedHttpRequest(port),
    maxConcurrent: 8,
  });
  t.after(() => service.close());

  // 1. Concurrent distinct URLs on one cold host (including trailing-dot/case variants)
  // share a single DNS lookup and a single Resolver instance.
  const burstPromises = [
    service.resolve('http://burst.example.test/one'),
    service.resolve('http://BURST.example.test/two'),
    service.resolve('http://burst.example.test./three'),
    service.resolve('http://burst.example.test/four'),
  ];
  await delay(15);
  assert.equal(resolversCreated, 1);
  assert.equal(resolve4Calls, 1);
  assert.equal(resolve6Calls, 1);

  releaseBurstDns();
  const burstResults = await Promise.all(burstPromises);
  assert.deepEqual(
    burstResults.map((r) => r?.title),
    ['Coalesced /one', 'Coalesced /two', 'Coalesced /three', 'Coalesced /four'],
  );
  assert.equal(resolversCreated, 1);
  assert.equal(resolve4Calls, 1);
  assert.equal(resolve6Calls, 1);

  // 2. Sequential cold hosts (including ENOTFOUND/ENODATA negative answers) reuse the single pooled resolver.
  const seqA = await service.resolve('http://cold-a.example.test/a');
  const seqMissing = await service.resolve('http://missing.example.test/x');
  const seqB = await service.resolve('http://cold-b.example.test/b');
  const seqC = await service.resolve('http://cold-c.example.test/c');
  assert.equal(seqA?.title, 'Coalesced /a');
  assert.equal(seqMissing, null);
  assert.equal(seqB?.title, 'Coalesced /b');
  assert.equal(seqC?.title, 'Coalesced /c');
  assert.equal(resolversCreated, 1);
  assert.equal(resolve4Calls, 5);
  assert.equal(resolve6Calls, 5);
});

test('createLinkPreviewService isolates waiter aborts on shared host DNS lookups and discards unhealthy resolvers', async (t) => {
  const { port } = await startMockMetadataServer(t, (req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(`<html><head><title>Waiter ${req.url}</title></head><body></body></html>`);
  });

  let resolversCreated = 0;
  let cancelCalls = 0;
  const resolve4ByHost = new Map();
  let mode = 'slow-shared';

  const makeDnsError = (code) => {
    const err = new Error(code);
    err.code = code;
    return err;
  };

  const service = createLinkPreviewService({
    timeoutMs: 140,
    createResolver: () => {
      resolversCreated += 1;
      let cancelled = false;
      return {
        async resolve4(host) {
          resolve4ByHost.set(host, (resolve4ByHost.get(host) ?? 0) + 1);
          if (mode === 'slow-shared') {
            await delay(190);
            if (cancelled) throw makeDnsError('ECANCELLED');
            return [{ address: '93.184.216.34', ttl: 60 }];
          }
          if (mode === 'all-abort') {
            await delay(500);
            if (cancelled) throw makeDnsError('ECANCELLED');
            return [{ address: '93.184.216.34', ttl: 60 }];
          }
          if (mode === 'servfail') {
            throw makeDnsError('ESERVFAIL');
          }
          if (mode === 'blocked') {
            return [{ address: '127.0.0.1', ttl: 60 }];
          }
          return [{ address: '93.184.216.34', ttl: 0 }];
        },
        async resolve6() {
          if (mode === 'slow-shared') {
            await delay(190);
          } else if (mode === 'all-abort') {
            await delay(500);
          }
          if (cancelled) throw makeDnsError('ECANCELLED');
          throw makeDnsError('ENODATA');
        },
        cancel() {
          cancelled = true;
          cancelCalls += 1;
        },
      };
    },
    httpRequest: createRoutedHttpRequest(port),
  });
  t.after(() => service.close());

  // 1. First waiter times out at ~140ms while second waiter (started at 90ms) stays active until ~230ms.
  // The shared lookup finishes at ~190ms without cancelling the resolver, so waiter 2 succeeds.
  const firstWaiter = service.resolve('http://shared-abort.example.test/one');
  await delay(90);
  const secondWaiter = service.resolve('http://shared-abort.example.test/two');

  const [firstResult, secondResult] = await Promise.all([firstWaiter, secondWaiter]);
  assert.equal(firstResult, null);
  assert.equal(secondResult?.title, 'Waiter /two');
  assert.equal(cancelCalls, 0);
  assert.equal(resolversCreated, 1);
  assert.equal(resolve4ByHost.get('shared-abort.example.test'), 1);

  // 2. When all waiters on a shared lookup time out, the resolver IS cancelled and discarded.
  mode = 'all-abort';
  const [abortedA, abortedB] = await Promise.all([
    service.resolve('http://cancel-all.example.test/a'),
    service.resolve('http://cancel-all.example.test/b'),
  ]);
  assert.equal(abortedA, null);
  assert.equal(abortedB, null);
  assert.equal(cancelCalls, 1);
  assert.equal(resolve4ByHost.get('cancel-all.example.test'), 1);

  // Next lookup must allocate a fresh resolver (previous one was discarded on abort) and retry cleanly.
  mode = 'zero-ttl';
  const retried = await service.resolve('http://cancel-all.example.test/c');
  assert.equal(retried?.title, 'Waiter /c');
  assert.equal(resolversCreated, 2);
  assert.equal(resolve4ByHost.get('cancel-all.example.test'), 2);

  // Zero-TTL result was not cached, so another lookup re-resolves using the same healthy pooled resolver.
  const retriedAgain = await service.resolve('http://cancel-all.example.test/d');
  assert.equal(retriedAgain?.title, 'Waiter /d');
  assert.equal(resolversCreated, 2);
  assert.equal(resolve4ByHost.get('cancel-all.example.test'), 3);

  // 3. Non-ENODATA/ENOTFOUND DNS errors (ESERVFAIL) discard the resolver and do not cache.
  mode = 'servfail';
  assert.equal(await service.resolve('http://servfail.example.test/a'), null);
  mode = 'zero-ttl';
  const afterServfail = await service.resolve('http://servfail.example.test/b');
  assert.equal(afterServfail?.title, 'Waiter /b');
  assert.equal(resolversCreated, 3);
  assert.equal(resolve4ByHost.get('servfail.example.test'), 2);

  // 4. Blocked-IP shared lookups fail without populating hostCache and allow clean retries.
  mode = 'blocked';
  const [blockedA, blockedB] = await Promise.all([
    service.resolve('http://blocked-shared.example.test/a'),
    service.resolve('http://blocked-shared.example.test/b'),
  ]);
  assert.equal(blockedA, null);
  assert.equal(blockedB, null);
  assert.equal(resolve4ByHost.get('blocked-shared.example.test'), 1);

  mode = 'zero-ttl';
  const unblocked = await service.resolve('http://blocked-shared.example.test/c');
  assert.equal(unblocked?.title, 'Waiter /c');
  assert.equal(resolve4ByHost.get('blocked-shared.example.test'), 2);
});
