import * as THREE from 'three';

const basePrefix = (import.meta.env?.BASE_URL || '/').replace(/\/?$/, '/');
export const TWILIGHT_ENV_URL = `${basePrefix}assets/twilight-env.hdr`;

function defaultLoadHdrLoader() {
  return import('three/addons/loaders/HDRLoader.js').then(({ HDRLoader }) => new HDRLoader());
}

function defaultCreatePmremGenerator(renderer) {
  return new THREE.PMREMGenerator(renderer);
}

/**
 * Lazily loads the pre-baked equirectangular twilight HDR environment map,
 * prefilters it once with THREE.PMREMGenerator, and manages GPU memory hygiene
 * across disposal, cancellation, and WebGL context restoration.
 */
export function createTwilightEnvironmentController({
  renderer,
  scene,
  url = TWILIGHT_ENV_URL,
  isContextLost = () => false,
  loadHdrLoader = defaultLoadHdrLoader,
  createPmremGenerator = defaultCreatePmremGenerator,
  onWarn = (message, error) => console.warn(message, error),
}) {
  let renderTarget = null;
  let disposed = false;
  let generation = 0;

  function disposeRenderTarget() {
    if (!renderTarget) return;
    if (scene.environment === renderTarget.texture) {
      scene.environment = null;
    }
    renderTarget.dispose();
    renderTarget = null;
  }

  async function load() {
    if (disposed || isContextLost()) return null;
    const currentGen = ++generation;
    let rawTexture = null;
    let pmrem = null;
    try {
      const loader = await loadHdrLoader();
      if (disposed || currentGen !== generation || isContextLost()) {
        return null;
      }

      rawTexture = await loader.loadAsync(url);

      if (disposed || currentGen !== generation || isContextLost()) {
        rawTexture?.dispose?.();
        rawTexture = null;
        return null;
      }

      rawTexture.mapping = THREE.EquirectangularReflectionMapping;
      pmrem = createPmremGenerator(renderer);
      pmrem.compileEquirectangularShader?.();
      const nextTarget = pmrem.fromEquirectangular(rawTexture);

      if (disposed || currentGen !== generation || isContextLost()) {
        nextTarget?.dispose?.();
        return null;
      }

      disposeRenderTarget();
      renderTarget = nextTarget;
      scene.environment = renderTarget.texture;
      return renderTarget;
    } catch (error) {
      if (!disposed && currentGen === generation) {
        onWarn?.(
          'Failed to load twilight HDR environment map; keeping analytical lighting.',
          error,
        );
      }
      return null;
    } finally {
      rawTexture?.dispose?.();
      pmrem?.dispose?.();
    }
  }

  function reload() {
    if (disposed) return Promise.resolve(null);
    disposeRenderTarget();
    return load();
  }

  function dispose() {
    disposed = true;
    generation += 1;
    disposeRenderTarget();
  }

  return {
    load,
    reload,
    dispose,
    get renderTarget() {
      return renderTarget;
    },
    get disposed() {
      return disposed;
    },
  };
}
