import {
  MEETING_SCREEN_ANNOTATION_DEFAULT_POINTER_COLOR,
  MEETING_SCREEN_ANNOTATION_DEFAULT_STROKE_COLOR,
  MEETING_SCREEN_ANNOTATION_MAX_POINTS_PER_STROKE,
  MEETING_SCREEN_ANNOTATION_MAX_STROKE_LIFETIME_MS,
  MEETING_SCREEN_ANNOTATION_MAX_STROKES_PER_AUTHOR,
  MEETING_SCREEN_ANNOTATION_POINTER_IDLE_MS,
  MEETING_SCREEN_ANNOTATION_STROKE_FADE_MS,
  MEETING_WHITEBOARD_DEFAULT_PEN_WIDTH,
} from '../shared/meeting.js';

const MAX_ACTIVE_STROKES = 120;
const ORPHAN_STROKE_MULTIPLIER = 3;

export const MEETING_SCREEN_ZOOM_MIN = 1;
export const MEETING_SCREEN_ZOOM_MAX = 4;
export const MEETING_SCREEN_ZOOM_STEP = 0.25;
export const MEETING_SCREEN_ZOOM_DOUBLE_CLICK = 2;
export const MEETING_SCREEN_DEFAULT_VIEWPORT = Object.freeze({
  zoom: MEETING_SCREEN_ZOOM_MIN,
  panX: 0,
  panY: 0,
});

function roundViewportNumber(value, scale = 1000) {
  const rounded = Math.round(value * scale) / scale;
  return Object.is(rounded, -0) ? 0 : rounded;
}

function computeBaseVideoContentRect(stageWidth, stageHeight, videoWidth, videoHeight) {
  const safeStageW = Number.isFinite(stageWidth) && stageWidth > 0 ? stageWidth : 0;
  const safeStageH = Number.isFinite(stageHeight) && stageHeight > 0 ? stageHeight : 0;
  if (safeStageW <= 0 || safeStageH <= 0) {
    return { left: 0, top: 0, width: 0, height: 0 };
  }
  const safeVideoW = Number.isFinite(videoWidth) && videoWidth > 0 ? videoWidth : 0;
  const safeVideoH = Number.isFinite(videoHeight) && videoHeight > 0 ? videoHeight : 0;
  if (safeVideoW <= 0 || safeVideoH <= 0) {
    return { left: 0, top: 0, width: safeStageW, height: safeStageH };
  }
  const scale = Math.min(safeStageW / safeVideoW, safeStageH / safeVideoH);
  const width = safeVideoW * scale;
  const height = safeVideoH * scale;
  return {
    left: (safeStageW - width) / 2,
    top: (safeStageH - height) / 2,
    width,
    height,
  };
}

export function clampScreenViewport(viewport, stageWidth, stageHeight, videoWidth, videoHeight) {
  const rawZoom = Number(viewport?.zoom);
  const clampedZoom = Number.isFinite(rawZoom)
    ? Math.min(MEETING_SCREEN_ZOOM_MAX, Math.max(MEETING_SCREEN_ZOOM_MIN, rawZoom))
    : MEETING_SCREEN_ZOOM_MIN;
  const zoom = roundViewportNumber(clampedZoom, 1000);
  if (zoom <= MEETING_SCREEN_ZOOM_MIN) {
    return { zoom: MEETING_SCREEN_ZOOM_MIN, panX: 0, panY: 0 };
  }
  const safeStageW = Number.isFinite(stageWidth) && stageWidth > 0 ? stageWidth : 0;
  const safeStageH = Number.isFinite(stageHeight) && stageHeight > 0 ? stageHeight : 0;
  if (safeStageW <= 0 || safeStageH <= 0) {
    return { zoom, panX: 0, panY: 0 };
  }
  const baseRect = computeBaseVideoContentRect(safeStageW, safeStageH, videoWidth, videoHeight);
  const maxPanX = Math.max(0, (baseRect.width * zoom - safeStageW) / 2);
  const maxPanY = Math.max(0, (baseRect.height * zoom - safeStageH) / 2);
  const rawPanX = Number(viewport?.panX);
  const rawPanY = Number(viewport?.panY);
  const panX = Number.isFinite(rawPanX) ? Math.min(maxPanX, Math.max(-maxPanX, rawPanX)) : 0;
  const panY = Number.isFinite(rawPanY) ? Math.min(maxPanY, Math.max(-maxPanY, rawPanY)) : 0;
  return {
    zoom,
    panX: roundViewportNumber(panX, 100),
    panY: roundViewportNumber(panY, 100),
  };
}

export function computeAnchoredScreenViewport(
  viewport,
  nextZoom,
  anchorX,
  anchorY,
  stageWidth,
  stageHeight,
  videoWidth,
  videoHeight,
) {
  const safeStageW = Number.isFinite(stageWidth) && stageWidth > 0 ? stageWidth : 0;
  const safeStageH = Number.isFinite(stageHeight) && stageHeight > 0 ? stageHeight : 0;
  const current = clampScreenViewport(viewport, safeStageW, safeStageH, videoWidth, videoHeight);
  const targetZoom = Number.isFinite(Number(nextZoom))
    ? Math.min(MEETING_SCREEN_ZOOM_MAX, Math.max(MEETING_SCREEN_ZOOM_MIN, Number(nextZoom)))
    : current.zoom;
  if (targetZoom <= MEETING_SCREEN_ZOOM_MIN || safeStageW <= 0 || safeStageH <= 0) {
    return clampScreenViewport(
      { zoom: targetZoom, panX: 0, panY: 0 },
      safeStageW,
      safeStageH,
      videoWidth,
      videoHeight,
    );
  }
  const ax = Number.isFinite(anchorX) ? anchorX : safeStageW / 2;
  const ay = Number.isFinite(anchorY) ? anchorY : safeStageH / 2;
  const centerX = safeStageW / 2;
  const centerY = safeStageH / 2;
  const relX = (ax - centerX - current.panX) / current.zoom;
  const relY = (ay - centerY - current.panY) / current.zoom;
  const nextPanX = ax - centerX - relX * targetZoom;
  const nextPanY = ay - centerY - relY * targetZoom;
  return clampScreenViewport(
    { zoom: targetZoom, panX: nextPanX, panY: nextPanY },
    safeStageW,
    safeStageH,
    videoWidth,
    videoHeight,
  );
}

export function formatScreenVideoTransform(viewport) {
  const zoom = Number(viewport?.zoom);
  const panX = Number(viewport?.panX);
  const panY = Number(viewport?.panY);
  const safeZoom = Number.isFinite(zoom) ? zoom : MEETING_SCREEN_ZOOM_MIN;
  const safePanX = Number.isFinite(panX) ? panX : 0;
  const safePanY = Number.isFinite(panY) ? panY : 0;
  if (safeZoom <= MEETING_SCREEN_ZOOM_MIN && safePanX === 0 && safePanY === 0) {
    return '';
  }
  return `translate3d(${roundViewportNumber(safePanX, 100)}px, ${roundViewportNumber(safePanY, 100)}px, 0) scale(${roundViewportNumber(safeZoom, 1000)})`;
}

function resolveOverlayClipRect(contentRect, stageRect) {
  const left = Number.isFinite(contentRect?.left) ? contentRect.left : 0;
  const top = Number.isFinite(contentRect?.top) ? contentRect.top : 0;
  const width = Math.max(0, Number.isFinite(contentRect?.width) ? contentRect.width : 0);
  const height = Math.max(0, Number.isFinite(contentRect?.height) ? contentRect.height : 0);
  const stageW = Number(stageRect?.width);
  const stageH = Number(stageRect?.height);
  if (!Number.isFinite(stageW) || stageW <= 0 || !Number.isFinite(stageH) || stageH <= 0) {
    return { left, top, width, height };
  }
  const visLeft = Math.max(0, left);
  const visTop = Math.max(0, top);
  const visRight = Math.min(stageW, left + width);
  const visBottom = Math.min(stageH, top + height);
  return {
    left: visLeft,
    top: visTop,
    width: Math.max(0, visRight - visLeft),
    height: Math.max(0, visBottom - visTop),
  };
}

const COLOR_BADGE_THEMES = Object.freeze({
  '#3ce8c9': Object.freeze({ bg: '#2dd4bf', text: '#00201c', glow: 'rgba(87, 241, 219, 0.55)' }),
  '#fabc45': Object.freeze({ bg: '#ee9800', text: '#2a1700', glow: 'rgba(255, 185, 95, 0.72)' }),
  '#ffb4ab': Object.freeze({ bg: '#ffb4ab', text: '#4a070b', glow: 'rgba(255, 180, 171, 0.6)' }),
  '#e0e0fe': Object.freeze({ bg: '#c1def5', text: '#0b1e2e', glow: 'rgba(193, 222, 245, 0.55)' }),
});

export function getAnnotationBadgeTheme(color) {
  const key = typeof color === 'string' ? color.trim().toLowerCase() : '';
  return COLOR_BADGE_THEMES[key] ?? COLOR_BADGE_THEMES['#3ce8c9'];
}

export function computeVideoContentRect(
  stageWidth,
  stageHeight,
  videoWidth,
  videoHeight,
  viewport = null,
) {
  const baseRect = computeBaseVideoContentRect(stageWidth, stageHeight, videoWidth, videoHeight);
  if (baseRect.width <= 0 || baseRect.height <= 0 || !viewport) {
    return baseRect;
  }
  const clamped = clampScreenViewport(viewport, stageWidth, stageHeight, videoWidth, videoHeight);
  if (clamped.zoom <= MEETING_SCREEN_ZOOM_MIN && clamped.panX === 0 && clamped.panY === 0) {
    return baseRect;
  }
  const width = baseRect.width * clamped.zoom;
  const height = baseRect.height * clamped.zoom;
  return {
    left: (stageWidth - width) / 2 + clamped.panX,
    top: (stageHeight - height) / 2 + clamped.panY,
    width,
    height,
  };
}

export function clientPointToVideoNormalized(
  clientX,
  clientY,
  stageRect,
  videoWidth,
  videoHeight,
  { clamp = false, viewport = null } = {},
) {
  if (!stageRect || !Number.isFinite(clientX) || !Number.isFinite(clientY)) return null;
  const contentRect = computeVideoContentRect(
    stageRect.width,
    stageRect.height,
    videoWidth,
    videoHeight,
    viewport,
  );
  if (contentRect.width <= 0 || contentRect.height <= 0) return null;
  const rawX = (clientX - stageRect.left - contentRect.left) / contentRect.width;
  const rawY = (clientY - stageRect.top - contentRect.top) / contentRect.height;
  if (!Number.isFinite(rawX) || !Number.isFinite(rawY)) return null;
  if (!clamp && (rawX < 0 || rawX > 1 || rawY < 0 || rawY > 1)) {
    return null;
  }
  return {
    x: Math.round(Math.min(1, Math.max(0, rawX)) * 10_000) / 10_000,
    y: Math.round(Math.min(1, Math.max(0, rawY)) * 10_000) / 10_000,
  };
}

export function createScreenAnnotationStore({
  nowFn = () => Date.now(),
  fadeMs = MEETING_SCREEN_ANNOTATION_STROKE_FADE_MS,
  pointerIdleMs = MEETING_SCREEN_ANNOTATION_POINTER_IDLE_MS,
  maxStrokes = MAX_ACTIVE_STROKES,
  maxPointsPerStroke = MEETING_SCREEN_ANNOTATION_MAX_POINTS_PER_STROKE,
  maxStrokesPerAuthor = MEETING_SCREEN_ANNOTATION_MAX_STROKES_PER_AUTHOR,
  maxLifetimeMs = MEETING_SCREEN_ANNOTATION_MAX_STROKE_LIFETIME_MS,
} = {}) {
  const pointers = new Map();
  const strokes = [];
  let strokeVersion = 0;

  function setPointer({
    authorId,
    authorName = '',
    x,
    y,
    color = MEETING_SCREEN_ANNOTATION_DEFAULT_POINTER_COLOR,
    now = nowFn(),
  }) {
    if (typeof authorId !== 'string' || !authorId) return false;
    if (!Number.isFinite(x) || !Number.isFinite(y)) return false;
    pointers.set(authorId, {
      authorId,
      authorName: typeof authorName === 'string' ? authorName.trim() : '',
      x: Math.min(1, Math.max(0, x)),
      y: Math.min(1, Math.max(0, y)),
      color: color || MEETING_SCREEN_ANNOTATION_DEFAULT_POINTER_COLOR,
      updatedAt: now,
    });
    return true;
  }

  function hidePointer(authorId) {
    if (typeof authorId !== 'string' || !authorId) return false;
    return pointers.delete(authorId);
  }

  function addStrokeSegment({
    id = null,
    authorId,
    authorName = '',
    stroke,
    final = true,
    now = nowFn(),
  }) {
    if (typeof authorId !== 'string' || !authorId || !stroke || !Array.isArray(stroke.points)) {
      return false;
    }
    if (stroke.points.length === 0) return false;
    const cleanName = typeof authorName === 'string' ? authorName.trim() : '';
    let existing = null;
    if (typeof id === 'string' && id) {
      for (let i = strokes.length - 1; i >= 0; i -= 1) {
        const entry = strokes[i];
        if (entry.id === id && entry.authorId === authorId) {
          existing = entry;
          break;
        }
      }
    }
    if (existing) {
      if (existing.completedAt !== null) {
        return false;
      }
      const targetPoints = existing.points;
      for (const pt of stroke.points) {
        if (targetPoints.length >= maxPointsPerStroke) break;
        const last = targetPoints[targetPoints.length - 1];
        if (last && last[0] === pt[0] && last[1] === pt[1]) continue;
        targetPoints.push([pt[0], pt[1]]);
      }
      if (cleanName) existing.authorName = cleanName;
      existing.updatedAt = now;
      if (final || targetPoints.length >= maxPointsPerStroke) {
        existing.completedAt = now;
      }
      strokeVersion += 1;
      return true;
    }

    const initialPoints = [];
    for (const pt of stroke.points) {
      if (initialPoints.length >= maxPointsPerStroke) break;
      const last = initialPoints[initialPoints.length - 1];
      if (last && last[0] === pt[0] && last[1] === pt[1]) continue;
      initialPoints.push([pt[0], pt[1]]);
    }
    if (initialPoints.length === 0) return false;

    if (maxStrokesPerAuthor > 0) {
      let authorCount = 0;
      for (const entry of strokes) {
        if (entry.authorId === authorId) authorCount += 1;
      }
      while (authorCount >= maxStrokesPerAuthor) {
        const oldestIndex = strokes.findIndex((entry) => entry.authorId === authorId);
        if (oldestIndex === -1) break;
        strokes.splice(oldestIndex, 1);
        authorCount -= 1;
      }
    }

    strokes.push({
      id: typeof id === 'string' && id ? id : `${authorId}-${now}-${strokes.length}`,
      authorId,
      authorName: cleanName,
      color: stroke.color || MEETING_SCREEN_ANNOTATION_DEFAULT_STROKE_COLOR,
      width: Number.isFinite(stroke.width) ? stroke.width : MEETING_WHITEBOARD_DEFAULT_PEN_WIDTH,
      points: initialPoints,
      createdAt: now,
      updatedAt: now,
      completedAt: final || initialPoints.length >= maxPointsPerStroke ? now : null,
    });
    if (strokes.length > maxStrokes) {
      strokes.splice(0, strokes.length - maxStrokes);
    }
    strokeVersion += 1;
    return true;
  }

  function getStrokeAlpha(stroke, now = nowFn()) {
    if (!stroke || stroke.completedAt === null || stroke.completedAt === undefined) return 1;
    const elapsed = Math.max(0, now - stroke.completedAt);
    if (elapsed >= fadeMs) return 0;
    return Math.max(0, Math.min(1, 1 - elapsed / fadeMs));
  }

  function prune(now = nowFn()) {
    let changed = false;
    let strokesChanged = false;
    let minRemaining = Infinity;
    const activePointers = [];
    for (const [authorId, pointer] of pointers.entries()) {
      const remaining = pointer.updatedAt + pointerIdleMs - now;
      if (remaining <= 0) {
        pointers.delete(authorId);
        changed = true;
      } else {
        activePointers.push(pointer);
        if (remaining < minRemaining) minRemaining = remaining;
      }
    }
    const orphanCutoff = fadeMs * ORPHAN_STROKE_MULTIPLIER;
    let hasFadingStrokes = false;
    for (let i = strokes.length - 1; i >= 0; i -= 1) {
      const entry = strokes[i];
      const isCompleted = entry.completedAt !== null && entry.completedAt !== undefined;
      if (isCompleted) {
        const remaining = entry.completedAt + fadeMs - now;
        if (remaining <= 0) {
          strokes.splice(i, 1);
          changed = true;
          strokesChanged = true;
        } else {
          hasFadingStrokes = true;
          if (remaining < minRemaining) minRemaining = remaining;
        }
      } else {
        const orphanRemaining = entry.updatedAt + orphanCutoff - now;
        const lifetimeRemaining = entry.createdAt + maxLifetimeMs - now;
        const remaining = Math.min(orphanRemaining, lifetimeRemaining);
        if (remaining <= 0) {
          strokes.splice(i, 1);
          changed = true;
          strokesChanged = true;
        } else if (remaining < minRemaining) {
          minRemaining = remaining;
        }
      }
    }
    if (strokesChanged) {
      strokeVersion += 1;
    }
    const hasActive = activePointers.length > 0 || strokes.length > 0;
    return {
      changed,
      hasActive,
      hasFadingStrokes,
      nextExpiryMs:
        hasActive && Number.isFinite(minRemaining) ? Math.max(1, Math.ceil(minRemaining)) : null,
      pointers: activePointers,
      strokes,
      strokeVersion,
    };
  }

  function removeAuthor(authorId) {
    if (typeof authorId !== 'string' || !authorId) return false;
    let changed = pointers.delete(authorId);
    let strokesChanged = false;
    for (let i = strokes.length - 1; i >= 0; i -= 1) {
      if (strokes[i].authorId === authorId) {
        strokes.splice(i, 1);
        changed = true;
        strokesChanged = true;
      }
    }
    if (strokesChanged) {
      strokeVersion += 1;
    }
    return changed;
  }

  function clear() {
    const hadStrokes = strokes.length > 0;
    const hadAny = pointers.size > 0 || hadStrokes;
    pointers.clear();
    strokes.length = 0;
    if (hadStrokes) {
      strokeVersion += 1;
    }
    return hadAny;
  }

  function getPointers(now = nowFn()) {
    prune(now);
    return [...pointers.values()];
  }

  function getStrokes(now = nowFn()) {
    prune(now);
    return strokes;
  }

  function hasActive() {
    return pointers.size > 0 || strokes.length > 0;
  }

  return {
    setPointer,
    hidePointer,
    addStrokeSegment,
    getStrokeAlpha,
    prune,
    removeAuthor,
    clear,
    getPointers,
    getStrokes,
    hasActive,
  };
}

export function applyOverlayContentRect(el, contentRect) {
  if (!el?.style || !contentRect) return;
  const left = `${Math.round(contentRect.left * 100) / 100}px`;
  const top = `${Math.round(contentRect.top * 100) / 100}px`;
  const width = `${Math.round(contentRect.width * 100) / 100}px`;
  const height = `${Math.round(contentRect.height * 100) / 100}px`;
  if (el.style.left !== left) el.style.left = left;
  if (el.style.top !== top) el.style.top = top;
  if (el.style.width !== width) el.style.width = width;
  if (el.style.height !== height) el.style.height = height;
}

function drawRoundedRectPath(ctx, x, y, w, h, r) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

const canvasRenderState = new WeakMap();
const pointerCursorMeta = new WeakMap();

function buildStaticStrokeFingerprint(strokes) {
  if (!Array.isArray(strokes) || strokes.length === 0) return '';
  let sig = `${strokes.length}`;
  for (let i = 0; i < strokes.length; i += 1) {
    const s = strokes[i];
    const len = s?.points?.length ?? 0;
    const lastPt = len > 0 ? s.points[len - 1] : null;
    sig += `|${s?.id ?? ''}:${len}:${s?.updatedAt ?? ''}:${s?.color ?? ''}:${s?.width ?? ''}:${s?.authorName ?? ''}:${lastPt ? `${lastPt[0]},${lastPt[1]}` : ''}`;
  }
  return sig;
}

export function renderScreenAnnotationCanvas(
  canvas,
  strokes,
  contentRect,
  now,
  {
    fadeMs = MEETING_SCREEN_ANNOTATION_STROKE_FADE_MS,
    dpr = typeof window !== 'undefined' && Number.isFinite(window.devicePixelRatio)
      ? Math.min(2, Math.max(1, window.devicePixelRatio))
      : 1,
    dirty,
    strokeVersion = null,
    stageRect = null,
  } = {},
) {
  if (!canvas) return;
  const overlayRect = resolveOverlayClipRect(contentRect, stageRect);
  applyOverlayContentRect(canvas, overlayRect);
  const left = Math.round(overlayRect.left * 100) / 100;
  const top = Math.round(overlayRect.top * 100) / 100;
  const cssW = Math.max(0, Math.round(overlayRect.width));
  const cssH = Math.max(0, Math.round(overlayRect.height));
  const contentLeft = Math.round((contentRect?.left ?? 0) * 100) / 100;
  const contentTop = Math.round((contentRect?.top ?? 0) * 100) / 100;
  const contentW = Math.max(0, Number.isFinite(contentRect?.width) ? contentRect.width : 0);
  const contentH = Math.max(0, Number.isFinite(contentRect?.height) ? contentRect.height : 0);
  const contentWRound = Math.round(contentW * 100) / 100;
  const contentHRound = Math.round(contentH * 100) / 100;
  const offsetX = (contentRect?.left ?? 0) - overlayRect.left;
  const offsetY = (contentRect?.top ?? 0) - overlayRect.top;
  const targetW = Math.max(1, Math.round(cssW * dpr));
  const targetH = Math.max(1, Math.round(cssH * dpr));
  const strokeList = Array.isArray(strokes) ? strokes : [];
  const isEmpty =
    cssW <= 0 || cssH <= 0 || contentW <= 0 || contentH <= 0 || strokeList.length === 0;
  let hasFading = false;
  if (!isEmpty) {
    for (let i = 0; i < strokeList.length; i += 1) {
      const s = strokeList[i];
      if (s && s.completedAt !== null && s.completedAt !== undefined) {
        hasFading = true;
        break;
      }
    }
  }
  const prev = canvasRenderState.get(canvas);
  const geometryMatches =
    Boolean(prev) &&
    prev.left === left &&
    prev.top === top &&
    prev.cssW === cssW &&
    prev.cssH === cssH &&
    prev.contentLeft === contentLeft &&
    prev.contentTop === contentTop &&
    prev.contentW === contentWRound &&
    prev.contentH === contentHRound &&
    prev.dpr === dpr &&
    canvas.width === targetW &&
    canvas.height === targetH;

  let nextFingerprint = null;
  if (dirty !== true && geometryMatches && !hasFading) {
    if (isEmpty && prev.isEmpty) {
      return;
    }
    if (!isEmpty && !prev.isEmpty) {
      if (dirty === false) {
        return;
      }
      if (strokeVersion !== null && prev.strokeVersion === strokeVersion) {
        return;
      }
      if (strokeVersion === null) {
        nextFingerprint = buildStaticStrokeFingerprint(strokeList);
        if (prev.strokeFingerprint === nextFingerprint) {
          return;
        }
      }
    }
  }

  if (canvas.width !== targetW) canvas.width = targetW;
  if (canvas.height !== targetH) canvas.height = targetH;
  const ctx = canvas.getContext?.('2d');
  if (!ctx) return;
  ctx.setTransform?.(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, targetW, targetH);

  const cachedFingerprint =
    !isEmpty && !hasFading && strokeVersion === null
      ? (nextFingerprint ?? buildStaticStrokeFingerprint(strokeList))
      : null;
  canvasRenderState.set(canvas, {
    left,
    top,
    cssW,
    cssH,
    contentLeft,
    contentTop,
    contentW: contentWRound,
    contentH: contentHRound,
    dpr,
    isEmpty,
    strokeVersion: hasFading ? null : strokeVersion,
    strokeFingerprint: cachedFingerprint,
  });

  if (isEmpty) return;

  ctx.save();
  ctx.scale(dpr, dpr);
  const widthScale = Math.max(0.75, Math.min(2.2, cssW / 480));

  for (const stroke of strokeList) {
    if (!stroke?.points?.length) continue;
    const alpha =
      stroke.completedAt === null || stroke.completedAt === undefined
        ? 1
        : Math.max(0, Math.min(1, 1 - Math.max(0, now - stroke.completedAt) / fadeMs));
    if (alpha <= 0.005) continue;

    const theme = getAnnotationBadgeTheme(stroke.color);
    const pts = stroke.points;
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.strokeStyle = stroke.color || MEETING_SCREEN_ANNOTATION_DEFAULT_STROKE_COLOR;
    ctx.lineWidth = (stroke.width || MEETING_WHITEBOARD_DEFAULT_PEN_WIDTH) * widthScale;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.shadowColor = theme.glow;
    ctx.shadowBlur = 8;

    ctx.beginPath();
    const firstX = offsetX + pts[0][0] * contentW;
    const firstY = offsetY + pts[0][1] * contentH;
    ctx.moveTo(firstX, firstY);
    if (pts.length === 1) {
      ctx.lineTo(firstX + 0.01, firstY + 0.01);
    } else {
      for (let i = 1; i < pts.length; i += 1) {
        ctx.lineTo(offsetX + pts[i][0] * contentW, offsetY + pts[i][1] * contentH);
      }
    }
    ctx.stroke();

    if (stroke.authorName) {
      let minY = firstY;
      let anchorX = firstX;
      for (let i = 1; i < pts.length; i += 1) {
        const px = offsetX + pts[i][0] * contentW;
        const py = offsetY + pts[i][1] * contentH;
        if (py < minY || (py === minY && px > anchorX)) {
          minY = py;
          anchorX = px;
        }
      }
      ctx.shadowBlur = 6;
      ctx.font = '600 11px Inter, system-ui, -apple-system, sans-serif';
      const label = stroke.authorName;
      const metrics = ctx.measureText?.(label);
      const textWidth = metrics?.width ?? label.length * 6.5;
      const pillW = Math.ceil(textWidth + 16);
      const pillH = 18;
      const pillX = Math.max(4, Math.min(cssW - pillW - 4, anchorX - pillW / 2));
      const pillY = Math.max(4, Math.min(cssH - pillH - 4, minY - pillH - 6));

      ctx.fillStyle = theme.bg;
      drawRoundedRectPath(ctx, pillX, pillY, pillW, pillH, 9);
      ctx.fill();

      ctx.shadowBlur = 0;
      ctx.fillStyle = theme.text;
      ctx.textBaseline = 'middle';
      ctx.textAlign = 'center';
      ctx.fillText(label, pillX + pillW / 2, pillY + pillH / 2 + 0.5);
    }
    ctx.restore();
  }
  ctx.restore();
}

export function renderScreenPointersLayer(
  layerEl,
  pointers,
  contentRect,
  { doc = null, stageRect = null } = {},
) {
  if (!layerEl) return;
  const overlayRect = resolveOverlayClipRect(contentRect, stageRect);
  applyOverlayContentRect(layerEl, overlayRect);
  const ownerDoc =
    doc ?? layerEl.ownerDocument ?? (typeof document !== 'undefined' ? document : null);
  const cssW = Math.max(0, overlayRect.width);
  const cssH = Math.max(0, overlayRect.height);
  const contentW = Math.max(0, Number.isFinite(contentRect?.width) ? contentRect.width : 0);
  const contentH = Math.max(0, Number.isFinite(contentRect?.height) ? contentRect.height : 0);
  const offsetX = (contentRect?.left ?? 0) - overlayRect.left;
  const offsetY = (contentRect?.top ?? 0) - overlayRect.top;
  const isClipped = Boolean(stageRect && (contentW > cssW + 0.5 || contentH > cssH + 0.5));
  const list =
    Array.isArray(pointers) && cssW > 0 && cssH > 0 && contentW > 0 && contentH > 0 ? pointers : [];

  const existingNodes = new Map();
  const children = layerEl.children;
  if (children && children.length > 0) {
    for (let i = children.length - 1; i >= 0; i -= 1) {
      const child = children[i];
      const id = child?.dataset?.authorId;
      if (id) existingNodes.set(id, child);
      else child?.remove?.();
    }
  }

  if (list.length === 0) {
    for (const node of existingNodes.values()) {
      node.remove?.();
    }
    return;
  }

  // Pass 1: Mount new cursors, update label text/hidden, and remove stale cursors.
  const seenIds = new Set();
  const workList = [];
  let needsMeasurement = false;

  for (let i = 0; i < list.length; i += 1) {
    const pointer = list[i];
    seenIds.add(pointer.authorId);
    let cursorEl = existingNodes.get(pointer.authorId);
    let meta = cursorEl ? pointerCursorMeta.get(cursorEl) : null;
    if (!cursorEl && ownerDoc?.createElement) {
      cursorEl = ownerDoc.createElement('div');
      cursorEl.className = 'meeting-screen-pointer-cursor';
      cursorEl.dataset.authorId = pointer.authorId;

      const dotWrap = ownerDoc.createElement('span');
      dotWrap.className = 'meeting-screen-pointer-dot-wrap';
      const dotEl = ownerDoc.createElement('span');
      dotEl.className = 'meeting-screen-pointer-dot';
      const ringEl = ownerDoc.createElement('span');
      ringEl.className = 'meeting-screen-pointer-ring';
      dotWrap.appendChild(dotEl);
      dotWrap.appendChild(ringEl);

      const labelEl = ownerDoc.createElement('span');
      labelEl.className = 'meeting-screen-pointer-label';

      cursorEl.appendChild(dotWrap);
      cursorEl.appendChild(labelEl);
      layerEl.appendChild(cursorEl);

      meta = {
        labelEl,
        lastText: null,
        lastHidden: null,
        cachedLabelWidth: null,
        lastColor: null,
        lastSide: null,
        lastTransform: null,
      };
      pointerCursorMeta.set(cursorEl, meta);
    }
    if (!cursorEl) continue;
    if (!meta) {
      meta = {
        labelEl: cursorEl.querySelector?.('.meeting-screen-pointer-label') ?? null,
        lastText: null,
        lastHidden: null,
        cachedLabelWidth: null,
        lastColor: null,
        lastSide: null,
        lastTransform: null,
      };
      pointerCursorMeta.set(cursorEl, meta);
    }

    const nextText = pointer.authorName || '';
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
    workList.push({ pointer, cursorEl, meta });
  }

  for (const [authorId, node] of existingNodes.entries()) {
    if (!seenIds.has(authorId)) {
      node.remove?.();
    }
  }

  // Pass 2: Pure read pass for uncached label widths (zero interleaved writes).
  if (needsMeasurement) {
    for (let i = 0; i < workList.length; i += 1) {
      const { meta } = workList[i];
      if (meta.cachedLabelWidth === null && meta.labelEl && !meta.lastHidden) {
        const measuredLabelW = Number(meta.labelEl.offsetWidth);
        meta.cachedLabelWidth =
          Number.isFinite(measuredLabelW) && measuredLabelW > 0 ? measuredLabelW : 0;
      }
    }
  }

  // Pass 3: Pure write pass applying dataset, transform, and theme CSS vars only when changed.
  for (let i = 0; i < workList.length; i += 1) {
    const { pointer, cursorEl, meta } = workList[i];
    const nextText = meta.lastText || '';
    const xPx = Number((offsetX + pointer.x * contentW).toFixed(2));
    const yPx = Number((offsetY + pointer.y * contentH).toFixed(2));
    const isOffscreen = isClipped && (xPx < 0 || xPx > cssW || yPx < 0 || yPx > cssH);
    if (Boolean(cursorEl.hidden) !== isOffscreen) {
      cursorEl.hidden = isOffscreen;
    }
    if (isOffscreen) {
      continue;
    }
    const estimatedLabelW =
      meta.cachedLabelWidth > 0
        ? meta.cachedLabelWidth
        : nextText
          ? Math.ceil(nextText.length * 6.8 + 16)
          : 0;
    const flipLeft =
      estimatedLabelW > 0 && xPx + 12 + estimatedLabelW + 4 > cssW && xPx >= cssW / 2;
    const nextSide = flipLeft ? 'left' : 'right';
    if (cursorEl.dataset && meta.lastSide !== nextSide) {
      if (cursorEl.dataset.labelSide !== nextSide) {
        cursorEl.dataset.labelSide = nextSide;
      }
      meta.lastSide = nextSide;
    }
    const clampedX = Number(Math.max(6, Math.min(Math.max(6, cssW - 6), xPx)).toFixed(2));
    const clampedY = Number(Math.max(10, Math.min(Math.max(10, cssH - 10), yPx)).toFixed(2));
    const nextTransform = flipLeft
      ? `translate3d(${clampedX}px, ${clampedY}px, 0) translate(calc(-100% + 6px), -50%)`
      : `translate3d(${clampedX}px, ${clampedY}px, 0) translate(-6px, -50%)`;
    if (cursorEl.style && meta.lastTransform !== nextTransform) {
      if (cursorEl.style.transform !== nextTransform) {
        cursorEl.style.transform = nextTransform;
      }
      meta.lastTransform = nextTransform;
    }
    if (cursorEl.style?.setProperty && meta.lastColor !== pointer.color) {
      const theme = getAnnotationBadgeTheme(pointer.color);
      cursorEl.style.setProperty('--pointer-color', pointer.color);
      cursorEl.style.setProperty('--pointer-pill-bg', theme.bg);
      cursorEl.style.setProperty('--pointer-pill-text', theme.text);
      cursorEl.style.setProperty('--pointer-glow', theme.glow);
      meta.lastColor = pointer.color;
    }
  }
}
