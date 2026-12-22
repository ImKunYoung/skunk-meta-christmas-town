import { createServer } from 'node:http';
import { isIPv4 } from 'node:net';
import { fileURLToPath, pathToFileURL } from 'node:url';
import express from 'express';
import { listenerAuthorities } from './addresses.js';
import { attachRoom } from './room.js';
import { createStaticMiddleware } from './static.js';

export function createCityServer(publicOrigin = null, options = {}) {
  const { distDir = fileURLToPath(new URL('../dist/', import.meta.url)), ...roomOptions } = options;
  const app = express();
  app.disable('x-powered-by');
  app.use((req, res, next) => {
    const roomSources =
      publicOrigin && req.headers.host === publicOrigin.host
        ? `wss://${publicOrigin.host}`
        : `ws://${listenerAuthorities(req.socket).join(' ws://')}`;
    res.setHeader(
      'Content-Security-Policy',
      `default-src 'self'; frame-ancestors 'none'; object-src 'none'; worker-src 'self' blob:; script-src 'self' 'wasm-unsafe-eval'; connect-src 'self' ${roomSources}`,
    );
    res.setHeader('X-Content-Type-Options', 'nosniff');
    next();
  });
  app.use(createStaticMiddleware(distDir));
  const http = createServer(app);
  const closeRoom = attachRoom(http, publicOrigin, roomOptions);
  return {
    http,
    stop() {
      closeRoom();
      return new Promise((resolve) => http.close(resolve));
    },
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const host = process.env.HOST || '127.0.0.1';
  const privateLan = isIPv4(host) && /^(?:10\.|172\.(?:1[6-9]|2\d|3[01])\.|192\.168\.)/.test(host);
  if (host !== '127.0.0.1' && !privateLan) {
    throw new Error(
      'HOST must be 127.0.0.1 or a private LAN IPv4 address (10.x.x.x, 172.16–31.x.x, or 192.168.x.x).',
    );
  }
  const configuredOrigin = process.env.PUBLIC_ORIGIN;
  const publicOrigin = configuredOrigin ? URL.parse(configuredOrigin) : null;
  if (
    configuredOrigin &&
    (host !== '127.0.0.1' ||
      publicOrigin?.protocol !== 'https:' ||
      publicOrigin.href !== `${publicOrigin.origin}/`)
  ) {
    throw new Error(
      'PUBLIC_ORIGIN must be an HTTPS origin without a path and requires HOST=127.0.0.1.',
    );
  }
  const forwardedIpHeader = process.env.FORWARDED_IP_HEADER?.trim().toLowerCase() || undefined;
  const port = Number(process.env.PORT ?? 4173);
  const { http, stop } = createCityServer(
    publicOrigin,
    forwardedIpHeader ? { forwardedIpHeader } : undefined,
  );
  http.listen(port, host, () =>
    console.log(`Land of the Dead — http://${host}:${http.address().port}`),
  );
  process.once('SIGINT', () => void stop());
  process.once('SIGTERM', () => void stop());
}
