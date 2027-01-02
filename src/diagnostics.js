const SOFTWARE_WEBGL_RENDERER_RE =
  /swiftshader|llvmpipe|softpipe|software|warp|microsoft basic render/i;

export function isSoftwareWebglRenderer(rendererInfo) {
  const name = typeof rendererInfo === 'string' ? rendererInfo : rendererInfo?.renderer;
  return typeof name === 'string' && SOFTWARE_WEBGL_RENDERER_RE.test(name);
}

export function parseHardwareShadersOverride(search) {
  if (typeof search !== 'string' || !search) return false;
  const raw = new URLSearchParams(search).get('hardwareShaders');
  if (typeof raw !== 'string') return false;
  const normalized = raw.trim().toLowerCase();
  return normalized === '1' || normalized === 'true' || normalized === 'yes' || normalized === 'on';
}

export function resolveSoftwareRendererConfig(rendererInfo, { search = '' } = {}) {
  const detectedSoftwareRenderer = isSoftwareWebglRenderer(rendererInfo);
  const forceHardwareShaders = parseHardwareShadersOverride(search);
  return {
    detectedSoftwareRenderer,
    forceHardwareShaders,
    softwareRenderer: detectedSoftwareRenderer && !forceHardwareShaders,
  };
}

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

export {
  buildSupportIssueUrl,
  classifyStartupError,
  DEFAULT_SUPPORT_ISSUE_URL,
  formatDiagnosticsSnapshot,
  sanitizeDiagnosticsSnapshot,
} from './diagnostics-report.js';
