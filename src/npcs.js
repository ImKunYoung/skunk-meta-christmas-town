import * as THREE from 'three';
import { npcs as npcDefs } from '../shared/navigation.js';
import { createParticleShaderMaterial } from './particles.js';

// Shared low-poly geometries & materials so 55+ animated skeleton NPCs stay ultra-fast!
const headGeo = new THREE.SphereGeometry(1, 10, 8);
const boxGeo = new THREE.BoxGeometry(1, 1, 1);
const cylGeo = new THREE.CylinderGeometry(0.23, 0.17, 0.54, 8);
const coneGeo = new THREE.ConeGeometry(0.11, 0.24, 8);
const brimGeo = new THREE.CylinderGeometry(0.46, 0.48, 0.055, 12);
const crownGeo = new THREE.TorusGeometry(0.20, 0.055, 6, 12);

const boneMat = new THREE.MeshStandardMaterial({ color: 0xfff0cc, roughness: 0.78 });
const eyeMat = new THREE.MeshStandardMaterial({ color: 0x22142d, roughness: 0.9 });
const pantsMat = new THREE.MeshStandardMaterial({ color: 0x271e3f, roughness: 0.82 });
const shoeMat = new THREE.MeshStandardMaterial({ color: 0x191426, roughness: 0.75 });
const goldMat = new THREE.MeshStandardMaterial({ color: 0xf4b252, emissive: 0xd98e38, emissiveIntensity: 0.45, roughness: 0.38 });
const brassMat = new THREE.MeshStandardMaterial({ color: 0xffd268, emissive: 0xffa724, emissiveIntensity: 0.65, roughness: 0.28, metalness: 0.4 });
const petalMat = new THREE.MeshStandardMaterial({ color: 0xff9d24, emissive: 0xff7b14, emissiveIntensity: 0.95, roughness: 0.4 });
const fuchsiaMat = new THREE.MeshStandardMaterial({ color: 0xff40c8, emissive: 0xff2eb8, emissiveIntensity: 0.9, roughness: 0.35 });
const aquaMat = new THREE.MeshStandardMaterial({ color: 0x45fff4, emissive: 0x22e8e0, emissiveIntensity: 0.9, roughness: 0.35 });
const lanternGlow = new THREE.MeshStandardMaterial({ color: 0xffe094, emissive: 0xffba42, emissiveIntensity: 2.2, roughness: 0.25 });
const woodMat = new THREE.MeshStandardMaterial({ color: 0x8c4b2b, roughness: 0.65 });
const paperMat = new THREE.MeshStandardMaterial({ color: 0xf5eadc, roughness: 0.7 });

const MUSICAL_SOUNDS = new Set(['guitar', 'violin', 'trumpet', 'accordion', 'maracas', 'singer']);

const coatCache = new Map();
function coatMaterial(hex) {
  let mat = coatCache.get(hex);
  if (!mat) {
    mat = new THREE.MeshStandardMaterial({ color: hex, roughness: 0.72 });
    coatCache.set(hex, mat);
  }
  return mat;
}

function addPiece(parent, geo, mat, x, y, z, sx = 1, sy = 1, sz = 1) {
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y, z);
  m.scale.set(sx, sy, sz);
  parent.add(m);
  return m;
}

function buildSkeletonNpc(def) {
  const root = new THREE.Group();
  const body = new THREE.Group();
  root.add(body);
  const coat = coatMaterial(def.color);

  // Calavera torso, waist, neck & festive skull head
  addPiece(body, cylGeo, coat, 0, 1.02, 0, 1, 1, 0.74);
  addPiece(body, boxGeo, pantsMat, 0, 0.78, 0, 0.34, 0.17, 0.24);
  addPiece(body, boxGeo, boneMat, 0, 1.32, 0, 0.09, 0.15, 0.08);
  addPiece(body, headGeo, boneMat, 0, 1.54, 0, 0.20, 0.22, 0.16);
  addPiece(body, headGeo, boneMat, 0, 1.41, -0.025, 0.13, 0.10, 0.12);
  for (const s of [-1, 1]) {
    addPiece(body, headGeo, eyeMat, s * 0.088, 1.55, -0.142, 0.062, 0.072, 0.032);
    addPiece(body, headGeo, goldMat, s * 0.125, 1.47, -0.126, 0.036, 0.032, 0.018);
  }
  addPiece(body, headGeo, eyeMat, 0, 1.49, -0.156, 0.026, 0.032, 0.018);

  // Distinctive Coco Hat / Headpiece
  if (def.hat === 'sombrero') {
    addPiece(body, brimGeo, goldMat, 0, 1.72, 0, 1.05, 1, 1.05);
    addPiece(body, cylGeo, coat, 0, 1.84, 0, 0.85, 0.42, 0.85);
  } else if (def.hat === 'crown') {
    const cr = new THREE.Mesh(crownGeo, petalMat);
    cr.rotation.x = Math.PI / 2;
    cr.position.set(0, 1.73, 0);
    body.add(cr);
  } else if (def.hat === 'tophat') {
    addPiece(body, brimGeo, pantsMat, 0, 1.72, 0, 0.65, 1, 0.65);
    addPiece(body, cylGeo, pantsMat, 0, 1.90, 0, 0.72, 0.65, 0.72);
    addPiece(body, cylGeo, goldMat, 0, 1.78, 0, 0.75, 0.12, 0.75);
  } else if (def.hat === 'cap') {
    addPiece(body, cylGeo, coat, 0, 1.74, 0, 0.82, 0.25, 0.82);
    addPiece(body, boxGeo, goldMat, 0, 1.70, -0.18, 0.26, 0.04, 0.18);
  } else if (def.hat === 'fedora') {
    addPiece(body, brimGeo, coat, 0, 1.72, 0, 0.74, 1, 0.74);
    addPiece(body, cylGeo, coat, 0, 1.82, 0, 0.72, 0.35, 0.72);
  }

  // Animated legs & arms
  const limbs = [];
  for (const s of [-1, 1]) {
    const leg = new THREE.Group();
    leg.position.set(s * 0.105, 0.74, 0);
    addPiece(leg, boxGeo, pantsMat, 0, -0.31, 0, 0.145, 0.62, 0.155);
    addPiece(leg, boxGeo, shoeMat, 0, -0.68, -0.055, 0.175, 0.10, 0.26);
    body.add(leg);

    const arm = new THREE.Group();
    arm.position.set(s * 0.23, 1.22, 0);
    arm.rotation.z = s * 0.12;
    addPiece(arm, boxGeo, coat, s * 0.02, -0.22, 0, 0.12, 0.48, 0.135);
    addPiece(arm, headGeo, boneMat, s * 0.02, -0.50, 0, 0.068, 0.095, 0.060);
    body.add(arm);
    limbs.push([leg, arm, s]);
  }

  // Distinctive Coco Musical Instruments & Props!
  let accordionMesh = null;
  if (def.prop === 'guitar') {
    const g = new THREE.Group();
    g.position.set(0.05, 0.96, -0.24);
    g.rotation.z = 0.48;
    addPiece(g, headGeo, woodMat, 0, 0, 0, 0.20, 0.25, 0.07);
    addPiece(g, boxGeo, goldMat, 0, 0.35, 0, 0.06, 0.42, 0.04);
    body.add(g);
  } else if (def.prop === 'violin') {
    const v = new THREE.Group();
    v.position.set(-0.14, 1.28, -0.24);
    v.rotation.set(0.32, 0.38, 0.42);
    addPiece(v, headGeo, woodMat, 0, 0, 0, 0.11, 0.18, 0.045);
    addPiece(v, boxGeo, goldMat, 0, 0.24, 0, 0.035, 0.24, 0.025);
    body.add(v);
    // Violin bow in right hand!
    addPiece(limbs[1][1], boxGeo, paperMat, -0.14, -0.46, -0.14, 0.48, 0.018, 0.018);
  } else if (def.prop === 'trumpet') {
    const tr = new THREE.Group();
    tr.position.set(0.0, 1.40, -0.34);
    tr.rotation.x = Math.PI / 2 - 0.18;
    addPiece(tr, cylGeo, brassMat, 0, 0, 0, 0.14, 0.72, 0.14);
    const bell = new THREE.Mesh(coneGeo, brassMat);
    bell.position.set(0, -0.26, 0);
    tr.add(bell);
    body.add(tr);
  } else if (def.prop === 'accordion') {
    const acc = new THREE.Group();
    acc.position.set(0, 1.04, -0.26);
    addPiece(acc, boxGeo, paperMat, 0, 0, 0, 0.34, 0.30, 0.16);
    addPiece(acc, boxGeo, fuchsiaMat, -0.19, 0, 0, 0.08, 0.34, 0.19);
    addPiece(acc, boxGeo, aquaMat, 0.19, 0, 0, 0.08, 0.34, 0.19);
    body.add(acc);
    accordionMesh = acc;
  } else if (def.prop === 'maracas') {
    addPiece(limbs[0][1], headGeo, fuchsiaMat, -0.02, -0.58, -0.10, 0.09, 0.11, 0.09);
    addPiece(limbs[1][1], headGeo, aquaMat, 0.02, -0.58, -0.10, 0.09, 0.11, 0.09);
  } else if (def.prop === 'lantern') {
    addPiece(limbs[1][1], boxGeo, lanternGlow, 0.04, -0.66, -0.06, 0.16, 0.24, 0.16);
  } else if (def.prop === 'marigold') {
    addPiece(limbs[1][1], headGeo, petalMat, 0.03, -0.56, -0.10, 0.14, 0.14, 0.14);
  } else if (def.prop === 'coffee') {
    addPiece(limbs[1][1], cylGeo, paperMat, 0.03, -0.54, -0.08, 0.32, 0.28, 0.32);
  } else if (def.prop === 'briefcase') {
    addPiece(limbs[1][1], boxGeo, woodMat, 0.06, -0.64, 0, 0.10, 0.28, 0.38);
  } else if (def.prop === 'clipboard') {
    addPiece(limbs[1][1], boxGeo, paperMat, 0.04, -0.52, -0.10, 0.22, 0.28, 0.03);
  }

  return { root, body, limbs, accordionMesh };
}

export function createNpcSystem(scene, namesContainer) {
  const agents = [];
  const musicalAgents = [];
  const projected = new THREE.Vector3();

  for (let i = 0; i < npcDefs.length; i++) {
    const def = npcDefs[i];
    const { root, body, limbs, accordionMesh } = buildSkeletonNpc(def);
    const start = def.path[0] ?? [0, 0, def.floor];
    root.position.set(start[0], start[2], -start[1]);
    scene.add(root);

    const label = document.createElement('span');
    label.className = 'npc-tag';
    const isMusical = MUSICAL_SOUNDS.has(def.sound) || MUSICAL_SOUNDS.has(def.prop);
    label.textContent = `${isMusical ? '♪ ' : ''}${def.name} · ${def.role}`;
    label.style.setProperty('--avatar-color', def.color);
    label.hidden = true;
    namesContainer.append(label);

    const agent = {
      def,
      root,
      body,
      limbs,
      accordionMesh,
      label,
      isMusical,
      seg: 0,
      segT: 0,
      stride: i * 1.37,
      waveTimer: 0,
      lineCursor: 0,
      x: start[0],
      north: start[1],
      floor: start[2],
      yaw: 0,
    };
    agents.push(agent);
    if (isMusical) musicalAgents.push(agent);
  }

  // Partition musical NPCs so stationary musicians occupy indices 0..43 (static, never re-uploaded)
  // and moving musicians occupy indices 44..99 (uploaded via a single 672-byte subrange).
  const stationaryMusical = [];
  const movingMusical = [];
  for (const a of musicalAgents) {
    if (a.def.path.length >= 2 && a.def.speed > 0.05) movingMusical.push(a);
    else stationaryMusical.push(a);
  }
  const orderedMusical = [...stationaryMusical, ...movingMusical];

  // Floating glowing musical-sparkle particles rising softly above active musician NPCs!
  const sparksPerMusician = 4;
  const sparkCount = Math.max(1, orderedMusical.length * sparksPerMusician);
  const sparkPos = new Float32Array(sparkCount * 3);
  const sparkCol = new Float32Array(sparkCount * 3);
  // aSpark: x = phaseOffset, y = angleOffset
  const sparkParams = new Float32Array(sparkCount * 2);
  const sparkPalette = [
    new THREE.Color('#ffd452'),
    new THREE.Color('#ff5ae8'),
    new THREE.Color('#45fff4'),
    new THREE.Color('#ff9d42'),
  ];
  if (!orderedMusical.length) {
    sparkPos[1] = -9999;
  }
  for (let m = 0; m < orderedMusical.length; m++) {
    const a = orderedMusical[m];
    for (let k = 0; k < sparksPerMusician; k++) {
      const idx = m * sparksPerMusician + k;
      sparkPos[idx * 3] = a.x;
      sparkPos[idx * 3 + 1] = a.floor;
      sparkPos[idx * 3 + 2] = -a.north;
      const c = sparkPalette[idx % sparkPalette.length];
      sparkCol[idx * 3] = c.r * 1.7;
      sparkCol[idx * 3 + 1] = c.g * 1.7;
      sparkCol[idx * 3 + 2] = c.b * 1.7;
      sparkParams[idx * 2] = m * 0.43 + k / sparksPerMusician;
      sparkParams[idx * 2 + 1] = k * 1.7;
    }
  }
  const sparkGeo = new THREE.BufferGeometry();
  const sparkPosAttr = new THREE.BufferAttribute(sparkPos, 3);
  sparkGeo.setAttribute('position', sparkPosAttr);
  sparkGeo.setAttribute('color', new THREE.BufferAttribute(sparkCol, 3));
  sparkGeo.setAttribute('aSpark', new THREE.BufferAttribute(sparkParams, 2));
  const sparkMat = createParticleShaderMaterial({
    size: 0.24,
    opacity: 0.88,
    vertexShader: /* glsl */`
      uniform float uTime;
      uniform float uSize;
      uniform float uScale;
      attribute vec3 color;
      attribute vec2 aSpark;
      varying vec3 vColor;
      #include <fog_pars_vertex>

      void main() {
        float phase = fract(uTime * 0.65 + aSpark.x);
        float angle = phase * 10.995574287564276 + aSpark.y;
        float rad = 0.25 + phase * 0.42;

        vec3 p = position + vec3(cos(angle) * rad, 1.45 + phase * 1.35, sin(angle) * rad);

        vColor = color;
        vec4 mvPosition = modelViewMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * mvPosition;
        gl_PointSize = uSize * (uScale / max(0.001, -mvPosition.z));
        #include <fog_vertex>
      }
    `,
  });
  const musicSparks = new THREE.Points(sparkGeo, sparkMat);
  musicSparks.frustumCulled = false;
  musicSparks.visible = orderedMusical.length > 0;
  scene.add(musicSparks);

  const movingStartVertex = stationaryMusical.length * sparksPerMusician;
  const movingStartFloat = movingStartVertex * 3;
  const movingFloatCount = movingMusical.length * sparksPerMusician * 3;

  function update(time, dt, camera, frameW, frameH) {
    for (const a of agents) {
      const path = a.def.path;
      let moving = 0;
      if (path.length >= 2 && a.def.speed > 0.05) {
        const p0 = path[a.seg % path.length];
        const p1 = path[(a.seg + 1) % path.length];
        const dist = Math.max(0.01, Math.hypot(p1[0] - p0[0], p1[1] - p0[1]));
        a.segT += (a.def.speed * dt) / dist;
        if (a.segT >= 1) {
          a.seg = (a.seg + 1) % path.length;
          a.segT -= 1;
        }
        const q0 = path[a.seg % path.length];
        const q1 = path[(a.seg + 1) % path.length];
        a.x = q0[0] + (q1[0] - q0[0]) * a.segT;
        a.north = q0[1] + (q1[1] - q0[1]) * a.segT;
        a.floor = q0[2] + (q1[2] - q0[2]) * a.segT;
        a.root.position.set(a.x, a.floor, -a.north);
        const goalYaw = -Math.atan2(q1[0] - q0[0], q1[1] - q0[1]);
        const da = goalYaw - a.root.rotation.y;
        a.root.rotation.y += Math.atan2(Math.sin(da), Math.cos(da)) * Math.min(1, dt * 8);
        moving = 1;
      } else {
        // Stationary lively musician / barista / host sways warmly to the music!
        a.root.rotation.y = Math.sin(time * 0.9 + a.stride) * 0.24;
      }

      if (a.waveTimer > 0) a.waveTimer = Math.max(0, a.waveTimer - dt);
      a.stride += dt * (moving ? 7.5 : a.isMusical ? 4.8 : 3.2);
      a.body.position.y = Math.abs(Math.sin(a.stride)) * (moving ? 0.032 : a.isMusical ? 0.020 : 0.012);

      if (a.accordionMesh) {
        a.accordionMesh.scale.x = 1.0 + Math.sin(time * 5.6 + a.stride) * 0.24;
      }

      for (const [leg, arm, side] of a.limbs) {
        if (moving) {
          const sw = Math.sin(a.stride) * side;
          leg.rotation.x = sw * 0.55;
          if (a.def.prop === 'maracas') {
            arm.rotation.x = -1.15 + Math.sin(time * 12 + side) * 0.35;
          } else if (a.def.prop === 'trumpet') {
            arm.rotation.x = -1.45;
          } else if (a.def.prop === 'violin' && side > 0) {
            arm.rotation.x = -1.2 + Math.sin(time * 8 + a.stride) * 0.32;
          } else {
            arm.rotation.x = -sw * 0.42;
          }
        } else {
          leg.rotation.x = 0;
          if (a.def.prop === 'guitar' && side > 0) {
            arm.rotation.x = -0.75 + Math.sin(time * 9 + a.stride) * 0.22;
          } else if (a.def.prop === 'violin') {
            arm.rotation.x = side > 0
              ? -1.25 + Math.sin(time * 7.8 + a.stride) * 0.36
              : -1.15;
          } else if (a.def.prop === 'trumpet') {
            arm.rotation.x = -1.52 + Math.sin(time * 3.5 + a.stride) * 0.08;
          } else if (a.def.prop === 'accordion') {
            arm.rotation.x = -0.82;
            arm.rotation.z = side * (0.20 + Math.sin(time * 5.6 + a.stride) * 0.12);
          } else if (a.def.prop === 'maracas') {
            arm.rotation.x = -1.15 + Math.sin(time * 12 + side * 1.4) * 0.42;
          } else {
            arm.rotation.x = Math.sin(time * 2.2 + a.stride) * 0.08;
          }
        }
        if (a.waveTimer > 0 && side > 0) {
          arm.rotation.x = -2.35 + Math.sin(time * 14) * 0.35;
        }
      }

      // Project floating NPC nameplate when player is within 15 metres
      projected.set(a.x, a.floor + 1.98, -a.north);
      const distSq = projected.distanceToSquared(camera.position);
      const near = distSq < 15 ** 2;
      if (near) {
        projected.project(camera);
        const onScreen = projected.z >= -1 && projected.z <= 1 && Math.abs(projected.x) <= 1 && Math.abs(projected.y) <= 1;
        a.label.hidden = !onScreen;
        if (onScreen) {
          a.label.style.transform = `translate3d(${(projected.x * 0.5 + 0.5) * frameW}px,${(0.5 - projected.y * 0.5) * frameH}px,0) translate(-50%,-100%)`;
        }
      } else {
        a.label.hidden = true;
      }
    }

    // Animate rising glowing musical sparkle motes on GPU; copy only moving musician anchors
    sparkMat.uniforms.uTime.value = time;
    if (movingFloatCount > 0) {
      for (let m = 0; m < movingMusical.length; m++) {
        const a = movingMusical[m];
        const base = movingStartFloat + m * sparksPerMusician * 3;
        const ax = a.x;
        const ay = a.floor;
        const az = -a.north;
        for (let k = 0; k < sparksPerMusician; k++) {
          const off = base + k * 3;
          sparkPos[off] = ax;
          sparkPos[off + 1] = ay;
          sparkPos[off + 2] = az;
        }
      }
      sparkPosAttr.clearUpdateRanges();
      sparkPosAttr.addUpdateRange(movingStartFloat, movingFloatCount);
      sparkPosAttr.needsUpdate = true;
    }
  }

  function nearestNpc(x, north, floor, maxDist = 4.2) {
    let best = null;
    let bestD = Infinity;
    for (const a of agents) {
      const d = Math.hypot(x - a.x, north - a.north);
      if (d <= maxDist && Math.abs(floor - a.floor) <= 2.2 && d < bestD) {
        bestD = d;
        best = a;
      }
    }
    return best;
  }

  function talk(agent, playerX, playerNorth) {
    agent.waveTimer = 2.6;
    agent.root.rotation.y = -Math.atan2(playerX - agent.x, playerNorth - agent.north);
    const lines = agent.def.lines;
    const text = lines[agent.lineCursor % lines.length];
    agent.lineCursor += 1;
    return { name: agent.def.name, role: agent.def.role, text, prop: agent.def.prop, sound: agent.def.sound };
  }

  function getAgents() {
    return agents;
  }

  function setScale(scale) {
    sparkMat.uniforms.uScale.value = scale;
  }

  return { update, nearestNpc, talk, getAgents, setScale, musicSparks, count: agents.length };
}
