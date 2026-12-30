import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
import { createParticleShaderMaterial } from '../src/particles.js';
import { driftingPetals, firmament } from '../src/world.js';

test('sky dome renders late in opaque pass with Early-Z far-plane depth configuration', () => {
  const sky = firmament();

  assert.ok(sky.isMesh, 'firmament() should return a THREE.Mesh');
  assert.ok(sky.renderOrder > 0, `expected sky.renderOrder > 0, got ${sky.renderOrder}`);
  assert.equal(sky.renderOrder, 1000);
  assert.equal(sky.frustumCulled, false);

  const { material } = sky;
  assert.equal(material.transparent, false);
  assert.equal(material.depthTest, true);
  assert.equal(material.depthWrite, false);
  assert.equal(material.depthFunc, THREE.LessEqualDepth);
  assert.equal(material.side, THREE.BackSide);
  assert.equal(material.toneMapped, true);

  // Vertex shader pins projected depth to the far plane (z/w == 1.0).
  assert.match(material.vertexShader, /gl_Position\s*=\s*pos\.xyww\s*;/);

  // Fragment shader guards zero-weighted upper-sky layers below their smoothstep thresholds.
  assert.match(material.fragmentShader, /if\s*\(\s*h\s*>\s*0\.12\s*\)/);
  assert.match(material.fragmentShader, /if\s*\(\s*h\s*>\s*0\.05\s*\)/);
  assert.match(material.fragmentShader, /if\s*\(\s*h\s*>\s*0\.02\s*\)/);
});

test('sky dome samples a pre-baked tileable 2D noise LUT with no runtime fbm loop', () => {
  const sky = firmament();
  const { material } = sky;

  const lutUniform = material.uniforms.noiseLut;
  assert.ok(lutUniform, 'expected noiseLut uniform on sky ShaderMaterial');
  const lut = lutUniform.value;
  assert.ok(
    lut instanceof THREE.DataTexture,
    'expected noiseLut uniform to be a THREE.DataTexture',
  );
  assert.equal(lut.wrapS, THREE.RepeatWrapping);
  assert.equal(lut.wrapT, THREE.RepeatWrapping);
  assert.equal(lut.minFilter, THREE.LinearFilter);
  assert.equal(lut.magFilter, THREE.LinearFilter);

  const { data, width, height } = lut.image;
  assert.ok(data instanceof Uint8Array, 'expected Uint8Array backing buffer for noise LUT');
  assert.equal(width, height, 'expected square noise LUT texture');
  assert.ok(width >= 64, `expected LUT width >= 64, got ${width}`);
  assert.ok(
    data.byteLength <= 256 * 1024,
    `expected LUT memory <= 256 KiB, got ${data.byteLength} bytes`,
  );

  // Verify non-uniform noise values and seamless periodic wrapping across opposite edges.
  let minVal = 255;
  let maxVal = 0;
  let interiorDiff = 0;
  let wrapXDiff = 0;
  let wrapYDiff = 0;
  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) {
      const val = data[row + x];
      if (val < minVal) minVal = val;
      if (val > maxVal) maxVal = val;
      if (x + 1 < width) interiorDiff += Math.abs(val - data[row + x + 1]);
    }
    wrapXDiff += Math.abs(data[row] - data[row + width - 1]);
  }
  for (let x = 0; x < width; x++) {
    wrapYDiff += Math.abs(data[x] - data[(height - 1) * width + x]);
  }
  assert.ok(maxVal - minVal > 64, `expected dynamic noise range, got [${minVal}, ${maxVal}]`);
  const meanInterior = interiorDiff / (height * (width - 1));
  const meanWrapX = wrapXDiff / height;
  const meanWrapY = wrapYDiff / width;
  assert.ok(
    meanWrapX <= meanInterior * 2.5,
    `expected seamless X wrap (wrap=${meanWrapX.toFixed(2)}, interior=${meanInterior.toFixed(2)})`,
  );
  assert.ok(
    meanWrapY <= meanInterior * 2.5,
    `expected seamless Y wrap (wrap=${meanWrapY.toFixed(2)}, interior=${meanInterior.toFixed(2)})`,
  );

  // Fragment shader samples the LUT (at most 4 lookups) and has no runtime fbm/noise functions.
  const fs = material.fragmentShader;
  assert.match(fs, /uniform\s+sampler2D\s+noiseLut\s*;/);
  assert.doesNotMatch(fs, /\bfloat\s+fbm\s*\(/);
  assert.doesNotMatch(fs, /\bfloat\s+noise\s*\(/);
  assert.doesNotMatch(fs, /\bfbm\s*\(/);
  const lutLookups = fs.match(/texture2D\s*\(\s*noiseLut\b/g) ?? [];
  assert.equal(
    lutLookups.length,
    4,
    `expected 4 noiseLut texture2D lookups, got ${lutLookups.length}`,
  );
});

test('custom ShaderMaterials enable tone mapping with tonemapping_fragment before colorspace_fragment', () => {
  const sky = firmament();
  const petals = driftingPetals();
  const particleMaterial = createParticleShaderMaterial({
    size: 1.0,
    opacity: 0.9,
    vertexShader: 'void main() { gl_Position = vec4(0.0); }',
  });

  assert.equal(petals.material.transparent, true);
  assert.equal(petals.material.depthWrite, false);
  assert.equal(petals.material.blending, THREE.AdditiveBlending);

  const materials = [
    ['firmament', sky.material],
    ['driftingPetals', petals.material],
    ['createParticleShaderMaterial', particleMaterial],
  ];

  for (const [name, material] of materials) {
    assert.notEqual(material.toneMapped, false, `${name} must not disable toneMapped`);
    assert.equal(material.toneMapped, true, `${name} should have toneMapped enabled`);

    const fs = material.fragmentShader;
    const toneIdx = fs.indexOf('#include <tonemapping_fragment>');
    const colorIdx = fs.indexOf('#include <colorspace_fragment>');

    assert.ok(
      toneIdx !== -1,
      `${name} fragment shader must include #include <tonemapping_fragment>`,
    );
    assert.ok(
      colorIdx !== -1,
      `${name} fragment shader must include #include <colorspace_fragment>`,
    );
    assert.ok(
      toneIdx < colorIdx,
      `${name} must place #include <tonemapping_fragment> before #include <colorspace_fragment>`,
    );
  }
});

test('driftingPetals enables analytical additive fog attenuation and preserves point-size clamp', () => {
  const petals = driftingPetals();
  const { material } = petals;

  assert.ok(material instanceof THREE.ShaderMaterial);
  assert.equal(material.fog, true, 'driftingPetals must enable fog');
  assert.equal(material.blending, THREE.AdditiveBlending);
  assert.ok('elapsed' in material.uniforms);
  assert.ok(
    'fogColor' in material.uniforms &&
      'fogDensity' in material.uniforms &&
      'fogNear' in material.uniforms &&
      'fogFar' in material.uniforms,
    'driftingPetals must merge THREE.UniformsLib.fog',
  );

  const vs = material.vertexShader;
  assert.match(vs, /^[ \t]*#include <fog_pars_vertex>[ \t]*$/m);
  assert.match(vs, /^[ \t]*#include <fog_vertex>[ \t]*$/m);
  assert.ok(vs.includes('vec4 mvPosition = modelViewMatrix * vec4(p,1.);'));
  assert.ok(vs.includes('gl_PointSize = clamp('));

  const fs = material.fragmentShader;
  assert.match(fs, /^[ \t]*#include <fog_pars_fragment>[ \t]*$/m);
  assert.ok(fs.includes('#ifdef USE_FOG') && fs.includes('#ifdef FOG_EXP2'));
  assert.ok(fs.includes('1.0 - fogFactor'));
  assert.ok(
    !fs.includes('#include <fog_fragment>'),
    'driftingPetals must not use #include <fog_fragment> with AdditiveBlending',
  );

  const fogIdx = fs.indexOf('1.0 - fogFactor');
  const toneIdx = fs.indexOf('#include <tonemapping_fragment>');
  const colorIdx = fs.indexOf('#include <colorspace_fragment>');
  assert.ok(
    fogIdx !== -1 && fogIdx < toneIdx && toneIdx < colorIdx,
    'driftingPetals must attenuate linear radiance by (1.0 - fogFactor) before tonemapping and colorspace',
  );
});

test('firmament sky dome enables dithering after colorspace_fragment while preserving Early-Z and 4-lookup noiseLut', () => {
  const sky = firmament();
  const { material } = sky;

  assert.equal(material.dithering, true, 'firmament ShaderMaterial must set dithering: true');
  assert.equal(sky.renderOrder, 1000);
  assert.equal(material.depthTest, true);
  assert.equal(material.depthWrite, false);
  assert.equal(material.depthFunc, THREE.LessEqualDepth);
  assert.match(material.vertexShader, /gl_Position\s*=\s*pos\.xyww\s*;/);

  const fs = material.fragmentShader;
  const commonIdx = fs.indexOf('#include <common>');
  const parsIdx = fs.indexOf('#include <dithering_pars_fragment>');
  const colorIdx = fs.indexOf('#include <colorspace_fragment>');
  const ditherIdx = fs.indexOf('#include <dithering_fragment>');

  assert.ok(commonIdx !== -1, 'firmament fragmentShader must include #include <common>');
  assert.ok(
    parsIdx !== -1,
    'firmament fragmentShader must include #include <dithering_pars_fragment>',
  );
  assert.ok(
    ditherIdx !== -1,
    'firmament fragmentShader must include #include <dithering_fragment>',
  );
  assert.ok(
    commonIdx < parsIdx,
    'firmament fragmentShader must include <common> before <dithering_pars_fragment>',
  );
  assert.ok(
    colorIdx !== -1 && colorIdx < ditherIdx,
    'firmament fragmentShader must apply <dithering_fragment> after <colorspace_fragment>',
  );

  const lutLookups = fs.match(/texture2D\s*\(\s*noiseLut\b/g) ?? [];
  assert.equal(
    lutLookups.length,
    4,
    `expected 4 noiseLut texture2D lookups, got ${lutLookups.length}`,
  );
});
