import { syncToggleButton } from './audio-check-ui.js';
import { mountTemplateRoot } from './hud-template-mount.js';
import { getLocale, t } from './i18n-core.js';
import { hasShortcutModifier } from './shortcuts.js';

export const JOYSTICK_DEAD_ZONE = 0.15;
export const JOYSTICK_CURVE_EXPONENT = 1.6;

export function computeJoystickSpeed(travel, runSpeed, deadZone = JOYSTICK_DEAD_ZONE) {
  if (!Number.isFinite(travel) || !Number.isFinite(runSpeed) || runSpeed <= 0) return 0;
  if (travel <= deadZone) return 0;
  const normalized = Math.min(1, Math.max(0, (travel - deadZone) / (1 - deadZone)));
  return Math.min(runSpeed, runSpeed * normalized ** JOYSTICK_CURVE_EXPONENT);
}

export const TOUCH_CONTROLS_HTML = `<div class="touch-controls" id="touch-controls" data-mode="joystick" role="group" aria-label="Touch navigation controls" data-i18n-aria-label="touch.ariaLabel">
  <button id="touch-ptt" type="button" class="plaque touch-ptt" data-state="off" aria-pressed="false" hidden>
    <svg viewBox="0 0 24 24" aria-hidden="true"><use href="#icon-mic"/></svg>
    <span id="touch-ptt-label" data-i18n="touch.pttHold">Hold to talk</span>
  </button>
  <button id="touch-ghost" type="button" class="plaque touch-ghost" data-state="off" aria-pressed="false">
    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 20v-9a6 6 0 1 1 12 0v9l-3-2-3 2-3-2-3 2Z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/><circle cx="10" cy="10.5" r="1" fill="currentColor"/><circle cx="14" cy="10.5" r="1" fill="currentColor"/></svg>
    <span id="touch-ghost-label" data-i18n="touch.ghostHold">Hold Ghost</span>
  </button>
  <button id="touch-mode-toggle" type="button" class="plaque button-quiet touch-mode-toggle" data-state="off" aria-pressed="false" title="Tap pad" data-i18n-title="touch.modeTapPad" data-i18n="touch.modeTapPad">Tap pad</button>
  <div id="joystick" aria-hidden="true"><span id="joystick-thumb"></span></div>
  <span class="touch-hint" id="touch-hint" data-i18n-html="touch.hintHtml">Push farther to run<br />Drag the scene to look</span>
</div>`;

export function mountTouchControls(hudRoot = null, doc = document) {
  return mountTemplateRoot({
    container: hudRoot,
    containerId: 'hud',
    existingId: 'touch-controls',
    html: TOUCH_CONTROLS_HTML,
    doc,
  });
}

export function createHudTouchControlsController(bridge) {
  const {
    doc = typeof document !== 'undefined' ? document : null,
    get,
    hud,
    chatInput,
    coarsePointer,
    navInput,
    runSpeed,
    applyStaticLocale,
    getSelf,
    getSocket,
    getVoice,
    getVoiceInitPromise,
    initVoiceForConnection,
    getSavedMicMode,
    getMicState,
    getQuietMode,
    notifyMicUnavailableInQuietMode,
    isRoomMicsLockedForSelf,
    notifyMicLockedByHost,
    onBeforeUnmute,
    hasActiveOrPendingClickToMove,
    cancelClickToMove,
    setTouchMode,
    releaseHudFocus,
    announcer,
    onGhostHoldChange,
  } = bridge;

  const touchControls = mountTouchControls(hud, doc);
  if (touchControls && getLocale() !== 'en') {
    applyStaticLocale(touchControls);
  }
  const joystick = get('joystick');
  const joystickThumb = get('joystick-thumb');
  const touchPttButton = get('touch-ptt');
  const touchPttLabel = get('touch-ptt-label');
  const touchGhostButton = get('touch-ghost');
  const touchGhostLabel = get('touch-ghost-label');
  const touchModeToggle = get('touch-mode-toggle');

  let stick;
  let touchPttPointerId = null;
  let touchPttKeyHeld = false;
  let touchPttToggled = false;
  let suppressTouchPttClick = false;
  let suppressTouchPttClickTimer = null;
  let lastTouchPttLive = false;
  let touchGhostPointerId = null;
  let touchGhostToggled = false;
  let suppressTouchGhostClick = false;
  let suppressTouchGhostClickTimer = null;

  function clearTouchGhostClickSuppression() {
    if (suppressTouchGhostClickTimer !== null) {
      clearTimeout(suppressTouchGhostClickTimer);
      suppressTouchGhostClickTimer = null;
    }
    suppressTouchGhostClick = false;
  }

  function scheduleTouchGhostClickSuppressionReset() {
    if (suppressTouchGhostClickTimer !== null) {
      clearTimeout(suppressTouchGhostClickTimer);
    }
    suppressTouchGhostClickTimer = setTimeout(() => {
      suppressTouchGhostClickTimer = null;
      suppressTouchGhostClick = false;
    }, 0);
  }

  function clearTouchPttClickSuppression() {
    if (suppressTouchPttClickTimer !== null) {
      clearTimeout(suppressTouchPttClickTimer);
      suppressTouchPttClickTimer = null;
    }
    suppressTouchPttClick = false;
  }

  function scheduleTouchPttClickSuppressionReset() {
    if (suppressTouchPttClickTimer !== null) {
      clearTimeout(suppressTouchPttClickTimer);
    }
    suppressTouchPttClickTimer = setTimeout(() => {
      suppressTouchPttClickTimer = null;
      suppressTouchPttClick = false;
    }, 0);
  }

  function activateTouchPtt(isStillActive) {
    if (getQuietMode()) {
      notifyMicUnavailableInQuietMode();
      return;
    }
    if (isRoomMicsLockedForSelf()) {
      notifyMicLockedByHost();
      return;
    }
    onBeforeUnmute?.();
    const activeVoice = getVoice();
    if (activeVoice) {
      activeVoice.setPushToTalk(true);
    } else {
      const self = getSelf();
      const socket = getSocket();
      const pending =
        getVoiceInitPromise() ??
        (self || socket
          ? initVoiceForConnection(socket, {
              trigger: touchPttButton,
              onRetry: () => {
                void initVoiceForConnection(socket, { trigger: touchPttButton });
              },
            })
          : null);
      void pending?.then((v) => {
        if (v && isStillActive()) v.setPushToTalk(true);
      });
    }
  }

  function isTouchPttKey(event) {
    return event.code === 'Space' || event.key === ' ' || event.key === 'Enter';
  }

  function releaseTouchPttHold(scope = 'all', pointerId = touchPttPointerId) {
    const releasePointer = scope === 'all' || scope === 'pointer';
    const releaseKeyboard = scope === 'all' || scope === 'keyboard';
    const releaseToggle = scope === 'all' || scope === 'toggle';
    let released = false;

    if (releasePointer && touchPttPointerId !== null) {
      if (pointerId === null || pointerId === touchPttPointerId) {
        const activeId = touchPttPointerId;
        touchPttPointerId = null;
        released = true;
        try {
          if (touchPttButton?.hasPointerCapture?.(activeId)) {
            touchPttButton.releasePointerCapture(activeId);
          }
        } catch {}
      }
    }

    if (releaseKeyboard && touchPttKeyHeld) {
      touchPttKeyHeld = false;
      released = true;
    }

    if (releaseToggle && touchPttToggled) {
      touchPttToggled = false;
      released = true;
    }

    if (scope === 'all') {
      clearTouchPttClickSuppression();
    } else if (released && suppressTouchPttClick) {
      scheduleTouchPttClickSuppressionReset();
    }

    if (!released) return;
    if (touchPttPointerId === null && !touchPttKeyHeld && !touchPttToggled) {
      getVoice()?.setPushToTalk(false);
    }
  }

  function syncTouchPttUI() {
    const visible = coarsePointer.matches && getSavedMicMode() === 'ptt';
    if (touchPttButton) touchPttButton.hidden = !visible;
    if (!visible) {
      if (
        touchPttPointerId !== null ||
        touchPttKeyHeld ||
        touchPttToggled ||
        suppressTouchPttClick
      ) {
        releaseTouchPttHold('all');
      }
      lastTouchPttLive = false;
      announcer.resetKey('touch-ptt');
    }
    const micState = getMicState();
    const isLive = micState === 'on';
    if (touchPttButton) {
      touchPttButton.dataset.state = micState;
      touchPttButton.setAttribute('aria-pressed', String(isLive));
    }
    if (touchPttLabel) touchPttLabel.textContent = t('touch.pttHold');
    if (visible && isLive !== lastTouchPttLive) {
      lastTouchPttLive = isLive;
      if (isLive) {
        announcer.announcePolite(t('touch.pttLive'), { dedupeKey: 'touch-ptt' });
      } else if (micState === 'standby') {
        announcer.announcePolite(t('voice.pttStandbyTouch'), { dedupeKey: 'touch-ptt' });
      } else {
        announcer.resetKey('touch-ptt');
      }
    }
  }

  function updateTouchModeButton() {
    if (!touchModeToggle) return;
    const usingPad = navInput.touchMode === 'pad';
    syncToggleButton(touchModeToggle, {
      pressed: usingPad,
      state: usingPad ? 'on' : 'off',
      label: t('touch.modeTapPad'),
      ariaLabel: null,
    });
  }

  function syncTouchModeUI(next) {
    if (touchControls) touchControls.dataset.mode = next;
    updateTouchModeButton();
  }

  function releaseTouchGhostHold(scope = 'all', pointerId = touchGhostPointerId) {
    const releasePointer = scope === 'all' || scope === 'pointer';
    const releaseToggle = scope === 'all' || scope === 'toggle';
    let released = false;
    if (releasePointer && touchGhostPointerId !== null) {
      if (pointerId === null || pointerId === touchGhostPointerId) {
        const activeId = touchGhostPointerId;
        touchGhostPointerId = null;
        released = true;
        try {
          if (touchGhostButton?.hasPointerCapture?.(activeId)) {
            touchGhostButton.releasePointerCapture(activeId);
          }
        } catch {}
      }
    }
    if (releaseToggle && touchGhostToggled) {
      touchGhostToggled = false;
      released = true;
    }
    if (scope === 'all') {
      clearTouchGhostClickSuppression();
    } else if (released && suppressTouchGhostClick) {
      scheduleTouchGhostClickSuppressionReset();
    }
    if (released && touchGhostPointerId === null && !touchGhostToggled) {
      onGhostHoldChange?.(false);
    }
  }

  function syncTouchGhostUI(active) {
    const isActive = Boolean(active);
    if (touchGhostButton) {
      touchGhostButton.dataset.state = isActive ? 'on' : 'off';
      touchGhostButton.setAttribute('aria-pressed', String(isActive));
    }
    if (touchGhostLabel) touchGhostLabel.textContent = t('touch.ghostHold');
  }

  function moveStick(event) {
    if (stick?.id !== event.pointerId || !joystickThumb) return;
    const dx = event.clientX - stick.x;
    const dy = event.clientY - stick.y;
    const distance = Math.hypot(dx, dy);
    const travel = Math.min(distance / stick.radius, 1);
    const scale = distance > stick.radius ? stick.radius / distance : 1;
    joystickThumb.style.translate = `${dx * scale}px ${dy * scale}px`;
    stick.speed = computeJoystickSpeed(travel, runSpeed, JOYSTICK_DEAD_ZONE);
    stick.angle = Math.atan2(dx, -dy);
  }

  function releaseStick() {
    if (!stick) return;
    const { id } = stick;
    stick = undefined;
    if (joystickThumb) joystickThumb.style.translate = '';
    try {
      if (joystick?.hasPointerCapture?.(id)) joystick.releasePointerCapture(id);
    } catch {}
  }

  touchModeToggle?.addEventListener('click', (event) => {
    setTouchMode(navInput.touchMode === 'pad' ? 'joystick' : 'pad');
    releaseHudFocus(event);
  });
  touchPttButton?.addEventListener('pointerdown', (event) => {
    if (
      !getSelf() ||
      getSavedMicMode() !== 'ptt' ||
      touchPttPointerId !== null ||
      event.button !== 0
    ) {
      return;
    }
    event.preventDefault();
    if (doc?.activeElement === chatInput) chatInput.blur();
    clearTouchPttClickSuppression();
    suppressTouchPttClick = true;
    touchPttToggled = false;
    touchPttPointerId = event.pointerId;
    try {
      touchPttButton.setPointerCapture?.(event.pointerId);
    } catch {}
    activateTouchPtt(() => touchPttPointerId === event.pointerId);
  });
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    touchPttButton?.addEventListener(type, (event) => {
      releaseTouchPttHold('pointer', event.pointerId);
    });
  }
  touchPttButton?.addEventListener('keydown', (event) => {
    if (
      !getSelf() ||
      getSavedMicMode() !== 'ptt' ||
      hasShortcutModifier(event) ||
      !isTouchPttKey(event)
    ) {
      return;
    }
    event.preventDefault();
    if (event.repeat || touchPttKeyHeld) return;
    clearTouchPttClickSuppression();
    suppressTouchPttClick = true;
    touchPttToggled = false;
    touchPttKeyHeld = true;
    activateTouchPtt(() => touchPttKeyHeld);
  });
  touchPttButton?.addEventListener('keyup', (event) => {
    if (!touchPttKeyHeld || !isTouchPttKey(event)) return;
    event.preventDefault();
    releaseTouchPttHold('keyboard');
  });
  touchPttButton?.addEventListener('blur', () => {
    releaseTouchPttHold('keyboard');
  });
  touchPttButton?.addEventListener('click', () => {
    if (suppressTouchPttClick) {
      clearTouchPttClickSuppression();
      return;
    }
    if (!getSelf() || getSavedMicMode() !== 'ptt') return;
    if (touchPttPointerId !== null || touchPttKeyHeld) return;
    if (getQuietMode()) {
      touchPttToggled = false;
      notifyMicUnavailableInQuietMode();
      return;
    }
    touchPttToggled = !touchPttToggled;
    if (touchPttToggled) {
      activateTouchPtt(() => touchPttToggled);
    } else {
      getVoice()?.setPushToTalk(false);
    }
  });
  touchPttButton?.addEventListener('contextmenu', (event) => {
    event.preventDefault();
  });
  touchGhostButton?.addEventListener('pointerdown', (event) => {
    if (!getSelf() || touchGhostPointerId !== null || event.button !== 0) return;
    event.preventDefault();
    if (doc?.activeElement === chatInput) chatInput.blur();
    clearTouchGhostClickSuppression();
    suppressTouchGhostClick = true;
    touchGhostToggled = false;
    touchGhostPointerId = event.pointerId;
    try {
      touchGhostButton.setPointerCapture?.(event.pointerId);
    } catch {}
    onGhostHoldChange?.(true);
  });
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    touchGhostButton?.addEventListener(type, (event) => {
      releaseTouchGhostHold('pointer', event.pointerId);
    });
  }
  touchGhostButton?.addEventListener('click', () => {
    if (suppressTouchGhostClick) {
      clearTouchGhostClickSuppression();
      return;
    }
    if (!getSelf() || touchGhostPointerId !== null) return;
    touchGhostToggled = !touchGhostToggled;
    onGhostHoldChange?.(touchGhostToggled);
  });
  touchGhostButton?.addEventListener('contextmenu', (event) => {
    event.preventDefault();
  });

  joystick?.addEventListener('pointerdown', (event) => {
    if (!getSelf() || stick || event.button !== 0 || event.pointerType === 'mouse') return;
    event.preventDefault();
    if (hasActiveOrPendingClickToMove()) cancelClickToMove();
    if (doc?.activeElement === chatInput) chatInput.blur();
    const rect = joystick.getBoundingClientRect();
    try {
      joystick.setPointerCapture?.(event.pointerId);
    } catch {}
    stick = {
      id: event.pointerId,
      x: rect.left + rect.width / 2,
      y: rect.top + rect.height / 2,
      radius: (joystick.clientWidth - (joystickThumb?.offsetWidth ?? 0)) / 2,
    };
    moveStick(event);
  });
  joystick?.addEventListener('pointermove', moveStick);
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    joystick?.addEventListener(type, (event) => {
      if (stick?.id === event.pointerId) releaseStick();
    });
  }

  return {
    element: touchControls,
    getTouchModeToggle: () => touchModeToggle,
    getTouchPttButton: () => touchPttButton,
    getTouchGhostButton: () => touchGhostButton,
    isTouchGhostToggled: () => touchGhostToggled,
    getStick: () => stick,
    releaseStick,
    releaseTouchPttHold,
    releaseTouchGhostHold,
    syncTouchPttUI,
    syncTouchGhostUI,
    updateTouchModeButton,
    syncTouchModeUI,
  };
}
