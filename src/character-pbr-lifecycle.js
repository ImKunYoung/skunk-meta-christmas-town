let refCount = 0;
let lifecycleHandler = null;

export function registerCharacterPbrLifecycle(handler) {
  lifecycleHandler = handler;
  if (refCount > 0) {
    lifecycleHandler?.ensureActive?.();
  }
}

export function acquireCharacterPbrLifecycle() {
  refCount += 1;
  lifecycleHandler?.ensureActive?.();
  return refCount;
}

export function releaseCharacterPbrLifecycle() {
  if (refCount <= 0) return false;
  refCount -= 1;
  if (refCount === 0) {
    lifecycleHandler?.dispose?.();
    return true;
  }
  return false;
}

export function resetCharacterPbrLifecycleRefCount() {
  refCount = 0;
}

export function getCharacterPbrLifecycleRefCount() {
  return refCount;
}
