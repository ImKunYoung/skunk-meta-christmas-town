import assert from 'node:assert/strict';
import http from 'node:http';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import {
  createLinkPreviewService,
  decodeHtmlEntities,
  extractHtmlMetadata,
  isBlockedHostname,
  isBlockedIp,
} from '../server/link-preview.js';
import { extractFirstExternalUrl, normalizeLinkPreview } from '../shared/chat-link-preview.js';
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
  ]) {
    assert.equal(isBlockedIp(blocked), true, `expected ${blocked} to be blocked`);
  }

  for (const allowed of ['1.1.1.1', '93.184.216.34', '140.82.121.4', '2606:2800:220:1::1']) {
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
  ]) {
    assert.equal(isBlockedHostname(host), true, `expected ${host} to be blocked`);
  }
  assert.equal(isBlockedHostname('github.com'), false);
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
