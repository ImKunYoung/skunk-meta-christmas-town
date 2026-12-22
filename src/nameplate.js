const EDGE_MARGIN = 8;
const FALLBACK_WIDTH = 190;
const FALLBACK_HEIGHT = 24;
const lastCoords = new WeakMap();

export function positionNameplate(label, projected, frameW, frameH, margin = EDGE_MARGIN) {
  const onScreen =
    projected.z >= -1 &&
    projected.z <= 1 &&
    Math.abs(projected.x) <= 1 &&
    Math.abs(projected.y) <= 1;
  const hidden = !onScreen;
  if (label.hidden !== hidden) label.hidden = hidden;
  if (!onScreen) return false;

  const width = label.offsetWidth || FALLBACK_WIDTH;
  const height = label.offsetHeight || FALLBACK_HEIGHT;
  const halfW = width / 2;
  const rawX = (projected.x * 0.5 + 0.5) * frameW;
  const rawY = (0.5 - projected.y * 0.5) * frameH;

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
  return true;
}
