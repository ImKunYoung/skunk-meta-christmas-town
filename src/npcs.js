import * as THREE from 'three';
import { npcs as npcDefs } from '../shared/navigation.js';

// Shared low-poly geometries & materials so 45+ animated skeleton NPCs stay ultra-fast!
const headGeo = new THREE.SphereGeometry(1, 10, 8);
const boxGeo = new THREE.BoxGeometry(1, 1, 1);
const cylGeo = new THREE.CylinderGeometry(0.23, 0.17, 0.54, 8);
const brimGeo = new THREE.CylinderGeometry(0.46, 0.48, 0.055, 12);
const crownGeo = new THREE.TorusGeometry(0.20, 0.055, 6, 12);

const boneMat = new THREE.MeshStandardMaterial({ color: 0xfff0cc, roughness: 0.78 });
const eyeMat = new THREE.MeshStandardMaterial({ color: 0x22142d, roughness: 0.9 });
const pantsMat = new THREE.MeshStandardMaterial({ color: 0x271e3f, roughness: 0.82 });
const shoeMat = new THREE.MeshStandardMaterial({ color: 0x191426, roughness: 0.75 });
const goldMat = new THREE.MeshStandardMaterial({ color: 0xf4b252, emissive: 0xd98e38, emissiveIntensity: 0.35, roughness: 0.45 });
const petalMat = new THREE.MeshStandardMaterial({ color: 0xff9d24, emissive: 0xff7b14, emissiveIntensity: 0.95, roughness: 0.4 });
const lanternGlow = new THREE.MeshStandardMaterial({ color: 0xffe094, emissive: 0xffba42, emissiveIntensity: 2.2, roughness: 0.25 });
const woodMat = new THREE.MeshStandardMaterial({ color: 0x8c4b2b, roughness: 0.65 });
const paperMat = new THREE.MeshStandardMaterial({ color: 0xf5eadc, roughness: 0.7 });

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

  // Distinctive Coco Prop!
  if (def.prop === 'guitar') {
    const g = new THREE.Group();
    g.position.set(0.05, 0.96, -0.24);
    g.rotation.z = 0.48;
    addPiece(g, headGeo, woodMat, 0, 0, 0, 0.20, 0.25, 0.07);
    addPiece(g, boxGeo, goldMat, 0, 0.35, 0, 0.06, 0.42, 0.04);
    body.add(g);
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

  return { root, body, limbs };
}

export function createNpcSystem(scene, namesContainer) {
  const agents = [];
  const projected = new THREE.Vector3();

  for (let i = 0; i < npcDefs.length; i++) {
    const def = npcDefs[i];
    const { root, body, limbs } = buildSkeletonNpc(def);
    const start = def.path[0] ?? [0, 0, def.floor];
    root.position.set(start[0], start[2], -start[1]);
    scene.add(root);

    const label = document.createElement('span');
    label.className = 'npc-tag';
    label.textContent = `${def.name} · ${def.role}`;
    label.style.setProperty('--avatar-color', def.color);
    label.hidden = true;
    namesContainer.append(label);

    agents.push({
      def,
      root,
      body,
      limbs,
      label,
      seg: 0,
      segT: 0,
      stride: i * 1.37,
      waveTimer: 0,
      lineCursor: 0,
      x: start[0],
      north: start[1],
      floor: start[2],
      yaw: 0,
    });
  }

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
        // Stationary lively musician / barista / host sways warmly to music!
        a.root.rotation.y = Math.sin(time * 0.7 + a.stride) * 0.25;
      }

      if (a.waveTimer > 0) a.waveTimer = Math.max(0, a.waveTimer - dt);
      a.stride += dt * (moving ? 7.5 : 3.2);
      a.body.position.y = Math.abs(Math.sin(a.stride)) * (moving ? 0.032 : 0.012);
      for (const [leg, arm, side] of a.limbs) {
        if (moving) {
          const sw = Math.sin(a.stride) * side;
          leg.rotation.x = sw * 0.55;
          arm.rotation.x = -sw * 0.42;
        } else {
          leg.rotation.x = 0;
          arm.rotation.x = a.def.prop === 'guitar' && side > 0
            ? -0.75 + Math.sin(time * 9 + a.stride) * 0.22
            : Math.sin(time * 2.2 + a.stride) * 0.08;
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
    return { name: agent.def.name, role: agent.def.role, text, prop: agent.def.prop };
  }

  return { update, nearestNpc, talk, count: agents.length };
}
