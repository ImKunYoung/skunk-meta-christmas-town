export const DEFAULT_GRAPHICS_PRESET = 'high';

export const GRAPHICS_STORAGE_KEYS = Object.freeze({
  preset: 'coco.graphicsPreset',
  bloom: 'coco.graphicsBloom',
});

export const GRAPHICS_PRESETS = Object.freeze({
  low: Object.freeze({
    preset: 'low',
    pixelRatioCap: 0.75,
    bloom: false,
    bloomStrength: 0.075,
    bloomRadius: 0.14,
    bloomThreshold: 1.75,
    particleDensity: 0.25,
    drawDistance: 720,
    overlayLodDistance: 120,
    overlayCullDistance: 220,
    environmentIntensity: 0.7,
    anisotropy: 2,
  }),
  medium: Object.freeze({
    preset: 'medium',
    pixelRatioCap: 1.0,
    bloom: true,
    bloomStrength: 0.08,
    bloomRadius: 0.14,
    bloomThreshold: 1.7,
    particleDensity: 0.5,
    drawDistance: 850,
    overlayLodDistance: 180,
    overlayCullDistance: 300,
    environmentIntensity: 0.8,
    anisotropy: 4,
  }),
  high: Object.freeze({
    preset: 'high',
    pixelRatioCap: 1.4,
    bloom: true,
    bloomStrength: 0.095,
    bloomRadius: 0.16,
    bloomThreshold: 1.6,
    particleDensity: 1.0,
    drawDistance: 1400,
    overlayLodDistance: 250,
    overlayCullDistance: 360,
    environmentIntensity: 1.0,
    anisotropy: 8,
  }),
});

export function resolveOverlayCullDistance(graphicsSettings) {
  if (typeof graphicsSettings === 'number' && Number.isFinite(graphicsSettings)) {
    return graphicsSettings;
  }
  if (typeof graphicsSettings === 'string') {
    return (GRAPHICS_PRESETS[graphicsSettings] ?? GRAPHICS_PRESETS.high).overlayCullDistance;
  }
  if (graphicsSettings && typeof graphicsSettings === 'object') {
    if (Number.isFinite(graphicsSettings.overlayCullDistance)) {
      return graphicsSettings.overlayCullDistance;
    }
    if (typeof graphicsSettings.preset === 'string') {
      return (GRAPHICS_PRESETS[graphicsSettings.preset] ?? GRAPHICS_PRESETS.high)
        .overlayCullDistance;
    }
  }
  return undefined;
}

export function parseGraphicsPreset(raw) {
  if (typeof raw !== 'string') return DEFAULT_GRAPHICS_PRESET;
  const normalized = raw.trim().toLowerCase();
  return Object.hasOwn(GRAPHICS_PRESETS, normalized) ? normalized : DEFAULT_GRAPHICS_PRESET;
}

export function getGraphicsPreset(preset) {
  return GRAPHICS_PRESETS[parseGraphicsPreset(preset)];
}

export function parseGraphicsBloom(raw, preset = DEFAULT_GRAPHICS_PRESET) {
  if (typeof raw === 'boolean') return raw;
  if (typeof raw === 'string') {
    const normalized = raw.trim().toLowerCase();
    if (normalized === 'true') return true;
    if (normalized === 'false') return false;
  }
  return getGraphicsPreset(preset).bloom;
}

export function resolveGraphicsSettings({ preset, bloom } = {}) {
  const tier = getGraphicsPreset(preset);
  return {
    preset: tier.preset,
    pixelRatioCap: tier.pixelRatioCap,
    particleDensity: tier.particleDensity,
    drawDistance: tier.drawDistance,
    overlayLodDistance: tier.overlayLodDistance,
    overlayCullDistance: tier.overlayCullDistance,
    environmentIntensity: tier.environmentIntensity,
    anisotropy: tier.anisotropy,
    bloom: parseGraphicsBloom(bloom, tier.preset),
    bloomStrength: tier.bloomStrength,
    bloomRadius: tier.bloomRadius,
    bloomThreshold: tier.bloomThreshold,
  };
}

export function loadGraphicsSettings(
  storage = typeof globalThis.localStorage !== 'undefined' ? globalThis.localStorage : null,
) {
  let rawPreset = null;
  let rawBloom = null;
  try {
    rawPreset = storage?.getItem(GRAPHICS_STORAGE_KEYS.preset) ?? null;
    rawBloom = storage?.getItem(GRAPHICS_STORAGE_KEYS.bloom) ?? null;
  } catch {
    // Ignore unavailable or restricted storage (e.g. private browsing).
  }
  return resolveGraphicsSettings({ preset: rawPreset, bloom: rawBloom });
}

export function saveGraphicsSettings(
  settings,
  storage = typeof globalThis.localStorage !== 'undefined' ? globalThis.localStorage : null,
) {
  const resolved = resolveGraphicsSettings(settings);
  try {
    storage?.setItem(GRAPHICS_STORAGE_KEYS.preset, resolved.preset);
    storage?.setItem(GRAPHICS_STORAGE_KEYS.bloom, String(resolved.bloom));
  } catch {
    // Ignore unavailable or quota-limited storage.
  }
  return resolved;
}

export function scaleParticleCount(totalCount, density = 1) {
  if (!Number.isFinite(totalCount) || totalCount <= 0) return 0;
  const clampedDensity = Number.isFinite(density) ? Math.max(0, Math.min(1, density)) : 1;
  if (clampedDensity === 0) return 0;
  return Math.max(1, Math.min(totalCount, Math.round(totalCount * clampedDensity)));
}
