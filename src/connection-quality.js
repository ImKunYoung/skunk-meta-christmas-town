export const RTT_PROBE_INTERVAL_MS = 5_000;
const RTT_GOOD_MAX_MS = 119;
const RTT_FAIR_MAX_MS = 299;
const RTT_MAX_VALID_SAMPLE_MS = 60_000;
const RTT_SMOOTHING_ALPHA = 0.3;

export function classifyRttQuality(rttMs) {
  if (typeof rttMs !== 'number' || !Number.isFinite(rttMs) || rttMs < 0) return null;
  if (rttMs <= RTT_GOOD_MAX_MS) return 'good';
  if (rttMs <= RTT_FAIR_MAX_MS) return 'fair';
  return 'poor';
}

export function smoothRtt(previousRttMs, sampleRttMs, alpha = RTT_SMOOTHING_ALPHA) {
  const sample = Math.max(0, sampleRttMs);
  if (typeof previousRttMs !== 'number' || !Number.isFinite(previousRttMs)) {
    return Math.round(sample);
  }
  return Math.round(previousRttMs * (1 - alpha) + sample * alpha);
}

export function createRttProbe({
  sendPing,
  onSample,
  intervalMs = RTT_PROBE_INTERVAL_MS,
  now = () => performance.now(),
  schedule = (fn, ms) => setInterval(fn, ms),
  unschedule = (id) => clearInterval(id),
} = {}) {
  let timer = null;
  let smoothedRtt = null;

  function probeOnce() {
    const ts = now();
    sendPing?.(ts);
    return ts;
  }

  function start({ reset = false } = {}) {
    stop({ reset });
    probeOnce();
    timer = schedule(probeOnce, intervalMs);
  }

  function handlePong(ts) {
    if (typeof ts !== 'number' || !Number.isFinite(ts)) return null;
    const raw = now() - ts;
    if (!Number.isFinite(raw) || raw < 0 || raw > RTT_MAX_VALID_SAMPLE_MS) return null;
    smoothedRtt = smoothRtt(smoothedRtt, raw);
    const quality = classifyRttQuality(smoothedRtt);
    const reading = { rttMs: smoothedRtt, rawRttMs: Math.round(raw), quality };
    onSample?.(reading);
    return reading;
  }

  function stop({ reset = false } = {}) {
    if (timer !== null) {
      unschedule(timer);
      timer = null;
    }
    if (reset && smoothedRtt !== null) {
      smoothedRtt = null;
      onSample?.({ rttMs: null, rawRttMs: null, quality: null });
    } else if (reset) {
      smoothedRtt = null;
    }
  }

  return {
    start,
    stop,
    probeOnce,
    handlePong,
    getRttMs: () => smoothedRtt,
    getQuality: () => classifyRttQuality(smoothedRtt),
    isRunning: () => timer !== null,
  };
}
