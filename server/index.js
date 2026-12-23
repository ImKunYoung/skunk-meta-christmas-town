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
  let getRoomsSummary = () => ({
    rooms: [],
    totalPlayers: 0,
    capacityPerRoom: 24,
    maxRooms: 8,
  });
  app.get('/api/rooms', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json(getRoomsSummary());
  });
  app.use(createStaticMiddleware(distDir));
  const http = createServer(app);
  const roomManager = attachRoom(http, publicOrigin, roomOptions);
  getRoomsSummary = roomManager.getRoomsSummary;
  return {
    http,
    stop() {
      roomManager.close();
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
  const parsePositiveInt = (raw) => {
    if (raw === undefined || raw === '') return undefined;
    const num = Number(raw);
    return Number.isInteger(num) && num > 0 ? num : undefined;
  };
  const roomOptions = {};
  if (forwardedIpHeader) roomOptions.forwardedIpHeader = forwardedIpHeader;
  const maxRooms = parsePositiveInt(process.env.MAX_ROOMS);
  if (maxRooms) roomOptions.maxRooms = maxRooms;
  const maxConnectionsPerIp = parsePositiveInt(process.env.MAX_CONNECTIONS_PER_IP);
  if (maxConnectionsPerIp) roomOptions.maxConnectionsPerIp = maxConnectionsPerIp;
  const maxPlayersPerIp = parsePositiveInt(process.env.MAX_PLAYERS_PER_IP);
  if (maxPlayersPerIp) roomOptions.maxPlayersPerIp = maxPlayersPerIp;
  const port = Number(process.env.PORT ?? 4173);
  const { http, stop } = createCityServer(publicOrigin, roomOptions);
  http.listen(port, host, () =>
    console.log(`Land of the Dead — http://${host}:${http.address().port}`),
  );
  process.once('SIGINT', () => void stop());
  process.once('SIGTERM', () => void stop());
}
