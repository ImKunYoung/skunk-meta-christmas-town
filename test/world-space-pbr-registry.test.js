import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import * as THREE from 'three';
import { benches, gothicModules, overlays, wizardingModules } from '../shared/navigation.js';
import { computeRuntimeBenchBounds, RUNTIME_BENCH_BOUNDS } from '../shared/overlay-specs.js';
import { boneMat } from '../src/calavera.js';
import {
  disposeCharacterPbrTextures,
  getCharacterPbrAnisotropy,
  getCharacterPbrTextures,
  setCharacterPbrAnisotropy,
} from '../src/character-pbr-textures.js';
import {
  CITY_PBR_TEXTURE_SIZE,
  disposeSharedCityPbrSets,
  getSharedCityPbrTextures,
} from '../src/city-pbr.js';
import { buildExpansionOverlays, createRuntimeBenches } from '../src/expansion-overlays.js';
import { buildGothicCastleModules } from '../src/gothic-castle-modules.js';
import { GRAPHICS_PRESETS } from '../src/graphics.js';
import { setRuntimePbrAnisotropy, setRuntimeSoftwareRenderer } from '../src/texture-filtering.js';
import { buildTrolleyTemplateGeometries, createTransitSystem } from '../src/transit.js';
import { buildWizardingVillageModules } from '../src/wizarding-village-modules.js';

function collectCharacterPbrTextures(bundle) {
  return [
    bundle.fabric.map,
    bundle.fabric.roughnessMap,
    bundle.fabric.bumpMap,
    bundle.bone.map,
    bundle.bone.roughnessMap,
    bundle.bone.bumpMap,
    bundle.leather.roughnessMap,
    bundle.leather.bumpMap,
    bundle.straw.map,
    bundle.straw.roughnessMap,
    bundle.straw.bumpMap,
    bundle.wood.map,
    bundle.wood.roughnessMap,
    bundle.wood.bumpMap,
    bundle.brushedMetal.roughnessMap,
    bundle.brushedMetal.bumpMap,
    bundle.contactShadow,
  ];
}

test('all 17 character-pbr-textures DataTextures follow active anisotropy across presets, GPU clamping, and rebinds', () => {
  try {
    setRuntimeSoftwareRenderer(false);
    setRuntimePbrAnisotropy(GRAPHICS_PRESETS.high.anisotropy, 16);
    const bundle = getCharacterPbrTextures();
    const all17 = collectCharacterPbrTextures(bundle);
    assert.equal(all17.length, 17);
    assert.equal(getCharacterPbrAnisotropy(), 8);
    for (const tex of all17) {
      assert.equal(tex.anisotropy, 8, 'expected high preset anisotropy 8 on initial creation');
    }

    // Switch to medium (4) and low (2)
    setCharacterPbrAnisotropy(GRAPHICS_PRESETS.medium.anisotropy, 16);
    for (const tex of all17) {
      assert.equal(tex.anisotropy, 4, 'expected medium preset anisotropy 4');
    }
    setRuntimePbrAnisotropy(GRAPHICS_PRESETS.low.anisotropy, 16);
    for (const tex of all17) {
      assert.equal(tex.anisotropy, 2, 'expected low preset anisotropy 2');
    }

    // Clamp to hardware max (e.g. 4 when high requests 8)
    setRuntimePbrAnisotropy(GRAPHICS_PRESETS.high.anisotropy, 4);
    for (const tex of all17) {
      assert.equal(tex.anisotropy, 4, 'expected GPU max anisotropy clamp to 4');
    }

    // Dispose and rebind preserves active anisotropy on all 17 freshly allocated DataTextures
    disposeCharacterPbrTextures();
    const rebound = getCharacterPbrTextures();
    const rebound17 = collectCharacterPbrTextures(rebound);
    for (const tex of rebound17) {
      assert.equal(
        tex.anisotropy,
        4,
        'rebound character PBR textures must inherit active anisotropy',
      );
    }
  } finally {
    setRuntimeSoftwareRenderer(false);
    setRuntimePbrAnisotropy(1);
  }
});

test('architectural districts and cable boarding platforms bind 256x256 city PBR sets with world-space shader and zero bone maps', () => {
  try {
    setRuntimeSoftwareRenderer(false);
    setRuntimePbrAnisotropy(GRAPHICS_PRESETS.high.anisotropy, 16);
    const charBundle = getCharacterPbrTextures();
    const boneTextures = new Set([
      charBundle.bone.map,
      charBundle.bone.roughnessMap,
      charBundle.bone.bumpMap,
    ]);

    const assertArchitecturalScene = (root, expectedSets, label) => {
      const seenSets = new Set();
      root.traverse((obj) => {
        if (!obj.isMesh || !obj.material) return;
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const mat of mats) {
          for (const slot of ['map', 'roughnessMap', 'bumpMap', 'normalMap', 'aoMap']) {
            assert.equal(
              boneTextures.has(mat[slot]),
              false,
              `${label} material must never bind bone texture in ${slot}`,
            );
          }
          const pbrSet = mat.userData?.pbrSet;
          if (pbrSet) {
            seenSets.add(pbrSet);
            assert.equal(
              mat.userData.pbrWorldSpaceShaderApplied,
              true,
              `${label} (${pbrSet}) must apply world-space PBR shader`,
            );
            assert.equal(mat.map.image.width, CITY_PBR_TEXTURE_SIZE);
            assert.equal(mat.map.image.height, CITY_PBR_TEXTURE_SIZE);
            assert.equal(mat.map.anisotropy, 8);
            assert.ok(mat.normalMap, `${label} (${pbrSet}) must bind normalMap`);
            assert.ok(mat.roughnessMap, `${label} (${pbrSet}) must bind ORM roughnessMap`);
            assert.ok(mat.aoMap, `${label} (${pbrSet}) must bind ORM aoMap`);

            const mockShader = {
              vertexShader: THREE.ShaderLib.standard.vertexShader,
              fragmentShader: THREE.ShaderLib.standard.fragmentShader,
            };
            mat.onBeforeCompile(mockShader, null);
            assert.match(mockShader.vertexShader, /varying vec3 vCocoWorldPos;/);
            assert.match(mockShader.fragmentShader, /cocoWorldUv/);
            assert.match(mockShader.fragmentShader, /uFogHeightFalloff/);
          }
        }
      });
      for (const expected of expectedSets) {
        assert.ok(seenSets.has(expected), `${label} must bind city-pbr set "${expected}"`);
      }
    };

    const overlayScene = new THREE.Scene();
    const overlayHandle = buildExpansionOverlays(overlayScene, overlays);
    assertArchitecturalScene(overlayHandle.group, ['masonry', 'metal'], 'expansion-overlays');
    overlayHandle.dispose();

    const gothicScene = new THREE.Scene();
    const gothicHandle = buildGothicCastleModules(gothicScene, gothicModules);
    assertArchitecturalScene(gothicHandle.group, ['masonry', 'metal'], 'gothic-castle');
    gothicHandle.dispose();

    const wizardingScene = new THREE.Scene();
    const wizardingHandle = buildWizardingVillageModules(wizardingScene, wizardingModules);
    assertArchitecturalScene(
      wizardingHandle.group,
      ['paving', 'masonry', 'wood', 'metal'],
      'wizarding-village',
    );
    wizardingHandle.dispose();

    // Character skull-bone stays on bone PBR
    assert.equal(boneMat.map, charBundle.bone.map);
  } finally {
    setRuntimeSoftwareRenderer(false);
    setRuntimePbrAnisotropy(1);
  }
});

test('softwareRenderer fallback clamps runtime PBR anisotropy to 1 and skips normal/ORM maps', () => {
  try {
    disposeSharedCityPbrSets();
    setRuntimeSoftwareRenderer(true);
    setRuntimePbrAnisotropy(GRAPHICS_PRESETS.high.anisotropy, 16);

    const overlayScene = new THREE.Scene();
    const overlayHandle = buildExpansionOverlays(overlayScene, overlays.slice(0, 3));
    let checked = 0;
    overlayHandle.group.traverse((obj) => {
      if (!obj.isMesh || !obj.material?.userData?.pbrSet) return;
      checked += 1;
      const mat = obj.material;
      assert.ok(mat.map, 'software renderer must still bind albedo map');
      assert.equal(mat.map.anisotropy, 1, 'software renderer must clamp anisotropy to 1');
      assert.equal(mat.normalMap, null, 'software renderer must omit normalMap');
      assert.equal(mat.roughnessMap, null, 'software renderer must omit roughnessMap');
      assert.equal(mat.aoMap, null, 'software renderer must omit aoMap');
      assert.equal(mat.userData.pbrWorldSpaceShaderApplied, true);
      assert.equal(Boolean(mat.userData.pbrMacroShaderApplied), false);
    });
    assert.ok(checked > 0, 'expected software-renderer overlay materials to be verified');
    for (const tex of getSharedCityPbrTextures()) {
      assert.equal(tex.anisotropy, 1);
    }
    overlayHandle.dispose();
  } finally {
    disposeSharedCityPbrSets();
    setRuntimeSoftwareRenderer(false);
    setRuntimePbrAnisotropy(1);
  }
});

test('transit vehicles use face-scaled 2.0 m/tile local UVs, bind PBR maps to roof/ivory/stripe/accent, and platforms use world-space paving', () => {
  try {
    setRuntimeSoftwareRenderer(false);
    setRuntimePbrAnisotropy(GRAPHICS_PRESETS.high.anisotropy, 16);

    const templates = buildTrolleyTemplateGeometries();
    // wood-deck is 2.42 x 0.16 x 8.2m; at 2.0 m/tile top face spans U=1.21, V=4.10 (zero 3.39:1 stretch)
    const woodUv = templates.wood.attributes.uv;
    let maxU = 0;
    let maxV = 0;
    for (let i = 0; i < woodUv.count; i++) {
      maxU = Math.max(maxU, woodUv.getX(i));
      maxV = Math.max(maxV, woodUv.getY(i));
    }
    assert.ok(
      Math.abs(maxU - 8.2 / 2.0) < 0.05 || Math.abs(maxV - 8.2 / 2.0) < 0.05,
      'expected 8.2m wood-deck to span ~4.1 UV tiles at 2.0 m/tile',
    );
    for (const geo of Object.values(templates)) geo.dispose();

    const charBundle = getCharacterPbrTextures();
    const scene = new THREE.Scene();
    const transit = createTransitSystem(scene);
    assert.ok(Array.isArray(transit.textureTargets) && transit.textureTargets.length > 0);

    const mats = transit.textureTargets;
    const roofMat = mats.find((m) => m.color.getHex() === 0x3a2648);
    const ivoryMat = mats.find((m) => m.color.getHex() === 0xfff0cc);
    const stripeMat = mats.find((m) =>
      m.customProgramCacheKey?.().includes('transit-instanced-emissive-stripe'),
    );
    const accentMats = mats.filter((m) => m.emissiveIntensity === 0.85);
    const platformDeckMesh = scene.getObjectByName('cable-boarding-platforms');

    assert.ok(
      roofMat?.map && roofMat?.normalMap && roofMat?.roughnessMap,
      'trolley roof must bind PBR maps',
    );
    assert.equal(
      Boolean(roofMat.userData?.pbrWorldSpaceShaderApplied),
      false,
      'moving trolley roof must not use world-space projection',
    );

    assert.equal(
      ivoryMat?.map,
      charBundle.bone.map,
      'conductor ivory must bind skull-bone albedo map',
    );
    assert.equal(ivoryMat?.roughnessMap, charBundle.bone.roughnessMap);

    assert.ok(
      stripeMat?.map && stripeMat?.normalMap && stripeMat?.roughnessMap,
      'stripeMat must bind PBR maps',
    );
    assert.equal(Boolean(stripeMat.userData?.pbrWorldSpaceShaderApplied), false);

    assert.ok(accentMats.length > 0, 'expected cable car accent materials');
    for (const accentMat of accentMats) {
      assert.ok(
        accentMat.map && accentMat.normalMap && accentMat.roughnessMap,
        'accentMat must bind PBR maps',
      );
      assert.equal(Boolean(accentMat.userData?.pbrWorldSpaceShaderApplied), false);
    }

    assert.ok(platformDeckMesh, 'expected cable-boarding-platforms mesh');
    assert.equal(platformDeckMesh.material.userData?.pbrSet, 'paving');
    assert.equal(platformDeckMesh.material.userData?.pbrWorldSpaceShaderApplied, true);
    assert.notEqual(platformDeckMesh.material.map, charBundle.bone.map);

    transit.dispose();
  } finally {
    setRuntimeSoftwareRenderer(false);
    setRuntimePbrAnisotropy(1);
  }
});

test('createRuntimeBenches renders 5 distinct surface material groups with emissive amber lantern glass and preserves bounds', () => {
  try {
    setRuntimeSoftwareRenderer(false);
    setRuntimePbrAnisotropy(GRAPHICS_PRESETS.high.anisotropy, 16);

    const scene = new THREE.Scene();
    const handle = createRuntimeBenches(scene, benches);
    assert.ok(handle);
    assert.equal(handle.count, 50);
    assert.equal(handle.mesh.geometry.groups.length, 5, 'expected 5 geometry material groups');
    assert.ok(Array.isArray(handle.mesh.material) && handle.mesh.material.length === 5);

    const [woodMat, fabricMat, ironMat, trimMat, lanternMat] = handle.mesh.material;
    assert.equal(woodMat.userData.pbrSet, 'wood');
    assert.equal(fabricMat.userData.pbrSet, 'fabric');
    assert.equal(ironMat.userData.pbrSet, 'metal');
    assert.equal(trimMat.userData.pbrSet, 'metal');
    assert.ok(ironMat.metalness >= 0.7 && trimMat.metalness >= 0.75);
    assert.equal(lanternMat.emissive.getHex(), 0xffbe55);
    assert.ok(lanternMat.emissiveIntensity >= 1.0);
    assert.equal(lanternMat.userData.altitudeFogEmissive, true);

    // Bounds unchanged
    assert.deepEqual(computeRuntimeBenchBounds(), RUNTIME_BENCH_BOUNDS);
    handle.dispose();
  } finally {
    setRuntimeSoftwareRenderer(false);
    setRuntimePbrAnisotropy(1);
  }
});

test('world.js wires runtime PBR anisotropy registry, cityPbr updates, and runtime surfaceTextureTargets', () => {
  const worldSource = readFileSync(new URL('../src/world.js', import.meta.url), 'utf8');
  assert.match(worldSource, /setRuntimeSoftwareRenderer\(softwareRenderer\);/);
  assert.match(
    worldSource,
    /function applyTextureFiltering\(\)\s*\{[\s\S]*?setRuntimePbrAnisotropy\(effectiveAnisotropy,\s*effectiveMaxAnisotropy\);[\s\S]*?cityPbr\?\.setMaxAnisotropy\(effectiveAnisotropy\);/,
  );
  assert.match(worldSource, /registerSurfaceTextureTarget\(expansionOverlays\.group\);/);
  assert.match(worldSource, /registerSurfaceTextureTarget\(runtimeBenches\.mesh\);/);
  assert.match(worldSource, /registerSurfaceTextureTarget\(rt\.group\);/);
  assert.match(worldSource, /registerSurfaceTextureTarget\(system\.textureTargets\);/);
});
