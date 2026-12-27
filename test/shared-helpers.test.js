import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import { safeDisconnect } from '../src/audio-node.js';
import { createGroundLayer } from '../src/ground-layer.js';

const rootDir = fileURLToPath(new URL('..', import.meta.url));

test('safeDisconnect disconnects valid nodes and ignores nullish or throwing nodes', () => {
  assert.doesNotThrow(() => safeDisconnect(null));
  assert.doesNotThrow(() => safeDisconnect(undefined));
  assert.doesNotThrow(() => safeDisconnect({}));

  let disconnected = 0;
  safeDisconnect({
    disconnect() {
      disconnected += 1;
    },
  });
  assert.equal(disconnected, 1);

  assert.doesNotThrow(() =>
    safeDisconnect({
      disconnect() {
        throw new Error('already disconnected');
      },
    }),
  );
});

test('createGroundLayer builds a double-sided flat rotated MeshBasicMaterial layer', () => {
  const geometry = new THREE.CircleGeometry(1, 16);
  const layer = createGroundLayer({
    geometry,
    name: 'test-ground-layer',
    color: 0xf59e0b,
    opacity: 0.5,
    polygonOffset: -2,
    renderOrder: 5,
  });

  assert.equal(layer.geometry, geometry);
  assert.equal(layer.mesh.name, 'test-ground-layer');
  assert.equal(layer.mesh.geometry, geometry);
  assert.equal(layer.mesh.material, layer.material);
  assert.equal(layer.mesh.rotation.x, -Math.PI / 2);
  assert.equal(layer.mesh.renderOrder, 5);
  assert.equal(layer.material.transparent, true);
  assert.equal(layer.material.opacity, 0.5);
  assert.equal(layer.material.side, THREE.DoubleSide);
  assert.equal(layer.material.depthWrite, false);
  assert.equal(layer.material.polygonOffset, true);
  assert.equal(layer.material.polygonOffsetFactor, -2);
  assert.equal(layer.material.polygonOffsetUnits, -2);
  assert.equal(layer.material.color.getHex(), 0xf59e0b);

  layer.geometry.dispose();
  layer.material.dispose();
});

test('shared audio and ground-layer helpers stay isolated to preserve lazy chunk boundaries', async () => {
  const [
    audioNodeJs,
    groundLayerJs,
    audioJs,
    voiceJs,
    groundRingJs,
    voiceRangeHaloJs,
    hudSessionJs,
  ] = await Promise.all([
    readFile(path.join(rootDir, 'src/audio-node.js'), 'utf8'),
    readFile(path.join(rootDir, 'src/ground-layer.js'), 'utf8'),
    readFile(path.join(rootDir, 'src/audio.js'), 'utf8'),
    readFile(path.join(rootDir, 'src/voice.js'), 'utf8'),
    readFile(path.join(rootDir, 'src/ground-ring.js'), 'utf8'),
    readFile(path.join(rootDir, 'src/voice-range-halo.js'), 'utf8'),
    readFile(path.join(rootDir, 'src/hud-session.js'), 'utf8'),
  ]);

  assert.equal(/^\s*import\s/m.test(audioNodeJs), false, 'src/audio-node.js must have no imports');
  assert.deepEqual(
    [...groundLayerJs.matchAll(/^\s*import\s+[\s\S]*?from\s+['"]([^'"]+)['"]/gm)].map((m) => m[1]),
    ['three'],
    'src/ground-layer.js must only import three',
  );

  assert.equal(
    /from\s+['"]\.\/audio\.js['"]/.test(voiceJs),
    false,
    'src/voice.js must not import ./audio.js',
  );
  assert.equal(
    /from\s+['"]\.\/voice\.js['"]/.test(audioJs),
    false,
    'src/audio.js must not import ./voice.js',
  );
  assert.equal(
    /from\s+['"]\.\/ground-ring\.js['"]/.test(voiceRangeHaloJs),
    false,
    'src/voice-range-halo.js must not import ./ground-ring.js',
  );
  assert.equal(
    /from\s+['"]\.\/voice-range-halo\.js['"]/.test(groundRingJs),
    false,
    'src/ground-ring.js must not import ./voice-range-halo.js',
  );
  assert.equal(
    /async\s+function\s+copyTextToClipboard\s*\(/.test(hudSessionJs),
    false,
    'src/hud-session.js must reuse copyTextToClipboard from ./diagnostics.js',
  );
});
