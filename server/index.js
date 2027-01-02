import { createServer } from 'node:http';
import { isIPv4 } from 'node:net';
import { fileURLToPath, pathToFileURL } from 'node:url';
import express from 'express';
import {
  CHAT_IMAGE_MAX_BYTES,
  formatContentDispositionAttachment,
  isAllowedChatImageMime,
} from '../shared/chat-attachments.js';
import {
  MEETING_DECK_MAX_SLIDES,
  MEETING_DECK_MAX_TOTAL_BYTES,
  MEETING_WATCH_EMBED_ORIGINS,
  MEETING_WHITEBOARD_IMAGE_MAX_BYTES,
} from '../shared/meeting.js';
import { listenerAuthorities } from './addresses.js';
import { createMultipartBodyParserMiddleware, isMultipartFormData } from './multipart.js';
import {
  attachRoom,
  createIpRateLimiter,
  DEFAULT_FORWARDED_IP_HEADER,
  resolveClientIp,
} from './room.js';
import { createStaticMiddleware } from './static.js';

const DECK_UPLOAD_IP_RATE_INTERVAL_MS = 1_500;
const DECK_UPLOAD_IP_RATE_BURST = 12;
const MAX_DECK_UPLOAD_IP_RATE_ENTRIES = 1_024;
const WATCH_FRAME_SRC = MEETING_WATCH_EMBED_ORIGINS.join(' ');

function parseOptionalDimension(raw) {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) ? parsed : null;
}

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
  const deckUploadRateLimiter = createIpRateLimiter(
    deckUploadIpRateIntervalMs,
    deckUploadIpRateBurst,
    maxDeckRateEntries,
  );
  const app = express();
  app.disable('x-powered-by');
  app.use((req, res, next) => {
    const roomSources =
      publicOrigin && req.headers.host === publicOrigin.host
        ? `wss://${publicOrigin.host}`
        : `ws://${listenerAuthorities(req.socket).join(' ws://')}`;
    res.setHeader(
      'Content-Security-Policy',
      `default-src 'self'; frame-ancestors 'none'; object-src 'none'; frame-src ${WATCH_FRAME_SRC}; img-src 'self' blob:; worker-src 'self' blob:; script-src 'self' 'wasm-unsafe-eval'; connect-src 'self' ${roomSources}`,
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
  let authorizeMeetingWhiteboardAssetUpload = () => ({ status: 503, error: 'unavailable' });
  let uploadMeetingWhiteboardAsset = () => ({ status: 503, error: 'unavailable' });
  let getMeetingWhiteboardAsset = () => ({ status: 404, error: 'not_found' });
  let getMeetingWhiteboardAssetMemoryBytes = () => 0;
  let getMeetingWhiteboardAssetReclaimStats = () => ({ scanCount: 0, reclaimCallCount: 0 });
  let authorizeChatAssetUpload = () => ({ status: 503, error: 'unavailable' });
  let uploadChatAsset = () => ({ status: 503, error: 'unavailable' });
  let getChatAsset = () => ({ status: 404, error: 'not_found' });
  let getChatAssetMemoryBytes = () => 0;
  let getBinaryAssetMemoryBytes = () => 0;

  function isSameOriginRequest(req) {
    const { host, origin } = req.headers;
    if (!origin) return true;
    const proxied = Boolean(
      publicOrigin && host === publicOrigin.host && origin === publicOrigin.origin,
    );
    const direct = origin === `http://${host}` && listenerAuthorities(req.socket).includes(host);
    return proxied || direct;
  }

  const deckJsonParser = express.json({ limit: '256kb' });
  const deckMultipartParser = createMultipartBodyParserMiddleware({
    maxFiles: MEETING_DECK_MAX_SLIDES,
    maxFileBytes: MEETING_DECK_MAX_TOTAL_BYTES,
    maxTotalFileBytes: MEETING_DECK_MAX_TOTAL_BYTES,
    maxFields: 8,
    maxFieldBytes: 64 * 1024,
    maxTotalFieldBytes: 64 * 1024,
    fileFieldNames: new Set(['slides', 'slide']),
    tooLargeError: 'deck_too_large',
    invalidError: 'deck_invalid',
  });
  const whiteboardAssetMaxBytes = Math.max(
    1,
    roomOptions.whiteboardImageMaxBytes ?? MEETING_WHITEBOARD_IMAGE_MAX_BYTES,
  );
  const whiteboardAssetMultipartParser = createMultipartBodyParserMiddleware({
    maxFiles: 1,
    maxFileBytes: whiteboardAssetMaxBytes,
    maxTotalFileBytes: whiteboardAssetMaxBytes,
    maxFields: 8,
    maxFieldBytes: 16 * 1024,
    maxTotalFieldBytes: 32 * 1024,
    fileFieldNames: new Set(['file']),
    tooLargeError: 'image_too_large',
    invalidError: 'image_invalid',
  });
  const chatAssetMultipartParser = createMultipartBodyParserMiddleware({
    maxFiles: 1,
    maxFileBytes: CHAT_IMAGE_MAX_BYTES,
    maxTotalFileBytes: CHAT_IMAGE_MAX_BYTES,
    maxFields: 16,
    maxFieldBytes: 16 * 1024,
    maxTotalFieldBytes: 32 * 1024,
    fileFieldNames: new Set(['file']),
    tooLargeError: 'image_too_large',
    invalidError: 'image_invalid',
  });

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

  const parseMeetingDeckJsonBody = createJsonBodyParserMiddleware(deckJsonParser, {
    tooLargeError: 'deck_too_large',
    invalidError: 'deck_invalid',
  });

  function parseMeetingDeckBody(req, res, next) {
    if (!isMultipartFormData(req.headers['content-type'])) {
      parseMeetingDeckJsonBody(req, res, next);
      return;
    }
    deckMultipartParser(req, res, () => {
      const fields = req.multipart?.fields ?? Object.create(null);
      const files = req.multipart?.files ?? [];
      req.multipart = null;
      const manifestRaw = fields.manifest;
      if (typeof manifestRaw !== 'string' || !manifestRaw.trim()) {
        files.length = 0;
        res.status(400).json({ error: 'deck_invalid' });
        return;
      }
      let manifest;
      try {
        manifest = JSON.parse(manifestRaw);
      } catch {
        files.length = 0;
        res.status(400).json({ error: 'deck_invalid' });
        return;
      }
      if (!manifest || typeof manifest !== 'object' || !Array.isArray(manifest.slides)) {
        files.length = 0;
        res.status(400).json({ error: 'deck_invalid' });
        return;
      }
      if (manifest.slides.length === 0 && files.length === 0) {
        req.body = { title: manifest.title, slides: [] };
        next();
        return;
      }
      if (manifest.slides.length !== files.length) {
        files.length = 0;
        res.status(400).json({ error: 'deck_invalid' });
        return;
      }
      req.body = {
        title: manifest.title,
        slides: manifest.slides.map((meta, index) => {
          const file = files[index];
          const metaObj = meta && typeof meta === 'object' ? meta : null;
          const declaredMime =
            typeof metaObj?.mimeType === 'string' && metaObj.mimeType.trim()
              ? metaObj.mimeType
              : file.mimeType && file.mimeType !== 'application/octet-stream'
                ? file.mimeType
                : '';
          return {
            ...(metaObj ?? {}),
            kind: metaObj && metaObj.kind !== undefined ? metaObj.kind : 'image',
            mimeType: declaredMime,
            buffer: file.buffer,
          };
        }),
      };
      next();
    });
  }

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

  function requireDeckUploadRateLimit(req, res, next) {
    const proxied = Boolean(publicOrigin && req.headers.host === publicOrigin.host);
    const ip = resolveClientIp(req, proxied, forwardedIpHeader);
    if (!deckUploadRateLimiter.consume(ip)) {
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

  function gateMeetingWhiteboardAssetUpload(req, res, next) {
    const auth = authorizeMeetingWhiteboardAssetUpload({
      roomId: req.params.roomId,
      spotId: req.params.spotId,
      sessionToken: res.locals.sessionToken,
    });
    if (auth.error) {
      res.status(auth.status).json({ error: auth.error });
      return;
    }
    next();
  }

  function parseWhiteboardAssetBody(req, res, next) {
    whiteboardAssetMultipartParser(req, res, () => {
      const fields = req.multipart?.fields ?? Object.create(null);
      const files = req.multipart?.files ?? [];
      req.multipart = null;
      if (files.length !== 1 || files[0].fieldName !== 'file') {
        files.length = 0;
        res.status(400).json({ error: 'image_invalid' });
        return;
      }
      const file = files[0];
      const mimeType =
        typeof fields.mimeType === 'string' && fields.mimeType.trim()
          ? fields.mimeType
          : file.mimeType && file.mimeType !== 'application/octet-stream'
            ? file.mimeType
            : '';
      req.body = {
        buffer: file.buffer,
        mimeType,
        width: parseOptionalDimension(fields.width),
        height: parseOptionalDimension(fields.height),
        alt: typeof fields.alt === 'string' ? fields.alt : '',
      };
      next();
    });
  }

  app.post(
    '/api/rooms/:roomId/meeting-spots/:spotId/whiteboard/assets',
    requireSameOriginDeckOrigin,
    requireDeckUploadRateLimit,
    requireDeckSessionToken,
    gateMeetingWhiteboardAssetUpload,
    parseWhiteboardAssetBody,
    (req, res) => {
      const result = uploadMeetingWhiteboardAsset({
        roomId: req.params.roomId,
        spotId: req.params.spotId,
        sessionToken: res.locals.sessionToken,
        body: req.body,
      });
      res
        .status(result.status)
        .json(result.error ? { error: result.error } : { asset: result.asset });
    },
  );

  app.get('/api/rooms/:roomId/meeting-spots/:spotId/whiteboard/assets/:assetId', (req, res) => {
    if (!isSameOriginRequest(req)) {
      res.setHeader('Cache-Control', 'no-store');
      res.status(403).json({ error: 'forbidden_origin' });
      return;
    }
    const sessionToken = req.get('x-coco-session-token') ?? '';
    const result = getMeetingWhiteboardAsset({
      roomId: req.params.roomId,
      spotId: req.params.spotId,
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

  function parseChatAssetBody(req, res, next) {
    chatAssetMultipartParser(req, res, () => {
      const fields = req.multipart?.fields ?? Object.create(null);
      const files = req.multipart?.files ?? [];
      req.multipart = null;
      if (files.length !== 1 || files[0].fieldName !== 'file') {
        files.length = 0;
        res.status(400).json({ error: 'image_invalid' });
        return;
      }
      const file = files[0];
      const mimeType =
        typeof fields.mimeType === 'string' && fields.mimeType.trim()
          ? fields.mimeType
          : file.mimeType && file.mimeType !== 'application/octet-stream'
            ? file.mimeType
            : '';
      const filename =
        typeof fields.filename === 'string' && fields.filename.trim()
          ? fields.filename
          : file.filename;
      req.body = {
        buffer: file.buffer,
        mimeType,
        filename,
        width: parseOptionalDimension(fields.width),
        height: parseOptionalDimension(fields.height),
        alt: typeof fields.alt === 'string' ? fields.alt : '',
      };
      next();
    });
  }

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
    async (req, res) => {
      try {
        const result = await uploadChatAsset({
          roomId: req.params.roomId,
          sessionToken: res.locals.sessionToken,
          body: req.body,
        });
        if (res.headersSent || res.writableEnded) return;
        res
          .status(result.status)
          .json(result.error ? { error: result.error } : { attachment: result.attachment });
      } catch {
        if (!res.headersSent && !res.writableEnded) {
          res.status(503).json({ error: 'unavailable' });
        }
      }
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
    if (!isAllowedChatImageMime(result.asset.mimeType)) {
      res.setHeader(
        'Content-Disposition',
        formatContentDispositionAttachment(result.asset.filename, result.asset.mimeType),
      );
    }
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
  authorizeMeetingWhiteboardAssetUpload = roomManager.authorizeMeetingWhiteboardAssetUpload;
  uploadMeetingWhiteboardAsset = roomManager.uploadMeetingWhiteboardAsset;
  getMeetingWhiteboardAsset = roomManager.getMeetingWhiteboardAsset;
  getMeetingWhiteboardAssetMemoryBytes = roomManager.getMeetingWhiteboardAssetMemoryBytes;
  getMeetingWhiteboardAssetReclaimStats = roomManager.getMeetingWhiteboardAssetReclaimStats;
  authorizeChatAssetUpload = roomManager.authorizeChatAssetUpload;
  uploadChatAsset = roomManager.uploadChatAsset;
  getChatAsset = roomManager.getChatAsset;
  getChatAssetMemoryBytes = roomManager.getChatAssetMemoryBytes;
  getBinaryAssetMemoryBytes = roomManager.getBinaryAssetMemoryBytes;
  return {
    http,
    getMeetingDeckMemoryBytes() {
      return getMeetingDeckMemoryBytes();
    },
    getMeetingWhiteboardAssetMemoryBytes() {
      return getMeetingWhiteboardAssetMemoryBytes();
    },
    getMeetingWhiteboardAssetReclaimStats() {
      return getMeetingWhiteboardAssetReclaimStats();
    },
    getChatAssetMemoryBytes() {
      return getChatAssetMemoryBytes();
    },
    getBinaryAssetMemoryBytes() {
      return getBinaryAssetMemoryBytes();
    },
    stop() {
      deckUploadRateLimiter.clear();
      const closeResult = roomManager.close();
      return Promise.all([
        Promise.resolve(closeResult),
        new Promise((resolve) => http.close(resolve)),
      ]).then(() => {});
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
  const maxBinaryAssetMemoryBytes = parsePositiveInt(process.env.MAX_BINARY_ASSET_MEMORY_BYTES);
  if (maxBinaryAssetMemoryBytes) roomOptions.maxBinaryAssetMemoryBytes = maxBinaryAssetMemoryBytes;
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
