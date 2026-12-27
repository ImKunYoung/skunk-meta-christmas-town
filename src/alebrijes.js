import * as THREE from 'three';
import { alebrijes as alebrijeDefs } from '../shared/navigation.js';
import { scaleParticleCount } from './graphics.js';
import {
  buildParticleVertexShader,
  createParticleShaderMaterial,
  updateRingRange,
} from './particles.js';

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

  function hasNearby(x, north, maxDist = 52) {
    const tz = -north;
    for (let i = 0; i < flock.length; i++) {
      const f = flock[i];
      if (f.swoop || Math.hypot(f.x - x, f.z - tz) <= maxDist) return true;
    }
    return false;
  }

  function querySighting({
    x,
    north,
    floor = 0,
    yaw = null,
    pitch = null,
    spottedIds = null,
    maxHorizDist = 85,
    overheadDist = 36,
    minCosAngle = 0.68,
  } = {}) {
    if (!Number.isFinite(x) || !Number.isFinite(north)) return null;
    const eyeY = (Number.isFinite(floor) ? floor : 0) + 1.65;
    const tz = -north;
    const hasLook = Number.isFinite(yaw) && Number.isFinite(pitch);
    const cosPitch = hasLook ? Math.cos(pitch) : 0;
    const fx = hasLook ? Math.sin(yaw) * cosPitch : 0;
    const fy = hasLook ? Math.sin(pitch) : 0;
    const fz = hasLook ? -Math.cos(yaw) * cosPitch : 0;

    let best = null;
    let bestDist = Infinity;
    for (let i = 0; i < flock.length; i++) {
      const f = flock[i];
      const id = f.s.id;
      if (!id || spottedIds?.has?.(id)) continue;
      const dx = f.x - x;
      const dy = f.y - eyeY;
      const dz = f.z - tz;
      const horiz = Math.hypot(dx, dz);
      if (horiz > maxHorizDist && !f.swoop) continue;
      const dist = Math.hypot(dx, dy, dz) || 1e-4;
      const isOverhead = horiz <= overheadDist || Boolean(f.swoop && horiz <= maxHorizDist);
      let isLookedAt = false;
      if (!isOverhead && hasLook) {
        const dot = (dx * fx + dy * fy + dz * fz) / dist;
        isLookedAt = dot >= minCosAngle;
      }
      if (!isOverhead && !isLookedAt) continue;
      if (dist < bestDist) {
        bestDist = dist;
        best = {
          id,
          def: f.s,
          x: f.x,
          y: f.y,
          z: f.z,
          north: -f.z,
          distance: dist,
          horizontalDistance: horiz,
        };
      }
    }
    return best;
  }

  update(0);

  return {
    update,
    triggerSwoop,
    hasNearby,
    querySighting,
    setDensity: (density) => stardust.setDensity(density),
    setScale: (scale) => stardust.setScale(scale),
    getDefinitions: () => specs.slice(),
    stardust,
  };
}

function writeHdrHex(out, offset, hex, gain) {
  const r = ((hex >> 16) & 255) / 255;
  const g = ((hex >> 8) & 255) / 255;
  const b = (hex & 255) / 255;
  out[offset] = r * r * gain;
  out[offset + 1] = g * g * gain;
  out[offset + 2] = b * b * gain;
}

export function createAlebrijeStardust(defs = alebrijeDefs) {
  const list =
    Array.isArray(defs) && defs.length > 0
      ? defs
      : [{ cx: 0, cy: 26, cz: -78, rx: 32, rz: 24, speed: 0.24, colA: 0x35fff4, colB: 0xff42cc }];
  const burstCount = 32;
  const perBird = 24;
  const total = burstCount + list.length * perBird;
  const positions = new Float32Array(total * 3);
  const colors = new Float32Array(total * 3);
  const orbits = new Float32Array(total * 4);
  const trails = new Float32Array(total * 4);

  for (let i = 0; i < burstCount; i++) {
    trails[i * 4 + 3] = 1;
    writeHdrHex(colors, i * 3, 0xffd04d, 1.85);
  }

  for (let b = 0; b < list.length; b++) {
    const s = list[b];
    const phase = b * 1.13;
    for (let k = 0; k < perBird; k++) {
      const idx = burstCount + k * list.length + b;
      const i3 = idx * 3;
      const i4 = idx * 4;
      positions[i3] = s.cx;
      positions[i3 + 1] = s.cy;
      positions[i3 + 2] = s.cz;
      orbits[i4] = s.rx;
      orbits[i4 + 1] = s.rz;
      orbits[i4 + 2] = s.speed;
      orbits[i4 + 3] = phase;
      trails[i4] = 0.08 + (k / perBird) * 2.1;
      trails[i4 + 1] = ((b * 29 + k * 7) % 97) / 97;
      writeHdrHex(colors, i3, k % 2 === 0 ? s.colA : s.colB, 1.75);
    }
  }

  const geo = new THREE.BufferGeometry();
  const posAttr = new THREE.BufferAttribute(positions, 3);
  const colAttr = new THREE.BufferAttribute(colors, 3);
  const orbitAttr = new THREE.BufferAttribute(orbits, 4);
  const trailAttr = new THREE.BufferAttribute(trails, 4);
  geo.setAttribute('position', posAttr);
  geo.setAttribute('color', colAttr);
  geo.setAttribute('aOrbit', orbitAttr);
  geo.setAttribute('aTrail', trailAttr);

  const mat = createParticleShaderMaterial({
    size: 0.42,
    opacity: 0.92,
    vertexShader: buildParticleVertexShader({
      attributes: 'attribute vec4 aOrbit;\nattribute vec4 aTrail;',
      colorExpression: 'color * fade',
      body:
        'vec3 p;float fade;' +
        'if(aTrail.w>0.5){float age=uTime-aTrail.x,dur=aTrail.y;' +
        'if(age<0.0||age>=dur){vColor=vec3(0.0);gl_Position=vec4(2.0,2.0,2.0,1.0);gl_PointSize=0.0;return;}' +
        'float l=age/dur;fade=max(0.0,1.0-l*l);' +
        'p=position+aOrbit.xyz*((1.0-exp(-0.9*age))/0.9)+vec3(0.0,-0.55*age*age,0.0);' +
        '}else{float lag=aTrail.x,sd=aTrail.y,a=(uTime-lag)*aOrbit.z+aOrbit.w,sp=0.35+lag*0.45;' +
        'p=vec3(position.x+cos(a)*aOrbit.x+sin(sd*17.3+uTime*1.4)*sp,' +
        'position.y+sin(a*2.0+aOrbit.w)*3.8+cos(sd*13.7+uTime*1.1)*0.35-lag*0.55,' +
        'position.z+sin(a)*aOrbit.y+cos(sd*19.1+uTime*1.3)*sp);' +
        'fade=(1.0-clamp(lag/2.2,0.0,1.0))*(0.7+0.3*sin(uTime*6.0+sd*31.4));}',
    }),
  });

  const points = new THREE.Points(geo, mat);
  points.frustumCulled = false;

  let activeCount = total;
  let burstCursor = 0;
  let lastTime = Number.NaN;

  return {
    points,
    setDensity(density) {
      activeCount = scaleParticleCount(total, density);
      geo.setDrawRange(0, activeCount);
      const limit = Math.min(burstCount, activeCount);
      burstCursor = limit > 0 ? burstCursor % limit : 0;
      return activeCount;
    },
    setScale(scale) {
      mat.uniforms.uScale.value = scale;
    },
    burst(x, y, z, colA = 0x35fff4, colB = 0xff42cc, amount = 24) {
      const limit = Math.min(burstCount, activeCount);
      if (amount <= 0 || limit <= 0) return;
      const start = burstCursor % limit;
      const now = Number.isFinite(lastTime) ? lastTime : 0;
      for (let k = 0; k < amount; k++) {
        const i = burstCursor++ % limit;
        const i3 = i * 3;
        const i4 = i * 4;
        const theta = (k / amount) * Math.PI * 2 + now * 0.7;
        const speed = 2.8 + ((k * 13) % 11) * 0.45;
        positions[i3] = x;
        positions[i3 + 1] = y;
        positions[i3 + 2] = z;
        orbits[i4] = Math.cos(theta) * speed;
        orbits[i4 + 1] = 1.6 + ((k * 7) % 9) * 0.35;
        orbits[i4 + 2] = Math.sin(theta) * speed;
        orbits[i4 + 3] = 0;
        trails[i4] = now;
        trails[i4 + 1] = 1.9 + (k % 5) * 0.2;
        trails[i4 + 2] = k / amount;
        trails[i4 + 3] = 1;
        writeHdrHex(colors, i3, k % 2 === 0 ? colA : colB, 1.85);
      }
      const written = Math.min(amount, limit);
      updateRingRange(posAttr, 3, start, written, limit);
      updateRingRange(colAttr, 3, start, written, limit);
      updateRingRange(orbitAttr, 4, start, written, limit);
      updateRingRange(trailAttr, 4, start, written, limit);
    },
    update(time) {
      if (time === lastTime) return;
      lastTime = time;
      mat.uniforms.uTime.value = time;
    },
  };
}
