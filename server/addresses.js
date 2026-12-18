// Both the page CSP and WebSocket handshake trust the actual TCP interface and port,
// not a hostname supplied by the request. Keep the existing localhost alias.
export function listenerAuthorities({ localAddress, localPort }) {
  const suffix = localPort === 80 ? '' : `:${localPort}`;
  const bound = `${localAddress}${suffix}`;
  return localAddress === '127.0.0.1' ? [bound, `localhost${suffix}`] : [bound];
}
