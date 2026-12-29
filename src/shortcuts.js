export function hasShortcutModifier(event) {
  return Boolean(event?.ctrlKey || event?.altKey || event?.metaKey);
}

export function isQuickJumpShortcut(event) {
  if (!event || event.altKey || event.shiftKey) return false;
  if (!event.metaKey && !event.ctrlKey) return false;
  return event.code === 'KeyK' || String(event.key ?? '').toLowerCase() === 'k';
}

export function canUseCharacterShortcuts(
  event,
  {
    enabled = false,
    activeElement = null,
    pointerLockElement = null,
    canvas = null,
    body = null,
    hudTitle = null,
  } = {},
) {
  if (!enabled || hasShortcutModifier(event)) return false;
  if (pointerLockElement && pointerLockElement === canvas) return true;
  if (!activeElement) return false;
  return activeElement === canvas || activeElement === body || activeElement === hudTitle;
}
