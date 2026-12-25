export function createSingleFlightLoader(load, options = {}) {
  const fallback = Object.hasOwn(options, 'fallback') ? options.fallback : null;
  const { rethrow = false, onError = null } = options;
  let hasValue = false;
  let value;
  let pending = null;

  function loader() {
    if (hasValue) return Promise.resolve(value);
    if (pending) return pending;

    let attempt;
    try {
      attempt = Promise.resolve(load());
    } catch (error) {
      attempt = Promise.reject(error);
    }

    const current = attempt.then(
      (resolved) => {
        hasValue = true;
        value = resolved;
        pending = null;
        return resolved;
      },
      (error) => {
        if (pending === current) {
          pending = null;
        }
        onError?.(error);
        if (rethrow) throw error;
        return fallback;
      },
    );

    pending = current;
    return current;
  }

  loader.peek = () => pending;

  return loader;
}
