import { invalidateNameplateSize } from './nameplate.js';

export const SVG_NS = 'http://www.w3.org/2000/svg';

export function createVoiceIcon(symbolId, className = 'voice-icon', doc = document) {
  const svg = doc.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('class', className);
  const use = doc.createElementNS(SVG_NS, 'use');
  use.setAttribute('href', `#${symbolId}`);
  svg.append(use);
  return svg;
}

export function createVoiceIconGroup(doc = document) {
  return [
    createVoiceIcon('icon-mic', 'voice-icon voice-icon-mic', doc),
    createVoiceIcon('icon-speaking', 'voice-icon voice-icon-speaking', doc),
    createVoiceIcon('icon-mic-muted', 'voice-icon voice-icon-muted', doc),
  ];
}

export function applyVoiceDataset(element, { mic = false, speaking = false, muted = false } = {}) {
  const nextMic = Boolean(mic);
  const nextMuted = Boolean(muted);
  const nextSpeaking = Boolean(nextMic && speaking && !nextMuted);
  if (element?.dataset) {
    const prevHasIconSlot = element.dataset.mic === 'true' || element.dataset.muted === 'true';
    const nextHasIconSlot = nextMic || nextMuted;
    const micStr = String(nextMic);
    const mutedStr = String(nextMuted);
    const speakingStr = String(nextSpeaking);
    if (element.dataset.mic !== micStr) {
      element.dataset.mic = micStr;
    }
    if (element.dataset.muted !== mutedStr) {
      element.dataset.muted = mutedStr;
    }
    if (element.dataset.speaking !== speakingStr) {
      element.dataset.speaking = speakingStr;
    }
    if (prevHasIconSlot !== nextHasIconSlot) invalidateNameplateSize(element);
  }
  return { mic: nextMic, speaking: nextSpeaking, muted: nextMuted };
}

const voiceBadgeA11yCache = new WeakMap();

export function syncVoiceBadgeA11y(
  badge,
  { mic = false, speaking = false, muted = false } = {},
  { mutedLabel = '', speakingLabel = '', micOnLabel = '' } = {},
) {
  if (!badge) return;
  const active = Boolean(muted || speaking || mic);
  const label = muted ? mutedLabel : speaking ? speakingLabel : mic ? micOnLabel : '';
  const prev = voiceBadgeA11yCache.get(badge);
  if (prev && prev.active === active && prev.label === label) return;

  if (active) {
    if (!prev?.active) {
      badge.removeAttribute('aria-hidden');
      badge.setAttribute('role', 'img');
    }
    badge.setAttribute('aria-label', label);
  } else {
    badge.removeAttribute('role');
    badge.removeAttribute('aria-label');
    badge.setAttribute('aria-hidden', 'true');
  }
  voiceBadgeA11yCache.set(badge, { active, label });
}
