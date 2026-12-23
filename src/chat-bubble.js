export function resolveChatBubbleTarget({ id, selfId, dm = false, fromHistory = false } = {}) {
  if (fromHistory || dm || !id || !selfId) return null;
  return id === selfId ? 'local' : 'remote';
}
