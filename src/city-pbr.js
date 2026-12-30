import * as THREE from 'three';

export const CITY_PBR_SETS = Object.freeze({
  plaster: Object.freeze({
    id: 'plaster',
    normalScale: 0.55,
    aoIntensity: 0.45,
    useMetalnessMap: false,
  }),
  masonry: Object.freeze({
    id: 'masonry',
    normalScale: 0.78,
    aoIntensity: 0.55,
    useMetalnessMap: false,
  }),
  paving: Object.freeze({
    id: 'paving',
    normalScale: 0.85,
    aoIntensity: 0.6,
    useMetalnessMap: false,
  }),
  wood: Object.freeze({
    id: 'wood',
    normalScale: 0.65,
    aoIntensity: 0.5,
    useMetalnessMap: false,
  }),
  metal: Object.freeze({
    id: 'metal',
    normalScale: 0.5,
    aoIntensity: 0.4,
    useMetalnessMap: true,
  }),
  fabric: Object.freeze({
    id: 'fabric',
    normalScale: 0.45,
    aoIntensity: 0.45,
    useMetalnessMap: false,
  }),
});

const MATERIAL_NAME_PBR_FALLBACK = Object.freeze({
  'Coco | bronze': 'metal',
  'Coco | verdigris': 'metal',
  'Coco | iron': 'metal',
  'Coco | gold': 'metal',
  'Coco | wood-dark': 'wood',
  'Coco | wood-floor': 'wood',
  'Coco | carpet': 'fabric',
  'Coco | VCol_PBR_Front_r36_m0': 'paving',
  'Coco | VCol_PBR_Front_r80_m0': 'masonry',
  'Coco | VCol_PBR_Front_r36_m100': 'paving',
  'Coco | VCol_PBR_Front_r80_m100': 'masonry',
});

export function resolveMaterialPbrSet(material) {
  if (!material?.isMeshStandardMaterial) return null;
  const fromUserData = material.userData?.pbrSet;
  if (typeof fromUserData === 'string' && Object.hasOwn(CITY_PBR_SETS, fromUserData)) {
    return fromUserData;
  }
  const fallback = MATERIAL_NAME_PBR_FALLBACK[material.name];
  return fallback && Object.hasOwn(CITY_PBR_SETS, fallback) ? fallback : null;
}

export function clampTextureAnisotropy(requested, renderer = null) {
  const cap =
    typeof renderer?.capabilities?.getMaxAnisotropy === 'function'
      ? renderer.capabilities.getMaxAnisotropy()
      : 16;
  const safeCap = Number.isFinite(cap) && cap >= 1 ? cap : 1;
  const safeReq = Number.isFinite(requested) && requested >= 1 ? requested : 1;
  return Math.max(1, Math.min(safeReq, safeCap));
}

export function configurePbrTexture(texture, { colorSpace, anisotropy, channel = 0 } = {}) {
  if (!texture) return texture;
  texture.colorSpace = colorSpace ?? THREE.NoColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.generateMipmaps = true;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.anisotropy = Math.max(1, anisotropy ?? 1);
  texture.channel = channel;
  texture.needsUpdate = true;
  return texture;
}

/**
 * Mitigates visible tiling repetition on large facades, roads, and plazas via a
 * lightweight macro-scale UV interference modulation in the fragment shader.
 */
export function applyPbrMacroVariationShader(material) {
  if (!material || material.userData?.pbrMacroShaderApplied) return material;
  const prevBeforeCompile = material.onBeforeCompile;
  const prevCacheKey = material.customProgramCacheKey;
  material.customProgramCacheKey = () => {
    const base =
      prevCacheKey && prevCacheKey !== THREE.Material.prototype.customProgramCacheKey
        ? prevCacheKey.call(material)
        : '';
    return base ? `${base}|city-pbr-macro` : 'city-pbr-macro';
  };
  material.onBeforeCompile = (shader, renderer) => {
    if (prevBeforeCompile && prevBeforeCompile !== THREE.Material.prototype.onBeforeCompile) {
      prevBeforeCompile.call(material, shader, renderer);
    }
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <map_fragment>',
      `#include <map_fragment>
#ifdef USE_MAP
  float cocoMacroA = sin(vMapUv.x * 0.43 + vMapUv.y * 0.29) * cos(vMapUv.x * 0.19 - vMapUv.y * 0.37);
  float cocoMacroB = sin(vMapUv.x * 1.13 - vMapUv.y * 0.83) * 0.5;
  float cocoMacroMod = 1.0 + clamp((cocoMacroA * 0.65 + cocoMacroB * 0.35) * 0.065, -0.075, 0.075);
  diffuseColor.rgb *= cocoMacroMod;
#endif`,
    );
  };
  material.userData = { ...material.userData, pbrMacroShaderApplied: true };
  return material;
}

export function createCityPbrManager({
  renderer = null,
  maxAnisotropy = 8,
  baseUrl = '/assets/textures',
  ktx2Loader = null,
  loadTexture = null,
  softwareRenderer = false,
} = {}) {
  const textureLoader = new THREE.TextureLoader();
  const loadedSets = new Map();
  const allTextures = new Set();
  const resolveAnisotropy = (requested) =>
    softwareRenderer ? 1 : clampTextureAnisotropy(requested, renderer);
  let currentAnisotropy = resolveAnisotropy(maxAnisotropy);
  let disposed = false;

  const fetchTexture = (url) => {
    if (typeof loadTexture === 'function') {
      return Promise.resolve(loadTexture(url));
    }
    if (url.endsWith('.ktx2') && ktx2Loader) {
      return ktx2Loader.loadAsync(url);
    }
    return textureLoader.loadAsync(url);
  };

  async function loadSet(setId) {
    if (disposed) return null;
    if (loadedSets.has(setId)) return loadedSets.get(setId);
    const spec = CITY_PBR_SETS[setId];
    if (!spec) return null;

    const urls = softwareRenderer
      ? [`${baseUrl}/${setId}/albedo.webp`]
      : [
          `${baseUrl}/${setId}/albedo.webp`,
          `${baseUrl}/${setId}/normal.webp`,
          `${baseUrl}/${setId}/orm.webp`,
        ];

    const promise = Promise.all(urls.map(fetchTexture))
      .then(([albedo, normal = null, orm = null]) => {
        if (disposed) {
          albedo?.dispose?.();
          normal?.dispose?.();
          orm?.dispose?.();
          return null;
        }
        configurePbrTexture(albedo, {
          colorSpace: THREE.SRGBColorSpace,
          anisotropy: currentAnisotropy,
          channel: 0,
        });
        albedo.name = `CocoPBR_${setId}_albedo`;
        allTextures.add(albedo);

        if (normal) {
          configurePbrTexture(normal, {
            colorSpace: THREE.NoColorSpace,
            anisotropy: currentAnisotropy,
            channel: 0,
          });
          normal.name = `CocoPBR_${setId}_normal`;
          allTextures.add(normal);
        }
        if (orm) {
          configurePbrTexture(orm, {
            colorSpace: THREE.NoColorSpace,
            anisotropy: currentAnisotropy,
            channel: 0,
          });
          orm.name = `CocoPBR_${setId}_orm`;
          allTextures.add(orm);
        }
        return { spec, albedo, normal, orm };
      })
      .catch(() => null);

    loadedSets.set(setId, promise);
    return promise;
  }

  return {
    getAnisotropy() {
      return currentAnisotropy;
    },
    getLoadedTextures() {
      return [...allTextures];
    },
    async applyToScene(root) {
      if (disposed || !root) return { setsLoaded: 0, materialsBound: 0 };
      const neededSets = new Set();
      const targetMaterials = new Set();
      root.traverse((obj) => {
        if (!obj.isMesh || !obj.material) return;
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const mat of mats) {
          const setId = resolveMaterialPbrSet(mat);
          if (setId) {
            neededSets.add(setId);
            targetMaterials.add(mat);
          }
        }
      });

      if (neededSets.size === 0) return { setsLoaded: 0, materialsBound: 0 };

      const entries = await Promise.all(
        [...neededSets].map(async (setId) => [setId, await loadSet(setId)]),
      );
      if (disposed) return { setsLoaded: 0, materialsBound: 0 };

      const resolvedBySet = new Map(entries.filter(([, bundle]) => Boolean(bundle)));
      let materialsBound = 0;

      for (const mat of targetMaterials) {
        const setId = resolveMaterialPbrSet(mat);
        const bundle = resolvedBySet.get(setId);
        if (!bundle) continue;
        const { spec, albedo, normal, orm } = bundle;
        mat.map = albedo;
        if (!softwareRenderer) {
          mat.normalMap = normal;
          mat.normalScale = new THREE.Vector2(spec.normalScale, spec.normalScale);
          mat.roughnessMap = orm;
          if (spec.useMetalnessMap) {
            mat.metalnessMap = orm;
          }
          mat.aoMap = orm;
          mat.aoMapIntensity = spec.aoIntensity;
          applyPbrMacroVariationShader(mat);
        }
        mat.userData = { ...mat.userData, pbrSet: setId };
        mat.needsUpdate = true;
        materialsBound += 1;
      }

      return { setsLoaded: resolvedBySet.size, materialsBound };
    },
    setMaxAnisotropy(nextRequested) {
      currentAnisotropy = resolveAnisotropy(nextRequested);
      for (const tex of allTextures) {
        if (tex.anisotropy !== currentAnisotropy) {
          tex.anisotropy = currentAnisotropy;
          tex.needsUpdate = true;
        }
      }
      return currentAnisotropy;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const tex of allTextures) {
        tex?.dispose?.();
      }
      allTextures.clear();
      loadedSets.clear();
    },
  };
}
