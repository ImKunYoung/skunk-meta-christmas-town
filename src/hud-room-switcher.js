import { isAutoOverflowRoom, normalizeRoomId } from '../shared/rooms.js';
import { formatCooldownClock } from './connection-banner.js';
import { setFieldErrorState } from './field-error.js';
import { setElementDisabled, setElementHidden } from './focus.js';
import { HOST_MODERATION_CONTROLS_HTML, HOST_TOPIC_CONTROLS_HTML } from './hud-shell.js';
import { t } from './i18n-core.js';
import {
  closeRoomSocketGracefully,
  deriveRoomOccupancySnapshot,
  openRoomWebSocket,
} from './room-occupancy.js';
import { createRoomChipReconciler } from './room-switcher.js';

const HUD_ROOM_KNOCK_PROMPT_HTML = `<form id="hud-room-knock-prompt" class="hud-room-knock-prompt" novalidate hidden>
  <p id="hud-room-knock-message" class="hud-room-knock-message"></p>
  <div id="hud-room-knock-passcode-row" class="room-custom-row" hidden>
    <input id="hud-room-knock-passcode-input" type="password" maxlength="64" autocomplete="off" placeholder="Enter room passcode" data-i18n-placeholder="room.passcodeInputPlaceholder" />
  </div>
  <div class="hud-room-knock-actions">
    <button id="hud-room-knock-send" type="submit" class="room-custom-apply" data-i18n="room.knockButton">Knock to enter</button>
    <button id="hud-room-knock-cancel" type="button" class="hud-room-secondary-btn" data-i18n="room.knockCancel">Cancel</button>
  </div>
</form>`;

export function createHudRoomSwitcherController({
  switcherEl,
  summaryEl,
  labelEl,
  titleEl,
  formatRoomName,
  findNextOpenOverflowRoom,
  onSwitchRoom = null,
  onCancelReconnect = null,
  onSwitchFailed = null,
  onClosePopover = null,
  onPromoteSocket = null,
  onFetchRoomOccupancy = null,
  onUpdateRoomSettings = null,
  onGatherAll = null,
  onMuteAll = null,
  onLowerAllHands = null,
  onShowToast = null,
  onAnnounce = null,
  announcer = null,
  now = () => Date.now(),
  setTimeoutFn = setTimeout,
  clearTimeoutFn = clearTimeout,
  getState,
}) {
  const byIdEl = (id) => switcherEl?.querySelector(`#${id}`) ?? null;
  const dotEl = byIdEl('hud-room-dot');
  const totalMetaEl = byIdEl('hud-room-total-meta');
  const listEl = byIdEl('hud-room-list');
  const statusEl = byIdEl('hud-room-status');
  const errorEl = byIdEl('hud-room-error');
  const formEl = byIdEl('hud-room-custom-form');
  const inputEl = byIdEl('hud-room-slug-input');
  const applyEl = byIdEl('hud-room-slug-apply');
  const customTopicEl = byIdEl('hud-room-custom-topic');
  const customPasscodeEl = byIdEl('hud-room-custom-passcode');
  const customUnlistedEl = byIdEl('hud-room-custom-unlisted');
  const passcodePromptEl = byIdEl('hud-room-passcode-prompt');
  const passcodePromptLabelEl = byIdEl('hud-room-passcode-prompt-label');
  const passcodePromptInputEl = byIdEl('hud-room-passcode-prompt-input');
  const passcodePromptSubmitEl = byIdEl('hud-room-passcode-prompt-submit');
  const passcodePromptCancelEl = byIdEl('hud-room-passcode-prompt-cancel');
  if (
    passcodePromptEl &&
    !byIdEl('hud-room-knock-prompt') &&
    typeof passcodePromptEl.insertAdjacentHTML === 'function'
  ) {
    passcodePromptEl.insertAdjacentHTML('afterend', HUD_ROOM_KNOCK_PROMPT_HTML);
  }
  const knockPromptEl = byIdEl('hud-room-knock-prompt');
  const knockMessageEl = byIdEl('hud-room-knock-message');
  const knockPasscodeRowEl = byIdEl('hud-room-knock-passcode-row');
  const knockPasscodeInputEl = byIdEl('hud-room-knock-passcode-input');
  const knockSendEl = byIdEl('hud-room-knock-send');
  const knockCancelEl = byIdEl('hud-room-knock-cancel');
  const hostControlsEl = byIdEl('hud-room-host-controls');
  const unlistedToggleEl = byIdEl('hud-room-unlisted-toggle');
  const lockToggleEl = byIdEl('hud-room-lock-toggle');
  const hostPasscodeFormEl = byIdEl('hud-room-host-passcode-form');
  const hostPasscodeInputEl = byIdEl('hud-room-host-passcode-input');
  const hostPasscodeClearEl = byIdEl('hud-room-host-passcode-clear');
  const hostPasscodeStatusEl = byIdEl('hud-room-host-passcode-status');
  const hostPasscodeErrorEl = byIdEl('hud-room-host-passcode-error');
  if (
    hostControlsEl &&
    !byIdEl('hud-room-mute-all') &&
    typeof hostControlsEl.insertAdjacentHTML === 'function'
  ) {
    hostControlsEl.insertAdjacentHTML('beforeend', HOST_MODERATION_CONTROLS_HTML);
  }
  const hostModerationLabelEl = byIdEl('hud-room-host-moderation-label');
  const gatherAllEl = byIdEl('hud-room-gather-all');
  const gatherStatusEl = byIdEl('hud-room-gather-status');
  const muteAllEl = byIdEl('hud-room-mute-all');
  const lowerAllHandsEl = byIdEl('hud-room-lower-all-hands');
  const micsLockToggleEl = byIdEl('hud-room-mics-lock-toggle');
  const chatPauseToggleEl = byIdEl('hud-room-chat-pause-toggle');
  if (
    hostControlsEl &&
    !byIdEl('hud-room-host-topic-form') &&
    typeof hostControlsEl.insertAdjacentHTML === 'function'
  ) {
    hostControlsEl.insertAdjacentHTML('beforeend', HOST_TOPIC_CONTROLS_HTML);
  }
  const hostTopicFormEl = byIdEl('hud-room-host-topic-form');
  const hostTopicLabelEl = byIdEl('hud-room-host-topic-label');
  const hostTopicInputEl = byIdEl('hud-room-host-topic-input');
  const hostTopicSaveEl = byIdEl('hud-room-host-topic-save');
  const hostTopicClearEl = byIdEl('hud-room-host-topic-clear');
  let errorState = null;
  let hostPasscodeErrorState = null;
  let pendingSwitch = null;
  let pendingKnock = null;
  let promptTargetRoomId = null;
  let passcodePromptOpener = null;
  let knockPromptTargetRoomId = null;
  let knockPromptRequiresPasscode = false;
  let knockPromptOpener = null;
  let pendingHostPasscodeAction = null;
  let switchTokenSeq = 0;
  let knockTokenSeq = 0;
  let gatherCooldownUntil = 0;
  let gatherCooldownTimer = null;

  function clearGatherCooldownTimer() {
    if (gatherCooldownTimer !== null) {
      clearTimeoutFn(gatherCooldownTimer);
      gatherCooldownTimer = null;
    }
  }

  function isHostUnavailableForGather() {
    const state = getState?.();
    return Boolean(state?.quietMode) || state?.selfStatus === 'busy';
  }

  function disableGatherAllButton() {
    setElementDisabled(gatherAllEl, true, {
      doc: getDoc(),
      candidates: [muteAllEl, lowerAllHandsEl, unlistedToggleEl, summaryEl],
    });
  }

  function syncGatherCooldownUI() {
    clearGatherCooldownTimer();
    const remainingMs = Math.max(0, gatherCooldownUntil - now());
    const unavailable = isHostUnavailableForGather();
    if (remainingMs > 0) {
      const seconds = Math.max(1, Math.ceil(remainingMs / 1000));
      disableGatherAllButton();
      if (gatherStatusEl) {
        gatherStatusEl.textContent = unavailable
          ? t('room.hostGatherUnavailable')
          : t('room.hostGatherCooldown', { seconds });
        gatherStatusEl.hidden = false;
      }
      const delayMs = remainingMs % 1000 || 1000;
      gatherCooldownTimer = setTimeoutFn(() => {
        gatherCooldownTimer = null;
        syncGatherCooldownUI();
      }, delayMs);
      gatherCooldownTimer?.unref?.();
      return;
    }
    gatherCooldownUntil = 0;
    if (unavailable) {
      disableGatherAllButton();
      if (gatherStatusEl) {
        gatherStatusEl.textContent = t('room.hostGatherUnavailable');
        gatherStatusEl.hidden = false;
      }
      return;
    }
    if (gatherAllEl) {
      gatherAllEl.disabled = false;
    }
    if (gatherStatusEl) {
      gatherStatusEl.hidden = true;
      gatherStatusEl.textContent = '';
    }
  }

  function clearGatherCooldown() {
    gatherCooldownUntil = 0;
    syncGatherCooldownUI();
  }

  function handleGatherCooldown(retryAfterMs) {
    const ms = Number.isFinite(retryAfterMs) ? Math.max(0, Math.ceil(retryAfterMs)) : 0;
    if (ms <= 0) {
      clearGatherCooldown();
      return;
    }
    gatherCooldownUntil = now() + ms;
    syncGatherCooldownUI();
  }

  function getDoc() {
    return switcherEl?.ownerDocument ?? (typeof document !== 'undefined' ? document : null);
  }

  const chipReconciler = createRoomChipReconciler({
    roomList: listEl,
    focusFallback: summaryEl,
    onSelect: (roomId) => {
      switchRoom(roomId, { clearCustomInput: true });
    },
    formatRoomName,
    getFullLabel: () => t('room.chipFull'),
    getLockedLabel: () => t('room.chipLocked'),
    getPasscodeLabel: () => t('room.chipPasscode'),
    getUnlistedLabel: () => t('room.chipUnlisted'),
  });

  function resolveErrorMessage(state) {
    if (!state) return null;
    if (state.rawMessage) return state.rawMessage;
    if (state.key) return t(state.key, state.vars ?? null);
    return null;
  }

  function setError({ key = null, vars = null, rawMessage = null, announce = true } = {}) {
    errorState = key || rawMessage ? { key, vars, rawMessage } : null;
    const errorTargetInput =
      promptTargetRoomId && passcodePromptInputEl
        ? passcodePromptInputEl
        : knockPromptTargetRoomId && knockPromptRequiresPasscode && knockPasscodeInputEl
          ? knockPasscodeInputEl
          : inputEl;
    setFieldErrorState({
      input: errorTargetInput,
      errorEl,
      message: resolveErrorMessage(errorState),
      announcer,
      dedupeKey: 'hud-room-error',
      announce,
    });
  }

  function setHostPasscodeError({
    key = null,
    vars = null,
    rawMessage = null,
    announce = true,
  } = {}) {
    hostPasscodeErrorState = key || rawMessage ? { key, vars, rawMessage } : null;
    if (hostPasscodeErrorEl) {
      setFieldErrorState({
        input: hostPasscodeInputEl,
        errorEl: hostPasscodeErrorEl,
        message: resolveErrorMessage(hostPasscodeErrorState),
        announcer,
        dedupeKey: 'hud-room-host-passcode-error',
        announce,
      });
    } else if (hostPasscodeErrorState) {
      setError({ ...hostPasscodeErrorState, announce });
    }
  }

  function clearHostPasscodeError() {
    hostPasscodeErrorState = null;
    if (hostPasscodeErrorEl) {
      setFieldErrorState({
        input: hostPasscodeInputEl,
        errorEl: hostPasscodeErrorEl,
        message: null,
        announcer,
        dedupeKey: 'hud-room-host-passcode-error',
        announce: false,
      });
    }
  }

  function clearError() {
    if (passcodePromptInputEl && passcodePromptInputEl !== inputEl) {
      setFieldErrorState({
        input: passcodePromptInputEl,
        errorEl,
        message: null,
        announcer,
        dedupeKey: 'hud-room-error',
        announce: false,
      });
    }
    if (knockPasscodeInputEl && knockPasscodeInputEl !== inputEl) {
      setFieldErrorState({
        input: knockPasscodeInputEl,
        errorEl,
        message: null,
        announcer,
        dedupeKey: 'hud-room-error',
        announce: false,
      });
    }
    clearHostPasscodeError();
    setError();
  }

  function syncKnockPromptCopy() {
    if (!knockPromptEl) return;
    if (knockSendEl) knockSendEl.textContent = t('room.knockButton');
    if (knockCancelEl) knockCancelEl.textContent = t('room.knockCancel');
    if (knockPasscodeInputEl) {
      knockPasscodeInputEl.placeholder = t('room.passcodeInputPlaceholder');
    }
    if (!knockPromptTargetRoomId) return;
    const roomLabel = formatRoomName(knockPromptTargetRoomId);
    if (knockMessageEl) {
      knockMessageEl.textContent =
        pendingKnock?.targetRoomId === knockPromptTargetRoomId
          ? t('knock.waitingStatus', { room: roomLabel })
          : t('room.knockPromptTitle', { room: roomLabel });
    }
    if (knockPasscodeRowEl) {
      knockPasscodeRowEl.hidden = !knockPromptRequiresPasscode;
    }
  }

  function hideKnockPrompt({ clearInputValue = true } = {}) {
    const opener = knockPromptOpener;
    knockPromptOpener = null;
    knockPromptTargetRoomId = null;
    knockPromptRequiresPasscode = false;
    setElementHidden(knockPromptEl, true, {
      doc: getDoc(),
      candidates: [opener, inputEl, summaryEl],
    });
    if (clearInputValue && knockPasscodeInputEl) knockPasscodeInputEl.value = '';
  }

  function showKnockPrompt(roomId, { hasPasscode = false, passcode = '', errorKey = null } = {}) {
    if (!knockPromptEl) return false;
    hidePasscodePrompt();
    const active = getDoc()?.activeElement ?? null;
    const isInsidePrompt =
      Boolean(active) &&
      (active === knockPromptEl ||
        (typeof knockPromptEl.contains === 'function' && knockPromptEl.contains(active)));
    if (active && !isInsidePrompt) {
      knockPromptOpener = active;
    }
    knockPromptTargetRoomId = roomId;
    knockPromptRequiresPasscode = Boolean(hasPasscode);
    if (knockPasscodeInputEl && passcode) {
      knockPasscodeInputEl.value = passcode;
    }
    knockPromptEl.hidden = false;
    syncKnockPromptCopy();
    if (errorKey) {
      setError({ key: errorKey });
    } else {
      clearError();
      announcer?.announcePolite?.(t('room.knockPromptTitle', { room: formatRoomName(roomId) }), {
        dedupeKey: 'hud-room-knock-prompt',
      });
    }
    if (knockPromptRequiresPasscode && knockPasscodeInputEl) {
      knockPasscodeInputEl.focus?.();
    } else {
      knockSendEl?.focus?.();
    }
    return true;
  }

  function cancelPendingKnock({ sendCancel = true, hidePrompt = false } = {}) {
    const pending = pendingKnock;
    pendingKnock = null;
    pending?.cleanup?.();
    if (pending?.socket) {
      const openState = pending.socket.OPEN ?? WebSocket.OPEN;
      if (sendCancel && pending.socket.readyState === openState) {
        pending.socket.send(JSON.stringify({ type: 'knock_cancel' }));
      }
      closeRoomSocketGracefully(pending.socket, false);
    }
    if (hidePrompt) {
      hideKnockPrompt();
    } else {
      syncKnockPromptCopy();
    }
    renderStatus({ announce: false });
  }

  function startKnock(roomId, passcode = '') {
    const { hasSelf, sessionName } = getState();
    if (!hasSelf || !sessionName || !roomId) return false;
    cancelPendingSwitch({ notifyFailure: false });
    clearError();
    knockTokenSeq += 1;
    const token = knockTokenSeq;
    const roomLabel = formatRoomName(roomId);
    const connection = openRoomWebSocket(roomId);
    const cleanup = () => {
      connection.removeEventListener('open', onOpen);
      connection.removeEventListener('close', onClose);
      connection.removeEventListener('message', onMessage);
    };
    pendingKnock = { targetRoomId: roomId, socket: connection, token, cleanup, passcode };
    knockPromptTargetRoomId = roomId;
    if (knockPromptEl) knockPromptEl.hidden = false;
    syncKnockPromptCopy();
    renderStatus();

    const isPending = () => pendingKnock?.token === token && pendingKnock.socket === connection;
    const failKnock = ({
      key = null,
      vars = null,
      rawMessage = null,
      needPasscode = false,
    } = {}) => {
      cleanup();
      pendingKnock = null;
      if (needPasscode) {
        knockPromptRequiresPasscode = true;
      }
      syncKnockPromptCopy();
      setError(key ? { key, vars } : rawMessage ? { rawMessage } : { key: 'room.switchFailed' });
      renderStatus({ announce: false });
      if (needPasscode && knockPasscodeInputEl) {
        knockPasscodeInputEl.focus?.();
      }
      if (switcherEl?.open) {
        onFetchRoomOccupancy?.();
      } else {
        const toastMsg = key ? t(key, vars) : rawMessage || t('room.switchFailed');
        onShowToast?.(t('room.knockSummary'), toastMsg);
      }
    };
    const onOpen = () => {
      if (!isPending()) {
        cleanup();
        connection.close();
        return;
      }
      const payload = { type: 'knock', name: sessionName };
      if (passcode) payload.passcode = passcode;
      connection.send(JSON.stringify(payload));
    };
    const onClose = () => {
      if (isPending()) failKnock();
    };
    const onMessage = (event) => {
      if (!isPending() || event.data instanceof ArrayBuffer) return;
      let packet;
      try {
        packet = JSON.parse(event.data);
      } catch {
        return;
      }
      if (packet.type === 'knock_admitted' && packet.admissionToken) {
        cleanup();
        pendingKnock = null;
        closeRoomSocketGracefully(connection, false);
        hideKnockPrompt();
        switchRoom(roomId, { passcode, admissionToken: packet.admissionToken });
      } else if (packet.type === 'knock_denied') {
        closeRoomSocketGracefully(connection, false);
        failKnock({ key: 'knock.deniedStatus', vars: { room: roomLabel } });
      } else if (packet.type === 'knock_expired') {
        closeRoomSocketGracefully(connection, false);
        const key =
          packet.reason === 'room_closed' ? 'knock.roomClosedStatus' : 'knock.expiredStatus';
        failKnock({ key, vars: { room: roomLabel } });
      } else if (packet.type === 'error') {
        closeRoomSocketGracefully(connection, false);
        if (packet.code === 'room_not_locked') {
          cleanup();
          pendingKnock = null;
          hideKnockPrompt();
          switchRoom(roomId, { passcode });
        } else if (packet.code === 'passcode_required') {
          failKnock({ key: 'room.passcodeRequired', needPasscode: true });
        } else if (packet.code === 'invalid_passcode') {
          failKnock({ key: 'room.invalidPasscode', needPasscode: true });
        } else if (packet.code === 'kicked_by_host') {
          failKnock({ key: 'room.kickedError' });
        } else if (packet.code === 'knock_rate_limited') {
          failKnock({ key: 'knock.rateLimited' });
        } else if (packet.code === 'knock_denied_cooldown') {
          failKnock({ key: 'knock.deniedCooldown' });
        } else if (packet.code === 'knock_queue_full') {
          failKnock({ key: 'knock.queueFull' });
        } else if (packet.code === 'room_not_found') {
          failKnock({ key: 'knock.roomNotFound' });
        } else {
          failKnock({ rawMessage: packet.message || null });
        }
      }
    };
    connection.addEventListener('open', onOpen);
    connection.addEventListener('close', onClose);
    connection.addEventListener('message', onMessage);
    return true;
  }

  function hidePasscodePrompt({ clearInputValue = true } = {}) {
    const opener = passcodePromptOpener;
    passcodePromptOpener = null;
    promptTargetRoomId = null;
    setElementHidden(passcodePromptEl, true, {
      doc: getDoc(),
      candidates: [opener, inputEl, summaryEl],
    });
    if (clearInputValue && passcodePromptInputEl) passcodePromptInputEl.value = '';
  }

  function showPasscodePrompt(roomId, errorKey) {
    const active = getDoc()?.activeElement ?? null;
    const isInsidePrompt =
      Boolean(active) &&
      Boolean(passcodePromptEl) &&
      (active === passcodePromptEl ||
        (typeof passcodePromptEl.contains === 'function' && passcodePromptEl.contains(active)));
    if (active && !isInsidePrompt) {
      passcodePromptOpener = active;
    }
    promptTargetRoomId = roomId;
    if (passcodePromptLabelEl) {
      passcodePromptLabelEl.textContent = t('room.passcodePromptTitle', {
        room: formatRoomName(roomId),
      });
    }
    if (passcodePromptEl) passcodePromptEl.hidden = false;
    setError({ key: errorKey });
    passcodePromptInputEl?.focus();
  }

  function clearInput() {
    pendingHostPasscodeAction = null;
    clearHostPasscodeError();
    if (inputEl) inputEl.value = '';
    if (customTopicEl) customTopicEl.value = '';
    if (customPasscodeEl) customPasscodeEl.value = '';
    if (customUnlistedEl) customUnlistedEl.checked = false;
    if (hostPasscodeInputEl) hostPasscodeInputEl.value = '';
    hidePasscodePrompt();
    if (!pendingKnock) hideKnockPrompt();
  }

  function isSwitching() {
    return Boolean(pendingSwitch);
  }

  function cancelPendingSwitch({ notifyFailure = true } = {}) {
    cancelPendingKnock({ sendCancel: true, hidePrompt: false });
    const pending = pendingSwitch;
    pendingSwitch = null;
    pending?.cleanup?.();
    if (pending?.socket) {
      closeRoomSocketGracefully(pending.socket, false);
    }
    renderStatus();
    if (pending && notifyFailure) {
      onSwitchFailed?.();
    }
  }

  function switchRoom(nextRoomId, options = {}) {
    const {
      clearCustomInput = false,
      unlisted = false,
      passcode = '',
      topic = '',
      admissionToken = '',
    } = options;
    if (onSwitchRoom) {
      onSwitchRoom(nextRoomId, options);
      return true;
    }
    const { hasSelf, sessionName, activeRoomId, roomSummary } = getState();
    if (!hasSelf || !sessionName) return false;
    const normalized = normalizeRoomId(nextRoomId);
    if (!normalized) {
      setError({ key: 'room.customInvalid' });
      return false;
    }
    clearError();
    if (promptTargetRoomId && promptTargetRoomId !== normalized) {
      hidePasscodePrompt();
    }
    if (knockPromptTargetRoomId && knockPromptTargetRoomId !== normalized) {
      cancelPendingKnock({ sendCancel: true, hidePrompt: true });
    }
    if (clearCustomInput) clearInput();
    if (normalized === activeRoomId) {
      cancelPendingSwitch();
      onClosePopover?.();
      return true;
    }
    if (roomSummary && !isAutoOverflowRoom(normalized)) {
      const target = roomSummary.rooms.find((r) => r.id === normalized);
      if (target?.locked && !admissionToken) {
        if (showKnockPrompt(normalized, { hasPasscode: Boolean(target.hasPasscode), passcode })) {
          return false;
        }
        setError({ key: 'room.lockedError' });
        return false;
      }
      if (target && target.players >= target.capacity) {
        setError({
          key: 'room.customFullNotice',
          vars: {
            room: formatRoomName(normalized),
            players: target.players,
            capacity: target.capacity,
          },
        });
        return false;
      }
    }
    cancelPendingSwitch({ notifyFailure: false });
    onCancelReconnect?.();
    switchTokenSeq += 1;
    const token = switchTokenSeq;
    const connection = openRoomWebSocket(normalized);
    const cleanup = () => {
      connection.removeEventListener('open', onOpen);
      connection.removeEventListener('close', onClose);
      connection.removeEventListener('message', onMessage);
    };
    pendingSwitch = { targetRoomId: normalized, socket: connection, token, cleanup };
    renderStatus();

    const isPending = () => pendingSwitch?.token === token && pendingSwitch.socket === connection;
    const fail = ({
      key = null,
      vars = null,
      rawMessage = null,
      passcodePromptKey = null,
    } = {}) => {
      cleanup();
      pendingSwitch = null;
      if (passcodePromptKey && passcodePromptEl) {
        showPasscodePrompt(normalized, passcodePromptKey);
      } else {
        setError(key ? { key, vars } : rawMessage ? { rawMessage } : { key: 'room.switchFailed' });
      }
      renderStatus();
      if (switcherEl?.open) onFetchRoomOccupancy?.();
      else {
        const toastMsg = key ? t(key, vars) : rawMessage || t('room.switchFailed');
        onShowToast?.(t('room.switchSummary'), toastMsg);
      }
      onSwitchFailed?.();
    };
    const onOpen = () => {
      if (!isPending()) {
        cleanup();
        connection.close();
        return;
      }
      const joinPayload = { type: 'join', name: sessionName };
      if (unlisted) joinPayload.unlisted = true;
      if (passcode) joinPayload.passcode = passcode;
      if (topic) joinPayload.topic = topic;
      if (admissionToken) joinPayload.admissionToken = admissionToken;
      connection.send(JSON.stringify(joinPayload));
    };
    const onClose = () => {
      if (isPending()) fail();
    };
    const onMessage = (event) => {
      if (!isPending() || event.data instanceof ArrayBuffer) return;
      const packet = JSON.parse(event.data);
      if (packet.type === 'welcome') {
        cleanup();
        pendingSwitch = null;
        hidePasscodePrompt();
        onPromoteSocket?.(connection, normalized, packet);
      } else if (packet.type === 'error') {
        cleanup();
        connection.close();
        if (packet.code === 'passcode_required') {
          fail({
            key: 'room.passcodeRequired',
            passcodePromptKey: 'room.passcodeRequired',
          });
        } else if (packet.code === 'invalid_passcode') {
          fail({
            key: 'room.invalidPasscode',
            passcodePromptKey: 'room.invalidPasscode',
          });
        } else if (packet.code === 'room_locked') {
          if (knockPromptEl) {
            pendingSwitch = null;
            showKnockPrompt(normalized, { hasPasscode: false, passcode });
            renderStatus({ announce: false });
          } else {
            fail({ key: 'room.lockedError' });
          }
        } else if (packet.code === 'kicked_by_host') {
          const retryAfterMs =
            typeof packet.retryAfterMs === 'number' && Number.isFinite(packet.retryAfterMs)
              ? Math.max(0, packet.retryAfterMs)
              : 0;
          if (retryAfterMs > 0) {
            fail({
              key: 'room.kickedErrorCooldown',
              vars: { time: formatCooldownClock(Math.ceil(retryAfterMs / 1_000)) },
            });
          } else {
            fail({ key: 'room.kickedError' });
          }
        } else {
          fail({ rawMessage: packet.message || null });
        }
      }
    };
    connection.addEventListener('open', onOpen);
    connection.addEventListener('close', onClose);
    connection.addEventListener('message', onMessage);
    return true;
  }

  function handleRoomSwitched({ roomId, autoOverflowed }) {
    clearGatherCooldown();
    clearInput();
    clearError();
    render();
    const roomTitle = formatRoomName(roomId);
    onShowToast?.(
      autoOverflowed
        ? t('toast.overflowJoinedTitle', { room: roomTitle })
        : t('toast.roomSwitchedTitle', { room: roomTitle }),
      autoOverflowed ? t('toast.overflowJoinedDetail') : t('toast.roomSwitchedDetail'),
    );
    onAnnounce?.(t('toast.roomSwitchedTitle', { room: roomTitle }), 'room-switch');
  }

  function renderHostControls(activeRoomId, roomSettings, { announceHostPasscode = false } = {}) {
    if (!hostControlsEl) return;
    const isHostInCustom = !isAutoOverflowRoom(activeRoomId) && Boolean(roomSettings?.isHost);
    setElementHidden(hostControlsEl, !isHostInCustom, {
      doc: getDoc(),
      candidates: [inputEl, summaryEl],
    });
    if (!isHostInCustom) {
      pendingHostPasscodeAction = null;
      clearGatherCooldown();
      clearHostPasscodeError();
      return;
    }
    const isUnlisted = Boolean(roomSettings?.unlisted);
    const isLocked = Boolean(roomSettings?.locked);
    const isMicsLocked = Boolean(roomSettings?.micsLocked);
    const isChatPaused = Boolean(roomSettings?.chatPaused);
    const hasPasscode = Boolean(roomSettings?.hasPasscode);
    const currentTopic = typeof roomSettings?.topic === 'string' ? roomSettings.topic : '';
    if (unlistedToggleEl) {
      unlistedToggleEl.setAttribute('aria-pressed', String(isUnlisted));
      unlistedToggleEl.classList.toggle('is-active', isUnlisted);
    }
    if (lockToggleEl) {
      lockToggleEl.setAttribute('aria-pressed', String(isLocked));
      lockToggleEl.classList.toggle('is-active', isLocked);
    }
    setElementHidden(hostPasscodeClearEl, !hasPasscode, {
      doc: getDoc(),
      candidates: [hostPasscodeInputEl, lockToggleEl, summaryEl],
    });
    if (hostPasscodeStatusEl) {
      hostPasscodeStatusEl.hidden = !hasPasscode;
    }
    if (announceHostPasscode && pendingHostPasscodeAction) {
      if (pendingHostPasscodeAction === 'save' && hasPasscode) {
        pendingHostPasscodeAction = null;
        clearHostPasscodeError();
        if (hostPasscodeInputEl) hostPasscodeInputEl.value = '';
        announcer?.announcePolite(t('room.hostPasscodeSaved'), {
          dedupeKey: 'hud-room-host-passcode',
          forceRepeat: true,
        });
      } else if (pendingHostPasscodeAction === 'clear' && !hasPasscode) {
        pendingHostPasscodeAction = null;
        clearHostPasscodeError();
        if (hostPasscodeInputEl) hostPasscodeInputEl.value = '';
        announcer?.announcePolite(t('room.hostPasscodeCleared'), {
          dedupeKey: 'hud-room-host-passcode',
          forceRepeat: true,
        });
      }
    }
    if (hostTopicLabelEl) {
      hostTopicLabelEl.textContent = t('room.hostTopicLabel');
    }
    if (hostTopicInputEl) {
      hostTopicInputEl.placeholder = t('room.hostTopicPlaceholder');
      if (globalThis.document?.activeElement !== hostTopicInputEl) {
        hostTopicInputEl.value = currentTopic;
      }
    }
    if (hostTopicSaveEl) {
      hostTopicSaveEl.textContent = t('room.hostTopicSave');
    }
    if (hostTopicClearEl) {
      hostTopicClearEl.textContent = t('room.hostTopicClear');
      setElementHidden(hostTopicClearEl, !currentTopic, {
        doc: getDoc(),
        candidates: [hostTopicInputEl, hostTopicSaveEl, summaryEl],
      });
    }
    if (hostModerationLabelEl) {
      hostModerationLabelEl.textContent = t('room.hostModerationLabel');
    }
    if (gatherAllEl) {
      gatherAllEl.textContent = t('room.hostGatherAll');
    }
    if (muteAllEl) {
      muteAllEl.textContent = t('room.hostMuteAll');
    }
    if (lowerAllHandsEl) {
      lowerAllHandsEl.textContent = t('room.hostLowerAllHands');
    }
    if (micsLockToggleEl) {
      micsLockToggleEl.textContent = t('room.hostMicsLockToggle');
      micsLockToggleEl.setAttribute('aria-pressed', String(isMicsLocked));
      micsLockToggleEl.classList.toggle('is-active', isMicsLocked);
    }
    if (chatPauseToggleEl) {
      chatPauseToggleEl.textContent = t('room.hostChatPauseToggle');
      chatPauseToggleEl.setAttribute('aria-pressed', String(isChatPaused));
      chatPauseToggleEl.classList.toggle('is-active', isChatPaused);
    }
    syncGatherCooldownUI();
  }

  function renderStatus({ announce = true } = {}) {
    if (!statusEl) return;
    const state = getState();
    const pendingTargetRoomId = pendingSwitch?.targetRoomId ?? state.pendingTargetRoomId ?? null;
    const knockingTargetRoomId = pendingKnock?.targetRoomId ?? null;
    const { roomSummary, roomFetchFailed } = state;
    const switching = Boolean(pendingTargetRoomId);
    const knocking = Boolean(knockingTargetRoomId);
    setElementDisabled(applyEl, switching, {
      doc: getDoc(),
      candidates: [inputEl, summaryEl],
    });
    setElementDisabled(passcodePromptSubmitEl, switching, {
      doc: getDoc(),
      candidates: [passcodePromptCancelEl, passcodePromptInputEl, summaryEl],
    });
    setElementDisabled(knockSendEl, switching || knocking, {
      doc: getDoc(),
      candidates: [knockCancelEl, knockPasscodeInputEl, summaryEl],
    });
    let statusText = '';
    if (switching) {
      statusText = t('room.switchingTo', {
        room: formatRoomName(pendingTargetRoomId),
      });
    } else if (knocking) {
      statusText = t('knock.waitingStatus', {
        room: formatRoomName(knockingTargetRoomId),
      });
    } else if (!roomSummary && switcherEl?.open) {
      statusText = roomFetchFailed ? t('room.unavailable') : t('room.checking');
    }
    if (statusText) {
      statusEl.textContent = statusText;
      statusEl.hidden = false;
      if (announce) {
        announcer?.announcePolite(statusText, { dedupeKey: 'hud-room-status' });
      }
    } else {
      statusEl.hidden = true;
      statusEl.textContent = '';
      announcer?.resetKey('hud-room-status');
    }
  }

  function render({ announce = true, announceHostPasscode = false } = {}) {
    const { activeRoomId, roomSummary, roomFetchFailed, roomSettings, localOccupancy } = getState();
    const label = formatRoomName(activeRoomId);
    if (labelEl) labelEl.textContent = label;
    if (titleEl) titleEl.textContent = label;
    renderHostControls(activeRoomId, roomSettings, { announceHostPasscode });
    if (promptTargetRoomId && passcodePromptLabelEl) {
      passcodePromptLabelEl.textContent = t('room.passcodePromptTitle', {
        room: formatRoomName(promptTargetRoomId),
      });
    }
    syncKnockPromptCopy();
    const snapshot =
      roomSummary && (dotEl || listEl)
        ? deriveRoomOccupancySnapshot({
            roomSummary,
            activeRoomId,
            findNextOpenOverflowRoom,
            includeOverflow: Boolean(listEl),
            localOccupancy: localOccupancy ?? null,
            roomSettings: roomSettings ?? null,
          })
        : null;
    if (dotEl) {
      if (!roomSummary) {
        dotEl.dataset.state = roomSettings?.locked
          ? 'locked'
          : roomFetchFailed && switcherEl?.open
            ? 'offline'
            : 'open';
      } else {
        dotEl.dataset.state = snapshot.dotState;
      }
    }
    renderStatus({ announce });
    if (errorState) {
      const errorTargetInput =
        promptTargetRoomId && passcodePromptInputEl ? passcodePromptInputEl : inputEl;
      setFieldErrorState({
        input: errorTargetInput,
        errorEl,
        message: resolveErrorMessage(errorState),
        announcer,
        dedupeKey: 'hud-room-error',
        announce: false,
      });
    }
    if (hostPasscodeErrorState && hostPasscodeErrorEl) {
      setFieldErrorState({
        input: hostPasscodeInputEl,
        errorEl: hostPasscodeErrorEl,
        message: resolveErrorMessage(hostPasscodeErrorState),
        announcer,
        dedupeKey: 'hud-room-host-passcode-error',
        announce: false,
      });
    }
    if (!listEl) return;
    if (!snapshot) {
      if (totalMetaEl) totalMetaEl.hidden = true;
      return;
    }
    const { byId, current, chipRooms } = snapshot;
    if (totalMetaEl) {
      const summaryCurrent = byId.get(activeRoomId) ?? null;
      const totalRooms = roomSummary.rooms.length + (summaryCurrent ? 0 : 1);
      const totalPlayers =
        roomSummary.totalPlayers +
        (summaryCurrent ? current.players - summaryCurrent.players : current.players);
      totalMetaEl.textContent =
        totalRooms > 1
          ? t('room.totalOnline', {
              total: Math.max(0, totalPlayers),
              rooms: totalRooms,
            })
          : t('room.occupancyOnline', {
              players: current.players,
              capacity: current.capacity,
            });
      totalMetaEl.hidden = false;
    }
    chipReconciler.render(chipRooms, activeRoomId);
  }

  formEl?.addEventListener('submit', (event) => {
    event.preventDefault();
    const normalized = normalizeRoomId(inputEl.value);
    if (!normalized) {
      setError({ key: 'room.customInvalid' });
      inputEl.focus();
      return;
    }
    inputEl.value = normalized;
    const unlisted = Boolean(customUnlistedEl?.checked);
    const passcode = customPasscodeEl?.value?.trim() ?? '';
    const topic = customTopicEl?.value?.trim() ?? '';
    const switchOpts = {};
    if (unlisted) switchOpts.unlisted = true;
    if (passcode) switchOpts.passcode = passcode;
    if (topic) switchOpts.topic = topic;
    switchRoom(normalized, switchOpts);
  });

  passcodePromptEl?.addEventListener('submit', (event) => {
    event.preventDefault();
    if (!promptTargetRoomId) return;
    const passcode = passcodePromptInputEl?.value?.trim() ?? '';
    if (!passcode) {
      setError({ key: 'room.passcodeRequired' });
      passcodePromptInputEl?.focus();
      return;
    }
    switchRoom(promptTargetRoomId, { passcode });
  });

  passcodePromptCancelEl?.addEventListener('click', () => {
    hidePasscodePrompt();
    clearError();
  });

  passcodePromptInputEl?.addEventListener('input', () => {
    if (!errorEl?.hidden || passcodePromptInputEl.hasAttribute('aria-invalid')) {
      clearError();
    }
  });

  knockPromptEl?.addEventListener('submit', (event) => {
    event.preventDefault();
    if (!knockPromptTargetRoomId || pendingKnock) return;
    const passcode = knockPasscodeInputEl?.value?.trim() ?? '';
    if (knockPromptRequiresPasscode && !passcode) {
      setError({ key: 'room.passcodeRequired' });
      knockPasscodeInputEl?.focus?.();
      return;
    }
    startKnock(knockPromptTargetRoomId, passcode);
  });

  knockCancelEl?.addEventListener('click', () => {
    const wasKnocking = Boolean(pendingKnock);
    cancelPendingKnock({ sendCancel: true, hidePrompt: true });
    clearError();
    if (wasKnocking) {
      announcer?.announcePolite?.(t('knock.cancelledStatus'), {
        dedupeKey: 'hud-room-knock-cancel',
      });
    }
  });

  knockPasscodeInputEl?.addEventListener('input', () => {
    if (!errorEl?.hidden || knockPasscodeInputEl.hasAttribute('aria-invalid')) {
      clearError();
    }
  });

  unlistedToggleEl?.addEventListener('click', () => {
    const current = Boolean(getState()?.roomSettings?.unlisted);
    onUpdateRoomSettings?.({ unlisted: !current });
  });

  lockToggleEl?.addEventListener('click', () => {
    const current = Boolean(getState()?.roomSettings?.locked);
    onUpdateRoomSettings?.({ locked: !current });
  });

  gatherAllEl?.addEventListener('click', () => {
    if (gatherCooldownUntil > now() || isHostUnavailableForGather()) return;
    onGatherAll?.();
  });

  muteAllEl?.addEventListener('click', () => {
    onMuteAll?.();
  });

  lowerAllHandsEl?.addEventListener('click', () => {
    onLowerAllHands?.();
  });

  micsLockToggleEl?.addEventListener('click', () => {
    const current = Boolean(getState()?.roomSettings?.micsLocked);
    onUpdateRoomSettings?.({ micsLocked: !current });
  });

  chatPauseToggleEl?.addEventListener('click', () => {
    const current = Boolean(getState()?.roomSettings?.chatPaused);
    onUpdateRoomSettings?.({ chatPaused: !current });
  });

  hostPasscodeFormEl?.addEventListener('submit', (event) => {
    event.preventDefault();
    const passcode = hostPasscodeInputEl?.value?.trim() ?? '';
    if (!passcode) return;
    clearHostPasscodeError();
    pendingHostPasscodeAction = 'save';
    onUpdateRoomSettings?.({ passcode });
  });

  hostPasscodeInputEl?.addEventListener('input', () => {
    if (!hostPasscodeErrorEl?.hidden || hostPasscodeInputEl.hasAttribute('aria-invalid')) {
      clearHostPasscodeError();
    }
  });

  hostPasscodeClearEl?.addEventListener('click', () => {
    clearHostPasscodeError();
    pendingHostPasscodeAction = 'clear';
    onUpdateRoomSettings?.({ passcode: null });
    if (hostPasscodeInputEl) hostPasscodeInputEl.value = '';
  });

  hostTopicFormEl?.addEventListener('submit', (event) => {
    event.preventDefault();
    const topic = hostTopicInputEl?.value?.trim() ?? '';
    onUpdateRoomSettings?.({ topic });
  });

  hostTopicClearEl?.addEventListener('click', () => {
    onUpdateRoomSettings?.({ topic: '' });
    if (hostTopicInputEl) hostTopicInputEl.value = '';
  });

  inputEl?.addEventListener('input', () => {
    if (!errorEl.hidden || inputEl.hasAttribute('aria-invalid')) {
      clearError();
    }
  });

  function handleRoomSettingsUpdated() {
    render({ announce: false, announceHostPasscode: true });
  }

  function handleRoomSettingsRejected(packet = null) {
    pendingHostPasscodeAction = null;
    const key =
      packet?.reason === 'rate_limited'
        ? 'room.hostPasscodeRateLimited'
        : 'room.hostPasscodeRateLimited';
    setHostPasscodeError({ key });
  }

  render({ announce: false });

  return {
    render,
    renderStatus,
    clearError,
    clearInput,
    switchRoom,
    cancelPendingSwitch,
    isSwitching,
    handleRoomSwitched,
    handleRoomSettingsUpdated,
    handleRoomSettingsRejected,
    handleGatherCooldown,
  };
}
