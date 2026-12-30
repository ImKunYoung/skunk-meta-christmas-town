import { normalizeWebcamBlurMode } from '../shared/webcam.js';
import { getWebcamVideoProfile, stopWebcamStream } from './webcam.js';

const SELFIE_SEGMENTATION_ASSET_BASE =
  typeof __SELFIE_SEGMENTATION_ASSET_BASE__ === 'string' && __SELFIE_SEGMENTATION_ASSET_BASE__
    ? __SELFIE_SEGMENTATION_ASSET_BASE__
    : '/assets/selfie-segmentation/';
const SELFIE_SEGMENTATION_SCRIPT_URL = `${SELFIE_SEGMENTATION_ASSET_BASE}selfie_segmentation.js`;
const INIT_TIMEOUT_MS = 12_000;
const BLUR_CANVAS_SCALE = 0.25;
const DUPLICATE_FRAME_RETRY_MS = 16;

export const WEBCAM_BLUR_RADIUS_PX = Object.freeze({
  off: 0,
  light: 7,
  strong: 16,
});

let selfieSegmentationCtorPromise = null;

function resolveGlobalSelfieSegmentation(win) {
  return win?.SelfieSegmentation ?? globalThis?.SelfieSegmentation ?? null;
}

export function loadSelfieSegmentationCtor({
  doc = typeof document !== 'undefined' ? document : null,
  win = typeof window !== 'undefined' ? window : null,
  scriptUrl = SELFIE_SEGMENTATION_SCRIPT_URL,
} = {}) {
  const existing = resolveGlobalSelfieSegmentation(win);
  if (typeof existing === 'function') {
    return Promise.resolve(existing);
  }
  if (selfieSegmentationCtorPromise) {
    return selfieSegmentationCtorPromise;
  }
  if (!doc || typeof doc.createElement !== 'function') {
    return Promise.reject(new Error('selfie_segmentation_dom_unavailable'));
  }

  selfieSegmentationCtorPromise = new Promise((resolve, reject) => {
    const script = doc.createElement('script');
    script.src = scriptUrl;
    script.async = true;
    const cleanup = () => {
      script.onload = null;
      script.onerror = null;
    };
    script.onload = () => {
      cleanup();
      const ctor = resolveGlobalSelfieSegmentation(win);
      if (typeof ctor === 'function') {
        resolve(ctor);
      } else {
        selfieSegmentationCtorPromise = null;
        reject(new Error('selfie_segmentation_ctor_missing'));
      }
    };
    script.onerror = () => {
      cleanup();
      selfieSegmentationCtorPromise = null;
      reject(new Error('selfie_segmentation_script_load_failed'));
    };
    (doc.head ?? doc.documentElement ?? doc.body)?.appendChild?.(script);
  });

  return selfieSegmentationCtorPromise;
}

export function resetSelfieSegmentationLoaderForTests() {
  selfieSegmentationCtorPromise = null;
}

async function defaultCreateSegmenter({
  assetBaseUrl = SELFIE_SEGMENTATION_ASSET_BASE,
  doc = typeof document !== 'undefined' ? document : null,
  win = typeof window !== 'undefined' ? window : null,
} = {}) {
  const SelfieSegmentation = await loadSelfieSegmentationCtor({
    doc,
    win,
    scriptUrl: `${assetBaseUrl}selfie_segmentation.js`,
  });
  const segmenter = new SelfieSegmentation({
    locateFile: (file) => `${assetBaseUrl}${file}`,
  });
  segmenter.setOptions({
    modelSelection: 1,
    selfieMode: false,
  });
  return segmenter;
}

function waitForVideoReady(video, timeoutMs = 4000) {
  if (!video) return Promise.resolve();
  if (video.readyState >= 2 && video.videoWidth > 0 && video.videoHeight > 0) {
    return Promise.resolve();
  }
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      video.removeEventListener?.('loadeddata', onReady);
      video.removeEventListener?.('playing', onReady);
      video.removeEventListener?.('error', onError);
      if (err) reject(err);
      else resolve();
    };
    const onReady = () => finish(null);
    const onError = () => finish(new Error('webcam_blur_video_error'));
    const timer = setTimeout(() => finish(null), timeoutMs);
    video.addEventListener?.('loadeddata', onReady, { once: true });
    video.addEventListener?.('playing', onReady, { once: true });
    video.addEventListener?.('error', onError, { once: true });
  });
}

function readVideoCurrentTime(video) {
  return typeof video?.currentTime === 'number' && Number.isFinite(video.currentTime)
    ? video.currentTime
    : null;
}

export function createWebcamBlurProcessor({
  rawStream,
  blurMode = 'light',
  lowBandwidth = false,
  profile = null,
  onError = null,
  createSegmenter = defaultCreateSegmenter,
  doc = typeof document !== 'undefined' ? document : null,
  win = typeof window !== 'undefined' ? window : null,
  setTimeoutFn = setTimeout,
  clearTimeoutFn = clearTimeout,
  nowFn = null,
} = {}) {
  let activeBlurMode = normalizeWebcamBlurMode(blurMode);
  if (activeBlurMode === 'off') activeBlurMode = 'light';
  let activeProfile = profile ? { ...profile } : getWebcamVideoProfile({ lowBandwidth });
  const getNow =
    typeof nowFn === 'function'
      ? nowFn
      : typeof win?.performance?.now === 'function'
        ? () => win.performance.now()
        : typeof performance?.now === 'function'
          ? () => performance.now()
          : () => Date.now();

  let segmenter = null;
  let sourceVideo = null;
  let outputCanvas = null;
  let outputCtx = null;
  let blurCanvas = null;
  let blurCtx = null;
  let outputStream = null;
  let timerId = null;
  let vfcId = null;
  let lastFrameStartMs = null;
  let lastSegmentedVideoTime = null;
  let stopped = false;
  let processingFrame = false;
  let firstFrameResolve = null;
  let firstFrameReject = null;
  let firstFrameSettled = false;
  let webglContextLostHandler = null;
  let webglCanvasListenerTarget = null;

  function resolveFirstFrame() {
    if (firstFrameSettled) return;
    firstFrameSettled = true;
    firstFrameResolve?.();
    firstFrameResolve = null;
    firstFrameReject = null;
  }

  function rejectFirstFrame(err) {
    if (firstFrameSettled) return;
    firstFrameSettled = true;
    firstFrameReject?.(err);
    firstFrameResolve = null;
    firstFrameReject = null;
  }

  function failAndStop(reason, err = null) {
    if (stopped) return;
    const error = err instanceof Error ? err : new Error(String(reason || 'blur_failed'));
    rejectFirstFrame(error);
    stop();
    onError?.(reason || 'blur_failed', error);
  }

  function applyCanvasDimensions() {
    const width = Math.max(1, Math.round(activeProfile.width || 640));
    const height = Math.max(1, Math.round(activeProfile.height || 360));
    if (outputCanvas) {
      outputCanvas.width = width;
      outputCanvas.height = height;
    }
    if (blurCanvas) {
      blurCanvas.width = Math.max(1, Math.round(width * BLUR_CANVAS_SCALE));
      blurCanvas.height = Math.max(1, Math.round(height * BLUR_CANVAS_SCALE));
    }
  }

  function compositeFrame(results) {
    if (stopped || !outputCtx || !outputCanvas) return;
    const width = outputCanvas.width;
    const height = outputCanvas.height;
    const image = results?.image ?? sourceVideo;
    const mask = results?.segmentationMask ?? null;
    const blurPx = WEBCAM_BLUR_RADIUS_PX[activeBlurMode] || WEBCAM_BLUR_RADIUS_PX.light;
    const scaledBlurPx = blurPx * BLUR_CANVAS_SCALE;

    if (!image) return;

    try {
      outputCtx.save();
      outputCtx.clearRect(0, 0, width, height);

      if (blurCtx && blurCanvas) {
        const blurWidth = Math.max(1, blurCanvas.width || Math.round(width * BLUR_CANVAS_SCALE));
        const blurHeight = Math.max(1, blurCanvas.height || Math.round(height * BLUR_CANVAS_SCALE));

        // 1. Draw blurred full frame onto quarter-scale offscreen blur canvas
        blurCtx.save();
        blurCtx.clearRect(0, 0, blurWidth, blurHeight);
        blurCtx.filter = `blur(${scaledBlurPx}px)`;
        blurCtx.drawImage(image, 0, 0, blurWidth, blurHeight);
        blurCtx.filter = 'none';
        blurCtx.restore();

        if (mask) {
          // 2. Draw crisp foreground masked by person segmentation mask
          outputCtx.drawImage(mask, 0, 0, width, height);
          outputCtx.globalCompositeOperation = 'source-in';
          outputCtx.drawImage(image, 0, 0, width, height);

          // 3. Fill background behind foreground with the upscaled blurred frame
          outputCtx.globalCompositeOperation = 'destination-over';
          outputCtx.drawImage(blurCanvas, 0, 0, width, height);
        } else {
          // Safe privacy fallback if a frame omits the mask: upscale quarter-scale blurred frame
          outputCtx.drawImage(blurCanvas, 0, 0, width, height);
        }
      } else {
        // Defensive fallback if offscreen blur canvas is unavailable
        outputCtx.filter = `blur(${blurPx}px)`;
        outputCtx.drawImage(image, 0, 0, width, height);
        outputCtx.filter = 'none';
      }

      outputCtx.restore();
      resolveFirstFrame();
    } catch (err) {
      failAndStop('blur_composite_failed', err);
    }
  }

  function clearScheduledCallbacks() {
    if (timerId !== null) {
      clearTimeoutFn(timerId);
      timerId = null;
    }
    if (vfcId !== null) {
      const handle = vfcId;
      vfcId = null;
      if (typeof sourceVideo?.cancelVideoFrameCallback === 'function') {
        try {
          sourceVideo.cancelVideoFrameCallback(handle);
        } catch {
          // Ignore cleanup errors.
        }
      }
    }
  }

  function getFrameIntervalMs() {
    const fps = Math.max(1, Number(activeProfile.frameRate) || 24);
    return Math.max(16, Math.round(1000 / fps));
  }

  function getRemainingDelayMs(nowMs = getNow()) {
    const intervalMs = getFrameIntervalMs();
    if (lastFrameStartMs === null) return intervalMs;
    const elapsedMs = Math.max(0, nowMs - lastFrameStartMs);
    return Math.max(0, Math.round(intervalMs - elapsedMs));
  }

  function scheduleNextFrame({ skippedDuplicate = false } = {}) {
    if (stopped) return;
    clearScheduledCallbacks();

    if (typeof sourceVideo?.requestVideoFrameCallback === 'function') {
      vfcId = sourceVideo.requestVideoFrameCallback((now) => {
        vfcId = null;
        if (stopped) return;
        const callbackNow = typeof now === 'number' && Number.isFinite(now) ? now : getNow();
        const remainingMs = getRemainingDelayMs(callbackNow);
        if (remainingMs > 0) {
          timerId = setTimeoutFn(() => {
            timerId = null;
            if (stopped) return;
            void processSingleFrame({ fromVideoFrameCallback: true });
          }, remainingMs);
          return;
        }
        void processSingleFrame({ fromVideoFrameCallback: true });
      });
      return;
    }

    const delayMs = skippedDuplicate
      ? Math.min(getFrameIntervalMs(), DUPLICATE_FRAME_RETRY_MS)
      : getRemainingDelayMs();
    timerId = setTimeoutFn(() => {
      timerId = null;
      if (stopped) return;
      void processSingleFrame({ fromVideoFrameCallback: false });
    }, delayMs);
  }

  async function processSingleFrame({ fromVideoFrameCallback = false } = {}) {
    if (stopped || !segmenter || !sourceVideo) return;
    if (processingFrame) {
      scheduleNextFrame();
      return;
    }
    const rawTrack = rawStream?.getVideoTracks?.()[0];
    if (rawTrack && rawTrack.readyState === 'ended') {
      stop();
      return;
    }
    if (sourceVideo.readyState !== undefined && sourceVideo.readyState < 2) {
      scheduleNextFrame({ skippedDuplicate: true });
      return;
    }
    const currentVideoTime = readVideoCurrentTime(sourceVideo);
    if (
      !fromVideoFrameCallback &&
      currentVideoTime !== null &&
      lastSegmentedVideoTime !== null &&
      currentVideoTime === lastSegmentedVideoTime
    ) {
      scheduleNextFrame({ skippedDuplicate: true });
      return;
    }
    processingFrame = true;
    lastFrameStartMs = getNow();
    if (currentVideoTime !== null) {
      lastSegmentedVideoTime = currentVideoTime;
    }
    try {
      await segmenter.send({ image: sourceVideo });
    } catch (err) {
      processingFrame = false;
      failAndStop('blur_process_failed', err);
      return;
    }
    processingFrame = false;
    scheduleNextFrame();
  }

  async function start() {
    if (stopped) {
      throw new Error('webcam_blur_already_stopped');
    }
    if (!rawStream) {
      throw new Error('webcam_blur_missing_stream');
    }
    if (!doc || typeof doc.createElement !== 'function') {
      throw new Error('webcam_blur_dom_unavailable');
    }

    outputCanvas = doc.createElement('canvas');
    blurCanvas = doc.createElement('canvas');
    applyCanvasDimensions();

    outputCtx = outputCanvas.getContext?.('2d');
    blurCtx = blurCanvas.getContext?.('2d');
    if (!outputCtx || !blurCtx || typeof outputCanvas.captureStream !== 'function') {
      stop();
      throw new Error('webcam_blur_canvas_unsupported');
    }

    // Listen for WebGL context loss on outputCanvas / window if MediaPipe WebGL context drops
    webglContextLostHandler = (event) => {
      event?.preventDefault?.();
      failAndStop('webgl_context_lost');
    };
    if (typeof win?.addEventListener === 'function') {
      webglCanvasListenerTarget = win;
      win.addEventListener('webglcontextlost', webglContextLostHandler, true);
    }

    sourceVideo = doc.createElement('video');
    sourceVideo.muted = true;
    sourceVideo.autoplay = true;
    sourceVideo.playsInline = true;
    sourceVideo.srcObject = rawStream;
    try {
      await sourceVideo.play?.();
    } catch {
      // Headless/mock video elements may reject play() while still producing frames.
    }
    await waitForVideoReady(sourceVideo);
    if (stopped) {
      throw new Error('webcam_blur_cancelled');
    }

    segmenter = await createSegmenter({
      assetBaseUrl: SELFIE_SEGMENTATION_ASSET_BASE,
      doc,
      win,
    });
    if (stopped) {
      try {
        await segmenter?.close?.();
      } catch {
        // Ignore close errors during cancellation.
      }
      segmenter = null;
      throw new Error('webcam_blur_cancelled');
    }
    if (
      !segmenter ||
      typeof segmenter.onResults !== 'function' ||
      typeof segmenter.send !== 'function'
    ) {
      stop();
      throw new Error('webcam_blur_invalid_segmenter');
    }

    const firstFramePromise = new Promise((resolve, reject) => {
      firstFrameResolve = resolve;
      firstFrameReject = reject;
    });
    const initTimer = setTimeoutFn(() => {
      rejectFirstFrame(new Error('webcam_blur_init_timeout'));
    }, INIT_TIMEOUT_MS);

    segmenter.onResults((results) => {
      compositeFrame(results);
    });

    try {
      await segmenter.initialize?.();
      if (stopped) {
        clearTimeoutFn(initTimer);
        throw new Error('webcam_blur_cancelled');
      }
      // Run the first segmentation pass and wait for the composited frame before exposing outputStream
      // so zero raw-room frames leak to previews or WebRTC peers.
      lastFrameStartMs = getNow();
      const initialVideoTime = readVideoCurrentTime(sourceVideo);
      if (initialVideoTime !== null) {
        lastSegmentedVideoTime = initialVideoTime;
      }
      await segmenter.send({ image: sourceVideo });
      await firstFramePromise;
      clearTimeoutFn(initTimer);
    } catch (err) {
      clearTimeoutFn(initTimer);
      stop();
      throw err;
    }

    if (stopped) {
      throw new Error('webcam_blur_cancelled');
    }

    const fps = Math.max(1, Number(activeProfile.frameRate) || 24);
    outputStream = outputCanvas.captureStream(fps);
    scheduleNextFrame();
    return outputStream;
  }

  function setBlurMode(nextMode) {
    const normalized = normalizeWebcamBlurMode(nextMode);
    if (normalized === 'off') return activeBlurMode;
    activeBlurMode = normalized;
    return activeBlurMode;
  }

  function setProfile(nextProfile) {
    if (!nextProfile || typeof nextProfile !== 'object') return;
    activeProfile = {
      ...activeProfile,
      ...nextProfile,
    };
    applyCanvasDimensions();
  }

  function stop() {
    if (stopped) return;
    stopped = true;
    clearScheduledCallbacks();
    if (webglCanvasListenerTarget && webglContextLostHandler) {
      webglCanvasListenerTarget.removeEventListener?.(
        'webglcontextlost',
        webglContextLostHandler,
        true,
      );
      webglCanvasListenerTarget = null;
      webglContextLostHandler = null;
    }
    if (outputStream) {
      stopWebcamStream(outputStream);
      outputStream = null;
    }
    if (sourceVideo) {
      try {
        sourceVideo.pause?.();
        sourceVideo.srcObject = null;
      } catch {
        // Ignore cleanup errors.
      }
      sourceVideo = null;
    }
    if (segmenter) {
      const toClose = segmenter;
      segmenter = null;
      try {
        void Promise.resolve(toClose.close?.()).catch(() => {});
      } catch {
        // Ignore segmenter close errors.
      }
    }
    outputCanvas = null;
    outputCtx = null;
    blurCanvas = null;
    blurCtx = null;
  }

  return {
    start,
    stop,
    setBlurMode,
    setProfile,
    get blurMode() {
      return activeBlurMode;
    },
    get profile() {
      return { ...activeProfile };
    },
    get outputStream() {
      return outputStream;
    },
    get stopped() {
      return stopped;
    },
  };
}
