import { readdirSync } from 'node:fs';
import { extname, join, posix } from 'node:path';
import express from 'express';

const DIRECT_SIDECAR_RE = /\.(?:br|gz)$/i;
const HASHED_ASSET_RE = /^\/assets\/.+-[A-Za-z0-9_-]{8,}\.[a-z0-9]+$/i;
const HASHED_DIR_ASSET_RE = /^\/assets\/[^/]+-[0-9a-f]{8,}\/.+$/i;

function indexSidecars(distDir) {
  const index = new Map();
  function walk(dir, urlPrefix) {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const fullPath = join(dir, entry.name);
      const urlPath = posix.join(urlPrefix, entry.name);
      if (entry.isDirectory()) {
        walk(fullPath, urlPath);
      } else if (entry.isFile()) {
        if (entry.name.endsWith('.br')) {
          const base = urlPath.slice(0, -3);
          const item = index.get(base) ?? { br: false, gz: false };
          item.br = true;
          index.set(base, item);
        } else if (entry.name.endsWith('.gz')) {
          const base = urlPath.slice(0, -3);
          const item = index.get(base) ?? { br: false, gz: false };
          item.gz = true;
          index.set(base, item);
        }
      }
    }
  }
  walk(distDir, '/');
  return index;
}

function negotiateEncoding(acceptEncodingHeader, available) {
  if (!acceptEncodingHeader || typeof acceptEncodingHeader !== 'string') return null;

  const weights = new Map();
  for (const part of acceptEncodingHeader.split(',')) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const [rawName, ...params] = trimmed.split(';');
    const name = rawName.trim().toLowerCase();
    if (!name) continue;
    let q = 1;
    for (const param of params) {
      const [key, value] = param.split('=');
      if (key?.trim().toLowerCase() === 'q' && value !== undefined) {
        const parsed = Number.parseFloat(value.trim());
        q = Number.isFinite(parsed) ? Math.max(0, Math.min(1, parsed)) : 0;
      }
    }
    weights.set(name, q);
  }

  const wildcardQ = weights.get('*') ?? 0;
  const brQ = available.br ? (weights.has('br') ? weights.get('br') : wildcardQ) : 0;
  const gzQ = available.gz ? (weights.has('gzip') ? weights.get('gzip') : wildcardQ) : 0;

  if (brQ <= 0 && gzQ <= 0) return null;
  if (brQ >= gzQ) return 'br';
  return 'gzip';
}

function cacheControlFor(originalPath, hasVersionQuery) {
  if (originalPath === '/index.html') {
    return 'no-cache';
  }
  if (originalPath === '/assets/ciudad.glb') {
    return hasVersionQuery ? 'public, max-age=31536000, immutable' : 'no-cache';
  }
  if (HASHED_ASSET_RE.test(originalPath) || HASHED_DIR_ASSET_RE.test(originalPath)) {
    return 'public, max-age=31536000, immutable';
  }
  return 'public, max-age=3600';
}

export function createStaticMiddleware(distDir) {
  const sidecars = indexSidecars(distDir);
  const serveStatic = express.static(distDir, {
    cacheControl: false,
    setHeaders(res) {
      const meta = res.locals.staticAsset;
      if (!meta) return;
      if (meta.negotiable) {
        res.vary('Accept-Encoding');
      }
      if (meta.encoding) {
        res.setHeader('Content-Encoding', meta.encoding);
        const ext = extname(meta.originalPath);
        if (ext) res.type(ext);
      }
      res.setHeader('Cache-Control', cacheControlFor(meta.originalPath, meta.hasVersionQuery));
    },
  });

  return function staticAssetMiddleware(req, res, next) {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      return next();
    }

    let decodedPath;
    try {
      decodedPath = decodeURIComponent(req.path);
    } catch {
      return next();
    }

    if (DIRECT_SIDECAR_RE.test(decodedPath)) {
      res.status(404).end();
      return;
    }

    const originalPath = decodedPath === '/' ? '/index.html' : decodedPath;
    const versionParam = typeof req.query.v === 'string' ? req.query.v.trim() : '';
    const hasVersionQuery = versionParam.length > 0;
    const available = sidecars.get(originalPath);
    const negotiable = Boolean(available && (available.br || available.gz));

    let encoding = null;
    if (negotiable && !req.headers.range) {
      encoding = negotiateEncoding(req.headers['accept-encoding'], available);
    }

    res.locals.staticAsset = {
      originalPath,
      encoding,
      negotiable,
      hasVersionQuery,
    };

    if (encoding) {
      const suffix = encoding === 'br' ? '.br' : '.gz';
      const queryIndex = req.url.indexOf('?');
      const query = queryIndex >= 0 ? req.url.slice(queryIndex) : '';
      const rawPath = queryIndex >= 0 ? req.url.slice(0, queryIndex) : req.url;
      const targetPath = rawPath === '/' ? '/index.html' : rawPath;
      req.url = `${targetPath}${suffix}${query}`;
    }

    serveStatic(req, res, next);
  };
}
