/**
 * Shared direct-path dithering registry.
 *
 * When bloom is disabled (e.g. Low preset or user toggle), the renderer skips
 * EffectComposer and its IGN-dithered OutputPass and renders directly to the
 * swapchain. Every eligible opaque, fog-enabled material registered here
 * automatically enables Three.js shader dithering (`mat.dithering = true`)
 * while bloom is off, and disables it (`mat.dithering = false`) when bloom is
 * on so OutputPass does not double-dither.
 *
 * Entries are held via WeakRef + FinalizationRegistry and also listen for
 * Three.js Material 'dispose' events so disposed district, overlay, bench,
 * Gothic, transit, NPC, and alebrije materials never leak memory.
 */

let directDitheringEnabled = false;
let directDitheringSynced = false;

/** @type {Set<{ ref: WeakRef<object>, onDispose: () => void }>} */
const registryEntries = new Set();

/** @type {WeakMap<object, { ref: WeakRef<object>, onDispose: () => void }>} */
const materialEntries = new WeakMap();

const finalizationRegistry =
  typeof FinalizationRegistry === 'function'
    ? new FinalizationRegistry((entry) => {
        registryEntries.delete(entry);
      })
    : null;

function applyDitheringFlag(material, enabled) {
  if (material.dithering !== enabled) {
    material.dithering = enabled;
    material.needsUpdate = true;
  }
}

function detachEntry(entry, material = entry.ref.deref()) {
  registryEntries.delete(entry);
  finalizationRegistry?.unregister(entry);
  if (material) {
    materialEntries.delete(material);
    material.removeEventListener?.('dispose', entry.onDispose);
  }
}

export function isDirectDitherEligible(material, { allowUnfogged = false } = {}) {
  return Boolean(
    material &&
      !material.transparent &&
      (allowUnfogged || material.fog !== false) &&
      'dithering' in material,
  );
}

export function registerDirectDitherMaterial(material, { allowUnfogged = false } = {}) {
  if (!isDirectDitherEligible(material, { allowUnfogged })) {
    return false;
  }

  let entry = materialEntries.get(material);
  if (!entry) {
    const ref = new WeakRef(material);
    entry = {
      ref,
      onDispose: () => {
        detachEntry(entry);
      },
    };
    registryEntries.add(entry);
    materialEntries.set(material, entry);
    material.addEventListener?.('dispose', entry.onDispose);
    finalizationRegistry?.register(material, entry, entry);
  }

  if (directDitheringSynced) {
    applyDitheringFlag(material, directDitheringEnabled);
  }
  return true;
}

export function unregisterDirectDitherMaterial(material) {
  if (!material || typeof material !== 'object') return false;
  const entry = materialEntries.get(material);
  if (!entry) return false;
  detachEntry(entry, material);
  return true;
}

export function setDirectDitheringEnabled(enabled) {
  directDitheringEnabled = Boolean(enabled);
  directDitheringSynced = true;
  let updated = 0;

  for (const entry of [...registryEntries]) {
    const material = entry.ref.deref();
    if (!material) {
      registryEntries.delete(entry);
      continue;
    }
    if (material.dithering !== directDitheringEnabled) {
      material.dithering = directDitheringEnabled;
      material.needsUpdate = true;
      updated++;
    }
  }

  return updated;
}

export function getDirectDitheringEnabled() {
  return directDitheringEnabled;
}

export function getDirectDitherMaterialCount() {
  for (const entry of [...registryEntries]) {
    if (!entry.ref.deref()) {
      registryEntries.delete(entry);
    }
  }
  return registryEntries.size;
}
