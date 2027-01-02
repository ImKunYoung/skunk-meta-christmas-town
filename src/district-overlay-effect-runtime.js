import { resolveOverlayCullDistance } from './graphics.js';

export function wrapDistrictRuntimeWithOverlayEffect({
  scene,
  runtime,
  effect,
  pointScale = 1,
  particleDensity = 1,
  methodNames,
}) {
  const mountParent = typeof runtime?.group?.add === 'function' ? runtime.group : scene;
  effect.setScale(pointScale);
  effect.setDensity(particleDensity);
  mountParent.add(effect.group);

  let hasLodCamera = false;
  const cachedLodCamera = { x: 0, z: 0 };
  let cachedCullDistance;
  const effectUpdateOpts = {
    reducedMotion: false,
    cameraPosition: null,
    cullDistance: undefined,
  };

  const { setScale, setDensity, update, getStats } = methodNames;

  return {
    ...runtime,
    mount(defs) {
      const count = runtime.mount(defs);
      effect.syncZones(defs);
      return count;
    },
    updateLod(cameraPosition, graphicsSettings, opts) {
      if (
        cameraPosition &&
        Number.isFinite(cameraPosition.x) &&
        Number.isFinite(cameraPosition.z)
      ) {
        cachedLodCamera.x = cameraPosition.x;
        cachedLodCamera.z = cameraPosition.z;
        hasLodCamera = true;
      }
      const nextCull = resolveOverlayCullDistance(graphicsSettings);
      if (nextCull !== undefined) {
        cachedCullDistance = nextCull;
      }
      return runtime.updateLod(cameraPosition, graphicsSettings, opts);
    },
    [setScale](scale) {
      effect.setScale(scale);
    },
    [setDensity](density) {
      effect.setDensity(density);
    },
    [update](elapsed, opts, cameraPosition, graphicsSettings) {
      if (typeof opts === 'boolean' || opts == null) {
        effectUpdateOpts.reducedMotion = Boolean(opts);
        effectUpdateOpts.cameraPosition = cameraPosition ?? (hasLodCamera ? cachedLodCamera : null);
        const explicitCull = resolveOverlayCullDistance(graphicsSettings);
        effectUpdateOpts.cullDistance =
          explicitCull !== undefined ? explicitCull : cachedCullDistance;
        effect.update(elapsed, effectUpdateOpts);
        return;
      }
      if (cameraPosition !== undefined || graphicsSettings !== undefined) {
        effectUpdateOpts.reducedMotion = Boolean(opts.reducedMotion);
        effectUpdateOpts.cameraPosition = opts.cameraPosition ?? cameraPosition ?? null;
        const explicitCull =
          opts.cullDistance !== undefined
            ? opts.cullDistance
            : resolveOverlayCullDistance(graphicsSettings);
        effectUpdateOpts.cullDistance =
          explicitCull !== undefined ? explicitCull : cachedCullDistance;
        effect.update(elapsed, effectUpdateOpts);
        return;
      }
      effect.update(elapsed, opts);
    },
    [getStats]() {
      return effect.getStats();
    },
    dispose() {
      mountParent.remove?.(effect.group);
      effect.dispose();
      runtime.dispose();
    },
  };
}
