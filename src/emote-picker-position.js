/**
 * Compute fixed viewport coordinates for #emote-picker-popover so it stays
 * inside viewport margins and flips downward when clearance above the anchor
 * is smaller than the popover height.
 */
export function computeEmotePickerPosition({
  anchorRect,
  popoverWidth,
  popoverHeight,
  viewportWidth,
  viewportHeight,
  margin = 8,
  gap = 6,
  topBoundary = margin,
}) {
  const safeViewportW = Math.max(0, Number(viewportWidth) || 0);
  const safeViewportH = Math.max(0, Number(viewportHeight) || 0);
  const safePopoverW = Math.max(0, Number(popoverWidth) || 0);
  const safePopoverH = Math.max(0, Number(popoverHeight) || 0);
  const safeMargin = Math.max(0, Number(margin) || 0);
  const safeGap = Math.max(0, Number(gap) || 0);
  const effectiveTopBoundary = Math.max(safeMargin, Number(topBoundary) || safeMargin);

  const anchorLeft = Number.isFinite(anchorRect?.left) ? anchorRect.left : safeViewportW * 0.5;
  const anchorWidth = Number.isFinite(anchorRect?.width) ? anchorRect.width : 0;
  const anchorTop = Number.isFinite(anchorRect?.top) ? anchorRect.top : safeViewportH * 0.5;
  const anchorBottom = Number.isFinite(anchorRect?.bottom) ? anchorRect.bottom : anchorTop;

  const rawLeft = anchorLeft + (anchorWidth - safePopoverW) * 0.5;
  const maxLeft = Math.max(safeMargin, safeViewportW - safeMargin - safePopoverW);
  const left = Math.min(Math.max(rawLeft, safeMargin), maxLeft);

  const spaceAbove = anchorTop - safeGap - effectiveTopBoundary;
  const spaceBelow = safeViewportH - safeMargin - safeGap - anchorBottom;

  let placement;
  let rawTop;
  if (spaceAbove >= safePopoverH) {
    placement = 'top';
    rawTop = anchorTop - safeGap - safePopoverH;
  } else if (spaceBelow >= safePopoverH || spaceBelow >= spaceAbove) {
    placement = 'bottom';
    rawTop = anchorBottom + safeGap;
  } else {
    placement = 'top';
    rawTop = anchorTop - safeGap - safePopoverH;
  }

  const maxTop = Math.max(safeMargin, safeViewportH - safeMargin - safePopoverH);
  const top = Math.min(Math.max(rawTop, safeMargin), maxTop);

  return {
    left: Math.round(left),
    top: Math.round(top),
    placement,
  };
}
