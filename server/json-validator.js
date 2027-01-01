import { Worker } from 'node:worker_threads';

export const DEFAULT_SYNC_JSON_THRESHOLD_BYTES = 64 * 1024;
export const DEFAULT_JSON_VALIDATOR_MAX_QUEUE_SIZE = 4;
export const DEFAULT_JSON_VALIDATOR_TIMEOUT_MS = 5_000;
export const DEFAULT_JSON_VALIDATOR_RESOURCE_LIMITS = Object.freeze({
  maxOldGenerationSizeMb: 64,
  maxYoungGenerationSizeMb: 16,
});

const UTF8_FATAL_DECODER = new TextDecoder('utf-8', { fatal: true });
const DEFAULT_WORKER_URL = new URL('./json-validator-worker.js', import.meta.url);

export function validateJsonBufferSync(buffer) {
  try {
    const text = UTF8_FATAL_DECODER.decode(buffer);
    JSON.parse(text);
    return true;
  } catch {
    return false;
  }
}

export function createJsonValidator(options = {}) {
  const syncThresholdBytes = Math.max(
    0,
    Number.isFinite(options.syncThresholdBytes)
      ? Math.floor(options.syncThresholdBytes)
      : DEFAULT_SYNC_JSON_THRESHOLD_BYTES,
  );
  const maxQueueSize = Math.max(
    0,
    Number.isFinite(options.maxQueueSize)
      ? Math.floor(options.maxQueueSize)
      : DEFAULT_JSON_VALIDATOR_MAX_QUEUE_SIZE,
  );
  const timeoutMs = Math.max(
    1,
    Number.isFinite(options.timeoutMs)
      ? Math.floor(options.timeoutMs)
      : DEFAULT_JSON_VALIDATOR_TIMEOUT_MS,
  );
  const resourceLimits = {
    ...DEFAULT_JSON_VALIDATOR_RESOURCE_LIMITS,
    ...(options.resourceLimits ?? {}),
  };
  const workerUrl = options.workerUrl ?? DEFAULT_WORKER_URL;

  let worker = null;
  let closed = false;
  let nextJobId = 1;
  let activeJob = null;
  const queue = [];
  let workerSpawnCount = 0;
  let workerRestartCount = 0;

  function settleActiveJob(result) {
    if (!activeJob) return;
    const job = activeJob;
    activeJob = null;
    clearTimeout(job.timer);
    job.resolve(result);
  }

  function handleWorkerFailure(failedWorker, reason) {
    if (worker !== failedWorker) return;
    worker = null;
    settleActiveJob({ ok: false, reason });
    if (!closed) {
      workerRestartCount += 1;
      dispatchNext();
    }
  }

  function ensureWorker() {
    if (worker) return worker;
    const spawned = new Worker(workerUrl, { resourceLimits });
    worker = spawned;
    workerSpawnCount += 1;

    spawned.on('message', (message) => {
      if (worker !== spawned) return;
      if (!activeJob || message?.id !== activeJob.id) return;
      const valid = message?.valid === true;
      settleActiveJob(valid ? { ok: true } : { ok: false, reason: 'invalid_json' });
      if (queue.length === 0) {
        spawned.unref();
      } else {
        dispatchNext();
      }
    });

    spawned.on('error', () => {
      handleWorkerFailure(spawned, 'worker_error');
    });

    spawned.on('exit', () => {
      handleWorkerFailure(spawned, closed ? 'closed' : 'worker_exit');
    });

    return spawned;
  }

  function dispatchNext() {
    if (closed || activeJob || queue.length === 0) return;
    const next = queue.shift();
    let currentWorker;
    try {
      currentWorker = ensureWorker();
    } catch {
      next.resolve({ ok: false, reason: 'worker_error' });
      dispatchNext();
      return;
    }

    const id = nextJobId++;
    currentWorker.ref();

    const timer = setTimeout(() => {
      if (!activeJob || activeJob.id !== id) return;
      const staleWorker = worker;
      worker = null;
      settleActiveJob({ ok: false, reason: 'timeout' });
      if (staleWorker) {
        void staleWorker.terminate().catch(() => {});
      }
      if (!closed) {
        workerRestartCount += 1;
        dispatchNext();
      }
    }, timeoutMs);
    timer.unref?.();

    activeJob = { id, resolve: next.resolve, timer };

    try {
      const bytes = new Uint8Array(next.buffer.byteLength);
      bytes.set(next.buffer);
      currentWorker.postMessage({ id, bytes }, [bytes.buffer]);
    } catch {
      const failedWorker = worker;
      worker = null;
      settleActiveJob({ ok: false, reason: 'worker_error' });
      if (failedWorker) {
        void failedWorker.terminate().catch(() => {});
      }
      if (!closed) {
        workerRestartCount += 1;
        dispatchNext();
      }
    }
  }

  function validateJsonBuffer(buffer) {
    if (closed) {
      return Promise.resolve({ ok: false, reason: 'closed' });
    }
    if (!(buffer instanceof Uint8Array)) {
      return Promise.resolve({ ok: false, reason: 'invalid_json' });
    }
    if (buffer.byteLength <= syncThresholdBytes) {
      return Promise.resolve(
        validateJsonBufferSync(buffer) ? { ok: true } : { ok: false, reason: 'invalid_json' },
      );
    }
    if (activeJob !== null && queue.length >= maxQueueSize) {
      return Promise.resolve({ ok: false, reason: 'queue_full' });
    }
    return new Promise((resolve) => {
      queue.push({ buffer, resolve });
      dispatchNext();
    });
  }

  function close() {
    closed = true;
    settleActiveJob({ ok: false, reason: 'closed' });
    while (queue.length > 0) {
      const pending = queue.shift();
      pending.resolve({ ok: false, reason: 'closed' });
    }
    if (!worker) {
      return Promise.resolve();
    }
    const currentWorker = worker;
    worker = null;
    return currentWorker.terminate().then(
      () => {},
      () => {},
    );
  }

  function getStats() {
    return {
      workerActive: Boolean(worker),
      hasActiveJob: Boolean(activeJob),
      queuedCount: queue.length,
      workerSpawnCount,
      workerRestartCount,
      closed,
    };
  }

  return {
    validateJsonBuffer,
    close,
    getStats,
  };
}
