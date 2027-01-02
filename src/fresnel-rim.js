import * as THREE from 'three';

const OPAQUE_FRAGMENT_ANCHOR = '#include <opaque_fragment>';

export const FRESNEL_RIM_PRESETS = Object.freeze({
  architecture: Object.freeze({
    key: 'arch',
    strength: 0.27,
    power: 3.1,
    orchidColor: Object.freeze([0.68, 0.34, 0.96]),
    cyanColor: Object.freeze([0.24, 0.84, 0.96]),
    maxRadiance: 0.44,
    lumaFadeStart: 0.16,
    lumaFadeEnd: 0.95,
  }),
  character: Object.freeze({
    key: 'char',
    strength: 0.42,
    power: 2.6,
    orchidColor: Object.freeze([0.74, 0.42, 0.98]),
    cyanColor: Object.freeze([0.3, 0.88, 0.98]),
    maxRadiance: 0.62,
    lumaFadeStart: 0.22,
    lumaFadeEnd: 1.05,
  }),
  alebrije: Object.freeze({
    key: 'alebrije',
    strength: 0.34,
    power: 2.8,
    orchidColor: Object.freeze([0.72, 0.38, 0.98]),
    cyanColor: Object.freeze([0.28, 0.92, 0.98]),
    maxRadiance: 0.5,
    lumaFadeStart: 0.25,
    lumaFadeEnd: 1.1,
  }),
});

function formatGlslFloat(value) {
  return Number(value).toFixed(4);
}

function quantizeKeyNumber(value) {
  return Math.round(Number(value) * 1000);
}

export function buildFresnelRimCacheKey(preset = FRESNEL_RIM_PRESETS.architecture) {
  const key = preset?.key || 'custom';
  const strength = quantizeKeyNumber(preset?.strength ?? FRESNEL_RIM_PRESETS.architecture.strength);
  const power = quantizeKeyNumber(preset?.power ?? FRESNEL_RIM_PRESETS.architecture.power);
  const maxRadiance = quantizeKeyNumber(
    preset?.maxRadiance ?? FRESNEL_RIM_PRESETS.architecture.maxRadiance,
  );
  return `fresnel-rim:${key}:${strength}:${power}:${maxRadiance}`;
}

export function buildFresnelRimGlsl(preset = FRESNEL_RIM_PRESETS.architecture) {
  const p = { ...FRESNEL_RIM_PRESETS.architecture, ...preset };
  const [orR, orG, orB] = p.orchidColor;
  const [cyR, cyG, cyB] = p.cyanColor;
  return `{
  vec3 cocoRimN = normalize( normal );
  vec3 cocoRimV = normalize( vViewPosition );
  float cocoRimNdotV = clamp( dot( cocoRimN, cocoRimV ), 0.0, 1.0 );
  float cocoRimTerm = pow( 1.0 - cocoRimNdotV, ${formatGlslFloat(p.power)} );
  float cocoRimMix = clamp( cocoRimN.x * 0.40 + cocoRimN.y * 0.25 + 0.50, 0.0, 1.0 );
  vec3 cocoRimTint = mix( vec3( ${formatGlslFloat(orR)}, ${formatGlslFloat(orG)}, ${formatGlslFloat(orB)} ), vec3( ${formatGlslFloat(cyR)}, ${formatGlslFloat(cyG)}, ${formatGlslFloat(cyB)} ), cocoRimMix );
  float cocoRimLuma = dot( max( outgoingLight, vec3( 0.0 ) ), vec3( 0.2126, 0.7152, 0.0722 ) );
  float cocoRimShadowMask = 1.0 - smoothstep( ${formatGlslFloat(p.lumaFadeStart)}, ${formatGlslFloat(p.lumaFadeEnd)}, cocoRimLuma );
  vec3 cocoRimRadiance = min( cocoRimTint * ( cocoRimTerm * ${formatGlslFloat(p.strength)} * cocoRimShadowMask ), vec3( ${formatGlslFloat(p.maxRadiance)} ) );
  outgoingLight += cocoRimRadiance;
}`;
}

/**
 * Patches a MeshStandardMaterial via onBeforeCompile with a view-dependent
 * twilight orchid-cyan Fresnel rim light while preserving any existing
 * onBeforeCompile and customProgramCacheKey hooks.
 */
export function applyFresnelRimShader(material, preset = FRESNEL_RIM_PRESETS.architecture) {
  if (!material?.isMeshStandardMaterial || material.transparent) {
    return material;
  }
  if (material.userData?.fresnelRimApplied || material.userData?.organicFoliageShaderApplied) {
    return material;
  }

  const rimKey = buildFresnelRimCacheKey(preset);
  const rimSnippet = buildFresnelRimGlsl(preset);
  const prevBeforeCompile = material.onBeforeCompile;
  const prevCacheKey = material.customProgramCacheKey;

  material.customProgramCacheKey = () => {
    const base =
      prevCacheKey && prevCacheKey !== THREE.Material.prototype.customProgramCacheKey
        ? prevCacheKey.call(material)
        : '';
    return base ? `${base}|${rimKey}` : rimKey;
  };

  material.onBeforeCompile = (shader, renderer) => {
    if (prevBeforeCompile && prevBeforeCompile !== THREE.Material.prototype.onBeforeCompile) {
      prevBeforeCompile.call(material, shader, renderer);
    }
    if (shader.fragmentShader.includes(OPAQUE_FRAGMENT_ANCHOR)) {
      shader.fragmentShader = shader.fragmentShader.replace(
        OPAQUE_FRAGMENT_ANCHOR,
        `${rimSnippet}\n${OPAQUE_FRAGMENT_ANCHOR}`,
      );
    }
  };

  material.userData = {
    ...material.userData,
    fresnelRimApplied: true,
    fresnelRimKey: rimKey,
  };
  return material;
}

/**
 * Applies the Fresnel rim shader to all eligible MeshStandardMaterial instances
 * on a scene subtree (intended to run AFTER optimizeInstancingAsync so static
 * batching material classification is not disrupted).
 */
export function applyFresnelRimToObject(
  root,
  preset = FRESNEL_RIM_PRESETS.architecture,
  options = {},
) {
  if (!root || typeof root.traverse !== 'function') return 0;
  const shouldApply = typeof options?.shouldApply === 'function' ? options.shouldApply : null;
  const visited = new Set();
  let patched = 0;

  const visitMaterial = (mat) => {
    if (!mat || visited.has(mat)) return;
    visited.add(mat);
    if (shouldApply && !shouldApply(mat)) return;
    const alreadyApplied = Boolean(mat.userData?.fresnelRimApplied);
    applyFresnelRimShader(mat, preset);
    if (!alreadyApplied && mat.userData?.fresnelRimApplied) {
      patched++;
    }
  };

  root.traverse((obj) => {
    if (!obj.isMesh || !obj.material) return;
    if (Array.isArray(obj.material)) {
      for (const mat of obj.material) visitMaterial(mat);
    } else {
      visitMaterial(obj.material);
    }
  });

  return patched;
}
