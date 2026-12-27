import * as THREE from 'three';
import { alebrijes as alebrijeDefs, fountains as fountainDefs } from '../shared/navigation.js';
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

export function buildParticleVertexShader({ attributes = '', body, colorExpression = 'color' }) {
  const customAttributes = attributes.trim();
  return /* glsl */ `
uniform float uTime;
uniform float uSize;
uniform float uScale;
attribute vec3 color;
${customAttributes ? `${customAttributes}\n` : ''}varying vec3 vColor;
#include <fog_pars_vertex>

void main() {
${body}
  vColor = ${colorExpression};
  vec4 mvPosition = modelViewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * mvPosition;
  gl_PointSize = uSize * (uScale / max(0.001, -mvPosition.z));
  #include <fog_vertex>
}
`;
}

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
      updateRingRange(posAttr, 3, start, written, limit);
      updateRingRange(paramsAttr, 4, start, written, limit);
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

  const mat = createParticleShaderMaterial({
    size: 1.25,
    opacity: 0.96,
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

  const points = new THREE.Points(geo, mat);
  points.frustumCulled = false;

  let slot = 0;
  let currentTime = 0;
  let ambientTimer = 1.8;

  function spawn(x, y, z, theme = 'festive', spread = 1.0) {
    const b = slot++ % maxBursts;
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
