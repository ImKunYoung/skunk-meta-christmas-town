import { isAutoOverflowRoom } from '../shared/rooms.js';
import { restoreFocusBeforeHide } from './focus.js';

export function createRoomTopicNoticeController({
  bannerEl,
  textEl,
  dismissEl,
  doc = typeof document !== 'undefined' ? document : null,
  fallbackCandidates = [],
} = {}) {
  let activeTopic = '';
  let dismissedTopic = null;

  function resolveFallbackCandidates() {
    return typeof fallbackCandidates === 'function' ? fallbackCandidates() : fallbackCandidates;
  }

  function applyVisibility() {
    if (!bannerEl || !textEl) return;
    const visible = Boolean(activeTopic) && dismissedTopic !== activeTopic;
    if (!visible && !bannerEl.hidden) {
      restoreFocusBeforeHide(bannerEl, {
        doc,
        candidates: resolveFallbackCandidates(),
      });
    }
    textEl.textContent = visible ? activeTopic : '';
    bannerEl.hidden = !visible;
  }

  function sync({ roomId, topic, resetDismissed = false } = {}) {
    const nextTopic = !isAutoOverflowRoom(roomId) && typeof topic === 'string' ? topic.trim() : '';
    if (resetDismissed || !nextTopic) {
      dismissedTopic = null;
    } else if (dismissedTopic !== null && dismissedTopic !== nextTopic) {
      dismissedTopic = null;
    }
    activeTopic = nextTopic;
    applyVisibility();
  }

  function dismiss() {
    if (!activeTopic) return;
    dismissedTopic = activeTopic;
    applyVisibility();
  }

  function reset() {
    activeTopic = '';
    dismissedTopic = null;
    applyVisibility();
  }

  dismissEl?.addEventListener('click', dismiss);

  return {
    sync,
    reset,
  };
}
