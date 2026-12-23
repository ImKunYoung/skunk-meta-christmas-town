import * as THREE from 'three';
import { fountains as fountainDefs } from '../shared/navigation.js';
import { scaleParticleCount } from './graphics.js';

const PARTICLE_FRAGMENT_SHADER = /* glsl */ `
uniform float uOpacity;
varying vec3 vColor;
#include <fog_pars_fragment>

void main() {
  gl_FragColor = vec4(vColor, uOpacity);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  #include <fog_fragment>
}
`;

export function createParticleShaderMaterial({ size, opacity, vertexShader }) {
  return new THREE.ShaderMaterial({
    uniforms: THREE.UniformsUtils.merge([
      THREE.UniformsLib.fog,
      {
        uTime: { value: 0 },
        uSize: { value: size },
        uScale: { value: 450 },
        uOpacity: { value: opacity },
      },
    ]),
    vertexShader,
    fragmentShader: PARTICLE_FRAGMENT_SHADER,
    fog: true,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
}

export function createSkyLanterns() {
  const count = 240;
  const positions = new Float32Array(count * 3);
  const colors = new Float32Array(count * 3);
  // aParams: x = speed, y = phase, z = spawnTime, w = indexMod (i % 45 encodes both i % 9 and i % 5)
  const params = new Float32Array(count * 4);
  const palette = [
    new THREE.Color('#ffbe55'),
    new THREE.Color('#ffe08c'),
    new THREE.Color('#ff7b54'),
    new THREE.Color('#ff5ae8'),
    new THREE.Color('#4cf5ff'),
  ];
  let seed = 41731;
  const rnd = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 0x100000000;
  };
  for (let i = 0; i < count; i++) {
    positions[i * 3] = (rnd() - 0.5) * 480;
    positions[i * 3 + 1] = 3 + rnd() * 92;
    positions[i * 3 + 2] = 10 - rnd() * 500;
    const c = palette[i % palette.length];
    colors[i * 3] = c.r * 1.55;
    colors[i * 3 + 1] = c.g * 1.55;
    colors[i * 3 + 2] = c.b * 1.55;
    params[i * 4] = 0.72 + rnd() * 1.05;
    params[i * 4 + 1] = rnd() * Math.PI * 2;
    params[i * 4 + 2] = 0;
    params[i * 4 + 3] = i % 45;
  }

  const geo = new THREE.BufferGeometry();
  const posAttr = new THREE.BufferAttribute(positions, 3);
  const paramsAttr = new THREE.BufferAttribute(params, 4);
  geo.setAttribute('position', posAttr);
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.setAttribute('aParams', paramsAttr);

  const mat = createParticleShaderMaterial({
    size: 0.92,
    opacity: 0.94,
    vertexShader: /* glsl */ `
      uniform float uTime;
      uniform float uSize;
      uniform float uScale;
      attribute vec3 color;
      attribute vec4 aParams;
      varying vec3 vColor;
      #include <fog_pars_vertex>

      void main() {
        float speed = aParams.x;
        float phase = aParams.y;
        float spawnTime = aParams.z;
        float indexMod = aParams.w;
        float dt = max(0.0, uTime - spawnTime);

        vec3 p = position;
        // Closed-form integral of sin(t * 0.55 + phase) * 0.45 from spawnTime to uTime
        p.x += (cos(spawnTime * 0.55 + phase) - cos(uTime * 0.55 + phase)) * (0.45 / 0.55);

        float yFirst = p.y + speed * dt;
        if (yFirst <= 115.0) {
          p.y = yFirst;
        } else {
          float tFirst = max(0.0, (115.0 - position.y) / speed);
          float tAfter = dt - tFirst;
          float yReset = 2.0 + mod(indexMod, 9.0);
          float ambientSpeed = 0.72 + mod(indexMod, 5.0) * 0.2;
          float span = 115.0 - yReset;
          p.y = yReset + mod(tAfter * ambientSpeed, span);
        }

        vColor = color;
        vec4 mvPosition = modelViewMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * mvPosition;
        gl_PointSize = uSize * (uScale / max(0.001, -mvPosition.z));
        #include <fog_vertex>
      }
    `,
  });

  const points = new THREE.Points(geo, mat);
  points.frustumCulled = false;
  let activeCount = count;
  let burstCursor = 0;
  let currentTime = 0;

  return {
    points,
    setDensity(density) {
      activeCount = scaleParticleCount(count, density);
      geo.setDrawRange(0, activeCount);
      burstCursor = activeCount > 0 ? burstCursor % activeCount : 0;
      return activeCount;
    },
    release(x, north, floor, amount = 22) {
      const limit = activeCount;
      if (amount <= 0 || limit <= 0) return;
      const start = burstCursor % limit;
      for (let k = 0; k < amount; k++) {
        const i = burstCursor++ % limit;
        positions[i * 3] = x + (Math.random() - 0.5) * 10;
        positions[i * 3 + 1] = floor + 1.4 + Math.random() * 2.8;
        positions[i * 3 + 2] = -north + (Math.random() - 0.5) * 10;
        params[i * 4] = 1.65 + Math.random() * 1.1;
        params[i * 4 + 2] = currentTime;
      }

      const written = Math.min(amount, limit);
      posAttr.clearUpdateRanges();
      paramsAttr.clearUpdateRanges();
      if (written >= limit) {
        posAttr.addUpdateRange(0, limit * 3);
        paramsAttr.addUpdateRange(0, limit * 4);
      } else if (start + written <= limit) {
        posAttr.addUpdateRange(start * 3, written * 3);
        paramsAttr.addUpdateRange(start * 4, written * 4);
      } else {
        const first = limit - start;
        const second = written - first;
        posAttr.addUpdateRange(start * 3, first * 3);
        posAttr.addUpdateRange(0, second * 3);
        paramsAttr.addUpdateRange(start * 4, first * 4);
        paramsAttr.addUpdateRange(0, second * 4);
      }
      posAttr.needsUpdate = true;
      paramsAttr.needsUpdate = true;
    },
    update(time) {
      currentTime = time;
      mat.uniforms.uTime.value = time;
    },
  };
}

/**
 * Shimmering glowing water-jet droplet arcs dancing above all 9 Coco plaza fountains!
 */
export function createFountainSparkles() {
  const perFountain = 28;
  const total = Math.max(1, fountainDefs.length * perFountain);
  const positions = new Float32Array(total * 3);
  const colors = new Float32Array(total * 3);
  // aParams: x = rMax, y = phaseOffset, z = angleOffset
  const params = new Float32Array(total * 3);
  const palette = {
    aqua: new THREE.Color('#45fff4'),
    fuchsia: new THREE.Color('#ff5ae8'),
    amber: new THREE.Color('#ffd452'),
  };
  if (!fountainDefs.length) {
    positions[1] = -9999;
  }
  for (let f = 0; f < fountainDefs.length; f++) {
    const ft = fountainDefs[f];
    const rMax = (ft.radius ?? 2.0) * 0.72;
    const base = palette[ft.color] ?? palette.aqua;
    const gold = palette.amber;
    for (let k = 0; k < perFountain; k++) {
      // Interleave droplet rounds across fountains so reduced drawRange keeps every fountain active.
      const idx = k * fountainDefs.length + f;
      positions[idx * 3] = ft.x;
      positions[idx * 3 + 1] = ft.floor;
      positions[idx * 3 + 2] = -ft.north;
      const c = k % 3 === 0 ? gold : base;
      colors[idx * 3] = c.r * 1.65;
      colors[idx * 3 + 1] = c.g * 1.65;
      colors[idx * 3 + 2] = c.b * 1.65;
      params[idx * 3] = rMax;
      params[idx * 3 + 1] = f * 0.37 + k / perFountain;
      params[idx * 3 + 2] = (k / perFountain) * Math.PI * 2;
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.setAttribute('aParams', new THREE.BufferAttribute(params, 3));

  const mat = createParticleShaderMaterial({
    size: 0.24,
    opacity: 0.9,
    vertexShader: /* glsl */ `
      uniform float uTime;
      uniform float uSize;
      uniform float uScale;
      attribute vec3 color;
      attribute vec3 aParams;
      varying vec3 vColor;
      #include <fog_pars_vertex>

      void main() {
        float phase = fract(uTime * 0.95 + aParams.y);
        float ang = aParams.z + uTime * 0.4;
        float rad = phase * aParams.x;
        float p2 = 2.0 * phase - 1.0;
        float arcY = 2.65 + (1.0 - p2 * p2) * 1.15 - phase * 2.15;

        vec3 p = position + vec3(cos(ang) * rad, max(0.55, arcY), sin(ang) * rad);

        vColor = color;
        vec4 mvPosition = modelViewMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * mvPosition;
        gl_PointSize = uSize * (uScale / max(0.001, -mvPosition.z));
        #include <fog_vertex>
      }
    `,
  });

  const points = new THREE.Points(geo, mat);
  points.frustumCulled = false;
  points.visible = fountainDefs.length > 0;

  return {
    points,
    setDensity(density) {
      if (!fountainDefs.length) {
        geo.setDrawRange(0, 0);
        return 0;
      }
      const activeCount = scaleParticleCount(total, density);
      geo.setDrawRange(0, activeCount);
      return activeCount;
    },
    update(time) {
      mat.uniforms.uTime.value = time;
    },
  };
}

/**
 * 640 Enchanted Bioluminescent Wonderland Fireflies & Fairy-Dust Motes gently drifting
 * across plazas, cafés, gardens, and promenades!
 */
export function createWonderlandFireflies() {
  const count = 640;
  const positions = new Float32Array(count * 3);
  const colors = new Float32Array(count * 3);
  const phases = new Float32Array(count);
  const palette = [
    new THREE.Color('#ffd86b'),
    new THREE.Color('#5ef7f2'),
    new THREE.Color('#ff6ee8'),
    new THREE.Color('#c2ff6b'),
    new THREE.Color('#b696ff'),
  ];
  let seed = 88217;
  const rnd = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 0x100000000;
  };
  for (let i = 0; i < count; i++) {
    const core = i < 240;
    positions[i * 3] = core ? (rnd() - 0.5) * 95 : (rnd() - 0.5) * 440;
    positions[i * 3 + 1] = core ? 1.0 + rnd() * 14.0 : -2.0 + rnd() * 28.0;
    positions[i * 3 + 2] = core ? -15 - rnd() * 155 : -10 - rnd() * 475;
    const c = palette[i % palette.length];
    colors[i * 3] = c.r * 1.5;
    colors[i * 3 + 1] = c.g * 1.5;
    colors[i * 3 + 2] = c.b * 1.5;
    phases[i] = rnd() * Math.PI * 2;
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));

  const mat = createParticleShaderMaterial({
    size: 0.34,
    opacity: 0.85,
    vertexShader: /* glsl */ `
      uniform float uTime;
      uniform float uSize;
      uniform float uScale;
      attribute vec3 color;
      attribute float aPhase;
      varying vec3 vColor;
      #include <fog_pars_vertex>

      void main() {
        vec3 p = position;
        // Closed-form integrals of the original sine/cosine drift velocities
        p.x += (cos(aPhase) - cos(uTime * 0.72 + aPhase)) * (0.35 / 0.72);
        p.y += (sin(uTime * 0.95 + aPhase * 1.3) - sin(aPhase * 1.3)) * (0.24 / 0.95);
        p.z += (sin(uTime * 0.65 + aPhase * 0.8) - sin(aPhase * 0.8)) * (0.35 / 0.65);

        vColor = color;
        vec4 mvPosition = modelViewMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * mvPosition;
        gl_PointSize = uSize * (uScale / max(0.001, -mvPosition.z));
        #include <fog_vertex>
      }
    `,
  });

  const points = new THREE.Points(geo, mat);
  points.frustumCulled = false;

  return {
    points,
    setDensity(density) {
      const activeCount = scaleParticleCount(count, density);
      geo.setDrawRange(0, activeCount);
      return activeCount;
    },
    update(time) {
      mat.uniforms.uTime.value = time;
    },
  };
}

export function createAdditivePoints(positions, colors, { size, opacity }) {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  const mat = new THREE.PointsMaterial({
    size,
    vertexColors: true,
    transparent: true,
    opacity,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const points = new THREE.Points(geo, mat);
  points.frustumCulled = false;
  return points;
}
