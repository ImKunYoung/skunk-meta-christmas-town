export const MAP_STYLES = {
  streetFill: '#ad777e45',
  streetStroke: '#d59572aa',
  streetLineWidth: 0.8,
  raisedFill: '#67b8c34a',
  raisedStroke: '#8ddae0ac',
  raisedLineWidth: 0.8,
  trolleyStroke: '#ffcb47cc',
  trolleyLineWidth: 1.3,
  trolleyDash: [4, 3],
  cableStroke: '#ff5ee8cc',
  cableLineWidth: 1.1,
  cableDash: [2, 2],
};

export function buildPromptRenderKey(action, index, total, { isTouch, shortcutsEnabled, locale }) {
  if (!action) return '';
  const segmentsKey = action.segments ? JSON.stringify(action.segments) : '';
  return `${action.id ?? ''}|${action.label ?? ''}|${segmentsKey}|${index}|${total}|${Boolean(isTouch)}|${Boolean(shortcutsEnabled)}|${locale ?? ''}`;
}

export function buildMinimapData(walks, quads, transit) {
  let west = Infinity;
  let east = -Infinity;
  let south = Infinity;
  let north = -Infinity;
  const footprints = new Map();

  for (const [, x0, x1, n0, n1, floor, end = floor] of walks) {
    west = Math.min(west, x0);
    east = Math.max(east, x1);
    south = Math.min(south, n0);
    north = Math.max(north, n1);
    const outline = `M${x0},${n0}H${x1}V${n1}H${x0}Z`;
    const raised = Math.max(floor, end) > 2.7;
    if (raised || !footprints.has(outline)) {
      footprints.set(outline, {
        raised,
        points: [x0, n0, x1, n0, x1, n1, x0, n1],
      });
    }
  }

  for (const [, ax, ay, bx, by, cx, cy, dx, dy, h0, h1 = h0] of quads) {
    west = Math.min(west, ax, bx, cx, dx);
    east = Math.max(east, ax, bx, cx, dx);
    south = Math.min(south, ay, by, cy, dy);
    north = Math.max(north, ay, by, cy, dy);
    const outline = `M${ax},${ay}L${bx},${by}L${cx},${cy}L${dx},${dy}Z`;
    const raised = Math.max(h0, h1) > 2.7;
    if (raised || !footprints.has(outline)) {
      footprints.set(outline, {
        raised,
        points: [ax, ay, bx, by, cx, cy, dx, dy],
      });
    }
  }

  const street = [];
  const raised = [];
  for (const entry of footprints.values()) {
    (entry.raised ? raised : street).push(entry.points);
  }

  const trolley = transit?.trolley?.points?.length ? transit.trolley.points : [];
  const cablecars = [];
  for (const line of transit?.cablecars ?? []) {
    if (line.points?.length) cablecars.push(line.points);
  }

  const viewBox = {
    x: west - 10,
    y: -north - 10,
    width: east - west + 20,
    height: north - south + 20,
  };

  return {
    west,
    east,
    south,
    north,
    viewBox,
    viewBoxAttr: `${viewBox.x} ${viewBox.y} ${viewBox.width} ${viewBox.height}`,
    street,
    raised,
    trolley,
    cablecars,
  };
}

export function computeMapTransform(viewBox, cssWidth, cssHeight) {
  const scale = Math.min(cssWidth / viewBox.width, cssHeight / viewBox.height);
  const offsetX = (cssWidth - viewBox.width * scale) / 2;
  const offsetY = (cssHeight - viewBox.height * scale) / 2;
  return {
    scale,
    offsetX,
    offsetY,
    projectX: (wx) => offsetX + (wx - viewBox.x) * scale,
    projectY: (wn) => offsetY + (-wn - viewBox.y) * scale,
  };
}

function drawPolygonBatch(ctx, polygons, projectX, projectY, fillStyle, strokeStyle, lineWidth) {
  if (!polygons.length) return;
  ctx.beginPath();
  for (let i = 0; i < polygons.length; i++) {
    const pts = polygons[i];
    ctx.moveTo(projectX(pts[0]), projectY(pts[1]));
    for (let j = 2; j < pts.length; j += 2) {
      ctx.lineTo(projectX(pts[j]), projectY(pts[j + 1]));
    }
    ctx.closePath();
  }
  ctx.fillStyle = fillStyle;
  ctx.fill();
  ctx.setLineDash([]);
  ctx.strokeStyle = strokeStyle;
  ctx.lineWidth = lineWidth;
  ctx.stroke();
}

export function renderMinimapCanvas(canvasEl, mapData, cssWidth, cssHeight, dpr = 1) {
  if (!canvasEl || !mapData || cssWidth <= 0 || cssHeight <= 0) return false;
  const ctx = canvasEl.getContext?.('2d');
  if (!ctx) return false;

  const pixelRatio = Number.isFinite(dpr) && dpr > 0 ? dpr : 1;
  const backingWidth = Math.max(1, Math.round(cssWidth * pixelRatio));
  const backingHeight = Math.max(1, Math.round(cssHeight * pixelRatio));
  if (canvasEl.width !== backingWidth) canvasEl.width = backingWidth;
  if (canvasEl.height !== backingHeight) canvasEl.height = backingHeight;

  ctx.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
  ctx.clearRect(0, 0, cssWidth, cssHeight);

  const { projectX, projectY } = computeMapTransform(mapData.viewBox, cssWidth, cssHeight);

  drawPolygonBatch(
    ctx,
    mapData.street,
    projectX,
    projectY,
    MAP_STYLES.streetFill,
    MAP_STYLES.streetStroke,
    MAP_STYLES.streetLineWidth,
  );
  drawPolygonBatch(
    ctx,
    mapData.raised,
    projectX,
    projectY,
    MAP_STYLES.raisedFill,
    MAP_STYLES.raisedStroke,
    MAP_STYLES.raisedLineWidth,
  );

  if (mapData.trolley.length) {
    ctx.beginPath();
    for (let i = 0; i < mapData.trolley.length; i++) {
      const [wx, wn] = mapData.trolley[i];
      const px = projectX(wx);
      const py = projectY(wn);
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.strokeStyle = MAP_STYLES.trolleyStroke;
    ctx.lineWidth = MAP_STYLES.trolleyLineWidth;
    ctx.setLineDash(MAP_STYLES.trolleyDash);
    ctx.stroke();
  }

  if (mapData.cablecars.length) {
    ctx.strokeStyle = MAP_STYLES.cableStroke;
    ctx.lineWidth = MAP_STYLES.cableLineWidth;
    ctx.setLineDash(MAP_STYLES.cableDash);
    for (const line of mapData.cablecars) {
      ctx.beginPath();
      for (let i = 0; i < line.length; i++) {
        const [wx, wn] = line[i];
        const px = projectX(wx);
        const py = projectY(wn);
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.stroke();
    }
  }

  ctx.setLineDash([]);
  return true;
}

export function createRemotePinCoalescer({
  getPlayer,
  getPin,
  onMissingPin,
  applyTransform,
  applyMetadata,
  formatTransform,
  onFlushPlayer,
}) {
  const dirtyIds = new Set();

  function markDirty(id) {
    dirtyIds.add(id);
  }

  function remove(id) {
    dirtyIds.delete(id);
  }

  function clear() {
    dirtyIds.clear();
  }

  function updateTransform(player, entry = getPin(player.id)) {
    if (!entry) return false;
    const x = player.x.toFixed(2);
    const north = player.north.toFixed(2);
    const modalY = (-player.north).toFixed(2);
    const transform = formatTransform
      ? formatTransform(player, x, north)
      : `translate(${x} ${north})`;
    if (entry.lastTransform === transform) return false;
    entry.lastTransform = transform;
    applyTransform(entry, transform, {
      x,
      north,
      modalY,
      modalTransform: `translate(${x} ${modalY})`,
      player,
    });
    return true;
  }

  function updateMetadata(player, area, entry = getPin(player.id)) {
    if (!entry) return false;
    let changed = false;
    const ariaLabel = `${player.name}, ${area}. Activate to locate.`;
    if (entry.lastAriaLabel !== ariaLabel) {
      entry.lastAriaLabel = ariaLabel;
      applyMetadata(entry, 'aria-label', ariaLabel);
      changed = true;
    }
    const titleText = `${player.name} — ${area}`;
    if (entry.lastTitle !== titleText) {
      entry.lastTitle = titleText;
      applyMetadata(entry, 'title', titleText);
      changed = true;
    }
    return changed;
  }

  function flush() {
    if (!dirtyIds.size) return 0;
    let writes = 0;
    for (const id of dirtyIds) {
      const player = getPlayer(id);
      if (!player) continue;
      const entry = getPin(id);
      if (entry) {
        const changed = updateTransform(player, entry);
        if (changed) writes += 1;
        onFlushPlayer?.(player, entry, changed);
      } else if (onMissingPin) {
        onMissingPin(player);
        writes += 1;
        onFlushPlayer?.(player, getPin(id), true);
      }
    }
    dirtyIds.clear();
    return writes;
  }

  return {
    dirtyIds,
    markDirty,
    remove,
    clear,
    updateTransform,
    updateMetadata,
    flush,
  };
}
