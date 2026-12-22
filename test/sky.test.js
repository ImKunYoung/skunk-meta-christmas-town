import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import * as THREE from 'three';

// Allow importing Vite ?url asset specifiers from src/world.js under Node's test runner.
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.endsWith('?url')) {
      return {
        url: `data:text/javascript,export default ${JSON.stringify(specifier)};`,
        shortCircuit: true,
      };
    }
    return nextResolve(specifier, context);
  },
});

const { firmament } = await import('../src/world.js');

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
  assert.equal(material.toneMapped, false);

  // Vertex shader pins projected depth to the far plane (z/w == 1.0).
  assert.match(material.vertexShader, /gl_Position\s*=\s*pos\.xyww\s*;/);

  // Fragment shader guards zero-weighted upper-sky layers below their smoothstep thresholds.
  assert.match(material.fragmentShader, /if\s*\(\s*h\s*>\s*0\.12\s*\)/);
  assert.match(material.fragmentShader, /if\s*\(\s*h\s*>\s*0\.05\s*\)/);
  assert.match(material.fragmentShader, /if\s*\(\s*h\s*>\s*0\.02\s*\)/);
});
