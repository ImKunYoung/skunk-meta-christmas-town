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

export function computeVideoContentRect(stageWidth, stageHeight, videoWidth, videoHeight) {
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

export function clientPointToVideoNormalized(
  clientX,
  clientY,
  stageRect,
  videoWidth,
  videoHeight,
  { clamp = false } = {},
) {
  if (!stageRect || !Number.isFinite(clientX) || !Number.isFinite(clientY)) return null;
  const contentRect = computeVideoContentRect(
    stageRect.width,
    stageRect.height,
    videoWidth,
    videoHeight,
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
    for (const [authorId, pointer] of pointers.entries()) {
      if (now - pointer.updatedAt >= pointerIdleMs) {
        pointers.delete(authorId);
        changed = true;
      }
    }
    const orphanCutoff = fadeMs * ORPHAN_STROKE_MULTIPLIER;
    for (let i = strokes.length - 1; i >= 0; i -= 1) {
      const entry = strokes[i];
      const expiredCompleted = entry.completedAt !== null && now - entry.completedAt >= fadeMs;
      const expiredOrphan = entry.completedAt === null && now - entry.updatedAt >= orphanCutoff;
      const expiredLifetime = entry.completedAt === null && now - entry.createdAt >= maxLifetimeMs;
      if (expiredCompleted || expiredOrphan || expiredLifetime) {
        strokes.splice(i, 1);
        changed = true;
      }
    }
    return {
      changed,
      hasActive: pointers.size > 0 || strokes.length > 0,
    };
  }

  function removeAuthor(authorId) {
    if (typeof authorId !== 'string' || !authorId) return false;
    let changed = pointers.delete(authorId);
    for (let i = strokes.length - 1; i >= 0; i -= 1) {
      if (strokes[i].authorId === authorId) {
        strokes.splice(i, 1);
        changed = true;
      }
    }
    return changed;
  }

  function clear() {
    const hadAny = pointers.size > 0 || strokes.length > 0;
    pointers.clear();
    strokes.length = 0;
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
  } = {},
) {
  if (!canvas) return;
  applyOverlayContentRect(canvas, contentRect);
  const cssW = Math.max(0, Math.round(contentRect?.width ?? 0));
  const cssH = Math.max(0, Math.round(contentRect?.height ?? 0));
  const targetW = Math.max(1, Math.round(cssW * dpr));
  const targetH = Math.max(1, Math.round(cssH * dpr));
  if (canvas.width !== targetW) canvas.width = targetW;
  if (canvas.height !== targetH) canvas.height = targetH;
  const ctx = canvas.getContext?.('2d');
  if (!ctx) return;
  ctx.setTransform?.(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, targetW, targetH);
  if (cssW <= 0 || cssH <= 0 || !Array.isArray(strokes) || strokes.length === 0) return;

  ctx.save();
  ctx.scale(dpr, dpr);
  const widthScale = Math.max(0.75, Math.min(2.2, cssW / 480));

  for (const stroke of strokes) {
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
    const firstX = pts[0][0] * cssW;
    const firstY = pts[0][1] * cssH;
    ctx.moveTo(firstX, firstY);
    if (pts.length === 1) {
      ctx.lineTo(firstX + 0.01, firstY + 0.01);
    } else {
      for (let i = 1; i < pts.length; i += 1) {
        ctx.lineTo(pts[i][0] * cssW, pts[i][1] * cssH);
      }
    }
    ctx.stroke();

    if (stroke.authorName) {
      let minY = pts[0][1] * cssH;
      let anchorX = pts[0][0] * cssW;
      for (let i = 1; i < pts.length; i += 1) {
        const px = pts[i][0] * cssW;
        const py = pts[i][1] * cssH;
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

export function renderScreenPointersLayer(layerEl, pointers, contentRect, { doc = null } = {}) {
  if (!layerEl) return;
  applyOverlayContentRect(layerEl, contentRect);
  const ownerDoc =
    doc ?? layerEl.ownerDocument ?? (typeof document !== 'undefined' ? document : null);
  const cssW = Math.max(0, contentRect?.width ?? 0);
  const cssH = Math.max(0, contentRect?.height ?? 0);
  const list = Array.isArray(pointers) && cssW > 0 && cssH > 0 ? pointers : [];

  const existingNodes = new Map();
  for (const child of [...(layerEl.children ?? [])]) {
    const id = child?.dataset?.authorId;
    if (id) existingNodes.set(id, child);
    else child.remove?.();
  }

  const seenIds = new Set();
  for (const pointer of list) {
    seenIds.add(pointer.authorId);
    let cursorEl = existingNodes.get(pointer.authorId);
    const theme = getAnnotationBadgeTheme(pointer.color);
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
    }
    if (!cursorEl) continue;
    const labelEl = cursorEl.querySelector?.('.meeting-screen-pointer-label');
    const nextText = pointer.authorName || '';
    if (labelEl) {
      if (labelEl.textContent !== nextText) labelEl.textContent = nextText;
      const nextHidden = !nextText;
      if (Boolean(labelEl.hidden) !== nextHidden) labelEl.hidden = nextHidden;
    }
    const xPx = Number((pointer.x * cssW).toFixed(2));
    const yPx = Number((pointer.y * cssH).toFixed(2));
    const measuredLabelW = Number(labelEl?.offsetWidth);
    const estimatedLabelW =
      Number.isFinite(measuredLabelW) && measuredLabelW > 0
        ? measuredLabelW
        : nextText
          ? Math.ceil(nextText.length * 6.8 + 16)
          : 0;
    const flipLeft =
      estimatedLabelW > 0 && xPx + 12 + estimatedLabelW + 4 > cssW && xPx >= cssW / 2;
    if (cursorEl.dataset) {
      const nextSide = flipLeft ? 'left' : 'right';
      if (cursorEl.dataset.labelSide !== nextSide) {
        cursorEl.dataset.labelSide = nextSide;
      }
    }
    const clampedX = Number(Math.max(6, Math.min(Math.max(6, cssW - 6), xPx)).toFixed(2));
    const clampedY = Number(Math.max(10, Math.min(Math.max(10, cssH - 10), yPx)).toFixed(2));
    const nextTransform = flipLeft
      ? `translate3d(${clampedX}px, ${clampedY}px, 0) translate(calc(-100% + 6px), -50%)`
      : `translate3d(${clampedX}px, ${clampedY}px, 0) translate(-6px, -50%)`;
    if (cursorEl.style && cursorEl.style.transform !== nextTransform) {
      cursorEl.style.transform = nextTransform;
    }
    if (cursorEl.style?.setProperty) {
      cursorEl.style.setProperty('--pointer-color', pointer.color);
      cursorEl.style.setProperty('--pointer-pill-bg', theme.bg);
      cursorEl.style.setProperty('--pointer-pill-text', theme.text);
      cursorEl.style.setProperty('--pointer-glow', theme.glow);
    }
  }

  for (const [authorId, node] of existingNodes.entries()) {
    if (!seenIds.has(authorId)) {
      node.remove?.();
    }
  }
}
