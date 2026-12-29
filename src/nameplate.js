const EDGE_MARGIN = 8;
const FALLBACK_WIDTH = 190;
const FALLBACK_HEIGHT = 24;
const lastCoords = new WeakMap();
const cachedSizes = new WeakMap();
const sizeScratch = { w: 0, h: 0 };

const frameQueue = [];
let frameQueueLength = 0;
let batchDepth = 0;

function notifyHide(label, cb) {
  if (typeof cb !== 'function' || !label) return;
  const active = (label.ownerDocument ?? (typeof document !== 'undefined' ? document : null))
    ?.activeElement;
  if (active && (active === label || label.contains?.(active))) cb(label);
}

export function invalidateNameplateSize(label) {
  cachedSizes.delete(label);
}

function measureLabel(label, out) {
  const cached = cachedSizes.get(label);
  if (cached) {
    out.w = cached.w;
    out.h = cached.h;
    return;
  }
  const measuredW = label.offsetWidth;
  const measuredH = label.offsetHeight;
  if (measuredW > 0 && measuredH > 0) {
    cachedSizes.set(label, { w: measuredW, h: measuredH });
    out.w = measuredW;
    out.h = measuredH;
  } else {
    out.w = measuredW || FALLBACK_WIDTH;
    out.h = measuredH || FALLBACK_HEIGHT;
  }
}

function measureBubbleHeight(bubble, frameW, fallback) {
  const cached = cachedSizes.get(bubble);
  if (cached && cached.fw === frameW) return cached.h;
  if (cached) cachedSizes.delete(bubble);
  const measuredH = bubble.offsetHeight;
  if (Number.isFinite(measuredH) && measuredH > 0) {
    cachedSizes.set(bubble, { w: 0, h: measuredH, fw: frameW });
    return measuredH;
  }
  return fallback;
}

function setPos(el, x, y) {
  const prev = lastCoords.get(el);
  if (!prev) {
    lastCoords.set(el, { x, y });
  } else if (prev.x !== x || prev.y !== y) {
    prev.x = x;
    prev.y = y;
  } else {
    return;
  }
  el.style.transform = `translate3d(${x}px,${y}px,0) translate(-50%,-100%)`;
}

function applyNameplateTransform(label, projX, projY, frameW, frameH, margin, width, height) {
  const halfW = width / 2;
  const rawX = (projX * 0.5 + 0.5) * frameW;
  const rawY = (0.5 - projY * 0.5) * frameH;

  const minX = margin + halfW;
  const maxX = frameW - margin - halfW;
  const x = Math.round(minX <= maxX ? Math.min(maxX, Math.max(minX, rawX)) : frameW / 2);

  const minY = margin + height;
  const maxY = frameH - margin;
  const y = Math.round(minY <= maxY ? Math.min(maxY, Math.max(minY, rawY)) : maxY);

  setPos(label, x, y);
}

function applyReactionStyle(reaction, rx, baseY, bubbleOffset, opacity) {
  setPos(reaction, rx, Math.round(baseY - bubbleOffset));
  if (reaction.style.opacity !== opacity) {
    reaction.style.opacity = opacity;
  }
}

function enqueue(el, vis, px, py, fw, fh, m, onHide, bub = null, op = null) {
  let entry = frameQueue[frameQueueLength];
  if (!entry) {
    entry = {
      el: null,
      bub: null,
      vis: false,
      px: 0,
      py: 0,
      fw: 0,
      fh: 0,
      m: EDGE_MARGIN,
      w: 0,
      h: 0,
      op: null,
      onHide: null,
    };
    frameQueue[frameQueueLength] = entry;
  }
  entry.el = el;
  entry.bub = bub;
  entry.vis = vis;
  entry.px = px;
  entry.py = py;
  entry.fw = fw;
  entry.fh = fh;
  entry.m = m;
  entry.op = op;
  entry.onHide = onHide;
  frameQueueLength += 1;
}

export function beginNameplateFrame() {
  batchDepth += 1;
}

export function flushNameplateFrame() {
  if (batchDepth === 0) return;
  batchDepth -= 1;
  if (batchDepth > 0) return;

  const count = frameQueueLength;
  if (count === 0) return;

  // Phase 1: apply label.hidden and reaction.hidden visibility transitions
  for (let i = 0; i < count; i++) {
    const entry = frameQueue[i];
    const hidden = !entry.vis;
    if (entry.el.hidden !== hidden) {
      if (hidden) notifyHide(entry.el, entry.onHide);
      entry.el.hidden = hidden;
    }
  }

  // Phase 2: read offsetWidth and offsetHeight for uncached visible labels and chat bubbles in one contiguous pass
  for (let i = 0; i < count; i++) {
    const entry = frameQueue[i];
    if (!entry.vis) continue;
    if (entry.op !== null) {
      entry.h = entry.bub ? measureBubbleHeight(entry.bub, entry.fw, entry.m) : 0;
    } else {
      measureLabel(entry.el, entry);
    }
  }

  // Phase 3: write dirty-checked style values and release DOM element references
  for (let i = 0; i < count; i++) {
    const entry = frameQueue[i];
    if (entry.vis) {
      if (entry.op !== null) {
        applyReactionStyle(
          entry.el,
          entry.px,
          entry.py,
          entry.bub ? entry.h + entry.fh : 0,
          entry.op,
        );
      } else {
        applyNameplateTransform(
          entry.el,
          entry.px,
          entry.py,
          entry.fw,
          entry.fh,
          entry.m,
          entry.w,
          entry.h,
        );
      }
    }
    entry.el = null;
    entry.bub = null;
    entry.onHide = null;
  }

  frameQueueLength = 0;
}

export function hideNameplate(label, onFocusFallback = null) {
  if (batchDepth > 0) {
    enqueue(label, false, 0, 0, 0, 0, EDGE_MARGIN, onFocusFallback);
    return;
  }
  if (!label.hidden) {
    notifyHide(label, onFocusFallback);
    label.hidden = true;
  }
}

export function positionReaction(
  reaction,
  rx,
  baseY,
  opacity,
  frameW,
  bubble = null,
  bubbleGap = 0,
  fallbackBubbleHeight = 0,
) {
  if (batchDepth > 0) {
    enqueue(
      reaction,
      true,
      rx,
      baseY,
      frameW,
      bubbleGap,
      fallbackBubbleHeight,
      null,
      bubble,
      opacity,
    );
    return;
  }

  if (reaction.hidden) {
    reaction.hidden = false;
  }
  const bubbleHeight = bubble ? measureBubbleHeight(bubble, frameW, fallbackBubbleHeight) : 0;
  applyReactionStyle(reaction, rx, baseY, bubble ? bubbleHeight + bubbleGap : 0, opacity);
}

export function positionNameplate(
  label,
  projected,
  frameW,
  frameH,
  margin = EDGE_MARGIN,
  onFocusFallback = null,
) {
  const onScreen =
    projected.z >= -1 &&
    projected.z <= 1 &&
    Math.abs(projected.x) <= 1 &&
    Math.abs(projected.y) <= 1;

  if (batchDepth > 0) {
    enqueue(label, onScreen, projected.x, projected.y, frameW, frameH, margin, onFocusFallback);
    return onScreen;
  }

  const hidden = !onScreen;
  if (label.hidden !== hidden) {
    if (hidden) notifyHide(label, onFocusFallback);
    label.hidden = hidden;
  }
  if (!onScreen) return false;

  measureLabel(label, sizeScratch);
  applyNameplateTransform(
    label,
    projected.x,
    projected.y,
    frameW,
    frameH,
    margin,
    sizeScratch.w,
    sizeScratch.h,
  );
  return true;
}
