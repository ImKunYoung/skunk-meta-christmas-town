export function readWebglRendererInfo(gl) {
  try {
    if (!gl || typeof gl.getParameter !== 'function') {
      return { webgl2: false, renderer: 'unknown' };
    }
    const webgl2 =
      typeof WebGL2RenderingContext !== 'undefined'
        ? gl instanceof WebGL2RenderingContext
        : gl.MAX_3D_TEXTURE_SIZE != null;
    let renderer = 'unknown';
    try {
      const debugExt = gl.getExtension?.('WEBGL_debug_renderer_info');
      const unmasked = debugExt ? gl.getParameter(debugExt.UNMASKED_RENDERER_WEBGL) : null;
      const fallback = gl.getParameter(gl.RENDERER);
      const raw = typeof unmasked === 'string' && unmasked.trim() ? unmasked : fallback;
      if (typeof raw === 'string' && raw.trim()) {
        renderer = raw.trim();
      }
    } catch {
      renderer = 'unknown';
    }
    return {
      webgl2: Boolean(webgl2),
      renderer,
    };
  } catch {
    return { webgl2: false, renderer: 'unknown' };
  }
}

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

export function sanitizeDiagnosticsSnapshot(raw = {}) {
  const source = raw && typeof raw === 'object' ? raw : {};
  const snapshot = {
    roomId: cleanField(source.roomId, 'main'),
    connectionState: cleanField(source.connectionState, 'unknown'),
    voiceStatus: cleanField(source.voiceStatus, 'unknown'),
    micPermission: cleanField(source.micPermission, 'unknown'),
    graphicsTier: cleanField(source.graphicsTier, 'unknown'),
    bloom: typeof source.bloom === 'boolean' ? source.bloom : null,
    webgl2: typeof source.webgl2 === 'boolean' ? source.webgl2 : null,
    renderer: cleanField(source.renderer, 'unknown'),
    viewport: cleanField(source.viewport, 'unknown'),
    locale: cleanField(source.locale, 'unknown'),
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
  const lines = [
    'Coco Land of the Dead - Diagnostics (non-PII)',
    `Room: ${s.roomId}`,
    `Connection: ${s.connectionState}`,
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

export async function copyTextToClipboard(
  text,
  {
    doc = typeof document !== 'undefined' ? document : null,
    nav = typeof navigator !== 'undefined' ? navigator : null,
  } = {},
) {
  const content = typeof text === 'string' ? text : String(text ?? '');
  if (nav?.clipboard?.writeText) {
    try {
      await nav.clipboard.writeText(content);
      return true;
    } catch {
      // Fall through to temporary textarea copy.
    }
  }
  if (!doc?.createElement || !doc.body) {
    return false;
  }
  const previousFocus = doc.activeElement ?? null;
  const probe = doc.createElement('textarea');
  probe.value = content;
  probe.setAttribute?.('readonly', '');
  if (probe.style) {
    probe.style.cssText = 'position:fixed;inset:0 auto auto -9999px;opacity:0;';
  }
  doc.body.append(probe);
  try {
    probe.select?.();
    return Boolean(doc.execCommand?.('copy'));
  } catch {
    return false;
  } finally {
    probe.remove?.();
    if (
      previousFocus &&
      previousFocus !== probe &&
      previousFocus !== doc.body &&
      previousFocus.isConnected !== false &&
      typeof previousFocus.focus === 'function'
    ) {
      try {
        previousFocus.focus({ preventScroll: true });
      } catch {
        // Ignore focus restoration errors on detached or non-focusable elements.
      }
    }
  }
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
      showDiagnostics: false,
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
      showDiagnostics: false,
      errorCategory: 'network',
    };
  }
  return {
    retryable: true,
    action: 'retry',
    statusKey: 'status.loadError',
    guideKey: null,
    showDiagnostics: false,
    errorCategory: 'load',
  };
}

export function probeCanvasWebglInfo(doc = typeof document !== 'undefined' ? document : null) {
  if (!doc?.createElement) {
    return { webgl2: false, renderer: 'unknown' };
  }
  try {
    const probe = doc.createElement('canvas');
    const gl = probe.getContext?.('webgl2') ?? probe.getContext?.('webgl') ?? null;
    if (!gl) return { webgl2: false, renderer: 'unknown' };
    return readWebglRendererInfo(gl);
  } catch {
    return { webgl2: false, renderer: 'unknown' };
  }
}

export function formatViewportString(win = typeof window !== 'undefined' ? window : null) {
  if (!win || !Number.isFinite(win.innerWidth) || !Number.isFinite(win.innerHeight)) {
    return 'unknown';
  }
  const dpr =
    Number.isFinite(win.devicePixelRatio) && win.devicePixelRatio > 0 ? win.devicePixelRatio : 1;
  const dprLabel = Number.isInteger(dpr)
    ? String(dpr)
    : dpr.toFixed(2).replace(/0+$/, '').replace(/\.$/, '');
  return `${Math.round(win.innerWidth)}x${Math.round(win.innerHeight)} @${dprLabel}x`;
}
