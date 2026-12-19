import * as THREE from 'three';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import dracoWasm from 'three/addons/libs/draco/gltf/draco_decoder.wasm?url';
import dracoWrapper from 'three/addons/libs/draco/gltf/draco_wasm_wrapper.js?url';
import { createCharacter } from './character.js';

const EYE_HEIGHT = 1.64;
const SIT_EYE_HEIGHT = 1.14;
const FIRST_PERSON_FOV = 64;
const VISTA_FOV = 57;
const START_PITCH = 0.035;
const GLB_URL = '/assets/ciudad.glb?v=20261220-coco2';

function firmament() {
  const material = new THREE.ShaderMaterial({
    uniforms: {
      zenith: { value: new THREE.Color('#191a3c') },
      horizon: { value: new THREE.Color('#6862a3') },
      night: { value: new THREE.Color('#2e2755') },
      cloud: { value: new THREE.Color('#b573ad') },
      lunar: { value: new THREE.Color('#ffe1a9') },
    },
    vertexShader: `varying vec3 sky; void main() {
      sky = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
    }`,
    fragmentShader: `
      uniform vec3 zenith, horizon, night, cloud, lunar;
      varying vec3 sky;
      float noise(vec2 v) { return fract(sin(dot(v, vec2(127.13, 311.7))) * 43758.5453); }
      float softNoise(vec2 v) {
        vec2 i = floor(v), f = fract(v); f = f*f*(3.-2.*f);
        return mix(mix(noise(i), noise(i+vec2(1.,0.)), f.x),
          mix(noise(i+vec2(0.,1.)),noise(i+vec2(1.,1.)), f.x), f.y);
      }
      void main() {
        vec3 d = normalize(sky);
        float height = d.y;
        vec3 col = mix(horizon, zenith, smoothstep(-.12, .52, height));
        col = mix(col, night, smoothstep(0., .43, -height));
        vec2 uv = vec2(atan(d.x, -d.z), height);
        float nebula = softNoise(uv*vec2(8., 15.))*.65 + softNoise(uv*vec2(19.,38.))*.35;
        col = mix(col, cloud, smoothstep(.34,.83,nebula)*exp(-abs(height-.12)*4.7)*.28);
        vec2 cell = uv*vec2(220.,250.);
        float rnd = noise(floor(cell));
        vec2 offset = vec2(noise(floor(cell)+3.1), noise(floor(cell)+7.4))-.5;
        float star = (1.-smoothstep(.024, .145, length(fract(cell)-.5-offset*.63))) * step(.976, rnd);
        col += vec3(.55,.44,.33)*star*smoothstep(.025,.36,height);
        float moon = length(d - normalize(vec3(.37,.34,-1.)));
        float edge = 1.-smoothstep(.016,.018,moon);
        col += lunar * (edge * .81 + .16 * exp(-moon*24.));
        gl_FragColor = vec4(col,1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
    side: THREE.BackSide,
    depthWrite: false,
    toneMapped: false,
  });
  return new THREE.Mesh(new THREE.SphereGeometry(430, 20, 12), material);
}

function driftingPetals() {
  const size = 920;
  const points = new Float32Array(size * 3);
  const seeds = new Float32Array(size);
  let state = 92173;
  const random = () => (state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 0x100000000;
  for (let i = 0; i < size; i++) {
    const tide = i < 700;
    points[i * 3] = tide ? (i % 2 ? -1 : 1) * (4.04 + random() * 0.83) : (random() - 0.5) * 60;
    points[i * 3 + 1] = tide ? -2 : 0.9 + random() * 10.5;
    points[i * 3 + 2] = tide ? 7 - random() * 45 : -49 - random() * 62;
    seeds[i] = random();
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(points, 3));
  geo.setAttribute('seed', new THREE.BufferAttribute(seeds, 1));
  const material = new THREE.ShaderMaterial({
    uniforms: { elapsed: { value: 0 } },
    vertexShader: `uniform float elapsed; attribute float seed; varying float tint, opacity;
      void main() {
        vec3 p = position;
        p.x += sin(elapsed*.73+seed*32.4)*.32;
        p.z += cos(elapsed*.65+seed*16.5)*.4;
        if (p.y < 0.) {
          float drop = mod(seed*12.5+elapsed*(.62+seed*1.1),12.5);
          p.y = .32-drop;
          opacity = (1.-smoothstep(7.,12.5,drop))*.58;
        } else {
          p.y += sin(elapsed*.72+seed*28.4)*.85;
          opacity = .28+sin(elapsed*.91+seed*27.)*.15;
        }
        tint = seed;
        vec4 view = modelViewMatrix * vec4(p,1.);
        gl_Position = projectionMatrix * view;
        gl_PointSize = clamp(105. * (.52 + seed*.69) / -view.z, 1., 9.);
      }`,
    fragmentShader: `varying float tint, opacity; void main() {
      float l = length(gl_PointCoord-.5);
      vec3 col = mix(vec3(1.,.23,.015),vec3(1.,.74,.30), tint);
      gl_FragColor = vec4(col, (1.-smoothstep(.08,.5,l))*opacity);
      #include <colorspace_fragment>
    }`,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const group = new THREE.Points(geo, material);
  group.frustumCulled = false;
  return group;
}

function createSkyLanterns() {
  const count = 110;
  const positions = new Float32Array(count * 3);
  const colors = new Float32Array(count * 3);
  const speeds = new Float32Array(count);
  const phases = new Float32Array(count);
  const palette = [new THREE.Color('#ffbe55'), new THREE.Color('#ffd98a'), new THREE.Color('#ff8e66'), new THREE.Color('#f992ed')];
  let seed = 41731;
  const rnd = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 0x100000000;
  for (let i = 0; i < count; i++) {
    positions[i * 3] = (rnd() - 0.5) * 180;
    positions[i * 3 + 1] = 2 + rnd() * 64;
    positions[i * 3 + 2] = -20 - rnd() * 210;
    const c = palette[i % palette.length];
    colors[i * 3] = c.r * 1.45;
    colors[i * 3 + 1] = c.g * 1.45;
    colors[i * 3 + 2] = c.b * 1.45;
    speeds[i] = 0.65 + rnd() * 0.95;
    phases[i] = rnd() * Math.PI * 2;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  const mat = new THREE.PointsMaterial({
    size: 0.72,
    vertexColors: true,
    transparent: true,
    opacity: 0.92,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const points = new THREE.Points(geo, mat);
  points.frustumCulled = false;
  let burstCursor = 0;
  return {
    points,
    release(x, north, floor, amount = 18) {
      for (let k = 0; k < amount; k++) {
        const i = (burstCursor++) % count;
        positions[i * 3] = x + (Math.random() - 0.5) * 8;
        positions[i * 3 + 1] = floor + 1.5 + Math.random() * 2.5;
        positions[i * 3 + 2] = -north + (Math.random() - 0.5) * 8;
        speeds[i] = 1.45 + Math.random() * 0.9;
      }
      geo.attributes.position.needsUpdate = true;
    },
    update(time, dt) {
      for (let i = 0; i < count; i++) {
        positions[i * 3] += Math.sin(time * 0.55 + phases[i]) * 0.35 * dt;
        positions[i * 3 + 1] += speeds[i] * dt;
        if (positions[i * 3 + 1] > 78) {
          positions[i * 3 + 1] = 2 + (i % 7);
          speeds[i] = 0.65 + (i % 5) * 0.18;
        }
      }
      geo.attributes.position.needsUpdate = true;
    },
  };
}

function createFireworks() {
  const perBurst = 44;
  const maxBursts = 6;
  const total = perBurst * maxBursts;
  const positions = new Float32Array(total * 3);
  const velocities = new Float32Array(total * 3);
  const colors = new Float32Array(total * 3);
  const ages = new Float32Array(maxBursts).fill(99);
  const durations = new Float32Array(maxBursts).fill(2.4);
  positions.fill(-9999);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  const mat = new THREE.PointsMaterial({
    size: 1.05,
    vertexColors: true,
    transparent: true,
    opacity: 0.95,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const points = new THREE.Points(geo, mat);
  points.frustumCulled = false;
  let slot = 0;
  let ambientTimer = 2.5;

  const palettes = {
    festive: ['#ffcb57', '#ff71c6', '#69f5ee', '#b294ff', '#ff7b54'],
    warm: ['#ffbe47', '#ffe29c', '#ff824d', '#f5a962'],
    crystal: ['#5ef7f2', '#9e8bff', '#f588ed', '#b4ffff'],
  };

  function spawn(x, y, z, theme = 'festive') {
    const b = (slot++) % maxBursts;
    ages[b] = 0;
    durations[b] = 2.3 + Math.random() * 0.6;
    const cols = palettes[theme] ?? palettes.festive;
    const baseCol = new THREE.Color(cols[Math.floor(Math.random() * cols.length)]);
    const accentCol = new THREE.Color(cols[(Math.floor(Math.random() * cols.length) + 1) % cols.length]);
    for (let k = 0; k < perBurst; k++) {
      const idx = b * perBurst + k;
      const theta = Math.random() * Math.PI * 2;
      const phi = Math.acos(2 * Math.random() - 1);
      const speed = 5.5 + Math.random() * 8.5;
      positions[idx * 3] = x;
      positions[idx * 3 + 1] = y;
      positions[idx * 3 + 2] = z;
      velocities[idx * 3] = Math.sin(phi) * Math.cos(theta) * speed;
      velocities[idx * 3 + 1] = Math.cos(phi) * speed + 2.2;
      velocities[idx * 3 + 2] = Math.sin(phi) * Math.sin(theta) * speed;
      const c = k % 3 === 0 ? accentCol : baseCol;
      colors[idx * 3] = c.r * 1.7;
      colors[idx * 3 + 1] = c.g * 1.7;
      colors[idx * 3 + 2] = c.b * 1.7;
    }
    geo.attributes.position.needsUpdate = true;
    geo.attributes.color.needsUpdate = true;
  }

  return {
    points,
    spawn,
    update(dt) {
      ambientTimer -= dt;
      if (ambientTimer <= 0) {
        ambientTimer = 4.5 + Math.random() * 3.5;
        spawn((Math.random() - 0.5) * 110, 32 + Math.random() * 28, -95 - Math.random() * 115, 'festive');
      }
      let active = false;
      for (let b = 0; b < maxBursts; b++) {
        if (ages[b] >= durations[b]) continue;
        active = true;
        ages[b] += dt;
        const life = ages[b] / durations[b];
        const fade = Math.max(0, 1 - life * life);
        for (let k = 0; k < perBurst; k++) {
          const idx = b * perBurst + k;
          if (ages[b] >= durations[b]) {
            positions[idx * 3 + 1] = -9999;
          } else {
            velocities[idx * 3] *= 1 - 0.9 * dt;
            velocities[idx * 3 + 1] = velocities[idx * 3 + 1] * (1 - 0.7 * dt) - 3.6 * dt;
            velocities[idx * 3 + 2] *= 1 - 0.9 * dt;
            positions[idx * 3] += velocities[idx * 3] * dt;
            positions[idx * 3 + 1] += velocities[idx * 3 + 1] * dt;
            positions[idx * 3 + 2] += velocities[idx * 3 + 2] * dt;
            colors[idx * 3] *= 0.985 + 0.015 * fade;
            colors[idx * 3 + 1] *= 0.985 + 0.015 * fade;
            colors[idx * 3 + 2] *= 0.985 + 0.015 * fade;
          }
        }
      }
      if (active) {
        geo.attributes.position.needsUpdate = true;
        geo.attributes.color.needsUpdate = true;
      }
    },
  };
}

export function createWorld(canvas, names) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 1.4));
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.13;
  const scene = new THREE.Scene();
  scene.fog = new THREE.FogExp2('#5e548c', 0.0092);
  scene.add(new THREE.HemisphereLight('#dec6ef', '#8b5377', 1.72));
  const key = new THREE.DirectionalLight('#fff1d8', 1.73);
  key.position.set(-19, 31, 16);
  scene.add(key);
  const rim = new THREE.DirectionalLight('#9c8aff', 1.06);
  rim.position.set(22, 16, -31);
  scene.add(rim);
  const sky = firmament();
  const petals = driftingPetals();
  const lanterns = createSkyLanterns();
  const fireworks = createFireworks();
  scene.add(sky, petals, lanterns.points, fireworks.points);

  const outdoorFog = new THREE.Color('#5e548c');
  const caveFog = new THREE.Color('#275473');
  const tunnelFog = new THREE.Color('#472f59');
  let targetMood = 'outdoor';
  let sitting = false;
  let eyeHeight = EYE_HEIGHT;

  const camera = new THREE.PerspectiveCamera(VISTA_FOV, 1, 0.085, 520);
  const post = new EffectComposer(renderer);
  post.addPass(new RenderPass(scene, camera));
  post.addPass(new UnrealBloomPass(new THREE.Vector2(1, 1), 0.36, 0.42, 1.04));
  post.addPass(new OutputPass());
  const actors = new Map();
  let width;
  let height;
  let yaw = 0;
  let pitch = START_PITCH;

  function resize() {
    width = canvas.clientWidth;
    height = canvas.clientHeight;
    renderer.setSize(width, height, false);
    post.setSize(width, height);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
  }

  resize();
  window.addEventListener('resize', resize);

  return {
    get yaw() { return yaw; },
    async load() {
      const draco = new DRACOLoader().setDecoderPath({ js: dracoWrapper, wasm: dracoWasm }).setWorkerLimit(2);
      try {
        const { scene: city } = await new GLTFLoader().setDRACOLoader(draco).loadAsync(GLB_URL);
        scene.add(city);
        renderer.compile(scene, camera);
      } finally {
        draco.dispose();
      }
    },
    setMood(mood) {
      targetMood = mood;
    },
    setSitting(active) {
      sitting = Boolean(active);
    },
    celebrate(kind, x, north, floor) {
      if (kind === 'lanterns' || kind === 'shrine_lanterns') {
        lanterns.release(x, north, floor, kind === 'shrine_lanterns' ? 28 : 16);
      }
      if (kind === 'crystal_shimmer') {
        fireworks.spawn(x, floor + 2.8, -north, 'crystal');
      } else if (kind === 'tunnel_glow') {
        fireworks.spawn(x, floor + 3.0, -north, 'warm');
      } else if (kind === 'firework_warm' || kind === 'shrine_lanterns') {
        fireworks.spawn(x, floor + 18, -north - 14, 'warm');
      } else {
        fireworks.spawn(x, floor + 22, -north - 16, 'festive');
      }
    },
    add(player) {
      actors.set(player.id, createCharacter(scene, names, player));
    },
    update(player) {
      actors.get(player.id)?.update(player);
    },
    remove(id) {
      actors.get(id)?.dispose();
      actors.delete(id);
    },
    clear() {
      for (const actor of actors.values()) actor.dispose();
      actors.clear();
      yaw = 0;
      pitch = START_PITCH;
      sitting = false;
      eyeHeight = EYE_HEIGHT;
      targetMood = 'outdoor';
    },
    look(dx, dy) {
      yaw = (yaw + dx * 0.0045) % (Math.PI * 2);
      pitch = THREE.MathUtils.clamp(pitch - dy * 0.004, -1.22, 1.22);
    },
    frame(time, dt, player) {
      const fov = player ? FIRST_PERSON_FOV : VISTA_FOV;
      if (camera.fov !== fov) {
        camera.fov = fov;
        camera.updateProjectionMatrix();
      }
      if (player) {
        const { x, north, floor } = player;
        const goalEye = sitting ? SIT_EYE_HEIGHT : EYE_HEIGHT;
        eyeHeight += (goalEye - eyeHeight) * Math.min(1, dt * 7);
        const eye = floor + eyeHeight;
        const horizontal = Math.cos(pitch);
        camera.position.set(x, eye, -north);
        camera.lookAt(x + Math.sin(yaw) * horizontal, eye + Math.sin(pitch), -north - Math.cos(yaw) * horizontal);
      } else {
        const p = time * 0.07;
        camera.position.set(-12.8 + Math.sin(p) * 1.25, 7.65 + Math.cos(p) * 0.6, 19 + Math.sin(p) * 0.7);
        camera.lookAt(3.7, 10.2, -54);
      }
      const moodColor = targetMood === 'cave' ? caveFog : targetMood === 'tunnel' ? tunnelFog : outdoorFog;
      const moodDensity = targetMood === 'cave' ? 0.0155 : targetMood === 'tunnel' ? 0.012 : 0.0092;
      scene.fog.color.lerp(moodColor, Math.min(1, dt * 3.5));
      scene.fog.density += (moodDensity - scene.fog.density) * Math.min(1, dt * 3.5);
      camera.updateMatrixWorld();
      sky.position.copy(camera.position);
      petals.material.uniforms.elapsed.value = time;
      lanterns.update(time, dt);
      fireworks.update(dt);
      for (const actor of actors.values()) actor.animate(camera, width, height, dt);
      post.render(dt);
    },
  };
}
