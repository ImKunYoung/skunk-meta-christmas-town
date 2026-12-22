import { BoxGeometry, CylinderGeometry, Group, Mesh, MeshStandardMaterial, RingGeometry, SphereGeometry, Vector3 } from 'three';

const head = new SphereGeometry(1, 12, 9);
const box = new BoxGeometry(1, 1, 1);
const torso = new CylinderGeometry(0.235, 0.168, 0.53, 8);
const ring = new RingGeometry(0.31, 0.343, 32);
const ivory = new MeshStandardMaterial({ color: 0xffe8c8, roughness: 0.84 });
const ochre = new MeshStandardMaterial({ color: 0xcb8d58, roughness: 0.76 });
const navy = new MeshStandardMaterial({ color: 0x29223d, roughness: 0.81 });
const eyes = new MeshStandardMaterial({ color: 0x24162c, roughness: 0.9 });
const shoes = new MeshStandardMaterial({ color: 0x1b1828, roughness: 0.77 });
const ringTone = new MeshStandardMaterial({ color: 0xffc378, emissive: 0xe19e6e, emissiveIntensity: 0.5 });

function piece(parent, shape, material, x, y, z, sx, sy, sz) {
  const o = new Mesh(shape, material);
  o.position.set(x, y, z);
  o.scale.set(sx, sy, sz);
  parent.add(o);
  return o;
}

export function createCharacter(scene, names, player) {
  const root = new Group();
  root.position.set(player.x, player.floor, -player.north);
  scene.add(root);
  const coat = new MeshStandardMaterial({ color: player.color, roughness: 0.81 });
  const body = new Group();
  root.add(body);
  piece(body, torso, coat, 0, 1.022, 0, 1, 1, 0.72);
  piece(body, box, navy, 0, 0.785, 0, 0.34, 0.17, 0.24);
  piece(body, box, ivory, 0, 1.319, 0, 0.091, 0.15, 0.083);
  piece(body, box, ochre, 0, 1.205, -0.13, 0.113, 0.105, 0.087);
  piece(body, head, ivory, 0, 1.541, 0, 0.204, 0.223, 0.158);
  piece(body, head, ivory, 0, 1.408, -0.026, 0.133, 0.108, 0.122);
  for (const side of [-1, 1]) {
    piece(body, head, eyes, side * 0.091, 1.554, -0.142, 0.065, 0.074, 0.034);
    piece(body, head, ochre, side * 0.132, 1.464, -0.125, 0.039, 0.035, 0.019);
    piece(body, box, ivory, side * 0.07, 1.427, -0.136, 0.065, 0.041, 0.028);
  }
  piece(body, head, eyes, 0, 1.493, -0.157, 0.028, 0.033, 0.019);
  piece(body, head, coat, 0, 1.677, -0.112, 0.039, 0.043, 0.024);

  const limbs = [];
  for (const side of [-1, 1]) {
    const leg = new Group();
    leg.position.set(side * 0.106, 0.741, 0);
    piece(leg, box, navy, 0, -0.312, 0, 0.15, 0.627, 0.16);
    piece(leg, box, shoes, 0, -0.682, -0.057, 0.181, 0.102, 0.27);
    body.add(leg);

    const arm = new Group();
    arm.position.set(side * 0.229, 1.227, 0);
    arm.rotation.z = side * 0.12;
    piece(arm, box, coat, side * 0.022, -0.222, 0, 0.124, 0.49, 0.141);
    piece(arm, head, ivory, side * 0.025, -0.505, 0, 0.071, 0.101, 0.063);
    body.add(arm);
    limbs.push([leg, arm, side]);
  }

  const marker = new Mesh(ring, ringTone);
  marker.rotation.x = -Math.PI / 2;
  marker.position.y = 0.027;
  root.add(marker);

  const label = document.createElement('span');
  label.className = 'avatar-name';
  label.dataset.visitorId = player.id;
  label.style.setProperty('--avatar-color', player.color);
  label.hidden = true;

  const nameText = document.createElement('span');
  nameText.className = 'avatar-label-text';
  nameText.textContent = player.name;

  const audioBadge = document.createElement('span');
  audioBadge.className = 'avatar-audio-badge';
  audioBadge.setAttribute('aria-hidden', 'true');
  const micSvg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  micSvg.setAttribute('viewBox', '0 0 24 24');
  const micUse = document.createElementNS('http://www.w3.org/2000/svg', 'use');
  micUse.setAttribute('href', '#icon-mic');
  const micSlash = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  micSlash.setAttribute('class', 'mic-slash');
  micSlash.setAttribute('d', 'M3 3l18 18');
  micSlash.setAttribute('fill', 'none');
  micSlash.setAttribute('stroke', 'currentColor');
  micSlash.setAttribute('stroke-width', '2');
  micSvg.append(micUse, micSlash);
  audioBadge.append(micSvg);

  label.append(nameText, audioBadge);
  names.append(label);

  function setAudioState({ mic = false, speaking = false, muted = false } = {}) {
    const state = muted ? 'muted' : speaking ? 'speaking' : mic ? 'mic' : 'idle';
    label.dataset.audio = state;
    audioBadge.hidden = state === 'idle';
  }
  setAudioState({ mic: Boolean(player.mic), speaking: false, muted: false });

  root.rotation.y = -player.angle;
  const target = root.position.clone();
  const projected = new Vector3();
  let angle = player.angle;
  let stride = 0;
  let pace = 0;

  return {
    update({ x, north, floor, angle: heading }) {
      target.set(x, floor, -north);
      angle = heading;
    },
    setAudioState,
    animate(camera, frameWidth, frameHeight, dt) {
      const dx = target.x - root.position.x;
      const dz = target.z - root.position.z;
      const follow = 1 - Math.exp(-dt * 17);
      const da = -angle - root.rotation.y;
      root.rotation.y += Math.atan2(Math.sin(da), Math.cos(da)) * (1 - Math.exp(-dt * 16));
      root.position.lerp(target, follow);
      const speed = dt ? Math.hypot(dx, dz) * follow / dt : 0;
      const moving = Math.min(1, speed / 2.8);
      pace += (moving - pace) * (1 - Math.exp(-dt * 13));
      stride += dt * (8 + moving * 2.5);
      body.position.y = Math.abs(Math.sin(stride)) * pace * 0.029;
      for (const [leg, arm, side] of limbs) {
        const swing = Math.sin(stride) * pace * side;
        leg.rotation.x = swing * 0.58;
        arm.rotation.x = -swing * 0.43;
      }
      projected.copy(root.position);
      const near = projected.distanceToSquared(camera.position) < 30 ** 2;
      projected.y += 1.91;
      projected.project(camera);
      label.hidden = !near || projected.z < -1 || projected.z > 1 || Math.abs(projected.x) > 1 || Math.abs(projected.y) > 1;
      if (!label.hidden) {
        label.style.transform = `translate3d(${(projected.x * 0.5 + 0.5) * frameWidth}px,${(0.5 - projected.y * 0.5) * frameHeight}px,0) translate(-50%,-100%)`;
      }
    },
    dispose() {
      scene.remove(root);
      label.remove();
      coat.dispose();
    },
  };
}
