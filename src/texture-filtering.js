import * as THREE from 'three';

export const SURFACE_TEXTURE_SLOTS = Object.freeze([
  'map',
  'normalMap',
  'roughnessMap',
  'metalnessMap',
  'aoMap',
  'emissiveMap',
  'bumpMap',
  'alphaMap',
]);

export function getRendererMaxAnisotropy(renderer) {
  const getMax = renderer?.capabilities?.getMaxAnisotropy;
  if (typeof getMax !== 'function') return 1;
  try {
    const raw = getMax.call(renderer.capabilities);
    return Number.isFinite(raw) && raw >= 1 ? raw : 1;
  } catch {
    return 1;
  }
}

export function clampAnisotropy(requested, maxAnisotropy = 1) {
  const cap = Number.isFinite(maxAnisotropy) ? Math.max(1, maxAnisotropy) : 1;
  const target = Number.isFinite(requested) ? requested : 1;
  return Math.max(1, Math.min(target, cap));
}

export function applySurfaceTextureFiltering(texture, anisotropy = 1, maxAnisotropy) {
  if (!texture || typeof texture !== 'object') return false;
  const effectiveAnisotropy =
    maxAnisotropy !== undefined
      ? clampAnisotropy(anisotropy, maxAnisotropy)
      : Number.isFinite(anisotropy)
        ? Math.max(1, anisotropy)
        : 1;

  let changed = false;
  if (texture.generateMipmaps !== true) {
    texture.generateMipmaps = true;
    changed = true;
  }
  if (texture.minFilter !== THREE.LinearMipmapLinearFilter) {
    texture.minFilter = THREE.LinearMipmapLinearFilter;
    changed = true;
  }
  if (texture.magFilter !== THREE.LinearFilter) {
    texture.magFilter = THREE.LinearFilter;
    changed = true;
  }
  if (texture.anisotropy !== effectiveAnisotropy) {
    texture.anisotropy = effectiveAnisotropy;
    changed = true;
  }
  if (changed) {
    texture.needsUpdate = true;
  }
  return changed;
}

export function applyMaterialTextureFiltering(
  materialOrList,
  anisotropy = 1,
  maxAnisotropy,
  visited = new Set(),
) {
  if (!materialOrList) return 0;
  let updated = 0;
  const materials = Array.isArray(materialOrList) ? materialOrList : [materialOrList];
  for (const material of materials) {
    if (!material || typeof material !== 'object') continue;
    for (const slot of SURFACE_TEXTURE_SLOTS) {
      const texture = material[slot];
      if (!texture || typeof texture !== 'object' || visited.has(texture)) continue;
      visited.add(texture);
      if (applySurfaceTextureFiltering(texture, anisotropy, maxAnisotropy)) {
        updated += 1;
      }
    }
  }
  return updated;
}

export function applyObjectTextureFiltering(
  root,
  anisotropy = 1,
  maxAnisotropy,
  visited = new Set(),
) {
  if (!root) return 0;
  let updated = 0;
  if (typeof root.traverse === 'function') {
    root.traverse((obj) => {
      if (obj?.material) {
        updated += applyMaterialTextureFiltering(obj.material, anisotropy, maxAnisotropy, visited);
      }
    });
    return updated;
  }
  if (root.isTexture) {
    if (!visited.has(root)) {
      visited.add(root);
      if (applySurfaceTextureFiltering(root, anisotropy, maxAnisotropy)) {
        updated += 1;
      }
    }
    return updated;
  }
  if (root.isMaterial || Array.isArray(root)) {
    return applyMaterialTextureFiltering(root, anisotropy, maxAnisotropy, visited);
  }
  if (typeof root[Symbol.iterator] === 'function') {
    for (const item of root) {
      updated += applyObjectTextureFiltering(item, anisotropy, maxAnisotropy, visited);
    }
    return updated;
  }
  return applyMaterialTextureFiltering(root, anisotropy, maxAnisotropy, visited);
}

let runtimePbrAnisotropy = 1;
let runtimeSoftwareRenderer = false;
const runtimePbrAnisotropyListeners = new Set();

export function getRuntimePbrAnisotropy() {
  return runtimeSoftwareRenderer ? 1 : runtimePbrAnisotropy;
}

export function isRuntimeSoftwareRenderer() {
  return runtimeSoftwareRenderer;
}

export function setRuntimeSoftwareRenderer(enabled) {
  const next = Boolean(enabled);
  if (runtimeSoftwareRenderer === next) return runtimeSoftwareRenderer;
  runtimeSoftwareRenderer = next;
  const effective = getRuntimePbrAnisotropy();
  for (const listener of runtimePbrAnisotropyListeners) {
    listener(effective, runtimeSoftwareRenderer);
  }
  return runtimeSoftwareRenderer;
}

export function setRuntimePbrAnisotropy(anisotropy = 1, maxAnisotropy) {
  const next =
    maxAnisotropy !== undefined
      ? clampAnisotropy(anisotropy, maxAnisotropy)
      : Number.isFinite(anisotropy)
        ? Math.max(1, anisotropy)
        : 1;
  runtimePbrAnisotropy = next;
  const effective = getRuntimePbrAnisotropy();
  for (const listener of runtimePbrAnisotropyListeners) {
    listener(effective, runtimeSoftwareRenderer);
  }
  return effective;
}

export function registerRuntimePbrAnisotropyListener(listener) {
  if (typeof listener !== 'function') return () => {};
  runtimePbrAnisotropyListeners.add(listener);
  listener(getRuntimePbrAnisotropy(), runtimeSoftwareRenderer);
  return () => {
    runtimePbrAnisotropyListeners.delete(listener);
  };
}
