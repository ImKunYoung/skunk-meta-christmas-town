import * as THREE from 'three';
import { alebrijes as alebrijeDefs } from '../shared/navigation.js';
import { createAlebrijeStardust } from './particles.js';

function createAlebrijeMaterial(emissiveIntensity) {
  const material = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    emissive: 0xffffff,
    emissiveIntensity,
    roughness: 0.3,
  });
  material.customProgramCacheKey = () => 'alebrije-emissive-vcolor';
  material.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <emissivemap_fragment>',
      '#include <emissivemap_fragment>\n#ifdef USE_COLOR\n  totalEmissiveRadiance *= vColor.rgb;\n#endif',
    );
  };
  return material;
}

const FALLBACK_ALEBRIJE_ORBITS = [
  [0, 26, -78, 32, 24, 0.24, 4.6, 0x35fff4, 0xff42cc],
  [118, 36, -122, 38, 32, 0.21, 4.2, 0xc8ff35, 0x45f2ff],
  [-110, 30, -115, 42, 34, 0.19, 7.4, 0xff6ee8, 0xffcb3d],
  [0, 40, -315, 48, 38, 0.18, 3.8, 0x5ef7f2, 0xa678ff],
  [-92, 38, -342, 45, 35, 0.22, 6.8, 0xff9238, 0xff3dc6],
  [145, 42, -375, 46, 36, 0.2, 5.8, 0x62ff9e, 0xff48c4],
  [0, 46, -465, 52, 34, 0.23, 3.5, 0xffd04d, 0x4df2ff],
  [48, 24, -34, 44, 22, 0.26, 6.2, 0xff48c4, 0x6bff4d],
];

/**
 * 8 Radiant Neon-Winged Alebrijes soaring gracefully through the glowing Coco purple sky!
 */
export function createSoaringAlebrijes(scene, defs = alebrijeDefs) {
  const specs =
    Array.isArray(defs) && defs.length > 0
      ? defs
      : FALLBACK_ALEBRIJE_ORBITS.map(
          ([cx, cy, cz, rx, rz, speed, wingBeatRate, colA, colB], i) => ({
            id: `alebrije-${i}`,
            cx,
            cy,
            cz,
            rx,
            rz,
            speed,
            wingBeatRate,
            colA,
            colB,
          }),
        );
  const count = specs.length;

  const bodyGeo = new THREE.ConeGeometry(0.42, 2.4, 6);
  bodyGeo.rotateX(Math.PI / 2);
  const wingGeo = new THREE.BoxGeometry(2.6, 0.08, 1.15);
  wingGeo.translate(1.3, 0, 0);
  const tailGeo = new THREE.ConeGeometry(0.18, 2.2, 5);
  tailGeo.rotateX(-Math.PI / 2);
  tailGeo.translate(0, 0, -1.9);

  const matA = createAlebrijeMaterial(1.65);
  const matB = createAlebrijeMaterial(1.85);

  const bodies = new THREE.InstancedMesh(bodyGeo, matA, count);
  const wings = new THREE.InstancedMesh(wingGeo, matB, count * 2);
  const tails = new THREE.InstancedMesh(tailGeo, matB, count);

  for (const batch of [bodies, wings, tails]) {
    batch.frustumCulled = false;
    batch.matrixAutoUpdate = false;
    batch.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  }

  const color = new THREE.Color();
  const flock = [];
  for (let i = 0; i < count; i++) {
    const s = specs[i];
    bodies.setColorAt(i, color.setHex(s.colA));
    color.setHex(s.colB);
    wings.setColorAt(i * 2, color);
    wings.setColorAt(i * 2 + 1, color);
    tails.setColorAt(i, color);
    flock.push({
      s,
      phase: i * 1.13,
      scale: 1.35 + (i % 3) * 0.25,
      x: s.cx + s.rx,
      y: s.cy,
      z: s.cz,
      swoop: null,
    });
  }

  if (bodies.instanceColor) bodies.instanceColor.needsUpdate = true;
  if (wings.instanceColor) wings.instanceColor.needsUpdate = true;
  if (tails.instanceColor) tails.instanceColor.needsUpdate = true;

  const stardust = createAlebrijeStardust(specs);
  scene.add(bodies, wings, tails, stardust.points);

  const bodyHelper = new THREE.Object3D();
  bodyHelper.rotation.order = 'YXZ';
  const wingHelper = new THREE.Object3D();
  const tailHelper = new THREE.Object3D();
  const childMatrix = new THREE.Matrix4();
  const pPrev = new THREE.Vector3();
  const pNow = new THREE.Vector3();
  const pNext = new THREE.Vector3();
  let lastTime = Number.NaN;

  function samplePos(f, t, out) {
    const s = f.s;
    const a = t * s.speed + f.phase;
    let x = s.cx + Math.cos(a) * s.rx;
    let z = s.cz + Math.sin(a) * s.rz;
    let y = s.cy + Math.sin(a * 2.0 + f.phase) * 3.8;
    const sw = f.swoop;
    if (sw) {
      const u = THREE.MathUtils.clamp((t - sw.startTime) / sw.duration, 0, 1);
      const w = Math.sin(Math.PI * u);
      const blend = w * w;
      const flare = u > 0.45 ? Math.sin(((u - 0.45) / 0.55) * Math.PI) * 4.5 : 0;
      x += (sw.tx - x) * blend;
      z += (sw.tz - z) * blend;
      y += (sw.ty - y) * blend + flare * blend;
    }
    return out.set(x, y, z);
  }

  function update(time) {
    if (time === lastTime) return;
    lastTime = time;
    const eps = 0.05;

    for (let i = 0; i < count; i++) {
      const f = flock[i];
      let swoopBoost = 0;
      if (f.swoop) {
        const u = (time - f.swoop.startTime) / f.swoop.duration;
        if (u >= 1) {
          f.swoop = null;
        } else if (u >= 0) {
          swoopBoost = Math.sin(Math.PI * u);
          if (u >= 0.42 && !f.swoop.burstEmitted) {
            f.swoop.burstEmitted = true;
            samplePos(f, time, pNow);
            stardust.burst(pNow.x, pNow.y, pNow.z, f.s.colA, f.s.colB, 16);
          }
        }
      }

      samplePos(f, time, pNow);
      samplePos(f, time - eps, pPrev);
      samplePos(f, time + eps, pNext);
      f.x = pNow.x;
      f.y = pNow.y;
      f.z = pNow.z;

      const vx = (pNext.x - pPrev.x) / (2 * eps);
      const vy = (pNext.y - pPrev.y) / (2 * eps);
      const vz = (pNext.z - pPrev.z) / (2 * eps);
      const ax = (pNext.x - 2 * pNow.x + pPrev.x) / (eps * eps);
      const az = (pNext.z - 2 * pNow.z + pPrev.z) / (eps * eps);
      const horiz = Math.hypot(vx, vz) || 1e-4;
      const pitch = THREE.MathUtils.clamp(-Math.atan2(vy, horiz), -0.55, 0.55);
      const bank = THREE.MathUtils.clamp(
        ((vx * az - vz * ax) / (horiz * horiz + 1e-4)) * 0.9,
        -0.52,
        0.52,
      );

      bodyHelper.position.copy(pNow);
      bodyHelper.rotation.set(pitch, Math.atan2(vx, vz), bank);
      bodyHelper.scale.setScalar(f.scale);
      bodyHelper.updateMatrix();
      bodies.setMatrixAt(i, bodyHelper.matrix);

      tailHelper.rotation.set(
        Math.sin(time * 3.1 + f.phase) * 0.12,
        Math.sin(time * 4.4 + f.phase) * 0.24,
        0,
      );
      tailHelper.updateMatrix();
      childMatrix.multiplyMatrices(bodyHelper.matrix, tailHelper.matrix);
      tails.setMatrixAt(i, childMatrix);

      const flapRate = (f.s.wingBeatRate ?? 5.2) * (1 + swoopBoost * 0.45);
      const flap = Math.sin(time * flapRate + f.phase) * (0.58 + swoopBoost * 0.14);
      wingHelper.rotation.set(0, 0, flap);
      wingHelper.updateMatrix();
      childMatrix.multiplyMatrices(bodyHelper.matrix, wingHelper.matrix);
      wings.setMatrixAt(i * 2, childMatrix);

      // Mirror right wing with a PI Y-rotation (det > 0) instead of negative X scale.
      wingHelper.rotation.set(0, Math.PI, flap);
      wingHelper.updateMatrix();
      childMatrix.multiplyMatrices(bodyHelper.matrix, wingHelper.matrix);
      wings.setMatrixAt(i * 2 + 1, childMatrix);
    }

    bodies.instanceMatrix.needsUpdate = true;
    wings.instanceMatrix.needsUpdate = true;
    tails.instanceMatrix.needsUpdate = true;
    stardust.update(time);
  }

  function triggerSwoop(x, north, floor = 0) {
    const tz = -north;
    const ty = Math.max(floor + 6.5, 8.5);
    const ranked = flock
      .map((f, idx) => ({ idx, dist: Math.hypot(f.x - x, f.z - tz) }))
      .sort((a, b) => a.dist - b.dist);
    const pickCount = Math.min(2, ranked.length);
    const startTime = Number.isFinite(lastTime) ? lastTime : 0;
    const triggered = [];
    for (let k = 0; k < pickCount; k++) {
      const f = flock[ranked[k].idx];
      f.swoop = {
        startTime,
        duration: 5.2 + k * 0.6,
        tx: x + (k === 0 ? -3.5 : 3.5),
        ty: ty + k * 2.2,
        tz: tz + (k === 0 ? -2.5 : 2.5),
        burstEmitted: false,
      };
      triggered.push(f.s.id ?? ranked[k].idx);
    }
    return triggered;
  }

  update(0);

  return {
    update,
    triggerSwoop,
    setDensity: (density) => stardust.setDensity(density),
    setScale: (scale) => stardust.setScale(scale),
    getDefinitions: () => specs.slice(),
    stardust,
  };
}
