import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
import { benches } from '../shared/navigation.js';
import { boneMat, cheekMat, eyeMat, pantsMat, shoeMat } from '../src/calavera.js';
import {
  contactShadowGeo,
  contactShadowMat,
  disposeCharacterPbrTextures,
  getCharacterPbrTextures,
} from '../src/character-pbr-textures.js';
import { createRuntimeBenches } from '../src/expansion-overlays.js';
import '../src/i18n.js';
import { createTransitSystem } from '../src/transit.js';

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

  // Runtime benches: UV attribute + procedural roughness/bump maps
  const benchScene = new THREE.Scene();
  const benchHandle = createRuntimeBenches(benchScene, benches);
  assert.ok(benchHandle);
  const uvAttr = benchHandle.mesh.geometry.attributes.uv;
  assert.ok(uvAttr, 'runtime bench geometry must expose uv attribute');
  assert.equal(uvAttr.count, benchHandle.mesh.geometry.attributes.position.count);
  assert.ok(benchHandle.mesh.material.roughnessMap, 'bench material must have roughnessMap');
  assert.ok(benchHandle.mesh.material.bumpMap, 'bench material must have bumpMap');
  benchHandle.dispose();

  // Transit vehicles: metalness and brushed-metal / wood maps
  const transitScene = new THREE.Scene();
  createTransitSystem(transitScene);
  let metallicCount = 0;
  let woodMappedCount = 0;
  transitScene.traverse((obj) => {
    if (!obj.isMesh || !obj.material) return;
    if (obj.material.metalness >= 0.6) {
      metallicCount += 1;
      assert.ok(obj.material.roughnessMap, 'metallic transit part must have roughnessMap');
      assert.ok(obj.material.bumpMap, 'metallic transit part must have bumpMap');
    }
    if (obj.material.color.getHex() === 0x5d3028) {
      woodMappedCount += 1;
      assert.ok(obj.material.map, 'trolley wood must have wood albedo map');
      assert.ok(obj.material.roughnessMap, 'trolley wood must have roughnessMap');
      assert.ok(obj.material.bumpMap, 'trolley wood must have bumpMap');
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
