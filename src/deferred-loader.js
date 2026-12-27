import { createSingleFlightLoader } from './lazy-loader.js';

function collectTriggers(source, target) {
  if (!source) return;
  const resolved = typeof source === 'function' ? source() : source;
  if (!resolved) return;
  if (Array.isArray(resolved)) {
    for (const el of resolved) {
      if (el && typeof el.setAttribute === 'function') {
        target.add(el);
      }
    }
  } else if (typeof resolved.setAttribute === 'function') {
    target.add(resolved);
  }
}

export function createDeferredLoader(load, options = {}) {
  const fallback = Object.hasOwn(options, 'fallback') ? options.fallback : null;
  const {
    rethrow = false,
    triggers = null,
    logLabel = null,
    onError = null,
    onRetry = null,
    logger = console,
  } = options;

  let loaded = false;
  let busyTriggers = new Set();
  let activeCallOptions = {};

  function markBusy(extraTriggers) {
    if (loaded) return;
    const next = new Set();
    collectTriggers(triggers, next);
    collectTriggers(extraTriggers, next);
    for (const el of next) {
      if (!busyTriggers.has(el)) {
        el.setAttribute('aria-busy', 'true');
        busyTriggers.add(el);
      }
    }
  }

  function clearBusy() {
    for (const el of busyTriggers) {
      el.removeAttribute?.('aria-busy');
    }
    busyTriggers = new Set();
  }

  const singleFlight = createSingleFlightLoader(
    () =>
      Promise.resolve(load(activeCallOptions)).then((resolved) => {
        loaded = true;
        clearBusy();
        return resolved;
      }),
    {
      fallback,
      rethrow,
      onError(error) {
        const callOptions = activeCallOptions;
        clearBusy();
        if (logLabel) {
          logger?.error?.(`Could not load ${logLabel}:`, error);
        }
        const retry = () => {
          if (typeof callOptions?.onRetry === 'function') {
            return callOptions.onRetry();
          }
          if (typeof onRetry === 'function') {
            return onRetry(callOptions);
          }
          return loader(callOptions);
        };
        if (!callOptions?.silent) {
          onError?.(error, { retry, callOptions });
        }
      },
    },
  );

  function loader(callOptions = {}) {
    if (loaded) return singleFlight();
    const normalized = callOptions ?? {};
    if (!singleFlight.peek() || !normalized.silent) {
      activeCallOptions = normalized;
    }
    if (!normalized.silent) {
      markBusy(normalized.triggers ?? normalized.trigger);
    }
    return singleFlight();
  }

  loader.peek = () => singleFlight.peek();
  loader.isLoaded = () => loaded;
  loader.isPending = () => Boolean(singleFlight.peek());
  loader.markBusy = (extraTriggers) => {
    if (singleFlight.peek()) {
      markBusy(extraTriggers);
    }
  };

  return loader;
}

export function showDeferredLoadError({
  showToast,
  title,
  detail,
  retryLabel,
  retryAriaLabel = null,
  onRetry,
  scope = 'room',
  key = null,
}) {
  if (typeof showToast !== 'function') return false;
  return showToast(title, detail, {
    actionLabel: retryLabel,
    actionAriaLabel: retryAriaLabel ?? retryLabel,
    onAction: onRetry,
    scope,
    key: key ?? (title ? `deferred-load:${title}` : null),
  });
}
