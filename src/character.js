import {
  Color,
  DoubleSide,
  Euler,
  Matrix4,
  MeshStandardMaterial,
  RingGeometry,
  Vector3,
} from 'three';
import {
  getNamedEmoteForEmoji,
  isValidChatReactionEmoji,
  NAMED_EMOTE_EMOJIS,
} from '../shared/chat-reactions.js';
import {
  formatCustomStatus,
  normalizeCustomStatusEmoji,
  normalizeCustomStatusText,
  normalizePresenceStatus,
  resolveEffectivePresence,
} from '../shared/presence.js';
import { normalizeSitDrop, STANDARD_SIT_BODY_DROP } from '../shared/seating.js';
import { applyAtmosphericFogShader } from './atmospheric-fog-shader.js';
import {
  addPiece,
  boneMat,
  boxGeo,
  buildCalaveraRig,
  CALAVERA_ARM_PIVOT,
  CALAVERA_KNEE_PIVOT,
  CALAVERA_LEG_PIVOT,
  cheekMat,
  createInstancedBatcher,
  getCalaveraRigDescriptors,
  headGeo,
  makePieceMatrix,
  projectNameplate,
} from './calavera.js';
import {
  getCharacterPbrTextures,
  getContactShadowResources,
  registerCharacterPbrRebindListener,
} from './character-pbr-textures.js';
import { restoreFocusBeforeHide } from './focus.js';
import { applyFresnelRimShader, FRESNEL_RIM_PRESETS } from './fresnel-rim.js';
import { t } from './i18n-core.js';
import {
  beginNameplateFrame,
  flushNameplateFrame,
  hideNameplate,
  invalidateNameplateSize,
  positionBubble,
  positionReaction,
} from './nameplate.js';
import { syncHostBadge, syncRoleBadge } from './presence.js';
import { applyVoiceDataset, createVoiceIcon, createVoiceIconGroup } from './voice-badge.js';

const ring = new RingGeometry(0.31, 0.343, 32);
const ringTone = applyAtmosphericFogShader(
  new MeshStandardMaterial({
    color: 0xffc378,
    emissive: 0xe19e6e,
    emissiveIntensity: 0.5,
    side: DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  }),
);
// Single shared white coat material tinted per instance via InstancedMesh.setColorAt()
const sharedCoatMat = applyFresnelRimShader(
  applyAtmosphericFogShader(
    new MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.81,
      bumpScale: 0.018,
    }),
  ),
  FRESNEL_RIM_PRESETS.character,
);

function syncCharacterPbrMaterials(textures) {
  const fabricPbr = textures?.fabric ?? null;
  sharedCoatMat.map = fabricPbr?.map ?? null;
  sharedCoatMat.roughnessMap = fabricPbr?.roughnessMap ?? null;
  sharedCoatMat.bumpMap = fabricPbr?.bumpMap ?? null;
  sharedCoatMat.needsUpdate = true;
}

registerCharacterPbrRebindListener(syncCharacterPbrMaterials);

const EMOTE_DURATION = 2.0;
const CHAT_BUBBLE_MS = 5000;
const EMOTE_BUBBLE_MS = 2500;
const BUBBLE_FADE_DURATION = 0.45;
const REACTION_FLOAT_PX = 18;
const REACTION_BUBBLE_GAP_PX = 8;
const REACTION_FALLBACK_BUBBLE_HEIGHT = 38;
const MAX_BUBBLE_CHARS = 80;

export function resolveEmoteReaction(emote) {
  if (typeof emote !== 'string') return null;
  if (Object.hasOwn(NAMED_EMOTE_EMOJIS, emote)) {
    return { badge: NAMED_EMOTE_EMOJIS[emote], namedEmote: emote };
  }
  const namedEmote = getNamedEmoteForEmoji(emote);
  if (namedEmote) {
    return { badge: emote, namedEmote };
  }
  if (isValidChatReactionEmoji(emote)) {
    return { badge: emote, namedEmote: null };
  }
  return null;
}

const DEFAULT_MAX_VISITORS = 24;
const LABEL_DIST_SQ = 30 * 30;
const POS_EPSILON = 1e-4;
const YAW_EPSILON = 1e-4;
const PACE_EPSILON = 0.001;
export const NAMEPLATE_BASE_Y = 1.91;
export const SIT_BODY_DROP = STANDARD_SIT_BODY_DROP;
const THIGH_LENGTH = -CALAVERA_KNEE_PIVOT.y;

export function computeSeatedLegAngles(sitDrop = SIT_BODY_DROP) {
  const drop = normalizeSitDrop(sitDrop, SIT_BODY_DROP);
  const cosAlpha = Math.max(-1, Math.min(1, (THIGH_LENGTH - drop) / THIGH_LENGTH));
  const legPitch = Math.acos(cosAlpha);
  return { legPitch, kneePitch: -legPitch };
}

const DEFAULT_SEATED_LEG_ANGLES = computeSeatedLegAngles(SIT_BODY_DROP);
export const SIT_ARM_PITCH = 0.42;

// Transform slot indices per remote visitor
const SLOT_ROOT = 0;
const SLOT_BODY = 1;
const SLOT_LEG_L = 2;
const SLOT_LEG_R = 3;
const SLOT_ARM_L = 4;
const SLOT_ARM_R = 5;
const SLOT_SHIN_L = 6;
const SLOT_SHIN_R = 7;

const SLOT_BY_NAME = {
  root: SLOT_ROOT,
  body: SLOT_BODY,
  legL: SLOT_LEG_L,
  legR: SLOT_LEG_R,
  armL: SLOT_ARM_L,
  armR: SLOT_ARM_R,
  shinL: SLOT_SHIN_L,
  shinR: SLOT_SHIN_R,
};

function getVisitorAccessoryDescriptors(coatMaterial) {
  const { geo: contactShadowGeo, mat: contactShadowMat } = getContactShadowResources();
  return [
    {
      slot: 'body',
      geo: boxGeo,
      mat: cheekMat,
      position: [0, 1.205, -0.13],
      scale: [0.113, 0.105, 0.087],
    },
    {
      slot: 'body',
      geo: boxGeo,
      mat: boneMat,
      position: [-0.07, 1.427, -0.136],
      scale: [0.065, 0.041, 0.028],
    },
    {
      slot: 'body',
      geo: boxGeo,
      mat: boneMat,
      position: [0.07, 1.427, -0.136],
      scale: [0.065, 0.041, 0.028],
    },
    {
      slot: 'body',
      geo: headGeo,
      mat: coatMaterial,
      position: [0, 1.677, -0.112],
      scale: [0.039, 0.043, 0.024],
    },
    {
      slot: 'root',
      geo: ring,
      mat: ringTone,
      position: [0, 0.027, 0],
      scale: [1, 1, 1],
      rotation: [-Math.PI / 2, 0, 0],
    },
    {
      slot: 'root',
      geo: contactShadowGeo,
      mat: contactShadowMat,
      position: [0, 0.016, 0],
      scale: [1, 1, 1],
      rotation: [-Math.PI / 2, 0, 0],
    },
  ];
}

// Build 24-piece remote visitor descriptor grouped into 12 (geometry, material) buckets
function buildVisitorPieces(registerBucket) {
  const descriptors = [
    ...getCalaveraRigDescriptors(sharedCoatMat),
    ...getVisitorAccessoryDescriptors(sharedCoatMat),
  ];
  return descriptors.map(({ slot, geo, mat, position, scale, rotation }) => {
    const [x, y, z] = position;
    const [sx, sy, sz] = scale;
    const [rx, ry, rz] = rotation ?? [0, 0, 0];
    return {
      bucketIndex: registerBucket(geo, mat),
      slot: SLOT_BY_NAME[slot],
      localMatrix: makePieceMatrix(x, y, z, sx, sy, sz, rx, ry, rz),
    };
  });
}

function presenceTagText(effective) {
  if (effective === 'busy') return `· ${t('presence.busy')}`;
  if (effective === 'away') return `· ${t('presence.away')}`;
  if (effective === 'afk') return `· ${t('presence.afk')}`;
  return '';
}

function syncLabelSpan(el, text, setTitle = false) {
  if (!el) return false;
  let changed = false;
  if (el.textContent !== text) {
    el.textContent = text;
    changed = true;
  }
  if (setTitle && el.title !== text) el.title = text;
  const hidden = !text;
  if (el.hidden !== hidden) {
    el.hidden = hidden;
    changed = true;
  }
  return changed;
}

export function applyPresenceDataset(
  label,
  { status = 'active', afk = false, statusText = '', statusEmoji = '' } = {},
) {
  if (!label.dataset) return;
  const nextStatus = normalizePresenceStatus(status);
  const nextAfk = Boolean(afk);
  const nextEffective = resolveEffectivePresence(nextStatus, nextAfk);
  const nextTagText = presenceTagText(nextEffective);
  const nextCustomText = formatCustomStatus(statusEmoji, statusText);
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
  if ((label.dataset.customStatus ?? '') !== nextCustomText) {
    if (nextCustomText) label.dataset.customStatus = nextCustomText;
    else delete label.dataset.customStatus;
    changed = true;
  }
  if (syncLabelSpan(label.querySelector?.('.avatar-presence-tag'), nextTagText)) {
    changed = true;
  }
  if (syncLabelSpan(label.querySelector?.('.avatar-custom-status'), nextCustomText, true)) {
    changed = true;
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

function applyHandRaisedDataset(label, handRaised = false) {
  if (!label.dataset) return;
  const active = Boolean(handRaised);
  const nextVal = String(active);
  const badge = label.querySelector?.('.avatar-hand-badge');
  if (badge) {
    badge.hidden = !active;
    badge.title = active ? t('emote.handRaisedTag') : '';
  }
  if (label.dataset.handRaised !== nextVal) {
    label.dataset.handRaised = nextVal;
    invalidateNameplateSize(label);
  }
}

function refreshHandRaisedBadgeLocale(label) {
  const badge = label.querySelector?.('.avatar-hand-badge');
  if (badge && label.dataset?.handRaised === 'true') {
    badge.title = t('emote.handRaisedTag');
    invalidateNameplateSize(label);
  }
}

function applyHostDataset(label, isHost = false) {
  if (!label.dataset) return;
  const active = Boolean(isHost);
  const nextVal = String(active);
  const badge = label.querySelector?.('.avatar-host-badge');
  if (badge) {
    syncHostBadge(badge, active, t('roster.hostBadge'), t('roster.hostBadgeAria'));
  }
  if (label.dataset.host !== nextVal) {
    label.dataset.host = nextVal;
    invalidateNameplateSize(label);
  }
}

function refreshHostBadgeLocale(label) {
  const badge = label.querySelector?.('.avatar-host-badge');
  if (badge && label.dataset?.host === 'true') {
    syncHostBadge(badge, true, t('roster.hostBadge'), t('roster.hostBadgeAria'));
    invalidateNameplateSize(label);
  }
}

function applyCoHostDataset(label, isCoHost = false) {
  if (!label.dataset) return;
  const active = Boolean(isCoHost);
  const nextVal = String(active);
  const badge = label.querySelector?.('.avatar-cohost-badge');
  if (badge) {
    syncRoleBadge(
      badge,
      active,
      t('roster.coHostBadge'),
      t('roster.coHostBadgeAria'),
      'cohost-badge-text',
    );
  }
  if (label.dataset.cohost !== nextVal) {
    label.dataset.cohost = nextVal;
    invalidateNameplateSize(label);
  }
}

function refreshCoHostBadgeLocale(label) {
  const badge = label.querySelector?.('.avatar-cohost-badge');
  if (badge && label.dataset?.cohost === 'true') {
    syncRoleBadge(
      badge,
      true,
      t('roster.coHostBadge'),
      t('roster.coHostBadgeAria'),
      'cohost-badge-text',
    );
    invalidateNameplateSize(label);
  }
}

function createNameplateLabel(names, player, { interactive = false } = {}) {
  const label = document.createElement(interactive ? 'button' : 'span');
  if (interactive) {
    label.type = 'button';
    label.setAttribute?.('aria-haspopup', 'dialog');
    label.setAttribute?.('aria-expanded', 'false');
    label.setAttribute?.('aria-label', t('visitorCard.openNameplateAria', { name: player.name }));
  } else {
    label.setAttribute?.('aria-hidden', 'true');
  }
  label.className = 'avatar-name';
  if (label.dataset) {
    label.dataset.visitorId = player.id;
    if (interactive) label.dataset.interactive = 'true';
  }
  label.style.setProperty('--avatar-color', player.color);
  if (typeof label.append === 'function' && typeof document.createElementNS === 'function') {
    const presenceDot = document.createElement('span');
    presenceDot.className = 'avatar-presence-dot';
    presenceDot.setAttribute('aria-hidden', 'true');
    const nameText = document.createElement('span');
    nameText.className = 'avatar-name-text';
    nameText.textContent = player.name;
    const hostBadge = document.createElement('span');
    hostBadge.className = 'avatar-host-badge';
    syncHostBadge(
      hostBadge,
      Boolean(player.isHost),
      t('roster.hostBadge'),
      t('roster.hostBadgeAria'),
    );
    const coHostBadge = document.createElement('span');
    coHostBadge.className = 'avatar-cohost-badge';
    syncRoleBadge(
      coHostBadge,
      Boolean(player.isCoHost),
      t('roster.coHostBadge'),
      t('roster.coHostBadgeAria'),
      'cohost-badge-text',
    );
    const presenceTag = document.createElement('span');
    presenceTag.className = 'avatar-presence-tag';
    presenceTag.hidden = true;
    const customStatus = document.createElement('span');
    customStatus.className = 'avatar-custom-status';
    customStatus.hidden = true;
    const quietBadge = document.createElement('span');
    quietBadge.className = 'avatar-quiet-badge';
    quietBadge.hidden = !player.quietMode;
    const quietText = document.createElement('span');
    quietText.className = 'avatar-quiet-badge-text';
    quietText.textContent = player.quietMode ? t('hud.quietBadge') : '';
    quietBadge.append(createVoiceIcon('icon-quiet', 'quiet-icon'), quietText);
    const handBadge = document.createElement('span');
    handBadge.className = 'avatar-hand-badge';
    handBadge.setAttribute('aria-hidden', 'true');
    handBadge.hidden = !player.handRaised;
    handBadge.append(createVoiceIcon('icon-hand', 'hand-icon'));
    label.append(
      presenceDot,
      nameText,
      hostBadge,
      coHostBadge,
      presenceTag,
      customStatus,
      quietBadge,
      handBadge,
      ...createVoiceIconGroup(),
    );
  } else {
    label.textContent = player.name;
  }
  applyVoiceDataset(label, player);
  applyPresenceDataset(label, player);
  applyQuietDataset(label, player.quietMode);
  applyHandRaisedDataset(label, player.handRaised);
  applyHostDataset(label, player.isHost);
  applyCoHostDataset(label, player.isCoHost);
  label.hidden = true;
  names.append(label);
  return label;
}

function quantizeOpacity(remaining) {
  const ratio = Math.min(1, Math.max(0, remaining / BUBBLE_FADE_DURATION));
  return String(Math.round(ratio * 100) / 100);
}

function updateBubbleState(
  state,
  labelVisible,
  now,
  frameWidth,
  frameHeight,
  projected,
  anchorLabel = null,
) {
  const bubble = state.bubble;
  if (!bubble) return;

  if (state.bubbleEndsAt > 0) {
    const remaining = (state.bubbleEndsAt - now) / 1000;
    if (remaining <= 0) {
      state.bubbleEndsAt = 0;
      if (!state.bubbleHidden) {
        state.bubbleHidden = true;
        hideNameplate(bubble);
      }
      if (bubble.textContent !== '') bubble.textContent = '';
      invalidateNameplateSize(bubble);
      return;
    }

    if (!labelVisible) {
      if (!state.bubbleHidden) {
        state.bubbleHidden = true;
        hideNameplate(bubble);
      }
      return;
    }

    state.bubbleHidden = false;
    const nextOpacity = quantizeOpacity(remaining);
    state.bubbleOpacity = nextOpacity;
    positionBubble(bubble, projected, nextOpacity, frameWidth, frameHeight, {
      anchorLabel,
    });
  } else if (!state.bubbleHidden) {
    state.bubbleHidden = true;
    hideNameplate(bubble);
  }
}

function createBubbleDisplay(state, names, color, text, kind = 'chat') {
  const clean = typeof text === 'string' ? text.trim() : '';
  if (!clean) return;
  if (!state.bubble) {
    const el = document.createElement('div');
    el.className = 'avatar-bubble';
    el.setAttribute?.('aria-hidden', 'true');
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
  invalidateNameplateSize(state.bubble);
  state.bubbleEndsAt = performance.now() + (kind === 'emote' ? EMOTE_BUBBLE_MS : CHAT_BUBBLE_MS);
  if (state.bubbleOpacity !== '1') {
    state.bubbleOpacity = '1';
    state.bubble.style.opacity = '1';
  }
}

function updateReactionState(
  state,
  labelVisible,
  now,
  frameWidth,
  frameHeight,
  projected,
  reducedMotion = false,
  anchorLabel = null,
) {
  const reaction = state.reaction;
  if (!reaction) return;

  if (state.reactionEndsAt > 0) {
    const remaining = (state.reactionEndsAt - now) / 1000;
    if (remaining <= 0) {
      state.reactionEndsAt = 0;
      if (!state.reactionHidden) {
        state.reactionHidden = true;
        hideNameplate(reaction);
      }
      if (reaction.textContent !== '') reaction.textContent = '';
      return;
    }

    if (!labelVisible) {
      if (!state.reactionHidden) {
        state.reactionHidden = true;
        hideNameplate(reaction);
      }
      return;
    }

    state.reactionHidden = false;
    const chatBubble =
      state.bubble && state.bubbleEndsAt > 0 && !state.bubbleHidden ? state.bubble : null;
    let floatOffset = 0;
    if (!reducedMotion) {
      const progress = Math.min(1, Math.max(0, (now - state.reactionStartedAt) / EMOTE_BUBBLE_MS));
      const eased = 1 - (1 - progress) * (1 - progress);
      floatOffset = Math.round(eased * REACTION_FLOAT_PX);
    }
    const nextOpacity = quantizeOpacity(remaining);
    positionReaction(reaction, projected, nextOpacity, frameWidth, frameHeight, {
      anchorLabel,
      bubble: chatBubble,
      bubbleGap: REACTION_BUBBLE_GAP_PX,
      fallbackBubbleHeight: REACTION_FALLBACK_BUBBLE_HEIGHT,
      floatOffset,
    });
  } else if (!state.reactionHidden) {
    state.reactionHidden = true;
    hideNameplate(reaction);
  }
}

function createReactionDisplay(state, names, color, badge) {
  const clean = typeof badge === 'string' ? badge.trim() : '';
  if (!clean) return;
  if (!state.reaction) {
    const el = document.createElement('div');
    el.className = 'avatar-reaction';
    el.setAttribute?.('aria-hidden', 'true');
    el.style.setProperty('--avatar-color', color);
    el.hidden = true;
    names.append(el);
    state.reaction = el;
    state.reactionHidden = true;
  }
  const now = performance.now();
  if (state.reaction.textContent !== clean) {
    state.reaction.textContent = clean;
    invalidateNameplateSize(state.reaction);
  }
  state.reaction.dataset.kind = 'emote';
  state.reactionStartedAt = now;
  state.reactionEndsAt = now + EMOTE_BUBBLE_MS;
  if (state.reaction.style.opacity !== '1') {
    state.reaction.style.opacity = '1';
  }
}

function createEmoteScratch() {
  return { elapsed: 0, env: 0, reducedMotion: false };
}

function createPoseScratch() {
  return {
    bodyY: 0,
    emoteBounce: 0,
    bodyTilt: 0,
    legX: [0, 0],
    kneeX: [0, 0],
    armX: [0, 0],
    armZ: [0, 0],
  };
}

function snapAvatarMotion(state) {
  state.x = state.targetX;
  state.y = state.targetY;
  state.z = state.targetZ;
  state.rotY = -state.targetAngle;
  state.sitBlend = state.sitting ? 1 : 0;
  state.pace = 0;
  state.stride = 0;
}

export function stepAvatarMotion(
  state,
  dt,
  now,
  follow,
  turnFollow,
  paceFollow,
  sitFollow,
  reducedMotion,
  outEmote,
) {
  const dx = state.targetX - state.x;
  const dy = state.targetY - state.y;
  const dz = state.targetZ - state.z;
  const da = -state.targetAngle - state.rotY;
  const shortestDa = Math.atan2(Math.sin(da), Math.cos(da));
  if (Math.abs(shortestDa * (1 - turnFollow)) < YAW_EPSILON) {
    state.rotY = -state.targetAngle;
  } else {
    state.rotY += shortestDa * turnFollow;
  }
  state.x += dx * follow;
  state.y += dy * follow;
  state.z += dz * follow;
  if (Math.abs(state.targetX - state.x) < POS_EPSILON) state.x = state.targetX;
  if (Math.abs(state.targetY - state.y) < POS_EPSILON) state.y = state.targetY;
  if (Math.abs(state.targetZ - state.z) < POS_EPSILON) state.z = state.targetZ;
  const speed = dt ? (Math.hypot(dx, dz) * follow) / dt : 0;
  const moving = state.riding ? 0 : Math.min(1, speed / 2.8);
  state.pace += (moving - state.pace) * paceFollow;
  if (Math.abs(moving - state.pace) < PACE_EPSILON) {
    state.pace = moving < PACE_EPSILON ? 0 : moving;
  }
  state.stride += dt * (8 + moving * 2.5);

  const targetSit = state.sitting ? 1 : 0;
  if (reducedMotion || sitFollow >= 1) {
    state.sitBlend = targetSit;
  } else {
    state.sitBlend += (targetSit - state.sitBlend) * sitFollow;
    if (Math.abs(targetSit - state.sitBlend) < 0.001) {
      state.sitBlend = targetSit;
    }
  }

  if (
    state.activeEmote === 'dance' &&
    (state.pace > PACE_EPSILON ||
      (state.danceSitting !== undefined && Boolean(state.sitting) !== state.danceSitting))
  ) {
    state.activeEmote = null;
    state.danceSitting = undefined;
  }

  let emoteEnv = 0;
  let emoteElapsed = 0;
  if (state.activeEmote === 'dance') {
    if (state.danceSitting === undefined) {
      state.danceSitting = Boolean(state.sitting);
    }
    emoteElapsed = Math.max(0, (now - state.emoteStartAt) / 1000);
    emoteEnv = Math.min(1, emoteElapsed / 0.18);
  } else if (state.activeEmote) {
    emoteElapsed = (now - state.emoteStartAt) / 1000;
    if (emoteElapsed >= EMOTE_DURATION) {
      state.activeEmote = null;
      emoteElapsed = 0;
    } else {
      emoteEnv = Math.min(1, emoteElapsed / 0.18, (EMOTE_DURATION - emoteElapsed) / 0.25);
    }
  }
  outEmote.elapsed = emoteElapsed;
  outEmote.env = emoteEnv;
  outEmote.reducedMotion = Boolean(reducedMotion);
}

export function computeAvatarPose(state, emoteScratch, outPose) {
  const { activeEmote, stride, pace } = state;
  const sitBlend = Math.min(1, Math.max(0, state.sitBlend ?? 0));
  const effectiveDrop = Number.isFinite(state.sitDrop)
    ? normalizeSitDrop(state.sitDrop, SIT_BODY_DROP)
    : SIT_BODY_DROP;
  const { legPitch: seatedLegPitch, kneePitch: seatedKneePitch } =
    effectiveDrop === SIT_BODY_DROP
      ? DEFAULT_SEATED_LEG_ANGLES
      : computeSeatedLegAngles(effectiveDrop);
  const walkWeight = 1 - sitBlend;
  const emoteElapsed = emoteScratch.elapsed;
  const emoteEnv = emoteScratch.env;
  const reducedMotion = Boolean(emoteScratch.reducedMotion);

  let bodyBounce = 0;
  let bodyTilt = 0;
  if (activeEmote === 'wave') {
    bodyTilt = Math.sin(emoteElapsed * 6) * 0.06 * emoteEnv;
  } else if (activeEmote === 'cheer') {
    bodyBounce = Math.abs(Math.sin(emoteElapsed * 7.5)) * 0.24 * emoteEnv;
  } else if (activeEmote === 'heart') {
    bodyBounce = Math.abs(Math.sin(emoteElapsed * 5.5)) * 0.08 * emoteEnv;
  } else if (activeEmote === 'dance') {
    if (reducedMotion) {
      bodyBounce = Math.abs(Math.sin(emoteElapsed * 3.2)) * 0.03 * emoteEnv;
      bodyTilt = Math.sin(emoteElapsed * 2.2) * 0.04 * emoteEnv;
    } else {
      bodyBounce = Math.abs(Math.sin(emoteElapsed * 6.4)) * 0.14 * emoteEnv;
      bodyTilt = Math.sin(emoteElapsed * 3.2) * 0.12 * emoteEnv;
    }
  } else if (activeEmote === 'confetti') {
    bodyBounce = Math.abs(Math.sin(emoteElapsed * 7.0)) * (reducedMotion ? 0.04 : 0.18) * emoteEnv;
  }

  const emoteBounce = bodyBounce * (1 - 0.5 * sitBlend);
  outPose.emoteBounce = emoteBounce;
  outPose.bodyY =
    Math.abs(Math.sin(stride)) * pace * 0.029 * walkWeight - effectiveDrop * sitBlend + emoteBounce;
  outPose.bodyTilt = bodyTilt;

  const sinStride = Math.sin(stride);
  for (let li = 0; li < 2; li++) {
    const side = li === 0 ? -1 : 1;
    const swing = sinStride * pace * side;
    let legX = swing * 0.58 * walkWeight + seatedLegPitch * sitBlend;
    if (activeEmote === 'dance' && !reducedMotion && walkWeight > 0) {
      const dancePhase = emoteElapsed * 6.4 + (side < 0 ? 0 : Math.PI);
      legX += Math.sin(dancePhase) * 0.14 * emoteEnv * walkWeight;
    }
    outPose.legX[li] = legX;
    if (outPose.kneeX) {
      outPose.kneeX[li] = sitBlend > 0 ? seatedKneePitch * sitBlend : 0;
    }
    const restArmX = -swing * 0.43 * walkWeight + SIT_ARM_PITCH * sitBlend;
    const baseArmZ = side * 0.12;
    let armX = restArmX;
    let armZ = baseArmZ;

    if (activeEmote === 'wave' && side === 1) {
      const targetX = 2.55;
      const targetZ = 0.35 + Math.sin(emoteElapsed * 12) * 0.42;
      armX = restArmX + (targetX - restArmX) * emoteEnv;
      armZ = baseArmZ + (targetZ - baseArmZ) * emoteEnv;
    } else if (activeEmote === 'clap') {
      const targetX = 1.55;
      const targetZ = side * (0.08 + Math.abs(Math.sin(emoteElapsed * 9)) * 0.28);
      armX = restArmX + (targetX - restArmX) * emoteEnv;
      armZ = baseArmZ + (targetZ - baseArmZ) * emoteEnv;
    } else if (activeEmote === 'cheer') {
      const targetX = 2.75;
      const targetZ = side * (0.42 + Math.sin(emoteElapsed * 10) * 0.16);
      armX = restArmX + (targetX - restArmX) * emoteEnv;
      armZ = baseArmZ + (targetZ - baseArmZ) * emoteEnv;
    } else if (activeEmote === 'heart') {
      const targetX = 2.45;
      const targetZ = side * (0.18 + Math.sin(emoteElapsed * 5.5) * 0.08);
      armX = restArmX + (targetX - restArmX) * emoteEnv;
      armZ = baseArmZ + (targetZ - baseArmZ) * emoteEnv;
    } else if (activeEmote === 'dance') {
      if (reducedMotion) {
        const targetX = 0.75 + Math.sin(emoteElapsed * 2.2 + side * 0.8) * 0.18;
        const targetZ = side * (0.28 + Math.sin(emoteElapsed * 2.2) * 0.08);
        armX = restArmX + (targetX - restArmX) * emoteEnv;
        armZ = baseArmZ + (targetZ - baseArmZ) * emoteEnv;
      } else {
        const dancePhase = emoteElapsed * 6.4 + (side < 0 ? 0 : Math.PI);
        const targetX = 1.65 + Math.sin(dancePhase) * 0.85;
        const targetZ = side * (0.48 + Math.cos(dancePhase) * 0.28);
        armX = restArmX + (targetX - restArmX) * emoteEnv;
        armZ = baseArmZ + (targetZ - baseArmZ) * emoteEnv;
      }
    } else if (activeEmote === 'confetti') {
      const targetX = 2.65;
      const targetZ = side * (0.52 + Math.sin(emoteElapsed * 9) * (reducedMotion ? 0.05 : 0.14));
      armX = restArmX + (targetX - restArmX) * emoteEnv;
      armZ = baseArmZ + (targetZ - baseArmZ) * emoteEnv;
    } else if (!activeEmote && state.handRaised && side === 1) {
      armX = 2.65;
      armZ = 0.22;
    }

    outPose.armX[li] = armX;
    outPose.armZ[li] = armZ;
  }
}

export function createCharacterSystem(scene, names, options = {}) {
  const onFocusFallback =
    typeof options.focusFallback === 'function' ? options.focusFallback : null;
  const actors = new Map();
  let localActor = null;
  let localGhostRig = null;
  const batcher = createInstancedBatcher(scene, { colorMaterial: sharedCoatMat });
  const avatarPieces = buildVisitorPieces((geo, mat) => batcher.registerBucket(geo, mat));
  batcher.allocate(Math.max(1, options.initialCapacity ?? DEFAULT_MAX_VISITORS));

  function ensureBatchCapacity() {
    batcher.ensureCapacity(actors.size + (localActor ? 1 : 0));
  }

  function restoreLabelFocus(label) {
    if (!onFocusFallback || !label) return;
    const doc = label.ownerDocument ?? (typeof document !== 'undefined' ? document : null);
    const active = doc?.activeElement ?? null;
    if (!active) return;
    if (active !== label && !(typeof label.contains === 'function' && label.contains(active))) {
      return;
    }
    restoreFocusBeforeHide(label, { doc, fallback: onFocusFallback });
  }
  const nameplateFocusHandler = onFocusFallback ? restoreLabelFocus : null;

  // Reusable scratch objects (zero per-frame heap allocations inside animate)
  const projected = new Vector3();
  const tmpLocalMat = new Matrix4();
  const tmpEuler = new Euler(0, 0, 0, 'XYZ');
  const emoteScratch = createEmoteScratch();
  const poseScratch = createPoseScratch();
  const slotMats = [
    new Matrix4(), // SLOT_ROOT
    new Matrix4(), // SLOT_BODY
    new Matrix4(), // SLOT_LEG_L
    new Matrix4(), // SLOT_LEG_R
    new Matrix4(), // SLOT_ARM_L
    new Matrix4(), // SLOT_ARM_R
    new Matrix4(), // SLOT_SHIN_L
    new Matrix4(), // SLOT_SHIN_R
  ];

  function createActorRecord(player, { interactive }) {
    const label = createNameplateLabel(names, player, { interactive });
    const isSitting = Boolean(player.sitting);
    return {
      id: player.id,
      name: player.name,
      color: player.color,
      coatColor: new Color(player.color),
      label,
      bubble: null,
      bubbleHidden: true,
      bubbleX: NaN,
      bubbleY: NaN,
      bubbleOpacity: '',
      bubbleEndsAt: 0,
      reaction: null,
      reactionHidden: true,
      reactionStartedAt: 0,
      reactionEndsAt: 0,
      x: player.x,
      y: player.floor,
      z: -player.north,
      rotY: -player.angle,
      targetX: player.x,
      targetY: player.floor,
      targetZ: -player.north,
      targetAngle: player.angle,
      sitting: isSitting,
      riding: Boolean(player.riding),
      sitBlend: isSitting ? 1 : 0,
      sitDrop: normalizeSitDrop(player.sitDrop, SIT_BODY_DROP),
      stride: 0,
      pace: 0,
      status: normalizePresenceStatus(player.status),
      afk: Boolean(player.afk),
      statusText: normalizeCustomStatusText(player.statusText),
      statusEmoji: normalizeCustomStatusEmoji(player.statusEmoji),
      handRaised: Boolean(player.handRaised),
      activeEmote: player.dancing ? 'dance' : null,
      emoteStartAt: player.dancing ? performance.now() : 0,
      danceSitting: player.dancing ? isSitting : undefined,
      packedIndex: -1,
      packedGeneration: -1,
      packedX: NaN,
      packedY: NaN,
      packedZ: NaN,
      packedRotY: NaN,
      packedSitBlend: NaN,
      packedSitDrop: NaN,
      packedHandRaised: false,
      packedPace: NaN,
      packedEmote: null,
    };
  }

  function applyActorPresence(actor, state) {
    actor.status = normalizePresenceStatus(state?.status ?? actor.status);
    actor.afk = Boolean(state?.afk ?? actor.afk);
    if (state?.statusText !== undefined) {
      actor.statusText = normalizeCustomStatusText(state.statusText);
    }
    if (state?.statusEmoji !== undefined) {
      actor.statusEmoji = normalizeCustomStatusEmoji(state.statusEmoji);
    }
    applyPresenceDataset(actor.label, actor);
  }

  function ensureLocalGhostRig(coatColor) {
    if (localGhostRig) {
      if (coatColor) localGhostRig.coat.color.copy(coatColor);
      return localGhostRig;
    }
    const ghostCoat = new MeshStandardMaterial({
      color: coatColor ? coatColor.clone() : 0x5eead4,
      emissive: 0x2dd4bf,
      emissiveIntensity: 0.35,
      roughness: 0.72,
      transparent: true,
      opacity: 0.42,
      depthWrite: false,
    });
    const ghostPartMat = new MeshStandardMaterial({
      color: 0xb8fff5,
      emissive: 0x2dd4bf,
      emissiveIntensity: 0.25,
      roughness: 0.68,
      transparent: true,
      opacity: 0.46,
      depthWrite: false,
    });
    const { root, body, limbs } = buildCalaveraRig(ghostCoat);
    root.traverse((obj) => {
      if (obj.isMesh && obj.material !== ghostCoat) {
        obj.material = ghostPartMat;
      }
    });
    root.visible = false;
    scene.add(root);
    localGhostRig = { root, body, limbs, coat: ghostCoat, partMat: ghostPartMat };
    return localGhostRig;
  }

  function disposeLocalGhostRig() {
    if (!localGhostRig) return;
    scene.remove(localGhostRig.root);
    localGhostRig.coat.dispose();
    localGhostRig.partMat.dispose();
    localGhostRig = null;
  }

  function disposeLocalActor() {
    disposeLocalGhostRig();
    if (!localActor) return;
    restoreLabelFocus(localActor.label);
    localActor.label.remove();
    localActor.bubble?.remove();
    localActor.reaction?.remove();
    localActor = null;
  }

  function createLocalAvatar(player) {
    disposeLocalActor();
    const actor = createActorRecord(player, { interactive: false });
    actor.meshVisible = true;
    actor.nameplateEnabled = true;
    actor.ghostMode = false;
    localActor = actor;
    ensureBatchCapacity();

    return {
      update({ x, north, floor, angle: heading, sitting, sitDrop, riding }) {
        actor.targetX = x;
        actor.targetY = floor;
        actor.targetZ = -north;
        actor.targetAngle = heading;
        actor.sitting = Boolean(sitting);
        actor.riding = Boolean(riding);
        if (actor.sitting) {
          actor.sitDrop = normalizeSitDrop(sitDrop, SIT_BODY_DROP);
        }
      },
      snap({ x, north, floor, angle: heading, sitting, sitDrop, riding }) {
        if (Number.isFinite(x)) actor.targetX = x;
        if (Number.isFinite(floor)) actor.targetY = floor;
        if (Number.isFinite(north)) actor.targetZ = -north;
        if (Number.isFinite(heading)) actor.targetAngle = heading;
        if (sitting !== undefined) actor.sitting = Boolean(sitting);
        if (riding !== undefined) actor.riding = Boolean(riding);
        if (actor.sitting) {
          actor.sitDrop = normalizeSitDrop(sitDrop, SIT_BODY_DROP);
        }
        snapAvatarMotion(actor);
        actor.packedIndex = -1;
      },
      setVisible(visible, { showNameplate = true } = {}) {
        const wasVisible = actor.meshVisible;
        actor.meshVisible = Boolean(visible);
        actor.nameplateEnabled = Boolean(showNameplate);
        if (!actor.meshVisible) {
          actor.packedIndex = -1;
          if (localGhostRig) localGhostRig.root.visible = false;
          hideNameplate(actor.label, nameplateFocusHandler);
          if (actor.bubble && !actor.bubbleHidden) {
            actor.bubbleHidden = true;
            actor.bubble.hidden = true;
          }
          if (actor.reaction && !actor.reactionHidden) {
            actor.reactionHidden = true;
            actor.reaction.hidden = true;
          }
          return;
        }
        if (!actor.nameplateEnabled) {
          hideNameplate(actor.label, nameplateFocusHandler);
        }
        if (!wasVisible) {
          snapAvatarMotion(actor);
          actor.packedIndex = -1;
        }
      },
      setVoice(state) {
        applyVoiceDataset(actor.label, state);
      },
      setPresence(state) {
        applyActorPresence(actor, state);
      },
      setQuietMode(enabled) {
        applyQuietDataset(actor.label, enabled);
      },
      setGhostMode(enabled) {
        const next = Boolean(enabled);
        if (actor.ghostMode === next) return;
        actor.ghostMode = next;
        actor.packedIndex = -1;
        if (next) {
          ensureLocalGhostRig(actor.coatColor);
        } else if (localGhostRig) {
          localGhostRig.root.visible = false;
        }
      },
      setHandRaised(raised) {
        actor.handRaised = Boolean(raised);
        applyHandRaisedDataset(actor.label, actor.handRaised);
      },
      setHost(isHost) {
        applyHostDataset(actor.label, isHost);
      },
      setCoHost(isCoHost) {
        applyCoHostDataset(actor.label, isCoHost);
      },
      refreshLocale() {
        applyPresenceDataset(actor.label, actor);
        refreshQuietBadgeLocale(actor.label);
        refreshHandRaisedBadgeLocale(actor.label);
        refreshHostBadgeLocale(actor.label);
        refreshCoHostBadgeLocale(actor.label);
      },
      showBubble(text, kind = 'chat') {
        createBubbleDisplay(actor, names, actor.color, text, kind);
      },
      triggerEmote(emote, options = null) {
        if (emote === 'dance' && options?.active === false) {
          if (actor.activeEmote === 'dance') {
            actor.activeEmote = null;
            actor.danceSitting = undefined;
          }
          return;
        }
        const resolved = resolveEmoteReaction(emote);
        if (!resolved) return;
        if (resolved.namedEmote) {
          actor.activeEmote = resolved.namedEmote;
          actor.emoteStartAt = performance.now();
          actor.danceSitting = resolved.namedEmote === 'dance' ? Boolean(actor.sitting) : undefined;
        }
        createReactionDisplay(actor, names, actor.color, resolved.badge);
      },
      animate() {},
      dispose() {
        if (localActor === actor) {
          disposeLocalActor();
        }
      },
    };
  }

  function add(player) {
    if (actors.has(player.id)) {
      remove(player.id);
    }

    const actor = createActorRecord(player, { interactive: true });
    actors.set(player.id, actor);
    ensureBatchCapacity();
    return actor;
  }

  function update(player) {
    const actor = actors.get(player.id);
    if (!actor) return;
    actor.targetX = player.x;
    actor.targetY = player.floor;
    actor.targetZ = -player.north;
    actor.targetAngle = player.angle;
    actor.sitting = Boolean(player.sitting);
    if (actor.sitting) {
      actor.sitDrop = normalizeSitDrop(player.sitDrop, SIT_BODY_DROP);
    }
  }

  function setVoice(id, state) {
    const actor = actors.get(id);
    if (!actor) return;
    applyVoiceDataset(actor.label, state);
  }

  function setPresence(id, state) {
    const actor = actors.get(id);
    if (!actor) return;
    applyActorPresence(actor, state);
  }

  function setQuietMode(id, enabled) {
    const actor = actors.get(id);
    if (!actor) return;
    applyQuietDataset(actor.label, enabled);
  }

  function setHandRaised(id, raised) {
    const actor = actors.get(id);
    if (!actor) return;
    actor.handRaised = Boolean(raised);
    applyHandRaisedDataset(actor.label, actor.handRaised);
  }

  function setHost(id, isHost) {
    const actor = actors.get(id);
    if (!actor) return;
    applyHostDataset(actor.label, isHost);
  }

  function setCoHost(id, isCoHost) {
    const actor = actors.get(id);
    if (!actor) return;
    applyCoHostDataset(actor.label, isCoHost);
  }

  function clearBubble(id) {
    const actor = actors.get(id);
    if (!actor) return;
    actor.bubbleEndsAt = 0;
    actor.reactionEndsAt = 0;
    actor.activeEmote = null;
    if (actor.bubble) {
      actor.bubbleHidden = true;
      actor.bubble.hidden = true;
      actor.bubble.textContent = '';
      invalidateNameplateSize(actor.bubble);
    }
    if (actor.reaction) {
      actor.reactionHidden = true;
      actor.reaction.hidden = true;
      actor.reaction.textContent = '';
    }
  }

  function refreshLocale() {
    for (const actor of actors.values()) {
      actor.label.setAttribute?.(
        'aria-label',
        t('visitorCard.openNameplateAria', { name: actor.name }),
      );
      applyPresenceDataset(actor.label, actor);
      refreshQuietBadgeLocale(actor.label);
      refreshHandRaisedBadgeLocale(actor.label);
      refreshHostBadgeLocale(actor.label);
      refreshCoHostBadgeLocale(actor.label);
    }
  }

  function setNameplateExpanded(activeId = null) {
    for (const actor of actors.values()) {
      const expanded = activeId !== null && actor.id === activeId;
      actor.label.setAttribute?.('aria-expanded', String(expanded));
    }
  }

  function showBubble(id, text, kind = 'chat') {
    const actor = actors.get(id);
    if (!actor) return;
    createBubbleDisplay(actor, names, actor.color, text, kind);
  }

  function triggerEmote(id, emote, options = null) {
    const actor = actors.get(id);
    if (!actor) return;
    if (emote === 'dance' && options?.active === false) {
      if (actor.activeEmote === 'dance') {
        actor.activeEmote = null;
        actor.danceSitting = undefined;
      }
      return;
    }
    const resolved = resolveEmoteReaction(emote);
    if (!resolved) return;
    if (resolved.namedEmote) {
      actor.activeEmote = resolved.namedEmote;
      actor.emoteStartAt = performance.now();
      actor.danceSitting = resolved.namedEmote === 'dance' ? Boolean(actor.sitting) : undefined;
    }
    createReactionDisplay(actor, names, actor.color, resolved.badge);
  }

  function remove(id) {
    const actor = actors.get(id);
    if (!actor) return;
    restoreLabelFocus(actor.label);
    actor.label.remove();
    actor.bubble?.remove();
    actor.reaction?.remove();
    actors.delete(id);
  }

  function clear() {
    for (const actor of actors.values()) {
      restoreLabelFocus(actor.label);
      actor.label.remove();
      actor.bubble?.remove();
      actor.reaction?.remove();
    }
    actors.clear();
    disposeLocalActor();
    batcher.hideAll();
  }

  function animate(camera, frameWidth, frameHeight, dt, reducedMotion = false) {
    const hasVisibleLocal = Boolean(localActor?.meshVisible);
    if (!hasVisibleLocal && localGhostRig) {
      localGhostRig.root.visible = false;
    }
    if (actors.size === 0 && !hasVisibleLocal) {
      batcher.hideAll();
      return;
    }

    batcher.beginFrame(camera);
    beginNameplateFrame();

    try {
      const now = performance.now();
      const follow = 1 - Math.exp(-dt * 17);
      const turnFollow = 1 - Math.exp(-dt * 16);
      const paceFollow = 1 - Math.exp(-dt * 13);
      const sitFollow = 1 - Math.exp(-dt * 10);
      const generation = batcher.generation;
      let visibleIndex = 0;

      const animateActor = (actor, isLocal) => {
        // Always interpolate position, heading, pace, stride, sitting blend, and emote decay even when culled
        stepAvatarMotion(
          actor,
          dt,
          now,
          isLocal ? 1 : follow,
          isLocal ? 1 : turnFollow,
          paceFollow,
          sitFollow,
          reducedMotion,
          emoteScratch,
        );

        // Squared-distance (180m) + frustum culling
        if (!batcher.isVisible(actor.x, actor.y, actor.z)) {
          actor.packedIndex = -1;
          if (isLocal && localGhostRig) localGhostRig.root.visible = false;
          hideNameplate(actor.label, nameplateFocusHandler);
          updateBubbleState(actor, false, now, frameWidth, frameHeight, projected);
          updateReactionState(actor, false, now, frameWidth, frameHeight, projected, reducedMotion);
          return;
        }

        let canSkipPack = false;
        if (isLocal && actor.ghostMode) {
          actor.packedIndex = -1;
          computeAvatarPose(actor, emoteScratch, poseScratch);
          const ghostRig = ensureLocalGhostRig(actor.coatColor);
          ghostRig.root.position.set(actor.x, actor.y, actor.z);
          ghostRig.root.rotation.y = actor.rotY;
          ghostRig.body.position.y = poseScratch.bodyY;
          ghostRig.body.rotation.z = poseScratch.bodyTilt;
          for (let li = 0; li < ghostRig.limbs.length; li++) {
            const [leg, arm, side, shin] = ghostRig.limbs[li];
            const idx = side < 0 ? 0 : 1;
            leg.rotation.x = poseScratch.legX[idx];
            if (shin) shin.rotation.x = poseScratch.kneeX[idx];
            arm.rotation.x = poseScratch.armX[idx];
            arm.rotation.z = poseScratch.armZ[idx];
          }
          ghostRig.root.visible = true;
        } else {
          if (isLocal && localGhostRig) localGhostRig.root.visible = false;
          canSkipPack =
            actor.packedIndex === visibleIndex &&
            actor.packedGeneration === generation &&
            actor.pace === 0 &&
            actor.packedPace === 0 &&
            actor.activeEmote === null &&
            actor.packedEmote === null &&
            actor.x === actor.packedX &&
            actor.y === actor.packedY &&
            actor.z === actor.packedZ &&
            actor.rotY === actor.packedRotY &&
            actor.sitBlend === actor.packedSitBlend &&
            actor.sitDrop === actor.packedSitDrop &&
            actor.handRaised === actor.packedHandRaised;

          if (canSkipPack) {
            batcher.advanceUnit();
          } else {
            computeAvatarPose(actor, emoteScratch, poseScratch);

            // SLOT_ROOT: floor root matrix (position + yaw)
            const rootMat = slotMats[SLOT_ROOT];
            rootMat.makeRotationY(actor.rotY);
            rootMat.setPosition(actor.x, actor.y, actor.z);

            // SLOT_BODY: root * translate(0, bodyY, 0) * rotateZ(bodyTilt)
            tmpLocalMat.makeRotationZ(poseScratch.bodyTilt);
            tmpLocalMat.setPosition(0, poseScratch.bodyY, 0);
            const bodyMat = slotMats[SLOT_BODY];
            bodyMat.multiplyMatrices(rootMat, tmpLocalMat);

            // Compose 4 limb world matrices (side = -1 left, +1 right)
            for (let li = 0; li < 2; li++) {
              const side = li === 0 ? -1 : 1;

              // Leg (thigh) world matrix
              tmpLocalMat.makeRotationX(poseScratch.legX[li]);
              tmpLocalMat.setPosition(
                side * CALAVERA_LEG_PIVOT.x,
                CALAVERA_LEG_PIVOT.y,
                CALAVERA_LEG_PIVOT.z,
              );
              const legMat = slotMats[li === 0 ? SLOT_LEG_L : SLOT_LEG_R];
              legMat.multiplyMatrices(bodyMat, tmpLocalMat);

              // Shin (knee -> calf + shoe) world matrix
              tmpLocalMat.makeRotationX(poseScratch.kneeX[li]);
              tmpLocalMat.setPosition(
                CALAVERA_KNEE_PIVOT.x,
                CALAVERA_KNEE_PIVOT.y,
                CALAVERA_KNEE_PIVOT.z,
              );
              slotMats[li === 0 ? SLOT_SHIN_L : SLOT_SHIN_R].multiplyMatrices(legMat, tmpLocalMat);

              // Arm world matrix
              tmpEuler.set(poseScratch.armX[li], 0, poseScratch.armZ[li], 'XYZ');
              tmpLocalMat.makeRotationFromEuler(tmpEuler);
              tmpLocalMat.setPosition(
                side * CALAVERA_ARM_PIVOT.x,
                CALAVERA_ARM_PIVOT.y,
                CALAVERA_ARM_PIVOT.z,
              );
              slotMats[li === 0 ? SLOT_ARM_L : SLOT_ARM_R].multiplyMatrices(bodyMat, tmpLocalMat);
            }

            // Pack active pieces contiguously into each InstancedMesh bucket
            batcher.packPieces(avatarPieces, slotMats, actor.coatColor);

            actor.packedIndex = visibleIndex;
            actor.packedGeneration = generation;
            actor.packedX = actor.x;
            actor.packedY = actor.y;
            actor.packedZ = actor.z;
            actor.packedRotY = actor.rotY;
            actor.packedSitBlend = actor.sitBlend;
            actor.packedSitDrop = actor.sitDrop;
            actor.packedHandRaised = actor.handRaised;
            actor.packedPace = actor.pace;
            actor.packedEmote = actor.activeEmote;
          }

          visibleIndex += 1;
        }

        // Dirty-checked nameplate and chat/emote bubble projection
        const emoteBounce = canSkipPack ? 0 : poseScratch.emoteBounce;
        const labelY =
          actor.y +
          NAMEPLATE_BASE_Y -
          (Number.isFinite(actor.sitDrop) ? actor.sitDrop : SIT_BODY_DROP) * actor.sitBlend +
          emoteBounce;
        const anchorLabel = !isLocal || actor.nameplateEnabled ? actor.label : null;
        let bubbleAnchorVisible;
        if (anchorLabel) {
          bubbleAnchorVisible = projectNameplate(
            actor.label,
            actor.x,
            labelY,
            actor.z,
            camera,
            frameWidth,
            frameHeight,
            LABEL_DIST_SQ,
            projected,
            nameplateFocusHandler,
          );
        } else {
          hideNameplate(actor.label, nameplateFocusHandler);
          const cdx = actor.x - camera.position.x;
          const cdy = labelY - camera.position.y;
          const cdz = actor.z - camera.position.z;
          if (cdx * cdx + cdy * cdy + cdz * cdz <= LABEL_DIST_SQ) {
            projected.set(actor.x, labelY, actor.z).project(camera);
            bubbleAnchorVisible =
              projected.z >= -1 &&
              projected.z <= 1 &&
              Math.abs(projected.x) <= 1.05 &&
              Math.abs(projected.y) <= 1.05;
          } else {
            bubbleAnchorVisible = false;
          }
        }
        updateBubbleState(
          actor,
          bubbleAnchorVisible,
          now,
          frameWidth,
          frameHeight,
          projected,
          anchorLabel,
        );
        updateReactionState(
          actor,
          bubbleAnchorVisible,
          now,
          frameWidth,
          frameHeight,
          projected,
          reducedMotion,
          anchorLabel,
        );
      };

      for (const actor of actors.values()) {
        animateActor(actor, false);
      }
      if (hasVisibleLocal) {
        animateActor(localActor, true);
      }
    } finally {
      flushNameplateFrame();
    }

    // Finalize bucket counts and GPU dirty flags
    batcher.endFrame();
  }

  function dispose() {
    clear();
    batcher.dispose();
  }

  return {
    add,
    createLocalAvatar,
    update,
    setVoice,
    setPresence,
    setQuietMode,
    setHandRaised,
    setHost,
    setCoHost,
    clearBubble,
    refreshLocale,
    setNameplateExpanded,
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
      return batcher.capacity;
    },
    getActors() {
      return actors;
    },
    beginNameplateFrame,
    flushNameplateFrame,
  };
}

export function createCharacter(scene, names, player, options = {}) {
  const isLocal = Boolean(options?.isLocal);
  const { fabric: fabricPbr } = getCharacterPbrTextures();
  const coat = applyFresnelRimShader(
    applyAtmosphericFogShader(
      new MeshStandardMaterial({
        color: player.color,
        roughness: 0.81,
        map: fabricPbr.map,
        roughnessMap: fabricPbr.roughnessMap,
        bumpMap: fabricPbr.bumpMap,
        bumpScale: 0.018,
      }),
    ),
    FRESNEL_RIM_PRESETS.character,
  );
  const { root, body, limbs } = buildCalaveraRig(coat);
  root.position.set(player.x, player.floor, -player.north);
  scene.add(root);

  const accessoryParents = { root, body };
  for (const { slot, geo, mat, position, scale, rotation } of getVisitorAccessoryDescriptors(
    coat,
  )) {
    const [x, y, z] = position;
    const [sx, sy, sz] = scale;
    const mesh = addPiece(accessoryParents[slot], geo, mat, x, y, z, sx, sy, sz);
    if (rotation) {
      mesh.rotation.set(rotation[0], rotation[1], rotation[2]);
    }
  }

  const label = createNameplateLabel(names, player);
  const presenceState = {
    status: normalizePresenceStatus(player.status),
    afk: Boolean(player.afk),
    statusText: normalizeCustomStatusText(player.statusText),
    statusEmoji: normalizeCustomStatusEmoji(player.statusEmoji),
  };
  function setVoice(state) {
    applyVoiceDataset(label, state);
  }
  function setPresence(state) {
    presenceState.status = normalizePresenceStatus(state?.status ?? presenceState.status);
    presenceState.afk = Boolean(state?.afk ?? presenceState.afk);
    if (state?.statusText !== undefined) {
      presenceState.statusText = normalizeCustomStatusText(state.statusText);
    }
    if (state?.statusEmoji !== undefined) {
      presenceState.statusEmoji = normalizeCustomStatusEmoji(state.statusEmoji);
    }
    applyPresenceDataset(label, presenceState);
  }
  function setQuietMode(enabled) {
    applyQuietDataset(label, enabled);
  }
  function setGhostMode(enabled) {
    const active = Boolean(enabled);
    coat.transparent = active;
    coat.opacity = active ? 0.45 : 1;
    coat.depthWrite = !active;
    coat.emissive?.setHex?.(active ? 0x2dd4bf : 0x000000);
    coat.emissiveIntensity = active ? 0.35 : 0;
    coat.needsUpdate = true;
  }

  function setHandRaised(raised) {
    motion.handRaised = Boolean(raised);
    applyHandRaisedDataset(label, motion.handRaised);
  }

  function setHost(isHost) {
    applyHostDataset(label, isHost);
  }

  function setCoHost(isCoHost) {
    applyCoHostDataset(label, isCoHost);
  }

  function refreshLocale() {
    applyPresenceDataset(label, presenceState);
    refreshQuietBadgeLocale(label);
    refreshHandRaisedBadgeLocale(label);
    refreshHostBadgeLocale(label);
    refreshCoHostBadgeLocale(label);
  }

  const bubbleState = {
    bubble: null,
    bubbleHidden: true,
    bubbleX: NaN,
    bubbleY: NaN,
    bubbleOpacity: '',
    bubbleEndsAt: 0,
    reaction: null,
    reactionHidden: true,
    reactionStartedAt: 0,
    reactionEndsAt: 0,
  };

  root.rotation.y = -player.angle;
  const projected = new Vector3();
  const initialSitting = Boolean(player.sitting);
  const motion = {
    x: player.x,
    y: player.floor,
    z: -player.north,
    rotY: -player.angle,
    targetX: player.x,
    targetY: player.floor,
    targetZ: -player.north,
    targetAngle: player.angle,
    sitting: initialSitting,
    riding: Boolean(player.riding),
    sitBlend: initialSitting ? 1 : 0,
    sitDrop: normalizeSitDrop(player.sitDrop, SIT_BODY_DROP),
    stride: 0,
    pace: 0,
    handRaised: Boolean(player.handRaised),
    activeEmote: player.dancing ? 'dance' : null,
    emoteStartAt: player.dancing ? performance.now() : 0,
    danceSitting: player.dancing ? initialSitting : undefined,
  };
  const emoteScratch = createEmoteScratch();
  const poseScratch = createPoseScratch();
  let meshVisible = true;
  let nameplateEnabled = true;

  function setVisible(visible, { showNameplate = true } = {}) {
    const wasVisible = meshVisible;
    meshVisible = Boolean(visible);
    nameplateEnabled = Boolean(showNameplate);
    root.visible = meshVisible;
    if (!meshVisible || !nameplateEnabled) {
      hideNameplate(label);
    }
    if (!meshVisible && bubbleState.bubble && !bubbleState.bubbleHidden) {
      bubbleState.bubbleHidden = true;
      bubbleState.bubble.hidden = true;
    }
    if (!meshVisible && bubbleState.reaction && !bubbleState.reactionHidden) {
      bubbleState.reactionHidden = true;
      bubbleState.reaction.hidden = true;
    }
    if (meshVisible && !wasVisible) {
      snapAvatarMotion(motion);
      root.position.set(motion.x, motion.y, motion.z);
      root.rotation.y = motion.rotY;
    }
  }

  function showBubble(text, kind = 'chat') {
    createBubbleDisplay(bubbleState, names, player.color, text, kind);
  }

  function triggerEmote(emote, options = null) {
    if (emote === 'dance' && options?.active === false) {
      if (motion.activeEmote === 'dance') {
        motion.activeEmote = null;
        motion.danceSitting = undefined;
      }
      return;
    }
    const resolved = resolveEmoteReaction(emote);
    if (!resolved) return;
    if (resolved.namedEmote) {
      motion.activeEmote = resolved.namedEmote;
      motion.emoteStartAt = performance.now();
      motion.danceSitting = resolved.namedEmote === 'dance' ? Boolean(motion.sitting) : undefined;
    }
    createReactionDisplay(bubbleState, names, player.color, resolved.badge);
  }

  return {
    update({ x, north, floor, angle: heading, sitting, sitDrop, riding }) {
      motion.targetX = x;
      motion.targetY = floor;
      motion.targetZ = -north;
      motion.targetAngle = heading;
      motion.sitting = Boolean(sitting);
      motion.riding = Boolean(riding);
      if (motion.sitting) {
        motion.sitDrop = normalizeSitDrop(sitDrop, SIT_BODY_DROP);
      }
    },
    snap({ x, north, floor, angle: heading, sitting, sitDrop, riding }) {
      if (Number.isFinite(x)) motion.targetX = x;
      if (Number.isFinite(floor)) motion.targetY = floor;
      if (Number.isFinite(north)) motion.targetZ = -north;
      if (Number.isFinite(heading)) motion.targetAngle = heading;
      if (sitting !== undefined) motion.sitting = Boolean(sitting);
      if (riding !== undefined) motion.riding = Boolean(riding);
      if (motion.sitting) {
        motion.sitDrop = normalizeSitDrop(sitDrop, SIT_BODY_DROP);
      }
      snapAvatarMotion(motion);
      root.position.set(motion.x, motion.y, motion.z);
      root.rotation.y = motion.rotY;
    },
    setVisible,
    setVoice,
    setPresence,
    setQuietMode,
    setGhostMode,
    setHandRaised,
    setHost,
    setCoHost,
    refreshLocale,
    showBubble,
    triggerEmote,
    animate(camera, frameWidth, frameHeight, dt, reducedMotion = false) {
      if (!meshVisible) {
        hideNameplate(label);
        const hiddenNow = performance.now();
        if (bubbleState.bubble) {
          updateBubbleState(bubbleState, false, hiddenNow, frameWidth, frameHeight, projected);
        }
        if (bubbleState.reaction) {
          updateReactionState(
            bubbleState,
            false,
            hiddenNow,
            frameWidth,
            frameHeight,
            projected,
            reducedMotion,
          );
        }
        return;
      }

      const now = performance.now();
      const follow = isLocal ? 1 : 1 - Math.exp(-dt * 17);
      const turnFollow = isLocal ? 1 : 1 - Math.exp(-dt * 16);
      const paceFollow = 1 - Math.exp(-dt * 13);
      const sitFollow = 1 - Math.exp(-dt * 10);
      stepAvatarMotion(
        motion,
        dt,
        now,
        follow,
        turnFollow,
        paceFollow,
        sitFollow,
        reducedMotion,
        emoteScratch,
      );

      root.position.set(motion.x, motion.y, motion.z);
      root.rotation.y = motion.rotY;

      computeAvatarPose(motion, emoteScratch, poseScratch);
      body.position.y = poseScratch.bodyY;
      body.rotation.z = poseScratch.bodyTilt;

      for (let li = 0; li < limbs.length; li++) {
        const [leg, arm, side, shin] = limbs[li];
        const idx = side < 0 ? 0 : 1;
        leg.rotation.x = poseScratch.legX[idx];
        if (shin) shin.rotation.x = poseScratch.kneeX[idx];
        arm.rotation.x = poseScratch.armX[idx];
        arm.rotation.z = poseScratch.armZ[idx];
      }

      const labelY =
        root.position.y +
        NAMEPLATE_BASE_Y -
        (Number.isFinite(motion.sitDrop) ? motion.sitDrop : SIT_BODY_DROP) * motion.sitBlend +
        poseScratch.emoteBounce;
      const anchorLabel = nameplateEnabled ? label : null;
      let bubbleAnchorVisible;
      if (anchorLabel) {
        bubbleAnchorVisible = projectNameplate(
          label,
          root.position.x,
          labelY,
          root.position.z,
          camera,
          frameWidth,
          frameHeight,
          LABEL_DIST_SQ,
          projected,
        );
      } else {
        hideNameplate(label);
        const cdx = root.position.x - camera.position.x;
        const cdy = labelY - camera.position.y;
        const cdz = root.position.z - camera.position.z;
        if (cdx * cdx + cdy * cdy + cdz * cdz <= LABEL_DIST_SQ) {
          projected.set(root.position.x, labelY, root.position.z).project(camera);
          bubbleAnchorVisible =
            projected.z >= -1 &&
            projected.z <= 1 &&
            Math.abs(projected.x) <= 1.05 &&
            Math.abs(projected.y) <= 1.05;
        } else {
          bubbleAnchorVisible = false;
        }
      }
      updateBubbleState(
        bubbleState,
        bubbleAnchorVisible,
        now,
        frameWidth,
        frameHeight,
        projected,
        anchorLabel,
      );
      updateReactionState(
        bubbleState,
        bubbleAnchorVisible,
        now,
        frameWidth,
        frameHeight,
        projected,
        reducedMotion,
        anchorLabel,
      );
    },
    dispose() {
      scene.remove(root);
      label.remove();
      bubbleState.bubble?.remove();
      bubbleState.reaction?.remove();
      coat.dispose();
    },
  };
}
