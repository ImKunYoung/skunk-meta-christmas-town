import {
  clampMeetingTimerDurationMs,
  computeMeetingTimerRemainingMs,
  computeMeetingWatchPositionSec,
  createEmptyMeetingNotes,
  createEmptyMeetingWhiteboard,
  createIdleMeetingTimer,
  createIdleMeetingWatch,
  createMeetingWhiteboardPage,
  detectImageMimeFromMagicBytes,
  formatMeetingNotesMarkdown,
  formatMeetingPollMarkdown,
  formatMeetingTimerClock,
  formatMeetingWatchTime,
  isAllowedMeetingDeckImageMime,
  isAllowedMeetingWhiteboardColor,
  MEETING_DECK_MAX_IMAGE_HEIGHT,
  MEETING_DECK_MAX_IMAGE_WIDTH,
  MEETING_DECK_MAX_MARKDOWN_BYTES,
  MEETING_DECK_MAX_SLIDES,
  MEETING_DECK_MAX_TOTAL_BYTES,
  MEETING_NOTES_AUTOSAVE_DEBOUNCE_MS,
  MEETING_POINTER_STALE_MS,
  MEETING_POINTER_THROTTLE_MS,
  MEETING_POLL_MAX_OPTIONS,
  MEETING_POLL_MIN_OPTIONS,
  MEETING_SCREEN_ANNOTATION_DEFAULT_POINTER_COLOR,
  MEETING_SCREEN_ANNOTATION_DEFAULT_STROKE_COLOR,
  MEETING_SCREEN_ANNOTATION_MAX_POINTS_PER_SEGMENT,
  MEETING_SCREEN_ANNOTATION_POINTER_IDLE_MS,
  MEETING_SCREEN_ANNOTATION_POINTER_THROTTLE_MS,
  MEETING_SCREEN_ANNOTATION_STROKE_FADE_MS,
  MEETING_SCREEN_DEFAULT_FPS,
  MEETING_SCREEN_MAX_SHARERS,
  MEETING_SCREEN_MAX_VIEWERS,
  MEETING_SLIDE_ALT_MAX_LENGTH,
  MEETING_TIMER_DEFAULT_DURATION_MS,
  MEETING_WHITEBOARD_CURSOR_IDLE_MS,
  MEETING_WHITEBOARD_CURSOR_THROTTLE_MS,
  MEETING_WHITEBOARD_DEFAULT_CAMERA,
  MEETING_WHITEBOARD_DEFAULT_COLOR,
  MEETING_WHITEBOARD_DEFAULT_ERASER_WIDTH,
  MEETING_WHITEBOARD_DEFAULT_PAGE_ID,
  MEETING_WHITEBOARD_DEFAULT_PEN_WIDTH,
  MEETING_WHITEBOARD_IMAGE_ALT_MAX_LENGTH,
  MEETING_WHITEBOARD_IMAGE_MAX_BYTES,
  MEETING_WHITEBOARD_ITEM_DEFAULTS,
  MEETING_WHITEBOARD_ITEM_TEXT_MAX_LENGTH,
  MEETING_WHITEBOARD_MAX_ITEMS,
  MEETING_WHITEBOARD_MAX_PAGES,
  MEETING_WHITEBOARD_MAX_POINTS_PER_STROKE,
  MEETING_WHITEBOARD_MAX_STROKES,
  MEETING_WHITEBOARD_MAX_ZOOM,
  MEETING_WHITEBOARD_MIN_ZOOM,
  MEETING_WHITEBOARD_PAGE_TITLE_MAX_LENGTH,
  MEETING_WHITEBOARD_VIEWPORT_SYNC_MIN_INTERVAL_MS,
  MEETING_WHITEBOARD_WORLD_MAX,
  MEETING_WHITEBOARD_WORLD_MIN,
  MEETING_WHITEBOARD_WORLD_SPAN,
  normalizeMeetingDeckMetadata,
  normalizeMeetingNoteBody,
  normalizeMeetingNoteTitle,
  normalizeMeetingPointer,
  normalizeMeetingSlideText,
  normalizeMeetingWatch,
  normalizeMeetingWhiteboard,
  normalizeMeetingWhiteboardImageAlt,
  normalizeMeetingWhiteboardPageTitle,
  normalizeMeetingWhiteboardText,
  parseMarkdownSlideDeck,
  parseYouTubeVideoId,
  resolveMeetingWhiteboardPage,
  validateMeetingNotesDraft,
  validateMeetingPointerCoords,
  validateMeetingScreenAnnotation,
  validateMeetingWhiteboardCursor,
  validateMeetingWhiteboardItem,
  validateMeetingWhiteboardStroke,
  validateMeetingWhiteboardViewport,
  validatePollDraft,
} from '../shared/meeting.js';
import { spots } from '../shared/navigation.js';
import { setFieldErrorState } from './field-error.js';
import {
  createDynamicTablistController,
  createFullscreenFocusController,
  findAdjacentEntry,
  focusElement,
  preserveFocusAcrossUpdate,
  reconcileChildren,
  resolveTablistNavigationIndex,
  setElementDisabled,
  setElementHidden,
} from './focus.js';
import { getLocale, localizeSpot, t } from './i18n-core.js';
import { setInlineStatusState } from './inline-status.js';
import { createKeyboard2DSurfaceController } from './meeting-keyboard-surface.js';
import {
  clientPointToVideoNormalized,
  computeVideoContentRect,
  createScreenAnnotationStore,
  renderScreenAnnotationCanvas,
  renderScreenPointersLayer,
} from './meeting-screen-annotation.js';
import { createMeetingScreenShareController } from './meeting-screen-share.js';
import { createMeetingWatchPlayer } from './meeting-watch.js';
import { createSlideImageLoader, sharedSlideImageLoader } from './slide-image-loader.js';
import { DEFAULT_PRIVATE_VOICE_ZONES, DEFAULT_SPOTLIGHT_VOICE_ZONES } from './voice-range.js';
import { createVoiceZoneShellController } from './voice-zone-shell.js';

export function dispatchMeetingActionPacket({
  type,
  spotId,
  payload,
  allowWhenLocked = false,
  isLockedByOther = false,
  socket = null,
  openReadyState = typeof WebSocket !== 'undefined' ? WebSocket.OPEN : 1,
  offlineTitleKey = null,
  offlineDedupeKey = null,
  showToast = null,
  announcer = null,
  t: translate = t,
} = {}) {
  if (!spotId || !payload?.action) return false;
  if (!allowWhenLocked && isLockedByOther) return false;
  if (socket?.readyState === openReadyState) {
    socket.send(JSON.stringify({ type, spotId, ...payload }));
    return true;
  }
  if (offlineTitleKey) {
    const detail = translate('meeting.offlineDetail');
    showToast?.(translate(offlineTitleKey), detail, { announce: false });
    announcer?.announcePolite?.(detail, {
      dedupeKey: offlineDedupeKey ?? `meeting-offline-${type}`,
      forceRepeat: true,
    });
  }
  return false;
}

export const MEETING_SLIDE_ANNOUNCE_KEY = 'meeting-slide';
const MEETING_SLIDE_IMAGE_ANNOUNCE_KEY = 'meeting-slide-image';
const MEETING_DECK_ANNOUNCE_KEY = 'meeting-deck';
export const MEETING_PRESENTER_ANNOUNCE_KEY = 'meeting-presenter';
const BOARD_ITEM_TYPE_LABEL_KEYS = {
  sticky: 'meeting.boardToolSticky',
  text: 'meeting.boardToolText',
  rect: 'meeting.boardToolRect',
  circle: 'meeting.boardToolCircle',
  arrow: 'meeting.boardToolArrow',
  image: 'meeting.boardToolImage',
};
export const MEETING_POLL_ANNOUNCE_KEY = 'meeting-poll';
export const MEETING_TIMER_ANNOUNCE_KEY = 'meeting-timer';
export const MEETING_NOTES_ANNOUNCE_KEY = 'meeting-notes';
const MEETING_NOTES_SAVE_STATE_ANNOUNCE_KEY = 'meeting-notes-save-state';
const MEETING_WHITEBOARD_ANNOUNCE_KEY = 'meeting-whiteboard';
const MEETING_POINTER_ANNOUNCE_KEY = 'meeting-pointer';
export const MEETING_SCREEN_ANNOUNCE_KEY = 'meeting-screen';

const WHITEBOARD_BASE_WIDTH = 480;
const WHITEBOARD_PREVIEW_MAX_POINTS = MEETING_WHITEBOARD_MAX_POINTS_PER_STROKE * 2;
const WHITEBOARD_EXPORT_WIDTH = 960;
const WHITEBOARD_EXPORT_HEIGHT = 540;
const WHITEBOARD_EXPORT_MAX_WIDTH = 2560;
const WHITEBOARD_EXPORT_MAX_HEIGHT = 1440;
const WHITEBOARD_GRID_BASE_STEP = 20;
const WHITEBOARD_BG_COLOR = '#0a0c21';
const WHITEBOARD_DOT_COLOR = 'rgba(60, 232, 201, 0.18)';
const WHITEBOARD_ITEM_TOOL_SET = new Set(['sticky', 'text', 'rect', 'circle', 'arrow']);
const WHITEBOARD_STICKY_FILLS = Object.freeze({
  '#3ce8c9': 'rgba(45, 212, 191, 0.22)',
  '#fabc45': 'rgba(238, 152, 0, 0.22)',
  '#ffb4ab': 'rgba(255, 165, 174, 0.22)',
  '#e0e0fe': 'rgba(218, 226, 253, 0.18)',
});

export function clampWhiteboardCamera(camera) {
  const rawZoom = Number.isFinite(camera?.zoom)
    ? camera.zoom
    : MEETING_WHITEBOARD_DEFAULT_CAMERA.zoom;
  const zoom = Math.min(
    MEETING_WHITEBOARD_MAX_ZOOM,
    Math.max(MEETING_WHITEBOARD_MIN_ZOOM, rawZoom),
  );
  const rawCenterX = Number.isFinite(camera?.centerX)
    ? camera.centerX
    : MEETING_WHITEBOARD_DEFAULT_CAMERA.centerX;
  const rawCenterY = Number.isFinite(camera?.centerY)
    ? camera.centerY
    : MEETING_WHITEBOARD_DEFAULT_CAMERA.centerY;
  const centerX = Math.min(
    MEETING_WHITEBOARD_WORLD_MAX,
    Math.max(MEETING_WHITEBOARD_WORLD_MIN, rawCenterX),
  );
  const centerY = Math.min(
    MEETING_WHITEBOARD_WORLD_MAX,
    Math.max(MEETING_WHITEBOARD_WORLD_MIN, rawCenterY),
  );
  return {
    centerX: Math.round(centerX * 10_000) / 10_000,
    centerY: Math.round(centerY * 10_000) / 10_000,
    zoom: Math.round(zoom * 1_000) / 1_000,
  };
}

export function worldToScreen(wx, wy, camera, viewportWidth, viewportHeight) {
  const cam = camera ?? MEETING_WHITEBOARD_DEFAULT_CAMERA;
  const zoom = Number.isFinite(cam.zoom) && cam.zoom > 0 ? cam.zoom : 1;
  const cx = Number.isFinite(cam.centerX) ? cam.centerX : 0.5;
  const cy = Number.isFinite(cam.centerY) ? cam.centerY : 0.5;
  return [((wx - cx) * zoom + 0.5) * viewportWidth, ((wy - cy) * zoom + 0.5) * viewportHeight];
}

export function screenToWorld(sx, sy, camera, viewportWidth, viewportHeight) {
  const cam = camera ?? MEETING_WHITEBOARD_DEFAULT_CAMERA;
  const zoom = Number.isFinite(cam.zoom) && cam.zoom > 0 ? cam.zoom : 1;
  const cx = Number.isFinite(cam.centerX) ? cam.centerX : 0.5;
  const cy = Number.isFinite(cam.centerY) ? cam.centerY : 0.5;
  const safeW = viewportWidth > 0 ? viewportWidth : 1;
  const safeH = viewportHeight > 0 ? viewportHeight : 1;
  const rawX = (sx / safeW - 0.5) / zoom + cx;
  const rawY = (sy / safeH - 0.5) / zoom + cy;
  const x = Math.min(MEETING_WHITEBOARD_WORLD_MAX, Math.max(MEETING_WHITEBOARD_WORLD_MIN, rawX));
  const y = Math.min(MEETING_WHITEBOARD_WORLD_MAX, Math.max(MEETING_WHITEBOARD_WORLD_MIN, rawY));
  return [Math.round(x * 10_000) / 10_000, Math.round(y * 10_000) / 10_000];
}

export function computeWhiteboardContentBounds(strokes, items) {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  const includePoint = (x, y) => {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  };
  if (Array.isArray(strokes)) {
    for (const stroke of strokes) {
      if (!Array.isArray(stroke?.points)) continue;
      for (const pt of stroke.points) {
        if (Array.isArray(pt) && pt.length >= 2) {
          includePoint(pt[0], pt[1]);
        }
      }
    }
  }
  if (Array.isArray(items)) {
    for (const item of items) {
      if (!item || typeof item !== 'object') continue;
      if (item.type === 'arrow') {
        includePoint(item.x, item.y);
        includePoint(item.x2 ?? item.x, item.y2 ?? item.y);
      } else {
        const x = item.x ?? 0;
        const y = item.y ?? 0;
        const w = item.w ?? 0.18;
        const h = item.h ?? 0.16;
        includePoint(x, y);
        includePoint(x + w, y + h);
      }
    }
  }
  if (!Number.isFinite(minX)) return null;
  return { minX, minY, maxX, maxY };
}

export function computeFitWhiteboardCamera(strokes, items, padding = 0.12) {
  const bounds = computeWhiteboardContentBounds(strokes, items);
  if (!bounds) return { ...MEETING_WHITEBOARD_DEFAULT_CAMERA };
  const pad = Number.isFinite(padding) && padding >= 0 ? padding : 0.12;
  const spanX = Math.max(0.25, bounds.maxX - bounds.minX + pad * 2);
  const spanY = Math.max(0.25, bounds.maxY - bounds.minY + pad * 2);
  const zoom = Math.min(1 / spanX, 1 / spanY, 1.5);
  return clampWhiteboardCamera({
    centerX: (bounds.minX + bounds.maxX) / 2,
    centerY: (bounds.minY + bounds.maxY) / 2,
    zoom,
  });
}

const whiteboardMinimapCache = new WeakMap();

function invalidateWhiteboardMinimapCache(canvas) {
  if (canvas) {
    whiteboardMinimapCache.delete(canvas);
  }
}

function drawWhiteboardMinimapStatic(ctx, strokes, items, width, height) {
  const toMiniX = (wx) =>
    ((wx - MEETING_WHITEBOARD_WORLD_MIN) / MEETING_WHITEBOARD_WORLD_SPAN) * width;
  const toMiniY = (wy) =>
    ((wy - MEETING_WHITEBOARD_WORLD_MIN) / MEETING_WHITEBOARD_WORLD_SPAN) * height;

  ctx.clearRect(0, 0, width, height);
  ctx.fillStyle = '#0a0e19';
  ctx.fillRect(0, 0, width, height);

  // Subtle origin [0, 1] frame guide
  ctx.save();
  ctx.strokeStyle = 'rgba(87, 241, 219, 0.18)';
  ctx.lineWidth = 1;
  ctx.strokeRect?.(
    toMiniX(0),
    toMiniY(0),
    width / MEETING_WHITEBOARD_WORLD_SPAN,
    height / MEETING_WHITEBOARD_WORLD_SPAN,
  );

  // Plot stroke bounds
  if (Array.isArray(strokes)) {
    for (const stroke of strokes) {
      if (
        stroke?.tool === 'eraser' ||
        !Array.isArray(stroke?.points) ||
        stroke.points.length === 0
      ) {
        continue;
      }
      let sMinX = Infinity;
      let sMinY = Infinity;
      let sMaxX = -Infinity;
      let sMaxY = -Infinity;
      for (const pt of stroke.points) {
        if (!Array.isArray(pt) || pt.length < 2) continue;
        if (pt[0] < sMinX) sMinX = pt[0];
        if (pt[1] < sMinY) sMinY = pt[1];
        if (pt[0] > sMaxX) sMaxX = pt[0];
        if (pt[1] > sMaxY) sMaxY = pt[1];
      }
      if (!Number.isFinite(sMinX)) continue;
      const rx = toMiniX(sMinX);
      const ry = toMiniY(sMinY);
      const rw = Math.max(2, toMiniX(sMaxX) - rx);
      const rh = Math.max(2, toMiniY(sMaxY) - ry);
      ctx.fillStyle = stroke.color || MEETING_WHITEBOARD_DEFAULT_COLOR;
      ctx.fillRect(rx, ry, rw, rh);
    }
  }

  // Plot simplified items
  if (Array.isArray(items)) {
    for (const item of items) {
      if (!item || typeof item !== 'object') continue;
      const color = item.color || MEETING_WHITEBOARD_DEFAULT_COLOR;
      if (item.type === 'arrow') {
        ctx.strokeStyle = color;
        ctx.lineWidth = 1.25;
        ctx.beginPath();
        ctx.moveTo(toMiniX(item.x ?? 0), toMiniY(item.y ?? 0));
        ctx.lineTo(toMiniX(item.x2 ?? item.x ?? 0), toMiniY(item.y2 ?? item.y ?? 0));
        ctx.stroke();
      } else if (item.type === 'image') {
        const rx = toMiniX(item.x ?? 0);
        const ry = toMiniY(item.y ?? 0);
        const rw = Math.max(4, ((item.w ?? 0.42) / MEETING_WHITEBOARD_WORLD_SPAN) * width);
        const rh = Math.max(4, ((item.h ?? 0.32) / MEETING_WHITEBOARD_WORLD_SPAN) * height);
        ctx.fillStyle = '#27293b';
        ctx.fillRect(rx, ry, rw, rh);
        ctx.strokeStyle = '#4eead2';
        ctx.lineWidth = 1;
        ctx.strokeRect?.(rx, ry, rw, rh);
      } else {
        const rx = toMiniX(item.x ?? 0);
        const ry = toMiniY(item.y ?? 0);
        const rw = Math.max(3, ((item.w ?? 0.18) / MEETING_WHITEBOARD_WORLD_SPAN) * width);
        const rh = Math.max(3, ((item.h ?? 0.16) / MEETING_WHITEBOARD_WORLD_SPAN) * height);
        ctx.fillStyle = color;
        ctx.fillRect(rx, ry, rw, rh);
      }
    }
  }
  ctx.restore();
}

function drawWhiteboardMinimapViewport(ctx, camera, width, height) {
  const toMiniX = (wx) =>
    ((wx - MEETING_WHITEBOARD_WORLD_MIN) / MEETING_WHITEBOARD_WORLD_SPAN) * width;
  const toMiniY = (wy) =>
    ((wy - MEETING_WHITEBOARD_WORLD_MIN) / MEETING_WHITEBOARD_WORLD_SPAN) * height;

  ctx.save();
  const cam = clampWhiteboardCamera(camera);
  const visW = 1 / cam.zoom;
  const visH = 1 / cam.zoom;
  const rawVw = (visW / MEETING_WHITEBOARD_WORLD_SPAN) * width;
  const rawVh = (visH / MEETING_WHITEBOARD_WORLD_SPAN) * height;
  const vw = Math.max(8, rawVw);
  const vh = Math.max(6, rawVh);
  const vcx = toMiniX(cam.centerX);
  const vcy = toMiniY(cam.centerY);
  const vx = vcx - vw / 2;
  const vy = vcy - vh / 2;
  ctx.fillStyle = 'rgba(87, 241, 219, 0.12)';
  ctx.fillRect(vx, vy, vw, vh);
  ctx.strokeStyle = '#57f1db';
  ctx.lineWidth = 1.5;
  if (typeof ctx.strokeRect === 'function') {
    ctx.strokeRect(vx, vy, vw, vh);
  } else {
    ctx.beginPath();
    ctx.moveTo(vx, vy);
    ctx.lineTo(vx + vw, vy);
    ctx.lineTo(vx + vw, vy + vh);
    ctx.lineTo(vx, vy + vh);
    ctx.closePath?.();
    ctx.stroke();
  }
  ctx.restore();
}

export function renderWhiteboardMinimap(
  canvas,
  strokes,
  items,
  camera = MEETING_WHITEBOARD_DEFAULT_CAMERA,
  cacheOptions = null,
) {
  if (!canvas || typeof canvas.getContext !== 'function') return false;
  const ctx = canvas.getContext('2d');
  if (!ctx) return false;
  const width = canvas.width > 0 ? canvas.width : 160;
  const height = canvas.height > 0 ? canvas.height : 96;

  if (typeof ctx.drawImage === 'function') {
    let entry = whiteboardMinimapCache.get(canvas);
    if (!entry) {
      const targetDoc =
        cacheOptions?.doc ??
        canvas.ownerDocument ??
        (typeof document !== 'undefined' ? document : null);
      if (targetDoc && typeof targetDoc.createElement === 'function') {
        const offscreen = targetDoc.createElement('canvas');
        const offscreenCtx = offscreen?.getContext?.('2d') ?? null;
        if (offscreenCtx) {
          entry = {
            canvas: offscreen,
            ctx: offscreenCtx,
            zoneId: undefined,
            pageId: undefined,
            revision: undefined,
            strokes: null,
            strokeCount: -1,
            items: null,
            itemCount: -1,
            width: 0,
            height: 0,
          };
          whiteboardMinimapCache.set(canvas, entry);
        }
      }
    }
    if (entry) {
      const zoneId = cacheOptions?.zoneId ?? null;
      const pageId = cacheOptions?.pageId ?? null;
      const revision = cacheOptions?.revision ?? null;
      const strokeCount = Array.isArray(strokes) ? strokes.length : -1;
      const itemCount = Array.isArray(items) ? items.length : -1;
      const stale =
        entry.zoneId !== zoneId ||
        entry.pageId !== pageId ||
        entry.revision !== revision ||
        entry.strokes !== strokes ||
        entry.strokeCount !== strokeCount ||
        entry.items !== items ||
        entry.itemCount !== itemCount ||
        entry.width !== width ||
        entry.height !== height;
      if (stale) {
        if (entry.canvas.width !== width) entry.canvas.width = width;
        if (entry.canvas.height !== height) entry.canvas.height = height;
        drawWhiteboardMinimapStatic(entry.ctx, strokes, items, width, height);
        entry.zoneId = zoneId;
        entry.pageId = pageId;
        entry.revision = revision;
        entry.strokes = strokes;
        entry.strokeCount = strokeCount;
        entry.items = items;
        entry.itemCount = itemCount;
        entry.width = width;
        entry.height = height;
      }
      ctx.clearRect(0, 0, width, height);
      ctx.drawImage(entry.canvas, 0, 0);
      drawWhiteboardMinimapViewport(ctx, camera, width, height);
      return true;
    }
  }

  drawWhiteboardMinimapStatic(ctx, strokes, items, width, height);
  drawWhiteboardMinimapViewport(ctx, camera, width, height);
  return true;
}

export function downsampleWhiteboardPoints(
  points,
  maxPoints = MEETING_WHITEBOARD_MAX_POINTS_PER_STROKE,
) {
  if (!Array.isArray(points) || points.length <= maxPoints) return points ?? [];
  if (maxPoints <= 1) return [points[0]];
  const sampled = [];
  const lastIndex = points.length - 1;
  for (let i = 0; i < maxPoints; i += 1) {
    const idx = Math.round((i * lastIndex) / (maxPoints - 1));
    sampled.push(points[idx]);
  }
  return sampled;
}

function compactWhiteboardPreviewPoints(points, maxPoints = WHITEBOARD_PREVIEW_MAX_POINTS) {
  if (!Array.isArray(points) || points.length <= maxPoints) return points ?? [];
  const tailCount = Math.min(Math.floor(maxPoints / 4), Math.max(1, points.length - 2));
  const prefixCount = Math.max(2, Math.floor(maxPoints / 2));
  const splitIdx = points.length - tailCount;
  const compactedPrefix = downsampleWhiteboardPoints(points.slice(0, splitIdx), prefixCount);
  return compactedPrefix.concat(points.slice(splitIdx));
}

function drawWhiteboardStroke(
  ctx,
  stroke,
  width,
  height,
  camera = MEETING_WHITEBOARD_DEFAULT_CAMERA,
) {
  if (!ctx || !stroke || !Array.isArray(stroke.points) || stroke.points.length === 0) return;
  const cam = camera ?? MEETING_WHITEBOARD_DEFAULT_CAMERA;
  const zoom = Number.isFinite(cam.zoom) && cam.zoom > 0 ? cam.zoom : 1;
  const scale = (width / WHITEBOARD_BASE_WIDTH) * zoom;
  const lineWidth = Math.max(1, (stroke.width ?? MEETING_WHITEBOARD_DEFAULT_PEN_WIDTH) * scale);
  const pts = stroke.points;
  // Viewport culling when zoomed/panned
  const halfW = 0.5 / zoom;
  const halfH = 0.5 / zoom;
  const margin = Math.max(0.05, lineWidth / Math.max(1, Math.min(width, height)) / zoom);
  const visMinX = cam.centerX - halfW - margin;
  const visMaxX = cam.centerX + halfW + margin;
  const visMinY = cam.centerY - halfH - margin;
  const visMaxY = cam.centerY + halfH + margin;
  let anyVisible = false;
  for (let i = 0; i < pts.length; i += 1) {
    const [wx, wy] = pts[i];
    if (wx >= visMinX && wx <= visMaxX && wy >= visMinY && wy <= visMaxY) {
      anyVisible = true;
      break;
    }
  }
  if (!anyVisible && pts.length > 1) {
    let sMinX = Infinity;
    let sMaxX = -Infinity;
    let sMinY = Infinity;
    let sMaxY = -Infinity;
    for (let i = 0; i < pts.length; i += 1) {
      const [wx, wy] = pts[i];
      if (wx < sMinX) sMinX = wx;
      if (wx > sMaxX) sMaxX = wx;
      if (wy < sMinY) sMinY = wy;
      if (wy > sMaxY) sMaxY = wy;
    }
    if (sMaxX < visMinX || sMinX > visMaxX || sMaxY < visMinY || sMinY > visMaxY) {
      return;
    }
  } else if (!anyVisible) {
    return;
  }

  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.lineWidth = lineWidth;
  if (stroke.tool === 'eraser') {
    ctx.globalCompositeOperation = 'destination-out';
    ctx.strokeStyle = 'rgba(0, 0, 0, 1)';
    ctx.fillStyle = 'rgba(0, 0, 0, 1)';
  } else {
    ctx.globalCompositeOperation = 'source-over';
    ctx.strokeStyle = stroke.color || MEETING_WHITEBOARD_DEFAULT_COLOR;
    ctx.fillStyle = stroke.color || MEETING_WHITEBOARD_DEFAULT_COLOR;
  }
  if (pts.length === 1) {
    const [sx, sy] = worldToScreen(pts[0][0], pts[0][1], cam, width, height);
    ctx.beginPath();
    ctx.arc(sx, sy, lineWidth / 2, 0, Math.PI * 2);
    ctx.fill();
  } else {
    const [x0, y0] = worldToScreen(pts[0][0], pts[0][1], cam, width, height);
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    for (let i = 1; i < pts.length; i += 1) {
      const [sx, sy] = worldToScreen(pts[i][0], pts[i][1], cam, width, height);
      ctx.lineTo(sx, sy);
    }
    ctx.stroke();
  }
  ctx.restore();
}

function resolveWhiteboardCanvasSize(canvas, { rect = null, dpr = null } = {}) {
  const targetRect =
    rect ??
    (typeof canvas.getBoundingClientRect === 'function' ? canvas.getBoundingClientRect() : null);
  const cssWidth = targetRect && targetRect.width > 0 ? targetRect.width : 480;
  const cssHeight =
    targetRect && targetRect.height > 0 ? targetRect.height : Math.round((cssWidth * 9) / 16);
  const pixelRatio =
    Number.isFinite(dpr) && dpr > 0
      ? dpr
      : typeof window !== 'undefined' && Number.isFinite(window.devicePixelRatio)
        ? Math.min(2, Math.max(1, window.devicePixelRatio))
        : 1;
  return {
    targetWidth: Math.max(1, Math.round(cssWidth * pixelRatio)),
    targetHeight: Math.max(1, Math.round(cssHeight * pixelRatio)),
  };
}

export function formatWhiteboardExportFilename(spotId, pageTitle = '') {
  const cleanSpot =
    String(spotId || 'board')
      .toLowerCase()
      .replace(/[^a-z0-9-]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'board';
  const cleanPage = String(pageTitle || 'page-1')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32);
  return cleanPage
    ? `meeting-board-${cleanSpot}-${cleanPage}.png`
    : `meeting-board-${cleanSpot}.png`;
}

function drawWhiteboardKeyboardCursor(ctx, cursor, width, height) {
  if (!ctx || !cursor || typeof cursor !== 'object') return;
  if (!Number.isFinite(cursor.x) || !Number.isFinite(cursor.y)) return;
  const cx = Math.min(1, Math.max(0, cursor.x)) * width;
  const cy = Math.min(1, Math.max(0, cursor.y)) * height;
  const scale = Math.max(0.75, width / WHITEBOARD_BASE_WIDTH);
  const radius = Math.round(9 * scale);
  const arm = Math.round(14 * scale);
  const isDrawing = Boolean(cursor.drawing);
  const isEraser = cursor.tool === 'eraser';
  const accentColor = isEraser ? '#ffffff' : cursor.color || MEETING_WHITEBOARD_DEFAULT_COLOR;

  ctx.save();
  ctx.globalCompositeOperation = 'source-over';
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  // Outer dark contrast halo
  ctx.strokeStyle = '#140d23';
  ctx.lineWidth = Math.max(3, 4 * scale);
  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, Math.PI * 2);
  ctx.stroke();

  // Inner bright reticle ring
  ctx.strokeStyle = isDrawing ? accentColor : '#ffcf87';
  ctx.lineWidth = Math.max(1.5, 2 * scale);
  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, Math.PI * 2);
  ctx.stroke();

  // Crosshair ticks
  ctx.beginPath();
  ctx.moveTo(cx - arm, cy);
  ctx.lineTo(cx - radius - 2, cy);
  ctx.moveTo(cx + radius + 2, cy);
  ctx.lineTo(cx + arm, cy);
  ctx.moveTo(cx, cy - arm);
  ctx.lineTo(cx, cy - radius - 2);
  ctx.moveTo(cx, cy + radius + 2);
  ctx.lineTo(cx, cy + arm);
  ctx.stroke();

  // Center dot (larger and accented while drawing)
  ctx.fillStyle = isDrawing ? accentColor : '#ffcf87';
  ctx.beginPath();
  ctx.arc(cx, cy, isDrawing ? Math.max(3, 3.5 * scale) : Math.max(2, 2.2 * scale), 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

export function renderWhiteboardCanvas(
  canvas,
  strokes,
  {
    previewStroke = null,
    dpr = null,
    camera = MEETING_WHITEBOARD_DEFAULT_CAMERA,
    keyboardCursor = null,
  } = {},
) {
  if (!canvas || typeof canvas.getContext !== 'function') return false;
  const { targetWidth, targetHeight } = resolveWhiteboardCanvasSize(canvas, { dpr });
  if (canvas.width !== targetWidth) canvas.width = targetWidth;
  if (canvas.height !== targetHeight) canvas.height = targetHeight;
  const ctx = canvas.getContext('2d');
  if (!ctx) return false;
  ctx.clearRect(0, 0, targetWidth, targetHeight);
  if (Array.isArray(strokes)) {
    for (const stroke of strokes) {
      drawWhiteboardStroke(ctx, stroke, targetWidth, targetHeight, camera);
    }
  }
  if (previewStroke) {
    drawWhiteboardStroke(ctx, previewStroke, targetWidth, targetHeight, camera);
  }
  if (keyboardCursor) {
    drawWhiteboardKeyboardCursor(ctx, keyboardCursor, targetWidth, targetHeight);
  }
  return true;
}

const WHITEBOARD_CURSOR_THEMES = Object.freeze([
  Object.freeze({ arrow: '#38e8c6', bg: '#38e8c6', text: '#00382e' }),
  Object.freeze({ arrow: '#ffc640', bg: '#ffc640', text: '#261a00' }),
  Object.freeze({ arrow: '#ffbfc4', bg: '#ffbfc4', text: '#400010' }),
  Object.freeze({ arrow: '#c8d4ff', bg: '#c8d4ff', text: '#101836' }),
  Object.freeze({ arrow: '#7dd3fc', bg: '#7dd3fc', text: '#082032' }),
  Object.freeze({ arrow: '#a3e635', bg: '#a3e635', text: '#1a2e05' }),
]);
const WHITEBOARD_CURSOR_FADE_WINDOW_MS = 400;
const WHITEBOARD_CURSOR_SVG_NS = 'http://www.w3.org/2000/svg';
const whiteboardCursorNodeMeta = new WeakMap();

export function getWhiteboardCursorTheme(actorId) {
  const key = typeof actorId === 'string' ? actorId : '';
  let hash = 2166136261;
  for (let i = 0; i < key.length; i += 1) {
    hash ^= key.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const index = (hash >>> 0) % WHITEBOARD_CURSOR_THEMES.length;
  return WHITEBOARD_CURSOR_THEMES[index];
}

export function renderWhiteboardCursorsLayer(
  layerEl,
  cursors,
  {
    camera = MEETING_WHITEBOARD_DEFAULT_CAMERA,
    activePageId = MEETING_WHITEBOARD_DEFAULT_PAGE_ID,
    width = 0,
    height = 0,
    visible = true,
    nowMs = Date.now(),
    idleMs = MEETING_WHITEBOARD_CURSOR_IDLE_MS,
    doc = null,
  } = {},
) {
  if (!layerEl) return 0;
  const ownerDoc =
    doc ?? layerEl.ownerDocument ?? (typeof document !== 'undefined' ? document : null);
  const stageW = Number.isFinite(width) && width > 0 ? width : 0;
  const stageH = Number.isFinite(height) && height > 0 ? height : 0;
  const safeIdleMs =
    Number.isFinite(idleMs) && idleMs > 0 ? idleMs : MEETING_WHITEBOARD_CURSOR_IDLE_MS;

  const existingNodes = new Map();
  const children = layerEl.children;
  if (children && children.length > 0) {
    for (let i = children.length - 1; i >= 0; i -= 1) {
      const child = children[i];
      const id = child?.dataset?.actorId;
      if (id) existingNodes.set(id, child);
      else child?.remove?.();
    }
  }

  const clearAll = () => {
    for (const node of existingNodes.values()) {
      node.remove?.();
    }
    return 0;
  };

  if (!visible || stageW <= 0 || stageH <= 0 || !Array.isArray(cursors) || cursors.length === 0) {
    return clearAll();
  }

  const seenIds = new Set();
  const workList = [];
  let needsMeasurement = false;

  for (let i = 0; i < cursors.length; i += 1) {
    const cursor = cursors[i];
    if (!cursor || typeof cursor.actorId !== 'string' || !cursor.actorId) continue;
    if (cursor.pageId !== activePageId) continue;
    const age = nowMs - (Number.isFinite(cursor.updatedAt) ? cursor.updatedAt : nowMs);
    if (age >= safeIdleMs) continue;
    const [rawSx, rawSy] = worldToScreen(cursor.x, cursor.y, camera, stageW, stageH);
    if (
      !Number.isFinite(rawSx) ||
      !Number.isFinite(rawSy) ||
      rawSx < 0 ||
      rawSx > stageW ||
      rawSy < 0 ||
      rawSy > stageH
    ) {
      continue;
    }

    seenIds.add(cursor.actorId);
    const sx = Number(rawSx.toFixed(2));
    const sy = Number(rawSy.toFixed(2));
    const nextTransform = `translate3d(${Number((sx - 2).toFixed(2))}px, ${Number((sy - 2).toFixed(2))}px, 0)`;
    let cursorEl = existingNodes.get(cursor.actorId);
    let meta = cursorEl ? whiteboardCursorNodeMeta.get(cursorEl) : null;
    if (!cursorEl && ownerDoc?.createElement) {
      cursorEl = ownerDoc.createElement('div');
      cursorEl.className = 'meeting-board-cursor';
      if (cursorEl.style) cursorEl.style.transform = nextTransform;
      if (cursorEl.dataset) cursorEl.dataset.actorId = cursor.actorId;
      else cursorEl.setAttribute?.('data-actor-id', cursor.actorId);

      let pathEl = null;
      if (typeof ownerDoc.createElementNS === 'function') {
        const svgEl = ownerDoc.createElementNS(WHITEBOARD_CURSOR_SVG_NS, 'svg');
        svgEl.setAttribute?.('class', 'meeting-board-cursor-arrow');
        svgEl.setAttribute?.('width', '18');
        svgEl.setAttribute?.('height', '18');
        svgEl.setAttribute?.('viewBox', '0 0 18 18');
        svgEl.setAttribute?.('aria-hidden', 'true');
        pathEl = ownerDoc.createElementNS(WHITEBOARD_CURSOR_SVG_NS, 'path');
        pathEl.setAttribute?.('d', 'M2 2L15 7.5L9.5 9.5L7.5 15L2 2Z');
        pathEl.setAttribute?.('stroke', '#0c1325');
        pathEl.setAttribute?.('stroke-width', '1.5');
        pathEl.setAttribute?.('stroke-linejoin', 'round');
        svgEl.appendChild(pathEl);
        cursorEl.appendChild(svgEl);
      }

      const labelEl = ownerDoc.createElement('span');
      labelEl.className = 'meeting-board-cursor-label';
      cursorEl.appendChild(labelEl);
      layerEl.appendChild(cursorEl);

      meta = {
        pathEl,
        labelEl,
        lastText: null,
        lastHidden: null,
        cachedLabelWidth: null,
        lastThemeArrow: null,
        lastSide: null,
        lastFading: null,
        lastTransform: nextTransform,
      };
      whiteboardCursorNodeMeta.set(cursorEl, meta);
    }
    if (!cursorEl) continue;
    if (!meta) {
      meta = {
        pathEl: cursorEl.querySelector?.('path') ?? null,
        labelEl: cursorEl.querySelector?.('.meeting-board-cursor-label') ?? null,
        lastText: null,
        lastHidden: null,
        cachedLabelWidth: null,
        lastThemeArrow: null,
        lastSide: null,
        lastFading: null,
        lastTransform: null,
      };
      whiteboardCursorNodeMeta.set(cursorEl, meta);
    }

    const nextText = typeof cursor.actorName === 'string' ? cursor.actorName.trim() : '';
    const nextHidden = !nextText;
    if (meta.lastText !== nextText) {
      if (meta.labelEl && meta.labelEl.textContent !== nextText) {
        meta.labelEl.textContent = nextText;
      }
      meta.lastText = nextText;
      meta.cachedLabelWidth = nextHidden ? 0 : null;
    }
    if (meta.lastHidden !== nextHidden) {
      if (meta.labelEl && Boolean(meta.labelEl.hidden) !== nextHidden) {
        meta.labelEl.hidden = nextHidden;
      }
      meta.lastHidden = nextHidden;
      if (nextHidden) meta.cachedLabelWidth = 0;
    }
    if (meta.cachedLabelWidth === null && meta.labelEl && !nextHidden) {
      needsMeasurement = true;
    }
    workList.push({
      cursor,
      cursorEl,
      meta,
      sx,
      sy,
      nextTransform,
      fading: age >= Math.max(0, safeIdleMs - WHITEBOARD_CURSOR_FADE_WINDOW_MS),
    });
  }

  for (const [actorId, node] of existingNodes.entries()) {
    if (!seenIds.has(actorId)) {
      node.remove?.();
    }
  }

  if (needsMeasurement) {
    for (let i = 0; i < workList.length; i += 1) {
      const { meta } = workList[i];
      if (meta.cachedLabelWidth === null && meta.labelEl && !meta.lastHidden) {
        const measuredW = Number(meta.labelEl.offsetWidth);
        meta.cachedLabelWidth = Number.isFinite(measuredW) && measuredW > 0 ? measuredW : 0;
      }
    }
  }

  for (let i = 0; i < workList.length; i += 1) {
    const { cursor, cursorEl, meta, sx, nextTransform, fading } = workList[i];
    const nextText = meta.lastText || '';
    const estimatedLabelW =
      meta.cachedLabelWidth > 0
        ? meta.cachedLabelWidth
        : nextText
          ? Math.ceil(nextText.length * 6.8 + 18)
          : 0;
    const flipLeft =
      estimatedLabelW > 0 && sx + 12 + estimatedLabelW + 8 > stageW && sx >= stageW * 0.45;
    const nextSide = flipLeft ? 'left' : 'right';
    if (meta.lastSide !== nextSide) {
      if (cursorEl.dataset) cursorEl.dataset.labelSide = nextSide;
      else cursorEl.setAttribute?.('data-label-side', nextSide);
      meta.lastSide = nextSide;
    }
    const fadingStr = fading ? 'true' : 'false';
    if (meta.lastFading !== fadingStr) {
      if (cursorEl.dataset) cursorEl.dataset.fading = fadingStr;
      else cursorEl.setAttribute?.('data-fading', fadingStr);
      meta.lastFading = fadingStr;
    }
    if (cursorEl.style && meta.lastTransform !== nextTransform) {
      if (cursorEl.style.transform !== nextTransform) {
        cursorEl.style.transform = nextTransform;
      }
      meta.lastTransform = nextTransform;
    }
    const theme = getWhiteboardCursorTheme(cursor.actorId);
    if (meta.lastThemeArrow !== theme.arrow) {
      meta.pathEl?.setAttribute?.('fill', theme.arrow);
      cursorEl.style?.setProperty?.('--board-cursor-bg', theme.bg);
      cursorEl.style?.setProperty?.('--board-cursor-text', theme.text);
      meta.lastThemeArrow = theme.arrow;
    }
  }
  return workList.length;
}

function drawRoundedRectPath(ctx, x, y, w, h, radius) {
  const r = Math.min(radius, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  if (typeof ctx.quadraticCurveTo === 'function') {
    ctx.quadraticCurveTo(x + w, y, x + w, y + r);
    ctx.lineTo(x + w, y + h - r);
    ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    ctx.lineTo(x + r, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - r);
    ctx.lineTo(x, y + r);
    ctx.quadraticCurveTo(x, y, x + r, y);
  } else {
    ctx.lineTo(x + w, y + h);
    ctx.lineTo(x, y + h);
    ctx.lineTo(x, y);
  }
  ctx.closePath?.();
}

function wrapCanvasTextLines(ctx, text, maxWidth, maxLines = 6) {
  if (!text) return [];
  const paragraphs = String(text).split('\n');
  const lines = [];
  const measure = (str) =>
    typeof ctx.measureText === 'function' ? ctx.measureText(str).width : str.length * 8;
  for (const para of paragraphs) {
    if (lines.length >= maxLines) break;
    const words = para.split(/\s+/).filter(Boolean);
    if (words.length === 0) {
      lines.push('');
      continue;
    }
    let current = words[0];
    for (let i = 1; i < words.length; i += 1) {
      const candidate = `${current} ${words[i]}`;
      if (measure(candidate) <= maxWidth) {
        current = candidate;
      } else {
        lines.push(current);
        current = words[i];
        if (lines.length >= maxLines) break;
      }
    }
    if (lines.length < maxLines) lines.push(current);
  }
  return lines.slice(0, maxLines);
}

function drawWhiteboardItem(ctx, item, width, height, camera = MEETING_WHITEBOARD_DEFAULT_CAMERA) {
  if (!ctx || !item || typeof item !== 'object') return;
  const cam = camera ?? MEETING_WHITEBOARD_DEFAULT_CAMERA;
  const zoom = Number.isFinite(cam.zoom) && cam.zoom > 0 ? cam.zoom : 1;
  const color = item.color || MEETING_WHITEBOARD_DEFAULT_COLOR;
  const text = typeof item.text === 'string' ? item.text : '';
  const fontScale = Math.max(0.65, Math.min(1.5, (width / WHITEBOARD_EXPORT_WIDTH) * zoom));
  const bodyFontPx = Math.round(14 * fontScale);
  const lineHeightPx = Math.round(18 * fontScale);
  ctx.save();
  ctx.globalCompositeOperation = 'source-over';

  if (item.type === 'arrow') {
    const [x1, y1] = worldToScreen(item.x ?? 0, item.y ?? 0, cam, width, height);
    const [x2, y2] = worldToScreen(
      item.x2 ?? item.x ?? 0,
      item.y2 ?? item.y ?? 0,
      cam,
      width,
      height,
    );
    const angle = Math.atan2(y2 - y1, x2 - x1);
    const headLen = Math.max(8, Math.round(12 * fontScale));
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.lineWidth = Math.max(1.5, 2.5 * fontScale);
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(x2, y2);
    ctx.lineTo(
      x2 - headLen * Math.cos(angle - Math.PI / 6),
      y2 - headLen * Math.sin(angle - Math.PI / 6),
    );
    ctx.lineTo(
      x2 - headLen * Math.cos(angle + Math.PI / 6),
      y2 - headLen * Math.sin(angle + Math.PI / 6),
    );
    ctx.closePath?.();
    ctx.fill();

    if (text && typeof ctx.fillText === 'function') {
      const mx = (x1 + x2) / 2;
      const my = (y1 + y2) / 2 - Math.round(14 * fontScale);
      ctx.font = `600 ${Math.max(10, Math.round(13 * fontScale))}px sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const labelW = Math.min(200, (ctx.measureText?.(text)?.width ?? text.length * 8) + 16);
      drawRoundedRectPath(ctx, mx - labelW / 2, my - 11, labelW, 22, 11);
      ctx.fillStyle = 'rgba(6, 14, 32, 0.9)';
      ctx.fill();
      ctx.strokeStyle = color;
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.fillStyle = '#edf2ff';
      ctx.fillText(text, mx, my);
    }
    ctx.restore();
    return;
  }

  const [x, y] = worldToScreen(item.x ?? 0, item.y ?? 0, cam, width, height);
  const w = (item.w ?? 0.18) * zoom * width;
  const h = (item.h ?? 0.16) * zoom * height;

  if (item.type === 'sticky') {
    drawRoundedRectPath(ctx, x, y, w, h, Math.max(6, Math.round(12 * fontScale)));
    ctx.fillStyle =
      WHITEBOARD_STICKY_FILLS[color.toLowerCase()] ?? WHITEBOARD_STICKY_FILLS['#3ce8c9'];
    ctx.fill();
    ctx.strokeStyle = color;
    ctx.lineWidth = Math.max(1.25, 2 * fontScale);
    ctx.stroke();
    if (typeof ctx.fillText === 'function') {
      const pad = Math.max(6, Math.round(12 * fontScale));
      let textY = y + pad;
      if (item.authorName) {
        ctx.font = `700 ${Math.max(8, Math.round(10 * fontScale))}px sans-serif`;
        ctx.fillStyle = color;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'top';
        ctx.fillText(item.authorName.toUpperCase(), x + pad, textY);
        textY += Math.max(12, Math.round(16 * fontScale));
      }
      ctx.font = `500 ${bodyFontPx}px sans-serif`;
      ctx.fillStyle = '#edf2ff';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      const lines = wrapCanvasTextLines(ctx, text, Math.max(40, w - pad * 2), 5);
      for (const line of lines) {
        ctx.fillText(line, x + pad, textY);
        textY += lineHeightPx;
      }
    }
  } else if (item.type === 'text') {
    drawRoundedRectPath(ctx, x, y, w, h, Math.max(4, Math.round(8 * fontScale)));
    ctx.fillStyle = 'rgba(6, 14, 32, 0.78)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(133, 148, 144, 0.55)';
    ctx.lineWidth = 1;
    ctx.stroke();
    if (typeof ctx.fillText === 'function') {
      ctx.font = `600 ${bodyFontPx}px sans-serif`;
      ctx.fillStyle = color;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      const lines = wrapCanvasTextLines(ctx, text, Math.max(40, w - 16), 3);
      let textY = y + Math.max(4, Math.round(8 * fontScale));
      for (const line of lines) {
        ctx.fillText(line, x + Math.max(4, Math.round(8 * fontScale)), textY);
        textY += lineHeightPx;
      }
    }
  } else if (item.type === 'rect') {
    drawRoundedRectPath(ctx, x, y, w, h, Math.max(6, Math.round(12 * fontScale)));
    ctx.fillStyle = 'rgba(23, 31, 51, 0.88)';
    ctx.fill();
    ctx.strokeStyle = color;
    ctx.lineWidth = Math.max(1.25, 2 * fontScale);
    ctx.stroke();
    if (text && typeof ctx.fillText === 'function') {
      ctx.font = `600 ${bodyFontPx}px sans-serif`;
      ctx.fillStyle = '#edf2ff';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const lines = wrapCanvasTextLines(ctx, text, Math.max(40, w - 16), 3);
      const startY = y + h / 2 - ((lines.length - 1) * lineHeightPx) / 2;
      lines.forEach((line, idx) => {
        ctx.fillText(line, x + w / 2, startY + idx * lineHeightPx);
      });
    }
  } else if (item.type === 'circle') {
    ctx.beginPath();
    if (typeof ctx.ellipse === 'function') {
      ctx.ellipse(x + w / 2, y + h / 2, w / 2, h / 2, 0, 0, Math.PI * 2);
    } else {
      ctx.arc(x + w / 2, y + h / 2, Math.min(w, h) / 2, 0, Math.PI * 2);
    }
    ctx.fillStyle = 'rgba(23, 31, 51, 0.82)';
    ctx.fill();
    ctx.strokeStyle = color;
    ctx.lineWidth = Math.max(1.25, 2 * fontScale);
    ctx.stroke();
    if (text && typeof ctx.fillText === 'function') {
      ctx.font = `600 ${bodyFontPx}px sans-serif`;
      ctx.fillStyle = '#edf2ff';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const lines = wrapCanvasTextLines(ctx, text, Math.max(40, w - 20), 3);
      const startY = y + h / 2 - ((lines.length - 1) * lineHeightPx) / 2;
      lines.forEach((line, idx) => {
        ctx.fillText(line, x + w / 2, startY + idx * lineHeightPx);
      });
    }
  }
  ctx.restore();
}

export function computeWhiteboardImageWorldSize(naturalWidth, naturalHeight) {
  const stageAspect = WHITEBOARD_EXPORT_WIDTH / WHITEBOARD_EXPORT_HEIGHT;
  const imgW = Number.isFinite(naturalWidth) && naturalWidth > 0 ? naturalWidth : 16;
  const imgH = Number.isFinite(naturalHeight) && naturalHeight > 0 ? naturalHeight : 9;
  const worldAspect = imgW / imgH / stageAspect;
  let w = 0.44;
  let h = w / worldAspect;
  if (h > 0.56) {
    h = 0.56;
    w = h * worldAspect;
  }
  if (w > 0.68) {
    w = 0.68;
    h = w / worldAspect;
  }
  const minSize = 0.04;
  if (w < minSize) {
    w = minSize;
    h = Math.min(1, Math.max(minSize, w / worldAspect));
  }
  if (h < minSize) {
    h = minSize;
    w = Math.min(1, Math.max(minSize, h * worldAspect));
  }
  return {
    w: Math.round(Math.min(1, Math.max(minSize, w)) * 10_000) / 10_000,
    h: Math.round(Math.min(1, Math.max(minSize, h)) * 10_000) / 10_000,
  };
}

export function computeAspectPreservingImageResize(corner, orig, dx, dy) {
  const stageAspect = WHITEBOARD_EXPORT_WIDTH / WHITEBOARD_EXPORT_HEIGHT;
  const origW = Math.max(0.04, orig.w ?? 0.42);
  const origH = Math.max(0.04, orig.h ?? 0.32);
  const worldAspect =
    Number.isFinite(orig.naturalWidth) &&
    orig.naturalWidth > 0 &&
    Number.isFinite(orig.naturalHeight) &&
    orig.naturalHeight > 0
      ? orig.naturalWidth / orig.naturalHeight / stageAspect
      : origW / origH;
  const anchorX = corner === 'nw' || corner === 'sw' ? orig.x + origW : orig.x;
  const anchorY = corner === 'nw' || corner === 'ne' ? orig.y + origH : orig.y;
  const signX = corner === 'nw' || corner === 'sw' ? -1 : 1;
  const signY = corner === 'nw' || corner === 'ne' ? -1 : 1;
  const rawW = origW + signX * dx;
  const rawH = origH + signY * dy;
  const scaleX = rawW / origW;
  const scaleY = rawH / origH;
  const useX = Math.abs(dx / origW) >= Math.abs(dy / origH);
  let targetW = useX ? origW * scaleX : origH * scaleY * worldAspect;
  const minW = Math.max(0.04, 0.04 * worldAspect);
  const maxWByHeight = Math.min(1, 1 * worldAspect);
  const maxWByBounds =
    signX < 0 ? anchorX - MEETING_WHITEBOARD_WORLD_MIN : MEETING_WHITEBOARD_WORLD_MAX - anchorX;
  const maxHByBounds =
    signY < 0 ? anchorY - MEETING_WHITEBOARD_WORLD_MIN : MEETING_WHITEBOARD_WORLD_MAX - anchorY;
  const maxW = Math.max(minW, Math.min(1, maxWByHeight, maxWByBounds, maxHByBounds * worldAspect));
  targetW = Math.min(maxW, Math.max(minW, targetW));
  const targetH = Math.min(1, Math.max(0.04, targetW / worldAspect));
  const nextX = signX < 0 ? anchorX - targetW : anchorX;
  const nextY = signY < 0 ? anchorY - targetH : anchorY;
  return {
    x:
      Math.round(
        Math.min(
          MEETING_WHITEBOARD_WORLD_MAX - targetW,
          Math.max(MEETING_WHITEBOARD_WORLD_MIN, nextX),
        ) * 10_000,
      ) / 10_000,
    y:
      Math.round(
        Math.min(
          MEETING_WHITEBOARD_WORLD_MAX - targetH,
          Math.max(MEETING_WHITEBOARD_WORLD_MIN, nextY),
        ) * 10_000,
      ) / 10_000,
    w: Math.round(targetW * 10_000) / 10_000,
    h: Math.round(targetH * 10_000) / 10_000,
  };
}

export function exportWhiteboardToPngDataUrl(
  strokesOrBoard,
  doc = null,
  itemsArg = null,
  options = null,
) {
  const targetDoc = doc ?? (typeof document !== 'undefined' ? document : null);
  if (!targetDoc || typeof targetDoc.createElement !== 'function') return null;
  const strokes = Array.isArray(strokesOrBoard)
    ? strokesOrBoard
    : Array.isArray(strokesOrBoard?.strokes)
      ? strokesOrBoard.strokes
      : [];
  const items = Array.isArray(itemsArg)
    ? itemsArg
    : !Array.isArray(strokesOrBoard) && Array.isArray(strokesOrBoard?.items)
      ? strokesOrBoard.items
      : [];

  const bounds = computeWhiteboardContentBounds(strokes, items);
  let exportWidth = WHITEBOARD_EXPORT_WIDTH;
  let exportHeight = WHITEBOARD_EXPORT_HEIGHT;
  let exportCamera = MEETING_WHITEBOARD_DEFAULT_CAMERA;

  if (bounds) {
    const pad = 0.08;
    const minX = Math.max(MEETING_WHITEBOARD_WORLD_MIN, bounds.minX - pad);
    const minY = Math.max(MEETING_WHITEBOARD_WORLD_MIN, bounds.minY - pad);
    const maxX = Math.min(MEETING_WHITEBOARD_WORLD_MAX, bounds.maxX + pad);
    const maxY = Math.min(MEETING_WHITEBOARD_WORLD_MAX, bounds.maxY + pad);
    const outsideOrigin = minX < 0 || minY < 0 || maxX > 1 || maxY > 1;
    if (outsideOrigin) {
      const spanX = Math.max(1, maxX - minX);
      const spanY = Math.max(1, maxY - minY);
      const rawW = Math.round(spanX * WHITEBOARD_EXPORT_WIDTH);
      const rawH = Math.round(spanY * WHITEBOARD_EXPORT_HEIGHT);
      const downscale = Math.min(
        1,
        WHITEBOARD_EXPORT_MAX_WIDTH / Math.max(1, rawW),
        WHITEBOARD_EXPORT_MAX_HEIGHT / Math.max(1, rawH),
      );
      exportWidth = Math.min(
        WHITEBOARD_EXPORT_MAX_WIDTH,
        Math.max(480, Math.round(rawW * downscale)),
      );
      exportHeight = Math.min(
        WHITEBOARD_EXPORT_MAX_HEIGHT,
        Math.max(270, Math.round(rawH * downscale)),
      );
      const worldSpan = Math.max(spanX, spanY);
      exportCamera = {
        centerX: (minX + maxX) / 2,
        centerY: (minY + maxY) / 2,
        zoom: 1 / worldSpan,
      };
    }
  }

  const bgCanvas = targetDoc.createElement('canvas');
  bgCanvas.width = exportWidth;
  bgCanvas.height = exportHeight;
  const bgCtx = bgCanvas.getContext?.('2d');
  if (!bgCtx) return null;

  bgCtx.fillStyle = WHITEBOARD_BG_COLOR;
  bgCtx.fillRect(0, 0, exportWidth, exportHeight);
  bgCtx.fillStyle = WHITEBOARD_DOT_COLOR;
  const step = 24;
  for (let y = step / 2; y < exportHeight; y += step) {
    for (let x = step / 2; x < exportWidth; x += step) {
      bgCtx.beginPath();
      bgCtx.arc(x, y, 1.25, 0, Math.PI * 2);
      bgCtx.fill();
    }
  }

  const resolveImage =
    typeof options?.resolveImage === 'function'
      ? options.resolveImage
      : (url) => sharedSlideImageLoader?.getStatus?.(url)?.image ?? null;
  for (const item of items) {
    if (item?.type !== 'image' || typeof item.assetUrl !== 'string') continue;
    const img = resolveImage(item.assetUrl);
    if (!img || typeof bgCtx.drawImage !== 'function') continue;
    const [ix, iy] = worldToScreen(
      item.x ?? 0,
      item.y ?? 0,
      exportCamera,
      exportWidth,
      exportHeight,
    );
    const iw = (item.w ?? 0.42) * exportCamera.zoom * exportWidth;
    const ih = (item.h ?? 0.32) * exportCamera.zoom * exportHeight;
    try {
      bgCtx.drawImage(img, ix, iy, iw, ih);
    } catch {
      // Ignore unloaded or broken image sources during PNG export.
    }
  }

  const inkCanvas = targetDoc.createElement('canvas');
  inkCanvas.width = exportWidth;
  inkCanvas.height = exportHeight;
  const inkCtx = inkCanvas.getContext?.('2d');
  if (inkCtx && strokes.length > 0) {
    for (const stroke of strokes) {
      drawWhiteboardStroke(inkCtx, stroke, exportWidth, exportHeight, exportCamera);
    }
    bgCtx.drawImage(inkCanvas, 0, 0);
  }
  for (const item of items) {
    if (item?.type === 'image') continue;
    drawWhiteboardItem(bgCtx, item, exportWidth, exportHeight, exportCamera);
  }
  return typeof bgCanvas.toDataURL === 'function' ? bgCanvas.toDataURL('image/png') : null;
}

function resolveDoc(...elements) {
  for (const el of elements) {
    if (el?.ownerDocument) return el.ownerDocument;
  }
  return typeof document !== 'undefined' ? document : null;
}

function normalizeMeetingPresenter(entry) {
  if (!entry || typeof entry !== 'object') return null;
  if (typeof entry.presenterId !== 'string' || !entry.presenterId) return null;
  const presenterName = typeof entry.presenterName === 'string' ? entry.presenterName.trim() : '';
  return {
    presenterId: entry.presenterId,
    presenterName,
  };
}

function normalizeMeetingPoll(entry) {
  if (!entry || typeof entry !== 'object') return null;
  if (typeof entry.id !== 'string' || !entry.id) return null;
  if (typeof entry.question !== 'string' || !entry.question.trim()) return null;
  if (!Array.isArray(entry.options) || entry.options.length < MEETING_POLL_MIN_OPTIONS) return null;
  const options = entry.options
    .slice(0, MEETING_POLL_MAX_OPTIONS)
    .map((opt, index) => ({
      id: typeof opt?.id === 'string' && opt.id ? opt.id : `opt-${index}`,
      label: typeof opt?.label === 'string' ? opt.label.trim() : '',
      votes: Number.isInteger(opt?.votes) && opt.votes >= 0 ? opt.votes : 0,
    }))
    .filter((opt) => opt.label);
  if (options.length < MEETING_POLL_MIN_OPTIONS) return null;
  const allowMultiple = Boolean(entry.allowMultiple);
  const anonymous = Boolean(entry.anonymous);
  const votesByPlayer = {};
  if (entry.votesByPlayer && typeof entry.votesByPlayer === 'object') {
    for (const [playerId, rawVote] of Object.entries(entry.votesByPlayer)) {
      if (!playerId) continue;
      if (Array.isArray(rawVote)) {
        const unique = Array.from(
          new Set(
            rawVote.filter((idx) => Number.isInteger(idx) && idx >= 0 && idx < options.length),
          ),
        ).sort((a, b) => a - b);
        if (unique.length > 0) {
          votesByPlayer[playerId] = unique;
        }
      } else if (Number.isInteger(rawVote) && rawVote >= 0 && rawVote < options.length) {
        votesByPlayer[playerId] = rawVote;
      }
    }
  }
  const selfVotes = Array.isArray(entry.selfVotes)
    ? Array.from(
        new Set(
          entry.selfVotes.filter(
            (idx) => Number.isInteger(idx) && idx >= 0 && idx < options.length,
          ),
        ),
      ).sort((a, b) => a - b)
    : [];
  const totalVotes =
    Number.isInteger(entry.totalVotes) && entry.totalVotes >= 0
      ? entry.totalVotes
      : options.reduce((sum, opt) => sum + opt.votes, 0);
  const totalVoters =
    Number.isInteger(entry.totalVoters) && entry.totalVoters >= 0
      ? entry.totalVoters
      : Object.keys(votesByPlayer).length > 0
        ? Object.keys(votesByPlayer).length
        : totalVotes;
  return {
    id: entry.id,
    question: entry.question.trim(),
    options,
    allowMultiple,
    anonymous,
    totalVotes,
    totalVoters,
    selfVotes,
    votesByPlayer,
    status: entry.status === 'closed' ? 'closed' : 'open',
    createdById: typeof entry.createdById === 'string' ? entry.createdById : null,
    createdByName: typeof entry.createdByName === 'string' ? entry.createdByName.trim() : '',
    createdAt: Number.isFinite(entry.createdAt) ? entry.createdAt : null,
    closedAt: Number.isFinite(entry.closedAt) ? entry.closedAt : null,
  };
}

function normalizeMeetingTimer(entry, { serverNow = null, localNow = Date.now() } = {}) {
  if (!entry || typeof entry !== 'object') return createIdleMeetingTimer();
  const durationMs =
    clampMeetingTimerDurationMs(entry.durationMs) ?? MEETING_TIMER_DEFAULT_DURATION_MS;
  const status =
    entry.status === 'running' || entry.status === 'paused' || entry.status === 'idle'
      ? entry.status
      : 'idle';
  let remainingMs = Number.isFinite(entry.remainingMs)
    ? Math.max(0, entry.remainingMs)
    : durationMs;
  let endsAt = null;
  if (status === 'running' && Number.isFinite(entry.endsAt)) {
    if (Number.isFinite(serverNow)) {
      const serverRemaining = Math.max(0, entry.endsAt - serverNow);
      remainingMs = serverRemaining;
      endsAt = localNow + serverRemaining;
    } else {
      endsAt = entry.endsAt;
      remainingMs = Math.max(0, endsAt - localNow);
    }
  }
  return {
    status,
    durationMs,
    remainingMs,
    endsAt,
    updatedById: typeof entry.updatedById === 'string' ? entry.updatedById : null,
    updatedByName: typeof entry.updatedByName === 'string' ? entry.updatedByName.trim() : '',
  };
}

export function normalizeMeetingNotes(entry) {
  if (!entry || typeof entry !== 'object') return createEmptyMeetingNotes();
  const title = normalizeMeetingNoteTitle(entry.title ?? '');
  const body = normalizeMeetingNoteBody(entry.body ?? '');
  const revision = Number.isInteger(entry.revision) && entry.revision >= 0 ? entry.revision : 0;
  return {
    title,
    body,
    revision,
    updatedById:
      typeof entry.updatedById === 'string' && entry.updatedById ? entry.updatedById : null,
    updatedByName: typeof entry.updatedByName === 'string' ? entry.updatedByName.trim() : '',
    updatedAt: Number.isFinite(entry.updatedAt) ? entry.updatedAt : null,
  };
}

function formatMeetingNotesTimestamp(updatedAt, locale = 'en') {
  if (!Number.isFinite(updatedAt)) return '';
  const date = new Date(updatedAt);
  if (Number.isNaN(date.getTime())) return '';
  try {
    return new Intl.DateTimeFormat(locale === 'ko' ? 'ko-KR' : 'en-US', {
      hour: '2-digit',
      minute: '2-digit',
    }).format(date);
  } catch {
    const hours = String(date.getHours()).padStart(2, '0');
    const minutes = String(date.getMinutes()).padStart(2, '0');
    return `${hours}:${minutes}`;
  }
}

export function formatMeetingSlideAnnouncement(slide, { presenter = '', t: translate = t } = {}) {
  if (!slide) return '';
  const current = Number.isInteger(slide.index) ? slide.index + 1 : 1;
  const total = Number.isInteger(slide.total) && slide.total > 0 ? slide.total : 1;
  const title = typeof slide.title === 'string' ? slide.title.trim() : '';
  const alt = typeof slide.alt === 'string' ? slide.alt.trim() : '';
  const subtitle = typeof slide.subtitle === 'string' ? slide.subtitle.trim() : '';
  const bullets = Array.isArray(slide.bullets)
    ? slide.bullets.map((line) => String(line ?? '').trim()).filter(Boolean)
    : [];
  const details =
    slide.kind === 'image'
      ? alt && alt !== title
        ? alt
        : ''
      : [subtitle, ...bullets].filter(Boolean).join('. ');
  const key = presenter ? 'meeting.slideSyncedAnnounce' : 'meeting.slideAnnounce';
  const raw = translate(key, {
    presenter,
    current,
    total,
    title,
    details,
  });
  return details ? raw : raw.replace(/\.\s*$/, '');
}

export function createPrivateZoneHudController({
  hudEl = null,
  badgeEl = null,
  labelEl = null,
  spotlightBadgeEl = null,
  spotlightLabelEl = null,
  voiceRangeHintEl = null,
  slideReaderEl = null,
  drawerTabsEl = null,
  lockBannerEl = null,
  lockBannerTextEl = null,
  slideToggleEl = null,
  slideBodyEl = null,
  slideCounterEl = null,
  slideSummaryTitleEl = null,
  slideTitleEl = null,
  slideSubtitleEl = null,
  slideBulletsEl = null,
  slideFooterEl = null,
  slideImageWrapEl = null,
  slideImageEl = null,
  slideAltFormEl = null,
  slideAltInputEl = null,
  slideAltSaveEl = null,
  slideImageLoadingEl = null,
  slideImageErrorEl = null,
  slideImageRetryEl = null,
  slideDeckToggleEl = null,
  slideDeckPanelEl = null,
  slideDeckPanelMetaEl = null,
  slideDeckAttributionEl = null,
  slideDeckUploadEl = null,
  slideDeckResetEl = null,
  slideDeckResetConfirmWrapEl = null,
  slideDeckResetConfirmEl = null,
  slideDeckResetCancelEl = null,
  slideDeckErrorEl = null,
  slidePointerToggleEl = null,
  slidePointerOverlayEl = null,
  slidePointerCursorEl = null,
  slidePointerLabelEl = null,
  slidePresenterInlineEl = null,
  slidePresenterBadgeEl = null,
  slideLockToggleEl = null,
  slidePrevEl = null,
  slideNextEl = null,
  watchToggleEl = null,
  watchBodyEl = null,
  watchSummaryEl = null,
  watchUrlInputEl = null,
  watchLoadBtnEl = null,
  watchClearBtnEl = null,
  watchErrorEl = null,
  watchStageEl = null,
  watchEmptyEl = null,
  watchOverlayTopEl = null,
  watchTitlePillEl = null,
  watchStatusPillEl = null,
  watchStatusLabelEl = null,
  watchAutoplayPromptEl = null,
  watchPlayBtnEl = null,
  watchTimeEl = null,
  watchSeekEl = null,
  watchMuteBtnEl = null,
  watchVolumeEl = null,
  getWatch = null,
  getWatchViewerCount = null,
  getWatchPlayerSnapshot = null,
  onSyncWatchPlayer = null,
  timerToggleEl = null,
  timerBodyEl = null,
  timerDisplayEl = null,
  timerStatusEl = null,
  timerStartEl = null,
  timerPauseEl = null,
  timerResetEl = null,
  timerCustomMinEl = null,
  timerCustomSecEl = null,
  timerPresetEls = null,
  pollToggleEl = null,
  pollBodyEl = null,
  pollSummaryEl = null,
  pollEmptyEl = null,
  pollEmptyTitleEl = null,
  pollEmptyDetailEl = null,
  pollActiveEl = null,
  pollQuestionEl = null,
  pollStatusBadgeEl = null,
  pollMetaEl = null,
  pollOptionsEl = null,
  pollPrivacyNoteEl = null,
  pollCopyEl = null,
  pollCloseEl = null,
  pollClearEl = null,
  pollNewEl = null,
  pollFormEl = null,
  pollQuestionInputEl = null,
  pollOptionRows = null,
  pollCancelEl = null,
  pollErrorEl = null,
  notesToggleEl = null,
  notesBodyEl = null,
  notesSummaryEl = null,
  notesMetaEl = null,
  notesSaveStateEl = null,
  notesLockNoticeEl = null,
  notesConflictBannerEl = null,
  notesConflictTextEl = null,
  notesLoadLatestEl = null,
  notesTitleInputEl = null,
  notesBodyInputEl = null,
  notesSaveEl = null,
  notesCopyEl = null,
  notesClearEl = null,
  boardToggleEl = null,
  boardBodyEl = null,
  boardSummaryEl = null,
  boardLockNoticeEl = null,
  boardToolSelectEl = null,
  boardToolHandEl = null,
  boardToolPenEl = null,
  boardToolEraserEl = null,
  boardToolStickyEl = null,
  boardToolTextEl = null,
  boardToolRectEl = null,
  boardToolCircleEl = null,
  boardToolArrowEl = null,
  boardToolImageEl = null,
  boardColorSwatchEls = null,
  boardAddCenterEl = null,
  boardUndoEl = null,
  boardRedoEl = null,
  boardClearEl = null,
  boardClearConfirmWrapEl = null,
  boardClearConfirmEl = null,
  boardClearCancelEl = null,
  boardPageDeleteConfirmWrapEl = null,
  boardPageDeleteConfirmLabelEl = null,
  boardPageDeleteConfirmEl = null,
  boardPageDeleteCancelEl = null,
  boardExportEl = null,
  boardPagesTabsEl = null,
  boardPageActionsEl = null,
  boardPageRenameEl = null,
  boardPageRenameInputEl = null,
  boardPageDeleteEl = null,
  boardPagesCountEl = null,
  boardPageAddEl = null,
  boardStageEl = null,
  boardImagesLayerEl = null,
  boardCanvasEl = null,
  boardItemsLayerEl = null,
  boardCursorsLayerEl = null,
  boardZoomOutEl = null,
  boardZoomLabelEl = null,
  boardZoomInEl = null,
  boardFitEl = null,
  boardFollowEl = null,
  boardCursorsToggleEl = null,
  boardMinimapCanvasEl = null,
  boardStatusEl = null,
  screenToggleEl = null,
  screenBodyEl = null,
  screenSummaryEl = null,
  screenLivePillEl = null,
  screenLiveLabelEl = null,
  screenTelemetryEl = null,
  screenSwitcherEl = null,
  screenSharerTabsEl = null,
  screenSwitcherHintEl = null,
  screenStageEl = null,
  screenVideoEl = null,
  screenAnnotationCanvasEl = null,
  screenPointersLayerEl = null,
  screenOverlayEl = null,
  screenOverlayTitleEl = null,
  screenOverlayDetailEl = null,
  screenOverlayReconnectBtnEl = null,
  screenShareBtnEl = null,
  screenAudioToggleLabelEl = null,
  screenAudioToggleEl = null,
  screenReconnectBtnEl = null,
  screenStopBtnEl = null,
  screenForceStopBtnEl = null,
  screenAnnotateOffEl = null,
  screenAnnotatePointerEl = null,
  screenAnnotateDrawEl = null,
  screenAnnotateHintEl = null,
  screenFsToolbarEl = null,
  screenFsAnnotateOffEl = null,
  screenFsAnnotatePointerEl = null,
  screenFsAnnotateDrawEl = null,
  screenFsAnnotateHintEl = null,
  screenFsLockDividerEl = null,
  screenFsLockBadgeEl = null,
  screenFsLockTextEl = null,
  screenFsExitBtnEl = null,
  screenAudioControlsEl = null,
  screenAudioMuteBtnEl = null,
  screenAudioStatusEl = null,
  screenAudioVolumeEl = null,
  screenAutoplayPromptEl = null,
  screenUnmuteBtnEl = null,
  screenFullscreenBtnEl = null,
  screenPipBtnEl = null,
  onSelectScreenShare = null,
  getScreenAnnotationMode = () => 'off',
  onResetScreenAnnotationMode = null,
  onScreenSessionChange = null,
  getSlide = null,
  getPresenter = null,
  getPoll = null,
  getTimer = null,
  getNotes = null,
  getNotesDraft = null,
  getWhiteboard = null,
  getWhiteboardPreview = null,
  getWhiteboardPendingStrokes = null,
  getWhiteboardSyncStatus = null,
  getWhiteboardTool = () => 'pen',
  getWhiteboardColor = () => MEETING_WHITEBOARD_DEFAULT_COLOR,
  getWhiteboardCamera = () => MEETING_WHITEBOARD_DEFAULT_CAMERA,
  getWhiteboardFollowState = () => ({ following: false, presenterName: '' }),
  getWhiteboardPanState = () => 'none',
  getWhiteboardActivePageId = null,
  getRenamingBoardPageId = () => null,
  getWhiteboardHistoryState = null,
  getSelectedBoardItemId = () => null,
  getEditingBoardItemId = () => null,
  onSelectBoardPage = null,
  onStartRenameBoardPage = null,
  onCommitRenameBoardPage = null,
  onCancelRenameBoardPage = null,
  onSelectBoardItem = null,
  onStartEditBoardItem = null,
  onCommitEditBoardItem = null,
  onUpdateBoardImageAlt = null,
  onCancelEditBoardItem = null,
  onMoveBoardItem = null,
  onDeleteBoardItem = null,
  onNudgeBoardItem = null,
  getWhiteboardKeyboardCursor = null,
  getWhiteboardRemoteCursors = null,
  isWhiteboardCursorsVisible = () => true,
  getPointer = null,
  getScreenState = null,
  isLocalPointerEnabled = () => false,
  isDeckUploadInFlight = () => false,
  isPdfPageCapOpen = () => false,
  onCancelPdfPageCap = null,
  slideImageLoader = undefined,
  getSelfId = null,
  getIsRoomHost = null,
  getSessionToken = null,
  fetchFn = null,
  createObjectURL = null,
  revokeObjectURL = null,
  onVoteOption = null,
  onTimerComplete = null,
  onBoardCollapsed = null,
  onBoardFullSync = null,
  nowFn = () => Date.now(),
  setIntervalFn = (fn, ms) => setInterval(fn, ms),
  clearIntervalFn = (id) => clearInterval(id),
  announcer = null,
  focusWorld = null,
  t: translate = t,
  localizeSpot: localize = localizeSpot,
  getLocaleFn = getLocale,
  getZones = () => DEFAULT_PRIVATE_VOICE_ZONES,
  getSpotlightZones = () => DEFAULT_SPOTLIGHT_VOICE_ZONES,
  onZoneChange = null,
  onSpotlightZoneChange = null,
} = {}) {
  let slideExpanded = false;
  let screenExpanded = false;
  let watchExpanded = false;
  let watchErrorMessage = '';
  let lastRenderedWatchVideoId = null;
  let screenAudioMuted = false;
  let screenAudioVolume = 0.75;
  let screenAudioLastVolume = 0.75;
  let screenAutoplayBlocked = false;
  let lastScreenSessionKey = null;
  let lastScreenZoneId = null;
  let lastScreenRole = null;
  let lastScreenStatus = null;
  let lastScreenErrorReason = null;
  let deckPanelOpen = false;
  let deckResetConfirmOpen = false;
  let lastDeckZoneId = null;
  let timerExpanded = false;
  let pollExpanded = false;
  let notesExpanded = false;
  let boardExpanded = false;
  let boardClearConfirmOpen = false;
  let boardPageDeleteConfirmPageId = null;
  let pollComposerOpen = false;
  let notesDirty = false;
  let notesDraftZoneId = null;
  let altEditorSlideKey = null;
  let lastNotesSaveState = null;
  let timerTickHandle = null;
  let timerPendingCompleteKey = null;
  const timerCompletedKeys = new Set();
  let selectedDurationMs = MEETING_TIMER_DEFAULT_DURATION_MS;
  let selectedDurationDirty = false;
  let lastTimerClock = null;
  let lastTimerState = null;
  let activeSlideImageUrl = null;
  let activeSlideImageAlt = '';
  let unsubscribeSlideImage = null;
  let lastAnnouncedSlideImageState = null;
  let boardBackingCanvas = null;
  let boardBackingCtx = null;
  let boardCacheZoneId = null;
  let boardCachePageId = null;
  let boardCacheRevision = null;
  let boardCacheStrokes = null;
  let boardCacheStrokeCount = -1;
  let boardCacheWidth = 0;
  let boardCacheHeight = 0;
  let boardCacheCenterX = null;
  let boardCacheCenterY = null;
  let boardCacheZoom = null;

  function resetBoardRenderCache() {
    boardCacheZoneId = null;
    boardCachePageId = null;
    boardCacheRevision = null;
    boardCacheStrokes = null;
    boardCacheStrokeCount = -1;
    boardCacheWidth = 0;
    boardCacheHeight = 0;
    boardCacheCenterX = null;
    boardCacheCenterY = null;
    boardCacheZoom = null;
    invalidateWhiteboardMinimapCache(boardMinimapCanvasEl);
  }
  let lastTimerStatusLabel = null;
  let lastTimerStartDisabled = null;
  let lastTimerStartLabelKey = null;
  let lastTimerPauseDisabled = null;
  let lastTimerResetDisabled = null;
  const pollOptionMap = new Map();
  let previousPollOptionKeys = [];
  const boardItemNodeMap = new Map();
  const boardImageNodeMap = new Map();
  const boardImageLoaderUnsubs = new Map();
  let previousBoardItemIds = [];
  const boardArrowVisualMap = new Map();
  let boardArrowsSvgEl = null;
  let activeBoardPageContext = { zoneId: null, pageId: null, isLockedByOther: false };
  let activeRenameInputPageId = null;
  let renameInputSettled = false;
  const boardPageActionCleanupFns = [];

  const boardPageTablist = createDynamicTablistController({
    tablist: boardPagesTabsEl,
    controlsId: 'meeting-board-stage',
    className: 'meeting-board-page-tab',
    datasetKey: 'pageId',
    onSelect: (pageId, { item } = {}) => {
      const targetZoneId = item?.zoneId ?? activeBoardPageContext.zoneId;
      onSelectBoardPage?.(targetZoneId, pageId);
    },
    onCreateButton: (tabBtn, entry) => {
      tabBtn.addEventListener?.('dblclick', (ev) => {
        if (entry.item?.isLockedByOther) return;
        ev.stopPropagation?.();
        onStartRenameBoardPage?.(entry.id);
      });
    },
    getFallbackTargets: () => [boardPageAddEl, boardCanvasEl, boardToggleEl],
    onFallback: focusWorld,
  });

  const screenSharerTablist = createDynamicTablistController({
    tablist: screenSharerTabsEl,
    controlsId: 'meeting-screen-stage',
    className: 'meeting-screen-sharer-tab target-min reflow-btn',
    datasetKey: 'sessionId',
    onSelect: (sessionId) => {
      onSelectScreenShare?.(sessionId);
    },
    getFallbackTargets: () => [screenShareBtnEl, screenStopBtnEl, screenToggleEl],
    onFallback: focusWorld,
  });

  let wasScreenFullscreen = false;
  const screenFullscreenFocus = createFullscreenFocusController({
    getStage: () => screenStageEl,
    getToolbar: () => screenFsToolbarEl,
    getInitialFocusCandidates: () => [
      screenFsAnnotateOffEl,
      screenFsAnnotatePointerEl,
      screenFsAnnotateDrawEl,
      screenFsExitBtnEl,
    ],
    getDocument: () =>
      resolveDoc(
        screenStageEl,
        screenFsToolbarEl,
        screenFsExitBtnEl,
        screenFullscreenBtnEl,
        screenToggleEl,
      ),
  });

  function bindBoardPageActionListeners() {
    for (const cleanup of boardPageActionCleanupFns.splice(0)) cleanup();
    if (boardPageRenameEl) {
      const onRenameClick = (ev) => {
        ev.stopPropagation?.();
        if (activeBoardPageContext.isLockedByOther || !activeBoardPageContext.pageId) return;
        onStartRenameBoardPage?.(activeBoardPageContext.pageId);
      };
      boardPageRenameEl.addEventListener?.('click', onRenameClick);
      boardPageActionCleanupFns.push(() => {
        boardPageRenameEl?.removeEventListener?.('click', onRenameClick);
      });
    }
    if (boardPageDeleteEl) {
      const onDeleteClick = (ev) => {
        ev.stopPropagation?.();
        if (activeBoardPageContext.isLockedByOther || !activeBoardPageContext.pageId) return;
        const nextConfirmPageId =
          boardPageDeleteConfirmPageId === activeBoardPageContext.pageId
            ? null
            : activeBoardPageContext.pageId;
        setBoardPageDeleteConfirmPageId(nextConfirmPageId, { restoreFocus: true });
      };
      boardPageDeleteEl.addEventListener?.('click', onDeleteClick);
      boardPageActionCleanupFns.push(() => {
        boardPageDeleteEl?.removeEventListener?.('click', onDeleteClick);
      });
    }
    if (boardPageRenameInputEl) {
      const commitRename = ({ restoreFocus = true } = {}) => {
        if (renameInputSettled || !activeRenameInputPageId) return;
        renameInputSettled = true;
        onCommitRenameBoardPage?.(
          activeBoardPageContext.zoneId,
          activeRenameInputPageId,
          boardPageRenameInputEl.value,
          { restoreFocus },
        );
      };
      const cancelRename = ({ restoreFocus = true } = {}) => {
        if (renameInputSettled || !activeRenameInputPageId) return;
        renameInputSettled = true;
        onCancelRenameBoardPage?.({ restoreFocus });
      };
      const onRenameKeyDown = (ev) => {
        ev.stopPropagation?.();
        if (ev.key === 'Enter') {
          if (ev.isComposing || ev.keyCode === 229) return;
          ev.preventDefault?.();
          commitRename({ restoreFocus: true });
        } else if (ev.key === 'Escape') {
          ev.preventDefault?.();
          cancelRename({ restoreFocus: true });
        }
      };
      const onRenameBlur = () => {
        commitRename({ restoreFocus: false });
      };
      boardPageRenameInputEl.addEventListener?.('keydown', onRenameKeyDown);
      boardPageRenameInputEl.addEventListener?.('blur', onRenameBlur);
      boardPageActionCleanupFns.push(() => {
        boardPageRenameInputEl?.removeEventListener?.('keydown', onRenameKeyDown);
        boardPageRenameInputEl?.removeEventListener?.('blur', onRenameBlur);
      });
    }
  }
  bindBoardPageActionListeners();

  function clearBoardItemNodes() {
    boardItemNodeMap.clear();
    boardImageNodeMap.clear();
    for (const unsub of boardImageLoaderUnsubs.values()) {
      unsub?.();
    }
    boardImageLoaderUnsubs.clear();
    previousBoardItemIds = [];
    boardArrowVisualMap.clear();
    boardArrowsSvgEl = null;
  }

  function clearBoardPageNodes({ doc = null, restoreFocus = false } = {}) {
    activeBoardPageContext = { zoneId: null, pageId: null, isLockedByOther: false };
    activeRenameInputPageId = null;
    renameInputSettled = false;
    boardPageTablist.clear({
      doc,
      restoreFocus,
      fallbackTargets: [boardToggleEl],
      onFallback: focusWorld,
    });
  }
  const hasCustomImageLoaderOpts =
    typeof getSessionToken === 'function' ||
    typeof fetchFn === 'function' ||
    typeof createObjectURL === 'function' ||
    typeof revokeObjectURL === 'function';
  const activeSlideImageLoader =
    slideImageLoader ??
    (hasCustomImageLoaderOpts
      ? createSlideImageLoader({
          getSessionToken,
          fetchFn,
          createObjectURL,
          revokeObjectURL,
        })
      : createSlideImageLoader());

  function clearSlideImageCache() {
    activeSlideImageLoader?.clear?.();
    resetSlideImageElements();
  }

  let cachedSlideBodyRect = null;
  let cachedBoardStageRect = null;
  let cachedBoardCanvasRect = null;

  function invalidateSlideBodyRect() {
    cachedSlideBodyRect = null;
  }

  function invalidateBoardRects() {
    cachedBoardStageRect = null;
    cachedBoardCanvasRect = null;
  }

  function getSlideBodyRect({ refresh = false } = {}) {
    if (!refresh && cachedSlideBodyRect) {
      return cachedSlideBodyRect;
    }
    const rect = slideBodyEl?.getBoundingClientRect?.() ?? null;
    if (rect && rect.width > 0 && rect.height > 0) {
      cachedSlideBodyRect = rect;
      return rect;
    }
    cachedSlideBodyRect = null;
    return null;
  }

  function getBoardStageRect({ refresh = false } = {}) {
    if (!refresh && cachedBoardStageRect) {
      return cachedBoardStageRect;
    }
    const rect = boardStageEl?.getBoundingClientRect?.() ?? null;
    if (rect && rect.width > 0 && rect.height > 0) {
      cachedBoardStageRect = rect;
      return rect;
    }
    cachedBoardStageRect = null;
    return null;
  }

  function getBoardCanvasRect({ refresh = false } = {}) {
    if (!refresh && cachedBoardCanvasRect) {
      return cachedBoardCanvasRect;
    }
    const rect = boardCanvasEl?.getBoundingClientRect?.() ?? null;
    if (rect && rect.width > 0 && rect.height > 0) {
      cachedBoardCanvasRect = rect;
      return rect;
    }
    cachedBoardCanvasRect = null;
    return null;
  }

  function getSlideBodyContentHeight(rect) {
    const rawScrollHeight = Number(slideBodyEl?.scrollHeight);
    const scrollHeight =
      Number.isFinite(rawScrollHeight) && rawScrollHeight > 0 ? rawScrollHeight : 0;
    return Math.max(scrollHeight, rect.height);
  }

  function resolvePollQuestionInput() {
    return (
      pollQuestionInputEl ??
      pollFormEl?.querySelector?.('#meeting-poll-question-input') ??
      pollFormEl?.querySelector?.('input') ??
      null
    );
  }

  function getPresenterLockState(zone) {
    const lock = zone ? (getPresenter?.(zone.id) ?? null) : null;
    const selfId = getSelfId?.() ?? null;
    const isSelfPresenter = Boolean(lock && selfId && lock.presenterId === selfId);
    const isLockedByOther = Boolean(lock && !isSelfPresenter);
    const canHostUnlock = Boolean(isLockedByOther && getIsRoomHost?.());
    return { lock, isSelfPresenter, isLockedByOther, canHostUnlock };
  }

  function resetTimerRenderCache() {
    lastTimerClock = null;
    lastTimerState = null;
    lastTimerStatusLabel = null;
    lastTimerStartDisabled = null;
    lastTimerStartLabelKey = null;
    lastTimerPauseDisabled = null;
    lastTimerResetDisabled = null;
  }

  function stopTimerTick() {
    if (timerTickHandle !== null) {
      clearIntervalFn(timerTickHandle);
      timerTickHandle = null;
    }
    timerPendingCompleteKey = null;
  }

  function getMeetingTabElements() {
    return [
      { id: 'slide', toggleEl: slideToggleEl, bodyEl: slideBodyEl, expanded: slideExpanded },
      { id: 'screen', toggleEl: screenToggleEl, bodyEl: screenBodyEl, expanded: screenExpanded },
      { id: 'watch', toggleEl: watchToggleEl, bodyEl: watchBodyEl, expanded: watchExpanded },
      { id: 'timer', toggleEl: timerToggleEl, bodyEl: timerBodyEl, expanded: timerExpanded },
      { id: 'poll', toggleEl: pollToggleEl, bodyEl: pollBodyEl, expanded: pollExpanded },
      { id: 'notes', toggleEl: notesToggleEl, bodyEl: notesBodyEl, expanded: notesExpanded },
      { id: 'board', toggleEl: boardToggleEl, bodyEl: boardBodyEl, expanded: boardExpanded },
    ];
  }

  function syncTabRovingState() {
    const tabs = getMeetingTabElements().filter((entry) => entry.toggleEl);
    if (tabs.length === 0) return;
    const activeTab = tabs.find((entry) => entry.expanded) ?? tabs[0];
    for (const entry of tabs) {
      const isFocusable = entry === activeTab;
      entry.toggleEl.setAttribute?.('tabindex', isFocusable ? '0' : '-1');
      if ('tabIndex' in entry.toggleEl) {
        entry.toggleEl.tabIndex = isFocusable ? 0 : -1;
      }
    }
  }

  function resolveHudEl() {
    return (
      hudEl ??
      slideReaderEl?.closest?.('#hud') ??
      resolveDoc(
        slideReaderEl,
        slideToggleEl,
        screenToggleEl,
        watchToggleEl,
        timerToggleEl,
        pollToggleEl,
        notesToggleEl,
        boardToggleEl,
      )?.getElementById?.('hud') ??
      null
    );
  }

  function isAnyMeetingTabExpanded() {
    return Boolean(
      slideExpanded ||
        screenExpanded ||
        watchExpanded ||
        timerExpanded ||
        pollExpanded ||
        notesExpanded ||
        boardExpanded,
    );
  }

  function getActiveMeetingTab() {
    if (slideExpanded) return 'slide';
    if (watchExpanded) return 'watch';
    if (timerExpanded) return 'timer';
    if (pollExpanded) return 'poll';
    if (notesExpanded) return 'notes';
    if (boardExpanded) return 'board';
    return null;
  }

  function renderLockBanner(zone = shell.getActiveZone()) {
    if (!lockBannerEl) return;
    const textTarget =
      lockBannerTextEl ?? lockBannerEl.querySelector?.('#meeting-lock-banner-text') ?? lockBannerEl;
    const activeTab = getActiveMeetingTab();
    if (!zone || !activeTab) {
      lockBannerEl.hidden = true;
      if (textTarget) textTarget.textContent = '';
      if (lockBannerEl.dataset) delete lockBannerEl.dataset.tab;
      return;
    }
    const { lock, isLockedByOther, canHostUnlock } = getPresenterLockState(zone);
    if (!isLockedByOther) {
      lockBannerEl.hidden = true;
      if (textTarget) textTarget.textContent = '';
      if (lockBannerEl.dataset) delete lockBannerEl.dataset.tab;
      return;
    }
    let key = 'meeting.lockBannerSlides';
    if (activeTab === 'watch') {
      key = 'meeting.lockBannerWatch';
    } else if (activeTab === 'timer') {
      key = 'meeting.lockBannerTimer';
    } else if (activeTab === 'poll') {
      key = 'meeting.lockBannerPoll';
    } else if (activeTab === 'notes') {
      key = 'meeting.notesLockedNotice';
    } else if (activeTab === 'board') {
      key = canHostUnlock ? 'meeting.boardLockedHostNotice' : 'meeting.boardLockedNotice';
    }
    lockBannerEl.hidden = false;
    if (lockBannerEl.dataset) lockBannerEl.dataset.tab = activeTab;
    if (textTarget) {
      textTarget.textContent = translate(key, { name: lock?.presenterName || '' });
    }
  }

  function resolveDrawerTabsEl() {
    return (
      drawerTabsEl ??
      slideToggleEl?.parentElement ??
      slideReaderEl?.querySelector?.('#meeting-drawer-tabs') ??
      null
    );
  }

  function syncDrawerTabsOverflow() {
    const tabsEl = resolveDrawerTabsEl();
    if (!tabsEl) return 'none';
    const scrollWidth = Number(tabsEl.scrollWidth) || 0;
    const clientWidth = Number(tabsEl.clientWidth) || 0;
    const maxScroll = scrollWidth - clientWidth;
    let fade = 'none';
    if (maxScroll > 1) {
      const scrollLeft = Math.max(0, Number(tabsEl.scrollLeft) || 0);
      const hasLeft = scrollLeft > 1;
      const hasRight = scrollLeft < maxScroll - 1;
      if (hasLeft && hasRight) fade = 'both';
      else if (hasLeft) fade = 'left';
      else if (hasRight) fade = 'right';
    }
    if (tabsEl.dataset) {
      tabsEl.dataset.overflowFade = fade;
    } else {
      tabsEl.setAttribute?.('data-overflow-fade', fade);
    }
    return fade;
  }

  function syncMeetingDrawerState() {
    const targetHud = resolveHudEl();
    if (!targetHud) {
      syncDrawerTabsOverflow();
      return;
    }
    const isOpen = (isAnyMeetingTabExpanded() || deckPanelOpen) && !slideReaderEl?.hidden;
    if (targetHud.dataset) {
      targetHud.dataset.meetingDrawerOpen = String(isOpen);
    } else {
      targetHud.setAttribute?.('data-meeting-drawer-open', String(isOpen));
    }
    syncDrawerTabsOverflow();
  }

  function syncDisclosurePanel(toggleEl, bodyEl, expanded) {
    toggleEl?.setAttribute?.('aria-selected', String(expanded));
    setElementHidden(bodyEl, !expanded, {
      doc: resolveDoc(bodyEl, toggleEl),
      candidates: [toggleEl],
      fallback: focusWorld,
    });
  }

  function toggleMeetingAccordionPanel(panel, expanded) {
    const nextExpanded = Boolean(expanded);
    const wasBoardExpanded = boardExpanded;
    if (panel === 'slide') slideExpanded = nextExpanded;
    else if (panel === 'screen') screenExpanded = nextExpanded;
    else if (panel === 'watch') watchExpanded = nextExpanded;
    else if (panel === 'timer') timerExpanded = nextExpanded;
    else if (panel === 'poll') pollExpanded = nextExpanded;
    else if (panel === 'notes') notesExpanded = nextExpanded;
    else if (panel === 'board') boardExpanded = nextExpanded;

    if (panel === 'board') {
      invalidateBoardRects();
      if (wasBoardExpanded && !nextExpanded) {
        onBoardCollapsed?.();
      }
    }

    if (nextExpanded) {
      if (panel !== 'slide' && slideExpanded) toggleMeetingAccordionPanel('slide', false);
      if (panel !== 'screen' && screenExpanded) toggleMeetingAccordionPanel('screen', false);
      if (panel !== 'watch' && watchExpanded) toggleMeetingAccordionPanel('watch', false);
      if (panel !== 'timer' && timerExpanded) toggleMeetingAccordionPanel('timer', false);
      if (panel !== 'poll' && pollExpanded) toggleMeetingAccordionPanel('poll', false);
      if (panel !== 'notes' && notesExpanded) toggleMeetingAccordionPanel('notes', false);
      if (panel !== 'board' && boardExpanded) toggleMeetingAccordionPanel('board', false);
    }

    const toggleEl =
      panel === 'slide'
        ? slideToggleEl
        : panel === 'screen'
          ? screenToggleEl
          : panel === 'watch'
            ? watchToggleEl
            : panel === 'timer'
              ? timerToggleEl
              : panel === 'poll'
                ? pollToggleEl
                : panel === 'notes'
                  ? notesToggleEl
                  : boardToggleEl;
    const bodyEl =
      panel === 'slide'
        ? slideBodyEl
        : panel === 'screen'
          ? screenBodyEl
          : panel === 'watch'
            ? watchBodyEl
            : panel === 'timer'
              ? timerBodyEl
              : panel === 'poll'
                ? pollBodyEl
                : panel === 'notes'
                  ? notesBodyEl
                  : boardBodyEl;
    syncDisclosurePanel(toggleEl, bodyEl, nextExpanded);
    if (nextExpanded) {
      toggleEl?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
    }
    syncTabRovingState();
    syncMeetingDrawerState();
    renderLockBanner();
    return nextExpanded;
  }

  function collapsePanels({ restoreFocusTo = null } = {}) {
    const collapseAll = () => {
      if (deckPanelOpen || deckResetConfirmOpen) setDeckPanelOpen(false);
      if (slideExpanded) setSlideExpanded(false);
      if (screenExpanded) setScreenExpanded(false);
      if (watchExpanded) setWatchExpanded(false);
      if (timerExpanded) setTimerExpanded(false);
      if (pollExpanded) setPollExpanded(false);
      if (notesExpanded) setNotesExpanded(false);
      if (boardExpanded) setBoardExpanded(false);
      if (boardClearConfirmOpen) {
        boardClearConfirmOpen = false;
        syncBoardClearConfirmVisibility({ restoreFocus: false, canClear: false });
      }
      if (boardPageDeleteConfirmPageId) {
        boardPageDeleteConfirmPageId = null;
        syncBoardPageDeleteConfirmVisibility({ restoreFocus: false, zone: null });
      }
      syncMeetingDrawerState();
    };
    if (Array.isArray(restoreFocusTo) && slideReaderEl) {
      preserveFocusAcrossUpdate(slideReaderEl, collapseAll, {
        doc: resolveDoc(
          slideReaderEl,
          slideToggleEl,
          screenToggleEl,
          watchToggleEl,
          timerToggleEl,
          pollToggleEl,
          notesToggleEl,
          boardToggleEl,
        ),
        candidates: restoreFocusTo,
        fallback: focusWorld,
      });
      return;
    }
    collapseAll();
  }

  function setSlideExpanded(expanded) {
    invalidateSlideBodyRect();
    toggleMeetingAccordionPanel('slide', expanded);
  }

  function setScreenExpanded(expanded) {
    if (toggleMeetingAccordionPanel('screen', expanded)) {
      const activeZone = shell.getActiveZone();
      if (activeZone) {
        renderScreen(activeZone);
      }
    }
  }

  function setWatchExpanded(expanded) {
    if (toggleMeetingAccordionPanel('watch', expanded)) {
      const activeZone = shell.getActiveZone();
      if (activeZone) {
        renderWatch(activeZone);
      }
    }
  }

  function setWatchError(message = '') {
    watchErrorMessage = typeof message === 'string' ? message.trim() : '';
    if (watchErrorEl) {
      watchErrorEl.textContent = watchErrorMessage;
      watchErrorEl.hidden = !watchErrorMessage;
    }
    if (watchUrlInputEl) {
      setFieldErrorState(watchUrlInputEl, watchErrorEl, Boolean(watchErrorMessage));
    }
  }

  function renderWatch(zone) {
    if (!zone) {
      lastRenderedWatchVideoId = null;
      setWatchError('');
      onSyncWatchPlayer?.(createIdleMeetingWatch());
      if (watchToggleEl?.dataset) watchToggleEl.dataset.watchState = 'idle';
      if (watchSummaryEl) {
        watchSummaryEl.textContent = translate('meeting.watchSummaryIdle');
        if (watchSummaryEl.dataset) watchSummaryEl.dataset.state = 'idle';
      }
      return null;
    }
    const watch = getWatch?.(zone.id) ?? createIdleMeetingWatch();
    const { isLockedByOther, canHostUnlock } = getPresenterLockState(zone);
    const controlsRestricted = Boolean(isLockedByOther && !canHostUnlock);
    const hasVideo = Boolean(watch.videoId && watch.status !== 'idle');
    const isPlaying = hasVideo && watch.status === 'playing';
    const nowMs = nowFn();
    const livePosSec = hasVideo ? computeMeetingWatchPositionSec(watch, nowMs) : 0;
    const playerSnap = getWatchPlayerSnapshot?.() ?? null;
    const durationSec = Math.max(
      Number.isFinite(playerSnap?.durationSec) ? playerSnap.durationSec : 0,
      Number.isFinite(watch.durationSec) ? watch.durationSec : 0,
    );
    const viewerCount = Math.max(1, Number(getWatchViewerCount?.(zone.id)) || 1);

    onSyncWatchPlayer?.(watch);

    const summaryState = isPlaying ? 'playing' : hasVideo ? 'paused' : 'idle';
    if (watchToggleEl?.dataset) watchToggleEl.dataset.watchState = summaryState;
    if (watchSummaryEl) {
      watchSummaryEl.textContent = translate(
        isPlaying
          ? 'meeting.watchSummaryPlaying'
          : hasVideo
            ? 'meeting.watchSummaryPaused'
            : 'meeting.watchSummaryIdle',
      );
      if (watchSummaryEl.dataset) watchSummaryEl.dataset.state = summaryState;
    }

    if (watchUrlInputEl) {
      watchUrlInputEl.disabled = controlsRestricted;
      if (watch.videoId !== lastRenderedWatchVideoId) {
        lastRenderedWatchVideoId = watch.videoId ?? null;
        if (hasVideo) {
          watchUrlInputEl.value = `https://youtu.be/${watch.videoId}`;
          setWatchError('');
        }
      }
    }
    if (watchLoadBtnEl) watchLoadBtnEl.disabled = controlsRestricted;
    if (watchClearBtnEl) watchClearBtnEl.disabled = controlsRestricted || !hasVideo;

    if (watchStageEl?.dataset) watchStageEl.dataset.state = summaryState;
    if (watchEmptyEl) watchEmptyEl.hidden = hasVideo;
    if (watchOverlayTopEl) watchOverlayTopEl.hidden = !hasVideo;

    if (watchTitlePillEl) {
      const displayTitle =
        playerSnap?.title || watch.title || translate('meeting.watchDefaultTitle');
      watchTitlePillEl.textContent = displayTitle;
    }
    if (watchStatusPillEl?.dataset) watchStatusPillEl.dataset.state = summaryState;
    if (watchStatusLabelEl) {
      if (isPlaying) {
        watchStatusLabelEl.textContent =
          viewerCount === 1
            ? translate('meeting.watchStatusSyncedSingle')
            : translate('meeting.watchStatusSynced', { count: viewerCount });
      } else if (hasVideo) {
        watchStatusLabelEl.textContent =
          viewerCount === 1
            ? translate('meeting.watchStatusPausedSingle')
            : translate('meeting.watchStatusPaused', { count: viewerCount });
      } else {
        watchStatusLabelEl.textContent = '';
      }
    }

    if (watchAutoplayPromptEl) {
      watchAutoplayPromptEl.hidden = !(
        hasVideo &&
        isPlaying &&
        Boolean(playerSnap?.autoplayBlocked)
      );
    }

    if (watchPlayBtnEl) {
      watchPlayBtnEl.disabled = controlsRestricted || !hasVideo;
      if (watchPlayBtnEl.dataset) watchPlayBtnEl.dataset.playing = isPlaying ? 'true' : 'false';
      watchPlayBtnEl.setAttribute?.(
        'aria-label',
        translate(isPlaying ? 'meeting.watchPauseAria' : 'meeting.watchPlayAria'),
      );
    }

    if (watchTimeEl) {
      watchTimeEl.textContent = `${formatMeetingWatchTime(livePosSec)} / ${formatMeetingWatchTime(durationSec)}`;
    }

    if (watchSeekEl) {
      const maxVal =
        durationSec > 0 ? Math.ceil(durationSec) : Math.max(100, Math.ceil(livePosSec));
      watchSeekEl.max = String(maxVal);
      watchSeekEl.value = String(Math.min(maxVal, Math.floor(livePosSec)));
      watchSeekEl.disabled = controlsRestricted || !hasVideo;
    }

    if (watchMuteBtnEl) {
      const muted = Boolean(playerSnap?.muted);
      watchMuteBtnEl.setAttribute?.('aria-pressed', muted ? 'true' : 'false');
      watchMuteBtnEl.setAttribute?.(
        'aria-label',
        translate(muted ? 'meeting.watchUnmuteAria' : 'meeting.watchMuteAria'),
      );
    }
    if (watchVolumeEl && playerSnap) {
      const vol = Math.round(Number(playerSnap.volume) || 0);
      watchVolumeEl.value = String(vol);
      watchVolumeEl.setAttribute?.('aria-valuetext', `${vol}%`);
    }

    return watch;
  }

  function setTimerExpanded(expanded) {
    if (toggleMeetingAccordionPanel('timer', expanded)) {
      const activeZone = shell.getActiveZone();
      if (activeZone) {
        const timer = getTimer?.(activeZone.id) ?? createIdleMeetingTimer();
        const { isLockedByOther } = getPresenterLockState(activeZone);
        syncTimerActionButtons(
          timer,
          computeMeetingTimerRemainingMs(timer, nowFn()),
          isLockedByOther,
        );
      }
    }
  }

  function setPollExpanded(expanded) {
    toggleMeetingAccordionPanel('poll', expanded);
  }

  function setNotesExpanded(expanded) {
    toggleMeetingAccordionPanel('notes', expanded);
  }

  function setBoardExpanded(expanded) {
    invalidateBoardRects();
    const nextExpanded = toggleMeetingAccordionPanel('board', expanded);
    if (nextExpanded) {
      const activeZone = shell.getActiveZone();
      if (activeZone) {
        renderBoard(activeZone);
      }
    } else {
      if (boardClearConfirmOpen) {
        boardClearConfirmOpen = false;
        syncBoardClearConfirmVisibility({ restoreFocus: false, canClear: false });
      }
      if (boardPageDeleteConfirmPageId) {
        boardPageDeleteConfirmPageId = null;
        syncBoardPageDeleteConfirmVisibility({ restoreFocus: false, zone: null });
      }
    }
  }

  function syncTimerPresetButtons(isLockedByOther = false) {
    if (!timerPresetEls) return;
    for (const btn of timerPresetEls) {
      const presetMs = Number(btn?.dataset?.timerPresetMs);
      btn.setAttribute('aria-pressed', String(presetMs === selectedDurationMs));
      setElementDisabled(btn, isLockedByOther, {
        doc: resolveDoc(btn, timerToggleEl),
        candidates: [timerToggleEl],
        fallback: focusWorld,
      });
    }
  }

  function syncTimerCustomInputDisabled(isLockedByOther = false) {
    setElementDisabled(timerCustomMinEl, isLockedByOther, {
      doc: resolveDoc(timerCustomMinEl, timerToggleEl),
      candidates: [timerToggleEl],
      fallback: focusWorld,
    });
    setElementDisabled(timerCustomSecEl, isLockedByOther, {
      doc: resolveDoc(timerCustomSecEl, timerToggleEl),
      candidates: [timerToggleEl],
      fallback: focusWorld,
    });
  }

  function syncTimerCustomInputs(durationMs) {
    const totalSeconds = Math.round(durationMs / 1000);
    const mins = Math.floor(totalSeconds / 60);
    const secs = totalSeconds % 60;
    if (timerCustomMinEl) timerCustomMinEl.value = String(mins);
    if (timerCustomSecEl) timerCustomSecEl.value = String(secs);
  }

  function selectTimerDuration(
    durationMs,
    { userInitiated = false, syncInputs = !userInitiated } = {},
  ) {
    const clamped = clampMeetingTimerDurationMs(durationMs);
    if (clamped === null) return selectedDurationMs;
    selectedDurationMs = clamped;
    if (userInitiated) {
      selectedDurationDirty = true;
    }
    const activeZone = shell.getActiveZone();
    const { isLockedByOther } = getPresenterLockState(activeZone);
    syncTimerPresetButtons(isLockedByOther);
    if (syncInputs) {
      syncTimerCustomInputs(clamped);
    }
    if (activeZone && timerExpanded) {
      const timer = getTimer?.(activeZone.id) ?? createIdleMeetingTimer();
      syncTimerActionButtons(
        timer,
        computeMeetingTimerRemainingMs(timer, nowFn()),
        isLockedByOther,
      );
    }
    return selectedDurationMs;
  }

  function syncTimerActionButtons(timer, remainingMs, isLockedByOther = false) {
    if (!timerExpanded) return;
    const isRunning = timer.status === 'running' && remainingMs > 0;
    const isPaused = timer.status === 'paused';
    const startDisabled = isLockedByOther || isRunning;
    const pauseDisabled = isLockedByOther || !isRunning;
    const resetDisabled =
      isLockedByOther || (timer.status === 'idle' && remainingMs === timer.durationMs);

    // Enable controls first so they are focusable candidates before disabling siblings.
    if (timerStartEl && !startDisabled && startDisabled !== lastTimerStartDisabled) {
      timerStartEl.disabled = false;
      lastTimerStartDisabled = false;
    }
    if (timerPauseEl && !pauseDisabled && pauseDisabled !== lastTimerPauseDisabled) {
      timerPauseEl.disabled = false;
      lastTimerPauseDisabled = false;
    }
    if (timerResetEl && !resetDisabled && resetDisabled !== lastTimerResetDisabled) {
      timerResetEl.disabled = false;
      lastTimerResetDisabled = false;
    }

    if (timerStartEl) {
      if (startDisabled && startDisabled !== lastTimerStartDisabled) {
        setElementDisabled(timerStartEl, true, {
          doc: resolveDoc(timerStartEl, timerPauseEl, timerResetEl, timerToggleEl),
          candidates: [timerPauseEl, timerResetEl, timerToggleEl],
          fallback: focusWorld,
        });
        lastTimerStartDisabled = true;
      }
      const startLabelKey =
        isPaused && remainingMs > 0 && !selectedDurationDirty
          ? 'meeting.timerResume'
          : 'meeting.timerStart';
      if (startLabelKey !== lastTimerStartLabelKey) {
        timerStartEl.textContent = translate(startLabelKey);
        lastTimerStartLabelKey = startLabelKey;
      }
    }
    if (timerPauseEl && pauseDisabled && pauseDisabled !== lastTimerPauseDisabled) {
      setElementDisabled(timerPauseEl, true, {
        doc: resolveDoc(timerPauseEl, timerStartEl, timerResetEl, timerToggleEl),
        candidates: [timerStartEl, timerResetEl, timerToggleEl],
        fallback: focusWorld,
      });
      lastTimerPauseDisabled = true;
    }
    if (timerResetEl && resetDisabled && resetDisabled !== lastTimerResetDisabled) {
      setElementDisabled(timerResetEl, true, {
        doc: resolveDoc(timerResetEl, timerStartEl, timerPauseEl, timerToggleEl),
        candidates: [timerStartEl, timerPauseEl, timerToggleEl],
        fallback: focusWorld,
      });
      lastTimerResetDisabled = true;
    }
  }

  function updateTimerDisplay(zone, timer, { allowComplete = false } = {}) {
    const now = nowFn();
    const remainingMs = computeMeetingTimerRemainingMs(timer, now);
    const isRunning = timer.status === 'running' && remainingMs > 0;
    const isDone = timer.status === 'running' && remainingMs <= 0;
    const isPaused = timer.status === 'paused';

    if (timerDisplayEl) {
      const clock = formatMeetingTimerClock(remainingMs);
      if (clock !== lastTimerClock) {
        timerDisplayEl.textContent = clock;
        lastTimerClock = clock;
      }
    }
    if (timerStatusEl) {
      let state = 'idle';
      let labelKey = 'meeting.timerIdle';
      if (isRunning) {
        state = 'running';
        labelKey = 'meeting.timerRunning';
      } else if (isDone) {
        state = 'done';
        labelKey = 'meeting.timerDone';
      } else if (isPaused) {
        state = 'paused';
        labelKey = 'meeting.timerPaused';
      }
      if (state !== lastTimerState) {
        const statusLabel = translate(labelKey);
        if (statusLabel !== lastTimerStatusLabel) {
          timerStatusEl.textContent = statusLabel;
          lastTimerStatusLabel = statusLabel;
        }
        if (timerStatusEl.dataset) timerStatusEl.dataset.state = state;
        if (timerToggleEl?.dataset) timerToggleEl.dataset.timerState = state;
        lastTimerState = state;
      }
    }
    const { isLockedByOther } = getPresenterLockState(zone);
    syncTimerActionButtons(timer, remainingMs, isLockedByOther);

    if (isDone) {
      const completeKey = `${zone.id}:${timer.endsAt ?? 'done'}`;
      if (
        allowComplete &&
        timerPendingCompleteKey === completeKey &&
        !timerCompletedKeys.has(completeKey)
      ) {
        timerCompletedKeys.add(completeKey);
        stopTimerTick();
        onTimerComplete?.(zone, timer);
      } else {
        stopTimerTick();
      }
    }
    return { isRunning, isDone, remainingMs };
  }

  function renderTimer(zone) {
    stopTimerTick();
    if (!zone) {
      setTimerExpanded(false);
      selectedDurationDirty = false;
      return null;
    }
    const timer = getTimer?.(zone.id) ?? createIdleMeetingTimer();
    const { isLockedByOther } = getPresenterLockState(zone);
    if (!selectedDurationDirty && Number.isFinite(timer.durationMs)) {
      selectedDurationMs = timer.durationMs;
      syncTimerPresetButtons(isLockedByOther);
      syncTimerCustomInputs(timer.durationMs);
    } else {
      syncTimerPresetButtons(isLockedByOther);
    }
    syncTimerCustomInputDisabled(isLockedByOther);
    const { isRunning, remainingMs } = updateTimerDisplay(zone, timer, { allowComplete: false });
    if (isRunning && Number.isFinite(timer.endsAt)) {
      const completeKey = `${zone.id}:${timer.endsAt}`;
      timerPendingCompleteKey = completeKey;
      const tickMs = Math.min(1000, Math.max(50, remainingMs));
      timerTickHandle = setIntervalFn(() => {
        const activeZone = shell.getActiveZone();
        if (!activeZone || activeZone.id !== zone.id) {
          stopTimerTick();
          return;
        }
        const liveTimer = getTimer?.(zone.id) ?? timer;
        updateTimerDisplay(zone, liveTimer, { allowComplete: true });
      }, tickMs);
    }
    return timer;
  }

  function formatPollVotes(count) {
    return count === 1
      ? translate('meeting.pollVoteSingle')
      : translate('meeting.pollVotesCount', { count });
  }

  function formatPollVoters(count) {
    return count === 1
      ? translate('meeting.pollVoterSingle')
      : translate('meeting.pollVotersCount', { count });
  }

  function refreshPollFormLabels() {
    if (!pollOptionRows) return;
    pollOptionRows.forEach((row, index) => {
      const labelEl = row.querySelector?.('label');
      const inputEl = row.querySelector?.('input');
      const removeBtn = row.querySelector?.('button[data-remove-option]');
      const num = index + 1;
      if (labelEl) labelEl.textContent = translate('meeting.pollOptionLabel', { index: num });
      if (inputEl) inputEl.placeholder = translate('meeting.pollOptionPlaceholder', { index: num });
      if (removeBtn) {
        removeBtn.setAttribute('aria-label', translate('meeting.pollRemoveOption', { index: num }));
      }
    });
  }

  function clearPollOptions() {
    pollOptionMap.clear();
    previousPollOptionKeys = [];
    if (!pollOptionsEl) return;
    if (typeof pollOptionsEl.replaceChildren === 'function') {
      pollOptionsEl.replaceChildren();
    } else if (Array.isArray(pollOptionsEl.children)) {
      pollOptionsEl.children.length = 0;
    } else {
      pollOptionsEl.textContent = '';
    }
  }

  function renderPoll(zone) {
    const pollDoc = resolveDoc(pollOptionsEl, pollActiveEl, pollFormEl, pollToggleEl);
    const pollQuestionInput = resolvePollQuestionInput();

    if (!zone) {
      setPollExpanded(false);
      pollComposerOpen = false;
      if (pollSummaryEl) {
        pollSummaryEl.hidden = true;
        pollSummaryEl.textContent = '';
        if (pollSummaryEl.dataset) delete pollSummaryEl.dataset.state;
      }
      if (pollEmptyEl) pollEmptyEl.hidden = true;
      setElementHidden(pollActiveEl, true, {
        doc: pollDoc,
        candidates: [pollToggleEl],
        fallback: focusWorld,
      });
      setElementHidden(pollFormEl, true, {
        doc: pollDoc,
        candidates: [pollToggleEl],
        fallback: focusWorld,
      });
      if (pollErrorEl) {
        pollErrorEl.hidden = true;
        pollErrorEl.textContent = '';
      }
      if (pollPrivacyNoteEl) {
        pollPrivacyNoteEl.hidden = true;
        pollPrivacyNoteEl.textContent = '';
      }
      clearPollOptions();
      renderLockBanner(null);
      return null;
    }

    const poll = getPoll?.(zone.id) ?? null;
    const { lock, isLockedByOther } = getPresenterLockState(zone);
    if ((poll && poll.status === 'open') || isLockedByOther) {
      pollComposerOpen = false;
    }

    if (pollSummaryEl) {
      if (!poll) {
        pollSummaryEl.hidden = true;
        pollSummaryEl.textContent = '';
        if (pollSummaryEl.dataset) delete pollSummaryEl.dataset.state;
      } else {
        pollSummaryEl.hidden = false;
        pollSummaryEl.textContent = String(poll.totalVotes);
        if (pollSummaryEl.dataset) pollSummaryEl.dataset.state = poll.status;
      }
    }

    const showForm = !isLockedByOther && (!poll || (poll.status === 'closed' && pollComposerOpen));
    const showCancel = Boolean(poll && poll.status === 'closed' && showForm);
    refreshPollFormLabels();

    if (!poll || showForm) {
      if (showForm) {
        if (pollEmptyEl) pollEmptyEl.hidden = true;
        if (pollFormEl) pollFormEl.hidden = false;
        setElementHidden(pollCancelEl, !showCancel, {
          doc: pollDoc,
          candidates: [pollNewEl, pollToggleEl],
          fallback: focusWorld,
        });
        setElementHidden(pollActiveEl, true, {
          doc: pollDoc,
          candidates: [pollQuestionInput, pollToggleEl],
          fallback: focusWorld,
        });
      } else {
        setElementHidden(pollCancelEl, true, {
          doc: pollDoc,
          candidates: [pollNewEl, pollToggleEl],
          fallback: focusWorld,
        });
        setElementHidden(pollFormEl, true, {
          doc: pollDoc,
          candidates: [pollCloseEl, pollNewEl, pollToggleEl],
          fallback: focusWorld,
        });
        setElementHidden(pollActiveEl, true, {
          doc: pollDoc,
          candidates: [pollQuestionInput, pollToggleEl],
          fallback: focusWorld,
        });
        if (pollEmptyEl) {
          pollEmptyEl.hidden = false;
          const emptyTitleTarget =
            pollEmptyTitleEl ?? pollEmptyEl.querySelector?.('#meeting-poll-empty-title') ?? null;
          const emptyDetailTarget =
            pollEmptyDetailEl ?? pollEmptyEl.querySelector?.('#meeting-poll-empty-detail') ?? null;
          if (emptyTitleTarget) {
            emptyTitleTarget.textContent = translate('meeting.pollEmptyTitle');
          }
          if (emptyDetailTarget) {
            emptyDetailTarget.textContent = lock?.presenterName
              ? translate('meeting.pollEmptyDetail', { name: lock.presenterName })
              : translate('meeting.pollEmptyDetailUnnamed');
          }
        }
      }
      if (!poll) clearPollOptions();
      renderLockBanner(zone);
      return poll;
    }

    if (pollEmptyEl) pollEmptyEl.hidden = true;

    const selfId = getSelfId?.() ?? null;
    const selfVotesSet = new Set(Array.isArray(poll.selfVotes) ? poll.selfVotes : []);
    if (selfVotesSet.size === 0 && !poll.anonymous && selfId && poll.votesByPlayer) {
      const rawSelfVote = poll.votesByPlayer[selfId];
      if (Array.isArray(rawSelfVote)) {
        for (const idx of rawSelfVote) {
          if (Number.isInteger(idx)) selfVotesSet.add(idx);
        }
      } else if (Number.isInteger(rawSelfVote)) {
        selfVotesSet.add(rawSelfVote);
      }
    }
    const allowMultiple = Boolean(poll.allowMultiple);
    const anonymous = Boolean(poll.anonymous);
    const totalVoters =
      Number.isInteger(poll.totalVoters) && poll.totalVoters >= 0
        ? poll.totalVoters
        : poll.totalVotes;
    const isClosed = poll.status === 'closed';

    // Unhide active poll container and any newly visible/enabled controls first so they are focusable candidates.
    if (pollActiveEl) pollActiveEl.hidden = false;
    if (pollQuestionEl) pollQuestionEl.textContent = poll.question;
    if (pollStatusBadgeEl) {
      pollStatusBadgeEl.textContent = translate(
        isClosed ? 'meeting.pollStatusClosed' : 'meeting.pollStatusOpen',
      );
      if (pollStatusBadgeEl.dataset) pollStatusBadgeEl.dataset.status = poll.status;
    }
    if (pollMetaEl) {
      const parts = [
        allowMultiple ? formatPollVoters(totalVoters) : formatPollVotes(poll.totalVotes),
      ];
      if (allowMultiple) parts.push(translate('meeting.pollModeMultiSelect'));
      if (anonymous) parts.push(translate('meeting.pollModeAnonymous'));
      if (poll.createdByName) {
        parts.push(translate('meeting.pollCreatedBy', { name: poll.createdByName }));
      }
      pollMetaEl.textContent = parts.join(' · ');
    }
    if (pollPrivacyNoteEl) {
      if (anonymous) {
        pollPrivacyNoteEl.hidden = false;
        pollPrivacyNoteEl.textContent = translate('meeting.pollAnonymousNote');
      } else {
        pollPrivacyNoteEl.hidden = true;
        pollPrivacyNoteEl.textContent = '';
      }
    }

    const closeHidden = isClosed || isLockedByOther;
    const closeDisabled = isLockedByOther;
    const newHidden = !isClosed || isLockedByOther;
    const newDisabled = isLockedByOther;
    const clearHidden = isLockedByOther;
    const clearDisabled = isLockedByOther;

    if (pollCopyEl) {
      pollCopyEl.hidden = false;
      pollCopyEl.disabled = false;
    }
    if (pollCloseEl && !closeHidden) pollCloseEl.hidden = false;
    if (pollCloseEl && !closeDisabled) pollCloseEl.disabled = false;
    if (pollNewEl && !newHidden) pollNewEl.hidden = false;
    if (pollNewEl && !newDisabled) pollNewEl.disabled = false;
    if (pollClearEl && !clearHidden) pollClearEl.hidden = false;
    if (pollClearEl && !clearDisabled) pollClearEl.disabled = false;

    let firstEnabledOptionBtn = null;
    if (pollOptionsEl) {
      if (pollOptionsEl.dataset) {
        pollOptionsEl.dataset.multiselect = allowMultiple ? 'true' : 'false';
      }
      const doc = resolveDoc(pollOptionsEl, pollActiveEl, pollFormEl, pollToggleEl);
      if (doc && typeof doc.createElement === 'function') {
        const activeEl = doc.activeElement ?? null;
        const wasFocusedInOptions = Boolean(
          activeEl &&
            (pollOptionsEl === activeEl ||
              (typeof pollOptionsEl.contains === 'function' && pollOptionsEl.contains(activeEl)) ||
              Array.from(pollOptionMap.values()).some((entry) => entry.btn === activeEl)),
        );
        let focusedKey = null;
        if (wasFocusedInOptions) {
          for (const [key, entry] of pollOptionMap) {
            if (
              entry.btn === activeEl ||
              (typeof entry.btn.contains === 'function' && entry.btn.contains(activeEl))
            ) {
              focusedKey = key;
              break;
            }
          }
        }

        const nextKeys = new Set();
        const nextOrder = [];
        const desiredNodes = [];
        const pctDenominator = allowMultiple ? totalVoters : poll.totalVotes;

        for (let index = 0; index < poll.options.length; index += 1) {
          const opt = poll.options[index];
          const key = `${poll.id}:${opt.id ?? index}`;
          if (nextKeys.has(key)) continue;
          nextKeys.add(key);
          nextOrder.push(key);

          let entry = pollOptionMap.get(key);
          if (!entry) {
            const btn = doc.createElement('button');
            btn.type = 'button';
            btn.className = 'meeting-poll-option-btn target-min reflow-btn';

            const fill = doc.createElement('span');
            fill.className = 'meeting-poll-option-fill';
            fill.setAttribute('aria-hidden', 'true');

            const label = doc.createElement('span');
            label.className = 'meeting-poll-option-label';

            const tally = doc.createElement('span');
            tally.className = 'meeting-poll-option-tally';

            btn.appendChild?.(fill);
            btn.appendChild?.(label);
            btn.appendChild?.(tally);

            const createdEntry = {
              btn,
              fill,
              label,
              tally,
              zoneId: zone.id,
              index,
              pollId: poll.id,
              isClosed,
            };
            btn.addEventListener?.('click', () => {
              if (!createdEntry.isClosed) {
                onVoteOption?.(createdEntry.zoneId, createdEntry.index, createdEntry.pollId);
              }
            });
            entry = createdEntry;
            pollOptionMap.set(key, entry);
          }

          entry.zoneId = zone.id;
          entry.index = index;
          entry.pollId = poll.id;
          entry.isClosed = isClosed;

          const pct = pctDenominator > 0 ? Math.round((opt.votes / pctDenominator) * 100) : 0;
          setElementDisabled(entry.btn, isClosed, {
            doc,
            candidates: [pollCopyEl, pollNewEl, pollClearEl, pollToggleEl],
            fallback: focusWorld,
          });
          const pressed = String(selfVotesSet.has(index));
          if (entry.btn.getAttribute?.('aria-pressed') !== pressed) {
            entry.btn.setAttribute('aria-pressed', pressed);
          }
          if (entry.btn.dataset) entry.btn.dataset.optionIndex = String(index);

          const widthValue = `${pct}%`;
          if (entry.fill.style && entry.fill.style.width !== widthValue) {
            entry.fill.style.width = widthValue;
          }
          if (entry.label.textContent !== opt.label) {
            entry.label.textContent = opt.label;
          }
          const tallyText = `${opt.votes} (${pct}%)`;
          if (entry.tally.textContent !== tallyText) {
            entry.tally.textContent = tallyText;
          }

          if (!firstEnabledOptionBtn && !entry.btn.disabled && !entry.btn.hidden) {
            firstEnabledOptionBtn = entry.btn;
          }
          desiredNodes.push(entry.btn);
        }

        reconcileChildren(pollOptionsEl, desiredNodes, doc);

        for (const [key] of pollOptionMap) {
          if (!nextKeys.has(key)) pollOptionMap.delete(key);
        }

        if (wasFocusedInOptions) {
          if (focusedKey !== null && pollOptionMap.has(focusedKey) && !isClosed) {
            if (doc.activeElement !== activeEl && typeof activeEl.focus === 'function') {
              activeEl.focus({ preventScroll: true });
            }
          } else if (!isClosed) {
            const adjacentBtn =
              (focusedKey !== null
                ? findAdjacentEntry(previousPollOptionKeys, focusedKey, pollOptionMap)?.btn
                : null) ??
              pollOptionMap.values().next().value?.btn ??
              null;
            const target = adjacentBtn ?? pollCloseEl ?? pollNewEl ?? pollClearEl ?? pollToggleEl;
            if (target && typeof target.focus === 'function') {
              target.focus({ preventScroll: true });
            } else {
              focusWorld?.();
            }
          }
        }

        previousPollOptionKeys = nextOrder;
      }
    }

    setElementHidden(pollCancelEl, true, {
      doc: pollDoc,
      candidates: [pollNewEl, pollToggleEl],
      fallback: focusWorld,
    });
    setElementHidden(pollFormEl, true, {
      doc: pollDoc,
      candidates: [firstEnabledOptionBtn, pollCloseEl, pollNewEl, pollToggleEl],
      fallback: focusWorld,
    });

    setElementHidden(pollCloseEl, closeHidden, {
      doc: pollDoc,
      candidates: [pollNewEl, pollClearEl, pollToggleEl],
      fallback: focusWorld,
    });
    setElementDisabled(pollCloseEl, closeDisabled, {
      doc: pollDoc,
      candidates: [pollNewEl, pollClearEl, pollToggleEl],
      fallback: focusWorld,
    });
    setElementHidden(pollNewEl, newHidden, {
      doc: pollDoc,
      candidates: [pollCloseEl, pollClearEl, pollToggleEl],
      fallback: focusWorld,
    });
    setElementDisabled(pollNewEl, newDisabled, {
      doc: pollDoc,
      candidates: [pollCloseEl, pollClearEl, pollToggleEl],
      fallback: focusWorld,
    });
    setElementHidden(pollClearEl, clearHidden, {
      doc: pollDoc,
      candidates: [pollNewEl, pollCloseEl, pollToggleEl],
      fallback: focusWorld,
    });
    setElementDisabled(pollClearEl, clearDisabled, {
      doc: pollDoc,
      candidates: [pollNewEl, pollCloseEl, pollToggleEl],
      fallback: focusWorld,
    });
    renderLockBanner(zone);
    return poll;
  }

  function syncNotesActionButtons(notes, isLockedByOther = false, { announce = true } = {}) {
    const notesDoc = resolveDoc(
      notesSaveEl,
      notesClearEl,
      notesCopyEl,
      notesTitleInputEl,
      notesBodyInputEl,
      notesToggleEl,
    );
    const activeZone = shell.getActiveZone();
    const draft = activeZone ? (getNotesDraft?.(activeZone.id) ?? null) : null;
    const hasConflict = Boolean(draft?.conflict);
    const isPendingOffline = Boolean(draft?.pendingOffline);
    const draftTitle = notesTitleInputEl ? notesTitleInputEl.value : notes.title;
    const draftBody = notesBodyInputEl ? notesBodyInputEl.value : notes.body;
    const normalizedDraftTitle = normalizeMeetingNoteTitle(draftTitle);
    const normalizedDraftBody = normalizeMeetingNoteBody(draftBody);
    const draftEmpty = !normalizedDraftTitle && !normalizedDraftBody;
    const savedEmpty = !notes.title && !notes.body;
    const draftChanged = normalizedDraftTitle !== notes.title || normalizedDraftBody !== notes.body;

    const saveDisabled =
      isLockedByOther || draftEmpty || (!notesDirty && !draftChanged && !hasConflict);
    const clearDisabled = isLockedByOther || savedEmpty || hasConflict;
    const copyDisabled = draftEmpty && savedEmpty;

    if (notesSaveEl) {
      notesSaveEl.textContent = translate(
        hasConflict ? 'meeting.notesOverwrite' : 'meeting.notesSave',
      );
      if (notesSaveEl.dataset) {
        if (hasConflict) {
          notesSaveEl.dataset.conflict = 'true';
        } else {
          delete notesSaveEl.dataset.conflict;
        }
      }
    }

    // Enable controls first so they are focusable candidates before disabling siblings.
    if (notesCopyEl && !copyDisabled) {
      setElementDisabled(notesCopyEl, false, { doc: notesDoc });
    }
    if (notesClearEl && !clearDisabled) {
      setElementDisabled(notesClearEl, false, { doc: notesDoc });
    }
    if (notesSaveEl && !saveDisabled) {
      setElementDisabled(notesSaveEl, false, { doc: notesDoc });
    }

    if (notesCopyEl && copyDisabled) {
      setElementDisabled(notesCopyEl, true, {
        doc: notesDoc,
        candidates: [notesClearEl, notesSaveEl, notesTitleInputEl, notesBodyInputEl, notesToggleEl],
        fallback: focusWorld,
      });
    }
    if (notesSaveEl && saveDisabled) {
      setElementDisabled(notesSaveEl, true, {
        doc: notesDoc,
        candidates: [notesCopyEl, notesClearEl, notesTitleInputEl, notesBodyInputEl, notesToggleEl],
        fallback: focusWorld,
      });
    }
    if (notesClearEl && clearDisabled) {
      setElementDisabled(notesClearEl, true, {
        doc: notesDoc,
        candidates: [notesCopyEl, notesSaveEl, notesTitleInputEl, notesBodyInputEl, notesToggleEl],
        fallback: focusWorld,
      });
    }
    if (notesSaveStateEl) {
      let nextState = null;
      let nextMessage = '';
      if (hasConflict) {
        nextState = 'conflict';
        nextMessage = translate('meeting.notesStateConflict');
      } else if (notesDirty && isPendingOffline && draftChanged && !isLockedByOther) {
        nextState = 'offline';
        nextMessage = translate('meeting.notesStateOffline');
      } else if (notesDirty && draftChanged && !isLockedByOther) {
        nextState = 'unsaved';
        nextMessage = translate('meeting.notesStateUnsaved');
      } else if (!savedEmpty) {
        nextState = 'saved';
        nextMessage = translate('meeting.notesStateSaved');
      }
      const stateChanged = nextState !== lastNotesSaveState;
      const shouldAnnounce =
        announce &&
        stateChanged &&
        Boolean(nextState) &&
        !(lastNotesSaveState === null && nextState === 'saved');
      lastNotesSaveState = nextState;
      setInlineStatusState({
        statusEl: notesSaveStateEl,
        controls: notesSaveEl,
        message: nextMessage,
        state: nextState,
        announcer,
        dedupeKey: MEETING_NOTES_SAVE_STATE_ANNOUNCE_KEY,
        announce: shouldAnnounce,
      });
    }
  }

  function renderNotes(zone, { forceSync = false } = {}) {
    const notesDoc = resolveDoc(
      notesTitleInputEl,
      notesBodyInputEl,
      notesConflictBannerEl,
      notesLoadLatestEl,
      notesSaveEl,
      notesCopyEl,
      notesClearEl,
      notesToggleEl,
    );
    if (!zone) {
      setNotesExpanded(false);
      notesDirty = false;
      notesDraftZoneId = null;
      lastNotesSaveState = null;
      if (notesSummaryEl) {
        notesSummaryEl.textContent = translate('meeting.notesSummaryEmpty');
        if (notesSummaryEl.dataset) notesSummaryEl.dataset.state = 'empty';
      }
      if (notesToggleEl?.dataset) notesToggleEl.dataset.notesState = 'empty';
      if (notesMetaEl) notesMetaEl.textContent = translate('meeting.notesMetaEmpty');
      if (notesSaveStateEl) {
        setInlineStatusState({
          statusEl: notesSaveStateEl,
          controls: notesSaveEl,
          message: '',
          announcer,
          dedupeKey: MEETING_NOTES_SAVE_STATE_ANNOUNCE_KEY,
          announce: false,
        });
      }
      if (notesLockNoticeEl) {
        setInlineStatusState({
          statusEl: notesLockNoticeEl,
          controls: [notesTitleInputEl, notesBodyInputEl],
          message: '',
          announce: false,
        });
      }
      if (notesConflictBannerEl) {
        setElementHidden(notesConflictBannerEl, true, {
          doc: notesDoc,
          candidates: [notesToggleEl],
          fallback: focusWorld,
        });
      }
      if (notesConflictTextEl) {
        notesConflictTextEl.textContent = '';
      }
      if (notesLoadLatestEl) {
        notesLoadLatestEl.disabled = true;
      }
      if (notesSaveEl) {
        notesSaveEl.textContent = translate('meeting.notesSave');
        if (notesSaveEl.dataset) delete notesSaveEl.dataset.conflict;
      }
      if (notesTitleInputEl) {
        notesTitleInputEl.value = '';
        setElementDisabled(notesTitleInputEl, false, { doc: notesDoc });
      }
      if (notesBodyInputEl) {
        notesBodyInputEl.value = '';
        setElementDisabled(notesBodyInputEl, false, { doc: notesDoc });
      }
      setElementDisabled(notesSaveEl, true, {
        doc: notesDoc,
        candidates: [notesToggleEl],
        fallback: focusWorld,
      });
      setElementDisabled(notesCopyEl, true, {
        doc: notesDoc,
        candidates: [notesToggleEl],
        fallback: focusWorld,
      });
      setElementDisabled(notesClearEl, true, {
        doc: notesDoc,
        candidates: [notesToggleEl],
        fallback: focusWorld,
      });
      renderLockBanner(null);
      return null;
    }

    const notes = getNotes?.(zone.id) ?? createEmptyMeetingNotes();
    const draft = getNotesDraft?.(zone.id) ?? null;
    const { lock, isLockedByOther } = getPresenterLockState(zone);
    const zoneChanged = notesDraftZoneId !== zone.id;
    if (zoneChanged) {
      notesDraftZoneId = zone.id;
      lastNotesSaveState = null;
      if (draft) {
        notesDirty = true;
        if (notesTitleInputEl) notesTitleInputEl.value = draft.title;
        if (notesBodyInputEl) notesBodyInputEl.value = draft.body;
      } else {
        notesDirty = false;
        if (notesTitleInputEl) notesTitleInputEl.value = notes.title;
        if (notesBodyInputEl) notesBodyInputEl.value = notes.body;
      }
    } else if (forceSync) {
      notesDirty = false;
      if (notesTitleInputEl) notesTitleInputEl.value = notes.title;
      if (notesBodyInputEl) notesBodyInputEl.value = notes.body;
    } else if (draft) {
      notesDirty = true;
    } else if (!notesDirty) {
      if (notesTitleInputEl) notesTitleInputEl.value = notes.title;
      if (notesBodyInputEl) notesBodyInputEl.value = notes.body;
    }

    const hasNotes = Boolean(notes.title || notes.body);
    if (notesSummaryEl) {
      notesSummaryEl.textContent = hasNotes
        ? notes.title || translate('meeting.notesSummaryPresent')
        : translate('meeting.notesSummaryEmpty');
      if (notesSummaryEl.dataset) {
        notesSummaryEl.dataset.state = hasNotes ? 'present' : 'empty';
      }
    }
    if (notesToggleEl?.dataset) {
      notesToggleEl.dataset.notesState = hasNotes ? 'present' : 'empty';
    }

    const formattedTime = formatMeetingNotesTimestamp(notes.updatedAt, getLocaleFn?.());
    if (notesMetaEl) {
      if (notes.updatedByName && formattedTime) {
        notesMetaEl.textContent = translate('meeting.notesMetaUpdated', {
          name: notes.updatedByName,
          time: formattedTime,
        });
      } else if (notes.updatedByName) {
        notesMetaEl.textContent = translate('meeting.notesMetaUpdatedNoTime', {
          name: notes.updatedByName,
        });
      } else if (formattedTime) {
        notesMetaEl.textContent = translate('meeting.notesMetaUpdatedNoName', {
          time: formattedTime,
        });
      } else {
        notesMetaEl.textContent = translate('meeting.notesMetaEmpty');
      }
    }

    setInlineStatusState({
      statusEl: notesLockNoticeEl,
      controls: [notesTitleInputEl, notesBodyInputEl],
      message: isLockedByOther
        ? translate('meeting.notesLockedNotice', {
            name: lock?.presenterName || '',
          })
        : '',
      announce: false,
    });

    const showConflictBanner = Boolean(draft?.conflict) && !isLockedByOther;
    if (notesConflictTextEl) {
      if (showConflictBanner) {
        if (notes.updatedByName && formattedTime) {
          notesConflictTextEl.textContent = translate('meeting.notesConflictBannerUpdated', {
            name: notes.updatedByName,
            time: formattedTime,
          });
        } else if (notes.updatedByName) {
          notesConflictTextEl.textContent = translate('meeting.notesConflictBannerUpdatedNoTime', {
            name: notes.updatedByName,
          });
        } else if (formattedTime) {
          notesConflictTextEl.textContent = translate('meeting.notesConflictBannerUpdatedNoName', {
            time: formattedTime,
          });
        } else {
          notesConflictTextEl.textContent = translate('meeting.notesConflictBannerGeneric');
        }
      } else {
        notesConflictTextEl.textContent = '';
      }
    }
    if (notesLoadLatestEl) {
      notesLoadLatestEl.textContent = translate('meeting.notesLoadLatest');
      notesLoadLatestEl.disabled = !showConflictBanner;
    }
    if (notesConflictBannerEl) {
      setElementHidden(notesConflictBannerEl, !showConflictBanner, {
        doc: notesDoc,
        candidates: [notesTitleInputEl, notesBodyInputEl, notesSaveEl, notesCopyEl, notesToggleEl],
        fallback: focusWorld,
      });
    }

    setElementDisabled(notesTitleInputEl, isLockedByOther, {
      doc: notesDoc,
      candidates: [notesCopyEl, notesToggleEl],
      fallback: focusWorld,
    });
    setElementDisabled(notesBodyInputEl, isLockedByOther, {
      doc: notesDoc,
      candidates: [notesCopyEl, notesToggleEl],
      fallback: focusWorld,
    });
    syncNotesActionButtons(notes, isLockedByOther);
    renderLockBanner(zone);
    return notes;
  }

  function ensureBoardBackingCanvas() {
    if (boardBackingCanvas && boardBackingCtx) return true;
    const targetDoc = resolveDoc(boardCanvasEl, boardBodyEl);
    if (!targetDoc || typeof targetDoc.createElement !== 'function') return false;
    const offscreen = targetDoc.createElement('canvas');
    const offscreenCtx = offscreen?.getContext?.('2d') ?? null;
    if (!offscreenCtx) return false;
    boardBackingCanvas = offscreen;
    boardBackingCtx = offscreenCtx;
    return true;
  }

  function renderBoardCanvas(
    zoneId,
    board,
    previewStroke = null,
    { rect = null, activePage = null, keyboardCursor = null } = {},
  ) {
    if (!boardCanvasEl || typeof boardCanvasEl.getContext !== 'function') return false;
    const page =
      activePage ?? resolveMeetingWhiteboardPage(board, getWhiteboardActivePageId?.(zoneId));
    const strokes = Array.isArray(page?.strokes) ? page.strokes : [];
    const camera = clampWhiteboardCamera(getWhiteboardCamera?.(zoneId));
    const rawPendingStrokes = zoneId ? (getWhiteboardPendingStrokes?.(zoneId) ?? []) : [];
    const pendingStrokes = rawPendingStrokes.filter(
      (entry) => !entry.pageId || entry.pageId === page.id,
    );
    const { targetWidth, targetHeight } = resolveWhiteboardCanvasSize(boardCanvasEl, {
      rect: rect ?? getBoardCanvasRect(),
    });
    if (boardCanvasEl.width !== targetWidth) boardCanvasEl.width = targetWidth;
    if (boardCanvasEl.height !== targetHeight) boardCanvasEl.height = targetHeight;
    const ctx = boardCanvasEl.getContext('2d');
    if (!ctx) return false;

    const revision = board?.revision ?? null;
    if (ensureBoardBackingCanvas() && typeof ctx.drawImage === 'function') {
      const cacheStale =
        boardCacheZoneId !== zoneId ||
        boardCachePageId !== page.id ||
        boardCacheRevision !== revision ||
        boardCacheStrokes !== strokes ||
        boardCacheStrokeCount !== strokes.length ||
        boardCacheWidth !== targetWidth ||
        boardCacheHeight !== targetHeight ||
        boardCacheCenterX !== camera.centerX ||
        boardCacheCenterY !== camera.centerY ||
        boardCacheZoom !== camera.zoom;
      if (cacheStale) {
        if (boardBackingCanvas.width !== targetWidth) boardBackingCanvas.width = targetWidth;
        if (boardBackingCanvas.height !== targetHeight) boardBackingCanvas.height = targetHeight;
        boardBackingCtx.clearRect(0, 0, targetWidth, targetHeight);
        for (const stroke of strokes) {
          drawWhiteboardStroke(boardBackingCtx, stroke, targetWidth, targetHeight, camera);
        }
        boardCacheZoneId = zoneId;
        boardCachePageId = page.id;
        boardCacheRevision = revision;
        boardCacheStrokes = strokes;
        boardCacheStrokeCount = strokes.length;
        boardCacheWidth = targetWidth;
        boardCacheHeight = targetHeight;
        boardCacheCenterX = camera.centerX;
        boardCacheCenterY = camera.centerY;
        boardCacheZoom = camera.zoom;
      }
      ctx.clearRect(0, 0, targetWidth, targetHeight);
      ctx.drawImage(boardBackingCanvas, 0, 0);
      for (const pendingStroke of pendingStrokes) {
        drawWhiteboardStroke(ctx, pendingStroke, targetWidth, targetHeight, camera);
      }
      if (previewStroke) {
        drawWhiteboardStroke(ctx, previewStroke, targetWidth, targetHeight, camera);
      }
      if (keyboardCursor) {
        drawWhiteboardKeyboardCursor(ctx, keyboardCursor, targetWidth, targetHeight);
      }
      return true;
    }

    ctx.clearRect(0, 0, targetWidth, targetHeight);
    for (const stroke of strokes) {
      drawWhiteboardStroke(ctx, stroke, targetWidth, targetHeight, camera);
    }
    for (const pendingStroke of pendingStrokes) {
      drawWhiteboardStroke(ctx, pendingStroke, targetWidth, targetHeight, camera);
    }
    if (previewStroke) {
      drawWhiteboardStroke(ctx, previewStroke, targetWidth, targetHeight, camera);
    }
    if (keyboardCursor) {
      drawWhiteboardKeyboardCursor(ctx, keyboardCursor, targetWidth, targetHeight);
    }
    return true;
  }

  function getBoardToolEntries() {
    return [
      { id: 'select', el: boardToolSelectEl },
      { id: 'hand', el: boardToolHandEl },
      { id: 'pen', el: boardToolPenEl },
      { id: 'eraser', el: boardToolEraserEl },
      { id: 'sticky', el: boardToolStickyEl },
      { id: 'text', el: boardToolTextEl },
      { id: 'rect', el: boardToolRectEl },
      { id: 'circle', el: boardToolCircleEl },
      { id: 'arrow', el: boardToolArrowEl },
    ];
  }

  function setArrowSvgGeometry(visual, x1, y1, x2, y2, zoom) {
    if (!visual) return;
    const angle = Math.atan2(y2 - y1, x2 - x1);
    const headLen = Math.max(8, Math.min(20, 12 * zoom));
    visual.line.setAttribute('x1', String(x1));
    visual.line.setAttribute('y1', String(y1));
    visual.line.setAttribute('x2', String(x2));
    visual.line.setAttribute('y2', String(y2));
    const p1x = x2 - headLen * Math.cos(angle - Math.PI / 6);
    const p1y = y2 - headLen * Math.sin(angle - Math.PI / 6);
    const p2x = x2 - headLen * Math.cos(angle + Math.PI / 6);
    const p2y = y2 - headLen * Math.sin(angle + Math.PI / 6);
    visual.head.setAttribute('points', `${x2},${y2} ${p1x},${p1y} ${p2x},${p2y}`);
    visual.hit.setAttribute('x1', String(x1));
    visual.hit.setAttribute('y1', String(y1));
    visual.hit.setAttribute('x2', String(x2));
    visual.hit.setAttribute('y2', String(y2));
  }

  function renderBoardItems(
    zone,
    activePage,
    {
      isLockedByOther,
      canHostDelete,
      selfId,
      activeTool,
      camera = MEETING_WHITEBOARD_DEFAULT_CAMERA,
      suppressFocusRestore = false,
    },
  ) {
    if (!boardItemsLayerEl) return;
    const doc = resolveDoc(boardItemsLayerEl, boardCanvasEl, boardBodyEl);
    if (!doc || typeof doc.createElement !== 'function') return;

    const cam = clampWhiteboardCamera(camera);
    const items = Array.isArray(activePage?.items) ? activePage.items : [];
    const selectedId = getSelectedBoardItemId?.() ?? null;
    const editingId = !isLockedByOther ? (getEditingBoardItemId?.() ?? null) : null;
    const panState = getWhiteboardPanState?.() ?? 'none';
    const isPassthrough =
      activeTool === 'pen' ||
      activeTool === 'eraser' ||
      activeTool === 'hand' ||
      panState !== 'none';

    if (boardItemsLayerEl.dataset) {
      const nextPassthrough = String(isPassthrough);
      if (boardItemsLayerEl.dataset.passthrough !== nextPassthrough) {
        boardItemsLayerEl.dataset.passthrough = nextPassthrough;
      }
    }

    const activeEl = doc.activeElement ?? null;
    let focusedItemId = null;
    let focusedControl = null;
    if (activeEl) {
      for (const [id, entry] of boardItemNodeMap) {
        if (entry.editorEl && activeEl === entry.editorEl) {
          focusedItemId = id;
          focusedControl = 'editor';
          break;
        }
        if (entry.editBtn && activeEl === entry.editBtn) {
          focusedItemId = id;
          focusedControl = 'edit';
          break;
        }
        if (entry.delBtn && activeEl === entry.delBtn) {
          focusedItemId = id;
          focusedControl = 'delete';
          break;
        }
        if (
          entry.bodyBtn === activeEl ||
          (typeof entry.bodyBtn?.contains === 'function' && entry.bodyBtn.contains(activeEl)) ||
          entry.el === activeEl ||
          (typeof entry.el.contains === 'function' && entry.el.contains(activeEl))
        ) {
          focusedItemId = id;
          focusedControl = 'body';
          break;
        }
      }
    }

    const halfW = 0.5 / cam.zoom;
    const halfH = 0.5 / cam.zoom;
    const cullPad = Math.max(0.15, 0.15 / cam.zoom);
    const visMinX = cam.centerX - halfW - cullPad;
    const visMaxX = cam.centerX + halfW + cullPad;
    const visMinY = cam.centerY - halfH - cullPad;
    const visMaxY = cam.centerY + halfH + cullPad;

    const isItemVisible = (item) => {
      if (item.id === selectedId || item.id === editingId) return true;
      if (item.type === 'arrow') {
        const minX = Math.min(item.x ?? 0, item.x2 ?? item.x ?? 0);
        const maxX = Math.max(item.x ?? 0, item.x2 ?? item.x ?? 0);
        const minY = Math.min(item.y ?? 0, item.y2 ?? item.y ?? 0);
        const maxY = Math.max(item.y ?? 0, item.y2 ?? item.y ?? 0);
        return maxX >= visMinX && minX <= visMaxX && maxY >= visMinY && minY <= visMaxY;
      }
      const x = item.x ?? 0;
      const y = item.y ?? 0;
      const w = item.w ?? 0.18;
      const h = item.h ?? 0.16;
      return x + w >= visMinX && x <= visMaxX && y + h >= visMinY && y <= visMaxY;
    };

    const desiredNodes = [];
    const arrowItems = items.filter((item) => item.type === 'arrow' && isItemVisible(item));
    if (arrowItems.length > 0 && typeof doc.createElementNS === 'function') {
      const SVG_NS = 'http://www.w3.org/2000/svg';
      if (!boardArrowsSvgEl) {
        boardArrowsSvgEl = doc.createElementNS(SVG_NS, 'svg');
        boardArrowsSvgEl.setAttribute('class', 'meeting-board-arrows-svg');
        boardArrowsSvgEl.setAttribute(
          'viewBox',
          `0 0 ${WHITEBOARD_EXPORT_WIDTH} ${WHITEBOARD_EXPORT_HEIGHT}`,
        );
        boardArrowsSvgEl.setAttribute('preserveAspectRatio', 'none');
        boardArrowsSvgEl.setAttribute('aria-hidden', 'true');
      }
      const nextArrowIds = new Set();
      const desiredSvgChildren = [];
      for (const arrow of arrowItems) {
        nextArrowIds.add(arrow.id);
        let visual = boardArrowVisualMap.get(arrow.id);
        if (!visual) {
          const line = doc.createElementNS(SVG_NS, 'line');
          line.setAttribute('stroke-linecap', 'round');
          const head = doc.createElementNS(SVG_NS, 'polygon');
          const hit = doc.createElementNS(SVG_NS, 'line');
          hit.setAttribute('class', 'meeting-board-arrow-hit');
          visual = { line, head, hit, arrowId: arrow.id };
          hit.addEventListener?.('pointerdown', (ev) => {
            ev.stopPropagation?.();
            onSelectBoardItem?.(visual.arrowId);
          });
          boardArrowVisualMap.set(arrow.id, visual);
        }
        visual.arrowId = arrow.id;
        const color = arrow.color || MEETING_WHITEBOARD_DEFAULT_COLOR;
        const isSelected = selectedId === arrow.id;
        visual.line.setAttribute('stroke', color);
        visual.line.setAttribute('stroke-width', isSelected ? '3.5' : '2.5');
        visual.head.setAttribute('fill', color);
        if (!boardItemNodeMap.get(arrow.id)?.isDragging) {
          const [x1, y1] = worldToScreen(
            arrow.x ?? 0,
            arrow.y ?? 0,
            cam,
            WHITEBOARD_EXPORT_WIDTH,
            WHITEBOARD_EXPORT_HEIGHT,
          );
          const [x2, y2] = worldToScreen(
            arrow.x2 ?? arrow.x ?? 0,
            arrow.y2 ?? arrow.y ?? 0,
            cam,
            WHITEBOARD_EXPORT_WIDTH,
            WHITEBOARD_EXPORT_HEIGHT,
          );
          setArrowSvgGeometry(visual, x1, y1, x2, y2, cam.zoom);
        }
        desiredSvgChildren.push(visual.line, visual.head, visual.hit);
      }
      reconcileChildren(boardArrowsSvgEl, desiredSvgChildren, doc);
      for (const [arrowId] of boardArrowVisualMap) {
        if (!nextArrowIds.has(arrowId)) boardArrowVisualMap.delete(arrowId);
      }
      desiredNodes.push(boardArrowsSvgEl);
    } else {
      boardArrowVisualMap.clear();
    }

    const nextVisibleIds = new Set();
    const nextVisibleOrder = [];
    let editorToFocus = null;
    for (const item of items) {
      if (!isItemVisible(item)) continue;
      nextVisibleIds.add(item.id);
      nextVisibleOrder.push(item.id);
      const isSelected = selectedId === item.id;
      const isEditing = editingId === item.id;
      const canDelete = !isLockedByOther && (item.authorId === selfId || canHostDelete);

      let entry = boardItemNodeMap.get(item.id);
      if (!entry) {
        const el = doc.createElement('div');
        el.setAttribute('role', 'group');
        const bodyBtn = doc.createElement('button');
        bodyBtn.type = 'button';
        bodyBtn.className = 'meeting-board-item-body';
        const createdEntry = {
          el,
          bodyBtn,
          authorEl: null,
          textEl: null,
          actionsEl: null,
          editBtn: null,
          delBtn: null,
          editorEl: null,
          resizeHandles: null,
          imageBarEl: null,
          imageAltInputEl: null,
          imageDelBtn: null,
          hasEditBtn: false,
          hasDeleteBtn: false,
          zoneId: zone.id,
          item,
          cam,
          isSelected,
          isEditing,
          isLockedByOther,
          canDelete,
          isDragging: false,
        };
        el.addEventListener?.('keydown', (ev) => {
          if (createdEntry.isEditing) return;
          if (ev.key === 'Escape') {
            ev.preventDefault?.();
            ev.stopPropagation?.();
            onSelectBoardItem?.(null);
          }
        });
        bodyBtn.addEventListener?.('click', (ev) => {
          if (createdEntry.isEditing) return;
          ev.stopPropagation?.();
          onSelectBoardItem?.(createdEntry.item.id);
        });
        bodyBtn.addEventListener?.('dblclick', (ev) => {
          if (createdEntry.isEditing) return;
          ev.stopPropagation?.();
          if (createdEntry.isLockedByOther) return;
          onStartEditBoardItem?.(createdEntry.item.id);
        });
        bodyBtn.addEventListener?.('keydown', (ev) => {
          if (createdEntry.isEditing) return;
          if (ev.key === 'Escape') {
            ev.preventDefault?.();
            ev.stopPropagation?.();
            onSelectBoardItem?.(null);
            return;
          }
          if (ev.target && ev.target !== bodyBtn) return;
          if (ev.key === ' ') {
            ev.preventDefault?.();
            ev.stopPropagation?.();
            onSelectBoardItem?.(createdEntry.item.id);
            return;
          }
          if (createdEntry.isLockedByOther) return;
          if (ev.key === 'Enter' || ev.key === 'F2') {
            ev.preventDefault?.();
            ev.stopPropagation?.();
            onStartEditBoardItem?.(createdEntry.item.id);
            return;
          }
          if (ev.key === 'Delete' || ev.key === 'Backspace') {
            ev.preventDefault?.();
            ev.stopPropagation?.();
            onDeleteBoardItem?.(createdEntry.zoneId, createdEntry.item.id);
            return;
          }
          const step = ev.shiftKey ? 0.05 : 0.02;
          if (ev.key === 'ArrowLeft') {
            ev.preventDefault?.();
            ev.stopPropagation?.();
            onNudgeBoardItem?.(createdEntry.zoneId, createdEntry.item.id, -step, 0);
          } else if (ev.key === 'ArrowRight') {
            ev.preventDefault?.();
            ev.stopPropagation?.();
            onNudgeBoardItem?.(createdEntry.zoneId, createdEntry.item.id, step, 0);
          } else if (ev.key === 'ArrowUp') {
            ev.preventDefault?.();
            ev.stopPropagation?.();
            onNudgeBoardItem?.(createdEntry.zoneId, createdEntry.item.id, 0, -step);
          } else if (ev.key === 'ArrowDown') {
            ev.preventDefault?.();
            ev.stopPropagation?.();
            onNudgeBoardItem?.(createdEntry.zoneId, createdEntry.item.id, 0, step);
          }
        });
        bodyBtn.addEventListener?.('pointerdown', (ev) => {
          if (createdEntry.isEditing) return;
          if (ev.button !== undefined && ev.button !== 0) return;
          ev.stopPropagation?.();
          onSelectBoardItem?.(createdEntry.item.id);
          if (createdEntry.isLockedByOther) return;
          const stageRect = getBoardCanvasRect();
          if (!stageRect || stageRect.width <= 0 || stageRect.height <= 0) return;
          const dragItem = createdEntry.item;
          const dragZoneId = createdEntry.zoneId;
          const dragCam = createdEntry.cam;
          const startClientX = ev.clientX;
          const startClientY = ev.clientY;
          const origX = dragItem.x ?? 0;
          const origY = dragItem.y ?? 0;
          const origX2 = dragItem.x2 ?? origX;
          const origY2 = dragItem.y2 ?? origY;
          let latestDx = 0;
          let latestDy = 0;
          let moved = false;
          createdEntry.isDragging = true;

          const computeNextPatch = (dx, dy) => {
            if (dragItem.type === 'arrow') {
              const minDx = MEETING_WHITEBOARD_WORLD_MIN - Math.min(origX, origX2);
              const maxDx = MEETING_WHITEBOARD_WORLD_MAX - Math.max(origX, origX2);
              const minDy = MEETING_WHITEBOARD_WORLD_MIN - Math.min(origY, origY2);
              const maxDy = MEETING_WHITEBOARD_WORLD_MAX - Math.max(origY, origY2);
              const clampedDx = Math.min(maxDx, Math.max(minDx, dx));
              const clampedDy = Math.min(maxDy, Math.max(minDy, dy));
              return {
                x: Math.round((origX + clampedDx) * 10_000) / 10_000,
                y: Math.round((origY + clampedDy) * 10_000) / 10_000,
                x2: Math.round((origX2 + clampedDx) * 10_000) / 10_000,
                y2: Math.round((origY2 + clampedDy) * 10_000) / 10_000,
              };
            }
            const maxX = Math.max(
              MEETING_WHITEBOARD_WORLD_MIN,
              MEETING_WHITEBOARD_WORLD_MAX - (dragItem.w ?? 0.18),
            );
            const maxY = Math.max(
              MEETING_WHITEBOARD_WORLD_MIN,
              MEETING_WHITEBOARD_WORLD_MAX - (dragItem.h ?? 0.16),
            );
            return {
              x:
                Math.round(
                  Math.min(maxX, Math.max(MEETING_WHITEBOARD_WORLD_MIN, origX + dx)) * 10_000,
                ) / 10_000,
              y:
                Math.round(
                  Math.min(maxY, Math.max(MEETING_WHITEBOARD_WORLD_MIN, origY + dy)) * 10_000,
                ) / 10_000,
            };
          };

          const applyArrowPreview = (ax1, ay1, ax2, ay2) => {
            const mx = (ax1 + ax2) / 2;
            const my = (ay1 + ay2) / 2;
            const [sxPct, syPct] = worldToScreen(mx, my, dragCam, 100, 100);
            el.style.left = `${Math.max(-20, Math.min(110, sxPct - 4))}%`;
            el.style.top = `${Math.max(-20, Math.min(110, syPct - 4))}%`;
            const visual = boardArrowVisualMap.get(dragItem.id);
            if (visual) {
              const [sx1, sy1] = worldToScreen(
                ax1,
                ay1,
                dragCam,
                WHITEBOARD_EXPORT_WIDTH,
                WHITEBOARD_EXPORT_HEIGHT,
              );
              const [sx2, sy2] = worldToScreen(
                ax2,
                ay2,
                dragCam,
                WHITEBOARD_EXPORT_WIDTH,
                WHITEBOARD_EXPORT_HEIGHT,
              );
              setArrowSvgGeometry(visual, sx1, sy1, sx2, sy2, dragCam.zoom);
            }
          };

          const onMove = (moveEv) => {
            const dx = (moveEv.clientX - startClientX) / (stageRect.width * dragCam.zoom);
            const dy = (moveEv.clientY - startClientY) / (stageRect.height * dragCam.zoom);
            if (!moved && Math.hypot(dx, dy) < 0.005 / dragCam.zoom) return;
            moved = true;
            latestDx = dx;
            latestDy = dy;
            const patch = computeNextPatch(dx, dy);
            if (dragItem.type === 'arrow') {
              applyArrowPreview(patch.x, patch.y, patch.x2, patch.y2);
            } else {
              const [nextLeftPct, nextTopPct] = worldToScreen(patch.x, patch.y, dragCam, 100, 100);
              el.style.left = `${nextLeftPct}%`;
              el.style.top = `${nextTopPct}%`;
              if (dragItem.type === 'image') {
                const imgEntry = boardImageNodeMap.get(dragItem.id);
                if (imgEntry?.el) {
                  imgEntry.el.style.left = `${nextLeftPct}%`;
                  imgEntry.el.style.top = `${nextTopPct}%`;
                }
              }
            }
          };

          const dragDoc = resolveDoc(el, boardItemsLayerEl, boardCanvasEl);
          const win = dragDoc?.defaultView ?? (typeof window !== 'undefined' ? window : null);
          const cleanup = () => {
            createdEntry.isDragging = false;
            win?.removeEventListener?.('pointermove', onMove);
            win?.removeEventListener?.('pointerup', onUp);
            win?.removeEventListener?.('pointercancel', onCancel);
          };
          const onUp = () => {
            cleanup();
            if (moved) {
              onMoveBoardItem?.(dragZoneId, dragItem.id, computeNextPatch(latestDx, latestDy));
            }
          };
          const onCancel = () => {
            cleanup();
            if (moved) {
              if (dragItem.type === 'arrow') {
                applyArrowPreview(origX, origY, origX2, origY2);
              } else {
                const [origLeftPct, origTopPct] = worldToScreen(origX, origY, dragCam, 100, 100);
                el.style.left = `${origLeftPct}%`;
                el.style.top = `${origTopPct}%`;
                if (dragItem.type === 'image') {
                  const imgEntry = boardImageNodeMap.get(dragItem.id);
                  if (imgEntry?.el) {
                    imgEntry.el.style.left = `${origLeftPct}%`;
                    imgEntry.el.style.top = `${origTopPct}%`;
                  }
                }
              }
            }
          };
          win?.addEventListener?.('pointermove', onMove);
          win?.addEventListener?.('pointerup', onUp);
          win?.addEventListener?.('pointercancel', onCancel);
        });
        entry = createdEntry;
        boardItemNodeMap.set(item.id, entry);
      }

      entry.zoneId = zone.id;
      entry.item = item;
      entry.cam = cam;
      entry.isSelected = isSelected;
      entry.isEditing = isEditing;
      entry.isLockedByOther = isLockedByOther;
      entry.canDelete = canDelete;

      const { el } = entry;
      const nextClassName =
        item.type === 'arrow'
          ? 'meeting-board-item meeting-board-item--arrow-handle'
          : `meeting-board-item meeting-board-item--${item.type}`;
      if (el.className !== nextClassName) el.className = nextClassName;

      if (!entry.isDragging) {
        if (item.type === 'arrow') {
          const mx = ((item.x ?? 0) + (item.x2 ?? item.x ?? 0)) / 2;
          const my = ((item.y ?? 0) + (item.y2 ?? item.y ?? 0)) / 2;
          const [sxPct, syPct] = worldToScreen(mx, my, cam, 100, 100);
          el.style.left = `${Math.max(-20, Math.min(110, sxPct - 4))}%`;
          el.style.top = `${Math.max(-20, Math.min(110, syPct - 4))}%`;
        } else {
          const [leftPct, topPct] = worldToScreen(item.x ?? 0, item.y ?? 0, cam, 100, 100);
          el.style.left = `${leftPct}%`;
          el.style.top = `${topPct}%`;
          el.style.width = `${(item.w ?? 0.18) * cam.zoom * 100}%`;
          el.style.height = `${(item.h ?? 0.16) * cam.zoom * 100}%`;
          if (item.type === 'rect' || item.type === 'circle') {
            el.style.borderColor = item.color || MEETING_WHITEBOARD_DEFAULT_COLOR;
          }
        }
      }

      if (el.dataset) {
        el.dataset.itemId = item.id;
        el.dataset.itemType = item.type;
        el.dataset.color = item.color || MEETING_WHITEBOARD_DEFAULT_COLOR;
        el.dataset.selected = String(isSelected);
        el.dataset.locked = String(isLockedByOther);
      }

      const typeLabelKey = BOARD_ITEM_TYPE_LABEL_KEYS[item.type];
      const typeLabel = typeLabelKey ? translate(typeLabelKey) : item.type;
      const itemLabelDetail = item.type === 'image' ? item.alt || '' : item.text || '';
      const itemAriaLabel = `${typeLabel}${itemLabelDetail ? `: ${itemLabelDetail}` : ''}`;
      if (el.getAttribute?.('aria-label') !== itemAriaLabel) {
        el.setAttribute('aria-label', itemAriaLabel);
      }
      const pressedValue = String(isSelected);
      if (entry.bodyBtn.getAttribute?.('aria-pressed') !== pressedValue) {
        entry.bodyBtn.setAttribute('aria-pressed', pressedValue);
      }
      if (entry.bodyBtn.getAttribute?.('aria-label') !== itemAriaLabel) {
        entry.bodyBtn.setAttribute('aria-label', itemAriaLabel);
      }

      const desiredItemChildren = [];
      if (item.type === 'image') {
        entry.editorEl = null;
        reconcileChildren(entry.bodyBtn, [], doc);
        desiredItemChildren.push(entry.bodyBtn);

        if (isSelected && !isLockedByOther) {
          if (!entry.resizeHandles) {
            const corners = ['nw', 'ne', 'sw', 'se'];
            entry.resizeHandles = corners.map((corner) => {
              const handle = doc.createElement('span');
              handle.className = 'meeting-board-resize-handle';
              if (handle.dataset) handle.dataset.resizeCorner = corner;
              handle.addEventListener?.('pointerdown', (ev) => {
                if (ev.button !== undefined && ev.button !== 0) return;
                ev.stopPropagation?.();
                ev.preventDefault?.();
                if (entry.isLockedByOther) return;
                const stageRect = getBoardCanvasRect();
                if (!stageRect || stageRect.width <= 0 || stageRect.height <= 0) return;
                const resizeItem = entry.item;
                const resizeZoneId = entry.zoneId;
                const resizeCam = entry.cam;
                const startClientX = ev.clientX;
                const startClientY = ev.clientY;
                const orig = {
                  x: resizeItem.x ?? 0,
                  y: resizeItem.y ?? 0,
                  w: resizeItem.w ?? 0.42,
                  h: resizeItem.h ?? 0.32,
                  naturalWidth: resizeItem.naturalWidth,
                  naturalHeight: resizeItem.naturalHeight,
                };
                let latestPatch = null;
                let moved = false;
                entry.isDragging = true;

                const applyBoxPreview = (box) => {
                  const [leftPct, topPct] = worldToScreen(box.x, box.y, resizeCam, 100, 100);
                  const wPct = `${box.w * resizeCam.zoom * 100}%`;
                  const hPct = `${box.h * resizeCam.zoom * 100}%`;
                  el.style.left = `${leftPct}%`;
                  el.style.top = `${topPct}%`;
                  el.style.width = wPct;
                  el.style.height = hPct;
                  const imgEntry = boardImageNodeMap.get(resizeItem.id);
                  if (imgEntry?.el) {
                    imgEntry.el.style.left = `${leftPct}%`;
                    imgEntry.el.style.top = `${topPct}%`;
                    imgEntry.el.style.width = wPct;
                    imgEntry.el.style.height = hPct;
                  }
                };

                const onMove = (moveEv) => {
                  const dx = (moveEv.clientX - startClientX) / (stageRect.width * resizeCam.zoom);
                  const dy = (moveEv.clientY - startClientY) / (stageRect.height * resizeCam.zoom);
                  if (!moved && Math.hypot(dx, dy) < 0.003 / resizeCam.zoom) return;
                  moved = true;
                  latestPatch = computeAspectPreservingImageResize(corner, orig, dx, dy);
                  applyBoxPreview(latestPatch);
                };

                const dragDoc = resolveDoc(el, boardItemsLayerEl, boardCanvasEl);
                const win = dragDoc?.defaultView ?? (typeof window !== 'undefined' ? window : null);
                const cleanup = () => {
                  entry.isDragging = false;
                  win?.removeEventListener?.('pointermove', onMove);
                  win?.removeEventListener?.('pointerup', onUp);
                  win?.removeEventListener?.('pointercancel', onCancel);
                };
                const onUp = () => {
                  cleanup();
                  if (moved && latestPatch) {
                    onMoveBoardItem?.(resizeZoneId, resizeItem.id, latestPatch);
                  }
                };
                const onCancel = () => {
                  cleanup();
                  if (moved) {
                    applyBoxPreview(orig);
                  }
                };
                win?.addEventListener?.('pointermove', onMove);
                win?.addEventListener?.('pointerup', onUp);
                win?.addEventListener?.('pointercancel', onCancel);
              });
              return handle;
            });
          }
          for (const handle of entry.resizeHandles) {
            desiredItemChildren.push(handle);
          }

          if (!entry.imageBarEl) {
            const barEl = doc.createElement('div');
            barEl.className = 'meeting-board-image-bar';
            barEl.addEventListener?.('pointerdown', (ev) => {
              ev.stopPropagation?.();
            });
            barEl.addEventListener?.('dblclick', (ev) => {
              ev.stopPropagation?.();
            });
            const altInput = doc.createElement('input');
            altInput.type = 'text';
            altInput.className = 'meeting-board-image-alt-input';
            altInput.setAttribute('maxlength', String(MEETING_WHITEBOARD_IMAGE_ALT_MAX_LENGTH));
            altInput.setAttribute('aria-label', translate('meeting.boardImageAltAria'));
            altInput.setAttribute('placeholder', translate('meeting.boardImageAltPlaceholder'));
            altInput.addEventListener?.('keydown', (ev) => {
              ev.stopPropagation?.();
              if (ev.key === 'Enter') {
                if (ev.isComposing || ev.keyCode === 229) return;
                ev.preventDefault?.();
                onUpdateBoardImageAlt?.(entry.zoneId, entry.item.id, altInput.value);
                altInput.blur?.();
              } else if (ev.key === 'Escape') {
                ev.preventDefault?.();
                altInput.value = entry.item.alt ?? '';
                entry.bodyBtn.focus?.();
              }
            });
            altInput.addEventListener?.('blur', () => {
              onUpdateBoardImageAlt?.(entry.zoneId, entry.item.id, altInput.value);
            });
            entry.imageAltInputEl = altInput;

            const delBtn = doc.createElement('button');
            delBtn.type = 'button';
            delBtn.className = 'meeting-board-item-action meeting-board-item-delete target-min';
            delBtn.textContent = '×';
            delBtn.setAttribute('aria-label', translate('meeting.boardImageDeleteAria'));
            delBtn.addEventListener?.('pointerdown', (ev) => {
              ev.stopPropagation?.();
              ev.preventDefault?.();
            });
            delBtn.addEventListener?.('click', (ev) => {
              ev.stopPropagation?.();
              onDeleteBoardItem?.(entry.zoneId, entry.item.id);
            });
            entry.imageDelBtn = delBtn;
            entry.imageBarEl = barEl;
          }
          if (doc?.activeElement !== entry.imageAltInputEl) {
            const expectedAlt = item.alt ?? '';
            if (entry.imageAltInputEl.value !== expectedAlt) {
              entry.imageAltInputEl.value = expectedAlt;
            }
          }
          const barChildren = [entry.imageAltInputEl];
          if (canDelete) barChildren.push(entry.imageDelBtn);
          reconcileChildren(entry.imageBarEl, barChildren, doc);
          desiredItemChildren.push(entry.imageBarEl);
        }

        entry.hasEditBtn = false;
        entry.hasDeleteBtn = isSelected && canDelete;
        reconcileChildren(el, desiredItemChildren, doc);
        desiredNodes.push(el);
        continue;
      }

      if (isEditing) {
        if (!entry.editorEl) {
          const editor = doc.createElement('textarea');
          editor.className = 'meeting-board-item-editor';
          if (editor.dataset) {
            editor.dataset.itemId = item.id;
          }
          editor.value = item.text ?? '';
          editor.setAttribute('maxlength', String(MEETING_WHITEBOARD_ITEM_TEXT_MAX_LENGTH));
          editor.setAttribute('placeholder', translate('meeting.boardItemEditPlaceholder'));
          editor.setAttribute('aria-label', translate('meeting.boardItemEditPlaceholder'));
          let settled = false;
          const commit = ({ restoreFocus = true } = {}) => {
            if (settled) return;
            settled = true;
            onCommitEditBoardItem?.(entry.zoneId, entry.item.id, editor.value, { restoreFocus });
          };
          const cancel = ({ restoreFocus = true } = {}) => {
            if (settled) return;
            settled = true;
            onCancelEditBoardItem?.({ restoreFocus });
          };
          editor.addEventListener?.('keydown', (ev) => {
            ev.stopPropagation?.();
            if (ev.key === 'Escape') {
              ev.preventDefault?.();
              cancel({ restoreFocus: true });
            } else if (ev.key === 'Enter' && !ev.shiftKey) {
              if (ev.isComposing || ev.keyCode === 229) return;
              ev.preventDefault?.();
              commit({ restoreFocus: true });
            }
          });
          editor.addEventListener?.('pointerdown', (ev) => {
            ev.stopPropagation?.();
          });
          editor.addEventListener?.('blur', () => {
            commit({ restoreFocus: false });
          });
          entry.editorEl = editor;
          editorToFocus = editor;
        }
        desiredItemChildren.push(entry.editorEl);
      } else {
        entry.editorEl = null;
        const hasAuthor = Boolean(item.type === 'sticky' && item.authorName);
        if (el.dataset) {
          el.dataset.hasAuthor = String(hasAuthor);
        }
        if (hasAuthor) {
          if (!entry.authorEl) {
            entry.authorEl = doc.createElement('span');
            entry.authorEl.className = 'meeting-board-item-author';
          }
          entry.authorEl.style.color = item.color || MEETING_WHITEBOARD_DEFAULT_COLOR;
          if (entry.authorEl.textContent !== item.authorName) {
            entry.authorEl.textContent = item.authorName;
          }
          desiredItemChildren.push(entry.authorEl);
        }
        if (!entry.textEl) {
          entry.textEl = doc.createElement('span');
          entry.textEl.className = 'meeting-board-item-text';
        }
        if (item.type === 'text') {
          entry.textEl.style.color = item.color || MEETING_WHITEBOARD_DEFAULT_COLOR;
        }
        const nextText = item.text || (item.type === 'arrow' ? '→' : '');
        if (entry.textEl.textContent !== nextText) {
          entry.textEl.textContent = nextText;
        }
        reconcileChildren(entry.bodyBtn, [entry.textEl], doc);
        desiredItemChildren.push(entry.bodyBtn);
      }

      const showEdit = isSelected && !isLockedByOther && !isEditing;
      const showDelete = isSelected && canDelete;
      entry.hasEditBtn = showEdit;
      entry.hasDeleteBtn = showDelete;
      if (showEdit || showDelete) {
        if (!entry.actionsEl) {
          const actionsEl = doc.createElement('div');
          actionsEl.className = 'meeting-board-item-actions';
          actionsEl.addEventListener?.('pointerdown', (ev) => {
            ev.stopPropagation?.();
          });
          actionsEl.addEventListener?.('dblclick', (ev) => {
            ev.stopPropagation?.();
          });
          entry.actionsEl = actionsEl;
        }
        const desiredActionBtns = [];
        if (showEdit) {
          if (!entry.editBtn) {
            const editBtn = doc.createElement('button');
            editBtn.type = 'button';
            editBtn.className = 'meeting-board-item-action meeting-board-item-edit target-min';
            editBtn.textContent = '✎';
            editBtn.addEventListener?.('pointerdown', (ev) => {
              ev.stopPropagation?.();
            });
            editBtn.addEventListener?.('dblclick', (ev) => {
              ev.stopPropagation?.();
            });
            editBtn.addEventListener?.('click', (ev) => {
              ev.stopPropagation?.();
              if (entry.isLockedByOther) return;
              onStartEditBoardItem?.(entry.item.id);
            });
            entry.editBtn = editBtn;
          }
          const editAria = translate('meeting.boardItemEditAria');
          if (entry.editBtn.getAttribute?.('aria-label') !== editAria) {
            entry.editBtn.setAttribute('aria-label', editAria);
          }
          desiredActionBtns.push(entry.editBtn);
        }
        if (showDelete) {
          if (!entry.delBtn) {
            const delBtn = doc.createElement('button');
            delBtn.type = 'button';
            delBtn.className = 'meeting-board-item-action meeting-board-item-delete target-min';
            delBtn.textContent = '×';
            delBtn.addEventListener?.('pointerdown', (ev) => {
              ev.stopPropagation?.();
              ev.preventDefault?.();
            });
            delBtn.addEventListener?.('dblclick', (ev) => {
              ev.stopPropagation?.();
            });
            delBtn.addEventListener?.('click', (ev) => {
              ev.stopPropagation?.();
              onDeleteBoardItem?.(entry.zoneId, entry.item.id);
            });
            entry.delBtn = delBtn;
          }
          const delAria = translate('meeting.boardItemDeleteAria');
          if (entry.delBtn.getAttribute?.('aria-label') !== delAria) {
            entry.delBtn.setAttribute('aria-label', delAria);
          }
          desiredActionBtns.push(entry.delBtn);
        }
        reconcileChildren(entry.actionsEl, desiredActionBtns, doc);
        desiredItemChildren.push(entry.actionsEl);
      }

      reconcileChildren(el, desiredItemChildren, doc);
      desiredNodes.push(el);
    }

    reconcileChildren(boardItemsLayerEl, desiredNodes, doc);
    for (const [id] of boardItemNodeMap) {
      if (!nextVisibleIds.has(id)) boardItemNodeMap.delete(id);
    }

    if (boardImagesLayerEl) {
      const desiredImageNodes = [];
      const activeImageUrls = new Set();
      const nextVisibleImageIds = new Set();
      for (const item of items) {
        if (item.type !== 'image' || !isItemVisible(item)) continue;
        nextVisibleImageIds.add(item.id);
        const assetUrl = typeof item.assetUrl === 'string' ? item.assetUrl : '';
        if (assetUrl) activeImageUrls.add(assetUrl);
        let imgEntry = boardImageNodeMap.get(item.id);
        if (!imgEntry) {
          const wrapEl = doc.createElement('div');
          wrapEl.className = 'meeting-board-image-node';
          if (wrapEl.dataset) wrapEl.dataset.itemId = item.id;
          const imgEl = doc.createElement('img');
          imgEl.className = 'meeting-board-image-img';
          imgEl.setAttribute('draggable', 'false');
          wrapEl.appendChild?.(imgEl);
          imgEntry = { el: wrapEl, imgEl, src: '' };
          boardImageNodeMap.set(item.id, imgEntry);
        }
        const itemEntry = boardItemNodeMap.get(item.id);
        if (!itemEntry?.isDragging) {
          const [leftPct, topPct] = worldToScreen(item.x ?? 0, item.y ?? 0, cam, 100, 100);
          imgEntry.el.style.left = `${leftPct}%`;
          imgEntry.el.style.top = `${topPct}%`;
          imgEntry.el.style.width = `${(item.w ?? 0.42) * cam.zoom * 100}%`;
          imgEntry.el.style.height = `${(item.h ?? 0.32) * cam.zoom * 100}%`;
        }
        const nextAlt = item.alt ?? '';
        if (imgEntry.imgEl.getAttribute?.('alt') !== nextAlt) {
          imgEntry.imgEl.setAttribute('alt', nextAlt);
        }
        if (assetUrl) {
          if (!boardImageLoaderUnsubs.has(assetUrl) && activeSlideImageLoader?.subscribe) {
            const unsub = activeSlideImageLoader.subscribe(assetUrl, (state) => {
              if (state?.status === 'loaded' && state.src) {
                for (const candidate of boardImageNodeMap.values()) {
                  if (candidate.assetUrl === assetUrl && candidate.src !== state.src) {
                    candidate.src = state.src;
                    candidate.imgEl.src = state.src;
                  }
                }
              }
            });
            boardImageLoaderUnsubs.set(assetUrl, unsub);
          }
          imgEntry.assetUrl = assetUrl;
          const imageState = activeSlideImageLoader?.load?.(assetUrl) ?? {
            status: 'loaded',
            src: assetUrl,
          };
          if (imageState.status === 'loaded' && imageState.src && imgEntry.src !== imageState.src) {
            imgEntry.src = imageState.src;
            imgEntry.imgEl.src = imageState.src;
          }
        }
        desiredImageNodes.push(imgEntry.el);
      }
      reconcileChildren(boardImagesLayerEl, desiredImageNodes, doc);
      for (const [id] of boardImageNodeMap) {
        if (!nextVisibleImageIds.has(id)) boardImageNodeMap.delete(id);
      }
      for (const [url, unsub] of boardImageLoaderUnsubs) {
        if (!activeImageUrls.has(url)) {
          unsub?.();
          boardImageLoaderUnsubs.delete(url);
        }
      }
    }

    if (editorToFocus) {
      editorToFocus.focus?.();
    } else if (focusedItemId && !suppressFocusRestore) {
      const focusedEntry = boardItemNodeMap.get(focusedItemId);
      if (focusedEntry) {
        let target = null;
        if (focusedEntry.isEditing) {
          target = focusedEntry.editorEl;
        } else if (focusedControl === 'edit' && focusedEntry.hasEditBtn && focusedEntry.editBtn) {
          target = focusedEntry.editBtn;
        } else if (
          focusedControl === 'delete' &&
          focusedEntry.hasDeleteBtn &&
          focusedEntry.delBtn
        ) {
          target = focusedEntry.delBtn;
        } else {
          target = focusedEntry.bodyBtn;
        }
        if (target && doc.activeElement !== target) {
          target.focus?.({ preventScroll: true });
        }
      } else {
        const adjacentEntry =
          findAdjacentEntry(previousBoardItemIds, focusedItemId, boardItemNodeMap) ??
          boardItemNodeMap.values().next().value ??
          null;
        const fallbackTarget =
          adjacentEntry?.bodyBtn ??
          adjacentEntry?.editorEl ??
          boardCanvasEl ??
          boardAddCenterEl ??
          boardToggleEl;
        if (fallbackTarget && typeof fallbackTarget.focus === 'function') {
          fallbackTarget.focus({ preventScroll: true });
        } else {
          focusWorld?.();
        }
      }
    }
    previousBoardItemIds = nextVisibleOrder;
  }

  function renderBoardPages(
    zone,
    board,
    activePage,
    { isLockedByOther, presenterLock = null, suppressFocusRestore = false } = {},
  ) {
    const pages =
      Array.isArray(board?.pages) && board.pages.length > 0 ? board.pages : [activePage];
    if (boardPagesCountEl) {
      const nextCountText = translate('meeting.boardPageCount', {
        count: pages.length,
        max: MEETING_WHITEBOARD_MAX_PAGES,
      });
      if (boardPagesCountEl.textContent !== nextCountText) {
        boardPagesCountEl.textContent = nextCountText;
      }
    }
    const boardDoc = resolveDoc(
      boardPagesTabsEl,
      boardPageActionsEl,
      boardPageRenameEl,
      boardPageRenameInputEl,
      boardPageDeleteEl,
      boardPageAddEl,
      boardBodyEl,
    );
    if (boardPageAddEl) {
      setElementDisabled(
        boardPageAddEl,
        isLockedByOther || pages.length >= MEETING_WHITEBOARD_MAX_PAGES,
        {
          doc: boardDoc,
          candidates: [boardExportEl, boardToggleEl],
          fallback: focusWorld,
        },
      );
    }

    const prevPageOrder = boardPageTablist.getOrder();
    activeBoardPageContext = {
      zoneId: zone?.id ?? null,
      pageId: activePage?.id ?? null,
      isLockedByOther: Boolean(isLockedByOther),
    };

    const tabItems = pages.map((page, index) => {
      const isActive = page.id === activePage.id;
      const isPresenterPage = Boolean(presenterLock && page.id === board?.activePageId);
      const label = isPresenterPage
        ? `${index + 1} · ${page.title} (${translate('meeting.boardPagePresenterBadge')})`
        : `${index + 1} · ${page.title}`;
      return {
        id: page.id,
        label,
        selected: isActive,
        zoneId: zone.id,
        isLockedByOther: Boolean(isLockedByOther),
      };
    });

    if (boardPagesTabsEl) {
      boardPageTablist.sync(tabItems, {
        doc: boardDoc,
        suppressFocusRestore,
        fallbackTargets: [boardPageAddEl, boardCanvasEl, boardToggleEl],
        onFallback: focusWorld,
      });
    }

    const activeTabBtn =
      (activePage ? boardPageTablist.getButton(activePage.id) : null) ??
      boardPageTablist.getFirstButton();
    const renamingPageId = !isLockedByOther ? (getRenamingBoardPageId?.() ?? null) : null;
    const isRenamingActive = Boolean(activePage && renamingPageId === activePage.id);
    const showRenameBtn = Boolean(activePage && !isLockedByOther && !isRenamingActive);
    const showRenameInput = Boolean(activePage && !isLockedByOther && isRenamingActive);
    const showDeleteBtn = Boolean(
      activePage && pages.length > 1 && !isLockedByOther && !isRenamingActive,
    );
    const showActionsGroup = showRenameBtn || showRenameInput || showDeleteBtn;

    if (boardPageRenameEl && activePage) {
      const renameAria = translate('meeting.boardPageRenameAria', { title: activePage.title });
      if (boardPageRenameEl.getAttribute?.('aria-label') !== renameAria) {
        boardPageRenameEl.setAttribute?.('aria-label', renameAria);
      }
    }
    if (boardPageDeleteEl && activePage) {
      const delAria = translate('meeting.boardPageDeleteAria', { title: activePage.title });
      if (boardPageDeleteEl.getAttribute?.('aria-label') !== delAria) {
        boardPageDeleteEl.setAttribute?.('aria-label', delAria);
      }
    }
    if (boardPageRenameInputEl) {
      const renameInputAria = translate('meeting.boardPageRenameInputAria');
      if (boardPageRenameInputEl.getAttribute?.('aria-label') !== renameInputAria) {
        boardPageRenameInputEl.setAttribute?.('aria-label', renameInputAria);
      }
      const maxLenAttr = String(MEETING_WHITEBOARD_PAGE_TITLE_MAX_LENGTH);
      if (boardPageRenameInputEl.getAttribute?.('maxlength') !== maxLenAttr) {
        boardPageRenameInputEl.setAttribute?.('maxlength', maxLenAttr);
      }
    }

    if (showActionsGroup && boardPageActionsEl?.hidden) {
      boardPageActionsEl.hidden = false;
    }

    if (showRenameInput && boardPageRenameInputEl) {
      const enteringRename = activeRenameInputPageId !== activePage.id;
      if (enteringRename) {
        activeRenameInputPageId = activePage.id;
        renameInputSettled = false;
        boardPageRenameInputEl.value = activePage.title;
      }
      if (boardPageRenameInputEl.hidden) {
        boardPageRenameInputEl.hidden = false;
      }
      if (enteringRename) {
        boardPageRenameInputEl.focus?.({ preventScroll: true });
      }
      if (boardPageRenameEl) {
        setElementHidden(boardPageRenameEl, true, {
          doc: boardDoc,
          candidates: [boardPageRenameInputEl, activeTabBtn, boardPageAddEl, boardToggleEl],
          fallback: focusWorld,
        });
      }
      if (boardPageDeleteEl) {
        setElementHidden(boardPageDeleteEl, true, {
          doc: boardDoc,
          candidates: [boardPageRenameInputEl, activeTabBtn, boardPageAddEl, boardToggleEl],
          fallback: focusWorld,
        });
      }
    } else {
      activeRenameInputPageId = null;
      renameInputSettled = false;
      if (boardPageRenameEl) {
        if (showRenameBtn) {
          if (boardPageRenameEl.hidden) boardPageRenameEl.hidden = false;
        } else {
          setElementHidden(boardPageRenameEl, true, {
            doc: boardDoc,
            candidates: [activeTabBtn, boardPageAddEl, boardExportEl, boardToggleEl],
            fallback: focusWorld,
          });
        }
      }
      if (boardPageDeleteEl) {
        if (showDeleteBtn) {
          if (boardPageDeleteEl.hidden) boardPageDeleteEl.hidden = false;
        } else {
          setElementHidden(boardPageDeleteEl, true, {
            doc: boardDoc,
            candidates: [
              boardPageRenameEl,
              activeTabBtn,
              boardPageAddEl,
              boardExportEl,
              boardToggleEl,
            ],
            fallback: focusWorld,
          });
        }
      }
      if (boardPageRenameInputEl) {
        if (suppressFocusRestore) {
          if (!boardPageRenameInputEl.hidden) boardPageRenameInputEl.hidden = true;
        } else {
          setElementHidden(boardPageRenameInputEl, true, {
            doc: boardDoc,
            candidates: [activeTabBtn, boardPageRenameEl, boardPageAddEl, boardToggleEl],
            fallback: focusWorld,
          });
        }
      }
    }

    if (boardPageActionsEl && !showActionsGroup) {
      setElementHidden(boardPageActionsEl, true, {
        doc: boardDoc,
        candidates: [activeTabBtn, boardPageAddEl, boardExportEl, boardToggleEl],
        fallback: focusWorld,
      });
    }

    syncBoardPageDeleteConfirmVisibility({
      restoreFocus: false,
      zone,
      board,
      isLockedByOther,
      previousPageIds: prevPageOrder,
    });
  }

  function computeBoardCanClear(zone) {
    if (!zone) return false;
    const board = getWhiteboard?.(zone.id) ?? createEmptyMeetingWhiteboard();
    const { isLockedByOther, canHostUnlock } = getPresenterLockState(zone);
    const activePageId = isLockedByOther
      ? board.activePageId
      : (getWhiteboardActivePageId?.(zone.id) ?? board.activePageId);
    const activePage = resolveMeetingWhiteboardPage(board, activePageId);
    const strokes = Array.isArray(activePage.strokes) ? activePage.strokes : [];
    const items = Array.isArray(activePage.items) ? activePage.items : [];
    if (strokes.length + items.length === 0) return false;
    return !isLockedByOther || canHostUnlock;
  }

  function syncBoardClearConfirmVisibility({ restoreFocus = false, canClear } = {}) {
    const activeZone = shell.getActiveZone();
    const allowClear = typeof canClear === 'boolean' ? canClear : computeBoardCanClear(activeZone);
    if (!allowClear || !boardExpanded) {
      boardClearConfirmOpen = false;
    }
    const confirmVisible = allowClear && boardExpanded && boardClearConfirmOpen;
    const boardDoc = resolveDoc(
      boardClearConfirmWrapEl,
      boardClearEl,
      boardExportEl,
      boardToggleEl,
    );
    boardClearEl?.setAttribute?.('aria-expanded', String(confirmVisible));
    if (boardClearConfirmWrapEl) {
      setElementHidden(boardClearConfirmWrapEl, !confirmVisible, {
        doc: boardDoc,
        candidates: restoreFocus
          ? [boardClearEl, boardExportEl, boardToggleEl]
          : [boardExportEl, boardToggleEl],
        fallback: focusWorld,
      });
    }
    return confirmVisible;
  }

  function setBoardClearConfirmOpen(open, { restoreFocus = false } = {}) {
    const next = Boolean(open);
    if (next && boardPageDeleteConfirmPageId) {
      setBoardPageDeleteConfirmPageId(null, { restoreFocus: false });
    }
    if (next === boardClearConfirmOpen && !restoreFocus) {
      return syncBoardClearConfirmVisibility({ restoreFocus: false });
    }
    boardClearConfirmOpen = next;
    const visible = syncBoardClearConfirmVisibility({ restoreFocus });
    if (visible && restoreFocus) {
      boardClearCancelEl?.focus?.();
    }
    return visible;
  }

  function cancelBoardClearConfirm({ restoreFocus = false } = {}) {
    if (!boardClearConfirmOpen) return false;
    setBoardClearConfirmOpen(false, { restoreFocus });
    return true;
  }

  function resolvePendingDeleteBoardPage(zone, boardOverride = null, isLockedByOtherOverride) {
    if (!zone || !boardExpanded || !boardPageDeleteConfirmPageId) {
      return { page: null, canDelete: false };
    }
    const board = boardOverride ?? getWhiteboard?.(zone.id) ?? createEmptyMeetingWhiteboard();
    const locked =
      typeof isLockedByOtherOverride === 'boolean'
        ? isLockedByOtherOverride
        : getPresenterLockState(zone).isLockedByOther;
    if (locked) return { page: null, canDelete: false };
    const pages = Array.isArray(board?.pages) ? board.pages : [];
    if (pages.length <= 1) return { page: null, canDelete: false };
    const page = pages.find((entry) => entry.id === boardPageDeleteConfirmPageId) ?? null;
    return { page, canDelete: Boolean(page) };
  }

  function syncBoardPageDeleteConfirmVisibility({
    restoreFocus = false,
    zone = shell.getActiveZone(),
    board = null,
    isLockedByOther,
    previousPageIds = boardPageTablist.getOrder(),
    previousConfirmPageId = boardPageDeleteConfirmPageId,
  } = {}) {
    const prevPageId = previousConfirmPageId;
    const { page, canDelete } = resolvePendingDeleteBoardPage(zone, board, isLockedByOther);
    if (!canDelete) {
      boardPageDeleteConfirmPageId = null;
    }
    const confirmVisible = Boolean(canDelete && page);
    if (boardPageDeleteEl) {
      const expanded = String(confirmVisible && activeBoardPageContext.pageId === page.id);
      if (boardPageDeleteEl.getAttribute?.('aria-expanded') !== expanded) {
        boardPageDeleteEl.setAttribute?.('aria-expanded', expanded);
      }
    }
    if (confirmVisible && boardPageDeleteConfirmLabelEl) {
      const promptText = translate('meeting.boardPageDeleteConfirmPrompt', { title: page.title });
      if (boardPageDeleteConfirmLabelEl.textContent !== promptText) {
        boardPageDeleteConfirmLabelEl.textContent = promptText;
      }
    }
    const boardDoc = resolveDoc(
      boardPageDeleteConfirmWrapEl,
      boardPagesTabsEl,
      boardPageDeleteEl,
      boardPageAddEl,
      boardExportEl,
      boardToggleEl,
    );
    if (boardPageDeleteConfirmWrapEl) {
      const prevTabBtn = prevPageId ? boardPageTablist.getButton(prevPageId) : null;
      const adjacentTabBtn =
        !prevTabBtn && prevPageId
          ? (boardPageTablist.findAdjacentButton(previousPageIds, prevPageId) ??
            boardPageTablist.getFirstButton())
          : null;
      const candidates = restoreFocus
        ? [
            boardPageDeleteEl,
            prevTabBtn,
            adjacentTabBtn,
            boardPageAddEl,
            boardExportEl,
            boardToggleEl,
          ]
        : [
            adjacentTabBtn,
            prevTabBtn,
            boardPageTablist.getFirstButton(),
            boardPageAddEl,
            boardExportEl,
            boardToggleEl,
          ];
      setElementHidden(boardPageDeleteConfirmWrapEl, !confirmVisible, {
        doc: boardDoc,
        candidates,
        fallback: focusWorld,
      });
    }
    return confirmVisible;
  }

  function setBoardPageDeleteConfirmPageId(pageId, { restoreFocus = false } = {}) {
    const nextId = typeof pageId === 'string' && pageId ? pageId : null;
    if (nextId && boardClearConfirmOpen) {
      setBoardClearConfirmOpen(false, { restoreFocus: false });
    }
    if (nextId === boardPageDeleteConfirmPageId && !restoreFocus) {
      return syncBoardPageDeleteConfirmVisibility({ restoreFocus: false });
    }
    const prevPageId = boardPageDeleteConfirmPageId;
    boardPageDeleteConfirmPageId = nextId;
    const visible = syncBoardPageDeleteConfirmVisibility({
      restoreFocus,
      previousConfirmPageId: prevPageId,
    });
    if (visible && restoreFocus) {
      boardPageDeleteCancelEl?.focus?.();
    }
    return visible;
  }

  function cancelBoardPageDeleteConfirm({ restoreFocus = false } = {}) {
    if (!boardPageDeleteConfirmPageId) return false;
    setBoardPageDeleteConfirmPageId(null, { restoreFocus });
    return true;
  }

  function getBoardPageDeleteConfirmPageId() {
    return boardPageDeleteConfirmPageId;
  }

  function mapBoardRejectedReasonKey(reason) {
    switch (reason) {
      case 'rate_limited':
        return 'meeting.boardStatusRejectedRateLimited';
      case 'locked':
        return 'meeting.boardStatusRejectedLocked';
      case 'out_of_range':
        return 'meeting.boardStatusRejectedOutOfRange';
      default:
        return 'meeting.boardStatusRejectedInvalid';
    }
  }

  function syncBoardStageGrid(camera) {
    if (!boardStageEl?.style) return;
    const gridStep = Math.max(8, Math.min(96, WHITEBOARD_GRID_BASE_STEP * camera.zoom));
    const stageRect = getBoardStageRect();
    const stageW = stageRect && stageRect.width > 0 ? stageRect.width : 480;
    const stageH = stageRect && stageRect.height > 0 ? stageRect.height : 270;
    const offsetX =
      ((((-camera.centerX * camera.zoom + 0.5) * stageW) % gridStep) + gridStep) % gridStep;
    const offsetY =
      ((((-camera.centerY * camera.zoom + 0.5) * stageH) % gridStep) + gridStep) % gridStep;
    const nextBgSize = `${Math.round(gridStep * 10) / 10}px ${Math.round(gridStep * 10) / 10}px`;
    const nextBgPos = `${Math.round(offsetX * 10) / 10}px ${Math.round(offsetY * 10) / 10}px`;
    if (boardStageEl.style.backgroundSize !== nextBgSize) {
      boardStageEl.style.backgroundSize = nextBgSize;
    }
    if (boardStageEl.style.backgroundPosition !== nextBgPos) {
      boardStageEl.style.backgroundPosition = nextBgPos;
    }
  }

  function renderBoardViewport(
    zone,
    board,
    activePage,
    {
      strokes,
      items,
      camera,
      isLockedByOther,
      canHostUnlock,
      selfId,
      activeTool,
      suppressFocusRestore = false,
    },
  ) {
    syncBoardStageGrid(camera);
    if (boardCanvasEl && boardExpanded) {
      const previewStroke = getWhiteboardPreview?.(zone.id) ?? null;
      const keyboardCursor = isLockedByOther
        ? null
        : (getWhiteboardKeyboardCursor?.(zone.id) ?? null);
      renderBoardCanvas(zone.id, board, previewStroke, {
        rect: getBoardCanvasRect(),
        activePage,
        keyboardCursor,
      });
    }
    if (boardItemsLayerEl && boardExpanded) {
      renderBoardItems(zone, activePage, {
        isLockedByOther,
        canHostDelete: canHostUnlock || Boolean(getIsRoomHost?.()),
        selfId,
        activeTool,
        camera,
        suppressFocusRestore,
      });
    }
    if (boardCursorsLayerEl) {
      const stageRect = getBoardStageRect() ?? getBoardCanvasRect();
      const remoteCursors = boardExpanded ? (getWhiteboardRemoteCursors?.(zone.id) ?? []) : [];
      renderWhiteboardCursorsLayer(boardCursorsLayerEl, remoteCursors, {
        camera,
        activePageId: activePage.id,
        width: stageRect?.width ?? 0,
        height: stageRect?.height ?? 0,
        visible: boardExpanded && Boolean(isWhiteboardCursorsVisible?.()),
        nowMs: nowFn(),
        doc: resolveDoc(boardCursorsLayerEl, boardStageEl, boardBodyEl),
      });
    }
    if (boardMinimapCanvasEl && boardExpanded) {
      renderWhiteboardMinimap(boardMinimapCanvasEl, strokes, items, camera, {
        zoneId: zone.id,
        pageId: activePage.id,
        revision: board?.revision ?? null,
        doc: resolveDoc(boardMinimapCanvasEl, boardCanvasEl, boardBodyEl),
      });
    }
  }

  function renderBoardCamera(zone, { suppressFocusRestore = false } = {}) {
    if (!zone) return null;
    const board = getWhiteboard?.(zone.id) ?? createEmptyMeetingWhiteboard();
    const { isLockedByOther, canHostUnlock } = getPresenterLockState(zone);
    const activePageId = getWhiteboardActivePageId?.(zone.id) ?? board.activePageId;
    const activePage = resolveMeetingWhiteboardPage(board, activePageId);
    const strokes = Array.isArray(activePage.strokes) ? activePage.strokes : [];
    const items = Array.isArray(activePage.items) ? activePage.items : [];
    const camera = clampWhiteboardCamera(getWhiteboardCamera?.(zone.id));
    const boardDoc = resolveDoc(boardBodyEl, boardCanvasEl, boardToggleEl, slideReaderEl);

    const zoomLabel = `${Math.round(camera.zoom * 100)}%`;
    if (boardZoomLabelEl && boardZoomLabelEl.textContent !== zoomLabel) {
      boardZoomLabelEl.textContent = zoomLabel;
    }
    const zoomOutDisabled = camera.zoom <= MEETING_WHITEBOARD_MIN_ZOOM + 0.001;
    if (boardZoomOutEl && Boolean(boardZoomOutEl.disabled) !== zoomOutDisabled) {
      setElementDisabled(boardZoomOutEl, zoomOutDisabled, {
        doc: boardDoc,
        candidates: [boardZoomInEl, boardFitEl, boardToggleEl],
        fallback: focusWorld,
      });
    }
    const zoomInDisabled = camera.zoom >= MEETING_WHITEBOARD_MAX_ZOOM - 0.001;
    if (boardZoomInEl && Boolean(boardZoomInEl.disabled) !== zoomInDisabled) {
      setElementDisabled(boardZoomInEl, zoomInDisabled, {
        doc: boardDoc,
        candidates: [boardZoomOutEl, boardFitEl, boardToggleEl],
        fallback: focusWorld,
      });
    }

    renderBoardViewport(zone, board, activePage, {
      strokes,
      items,
      camera,
      isLockedByOther,
      canHostUnlock,
      selfId: getSelfId?.() ?? null,
      activeTool: getWhiteboardTool?.() ?? 'pen',
      suppressFocusRestore,
    });
    return board;
  }

  function renderBoard(zone, { suppressFocusRestore = false } = {}) {
    onBoardFullSync?.();
    const boardDoc = resolveDoc(
      boardBodyEl,
      boardCanvasEl,
      boardUndoEl,
      boardRedoEl,
      boardClearEl,
      boardClearConfirmWrapEl,
      boardExportEl,
      boardToggleEl,
    );
    const toolEntries = getBoardToolEntries();
    if (!zone) {
      boardClearConfirmOpen = false;
      syncBoardClearConfirmVisibility({ restoreFocus: false, canClear: false });
      boardPageDeleteConfirmPageId = null;
      syncBoardPageDeleteConfirmVisibility({ restoreFocus: false, zone: null });
      if (boardSummaryEl) {
        boardSummaryEl.textContent = translate('meeting.boardSummaryEmpty');
        if (boardSummaryEl.dataset) boardSummaryEl.dataset.state = 'empty';
      }
      if (boardToggleEl?.dataset) {
        boardToggleEl.dataset.boardState = 'empty';
      }
      if (boardLockNoticeEl) {
        boardLockNoticeEl.hidden = true;
        boardLockNoticeEl.textContent = '';
      }
      if (boardStatusEl) {
        boardStatusEl.textContent = translate('meeting.boardStatusEmpty');
        if (boardStatusEl.dataset) boardStatusEl.dataset.state = 'synced';
      }
      if (boardCanvasEl?.dataset) {
        boardCanvasEl.dataset.locked = 'true';
      }
      for (const { el } of toolEntries) {
        setElementDisabled(el, true, {
          doc: boardDoc,
          candidates: [boardToggleEl],
          fallback: focusWorld,
        });
      }
      setElementDisabled(boardToolImageEl, true, {
        doc: boardDoc,
        candidates: [boardToggleEl],
        fallback: focusWorld,
      });
      if (boardColorSwatchEls) {
        for (const swatch of boardColorSwatchEls) {
          setElementDisabled(swatch, true, {
            doc: boardDoc,
            candidates: [boardToggleEl],
            fallback: focusWorld,
          });
        }
      }
      setElementDisabled(boardAddCenterEl, true, {
        doc: boardDoc,
        candidates: [boardToggleEl],
        fallback: focusWorld,
      });
      setElementDisabled(boardUndoEl, true, {
        doc: boardDoc,
        candidates: [boardToggleEl],
        fallback: focusWorld,
      });
      setElementDisabled(boardRedoEl, true, {
        doc: boardDoc,
        candidates: [boardToggleEl],
        fallback: focusWorld,
      });
      setElementDisabled(boardClearEl, true, {
        doc: boardDoc,
        candidates: [boardToggleEl],
        fallback: focusWorld,
      });
      setElementDisabled(boardExportEl, true, {
        doc: boardDoc,
        candidates: [boardToggleEl],
        fallback: focusWorld,
      });
      setElementDisabled(boardPageAddEl, true, {
        doc: boardDoc,
        candidates: [boardToggleEl],
        fallback: focusWorld,
      });
      setElementDisabled(boardZoomOutEl, true, {
        doc: boardDoc,
        candidates: [boardToggleEl],
        fallback: focusWorld,
      });
      setElementDisabled(boardZoomInEl, true, {
        doc: boardDoc,
        candidates: [boardToggleEl],
        fallback: focusWorld,
      });
      setElementDisabled(boardFitEl, true, {
        doc: boardDoc,
        candidates: [boardToggleEl],
        fallback: focusWorld,
      });
      setElementDisabled(boardFollowEl, true, {
        doc: boardDoc,
        candidates: [boardToggleEl],
        fallback: focusWorld,
      });
      if (boardCursorsToggleEl) {
        boardCursorsToggleEl.setAttribute(
          'aria-pressed',
          String(Boolean(isWhiteboardCursorsVisible?.())),
        );
        setElementDisabled(boardCursorsToggleEl, true, {
          doc: boardDoc,
          candidates: [boardToggleEl],
          fallback: focusWorld,
        });
      }
      if (boardCursorsLayerEl) {
        renderWhiteboardCursorsLayer(boardCursorsLayerEl, [], {
          visible: false,
          doc: boardDoc,
        });
      }
      if (boardPageActionsEl) {
        setElementHidden(boardPageActionsEl, true, {
          doc: boardDoc,
          candidates: [boardToggleEl],
          fallback: focusWorld,
        });
      }
      if (boardPageRenameInputEl) {
        setElementHidden(boardPageRenameInputEl, true, {
          doc: boardDoc,
          candidates: [boardToggleEl],
          fallback: focusWorld,
        });
      }
      if (boardPageDeleteEl) {
        setElementHidden(boardPageDeleteEl, true, {
          doc: boardDoc,
          candidates: [boardToggleEl],
          fallback: focusWorld,
        });
      }
      if (boardPagesTabsEl) {
        clearBoardPageNodes({ doc: boardDoc, restoreFocus: true });
      }
      if (boardItemsLayerEl) {
        const activeBoardEl = boardDoc?.activeElement ?? null;
        const activeInItems = Boolean(
          activeBoardEl &&
            (boardItemsLayerEl === activeBoardEl ||
              (typeof boardItemsLayerEl.contains === 'function' &&
                boardItemsLayerEl.contains(activeBoardEl)) ||
              Array.from(boardItemNodeMap.values()).some(
                (entry) =>
                  entry.el === activeBoardEl ||
                  entry.bodyBtn === activeBoardEl ||
                  entry.editorEl === activeBoardEl ||
                  entry.editBtn === activeBoardEl ||
                  entry.delBtn === activeBoardEl,
              )),
        );
        clearBoardItemNodes();
        if (typeof boardItemsLayerEl.replaceChildren === 'function') {
          boardItemsLayerEl.replaceChildren();
        }
        if (typeof boardImagesLayerEl?.replaceChildren === 'function') {
          boardImagesLayerEl.replaceChildren();
        }
        if (activeInItems) {
          if (
            boardToggleEl &&
            typeof boardToggleEl.focus === 'function' &&
            !boardToggleEl.disabled &&
            !boardToggleEl.hidden
          ) {
            boardToggleEl.focus({ preventScroll: true });
          } else {
            focusWorld?.();
          }
        }
      }
      if (boardCanvasEl) {
        resetBoardRenderCache();
        renderWhiteboardCanvas(boardCanvasEl, []);
      }
      return null;
    }

    const board = getWhiteboard?.(zone.id) ?? createEmptyMeetingWhiteboard();
    const pages =
      Array.isArray(board.pages) && board.pages.length > 0
        ? board.pages
        : [resolveMeetingWhiteboardPage(board)];
    const { lock, isLockedByOther, canHostUnlock } = getPresenterLockState(zone);
    const activePageId = getWhiteboardActivePageId?.(zone.id) ?? board.activePageId;
    const activePage = resolveMeetingWhiteboardPage(board, activePageId);
    const strokes = Array.isArray(activePage.strokes) ? activePage.strokes : [];
    const items = Array.isArray(activePage.items) ? activePage.items : [];
    const selfId = getSelfId?.() ?? null;
    const totalCount = strokes.length + items.length;
    const anyPageHasContent = pages.some(
      (page) =>
        (Array.isArray(page.strokes) && page.strokes.length > 0) ||
        (Array.isArray(page.items) && page.items.length > 0),
    );
    const hasContent = totalCount > 0;
    const hasOwnContent = Boolean(
      selfId &&
        (strokes.some((stroke) => stroke.authorId === selfId) ||
          items.some((item) => item.authorId === selfId)),
    );
    const historyState = getWhiteboardHistoryState?.(zone.id, activePage.id) ?? null;
    const canUndo =
      typeof historyState?.canUndo === 'boolean' ? historyState.canUndo : hasOwnContent;
    const canRedo = Boolean(historyState?.canRedo);
    const canClear = hasContent && (!isLockedByOther || canHostUnlock);
    const activeTool = getWhiteboardTool?.() ?? 'pen';
    const activeColor = getWhiteboardColor?.() ?? MEETING_WHITEBOARD_DEFAULT_COLOR;

    if (boardSummaryEl) {
      boardSummaryEl.textContent = anyPageHasContent
        ? translate('meeting.boardSummaryPresent')
        : translate('meeting.boardSummaryEmpty');
      if (boardSummaryEl.dataset) {
        boardSummaryEl.dataset.state = anyPageHasContent ? 'present' : 'empty';
      }
    }
    if (boardToggleEl?.dataset) {
      boardToggleEl.dataset.boardState = anyPageHasContent ? 'present' : 'empty';
    }

    if (boardLockNoticeEl) {
      if (isLockedByOther) {
        boardLockNoticeEl.hidden = false;
        boardLockNoticeEl.textContent = translate(
          canHostUnlock ? 'meeting.boardLockedHostNotice' : 'meeting.boardLockedNotice',
          { name: lock?.presenterName || '' },
        );
      } else {
        boardLockNoticeEl.hidden = true;
        boardLockNoticeEl.textContent = '';
      }
    }

    if (boardCanvasEl?.dataset) {
      boardCanvasEl.dataset.locked = String(isLockedByOther);
      boardCanvasEl.dataset.tool = activeTool;
      boardCanvasEl.dataset.panning = getWhiteboardPanState?.() ?? 'none';
    }

    for (const { id, el } of toolEntries) {
      if (!el) continue;
      el.setAttribute('aria-pressed', String(activeTool === id));
      const toolDisabled = id === 'hand' ? false : isLockedByOther;
      setElementDisabled(el, toolDisabled, {
        doc: boardDoc,
        candidates: [boardToolHandEl, boardExportEl, boardToggleEl],
        fallback: focusWorld,
      });
    }
    if (boardToolImageEl) {
      setElementDisabled(boardToolImageEl, isLockedByOther, {
        doc: boardDoc,
        candidates: [boardToolHandEl, boardExportEl, boardToggleEl],
        fallback: focusWorld,
      });
    }
    if (boardColorSwatchEls) {
      for (const swatch of boardColorSwatchEls) {
        const swatchColor = swatch?.dataset?.boardColor?.toLowerCase?.() ?? '';
        swatch.setAttribute('aria-pressed', String(swatchColor === activeColor.toLowerCase()));
        setElementDisabled(swatch, isLockedByOther, {
          doc: boardDoc,
          candidates: [boardExportEl, boardToggleEl],
          fallback: focusWorld,
        });
      }
    }
    setElementDisabled(boardAddCenterEl, isLockedByOther, {
      doc: boardDoc,
      candidates: [boardExportEl, boardToggleEl],
      fallback: focusWorld,
    });
    setElementDisabled(boardUndoEl, isLockedByOther || !canUndo, {
      doc: boardDoc,
      candidates: [boardRedoEl, boardClearEl, boardExportEl, boardToggleEl],
      fallback: focusWorld,
    });
    setElementDisabled(boardRedoEl, isLockedByOther || !canRedo, {
      doc: boardDoc,
      candidates: [boardUndoEl, boardClearEl, boardExportEl, boardToggleEl],
      fallback: focusWorld,
    });
    setElementDisabled(boardClearEl, !canClear, {
      doc: boardDoc,
      candidates: [boardExportEl, boardToggleEl],
      fallback: focusWorld,
    });
    syncBoardClearConfirmVisibility({ restoreFocus: false, canClear });
    setElementDisabled(boardExportEl, false, {
      doc: boardDoc,
      candidates: [boardToggleEl],
      fallback: focusWorld,
    });

    renderBoardPages(zone, board, activePage, {
      isLockedByOther,
      presenterLock: lock,
      suppressFocusRestore,
    });

    const followState = getWhiteboardFollowState?.(zone.id) ?? {
      following: false,
      presenterName: '',
      hasPresenter: false,
      isSelfPresenter: false,
    };
    const canFollow = Boolean(followState.hasPresenter && !followState.isSelfPresenter);
    const isFollowing = Boolean(canFollow && followState.following);

    if (boardStatusEl) {
      const pendingStrokes = getWhiteboardPendingStrokes?.(zone.id) ?? [];
      const syncStatus = getWhiteboardSyncStatus?.(zone.id) ?? null;
      if (pendingStrokes.length > 0) {
        boardStatusEl.textContent =
          pendingStrokes.length === 1
            ? translate('meeting.boardStatusPendingSingle')
            : translate('meeting.boardStatusPendingCount', { count: pendingStrokes.length });
        if (boardStatusEl.dataset) boardStatusEl.dataset.state = 'pending';
      } else if (syncStatus?.state === 'offline') {
        boardStatusEl.textContent = translate('meeting.boardStatusOffline');
        if (boardStatusEl.dataset) boardStatusEl.dataset.state = 'offline';
      } else if (syncStatus?.state === 'rejected') {
        boardStatusEl.textContent = translate(mapBoardRejectedReasonKey(syncStatus.reason));
        if (boardStatusEl.dataset) boardStatusEl.dataset.state = 'rejected';
      } else {
        let baseStatus;
        if (totalCount === 0) {
          baseStatus = translate('meeting.boardStatusEmpty');
        } else if (items.length === 0) {
          baseStatus =
            strokes.length === 1
              ? translate('meeting.boardStatusSingle')
              : translate('meeting.boardStatusCount', { count: strokes.length });
        } else {
          baseStatus =
            totalCount === 1
              ? translate('meeting.boardStatusItemsSingle')
              : translate('meeting.boardStatusItemsCount', { count: totalCount });
        }
        boardStatusEl.textContent =
          isFollowing && followState.presenterName
            ? `${baseStatus} · ${translate('meeting.boardStatusFollowing', {
                name: followState.presenterName,
                page: activePage.title,
              })}`
            : baseStatus;
        if (boardStatusEl.dataset) boardStatusEl.dataset.state = 'synced';
      }
    }

    const camera = clampWhiteboardCamera(getWhiteboardCamera?.(zone.id));
    if (boardZoomLabelEl) {
      boardZoomLabelEl.textContent = `${Math.round(camera.zoom * 100)}%`;
    }
    setElementDisabled(boardZoomOutEl, camera.zoom <= MEETING_WHITEBOARD_MIN_ZOOM + 0.001, {
      doc: boardDoc,
      candidates: [boardZoomInEl, boardFitEl, boardToggleEl],
      fallback: focusWorld,
    });
    setElementDisabled(boardZoomInEl, camera.zoom >= MEETING_WHITEBOARD_MAX_ZOOM - 0.001, {
      doc: boardDoc,
      candidates: [boardZoomOutEl, boardFitEl, boardToggleEl],
      fallback: focusWorld,
    });
    setElementDisabled(boardFitEl, false, {
      doc: boardDoc,
      candidates: [boardToggleEl],
      fallback: focusWorld,
    });
    if (boardFollowEl) {
      boardFollowEl.setAttribute('aria-pressed', String(isFollowing));
      if (!followState.hasPresenter) {
        boardFollowEl.textContent = translate('meeting.boardFollowNoPresenter');
      } else if (followState.isSelfPresenter) {
        boardFollowEl.textContent = translate('meeting.boardFollowPresenting');
      } else if (isFollowing) {
        boardFollowEl.textContent = followState.presenterName
          ? translate('meeting.boardFollowing', { name: followState.presenterName })
          : translate('meeting.boardFollowingGeneric');
      } else {
        boardFollowEl.textContent = followState.presenterName
          ? translate('meeting.boardFollowPresenter', { name: followState.presenterName })
          : translate('meeting.boardFollow');
      }
      setElementDisabled(boardFollowEl, !canFollow, {
        doc: boardDoc,
        candidates: [boardFitEl, boardToggleEl],
        fallback: focusWorld,
      });
    }
    if (boardCursorsToggleEl) {
      boardCursorsToggleEl.setAttribute(
        'aria-pressed',
        String(Boolean(isWhiteboardCursorsVisible?.())),
      );
      setElementDisabled(boardCursorsToggleEl, false, {
        doc: boardDoc,
        candidates: [boardFitEl, boardToggleEl],
        fallback: focusWorld,
      });
    }
    renderBoardViewport(zone, board, activePage, {
      strokes,
      items,
      camera,
      isLockedByOther,
      canHostUnlock,
      selfId,
      activeTool,
      suppressFocusRestore,
    });
    return board;
  }

  function renderPointer(zone) {
    const pointerDoc = resolveDoc(slidePointerToggleEl, slideBodyEl, slideToggleEl);
    if (!zone) {
      if (slidePointerToggleEl) {
        if (slidePointerToggleEl.getAttribute?.('aria-pressed') !== 'false') {
          slidePointerToggleEl.setAttribute('aria-pressed', 'false');
        }
        if (Boolean(slidePointerToggleEl.disabled) !== true) {
          setElementDisabled(slidePointerToggleEl, true, {
            doc: pointerDoc,
            candidates: [slideToggleEl],
            fallback: focusWorld,
          });
        }
      }
      if (slideBodyEl?.dataset && slideBodyEl.dataset.pointerActive !== 'false') {
        slideBodyEl.dataset.pointerActive = 'false';
      }
      if (slidePointerOverlayEl) {
        if (Boolean(slidePointerOverlayEl.hidden) !== true) {
          slidePointerOverlayEl.hidden = true;
        }
        if (slidePointerOverlayEl.style?.height) {
          slidePointerOverlayEl.style.height = '';
        }
      }
      return null;
    }

    const { isLockedByOther } = getPresenterLockState(zone);
    const localEnabled = !isLockedByOther && Boolean(isLocalPointerEnabled?.());
    const localEnabledStr = String(localEnabled);
    if (slidePointerToggleEl) {
      if (slidePointerToggleEl.getAttribute?.('aria-pressed') !== localEnabledStr) {
        slidePointerToggleEl.setAttribute('aria-pressed', localEnabledStr);
      }
      if (Boolean(slidePointerToggleEl.disabled) !== isLockedByOther) {
        setElementDisabled(slidePointerToggleEl, isLockedByOther, {
          doc: pointerDoc,
          candidates: [slideDeckUploadEl, slideToggleEl],
          fallback: focusWorld,
        });
      }
    }
    if (slideBodyEl?.dataset && slideBodyEl.dataset.pointerActive !== localEnabledStr) {
      slideBodyEl.dataset.pointerActive = localEnabledStr;
    }

    const pointer = getPointer?.(zone.id) ?? null;
    if (slidePointerOverlayEl) {
      if (!pointer) {
        if (Boolean(slidePointerOverlayEl.hidden) !== true) {
          slidePointerOverlayEl.hidden = true;
        }
        if (slidePointerOverlayEl.style?.height) {
          slidePointerOverlayEl.style.height = '';
        }
      } else {
        if (Boolean(slidePointerOverlayEl.hidden) !== false) {
          slidePointerOverlayEl.hidden = false;
        }
        const rect = getSlideBodyRect();
        if (rect) {
          const contentHeight = getSlideBodyContentHeight(rect);
          if (slidePointerOverlayEl.style) {
            const nextOverlayHeight = contentHeight > rect.height ? `${contentHeight}px` : '';
            if ((slidePointerOverlayEl.style.height || '') !== nextOverlayHeight) {
              slidePointerOverlayEl.style.height = nextOverlayHeight;
            }
          }
          if (slidePointerCursorEl?.style) {
            const xPx = Number((pointer.x * rect.width).toFixed(2));
            const yPx = Number((pointer.y * contentHeight).toFixed(2));
            const nextTransform = `translate3d(${xPx}px, ${yPx}px, 0) translate(-6px, -6px)`;
            if (slidePointerCursorEl.style.transform !== nextTransform) {
              slidePointerCursorEl.style.transform = nextTransform;
            }
          }
        }
        if (slidePointerLabelEl) {
          const nextLabel = pointer.presenterName || '';
          if (slidePointerLabelEl.textContent !== nextLabel) {
            slidePointerLabelEl.textContent = nextLabel;
          }
          const nextLabelHidden = !pointer.presenterName;
          if (Boolean(slidePointerLabelEl.hidden) !== nextLabelHidden) {
            slidePointerLabelEl.hidden = nextLabelHidden;
          }
        }
      }
    }
    return pointer;
  }

  function clearSlideBullets() {
    if (!slideBulletsEl) return;
    if (typeof slideBulletsEl.replaceChildren === 'function') {
      slideBulletsEl.replaceChildren();
    } else if (Array.isArray(slideBulletsEl.children)) {
      slideBulletsEl.children.length = 0;
    } else {
      slideBulletsEl.textContent = '';
    }
  }

  function renderSlideBullets(bullets) {
    if (!slideBulletsEl) return;
    const items = Array.isArray(bullets)
      ? bullets.map((line) => String(line ?? '').trim()).filter(Boolean)
      : [];
    const doc = slideBulletsEl.ownerDocument ?? (typeof document !== 'undefined' ? document : null);
    if (doc && typeof doc.createElement === 'function') {
      const nodes = items.map((line) => {
        const li = doc.createElement('li');
        li.textContent = line;
        return li;
      });
      if (typeof slideBulletsEl.replaceChildren === 'function') {
        slideBulletsEl.replaceChildren(...nodes);
      } else {
        clearSlideBullets();
        for (const node of nodes) {
          slideBulletsEl.appendChild?.(node);
        }
      }
      return;
    }
    slideBulletsEl.textContent = items.join('\n');
  }

  function syncSlideAltEditor(zone, slideOverride = null) {
    const slideDoc = resolveDoc(
      slideAltFormEl,
      slideAltInputEl,
      slideAltSaveEl,
      slideDeckToggleEl,
      slideToggleEl,
      slideBodyEl,
    );
    const focusOptions = {
      doc: slideDoc,
      candidates: [slideDeckToggleEl, slideToggleEl, slideBodyEl],
      fallback: focusWorld,
    };
    const slide = zone ? (slideOverride ?? getSlide?.(zone.id) ?? null) : null;
    const isCustomImageSlide = Boolean(
      zone &&
        slide?.isCustomDeck &&
        slide.kind === 'image' &&
        typeof slide.url === 'string' &&
        slide.url,
    );
    const isLockedByOther = zone ? getPresenterLockState(zone).isLockedByOther : false;
    const canEditAlt = isCustomImageSlide && !isLockedByOther;

    if (!canEditAlt) {
      setElementHidden(slideAltFormEl, true, focusOptions);
      setElementDisabled(slideAltInputEl, true, focusOptions);
      setElementDisabled(slideAltSaveEl, true, focusOptions);
      if (!isCustomImageSlide) {
        altEditorSlideKey = null;
        if (slideAltInputEl) slideAltInputEl.value = '';
      }
      return;
    }

    if (slideAltFormEl) slideAltFormEl.hidden = false;
    setElementDisabled(slideAltInputEl, false, focusOptions);
    setElementDisabled(slideAltSaveEl, false, focusOptions);

    const nextSlideKey = `${zone.id}:${slide.url}:${Number.isInteger(slide.index) ? slide.index : ''}`;
    const isAltInputFocused = Boolean(
      slideAltInputEl && slideDoc?.activeElement && slideDoc.activeElement === slideAltInputEl,
    );
    if (slideAltInputEl && (nextSlideKey !== altEditorSlideKey || !isAltInputFocused)) {
      slideAltInputEl.value = typeof slide.alt === 'string' ? slide.alt : '';
      altEditorSlideKey = nextSlideKey;
    }
  }

  function formatDeckAttribution(slide) {
    if (!slide?.isCustomDeck) return '';
    const title = typeof slide.deckTitle === 'string' ? slide.deckTitle.trim() : '';
    const uploader =
      typeof slide.deckUpdatedByName === 'string' ? slide.deckUpdatedByName.trim() : '';
    if (title && uploader) {
      return translate('meeting.deckAttributionBy', { title, name: uploader });
    }
    if (title) return title;
    if (uploader) {
      return translate('meeting.deckAttributionBy', {
        title: slide.title || '',
        name: uploader,
      });
    }
    return '';
  }

  function syncDeckResetConfirmVisibility({ restoreFocus = false } = {}) {
    const activeZone = shell.getActiveZone();
    const { isLockedByOther, canHostUnlock } = activeZone
      ? getPresenterLockState(activeZone)
      : { isLockedByOther: false, canHostUnlock: false };
    const activeSlide = activeZone ? (getSlide?.(activeZone.id) ?? null) : null;
    const isCustomDeck = Boolean(activeSlide?.isCustomDeck);
    const canReset = Boolean(activeZone) && isCustomDeck && (!isLockedByOther || canHostUnlock);
    if (!canReset) {
      deckResetConfirmOpen = false;
    }
    const confirmVisible = canReset && deckResetConfirmOpen;
    const slideDoc = resolveDoc(
      slideDeckResetConfirmWrapEl,
      slideDeckResetEl,
      slideDeckUploadEl,
      slideDeckToggleEl,
      slideToggleEl,
    );
    if (slideDeckResetEl) {
      setElementHidden(slideDeckResetEl, !canReset || confirmVisible, {
        doc: slideDoc,
        candidates: confirmVisible
          ? [slideDeckResetCancelEl, slideDeckResetConfirmEl, slideDeckUploadEl, slideDeckToggleEl]
          : [slideDeckUploadEl, slideDeckToggleEl, slideToggleEl, slideBodyEl],
        fallback: focusWorld,
      });
      slideDeckResetEl.disabled = !canReset;
    }
    if (slideDeckResetConfirmWrapEl) {
      setElementHidden(slideDeckResetConfirmWrapEl, !confirmVisible, {
        doc: slideDoc,
        candidates: restoreFocus
          ? [slideDeckResetEl, slideDeckUploadEl, slideDeckToggleEl, slideToggleEl]
          : [slideDeckUploadEl, slideDeckToggleEl, slideToggleEl, slideBodyEl],
        fallback: focusWorld,
      });
    }
    return confirmVisible;
  }

  function setDeckResetConfirmOpen(open, { restoreFocus = false } = {}) {
    const next = Boolean(open);
    if (next === deckResetConfirmOpen && !restoreFocus) {
      return syncDeckResetConfirmVisibility({ restoreFocus: false });
    }
    deckResetConfirmOpen = next;
    const visible = syncDeckResetConfirmVisibility({ restoreFocus });
    if (visible && restoreFocus) {
      slideDeckResetCancelEl?.focus?.();
    }
    return visible;
  }

  function setDeckPanelOpen(open, { restoreFocus = false } = {}) {
    const next = Boolean(open);
    if (!next && deckResetConfirmOpen) {
      deckResetConfirmOpen = false;
    }
    deckPanelOpen = next;
    slideDeckToggleEl?.setAttribute?.('aria-expanded', String(deckPanelOpen));
    setElementHidden(slideDeckPanelEl, !deckPanelOpen, {
      doc: resolveDoc(slideDeckPanelEl, slideDeckToggleEl, slideToggleEl, slideBodyEl),
      candidates: restoreFocus
        ? [slideDeckToggleEl, slideToggleEl, slideBodyEl]
        : [slideToggleEl, slideBodyEl],
      fallback: focusWorld,
    });
    syncDeckResetConfirmVisibility({ restoreFocus: false });
    syncMeetingDrawerState();
    return deckPanelOpen;
  }

  function toggleDeckPanel() {
    const activeZone = shell.getActiveZone();
    if (!activeZone) return setDeckPanelOpen(false);
    if (!deckPanelOpen) {
      const { isLockedByOther, canHostUnlock } = getPresenterLockState(activeZone);
      const activeSlide = getSlide?.(activeZone.id) ?? null;
      const canManageDeck =
        !isLockedByOther || (canHostUnlock && Boolean(activeSlide?.isCustomDeck));
      if (!canManageDeck) return false;
    }
    return setDeckPanelOpen(!deckPanelOpen, { restoreFocus: deckPanelOpen });
  }

  function cancelDeckResetConfirm({ restoreFocus = false } = {}) {
    if (!deckResetConfirmOpen) return false;
    setDeckResetConfirmOpen(false, { restoreFocus });
    return true;
  }

  function handleEscape() {
    if (getScreenAnnotationMode?.() && getScreenAnnotationMode() !== 'off') {
      onResetScreenAnnotationMode?.({ emitHide: true, sync: true });
      return true;
    }
    if (boardPageDeleteConfirmPageId) {
      setBoardPageDeleteConfirmPageId(null, { restoreFocus: true });
      return true;
    }
    if (boardClearConfirmOpen) {
      setBoardClearConfirmOpen(false, { restoreFocus: true });
      return true;
    }
    if (deckResetConfirmOpen) {
      setDeckResetConfirmOpen(false, { restoreFocus: true });
      return true;
    }
    if (isPdfPageCapOpen?.()) {
      onCancelPdfPageCap?.();
      return true;
    }
    if (deckPanelOpen) {
      setDeckPanelOpen(false, { restoreFocus: true });
      return true;
    }
    return false;
  }

  function renderSlidePresenter(zone, slideOverride = null) {
    const slideDoc = resolveDoc(
      slideLockToggleEl,
      slideDeckToggleEl,
      slidePrevEl,
      slideNextEl,
      slideToggleEl,
    );
    const uploadInFlight = Boolean(isDeckUploadInFlight?.());
    if (!zone) {
      if (slidePresenterInlineEl?.dataset) {
        slidePresenterInlineEl.dataset.presenterState = 'none';
      }
      if (slidePresenterBadgeEl) {
        slidePresenterBadgeEl.hidden = true;
        slidePresenterBadgeEl.textContent = '';
        if (slidePresenterBadgeEl.dataset) delete slidePresenterBadgeEl.dataset.state;
      }
      if (slideLockToggleEl) {
        setElementHidden(slideLockToggleEl, true, {
          doc: slideDoc,
          candidates: [slideToggleEl, slideBodyEl],
          fallback: focusWorld,
        });
        slideLockToggleEl.disabled = false;
        slideLockToggleEl.setAttribute('aria-pressed', 'false');
      }
      if (deckPanelOpen || deckResetConfirmOpen) {
        setDeckPanelOpen(false);
      }
      if (slideDeckToggleEl) {
        setElementHidden(slideDeckToggleEl, true, {
          doc: slideDoc,
          candidates: [slideToggleEl, slideBodyEl],
          fallback: focusWorld,
        });
        slideDeckToggleEl.disabled = false;
        slideDeckToggleEl.setAttribute('aria-expanded', 'false');
      }
      if (slidePrevEl) slidePrevEl.disabled = false;
      if (slideNextEl) slideNextEl.disabled = false;
      if (slideDeckUploadEl) {
        slideDeckUploadEl.hidden = false;
        setElementDisabled(slideDeckUploadEl, uploadInFlight, {
          doc: slideDoc,
          candidates: [slideToggleEl, slideBodyEl],
          fallback: focusWorld,
        });
        slideDeckUploadEl.textContent = translate(
          uploadInFlight ? 'meeting.deckUploading' : 'meeting.deckUpload',
        );
      }
      if (slideDeckResetEl) {
        slideDeckResetEl.hidden = true;
        slideDeckResetEl.disabled = false;
      }
      if (slideDeckResetConfirmWrapEl) {
        slideDeckResetConfirmWrapEl.hidden = true;
      }
      syncSlideAltEditor(null);
      return;
    }
    const { lock, isSelfPresenter, isLockedByOther, canHostUnlock } = getPresenterLockState(zone);
    if (slidePresenterInlineEl?.dataset) {
      slidePresenterInlineEl.dataset.presenterState = isSelfPresenter
        ? 'self'
        : isLockedByOther
          ? 'other'
          : 'none';
    }
    if (slidePresenterBadgeEl) {
      if (isSelfPresenter) {
        slidePresenterBadgeEl.hidden = false;
        slidePresenterBadgeEl.textContent = translate('meeting.presenterSelf');
        if (slidePresenterBadgeEl.dataset) slidePresenterBadgeEl.dataset.state = 'self';
      } else if (isLockedByOther) {
        slidePresenterBadgeEl.hidden = false;
        slidePresenterBadgeEl.textContent = translate('meeting.presenterLockedBy', {
          name: lock.presenterName || '',
        });
        if (slidePresenterBadgeEl.dataset) slidePresenterBadgeEl.dataset.state = 'other';
      } else {
        slidePresenterBadgeEl.hidden = true;
        slidePresenterBadgeEl.textContent = '';
        if (slidePresenterBadgeEl.dataset) delete slidePresenterBadgeEl.dataset.state;
      }
    }
    if (slideLockToggleEl) {
      if (isLockedByOther && !canHostUnlock) {
        setElementHidden(slideLockToggleEl, true, {
          doc: slideDoc,
          candidates: [slideToggleEl, slideBodyEl],
          fallback: focusWorld,
        });
        setElementDisabled(slideLockToggleEl, true, {
          doc: slideDoc,
          candidates: [slideToggleEl, slideBodyEl],
          fallback: focusWorld,
        });
        slideLockToggleEl.setAttribute('aria-pressed', 'false');
      } else {
        const canRelease = isSelfPresenter || canHostUnlock;
        const label = canRelease
          ? translate('meeting.releasePresenter')
          : translate('meeting.claimPresenter');
        const ariaLabel = canRelease
          ? translate('meeting.releasePresenterAria')
          : translate('meeting.claimPresenterAria');
        slideLockToggleEl.hidden = false;
        slideLockToggleEl.disabled = false;
        slideLockToggleEl.textContent = label;
        slideLockToggleEl.setAttribute('aria-pressed', String(canRelease));
        slideLockToggleEl.setAttribute('aria-label', ariaLabel);
      }
    }
    setElementDisabled(slidePrevEl, isLockedByOther, {
      doc: slideDoc,
      candidates: [slideToggleEl, slideBodyEl],
      fallback: focusWorld,
    });
    setElementDisabled(slideNextEl, isLockedByOther, {
      doc: slideDoc,
      candidates: [slideToggleEl, slideBodyEl],
      fallback: focusWorld,
    });
    const activeSlide = slideOverride ?? getSlide?.(zone.id) ?? null;
    const isCustomDeck = Boolean(activeSlide?.isCustomDeck);
    const canUpload = !isLockedByOther;
    const canReset = isCustomDeck && (!isLockedByOther || canHostUnlock);
    const canManageDeck = canUpload || canReset;
    if (!canManageDeck && (deckPanelOpen || deckResetConfirmOpen)) {
      setDeckPanelOpen(false);
    }
    if (slideDeckToggleEl) {
      setElementHidden(slideDeckToggleEl, !canManageDeck, {
        doc: slideDoc,
        candidates: [slideToggleEl, slideBodyEl],
        fallback: focusWorld,
      });
      slideDeckToggleEl.disabled = !canManageDeck;
      slideDeckToggleEl.setAttribute('aria-expanded', String(canManageDeck && deckPanelOpen));
    }
    if (slideDeckUploadEl) {
      slideDeckUploadEl.textContent = translate(
        uploadInFlight ? 'meeting.deckUploading' : 'meeting.deckUpload',
      );
      setElementHidden(slideDeckUploadEl, !canUpload, {
        doc: slideDoc,
        candidates: [slideDeckResetEl, slideDeckToggleEl, slideToggleEl, slideBodyEl],
        fallback: focusWorld,
      });
      setElementDisabled(slideDeckUploadEl, !canUpload || uploadInFlight, {
        doc: slideDoc,
        candidates: [slideDeckResetEl, slideDeckToggleEl, slideToggleEl, slideBodyEl],
        fallback: focusWorld,
      });
    }
    syncDeckResetConfirmVisibility();
    syncSlideAltEditor(zone, slideOverride);
  }

  function clearSlideImageSubscription() {
    unsubscribeSlideImage?.();
    unsubscribeSlideImage = null;
    activeSlideImageUrl = null;
    activeSlideImageAlt = '';
    lastAnnouncedSlideImageState = null;
  }

  function applySlideImageState(status, url, alt, { announce = false } = {}) {
    const imageDoc = resolveDoc(slideImageWrapEl, slideImageRetryEl, slideToggleEl, slideBodyEl);
    if (slideImageWrapEl?.dataset) {
      slideImageWrapEl.dataset.imageState = status;
    }
    if (status === 'loaded' || status === 'idle') {
      if (slideImageLoadingEl) slideImageLoadingEl.hidden = true;
      if (slideImageErrorEl) {
        setElementHidden(slideImageErrorEl, true, {
          doc: imageDoc,
          candidates: [slideToggleEl, slideBodyEl],
          fallback: focusWorld,
        });
      }
      if (slideImageEl) {
        if (url) {
          slideImageEl.src = url;
          slideImageEl.alt = alt;
          slideImageEl.hidden = false;
        } else {
          slideImageEl.hidden = true;
          slideImageEl.alt = '';
          slideImageEl.removeAttribute?.('src');
        }
      }
      if (announce && status === 'loaded') {
        announcer?.announcePolite?.(translate('meeting.slideImageLoadedAnnounce'), {
          dedupeKey: MEETING_SLIDE_IMAGE_ANNOUNCE_KEY,
          forceRepeat: true,
        });
      }
      return;
    }
    if (status === 'error') {
      if (slideImageEl) {
        slideImageEl.hidden = true;
        slideImageEl.alt = '';
        slideImageEl.removeAttribute?.('src');
      }
      if (slideImageLoadingEl) slideImageLoadingEl.hidden = true;
      if (slideImageErrorEl) slideImageErrorEl.hidden = false;
      if (announce) {
        announcer?.announcePolite?.(translate('meeting.slideImageErrorAnnounce'), {
          dedupeKey: MEETING_SLIDE_IMAGE_ANNOUNCE_KEY,
          forceRepeat: true,
        });
      }
      return;
    }
    if (slideImageEl) {
      slideImageEl.hidden = true;
      slideImageEl.alt = '';
      slideImageEl.removeAttribute?.('src');
    }
    if (slideImageErrorEl) {
      setElementHidden(slideImageErrorEl, true, {
        doc: imageDoc,
        candidates: [slideToggleEl, slideBodyEl],
        fallback: focusWorld,
      });
    }
    if (slideImageLoadingEl) slideImageLoadingEl.hidden = false;
    if (announce) {
      announcer?.announcePolite?.(translate('meeting.slideImageLoadingAnnounce'), {
        dedupeKey: MEETING_SLIDE_IMAGE_ANNOUNCE_KEY,
        forceRepeat: true,
      });
    }
  }

  function resetSlideImageElements() {
    clearSlideImageSubscription();
    if (slideImageWrapEl) {
      slideImageWrapEl.hidden = true;
      if (slideImageWrapEl.dataset) slideImageWrapEl.dataset.imageState = 'idle';
    }
    if (slideImageLoadingEl) slideImageLoadingEl.hidden = true;
    if (slideImageErrorEl) {
      setElementHidden(slideImageErrorEl, true, {
        doc: resolveDoc(slideImageErrorEl, slideImageRetryEl, slideToggleEl, slideBodyEl),
        candidates: [slideToggleEl, slideBodyEl],
        fallback: focusWorld,
      });
    }
    if (slideImageEl) {
      slideImageEl.hidden = true;
      slideImageEl.alt = '';
      slideImageEl.removeAttribute?.('src');
    }
  }

  function retrySlideImage() {
    if (!activeSlideImageUrl || !activeSlideImageLoader?.retry) return null;
    return activeSlideImageLoader.retry(activeSlideImageUrl);
  }

  function renderSlide(zone, slideOverride = null) {
    if (!slideReaderEl) return null;
    const nextZoneId = zone?.id ?? null;
    if (nextZoneId !== lastDeckZoneId) {
      lastDeckZoneId = nextZoneId;
      if (deckPanelOpen || deckResetConfirmOpen) {
        setDeckPanelOpen(false);
      }
    }
    if (!zone) {
      setElementHidden(slideReaderEl, true, {
        doc: resolveDoc(slideReaderEl),
        candidates: [],
        fallback: focusWorld,
      });
      if (slideReaderEl.dataset) delete slideReaderEl.dataset.spotId;
      setSlideExpanded(false);
      if (slideCounterEl) slideCounterEl.textContent = '';
      if (slideSummaryTitleEl) slideSummaryTitleEl.textContent = '';
      if (slideTitleEl) slideTitleEl.textContent = '';
      if (slideSubtitleEl) {
        slideSubtitleEl.textContent = '';
        slideSubtitleEl.hidden = true;
      }
      resetSlideImageElements();
      if (slideDeckAttributionEl) {
        slideDeckAttributionEl.textContent = '';
        slideDeckAttributionEl.hidden = true;
      }
      if (slideDeckPanelMetaEl) {
        slideDeckPanelMetaEl.textContent = translate('meeting.deckDefaultAttribution');
      }
      if (slideDeckErrorEl) {
        setFieldErrorState({
          input: slideDeckUploadEl,
          errorEl: slideDeckErrorEl,
          message: null,
          announcer,
          dedupeKey: MEETING_DECK_ANNOUNCE_KEY,
          announce: false,
        });
      }
      clearSlideBullets();
      if (slideFooterEl) slideFooterEl.textContent = '';
      renderSlidePresenter(null);
      return null;
    }
    const slide = slideOverride ?? getSlide?.(zone.id) ?? null;
    if (!slide) {
      setElementHidden(slideReaderEl, true, {
        doc: resolveDoc(slideReaderEl),
        candidates: [],
        fallback: focusWorld,
      });
      if (slideReaderEl.dataset) delete slideReaderEl.dataset.spotId;
      resetSlideImageElements();
      if (slideDeckAttributionEl) {
        slideDeckAttributionEl.textContent = '';
        slideDeckAttributionEl.hidden = true;
      }
      if (slideDeckPanelMetaEl) {
        slideDeckPanelMetaEl.textContent = translate('meeting.deckDefaultAttribution');
      }
      renderSlidePresenter(null);
      syncMeetingDrawerState();
      return null;
    }
    slideReaderEl.hidden = false;
    if (slidePointerOverlayEl?.style?.height) {
      slidePointerOverlayEl.style.height = '';
    }
    syncMeetingDrawerState();
    if (slideReaderEl.dataset) {
      slideReaderEl.dataset.spotId = slide.spotId || zone.id;
    }
    const compactCounter =
      Number.isInteger(slide.index) && Number.isInteger(slide.total)
        ? `${slide.index + 1} / ${slide.total}`
        : '';
    const footerText = slide.footer || compactCounter;
    if (slideCounterEl) slideCounterEl.textContent = compactCounter || footerText;
    if (slideSummaryTitleEl) slideSummaryTitleEl.textContent = slide.title || '';
    if (slideTitleEl) slideTitleEl.textContent = slide.title || '';
    const attribution = formatDeckAttribution(slide);
    if (slideDeckAttributionEl) {
      slideDeckAttributionEl.textContent = attribution;
      slideDeckAttributionEl.hidden = !attribution;
    }
    if (slideDeckPanelMetaEl) {
      slideDeckPanelMetaEl.textContent = attribution || translate('meeting.deckDefaultAttribution');
    }
    const isImageSlide = slide.kind === 'image' && typeof slide.url === 'string' && slide.url;
    if (isImageSlide) {
      if (slideImageWrapEl) slideImageWrapEl.hidden = false;
      const normalizedTitle = typeof slide.title === 'string' ? slide.title.trim() : '';
      const normalizedAlt = typeof slide.alt === 'string' ? slide.alt.trim() : '';
      const altText = normalizedAlt && normalizedAlt !== normalizedTitle ? normalizedAlt : '';
      const url = slide.url;
      if (activeSlideImageUrl !== url || !unsubscribeSlideImage) {
        clearSlideImageSubscription();
        activeSlideImageUrl = url;
        activeSlideImageAlt = altText;
        unsubscribeSlideImage =
          activeSlideImageLoader?.subscribe?.(url, (state) => {
            if (activeSlideImageUrl !== url) return;
            const changed = lastAnnouncedSlideImageState !== state.status;
            lastAnnouncedSlideImageState = state.status;
            applySlideImageState(state.status, state.src ?? '', activeSlideImageAlt, {
              announce: changed,
            });
          }) ?? null;
      } else {
        activeSlideImageAlt = altText;
      }
      const imageState = activeSlideImageLoader?.load?.(url) ?? {
        url,
        src: url,
        status: 'idle',
        image: null,
        errorAt: null,
      };
      lastAnnouncedSlideImageState = imageState.status;
      applySlideImageState(imageState.status, imageState.src ?? '', altText, { announce: false });
    } else {
      resetSlideImageElements();
    }
    if (slideSubtitleEl) {
      slideSubtitleEl.textContent = isImageSlide ? '' : slide.subtitle || '';
      slideSubtitleEl.hidden = isImageSlide || !slide.subtitle;
    }
    renderSlideBullets(isImageSlide ? [] : slide.bullets);
    if (slideFooterEl) slideFooterEl.textContent = footerText;
    renderSlidePresenter(zone, slide);
    return slide;
  }

  function renderScreen(zone, { announce = true } = {}) {
    const screenDoc = resolveDoc(
      screenStageEl,
      screenToggleEl,
      screenBodyEl,
      screenVideoEl,
      screenShareBtnEl,
      screenAudioToggleEl,
      screenOverlayReconnectBtnEl,
      screenReconnectBtnEl,
      screenStopBtnEl,
      screenAudioMuteBtnEl,
      screenUnmuteBtnEl,
    );
    if (!zone) {
      screenFullscreenFocus.exit();
      wasScreenFullscreen = false;
      setScreenExpanded(false);
      screenAutoplayBlocked = false;
      if (lastScreenSessionKey !== null) {
        lastScreenSessionKey = null;
        onScreenSessionChange?.(null);
      }
      lastScreenZoneId = null;
      lastScreenRole = null;
      lastScreenStatus = null;
      lastScreenErrorReason = null;
      if (screenToggleEl?.dataset) screenToggleEl.dataset.screenState = 'idle';
      if (screenSummaryEl) {
        screenSummaryEl.textContent = translate('meeting.screenSummaryIdle');
        if (screenSummaryEl.dataset) screenSummaryEl.dataset.state = 'idle';
      }
      if (screenStageEl?.dataset) {
        screenStageEl.dataset.annotationMode = 'off';
      }
      if (screenOverlayReconnectBtnEl) screenOverlayReconnectBtnEl.hidden = true;
      if (screenReconnectBtnEl) screenReconnectBtnEl.hidden = true;
      if (screenVideoEl) {
        screenVideoEl.muted = true;
        if (screenVideoEl.srcObject !== null) {
          screenVideoEl.srcObject = null;
        }
      }
      for (const [mode, btn] of [
        ['off', screenAnnotateOffEl],
        ['pointer', screenAnnotatePointerEl],
        ['draw', screenAnnotateDrawEl],
        ['off', screenFsAnnotateOffEl],
        ['pointer', screenFsAnnotatePointerEl],
        ['draw', screenFsAnnotateDrawEl],
      ]) {
        if (!btn) continue;
        btn.setAttribute?.('aria-pressed', mode === 'off' ? 'true' : 'false');
        btn.disabled = true;
      }
      if (screenAnnotateHintEl) {
        screenAnnotateHintEl.textContent = translate('meeting.screenAnnotateFadeHint');
        if (screenAnnotateHintEl.dataset) screenAnnotateHintEl.dataset.state = 'default';
      }
      if (screenFsAnnotateHintEl) {
        screenFsAnnotateHintEl.textContent = translate('meeting.screenAnnotateFadeHint');
        if (screenFsAnnotateHintEl.dataset) screenFsAnnotateHintEl.dataset.state = 'default';
      }
      if (screenAnnotationCanvasEl) {
        preserveFocusAcrossUpdate(
          screenAnnotationCanvasEl,
          () => {
            screenAnnotationCanvasEl.setAttribute?.('aria-hidden', 'true');
            screenAnnotationCanvasEl.removeAttribute?.('tabindex');
            screenAnnotationCanvasEl.removeAttribute?.('role');
            screenAnnotationCanvasEl.removeAttribute?.('aria-label');
            screenAnnotationCanvasEl.removeAttribute?.('aria-describedby');
          },
          {
            doc: screenDoc,
            candidates: [screenShareBtnEl, screenToggleEl],
            fallback: focusWorld,
          },
        );
      }
      if (screenFsToolbarEl) screenFsToolbarEl.hidden = true;
      if (screenFsLockDividerEl) screenFsLockDividerEl.hidden = true;
      if (screenFsLockBadgeEl) screenFsLockBadgeEl.hidden = true;
      if (screenFsLockTextEl) screenFsLockTextEl.textContent = '';
      if (screenFsExitBtnEl) screenFsExitBtnEl.disabled = true;
      if (screenSwitcherEl) {
        setElementHidden(screenSwitcherEl, true, {
          doc: screenDoc,
          candidates: [screenShareBtnEl, screenStopBtnEl, screenToggleEl],
          fallback: focusWorld,
        });
      }
      screenSharerTablist.clear({ doc: screenDoc, restoreFocus: true });
      if (screenSwitcherHintEl) screenSwitcherHintEl.textContent = '';
      if (screenAutoplayPromptEl) screenAutoplayPromptEl.hidden = true;
      if (screenAudioControlsEl) screenAudioControlsEl.hidden = true;
      if (screenAudioMuteBtnEl) screenAudioMuteBtnEl.disabled = true;
      if (screenAudioVolumeEl) screenAudioVolumeEl.disabled = true;
      return null;
    }
    const state = getScreenState?.(zone.id) ?? {
      role: 'idle',
      status: 'idle',
      spotId: null,
      sessionId: null,
      presenterName: '',
      stream: null,
      hasAudio: false,
      viewerCount: 0,
      fps: null,
      errorReason: null,
      isSupported: true,
      supportReason: 'ok',
    };
    const isForThisZone = !state.spotId || state.spotId === zone.id;
    const effectiveStatus = isForThisZone ? state.status : 'idle';
    const effectiveRole = isForThisZone ? state.role : 'idle';
    const effectiveStream = isForThisZone ? (state.stream ?? null) : null;
    const hasAudio = Boolean(isForThisZone && state.hasAudio);
    const shares = isForThisZone && Array.isArray(state.shares) ? state.shares : [];
    const selectedSessionId = isForThisZone
      ? (state.selectedSessionId ?? state.sessionId ?? null)
      : null;
    const isPresenting = Boolean(
      isForThisZone && (state.isPresenting ?? effectiveRole === 'presenter'),
    );
    const maxSharers =
      Number.isFinite(state.maxSharers) && state.maxSharers > 0
        ? state.maxSharers
        : MEETING_SCREEN_MAX_SHARERS;
    const isShareLimitReached = !isPresenting && shares.length >= maxSharers;
    const isStarting = effectiveRole === 'presenter' && effectiveStatus === 'starting';
    const isLive = effectiveStatus === 'live';
    const isConnecting = effectiveRole === 'viewer' && effectiveStatus === 'connecting';
    const isFailed = effectiveStatus === 'failed' || effectiveStatus === 'viewer_limit';
    const sessionKey = isLive ? `${zone.id}:${state.sessionId ?? ''}:${effectiveRole}` : null;
    if (sessionKey !== lastScreenSessionKey) {
      lastScreenSessionKey = sessionKey;
      screenAutoplayBlocked = false;
      onScreenSessionChange?.(sessionKey);
    }
    if (!hasAudio) {
      screenAutoplayBlocked = false;
    }
    const { lock, isLockedByOther } = getPresenterLockState(zone);
    const isHost = Boolean(getIsRoomHost?.());
    const canHostForceStop = Boolean(
      isHost && effectiveRole === 'viewer' && (isLive || isConnecting),
    );
    const hasAnyActiveShare = isLive || isConnecting || shares.length > 0;

    if (screenToggleEl?.dataset) {
      screenToggleEl.dataset.screenState = hasAnyActiveShare ? 'live' : 'idle';
    }
    if (screenSummaryEl) {
      screenSummaryEl.textContent = translate(
        hasAnyActiveShare ? 'meeting.screenSummaryLive' : 'meeting.screenSummaryIdle',
      );
      if (screenSummaryEl.dataset) {
        screenSummaryEl.dataset.state = hasAnyActiveShare ? 'live' : 'idle';
      }
    }

    const pillState = isLive
      ? 'live'
      : isStarting
        ? 'starting'
        : isConnecting
          ? 'connecting'
          : isFailed
            ? 'failed'
            : 'idle';
    const labelKey = isLive
      ? 'meeting.screenStatusLive'
      : isStarting
        ? 'meeting.screenStatusStarting'
        : isConnecting
          ? 'meeting.screenStatusConnecting'
          : isFailed
            ? 'meeting.screenStatusFailed'
            : 'meeting.screenStatusIdle';
    const pillLabelText =
      isLive && shares.length > 0
        ? translate('meeting.screenStatusLiveCount', { count: shares.length })
        : translate(labelKey);
    if (screenLivePillEl?.dataset) {
      screenLivePillEl.dataset.state = pillState;
    }

    if (screenSwitcherEl) {
      const showSwitcher = shares.length > 0;
      setElementHidden(screenSwitcherEl, !showSwitcher, {
        doc: screenDoc,
        candidates: [screenShareBtnEl, screenStopBtnEl, screenToggleEl],
        fallback: focusWorld,
      });
      if (showSwitcher && screenSharerTabsEl && typeof screenDoc?.createElement === 'function') {
        const selfId = getSelfId?.() ?? null;
        const tabEntries = shares.map((share) => {
          const rawName = share.presenterName || translate('meeting.presenterFallback');
          const isSelfShare = Boolean(selfId && share.presenterId === selfId);
          return {
            id: share.sessionId,
            label: isSelfShare
              ? translate('meeting.screenSharerSelfSuffix', { name: rawName })
              : rawName,
            selected: selectedSessionId === share.sessionId,
          };
        });
        screenSharerTablist.sync(tabEntries, {
          doc: screenDoc,
          fallbackTargets: [screenShareBtnEl, screenStopBtnEl, screenToggleEl],
          onFallback: focusWorld,
        });
      } else if (!showSwitcher && screenSharerTabsEl) {
        screenSharerTablist.clear({ doc: screenDoc, restoreFocus: true });
      }
      if (screenSwitcherHintEl) {
        if (!showSwitcher) {
          screenSwitcherHintEl.textContent = '';
          screenSwitcherHintEl.hidden = true;
        } else if (isPresenting) {
          screenSwitcherHintEl.textContent = translate('meeting.screenSwitcherSharing');
          screenSwitcherHintEl.hidden = false;
        } else if (isShareLimitReached) {
          screenSwitcherHintEl.textContent = translate('meeting.screenSwitcherFull', {
            max: maxSharers,
          });
          screenSwitcherHintEl.hidden = false;
        } else if (state.isSupported !== false) {
          screenSwitcherHintEl.textContent = translate('meeting.screenSwitcherCanShare');
          screenSwitcherHintEl.hidden = false;
        } else {
          screenSwitcherHintEl.textContent = '';
          screenSwitcherHintEl.hidden = true;
        }
      }
    }

    if (screenTelemetryEl) {
      if (isLive) {
        const displayFps =
          Number.isFinite(state.fps) && state.fps > 0 ? state.fps : MEETING_SCREEN_DEFAULT_FPS;
        if (effectiveRole === 'presenter') {
          screenTelemetryEl.textContent = translate(
            hasAudio ? 'meeting.screenTelemetryPresenterAudio' : 'meeting.screenTelemetryPresenter',
            {
              fps: displayFps,
              count: state.viewerCount ?? 0,
            },
          );
        } else {
          screenTelemetryEl.textContent = translate(
            hasAudio ? 'meeting.screenTelemetryDirectAudio' : 'meeting.screenTelemetryDirect',
            { fps: displayFps },
          );
        }
      } else {
        screenTelemetryEl.textContent = '';
      }
    }

    if (screenStageEl?.dataset) {
      screenStageEl.dataset.state = pillState;
    }

    const isViewer = effectiveRole === 'viewer';
    const clampedVolume = Math.min(1, Math.max(0, screenAudioVolume));
    const shouldPlayUnmuted = Boolean(
      isViewer &&
        isLive &&
        effectiveStream &&
        hasAudio &&
        !screenAudioMuted &&
        clampedVolume > 0 &&
        !screenAutoplayBlocked,
    );

    if (screenVideoEl) {
      if (effectiveStream && isLive) {
        const streamChanged = screenVideoEl.srcObject !== effectiveStream;
        const wasMuted = Boolean(screenVideoEl.muted);
        if (streamChanged) {
          screenVideoEl.srcObject = effectiveStream;
        }
        if (effectiveRole === 'presenter') {
          // Keep presenter preview strictly muted at all times to avoid acoustic echo.
          screenVideoEl.muted = true;
          if (streamChanged) {
            screenVideoEl.play?.().catch?.(() => {});
          }
        } else {
          screenVideoEl.volume = clampedVolume;
          screenVideoEl.muted = !shouldPlayUnmuted;
          if (shouldPlayUnmuted && (streamChanged || wasMuted)) {
            const playResult = screenVideoEl.play?.();
            if (playResult && typeof playResult.catch === 'function') {
              playResult.catch(() => {
                if (screenVideoEl.srcObject !== effectiveStream) return;
                screenAutoplayBlocked = true;
                screenVideoEl.muted = true;
                screenVideoEl.play?.().catch?.(() => {});
                renderScreen(shell.getActiveZone());
              });
            }
          } else if (streamChanged) {
            screenVideoEl.play?.().catch?.(() => {});
          }
        }
      } else {
        screenVideoEl.muted = true;
        if (screenVideoEl.srcObject !== null) {
          screenVideoEl.srcObject = null;
        }
      }
    }

    const showAutoplayPrompt = Boolean(
      isViewer && isLive && effectiveStream && hasAudio && screenAutoplayBlocked,
    );
    if (screenAutoplayPromptEl) {
      setElementHidden(screenAutoplayPromptEl, !showAutoplayPrompt, {
        doc: screenDoc,
        candidates: [screenAudioMuteBtnEl, screenFullscreenBtnEl, screenToggleEl],
        fallback: focusWorld,
      });
    }

    const showOverlay = !isLive || !effectiveStream;
    if (screenOverlayEl) {
      screenOverlayEl.hidden = !showOverlay;
      if (screenOverlayEl.dataset) {
        screenOverlayEl.dataset.state = pillState;
      }
    }
    let overlayTitleText = '';
    let overlayDetailText = '';
    if (showOverlay) {
      overlayTitleText = translate('meeting.screenIdleTitle');
      overlayDetailText = translate('meeting.screenIdleDetail');
      if (isStarting) {
        overlayTitleText = translate('meeting.screenStartingTitle');
        overlayDetailText = translate('meeting.screenStartingDetail');
      } else if (isConnecting) {
        overlayTitleText = translate('meeting.screenConnectingTitle', {
          name:
            state.presenterName || lock?.presenterName || translate('meeting.presenterFallback'),
        });
        overlayDetailText = translate('meeting.screenConnectingDetail');
      } else if (isFailed) {
        const reason = state.errorReason;
        if (reason === 'insecure_origin') {
          overlayTitleText = translate('meeting.screenInsecureTitle');
          overlayDetailText = translate('meeting.screenInsecureDetail');
        } else if (reason === 'unsupported_browser') {
          overlayTitleText = translate('meeting.screenUnsupportedTitle');
          overlayDetailText = translate('meeting.screenUnsupportedDetail');
        } else if (reason === 'share_limit') {
          overlayTitleText = translate('meeting.screenShareLimitTitle');
          overlayDetailText = translate('meeting.screenShareLimitDetail', {
            max: maxSharers,
          });
        } else if (reason === 'presenter_locked') {
          overlayTitleText = translate('meeting.screenLockedTitle', {
            name: lock?.presenterName || translate('meeting.presenterFallback'),
          });
          overlayDetailText = translate('meeting.screenLockedDetail');
        } else if (reason === 'viewer_limit') {
          overlayTitleText = translate('meeting.screenViewerLimitTitle');
          overlayDetailText = translate('meeting.screenViewerLimitDetail', {
            max: MEETING_SCREEN_MAX_VIEWERS,
          });
        } else if (reason === 'connect_timeout') {
          overlayTitleText = translate('meeting.screenConnectTimeoutTitle');
          overlayDetailText = translate('meeting.screenConnectTimeoutDetail');
        } else if (reason === 'capture_failed') {
          overlayTitleText = translate('meeting.screenCaptureFailedTitle');
          overlayDetailText = translate('meeting.screenCaptureFailedDetail');
        } else if (reason === 'start_timeout') {
          overlayTitleText = translate('meeting.screenStartTimeoutTitle');
          overlayDetailText = translate('meeting.screenStartTimeoutDetail');
        } else if (reason === 'riding') {
          overlayTitleText = translate('meeting.screenRidingTitle');
          overlayDetailText = translate('meeting.screenRidingDetail');
        } else if (reason === 'afk') {
          overlayTitleText = translate('meeting.screenAfkTitle');
          overlayDetailText = translate('meeting.screenAfkDetail');
        } else if (reason === 'outside_spot') {
          overlayTitleText = translate('meeting.screenOutsideSpotTitle');
          overlayDetailText = translate('meeting.screenOutsideSpotDetail');
        } else if (reason === 'not_admitted') {
          overlayTitleText = translate('meeting.screenNotAdmittedTitle');
          overlayDetailText = translate('meeting.screenNotAdmittedDetail');
        } else if (reason === 'rate_limited') {
          overlayTitleText = translate('meeting.screenRateLimitedTitle');
          overlayDetailText = translate('meeting.screenRateLimitedDetail');
        } else if (reason === 'offline') {
          overlayTitleText = translate('meeting.screenOfflineTitle');
          overlayDetailText = translate('meeting.screenOfflineDetail');
        } else {
          overlayTitleText = translate('meeting.screenIceFailedTitle');
          overlayDetailText = translate('meeting.screenIceFailedDetail');
        }
      } else if (state.isSupported === false) {
        const isInsecure = state.supportReason === 'insecure_origin';
        overlayTitleText = translate(
          isInsecure ? 'meeting.screenInsecureTitle' : 'meeting.screenUnsupportedTitle',
        );
        overlayDetailText = translate(
          isInsecure ? 'meeting.screenInsecureDetail' : 'meeting.screenUnsupportedDetail',
        );
      }
      if (screenOverlayTitleEl) screenOverlayTitleEl.textContent = overlayTitleText;
      if (screenOverlayDetailEl) screenOverlayDetailEl.textContent = overlayDetailText;
    }

    const canReconnectViewer = Boolean(
      isViewer && isFailed && selectedSessionId && state.errorReason !== 'unsupported_browser',
    );
    const showOverlayReconnect = Boolean(
      screenOverlayReconnectBtnEl && showOverlay && canReconnectViewer,
    );
    const showToolbarReconnect = Boolean(canReconnectViewer && !showOverlayReconnect);
    if (screenOverlayReconnectBtnEl) {
      setElementHidden(screenOverlayReconnectBtnEl, !showOverlayReconnect, {
        doc: screenDoc,
        candidates: [screenShareBtnEl, screenStopBtnEl, screenToggleEl],
        fallback: focusWorld,
      });
    }

    const zoneChanged = zone.id !== lastScreenZoneId;
    if (zoneChanged) {
      lastScreenZoneId = zone.id;
      lastScreenRole = null;
      lastScreenStatus = null;
      lastScreenErrorReason = null;
    }
    const prevWasLocalPresenterLive = lastScreenRole === 'presenter' && lastScreenStatus === 'live';
    const isLocalPresenterLive = effectiveRole === 'presenter' && isLive;
    const effectiveErrorReason = isFailed
      ? (state.errorReason ?? (effectiveStatus === 'viewer_limit' ? 'viewer_limit' : 'ice_failed'))
      : null;
    const failureChanged =
      isFailed &&
      (lastScreenStatus !== effectiveStatus || lastScreenErrorReason !== effectiveErrorReason);
    const localStarted = !zoneChanged && !prevWasLocalPresenterLive && isLocalPresenterLive;
    const localStopped =
      !zoneChanged && prevWasLocalPresenterLive && !isLocalPresenterLive && !isFailed;

    lastScreenRole = effectiveRole;
    lastScreenStatus = effectiveStatus;
    lastScreenErrorReason = effectiveErrorReason;

    let screenAnnouncement = null;
    let screenPoliteness = 'polite';
    if (announce) {
      if (failureChanged) {
        screenPoliteness = 'assertive';
        screenAnnouncement = overlayDetailText
          ? `${overlayTitleText}. ${overlayDetailText}`
          : overlayTitleText;
      } else if (localStarted) {
        screenAnnouncement = translate('meeting.screenLocalStartedAnnounce');
      } else if (localStopped) {
        screenAnnouncement = translate('meeting.screenStoppedAnnounce');
      }
    }

    setInlineStatusState({
      statusEl: screenLiveLabelEl,
      message: pillLabelText,
      state: pillState,
      announcer,
      politeness: screenPoliteness,
      dedupeKey: MEETING_SCREEN_ANNOUNCE_KEY,
      forceRepeat: Boolean(screenAnnouncement),
      announce: Boolean(screenAnnouncement),
      announcement: screenAnnouncement,
      toggleHidden: false,
    });

    const showStopBtn = isPresenting || canHostForceStop;
    const showForceStopBtn = Boolean(isPresenting && canHostForceStop);
    const showShareBtn = !isPresenting;
    const shareDisabled = state.isSupported === false || isShareLimitReached;
    if (screenShareBtnEl) {
      setElementHidden(screenShareBtnEl, !showShareBtn, {
        doc: screenDoc,
        candidates: [screenStopBtnEl, screenFullscreenBtnEl, screenToggleEl],
        fallback: focusWorld,
      });
      setElementDisabled(screenShareBtnEl, shareDisabled, {
        doc: screenDoc,
        candidates: [screenToggleEl],
        fallback: focusWorld,
      });
    }
    if (screenAudioToggleLabelEl) {
      setElementHidden(screenAudioToggleLabelEl, !showShareBtn, {
        doc: screenDoc,
        candidates: [screenStopBtnEl, screenFullscreenBtnEl, screenToggleEl],
        fallback: focusWorld,
      });
      if (screenAudioToggleLabelEl.dataset) {
        screenAudioToggleLabelEl.dataset.disabled = shareDisabled ? 'true' : 'false';
      }
    }
    if (screenAudioToggleEl) {
      setElementDisabled(screenAudioToggleEl, shareDisabled, {
        doc: screenDoc,
        candidates: [screenShareBtnEl, screenToggleEl],
        fallback: focusWorld,
      });
    }
    if (screenReconnectBtnEl) {
      setElementHidden(screenReconnectBtnEl, !showToolbarReconnect, {
        doc: screenDoc,
        candidates: [screenShareBtnEl, screenStopBtnEl, screenToggleEl],
        fallback: focusWorld,
      });
    }
    if (screenStopBtnEl) {
      screenStopBtnEl.textContent = translate(
        canHostForceStop && !isPresenting
          ? 'meeting.screenHostForceStop'
          : 'meeting.screenShareStop',
      );
      setElementHidden(screenStopBtnEl, !showStopBtn, {
        doc: screenDoc,
        candidates: [screenShareBtnEl, screenToggleEl],
        fallback: focusWorld,
      });
    }
    if (screenForceStopBtnEl) {
      setElementHidden(screenForceStopBtnEl, !showForceStopBtn, {
        doc: screenDoc,
        candidates: [screenStopBtnEl, screenToggleEl],
        fallback: focusWorld,
      });
    }

    const showViewerAudioControls = Boolean(isViewer && isLive);
    const viewerAudioEnabled = Boolean(showViewerAudioControls && hasAudio);
    const isEffectivelyMuted =
      !viewerAudioEnabled || screenAudioMuted || clampedVolume <= 0 || screenAutoplayBlocked;
    const volumePct = isEffectivelyMuted ? 0 : Math.round(clampedVolume * 100);
    if (screenAudioControlsEl) {
      setElementHidden(screenAudioControlsEl, !showViewerAudioControls, {
        doc: screenDoc,
        candidates: [screenFullscreenBtnEl, screenShareBtnEl, screenToggleEl],
        fallback: focusWorld,
      });
    }
    if (screenAudioMuteBtnEl) {
      screenAudioMuteBtnEl.setAttribute('aria-pressed', isEffectivelyMuted ? 'true' : 'false');
      screenAudioMuteBtnEl.setAttribute(
        'aria-label',
        translate(
          isEffectivelyMuted ? 'meeting.screenAudioUnmuteAria' : 'meeting.screenAudioMuteAria',
        ),
      );
      setElementDisabled(screenAudioMuteBtnEl, !viewerAudioEnabled, {
        doc: screenDoc,
        candidates: [screenFullscreenBtnEl, screenToggleEl],
        fallback: focusWorld,
      });
    }
    if (screenAudioStatusEl) {
      screenAudioStatusEl.textContent = translate(
        !hasAudio
          ? 'meeting.screenAudioNone'
          : isEffectivelyMuted
            ? 'meeting.screenAudioMuted'
            : 'meeting.screenAudioOn',
      );
    }
    if (screenAudioVolumeEl) {
      screenAudioVolumeEl.value = String(volumePct);
      screenAudioVolumeEl.setAttribute('aria-valuetext', `${volumePct}%`);
      screenAudioVolumeEl.style?.setProperty?.('--volume-pct', `${volumePct}%`);
      setElementDisabled(screenAudioVolumeEl, !viewerAudioEnabled, {
        doc: screenDoc,
        candidates: [screenFullscreenBtnEl, screenToggleEl],
        fallback: focusWorld,
      });
    }

    const hasActiveVideo = Boolean(isLive && effectiveStream);
    const isAnnotationLocked = Boolean(isLockedByOther);
    const canAnnotate = Boolean(hasActiveVideo && !isAnnotationLocked);
    let activeAnnotationMode = hasActiveVideo ? getScreenAnnotationMode?.() || 'off' : 'off';
    if (isAnnotationLocked && activeAnnotationMode !== 'off') {
      onResetScreenAnnotationMode?.({ emitHide: false, sync: false });
      activeAnnotationMode = 'off';
    }
    const presenterLockName = lock?.presenterName || translate('meeting.presenterFallback');
    const presenterLockLabel = lock
      ? translate('meeting.screenAnnotateLockedHint', { name: presenterLockName })
      : '';
    if (screenStageEl?.dataset) {
      screenStageEl.dataset.annotationMode = activeAnnotationMode;
    }
    for (const [mode, btn] of [
      ['off', screenAnnotateOffEl],
      ['pointer', screenAnnotatePointerEl],
      ['draw', screenAnnotateDrawEl],
      ['off', screenFsAnnotateOffEl],
      ['pointer', screenFsAnnotatePointerEl],
      ['draw', screenFsAnnotateDrawEl],
    ]) {
      if (!btn) continue;
      btn.setAttribute?.('aria-pressed', activeAnnotationMode === mode ? 'true' : 'false');
      setElementDisabled(btn, !canAnnotate, {
        doc: screenDoc,
        candidates: [screenFsExitBtnEl, screenStopBtnEl, screenShareBtnEl, screenToggleEl],
        fallback: focusWorld,
      });
    }
    if (screenAnnotateHintEl) {
      if (isAnnotationLocked) {
        screenAnnotateHintEl.textContent = presenterLockLabel;
        if (screenAnnotateHintEl.dataset) screenAnnotateHintEl.dataset.state = 'locked';
      } else if (activeAnnotationMode === 'pointer') {
        screenAnnotateHintEl.textContent = translate('meeting.screenAnnotatePointerHint');
        if (screenAnnotateHintEl.dataset) screenAnnotateHintEl.dataset.state = 'default';
      } else {
        screenAnnotateHintEl.textContent = translate('meeting.screenAnnotateFadeHint');
        if (screenAnnotateHintEl.dataset) screenAnnotateHintEl.dataset.state = 'default';
      }
    }
    if (screenFsAnnotateHintEl) {
      if (!isAnnotationLocked && activeAnnotationMode === 'pointer') {
        screenFsAnnotateHintEl.textContent = translate('meeting.screenAnnotatePointerHint');
      } else {
        screenFsAnnotateHintEl.textContent = translate('meeting.screenAnnotateFadeHint');
      }
      if (screenFsAnnotateHintEl.dataset) screenFsAnnotateHintEl.dataset.state = 'default';
    }
    const isFs = Boolean(
      screenDoc?.fullscreenElement && screenDoc.fullscreenElement === screenStageEl,
    );
    const wasFs = wasScreenFullscreen;
    wasScreenFullscreen = isFs;
    if (wasFs && !isFs) {
      screenFullscreenFocus.exit();
    }
    if (screenFsToolbarEl) {
      setElementHidden(screenFsToolbarEl, !isFs, {
        doc: screenDoc,
        candidates: [
          screenDoc?.activeElement === screenFsAnnotatePointerEl ? screenAnnotatePointerEl : null,
          screenFullscreenBtnEl,
          screenStopBtnEl,
          screenShareBtnEl,
          screenToggleEl,
        ],
        fallback: focusWorld,
      });
    }
    if (screenAnnotationCanvasEl) {
      const isPointerKeyboardInteractive = Boolean(
        canAnnotate && activeAnnotationMode === 'pointer',
      );
      if (isPointerKeyboardInteractive) {
        const activeHintId =
          isFs && screenFsAnnotateHintEl
            ? screenFsAnnotateHintEl.id || 'meeting-screen-fs-annotate-hint'
            : screenAnnotateHintEl?.id || 'meeting-screen-annotate-hint';
        screenAnnotationCanvasEl.setAttribute?.('tabindex', '0');
        screenAnnotationCanvasEl.setAttribute?.('aria-hidden', 'false');
        screenAnnotationCanvasEl.setAttribute?.('role', 'img');
        screenAnnotationCanvasEl.setAttribute?.(
          'aria-label',
          translate('meeting.screenAnnotationCanvasAria'),
        );
        screenAnnotationCanvasEl.setAttribute?.('aria-describedby', activeHintId);
      } else {
        preserveFocusAcrossUpdate(
          screenAnnotationCanvasEl,
          () => {
            screenAnnotationCanvasEl.setAttribute?.('aria-hidden', 'true');
            screenAnnotationCanvasEl.removeAttribute?.('tabindex');
            screenAnnotationCanvasEl.removeAttribute?.('role');
            screenAnnotationCanvasEl.removeAttribute?.('aria-label');
            screenAnnotationCanvasEl.removeAttribute?.('aria-describedby');
          },
          {
            doc: screenDoc,
            candidates: isFs
              ? [
                  screenFsAnnotatePointerEl,
                  screenFsExitBtnEl,
                  screenAnnotatePointerEl,
                  screenFullscreenBtnEl,
                  screenStopBtnEl,
                  screenShareBtnEl,
                  screenToggleEl,
                ]
              : [
                  screenAnnotatePointerEl,
                  screenFullscreenBtnEl,
                  screenStopBtnEl,
                  screenShareBtnEl,
                  screenToggleEl,
                ],
            fallback: focusWorld,
          },
        );
      }
    }
    if (screenFsLockDividerEl) {
      screenFsLockDividerEl.hidden = !lock;
    }
    if (screenFsLockBadgeEl) {
      screenFsLockBadgeEl.hidden = !lock;
    }
    if (screenFsLockTextEl) {
      screenFsLockTextEl.textContent = presenterLockLabel;
    }
    if (screenFsExitBtnEl) {
      setElementDisabled(screenFsExitBtnEl, !isFs, {
        doc: screenDoc,
        candidates: [screenFullscreenBtnEl, screenStopBtnEl, screenShareBtnEl, screenToggleEl],
        fallback: focusWorld,
      });
    }
    if (screenFullscreenBtnEl) {
      const fsSupported = typeof screenStageEl?.requestFullscreen === 'function';
      screenFullscreenBtnEl.textContent = translate(
        isFs ? 'meeting.screenExitFullscreen' : 'meeting.screenFullscreen',
      );
      setElementDisabled(screenFullscreenBtnEl, !hasActiveVideo || !fsSupported, {
        doc: screenDoc,
        candidates: [screenStopBtnEl, screenShareBtnEl, screenToggleEl],
        fallback: focusWorld,
      });
    }
    if (!wasFs && isFs) {
      screenFullscreenFocus.enter();
    } else if (wasFs && !isFs) {
      const activeEl = screenDoc?.activeElement ?? null;
      if (!activeEl || activeEl === screenDoc?.body) {
        focusElement(screenFullscreenBtnEl, { doc: screenDoc });
      }
    }
    if (screenPipBtnEl) {
      const pipSupported =
        Boolean(screenDoc?.pictureInPictureEnabled) &&
        typeof screenVideoEl?.requestPictureInPicture === 'function';
      const isPip = Boolean(
        screenDoc?.pictureInPictureElement && screenDoc.pictureInPictureElement === screenVideoEl,
      );
      screenPipBtnEl.textContent = translate(isPip ? 'meeting.screenExitPip' : 'meeting.screenPip');
      screenPipBtnEl.hidden = false;
      setElementDisabled(screenPipBtnEl, !hasActiveVideo || !pipSupported, {
        doc: screenDoc,
        candidates: [screenFullscreenBtnEl, screenToggleEl],
        fallback: focusWorld,
      });
    }
    return state;
  }

  function toggleScreenAudioMute() {
    const activeZone = shell.getActiveZone();
    if (!activeZone) return;
    const state = getScreenState?.(activeZone.id) ?? null;
    if (state?.role !== 'viewer' || !state.hasAudio) return;
    if (screenAutoplayBlocked || screenAudioMuted || screenAudioVolume <= 0) {
      screenAutoplayBlocked = false;
      screenAudioMuted = false;
      if (screenAudioVolume <= 0) {
        screenAudioVolume = screenAudioLastVolume > 0 ? screenAudioLastVolume : 0.75;
      }
    } else {
      screenAudioLastVolume = screenAudioVolume;
      screenAudioMuted = true;
    }
    if (screenVideoEl) {
      screenVideoEl.volume = Math.min(1, Math.max(0, screenAudioVolume));
      screenVideoEl.muted = screenAudioMuted || screenAudioVolume <= 0;
      if (!screenVideoEl.muted) {
        screenVideoEl.play?.().catch?.(() => {});
      }
    }
    renderScreen(activeZone);
  }

  function setScreenAudioVolume(percent) {
    const activeZone = shell.getActiveZone();
    const numeric = Number(percent);
    if (!Number.isFinite(numeric)) return;
    const normalized = Math.min(1, Math.max(0, numeric / 100));
    screenAudioVolume = normalized;
    if (normalized > 0) {
      screenAudioLastVolume = normalized;
      screenAudioMuted = false;
      screenAutoplayBlocked = false;
    } else {
      screenAudioMuted = true;
    }
    if (activeZone) {
      const state = getScreenState?.(activeZone.id) ?? null;
      if (screenVideoEl && state?.role === 'viewer') {
        screenVideoEl.volume = normalized;
        screenVideoEl.muted = !state.hasAudio || screenAudioMuted || normalized <= 0;
        if (!screenVideoEl.muted) {
          screenVideoEl.play?.().catch?.(() => {});
        }
      }
      renderScreen(activeZone);
    }
  }

  function unmuteScreenAudioFromPrompt() {
    const activeZone = shell.getActiveZone();
    if (!activeZone) return;
    const state = getScreenState?.(activeZone.id) ?? null;
    if (state?.role !== 'viewer' || !state.hasAudio) return;
    screenAutoplayBlocked = false;
    screenAudioMuted = false;
    if (screenAudioVolume <= 0) {
      screenAudioVolume = screenAudioLastVolume > 0 ? screenAudioLastVolume : 0.75;
    }
    if (screenVideoEl) {
      screenVideoEl.volume = Math.min(1, Math.max(0, screenAudioVolume));
      screenVideoEl.muted = false;
      screenVideoEl.play?.().catch?.(() => {});
    }
    renderScreen(activeZone);
  }

  function renderMeetingPanels(zone) {
    renderSlide(zone);
    if (zone) {
      const activePoll = getPoll?.(zone.id) ?? null;
      if (activePoll?.status === 'open') {
        setPollExpanded(true);
      }
    }
    renderScreen(zone);
    renderWatch(zone);
    renderTimer(zone);
    renderPoll(zone);
    renderNotes(zone);
    renderBoard(zone);
    renderPointer(zone);
    renderLockBanner(zone);
  }

  const shell = createVoiceZoneShellController({
    badgeEl,
    labelEl,
    spotlightBadgeEl,
    spotlightLabelEl,
    voiceRangeHintEl,
    announcer,
    t: translate,
    localizeSpot: localize,
    getZones,
    getSpotlightZones,
    onZoneChange,
    onSpotlightZoneChange,
    onRender: renderMeetingPanels,
    onRefreshLocale: resetTimerRenderCache,
    onBeforeReset: () => {
      stopTimerTick();
      resetTimerRenderCache();
      resetBoardRenderCache();
      timerCompletedKeys.clear();
      selectedDurationDirty = false;
      deckPanelOpen = false;
      deckResetConfirmOpen = false;
      boardClearConfirmOpen = false;
      boardPageDeleteConfirmPageId = null;
      lastDeckZoneId = null;
      pollComposerOpen = false;
      notesDirty = false;
      notesDraftZoneId = null;
      altEditorSlideKey = null;
      lastNotesSaveState = null;
      lastScreenZoneId = null;
      lastScreenRole = null;
      lastScreenStatus = null;
      lastScreenErrorReason = null;
    },
    onReset: () => {
      if (slideReaderEl) {
        announcer?.resetKey?.(MEETING_SLIDE_ANNOUNCE_KEY);
        announcer?.resetKey?.(MEETING_DECK_ANNOUNCE_KEY);
        announcer?.resetKey?.(MEETING_PRESENTER_ANNOUNCE_KEY);
        announcer?.resetKey?.(MEETING_POLL_ANNOUNCE_KEY);
        announcer?.resetKey?.(MEETING_TIMER_ANNOUNCE_KEY);
        announcer?.resetKey?.(MEETING_NOTES_ANNOUNCE_KEY);
        announcer?.resetKey?.(MEETING_NOTES_SAVE_STATE_ANNOUNCE_KEY);
        announcer?.resetKey?.(MEETING_WHITEBOARD_ANNOUNCE_KEY);
        announcer?.resetKey?.(MEETING_POINTER_ANNOUNCE_KEY);
        announcer?.resetKey?.(MEETING_SCREEN_ANNOUNCE_KEY);
      }
      syncMeetingDrawerState();
    },
  });

  function syncSlide(spotId = shell.getActiveZone()?.id, slideOverride = null) {
    const activeZone = shell.getActiveZone();
    if (!activeZone) return null;
    if (spotId && spotId !== activeZone.id) return null;
    return renderSlide(activeZone, slideOverride);
  }

  function syncPresenter(spotId = shell.getActiveZone()?.id) {
    const activeZone = shell.getActiveZone();
    if (!activeZone) return false;
    if (spotId && spotId !== activeZone.id) return false;
    renderSlidePresenter(activeZone);
    const { isLockedByOther } = getPresenterLockState(activeZone);
    syncTimerPresetButtons(isLockedByOther);
    syncTimerCustomInputDisabled(isLockedByOther);
    if (timerExpanded) {
      const timer = getTimer?.(activeZone.id) ?? createIdleMeetingTimer();
      syncTimerActionButtons(
        timer,
        computeMeetingTimerRemainingMs(timer, nowFn()),
        isLockedByOther,
      );
    }
    renderPoll(activeZone);
    renderNotes(activeZone);
    renderBoard(activeZone);
    renderPointer(activeZone);
    renderScreen(activeZone);
    renderWatch(activeZone);
    renderLockBanner(activeZone);
    return true;
  }

  function syncPoll(spotId = shell.getActiveZone()?.id, { autoExpand = false } = {}) {
    const activeZone = shell.getActiveZone();
    if (!activeZone) return null;
    if (spotId && spotId !== activeZone.id) return null;
    const poll = getPoll?.(activeZone.id) ?? null;
    if (autoExpand && poll?.status === 'open') {
      setPollExpanded(true);
    }
    return renderPoll(activeZone);
  }

  function syncTimer(spotId = shell.getActiveZone()?.id) {
    const activeZone = shell.getActiveZone();
    if (!activeZone) return null;
    if (spotId && spotId !== activeZone.id) return null;
    selectedDurationDirty = false;
    return renderTimer(activeZone);
  }

  function syncNotes(spotId = shell.getActiveZone()?.id, { forceSync = false } = {}) {
    const activeZone = shell.getActiveZone();
    if (!activeZone) return null;
    if (spotId && spotId !== activeZone.id) return null;
    return renderNotes(activeZone, { forceSync });
  }

  function syncBoard(spotId = shell.getActiveZone()?.id, options = undefined) {
    const activeZone = shell.getActiveZone();
    if (!activeZone) return null;
    if (spotId && spotId !== activeZone.id) return null;
    return renderBoard(activeZone, options);
  }

  function syncBoardCamera(spotId = shell.getActiveZone()?.id, options = undefined) {
    const activeZone = shell.getActiveZone();
    if (!activeZone) return null;
    if (spotId && spotId !== activeZone.id) return null;
    return renderBoardCamera(activeZone, options);
  }

  function syncBoardCursors(spotId = shell.getActiveZone()?.id) {
    const activeZone = shell.getActiveZone();
    if (!boardCursorsLayerEl) return 0;
    if (!activeZone || (spotId && spotId !== activeZone.id)) {
      if (!activeZone) {
        renderWhiteboardCursorsLayer(boardCursorsLayerEl, [], {
          visible: false,
          doc: resolveDoc(boardCursorsLayerEl, boardStageEl, boardBodyEl),
        });
      }
      return 0;
    }
    const board = getWhiteboard?.(activeZone.id) ?? createEmptyMeetingWhiteboard();
    const activePageId = getWhiteboardActivePageId?.(activeZone.id) ?? board.activePageId;
    const activePage = resolveMeetingWhiteboardPage(board, activePageId);
    const camera = clampWhiteboardCamera(getWhiteboardCamera?.(activeZone.id));
    const stageRect = getBoardStageRect() ?? getBoardCanvasRect();
    const remoteCursors = boardExpanded ? (getWhiteboardRemoteCursors?.(activeZone.id) ?? []) : [];
    const visible = boardExpanded && Boolean(isWhiteboardCursorsVisible?.());
    if (boardCursorsToggleEl) {
      boardCursorsToggleEl.setAttribute(
        'aria-pressed',
        String(Boolean(isWhiteboardCursorsVisible?.())),
      );
    }
    return renderWhiteboardCursorsLayer(boardCursorsLayerEl, remoteCursors, {
      camera,
      activePageId: activePage.id,
      width: stageRect?.width ?? 0,
      height: stageRect?.height ?? 0,
      visible,
      nowMs: nowFn(),
      doc: resolveDoc(boardCursorsLayerEl, boardStageEl, boardBodyEl),
    });
  }

  function syncBoardPreview(spotId = shell.getActiveZone()?.id, { rect = null } = {}) {
    const activeZone = shell.getActiveZone();
    if (!activeZone) return false;
    if (spotId && spotId !== activeZone.id) return false;
    if (!boardCanvasEl || !boardExpanded) return false;
    const board = getWhiteboard?.(activeZone.id) ?? createEmptyMeetingWhiteboard();
    const previewStroke = getWhiteboardPreview?.(activeZone.id) ?? null;
    const { isLockedByOther } = getPresenterLockState(activeZone);
    const keyboardCursor = isLockedByOther
      ? null
      : (getWhiteboardKeyboardCursor?.(activeZone.id) ?? null);
    return renderBoardCanvas(activeZone.id, board, previewStroke, { rect, keyboardCursor });
  }

  function syncPointer(spotId = shell.getActiveZone()?.id) {
    const activeZone = shell.getActiveZone();
    if (!activeZone) return null;
    if (spotId && spotId !== activeZone.id) return null;
    return renderPointer(activeZone);
  }

  function syncScreen(
    spotId = shell.getActiveZone()?.id,
    { autoExpand = false, announce = true } = {},
  ) {
    const activeZone = shell.getActiveZone();
    if (!activeZone) return null;
    if (spotId && spotId !== activeZone.id) return null;
    if (autoExpand) {
      setScreenExpanded(true);
    }
    return renderScreen(activeZone, { announce });
  }

  function syncWatch(spotId = shell.getActiveZone()?.id, { autoExpand = false } = {}) {
    const activeZone = shell.getActiveZone();
    if (!activeZone) return null;
    if (spotId && spotId !== activeZone.id) return null;
    if (autoExpand) {
      setWatchExpanded(true);
    }
    return renderWatch(activeZone);
  }

  function setNotesDirty(dirty) {
    notesDirty = Boolean(dirty);
    const activeZone = shell.getActiveZone();
    if (activeZone) {
      const notes = getNotes?.(activeZone.id) ?? createEmptyMeetingNotes();
      const { isLockedByOther } = getPresenterLockState(activeZone);
      syncNotesActionButtons(notes, isLockedByOther);
    }
    return notesDirty;
  }

  function toggleSlideExpanded() {
    setSlideExpanded(!slideExpanded);
    return slideExpanded;
  }

  function toggleScreenExpanded() {
    setScreenExpanded(!screenExpanded);
    return screenExpanded;
  }

  function toggleWatchExpanded() {
    setWatchExpanded(!watchExpanded);
    return watchExpanded;
  }

  function toggleTimerExpanded() {
    setTimerExpanded(!timerExpanded);
    return timerExpanded;
  }

  function togglePollExpanded() {
    setPollExpanded(!pollExpanded);
    return pollExpanded;
  }

  function toggleNotesExpanded() {
    setNotesExpanded(!notesExpanded);
    return notesExpanded;
  }

  function toggleBoardExpanded() {
    setBoardExpanded(!boardExpanded);
    return boardExpanded;
  }

  function setPollComposerOpen(open) {
    pollComposerOpen = Boolean(open);
    const activeZone = shell.getActiveZone();
    if (activeZone) renderPoll(activeZone);
    return pollComposerOpen;
  }

  function bindMeetingElements(elements = {}) {
    if (elements.slideReaderEl !== undefined) slideReaderEl = elements.slideReaderEl;
    if (elements.lockBannerEl !== undefined) lockBannerEl = elements.lockBannerEl;
    if (elements.lockBannerTextEl !== undefined) lockBannerTextEl = elements.lockBannerTextEl;
    if (elements.slideToggleEl !== undefined) slideToggleEl = elements.slideToggleEl;
    if (elements.slideBodyEl !== undefined) slideBodyEl = elements.slideBodyEl;
    if (elements.slideCounterEl !== undefined) slideCounterEl = elements.slideCounterEl;
    if (elements.slideSummaryTitleEl !== undefined) {
      slideSummaryTitleEl = elements.slideSummaryTitleEl;
    }
    if (elements.slideTitleEl !== undefined) slideTitleEl = elements.slideTitleEl;
    if (elements.slideSubtitleEl !== undefined) slideSubtitleEl = elements.slideSubtitleEl;
    if (elements.slideBulletsEl !== undefined) slideBulletsEl = elements.slideBulletsEl;
    if (elements.slideFooterEl !== undefined) slideFooterEl = elements.slideFooterEl;
    if (elements.slideAltFormEl !== undefined) slideAltFormEl = elements.slideAltFormEl;
    if (elements.slideAltInputEl !== undefined) slideAltInputEl = elements.slideAltInputEl;
    if (elements.slideAltSaveEl !== undefined) slideAltSaveEl = elements.slideAltSaveEl;
    if (elements.slideImageWrapEl !== undefined) slideImageWrapEl = elements.slideImageWrapEl;
    if (elements.slideImageEl !== undefined) slideImageEl = elements.slideImageEl;
    if (elements.slideImageLoadingEl !== undefined) {
      slideImageLoadingEl = elements.slideImageLoadingEl;
    }
    if (elements.slideImageErrorEl !== undefined) slideImageErrorEl = elements.slideImageErrorEl;
    if (elements.slideImageRetryEl !== undefined) slideImageRetryEl = elements.slideImageRetryEl;
    if (elements.slidePresenterInlineEl !== undefined) {
      slidePresenterInlineEl = elements.slidePresenterInlineEl;
    }
    if (elements.slidePresenterBadgeEl !== undefined) {
      slidePresenterBadgeEl = elements.slidePresenterBadgeEl;
    }
    if (elements.slideLockToggleEl !== undefined) slideLockToggleEl = elements.slideLockToggleEl;
    if (elements.slidePrevEl !== undefined) slidePrevEl = elements.slidePrevEl;
    if (elements.slideNextEl !== undefined) slideNextEl = elements.slideNextEl;
    if (elements.timerToggleEl !== undefined) timerToggleEl = elements.timerToggleEl;
    if (elements.timerBodyEl !== undefined) timerBodyEl = elements.timerBodyEl;
    if (elements.timerDisplayEl !== undefined) timerDisplayEl = elements.timerDisplayEl;
    if (elements.timerStatusEl !== undefined) timerStatusEl = elements.timerStatusEl;
    if (elements.timerStartEl !== undefined) timerStartEl = elements.timerStartEl;
    if (elements.timerPauseEl !== undefined) timerPauseEl = elements.timerPauseEl;
    if (elements.timerResetEl !== undefined) timerResetEl = elements.timerResetEl;
    if (elements.timerCustomMinEl !== undefined) timerCustomMinEl = elements.timerCustomMinEl;
    if (elements.timerCustomSecEl !== undefined) timerCustomSecEl = elements.timerCustomSecEl;
    if (elements.timerPresetEls !== undefined) timerPresetEls = elements.timerPresetEls;
    if (elements.pollToggleEl !== undefined) pollToggleEl = elements.pollToggleEl;
    if (elements.pollBodyEl !== undefined) pollBodyEl = elements.pollBodyEl;
    if (elements.pollSummaryEl !== undefined) pollSummaryEl = elements.pollSummaryEl;
    if (elements.pollEmptyEl !== undefined) pollEmptyEl = elements.pollEmptyEl;
    if (elements.pollEmptyTitleEl !== undefined) pollEmptyTitleEl = elements.pollEmptyTitleEl;
    if (elements.pollEmptyDetailEl !== undefined) pollEmptyDetailEl = elements.pollEmptyDetailEl;
    if (elements.pollActiveEl !== undefined) pollActiveEl = elements.pollActiveEl;
    if (elements.pollQuestionEl !== undefined) pollQuestionEl = elements.pollQuestionEl;
    if (elements.pollStatusBadgeEl !== undefined) pollStatusBadgeEl = elements.pollStatusBadgeEl;
    if (elements.pollMetaEl !== undefined) pollMetaEl = elements.pollMetaEl;
    if (elements.pollOptionsEl !== undefined && elements.pollOptionsEl !== pollOptionsEl) {
      pollOptionMap.clear();
      previousPollOptionKeys = [];
      pollOptionsEl = elements.pollOptionsEl;
    }
    if (elements.pollPrivacyNoteEl !== undefined) {
      pollPrivacyNoteEl = elements.pollPrivacyNoteEl;
    }
    if (elements.pollCopyEl !== undefined) pollCopyEl = elements.pollCopyEl;
    if (elements.pollCloseEl !== undefined) pollCloseEl = elements.pollCloseEl;
    if (elements.pollClearEl !== undefined) pollClearEl = elements.pollClearEl;
    if (elements.pollNewEl !== undefined) pollNewEl = elements.pollNewEl;
    if (elements.pollFormEl !== undefined) pollFormEl = elements.pollFormEl;
    if (elements.pollQuestionInputEl !== undefined) {
      pollQuestionInputEl = elements.pollQuestionInputEl;
    }
    if (elements.pollOptionRows !== undefined) pollOptionRows = elements.pollOptionRows;
    if (elements.pollCancelEl !== undefined) pollCancelEl = elements.pollCancelEl;
    if (elements.pollErrorEl !== undefined) pollErrorEl = elements.pollErrorEl;
    if (elements.notesToggleEl !== undefined) notesToggleEl = elements.notesToggleEl;
    if (elements.notesBodyEl !== undefined) notesBodyEl = elements.notesBodyEl;
    if (elements.notesSummaryEl !== undefined) notesSummaryEl = elements.notesSummaryEl;
    if (elements.notesMetaEl !== undefined) notesMetaEl = elements.notesMetaEl;
    if (elements.notesSaveStateEl !== undefined) notesSaveStateEl = elements.notesSaveStateEl;
    if (elements.notesLockNoticeEl !== undefined) notesLockNoticeEl = elements.notesLockNoticeEl;
    if (elements.notesConflictBannerEl !== undefined) {
      notesConflictBannerEl = elements.notesConflictBannerEl;
    }
    if (elements.notesConflictTextEl !== undefined) {
      notesConflictTextEl = elements.notesConflictTextEl;
    }
    if (elements.notesLoadLatestEl !== undefined) {
      notesLoadLatestEl = elements.notesLoadLatestEl;
    }
    if (elements.notesTitleInputEl !== undefined) notesTitleInputEl = elements.notesTitleInputEl;
    if (elements.notesBodyInputEl !== undefined) notesBodyInputEl = elements.notesBodyInputEl;
    if (elements.notesSaveEl !== undefined) notesSaveEl = elements.notesSaveEl;
    if (elements.notesCopyEl !== undefined) notesCopyEl = elements.notesCopyEl;
    if (elements.notesClearEl !== undefined) notesClearEl = elements.notesClearEl;
    if (elements.boardToggleEl !== undefined) boardToggleEl = elements.boardToggleEl;
    if (elements.boardBodyEl !== undefined) boardBodyEl = elements.boardBodyEl;
    if (elements.boardSummaryEl !== undefined) boardSummaryEl = elements.boardSummaryEl;
    if (elements.boardLockNoticeEl !== undefined) boardLockNoticeEl = elements.boardLockNoticeEl;
    if (elements.boardToolSelectEl !== undefined) boardToolSelectEl = elements.boardToolSelectEl;
    if (elements.boardToolHandEl !== undefined) boardToolHandEl = elements.boardToolHandEl;
    if (elements.boardToolPenEl !== undefined) boardToolPenEl = elements.boardToolPenEl;
    if (elements.boardToolEraserEl !== undefined) boardToolEraserEl = elements.boardToolEraserEl;
    if (elements.boardToolStickyEl !== undefined) boardToolStickyEl = elements.boardToolStickyEl;
    if (elements.boardToolTextEl !== undefined) boardToolTextEl = elements.boardToolTextEl;
    if (elements.boardToolRectEl !== undefined) boardToolRectEl = elements.boardToolRectEl;
    if (elements.boardToolCircleEl !== undefined) boardToolCircleEl = elements.boardToolCircleEl;
    if (elements.boardToolArrowEl !== undefined) boardToolArrowEl = elements.boardToolArrowEl;
    if (elements.boardToolImageEl !== undefined) boardToolImageEl = elements.boardToolImageEl;
    if (elements.boardColorSwatchEls !== undefined) {
      boardColorSwatchEls = elements.boardColorSwatchEls;
    }
    if (elements.boardAddCenterEl !== undefined) boardAddCenterEl = elements.boardAddCenterEl;
    if (elements.boardUndoEl !== undefined) boardUndoEl = elements.boardUndoEl;
    if (elements.boardRedoEl !== undefined) boardRedoEl = elements.boardRedoEl;
    if (elements.boardClearEl !== undefined) boardClearEl = elements.boardClearEl;
    if (elements.boardClearConfirmWrapEl !== undefined) {
      boardClearConfirmWrapEl = elements.boardClearConfirmWrapEl;
    }
    if (elements.boardClearConfirmEl !== undefined) {
      boardClearConfirmEl = elements.boardClearConfirmEl;
    }
    if (elements.boardClearCancelEl !== undefined) {
      boardClearCancelEl = elements.boardClearCancelEl;
    }
    if (elements.boardPageDeleteConfirmWrapEl !== undefined) {
      boardPageDeleteConfirmWrapEl = elements.boardPageDeleteConfirmWrapEl;
    }
    if (elements.boardPageDeleteConfirmLabelEl !== undefined) {
      boardPageDeleteConfirmLabelEl = elements.boardPageDeleteConfirmLabelEl;
    }
    if (elements.boardPageDeleteConfirmEl !== undefined) {
      boardPageDeleteConfirmEl = elements.boardPageDeleteConfirmEl;
    }
    if (elements.boardPageDeleteCancelEl !== undefined) {
      boardPageDeleteCancelEl = elements.boardPageDeleteCancelEl;
    }
    if (elements.boardExportEl !== undefined) boardExportEl = elements.boardExportEl;
    if (elements.boardPagesTabsEl !== undefined) {
      if (elements.boardPagesTabsEl !== boardPagesTabsEl) {
        boardPageTablist.setTablist(elements.boardPagesTabsEl);
        activeRenameInputPageId = null;
        renameInputSettled = false;
      }
      boardPagesTabsEl = elements.boardPagesTabsEl;
    }
    let boardPageActionsRebound = false;
    if (elements.boardPageActionsEl !== undefined) {
      boardPageActionsEl = elements.boardPageActionsEl;
    }
    if (elements.boardPageRenameEl !== undefined) {
      if (elements.boardPageRenameEl !== boardPageRenameEl) boardPageActionsRebound = true;
      boardPageRenameEl = elements.boardPageRenameEl;
    }
    if (elements.boardPageRenameInputEl !== undefined) {
      if (elements.boardPageRenameInputEl !== boardPageRenameInputEl) {
        boardPageActionsRebound = true;
        activeRenameInputPageId = null;
        renameInputSettled = false;
      }
      boardPageRenameInputEl = elements.boardPageRenameInputEl;
    }
    if (elements.boardPageDeleteEl !== undefined) {
      if (elements.boardPageDeleteEl !== boardPageDeleteEl) boardPageActionsRebound = true;
      boardPageDeleteEl = elements.boardPageDeleteEl;
    }
    if (boardPageActionsRebound) {
      bindBoardPageActionListeners();
    }
    if (elements.boardPagesCountEl !== undefined) boardPagesCountEl = elements.boardPagesCountEl;
    if (elements.boardPageAddEl !== undefined) boardPageAddEl = elements.boardPageAddEl;
    if (elements.boardStageEl !== undefined) boardStageEl = elements.boardStageEl;
    if (elements.boardImagesLayerEl !== undefined) {
      boardImagesLayerEl = elements.boardImagesLayerEl;
    }
    if (elements.boardCanvasEl !== undefined) {
      if (elements.boardCanvasEl !== boardCanvasEl) {
        boardBackingCanvas = null;
        boardBackingCtx = null;
        resetBoardRenderCache();
      }
      boardCanvasEl = elements.boardCanvasEl;
    }
    if (elements.boardItemsLayerEl !== undefined) {
      if (elements.boardItemsLayerEl !== boardItemsLayerEl) {
        clearBoardItemNodes();
      }
      boardItemsLayerEl = elements.boardItemsLayerEl;
    }
    if (elements.boardCursorsLayerEl !== undefined) {
      boardCursorsLayerEl = elements.boardCursorsLayerEl;
    }
    if (elements.boardZoomOutEl !== undefined) boardZoomOutEl = elements.boardZoomOutEl;
    if (elements.boardZoomLabelEl !== undefined) boardZoomLabelEl = elements.boardZoomLabelEl;
    if (elements.boardZoomInEl !== undefined) boardZoomInEl = elements.boardZoomInEl;
    if (elements.boardFitEl !== undefined) boardFitEl = elements.boardFitEl;
    if (elements.boardFollowEl !== undefined) boardFollowEl = elements.boardFollowEl;
    if (elements.boardCursorsToggleEl !== undefined) {
      boardCursorsToggleEl = elements.boardCursorsToggleEl;
    }
    if (elements.boardMinimapCanvasEl !== undefined) {
      if (elements.boardMinimapCanvasEl !== boardMinimapCanvasEl) {
        invalidateWhiteboardMinimapCache(boardMinimapCanvasEl);
        invalidateWhiteboardMinimapCache(elements.boardMinimapCanvasEl);
      }
      boardMinimapCanvasEl = elements.boardMinimapCanvasEl;
    }
    if (elements.boardStatusEl !== undefined) boardStatusEl = elements.boardStatusEl;
    if (elements.screenToggleEl !== undefined) screenToggleEl = elements.screenToggleEl;
    if (elements.screenBodyEl !== undefined) screenBodyEl = elements.screenBodyEl;
    if (elements.screenSummaryEl !== undefined) screenSummaryEl = elements.screenSummaryEl;
    if (elements.screenLivePillEl !== undefined) screenLivePillEl = elements.screenLivePillEl;
    if (elements.screenLiveLabelEl !== undefined) screenLiveLabelEl = elements.screenLiveLabelEl;
    if (elements.screenTelemetryEl !== undefined) screenTelemetryEl = elements.screenTelemetryEl;
    if (elements.screenSwitcherEl !== undefined) screenSwitcherEl = elements.screenSwitcherEl;
    if (elements.screenSharerTabsEl !== undefined) {
      if (elements.screenSharerTabsEl !== screenSharerTabsEl) {
        screenSharerTablist.setTablist(elements.screenSharerTabsEl);
      }
      screenSharerTabsEl = elements.screenSharerTabsEl;
    }
    if (elements.screenSwitcherHintEl !== undefined) {
      screenSwitcherHintEl = elements.screenSwitcherHintEl;
    }
    if (elements.screenStageEl !== undefined) {
      if (elements.screenStageEl !== screenStageEl) {
        screenFullscreenFocus.exit();
        wasScreenFullscreen = false;
      }
      screenStageEl = elements.screenStageEl;
    }
    if (elements.screenVideoEl !== undefined) screenVideoEl = elements.screenVideoEl;
    if (elements.screenAnnotationCanvasEl !== undefined) {
      screenAnnotationCanvasEl = elements.screenAnnotationCanvasEl;
    }
    if (elements.screenPointersLayerEl !== undefined) {
      screenPointersLayerEl = elements.screenPointersLayerEl;
    }
    if (elements.screenOverlayEl !== undefined) screenOverlayEl = elements.screenOverlayEl;
    if (elements.screenOverlayTitleEl !== undefined) {
      screenOverlayTitleEl = elements.screenOverlayTitleEl;
    }
    if (elements.screenOverlayDetailEl !== undefined) {
      screenOverlayDetailEl = elements.screenOverlayDetailEl;
    }
    if (elements.screenOverlayReconnectBtnEl !== undefined) {
      screenOverlayReconnectBtnEl = elements.screenOverlayReconnectBtnEl;
    }
    if (elements.screenShareBtnEl !== undefined) screenShareBtnEl = elements.screenShareBtnEl;
    if (elements.screenAudioToggleLabelEl !== undefined) {
      screenAudioToggleLabelEl = elements.screenAudioToggleLabelEl;
    }
    if (elements.screenAudioToggleEl !== undefined) {
      screenAudioToggleEl = elements.screenAudioToggleEl;
    }
    if (elements.screenReconnectBtnEl !== undefined) {
      screenReconnectBtnEl = elements.screenReconnectBtnEl;
    }
    if (elements.screenStopBtnEl !== undefined) screenStopBtnEl = elements.screenStopBtnEl;
    if (elements.screenForceStopBtnEl !== undefined) {
      screenForceStopBtnEl = elements.screenForceStopBtnEl;
    }
    if (elements.screenAnnotateOffEl !== undefined) {
      screenAnnotateOffEl = elements.screenAnnotateOffEl;
    }
    if (elements.screenAnnotatePointerEl !== undefined) {
      screenAnnotatePointerEl = elements.screenAnnotatePointerEl;
    }
    if (elements.screenAnnotateDrawEl !== undefined) {
      screenAnnotateDrawEl = elements.screenAnnotateDrawEl;
    }
    if (elements.screenAnnotateHintEl !== undefined) {
      screenAnnotateHintEl = elements.screenAnnotateHintEl;
    }
    if (elements.screenFsToolbarEl !== undefined) {
      screenFsToolbarEl = elements.screenFsToolbarEl;
    }
    if (elements.screenFsAnnotateOffEl !== undefined) {
      screenFsAnnotateOffEl = elements.screenFsAnnotateOffEl;
    }
    if (elements.screenFsAnnotatePointerEl !== undefined) {
      screenFsAnnotatePointerEl = elements.screenFsAnnotatePointerEl;
    }
    if (elements.screenFsAnnotateDrawEl !== undefined) {
      screenFsAnnotateDrawEl = elements.screenFsAnnotateDrawEl;
    }
    if (elements.screenFsAnnotateHintEl !== undefined) {
      screenFsAnnotateHintEl = elements.screenFsAnnotateHintEl;
    }
    if (elements.screenFsLockDividerEl !== undefined) {
      screenFsLockDividerEl = elements.screenFsLockDividerEl;
    }
    if (elements.screenFsLockBadgeEl !== undefined) {
      screenFsLockBadgeEl = elements.screenFsLockBadgeEl;
    }
    if (elements.screenFsLockTextEl !== undefined) {
      screenFsLockTextEl = elements.screenFsLockTextEl;
    }
    if (elements.screenFsExitBtnEl !== undefined) {
      screenFsExitBtnEl = elements.screenFsExitBtnEl;
    }
    if (elements.screenAudioControlsEl !== undefined) {
      screenAudioControlsEl = elements.screenAudioControlsEl;
    }
    if (elements.screenAudioMuteBtnEl !== undefined) {
      screenAudioMuteBtnEl = elements.screenAudioMuteBtnEl;
    }
    if (elements.screenAudioStatusEl !== undefined) {
      screenAudioStatusEl = elements.screenAudioStatusEl;
    }
    if (elements.screenAudioVolumeEl !== undefined) {
      screenAudioVolumeEl = elements.screenAudioVolumeEl;
    }
    if (elements.screenAutoplayPromptEl !== undefined) {
      screenAutoplayPromptEl = elements.screenAutoplayPromptEl;
    }
    if (elements.screenUnmuteBtnEl !== undefined) {
      screenUnmuteBtnEl = elements.screenUnmuteBtnEl;
    }
    if (elements.screenFullscreenBtnEl !== undefined) {
      screenFullscreenBtnEl = elements.screenFullscreenBtnEl;
    }
    if (elements.screenPipBtnEl !== undefined) screenPipBtnEl = elements.screenPipBtnEl;
    if (elements.slidePointerToggleEl !== undefined) {
      slidePointerToggleEl = elements.slidePointerToggleEl;
    }
    if (elements.slidePointerOverlayEl !== undefined) {
      slidePointerOverlayEl = elements.slidePointerOverlayEl;
    }
    if (elements.slidePointerCursorEl !== undefined) {
      slidePointerCursorEl = elements.slidePointerCursorEl;
    }
    if (elements.slidePointerLabelEl !== undefined) {
      slidePointerLabelEl = elements.slidePointerLabelEl;
    }
    resetTimerRenderCache();
    invalidateSlideBodyRect();
    invalidateBoardRects();
    syncDisclosurePanel(slideToggleEl, slideBodyEl, slideExpanded);
    syncDisclosurePanel(screenToggleEl, screenBodyEl, screenExpanded);
    syncDisclosurePanel(watchToggleEl, watchBodyEl, watchExpanded);
    syncDisclosurePanel(timerToggleEl, timerBodyEl, timerExpanded);
    syncDisclosurePanel(pollToggleEl, pollBodyEl, pollExpanded);
    syncDisclosurePanel(notesToggleEl, notesBodyEl, notesExpanded);
    syncDisclosurePanel(boardToggleEl, boardBodyEl, boardExpanded);
    syncTabRovingState();
    syncMeetingDrawerState();
    shell.render();
  }

  setSlideExpanded(false);
  setScreenExpanded(false);
  setWatchExpanded(false);
  setTimerExpanded(false);
  setPollExpanded(false);
  setNotesExpanded(false);
  setBoardExpanded(false);

  return {
    getActiveZone: shell.getActiveZone,
    getActiveSpotlightZone: shell.getActiveSpotlightZone,
    setActiveZone: shell.setActiveZone,
    bindMeetingElements,
    collapsePanels,
    setDeckPanelOpen,
    toggleDeckPanel,
    setDeckResetConfirmOpen,
    cancelDeckResetConfirm,
    setBoardClearConfirmOpen,
    cancelBoardClearConfirm,
    setBoardPageDeleteConfirmPageId,
    cancelBoardPageDeleteConfirm,
    getBoardPageDeleteConfirmPageId,
    handleEscape,
    setSlideExpanded,
    setScreenExpanded,
    setWatchExpanded,
    setTimerExpanded,
    setPollExpanded,
    setNotesExpanded,
    setBoardExpanded,
    toggleSlideExpanded,
    toggleScreenExpanded,
    toggleWatchExpanded,
    toggleTimerExpanded,
    togglePollExpanded,
    toggleNotesExpanded,
    toggleBoardExpanded,
    setPollComposerOpen,
    setNotesDirty,
    isNotesDirty: () => notesDirty,
    selectTimerDuration,
    isSelectedDurationDirty: () => selectedDurationDirty,
    sync: shell.sync,
    syncSlide,
    syncScreen,
    syncWatch,
    setWatchError,
    toggleScreenAudioMute,
    setScreenAudioVolume,
    unmuteScreenAudioFromPrompt,
    retrySlideImage,
    syncPresenter,
    syncPoll,
    syncTimer,
    syncNotes,
    syncBoard,
    syncBoardCamera,
    syncBoardCursors,
    syncBoardPreview,
    isBoardExpanded: () => boardExpanded,
    syncPointer,
    getSlideBodyRect,
    invalidateSlideBodyRect,
    getBoardStageRect,
    getBoardCanvasRect,
    invalidateBoardRects,
    syncDrawerTabsOverflow,
    refreshLocale: () => {
      shell.refreshLocale();
      syncDrawerTabsOverflow();
    },
    clearSlideImageCache,
    reset() {
      clearSlideImageCache();
      invalidateSlideBodyRect();
      invalidateBoardRects();
      shell.reset();
    },
  };
}

export function evaluateMeetingSlideFeedback({
  self,
  spot,
  presenterId = null,
  blockedPeers = null,
  quietMode = false,
}) {
  const isNearby =
    Boolean(self && spot) &&
    Math.hypot(self.x - spot.x, self.north - spot.north) <= spot.radius + 4 &&
    Math.abs(self.floor - spot.floor) <= 2.4;
  const isPresenter = Boolean(self && presenterId && presenterId === self.id);
  const isBlocked = Boolean(presenterId && blockedPeers?.has(presenterId));
  const shouldPlayEffects = !isBlocked && isNearby && (isPresenter || !quietMode);
  const shouldShowToast = !isBlocked && (isPresenter || (isNearby && !quietMode));
  return {
    isNearby,
    isPresenter,
    isBlocked,
    shouldPlayEffects,
    shouldShowToast,
  };
}

function resolveMeetingSpot(packet, meetingSpots) {
  if (!packet || typeof packet.spotId !== 'string' || !packet.spotId) return null;
  return meetingSpots.find((s) => s.id === packet.spotId && s.kind === 'meeting') ?? null;
}

function resolveMeetingActorName(explicitName, actorId, others, self) {
  return typeof explicitName === 'string' && explicitName.trim()
    ? explicitName.trim()
    : others?.get?.(actorId)?.name || self?.name || '';
}

function dispatchMeetingToast(title, detail, dedupeKey, { showToast, announcer, announcement }) {
  if (announcer) {
    showToast?.(title, detail, { announce: false });
    announcer.announcePolite(announcement ?? detail, { dedupeKey, forceRepeat: true });
  } else {
    showToast?.(title, detail);
  }
}

function dispatchMeetingPacketFeedback(
  packet,
  spot,
  dedupeKey,
  { self, others, blockedPeers, quietMode, showToast, announcer, canShowToast = true, onEffects },
  buildToast,
) {
  const presenterId = packet.presenterId ?? packet.actorId;
  const { shouldPlayEffects, shouldShowToast } = evaluateMeetingSlideFeedback({
    self,
    spot,
    presenterId,
    blockedPeers,
    quietMode,
  });
  if (shouldPlayEffects) onEffects?.();
  if (!shouldShowToast || !canShowToast) return;
  const actorName = resolveMeetingActorName(
    packet.presenterName ?? packet.actorName,
    presenterId,
    others,
    self,
  );
  const { title, detail, announcement } = buildToast(actorName);
  dispatchMeetingToast(title, detail, dedupeKey, { showToast, announcer, announcement });
}

function hydrateMeetingMap(targetMap, rawEntries, normalizeEntry) {
  targetMap.clear();
  if (!rawEntries || typeof rawEntries !== 'object') return;
  for (const [spotId, entry] of Object.entries(rawEntries)) {
    const normalized = normalizeEntry(entry);
    if (normalized) targetMap.set(spotId, normalized);
  }
}

export function applyMeetingSlidePacket(
  packet,
  {
    spots: meetingSpots = spots,
    self = null,
    others = null,
    blockedPeers = null,
    quietMode = false,
    world = null,
    playBell = null,
    showToast = null,
    announcer = null,
    onSlideUpdated = null,
    t: translate = t,
  } = {},
) {
  if (!packet || !Number.isInteger(packet.slideIndex)) return false;
  const spot = resolveMeetingSpot(packet, meetingSpots);
  if (!spot) return false;
  const slide = world?.setMeetingSlide?.(spot.id, packet.slideIndex);
  if (slide) {
    onSlideUpdated?.(slide, spot);
  }
  dispatchMeetingPacketFeedback(
    packet,
    spot,
    MEETING_SLIDE_ANNOUNCE_KEY,
    {
      self,
      others,
      blockedPeers,
      quietMode,
      showToast,
      announcer,
      canShowToast: Boolean(slide),
      onEffects: () => {
        playBell?.();
        world?.celebrate?.('meeting_slide', spot.x, spot.north, spot.floor);
      },
    },
    (presenter) => ({
      title: translate('toast.meetingTitle'),
      detail: translate('toast.meetingSyncedDetail', {
        presenter,
        current: slide.index + 1,
        total: slide.total,
        title: slide.title,
      }),
      announcement: announcer
        ? formatMeetingSlideAnnouncement(slide, { presenter, t: translate })
        : undefined,
    }),
  );
  return true;
}

export function applyMeetingDeckPacket(
  packet,
  {
    spots: meetingSpots = spots,
    self = null,
    others = null,
    blockedPeers = null,
    quietMode = false,
    world = null,
    playBell = null,
    showToast = null,
    announcer = null,
    onDeckUpdated = null,
    t: translate = t,
  } = {},
) {
  if (
    !packet ||
    (packet.action !== 'upload' &&
      packet.action !== 'reset' &&
      packet.action !== 'sync' &&
      packet.action !== 'update_alt')
  ) {
    return false;
  }
  const spot = resolveMeetingSpot(packet, meetingSpots);
  if (!spot) return false;
  const expectsDeck =
    packet.action === 'upload' || packet.action === 'sync' || packet.action === 'update_alt';
  const normalizedDeck = expectsDeck ? normalizeMeetingDeckMetadata(packet.deck) : null;
  if ((packet.action === 'upload' || packet.action === 'update_alt') && !normalizedDeck)
    return false;
  const slideIndex = Number.isInteger(packet.slideIndex) ? packet.slideIndex : 0;
  const slide = world?.setMeetingDeck?.(spot.id, normalizedDeck, slideIndex) ?? null;
  onDeckUpdated?.(normalizedDeck, slide, spot, packet.action);
  if (packet.action === 'sync') {
    return true;
  }
  const activeSlide = slide ?? normalizedDeck?.slides?.[slideIndex] ?? normalizedDeck?.slides?.[0];
  const updatedAlt = typeof activeSlide?.alt === 'string' ? activeSlide.alt.trim() : '';
  const slideTitle = activeSlide?.title || normalizedDeck?.slides?.[0]?.title || '';
  dispatchMeetingPacketFeedback(
    packet,
    spot,
    MEETING_DECK_ANNOUNCE_KEY,
    {
      self,
      others,
      blockedPeers,
      quietMode,
      showToast,
      announcer,
      onEffects:
        packet.action === 'update_alt'
          ? null
          : () => {
              playBell?.();
              world?.celebrate?.('meeting_slide', spot.x, spot.north, spot.floor);
            },
    },
    (presenter) => ({
      title: translate('toast.meetingTitle'),
      detail:
        packet.action === 'reset'
          ? translate('meeting.deckResetToast', { presenter })
          : packet.action === 'update_alt'
            ? translate('meeting.slideAltUpdatedToast', { presenter })
            : translate('meeting.deckUploadedToast', {
                presenter,
                title: normalizedDeck.title,
                count: normalizedDeck.slides.length,
              }),
      announcement:
        packet.action === 'reset'
          ? translate('meeting.deckResetAnnounce', { presenter })
          : packet.action === 'update_alt'
            ? updatedAlt
              ? translate('meeting.slideAltUpdatedAnnounce', {
                  presenter,
                  slideTitle,
                  alt: updatedAlt,
                })
              : translate('meeting.slideAltClearedAnnounce', {
                  presenter,
                  slideTitle,
                })
            : translate('meeting.deckUploadedAnnounce', {
                presenter,
                title: normalizedDeck.title,
                count: normalizedDeck.slides.length,
                slideTitle,
              }),
    }),
  );
  return true;
}

function stripFileExtension(filename) {
  return String(filename ?? '')
    .replace(/\.[^./\\]+$/, '')
    .replace(/[_-]+/g, ' ')
    .trim();
}

function isDisallowedDeckFile(file) {
  const type = String(file?.type ?? '').toLowerCase();
  const name = String(file?.name ?? '').toLowerCase();
  return (
    type.includes('svg') ||
    type.includes('html') ||
    name.endsWith('.svg') ||
    name.endsWith('.svgz') ||
    name.endsWith('.html') ||
    name.endsWith('.htm')
  );
}

function isMarkdownDeckFile(file) {
  const type = String(file?.type ?? '').toLowerCase();
  const name = String(file?.name ?? '').toLowerCase();
  return (
    type === 'text/markdown' ||
    type === 'text/x-markdown' ||
    name.endsWith('.md') ||
    name.endsWith('.markdown')
  );
}

function isPdfDeckFile(file) {
  const type = String(file?.type ?? '').toLowerCase();
  const name = String(file?.name ?? '').toLowerCase();
  return type === 'application/pdf' || type === 'application/x-pdf' || name.endsWith('.pdf');
}

export function buildMeetingDeckUploadRequest(payload) {
  const hasImageSlide =
    Array.isArray(payload?.slides) && payload.slides.some((slide) => slide?.kind === 'image');
  if (!hasImageSlide) {
    return {
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
    };
  }
  const formData = new FormData();
  const manifest = {
    title: typeof payload.title === 'string' ? payload.title : '',
    slides: payload.slides.map((slide) => ({
      kind: slide.kind,
      title: slide.title ?? '',
      alt: slide.alt ?? '',
      mimeType: slide.mimeType ?? '',
    })),
  };
  formData.append('manifest', JSON.stringify(manifest));
  for (let i = 0; i < payload.slides.length; i++) {
    const slide = payload.slides[i];
    const mimeType = slide.mimeType || 'application/octet-stream';
    const ext = mimeType === 'image/jpeg' ? 'jpg' : mimeType === 'image/webp' ? 'webp' : 'png';
    const blob =
      slide.bytes instanceof Blob ? slide.bytes : new Blob([slide.bytes], { type: mimeType });
    formData.append('slides', blob, `slide-${i + 1}.${ext}`);
  }
  return {
    headers: {},
    body: formData,
  };
}

async function downscaleImageFileForDeck(file) {
  const rawBuffer = await file.arrayBuffer();
  const rawBytes = new Uint8Array(rawBuffer);
  const detectedMime = detectImageMimeFromMagicBytes(rawBytes);
  if (!detectedMime) {
    return { ok: false, error: 'unsupported_media_type' };
  }
  if (
    typeof document === 'undefined' ||
    typeof document.createElement !== 'function' ||
    (typeof createImageBitmap !== 'function' && typeof Image !== 'function')
  ) {
    return { ok: true, bytes: rawBytes, mimeType: detectedMime };
  }
  let source = null;
  let objectUrl = null;
  try {
    if (typeof createImageBitmap === 'function') {
      source = await createImageBitmap(file);
    } else if (typeof URL?.createObjectURL === 'function') {
      objectUrl = URL.createObjectURL(file);
      source = await new Promise((resolve, reject) => {
        const img = new Image();
        img.onload = () => resolve(img);
        img.onerror = () => reject(new Error('image_decode_failed'));
        img.src = objectUrl;
      });
    }
    if (!source) {
      return { ok: true, bytes: rawBytes, mimeType: detectedMime };
    }
    const srcW = source.width || source.naturalWidth || 0;
    const srcH = source.height || source.naturalHeight || 0;
    if (
      !srcW ||
      !srcH ||
      (srcW <= MEETING_DECK_MAX_IMAGE_WIDTH && srcH <= MEETING_DECK_MAX_IMAGE_HEIGHT)
    ) {
      return { ok: true, bytes: rawBytes, mimeType: detectedMime };
    }
    const scale = Math.min(
      MEETING_DECK_MAX_IMAGE_WIDTH / srcW,
      MEETING_DECK_MAX_IMAGE_HEIGHT / srcH,
    );
    const targetW = Math.max(1, Math.round(srcW * scale));
    const targetH = Math.max(1, Math.round(srcH * scale));
    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      return { ok: true, bytes: rawBytes, mimeType: detectedMime };
    }
    ctx.drawImage(source, 0, 0, targetW, targetH);
    const targetMime = detectedMime === 'image/png' ? 'image/png' : detectedMime;
    const blob = await new Promise((resolve) =>
      canvas.toBlob(resolve, targetMime, targetMime === 'image/png' ? undefined : 0.88),
    );
    if (!blob) {
      return { ok: true, bytes: rawBytes, mimeType: detectedMime };
    }
    const scaledBytes = new Uint8Array(await blob.arrayBuffer());
    const scaledMime = detectImageMimeFromMagicBytes(scaledBytes);
    if (!scaledMime) {
      return { ok: true, bytes: rawBytes, mimeType: detectedMime };
    }
    return { ok: true, bytes: scaledBytes, mimeType: scaledMime };
  } catch {
    return { ok: true, bytes: rawBytes, mimeType: detectedMime };
  } finally {
    source?.close?.();
    if (objectUrl && typeof URL?.revokeObjectURL === 'function') {
      URL.revokeObjectURL(objectUrl);
    }
  }
}

export async function prepareCustomSlideDeckUpload(
  fileList,
  {
    downscaleImage = downscaleImageFileForDeck,
    descriptions = null,
    rasterizePdf = null,
    signal = null,
    onPdfProgress = null,
    onPdfPageCapExceeded = null,
    allowPdfTruncate = false,
  } = {},
) {
  const files = Array.from(fileList ?? []).filter(Boolean);
  if (files.length === 0) {
    return { ok: false, error: 'deck_empty' };
  }
  for (const file of files) {
    if (isDisallowedDeckFile(file)) {
      return { ok: false, error: 'unsupported_media_type' };
    }
  }
  const hasPdf = files.some(isPdfDeckFile);
  if (hasPdf) {
    if (files.length > 1) {
      return { ok: false, error: 'pdf_mixed_selection' };
    }
    const pdfFile = files[0];
    const rasterize =
      typeof rasterizePdf === 'function'
        ? rasterizePdf
        : (await import('./pdf-deck-rasterizer.js')).rasterizePdfDeck;
    return rasterize(pdfFile, {
      maxSlides: MEETING_DECK_MAX_SLIDES,
      maxTotalBytes: MEETING_DECK_MAX_TOTAL_BYTES,
      maxImageWidth: MEETING_DECK_MAX_IMAGE_WIDTH,
      maxImageHeight: MEETING_DECK_MAX_IMAGE_HEIGHT,
      signal,
      onProgress: onPdfProgress,
      onPageCapExceeded: onPdfPageCapExceeded,
      allowTruncate: allowPdfTruncate,
    });
  }
  const hasMarkdown = files.some(isMarkdownDeckFile);
  if (hasMarkdown) {
    if (files.length > 1) {
      return { ok: false, error: 'unsupported_media_type' };
    }
    const mdFile = files[0];
    if (typeof mdFile.size === 'number' && mdFile.size > MEETING_DECK_MAX_MARKDOWN_BYTES) {
      return { ok: false, error: 'deck_too_large' };
    }
    const markdown = await mdFile.text();
    const rawBytes = new TextEncoder().encode(markdown).byteLength;
    if (rawBytes > MEETING_DECK_MAX_MARKDOWN_BYTES) {
      return { ok: false, error: 'deck_too_large' };
    }
    const deckTitle = stripFileExtension(mdFile.name);
    const parsed = parseMarkdownSlideDeck(markdown, { deckTitle });
    if (!parsed.ok) {
      return { ok: false, error: parsed.error };
    }
    return {
      ok: true,
      payload: {
        title: parsed.title,
        markdown,
      },
    };
  }
  if (files.length > MEETING_DECK_MAX_SLIDES) {
    return { ok: false, error: 'deck_too_many_slides' };
  }
  const slides = [];
  let totalBytes = 0;
  for (let i = 0; i < files.length; i++) {
    const file = files[i];
    if (file.type && !isAllowedMeetingDeckImageMime(file.type)) {
      return { ok: false, error: 'unsupported_media_type' };
    }
    const processed = await downscaleImage(file);
    if (!processed?.ok) {
      return { ok: false, error: processed?.error || 'unsupported_media_type' };
    }
    totalBytes += processed.bytes.byteLength;
    if (totalBytes > MEETING_DECK_MAX_TOTAL_BYTES) {
      return { ok: false, error: 'deck_too_large' };
    }
    const baseName = stripFileExtension(file.name);
    const rawDescription = Array.isArray(descriptions) ? descriptions[i] : '';
    const alt = normalizeMeetingSlideText(rawDescription ?? '', MEETING_SLIDE_ALT_MAX_LENGTH);
    slides.push({
      kind: 'image',
      title: baseName || `Slide ${i + 1}`,
      alt,
      mimeType: processed.mimeType,
      bytes: processed.bytes,
    });
  }
  return {
    ok: true,
    payload: {
      title: slides[0]?.title || 'Custom Deck',
      slides,
    },
  };
}

export function applyMeetingPresenterPacket(
  packet,
  {
    spots: meetingSpots = spots,
    self = null,
    blockedPeers = null,
    quietMode = false,
    meetingPresenters = null,
    onPresenterUpdated = null,
    announcer = null,
    t: translate = t,
  } = {},
) {
  const spot = resolveMeetingSpot(packet, meetingSpots);
  if (!spot) return false;
  const lock = normalizeMeetingPresenter(packet);
  if (meetingPresenters) {
    if (lock) {
      meetingPresenters.set(spot.id, lock);
    } else {
      meetingPresenters.delete(spot.id);
    }
  }
  onPresenterUpdated?.(lock, spot);
  if (announcer && self) {
    const isNearby =
      Math.hypot(self.x - spot.x, self.north - spot.north) <= spot.radius + 4 &&
      Math.abs(self.floor - spot.floor) <= 2.4;
    if (isNearby) {
      if (lock) {
        const isSelf = lock.presenterId === self.id;
        const isBlocked = Boolean(blockedPeers?.has(lock.presenterId));
        if (!isBlocked && (isSelf || !quietMode)) {
          announcer.announcePolite(
            translate('meeting.presenterClaimedAnnounce', { name: lock.presenterName || '' }),
            { dedupeKey: MEETING_PRESENTER_ANNOUNCE_KEY, forceRepeat: true },
          );
        }
      } else if (!quietMode) {
        announcer.announcePolite(translate('meeting.presenterReleasedAnnounce'), {
          dedupeKey: MEETING_PRESENTER_ANNOUNCE_KEY,
          forceRepeat: true,
        });
      }
    }
  }
  return true;
}

export function applyMeetingPollPacket(
  packet,
  {
    spots: meetingSpots = spots,
    self = null,
    others = null,
    blockedPeers = null,
    quietMode = false,
    meetingPolls = null,
    onPollUpdated = null,
    showToast = null,
    announcer = null,
    t: translate = t,
  } = {},
) {
  if (!packet) return false;
  const action = packet.action;
  if (action !== 'create' && action !== 'vote' && action !== 'close' && action !== 'clear') {
    return false;
  }
  const spot = resolveMeetingSpot(packet, meetingSpots);
  if (!spot) return false;
  const poll = action === 'clear' ? null : normalizeMeetingPoll(packet.poll);
  if (action !== 'clear' && !poll) return false;
  if (meetingPolls) {
    if (poll) {
      meetingPolls.set(spot.id, poll);
    } else {
      meetingPolls.delete(spot.id);
    }
  }
  onPollUpdated?.(poll, spot, action);
  if (action === 'vote') return true;

  dispatchMeetingPacketFeedback(
    packet,
    spot,
    MEETING_POLL_ANNOUNCE_KEY,
    { self, others, blockedPeers, quietMode, showToast, announcer },
    (actorName) => ({
      title: translate('meeting.pollLabel'),
      detail:
        action === 'create'
          ? translate('meeting.pollCreatedToast', { name: actorName, question: poll.question })
          : action === 'close'
            ? translate('meeting.pollClosedToast', { name: actorName })
            : translate('meeting.pollClearedToast', { name: actorName }),
    }),
  );
  return true;
}

export function applyMeetingTimerPacket(
  packet,
  {
    spots: meetingSpots = spots,
    self = null,
    others = null,
    blockedPeers = null,
    quietMode = false,
    meetingTimers = null,
    onTimerUpdated = null,
    showToast = null,
    announcer = null,
    nowFn = () => Date.now(),
    t: translate = t,
  } = {},
) {
  if (!packet) return false;
  const action = packet.action;
  if (action !== 'start' && action !== 'pause' && action !== 'reset') return false;
  const spot = resolveMeetingSpot(packet, meetingSpots);
  if (!spot) return false;
  if (!packet.timer || typeof packet.timer !== 'object') return false;

  const localNow = nowFn();
  const normalized = normalizeMeetingTimer(packet.timer, {
    serverNow: packet.serverNow,
    localNow,
  });
  meetingTimers?.set(spot.id, normalized);
  onTimerUpdated?.(normalized, spot, action);

  dispatchMeetingPacketFeedback(
    packet,
    spot,
    MEETING_TIMER_ANNOUNCE_KEY,
    { self, others, blockedPeers, quietMode, showToast, announcer },
    (actorName) => {
      const clock = formatMeetingTimerClock(computeMeetingTimerRemainingMs(normalized, localNow));
      return {
        title: translate('meeting.timerLabel'),
        detail:
          action === 'start'
            ? translate('meeting.timerStartedToast', { name: actorName, clock })
            : action === 'pause'
              ? translate('meeting.timerPausedToast', { name: actorName, clock })
              : translate('meeting.timerResetToast', { name: actorName }),
      };
    },
  );
  return true;
}

export const MEETING_WATCH_ANNOUNCE_KEY = 'meeting-watch';

export function applyMeetingWatchPacket(
  packet,
  {
    spots: meetingSpots = spots,
    self = null,
    others = null,
    blockedPeers = null,
    quietMode = false,
    meetingWatches = null,
    onWatchUpdated = null,
    showToast = null,
    announcer = null,
    nowFn = () => Date.now(),
    t: translate = t,
  } = {},
) {
  if (!packet) return false;
  const action = packet.action;
  if (
    action !== 'load' &&
    action !== 'play' &&
    action !== 'pause' &&
    action !== 'seek' &&
    action !== 'clear' &&
    action !== 'sync'
  ) {
    return false;
  }
  const spot = resolveMeetingSpot(packet, meetingSpots);
  if (!spot) return false;
  if (!packet.watch || typeof packet.watch !== 'object') return false;

  const localNow = nowFn();
  const normalized = normalizeMeetingWatch(packet.watch, {
    serverNow: packet.serverNow,
    localNow,
  });
  meetingWatches?.set(spot.id, normalized);
  onWatchUpdated?.(normalized, spot, action);

  if (action !== 'sync') {
    dispatchMeetingPacketFeedback(
      packet,
      spot,
      MEETING_WATCH_ANNOUNCE_KEY,
      { self, others, blockedPeers, quietMode, showToast, announcer },
      (actorName) => {
        const time = formatMeetingWatchTime(computeMeetingWatchPositionSec(normalized, localNow));
        return {
          title: translate('meeting.watchLabel'),
          detail:
            action === 'load'
              ? translate('meeting.watchLoadedToast', { name: actorName })
              : action === 'play'
                ? translate('meeting.watchPlayedToast', { name: actorName })
                : action === 'pause'
                  ? translate('meeting.watchPausedToast', { name: actorName })
                  : action === 'seek'
                    ? translate('meeting.watchSeekedToast', { name: actorName, time })
                    : translate('meeting.watchClearedToast', { name: actorName }),
        };
      },
    );
  }
  return true;
}

export function applyMeetingNotesPacket(
  packet,
  {
    spots: meetingSpots = spots,
    self = null,
    others = null,
    blockedPeers = null,
    quietMode = false,
    meetingNotes = null,
    committedDraft = null,
    onNotesUpdated = null,
    showToast = null,
    announcer = null,
    t: translate = t,
  } = {},
) {
  if (!packet) return false;
  const action = packet.action;
  if (action !== 'update' && action !== 'clear' && action !== 'sync') return false;
  const spot = resolveMeetingSpot(packet, meetingSpots);
  if (!spot) return false;
  const hasNotesObject = Boolean(packet.notes && typeof packet.notes === 'object');
  const isFlatCompactAck =
    !hasNotesObject &&
    action === 'update' &&
    Number.isInteger(packet.revision) &&
    packet.revision >= 0;
  if (!hasNotesObject && !isFlatCompactAck) return false;

  const rawNotes = hasNotesObject ? packet.notes : packet;
  const isCompactAck =
    action === 'update' && rawNotes.title === undefined && rawNotes.body === undefined;
  const fallbackNotes = isCompactAck
    ? (committedDraft ?? meetingNotes?.get(spot.id) ?? null)
    : null;
  const normalized = normalizeMeetingNotes(
    isCompactAck
      ? {
          title: fallbackNotes?.title ?? '',
          body: fallbackNotes?.body ?? '',
          revision: rawNotes.revision,
          updatedById: rawNotes.updatedById,
          updatedByName: rawNotes.updatedByName,
          updatedAt: rawNotes.updatedAt,
        }
      : rawNotes,
  );
  meetingNotes?.set(spot.id, normalized);
  const isSelfActor = Boolean(self && packet.actorId && packet.actorId === self.id);
  const conflict = Boolean(packet.conflict);
  onNotesUpdated?.(normalized, spot, action, { conflict, isSelfActor });

  if (action === 'sync' && conflict) {
    dispatchMeetingToast(
      translate('meeting.notesLabel'),
      translate('meeting.notesConflictToast'),
      MEETING_NOTES_ANNOUNCE_KEY,
      { showToast, announcer },
    );
    return true;
  }

  if (action === 'update' || action === 'clear') {
    dispatchMeetingPacketFeedback(
      packet,
      spot,
      MEETING_NOTES_ANNOUNCE_KEY,
      { self, others, blockedPeers, quietMode, showToast, announcer },
      (actorName) => ({
        title: translate('meeting.notesLabel'),
        detail:
          action === 'clear'
            ? translate('meeting.notesClearedToast', { name: actorName })
            : translate('meeting.notesUpdatedToast', { name: actorName }),
      }),
    );
  }
  return true;
}

const FALLBACK_WHITEBOARD_SYNC_STATES = new WeakMap();

function resolvePendingWhiteboardSyncMap(meetingWhiteboards, pendingWhiteboardSyncs) {
  if (pendingWhiteboardSyncs) return pendingWhiteboardSyncs;
  if (!meetingWhiteboards || typeof meetingWhiteboards !== 'object') return null;
  let stateMap = FALLBACK_WHITEBOARD_SYNC_STATES.get(meetingWhiteboards);
  if (!stateMap) {
    stateMap = new Map();
    FALLBACK_WHITEBOARD_SYNC_STATES.set(meetingWhiteboards, stateMap);
  }
  return stateMap;
}

export function applyMeetingWhiteboardPacket(
  packet,
  {
    spots: meetingSpots = spots,
    self = null,
    others = null,
    blockedPeers = null,
    quietMode = false,
    meetingWhiteboards = null,
    pendingWhiteboardSyncs = null,
    onWhiteboardUpdated = null,
    onWhiteboardViewportSync = null,
    onWhiteboardCursor = null,
    showToast = null,
    announcer = null,
    t: translate = t,
  } = {},
) {
  if (!packet) return false;
  const action = packet.action;
  if (
    action !== 'stroke' &&
    action !== 'item_add' &&
    action !== 'item_update' &&
    action !== 'item_delete' &&
    action !== 'undo' &&
    action !== 'redo' &&
    action !== 'clear' &&
    action !== 'sync' &&
    action !== 'viewport_sync' &&
    action !== 'cursor_move' &&
    action !== 'cursor_hide' &&
    action !== 'page_add' &&
    action !== 'page_rename' &&
    action !== 'page_delete' &&
    action !== 'page_select'
  ) {
    return false;
  }
  const spot = resolveMeetingSpot(packet, meetingSpots);
  if (!spot) return false;

  if (action === 'viewport_sync') {
    const validated = validateMeetingWhiteboardViewport(packet.viewport);
    if (!validated.ok) return false;
    const isSelfActor = Boolean(self && packet.actorId && packet.actorId === self.id);
    const actorName =
      (typeof packet.actorName === 'string' && packet.actorName.trim()) ||
      (packet.actorId ? others?.get?.(packet.actorId)?.name : '') ||
      '';
    onWhiteboardViewportSync?.(spot, validated.viewport, {
      actorId: typeof packet.actorId === 'string' ? packet.actorId : null,
      actorName,
      isSelfActor,
      packet,
    });
    return true;
  }

  if (action === 'cursor_move' || action === 'cursor_hide') {
    const actorId = typeof packet.actorId === 'string' && packet.actorId ? packet.actorId : null;
    if (!actorId) return false;
    const isSelfActor = Boolean(self && actorId === self.id);
    if (isSelfActor) return false;
    if (blockedPeers?.has(actorId)) return false;
    const actorName =
      (typeof packet.actorName === 'string' && packet.actorName.trim()) ||
      others?.get?.(actorId)?.name ||
      '';
    if (action === 'cursor_hide') {
      onWhiteboardCursor?.(spot, {
        action: 'cursor_hide',
        actorId,
        actorName,
      });
      return true;
    }
    const validated = validateMeetingWhiteboardCursor(packet);
    if (!validated.ok) return false;
    onWhiteboardCursor?.(spot, {
      action: 'cursor_move',
      actorId,
      actorName,
      x: validated.cursor.x,
      y: validated.cursor.y,
      pageId: validated.cursor.pageId,
    });
    return true;
  }

  const syncMap = resolvePendingWhiteboardSyncMap(meetingWhiteboards, pendingWhiteboardSyncs);

  const normalizePacketItem = (rawItem, fallbackCount) => {
    const validated = validateMeetingWhiteboardItem(rawItem);
    if (!validated.ok) return null;
    const itemId =
      typeof rawItem?.id === 'string' && rawItem.id.trim()
        ? rawItem.id.trim().slice(0, 64)
        : `item-${fallbackCount + 1}`;
    return {
      id: itemId,
      ...validated.item,
      authorId:
        typeof rawItem?.authorId === 'string'
          ? rawItem.authorId
          : typeof packet.actorId === 'string'
            ? packet.actorId
            : null,
      authorName:
        typeof rawItem?.authorName === 'string'
          ? rawItem.authorName.trim()
          : typeof packet.actorName === 'string'
            ? packet.actorName.trim()
            : '',
      createdAt: Number.isFinite(rawItem?.createdAt) ? rawItem.createdAt : null,
      updatedAt: Number.isFinite(rawItem?.updatedAt) ? rawItem.updatedAt : null,
    };
  };

  if (action === 'sync') {
    const chunkCount = packet.chunkCount;
    const isMultiChunk = Number.isInteger(chunkCount) && chunkCount > 1;
    if (isMultiChunk) {
      const chunkIndex = packet.chunkIndex;
      const revision = packet.revision;
      if (
        !Number.isInteger(chunkIndex) ||
        chunkIndex < 0 ||
        chunkIndex >= chunkCount ||
        !Number.isInteger(revision) ||
        revision < 0
      ) {
        return false;
      }
      const existingPending = syncMap?.get(spot.id) ?? null;
      if (existingPending && revision < existingPending.revision) {
        return false;
      }
      const pending =
        existingPending &&
        existingPending.revision === revision &&
        existingPending.chunkCount === chunkCount
          ? existingPending
          : {
              revision,
              chunkCount,
              chunks: new Array(chunkCount),
              itemChunks: new Array(chunkCount),
              pageIdChunks: new Array(chunkCount),
              pagesMeta: null,
              activePageId: null,
              receivedCount: 0,
              updatedById: null,
              updatedByName: '',
              updatedAt: null,
            };
      if (pending.chunks[chunkIndex] === undefined) {
        pending.receivedCount += 1;
      }
      pending.chunks[chunkIndex] = Array.isArray(packet.strokes) ? packet.strokes : [];
      pending.itemChunks[chunkIndex] = Array.isArray(packet.items) ? packet.items : [];
      pending.pageIdChunks[chunkIndex] =
        typeof packet.pageId === 'string' && packet.pageId.trim()
          ? packet.pageId.trim()
          : MEETING_WHITEBOARD_DEFAULT_PAGE_ID;
      if (Array.isArray(packet.pagesMeta) && packet.pagesMeta.length > 0) {
        pending.pagesMeta = packet.pagesMeta;
      }
      if (typeof packet.activePageId === 'string' && packet.activePageId.trim()) {
        pending.activePageId = packet.activePageId.trim();
      }
      if (typeof packet.updatedById === 'string' && packet.updatedById) {
        pending.updatedById = packet.updatedById;
      }
      if (typeof packet.updatedByName === 'string' && packet.updatedByName.trim()) {
        pending.updatedByName = packet.updatedByName.trim();
      }
      if (Number.isFinite(packet.updatedAt)) {
        pending.updatedAt = packet.updatedAt;
      }
      syncMap?.set(spot.id, pending);
      if (pending.receivedCount < chunkCount) {
        return true;
      }
      syncMap?.delete(spot.id);
      let normalized;
      if (Array.isArray(pending.pagesMeta) && pending.pagesMeta.length > 0) {
        const pagesById = new Map();
        const assembledPages = pending.pagesMeta.map((meta, idx) => {
          const pageObj = {
            id: typeof meta?.id === 'string' && meta.id.trim() ? meta.id.trim() : `page-${idx + 1}`,
            title: normalizeMeetingWhiteboardPageTitle(meta?.title, idx),
            strokes: [],
            items: [],
          };
          pagesById.set(pageObj.id, pageObj);
          return pageObj;
        });
        for (let i = 0; i < chunkCount; i += 1) {
          const chunkPageId = pending.pageIdChunks[i];
          const target = pagesById.get(chunkPageId) ?? assembledPages[0];
          const chunkStrokes = pending.chunks[i];
          if (Array.isArray(chunkStrokes)) {
            for (let j = 0; j < chunkStrokes.length; j += 1) {
              target.strokes.push(chunkStrokes[j]);
            }
          }
          const chunkItems = pending.itemChunks[i];
          if (Array.isArray(chunkItems)) {
            for (let j = 0; j < chunkItems.length; j += 1) {
              target.items.push(chunkItems[j]);
            }
          }
        }
        normalized = normalizeMeetingWhiteboard({
          pages: assembledPages,
          activePageId: pending.activePageId,
          revision: pending.revision,
          updatedById: pending.updatedById,
          updatedByName: pending.updatedByName,
          updatedAt: pending.updatedAt,
        });
      } else {
        const assembledStrokes = [];
        const assembledItems = [];
        for (let i = 0; i < chunkCount; i += 1) {
          const chunkStrokes = pending.chunks[i];
          if (Array.isArray(chunkStrokes)) {
            for (let j = 0; j < chunkStrokes.length; j += 1) {
              assembledStrokes.push(chunkStrokes[j]);
            }
          }
          const chunkItems = pending.itemChunks[i];
          if (Array.isArray(chunkItems)) {
            for (let j = 0; j < chunkItems.length; j += 1) {
              assembledItems.push(chunkItems[j]);
            }
          }
        }
        normalized = normalizeMeetingWhiteboard({
          strokes: assembledStrokes,
          items: assembledItems,
          revision: pending.revision,
          updatedById: pending.updatedById,
          updatedByName: pending.updatedByName,
          updatedAt: pending.updatedAt,
        });
      }
      meetingWhiteboards?.set(spot.id, normalized);
      onWhiteboardUpdated?.(normalized, spot, 'sync', { isSelfActor: false, packet });
      return true;
    }

    syncMap?.delete(spot.id);
    const rawBoard = packet.board && typeof packet.board === 'object' ? packet.board : packet;
    const normalized = normalizeMeetingWhiteboard(rawBoard);
    meetingWhiteboards?.set(spot.id, normalized);
    onWhiteboardUpdated?.(normalized, spot, 'sync', { isSelfActor: false, packet });
    return true;
  }

  const existing = normalizeMeetingWhiteboard(
    meetingWhiteboards?.get(spot.id) ?? createEmptyMeetingWhiteboard(),
  );
  const nextPages = existing.pages.map((page) => ({
    id: page.id,
    title: page.title,
    strokes: [...page.strokes],
    items: [...page.items],
  }));
  let nextActivePageId = existing.activePageId;
  let announceTitle = '';

  if (action === 'page_add') {
    const rawPage = packet.page;
    if (
      !rawPage ||
      typeof rawPage !== 'object' ||
      nextPages.length >= MEETING_WHITEBOARD_MAX_PAGES
    ) {
      return false;
    }
    const pageId =
      typeof rawPage.id === 'string' && rawPage.id.trim()
        ? rawPage.id.trim().slice(0, 64)
        : `page-${nextPages.length + 1}`;
    if (!nextPages.some((page) => page.id === pageId)) {
      const title = normalizeMeetingWhiteboardPageTitle(rawPage.title, nextPages.length);
      nextPages.push(createMeetingWhiteboardPage({ id: pageId, title, strokes: [], items: [] }));
      announceTitle = title;
    }
    if (
      typeof packet.activePageId === 'string' &&
      nextPages.some((p) => p.id === packet.activePageId)
    ) {
      nextActivePageId = packet.activePageId;
    } else {
      nextActivePageId = pageId;
    }
  } else if (action === 'page_rename') {
    const targetId = typeof packet.pageId === 'string' ? packet.pageId.trim() : '';
    const idx = nextPages.findIndex((page) => page.id === targetId);
    if (idx === -1 || typeof packet.title !== 'string') return false;
    const title = normalizeMeetingWhiteboardPageTitle(packet.title, idx);
    nextPages[idx].title = title;
    announceTitle = title;
  } else if (action === 'page_delete') {
    if (nextPages.length <= 1) return false;
    const targetId = typeof packet.pageId === 'string' ? packet.pageId.trim() : '';
    const idx = nextPages.findIndex((page) => page.id === targetId);
    if (idx === -1) return false;
    nextPages.splice(idx, 1);
    if (
      typeof packet.activePageId === 'string' &&
      nextPages.some((p) => p.id === packet.activePageId)
    ) {
      nextActivePageId = packet.activePageId;
    } else if (!nextPages.some((p) => p.id === nextActivePageId)) {
      nextActivePageId = nextPages[Math.max(0, idx - 1)].id;
    }
  } else if (action === 'page_select') {
    const targetId =
      typeof packet.activePageId === 'string' && packet.activePageId.trim()
        ? packet.activePageId.trim()
        : typeof packet.pageId === 'string'
          ? packet.pageId.trim()
          : '';
    const targetPage = nextPages.find((page) => page.id === targetId);
    if (!targetPage) return false;
    nextActivePageId = targetPage.id;
    announceTitle = targetPage.title;
  } else {
    const requestedPageId =
      typeof packet.pageId === 'string' && packet.pageId.trim() ? packet.pageId.trim() : null;
    const targetPage =
      (requestedPageId && nextPages.find((page) => page.id === requestedPageId)) ||
      nextPages.find((page) => page.id === nextActivePageId) ||
      nextPages[0];
    const nextStrokes = targetPage.strokes;
    const nextItems = targetPage.items;

    const appendStrokeIfNew = (rawStroke) => {
      const validated = validateMeetingWhiteboardStroke(rawStroke);
      if (!validated.ok) return false;
      const strokeId =
        typeof rawStroke?.id === 'string' && rawStroke.id.trim()
          ? rawStroke.id.trim().slice(0, 64)
          : `stroke-${nextStrokes.length + 1}`;
      if (!nextStrokes.some((item) => item.id === strokeId)) {
        nextStrokes.push({
          id: strokeId,
          ...validated.stroke,
          authorId:
            typeof rawStroke?.authorId === 'string'
              ? rawStroke.authorId
              : typeof packet.actorId === 'string'
                ? packet.actorId
                : null,
          authorName:
            typeof rawStroke?.authorName === 'string'
              ? rawStroke.authorName.trim()
              : typeof packet.actorName === 'string'
                ? packet.actorName.trim()
                : '',
          createdAt: Number.isFinite(rawStroke?.createdAt) ? rawStroke.createdAt : null,
        });
        if (nextStrokes.length > MEETING_WHITEBOARD_MAX_STROKES) {
          nextStrokes.splice(0, nextStrokes.length - MEETING_WHITEBOARD_MAX_STROKES);
        }
      }
      return true;
    };

    const upsertItem = (rawItem) => {
      const normalizedItem = normalizePacketItem(rawItem, nextItems.length);
      if (!normalizedItem) return false;
      const idx = nextItems.findIndex((entry) => entry.id === normalizedItem.id);
      if (idx !== -1) {
        nextItems[idx] = normalizedItem;
      } else {
        nextItems.push(normalizedItem);
        if (nextItems.length > MEETING_WHITEBOARD_MAX_ITEMS) {
          nextItems.splice(0, nextItems.length - MEETING_WHITEBOARD_MAX_ITEMS);
        }
      }
      return true;
    };

    if (action === 'stroke') {
      if (!appendStrokeIfNew(packet.stroke)) return false;
    } else if (action === 'item_add' || action === 'item_update') {
      if (!upsertItem(packet.item)) return false;
    } else if (action === 'item_delete') {
      const targetId = typeof packet.itemId === 'string' ? packet.itemId : '';
      if (!targetId) return false;
      const idx = nextItems.findIndex((entry) => entry.id === targetId);
      if (idx !== -1) nextItems.splice(idx, 1);
    } else if (action === 'undo') {
      if (typeof packet.strokeId === 'string' && packet.strokeId) {
        const idx = nextStrokes.findIndex((item) => item.id === packet.strokeId);
        if (idx !== -1) nextStrokes.splice(idx, 1);
      } else if (typeof packet.itemId === 'string' && packet.itemId) {
        const idx = nextItems.findIndex((entry) => entry.id === packet.itemId);
        if (idx !== -1) nextItems.splice(idx, 1);
      } else if (packet.item) {
        if (!upsertItem(packet.item)) return false;
      } else {
        return false;
      }
    } else if (action === 'redo') {
      if (packet.stroke) {
        if (!appendStrokeIfNew(packet.stroke)) return false;
      } else if (typeof packet.itemId === 'string' && packet.itemId) {
        const idx = nextItems.findIndex((entry) => entry.id === packet.itemId);
        if (idx !== -1) nextItems.splice(idx, 1);
      } else if (packet.item) {
        if (!upsertItem(packet.item)) return false;
      } else {
        return false;
      }
    } else if (action === 'clear') {
      syncMap?.delete(spot.id);
      nextStrokes.length = 0;
      nextItems.length = 0;
    }
  }

  const resolvedActivePage = nextPages.find((page) => page.id === nextActivePageId) ?? nextPages[0];
  const nextBoard = {
    pages: nextPages,
    activePageId: resolvedActivePage.id,
    strokes: resolvedActivePage.strokes,
    items: resolvedActivePage.items,
    revision:
      Number.isInteger(packet.revision) && packet.revision >= 0
        ? packet.revision
        : existing.revision + 1,
    updatedById: typeof packet.actorId === 'string' ? packet.actorId : existing.updatedById,
    updatedByName:
      typeof packet.actorName === 'string' ? packet.actorName.trim() : existing.updatedByName,
    updatedAt: Date.now(),
  };
  meetingWhiteboards?.set(spot.id, nextBoard);
  const isSelfActor = Boolean(self && packet.actorId && packet.actorId === self.id);
  onWhiteboardUpdated?.(nextBoard, spot, action, { isSelfActor, packet });

  if (action === 'clear') {
    dispatchMeetingPacketFeedback(
      packet,
      spot,
      MEETING_WHITEBOARD_ANNOUNCE_KEY,
      { self, others, blockedPeers, quietMode, showToast, announcer },
      (actorName) => ({
        title: translate('meeting.boardLabel'),
        detail: translate('meeting.boardClearedToast', { name: actorName }),
      }),
    );
  } else if (!isSelfActor && announcer?.announcePolite) {
    const feedback = evaluateMeetingSlideFeedback({
      self,
      spot,
      presenterId: packet.actorId ?? null,
      blockedPeers,
      quietMode,
    });
    if (feedback.shouldShowToast) {
      const actorName =
        (typeof packet.actorName === 'string' && packet.actorName.trim()) ||
        (packet.actorId ? others?.get?.(packet.actorId)?.name : '') ||
        '';
      if (actorName) {
        const announceKey =
          action === 'undo'
            ? 'meeting.boardUndoAnnounce'
            : action === 'redo'
              ? 'meeting.boardRedoAnnounce'
              : action === 'item_add'
                ? 'meeting.boardItemAddedAnnounce'
                : action === 'item_update'
                  ? 'meeting.boardItemUpdatedAnnounce'
                  : action === 'item_delete'
                    ? 'meeting.boardItemDeletedAnnounce'
                    : action === 'page_add'
                      ? 'meeting.boardPageAddedAnnounce'
                      : action === 'page_rename'
                        ? 'meeting.boardPageRenamedAnnounce'
                        : action === 'page_delete'
                          ? 'meeting.boardPageDeletedAnnounce'
                          : action === 'page_select'
                            ? 'meeting.boardPageSelectedAnnounce'
                            : 'meeting.boardStrokeAnnounce';
        announcer.announcePolite(
          translate(announceKey, { name: actorName, title: announceTitle }),
          {
            dedupeKey: MEETING_WHITEBOARD_ANNOUNCE_KEY,
            throttleMs: 1500,
          },
        );
      }
    }
  }
  return true;
}

export function applyMeetingPointerPacket(
  packet,
  {
    spots: meetingSpots = spots,
    self = null,
    blockedPeers = null,
    meetingPointers = null,
    onPointerUpdated = null,
    nowFn = () => Date.now(),
    announcer = null,
    t: translate = t,
  } = {},
) {
  if (!packet) return false;
  const action = packet.action;
  if (action !== 'move' && action !== 'hide') return false;
  const spot = resolveMeetingSpot(packet, meetingSpots);
  if (!spot) return false;
  if (packet.presenterId && blockedPeers?.has(packet.presenterId)) return false;
  if (action === 'move' && self?.id && packet.presenterId === self.id) return false;

  if (action === 'hide') {
    const existing = meetingPointers?.get(spot.id) ?? null;
    if (existing && (!packet.presenterId || existing.presenterId === packet.presenterId)) {
      meetingPointers?.delete(spot.id);
      onPointerUpdated?.(null, spot, 'hide');
    }
    return true;
  }

  const normalized = normalizeMeetingPointer({
    presenterId: packet.presenterId,
    presenterName: packet.presenterName,
    x: packet.x,
    y: packet.y,
    updatedAt: nowFn(),
  });
  if (!normalized) return false;
  const previous = meetingPointers?.get(spot.id) ?? null;
  meetingPointers?.set(spot.id, normalized);
  onPointerUpdated?.(normalized, spot, 'move');

  const isSelf = Boolean(self && normalized.presenterId === self.id);
  if (
    !isSelf &&
    (!previous || previous.presenterId !== normalized.presenterId) &&
    normalized.presenterName
  ) {
    announcer?.announcePolite?.(
      translate('meeting.pointerActiveAnnounce', { name: normalized.presenterName }),
      { dedupeKey: MEETING_POINTER_ANNOUNCE_KEY, throttleMs: 2500 },
    );
  }
  return true;
}

export function createPrivateMeetingRuntime({
  mountSlideReader,
  hudEl = null,
  hudStack = null,
  getElementById = (id) => (typeof document !== 'undefined' ? document.getElementById(id) : null),
  applyStaticLocale = null,
  getActiveZone = () => null,
  getSelf = () => null,
  getOthers = () => null,
  getBlockedPeers = () => null,
  getQuietMode = () => false,
  getIsRoomHost = () => false,
  getWorld = () => null,
  getRoomId = () => null,
  getSessionToken = null,
  getSocket = () => null,
  getIceServers = () => null,
  triggerMeetingSlideAction: triggerMeetingSlideActionOverride = null,
  triggerMeetingDeckReset: triggerMeetingDeckResetOverride = null,
  triggerMeetingSlideAltUpdate: triggerMeetingSlideAltUpdateOverride = null,
  triggerMeetingPollAction: triggerMeetingPollActionOverride = null,
  triggerMeetingTimerAction: triggerMeetingTimerActionOverride = null,
  triggerMeetingNotesAction: triggerMeetingNotesActionOverride = null,
  triggerMeetingWhiteboardAction: triggerMeetingWhiteboardActionOverride = null,
  triggerMeetingPointerAction: triggerMeetingPointerActionOverride = null,
  triggerMeetingScreenAction: triggerMeetingScreenActionOverride = null,
  triggerMeetingScreenSignal: triggerMeetingScreenSignalOverride = null,
  triggerMeetingScreenAnnotation: triggerMeetingScreenAnnotationOverride = null,
  sendMeetingActionPacket: sendMeetingActionPacketOverride = null,
  onZoneLockChange = null,
  fetchFn = typeof fetch === 'function' ? (...args) => fetch(...args) : null,
  createObjectURL = null,
  revokeObjectURL = null,
  clearInput = null,
  checkInteractions = null,
  playBell = null,
  showToast = null,
  announcer = null,
  focusWorld = null,
  copyText = null,
  spots: meetingSpots = spots,
  t: translate = t,
  localizeSpot: localize = localizeSpot,
  getLocaleFn = getLocale,
  nowFn = () => Date.now(),
  setIntervalFn = (fn, ms) => setInterval(fn, ms),
  clearIntervalFn = (id) => clearInterval(id),
  setTimeoutFn = (fn, ms) => setTimeout(fn, ms),
  clearTimeoutFn = (id) => clearTimeout(id),
  requestAnimationFrameFn = typeof requestAnimationFrame === 'function'
    ? (fn) => requestAnimationFrame(fn)
    : null,
  cancelAnimationFrameFn = typeof cancelAnimationFrame === 'function'
    ? (id) => cancelAnimationFrame(id)
    : null,
  slideImageLoader = undefined,
  rasterizePdf = null,
} = {}) {
  const runtimeSlideImageLoader =
    slideImageLoader ??
    (createObjectURL || revokeObjectURL
      ? createSlideImageLoader({
          getSessionToken,
          fetchFn,
          createObjectURL,
          revokeObjectURL,
        })
      : sharedSlideImageLoader);
  if (!slideImageLoader && runtimeSlideImageLoader === sharedSlideImageLoader && getSessionToken) {
    sharedSlideImageLoader.setSessionTokenProvider?.(getSessionToken);
  }
  const meetingPresenters = new Map();
  const meetingZoneLocks = new Map();
  const incomingZoneKnocks = new Map();
  const outgoingZoneKnocks = new Map();
  const meetingPolls = new Map();
  const meetingTimers = new Map();
  const meetingWatches = new Map();
  const meetingNotes = new Map();
  const meetingWhiteboards = new Map();
  const pendingWhiteboardSyncs = new Map();
  const boardHistoryState = new Map();
  const localBoardPageIds = new Map();
  const meetingPointers = new Map();
  const pointerStaleTimers = new Map();
  const notesDrafts = new Map();
  const openSocketReadyState = typeof WebSocket !== 'undefined' ? WebSocket.OPEN : 1;

  function defaultSendMeetingActionPacket(
    type,
    spotId,
    payload,
    { allowWhenLocked = false, offlineTitleKey = null, offlineDedupeKey = null } = {},
  ) {
    return dispatchMeetingActionPacket({
      type,
      spotId,
      payload,
      allowWhenLocked,
      isLockedByOther: !allowWhenLocked && Boolean(spotId) && isSlideLockedByOther(spotId),
      socket: getSocket?.() ?? null,
      openReadyState: openSocketReadyState,
      offlineTitleKey,
      offlineDedupeKey,
      showToast,
      announcer,
      t: translate,
    });
  }
  const sendMeetingActionPacket = sendMeetingActionPacketOverride ?? defaultSendMeetingActionPacket;

  const triggerMeetingSlideAction =
    triggerMeetingSlideActionOverride ??
    ((spotId, action) => {
      if (!spotId) return;
      const socket = getSocket?.() ?? null;
      if (action === 'claim' || action === 'release') {
        if (socket?.readyState === openSocketReadyState) {
          socket.send(JSON.stringify({ type: 'meeting_slide', action, spotId }));
        }
        return;
      }
      if (isSlideLockedByOther(spotId)) return;
      const normalizedAction = action === 'prev' ? 'prev' : 'next';
      if (socket?.readyState === openSocketReadyState) {
        socket.send(JSON.stringify({ type: 'meeting_slide', action: normalizedAction, spotId }));
        return;
      }
      const world = getWorld?.() ?? null;
      const slide = world?.stepMeetingSlide?.(spotId, normalizedAction === 'prev' ? -1 : 1);
      if (!slide) return;
      playBell?.();
      const self = getSelf?.() ?? null;
      if (self) {
        world?.celebrate?.('meeting_slide', self.x, self.north, self.floor);
      }
      showToast?.(
        translate('toast.meetingTitle'),
        translate('toast.meetingDetail', { title: slide.title }),
        { announce: false },
      );
      handleLocalSlideStep(spotId, slide);
    });

  const triggerMeetingDeckReset =
    triggerMeetingDeckResetOverride ??
    ((spotId) => {
      if (!spotId) return false;
      const canResetWhenLocked = Boolean(getIsRoomHost?.());
      if (!canResetWhenLocked && isSlideLockedByOther(spotId)) return false;
      const socket = getSocket?.() ?? null;
      if (socket?.readyState === openSocketReadyState) {
        socket.send(JSON.stringify({ type: 'meeting_deck', action: 'reset', spotId }));
        return true;
      }
      showToast?.(translate('toast.meetingTitle'), translate('meeting.deckResetErrorOffline'));
      return false;
    });

  const triggerMeetingSlideAltUpdate =
    triggerMeetingSlideAltUpdateOverride ??
    ((spotId, slideIndex, alt) => {
      if (!spotId || !Number.isInteger(slideIndex) || slideIndex < 0) return false;
      if (isSlideLockedByOther(spotId)) return false;
      const socket = getSocket?.() ?? null;
      if (socket?.readyState === openSocketReadyState) {
        socket.send(
          JSON.stringify({
            type: 'meeting_deck',
            action: 'update_alt',
            spotId,
            slideIndex,
            alt: typeof alt === 'string' ? alt : '',
          }),
        );
        return true;
      }
      showToast?.(translate('toast.meetingTitle'), translate('meeting.deckErrorOffline'));
      return false;
    });

  const triggerMeetingPollAction =
    triggerMeetingPollActionOverride ??
    ((spotId, payload) =>
      sendMeetingActionPacket('meeting_poll', spotId, payload, {
        allowWhenLocked: payload?.action === 'vote',
        offlineTitleKey: 'meeting.pollLabel',
        offlineDedupeKey: 'meeting-poll',
      }));

  const triggerMeetingTimerAction =
    triggerMeetingTimerActionOverride ??
    ((spotId, payload) =>
      sendMeetingActionPacket('meeting_timer', spotId, payload, {
        offlineTitleKey: 'meeting.timerLabel',
        offlineDedupeKey: 'meeting-timer',
      }));

  const triggerMeetingWatchAction = (spotId, payload) => {
    const allowHostControl = Boolean(getIsRoomHost?.());
    return sendMeetingActionPacket('meeting_watch', spotId, payload, {
      allowWhenLocked: allowHostControl,
      offlineTitleKey: 'meeting.watchLabel',
      offlineDedupeKey: 'meeting-watch',
    });
  };

  const triggerMeetingNotesAction =
    triggerMeetingNotesActionOverride ??
    ((spotId, payload) =>
      sendMeetingActionPacket('meeting_notes', spotId, payload, {
        offlineTitleKey: 'meeting.notesLabel',
        offlineDedupeKey: 'meeting-notes',
      }));

  const triggerMeetingWhiteboardAction =
    triggerMeetingWhiteboardActionOverride ??
    ((spotId, payload) => {
      const allowHostClear = payload?.action === 'clear' && Boolean(getIsRoomHost?.());
      return sendMeetingActionPacket('meeting_whiteboard', spotId, payload, {
        allowWhenLocked: allowHostClear,
        offlineTitleKey: 'meeting.boardLabel',
        offlineDedupeKey: 'meeting-whiteboard',
      });
    });

  const triggerMeetingPointerAction =
    triggerMeetingPointerActionOverride ??
    ((spotId, payload) => {
      if (!spotId || !payload || typeof payload !== 'object') return false;
      if (payload.action !== 'hide' && isSlideLockedByOther(spotId)) return false;
      const socket = getSocket?.() ?? null;
      if (!socket || socket.readyState !== openSocketReadyState) return false;
      socket.send(JSON.stringify({ type: 'meeting_pointer', spotId, ...payload }));
      return true;
    });

  const triggerMeetingScreenAction =
    triggerMeetingScreenActionOverride ??
    ((spotId, payload) => {
      if (!spotId || !payload || typeof payload !== 'object') return false;
      const socket = getSocket?.() ?? null;
      if (!socket || socket.readyState !== openSocketReadyState) return false;
      socket.send(JSON.stringify({ type: 'meeting_screen', spotId, ...payload }));
      return true;
    });

  const triggerMeetingScreenSignal =
    triggerMeetingScreenSignalOverride ??
    ((spotId, payload) => {
      if (!spotId || !payload || typeof payload !== 'object') return false;
      const socket = getSocket?.() ?? null;
      if (!socket || socket.readyState !== openSocketReadyState) return false;
      socket.send(JSON.stringify({ type: 'meeting_screen_signal', spotId, ...payload }));
      return true;
    });

  const triggerMeetingScreenAnnotation =
    triggerMeetingScreenAnnotationOverride ??
    ((spotId, payload) => {
      if (!spotId || !payload || typeof payload !== 'object') return false;
      const socket = getSocket?.() ?? null;
      if (!socket || socket.readyState !== openSocketReadyState) return false;
      socket.send(JSON.stringify({ type: 'meeting_screen_annotation', spotId, ...payload }));
      return true;
    });
  let notesAutoSaveTimer = null;
  let boardTool = 'pen';
  let boardColor = MEETING_WHITEBOARD_DEFAULT_COLOR;
  let activeBoardStroke = null;
  let activeBoardArrow = null;
  let activeBoardPan = null;
  let activeBoardMinimapDrag = null;
  let boardSpacePanHeld = false;
  const activeBoardTouchPoints = new Map();
  let lastBoardPinchState = null;
  const boardCameras = new Map();
  const boardFollowSpots = new Set();
  const boardPresenterViewports = new Map();
  let boardFollowRafId = null;
  let boardFollowTarget = null;
  let lastViewportSyncSentAt = -Infinity;
  let pendingViewportSyncTimer = null;
  let pendingViewportSyncSpotId = null;
  const boardRemoteCursors = new Map();
  let boardCursorsVisible = true;
  let boardCursorExpiryTimer = null;
  let lastBoardCursorSentAt = -Infinity;
  let pendingBoardCursorTimer = null;
  let pendingBoardCursorPayload = null;
  let activeLocalBoardCursorSpotId = null;

  function cancelPendingBoardCursorEmit() {
    if (pendingBoardCursorTimer !== null) {
      clearTimeoutFn(pendingBoardCursorTimer);
      pendingBoardCursorTimer = null;
    }
    pendingBoardCursorPayload = null;
  }

  function stopBoardCursorExpiryTimer() {
    if (boardCursorExpiryTimer !== null) {
      clearIntervalFn(boardCursorExpiryTimer);
      boardCursorExpiryTimer = null;
    }
  }

  function hasAnyRemoteBoardCursors() {
    for (const spotMap of boardRemoteCursors.values()) {
      if (spotMap.size > 0) return true;
    }
    return false;
  }

  function pruneExpiredBoardCursors(nowMs = nowFn()) {
    let changedActiveSpot = false;
    const activeSpotId = getActiveZone?.()?.id ?? null;
    for (const [spotId, spotMap] of boardRemoteCursors.entries()) {
      let spotChanged = false;
      for (const [actorId, entry] of spotMap.entries()) {
        if (nowMs - entry.updatedAt >= MEETING_WHITEBOARD_CURSOR_IDLE_MS) {
          spotMap.delete(actorId);
          spotChanged = true;
        }
      }
      if (spotMap.size === 0) {
        boardRemoteCursors.delete(spotId);
      }
      if (spotChanged && spotId === activeSpotId) {
        changedActiveSpot = true;
      }
    }
    if (!hasAnyRemoteBoardCursors()) {
      stopBoardCursorExpiryTimer();
    }
    return changedActiveSpot;
  }

  function ensureBoardCursorExpiryTimer() {
    if (boardCursorExpiryTimer !== null || !hasAnyRemoteBoardCursors()) return;
    boardCursorExpiryTimer = setIntervalFn(() => {
      const activeSpotId = getActiveZone?.()?.id ?? null;
      const changed = pruneExpiredBoardCursors(nowFn());
      if (activeSpotId && (changed || (boardRemoteCursors.get(activeSpotId)?.size ?? 0) > 0)) {
        controller.syncBoardCursors(activeSpotId);
      }
    }, 200);
  }

  function getRemoteBoardCursorsForSpot(spotId) {
    if (!spotId) return [];
    const spotMap = boardRemoteCursors.get(spotId);
    if (!spotMap || spotMap.size === 0) return [];
    const blockedPeers = getBlockedPeers?.();
    const nowMs = nowFn();
    const result = [];
    for (const [actorId, entry] of spotMap.entries()) {
      if (blockedPeers?.has(actorId)) continue;
      if (nowMs - entry.updatedAt >= MEETING_WHITEBOARD_CURSOR_IDLE_MS) {
        spotMap.delete(actorId);
        continue;
      }
      result.push(entry);
    }
    if (spotMap.size === 0) {
      boardRemoteCursors.delete(spotId);
      if (!hasAnyRemoteBoardCursors()) {
        stopBoardCursorExpiryTimer();
      }
    }
    return result;
  }

  function emitLocalBoardCursorHide(spotId = activeLocalBoardCursorSpotId) {
    cancelPendingBoardCursorEmit();
    const targetSpotId = spotId ?? activeLocalBoardCursorSpotId;
    if (!targetSpotId || activeLocalBoardCursorSpotId !== targetSpotId) {
      if (!spotId) activeLocalBoardCursorSpotId = null;
      return;
    }
    activeLocalBoardCursorSpotId = null;
    triggerMeetingWhiteboardAction?.(targetSpotId, { action: 'cursor_hide' });
  }

  function emitLocalBoardCursorMove(spotId, x, y, pageId) {
    if (!spotId || !pageId || !Number.isFinite(x) || !Number.isFinite(y)) return;
    const nowMs = nowFn();
    const elapsed = nowMs - lastBoardCursorSentAt;
    if (elapsed >= MEETING_WHITEBOARD_CURSOR_THROTTLE_MS) {
      cancelPendingBoardCursorEmit();
      lastBoardCursorSentAt = nowMs;
      activeLocalBoardCursorSpotId = spotId;
      triggerMeetingWhiteboardAction?.(spotId, {
        action: 'cursor_move',
        x,
        y,
        pageId,
      });
      return;
    }
    pendingBoardCursorPayload = { spotId, x, y, pageId };
    if (pendingBoardCursorTimer === null) {
      const waitMs = Math.max(8, MEETING_WHITEBOARD_CURSOR_THROTTLE_MS - elapsed);
      pendingBoardCursorTimer = setTimeoutFn(() => {
        const queued = pendingBoardCursorPayload;
        pendingBoardCursorTimer = null;
        pendingBoardCursorPayload = null;
        if (!queued) return;
        const activeZone = getActiveZone();
        if (!activeZone || activeZone.id !== queued.spotId || !controller.isBoardExpanded?.()) {
          return;
        }
        if (getActiveBoardPageId(queued.spotId) !== queued.pageId) return;
        lastBoardCursorSentAt = nowFn();
        activeLocalBoardCursorSpotId = queued.spotId;
        triggerMeetingWhiteboardAction?.(queued.spotId, {
          action: 'cursor_move',
          x: queued.x,
          y: queued.y,
          pageId: queued.pageId,
        });
      }, waitMs);
    }
  }
  let boardPreviewRafId = null;
  let boardCameraRafId = null;
  let pendingBoardCameraSpotId = null;
  let pendingBoardCameraNeedsFullSync = false;
  const pendingBoardStrokes = new Map();
  const boardSyncFeedback = new Map();
  let nextClientStrokeSeq = 0;
  let selectedBoardItemId = null;
  let editingBoardItemId = null;
  let renamingBoardPageId = null;
  let pendingSelectNextAddedItem = null;
  let centerAddCounter = 0;

  function getBoardCamera(spotId) {
    if (!spotId) return { ...MEETING_WHITEBOARD_DEFAULT_CAMERA };
    return boardCameras.get(spotId) ?? { ...MEETING_WHITEBOARD_DEFAULT_CAMERA };
  }

  function cancelBoardFollowAnimation() {
    if (boardFollowRafId !== null && typeof cancelAnimationFrameFn === 'function') {
      cancelAnimationFrameFn(boardFollowRafId);
    }
    boardFollowRafId = null;
    boardFollowTarget = null;
  }

  function cancelPendingViewportSync() {
    if (pendingViewportSyncTimer !== null) {
      clearTimeoutFn(pendingViewportSyncTimer);
      pendingViewportSyncTimer = null;
    }
    pendingViewportSyncSpotId = null;
  }

  function emitBoardViewportSync(spotId) {
    if (!spotId || !isSelfMeetingPresenter(spotId)) return;
    const camera = getBoardCamera(spotId);
    const pageId = getActiveBoardPageId(spotId);
    const now = nowFn();
    const elapsed = now - lastViewportSyncSentAt;
    if (elapsed >= MEETING_WHITEBOARD_VIEWPORT_SYNC_MIN_INTERVAL_MS) {
      cancelPendingViewportSync();
      lastViewportSyncSentAt = now;
      triggerMeetingWhiteboardAction?.(spotId, {
        action: 'viewport_sync',
        viewport: { ...camera, pageId },
      });
      return;
    }
    pendingViewportSyncSpotId = spotId;
    if (pendingViewportSyncTimer === null) {
      const waitMs = Math.max(16, MEETING_WHITEBOARD_VIEWPORT_SYNC_MIN_INTERVAL_MS - elapsed);
      pendingViewportSyncTimer = setTimeoutFn(() => {
        const targetSpotId = pendingViewportSyncSpotId;
        pendingViewportSyncTimer = null;
        pendingViewportSyncSpotId = null;
        if (!targetSpotId || !isSelfMeetingPresenter(targetSpotId)) return;
        lastViewportSyncSentAt = nowFn();
        triggerMeetingWhiteboardAction?.(targetSpotId, {
          action: 'viewport_sync',
          viewport: {
            ...getBoardCamera(targetSpotId),
            pageId: getActiveBoardPageId(targetSpotId),
          },
        });
      }, waitMs);
    }
  }

  function cancelBoardCameraFrame() {
    if (boardCameraRafId !== null) {
      cancelAnimationFrameFn?.(boardCameraRafId);
      boardCameraRafId = null;
    }
    pendingBoardCameraSpotId = null;
    pendingBoardCameraNeedsFullSync = false;
  }

  function scheduleBoardCameraRender(spotId, { fullSync = false } = {}) {
    if (!spotId) return;
    if (typeof requestAnimationFrameFn !== 'function') {
      const needsFullSync = fullSync || pendingBoardCameraNeedsFullSync;
      cancelBoardCameraFrame();
      if (needsFullSync) {
        controller.syncBoard(spotId);
      } else {
        controller.syncBoardCamera(spotId);
      }
      return;
    }
    pendingBoardCameraSpotId = spotId;
    if (fullSync) {
      pendingBoardCameraNeedsFullSync = true;
    }
    if (boardCameraRafId !== null) return;
    boardCameraRafId = requestAnimationFrameFn(() => {
      const targetSpotId = pendingBoardCameraSpotId;
      const needsFullSync = pendingBoardCameraNeedsFullSync;
      boardCameraRafId = null;
      pendingBoardCameraSpotId = null;
      pendingBoardCameraNeedsFullSync = false;
      if (!targetSpotId) return;
      if (needsFullSync) {
        controller.syncBoard(targetSpotId);
      } else {
        controller.syncBoardCamera(targetSpotId);
      }
    });
  }

  function setBoardCamera(
    spotId,
    nextCamera,
    { userInitiated = false, broadcast = true, immediate = false } = {},
  ) {
    if (!spotId) return null;
    const clamped = clampWhiteboardCamera(nextCamera);
    boardCameras.set(spotId, clamped);
    let followChanged = false;
    if (userInitiated) {
      cancelBoardFollowAnimation();
      if (boardFollowSpots.has(spotId)) {
        boardFollowSpots.delete(spotId);
        followChanged = true;
      }
      if (broadcast) {
        emitBoardViewportSync(spotId);
      }
    }
    if (immediate || typeof requestAnimationFrameFn !== 'function') {
      const needsFullSync = followChanged || pendingBoardCameraNeedsFullSync;
      cancelBoardCameraFrame();
      if (needsFullSync) {
        controller.syncBoard(spotId);
      } else {
        controller.syncBoardCamera(spotId);
      }
    } else {
      scheduleBoardCameraRender(spotId, { fullSync: followChanged });
    }
    return clamped;
  }

  function animateBoardCameraTo(spotId, targetCamera) {
    if (!spotId || !targetCamera) return;
    const clampedTarget = clampWhiteboardCamera(targetCamera);
    if (typeof requestAnimationFrameFn !== 'function') {
      setBoardCamera(spotId, clampedTarget, {
        userInitiated: false,
        broadcast: false,
        immediate: true,
      });
      return;
    }
    boardFollowTarget = { spotId, camera: clampedTarget };
    if (boardFollowRafId !== null) return;
    const step = () => {
      boardFollowRafId = null;
      if (!boardFollowTarget) return;
      const { spotId: targetSpotId, camera: goal } = boardFollowTarget;
      if (!boardFollowSpots.has(targetSpotId)) {
        boardFollowTarget = null;
        return;
      }
      const curr = getBoardCamera(targetSpotId);
      const dx = goal.centerX - curr.centerX;
      const dy = goal.centerY - curr.centerY;
      const dz = goal.zoom - curr.zoom;
      if (Math.abs(dx) < 0.002 && Math.abs(dy) < 0.002 && Math.abs(dz) < 0.005) {
        boardFollowTarget = null;
        setBoardCamera(targetSpotId, goal, {
          userInitiated: false,
          broadcast: false,
          immediate: true,
        });
        return;
      }
      const alpha = 0.28;
      setBoardCamera(
        targetSpotId,
        {
          centerX: curr.centerX + dx * alpha,
          centerY: curr.centerY + dy * alpha,
          zoom: curr.zoom + dz * alpha,
        },
        { userInitiated: false, broadcast: false, immediate: true },
      );
      boardFollowRafId = requestAnimationFrameFn(step);
    };
    boardFollowRafId = requestAnimationFrameFn(step);
  }

  function getBoardFollowState(spotId) {
    if (!spotId) {
      return { following: false, presenterName: '', hasPresenter: false, isSelfPresenter: false };
    }
    const presenterLock = getMeetingPresenter(spotId);
    if (!presenterLock) {
      return { following: false, presenterName: '', hasPresenter: false, isSelfPresenter: false };
    }
    const isSelfPresenter = isSelfMeetingPresenter(spotId);
    const presenterName = presenterLock.presenterName || '';
    const following = !isSelfPresenter && boardFollowSpots.has(spotId);
    return { following, presenterName, hasPresenter: true, isSelfPresenter };
  }

  function getBoardPanState() {
    if (activeBoardPan) return 'active';
    if (boardSpacePanHeld || boardTool === 'hand') return 'ready';
    return 'none';
  }
  let localPointerEnabled = false;
  let activeSlidePointer = null;
  let lastPointerSentAt = -Infinity;
  let lastLocalPointerStaleResetAt = -Infinity;
  let pendingPointerFrameId = null;
  let pendingPointerSpotId = null;
  let boardCanvasFocused = false;
  let slidePointerSurface = null;
  let boardKeyboardSurface = null;
  let boardMinimapKeyboardSurface = null;

  function getMeetingPresenter(spotId) {
    return spotId ? (meetingPresenters.get(spotId) ?? null) : null;
  }

  function normalizeMeetingZoneLock(raw) {
    if (!raw || typeof raw !== 'object' || !raw.locked) {
      return {
        locked: false,
        lockedById: null,
        lockedByName: '',
        admittedCount: 0,
        admitted: true,
      };
    }
    return {
      locked: true,
      lockedById: typeof raw.lockedById === 'string' && raw.lockedById ? raw.lockedById : null,
      lockedByName: typeof raw.lockedByName === 'string' ? raw.lockedByName : '',
      admittedCount:
        Number.isInteger(raw.admittedCount) && raw.admittedCount >= 0 ? raw.admittedCount : 0,
      admitted: Boolean(raw.admitted),
    };
  }

  function getMeetingZoneLock(spotId) {
    if (!spotId) return normalizeMeetingZoneLock(null);
    return meetingZoneLocks.get(spotId) ?? normalizeMeetingZoneLock(null);
  }

  function isZoneLocked(spotId) {
    return Boolean(getMeetingZoneLock(spotId).locked);
  }

  function isZoneLockedForSelf(spotId) {
    const lock = getMeetingZoneLock(spotId);
    return Boolean(lock.locked && !lock.admitted);
  }

  function hydrateZoneLocks(rawLocks) {
    meetingZoneLocks.clear();
    incomingZoneKnocks.clear();
    outgoingZoneKnocks.clear();
    if (!rawLocks || typeof rawLocks !== 'object') return;
    for (const [spotId, raw] of Object.entries(rawLocks)) {
      if (!spotId) continue;
      const normalized = normalizeMeetingZoneLock(raw);
      if (normalized.locked) {
        meetingZoneLocks.set(spotId, normalized);
      }
    }
  }

  function getMeetingPoll(spotId) {
    return spotId ? (meetingPolls.get(spotId) ?? null) : null;
  }

  function getMeetingTimer(spotId) {
    return spotId
      ? (meetingTimers.get(spotId) ?? createIdleMeetingTimer())
      : createIdleMeetingTimer();
  }

  function getMeetingNotes(spotId) {
    return spotId
      ? (meetingNotes.get(spotId) ?? createEmptyMeetingNotes())
      : createEmptyMeetingNotes();
  }

  function getMeetingWhiteboard(spotId) {
    return spotId
      ? (meetingWhiteboards.get(spotId) ?? createEmptyMeetingWhiteboard())
      : createEmptyMeetingWhiteboard();
  }

  function isSelfMeetingPresenter(spotId) {
    const lock = getMeetingPresenter(spotId);
    const self = getSelf?.() ?? null;
    return Boolean(lock && self && lock.presenterId === self.id);
  }

  function getActiveBoardPageId(spotId) {
    if (!spotId) return MEETING_WHITEBOARD_DEFAULT_PAGE_ID;
    const board = getMeetingWhiteboard(spotId);
    const localId = localBoardPageIds.get(spotId);
    return resolveMeetingWhiteboardPage(board, localId ?? board.activePageId).id;
  }

  function getActiveBoardPage(spotId) {
    const board = getMeetingWhiteboard(spotId);
    return resolveMeetingWhiteboardPage(board, getActiveBoardPageId(spotId));
  }

  function getBoardHistoryKey(spotId, pageId) {
    return `${spotId}:${pageId || MEETING_WHITEBOARD_DEFAULT_PAGE_ID}`;
  }

  function getMeetingPointer(spotId) {
    return spotId ? (meetingPointers.get(spotId) ?? null) : null;
  }

  function clearPointerStaleTimer(spotId) {
    const handle = pointerStaleTimers.get(spotId);
    if (handle !== undefined) {
      clearTimeoutFn(handle);
      pointerStaleTimers.delete(spotId);
    }
  }

  function clearAllPointerStaleTimers() {
    for (const handle of pointerStaleTimers.values()) {
      clearTimeoutFn(handle);
    }
    pointerStaleTimers.clear();
  }

  function schedulePointerStaleTimeout(spotId) {
    clearPointerStaleTimer(spotId);
    const handle = setTimeoutFn(() => {
      pointerStaleTimers.delete(spotId);
      if (meetingPointers.delete(spotId)) {
        controller.syncPointer(spotId);
      }
    }, MEETING_POINTER_STALE_MS);
    pointerStaleTimers.set(spotId, handle);
  }

  function cancelPendingPointerRender() {
    if (pendingPointerFrameId !== null) {
      cancelAnimationFrameFn?.(pendingPointerFrameId);
      pendingPointerFrameId = null;
    }
    pendingPointerSpotId = null;
  }

  function schedulePointerRender(spotId) {
    pendingPointerSpotId = spotId;
    if (typeof requestAnimationFrameFn !== 'function') {
      const targetSpotId = pendingPointerSpotId;
      pendingPointerSpotId = null;
      controller.syncPointer(targetSpotId);
      return;
    }
    if (pendingPointerFrameId !== null) return;
    pendingPointerFrameId = requestAnimationFrameFn(() => {
      pendingPointerFrameId = null;
      const targetSpotId = pendingPointerSpotId;
      pendingPointerSpotId = null;
      if (targetSpotId) {
        controller.syncPointer(targetSpotId);
      }
    });
  }

  function releaseSlidePointerCapture() {
    if (!activeSlidePointer) return;
    const { pointerId } = activeSlidePointer;
    activeSlidePointer = null;
    if (pointerId !== null && pointerId !== undefined) {
      try {
        slideBodyEl?.releasePointerCapture?.(pointerId);
      } catch {
        // Pointer capture may already be released or unsupported in fake DOM.
      }
    }
  }

  function disableLocalPointer({
    emitHide = true,
    spotId = getActiveZone()?.id ?? null,
    announce = false,
  } = {}) {
    const wasEnabled = localPointerEnabled;
    localPointerEnabled = false;
    releaseSlidePointerCapture();
    lastPointerSentAt = -Infinity;
    lastLocalPointerStaleResetAt = -Infinity;
    slidePointerSurface?.reset?.();
    cancelPendingPointerRender();
    const selfId = getSelf?.()?.id ?? null;
    if (spotId) {
      const existing = meetingPointers.get(spotId);
      if (existing && selfId && existing.presenterId === selfId) {
        meetingPointers.delete(spotId);
        clearPointerStaleTimer(spotId);
      }
      if (emitHide && (wasEnabled || (existing && selfId && existing.presenterId === selfId))) {
        triggerMeetingPointerAction?.(spotId, { action: 'hide' });
      }
      controller.syncPointer(spotId);
    } else {
      controller.syncPointer();
    }
    if (announce && wasEnabled) {
      announcer?.announcePolite?.(translate('meeting.pointerDisabledAnnounce'), {
        dedupeKey: MEETING_POINTER_ANNOUNCE_KEY,
        forceRepeat: true,
      });
    }
  }

  function cancelNotesAutoSave() {
    if (notesAutoSaveTimer !== null) {
      clearTimeoutFn(notesAutoSaveTimer);
      notesAutoSaveTimer = null;
    }
  }

  function isSlideLockedByOther(spotId) {
    const lock = getMeetingPresenter(spotId);
    const self = getSelf?.() ?? null;
    return Boolean(lock && (!self || lock.presenterId !== self.id));
  }

  function hydratePresenters(rawPresenters) {
    hydrateMeetingMap(meetingPresenters, rawPresenters, normalizeMeetingPresenter);
    for (const spotId of [...boardFollowSpots]) {
      if (!getMeetingPresenter(spotId) || isSelfMeetingPresenter(spotId)) {
        boardFollowSpots.delete(spotId);
        if (boardFollowTarget?.spotId === spotId) {
          cancelBoardFollowAnimation();
        }
      }
    }
    for (const [spotId, stored] of [...boardPresenterViewports]) {
      const lock = getMeetingPresenter(spotId);
      if (!lock || stored?.actorId !== lock.presenterId) {
        boardPresenterViewports.delete(spotId);
      }
    }
  }

  function hydratePolls(rawPolls) {
    hydrateMeetingMap(meetingPolls, rawPolls, normalizeMeetingPoll);
  }

  function hydrateTimers(rawTimers, serverNow = null, localNow = nowFn()) {
    hydrateMeetingMap(meetingTimers, rawTimers, (entry) =>
      normalizeMeetingTimer(entry, { serverNow, localNow }),
    );
  }

  function hydrateWatches(rawWatches, serverNow = null, localNow = nowFn()) {
    hydrateMeetingMap(meetingWatches, rawWatches, (entry) =>
      normalizeMeetingWatch(entry, { serverNow, localNow }),
    );
  }

  function hydrateNotes(rawNotes) {
    hydrateMeetingMap(meetingNotes, rawNotes, normalizeMeetingNotes);
  }

  function hydrateWhiteboards(rawWhiteboards) {
    hydrateMeetingMap(meetingWhiteboards, rawWhiteboards, normalizeMeetingWhiteboard);
  }

  const slideReaderEl = mountSlideReader ? mountSlideReader(hudStack) : null;
  if (slideReaderEl && getLocaleFn?.() !== 'en') {
    applyStaticLocale?.(slideReaderEl);
  }

  const drawerTabsEl = getElementById('meeting-drawer-tabs');
  const lockBannerEl = getElementById('meeting-lock-banner');
  const lockBannerTextEl = getElementById('meeting-lock-banner-text');
  const slideToggleEl = getElementById('meeting-slide-toggle');
  const slideBodyEl = getElementById('meeting-slide-body');
  const slideCounterEl = getElementById('meeting-slide-counter');
  const slideSummaryTitleEl = getElementById('meeting-slide-summary-title');
  const slideTitleEl = getElementById('meeting-slide-title');
  const slideSubtitleEl = getElementById('meeting-slide-subtitle');
  const slideBulletsEl = getElementById('meeting-slide-bullets');
  const slideFooterEl = getElementById('meeting-slide-footer');
  const slideImageWrapEl = getElementById('meeting-slide-image-wrap');
  const slideImageEl = getElementById('meeting-slide-image');
  const slideAltFormEl = getElementById('meeting-slide-alt-form');
  const slideAltInputEl = getElementById('meeting-slide-alt-input');
  const slideAltSaveEl = getElementById('meeting-slide-alt-save');
  const slideImageLoadingEl = getElementById('meeting-slide-image-loading');
  const slideImageErrorEl = getElementById('meeting-slide-image-error');
  const slideImageRetryEl = getElementById('meeting-slide-image-retry');
  const slideDeckToggleEl = getElementById('meeting-deck-toggle');
  const slideDeckPanelEl = getElementById('meeting-deck-panel');
  const slideDeckPanelMetaEl = getElementById('meeting-deck-panel-meta');
  const slideDeckAttributionEl = getElementById('meeting-slide-deck-attribution');
  const slideDeckInputEl = getElementById('meeting-slide-deck-input');
  const slideDeckUploadEl = getElementById('meeting-slide-deck-upload');
  const slideDeckResetEl = getElementById('meeting-slide-deck-reset');
  const slideDeckResetConfirmWrapEl = getElementById('meeting-deck-reset-confirm');
  const slideDeckResetConfirmEl = getElementById('meeting-slide-deck-reset-confirm');
  const slideDeckResetCancelEl = getElementById('meeting-slide-deck-reset-cancel');
  const slideDeckPdfCapEl = getElementById('meeting-deck-pdf-cap');
  const slideDeckPdfCapLabelEl = getElementById('meeting-deck-pdf-cap-label');
  const slideDeckPdfCapConfirmEl = getElementById('meeting-deck-pdf-cap-confirm');
  const slideDeckPdfCapCancelEl = getElementById('meeting-deck-pdf-cap-cancel');
  const slideDeckPdfProgressEl = getElementById('meeting-deck-pdf-progress');
  const slideDeckPdfNameEl = getElementById('meeting-deck-pdf-name');
  const slideDeckPdfCancelEl = getElementById('meeting-deck-pdf-cancel');
  const slideDeckPdfBarTrackEl = getElementById('meeting-deck-pdf-bar-track');
  const slideDeckPdfBarFillEl = getElementById('meeting-deck-pdf-bar-fill');
  const slideDeckPdfStatusEl = getElementById('meeting-deck-pdf-status');
  const slideDeckPdfBytesEl = getElementById('meeting-deck-pdf-bytes');
  const slideDeckPdfTruncatedEl = getElementById('meeting-deck-pdf-truncated');
  const slideDeckPdfTruncatedLabelEl = getElementById('meeting-deck-pdf-truncated-label');
  const slideDeckErrorEl = getElementById('meeting-slide-deck-error');
  const slidePointerToggleEl = getElementById('meeting-slide-pointer-toggle');
  const slidePointerOverlayEl = getElementById('meeting-slide-pointer-overlay');
  const slidePointerCursorEl = getElementById('meeting-slide-pointer-cursor');
  const slidePointerLabelEl = getElementById('meeting-slide-pointer-label');
  const slidePrevEl = getElementById('meeting-slide-prev');
  const slideNextEl = getElementById('meeting-slide-next');
  const slidePresenterInlineEl = getElementById('meeting-presenter-inline');
  const slidePresenterBadgeEl = getElementById('meeting-slide-presenter-badge');
  const slideLockToggleEl = getElementById('meeting-slide-lock-toggle');
  const zoneLockToggleEl = getElementById('meeting-zone-lock-toggle');
  const zoneLockLabelEl = getElementById('meeting-zone-lock-label');
  const zoneKnockStripEl = getElementById('meeting-zone-knock-strip');
  const zoneKnockTextEl = getElementById('meeting-zone-knock-text');
  const zoneKnockNoteTextEl = getElementById('meeting-zone-knock-note-text');
  const zoneKnockAdmitEl = getElementById('meeting-zone-knock-admit');
  const zoneKnockDeclineEl = getElementById('meeting-zone-knock-decline');
  const zoneKnockDeclineBarEl = getElementById('meeting-zone-knock-decline-bar');
  const zoneKnockDeclineInputEl = getElementById('meeting-zone-knock-decline-input');
  const zoneKnockDeclineSendEl = getElementById('meeting-zone-knock-decline-send');
  const zoneKnockReasonChipEls = [
    getElementById('meeting-zone-knock-reason-wrapping'),
    getElementById('meeting-zone-knock-reason-private'),
    getElementById('meeting-zone-knock-reason-busy'),
  ].filter(Boolean);
  const zoneLockedBannerEl = getElementById('meeting-zone-locked-banner');
  const zoneLockedTitleEl = getElementById('meeting-zone-locked-title');
  const zoneLockedDetailEl = getElementById('meeting-zone-locked-detail');
  const zoneKnockNoteWrapEl = getElementById('meeting-zone-knock-note-wrap');
  const zoneKnockNoteInputEl = getElementById('meeting-zone-knock-note');
  const zoneKnockBtnEl = getElementById('meeting-zone-knock-btn');
  const zoneKnockCancelBtnEl = getElementById('meeting-zone-knock-cancel-btn');
  const zoneForceUnlockBtnEl = getElementById('meeting-zone-force-unlock-btn');
  let selectedZoneDeclineReasonKey = '';
  let lastRenderedZoneKnockId = null;
  const privateZoneBadgeEl = getElementById('private-zone-badge');
  const watchToggleEl = getElementById('meeting-watch-toggle');
  const watchBodyEl = getElementById('meeting-watch-body');
  const watchSummaryEl = getElementById('meeting-watch-summary');
  const watchFormEl = getElementById('meeting-watch-form');
  const watchUrlInputEl = getElementById('meeting-watch-url-input');
  const watchLoadBtnEl = getElementById('meeting-watch-load-btn');
  const watchClearBtnEl = getElementById('meeting-watch-clear-btn');
  const watchErrorEl = getElementById('meeting-watch-error');
  const watchStageEl = getElementById('meeting-watch-stage');
  const watchIframeEl = getElementById('meeting-watch-iframe');
  const watchEmptyEl = getElementById('meeting-watch-empty');
  const watchOverlayTopEl = getElementById('meeting-watch-overlay-top');
  const watchTitlePillEl = getElementById('meeting-watch-title-pill');
  const watchStatusPillEl = getElementById('meeting-watch-status-pill');
  const watchStatusLabelEl = getElementById('meeting-watch-status-label');
  const watchAutoplayPromptEl = getElementById('meeting-watch-autoplay-prompt');
  const watchUnmutePlayBtnEl = getElementById('meeting-watch-unmute-play-btn');
  const watchPlayBtnEl = getElementById('meeting-watch-play-btn');
  const watchTimeEl = getElementById('meeting-watch-time');
  const watchSeekEl = getElementById('meeting-watch-seek');
  const watchMuteBtnEl = getElementById('meeting-watch-mute-btn');
  const watchVolumeEl = getElementById('meeting-watch-volume');
  const watchPlayer = createMeetingWatchPlayer({
    iframeEl: watchIframeEl,
    nowFn,
    onPlayerInfo: () => {
      controller?.syncWatch?.();
    },
    onAutoplayBlocked: () => {
      controller?.syncWatch?.();
    },
  });
  let watchTickTimer = null;
  function syncWatchTickInterval() {
    const activeZone = controller?.getActiveZone?.() ?? null;
    const watch = activeZone
      ? (meetingWatches.get(activeZone.id) ?? createIdleMeetingWatch())
      : null;
    const shouldTick = Boolean(watch && watch.status === 'playing' && watch.videoId);
    if (shouldTick && watchTickTimer === null) {
      watchTickTimer = setIntervalFn(() => {
        const zone = controller?.getActiveZone?.() ?? null;
        if (!zone) {
          if (watchTickTimer !== null) {
            clearIntervalFn(watchTickTimer);
            watchTickTimer = null;
          }
          return;
        }
        controller?.syncWatch?.(zone.id);
      }, 500);
    } else if (!shouldTick && watchTickTimer !== null) {
      clearIntervalFn(watchTickTimer);
      watchTickTimer = null;
    }
  }
  const timerToggleEl = getElementById('meeting-timer-toggle');
  const timerBodyEl = getElementById('meeting-timer-body');
  const timerDisplayEl = getElementById('meeting-timer-display');
  const timerStatusEl = getElementById('meeting-timer-status');
  const timerStartEl = getElementById('meeting-timer-start');
  const timerPauseEl = getElementById('meeting-timer-pause');
  const timerResetEl = getElementById('meeting-timer-reset');
  const timerCustomMinEl = getElementById('meeting-timer-custom-min');
  const timerCustomSecEl = getElementById('meeting-timer-custom-sec');
  const timerPresetEls = Array.from(
    timerBodyEl?.querySelectorAll?.('[data-timer-preset-ms]') ?? [],
  );
  const pollToggleEl = getElementById('meeting-poll-toggle');
  const pollBodyEl = getElementById('meeting-poll-body');
  const pollSummaryEl = getElementById('meeting-poll-summary');
  const pollEmptyEl = getElementById('meeting-poll-empty');
  const pollEmptyTitleEl = getElementById('meeting-poll-empty-title');
  const pollEmptyDetailEl = getElementById('meeting-poll-empty-detail');
  const pollActiveEl = getElementById('meeting-poll-active');
  const pollQuestionEl = getElementById('meeting-poll-question');
  const pollStatusBadgeEl = getElementById('meeting-poll-status-badge');
  const pollMetaEl = getElementById('meeting-poll-meta');
  const pollOptionsEl = getElementById('meeting-poll-options');
  const pollPrivacyNoteEl = getElementById('meeting-poll-privacy-note');
  const pollCopyEl = getElementById('meeting-poll-copy');
  const pollCloseEl = getElementById('meeting-poll-close');
  const pollClearEl = getElementById('meeting-poll-clear');
  const pollNewEl = getElementById('meeting-poll-new');
  const pollFormEl = getElementById('meeting-poll-form');
  const pollQuestionInputEl = getElementById('meeting-poll-question-input');
  const pollOptionRows = Array.from(
    pollFormEl?.querySelectorAll?.('.meeting-poll-option-row') ?? [],
  );
  const pollMultiSelectEl = getElementById('meeting-poll-multiselect');
  const pollAnonymousEl = getElementById('meeting-poll-anonymous');
  const pollAddOptionEl = getElementById('meeting-poll-add-option');
  const pollCancelEl = getElementById('meeting-poll-cancel');
  const pollSubmitEl = getElementById('meeting-poll-submit');
  const pollErrorEl = getElementById('meeting-poll-error');
  const notesToggleEl = getElementById('meeting-notes-toggle');
  const notesBodyEl = getElementById('meeting-notes-body');
  const notesSummaryEl = getElementById('meeting-notes-summary');
  const notesMetaEl = getElementById('meeting-notes-meta');
  const notesSaveStateEl = getElementById('meeting-notes-save-state');
  const notesLockNoticeEl = getElementById('meeting-notes-lock-notice');
  const notesConflictBannerEl = getElementById('meeting-notes-conflict-banner');
  const notesConflictTextEl = getElementById('meeting-notes-conflict-text');
  const notesLoadLatestEl = getElementById('meeting-notes-load-latest');
  const notesTitleInputEl = getElementById('meeting-notes-title-input');
  const notesBodyInputEl = getElementById('meeting-notes-body-input');
  const notesSaveEl = getElementById('meeting-notes-save');
  const notesCopyEl = getElementById('meeting-notes-copy');
  const notesClearEl = getElementById('meeting-notes-clear');
  const boardToggleEl = getElementById('meeting-board-toggle');
  const boardBodyEl = getElementById('meeting-board-body');
  const boardSummaryEl = getElementById('meeting-board-summary');
  const boardLockNoticeEl = getElementById('meeting-board-lock-notice');
  const boardToolSelectEl = getElementById('meeting-board-tool-select');
  const boardToolHandEl = getElementById('meeting-board-tool-hand');
  const boardToolPenEl = getElementById('meeting-board-tool-pen');
  const boardToolEraserEl = getElementById('meeting-board-tool-eraser');
  const boardToolStickyEl = getElementById('meeting-board-tool-sticky');
  const boardToolTextEl = getElementById('meeting-board-tool-text');
  const boardToolRectEl = getElementById('meeting-board-tool-rect');
  const boardToolCircleEl = getElementById('meeting-board-tool-circle');
  const boardToolArrowEl = getElementById('meeting-board-tool-arrow');
  const boardToolImageEl = getElementById('meeting-board-tool-image');
  const boardImageInputEl = getElementById('meeting-board-image-input');
  const boardColorSwatchEls = Array.from(
    boardBodyEl?.querySelectorAll?.('[data-board-color]') ?? [],
  );
  const boardAddCenterEl = getElementById('meeting-board-add-center');
  const boardUndoEl = getElementById('meeting-board-undo');
  const boardRedoEl = getElementById('meeting-board-redo');
  const boardClearEl = getElementById('meeting-board-clear');
  const boardClearConfirmWrapEl = getElementById('meeting-board-clear-confirm');
  const boardClearConfirmEl = getElementById('meeting-board-clear-confirm-btn');
  const boardClearCancelEl = getElementById('meeting-board-clear-cancel');
  const boardPageDeleteConfirmWrapEl = getElementById('meeting-board-page-delete-confirm');
  const boardPageDeleteConfirmLabelEl = getElementById('meeting-board-page-delete-confirm-label');
  const boardPageDeleteConfirmEl = getElementById('meeting-board-page-delete-confirm-btn');
  const boardPageDeleteCancelEl = getElementById('meeting-board-page-delete-cancel');
  const boardExportEl = getElementById('meeting-board-export');
  const boardPagesTabsEl = getElementById('meeting-board-pages-tabs');
  const boardPageActionsEl = getElementById('meeting-board-page-actions');
  const boardPageRenameEl = getElementById('meeting-board-page-rename');
  const boardPageRenameInputEl = getElementById('meeting-board-page-rename-input');
  const boardPageDeleteEl = getElementById('meeting-board-page-delete');
  const boardPagesCountEl = getElementById('meeting-board-pages-count');
  const boardPageAddEl = getElementById('meeting-board-page-add');
  const boardStageEl = getElementById('meeting-board-stage');
  const boardImagesLayerEl = getElementById('meeting-board-images-layer');
  const boardCanvasEl = getElementById('meeting-board-canvas');
  const boardItemsLayerEl = getElementById('meeting-board-items-layer');
  const boardCursorsLayerEl = getElementById('meeting-board-cursors-layer');
  const boardZoomOutEl = getElementById('meeting-board-zoom-out');
  const boardZoomLabelEl = getElementById('meeting-board-zoom-label');
  const boardZoomInEl = getElementById('meeting-board-zoom-in');
  const boardFitEl = getElementById('meeting-board-fit');
  const boardFollowEl = getElementById('meeting-board-follow');
  const boardCursorsToggleEl = getElementById('meeting-board-cursors-toggle');
  const boardMinimapCanvasEl = getElementById('meeting-board-minimap-canvas');
  const boardStatusEl = getElementById('meeting-board-status');
  const screenToggleEl = getElementById('meeting-screen-toggle');
  const screenBodyEl = getElementById('meeting-screen-body');
  const screenSummaryEl = getElementById('meeting-screen-summary');
  const screenLivePillEl = getElementById('meeting-screen-live-pill');
  const screenLiveLabelEl = getElementById('meeting-screen-live-label');
  const screenTelemetryEl = getElementById('meeting-screen-telemetry');
  const screenSwitcherEl = getElementById('meeting-screen-switcher');
  const screenSharerTabsEl = getElementById('meeting-screen-sharer-tabs');
  const screenSwitcherHintEl = getElementById('meeting-screen-switcher-hint');
  const screenStageEl = getElementById('meeting-screen-stage');
  const screenVideoEl = getElementById('meeting-screen-video');
  const screenAnnotationCanvasEl = getElementById('meeting-screen-annotation-canvas');
  const screenPointersLayerEl = getElementById('meeting-screen-pointers-layer');
  const screenOverlayEl = getElementById('meeting-screen-overlay');
  const screenOverlayTitleEl = getElementById('meeting-screen-overlay-title');
  const screenOverlayDetailEl = getElementById('meeting-screen-overlay-detail');
  const screenOverlayReconnectBtnEl = getElementById('meeting-screen-overlay-reconnect-btn');
  const screenShareBtnEl = getElementById('meeting-screen-share-btn');
  const screenAudioToggleLabelEl = getElementById('meeting-screen-audio-toggle-label');
  const screenAudioToggleEl = getElementById('meeting-screen-audio-toggle');
  const screenReconnectBtnEl = getElementById('meeting-screen-reconnect-btn');
  const screenStopBtnEl = getElementById('meeting-screen-stop-btn');
  const screenForceStopBtnEl = getElementById('meeting-screen-force-stop-btn');
  const screenAnnotateOffEl = getElementById('meeting-screen-annotate-off');
  const screenAnnotatePointerEl = getElementById('meeting-screen-annotate-pointer');
  const screenAnnotateDrawEl = getElementById('meeting-screen-annotate-draw');
  const screenAnnotateHintEl = getElementById('meeting-screen-annotate-hint');
  const screenFsToolbarEl = getElementById('meeting-screen-fs-toolbar');
  const screenFsAnnotateOffEl = getElementById('meeting-screen-fs-annotate-off');
  const screenFsAnnotatePointerEl = getElementById('meeting-screen-fs-annotate-pointer');
  const screenFsAnnotateDrawEl = getElementById('meeting-screen-fs-annotate-draw');
  const screenFsAnnotateHintEl = getElementById('meeting-screen-fs-annotate-hint');
  const screenFsLockDividerEl = getElementById('meeting-screen-fs-lock-divider');
  const screenFsLockBadgeEl = getElementById('meeting-screen-fs-lock-badge');
  const screenFsLockTextEl = getElementById('meeting-screen-fs-lock-text');
  const screenFsExitBtnEl = getElementById('meeting-screen-fs-exit-btn');
  const screenAudioControlsEl = getElementById('meeting-screen-audio-controls');
  const screenAudioMuteBtnEl = getElementById('meeting-screen-audio-mute-btn');
  const screenAudioStatusEl = getElementById('meeting-screen-audio-status');
  const screenAudioVolumeEl = getElementById('meeting-screen-audio-volume');
  const screenAutoplayPromptEl = getElementById('meeting-screen-autoplay-prompt');
  const screenUnmuteBtnEl = getElementById('meeting-screen-unmute-btn');
  const screenFullscreenBtnEl = getElementById('meeting-screen-fullscreen-btn');
  const screenPipBtnEl = getElementById('meeting-screen-pip-btn');

  function cancelBoardPreviewFrame() {
    if (boardPreviewRafId !== null) {
      cancelAnimationFrameFn?.(boardPreviewRafId);
      boardPreviewRafId = null;
    }
  }

  function clearBoardPanState() {
    if (activeBoardPan?.pointerId !== null && activeBoardPan?.pointerId !== undefined) {
      try {
        boardCanvasEl?.releasePointerCapture?.(activeBoardPan.pointerId);
      } catch {
        // Pointer capture may already be released.
      }
    }
    activeBoardPan = null;
    activeBoardTouchPoints.clear();
    lastBoardPinchState = null;
    boardSpacePanHeld = false;
  }

  function clearActiveBoardStroke() {
    cancelBoardPreviewFrame();
    activeBoardArrow = null;
    if (!activeBoardStroke) return;
    const { pointerId } = activeBoardStroke;
    activeBoardStroke = null;
    if (pointerId !== null && pointerId !== undefined) {
      try {
        boardCanvasEl?.releasePointerCapture?.(pointerId);
      } catch {
        // Pointer capture may already be released.
      }
    }
  }

  let controller = null;
  const screenAnnotationStore = createScreenAnnotationStore({
    nowFn,
    fadeMs: MEETING_SCREEN_ANNOTATION_STROKE_FADE_MS,
    pointerIdleMs: MEETING_SCREEN_ANNOTATION_POINTER_IDLE_MS,
  });
  let screenAnnotationMode = 'off';
  let screenPointerSurface = null;
  let screenAnnotationRafId = null;
  let screenAnnotationTimerId = null;
  let cachedScreenStageSize = null;
  let screenAnnotationCanvasDirty = true;
  let lastScreenAnnotationStrokeVersion = -1;
  let lastScreenPointerSentAt = -Infinity;
  let localScreenPointerVisible = false;
  let activeScreenPointer = null;
  let activeScreenStroke = null;
  let screenStrokeSeq = 0;

  function releaseScreenPointerCapture() {
    if (!activeScreenPointer) return;
    const { pointerId } = activeScreenPointer;
    activeScreenPointer = null;
    if (pointerId !== null && pointerId !== undefined) {
      try {
        screenAnnotationCanvasEl?.releasePointerCapture?.(pointerId);
      } catch {
        // Pointer capture may already be released.
      }
    }
  }

  function getActiveScreenSession() {
    const activeZone = getActiveZone?.() ?? null;
    if (!activeZone) return null;
    const state = screenShare.getState();
    const isLive =
      state.status === 'live' || (state.role === 'presenter' && state.status === 'starting');
    if (!isLive || !state.stream || !state.sessionId) return null;
    if (state.spotId && state.spotId !== activeZone.id) return null;
    return { spotId: activeZone.id, sessionId: state.sessionId, state };
  }

  function invalidateScreenStageSizeCache() {
    cachedScreenStageSize = null;
    screenAnnotationCanvasDirty = true;
  }

  function refreshScreenStageSizeCache(entryRect = null) {
    const entryWidth = Number(entryRect?.width);
    const entryHeight = Number(entryRect?.height);
    if (
      Number.isFinite(entryWidth) &&
      entryWidth > 0 &&
      Number.isFinite(entryHeight) &&
      entryHeight > 0
    ) {
      if (
        !cachedScreenStageSize ||
        cachedScreenStageSize.width !== entryWidth ||
        cachedScreenStageSize.height !== entryHeight
      ) {
        cachedScreenStageSize = { width: entryWidth, height: entryHeight };
        screenAnnotationCanvasDirty = true;
      }
      return cachedScreenStageSize;
    }
    const rect = screenStageEl?.getBoundingClientRect?.() ?? null;
    if (rect && rect.width > 0 && rect.height > 0) {
      if (
        !cachedScreenStageSize ||
        cachedScreenStageSize.width !== rect.width ||
        cachedScreenStageSize.height !== rect.height
      ) {
        cachedScreenStageSize = { width: rect.width, height: rect.height };
        screenAnnotationCanvasDirty = true;
      }
      return cachedScreenStageSize;
    }
    if (cachedScreenStageSize !== null) {
      cachedScreenStageSize = null;
      screenAnnotationCanvasDirty = true;
    }
    return null;
  }

  function getScreenVideoContentRect({ refresh = false } = {}) {
    const size =
      refresh || !cachedScreenStageSize ? refreshScreenStageSizeCache() : cachedScreenStageSize;
    if (!size || size.width <= 0 || size.height <= 0) {
      return { left: 0, top: 0, width: 0, height: 0 };
    }
    return computeVideoContentRect(
      size.width,
      size.height,
      screenVideoEl?.videoWidth ?? 0,
      screenVideoEl?.videoHeight ?? 0,
    );
  }

  function cancelScreenAnnotationFrame() {
    if (screenAnnotationRafId !== null) {
      cancelAnimationFrameFn?.(screenAnnotationRafId);
      screenAnnotationRafId = null;
    }
    if (screenAnnotationTimerId !== null) {
      clearTimeoutFn?.(screenAnnotationTimerId);
      screenAnnotationTimerId = null;
    }
  }

  function renderScreenAnnotationsFrame(now = nowFn()) {
    cancelScreenAnnotationFrame();
    const { hasActive, hasFadingStrokes, nextExpiryMs, pointers, strokes, strokeVersion } =
      screenAnnotationStore.prune(now);
    const contentRect = getScreenVideoContentRect();
    const canvasDirty =
      screenAnnotationCanvasDirty ||
      hasFadingStrokes ||
      strokeVersion !== lastScreenAnnotationStrokeVersion;
    renderScreenAnnotationCanvas(screenAnnotationCanvasEl, strokes, contentRect, now, {
      fadeMs: MEETING_SCREEN_ANNOTATION_STROKE_FADE_MS,
      dirty: canvasDirty,
      strokeVersion,
    });
    screenAnnotationCanvasDirty = false;
    lastScreenAnnotationStrokeVersion = strokeVersion;
    renderScreenPointersLayer(screenPointersLayerEl, pointers, contentRect);
    if (hasActive) {
      scheduleScreenAnnotationFrame({ hasFadingStrokes, nextExpiryMs });
    }
  }

  function scheduleScreenAnnotationFrame({ hasFadingStrokes = false, nextExpiryMs = null } = {}) {
    if (screenAnnotationRafId !== null || screenAnnotationTimerId !== null) return;
    if (hasFadingStrokes) {
      if (typeof requestAnimationFrameFn === 'function') {
        screenAnnotationRafId = requestAnimationFrameFn(() => {
          screenAnnotationRafId = null;
          renderScreenAnnotationsFrame(nowFn());
        });
      } else if (typeof setTimeoutFn === 'function') {
        screenAnnotationTimerId = setTimeoutFn(() => {
          screenAnnotationTimerId = null;
          renderScreenAnnotationsFrame(nowFn());
        }, 32);
      }
      return;
    }
    if (typeof setTimeoutFn === 'function' && Number.isFinite(nextExpiryMs) && nextExpiryMs > 0) {
      screenAnnotationTimerId = setTimeoutFn(() => {
        screenAnnotationTimerId = null;
        renderScreenAnnotationsFrame(nowFn());
      }, nextExpiryMs);
    }
  }

  function hideLocalScreenPointer({ emitHide = true, spotId = null, sessionId = null } = {}) {
    releaseScreenPointerCapture();
    const selfId = getSelf?.()?.id ?? null;
    const wasVisible = localScreenPointerVisible;
    localScreenPointerVisible = false;
    if (selfId) {
      screenAnnotationStore.hidePointer(selfId);
    }
    if (emitHide && wasVisible) {
      const active = getActiveScreenSession();
      const targetSpotId = spotId ?? active?.spotId ?? null;
      const targetSessionId = sessionId ?? active?.sessionId ?? null;
      if (targetSpotId && targetSessionId) {
        triggerMeetingScreenAnnotation?.(targetSpotId, {
          action: 'pointer_hide',
          sessionId: targetSessionId,
        });
      }
    }
    renderScreenAnnotationsFrame(nowFn());
  }

  function flushActiveScreenStroke({ final = false, emit = true } = {}) {
    if (!activeScreenStroke) return;
    const current = activeScreenStroke;
    const pointsToSend = current.pendingPoints.slice();
    const now = nowFn();
    if (pointsToSend.length > 0) {
      const lastPoint = pointsToSend[pointsToSend.length - 1];
      current.pendingPoints = final ? [] : [lastPoint];
      current.lastFlushAt = now;
      if (emit) {
        triggerMeetingScreenAnnotation?.(current.spotId, {
          action: 'stroke',
          sessionId: current.sessionId,
          strokeId: current.strokeId,
          final,
          stroke: {
            tool: 'pen',
            color: current.color,
            width: MEETING_WHITEBOARD_DEFAULT_PEN_WIDTH,
            points: pointsToSend,
          },
        });
      }
    }
    if (final) {
      screenAnnotationStore.addStrokeSegment({
        id: current.strokeId,
        authorId: current.authorId,
        authorName: current.authorName,
        stroke: {
          color: current.color,
          width: MEETING_WHITEBOARD_DEFAULT_PEN_WIDTH,
          points: current.lastPoint ? [current.lastPoint] : [],
        },
        final: true,
        now,
      });
      if (current.pointerId !== null && current.pointerId !== undefined) {
        try {
          screenAnnotationCanvasEl?.releasePointerCapture?.(current.pointerId);
        } catch {
          // Pointer capture may already be released.
        }
      }
      activeScreenStroke = null;
      renderScreenAnnotationsFrame(now);
    }
  }

  function clearScreenAnnotations({ resetMode = true, emitHide = false } = {}) {
    cancelScreenAnnotationFrame();
    releaseScreenPointerCapture();
    if (activeScreenStroke) {
      const { pointerId } = activeScreenStroke;
      activeScreenStroke = null;
      if (pointerId !== null && pointerId !== undefined) {
        try {
          screenAnnotationCanvasEl?.releasePointerCapture?.(pointerId);
        } catch {
          // Pointer capture may already be released.
        }
      }
    }
    if (emitHide && localScreenPointerVisible) {
      const active = getActiveScreenSession();
      if (active) {
        triggerMeetingScreenAnnotation?.(active.spotId, {
          action: 'pointer_hide',
          sessionId: active.sessionId,
        });
      }
    }
    localScreenPointerVisible = false;
    lastScreenPointerSentAt = -Infinity;
    screenPointerSurface?.reset?.();
    if (resetMode) {
      screenAnnotationMode = 'off';
    }
    screenAnnotationStore.clear();
    renderScreenAnnotationsFrame(nowFn());
  }

  function setScreenAnnotationMode(
    nextMode,
    { emitHide = true, sync = true, announce = false, restoreFocus = false } = {},
  ) {
    const prevMode = screenAnnotationMode;
    const normalized = nextMode === 'pointer' || nextMode === 'draw' ? nextMode : 'off';
    const active = getActiveScreenSession();
    const lockedByOther = Boolean(active && isSlideLockedByOther(active.spotId));
    const targetMode = active && !lockedByOther ? normalized : 'off';
    if (prevMode === 'pointer' && targetMode !== 'pointer') {
      hideLocalScreenPointer({ emitHide: emitHide && !lockedByOther });
      screenPointerSurface?.reset?.();
    }
    if (prevMode === 'draw' && targetMode !== 'draw' && activeScreenStroke) {
      flushActiveScreenStroke({ final: true, emit: Boolean(active && !lockedByOther) });
    }
    screenAnnotationMode = targetMode;
    if (sync) {
      controller?.syncScreen();
    }
    if (restoreFocus && prevMode === 'pointer' && targetMode !== 'pointer') {
      const screenDoc = resolveDoc(
        screenStageEl,
        screenAnnotationCanvasEl,
        screenFsAnnotatePointerEl,
        screenAnnotatePointerEl,
      );
      const isFs = Boolean(
        screenDoc?.fullscreenElement && screenDoc.fullscreenElement === screenStageEl,
      );
      const preferredTarget = isFs ? screenFsAnnotatePointerEl : screenAnnotatePointerEl;
      if (preferredTarget && screenDoc?.activeElement !== preferredTarget) {
        const candidates = isFs
          ? [
              screenFsAnnotatePointerEl,
              screenAnnotatePointerEl,
              screenFsExitBtnEl,
              screenFullscreenBtnEl,
              screenStopBtnEl,
              screenShareBtnEl,
              screenToggleEl,
            ]
          : [
              screenAnnotatePointerEl,
              screenFullscreenBtnEl,
              screenStopBtnEl,
              screenShareBtnEl,
              screenToggleEl,
            ];
        for (const candidate of candidates) {
          if (focusElement(candidate, { doc: screenDoc })) {
            break;
          }
        }
      }
    }
    if (announce) {
      if (targetMode === 'pointer' && prevMode !== 'pointer') {
        announcer?.announcePolite?.(translate('meeting.screenPointerEnabledAnnounce'), {
          dedupeKey: MEETING_SCREEN_ANNOUNCE_KEY,
          forceRepeat: true,
        });
      } else if (prevMode === 'pointer' && targetMode !== 'pointer') {
        announcer?.announcePolite?.(translate('meeting.screenPointerDisabledAnnounce'), {
          dedupeKey: MEETING_SCREEN_ANNOUNCE_KEY,
          forceRepeat: true,
        });
      }
    }
    renderScreenAnnotationsFrame(nowFn());
  }

  let suppressScreenStateAnnounce = false;
  const screenShare = createMeetingScreenShareController({
    getSelfId: () => getSelf?.()?.id ?? null,
    getActiveZoneId: () => getActiveZone?.()?.id ?? null,
    getIceServers: () => getIceServers?.(),
    sendScreenAction: (spotId, payload) => Boolean(triggerMeetingScreenAction?.(spotId, payload)),
    sendScreenSignal: (spotId, payload) => Boolean(triggerMeetingScreenSignal?.(spotId, payload)),
    onStateChange: () => {
      controller?.syncScreen(undefined, { announce: !suppressScreenStateAnnounce });
    },
    setTimeoutFn,
    clearTimeoutFn,
    setIntervalFn,
    clearIntervalFn,
  });

  controller = createPrivateZoneHudController({
    hudEl: hudEl ?? getElementById('hud'),
    slideReaderEl,
    drawerTabsEl,
    lockBannerEl,
    lockBannerTextEl,
    slideToggleEl,
    slideBodyEl,
    slideCounterEl,
    slideSummaryTitleEl,
    slideTitleEl,
    slideSubtitleEl,
    slideBulletsEl,
    slideFooterEl,
    slideImageWrapEl,
    slideImageEl,
    slideAltFormEl,
    slideAltInputEl,
    slideAltSaveEl,
    slideImageLoadingEl,
    slideImageErrorEl,
    slideImageRetryEl,
    slideDeckToggleEl,
    slideDeckPanelEl,
    slideDeckPanelMetaEl,
    slideDeckAttributionEl,
    slideDeckUploadEl,
    slideDeckResetEl,
    slideDeckResetConfirmWrapEl,
    slideDeckResetConfirmEl,
    slideDeckResetCancelEl,
    slideDeckErrorEl,
    slidePointerToggleEl,
    slidePointerOverlayEl,
    slidePointerCursorEl,
    slidePointerLabelEl,
    slidePresenterInlineEl,
    slidePresenterBadgeEl,
    slideLockToggleEl,
    slidePrevEl,
    slideNextEl,
    watchToggleEl,
    watchBodyEl,
    watchSummaryEl,
    watchUrlInputEl,
    watchLoadBtnEl,
    watchClearBtnEl,
    watchErrorEl,
    watchStageEl,
    watchEmptyEl,
    watchOverlayTopEl,
    watchTitlePillEl,
    watchStatusPillEl,
    watchStatusLabelEl,
    watchAutoplayPromptEl,
    watchPlayBtnEl,
    watchTimeEl,
    watchSeekEl,
    watchMuteBtnEl,
    watchVolumeEl,
    getWatch: (spotId) =>
      spotId ? (meetingWatches.get(spotId) ?? createIdleMeetingWatch()) : createIdleMeetingWatch(),
    getWatchViewerCount: (spotId) => {
      const spot = meetingSpots.find((entry) => entry.id === spotId);
      if (!spot) return 1;
      const othersMap = getOthers?.() ?? null;
      const radiusSq = (spot.radius ?? 4.5) * (spot.radius ?? 4.5);
      let count = 1;
      if (othersMap) {
        for (const other of othersMap.values()) {
          if (!other) continue;
          const dx = (other.x ?? 0) - spot.x;
          const dz = (other.north ?? 0) - spot.north;
          if (dx * dx + dz * dz <= radiusSq) {
            count += 1;
          }
        }
      }
      return count;
    },
    getWatchPlayerSnapshot: () => watchPlayer.getSnapshot(),
    onSyncWatchPlayer: (watchState) => {
      watchPlayer.syncToState(watchState, { nowMs: nowFn() });
      syncWatchTickInterval();
    },
    timerToggleEl,
    timerBodyEl,
    timerDisplayEl,
    timerStatusEl,
    timerStartEl,
    timerPauseEl,
    timerResetEl,
    timerCustomMinEl,
    timerCustomSecEl,
    timerPresetEls,
    pollToggleEl,
    pollBodyEl,
    pollSummaryEl,
    pollEmptyEl,
    pollEmptyTitleEl,
    pollEmptyDetailEl,
    pollActiveEl,
    pollQuestionEl,
    pollStatusBadgeEl,
    pollMetaEl,
    pollOptionsEl,
    pollPrivacyNoteEl,
    pollCopyEl,
    pollCloseEl,
    pollClearEl,
    pollNewEl,
    pollFormEl,
    pollQuestionInputEl,
    pollOptionRows,
    pollCancelEl,
    pollErrorEl,
    notesToggleEl,
    notesBodyEl,
    notesSummaryEl,
    notesMetaEl,
    notesSaveStateEl,
    notesLockNoticeEl,
    notesConflictBannerEl,
    notesConflictTextEl,
    notesLoadLatestEl,
    notesTitleInputEl,
    notesBodyInputEl,
    notesSaveEl,
    notesCopyEl,
    notesClearEl,
    boardToggleEl,
    boardBodyEl,
    boardSummaryEl,
    boardLockNoticeEl,
    boardToolSelectEl,
    boardToolHandEl,
    boardToolPenEl,
    boardToolEraserEl,
    boardToolStickyEl,
    boardToolTextEl,
    boardToolRectEl,
    boardToolCircleEl,
    boardToolArrowEl,
    boardToolImageEl,
    boardColorSwatchEls,
    boardAddCenterEl,
    boardUndoEl,
    boardRedoEl,
    boardClearEl,
    boardClearConfirmWrapEl,
    boardClearConfirmEl,
    boardClearCancelEl,
    boardPageDeleteConfirmWrapEl,
    boardPageDeleteConfirmLabelEl,
    boardPageDeleteConfirmEl,
    boardPageDeleteCancelEl,
    boardExportEl,
    boardPagesTabsEl,
    boardPageActionsEl,
    boardPageRenameEl,
    boardPageRenameInputEl,
    boardPageDeleteEl,
    boardPagesCountEl,
    boardPageAddEl,
    boardStageEl,
    boardImagesLayerEl,
    boardCanvasEl,
    boardItemsLayerEl,
    boardCursorsLayerEl,
    boardZoomOutEl,
    boardZoomLabelEl,
    boardZoomInEl,
    boardFitEl,
    boardFollowEl,
    boardCursorsToggleEl,
    boardMinimapCanvasEl,
    boardStatusEl,
    screenToggleEl,
    screenBodyEl,
    screenSummaryEl,
    screenLivePillEl,
    screenLiveLabelEl,
    screenTelemetryEl,
    screenSwitcherEl,
    screenSharerTabsEl,
    screenSwitcherHintEl,
    screenStageEl,
    screenVideoEl,
    screenAnnotationCanvasEl,
    screenPointersLayerEl,
    screenOverlayEl,
    screenOverlayTitleEl,
    screenOverlayDetailEl,
    screenOverlayReconnectBtnEl,
    screenShareBtnEl,
    screenAudioToggleLabelEl,
    screenAudioToggleEl,
    screenReconnectBtnEl,
    screenStopBtnEl,
    screenForceStopBtnEl,
    screenAnnotateOffEl,
    screenAnnotatePointerEl,
    screenAnnotateDrawEl,
    screenAnnotateHintEl,
    screenFsToolbarEl,
    screenFsAnnotateOffEl,
    screenFsAnnotatePointerEl,
    screenFsAnnotateDrawEl,
    screenFsAnnotateHintEl,
    screenFsLockDividerEl,
    screenFsLockBadgeEl,
    screenFsLockTextEl,
    screenFsExitBtnEl,
    screenAudioControlsEl,
    screenAudioMuteBtnEl,
    screenAudioStatusEl,
    screenAudioVolumeEl,
    screenAutoplayPromptEl,
    screenUnmuteBtnEl,
    screenFullscreenBtnEl,
    screenPipBtnEl,
    onSelectScreenShare: (sessionId) => screenShare.selectShare(sessionId),
    getScreenAnnotationMode: () => screenAnnotationMode,
    onResetScreenAnnotationMode: ({ emitHide = true, sync = true } = {}) => {
      setScreenAnnotationMode('off', {
        emitHide,
        sync,
        announce: emitHide && screenAnnotationMode === 'pointer',
        restoreFocus: emitHide,
      });
    },
    onScreenSessionChange: () => {
      clearScreenAnnotations({ resetMode: true, emitHide: false });
    },
    getScreenState: () => screenShare.getState(),
    getSlide: (spotId) => getWorld?.()?.getMeetingSlide?.(spotId) ?? null,
    getPresenter: getMeetingPresenter,
    getPoll: getMeetingPoll,
    getTimer: getMeetingTimer,
    getNotes: getMeetingNotes,
    getNotesDraft: (spotId) => (spotId ? (notesDrafts.get(spotId) ?? null) : null),
    getWhiteboard: getMeetingWhiteboard,
    getWhiteboardActivePageId: (spotId) => getActiveBoardPageId(spotId),
    getRenamingBoardPageId: () => renamingBoardPageId,
    getWhiteboardPreview: (spotId) =>
      activeBoardStroke &&
      activeBoardStroke.spotId === spotId &&
      activeBoardStroke.pageId === getActiveBoardPageId(spotId)
        ? activeBoardStroke.stroke
        : null,
    getWhiteboardPendingStrokes: (spotId) =>
      spotId ? (pendingBoardStrokes.get(spotId) ?? []) : [],
    getWhiteboardSyncStatus: (spotId) => {
      if (!spotId) return null;
      const feedback = boardSyncFeedback.get(spotId) ?? null;
      if (feedback) return feedback;
      const socket = getSocket?.() ?? null;
      if (socket && socket.readyState !== openSocketReadyState) {
        return { state: 'offline' };
      }
      return null;
    },
    getWhiteboardTool: () => boardTool,
    getWhiteboardColor: () => boardColor,
    getWhiteboardCamera: getBoardCamera,
    getWhiteboardFollowState: getBoardFollowState,
    getWhiteboardPanState: getBoardPanState,
    getWhiteboardHistoryState: (spotId, pageId) =>
      spotId
        ? (boardHistoryState.get(
            getBoardHistoryKey(spotId, pageId ?? getActiveBoardPageId(spotId)),
          ) ?? null)
        : null,
    getSelectedBoardItemId: () => selectedBoardItemId,
    getEditingBoardItemId: () => editingBoardItemId,
    onSelectBoardPage: (spotId, pageId) => {
      if (!spotId || !pageId) return;
      if (getActiveBoardPageId(spotId) !== pageId) {
        emitLocalBoardCursorHide(spotId);
      }
      selectedBoardItemId = null;
      editingBoardItemId = null;
      renamingBoardPageId = null;
      localBoardPageIds.set(spotId, pageId);
      if (boardFollowSpots.has(spotId)) {
        boardFollowSpots.delete(spotId);
        if (boardFollowTarget?.spotId === spotId) {
          cancelBoardFollowAnimation();
        }
      }
      if (isSelfMeetingPresenter(spotId)) {
        triggerMeetingWhiteboardAction?.(spotId, {
          action: 'page_select',
          pageId,
        });
      }
      controller.syncBoard(spotId);
    },
    onStartRenameBoardPage: (pageId) => {
      const activeZone = getActiveZone();
      if (!activeZone || isSlideLockedByOther(activeZone.id)) return;
      controller.setBoardPageDeleteConfirmPageId(null, { restoreFocus: false });
      renamingBoardPageId = pageId;
      controller.syncBoard(activeZone.id);
    },
    onCommitRenameBoardPage: (spotId, pageId, rawTitle, { restoreFocus = true } = {}) => {
      renamingBoardPageId = null;
      const syncOptions = restoreFocus ? undefined : { suppressFocusRestore: true };
      if (!spotId || !pageId || isSlideLockedByOther(spotId)) {
        controller.syncBoard(spotId, syncOptions);
        return;
      }
      const board = getMeetingWhiteboard(spotId);
      const idx = board.pages?.findIndex((page) => page.id === pageId) ?? -1;
      if (idx !== -1) {
        const nextTitle = normalizeMeetingWhiteboardPageTitle(rawTitle, idx);
        if (board.pages[idx].title !== nextTitle) {
          triggerMeetingWhiteboardAction?.(spotId, {
            action: 'page_rename',
            pageId,
            title: nextTitle,
          });
        }
      }
      controller.syncBoard(spotId, syncOptions);
    },
    onCancelRenameBoardPage: ({ restoreFocus = true } = {}) => {
      renamingBoardPageId = null;
      controller.syncBoard(undefined, restoreFocus ? undefined : { suppressFocusRestore: true });
    },
    onSelectBoardItem: (itemId) => {
      if (selectedBoardItemId === itemId && editingBoardItemId === null) return;
      selectedBoardItemId = itemId;
      if (editingBoardItemId !== itemId) editingBoardItemId = null;
      controller.syncBoard();
    },
    onStartEditBoardItem: (itemId) => {
      const activeZone = getActiveZone();
      if (!activeZone || isSlideLockedByOther(activeZone.id)) return;
      selectedBoardItemId = itemId;
      editingBoardItemId = itemId;
      controller.syncBoard(activeZone.id);
    },
    onCommitEditBoardItem: (spotId, itemId, rawText, { restoreFocus = true } = {}) => {
      editingBoardItemId = null;
      const syncOptions = restoreFocus ? undefined : { suppressFocusRestore: true };
      if (!spotId || !itemId || isSlideLockedByOther(spotId)) {
        controller.syncBoard(spotId, syncOptions);
        return;
      }
      const activePage = getActiveBoardPage(spotId);
      const existing = activePage.items?.find((entry) => entry.id === itemId);
      const nextText = normalizeMeetingWhiteboardText(rawText);
      if (existing && existing.text !== nextText) {
        triggerMeetingWhiteboardAction?.(spotId, {
          action: 'item_update',
          pageId: activePage.id,
          itemId,
          patch: { text: nextText },
        });
      }
      controller.syncBoard(spotId, syncOptions);
    },
    onUpdateBoardImageAlt: (spotId, itemId, rawAlt) => {
      if (!spotId || !itemId || isSlideLockedByOther(spotId)) return;
      const activePage = getActiveBoardPage(spotId);
      const existing = activePage.items?.find((entry) => entry.id === itemId);
      if (existing?.type !== 'image') return;
      const nextAlt = normalizeMeetingWhiteboardImageAlt(rawAlt);
      if ((existing.alt ?? '') === nextAlt) return;
      triggerMeetingWhiteboardAction?.(spotId, {
        action: 'item_update',
        pageId: activePage.id,
        itemId,
        patch: { alt: nextAlt },
      });
    },
    onCancelEditBoardItem: ({ restoreFocus = true } = {}) => {
      editingBoardItemId = null;
      controller.syncBoard(undefined, restoreFocus ? undefined : { suppressFocusRestore: true });
    },
    onMoveBoardItem: (spotId, itemId, patch) => {
      if (!spotId || !itemId || !patch || isSlideLockedByOther(spotId)) return;
      triggerMeetingWhiteboardAction?.(spotId, {
        action: 'item_update',
        pageId: getActiveBoardPageId(spotId),
        itemId,
        patch,
      });
    },
    onDeleteBoardItem: (spotId, itemId) => {
      if (!spotId || !itemId || isSlideLockedByOther(spotId)) return;
      const activePage = getActiveBoardPage(spotId);
      const existing = activePage.items?.find((entry) => entry.id === itemId);
      const selfId = getSelf?.()?.id ?? null;
      if (!existing || (existing.authorId !== selfId && !getIsRoomHost?.())) return;
      if (selectedBoardItemId === itemId) selectedBoardItemId = null;
      if (editingBoardItemId === itemId) editingBoardItemId = null;
      triggerMeetingWhiteboardAction?.(spotId, {
        action: 'item_delete',
        pageId: activePage.id,
        itemId,
      });
      controller.syncBoard(spotId);
    },
    onNudgeBoardItem: (spotId, itemId, dx, dy) => {
      if (!spotId || !itemId || isSlideLockedByOther(spotId)) return;
      const activePage = getActiveBoardPage(spotId);
      const item = activePage.items?.find((entry) => entry.id === itemId);
      if (!item) return;
      let patch;
      if (item.type === 'arrow') {
        const minDx = MEETING_WHITEBOARD_WORLD_MIN - Math.min(item.x, item.x2);
        const maxDx = MEETING_WHITEBOARD_WORLD_MAX - Math.max(item.x, item.x2);
        const minDy = MEETING_WHITEBOARD_WORLD_MIN - Math.min(item.y, item.y2);
        const maxDy = MEETING_WHITEBOARD_WORLD_MAX - Math.max(item.y, item.y2);
        const clampedDx = Math.min(maxDx, Math.max(minDx, dx));
        const clampedDy = Math.min(maxDy, Math.max(minDy, dy));
        patch = {
          x: Math.round((item.x + clampedDx) * 10_000) / 10_000,
          y: Math.round((item.y + clampedDy) * 10_000) / 10_000,
          x2: Math.round((item.x2 + clampedDx) * 10_000) / 10_000,
          y2: Math.round((item.y2 + clampedDy) * 10_000) / 10_000,
        };
      } else {
        const maxX = Math.max(
          MEETING_WHITEBOARD_WORLD_MIN,
          MEETING_WHITEBOARD_WORLD_MAX - (item.w ?? 0.18),
        );
        const maxY = Math.max(
          MEETING_WHITEBOARD_WORLD_MIN,
          MEETING_WHITEBOARD_WORLD_MAX - (item.h ?? 0.16),
        );
        patch = {
          x:
            Math.round(
              Math.min(maxX, Math.max(MEETING_WHITEBOARD_WORLD_MIN, item.x + dx)) * 10_000,
            ) / 10_000,
          y:
            Math.round(
              Math.min(maxY, Math.max(MEETING_WHITEBOARD_WORLD_MIN, item.y + dy)) * 10_000,
            ) / 10_000,
        };
      }
      triggerMeetingWhiteboardAction?.(spotId, {
        action: 'item_update',
        pageId: activePage.id,
        itemId,
        patch,
      });
    },
    getWhiteboardKeyboardCursor: (spotId) => {
      if (!spotId || !boardCanvasEl || !boardKeyboardSurface) return null;
      const doc = resolveDoc(boardCanvasEl, boardBodyEl);
      const isFocused = boardCanvasFocused || doc?.activeElement === boardCanvasEl;
      if (!isFocused || isSlideLockedByOther(spotId)) return null;
      const pos = boardKeyboardSurface.getPosition();
      return {
        x: pos.x,
        y: pos.y,
        drawing: Boolean(activeBoardStroke && activeBoardStroke.spotId === spotId),
        color: boardColor,
        tool: boardTool,
      };
    },
    getWhiteboardRemoteCursors: getRemoteBoardCursorsForSpot,
    isWhiteboardCursorsVisible: () => boardCursorsVisible,
    getPointer: getMeetingPointer,
    isLocalPointerEnabled: () => localPointerEnabled,
    isDeckUploadInFlight: () => deckUploadInFlight,
    isPdfPageCapOpen: () =>
      Boolean(pendingPdfCapResolve || (slideDeckPdfCapEl && !slideDeckPdfCapEl.hidden)),
    onCancelPdfPageCap: () => {
      cancelActivePdfImport({ announce: true, restoreFocus: true });
    },
    slideImageLoader: runtimeSlideImageLoader,
    getSelfId: () => getSelf?.()?.id ?? null,
    getIsRoomHost: () => Boolean(getIsRoomHost?.()),
    onVoteOption: (spotId, optionIndex, pollId) => {
      triggerMeetingPollAction?.(spotId, { action: 'vote', optionIndex, pollId });
    },
    onBoardCollapsed: () => {
      emitLocalBoardCursorHide();
      renamingBoardPageId = null;
      cancelBoardCameraFrame();
      clearBoardPanState();
      clearActiveBoardStroke();
    },
    onBoardFullSync: cancelBoardCameraFrame,
    onTimerComplete: (zone, timer) => {
      const self = getSelf?.() ?? null;
      const isSelfTimer = Boolean(self && timer?.updatedById && timer.updatedById === self.id);
      if (getQuietMode?.() && !isSelfTimer) return;
      const blockedPeers = getBlockedPeers?.();
      if (timer?.updatedById && blockedPeers?.has(timer.updatedById)) return;
      playBell?.();
      const zoneName = localize(zone).name;
      showToast?.(translate('meeting.timerLabel'), translate('meeting.timerFinishedToast'), {
        announce: false,
      });
      announcer?.announcePolite?.(translate('meeting.timerFinishedAnnounce', { zone: zoneName }), {
        dedupeKey: MEETING_TIMER_ANNOUNCE_KEY,
        forceRepeat: true,
      });
    },
    nowFn,
    setIntervalFn,
    clearIntervalFn,
    announcer,
    focusWorld,
    t: translate,
    localizeSpot: localize,
    getLocaleFn,
  });

  function readCustomTimerDurationMs() {
    const mins = Number.parseInt(timerCustomMinEl?.value ?? '0', 10);
    const secs = Number.parseInt(timerCustomSecEl?.value ?? '0', 10);
    const safeMins = Number.isFinite(mins) ? Math.max(0, Math.min(60, mins)) : 0;
    const safeSecs = Number.isFinite(secs) ? Math.max(0, Math.min(59, secs)) : 0;
    return (
      clampMeetingTimerDurationMs((safeMins * 60 + safeSecs) * 1000) ??
      MEETING_TIMER_DEFAULT_DURATION_MS
    );
  }

  function syncPollOptionRowVisibility() {
    const visibleCount = pollOptionRows.filter((row) => !row.hidden).length;
    setElementHidden(pollAddOptionEl, visibleCount >= MEETING_POLL_MAX_OPTIONS, {
      doc: resolveDoc(pollAddOptionEl, pollSubmitEl, pollQuestionInputEl, pollToggleEl),
      candidates: [pollSubmitEl, pollQuestionInputEl, pollToggleEl],
      fallback: focusWorld,
    });
  }

  function getPollFormInputs() {
    const inputs = [];
    if (pollQuestionInputEl) inputs.push(pollQuestionInputEl);
    for (const row of pollOptionRows) {
      const input = row.querySelector?.('input');
      if (input) inputs.push(input);
    }
    return inputs;
  }

  function clearPollFieldErrors({ announce = false } = {}) {
    const inputs = getPollFormInputs();
    if (inputs.length === 0) {
      setFieldErrorState({
        input: null,
        errorEl: pollErrorEl,
        message: null,
        announcer,
        dedupeKey: MEETING_POLL_ANNOUNCE_KEY,
        announce,
      });
      return;
    }
    for (const input of inputs) {
      setFieldErrorState({
        input,
        errorEl: pollErrorEl,
        message: null,
        announcer,
        dedupeKey: MEETING_POLL_ANNOUNCE_KEY,
        announce,
      });
    }
  }

  function setPollFieldError(input, message, { announce = true, focus = false } = {}) {
    clearPollFieldErrors();
    setFieldErrorState({
      input,
      errorEl: pollErrorEl,
      message,
      announcer,
      dedupeKey: MEETING_POLL_ANNOUNCE_KEY,
      announce,
    });
    if (focus) {
      input?.focus?.();
    }
  }

  function clearPollForm() {
    if (pollQuestionInputEl) pollQuestionInputEl.value = '';
    if (pollMultiSelectEl) pollMultiSelectEl.checked = false;
    if (pollAnonymousEl) pollAnonymousEl.checked = false;
    pollOptionRows.forEach((row, index) => {
      const input = row.querySelector?.('input');
      if (input) input.value = '';
      setElementHidden(row, index >= MEETING_POLL_MIN_OPTIONS, {
        doc: resolveDoc(row, pollQuestionInputEl, pollAddOptionEl, pollSubmitEl),
        candidates: [pollQuestionInputEl, pollAddOptionEl, pollSubmitEl, pollToggleEl],
        fallback: focusWorld,
      });
    });
    clearPollFieldErrors();
    syncPollOptionRowVisibility();
  }

  function setDeckErrorMessage(message, { announce = true } = {}) {
    setFieldErrorState({
      input: slideDeckUploadEl,
      errorEl: slideDeckErrorEl,
      message: message || null,
      announcer,
      dedupeKey: MEETING_DECK_ANNOUNCE_KEY,
      announce,
    });
  }

  function mapDeckErrorCode(errorCode) {
    switch (errorCode) {
      case 'unsupported_media_type':
        return translate('meeting.deckErrorUnsupported');
      case 'deck_empty':
        return translate('meeting.deckErrorEmpty');
      case 'deck_too_many_slides':
        return translate('meeting.deckErrorTooMany');
      case 'deck_too_large':
        return translate('meeting.deckErrorTooLarge');
      case 'pdf_encrypted':
        return translate('meeting.deckErrorPdfEncrypted');
      case 'pdf_invalid':
        return translate('meeting.deckErrorPdfInvalid');
      case 'pdf_mixed_selection':
        return translate('meeting.deckErrorPdfMixed');
      case 'presenter_locked':
        return translate('meeting.deckErrorLocked');
      case 'rate_limited':
        return translate('meeting.deckErrorRateLimited');
      case 'offline':
        return translate('meeting.deckErrorOffline');
      default:
        return translate('meeting.deckErrorFailed');
    }
  }

  let deckUploadInFlight = false;
  let deckUploadAbortController = null;
  let pendingPdfCapResolve = null;
  let deckUploadRunSeq = 0;
  let activeDeckUploadRunId = 0;

  function hidePdfCapBanner({ restoreFocus = false } = {}) {
    if (!slideDeckPdfCapEl) return false;
    const wasVisible = !slideDeckPdfCapEl.hidden;
    const restored = setElementHidden(slideDeckPdfCapEl, true, {
      doc: resolveDoc(slideDeckPdfCapEl, slideDeckUploadEl, slideDeckToggleEl, slideToggleEl),
      candidates: restoreFocus
        ? [slideDeckUploadEl, slideDeckToggleEl, slideToggleEl, slideBodyEl]
        : [slideDeckToggleEl, slideToggleEl, slideBodyEl],
      fallback: focusWorld,
    });
    if (
      restoreFocus &&
      wasVisible &&
      !restored &&
      slideDeckUploadEl &&
      !slideDeckUploadEl.disabled
    ) {
      slideDeckUploadEl.focus?.();
    }
    return restored;
  }

  function hidePdfProgressCard({ restoreFocus = false } = {}) {
    if (slideDeckPdfTruncatedEl) {
      slideDeckPdfTruncatedEl.hidden = true;
    }
    if (slideDeckPdfProgressEl?.dataset) {
      delete slideDeckPdfProgressEl.dataset.phase;
    }
    if (slideDeckPdfBarTrackEl) {
      if (slideDeckPdfBarTrackEl.dataset) {
        delete slideDeckPdfBarTrackEl.dataset.phase;
      }
      slideDeckPdfBarTrackEl.setAttribute?.('aria-valuenow', '0');
    }
    if (slideDeckPdfBarFillEl?.style) {
      slideDeckPdfBarFillEl.style.width = '0%';
    }
    if (!slideDeckPdfProgressEl) return;
    setElementHidden(slideDeckPdfProgressEl, true, {
      doc: resolveDoc(slideDeckPdfProgressEl, slideDeckUploadEl, slideDeckToggleEl, slideToggleEl),
      candidates: restoreFocus
        ? [slideDeckUploadEl, slideDeckToggleEl, slideToggleEl, slideBodyEl]
        : [slideDeckToggleEl, slideToggleEl, slideBodyEl],
      fallback: focusWorld,
    });
  }

  function cancelActivePdfImport({ announce = true, restoreFocus = true } = {}) {
    const resolveCap = pendingPdfCapResolve;
    pendingPdfCapResolve = null;
    if (resolveCap) {
      resolveCap(false);
    }
    const abortController = deckUploadAbortController;
    deckUploadAbortController = null;
    if (abortController && !abortController.signal.aborted) {
      abortController.abort();
    }
    const wasInFlight = deckUploadInFlight;
    activeDeckUploadRunId = 0;
    deckUploadInFlight = false;
    if (wasInFlight) {
      const activeZone = getActiveZone();
      const syncedEnd = activeZone ? controller.syncPresenter(activeZone.id) : false;
      if (!syncedEnd && slideDeckUploadEl) {
        slideDeckUploadEl.disabled = false;
        slideDeckUploadEl.textContent = translate('meeting.deckUpload');
      }
    }
    hidePdfCapBanner({ restoreFocus });
    hidePdfProgressCard({ restoreFocus });
    if (announce) {
      announcer?.announcePolite?.(translate('meeting.deckPdfCancelledAnnounce'), {
        dedupeKey: MEETING_DECK_ANNOUNCE_KEY,
        forceRepeat: true,
      });
    }
  }

  function requestPdfPageCapConfirmation({ totalPages, maxSlides }) {
    if (!slideDeckPdfCapEl) {
      return Promise.resolve(false);
    }
    hidePdfProgressCard({ restoreFocus: false });
    if (slideDeckPdfCapLabelEl) {
      slideDeckPdfCapLabelEl.textContent = translate('meeting.deckPdfCapPrompt', {
        total: totalPages,
        max: maxSlides,
      });
    }
    if (slideDeckPdfCapConfirmEl) {
      slideDeckPdfCapConfirmEl.textContent = translate('meeting.deckPdfCapConfirm', {
        max: maxSlides,
      });
    }
    slideDeckPdfCapEl.hidden = false;
    slideDeckPdfCapConfirmEl?.focus?.();
    return new Promise((resolve) => {
      pendingPdfCapResolve = resolve;
    });
  }

  function updatePdfProgressUI({
    currentPage,
    totalPages,
    sourcePages,
    totalBytes,
    maxBytes,
    truncated,
    fileName,
  }) {
    hidePdfCapBanner({ restoreFocus: false });
    if (slideDeckPdfProgressEl) {
      slideDeckPdfProgressEl.hidden = false;
      if (slideDeckPdfProgressEl.dataset) {
        slideDeckPdfProgressEl.dataset.phase = 'rendering';
      }
    }
    if (slideDeckPdfCancelEl) {
      slideDeckPdfCancelEl.disabled = false;
    }
    if (slideDeckPdfNameEl) {
      slideDeckPdfNameEl.textContent = translate('meeting.deckPdfFileSummary', {
        name: fileName,
        count: sourcePages,
      });
    }
    const pct = Math.max(
      0,
      Math.min(100, Math.round((currentPage / Math.max(1, totalPages)) * 100)),
    );
    if (slideDeckPdfBarTrackEl?.dataset) {
      slideDeckPdfBarTrackEl.dataset.phase = 'rendering';
    }
    slideDeckPdfBarTrackEl?.setAttribute?.('aria-valuenow', String(pct));
    if (slideDeckPdfBarFillEl?.style) {
      slideDeckPdfBarFillEl.style.width = `${pct}%`;
    }
    if (slideDeckPdfStatusEl) {
      slideDeckPdfStatusEl.textContent = translate('meeting.deckPdfRendering', {
        current: currentPage,
        total: totalPages,
      });
    }
    if (slideDeckPdfBytesEl) {
      const usedMb = (Math.max(0, totalBytes) / (1024 * 1024)).toFixed(1);
      const maxMb = (Math.max(1, maxBytes) / (1024 * 1024)).toFixed(1);
      slideDeckPdfBytesEl.textContent = translate('meeting.deckPdfBytes', {
        used: usedMb,
        max: maxMb,
      });
    }
    if (slideDeckPdfTruncatedEl) {
      if (truncated) {
        if (slideDeckPdfTruncatedLabelEl) {
          slideDeckPdfTruncatedLabelEl.textContent = translate('meeting.deckPdfTruncatedNotice', {
            max: totalPages,
            total: sourcePages,
          });
        }
        slideDeckPdfTruncatedEl.hidden = false;
      } else {
        slideDeckPdfTruncatedEl.hidden = true;
      }
    }
  }

  function setPdfProgressUploading({ slideCount = 0 } = {}) {
    hidePdfCapBanner({ restoreFocus: false });
    if (slideDeckPdfProgressEl) {
      slideDeckPdfProgressEl.hidden = false;
      if (slideDeckPdfProgressEl.dataset) {
        slideDeckPdfProgressEl.dataset.phase = 'uploading';
      }
    }
    if (slideDeckPdfCancelEl) {
      slideDeckPdfCancelEl.disabled = false;
    }
    if (slideDeckPdfBarTrackEl) {
      if (slideDeckPdfBarTrackEl.dataset) {
        slideDeckPdfBarTrackEl.dataset.phase = 'uploading';
      }
      slideDeckPdfBarTrackEl.removeAttribute?.('aria-valuenow');
    }
    if (slideDeckPdfBarFillEl?.style) {
      slideDeckPdfBarFillEl.style.width = '100%';
    }
    if (slideDeckPdfStatusEl) {
      slideDeckPdfStatusEl.textContent = translate('meeting.deckPdfUploading', {
        count: Math.max(0, slideCount),
      });
    }
  }

  async function handleDeckFileSelection(fileList) {
    if (deckUploadInFlight) return;
    const activeZone = getActiveZone();
    if (!activeZone) return;
    setDeckErrorMessage('', { announce: false });
    if (isSlideLockedByOther(activeZone.id)) {
      setDeckErrorMessage(mapDeckErrorCode('presenter_locked'));
      return;
    }
    const roomId = getRoomId?.();
    const sessionToken = getSessionToken?.();
    if (!roomId || !sessionToken || !fetchFn) {
      setDeckErrorMessage(mapDeckErrorCode('offline'));
      return;
    }
    const isPdfSelection = Array.from(fileList ?? []).some(isPdfDeckFile);
    const runId = ++deckUploadRunSeq;
    activeDeckUploadRunId = runId;
    deckUploadInFlight = true;
    const abortController = typeof AbortController === 'function' ? new AbortController() : null;
    deckUploadAbortController = abortController;
    const syncedStart = controller.syncPresenter(activeZone.id);
    if (!syncedStart && slideDeckUploadEl) {
      setElementDisabled(slideDeckUploadEl, true, {
        doc: resolveDoc(slideDeckUploadEl, slideToggleEl, slideBodyEl),
        candidates: [slideToggleEl, slideBodyEl],
        fallback: focusWorld,
      });
      slideDeckUploadEl.textContent = translate('meeting.deckUploading');
    }
    try {
      const prepared = await prepareCustomSlideDeckUpload(fileList, {
        rasterizePdf,
        signal: abortController?.signal ?? null,
        onPdfProgress: updatePdfProgressUI,
        onPdfPageCapExceeded: requestPdfPageCapConfirmation,
      });
      if (abortController?.signal?.aborted || activeDeckUploadRunId !== runId) {
        return;
      }
      if (!prepared.ok) {
        if (prepared.error === 'pdf_cancelled') {
          return;
        }
        setDeckErrorMessage(mapDeckErrorCode(prepared.error));
        return;
      }
      const currentZone = getActiveZone();
      if (!currentZone || currentZone.id !== activeZone.id) {
        return;
      }
      if (isSlideLockedByOther(activeZone.id)) {
        setDeckErrorMessage(mapDeckErrorCode('presenter_locked'));
        return;
      }
      const url = `/api/rooms/${encodeURIComponent(roomId)}/meeting-spots/${encodeURIComponent(activeZone.id)}/deck`;
      const uploadReq = buildMeetingDeckUploadRequest(prepared.payload);
      if (isPdfSelection || (slideDeckPdfProgressEl && !slideDeckPdfProgressEl.hidden)) {
        setPdfProgressUploading({
          slideCount: Array.isArray(prepared.payload?.slides) ? prepared.payload.slides.length : 0,
        });
      }
      const response = await fetchFn(url, {
        method: 'POST',
        headers: {
          ...uploadReq.headers,
          'X-Coco-Session-Token': sessionToken,
        },
        body: uploadReq.body,
        ...(abortController?.signal ? { signal: abortController.signal } : {}),
      });
      if (abortController?.signal?.aborted || activeDeckUploadRunId !== runId) {
        return;
      }
      if (!response.ok) {
        let errorCode = 'deck_failed';
        try {
          const data = await response.json();
          if (typeof data?.error === 'string') errorCode = data.error;
        } catch {
          if (response.status === 413) errorCode = 'deck_too_large';
          else if (response.status === 415) errorCode = 'unsupported_media_type';
          else if (response.status === 403) errorCode = 'presenter_locked';
          else if (response.status === 429) errorCode = 'rate_limited';
        }
        if (abortController?.signal?.aborted || activeDeckUploadRunId !== runId) {
          return;
        }
        setDeckErrorMessage(mapDeckErrorCode(errorCode));
        return;
      }
      setDeckErrorMessage('', { announce: false });
    } catch {
      if (!abortController?.signal?.aborted && activeDeckUploadRunId === runId) {
        setDeckErrorMessage(mapDeckErrorCode('deck_failed'));
      }
    } finally {
      if (activeDeckUploadRunId === runId) {
        activeDeckUploadRunId = 0;
        pendingPdfCapResolve = null;
        deckUploadAbortController = null;
        deckUploadInFlight = false;
        hidePdfCapBanner({ restoreFocus: false });
        hidePdfProgressCard({ restoreFocus: false });
        const syncedEnd = controller.syncPresenter(activeZone.id);
        if (!syncedEnd && slideDeckUploadEl) {
          slideDeckUploadEl.disabled = false;
          slideDeckUploadEl.textContent = translate('meeting.deckUpload');
        }
      }
    }
  }

  function wireMeetingSlideReaderListeners() {
    slideToggleEl?.addEventListener('click', () => {
      const expanded = controller.toggleSlideExpanded();
      if (!expanded && localPointerEnabled) {
        disableLocalPointer({ emitHide: true });
      }
    });
    slidePointerToggleEl?.addEventListener('click', () => {
      const activeZone = getActiveZone();
      if (!activeZone || isSlideLockedByOther(activeZone.id)) return;
      if (localPointerEnabled) {
        disableLocalPointer({ emitHide: true, spotId: activeZone.id, announce: true });
      } else {
        localPointerEnabled = true;
        controller.getSlideBodyRect({ refresh: true });
        controller.syncPointer(activeZone.id);
        announcer?.announcePolite?.(translate('meeting.pointerEnabledAnnounce'), {
          dedupeKey: MEETING_POINTER_ANNOUNCE_KEY,
          forceRepeat: true,
        });
      }
    });
    slideBodyEl?.addEventListener('pointerenter', () => {
      if (localPointerEnabled) {
        controller.getSlideBodyRect({ refresh: true });
      }
    });
    slideBodyEl?.addEventListener('scroll', () => controller.invalidateSlideBodyRect(), {
      passive: true,
    });
    if (slideReaderEl && slideReaderEl !== slideBodyEl) {
      slideReaderEl.addEventListener?.('scroll', () => controller.invalidateSlideBodyRect(), {
        passive: true,
      });
    }
    if (drawerTabsEl) {
      drawerTabsEl.addEventListener?.('scroll', () => controller.syncDrawerTabsOverflow(), {
        passive: true,
      });
    }
    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      window.addEventListener(
        'resize',
        () => {
          controller.invalidateSlideBodyRect();
          controller.invalidateBoardRects();
          controller.syncDrawerTabsOverflow();
        },
        {
          passive: true,
        },
      );
    }
    if (typeof ResizeObserver === 'function' && slideBodyEl) {
      const slideBodyResizeObserver = new ResizeObserver(() => {
        controller.invalidateSlideBodyRect();
      });
      slideBodyResizeObserver.observe(slideBodyEl);
    }
    if (typeof ResizeObserver === 'function' && (boardStageEl || boardCanvasEl)) {
      const boardResizeObserver = new ResizeObserver(() => {
        controller.invalidateBoardRects();
      });
      if (boardStageEl) boardResizeObserver.observe(boardStageEl);
      if (boardCanvasEl && boardCanvasEl !== boardStageEl) {
        boardResizeObserver.observe(boardCanvasEl);
      }
    }
    if (typeof ResizeObserver === 'function' && drawerTabsEl) {
      const drawerTabsResizeObserver = new ResizeObserver(() => {
        controller.syncDrawerTabsOverflow();
      });
      drawerTabsResizeObserver.observe(drawerTabsEl);
    }
    function updateLocalSlidePointer(spotId, rawX, rawY, { immediate = false } = {}) {
      const clampedX = Math.min(1, Math.max(0, rawX));
      const clampedY = Math.min(1, Math.max(0, rawY));
      const validated = validateMeetingPointerCoords({ x: clampedX, y: clampedY });
      if (!validated.ok) return false;
      const self = getSelf?.() ?? null;
      const now = nowFn();
      if (self?.id) {
        meetingPointers.set(spotId, {
          presenterId: self.id,
          presenterName: self.name ?? '',
          x: validated.x,
          y: validated.y,
          updatedAt: now,
        });
        if (immediate || now - lastLocalPointerStaleResetAt >= MEETING_POINTER_THROTTLE_MS) {
          lastLocalPointerStaleResetAt = now;
          schedulePointerStaleTimeout(spotId);
        }
        schedulePointerRender(spotId);
      }
      if (immediate || now - lastPointerSentAt >= MEETING_POINTER_THROTTLE_MS) {
        lastPointerSentAt = now;
        triggerMeetingPointerAction?.(spotId, {
          action: 'move',
          x: validated.x,
          y: validated.y,
        });
      }
      return true;
    }

    const INTERACTIVE_DESCENDANT_SELECTOR =
      'button, a, input, select, textarea, [contenteditable="true"], [contenteditable=""], [role="button"], [role="tab"]';

    function isInteractiveNode(node) {
      if (!node || typeof node !== 'object') return false;
      const tag = typeof node.tagName === 'string' ? node.tagName.toUpperCase() : '';
      const role =
        typeof node.getAttribute === 'function' ? node.getAttribute('role') : (node.role ?? null);
      return (
        tag === 'INPUT' ||
        tag === 'TEXTAREA' ||
        tag === 'SELECT' ||
        tag === 'BUTTON' ||
        tag === 'A' ||
        role === 'button' ||
        role === 'tab' ||
        Boolean(node.isContentEditable)
      );
    }

    function isInteractiveDescendantTarget(target, container) {
      if (!target || target === container) return false;
      if (isInteractiveNode(target)) return true;
      if (typeof target.closest === 'function') {
        const interactiveAncestor = target.closest(INTERACTIVE_DESCENDANT_SELECTOR);
        if (interactiveAncestor && interactiveAncestor !== container) {
          if (!container || typeof container.contains !== 'function') return true;
          return container.contains(interactiveAncestor);
        }
      }
      let node = target.parentNode ?? target.parentElement ?? null;
      while (node && node !== container) {
        if (isInteractiveNode(node)) return true;
        node = node.parentNode ?? node.parentElement ?? null;
      }
      return false;
    }

    function emitLocalPointerPosition(event, { immediate = false } = {}) {
      if (!localPointerEnabled) return;
      const activeZone = getActiveZone();
      if (!activeZone || isSlideLockedByOther(activeZone.id)) {
        disableLocalPointer({ emitHide: false, spotId: activeZone?.id ?? null });
        return;
      }
      const rect = controller.getSlideBodyRect();
      if (!rect || rect.width <= 0 || rect.height <= 0) return;
      const rawScrollTop = Number(slideBodyEl?.scrollTop);
      const scrollTop = Number.isFinite(rawScrollTop) && rawScrollTop > 0 ? rawScrollTop : 0;
      const rawScrollHeight = Number(slideBodyEl?.scrollHeight);
      const scrollHeight =
        Number.isFinite(rawScrollHeight) && rawScrollHeight > 0 ? rawScrollHeight : 0;
      const contentHeight = Math.max(scrollHeight, rect.height);
      const rawX = (event.clientX - rect.left) / rect.width;
      const rawY = (event.clientY - rect.top + scrollTop) / contentHeight;
      const clampedX = Math.min(1, Math.max(0, rawX));
      const clampedY = Math.min(1, Math.max(0, rawY));
      slidePointerSurface?.setPosition?.(clampedX, clampedY);
      updateLocalSlidePointer(activeZone.id, clampedX, clampedY, { immediate });
    }

    slidePointerSurface = createKeyboard2DSurfaceController({
      initialX: 0.5,
      initialY: 0.5,
      isEnabled: () => {
        if (!localPointerEnabled) return false;
        const activeZone = getActiveZone();
        if (!activeZone || isSlideLockedByOther(activeZone.id)) {
          disableLocalPointer({ emitHide: false, spotId: activeZone?.id ?? null });
          return false;
        }
        return true;
      },
      allowActionKey: false,
      allowEscapeKey: true,
      onMove: ({ x, y }) => {
        const activeZone = getActiveZone();
        if (!activeZone || isSlideLockedByOther(activeZone.id)) return;
        updateLocalSlidePointer(activeZone.id, x, y);
      },
      onEscape: () => {
        const activeZone = getActiveZone();
        disableLocalPointer({ emitHide: true, spotId: activeZone?.id ?? null, announce: true });
      },
    });

    slideBodyEl?.addEventListener('keydown', (event) => {
      if (!localPointerEnabled) return;
      if (isInteractiveDescendantTarget(event.target, slideBodyEl)) return;
      slidePointerSurface.handleKeyDown(event);
    });

    function hideLocalPointer() {
      if (!localPointerEnabled) return;
      const activeZone = getActiveZone();
      if (!activeZone) return;
      cancelPendingPointerRender();
      lastLocalPointerStaleResetAt = -Infinity;
      const selfId = getSelf?.()?.id ?? null;
      const existing = meetingPointers.get(activeZone.id);
      if (existing && selfId && existing.presenterId === selfId) {
        meetingPointers.delete(activeZone.id);
        clearPointerStaleTimer(activeZone.id);
        controller.syncPointer(activeZone.id);
      }
      triggerMeetingPointerAction?.(activeZone.id, { action: 'hide' });
    }

    function finishCapturedSlidePointer(event) {
      if (!activeSlidePointer) return;
      if (
        activeSlidePointer.pointerId !== null &&
        event?.pointerId !== undefined &&
        event.pointerId !== activeSlidePointer.pointerId
      ) {
        return;
      }
      releaseSlidePointerCapture();
      hideLocalPointer();
    }

    slideBodyEl?.addEventListener('pointerdown', (event) => {
      if (!localPointerEnabled) return;
      if (!event?.pointerType || event.pointerType === 'mouse') return;
      const activeZone = getActiveZone();
      if (!activeZone || isSlideLockedByOther(activeZone.id)) {
        disableLocalPointer({ emitHide: false, spotId: activeZone?.id ?? null });
        return;
      }
      if (
        activeSlidePointer &&
        activeSlidePointer.pointerId !== null &&
        event.pointerId !== undefined &&
        event.pointerId !== activeSlidePointer.pointerId
      ) {
        return;
      }
      event.preventDefault?.();
      controller.getSlideBodyRect({ refresh: true });
      const pointerId = event.pointerId ?? null;
      activeSlidePointer = { pointerId };
      if (pointerId !== null) {
        try {
          slideBodyEl.setPointerCapture?.(pointerId);
        } catch {
          // Fake DOM or unsupported capture target.
        }
      }
      emitLocalPointerPosition(event, { immediate: true });
    });
    slideBodyEl?.addEventListener('pointermove', (event) => {
      if (!localPointerEnabled) return;
      if (
        activeSlidePointer &&
        activeSlidePointer.pointerId !== null &&
        event?.pointerId !== undefined &&
        event.pointerId !== activeSlidePointer.pointerId
      ) {
        return;
      }
      emitLocalPointerPosition(event);
    });
    slideBodyEl?.addEventListener('pointerup', (event) => {
      if (!localPointerEnabled) return;
      finishCapturedSlidePointer(event);
    });
    slideBodyEl?.addEventListener('pointercancel', (event) => {
      if (!localPointerEnabled) return;
      finishCapturedSlidePointer(event);
    });
    slideBodyEl?.addEventListener('pointerleave', () => {
      if (!localPointerEnabled || activeSlidePointer) return;
      hideLocalPointer();
    });
    slideDeckUploadEl?.addEventListener('click', () => {
      const activeZone = getActiveZone();
      if (!activeZone || deckUploadInFlight) return;
      if (isSlideLockedByOther(activeZone.id)) {
        setDeckErrorMessage(mapDeckErrorCode('presenter_locked'));
        return;
      }
      if (slideDeckInputEl) {
        slideDeckInputEl.value = '';
        slideDeckInputEl.click?.();
      }
    });
    slideDeckInputEl?.addEventListener('change', () => {
      const files = slideDeckInputEl.files;
      if (files && files.length > 0) {
        void handleDeckFileSelection(files);
      }
    });
    slideDeckToggleEl?.addEventListener('click', () => {
      controller.toggleDeckPanel();
    });
    slideDeckPanelEl?.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && controller.handleEscape()) {
        event.preventDefault?.();
        event.stopPropagation?.();
      }
    });
    slideDeckResetEl?.addEventListener('click', () => {
      const activeZone = getActiveZone();
      if (!activeZone) return;
      setDeckErrorMessage('', { announce: false });
      controller.setDeckResetConfirmOpen(true, { restoreFocus: true });
    });
    slideDeckResetCancelEl?.addEventListener('click', () => {
      controller.setDeckResetConfirmOpen(false, { restoreFocus: true });
    });
    slideDeckPdfCancelEl?.addEventListener('click', () => {
      cancelActivePdfImport({ announce: true, restoreFocus: true });
    });
    slideDeckPdfCapCancelEl?.addEventListener('click', () => {
      cancelActivePdfImport({ announce: true, restoreFocus: true });
    });
    slideDeckPdfCapConfirmEl?.addEventListener('click', () => {
      const resolveCap = pendingPdfCapResolve;
      pendingPdfCapResolve = null;
      hidePdfCapBanner({ restoreFocus: false });
      resolveCap?.(true);
    });
    slideDeckResetConfirmEl?.addEventListener('click', () => {
      const activeZone = getActiveZone();
      if (!activeZone) return;
      setDeckErrorMessage('', { announce: false });
      controller.setDeckResetConfirmOpen(false, { restoreFocus: true });
      const sent = triggerMeetingDeckReset?.(activeZone.id);
      if (sent === false && !isSlideLockedByOther(activeZone.id)) {
        setDeckErrorMessage(translate('meeting.deckResetErrorOffline'), { announce: false });
      }
    });
    slideAltInputEl?.addEventListener('focus', () => clearInput?.());
    slideAltFormEl?.addEventListener('submit', (event) => {
      event?.preventDefault?.();
      const activeZone = getActiveZone();
      if (!activeZone) return;
      if (isSlideLockedByOther(activeZone.id)) {
        setDeckErrorMessage(mapDeckErrorCode('presenter_locked'));
        return;
      }
      const activeSlide = getWorld?.()?.getMeetingSlide?.(activeZone.id) ?? null;
      if (
        !activeSlide?.isCustomDeck ||
        activeSlide.kind !== 'image' ||
        !Number.isInteger(activeSlide.index)
      ) {
        return;
      }
      const nextAlt = normalizeMeetingSlideText(
        slideAltInputEl?.value ?? '',
        MEETING_SLIDE_ALT_MAX_LENGTH,
      );
      if (slideAltInputEl) slideAltInputEl.value = nextAlt;
      setDeckErrorMessage('', { announce: false });
      triggerMeetingSlideAltUpdate?.(activeZone.id, activeSlide.index, nextAlt);
    });
    slideImageRetryEl?.addEventListener('click', () => {
      controller.retrySlideImage();
    });
    slidePrevEl?.addEventListener('click', () => {
      const activeZone = getActiveZone();
      if (activeZone) triggerMeetingSlideAction?.(activeZone.id, 'prev');
    });
    slideNextEl?.addEventListener('click', () => {
      const activeZone = getActiveZone();
      if (activeZone) triggerMeetingSlideAction?.(activeZone.id, 'next');
    });
    slideLockToggleEl?.addEventListener('click', () => {
      const activeZone = getActiveZone();
      if (!activeZone || isZoneLockedForSelf(activeZone.id)) return;
      const lock = getMeetingPresenter(activeZone.id);
      const self = getSelf?.() ?? null;
      const isSelfPresenter = Boolean(lock && self && lock.presenterId === self.id);
      const canHostUnlock = Boolean(lock && !isSelfPresenter && getIsRoomHost?.());
      if (isSelfPresenter || canHostUnlock) {
        triggerMeetingSlideAction?.(activeZone.id, 'release');
      } else if (!lock) {
        triggerMeetingSlideAction?.(activeZone.id, 'claim');
      }
    });
    zoneLockToggleEl?.addEventListener('click', () => {
      const activeZone = getActiveZone();
      if (!activeZone) return;
      const lock = getMeetingZoneLock(activeZone.id);
      sendMeetingActionPacket?.(
        'meeting_zone_lock',
        activeZone.id,
        { action: lock.locked ? 'unlock' : 'lock' },
        {
          allowWhenLocked: true,
          offlineTitleKey: 'meeting.zoneLockBtn',
          offlineDedupeKey: 'meeting-zone-lock',
        },
      );
    });
    zoneForceUnlockBtnEl?.addEventListener('click', () => {
      const activeZone = getActiveZone();
      if (!activeZone || !getIsRoomHost?.()) return;
      sendMeetingActionPacket?.(
        'meeting_zone_lock',
        activeZone.id,
        { action: 'unlock' },
        {
          allowWhenLocked: true,
          offlineTitleKey: 'meeting.zoneLockBtn',
          offlineDedupeKey: 'meeting-zone-lock',
        },
      );
    });
    const sanitizeZoneKnockField = (value) => {
      if (typeof value !== 'string') return '';
      const cleaned = value.replace(/\s+/g, ' ').trim();
      if (!cleaned) return '';
      return cleaned.length > 120 ? cleaned.slice(0, 120).trimEnd() : cleaned;
    };
    const resetZoneDeclineBar = () => {
      selectedZoneDeclineReasonKey = '';
      if (zoneKnockDeclineBarEl) {
        setElementHidden(zoneKnockDeclineBarEl, true, {
          doc: resolveDoc(zoneKnockDeclineBarEl, zoneKnockDeclineEl, zoneLockToggleEl),
          candidates: [zoneKnockDeclineEl, zoneLockToggleEl],
          fallback: focusWorld,
        });
      }
      zoneKnockDeclineEl?.setAttribute?.('aria-expanded', 'false');
      if (zoneKnockDeclineInputEl) zoneKnockDeclineInputEl.value = '';
      for (const chip of zoneKnockReasonChipEls) {
        chip.setAttribute?.('aria-pressed', 'false');
      }
    };
    const submitZoneKnock = () => {
      const activeZone = getActiveZone();
      if (!activeZone) return;
      const note = sanitizeZoneKnockField(zoneKnockNoteInputEl?.value ?? '');
      sendMeetingActionPacket?.(
        'meeting_zone_knock',
        activeZone.id,
        { action: 'knock', ...(note ? { note } : {}) },
        {
          allowWhenLocked: true,
          offlineTitleKey: 'meeting.zoneKnockBtn',
          offlineDedupeKey: 'meeting-zone-knock',
        },
      );
    };
    const submitZoneDecline = () => {
      const activeZone = getActiveZone();
      const knockId = zoneKnockStripEl?.dataset?.knockId;
      if (!activeZone || !knockId) return;
      const customReason = sanitizeZoneKnockField(zoneKnockDeclineInputEl?.value ?? '');
      const presetReason = selectedZoneDeclineReasonKey
        ? sanitizeZoneKnockField(translate(selectedZoneDeclineReasonKey))
        : '';
      const reason = customReason || presetReason;
      sendMeetingActionPacket?.(
        'meeting_zone_knock',
        activeZone.id,
        { action: 'decline', knockId, ...(reason ? { reason } : {}) },
        {
          allowWhenLocked: true,
          offlineTitleKey: 'meeting.zoneKnockDecline',
          offlineDedupeKey: 'meeting-zone-knock',
        },
      );
      resetZoneDeclineBar();
    };
    zoneKnockBtnEl?.addEventListener('click', submitZoneKnock);
    zoneKnockNoteInputEl?.addEventListener('focus', () => clearInput?.());
    zoneKnockNoteInputEl?.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault?.();
        submitZoneKnock();
      }
    });
    zoneKnockCancelBtnEl?.addEventListener('click', () => {
      const activeZone = getActiveZone();
      if (!activeZone) return;
      const outgoing = outgoingZoneKnocks.get(activeZone.id);
      sendMeetingActionPacket?.(
        'meeting_zone_knock',
        activeZone.id,
        { action: 'cancel', ...(outgoing?.knockId ? { knockId: outgoing.knockId } : {}) },
        {
          allowWhenLocked: true,
          offlineTitleKey: 'meeting.zoneKnockBtn',
          offlineDedupeKey: 'meeting-zone-knock',
        },
      );
    });
    zoneKnockAdmitEl?.addEventListener('click', () => {
      const activeZone = getActiveZone();
      const knockId = zoneKnockStripEl?.dataset?.knockId;
      if (!activeZone || !knockId) return;
      resetZoneDeclineBar();
      sendMeetingActionPacket?.(
        'meeting_zone_knock',
        activeZone.id,
        { action: 'admit', knockId },
        {
          allowWhenLocked: true,
          offlineTitleKey: 'meeting.zoneKnockAdmit',
          offlineDedupeKey: 'meeting-zone-knock',
        },
      );
    });
    zoneKnockDeclineEl?.addEventListener('click', () => {
      if (!zoneKnockDeclineBarEl) {
        submitZoneDecline();
        return;
      }
      const nextOpen = zoneKnockDeclineBarEl.hidden;
      zoneKnockDeclineBarEl.hidden = !nextOpen;
      zoneKnockDeclineEl.setAttribute?.('aria-expanded', String(nextOpen));
      if (nextOpen) {
        (zoneKnockReasonChipEls[0] ?? zoneKnockDeclineInputEl)?.focus?.({ preventScroll: true });
      }
    });
    for (const chip of zoneKnockReasonChipEls) {
      chip.addEventListener('click', () => {
        const key = chip.dataset?.zoneKnockReasonKey || '';
        const isSame = Boolean(key && selectedZoneDeclineReasonKey === key);
        selectedZoneDeclineReasonKey = isSame ? '' : key;
        for (const other of zoneKnockReasonChipEls) {
          const pressed = other === chip && !isSame;
          other.setAttribute?.('aria-pressed', String(pressed));
        }
        if (!isSame && zoneKnockDeclineInputEl?.value) {
          zoneKnockDeclineInputEl.value = '';
        }
      });
    }
    zoneKnockDeclineInputEl?.addEventListener('focus', () => clearInput?.());
    zoneKnockDeclineInputEl?.addEventListener('input', () => {
      if (selectedZoneDeclineReasonKey && (zoneKnockDeclineInputEl.value ?? '').trim()) {
        selectedZoneDeclineReasonKey = '';
        for (const chip of zoneKnockReasonChipEls) {
          chip.setAttribute?.('aria-pressed', 'false');
        }
      }
    });
    zoneKnockDeclineInputEl?.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault?.();
        submitZoneDecline();
      }
    });
    zoneKnockDeclineBarEl?.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && !zoneKnockDeclineBarEl.hidden) {
        event.preventDefault?.();
        event.stopPropagation?.();
        resetZoneDeclineBar();
        zoneKnockDeclineEl?.focus?.({ preventScroll: true });
      }
    });
    zoneKnockDeclineSendEl?.addEventListener('click', submitZoneDecline);
    timerToggleEl?.addEventListener('click', () => {
      if (localPointerEnabled) disableLocalPointer({ emitHide: true });
      controller.toggleTimerExpanded();
    });
    pollToggleEl?.addEventListener('click', () => {
      if (localPointerEnabled) disableLocalPointer({ emitHide: true });
      controller.togglePollExpanded();
    });
    notesToggleEl?.addEventListener('click', () => {
      if (localPointerEnabled) disableLocalPointer({ emitHide: true });
      controller.toggleNotesExpanded();
    });
    boardToggleEl?.addEventListener('click', () => {
      if (localPointerEnabled) disableLocalPointer({ emitHide: true });
      controller.toggleBoardExpanded();
    });
    screenToggleEl?.addEventListener('click', () => {
      if (localPointerEnabled) disableLocalPointer({ emitHide: true });
      controller.toggleScreenExpanded();
    });
    watchToggleEl?.addEventListener('click', () => {
      if (localPointerEnabled) disableLocalPointer({ emitHide: true });
      controller.toggleWatchExpanded();
    });
    watchUrlInputEl?.addEventListener('input', () => {
      controller.setWatchError('');
    });
    watchFormEl?.addEventListener('submit', (event) => {
      event.preventDefault?.();
      const activeZone = getActiveZone();
      if (!activeZone) return;
      const rawUrl = watchUrlInputEl?.value ?? '';
      const parsed = parseYouTubeVideoId(rawUrl);
      if (!parsed.ok) {
        controller.setWatchError(translate('meeting.watchErrorInvalidUrl'));
        watchUrlInputEl?.focus?.({ preventScroll: true });
        return;
      }
      controller.setWatchError('');
      triggerMeetingWatchAction(activeZone.id, {
        action: 'load',
        url: parsed.canonicalUrl,
        positionSec: 0,
      });
    });
    watchClearBtnEl?.addEventListener('click', () => {
      const activeZone = getActiveZone();
      if (!activeZone) return;
      controller.setWatchError('');
      if (watchUrlInputEl) watchUrlInputEl.value = '';
      triggerMeetingWatchAction(activeZone.id, { action: 'clear' });
    });
    watchPlayBtnEl?.addEventListener('click', () => {
      const activeZone = getActiveZone();
      if (!activeZone) return;
      const current = meetingWatches.get(activeZone.id) ?? createIdleMeetingWatch();
      if (!current.videoId) return;
      const snap = watchPlayer.getSnapshot();
      const pos =
        snap.ready && Number.isFinite(snap.currentTimeSec)
          ? snap.currentTimeSec
          : computeMeetingWatchPositionSec(current, nowFn());
      const durationSec = snap.durationSec > 0 ? snap.durationSec : current.durationSec;
      triggerMeetingWatchAction(activeZone.id, {
        action: current.status === 'playing' ? 'pause' : 'play',
        positionSec: pos,
        ...(durationSec > 0 ? { durationSec } : {}),
        ...(snap.title ? { title: snap.title } : {}),
      });
    });
    watchSeekEl?.addEventListener('change', () => {
      const activeZone = getActiveZone();
      if (!activeZone) return;
      const current = meetingWatches.get(activeZone.id) ?? createIdleMeetingWatch();
      if (!current.videoId) return;
      const targetSec = Number(watchSeekEl.value);
      if (!Number.isFinite(targetSec) || targetSec < 0) return;
      const snap = watchPlayer.getSnapshot();
      const durationSec = snap.durationSec > 0 ? snap.durationSec : current.durationSec;
      triggerMeetingWatchAction(activeZone.id, {
        action: 'seek',
        positionSec: targetSec,
        ...(durationSec > 0 ? { durationSec } : {}),
      });
    });
    watchMuteBtnEl?.addEventListener('click', () => {
      const snap = watchPlayer.getSnapshot();
      watchPlayer.setMuted(!snap.muted);
    });
    watchVolumeEl?.addEventListener('input', () => {
      watchPlayer.setVolume(Number(watchVolumeEl.value));
    });
    watchUnmutePlayBtnEl?.addEventListener('click', () => {
      const activeZone = getActiveZone();
      const current = activeZone
        ? (meetingWatches.get(activeZone.id) ?? createIdleMeetingWatch())
        : null;
      watchPlayer.unmuteAndPlay(current);
    });
    screenShareBtnEl?.addEventListener('click', () => {
      const activeZone = getActiveZone();
      if (!activeZone) return;
      const includeAudio = screenAudioToggleEl ? Boolean(screenAudioToggleEl.checked) : true;
      void screenShare.startShare(activeZone.id, { audio: includeAudio });
    });
    const handleScreenReconnectClick = () => {
      const state = screenShare.getState();
      screenShare.retryWatch(state.selectedSessionId ?? state.sessionId);
    };
    screenOverlayReconnectBtnEl?.addEventListener('click', handleScreenReconnectClick);
    screenReconnectBtnEl?.addEventListener('click', handleScreenReconnectClick);
    screenAudioMuteBtnEl?.addEventListener('click', () => {
      controller.toggleScreenAudioMute();
    });
    screenAudioVolumeEl?.addEventListener('input', (event) => {
      const rawValue = event?.target?.value ?? screenAudioVolumeEl.value;
      controller.setScreenAudioVolume(rawValue);
    });
    screenUnmuteBtnEl?.addEventListener('click', () => {
      controller.unmuteScreenAudioFromPrompt();
    });
    screenStopBtnEl?.addEventListener('click', () => {
      const state = screenShare.getState();
      if (state.isPresenting) {
        screenShare.stopShare({ emitStop: true });
      } else if (getIsRoomHost?.()) {
        const activeZone = getActiveZone();
        if (activeZone) {
          screenShare.forceStopRemote(activeZone.id, state.selectedSessionId ?? state.sessionId);
        }
      }
    });
    screenForceStopBtnEl?.addEventListener('click', () => {
      if (!getIsRoomHost?.()) return;
      const activeZone = getActiveZone();
      const state = screenShare.getState();
      if (activeZone && state.isViewingRemote) {
        screenShare.forceStopRemote(activeZone.id, state.selectedSessionId ?? state.sessionId);
      }
    });
    screenFullscreenBtnEl?.addEventListener('click', () => {
      const doc =
        screenStageEl?.ownerDocument ?? (typeof document !== 'undefined' ? document : null);
      if (!screenStageEl || !doc) return;
      if (doc.fullscreenElement === screenStageEl) {
        void Promise.resolve(doc.exitFullscreen?.()).catch(() => {});
      } else {
        void Promise.resolve(screenStageEl.requestFullscreen?.()).catch(() => {});
      }
    });
    screenFsExitBtnEl?.addEventListener('click', () => {
      const doc =
        screenStageEl?.ownerDocument ?? (typeof document !== 'undefined' ? document : null);
      if (!screenStageEl || !doc) return;
      if (doc.fullscreenElement === screenStageEl) {
        void Promise.resolve(doc.exitFullscreen?.()).catch(() => {});
      }
    });
    screenPipBtnEl?.addEventListener('click', () => {
      const doc =
        screenVideoEl?.ownerDocument ?? (typeof document !== 'undefined' ? document : null);
      if (!screenVideoEl || !doc) return;
      if (doc.pictureInPictureElement === screenVideoEl) {
        void Promise.resolve(doc.exitPictureInPicture?.()).catch(() => {});
      } else {
        void Promise.resolve(screenVideoEl.requestPictureInPicture?.()).catch(() => {});
      }
    });
    screenStageEl?.ownerDocument?.addEventListener?.('fullscreenchange', () => {
      invalidateScreenStageSizeCache();
      controller.syncScreen();
      renderScreenAnnotationsFrame(nowFn());
    });
    screenVideoEl?.addEventListener?.('loadedmetadata', () => {
      invalidateScreenStageSizeCache();
      renderScreenAnnotationsFrame(nowFn());
    });
    screenVideoEl?.addEventListener?.('resize', () => {
      invalidateScreenStageSizeCache();
      renderScreenAnnotationsFrame(nowFn());
    });
    if (typeof ResizeObserver === 'function' && screenStageEl) {
      const observer = new ResizeObserver((entries) => {
        const entry = Array.isArray(entries) ? entries[entries.length - 1] : null;
        const boxSize = Array.isArray(entry?.borderBoxSize)
          ? entry.borderBoxSize[0]
          : entry?.borderBoxSize;
        const rect =
          boxSize && Number.isFinite(boxSize.inlineSize) && Number.isFinite(boxSize.blockSize)
            ? { width: boxSize.inlineSize, height: boxSize.blockSize }
            : (entry?.contentRect ?? null);
        refreshScreenStageSizeCache(rect);
        renderScreenAnnotationsFrame(nowFn());
      });
      observer.observe(screenStageEl);
    }
    for (const [mode, btn] of [
      ['off', screenAnnotateOffEl],
      ['pointer', screenAnnotatePointerEl],
      ['draw', screenAnnotateDrawEl],
      ['off', screenFsAnnotateOffEl],
      ['pointer', screenFsAnnotatePointerEl],
      ['draw', screenFsAnnotateDrawEl],
    ]) {
      btn?.addEventListener?.('click', () => {
        setScreenAnnotationMode(mode, { announce: true });
      });
    }
    function updateLocalScreenPointerCoords(rawX, rawY, { immediate = false } = {}) {
      const active = getActiveScreenSession();
      const self = getSelf?.() ?? null;
      if (!active || !self?.id) return false;
      if (isSlideLockedByOther(active.spotId)) {
        setScreenAnnotationMode('off', { emitHide: false });
        return false;
      }
      const clampedX = Math.min(1, Math.max(0, Number.isFinite(rawX) ? rawX : 0.5));
      const clampedY = Math.min(1, Math.max(0, Number.isFinite(rawY) ? rawY : 0.5));
      const now = nowFn();
      const color = MEETING_SCREEN_ANNOTATION_DEFAULT_POINTER_COLOR;
      localScreenPointerVisible = true;
      screenAnnotationStore.setPointer({
        authorId: self.id,
        authorName: self.name || '',
        x: clampedX,
        y: clampedY,
        color,
        now,
      });
      renderScreenAnnotationsFrame(now);
      if (
        immediate ||
        now - lastScreenPointerSentAt >= MEETING_SCREEN_ANNOTATION_POINTER_THROTTLE_MS
      ) {
        lastScreenPointerSentAt = now;
        triggerMeetingScreenAnnotation?.(active.spotId, {
          action: 'pointer',
          sessionId: active.sessionId,
          x: clampedX,
          y: clampedY,
          color,
        });
      }
      return true;
    }
    function updateLocalScreenPointer(event, { immediate = false } = {}) {
      const active = getActiveScreenSession();
      const self = getSelf?.() ?? null;
      if (!active || !self?.id) return false;
      if (isSlideLockedByOther(active.spotId)) {
        setScreenAnnotationMode('off', { emitHide: false });
        return false;
      }
      const stageRect = screenStageEl?.getBoundingClientRect?.();
      const coords = clientPointToVideoNormalized(
        event.clientX,
        event.clientY,
        stageRect,
        screenVideoEl?.videoWidth ?? 0,
        screenVideoEl?.videoHeight ?? 0,
        { clamp: false },
      );
      if (!coords) {
        if (localScreenPointerVisible) hideLocalScreenPointer({ emitHide: true });
        return false;
      }
      screenPointerSurface?.setPosition?.(coords.x, coords.y);
      return updateLocalScreenPointerCoords(coords.x, coords.y, { immediate });
    }
    screenPointerSurface = createKeyboard2DSurfaceController({
      initialX: 0.5,
      initialY: 0.5,
      isEnabled: () => {
        if (screenAnnotationMode !== 'pointer') return false;
        const active = getActiveScreenSession();
        if (!active || isSlideLockedByOther(active.spotId)) {
          setScreenAnnotationMode('off', { emitHide: false });
          return false;
        }
        return true;
      },
      allowActionKey: false,
      allowEscapeKey: true,
      onMove: ({ x, y }) => {
        updateLocalScreenPointerCoords(x, y, { immediate: false });
      },
      onEscape: () => {
        setScreenAnnotationMode('off', {
          emitHide: true,
          sync: true,
          announce: true,
          restoreFocus: true,
        });
      },
    });
    screenAnnotationCanvasEl?.addEventListener?.('keydown', (event) => {
      if (screenAnnotationMode !== 'pointer') return;
      screenPointerSurface.handleKeyDown(event);
    });
    screenAnnotationCanvasEl?.addEventListener?.('focus', () => {
      if (screenAnnotationMode !== 'pointer') return;
      if (activeScreenPointer) return;
      const pos = screenPointerSurface?.getPosition?.() ?? { x: 0.5, y: 0.5 };
      updateLocalScreenPointerCoords(pos.x, pos.y, { immediate: !localScreenPointerVisible });
    });
    screenAnnotationCanvasEl?.addEventListener?.('blur', () => {
      if (screenAnnotationMode === 'pointer' && !activeScreenPointer && localScreenPointerVisible) {
        hideLocalScreenPointer({ emitHide: true });
      }
    });
    screenAnnotationCanvasEl?.addEventListener?.('pointerdown', (event) => {
      if (event.button !== undefined && event.button !== 0) return;
      const active = getActiveScreenSession();
      const self = getSelf?.() ?? null;
      if (!active || !self?.id) return;
      if (isSlideLockedByOther(active.spotId)) {
        setScreenAnnotationMode('off', { emitHide: false });
        return;
      }
      if (screenAnnotationMode === 'pointer') {
        if (
          activeScreenPointer &&
          activeScreenPointer.pointerId !== null &&
          event.pointerId !== undefined &&
          event.pointerId !== activeScreenPointer.pointerId
        ) {
          return;
        }
        const isNonMouse = Boolean(event.pointerType && event.pointerType !== 'mouse');
        if (isNonMouse) {
          event.preventDefault?.();
          const pointerId = event.pointerId ?? null;
          activeScreenPointer = { pointerId, pointerType: event.pointerType };
          if (pointerId !== null) {
            try {
              screenAnnotationCanvasEl.setPointerCapture?.(pointerId);
            } catch {
              // Ignore environments without pointer capture.
            }
          }
        }
        const shown = updateLocalScreenPointer(event, { immediate: true });
        if (!shown && isNonMouse) {
          releaseScreenPointerCapture();
        }
        return;
      }
      if (screenAnnotationMode !== 'draw') return;
      const stageRect = screenStageEl?.getBoundingClientRect?.();
      const coords = clientPointToVideoNormalized(
        event.clientX,
        event.clientY,
        stageRect,
        screenVideoEl?.videoWidth ?? 0,
        screenVideoEl?.videoHeight ?? 0,
        { clamp: false },
      );
      if (!coords) return;
      event.preventDefault?.();
      screenStrokeSeq += 1;
      const strokeId = `${self.id}-${screenStrokeSeq}`;
      const color = MEETING_SCREEN_ANNOTATION_DEFAULT_STROKE_COLOR;
      const point = [coords.x, coords.y];
      const now = nowFn();
      activeScreenStroke = {
        strokeId,
        spotId: active.spotId,
        sessionId: active.sessionId,
        authorId: self.id,
        authorName: self.name || '',
        color,
        pointerId: event.pointerId ?? null,
        pendingPoints: [point],
        lastPoint: point,
        lastFlushAt: now,
      };
      if (event.pointerId !== undefined) {
        try {
          screenAnnotationCanvasEl.setPointerCapture?.(event.pointerId);
        } catch {
          // Ignore environments without pointer capture.
        }
      }
      screenAnnotationStore.addStrokeSegment({
        id: strokeId,
        authorId: self.id,
        authorName: self.name || '',
        stroke: {
          color,
          width: MEETING_WHITEBOARD_DEFAULT_PEN_WIDTH,
          points: [point],
        },
        final: false,
        now,
      });
      renderScreenAnnotationsFrame(now);
    });
    screenAnnotationCanvasEl?.addEventListener?.('pointermove', (event) => {
      const active = getActiveScreenSession();
      const self = getSelf?.() ?? null;
      if (!active || !self?.id) return;
      if (isSlideLockedByOther(active.spotId)) {
        setScreenAnnotationMode('off', { emitHide: false });
        return;
      }
      if (screenAnnotationMode === 'pointer') {
        if (
          activeScreenPointer &&
          activeScreenPointer.pointerId !== null &&
          event.pointerId !== undefined &&
          event.pointerId !== activeScreenPointer.pointerId
        ) {
          return;
        }
        updateLocalScreenPointer(event, { immediate: false });
        return;
      }
      if (screenAnnotationMode === 'draw' && activeScreenStroke) {
        if (
          activeScreenStroke.pointerId !== null &&
          event.pointerId !== undefined &&
          event.pointerId !== activeScreenStroke.pointerId
        ) {
          return;
        }
        const stageRect = screenStageEl?.getBoundingClientRect?.();
        const coords = clientPointToVideoNormalized(
          event.clientX,
          event.clientY,
          stageRect,
          screenVideoEl?.videoWidth ?? 0,
          screenVideoEl?.videoHeight ?? 0,
          { clamp: true },
        );
        if (!coords) return;
        const last = activeScreenStroke.lastPoint;
        if (last && Math.hypot(coords.x - last[0], coords.y - last[1]) < 0.002) return;
        const point = [coords.x, coords.y];
        const now = nowFn();
        activeScreenStroke.lastPoint = point;
        activeScreenStroke.pendingPoints.push(point);
        screenAnnotationStore.addStrokeSegment({
          id: activeScreenStroke.strokeId,
          authorId: activeScreenStroke.authorId,
          authorName: activeScreenStroke.authorName,
          stroke: {
            color: activeScreenStroke.color,
            width: MEETING_WHITEBOARD_DEFAULT_PEN_WIDTH,
            points: [point],
          },
          final: false,
          now,
        });
        if (
          activeScreenStroke.pendingPoints.length >=
            MEETING_SCREEN_ANNOTATION_MAX_POINTS_PER_SEGMENT ||
          now - activeScreenStroke.lastFlushAt >= 80
        ) {
          flushActiveScreenStroke({ final: false, emit: true });
        }
        renderScreenAnnotationsFrame(now);
      }
    });
    const finishActiveScreenAnnotation = (event) => {
      if (activeScreenPointer) {
        if (
          activeScreenPointer.pointerId !== null &&
          event?.pointerId !== undefined &&
          event.pointerId !== activeScreenPointer.pointerId
        ) {
          return;
        }
        hideLocalScreenPointer({ emitHide: true });
        return;
      }
      if (
        screenAnnotationMode === 'pointer' &&
        event?.pointerType &&
        event.pointerType !== 'mouse' &&
        localScreenPointerVisible
      ) {
        hideLocalScreenPointer({ emitHide: true });
        return;
      }
      if (!activeScreenStroke) return;
      if (
        activeScreenStroke.pointerId !== null &&
        event?.pointerId !== undefined &&
        event.pointerId !== activeScreenStroke.pointerId
      ) {
        return;
      }
      flushActiveScreenStroke({ final: true, emit: Boolean(getActiveScreenSession()) });
    };
    screenAnnotationCanvasEl?.addEventListener?.('pointerup', finishActiveScreenAnnotation);
    screenAnnotationCanvasEl?.addEventListener?.('pointercancel', finishActiveScreenAnnotation);
    screenAnnotationCanvasEl?.addEventListener?.('pointerleave', () => {
      if (screenAnnotationMode === 'pointer' && !activeScreenPointer && localScreenPointerVisible) {
        hideLocalScreenPointer({ emitHide: true });
      }
    });
    screenVideoEl?.addEventListener?.('enterpictureinpicture', () => {
      controller.syncScreen();
    });
    screenVideoEl?.addEventListener?.('leavepictureinpicture', () => {
      controller.syncScreen();
    });

    const boardToolButtons = [
      { id: 'select', el: boardToolSelectEl },
      { id: 'hand', el: boardToolHandEl },
      { id: 'pen', el: boardToolPenEl },
      { id: 'eraser', el: boardToolEraserEl },
      { id: 'sticky', el: boardToolStickyEl },
      { id: 'text', el: boardToolTextEl },
      { id: 'rect', el: boardToolRectEl },
      { id: 'circle', el: boardToolCircleEl },
      { id: 'arrow', el: boardToolArrowEl },
    ];
    for (const { id, el } of boardToolButtons) {
      el?.addEventListener('click', () => {
        boardTool = id;
        if (id === 'pen' || id === 'eraser' || id === 'hand') {
          selectedBoardItemId = null;
          editingBoardItemId = null;
        }
        controller.syncBoard();
      });
    }
    for (const swatch of boardColorSwatchEls) {
      swatch?.addEventListener('click', () => {
        const nextColor = swatch.dataset?.boardColor;
        if (!isAllowedMeetingWhiteboardColor(nextColor)) return;
        boardColor = nextColor.toLowerCase();
        if (boardTool === 'eraser') {
          boardTool = 'pen';
        } else if (boardTool === 'select' && selectedBoardItemId) {
          const activeZone = getActiveZone();
          if (activeZone && !isSlideLockedByOther(activeZone.id)) {
            triggerMeetingWhiteboardAction?.(activeZone.id, {
              action: 'item_update',
              pageId: getActiveBoardPageId(activeZone.id),
              itemId: selectedBoardItemId,
              patch: { color: boardColor },
            });
          }
        }
        controller.syncBoard();
      });
    }

    function addBoardItem(spotId, type, rawCoords) {
      if (!spotId || isSlideLockedByOther(spotId)) return false;
      const pageId = getActiveBoardPageId(spotId);
      let itemPayload;
      if (type === 'arrow') {
        itemPayload = {
          type: 'arrow',
          x: rawCoords.x,
          y: rawCoords.y,
          x2: rawCoords.x2,
          y2: rawCoords.y2,
          color: boardColor,
          text: '',
        };
      } else {
        const defaults =
          MEETING_WHITEBOARD_ITEM_DEFAULTS[type] ?? MEETING_WHITEBOARD_ITEM_DEFAULTS.sticky;
        const w = defaults.w;
        const h = defaults.h;
        const x = Math.min(
          Math.max(MEETING_WHITEBOARD_WORLD_MIN, rawCoords.x),
          Math.max(MEETING_WHITEBOARD_WORLD_MIN, MEETING_WHITEBOARD_WORLD_MAX - w),
        );
        const y = Math.min(
          Math.max(MEETING_WHITEBOARD_WORLD_MIN, rawCoords.y),
          Math.max(MEETING_WHITEBOARD_WORLD_MIN, MEETING_WHITEBOARD_WORLD_MAX - h),
        );
        itemPayload = {
          type,
          x: Math.round(x * 10_000) / 10_000,
          y: Math.round(y * 10_000) / 10_000,
          w,
          h,
          color: boardColor,
          text: '',
        };
      }
      const validated = validateMeetingWhiteboardItem(itemPayload);
      if (!validated.ok) return false;
      pendingSelectNextAddedItem = {
        spotId,
        pageId,
        editText: type === 'sticky' || type === 'text',
      };
      return Boolean(
        triggerMeetingWhiteboardAction?.(spotId, {
          action: 'item_add',
          pageId,
          item: validated.item,
        }),
      );
    }

    function addBoardItemAtCenter() {
      const activeZone = getActiveZone();
      if (!activeZone || isSlideLockedByOther(activeZone.id)) return false;
      const type = WHITEBOARD_ITEM_TOOL_SET.has(boardTool) ? boardTool : 'sticky';
      const cam = getBoardCamera(activeZone.id);
      const offset = (centerAddCounter % 5) * 0.03;
      centerAddCounter += 1;
      if (type === 'arrow') {
        const x = Math.min(
          MEETING_WHITEBOARD_WORLD_MAX - 0.25,
          Math.max(MEETING_WHITEBOARD_WORLD_MIN, cam.centerX - 0.14 + offset),
        );
        const y = Math.min(
          MEETING_WHITEBOARD_WORLD_MAX - 0.1,
          Math.max(MEETING_WHITEBOARD_WORLD_MIN, cam.centerY - 0.02 + offset),
        );
        return addBoardItem(activeZone.id, 'arrow', {
          x,
          y,
          x2: Math.min(MEETING_WHITEBOARD_WORLD_MAX, x + MEETING_WHITEBOARD_ITEM_DEFAULTS.arrow.dx),
          y2: y,
        });
      }
      const defaults = MEETING_WHITEBOARD_ITEM_DEFAULTS[type];
      return addBoardItem(activeZone.id, type, {
        x: cam.centerX - defaults.w / 2 + offset,
        y: cam.centerY - defaults.h / 2 + offset,
      });
    }

    boardAddCenterEl?.addEventListener('click', () => {
      addBoardItemAtCenter();
    });
    boardPageAddEl?.addEventListener('click', () => {
      const activeZone = getActiveZone();
      if (!activeZone || isSlideLockedByOther(activeZone.id)) return;
      renamingBoardPageId = null;
      triggerMeetingWhiteboardAction?.(activeZone.id, { action: 'page_add' });
    });
    boardUndoEl?.addEventListener('click', () => {
      const activeZone = getActiveZone();
      if (!activeZone || isSlideLockedByOther(activeZone.id)) return;
      triggerMeetingWhiteboardAction?.(activeZone.id, {
        action: 'undo',
        pageId: getActiveBoardPageId(activeZone.id),
      });
    });
    boardRedoEl?.addEventListener('click', () => {
      const activeZone = getActiveZone();
      if (!activeZone || isSlideLockedByOther(activeZone.id)) return;
      triggerMeetingWhiteboardAction?.(activeZone.id, {
        action: 'redo',
        pageId: getActiveBoardPageId(activeZone.id),
      });
    });
    boardClearEl?.addEventListener('click', () => {
      const activeZone = getActiveZone();
      if (!activeZone) return;
      if (isSlideLockedByOther(activeZone.id) && !getIsRoomHost?.()) return;
      const isExpanded = boardClearEl.getAttribute?.('aria-expanded') === 'true';
      controller.setBoardClearConfirmOpen(!isExpanded, { restoreFocus: true });
    });
    boardClearCancelEl?.addEventListener('click', () => {
      controller.setBoardClearConfirmOpen(false, { restoreFocus: true });
    });
    boardClearConfirmEl?.addEventListener('click', () => {
      const activeZone = getActiveZone();
      controller.setBoardClearConfirmOpen(false, { restoreFocus: true });
      if (!activeZone) return;
      if (isSlideLockedByOther(activeZone.id) && !getIsRoomHost?.()) return;
      selectedBoardItemId = null;
      editingBoardItemId = null;
      const sent = triggerMeetingWhiteboardAction?.(activeZone.id, {
        action: 'clear',
        pageId: getActiveBoardPageId(activeZone.id),
      });
      if (sent === false) {
        boardSyncFeedback.set(activeZone.id, { state: 'offline' });
        controller.syncBoard(activeZone.id);
      }
    });
    boardPageDeleteCancelEl?.addEventListener('click', () => {
      controller.setBoardPageDeleteConfirmPageId(null, { restoreFocus: true });
    });
    boardPageDeleteConfirmEl?.addEventListener('click', () => {
      const activeZone = getActiveZone();
      const targetPageId = controller.getBoardPageDeleteConfirmPageId();
      controller.setBoardPageDeleteConfirmPageId(null, { restoreFocus: true });
      if (!activeZone || !targetPageId || isSlideLockedByOther(activeZone.id)) return;
      const board = getMeetingWhiteboard(activeZone.id);
      if (!board.pages || board.pages.length <= 1) return;
      if (renamingBoardPageId === targetPageId) renamingBoardPageId = null;
      const sent = triggerMeetingWhiteboardAction?.(activeZone.id, {
        action: 'page_delete',
        pageId: targetPageId,
      });
      if (sent === false) {
        boardSyncFeedback.set(activeZone.id, { state: 'offline' });
        controller.syncBoard(activeZone.id);
      }
    });
    boardExportEl?.addEventListener('click', () => {
      const activeZone = getActiveZone();
      if (!activeZone) return;
      const activePage = getActiveBoardPage(activeZone.id);
      const doc = resolveDoc(boardCanvasEl, boardExportEl);
      const dataUrl = exportWhiteboardToPngDataUrl(activePage.strokes, doc, activePage.items, {
        resolveImage: (url) => runtimeSlideImageLoader?.getStatus?.(url)?.image ?? null,
      });
      if (!dataUrl || !doc || typeof doc.createElement !== 'function') {
        dispatchMeetingToast(
          translate('meeting.boardLabel'),
          translate('meeting.boardExportFailedToast'),
          MEETING_WHITEBOARD_ANNOUNCE_KEY,
          { showToast, announcer },
        );
        return;
      }
      const link = doc.createElement('a');
      link.href = dataUrl;
      link.download = formatWhiteboardExportFilename(activeZone.id, activePage.title);
      link.click?.();
      dispatchMeetingToast(
        translate('meeting.boardLabel'),
        translate('meeting.boardExportedToast'),
        MEETING_WHITEBOARD_ANNOUNCE_KEY,
        { showToast, announcer },
      );
    });

    function mapBoardImageUploadError(code) {
      if (code === 'unsupported_media_type') return translate('meeting.boardImageUnsupportedType');
      if (code === 'image_too_large') return translate('meeting.boardImageTooLarge');
      if (code === 'whiteboard_storage_full') return translate('meeting.boardImageStorageFull');
      if (code === 'presenter_locked' || code === 'zone_locked') {
        return translate('meeting.boardImageLocked');
      }
      if (code === 'rate_limited') return translate('meeting.boardImageRateLimited');
      return translate('meeting.boardImageUploadFailed');
    }

    async function probeLocalImageDimensions(file) {
      if (typeof createImageBitmap === 'function') {
        try {
          const bitmap = await createImageBitmap(file);
          const dims = { width: bitmap.width, height: bitmap.height };
          bitmap.close?.();
          if (dims.width > 0 && dims.height > 0) return dims;
        } catch {
          // Fall through to Image probe or server-side header parsing.
        }
      }
      if (
        typeof globalThis.Image === 'function' &&
        typeof URL !== 'undefined' &&
        typeof URL.createObjectURL === 'function'
      ) {
        try {
          const objectUrl = URL.createObjectURL(file);
          try {
            const dims = await new Promise((resolve) => {
              const img = new globalThis.Image();
              img.onload = () =>
                resolve({
                  width: img.naturalWidth || img.width || 0,
                  height: img.naturalHeight || img.height || 0,
                });
              img.onerror = () => resolve(null);
              img.src = objectUrl;
            });
            if (dims && dims.width > 0 && dims.height > 0) return dims;
          } finally {
            URL.revokeObjectURL?.(objectUrl);
          }
        } catch {
          // Ignore probe failure.
        }
      }
      return null;
    }

    async function uploadWhiteboardImageFile(file, { worldX = null, worldY = null } = {}) {
      if (!file) return false;
      const activeZone = getActiveZone();
      if (!activeZone || isSlideLockedByOther(activeZone.id)) return false;
      const roomId = getRoomId?.();
      const sessionToken = getSessionToken?.();
      if (!roomId || !sessionToken || !fetchFn) {
        dispatchMeetingToast(
          translate('meeting.boardLabel'),
          translate('meeting.boardImageUploadFailed'),
          MEETING_WHITEBOARD_ANNOUNCE_KEY,
          { showToast, announcer },
        );
        return false;
      }
      const mimeType = typeof file.type === 'string' ? file.type.trim().toLowerCase() : '';
      if (mimeType && !isAllowedMeetingDeckImageMime(mimeType)) {
        dispatchMeetingToast(
          translate('meeting.boardLabel'),
          mapBoardImageUploadError('unsupported_media_type'),
          MEETING_WHITEBOARD_ANNOUNCE_KEY,
          { showToast, announcer },
        );
        return false;
      }
      if (typeof file.size === 'number' && file.size > MEETING_WHITEBOARD_IMAGE_MAX_BYTES) {
        dispatchMeetingToast(
          translate('meeting.boardLabel'),
          mapBoardImageUploadError('image_too_large'),
          MEETING_WHITEBOARD_ANNOUNCE_KEY,
          { showToast, announcer },
        );
        return false;
      }
      const dims = await probeLocalImageDimensions(file);
      const formData = new FormData();
      formData.append('file', file, file.name || 'image.png');
      if (mimeType) formData.append('mimeType', mimeType);
      if (dims?.width) formData.append('width', String(dims.width));
      if (dims?.height) formData.append('height', String(dims.height));

      const url = `/api/rooms/${encodeURIComponent(roomId)}/meeting-spots/${encodeURIComponent(activeZone.id)}/whiteboard/assets`;
      let response;
      try {
        response = await fetchFn(url, {
          method: 'POST',
          headers: {
            'X-Coco-Session-Token': sessionToken,
          },
          body: formData,
        });
      } catch {
        dispatchMeetingToast(
          translate('meeting.boardLabel'),
          translate('meeting.boardImageUploadFailed'),
          MEETING_WHITEBOARD_ANNOUNCE_KEY,
          { showToast, announcer },
        );
        return false;
      }
      let data = null;
      try {
        data = await response.json();
      } catch {
        data = null;
      }
      if (!response.ok || !data?.asset?.assetUrl) {
        const errorCode =
          typeof data?.error === 'string'
            ? data.error
            : response.status === 413
              ? 'image_too_large'
              : response.status === 415
                ? 'unsupported_media_type'
                : response.status === 507
                  ? 'whiteboard_storage_full'
                  : response.status === 403
                    ? 'presenter_locked'
                    : response.status === 429
                      ? 'rate_limited'
                      : 'upload_failed';
        dispatchMeetingToast(
          translate('meeting.boardLabel'),
          mapBoardImageUploadError(errorCode),
          MEETING_WHITEBOARD_ANNOUNCE_KEY,
          { showToast, announcer },
        );
        return false;
      }
      const currentZone = getActiveZone();
      if (!currentZone || currentZone.id !== activeZone.id || isSlideLockedByOther(activeZone.id)) {
        return false;
      }
      const asset = data.asset;
      const naturalWidth = asset.naturalWidth || dims?.width || 16;
      const naturalHeight = asset.naturalHeight || dims?.height || 9;
      const { w, h } = computeWhiteboardImageWorldSize(naturalWidth, naturalHeight);
      const cam = getBoardCamera(activeZone.id);
      const centerX = Number.isFinite(worldX) ? worldX : cam.centerX;
      const centerY = Number.isFinite(worldY) ? worldY : cam.centerY;
      const x = Math.min(
        Math.max(MEETING_WHITEBOARD_WORLD_MIN, centerX - w / 2),
        Math.max(MEETING_WHITEBOARD_WORLD_MIN, MEETING_WHITEBOARD_WORLD_MAX - w),
      );
      const y = Math.min(
        Math.max(MEETING_WHITEBOARD_WORLD_MIN, centerY - h / 2),
        Math.max(MEETING_WHITEBOARD_WORLD_MIN, MEETING_WHITEBOARD_WORLD_MAX - h),
      );
      const validated = validateMeetingWhiteboardItem({
        type: 'image',
        x: Math.round(x * 10_000) / 10_000,
        y: Math.round(y * 10_000) / 10_000,
        w,
        h,
        color: boardColor,
        text: '',
        assetUrl: asset.assetUrl,
        naturalWidth,
        naturalHeight,
        alt: asset.alt ?? '',
      });
      if (!validated.ok) return false;
      const pageId = getActiveBoardPageId(activeZone.id);
      boardTool = 'select';
      pendingSelectNextAddedItem = {
        spotId: activeZone.id,
        pageId,
        editText: false,
      };
      return Boolean(
        triggerMeetingWhiteboardAction?.(activeZone.id, {
          action: 'item_add',
          pageId,
          item: validated.item,
        }),
      );
    }

    function extractFirstImageFileFromTransfer(transfer) {
      if (!transfer) return null;
      if (transfer.items && typeof transfer.items.length === 'number') {
        for (let i = 0; i < transfer.items.length; i += 1) {
          const entry = transfer.items[i];
          if (entry?.kind === 'file') {
            const file = entry.getAsFile?.() ?? null;
            if (file) return file;
          }
        }
      }
      if (
        transfer.files &&
        typeof transfer.files.length === 'number' &&
        transfer.files.length > 0
      ) {
        return transfer.files[0];
      }
      return null;
    }

    boardToolImageEl?.addEventListener('click', () => {
      const activeZone = getActiveZone();
      if (!activeZone || isSlideLockedByOther(activeZone.id)) return;
      boardImageInputEl?.click?.();
    });

    boardImageInputEl?.addEventListener('change', () => {
      const file = boardImageInputEl.files?.[0] ?? null;
      boardImageInputEl.value = '';
      if (!file) return;
      void uploadWhiteboardImageFile(file);
    });

    function handleBoardPaste(ev) {
      if (!controller.isBoardExpanded()) return;
      const activeZone = getActiveZone();
      if (!activeZone || isSlideLockedByOther(activeZone.id)) return;
      const target = ev.target;
      const tag = target?.tagName?.toLowerCase?.() ?? '';
      if (tag === 'input' || tag === 'textarea' || target?.isContentEditable) return;
      const file = extractFirstImageFileFromTransfer(ev.clipboardData);
      if (!file) return;
      ev.preventDefault?.();
      void uploadWhiteboardImageFile(file);
    }

    boardStageEl?.addEventListener?.('paste', handleBoardPaste);
    boardBodyEl?.addEventListener?.('paste', (ev) => {
      if (ev.target === boardStageEl || boardStageEl?.contains?.(ev.target)) return;
      handleBoardPaste(ev);
    });

    boardStageEl?.addEventListener?.('dragover', (ev) => {
      const activeZone = getActiveZone();
      if (!activeZone || isSlideLockedByOther(activeZone.id)) return;
      const types = ev.dataTransfer?.types;
      const hasFiles = Array.isArray(types)
        ? types.includes('Files')
        : typeof types?.includes === 'function'
          ? types.includes('Files')
          : Boolean(ev.dataTransfer?.files?.length || ev.dataTransfer?.items?.length);
      if (!hasFiles) return;
      ev.preventDefault?.();
      if (ev.dataTransfer) ev.dataTransfer.dropEffect = 'copy';
      if (boardStageEl.dataset) boardStageEl.dataset.dropActive = 'true';
    });

    boardStageEl?.addEventListener?.('dragleave', () => {
      if (boardStageEl?.dataset) delete boardStageEl.dataset.dropActive;
    });

    boardStageEl?.addEventListener?.('drop', (ev) => {
      if (boardStageEl?.dataset) delete boardStageEl.dataset.dropActive;
      const activeZone = getActiveZone();
      if (!activeZone || isSlideLockedByOther(activeZone.id)) return;
      const file = extractFirstImageFileFromTransfer(ev.dataTransfer);
      if (!file) return;
      ev.preventDefault?.();
      let worldX = null;
      let worldY = null;
      const rect = boardStageEl.getBoundingClientRect?.();
      if (
        rect &&
        rect.width > 0 &&
        rect.height > 0 &&
        Number.isFinite(ev.clientX) &&
        Number.isFinite(ev.clientY)
      ) {
        const cam = getBoardCamera(activeZone.id);
        const [wx, wy] = screenToWorld(
          ev.clientX - rect.left,
          ev.clientY - rect.top,
          cam,
          rect.width,
          rect.height,
        );
        worldX = wx;
        worldY = wy;
      }
      void uploadWhiteboardImageFile(file, { worldX, worldY });
    });

    function announceBoardPan(camera, { isHome = false } = {}) {
      if (!announcer?.announcePolite) return;
      if (isHome) {
        announcer.announcePolite(translate('meeting.boardKeyboardPanResetAnnounce'), {
          dedupeKey: MEETING_WHITEBOARD_ANNOUNCE_KEY,
          forceRepeat: true,
        });
        return;
      }
      if (!camera) return;
      const x = Math.round(
        ((camera.centerX - MEETING_WHITEBOARD_WORLD_MIN) / MEETING_WHITEBOARD_WORLD_SPAN) * 100,
      );
      const y = Math.round(
        ((camera.centerY - MEETING_WHITEBOARD_WORLD_MIN) / MEETING_WHITEBOARD_WORLD_SPAN) * 100,
      );
      announcer.announcePolite(translate('meeting.boardKeyboardPanAnnounce', { x, y }), {
        dedupeKey: MEETING_WHITEBOARD_ANNOUNCE_KEY,
        forceRepeat: true,
      });
    }

    boardKeyboardSurface = createKeyboard2DSurfaceController({
      initialX: 0.5,
      initialY: 0.5,
      panCoarseStep: 0.15,
      panFineStep: 0.03,
      isEnabled: () => {
        const activeZone = getActiveZone();
        if (!activeZone) return false;
        if (boardTool === 'hand') return true;
        return !isSlideLockedByOther(activeZone.id);
      },
      panMode: () => boardTool === 'hand',
      allowActionKey: () => boardTool !== 'select' && boardTool !== 'hand',
      allowEscapeKey: () => Boolean(activeBoardStroke),
      onPan: ({ dx, dy, isHome }) => {
        const activeZone = getActiveZone();
        if (!activeZone) return;
        boardCanvasFocused = true;
        if (isHome) {
          setBoardCamera(activeZone.id, MEETING_WHITEBOARD_DEFAULT_CAMERA, {
            userInitiated: true,
            broadcast: true,
          });
          announceBoardPan(MEETING_WHITEBOARD_DEFAULT_CAMERA, { isHome: true });
          return;
        }
        const cam = getBoardCamera(activeZone.id);
        const zoom = Number.isFinite(cam.zoom) && cam.zoom > 0 ? cam.zoom : 1;
        const nextCamera = setBoardCamera(
          activeZone.id,
          {
            centerX: cam.centerX + dx / zoom,
            centerY: cam.centerY + dy / zoom,
            zoom: cam.zoom,
          },
          { userInitiated: true, broadcast: true },
        );
        if (nextCamera) {
          announceBoardPan(nextCamera, { isHome: false });
        }
      },
      onMove: ({ x, y }) => {
        const activeZone = getActiveZone();
        if (!activeZone || isSlideLockedByOther(activeZone.id)) return;
        boardCanvasFocused = true;
        if (activeBoardStroke && activeBoardStroke.spotId === activeZone.id) {
          const cam = getBoardCamera(activeZone.id);
          const [wx, wy] = screenToWorld(x, y, cam, 1, 1);
          const pts = activeBoardStroke.stroke.points;
          const prev = pts[pts.length - 1];
          if (!prev || prev[0] !== wx || prev[1] !== wy) {
            pts.push([wx, wy]);
            if (pts.length > WHITEBOARD_PREVIEW_MAX_POINTS) {
              activeBoardStroke.stroke.points = compactWhiteboardPreviewPoints(
                pts,
                WHITEBOARD_PREVIEW_MAX_POINTS,
              );
            }
          }
          scheduleBoardPreviewRender();
        } else {
          controller.syncBoardPreview(activeZone.id);
        }
      },
      onAction: ({ x, y }) => {
        const activeZone = getActiveZone();
        if (!activeZone || isSlideLockedByOther(activeZone.id)) return;
        boardCanvasFocused = true;
        if (boardTool === 'pen' || boardTool === 'eraser') {
          if (activeBoardStroke) {
            finishBoardStroke({ submit: true });
            announcer?.announcePolite?.(translate('meeting.boardKeyboardStrokeCommittedAnnounce'), {
              dedupeKey: MEETING_WHITEBOARD_ANNOUNCE_KEY,
              forceRepeat: true,
            });
            return;
          }
          cancelBoardPreviewFrame();
          const rawRect = boardCanvasEl?.getBoundingClientRect?.();
          const rect =
            rawRect && rawRect.width > 0 && rawRect.height > 0
              ? {
                  left: rawRect.left,
                  top: rawRect.top,
                  width: rawRect.width,
                  height: rawRect.height,
                }
              : null;
          const width =
            boardTool === 'eraser'
              ? MEETING_WHITEBOARD_DEFAULT_ERASER_WIDTH
              : MEETING_WHITEBOARD_DEFAULT_PEN_WIDTH;
          const cam = getBoardCamera(activeZone.id);
          const [wx, wy] = screenToWorld(x, y, cam, 1, 1);
          activeBoardStroke = {
            spotId: activeZone.id,
            pageId: getActiveBoardPageId(activeZone.id),
            pointerId: null,
            source: 'keyboard',
            rect,
            stroke: {
              tool: boardTool,
              color: boardColor,
              width,
              points: [[wx, wy]],
            },
          };
          controller.syncBoardPreview(activeZone.id, { rect });
          announcer?.announcePolite?.(translate('meeting.boardKeyboardStrokeStartedAnnounce'), {
            dedupeKey: MEETING_WHITEBOARD_ANNOUNCE_KEY,
            forceRepeat: true,
          });
          return;
        }
        if (WHITEBOARD_ITEM_TOOL_SET.has(boardTool)) {
          const cam = getBoardCamera(activeZone.id);
          const [wx, wy] = screenToWorld(x, y, cam, 1, 1);
          if (boardTool === 'arrow') {
            addBoardItem(activeZone.id, 'arrow', {
              x: wx,
              y: wy,
              x2: Math.min(
                MEETING_WHITEBOARD_WORLD_MAX,
                wx + MEETING_WHITEBOARD_ITEM_DEFAULTS.arrow.dx,
              ),
              y2: wy,
            });
          } else {
            const defaults = MEETING_WHITEBOARD_ITEM_DEFAULTS[boardTool];
            addBoardItem(activeZone.id, boardTool, {
              x: wx - defaults.w / 2,
              y: wy - defaults.h / 2,
            });
          }
        }
      },
      onEscape: () => {
        if (!activeBoardStroke) return;
        finishBoardStroke({ submit: false });
        announcer?.announcePolite?.(translate('meeting.boardKeyboardStrokeCancelledAnnounce'), {
          dedupeKey: MEETING_WHITEBOARD_ANNOUNCE_KEY,
          forceRepeat: true,
        });
      },
    });

    const releaseSpacePan = () => {
      if (!boardSpacePanHeld) return;
      boardSpacePanHeld = false;
      const activeZone = getActiveZone();
      if (activeZone) controller.syncBoard(activeZone.id);
    };
    boardCanvasEl?.addEventListener('focus', () => {
      boardCanvasFocused = true;
      const activeZone = getActiveZone();
      if (activeZone) {
        controller.syncBoardPreview(activeZone.id);
      }
    });
    boardCanvasEl?.addEventListener('blur', () => {
      boardCanvasFocused = false;
      releaseSpacePan();
      const activeZone = getActiveZone();
      if (activeBoardStroke?.source === 'keyboard') {
        finishBoardStroke({ submit: false });
      } else if (activeZone) {
        controller.syncBoardPreview(activeZone.id);
      }
    });
    boardCanvasEl?.addEventListener('keydown', (event) => {
      const activeZone = getActiveZone();
      if (activeZone && !event.ctrlKey && !event.metaKey && !event.altKey) {
        if (event.key === '+' || event.key === '=') {
          event.preventDefault?.();
          event.stopPropagation?.();
          zoomBoardBy(activeZone.id, 1.25);
          return;
        }
        if (event.key === '-' || event.key === '_') {
          event.preventDefault?.();
          event.stopPropagation?.();
          zoomBoardBy(activeZone.id, 1 / 1.25);
          return;
        }
        if (event.key === '0') {
          event.preventDefault?.();
          event.stopPropagation?.();
          setBoardCamera(activeZone.id, MEETING_WHITEBOARD_DEFAULT_CAMERA, {
            userInitiated: true,
            broadcast: true,
          });
          return;
        }
      }
      const result = boardKeyboardSurface.handleKeyDown(event);
      if (activeZone && (event.key === ' ' || event.code === 'Space')) {
        if (!boardSpacePanHeld) {
          boardSpacePanHeld = true;
          controller.syncBoard(activeZone.id);
        }
        if (!result.handled && event.code === 'Space' && !isSlideLockedByOther(activeZone.id)) {
          event.preventDefault?.();
          event.stopPropagation?.();
        }
      }
    });
    boardCanvasEl?.addEventListener('keyup', (event) => {
      if (event.key === ' ' || event.code === 'Space') {
        releaseSpacePan();
      }
    });
    const boardWin =
      resolveDoc(boardCanvasEl, boardBodyEl)?.defaultView ??
      (typeof window !== 'undefined' ? window : null);
    if (boardWin && typeof boardWin.addEventListener === 'function') {
      boardWin.addEventListener('keyup', (event) => {
        if (event.key === ' ' || event.code === 'Space') {
          releaseSpacePan();
        }
      });
      boardWin.addEventListener('blur', releaseSpacePan);
    }
    boardBodyEl?.addEventListener('keydown', (event) => {
      const activeZone = getActiveZone();
      if (!activeZone) return;
      const isSpaceKey = event.code === 'Space' || event.key === ' ';
      if (isSpaceKey) {
        if (isInteractiveDescendantTarget(event.target, boardBodyEl)) {
          return;
        }
        const target = event.target;
        const isMinimapTarget = Boolean(
          boardMinimapCanvasEl &&
            target &&
            (target === boardMinimapCanvasEl ||
              (typeof boardMinimapCanvasEl.contains === 'function' &&
                boardMinimapCanvasEl.contains(target))),
        );
        if (isMinimapTarget) {
          return;
        }
        const isCanvasOrStageTarget =
          !target ||
          target === boardCanvasEl ||
          target === boardStageEl ||
          target === boardBodyEl ||
          target === boardItemsLayerEl;
        if (!isCanvasOrStageTarget) {
          return;
        }
        if (!boardSpacePanHeld) {
          boardSpacePanHeld = true;
          controller.syncBoard(activeZone.id);
        }
        event.preventDefault?.();
        return;
      }
      if (!(event.ctrlKey || event.metaKey)) return;
      if (isSlideLockedByOther(activeZone.id)) return;
      const key = typeof event.key === 'string' ? event.key.toLowerCase() : '';
      if (key === 'z' && !event.shiftKey) {
        event.preventDefault?.();
        event.stopPropagation?.();
        triggerMeetingWhiteboardAction?.(activeZone.id, {
          action: 'undo',
          pageId: getActiveBoardPageId(activeZone.id),
        });
      } else if ((key === 'z' && event.shiftKey) || key === 'y') {
        event.preventDefault?.();
        event.stopPropagation?.();
        triggerMeetingWhiteboardAction?.(activeZone.id, {
          action: 'redo',
          pageId: getActiveBoardPageId(activeZone.id),
        });
      }
    });
    boardBodyEl?.addEventListener('keyup', (event) => {
      if (event.code === 'Space' || event.key === ' ') {
        if (isInteractiveDescendantTarget(event.target, boardBodyEl)) {
          return;
        }
        releaseSpacePan();
      }
    });

    function zoomBoardBy(spotId, factor, anchorClientX = null, anchorClientY = null) {
      if (!spotId) return;
      const cam = getBoardCamera(spotId);
      const nextZoom = Math.min(
        MEETING_WHITEBOARD_MAX_ZOOM,
        Math.max(MEETING_WHITEBOARD_MIN_ZOOM, cam.zoom * factor),
      );
      let nextCenterX = cam.centerX;
      let nextCenterY = cam.centerY;
      const rect = controller.getBoardCanvasRect();
      if (
        rect &&
        rect.width > 0 &&
        rect.height > 0 &&
        Number.isFinite(anchorClientX) &&
        Number.isFinite(anchorClientY)
      ) {
        const sx = anchorClientX - rect.left;
        const sy = anchorClientY - rect.top;
        const [wx, wy] = screenToWorld(sx, sy, cam, rect.width, rect.height);
        nextCenterX = wx - (sx / rect.width - 0.5) / nextZoom;
        nextCenterY = wy - (sy / rect.height - 0.5) / nextZoom;
      }
      setBoardCamera(
        spotId,
        { centerX: nextCenterX, centerY: nextCenterY, zoom: nextZoom },
        { userInitiated: true, broadcast: true },
      );
    }

    boardZoomOutEl?.addEventListener('click', () => {
      const activeZone = getActiveZone();
      if (!activeZone) return;
      zoomBoardBy(activeZone.id, 1 / 1.25);
    });
    boardZoomInEl?.addEventListener('click', () => {
      const activeZone = getActiveZone();
      if (!activeZone) return;
      zoomBoardBy(activeZone.id, 1.25);
    });
    boardFitEl?.addEventListener('click', () => {
      const activeZone = getActiveZone();
      if (!activeZone) return;
      const activePage = getActiveBoardPage(activeZone.id);
      const fitCamera = computeFitWhiteboardCamera(activePage.strokes, activePage.items);
      setBoardCamera(activeZone.id, fitCamera, { userInitiated: true, broadcast: true });
    });
    boardFollowEl?.addEventListener('click', () => {
      const activeZone = getActiveZone();
      if (!activeZone) return;
      const presenterLock = getMeetingPresenter(activeZone.id);
      if (!presenterLock || isSelfMeetingPresenter(activeZone.id)) {
        if (boardFollowSpots.delete(activeZone.id)) {
          cancelBoardFollowAnimation();
          controller.syncBoard(activeZone.id);
        }
        return;
      }
      if (boardFollowSpots.has(activeZone.id)) {
        boardFollowSpots.delete(activeZone.id);
        cancelBoardFollowAnimation();
        controller.syncBoard(activeZone.id);
      } else {
        boardFollowSpots.add(activeZone.id);
        const stored = boardPresenterViewports.get(activeZone.id);
        const board = getMeetingWhiteboard(activeZone.id);
        const targetPageId =
          stored?.actorId === presenterLock.presenterId && stored?.viewport?.pageId
            ? stored.viewport.pageId
            : board.activePageId;
        if (targetPageId && board.pages?.some((page) => page.id === targetPageId)) {
          if (getActiveBoardPageId(activeZone.id) !== targetPageId) {
            emitLocalBoardCursorHide(activeZone.id);
          }
          localBoardPageIds.set(activeZone.id, targetPageId);
        }
        if (stored?.actorId === presenterLock.presenterId && stored?.viewport) {
          animateBoardCameraTo(activeZone.id, stored.viewport);
        }
        controller.syncBoard(activeZone.id);
      }
    });
    boardCursorsToggleEl?.addEventListener('click', () => {
      boardCursorsVisible = !boardCursorsVisible;
      boardCursorsToggleEl.setAttribute('aria-pressed', String(boardCursorsVisible));
      const activeZone = getActiveZone();
      if (activeZone) {
        controller.syncBoardCursors(activeZone.id);
      }
    });

    function jumpBoardFromMinimapEvent(event, cachedRect = null) {
      const activeZone = getActiveZone();
      if (!activeZone) return;
      const rect = cachedRect ?? boardMinimapCanvasEl?.getBoundingClientRect?.();
      if (!rect || rect.width <= 0 || rect.height <= 0) return;
      const nx = Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width));
      const ny = Math.min(1, Math.max(0, (event.clientY - rect.top) / rect.height));
      const centerX = MEETING_WHITEBOARD_WORLD_MIN + nx * MEETING_WHITEBOARD_WORLD_SPAN;
      const centerY = MEETING_WHITEBOARD_WORLD_MIN + ny * MEETING_WHITEBOARD_WORLD_SPAN;
      const cam = getBoardCamera(activeZone.id);
      setBoardCamera(
        activeZone.id,
        { centerX, centerY, zoom: cam.zoom },
        { userInitiated: true, broadcast: true },
      );
    }

    boardMinimapCanvasEl?.addEventListener('pointerdown', (event) => {
      if (event.button !== undefined && event.button !== 0) return;
      event.preventDefault?.();
      event.stopPropagation?.();
      const rawRect = boardMinimapCanvasEl?.getBoundingClientRect?.();
      if (!rawRect || rawRect.width <= 0 || rawRect.height <= 0) return;
      const rect = {
        left: rawRect.left,
        top: rawRect.top,
        width: rawRect.width,
        height: rawRect.height,
      };
      activeBoardMinimapDrag = { pointerId: event.pointerId ?? null, rect };
      if (event.pointerId !== undefined) {
        try {
          boardMinimapCanvasEl.setPointerCapture?.(event.pointerId);
        } catch {
          // Fake DOM or unsupported capture target.
        }
      }
      jumpBoardFromMinimapEvent(event, rect);
    });
    boardMinimapCanvasEl?.addEventListener('pointermove', (event) => {
      if (!activeBoardMinimapDrag) return;
      if (
        activeBoardMinimapDrag.pointerId !== null &&
        event.pointerId !== undefined &&
        event.pointerId !== activeBoardMinimapDrag.pointerId
      ) {
        return;
      }
      jumpBoardFromMinimapEvent(event, activeBoardMinimapDrag.rect);
    });
    const finishMinimapDrag = () => {
      if (!activeBoardMinimapDrag) return;
      const { pointerId } = activeBoardMinimapDrag;
      activeBoardMinimapDrag = null;
      if (pointerId !== null && pointerId !== undefined) {
        try {
          boardMinimapCanvasEl?.releasePointerCapture?.(pointerId);
        } catch {
          // Ignore capture release errors.
        }
      }
    };
    boardMinimapCanvasEl?.addEventListener('pointerup', finishMinimapDrag);
    boardMinimapCanvasEl?.addEventListener('pointercancel', finishMinimapDrag);
    boardMinimapKeyboardSurface = createKeyboard2DSurfaceController({
      panMode: true,
      panCoarseStep: 0.1,
      panFineStep: 0.02,
      isEnabled: () => Boolean(getActiveZone()),
      allowActionKey: false,
      allowEscapeKey: false,
      onPan: ({ dx, dy, isHome }) => {
        const activeZone = getActiveZone();
        if (!activeZone) return;
        if (isHome) {
          setBoardCamera(activeZone.id, MEETING_WHITEBOARD_DEFAULT_CAMERA, {
            userInitiated: true,
            broadcast: true,
          });
          announceBoardPan(MEETING_WHITEBOARD_DEFAULT_CAMERA, { isHome: true });
          return;
        }
        const cam = getBoardCamera(activeZone.id);
        const nextCamera = setBoardCamera(
          activeZone.id,
          {
            centerX: cam.centerX + dx * MEETING_WHITEBOARD_WORLD_SPAN,
            centerY: cam.centerY + dy * MEETING_WHITEBOARD_WORLD_SPAN,
            zoom: cam.zoom,
          },
          { userInitiated: true, broadcast: true },
        );
        if (nextCamera) {
          announceBoardPan(nextCamera, { isHome: false });
        }
      },
    });
    boardMinimapCanvasEl?.addEventListener('keydown', (event) => {
      boardMinimapKeyboardSurface.handleKeyDown(event);
    });

    function isScrollableBoardEditorTarget(target) {
      if (!target) return false;
      const editor =
        typeof target.closest === 'function'
          ? target.closest('.meeting-board-item-editor')
          : typeof target.className === 'string' &&
              target.className.split(/\s+/).includes('meeting-board-item-editor')
            ? target
            : null;
      if (!editor) return false;
      const scrollHeight = Number(editor.scrollHeight);
      const clientHeight = Number(editor.clientHeight);
      return (
        Number.isFinite(scrollHeight) &&
        Number.isFinite(clientHeight) &&
        scrollHeight > clientHeight + 1
      );
    }

    const wheelTargetEl = boardStageEl ?? boardCanvasEl;
    wheelTargetEl?.addEventListener(
      'wheel',
      (event) => {
        const activeZone = getActiveZone();
        if (!activeZone) return;
        if (isScrollableBoardEditorTarget(event.target)) return;
        event.preventDefault?.();
        const deltaX = Number.isFinite(event.deltaX) ? event.deltaX : 0;
        const deltaY = Number.isFinite(event.deltaY) ? event.deltaY : 0;
        if (event.ctrlKey || event.metaKey) {
          const zoomFactor = Math.exp(-deltaY * 0.0025);
          zoomBoardBy(activeZone.id, zoomFactor, event.clientX, event.clientY);
        } else {
          const rect = controller.getBoardCanvasRect();
          if (!rect || rect.width <= 0 || rect.height <= 0) return;
          const cam = getBoardCamera(activeZone.id);
          setBoardCamera(
            activeZone.id,
            {
              centerX: cam.centerX + deltaX / (rect.width * cam.zoom),
              centerY: cam.centerY + deltaY / (rect.height * cam.zoom),
              zoom: cam.zoom,
            },
            { userInitiated: true, broadcast: true },
          );
        }
      },
      { passive: false },
    );

    function readWorldBoardPoint(event, cachedRect = null, spotId = null) {
      const rect = cachedRect ?? boardCanvasEl?.getBoundingClientRect?.();
      if (!rect || rect.width <= 0 || rect.height <= 0) return null;
      const cam = getBoardCamera(spotId ?? getActiveZone()?.id ?? null);
      return screenToWorld(
        event.clientX - rect.left,
        event.clientY - rect.top,
        cam,
        rect.width,
        rect.height,
      );
    }

    function scheduleBoardPreviewRender() {
      if (!activeBoardStroke) return;
      if (typeof requestAnimationFrameFn !== 'function') {
        controller.syncBoardPreview(activeBoardStroke.spotId, { rect: activeBoardStroke.rect });
        return;
      }
      if (boardPreviewRafId !== null) return;
      boardPreviewRafId = requestAnimationFrameFn(() => {
        boardPreviewRafId = null;
        if (!activeBoardStroke) return;
        controller.syncBoardPreview(activeBoardStroke.spotId, { rect: activeBoardStroke.rect });
      });
    }

    function finishBoardStroke({ submit = true } = {}) {
      cancelBoardPreviewFrame();
      if (!activeBoardStroke) return;
      const { spotId, pageId, stroke, pointerId } = activeBoardStroke;
      activeBoardStroke = null;
      if (pointerId !== null && pointerId !== undefined) {
        try {
          boardCanvasEl?.releasePointerCapture?.(pointerId);
        } catch {
          // Pointer capture may already be released.
        }
      }
      if (submit && spotId && !isSlideLockedByOther(spotId) && stroke.points.length > 0) {
        const sampled = downsampleWhiteboardPoints(
          stroke.points,
          MEETING_WHITEBOARD_MAX_POINTS_PER_STROKE,
        );
        const validated = validateMeetingWhiteboardStroke({
          tool: stroke.tool,
          color: stroke.color,
          width: stroke.width,
          points: sampled,
        });
        if (validated.ok) {
          const strokePageId = pageId ?? getActiveBoardPageId(spotId);
          const clientStrokeId = `cs-${++nextClientStrokeSeq}`;
          const sent = triggerMeetingWhiteboardAction?.(spotId, {
            action: 'stroke',
            pageId: strokePageId,
            clientStrokeId,
            stroke: validated.stroke,
          });
          if (sent === false) {
            boardSyncFeedback.set(spotId, { state: 'offline' });
          } else {
            boardSyncFeedback.delete(spotId);
            const list = pendingBoardStrokes.get(spotId) ?? [];
            list.push({
              clientStrokeId,
              pageId: strokePageId,
              ...validated.stroke,
            });
            pendingBoardStrokes.set(spotId, list);
          }
        }
      }
      controller.syncBoard(spotId);
    }

    function finishBoardPan() {
      if (!activeBoardPan) return;
      const { spotId, pointerId } = activeBoardPan;
      activeBoardPan = null;
      if (pointerId !== null && pointerId !== undefined) {
        try {
          boardCanvasEl?.releasePointerCapture?.(pointerId);
        } catch {
          // Ignore capture release errors.
        }
      }
      controller.syncBoard(spotId);
    }

    boardCanvasEl?.addEventListener('pointerdown', (event) => {
      const activeZone = getActiveZone();
      if (!activeZone) return;

      if (event.pointerType === 'touch' && event.pointerId !== undefined) {
        activeBoardTouchPoints.set(event.pointerId, { x: event.clientX, y: event.clientY });
        if (activeBoardTouchPoints.size === 2) {
          finishBoardStroke({ submit: false });
          activeBoardArrow = null;
          activeBoardPan = null;
          const pts = [...activeBoardTouchPoints.values()];
          lastBoardPinchState = {
            dist: Math.max(1, Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y)),
            midX: (pts[0].x + pts[1].x) / 2,
            midY: (pts[0].y + pts[1].y) / 2,
          };
          event.preventDefault?.();
          return;
        }
      }

      const isMiddleClick = event.button === 1;
      const isPanAction =
        isMiddleClick ||
        ((event.button === undefined || event.button === 0) &&
          (boardTool === 'hand' || boardSpacePanHeld));

      if (isPanAction) {
        const rawRect = controller.getBoardCanvasRect();
        if (!rawRect || rawRect.width <= 0 || rawRect.height <= 0) return;
        if (activeBoardStroke?.source === 'keyboard') {
          finishBoardStroke({ submit: false });
        }
        event.preventDefault?.();
        if (event.pointerId !== undefined) {
          try {
            boardCanvasEl.setPointerCapture?.(event.pointerId);
          } catch {
            // Fake DOM or unsupported capture target.
          }
        }
        const cam = getBoardCamera(activeZone.id);
        activeBoardPan = {
          spotId: activeZone.id,
          pointerId: event.pointerId ?? null,
          startClientX: event.clientX,
          startClientY: event.clientY,
          origCenterX: cam.centerX,
          origCenterY: cam.centerY,
          zoom: cam.zoom,
          width: rawRect.width,
          height: rawRect.height,
        };
        controller.syncBoard(activeZone.id);
        return;
      }

      if (event.button !== undefined && event.button !== 0) return;
      if (isSlideLockedByOther(activeZone.id)) return;
      if (boardTool === 'select') {
        if (selectedBoardItemId !== null || editingBoardItemId !== null) {
          selectedBoardItemId = null;
          editingBoardItemId = null;
          controller.syncBoard(activeZone.id);
        }
        return;
      }
      const rawRect = boardCanvasEl?.getBoundingClientRect?.();
      if (!rawRect || rawRect.width <= 0 || rawRect.height <= 0) return;
      const rect = {
        left: rawRect.left,
        top: rawRect.top,
        width: rawRect.width,
        height: rawRect.height,
      };
      const pt = readWorldBoardPoint(event, rect, activeZone.id);
      if (!pt) return;
      event.preventDefault?.();

      if (
        boardTool === 'sticky' ||
        boardTool === 'text' ||
        boardTool === 'rect' ||
        boardTool === 'circle'
      ) {
        const defaults = MEETING_WHITEBOARD_ITEM_DEFAULTS[boardTool];
        addBoardItem(activeZone.id, boardTool, {
          x: pt[0] - defaults.w / 2,
          y: pt[1] - defaults.h / 2,
        });
        return;
      }
      if (boardTool === 'arrow') {
        activeBoardArrow = {
          spotId: activeZone.id,
          pointerId: event.pointerId ?? null,
          rect,
          start: pt,
          end: pt,
        };
        return;
      }

      cancelBoardPreviewFrame();
      if (event.pointerId !== undefined) {
        try {
          boardCanvasEl.setPointerCapture?.(event.pointerId);
        } catch {
          // Fake DOM or unsupported capture target.
        }
      }
      const width =
        boardTool === 'eraser'
          ? MEETING_WHITEBOARD_DEFAULT_ERASER_WIDTH
          : MEETING_WHITEBOARD_DEFAULT_PEN_WIDTH;
      activeBoardStroke = {
        spotId: activeZone.id,
        pageId: getActiveBoardPageId(activeZone.id),
        pointerId: event.pointerId ?? null,
        rect,
        stroke: {
          tool: boardTool,
          color: boardColor,
          width,
          points: [pt],
        },
      };
      controller.syncBoardPreview(activeZone.id, { rect });
    });
    boardCanvasEl?.addEventListener('pointermove', (event) => {
      if (
        event.pointerType === 'touch' &&
        event.pointerId !== undefined &&
        activeBoardTouchPoints.has(event.pointerId)
      ) {
        activeBoardTouchPoints.set(event.pointerId, { x: event.clientX, y: event.clientY });
        if (activeBoardTouchPoints.size === 2 && lastBoardPinchState) {
          const activeZone = getActiveZone();
          const rect = controller.getBoardCanvasRect();
          if (activeZone && rect && rect.width > 0 && rect.height > 0) {
            const pts = [...activeBoardTouchPoints.values()];
            const dist = Math.max(1, Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y));
            const midX = (pts[0].x + pts[1].x) / 2;
            const midY = (pts[0].y + pts[1].y) / 2;
            const ratio = dist / lastBoardPinchState.dist;
            const cam = getBoardCamera(activeZone.id);
            const nextZoom = Math.min(
              MEETING_WHITEBOARD_MAX_ZOOM,
              Math.max(MEETING_WHITEBOARD_MIN_ZOOM, cam.zoom * ratio),
            );
            const dx = (midX - lastBoardPinchState.midX) / (rect.width * nextZoom);
            const dy = (midY - lastBoardPinchState.midY) / (rect.height * nextZoom);
            lastBoardPinchState = { dist, midX, midY };
            setBoardCamera(
              activeZone.id,
              {
                centerX: cam.centerX - dx,
                centerY: cam.centerY - dy,
                zoom: nextZoom,
              },
              { userInitiated: true, broadcast: true },
            );
          }
          return;
        }
      }

      if (activeBoardPan) {
        if (
          activeBoardPan.pointerId !== null &&
          event.pointerId !== undefined &&
          event.pointerId !== activeBoardPan.pointerId
        ) {
          return;
        }
        const dx =
          (event.clientX - activeBoardPan.startClientX) /
          (activeBoardPan.width * activeBoardPan.zoom);
        const dy =
          (event.clientY - activeBoardPan.startClientY) /
          (activeBoardPan.height * activeBoardPan.zoom);
        setBoardCamera(
          activeBoardPan.spotId,
          {
            centerX: activeBoardPan.origCenterX - dx,
            centerY: activeBoardPan.origCenterY - dy,
            zoom: activeBoardPan.zoom,
          },
          { userInitiated: true, broadcast: true },
        );
        return;
      }

      if (activeBoardArrow) {
        const pt = readWorldBoardPoint(event, activeBoardArrow.rect, activeBoardArrow.spotId);
        if (pt) activeBoardArrow.end = pt;
        return;
      }
      if (!activeBoardStroke) return;
      if (
        activeBoardStroke.pointerId !== null &&
        event.pointerId !== undefined &&
        event.pointerId !== activeBoardStroke.pointerId
      ) {
        return;
      }
      const pt = readWorldBoardPoint(event, activeBoardStroke.rect, activeBoardStroke.spotId);
      if (!pt) return;
      const pts = activeBoardStroke.stroke.points;
      const prev = pts[pts.length - 1];
      const minStep = 0.004 / Math.max(0.25, getBoardCamera(activeBoardStroke.spotId).zoom);
      if (prev && Math.hypot(pt[0] - prev[0], pt[1] - prev[1]) < minStep) return;
      pts.push(pt);
      if (pts.length > WHITEBOARD_PREVIEW_MAX_POINTS) {
        activeBoardStroke.stroke.points = compactWhiteboardPreviewPoints(
          pts,
          WHITEBOARD_PREVIEW_MAX_POINTS,
        );
      }
      scheduleBoardPreviewRender();
    });
    boardCanvasEl?.addEventListener('pointerup', (event) => {
      if (event.pointerId !== undefined && activeBoardTouchPoints.has(event.pointerId)) {
        activeBoardTouchPoints.delete(event.pointerId);
        if (activeBoardTouchPoints.size < 2) lastBoardPinchState = null;
      }
      if (activeBoardPan) {
        finishBoardPan();
        return;
      }
      if (activeBoardArrow) {
        const arrow = activeBoardArrow;
        activeBoardArrow = null;
        const endPt = readWorldBoardPoint(event, arrow.rect, arrow.spotId) ?? arrow.end;
        const dist = Math.hypot(endPt[0] - arrow.start[0], endPt[1] - arrow.start[1]);
        const x2 =
          dist < 0.02
            ? Math.min(
                MEETING_WHITEBOARD_WORLD_MAX,
                arrow.start[0] + MEETING_WHITEBOARD_ITEM_DEFAULTS.arrow.dx,
              )
            : endPt[0];
        const y2 = dist < 0.02 ? arrow.start[1] : endPt[1];
        addBoardItem(arrow.spotId, 'arrow', {
          x: arrow.start[0],
          y: arrow.start[1],
          x2,
          y2,
        });
        return;
      }
      finishBoardStroke({ submit: true });
    });
    boardCanvasEl?.addEventListener('pointercancel', (event) => {
      if (event?.pointerId !== undefined) {
        activeBoardTouchPoints.delete(event.pointerId);
        if (activeBoardTouchPoints.size < 2) lastBoardPinchState = null;
      }
      finishBoardPan();
      activeBoardArrow = null;
      finishBoardStroke({ submit: false });
    });

    boardStageEl?.addEventListener('pointermove', (event) => {
      const activeZone = getActiveZone();
      if (!activeZone || !controller.isBoardExpanded?.()) return;
      const target = event?.target ?? null;
      if (
        target?.closest?.('#meeting-board-viewport-controls') ||
        target?.closest?.('#meeting-board-minimap')
      ) {
        emitLocalBoardCursorHide(activeZone.id);
        return;
      }
      const rect = controller.getBoardCanvasRect() ?? controller.getBoardStageRect();
      if (!rect || rect.width <= 0 || rect.height <= 0) return;
      const pt = readWorldBoardPoint(event, rect, activeZone.id);
      if (!pt) return;
      const pageId = getActiveBoardPageId(activeZone.id);
      emitLocalBoardCursorMove(activeZone.id, pt[0], pt[1], pageId);
    });
    boardStageEl?.addEventListener('pointerleave', () => {
      const activeZone = getActiveZone();
      emitLocalBoardCursorHide(activeZone?.id ?? activeLocalBoardCursorSpotId);
    });

    const drawerTabs = [
      { el: slideToggleEl, open: () => controller.setSlideExpanded(true) },
      {
        el: screenToggleEl,
        open: () => {
          if (localPointerEnabled) disableLocalPointer({ emitHide: true });
          controller.setScreenExpanded(true);
        },
      },
      {
        el: watchToggleEl,
        open: () => {
          if (localPointerEnabled) disableLocalPointer({ emitHide: true });
          controller.setWatchExpanded(true);
        },
      },
      {
        el: timerToggleEl,
        open: () => {
          if (localPointerEnabled) disableLocalPointer({ emitHide: true });
          controller.setTimerExpanded(true);
        },
      },
      {
        el: pollToggleEl,
        open: () => {
          if (localPointerEnabled) disableLocalPointer({ emitHide: true });
          controller.setPollExpanded(true);
        },
      },
      {
        el: notesToggleEl,
        open: () => {
          if (localPointerEnabled) disableLocalPointer({ emitHide: true });
          controller.setNotesExpanded(true);
        },
      },
      {
        el: boardToggleEl,
        open: () => {
          if (localPointerEnabled) disableLocalPointer({ emitHide: true });
          controller.setBoardExpanded(true);
        },
      },
    ].filter((entry) => entry.el);

    for (let index = 0; index < drawerTabs.length; index += 1) {
      drawerTabs[index].el.addEventListener?.('keydown', (event) => {
        const nextIndex = resolveTablistNavigationIndex(event, index, drawerTabs.length);
        if (nextIndex === -1) return;
        event.preventDefault?.();
        const target = drawerTabs[nextIndex];
        target.open();
        target.el.focus?.({ preventScroll: true });
      });
    }

    function upsertNotesDraft(spotId, title, body) {
      let draft = notesDrafts.get(spotId) ?? null;
      if (!draft) {
        draft = {
          title,
          body,
          baseRevision: getMeetingNotes(spotId).revision,
          inFlight: null,
          conflict: false,
          pendingOffline: false,
        };
        notesDrafts.set(spotId, draft);
      } else {
        draft.title = title;
        draft.body = body;
      }
      return draft;
    }

    function commitNotesDraft({ spotId = getActiveZone()?.id ?? null, explicit = false } = {}) {
      const activeZoneId = getActiveZone()?.id ?? null;
      const isActiveSpot = Boolean(spotId && spotId === activeZoneId);
      if (isActiveSpot) {
        cancelNotesAutoSave();
      }
      if (!spotId || isSlideLockedByOther(spotId)) return false;
      const current = getMeetingNotes(spotId);
      let draft = notesDrafts.get(spotId) ?? null;
      const rawTitle =
        isActiveSpot && notesTitleInputEl ? notesTitleInputEl.value : (draft?.title ?? '');
      const rawBody =
        isActiveSpot && notesBodyInputEl ? notesBodyInputEl.value : (draft?.body ?? '');
      if (draft) {
        draft.title = rawTitle;
        draft.body = rawBody;
      }
      const validated = validateMeetingNotesDraft({
        title: rawTitle,
        body: rawBody,
      });
      if (!validated.ok) return false;
      if (validated.title === current.title && validated.body === current.body) {
        notesDrafts.delete(spotId);
        if (isActiveSpot) {
          controller.syncNotes(spotId, { forceSync: true });
        }
        return false;
      }
      const wasConflict = Boolean(draft?.conflict);
      if (wasConflict && !explicit) return false;
      if (!draft) {
        draft = upsertNotesDraft(spotId, rawTitle, rawBody);
      }
      const baseRevision = wasConflict ? current.revision : draft.baseRevision;
      draft.inFlight = {
        title: validated.title,
        body: validated.body,
        rawTitle,
        rawBody,
        baseRevision,
      };
      const sent = triggerMeetingNotesAction?.(spotId, {
        action: 'update',
        title: validated.title,
        body: validated.body,
        baseRevision,
      });
      if (sent === false) {
        draft.inFlight = null;
        draft.pendingOffline = true;
        if (isActiveSpot) {
          controller.setNotesDirty(true);
        }
        return false;
      }
      if (wasConflict) {
        draft.baseRevision = current.revision;
      }
      draft.pendingOffline = false;
      return true;
    }

    function scheduleNotesAutoSave() {
      cancelNotesAutoSave();
      notesAutoSaveTimer = setTimeoutFn(() => {
        notesAutoSaveTimer = null;
        commitNotesDraft();
      }, MEETING_NOTES_AUTOSAVE_DEBOUNCE_MS);
    }

    function handleNotesInput() {
      const activeZone = getActiveZone();
      if (!activeZone || isSlideLockedByOther(activeZone.id)) return;
      const draft = upsertNotesDraft(
        activeZone.id,
        notesTitleInputEl?.value ?? '',
        notesBodyInputEl?.value ?? '',
      );
      controller.setNotesDirty(true);
      if (!draft.conflict) {
        scheduleNotesAutoSave();
      }
    }

    notesTitleInputEl?.addEventListener('focus', () => clearInput?.());
    notesBodyInputEl?.addEventListener('focus', () => clearInput?.());
    notesTitleInputEl?.addEventListener('input', handleNotesInput);
    notesBodyInputEl?.addEventListener('input', handleNotesInput);

    notesLoadLatestEl?.addEventListener('click', () => {
      cancelNotesAutoSave();
      const activeZone = getActiveZone();
      if (!activeZone || isSlideLockedByOther(activeZone.id)) return;
      const draft = notesDrafts.get(activeZone.id) ?? null;
      if (!draft?.conflict) return;
      notesDrafts.delete(activeZone.id);
      controller.syncNotes(activeZone.id, { forceSync: true });
      dispatchMeetingToast(
        translate('meeting.notesLabel'),
        translate('meeting.notesLoadedLatestToast'),
        MEETING_NOTES_ANNOUNCE_KEY,
        { showToast, announcer },
      );
    });

    notesSaveEl?.addEventListener('click', () => {
      commitNotesDraft({ explicit: true });
    });

    notesClearEl?.addEventListener('click', () => {
      cancelNotesAutoSave();
      const activeZone = getActiveZone();
      if (!activeZone || isSlideLockedByOther(activeZone.id)) return;
      if (notesDrafts.get(activeZone.id)?.conflict) return;
      const current = getMeetingNotes(activeZone.id);
      if (!current.title && !current.body) return;
      triggerMeetingNotesAction?.(activeZone.id, {
        action: 'clear',
        baseRevision: current.revision,
      });
    });

    notesCopyEl?.addEventListener('click', () => {
      const activeZone = getActiveZone();
      if (!activeZone) return;
      const current = getMeetingNotes(activeZone.id);
      const title = notesTitleInputEl ? notesTitleInputEl.value : current.title;
      const body = notesBodyInputEl ? notesBodyInputEl.value : current.body;
      const markdown = formatMeetingNotesMarkdown({
        spotName: localize(activeZone).name,
        title,
        body,
      });
      if (!markdown) return;
      const writeClipboard =
        copyText ??
        ((text) =>
          typeof navigator !== 'undefined' && navigator.clipboard?.writeText
            ? navigator.clipboard.writeText(text)
            : Promise.reject(new Error('Clipboard unavailable')));
      Promise.resolve(writeClipboard(markdown))
        .then(() => {
          dispatchMeetingToast(
            translate('meeting.notesLabel'),
            translate('meeting.notesCopiedToast'),
            MEETING_NOTES_ANNOUNCE_KEY,
            { showToast, announcer },
          );
        })
        .catch(() => {
          dispatchMeetingToast(
            translate('meeting.notesLabel'),
            translate('meeting.notesCopyFailedToast'),
            MEETING_NOTES_ANNOUNCE_KEY,
            { showToast, announcer },
          );
        });
    });

    for (const presetBtn of timerPresetEls) {
      presetBtn.addEventListener('click', () => {
        const durationMs = Number(presetBtn.dataset?.timerPresetMs);
        controller.selectTimerDuration(durationMs, { userInitiated: true, syncInputs: true });
        const activeZone = getActiveZone();
        if (activeZone && timerStartEl) {
          timerStartEl.textContent = translate('meeting.timerStart');
        }
      });
    }

    function handleCustomTimerInput() {
      const durationMs = readCustomTimerDurationMs();
      controller.selectTimerDuration(durationMs, { userInitiated: true, syncInputs: false });
      if (timerStartEl) {
        timerStartEl.textContent = translate('meeting.timerStart');
      }
    }
    function handleCustomTimerInputChange() {
      const durationMs = readCustomTimerDurationMs();
      controller.selectTimerDuration(durationMs, { userInitiated: true, syncInputs: true });
      if (timerStartEl) {
        timerStartEl.textContent = translate('meeting.timerStart');
      }
    }
    timerCustomMinEl?.addEventListener('input', handleCustomTimerInput);
    timerCustomSecEl?.addEventListener('input', handleCustomTimerInput);
    timerCustomMinEl?.addEventListener('change', handleCustomTimerInputChange);
    timerCustomSecEl?.addEventListener('change', handleCustomTimerInputChange);
    timerCustomMinEl?.addEventListener('focus', () => clearInput?.());
    timerCustomSecEl?.addEventListener('focus', () => clearInput?.());

    timerStartEl?.addEventListener('click', () => {
      const activeZone = getActiveZone();
      if (!activeZone) return;
      const currentTimer = getMeetingTimer(activeZone.id);
      const isResuming =
        currentTimer.status === 'paused' &&
        computeMeetingTimerRemainingMs(currentTimer, nowFn()) > 0 &&
        !controller.isSelectedDurationDirty();
      if (isResuming) {
        triggerMeetingTimerAction?.(activeZone.id, { action: 'start' });
      } else {
        const durationMs = readCustomTimerDurationMs();
        triggerMeetingTimerAction?.(activeZone.id, { action: 'start', durationMs });
      }
    });
    timerPauseEl?.addEventListener('click', () => {
      const activeZone = getActiveZone();
      if (activeZone) triggerMeetingTimerAction?.(activeZone.id, { action: 'pause' });
    });
    timerResetEl?.addEventListener('click', () => {
      const activeZone = getActiveZone();
      if (!activeZone) return;
      const durationMs = controller.isSelectedDurationDirty()
        ? readCustomTimerDurationMs()
        : undefined;
      triggerMeetingTimerAction?.(
        activeZone.id,
        durationMs !== undefined ? { action: 'reset', durationMs } : { action: 'reset' },
      );
    });

    pollQuestionInputEl?.addEventListener('focus', () => clearInput?.());
    pollQuestionInputEl?.addEventListener('input', () => clearPollFieldErrors());
    pollOptionRows.forEach((row, rowIndex) => {
      const input = row.querySelector?.('input');
      input?.addEventListener('focus', () => clearInput?.());
      input?.addEventListener('input', () => clearPollFieldErrors());
      const removeBtn = row.querySelector?.('button[data-remove-option]');
      removeBtn?.addEventListener('click', () => {
        if (input) input.value = '';
        let prevVisibleInput = null;
        for (let i = rowIndex - 1; i >= 0; i -= 1) {
          if (!pollOptionRows[i].hidden) {
            prevVisibleInput = pollOptionRows[i].querySelector?.('input') ?? null;
            if (prevVisibleInput) break;
          }
        }
        if (pollAddOptionEl) pollAddOptionEl.hidden = false;
        setElementHidden(row, true, {
          doc: resolveDoc(row, prevVisibleInput, pollAddOptionEl, pollSubmitEl),
          candidates: [prevVisibleInput, pollAddOptionEl, pollSubmitEl, pollToggleEl],
          fallback: focusWorld,
        });
        clearPollFieldErrors();
        syncPollOptionRowVisibility();
      });
    });
    pollAddOptionEl?.addEventListener('click', () => {
      const hiddenRow = pollOptionRows.find((row) => row.hidden);
      if (!hiddenRow) return;
      hiddenRow.hidden = false;
      syncPollOptionRowVisibility();
      hiddenRow.querySelector?.('input')?.focus?.();
    });
    pollCancelEl?.addEventListener('click', () => {
      clearPollForm();
      controller.setPollComposerOpen(false);
    });
    pollNewEl?.addEventListener('click', () => {
      clearPollForm();
      controller.setPollComposerOpen(true);
      pollQuestionInputEl?.focus?.();
    });
    pollCopyEl?.addEventListener('click', () => {
      const activeZone = getActiveZone();
      if (!activeZone) return;
      const poll = getMeetingPoll(activeZone.id);
      if (!poll) return;
      const totalVoters =
        Number.isInteger(poll.totalVoters) && poll.totalVoters >= 0
          ? poll.totalVoters
          : poll.totalVotes;
      const markdown = formatMeetingPollMarkdown({
        spotName: localize(activeZone).name,
        poll,
        labels: {
          statusOpen: translate('meeting.pollStatusOpen'),
          statusClosed: translate('meeting.pollStatusClosed'),
          votesCount:
            poll.totalVotes === 1
              ? translate('meeting.pollVoteSingle')
              : translate('meeting.pollVotesCount', { count: poll.totalVotes }),
          votersCount:
            totalVoters === 1
              ? translate('meeting.pollVoterSingle')
              : translate('meeting.pollVotersCount', { count: totalVoters }),
          multiSelect: translate('meeting.pollModeMultiSelect'),
          anonymous: translate('meeting.pollModeAnonymous'),
          createdBy: poll.createdByName
            ? translate('meeting.pollCreatedBy', { name: poll.createdByName })
            : undefined,
        },
      });
      if (!markdown) return;
      const writeClipboard =
        copyText ??
        ((text) =>
          typeof navigator !== 'undefined' && navigator.clipboard?.writeText
            ? navigator.clipboard.writeText(text)
            : Promise.reject(new Error('Clipboard unavailable')));
      Promise.resolve(writeClipboard(markdown))
        .then(() => {
          dispatchMeetingToast(
            translate('meeting.pollLabel'),
            translate('meeting.pollCopiedToast'),
            MEETING_POLL_ANNOUNCE_KEY,
            { showToast, announcer },
          );
        })
        .catch(() => {
          dispatchMeetingToast(
            translate('meeting.pollLabel'),
            translate('meeting.pollCopyFailedToast'),
            MEETING_POLL_ANNOUNCE_KEY,
            { showToast, announcer },
          );
        });
    });
    pollCloseEl?.addEventListener('click', () => {
      const activeZone = getActiveZone();
      if (activeZone) triggerMeetingPollAction?.(activeZone.id, { action: 'close' });
    });
    pollClearEl?.addEventListener('click', () => {
      const activeZone = getActiveZone();
      if (!activeZone) return;
      const sent = triggerMeetingPollAction?.(activeZone.id, { action: 'clear' });
      if (sent !== false) {
        clearPollForm();
      }
    });
    pollFormEl?.addEventListener('submit', (event) => {
      event.preventDefault();
      const activeZone = getActiveZone();
      if (!activeZone) return;
      const question = pollQuestionInputEl?.value ?? '';
      const options = pollOptionRows
        .filter((row) => !row.hidden)
        .map((row) => row.querySelector?.('input')?.value ?? '');
      const allowMultiple = Boolean(pollMultiSelectEl?.checked);
      const anonymous = Boolean(pollAnonymousEl?.checked);
      const validated = validatePollDraft({ question, options, allowMultiple, anonymous });
      if (!validated.ok) {
        const isQuestionError = validated.error === 'question_required';
        const errorText = isQuestionError
          ? translate('meeting.pollErrorQuestion')
          : translate('meeting.pollErrorOptions');
        const visibleOptionInputs = pollOptionRows
          .filter((row) => !row.hidden)
          .map((row) => row.querySelector?.('input'))
          .filter(Boolean);
        const targetInput = isQuestionError
          ? pollQuestionInputEl
          : (visibleOptionInputs.find((input) => !(input.value ?? '').trim()) ??
            visibleOptionInputs[0] ??
            pollQuestionInputEl);
        setPollFieldError(targetInput, errorText, { announce: true, focus: true });
        return;
      }
      clearPollFieldErrors();
      const sent = triggerMeetingPollAction?.(activeZone.id, {
        action: 'create',
        question: validated.question,
        options: validated.options,
        allowMultiple: validated.allowMultiple,
        anonymous: validated.anonymous,
      });
      if (sent === false) {
        setFieldErrorState({
          input: null,
          errorEl: pollErrorEl,
          message: translate('meeting.offlineDetail'),
          announcer,
          dedupeKey: MEETING_POLL_ANNOUNCE_KEY,
          announce: false,
        });
        return;
      }
      clearPollForm();
    });
    syncPollOptionRowVisibility();
    return { commitNotesDraft, scheduleNotesAutoSave, upsertNotesDraft };
  }

  const { commitNotesDraft, scheduleNotesAutoSave, upsertNotesDraft } =
    wireMeetingSlideReaderListeners();

  function flushNotesDraftForZone(spotId) {
    cancelNotesAutoSave();
    if (!spotId) return false;
    let draft = notesDrafts.get(spotId) ?? null;
    if (controller.isNotesDirty() && (notesTitleInputEl || notesBodyInputEl)) {
      draft = upsertNotesDraft(
        spotId,
        notesTitleInputEl?.value ?? '',
        notesBodyInputEl?.value ?? '',
      );
    }
    if (!draft || draft.conflict || isSlideLockedByOther(spotId)) {
      return false;
    }
    const validated = validateMeetingNotesDraft({
      title: draft.title,
      body: draft.body,
    });
    if (!validated.ok) return false;
    const current = getMeetingNotes(spotId);
    if (validated.title === current.title && validated.body === current.body) {
      notesDrafts.delete(spotId);
      return false;
    }
    if (
      draft.inFlight &&
      draft.inFlight.title === validated.title &&
      draft.inFlight.body === validated.body
    ) {
      return false;
    }
    return commitNotesDraft({ spotId, explicit: false });
  }

  function mapZoneKnockError(code) {
    if (code === 'rate_limited') return translate('meeting.zoneKnockRateLimited');
    if (code === 'denied_cooldown') return translate('meeting.zoneKnockDeniedCooldown');
    if (code === 'queue_full') return translate('meeting.zoneKnockQueueFull');
    return translate('meeting.zoneLockedBannerDetail');
  }

  function renderPrivateZoneLockBadge(zone, lock) {
    if (!privateZoneBadgeEl) return;
    let pillEl =
      privateZoneBadgeEl.querySelector?.('#private-zone-lock-pill') ??
      getElementById('private-zone-lock-pill');
    if (zone && lock?.locked) {
      if (privateZoneBadgeEl.dataset) {
        privateZoneBadgeEl.dataset.zoneLocked = 'true';
      }
      if (!pillEl && typeof privateZoneBadgeEl.ownerDocument?.createElement === 'function') {
        pillEl = privateZoneBadgeEl.ownerDocument.createElement('span');
        pillEl.id = 'private-zone-lock-pill';
        pillEl.className = 'private-zone-lock-pill';
        privateZoneBadgeEl.appendChild(pillEl);
      }
      if (pillEl) {
        pillEl.textContent = translate('meeting.zoneLockedBadgeCount', {
          count: Math.max(1, lock.admittedCount || 0),
        });
        pillEl.hidden = false;
      }
    } else {
      if (privateZoneBadgeEl.dataset) {
        delete privateZoneBadgeEl.dataset.zoneLocked;
      }
      if (pillEl) {
        pillEl.hidden = true;
        pillEl.textContent = '';
      }
    }
  }

  function renderZoneLockUI(zone = getActiveZone()) {
    const lock = zone ? getMeetingZoneLock(zone.id) : normalizeMeetingZoneLock(null);
    renderPrivateZoneLockBadge(zone, lock);
    if (!zone) {
      if (slideReaderEl?.dataset) delete slideReaderEl.dataset.zoneAccess;
      if (zoneLockedBannerEl) {
        setElementHidden(zoneLockedBannerEl, true, {
          doc: resolveDoc(zoneLockedBannerEl, zoneLockToggleEl),
          fallback: focusWorld,
        });
      }
      if (zoneKnockStripEl) {
        setElementHidden(zoneKnockStripEl, true, {
          doc: resolveDoc(zoneKnockStripEl, zoneLockToggleEl),
          fallback: focusWorld,
        });
        if (zoneKnockStripEl.dataset) delete zoneKnockStripEl.dataset.knockId;
      }
      return;
    }
    const zoneName = localize(zone)?.name || zone.name || zone.id;
    const blockedForSelf = Boolean(lock.locked && !lock.admitted);
    if (blockedForSelf) {
      if (slideReaderEl) {
        slideReaderEl.hidden = false;
        if (slideReaderEl.dataset) {
          slideReaderEl.dataset.spotId = zone.id;
          slideReaderEl.dataset.zoneAccess = 'locked';
        }
      }
      if (zoneLockedBannerEl) zoneLockedBannerEl.hidden = false;
      if (zoneLockedTitleEl) {
        zoneLockedTitleEl.textContent = translate('meeting.zoneLockedBannerTitle', {
          name: zoneName,
        });
      }
      const outgoing = outgoingZoneKnocks.get(zone.id) ?? null;
      const isPending = outgoing?.status === 'pending';
      if (zoneLockedDetailEl) {
        if (isPending) {
          zoneLockedDetailEl.textContent = translate('meeting.zoneKnockPending', {
            name: zoneName,
          });
        } else if (outgoing?.status === 'declined') {
          const declineReason = typeof outgoing.reason === 'string' ? outgoing.reason.trim() : '';
          zoneLockedDetailEl.textContent = declineReason
            ? translate('meeting.zoneKnockDeclinedWithReason', {
                name: zoneName,
                reason: declineReason,
              })
            : translate('meeting.zoneKnockDeclined', {
                name: zoneName,
              });
        } else if (outgoing?.status === 'expired') {
          zoneLockedDetailEl.textContent = translate('meeting.zoneKnockExpired', {
            name: zoneName,
          });
        } else if (outgoing?.status === 'cancelled') {
          zoneLockedDetailEl.textContent = translate('meeting.zoneKnockCancelled');
        } else if (outgoing?.status === 'error') {
          zoneLockedDetailEl.textContent = mapZoneKnockError(outgoing.code);
        } else {
          zoneLockedDetailEl.textContent = translate('meeting.zoneLockedBannerDetail');
        }
      }
      const knockBannerDoc = resolveDoc(
        zoneLockedBannerEl,
        zoneKnockNoteWrapEl,
        zoneKnockBtnEl,
        zoneKnockCancelBtnEl,
        zoneForceUnlockBtnEl,
      );
      if (zoneForceUnlockBtnEl) {
        setElementHidden(zoneForceUnlockBtnEl, !getIsRoomHost?.(), {
          doc: knockBannerDoc,
          candidates: [isPending ? zoneKnockCancelBtnEl : zoneKnockBtnEl],
          fallback: focusWorld,
        });
      }
      if (isPending) {
        if (zoneKnockCancelBtnEl) {
          zoneKnockCancelBtnEl.hidden = false;
        }
        if (zoneKnockNoteWrapEl) {
          setElementHidden(zoneKnockNoteWrapEl, true, {
            doc: knockBannerDoc,
            candidates: [zoneKnockCancelBtnEl, zoneForceUnlockBtnEl],
            fallback: focusWorld,
          });
        }
        if (zoneKnockBtnEl) {
          setElementHidden(zoneKnockBtnEl, true, {
            doc: knockBannerDoc,
            candidates: [zoneKnockCancelBtnEl, zoneForceUnlockBtnEl],
            fallback: focusWorld,
          });
          zoneKnockBtnEl.disabled = false;
        }
      } else {
        if (zoneKnockNoteWrapEl) {
          zoneKnockNoteWrapEl.hidden = false;
        }
        if (zoneKnockBtnEl) {
          zoneKnockBtnEl.hidden = false;
          zoneKnockBtnEl.disabled = false;
        }
        if (zoneKnockCancelBtnEl) {
          setElementHidden(zoneKnockCancelBtnEl, true, {
            doc: knockBannerDoc,
            candidates: [zoneKnockBtnEl, zoneKnockNoteInputEl, zoneForceUnlockBtnEl],
            fallback: focusWorld,
          });
        }
      }
      if (zoneKnockStripEl) {
        setElementHidden(zoneKnockStripEl, true, {
          doc: resolveDoc(zoneKnockStripEl, zoneKnockBtnEl, zoneKnockCancelBtnEl),
          candidates: [isPending ? zoneKnockCancelBtnEl : zoneKnockBtnEl, zoneForceUnlockBtnEl],
          fallback: focusWorld,
        });
        if (zoneKnockStripEl.dataset) delete zoneKnockStripEl.dataset.knockId;
      }
      return;
    }

    if (slideReaderEl?.dataset) {
      delete slideReaderEl.dataset.zoneAccess;
    }
    if (zoneLockToggleEl) {
      zoneLockToggleEl.hidden = false;
      zoneLockToggleEl.disabled = false;
      zoneLockToggleEl.setAttribute('aria-pressed', String(Boolean(lock.locked)));
      zoneLockToggleEl.setAttribute(
        'aria-label',
        translate(lock.locked ? 'meeting.zoneLockedBtnAria' : 'meeting.zoneLockBtnAria'),
      );
    }
    if (zoneLockedBannerEl) {
      setElementHidden(zoneLockedBannerEl, true, {
        doc: resolveDoc(zoneLockedBannerEl, zoneLockToggleEl),
        candidates: [zoneLockToggleEl],
        fallback: focusWorld,
      });
    }
    if (zoneLockLabelEl) {
      zoneLockLabelEl.textContent = translate(
        lock.locked ? 'meeting.zoneLockedBtn' : 'meeting.zoneLockBtn',
      );
    }
    const blockedPeers = getBlockedPeers?.() ?? null;
    const spotKnocksMap = incomingZoneKnocks.get(zone.id);
    const visibleKnocks = [];
    if (lock.locked && spotKnocksMap) {
      for (const knock of spotKnocksMap.values()) {
        if (blockedPeers?.has?.(knock.requesterId)) continue;
        visibleKnocks.push(knock);
      }
    }
    if (zoneKnockStripEl) {
      const knockStripDoc = resolveDoc(
        zoneKnockStripEl,
        zoneKnockDeclineBarEl,
        zoneKnockDeclineEl,
        zoneLockToggleEl,
      );
      if (visibleKnocks.length > 0) {
        const first = visibleKnocks[0];
        zoneKnockStripEl.hidden = false;
        if (lastRenderedZoneKnockId !== first.knockId) {
          lastRenderedZoneKnockId = first.knockId;
          selectedZoneDeclineReasonKey = '';
          if (zoneKnockDeclineBarEl) {
            setElementHidden(zoneKnockDeclineBarEl, true, {
              doc: knockStripDoc,
              candidates: [zoneKnockDeclineEl, zoneLockToggleEl],
              fallback: focusWorld,
            });
          }
          zoneKnockDeclineEl?.setAttribute?.('aria-expanded', 'false');
          if (zoneKnockDeclineInputEl) zoneKnockDeclineInputEl.value = '';
          for (const chip of zoneKnockReasonChipEls) {
            chip.setAttribute?.('aria-pressed', 'false');
          }
        }
        if (zoneKnockStripEl.dataset) {
          zoneKnockStripEl.dataset.knockId = first.knockId;
        }
        if (zoneKnockTextEl) {
          zoneKnockTextEl.textContent =
            visibleKnocks.length > 1
              ? translate('meeting.zoneKnockRequestMore', {
                  name: first.requesterName,
                  zone: zoneName,
                  more: visibleKnocks.length - 1,
                })
              : translate('meeting.zoneKnockRequest', {
                  name: first.requesterName,
                  zone: zoneName,
                });
        }
        if (zoneKnockNoteTextEl) {
          const visitorNote = typeof first.note === 'string' ? first.note.trim() : '';
          if (visitorNote) {
            zoneKnockNoteTextEl.textContent = `“${visitorNote}”`;
            zoneKnockNoteTextEl.hidden = false;
          } else {
            zoneKnockNoteTextEl.textContent = '';
            zoneKnockNoteTextEl.hidden = true;
          }
        }
      } else {
        lastRenderedZoneKnockId = null;
        selectedZoneDeclineReasonKey = '';
        if (zoneKnockDeclineBarEl) {
          setElementHidden(zoneKnockDeclineBarEl, true, {
            doc: knockStripDoc,
            candidates: [zoneLockToggleEl],
            fallback: focusWorld,
          });
        }
        zoneKnockDeclineEl?.setAttribute?.('aria-expanded', 'false');
        if (zoneKnockDeclineInputEl) zoneKnockDeclineInputEl.value = '';
        for (const chip of zoneKnockReasonChipEls) {
          chip.setAttribute?.('aria-pressed', 'false');
        }
        if (zoneKnockNoteTextEl) {
          zoneKnockNoteTextEl.textContent = '';
          zoneKnockNoteTextEl.hidden = true;
        }
        setElementHidden(zoneKnockStripEl, true, {
          doc: knockStripDoc,
          candidates: [zoneLockToggleEl],
          fallback: focusWorld,
        });
        if (zoneKnockStripEl.dataset) delete zoneKnockStripEl.dataset.knockId;
      }
    }
  }

  function hydrateWelcomeSnapshot(snapshot) {
    if (!snapshot) return;
    controller.clearSlideImageCache?.();
    if (snapshot.meetingDecks && typeof snapshot.meetingDecks === 'object') {
      getWorld?.()?.setMeetingDecks?.(snapshot.meetingDecks, snapshot.meetingSlides ?? null);
    }
    hydratePresenters(snapshot.meetingPresenters);
    hydrateZoneLocks(snapshot.meetingZoneLocks);
    hydratePolls(snapshot.meetingPolls);
    hydrateTimers(
      snapshot.meetingTimers,
      snapshot.serverNow ?? null,
      Number.isFinite(snapshot.receivedAt) ? snapshot.receivedAt : nowFn(),
    );
    hydrateWatches(
      snapshot.meetingWatches,
      snapshot.serverNow ?? null,
      Number.isFinite(snapshot.receivedAt) ? snapshot.receivedAt : nowFn(),
    );
    hydrateNotes(snapshot.meetingNotes);
    hydrateWhiteboards(snapshot.meetingWhiteboards);
    if (snapshot.meetingScreens && typeof snapshot.meetingScreens === 'object') {
      const activeZoneId = getActiveZone()?.id ?? null;
      if (activeZoneId && snapshot.meetingScreens[activeZoneId]) {
        suppressScreenStateAnnounce = true;
        try {
          screenShare.hydrateFromWelcome(activeZoneId, snapshot.meetingScreens[activeZoneId]);
        } finally {
          suppressScreenStateAnnounce = false;
        }
      }
    }
    controller.syncSlide();
    controller.syncScreen(undefined, { announce: false });
    controller.syncWatch();
    controller.syncPoll(undefined, { autoExpand: true });
    controller.syncTimer();
    controller.syncNotes(undefined, { forceSync: false });
    controller.syncBoard();
    controller.syncPointer();
    renderZoneLockUI();
    onZoneLockChange?.();

    const activeZoneId = getActiveZone()?.id ?? null;
    for (const [spotId, draft] of [...notesDrafts.entries()]) {
      const wasInFlight = Boolean(draft.inFlight);
      draft.inFlight = null;
      const serverNote = getMeetingNotes(spotId);
      const isActiveSpot = spotId === activeZoneId;
      if (isActiveSpot && (notesTitleInputEl || notesBodyInputEl)) {
        draft.title = notesTitleInputEl?.value ?? draft.title;
        draft.body = notesBodyInputEl?.value ?? draft.body;
      }
      const validated = validateMeetingNotesDraft({
        title: draft.title,
        body: draft.body,
      });
      if (
        validated.ok &&
        validated.title === serverNote.title &&
        validated.body === serverNote.body
      ) {
        notesDrafts.delete(spotId);
        if (isActiveSpot) {
          cancelNotesAutoSave();
          controller.syncNotes(spotId, { forceSync: true });
        }
        continue;
      }
      if (serverNote.revision === draft.baseRevision) {
        if (!draft.conflict && isActiveSpot && (draft.pendingOffline || wasInFlight)) {
          commitNotesDraft({ spotId, explicit: false });
        } else if (wasInFlight) {
          draft.pendingOffline = true;
        }
      } else {
        draft.conflict = true;
        draft.pendingOffline = false;
        if (isActiveSpot) {
          cancelNotesAutoSave();
          controller.syncNotes(spotId, { forceSync: false });
        }
        dispatchMeetingToast(
          translate('meeting.notesLabel'),
          translate('meeting.notesConflictToast'),
          MEETING_NOTES_ANNOUNCE_KEY,
          { showToast, announcer },
        );
      }
    }
  }

  function applyPacket(packet, { allowFeedback = true, receivedAt = null } = {}) {
    if (!packet || typeof packet !== 'object') return false;
    const self = getSelf?.() ?? null;
    const others = getOthers?.() ?? null;
    const blockedPeers = getBlockedPeers?.() ?? null;
    const quietMode = Boolean(getQuietMode?.());
    const world = getWorld?.() ?? null;
    const packetShowToast = allowFeedback ? showToast : null;
    const packetPlayBell = allowFeedback ? playBell : null;
    const packetAnnouncer = allowFeedback ? announcer : null;
    const packetWorld = allowFeedback
      ? world
      : world
        ? {
            setMeetingSlide: world.setMeetingSlide?.bind(world),
            setMeetingDeck: world.setMeetingDeck?.bind(world),
          }
        : null;

    switch (packet.type) {
      case 'meeting_slide':
        return applyMeetingSlidePacket(packet, {
          spots: meetingSpots,
          self,
          others,
          blockedPeers,
          quietMode,
          world: packetWorld,
          playBell: packetPlayBell,
          showToast: packetShowToast,
          announcer: packetAnnouncer,
          onSlideUpdated: (slide, spot) => {
            meetingPointers.delete(spot.id);
            clearPointerStaleTimer(spot.id);
            controller.syncSlide(spot.id, slide);
            controller.syncPointer(spot.id);
          },
          t: translate,
        });
      case 'meeting_deck':
        if (packet.action === 'error') {
          const activeZone = getActiveZone();
          if (!activeZone || (packet.spotId && packet.spotId !== activeZone.id)) return false;
          controller.cancelDeckResetConfirm();
          const errorMsg = mapDeckErrorCode(packet.error);
          setDeckErrorMessage(errorMsg);
          packetShowToast?.(translate('toast.meetingTitle'), errorMsg, { announce: false });
          return true;
        }
        return applyMeetingDeckPacket(packet, {
          spots: meetingSpots,
          self,
          others,
          blockedPeers,
          quietMode,
          world: packetWorld,
          playBell: packetPlayBell,
          showToast: packetShowToast,
          announcer: packetAnnouncer,
          onDeckUpdated: (_deck, slide, spot) => {
            if (getActiveZone()?.id !== spot?.id) return;
            setDeckErrorMessage('', { announce: false });
            controller.cancelDeckResetConfirm();
            controller.syncSlide(spot.id, slide);
          },
          t: translate,
        });
      case 'meeting_presenter':
        return applyMeetingPresenterPacket(packet, {
          spots: meetingSpots,
          self,
          blockedPeers,
          quietMode,
          meetingPresenters,
          announcer: packetAnnouncer,
          onPresenterUpdated: (lock, spot) => {
            const wasFollowing = boardFollowSpots.has(spot.id);
            const storedViewport = boardPresenterViewports.get(spot.id);
            if (!lock) {
              boardFollowSpots.delete(spot.id);
              boardPresenterViewports.delete(spot.id);
              if (boardFollowTarget?.spotId === spot.id) {
                cancelBoardFollowAnimation();
              }
              if (pendingViewportSyncSpotId === spot.id) {
                cancelPendingViewportSync();
              }
              if (wasFollowing) {
                packetAnnouncer?.announcePolite?.(
                  translate('meeting.boardFollowReleasedAnnounce'),
                  { dedupeKey: MEETING_WHITEBOARD_ANNOUNCE_KEY, forceRepeat: true },
                );
              }
            } else if (isSelfMeetingPresenter(spot.id)) {
              boardFollowSpots.delete(spot.id);
              boardPresenterViewports.delete(spot.id);
              if (boardFollowTarget?.spotId === spot.id) {
                cancelBoardFollowAnimation();
              }
            } else if (storedViewport && storedViewport.actorId !== lock.presenterId) {
              boardPresenterViewports.delete(spot.id);
            }
            if (isSlideLockedByOther(spot.id)) {
              renamingBoardPageId = null;
              localBoardPageIds.delete(spot.id);
              if (activeBoardStroke?.spotId === spot.id) {
                clearActiveBoardStroke();
              }
              pendingBoardStrokes.delete(spot.id);
              if (localPointerEnabled && getActiveZone()?.id === spot.id) {
                disableLocalPointer({ emitHide: false, spotId: spot.id });
              }
              if (screenAnnotationMode !== 'off' && getActiveZone()?.id === spot.id) {
                setScreenAnnotationMode('off', { emitHide: false, sync: false });
              }
            } else if (isSelfMeetingPresenter(spot.id)) {
              const localPageId = localBoardPageIds.get(spot.id);
              const board = getMeetingWhiteboard(spot.id);
              if (
                localPageId &&
                localPageId !== board.activePageId &&
                board.pages?.some((page) => page.id === localPageId)
              ) {
                triggerMeetingWhiteboardAction?.(spot.id, {
                  action: 'page_select',
                  pageId: localPageId,
                });
              }
            }
            controller.syncPresenter(spot.id);
            if (self) checkInteractions?.();
          },
          t: translate,
        });
      case 'meeting_zone_lock': {
        const spotId = typeof packet.spotId === 'string' && packet.spotId ? packet.spotId : null;
        if (!spotId) return false;
        const prev = getMeetingZoneLock(spotId);
        const next = normalizeMeetingZoneLock(packet);
        if (next.locked) {
          meetingZoneLocks.set(spotId, next);
          if (next.admitted) {
            outgoingZoneKnocks.delete(spotId);
          }
        } else {
          meetingZoneLocks.delete(spotId);
          incomingZoneKnocks.delete(spotId);
          outgoingZoneKnocks.delete(spotId);
        }
        const activeZone = getActiveZone();
        if (activeZone?.id === spotId) {
          if (next.locked && !next.admitted) {
            screenShare.handleZoneExit(spotId);
            if (localPointerEnabled) disableLocalPointer({ emitHide: false, spotId });
            if (activeBoardStroke?.spotId === spotId) clearActiveBoardStroke();
          } else {
            controller.syncSlide(spotId);
            controller.syncPresenter(spotId);
          }
          if (allowFeedback && prev.locked !== next.locked) {
            const zoneName = localize(activeZone)?.name || activeZone.name || spotId;
            packetAnnouncer?.announcePolite?.(
              translate(
                next.locked ? 'meeting.zoneLockedAnnounce' : 'meeting.zoneUnlockedAnnounce',
                { zone: zoneName },
              ),
              { dedupeKey: 'meeting-zone-lock', forceRepeat: true },
            );
          }
        }
        renderZoneLockUI();
        onZoneLockChange?.(spotId, next);
        return true;
      }
      case 'meeting_zone_knock': {
        const spotId = typeof packet.spotId === 'string' && packet.spotId ? packet.spotId : null;
        if (!spotId) return false;
        const action = packet.action;
        const activeZone = getActiveZone();
        const spotObj =
          activeZone?.id === spotId
            ? activeZone
            : (meetingSpots?.find?.((s) => s.id === spotId) ?? null);
        const zoneName = spotObj ? localize(spotObj)?.name || spotObj.name || spotId : spotId;
        if (action === 'request') {
          const knockId = typeof packet.knockId === 'string' ? packet.knockId : '';
          const requesterId = typeof packet.requesterId === 'string' ? packet.requesterId : '';
          if (!knockId || !requesterId) return false;
          if (blockedPeers?.has?.(requesterId)) return false;
          let spotMap = incomingZoneKnocks.get(spotId);
          if (!spotMap) {
            spotMap = new Map();
            incomingZoneKnocks.set(spotId, spotMap);
          }
          const existing = spotMap.get(knockId) ?? null;
          const isNew = !existing;
          const note =
            typeof packet.note === 'string' ? packet.note.trim() : (existing?.note ?? '');
          spotMap.set(knockId, {
            knockId,
            requesterId,
            requesterName: typeof packet.requesterName === 'string' ? packet.requesterName : '',
            note,
            expiresAt: Number.isFinite(packet.expiresAt) ? packet.expiresAt : null,
          });
          renderZoneLockUI();
          if (allowFeedback && isNew && activeZone?.id === spotId) {
            if (!quietMode) packetPlayBell?.();
            packetAnnouncer?.announcePolite?.(
              translate('meeting.zoneKnockRequest', {
                name: packet.requesterName || '',
                zone: zoneName,
              }),
              { dedupeKey: 'meeting-zone-knock', forceRepeat: true },
            );
          }
          return true;
        }
        if (action === 'pending') {
          outgoingZoneKnocks.set(spotId, {
            status: 'pending',
            knockId: typeof packet.knockId === 'string' ? packet.knockId : null,
          });
          renderZoneLockUI();
          return true;
        }
        if (action === 'admitted') {
          outgoingZoneKnocks.delete(spotId);
          if (zoneKnockNoteInputEl) zoneKnockNoteInputEl.value = '';
          renderZoneLockUI();
          if (allowFeedback) {
            const msg = translate('meeting.zoneKnockAdmitted', { name: zoneName });
            packetShowToast?.(translate('toast.meetingTitle'), msg, { announce: false });
            packetAnnouncer?.announcePolite?.(msg, {
              dedupeKey: 'meeting-zone-knock',
              forceRepeat: true,
            });
          }
          return true;
        }
        if (action === 'declined' || action === 'expired' || action === 'cancelled') {
          const declineReason =
            action === 'declined' && typeof packet.reason === 'string' ? packet.reason.trim() : '';
          outgoingZoneKnocks.set(spotId, {
            status: action,
            knockId: null,
            ...(declineReason ? { reason: declineReason } : {}),
          });
          renderZoneLockUI();
          if (allowFeedback && action !== 'cancelled') {
            const announcement =
              action === 'declined' && declineReason
                ? translate('meeting.zoneKnockDeclinedWithReason', {
                    name: zoneName,
                    reason: declineReason,
                  })
                : translate(
                    action === 'declined'
                      ? 'meeting.zoneKnockDeclined'
                      : 'meeting.zoneKnockExpired',
                    { name: zoneName },
                  );
            packetAnnouncer?.announcePolite?.(announcement, {
              dedupeKey: 'meeting-zone-knock',
              forceRepeat: true,
            });
          }
          return true;
        }
        if (action === 'error') {
          const code = typeof packet.code === 'string' ? packet.code : '';
          outgoingZoneKnocks.set(spotId, {
            status: 'error',
            knockId: null,
            code,
          });
          renderZoneLockUI();
          if (allowFeedback) {
            packetAnnouncer?.announcePolite?.(mapZoneKnockError(code), {
              dedupeKey: 'meeting-zone-knock',
              forceRepeat: true,
            });
          }
          return true;
        }
        if (action === 'resolved') {
          const knockId = typeof packet.knockId === 'string' ? packet.knockId : '';
          if (knockId) {
            const spotMap = incomingZoneKnocks.get(spotId);
            if (spotMap) {
              spotMap.delete(knockId);
              if (spotMap.size === 0) incomingZoneKnocks.delete(spotId);
            }
            const outgoing = outgoingZoneKnocks.get(spotId);
            if (outgoing && outgoing.knockId === knockId) {
              outgoingZoneKnocks.delete(spotId);
            }
          }
          renderZoneLockUI();
          return true;
        }
        return false;
      }
      case 'meeting_poll':
        return applyMeetingPollPacket(packet, {
          spots: meetingSpots,
          self,
          others,
          blockedPeers,
          quietMode,
          meetingPolls,
          showToast: packetShowToast,
          announcer: packetAnnouncer,
          onPollUpdated: (_poll, spot, action) => {
            controller.syncPoll(spot.id, { autoExpand: action === 'create' });
          },
          t: translate,
        });
      case 'meeting_timer':
        return applyMeetingTimerPacket(packet, {
          spots: meetingSpots,
          self,
          others,
          blockedPeers,
          quietMode,
          meetingTimers,
          showToast: packetShowToast,
          announcer: packetAnnouncer,
          onTimerUpdated: (_timer, spot) => {
            controller.syncTimer(spot.id);
          },
          nowFn: Number.isFinite(receivedAt) ? () => receivedAt : nowFn,
          t: translate,
        });
      case 'meeting_watch':
        return applyMeetingWatchPacket(packet, {
          spots: meetingSpots,
          self,
          others,
          blockedPeers,
          quietMode,
          meetingWatches,
          showToast: packetShowToast,
          announcer: packetAnnouncer,
          onWatchUpdated: (_watch, spot, action) => {
            controller.syncWatch(spot.id, { autoExpand: action === 'load' });
          },
          nowFn: Number.isFinite(receivedAt) ? () => receivedAt : nowFn,
          t: translate,
        });
      case 'meeting_notes': {
        const committedDraft =
          typeof packet.spotId === 'string'
            ? (notesDrafts.get(packet.spotId)?.inFlight ?? null)
            : null;
        return applyMeetingNotesPacket(packet, {
          spots: meetingSpots,
          self,
          others,
          blockedPeers,
          quietMode,
          meetingNotes,
          committedDraft,
          showToast: packetShowToast,
          announcer: packetAnnouncer,
          onNotesUpdated: (normalized, spot, action, { conflict, isSelfActor }) => {
            const activeZoneId = getActiveZone()?.id ?? null;
            const isActiveSpot = spot.id === activeZoneId;
            let draft = notesDrafts.get(spot.id) ?? null;

            if (action === 'sync' && conflict) {
              if (isActiveSpot) cancelNotesAutoSave();
              if (!draft && isActiveSpot && (notesTitleInputEl || notesBodyInputEl)) {
                draft = upsertNotesDraft(
                  spot.id,
                  notesTitleInputEl?.value ?? '',
                  notesBodyInputEl?.value ?? '',
                );
              }
              if (draft) {
                draft.inFlight = null;
                draft.conflict = true;
                draft.pendingOffline = false;
              }
              controller.syncNotes(spot.id, { forceSync: false });
              return;
            }

            if (action === 'clear') {
              if (isSelfActor) {
                notesDrafts.delete(spot.id);
                if (isActiveSpot) cancelNotesAutoSave();
                controller.syncNotes(spot.id, { forceSync: true });
              } else {
                controller.syncNotes(spot.id, { forceSync: false });
              }
              return;
            }

            if (isSelfActor && action === 'update') {
              const inFlight = draft?.inFlight ?? null;
              const rawTitle =
                isActiveSpot && notesTitleInputEl
                  ? notesTitleInputEl.value
                  : (draft?.title ?? normalized.title);
              const rawBody =
                isActiveSpot && notesBodyInputEl
                  ? notesBodyInputEl.value
                  : (draft?.body ?? normalized.body);
              const normalizedCurrentTitle = normalizeMeetingNoteTitle(rawTitle);
              const normalizedCurrentBody = normalizeMeetingNoteBody(rawBody);
              const matchesEcho = inFlight
                ? rawTitle === inFlight.rawTitle && rawBody === inFlight.rawBody
                : normalizedCurrentTitle === normalized.title &&
                  normalizedCurrentBody === normalized.body;

              if (matchesEcho) {
                notesDrafts.delete(spot.id);
                if (isActiveSpot) cancelNotesAutoSave();
                controller.syncNotes(spot.id, { forceSync: true });
              } else {
                if (!draft) {
                  draft = upsertNotesDraft(spot.id, rawTitle, rawBody);
                } else {
                  draft.title = rawTitle;
                  draft.body = rawBody;
                }
                draft.inFlight = null;
                draft.conflict = false;
                draft.pendingOffline = false;
                draft.baseRevision = normalized.revision;
                controller.syncNotes(spot.id, { forceSync: false });
                if (isActiveSpot && !isSlideLockedByOther(spot.id)) {
                  scheduleNotesAutoSave();
                }
              }
              return;
            }

            controller.syncNotes(spot.id, { forceSync: false });
          },
          t: translate,
        });
      }
      case 'meeting_whiteboard':
        if (packet.action === 'rejected') {
          const spotId =
            typeof packet.spotId === 'string' && packet.spotId
              ? packet.spotId
              : (getActiveZone()?.id ?? null);
          if (!spotId) return false;
          const clientStrokeId =
            typeof packet.clientStrokeId === 'string' && packet.clientStrokeId
              ? packet.clientStrokeId
              : null;
          if (clientStrokeId) {
            const list = pendingBoardStrokes.get(spotId);
            if (list) {
              const idx = list.findIndex((entry) => entry.clientStrokeId === clientStrokeId);
              if (idx !== -1) list.splice(idx, 1);
              if (list.length === 0) pendingBoardStrokes.delete(spotId);
            }
          } else if (packet.reason === 'locked' || packet.reason === 'out_of_range') {
            pendingBoardStrokes.delete(spotId);
          }
          const reason =
            typeof packet.reason === 'string' && packet.reason ? packet.reason : 'invalid';
          boardSyncFeedback.set(spotId, { state: 'rejected', reason });
          controller.syncBoard(spotId);
          return true;
        }
        return applyMeetingWhiteboardPacket(packet, {
          spots: meetingSpots,
          self,
          others,
          blockedPeers,
          quietMode,
          meetingWhiteboards,
          pendingWhiteboardSyncs,
          showToast: packetShowToast,
          announcer: packetAnnouncer,
          onWhiteboardUpdated: (board, spot, action, meta) => {
            const packetPageId =
              (typeof meta?.packet?.pageId === 'string' && meta.packet.pageId.trim()) ||
              board.activePageId;
            const historyKey = getBoardHistoryKey(spot.id, packetPageId);
            if (action === 'stroke' && typeof meta?.packet?.clientStrokeId === 'string') {
              const list = pendingBoardStrokes.get(spot.id);
              if (list) {
                const idx = list.findIndex(
                  (entry) => entry.clientStrokeId === meta.packet.clientStrokeId,
                );
                if (idx !== -1) list.splice(idx, 1);
                if (list.length === 0) pendingBoardStrokes.delete(spot.id);
              }
            }
            if (action === 'sync') {
              pendingBoardStrokes.delete(spot.id);
              boardSyncFeedback.delete(spot.id);
            } else if (action === 'clear' || action === 'page_delete') {
              const list = pendingBoardStrokes.get(spot.id);
              if (list) {
                const remaining = list.filter(
                  (entry) => entry.pageId && entry.pageId !== packetPageId,
                );
                if (remaining.length > 0) {
                  pendingBoardStrokes.set(spot.id, remaining);
                } else {
                  pendingBoardStrokes.delete(spot.id);
                }
              }
              boardSyncFeedback.delete(spot.id);
            } else if (meta?.isSelfActor) {
              boardSyncFeedback.delete(spot.id);
            }
            if (action === 'clear') {
              boardHistoryState.set(historyKey, { canUndo: false, canRedo: false });
              if (getActiveBoardPageId(spot.id) === packetPageId) {
                selectedBoardItemId = null;
                editingBoardItemId = null;
              }
            } else if (action === 'page_delete') {
              boardHistoryState.delete(historyKey);
              if (renamingBoardPageId === packetPageId) {
                renamingBoardPageId = null;
              }
              const currentLocal = localBoardPageIds.get(spot.id);
              if (
                !currentLocal ||
                currentLocal === packetPageId ||
                !board.pages?.some((page) => page.id === currentLocal)
              ) {
                localBoardPageIds.set(spot.id, board.activePageId);
              }
            } else if (action === 'page_add') {
              if (meta?.isSelfActor || isSlideLockedByOther(spot.id)) {
                localBoardPageIds.set(spot.id, board.activePageId);
                selectedBoardItemId = null;
                editingBoardItemId = null;
              }
            } else if (action === 'page_select') {
              if (
                meta?.isSelfActor ||
                (isSlideLockedByOther(spot.id) &&
                  (boardFollowSpots.has(spot.id) || !localBoardPageIds.has(spot.id)))
              ) {
                localBoardPageIds.set(spot.id, board.activePageId);
                selectedBoardItemId = null;
                editingBoardItemId = null;
              }
            } else if (action === 'sync') {
              const currentLocal = localBoardPageIds.get(spot.id);
              if (
                isSlideLockedByOther(spot.id) ||
                !currentLocal ||
                !board.pages?.some((page) => page.id === currentLocal)
              ) {
                localBoardPageIds.set(spot.id, board.activePageId);
              }
            } else if (meta?.isSelfActor && action !== 'page_rename') {
              const prev = boardHistoryState.get(historyKey) ?? { canUndo: false, canRedo: false };
              const nextCanUndo =
                typeof meta.packet?.actorCanUndo === 'boolean'
                  ? meta.packet.actorCanUndo
                  : action === 'undo'
                    ? prev.canUndo
                    : true;
              const nextCanRedo =
                typeof meta.packet?.actorCanRedo === 'boolean'
                  ? meta.packet.actorCanRedo
                  : action === 'undo'
                    ? true
                    : false;
              boardHistoryState.set(historyKey, { canUndo: nextCanUndo, canRedo: nextCanRedo });
              if (
                action === 'item_add' &&
                pendingSelectNextAddedItem &&
                pendingSelectNextAddedItem.spotId === spot.id &&
                (!pendingSelectNextAddedItem.pageId ||
                  pendingSelectNextAddedItem.pageId === packetPageId) &&
                meta.packet?.item?.id
              ) {
                selectedBoardItemId = meta.packet.item.id;
                editingBoardItemId = pendingSelectNextAddedItem.editText
                  ? meta.packet.item.id
                  : null;
                pendingSelectNextAddedItem = null;
              }
            }
            const activePage = getActiveBoardPage(spot.id);
            if (
              selectedBoardItemId &&
              !activePage.items?.some((entry) => entry.id === selectedBoardItemId)
            ) {
              selectedBoardItemId = null;
              editingBoardItemId = null;
            }
            controller.syncBoard(spot.id);
          },
          onWhiteboardViewportSync: (spot, viewport, meta) => {
            if (meta?.isSelfActor) return;
            const presenterLock = getMeetingPresenter(spot.id);
            if (!presenterLock || !meta?.actorId || presenterLock.presenterId !== meta.actorId) {
              return;
            }
            boardPresenterViewports.set(spot.id, {
              viewport,
              actorId: meta.actorId,
              actorName: meta.actorName || presenterLock.presenterName || '',
            });
            if (boardFollowSpots.has(spot.id)) {
              if (viewport.pageId) {
                const board = getMeetingWhiteboard(spot.id);
                if (board.pages?.some((page) => page.id === viewport.pageId)) {
                  localBoardPageIds.set(spot.id, viewport.pageId);
                }
              }
              animateBoardCameraTo(spot.id, viewport);
            }
            controller.syncBoard(spot.id);
          },
          onWhiteboardCursor: (spot, cursorEvent) => {
            if (!spot || !cursorEvent?.actorId) return;
            let spotMap = boardRemoteCursors.get(spot.id);
            if (cursorEvent.action === 'cursor_hide') {
              if (!spotMap?.delete(cursorEvent.actorId)) return;
              if (spotMap.size === 0) {
                boardRemoteCursors.delete(spot.id);
                if (!hasAnyRemoteBoardCursors()) {
                  stopBoardCursorExpiryTimer();
                }
              }
              controller.syncBoardCursors(spot.id);
              return;
            }
            if (!spotMap) {
              spotMap = new Map();
              boardRemoteCursors.set(spot.id, spotMap);
            }
            spotMap.set(cursorEvent.actorId, {
              actorId: cursorEvent.actorId,
              actorName: cursorEvent.actorName || '',
              x: cursorEvent.x,
              y: cursorEvent.y,
              pageId: cursorEvent.pageId,
              updatedAt: nowFn(),
            });
            ensureBoardCursorExpiryTimer();
            controller.syncBoardCursors(spot.id);
          },
          t: translate,
        });
      case 'meeting_pointer': {
        const activeZoneId = getActiveZone()?.id ?? null;
        if (!activeZoneId || packet.spotId !== activeZoneId) {
          return false;
        }
        return applyMeetingPointerPacket(packet, {
          spots: meetingSpots,
          self,
          blockedPeers,
          meetingPointers,
          nowFn: Number.isFinite(receivedAt) ? () => receivedAt : nowFn,
          announcer: packetAnnouncer,
          onPointerUpdated: (pointer, spot) => {
            if (pointer) {
              schedulePointerStaleTimeout(spot.id);
            } else {
              clearPointerStaleTimer(spot.id);
            }
            controller.syncPointer(spot.id);
          },
          t: translate,
        });
      }
      case 'meeting_screen': {
        const isSelfStart = Boolean(
          packet.action === 'start' && self?.id && packet.screen?.presenterId === self.id,
        );
        const shouldSuppressStateAnnounce =
          packet.action === 'stop' || (packet.action === 'start' && !isSelfStart);
        let handled = false;
        if (shouldSuppressStateAnnounce) {
          suppressScreenStateAnnounce = true;
        }
        try {
          handled = screenShare.handleScreenPacket(packet);
        } finally {
          if (shouldSuppressStateAnnounce) {
            suppressScreenStateAnnounce = false;
          }
        }
        const activeZoneId = getActiveZone()?.id ?? null;
        if (packet.action === 'start' && packet.spotId === activeZoneId) {
          const presenterId = packet.screen?.presenterId ?? null;
          const presenterName =
            packet.screen?.presenterName || translate('meeting.presenterFallback');
          const isSelfPresenter = Boolean(self?.id && presenterId === self.id);
          controller.syncScreen(packet.spotId, { autoExpand: true, announce: false });
          if (
            !isSelfPresenter &&
            allowFeedback &&
            !quietMode &&
            !blockedPeers?.has?.(presenterId)
          ) {
            packetShowToast?.(
              translate('toast.meetingTitle'),
              translate('meeting.screenStartedToast', { name: presenterName }),
              { announce: false },
            );
            packetAnnouncer?.announcePolite?.(
              translate('meeting.screenStartedAnnounce', { name: presenterName }),
              { dedupeKey: MEETING_SCREEN_ANNOUNCE_KEY, forceRepeat: true },
            );
          }
        } else if (packet.action === 'stop' && packet.spotId === activeZoneId) {
          clearScreenAnnotations({ resetMode: true, emitHide: false });
          controller.syncScreen(packet.spotId, { announce: false });
          if (allowFeedback && !quietMode) {
            const isSelfStop = Boolean(
              self?.id && packet.actorId === self.id && packet.reason !== 'host_stopped',
            );
            const detail =
              packet.reason === 'host_stopped'
                ? translate('meeting.screenHostStoppedToast')
                : packet.actorName
                  ? translate('meeting.screenStoppedToast', { name: packet.actorName })
                  : translate('meeting.screenStoppedAnnounce');
            packetShowToast?.(translate('toast.meetingTitle'), detail, { announce: false });
            if (!isSelfStop) {
              packetAnnouncer?.announcePolite?.(translate('meeting.screenStoppedAnnounce'), {
                dedupeKey: MEETING_SCREEN_ANNOUNCE_KEY,
                forceRepeat: true,
              });
            }
          }
        } else if (
          packet.action === 'error' &&
          (!packet.spotId || packet.spotId === activeZoneId)
        ) {
          controller.syncScreen(packet.spotId || activeZoneId);
          if (packet.reason === 'share_limit' && allowFeedback && !quietMode) {
            packetShowToast?.(
              translate('toast.meetingTitle'),
              translate('meeting.screenShareLimitToast', {
                max: packet.maxSharers ?? MEETING_SCREEN_MAX_SHARERS,
              }),
              { announce: true },
            );
          }
        } else {
          if (packet.action === 'stop') {
            clearScreenAnnotations({ resetMode: true, emitHide: false });
          }
          controller.syncScreen(packet.spotId, { announce: false });
        }
        return handled;
      }
      case 'meeting_screen_signal':
        return screenShare.handleSignalPacket(packet);
      case 'meeting_screen_annotation': {
        const active = getActiveScreenSession();
        if (!active || packet.spotId !== active.spotId || packet.sessionId !== active.sessionId) {
          return false;
        }
        const authorId = typeof packet.authorId === 'string' ? packet.authorId : '';
        if (!authorId || blockedPeers?.has?.(authorId)) return false;
        const validated = validateMeetingScreenAnnotation(packet);
        if (!validated.ok) return false;
        const now = Number.isFinite(receivedAt) ? receivedAt : nowFn();
        const authorName = resolveMeetingActorName(packet.authorName, authorId, others, self);
        if (validated.action === 'pointer') {
          screenAnnotationStore.setPointer({
            authorId,
            authorName,
            x: validated.x,
            y: validated.y,
            color: validated.color,
            now,
          });
        } else if (validated.action === 'pointer_hide') {
          screenAnnotationStore.hidePointer(authorId);
        } else if (validated.action === 'stroke') {
          screenAnnotationStore.addStrokeSegment({
            id: validated.strokeId,
            authorId,
            authorName,
            stroke: validated.stroke,
            final: validated.final,
            now,
          });
        }
        renderScreenAnnotationsFrame(now);
        return true;
      }
      default:
        return false;
    }
  }

  function replayBufferedState({ welcomeSnapshot = null, packets = [] } = {}) {
    const buffer = createMeetingPacketBuffer();
    if (welcomeSnapshot) {
      buffer.setWelcomeSnapshot(welcomeSnapshot, welcomeSnapshot.receivedAt);
    }
    for (const entry of packets) {
      buffer.enqueue(entry.packet, {
        allowFeedback: Boolean(entry.allowFeedback),
        receivedAt: entry.receivedAt,
      });
    }
    const coalesced = buffer.drain();
    if (coalesced.welcomeSnapshot) {
      hydrateWelcomeSnapshot(coalesced.welcomeSnapshot);
    }
    for (const entry of coalesced.packets) {
      applyPacket(entry.packet, {
        allowFeedback: Boolean(entry.allowFeedback),
        receivedAt: entry.receivedAt,
      });
    }
    const zone = getActiveZone();
    if (zone) {
      controller.setActiveZone(zone);
    }
  }

  function handleLocalSlideStep(spotId, slide) {
    if (!slide) return;
    if (spotId) {
      cancelPendingPointerRender();
      meetingPointers.delete(spotId);
      clearPointerStaleTimer(spotId);
      controller.syncPointer(spotId);
    }
    controller.syncSlide(spotId, slide);
    announcer?.announcePolite?.(formatMeetingSlideAnnouncement(slide, { t: translate }), {
      dedupeKey: MEETING_SLIDE_ANNOUNCE_KEY,
      forceRepeat: true,
    });
  }

  function reset() {
    cancelActivePdfImport({ announce: false, restoreFocus: false });
    cancelNotesAutoSave();
    cancelPendingPointerRender();
    clearAllPointerStaleTimers();
    cancelBoardFollowAnimation();
    cancelBoardCameraFrame();
    cancelPendingViewportSync();
    cancelPendingBoardCursorEmit();
    stopBoardCursorExpiryTimer();
    boardRemoteCursors.clear();
    activeLocalBoardCursorSpotId = null;
    lastBoardCursorSentAt = -Infinity;
    clearScreenAnnotations({ resetMode: true, emitHide: false });
    invalidateScreenStageSizeCache();
    screenShare.reset();
    clearBoardPanState();
    clearActiveBoardStroke();
    releaseSlidePointerCapture();
    localPointerEnabled = false;
    lastPointerSentAt = -Infinity;
    lastLocalPointerStaleResetAt = -Infinity;
    lastViewportSyncSentAt = -Infinity;
    boardCanvasFocused = false;
    slidePointerSurface?.reset?.();
    screenPointerSurface?.reset?.();
    boardKeyboardSurface?.reset?.();
    boardMinimapKeyboardSurface?.reset?.();
    meetingPresenters.clear();
    meetingZoneLocks.clear();
    incomingZoneKnocks.clear();
    outgoingZoneKnocks.clear();
    meetingPolls.clear();
    meetingTimers.clear();
    meetingWatches.clear();
    if (watchTickTimer !== null) {
      clearIntervalFn(watchTickTimer);
      watchTickTimer = null;
    }
    watchPlayer.syncToState(createIdleMeetingWatch());
    meetingNotes.clear();
    meetingWhiteboards.clear();
    pendingWhiteboardSyncs.clear();
    pendingBoardStrokes.clear();
    boardSyncFeedback.clear();
    boardHistoryState.clear();
    localBoardPageIds.clear();
    boardCameras.clear();
    boardFollowSpots.clear();
    boardPresenterViewports.clear();
    activeBoardTouchPoints.clear();
    lastBoardPinchState = null;
    activeBoardPan = null;
    activeBoardMinimapDrag = null;
    boardSpacePanHeld = false;
    selectedBoardItemId = null;
    editingBoardItemId = null;
    renamingBoardPageId = null;
    pendingSelectNextAddedItem = null;
    activeBoardArrow = null;
    meetingPointers.clear();
    notesDrafts.clear();
    controller.reset();
    renderZoneLockUI(null);
  }

  return {
    controller,
    getSlideBodyEl: () => slideBodyEl,
    getScreenBodyEl: () => screenBodyEl,
    getWatchBodyEl: () => watchBodyEl,
    getTimerBodyEl: () => timerBodyEl,
    getPollBodyEl: () => pollBodyEl,
    getBoardBodyEl: () => boardBodyEl,
    getWhiteboardCamera: getBoardCamera,
    setWhiteboardCamera: setBoardCamera,
    isSlideLockedByOther,
    isZoneLocked,
    isZoneLockedForSelf,
    getZoneLock: getMeetingZoneLock,
    handleSelfAfk: () => {
      screenShare.stopShare({ emitStop: true });
    },
    handlePeerBlocked: (peerId) => {
      const screenState = screenShare.getState();
      const wasViewingBlockedPeer = Boolean(
        peerId && screenState.role === 'viewer' && screenState.presenterId === peerId,
      );
      const tornDown = screenShare.handlePeerBlocked(peerId);
      if (wasViewingBlockedPeer && tornDown) {
        announcer?.announcePolite?.(translate('meeting.screenStoppedAnnounce'), {
          dedupeKey: MEETING_SCREEN_ANNOUNCE_KEY,
          forceRepeat: true,
        });
      }
      if (peerId) {
        if (screenAnnotationStore.removeAuthor(peerId)) {
          renderScreenAnnotationsFrame(nowFn());
        }
        let boardCursorRemoved = false;
        for (const [spotId, spotMap] of boardRemoteCursors.entries()) {
          if (spotMap.delete(peerId)) {
            boardCursorRemoved = true;
            if (spotMap.size === 0) boardRemoteCursors.delete(spotId);
          }
        }
        if (boardCursorRemoved) {
          if (!hasAnyRemoteBoardCursors()) stopBoardCursorExpiryTimer();
          controller.syncBoardCursors();
        }
        for (const [spotId, spotMap] of incomingZoneKnocks.entries()) {
          for (const [knockId, knock] of [...spotMap.entries()]) {
            if (knock.requesterId === peerId) spotMap.delete(knockId);
          }
          if (spotMap.size === 0) incomingZoneKnocks.delete(spotId);
        }
        renderZoneLockUI();
      }
    },
    setActiveZone: (zone) => {
      const prevZoneId = controller.getActiveZone()?.id ?? null;
      const nextZoneId = zone?.id ?? null;
      if (prevZoneId !== nextZoneId) {
        cancelActivePdfImport({ announce: false, restoreFocus: false });
        renamingBoardPageId = null;
        cancelBoardCameraFrame();
        clearBoardPanState();
        if (prevZoneId) {
          flushNotesDraftForZone(prevZoneId);
          clearScreenAnnotations({ resetMode: true, emitHide: false });
          screenShare.handleZoneExit(prevZoneId);
          if (localPointerEnabled) {
            disableLocalPointer({ emitHide: true, spotId: prevZoneId });
          }
          emitLocalBoardCursorHide(prevZoneId);
          if (activeBoardStroke?.spotId === prevZoneId) {
            clearActiveBoardStroke();
          }
        } else {
          cancelNotesAutoSave();
        }
      }
      controller.setActiveZone(zone);
      renderZoneLockUI(zone);
    },
    syncPresenter: (spotId) => controller.syncPresenter(spotId),
    hydrateWelcomeSnapshot,
    applyPacket,
    replayBufferedState,
    handleLocalSlideStep,
    triggerSlideAction: (spotId, action) => triggerMeetingSlideAction(spotId, action),
    refreshLocale: () => {
      controller.refreshLocale();
      renderZoneLockUI();
    },
    collapsePanels: (options) => {
      renamingBoardPageId = null;
      cancelBoardCameraFrame();
      clearBoardPanState();
      clearActiveBoardStroke();
      clearScreenAnnotations({ resetMode: true, emitHide: true });
      if (localPointerEnabled) disableLocalPointer({ emitHide: true });
      emitLocalBoardCursorHide();
      controller.collapsePanels(options);
    },
    clearSlideImageCache: () => controller.clearSlideImageCache?.(),
    handleEscape: () => controller.handleEscape(),
    reset,
  };
}

export function createMeetingPacketBuffer({ maxPacketsPerSpot = 24 } = {}) {
  let welcomeSnapshot = null;
  const queuedPackets = [];

  function setWelcomeSnapshot(snapshot, receivedAt = Date.now()) {
    welcomeSnapshot = snapshot
      ? {
          meetingPresenters: snapshot.meetingPresenters ?? null,
          meetingZoneLocks: snapshot.meetingZoneLocks ?? null,
          meetingPolls: snapshot.meetingPolls ?? null,
          meetingTimers: snapshot.meetingTimers ?? null,
          meetingWatches: snapshot.meetingWatches ?? null,
          meetingNotes: snapshot.meetingNotes ?? null,
          meetingWhiteboards: snapshot.meetingWhiteboards ?? null,
          meetingScreens: snapshot.meetingScreens ?? null,
          serverNow: snapshot.serverNow ?? null,
          receivedAt,
        }
      : null;
    queuedPackets.length = 0;
  }

  function enqueue(packet, { receivedAt = Date.now(), allowFeedback = false } = {}) {
    if (!packet || typeof packet !== 'object') return false;
    if (
      packet.type === 'meeting_whiteboard' &&
      (packet.action === 'cursor_move' || packet.action === 'cursor_hide')
    ) {
      return false;
    }
    const spotId =
      typeof packet.spotId === 'string' && packet.spotId ? packet.spotId : '__unknown__';
    if (packet.type === 'meeting_notes' || packet.type === 'meeting_pointer') {
      for (let i = queuedPackets.length - 1; i >= 0; i -= 1) {
        if (queuedPackets[i].spotId === spotId && queuedPackets[i].packet?.type === packet.type) {
          queuedPackets.splice(i, 1);
        }
      }
    } else if (packet.type === 'meeting_whiteboard' && packet.action === 'sync') {
      const incomingRevision = Number.isInteger(packet.revision) ? packet.revision : null;
      const isMultiChunk = Number.isInteger(packet.chunkCount) && packet.chunkCount > 1;
      const incomingChunkIndex =
        isMultiChunk && Number.isInteger(packet.chunkIndex) ? packet.chunkIndex : null;
      if (incomingRevision !== null) {
        for (let i = 0; i < queuedPackets.length; i += 1) {
          const existing = queuedPackets[i];
          if (
            existing.spotId === spotId &&
            existing.packet?.type === 'meeting_whiteboard' &&
            existing.packet?.action === 'sync' &&
            Number.isInteger(existing.packet.revision) &&
            existing.packet.revision > incomingRevision
          ) {
            return false;
          }
        }
      }
      for (let i = queuedPackets.length - 1; i >= 0; i -= 1) {
        const existing = queuedPackets[i];
        if (existing.spotId !== spotId || existing.packet?.type !== 'meeting_whiteboard') continue;
        if (
          isMultiChunk &&
          existing.packet.action === 'sync' &&
          existing.packet.revision === incomingRevision &&
          existing.packet.chunkCount === packet.chunkCount &&
          existing.packet.chunkIndex !== incomingChunkIndex
        ) {
          continue;
        }
        queuedPackets.splice(i, 1);
      }
    }
    let spotCount = 0;
    let oldestIndex = -1;
    for (let i = 0; i < queuedPackets.length; i += 1) {
      if (queuedPackets[i].spotId === spotId) {
        if (oldestIndex === -1) oldestIndex = i;
        spotCount += 1;
      }
    }
    if (spotCount >= maxPacketsPerSpot && oldestIndex !== -1) {
      queuedPackets.splice(oldestIndex, 1);
    }
    queuedPackets.push({ spotId, packet, receivedAt, allowFeedback: Boolean(allowFeedback) });
    return true;
  }

  function getBufferedPresenterId(spotId) {
    if (!spotId) return null;
    for (let i = queuedPackets.length - 1; i >= 0; i -= 1) {
      const entry = queuedPackets[i];
      if (entry.packet?.type === 'meeting_presenter' && entry.spotId === spotId) {
        return typeof entry.packet.presenterId === 'string' && entry.packet.presenterId
          ? entry.packet.presenterId
          : null;
      }
    }
    const raw = welcomeSnapshot?.meetingPresenters?.[spotId];
    return typeof raw?.presenterId === 'string' && raw.presenterId ? raw.presenterId : null;
  }

  function clear() {
    welcomeSnapshot = null;
    queuedPackets.length = 0;
  }

  function drain() {
    const drained = {
      welcomeSnapshot,
      packets: queuedPackets.splice(0, queuedPackets.length),
    };
    welcomeSnapshot = null;
    return drained;
  }

  return {
    setWelcomeSnapshot,
    enqueue,
    getBufferedPresenterId,
    clear,
    drain,
    hasPending: () => Boolean(welcomeSnapshot || queuedPackets.length > 0),
    size: () => queuedPackets.length,
  };
}
