import {
  Color,
  Euler,
  Frustum,
  InstancedBufferAttribute,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshStandardMaterial,
  Quaternion,
  RingGeometry,
  Sphere,
  Vector3,
} from 'three';
import { normalizePresenceStatus, resolveEffectivePresence } from '../shared/presence.js';
import {
  addPiece,
  boneMat,
  boxGeo,
  buildCalaveraRig,
  cheekMat,
  eyeMat,
  headGeo,
  pantsMat,
  projectNameplate,
  shoeMat,
  torsoGeo,
} from './calavera.js';
import { t } from './i18n.js';
import { invalidateNameplateSize } from './nameplate.js';

const ring = new RingGeometry(0.31, 0.343, 32);
const ringTone = new MeshStandardMaterial({
  color: 0xffc378,
  emissive: 0xe19e6e,
  emissiveIntensity: 0.5,
});
// Single shared white coat material tinted per instance via InstancedMesh.setColorAt()
const sharedCoatMat = new MeshStandardMaterial({ color: 0xffffff, roughness: 0.81 });

const SVG_NS = 'http://www.w3.org/2000/svg';

function voiceIcon(symbolId, className) {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('class', `voice-icon ${className}`);
  const use = document.createElementNS(SVG_NS, 'use');
  use.setAttribute('href', `#${symbolId}`);
  svg.append(use);
  return svg;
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

const DEFAULT_MAX_VISITORS = 24;
const CULL_DIST_SQ = 180 * 180;
const LABEL_DIST_SQ = 30 * 30;
const AVATAR_BOUND_RADIUS = 2.2;

// Transform slot indices per remote visitor
const SLOT_ROOT = 0;
const SLOT_BODY = 1;
const SLOT_LEG_L = 2;
const SLOT_LEG_R = 3;
const SLOT_ARM_L = 4;
const SLOT_ARM_R = 5;

function makePieceMatrix(x, y, z, sx = 1, sy = 1, sz = 1, rx = 0, ry = 0, rz = 0) {
  const m = new Matrix4();
  const q = new Quaternion().setFromEuler(new Euler(rx, ry, rz, 'XYZ'));
  const p = new Vector3(x, y, z);
  const s = new Vector3(sx, sy, sz);
  return m.compose(p, q, s);
}

// Build static 23-piece remote visitor descriptor grouped into 11 (geometry, material) buckets
const BUCKET_TEMPLATES = [];
const AVATAR_PIECES = [];
{
  const bucketIndexByKey = new Map();
  function registerPiece(slot, geo, mat, x, y, z, sx = 1, sy = 1, sz = 1, rx = 0, ry = 0, rz = 0) {
    const key = `${geo.uuid}|${mat.uuid}`;
    let bucketIndex = bucketIndexByKey.get(key);
    if (bucketIndex === undefined) {
      bucketIndex = BUCKET_TEMPLATES.length;
      bucketIndexByKey.set(key, bucketIndex);
      BUCKET_TEMPLATES.push({
        geo,
        mat,
        usesColor: mat === sharedCoatMat,
        piecesPerVisitor: 0,
      });
    }
    BUCKET_TEMPLATES[bucketIndex].piecesPerVisitor += 1;
    AVATAR_PIECES.push({
      bucketIndex,
      slot,
      localMatrix: makePieceMatrix(x, y, z, sx, sy, sz, rx, ry, rz),
    });
  }

  // Body pieces from buildCalaveraRig() (10 pieces)
  registerPiece(SLOT_BODY, torsoGeo, sharedCoatMat, 0, 1.022, 0, 1, 1, 0.72);
  registerPiece(SLOT_BODY, boxGeo, pantsMat, 0, 0.785, 0, 0.34, 0.17, 0.24);
  registerPiece(SLOT_BODY, boxGeo, boneMat, 0, 1.319, 0, 0.091, 0.15, 0.083);
  registerPiece(SLOT_BODY, headGeo, boneMat, 0, 1.541, 0, 0.204, 0.223, 0.158);
  registerPiece(SLOT_BODY, headGeo, boneMat, 0, 1.408, -0.026, 0.133, 0.108, 0.122);
  for (const side of [-1, 1]) {
    registerPiece(SLOT_BODY, headGeo, eyeMat, side * 0.091, 1.554, -0.142, 0.065, 0.074, 0.034);
    registerPiece(SLOT_BODY, headGeo, cheekMat, side * 0.132, 1.464, -0.125, 0.039, 0.035, 0.019);
  }
  registerPiece(SLOT_BODY, headGeo, eyeMat, 0, 1.493, -0.157, 0.028, 0.033, 0.019);

  // Additional visitor body pieces from createCharacter() (4 pieces)
  registerPiece(SLOT_BODY, boxGeo, cheekMat, 0, 1.205, -0.13, 0.113, 0.105, 0.087);
  for (const side of [-1, 1]) {
    registerPiece(SLOT_BODY, boxGeo, boneMat, side * 0.07, 1.427, -0.136, 0.065, 0.041, 0.028);
  }
  registerPiece(SLOT_BODY, headGeo, sharedCoatMat, 0, 1.677, -0.112, 0.039, 0.043, 0.024);

  // Limbs from buildCalaveraRig() (8 pieces)
  for (const side of [-1, 1]) {
    const legSlot = side < 0 ? SLOT_LEG_L : SLOT_LEG_R;
    registerPiece(legSlot, boxGeo, pantsMat, 0, -0.312, 0, 0.15, 0.627, 0.16);
    registerPiece(legSlot, boxGeo, shoeMat, 0, -0.682, -0.057, 0.181, 0.102, 0.27);

    const armSlot = side < 0 ? SLOT_ARM_L : SLOT_ARM_R;
    registerPiece(armSlot, boxGeo, sharedCoatMat, side * 0.022, -0.222, 0, 0.124, 0.49, 0.141);
    registerPiece(armSlot, headGeo, boneMat, side * 0.025, -0.505, 0, 0.071, 0.101, 0.063);
  }

  // Floor ring marker from createCharacter() (1 piece)
  registerPiece(SLOT_ROOT, ring, ringTone, 0, 0.027, 0, 1, 1, 1, -Math.PI / 2, 0, 0);
}

function applyVoiceDataset(label, { mic = false, speaking = false, muted = false } = {}) {
  if (!label.dataset) return;
  const nextMic = String(Boolean(mic));
  const nextMuted = String(Boolean(muted));
  const nextSpeaking = String(Boolean(mic && speaking && !muted));
  let changed = false;
  if (label.dataset.mic !== nextMic) {
    label.dataset.mic = nextMic;
    changed = true;
  }
  if (label.dataset.muted !== nextMuted) {
    label.dataset.muted = nextMuted;
    changed = true;
  }
  if (label.dataset.speaking !== nextSpeaking) {
    label.dataset.speaking = nextSpeaking;
    changed = true;
  }
  if (changed) invalidateNameplateSize(label);
}

function presenceTagText(effective) {
  if (effective === 'busy') return `· ${t('presence.busy')}`;
  if (effective === 'away') return `· ${t('presence.away')}`;
  if (effective === 'afk') return `· ${t('presence.afk')}`;
  return '';
}

function applyPresenceDataset(label, { status = 'active', afk = false } = {}) {
  if (!label.dataset) return;
  const nextStatus = normalizePresenceStatus(status);
  const nextAfk = Boolean(afk);
  const nextEffective = resolveEffectivePresence(nextStatus, nextAfk);
  const nextTagText = presenceTagText(nextEffective);
  let changed = false;
  if (label.dataset.status !== nextStatus) {
    label.dataset.status = nextStatus;
    changed = true;
  }
  if (label.dataset.afk !== String(nextAfk)) {
    label.dataset.afk = String(nextAfk);
    changed = true;
  }
  if (label.dataset.presence !== nextEffective) {
    label.dataset.presence = nextEffective;
    changed = true;
  }
  const tagEl = label.querySelector?.('.avatar-presence-tag');
  if (tagEl) {
    if (tagEl.textContent !== nextTagText) {
      tagEl.textContent = nextTagText;
      changed = true;
    }
    const nextHidden = !nextTagText;
    if (tagEl.hidden !== nextHidden) {
      tagEl.hidden = nextHidden;
      changed = true;
    }
  }
  if (changed) invalidateNameplateSize(label);
}

function applyQuietDataset(label, quietMode = false) {
  if (!label.dataset) return;
  const active = Boolean(quietMode);
  const nextQuiet = String(active);
  const badge = label.querySelector?.('.avatar-quiet-badge');
  const badgeText = label.querySelector?.('.avatar-quiet-badge-text');
  if (badge) badge.hidden = !active;
  if (badgeText) badgeText.textContent = active ? t('hud.quietBadge') : '';
  if (label.dataset.quiet !== nextQuiet) {
    label.dataset.quiet = nextQuiet;
    invalidateNameplateSize(label);
  }
}

function refreshQuietBadgeLocale(label) {
  const badgeText = label.querySelector?.('.avatar-quiet-badge-text');
  if (badgeText && label.dataset?.quiet === 'true') {
    badgeText.textContent = t('hud.quietBadge');
    invalidateNameplateSize(label);
  }
}

function createNameplateLabel(names, player) {
  const label = document.createElement('span');
  label.className = 'avatar-name';
  if (label.dataset) label.dataset.visitorId = player.id;
  label.style.setProperty('--avatar-color', player.color);
  if (typeof label.append === 'function' && typeof document.createElementNS === 'function') {
    const presenceDot = document.createElement('span');
    presenceDot.className = 'avatar-presence-dot';
    presenceDot.setAttribute('aria-hidden', 'true');
    const nameText = document.createElement('span');
    nameText.className = 'avatar-name-text';
    nameText.textContent = player.name;
    const presenceTag = document.createElement('span');
    presenceTag.className = 'avatar-presence-tag';
    presenceTag.hidden = true;
    const quietBadge = document.createElement('span');
    quietBadge.className = 'avatar-quiet-badge';
    quietBadge.hidden = !player.quietMode;
    const quietText = document.createElement('span');
    quietText.className = 'avatar-quiet-badge-text';
    quietText.textContent = player.quietMode ? t('hud.quietBadge') : '';
    quietBadge.append(voiceIcon('icon-quiet', 'quiet-icon'), quietText);
    label.append(
      presenceDot,
      nameText,
      presenceTag,
      quietBadge,
      voiceIcon('icon-mic', 'voice-icon-mic'),
      voiceIcon('icon-speaking', 'voice-icon-speaking'),
    );
  } else {
    label.textContent = player.name;
  }
  applyVoiceDataset(label, player);
  applyPresenceDataset(label, player);
  applyQuietDataset(label, player.quietMode);
  label.hidden = true;
  names.append(label);
  return label;
}

function quantizeOpacity(remaining) {
  const ratio = Math.min(1, Math.max(0, remaining / BUBBLE_FADE_DURATION));
  return String(Math.round(ratio * 100) / 100);
}

function updateBubbleState(state, labelVisible, now, frameWidth, frameHeight, projected) {
  const bubble = state.bubble;
  if (!bubble) return;

  if (state.bubbleEndsAt > 0) {
    const remaining = (state.bubbleEndsAt - now) / 1000;
    if (remaining <= 0) {
      state.bubbleEndsAt = 0;
      if (!state.bubbleHidden) {
        state.bubbleHidden = true;
        bubble.hidden = true;
      }
      if (bubble.textContent !== '') bubble.textContent = '';
      return;
    }

    const nextHidden = !labelVisible;
    if (state.bubbleHidden !== nextHidden) {
      state.bubbleHidden = nextHidden;
      bubble.hidden = nextHidden;
    }
    if (labelVisible) {
      const bx = Math.round((projected.x * 0.5 + 0.5) * frameWidth);
      const by = Math.round((0.5 - projected.y * 0.5) * frameHeight - 30);
      if (bx !== state.bubbleX || by !== state.bubbleY) {
        state.bubbleX = bx;
        state.bubbleY = by;
        bubble.style.transform = `translate3d(${bx}px,${by}px,0) translate(-50%,-100%)`;
      }
      const nextOpacity = quantizeOpacity(remaining);
      if (nextOpacity !== state.bubbleOpacity) {
        state.bubbleOpacity = nextOpacity;
        bubble.style.opacity = nextOpacity;
      }
    }
  } else if (!state.bubbleHidden) {
    state.bubbleHidden = true;
    bubble.hidden = true;
  }
}

function createBubbleDisplay(state, names, color, text, kind = 'chat') {
  const clean = typeof text === 'string' ? text.trim() : '';
  if (!clean) return;
  if (!state.bubble) {
    const el = document.createElement('div');
    el.className = 'avatar-bubble';
    el.style.setProperty('--avatar-color', color);
    el.hidden = true;
    names.append(el);
    state.bubble = el;
    state.bubbleHidden = true;
    state.bubbleX = NaN;
    state.bubbleY = NaN;
    state.bubbleOpacity = '';
  }
  state.bubble.textContent =
    clean.length > MAX_BUBBLE_CHARS ? `${clean.slice(0, MAX_BUBBLE_CHARS - 1)}…` : clean;
  state.bubble.dataset.kind = kind;
  state.bubbleEndsAt = performance.now() + (kind === 'emote' ? EMOTE_BUBBLE_MS : CHAT_BUBBLE_MS);
  if (state.bubbleOpacity !== '1') {
    state.bubbleOpacity = '1';
    state.bubble.style.opacity = '1';
  }
}

export function createCharacterSystem(scene, names, options = {}) {
  const actors = new Map();
  let visitorCapacity = Math.max(1, options.initialCapacity ?? DEFAULT_MAX_VISITORS);

  const buckets = BUCKET_TEMPLATES.map((tpl) => {
    const cap = visitorCapacity * tpl.piecesPerVisitor;
    const im = new InstancedMesh(tpl.geo, tpl.mat, cap);
    im.frustumCulled = false;
    if (tpl.usesColor) {
      // Pre-allocate full-capacity instanceColor buffer before culling shrinks im.count
      im.instanceColor = new InstancedBufferAttribute(new Float32Array(cap * 3), 3);
    }
    im.count = 0;
    im.visible = false;
    scene.add(im);
    return {
      geo: tpl.geo,
      mat: tpl.mat,
      usesColor: tpl.usesColor,
      piecesPerVisitor: tpl.piecesPerVisitor,
      mesh: im,
      activeCount: 0,
      prevCount: 0,
      matrixChanged: false,
      colorChanged: false,
    };
  });

  function ensureCapacity(neededVisitors) {
    if (neededVisitors <= visitorCapacity) return;
    const nextCapacity = Math.max(visitorCapacity * 2, neededVisitors);
    for (let b = 0; b < buckets.length; b++) {
      const bucket = buckets[b];
      const cap = nextCapacity * bucket.piecesPerVisitor;
      const nextIm = new InstancedMesh(bucket.geo, bucket.mat, cap);
      nextIm.frustumCulled = false;
      if (bucket.usesColor) {
        nextIm.instanceColor = new InstancedBufferAttribute(new Float32Array(cap * 3), 3);
      }
      nextIm.count = 0;
      nextIm.visible = false;
      scene.remove(bucket.mesh);
      bucket.mesh.dispose();
      bucket.mesh = nextIm;
      bucket.prevCount = -1;
      scene.add(nextIm);
    }
    visitorCapacity = nextCapacity;
  }

  // Reusable scratch objects (zero per-frame heap allocations inside animate)
  const projected = new Vector3();
  const frustum = new Frustum();
  const projScreenMatrix = new Matrix4();
  const cullSphere = new Sphere(new Vector3(), AVATAR_BOUND_RADIUS);
  const tmpLocalMat = new Matrix4();
  const tmpPieceMat = new Matrix4();
  const tmpEuler = new Euler(0, 0, 0, 'XYZ');
  const slotMats = [
    new Matrix4(), // SLOT_ROOT
    new Matrix4(), // SLOT_BODY
    new Matrix4(), // SLOT_LEG_L
    new Matrix4(), // SLOT_LEG_R
    new Matrix4(), // SLOT_ARM_L
    new Matrix4(), // SLOT_ARM_R
  ];

  function add(player) {
    if (actors.has(player.id)) {
      remove(player.id);
    }

    const label = createNameplateLabel(names, player);

    const actor = {
      id: player.id,
      color: player.color,
      coatColor: new Color(player.color),
      label,
      bubble: null,
      bubbleHidden: true,
      bubbleX: NaN,
      bubbleY: NaN,
      bubbleOpacity: '',
      bubbleEndsAt: 0,
      x: player.x,
      y: player.floor,
      z: -player.north,
      rotY: -player.angle,
      targetX: player.x,
      targetY: player.floor,
      targetZ: -player.north,
      targetAngle: player.angle,
      stride: 0,
      pace: 0,
      status: normalizePresenceStatus(player.status),
      afk: Boolean(player.afk),
      activeEmote: null,
      emoteStartAt: 0,
    };

    actors.set(player.id, actor);
    ensureCapacity(actors.size);
    return actor;
  }

  function update(player) {
    const actor = actors.get(player.id);
    if (!actor) return;
    actor.targetX = player.x;
    actor.targetY = player.floor;
    actor.targetZ = -player.north;
    actor.targetAngle = player.angle;
  }

  function setVoice(id, state) {
    const actor = actors.get(id);
    if (!actor) return;
    applyVoiceDataset(actor.label, state);
  }

  function setPresence(id, state) {
    const actor = actors.get(id);
    if (!actor) return;
    actor.status = normalizePresenceStatus(state?.status ?? actor.status);
    actor.afk = Boolean(state?.afk ?? actor.afk);
    applyPresenceDataset(actor.label, actor);
  }

  function setQuietMode(id, enabled) {
    const actor = actors.get(id);
    if (!actor) return;
    applyQuietDataset(actor.label, enabled);
  }

  function clearBubble(id) {
    const actor = actors.get(id);
    if (!actor) return;
    actor.bubbleEndsAt = 0;
    actor.activeEmote = null;
    if (actor.bubble) {
      actor.bubbleHidden = true;
      actor.bubble.hidden = true;
      actor.bubble.textContent = '';
    }
  }

  function refreshLocale() {
    for (const actor of actors.values()) {
      applyPresenceDataset(actor.label, actor);
      refreshQuietBadgeLocale(actor.label);
    }
  }

  function showBubble(id, text, kind = 'chat') {
    const actor = actors.get(id);
    if (!actor) return;
    createBubbleDisplay(actor, names, actor.color, text, kind);
  }

  function triggerEmote(id, emote) {
    const actor = actors.get(id);
    if (!actor) return;
    const badge = EMOTE_BADGES[emote];
    if (!badge) return;
    actor.activeEmote = emote;
    actor.emoteStartAt = performance.now();
    createBubbleDisplay(actor, names, actor.color, badge, 'emote');
  }

  function remove(id) {
    const actor = actors.get(id);
    if (!actor) return;
    actor.label.remove();
    actor.bubble?.remove();
    actors.delete(id);
  }

  function clear() {
    for (const actor of actors.values()) {
      actor.label.remove();
      actor.bubble?.remove();
    }
    actors.clear();
    for (let b = 0; b < buckets.length; b++) {
      const bucket = buckets[b];
      bucket.mesh.count = 0;
      bucket.mesh.visible = false;
      bucket.prevCount = 0;
    }
  }

  function animate(camera, frameWidth, frameHeight, dt) {
    if (actors.size === 0) {
      for (let b = 0; b < buckets.length; b++) {
        const bucket = buckets[b];
        if (bucket.prevCount !== 0) {
          bucket.mesh.count = 0;
          bucket.mesh.visible = false;
          bucket.prevCount = 0;
        }
      }
      return;
    }

    const camPos = camera.position;
    projScreenMatrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    frustum.setFromProjectionMatrix(projScreenMatrix);

    for (let b = 0; b < buckets.length; b++) {
      const bucket = buckets[b];
      bucket.activeCount = 0;
      bucket.matrixChanged = false;
      bucket.colorChanged = false;
    }

    const now = performance.now();
    const follow = 1 - Math.exp(-dt * 17);
    const turnFollow = 1 - Math.exp(-dt * 16);
    const paceFollow = 1 - Math.exp(-dt * 13);

    for (const actor of actors.values()) {
      // Always interpolate position, heading, pace, and stride even when culled
      const dx = actor.targetX - actor.x;
      const dy = actor.targetY - actor.y;
      const dz = actor.targetZ - actor.z;
      const da = -actor.targetAngle - actor.rotY;
      actor.rotY += Math.atan2(Math.sin(da), Math.cos(da)) * turnFollow;
      actor.x += dx * follow;
      actor.y += dy * follow;
      actor.z += dz * follow;
      const speed = dt ? (Math.hypot(dx, dz) * follow) / dt : 0;
      const moving = Math.min(1, speed / 2.8);
      actor.pace += (moving - actor.pace) * paceFollow;
      actor.stride += dt * (8 + moving * 2.5);

      let emoteEnv = 0;
      let emoteElapsed = 0;
      if (actor.activeEmote) {
        emoteElapsed = (now - actor.emoteStartAt) / 1000;
        if (emoteElapsed >= EMOTE_DURATION) {
          actor.activeEmote = null;
          emoteElapsed = 0;
        } else {
          emoteEnv = Math.min(1, emoteElapsed / 0.18, (EMOTE_DURATION - emoteElapsed) / 0.25);
        }
      }

      // Squared-distance (180m) + frustum culling
      const cdx = actor.x - camPos.x;
      const cdy = actor.y + 1.05 - camPos.y;
      const cdz = actor.z - camPos.z;
      const distSq = cdx * cdx + cdy * cdy + cdz * cdz;
      let visible = distSq <= CULL_DIST_SQ;
      if (visible) {
        cullSphere.center.set(actor.x, actor.y + 1.05, actor.z);
        visible = frustum.intersectsSphere(cullSphere);
      }

      if (!visible) {
        if (!actor.label.hidden) {
          actor.label.hidden = true;
        }
        updateBubbleState(actor, false, now, frameWidth, frameHeight, projected);
        continue;
      }

      let bodyBounce = 0;
      let bodyTilt = 0;
      if (actor.activeEmote === 'wave') {
        bodyTilt = Math.sin(emoteElapsed * 6) * 0.06 * emoteEnv;
      } else if (actor.activeEmote === 'cheer') {
        bodyBounce = Math.abs(Math.sin(emoteElapsed * 7.5)) * 0.24 * emoteEnv;
      } else if (actor.activeEmote === 'heart') {
        bodyBounce = Math.abs(Math.sin(emoteElapsed * 5.5)) * 0.08 * emoteEnv;
      }

      const bodyY = Math.abs(Math.sin(actor.stride)) * actor.pace * 0.029 + bodyBounce;

      // SLOT_ROOT: floor root matrix (position + yaw)
      const rootMat = slotMats[SLOT_ROOT];
      rootMat.makeRotationY(actor.rotY);
      rootMat.setPosition(actor.x, actor.y, actor.z);

      // SLOT_BODY: root * translate(0, bodyY, 0) * rotateZ(bodyTilt)
      tmpLocalMat.makeRotationZ(bodyTilt);
      tmpLocalMat.setPosition(0, bodyY, 0);
      const bodyMat = slotMats[SLOT_BODY];
      bodyMat.multiplyMatrices(rootMat, tmpLocalMat);

      // Compose 4 limb world matrices (side = -1 left, +1 right)
      const sinStride = Math.sin(actor.stride);
      for (let li = 0; li < 2; li++) {
        const side = li === 0 ? -1 : 1;
        const swing = sinStride * actor.pace * side;
        const legRx = swing * 0.58;
        const walkArmX = -swing * 0.43;
        const baseArmZ = side * 0.12;
        let armX = walkArmX;
        let armZ = baseArmZ;

        if (actor.activeEmote === 'wave' && side === 1) {
          const targetX = 2.55;
          const targetZ = 0.35 + Math.sin(emoteElapsed * 12) * 0.42;
          armX = walkArmX + (targetX - walkArmX) * emoteEnv;
          armZ = baseArmZ + (targetZ - baseArmZ) * emoteEnv;
        } else if (actor.activeEmote === 'clap') {
          const targetX = 1.35;
          const targetZ = side * (-0.34 + Math.abs(Math.sin(emoteElapsed * 9)) * 0.28);
          armX = walkArmX + (targetX - walkArmX) * emoteEnv;
          armZ = baseArmZ + (targetZ - baseArmZ) * emoteEnv;
        } else if (actor.activeEmote === 'cheer') {
          const targetX = 2.75;
          const targetZ = side * (0.42 + Math.sin(emoteElapsed * 10) * 0.16);
          armX = walkArmX + (targetX - walkArmX) * emoteEnv;
          armZ = baseArmZ + (targetZ - baseArmZ) * emoteEnv;
        } else if (actor.activeEmote === 'heart') {
          const targetX = 2.15;
          const targetZ = -side * (0.28 + Math.sin(emoteElapsed * 5.5) * 0.06);
          armX = walkArmX + (targetX - walkArmX) * emoteEnv;
          armZ = baseArmZ + (targetZ - baseArmZ) * emoteEnv;
        }

        // Leg world matrix
        tmpLocalMat.makeRotationX(legRx);
        tmpLocalMat.setPosition(side * 0.106, 0.741, 0);
        slotMats[li === 0 ? SLOT_LEG_L : SLOT_LEG_R].multiplyMatrices(bodyMat, tmpLocalMat);

        // Arm world matrix
        tmpEuler.set(armX, 0, armZ, 'XYZ');
        tmpLocalMat.makeRotationFromEuler(tmpEuler);
        tmpLocalMat.setPosition(side * 0.229, 1.227, 0);
        slotMats[li === 0 ? SLOT_ARM_L : SLOT_ARM_R].multiplyMatrices(bodyMat, tmpLocalMat);
      }

      // Pack active pieces contiguously into each InstancedMesh bucket
      const coatColor = actor.coatColor;
      for (let p = 0; p < AVATAR_PIECES.length; p++) {
        const piece = AVATAR_PIECES[p];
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

      // Dirty-checked nameplate and chat/emote bubble projection
      const labelVisible = projectNameplate(
        actor.label,
        actor.x,
        actor.y + 1.91,
        actor.z,
        camera,
        frameWidth,
        frameHeight,
        LABEL_DIST_SQ,
        projected,
      );
      updateBubbleState(actor, labelVisible, now, frameWidth, frameHeight, projected);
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
  }

  function dispose() {
    clear();
    for (let b = 0; b < buckets.length; b++) {
      const im = buckets[b].mesh;
      scene.remove(im);
      im.dispose();
    }
  }

  return {
    add,
    update,
    setVoice,
    setPresence,
    setQuietMode,
    clearBubble,
    refreshLocale,
    showBubble,
    triggerEmote,
    remove,
    clear,
    animate,
    dispose,
    get size() {
      return actors.size;
    },
    get capacity() {
      return visitorCapacity;
    },
    getActors() {
      return actors;
    },
  };
}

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

  const label = createNameplateLabel(names, player);
  const presenceState = {
    status: normalizePresenceStatus(player.status),
    afk: Boolean(player.afk),
  };
  function setVoice(state) {
    applyVoiceDataset(label, state);
  }
  function setPresence(state) {
    presenceState.status = normalizePresenceStatus(state?.status ?? presenceState.status);
    presenceState.afk = Boolean(state?.afk ?? presenceState.afk);
    applyPresenceDataset(label, presenceState);
  }
  function setQuietMode(enabled) {
    applyQuietDataset(label, enabled);
  }

  function refreshLocale() {
    applyPresenceDataset(label, presenceState);
    refreshQuietBadgeLocale(label);
  }

  const bubbleState = {
    bubble: null,
    bubbleHidden: true,
    bubbleX: NaN,
    bubbleY: NaN,
    bubbleOpacity: '',
    bubbleEndsAt: 0,
  };

  root.rotation.y = -player.angle;
  const target = root.position.clone();
  const projected = new Vector3();
  let angle = player.angle;
  let stride = 0;
  let pace = 0;
  let activeEmote = null;
  let emoteStartAt = 0;
  let meshVisible = true;
  let nameplateEnabled = true;

  function setVisible(visible, { showNameplate = true } = {}) {
    meshVisible = Boolean(visible);
    nameplateEnabled = Boolean(showNameplate);
    root.visible = meshVisible;
    if (!meshVisible || !nameplateEnabled) {
      if (!label.hidden) label.hidden = true;
    }
    if (!meshVisible && bubbleState.bubble && !bubbleState.bubbleHidden) {
      bubbleState.bubbleHidden = true;
      bubbleState.bubble.hidden = true;
    }
  }

  function showBubble(text, kind = 'chat') {
    createBubbleDisplay(bubbleState, names, player.color, text, kind);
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
    setVisible,
    setVoice,
    setPresence,
    setQuietMode,
    refreshLocale,
    showBubble,
    triggerEmote,
    animate(camera, frameWidth, frameHeight, dt) {
      const dx = target.x - root.position.x;
      const dz = target.z - root.position.z;
      const follow = 1 - Math.exp(-dt * 17);
      const da = -angle - root.rotation.y;
      root.rotation.y += Math.atan2(Math.sin(da), Math.cos(da)) * (1 - Math.exp(-dt * 16));
      root.position.lerp(target, follow);
      const speed = dt ? (Math.hypot(dx, dz) * follow) / dt : 0;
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

      if (!meshVisible) {
        if (!label.hidden) label.hidden = true;
        updateBubbleState(bubbleState, false, now, frameWidth, frameHeight, projected);
        return;
      }

      let bubbleAnchorVisible;
      if (nameplateEnabled) {
        bubbleAnchorVisible = projectNameplate(
          label,
          root.position.x,
          root.position.y + 1.91,
          root.position.z,
          camera,
          frameWidth,
          frameHeight,
          LABEL_DIST_SQ,
          projected,
        );
      } else {
        if (!label.hidden) label.hidden = true;
        const cdx = root.position.x - camera.position.x;
        const cdy = root.position.y + 1.91 - camera.position.y;
        const cdz = root.position.z - camera.position.z;
        if (cdx * cdx + cdy * cdy + cdz * cdz <= LABEL_DIST_SQ) {
          projected.set(root.position.x, root.position.y + 1.91, root.position.z).project(camera);
          bubbleAnchorVisible =
            projected.z >= -1 &&
            projected.z <= 1 &&
            Math.abs(projected.x) <= 1.05 &&
            Math.abs(projected.y) <= 1.05;
        } else {
          bubbleAnchorVisible = false;
        }
      }
      updateBubbleState(bubbleState, bubbleAnchorVisible, now, frameWidth, frameHeight, projected);
    },
    dispose() {
      scene.remove(root);
      label.remove();
      bubbleState.bubble?.remove();
      coat.dispose();
    },
  };
}
