import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
import { benches, gothicModules, overlays, wizardingModules } from '../shared/navigation.js';
import { boneMat, cheekMat, eyeMat, pantsMat, shoeMat } from '../src/calavera.js';
import { createCharacter, createCharacterSystem } from '../src/character.js';
import {
  acquireCharacterPbrLifecycle,
  getCharacterPbrLifecycleRefCount,
  releaseCharacterPbrLifecycle,
} from '../src/character-pbr-lifecycle.js';
import {
  contactShadowGeo,
  contactShadowMat,
  disposeCharacterPbrTextures,
  getCharacterPbrTextures,
  getContactShadowResources,
} from '../src/character-pbr-textures.js';
import { buildExpansionOverlays, createRuntimeBenches } from '../src/expansion-overlays.js';
import { buildGothicCastleModules } from '../src/gothic-castle-modules.js';
import '../src/i18n.js';
import { createNpcSystem } from '../src/npcs.js';
import { createTransitSystem } from '../src/transit.js';
import { buildWizardingVillageModules } from '../src/wizarding-village-modules.js';
import { withMockDom } from './helpers/mock-dom.js';

function assertHasPixelVariation(tex, label) {
  assert.ok(tex instanceof THREE.DataTexture, `${label} must be a DataTexture`);
  const { data, width, height } = tex.image;
  assert.equal(width, 64, `${label} width must be 64`);
  assert.equal(height, 64, `${label} height must be 64`);
  assert.equal(data.length, width * height * 4, `${label} must have RGBA byte buffer`);
  let minV = 255;
  let maxV = 0;
  for (let i = 0; i < data.length; i += 4) {
    if (data[i] < minV) minV = data[i];
    if (data[i] > maxV) maxV = data[i];
  }
  assert.ok(
    maxV - minV >= 15,
    `${label} must contain non-flat procedural variation (${minV}..${maxV})`,
  );
}

test('getCharacterPbrTextures generates deterministic, cached DataTextures with correct color spaces in headless Node', () => {
  assert.equal(typeof globalThis.document, 'undefined', 'must run without DOM/canvas polyfill');

  const first = getCharacterPbrTextures();
  const second = getCharacterPbrTextures();
  assert.equal(first, second, 'repeated calls must return cached texture bundle');

  // Albedo maps use SRGBColorSpace
  for (const [name, tex] of [
    ['fabric.map', first.fabric.map],
    ['bone.map', first.bone.map],
    ['straw.map', first.straw.map],
    ['wood.map', first.wood.map],
  ]) {
    assert.equal(tex.colorSpace, THREE.SRGBColorSpace, `${name} must use SRGBColorSpace`);
    assert.equal(tex.wrapS, THREE.RepeatWrapping);
    assert.equal(tex.wrapT, THREE.RepeatWrapping);
    assertHasPixelVariation(tex, name);
  }

  // Roughness, bump, and alpha maps use NoColorSpace
  for (const [name, tex] of [
    ['fabric.roughnessMap', first.fabric.roughnessMap],
    ['fabric.bumpMap', first.fabric.bumpMap],
    ['bone.roughnessMap', first.bone.roughnessMap],
    ['bone.bumpMap', first.bone.bumpMap],
    ['leather.roughnessMap', first.leather.roughnessMap],
    ['leather.bumpMap', first.leather.bumpMap],
    ['straw.roughnessMap', first.straw.roughnessMap],
    ['straw.bumpMap', first.straw.bumpMap],
    ['wood.roughnessMap', first.wood.roughnessMap],
    ['wood.bumpMap', first.wood.bumpMap],
    ['brushedMetal.roughnessMap', first.brushedMetal.roughnessMap],
    ['brushedMetal.bumpMap', first.brushedMetal.bumpMap],
    ['contactShadow', first.contactShadow],
  ]) {
    assert.equal(tex.colorSpace, THREE.NoColorSpace, `${name} must use NoColorSpace`);
    assertHasPixelVariation(tex, name);
  }

  // Contact shadow radial falloff: darker/higher alpha at center, 0 at corners
  assert.equal(first.contactShadow.wrapS, THREE.ClampToEdgeWrapping);
  assert.equal(first.contactShadow.wrapT, THREE.ClampToEdgeWrapping);
  const shadowData = first.contactShadow.image.data;
  const centerIdx = (32 * 64 + 32) * 4;
  assert.ok(shadowData[centerIdx] > 200, 'contact shadow center must be opaque');
  assert.equal(shadowData[0], 0, 'contact shadow corner must fall off to 0');
});

test('contactShadowGeo and contactShadowMat configure z-fighting-safe shared contact shadow resources', () => {
  assert.ok(contactShadowGeo instanceof THREE.CircleGeometry);
  assert.ok(contactShadowMat instanceof THREE.MeshBasicMaterial);
  assert.equal(contactShadowMat.transparent, true);
  assert.equal(contactShadowMat.depthWrite, false);
  assert.equal(contactShadowMat.polygonOffset, true);
  assert.equal(contactShadowMat.alphaMap, getCharacterPbrTextures().contactShadow);
});

test('shared calavera, runtime bench, and transit materials attach procedural PBR maps and metalness', () => {
  assert.ok(boneMat.map && boneMat.roughnessMap && boneMat.bumpMap);
  assert.ok(cheekMat.roughnessMap && cheekMat.bumpMap);
  assert.ok(pantsMat.map && pantsMat.roughnessMap && pantsMat.bumpMap);
  assert.ok(eyeMat.roughnessMap);
  assert.ok(shoeMat.roughnessMap && shoeMat.bumpMap);

  // Runtime benches: UV attribute + 5 distinct surface material groups with 256x256 city PBR maps
  const benchScene = new THREE.Scene();
  const benchHandle = createRuntimeBenches(benchScene, benches);
  assert.ok(benchHandle);
  const uvAttr = benchHandle.mesh.geometry.attributes.uv;
  assert.ok(uvAttr, 'runtime bench geometry must expose uv attribute');
  assert.equal(uvAttr.count, benchHandle.mesh.geometry.attributes.position.count);
  assert.ok(Array.isArray(benchHandle.mesh.material), 'bench must use multi-material groups');
  assert.equal(benchHandle.mesh.material.length, 5, 'bench must have 5 distinct surface materials');
  for (const mat of benchHandle.mesh.material.slice(0, 4)) {
    assert.ok(mat.map, `${mat.name} must have albedo map`);
    assert.ok(mat.roughnessMap, `${mat.name} must have roughnessMap`);
    assert.ok(mat.normalMap, `${mat.name} must have normalMap`);
  }
  assert.equal(
    benchHandle.mesh.material[4].emissive.getHex(),
    0xffbe55,
    'bench lantern glass must emit amber glow',
  );
  benchHandle.dispose();

  // Transit vehicles: metalness and 256x256 city PBR metal / wood maps
  const transitScene = new THREE.Scene();
  createTransitSystem(transitScene);
  let metallicCount = 0;
  let woodMappedCount = 0;
  transitScene.traverse((obj) => {
    if (!obj.isMesh || !obj.material) return;
    if (obj.material.metalness >= 0.6) {
      metallicCount += 1;
      assert.ok(obj.material.roughnessMap, 'metallic transit part must have roughnessMap');
      assert.ok(
        obj.material.normalMap || obj.material.bumpMap,
        'metallic transit part must have normalMap or bumpMap',
      );
    }
    if (obj.material.color.getHex() === 0x5d3028) {
      woodMappedCount += 1;
      assert.ok(obj.material.map, 'trolley wood must have wood albedo map');
      assert.ok(obj.material.roughnessMap, 'trolley wood must have roughnessMap');
      assert.ok(
        obj.material.normalMap || obj.material.bumpMap,
        'trolley wood must have normalMap or bumpMap',
      );
    }
  });
  assert.ok(
    metallicCount >= 4,
    `expected at least 4 metallic transit materials (trolley iron/trim + gondola iron/gold), got ${metallicCount}`,
  );
  assert.equal(woodMappedCount, 1, 'expected trolley wood bucket with wood PBR maps');
});

test('disposeCharacterPbrTextures disposes cached textures idempotently and allows clean re-creation', () => {
  const bundle = getCharacterPbrTextures();
  const allTextures = [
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
  let disposedCount = 0;
  for (const tex of allTextures) {
    const orig = tex.dispose.bind(tex);
    tex.dispose = () => {
      disposedCount += 1;
      return orig();
    };
  }

  disposeCharacterPbrTextures();
  assert.equal(disposedCount, allTextures.length, 'must dispose every cached DataTexture');
  assert.equal(contactShadowMat.alphaMap, null, 'must clear alphaMap on dispose');

  // Idempotent second call
  assert.doesNotThrow(() => disposeCharacterPbrTextures());
  assert.equal(disposedCount, allTextures.length);

  // Re-creation works cleanly and restores contactShadowMat.alphaMap
  const rebuilt = getCharacterPbrTextures();
  assert.notEqual(rebuilt, bundle);
  assert.equal(contactShadowMat.alphaMap, rebuilt.contactShadow);
});

test('acquireCharacterPbrLifecycle and releaseCharacterPbrLifecycle ref-count concurrent holders and guard against underflow', () => {
  disposeCharacterPbrTextures();
  assert.equal(getCharacterPbrLifecycleRefCount(), 0);
  assert.equal(releaseCharacterPbrLifecycle(), false, 'release at 0 must not underflow');
  assert.equal(getCharacterPbrLifecycleRefCount(), 0);

  acquireCharacterPbrLifecycle();
  const first = getCharacterPbrTextures();
  assert.equal(getCharacterPbrLifecycleRefCount(), 1);
  acquireCharacterPbrLifecycle();
  const second = getCharacterPbrTextures();
  assert.equal(getCharacterPbrLifecycleRefCount(), 2);
  assert.equal(second, first, 'concurrent acquire must share active texture bundle');

  const shadow = getContactShadowResources();
  let fabricDisposeCount = 0;
  let shadowGeoDisposeCount = 0;
  let shadowMatDisposeCount = 0;
  const origFabricDispose = first.fabric.map.dispose.bind(first.fabric.map);
  first.fabric.map.dispose = () => {
    fabricDisposeCount += 1;
    return origFabricDispose();
  };
  const origShadowGeoDispose = shadow.geo.dispose.bind(shadow.geo);
  shadow.geo.dispose = () => {
    shadowGeoDisposeCount += 1;
    return origShadowGeoDispose();
  };
  const origShadowMatDispose = shadow.mat.dispose.bind(shadow.mat);
  shadow.mat.dispose = () => {
    shadowMatDisposeCount += 1;
    return origShadowMatDispose();
  };

  assert.equal(
    releaseCharacterPbrLifecycle(),
    false,
    'releasing first of two holders must keep textures alive',
  );
  assert.equal(getCharacterPbrLifecycleRefCount(), 1);
  assert.equal(fabricDisposeCount, 0);
  assert.equal(shadowGeoDisposeCount, 0);
  assert.equal(shadowMatDisposeCount, 0);
  assert.equal(boneMat.map, first.bone.map);

  assert.equal(
    releaseCharacterPbrLifecycle(),
    true,
    'releasing final holder must dispose textures and contact shadow resources',
  );
  assert.equal(getCharacterPbrLifecycleRefCount(), 0);
  assert.equal(fabricDisposeCount, 1);
  assert.equal(shadowGeoDisposeCount, 1);
  assert.equal(shadowMatDisposeCount, 1);
  assert.equal(boneMat.map, null);
  assert.equal(cheekMat.roughnessMap, null);
  assert.equal(pantsMat.map, null);
  assert.equal(eyeMat.roughnessMap, null);
  assert.equal(shoeMat.roughnessMap, null);
  assert.equal(shadow.mat.alphaMap, null);

  assert.equal(releaseCharacterPbrLifecycle(), false, 'extra release must be a safe no-op');
  assert.equal(getCharacterPbrLifecycleRefCount(), 0);
  assert.equal(shadowGeoDisposeCount, 1);
  assert.equal(shadowMatDisposeCount, 1);
});

test('all consumer modules rebind to fresh PBR textures and contact shadows after dispose and re-acquire', () => {
  disposeCharacterPbrTextures();

  acquireCharacterPbrLifecycle();
  const bundle1 = getCharacterPbrTextures();
  const shadow1 = getContactShadowResources();
  assert.equal(boneMat.map, bundle1.bone.map);
  assert.equal(pantsMat.map, bundle1.fabric.map);
  assert.equal(shoeMat.roughnessMap, bundle1.leather.roughnessMap);

  releaseCharacterPbrLifecycle();
  assert.equal(boneMat.map, null);
  assert.equal(pantsMat.map, null);

  acquireCharacterPbrLifecycle();
  const bundle2 = getCharacterPbrTextures();
  const shadow2 = getContactShadowResources();
  try {
    assert.notEqual(bundle2, bundle1);
    assert.notEqual(shadow2.geo, shadow1.geo, 'must allocate fresh contactShadowGeo after dispose');
    assert.notEqual(shadow2.mat, shadow1.mat, 'must allocate fresh contactShadowMat after dispose');
    assert.equal(shadow2.mat.alphaMap, bundle2.contactShadow);
    assert.equal(boneMat.map, bundle2.bone.map);
    assert.equal(cheekMat.roughnessMap, bundle2.bone.roughnessMap);
    assert.equal(pantsMat.map, bundle2.fabric.map);
    assert.equal(eyeMat.roughnessMap, bundle2.bone.roughnessMap);
    assert.equal(shoeMat.roughnessMap, bundle2.leather.roughnessMap);

    // Runtime benches use 256x256 shared city PBR sets across 5 distinct surface classes
    const benchScene = new THREE.Scene();
    const benchHandle = createRuntimeBenches(benchScene, benches);
    assert.ok(Array.isArray(benchHandle.mesh.material));
    assert.equal(benchHandle.mesh.material.length, 5);
    assert.equal(benchHandle.mesh.material[0].userData.pbrSet, 'wood');
    assert.equal(benchHandle.mesh.material[1].userData.pbrSet, 'fabric');
    assert.equal(benchHandle.mesh.material[2].userData.pbrSet, 'metal');
    assert.equal(benchHandle.mesh.material[3].userData.pbrSet, 'metal');
    benchHandle.dispose();

    // Transit vehicles use fresh skull-bone textures on conductor ivory and 256x256 city PBR sets on vehicle parts
    const transitScene = new THREE.Scene();
    const transitHandle = createTransitSystem(transitScene);
    let foundFreshConductorBone = false;
    let foundTransitCityPbr = false;
    transitScene.traverse((obj) => {
      if (!obj.isMesh || !obj.material) return;
      if (obj.material.map === bundle2.bone.map) {
        foundFreshConductorBone = true;
      }
      if (obj.material.userData?.pbrSet === 'metal' || obj.material.userData?.pbrSet === 'wood') {
        foundTransitCityPbr = true;
      }
    });
    assert.ok(foundFreshConductorBone, 'transit conductor ivory must bind fresh bone textures');
    assert.ok(foundTransitCityPbr, 'transit vehicles must bind shared 256x256 city PBR sets');
    transitHandle.dispose();

    // Expansion overlays, gothic castle, and wizarding village use 256x256 city PBR sets (never bone)
    const overlayScene = new THREE.Scene();
    const overlayHandle = buildExpansionOverlays(overlayScene, overlays.slice(0, 2));
    let foundOverlayCityPbr = false;
    overlayScene.traverse((obj) => {
      if (!obj.isMesh || !obj.material) return;
      assert.notEqual(
        obj.material.roughnessMap,
        bundle2.bone.roughnessMap,
        'overlays must not bind bone textures',
      );
      if (
        obj.material.userData?.pbrSet === 'masonry' ||
        obj.material.userData?.pbrSet === 'metal'
      ) {
        foundOverlayCityPbr = true;
      }
    });
    assert.ok(foundOverlayCityPbr, 'expansion overlays must bind shared city PBR sets');
    overlayHandle.dispose();

    const gothicScene = new THREE.Scene();
    const gothicHandle = buildGothicCastleModules(gothicScene, gothicModules.slice(0, 1));
    let foundGothicCityPbr = false;
    gothicScene.traverse((obj) => {
      if (!obj.isMesh || !obj.material) return;
      assert.notEqual(
        obj.material.roughnessMap,
        bundle2.bone.roughnessMap,
        'gothic modules must not bind bone textures',
      );
      if (
        obj.material.userData?.pbrSet === 'masonry' ||
        obj.material.userData?.pbrSet === 'metal'
      ) {
        foundGothicCityPbr = true;
      }
    });
    assert.ok(foundGothicCityPbr, 'gothic castle modules must bind shared city PBR sets');
    gothicHandle.dispose();

    const wizardingScene = new THREE.Scene();
    const wizardingHandle = buildWizardingVillageModules(
      wizardingScene,
      wizardingModules.slice(0, 1),
    );
    let foundWizardingCityPbr = false;
    wizardingScene.traverse((obj) => {
      if (!obj.isMesh || !obj.material) return;
      assert.notEqual(
        obj.material.roughnessMap,
        bundle2.bone.roughnessMap,
        'wizarding modules must not bind bone textures',
      );
      if (
        obj.material.userData?.pbrSet === 'paving' ||
        obj.material.userData?.pbrSet === 'masonry' ||
        obj.material.userData?.pbrSet === 'wood' ||
        obj.material.userData?.pbrSet === 'metal'
      ) {
        foundWizardingCityPbr = true;
      }
    });
    assert.ok(foundWizardingCityPbr, 'wizarding village modules must bind shared city PBR sets');
    wizardingHandle.dispose();

    // Characters & NPCs use fresh fabric/straw/wood/metal maps and fresh contactShadow resources
    withMockDom(() => {
      const namesEl = document.createElement('div');
      namesEl.append = () => {};
      const charScene = new THREE.Scene();
      const charHandle = createCharacter(charScene, namesEl, {
        id: 'p1',
        name: 'Test',
        color: 0xff66aa,
        x: 0,
        north: 0,
        floor: 0,
      });
      let foundFreshCoat = false;
      let foundFreshShadow = false;
      charScene.traverse((obj) => {
        if (!obj.isMesh) return;
        if (obj.material?.map === bundle2.fabric.map && obj.material !== pantsMat) {
          foundFreshCoat = true;
        }
        if (obj.geometry === shadow2.geo && obj.material === shadow2.mat) {
          foundFreshShadow = true;
        }
      });
      assert.ok(foundFreshCoat, 'createCharacter must bind fresh fabric textures');
      assert.ok(foundFreshShadow, 'createCharacter must bind fresh contactShadow resources');
      charHandle.dispose();

      const charSysScene = new THREE.Scene();
      const charSys = createCharacterSystem(charSysScene, namesEl);
      let foundFreshBatcherCoat = false;
      let foundFreshBatcherShadow = false;
      charSysScene.traverse((obj) => {
        if (!obj.isInstancedMesh) return;
        if (obj.material?.map === bundle2.fabric.map && obj.material !== pantsMat) {
          foundFreshBatcherCoat = true;
        }
        if (obj.geometry === shadow2.geo && obj.material === shadow2.mat) {
          foundFreshBatcherShadow = true;
        }
      });
      assert.ok(foundFreshBatcherCoat, 'sharedCoatMat must rebind to fresh fabric textures');
      assert.ok(
        foundFreshBatcherShadow,
        'character system must bind fresh contactShadow resources',
      );
      charSys.dispose();

      const npcScene = new THREE.Scene();
      const npcSys = createNpcSystem(npcScene, namesEl);
      let foundFreshNpcShadow = false;
      let foundFreshNpcFabric = false;
      npcScene.traverse((obj) => {
        if (!obj.isInstancedMesh) return;
        if (obj.geometry === shadow2.geo && obj.material === shadow2.mat) {
          foundFreshNpcShadow = true;
        }
        if (obj.material?.map === bundle2.fabric.map && obj.material !== pantsMat) {
          foundFreshNpcFabric = true;
        }
      });
      assert.ok(foundFreshNpcShadow, 'NPC system must bind fresh contactShadow resources');
      assert.ok(foundFreshNpcFabric, 'NPC system must bind fresh fabric textures');
      npcSys.dispose();
    });
  } finally {
    releaseCharacterPbrLifecycle();
  }
});
