const TASKS_VISION_ASSET_BASE =
  typeof __TASKS_VISION_ASSET_BASE__ === 'string' && __TASKS_VISION_ASSET_BASE__
    ? __TASKS_VISION_ASSET_BASE__
    : '/assets/tasks-vision/';

const TASKS_VISION_PREFETCH_FILES = Object.freeze([
  'vision_wasm_internal.js',
  'vision_wasm_internal.wasm',
  'selfie_segmenter_landscape.tflite',
]);

let prefetched = false;

function normalizeAssetBaseUrl(assetBaseUrl = TASKS_VISION_ASSET_BASE) {
  const base =
    typeof assetBaseUrl === 'string' && assetBaseUrl.trim()
      ? assetBaseUrl.trim()
      : TASKS_VISION_ASSET_BASE;
  return base.endsWith('/') ? base : `${base}/`;
}

export function prefetchWebcamBlurAssets({
  assetBaseUrl = TASKS_VISION_ASSET_BASE,
  doc = typeof document !== 'undefined' ? document : null,
  nav = typeof navigator !== 'undefined' ? navigator : null,
  loadBlurModule = () => import('./webcam-blur.js'),
} = {}) {
  if (nav?.connection?.saveData) {
    return false;
  }
  if (prefetched) {
    return false;
  }
  prefetched = true;

  const base = normalizeAssetBaseUrl(assetBaseUrl);
  if (doc && typeof doc.createElement === 'function' && doc.head?.appendChild) {
    for (const fileName of TASKS_VISION_PREFETCH_FILES) {
      const href = `${base}${fileName}`;
      const link = doc.createElement('link');
      link.rel = 'prefetch';
      link.href = href;
      doc.head.appendChild(link);
    }
  }

  if (typeof loadBlurModule === 'function') {
    try {
      void Promise.resolve(loadBlurModule()).catch(() => {});
    } catch {
      // Ignore synchronous prefetch loader errors.
    }
  }

  return true;
}

export function bindBlurPrefetchIntent(
  target,
  { focusEvent = 'focus', doc, nav, assetBaseUrl, loadBlurModule } = {},
) {
  if (!target || typeof target.addEventListener !== 'function') return;
  const trigger = () => {
    prefetchWebcamBlurAssets({ assetBaseUrl, doc, nav, loadBlurModule });
  };
  target.addEventListener('pointerenter', trigger, { once: true, passive: true });
  target.addEventListener(focusEvent, trigger, { once: true, passive: true });
}

export function resetWebcamBlurPrefetchForTests() {
  prefetched = false;
}
