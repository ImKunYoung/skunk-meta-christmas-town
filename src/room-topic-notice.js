import { isAutoOverflowRoom } from '../shared/rooms.js';

export function createRoomTopicNoticeController({ bannerEl, textEl, dismissEl } = {}) {
  let activeTopic = '';
  let dismissedTopic = null;

  function applyVisibility() {
    if (!bannerEl || !textEl) return;
    const visible = Boolean(activeTopic) && dismissedTopic !== activeTopic;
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
    dismiss,
    reset,
    isVisible: () => Boolean(bannerEl && !bannerEl.hidden),
    getTopic: () => activeTopic,
  };
}
