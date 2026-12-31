import * as THREE from 'three';

export const CITY_PBR_SETS = Object.freeze({
  plaster: Object.freeze({
    id: 'plaster',
    normalScale: 0.55,
    aoIntensity: 0.45,
    useMetalnessMap: false,
    roughnessMapMean: 0.9836,
    metalnessMapMean: 1,
  }),
  masonry: Object.freeze({
    id: 'masonry',
    normalScale: 0.78,
    aoIntensity: 0.55,
    useMetalnessMap: false,
    roughnessMapMean: 0.9001,
    metalnessMapMean: 1,
  }),
  paving: Object.freeze({
    id: 'paving',
    normalScale: 0.85,
    aoIntensity: 0.6,
    useMetalnessMap: false,
    roughnessMapMean: 0.8779,
    metalnessMapMean: 1,
  }),
  wood: Object.freeze({
    id: 'wood',
    normalScale: 0.65,
    aoIntensity: 0.5,
    useMetalnessMap: false,
    roughnessMapMean: 0.8838,
    metalnessMapMean: 1,
  }),
  metal: Object.freeze({
    id: 'metal',
    normalScale: 0.5,
    aoIntensity: 0.4,
    useMetalnessMap: true,
    roughnessMapMean: 0.9474,
    metalnessMapMean: 0.9394,
  }),
  fabric: Object.freeze({
    id: 'fabric',
    normalScale: 0.45,
    aoIntensity: 0.45,
    useMetalnessMap: false,
    roughnessMapMean: 0.9769,
    metalnessMapMean: 1,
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
  'Coco | VCol_PBR_Front_plaster_r84_m0': 'plaster',
  'Coco | VCol_PBR_Front_paving_r72_m0': 'paving',
  'Coco | VCol_PBR_Front_masonry_r88_m0': 'masonry',
  'Coco | VCol_PBR_Front_plaster_r84_m100': 'plaster',
  'Coco | VCol_PBR_Front_paving_r72_m100': 'paving',
  'Coco | VCol_PBR_Front_masonry_r88_m100': 'masonry',
  'Coco | VCol_PBR_Front_plaster_r80_m0': 'plaster',
  'Coco | VCol_PBR_Front_paving_r80_m0': 'paving',
  'Coco | VCol_PBR_Front_masonry_r80_m0': 'masonry',
  'Coco | VCol_PBR_Front_plaster_r80_m100': 'plaster',
  'Coco | VCol_PBR_Front_paving_r80_m100': 'paving',
  'Coco | VCol_PBR_Front_masonry_r80_m100': 'masonry',
  'Coco | VCol_PBR_Front_r80_m0_plaster': 'plaster',
  'Coco | VCol_PBR_Front_r80_m0_paving': 'paving',
  'Coco | VCol_PBR_Front_r80_m0_masonry': 'masonry',
  'Coco | VCol_PBR_Front_r80_m100_plaster': 'plaster',
  'Coco | VCol_PBR_Front_r80_m100_paving': 'paving',
  'Coco | VCol_PBR_Front_r80_m100_masonry': 'masonry',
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

const PBR_WORLD_UV_INV_SCALE = '0.5';

const PBR_WORLD_POS_PARS = /* glsl */ `#include <common>
varying vec3 vCocoWorldPos;`;

const PBR_WORLD_POS_VERTEX = /* glsl */ `#include <project_vertex>
vec4 cocoWorldPos = vec4( transformed, 1.0 );
#ifdef USE_BATCHING
  cocoWorldPos = batchingMatrix * cocoWorldPos;
#endif
#ifdef USE_INSTANCING
  cocoWorldPos = instanceMatrix * cocoWorldPos;
#endif
cocoWorldPos = modelMatrix * cocoWorldPos;
vCocoWorldPos = cocoWorldPos.xyz;`;

const PBR_WORLD_UV_PREAMBLE = /* glsl */ `vec3 cocoGeoN = cross( dFdx( vCocoWorldPos ), dFdy( vCocoWorldPos ) );
float cocoGeoLenSq = dot( cocoGeoN, cocoGeoN );
vec3 cocoWorldN = cocoGeoLenSq > 1e-12 ? cocoGeoN * inversesqrt( cocoGeoLenSq ) : vec3( 0.0, 1.0, 0.0 );
vec3 cocoAbsN = abs( cocoWorldN );
vec2 cocoWorldUv;
vec3 cocoWorldT;
vec3 cocoWorldB;
if ( cocoAbsN.y >= cocoAbsN.x && cocoAbsN.y >= cocoAbsN.z ) {
  cocoWorldUv = vec2( vCocoWorldPos.x, -vCocoWorldPos.z ) * ${PBR_WORLD_UV_INV_SCALE};
  cocoWorldT = vec3( 1.0, 0.0, 0.0 );
  cocoWorldB = vec3( 0.0, 0.0, -1.0 );
} else if ( cocoAbsN.x >= cocoAbsN.z ) {
  cocoWorldUv = vec2( -vCocoWorldPos.z, vCocoWorldPos.y ) * ${PBR_WORLD_UV_INV_SCALE};
  cocoWorldT = vec3( 0.0, 0.0, -1.0 );
  cocoWorldB = vec3( 0.0, 1.0, 0.0 );
} else {
  cocoWorldUv = vec2( vCocoWorldPos.x, vCocoWorldPos.y ) * ${PBR_WORLD_UV_INV_SCALE};
  cocoWorldT = vec3( 1.0, 0.0, 0.0 );
  cocoWorldB = vec3( 0.0, 1.0, 0.0 );
}`;

const PBR_WORLD_MAP_FRAGMENT = /* glsl */ `${PBR_WORLD_UV_PREAMBLE}
#ifdef USE_MAP
  vec4 sampledDiffuseColor = texture2D( map, cocoWorldUv );
  #ifdef DECODE_VIDEO_TEXTURE
    sampledDiffuseColor = sRGBTransferEOTF( sampledDiffuseColor );
  #endif
  diffuseColor *= sampledDiffuseColor;
#endif`;

const PBR_WORLD_MAP_MACRO_FRAGMENT = /* glsl */ `${PBR_WORLD_MAP_FRAGMENT}
#ifdef USE_MAP
  float cocoMacroA = sin( cocoWorldUv.x * 0.43 + cocoWorldUv.y * 0.29 ) * cos( cocoWorldUv.x * 0.19 - cocoWorldUv.y * 0.37 );
  float cocoMacroB = sin( cocoWorldUv.x * 1.13 - cocoWorldUv.y * 0.83 ) * 0.5;
  float cocoMacroMod = 1.0 + clamp( ( cocoMacroA * 0.65 + cocoMacroB * 0.35 ) * 0.065, -0.075, 0.075 );
  diffuseColor.rgb *= cocoMacroMod;
#endif`;

const PBR_WORLD_ROUGHNESS_FRAGMENT = /* glsl */ `float roughnessFactor = roughness;
#ifdef USE_ROUGHNESSMAP
  vec4 texelRoughness = texture2D( roughnessMap, cocoWorldUv );
  roughnessFactor *= texelRoughness.g;
#endif`;

const PBR_WORLD_METALNESS_FRAGMENT = /* glsl */ `float metalnessFactor = metalness;
#ifdef USE_METALNESSMAP
  vec4 texelMetalness = texture2D( metalnessMap, cocoWorldUv );
  metalnessFactor *= texelMetalness.b;
#endif`;

const PBR_WORLD_NORMAL_MAPS_FRAGMENT = /* glsl */ `#ifdef USE_NORMALMAP_OBJECTSPACE
  normal = texture2D( normalMap, cocoWorldUv ).xyz * 2.0 - 1.0;
  #ifdef FLIP_SIDED
    normal = - normal;
  #endif
  #ifdef DOUBLE_SIDED
    normal = normal * faceDirection;
  #endif
  normal = normalize( normalMatrix * normal );
#elif defined( USE_NORMALMAP_TANGENTSPACE )
  vec3 mapN = texture2D( normalMap, cocoWorldUv ).xyz * 2.0 - 1.0;
  #if defined( USE_PACKED_NORMALMAP )
    mapN = vec3( mapN.xy, sqrt( saturate( 1.0 - dot( mapN.xy, mapN.xy ) ) ) );
  #endif
  mapN.xy *= normalScale;
  vec3 cocoViewT = ( viewMatrix * vec4( cocoWorldT, 0.0 ) ).xyz;
  vec3 cocoViewB = ( viewMatrix * vec4( cocoWorldB, 0.0 ) ).xyz;
  cocoViewT = cocoViewT - normal * dot( cocoViewT, normal );
  cocoViewB = cocoViewB - normal * dot( cocoViewB, normal );
  float cocoTLenSq = dot( cocoViewT, cocoViewT );
  float cocoBLenSq = dot( cocoViewB, cocoViewB );
  cocoViewT = cocoTLenSq > 1e-8 ? cocoViewT * inversesqrt( cocoTLenSq ) : vec3( 1.0, 0.0, 0.0 );
  cocoViewB = cocoBLenSq > 1e-8 ? cocoViewB * inversesqrt( cocoBLenSq ) : vec3( 0.0, 1.0, 0.0 );
  normal = normalize( mat3( cocoViewT, cocoViewB, normal ) * mapN );
#elif defined( USE_BUMPMAP )
  normal = perturbNormalArb( - vViewPosition, normal, dHdxy_fwd(), faceDirection );
#endif`;

const PBR_WORLD_AO_FRAGMENT = /* glsl */ `#ifdef USE_AOMAP
  float ambientOcclusion = ( texture2D( aoMap, cocoWorldUv ).r - 1.0 ) * aoMapIntensity + 1.0;
  #if defined( STANDARD )
    reflectedLight.indirectDiffuse *= computeMultiBounceOcclusion( ambientOcclusion, material.diffuseContribution );
  #else
    reflectedLight.indirectDiffuse *= ambientOcclusion;
  #endif
  #if defined( USE_CLEARCOAT )
    clearcoatSpecularIndirect *= computeSpecularOcclusion( saturate( dot( geometryClearcoatNormal, geometryViewDir ) ), ambientOcclusion, material.clearcoatRoughness );
  #endif
  #if defined( USE_SHEEN )
    sheenSpecularIndirect *= ambientOcclusion;
  #endif
  #if defined( STANDARD )
    float dotNV = saturate( dot( geometryNormal, geometryViewDir ) );
    float specularOcclusion = computeSpecularOcclusion( dotNV, ambientOcclusion, material.roughness );
    reflectedLight.indirectSpecular *= computeMultiBounceOcclusion( specularOcclusion, material.specularColorBlended );
  #endif
#endif`;

/**
 * Projects PBR textures in world space using box-axis UVs (2.0 m/tile) and an
 * analytic axis-aligned tangent frame, eliminating vertex TEXCOORD_0 quantization
 * collapse while optionally adding subtle macro-scale albedo variation.
 */
export function applyPbrWorldSpaceShader(material, { macroVariation = true } = {}) {
  if (!material || material.userData?.pbrWorldSpaceShaderApplied) return material;
  const cacheToken = macroVariation ? 'city-pbr-macro' : 'city-pbr-world-uv';
  const prevBeforeCompile = material.onBeforeCompile;
  const prevCacheKey = material.customProgramCacheKey;
  material.customProgramCacheKey = () => {
    const base =
      prevCacheKey && prevCacheKey !== THREE.Material.prototype.customProgramCacheKey
        ? prevCacheKey.call(material)
        : '';
    return base ? `${base}|${cacheToken}` : cacheToken;
  };
  material.onBeforeCompile = (shader, renderer) => {
    if (prevBeforeCompile && prevBeforeCompile !== THREE.Material.prototype.onBeforeCompile) {
      prevBeforeCompile.call(material, shader, renderer);
    }
    if (typeof shader.vertexShader === 'string') {
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', PBR_WORLD_POS_PARS)
        .replace('#include <project_vertex>', PBR_WORLD_POS_VERTEX);
    }
    if (typeof shader.fragmentShader === 'string') {
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', PBR_WORLD_POS_PARS)
        .replace(
          '#include <map_fragment>',
          macroVariation ? PBR_WORLD_MAP_MACRO_FRAGMENT : PBR_WORLD_MAP_FRAGMENT,
        )
        .replace('#include <roughnessmap_fragment>', PBR_WORLD_ROUGHNESS_FRAGMENT)
        .replace('#include <metalnessmap_fragment>', PBR_WORLD_METALNESS_FRAGMENT)
        .replace('#include <normal_fragment_maps>', PBR_WORLD_NORMAL_MAPS_FRAGMENT)
        .replace('#include <aomap_fragment>', PBR_WORLD_AO_FRAGMENT);
    }
  };
  material.userData = {
    ...material.userData,
    pbrWorldSpaceShaderApplied: true,
    ...(macroVariation ? { pbrMacroShaderApplied: true } : {}),
  };
  return material;
}

/**
 * Mitigates visible tiling repetition on large facades, roads, and plazas via a
 * world-space box-projected PBR shader with macro-scale UV interference modulation.
 */
export function applyPbrMacroVariationShader(material) {
  return applyPbrWorldSpaceShader(material, { macroVariation: true });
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
          const baseRoughness =
            typeof mat.userData?.pbrBaseRoughness === 'number'
              ? mat.userData.pbrBaseRoughness
              : mat.roughness;
          const baseMetalness =
            typeof mat.userData?.pbrBaseMetalness === 'number'
              ? mat.userData.pbrBaseMetalness
              : mat.metalness;
          mat.normalMap = normal;
          mat.normalScale = new THREE.Vector2(spec.normalScale, spec.normalScale);
          mat.roughnessMap = orm;
          if (Number.isFinite(baseRoughness) && spec.roughnessMapMean > 0) {
            mat.roughness = Math.min(1, baseRoughness / spec.roughnessMapMean);
          }
          if (spec.useMetalnessMap) {
            mat.metalnessMap = orm;
            if (Number.isFinite(baseMetalness) && spec.metalnessMapMean > 0) {
              mat.metalness = Math.min(1, baseMetalness / spec.metalnessMapMean);
            }
          }
          mat.aoMap = orm;
          mat.aoMapIntensity = spec.aoIntensity;
          applyPbrMacroVariationShader(mat);
          mat.userData = {
            ...mat.userData,
            pbrSet: setId,
            pbrBaseRoughness: baseRoughness,
            pbrBaseMetalness: baseMetalness,
          };
        } else {
          applyPbrWorldSpaceShader(mat, { macroVariation: false });
          mat.userData = { ...mat.userData, pbrSet: setId };
        }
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
