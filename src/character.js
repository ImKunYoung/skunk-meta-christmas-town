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

const EMOTE_BADGES = {
  wave: '👋',
  clap: '👏',
  cheer: '🎉',
  heart: '❤️',
};
const EMOTE_DURATION = 2.0;
const CHAT_BUBBLE_MS = 5000;
const EMOTE_BUBBLE_MS = 2500;
const BUBBLE_FADE_DURATION = 0.45;
const MAX_BUBBLE_CHARS = 80;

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
  label.textContent = player.name;
  label.style.setProperty('--avatar-color', player.color);
  label.hidden = true;
  names.append(label);

  const bubble = document.createElement('div');
  bubble.className = 'avatar-bubble';
  bubble.style.setProperty('--avatar-color', player.color);
  bubble.hidden = true;
  names.append(bubble);

  root.rotation.y = -player.angle;
  const target = root.position.clone();
  const projected = new Vector3();
  let angle = player.angle;
  let stride = 0;
  let pace = 0;
  let bubbleEndsAt = 0;
  let activeEmote = null;
  let emoteStartAt = 0;

  function showBubble(text, kind = 'chat') {
    const clean = typeof text === 'string' ? text.trim() : '';
    if (!clean) return;
    bubble.textContent = clean.length > MAX_BUBBLE_CHARS ? `${clean.slice(0, MAX_BUBBLE_CHARS - 1)}…` : clean;
    bubble.dataset.kind = kind;
    bubbleEndsAt = performance.now() + (kind === 'emote' ? EMOTE_BUBBLE_MS : CHAT_BUBBLE_MS);
    bubble.style.opacity = '1';
  }

  function triggerEmote(emote) {
    const badge = EMOTE_BADGES[emote];
    if (!badge) return;
    activeEmote = emote;
    emoteStartAt = performance.now();
    showBubble(badge, 'emote');
  }

  return {
    update({ x, north, floor, angle: heading }) {
      target.set(x, floor, -north);
      angle = heading;
    },
    showBubble,
    triggerEmote,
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

      const now = performance.now();
      let emoteEnv = 0;
      let emoteElapsed = 0;
      if (activeEmote) {
        emoteElapsed = (now - emoteStartAt) / 1000;
        if (emoteElapsed >= EMOTE_DURATION) {
          activeEmote = null;
          emoteElapsed = 0;
        } else {
          emoteEnv = Math.min(1, emoteElapsed / 0.18, (EMOTE_DURATION - emoteElapsed) / 0.25);
        }
      }

      let bodyBounce = 0;
      let bodyTilt = 0;
      if (activeEmote === 'wave') {
        bodyTilt = Math.sin(emoteElapsed * 6) * 0.06 * emoteEnv;
      } else if (activeEmote === 'cheer') {
        bodyBounce = Math.abs(Math.sin(emoteElapsed * 7.5)) * 0.24 * emoteEnv;
      } else if (activeEmote === 'heart') {
        bodyBounce = Math.abs(Math.sin(emoteElapsed * 5.5)) * 0.08 * emoteEnv;
      }

      body.position.y = Math.abs(Math.sin(stride)) * pace * 0.029 + bodyBounce;
      body.rotation.z = bodyTilt;

      for (const [leg, arm, side] of limbs) {
        const swing = Math.sin(stride) * pace * side;
        leg.rotation.x = swing * 0.58;
        const walkArmX = -swing * 0.43;
        const baseArmZ = side * 0.12;
        let armX = walkArmX;
        let armZ = baseArmZ;

        if (activeEmote === 'wave' && side === 1) {
          const targetX = 2.55;
          const targetZ = 0.35 + Math.sin(emoteElapsed * 12) * 0.42;
          armX = walkArmX + (targetX - walkArmX) * emoteEnv;
          armZ = baseArmZ + (targetZ - baseArmZ) * emoteEnv;
        } else if (activeEmote === 'clap') {
          const targetX = 1.35;
          const targetZ = side * (-0.34 + Math.abs(Math.sin(emoteElapsed * 9)) * 0.28);
          armX = walkArmX + (targetX - walkArmX) * emoteEnv;
          armZ = baseArmZ + (targetZ - baseArmZ) * emoteEnv;
        } else if (activeEmote === 'cheer') {
          const targetX = 2.75;
          const targetZ = side * (0.42 + Math.sin(emoteElapsed * 10) * 0.16);
          armX = walkArmX + (targetX - walkArmX) * emoteEnv;
          armZ = baseArmZ + (targetZ - baseArmZ) * emoteEnv;
        } else if (activeEmote === 'heart') {
          const targetX = 2.15;
          const targetZ = -side * (0.28 + Math.sin(emoteElapsed * 5.5) * 0.06);
          armX = walkArmX + (targetX - walkArmX) * emoteEnv;
          armZ = baseArmZ + (targetZ - baseArmZ) * emoteEnv;
        }

        arm.rotation.x = armX;
        arm.rotation.z = armZ;
      }

      projected.copy(root.position);
      const near = projected.distanceToSquared(camera.position) < 30 ** 2;
      projected.y += 1.91;
      projected.project(camera);
      const visible = near && projected.z >= -1 && projected.z <= 1 && Math.abs(projected.x) <= 1 && Math.abs(projected.y) <= 1;
      label.hidden = !visible;
      const screenX = (projected.x * 0.5 + 0.5) * frameWidth;
      const screenY = (0.5 - projected.y * 0.5) * frameHeight;
      if (visible) {
        label.style.transform = `translate3d(${screenX}px,${screenY}px,0) translate(-50%,-100%)`;
      }

      if (bubbleEndsAt > 0) {
        const remaining = (bubbleEndsAt - now) / 1000;
        if (remaining <= 0) {
          bubbleEndsAt = 0;
          bubble.hidden = true;
          bubble.textContent = '';
        } else {
          bubble.hidden = !visible;
          if (visible) {
            bubble.style.transform = `translate3d(${screenX}px,${screenY - 30}px,0) translate(-50%,-100%)`;
            bubble.style.opacity = String(Math.min(1, remaining / BUBBLE_FADE_DURATION));
          }
        }
      } else {
        bubble.hidden = true;
      }
    },
    dispose() {
      scene.remove(root);
      label.remove();
      bubble.remove();
      coat.dispose();
    },
  };
}
