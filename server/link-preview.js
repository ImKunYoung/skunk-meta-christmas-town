import { Resolver } from 'node:dns/promises';
import http from 'node:http';
import https from 'node:https';
import { isIP, isIPv4, isIPv6 } from 'node:net';
import {
  formatPreviewDomain,
  isAllowedLinkPreviewPort,
  normalizeLinkPreview,
} from '../shared/chat-link-preview.js';

export const LINK_PREVIEW_MAX_REDIRECTS = 3;
export const LINK_PREVIEW_TIMEOUT_MS = 3_000;
export const LINK_PREVIEW_MAX_BODY_BYTES = 64 * 1024;
export const LINK_PREVIEW_CACHE_MAX_ENTRIES = 256;
export const LINK_PREVIEW_CACHE_TTL_MS = 15 * 60 * 1000;
export const LINK_PREVIEW_HOST_CACHE_MAX_ENTRIES = 256;
export const LINK_PREVIEW_HOST_CACHE_MAX_TTL_MS = 60_000;
export const LINK_PREVIEW_HOST_CACHE_FALLBACK_TTL_MS = 30_000;
export const LINK_PREVIEW_MAX_CONCURRENT = 16;

const REDIRECT_STATUS_CODES = new Set([301, 302, 303, 307, 308]);
const BLOCKED_HOSTNAMES = new Set([
  'localhost',
  'localhost.localdomain',
  'metadata.google.internal',
  'metadata.goog',
  'metadata',
]);
const NAMED_HTML_ENTITIES = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  ndash: '–',
  mdash: '—',
  hellip: '…',
  copy: '©',
  reg: '®',
  trade: '™',
};

function parseIpv4ToUint32(ip) {
  const parts = ip.split('.');
  if (parts.length !== 4) return null;
  let value = 0;
  for (let i = 0; i < 4; i += 1) {
    const octet = Number(parts[i]);
    if (!Number.isInteger(octet) || octet < 0 || octet > 255) return null;
    value = (value << 8) | octet;
  }
  return value >>> 0;
}

function isBlockedIpv4Uint32(value) {
  const a = (value >>> 24) & 0xff;
  const b = (value >>> 16) & 0xff;
  const c = (value >>> 8) & 0xff;
  if (a === 0) return true; // 0.0.0.0/8
  if (a === 10) return true; // 10.0.0.0/8 RFC 1918
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
  if (a === 127) return true; // 127.0.0.0/8 loopback
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local & cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12 RFC 1918
  if (a === 192 && b === 0 && c === 0) return true; // 192.0.0.0/24
  if (a === 192 && b === 0 && c === 2) return true; // 192.0.2.0/24 TEST-NET-1
  if (a === 192 && b === 168) return true; // 192.168.0.0/16 RFC 1918
  if (a === 198 && (b === 18 || b === 19)) return true; // 198.18.0.0/15 benchmarking
  if (a === 198 && b === 51 && c === 100) return true; // 198.51.100.0/24 TEST-NET-2
  if (a === 203 && b === 0 && c === 113) return true; // 203.0.113.0/24 TEST-NET-3
  if (a >= 224) return true; // 224.0.0.0/4 multicast + 240.0.0.0/4 reserved/broadcast
  return false;
}

function parseIpv6Groups(rawIp) {
  const withoutZone = rawIp.split('%')[0].toLowerCase();
  const doubleColonParts = withoutZone.split('::');
  if (doubleColonParts.length > 2) return null;

  const parseSide = (side) => {
    if (!side) return [];
    const tokens = side.split(':');
    const out = [];
    for (let i = 0; i < tokens.length; i += 1) {
      const token = tokens[i];
      if (token.includes('.')) {
        if (i !== tokens.length - 1) return null;
        const ipv4 = parseIpv4ToUint32(token);
        if (ipv4 === null) return null;
        out.push((ipv4 >>> 16) & 0xffff, ipv4 & 0xffff);
      } else {
        if (!/^[0-9a-f]{1,4}$/.test(token)) return null;
        out.push(Number.parseInt(token, 16));
      }
    }
    return out;
  };

  const left = parseSide(doubleColonParts[0]);
  if (!left) return null;
  if (doubleColonParts.length === 1) {
    return left.length === 8 ? left : null;
  }
  const right = parseSide(doubleColonParts[1]);
  if (!right) return null;
  const missing = 8 - (left.length + right.length);
  if (missing < 1) return null;
  return [...left, ...new Array(missing).fill(0), ...right];
}

export function isBlockedIp(rawIp) {
  if (typeof rawIp !== 'string') return true;
  const ip = rawIp.trim();
  if (!ip) return true;
  if (isIPv4(ip)) {
    const parsed = parseIpv4ToUint32(ip);
    return parsed === null || isBlockedIpv4Uint32(parsed);
  }
  const hasZone = ip.includes('%');
  const bare = ip.split('%')[0];
  if (!isIPv6(bare) || hasZone) return true;
  const groups = parseIpv6Groups(bare);
  if (!groups) return true;

  // IPv4-mapped IPv6 addresses (::ffff:0:0/96)
  if (
    groups[0] === 0 &&
    groups[1] === 0 &&
    groups[2] === 0 &&
    groups[3] === 0 &&
    groups[4] === 0 &&
    groups[5] === 0xffff
  ) {
    const embedded = ((groups[6] << 16) | groups[7]) >>> 0;
    return isBlockedIpv4Uint32(embedded);
  }

  const g0 = groups[0];
  const g1 = groups[1];

  // Allowlist global unicast (2000::/3) only; automatically rejects ::/128, ::1/128,
  // ::/96, ::ffff:0:0:0/96, 64:ff9b::/96, 64:ff9b:1::/48, 100::/64, fc00::/7,
  // fe80::/10, fec0::/10, ff00::/8, and all other non-global/reserved prefixes.
  if ((g0 & 0xe000) !== 0x2000) return true;

  // Block IANA special-use sub-blocks within 2000::/3
  if (g0 === 0x2001 && (g1 & 0xfe00) === 0x0000) return true; // 2001:0000::/23 IETF protocol assignments (Teredo, benchmarking, ORCHID/ORCHIDv2)
  if (g0 === 0x2001 && g1 === 0x0db8) return true; // 2001:db8::/32 documentation
  if (g0 === 0x2002) return true; // 2002::/16 6to4
  if (g0 === 0x3fff && (g1 & 0xf000) === 0x0000) return true; // 3fff::/20 RFC 9637 documentation
  return false;
}

export function isBlockedHostname(rawHostname) {
  if (typeof rawHostname !== 'string') return true;
  const host = rawHostname
    .trim()
    .toLowerCase()
    .replace(/^\[|\]$/g, '')
    .replace(/\.$/, '');
  if (!host) return true;
  if (BLOCKED_HOSTNAMES.has(host)) return true;
  if (
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host.endsWith('.home.arpa')
  ) {
    return true;
  }
  const bareHost = host.split('%')[0];
  if (isIP(bareHost)) {
    return isBlockedIp(host);
  }
  return false;
}

export function decodeHtmlEntities(input) {
  if (typeof input !== 'string' || !input.includes('&')) return input ?? '';
  return input.replace(/&(#x[0-9a-fA-F]{1,6}|#[0-9]{1,7}|[a-zA-Z]{2,12});/g, (match, entity) => {
    if (entity[0] === '#') {
      const codePoint =
        entity[1] === 'x' || entity[1] === 'X'
          ? Number.parseInt(entity.slice(2), 16)
          : Number.parseInt(entity.slice(1), 10);
      if (
        !Number.isInteger(codePoint) ||
        codePoint <= 0 ||
        codePoint > 0x10ffff ||
        (codePoint >= 0xd800 && codePoint <= 0xdfff)
      ) {
        return match;
      }
      return String.fromCodePoint(codePoint);
    }
    return NAMED_HTML_ENTITIES[entity.toLowerCase()] ?? match;
  });
}

function parseTagAttributes(tagText) {
  const attrs = {};
  const attrRe = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/g;
  for (let match = attrRe.exec(tagText); match; match = attrRe.exec(tagText)) {
    const key = match[1].toLowerCase();
    const rawVal = match[2] ?? match[3] ?? match[4] ?? '';
    attrs[key] = decodeHtmlEntities(rawVal);
  }
  return attrs;
}

export function extractHtmlMetadata(html, finalUrl) {
  if (typeof html !== 'string') return null;
  let parsedUrl;
  try {
    parsedUrl = finalUrl instanceof URL ? finalUrl : new URL(finalUrl);
  } catch {
    return null;
  }
  if (
    (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') ||
    !isAllowedLinkPreviewPort(parsedUrl)
  ) {
    return null;
  }

  const headEnd = html.search(/<\/head\s*>/i);
  const headSlice = headEnd === -1 ? html : html.slice(0, headEnd + 7);

  let ogTitle = '';
  let twitterTitle = '';
  let ogDescription = '';
  let twitterDescription = '';
  let metaDescription = '';
  let ogSiteName = '';

  const metaRe = /<meta\b[^>]*>/gi;
  for (let match = metaRe.exec(headSlice); match; match = metaRe.exec(headSlice)) {
    const attrs = parseTagAttributes(match[0]);
    const content = typeof attrs.content === 'string' ? attrs.content.trim() : '';
    if (!content) continue;
    const prop = (attrs.property || '').trim().toLowerCase();
    const name = (attrs.name || '').trim().toLowerCase();
    const key = prop || name;
    if (!key) continue;
    if (key === 'og:title' && !ogTitle) ogTitle = content;
    else if (key === 'twitter:title' && !twitterTitle) twitterTitle = content;
    else if (key === 'og:description' && !ogDescription) ogDescription = content;
    else if (key === 'twitter:description' && !twitterDescription) twitterDescription = content;
    else if (key === 'description' && !metaDescription) metaDescription = content;
    else if (key === 'og:site_name' && !ogSiteName) ogSiteName = content;
  }

  let htmlTitle = '';
  const titleMatch = headSlice.match(/<title\b[^>]*>([\s\S]*?)<\/title\s*>/i);
  if (titleMatch?.[1]) {
    htmlTitle = decodeHtmlEntities(titleMatch[1]).trim();
  }

  const domain = formatPreviewDomain(parsedUrl.hostname);
  const title = ogTitle || twitterTitle || htmlTitle || domain;
  const description = ogDescription || twitterDescription || metaDescription || '';

  return normalizeLinkPreview({
    url: parsedUrl.href,
    domain,
    siteName: ogSiteName,
    title,
    description,
  });
}

function isHtmlContentType(headerValue) {
  if (typeof headerValue !== 'string') return false;
  const mediaType = headerValue.split(';', 1)[0].trim().toLowerCase();
  return mediaType === 'text/html' || mediaType === 'application/xhtml+xml';
}

function raceWithAbort(promise, signal) {
  if (!signal) return promise;
  if (signal.aborted) {
    promise.catch(() => {});
    return Promise.resolve(null);
  }
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      promise.catch(() => {});
      resolve(null);
    };
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener('abort', onAbort);
        resolve(value);
      },
      (err) => {
        signal.removeEventListener('abort', onAbort);
        reject(err);
      },
    );
  });
}

function isNoRecordDnsError(err) {
  return err?.code === 'ENODATA' || err?.code === 'ENOTFOUND';
}

export function createLinkPreviewService({
  lookup = null,
  createResolver = () => new Resolver(),
  maxRedirects = LINK_PREVIEW_MAX_REDIRECTS,
  timeoutMs = LINK_PREVIEW_TIMEOUT_MS,
  maxBodyBytes = LINK_PREVIEW_MAX_BODY_BYTES,
  maxCacheEntries = LINK_PREVIEW_CACHE_MAX_ENTRIES,
  cacheTtlMs = LINK_PREVIEW_CACHE_TTL_MS,
  maxHostCacheEntries = LINK_PREVIEW_HOST_CACHE_MAX_ENTRIES,
  hostCacheMaxTtlMs = LINK_PREVIEW_HOST_CACHE_MAX_TTL_MS,
  hostCacheFallbackTtlMs = LINK_PREVIEW_HOST_CACHE_FALLBACK_TTL_MS,
  maxConcurrent = LINK_PREVIEW_MAX_CONCURRENT,
  now = () => Date.now(),
  httpRequest = http.request,
  httpsRequest = https.request,
} = {}) {
  const concurrencyLimit = Number.isFinite(maxConcurrent)
    ? Math.max(1, Math.floor(maxConcurrent))
    : LINK_PREVIEW_MAX_CONCURRENT;
  const cache = new Map();
  const hostCache = new Map();
  const inFlight = new Map();
  const inFlightHosts = new Map();
  const idleResolvers = [];
  const activeControllers = new Set();
  let closed = false;

  function getCached(url) {
    const entry = cache.get(url);
    if (!entry) return { hit: false, value: null };
    if (entry.expiresAt <= now()) {
      cache.delete(url);
      return { hit: false, value: null };
    }
    cache.delete(url);
    cache.set(url, entry);
    return { hit: true, value: entry.value };
  }

  function setCached(url, value) {
    if (maxCacheEntries <= 0) return;
    if (cache.has(url)) {
      cache.delete(url);
    }
    while (cache.size >= maxCacheEntries) {
      const oldestKey = cache.keys().next().value;
      if (oldestKey === undefined) break;
      cache.delete(oldestKey);
    }
    cache.set(url, { value, expiresAt: now() + cacheTtlMs });
  }

  function getCachedHost(hostKey) {
    const entry = hostCache.get(hostKey);
    if (!entry) return null;
    if (entry.expiresAt <= now()) {
      hostCache.delete(hostKey);
      return null;
    }
    hostCache.delete(hostKey);
    hostCache.set(hostKey, entry);
    return entry.target;
  }

  function setCachedHost(hostKey, target, ttlMs) {
    if (closed || maxHostCacheEntries <= 0 || ttlMs <= 0) return;
    if (hostCache.has(hostKey)) {
      hostCache.delete(hostKey);
    }
    while (hostCache.size >= maxHostCacheEntries) {
      const oldestKey = hostCache.keys().next().value;
      if (oldestKey === undefined) break;
      hostCache.delete(oldestKey);
    }
    hostCache.set(hostKey, { target, expiresAt: now() + ttlMs });
  }

  function computeHostCacheTtlMs(records) {
    let minRecordTtlMs = Infinity;
    let sawNumericTtl = false;
    for (const record of records) {
      if (typeof record?.ttl === 'number' && Number.isFinite(record.ttl)) {
        sawNumericTtl = true;
        const ttlMs = record.ttl * 1000;
        if (ttlMs < minRecordTtlMs) {
          minRecordTtlMs = ttlMs;
        }
      }
    }
    const maxTtl = Math.max(0, hostCacheMaxTtlMs);
    if (!sawNumericTtl) {
      return Math.min(Math.max(0, hostCacheFallbackTtlMs), maxTtl);
    }
    if (minRecordTtlMs <= 0) {
      return 0;
    }
    return Math.min(minRecordTtlMs, maxTtl);
  }

  async function resolveHostRecordsWithResolver(host, signal) {
    if (closed || signal?.aborted) return null;
    let resolver = idleResolvers.pop();
    if (!resolver) {
      try {
        resolver = createResolver();
      } catch {
        return null;
      }
    }

    let aborted = false;
    let healthy = false;
    const onAbort = () => {
      aborted = true;
      try {
        resolver.cancel();
      } catch {
        // Ignore cancel errors if resolver is already idle or closed.
      }
    };
    signal?.addEventListener('abort', onAbort, { once: true });

    try {
      const [v4Result, v6Result] = await Promise.allSettled([
        raceWithAbort(
          Promise.resolve().then(() => resolver.resolve4(host, { ttl: true })),
          signal,
        ),
        raceWithAbort(
          Promise.resolve().then(() => resolver.resolve6(host, { ttl: true })),
          signal,
        ),
      ]);
      if (closed || aborted || signal?.aborted) return null;

      const records = [];
      for (const [result, family] of [
        [v4Result, 4],
        [v6Result, 6],
      ]) {
        if (result.status === 'rejected') {
          if (!isNoRecordDnsError(result.reason)) {
            return null;
          }
          continue;
        }
        if (!Array.isArray(result.value)) continue;
        for (const item of result.value) {
          if (typeof item === 'string') {
            records.push({ address: item, family });
          } else if (item && typeof item === 'object') {
            records.push({ address: item.address, family, ttl: item.ttl });
          }
        }
      }
      healthy = true;
      return records;
    } finally {
      signal?.removeEventListener('abort', onAbort);
      if (
        healthy &&
        !closed &&
        !aborted &&
        !signal?.aborted &&
        idleResolvers.length < concurrencyLimit
      ) {
        idleResolvers.push(resolver);
      }
    }
  }

  async function resolveHostRecordsWithLookup(host, signal) {
    if (signal?.aborted) return null;
    let addresses;
    try {
      const pending = Promise.resolve().then(() => lookup(host, { all: true, verbatim: true }));
      addresses = await raceWithAbort(pending, signal);
    } catch {
      return null;
    }
    if (signal?.aborted || !Array.isArray(addresses)) return null;
    return addresses.map((addr) => ({
      address: addr?.address,
      family: addr?.family === 6 || isIPv6(addr?.address ?? '') ? 6 : 4,
      ttl: addr?.ttl,
    }));
  }

  async function resolveSafeTarget(urlObj, signal) {
    const rawHost = urlObj.hostname;
    const host = rawHost.replace(/^\[|\]$/g, '');
    if (isBlockedHostname(host)) return null;
    if (isIP(host)) {
      return { address: host, family: isIPv6(host) ? 6 : 4 };
    }
    if (closed || signal?.aborted) return null;

    const hostKey = host.toLowerCase().replace(/\.$/, '');
    const cachedTarget = getCachedHost(hostKey);
    if (cachedTarget) return cachedTarget;

    let entry = inFlightHosts.get(hostKey);
    if (entry?.controller.signal.aborted) {
      entry = undefined;
    }
    if (!entry) {
      const controller = new AbortController();
      const nextEntry = { controller, promise: null, waiters: 0, settled: false };
      inFlightHosts.set(hostKey, nextEntry);
      nextEntry.promise = (async () => {
        try {
          const records =
            typeof lookup === 'function'
              ? await resolveHostRecordsWithLookup(host, controller.signal)
              : await resolveHostRecordsWithResolver(host, controller.signal);

          if (
            closed ||
            controller.signal.aborted ||
            !Array.isArray(records) ||
            records.length === 0
          ) {
            return null;
          }
          for (const addr of records) {
            if (!addr?.address || isBlockedIp(addr.address)) {
              return null;
            }
          }
          const first = records[0];
          const target = {
            address: first.address,
            family: first.family === 6 || isIPv6(first.address) ? 6 : 4,
          };
          setCachedHost(hostKey, target, computeHostCacheTtlMs(records));
          return target;
        } finally {
          nextEntry.settled = true;
          if (inFlightHosts.get(hostKey) === nextEntry) {
            inFlightHosts.delete(hostKey);
          }
        }
      })();
      entry = nextEntry;
    }

    entry.waiters += 1;
    let released = false;
    const releaseWaiter = () => {
      if (released) return;
      released = true;
      signal?.removeEventListener('abort', onWaiterAbort);
      entry.waiters -= 1;
      if (entry.waiters === 0 && !entry.settled) {
        if (inFlightHosts.get(hostKey) === entry) {
          inFlightHosts.delete(hostKey);
        }
        entry.controller.abort();
      }
    };
    const onWaiterAbort = () => {
      releaseWaiter();
    };
    signal?.addEventListener('abort', onWaiterAbort, { once: true });

    try {
      return await raceWithAbort(entry.promise, signal);
    } finally {
      releaseWaiter();
    }
  }

  function requestSingleHop(urlObj, resolvedTarget, deadlineMs, signal) {
    return new Promise((resolve) => {
      const remainingMs = deadlineMs - now();
      if (remainingMs <= 0 || signal.aborted || !isAllowedLinkPreviewPort(urlObj)) {
        resolve({ ok: false });
        return;
      }
      const isHttps = urlObj.protocol === 'https:';
      const requestFn = isHttps ? httpsRequest : httpRequest;
      let settled = false;
      const finish = (result) => {
        if (settled) return;
        settled = true;
        signal.removeEventListener('abort', onAbort);
        resolve(result);
      };

      const reqOptions = {
        protocol: urlObj.protocol,
        hostname: urlObj.hostname,
        port: isHttps ? 443 : 80,
        path: `${urlObj.pathname}${urlObj.search}`,
        method: 'GET',
        headers: {
          Host: urlObj.host,
          'User-Agent': 'CocoLinkPreview/1.0 (+https://coco.local)',
          Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.1',
          'Accept-Encoding': 'identity',
        },
        lookup(_hostname, opts, cb) {
          const callback = typeof opts === 'function' ? opts : cb;
          if (typeof opts === 'object' && opts?.all) {
            callback(null, [{ address: resolvedTarget.address, family: resolvedTarget.family }]);
          } else {
            callback(null, resolvedTarget.address, resolvedTarget.family);
          }
        },
        ...(isHttps ? { servername: urlObj.hostname.replace(/^\[|\]$/g, '') } : {}),
      };

      let req;
      const onAbort = () => {
        req?.destroy();
        finish({ ok: false });
      };
      signal.addEventListener('abort', onAbort, { once: true });

      try {
        req = requestFn(reqOptions, (res) => {
          const status = res.statusCode ?? 0;
          if (REDIRECT_STATUS_CODES.has(status)) {
            const location = res.headers.location;
            res.resume();
            res.destroy();
            if (typeof location === 'string' && location.trim()) {
              finish({ ok: true, redirectLocation: location.trim() });
            } else {
              finish({ ok: false });
            }
            return;
          }

          if (status < 200 || status >= 300) {
            res.resume();
            res.destroy();
            finish({ ok: false });
            return;
          }

          if (!isHtmlContentType(res.headers['content-type'])) {
            res.resume();
            res.destroy();
            finish({ ok: false });
            return;
          }

          const chunks = [];
          let totalBytes = 0;
          let doneReading = false;

          const finalizeBody = () => {
            if (doneReading) return;
            doneReading = true;
            const html = Buffer.concat(chunks, totalBytes).toString('utf8');
            res.destroy();
            finish({ ok: true, html });
          };

          res.on('data', (chunk) => {
            if (doneReading || signal.aborted) return;
            const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
            const remaining = maxBodyBytes - totalBytes;
            if (remaining <= 0) {
              finalizeBody();
              return;
            }
            if (buf.length > remaining) {
              chunks.push(buf.subarray(0, remaining));
              totalBytes += remaining;
              finalizeBody();
              return;
            }
            chunks.push(buf);
            totalBytes += buf.length;
            if (totalBytes >= maxBodyBytes || buf.includes('</head>') || buf.includes('</HEAD>')) {
              finalizeBody();
            }
          });

          res.on('end', finalizeBody);
          res.on('error', () => finish({ ok: false }));
        });
      } catch {
        finish({ ok: false });
        return;
      }

      req.setTimeout(Math.max(1, remainingMs), () => {
        req.destroy();
        finish({ ok: false });
      });
      req.on('error', () => finish({ ok: false }));
      req.end();
    });
  }

  async function fetchPreviewUncached(initialUrl) {
    let currentUrl;
    try {
      currentUrl = new URL(initialUrl);
    } catch {
      return null;
    }
    if (
      (currentUrl.protocol !== 'http:' && currentUrl.protocol !== 'https:') ||
      !isAllowedLinkPreviewPort(currentUrl)
    ) {
      return null;
    }

    const controller = new AbortController();
    activeControllers.add(controller);
    const deadlineMs = now() + timeoutMs;
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    timer.unref?.();

    try {
      for (let hop = 0; hop <= maxRedirects; hop += 1) {
        if (closed || controller.signal.aborted || now() >= deadlineMs) return null;
        if (
          (currentUrl.protocol !== 'http:' && currentUrl.protocol !== 'https:') ||
          !isAllowedLinkPreviewPort(currentUrl)
        ) {
          return null;
        }

        const target = await resolveSafeTarget(currentUrl, controller.signal);
        if (!target) return null;

        const res = await requestSingleHop(currentUrl, target, deadlineMs, controller.signal);
        if (!res.ok) return null;

        if (res.redirectLocation) {
          if (hop >= maxRedirects) return null;
          try {
            currentUrl = new URL(res.redirectLocation, currentUrl);
          } catch {
            return null;
          }
          continue;
        }

        return extractHtmlMetadata(res.html ?? '', currentUrl);
      }
      return null;
    } finally {
      clearTimeout(timer);
      activeControllers.delete(controller);
    }
  }

  async function resolve(rawUrl) {
    if (closed || typeof rawUrl !== 'string' || !rawUrl) return null;
    let normalizedUrl;
    try {
      const parsed = new URL(rawUrl);
      if (
        (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') ||
        !parsed.hostname ||
        !isAllowedLinkPreviewPort(parsed)
      ) {
        return null;
      }
      normalizedUrl = parsed.href;
    } catch {
      return null;
    }

    const cached = getCached(normalizedUrl);
    if (cached.hit) return cached.value;

    const existing = inFlight.get(normalizedUrl);
    if (existing) return existing;

    if (inFlight.size >= concurrencyLimit) return null;

    const promise = (async () => {
      const result = await fetchPreviewUncached(normalizedUrl);
      if (!closed) {
        setCached(normalizedUrl, result);
      }
      return result;
    })();

    inFlight.set(normalizedUrl, promise);
    try {
      return await promise;
    } finally {
      if (inFlight.get(normalizedUrl) === promise) {
        inFlight.delete(normalizedUrl);
      }
    }
  }

  function hasCached(rawUrl) {
    if (typeof rawUrl !== 'string' || !rawUrl) return false;
    try {
      const normalized = new URL(rawUrl).href;
      return getCached(normalized).hit;
    } catch {
      return false;
    }
  }

  function close() {
    closed = true;
    for (const controller of activeControllers) {
      controller.abort();
    }
    activeControllers.clear();
    for (const entry of inFlightHosts.values()) {
      entry.controller.abort();
    }
    inFlightHosts.clear();
    idleResolvers.length = 0;
    inFlight.clear();
    cache.clear();
    hostCache.clear();
  }

  return {
    resolve,
    hasCached,
    close,
    get cacheSize() {
      return cache.size;
    },
    get inFlightCount() {
      return inFlight.size;
    },
    get maxConcurrent() {
      return concurrencyLimit;
    },
  };
}
