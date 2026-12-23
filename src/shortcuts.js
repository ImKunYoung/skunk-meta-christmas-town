export function hasShortcutModifier(event) {
  return Boolean(event?.ctrlKey || event?.altKey || event?.metaKey);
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
