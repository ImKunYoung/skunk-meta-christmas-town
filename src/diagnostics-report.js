export const DEFAULT_SUPPORT_ISSUE_URL =
  'https://github.com/ImKunYoung/skunk-meta-christmas-town/issues/new';

const VALID_CONNECTION_QUALITIES = new Set(['good', 'fair', 'poor']);

function cleanField(value, fallback = 'unknown') {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed ? trimmed : fallback;
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    return String(value);
  }
  return fallback;
}

function cleanRttMs(value) {
  if (typeof value === 'number' && Number.isFinite(value) && value >= 0) {
    return Math.round(value);
  }
  return null;
}

function cleanConnectionQuality(value) {
  if (typeof value !== 'string') return null;
  const normalized = value.trim().toLowerCase();
  return VALID_CONNECTION_QUALITIES.has(normalized) ? normalized : null;
}

export function sanitizeDiagnosticsSnapshot(raw = {}) {
  const source = raw && typeof raw === 'object' ? raw : {};
  const snapshot = {
    roomId: cleanField(source.roomId, 'main'),
    connectionState: cleanField(source.connectionState),
    rttMs: cleanRttMs(source.rttMs),
    connectionQuality: cleanConnectionQuality(source.connectionQuality),
    voiceStatus: cleanField(source.voiceStatus),
    micPermission: cleanField(source.micPermission),
    graphicsTier: cleanField(source.graphicsTier),
    bloom: typeof source.bloom === 'boolean' ? source.bloom : null,
    webgl2: typeof source.webgl2 === 'boolean' ? source.webgl2 : null,
    renderer: cleanField(source.renderer),
    viewport: cleanField(source.viewport),
    locale: cleanField(source.locale),
  };
  if (typeof source.startupError === 'string' && source.startupError.trim()) {
    snapshot.startupError = source.startupError.trim();
  }
  return snapshot;
}

export function formatDiagnosticsSnapshot(raw = {}) {
  const s = sanitizeDiagnosticsSnapshot(raw);
  const bloomText = s.bloom === null ? 'unknown' : s.bloom ? 'on' : 'off';
  const webgl2Text = s.webgl2 === null ? 'unknown' : s.webgl2 ? 'yes' : 'no';
  const latencyText =
    s.rttMs === null
      ? 'unknown'
      : s.connectionQuality
        ? `${s.rttMs} ms (${s.connectionQuality})`
        : `${s.rttMs} ms`;
  const lines = [
    'Coco Land of the Dead - Diagnostics (non-PII)',
    `Room: ${s.roomId}`,
    `Connection: ${s.connectionState}`,
    `Latency: ${latencyText}`,
    `Voice: ${s.voiceStatus}`,
    `Mic permission: ${s.micPermission}`,
    `Graphics: ${s.graphicsTier} (bloom: ${bloomText})`,
    `WebGL 2: ${webgl2Text}`,
    `Renderer: ${s.renderer}`,
    `Viewport: ${s.viewport}`,
    `Locale: ${s.locale}`,
  ];
  if (s.startupError) {
    lines.push(`Startup error: ${s.startupError}`);
  }
  return lines.join('\n');
}

export function buildSupportIssueUrl(raw = {}, baseUrl = DEFAULT_SUPPORT_ISSUE_URL) {
  if (typeof baseUrl !== 'string') return null;
  const trimmed = baseUrl.trim();
  if (!trimmed) return null;
  let url;
  try {
    url = new URL(trimmed);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    return null;
  }
  const snapshot = sanitizeDiagnosticsSnapshot(raw);
  const diagnosticsText = formatDiagnosticsSnapshot(snapshot);
  const title = snapshot.startupError
    ? `Startup issue (${snapshot.startupError})`
    : `Support request (${snapshot.connectionState})`;
  const body = `Describe what happened:\n\n\`\`\`text\n${diagnosticsText}\n\`\`\``;
  url.searchParams.set('title', title);
  url.searchParams.set('body', body);
  return url.toString();
}

export function classifyStartupError(error, phase) {
  const detail = `${error?.name ?? ''} ${error?.message ?? ''}`.toLowerCase();
  if (phase === 'webgl' || detail.includes('webgl')) {
    return {
      retryable: true,
      action: 'reload',
      statusKey: 'status.webglError',
      guideKey: 'status.webglGuide',
      showDiagnostics: true,
      errorCategory: 'webgl',
    };
  }
  if (/draco|wasm|webassembly|decode/.test(detail)) {
    return {
      retryable: true,
      action: 'retry',
      statusKey: 'status.decodeError',
      guideKey: null,
      showDiagnostics: true,
      errorCategory: 'decode',
    };
  }
  if (
    error instanceof TypeError ||
    (typeof ProgressEvent !== 'undefined' && error instanceof ProgressEvent) ||
    /fetch|network|http|status|load|abort|timeout/.test(detail)
  ) {
    return {
      retryable: true,
      action: 'retry',
      statusKey: 'status.networkError',
      guideKey: null,
      showDiagnostics: true,
      errorCategory: 'network',
    };
  }
  return {
    retryable: true,
    action: 'retry',
    statusKey: 'status.loadError',
    guideKey: null,
    showDiagnostics: true,
    errorCategory: 'load',
  };
}
