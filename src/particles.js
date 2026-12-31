import * as THREE from 'three';
import { fountains as fountainDefs } from '../shared/navigation.js';
import { ADDITIVE_FOG_FRAGMENT_GLSL } from './atmospheric-fog.js';
import { scaleParticleCount } from './graphics.js';

export { ADDITIVE_FOG_FRAGMENT_GLSL };

const PARTICLE_FRAGMENT_SHADER = /* glsl */ `
uniform float uOpacity;
varying vec3 vColor;
#include <fog_pars_fragment>
void main() {
float dist = length(gl_PointCoord - 0.5);
if (dist > 0.5) discard;
float halo = 1.0 - smoothstep(0.0, 0.5, dist);
float core = 1.0 - smoothstep(0.0, 0.22, dist);
float falloff = halo * halo * 0.65 + core * 0.35;
vec3 col = vColor;
${ADDITIVE_FOG_FRAGMENT_GLSL}
gl_FragColor = vec4(col, uOpacity * falloff);
#include <tonemapping_fragment>
#include <colorspace_fragment>
}
`;

export function buildParticleVertexShader({
  attributes = '',
  uniforms = '',
  body,
  colorExpression = 'color',
  sizeExpression = 'uSize',
}) {
  const customAttributes = attributes.trim();
  const customUniforms = uniforms.trim();
  return /* glsl */ `
uniform float uTime;
uniform float uSize;
uniform float uScale;
uniform float uMaxPointSize;
${customUniforms ? `${customUniforms}\n` : ''}attribute vec3 color;
${customAttributes ? `${customAttributes}\n` : ''}varying vec3 vColor;
#include <fog_pars_vertex>

void main() {
${body}
  vColor = ${colorExpression};
  vec4 mvPosition = modelViewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * mvPosition;
  gl_PointSize = clamp(${sizeExpression} * (uScale / max(0.001, -mvPosition.z)), 0.0, uMaxPointSize);
  #include <fog_vertex>
}
`;
}

export function createParticleShaderMaterial({
  size,
  opacity,
  vertexShader,
  maxPointSize = 36,
  extraUniforms = null,
}) {
  return new THREE.ShaderMaterial({
    uniforms: THREE.UniformsUtils.merge([
      THREE.UniformsLib.fog,
      {
        uTime: { value: 0 },
        uSize: { value: size },
        uScale: { value: 450 },
        uMaxPointSize: { value: maxPointSize },
        uOpacity: { value: opacity },
      },
      ...(extraUniforms ? [extraUniforms] : []),
    ]),
    vertexShader,
    fragmentShader: PARTICLE_FRAGMENT_SHADER,
    fog: true,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
}

function updateRingRange(attr, stride, start, written, limit) {
  attr.clearUpdateRanges();
  if (written >= limit) {
    attr.addUpdateRange(0, limit * stride);
  } else if (start + written <= limit) {
    attr.addUpdateRange(start * stride, written * stride);
  } else {
    const first = limit - start;
    attr.addUpdateRange(start * stride, first * stride);
    attr.addUpdateRange(0, (written - first) * stride);
  }
  attr.needsUpdate = true;
}

function createParticlePoints(geo, mat) {
  const points = new THREE.Points(geo, mat);
  points.frustumCulled = false;
  return points;
}

function createPointsDisposer(points, geo, mat) {
  let disposed = false;
  return () => {
    if (disposed) return;
    disposed = true;
    points.parent?.remove(points);
    geo.dispose();
    mat.dispose();
  };
}

function createSeededRandom(seed) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 0x100000000;
  };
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
  const rnd = createSeededRandom(41731);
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

  const baseOpacity = 0.94;
  const mat = createParticleShaderMaterial({
    size: 0.92,
    opacity: baseOpacity,
    vertexShader: buildParticleVertexShader({
      attributes: 'attribute vec4 aParams;',
      body: /* glsl */ `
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
      `,
    }),
  });

  const points = createParticlePoints(geo, mat);
  let activeCount = count;
  let burstCursor = 0;
  let currentTime = 0;

  return {
    points,
    setOpacityScale(scale) {
      const s = Number.isFinite(scale) ? Math.max(0, Math.min(2, scale)) : 1;
      mat.uniforms.uOpacity.value = baseOpacity * s;
      return mat.uniforms.uOpacity.value;
    },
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
      updateRingRange(posAttr, 3, start, written, limit);
      updateRingRange(paramsAttr, 4, start, written, limit);
    },
    update(time) {
      currentTime = time;
      mat.uniforms.uTime.value = time;
    },
    dispose: createPointsDisposer(points, geo, mat),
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

  const baseOpacity = 0.9;
  const mat = createParticleShaderMaterial({
    size: 0.24,
    opacity: baseOpacity,
    vertexShader: buildParticleVertexShader({
      attributes: 'attribute vec3 aParams;',
      body: /* glsl */ `
        float phase = fract(uTime * 0.95 + aParams.y);
        float ang = aParams.z + uTime * 0.4;
        float rad = phase * aParams.x;
        float p2 = 2.0 * phase - 1.0;
        float arcY = 2.65 + (1.0 - p2 * p2) * 1.15 - phase * 2.15;

        vec3 p = position + vec3(cos(ang) * rad, max(0.55, arcY), sin(ang) * rad);
      `,
    }),
  });

  const points = createParticlePoints(geo, mat);
  points.visible = fountainDefs.length > 0;

  return {
    points,
    setOpacityScale(scale) {
      const s = Number.isFinite(scale) ? Math.max(0, Math.min(2, scale)) : 1;
      mat.uniforms.uOpacity.value = baseOpacity * s;
      return mat.uniforms.uOpacity.value;
    },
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
    dispose: createPointsDisposer(points, geo, mat),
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
  const rnd = createSeededRandom(88217);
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

  const baseOpacity = 0.85;
  const mat = createParticleShaderMaterial({
    size: 0.34,
    opacity: baseOpacity,
    vertexShader: buildParticleVertexShader({
      attributes: 'attribute float aPhase;',
      body: /* glsl */ `
        vec3 p = position;
        // Closed-form integrals of the original sine/cosine drift velocities
        p.x += (cos(aPhase) - cos(uTime * 0.72 + aPhase)) * (0.35 / 0.72);
        p.y += (sin(uTime * 0.95 + aPhase * 1.3) - sin(aPhase * 1.3)) * (0.24 / 0.95);
        p.z += (sin(uTime * 0.65 + aPhase * 0.8) - sin(aPhase * 0.8)) * (0.35 / 0.65);
      `,
    }),
  });

  const points = createParticlePoints(geo, mat);

  return {
    points,
    setOpacityScale(scale) {
      const s = Number.isFinite(scale) ? Math.max(0, Math.min(2, scale)) : 1;
      mat.uniforms.uOpacity.value = baseOpacity * s;
      return mat.uniforms.uOpacity.value;
    },
    setDensity(density) {
      const activeCount = scaleParticleCount(count, density);
      geo.setDrawRange(0, activeCount);
      return activeCount;
    },
    update(time) {
      mat.uniforms.uTime.value = time;
    },
    dispose: createPointsDisposer(points, geo, mat),
  };
}

const FIREWORK_PALETTE_HEX = {
  festive: ['#ffcb47', '#ff3cc8', '#4cf5ff', '#b28cff', '#ff6e48'],
  warm: ['#ffbe42', '#ffe69e', '#ff7b3e', '#ff9d52'],
  crystal: ['#45fff4', '#9e8bff', '#ff62ec', '#c4ffff'],
  confetti: ['#ff47b8', '#ffd93d', '#45fff4', '#7bff6b', '#ff6b4a'],
};

const FIREWORK_PALETTES = Object.fromEntries(
  Object.entries(FIREWORK_PALETTE_HEX).map(([theme, hexList]) => [
    theme,
    hexList.map((hex) => {
      const c = new THREE.Color(hex);
      return [c.r * 1.85, c.g * 1.85, c.b * 1.85];
    }),
  ]),
);

export function createFireworks() {
  const perBurst = 56;
  const maxBursts = 8;
  const total = perBurst * maxBursts;
  const positions = new Float32Array(total * 3);
  const velocities = new Float32Array(total * 3);
  const colors = new Float32Array(total * 3);
  // aTiming: x = spawnTime, y = duration (initialized to 0 so unspawned vertices are hidden)
  const timings = new Float32Array(total * 2);

  const geo = new THREE.BufferGeometry();
  const posAttr = new THREE.BufferAttribute(positions, 3);
  const velAttr = new THREE.BufferAttribute(velocities, 3);
  const colAttr = new THREE.BufferAttribute(colors, 3);
  const timingAttr = new THREE.BufferAttribute(timings, 2);
  geo.setAttribute('position', posAttr);
  geo.setAttribute('aVelocity', velAttr);
  geo.setAttribute('color', colAttr);
  geo.setAttribute('aTiming', timingAttr);

  const baseOpacity = 0.96;
  const mat = createParticleShaderMaterial({
    size: 1.25,
    opacity: baseOpacity,
    vertexShader: buildParticleVertexShader({
      attributes: 'attribute vec3 aVelocity;\nattribute vec2 aTiming;',
      colorExpression: 'color * fade',
      body: /* glsl */ `
        float age = uTime - aTiming.x;
        float duration = aTiming.y;
        if (age < 0.0 || age >= duration) {
          vColor = vec3(0.0);
          gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
          gl_PointSize = 0.0;
          return;
        }
        float life = age / duration;
        float fade = max(0.0, 1.0 - life * life);
        // Closed-form damped motion: horizontal drag 0.85/s, vertical drag 0.65/s, gravity -3.6/s^2
        float horizFactor = (1.0 - exp(-0.85 * age)) / 0.85;
        float vertFactor = (1.0 - exp(-0.65 * age)) / 0.65;
        vec3 p = vec3(
          position.x + aVelocity.x * horizFactor,
          position.y + (aVelocity.y + 3.6 / 0.65) * vertFactor - (3.6 / 0.65) * age,
          position.z + aVelocity.z * horizFactor
        );
      `,
    }),
  });

  const points = createParticlePoints(geo, mat);

  let activeBursts = maxBursts;
  let slot = 0;
  let currentTime = 0;
  let ambientTimer = 1.8;

  function setDensity(density) {
    activeBursts = scaleParticleCount(maxBursts, density);
    geo.setDrawRange(0, activeBursts * perBurst);
    points.visible = activeBursts > 0;
    slot = activeBursts > 0 ? slot % activeBursts : 0;
    return activeBursts;
  }

  function spawn(x, y, z, theme = 'festive', spread = 1.0) {
    if (activeBursts <= 0) return;
    const b = slot++ % activeBursts;
    const startVertex = b * perBurst;
    const duration = 2.4 + Math.random() * 0.7;
    const spawnTime = currentTime;
    const cols = FIREWORK_PALETTES[theme] ?? FIREWORK_PALETTES.festive;
    const baseCol = cols[Math.floor(Math.random() * cols.length)];
    const accentCol = cols[(Math.floor(Math.random() * cols.length) + 1) % cols.length];

    for (let k = 0; k < perBurst; k++) {
      const idx = startVertex + k;
      const i3 = idx * 3;
      const i2 = idx * 2;
      const theta = Math.random() * Math.PI * 2;
      const phi = Math.acos(2 * Math.random() - 1);
      const speed = (6.0 + Math.random() * 9.5) * spread;
      positions[i3] = x;
      positions[i3 + 1] = y;
      positions[i3 + 2] = z;
      velocities[i3] = Math.sin(phi) * Math.cos(theta) * speed;
      velocities[i3 + 1] = Math.cos(phi) * speed + 2.4;
      velocities[i3 + 2] = Math.sin(phi) * Math.sin(theta) * speed;
      const c = theme === 'confetti' ? cols[k % cols.length] : k % 3 === 0 ? accentCol : baseCol;
      colors[i3] = c[0];
      colors[i3 + 1] = c[1];
      colors[i3 + 2] = c[2];
      timings[i2] = spawnTime;
      timings[i2 + 1] = duration;
    }

    posAttr.clearUpdateRanges();
    velAttr.clearUpdateRanges();
    colAttr.clearUpdateRanges();
    timingAttr.clearUpdateRanges();

    posAttr.addUpdateRange(startVertex * 3, perBurst * 3);
    velAttr.addUpdateRange(startVertex * 3, perBurst * 3);
    colAttr.addUpdateRange(startVertex * 3, perBurst * 3);
    timingAttr.addUpdateRange(startVertex * 2, perBurst * 2);

    posAttr.needsUpdate = true;
    velAttr.needsUpdate = true;
    colAttr.needsUpdate = true;
    timingAttr.needsUpdate = true;
  }

  return {
    points,
    setOpacityScale(scale) {
      const s = Number.isFinite(scale) ? Math.max(0, Math.min(2, scale)) : 1;
      mat.uniforms.uOpacity.value = baseOpacity * s;
      return mat.uniforms.uOpacity.value;
    },
    setDensity,
    spawn,
    update(dt) {
      if (!dt) return;
      currentTime += dt;
      mat.uniforms.uTime.value = currentTime;
      ambientTimer -= dt;
      if (ambientTimer <= 0) {
        ambientTimer = 3.2 + Math.random() * 3.0;
        spawn(
          (Math.random() - 0.5) * 320,
          40 + Math.random() * 44,
          -80 - Math.random() * 360,
          'festive',
        );
      }
    },
    dispose: createPointsDisposer(points, geo, mat),
  };
}
