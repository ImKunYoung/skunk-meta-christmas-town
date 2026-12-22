import * as THREE from 'three';
import { npcs as npcDefs } from '../shared/navigation.js';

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
// Single shared white coat material tinted per instance via InstancedMesh.setColorAt()
const coatMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.72 });

const MUSICAL_SOUNDS = new Set(['guitar', 'violin', 'trumpet', 'accordion', 'maracas', 'singer']);

const CULL_DIST_SQ = 180 * 180;
const LABEL_DIST_SQ = 15 * 15;
const NPC_BOUND_RADIUS = 2.2;

// Transform slot indices per NPC
const SLOT_BODY = 0;
const SLOT_LEG_L = 1;
const SLOT_LEG_R = 2;
const SLOT_ARM_L = 3;
const SLOT_ARM_R = 4;
const SLOT_ACCORDION = 5;

function makePieceMatrix(x, y, z, sx = 1, sy = 1, sz = 1, rx = 0, ry = 0, rz = 0) {
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz, 'XYZ'));
  const p = new THREE.Vector3(x, y, z);
  const s = new THREE.Vector3(sx, sy, sz);
  return m.compose(p, q, s);
}

function buildNpcDescriptors(def, getBucketIndex) {
  const pieces = [];
  let hasAccordion = false;

  function addPiece(slot, geo, mat, x, y, z, sx = 1, sy = 1, sz = 1, parentMat = null, rx = 0, ry = 0, rz = 0) {
    const localMatrix = makePieceMatrix(x, y, z, sx, sy, sz, rx, ry, rz);
    if (parentMat) localMatrix.premultiply(parentMat);
    const bucketIndex = getBucketIndex(geo, mat);
    pieces.push({ bucketIndex, slot, localMatrix });
  }

  // Calavera torso, waist, neck & festive skull head
  addPiece(SLOT_BODY, cylGeo, coatMat, 0, 1.02, 0, 1, 1, 0.74);
  addPiece(SLOT_BODY, boxGeo, pantsMat, 0, 0.78, 0, 0.34, 0.17, 0.24);
  addPiece(SLOT_BODY, boxGeo, boneMat, 0, 1.32, 0, 0.09, 0.15, 0.08);
  addPiece(SLOT_BODY, headGeo, boneMat, 0, 1.54, 0, 0.20, 0.22, 0.16);
  addPiece(SLOT_BODY, headGeo, boneMat, 0, 1.41, -0.025, 0.13, 0.10, 0.12);
  for (const s of [-1, 1]) {
    addPiece(SLOT_BODY, headGeo, eyeMat, s * 0.088, 1.55, -0.142, 0.062, 0.072, 0.032);
    addPiece(SLOT_BODY, headGeo, goldMat, s * 0.125, 1.47, -0.126, 0.036, 0.032, 0.018);
  }
  addPiece(SLOT_BODY, headGeo, eyeMat, 0, 1.49, -0.156, 0.026, 0.032, 0.018);

  // Distinctive Coco Hat / Headpiece
  if (def.hat === 'sombrero') {
    addPiece(SLOT_BODY, brimGeo, goldMat, 0, 1.72, 0, 1.05, 1, 1.05);
    addPiece(SLOT_BODY, cylGeo, coatMat, 0, 1.84, 0, 0.85, 0.42, 0.85);
  } else if (def.hat === 'crown') {
    addPiece(SLOT_BODY, crownGeo, petalMat, 0, 1.73, 0, 1, 1, 1, null, Math.PI / 2, 0, 0);
  } else if (def.hat === 'tophat') {
    addPiece(SLOT_BODY, brimGeo, pantsMat, 0, 1.72, 0, 0.65, 1, 0.65);
    addPiece(SLOT_BODY, cylGeo, pantsMat, 0, 1.90, 0, 0.72, 0.65, 0.72);
    addPiece(SLOT_BODY, cylGeo, goldMat, 0, 1.78, 0, 0.75, 0.12, 0.75);
  } else if (def.hat === 'cap') {
    addPiece(SLOT_BODY, cylGeo, coatMat, 0, 1.74, 0, 0.82, 0.25, 0.82);
    addPiece(SLOT_BODY, boxGeo, goldMat, 0, 1.70, -0.18, 0.26, 0.04, 0.18);
  } else if (def.hat === 'fedora') {
    addPiece(SLOT_BODY, brimGeo, coatMat, 0, 1.72, 0, 0.74, 1, 0.74);
    addPiece(SLOT_BODY, cylGeo, coatMat, 0, 1.82, 0, 0.72, 0.35, 0.72);
  }

  // Animated legs & arms
  for (const s of [-1, 1]) {
    const legSlot = s < 0 ? SLOT_LEG_L : SLOT_LEG_R;
    addPiece(legSlot, boxGeo, pantsMat, 0, -0.31, 0, 0.145, 0.62, 0.155);
    addPiece(legSlot, boxGeo, shoeMat, 0, -0.68, -0.055, 0.175, 0.10, 0.26);

    const armSlot = s < 0 ? SLOT_ARM_L : SLOT_ARM_R;
    addPiece(armSlot, boxGeo, coatMat, s * 0.02, -0.22, 0, 0.12, 0.48, 0.135);
    addPiece(armSlot, headGeo, boneMat, s * 0.02, -0.50, 0, 0.068, 0.095, 0.060);
  }

  // Distinctive Coco Musical Instruments & Props!
  if (def.prop === 'guitar') {
    const gMat = makePieceMatrix(0.05, 0.96, -0.24, 1, 1, 1, 0, 0, 0.48);
    addPiece(SLOT_BODY, headGeo, woodMat, 0, 0, 0, 0.20, 0.25, 0.07, gMat);
    addPiece(SLOT_BODY, boxGeo, goldMat, 0, 0.35, 0, 0.06, 0.42, 0.04, gMat);
  } else if (def.prop === 'violin') {
    const vMat = makePieceMatrix(-0.14, 1.28, -0.24, 1, 1, 1, 0.32, 0.38, 0.42);
    addPiece(SLOT_BODY, headGeo, woodMat, 0, 0, 0, 0.11, 0.18, 0.045, vMat);
    addPiece(SLOT_BODY, boxGeo, goldMat, 0, 0.24, 0, 0.035, 0.24, 0.025, vMat);
    // Violin bow in right hand!
    addPiece(SLOT_ARM_R, boxGeo, paperMat, -0.14, -0.46, -0.14, 0.48, 0.018, 0.018);
  } else if (def.prop === 'trumpet') {
    const trMat = makePieceMatrix(0.0, 1.40, -0.34, 1, 1, 1, Math.PI / 2 - 0.18, 0, 0);
    addPiece(SLOT_BODY, cylGeo, brassMat, 0, 0, 0, 0.14, 0.72, 0.14, trMat);
    addPiece(SLOT_BODY, coneGeo, brassMat, 0, -0.26, 0, 1, 1, 1, trMat);
  } else if (def.prop === 'accordion') {
    hasAccordion = true;
    addPiece(SLOT_ACCORDION, boxGeo, paperMat, 0, 0, 0, 0.34, 0.30, 0.16);
    addPiece(SLOT_ACCORDION, boxGeo, fuchsiaMat, -0.19, 0, 0, 0.08, 0.34, 0.19);
    addPiece(SLOT_ACCORDION, boxGeo, aquaMat, 0.19, 0, 0, 0.08, 0.34, 0.19);
  } else if (def.prop === 'maracas') {
    addPiece(SLOT_ARM_L, headGeo, fuchsiaMat, -0.02, -0.58, -0.10, 0.09, 0.11, 0.09);
    addPiece(SLOT_ARM_R, headGeo, aquaMat, 0.02, -0.58, -0.10, 0.09, 0.11, 0.09);
  } else if (def.prop === 'lantern') {
    addPiece(SLOT_ARM_R, boxGeo, lanternGlow, 0.04, -0.66, -0.06, 0.16, 0.24, 0.16);
  } else if (def.prop === 'marigold') {
    addPiece(SLOT_ARM_R, headGeo, petalMat, 0.03, -0.56, -0.10, 0.14, 0.14, 0.14);
  } else if (def.prop === 'coffee') {
    addPiece(SLOT_ARM_R, cylGeo, paperMat, 0.03, -0.54, -0.08, 0.32, 0.28, 0.32);
  } else if (def.prop === 'briefcase') {
    addPiece(SLOT_ARM_R, boxGeo, woodMat, 0.06, -0.64, 0, 0.10, 0.28, 0.38);
  } else if (def.prop === 'clipboard') {
    addPiece(SLOT_ARM_R, boxGeo, paperMat, 0.04, -0.52, -0.10, 0.22, 0.28, 0.03);
  }

  return { pieces, hasAccordion };
}

export function createNpcSystem(scene, namesContainer) {
  const agents = [];
  const musicalAgents = [];

  const bucketMap = new Map();
  const buckets = [];

  function getBucketIndex(geo, mat) {
    const key = `${geo.uuid}|${mat.uuid}`;
    let idx = bucketMap.get(key);
    if (idx === undefined) {
      idx = buckets.length;
      bucketMap.set(key, idx);
      buckets.push({
        geo,
        mat,
        usesColor: mat === coatMat,
        capacity: 0,
        mesh: null,
        activeCount: 0,
        prevCount: -1,
        matrixChanged: false,
        colorChanged: false,
      });
    }
    buckets[idx].capacity += 1;
    return idx;
  }

  for (let i = 0; i < npcDefs.length; i++) {
    const def = npcDefs[i];
    const { pieces, hasAccordion } = buildNpcDescriptors(def, getBucketIndex);
    const start = def.path[0] ?? [0, 0, def.floor];

    const label = document.createElement('span');
    label.className = 'npc-tag';
    const isMusical = MUSICAL_SOUNDS.has(def.sound) || MUSICAL_SOUNDS.has(def.prop);
    label.textContent = `${isMusical ? '♪ ' : ''}${def.name} · ${def.role}`;
    label.style.setProperty('--avatar-color', def.color);
    label.hidden = true;
    namesContainer.append(label);

    const agent = {
      def,
      pieces,
      hasAccordion,
      coatColor: new THREE.Color(def.color),
      label,
      labelHidden: true,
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

  // Allocate one InstancedMesh per (geometry, material) bucket
  for (let b = 0; b < buckets.length; b++) {
    const bucket = buckets[b];
    const im = new THREE.InstancedMesh(bucket.geo, bucket.mat, bucket.capacity);
    im.frustumCulled = false;
    if (bucket.usesColor) {
      // Pre-allocate full-capacity instanceColor buffer before culling shrinks im.count
      im.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(bucket.capacity * 3), 3);
    }
    im.count = 0;
    bucket.mesh = im;
    scene.add(im);
  }

  // Floating glowing musical-sparkle particles rising softly above active musician NPCs!
  const sparksPerMusician = 4;
  const sparkCount = Math.max(1, musicalAgents.length * sparksPerMusician);
  const sparkPos = new Float32Array(sparkCount * 3);
  const sparkCol = new Float32Array(sparkCount * 3);
  const sparkPalette = [
    new THREE.Color('#ffd452'),
    new THREE.Color('#ff5ae8'),
    new THREE.Color('#45fff4'),
    new THREE.Color('#ff9d42'),
  ];
  for (let i = 0; i < sparkCount; i++) {
    const c = sparkPalette[i % sparkPalette.length];
    sparkCol[i * 3] = c.r * 1.7;
    sparkCol[i * 3 + 1] = c.g * 1.7;
    sparkCol[i * 3 + 2] = c.b * 1.7;
    sparkPos[i * 3 + 1] = -9999;
  }
  const sparkGeo = new THREE.BufferGeometry();
  sparkGeo.setAttribute('position', new THREE.BufferAttribute(sparkPos, 3));
  sparkGeo.setAttribute('color', new THREE.BufferAttribute(sparkCol, 3));
  const sparkMat = new THREE.PointsMaterial({
    size: 0.24,
    vertexColors: true,
    transparent: true,
    opacity: 0.88,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const musicSparks = new THREE.Points(sparkGeo, sparkMat);
  musicSparks.frustumCulled = false;
  scene.add(musicSparks);

  // Reusable scratch objects (zero per-frame heap allocations inside update)
  const projected = new THREE.Vector3();
  const frustum = new THREE.Frustum();
  const projScreenMatrix = new THREE.Matrix4();
  const cullSphere = new THREE.Sphere(new THREE.Vector3(), NPC_BOUND_RADIUS);
  const tmpLocalMat = new THREE.Matrix4();
  const tmpPieceMat = new THREE.Matrix4();
  const tmpEuler = new THREE.Euler(0, 0, 0, 'XYZ');
  const slotMats = [
    new THREE.Matrix4(), // SLOT_BODY
    new THREE.Matrix4(), // SLOT_LEG_L
    new THREE.Matrix4(), // SLOT_LEG_R
    new THREE.Matrix4(), // SLOT_ARM_L
    new THREE.Matrix4(), // SLOT_ARM_R
    new THREE.Matrix4(), // SLOT_ACCORDION
  ];

  function update(time, dt, camera, frameW, frameH) {
    const camPos = camera.position;
    projScreenMatrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    frustum.setFromProjectionMatrix(projScreenMatrix);

    for (let b = 0; b < buckets.length; b++) {
      const bucket = buckets[b];
      bucket.activeCount = 0;
      bucket.matrixChanged = false;
      bucket.colorChanged = false;
    }

    for (let i = 0; i < agents.length; i++) {
      const a = agents[i];
      const path = a.def.path;
      let moving = 0;

      // Always advance moving NPCs so nearestNpc() and cocoAudio.update() read accurate positions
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
        const goalYaw = -Math.atan2(q1[0] - q0[0], q1[1] - q0[1]);
        const da = goalYaw - a.yaw;
        a.yaw += Math.atan2(Math.sin(da), Math.cos(da)) * Math.min(1, dt * 8);
        moving = 1;
      }

      if (a.waveTimer > 0) a.waveTimer = Math.max(0, a.waveTimer - dt);

      // Squared-distance (180m) + frustum culling
      const dx = a.x - camPos.x;
      const dy = (a.floor + 1.05) - camPos.y;
      const dz = -a.north - camPos.z;
      const distSq = dx * dx + dy * dy + dz * dz;
      let visible = distSq <= CULL_DIST_SQ;
      if (visible) {
        cullSphere.center.set(a.x, a.floor + 1.05, -a.north);
        visible = frustum.intersectsSphere(cullSphere);
      }

      if (!visible) {
        if (!a.labelHidden) {
          a.label.hidden = true;
          a.labelHidden = true;
        }
        continue;
      }

      if (!moving) {
        // Stationary lively musician / barista / host sways warmly to the music!
        a.yaw = Math.sin(time * 0.9 + a.stride) * 0.24;
      }

      a.stride += dt * (moving ? 7.5 : a.isMusical ? 4.8 : 3.2);
      const bodyY = Math.abs(Math.sin(a.stride)) * (moving ? 0.032 : a.isMusical ? 0.020 : 0.012);

      // Compose body world matrix = root(pos, yaw) * translate(0, bodyY, 0)
      const bodyMat = slotMats[SLOT_BODY];
      bodyMat.makeRotationY(a.yaw);
      bodyMat.setPosition(a.x, a.floor + bodyY, -a.north);

      // Optional accordion transform
      if (a.hasAccordion) {
        const accScaleX = 1.0 + Math.sin(time * 5.6 + a.stride) * 0.24;
        tmpLocalMat.makeScale(accScaleX, 1, 1);
        tmpLocalMat.setPosition(0, 1.04, -0.26);
        slotMats[SLOT_ACCORDION].multiplyMatrices(bodyMat, tmpLocalMat);
      }

      // Compose 4 limb world matrices (side = -1 left, +1 right)
      const prop = a.def.prop;
      for (let li = 0; li < 2; li++) {
        const side = li === 0 ? -1 : 1;
        let legRx = 0;
        let armRx = 0;
        let armRz = side * 0.12;

        if (moving) {
          const sw = Math.sin(a.stride) * side;
          legRx = sw * 0.55;
          if (prop === 'maracas') {
            armRx = -1.15 + Math.sin(time * 12 + side) * 0.35;
          } else if (prop === 'trumpet') {
            armRx = -1.45;
          } else if (prop === 'violin' && side > 0) {
            armRx = -1.2 + Math.sin(time * 8 + a.stride) * 0.32;
          } else {
            armRx = -sw * 0.42;
          }
        } else {
          legRx = 0;
          if (prop === 'guitar' && side > 0) {
            armRx = -0.75 + Math.sin(time * 9 + a.stride) * 0.22;
          } else if (prop === 'violin') {
            armRx = side > 0
              ? -1.25 + Math.sin(time * 7.8 + a.stride) * 0.36
              : -1.15;
          } else if (prop === 'trumpet') {
            armRx = -1.52 + Math.sin(time * 3.5 + a.stride) * 0.08;
          } else if (prop === 'accordion') {
            armRx = -0.82;
            armRz = side * (0.20 + Math.sin(time * 5.6 + a.stride) * 0.12);
          } else if (prop === 'maracas') {
            armRx = -1.15 + Math.sin(time * 12 + side * 1.4) * 0.42;
          } else {
            armRx = Math.sin(time * 2.2 + a.stride) * 0.08;
          }
        }
        if (a.waveTimer > 0 && side > 0) {
          armRx = -2.35 + Math.sin(time * 14) * 0.35;
        }

        // Leg world matrix
        tmpLocalMat.makeRotationX(legRx);
        tmpLocalMat.setPosition(side * 0.105, 0.74, 0);
        slotMats[li === 0 ? SLOT_LEG_L : SLOT_LEG_R].multiplyMatrices(bodyMat, tmpLocalMat);

        // Arm world matrix
        tmpEuler.set(armRx, 0, armRz, 'XYZ');
        tmpLocalMat.makeRotationFromEuler(tmpEuler);
        tmpLocalMat.setPosition(side * 0.23, 1.22, 0);
        slotMats[li === 0 ? SLOT_ARM_L : SLOT_ARM_R].multiplyMatrices(bodyMat, tmpLocalMat);
      }

      // Pack active pieces contiguously into each bucket
      const pieces = a.pieces;
      const coatColor = a.coatColor;
      for (let p = 0; p < pieces.length; p++) {
        const piece = pieces[p];
        const bucket = buckets[piece.bucketIndex];
        const idx = bucket.activeCount;
        bucket.activeCount = idx + 1;

        tmpPieceMat.multiplyMatrices(slotMats[piece.slot], piece.localMatrix);

        const im = bucket.mesh;
        const matArr = im.instanceMatrix.array;
        const el = tmpPieceMat.elements;
        const mOff = idx * 16;
        if (!bucket.matrixChanged) {
          for (let k = 0; k < 16; k++) {
            if (matArr[mOff + k] !== el[k]) {
              bucket.matrixChanged = true;
              break;
            }
          }
        }
        if (bucket.matrixChanged) {
          for (let k = 0; k < 16; k++) matArr[mOff + k] = el[k];
        }

        if (bucket.usesColor) {
          const colArr = im.instanceColor.array;
          const cOff = idx * 3;
          if (
            colArr[cOff] !== coatColor.r ||
            colArr[cOff + 1] !== coatColor.g ||
            colArr[cOff + 2] !== coatColor.b
          ) {
            im.setColorAt(idx, coatColor);
            bucket.colorChanged = true;
          }
        }
      }

      // Project floating NPC nameplate when player is within 15 metres (dirty-checked)
      projected.set(a.x, a.floor + 1.98, -a.north);
      const labelDistSq = projected.distanceToSquared(camPos);
      let nextHidden = true;
      if (labelDistSq < LABEL_DIST_SQ) {
        projected.project(camera);
        const onScreen = projected.z >= -1 && projected.z <= 1 && Math.abs(projected.x) <= 1 && Math.abs(projected.y) <= 1;
        if (onScreen) {
          nextHidden = false;
          a.label.style.transform = `translate3d(${(projected.x * 0.5 + 0.5) * frameW}px,${(0.5 - projected.y * 0.5) * frameH}px,0) translate(-50%,-100%)`;
        }
      }
      if (nextHidden !== a.labelHidden) {
        a.label.hidden = nextHidden;
        a.labelHidden = nextHidden;
      }
    }

    // Finalize bucket counts and GPU dirty flags
    for (let b = 0; b < buckets.length; b++) {
      const bucket = buckets[b];
      const im = bucket.mesh;
      const count = bucket.activeCount;
      const countChanged = count !== bucket.prevCount;
      im.count = count;
      im.visible = count > 0;
      if (count > 0 && (countChanged || bucket.matrixChanged)) {
        im.instanceMatrix.needsUpdate = true;
      }
      if (bucket.usesColor && count > 0 && (countChanged || bucket.colorChanged)) {
        im.instanceColor.needsUpdate = true;
      }
      bucket.prevCount = count;
    }

    // Animate rising glowing musical sparkle motes above every musical NPC!
    for (let m = 0; m < musicalAgents.length; m++) {
      const a = musicalAgents[m];
      for (let k = 0; k < sparksPerMusician; k++) {
        const idx = m * sparksPerMusician + k;
        const phase = (time * 0.65 + m * 0.43 + k / sparksPerMusician) % 1;
        const angle = phase * Math.PI * 3.5 + k * 1.7;
        const rad = 0.25 + phase * 0.42;
        sparkPos[idx * 3] = a.x + Math.cos(angle) * rad;
        sparkPos[idx * 3 + 1] = a.floor + 1.45 + phase * 1.35;
        sparkPos[idx * 3 + 2] = -a.north + Math.sin(angle) * rad;
      }
    }
    sparkGeo.attributes.position.needsUpdate = true;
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
    agent.yaw = -Math.atan2(playerX - agent.x, playerNorth - agent.north);
    const lines = agent.def.lines;
    const text = lines[agent.lineCursor % lines.length];
    agent.lineCursor += 1;
    return { name: agent.def.name, role: agent.def.role, text, prop: agent.def.prop, sound: agent.def.sound };
  }

  function getAgents() {
    return agents;
  }

  return { update, nearestNpc, talk, getAgents, count: agents.length };
}
