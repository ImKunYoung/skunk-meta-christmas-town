export function safeDisconnect(node) {
  if (!node || typeof node.disconnect !== 'function') return;
  try {
    node.disconnect();
  } catch {
    // Ignore already-disconnected errors in strict or mocked AudioContexts.
  }
}
