const EDGE_MARGIN = 8;
const FALLBACK_WIDTH = 190;
const FALLBACK_HEIGHT = 24;
const BUBBLE_CLAMP_WIDTH = 240;
const FALLBACK_BUBBLE_HEIGHT = 34;
const REACTION_CLAMP_WIDTH = 48;
const REACTION_CLAMP_HEIGHT = 36;
const DEFAULT_BUBBLE_GAP = 6;
const UNANCHORED_BUBBLE_OFFSET_Y = 30;

const KIND_LABEL = 0;
const KIND_BUBBLE = 1;
const KIND_REACTION = 2;

const lastCoords = new WeakMap();
const cachedSizes = new WeakMap();
const lastAnchors = new WeakMap();
const sizeScratch = { w: 0, h: 0 };
const insets = { top: 0, right: 0, bottom: 0, left: 0 };

const frameQueue = [];
let frameQueueLength = 0;
let batchDepth = 0;

const clampInset = (v) => (Number.isFinite(v) && v > 0 ? v : 0);

export function setNameplateInsets(next = {}) {
  insets.top = clampInset(next.top);
  insets.right = clampInset(next.right);
  insets.bottom = clampInset(next.bottom);
  insets.left = clampInset(next.left);
}

export function getNameplateInsets() {
  return { ...insets };
}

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
    cachedSizes.set(bubble, { w: BUBBLE_CLAMP_WIDTH, h: measuredH, fw: frameW });
    return measuredH;
  }
  return fallback;
}

function depthZIndex(projZ, layerOffset) {
  const z = Math.min(1, Math.max(-1, Number.isFinite(projZ) ? projZ : 1));
  return Math.round((1 - z) * 50000) * 4 + 4 + layerOffset;
}

function setPosAndDepth(el, x, y, zIndex) {
  const prev = lastCoords.get(el);
  if (!prev) {
    lastCoords.set(el, { x, y, z: zIndex });
    el.style.transform = `translate3d(${x}px,${y}px,0) translate(-50%,-100%)`;
    el.style.zIndex = String(zIndex);
    return;
  }
  if (prev.x !== x || prev.y !== y) {
    prev.x = x;
    prev.y = y;
    el.style.transform = `translate3d(${x}px,${y}px,0) translate(-50%,-100%)`;
  }
  if (prev.z !== zIndex) {
    prev.z = zIndex;
    el.style.zIndex = String(zIndex);
  }
}

function applyClamped(el, rawX, rawY, projZ, layerOffset, frameW, frameH, margin, width, height) {
  const halfW = width / 2;
  const minX = Math.max(margin, insets.left + margin) + halfW;
  const maxX = frameW - Math.max(margin, insets.right + margin) - halfW;
  const x = Math.round(minX <= maxX ? Math.min(maxX, Math.max(minX, rawX)) : frameW / 2);

  const minY = Math.max(margin, insets.top + margin) + height;
  const maxY = frameH - Math.max(margin, insets.bottom + margin);
  const y = Math.round(minY <= maxY ? Math.min(maxY, Math.max(minY, rawY)) : maxY);

  const anchor = lastAnchors.get(el);
  if (anchor) {
    anchor.x = x;
    anchor.y = y;
    anchor.h = height;
  } else {
    lastAnchors.set(el, { x, y, h: height });
  }
  setPosAndDepth(el, x, y, depthZIndex(projZ, layerOffset));
}

function applyEntry(e) {
  const { el, px, py, pz, fw, fh, m } = e;
  if (e.kind === KIND_LABEL) {
    applyClamped(el, (px * 0.5 + 0.5) * fw, (0.5 - py * 0.5) * fh, pz, 0, fw, fh, m, e.w, e.h);
    return;
  }
  if (e.kind === KIND_BUBBLE) {
    const la = e.anchorLabel && !e.anchorLabel.hidden ? lastAnchors.get(e.anchorLabel) : null;
    const rawX = la ? la.x : (px * 0.5 + 0.5) * fw;
    const rawY = la ? la.y - la.h - e.gap : (0.5 - py * 0.5) * fh - UNANCHORED_BUBBLE_OFFSET_Y;
    applyClamped(el, rawX, rawY, pz, 1, fw, fh, m, BUBBLE_CLAMP_WIDTH, e.h);
  } else {
    const ba = e.bub && !e.bub.hidden ? lastAnchors.get(e.bub) : null;
    const la = e.anchorLabel && !e.anchorLabel.hidden ? lastAnchors.get(e.anchorLabel) : null;
    let rawX;
    let rawY;
    if (ba) {
      rawX = ba.x;
      rawY = ba.y - ba.h - e.gap - e.floatOffset;
    } else if (la) {
      rawX = la.x;
      rawY = la.y - la.h - DEFAULT_BUBBLE_GAP - e.floatOffset - (e.bub ? e.bubH + e.gap : 0);
    } else {
      rawX = (px * 0.5 + 0.5) * fw;
      rawY =
        (0.5 - py * 0.5) * fh -
        UNANCHORED_BUBBLE_OFFSET_Y -
        e.floatOffset -
        (e.bub ? e.bubH + e.gap : 0);
    }
    applyClamped(el, rawX, rawY, pz, 2, fw, fh, m, REACTION_CLAMP_WIDTH, REACTION_CLAMP_HEIGHT);
  }
  if (el.style.opacity !== e.op) {
    el.style.opacity = e.op;
  }
}

function enqueue(
  kind,
  el,
  vis,
  px,
  py,
  pz,
  fw,
  fh,
  m,
  onHide,
  anchorLabel = null,
  bub = null,
  op = null,
  gap = 0,
  floatOffset = 0,
  fallbackBubbleH = 0,
) {
  let entry = frameQueue[frameQueueLength];
  if (!entry) {
    entry = {
      kind: KIND_LABEL,
      el: null,
      anchorLabel: null,
      bub: null,
      vis: false,
      px: 0,
      py: 0,
      pz: 0,
      fw: 0,
      fh: 0,
      m: EDGE_MARGIN,
      w: 0,
      h: 0,
      bubH: 0,
      op: null,
      gap: 0,
      floatOffset: 0,
      fallbackBubbleH: 0,
      onHide: null,
    };
    frameQueue[frameQueueLength] = entry;
  }
  entry.kind = kind;
  entry.el = el;
  entry.anchorLabel = anchorLabel;
  entry.bub = bub;
  entry.vis = vis;
  entry.px = px;
  entry.py = py;
  entry.pz = pz;
  entry.fw = fw;
  entry.fh = fh;
  entry.m = m;
  entry.op = op;
  entry.gap = gap;
  entry.floatOffset = floatOffset;
  entry.fallbackBubbleH = fallbackBubbleH;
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

  // Phase 1: apply label.hidden, bubble.hidden, and reaction.hidden visibility transitions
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
    if (entry.kind === KIND_LABEL) {
      measureLabel(entry.el, entry);
    } else if (entry.kind === KIND_BUBBLE) {
      entry.h = measureBubbleHeight(entry.el, entry.fw, FALLBACK_BUBBLE_HEIGHT);
    } else {
      entry.bubH = entry.bub
        ? measureBubbleHeight(entry.bub, entry.fw, entry.fallbackBubbleH || FALLBACK_BUBBLE_HEIGHT)
        : 0;
    }
  }

  // Phase 3: write dirty-checked style values and release DOM element references
  for (let i = 0; i < count; i++) {
    const entry = frameQueue[i];
    if (entry.vis) applyEntry(entry);
    entry.el = null;
    entry.anchorLabel = null;
    entry.bub = null;
    entry.onHide = null;
  }

  frameQueueLength = 0;
}

export function hideNameplate(label, onFocusFallback = null) {
  if (batchDepth > 0) {
    enqueue(KIND_LABEL, label, false, 0, 0, 0, 0, 0, EDGE_MARGIN, onFocusFallback);
    return;
  }
  if (!label.hidden) {
    notifyHide(label, onFocusFallback);
    label.hidden = true;
  }
}

export function positionBubble(
  bubble,
  projected,
  opacity,
  frameW,
  frameH,
  { anchorLabel = null, gap = DEFAULT_BUBBLE_GAP, margin = EDGE_MARGIN } = {},
) {
  if (batchDepth > 0) {
    enqueue(
      KIND_BUBBLE,
      bubble,
      true,
      projected.x,
      projected.y,
      projected.z,
      frameW,
      frameH,
      margin,
      null,
      anchorLabel,
      null,
      opacity,
      gap,
    );
    return;
  }

  if (bubble.hidden) bubble.hidden = false;
  applyEntry({
    kind: KIND_BUBBLE,
    el: bubble,
    anchorLabel,
    bub: null,
    px: projected.x,
    py: projected.y,
    pz: projected.z,
    fw: frameW,
    fh: frameH,
    m: margin,
    w: BUBBLE_CLAMP_WIDTH,
    h: measureBubbleHeight(bubble, frameW, FALLBACK_BUBBLE_HEIGHT),
    bubH: 0,
    op: opacity,
    gap,
    floatOffset: 0,
  });
}

export function positionReaction(
  reaction,
  projected,
  opacity,
  frameW,
  frameH,
  {
    anchorLabel = null,
    bubble = null,
    bubbleGap = 0,
    fallbackBubbleHeight = 0,
    floatOffset = 0,
    margin = EDGE_MARGIN,
  } = {},
) {
  if (batchDepth > 0) {
    enqueue(
      KIND_REACTION,
      reaction,
      true,
      projected.x,
      projected.y,
      projected.z,
      frameW,
      frameH,
      margin,
      null,
      anchorLabel,
      bubble,
      opacity,
      bubbleGap,
      floatOffset,
      fallbackBubbleHeight,
    );
    return;
  }

  if (reaction.hidden) reaction.hidden = false;
  applyEntry({
    kind: KIND_REACTION,
    el: reaction,
    anchorLabel,
    bub: bubble,
    px: projected.x,
    py: projected.y,
    pz: projected.z,
    fw: frameW,
    fh: frameH,
    m: margin,
    w: REACTION_CLAMP_WIDTH,
    h: REACTION_CLAMP_HEIGHT,
    bubH: bubble
      ? measureBubbleHeight(bubble, frameW, fallbackBubbleHeight || FALLBACK_BUBBLE_HEIGHT)
      : 0,
    op: opacity,
    gap: bubbleGap,
    floatOffset,
  });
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
    enqueue(
      KIND_LABEL,
      label,
      onScreen,
      projected.x,
      projected.y,
      projected.z,
      frameW,
      frameH,
      margin,
      onFocusFallback,
    );
    return onScreen;
  }

  const hidden = !onScreen;
  if (label.hidden !== hidden) {
    if (hidden) notifyHide(label, onFocusFallback);
    label.hidden = hidden;
  }
  if (!onScreen) return false;

  measureLabel(label, sizeScratch);
  applyClamped(
    label,
    (projected.x * 0.5 + 0.5) * frameW,
    (0.5 - projected.y * 0.5) * frameH,
    projected.z,
    0,
    frameW,
    frameH,
    margin,
    sizeScratch.w,
    sizeScratch.h,
  );
  return true;
}
