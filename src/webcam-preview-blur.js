import { normalizeWebcamBlurMode } from '../shared/webcam.js';
import { getWebcamVideoProfile } from './webcam.js';

/**
 * Shared preview-blur lifecycle controller for pre-join Arrival and in-room Settings camera previews.
 * Uses a dedicated monotonic `blurApplyGen` counter separate from stream-open generation counters
 * so concurrent `createWebcamBlurProcessor` loads cancel cleanly and stop stale processors.
 */
export function createWebcamPreviewBlurController({
  loadCreateProcessor,
  getProfile = getWebcamVideoProfile,
  onStreamChange = null,
  onFallback = null,
}) {
  let processor = null;
  let blurApplyGen = 0;

  function stopProcessorOnly() {
    if (processor) {
      processor.stop();
      processor = null;
    }
  }

  function stop() {
    blurApplyGen += 1;
    stopProcessorOnly();
  }

  async function apply({ rawStream, blurMode, lowBandwidth = false, isStale = () => false } = {}) {
    const myBlurGen = ++blurApplyGen;
    const normalized = normalizeWebcamBlurMode(blurMode);

    if (!rawStream || isStale()) {
      return { ok: false, reason: 'stale', mode: normalized, stream: null };
    }

    if (normalized === 'off') {
      stopProcessorOnly();
      onStreamChange?.(rawStream);
      return { ok: true, mode: 'off', stream: rawStream };
    }

    const profile = getProfile({ lowBandwidth });
    if (processor && !processor.stopped) {
      processor.setBlurMode(normalized);
      if (typeof processor.setProfile === 'function') {
        processor.setProfile(profile);
      }
      return { ok: true, mode: normalized, stream: processor.outputStream ?? null };
    }

    const triggerFallback = (reason) => {
      if (myBlurGen !== blurApplyGen || isStale()) return;
      stopProcessorOnly();
      onStreamChange?.(rawStream);
      onFallback?.({
        mode: normalized,
        reason: reason || 'blur_init_failed',
        rawStream,
      });
    };

    let nextProcessor = null;
    try {
      const createProcessor = await loadCreateProcessor();
      if (myBlurGen !== blurApplyGen || isStale()) {
        return { ok: false, reason: 'cancelled', mode: normalized, stream: null };
      }
      if (typeof createProcessor !== 'function') {
        triggerFallback('blur_processor_unavailable');
        return {
          ok: false,
          reason: 'blur_processor_unavailable',
          mode: normalized,
          stream: rawStream,
        };
      }
      nextProcessor = createProcessor({
        rawStream,
        blurMode: normalized,
        lowBandwidth,
        profile,
        onError: (reason) => {
          triggerFallback(reason || 'blur_failed');
        },
      });
      const processedStream = await nextProcessor.start();
      if (myBlurGen !== blurApplyGen || isStale()) {
        nextProcessor.stop();
        return { ok: false, reason: 'cancelled', mode: normalized, stream: null };
      }
      if (processor && processor !== nextProcessor) {
        processor.stop();
      }
      processor = nextProcessor;
      onStreamChange?.(processedStream);
      return { ok: true, mode: normalized, stream: processedStream };
    } catch (err) {
      nextProcessor?.stop?.();
      if (myBlurGen !== blurApplyGen || isStale()) {
        return { ok: false, reason: 'cancelled', mode: normalized, stream: null };
      }
      const reason = err?.message || 'blur_init_failed';
      triggerFallback(reason);
      return { ok: false, reason, mode: normalized, stream: rawStream };
    }
  }

  return {
    apply,
    stop,
    get blurApplyGen() {
      return blurApplyGen;
    },
    get activeProcessor() {
      return processor;
    },
  };
}
