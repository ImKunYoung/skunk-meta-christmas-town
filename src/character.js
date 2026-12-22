import { Mesh, MeshStandardMaterial, RingGeometry, Vector3 } from 'three';
import { addPiece, boneMat, boxGeo, buildCalaveraRig, cheekMat, headGeo, projectNameplate } from './calavera.js';

const ring = new RingGeometry(0.31, 0.343, 32);
const ringTone = new MeshStandardMaterial({ color: 0xffc378, emissive: 0xe19e6e, emissiveIntensity: 0.5 });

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
  const coat = new MeshStandardMaterial({ color: player.color, roughness: 0.81 });
  const { root, body, limbs } = buildCalaveraRig(coat);
  root.position.set(player.x, player.floor, -player.north);
  scene.add(root);

  addPiece(body, boxGeo, cheekMat, 0, 1.205, -0.13, 0.113, 0.105, 0.087);
  for (const side of [-1, 1]) {
    addPiece(body, boxGeo, boneMat, side * 0.07, 1.427, -0.136, 0.065, 0.041, 0.028);
  }
  addPiece(body, headGeo, coat, 0, 1.677, -0.112, 0.039, 0.043, 0.024);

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

  let bubble = null;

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
    if (!bubble) {
      bubble = document.createElement('div');
      bubble.className = 'avatar-bubble';
      bubble.style.setProperty('--avatar-color', player.color);
      bubble.hidden = true;
      names.append(bubble);
    }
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
    setAudioState,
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
      projectNameplate(
        label,
        root.position.x,
        root.position.y + 1.91,
        root.position.z,
        camera,
        frameWidth,
        frameHeight,
        30 ** 2,
        projected,
      );

      if (bubble) {
        if (bubbleEndsAt > 0) {
          const remaining = (bubbleEndsAt - now) / 1000;
          if (remaining <= 0) {
            bubbleEndsAt = 0;
            bubble.hidden = true;
            bubble.textContent = '';
          } else {
            const visible = !label.hidden;
            bubble.hidden = !visible;
            if (visible) {
              const screenX = (projected.x * 0.5 + 0.5) * frameWidth;
              const screenY = (0.5 - projected.y * 0.5) * frameHeight;
              bubble.style.transform = `translate3d(${screenX}px,${screenY - 30}px,0) translate(-50%,-100%)`;
              bubble.style.opacity = String(Math.min(1, remaining / BUBBLE_FADE_DURATION));
            }
          }
        } else {
          bubble.hidden = true;
        }
      }
    },
    dispose() {
      scene.remove(root);
      label.remove();
      bubble?.remove();
      coat.dispose();
    },
  };
}
