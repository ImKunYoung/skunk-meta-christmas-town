const EDGE_MARGIN = 8;
const FALLBACK_WIDTH = 190;
const FALLBACK_HEIGHT = 24;
const lastCoords = new WeakMap();
const cachedSizes = new WeakMap();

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

  const prev = lastCoords.get(label);
  if (!prev) {
    lastCoords.set(label, { x, y });
    label.style.transform = `translate3d(${x}px,${y}px,0) translate(-50%,-100%)`;
  } else if (prev.x !== x || prev.y !== y) {
    prev.x = x;
    prev.y = y;
    label.style.transform = `translate3d(${x}px,${y}px,0) translate(-50%,-100%)`;
  }
}

function enqueueNameplate(label, onScreen, projX, projY, frameW, frameH, margin, onFocusFallback) {
  let entry = frameQueue[frameQueueLength];
  if (!entry) {
    entry = {
      label: null,
      onScreen: false,
      projX: 0,
      projY: 0,
      frameW: 0,
      frameH: 0,
      margin: EDGE_MARGIN,
      width: 0,
      height: 0,
      onFocusFallback: null,
    };
    frameQueue[frameQueueLength] = entry;
  }
  entry.label = label;
  entry.onScreen = onScreen;
  entry.projX = projX;
  entry.projY = projY;
  entry.frameW = frameW;
  entry.frameH = frameH;
  entry.margin = margin;
  entry.onFocusFallback = onFocusFallback;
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

  // Phase 1: apply label.hidden visibility transitions
  for (let i = 0; i < count; i++) {
    const entry = frameQueue[i];
    const hidden = !entry.onScreen;
    if (entry.label.hidden !== hidden) {
      if (hidden) notifyHide(entry.label, entry.onFocusFallback);
      entry.label.hidden = hidden;
    }
  }

  // Phase 2: read offsetWidth and offsetHeight for uncached visible labels in one contiguous pass
  for (let i = 0; i < count; i++) {
    const entry = frameQueue[i];
    if (!entry.onScreen) continue;
    const cached = cachedSizes.get(entry.label);
    if (cached) {
      entry.width = cached.width;
      entry.height = cached.height;
    } else {
      const measuredW = entry.label.offsetWidth;
      const measuredH = entry.label.offsetHeight;
      if (measuredW > 0 && measuredH > 0) {
        cachedSizes.set(entry.label, { width: measuredW, height: measuredH });
        entry.width = measuredW;
        entry.height = measuredH;
      } else {
        entry.width = measuredW || FALLBACK_WIDTH;
        entry.height = measuredH || FALLBACK_HEIGHT;
      }
    }
  }

  // Phase 3: write dirty-checked label.style.transform values and release label references
  for (let i = 0; i < count; i++) {
    const entry = frameQueue[i];
    if (entry.onScreen) {
      applyNameplateTransform(
        entry.label,
        entry.projX,
        entry.projY,
        entry.frameW,
        entry.frameH,
        entry.margin,
        entry.width,
        entry.height,
      );
    }
    entry.label = null;
    entry.onFocusFallback = null;
  }

  frameQueueLength = 0;
}

export function hideNameplate(label, onFocusFallback = null) {
  if (batchDepth > 0) {
    enqueueNameplate(label, false, 0, 0, 0, 0, EDGE_MARGIN, onFocusFallback);
    return;
  }
  if (!label.hidden) {
    notifyHide(label, onFocusFallback);
    label.hidden = true;
  }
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
    enqueueNameplate(
      label,
      onScreen,
      projected.x,
      projected.y,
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

  let width;
  let height;
  const cached = cachedSizes.get(label);
  if (cached) {
    width = cached.width;
    height = cached.height;
  } else {
    const measuredW = label.offsetWidth;
    const measuredH = label.offsetHeight;
    if (measuredW > 0 && measuredH > 0) {
      cachedSizes.set(label, { width: measuredW, height: measuredH });
      width = measuredW;
      height = measuredH;
    } else {
      width = measuredW || FALLBACK_WIDTH;
      height = measuredH || FALLBACK_HEIGHT;
    }
  }
  applyNameplateTransform(label, projected.x, projected.y, frameW, frameH, margin, width, height);
  return true;
}
