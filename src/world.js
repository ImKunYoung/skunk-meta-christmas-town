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
import { floorAt } from '../shared/navigation.js';

function firmament() {
  const material = new THREE.ShaderMaterial({
    uniforms: {
      zenith: { value: new THREE.Color('#23163a') },
      horizon: { value: new THREE.Color('#7463a4') },
      night: { value: new THREE.Color('#342451') },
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

export function createWorld(canvas, names) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 1.4));
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.13;
  const scene = new THREE.Scene();
  scene.fog = new THREE.FogExp2('#665787', 0.0102);
  scene.add(new THREE.HemisphereLight('#dec6ef', '#8b5377', 1.72));
  const key = new THREE.DirectionalLight('#fff1d8', 1.73);
  key.position.set(-19, 31, 16);
  scene.add(key);
  const rim = new THREE.DirectionalLight('#9c8aff', 1.06);
  rim.position.set(22, 16, -31);
  scene.add(rim);
  const sky = firmament();
  const petals = driftingPetals();
  scene.add(sky, petals);

  const camera = new THREE.PerspectiveCamera(57, 1, 0.09, 520);
  const post = new EffectComposer(renderer);
  post.addPass(new RenderPass(scene, camera));
  post.addPass(new UnrealBloomPass(new THREE.Vector2(1, 1), 0.36, 0.42, 1.04));
  post.addPass(new OutputPass());
  const actors = new Map();
  const aim = new THREE.Vector3();
  const position = new THREE.Vector3();
  const lookedAt = new THREE.Vector3();
  let width;
  let height;
  let snap = true;
  let yaw = 0;
  let pitch = 0.435;
  let distance = 6.7;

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
        const { scene: city } = await new GLTFLoader().setDRACOLoader(draco).loadAsync('/assets/ciudad.glb');
        scene.add(city);
        renderer.compile(scene, camera);
      } finally {
        draco.dispose();
      }
    },
    add(player, remote) {
      actors.set(player.id, createCharacter(scene, names, player, remote));
    },
    update(id, x, north, angle) {
      actors.get(id)?.update(x, north, angle);
    },
    remove(id) {
      actors.get(id)?.dispose();
      actors.delete(id);
    },
    clear() {
      for (const actor of actors.values()) actor.dispose();
      actors.clear();
      yaw = 0;
      pitch = 0.435;
      distance = 6.7;
      snap = true;
    },
    look(dx, dy) {
      yaw -= dx * 0.006;
      pitch = THREE.MathUtils.clamp(pitch + dy * 0.0038, 0.16, 0.87);
    },
    zoom(delta) {
      distance = THREE.MathUtils.clamp(distance + delta * 0.008, 3.8, 14.2);
    },
    frame(time, dt, player) {
      if (player) {
        const { x, north } = player;
        const floor = floorAt(x, north) ?? 0;
        const sx = Math.sin(yaw);
        const nz = Math.cos(yaw);
        const behind = distance * Math.cos(pitch);
        position.set(x - sx * behind, floor + 1.18 + distance * Math.sin(pitch), -north + nz * behind);
        aim.set(x + sx * 4.25, floor + 2.12, -north - nz * 4.25);
      } else {
        const p = time * 0.07;
        position.set(-12.8 + Math.sin(p) * 1.25, 7.65 + Math.cos(p) * 0.6, 19 + Math.sin(p) * 0.7);
        aim.set(3.7, 10.2, -54);
      }
      const mix = snap ? 1 : 1 - Math.exp(-dt * 11);
      snap = false;
      camera.position.lerp(position, mix);
      lookedAt.lerp(aim, mix);
      camera.lookAt(lookedAt);
      camera.updateMatrixWorld();
      sky.position.copy(camera.position);
      petals.material.uniforms.elapsed.value = time;
      for (const actor of actors.values()) actor.animate(camera, width, height, dt);
      post.render(dt);
    },
  };
}
