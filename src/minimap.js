export function buildPromptRenderKey(action, index, total, { isTouch, shortcutsEnabled, locale }) {
  if (!action) return '';
  const segmentsKey = action.segments ? JSON.stringify(action.segments) : '';
  return `${action.id ?? ''}|${action.label ?? ''}|${segmentsKey}|${index}|${total}|${Boolean(isTouch)}|${Boolean(shortcutsEnabled)}|${locale ?? ''}`;
}
