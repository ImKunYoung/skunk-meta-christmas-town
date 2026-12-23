export function buildPromptRenderKey(action, index, total, { isTouch, shortcutsEnabled, locale }) {
  if (!action) return '';
  const segmentsKey = action.segments ? JSON.stringify(action.segments) : '';
  return `${action.id ?? ''}|${action.label ?? ''}|${segmentsKey}|${index}|${total}|${Boolean(isTouch)}|${Boolean(shortcutsEnabled)}|${locale ?? ''}`;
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
