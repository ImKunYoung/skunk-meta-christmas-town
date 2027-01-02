import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import * as THREE from 'three';
import { gothicModules, overlays, wizardingModules } from '../shared/navigation.js';
import { applyAtmosphericFogShader } from '../src/atmospheric-fog-shader.js';
import { optimizeInstancingAsync } from '../src/city-batching.js';
import {
  applyPbrMacroVariationShader,
  applyPbrWorldSpaceShader,
  createCityPbrManager,
} from '../src/city-pbr.js';
import {
  applyCityTriplanarShader,
  CITY_TRIPLANAR_LUT_SIZE,
  CITY_TRIPLANAR_QUALITY,
  disposeCityTriplanarLuts,
  getCityTriplanarLutsAsync,
  hasCachedCityTriplanarLuts,
  NEUTRAL_CITY_TRIPLANAR_NOISE_LUT,
  SHARED_CITY_TRIPLANAR_UNIFORMS,
  syncCityTriplanarQuality,
} from '../src/city-triplanar.js';
import {
  applyContactAoEdgeWearShader,
  CITY_TERRACE_ELEVATIONS,
  CONTACT_AO_EDGE_WEAR_CACHE_KEY,
  isEligibleContactAoMaterial,
  SHARED_CONTACT_AO_TERRACE_UNIFORM,
} from '../src/contact-ao-edge-wear.js';
import { parseHardwareShadersOverride, resolveSoftwareRendererConfig } from '../src/diagnostics.js';
import { buildExpansionOverlays } from '../src/expansion-overlays.js';
import { applyFresnelRimShader, FRESNEL_RIM_PRESETS } from '../src/fresnel-rim.js';
import {
  buildGothicCastleModules,
  GOTHIC_DRAW_CALL_CEILING,
  GOTHIC_MATERIAL_CEILING,
} from '../src/gothic-castle-modules.js';
import { buildWizardingVillageModules } from '../src/wizarding-village-modules.js';

function compileMockShader(material) {
  const shader = {
    uniforms: {},
    vertexShader: THREE.ShaderLib.standard.vertexShader,
    fragmentShader: THREE.ShaderLib.standard.fragmentShader,
  };
  material.onBeforeCompile(shader, null);
  return shader;
}

test('CITY_TERRACE_ELEVATIONS covers canonical terrace elevations including upper Gothic decks and packs all 28 vec4 uniform values', () => {
  const district = JSON.parse(
    readFileSync(new URL('../shared/district.json', import.meta.url), 'utf8'),
  );
  const majorWalkFloors = [-3.6, 1.8, 2.7, 7.2, 12.6, 18.0, 23.4, 29.3, 32.9, 35.4, 45.0];
  for (const y of majorWalkFloors) {
    assert.ok(
      CITY_TERRACE_ELEVATIONS.includes(y),
      `expected CITY_TERRACE_ELEVATIONS to include major terrace elevation ${y}m`,
    );
  }
  assert.ok(district.overlays.length >= 65);
  assert.equal(CITY_TERRACE_ELEVATIONS.length, 28);
  assert.equal(SHARED_CONTACT_AO_TERRACE_UNIFORM.value.length, 7);
  const packed = SHARED_CONTACT_AO_TERRACE_UNIFORM.value.flatMap((v) => [v.x, v.y, v.z, v.w]);
  assert.deepEqual(packed, [...CITY_TERRACE_ELEVATIONS]);
  for (const gothicDeckY of [29.3, 32.9, 35.4, 45.0]) {
    assert.ok(
      packed.includes(gothicDeckY),
      `expected SHARED_CONTACT_AO_TERRACE_UNIFORM to include ${gothicDeckY}m`,
    );
  }
});

test('applyContactAoEdgeWearShader composes cleanly with city-pbr, city-triplanar, fresnel-rim, and atmospheric-fog without duplicate varyings or uniform redefinitions', () => {
  try {
    syncCityTriplanarQuality('high', 8);

    // 1. Static PBR material
    const pbrMat = new THREE.MeshStandardMaterial({ name: 'test-pbr', roughness: 0.8 });
    applyPbrMacroVariationShader(pbrMat);
    applyAtmosphericFogShader(pbrMat);
    applyFresnelRimShader(pbrMat, FRESNEL_RIM_PRESETS.architecture);

    assert.equal(pbrMat.userData.contactAoEdgeWearApplied, true);
    assert.equal(pbrMat.userData.contactAoEdgeWearMode, 'world-terrace');
    const pbrKey = pbrMat.customProgramCacheKey();
    assert.match(pbrKey, /city-pbr-macro/);
    assert.match(pbrKey, new RegExp(CONTACT_AO_EDGE_WEAR_CACHE_KEY));
    assert.match(pbrKey, /coco-atmospheric-fog-v1/);
    assert.match(pbrKey, /fresnel-rim:arch/);

    const pbrShader = compileMockShader(pbrMat);
    assert.equal((pbrShader.vertexShader.match(/batchingMatrix \*/g) ?? []).length, 1);
    assert.equal(pbrShader.vertexShader.includes('vContactWorldPos'), false);
    assert.equal(
      (pbrShader.fragmentShader.match(/uniform sampler2D uTriNoiseLut;/g) ?? []).length,
      1,
    );
    assert.match(pbrShader.fragmentShader, /#ifdef FLAT_SHADED/);
    assert.match(pbrShader.fragmentShader, /computeContactTerraceProximity/);
    assert.match(pbrShader.fragmentShader, /cocoCawWear/);
    assert.match(pbrShader.fragmentShader, /cocoCawAo/);
    assert.equal(
      pbrShader.uniforms.uContactAoStrength,
      SHARED_CITY_TRIPLANAR_UNIFORMS.uContactAoStrength,
    );
    assert.equal(
      pbrShader.uniforms.uEdgeWearStrength,
      SHARED_CITY_TRIPLANAR_UNIFORMS.uEdgeWearStrength,
    );
    assert.equal(pbrShader.uniforms.uContactTerraceYs, SHARED_CONTACT_AO_TERRACE_UNIFORM);

    // 2. Static triplanar material (flat-shaded and smooth-shaded)
    for (const flatShading of [true, false]) {
      const triMat = new THREE.MeshStandardMaterial({
        name: `test-tri-${flatShading ? 'flat' : 'smooth'}`,
        roughness: 0.78,
        flatShading,
      });
      applyCityTriplanarShader(triMat);
      applyAtmosphericFogShader(triMat);
      applyFresnelRimShader(triMat, FRESNEL_RIM_PRESETS.architecture);

      assert.equal(triMat.userData.contactAoEdgeWearApplied, true);
      const triShader = compileMockShader(triMat);
      assert.equal((triShader.vertexShader.match(/batchingMatrix \*/g) ?? []).length, 1);
      assert.equal(triShader.vertexShader.includes('vContactWorldPos'), false);
      assert.equal(
        (triShader.fragmentShader.match(/uniform sampler2D uTriNoiseLut;/g) ?? []).length,
        1,
        'must not redeclare uTriNoiseLut when composed with city-triplanar',
      );
      assert.equal(
        (triShader.fragmentShader.match(/uniform vec2 uTriMicroFade;/g) ?? []).length,
        1,
        'must not redeclare uTriMicroFade when composed with city-triplanar',
      );
      assert.equal(
        (triShader.fragmentShader.match(/uniform vec2 uTriMacroFade;/g) ?? []).length,
        1,
        'must not redeclare uTriMacroFade when composed with city-triplanar',
      );
      assert.match(triShader.fragmentShader, /#include <aomap_fragment>\n[\s\S]*cocoCawAo/);
    }
  } finally {
    syncCityTriplanarQuality('high', 8);
  }
});

test('isEligibleContactAoMaterial skips emissive-only and transparent materials while allowing accent-emissive trim when opted in', () => {
  const transparentMat = new THREE.MeshStandardMaterial({ transparent: true, opacity: 0.6 });
  assert.equal(isEligibleContactAoMaterial(transparentMat), false);

  const emissiveOnlyMat = new THREE.MeshStandardMaterial({
    emissive: new THREE.Color(0xffffff),
    emissiveIntensity: 1.25,
  });
  assert.equal(isEligibleContactAoMaterial(emissiveOnlyMat), false);

  const trimMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    emissive: new THREE.Color(0x3a2040),
    emissiveIntensity: 0.25,
    roughness: 0.45,
  });
  assert.equal(isEligibleContactAoMaterial(trimMat), false);
  assert.equal(isEligibleContactAoMaterial(trimMat, { allowAccentEmissive: true }), true);

  applyContactAoEdgeWearShader(transparentMat);
  assert.equal(transparentMat.userData?.contactAoEdgeWearApplied, undefined);
});

test('expansion overlays, Gothic castle modules, and Wizarding village modules apply world-terrace contact AO & primitive edge wear to opaque presets and skip emissive presets within budgets', () => {
  const assertDistrictMaterials = (root, expectedOpaqueCount, label) => {
    const seen = new Set();
    let opaquePatched = 0;
    let emissiveSkipped = 0;

    root.traverse((obj) => {
      if (!obj.isMesh || !obj.material) return;
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const mat of mats) {
        if (seen.has(mat)) continue;
        seen.add(mat);
        if (mat.userData?.pbrSet) {
          opaquePatched += 1;
          assert.equal(
            mat.userData.contactAoEdgeWearApplied,
            true,
            `${label} opaque preset (${mat.userData.pbrSet}) must apply contact AO & edge wear`,
          );
          assert.equal(
            mat.userData.contactAoEdgeWearMode,
            'world-terrace',
            `${label} opaque preset must use world-terrace contact AO mode`,
          );
          assert.equal(
            mat.userData.contactAoPrimitiveEdges,
            true,
            `${label} opaque preset must enable metric primitive box-edge wear`,
          );
          const key = mat.customProgramCacheKey();
          const cawIdx = key.indexOf(CONTACT_AO_EDGE_WEAR_CACHE_KEY);
          const fogIdx = key.indexOf('coco-atmospheric-fog-v1');
          assert.ok(
            cawIdx >= 0 && fogIdx > cawIdx,
            `${label} contact AO must compose before atmospheric fog`,
          );

          const shader = compileMockShader(mat);
          assert.equal(
            shader.vertexShader.includes('vContactLocalY = position.y'),
            false,
            `${label} must not emit unscaled vContactLocalY = position.y`,
          );
          assert.equal(
            shader.fragmentShader.includes('cocoCawLocalBase'),
            false,
            `${label} must not darken mid-air blocks with object-base AO`,
          );
          assert.match(shader.vertexShader, /varying vec3 vContactLocalPos;/);
          assert.match(shader.vertexShader, /varying vec3 vContactBoxScale;/);
          assert.match(shader.vertexShader, /varying vec3 vContactLocalN;/);
          assert.match(shader.vertexShader, /mat3 cocoCawBasis = mat3\( modelMatrix \);/);
          assert.match(shader.fragmentShader, /cocoCawBoxEdge/);
          assert.match(shader.fragmentShader, /computeContactTerraceProximity/);
          assert.match(shader.fragmentShader, /cocoCawWear/);
        } else {
          emissiveSkipped += 1;
          assert.equal(
            mat.userData?.contactAoEdgeWearApplied,
            undefined,
            `${label} emissive preset must skip contact AO & edge wear`,
          );
        }
      }
    });

    assert.ok(
      opaquePatched >= expectedOpaqueCount,
      `${label}: expected at least ${expectedOpaqueCount} opaque patched materials, got ${opaquePatched}`,
    );
    assert.ok(emissiveSkipped >= 1, `${label}: expected emissive material to be skipped`);
  };

  const overlayScene = new THREE.Scene();
  const overlayHandle = buildExpansionOverlays(overlayScene, overlays);
  assertDistrictMaterials(overlayHandle.group, 3, 'expansion-overlays');
  overlayHandle.dispose();

  const gothicScene = new THREE.Scene();
  const gothicHandle = buildGothicCastleModules(gothicScene, gothicModules);
  assertDistrictMaterials(gothicHandle.group, 3, 'gothic-castle');
  const gothicStats = gothicHandle.getStats();
  assert.equal(GOTHIC_MATERIAL_CEILING, 4);
  assert.equal(GOTHIC_DRAW_CALL_CEILING, 32);
  assert.ok(gothicStats.drawCalls <= GOTHIC_DRAW_CALL_CEILING);
  assert.ok(gothicStats.sharedMaterials <= GOTHIC_MATERIAL_CEILING);
  gothicHandle.dispose();

  const wizardingScene = new THREE.Scene();
  const wizardingHandle = buildWizardingVillageModules(wizardingScene, wizardingModules);
  assertDistrictMaterials(wizardingHandle.group, 5, 'wizarding-village');
  wizardingHandle.dispose();
});

test('object-base mode emits world-scale metric base height (0.0m to 0.85m) instead of unscaled position.y', () => {
  const mat = new THREE.MeshStandardMaterial({ name: 'metric-object-base', roughness: 0.8 });
  applyContactAoEdgeWearShader(mat, { mode: 'object-base', primitiveEdges: true });
  const shader = compileMockShader(mat);

  assert.equal(shader.vertexShader.includes('vContactLocalY'), false);
  assert.match(shader.vertexShader, /varying float vContactBaseHeight;/);
  assert.match(shader.vertexShader, /mat3 cocoCawBasis = mat3\( modelMatrix \);/);
  assert.match(shader.vertexShader, /cocoCawBasis = cocoCawBasis \* mat3\( instanceMatrix \);/);
  assert.match(shader.vertexShader, /cocoCawBasis = cocoCawBasis \* mat3\( batchingMatrix \);/);
  assert.match(
    shader.vertexShader,
    /vContactBaseHeight = \( position\.y \+ 0\.5 \) \* cocoCawScale\.y;/,
  );
  assert.match(
    shader.fragmentShader,
    /smoothstep\( 0\.0, 0\.85, max\( vContactBaseHeight, 0\.0 \) \)/,
  );
  assert.match(shader.fragmentShader, /cocoCawBoxEdge/);
  assert.match(shader.fragmentShader, /cocoCawRidgeEdge/);
});

test('compiling PBR and runtime district shaders on low preset or softwareRenderer keeps LUTs unallocated and binds 1x1 neutral placeholder until async bake completes on medium/high', async () => {
  try {
    for (const cfg of [
      { label: 'low preset', preset: 'low', softwareRenderer: false },
      { label: 'softwareRenderer', preset: 'high', softwareRenderer: true },
    ]) {
      disposeCityTriplanarLuts();
      syncCityTriplanarQuality(cfg.preset, 8, { softwareRenderer: cfg.softwareRenderer });
      assert.equal(hasCachedCityTriplanarLuts(), false);
      assert.equal(
        SHARED_CITY_TRIPLANAR_UNIFORMS.uTriNoiseLut.value,
        NEUTRAL_CITY_TRIPLANAR_NOISE_LUT,
      );
      assert.equal(NEUTRAL_CITY_TRIPLANAR_NOISE_LUT.image.width, 1);
      assert.equal(NEUTRAL_CITY_TRIPLANAR_NOISE_LUT.image.height, 1);

      const pbrMat = new THREE.MeshStandardMaterial({ name: `pbr-${cfg.label}`, roughness: 0.8 });
      applyPbrWorldSpaceShader(pbrMat);
      const pbrShader = compileMockShader(pbrMat);

      const gothicScene = new THREE.Scene();
      const gothicHandle = buildGothicCastleModules(gothicScene, gothicModules.slice(0, 2));
      const districtShaders = [];
      const seen = new Set();
      gothicHandle.group.traverse((obj) => {
        if (!obj.isMesh || !obj.material) return;
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const m of mats) {
          if (seen.has(m) || !m.userData?.contactAoEdgeWearApplied) continue;
          seen.add(m);
          districtShaders.push(compileMockShader(m));
        }
      });
      gothicHandle.dispose();

      assert.ok(districtShaders.length >= 1, `${cfg.label}: expected patched district shaders`);
      assert.equal(
        hasCachedCityTriplanarLuts(),
        false,
        `${cfg.label}: compileMockShader must not synchronously allocate triplanar LUTs`,
      );
      for (const s of [pbrShader, ...districtShaders]) {
        assert.equal(s.uniforms.uTriNoiseLut, SHARED_CITY_TRIPLANAR_UNIFORMS.uTriNoiseLut);
        assert.equal(s.uniforms.uTriNoiseLut.value, NEUTRAL_CITY_TRIPLANAR_NOISE_LUT);
      }

      const skipped = await getCityTriplanarLutsAsync();
      assert.equal(
        skipped,
        null,
        `${cfg.label}: getCityTriplanarLutsAsync must skip baking completely`,
      );
      assert.equal(hasCachedCityTriplanarLuts(), false);
      assert.equal(
        SHARED_CITY_TRIPLANAR_UNIFORMS.uTriNoiseLut.value,
        NEUTRAL_CITY_TRIPLANAR_NOISE_LUT,
      );
    }

    // Upgrading to medium/high swaps SHARED_CITY_TRIPLANAR_UNIFORMS.uTriNoiseLut.value without recompiling
    disposeCityTriplanarLuts();
    syncCityTriplanarQuality('low', 8);
    const upgradeMat = new THREE.MeshStandardMaterial({ name: 'upgrade-pbr', roughness: 0.8 });
    applyPbrWorldSpaceShader(upgradeMat);
    const keyBefore = upgradeMat.customProgramCacheKey();
    const versionBefore = upgradeMat.version;
    const compiledShader = compileMockShader(upgradeMat);
    assert.equal(compiledShader.uniforms.uTriNoiseLut.value, NEUTRAL_CITY_TRIPLANAR_NOISE_LUT);

    syncCityTriplanarQuality('medium', 4);
    const bakedLuts = await getCityTriplanarLutsAsync({
      frameBudgetMs: 100,
      yieldFrame: () => Promise.resolve(),
    });
    assert.ok(bakedLuts, 'medium preset must complete async LUT baking');
    assert.equal(hasCachedCityTriplanarLuts(), true);
    assert.equal(bakedLuts.noiseLut.image.width, CITY_TRIPLANAR_LUT_SIZE);
    assert.equal(bakedLuts.noiseLut.image.height, CITY_TRIPLANAR_LUT_SIZE);
    assert.equal(SHARED_CITY_TRIPLANAR_UNIFORMS.uTriNoiseLut.value, bakedLuts.noiseLut);
    assert.equal(
      compiledShader.uniforms.uTriNoiseLut.value,
      bakedLuts.noiseLut,
      'already-compiled shaders must receive the 256x256 LUT via shared uniform swap',
    );
    assert.equal(upgradeMat.customProgramCacheKey(), keyBefore);
    assert.equal(upgradeMat.version, versionBefore);
  } finally {
    syncCityTriplanarQuality('high', 8);
  }
});

test('syncCityTriplanarQuality updates contact AO and edge wear uniforms across presets and softwareRenderer without recompilation', () => {
  try {
    const mat = new THREE.MeshStandardMaterial({ name: 'preset-test', roughness: 0.8 });
    applyPbrWorldSpaceShader(mat);
    const keyBefore = mat.customProgramCacheKey();
    const versionBefore = mat.version;

    syncCityTriplanarQuality('low', 8);
    assert.equal(
      SHARED_CITY_TRIPLANAR_UNIFORMS.uContactAoStrength.value,
      CITY_TRIPLANAR_QUALITY.low.contactAoStrength,
    );
    assert.equal(
      SHARED_CITY_TRIPLANAR_UNIFORMS.uEdgeWearStrength.value,
      CITY_TRIPLANAR_QUALITY.low.edgeWearStrength,
    );
    assert.equal(SHARED_CITY_TRIPLANAR_UNIFORMS.uContactAoStrength.value, 0);
    assert.equal(SHARED_CITY_TRIPLANAR_UNIFORMS.uEdgeWearStrength.value, 0);

    syncCityTriplanarQuality('medium', 4);
    assert.equal(
      SHARED_CITY_TRIPLANAR_UNIFORMS.uContactAoStrength.value,
      CITY_TRIPLANAR_QUALITY.medium.contactAoStrength,
    );
    assert.equal(
      SHARED_CITY_TRIPLANAR_UNIFORMS.uEdgeWearStrength.value,
      CITY_TRIPLANAR_QUALITY.medium.edgeWearStrength,
    );

    syncCityTriplanarQuality('high', 8, { softwareRenderer: true });
    assert.equal(SHARED_CITY_TRIPLANAR_UNIFORMS.uContactAoStrength.value, 0);
    assert.equal(SHARED_CITY_TRIPLANAR_UNIFORMS.uEdgeWearStrength.value, 0);

    syncCityTriplanarQuality('high', 8);
    assert.equal(SHARED_CITY_TRIPLANAR_UNIFORMS.uContactAoStrength.value, 1);
    assert.equal(SHARED_CITY_TRIPLANAR_UNIFORMS.uEdgeWearStrength.value, 1);

    assert.equal(
      mat.customProgramCacheKey(),
      keyBefore,
      'preset switches must not change program cache key',
    );
    assert.equal(mat.version, versionBefore, 'preset switches must not bump material.version');
  } finally {
    syncCityTriplanarQuality('high', 8);
  }
});

test('static PBR batches remain mergeable in optimizeInstancingAsync without premature triplanar LUT allocation on low preset', async () => {
  disposeCityTriplanarLuts();
  const root = new THREE.Group();
  const geo = new THREE.BoxGeometry(2, 2, 2);
  const m1 = new THREE.MeshStandardMaterial({ name: 'pbr-a', roughness: 0.8 });
  m1.userData = { pbrSet: 'masonry' };
  const m2 = new THREE.MeshStandardMaterial({ name: 'pbr-b', roughness: 0.8 });
  m2.userData = { pbrSet: 'masonry' };
  root.add(new THREE.Mesh(geo, m1), new THREE.Mesh(geo, m2));

  const pbr = createCityPbrManager({
    renderer: { capabilities: { getMaxAnisotropy: () => 8 } },
    maxAnisotropy: 8,
  });
  await pbr.applyToScene(root);
  await optimizeInstancingAsync(root, { graphicsPreset: 'low' });

  assert.equal(
    hasCachedCityTriplanarLuts(),
    false,
    'optimizeInstancingAsync on low preset with PBR meshes must not allocate triplanar LUTs eagerly',
  );

  let mergedBatches = 0;
  root.traverse((obj) => {
    if (obj.isBatchedMesh) {
      mergedBatches += 1;
      assert.equal(obj.material.userData?.pbrWorldSpaceShaderApplied, true);
      assert.equal(obj.material.userData?.contactAoEdgeWearApplied, true);
    }
  });
  assert.equal(
    mergedBatches,
    1,
    'identical PBR masonry materials must still merge into a single BatchedMesh',
  );

  pbr.dispose();
  geo.dispose();
});

test('Contact AO fragment shader uses strictly monotonic smoothstep bounds, calibrated floor >= 0.62, and indirect-only attenuation', () => {
  const configs = [
    { mode: 'world-terrace', primitiveEdges: false },
    { mode: 'world-terrace', primitiveEdges: true },
    { mode: 'object-base', primitiveEdges: false },
    { mode: 'object-base', primitiveEdges: true },
  ];

  for (const cfg of configs) {
    const label = `${cfg.mode}${cfg.primitiveEdges ? '+prim' : ''}`;
    const mat = new THREE.MeshStandardMaterial({ name: `ao-cal-${label}`, roughness: 0.8 });
    applyContactAoEdgeWearShader(mat, cfg);
    const shader = compileMockShader(mat);
    const frag = shader.fragmentShader;

    // Every numeric smoothstep(edge0, edge1, x) in the injected Contact AO / edge wear shader must have edge0 < edge1.
    const smoothstepMatches = [
      ...frag.matchAll(/smoothstep\(\s*([+-]?\d+(?:\.\d+)?)\s*,\s*([+-]?\d+(?:\.\d+)?)\s*,/g),
    ];
    assert.ok(
      smoothstepMatches.length >= 6,
      `${label}: expected numeric smoothstep calls in fragment shader`,
    );
    for (const match of smoothstepMatches) {
      const edge0 = Number(match[1]);
      const edge1 = Number(match[2]);
      assert.ok(
        edge0 < edge1,
        `${label}: smoothstep(${match[1]}, ${match[2]}, ...) must have strictly increasing bounds`,
      );
    }

    // Underside mask uses inverted smoothstep result with monotonic bounds (-0.85, 0.18).
    assert.match(frag, /1\.0\s*-\s*smoothstep\(\s*-0\.85\s*,\s*0\.18\s*,\s*cocoCawWorldN\.y\s*\)/);

    // cocoCawAo minimum floor is raised to >= 0.62 (target 0.62..0.68).
    const aoFloorMatch = frag.match(
      /float cocoCawAo = clamp\(\s*1\.0 - cocoCawOccl \* uContactAoStrength \* cocoCawMacroFade,\s*([0-9.]+),\s*1\.0\s*\);/,
    );
    assert.ok(aoFloorMatch, `${label}: expected calibrated cocoCawAo clamp`);
    const aoFloor = Number(aoFloorMatch[1]);
    assert.ok(
      aoFloor >= 0.62 && aoFloor <= 0.68,
      `${label}: expected cocoCawAo floor in [0.62, 0.68], got ${aoFloor}`,
    );

    // cocoCawOccl maximum clamp is lowered to stack safely with PBR aoMap.
    const occlClampMatch = frag.match(
      /float cocoCawOccl = clamp\([^,]+,\s*0\.0,\s*([0-9.]+)\s*\);/,
    );
    assert.ok(occlClampMatch, `${label}: expected cocoCawOccl clamp`);
    const occlMax = Number(occlClampMatch[1]);
    assert.ok(
      occlMax > 0.2 && occlMax <= 0.38,
      `${label}: expected cocoCawOccl max clamp in (0.2, 0.38], got ${occlMax}`,
    );

    // Contact AO attenuates indirect diffuse & indirect specular only, never directDiffuse.
    assert.equal(
      frag.includes('reflectedLight.directDiffuse *='),
      false,
      `${label}: Contact AO must not attenuate reflectedLight.directDiffuse`,
    );
    assert.match(frag, /reflectedLight\.indirectDiffuse \*=/);
    assert.match(frag, /reflectedLight\.indirectSpecular \*=/);
  }
});

test('hardwareShaders URL query override bypasses softwareRenderer shader gating while preserving detectedSoftwareRenderer for anisotropy capping', () => {
  const swiftshader = {
    webgl2: true,
    renderer: 'ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device))',
  };
  const hardwareGpu = {
    webgl2: true,
    renderer: 'ANGLE (NVIDIA, NVIDIA GeForce RTX 4070 Direct3D11)',
  };

  assert.equal(parseHardwareShadersOverride(''), false);
  assert.equal(parseHardwareShadersOverride('?x=59&z=120&floor=-3.6&yaw=0'), false);
  assert.equal(parseHardwareShadersOverride('?hardwareShaders=0'), false);
  assert.equal(parseHardwareShadersOverride('?hardwareShaders=false'), false);
  assert.equal(parseHardwareShadersOverride('?hardwareShaders=1'), true);
  assert.equal(
    parseHardwareShadersOverride('?x=59&z=120&floor=-3.6&yaw=0&hardwareShaders=1'),
    true,
  );
  assert.equal(parseHardwareShadersOverride('?hardwareShaders=true'), true);

  // Default SwiftShader keeps softwareRenderer=true.
  assert.deepEqual(
    resolveSoftwareRendererConfig(swiftshader, { search: '?x=59&z=120&floor=-3.6&yaw=0' }),
    {
      detectedSoftwareRenderer: true,
      forceHardwareShaders: false,
      softwareRenderer: true,
    },
  );

  // Opt-in hardwareShaders=1 sets softwareRenderer=false while keeping detectedSoftwareRenderer=true.
  assert.deepEqual(
    resolveSoftwareRendererConfig(swiftshader, {
      search: '?x=59&z=120&floor=-3.6&yaw=0&hardwareShaders=1',
    }),
    {
      detectedSoftwareRenderer: true,
      forceHardwareShaders: true,
      softwareRenderer: false,
    },
  );

  // Hardware GPU always keeps detectedSoftwareRenderer=false and softwareRenderer=false.
  assert.deepEqual(resolveSoftwareRendererConfig(hardwareGpu, { search: '' }), {
    detectedSoftwareRenderer: false,
    forceHardwareShaders: false,
    softwareRenderer: false,
  });
});
