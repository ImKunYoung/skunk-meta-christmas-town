import { createServer } from 'node:http';
import { isIPv4 } from 'node:net';
import { fileURLToPath, pathToFileURL } from 'node:url';
import express from 'express';
import { listenerAuthorities } from './addresses.js';
import {
  attachRoom,
  consumeToken,
  createTokenBucket,
  DEFAULT_FORWARDED_IP_HEADER,
  refillTokenBucket,
  resolveClientIp,
} from './room.js';
import { createStaticMiddleware } from './static.js';

const DECK_UPLOAD_IP_RATE_INTERVAL_MS = 1_500;
const DECK_UPLOAD_IP_RATE_BURST = 12;
const MAX_DECK_UPLOAD_IP_RATE_ENTRIES = 1_024;

function createJsonBodyParserMiddleware(parser, { tooLargeError, invalidError }) {
  return function parseJsonBody(req, res, next) {
    parser(req, res, (err) => {
      if (err) {
        if (err.type === 'entity.too.large' || err.status === 413) {
          res.status(413).json({ error: tooLargeError });
          return;
        }
        res.status(400).json({ error: invalidError });
        return;
      }
      next();
    });
  };
}

export function createCityServer(publicOrigin = null, options = {}) {
  const {
    distDir = fileURLToPath(new URL('../dist/', import.meta.url)),
    deckUploadIpRateIntervalMs = DECK_UPLOAD_IP_RATE_INTERVAL_MS,
    deckUploadIpRateBurst = DECK_UPLOAD_IP_RATE_BURST,
    maxDeckUploadIpRateEntries = MAX_DECK_UPLOAD_IP_RATE_ENTRIES,
    ...roomOptions
  } = options;
  const forwardedIpHeader = (
    roomOptions.forwardedIpHeader ?? DEFAULT_FORWARDED_IP_HEADER
  ).toLowerCase();
  const maxDeckRateEntries = Math.max(1, maxDeckUploadIpRateEntries);
  const deckUploadRateByIp = new Map();
  const app = express();
  app.disable('x-powered-by');
  app.use((req, res, next) => {
    const roomSources =
      publicOrigin && req.headers.host === publicOrigin.host
        ? `wss://${publicOrigin.host}`
        : `ws://${listenerAuthorities(req.socket).join(' ws://')}`;
    res.setHeader(
      'Content-Security-Policy',
      `default-src 'self'; frame-ancestors 'none'; object-src 'none'; img-src 'self' blob:; worker-src 'self' blob:; script-src 'self' 'wasm-unsafe-eval'; connect-src 'self' ${roomSources}`,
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
  let authorizeMeetingDeckUpload = () => ({ status: 503, error: 'unavailable' });
  let uploadMeetingDeck = () => ({ status: 503, error: 'unavailable' });
  let resetMeetingDeck = () => ({ status: 503, error: 'unavailable' });
  let getMeetingDeckAsset = () => ({ status: 503, error: 'unavailable' });
  let getMeetingDeckMemoryBytes = () => 0;
  let authorizeChatAssetUpload = () => ({ status: 503, error: 'unavailable' });
  let uploadChatAsset = () => ({ status: 503, error: 'unavailable' });
  let getChatAsset = () => ({ status: 404, error: 'not_found' });
  let getChatAssetMemoryBytes = () => 0;

  function isSameOriginRequest(req) {
    const { host, origin } = req.headers;
    if (!origin) return true;
    const proxied = Boolean(
      publicOrigin && host === publicOrigin.host && origin === publicOrigin.origin,
    );
    const direct = origin === `http://${host}` && listenerAuthorities(req.socket).includes(host);
    return proxied || direct;
  }

  const deckJsonParser = express.json({ limit: '8mb' });
  const chatAssetJsonParser = express.json({ limit: '4mb' });

  app.get('/api/rooms', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json(getRoomsSummary());
  });
  const MEETING_DECK_ROUTE = '/api/rooms/:roomId/meeting-spots/:spotId/deck';

  function requireSameOriginDeckOrigin(req, res, next) {
    res.setHeader('Cache-Control', 'no-store');
    if (!isSameOriginRequest(req)) {
      res.status(403).json({ error: 'forbidden_origin' });
      return;
    }
    next();
  }

  function requireDeckSessionToken(req, res, next) {
    const sessionToken = req.get('x-coco-session-token');
    if (typeof sessionToken !== 'string' || !sessionToken.trim()) {
      res.status(401).json({ error: 'unauthorized' });
      return;
    }
    res.locals.sessionToken = sessionToken;
    next();
  }

  function requireSameOriginDeckRequest(req, res, next) {
    requireSameOriginDeckOrigin(req, res, () => requireDeckSessionToken(req, res, next));
  }

  const parseMeetingDeckBody = createJsonBodyParserMiddleware(deckJsonParser, {
    tooLargeError: 'deck_too_large',
    invalidError: 'deck_invalid',
  });

  function sendMeetingDeckResult(res, result) {
    res.status(result.status).json(
      result.error
        ? { error: result.error }
        : {
            deck: result.deck,
            slideIndex: result.slideIndex,
          },
    );
  }

  function pruneDeckUploadRateEntries(now = performance.now(), maxEntries = maxDeckRateEntries) {
    if (deckUploadIpRateIntervalMs <= 0 || deckUploadIpRateBurst <= 0) {
      deckUploadRateByIp.clear();
      return;
    }
    for (const [ip, bucket] of deckUploadRateByIp) {
      refillTokenBucket(bucket, now);
      if (bucket.tokens >= bucket.burst) {
        deckUploadRateByIp.delete(ip);
      }
    }
    while (deckUploadRateByIp.size > maxEntries) {
      const oldestIp = deckUploadRateByIp.keys().next().value;
      if (oldestIp === undefined) break;
      deckUploadRateByIp.delete(oldestIp);
    }
  }

  function consumeDeckUploadIpToken(ip, now = performance.now()) {
    if (deckUploadIpRateIntervalMs <= 0 || deckUploadIpRateBurst <= 0) return true;
    let bucket = deckUploadRateByIp.get(ip);
    if (bucket) {
      deckUploadRateByIp.delete(ip);
      deckUploadRateByIp.set(ip, bucket);
    } else {
      if (deckUploadRateByIp.size >= maxDeckRateEntries) {
        pruneDeckUploadRateEntries(now, maxDeckRateEntries - 1);
      }
      bucket = createTokenBucket(deckUploadIpRateBurst, deckUploadIpRateIntervalMs, now);
      deckUploadRateByIp.set(ip, bucket);
    }
    return consumeToken(bucket, now);
  }

  function requireDeckUploadRateLimit(req, res, next) {
    const proxied = Boolean(publicOrigin && req.headers.host === publicOrigin.host);
    const ip = resolveClientIp(req, proxied, forwardedIpHeader);
    if (!consumeDeckUploadIpToken(ip)) {
      res.status(429).json({ error: 'rate_limited' });
      return;
    }
    next();
  }

  function gateMeetingDeckUpload(req, res, next) {
    const auth = authorizeMeetingDeckUpload({
      roomId: req.params.roomId,
      spotId: req.params.spotId,
      sessionToken: res.locals.sessionToken,
    });
    if (auth.error) {
      sendMeetingDeckResult(res, auth);
      return;
    }
    next();
  }

  app.post(
    MEETING_DECK_ROUTE,
    requireSameOriginDeckOrigin,
    requireDeckUploadRateLimit,
    requireDeckSessionToken,
    gateMeetingDeckUpload,
    parseMeetingDeckBody,
    (req, res) => {
      sendMeetingDeckResult(
        res,
        uploadMeetingDeck({
          roomId: req.params.roomId,
          spotId: req.params.spotId,
          sessionToken: res.locals.sessionToken,
          body: req.body,
        }),
      );
    },
  );
  app.delete(MEETING_DECK_ROUTE, requireSameOriginDeckRequest, (req, res) => {
    sendMeetingDeckResult(
      res,
      resetMeetingDeck({
        roomId: req.params.roomId,
        spotId: req.params.spotId,
        sessionToken: res.locals.sessionToken,
      }),
    );
  });
  app.get('/api/rooms/:roomId/meeting-spots/:spotId/deck/:deckId/assets/:assetId', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    if (!isSameOriginRequest(req)) {
      res.status(403).json({ error: 'forbidden_origin' });
      return;
    }
    const sessionToken = req.get('x-coco-session-token') ?? '';
    const result = getMeetingDeckAsset({
      roomId: req.params.roomId,
      spotId: req.params.spotId,
      deckId: req.params.deckId,
      assetId: req.params.assetId,
      sessionToken,
    });
    if (!result?.asset) {
      const status = result?.status ?? 404;
      if (result?.error) {
        res.status(status).json({ error: result.error });
      } else {
        res.status(status).end();
      }
      return;
    }
    res.setHeader('Content-Type', result.asset.mimeType);
    res.send(result.asset.buffer);
  });

  const parseChatAssetBody = createJsonBodyParserMiddleware(chatAssetJsonParser, {
    tooLargeError: 'image_too_large',
    invalidError: 'image_invalid',
  });

  function gateChatAssetUpload(req, res, next) {
    const auth = authorizeChatAssetUpload({
      roomId: req.params.roomId,
      sessionToken: res.locals.sessionToken,
    });
    if (auth.error) {
      res.status(auth.status).json({ error: auth.error });
      return;
    }
    next();
  }

  app.post(
    '/api/rooms/:roomId/chat-assets',
    requireSameOriginDeckOrigin,
    requireDeckUploadRateLimit,
    requireDeckSessionToken,
    gateChatAssetUpload,
    parseChatAssetBody,
    (req, res) => {
      const result = uploadChatAsset({
        roomId: req.params.roomId,
        sessionToken: res.locals.sessionToken,
        body: req.body,
      });
      res
        .status(result.status)
        .json(result.error ? { error: result.error } : { attachment: result.attachment });
    },
  );

  app.get('/api/rooms/:roomId/chat-assets/:assetId', (req, res) => {
    const sessionToken = req.get('x-coco-session-token') ?? '';
    const result = getChatAsset({
      roomId: req.params.roomId,
      assetId: req.params.assetId,
      sessionToken,
    });
    if (!result || result.error || !result.asset) {
      res.setHeader('Cache-Control', 'no-store');
      res.status(result?.status ?? 404).json({ error: result?.error ?? 'not_found' });
      return;
    }
    res.setHeader('Content-Type', result.asset.mimeType);
    res.setHeader('Cache-Control', 'private, max-age=3600, immutable');
    res.send(result.asset.buffer);
  });
  app.use(createStaticMiddleware(distDir));
  const http = createServer(app);
  const roomManager = attachRoom(http, publicOrigin, roomOptions);
  getRoomsSummary = roomManager.getRoomsSummary;
  authorizeMeetingDeckUpload = roomManager.authorizeMeetingDeckUpload;
  uploadMeetingDeck = roomManager.uploadMeetingDeck;
  resetMeetingDeck = roomManager.resetMeetingDeck;
  getMeetingDeckAsset = roomManager.getMeetingDeckAsset;
  getMeetingDeckMemoryBytes = roomManager.getMeetingDeckMemoryBytes;
  authorizeChatAssetUpload = roomManager.authorizeChatAssetUpload;
  uploadChatAsset = roomManager.uploadChatAsset;
  getChatAsset = roomManager.getChatAsset;
  getChatAssetMemoryBytes = roomManager.getChatAssetMemoryBytes;
  return {
    http,
    getMeetingDeckMemoryBytes() {
      return getMeetingDeckMemoryBytes();
    },
    getChatAssetMemoryBytes() {
      return getChatAssetMemoryBytes();
    },
    stop() {
      deckUploadRateByIp.clear();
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
  if (process.env.WEBRTC_ICE_SERVERS) {
    roomOptions.iceServers = process.env.WEBRTC_ICE_SERVERS;
  } else if (process.env.WEBRTC_TURN_URL) {
    const turnEntry = { urls: process.env.WEBRTC_TURN_URL };
    if (process.env.WEBRTC_TURN_USERNAME) turnEntry.username = process.env.WEBRTC_TURN_USERNAME;
    if (process.env.WEBRTC_TURN_CREDENTIAL) {
      turnEntry.credential = process.env.WEBRTC_TURN_CREDENTIAL;
    }
    roomOptions.iceServers = [
      { urls: 'stun:stun.l.google.com:19302' },
      { urls: 'stun:stun1.l.google.com:19302' },
      turnEntry,
    ];
  }
  const port = Number(process.env.PORT ?? 4173);
  const { http, stop } = createCityServer(publicOrigin, roomOptions);
  http.listen(port, host, () =>
    console.log(`Land of the Dead — http://${host}:${http.address().port}`),
  );
  process.once('SIGINT', () => void stop());
  process.once('SIGTERM', () => void stop());
}
